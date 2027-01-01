"""The railways with long tunnels as one line each, through their tunnels and over their bridges: an ESTIMATE of their heights.

A bridge reckoned by itself (bridgeheights.py) and a tunnel drawn straight between its mouths (tunnels.py) take our ground at
every mouth for the track's height. On a steep slope that ground is 5 to 15 metres off, and the track came out with dips and
humps no train goes over: bridge 10 before Jerusalem sank by four metres in its middle. A railway bends up and down very
slowly and climbs 3% at most, so all of it together, kilometres of it, tells far more than one mouth: the line here keeps to
the ground where the track runs on it, lets go of ground that is plainly off, stays under the ground in tunnels, and passes
through the heights an approved plan gives (at the Yitzhak Navon station).

`fit` returns bridgeheights.Plans, which answers the height at a point of a track, or nothing where no long tunnel is near.
"""
import heapq
import math
from collections import defaultdict

import numpy as np
from scipy.sparse import csr_matrix, identity
from scipy.sparse.linalg import spsolve
from scipy.spatial import cKDTree

from server.bridgeheights import DEEP, MX, Plans, dist

STEP, LONG, REACH = 40, 300, 2500          # metres: between points; of a tunnel that counts; of track beside it
GRADE, CURVE = .030, 1 / 12000              # the steepest it climbs; how fast the slope may change (the radius of a fast railway's curve)
BESIDE = 45                                 # two tracks as near as this are one railway
OFF, MOUTH = 1.5, 4.0                       # how far off our ground usually is along the track, and at a tunnel's mouth


def fit(rails, ground, plans=None):
    """rails: {id: way} of bridgeheights.roads_of."""
    rails = {i: r for i, r in rails.items() if r["t"] == "rail"}
    X, D, name, segs, at = [], [], {}, [], defaultdict(list)
    for i, r in rails.items():
        for k, p in enumerate(r["pts"]):
            at[p].append((i, k))
    far = {p: 0.0 for r in rails.values() if r["tunnel"] and sum(dist(a, b) for a, b in zip(r["pts"], r["pts"][1:])) >= LONG for p in r["pts"]}
    heap = [(0.0, p) for p in far]
    while heap:
        d, p = heapq.heappop(heap)
        if d > far[p] or d > REACH:
            continue
        for i, k in at[p]:
            q = rails[i]["pts"]
            for j in (k - 1, k + 1):
                if 0 <= j < len(q) and d + dist(p, q[j]) < far.get(q[j], 1e9):
                    far[q[j]] = d + dist(p, q[j])
                    heapq.heappush(heap, (far[q[j]], q[j]))
    if not far:
        return Plans()

    def node(p):
        if p not in name:
            name[p] = len(X); X.append(p)
        return name[p]
    for i, r in rails.items():
        run = []
        for a, b in zip(r["pts"], r["pts"][1:]):
            if a not in far or b not in far:
                if len(run) > 1:
                    segs.append((r, run))
                run = []
                continue
            run = run or [node(a)]
            m = max(1, math.ceil(dist(a, b) / STEP))
            for k in range(1, m):
                run.append(len(X)); X.append((a[0] + (b[0] - a[0]) * k / m, a[1] + (b[1] - a[1]) * k / m))
            run.append(node(b))
        if len(run) > 1:
            segs.append((r, run))
    n = len(X)
    g = np.array([ground(x, y) for x, y in X])
    kind = np.zeros(n, int)                 # 0 on the ground, 1 on a bridge, 2 in a tunnel, 3 a tunnel's mouth or a bridge's end
    for r, run in segs:
        if r["bridge"] or r["tunnel"]:
            kind[run[1:-1]] = 2 if r["tunnel"] else 1
    ends = defaultdict(set)
    for r, run in segs:
        for k in (run[0], run[-1]):
            ends[k].add(2 if r["tunnel"] else 1 if r["bridge"] else 0)
    for k, s in ends.items():
        kind[k] = s.pop() if len(s) == 1 else 3
    deep = np.zeros(n)                      # metres from the nearest mouth, in a tunnel
    nb = defaultdict(list)
    for r, run in segs:
        for a, b in zip(run, run[1:]):
            d = max(1.0, dist(X[a], X[b]))
            nb[a].append((b, d)); nb[b].append((a, d))
    deep[:] = 1e9
    heap = [(0.0, k) for k in range(n) if kind[k] == 3]
    for _, k in heap:
        deep[k] = 0
    while heap:
        d, k = heapq.heappop(heap)
        if d > deep[k] or d > 200:
            continue
        for j, e in nb[k]:
            if d + e < deep[j]:
                deep[j] = d + e
                heapq.heappush(heap, (d + e, j))

    told = {}
    if plans and plans.segs:
        for r, run in segs:
            for j, k in enumerate(run):
                v = plans.at(X[run[max(0, j - 1)]], X[k], X[run[min(len(run) - 1, j + 1)]])
                if v and (r["tunnel"] or not v[0] < g[k] - DEEP):
                    told.setdefault(k, v[0])
    # a piece that neither keeps to the ground nor is told anywhere has no height
    free = np.isnan(g)
    rows = [(1e-4, [(k, 1.0)], 0.0 if free[k] else g[k]) for k in range(n)] + [(10.0, [(k, 1.0)], h) for k, h in told.items()]

    def bend(a, b, c):
        d1, d2 = max(5.0, dist(X[a], X[b])), max(5.0, dist(X[b], X[c]))
        rows.append((1 / (CURVE * (d1 + d2) / 2), [(a, 1 / d1), (b, -1 / d1 - 1 / d2), (c, 1 / d2)], 0.0))
    for r, run in segs:
        for a, b, c in zip(run, run[1:], run[2:]):
            bend(a, b, c)
    meet = defaultdict(list)
    for r, run in segs:
        meet[run[0]].append(run[1]); meet[run[-1]].append(run[-2])
    for b, q in meet.items():               # where tracks meet, those that run on into each other
        for u in range(len(q)):
            for v in range(u + 1, len(q)):
                kx = math.cos(math.radians(X[b][1]))
                ux, uy, vx, vy = (X[b][0] - X[q[u]][0]) * kx, X[b][1] - X[q[u]][1], (X[q[v]][0] - X[b][0]) * kx, X[q[v]][1] - X[b][1]
                if ux * vx + uy * vy > .9 * math.hypot(ux, uy) * math.hypot(vx, vy):
                    bend(q[u], b, q[v])
    # two tracks beside each other lie about level
    kx, runs, both = MX * math.cos(math.radians(X[0][1])), np.empty(n, int), {k for r, run in segs for k in (run[0], run[-1])}
    for j, (r, run) in enumerate(segs):
        runs[run] = j
    P = np.array([(x * kx, y * 110574) for x, y in X])
    for k, (d, j) in enumerate(zip(*cKDTree(P).query(P, 6, distance_upper_bound=BESIDE))):
        m = next((int(m) for m in j if m < n and runs[m] != runs[k]), None)
        if m is not None and k not in both and k not in told:
            rows.append((.6, [(k, 1.0), (m, -1.0)], 0.0))
    steep = [(a, b, max(1.0, dist(X[a], X[b]))) for r, run in segs for a, b in zip(run, run[1:])]

    def normal(rows):
        r, c, v, y = [], [], [], np.empty(len(rows))
        for k, (w, terms, to) in enumerate(rows):
            y[k] = w * to
            for a, f in terms:
                r.append(k); c.append(a); v.append(w * f)
        A = csr_matrix((v, (r, c)), shape=(len(rows), n))
        return (A.T @ A).tocsc(), A.T @ y
    M, y = normal(rows)
    M = M + 1e-9 * identity(n, format="csc")
    ground_ = [k for k in range(n) if kind[k] in (0, 3) and not free[k] and k not in told]
    size = {k: MOUTH if kind[k] == 3 else OFF for k in ground_}
    h = None
    for turn in range(25):
        more = []
        for k in ground_:                   # the farther our ground is from the line, the less it pulls
            e = 0.0 if h is None else (h[k] - g[k]) / size[k]
            more.append((1 / size[k] / math.sqrt(1 + e * e / 2), [(k, 1.0)], g[k]))
        if h is not None:
            for a, b, d in steep:
                if abs(h[b] - h[a]) > GRADE * d:
                    more.append((120 / d, [(b, 1.0), (a, -1.0)], math.copysign(GRADE * d * .99, h[b] - h[a])))
            for k in range(n):
                if k not in told and not free[k]:
                    if kind[k] == 1 and h[k] < g[k] + 1:
                        more.append((.5, [(k, 1.0)], g[k] + 1))
                    elif kind[k] == 2 and deep[k] > 60 and h[k] > g[k] - 9:
                        more.append((.5, [(k, 1.0)], g[k] - 9))
        A, v = normal(more)
        new = spsolve(M + A, y + v)
        done = h is not None and np.abs(new - h).max() < .05
        h = new if h is None else h + .8 * (new - h)
        if done:
            break
    out = Plans()
    out.segs = [("", (*X[a], float(h[a])), (*X[b], float(h[b]))) for r, run in segs for a, b in zip(run, run[1:])]
    return out
