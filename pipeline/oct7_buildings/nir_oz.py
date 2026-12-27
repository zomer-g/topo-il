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


def part(ring):
    """A piece of a four-cornered ring (north-west, north-east, south-east, south-west), in metres from its western and northern sides."""
    a, b, c, d = ring
    w, n = math.dist(a, b), math.dist(a, d)
    p = lambda x, y: mix(mix(a, b, x / w), mix(d, c, x / w), y / n)
    return lambda x0, x1, y0, y1: [p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1)], w, n


def coop(ring, eave, ridge, inset=.85, low=None, past=.8, n=6):
    """Poultry houses of request 20120009; the ring is the roof on the survey. low: the western slope runs past the middle to
    the ridge, above the eastern one, which ends at low."""
    at, w, l = part(ring)
    m = w / 2 + (past if low else 0)
    f = [("ground", 0, eave - .1, at(inset, w - inset, .1, l - .1))]
    for x0, x1, t in (0, m, ridge), (w, m, low or ridge):
        q = [x0 + (x1 - x0) * i / n for i in range(n + 1)]
        f += [("roof", eave - .1, eave + (t - eave) * (i + .5) / n, at(min(q[i], q[i + 1]), max(q[i], q[i + 1]), 0, l)) for i in range(n)]
    return f


def shed(ring, tops, along, posts, base=None, n=8, thick=.3):
    """Open sheds of request 20120161: a roof in steps on posts. tops: roof heights at the even marks along x or y; base: the underside, when closed above it."""
    at, w, l = part(ring)
    size, f, k = (w if along == "x" else l), [], len(tops) - 1
    for j in range(k):
        for i in range(n):
            a, b = size * (j + i / n) / k, size * (j + (i + 1) / n) / k
            t = tops[j] + (tops[j + 1] - tops[j]) * (i + .5) / n
            f.append(("roof", base or t - thick, t, at(a, b, 0, l) if along == "x" else at(0, w, a, b)))
    for x, y, h in posts:
        f.append(("ground", 0, h, at(x - .1, x + .1, y - .1, y + .1)))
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
    """Requests 770157, 770158 and 770160: two halves of 14.60 x 6.20, the eastern one step metres to the south (north when negative).
    Written: the gutter beams 2.79 to 3.39, 0.65 out from the walls, and the ridge 4.11."""
    f = []
    for x, d in (0, 0), (14.62, step):
        f.append(("ground", 0, 2.79, at(x, x + 14.6, d, d + 6.2)))
        f += [("roof", 2.79, 3.39, at(x, x + 14.6, d + a, d + b)) for a, b in ((-.65, 0), (6.2, 6.85))]
        f += [("roof", 2.79, 4.11 - .72 * abs(2 * (i + .5) / 7 - 1), at(x, x + 14.6, d + 6.2 * i / 7, d + 6.2 * (i + 1) / 7)) for i in range(7)]
    return f


def row2014(at):
    """Request 20140401: the house of 1979 (790176) as surveyed in May 2014, with the wings, safe rooms and porches of 940187, 20090226 and this
    request. All levels are written on its roof plan. x and y are measured on the drawing, from its north-western corner."""
    def slope(x0, x1, y0, y1, a, b, base=2.7, along="y", n=5):     # a roof from height a to height b, in steps
        q = lambda i: (at(x0, x1, y0 + (y1 - y0) * i / n, y0 + (y1 - y0) * (i + 1) / n) if along == "y"
                       else at(x0 + (x1 - x0) * i / n, x0 + (x1 - x0) * (i + 1) / n, y0, y1))
        r = [q(i) for i in range(n)]
        return [("roof", base, a + (b - a) * (i + .5) / n, [*p]) for i, p in enumerate(r)]
    f = []
    for x0, x1, y0, y1 in ((8.99, 23.56, 13.68, 19.86), (23.56, 38.18, 10.58, 16.79), (38.18, 42.28, 9.1, 18.26)):       # the three gables
        lo, m = (3.2, (y0 + y1) / 2) if x0 > 38 else (3.25, (y0 + y1) / 2)
        o = 0 if x0 > 38 else .5
        f += [("ground", 0, 2.7, at(x0, x1, y0, y1))] + slope(x0, x1, y0 - o, m, lo, 4.1) + slope(x0, x1, m, y1 + o, 4.1, lo)
    f += [("ground", 0, 2.7, at(3.53, 7.2, 14.25, 20.23)), ("ground", 0, 2.7, at(7.2, 8.99, 14.25, 18.2))] + slope(3.53, 7.2, 14.25, 20.23, 2.9, 4.1, along="x")
    for x0, x1, y0, y1, u, w, z in ((15.36, 21.34, 8.17, 11.8, 17.1, 21.34, 13.68), (25.75, 31.75, 5.1, 8.9, 25.75, 29.95, 10.58)):   # the two wings behind
        f += [("ground", 0, 2.7, at(x0, x1, y0, y1)), ("ground", 0, 2.7, at(u, w, y1, z))] + slope(x0, x1, y0, y1, 2.9, 4.1)
    for x0, x1, y0, y1, link in ((0, 3.47, 11.86, 16.79, None), (15.36, 18.72, 3.19, 7.14, (15.36, 17, 7.14, 8.17)),
                                 (28.73, 32.09, .09, 4.07, (28.73, 30.4, 4.07, 5.1)), (43.3, 46.66, 15.65, 19.6, (42.28, 43.3, 15.79, 17.07))):       # safe rooms
        f += [("ground", 0, 3, at(x0, x1, y0, y1))] + [("roof", 3, 3.4, at(*r)) for r in (
            (x0, x1, y0, y0 + .2), (x0, x1, y1 - .2, y1), (x0, x0 + .2, y0 + .2, y1 - .2), (x1 - .2, x1, y0 + .2, y1 - .2))]
        f += [("ground", 0, 2.5, at(*link))] if link else []
    k = [at(x, x, y, y)[0] for x, y in ((38.46, 19.15), (42.45, 20.28), (41.25, 24.32), (37.21, 23.19))]                 # the turned room and its passage
    f += [("ground", 0, 3.2, k), ("ground", 0, 2.4, at(38.32, 39.89, 18.26, 19.4))]
    for x0, x1, y0, y1, a, b in ((9.13, 14.54, 10.18, 13.68, 2.4, 2.6), (8.99, 14, 19.86, 23.33, 2.6, 2.4), (15.99, 21, 19.86, 23.33, 2.6, 2.4),
                                 (23.56, 38.18, 16.79, 19.86, 2.6, 2.4)):                                             # porches, open below
        f += slope(x0, x1, y0, y1, a, b, base=2.25, n=2)
    return f


def children1971(at):
    """Request 710045: the roof slab's underside 2.87 is written, its top measured."""
    return [("ground", 0, 2.87, at(0, 17.8, 0, 9.3)), ("ground", 0, 2.87, at(0, 6, 9.3, 10.8)), ("ground", 0, 2.87, at(15.4, 17.8, 9.3, 10.8)),
            ("ground", 0, 2.87, at(17.8, 23, 4.4, 10.8)), ("roof", 2.87, 3.1, at(-.3, 18.1, -.3, 11.1)), ("roof", 2.87, 3.1, at(18.1, 23.3, 4.1, 11.1))]


def children1977(at):
    """Request 770163: 26.00 x 12.00, gutter beams 2.80 to 3.30, 0.50 out from the walls (written). The ridge has a mark without a number:
    4.43 and 4.44 by two measurements on the drawing."""
    return ([("ground", 0, 2.8, at(0, 26, 0, 12))] + [("roof", 2.8, 3.3, at(0, 26, a, b)) for a, b in ((-.5, 0), (12, 12.5))]
            + [("roof", 2.8, 4.44 - 1.14 * abs(2 * (i + .5) / 9 - 1), at(0, 26, 12 * i / 9, 12 * (i + 1) / 9)) for i in range(9)])


def clinic1980(at):
    """Request 800111: 18.34 x 4.80 with a wing of 5.34 x 6.47 to the south, ceiling 2.75 (written). The hipped roof's ridge has no
    number: 3.7 on the front and 3.9 on the section, 3.80 here; the eaves stand 0.50 out."""
    f, n = [("ground", 0, 2.75, at(0, 18.34, 0, 4.8)), ("ground", 0, 2.75, at(5.55, 10.89, 4.8, 11.27))], 6
    for i in range(n):
        t, lo, hi = (i + .5) / n, 2.75 + 1.05 * i / n, 2.75 + 1.05 * (i + 1) / n
        f += [("roof", lo, hi, at(-.5 + 2.9 * t, 18.84 - 2.9 * t, -.5 + 2.9 * t, 5.3 - 2.9 * t)),
              ("roof", lo, hi, at(5.05 + 3.17 * t, 11.39 - 3.17 * t, 5.3 - 2.9 * t, 11.77 - 3.17 * t))]
    return f


def safe2014(at):
    """Request 20140310: the clinic's safe room and the passage to it, behind the house near its western corner; roof 2.92, parapet 3.17 (written)."""
    a, b, c, d = .52, 5.92, -4.62, -.52
    return ([("ground", 0, 2.92, at(a, b, c, d)), ("ground", 0, 2.92, at(4.22, b, d, 0))]
            + [("roof", 2.92, 3.17, at(*r)) for r in ((a, b, c, c + .2), (a, b, d - .2, d), (a, a + .2, c + .2, d - .2), (b - .2, b, c + .2, d - .2))])


def youth2014(at):
    """Request 20140193: a single-storey house measured in 2013 (floor 108.84, roof 112.06 on the survey) and two safe rooms of 4.01 x 4.11, roof 2.82."""
    return ([("ground", 0, 3.22, at(0, 21.86, 0, 5.45)), ("ground", 0, 3.22, at(3.7, 18.3, 5.45, 6.8))]
            + [("ground", 0, 2.82, at(a, a + 4.01, 5.45, 9.56)) for a in (-.3, 18.15)])


def hall1980(at):
    """Request 800112: a hall of 52.30 x 31.00, only its outer shape. Written: 5.50 under the trusses, the raised middle about 5.00 wide with
    roof edges 0.80 and 1.00 out. Measured on the section: eaves 6.95, the roof at the raised part 7.60, its own roof 8.33 rising to 8.60."""
    f, n = [("ground", 0, 6.9, at(.45, 52.75, .4, 30.6))], 3
    for y0, y1 in ((0, 13.5), (31, 18.45)):
        f += [("roof", 6.9, 6.95 + .65 * (i + .5) / n, at(0, 53.2, *sorted((y0 + (y1 - y0) * i / n, y0 + (y1 - y0) * (i + 1) / n)))) for i in range(n)]
    return f + [("roof", 6.9, 8.25, at(0, 53.2, 13.5, 18.45)), ("roof", 8.25, 8.53, at(0, 53.2, 12.5, 15.9)), ("roof", 8.25, 8.4, at(0, 53.2, 15.9, 19.25))]


def row1982(at):
    """Request 820163: four rooms in a row, 14.70 x 7.40, tiled gable. Written: ceiling 2.70, slope 35%, the front eave 1.50 out. The ridge
    has no number: 4.24 and 4.26 by two measurements; the back eave is 0.40 out on the drawing."""
    f, ys = [("ground", 0, 2.7, at(0, 14.7, 0, 7.4))], [-.4] + [7.4 * i / 9 for i in range(10)] + [8.15, 8.9]
    for y0, y1 in zip(ys, ys[1:]):
        t = 4.25 - .35 * abs((y0 + y1) / 2 - 3.7)
        f.append(("roof", 2.7 if 0 <= y0 < 7.3 else t - .2, t, at(-.1, 14.8, y0, y1)))
    return f


def poultry1984(at):
    """Request 840118: 102.00 x 12.00, across the frame's y, with a machine room of 6.00 x 4.00 on the west. Written: a base of 0.40 and walls of
    2.40 (2.00 in the room); the ridge is measured, about 0.6 above the eaves."""
    f, n = [("ground", 0, 2.8, at(0, 12, 0, 102)), ("ground", 0, 2.4, at(-4, 0, 47.2, 53.2))], 7
    f += [("roof", 2.8, 2.8 + .6 * (1 - abs(2 * (i + .5) / n - 1)), at(-.4 + 12.8 * i / n, -.4 + 12.8 * (i + 1) / n, 0, 102)) for i in range(n)]
    return f + [("roof", 2.4, t, at(x, x + 1.8, 47.2, 53.2)) for x, t in ((-4, 2.5), (-2.2, 2.7))]


def dining1984(at):
    """Request 840121: the dining hall and its additions, read off the drawing's grid (44 pixels a metre, x to the south, y to the west; 815, 1310 is
    the old hall's south-west column). Written: 2.90, 3.15, 4.90, 5.60, 5.90 and the towers' 6.20. The old hall's roof, 4.85, is measured."""
    q = lambda *pts: [at(*[(1310 - y) / 44] * 2, *[(x - 815) / 44] * 2)[0] for x, y in pts]
    arc = lambda c, r, a, b, n=14: [(c[0] + r * math.cos(math.radians(a + (b - a) * i / n)), c[1] + r * math.sin(math.radians(a + (b - a) * i / n))) for i in range(n + 1)]
    west, south = (628, 1382), (1340, 665)                          # the middles of the two round parts
    edge = lambda c, r, k: (lambda m: math.degrees(math.atan2(m + k, m)))((-k + math.sqrt(2 * r * r - k * k)) / 2)    # where a circle meets a 45 degree wall
    e1, e2 = [edge(west, r, -259) for r in (407, 445)], [edge(south, r, 130) for r in (424.6, 468.6)]
    lobby = lambda r, e, y: [(815, 100), (1275, 100), (1275, y), (1340, y)] + arc(south, r, -90, e) + [(1205, 660), (815, 660)]
    f = [("ground", 0, 4.85, q((215, 1310), (815, 1310), (815, 650), (215, 650))),
         ("ground", 0, 5.6, q((815, 1310), (221, 1310), *arc(west, 407, 180, e1[0]))),
         ("ground", 0, 5.9, q((815, 1310), (815, 660), (1205, 660), (1570, 1025), (1477, 1128), (1145, 1455), (1050, 1545))),
         ("ground", 0, 6.2, q((1570, 1025), (1661, 1107), (1560, 1215), (1477, 1128))),
         ("ground", 0, 6.2, q((1145, 1455), (1227, 1540), (1130, 1635), (1050, 1545))),
         ("roof", 2.9, 5.9, q((1477, 1128), (1560, 1215), (1227, 1540), (1145, 1455))),
         ("ground", 0, 2.9, q(*lobby(424.6, e2[0], 240))),
         ("roof", 2.9, 3.15, q(*lobby(468.6, e2[1], 196))),
         ("roof", 2.9, 3.15, q((940, 45), (1275, 45), (1275, 100), (940, 100))),
         ("roof", 3.15, 4.9, q((815, 100), (1275, 100), (1275, 109), (815, 109))),
         ("roof", 4.85, 5.9, q((215, 1310), (224, 1310), (224, 650), (215, 650)))]
    f.append(("roof", 2.9, 4.9, q(*arc(west, 445, 180, e1[1]), *arc(west, 407, 180, e1[0])[::-1])))
    f.append(("roof", 5.6, 5.9, q(*arc(west, 407, 180, e1[0]), *arc(west, 398, 180, e1[0])[::-1])))
    f.append(("roof", 3.15, 4.9, q(*arc(south, 468.6, -90, e2[1]), *arc(south, 459.8, -90, e2[1])[::-1])))
    return f


HOUSE = "מבנה, קיבוץ ניר עוז"
PLACED = "הקירות והגבהים הם מתוכנית ההיתר, והמיקום לפי תצלום האוויר של המרכז למיפוי ישראל מ-2023. "
TILES = "בתוכנית הגג מלוחות גליים. בתצלום הוא נראה אדום, ואם הוחלף ייתכן שהשיא שלו גבוה יותר. הגג המשופע מוצג במדרגות. "
PERMIT_ONLY = "בית חדש לפי היתר מ-2025, שניתן אחרי 7 באוקטובר 2023. לא ידוע אם הבנייה הושלמה: אין צילום אוויר חד מאוחר מההיתר. "
LATER = "תוספות ומבנים מאוחרים שצמודים לבית לא מוצגים."

BARE = " בתצלום מ-2023 נראה השלד של החממה בלי הכיסוי שלו."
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
# Outlines 104, 163, 168, 39, 121 and 37, by the 1977 site map, which fits 27 of 27 houses.
BUILDINGS += [{"id": OWN + i, "name": HOUSE, "file": t, "year": 1977, "area": 181, "era": "oct7", "lift": .2, "f": pair1977(frame(c, a), d),
               "more": PLACED + TILES + LATER} for i, t, c, a, d in (
    ("143053-580219", "770157", (143040.25, 580212.65), 33.1, -2.8), ("142980-579869", "770157", (142964.85, 579864.05), 34.7, 3),
    ("142933-579857", "770157", (142918.6, 579852.7), 32.2, 2.2), ("143016-580209", "770158", (143003.15, 580202.45), 31.5, -3.1),
    ("142968-580227", "770160", (142955.05, 580221.15), 31, -3.1), ("142929-580204", "770160", (142914.3, 580200.05), 29.5, 2.5))]
# Outlines 43, 42, 45, 46 and 57: the same house, by the site maps of 1980 and 1981 (22 of 23 and 16 of 17 houses fit). The map of 1979
# draws the last one about 30 metres off; the map of 1981 shows it built here. Its twin (142783/580060) is gone, outline 55 stands there.
BUILDINGS += [{"id": OWN + i, "name": HOUSE, "file": t, "year": y, "area": 181, "era": "oct7", "lift": .2, "f": pair1977(frame(c, a), d),
               "more": PLACED + TILES + LATER} for i, t, y, c, a, d in (
    ("142840-580210", "810173", 1981, (142829.00, 580200.45), 46.9, -2.8),
    ("142819-580176", "810173", 1981, (142808.15, 580166.17), 46.2, -3.1),
    ("142808-580138", "810173", 1981, (142796.52, 580128.55), 48.2, -2.8),
    ("142857-580185", "800110", 1980, (142844.10, 580178.98), 31, -3.1),
    ("142803-580095", "790176", 1979, (142792.02, 580085.01), 48.5, -2.8))]
# Outline 103 (a rough square on the committee's map), by the site map of 1980 (22 of 24 houses fit) and the roof on the 2023 photo.
CLINIC = frame((143052.6, 580189.54), 28)
BUILDINGS += [{"id": OWN + "143064-580190", "name": "מרפאה, קיבוץ ניר עוז", "file": "800111", "year": 1980, "area": 123, "era": "oct7", "lift": .1,
               "f": clinic1980(CLINIC),
               "more": PLACED + "השם הוא לפי ייעוד המבנה בתוכנית מ-1980. גובה השיא לא כתוב בתוכנית ונמדד בשרטוט. הגג המשופע מוצג במדרגות. " + LATER}]
# Outline 148, by the survey of December 2013 on the plan's sheet (new Israeli grid); the roof on the 2023 photo lies there, with later wings round it.
BUILDINGS += [{"id": OWN + "142972-579985", "name": "מבנה נוער, קיבוץ ניר עוז", "file": "20140193", "year": 2014, "area": 172, "era": "oct7", "lift": .2,
               "f": youth2014(frame((142960.4, 579981.1), 36.9)),
               "more": "הקירות, הגבהים והמיקום הם מתוכנית ההיתר וממפת המדידה שבה. המבנה עצמו ישן יותר, והתוכנית מוסיפה לו שני ממ״דים. גובה הגג הוא לפי המדידה שבתוכנית, והוא מוצג שטוח. "
                       "האגפים שנוספו אחר כך לא מוצגים."}]
# The southern half of the double hall in outline 116 (Guy, 26 December 2026: the outer shell only). The office wing of the same plan is not
# modelled: its eastern part is gone on the 2023 photo. The northern half is later and has no plan yet.
BUILDINGS += [{"id": OWN + "143087-580510", "name": "אולם מפעל, קיבוץ ניר עוז", "file": "800112", "year": 1980, "area": 1576, "era": "oct7", "lift": .1,
               "f": hall1980(frame((143060.2, 580525.6), -.6)),
               "more": PLACED + "מוצגת רק המעטפת החיצונית. גובהי הגג לא כתובים בתוכנית ונמדדו בשרטוט. הגג המשופע מוצג במדרגות. "
                       "אגף המשרדים שבתוכנית השתנה מאז ולא מוצג, וגם לא האולם הצמוד מצפון, שנבנה אחר כך."}]
# Outlines 174, 177, 175 and 176, west to east, by the site map of 1982 (20 of 25 houses fit); the roofs are seen whole on the 2023 photo.
BUILDINGS += [{"id": OWN + i, "name": HOUSE, "file": "820163", "year": 1982, "area": 109, "era": "oct7", "lift": .15, "f": row1982(frame(c, 33.3)),
               "more": PLACED + "שיפוע הגג כתוב בתוכנית, וגובה השיא נמדד בשרטוט. הגג המשופע מוצג במדרגות. " + LATER} for i, c in (
    ("142972-579787", (142963.90, 579786.67)),
    ("142992-579793", (142983.49, 579792.90)),
    ("143011-579799", (143002.98, 579798.58)),
    ("143030-579806", (143021.93, 579805.38)))]
# Outline 1 by the site map of 1984; the roof on the photo is 12.8 wide and 102.5 long.
BUILDINGS += [{"id": OWN + "143451-580434", "name": "לול, קיבוץ ניר עוז", "file": "840118", "year": 1984, "area": 1248, "era": "oct7", "lift": .15,
               "f": poultry1984(frame((143448.45, 580485.17), -2.75)),
               "more": PLACED + "גובה השיא לא כתוב בתוכנית ונמדד בשרטוט. הגג המשופע מוצג במדרגות. המיכל, הלוחות על הגג והקצה הצפוני, שהורחב, לא מוצגים."}]
# Outline 24, marked on the site map of 1984 (12 of 15 buildings fit), at the west end of the open hall.
BUILDINGS += [{"id": OWN + "143298-580303", "name": "מרכז השקיה, קיבוץ ניר עוז", "file": "840120", "year": 1984, "area": 160, "era": "oct7", "lift": .1,
               "f": [("ground", 0, 3.18, frame((143292.95, 580311.45), -.5)(0, 10, 0, 16))],
               "more": PLACED + "השם הוא לפי ייעוד המבנה בתוכנית. גובה קצה הגג לא כתוב בתוכנית ונמדד בשרטוט. הסככה הצמודה ממזרח לא מוצגת."}]
# Outline 89, red on the site map of 1984; the roofs are seen whole on the 2023 photo.
BUILDINGS += [{"id": OWN + "143106-580058", "name": "חדר האוכל, קיבוץ ניר עוז", "file": "840121", "year": 1984, "area": 880, "era": "oct7", "lift": .1,
               "f": dining1984(frame((143098.7, 580061.7), .8)),
               "more": PLACED + "מוצגים האולם הישן וההרחבות שבתוכנית. המטבח והאגפים ממזרח ומצפון לא מוצגים, כי הגובה שלהם לא מופיע בתוכנית. "
                       "גובה הגג של האולם הישן נמדד בשרטוט."}]
# Outline 150, red on the 1977 site map; the roof on the photo is 26.0 x 13.3.
BUILDINGS += [{"id": OWN + "142855-579971", "name": "בית ילדים, קיבוץ ניר עוז", "file": "770163", "year": 1977, "area": 312, "era": "oct7", "lift": .15,
               "f": children1977(frame((142840.4, 579969.9), 30.2)),
               "more": PLACED + "השם הוא לפי ייעוד המבנה בתוכנית מ-1977. גובה השיא לא כתוב בתוכנית ונמדד בשרטוט. " + TILES + LATER}]


# Request 20120161: three open sheds, at the roof lines of its survey (new Israeli grid), 1.2 m to the west, where the photos have them. Outlines 27, 26 and 16.
SHED = [([143303.5, 580313.3], [143356.9, 580313.5], [143357.0, 580292.6], [143303.6, 580292.4]),
        ([143303.3, 580341.8], [143322.5, 580341.8], [143322.5, 580329.3], [143303.3, 580329.3]),
        ([143244.2, 580363.3], [143261.7, 580363.4], [143261.8, 580352.2], [143244.3, 580352.1])]
BUILDINGS += [{"id": OWN + i, "name": "סככה, קיבוץ ניר עוז", "file": "20120161", "year": 2012, "area": a, "era": "oct7", "lift": .1, "f": f,
               "more": "הגג, הגבהים והמיקום הם מתוכנית ההיתר וממפת המדידה שבה. הסככה פתוחה" + m + ". הגג המשופע מוצג במדרגות."} for i, a, f, m in (
    ("143330-580303", 1116, shed(SHED[0], (6.8, 9.1, 6.8), "y", [(x, y, 8.8 if y == 10.45 else 6.9) for x in (.3, 13.5, 26.7, 39.9, 53.1) for y in (1.95, 10.45, 18.95)]), ""),
    ("143313-580336", 240, shed(SHED[1], (5.15, 7.15, 5.15), "x", [(x, y, 4) for x in (.6, 9.6, 18.6) for y in (.25, 6.25, 12.25)], base=4)
     + [("ground", 0, 5.15, part(SHED[1])[0](-.45, 0, 0, 12.5))], ", עם קיר ממערב"),
    ("143253-580358", 197, shed(SHED[2], (4.95, 5.8), "y", [(x, y, h) for x in (.3, 17.2) for y, h in ((.3, 4.65), (10.95, 5.45))] + [(8.75, .3, 4.65)]), ""))]
# Request 20120009: ten poultry houses and a store, at the red lines of its survey (roofs, for house 1 the walls). All are on the 2023 photo.
COOP = {
    2: ([143359.7, 580357.2], [143396.3, 580349.8], [143393.5, 580335.8], [143356.9, 580343.5]),
    3: ([143420.4, 580109.9], [143430.2, 580105.4], [143403.4, 580030.2], [143391.5, 580034.8]),
    4: ([143361.1, 580104.6], [143372.1, 580098.3], [143331.8, 580025], [143320.8, 580031]),
    5: ([143344.1, 579958.6], [143355.2, 579952.4], [143327.7, 579903.1], [143316.7, 579909.3]),
    6: ([143316.6, 579959.1], [143327.6, 579953.1], [143300.4, 579903.6], [143289.4, 579909.8]),
    7: ([143282.2, 579873.7], [143293.4, 579867.6], [143273.8, 579832.2], [143262.6, 579838.2]),
    8: ([143310.2, 579872.8], [143321.2, 579866.7], [143281.8, 579796.4], [143270.8, 579802.5]),
    9: ([143329.6, 579858.4], [143340.7, 579852.2], [143300.1, 579778.2], [143289, 579784.3]),
    10: ([143325.9, 580091.6], [143337.6, 580085.1], [143286.9, 579993.4], [143275.2, 579999.7]),
}


def coop1():
    """House 1: walls 14.00 apart, the roof 1.45 past them; the last 15 m in the north are closed to the roof's edge; ridge 3.96, edge 2.32."""
    at, w, l = part(([143402.6, 580527.8], [143416.6, 580527.1], [143410.3, 580377], [143396.3, 580377.7]))
    f = [("ground", 0, 2.22, at(0, w, 0, l)), ("ground", 0, 2.22, at(-1.45, w + 1.45, 0, 15)), ("ground", 0, 2.1, at(w, w + 2.9, l - 6, l - 3))]
    q = [-1.45 + 8.45 * i / 6 for i in range(7)]
    f += [("roof", 2.22, 2.32 + 1.64 * (i + .5) / 6, at(q[i], q[i + 1], 0, l)) for i in range(6)]
    return f + [("roof", 2.22, 2.32 + 1.64 * (i + .5) / 6, at(w - q[i + 1], w - q[i], 0, l)) for i in range(6)]


def house3():
    at, w, l = part(COOP[3])                                       # the eastern half goes on 4 m to the north
    return (coop(COOP[3], 2.5, 4) + [("ground", 0, 2.4, at(w / 2, w - .85, -4, 0))]
            + [("roof", 2.4, 2.5 + 1.5 * (i + .5) / 6, at(w - w / 2 * (i + 1) / 6, w - w / 2 * i / 6, -4, 0)) for i in range(6)])


def store2012():
    at, w, l = part(([143428.5, 580342.4], [143433.9, 580338.7], [143430.4, 580333.5], [143425, 580337.2]))   # moved 1.8 m, to the roof on the photos
    return ([("ground", 0, 2.7, at(0, w, 0, l))] + [("roof", 2.7, 2.8 + .8 * (i + .5) / 4, at(w * i / 4, w * (i + 1) / 4, 0, l)) for i in range(4)]
            + [("roof", 2.35 + .15 * i, 2.57 + .15 * i, at(-2.5 + 1.25 * i, -1.25 + 1.25 * i, -1, l + 1)) for i in (0, 1)])


SURVEYED = "הקירות, הגבהים והמיקום הם מתוכנית ההיתר וממפת המדידה שבה. "
STEPS = "הגג המשופע מוצג במדרגות."
at4 = part(COOP[4])[0]
BUILDINGS += [{"id": OWN + i, "name": n + ", קיבוץ ניר עוז", "file": "20120009", "year": 2012, "area": a, "era": "oct7", "lift": .1, "f": f, "more": SURVEYED + m + STEPS}
              for i, n, a, f, m in (
    ("143406-580452", "לול", 2153, coop1(), ""),
    ("143377-580347", "לול", 504, coop(COOP[2], 2.4, 3.9, .1), ""),
    ("143411-580070", "לול", 906, house3(), ""),
    ("143346-580065", "לול", 940, coop(COOP[4], 2.1, 4, low=3.5) + [("ground", 0, 3.2, at4(3.9, 7.9, -4, 0))], ""),
    ("143336-579931", "לול", 616, coop(COOP[5], 2.5, 4.25, low=3.6), ""),
    ("143309-579931", "לול", 616, coop(COOP[6], 2.5, 4.25, low=3.6), ""),
    ("143278-579853", "לול", 440, coop(COOP[7], 2.5, 4.25, low=3.6), ""),
    ("143296-579835", "לול", 862, coop(COOP[8], 2.35, 3.7), ""),
    ("143315-579818", "לול", 906, coop(COOP[9], 2.5, 4.25, low=3.6), ""),
    ("143306-580043", "לול", 1344, coop(COOP[10], 2.6, 3.7), "אורך הלול הוא לפי מפת המדידה והתצלום מ-2023, 105 מ', ובשרטוט שלו כתוב 60 מ'. "),
    ("143429-580338", "מחסן", 60, store2012(), ""))]
# Request 20120243: greenhouses 1, 3, 4, 5 and 6, each two blocks with a passage between them. 1, 3 and 6 are placed by the 2023 photo, 4 and 5 by the
# survey, moved as the others were. Greenhouse 2 is 20230370's, 7 to 9 were not built, and 10 stands there in another shape.
GLASS = {
    "143271-580487": [([143227.1, 580538.3], [143316, 580537.4], [143315.7, 580489.4], [143226.4, 580490.2]),
                      ([143226.4, 580483.9], [143315.7, 580483.3], [143315.5, 580435], [143225.7, 580435.5])],
    "143282-580764": [([143237.8, 580815.1], [143327.5, 580814.8], [143327, 580766.2], [143237, 580766.7]),
                      ([143236.9, 580761.3], [143327, 580761], [143326.2, 580712.9], [143235.9, 580713.2])],
    "143411-580638": [([143366.4, 580691.7], [143456.5, 580691.3], [143455.6, 580641.5], [143365.6, 580641.6]),
                      ([143365.5, 580635.8], [143455.6, 580635.5], [143454.7, 580584.1], [143364.5, 580584.4])],
}
for i, dx, dy in ("143284-580886", 1.9, 121.55), ("143287-581007", 4.9, 242.5):
    GLASS[i] = [[[x + dx, y + dy] for x, y in r] for r in GLASS["143282-580764"]]
BUILDINGS += [{"id": OWN + i, "name": "חממה, קיבוץ ניר עוז", "file": "20120243", "year": 2012, "area": a, "era": "oct7", "lift": .15,
               "f": greenhouse(GLASS[i][0], 14, 4, 5.45) + greenhouse(GLASS[i][1], 14, 4, 5.45),
               "more": PLACED + "הגג המקומר מוצג במדרגות." + m} for i, a, m in (
    ("143271-580487", 9922, BARE), ("143282-580764", 9922, ""), ("143284-580886", 9922, BARE), ("143287-581007", 9922, BARE), ("143411-580638", 10501, BARE))]

def slope(at, x0, x1, y0, y1, a, b, along="y", base=0, n=6, wall=True):
    """A closed box under a roof in steps, from height a (north or west) to b; wall=False leaves only the roof, .3 thick."""
    f = [("ground", base, min(a, b) - .3, at(x0, x1, y0, y1))] if wall else []
    for i in range(n):
        u, v, t = i / n, (i + 1) / n, a + (b - a) * (i + .5) / n
        r = at(x0, x1, y0 + (y1 - y0) * u, y0 + (y1 - y0) * v) if along == "y" else at(x0 + (x1 - x0) * u, x0 + (x1 - x0) * v, y0, y1)
        f.append(("roof", min(a, b) - .3 if wall else t - .3, t, r))
    return f


def grid(x, n, e=(1, 0)):
    """at() in the survey's own directions: metres east and south of a corner."""
    return lambda x0, x1, y0, y1: [[x + p * e[0] - q * -e[1], n + p * e[1] - q * e[0]] for p, q in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]


def posts(at, xs, ys, h):
    return [("ground", 0, h, at(x - .15, x + .15, y - .15, y + .15)) for x in xs for y in ys]


def coop2011(k):
    """Poultry houses of request 20110260, numbered from the west: walls 14.00 apart, the last 20 m in the south closed to the roof's edge."""
    at = grid(143432.2 + 28 * k + (0, .2, 0, 0, 0, 0, .1, 0)[k], 579808.7 - .14 * k)
    f = [("ground", 0, 2.26, at(0, 14, 0, 152)), ("ground", 0, 2.16, at(-1.3, 15.3, 132, 152))]
    f += [("ground", 0, 2, at(14, 17, 10.5, 14.7) if k in (0, 2, 4, 6) else at(-3, 0, 10.5, 14.7))]
    for i in range(6):
        t = 2.26 + 1.7 * (i + .5) / 6
        f += [("roof", 2.16, t, at(-1.45 + 8.45 * i / 6, -1.45 + 8.45 * (i + 1) / 6, 0, 152)), ("roof", 2.16, t, at(15.45 - 8.45 * (i + 1) / 6, 15.45 - 8.45 * i / 6, 0, 152))]
    return f


def dairy2014(corner):
    """Milking cows' sheds of request 20140572: open sides, four rows of posts, a gap in the ridge."""
    e = (.9219, -.3874)
    at = grid(*corner, e)
    f = slope(at, 0, 30.85, 0, 114.9, 5.4, 10.1, "x", n=8, wall=False) + slope(at, 31.15, 61, 0, 114.9, 10.1, 5.55, "x", n=8, wall=False)
    y = [.4 + 114.1 * i / 11 for i in range(12)]
    return f + posts(at, (3.2, 58), y, 5.6) + posts(at, (28.1, 33.2), y, 9.3)


def stores2014():
    """The finished goods stores of request 20140711: the west hall with a raised ridge, the east hall with an open loading strip in its north, and the two southern additions."""
    at = grid(142949.4, 580562, (.9998, .0193))
    f = slope(at, 0, 46, 0, 33.2, 6.7, 10, n=8) + slope(at, 0, 46, 36.8, 63, 10, 7.3, n=8)
    f += [("ground", 0, 10, at(0, 46, 33.2, 36.8)), ("roof", 10, 11.3, at(0, 46, 33.2, 36.8))]
    f += slope(at, 46, 96, 0, 7, 6.7, 7.4, n=2, wall=False) + posts(at, (46.3, 58.5, 71, 83.5), (.3,), 6.4) + [("ground", 0, 6.4, at(86.8, 96, 0, 7))]
    f += slope(at, 46, 96, 7, 35, 7.4, 10.2, n=7) + slope(at, 46, 96, 35, 63, 10.2, 7.3, n=7)
    return f + slope(at, 0, 83.5, 63, 83, 7.3, 6.4, n=3)


def factory2012():
    """Building 19 of request 20120421: axes H to A from west to east, 1 to 8 from north to south."""
    at = grid(143128.4, 580736.4)
    f = slope(at, 0, 15, 0, 35.2, 9.9, 11.47, "x") + slope(at, 15, 35.2, 0, 35.2, 13.6, 9.9, "x", n=8)
    f += slope(at, 35.2, 42.4, 30, 35.2, 9.6, 8.3, "x", n=3, wall=False) + posts(at, (42,), (30.3, 34.9), 8.1)
    f += slope(at, 35.2, 42.4, 0, 16.1, 6.1, 5.4, "x", n=3, wall=False) + posts(at, (42,), (.3, 5, 10, 15.8), 5.2)
    return f + slope(at, -5.2, 0, 9.95, 25.85, 5.4, 5.94, "x", n=3, wall=False) + posts(at, (-4.7,), (10.3, 15, 20, 25.5), 5.1)


def lime2013():
    """The tall works of request 20130406: metres east of its western block and south of axis 4."""
    at = grid(142953.3, 580739.05)
    f = slope(at, 31, 45.5, 0, 11.5, 18.16, 17.35, n=3) + slope(at, 20, 31, 0, 11.3, 26.4, 25.48, n=3)
    f += slope(at, 8.2, 20, -5.6, 0, 26, 26.33, n=2) + slope(at, 14.5, 20, 0, 5.7, 18.16, 17.78, n=2) + slope(at, 8.2, 14.5, 0, 5.7, 9.1, 8.7, n=2)
    return f + slope(at, 5.9, 20, -11.3, -5.6, 14.75, 15.15, n=2) + slope(at, 0, 5.9, -12, -5.2, 9.6, 10, n=2)


def rooms2013(corner, high):
    """Buildings 1 of request 20130495: 12.48 x 4.30, a roof .2 past the walls, sloping 5% away from the yard."""
    at = grid(*corner)
    a, b = (3.15, 2.74) if high == "n" else (2.74, 3.15)
    return [("ground", 0, 2.6, at(0, 12.48, 0, 4.3))] + slope(at, -.2, 12.68, -.2, 4.5, a, b, n=3, base=2.6)[1:]


ROOMS = "קירוי שחיבר אחר כך בין המבנים לא מוצג. "
PHOTO23 = "הקירות והגבהים הם מתוכנית ההיתר, והמיקום ממפת המדידה שבה ומתצלום האוויר של המרכז למיפוי ישראל מ-2023. "
new = lambda i, n, t, y, a, f, m: {"id": OWN + i, "name": n + ", קיבוץ ניר עוז", "file": t, "year": y, "area": a, "era": "oct7", "lift": .1, "f": f, "more": PHOTO23 + m + "הגג המשופע מוצג במדרגות."}
# Request 20110260: eight poultry houses south-east of the kibbutz; none has an outline in the committee's layer.
BUILDINGS += [new(i, "לול", "20110260", 2011, 2150, coop2011(k), "") for k, i in enumerate(("143440-579733", "143467-579733", "143496-579732", "143522-579732", "143552-579732", "143578-579732", "143608-579732", "143636-579732"))]
# Request 20140572: two sheds of the dairy, 1.5 km north-east of the kibbutz.
BUILDINGS += [new(i, "סככת רפת", "20140572", 2014, 7010, dairy2014(c), "הסככה פתוחה. בתוכנית אורכה 126 מ', ובתצלום 115 מ', והמודל לפי התצלום. ") for i, c in (
    ("144157-581460", (144150.8, 581525.1)), ("144223-581432", (144217.4, 581496.3)))]
# Request 20130495: four rows of rooms round a yard, a dining room and a protected space. The northern rows stand 5 m south of their place in the plan.
BUILDINGS += [new(i, n, "20130495", 2013, a, f, m) for i, n, a, f, m in (
    ("143070-579757", "מבנה", 54, rooms2013((143063.3, 579758.7), "s"), ROOMS), ("143085-579756", "מבנה", 54, rooms2013((143078.8, 579758.6), "s"), ROOMS),
    ("143070-579746", "מבנה", 54, rooms2013((143063.3, 579748), "n"), ROOMS), ("143085-579746", "מבנה", 54, rooms2013((143079.1, 579747.9), "n"), ROOMS),
    ("143056-579754", "מבנה", 40, [("ground", 0, 2.6, grid(143053, 579757.8)(0, 5, 0, 8))] + slope(grid(143053, 579757.8), -.2, 5.2, -.2, 8.2, 2.74, 3.15, "x", n=3, base=2.6)[1:], ""))]
BUILDINGS += [{"id": OWN + "143055-579746", "name": "מרחב מוגן, קיבוץ ניר עוז", "file": "20130495", "year": 2013, "area": 42, "era": "oct7", "lift": .1,
               "f": [("ground", 0, 3.25, grid(143052.4, 579749.1)(0, 6, 0, 6.95))], "more": PHOTO23.strip()}]
# The factory's stores (outlines 115 and 118), the hall of request 20120421 and the tall works of request 20130406.
BUILDINGS += [
    new("142998-580521", "מחסני מפעל", "20140711", 2014, 7600, stores2014(), "התוכנית היא של האגף הדרומי-מערבי, ומראה גם את האולמות שכבר עמדו. "),
    new("143147-580719", "אולם מפעל", "20120421", 2012, 1230, factory2012(), "המתקנים והמבנים הנמוכים שמצפון ומדרום לאולם לא מוצגים. "),
    new("142976-580739", "מבנה מפעל", "20130406", 2013, 640, lime2013(), "התוכנית היא של המגדל הדרומי, ומראה גם את החלקים שכבר עמדו. מתקנים פתוחים לא מוצגים. "),
    new("142945-580733", "מחסן מפעל", "20130406", 2013, 299, slope(grid(142937.4, 580742.2), 0, 15.8, 0, 18.9, 9.65, 8.5, n=3), "הקירוי של המתקן שבצדו הדרומי-מזרחי לא מוצג. ")]

def twin2011():
    """Request 20111599, a two family house with its additions: metres west of the eastern wing's corner and south of it, by the survey on the plan."""
    o, u, v = (143024.5, 580326.3), (-.85, -.527), (.527, -.85)
    at = lambda x0, x1, y0, y1: [[o[0] + x * u[0] + y * v[0], o[1] + x * u[1] + y * v[1]] for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
    f = slope(at, 0, 3.57, 0, 5.65, 3.8, 4.1, n=2) + slope(at, 0, 3.57, 5.65, 11.1, 4.6, 2.8, n=5)
    f += slope(at, 3.57, 9.05, 3.2, 8.1, 2.8, 4.6, n=5) + slope(at, 3.57, 9.05, 8.1, 11.1, 4.6, 3.55, n=3) + slope(at, 3.57, 9.05, 11.1, 13.4, 3.55, 2.75, n=2, wall=False)
    f += slope(at, 9.05, 14.4, 5.2, 10.15, 2.8, 4.6, n=5) + slope(at, 9.05, 14.4, 10.15, 15.3, 4.6, 2.8, n=5)
    f += slope(at, 14.4, 17.95, 2.1, 7.75, 3.8, 4.1, n=2) + slope(at, 14.4, 17.95, 7.75, 13.25, 4.6, 2.8, n=5)
    f += [("ground", 0, 2.65, at(14.6, 19.6, 14.35, 18.5)), ("ground", 0, 2.65, at(14.6, 17.9, 13.25, 14.35)), ("roof", 2.65, 3.05, at(14.4, 19.8, 14.15, 18.7)), ("roof", 2.65, 3.05, at(14.4, 18, 13.25, 14.15))]
    f += [("ground", 0, 3.24, at(-3.42, 0, -.2, 4.7)), ("ground", 0, 3.24, at(15.4, 19.42, -2.4, 1)), ("ground", 0, 2.52, at(15.4, 17.05, 1, 2.1))]
    f += [("ground", 0, 2.15, at(8.5, 11, 15.7, 18.7)), ("roof", 2.85, 3.05, at(10.3, 14.4, 15.4, 18.7)), ("roof", 2.35, 2.7, at(3.57, 8.5, 13.4, 15.4))]
    return f + posts(at, (12.6, 14.2), (18.5,), 2.85) + posts(at, (3.8, 6.2, 8.2), (15.2,), 2.35)


def service2012():
    """Request 20120353 beside the greenhouses: an arched shade hall with stores and open sheds round it. Heights from the plan, lengths as built (2023 photo)."""
    at = grid(143227, 580427.7, (.9994, -.035))
    f = slope(at, 0, 7.2, 0, 4.7, 3.28, 3.5, n=2, wall=False) + slope(at, 7.2, 16.5, 0, 4.7, 2.7, 2.9, n=2) + slope(at, 16.5, 22.8, 0, 4.7, 3.28, 3.5, n=2, wall=False)
    f += posts(at, (.2, 3.6, 7), (.2, 4.5), 2.98) + posts(at, (16.7, 19.6, 22.6), (.2, 4.5), 2.98)
    f += slope(at, 1.2, 4.4, 4.7, 14.5, 2.7, 2.9, "x", n=2) + slope(at, 2.9, 9.2, 13.4, 17.7, 2.9, 2.7, n=2) + slope(at, 13.2, 16.2, 13.4, 17.7, 2.9, 2.7, n=2)
    f += [("ground", 0, 3.15, at(11.1, 16.6, 4.9, 8.4))]
    for i in range(8):
        e = abs((i + .5) / 4 - 1)
        t = 3.95 + 1.45 * (1 - e ** 2)
        f += [("roof", max(3.75, t - .1 - 1.45 * ((e + .25) ** 2 - e ** 2)), t, at(4.4, 19, 4.9 + 8.4 * i / 8, 4.9 + 8.4 * (i + 1) / 8))]
    return f + posts(at, (4.6, 8.2, 11.8, 15.3, 18.8), (5, 13.2), 3.8)


# Outline 111: the plan of 2011 shows the whole house with its additions; the survey and the 2023 photo agree.
BUILDINGS += [{"id": OWN + "143019-580314", "name": HOUSE, "file": "20111599", "year": 2011, "area": 266, "era": "oct7", "lift": .2, "f": twin2011(),
               "more": "הקירות, הגבהים והמיקום הם מתוכנית ההיתר וממפת המדידה שבה. התוכנית מראה את הבית הקיים עם ההרחבות והממ״דים שנוספו לו. "
                       "קירויים שנוספו מצפון לבית לא מוצגים. הגגות המשופעים מוצגים במדרגות."}]
# Outline 17: the hall was built shorter and the stores round it deeper than in the plan.
BUILDINGS += [{"id": OWN + "143238-580419", "name": "מבנה שירות לחממות, קיבוץ ניר עוז", "file": "20120353", "year": 2012, "area": 361, "era": "oct7", "lift": .15, "f": service2012(),
               "more": "הגבהים וסידור המבנה הם מתוכנית ההיתר. המבנה נבנה במידות שונות מהתוכנית, ולכן האורך והרוחב הם לפי תצלום האוויר של המרכז למיפוי ישראל מ-2023. "
                       "מיקום המרחב המוגן שמתחת לגג הוא משוער. הגג הקשתי מוצג במדרגות."}]

def cover2006(at, w, d, top, rib, north, south, west, xs, ys, walls, roof, extra=()):
    """Request 20060702: a children's house and the concrete roof set over it on posts. Levels from the house's floor.
    rib, north, south, west: depths of the beams; roof: x0, x1, eave, ridge line, eave (y), ceiling, eave and ridge heights."""
    under = top - .3 - rib
    f = [("ground", 0, roof[5], at(*r)) for r in walls] + list(extra)
    x0, x1, a, m, b, low, eave, ridge = roof
    for u, v in ((a, m), (b, m)):
        for i in range(4):
            p, q = u + (v - u) * i / 4, u + (v - u) * (i + 1) / 4
            f += [("roof", low, eave + (ridge - eave) * (i + .5) / 4, at(x0, x1, min(p, q), max(p, q)))]
    f += [("roof", top - .3, top, at(0, w, 0, d)), ("roof", top - .3 - west, top - .3, at(0, .4, 0, d))]
    f += [("roof", under - north, under, at(.4, w - .2, .5, .9)), ("roof", under - south, under, at(.4, w - .2, d - .6, d - .2))]
    x = 2.08
    while x < w - .2:
        f += [("roof", under, top - .3, at(x, x + .25, 0, d))]
        x += 1.8
    post = lambda x, y, h: ("ground", 0, h, at(x - .18, x + .18, y - .18, y + .18))
    f += [post(x, .7, under - north) for x in xs[1:]] + [post(x, d - .4, under - south) for x in xs[1:]]
    return f + [post(.2, y, top - .3 - west) for y in [.7] + ys + [d - .4]]


def rooms2010(corner, turn=36.5):
    """Request 20101259: four rooms in steps, with two safe rooms at the back; corner is the south-western one, y goes up the plan."""
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    p = lambda x, y: [corner[0] + x * c - y * s, corner[1] + x * s + y * c]
    at = lambda x0, x1, y0, y1: [p(x0, y1), p(x1, y1), p(x1, y0), p(x0, y0)]
    f = [("ground", 0, 2.78, at(x0, x1, i, i + 6.8)) for i, (x0, x1) in enumerate(((0, 3.5), (3.52, 6.92), (6.94, 10.34), (10.36, 13.86)))]
    f += [("ground", 0, 3.24, at(1.5, 5.5, 9.53, 12.93)), ("ground", 0, 3.24, at(8.35, 12.35, 11.53, 14.93))]
    return f + [("ground", 0, 2.52, at(*r)) for r in ((2.1, 3.5, 6.83, 9.53), (3.5, 4.9, 7.83, 9.53), (8.95, 10.35, 8.83, 11.53), (10.35, 11.75, 9.83, 11.53))]


def raw2008():
    """Building B of request 20080197: a single slope falling to the south, a higher strip along the north. The safe room of the plan was not built."""
    at = grid(143056.9, 580629.6, (1, .005))
    return [("ground", 0, 11.75, at(0, 75.4, 0, 1.8))] + slope(at, 0, 75.4, 1.8, 25.4, 10.42, 8.97, n=5)


def packs2008():
    """Building C of request 20080197 and the older store it was added to; both rise to the east. The safe room of the plan was not built."""
    at = grid(143048.1, 580488.1, (1, .012))
    return slope(at, 0, 23.5, 0, 29.8, 5.67, 6.7, "x", n=4) + slope(at, 1.2, 25.2, 29.8, 52, 6.8, 8.2, "x", n=5)


KIDS = "הקירות, הגבהים והמיקום הם מתוכנית ההיתר וממפת המדידה שבה. התוכנית מראה את המבנה הקיים ואת גג המיגון מבטון שנבנה מעליו על עמודים. הגג המשופע שמתחתיו מוצג במדרגות."
kids = lambda i, n, a, f: {"id": OWN + i, "name": n + ", קיבוץ ניר עוז", "file": "20060702", "year": 2006, "area": a, "era": "oct7", "lift": .3, "f": f, "more": KIDS}
# Outlines 139, 156, 47 and 153, by the four surveys on the plan (new Israeli grid).
BUILDINGS += [
    kids("143010-580061", "תינוקיה", 157, (lambda at: cover2006(at, 21.38, 14.77, 4.89, .9, 1.75, 1.05, 2.65, [.25, 4.4, 8.5, 12.6, 16.7, 20.8], [5.2, 9.7],
         [(2.45, 20.4, 2.85, 10.7)], (2.3, 20.55, 2.6, 6.9, 11.1, 2.55, 2.89, 3.73), slope(at, 13.3, 17.4, 11.1, 13.4, 2.6, 2.3, n=2)))(frame((142997.1, 580062.4), 30.5))),
    kids("142857-580010", "גן ילדים", 284, (lambda at: cover2006(at, 24.96, 20, 6.16, 1.3, 2.1, 1.2, 3.2, [.2, 3.9, 7.9, 12, 16.1, 20.2, 24.4], [7.3, 13.4],
         [(4.8, 23.8, 3.5, 7.9), (6.3, 23.2, 7.9, 13.4), (4.8, 23.8, 13.4, 16.4), (4.8, 13.65, 16.4, 18.7), (16, 23.8, 16.4, 18.7), (2.8, 4.6, 15.1, 18.7)],
         (4.6, 24, 3, 11.1, 19.2, 2.7, 3.11, 4.31)))(frame((142841.5, 580012.6), 30.9))),
    kids("142930-580082", "גן ילדים", 163, (lambda at: cover2006(at, 20.43, 16.5, 5.19, 1, 1.8, 1.05, 2.8, [.2, 3.4, 7.3, 11.2, 15.4, 19.8], [5.9, 10.9],
         [(2.7, 19.5, 3, 10.7), (7.2, 15, 10.7, 14.9)], (2.6, 19.6, 2.6, 9, 15.4, 2.62, 2.85, 3.94)))(frame((142916.7, 580084.3), 30.3))),
    kids("142906-580025", "גן ילדים", 163, (lambda at: cover2006(at, 20.42, 16.1, 5.46, .9, 2, 1.05, 2.75, [.2, 3, 7.2, 11.2, 15.5, 19.8], [5.7, 10.6],
         [(2.7, 19.35, 2.9, 10.6), (7.15, 14.85, 10.6, 14.8)], (2.6, 19.45, 2.45, 8.9, 15.3, 2.71, 3.04, 4.01)))(frame((142893.3, 580026.3), 31.3)))]
# Outlines 162, 157 and 158, by the survey on the plan.
BUILDINGS += [{"id": OWN + i, "name": HOUSE, "file": "20101259", "year": 2010, "area": 124, "era": "oct7", "lift": .15, "f": rooms2010(c),
               "more": "הקירות, הגבהים והמיקום הם מתוכנית ההיתר וממפת המדידה שבה."} for i, c in (
    ("142976-579818", (142974.8, 579808.7)), ("143001-579825", (142999.8, 579815)), ("143022-579836", (143021, 579826.5)))]
# Outlines 100, 112 with 113, and 132, by the site plan of request 20080197.
NOSAFE = "הממ״מ שבתוכנית לא נראה בתצלום מ-2023, ולכן לא מוצג. "
FACTORY08 = "הקירות, הגבהים והמיקום הם מתוכנית ההיתר ומתרשים המגרש שבה. "
BUILDINGS += [{"id": OWN + i, "name": n + ", קיבוץ ניר עוז", "file": "20080197", "year": 2008, "area": a, "era": "oct7", "lift": .15, "f": q, "more": FACTORY08 + m + "הגג המשופע מוצג במדרגות."} for i, n, a, q, m in (
    ("143095-580617", "מחסן חומר גלם", 1903, raw2008(), NOSAFE), ("143061-580462", "מחסן אריזות", 1230, packs2008(), "החלק הצפוני ישן יותר, והתוכנית מראה גם אותו. " + NOSAFE),
    ("143015-580461", "מחסן מפעל", 741, slope(grid(142992.8, 580468.8, (1, .012)), 0, 44.6, 0, 16.7, 8.2, 7.2, n=4), ""))]

# Later plans of buildings above: they replace what the first plan gave (approved by Guy, 26 December 2026).
LATER_PLANS = {
    "143064-580190": {"f": clinic1980(CLINIC) + safe2014(CLINIC), "note": "הממ״מ הוא לפי תוכנית מאוחרת יותר, בקשה 20140310 מ-2014. "},
    "142803-580095": {"file": "20140401", "year": 2014, "area": 353, "f": row2014(frame((142775.23, 580085.39), 49.03)),
                      "more": "הקירות, הגבהים והמיקום הם מתוכנית ההיתר וממפת המדידה שבה. התוכנית מראה את הבית מ-1979 עם ההרחבות והממ״דים שנוספו לו. "
                              "הגגות המשופעים מוצגים במדרגות."},
}


def pair1999(o, turn, side=1):
    """Request 990102: two units in steps under gabled roofs. o: the shared wall at the upper unit's ridge; side -1 is the mirrored house.
    u runs from the shared wall outwards, v from the ridge to the front; the other unit is the same, 3.40 lower."""
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    f = []
    for w, d in ((side, 0), (-side, 3.4)):
        def at(u0, u1, v0, v1):
            return [[o[0] + w * u * c + (v + d) * s, o[1] + w * u * s - (v + d) * c] for u, v in ((u0, v0), (u1, v0), (u1, v1), (u0, v1))]
        f += [("ground", 0, 2.7, at(*r)) for r in ((0, 5.3, -4.9, 1.65), (5.3, 11.15, -3.07, 2.2), (6.6, 11.15, 2.2, 4.97))]
        f += [("ground", 0, 2.1, at(u, u + .25, -6.1, -5.85)) for u in (5.3, 10.9)]
        for u0, u1, v0, v1, n in ((0, 5.05, -5.48, 0, 6), (5.05, 11.4, -6.63, 0, 8), (0, 5.5, 0, 2.85, 4), (5.5, 11.4, 0, 5.5, 6)):
            for i in range(n):
                a, b = v0 + (v1 - v0) * i / n, v0 + (v1 - v0) * (i + 1) / n
                t = 5.14 - .41 * abs(a + b) / 2
                f.append(("roof", min(2.7, t - .35), t, at(u0, u1, a, b)))
    return f


# Outlines 165, 166 and 164, by the survey on the plan, whose three red houses have the outlines' shapes and order.
BUILDINGS += [{"id": OWN + i, "name": HOUSE, "file": "990102", "year": 1999, "area": 172, "era": "oct7", "lift": .15, "f": pair1999(*c),
               "more": PLACED + "תוספות מאוחרות שצמודות לבית לא מוצגות. הגגות המשופעים מוצגים במדרגות."} for i, c in (
    ("142870-579837", ((142870.2, 579837.6), -25)), ("142898-579822", ((142898.7, 579823), -25)), ("142849-579806", ((142849.4, 579807.3), -28, -1)))]


def garage2004():
    """Request 20040388, the garage as it stands: x from the parts store's western wall, y from the halls' northern wall."""
    at = GARAGE
    f = [("ground", 0, 3.2, at(3.7, 21.9, 0, 24.5)), ("ground", 0, 3.2, at(0, 15.7, 24.5, 30.9)), ("ground", 0, 3.2, at(15.7, 52.4, 30.7, 30.9))]
    top = lambda y: 7.75 - .139 * (y + .1)
    for i in range(12):                                             # the western hall and the wing on its south under one slope
        a, b = -.1 + 24.4 * i / 12, -.1 + 24.4 * (i + 1) / 12
        f.append(("ground", 3.2, top(b) - .15, at(3.7, 21.9, max(a, 0), b)))
        f.append(("roof", top(b) - .15, top((a + b) / 2), at(3.6, 22.1, a, b)))
    for i in range(4):
        a, b = 24.3 + 1.7 * i, 24.3 + 1.7 * (i + 1)
        f.append(("roof", top(b) - .15, top((a + b) / 2), at(0, 52.3, a, b)))
        if i < 3:
            f.append(("ground", 3.2, top(b) - .15, at(0, 15.7, max(a, 24.5), b)))
    f += [("ground", 0, 4, at(21.9 + 6.1 * i - .1, 21.9 + 6.1 * i + .1, 25.3, 25.5)) for i in range(1, 6)]
    f += [("ground", 0, 5.4, at(21.9, 38.3, 0, 14)), ("ground", 0, 5.4, at(38.3, 47, 0, 11.6))]
    for a, b, p, q, n in ((0, 3.6, 6.95, 7.47, 2), (3.6, 14.2, 7.47, 5.56, 7)):
        f += slope(at, 22.1, 46.9, a, b, p, q, n=n, wall=False)
        f += [("ground", 5.4, min(p + (q - p) * i / n, p + (q - p) * (i + 1) / n) - .25, at(21.9, 47 if a + (b - a) * (i + 1) / n < 11.6 else 38.3, a + (b - a) * i / n, a + (b - a) * (i + 1) / n))
              for i in range(n)]
    f += slope(at, 3.6, 38, -7, -.1, 5.94, 6.95, n=4, wall=False)
    f += slope(at, -5.6, 3.6, .2, 24.6, 3, 4.4, "x", n=5, wall=False)
    f = [p for p in f if p[2] > p[1]]               # the low end of the slope lies under the hall's wall
    return f + [("ground", 0, 2.75, at(-4.9, -4.7, 2.3 + 3.3 * i, 2.5 + 3.3 * i)) for i in range(7)]


GARAGE = grid(143218.3, 580336.4, (1, .022))
BUILDINGS += [
    # Outline 25, by the plan's own measurements, set on the outline and the 2023 photo.
    {"id": OWN + "143242-580325", "name": "מוסך, קיבוץ ניר עוז", "file": "20040388", "year": 2004, "area": 1605, "era": "oct7", "lift": .15, "f": garage2004(),
     "more": PLACED + "התוכנית מראה את המבנה הקיים. קירויים שנוספו אחר כך במזרח ובצפון לא מוצגים. הגגות המשופעים מוצגים במדרגות."},
    # Outline 117, the eastern store of the request; the shadow on the 2023 photo shows that the west is its high side.
    {"id": OWN + "143164-580548", "name": "מחסן חומר גלם, קיבוץ ניר עוז", "file": "20020102", "year": 2002, "area": 1005, "era": "oct7", "lift": .15,
     "f": slope(grid(143154.6, 580575.3, (1, 0)), 0, 19.1, 0, 53.9, 7.5, 6.5, "x", n=5),
     "more": "הקירות והגבהים הם מתוכנית ההיתר, והמיקום והאורך לפי המתאר במפת הוועדה ותצלום האוויר של המרכז למיפוי ישראל מ-2023. " + STEPS}]


def pair1995(at):
    """Request 950274: two units side by side under one gabled roof, 23.50 x 11.00; x and y from the roof's back corner. The back corners,
    a pergola on the plan, are roofed on the 2023 photo."""
    f = [("ground", 0, 2.7, at(*r)) for r in ((5.98, 17.52, .5, 7), (.5, 5.98, 2.25, 7), (17.52, 23, 2.25, 7), (.5, 5.25, 7, 10.5), (18.25, 23, 7, 10.5))]
    f += [("ground", 0, 2.6, at(x, x + .25, .5, .75)) for x in (.5, 22.75)]
    for x0, x1, a, b, n in ((0, 23.5, 0, 5.5, 6), (0, 23.5, 5.5, 8.45, 3), (0, 6.75, 8.45, 11, 3), (16.75, 23.5, 8.45, 11, 3)):
        for i in range(n):
            u, v = a + (b - a) * i / n, a + (b - a) * (i + 1) / n
            t = 5.2 - .445 * abs((u + v) / 2 - 5.5)
            f.append(("roof", min(2.7, t - .3), t, at(x0, x1, u, v)))
    return f


# Outlines 110, 133, 129 and 119: houses 2 to 5 of the five on the site plan, by their distances from the houses of 1984; the first was not built.
BUILDINGS += [{"id": OWN + i, "name": HOUSE, "file": "950274", "year": 1995, "area": 184, "era": "oct7", "lift": .2, "f": pair1995(frame(c, a)),
               "more": PLACED + "הפרגולות שבתוכנית נראות בתצלום מקורות, ומוצגות כך. " + LATER + " הגג המשופע מוצג במדרגות."} for i, c, a in (
    ("143047-580356", (143034.4, 580358.6), 15.7), ("143014-580347", (143001.6, 580345), 36),
    ("142988-580329", (142975.3, 580328), 31.5), ("142954-580296", (142940.8, 580294.3), 33))]


# The eastern strip of outline 116: store A of request 950211 (30 m) and its extension north of 2000 (23 m); together the 53 m of the 2023 photo.
BUILDINGS += [{"id": OWN + "143125-580553", "name": "מחסן חומר גלם, קיבוץ ניר עוז", "file": "20000053", "tik2": "950211", "year": 2000, "area": 1060, "era": "oct7", "lift": .15,
               "f": (lambda at: slope(at, 0, 20, 0, 23, 7.24, 6.24, "x", n=5) + slope(at, 0, 20, 23, 53, 7.3, 6, "x", n=5))(grid(143115.4, 580579.4)),
               "more": PLACED + "החלק הדרומי הוא מתוכנית 950211 משנת 1995, וההרחבה הצפונית מתוכנית 20000053 משנת 2000. " + STEPS}]


# Outline 96: the small store of request 950290, where its site plan puts it; its roof on the 2023 photo has the plan's size. The shadow shows the north is high.
BUILDINGS += [{"id": OWN + "143091-580570", "name": "מחסן מפעל, קיבוץ ניר עוז", "file": "950290", "year": 1995, "area": 206, "era": "oct7", "lift": .15,
               "f": slope(grid(143078.7, 580574.1, (1, -.008)), 0, 25.1, 0, 8.2, 5.8, 5, n=4), "more": PLACED + STEPS}]


def turned(centre, turn, w, d, mirror=False):
    """at() for a house drawn w x d metres, by its middle. turn: the way of the plan's x, degrees north of east; the plan's y goes to its right hand
    side (south at turn 0), and mirror flips the plan left to right."""
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    def p(x, y):
        x, y = (w - x if mirror else x) - w / 2, y - d / 2
        return [centre[0] + x * c + y * s, centre[1] + x * s - y * c]
    return lambda x0, x1, y0, y1: [p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1)]


def pair1992(at):
    """Request 920226: two units, 21.30 x 13.70, the right one 3.10 further back; roofs of 45% with ridges at 5.14 (wings) and 4.92, eaves 3.05."""
    f = [("ground", 0, 2.6, at(*r)) for r in ((0, 5.7, 5.2, 9.5), (0, 4.7, 9.5, 13.7), (5.7, 9.7, 3.1, 9.5), (9.7, 11.5, 3.1, 9.5), (11.5, 15.6, 0, 6.4),
                                              (15.6, 21.3, 2.1, 6.4), (16.6, 21.3, 6.4, 10.6))]
    for x0, x1, y0, y1, top in ((0, 5.7, 4.8, 14.1, 5.14), (5.7, 11.5, 2.7, 11, 4.92), (11.5, 15.6, -.4, 7.9, 4.92), (15.6, 21.3, 1.7, 11, 5.14)):
        m = (y0 + y1) / 2
        for i in range(10):
            u, v = y0 + (y1 - y0) * i / 10, y0 + (y1 - y0) * (i + 1) / 10
            t = top - (top - 3.05) * abs((u + v) / 2 - m) / (m - y0)
            f.append(("roof", 2.6, t, at(x0, x1, u, v)))
    return f


def twin1984(at, step=2):
    """Request 840119 with the rooms added by 940186: two units of 8.90, the right one 2.00 further forward; ridges 4.60, eaves 2.80. 17.80 x 15.13."""
    f = []
    for s, x in ((0, lambda a, b: (a, b)), (step, lambda a, b: (17.8 - b, 17.8 - a))):
        for a, b, y0, y1, h0, h1, n, wall in ((0, 3.5, 2, 7.5, 2.8, 4.6, 5, True), (0, 3.5, 7.5, 13.13, 4.6, 2.8, 5, True), (3.5, 8.9, 2, 5.05, 3.55, 4.6, 3, True),
                                              (3.5, 8.9, 5.05, 7.5, 4.6, 3.7, 3, True), (5.2, 8.9, 7.5, 9.8, 3.7, 2.85, 2, True), (3.5, 5.2, 7.5, 9.8, 3.7, 2.85, 2, False),
                                              (3.5, 8.9, -.3, 2, 2.75, 3.55, 2, False)):
            f += slope(at, *x(a, b), y0 + s, y1 + s, h0, h1, n=n, wall=wall)
        f.append(("ground", 0, 2.45, at(*x(7.3, 8.9), s, 2 + s)))
        f.append(("ground", 0, 2.45, at(*x(3.5, 3.7), s, .2 + s)))
    return f


# Outlines 124 to 128 and 120: six of the eight houses on the site plan of 1992, by the houses of 1984 beside them; of the other two one was not
# built, and one place holds a house of request 950274.
PAIR92 = PLACED + LATER + " הגג המשופע מוצג במדרגות."
BUILDINGS += [{"id": OWN + i, "name": HOUSE, "file": "920226", "year": 1992, "area": 152, "era": "oct7", "lift": .2, "f": pair1992(turned(c, a, 21.3, 13.7, m)),
               "more": PAIR92} for i, c, a, m in (
    ("142870-580246", (142872.20, 580245.85), 30, False), ("142896-580265", (142896.85, 580264.30), 30, False), ("142921-580286", (142922.70, 580285.30), 29, False),
    ("142900-580227", (142901.80, 580226.20), 211, False), ("142934-580239", (142935.20, 580237.90), 211, False), ("142959-580262", (142960.10, 580261.70), 210.5, False))]


# Outlines 123, 107, 108, 122, 109, 105 and 106: with 143019-580314 (outline 111) the eight houses built in 1984 and enlarged in 1994.
STEP4 = "143068-580327", "143005-580299", "143005-580264"
TWIN84 = PLACED + "הבית הוא מתוכנית 840119 משנת 1984, והחדרים שנוספו בשני קצותיו מתוכנית 940186 משנת 1994. גובה השיא נמדד בשרטוט. " + PAIR92[len(PLACED):]
BUILDINGS += [{"id": OWN + i, "name": HOUSE, "file": "940186", "tik2": "840119", "year": 1994, "area": 176, "era": "oct7", "lift": .2,
               "f": twin1984(turned(c, a, 17.8, 15.1, m), 4 if i in STEP4 else 2),
               "more": TWIN84 + (" ההיסט בין שתי היחידות הוא כ-4 מטרים לפי התצלום, ולא 2 כמו בתוכנית." if i in STEP4 else "")} for i, c, a, m in (
    ("143005-580299", (143005.00, 580299.70), 211, True), ("143044-580325", (143044.60, 580326.40), 211, False), ("143068-580327", (143069.20, 580327.70), 210, False),
    ("143005-580264", (143005.55, 580263.95), 30, False), ("143030-580265", (143030.30, 580264.85), 30.5, False), ("143051-580280", (143052.70, 580278.10), 30, True),
    ("143068-580294", (143069.25, 580292.85), 31, True))]


def heifers2011(at, a, b, c, top):
    """Two sheds of request 20110835, open on all sides: a low roof on each side and a high one between them, falling to the west; nine bays of 8 m."""
    f = slope(at, 0, a + .8, 0, 73, 5.61, top, "x", n=5, wall=False) + slope(at, a, a + b, 0, 73, 8.24, 9.69, "x", n=5, wall=False)
    f += slope(at, a + b - .8, a + b + c, 0, 73, top, 5.61, "x", n=5, wall=False)
    y = [.4 + 8 * i for i in range(10)]
    return f + posts(at, (1.3, a + b + c - 1.5), y, 5.2) + posts(at, (a + 1.1,), y, 8) + posts(at, (a + b - 1.1,), y, 9)


def cells2011(at):
    """Feed cells: concrete walls to 4.00 between them and at the back, metal above at the back and the sides; open to the north."""
    f = slope(at, 0, 30, 0, 14.1, 8.5, 7.1, n=5, wall=False) + slope(at, 30, 47.2, 0, 17.2, 8.5, 6.8, n=6, wall=False)
    f += [("ground", 0, 4, at(x, x + .25, 1.5, y)) for x, y in ((5.5, 13.5), (10.5, 13.5), (15.5, 13.5), (20.5, 13.5), (25.5, 13.5), (38.4, 16.6))]
    return f + [("ground", 0, 6.9, at(.5, .75, 1.5, 13.5)), ("ground", 0, 6.8, at(.5, 30.4, 13.2, 13.5)), ("ground", 0, 6.5, at(30.4, 30.65, 1.5, 16.6)),
                ("ground", 0, 6.5, at(46.4, 46.65, 1.5, 16.6)), ("ground", 0, 6.5, at(30.4, 46.65, 16.35, 16.6))]


def store2011(at, w, d, a, b, xs):
    """A shed open on its high side: metal walls at the back and the sides. a, b: the roof's edges on the north and on the south."""
    lo, back, front = min(a, b), (.6 if a < b else d - .8), (d - 1 if a < b else .8)
    f = slope(at, 0, w, 0, d, a, b, n=6, wall=False) + [("ground", 0, lo - .3, at(.6, w - .6, back, back + .2))]
    return f + [("ground", 0, lo - .3, at(x, x + .2, min(back, front), max(back, front))) for x in (.6, w - .8)] + posts(at, xs, (front,), max(a, b) - .5)


# Request 20110835, the dairy: the five of its buildings that the 2023 photo shows as drawn. Corners from the photo, moved east by .3 m for every metre
# of height; the length of the shadows fits the heights of the plan, and shows that the tool shed is high on its south.
HERD = "הגבהים הם מתוכנית ההיתר, והמיקום והמידות לפי תצלום האוויר של המרכז למיפוי ישראל מ-2023. "
BUILDINGS += [{"id": OWN + i, "name": n + ", קיבוץ ניר עוז", "file": "20110835", "year": 2011, "area": a, "era": "oct7", "lift": .1, "f": f, "more": HERD + m + STEPS} for i, n, a, f, m in (
    ("144211-581579", "סככת רפת", 3160, heifers2011(grid(144205.0, 581621.0, (0.9196, -0.3929)), 14.6, 14.1, 14.6, 7.2), "הסככה פתוחה. בתוכנית אורכה 81 מ׳, ובתצלום 73 מ׳. "),
    ("144261-581557", "סככת רפת", 2720, heifers2011(grid(144257.9, 581597.9, (0.9221, -0.387)), 11.4, 13.9, 11.9, 6.9), "הסככה פתוחה. בתוכנית אורכה 81 מ׳, ובתצלום 73 מ׳. "),
    ("144320-581650", "סככת תאים ברפת", 715, cells2011(grid(144303.9, 581669.8, (0.8494, -0.5277))), "הסככה פתוחה מצפון. האגף המזרחי שלה קצר בתצלום ב-5 מ׳ מאשר בתוכנית. "),
    ("144384-581617", "מתבן", 755, store2011(grid(144371.3, 581637.8, (0.7839, -0.6208)), 45.8, 16.5, 9.5, 7.82, (.7, 15.7, 30.1, 44.9)), "הסככה פתוחה מצפון. בתוכנית אורכה 61 מ׳, ובתצלום 46 מ׳. "),
    ("144264-581270", "סככת כלים", 350, store2011(grid(144257.4, 581281.3, (0.9238, -0.3829)), 20.6, 17, 7.82, 9.5, (.7, 10.2, 19.7)), "הסככה פתוחה מדרום. "))]


def rim(at, x0, x1, y0, y1, b, t):
    """A parapet .2 thick round a flat roof, from b to t."""
    return [("roof", b, t, at(*r)) for r in ((x0, x1, y0, y0 + .2), (x0, x1, y1 - .2, y1), (x0, x0 + .2, y0 + .2, y1 - .2), (x1 - .2, x1, y0 + .2, y1 - .2))]


def both(at, w, half):
    """The two mirrored halves of a double house w metres wide."""
    return half(at) + half(lambda x0, x1, y0, y1: at(w - x1, w - x0, y0, y1))


def type_a(at):
    """Request 20150167, type A: two units of 13.40 and a store between them. Tiled roofs on the inner side, ridge 5.13, eaves 3.09; flat roofs at 3.00."""
    def half(at):
        f = [("ground", 0, 3, at(*r)) for r in ((0, 6.5, 2.29, 7.39), (1.19, 7.76, 7.39, 10.9))] + [("ground", 0, 2.79, at(*r)) for r in ((6.5, 13.4, 2.29, 7.39), (9, 13.4, 0, 2.29))]
        f += rim(at, 0, 6.5, 2.29, 7.39, 3, 3.6) + rim(at, 1.19, 7.76, 7.39, 10.9, 3, 3.6)
        f += slope(at, 9.2, 13.4, -.35, 2, 3.09, 4.27, n=4, wall=False) + slope(at, 6.5, 13.4, 2, 3.7, 4.27, 5.13, n=3, wall=False) + slope(at, 6.5, 13.4, 3.7, 7.8, 5.13, 3.09, n=7, wall=False)
        f += [("ground", 2.79, t, at(x, x + .2, a, b)) for x in (6.5, 13.2) for a, b, t in ((2.29, 2.9, 4.2), (2.9, 4.5, 4.6), (4.5, 5.5, 4.1), (5.5, 7.39, 3.2))]
        f += [("ground", 3, 4.8, at(3.1, 3.3, 3.6, 6.4)), ("ground", 3, 4.8, at(3.3, 6.5, 3.6, 3.8))]
        return f + [("roof", 2.3, 2.5, at(4.1, 9, -.5, 2.29)), ("roof", 2.3, 2.5, at(7.76, 9.8, 7.39, 10.9))]
    return both(at, 29.8, half) + [("ground", 0, 2.7, at(13.4, 16.4, 1.7, 5.84))] + rim(at, 13.4, 16.4, 1.7, 5.84, 2.7, 3.2)


def type_b(at):
    """Request 20150167, type B: two units of 13.95 and a store between them. Tiled roofs on the outer side, ridge 5.00, eaves 3.16; flat roofs at 3.00."""
    def half(at):
        f = [("ground", 0, 2.9, at(*r)) for r in ((0, 4.4, 0, 9.76), (4.4, 8.4, 3.75, 7.25), (5.51, 8.4, 7.25, 8.85))]
        f += [("ground", 0, 3, at(*r)) for r in ((8.4, 13.95, 0, 5.15), (8.4, 12.06, 5.15, 8.85))]
        f += [("roof", 3, 4.1, at(*r)) for r in ((8.4, 13.95, 0, .2), (13.75, 13.95, .2, 5.15), (12.06, 13.75, 4.95, 5.15), (11.86, 12.06, 4.95, 8.85), (8.4, 11.86, 8.65, 8.85))]
        f += slope(at, 0, 4.2, -.5, 3.9, 3.16, 4.66, n=6, wall=False) + slope(at, 0, 8.4, 3.9, 4.89, 4.66, 5, n=2, wall=False)
        f += slope(at, 0, 8.4, 4.89, 9.2, 5, 3.53, n=6, wall=False) + slope(at, 0, 4.2, 9.2, 10.28, 3.53, 3.16, n=2, wall=False)
        f += [("ground", 2.9, t, at(x, x + .2, a, b)) for x, u, v in ((0, 0, 9.76), (8.2, 3.9, 8.85)) for a, b, t in ((0, 1.5, 3.1), (1.5, 3, 3.6), (3, 6.8, 4.1), (6.8, 8.3, 3.6), (8.3, 9.76, 3.1)) if a >= u - 1 and b <= v + 1]
        f += [("ground", 3, 4.8, at(10.5, 13.75, 4.3, 4.5)), ("ground", 3, 4.8, at(10.5, 10.7, 1.5, 4.3))]
        return f + [("roof", 2.3, 2.5, at(4.4, 8.4, -.3, 3.75)), ("roof", 2.3, 2.5, at(4.4, 8.2, 8.85, 10.7))]
    return both(at, 30.7, half) + [("ground", 0, 2.7, at(13.95, 16.75, .7, 5.06))] + rim(at, 13.95, 16.75, .7, 5.06, 2.7, 3.3)


def house2015(at):
    """Request 20150761: a long house, its two safe rooms and the room added to each unit; roof edges 2.95, safe rooms 3.27."""
    f = [("ground", 0, 2.95, at(*r)) for r in ((1.56, 19.17, 5.96, 12.76), (0, 2.6, 0, 5.21), (2.6, 4.13, 1.1, 5.21), (2.73, 4.13, 5.21, 5.96), (16.24, 20.57, 13.51, 17.62), (16.24, 18.84, 12.76, 13.51), (16.24, 18.84, 17.62, 18.72))]
    return f + [("ground", 0, 3.27, at(*r)) for r in ((4.13, 8.25, 1, 4.51), (5, 7.7, 4.51, 5.96), (13.13, 17.25, 1, 4.51), (13.7, 16.4, 4.51, 5.96))]


# Request 20150167, the new homes in the east: five of its ten double houses stood on the 2023 photo. The southern one of the four was drawn as type A
# and built as type B. Middle of the plan's rectangle and turn: fitted to the roofs' corners on the photo, moved east by .3 m for every metre of height.
BUILDINGS += [{"id": OWN + i, "name": HOUSE, "file": "20150167", "year": 2015, "area": a, "era": "oct7", "lift": .15, "f": f, "more": PLACED + m + "הגג המשופע מוצג במדרגות. " + LATER} for i, a, f, m in (
    ("143129-580298", 222, type_a(turned((143128.8, 580298.6), 179.6, 29.8, 10.9)), ""), ("143130-580270", 220, type_b(turned((143129.8, 580269.8), -.2, 30.7, 9.76)), ""),
    ("143128-580246", 222, type_a(turned((143128.1, 580246.3), 179.6, 29.8, 10.9)), ""),
    ("143129-580220", 220, type_b(turned((143129.5, 580220.7), -.1, 30.7, 9.76)), "במקום הזה סומן בתוכנית טיפוס אחר של בית, ובתצלום נראה שנבנה הטיפוס שמוצג כאן. "),
    ("143090-580209", 220, type_b(turned((143090.1, 580209.0), 31.2, 30.7, 9.76)), ""))]
# Outline 137, by the survey of December 2014 on the plan's sheet; the two rooms added by the plan stand on the 2023 photo.
BUILDINGS += [{"id": OWN + "143034-580025", "name": HOUSE, "file": "20150761", "year": 2015, "area": 192, "era": "oct7", "lift": .15, "f": house2015(turned((143034.4, 580023.0), 31.3, 20.57, 18.72)),
               "more": SURVEYED + "המבנה עצמו ישן יותר, והתוכנית מוסיפה לו שני חדרים. החדר שבדרום מוסתר בעצים בתצלום מ-2023, ומוצג לפי התוכנית. מצללות ומחסנים שליד הבית לא מוצגים."}]


def offices2015(at):
    """Request 20150869: the offices, 34.40 x 25.60, a stepped row of rooms round a hall, and the shelter added in the back. Roofs fall from 3.80 on the
    outer side to 3.00; the hall rises from 3.00 to 3.80."""
    poly = lambda ps: [at(x, x, y, y)[0] for x, y in ps]
    f = [("ground", 0, 3, poly([(0.0, 15.47), (3.21, 15.47), (3.21, 12.29), (6.35, 12.29), (6.35, 9.12), (9.48, 9.12), (9.48, 5.92), (12.62, 5.92), (12.62, 2.68), (16.49, 2.68), (16.49, 5.85), (24.75, 5.85), (24.75, 8.96), (28.02, 8.96), (28.02, 12.13), (31.2, 12.13), (31.2, 15.23), (34.37, 15.23), (34.37, 20.42), (27.99, 20.42), (27.99, 22.24), (22.93, 22.24), (22.93, 16.69), (22.34, 16.09), (19.5, 19.07), (11.4, 19.07), (11.4, 22.34), (8.36, 22.34), (8.36, 25.55), (3.3, 25.55), (3.3, 20.65), (0.0, 20.65)])),
         ("roof", 3, 3.8, poly([(15.7, 11.0), (20.98, 11.0), (20.98, 12.33), (22.08, 13.25), (19.27, 16.13), (15.7, 12.59)]))]
    for x0, x1, y in ((0, 3.2, 15.47), (3.2, 6.35, 12.29), (6.35, 9.48, 9.12), (9.48, 12.62, 5.92), (12.62, 15.7, 2.68), (21, 24.75, 5.85), (24.75, 28.02, 8.96), (28.02, 31.2, 12.13), (31.2, 34.37, 15.23)):
        f += [("roof", 3, 3.8 - .2 * (i + .5), at(x0, x1, y + 5.2 * i / 4, y + 5.2 * (i + 1) / 4)) for i in range(4)]
    f += [("roof", 3, 3 + .2 * (i + .5), at(15.7, 21, 5.85 + 5.15 * i / 4, 5.85 + 5.15 * (i + 1) / 4)) for i in range(4)]
    return f + [("ground", 0, 3.8, at(19.3, 25.9, 0, 5.8))]


def walls(at, w, d, h):
    """A yard inside walls .25 thick, without a roof."""
    return [("ground", 0, h, at(*r)) for r in ((0, w, 0, .25), (0, w, d - .25, d), (0, .25, .25, d - .25), (w - .25, w, .25, d - .25))]


# Outline 171: its corners in the committee's layer lie up to 3 m off the roof, so the place is the roof's on the 2023 photo.
BUILDINGS += [{"id": OWN + "142835-579908", "name": "משרדים, קיבוץ ניר עוז", "file": "20150869", "year": 2015, "area": 488, "era": "oct7", "lift": .15, "f": offices2015(turned((142835.0, 579908.7), 77.2, 34.4, 25.55)),
               "more": PLACED + "המבנה עצמו ישן יותר, והתוכנית מוסיפה לו מרחב מוגן. " + STEPS}]
# Request 20160345: concrete walls round two generators. The photo shows both, longer than drawn; the northern one's shadow gives the plan's 3.40.
BUILDINGS += [{"id": OWN + i, "name": "מבנה גנרטור, קיבוץ ניר עוז", "file": "20160345", "year": 2016, "area": a, "era": "oct7", "lift": .1, "f": f,
               "more": "קירות מגן סביב גנרטור, בלי גג. גובה הקירות הוא מתוכנית ההיתר, והמיקום והמידות לפי תצלום האוויר של המרכז למיפוי ישראל מ-2023: המבנה ארוך בו מאשר בתוכנית."} for i, a, f in (
    ("143241-580241", 98, walls(turned((143240.8, 580240.7), -.2, 15.2, 6.4), 15.2, 6.4, 3.4)), ("142854-579876", 58, walls(turned((142853.8, 579876.0), 60.7, 11.6, 5.0), 11.6, 5.0, 2.4)))]


def home2025(corner, turn, mirror):
    """The new homes of 2025 (approved plans, DWF), all one type. x runs along the front from the wall shared with the twin house to the living room,
    y to the rear. The flat part with its parapet 4.18, the passage 3.36, the living room under a pitched roof from 3.46 to 4.95, its ridge 5.55
    from the front. The yard store and the pergolas are left out."""
    a = math.radians(turn)
    at = lambda *ps: [(corner[0] + x * math.cos(a) - mirror * y * math.sin(a), corner[1] + x * math.sin(a) + mirror * y * math.cos(a)) for x, y in ps]
    f = [("ground", 0, 4.18, at((0, 0), (8.38, 0), (8.38, 10.12), (3.23, 10.12), (3.23, 4.75), (0, 4.75))),
         ("ground", 0, 3.36, at((8.38, 3.1), (10.45, 3.1), (10.45, 8.75), (8.38, 8.75))),
         ("ground", 0, 3.46, at((10.45, 1.52), (15.6, 1.52), (15.6, 9.79), (10.45, 9.79)))]
    for i in range(6):
        k = (i + .5) / 6
        y0, y1 = 1.52 + k * 5.55, 9.79 - k * 2.72
        f.append(("roof", 3.46 + i * 1.49 / 6, 3.46 + (i + 1) * 1.49 / 6, at((10.45, y0), (15.6, y0), (15.6, y1), (10.45, y1))))
    return f


# Corner of the house at the shared wall and its turn: from the plan's own drawing on the Israeli grid, within .11 m; lift: so that the plans' own 0.00 levels keep their differences (they lie about 2.2 m below our ground).
# No sharp photo is later than these permits, so the card says that it is not known whether they were finished (Guy, 2026-12-26: show them so).
BUILDINGS += [{"id": OWN + i, "name": HOUSE, "file": r, "type": 71, "year": 2025, "area": 122, "era": "later", "lift": h, "f": home2025(c, t, m),
               "more": PERMIT_ONLY + "המיקום הוא מהשרטוט שבתוכנית. פרגולות ומחסן בחצר לא מוצגים. הגג המשופע מוצג במדרגות."} for i, r, c, t, m, h in (
    ("143076-580246", "20250450", (143084.63, 580249.87), 174.18, 1, .75), ("143077-580369", "20250451", (143086.19, 580366.10), -164.65, -1, .45),
    ("143092-580374", "20250452", (143085.74, 580367.51), 15.65, 1, .35), ("143135-580350", "20250455", (143126.24, 580352.72), 15.36, -1, .4),
    ("143135-580324", "20250457", (143128.51, 580317.59), 15.75, 1, .4), ("143092-580243", "20250459", (143084.49, 580248.37), -6.22, -1, .55))]


def herd2024(at, length, rows, roofs):
    """Milking cows' sheds of request 20240569, open on all sides, frames 5 m apart. Heights are at the southern end and the roofs fall 1% to the north,
    drawn in three lengths. roofs: (x0, x1, height at x0, height at x1); rows: (x of the posts, their height)."""
    f = []
    for k in range(3):
        y0, y1 = length * k / 3, length * (k + 1) / 3
        fall = (length - (y0 + y1) / 2) / 100
        for x0, x1, a, b in roofs:
            f += slope(at, x0, x1, y0, y1, a - fall, b - fall, "x", n=max(3, round((x1 - x0) / 4)), wall=False)
        for x, h in rows:
            f += posts(at, (x,), [y for y in (.5 + 5 * i for i in range(int(length / 5) + 1)) if y0 <= y < y1], h - fall)
    return f


# Request 20240569, the dairy's extension; its measured map gives the places (Israeli grid). The third shed stood in full on the 2023 photo, and the plan
# regularises its northern half. The new shed was built in 2025: Sentinel-2 shows it whole from November 2025, 93 m long and not 146 (the same measure
# gives 125 m for its neighbour, as on the plan). The other new sheds of the plan are not seen there.
BUILDINGS += [{"id": OWN + "144302-581403", "name": "סככת רפת, קיבוץ ניר עוז", "file": "20240569", "tik2": "20110835", "type": 71, "year": 2024, "area": 7750, "era": "oct7", "lift": .3,
               "f": herd2024(grid(144297.7, 581472.0, (.9215, -.3884)), 125, ((2, 5.4), (25, 8.8), (37, 8.8), (60, 5.4)), ((0, 25, 5.4, 9.15), (23, 39, 11.4, 13), (37, 62, 9.15, 5.4))),
               "more": "הסככה פתוחה. חלקה הדרומי אושר בתוכנית היתר 20110835, והתוכנית מ-2024 מסדירה את חלקה הצפוני, שעמד כבר בתצלום האוויר מ-2023. המיקום הוא ממפת המדידה שבתוכנית. " + STEPS},
              {"id": OWN + "144360-581360", "name": "סככת רפת, קיבוץ ניר עוז", "file": "20240569", "type": 71, "year": 2024, "area": 5860, "era": "later", "lift": .9,
               "f": herd2024(grid(144348.8, 581415.2, (.9193, -.3937)), 93, ((2.7, 5.6), (25.5, 9), (37.5, 9), (60.3, 5.6)),
                             ((0, 25.5, 5.5, 9.4), (23.85, 31.5, 11, 12), (31.5, 39.15, 12, 11), (37.5, 63, 9.4, 5.5))),
               "more": "הסככה פתוחה. בתוכנית אורכה 146 מ׳. בצילומי הלוויין Sentinel-2 מסוף 2025 ומ-2026 היא עומדת, ואורכה כ-93 מ׳, וכך היא מוצגת: האורך משוער, בדיוק של כמה מטרים. "
                       "המיקום הוא ממפת המדידה שבתוכנית. " + STEPS}]


# Safe rooms of 2009 (request 20090226, two site plans at 1:250 with a type drawing for each; house 142959-579891 by request 20100441), added to
# houses whose own plans are older. Sizes and heights are written on the type drawings: walls to 3.24 with a parapet round a roof at 2.94, the
# passage to the house 2.52. Only rooms seen on the 2023 photo, each where it is seen there (0 to 3 m from the plan; one stands 5 m closer to
# its house). kind: along the wall, deep, the passage along the wall, deep. A room is (kind, its middle, the way to the house, the passage's end).
SAFE_KINDS = {"04": (3.38, 4.02, 1.65, 1), "04D": (6.36, 4.02, 2.9, 1), "05": (4.02, 3.38, 1.65, 1), "09": (3.25, 2.75, 1.65, 1),
              "01": (3.4, 4.82, 0, 0), "03": (4.92, 3.4, 0, 0), "08": (4, 3.4, 2.9, 1.7)}


def safe2009(kind, e, n, turn, way, end):
    w, d, pw, pd = SAFE_KINDS[kind]
    t = math.radians(turn)
    x, y = (math.cos(t), math.sin(t)), (math.sin(t), -math.cos(t))
    u, v = {"S": (x, y), "N": (x, (-y[0], -y[1])), "E": (y, x), "W": (y, (-x[0], -x[1]))}[way]
    box = lambda a0, a1, b0, b1: [[e + a * u[0] + b * v[0], n + a * u[1] + b * v[1]] for a, b in ((a0, b0), (a1, b0), (a1, b1), (a0, b1))]
    a, b, m = w / 2, d / 2, end * (w - pw) / 2
    f = [("ground", 0, 2.94, box(-a, a, -b, b))] + [("roof", 2.94, 3.24, box(*r)) for r in (
        (-a, a, -b, .2 - b), (-a, a, b - .2, b), (-a, .2 - a, .2 - b, b - .2), (a - .2, a, .2 - b, b - .2))]
    return f + ([("ground", 0, 2.52, box(m - pw / 2, m + pw / 2, b, b + pd))] if pw else [])


SAFE_ROOMS = {
    "142844-580150": (33.9, [("04D", 142833.5, 580152.3, "S", 0), ("09", 142839.8, 580155.3, "S", 1), ("09", 142850.5, 580162.4, "S", -1)]),
    "142819-580176": (46.2, [("04", 142807.9, 580170.5, "S", 1), ("04", 142810.8, 580179.9, "S", -1), ("04", 142813.6, 580188.7, "S", -1),
        ("05", 142830.6, 580189.9, "W", -1)]),
    "142857-580185": (31, [("04D", 142849.6, 580185.0, "S", 0), ("04", 142856.8, 580193.9, "S", 1), ("04", 142867.1, 580201.5, "S", -1)]),
    "142840-580210": (46.9, [("04", 142830.4, 580215.2, "S", -1), ("04", 142835.2, 580223.5, "S", -1), ("04", 142842.9, 580223.4, "S", 1)]),
    "142808-580138": (48.2, [("04", 142797.7, 580143.3, "S", -1), ("04", 142800.5, 580150.7, "S", -1), ("04", 142809.8, 580152.1, "S", 1)]),
    "142929-580204": (29.5, [("04", 142916.3, 580212.5, "S", 1), ("04", 142929.9, 580216.4, "S", -1), ("04", 142937.8, 580214.4, "S", -1)]),
    "142968-580227": (31, [("05", 142948.6, 580223.0, "E", 1), ("05", 142959.2, 580233.6, "S", -1), ("05", 142966.2, 580242.2, "S", -1),
        ("03", 142983.0, 580242.6, "S", 0)]),
    "143016-580209": (31.5, [("05", 142997.5, 580196.6, "E", 1), ("05", 143007.7, 580215.5, "S", -1), ("01", 143016.2, 580223.3, "S", 0),
        ("05", 143025.3, 580227.8, "W", 1)]),
    "143053-580219": (33.1, [("03", 143037.8, 580205.5, "E", 0), ("04", 143046.5, 580224.6, "S", -1), ("01", 143054.4, 580234.3, "S", 0),
        ("05", 143062.9, 580233.3, "S", -1)]),
    "142910-579877": (36.5, [("04", 142891.8, 579870.7, "S", 1), ("04", 142897.7, 579883.9, "S", 1), ("04", 142912.3, 579886.8, "S", -1),
        ("04", 142921.0, 579895.2, "S", -1)]),
    "142933-579857": (32.2, [("04", 142916.9, 579855.8, "S", 1), ("04", 142927.6, 579863.0, "S", -1), ("04", 142930.5, 579870.5, "S", -1),
        ("04", 142937.9, 579874.9, "S", -1)]),
    "142980-579869": (34.7, [("04", 142963.9, 579860.6, "E", -1), ("04", 142967.2, 579875.5, "S", 1), ("04", 142978.6, 579881.2, "S", 1),
        ("04", 142993.5, 579880.4, "W", 1)]),
    "142959-579891": (36.1, [("05", 142944.8, 579888.9, "S", 1), ("05", 142973.9, 579902.3, "W", -1)]),
}
for i, c in (("142972-579787", (142963.90, 579786.67)), ("142992-579793", (142983.49, 579792.90)), ("143011-579799", (143002.98, 579798.58)),
             ("143030-579806", (143021.93, 579805.38))):              # two in front of each house, about 4 m from its ends, nudged half a metre to the photo
    SAFE_ROOMS[i] = (33.3, [("08", *frame(c, 33.3)(x, x, 11.15, 11.15)[0], "N", 0) for x in (4.5, 11.2)])
# The thirteen homes of 1992 and 1994 (requests 920226 and 940186), Guy's yes on 26 December 2026. The homes themselves were moved 0.2 to 1.8 m on
# 27 December, ridges and eaves onto the roofs of the 2023 photo, where a roof leans 0.2 m west per metre of height here (taken off, for the rooms too).
SAFE_ROOMS.update({
    "142870-580246": (30, [("05", 142860.5, 580239.3, "E", 1), ("03", 142884.9, 580248.8, "W", 0)]),
    "142896-580265": (30, [("03", 142889.4, 580251.8, "E", 0), ("05", 142909.4, 580269.1, "W", 1)]),
    "142921-580286": (29, [("04", 142927.6, 580297.1, "S", -1), ("05", 142914.2, 580272.4, "E", -1)]),
    "142900-580227": (31, [("05", 142888.5, 580221.6, "E", 1), ("05", 142913.7, 580232.3, "W", -1)]),
    "142934-580239": (31, [("05", 142922.4, 580233.2, "E", 1), ("03", 142942.9, 580249.7, "W", 0)]),
    "142959-580262": (30.5, [("05", 142950.7, 580251.4, "E", -1), ("05", 142972.1, 580268.4, "W", -1)]),
    "143005-580299": (31, [("03", 142993.5, 580297.4, "E", 0), ("04", 143010.1, 580294.7, "N", -1)]),
    "143044-580325": (31, [("03", 143052.3, 580334.4, "W", 0)]),
    "143068-580327": (30, [("03", 143060.3, 580321.6, "E", 0), ("01", 143077.1, 580336.6, "W", 0)]),
    "143005-580264": (30, [("03", 142998.4, 580254.5, "E", 0), ("03", 143014.5, 580269.6, "W", 0)]),
    "143030-580265": (30.5, [("03", 143023.2, 580255.1, "E", 0), ("03", 143043.2, 580265.0, "W", 0)]),
    "143051-580280": (30, [("04", 143048.6, 580288.1, "S", 1)]),
    "143068-580294": (31, [("04", 143067.9, 580279.1, "N", 1), ("01", 143080.8, 580295.8, "W", 0)]),
})
UNSEEN = "142929-580204", "142840-580210", "142808-580138", "143044-580325", "143051-580280"             # one more room on the plan, under trees or unclear on the photo
for b in BUILDINGS:
    i = b["id"][len(OWN):]
    if i in SAFE_ROOMS:
        turn, rooms = SAFE_ROOMS[i]
        file, year = ("20100441", 2010) if i == "142959-579891" else ("20090226", 2009)
        n = sum(1 + (r[0] == "04D") for r in rooms)
        b["core"] = len(b["f"])                                        # the point of the model stays the middle of the house itself
        for r in rooms:
            q = safe2009(*r[:3], turn, *r[3:])
            b["f"] = b["f"] + q
            b["area"] += sum(math.prod(SAFE_KINDS[r[0]][k:k + 2]) for k in (0, 2))
        b["area"] = round(b["area"])
        b.setdefault("tik2", file)                                     # the homes of 940186 keep the plan of 1984 there; the card names this one
        b["more"] = b["more"].replace(LATER, "").replace("  ", " ").strip() + " " + (
            f"{['', 'הממ״ד שנוסף לבית הוא', 'שני הממ״דים שנוספו לבית הם', 'שלושת הממ״דים שנוספו לבית הם', 'ארבעת הממ״דים שנוספו לבית הם'][n]} מתוכנית היתר {file} משנת {year}: המידות והגובה לפי התוכנית, והמיקום לפי התצלום. "
            + ("ממ״ד נוסף שמופיע בתוכנית לא נראה בבירור בתצלום, ולכן לא מוצג. " if i in UNSEEN else "")
            + ("אחד מהם עומד קרוב יותר לבית מאשר בתוכנית. " if i == "143053-580219" else "")
            + "תוספות אחרות לבית לא מוצגות, ולכן " + ("הממ״ד עשוי להיראות" if n == 1 else "יש ממ״דים שנראים") + " כאן נפרד" + ("" if n == 1 else "ים") + " ממנו.")


# Wings of 1994 (requests 940185 and 940187), added on 26 December 2026 with Guy's approval to ten long houses. Written: rooms of 4.00 x 6.00 under a
# single slope from 3.25 at the outer wall to 4.10 towards the house, a passage 1.50 deep, 2.70 high. Only wings whose roof is seen on the 2023
# photo and has about the plan's size, each where it is seen. Not built, hidden, or built otherwise: 142857-580185 and 142959-579891 (none), and
# some wings of the others. x and y are the house's own (pair1977, row1974); high names the side of the room that is 4.10.
def wing1994(at, room, link, high):
    x0, x1, y0, y1 = room
    f, n = [("ground", 0, 2.6, at(*room)), ("ground", 0, 2.7, at(*link))], 4
    for i in range(n):
        t = 3.25 + .85 * ((i + .5) / n if high in "SE" else 1 - (i + .5) / n)
        f.append(("roof", 2.6, t, at(x0, x1, y0 + (y1 - y0) * i / n, y0 + (y1 - y0) * (i + 1) / n) if high in "SN"
                  else at(x0 + (x1 - x0) * i / n, x0 + (x1 - x0) * (i + 1) / n, y0, y1)))
    return f


def wing1994b(at):
    """The back wing of 940185: two rooms in a step under one gable, 3.25 at the outer walls, 4.10 between the rooms. Built like this at 142933-579857."""
    f = [("ground", 0, 2.6, at(17, 20.8, -5.42, -2.67)), ("ground", 0, 2.6, at(17, 21.8, -2.67, .58)), ("ground", 0, 2.7, at(17, 20.35, .58, 2.2))]
    for i in range(3):
        f += [("roof", 2.6, 3.25 + .85 * (i + .5) / 3, at(17, 20.8, -5.42 + 2.75 * i / 3, -5.42 + 2.75 * (i + 1) / 3)),
              ("roof", 2.6, 4.1 - .85 * (i + .5) / 3, at(17, 21.8, -2.67 + 3.25 * i / 3, -2.67 + 3.25 * (i + 1) / 3))]
    return f


WINGS = {   # the house's frame; its wings: room, passage, high side
    "143053-580219": (((143040.25, 580212.65), 33.1), [((8.6, 13.05, -5, -1.5), (9.05, 13.05, -1.5, 0), "S"), ((18.2, 22.77, -8.3, -4.3), (18.2, 21, -4.3, -2.8), "S")]),
    "143016-580209": (((143003.15, 580202.45), 31.5), [((7.05, 13.05, -5.5, -1.5), (9.05, 13.05, -1.5, 0), "S"), ((16.77, 22.77, -8.6, -4.6), (16.77, 21, -4.6, -3.1), "S")]),
    "142968-580227": (((142955.05, 580221.15), 31), [((7.05, 13.05, -5.5, -1.5), (9.05, 13.05, -1.5, 0), "S"), ((14.62, 20.5, -8.6, -4.6), (14.62, 18.7, -4.6, -3.1), "S"),
                       ((31.5, 35.5, -1.75, 4.25), (29.22, 31.5, -1.75, 2.4), "W")]),
    "142929-580204": (((142914.3, 580200.05), 29.5), [((6.65, 12.65, -6.4, -2.4), (8.4, 12.65, -2.4, 0), "S"), ((16.17, 22.17, -3, 1), (16.17, 20.17, 1, 2.5), "S"),
                       ((30.4, 34.4, 2.4, 8.4), (29.22, 30.4, 2.5, 6.6), "W")]),
    "142840-580210": (((142829.0, 580200.45), 46.9), [((7.05, 13.05, -5.5, -1.5), (9.05, 13.05, -1.5, 0), "S"), ((16.77, 22.77, -8.3, -4.3), (16.77, 21, -4.3, -2.8), "S")]),
    "142819-580176": (((142808.15, 580166.17), 46.2), [((7.05, 13.05, -5.5, -1.5), (9.05, 13.05, -1.5, 0), "S"), ((16.3, 22.3, -8.6, -4.6), (16.3, 20.5, -4.6, -3.1), "S"),
                       ((-5.9, -1.9, 1.2, 7.2), (-1.9, 0, 1.2, 5.4), "E")]),
    "142808-580138": (((142796.52, 580128.55), 48.2), [((7.05, 13.05, -5.5, -1.5), (9.05, 13.05, -1.5, 0), "S"), ((17.2, 22.77, -8.3, -4.3), (17.2, 21, -4.3, -2.8), "S")]),
    "142980-579869": (((142964.85, 579864.05), 34.7), [((7.35, 13.35, -5.5, -1.5), (9.1, 13.35, -1.5, 0), "S"), ((16.17, 22.17, -2.5, 1.5), (16.17, 20.17, 1.5, 3), "S")]),
    "142910-579877": (((142897.12, 579871.04), 36.5), [((-6.9, -2.9, 0, 6), (-2.9, 0, 0, 4.2), "E")]),
    "142933-579857": (((142918.6, 579852.7), 32.2), None),
}
for b in BUILDINGS:
    i = b["id"][len(OWN):]
    if i in WINGS:
        (c, a), w = WINGS[i]
        at, plan = frame(c, a), "940185" if i == "142910-579877" else "940187"
        b["f"] = b["f"] + (sum((wing1994(at, *r) for r in w), []) if w else wing1994b(at))
        box = lambda r: (r[1] - r[0]) * (r[3] - r[2])
        b["area"] = round(b["area"] + (sum(box(r[0]) + box(r[1]) for r in w) if w else 31.5))
        n = len(w or [0])
        old = "תוספות אחרות לבית לא מוצגות, ולכן יש ממ״דים שנראים כאן נפרדים ממנו."
        assert old in b["more"]
        b["more"] = b["more"].replace(old, (
            {1: "האגף שנוסף לבית הוא", 2: "שני האגפים שנוספו לבית הם", 3: "שלושת האגפים שנוספו לבית הם"}[n] + f" מתוכנית היתר {plan} משנת 1994: המידות והגבהים לפי התוכנית, והמיקום לפי התצלום. "
            + ("האגף נבנה בצורה שמופיעה בתוכנית היתר 940185, ולכן הוא מוצג לפיה. " if not w else "")
            + "תוספות שלא נראות בבירור בתצלום, או שנבנו אחרת מהתוכנית, לא מוצגות."))
    elif i == "142972-579985":                                         # request 20150762: a bedroom at each end, roof edge 3.20 (written)
        at = frame((142960.4, 579981.1), 36.9)
        b["core"] = len(b["f"])
        b["f"] = b["f"] + [("ground", 0, 3.2, at(*r)) for r in ((-4.33, 0, 2.19, 5.3), (-4.33, -1.33, 5.3, 6.75), (21.86, 26.19, 2.19, 5.3), (23.19, 26.19, 5.3, 6.75))]
        b["area"], b["tik2"] = b["area"] + 36, "20150762"
        assert "האגפים שנוספו אחר כך לא מוצגים." in b["more"]
        b["more"] = b["more"].replace("האגפים שנוספו אחר כך לא מוצגים.", "שני החדרים שבקצוות הם מתוכנית היתר 20150762 משנת 2015. מצללות ומחסנים שליד המבנה לא מוצגים.")


# Buildings with no plan that gives a height (Guy, 2026-12-26: model the hundred that were left, the card saying so). Shape and place are
# those of the roof on the 2023 photo, measured in a frame turned to the building: a point of the new Israeli grid, the turn, and
# F(west, east, south, north, top[, own turn]) flat, X / Y(west, east, south, north, eave, top, ridge[, own turn]) a gable along x / y.
# LIKE: the height is that of a building of the same kind here which has a plan (its request). SHADE: from the shadow. The dark band
# north of a roof edge, measured on 25 buildings with plans: .68 of the height for a north wall, .55 where the wall is turned 30 degrees
# to the west, .3 to .35 for the rows of the west (turned 35 degrees to the east), and in the strip of another photo west of
# x = 142818 .4 on the west side. It misses by up to half a metre as a rule, 1.3 at the worst. A shadow lost in a tree, a neighbour
# or clutter gives nothing, and the building is left out (LEFT in docs/nir-oz-models.md).
GIS = "https://mg1.gis-net.co.il/NegevMaaraviGis/"
F = lambda *p: ("f", *p)
X = lambda *p: ("x", *p)
Y = lambda *p: ("y", *p)


# In two patches the 2023 photo itself is stretched: there the committee's outlines and the photo of 2025 agree with each other against it.
# Metres to add, by the building's point
STRETCH = {(142785, 580061): (-2.5, -1), (142773, 580024): (-2.5, -.4), (142773, 579974): (-2.5, 0), (142764, 580032): (-2, 0),
           (143037, 579948): (3, -2.5), (143045, 579958): (2.5, -2), (143060, 579966): (1.5, -1), (143010, 579901): (2, -1),
           (142997, 579972): (1.5, -1.5), (143096, 579972): (1.5, -1), (143095, 579944): (1.5, -.5)}


def roofs(e, n, turn, parts, low=-.2, k=4):
    """The parts as floors. In the east and the north a roof lies .3 m west of its place for each metre of height; undone here"""
    lean = .3 if (e > 143110 or n > 580450) and e != 142805 else 0
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    f = []
    for q, x0, x1, y0, y1, h, *o in parts:
        top, ridge = (h, 0) if q == "f" else o[:2]
        t = math.radians((o[0:1] if q == "f" else o[2:3] or [0])[0] if o else 0)
        mx, my, C, Z = (x0 + x1) / 2, (y0 + y1) / 2, math.cos(t), math.sin(t)

        def put(a0, a1, b0, b1, z):
            r = []
            for x, y in ((a0, b0), (a1, b0), (a1, b1), (a0, b1)):
                u, v = mx + (x - mx) * C - (y - my) * Z, my + (x - mx) * Z + (y - my) * C
                r.append([e + u * c - v * s + lean * z, n + u * s + v * c])
            return r
        if q == "f":
            f.append(("ground", low, h, put(x0, x1, y0, y1, h)))
            continue
        i = .4                                                     # the walls stand back from the eaves
        f.append(("ground", low, h, put(x0, x1, y0 + i, y1 - i, h) if q == "x" else put(x0 + i, x1 - i, y0, y1, h)))
        for a in ((y0, y1) if q == "x" else (x0, x1)):
            for j in range(k):
                u, v = sorted((a + (ridge - a) * j / k, a + (ridge - a) * (j + 1) / k))
                z = h + (top - h) * (j + 1) / k
                f.append(("roof", h - .1, z, put(x0, x1, u, v, h) if q == "x" else put(u, v, y0, y1, h)))
    return f


UNPLANNED = "הגובה משוער. "
SHADOW = UNPLANNED + "הוא חושב מאורך הצל, והטעות יכולה להגיע למטר ויותר. "
TREES = "חלק מהמבנה מוסתר בעצים והושלם לפי הקווים שנראים ולפי מפת הוועדה. "
COVERS = "פרגולות, סככות ותוספות קלות שצמודות למבנה לא מוצגות."
KINDS = {  # request: what the like building is, and what was taken from it
    "690126": "המבנה דומה לשורת בתים ותיקה עם גג שטוח שיש לה תוכנית מ-1969, וממנה נלקח הגובה. ",
    "740058": "המבנה דומה לשורת בתים עם גג משופע נמוך שיש לה תוכנית מ-1974, וממנה נלקחו גובה המרזב ושיפוע הגג. ",
    "710045": "הגובה נלקח מבית ילדים שכן עם גג שטוח, שיש לו תוכנית מ-1971. ",
    "770163": "הגובה ושיפוע הגג נלקחו מבית ילדים שכן עם גג אדום רחב, שיש לו תוכנית מ-1977. ",
    "20101259": "הגובה נלקח מבתים שכנים עם גג שטוח, שיש להם תוכנית מ-2010. גובה החדרים הנמוכים חושב מהצל. "}
R69, R74, K71, K77, F10 = "690126", "740058", "710045", "770163", "20101259"
LIKE = [
    # the long flat rows of 1969: rooms 2.98, the rooms added on the north 3.24
    (142934, 580178, 37.4, R69, [F(-11, 10.5, -2.5, 4.4, 2.98), F(-8.4, -1.3, 4.4, 9, 3.24), F(3, 9.2, 4.4, 8.6, 3.24)], "T"),
    (142968, 580144, 30.1, R69, [F(-12.3, 11.6, -3, 2.9, 2.98), F(-12.3, -8.7, 2.9, 6.3, 3.24), F(-2.5, 1.9, 2.9, 7.4, 3.24), F(8, 11.6, 2.9, 7.2, 3.24)], "T"),
    (142992, 580130, 31.4, R69, [F(-11.8, 12.2, -3, 3.4, 2.98), F(-11.6, -8, 3.4, 6.9, 3.24), F(-1.8, 2.6, 3.4, 8.2, 3.24), F(8.7, 12.2, 3.4, 7, 3.24)], "T"),
    (143017, 580120, 37.3, R69, [F(-9.2, 13, -3.6, 2.7, 2.98, -3), F(1.2, 5.8, 2.7, 7, 3.24)], "T"),
    (142878, 580090, 42.3, R69, [F(-10.2, 16.2, -1.7, 4.2, 2.98, -7.5), F(-6.5, .1, 5.6, 10.8, 3.24, -7.5), F(6.3, 13.1, 3.9, 9.1, 3.24, -6)], ""),
    (142886, 580068, 34.6, R69, [F(-9.5, 19, -2.1, 3.8, 2.98, -2), F(11.7, 16.3, 3.6, 8.4, 3.24)], "T"),
    (142829, 580080, 36.8, R69, [F(-9.9, 18, -2.4, 4.2, 2.98), F(-5.6, 1.1, 4.2, 9.1, 3.24), F(6, 14.2, 4.2, 9.1, 3.24)], "T"),
    (142834, 580114, 38.6, R69, [F(-12, 10.7, -2.9, 3.3, 2.98), F(-7.5, -1, 3.3, 8.7, 3.24)], "T"),
    (142837, 580057, 34.8, R69, [F(-12.7, 11.5, -1.2, 5.2, 2.98), F(-6, 5, -6.5, -1.2, 2.98)], "T"),
    (143000, 580012, 33.4, R69, [F(-11.5, 12.3, -3.3, 3.4, 2.98), F(-6.1, 6.4, -7.4, -3.3, 2.98), F(12.3, 16, -.6, 2.8, 2.98), F(-8, -4.1, 3.4, 8.8, 3.24), F(-1.5, 2.4, 3.4, 8.8, 3.24), F(4.8, 8.4, 3.4, 8.2, 3.24)], "T"),
    (143024, 579992, 20.1, R69, [F(-6, 9.3, -1.9, 4.2, 2.98, 14)], "T"),
    # the flat children's houses of 1971
    (142933, 580117, 34.6, K71, [F(-10.3, 8.9, -5.8, 6.2, 3.1)], "T"),
    (142964, 580102, 34.7, K71, [F(-6.7, 6.8, -6, 5.6, 3.1, -4)], "T"),
    (142993, 580087, 34.8, K71, [F(-9, 7.7, -1.9, 7.2, 3.1), F(2.3, 7.6, -8.3, -1.9, 3.1)], "T"),
    (142962, 580030, 30.9, K71, [F(-7.3, 6.1, -4.9, 7.5, 3.1), F(6.1, 10.7, -3.7, 3.9, 3.1), F(-6.5, 3, -8, -4.9, 3.1)], "T"),
    # rows with a low gable, as in 1974
    (142970, 580199, 34, R74, [X(-13, 9.2, -4.9, 2.2, 2.7, 3.5, -.2), F(-11.4, -4.7, 2.2, 7.8, 2.7), F(-.1, 5, 2.2, 6.8, 2.7)], "T"),
    (142948, 580162, 36.6, R74, [X(-13, 11, -4.8, 2.3, 2.7, 3.5, .3, -3), F(5.1, 8.8, 2, 7, 2.7)], ""),
    (143010, 580162, 35.3, R74, [X(-12, 12, -4.2, 3.7, 2.7, 3.6, 1.4, -2), F(-7.2, -2.9, 4.2, 9.8, 2.7), F(4.3, 8.4, 3.6, 9, 2.7)], ""),
    (143035, 580148, 30, R74, [X(-13, 11.2, -1.7, 5, 2.7, 3.5, 2.8, 2)], "T"),
    (142983, 580175, 32.5, R74, [X(-11.5, 11.5, -3.9, 3.6, 2.7, 3.5, 1.4), F(-8.2, -1.4, 3.6, 9, 2.7), F(3, 9.2, 3.6, 8.2, 2.7)], "T"),
    (142888, 580153, 34, R74, [X(-12.9, 15, -4, 4.1, 2.7, 3.6, .7, 2), F(13, 16.6, 4.6, 8.4, 2.7), F(-8.8, -1.8, 3.8, 8.6, 2.7)], "T"),
    (142896, 580130, 39, R74, [X(-16.5, 6.6, -3.2, 4.3, 2.7, 3.5, .9, -6), F(-12, -5.5, 4.8, 10.4, 2.7, -3)], "T"),
    (142946, 579951, 35.2, R74, [X(-14, 13.2, -5, 3.3, 2.7, 3.6, -.2), F(-.5, 13, 3.3, 7, 2.7)], "T"),
    (142921, 579911, 35.4, R74, [X(-13.8, 14.3, -2.8, 5.2, 2.7, 3.6, 1.4), F(-5.8, -2, 5.2, 10.4, 2.7), F(2.3, 6, 5.2, 10.1, 2.7)], ""),
    (142970, 579938, 29.4, R74, [X(-20.4, 10.8, -4.6, 3.2, 2.7, 3.6, -.6, 4.8), F(-11.1, -5, 2.8, 8, 2.7, 4), F(-11.6, -6.5, 8, 13.8, 2.7), F(-3, 2.2, 3.4, 10.2, 2.7, 4), F(-3.9, .2, 10.2, 15.2, 2.7), F(11.2, 16.2, -2, 4.2, 2.7, 2), F(10.1, 16.2, 4.2, 8, 2.7)], ""),
    # wide tiled roofs, as the children's house of 1977
    (142997, 579972, 38.7, K77, [X(-7.3, 5.8, -3.6, 6.1, 2.8, 4.2, 1.3), F(6.1, 9.9, -3.2, 3.1, 2.8)], ""),
    (142901, 579969, 31.6, K77, [X(-14.3, 6.6, -6.2, 6.5, 2.8, 4.5, .3), X(6.6, 12.5, -6.2, 1.8, 2.8, 4.05, -1.9)], "T"),
    # flat houses, as in 2010
    (142876, 579799, -8, F10, [F(-5, 9.1, -4.4, 3.2, 3.0, -7), F(-2.7, 2.9, 4.3, 7, 2.5, -6), F(-9.6, -6.2, -2.8, 1.8, 2.4, -7)], ""),
    (142903, 579792, 0, F10, [F(-8.3, 5.2, -4.1, 3.6, 3.0, -7), F(-3.4, 3.1, 3.6, 7.1, 2.5, -6)], ""),
    (142923, 579789, 0, F10, [F(-6.2, 7.8, -4.8, 2.9, 3.0, -2), F(-7.1, 1.1, 3, 6.7, 2.5), F(-10.2, -7.2, 0, 3.3, 2.4)], ""),
]
SHADE = [
    (142933, 581132, -2.5, [F(-5.4, -3.1, -1.5, 8.9, 2.6), F(-.7, 2.9, -2.2, 3.7, 2.5)], ""),
    (142956, 581180, 27.2, [F(-6.5, -2.5, -.7, 6.4, 2.3, 2), F(-2.6, -.7, 4.8, 7, 2.3)], ""),
    (142910, 580977, -20, [F(-3.3, -.3, -4.8, 1.6, 2.3)], ""),
    (142805, 580903, -3.7, [F(-5.4, 6.6, -19.2, 31.3, 3.5)], "W"),
    (143055, 580915, -7.4, [Y(-5.9, 6.2, -21.9, 18.1, 2.9, 4.2, .2)], "R"),
    (142861, 580846, 1.4, [F(-7.1, 1.6, -8.4, 7.9, 4, -.6)], ""),
    (142924, 580846, 3.7, [F(-6.6, 2.4, -8.1, 8.2, 4.3, -2.5)], ""),
    (142861, 580818, .5, [F(-6.8, 1.7, -14.8, 15.7, 4.1, -.4)], ""),
    (142926, 580818, .8, [F(-8.5, .4, -15.5, 16, 4.1, -.6)], ""),
    (142991, 580869, -7.3, [F(-9, 6.7, -4.9, 4.2, 4.3)], ""),
    (143024, 580866, -7.4, [F(-17.2, 13.9, -6.2, 3, 4.3)], ""),
    (142983, 580806, -8.5, [F(-9.7, 6.3, -5.9, 3.1, 6.4)], ""),
    (143014, 580801, -7.5, [F(-16.3, 15.1, -4.9, 4.3, 6.3)], ""),
    (143035, 580730, -.2, [F(-8.5, 6.4, -16.8, 9.2, 9)], ""),
    (143232, 580547, .5, [F(-13.1, -5.4, -7.4, 4.7, 2.8), F(-5.4, 9.2, -7.4, 4.5, 2.8)], ""),
    (143084, 580477, -.2, [F(-8.7, 6.4, -4, 10.4, 2.6), F(-8.5, 2.2, -8, -4, 2.6), F(-3, 2.2, -14, -8, 2.6)], ""),
    (143106, 580470, -.2, [F(-7.5, 7, -6.5, 2.4, 3.6)], "T"),
    (142852, 580398, -5.6, [F(-3.4, 1.4, -2.2, 1, 2.8)], ""),
    (142857, 580403, -9.5, [F(-2.4, 1.1, -3, .6, 2.8, 2)], ""),
    (143226, 580356, 0, [F(-7.2, 1.4, -3.6, 3.7, 3.8), F(-5.5, 1.9, 4, 8, 3.8)], ""),
    (143174, 580234, -1.6, [F(-3.7, 3.3, -5.2, 3.4, 2.2, -3)], "T"),
    (143215, 580234, .5, [F(-4.7, .5, -2, 4.4, 3.3), F(-4.5, .5, -6, -2, 2.7), F(.5, 4, -6.1, -2, 2.7)], "T"),
    (143323, 580274, -1.3, [F(-4.8, 2.3, -4, 2.4, 3.3, 3)], ""),
    (143336, 580275, -2.9, [F(-5.2, 3.9, -7, 6, 3.1)], ""),
    (143100, 580188, 0, [F(-4.5, 3.5, -2.7, 1.8, 2.2, -47)], ""),
    (143176, 580180, 0, [F(-2.5, 2, -4, 3.9, 2.6)], ""),
    (143177, 580194, 1.8, [F(-4.4, 2.6, -9.7, 7, 2.6)], "T"),
    (143178, 580168, 2.8, [F(-4.5, 2.7, -9.5, 6.9, 2.6)], ""),
    (143178, 580152, 1.2, [F(-3.9, 2.7, -5.4, 3.4, 2.6)], ""),
    (143174, 580125, -3.2, [F(-7, 5.4, -5.1, 3, 3.2)], ""),
    (143327, 580129, -1.5, [F(-15.4, 15, -9, 8.7, 4.3)], ""),
    (143414, 580155, -2.1, [F(-21.3, 18.7, -9.8, 8.2, 4.3)], ""),
    (142785, 580061, -4.3, [Y(-5.7, 4.8, -5.1, 6.7, 3, 4, .3)], "WR"),
    (143231, 580075, -31, [F(-4.7, 1.1, -21, 19.6, 3.4), F(1.1, 6, -21, 15.2, 3)], "T"),
    (143270, 580080, -29, [F(-7.7, 8.7, -11.5, 9.9, 3.1)], ""),
    (142764, 580032, -3.4, [F(-3.5, 3.1, -2.6, 3.7, 3.2), F(-.7, 2.8, 3.7, 6.6, 3.2)], "W"),
    (142773, 580024, -1.5, [F(-2.5, 7.4, -5.3, 3, 4), F(2.2, 7.2, 3, 7, 4)], "W"),
    (142773, 579974, 6.5, [F(1, 4.6, -6.4, 6.7, 3.5, -2)], "W"),
    (143173, 580018, 0, [F(-1.3, 6.2, -8.3, 3.9, 2.4), F(6.2, 9, -2.5, 3.9, 2.4), F(6.3, 9.9, -5.6, -2.5, 2.4)], "T"),
    (143364, 579994, -33.8, [Y(-7.6, 6.3, -10.3, 8.4, 3.3, 4.2, -2.2, 4)], "R"),
    (143037, 579948, 36.1, [X(-4.6, 3.2, .7, 7.1, 2.6, 3.2, 5, -2)], "R"),
    (143045, 579958, 30, [X(-4, 4, -3.8, 2.2, 2.6, 3.2, .7)], "R"),
    (143060, 579966, 31, [F(-7, 5.6, -2.6, 4, 2.5)], ""),
    (143096, 579972, 0, [X(-3.1, 3.8, -5.3, 3, 2.5, 3.2, .1)], "R"),
    (143095, 579944, 26.3, [X(-4.6, 16, -2, 6.2, 2.8, 3.6, 3, 1.5), F(-15.2, -4.9, -4.8, 3.6, 2.8), F(-11.4, -7, -8.7, -4.8, 2.8)], "TR"),
    (143150, 579946, 2.5, [F(-5.5, 5.5, -9, 9, 4)], "H"),
    (143378, 579942, -31.7, [F(-7.9, 2.6, -15.5, 14.5, 2.8), F(-4.2, 2.6, 14.5, 17.5, 2.8)], "T"),
    (142859, 579871, -36.7, [F(-3.2, .3, 3.3, 5.9, 2.8), F(-2.3, 3.7, -3.5, 3.3, 2.8)], "T"),
    (142873, 579921, 33.2, [Y(-7, 2.7, -3.2, 4.9, 3.1, 4, -2.3), F(2.8, 8.4, -3.3, 5, 2.8)], "R"),
    (142994, 579924, 33.7, [F(-7.9, 7.8, -2.8, 4, 3.2)], "T"),
    (143010, 579901, 30.7, [X(-9.9, 5.8, -1.7, 5, 2.8, 3.4, 3.2)], "R"),
    (143019, 579883, 30.7, [X(-8.4, 7.3, -6.3, 0, 2.8, 3.4, -1.8)], "TR"),
    (143364, 579899, -27.6, [F(-7.6, -2.8, -4.4, 8.9, 2.7), F(-2.8, 2, -7.4, 3.3, 2.7)], "T"),
    (143381, 579899, -9.4, [F(-3.8, 2.3, -5, 6.1, 3.5)], "T"),
    (143090, 579844, 30.1, [F(-6.3, 0, -7.3, 3, 2.6, 3)], "T"),
    (143006, 579690, 20.6, [F(-10.6, 9.6, -6.5, 8.2, 6.4)], ""),
    (143280, 579727, -.3, [F(-4.1, 1.8, -9.8, 10, 3.4, -.8)], ""),
    (143296, 579708, -2.7, [F(-3.9, 2.8, -3, 3, 2.6)], ""),
    (143286, 579709, -2.7, [F(-3.4, 2.8, -2.8, 3.3, 2.9)], ""),
    (143304, 579708, -2.7, [F(-3.7, 3.5, -3.8, 3.4, 2.8)], ""),
    (143315, 580272, -1.3, [F(-3.1, -.8, -.2, 5.6, 2.6), F(-.8, 2.4, -6.9, 6.1, 2.6)], ""),
]


def unplanned(e, n, turn, like, parts, marks):
    a, c = STRETCH.get((e, n), (0, 0))
    f = roofs(e + a, n + c, turn, parts)
    more = (UNPLANNED + KINDS[like]) if like else SHADOW
    if any(p[0] == "f" for p in parts) and not like:
        more += "הגג מוצג שטוח. "
    if "R" in marks:
        more += "גובה הרכס לא נמדד, והוא לפי השיפוע המקובל בגגות אחרים בקיבוץ. "
    if "H" in marks:
        more += "זה האגף המזרחי של מבנה גדול. באגפים האחרים הצל לא ברור, והם לא מוצגים. "
    if "T" in marks:
        more += TREES
    area = sum(abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, r[1:] + r[:1]))) / 2 for q, _, _, r in f if q == "ground")
    return {"id": f"{OWN}{e}-{n}", "name": HOUSE, "file": "", "like": like, "year": None, "area": round(area), "era": "oct7", "lift": .15, "f": f, "more": more + COVERS}


BUILDINGS += [unplanned(*b) for b in LIKE] + [unplanned(e, n, t, None, p, m) for e, n, t, p, m in SHADE]
# the southern greenhouse: thirteen spans from south to north. The gutter from the shadow of the one span still covered, the arch as in 20120243
HOOPS = [[143336.5, 580414], [143341.3, 580549.6], [143382.8, 580549.2], [143378, 580414]]
BUILDINGS += [{"id": OWN + "143360-580482", "name": "חממה, קיבוץ ניר עוז", "file": "", "like": None, "year": None, "area": 5700, "era": "oct7", "lift": .15,
               "f": greenhouse(HOOPS, 13, 2.9, 4.35),
               "more": SHADOW + "גובה הקשתות הוא לפי חממות אחרות בקיבוץ, והגג המקומר מוצג במדרגות. בתצלום מ-2023 נראה שלד של חממה, ורק מפתח אחד מכוסה."}]


# The dairy's milking parlour and treatment shed: they stand on the 2023 photo in another shape than in 20110835, and the map of 20240569 gives no
# heights. Shadows: .64 of the height here, by the north edge of the tool shed beside them (7.82). Roofs rise 15% as on the sheds of 20240569.
def parlour():
    at = grid(144201.4, 581346, (.9171, -.3987))
    f = [("ground", 0, h, at(*r)) for h, r in ((2.4, (-60.3, -42.9, -13, -8.5)), (2.8, (40.9, 63.8, -10.7, -5.5)), (2.3, (-38.8, -27.1, -12.5, -10)))]
    f += slope(at, -60.3, -43, -8.5, .6, 2.9, 4.3, n=4) + slope(at, -55.2, -43, .6, 11.6, 4.3, 2.7, n=4)
    f += slope(at, -42.8, -23.2, -8.8, .5, 4.7, 6.1, n=4) + slope(at, -42.8, -23.2, .5, 11.3, 6.1, 4.5, n=4)
    return f + slope(at, -23.2, 40.6, -8.8, -.9, 4.7, 5.9, n=4) + slope(at, -23.2, 40.6, -.9, 10.3, 6.3, 4.6, n=4)


def treatment():
    at = grid(144283, 581322.2, (.9184, -.3955))
    f = slope(at, 0, 36.8, 0, 13.7, 4.1, 6.1, wall=False) + slope(at, 0, 36.8, 13.7, 27.4, 6.1, 4.1, wall=False)
    return f + posts(at, (.6, 12.3, 24.1, 36.2), (.6, 26.8), 3.8) + posts(at, (.6, 12.3, 24.1, 36.2), (13.7,), 5.7)


OTHER = "בתוכנית היתר 20110835 הוא מופיע בצורה אחרת. "
PITCH = "שיפוע הגג לא נמדד, והוא לפי הסככות השכנות ברפת. " + STEPS
BUILDINGS += [{"id": OWN + i, "name": n + ", קיבוץ ניר עוז", "file": "", "like": None, "year": None, "area": a, "era": "oct7", "lift": .15, "f": f, "more": SHADOW + OTHER + m + PITCH} for i, n, a, f, m in (
    ("144200-581346", "מכון חליבה", 2110, parlour(), "המבנה מוצג סגור, בלי המכלים שלידו. "),
    ("144294-581302", "סככת רפת", 1010, treatment(), "הסככה פתוחה, ומקום העמודים משוער. "))]


def lnglat(points):
    js = ("import('./static/js/crs.js').then(({CRS})=>{let s='';process.stdin.on('data',d=>s+=d).on('end',()=>"
          "console.log(JSON.stringify(JSON.parse(s).map(p=>CRS.itm.inv(p[0],p[1])))))})")
    return json.loads(subprocess.run(["node", "-e", js], input=json.dumps(points), capture_output=True, text=True, check=True).stdout)


def source(b):
    if b["file"]:
        return {"tik": b["file"], "url": FILE % (b.get("type", 51), b["file"])}
    return {"tik": "", "url": GIS, "noplan": 1, "vol": {
        "asof": "לפי צילום אוויר מ-2023",
        "outline": ["תצלום האוויר של המרכז למיפוי ישראל מ-2023, בהשוואה למפה הפתוחה של הוועדה המקומית נגב מערבי", GIS],
        "heights": [f"גובה של מבנה דומה, לפי תוכנית {b['like']}", FILE % (51, b["like"])] if b["like"]
        else ["חישוב מאורך הצל בצילום האוויר מ-2023, המרכז למיפוי ישראל", "https://www.govmap.gov.il/"]}}


def models(g):
    todo = []
    for b in BUILDINGS:
        pts, own = [p for f in b["f"] for p in f[3]], [p for f in b["f"][:b.get("core")] for p in f[3]]
        todo.append((b, [[(min(p[i] for p in own) + max(p[i] for p in own)) / 2 for i in (0, 1)]] + pts))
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
        yield {"at": [round(lng, 7), round(lat, 7)], "f": fs, "id": b["id"], "name": b["name"], **source(b),
               "year": b["year"], "zero": round(g.h(lng, lat) + b["lift"], 1), "zest": True, "place": "gis", "place_m": 2, "area": [b["area"], None],
               "floors": b.get("storeys", 1), "below": 0, "era": b["era"], **({"tik2": b["tik2"]} if "tik2" in b else {}),
               "more": ("נבנה אחרי 7 באוקטובר 2023. " if b["era"] == "later" and not b["more"].startswith(PERMIT_ONLY) else "") + b["more"]}


def main(ground, data, own=None):
    for b in BUILDINGS:
        h = LATER_PLANS.get(b["id"][len(OWN):], {})
        b.update({k: v for k, v in h.items() if k != "note"})
        b["more"] = h.get("note", "") + b["more"]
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
