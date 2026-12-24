"""Pilot models placed on the ground -> static/data/building-models.json for the map prototype.
python -I pack.py <downloads/building-models> <place-F.json> <place-B.json> <place-E.json> <place-rest.json> <env.json> <pipeline dir> <out.json>
Seven of the eight pilot buildings (Guy, 2026-12-24: everything already modelled). Left out: A, the 1961 house,
which could not be placed (place_rest.py). Private homes carry no house number and nobody's name is written.
Rings are metres east and north of `at`, so the browser needs no projection. zero: the drawing's 0.00 above sea level.
"""
import json, math, sys
from shapely.affinity import rotate, translate
from shapely.geometry import Polygon, shape
from shapely.ops import unary_union
from scipy.optimize import minimize

root, pf, pb, pe, pr, env, pipe, out = sys.argv[1:9]
F, B = json.load(open(pf))["F"], json.load(open(pb))["B"]


def parts(name):
    fc = json.load(open(f"{root}/models/{name}.geojson", encoding="utf-8"))
    for f in fc["features"]:
        g = shape(f["geometry"])
        for q in (g.geoms if hasattr(g, "geoms") else [g]):
            if q.area > .5:
                yield f["properties"], q


def pack(name, tr, anchor_itm, anchor_ll, cap=None):
    fl = []
    for p, q in parts(name):
        if cap:                                  # the highest level written on the drawing
            p = dict(p, top_m=min(p["top_m"], cap))
        q = translate(tr(q), -anchor_itm[0], -anchor_itm[1]).simplify(.03)
        fl.append({"k": p["kind"], "b": p["base_m"], "t": p["top_m"], "a": p["area_m2"], "r": [[[round(x, 2), round(y, 2)] for x, y in r.coords[:-1]] for r in [q.exterior, *q.interiors]]})
    return {"at": anchor_ll, "f": fl}


v, c = F["move"], F["about"]
sy = pack("F-vector", lambda q: translate(rotate(q, v[2], origin=c), v[0], v[1]), F["ref_itm"][0], F["ref_wgs"][0])
# the kindergarten: the model's outline laid on the building of the placed site plan
g = max((q for p, q in parts("B-gemini-4-neon-1") if p["kind"] != "balcony"), key=lambda q: q.area)
t, c = Polygon(B["ref_itm"]), g.centroid
mv = lambda q, w: translate(rotate(q, w[2], origin=c), w[0], w[1])
iou = lambda w: mv(g, w).intersection(t).area / mv(g, w).union(t).area
s0 = (t.centroid.x - c.x, t.centroid.y - c.y, 6)
r = min((minimize(lambda w: -iou(w), (*s0[:2], a), method="Nelder-Mead", options={"xatol": .01, "fatol": 1e-4}) for a in (6, 186)), key=lambda r: r.fun)
print("kindergarten model on its site plan, IoU", round(-r.fun, 3), "rotation", round(r.x[2], 1))
kg = pack("B-gemini-4-neon-1", lambda q: mv(q, r.x), B["ref_itm"][0], B["ref_wgs"][0])
sy.update(id="p-2016-0223", name="בית כנסת, רחוב תורה ועבודה", tik="2016/0223.00", year=2016, zero=813.7, src="vector", place="grid", place_m=.1, area=[456.7, 456.7], floors=3)
kg.update(id="p-1971-1250", name="גן ילדים, רחוב אצ\"ל", tik="1971/1250.00", year=1971, zero=815.0, src="scan", place="parcel", place_m=2.6, area=[210.5, 210.4], floors=1)
for m, s in ((sy, "הבקשה נסגרה"), (kg, "הבקשה נסגרה")):
    m["st"] = s

# ---- the other five: a turn about the model's own origin, then a shift (place_rest.py, place_test.py) ----
import numpy as np
src = open(pipe + "/07_nodata.py", encoding="utf-8").read()
ns = {"np": np}
exec(src[src.index("A, F_W, F_G ="):src.index("    return E, Nn") + len("    return E, Nn")], ns)
to_itm = lambda p: tuple(float(v) for v in ns["wgs_to_itm"](p[1], p[0]))


def inv(E, N):
    lat, lon = 31.7343936 + (N - 626907.39) / 110900, 35.2045169 + (E - 219529.584) / 94650
    for _ in range(6):
        e, n = to_itm((lon, lat))
        lat, lon = lat + (N - n) / 110900, lon + (E - e) / 94650
    return [round(lon, 7), round(lat, 7)]


rest, e = json.load(open(pr)), json.load(open(pe))["E"]
v, c = e["move"], e["about"]
at = lambda q: translate(rotate(q, v[2], origin=c), v[0], v[1])
put = {"E-vector": at}
for k, n in (("C", "C-gemini-helium-1"), ("D", "D-gemini-helium-1"), ("G", "G-vector"), ("H", "H-gemini-helium-1")):
    put[n] = lambda q, r=rest[k]: translate(rotate(q, r["turn"], origin=(0, 0)), *r["o"])
MORE = [
    ("D-gemini-helium-1", dict(id="p-2010-0872", name="בניין דירות, רחוב רמב\"ן 47", tik="2010/0872.00", year=2010, zero=791.58, src="scan", place="grid", place_m=.3, area=[231.7, 243.8], floors=3, below=1, st="הופק או הוצא היתר בנייה", more="מעל הקומה העליונה יש חדר גג קטן."), None),
    ("G-vector", dict(id="p-2019-0611", name="מגדל מגורים, רחוב החרושת 11", tik="2019/0611.00", year=2019, zero=752.5, src="vector", place="parcel", place_m=.5, area=[545.5, None], floors=10, st="הופק או הוצא היתר בנייה", more="המודל מתחיל בקומה הראשונה. קומת הקרקע והמרתפים בקובץ אחר, ולכן החלק שמתחת מוצג רק כהמשך של הקירות."), None),
    ("H-gemini-helium-1", dict(id="p-101-1135102", name="תוכנית הרחבה, רחוב גורדון 4", tik="101-1135102", url="https://mavat.iplan.gov.il/SV4/1/1005253684/310", year=2025, zero=811.8, src="scan", place="grid", place_m=.4, area=[621.6, None], floors=4, below=1, st="הפקדה להתנגדויות", tag="מצב מוצע בתוכנית, לא היתר ולא מה שעומד בשטח"), 11.7),
    ("C-gemini-helium-1", dict(id="p-1968-0122", name="בניין מדורג, רחוב שחר 6", tik="1968/0122.00", year=1968, zero=754.4, zest=1, src="scan", place="parcel", place_m=1.5, area=[173.8, 167.0], floors=3, below=1, st="הוכנה טיוטת היתר בנייה", more="בקומה התחתונה השטח במודל גדול בכ-31% מהכתוב בשרטוט, ובמרתף זוהה רק חלק אחד מתוך שניים."), None),
    ("E-vector", dict(id="p-2016-0074", name="בית מגורים, בית חנינא", tik="2016/0074.00", year=2016, zero=766.66, src="vector", place="grid", place_m=.1, area=[218.6, 216.5], floors=2, below=1, st="הופק או הוצא היתר בנייה", more="חדר המדרגות שעל הגג לא במודל."), None),
]
OSM = json.load(open(env))
ms = [sy, kg]
for n, facts, cap in MORE:
    whole = unary_union([put[n](q).buffer(0) for p, q in parts(n) if p["kind"] != "balcony"])
    a = (round(whole.centroid.x, 2), round(whole.centroid.y, 2))
    m = pack(n, put[n], a, inv(*a), cap)
    m.update(facts)
    # the same building on the base map (hidden while the model shows): a point inside both, or none
    twin = max((o.intersection(whole) for o in (Polygon([to_itm(p) for p in b["p"]]).buffer(0) for b in OSM.get(n[0], {}).get("b", []))), key=lambda g: g.area, default=None)
    if n[0] in OSM:                              # not looked up (E): the page takes the middle of the model
        m["tw"] = inv(*twin.representative_point().coords[0]) if twin is not None and twin.area > 20 else None
    ms.append(m)
    print(n, m["at"], "twin", m.get("tw"), round(twin.area) if twin is not None else 0)
json.dump({"note": "Made from permit drawings, not from what was built.", "m": ms}, open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
