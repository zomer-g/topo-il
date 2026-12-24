"""Five more pilot models put on the ground (C, D, E, G, H) -> {id: {at_itm, at, rot, off, err}} for pack.py.
python -I place_rest.py <downloads/building-models> <place-E.json> <cards dir> <env.json> <out.json> <pipeline dir>
No AI. Points were read by a person from the drawings (pixels of the crops named here); each fit is a turn and a
shift (scale checked, not used), and `err` is the largest distance left at a control point, in metres.
A (1961) is not here: its parcel is gone and its surroundings map fits today's map in places 60 m apart.
"""
import json, math, sys
import numpy as np
from shapely.geometry import Polygon, shape
from shapely.ops import unary_union

root, pe, cards, env, out, pipe = sys.argv[1:7]
src = open(pipe + "/07_nodata.py", encoding="utf-8").read()
ns = {"np": np}
exec(src[src.index("A, F_W, F_G ="):src.index("    return E, Nn") + len("    return E, Nn")], ns)
itm = lambda p: np.array([float(v) for v in ns["wgs_to_itm"](p[1], p[0])])


def fit(a, b):
    """Turn and shift that bring points a onto b (least squares); also the scale they would like."""
    a, b = np.array(a, float), np.array(b, float)
    ca, cb = a.mean(0), b.mean(0)
    x, y = (a - ca) @ [1, 1j], (b - cb) @ [1, 1j]
    z = (np.conj(x) * y).sum() / (abs(x) ** 2).sum()
    r = z / abs(z)
    f = lambda p: (lambda q: np.stack([q.real, q.imag], -1) + cb)(((np.array(p, float) - ca) @ [1, 1j]) * r)
    d = np.hypot(*(f(a) - b).T)
    return f, dict(scale=round(abs(z), 4), turn=round(math.degrees(np.angle(z)), 2), left_m=[round(float(v), 2) for v in d])


def parcel(name):
    c = json.load(open(f"{cards}/card-{name}.json", encoding="utf-8"))["parcel"]["geometry"]["coordinates"][0]
    return [itm(p) for p in c[:-1]]


up = lambda pts, k: [(x / k, -y / k) for x, y in pts]     # pixels to metres, y up
R = {}
# D: the building line drawn red on the survey map, by its ITM grid; the model's own box on it, north up
gx, gy = np.polyfit([56, 452, 846, 1240], [220150, 220175, 220200, 220225], 1), np.polyfit([239, 626, 1013, 1401], [631325, 631300, 631275, 631250], 1)
red = [(np.polyval(gx, x), np.polyval(gy, y)) for x, y in ((619, 793), (763, 784), (785, 1169), (641, 1178))]
R["D"] = (fit([(7.5, -13.1), (16.9, -13.1), (16.9, -37.7), (7.5, -37.7)], red),)
# H: the plan's blue border, on the ground floor sheet and on the survey map with its ITM grid
hx, hy = np.polyfit([236, 637.5, 1038, 1440], [216850, 216875, 216900, 216925], 1), np.polyfit([212, 613, 1014], [630550, 630525, 630500], 1)
blue = [(np.polyval(hx, x), np.polyval(hy, y)) for x, y in ((112, 710), (1038, 453), (1169, 883), (282, 1108))]
k = 1040 / 39.7
sheet = [((x - 220) / k + 9.8, (740 - y) / k - 27.6) for x, y in ((9, 157), (1568, 101), (1610, 822), (127, 845))]
R["H"] = (fit(sheet, blue),)
# G: the plot's L on the ground floor sheet (17 px to a metre) on today's parcel; the sheet's right is south
P = parcel("30129-67")
L = sorted(range(len(P)), key=lambda i: P[i][1])
wgs = [(35.214257814, 31.7470082), (35.21443736, 31.746956852), (35.214317817, 31.746651605), (35.214489552, 31.746602495)]
R["G"] = (fit(up([(98, 1318), (98, 1010), (708, 1010), (708, 719)], 17.0), [itm(p) for p in wgs]), up([(809, 862)], 17.0)[0])
# C: the plot on the 1967 survey (20.7 px to a metre) on today's parcel, then the ground floor's south wall on it
wgs = [(35.192385005, 31.779003741), (35.192640935, 31.779050557), (35.192752425, 31.778685475), (35.192415781, 31.77873904)]
f, e = fit(up([(331, 556), (807, 372), (1203, 1152), (507, 1143)], 20.7), [itm(p) for p in wgs])
g, e2 = fit([(15.9, -22.6), (35.1, -22.6)], f(up([(570, 1014), (940, 875)], 20.7)))
R["C"] = ((g, dict(e, turn=e2["turn"], wall=e2["left_m"])),)
E = json.load(open(env))
res = {}
FILES = json.load(open(root + "/models/chosen.json"))        # {letter: the output used}; stays outside git
for name, (t, *shift) in R.items():
    f, info = t
    o = np.array(shift[0]) if shift else np.zeros(2)
    fc = json.load(open(f"{root}/models/{FILES[name]}.geojson", encoding="utf-8"))
    main = unary_union([shape(x["geometry"]).buffer(0) for x in fc["features"] if x["properties"]["kind"] in ("ground", "upper")])
    main = max(getattr(main, "geoms", [main]), key=lambda q: q.area)
    placed = Polygon(f(np.array(main.exterior.coords) + o))
    osm = [Polygon([itm(p) for p in b["p"]]).buffer(0) for b in E[name]["b"]]
    near = max(osm, key=lambda q: q.intersection(placed).area) if osm else None
    ov = near.intersection(placed).area if near is not None else 0
    print(name, info, "area", round(placed.area), "middle", [round(v, 1) for v in placed.centroid.coords[0]],
          "| OSM under it:", round(near.area), "m2, IoU", round(ov / near.union(placed).area, 2), "middles", round(near.centroid.distance(placed.centroid), 1), "m" if ov else "(none)")
    a, b = f(np.array([[0, 0], [1, 0]]) + o)
    res[name] = {"o": a.tolist(), "turn": math.degrees(math.atan2(b[1] - a[1], b[0] - a[0])), "err": max(info["left_m"]), "ring": placed.exterior.coords[:]}
json.dump(res, open(out, "w"))
