"""The round of 100 more buildings placed on the ground -> added to static/data/building-models.json.
python -X utf8 -I place_100.py <pilot100 folder> <repo root> [write]
Reads, outside git: models/<id>.geojson, meta.json, out/<id>-extract-*.json, and place/: loc.json (where: the survey
map's coordinates read by eye, the parcel, or the address), cards/ (parcel outlines), osm/ (buildings round the place),
summary100.csv. Without
`write` it only draws place/r_*.png for a look and writes at.json, the middles, whose heights in our DEM go to ground.json. No names of people are written, and a
private home carries no house number.
How: the model's outline is fitted to the building of the base map that stands there; where none stands, it goes at
the surveyed point, or in the parcel, and the card says how sure the place is.
"""
import csv, glob, json, math, os, sys
from concurrent.futures import ProcessPoolExecutor
from shapely.affinity import rotate, translate
from shapely.geometry import Point, Polygon, shape
from shapely.ops import unary_union

P, ROOT = sys.argv[1:3]
M_LAT = 110900
load = lambda f: json.load(open(f, encoding="utf-8"))
LOC, META = load(P + "/place/loc.json"), load(P + "/meta.json")

# Not placed: the place could not be told from the file (the summary's ids; 1984-0173 and 1984-0437 have no location at all).
OUT = {"1956-0417", "1976-0101", "1986-0759", "1957-0298", "1957-0236"}
# The building on the base map, when it is not the best-fitting one at the place (the end of its OSM id).
PICK = {"1957-0090": "231341", "1955-0059": "749742", "1972-1045": "060594", "1974-0339": "425602", "1980-0968": "655595", "2009-0429": "297997",
        "2021-0221": "219938", "1993-0536": "@", "2004-0296": "@", "2011-0996": "@", "2013-0778": "@", "2000-0643": "@"}         # @: the one under the point
# Laid by hand from the site plan: the middle in ITM (None: the point of loc.json) and the turn of the plan, degrees.
HAND = {"2021-0557": ((221420.5, 627738.5), -58.6), "2020-0276": (None, 0), "2015-0357": (None, 0), "2021-0421": (None, 0), "2019-0052": (None, 0),
        "2013-0370": (None, 0), "2012-0923": ((223915, 630494), 0), "2007-0189": (None, 20)}
WALL = {"2018-0671", "2019-0326", "1994-0405", "1983-0181", "2024-0106"}               # part of a bigger building: at the point, along its walls
HALF = {"1988-0910": 21.5}                                                # one unit of a row: this many metres of it round the point
CLIP = {"1971-1295", "2006-0714", "1999-0687"}               # the base map joins neighbours: only the part in the parcel
LOOSE = {"2016-0419", "2020-0265", "2010-0254", "2011-0540", "1973-0258", "1978-0432"}   # nothing on the base map: in the parcel
MANY = {"2000-0413", "2009-0567", "2010-0213", "2010-1031", "2021-0221", "2021-0222", "2017-0175"}
SURVEY = set("2015-0612 2021-0221 2021-0557 2021-0136 2022-0487 1981-0554 1994-0405 2009-0429 2001-0396 2007-0189 2014-0462 2011-1124 2017-0175 2021-0160 2016-0513 2018-0671 2019-0326 2021-0271 2021-0421 2019-0052 2020-0276 1999-0925 1995-0060 1994-0650 2008-0425 2010-0791 2010-0405 2012-0923 2013-0370 2015-0357 2013-0878 1988-0938".split())
# the footprint drawn on the survey map of 2021-0271 (ITM)
DRAWN = {"2021-0271": [(222800 + (x - 1358) / 6.97, 627100 - (y - 1424) / 6.97) for x, y in ((1420, 1291), (1497, 1355), (1445, 1418), (1432, 1408), (1370, 1483), (1325, 1445), (1424, 1327), (1403, 1311))]}
S_ITM = {"2021-0557": (221412, 627745), "2012-0923": (223927, 630494), "2021-0271": (222807.6, 627105.3)}


def parts(k):
    for f in load(f"{P}/models/{k}.geojson")["features"]:
        g = shape(f["geometry"]).buffer(0)
        for q in getattr(g, "geoms", [g]):
            if q.area > .5:
                yield f["properties"], q


def axis(g):
    """Direction of the long side of the tightest rectangle, degrees."""
    c = list(g.minimum_rotated_rectangle.exterior.coords)
    a, b = max(zip(c, c[1:]), key=lambda s: math.dist(*s))
    return math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))


def fit(g, foot):
    """Turn and shift of g on foot with the best overlap: walls along walls, both ways round."""
    best = None
    for t in range(4):
        q = rotate(g, axis(foot) - axis(g) + 90 * t, origin=(0, 0))
        dx, dy = foot.centroid.x - q.centroid.x, foot.centroid.y - q.centroid.y
        a, b = q.bounds, foot.bounds
        starts = [(dx, dy), ((b[0] + b[2] - a[0] - a[2]) / 2, (b[1] + b[3] - a[1] - a[3]) / 2)]
        for x, y in starts:
            step = 2.0
            val = lambda x, y: (lambda r: r.intersection(foot).area / r.union(foot).area)(translate(q, x, y))
            v = val(x, y)
            while step > .1:
                n = max(((val(x + i * step, y + j * step), x + i * step, y + j * step) for i in (-1, 0, 1) for j in (-1, 0, 1)), key=lambda r: r[0])
                if n[0] > v + 1e-6: v, x, y = n
                else: step /= 2
            if best is None or v > best[0] + .01: best = (v, axis(foot) - axis(g) + 90 * t, x, y)
    return best


def one(k):
    x0, y0 = LOC[k]
    ox = oy = 0
    f = next((q for q in (f"{P}/place/osm/{k}_x.json", f"{P}/place/osm/{k}.json") if os.path.exists(q)))
    d = load(f)["features"]
    if f.endswith("_x.json"):                       # the first point was only a neighbourhood: start again from the building
        pick = PICK.get(k, "293760")
        x0, y0 = next(shape(o["geometry"]).centroid.coords[0] for o in d if str(o["properties"]["osm_id"]).endswith(pick))
    kx = 111320 * math.cos(math.radians(y0))
    xy = lambda p: ((p[0] - x0) * kx, (p[1] - y0) * M_LAT)
    osm = []
    for o in d:
        g = shape(o["geometry"])
        for q in getattr(g, "geoms", [g]):
            q = Polygon([xy(p) for p in q.exterior.coords]).buffer(0)
            if q.geom_type == "Polygon" and q.area > 15: osm.append((str(o["properties"]["osm_id"]), q))
    par, c = None, f"{P}/place/cards/{META[k]['gush']}-{META[k]['helka']}.json"
    if k not in SURVEY and k not in PICK and os.path.exists(c):
        g = load(c).get("geometry")
        if g:
            q = g["coordinates"][0] if g["type"] == "Polygon" else g["coordinates"][0][0]
            par = Polygon([xy(p) for p in q]).buffer(0)
    fl = list(parts(k))
    solid = unary_union([q for p, q in fl if p["kind"] not in ("balcony", "basement")] or [q for p, q in fl])
    O = Point(0, 0)
    under = max((q for q in osm if q[1].buffer(4).contains(O)), key=lambda q: q[1].buffer(4).contains(O) and -q[1].distance(O), default=None)
    foot, how, acc, note = None, "osm", 3, ""
    if k == "1965-0336":                            # the long side on the street, along the building's edge there
        A, Bq = (-.9, -17.9), (31.2, 10.5)
        # the two ends of the edge were read round 35.2209, 31.7805
        s = xy((35.2209, 31.7805)); A, Bq = (A[0] + s[0], A[1] + s[1]), (Bq[0] + s[0], Bq[1] + s[1])
        a = math.degrees(math.atan2(Bq[1] - A[1], Bq[0] - A[0]))
        q = rotate(solid, a, origin=(0, 0)); m = solid.bounds
        mid = rotate(Point((m[0] + m[2]) / 2, m[1]), a, origin=(0, 0))
        w = (0, a, (A[0] + Bq[0]) / 2 - mid.x, (A[1] + Bq[1]) / 2 - mid.y); how, acc = "hand", 8
    elif k == "2022-0487":                          # the old wing of the plan is the building on the base map
        t = next(q for i, q in osm if i.endswith("382071"))
        a = 31.3; m = solid.bounds
        mid = rotate(Point(m[0] + 5, (m[1] + m[3]) / 2), a, origin=(0, 0)); w = (0, a, t.centroid.x - mid.x, t.centroid.y - mid.y)
    elif k in HAND:
        p, a = HAND[k]; s = (p[0] - S_ITM[k][0], p[1] - S_ITM[k][1]) if p else (0, 0)
        q = rotate(solid, a, origin=(0, 0)).envelope.centroid; w = (0, a, s[0] - q.x, s[1] - q.y); how, acc = "grid", 4
    elif k in DRAWN:
        foot = Polygon([(x - S_ITM[k][0], y - S_ITM[k][1]) for x, y in DRAWN[k]]).buffer(0); how, acc = "grid", 2
    elif k in WALL:
        a = axis(under[1]) - axis(solid)
        q = rotate(solid, a, origin=(0, 0)).centroid; w = (0, a, -q.x, -q.y); how, acc = "grid" if k in SURVEY else "hand", 6
    elif k in LOOSE:
        a = axis(par) - axis(solid); c = par.representative_point() if not par.contains(par.centroid) else par.centroid
        v = fit(solid, par); a = v[1]
        q = rotate(solid, a, origin=(0, 0)).centroid
        w = (0, a, c.x - q.x, c.y - q.y); how = "hand"; acc = max(5, round(math.sqrt(par.area) / 2 - math.sqrt(solid.area) / 2))
        note = "במפת הרקע אין בניין במקום הזה, ולכן המודל הונח באמצע החלקה והכיוון משוער."
    else:
        if k in PICK and PICK[k] != "@": c = [q for q in osm if q[0].endswith(PICK[k])]
        elif PICK.get(k) == "@" or k in HALF: c = [under]
        elif par: c = [q for q in osm if q[1].intersection(par.buffer(2)).area > (.1 if k in CLIP else .5) * q[1].area]
        else: c = [q for q in osm if q[1].distance(O) < (14 if k in SURVEY else 25)]
        if k in CLIP: c = [(i, max(getattr(q.intersection(par), "geoms", [q.intersection(par)]), key=lambda g: g.area)) for i, q in c]
        if k in HALF:
            a = axis(under[1]); L = HALF[k] / 2
            t = rotate(under[1], -a, origin=(0, 0)); b = t.bounds; x = min(max(0, b[0] + L), b[2] - L)
            c = [(under[0], rotate(t.intersection(Polygon([(x - L, b[1]), (x + L, b[1]), (x + L, b[3]), (x - L, b[3])])), a, origin=(0, 0)))]
        c = [q for q in c if k in PICK or .3 < q[1].area / solid.area < 3.5]
        near = [q for q in c if q[1].distance(O) < 1] if k in SURVEY else []
        if not (near or c): raise SystemExit(f"{k}: no building to lay it on")
        r = max((fit(solid, q[1]) + (q,) for q in near or c), key=lambda r: r[0])
        w, foot = r[:4], r[4][1]
    if foot is not None and k in DRAWN: w = fit(solid, foot)
    mv = lambda q: translate(rotate(q, w[1], origin=(0, 0)), w[2], w[3])
    whole = mv(solid)
    if k in MANY: note = "במקום יש כמה בניינים דומים, ולא ברור מהקובץ איזה מהם זה."; how, acc = "hand", None
    if w[0] and w[0] < .55 and how == "osm": note = "הצורה בשרטוט שונה מהבניין שבמפת הרקע, ולכן המיקום פחות ודאי."; acc = 6
    t = max((q[1].intersection(whole) for q in osm), key=lambda g: g.area, default=None)
    tw = None if t is None or t.area < .35 * whole.area else t.representative_point()
    return k, dict(o=(x0, y0, kx), w=w, how=how, acc=acc, note=note, tw=tw and (tw.x, tw.y), c=(whole.centroid.x, whole.centroid.y),
                   fl=[(p, mv(q)) for p, q in fl], osm=osm, par=par, foot=foot)


def draw(R):
    from PIL import Image, ImageDraw
    N, W = list(R), 380
    for i in range(0, len(N), 25):
        A = Image.new("RGB", (W * 5, W * 5), "white")
        for j, k in enumerate(N[i:i + 25]):
            r = R[k]; im = Image.new("RGB", (W, W), "white"); d = ImageDraw.Draw(im); s = W / 90
            T = lambda p: (W / 2 + (p[0] - r["c"][0]) * s, W / 2 - (p[1] - r["c"][1]) * s)
            for n, q in r["osm"]: d.polygon([T(p) for p in q.exterior.coords], fill="#e4e4e4", outline="#777")
            if r["par"] is not None and r["par"].geom_type == "Polygon": d.line([T(p) for p in r["par"].exterior.coords], fill="#0a0", width=2)
            for p, q in r["fl"]:
                if p["kind"] != "basement": d.line([T(c) for c in q.exterior.coords], fill="#d00", width=2)
            x, y = T((0, 0)); d.ellipse((x - 3, y - 3, x + 3, y + 3), fill="blue")
            if r["tw"]: x, y = T(r["tw"]); d.ellipse((x - 4, y - 4, x + 4, y + 4), outline="#080", width=2)
            d.text((3, 2), f"{k} {r['how']} {r['w'][0]:.2f} {r['w'][1] % 360:.0f}", fill="red", font_size=14); d.rectangle((0, 0, W - 1, W - 1), outline="black")
            A.paste(im, (j % 5 * W, j // 5 * W))
        A.save(f"{P}/place/r_{i // 25}.png")


FLAW = {  # what the check of each partial model found (summary100.csv), for the card
    "a floor plan is missing": "חסרה בתיק תוכנית של אחת הקומות.", "several buildings, one modelled": "בתיק כמה בניינים, והמודל הוא של אחד מהם.",
    "area diagrams only, no heights: storeys assumed": "בקובץ אין גבהים, וגובה הקומות משוער.", "ground floor outline too large": "קו המתאר של קומת הקרקע גדול מהבניין עצמו.",
    "the drawing is cut at the sheet crop, or half a floor": "חלק מהקומה חתוך בשרטוט וחסר במודל.", "levels in the drawing contradict each other or are split": "המפלסים בשרטוט סותרים זה את זה, והגבהים פחות ודאיים.",
    "levels or number of floors missing": "בקובץ חסרים מפלסים או מספר הקומות, והגובה משוער.", "parking floor cut by the crop": "קומת החניה במודל חלקית.",
    "complex outline, some floors shifted by a metre or two": "צורה מורכבת: חלק מהקומות מוזזות במטר או שניים.", "second part of the upper floor missing": "חלק מהקומה העליונה חסר במודל.",
    "one house of a row modelled": "המודל הוא של בית אחד מתוך שורה.", "only the garage floor is drawn in the permit": "בהיתר משורטטת רק קומת החניה, ושאר הגובה משוער לפיה.",
    "one floor drawing cut, ground floor outline rough": "שרטוט של קומה אחת חתוך, וקו המתאר של קומת הקרקע גס.", "lower floors cut or rough": "הקומות התחתונות במודל חלקיות או גסות.", "two floors missing": "שתי קומות חסרות במודל."}
AREA = {"רמות רחל, ארנונה החדשה": "ארנונה החדשה", "קרית האומה": "קריית הלאום", "תל ארזה, עזרת תורה": "תל ארזה", "גאולים - בקעה": "בקעה", "ערב א-סואחרה": "ערב א-סוואחרה", "קרית היובל": "קריית היובל", "קרית משה": "קריית משה"}
STREET = {"הפלמח": 'הפלמ"ח', "חרלפ": 'חרל"פ', "פלק זאב": "זאב פלק", "תורן חיים": "חיים תורן", "בית חנינא החדשה": "", "דונש בן לברט": "דונש בן לברט", "אולסבנגר": "עמנואל אולסבנגר", "שמואל תמיר (כצנלסון)": "שמואל תמיר", "פ. חברוני": "פסח חברוני", "הרב ח.י. קוסובסקי": "הרב קוסובסקי"}
STATE = {"הופק-הוצא היתר בניה": "הופק או הוצא היתר בנייה", "הוכנה טיוטת היתר בניה": "הוכנה טיוטת היתר בנייה"}


def entry(k, r, row):
    m, (x0, y0, kx) = META[k], r["o"]
    e = load(glob.glob(f"{P}/out/{k}-extract-*.json")[0])
    c = r["c"]
    ll = lambda p: [round(x0 + p[0] / kx, 7), round(y0 + p[1] / M_LAT, 7)]
    fl = []
    for p, q in r["fl"]:
        q = translate(q, -c[0], -c[1]).simplify(.03)
        fl.append({"k": p["kind"], "b": p["base_m"], "t": p["top_m"], "a": round(q.area, 1), "r": [[[round(a, 2), round(b, 2)] for a, b in g.coords[:-1]] for g in [q.exterior, *q.interiors]]})
    if all(f["k"] in ("basement", "balcony") for f in fl):
        for f in fl: f["k"] = "ground" if f["k"] == "basement" else f["k"]
    up = [f for f in fl if f["k"] not in ("balcony", "basement")]
    main, low = max(up, key=lambda f: f["a"]), min(f["b"] for f in up)
    h, a, g = GROUND[k], e.get("absolute_zero_m"), e.get("ground_level_m")
    if g is None or not low - 8 <= g <= max(f["t"] for f in up): g = low
    written = a and abs(a + g - h) <= 12
    lv = []
    for b in sorted(f["b"] for f in up if f["k"] != "roof_room"):
        if not lv or b - lv[-1] > 1.6: lv.append(b)
    floors = max(len(lv), min(int(e.get("floors_above_ground") or 0), round((max(f["t"] for f in up) - low) / 2.6)))
    use, area = m["use"], AREA.get(m["area"], m["area"])
    # a private home, or a house in a numbered alley: no street, no number
    home = "מגורים" in use and "מסחר" not in use and (main["a"] < (260 if floors <= 2 else 200 if floors == 3 else 115) or "סמטה" in m["street"])
    st = STREET.get(m["street"], m["street"])
    if k == "2009-0567": st = ""
    addr = f"רחוב {st}" + (f" {m['no']}" if m["no"] else "") if st and not home and not st.startswith("דרך") else st if st and not home else area
    kind = ("בית מגורים" if home and floors <= 5 else "בית כנסת" if "תפילה" in use else "גן ילדים" if "גן ילדים" in use else "בית ספר" if k == "1980-0968" else "מרכז יום" if k == "2015-0612"
            else "מבנה ציבור" if "ציבורי" in use and "מגורים" not in use else "בניין מסחרי" if use == "מסחר" else "בניין מגורים ומסחר" if "מסחר" in use else "בניין דירות")
    more = [t for t in (FLAW[row["reason"]] if row["result"] == "partial" else "", r["note"]) if t]
    d = dict(at=ll(c), f=fl, id="p-" + k, name=f"{kind}, {addr}", tik=m["tik"], year=int(k[:4]), zero=round(a if written else h - g, 2), place=r["how"],
             place_m=r["acc"], area=[main["a"], None], floors=floors, below=int(any(f["k"] == "basement" for f in fl)), st=STATE.get(m["status"], m["status"].replace("בניה", "בנייה")), tw=ll(r["tw"]) if r["tw"] else None)
    if not written: d["zest"] = 1
    if more: d["more"] = " ".join(more)
    return d


if __name__ == "__main__":
    ids = [k for k in LOC if k not in OUT]
    with ProcessPoolExecutor(8) as ex: R = dict(ex.map(one, ids))
    print(len(R), "placed,", sorted(OUT), "left out")
    if "write" not in sys.argv:
        json.dump({k: [r["o"][0] + r["c"][0] / r["o"][2], r["o"][1] + r["c"][1] / M_LAT] for k, r in R.items()}, open(P + "/place/at.json", "w"))
        draw(R); sys.exit()
    GROUND = load(P + "/place/ground.json")
    rows = {r["file"].replace("/", "-"): r for r in csv.DictReader(open(P + "/place/summary100.csv", encoding="utf-8"))}
    out = ROOT + "/static/data/building-models.json"
    old = load(out)
    new = [entry(k, R[k], rows[k]) for k in sorted(R)]
    have = {m["id"] for m in new}
    old["m"] = [m for m in old["m"] if m["id"] not in have] + new
    for m in old["m"]: m.pop("src", None)  # how a building was read is not published (Guy, 2026-12-24)
    with open(out, "w", encoding="utf-8", newline="\n") as f: json.dump(old, f, ensure_ascii=False, separators=(",", ":"))
    print(len(old["m"]), "models,", os.path.getsize(out) // 1024, "KB")
    for m in new: print(m["id"], m["name"], m["floors"], m["area"][0], m["zero"], "est" if m.get("zest") else "", m["place"], m["place_m"], "-" if m["tw"] else "no twin", m.get("more", ""), sep=" | ")
