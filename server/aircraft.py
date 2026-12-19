"""Live aircraft over Israel from adsb.lol, for the aircraft tool (static/js/aircraft.js).

One upstream call (/v2/point, 250 nm around the middle of the country) serves every
viewer: browsers ask /api/aircraft, never adsb.lol (it sends no CORS headers, and its
keyless quota is 500 requests a day per IP, so a call per browser would not last an hour).

The background thread calls upstream only while someone has asked in the last ASK_TTL
seconds, and spends a token bucket: tokens refill at BUDGET_SHARE of the daily quota
(ADSBLOL_DAILY, 500 without a key) and pile up to BURST while nobody looks, so the first
minutes of a visit get an update every MIN_GAP seconds and then the pace falls to what
the quota allows (about one every 3.5 min without a key). A 429 empties the bucket and
waits its Retry-After. The browser moves the aircraft between updates by their speed
and course, so a slow pace still looks live.

History: every snapshot is also kept, an hour per file (aircraft/hist/YYYYMMDDHH.json.gz,
UTC, in object storage, or AIRCRAFT_HIST_DIR / the temp folder when there is no bucket),
and while nobody watches the thread still takes one every REC_S seconds (360 by
default, 240 calls a day), so /api/aircraft/history can replay any time since the
recording began. The archive adsb.lol publishes (github.com/adsblol/globe_history_*) is
about 4 GB a day for the whole world, too much to fetch for one country here.

ADSBLOL_API_KEY (an xhostd secret, optional) is sent as x-api-key; set ADSBLOL_DAILY to
its tier's quota (adhoc 1,000, feeder 7,200). Nothing of the viewer goes upstream.

Data: adsb.lol, ODbL 1.0 (https://api.adsb.lol/docs, https://www.adsb.lol/docs/privacy-license).
"""
import datetime, gzip, json, os, tempfile, threading, time, urllib.error, urllib.request
from collections import OrderedDict

from server import keep

URL = "https://api.adsb.lol/v2/point/31.6/35.0/250"
ASK_TTL = 90          # keep polling this long after the last viewer's request
MIN_GAP = float(os.environ.get("AIRCRAFT_MIN_S", "12"))
DAILY = int(os.environ.get("ADSBLOL_DAILY", "500"))
BUDGET_SHARE = 0.8    # leave a fifth of the quota spare
BURST = max(3, min(60, DAILY // 12))
TRAIL_S = 20 * 60     # positions kept per aircraft for the trail
STALE_POS = 60        # drop aircraft whose last position is older than this (s)
REC_S = float(os.environ.get("AIRCRAFT_REC_S", "360"))   # a snapshot at least this often, watched or not
HIST_PREFIX = "aircraft/hist/"
HIST_MAX_SPAN = 3 * 3600 * 1000   # longest window one history request may ask (ms)

_lock = threading.Lock()
_wake = threading.Event()
_data = {"t": 0, "a": []}          # t: upstream "now" (ms); a: compact rows
_trails = {}                       # hex -> [[t_ms, lon, lat, alt_ft or None], ...]
_hours = OrderedDict()             # "YYYYMMDDHH" -> [[t_ms, rows], ...] (an LRU of hour files)
_hist = {"first": None, "lock": threading.Lock()}
_state = {"last_ask": 0, "tokens": float(BURST), "refill_t": time.time(), "hold_until": 0,
          "calls": 0, "errors": 0, "error": None, "last_call": 0, "started": False, "kept": 0}
KEEP_S = 60           # the bucket goes to storage at most this often, so a restart does not refill it


def _rate():
    return DAILY * BUDGET_SHARE / 86400.0


def _refill(now):
    s = _state
    s["tokens"] = min(BURST, s["tokens"] + (now - s["refill_t"]) * _rate())
    s["refill_t"] = now


def next_gap():
    """Seconds until the next upstream call can happen."""
    now = time.time()
    s = _state
    _refill(now)
    wait_tokens = 0 if s["tokens"] >= 1 else (1 - s["tokens"]) / _rate()
    return max(0.0, s["hold_until"] - now, s["last_call"] + MIN_GAP - now, wait_tokens)


def _num(v, nd=None):
    if isinstance(v, (int, float)):
        return round(v, nd) if nd is not None else v
    return None


def compact(ac):
    """One upstream record as a short row (see the field list in /api/aircraft)."""
    if not isinstance(ac.get("lat"), (int, float)) or not isinstance(ac.get("lon"), (int, float)):
        return None
    seen = ac.get("seen_pos", ac.get("seen", 0)) or 0
    if seen > STALE_POS:
        return None
    alt = ac.get("alt_baro")
    ground = alt == "ground"
    cs = (ac.get("flight") or "").strip()
    return [
        str(ac.get("hex", ""))[:7],
        cs[:8],
        round(ac["lon"], 5), round(ac["lat"], 5),
        0 if ground else _num(alt),
        _num(ac.get("alt_geom")),
        _num(ac.get("gs"), 1),
        _num(ac.get("track", ac.get("true_heading")), 1),
        _num(ac.get("baro_rate", ac.get("geom_rate"))),
        (ac.get("t") or "")[:6],
        (ac.get("r") or "")[:10],
        (ac.get("squawk") or "")[:4],
        (ac.get("category") or "")[:2],
        round(seen, 1),
        1 if ground else 0,
        (ac.get("emergency") or "") if ac.get("emergency") not in (None, "none") else "",
        1 if ac.get("dbFlags", 0) & 1 else 0,     # military, by adsb.lol's database
        "m" if ac.get("mlat") else ("t" if ac.get("tisb") else ""),
    ]


def _store(body):
    d = json.loads(body)
    now_ms = int(d.get("now") or time.time() * 1000)
    rows = [r for r in (compact(a) for a in d.get("ac") or []) if r]
    with _lock:
        _data["t"] = now_ms
        _data["a"] = rows
        cut = now_ms - TRAIL_S * 1000
        for r in rows:
            t = now_ms - int(r[13] * 1000)
            tr = _trails.setdefault(r[0], [])
            if not tr or tr[-1][0] < t:
                tr.append([t, r[2], r[3], r[4] if r[4] is not None else r[5]])
        for h in list(_trails):
            tr = [p for p in _trails[h] if p[0] >= cut]
            if tr: _trails[h] = tr
            else: del _trails[h]
    _record(now_ms, rows)


# ---------- history: one file per UTC hour ----------
def _hour_key(t_ms):
    return datetime.datetime.fromtimestamp(t_ms / 1000, datetime.timezone.utc).strftime("%Y%m%d%H")


def _local_dir():
    d = os.environ.get("AIRCRAFT_HIST_DIR") or os.path.join(tempfile.gettempdir(), "topo-il-aircraft")
    os.makedirs(d, exist_ok=True)
    return d


def _use_s3():
    return bool(os.environ.get("S3_BUCKET"))


def _read_hour(key):
    try:
        if _use_s3():
            from server.tiles import s3, bucket
            body = s3().get_object(Bucket=bucket(), Key=HIST_PREFIX + key + ".json.gz")["Body"].read()
        else:
            with open(os.path.join(_local_dir(), key + ".json.gz"), "rb") as f:
                body = f.read()
        return json.loads(gzip.decompress(body))["s"]
    except Exception:
        return []


def _write_hour(key, snaps):
    body = gzip.compress(json.dumps({"s": snaps}, separators=(",", ":")).encode(), 6)
    try:
        if _use_s3():
            from server.tiles import s3, bucket
            s3().put_object(Bucket=bucket(), Key=HIST_PREFIX + key + ".json.gz", Body=body, ContentType="application/gzip")
        else:
            with open(os.path.join(_local_dir(), key + ".json.gz"), "wb") as f:
                f.write(body)
    except Exception as e:
        print("aircraft: storing history failed", repr(e), flush=True)


def _hour(key, current=False):
    """The snapshots of one hour, from the cache or storage (past hours never change)."""
    with _hist["lock"]:
        if key in _hours:
            _hours.move_to_end(key)
            return _hours[key]
    snaps = _read_hour(key)
    with _hist["lock"]:
        if key in _hours:      # another thread read it meanwhile
            return _hours[key]
        _hours[key] = snaps
        while len(_hours) > 72:
            _hours.popitem(last=False)
    return snaps


def _record(t_ms, rows):
    key = _hour_key(t_ms)
    snaps = _hour(key)
    with _hist["lock"]:
        if snaps and snaps[-1][0] >= t_ms:
            return
        snaps.append([t_ms, rows])
        data = list(snaps)
        if _hist["first"] is None or t_ms < _hist["first"]:
            _hist["first"] = t_ms
    _write_hour(key, data)
    _idx_record(key, t_ms, rows)


def _find_first():
    """The time of the oldest kept snapshot (once, at start)."""
    try:
        if _use_s3():
            from server.tiles import s3, bucket
            r = s3().list_objects_v2(Bucket=bucket(), Prefix=HIST_PREFIX, MaxKeys=1)
            keys = [o["Key"][len(HIST_PREFIX):len(HIST_PREFIX) + 10] for o in r.get("Contents", [])]
        else:
            keys = sorted(f[:10] for f in os.listdir(_local_dir()) if f.endswith(".json.gz"))[:1]
        if keys:
            snaps = _hour(keys[0])
            if snaps:
                with _hist["lock"]:
                    t = snaps[0][0]
                    if _hist["first"] is None or t < _hist["first"]:
                        _hist["first"] = t
    except Exception as e:
        print("aircraft: listing history failed", repr(e), flush=True)


def history(t0, t1):
    """Snapshots with t0 <= t <= t1 (ms), at most HIST_MAX_SPAN long."""
    t1 = min(t1, t0 + HIST_MAX_SPAN, int(time.time() * 1000))
    out = []
    t = t0 - t0 % 3600000
    while t <= t1:
        for snap in _hour(_hour_key(t)):
            if t0 <= snap[0] <= t1:
                out.append(snap)
        t += 3600000
    return {"s": out, "first": _hist["first"], "rec": REC_S}


TRACK_MAX_SPAN = 26 * 3600 * 1000   # longest window one track request may ask (ms): an Israel day and a little
TRACK_STEP = 30 * 1000              # at most one point per this many ms (live hours have one every 12 s)
TRACK_GAP = 20 * 60 * 1000          # a pause longer than this starts a new appearance
_tracks = OrderedDict()             # (hex, t0, t1) -> answer, for windows wholly in the past


def _hour_peek(key):
    """One hour's snapshots without adding it to the hour cache (a track reads many hours once)."""
    with _hist["lock"]:
        if key in _hours:
            return _hours[key]
    return _read_hour(key)


def track(hex_, t0, t1):
    """Every recorded place of one aircraft in [t0, t1] (ms, at most TRACK_MAX_SPAN), split into
    appearances. Reads the hour files one at a time and keeps only that aircraft's rows, so the
    memory cost is one hour file. Answers for windows that ended over an hour ago are kept (16)."""
    hex_ = hex_.lower()
    now = int(time.time() * 1000)
    t1 = min(t1, t0 + TRACK_MAX_SPAN, now)
    done = t1 < now - 3600 * 1000
    ck = (hex_, t0, t1)
    if done:
        with _hist["lock"]:
            if ck in _tracks:
                _tracks.move_to_end(ck)
                return _tracks[ck]
    pts, meta = [], None
    t = t0 - t0 % 3600000
    while t <= t1:
        for st, rows in _hour_peek(_hour_key(t)):
            if not (t0 <= st <= t1):
                continue
            for r in rows:
                if r[0] != hex_:
                    continue
                ts = st - int(r[13] * 1000)
                if pts and ts - pts[-1][0] < TRACK_STEP:
                    break
                alt = r[4] if r[4] is not None else r[5]
                pts.append([ts, r[2], r[3], 0 if r[14] else alt, r[6], r[7], r[14]])
                meta = r
                break
        t += 3600000
    legs = []
    for i, p in enumerate(pts):
        if not legs or p[0] - pts[i - 1][0] > TRACK_GAP:
            legs.append([p[0], p[0], i, i])
        legs[-1][1] = p[0]
        legs[-1][3] = i
    out = {"hex": hex_, "t0": t0, "t1": t1, "p": pts,
           "legs": legs,   # [start ms, end ms, first point index, last point index]
           "r": meta,      # the aircraft's latest row in the window (callsign, type, registration...)
           "first": _hist["first"], "gap": TRACK_GAP}
    if done:
        with _hist["lock"]:
            _tracks[ck] = out
            while len(_tracks) > 16:
                _tracks.popitem(last=False)
    return out


# ---------- search over the recorded hours (the tool's search box) ----------
# Each hour gets a small index: one line per aircraft seen in it, "hex|callsign|registration|
# type|first s|last s" (callsigns joined by "," when it flew under several). Past hours never
# change, so their index is also written to storage (aircraft/idx/v1/YYYYMMDDHH.txt) and a
# restart reads those few KB instead of the hour files. The current hour's index is kept up to
# date by _record. Memory: about 150 lines of 40 bytes per hour, 9 days kept.
IDX_PREFIX = "aircraft/idx/v1/"
FIND_MAX_SPAN = 9 * 24 * 3600 * 1000
FIND_BUDGET_S = 6.0           # a search builds missing hour indexes for at most this long, then answers partial
_idx = OrderedDict()           # hour key -> {hex: [cs set, reg, type, first s, last s]} (current) or str (past)
_idx_lock = threading.Lock()


def _idx_lines(d):
    return "\n".join(f"{h}|{','.join(sorted(v[0]))}|{v[1]}|{v[2]}|{v[3]}|{v[4]}" for h, v in d.items())


def _idx_add(d, st, rows):
    for r in rows:
        ts = int((st - r[13] * 1000) / 1000)
        v = d.get(r[0])
        if v is None:
            d[r[0]] = v = [set(), "", "", ts, ts]
        if r[1]: v[0].add(r[1])
        if r[10]: v[1] = r[10]
        if r[9]: v[2] = r[9]
        v[3] = min(v[3], ts); v[4] = max(v[4], ts)


def _idx_read(key):
    try:
        if _use_s3():
            from server.tiles import s3, bucket
            return s3().get_object(Bucket=bucket(), Key=IDX_PREFIX + key + ".txt")["Body"].read().decode()
        with open(os.path.join(_local_dir(), "idx-" + key + ".txt"), encoding="utf-8") as f:
            return f.read()
    except Exception:
        return None


def _idx_write(key, text):
    try:
        if _use_s3():
            from server.tiles import s3, bucket
            s3().put_object(Bucket=bucket(), Key=IDX_PREFIX + key + ".txt", Body=text.encode(), ContentType="text/plain")
        else:
            with open(os.path.join(_local_dir(), "idx-" + key + ".txt"), "w", encoding="utf-8") as f:
                f.write(text)
    except Exception as e:
        print("aircraft: storing an index failed", repr(e), flush=True)


def _hour_idx(key, cur_key):
    """The index of one hour: a dict for the current hour, a text for past ones."""
    with _hist["lock"]:
        if key in _idx:
            _idx.move_to_end(key)
            return _idx[key]
    if key == cur_key:
        d = {}
        for st, rows in _hour(key):   # the current hour is in the hour cache anyway
            _idx_add(d, st, rows)
        out = d
    else:
        out = _idx_read(key)
        if out is None:
            d = {}
            for st, rows in _hour_peek(key):
                _idx_add(d, st, rows)
            out = _idx_lines(d)
            _idx_write(key, out)
    with _hist["lock"]:
        _idx[key] = out
        while len(_idx) > 9 * 24 + 4:
            _idx.popitem(last=False)
    return out


def _idx_record(key, t_ms, rows):
    """_record's part: the current hour's index takes the new snapshot; the hour before is frozen."""
    with _hist["lock"]:
        d = _idx.get(key)
        if isinstance(d, dict):
            _idx_add(d, t_ms, rows)
        prev = _hour_key(t_ms - 3600 * 1000)
        p = _idx.get(prev)
        if isinstance(p, dict):
            _idx[prev] = text = _idx_lines(p)
        else:
            text = None
    if text is not None:
        _idx_write(prev, text)


def _norm(s):
    return "".join(ch for ch in (s or "").upper() if ch.isalnum())


def find(q, t0, t1, reg_hex=None):
    """Aircraft recorded in [t0, t1] (ms, at most FIND_MAX_SPAN) whose callsign or registration holds
    q, or whose ICAO address starts with it (or is reg_hex, the registry's answer for a registration).
    Each: hex, callsigns, registration, type, and the times it was seen ([first, last] s, one span
    per stretch without a gap over TRACK_GAP). partial: hours that were not indexed in time."""
    Q = _norm(q)
    now = int(time.time() * 1000)
    t1 = min(t1, now)
    t0 = max(t0, t1 - FIND_MAX_SPAN, _hist["first"] or t1)
    cur_key = _hour_key(now)
    hits, missing, started = {}, 0, time.time()
    t = t1 - t1 % 3600000
    while t >= t0 - t0 % 3600000:      # newest hour first, so a partial answer has the recent ones
        key = _hour_key(t)
        t -= 3600000
        with _hist["lock"]:
            ready = key in _idx
        if not ready and time.time() - started > FIND_BUDGET_S:
            missing += 1
            continue
        with _idx_lock if not ready else _nolock:
            idx = _hour_idx(key, cur_key)
        lines = idx.items() if isinstance(idx, dict) else (
            (ln.split("|", 1)[0], ln.split("|")[1:]) for ln in idx.split("\n") if ln)
        for h, v in lines:
            if isinstance(v, list) and isinstance(v[0], set):
                css, reg, typ, a, b = ",".join(sorted(v[0])), v[1], v[2], v[3], v[4]
            else:
                css, reg, typ, a, b = v[0], v[1], v[2], int(v[3]), int(v[4])
            if not (h == reg_hex or Q and (any(Q in _norm(c) for c in css.split(",")) or Q in _norm(reg)
                                          or (len(Q) >= 4 and h.upper().startswith(Q)))):
                continue
            if b * 1000 < t0 or a * 1000 > t1:
                continue
            e = hits.get(h)
            if e is None:
                e = hits[h] = {"hex": h, "cs": [], "r": reg, "t": typ, "spans": []}
            for c in css.split(","):
                if c and c not in e["cs"]: e["cs"].append(c)
            e["r"] = e["r"] or reg
            e["t"] = e["t"] or typ
            e["spans"].append([a, b])
    out = []
    for e in hits.values():
        sp = sorted(e["spans"])
        merged = []
        for a, b in sp:
            if merged and a - merged[-1][1] <= TRACK_GAP / 1000:
                merged[-1][1] = max(merged[-1][1], b)
            else:
                merged.append([a, b])
        e["spans"] = merged
        e["last"] = merged[-1][1]
        e["cs"] = e["cs"][:6]
        out.append(e)
    out.sort(key=lambda e: -e["last"])
    return {"q": q, "t0": t0, "t1": t1, "a": out[:40], "more": max(0, len(out) - 40),
            "partial": missing, "first": _hist["first"]}


class _NoLock:
    def __enter__(self): return self
    def __exit__(self, *a): return False


_nolock = _NoLock()


def warm_index(days=8):
    """At start: index the last days in the background, so the first search is quick."""
    def run():
        time.sleep(20)
        now = int(time.time() * 1000)
        cur_key = _hour_key(now)
        t = now - now % 3600000
        first = _hist["first"] or 0
        for _ in range(days * 24):
            if t + 3600000 < first:
                break
            with _idx_lock:
                _hour_idx(_hour_key(t), cur_key)
            t -= 3600000
            time.sleep(0.05)
    threading.Thread(target=run, daemon=True, name="aircraft-idx").start()


def history_range():
    return {"first": _hist["first"], "last": _data["t"] or None, "rec": REC_S}


def _call():
    hdr = {"User-Agent": "topo-il aircraft layer (omap.org.il)", "Accept": "application/json"}
    key = os.environ.get("ADSBLOL_API_KEY")
    if key: hdr["x-api-key"] = key
    s = _state
    s["last_call"] = time.time()
    s["tokens"] -= 1
    s["calls"] += 1
    try:
        with urllib.request.urlopen(urllib.request.Request(URL, headers=hdr), timeout=20) as r:
            _store(r.read())
        s["error"] = None
    except urllib.error.HTTPError as e:
        s["errors"] += 1
        s["error"] = f"HTTP {e.code}"
        if e.code == 429:
            try: ra = float(e.headers.get("Retry-After") or 0)
            except ValueError: ra = 0
            s["tokens"] = 0
            s["hold_until"] = time.time() + max(ra, 300)
        else:
            s["hold_until"] = time.time() + 60
    except Exception as e:  # network, timeout, bad JSON
        s["errors"] += 1
        s["error"] = type(e).__name__
        s["hold_until"] = time.time() + 30
    if s["last_call"] - s["kept"] >= KEEP_S:
        s["kept"] = s["last_call"]
        keep.save("aircraft", {"t": s["last_call"], "tokens": s["tokens"], "last_call": s["last_call"],
                               "hold_until": s["hold_until"]})


def _restore():
    """Pick up the bucket where the last process left it, refilled for the time since."""
    k = keep.load("aircraft")
    if not k: return
    now, s = time.time(), _state
    try:
        s["tokens"] = min(BURST, float(k["tokens"]) + max(0.0, now - float(k["t"])) * _rate())
        s["refill_t"] = now
        s["last_call"] = max(s["last_call"], float(k.get("last_call") or 0))
        s["hold_until"] = max(s["hold_until"], float(k.get("hold_until") or 0))
        s["kept"] = s["last_call"]
        print(f"aircraft: kept bucket {s['tokens']:.1f} tokens", flush=True)
    except (KeyError, TypeError, ValueError):
        pass


def _loop():
    _restore()
    while True:
        now = time.time()
        if now - _state["last_ask"] > ASK_TTL:
            # nobody watching: one snapshot every REC_S for the history, when a token is there
            if now - _state["last_call"] >= REC_S and now >= _state["hold_until"]:
                _refill(now)
                if _state["tokens"] >= 1:
                    _call(); continue
            _wake.wait(30); _wake.clear(); continue
        gap = next_gap()
        if gap > 0:
            _wake.wait(min(gap, 30)); _wake.clear(); continue
        _call()


def start():
    if _state["started"]: return
    _state["started"] = True
    threading.Thread(target=_loop, daemon=True, name="aircraft").start()
    threading.Thread(target=_find_first, daemon=True, name="aircraft-hist").start()
    warm_index()


def snapshot():
    """The latest rows; marks a viewer so the thread keeps (or starts) polling."""
    start()
    first = time.time() - _state["last_ask"] > ASK_TTL
    _state["last_ask"] = time.time()
    if first: _wake.set()
    with _lock:
        return {"t": _data["t"], "a": _data["a"], "next": round(next_gap(), 1), "err": _state["error"]}


def trail(hex_):
    with _lock:
        return list(_trails.get(hex_.lower(), []))


def status():
    s = _state
    return {"calls": s["calls"], "errors": s["errors"], "error": s["error"], "tokens": round(s["tokens"], 2),
            "burst": BURST, "daily": DAILY, "key": bool(os.environ.get("ADSBLOL_API_KEY")),
            "next": round(next_gap(), 1), "aircraft": len(_data["a"]), "t": _data["t"],
            "polling": time.time() - s["last_ask"] <= ASK_TTL, "history_from": _hist["first"], "rec_s": REC_S}
