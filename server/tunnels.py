"""Road and rail tunnels, with an ESTIMATED height, for static/js/tunnels.js (docs/tunnels-research.md).

Source: OVER's table osm_tunnels (OpenStreetMap, ODbL, reloaded there every week): one row per tunnel way with its line,
highway / railway, names, ref, and open_start / open_end = "yes" where an open road or track goes on from that end.

No source publishes how high a tunnel lies. So a height here is ours: the ground of our DEM at the two portals and a straight
line between them (an even spread along the way where tunnels branch). `ok` says the estimate may be shown at all; it is
false where it plainly fails: an end that is no portal (an underground station), a line that comes out above the ground, a
grade no road or railway has.

Read once a day in the background; the last answer is kept in storage (state/tunnels-2.json), so neither a restart nor OVER
being down empties the map. TUNNELS_FILE points at a local file in the shape of OVER's answer.
"""
import io, json, math, os, threading, time, urllib.parse, urllib.request
from collections import defaultdict

import numpy as np

from server import keep

TABLE = "osm_tunnels"
API = os.environ.get("OVER_API", "https://www.over.org.il/api").rstrip("/")
KEPT = "tunnels-2"      # a new name when the list changes its shape, so that a restart reads it afresh
EVERY, AGAIN = 24 * 3600, 1800
Z, STEP, MIN_L = 13, 40, 60          # the DEM's zoom, metres between points, shorter tunnels get no height
ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "busway"}
MAIN = {"motorway", "trunk", "primary", "secondary", "tertiary"}
RAILS = {"rail": "rail", "light_rail": "light", "tram": "light", "funicular": "light"}
MAX_GRADE = {"road": 8.0, "rail": 4.0, "light": 8.0}   # percent, over a whole tunnel
_state = {"body": None, "t": 0, "error": None}


def _dist(a, b):
    return math.hypot((b[0] - a[0]) * 111320 * math.cos(math.radians(a[1])), (b[1] - a[1]) * 110574)


class Ground:
    """Our DEM's height at a point; NaN where there is none."""

    def __init__(self, src):
        self.src, self.tiles = src, {}

    def __call__(self, lon, lat):
        n, r = 2 ** Z, math.radians(lat)
        x, y = (lon + 180) / 360 * n, (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * n
        k = (int(x), int(y))
        if k not in self.tiles:
            from PIL import Image
            b = self.src.get(Z, *k)
            a = np.asarray(Image.open(io.BytesIO(b)).convert("RGB"), np.float32) if b else None
            if len(self.tiles) > 24:
                self.tiles.clear()
            self.tiles[k] = None if a is None else np.where(a[..., 2] == 1, np.nan, a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768)
        h = self.tiles[k]
        if h is None:
            return math.nan
        s = h.shape[0]
        px, py = min(max((x - k[0]) * s - .5, 0), s - 1.001), min(max((y - k[1]) * s - .5, 0), s - 1.001)
        i, j = int(px), int(py)
        u, v = px - i, py - j
        return float(h[j, i] * (1 - u) * (1 - v) + h[j, i + 1] * u * (1 - v) + h[j + 1, i] * (1 - u) * v + h[j + 1, i + 1] * u * v)


def _ways(features):
    out = []
    for f in features:
        p, g = f.get("properties") or {}, f.get("geometry") or {}
        base = (p.get("highway") or "").removesuffix("_link")
        kind = "road" if base in ROADS else RAILS.get(p.get("railway") or "")
        pts = [(round(c[0], 7), round(c[1], 7)) for c in g.get("coordinates") or []] if g.get("type") == "LineString" else []
        if not kind or len(pts) < 2:
            continue
        name = next((p[k] for k in ("tunnel_name_he", "tunnel_name", "name_he", "name") if p.get(k)), "")
        out.append({"id": int(p["osm_id"]), "k": kind, "n": str(name)[:80], "r": str(p.get("ref") or "")[:20], "pts": pts, "m": base in MAIN,
                    "open": (p.get("open_start") == "yes", p.get("open_end") == "yes")})
    return out


def _heights(ways, ground):
    """point -> estimated height, and the ends that are neither a portal nor joined to another tunnel."""
    adj, portal = defaultdict(list), set()
    for w in ways:
        for a, b in zip(w["pts"], w["pts"][1:]):
            d = max(.5, _dist(a, b))
            adj[a].append((b, d)); adj[b].append((a, d))
        portal.update(e for e, is_open in zip((w["pts"][0], w["pts"][-1]), w["open"]) if is_open)
    ends = {e for w in ways for e in (w["pts"][0], w["pts"][-1])}
    dead = {e for e in ends if len(adj[e]) == 1 and e not in portal}
    H, blind, seen = {}, set(), set()
    for s in list(adj):
        if s in seen:
            continue
        stack, group = [s], []
        seen.add(s)
        while stack:
            n = stack.pop(); group.append(n)
            for m, _ in adj[n]:
                if m not in seen:
                    seen.add(m); stack.append(m)
        fix = {n: ground(*n) for n in group if n in portal}
        fix = {n: h for n, h in fix.items() if h == h}
        if any(n in dead for n in group):
            blind.update(group)
        if not fix:
            continue
        free = [n for n in group if n not in fix]
        if free:
            ix = {n: i for i, n in enumerate(free)}
            A, b = np.zeros((len(free), len(free))), np.zeros(len(free))
            for n, i in ix.items():
                for m, d in adj[n]:
                    A[i, i] += 1 / d
                    if m in ix: A[i, ix[m]] -= 1 / d
                    else: b[i] += fix[m] / d
            try:
                fix.update(zip(free, np.linalg.solve(A, b).tolist()))
            except np.linalg.LinAlgError:
                continue
        H.update(fix)
    return H, blind, portal


def build(features, ground):
    """The list the page draws: [{id, k, n, r, m: a main road, o: [portal at its start, at its end], L, ok, p: [[lng, lat, height, ground]]}]."""
    ways = list({w["id"]: w for w in _ways(features)}.values())      # pages carry no order: a row may come twice
    H, blind, portal = _heights(ways, ground)
    out = []
    for w in ways:
        q, L, pts = [], 0.0, w["pts"]
        have = all(p in H for p in pts)
        for i, b in enumerate(pts):
            if i:
                a = pts[i - 1]
                d = _dist(a, b); m = max(1, math.ceil(d / STEP)); L += d
                for k in range(1, m):
                    f = k / m
                    q.append((a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, H[a] * (1 - f) + H[b] * f if have else math.nan))
            q.append((*b, H[b] if have else math.nan))
        g = [ground(x, y) for x, y, _ in q] if L >= MIN_L else []
        ok = L >= MIN_L and have and pts[0] not in blind and all(v == v for v in g)
        # a railway that does not run from portal to portal leads to a station under the ground, whose depth is unknown
        ok = ok and (w["k"] == "road" or (pts[0] in portal and pts[-1] in portal))
        if ok:
            over = sum(h > v + 2 for (_, _, h), v in zip(q, g)) / len(q)
            ok = over <= .03 and abs(q[-1][2] - q[0][2]) / L * 100 <= MAX_GRADE[w["k"]]
        if not g:
            q, g = [(*p, math.nan) for p in pts], pts
        num = lambda v: round(v, 1) if v == v else None
        out.append({"id": w["id"], "k": w["k"], "n": w["n"], "r": w["r"], "m": w["m"], "o": [pts[0] in portal, pts[-1] in portal], "L": round(L), "ok": ok,
                    "p": [[round(x, 6), round(y, 6), *((num(min(h, v)), num(v)) if ok else ())] for (x, y, h), v in zip(q, g)]})
    return out


def _fetch():
    path = os.environ.get("TUNNELS_FILE")
    if path:
        with open(path, encoding="utf8") as f:
            return json.load(f)["features"]
    out, page = [], 2000
    head = {"User-Agent": "omap.org.il tunnels"}
    if os.environ.get("OVER_API_KEY"):
        head["X-API-Key"] = os.environ["OVER_API_KEY"]
    while len(out) < 20000:
        u = f"{API}/tables/{TABLE}/features?" + urllib.parse.urlencode({"limit": page, "offset": len(out)})
        with urllib.request.urlopen(urllib.request.Request(u, headers=head), timeout=120) as r:
            d = json.load(r)
        out += d.get("features") or []
        if not d.get("features") or not d.get("exceededTransferLimit"):
            return out
    return out


def refresh(src):
    t = build(_fetch(), Ground(src))
    if not t:
        raise ValueError("no tunnels in the answer")
    d = {"t": t, "at": int(time.time())}
    _put(d)
    keep.save(KEPT, d)


def _put(d):
    _state.update(body=json.dumps({"ready": True, **d}, ensure_ascii=False, separators=(",", ":")), t=d["at"], error=None)


def start(src):
    def work():
        old = keep.load(KEPT)
        if old and old.get("t"):
            _put(old)
        while True:
            left = EVERY - (time.time() - _state["t"])
            if left > 0:
                time.sleep(left)
            try:
                refresh(src)
            except Exception as e:
                _state["error"] = type(e).__name__
                print("tunnels: could not refresh", repr(e)[:200], flush=True)
                time.sleep(AGAIN)
    threading.Thread(target=work, daemon=True).start()


def body():
    return _state["body"]
