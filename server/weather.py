"""Weather stations over Israel, refreshed in the background: the Israel
Meteorological Service's own stations (IMS, about 85, calibrated) and public
Netatmo home stations.

IMS: the public "last hour" file (imslasthour.xml, 10-minute readings of every
station, no token) is read every 10 minutes. It has no coordinates, so the
stations' places, heights and Hebrew names come from ims_stations.json (from
data.gov.il dataset ims_stat), matched by the English name. Its times are
Israel standard time (UTC+2) all year.

Netatmo's getpublicdata returns the public stations inside a lat/lon box. The
country is read as a grid of cells (a box that holds many stations comes back
thinned, so cells stay small, and a full cell is split once more). A full pass
runs every REFRESH seconds and the result is kept in memory for
/api/weather/stations.

Auth: an OAuth app of Guy's on dev.netatmo.com. The variables NETATMO_CLIENT_ID,
NETATMO_CLIENT_SECRET and NETATMO_REFRESH_TOKEN are xhostd secrets. Netatmo
may hand back a new refresh token on every refresh, and the old one then stops
working, so the latest one is kept in object storage (weather/netatmo-refresh.txt)
and read from there first; the variable is the fallback (and wins again when it
is changed, since the stored copy remembers which variable value it came from).

The Ministry of Agriculture's agro-meteorological stations (agrometeorology.co.il,
110 ten-minute stations): the site's own open API (AWS API Gateway, no key, CORS *)
gives each station's latest reading of one measure per call
(last_update_data_for_param, whole numbers), so every AGRO_EVERY seconds four calls
(temperature, humidity, wind speed and direction) make the map; a station's card asks
all_params_update_data_for_station (decimals, rain since midnight, dew point) through
/api/weather/agro/<tag>, cached AGRO_CARD_S. Places and names from stations_meta_data
(read again every 6 hours). Its times are written with a Z but are Israel standard time
(UTC+2) all year, as the site says ("השעות מוצגות לפי שעון חורף").

Limits (dev.netatmo.com/guideline): 500 requests an hour per user, 50 per 10 s.
One pass is about 70 to 100 requests, every 20 minutes.
"""
import datetime, hashlib, json, os, threading, time, urllib.error, urllib.parse, urllib.request
import xml.etree.ElementTree as ET

from server import keep

API = "https://api.netatmo.com"
REFRESH = 20 * 60
KEY = "weather/netatmo-refresh.txt"
# Israel and the areas around it, in cells of STEP degrees; cells wholly at sea are skipped
LAT0, LAT1, LNG0, LNG1, STEP = 29.45, 33.35, 34.2, 35.95, 0.25
FULL = 300          # a cell with this many stations is split in four (Netatmo thins big boxes)
MAX_CALLS = 160     # per pass, well inside the hourly quota

IMS_URL = "https://ims.gov.il/sites/default/files/ims_data/xml_files/imslasthour.xml"
IMS_EVERY = 10 * 60
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "ims_stations.json"), encoding="utf-8") as f:
    IMS_PLACES = json.load(f)

AGRO_API = "https://uny9pigfrl.execute-api.eu-north-1.amazonaws.com/Observation/observations"
AGRO_EVERY = 10 * 60
AGRO_CARD_S = 120
AGRO_COLS = ("monT", "monRH", "monWS", "monWD")

_lock = threading.Lock()
_data = {"t": 0, "s": [], "ti": 0, "i": [], "ta": 0, "a": []}
_agro_status = {"state": "loading", "error": None, "stations": 0, "t": 0}
_agro_meta = {"t": 0, "by": {}}
_agro_card = {}   # tag -> (time, answer)
# OVER's copy of the stations (both kinds): a ten-minute station's daily twin, whose
# daily summaries OVER keeps, so the live card can show its history
OVER_STATIONS = "https://www.over.org.il/api/tables/append_agromet_stations_8a8aad9b_e795ec6f/features?limit=500"
_agro_twin = {"t": 0, "by": {}}


def twin_map(props):
    """{ten-minute tag: (daily id, name)}: the daily station '<tag>h24' first (OVER's own
    twin column is sometimes wrong: Yiftach's daily a176h24 names a159), else the daily
    station that names the tag as its twin, else the one daily station of the same name."""
    daily = [p for p in props if p.get("סוג תחנה") == "יומי" and p.get("מזהה תחנה")]
    ids = {p["מזהה תחנה"]: p for p in daily}
    by_field, by_name = {}, {}
    for p in daily:
        if p.get("מזהה תחנת 10 דקות"):
            by_field.setdefault(p["מזהה תחנת 10 דקות"], p)
        by_name.setdefault((p.get("שם תחנה") or "").strip(), []).append(p)
    out = {}
    for p in props:
        if p.get("סוג תחנה") == "יומי" or not p.get("מזהה תחנה"):
            continue
        tag, nm = p["מזהה תחנה"], (p.get("שם תחנה") or "").strip()
        d = ids.get(tag + "h24") or by_field.get(tag) or (by_name[nm][0] if len(by_name.get(nm, [])) == 1 else None)
        if d:
            out[tag] = (d["מזהה תחנה"], (d.get("שם תחנה") or "").strip())
    return out


def agro_twins():
    if time.time() - _agro_twin["t"] > 6 * 3600:
        _agro_twin["t"] = time.time()   # a failure waits its turn too
        try:
            req = urllib.request.Request(OVER_STATIONS, headers={"User-Agent": "topo-il (weather layer)"})
            with urllib.request.urlopen(req, timeout=60) as r:
                fs = json.loads(r.read()).get("features") or []
            _agro_twin["by"] = twin_map([f.get("properties") or {} for f in fs])
        except Exception as e:
            print("weather: agromet twins failed", repr(e), flush=True)
    return _agro_twin["by"]
_ims_status = {"state": "loading", "error": None, "stations": 0, "unplaced": [], "t": 0}
_status = {"state": "off", "error": None, "calls": 0, "pass_s": 0, "stations": 0, "t": 0}
_access = {"token": None, "until": 0}


def configured():
    return all(os.environ.get(k) for k in ("NETATMO_CLIENT_ID", "NETATMO_CLIENT_SECRET", "NETATMO_REFRESH_TOKEN"))


def _env_tag():
    return hashlib.sha256(os.environ.get("NETATMO_REFRESH_TOKEN", "").encode()).hexdigest()[:16]


def _stored_refresh():
    """The latest refresh token from storage, if it was made from the current variable."""
    try:
        from server.tiles import s3, bucket
        body = s3().get_object(Bucket=bucket(), Key=KEY)["Body"].read().decode()
        tag, tok = body.split("\n", 1)
        return tok.strip() if tag == _env_tag() and tok.strip() else None
    except Exception:
        return None


def _store_refresh(tok):
    try:
        from server.tiles import s3, bucket
        s3().put_object(Bucket=bucket(), Key=KEY, Body=(_env_tag() + "\n" + tok).encode(), ContentType="text/plain")
    except Exception as e:
        print("weather: storing the refresh token failed", repr(e), flush=True)


def _post(url, data):
    req = urllib.request.Request(url, data=urllib.parse.urlencode(data).encode(), method="POST")
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def _token():
    if _access["token"] and time.time() < _access["until"] - 120:
        return _access["token"]
    last = None
    for rt in dict.fromkeys(filter(None, [_stored_refresh(), os.environ.get("NETATMO_REFRESH_TOKEN")])):
        try:
            d = _post(API + "/oauth2/token", {
                "grant_type": "refresh_token", "refresh_token": rt,
                "client_id": os.environ["NETATMO_CLIENT_ID"], "client_secret": os.environ["NETATMO_CLIENT_SECRET"],
            })
        except Exception as e:
            last = e
            continue
        _access.update(token=d["access_token"], until=time.time() + int(d.get("expires_in", 10800)))
        new = d.get("refresh_token") or rt
        if new != _stored_refresh():
            _store_refresh(new)
        return _access["token"]
    raise RuntimeError(f"token refresh failed: {last!r}")


def _get(box):
    q = urllib.parse.urlencode({
        "lat_ne": box[2], "lon_ne": box[3], "lat_sw": box[0], "lon_sw": box[1],
        "required_data": "temperature",
    })
    # Netatmo answers 5xx now and then (and a slow box times out): try again a little later
    for i in range(3):
        req = urllib.request.Request(f"{API}/api/getpublicdata?{q}", headers={"Authorization": "Bearer " + _token()})
        try:
            with urllib.request.urlopen(req, timeout=40) as r:
                return json.load(r).get("body", [])
        except urllib.error.HTTPError as e:
            if e.code < 500 or i == 2:
                raise
        except (TimeoutError, urllib.error.URLError):
            if i == 2:
                raise
        time.sleep(3 * (i + 1))


def parse(body):
    """Stations as [lng, lat, altitude, temperature, humidity, unix time]: the latest reading
    of the module that measures temperature (humidity from the same module when it has it)."""
    out = []
    for st in body:
        place = st.get("place") or {}
        loc = place.get("location") or []
        if len(loc) != 2:
            continue
        best = None
        for m in (st.get("measures") or {}).values():
            types, res = m.get("type"), m.get("res")
            if not isinstance(types, list) or "temperature" not in types or not isinstance(res, dict) or not res:
                continue
            ts = max(res, key=lambda k: int(k))
            vals = res[ts]
            t = vals[types.index("temperature")] if len(vals) > types.index("temperature") else None
            h = vals[types.index("humidity")] if "humidity" in types and len(vals) > types.index("humidity") else None
            if not isinstance(t, (int, float)) or isinstance(t, bool):
                continue
            h = h if isinstance(h, (int, float)) and not isinstance(h, bool) else None
            if best is None or int(ts) > best[5]:
                best = [round(float(loc[0]), 5), round(float(loc[1]), 5), place.get("altitude"), t, h, int(ts)]
        if best:
            out.append(best)
    return out


def _land(lat, lng):
    """Rough: skip cells that are only Mediterranean (west of the coast line)."""
    coast = 34.3 + (lat - 31.3) * 0.44 if lat > 31.3 else 34.2
    return lng + STEP > coast - 0.05


def _pass():
    t0, calls, seen, failed, err = time.time(), 0, {}, 0, None
    cells = []
    lat = LAT0
    while lat < LAT1:
        lng = LNG0
        while lng < LNG1:
            if _land(lat, lng):
                cells.append((lat, lng, lat + STEP, lng + STEP))
            lng = round(lng + STEP, 4)
        lat = round(lat + STEP, 4)
    while cells and calls < MAX_CALLS:
        box = cells.pop(0)
        calls += 1
        try:
            body = _get(box)
        except Exception as e:
            # one cell failing does not lose the pass; a token problem fails them all
            failed, err = failed + 1, repr(e)[:200]
            print("weather: cell", box, "failed", err, flush=True)
            if failed >= 10 and failed == calls:
                raise
            continue
        if len(body) >= FULL and box[2] - box[0] > STEP / 3:
            mlat, mlng = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
            cells[:0] = [(box[0], box[1], mlat, mlng), (box[0], mlng, mlat, box[3]),
                         (mlat, box[1], box[2], mlng), (mlat, mlng, box[2], box[3])]
        for s in parse(body):
            seen[(s[0], s[1])] = s
        time.sleep(0.25)
    stations = list(seen.values())
    with _lock:
        _data.update(t=int(time.time()), s=stations)
        _status.update(state="ok" if stations else "error", error=err, failed=failed, calls=calls, pass_s=round(time.time() - t0), stations=len(stations), t=int(time.time()))
    print(f"weather: {len(stations)} stations in {calls} calls, {time.time() - t0:.0f} s", flush=True)
    keep.save("netatmo", {"t": _data["t"], "s": stations, "calls": calls})


def _loop():
    # a pass that ran less than REFRESH ago (in the process a deploy replaced) is shown
    # as it is, and the next pass waits for its turn: three deploys in 15 minutes used
    # to run three full passes, the whole hourly quota
    k = keep.load("netatmo")
    if k and isinstance(k.get("s"), list):
        age = time.time() - float(k.get("t") or 0)
        if 0 <= age < REFRESH:
            with _lock:
                _data.update(t=int(k["t"]), s=k["s"])
                _status.update(state="ok", stations=len(k["s"]), t=int(k["t"]), calls=0)
            print(f"weather: kept pass from {age:.0f} s ago, next in {REFRESH - age:.0f} s", flush=True)
            time.sleep(REFRESH - age)
    while True:
        try:
            _pass()
        except Exception as e:
            with _lock:
                _status.update(state="error", error=repr(e)[:300])
            print("weather: pass failed", repr(e), flush=True)
        time.sleep(REFRESH)


def parse_ims(xml_bytes):
    """IMS stations as [lng, lat, altitude, temperature, humidity, unix time, Hebrew name]:
    the latest reading of each station that has a temperature; plus the names not in IMS_PLACES."""
    latest, unplaced = {}, set()
    for o in ET.fromstring(xml_bytes).iter("Observation"):
        name, td = (o.findtext("stn_name") or "").strip(), (o.findtext("TD") or "").strip()
        if not td:
            continue
        if name not in IMS_PLACES:
            unplaced.add(name)
            continue
        ts = datetime.datetime.fromisoformat(o.findtext("time_obs")).replace(
            tzinfo=datetime.timezone(datetime.timedelta(hours=2))).timestamp()
        if name in latest and latest[name][5] >= ts:
            continue
        rh = (o.findtext("RH") or "").strip()
        lng, lat, alt, heb = IMS_PLACES[name]
        latest[name] = [lng, lat, alt, float(td), float(rh) if rh else None, int(ts), heb]
    return list(latest.values()), sorted(unplaced)


def _ims_loop():
    while True:
        try:
            req = urllib.request.Request(IMS_URL, headers={"User-Agent": "topo-il (weather layer)"})
            with urllib.request.urlopen(req, timeout=60) as r:
                st, unplaced = parse_ims(r.read())
            with _lock:
                _data.update(ti=int(time.time()), i=st)
                _ims_status.update(state="ok", error=None, stations=len(st), unplaced=unplaced, t=int(time.time()))
        except Exception as e:
            with _lock:
                _ims_status.update(state="error", error=repr(e)[:300])
            print("weather: IMS failed", repr(e), flush=True)
        time.sleep(IMS_EVERY)


def _agro_get(path):
    req = urllib.request.Request(AGRO_API + path, headers={"User-Agent": "topo-il (weather layer)",
                                                           "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=40) as r:
        return json.loads(r.read())


def agro_time(s):
    """'2026-12-21T22:40:00.000Z' (Israel standard time, mislabelled Z) -> unix seconds."""
    if not s:
        return None
    try:
        d = datetime.datetime.fromisoformat(str(s).replace("Z", "")[:19])
    except ValueError:
        return None
    return int(d.replace(tzinfo=datetime.timezone(datetime.timedelta(hours=2))).timestamp())


def parse_agro(meta, cols):
    """Stations as [lng, lat, altitude, temperature, humidity, unix time, Hebrew name, tag,
    wind km/h, wind direction]: those with a place and a recent temperature."""
    out = []
    for tag, m in meta.items():
        t = (cols.get("monT") or {}).get(tag) or {}
        temp, ts = t.get("monT"), agro_time(t.get("datetime"))
        if temp is None or ts is None or m.get("latitude") is None or m.get("longitude") is None:
            continue
        val = lambda c: ((cols.get(c) or {}).get(tag) or {}).get(c)
        out.append([round(float(m["longitude"]), 5), round(float(m["latitude"]), 5), m.get("height"),
                    float(temp), val("monRH"), ts, (m.get("Heb_name") or "").strip(), tag,
                    val("monWS"), val("monWD")])
    return out


def _agro_loop():
    while True:
        try:
            if time.time() - _agro_meta["t"] > 6 * 3600 or not _agro_meta["by"]:
                meta = _agro_get("/stations_meta_data")
                _agro_meta.update(t=time.time(), by={str(m["Enviro_tag"]): m for m in meta if m.get("Enviro_tag") is not None})
            cols = {c: _agro_get("/last_update_data_for_param?column_name=" + c) for c in AGRO_COLS}
            st = parse_agro(_agro_meta["by"], cols)
            agro_twins()
            with _lock:
                _data.update(ta=int(time.time()), a=st)
                _agro_status.update(state="ok", error=None, stations=len(st), t=int(time.time()))
        except Exception as e:
            with _lock:
                _agro_status.update(state="error", error=repr(e)[:300])
            print("weather: agromet failed", repr(e), flush=True)
        time.sleep(AGRO_EVERY)


def agro_station(tag):
    """One station's latest full reading (the card), or None for an unknown tag."""
    tag = str(tag)
    m = _agro_meta["by"].get(tag)
    if not m:
        return None
    hit = _agro_card.get(tag)
    if hit and time.time() - hit[0] < AGRO_CARD_S:
        return hit[1]
    d = _agro_get("/all_params_update_data_for_station?stationTag=" + urllib.parse.quote(tag))
    keep_ = ("monT", "monRH", "monWS", "monWSMax", "monWD", "monPREC10", "monRAD", "DewPoint", "SumPrec")
    ans = {k: d.get(k) for k in keep_ if isinstance(d.get(k), (int, float))}
    ans.update(ts=agro_time(d.get("datetime")), name=(m.get("Heb_name") or "").strip(), alt=m.get("height"),
               since=m.get("year_of_establishment"), tag=tag)
    tw = _agro_twin["by"].get(tag)
    if tw:
        ans["daily"] = {"id": tw[0], "name": tw[1]}
    if len(_agro_card) > 300:
        _agro_card.clear()
    _agro_card[tag] = (time.time(), ans)
    return ans


def start():
    threading.Thread(target=_ims_loop, daemon=True, name="weather-ims").start()
    threading.Thread(target=_agro_loop, daemon=True, name="weather-agro").start()
    if not configured():
        _status["state"] = "off"
        return
    _status["state"] = "loading"
    threading.Thread(target=_loop, daemon=True, name="weather").start()


def stations():
    with _lock:
        return {"t": _data["t"], "s": _data["s"], "ti": _data["ti"], "i": _data["i"], "ta": _data["ta"], "a": _data["a"]}


def status():
    with _lock:
        return {**_status, "ims": dict(_ims_status), "agro": dict(_agro_status)}
