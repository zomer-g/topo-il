"""How well can a permit-drawing model be put on the ground? Test on pilot buildings E and F, whose sheets
hold a survey map with an ITM grid (no AI). Prints the reference position from the grid and the error of the
other ways (OSM footprint, parcel) against it.

python -I place_test.py <downloads/building-models> <osm.json> <out.json> <pipeline dir> <ids: E, F, B>
osm.json: {building id: [{h, p: ring of [lng, lat]}]}, the base map's footprints around each building.
"""
import json, math, sys
import numpy as np
import pymupdf as fitz
from scipy.optimize import minimize
from scipy.spatial import cKDTree
from shapely.affinity import rotate, translate
from shapely.geometry import Polygon, shape

fitz.TOOLS.mupdf_display_errors(False)
sys.stdout.reconfigure(encoding="utf-8")
ROOT, OSM, OUT, PIPE, IDS = sys.argv[1:6]
CHOSEN = json.load(open(ROOT + "/models/chosen.json"))      # {letter: the output used}; stays outside git
src = open(PIPE + "/07_nodata.py", encoding="utf-8").read()
ns = {"np": np}
exec(src[src.index("A, F_W, F_G ="):src.index("    return E, Nn") + len("    return E, Nn")], ns)
to_itm = ns["wgs_to_itm"]

# survey map on the sheet (fractions), two grid lines each way read off the drawing: value and place in the 1800 px crop
MAPS = {"F": dict(file="2016-0223.dwfx", box=(.534, .075, .672, .765), E=((217025, 60.5), (217200, 1582.0)), N=((630675, 261.0), (630575, 1130.5)), model="F"),
        "E": dict(file="2016-0074.dwfx", box=(.413, .535, .542, .975), E=((221225, 81.5), (221325, 1477.0)), N=((636875, 453.0), (636825, 1151.0)), model="E")}


def inv(E, N):
    lat, lon = 31.7343936 + (N - 626907.39) / 110900, 35.2045169 + (E - 219529.584) / 94650
    for _ in range(6):
        e, n = to_itm(lat, lon)
        lat, lon = lat + (N - n) / 110900, lon + (E - e) / 94650
    return [round(float(lon), 7), round(float(lat), 7)]


def move(p, v, c):
    return translate(rotate(p, v[2], origin=c), v[0], v[1])


def lines(m):
    """Points along the strokes that draw the building on the survey map, in ITM."""
    d = fitz.open(stream=open(f"{ROOT}/files/{m['file']}", "rb").read(), filetype="xps")
    pg = d[0]
    W, H, b = pg.rect.width, pg.rect.height, m["box"]
    r = fitz.Rect(b[0] * W, b[1] * H, b[2] * W, b[3] * H)
    s = 1800 / max(r.width, r.height)
    (e0, x0), (e1, x1) = m["E"]
    (n0, y0), (n1, y1) = m["N"]
    kx, ky = (e1 - e0) / (x1 - x0), (n1 - n0) / (y1 - y0)
    itm = lambda p: (e0 + ((p.x - r.x0) * s - x0) * kx, n0 + ((p.y - r.y0) * s - y0) * ky)
    print("   grid scale, m per point:", round(kx * s, 5), round(-ky * s, 5), "(1:250 is", round(2.5 * 2.54 / 72, 5), ")")
    pts = []
    for g in pg.get_drawings():
        c = g.get("fill") or g.get("color")
        if not c or not r.contains(g["rect"]):
            continue
        red, blue = c[0] > .8 and max(c[1:]) < .1, c[2] > .9 and c[0] < .1 and c[1] < .3
        if not (blue if m['model'][0] == 'E' else red):
            continue
        for it in g["items"]:
            if it[0] == "l":
                a, z = np.array(itm(it[1])), np.array(itm(it[2]))
                for t in np.linspace(0, 1, max(2, int(np.hypot(*(z - a)) / .15))):
                    pts.append(a + t * (z - a))
    return np.array(pts)


def ring(p, step=.25):
    return np.array([p.exterior.interpolate(d).coords[0] for d in np.arange(0, p.length, step)])


def fit_lines(p, pts, starts):
    """Rigid fit of an outline to the drawn walls: the trimmed mean distance, from several starts."""
    tree, c, best = cKDTree(pts), p.centroid, None

    def f(v):
        d = np.sort(tree.query(ring(move(p, v, c), .5))[0])
        return d[:int(len(d) * .8)].mean()
    for v0 in starts:
        r = minimize(f, v0, method="Nelder-Mead", options={"xatol": .005, "fatol": .0005, "maxiter": 500, "initial_simplex": np.array(v0) + np.array([[0, 0, 0], [3, 0, 0], [0, 3, 0], [0, 0, 4]])})
        if best is None or r.fun < best.fun:
            best = r
    return best


def fit_poly(p, q):
    """Best overlap (intersection over union) with another footprint, every rotation of 5 degrees tried."""
    c, best = p.centroid, (-1, None)
    iou = lambda a: a.intersection(q).area / a.union(q).area
    dx, dy = q.centroid.x - c.x, q.centroid.y - c.y
    cand = sorted(((iou(move(p, (dx, dy, a), c)), a) for a in range(-180, 180, 5)), reverse=True)
    for _, a in cand[:4]:
        r = minimize(lambda v: -iou(move(p, v, c)), (dx, dy, a), method="Nelder-Mead", options={"xatol": .02, "fatol": 1e-4, "maxiter": 250, "initial_simplex": [[dx, dy, a], [dx + 1, dy, a], [dx, dy + 1, a], [dx, dy, a + 3]]})
        if -r.fun > best[0]:
            best = (-r.fun, r.x)
    return best, cand


def report(name, p, ref, got):
    a, b = np.array(ref.exterior.coords), np.array(got.exterior.coords)
    d = np.hypot(*(a - b).T)
    return dict(way=name, centre_m=round(ref.centroid.distance(got.centroid), 2), corner_mean_m=round(float(d.mean()), 2), corner_max_m=round(float(d.max()), 2), overlap=round(ref.intersection(got).area / ref.area, 3))


osm, res = json.load(open(OSM)), {}
for k, m in MAPS.items():
    if k not in IDS:
        continue
    print(k)
    fc = json.load(open(f"{ROOT}/models/{CHOSEN[m['model']]}.geojson", encoding="utf-8"))
    g = [f for f in fc["features"] if f["properties"]["kind"] == "ground"][0]
    p = shape(g["geometry"])
    p = max(p.geoms, key=lambda q: q.area) if hasattr(p, "geoms") else p
    c, pts = p.centroid, lines(m)
    if k == "F":
        pts = pts[(pts[:, 0] > 217090) & (pts[:, 0] < 217118) & (pts[:, 1] > 630585) & (pts[:, 1] < 630628)]
        mid = (217106, 630608)
    else:
        mid = (221268, 636851)
    pts = pts[np.hypot(pts[:, 0] - mid[0], pts[:, 1] - mid[1]) < 22]
    starts = [(mid[0] - c.x + a, mid[1] - c.y + b, t) for a in (-2, 2) for b in (-2, 2) for t in (0, 5)]
    r = fit_lines(p, pts, starts)
    ref = move(p, r.x, c)
    print("   reference: walls to outline, trimmed mean", round(r.fun, 3), "m; rotation from the sheet", round(r.x[2], 2), "deg; middle ITM", round(ref.centroid.x, 1), round(ref.centroid.y, 1))
    out = {"ref_itm": [[round(x, 2), round(y, 2)] for x, y in ref.exterior.coords], "ref_wgs": [inv(x, y) for x, y in ref.exterior.coords], "move": list(map(float, r.x)), "about": [c.x, c.y], "ways": []}
    near = []
    for b in osm.get(k, []):
        q = Polygon([to_itm(y, x) for x, y in b["p"]]).buffer(0)
        near.append((q.distance(ref), -q.intersection(ref).area, q.area, b["h"], q))
    near.sort(key=lambda t: t[:3])
    print("   OSM nearby (distance, overlap m2, area, height):", [(round(a, 1), round(-b), round(ar), h) for a, b, ar, h, _ in near[:4]])
    if near and near[0][1] < -20:
        (s, v), cand = fit_poly(p, near[0][4])
        got = move(p, v, c)
        out["osm_iou_at_ref"] = round(ref.intersection(near[0][4]).area / ref.union(near[0][4]).area, 3)
        out["ways"].append(dict(report("OSM footprint, any rotation", p, ref, got), iou=round(s, 3), rotation_err=round(((v[2] - r.x[2] + 180) % 360) - 180, 1)))
        mid2 = near[0][4].centroid
        out["ways"].append(report("OSM middle, right rotation", p, ref, move(p, (mid2.x - c.x, mid2.y - c.y, r.x[2]), c)))
        out["ways"].append(report("OSM middle, sheet taken as north up", p, ref, move(p, (mid2.x - c.x, mid2.y - c.y, 0), c)))
    for w in out["ways"]:
        print("  ", w)
    print("   IoU of the OSM footprint and the reference:", out.get("osm_iou_at_ref"))
    res[k] = out
if "B" in IDS:
    # 1971: no grid, but a 1:250 site plan with the plot, 24.00 m = 399 px on a 1500 px crop; the plot is laid on the parcel of today
    px = lambda q: [((x - 531) / 16.63, (1147 - y) / 16.63) for x, y in q]
    plot = Polygon(px([(531, 757), (1031, 757), (1085, 1050), (1080, 1100), (1050, 1135), (1015, 1147), (531, 1147)]))
    plan = Polygon(px([(582, 825), (982, 825), (982, 991), (853, 991), (853, 946), (708, 946), (708, 991), (582, 991)]))
    par = shape(json.load(open(OSM.replace("osm.json", "card-30654-57.json"), encoding="utf-8"))["parcel"]["geometry"])
    par = Polygon([to_itm(y, x) for x, y in par.exterior.coords])
    (s, v), cand = fit_poly(plot, par)
    print("B plot area on the sheet", round(plot.area), "parcel", round(par.area), "plot over parcel IoU", round(s, 3), "rotation", round(v[2], 1), "other rotations", [(round(a, 2), b) for a, b in cand[:3]], "best 60+ deg away", max((a, b) for a, b in cand if 60 <= abs((b - v[2] + 180) % 360 - 180)))
    b = move(plan, v, plot.centroid)
    hits = sorted((-b.intersection(q).area, q.area, h) for q, h in ((Polygon([to_itm(y, x) for x, y in o["p"]]).buffer(0), o["h"]) for o in osm["B"]))[:2]
    q = min((Polygon([to_itm(y, x) for x, y in o["p"]]).buffer(0) for o in osm["B"]), key=lambda q: -b.intersection(q).area)
    print("  building", round(b.area), "m2; OSM there (overlap, area, height)", [(round(-a), round(z), h) for a, z, h in hits], "middles apart", round(b.centroid.distance(q.centroid), 2), "m, IoU", round(b.intersection(q).area / b.union(q).area, 3))
    res["B"] = {"ref_wgs": [inv(x, y) for x, y in b.exterior.coords], "ref_itm": [[round(x, 2), round(y, 2)] for x, y in b.exterior.coords]}
json.dump(res, open(OUT, "w"), indent=1)
