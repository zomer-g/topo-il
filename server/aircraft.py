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

ADSBLOL_API_KEY (an xhostd secret, optional) is sent as x-api-key; set ADSBLOL_DAILY to
its tier's quota (adhoc 1,000, feeder 7,200). Nothing of the viewer goes upstream.

Data: adsb.lol, ODbL 1.0 (https://api.adsb.lol/docs, https://www.adsb.lol/docs/privacy-license).
"""
import json, os, threading, time, urllib.error, urllib.request

URL = "https://api.adsb.lol/v2/point/31.6/35.0/250"
ASK_TTL = 90          # keep polling this long after the last viewer's request
MIN_GAP = float(os.environ.get("AIRCRAFT_MIN_S", "12"))
DAILY = int(os.environ.get("ADSBLOL_DAILY", "500"))
BUDGET_SHARE = 0.8    # leave a fifth of the quota spare
BURST = max(3, min(60, DAILY // 12))
TRAIL_S = 20 * 60     # positions kept per aircraft for the trail
STALE_POS = 60        # drop aircraft whose last position is older than this (s)

_lock = threading.Lock()
_wake = threading.Event()
_data = {"t": 0, "a": []}          # t: upstream "now" (ms); a: compact rows
_trails = {}                       # hex -> [[t_ms, lon, lat, alt_ft or None], ...]
_state = {"last_ask": 0, "tokens": float(BURST), "refill_t": time.time(), "hold_until": 0,
          "calls": 0, "errors": 0, "error": None, "last_call": 0, "started": False}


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


def _loop():
    while True:
        now = time.time()
        if now - _state["last_ask"] > ASK_TTL:
            _wake.wait(30); _wake.clear(); continue
        gap = next_gap()
        if gap > 0:
            _wake.wait(min(gap, 30)); _wake.clear(); continue
        _call()


def start():
    if _state["started"]: return
    _state["started"] = True
    threading.Thread(target=_loop, daemon=True, name="aircraft").start()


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
            "polling": time.time() - s["last_ask"] <= ASK_TTL}
