"""The Israel Meteorological Service rain radar, for the radar layer (static/js/radar.js).

IMS's radar page asks https://ims.gov.il/he/radar_satellite/1 for JSON: a list of
frames every 5 minutes (data.types.IMSRadar, about 2 hours), the mm/h colour bar
(radar_colorbar) and the satellite products. A frame is a 940x940 paletted PNG,
transparent where there is no echo:
/sites/default/files/ims_data/map_images/IMSRadar4GIS/IMSRadar4GIS_<yyyymmddHHMM>_0.png
IMS's own code shows only files ending in "_0.png". The time in the name (and in
forecast_time) is Israel local time.

IMS sends no CORS headers, so browsers ask us: /api/radar/frames and /radar/<key>.png.
One fetch serves every viewer, and only while someone looks: the list is read again
when a request finds it older than LIST_TTL, and frames are fetched once each and kept
in memory while they are in the list. Errors back off (doubling, up to 30 minutes) and
the last good list keeps being served. Nothing of the viewer goes to IMS.

The image's corners are not in the JSON. They come from IMS's own map code
(themes/imst/js/app/shared/radar-satellite/radar-satellite.events.js,
RADAR_IMAGE_BOUNDS.IMSRadar, used by a Leaflet imageOverlay, which stretches the image
linearly in Web Mercator, as a MapLibre image source does). The middle of that box,
in Mercator, is 32.025 N 34.816 E, the Bet Dagan radar, and a pixel is 0.61 by 0.60 km.
"""
import datetime, json, re, threading, time, urllib.error, urllib.request

try:
    from zoneinfo import ZoneInfo
    _IL = ZoneInfo("Asia/Jerusalem")
except Exception:          # no tz database: Israel's rule, below
    _IL = None

SITE = "https://ims.gov.il"
LIST_URL = SITE + "/he/radar_satellite/1"
LIST_TTL = 150             # seconds; IMS adds a frame every 5 minutes
FRAME_RE = re.compile(r"^/sites/default/files/ims_data/map_images/IMSRadar4GIS/IMSRadar4GIS_(\d{12})_0\.png$")
KEY_RE = re.compile(r"^\d{12}$")
# west, south, east, north (IMS: [[34.5319, 37.8648], [29.4469, 31.7663]] as [lat, lng] pairs)
BOUNDS = [31.7662931774178858, 29.4468656950938161, 37.864813247553009, 34.5318966003582659]
# IMS's radar_colorbar on 2026-12-12, used until the live list brings its own
COLORBAR = [[200, "#ff00fe"], [100, "#d00078"], [50, "#e10a12"], [40, "#fb3f00"], [30, "#ff7d01"],
            [24, "#ffa800"], [18, "#ffcf00"], [13, "#fefd19"], [9, "#7cff21"], [6, "#12f218"],
            [4, "#01d31c"], [2, "#00b02c"], [1.2, "#008c4d"], [0.7, "#00a09b"], [0.2, "#00c3c9"],
            [0.1, "#0165ef"]]
UA = "omap.org.il rain radar layer (https://omap.org.il/about)"
MAX_FRAME = 2_000_000      # bytes; a frame is a few KB to a few hundred KB

_lock = threading.Lock()          # list state
_fetch_lock = threading.Lock()    # one upstream request at a time
_list = {"t": 0, "frames": [], "bar": COLORBAR, "active": True}   # frames: [[key, unix], ...]
_png = {}                          # key -> bytes
_state = {"checked": 0, "hold_until": 0, "backoff": 0, "errors": 0, "error": None,
          "list_calls": 0, "frame_calls": 0, "prefetching": False}


def _israel_offset(d):
    """UTC offset of Israel at local time d (no tz database): +3 from the Friday before the
    last Sunday of March, 02:00, to the last Sunday of October, 02:00; else +2."""
    def last_sunday(y, m):
        day = datetime.date(y, m + 1, 1) - datetime.timedelta(days=1)
        return day - datetime.timedelta(days=(day.weekday() + 1) % 7)
    start = datetime.datetime.combine(last_sunday(d.year, 3) - datetime.timedelta(days=2), datetime.time(2))
    end = datetime.datetime.combine(last_sunday(d.year, 10), datetime.time(2))
    return 3 if start <= d < end else 2


def to_unix(key):
    """yyyymmddHHMM, Israel local time, as seconds since the epoch."""
    d = datetime.datetime.strptime(key, "%Y%m%d%H%M")
    if _IL is not None:
        return int(d.replace(tzinfo=_IL).timestamp())
    return int((d - datetime.timedelta(hours=_israel_offset(d))).replace(tzinfo=datetime.timezone.utc).timestamp())


def _get(url, timeout=15, limit=None):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(limit + 1 if limit else -1)


def _parse(d):
    d = d.get("data") or {}
    keys = set()
    for it in (d.get("types") or {}).get("IMSRadar") or []:
        m = FRAME_RE.match(str(it.get("file_name") or ""))
        if m:
            keys.add(m.group(1))
    frames = sorted([k, to_unix(k)] for k in keys)
    bar = []
    cb = d.get("radar_colorbar") or d.get("radar_composite_colorbar") or {}
    items = cb.get("items") or {}
    for it in (items.values() if isinstance(items, dict) else items):
        try:
            c = str(it["color"])
            if re.fullmatch(r"#[0-9a-fA-F]{6}", c):
                bar.append([float(it["mark"]), c.lower()])
        except Exception:
            pass
    bar.sort(key=lambda x: -x[0])
    return frames, (bar if len(bar) >= 4 else COLORBAR), str(d.get("rain_radar_is_active", "1")) != "0"


def _fail(e):
    s = _state
    s["errors"] += 1
    s["error"] = repr(e)[:200]
    s["backoff"] = min(1800, max(60, s["backoff"] * 2))
    s["hold_until"] = time.time() + s["backoff"]
    print("radar:", s["error"], "next try in", s["backoff"], "s", flush=True)


def _refresh():
    """Read the frame list when it is stale; called by requests (the first waits, the rest
    get the list they find)."""
    now = time.time()
    with _lock:
        if now - _state["checked"] < LIST_TTL or now < _state["hold_until"]:
            return
        _state["checked"] = now          # claim the refresh: others serve what is there
    try:
        with _fetch_lock:
            _state["list_calls"] += 1
            d = json.loads(_get(LIST_URL).decode("utf-8"))
        frames, bar, active = _parse(d)
        if not frames and active:
            raise ValueError("no IMSRadar frames in the list")
        with _lock:
            _list.update(t=int(now), frames=frames, bar=bar, active=active)
            keep = {k for k, _ in frames}
            for k in list(_png):
                if k not in keep:
                    del _png[k]
            _state.update(backoff=0, error=None)
        _prefetch()
    except Exception as e:
        with _lock:
            _fail(e)


def _prefetch():
    """Fetch the frames not held yet, one by one, in the background."""
    with _lock:
        if _state["prefetching"]:
            return
        _state["prefetching"] = True

    def run():
        try:
            for k, _ in list(_list["frames"])[::-1]:      # newest first
                if k not in _png and time.time() >= _state["hold_until"]:
                    _fetch_frame(k)
        finally:
            _state["prefetching"] = False
    threading.Thread(target=run, daemon=True, name="radar-prefetch").start()


def _fetch_frame(key):
    if time.time() < _state["hold_until"]:
        return None
    try:
        with _fetch_lock:
            if key in _png:
                return _png[key]
            _state["frame_calls"] += 1
            b = _get(f"{SITE}/sites/default/files/ims_data/map_images/IMSRadar4GIS/IMSRadar4GIS_{key}_0.png",
                     timeout=20, limit=MAX_FRAME)
        if len(b) > MAX_FRAME or not b.startswith(b"\x89PNG"):
            raise ValueError(f"frame {key} is not a PNG")
        with _lock:
            if any(k == key for k, _ in _list["frames"]):
                _png[key] = b
        return b
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        with _lock:
            _fail(e)
    except Exception as e:
        with _lock:
            _fail(e)
    return None


def frames():
    """The list for /api/radar/frames."""
    _refresh()
    with _lock:
        return {"t": _list["t"], "on": 1 if _list["active"] else 0, "b": BOUNDS,
                "f": [list(x) for x in _list["frames"]], "c": [list(x) for x in _list["bar"]],
                "err": 1 if _state["error"] else 0}


def frame(key):
    """PNG bytes of a frame in the list, or None."""
    if not KEY_RE.match(key):
        return None
    with _lock:
        b = _png.get(key)
        known = any(k == key for k, _ in _list["frames"])
    if b is not None:
        return b
    if not known:
        _refresh()
        with _lock:
            known = any(k == key for k, _ in _list["frames"])
        if not known:
            return None
    return _fetch_frame(key)


def status():
    with _lock:
        return {"list_t": _list["t"], "frames": len(_list["frames"]), "held": len(_png),
                "active": _list["active"], **{k: v for k, v in _state.items()}}
