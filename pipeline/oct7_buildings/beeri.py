"""Be'eri: building models from the planning committee's own sources (docs/oct7-buildings-research.md).

    python pipeline/oct7_buildings/beeri.py <ground.py> <gis.json> <out.json>

Outlines: the buildings layer of the committee's map, ITM, checked on its 2022 photo. Heights: the approved plans in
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


def houses(gis):
    for t in TYPES + ROWS:
        for i in t["gis"]:
            r = gis[i]
            e, n = (sum(p[k] for p in r) / len(r) for k in (0, 1))
            yield {"id": f"neg-beeri-{e:.0f}-{n:.0f}", "name": "מבנה, קיבוץ בארי", "file": t["file"], "year": t["year"], "era": "oct7", "storeys": len(t.get("floors", [0])),
                   "area": round(abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, r[1:] + r[:1]))) / 2),
                   "f": flat(r, t["tops"]) if "tops" in t else gable(r, t["floors"], t["eave"], t["ridge"], t["share"]),
                   "more": t.get("more") or "כמה בניינים נבנו לפי אותה תוכנית. המתאר הוא ממפת הוועדה והגבהים מהחתך שבתוכנית, ותוספות מאוחרות עשויות להיות חסרות."}


# the high side faces east: the plan's north is on its right and its section steps down towards the west
BUILDINGS = [
    {"id": "neg-beeri-tractor-shed", "name": "סככת טרקטורים, קיבוץ בארי", "file": "760113", "year": 1976, "area": 336, "era": "oct7",
     "f": shed([[151912.3, 592894.2], [151919.3, 592922.0], [151907.2, 592925.2], [151900.0, 592897.3]], 7.0, 4.9, 1.1,
               [(u, v) for u in (.03, .5, .97) for v in (.05, .72)]),
     "more": "הגג המשופע מצויר במדרגות. הסככה פתוחה מצדדיה לפי התוכנית, וייתכן שנסגרה בחלקה מאז."},
    # 9.30 x 9.875 m and +4.50 are written; its place is the roof on the 2022 photo, where the plan's site map has it. A lower part added on the west is not on the plan
    {"id": "neg-beeri-151797-592663", "name": "מבנה, קיבוץ בארי", "file": "820185", "year": 1982, "area": 92, "era": "oct7",
     "f": [("ground", 0, 4.5, [[151792.6, 592658.3], [151792.6, 592668.2], [151801.9, 592668.2], [151801.9, 592658.3]])],
     "more": "המידות והגובה כתובים בתוכנית, והמיקום הוא לפי התצלום מ-2022. תוספת נמוכה ממערב, שאינה בתוכנית, לא מוצגת."},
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
                   "year": b["year"], "zero": round(g.h(lng, lat), 1), "zest": True, "place": "gis", "place_m": 2, "area": [b["area"], None],
                   "floors": b.get("storeys", 1), "below": 0, "era": b["era"], "more": b["more"]})
    json.dump({"city": "הנגב המערבי", "archive": "הוועדה המקומית לתכנון ובנייה נגב מערבי", "m": ms}, open(out, "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))
    for m in ms:
        print(m["id"], m["at"], "0.00 =", m["zero"], len(m["f"]), "parts, top", max(f["t"] for f in m["f"]))


main(*sys.argv[1:])
