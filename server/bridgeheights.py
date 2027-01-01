"""How high a raised bridge stands, from everything around it (server/bridges.py).

The ground at a bridge's two ends is not enough: our DEM is older than many roads and shows the valley as it was before the
road was built, so the ends came out far too low (road 16 at Motza: 22 m under the mouth of its tunnel, 60 m away). So the
bridge is reckoned together with the roads that go on from it, up to REACH metres, as one line that
  - bends gently and climbs no more than a road can,
  - keeps to the ground, loosely beside the bridge and firmly farther off, and to the mouths of tunnels,
  - passes high enough over whatever goes under it,
  - goes level with the other carriageway beside it,
  - and stands at the height an approved plan gives, where one was read (Plans).
Still an ESTIMATE. The roads and railways come from OVER's osm_roads and osm_railways, whose lines share their points with osm_bridges.
"""
import heapq
import math
from collections import defaultdict

import numpy as np
from scipy.sparse import csr_matrix, identity
from scipy.sparse.linalg import spsolve

REACH, STEP = 320, 20                       # metres of road beside a bridge; metres between reckoned points
RAILS = {"rail": "rail", "narrow_gauge": "rail", "light_rail": "transit", "tram": "transit", "subway": "transit", "funicular": "transit"}
GRADE = {"rail": .035, "transit": .06}       # the steepest a line climbs; a road below, a ramp a little more
ROAD, RAMP = .065, .08
OVER_ROAD, OVER_PATH, OVER_RAIL = 6.7, 4.2, 7.7             # from the road below to the top of the deck: the gap and the deck itself
SMALL = {"service", "track", "pedestrian"}
MX = 111320.0
LAND, FALL = 1.5, 45.0                      # a road that has come this near the ground (metres) is on it after so many more, and stays
TWIN = ("motorway", "trunk", "primary", "secondary", "tertiary")
DEEP = 20.0                                 # a height this far under the ground is of a tunnel below, not of the road here
NEAR, ALONG = 13.0, .9                     # a road is an axis of a plan when it lies this near (metres) and runs along it (cosine)


def dist(a, b):
    return math.hypot((b[0] - a[0]) * MX * math.cos(math.radians(a[1])), (b[1] - a[1]) * 110574)


def roads_of(features):
    """osm_roads rows -> {id: way}."""
    out = {}
    for f in features:
        p, g = f.get("properties") or {}, f.get("geometry") or {}
        if g.get("type") != "LineString" or len(g.get("coordinates") or []) < 2:
            continue
        t = p.get("tag_value") or ""
        t = RAILS.get(t, t)
        pts = [(round(c[0], 7), round(c[1], 7)) for c in g["coordinates"]]
        xs, ys = [q[0] for q in pts], [q[1] for q in pts]
        out[int(p["osm_id"])] = {"id": int(p["osm_id"]), "t": t, "ramp": t.endswith("_link"), "small": t in SMALL, "tunnel": bool(p.get("tunnel")) and p["tunnel"] != "no",
                                 "bridge": bool(p.get("bridge")) and p["bridge"] != "no", "lanes": p.get("lanes"), "ref": p.get("ref") or "",
                                 "pts": pts, "box": (min(xs), min(ys), max(xs), max(ys))}
    return out


class Plans:
    """Heights along road axes as approved plans give them: OVER's road_plan_levels, a point every 20 to 40 metres."""

    def __init__(self, features=()):
        axes, self.names = defaultdict(list), {}
        for f in features:
            p, g = f.get("properties") or {}, f.get("geometry") or {}
            try:
                axes[str(p["plan"]), str(p["axis"])].append((float(p["station"]), float(g["coordinates"][0]), float(g["coordinates"][1]), float(p["height"])))
            except (KeyError, TypeError, ValueError, IndexError):
                continue
            self.names[str(p["plan"])] = {"n": str(p.get("plan_name") or "")[:120], "u": u if (u := str(p.get("url") or "")).startswith("https://") else ""}
        self.segs = [(plan, a[1:], b[1:]) for (plan, _), q in axes.items() for a, b in zip(sorted(q), sorted(q)[1:])]

    def axis(self, plan):
        """The line of a plan that has one axis, [(lng, lat, height)], or None."""
        s = [(a, b) for p, a, b in self.segs if p == plan]
        return [s[0][0], *(b for _, b in s)] if s and all(a[1] == b[0] for a, b in zip(s, s[1:])) else None

    def within(self, x0, y0, x1, y1):
        """The same, with only what lies in a box."""
        out = Plans()
        out.names = self.names
        out.segs = [s for s in self.segs if max(s[1][0], s[2][0]) > x0 and min(s[1][0], s[2][0]) < x1 and max(s[1][1], s[2][1]) > y0 and min(s[1][1], s[2][1]) < y1]
        return out

    def at(self, a, p, b):
        """(height, plan) at the point p of a road that runs from a to b, or None."""
        kx, best = MX * math.cos(math.radians(p[1])), (NEAR, None)
        ux, uy = (b[0] - a[0]) * kx, (b[1] - a[1]) * 110574
        for plan, s, e in self.segs:
            dx, dy = (e[0] - s[0]) * kx, (e[1] - s[1]) * 110574
            l = math.hypot(dx, dy)
            if l < .5 or abs(ux * dx + uy * dy) < ALONG * l * math.hypot(ux, uy):
                continue
            x, y = (p[0] - s[0]) * kx, (p[1] - s[1]) * 110574
            f = (x * dx + y * dy) / l / l
            d = abs(x * dy - y * dx) / l
            if -.02 <= f <= 1.02 and d < best[0]:
                best = d, (s[2] + (e[2] - s[2]) * min(1, max(0, f)), plan)
        return best[1]


def _cross(a, b, c, d):
    """Where the segments ab and cd cross, as shares of each, or None."""
    x1, y1, x2, y2 = b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]
    k = x1 * y2 - y1 * x2
    if abs(k) < 1e-18:
        return None
    s, t = ((c[0] - a[0]) * y2 - (c[1] - a[1]) * x2) / k, ((c[0] - a[0]) * y1 - (c[1] - a[1]) * x1) / k
    return (s, t) if 0 <= s <= 1 and 0 <= t <= 1 else None


def _meet(p, q):
    """Whether two lines cross without sharing a point there."""
    for a, b in zip(p, p[1:]):
        x0, x1, y0, y1 = min(a[0], b[0]), max(a[0], b[0]), min(a[1], b[1]), max(a[1], b[1])
        for c, d in zip(q, q[1:]):
            if max(c[0], d[0]) >= x0 and min(c[0], d[0]) <= x1 and max(c[1], d[1]) >= y0 and min(c[1], d[1]) <= y1 and not {a, b} & {c, d} and _cross(a, b, c, d):
                return True
    return False


def _apart(a, b):
    return a["box"][2] < b["box"][0] or a["box"][0] > b["box"][2] or a["box"][3] < b["box"][1] or a["box"][1] > b["box"][3]


def passes_over(group, bridges, roads):
    """Whether a way of the group crosses above a road (not a mere track) or a railway."""
    ids = {w["id"] for w in bridges}
    return any(not _apart(w, r) and not r["small"] and not r["tunnel"] and r["id"] not in ids and _meet(w["pts"], r["pts"]) for w in group for r in roads.values()) or \
        bool(below(group, bridges))


def below(group, bridges):
    """The ids of the bridges, not of the group, that its ways cross above: they have to be reckoned with it."""
    ids = {w["id"] for w in group}
    return {v["id"] for w in group for v in bridges if v["id"] not in ids and v["lay"] < w["lay"] and not _apart(w, v) and _meet(w["pts"], v["pts"])}


def _twins(segs, lines, X):
    """[(node, a, b, share)]: the points of a carriageway, each with the place across on the other one, which runs the other way beside it."""
    kind = {}
    for i, l in lines.items():
        t = l["w"]["c"] if l["b"] else l["r"]["t"]
        if t in TWIN and not l["ramp"]:
            kind[i] = t
    if len(kind) < 2:
        return []
    kx = MX * math.cos(math.radians(X[0][1]))
    P = np.array([((x - X[0][0]) * kx, (y - X[0][1]) * 110574) for x, y in X])
    S = [(TWIN.index(kind[i]), a, b) for i, run in segs if i in kind for a, b in zip(run, run[1:])]
    if not S:
        return []
    K, A, B = (np.array(c) for c in zip(*S))
    D = P[B] - P[A]
    L = np.hypot(*D.T).clip(.01)
    U, out = D / L[:, None], {}
    for k, a, b, u in zip(K, A, B, U):
        v = P[a] - P[A]
        f = (v * U).sum(1) / L
        off = np.abs(v[:, 0] * U[:, 1] - v[:, 1] * U[:, 0])
        off[(K != k) | (U @ u > -.95) | (f < 0) | (f > 1) | (off < 4) | (off > 28)] = 99
        j = int(off.argmin())
        if off[j] < 99:
            out[a] = (a, A[j], B[j], float(f[j]))
    return list(out.values())


def _landed(h, g, segs, lines, ids, told, X):
    """Heights where a road that has come down to the ground after its bridge stays there. The ground of our DEM is a metre or
    three off, and a road reckoned as a smooth line seems to rise from it again and again: those are not embankments."""
    e, nb, start = h - g, defaultdict(list), set(told)
    for i, run in segs:
        up = lines[i]["b"] and (i in ids or max(e[k] for k in run) > LAND)
        slow = .3 if lines[i].get("rail") else 1      # a track comes down gently
        for a, b in zip(run, run[1:]):
            d = dist(X[a], X[b]) * slow
            nb[a].append((b, d)); nb[b].append((a, d))
        if up:
            start.update(run)
    past = dict.fromkeys(start, 0.0)        # metres since the road came near the ground, by the way that keeps it highest
    heap = [(0.0, k) for k in start]
    heapq.heapify(heap)
    while heap:
        t, k = heapq.heappop(heap)
        if t > past[k] or t > FALL:
            continue
        for j, d in nb[k]:
            s = 0.0 if t == 0 and e[j] > LAND else t + d
            if s < past.get(j, 1e9):
                past[j] = s
                heapq.heappush(heap, (s, j))
    out = h.copy()
    for k in range(len(h)):
        if k not in start and e[k] == e[k]:
            t = min(1.0, past.get(k, 1e9) / FALL)
            if t > 0:
                out[k] = g[k] + min(e[k], LAND) * (1 - t * t * (3 - 2 * t))
    return out


def _until(a, b, rise):
    """The raised piece a, b ([lng, lat, height, ground]) of a line that rises by `rise` from a to b: where it runs into the
    ground before the other end, it ends there. Drawn on to the ground at b it would turn up or down all at once."""
    ea, eb = a[2] - a[3], b[2] - b[3]
    low, high = (b, a) if ea > eb else (a, b)
    goes = high[2] + (rise if high is a else -rise) - low[3]            # over the ground at the low end, if it went on as it goes
    if min(ea, eb) > .05 or goes > -.1:
        return a, b
    f = max(ea, eb) / (max(ea, eb) - goes)
    x = [round(high[c] + (low[c] - high[c]) * f, 6) for c in (0, 1)] + [round(high[3] + (low[3] - high[3]) * f, 1)] * 2
    return (a, x) if high is a else (x, b)


def solve(group, bridges, roads, ground, plans=None, rails=None):
    """The heights of one group of connected bridge ways.

    group: its ways; bridges: every bridge way near it (their "layer" says which is on top); roads: {id: way} near it; plans: Plans near it;
    rails: the heights of railways reckoned as whole lines (raillines.py), in the same shape.
    -> ({way id: [[lng, lat, height, ground], ...]}, [(road, points)] of the raised road beside it,
    the ids of other bridges that a raised road comes to or that these pass above: they have to be reckoned with this group,
    {way id: (the plan it takes heights from, whether for most of it)}), or None."""
    ids = {w["id"] for w in group}
    other = {w["id"]: w for w in bridges}
    # every line that may carry on from the bridge: roads on the ground, and other bridges
    lines = {}
    own = {p for w in group for p in (w["pts"][0], w["pts"][-1])}
    country = all(w["c"] == "minor" for w in group)         # a field road goes on as a track
    for r in roads.values():
        if r["id"] not in other and not r["tunnel"] and (not r["small"] or country or own & {r["pts"][0], r["pts"][-1]}):
            lines[r["id"]] = {"pts": r["pts"], "b": False, "ramp": r["ramp"], "r": r, "rail": r["t"] in GRADE}
    for w in bridges:
        lines[w["id"]] = {"pts": w["pts"], "b": True, "ramp": bool(w["ramp"]), "w": w, "rail": w["c"] in GRADE}
    at = defaultdict(list)
    for i, l in lines.items():
        for k, p in enumerate(l["pts"]):
            at[p].append((i, k))
    mouths = {e for r in roads.values() if r["tunnel"] for e in (r["pts"][0], r["pts"][-1])}

    # how far each point is from the group, along the roads
    far = {p: 0.0 for w in group for p in w["pts"]}
    heap = [(0.0, p) for p in far]
    heapq.heapify(heap)
    while heap:
        d, p = heapq.heappop(heap)
        if d > far.get(p, 1e9) or d > REACH or (p in mouths and d > 0):
            continue
        for i, k in at[p]:
            q = lines[i]["pts"]
            for j in (k - 1, k + 1):
                if 0 <= j < len(q):
                    # a road whose heights a plan tells is followed to the plan's end: cut off, it would come down from the air
                    e = d + dist(p, q[j]) * (.05 if d and plans and plans.segs and plans.at(p, q[j], q[j]) and plans.at(p, p, q[j]) else 1)
                    if e < far.get(q[j], 1e9):
                        far[q[j]] = e
                        heapq.heappush(heap, (e, q[j]))

    # points every STEP metres; X: (lng, lat), D: metres from the group
    X, D, name, segs = [], [], {}, []       # segs: (line, [indexes])

    def node(p, d):
        if p not in name:
            name[p] = len(X); X.append(p); D.append(d)
        return name[p]
    for i, l in lines.items():
        run = []
        for a, b in zip(l["pts"], l["pts"][1:]):
            if a not in far or b not in far or min(far[a], far[b]) > REACH:
                if len(run) > 1:
                    segs.append((i, run))
                run = []
                continue
            if not run:
                run = [node(a, far[a])]
            L = dist(a, b)
            m = min(60, max(1, math.ceil(L / STEP)))
            for k in range(1, m):
                f = k / m
                run.append(len(X)); X.append((a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)); D.append(min(far[a] + L * f, far[b] + L * (1 - f)))
            run.append(node(b, far[b]))
        if len(run) > 1:
            segs.append((i, run))
    n = len(X)
    if n > 9000:
        return None
    g = np.array([ground(x, y) for x, y in X])
    deck = np.zeros(n, bool)
    onground = np.zeros(n, bool)
    for i, run in segs:
        if lines[i]["b"]:
            deck[run[1:-1]] = True
        else:
            onground[run] = True
    alone = np.zeros(n, bool)               # ends that come down to the ground on something we do not read: a railway
    for i, run in segs:                     # the ends of a bridge that nothing on the ground goes on from
        if lines[i]["b"]:
            w = lines[i]["w"]
            for e, p, is_open in zip((run[0], run[-1]), (w["pts"][0], w["pts"][-1]), w["open"]):
                if not onground[e] and X[e] == p:
                    deck[e], alone[e] = not is_open, is_open
    if np.isnan(g[~deck]).any() or (~deck).sum() < 2:
        return None

    told = {}                               # index -> (height, plan): where an approved plan says how high the road is
    if plans and plans.segs:
        for i, run in segs:
            if lines[i]["b"] or not lines[i]["r"]["small"]:
                for j, k in enumerate(run):
                    v = plans.at(X[run[max(0, j - 1)]], X[k], X[run[min(len(run) - 1, j + 1)]])
                    if v and not v[0] < g[k] - DEEP:
                        told.setdefault(k, v)

    line = {}                               # index -> height, where the railway is reckoned as a whole line
    if rails and rails.segs:
        for i, run in segs:
            if (lines[i]["w"]["c"] if lines[i]["b"] else lines[i]["r"]["t"]) == "rail":
                for j, k in enumerate(run):
                    v = k not in told and rails.at(X[run[max(0, j - 1)]], X[k], X[run[min(len(run) - 1, j + 1)]])
                    if v and not v[0] < g[k] - DEEP:
                        line.setdefault(k, v[0])

    rows = []                               # (weight, [(index, factor)], value): soft wishes, least squares
    for k in range(n):
        if k in told:
            rows.append((4.0, [(k, 1.0)], told[k][0]))
        elif k in line:
            rows.append((4.0, [(k, 1.0)], line[k]))
        elif not deck[k]:
            if alone[k]:
                rows.append((.7, [(k, 1.0)], g[k]))
            elif X[k] in mouths:
                rows.append((1.0, [(k, 1.0)], g[k]))
            else:
                rows.append((1 / float(np.interp(D[k], [0, 60, 200, 300], [6, 4, 1.5, .5])), [(k, 1.0)], g[k]))
    xy = lambda k: (X[k][0] * math.cos(math.radians(X[k][1])), X[k][1])

    def bend(a, b, c, w):
        d1, d2 = max(2.0, dist(X[a], X[b])), max(2.0, dist(X[b], X[c]))
        rows.append((w / (.0007 * (d1 + d2) / 2), [(a, 1 / d1), (b, -1 / d1 - 1 / d2), (c, 1 / d2)], 0.0))
    ends = defaultdict(list)
    for i, run in segs:
        for a, b, c in zip(run, run[1:], run[2:]):
            bend(a, b, c, 1.0)
        ends[run[0]].append((run[1], i)); ends[run[-1]].append((run[-2], i))
    for b, nb in ends.items():              # where lines meet, the straightest pairs run on into each other
        pairs = []
        for u in range(len(nb)):
            for v in range(u + 1, len(nb)):
                (x0, y0), (x1, y1), (x2, y2) = xy(nb[u][0]), xy(b), xy(nb[v][0])
                ux, uy, vx, vy = x1 - x0, y1 - y0, x2 - x1, y2 - y1
                c = (ux * vx + uy * vy) / (math.hypot(ux, uy) * math.hypot(vx, vy) or 1)
                if c > .85:
                    pairs.append((-c, u, v))
        for c, u, v in sorted(pairs)[:3]:
            bend(nb[u][0], b, nb[v][0], 1.0)

    level = [t for t in _twins(segs, lines, X) if t[0] not in told and t[0] not in line]
    rows += [(.5, [(k, 1.0), (a, f - 1), (b, -f)], 0.0) for k, a, b, f in level]
    if level:                               # two carriageways may well enter their tunnels at two heights: those ends stay
        rows += [(4.0, [(k, 1.0)], g[k]) for k in range(n) if k not in told and k not in line and not deck[k] and (alone[k] or X[k] in mouths)]

    steep = []
    for i, run in segs:
        l = lines[i]
        s = GRADE.get(l["w"]["c"] if l["b"] else l["r"]["t"])
        s = s or (RAMP if l["ramp"] else ROAD)
        steep += [(a, b, max(1.0, dist(X[a], X[b])), s) for a, b in zip(run, run[1:])]

    # what goes under what
    lay = {w["id"]: w.get("lay", 1) for w in bridges}
    boxes = []
    for i, run in segs:
        boxes += [(i, a, b) for a, b in zip(run, run[1:])]
    under = [(r["id"], p, q, OVER_PATH if r["small"] else OVER_RAIL if r["t"] == "rail" else OVER_ROAD) for r in roads.values() if r["id"] not in other and not r["tunnel"] for p, q in zip(r["pts"], r["pts"][1:])]
    bx = [f(X[k][c] for i, run in segs if lines[i]["b"] for k in run) for f, c in ((min, 0), (min, 1), (max, 0), (max, 1))]
    under = [u for u in under if max(u[1][0], u[2][0]) >= bx[0] and min(u[1][0], u[2][0]) <= bx[2] and max(u[1][1], u[2][1]) >= bx[1] and min(u[1][1], u[2][1]) <= bx[3]]
    seg_at = {}
    for i, a, b in boxes:
        seg_at.setdefault(i, []).append((a, b))
    need = []                               # (a, b, share, metres to keep, below: ("g", height) or ("n", c, d, share))
    for i, a, b in boxes:
        if i not in ids:                    # another bridge is lifted only by the road that comes to it (see `touched`)
            continue
        A, B = X[a], X[b]
        lo, hi = (min(A[0], B[0]), min(A[1], B[1])), (max(A[0], B[0]), max(A[1], B[1]))
        for rid, p, q, gap in under:
            if max(p[0], q[0]) < lo[0] or min(p[0], q[0]) > hi[0] or max(p[1], q[1]) < lo[1] or min(p[1], q[1]) > hi[1]:
                continue
            c = _cross(A, B, p, q)
            if not c or a in told or b in told or a in line or b in line or any(e in (p, q) for e in (A, B)):
                continue
            x = (p[0] + (q[0] - p[0]) * c[1], p[1] + (q[1] - p[1]) * c[1])
            low = ("g", ground(*x))
            for c1, d1 in seg_at.get(rid, ()):          # the road below may itself be reckoned here
                k = _cross(A, B, X[c1], X[d1])
                if k:
                    low = ("n", c1, d1, k[1])
            if low[0] == "g" and low[1] != low[1]:
                continue
            if low[0] == "n":               # what passes under a bridge runs on the ground there: else two loops could lift each other
                rows += [(2.0, [(e, 1.0)], g[e]) for e in low[1:3] if not deck[e] and e not in told]
            need.append((a, b, c[0], gap, low))
        for j, c1, d1 in boxes:
            if j != i and lines[j]["b"] and lay[j] < lay[i] and not {a, b} & {c1, d1} and not (a in told or b in told or a in line or b in line):
                k = _cross(A, B, X[c1], X[d1])
                if k:
                    need.append((a, b, k[0], OVER_RAIL if lines[j]["w"]["c"] == "rail" else OVER_ROAD, ("n", c1, d1, k[1])))

    # every wish is a row of a sparse least squares problem
    def normal(rows):
        r, c, v, b = [], [], [], np.empty(len(rows))
        for k, (w, terms, to) in enumerate(rows):
            b[k] = w * to
            for a, f in terms:
                r.append(k); c.append(a); v.append(w * f)
        A = csr_matrix((v, (r, c)), shape=(len(rows), n))
        return (A.T @ A).tocsc(), A.T @ b
    M, y = normal(rows)
    M = M + 1e-9 * identity(n, format="csc")
    over = sorted({k for i, run in segs if lines[i]["b"] for k in run if g[k] == g[k]})
    try:
        h = spsolve(M, y)
        for _ in range(18):
            more = []
            for a, b, d, s in steep:
                k = (h[b] - h[a]) / d
                if abs(k) > s * .98:
                    more.append((90 / d, [(b, 1.0), (a, -1.0)], math.copysign(s * d * .98, k)))
            for a, b, f, gap, low in need:
                if low[0] == "g":
                    base = low[1]
                else:
                    c, e, t = low[1:]
                    base = h[c] * (1 - t) + h[e] * t
                    if not (deck[c] or deck[e]):
                        base = min(base, g[c] * (1 - t) + g[e] * t + 2)
                if h[a] * (1 - f) + h[b] * f < base + gap + .1:
                    more.append((4.0, [(a, 1 - f), (b, f)], base + gap))
            more += [(3.0, [(k, 1.0)], g[k]) for k in over if h[k] < g[k] - .05]      # a bridge does not run into the ground
            if not more:
                break
            A, v = normal(more)
            k = spsolve(M + A, y + v)
            moved = np.abs(k - h).max() > .05
            h = h + .8 * (k - h)
            if not moved:
                break
    except RuntimeError:
        return None
    if not np.isfinite(h).all():
        return None

    free, h = h, np.fmax(h, g)              # a road in a cutting is drawn on the ground
    if any(abs(h[b] - h[a]) > s * 1.6 * d + .5 for a, b, d, s in steep if (deck[a] or deck[b]) and not (a in told or b in told)) or (h - g)[~deck].max() > 30:
        return None                         # no road looks like this: better the straight line
    h = _landed(h, g, segs, lines, ids, told, X)

    def points(run):
        return [[round(X[k][0], 6), round(X[k][1], 6), round(float(h[k]), 1), round(float(g[k]), 1)] for k in run]
    decks, side, touched = {}, [], below(group, bridges)
    for i, run in segs:
        l = lines[i]
        if l["b"]:
            if i not in ids and max(h[k] - g[k] for k in (run[0], run[-1])) > 1.5:
                touched.add(i)
            if i in ids:
                decks[i] = points(run)
            continue
        p, part, stretches = points(run), [], []
        for a, b, m, k in zip(p, p[1:], run, run[1:]):      # the raised stretches of the road beside it, each with the low points it starts and ends at
            if max(a[2] - a[3], b[2] - b[3]) > .6:
                a, b = _until(a, b, float(free[k] - free[m]))
                part = part or [a]
                part.append(b)
            elif part:
                stretches.append(part); part = []
        if part:
            stretches.append(part)
        # a low bump that comes down at both ends is a dip in our ground, not an embankment
        side += [(l["r"], q) for q in stretches if max(x[2] - x[3] for x in q) > LAND or max(q[0][2] - q[0][3], q[-1][2] - q[-1][3]) > .6]
    by = {}
    for i, run in segs:
        if i in ids:
            t = [told[k][1] for k in run if k in told]
            if t:
                by[i] = max(set(t), key=t.count), len(t) > len(run) / 2
    return decks, side, touched, by
