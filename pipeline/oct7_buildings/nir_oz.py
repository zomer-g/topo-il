"""Nir Oz: building models from the approved plans in the planning committee's archive (docs/nir-oz-models.md).

    python pipeline/oct7_buildings/nir_oz.py <ground.py> static/data/building-models-negev.json [<own list.json>]

Rewrites only the models whose id starts with neg-nir-oz-; every other model in the file stays as it is, byte for byte in its
own part. Places are in the new Israeli grid, heights in metres above the plan's 0.00, which is set on our ground height at the
middle of the building. Run from the repository's root; needs node, for static/js/crs.js.
"""
import importlib.util
import json
import math
import subprocess
import sys

FILE = "https://ngm.bartech-net.co.il/PermitApplicationDetails?Definement_Entity_Type=%s&Entity_Type=P&Entity_Number=%s"
OWN = "neg-nir-oz-"
mix = lambda a, b, q: [a[i] + (b[i] - a[i]) * q for i in (0, 1)]


def greenhouse(ring, spans, gutter, crest, steps=3):
    """Spans side by side from west to east. ring: north-west, north-east, south-east, south-west. Every span rises in a curve
    to a steep side on its east, the last one is a full arch, as on the plan's south front; each is drawn as steps."""
    a, b, c, d = ring
    f = [("ground", 0, gutter, ring)]
    for i in range(spans):
        for j in range(steps):
            u0, u1 = (i + j / steps) / spans, (i + (j + 1) / steps) / spans
            m = (j + .5) / steps
            up = 1 - (2 * m - 1) ** 2 if i == spans - 1 else 1 - (1 - m) ** 2
            f.append(("roof", gutter, gutter + (crest - gutter) * up, [mix(a, b, u0), mix(a, b, u1), mix(d, c, u1), mix(d, c, u0)]))
    return f


def frame(corner, turn, stretch=1):
    """Plan metres to the grid. corner: the back wall's western corner; x runs along the house, turn degrees north of east; y to the front, on the south."""
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    p = lambda x, y: [corner[0] + x * stretch * c + y * s, corner[1] + x * stretch * s - y * c]
    return lambda x0, x1, y0, y1: [p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1)]


def row1974(at):
    """Request 740058: four homes in a row, gabled; ceiling 2.70 written, eave and ridge measured off the sections."""
    bays, f = [(3.25, 10.75), (17.17, 24.67)], [("ground", 0, 2.7, at(0, 27.88, 0, 5.35))]
    f += [("ground", 0, 2.7, at(a, b, 5.35, 6.3)) for a, b in bays]
    lo, hi, mid, n = -.4, 6.7, 3.15, 8
    for i in range(n):
        y0, y1 = lo + (hi - lo) * i / n, lo + (hi - lo) * (i + 1) / n
        t = 3.6 - .8 * abs((y0 + y1) / 2 - mid) / (mid - lo)
        full = min(y1, 5.75)                                       # between the bays the roof stops 0.40 past the back wall of the porch
        f.append(("roof", 2.7, t, at(-.4, 28.28, y0, full)))
        if y1 > full:
            f += [("roof", 2.7, t, at(a - .4, b + .4, max(y0, full), y1)) for a, b in bays]
    return f


def row1969(at):
    """Request 690126: four homes in a row, flat roof; 2.98 and the porches' 2.35 are written."""
    porch, wet = [(0, 3.87), (9.91, 17.47), (23.51, 27.38)], [(3.87, 9.91), (17.47, 23.51)]
    return ([("ground", 0, 2.98, at(0, 27.38, 0, 4.6))] + [("ground", 0, 2.98, at(a, b, 4.6, 5.4)) for a, b in wet]
            + [("roof", 2.1, 2.35, at(a, b, 4.6, 6.03)) for a, b in porch])


def pair1977(at, step):
    """Requests 770157 and 770158: two halves of 14.60 x 6.20, the eastern one step metres to the south (north when negative).
    Written: the gutter beams 2.79 to 3.39, 0.65 out from the walls, and the ridge 4.11."""
    f = []
    for x, d in (0, 0), (14.62, step):
        f.append(("ground", 0, 2.79, at(x, x + 14.6, d, d + 6.2)))
        f += [("roof", 2.79, 3.39, at(x, x + 14.6, d + a, d + b)) for a, b in ((-.65, 0), (6.2, 6.85))]
        f += [("roof", 2.79, 4.11 - .72 * abs(2 * (i + .5) / 7 - 1), at(x, x + 14.6, d + 6.2 * i / 7, d + 6.2 * (i + 1) / 7)) for i in range(7)]
    return f


def children1971(at):
    """Request 710045: the roof slab's underside 2.87 is written, its top measured."""
    return [("ground", 0, 2.87, at(0, 17.8, 0, 9.3)), ("ground", 0, 2.87, at(0, 6, 9.3, 10.8)), ("ground", 0, 2.87, at(15.4, 17.8, 9.3, 10.8)),
            ("ground", 0, 2.87, at(17.8, 23, 4.4, 10.8)), ("roof", 2.87, 3.1, at(-.3, 18.1, -.3, 11.1)), ("roof", 2.87, 3.1, at(18.1, 23.3, 4.1, 11.1))]


HOUSE = "מבנה, קיבוץ ניר עוז"
PLACED = "הקירות והגבהים הם מתוכנית ההיתר, והמיקום לפי תצלום האוויר של המרכז למיפוי ישראל מ-2023. "
TILES = "בתוכנית הגג מלוחות גליים. בתצלום הוא נראה אדום, ואם הוחלף ייתכן שהשיא שלו גבוה יותר. הגג המשופע מוצג במדרגות. "
LATER = "תוספות ומבנים מאוחרים שצמודים לבית לא מוצגים."

BUILDINGS = [
    # Outline 18. Section and fronts: 0.00 = 108.48, gutter 4.90, crest 6.60, 14 spans (all written). Place: the measured map of
    # December 2021 in the same request (89.50 x 48.07 without the sloped nets), agreeing with the 2023 photo to a metre.
    {"id": OWN + "143279-580637", "name": "חממה, קיבוץ ניר עוז", "file": "20230370", "type": 71, "year": 2012, "area": 8735, "era": "oct7", "lift": .15,
     "f": greenhouse([[143235.3, 580689.0], [143325.0, 580687.3], [143324.3, 580638.8], [143234.6, 580640.4]], 14, 4.9, 6.6)
        + greenhouse([[143234.4, 580634.9], [143324.2, 580633.3], [143323.5, 580584.6], [143233.6, 580586.0]], 14, 4.9, 6.6),
     "more": "הגבהים הם מהחתך ומהחזיתות שבתוכנית, והמיקום לפי מפת המדידה שבה ולפי תצלום האוויר של המרכז למיפוי ישראל מ-2023. "
             "החזיתות מראות את החלק הדרומי; החלק הצפוני מוצג באותם גבהים, כי הוא מסומן בתוכנית כחלק מאותה חממה ונראה זהה בתצלום. "
             "הגג הקמור מוצג במדרגות. יריעות הצד המשופעות, המעברים והמבנים הקטנים שמסביב לא מוצגים."},
    # Outline 44, by the plan's own site map: the middle one of the three houses west of the road. The roof on the photo is 25.3 long, 27.38 in the plan.
    {"id": OWN + "142844-580150", "name": HOUSE, "file": "690126", "year": 1969, "area": 158, "era": "oct7", "lift": .6,
     "f": row1969(frame((142831.2, 580146.6), 33.9, .924)),
     "more": PLACED + "הגג בתצלום קצר בכ-2 מ' מהאורך שבתוכנית, והבית מוצג באורך שבתצלום. " + LATER},
    # Outline 154. The site map's houses lie 14 m west and 6 m north of its grid, all alike, and this one falls on 154.
    {"id": OWN + "142931-580002", "name": "בית ילדים, קיבוץ ניר עוז", "file": "710045", "year": 1971, "area": 248, "era": "oct7", "lift": .25,
     "f": children1971(frame((142919.07, 579999.74), 30.5)),
     "more": PLACED + "השם הוא לפי ייעוד המבנה בתוכנית מ-1971. בתצלום נראית תוספת קטנה ממערב, והיא לא מוצגת."},
    # Outlines 160 and 167: 15 of the 18 houses on the plan's site map fall within 7 m of the committee's outlines.
    {"id": OWN + "142959-579891", "name": HOUSE, "file": "740058", "year": 1974, "area": 163, "era": "oct7", "lift": .5,
     "f": row1974(frame((142946.27, 579885.78), 36.1)), "more": PLACED + TILES + LATER},
    {"id": OWN + "142910-579877", "name": HOUSE, "file": "740058", "year": 1974, "area": 163, "era": "oct7", "lift": .5,
     "f": row1974(frame((142897.12, 579871.04), 36.5)), "more": PLACED + "הגג בתצלום ארוך בכ-2 מ' מזה שבתוכנית. " + TILES + LATER},
]
# Outlines 104, 163, 168 and 39, by the 1977 site map, which fits 27 of 27 houses.
BUILDINGS += [{"id": OWN + i, "name": HOUSE, "file": t, "year": 1977, "area": 181, "era": "oct7", "lift": .2, "f": pair1977(frame(c, a), d),
               "more": PLACED + TILES + LATER} for i, t, c, a, d in (
    ("143053-580219", "770157", (143040.25, 580212.65), 33.1, -2.8), ("142980-579869", "770157", (142964.85, 579864.05), 34.7, 3),
    ("142933-579857", "770157", (142918.6, 579852.7), 32.2, 2.2), ("143016-580209", "770158", (143003.15, 580202.45), 31.5, -3.1))]



def lnglat(points):
    js = ("import('./static/js/crs.js').then(({CRS})=>{let s='';process.stdin.on('data',d=>s+=d).on('end',()=>"
          "console.log(JSON.stringify(JSON.parse(s).map(p=>CRS.itm.inv(p[0],p[1])))))})")
    return json.loads(subprocess.run(["node", "-e", js], input=json.dumps(points), capture_output=True, text=True, check=True).stdout)


def models(g):
    todo = []
    for b in BUILDINGS:
        pts = [p for f in b["f"] for p in f[3]]
        todo.append((b, [[(min(p[i] for p in pts) + max(p[i] for p in pts)) / 2 for i in (0, 1)]] + pts))
    ready = iter(lnglat([p for _, pts in todo for p in pts]))
    for b, pts in todo:
        ll = [next(ready) for _ in pts]
        lng, lat = ll[0]
        kx, ky = 111320 * math.cos(math.radians(lat)), 110900      # as the site turns metres back into degrees
        loc = iter([[round((x - lng) * kx, 2), round((y - lat) * ky, 2)] for x, y in ll[1:]])
        fs = []
        for k, lo, hi, r in b["f"]:
            q = [next(loc) for _ in r]
            a = sum(s[0] * t[1] - t[0] * s[1] for s, t in zip(q, q[1:] + q[:1])) / 2
            q, a = (q[::-1] if a > 0 else q), abs(a)               # the map lights walls of clockwise outlines
            fs.append({"k": k, "b": round(lo, 2), "t": round(hi, 2), "a": round(a, 1), "r": [q]})
        yield {"at": [round(lng, 7), round(lat, 7)], "f": fs, "id": b["id"], "name": b["name"], "tik": b["file"], "url": FILE % (b.get("type", 51), b["file"]),
               "year": b["year"], "zero": round(g.h(lng, lat) + b["lift"], 1), "zest": True, "place": "gis", "place_m": 2, "area": [b["area"], None],
               "floors": b.get("storeys", 1), "below": 0, "era": b["era"], "more": b["more"]}


def main(ground, data, own=None):
    spec = importlib.util.spec_from_file_location("ground", ground)
    g = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(g)
    with open(data, encoding="utf-8") as f:
        d = json.load(f)
    mine = list(models(g))
    d["m"] = [m for m in d["m"] if not m["id"].startswith(OWN)] + mine
    dump = lambda x, path: json.dump(x, open(path, "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))
    dump(d, data)
    if own:
        dump({**{k: v for k, v in d.items() if k != "m"}, "m": mine}, own)
    for m in mine:
        print(m["id"], m["at"], "0.00 =", m["zero"], len(m["f"]), "parts, top", max(f["t"] for f in m["f"]), "area", round(sum(f["a"] for f in m["f"] if f["k"] == "ground")))


if __name__ == "__main__":
    main(*sys.argv[1:])
