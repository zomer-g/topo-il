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

# The rows of ROWS as their roofs lie on the 2023 photo (2026-12-26: the moved outlines were up to 2.5 m off and lacked the later depth):
# a middle, then west, east, south, north and top of every step
SEEN = {
    199: (151598, 592850, [(-11.3, -7.8, -7.5, 0, 2.9), (-7.8, -4.1, -6.6, 4, 2.9), (-4.1, -.4, -6, 4.8, 2.9), (-.4, 2.9, -5.3, 5.5, 2.9), (2.9, 6.6, -4.6, 6.7, 2.9), (6.6, 10.4, -4, 7.5, 2.9)]),
    195: (151627, 592824.5, [(-7.1, -3.5, -6.7, 4.2, 2.9), (-3.5, 0, -6.2, 5, 2.9), (0, 3.7, -5.1, 6, 2.9), (3.7, 7.5, -3.8, 7, 2.9)]),
    201: (151574.5, 592835.5, [(-10.8, 0, -5.5, 4.2, 3.1), (0, 10.6, -4.9, 4.6, 3.5)]),
}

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
    {"file": "880074", "year": 1988, "high": 3.84, "gis": {
        20: (0, [-4.7, 2.3, 9.3], [1.2, 3.1, 5.1, 6.9]), 5: (0, [-3.5, 3.6, 10.5], [1, 3, 4.8, 6.5]),
        7: (0, [-4.2, 2.5, 9.5], [.4, 2.4, 4.4, 6.4]), 181: (0, [-5.5, 1.3, 8.4], [.8, 2.7, 4.5, 6]),
        219: (0, [-4.8, 2, 9.2], [1.5, 3.5, 5.7, 7.3]), 217: (0, [-6, .7, 7.9], [3.3, 5, 6.5, 8.7])},
     "more": "התוכנית היא לתוספת חדר מדרום לכל דירה, והחתך שלה מראה גם את הבתים שהיו קיימים. החלק הצפוני אינו בתוכנית: המקום שלו הוא לפי התצלום מ-2022, והגובה שלו משוער לפי שיפוע הגג."},
]
# A room added on the south of every home, the same in requests 880073, 880074 and 900085, and seen on the photo at all 17 rows.
# From the home's west wall and its south wall: 2.95 to 7.95 m east, 4.1 deep; 2.50 inside is written, the roof measured
ROOM = (2.95, 7.95, 4.1, 2.75, 3.35)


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
        a, b, deep, t0, t1 = ROOM
        room = lambda v0, v1: [at(x0 + a, v0), at(x0 + b, v0), at(x0 + b, v1), at(x0 + a, v1)]
        f.append(("ground", 0, t0, room(-south - deep, -south)))
        for i in range(3):
            f.append(("roof", t0, t0 + (t1 - t0) * (i + .5) / 3, room(-south - deep * (i + 1) / 3, -south - deep * i / 3)))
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


def sloped(corner, turn, walls, roofs, mirror=False, storeys=()):
    """The plan's own metres from the south-west corner of its walls. walls: (x0, y0, x1, y1, top); roofs, falling north or south:
    (x0, x1, y0, height there, y1, height there, bottom), a bottom of None being an overhang 0.25 thick. Slopes are drawn in steps.
    mirror: the plan turned over, its x running west; storeys: the levels of the floors above the ground floor"""
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    m = -1 if mirror else 1
    box = lambda x0, y0, x1, y1: [[corner[0] + m * x * c - y * s, corner[1] + m * x * s + y * c] for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
    f = [("upper" if i else "ground", lo, hi, box(x0, y0, x1, y1)) for x0, y0, x1, y1, t in walls
         for i, (lo, hi) in enumerate(zip((0, *storeys), (*storeys, t)))]
    for x0, x1, y0, h0, y1, h1, b in roofs:
        n = max(1, round(abs(h1 - h0) / .22))
        for i in range(n):
            t = h0 + (h1 - h0) * (i + .5) / n
            f.append(("roof", t - .25 if b is None else b, t, box(x0, y0 + (y1 - y0) * i / n, x1, y0 + (y1 - y0) * (i + 1) / n)))
    return f


def hall(mid, turn, wall, eaves, apex, levels, steps=8):
    """A six-sided hall: walls set back under a wide band, a low rim, and a six-sided pyramid roof drawn in steps.
    wall, eaves: from the middle to the corners; apex: metres east and north of the middle; levels: (band, roof edge, rim, top)"""
    ring = lambda r, q=0: [[mid[0] + apex[0] * q + r * (1 - q) * math.cos(math.radians(turn + a)), mid[1] + apex[1] * q + r * (1 - q) * math.sin(math.radians(turn + a))] for a in range(0, 360, 60)]
    band, edge, rim, top = levels
    out, inn = ring(eaves), ring(eaves - .5)
    f = [("ground", 0, band, ring(wall)), ("upper", band, edge, out)]
    f += [("roof", edge, rim, [out[i], out[(i + 1) % 6], inn[(i + 1) % 6], inn[i]]) for i in range(6)]
    return f + [("roof", edge + (top - edge) * i / steps, edge + (top - edge) * (i + 1) / steps, ring(eaves - .5, (i + .5) / steps)) for i in range(steps)]


def two_sides(boxes):
    """The same boxes on both sides of the house's middle line"""
    return [b for x0, x1, *r in boxes for b in ((x0, x1, *r), (-x1, -x0, *r))]


# Houses built many times from one plan, each set on its own roof on the 2022 photo. The plan's own metres: x along the house, y away
# from the entrance side; `at` gives, for the outline's place in gis.json, where x = y = 0 stands and the turn in degrees.
# Two-family house, 22.34 m long: lengths and the flat roof over the middle rooms (2.90, its rim 3.70) are written, the slopes measured.
PAIR = {
    "walls": [(-11.17, 3.5, 11.17, 8.69, 3.9), (-3.6, 8.69, 3.6, 11.69, 2.75), (3.8, 0, 6.6, 3.5, 3.4), (6.6, 0, 8.67, 1.9, 3.4), (-6.6, 0, -3.8, 3.5, 3.4), (-8.67, 0, -6.6, 1.9, 3.4),
              (-3.8, -.2, 3.8, 3.5, 2.9), (-3.8, -.2, 3.8, 0, 3.7), (-3.8, 0, -3.6, 3.5, 3.7), (3.6, 0, 3.8, 3.5, 3.7)],
    "roofs": [(-11.17, 11.17, 3.5, 6.15, 8.69, 4.15, 3.9), (-3.6, 3.6, 8.69, 4.15, 11.69, 3.0, 2.75), (-3.6, 3.6, 11.69, 3.0, 12.19, 2.8, None)]
             + two_sides([(3.6, 11.17, 8.69, 4.15, 9.19, 3.96, None), (3.8, 8.67, 0, 3.64, 3.5, 5.03, 3.4), (3.8, 8.67, -.5, 3.44, 0, 3.64, None)])}
# Two-family house, 26.16 m long: lengths, ridges 6.28 and 5.35, flat roofs 3.81, slopes 46% and 30% and the open shades' edge 2.51 are written
WEST = {
    "walls": [(-11.2, 2.7, 11.2, 8.72, 3.3), (-2.3, 1.48, 2.3, 2.7, 3.3)] + [(a, y0, b, y1, 3.81) for a, b, y0, y1 in two_sides([(9.94, 13.08, .3, 6.25), (4.71, 9.94, 0, 2.7)])]
             + [(a, 11.6, b, 11.8, 2.4) for a, b in two_sides([(4.9, 5.1), (10.2, 10.4)])],
    "roofs": [(-5.33, 5.33, .9, 4.35, 5.1, 6.28, 3.3), (-5.33, 5.33, 9.3, 4.35, 5.1, 6.28, 3.3)]
             + two_sides([(5.33, 11.7, 2.7, 4.25, 5.1, 5.35, 3.3), (5.33, 11.7, 8.72, 3.69, 5.1, 5.35, 3.3), (5.33, 11.7, 9.3, 3.42, 8.72, 3.69, None), (4.73, 10.57, 8.72, 3.38, 11.95, 2.51, None)])}
# The same house in 2010: ridges 6.50 and 5.65, the eaves 4.60 and 3.80 and the shades' upper edge 3.45 are written; its length 26.29 is drawn as 26.16
WEST_2010 = {
    "walls": WEST["walls"],
    "roofs": [(-5.33, 5.33, .9, 4.6, 5.1, 6.5, 3.3), (-5.33, 5.33, 9.3, 4.6, 5.1, 6.5, 3.3)]
             + two_sides([(5.33, 11.7, 2.7, 4.55, 5.1, 5.65, 3.3), (5.33, 11.7, 8.72, 4.0, 5.1, 5.65, 3.3), (5.33, 11.7, 9.3, 3.8, 8.72, 4.0, None), (4.73, 10.57, 8.72, 3.45, 11.95, 2.51, None)])}
# Two rooms, 7.84 x 6.32 m and 2.60 inside are written, the roof falling away from the entrance is measured
ROOMS = {"walls": [(0, 0, 7.84, 6.32, 2.8), (0, -1, .22, 0, 2.6), (3.82, -1, 4.02, 0, 2.6), (7.62, -1, 7.84, 0, 2.6)],
         "roofs": [(0, 7.84, 0, 4.0, 6.32, 2.95, 2.8), (0, 7.84, 6.32, 2.95, 6.82, 2.87, None), (0, 7.84, -2.55, 2.75, 0, 2.75, None)]}
SAME = [
    {"file": "980451", "year": 1998, "shape": PAIR, "lift": .15, "at": {69: (151789.0, 592524.1, 45.2), 67: (151766.6, 592500.0, 45.2), 39: (151744.3, 592476.9, 45.4), 55: (151798.6, 592507.4, 225.2), 65: (151775.5, 592482.7, 225.2), 59: (151753.6, 592459.6, 225.6), 57: (151825.2, 592473.1, 45.4), 63: (151802.7, 592450.2, 45.2), 61: (151779.5, 592426.3, 45.2), 53: (151854.1, 592477.6, 223.8), 52: (151831.3, 592453.6, 223.3), 64: (151810.2, 592429.9, 223.8), 62: (151784.0, 592408.2, 223.5), 74: (151738.2, 592403.2, 41.1), 60: (151758.2, 592382.3, 222.7)}},
    {"file": "20000111", "year": 2000, "shape": PAIR, "lift": .15, "at": {43: (151846.7, 592583.0, 44.5), 46: (151822.6, 592562.7, 44.5), 42: (151861.1, 592571.2, 224.2), 40: (151842.4, 592547.8, 224.2), 41: (151892.2, 592540.6, 44.2), 56: (151870.8, 592517.5, 44.2), 58: (151906.7, 592530.1, 224.5), 54: (151884.1, 592505.3, 224.5)}},
    {"file": "20000463", "year": 2000, "shape": PAIR, "lift": .15, "at": {68: (151657.7, 592494.7, 358), 38: (151660.0, 592481.3, 201.1)}},
    {"file": "20030231", "year": 2003, "shape": WEST, "lift": .17, "at": {216: (151369.0, 592801.0, 0.4), 3: (151296.4, 592781.4, 180.5), 4: (151330.1, 592782.6, 182.4), 215: (151365.6, 592782.5, 180.9), 0: (151293.0, 592742.1, -1.8), 2: (151328.1, 592742.8, 1.6), 1: (151362.0, 592742.5, 0), 16: (151292.6, 592721.9, 181.5), 15: (151326.5, 592722.2, 181.7), 14: (151360.7, 592722.7, 180.5), 13: (151291.6, 592683.3, 1.3), 12: (151326.8, 592682.7, 1.2), 11: (151291.4, 592663.6, 181.5)}},
    {"file": "20040012", "year": 2004, "shape": WEST, "lift": .17, "at": {233: (151286.9, 592516.9, -0.5), 234: (151319.6, 592517.3, -0.9), 256: (151284.9, 592494.8, 178.1)}},
    {"file": "20101215", "year": 2010, "shape": WEST_2010, "lift": .17, "at": {257: (151319.2, 592494, 179), 258: (151283.2, 592453.2, 0), 259: (151317.2, 592453.4, -0.9), 272: (151315.2, 592430.5, 180.3), 273: (151281.8, 592430.5, 181.7)}},
    # its map has eleven houses; six were matched on the photo
    {"file": "980390", "year": 1998, "shape": ROOMS, "lift": .1, "at": {253: (151372.1, 592472.4, 44), 255: (151380.2, 592478.1, 0), 254: (151389.3, 592479.2, -46), 271: (151371.1, 592462.2, 90), 268: (151348.5, 592446.5, 53), 267: (151348.4, 592435.3, 90)}},
]


def two_walls(boxes):
    return [b for x0, y0, x1, y1, t in boxes for b in ((x0, y0, x1, y1, t), (-x1, y0, -x0, y1, t))]


def prism(corner, turn, parts):
    """Any outline in the plan's own metres from its south-west corner: (kind, bottom, top, points)"""
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    return [(k, lo, hi, [[corner[0] + x * c - y * s, corner[1] + x * s + y * c] for x, y in r]) for k, lo, hi, r in parts]


def rim(ring, lo, hi, w=.2):
    """The low wall round a flat roof, inside the ring (anticlockwise), one piece an edge"""
    out = []
    for a, b in zip(ring, ring[1:] + ring[:1]):
        d = math.dist(a, b)
        n = (-(b[1] - a[1]) / d * w, (b[0] - a[0]) / d * w)
        out.append(("roof", lo, hi, [a, b, (b[0] + n[0], b[1] + n[1]), (a[0] + n[0], a[1] + n[1])]))
    return out


def box(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def arc(x, y, r, a0, a1, n=6):
    return [(x + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)), y + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]


# Two-family house of 2012, 26.40 m long, a room under each roof: lengths, the roofs' levels (6.30, 5.62, 4.61, 4.33, 3.93), the balcony's
# 4.15 and the porches' 2.56 and 2.25 are written. No outline on the committee's map: its own survey map has 21 of them, set on the 2023 photo
NEW_WEST = {
    "walls": [(-2.28, 1.5, 2.28, 8.64, 3.1)] + two_walls([(2.28, 1.98, 4.9, 8.64, 3.1), (4.9, 0, 9.76, 8.64, 3.1), (9.76, .3, 11.27, 8.64, 3.1), (11.27, .3, 13.2, 6.37, 3.1), (2.4, 8.64, 8.25, 11.63, 2.45),
                        (4.78, 0, 9.76, .2, 4.15), (9.76, .3, 13.0, .5, 4.15), (13.0, .3, 13.2, 6.37, 4.15), (11.27, 6.17, 13.0, 6.37, 4.15)]
                       + [(x, y, x + .2, y + .2, t) for x, y, t in ((14.2, 11.6, 2.4), (14.2, 6.6, 2.4), (9.5, -3.4, 2.05), (6.1, -3.4, 2.05), (2.4, -3.4, 2.05))]),
    "roofs": [(-4.78, 4.78, 8.64, 4.87, 5.07, 6.3, 3.1), (-4.78, 4.78, 1.5, 4.87, 5.07, 6.3, 3.1), (-5.37, 5.37, 9.29, 4.61, 8.64, 4.87, None), (-5.37, 5.37, .85, 4.61, 1.5, 4.87, None)]
             + two_sides([(4.78, 11.27, 8.64, 4.19, 5.07, 5.62, 3.1), (4.78, 11.27, 2.47, 4.58, 5.07, 5.62, 3.1), (5.37, 11.87, 9.29, 3.93, 8.64, 4.19, None), (5.37, 11.87, 1.85, 4.33, 2.47, 4.58, None),
                          (1.87, 14.9, 12.17, 2.56, 8.64, 3.65, None), (11.27, 12.5, 6.37, 3.45, 8.64, 3.45, None), (12.5, 13.7, 6.37, 3.1, 8.64, 3.1, None), (13.7, 14.9, 6.37, 2.72, 8.64, 2.72, None),
                          (4.9, 9.93, -3.66, 2.25, 0, 3.36, None), (2.16, 4.9, -3.66, 2.25, .95, 3.63, None)])}
NEW_WEST_AT = {"151237-592751": (151236.9, 592755.2, 183.0), "151198-592722": (151198.4, 592717.3, 2.5), "151237-592723": (151237.5, 592718.9, 1.5), "151197-592691": (151197.6, 592695.1, 172.5), "151237-592685": (151237.2, 592689.5, 173.0), "151196-592662": (151195.2, 592657.6, 352.0), "151235-592656": (151234.5, 592652.1, 352.0), "151195-592621": (151194.3, 592625.1, 186.0), "151235-592624": (151234.2, 592628.4, 185.0), "151194-592592": (151194.8, 592587.8, 6.0), "151234-592596": (151234.5, 592591.4, 5.5), "151193-592560": (151193.8, 592564.5, 172.0), "151233-592555": (151233.5, 592559.0, 171.5), "151191-592532": (151190.7, 592527.4, 352.0), "151231-592526": (151230.7, 592521.7, 351.5), "151191-592490": (151190.2, 592494.2, 186.0), "151230-592494": (151229.9, 592498.0, 184.5), "151190-592462": (151190.1, 592457.3, 5.0), "151230-592465": (151229.9, 592460.9, 4.0), "151189-592430": (151189.1, 592434.1, 176.0), "151228-592428": (151228.6, 592431.8, 177.0)}

# Rows of one-room homes, a unit 7.40 m deep, each a step north of the one before: corner of the first unit, turn, units, width, step and
# the rooms of 20100408 seen on the 2023 photo (type, unit). 2014: the roof at 3.15 and the wooden shades (3.10 deep, 2.64) are written,
# the rows are on its survey map; the photo shows roofs and shades. 1974: walls 2.76, floor 0.18 over the ground written
TERRACES = [
    {"file": "20140160", "year": 2014, "top": 3.15, "shade": True, "lift": .1, "rows": {
        198: ([151613.6, 592836.8], -1, 6, 3.45, .95, [("02D", 0), ("02D", 2), ("02D", 4)]), 196: ([151637.9, 592836.7], 1, 6, 3.45, .95, [("02D", 0), ("02D", 2)]),
        197: ([151662.2, 592838.0], -2, 3, 3.45, .95, [("09B", 1), ("09B", 2)]), 166: ([151676.4, 592838.3], 0, 4, 3.4, 1.0, [("02D", 0)]),
        165: ([151698.0, 592837.2], 0, 6, 3.45, .95, [("02D", 0), ("02D", 2), ("02D", 4)]), 118: ([151696.3, 592857.9], -1.5, 5, 3.42, .95, [("02D", 0), ("02D", 2), ("09B", 4)]),
        163: ([151662.0, 592819.1], .5, 4, 3.45, .95, [("02D", 0), ("02D", 2)]), 164: ([151679.3, 592819.8], 0, 3, 3.45, .9, [("02D", 0), ("09B", 2)]),
        162: ([151697.9, 592814.9], 0, 6, 3.45, .95, [("02D", 0), ("02D", 2)])},
     "more": "החדרים, הגבהים והסככות הם מתוכנית 2014, שמראה גם את השורות שהיו קיימות, והמיקום לפי התצלום מ-2023."},
    {"file": "740063", "year": 1974, "top": 2.76, "shade": False, "lift": .18, "rows": {
        94: ([151616.8, 592368.9], 0, 6, 3.5, 1.0, []), 96: ([151613.5, 592391.2], 0, 7, 3.5, 1.0, [])},
     "more": "המידות והגבהים הם מתוכנית ההגשה, והמיקום לפי התצלום מ-2023. סככות ותוספות מאוחרות לא מוצגות."},
]


def terraces(gis):
    for t in TERRACES:
        for i, (corner, turn, n, w, step, rooms) in t["rows"].items():
            e, m = (sum(p[k] for p in gis[i]) / len(gis[i]) for k in (0, 1))
            c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
            walls, roofs = [], []
            for u in range(n):
                y = min(u, 4) * step if i == 162 else u * step
                walls.append((u * w, y, (u + 1) * w, y + 7.4, t["top"]))
                if t["shade"]:
                    walls += [(u * w + a, y - 2.15, u * w + a + .12, y - 2, 2.45) for a in (.08, w - .2)]
                    roofs.append((u * w + .07, (u + 1) * w - .07, y - 3.1, 2.64, y, 2.71, 2.5))
            for kind, u in rooms:                                  # out to the north, a metre from the wall
                x, y = (u * w + 3.2, u * step + 10.5) if kind == "02D" else (u * w + 2.0, u * step + 10)
                ADDED.setdefault(f"{e:.0f}-{m:.0f}", []).append((kind, 90 + turn, "c", corner[0] + x * c - y * s, corner[1] + x * s + y * c))
            yield {"id": f"neg-beeri-{e:.0f}-{m:.0f}", "name": "מבנה, קיבוץ בארי", "file": t["file"], "year": t["year"], "era": "oct7", "lift": t["lift"],
                   "area": round(n * w * 7.4), "f": sloped(corner, turn, walls, roofs), "more": t["more"]}


def houses(gis):
    yield from terraces(gis)
    for i, (x, y, turn) in NEW_WEST_AT.items():
        yield {"id": "neg-beeri-" + i, "name": "מבנה, קיבוץ בארי", "file": "20120217", "year": 2012, "era": "oct7", "lift": .17, "area": 332, "storeys": 2,
               "f": sloped([x, y], turn, NEW_WEST["walls"], NEW_WEST["roofs"]),
               "more": "21 בתים נבנו לפי אותה תוכנית. המידות והגבהים הם ממנה, והמיקום לפי התצלום מ-2023. הגג המשופע מצויר במדרגות. מדרגות חוץ, סככות ותוספות מאוחרות לא מוצגות."}
    for t in SAME:
        for i, (x, y, turn) in t["at"].items():
            e, n = (sum(p[k] for p in gis[i]) / len(gis[i]) for k in (0, 1))
            yield {"id": f"neg-beeri-{e:.0f}-{n:.0f}", "name": "מבנה, קיבוץ בארי", "file": t["file"], "year": t["year"], "era": "oct7", "lift": t["lift"],
                   "area": round(sum((x1 - x0) * (y1 - y0) for x0, y0, x1, y1, top in t["shape"]["walls"] if x1 - x0 > 1 and y1 - y0 > 1)),
                   "f": sloped([x, y], turn, t["shape"]["walls"], t["shape"]["roofs"]),
                   "more": "כמה בניינים נבנו לפי אותה תוכנית. המידות והגבהים הם ממנה, והמיקום לפי התצלום מ-2022. הגג המשופע מצויר במדרגות. סככות ותוספות מאוחרות לא מוצגות."}
    for t in STEPS:
        for i, (turn, walls, ridges) in t["gis"].items():
            r = gis[i]
            e, n = (sum(p[k] for p in r) / len(r) for k in (0, 1))
            yield {"id": f"neg-beeri-{e:.0f}-{n:.0f}", "name": "מבנה, קיבוץ בארי", "file": t["file"], "year": t["year"], "era": "oct7", "storeys": 1,
                   "area": round((walls[-1] - walls[0] + 13.9) * 12.1 + 4 * 20.5), "f": stepped(r, turn, walls, ridges, t["high"]),
                   "more": t.get("more") or "הבתים הם לפי תוכנית ההגשה, והחדרים שנוספו מדרום לפי תוכניות 880073 ו-900085. החלק הצפוני נוסף אחרי התוכנית ותוכניתו לא נמצאה: המקום שלו הוא לפי התצלום מ-2022, והגובה שלו משוער לפי שיפוע הגג."}
    for t in TYPES + ROWS:
        for i in t["gis"]:
            r = gis[i]
            e, n = (sum(p[k] for p in r) / len(r) for k in (0, 1))
            r = [[p[0] + SHIFT[i][0], p[1] + SHIFT[i][1]] for p in r]
            if i in SEEN:
                x, y, parts = SEEN[i]
                yield {"id": f"neg-beeri-{e:.0f}-{n:.0f}", "name": "מבנה, קיבוץ בארי", "file": t["file"], "year": t["year"], "era": "oct7",
                       "area": round(sum((q[1] - q[0]) * (q[3] - q[2]) for q in parts)), "f": seen(x, y, 0, [("f", *q) for q in parts]),
                       "more": "הצורה והמקום נמדדו על תצלום האוויר של המרכז למיפוי ישראל מ-2023, והגבהים מהחתך שבתוכנית. הגג שנראה בתצלום עמוק מזה שבתוכנית."}
                continue
            yield {"id": f"neg-beeri-{e:.0f}-{n:.0f}", "name": "מבנה, קיבוץ בארי", "file": t["file"], "year": t["year"], "era": "oct7", "storeys": len(t.get("floors", [0])),
                   "area": round(abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, r[1:] + r[:1]))) / 2),
                   "f": flat(r, t["tops"]) if "tops" in t else gable(r, t["floors"], t["eave"], t["ridge"], t["share"]),
                   "more": t.get("more") or "כמה בניינים נבנו לפי אותה תוכנית. המתאר הוא ממפת הוועדה והגבהים מהחתך שבתוכנית, המיקום לפי התצלום מ-2022. תוספות מאוחרות עשויות להיות חסרות."}


# Outlines for the buildings below that are not made of rectangles, in each plan's own metres, measured on its roof plan between written lengths
WINGS = [(0, 17.2), (12.45, 0), (20.5, 0), (26.7, 7.2), (26.7, 22), (19.1, 22), (19.1, 11), (12.95, 11), (7.27, 19.1), (7.27, 22), (0, 22)]
WINGS_IN = [(1.2, 17.1), (12.9, 1), (19.4, 1), (19.4, 5), (22.5, 8.05), (25.8, 8.05), (25.8, 21.95), (19.3, 21.95), (19.3, 11.2), (12.9, 11.2), (7, 19.1), (7, 21.95), (1.2, 21.95)]
KINDER = [(4.7, 0), (10.4, 0), (10.4, 3.6), (17.9, 3.6), (17.9, 0), (23.6, 0), (23.6, 5.4), (26.85, 5.4), (26.85, 13.7), (17.1, 13.7), (17.1, 12.2), (11.2, 12.2), (11.2, 13.7), (1.45, 13.7), (1.45, 5.4), (4.7, 5.4)]
ROUND = arc(3.6, 3.6, 3.6, 180, 270) + [(14.25, 0), (14.25, 14), (0, 14)]
STRIP = arc(3.6, 3.6, 3.6, 180, 270) + [(12.3, 0), (12.3, -1)] + arc(3.6, 3.6, 4.6, 270, 180) + arc(.5, 14, 1.5, 180, 90) + arc(8, 14, 1.5, 90, 0) + [(0, 14)]


def lean(x0, y0, x1, y1, low, side, a, b, n=5):
    """A house part under one sloping roof: its height a at the low side of x (side "x") or y (side "y"), b at the other end"""
    f = [("ground", 0, low, box(x0, y0, x1, y1))]
    for i in range(n):
        u, v, t = i / n, (i + 1) / n, a + (b - a) * (i + .5) / n
        f.append(("roof", low, t, box(x0 + (x1 - x0) * u, y0, x0 + (x1 - x0) * v, y1) if side == "x" else box(x0, y0 + (y1 - y0) * u, x1, y0 + (y1 - y0) * v)))
    return f


CENTRE = [p for ring, roof, top in (
    ([(4.4, 14.4), (4.4, 12.13), (.63, 12.13), (.63, 4.54), (8.4, 4.54), (8.4, 7.8), (14.3, 7.8), (14.3, 12.13), (10.5, 12.13), (10.5, 14.4)][::1], 2.85, 3.4), (box(6.1, .93, 8.4, 4.54), 2.85, 3.4),
    (box(0, 0, 6.1, 4.54), 2.85, 4.05), (box(8.4, .85, 14.5, 7.8), 2.85, 4.05), (box(6.3, 25.1, 17.8, 33.4), 3.5, 4.05), (box(18, 25.1, 23.8, 33.4), 3.5, 4.05), (box(.4, 25.1, 6.3, 27.8), 2.6, 3.0))
    for p in [("ground", 0, roof, ring)] + rim(ring, roof, top)] + [("ground", 0, 3.05, box(6.2, 14.4, 8.3, 25.1))] \
    + lean(.9, 14.4, 6.2, 25.1, 2.7, "x", 2.95, 4.1) + lean(8.3, 14.4, 14.3, 25.1, 2.7, "x", 4.35, 3.05) + [("roof", 2.65, 2.9, box(14.3, 14.4, 16.6, 25.1)), ("roof", 2.65, 2.9, box(-.3, 14.4, .9, 25.1))] \
    + lean(-8.1, 25.7, .4, 33.3, 2.6, "y", 2.85, 4.05) + lean(.4, 27.8, 6.3, 33.3, 2.6, "y", 3.2, 4.05) \
    + lean(-20.8, 26, -8.3, 30.8, 2.5, "y", 2.65, 3.85) + lean(-20.8, 13.9, -12.8, 21.9, 2.5, "y", 3.8, 2.6) + [("ground", 0, 2.75, box(-19.7, 21.9, -13.1, 26)), ("ground", 0, 2.65, box(-13.1, 22.9, -8.3, 26))]


# the high side faces east: the plan's north is on its right and its section steps down towards the west
BUILDINGS = [
    {"id": "neg-beeri-tractor-shed", "name": "סככת טרקטורים, קיבוץ בארי", "file": "760113", "year": 1976, "area": 336, "era": "oct7",
     "f": shed([[151913.3, 592894.2], [151920.3, 592922.0], [151908.2, 592925.2], [151901.0, 592897.3]], 7.0, 4.9, 1.1,
               [(u, v) for u in (.03, .5, .97) for v in (.05, .72)]),
     "more": "הגג המשופע מצויר במדרגות. הסככה פתוחה מצדדיה לפי התוכנית, וייתכן שנסגרה בחלקה מאז."},
    # 9.30 x 9.875 m and +4.50 are written; its place is the roof on the 2022 photo, where the plan's site map has it. A lower part added on the west is not on the plan
    {"id": "neg-beeri-151797-592663", "name": "מבנה, קיבוץ בארי", "file": "820185", "year": 1982, "area": 92, "era": "oct7",
     "f": [("ground", 0, 4.5, [[151791.6, 592659.7], [151791.6, 592669.6], [151800.9, 592669.6], [151800.9, 592659.7]])],
     "more": "המידות והגובה כתובים בתוכנית, והמיקום הוא לפי תצלום האוויר של המרכז למיפוי ישראל מ-2023. תוספת נמוכה ממערב, שאינה בתוכנית, לא מוצגת."},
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
    # two-storey houses after their enlargement; the plan's lengths and the floor at 2.76 are written, the roof (one ridge along the
    # north wall of the older part) measured. Outlines 184, 82 and 9, the last one mirrored. 185 and 186 are on the plan too but were built otherwise
    *[{"id": "neg-beeri-" + i, "name": "מבנה, קיבוץ בארי", "file": "830184", "year": 1983, "area": 340, "era": "oct7", "lift": .35, "storeys": 2,
       "f": sloped(corner, turn, [(-1.3, 5.5, 6.3, 10.1, 5.85), (0, 0, 12.3, 5.5, 5.8), (5.9, -4.7, 13.4, 0, 5.2), (-4.1, 3.2, -1.3, 8.6, 6.0), (13.4, -3.4, 16.2, 2.1, 5.35)],
                   [(-1.3, 6.3, 5.5, 6.5, 10.1, 5.85, 5.85), (0, 12.3, 0, 5.8, 5.5, 6.5, 5.8), (5.9, 13.4, -4.7, 5.2, 0, 5.8, 5.2), (13.4, 16.2, -3.4, 5.37, 2.1, 6.07, 5.35),
                    (-4.1, -1.3, 3.2, 6.2, 5.5, 6.5, 6.0), (-4.1, -1.3, 5.5, 6.5, 8.6, 6.08, 6.0)], mirror, (2.76,)),
       "more": "המידות והגבהים הם מתוכנית ההרחבה מ-1983, שנעשתה לכמה בתים מאותו דגם, והמיקום לפי התצלום מ-2022. תוספות מאוחרות לא מוצגות."}
      for i, corner, turn, mirror in (("151534-592744", [151529.8, 592739.6], -6, False), ("151518-592730", [151514.7, 592726.2], -4, False), ("151489-592731", [151499.4, 592728.1], 4, True))],
    # rows of four one-storey homes: 21.00 x 5.50 m, the eastern half 0.80 to the north and its floor 0.40 higher are written, the roof measured. Outlines 207, 189, 192, 193, 194
    *[{"id": "neg-beeri-" + i, "name": "מבנה, קיבוץ בארי", "file": "830182", "year": 1983, "area": 116, "era": "oct7", "lift": .2,
       "f": sloped(corner, turn, [(0, 0, 10.4, 5.5, 3.0), (10.4, .8, 21, 6.3, 3.4)], [(0, 10.4, 0, 3.0, 5.5, 3.6, 3.0), (10.4, 21, .8, 3.4, 6.3, 4.0, 3.4)]),
       "more": "כמה שורות בתים נבנו לפי אותה תוכנית. המידות והגבהים הם ממנה, והמיקום לפי התצלום מ-2022. סככות ותוספות מאוחרות לא מוצגות."}
      for i, corner, turn in (("151562-592924", [151553.5, 592920.4], 0), ("151598-592918", [151588.5, 592914.4], 0), ("151597-592937", [151588.2, 592933.1], 4), ("151598-592952", [151589.9, 592948.4], -2), ("151612-592904", [151601.7, 592900.0], 3))],
    # the hall: heights 2.50, 0.50, 4.00 and 3.00 are written, and 26.58 m between two walls. On the plan the top of the roof stands 5 m east of the middle; the photo shows it near the middle. Outline 123
    {"id": "neg-beeri-151764-592751", "name": "בית העם, קיבוץ בארי", "file": "680104", "year": 1968, "area": 610, "era": "oct7",
     "f": hall([151764.6, 592750.0], -3.5, 15.35, 16.5, (.7, -2.5), (3.0, 6.5, 7.0, 10.0)),
     "more": "המידות והגבהים הם מתוכנית ההגשה, והמיקום לפי התצלום מ-2022. בתוכנית שיא הגג קרוב יותר למזרח; כאן הוא במקום שבו הוא נראה בתצלום. הגגון שבכניסה לא מוצג."},
    # four bays open to the east: 16.45 x 11.90 m, walls 4.98 and 5.82, roof 6.29 to 7.56 are written. Outline 138
    {"id": "neg-beeri-152032-592755", "name": "סככה חקלאית, קיבוץ בארי", "file": "890064", "year": 1989, "area": 199, "era": "oct7",
     "f": sloped([152028.8, 592753.9], -82.5, [(0, 0, 16.45, .2, 5.82)] + [(x, .2, x + .2, 11.9, 4.98) for x in (0, 4, 8, 12, 16.25)],
                 [(-.25, 16.7, -.7, 6.29, 12.8, 7.56, None)]),
     "more": "המידות והגבהים כתובים בתוכנית ההגשה, והמיקום לפי התצלום מ-2022. הסככה פתוחה למזרח. הרחבה מאוחרת מצפון, שאינה בתוכנית, לא מוצגת."},
    # four pairs of homes, 10.60 x 5.45 m each, two links of 2.40 x 4.30, the roof 4.05 falling south; the second and fourth 0.40 higher. Outline 203
    {"id": "neg-beeri-151562-592958", "name": "מבנה, קיבוץ בארי", "file": "920320", "year": 1992, "area": 254, "era": "oct7", "lift": .15,
     "f": [q for x, y, up in ((151541.3, 592959.8, 0), (151554.2, 592957.8, .4), (151564.9, 592954.9, 0), (151577.8, 592952.9, .4))
           for q in sloped([x, y], -.5, [(0, 0, 10.6, 5.45, 2.8 + up), (0, -1.6, .2, 0, 2.8 + up), (10.4, -1.6, 10.6, 0, 2.8 + up)],
                           [(0, 10.6, 5.45, 4.05 + up, 0, 3.15 + up, 2.8 + up), (0, 10.6, 0, 3.15 + up, -1.6, 2.9 + up, None)])]
          + sloped([151551.9, 592957.6], 0, [(0, 0, 2.3, 4.3, 2.85)], []) + sloped([151575.5, 592953.5], 0, [(0, 0, 2.3, 4.3, 2.85)], []),
     "more": "המידות והגבהים הם מתוכנית ההגשה, והמיקום לפי התצלום מ-2023. סככות מדרום לא מוצגות."},
    # 32.35 m long with the additions of 1997 on the south; one roof from 5.01 on the north, 18%, is written. Outline 27
    {"id": "neg-beeri-151740-592613", "name": "מבנה, קיבוץ בארי", "file": "970326", "year": 1997, "area": 357, "era": "oct7", "lift": .3,
     "f": sloped([151725.9, 592608.9], -1, [(0, 0, 32.35, 8, 2.45), (0, -4, 14.02, 0, 2.45), (22.7, -1.9, 32.35, 0, 2.45), (0, 8, .2, 8.9, 5.01), (25.85, 8, 26.25, 8.9, 5.01), (32.15, 8, 32.35, 8.9, 5.01)],
                 [(0, 14.02, -4, 2.69, 8, 4.85, 2.45), (14.02, 22.7, 0, 3.41, 8, 4.85, 2.45), (22.7, 32.35, -1.9, 3.07, 8, 4.85, 2.45),
                  (0, 32.35, 8.4, 4.92, 8, 4.85, None), (0, 14.02, -5.1, 2.49, -4, 2.69, None), (14.02, 22.7, -.9, 3.25, 0, 3.41, None), (22.7, 32.35, -2.8, 2.9, -1.9, 3.07, None)]),
     "more": "המידות והגבהים הם מתוכנית ההגשה, והמיקום לפי התצלום מ-2023. גגונים ותוספות מאוחרות מדרום וממזרח לא מוצגים."},
    # 26.70 m wide, two wings and a middle part; roof 3.30, the band round it up to 4.30 and its underside 2.50 are written. Outline 171
    {"id": "neg-beeri-151712-592767", "name": "מבנה, קיבוץ בארי", "file": "960194", "year": 1996, "area": 330, "era": "oct7", "lift": .15,
     "f": prism([151700.7, 592755.8], -.5, [("ground", 0, 2.5, WINGS_IN), ("upper", 2.5, 3.3, WINGS_IN), ("roof", 2.35, 2.5, WINGS)] + rim(WINGS, 2.35, 4.3)),
     "more": "המידות והגבהים הם מתוכנית ההגשה, והמיקום לפי התצלום מ-2023."},
    # two mirrored halves, 25.40 m of walls, 13.70 m deep; roof 3.40, rims 3.80 to 4.90 and shades 2.60 are written. Outline 86
    {"id": "neg-beeri-151598-592579", "name": "גן ילדים, קיבוץ בארי", "file": "20060711", "year": 2006, "area": 273, "era": "oct7", "lift": .1,
     "f": prism([151584.2, 592573.3], -1.2, [("ground", 0, 3.4, KINDER)] + rim(KINDER, 3.4, 4.0) + [("roof", 3.4, 4.6, r) for r in (box(.9, 13.5, 11.2, 13.7), box(17.1, 13.5, 27.4, 13.7))]
                + [("roof", 3.4, 4.3, r) for r in (box(1.45, 9.4, 1.65, 13.5), box(26.65, 9.4, 26.85, 13.5))] + [("roof", 3.4, 4.9, box(8.65, 12, 19.65, 12.2))]
                + [("roof", 2.3, 2.6, r) for r in (box(.05, 4.1, 1.45, 9.4), box(26.85, 4.1, 28.25, 9.4), box(1.45, 4.1, 4.7, 5.4), box(23.6, 4.1, 26.85, 5.4))]
                + [("roof", 2.3, 3.0, r) for r in (box(10.4, .65, 12.4, 3.6), box(15.9, .65, 17.9, 3.6))] + [("roof", 2.45, 2.6, box(12.6, -.9, 15.7, 3.6))]),
     "more": "המידות והגבהים הם מתוכנית ההגשה, והמיקום לפי התצלום מ-2023. סככות הצל בחצר ותוספות מאוחרות לא מוצגות."},
    # 14.25 x 14.00 m with a round corner; roof 3.40, rim 4.00, the strip round it 2.60 are written. Not on the committee's outlines
    {"id": "neg-beeri-151644-592549", "name": "גן ילדים, קיבוץ בארי", "file": "20110594", "year": 2011, "area": 140, "era": "oct7", "lift": .1,
     "f": prism([151636.8, 592541.9], -.5, [("ground", 0, 3.4, [(3.2, 2.3), (12.4, 2.3), (12.4, 4.9), (14.25, 4.9), (14.25, 14), (0, 14), (0, 10.1), (3.2, 10.1)]),
                ("ground", 0, 2.4, box(0, 3.7, .2, 10.1)), ("ground", 0, 2.4, box(14.05, 0, 14.25, 4.9)), ("roof", 2.4, 2.6, ROUND), ("roof", 2.4, 2.6, STRIP), ("roof", 2.4, 2.6, box(14.25, 6, 15.25, 13))]
                + rim(ROUND, 2.6, 4.0) + rim([(3.2, 2.3), (12.4, 2.3), (12.4, 4.9), (14.05, 4.9), (14.05, 13.8), (.2, 13.8), (.2, 10.1), (3.2, 10.1)], 3.4, 4.0)),
     "more": "המידות והגבהים הם מתוכנית ההגשה, והמיקום לפי התצלום מ-2023. סככות הצל בחצר לא מוצגות."},
    # the sports hall: 32.35 x 27.55 m, eaves 8.65, ridge 9.60, the lower part on the east 3.00 with its railing 4.25 are written; the ground on the east is about 3 m higher. Outline 228
    {"id": "neg-beeri-151450-592363", "name": "אולם ספורט, קיבוץ בארי", "file": "970057", "year": 1997, "area": 1064, "era": "oct7", "lift": -.6,
     "f": sloped([151463.6, 592346.9], 89, [(0, 0, 32.35, 27.55, 7.5), (0, -5.35, 32.35, 0, 3.0), (0, -5.35, 12.9, -5.25, 4.25), (19.4, -5.35, 32.35, -5.25, 4.25), (12.9, 27.55, 19.4, 28.6, 2.4)],
                 [(0, 32.35, 0, 8.67, 13.78, 9.6, 7.5), (0, 32.35, 27.55, 8.67, 13.78, 9.6, 7.5), (-.35, 32.7, -.4, 8.65, 0, 8.67, None), (-.35, 32.7, 27.95, 8.65, 27.55, 8.67, None)]),
     "more": "המידות והגבהים הם מתוכנית ההגשה, והמיקום לפי התצלום מ-2023. הרצפה היא לפי הקרקע ממערב; ממזרח הקרקע גבוהה יותר. גגון מאוחר מעל הכניסה לא מוצג."},
    # a roof of 24.40 x 12.90 m on columns over the older house (20.47 x 8.14): survey levels 95.32, 94.19, 93.44 and 92.52 over a ground of 89.7 are written. Outline 77
    {"id": "neg-beeri-151588-592673", "name": "מבנה, קיבוץ בארי", "file": "20070302", "year": 2007, "area": 315, "era": "oct7",
     "f": sloped([151575.8, 592668.9], -1.4, [(2.75, 1.3, 23.3, 6.46, 2.85), (5.1, 6.46, 20.7, 9.45, 2.85)]
                 + [(x, y, x + .4, y + .4, 2.55) for x in (.4, 6.2, 12, 17.8, 23.6) for y in (.2, 12.3)] + [(5.1, 9.25, 20.7, 9.45, 3.5)],
                 [(2.65, 23.4, 1.3, 2.85, 5, 3.75, 2.85), (5.1, 20.7, 5, 3.75, 7.35, 4.5, 2.85), (5.1, 20.7, 9.45, 3.6, 7.35, 4.5, 2.85),
                  (0, 24.4, 0, 3.55, 6.45, 5.6, None), (0, 24.4, 12.9, 3.55, 6.45, 5.6, None), (0, 24.4, 0, 3.4, .2, 3.4, 2.55), (0, 24.4, 12.7, 3.4, 12.9, 3.4, 2.55)]),
     "more": "התוכנית היא לגג נוסף על עמודים מעל המבנה הקיים, ושניהם מוצגים לפיה. המיקום לפי התצלום מ-2023. סככה מאוחרת מדרום לא מוצגת."},
    # an older building and the additions of 2006: lengths and the roofs' levels (4.35, 4.10, 4.05, 3.50, 3.40, 2.85) are written, the slopes of the western part measured. Outline 22
    {"id": "neg-beeri-151676-592572", "name": "מבנה, קיבוץ בארי", "file": "20060278", "year": 2006, "area": 960, "era": "oct7", "lift": .3,
     "f": prism([151670.1, 592551.7], -3, CENTRE),
     "more": "המידות והגבהים הם מתוכנית ההגשה, והמיקום לפי התצלום מ-2023. התוספת הדרומית והמזרחית הן מ-2006. גגות משופעים מצוירים במדרגות. פרגולות וסככות לא מוצגות, וגבהי החלק המערבי נמדדו מהחזיתות."},
    # 12.10 x 7.50 m and an open shade of 3.30 on the west; ridge 2.65, eaves 2.40 are written. Outline 154
    {"id": "neg-beeri-151819-592766", "name": "מבנה, קיבוץ בארי", "file": "20050406", "year": 2005, "area": 91, "era": "oct7", "lift": .15,
     "f": sloped([151812.2, 592761.6], -.5, [(3.4, .1, 15.5, 7.6, 2.4)] + [(.05, y, .2, y + .15, 2.35) for y in (.1, 7.45)],
                 [(3.3, 15.55, 0, 2.4, 3.85, 2.65, 2.4), (3.3, 15.55, 7.7, 2.4, 3.85, 2.65, 2.4), (0, 3.3, 0, 2.55, 7.7, 2.55, 2.35)]), "more": "המידות והגבהים הם מתוכנית ההגשה, והמיקום לפי התצלום מ-2023."},
    # two rooms of 7.00 and 11.45 m, 3.40 deep, and an open roof between them; 3.20, 2.95, 2.80, 2.60 are written. The eastern roof is wider on the photo. Outline 124
    {"id": "neg-beeri-151820-592753", "name": "מבנה, קיבוץ בארי", "file": "20050405", "year": 2005, "area": 63, "era": "oct7", "lift": .15,
     "f": sloped([151810.0, 592750.6], 0, [(0, 0, 3.5, 3.4, 2.9), (3.5, 0, 7, 3.4, 3.1), (10.2, 0, 21.65, 3.4, 2.7)],
                 [(10.2, 21.65, 0, 2.7, 1.7, 2.95, 2.7), (10.2, 21.65, 3.4, 2.7, 1.7, 2.95, 2.7), (7, 10.2, 0, 2.6, 3.4, 2.6, 2.4)]),
     "more": "המידות והגבהים הם מתוכנית ההגשה, והמיקום לפי התצלום מ-2023. מעל החלק המזרחי נראה בתצלום גג מאוחר ורחב יותר, שלא מוצג."},
    # 7.60 x 8.25 m, walls to 2.70 and the roof to 3.10 are written. Outline 160
    {"id": "neg-beeri-151871-593000", "name": "מבנה, קיבוץ בארי", "file": "20050463", "year": 2005, "area": 63, "era": "oct7", "lift": .15,
     "f": sloped([151868.9, 592996.3], -14, [(0, 0, 7.6, 8.25, 3.1)], []), "more": "המידות והגבהים הם מתוכנית ההגשה, והמיקום לפי התצלום מ-2023. תוספות מאוחרות מדרום לא מוצגות."},
    # rows of homes 3.75 x 7.75 m; ridge 4.60, 40%, eaves 1.50 beyond the front and 0.60 behind are written. Outlines 200, 117 and the western part of 188
    *[{"id": "neg-beeri-" + i, "name": "מבנה, קיבוץ בארי", "file": "950321", "year": 1995, "area": area, "era": "oct7", "lift": .15,
       "f": sloped([x, ridge - 3.875], 0, [(u * 3.85, u * step, (u + 1) * 3.85, u * step + 7.75, 2.7) for u in range(n)],
                   [r for u in range(n) for x0, x1, y in ((u * 3.85, (u + 1) * 3.85, u * step),)
                    for r in ((x0, x1, y, 3.05, y + 3.875, 4.6, 2.7), (x0, x1, y + 7.75, 3.05, y + 3.875, 4.6, 2.7), (x0, x1, y - back, 3.05 - .4 * back, y, 3.05, None), (x0, x1, y + 7.75 + front, 3.05 - .4 * front, y + 7.75, 3.05, None))]),
       "more": "המידות והגבהים הם מתוכנית ההגשה, והמיקום לפי התצלום מ-2023. סככות ותוספות מאוחרות לא מוצגות."}
      for i, x, ridge, n, step, front, back, area in (("151656-592864", 151651.6, 592861.4, 4, 1, 1.5, .6, 116), ("151676-592864", 151670.8, 592864.5, 4, -.95, 1.5, .6, 116), ("151649-592879", 151645.6, 592878.8, 2, 1, .6, 1.5, 58))],
]


# Buildings read off the measured maps (2021) inside later requests, in the new Israeli grid. The maps' own levels are 4 to 6 m
# above our ground model, so only the differences between floor and roof are used and the building stands on our ground.
def survey(e, n, k, points):
    """Points of a map piece, north up: its north-west corner and pixels a metre"""
    return [[e + x / k, n - y / k] for x, y in points]


def shade(ring, top, w=.2):
    """An open roof on corner posts, one written height"""
    return [("roof", top - .2, top, ring)] + [("ground", 0, top - .2, [[x - w / 2, y - w / 2], [x + w / 2, y - w / 2], [x + w / 2, y + w / 2], [x - w / 2, y + w / 2]]) for x, y in ring]


HOUSE = lambda *p: survey(151526, 592810, 49.0, p)
YARD = lambda *p: survey(151574, 592562, 34.46, p)
SHEDS = lambda *p: survey(151865, 593015, 24.86, p)
ONE_HEIGHT = "במדידה רשום גובה גג אחד, והשיפוע שלו לא מוצג."
OLD = "המבנה עמד ב-2023, כפי שנראה בתצלום האוויר של המרכז למיפוי ישראל. הבקשה היא לבניין חדש במקומו, והצורה והגובה של המבנה שעמד כאן הם מהמדידה שבה, מ-2021. " + ONE_HEIGHT
BUILDINGS += [
    # storeys 0.00 and 2.79, walls to 5.50, ridge 6.55; the two-storey wing on the north 6.00, the store on the south 2.15: all written. Outline 185
    {"id": "neg-beeri-151541-592796", "name": "מבנה, קיבוץ בארי", "file": "20221117", "year": 2022, "area": 415, "era": "oct7", "lift": .17, "storeys": 2,
     "f": gable(HOUSE((433, 424), (1022, 437), (1018, 596), (1230, 606), (1229, 670), (1256, 670), (1254, 835), (1133, 831), (1131, 950), (349, 927), (351, 811), (223, 808), (228, 575), (428, 580)), [0, 2.79], 5.5, 6.55, .42)
     + [(k, lo, hi, HOUSE((578, 177), (895, 184), (892, 386), (807, 385), (806, 432), (660, 428), (660, 378), (572, 377))) for k, lo, hi in (("ground", 0, 2.79), ("upper", 2.79, 6))]
     + [("ground", 0, 2.15, HOUSE((818, 941), (940, 944), (935, 1079), (815, 1076)))],
     "more": "התוכנית היא להסדרת בית שנבנה בשנות השמונים. המתאר מהמדידה שבה, מ-2021, והגבהים מהחתכים. פרגולות, מרפסות ומדרגות לא מוצגות."},
    # 10.51 x 4.70 m; ridge 3.00, eaves 2.65, the rooms on the north 3.23 and their passages 2.50 are written. Outline 104
    {"id": "neg-beeri-151523-592428", "name": "מבנה, קיבוץ בארי", "file": "20220522", "year": 2022, "area": 73, "era": "oct7", "lift": .6,
     "f": sloped([151517.85, 592426.2], -1, [(0, 0, 10.55, 4.75, 2.6)], [(0, 10.55, -.2, 2.65, 2.375, 3, 2.6), (0, 10.55, 4.95, 2.65, 2.375, 3, 2.6)])
     + [("ground", 0, t, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) for x0, y0, x1, y1, t in ((151517.94, 592431.8, 151520.95, 592435.0, 3.23), (151519.29, 592430.9, 151520.95, 592431.8, 2.5), (151525.31, 592431.6, 151528.33, 592434.9, 3.23), (151525.31, 592430.8, 151526.9, 592431.6, 2.5))],
     "more": "התוכנית היא להסדרת בית קיים. המתאר מהמדידה שבה, מ-2021, והגבהים מהחתכים. פרגולה ומדרגות לא מוצגות."},
    # floor 89.75, roof 93.27; floor 90.20, roof 94.62; floor 89.16, roof 92.24. Outlines 116 and 87, the third has none
    *[{"id": "neg-beeri-" + i, "name": "מבנה, קיבוץ בארי", "file": "20220354", "year": 2022, "area": area, "era": "oct7", "lift": .15, "f": [("ground", 0, top, YARD(*r))], "more": OLD}
      for i, top, area, r in (("151591-592549", 3.52, 70, ((424, 309), (786, 331), (772, 560), (411, 538))), ("151606-592550", 4.42, 143, ((893, 226), (1364, 256), (1350, 614), (872, 585))),
                              ("151583-592552", 3.08, 44, ((247, 140), (372, 147), (345, 565), (221, 557))))],
    # floor 88.47; the roofs 92.52, 93.45, 92.72, the rooms under the first 91.06, 91.07, 91.25. Outline 147
    {"id": "neg-beeri-151897-592986", "name": "מבנה, קיבוץ בארי", "file": "20220467", "year": 2022, "area": 1048, "era": "oct7", "lift": .15,
     "f": shade(SHEDS((635, 87), (985, 181), (832, 751), (482, 657)), 4.05) + shade(SHEDS((478, 650), (823, 742), (664, 1337), (319, 1245)), 4.98) + shade(SHEDS((809, 752), (1414, 908), (1325, 1237), (736, 1042)), 4.25)
     + [("ground", 0, t, SHEDS(*r)) for t, r in ((2.59, ((684, 106), (782, 132), (655, 605), (558, 577))), (2.6, ((788, 430), (885, 456), (833, 652), (736, 626))), (2.78, ((553, 577), (645, 604), (617, 699), (527, 674))))],
     "more": "סככות פתוחות ומתחתן חדרים. הצורה והגבהים הם מהמדידה שבתוכנית, מ-2021. " + ONE_HEIGHT + " מה שהתוכנית מבקשת להוסיף לא מוצג: הוא לא נראה בתצלום מ-2023."},
]


# Requests of 2022 and 2023 that came as DWF drawings (read with our own reader): roof plans, sections and the measured maps
def frame(o, u, v):
    """Places given as metres along two unit vectors from a corner"""
    return lambda x0, y0, x1, y1: [[o[0] + x * u[0] + y * v[0], o[1] + x * u[1] + y * v[1]] for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]


def pitch(at, x0, x1, y0, h0, y1, h1, base=None, n=5):
    """A roof that runs from h0 at y0 to h1 at y1, in n steps; solid down to base, or a sheet .2 thick"""
    out = []
    for i in range(n):
        h = h0 + (h1 - h0) * (i + .5) / n
        out.append(("roof", h - .2 if base is None else base, h, at(x0, y0 + (y1 - y0) * i / n, x1, y0 + (y1 - y0) * (i + 1) / n)))
    return out


def posts(at, *spots, w=.12):
    return [("ground", 0, top, at(x - w, y - w, x + w, y + w)) for x, y, top in spots]


def works():
    """Request 20220773, building 2: the roof plan with its written levels. South along the west edge, then east, from the north-west corner"""
    o, S, E = [151832.2, 592887.6], [-.365, -.931], [.931, -.365]
    A, B = frame(o, S, E), frame(o, E, S)                     # A(south, east), B(east, south)
    f = [("ground", 0, 2.85, A(0, 0, 7.1, 4.07)), ("ground", 0, 4, A(0, 4.07, 21.36, 15.45))]
    f += pitch(A, 0, 7.1, 0, 2.85, 4.07, 3.5, 2.85, 3) + pitch(A, 7.1, 30, 0, 2.85, 4.07, 3.5, None, 3)
    f += pitch(A, 0, 21.36, 4.07, 4, 15.45, 5.67, 4) + pitch(A, 21.36, 30, 4.27, 2.85, 15.66, 4.59)
    f += posts(A, (29.8, .2, 2.65), (29.8, 4.1, 2.8), (29.8, 9.9, 3.5), (29.8, 15.4, 4.2), (25.6, 15.4, 4.2), (25.6, .2, 2.65), (15, .2, 2.65))
    f += pitch(A, 1.8, 21.36, 15.45, 5.19, 22.93, 3.57) + pitch(A, 1.8, 8.6, 22.93, 3.57, 26.2, 2.88, None, 2)
    f += posts(A, (2, 26, 2.8), (8.4, 26, 2.8), (2, 21, 3.7))
    f += pitch(B, 7.4, 11.2, 0, 4.1, -2.4, 3.55, None, 2)
    # the south hall, closed: the western part is wider. Ridge 6.34, eaves 3.73 and, in the valley, 4.7
    f += [("ground", 0, 4.65, B(22.93, 21.2, 43.4, 33.6)), ("ground", 0, 3.73, B(22.93, 33.6, 35.35, 37))]
    f += pitch(B, 22.93, 43.4, 21.2, 4.7, 27.4, 6.34, 4.65) + pitch(B, 22.93, 43.4, 33.6, 4.66, 27.4, 6.34, 4.65) + pitch(B, 22.93, 35.35, 37, 3.73, 33.6, 4.66, 3.73, 3)
    # the north hall, an open shed with closed rooms at its east end
    f += [("ground", 0, 4.6, B(43.2, 8.6, 48.4, 21.2))]
    f += pitch(B, 22.93, 43.2, 21.2, 4.7, 15, 6.34) + pitch(B, 22.93, 43.2, 8.6, 4.6, 15, 6.34)
    f += pitch(B, 43.2, 48.4, 21.2, 4.7, 15, 6.34, 4.6) + pitch(B, 43.2, 48.4, 8.6, 4.6, 15, 6.34, 4.6) + pitch(B, 43.2, 48.4, 3.46, 3.26, 8.6, 4.6, None, 3)
    f += posts(B, (23.2, 8.8, 4.4), (29.9, 8.8, 4.4), (36.6, 8.8, 4.4), (43.3, 3.7, 3), (48.2, 3.7, 3))
    f += [("ground", 0, 2.85, A(21.2, 43.4, 33.6, 48.5))] + pitch(A, 21.2, 33.6, 48.5, 2.85, 43.4, 3.1, 2.85, 2)
    return f + pitch(B, 24.1, 27.7, 38.6, 2, 37, 2.2, None, 1) + posts(B, (24.3, 38.4, 1.9), (27.5, 38.4, 1.9))


def long_house():
    """Request 20220316: roof 149.7 m long off the measured map, ridge 4.10, roof edge 2.85, the walls 1.2 m inside; the east end is an open shed"""
    c = survey(151745, 593170, 11.765, [(95, 272), (1847, 88), (115, 455)])
    L, W = math.dist(c[0], c[1]), math.dist(c[0], c[2])
    at = frame(c[0], [(c[1][i] - c[0][i]) / L for i in (0, 1)], [(c[2][i] - c[0][i]) / W for i in (0, 1)])
    end = L * 1753 / 1840
    f = [("ground", 0, 2.85, at(1.2, 1.2, end, W - 1.2))]
    for a, b in ((0, W / 2), (W, W / 2)):
        f += pitch(at, 0, end, a, 2.85, b, 4.1, 2.75, 5) + pitch(at, end, L, a, 2.85, b, 4.1, None, 5)
    return f + posts(at, (L - .2, .2, 2.65), (L - .2, W - .2, 2.65), (L - .2, W / 2, 3.8))


WORKS = lambda *p: survey(151800, 592955, 15.652, p)
SHED = "סככה פתוחה. הצורה והגבהים הם מהמדידה שבתוכנית, מ-2021. " + ONE_HEIGHT
BUILDINGS += [
    {"id": "neg-beeri-151835-592868", "name": "מבנה, קיבוץ בארי", "file": "20220773", "year": 2022, "area": 1420, "era": "oct7", "lift": .15, "f": works(),
     "more": "כמה סככות ומבנים מחוברים. חלק מהסככות פתוחות. מה שהתוכנית מבקשת להוסיף לא מוצג."},
    {"id": "neg-beeri-151827-593147", "name": "מבנה, קיבוץ בארי", "file": "20220316", "year": 2022, "area": 2290, "era": "oct7", "lift": .15, "f": long_house(),
     "more": "מבנה ארוך עם גג דו-שיפועי וסככה פתוחה בקצה המזרחי. תוספות קטנות בצדדים לא מוצגות."},
    # floor 89.62, roof 95.43; 89.35 and 95.50, the low shed 91.89 over 89.27; 87.54 and 94.74, the low one 91.76 over 87.66. Outlines 141, 132, 149
    {"id": "neg-beeri-151860-592929", "name": "מבנה, קיבוץ בארי", "file": "20220773", "year": 2022, "area": 245, "era": "oct7", "lift": .15,
     "f": shade(WORKS((927, 192), (1080, 253), (947, 607), (794, 547)), 5.81), "more": SHED},
    {"id": "neg-beeri-151850-592904", "name": "מבנה, קיבוץ בארי", "file": "20220773", "year": 2022, "area": 250, "era": "oct7", "lift": .15,
     "f": shade(WORKS((770, 612), (938, 668), (835, 943), (663, 885)), 6.15) + shade(WORKS((663, 887), (795, 938), (793, 1003), (643, 950)), 2.62), "more": SHED},
    {"id": "neg-beeri-151903-592879", "name": "מבנה, קיבוץ בארי", "file": "20220773", "year": 2022, "area": 285, "era": "oct7", "lift": .15,
     "tik2": "20010384",          # its section: 5.0 in the west, 6.7 in the east
     "f": [("ground", 0, 5, WORKS((1520, 1060), (1779, 1130), (1735, 1299), (1477, 1225)))] +
          pitch(lambda a, y0, b, y1: WORKS(*[(1520 + 259 * y - 43 * x, 1060 + 70 * y + 167 * x) for x, y in ((a, y0), (b, y0), (b, y1), (a, y1))]), 0, 1, 0, 5, 1, 6.7, 5, 5) + shade(WORKS((1475, 1227), (1567, 1252), (1507, 1473), (1412, 1447)), 4.1), "more": SHED},
]


# The printing house. Outlines: the general roof plan of request 20090024 (pixels, 13.95 and 13.86 to a metre), set on the measured map beside it.
# Heights: 920403 (the sheds), 950179 and 980154 (the store and the wing north), 20040099 (the three floors), 20050036 (the loading roof), 20090024 (the hall and the workshop)
def press(x, y):
    west = 1.4 + .8 * (y - 886) / 1264 if y > 886 or x < 700 else 0          # the older part lies a little west of it on the photos of 2023 and 2025
    return [151679 + (x - 736) / 13.95 - west, 593037.5 - (y - 181) / 13.86]


def press_box(x0, y0, x1, y1):
    return [press(x0, y0), press(x1, y0), press(x1, y1), press(x0, y1)]


def press_house():
    at = lambda x0, y0, x1, y1: press_box(x0, y0, x1, y1)
    o = lambda *p: [press(1009 + .4207 * x, 1140 + .4218 * y) for x, y in p]         # the corner drawn larger
    f = []
    def shed(x0, x1, y0, h0, y1, h1, n=8):                                           # closed, the roof from h0 at y0 to h1 at y1
        f.append(("ground", 0, min(h0, h1), at(x0, y0, x1, y1)))
        f.extend(pitch(at, x0, x1, y0, h0, y1, h1, min(h0, h1), n))
    shed(282, 740, 1035, 14, 880, 13)
    shed(282, 740, 1035, 14, 1190, 13)
    shed(740, 1418, 1121, 7.2, 889, 5.7)
    f.append(("ground", 0, 4.2, at(740, 1121, 1418, 1190)))
    shed(287, 740, 1190, 10, 1421, 8.5)
    shed(740, 1025, 1190, 6.5, 1421, 5)
    shed(287, 1025, 1421, 7, 1643, 4.2)
    shed(287, 1025, 1643, 5.5, 1811, 3.75)
    shed(289, 852, 1811, 5.5, 1981, 3.75)
    f.append(("ground", 0, 3.75, at(852, 1811, 1028, 1983)))
    shed(289, 854, 1981, 6.33, 2152, 3.93)
    h = 6.72 - 3.48 * 51 / 232
    shed(854, 1028, 1985, 6.72, 2036, h, 2)
    shed(854, 1053, 2036, h, 2217, 3.24, 6)
    across = lambda x0, y0, x1, y1: at(y0, x0, y1, x1)
    f.extend(pitch(across, 1307, 1594, 287, 5.4, 102, 4.1, None, 6) + pitch(across, 1200, 1307, 287, 5.4, 142, 4.4, None, 5))
    f.extend(("ground", 0, 4.5, at(x - 1.5, y - 1.5, x + 1.5, y + 1.5)) for x, y in ((218, 1203), (218, 1307), (218, 1417)))
    f.extend(pitch(at, 234, 287, 1643, 5, 1871, 3.75, None, 4))
    f.extend(("ground", 0, 3.6, at(x - 1.5, y - 1.5, x + 1.5, y + 1.5)) for x, y in ((237, 1646), (237, 1757), (237, 1868)))
    # three floors, the lower one narrower in the west; the stairs and the lift
    main = lambda x: o((x, 297), (315, 297), (315, 203), (763, 203), (853, 1019), (447, 1019), (447, 1080), (x, 1080))
    east = o((774, 297), (985, 297), (1335, 1050), (857, 1047))
    f.extend([("ground", 0, 4.45, main(221)), ("upper", 4.45, 8.9, main(123)), ("upper", 8.9, 15, main(123)),
              ("ground", 0, 4.45, east), ("upper", 4.45, 8.9, east), ("upper", 8.9, 13.96, east),
              ("upper", 0, 17.8, o((659, 1019), (853, 1019), (866, 1143), (659, 1141))), ("upper", 0, 20.7, o((447, 1019), (659, 1019), (659, 1139), (447, 1139))),
              ("upper", 0, 13.96, o((447, 1139), (659, 1139), (659, 1189), (447, 1189))),
              ("ground", 0, 7.39, o((552, 1189), (659, 1189), (659, 1221), (552, 1221))), ("ground", 0, 4.9, o((577, 125), (716, 125), (716, 203), (577, 203)))])
    off = o((195, 1221), (958, 1221), (962, 2008), (200, 2008))
    f.extend([("ground", 0, 3.6, off), ("upper", 3.6, 7.39, off), ("ground", 0, 6.3, o((46, 1471), (196, 1473), (198, 1675), (46, 1675))),
              ("ground", 0, 9.7, o((117, 1677), (187, 1677), (187, 1749), (117, 1749)))])
    return f


BUILDINGS += [
    {"id": "neg-beeri-151692-592939", "name": "דפוס בארי, קיבוץ בארי", "file": "20090024", "year": 2009, "area": 6960, "era": "oct7", "lift": .6, "storeys": 3, "f": press_house(),
     "more": "אולמות ומשרדים מחוברים שנבנו משנות השבעים ועד 2009. קווי המתאר מתוכנית הגגות הכללית של 2009, והגבהים גם מבקשות 920403, 950179, 980154, 20040099 ו-20050036. "
             "הגובה של קטע קטן בין האולמות הדרומיים לא נמצא בתוכניות והוא לפי שכניו. סככות קטנות בדרום לא מוצגות."},
    {"id": "neg-beeri-151703-593014", "name": "דפוס בארי, האולם הצפוני, קיבוץ בארי", "file": "20090024", "year": 2009, "area": 2260, "era": "oct7", "lift": .6,
     "f": [("ground", 0, 6.3, [press(*p) for p in ((736, 181), (1408, 181), (1408, 700), (1424, 700), (1424, 812), (736, 812))]),
           ("ground", 0, 3.6, press_box(742, 812, 784, 885)), ("ground", 0, 3.6, press_box(1253, 812, 1297, 885))],
     "more": "אולם ייצור עם שני מעברים אל המבנה הקיים."},
]


def garden():
    """Request 20220239: sheds that stood, from its roof plan (62.4 pixels to a metre) on its measured map; the new room and the pergola are left out"""
    g = lambda *p: [[151272.9 + (x - 310) / 62.4, 592322.6 + (1228 - y) / 62.4] for x, y in p]
    def sheet(x0, h0, x1, h1, y0, y1, n):                                       # x at the top of the drawing; the sheds lean 47 pixels to the west on the way down
        x = lambda t, y: x0 + (x1 - x0) * t - 47 * (y - 190) / 1080
        for i in range(n):
            h = h0 + (h1 - h0) * (i + .5) / n
            yield ("roof", h - .12, h, g((x(i / n, y0), y0), (x((i + 1) / n, y0), y0), (x((i + 1) / n, y1), y1), (x(i / n, y1), y1)))
    post = lambda x, y, h: ("ground", 0, h, g(*[(x + a - 47 * (y - 190) / 1080, y + b) for a, b in ((-5, -5), (5, -5), (5, 5), (-5, 5))]))
    f = [*sheet(486, 3.09, 768, 3.59, 185, 922, 4), *sheet(356, 2.86, 768, 3.59, 922, 1240, 5), *sheet(1220, 3.09, 931, 3.59, 205, 1270, 4),
         *sheet(709, 3.94, 857, 4.66, 183, 1265, 3), *sheet(1005, 3.94, 857, 4.66, 188, 1272, 3)]
    f += [post(x, y, h) for y in (200, 455, 710, 960, 1225) for x, h in ((768, 3.9), (931, 3.9), (1195, 3))] + [post(505, y, 2.95) for y in (200, 455, 710)]
    x, y = 151282.2, 592322.2
    return f + [("ground", 0, 2.6, [[x, y], [x + 5, y - .2], [x + 5.2, y + 5], [x + .2, y + 5.2]])]


BUILDINGS += [
    {"id": "neg-beeri-151280-592331", "name": "מבנה, קיבוץ בארי", "file": "20220239", "year": 2022, "area": 235, "era": "oct7", "lift": .1, "f": garden(),
     "more": "סככות פתוחות שהתוכנית מסדירה. מה שהתוכנית מבקשת להוסיף לא מוצג."},
    {"id": "neg-beeri-151660-593005", "name": "מבנה, קיבוץ בארי", "file": "920617", "year": 1992, "area": 228, "era": "oct7", "lift": .15,
     "f": gable([[151671.5, 592999.5], [151649.2, 593000.0], [151649.3, 593010.5], [151671.8, 593010.0]], [0], 3.6, 4.33, .5), "more": SHED},
    # high edge 7.96, low edge 6.66; which side is the high one is not told by the site map, so the roof is flat between them. Outline 137
    {"id": "neg-beeri-152065-592769", "name": "מבנה, קיבוץ בארי", "file": "920181", "year": 1992, "area": 530, "era": "oct7", "lift": .15, "f": shade([[x + 1.5, y - 2.5] for x, y in ([152059.6, 592751.4], [152053.9, 592782.7], [152070.9, 592785.8], [152076.6, 592754.6])], 7.31),
     "more": "סככה חקלאית. בתוכנית הגג משופע מגובה 7.96 ל-6.66 מטר, אבל לא ברור לאיזה צד, ולכן הוא מוצג שטוח בגובה האמצע. המיקום לפי מפת הוועדה, מוזז 3 מטר אל הגג שבתצלום."},
]


def terrace(at, bodies, roofs, flats, low=()):
    """Homes in a row, each under its own two-sided roof; roofs: north west, north east, south east, south west corners. Levels: request 20241000"""
    f = [("ground", 0, 3.25, at(*p)) for p in bodies] + [("ground", 0, h, at(*p)) for h, p in flats]
    for q in [at(*p) for p in roofs]:
        put = lambda x, y: [sum(w * c[i] for w, c in zip(((1 - x) * (1 - y), x * (1 - y), x * y, (1 - x) * y), q)) for i in (0, 1)]
        strip = lambda x0, y0, x1, y1: [put(x0, y0), put(x1, y0), put(x1, y1), put(x0, y1)]
        f += pitch(strip, 0, 1, 0, 3.25, .42, 5.6, 3.25, 4) + pitch(strip, 0, 1, 1, 3.25, .42, 5.6, 3.25, 5)
    return f + [("roof", h - .2, h, at(*p)) for h, p in low]


TERRACE = "בית משלושה חלקים צמודים, כל אחד תחת גג רעפים משלו. הצורה מהמפה המדודה שבתוכנית, מ-2024. פרגולות וסככות לא מוצגות. "
BUILDINGS += [
    {"id": "neg-beeri-151409-592852", "name": "מבנה, קיבוץ בארי", "file": "20241000", "year": 2024, "area": 340, "era": "oct7", "lift": .15, "more": TERRACE.strip(), "f": terrace(
        lambda *p: survey(151385.83, 592869.87, 44.5, p),
        [((388, 434), (872, 457), (868, 575), (862, 765), (826, 765), (820, 940), (410, 930), (410, 624), (383, 632)),
         ((870, 575), (1106, 582), (1104, 708), (1278, 712), (1268, 1077), (848, 1068)),
         ((1275, 710), (1747, 720), (1745, 740), (1712, 818), (1707, 1027), (1745, 1015), (1744, 1216), (1286, 1205))],
        [((388, 434), (872, 457), (858, 941), (400, 930)), ((870, 575), (1280, 587), (1268, 1077), (848, 1068)), ((1296, 710), (1747, 720), (1744, 1216), (1286, 1205))],
        [(3.3, ((218, 748), (365, 754), (362, 858), (410, 858), (408, 935), (210, 930))),
         (3.3, ((1762, 584), (1910, 590), (1905, 766), (1827, 763), (1827, 822), (1745, 820))),
         (2.5, ((1548, 580), (1750, 587), (1747, 720), (1541, 716)))])},
    {"id": "neg-beeri-151448-592844", "name": "מבנה, קיבוץ בארי", "file": "20241000", "year": 2024, "area": 340, "era": "oct7", "lift": .15,
     "more": TERRACE + "הגבהים הם של הבית הסמוך, שבנוי באותה צורה: לבית הזה עצמו אין חתך בתוכנית.", "f": terrace(
        lambda *p: survey(151424.89, 592861.99, 41.6, p),
        [((348, 398), (770, 424), (755, 878), (362, 860), (372, 575), (341, 582)),
         ((797, 518), (1023, 529), (1017, 665), (1175, 671), (1165, 911), (776, 897), (770, 517)),
         ((1175, 671), (1593, 688), (1570, 972), (1610, 962), (1602, 1197), (1177, 1179))],
        [((348, 398), (770, 424), (755, 878), (355, 860)), ((775, 517), (1180, 535), (1165, 911), (770, 897)), ((1175, 671), (1593, 688), (1602, 1197), (1160, 1179))],
        [(3.3, ((256, 761), (363, 765), (360, 822), (319, 820), (314, 978), (172, 974), (178, 806), (253, 810))),
         (3.3, ((982, 1062), (1124, 1055), (1114, 1240), (972, 1229)))])},
]


# Houses whose roofs were measured on the Survey of Israel's 2023 photo (govmap.gov.il), with the heights of their own plan or, where
# the card says so, of the same type next door. Places are metres from a middle, x turned from east, as they look on the photo; there
# a point h metres up lies .12 h west and .22 h north of its place, so every line is moved back by its own height.
def seen(e, n, turn, parts, low=0, inset=.4):
    """("x", west, east, south, ridge, north, eave, top[, eave north]) a gable along x; ("y", west, ridge, east, south, north, eave, top)
    a gable along y; ("f", west, east, south, north, top) flat; ("c", ...) an open cover"""
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    dx, dy = .12 * c - .22 * s, -.12 * s - .22 * c                 # the lean undone, a metre of height
    put = lambda x0, y0, x1, y1: [[e + x * c - y * s, n + x * s + y * c] for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
    f = []
    for k, *p in parts:
        if k in "fc":
            x0, x1, y0, y1, h = p
            r = put(x0 + dx * h, y0 + dy * h, x1 + dx * h, y1 + dy * h)
            f.append(("ground", low, h, r) if k == "f" else ("roof", h - .2, h, r))
        elif k == "x":
            x0, x1, a, m, b, ea, top = p[:7]
            eb = p[7] if len(p) > 7 else ea
            h, x0, x1 = min(ea, eb), x0 + dx * ea, x1 + dx * ea
            a, m, b = a + dy * ea, m + dy * top, b + dy * eb
            f.append(("ground", low, h, put(x0, a + inset, x1, b - inset)))
            f += pitch(put, x0, x1, a, ea, m, top, h - .1, 4) + pitch(put, x0, x1, b, eb, m, top, h - .1, 4)
        else:
            a, m, b, y0, y1, ea, top = p
            a, m, b, y0, y1 = a + dx * ea, m + dx * top, b + dx * ea, y0 + dy * ea, y1 + dy * ea
            f.append(("ground", low, ea, put(a + inset, y0, b - inset, y1)))
            side = lambda x0, y0, x1, y1: put(y0, x0, y1, x1)
            f += [(q, lo, hi, r) for q, lo, hi, r in pitch(side, y0, y1, a, ea, m, top, ea - .1, 4) + pitch(side, y0, y1, b, ea, m, top, ea - .1, 4)]
    return f


PHOTO = "הצורה והמקום נמדדו על תצלום האוויר של המרכז למיפוי ישראל מ-2023, והגבהים מהחתך שבתוכנית. "
NEXT = "הצורה והמקום נמדדו על תצלום האוויר של המרכז למיפוי ישראל מ-2023. הגבהים הם של בית מאותו דגם באותה שורת בתים, מהתוכנית שמקושרת כאן: לבית הזה עצמו לא נמצאה תוכנית שמראה את הגג של היום. "
STEP = "שלושה בתים צמודים, כל אחד תחת גג משלו. "
OPEN = "פרגולות וסככות קטנות לא מוצגות, וגובה החלקים השטוחים הוא לפי חלק שטוח דומה באותה תוכנית."
R = lambda *p: ("f", *p, 3.25)                                     # a flat part or an added room beside the house


def row(i, file, year, area, more, e, n, turn, homes, rest, eave, top, **k):
    return {"id": "neg-beeri-" + i, "name": "מבנה, קיבוץ בארי", "file": file, "year": year, "area": area, "era": "oct7", "lift": .15, "more": more,
            "f": seen(e, n, turn, [("x", *h, eave, top) for h in homes] + [R(*r) for r in rest]), **k}


TILES = dict(eave=3.2, top=5.45)                                   # request 20231239, measured in 2022
BUILDINGS += [row(i, "20231239", 2023, a, (PHOTO if own else NEXT) + STEP + OPEN, *p, **TILES) for own, i, a, *p in (
    (0, "151493-592840", 380, 151493, 592840, -3, [(-13.2, -3.4, -8.2, 0, 4), (-3.2, 6.4, -2.4, 2.8, 7), (6.6, 16.3, -3.2, 6.2, 10)],
     [(-14, -8.3, 4, 8.5), (-16, -13.3, -8, -1), (-3.1, 6.4, -6, -2.4), (3.6, 7, -12.5, -6)]),
    (0, "151514-592870", 390, 151514, 592870, -3, [(-15, -5.1, -4.3, 1.1, 8), (-5, 4.6, -7, -1.7, 4.8), (5, 14.8, -9.7, -4, 2.4)],
     [(-15.2, -9.4, 7.7, 11.3), (-9.3, -5.7, 7.7, 13), (-5, 1.1, 4.8, 8), (1.2, 4.6, 5, 10.5), (5, 12.2, 2.4, 5.6), (15.4, 18.7, -8.7, -4.5)]),
    (0, "151473-592880", 420, 151473, 592880, 0, [(-14.8, -4.8, -4, 1.6, 8.4), (-4.6, 5, -7.4, -1.8, 8.2), (5.2, 15, -10.3, -4.8, 2.7)],
     [(-16.7, -8.5, 8.2, 11.5), (1.8, 5.3, 5.2, 10.2), (5.6, 17, 2.7, 5.6), (15.4, 18.7, -8, -2.3), (-18, -15, .6, 3.9)]),
    (0, "151436-592882", 340, 151436, 592882, -4, [(-14.5, -5, -9.7, -5, 1.7), (-4.8, 4.7, -7.8, -2.3, 5), (4.8, 14.8, -4.7, .8, 8)],
     [(-4.6, -1.4, 5, 9.5), (15.2, 18.8, 3.7, 9), (-18.6, -14.7, -10, -5)]),
    (1, "151517-592901", 370, 151517, 592901, -3, [(-12.8, -3.1, -9.8, -1.4, 2.5), (-3, 6.5, -7, 1.4, 5.5), (6.7, 16.4, -4.1, 4.4, 8.5)],
     [(-12.6, -3.6, 2.5, 5.5), (-9.5, -6, -14.5, -10.1), (16.6, 19, 2.7, 8)]),
    (0, "151470-592911", 350, 151470, 592911, -1, [(-12, -2.2, -3.6, 4.9, 9), (-2, 7.3, -7, 1.4, 5), (7.5, 16.8, -10.3, -1.7, 5)],
     [(-13, -1.5, 8.9, 12.3), (-16, -12.2, 5, 9.7), (3.5, 8.5, 5, 8.2)]),
    (0, "151481-592935", 330, 151481, 592935, -2, [(-9.6, -2, -9.4, -3.5, 2.9), (-1.9, 5.5, -6.2, -.2, 5.5), (5.6, 13.2, -2.4, 3.2, 8.9)],
     [(-9.3, -1.9, 2.9, 4), (3, 5.6, 5.5, 9), (6, 13.4, -5.8, -2.4), (4, 14, 8.9, 12), (-13.1, -9.7, -9.3, -4), (13.4, 17, -5.3, 0)]),
    (0, "151517-592936", 390, 151517, 592936, -2, [(-14.8, -4.7, -6.5, -.8, 9.3), (-4.4, 5.2, -9.3, -3.7, 5.7), (5.5, 15, -11.7, -6.4, 4.2)],
     [(-8.2, -4.7, 6, 10.7), (1.8, 5.2, 3.4, 9), (5.6, 9.2, .7, 5.5)]),
)]
BUILDINGS += [row(i, "960234", 1996, 330, PHOTO + STEP + OPEN, *p, eave=3.1, top=4.8) for i, *p in (
    ("151673-592354", 151673, 592354, 46, [(-14.8, -4.1, -10.5, -5.3, -1), (-4, 6.3, -7.6, -2.5, 2.2), (6.5, 17, -4.2, 0, 5)],
     [(-7, -4.2, -1, 5.5), (-3.6, 3, 2.2, 4.2), (6.5, 13.8, 5, 12.4), (14, 17, 3.5, 12.5), (3, 6.4, 1, 9)]),
    ("151726-592359", 151726, 592359, 42, [(-14, -3.4, -7, 0, 5.5), (-3.2, 7.2, -7.8, -2, 3.3), (7.6, 18, -9.3, -4.5, 4)],
     [(-19, -14.2, -4.8, 1), (-2.8, 7.4, 3.3, 6.5), (4.3, 7.2, -13, -7)]),
    ("151694-592386", 151694, 592386, 44, [(-14.6, -4, -3.7, .5, 6), (-3.5, 6.5, -5.5, 0, 6), (6.8, 17.2, -9.8, -3.5, 0)],
     [(-15, -4, 6, 11), (-18, -14.5, 2, 7.3), (3.3, 6.7, 3.7, 8.5), (6.8, 17, 0, 3.3)]),
    ("151695-592331", 151695, 592331, 47, [(-14.2, -3, -3.5, 2.5, 7), (-2.7, 7.2, -9.7, -3, 3.5), (7.3, 18, -9.8, -4.5, 1.2)],
     [(-6.7, -3.3, -10.5, -3), (3.7, 7, -14, -7.7), (15, 18.5, -11.5, -7.7)]),
)]
BUILDINGS += [row(i, "920348", 1992, 330, PHOTO + STEP + OPEN + " בתוכנית הגג מלוחות גליים. בתצלום הוא נראה כגג רעפים, ואם הוחלף ייתכן שהשיא שלו גבוה יותר.", *p, eave=3.05, top=3.8) for i, *p in (
    ("151664-592436", 151664, 592436, 48, [(-14.6, -4.2, -11.2, -3.2, 1.6), (-3.5, 6.5, -5.3, 0, 8), (7, 17.2, -5.4, 2.7, 7)],
     [(-10.7, -3.6, 1.5, 8.5), (-14, -10.8, 1.5, 6.7), (3.8, 6.9, 3, 11), (7, 18.8, 6.8, 10)]),
    ("151705-592436", 151705, 592436, 47, [(-16.2, -6, -9, -3.3, 2.2), (-5.8, 4.7, -5.7, -.2, 7.5), (5.2, 15.4, -2.5, 2.8, 8)],
     [(-9.2, -6, -14, -8.8), (-5.6, -2.3, -12, -5.5), (6.5, 15.5, -4.8, -2.3)]),
    ("151694-592462", 151694, 592462, 42, [(-12.8, -2.6, -5, .7, 5.6), (-2.5, 8, -7, -2, 3.3), (8.3, 18.5, -9.6, -4.9, .5)],
     [(-16.7, -12.7, 3, 8), (8.6, 18.5, .5, 5.3)]),
    ("151668-592407", 151668, 592407, 47, [(-13.4, -2.9, -3.8, 1.1, 6), (-2.8, 8, -8, -2, 2.9), (8.3, 18.5, -11.5, -6, -1.5)],
     [(-12.8, -3, -6, -3.6), (-18.5, -14.3, 3, 7.7), (4.5, 7.5, -15, -8), (9.2, 18.8, -1.5, 1.7)]),
)]

# Four homes in two halves under low single-pitch roofs, as in request 830182. Request 20231239 measured these four from the west: floor 92.39
# and roof 95.71 on the southern one, 93.81 and 97.14, 93.37 and 96.96 on the northern one. Added rooms from the photo.
BUILDINGS += [{"id": "neg-beeri-" + i, "name": "מבנה, קיבוץ בארי", "file": "830182", "year": 1983, "area": a, "era": "oct7", "lift": .15, "tik2": "20231239",
               "more": PHOTO.replace("מהחתך שבתוכנית", src) + "השיפוע הקל של הגג לא מוצג, וסככות הכניסה מוצגות כגגות פתוחים.",
               "f": seen(e, n, -1, [("f", *b) for b in bodies] + [("c", *q, 2.7) for q in covers] + [("f", *q, 3.23) for q in rooms])} for i, a, src, e, n, bodies, covers, rooms in (
    ("151570-592853", 170, "מהמדידה שבתוכנית 20231239", 151570, 592853, [(-10.6, -.5, -2.9, 3.1, 3.3), (-.4, 10.2, -2.2, 3.7, 3.3)], [(-10.6, -.5, -6, -2.9), (-.4, 9.5, -5, -2.2)], [(-8.3, -2.4, 3.2, 8), (2.4, 8, 3.8, 8.4)]),
    ("151571-592872", 170, "ממדידה של שני בניינים שכנים מאותו דגם, בתוכנית 20231239", 151571, 592872, [(-7.2, 2, -3.5, 3.2, 3.3), (2, 12.3, -2.6, 4, 3.3)], [(-8, 1.4, 3.2, 6), (2.1, 12, 4, 8)], [(-6.3, -.4, -6.8, -3.4), (4.3, 10, -5.8, -2.5)]),
    ("151573-592892", 170, "ממדידה של שני בניינים שכנים מאותו דגם, בתוכנית 20231239", 151573, 592892, [(-7.9, 2.2, -3.3, 2.4, 3.3), (2.2, 13.3, -2.7, 3.1, 3.3)], [(-7.9, 2.2, -7, -3.3), (2.2, 12.8, -6, -2.7)], [(-5.4, .4, 2.5, 7), (5.2, 10.8, 3.2, 7.7)]),
    ("151564-592909", 160, "מהמדידה שבתוכנית 20231239", 151564, 592909, [(-8.9, 1.6, -3.2, 3.2, 3.6), (1.6, 11.8, -2.4, 3.9, 3.3)], [(-9, 1.2, 3.3, 6), (1.7, 6, 4, 6.8)], [(-6.7, -.8, -6.4, -3.1), (1.8, 5, -6, -2.5)]),
)]

# Five buildings of request 680107: wings 6.10 wide that cross, walls 2.88 over a floor .70 above the ground, gable roofs whose ridge was measured
# on request 720046 (the class added to one of them, with its flat link)
WING = dict(low=-.7)
CROSS = "כמה אגפים מצטלבים, כל אחד תחת גג דו-שיפועי. " + PHOTO + "גובה שיא הגג נמדד מהשרטוט. החלקים השטוחים אינם בתוכנית, וגובהם הוא לפי הקישור השטוח שבתוכנית 720046."
BUILDINGS += [{"id": "neg-beeri-" + i, "name": "מבנה, קיבוץ בארי", "file": "680107", "year": 1968, "area": a, "era": "oct7", "lift": .7, "tik2": "720046", "more": CROSS, "f": seen(151500, 592400, 0,
               [(*q, 2.9, 3.85) if q[0] in "xy" else (*q, 2.65) for q in parts], low=-.7)} for i, a, parts in (
    ("151523-592530", 210, [("y", 21.5, 24.8, 28, 119.5, 140), ("x", 27, 37, 131, 135, 138), ("x", 14, 22, 127, 130.3, 133.7), ("c", 29.5, 37, 125.5, 131), ("f", 13.5, 20.6, 119.5, 126.5)]),
    ("151558-592517", 330, [("y", 58, 61.7, 65.5, 100.5, 134), ("x", 62, 71, 118, 122.3, 125.7), ("x", 45.5, 58.5, 114, 118, 122), ("f", 65, 71, 109, 118), ("x", 67.5, 74, 105, 109, 113)]),
    ("151526-592484", 260, [("y", 26, 29.5, 33, 73.7, 94.7), ("x", 30, 42, 85.7, 90, 93), ("x", 13.5, 27, 80.3, 84.7, 88), ("c", 35, 42.5, 81.5, 85.7), ("f", 18.3, 26, 75, 80.3)]),
    ("151543-592453", 330, [("x", 30.5, 42, 51.5, 56.3, 59.3), ("x", 42, 59.5, 52, 56, 60), ("y", 40, 43, 46, 44.5, 58), ("y", 37.5, 41, 44.5, 53, 62), ("c", 46, 55, 46.5, 52), ("f", 34, 40, 44.5, 51.5)]),
    ("151577-592442", 300, [("x", 65, 94.5, 40, 45, 48), ("y", 74, 76.5, 79, 43, 50.7), ("y", 75, 77.7, 80.5, 33.5, 45), ("c", 81, 90, 36, 40)]),
)]
BUILDINGS += [
    {"id": "neg-beeri-151543-592415", "name": "מבנה, קיבוץ בארי", "file": "670063", "year": 1967, "area": 96, "era": "oct7", "lift": .75,
     "f": seen(151500, 592400, 0, [("x", 37, 54.5, 12.7, 15.7, 18.5, 2.6, 3.2)], low=-.75),
     "more": PHOTO + "חלקים שטוחים שנוספו מצפון אינם בתוכנית ולכן לא מוצגים."},
    {"id": "neg-beeri-151596-592645", "name": "מבנה, קיבוץ בארי", "file": "730061", "year": 1973, "area": 260, "era": "oct7", "lift": .3,
     "f": seen(151596, 592645, 1, [("x", -3.5, 14, -10.8, -1.7, 4.8, 2.4, 5.3, 3), ("x", -10.3, -3.5, -2.7, 0, 4.6, 2.6, 4.5)], low=-.3),
     "more": PHOTO + "החלק המערבי מוסתר בעצים, ומקומו לפי התוכנית."},
]


# The cowshed of request 920247: a main span of 20 m under a gable of 10% and a lean-to along its west side. Its corners were read on Esri's photo of
# January 2025 (moved as the site moves it, -.4 and 2.4): the Survey of Israel's 2023 views do not reach it
COWS = frame((151998.6, 592789.0), (.899, .438), (-.438, .899))
SIDE = lambda x0, y0, x1, y1: COWS(y0, x0, y1, x1)
BUILDINGS += [
    {"id": "neg-beeri-151991-592830", "name": "מבנה, קיבוץ בארי", "file": "920247", "year": 1992, "area": 2030, "era": "oct7", "lift": .15,
     "f": pitch(SIDE, 0, 75.5, 0, 3.5, 4.7, 4.0, n=3) + pitch(SIDE, 0, 75.5, 4.7, 5.2, 15.8, 6.3, n=5) + pitch(SIDE, 0, 75.5, 15.8, 6.3, 26.9, 5.2, n=5)
     + posts(COWS, *[(x, .4 + 7.47 * i, h) for i in range(11) for x, h in ((.3, 3.3), (5.4, 5.05), (25.6, 5.15))]),
     "more": "סככה חקלאית פתוחה. הצורה והגבהים מהתוכנית, והמקום לפי מפת הוועדה, מוזז 3 מטר אל הגג שבתצלום לוויין מינואר 2025. מספר העמודים משוער."},
]

# Buildings whose shape is clear and whose height today is not on any plan at hand. Guy, 2026-12-26: show them with a height that the card
# calls an estimate. The long houses take the eave and the slope of 670063 (2.6, 20%), the flat rooms beside them the height of request 20100408.
GUESS = "הגובה משוער. "
LONG = GUESS + ("לא נמצאה תוכנית של הבית הזה, ולכן גובה הגג הוא לפי בית ארוך דומה מ-1967, והתוכנית שמקושרת כאן היא של אותו בית. הצורה והמקום נמדדו על "
                "תצלום האוויר של המרכז למיפוי ישראל מ-2023, ומה שמוסתר בעצים הושלם לפי המתאר שבמפת הוועדה. פרגולות וסככות לא מוצגות.")
FLAT_ROOMS = " גובה החלקים השטוחים הוא לפי תוכנית 20100408."
BUILDINGS += [{"id": "neg-beeri-" + i, "name": "מבנה, קיבוץ בארי", "file": "670063", "year": None, "area": round((b[1] - b[0]) * (b[4] - b[2])), "era": "oct7", "lift": .3,
               "f": seen(e, n, turn, [("x", *b, 2.6, round(2.6 + .1 * (b[4] - b[2]), 2))] + [R(*r) for r in rest], low=-.3),
               "more": LONG + (FLAT_ROOMS if rest else ""), **({"tik2": "20100408"} if rest else {})} for i, e, n, turn, b, rest in (
    ("151637-592762", 151636, 592764, -1, (-7.3, 9.8, -6, -2.1, 1.3), [(-7.1, -3.4, 2.3, 6.5), (6.4, 9.8, 2, 6.2)]),
    ("151648-592796", 151647, 592798, -2, (-9, 12.7, -4.4, -1.1, 1.2), [(-6.1, -2.5, 1.9, 6.4), (6.3, 9.9, 2.1, 6.4)]),
    ("151678-592791", 151678, 592792, -2, (-8, 9.1, -6, .9, 4.4), [(-6.1, 0, 5.2, 8.5), (2.4, 8.3, 5.2, 8.5)]),
    ("151708-592788", 151708, 592789, -2, (-9.2, 8.8, -4.9, -.7, 2.9), [(-7.7, -1.5, 3.3, 6.8), (.6, 6.6, 3.3, 6.8), (8.9, 18.6, -4.2, 2.3)]),
    ("151693-592757", 151694, 592758, -2.5, (-6.8, 5.6, -5.2, .3, 2.8), [(-6.4, -2.9, 3.3, 6.8)]),
    ("151571-592767", 151571, 592768, -1, (-8, 9, -4, 0, 3.3), [(-6.4, -.4, 4, 7.5), (5.2, 8.8, 3.7, 8)]),
    ("151580-592798", 151580, 592799, -3, (-11.2, 11, -4.6, -.9, 1.2), [(-6.1, -2.5, 1.9, 6.2), (5.5, 9.1, 1.6, 6.2)]),
    ("151609-592760", 151609, 592761, -1, (-7.6, 8.5, -4.6, -.7, 2.6), [(-6.9, -1, 3.6, 7), (1.2, 7.2, 3.4, 6.9)]),
    ("151613-592800", 151612, 592801, -1, (-10, 13.6, -4.3, -.3, 2), [(-6.3, -2.6, 2.8, 7.3), (8, 11.6, 2.5, 6.7)]),
    ("151596-592714", 151595, 592714, -1, (-6.9, 8.4, -3.3, 2, 4.4), [(-4.7, -1, 4.8, 8.9)]),
    ("151618-592729", 151617, 592730, -1, (-10, 11.3, -3.8, 0, 2.3), [(-5.7, -2.3, 2.9, 6.5), (2.6, 8.5, 2.9, 6.6)]),
    ("151619-592699", 151619, 592700, -2, (-7.7, 7.9, -5.4, .1, 1.9), [(-9.5, -.5, 2.1, 5.5), (1, 5.5, 2.1, 5.4), (-10.8, -7.7, -4.6, .6)]),
    ("151623-592674", 151622, 592673, -1, (-6.5, 9.3, -2.5, 2.1, 4.2), [(-6.9, -3.1, 5, 9.3)]),
    ("151638-592584", 151637, 592585, -1, (-6, 8.7, -4.4, -.7, 2.8), []),
    ("151587-592615", 151587, 592615, -2, (-12.4, 13.2, -4.6, .4, 4.7), []),
    ("151577-592697", 151578, 592697, -1, (-8.9, 6.9, -3.8, 1.4, 3.6), []))]

TWIN = GUESS + ("לא נמצאה תוכנית של הבית הזה. הוא נראה זהה לבתי שני החדרים של תוכנית 980390, שמקושרת כאן, והגבהים והמידות הם שלהם. "
                "המקום הוא לפי תצלום האוויר של המרכז למיפוי ישראל מ-2023.")
PLACE = "הצורה והמקום נמדדו על תצלום האוויר של המרכז למיפוי ישראל מ-2023. "
OLDER = GUESS + "התוכנית שמקושרת כאן היא של המבנה המקורי, והגג הוחלף או הורחב אחריה. הגובה הוא זה שבתוכנית הישנה, וייתכן שהגג של היום גבוה יותר. "
BUILDINGS += [
    {"id": "neg-beeri-151362-592434", "name": "מבנה, קיבוץ בארי", "file": "980390", "year": None, "area": 50, "era": "oct7", "lift": .1, "more": TWIN,
     "f": sloped([151366.3, 592436.65], 180, ROOMS["walls"], ROOMS["roofs"])},
    {"id": "neg-beeri-151361-592457", "name": "מבנה, קיבוץ בארי", "file": "980390", "year": None, "area": 50, "era": "oct7", "lift": .1, "more": TWIN + FLAT_ROOMS, "tik2": "20100408",
     "f": sloped([151357.55, 592453.65], 0, ROOMS["walls"], ROOMS["roofs"]) + seen(151361, 592456, 0, [R(-8.2, -3.8, 1.6, 4.6), R(4, 8, 1.8, 4.8)])},
    {"id": "neg-beeri-151544-592677", "name": "מבנה, קיבוץ בארי", "file": "700103", "year": 1970, "area": 295, "era": "oct7", "lift": .2,
     "f": seen(151544, 592677, -3, [("x", -11, 10.1, -7.1, .8, 7, 3.05, 4.45)], low=-.2), "more": OLDER + PLACE + "סככות ופרגולות לא מוצגות."},
    {"id": "neg-beeri-151562-592587", "name": "מבנה, קיבוץ בארי", "file": "750099", "year": 1975, "area": 350, "era": "oct7", "lift": .2,
     "f": seen(151562, 592586, 0, [("x", -10, 10.4, -8.1, .8, 9.6, 3.2, 4.95)], low=-.2),
     "more": OLDER + PLACE + "הקיר הצפוני אינו נראה בתצלום, ומקומו לפי מפת הוועדה. סככות ופרגולות לא מוצגות."},
    {"id": "neg-beeri-151565-592646", "name": "מבנה, קיבוץ בארי", "file": "810233", "year": 1981, "area": 530, "era": "oct7", "lift": .1,
     "f": seen(151565, 592646, -1, [("x", -19.4, 18.8, -7.6, -.4, 6.5, 3.2, 4.4)], low=-.1),
     "more": OLDER + "בתוכנית שני חצאים בהפרש גובה של כ-0.6 מ', ובתצלום גג אחד, ולכן נלקח גובה ביניים. " + PLACE + "סככות ופרגולות לא מוצגות."},
    {"id": "neg-beeri-151749-592595", "name": "מבנה, קיבוץ בארי", "file": "670069", "year": 1967, "area": 190, "era": "oct7", "lift": .7,
     "f": seen(151750, 592595, 0, [("f", -6.9, 7.2, -7.2, 5.9, 3.35), ("f", 7.2, 9.9, -7.2, -4.4, 3.35)], low=-.7),
     "more": OLDER + PLACE + "חלקים מאוחרים ממזרח וממערב, שאינם בתוכנית, לא מוצגים."},
    # the milking house of 790182 as its roof lies on Esri's photo of January 2025, moved as the site moves it
    {"id": "neg-beeri-151987-592753", "name": "מבנה, קיבוץ בארי", "file": "790182", "year": 1979, "area": 440, "era": "oct7",
     "f": [("ground", 0, 4.0, [[151000 + x + .4, 592000 + y - 2.4] for x, y in ((991.7, 767.4), (1000.3, 751.6), (992.1, 747.1), (995.6, 741), (983.1, 734.2), (977, 746.2), (974.3, 745.3), (971.6, 750.4), (982, 756.7), (979.7, 761.9))])],
     "more": GUESS + "המבנה עומד בצורה אחרת מזו שבתוכנית. הגובה הוא שיא הגג שבתוכנית, והגג, שהוא כמעט שטוח, מוצג שטוח. הצורה והמקום הם לפי תצלום לוויין של Esri מינואר 2025, וצד אחד מוסתר בעצים."},
]

# Buildings that are not there any more on Esri's photo of January 2025, the site's usual background: the card says so. The same list as GONE in
# static/js/roofphoto.js
GONE = {"151556-592549", "151725-592649", "151591-592549", "151606-592550", "151583-592552", "151782-592529", "151840-592588", "151816-592568",
        "151863-592568", "151843-592544", "151886-592546", "151397-592612", "151387-592581", "151445-592533", "151470-592748", "151477-592533",
        "151473-592461", "151596-592645", "151601-592418", "151570-592412", "151596-592631", "152004-592725", "151942-592748"}
GONE_NOTE = " בתצלום הלוויין מינואר 2025, שהוא הרקע במפה, המבנה כבר לא עומד, ולכן נראית שם קרקע חשופה. המודל מראה אותו כפי שהיה ב-2023."


# Buildings with no plan at all (Guy, 2026-12-26: model them too, the card saying plainly that this is not from a plan and what the sources are).
# The height is that of a like building which has a plan; `like` is its file, named in the card as the source of the height only; with no
# such building (like None) the height is from the shadow on the 2023 photo (Guy, 2026-12-26, knowing the error). The width of the dark band beyond
# a roof edge is height x (.2 east + .56 north) of the wall's outward normal in the south and the east of the kibbutz, about .25 for a north wall
# in the north west (y > 592850) and .9 west of x = 151330: the photo is made of several frames, each leaning its own way, so a single figure
# for all of it missed by 0.7 to 0.9 m as a rule. A shadow cut short by a tree or a neighbour gives nothing.
def no_plan(i, like, area, f, more="", **k):
    area = area or round(sum(abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, r[1:] + r[:1]))) / 2 for q, _, _, r in f if q == "ground"))
    return {"id": "neg-beeri-" + i, "name": "מבנה, קיבוץ בארי", "file": "", "like": like, "year": None, "area": area, "era": "oct7", "f": f, "more": more, **k}


def moved(i, d, turn, skip=0):
    """The floors of a modelled building, turned about its middle and moved by d; skip: parts left out at its end"""
    b = next(b for b in BUILDINGS if b["id"] == "neg-beeri-" + i)["f"]
    b = b[:len(b) - skip]
    p = [q for f in b for q in f[3]]
    m = [(min(q[j] for q in p) + max(q[j] for q in p)) / 2 for j in (0, 1)]
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    return [(k, lo, hi, [[m[0] + d[0] + (x - m[0]) * c - (y - m[1]) * s, m[1] + d[1] + (x - m[0]) * s + (y - m[1]) * c] for x, y in r]) for k, lo, hi, r in b]


COVERS = "פרגולות, סככות ותוספות צמודות לא מוצגות."
SAME_ROOF = "הרוחב, צורת הגג והחיפוי דומים לאלה של המבנה הדומה, ומשם נלקחו גובה הרכס ושיפוע הגג, 20%. " + COVERS
BUILDINGS += [
    no_plan("151540-592764", "20221117", 415, moved("151541-592796", (2.1, -33.1), -3.7, 1), "הבית נראה זהה לבית הדומה: אותם אגפים, אותו חלק צפוני ואותם פתחים בגג. חלקו הדרומי מוסתר בעצים. פרגולות, מרפסות ומדרגות לא מוצגות.", lift=.17, storeys=2),
    no_plan("151608-592528", "730059", 135, seen(151608, 592528, -2, [("x", -4.9, 9.4, -4.2, 2, 5.3, 3.05, 4.3, 3.65)], low=-.2), SAME_ROOF, lift=.2),
    no_plan("151601-592418", "730059", 250, seen(151601, 592418, -2.1, [("x", -8.9, 13.1, -5.5, -2.3, 5.8, 3.65, 4.3, 2.7)], low=-.2), SAME_ROOF, lift=.2),
    no_plan("151570-592412", "730059", 260, seen(151570, 592412, -1.9, [("x", -5.9, 16.5, -5, -1.6, 6.6, 3.6, 4.3, 2.65)], low=-.2), SAME_ROOF, lift=.2),
    no_plan("151606-592495", "730059", 145, seen(151606, 592495, -1.9, [("x", -3.6, 8.1, -5.7, .6, 6.7, 3.05, 4.3)], low=-.2), SAME_ROOF, lift=.2),
    no_plan("151564-592676", "670063", 120, seen(151564, 592676, -.4, [("x", -7.4, 7.2, -4.2, 1.6, 4, 2.6, 3.75, 3.25)], low=-.3),
            "גג רעפים כמו בבתים הארוכים הישנים, ומשם נלקחו גובה המרזב ושיפוע הגג. חלק מהמבנה מוסתר בעצים והושלם לפי מפת הוועדה. " + COVERS, lift=.3),
    no_plan("151627-592429", "680107", 140, seen(151627, 592429, -1.4, [("x", -4.9, 9, -4.8, .3, 5.5, 2.95, 3.9)], low=-.7), "גג פח לבן דו-שיפועי כמו באגפים של המבנה הדומה. " + COVERS, lift=.7),
    no_plan("151818-592926", "20220773", 640, seen(151818, 592926, -20.6, [("f", -10.8, 0, -15.6, 17, 5.81), ("f", 0, 8.8, -15.6, 18, 5.81)]),
            "הסככה הדומה עומדת כ-40 מ' מכאן. הגג מוצג שטוח, ולוחות סולריים וגגונים לא מוצגים."),
    no_plan("151818-592809", "20050406", 70, seen(151818, 592809, 5.8, [("f", -4, 5.2, -5, 2.9, 2.55)]), "סככה נמוכה. הסככה הדומה עומדת כ-40 מ' מכאן. הגג מוצג שטוח, ותוספות קטנות סביבה לא מוצגות."),
]


SHADOW = "הגובה חושב מאורך הצל, והטעות יכולה להגיע למטר ויותר. "
FLAT = "הגג מוצג שטוח. "
RIDGE = "גובה הרכס לא נמדד: הוא לפי שיפוע של 20%, כמו בגגות אחרים בקיבוץ. "
TREES = "חלק מהמבנה מוסתר בעצים והושלם לפי מפת הוועדה. "


def shade(e, n, turn, parts, more="", i=None):
    return no_plan(i or f"{e}-{n}", None, None, seen(e, n, turn, parts, low=-.2), SHADOW + more)


def box(e, n, turn, x, y, w, d, tilt, h):
    """A flat box standing askew in the frame e, n, turn: its middle x, y, its sides w, d, its own turn in the photo"""
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    return seen(e + x * c - y * s, n + x * s + y * c, turn + tilt, [("f", -w / 2, w / 2, -d / 2, d / 2, h)], low=-.2)


def hipped(m, e, n, turn, r, eave):
    """A roof sloping 20% on all four sides, in steps, over a flat box"""
    w, x, a, b = r
    top = [seen(e, n, turn, [("f", w + q, x - q, a + q, b - q, eave)])[0][3] for q in (1, 2.5, 4, 5.5, 7)]
    return {**m, "f": m["f"] + [("roof", eave, eave + .2 * q, t) for q, t in zip((1, 2.5, 4, 5.5, 7), top)]}


BUILDINGS += [
    shade(151828, 592618, -31.8, [("f", -6, 8.5, -3, 5.8, 6)], FLAT + TREES),
    shade(151593, 592492, -2.9, [("x", -1.7, 6.2, -4.7, 1.5, 4.4, 3.05, 3.7)], RIDGE),
    shade(151613, 592466, -.2, [("x", -16.3, -7, -4.5, 0, 3.2, 3.2, 4), ("x", -7, 4.5, -4.5, 0, 5.2, 3.1, 4.1), ("x", 4.5, 13.5, -4.5, 0, 2.3, 3.2, 3.8)], RIDGE + "חלק נמוך במזרח לא מוצג."),
    shade(151596, 592631, 1.2, [("f", -2, 5.7, -3.3, 2.9, 2.6)], FLAT + TREES),
    shade(151563, 592381, -2.4, [("f", -3, 4.7, -7, 6, 2.9)], FLAT + TREES),
    shade(151565, 592366, -2.2, [("f", -3.4, 2.8, -4.7, -.4, 2.9), ("f", -3.4, 2.9, 2, 6.4, 2.9)], FLAT),
    shade(151818, 592742, -1, [("x", -8.6, 13.4, -4, .9, 5.4, 3.35, 4.3)], RIDGE),
    shade(151798, 592892, -18.7, [("f", -5.5, 4.5, -8.5, 8.7, 3.4), ("f", -5.5, 10, 9.5, 13.5, 2.5), ("f", -12, 5, -16.5, -8.5, 3.4)], FLAT + "לחלק הדרומי אין צל שאפשר למדוד, והוא בגובה החלק האמצעי. " + TREES),
    {**shade(152004, 592725, 10.9, [("f", 0, 1, 0, 1, 2)]), "f": box(152004, 592725, 10.9, -2.05, .4, 3, 3.6, 25.7, 2.5) + box(152004, 592725, 10.9, .1, -2.15, 3.75, 2, 14, 2.3), "area": 18, "more": SHADOW + FLAT.strip()},
    {**shade(151942, 592748, 25, [("f", 0, 1, 0, 1, 2)]), "f": box(151942, 592748, 25, -2.4, 8.2, 2.55, 7.9, -9.2, 2.7) + box(151942, 592748, 25, 1.7, 2, 8.2, 2.75, -10, 2.7), "area": 43, "more": SHADOW + FLAT.strip()},
    shade(151894, 592953, -13.7, [("f", -5, 2.3, -2.1, 3, 3.5)], FLAT),
    shade(151801, 592792, 9.4, [("y", -5, 1, 7.2, -10, 11.4, 4.7, 5.8)], RIDGE + COVERS),
    shade(151821, 592792, 4.5, [("f", -4.5, -.3, -3.8, 5, 2.6), ("f", 1.7, 7.7, -1.8, 4.8, 2.5)], FLAT + "תוספות קטנות מסביב לא מוצגות."),
    shade(151742, 593040, 2, [("f", -2.5, 2.1, -1.7, 7.2, 4), ("f", 3, 6.2, -3, 2.2, 2.2)], FLAT + TREES),
    shade(151554, 592946, -1.4, [("f", -3.7, 8.2, -4.8, 3.7, 4.5)], FLAT),
    shade(151380, 592362, -1.8, [("f", -4, 7.8, -14.5, -6.1, 2.5)], FLAT + "סככות מצפון למבנה לא מוצגות."),
    shade(151390, 592271, 0, [("f", -2.8, 6.9, -4, 3.5, 2.4)], FLAT + TREES),
    shade(151563, 592315, -5.3, [("f", -5.8, -1.5, -5.4, -1.9, 2.2), ("f", -1.5, 2.8, -7, 1.1, 2.4), ("f", 2.8, 5.5, -8, -3.9, 2.2)], FLAT),
    shade(151393, 592355, .6, [("f", .2, 5.8, -4.3, 5.1, 2.6), ("f", .7, 5.8, 5.1, 8.5, 2.6)], FLAT),
    shade(151392, 592330, -1.8, [("f", 0, 6, -12.5, 12, 2.75)], FLAT),
    hipped(shade(151551, 592712, -1.6, [("f", -10, 8, -8, 6.6, 2.4)], RIDGE + "אגפים קטנים בצפון לא מוצגים. " + TREES), 151551, 592712, -1.6, (-10, 8, -8, 6.6), 2.4),
    shade(151557, 592613, -1.7, [("f", -3, 1.8, -3, 4, 2.4)], FLAT + TREES),
    shade(151518, 592510, 2.2, [("x", .6, 6.2, -5, .7, 4.8, 2.65, 3.5)], RIDGE + TREES),
    shade(151326, 592287, -3.4, [("f", -1, 5.7, -3.3, 3.8, 2.6), ("f", -1, 3.3, -7.5, -3.3, 2.5)], FLAT),
    shade(151327, 592300, 0, [("f", -1.5, 2.3, -.6, 3.7, 2.4), ("f", -1.5, 5.7, -4, -.6, 2.2), ("f", -1.5, 2, -7, -4, 2.2)], FLAT),
    shade(151353, 592288, 1.6, [("f", -9, 10.5, -2, 5, 2)], FLAT),
]


# Rooms added beside the houses after 2010: request 20100408 has every type at 1:50 and a map of where each was to stand. Here
# are only those seen on the Survey of Israel's 2023 photo (govmap.gov.il), at the place seen there: type, the direction from
# the house (degrees from east), the side of the passage (looking out), the middle. Width along the house, depth and top as written.
KINDS = {"01A": (4.9, 3.4, 3.23), "01Ar": (3.4, 4.9, 3.23), "02A": (6.4, 4.0, 5.94), "02C": (5.6, 3.2, 3.23), "02D": (5.6, 3.2, 3.23),
         "04": (3.4, 4.0, 3.23), "04x2": (3.4, 4.0, 5.94), "09B": (3.0, 3.2, 3.23), "AS01": (5.96, 5.29, 5.94)}
ADDED = {
    "151387-592581": [("04", 94.6, "-", 151387.5, 592589.3), ("04", 94.6, "-", 151393.7, 592594.4), ("01A", 4.6, "-", 151405.2, 592591.7), ("04", 184.6, "l", 151372.9, 592577.6)],
    "151448-592588": [("01A", 180.0, "-", 151431.5, 592587.4), ("04", 90.0, "-", 151453.4, 592592.7), ("01A", 0.0, "-", 151464.2, 592592.2)],
    "151449-592558": [("04", 90.0, "-", 151449.7, 592564.8), ("04", 90.0, "-", 151456.6, 592566.6), ("01A", 0.0, "-", 151467.5, 592564.0)],
    "151385-592559": [("04", 90.0, "-", 151383.7, 592562.5), ("04", 90.0, "-", 151390.6, 592564.4), ("01A", 0.0, "-", 151401.2, 592554.3), ("01A", 180.0, "-", 151369.2, 592553.3)],
    "151408-592691": [("01Ar", 180.0, "-", 151394.4, 592696.3), ("04", 90.0, "-", 151417.6, 592701.9), ("01A", 0.0, "-", 151428.2, 592699.7)],
    "151414-592669": [("04", 180.0, "l", 151398.2, 592665.7), ("04", 90.0, "-", 151414.3, 592676.3), ("01A", 0.0, "-", 151428.1, 592679.9)],
    "151408-592641": [("01A", 180.0, "-", 151392.8, 592644.7), ("04", 90.0, "-", 151407.5, 592646.7), ("04", 90.0, "-", 151414.4, 592649.0), ("01A", 0.0, "-", 151425.1, 592651.0)],
    "151397-592612": [("01Ar", 180.0, "-", 151379.0, 592611.8), ("04", 90.0, "-", 151394.2, 592617.9), ("04", 90.0, "-", 151401.0, 592620.4), ("01A", 0.0, "-", 151412.5, 592616.6)],
    "151431-592773": [("04", 180.0, "l", 151415.9, 592779.7), ("04", 90.0, "-", 151430.9, 592780.2)],
    "151426-592747": [("04", 180.0, "l", 151412.3, 592744.8), ("04", 90.0, "-", 151434.5, 592756.6), ("01A", 0.0, "-", 151445.4, 592753.8)],
    "151412-592719": [("04", 180.0, "l", 151398.8, 592724.6), ("04", 90.0, "-", 151410.6, 592726.5), ("01A", 0.0, "-", 151431.6, 592729.1)],
    "151431-592797": [("04", 90.0, "-", 151434.1, 592810.4), ("04", 90.0, "-", 151441.1, 592807.9)],
    "151438-592477": [("01A", 180.0, "-", 151423.9, 592482.4), ("04", 90.0, "-", 151438.0, 592484.1), ("04", 90.0, "-", 151445.2, 592485.6), ("01A", 0.0, "-", 151456.3, 592476.5)],
    "151442-592451": [("01Ar", 180.0, "-", 151424.3, 592450.5), ("01A", 90.0, "-", 151439.4, 592460.6), ("01A", 90.0, "-", 151446.5, 592462.3), ("01A", 0.0, "-", 151458.9, 592450.6)],
    "151389-592534": [("04", 270.0, "-", 151393.9, 592519.0), ("04", 270.0, "-", 151400.7, 592520.4)],
    "151445-592533": [("04", 180.0, "-", 151432.0, 592535.3), ("04", 90.0, "-", 151446.0, 592539.2), ("04", 90.0, "-", 151453.1, 592541.3), ("01A", 0.0, "-", 151464.1, 592543.5)],
    "151442-592506": [("01Ar", 180.0, "-", 151427.5, 592512.2), ("04", 90.0, "-", 151442.3, 592515.8), ("04", 90.0, "-", 151456.3, 592517.2)],
    "151486-592585": [("AS01", 267.6, "-", 151488.9, 592583.1)],
    "151487-592560": [("AS01", 267.3, "-", 151490.4, 592559.5)],
    "151477-592533": [("AS01", 269.5, "-", 151482.0, 592529.1)],
    "151474-592509": [("AS01", 265.5, "-", 151478.0, 592505.6)],
    "151472-592487": [("AS01", 270.0, "-", 151476.8, 592480.9)],
    "151473-592461": [("AS01", 268.3, "-", 151477.4, 592457.9)],
    "151453-592609": [("AS01", 269.2, "-", 151456.4, 592606.2)],
    "151492-592609": [("AS01", 270.0, "-", 151495.7, 592607.8)],
    "151448-592653": [("AS01", 266.5, "-", 151450.7, 592650.7)],
    "151466-592673": [("AS01", 264.8, "-", 151468.9, 592669.6)],
    "151484-592688": [("AS01", 266.8, "-", 151490.1, 592684.1)],
    "151469-592770": [("AS01", 268.8, "-", 151472.2, 592767.4)],
    "151482-592791": [("AS01", 266.5, "-", 151486.1, 592788.3)],
    "151470-592748": [("04x2", 85.8, "l", 151472.5, 592752.8), ("04x2", 265.8, "l", 151474.8, 592740.8)],
    "151454-592716": [("04x2", 88.1, "l", 151459.4, 592726.1), ("04x2", 268.1, "l", 151450.7, 592711.4)],
    "151470-592702": [("04x2", 87.6, "l", 151475.8, 592711.4), ("04x2", 267.6, "l", 151469.7, 592697.2)],
    "151489-592731": [("04x2", 94.0, "r", 151490.3, 592735.7), ("04x2", 94.0, "l", 151501.7, 592738.6)],
    "151501-592716": [("02A", 87.7, "c", 151506.2, 592721.6)],
    "151518-592730": [("04x2", 86.0, "l", 151523.5, 592735.0), ("04x2", 266.0, "l", 151517.7, 592723.4)],
    "151534-592744": [("04x2", 84.0, "r", 151526.5, 592751.8), ("04x2", 84.0, "l", 151537.8, 592748.9)],
    "151508-592665": [("02A", 88.9, "c", 151511.7, 592671.8)],
    "151516-592644": [("04x2", 87.2, "r", 151510.5, 592649.7)],
    "151525-592622": [("04x2", 85.9, "r", 151517.8, 592627.3), ("04x2", 265.9, "r", 151536.4, 592615.4)],
    "151442-592631": [("04x2", 87.2, "r", 151447.7, 592636.1)],
    "151512-592798": [("02A", 88.0, "c", 151515.2, 592805.1)],
    "151393-592478": [("02C", 48.0, "c", 151398.9, 592482.3)],
    "151383-592483": [("02C", 90.0, "c", 151383.6, 592488.6)],
    "151372-592478": [("02C", 134.0, "c", 151368.1, 592483.1)],
    "151368-592467": [("02C", 180.1, "c", 151360.8, 592467.2)],
    "151348-592453": [("02C", 145.0, "c", 151343.8, 592457.3)],
    "151345-592441": [("09B", 90.1, "r", 151342.9, 592446.9), ("09B", 270.1, "l", 151342.9, 592433.9)],
    "151598-592852": [("09B", 108.4, "-", 151591.7, 592856.3), ("02D", 108.4, "-", 151597.0, 592857.8), ("02D", 108.4, "-", 151604.8, 592859.8)],
    "151624-592825": [("02D", 104.8, "-", 151623.3, 592831.8), ("02D", 104.8, "-", 151630.4, 592833.5)],
    "151571-592834": [("02C", 271.7, "c", 151569.4, 592828.4), ("02C", 271.7, "c", 151579.8, 592828.7)],
    "151598-592952": [("09B", 88.0, "r", 151591.5, 592962.2), ("09B", 88.0, "r", 151596.7, 592962.2), ("02C", 88.0, "c", 151605.5, 592958.2)],
    "151597-592937": [("02C", 274.0, "c", 151593.0, 592931.6), ("02C", 274.0, "c", 151603.6, 592932.2)],
    "151598-592918": [("02C", 90.0, "c", 151593.9, 592924.2), ("02C", 90.0, "c", 151604.4, 592924.6)],
    "151612-592904": [("02C", 273.0, "c", 151604.5, 592897.4), ("02C", 273.0, "c", 151615.0, 592897.9)],
    "151562-592924": [("02C", 90.0, "c", 151558.9, 592930.1), ("02C", 90.0, "c", 151569.4, 592930.5)],
    "151562-592958": [("09B", 90, "c", x, y) for x, y in ((151543.4, 592971.6), (151550.5, 592971.1), (151556.2, 592969.7), (151563.6, 592969.5), (151568.4, 592966.7), (151574.0, 592966.6), (151580.2, 592964.6), (151587.3, 592964.6))],
    "151656-592864": [("09B", 180, "l", 151649.5, 592861.2)],
    "151676-592864": [("09B", 270, "r", 151672.9, 592858.0), ("09B", 270, "l", 151675.9, 592857.0), ("09B", 270, "r", 151680.3, 592856.1)],
}
ADDED_NOTE = " התוספות הצמודות לבית הן לפי תוכנית 20100408, במקום שבו הן נראות בתצלום האוויר של המרכז למיפוי ישראל מ-2023."


def hit(f, p, u, far):
    """How far from p, along u, the nearest wall of the house stands; None past far"""
    best = None
    for k, lo, hi, r in f:
        for a, b in zip(r, r[1:] + r[:1]) if k == "ground" else ():
            e = (b[0] - a[0], b[1] - a[1])
            q = u[0] * e[1] - u[1] * e[0]
            if abs(q) > 1e-9:
                w = (a[0] - p[0], a[1] - p[1])
                t, s = (w[0] * e[1] - w[1] * e[0]) / q, (w[0] * u[1] - w[1] * u[0]) / q
                if 0 <= t <= far and 0 <= s <= 1 and (best is None or t < best):
                    best = t
    return best


def added(f, kind, out, side, x, y):
    w, d, top = KINDS[kind]
    u = (math.cos(math.radians(out)), math.sin(math.radians(out)))
    at = lambda r, o: [x + u[1] * r + u[0] * o, y - u[0] * r + u[1] * o]     # r to the right looking out, o outwards
    box = lambda r0, o0, r1, o1: [at(r0, o0), at(r1, o0), at(r1, o1), at(r0, o1)]
    gap = lambda r, far: hit(f, at(r, -d / 2), (-u[0], -u[1]), far)
    storeys = lambda t, r: [("ground", 0, 2.73, r), ("upper", 2.73, t, r)] if top > 4 else [("ground", 0, t, r)]
    if kind == "02D":                                              # two rooms, the right one a metre further out, a passage to each
        way = lambda r0, o: storeys(top - .53, box(r0, o - (hit(f, at(r0 + .78, o), (-u[0], -u[1]), 4) or 1), r0 + 1.55, o))
        return storeys(top, box(-2.8, -2.1, -.2, 1.1)) + storeys(top, box(-.2, -1.1, 2.8, 2.1)) + way(-2.8, -2.1) + way(1.25, -1.1)
    if side == "-":                                                # against the wall itself, where the type has no passage
        return storeys(top, box(-w / 2, -d / 2 - (0 if kind == "04" else gap(0, 1.5) or 0), w / 2, d / 2))
    r0, r1 = {"c": (-1.5, 1.5), "r": (w / 2 - 1.55, w / 2), "l": (-w / 2, 1.55 - w / 2)}[side]
    return storeys(top, box(-w / 2, -d / 2, w / 2, d / 2)) + storeys(top - .53, box(r0, -d / 2 - (gap((r0 + r1) / 2, 5) or 1), r1, -d / 2))


def lnglat(points):
    js = ("import('./static/js/crs.js').then(({CRS})=>{let s='';process.stdin.on('data',d=>s+=d).on('end',()=>"
          "console.log(JSON.stringify(JSON.parse(s).map(p=>CRS.itm.inv(p[0],p[1])))))})")
    return json.loads(subprocess.run(["node", "-e", js], input=json.dumps(points), capture_output=True, text=True, check=True).stdout)


def main(ground, gis, out):
    spec = importlib.util.spec_from_file_location("ground", ground)
    g = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(g)
    ms = []
    todo = []
    for b in BUILDINGS + list(houses(json.load(open(gis)))):   # the list comes first: the rows add their rooms to ADDED
        rooms = [r for q in ADDED.get(b["id"][10:], ()) for r in added(b["f"], *q)]
        if rooms:
            b = {**b, "f": b["f"] + rooms, "more": b["more"] + ADDED_NOTE, "tik2": "20100408"}
        if b["id"][10:] in GONE:
            b = {**b, "more": b["more"] + GONE_NOTE}
        pts = [p for f in b["f"] for p in f[3]]
        own = [p for f in b["f"][:len(b["f"]) - len(rooms)] for p in f[3]]                     # the added rooms do not move the house
        todo.append((b, [[(min(p[i] for p in own) + max(p[i] for p in own)) / 2 for i in (0, 1)]] + pts))
    ready = iter(lnglat([p for _, pts in todo for p in pts]))      # one call for all: starting node is the slow part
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
        src = {"tik": b["file"], "url": FILE + b["file"]} if b["file"] else {"tik": "", "url": GIS, "noplan": 1, "vol": {
            "asof": "לפי צילום אוויר מ-2023",
            "outline": ["המפה הפתוחה של הוועדה המקומית נגב מערבי, מוזז ומותאם לגג שבתצלום האוויר של המרכז למיפוי ישראל מ-2023", GIS],
            "heights": [f"גובה של מבנה דומה, לפי תוכנית {b['like']}", FILE + b["like"]] if b["like"]
            else ["חישוב מאורך הצל בצילום האוויר מ-2023, המרכז למיפוי ישראל", "https://www.govmap.gov.il/"]}}
        ms.append({"at": [round(lng, 7), round(lat, 7)], "f": fs, "id": b["id"], "name": b["name"], **src,
                   "year": b["year"], "zero": round(g.h(lng, lat) + b.get("lift", 0), 1), "zest": True, "place": "gis", "place_m": 2, "area": [b["area"], None],
                   "floors": b.get("storeys", 1), "below": 0, "era": b["era"], "more": b["more"], **({"tik2": b["tik2"]} if "tik2" in b else {})})
    json.dump({"city": "הנגב המערבי", "archive": "הוועדה המקומית לתכנון ובנייה נגב מערבי", "m": ms}, open(out, "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))
    for m in ms:
        print(m["id"], m["at"], "0.00 =", m["zero"], len(m["f"]), "parts, top", max(f["t"] for f in m["f"]))


main(*sys.argv[1:])
