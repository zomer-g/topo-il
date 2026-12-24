"""The municipal boundary of Jerusalem, for the "ask for a model" button and the server's check of a request.

python -I pipeline/building_models_map/city.py static/data/jerusalem-boundary.json

From OVER's mirror of GovMap layer 125 (municipal boundaries), thinned to about 3 m, rings (outer, then holes)
as [lng, lat] at 5 decimals. By the boundary and not by the parcel under the point: in parts of the city centre
the parcel register has nothing within 150 m, and the button was missing there.
"""
import json, math, sys, urllib.request

URL = "https://www.over.org.il/api/tables/govmap_125_eddf0e6e_53d1b1e3/features?bbox=35.20,31.77,35.22,31.79&limit=20"
TOL = 3.0


def thin(r):
    k = 111320 * math.cos(math.radians(31.78))
    p = [(x * k, y * 110900) for x, y in r]
    keep, todo = {0, len(r) - 1}, []
    far = max(range(len(r)), key=lambda i: math.dist(p[0], p[i]))      # a ring starts where it ends, so it is cut in two
    keep.add(far)
    todo += [(0, far), (far, len(r) - 1)]
    while todo:
        a, b = todo.pop()
        if b - a < 2:
            continue
        (ax, ay), (bx, by) = p[a], p[b]
        dx, dy = bx - ax, by - ay
        n = dx * dx + dy * dy
        best, at = -1, a
        for i in range(a + 1, b):
            t = max(0, min(1, ((p[i][0] - ax) * dx + (p[i][1] - ay) * dy) / n)) if n else 0
            d = math.hypot(p[i][0] - ax - t * dx, p[i][1] - ay - t * dy)
            if d > best:
                best, at = d, i
        if best > TOL:
            keep.add(at)
            todo += [(a, at), (at, b)]
    return [[round(r[i][0], 5), round(r[i][1], 5)] for i in sorted(keep)]


req = urllib.request.Request(URL, headers={"User-Agent": "omap.org.il (+https://omap.org.il/about)"})
f = next(f for f in json.load(urllib.request.urlopen(req, timeout=60))["features"] if f["properties"]["cr_pnim"] == "3000")
g = f["geometry"]
polys = [[thin(r) for r in p] for p in ([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"])]
with open(sys.argv[1], "w", encoding="utf-8") as o:
    json.dump({"src": "GovMap 125, דרך גרסאות לעם", "polys": polys}, o, ensure_ascii=False, separators=(",", ":"))
for p in polys:
    for r in p:
        print(len(r), min(x for x, _ in r), min(y for _, y in r), max(x for x, _ in r), max(y for _, y in r))
