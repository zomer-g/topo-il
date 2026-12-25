"""Be'eri: building models from the planning committee's own sources (docs/oct7-buildings-research.md).

    python pipeline/oct7_buildings/beeri.py <ground.py> <gis.json> <out.json>

Outlines: the buildings layer of the committee's map, ITM, moved to the roofs on its 2022 photo. Heights: the approved plans in
its engineering archive (ngm.bartech-net.co.il), metres above the plan's 0.00. The 0.00 is set on our ground height
at the middle of the building. A sloped roof is drawn as steps. `era` says whether the building stood on 7.10.2023
(oct7), came later (later), or was already gone (gone); `demolished_after` marks one taken down since.
Needs node, for static/js/crs.js.
"""
import importlib.util
import json
import math
import subprocess
import sys

FILE = "https://ngm.bartech-net.co.il/PermitApplicationDetails?Definement_Entity_Type=51&Entity_Type=P&Entity_Number="
GIS = "https://mg1.gis-net.co.il/NegevMaaraviGis/"
mix = lambda a, b, q: [a[i] + (b[i] - a[i]) * q for i in (0, 1)]


def shed(ring, high, low, truss, posts, steps=6):
    """An open shed. ring: high edge first (a-b), then the low edge (c-d); posts: [along, across] as shares"""
    a, b, c, d = ring
    at = lambda u, v: mix(mix(a, b, u), mix(d, c, u), v)
    f = []
    for i in range(steps):
        t = high + (low - high) * (i + .5) / steps
        v, w = i / steps, (i + 1) / steps
        f.append(("roof", t - truss, t, [at(0, v), at(1, v), at(1, w), at(0, w)]))
    side = [math.dist(a, b), math.dist(b, c)]
    for u, v in posts:
        p, q = .15 / side[0], .15 / side[1]
        f.append(("ground", 0, high + (low - high) * v - truss, [at(u - p, v - q), at(u + p, v - q), at(u + p, v + q), at(u - p, v + q)]))
    return f


def slices(ring, u, cuts):
    """The ring cut across v (the direction square to u) at the cuts and at its own corners: [(v0, v1, quad)], exact."""
    v = [-u[1], u[0]]
    q = [(p[0] * u[0] + p[1] * u[1], p[0] * v[0] + p[1] * v[1]) for p in ring]
    lo, hi = min(b for _, b in q), max(b for _, b in q)
    at = [lo]
    for c in sorted([b for _, b in q] + [lo + (hi - lo) * c for c in cuts]):
        if c - at[-1] > .15:
            at.append(c)
    at[-1] = hi
    back = lambda a, b: [a * u[0] + b * v[0], a * u[1] + b * v[1]]
    out = []
    for v0, v1 in zip(at, at[1:]):
        m = (v0 + v1) / 2
        x = lambda e, b: e[0][0] + (e[1][0] - e[0][0]) * (min(max(b, min(e[0][1], e[1][1])), max(e[0][1], e[1][1])) - e[0][1]) / (e[1][1] - e[0][1])
        es = sorted((e for e in zip(q, q[1:] + q[:1]) if (e[0][1] - m) * (e[1][1] - m) < 0), key=lambda e: x(e, m))
        for a, b in zip(es[::2], es[1::2]):
            out.append(((v0 - lo) / (hi - lo), (v1 - lo) / (hi - lo), [back(x(a, v0), v0), back(x(b, v0), v0), back(x(b, v1), v1), back(x(a, v1), v1)]))
    return out


def gable(ring, floors, eave, ridge, share):
    """A house with storeys up to the eave and a two-sided roof along its longest wall; share: the ridge's place from the south"""
    a, b = max(zip(ring, ring[1:] + ring[:1]), key=lambda e: math.dist(*e))
    d = math.dist(a, b)
    u = [(b[0] - a[0]) / d, (b[1] - a[1]) / d]
    u = u if u[0] > 0 else [-u[0], -u[1]]                          # east, so v runs north
    f = [("ground" if i == 0 else "upper", lo, hi, ring) for i, (lo, hi) in enumerate(zip(floors, floors[1:] + [eave]))]
    for v0, v1, r in slices(ring, u, [share * i / 3 for i in (1, 2)] + [share] + [share + (1 - share) * i / 3 for i in (1, 2)]):
        m = (v0 + v1) / 2
        f.append(("roof", eave, eave + (ridge - eave) * (m / share if m < share else (1 - m) / (1 - share)), r))
    return f


# Houses built from one plan: the numbers are the outlines' places in gis.json, matched to the plan's own site map
# (all within 6.5 m) and seen on the 2022 photo. Levels off the sections: the storeys are written, eave and ridge measured.
TYPES = [
    {"file": "820186", "year": 1982, "floors": [0, 2.79], "eave": 5.6, "ridge": 6.7, "share": .37,
     "gis": [187, 218, 182, 8, 10, 6, 21, 19, 17, 243, 244, 242, 240, 265, 263, 266, 221]},
    {"file": "830181", "year": 1983, "floors": [0, 2.76], "eave": 5.6, "ridge": 6.3, "share": .42, "gis": [183, 252, 251, 245, 246]},
]


def flat(ring, tops):
    """A flat-roofed row; tops: the roof of each equal part from west to east"""
    a, b = max(zip(ring, ring[1:] + ring[:1]), key=lambda e: math.dist(*e))
    d = math.dist(a, b)
    v = [(b[1] - a[1]) / d, -(b[0] - a[0]) / d]                    # square to the long wall, so the cuts run along it
    v = v if v[1] < 0 else [-v[0], -v[1]]
    n = len(tops)
    return [("ground", 0, tops[min(int((v0 + v1) / 2 * n), n - 1)], r) for v0, v1, r in slices(ring, v, [i / n for i in range(1, n)])]


# One-storey rows with flat roofs. 790184: concrete units, 2.60 m inside, roof edge 2.90 (measured). 810232: two halves, the eastern
# floor 0.40 higher (written), roof 3.1 over the floor (measured). Its site map has four houses, but they were built in
# another layout: only the one outline that fits is here.
ROWS = [
    {"file": "790184", "year": 1979, "tops": [2.9], "gis": [199, 195]},
    {"file": "810232", "year": 1981, "tops": [3.1, 3.5], "gis": [201],
     "more": "המתאר הוא ממפת הוועדה והגבהים מהחתך שבתוכנית. התוכנית היא לארבעה בניינים זהים, והם נבנו בסידור שונה מעט מזה שבה. תוספות מאוחרות עשויות להיות חסרות."},
]


# The committee's outlines were drawn by hand and lie up to 4 m off the roofs, each by its own amount: metres east and
# north to the roof on the committee's 2022 photo, which agrees with the Survey of Israel's 2015 photo to half a metre.
SHIFT = {**{i: (3.2, -1.2) for i in TYPES[0]["gis"]}, **{i: (2.6, -1.6) for i in TYPES[1]["gis"]}, 246: (3.5, -1.3), 199: (.8, -2.7), 195: (2.8, -3), 201: (3.4, -1)}

# Rows of four stepped one-storey homes. The section gives a single-pitch roof falling south at 17%; the photo shows its high
# edge now as a ridge, with a later part on the north whose plan has no file (request 820188). Read off the photo: the middle
# of the outline, the turn in degrees, the walls between the homes (east of the middle) and each home's ridge (north of it).
STEPS = [
    {"file": "750098", "year": 1975, "high": 3.98, "gis": {
        18: (0, [-3.2, 3.5, 10.5], [0, 2, 4, 6]), 238: (0, [-5.2, 1.7, 8.7], [-.2, 1.8, 3.8, 5.8]),
        237: (4.6, [-7, 0, 7], [.7, 2.4, 4.2, 6.2]), 241: (0, [-8, -1.2, 6], [-1.8, .2, 2, 4])}},
    {"file": "780127", "year": 1978, "high": 3.84, "gis": {
        236: (0, [-5.2, 1.7, 9], [-3, -1.1, .7, 2.3]), 239: (0, [-4.4, 2.7, 9.8], [.9, 2.7, 4.5, 6.4]),
        235: (0, [-6.7, .4, 7.8], [-3.6, -1.9, -.1, 1.6]), 264: (0, [-3.3, 3.5, 10.3], [-.7, 1.2, 3.2, 4.9])}},
    {"file": "800115", "year": 1980, "high": 3.73, "gis": {
        262: (0, [-4.2, 2.7, 9.6], [-.6, 1.3, 3, 4.6]), 261: (0, [-4.1, 3, 10.2], [.6, 2.1, 3.4, 5.2]),
        220: (0, [-5, 1.9, 9], [.8, 2.7, 4.3, 6.2])}},
]


def stepped(ring, turn, walls, ridges, high, south=7.5, north=4.6, low=2.7, slope=.17):
    mid = [(min(p[i] for p in ring) + max(p[i] for p in ring)) / 2 for i in (0, 1)]
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    f = []
    for x0, x1, y in zip([walls[0] - 6.95] + walls, walls + [walls[-1] + 6.95], ridges):
        m = (x0 + x1) / 2
        at = lambda x, v: [mid[0] + m + (x - m) * c - v * s, mid[1] + y + (x - m) * s + v * c]
        band = lambda v0, v1: [at(x0, v0), at(x1, v0), at(x1, v1), at(x0, v1)]
        f.append(("ground", 0, low, band(-south, north)))
        for i in range(4):
            f.append(("roof", low, low + (high - low) * (i + .5) / 4, band(-south * (1 - i / 4), -south * (1 - (i + 1) / 4))))
        for i in range(2):
            f.append(("roof", low, high - slope * north * (i + .5) / 2, band(north * i / 2, north * (i + 1) / 2)))
    return f


def cross(corner, turn, parts, eave):
    """Wings with two-sided roofs, the plan's own metres from its south-west corner: (x0, y0, x1, y1, ridge runs north, ridge height)"""
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    at = lambda x, y: [corner[0] + x * c - y * s, corner[1] + x * s + y * c]
    f = []
    for x0, y0, x1, y1, ns, top in parts:
        f.append(("ground", 0, eave, [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)]))
        for i in range(6):
            a, b, t = i / 6, (i + 1) / 6, eave + (top - eave) * (1 - abs((i + .5) / 3 - 1))
            q = [(x0 + (x1 - x0) * a, y0), (x0 + (x1 - x0) * b, y0), (x0 + (x1 - x0) * b, y1), (x0 + (x1 - x0) * a, y1)] if ns else \
                [(x0, y0 + (y1 - y0) * a), (x1, y0 + (y1 - y0) * a), (x1, y0 + (y1 - y0) * b), (x0, y0 + (y1 - y0) * b)]
            f.append(("roof", eave, t, [at(*p) for p in q]))
    return f


def sloped(corner, turn, walls, roofs):
    """The plan's own metres from the south-west corner of its walls. walls: (x0, y0, x1, y1, top); roofs, falling north or south:
    (x0, x1, y0, height there, y1, height there, bottom), a bottom of None being an overhang 0.25 thick. Slopes are drawn in steps"""
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    box = lambda x0, y0, x1, y1: [[corner[0] + x * c - y * s, corner[1] + x * s + y * c] for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
    f = [("ground", 0, t, box(x0, y0, x1, y1)) for x0, y0, x1, y1, t in walls]
    for x0, x1, y0, h0, y1, h1, b in roofs:
        n = max(1, round(abs(h1 - h0) / .22))
        for i in range(n):
            t = h0 + (h1 - h0) * (i + .5) / n
            f.append(("roof", t - .25 if b is None else b, t, box(x0, y0 + (y1 - y0) * i / n, x1, y0 + (y1 - y0) * (i + 1) / n)))
    return f


def houses(gis):
    for t in STEPS:
        for i, (turn, walls, ridges) in t["gis"].items():
            r = gis[i]
            e, n = (sum(p[k] for p in r) / len(r) for k in (0, 1))
            yield {"id": f"neg-beeri-{e:.0f}-{n:.0f}", "name": "מבנה, קיבוץ בארי", "file": t["file"], "year": t["year"], "era": "oct7", "storeys": 1,
                   "area": round((walls[-1] - walls[0] + 13.9) * 12.1), "f": stepped(r, turn, walls, ridges, t["high"]),
                   "more": "החלק הדרומי הוא לפי תוכנית ההגשה. החלק הצפוני נוסף אחריה ותוכניתו לא נמצאה: המקום שלו הוא לפי התצלום מ-2022, והגובה שלו משוער לפי שיפוע הגג. תוספות קטנות מדרום לא מוצגות."}
    for t in TYPES + ROWS:
        for i in t["gis"]:
            r = gis[i]
            e, n = (sum(p[k] for p in r) / len(r) for k in (0, 1))
            r = [[p[0] + SHIFT[i][0], p[1] + SHIFT[i][1]] for p in r]
            yield {"id": f"neg-beeri-{e:.0f}-{n:.0f}", "name": "מבנה, קיבוץ בארי", "file": t["file"], "year": t["year"], "era": "oct7", "storeys": len(t.get("floors", [0])),
                   "area": round(abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, r[1:] + r[:1]))) / 2),
                   "f": flat(r, t["tops"]) if "tops" in t else gable(r, t["floors"], t["eave"], t["ridge"], t["share"]),
                   "more": t.get("more") or "כמה בניינים נבנו לפי אותה תוכנית. המתאר הוא ממפת הוועדה והגבהים מהחתך שבתוכנית, המיקום לפי התצלום מ-2022. תוספות מאוחרות עשויות להיות חסרות."}


# the high side faces east: the plan's north is on its right and its section steps down towards the west
BUILDINGS = [
    {"id": "neg-beeri-tractor-shed", "name": "סככת טרקטורים, קיבוץ בארי", "file": "760113", "year": 1976, "area": 336, "era": "oct7",
     "f": shed([[151913.3, 592894.2], [151920.3, 592922.0], [151908.2, 592925.2], [151901.0, 592897.3]], 7.0, 4.9, 1.1,
               [(u, v) for u in (.03, .5, .97) for v in (.05, .72)]),
     "more": "הגג המשופע מצויר במדרגות. הסככה פתוחה מצדדיה לפי התוכנית, וייתכן שנסגרה בחלקה מאז."},
    # 9.30 x 9.875 m and +4.50 are written; its place is the roof on the 2022 photo, where the plan's site map has it. A lower part added on the west is not on the plan
    {"id": "neg-beeri-151797-592663", "name": "מבנה, קיבוץ בארי", "file": "820185", "year": 1982, "area": 92, "era": "oct7",
     "f": [("ground", 0, 4.5, [[151792.6, 592658.3], [151792.6, 592668.2], [151801.9, 592668.2], [151801.9, 592658.3]])],
     "more": "המידות והגובה כתובים בתוכנית, והמיקום הוא לפי התצלום מ-2022. תוספת נמוכה ממערב, שאינה בתוכנית, לא מוצגת."},
    # its floor is written 0.90 above the ground; walls 2.80 inside, eave and ridges measured; 24.22 x 19.35 m are written
    {"id": "neg-beeri-151556-592549", "name": "מבנה, קיבוץ בארי", "file": "740061", "year": 1974, "area": 252, "era": "oct7", "lift": .9,
     "f": cross([151547.0, 592538.4], -2.5, [(7.4, 0, 14.5, 19.35, True, 3.95), (0, 6.55, 7.4, 12.65, False, 3.8), (14.5, 11.05, 24.22, 17.15, False, 3.8)], 3.0),
     "more": "המידות והגבהים הם מתוכנית ההגשה, והמיקום לפי התצלום מ-2022. הרצפה גבוהה מהקרקע ב-0.9 מ' לפי התוכנית. תוספת מאוחרת מדרום מזרח, שאינה בתוכנית, לא מוצגת."},
    # 21.80 x 12.35 m, the roof 20% with its ridge 4.80 from the north wall, are written; the ridge's height is measured. Outline 115
    {"id": "neg-beeri-151587-592528", "name": "מבנה, קיבוץ בארי", "file": "730059", "year": 1973, "area": 241, "era": "oct7", "lift": .2,
     "f": sloped([151578.8, 592519.6], -2, [(0, 2.75, 21.8, 12.35, 3.3)] + [(a, 0, b, 2.75, 2.75) for a, b in ((3.9, 7.45), (11, 14.65), (18.2, 21.8))],
                 [(0, 21.8, 2.75, 3.34, 7.55, 4.3, 3.3), (0, 21.8, 12.35, 3.34, 7.55, 4.3, 3.3), (0, 21.8, 12.85, 3.24, 12.35, 3.34, None), (0, 21.8, -.5, 2.69, 0, 2.79, None)]
                 + [(a, b, 0, 2.79, 2.75, 3.34, 2.75 if i % 2 else None) for i, (a, b) in enumerate(((0, 3.9), (3.9, 7.45), (7.45, 11), (11, 14.65), (14.65, 18.2), (18.2, 21.8)))]),
     "more": "המידות ושיפוע הגג הם מתוכנית ההגשה, והמיקום לפי התצלום מ-2022. הגג המשופע מצויר במדרגות."},
    # 14.52 x 4.92 m and 2.50 inside are written, the ridge measured. The roof on the photo is 7.7 wide, on the plan 6.0. Outline 90
    {"id": "neg-beeri-151612-592510", "name": "מבנה, קיבוץ בארי", "file": "720044", "year": 1972, "area": 71, "era": "oct7", "lift": .25,
     "f": sloped([151607.8, 592507.2], -1.5, [(0, 0, 14.52, 4.92, 2.5)],
                 [(-.3, 14.82, 0, 2.62, 2.46, 3.36, 2.5), (-.3, 14.82, 4.92, 2.62, 2.46, 3.36, 2.5), (-.3, 14.82, -1.4, 2.2, 0, 2.62, None), (-.3, 14.82, 6.3, 2.2, 4.92, 2.62, None)]),
     "more": "הקירות והגבהים הם מתוכנית ההגשה, והמיקום לפי התצלום מ-2022. הגג בתצלום רחב בכ-1.7 מ' מהגג שבתוכנית, והוא מוצג ברוחב שבתצלום; ייתכן שגם הקירות הורחבו. תוספת קטנה ממערב לא מוצגת."},
    # the old dining hall: 17.84 x 6.10 for the 1972 part is written, the rest measured on plan and section. On the photo the north slope runs along the whole building. Outline 48
    {"id": "neg-beeri-151725-592649", "name": "מבנה, קיבוץ בארי", "file": "720052", "year": 1972, "area": 450, "era": "oct7", "lift": .3,
     "f": sloped([151712.65, 592641.8], -.6, [(0, 0, 29.8, 15.1, 2.9)],
                 [(0, 29.8, 0, 3.0, 3.67, 4.65, 2.9), (0, 29.8, 15.1, 2.92, 5.5, 4.72, 2.9), (0, 29.8, 3.67, 4.7, 5.5, 4.7, 2.9),
                  (0, 29.8, -.9, 2.6, 0, 3.0, None), (0, 29.8, 15.4, 2.86, 15.1, 2.92, None), (0, 29.8, 3.07, 4.8, 4.62, 5.53, 4.7), (0, 29.8, 6.15, 4.8, 4.62, 5.53, 4.7)]),
     "more": "לפי התוכנית שימש המבנה ב-1972 חדר אוכל, והיא מראה את הרחבתו צפונה. הגבהים מהחתך והמיקום לפי התצלום מ-2022. בתוכנית ההרחבה מגיעה עד 17.84 מ' מהקיר המערבי; בתצלום הגג הצפוני נמשך לאורך כל המבנה, וכך הוא מוצג."},
    # two equal houses, 10.51 x 4.70 m and 2.60 inside written, the ridge measured. Outlines 222 and 223
    *[{"id": "neg-beeri-" + i, "name": "מבנה, קיבוץ בארי", "file": "710046", "year": 1971, "area": 49, "era": "oct7", "lift": .35,
       "f": sloped(corner, turn, [(0, 0, 10.51, 4.7, 2.6)],
                   [(-.2, 10.71, 0, 2.66, 2.35, 3.2, 2.6), (-.2, 10.71, 4.7, 2.66, 2.35, 3.2, 2.6), (-.2, 10.71, -.35, 2.58, 0, 2.66, None), (-.2, 10.71, 5.05, 2.58, 4.7, 2.66, None)]),
       "more": "שני בניינים נבנו לפי אותה תוכנית. המידות והגבהים הם ממנה, והמיקום לפי התצלום מ-2022. תוספות מאוחרות לא מוצגות."}
      for i, corner, turn in (("151509-592441", [151504.7, 592436.4], -1.5), ("151510-592421", [151508.0, 592417.3], -1))],
]


def lnglat(points):
    js = ("import('./static/js/crs.js').then(({CRS})=>{let s='';process.stdin.on('data',d=>s+=d).on('end',()=>"
          "console.log(JSON.stringify(JSON.parse(s).map(p=>CRS.itm.inv(p[0],p[1])))))})")
    return json.loads(subprocess.run(["node", "-e", js], input=json.dumps(points), capture_output=True, text=True, check=True).stdout)


def main(ground, gis, out):
    spec = importlib.util.spec_from_file_location("ground", ground)
    g = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(g)
    ms = []
    for b in BUILDINGS + list(houses(json.load(open(gis)))):
        pts = [p for f in b["f"] for p in f[3]]
        mid = [(min(p[i] for p in pts) + max(p[i] for p in pts)) / 2 for i in (0, 1)]
        ll = lnglat([mid] + pts)
        lng, lat = ll[0]
        kx, ky = 111320 * math.cos(math.radians(lat)), 110900      # as the site turns metres back into degrees
        loc = iter([[round((x - lng) * kx, 2), round((y - lat) * ky, 2)] for x, y in ll[1:]])
        fs = []
        for k, lo, hi, r in b["f"]:
            q = [next(loc) for _ in r]
            a = sum(s[0] * t[1] - t[0] * s[1] for s, t in zip(q, q[1:] + q[:1])) / 2
            q, a = (q[::-1] if a > 0 else q), abs(a)               # the map lights walls of clockwise outlines
            fs.append({"k": k, "b": round(lo, 2), "t": round(hi, 2), "a": round(a, 1), "r": [q]})
        ms.append({"at": [round(lng, 7), round(lat, 7)], "f": fs, "id": b["id"], "name": b["name"], "tik": b["file"], "url": FILE + b["file"],
                   "year": b["year"], "zero": round(g.h(lng, lat) + b.get("lift", 0), 1), "zest": True, "place": "gis", "place_m": 2, "area": [b["area"], None],
                   "floors": b.get("storeys", 1), "below": 0, "era": b["era"], "more": b["more"]})
    json.dump({"city": "הנגב המערבי", "archive": "הוועדה המקומית לתכנון ובנייה נגב מערבי", "m": ms}, open(out, "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))
    for m in ms:
        print(m["id"], m["at"], "0.00 =", m["zero"], len(m["f"]), "parts, top", max(f["t"] for f in m["f"]))


main(*sys.argv[1:])
