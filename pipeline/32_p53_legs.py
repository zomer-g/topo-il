"""Road routes between the places of the company A (battalion 53) debrief tool.

The debrief names places, not routes, so the tool once joined a tank's places with
straight lines. Guy (2026-12-22): assume the tanks drove on roads and tracks. This
script routes every pair of places that one tank visits, in both orders, over the
road graph of pipeline/10_bike_graph.py (OSM roads and tracks), with costs for a
vehicle: roads and graded tracks alike, footpaths and steps avoided, no climb weight.
The result is an assumption, not a recorded route; the tool says so.

Usage: python -I pipeline/32_p53_legs.py <bike-graph.npz> [server/private/pluga-53.json] [out]
Output: server/private/pluga-53-legs.json, {"<place>><place>": [[lng, lat], ...]}, thinned
to about 15 m, 5 decimals. Rerun when places change.
"""
import json, math, os, sys
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from server import router  # noqa: E402

TANK = {"steps": 50.0, "footway": 4.0, "path": 2.5, "bridleway": 2.5, "pedestrian": 3.0, "cycleway": 2.0,
        "track_grade5": 1.6, "track_grade4": 1.3, "unknown": 1.5}


def thin(pts, tol):
    """Douglas-Peucker on [lng, lat] in metres."""
    if len(pts) < 3:
        return pts
    a = np.array([[p[0] * router.LON_M, p[1] * router.R_LAT] for p in pts])
    keep = np.zeros(len(a), bool); keep[0] = keep[-1] = True
    stack = [(0, len(a) - 1)]
    while stack:
        i, j = stack.pop()
        if j <= i + 1:
            continue
        d = a[j] - a[i]; n = math.hypot(*d) or 1.0
        seg = a[i + 1:j] - a[i]
        dist = np.abs(seg[:, 0] * d[1] - seg[:, 1] * d[0]) / n
        k = int(np.argmax(dist))
        if dist[k] > tol:
            keep[i + 1 + k] = True
            stack += [(i, i + 1 + k), (i + 1 + k, j)]
    return [p for p, k in zip(pts, keep) if k]


def main():
    graph = sys.argv[1]
    src = sys.argv[2] if len(sys.argv) > 2 else "server/private/pluga-53.json"
    out = sys.argv[3] if len(sys.argv) > 3 else "server/private/pluga-53-legs.json"
    d = json.load(open(src, encoding="utf-8"))
    g = router.Graph(graph)
    f = np.array([TANK.get(n, 1.0) for n in g.cls_names])
    g.cls_factor = f
    g.base_len = (g.e_len * f[g.e_cls]).astype(np.float64)[g.d_eid] + 0.01
    pairs = set()
    at = lambda e: e.get("at", e["tanks"])   # the tanks standing at the event's place
    for tk in {k for e in d["events"] for k in at(e)}:
        pl = sorted({e["place"] for e in d["events"] if tk in at(e) and e.get("place")})
        pairs |= {(a, b) for a in pl for b in pl if a < b}
    legs = {}
    for a, b in sorted(pairs):
        pa, pb = d["places"][a]["p"], d["places"][b]["p"]
        sa, sb = g.snap(*pa), g.snap(*pb)
        r = g.route(sa, sb, 0.0, False) if sa[2] < 2000 and sb[2] < 2000 else None
        if r is None:
            print("no route", a, b)
            continue
        pts = r[0]
        line = [[round(float(x), 5), round(float(y), 5)] for x, y in zip(g.s_lon[pts], g.s_lat[pts])]
        line = [pa] + thin(line, 15) + [pb]
        legs[f"{a}>{b}"] = line
    json.dump(legs, open(out, "w", encoding="utf-8"), separators=(",", ":"))
    print(len(legs), "legs of", len(pairs), "->", out, os.path.getsize(out), "bytes")


if __name__ == "__main__":
    main()
