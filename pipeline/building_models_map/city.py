"""The municipal boundaries of the cities whose archives the site knows, for the file number in a request and the worker.
Requests come from the whole country: the rest of it is in country.py beside this file.

python -I pipeline/building_models_map/city.py static/data/model-cities.json

From OVER's mirror of GovMap layer 125 (municipal boundaries), thinned to about 3 m, rings (outer, then holes)
as [lng, lat] at 5 decimals. A new city: a line in CITIES here, its archive in server/models_admin.html, its box in
static/js/modelreq.js. `eg` is what a building file number looks like there. By the boundary and not by the parcel under the point: in parts of the city centre
the parcel register has nothing within 150 m, and the button was missing there.
"""
import json, math, sys, urllib.request

URL = "https://www.over.org.il/api/tables/govmap_125_eddf0e6e_53d1b1e3/features?limit=20&bbox="
CITIES = [("jerusalem", "ירושלים", "3000", "35.20,31.77,35.22,31.79", "2016/0223"), ("telaviv", "תל אביב-יפו", "5000", "34.77,32.06,34.79,32.08", "00080160"),
          ("haifa", "חיפה", "4000", "34.98,32.79,35.00,32.81", "991360"), ("beersheva", "באר שבע", "9000", "34.79,31.24,34.80,31.25", "1010030"),
          ("ramatgan", "רמת גן", "8600", "34.815,32.07,34.825,32.08", "7137005"),
          ("givatayim", "גבעתיים", "6300", "34.805,32.065,34.815,32.075", "8032")]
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


out = []
for key, name, code, box, eg in CITIES:
    req = urllib.request.Request(URL + box, headers={"User-Agent": "omap.org.il (+https://omap.org.il/about)"})
    g = next(f for f in json.load(urllib.request.urlopen(req, timeout=60))["features"] if f["properties"]["cr_pnim"] == code)["geometry"]
    polys = [[thin(r) for r in p] for p in ([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"])]
    xy = [c for p in polys for r in p for c in r]
    out.append({"id": key, "name": name, "eg": eg, "polys": polys})
    print(key, len(polys), len(xy), [min(x for x, _ in xy), min(y for _, y in xy), max(x for x, _ in xy), max(y for _, y in xy)])
with open(sys.argv[1], "w", encoding="utf-8") as o:
    json.dump({"src": "GovMap 125, דרך גרסאות לעם", "cities": out}, o, ensure_ascii=False, separators=(",", ":"))
