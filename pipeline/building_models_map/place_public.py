"""The round of 100 public buildings placed on the ground -> added to static/data/building-models.json.
python -X utf8 -I place_pub.py <public100 folder> draw [ids]        pictures place/q_*.png, at.json (middles, for ground_100.py)
python -X utf8 -I place_pub.py <public100 folder> write <repo root>
Reads, outside git: models/<id>.geojson, picks.json, out/<id>-extract-*.json, place/osm_all.json (building outlines of the
whole city), place/cards (parcels) and pub.json, the decisions made by eye for every building: name, osm (ids of the
outline it stands on), itm or at (a point), turn, note, zero, drop. Without a decision it proposes the best-fitting
building on the parcel. No names of people are written, except the public name of a building.
"""
import glob, json, math, os, re, sys
from concurrent.futures import ProcessPoolExecutor
from shapely.affinity import rotate, translate
from shapely.geometry import Point, Polygon, shape
from shapely.ops import unary_union
from shapely.strtree import STRtree

P, MODE = sys.argv[1:3]
X0, Y0, M_LAT = 35.21, 31.78, 110900
KX = 111320 * math.cos(math.radians(Y0))
load = lambda f: json.load(open(f, encoding="utf-8"))
xy = lambda lng, lat: ((lng - X0) * KX, (lat - Y0) * M_LAT)
ll = lambda x, y: [round(X0 + x / KX, 7), round(Y0 + y / M_LAT, 7)]
key = lambda t: t.replace("/", "-").removesuffix(".00")
PUB = load(P + "/pub.json") if os.path.exists(P + "/pub.json") else {}
META = {key(x["t"]): x for x in load(P + "/picks.json")}


def base_map():
    ids, G, N = [], [], []
    for e in load(P + "/place/osm_all.json")["elements"]:
        L = [e["geometry"]] if "geometry" in e else [m["geometry"] for m in e.get("members", []) if m.get("role") == "outer" and m.get("geometry")]
        for g in L:
            if len(g) > 3:
                q = Polygon([xy(p["lon"], p["lat"]) for p in g]).buffer(0)
                if q.geom_type == "Polygon" and q.area > 15:
                    ids.append(str(e["id"])); G.append(q); N.append((e.get("tags") or {}).get("name", ""))
    return ids, G, N


def axis(g):
    c = list(g.minimum_rotated_rectangle.exterior.coords)
    a, b = max(zip(c, c[1:]), key=lambda s: math.dist(*s))
    return math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))


def fit(g, foot, turn=None, exact=False):
    """Turn and shift of g on foot with the best overlap: walls along walls, all four ways round, or the one nearest to turn."""
    best, T = None, [axis(foot) - axis(g) + 90 * t for t in range(4)]
    if turn is not None: T = [turn] if exact else [min(T, key=lambda a: abs((a - turn + 180) % 360 - 180))]
    for a in T:
        q = rotate(g, a, origin=(0, 0)).simplify(.3)
        A, B = q.bounds, foot.bounds
        for x, y in [(foot.centroid.x - q.centroid.x, foot.centroid.y - q.centroid.y), ((B[0] + B[2] - A[0] - A[2]) / 2, (B[1] + B[3] - A[1] - A[3]) / 2)]:
            val = lambda x, y: (lambda r: r.intersection(foot).area / r.union(foot).area)(translate(q, x, y))
            v, step = val(x, y), 4.0
            while step > .15:
                n = max(((val(x + i * step, y + j * step), x + i * step, y + j * step) for i in (-1, 0, 1) for j in (-1, 0, 1)), key=lambda r: r[0])
                if n[0] > v + 1e-6: v, x, y = n
                else: step /= 2
            if best is None or v > best[0] + .01: best = (v, a, x, y)
    return best


def itm(e, n):
    """ITM to degrees near Jerusalem, good to about 0.3 m: turned back from the linear part round one point (checked with crs.js)."""
    import importlib.util
    s = importlib.util.spec_from_file_location("itm_", os.path.join(os.path.dirname(os.path.abspath(sys.argv[0] if sys.argv[0].endswith(".py") else "x")), "itm.py")); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
    return m.to_wgs(e, n)


def one(a):
    k, near, par = a
    d, D = load(f"{P}/models/{k}.geojson"), PUB.get(k, {})
    fl = []
    for f in d["features"]:
        g = shape(f["geometry"]).buffer(0)
        fl += [(f["properties"], q) for q in getattr(g, "geoms", [g]) if q.area > .5]
    solid = unary_union([q for p, q in fl if p["kind"] not in ("balcony", "basement")] or [q for p, q in fl])
    foot0 = shape(d["foot"]) if d.get("foot") else solid
    turn = D.get("turn", d.get("turn"))
    w, how, acc, foot = None, "osm", 3, None
    if D.get("osm"):
        foot = unary_union([q.buffer(.3) for i, q, n in near if i in map(str, D["osm"])])
        if D.get("clip") and par is not None: foot = foot.intersection(par)
        w = fit(foot0, foot, turn, bool(D.get("exact")))
    elif D.get("itm") or D.get("at"):
        c = D.get("at") or itm(*D["itm"]); c = xy(*c); t = D.get("turn", 0)
        q = rotate(foot0, t, origin=(0, 0)); q = q.envelope.centroid if D.get("mid", "box") == "box" else q.centroid
        w, how, acc = (0, t, c[0] - q.x, c[1] - q.y), "grid" if D.get("itm") else "hand", D.get("acc", 3)
    else:
        C = [(i, q, n) for i, q, n in near if .35 < q.area / foot0.area < 2.8 and (par is None or q.intersection(par.buffer(3)).area > .3 * q.area)]
        R = [fit(foot0, q, turn) + (i, q) for i, q, n in C]
        if R:
            r = max(R, key=lambda r: r[0]); w, foot = r[:4], r[5]; D = {"osm": [r[4]]}
        elif par is not None:
            c = par.representative_point() if not par.contains(par.centroid) else par.centroid
            a_ = axis(par) - axis(foot0); q = rotate(foot0, a_, origin=(0, 0)).centroid
            w, how, acc = (0, a_, c.x - q.x, c.y - q.y), "hand", max(5, round(math.sqrt(par.area) / 2 - math.sqrt(solid.area) / 2))
    if w is None: return k, None
    mv = lambda q: translate(rotate(q, w[1], origin=(0, 0)), w[2], w[3])
    whole = mv(solid)
    t = max((q.intersection(whole) for i, q, n in near), key=lambda g: g.area, default=None)
    tw = None if t is None or t.area < .35 * whole.area else t.representative_point()
    if tw is None:                                    # a ring, or a model over several outlines: the outline it covers best
        t = max((q for i, q, n in near if q.intersection(whole).area > .3 * q.area), key=lambda q: q.intersection(whole).area, default=None)
        tw = t and t.representative_point()
    if w[0] and w[0] < .55: acc = 6
    return k, dict(w=w, how=how, acc=D.get("acc", acc), tw=tw and (tw.x, tw.y), c=(whole.centroid.x, whole.centroid.y), fl=[(p, mv(q)) for p, q in fl], osm=near, par=par, pick=D.get("osm"), size=max(whole.bounds[2] - whole.bounds[0], whole.bounds[3] - whole.bounds[1]))


def jobs(ids):
    I, G, N = base_map(); T = STRtree(G); J = []
    for k in ids:
        m, D, par = META.get(k, {}), PUB.get(k, {}), None
        g, h = (re.sub(r"\D.*", "", str(m.get(x) or "").strip()) for x in ("g", "p"))
        f = f"{P}/place/cards/{g}-{h}.json"
        if os.path.exists(f) and (q := load(f).get("geometry")):
            par = unary_union([Polygon([xy(*p) for p in r[0]]).buffer(0) for r in (q["coordinates"] if q["type"] == "MultiPolygon" else [q["coordinates"]])])
            if par.geom_type != "Polygon": par = max(par.geoms, key=lambda s: s.area)
        c = [G[i] for i in range(len(I)) if I[i] in map(str, D.get("osm", []))]
        r = unary_union(c) if c else Point(*xy(*(D.get("at") or itm(*D["itm"])))) if D.get("at") or D.get("itm") else par
        if r is None or r.is_empty: print(k, "no place", m.get("d"), m.get("s"), m.get("h")); continue
        J.append((k, [(I[i], G[i], N[i]) for i in T.query(r.buffer(160))], par))
    return J


def draw(R):
    from PIL import Image, ImageDraw
    N, W = list(R), 480
    for i in range(0, len(N), 16):
        A = Image.new("RGB", (W * 4, W * 4), "white")
        for j, k in enumerate(N[i:i + 16]):
            r = R[k]; im = Image.new("RGB", (W, W), "white"); d = ImageDraw.Draw(im); s = W / max(90, r["size"] * 1.7)
            T = lambda p: (W / 2 + (p[0] - r["c"][0]) * s, W / 2 - (p[1] - r["c"][1]) * s)
            for n, q, nm in r["osm"]:
                d.polygon([T(p) for p in q.exterior.coords], fill="#cfe3cf" if n in map(str, r["pick"] or []) else "#e4e4e4", outline="#777")
            for n, q, nm in r["osm"]:
                x, y = T(q.representative_point().coords[0])
                if 0 < x < W and 0 < y < W and q.area * s * s > 500: d.text((x - 24, y - 5), n[-7:], fill="#006", font_size=11)
            if r["par"] is not None: d.line([T(p) for p in r["par"].exterior.coords], fill="#0a0", width=2)
            for p, q in r["fl"]:
                if p["kind"] != "basement": d.line([T(c) for c in q.exterior.coords], fill="#d00", width=1)
            if r["tw"]: x, y = T(r["tw"]); d.ellipse((x - 4, y - 4, x + 4, y + 4), outline="#080", width=2)
            d.text((3, 2), f"{k} {r['how']} {r['w'][0]:.2f} {r['w'][1] % 360:.0f}", fill="red", font_size=16); d.rectangle((0, 0, W - 1, W - 1), outline="black")
            A.paste(im, (j % 4 * W, j // 4 * W))
        A.save(f"{P}/place/q_{i // 16}.png")


STATE = {"הופק-הוצא היתר בניה": "הופק או הוצא היתר בנייה", "הוכנה טיוטת היתר בניה": "הוכנה טיוטת היתר בנייה"}


def entry(k, r):
    m, D, f = META[k], PUB[k], next(iter(glob.glob(f"{P}/out/{k}-extract-*.json")), "")
    hand = D.get("src") == "trace"
    e = {} if hand or not os.path.exists(f) else load(f)
    c, fl = r["c"], []
    for p, q in r["fl"]:
        q = translate(q, -c[0], -c[1]).simplify(.03)
        fl.append({"k": p["kind"], "b": p["base_m"], "t": p["top_m"], "a": round(q.area, 1), "r": [[[round(a, 2), round(b, 2)] for a, b in g.coords[:-1]] for g in [q.exterior, *q.interiors]]})
    if all(f["k"] in ("basement", "balcony") for f in fl):
        for f in fl: f["k"] = "ground" if f["k"] == "basement" else f["k"]
    up = [f for f in fl if f["k"] not in ("balcony", "basement")]
    main, low = max(up, key=lambda f: f["a"]), min(f["b"] for f in up)
    h, g = GROUND[k], D.get("ground", e.get("ground_level_m"))
    a = D["zero"] if "zero" in D else e.get("absolute_zero_m")
    if g is None or not low - 8 <= g <= max(f["t"] for f in up): g = low
    written = a and (abs(a + g - h) <= 12 or "zero" in D)
    lv = []
    for b in sorted(f["b"] for f in up if f["k"] != "roof_room"):
        if not lv or b - lv[-1] > 1.6: lv.append(b)
    floors = D["floors"] if "floors" in D else max(len(lv), min(int(e.get("floors_above_ground") or 0), round((max(f["t"] for f in up) - low) / 2.6)))
    d = dict(at=ll(*c), f=fl, id="p-" + k, name=D["name"], tik=m["t"], year=int(k[:4]), zero=round(a if written else h - g, 2), place=r["how"], place_m=r["acc"],
             area=[round(D["area"], 1) if "area" in D else round(unary_union([q for p, q in r["fl"] if p["kind"] in ("ground", "upper")]).area, 1) if hand else main["a"], None], floors=floors, below=int(any(f["k"] == "basement" for f in fl)), st=STATE.get(m["st"], m["st"].replace("בניה", "בנייה")), tw=ll(*r["tw"]) if r["tw"] and not D.get("notwin") else None)
    if not written: d["zest"] = 1
    if D.get("note"): d["more"] = D["note"]
    return d


if __name__ == "__main__":
    have = sorted(f[:-8] for f in os.listdir(P + "/models") if f.endswith(".geojson"))
    ids = [k for k in have if not PUB.get(k, {}).get("drop")]
    if MODE == "draw" and len(sys.argv) > 3: ids = [k for k in ids if k in sys.argv[3].split(",")]
    if MODE == "write": ids = [k for k in ids if PUB.get(k, {}).get("name")]
    with ProcessPoolExecutor(8) as ex: R = {k: r for k, r in ex.map(one, jobs(ids)) if r}
    print(len(R), "placed")
    f = P + "/place/at.json"
    if MODE == "draw":
        A = load(f) if os.path.exists(f) else {}
        A.update({k: ll(*r["c"]) for k, r in R.items()}); json.dump(A, open(f, "w"))
        for k, r in R.items(): print(k, r["pick"], f"{r['w'][0]:.2f}", (META.get(k, {}).get("d") or "")[:50], [n for i, q, n in r["osm"] if i in map(str, r["pick"] or []) and n])
        draw(R); sys.exit()
    GROUND = load(P + "/place/ground.json")
    out = sys.argv[3] + "/static/data/building-models.json"
    old, new = load(out), [entry(k, R[k]) for k in sorted(R)]
    mine = {m["id"] for m in new} | {"p-" + k for k in META if k not in R and "p-" + k in {m["id"] for m in load(out)["m"]}}
    old["m"] = [m for m in old["m"] if m["id"] not in mine] + new
    for m in old["m"]: m.pop("src", None)  # how a building was read is not published (Guy, 2026-12-24)
    with open(out, "w", encoding="utf-8", newline="\n") as f: json.dump(old, f, ensure_ascii=False, separators=(",", ":"))
    print(len(old["m"]), "models,", os.path.getsize(out) // 1024, "KB")
    for m in new: print(m["id"], m["name"], m["floors"], m["area"][0], m["zero"], "est" if m.get("zest") else f"{m['zero'] - GROUND[m['id'][2:]]:+.1f}", m["place"], m["place_m"], "-" if m["tw"] else "no twin", m.get("more", ""), sep=" | ")
