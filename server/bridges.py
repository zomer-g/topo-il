"""Road and rail bridges, with an ESTIMATED height, for static/js/bridges.js (docs/tunnels-research.md, "גשרים").

Source: OVER's table osm_bridges (OpenStreetMap, ODbL, reloaded there every week): one row per way on a bridge, and
open_start / open_end = "yes" where a road or track that is not on a bridge goes on from that end.

No source publishes how high a bridge stands. A height here is ours: the ground of our DEM where the bridge comes down to it
and a straight line between (the reckoning of server/tunnels.py). That finds a bridge over a valley. An overpass on flat
ground has no height this way, so it stays a line on the map: `ok` only when some bridge of a connected group stands at
least TALL metres over the ground, and nothing in the group fails.

The list holds the others too, as plain lines: the page draws its own in place of the base map's, whose tiles do not say
which bridge is which. BRIDGES_FILE points at a local file in the shape of OVER's answer.
"""
import math
from collections import defaultdict

from server.tunnels import Daily, _dist, _heights

STEP, TALL, MIN_L = 20, 3.0, 25      # metres between points; the least height over the ground, and length, of a bridge that is raised
MAX_GRADE = {"road": 10.0, "rail": 4.5}
MINOR = {"unclassified", "residential", "living_street", "road"}
MAIN = {"motorway", "trunk", "primary", "secondary", "tertiary"}
RAILS = {"rail": "rail", "narrow_gauge": "rail", "light_rail": "transit", "tram": "transit", "subway": "transit"}   # the base map's classes
WIDTH = {"motorway": 11, "trunk": 10, "primary": 10, "secondary": 10, "tertiary": 9, "minor": 8, "rail": 6, "transit": 5}


def _num(v, low, high):
    try:
        v = float(str(v).split()[0])
    except (ValueError, IndexError):
        return None
    return v if low <= v <= high else None


def _ways(features):
    out = []
    for f in features:
        p, g = f.get("properties") or {}, f.get("geometry") or {}
        hw = p.get("highway") or ""
        base = hw.removesuffix("_link")
        cls = base if base in MAIN else "minor" if hw in MINOR else RAILS.get(p.get("railway") or "")
        pts = [(round(c[0], 7), round(c[1], 7)) for c in g.get("coordinates") or []] if g.get("type") == "LineString" else []
        if not cls or len(pts) < 2:
            continue
        ramp, lanes = hw.endswith("_link"), _num(p.get("lanes"), 1, 10)
        w = _num(p.get("width"), 3, 60) or (lanes * 3.5 + 2 if lanes else 6.5 if ramp else WIDTH[cls])
        name = next((p[k] for k in ("bridge_name_he", "bridge_name", "name_he", "name") if p.get(k)), "")
        out.append({"id": int(p["osm_id"]), "c": cls, "ramp": int(ramp), "n": str(name)[:80], "r": str(p.get("ref") or "")[:20], "w": round(w, 1),
                    "pts": pts, "open": (p.get("open_start") == "yes", p.get("open_end") == "yes")})
    return out


def _groups(ways):
    """Ways that share a point, together: one bridge is often several ways in a row."""
    up = list(range(len(ways)))

    def top(i):
        while up[i] != i:
            up[i] = up[up[i]]
            i = up[i]
        return i
    at = {}
    for i, w in enumerate(ways):
        for p in w["pts"]:
            up[top(i)] = top(at.setdefault(p, i))
    out = defaultdict(list)
    for i, w in enumerate(ways):
        out[top(i)].append(w)
    return list(out.values())


def _deck(w, H, blind, ground):
    """The way's points every STEP metres as [lng, lat, height, ground], its length and height over the ground; None when it fails."""
    q, L, pts = [], 0.0, w["pts"]
    if not all(p in H for p in pts) or pts[0] in blind:
        return None
    for i, b in enumerate(pts):
        if i:
            a = pts[i - 1]
            d = _dist(a, b)
            L += d
            m = max(1, math.ceil(d / STEP))
            q += [(a[0] + (b[0] - a[0]) * k / m, a[1] + (b[1] - a[1]) * k / m, H[a] + (H[b] - H[a]) * k / m) for k in range(1, m)]
        q.append((*b, H[b]))
    g = [ground(x, y) for x, y, _ in q]
    if any(v != v for v in g) or sum(v > h + 2 for (_, _, h), v in zip(q, g)) / len(q) > .05:
        return None
    if abs(q[-1][2] - q[0][2]) > 1 and abs(q[-1][2] - q[0][2]) / max(L, 1) * 100 > MAX_GRADE["rail" if w["c"] in ("rail", "transit") else "road"]:
        return None
    return [[round(x, 6), round(y, 6), round(max(h, v), 1), round(v, 1)] for (x, y, h), v in zip(q, g)], L, max(h - v for (_, _, h), v in zip(q, g))


def build(features, ground):
    """The list the page draws: [{id, c: the base map's class, ramp, n, r, w: width, L, ok, p: [[lng, lat, height, ground]] or [[lng, lat]]}]."""
    ways = list({w["id"]: w for w in _ways(features)}.values())      # pages carry no order: a row may come twice
    ways.sort(key=lambda w: (int((w["pts"][0][0] + 180) / 360 * 8192), w["pts"][0][1]))      # tile after tile of the DEM
    H, blind, _ = _heights(ways, ground)
    out = []
    for group in _groups(ways):
        decks = [_deck(w, H, blind, ground) for w in group]
        ok = all(decks) and max(d[2] for d in decks) >= TALL and sum(d[1] for d in decks) >= MIN_L
        for w, d in zip(group, decks):
            L = d[1] if d else sum(_dist(a, b) for a, b in zip(w["pts"], w["pts"][1:]))
            out.append({**{k: w[k] for k in ("id", "c", "ramp", "n", "r", "w")}, "L": round(L), "ok": ok,
                        "p": d[0] if ok else [[round(x, 6), round(y, 6)] for x, y in w["pts"]]})
    return out


DAILY = Daily("bridges", "osm_bridges", "bridges-1", build, "BRIDGES_FILE")
start, body = DAILY.start, DAILY.body
