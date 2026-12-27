"""Netiv HaAsara: building models from the Hof Ashkelon planning committee's own sources.

    <venv python> pipeline/oct7_buildings/netiv_haasara.py <israel-dem-v3.pmtiles> <out.json>      (from the repo root; needs node)

Shape and heights: the approved plans in the committee's archive (hoa.bartech-net.co.il), metres above the plan's 0.00.
Turn: the roof on the committee's 2023 photo (mg2.gis-net.co.il/HofAshkelonGis), found by plot number. Place: the
building's outline on the same map, not the roof on the photo: buildings lean west and a little south there (the ridge of
plot 48 lies 2.2 m west of where its own eaves put it, about 0.47 m for every metre of height), and the outlines lie where
that lean, taken back, puts the houses. compare.py in the working folder gives the shift. Ground: our DEM. A sloped roof is steps.

SHIFT and FLOOR below move every building at once. What stands behind them (25 Dec 2026, measured in the whole moshav):
place: roads and junctions on the site's Esri photo lie 0.9 m west and 0.9 m south of the committee's photo, and the base map's
buildings 0.6 m west and 0.6 m south of the committee's outlines (119 pairs), so nothing is moved; roofs on the Esri photo stand
0.6 to 0.8 m east and 1.6 to 1.8 m north of the same roofs on the committee's (up to 4 m on some), because each photo was taken
from another side. Height: the ground written on 18 plans is 2.4 m under to 3.2 m over our DEM (median 1.1 under), not one
offset: the DEM comes from 5 m contours and is flat at 65 on the hill's top, where the plans go up to 68.
"""
import os, json
import math
import subprocess
import sys
from io import BytesIO

SHIFT = (0, 0)          # metres east and north, added to every building
FLOOR = "ground"        # 0.00 of every building: "ground" = our DEM + how far the plan sets it above its own ground (lift); "plan" = as written above the sea
FILE = "https://hoa.bartech-net.co.il/PermitApplicationDetails?Definement_Entity_Type=51&Entity_Type=P&Entity_Number="


def strip(ring, lo, hi):
    """The part of a convex ring between x = lo and x = hi"""
    for side, c in ((1, lo), (-1, hi)):
        out = []
        for a, b in zip(ring, ring[1:] + ring[:1]):
            da, db = side * (a[0] - c), side * (b[0] - c)
            if da >= 0:
                out.append(a)
            if da * db < 0:
                q = da / (da - db)
                out.append((a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q))
        ring = out
    return ring


def area(r):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, r[1:] + r[:1])) / 2


def piece(walls, roof, z, base, slab, thick=.47, step=1.0):
    """walls, roof: convex rings on the plan; z(x): the roof's top; slab: where the upper storey starts (None: one storey)"""
    f = [("ground", base, slab, walls)] if slab else []
    for ring, wall in ((walls, True), (roof, False)):
        x0, x1 = min(p[0] for p in ring), max(p[0] for p in ring)
        n = max(1, round((x1 - x0) / step))
        for i in range(n):
            a, b = x0 + (x1 - x0) * i / n, x0 + (x1 - x0) * (i + 1) / n
            r, t = strip(ring, a, b), z((a + b) / 2)
            if len(r) > 2 and abs(area(r)) > .05:
                f.append(("upper" if slab else "ground", slab or base, t - thick, r) if wall else ("roof", t - thick, t, r))
    return f


def box(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def house_5559():
    """Written: 15.00 x 12.30, storeys 0.00, +1.19 and +2.89, ridges +7.60 and +6.80; slopes measured off section A-A. The
    lower wing's ridge is where the photo has it (in line with the main one, no hip), not where the plan does."""
    main = lambda x: 7.6 - (.445 * (9.95 - x) if x < 9.95 else .42 * (x - 9.95))
    wing = lambda x: main(x) - .8
    low = -.9
    return (piece(box(4.8, .9, 14, 8.8), box(4.1, .4, 14.5, 8.8), main, low, 2.64)
            + piece(box(14, 3.5, 15, 8.8), box(14.5, 3, 15.5, 8.8), main, low, 2.64)
            + piece([(4.8, 1.7), (3.1, 0), (2.1, 0), (0, 2.1), (0, 3.1), (2.7, 5.8), (4.8, 5.8)],
                    [(4.1, .4), (3.3, -.5), (1.95, -.5), (-.5, 1.8), (-.5, 3.2), (2.4, 6.25), (4.1, 6.25)], main, low, None)
            + piece(box(4.8, 8.8, 14, 12.3), box(4.3, 8.8, 14.5, 12.8), wing, -1.53, .95))


def house_6070():
    """Written: 20.00 x 17.20 over the roof, 0.00 = 66.70 above the sea, ridges +7.58 (west) and +6.08 (east) with windows in
    the step between, slopes 43% and 40%. The x here is the plan's y. The shelter in the lower storey is not told apart."""
    east, west = lambda y: 6.08 - .4 * (8.7 - y), lambda y: 7.58 - .43 * (y - 8.7)
    b = lambda x0, x1, y0, y1: box(y0, -x1, y1, -x0)
    p = lambda walls, roof, z, slab, low=-1.9: piece(b(*walls), b(*roof), z, low, slab)
    return (p((4.3, 9.1, .3, 3.8), (4.3, 11.5, 0, 3.8), east, 0) + p((9.1, 11.5, 2.2, 3.8), (4.3, 11.5, 3.7, 3.8), east, 0)
            + p((.2, 15.8, 3.9, 8.7), (0, 14.4, 3.8, 8.7), east, 0) + p((14.4, 16.6, 2.2, 8.7), (14.4, 16.6, 2, 8.7), east, .55)
            + p((16.6, 16.8, 2.2, 2.4), (16.6, 20, 2, 7.6), east, None) + p((19.8, 20, 2.2, 2.4), (19.8, 20, 2, 2.1), east, None)
            + p((16.6, 20, 7.4, 7.6), (16.6, 20, 7.5, 7.6), east, None)
            + p((.8, 16.6, 8.7, 11.5), (.8, 16.6, 8.7, 11.5), west, 1.05)
            + p((.8, 14.6, 11.5, 13.9), (.8, 14.6, 11.5, 15), west, 1.05) + p((.8, 4.4, 13.9, 15), (.8, 11.4, 15, 17.2), west, 1.05)
            + p((11.4, 14.6, 13.9, 15), (11.4, 11.5, 14.9, 15), west, 1.05)
            + p((.1, .8, 8.7, 10.5), (0, .8, 8.7, 10.6), lambda y: 6.08 - .43 * (y - 8.7), 1.05)
            + [("ground", .8, 1.05, b(.8, 11.4, 13.9, 17))])


def house_5740():
    """Written: 13.40 x 17.70 over the roof, 0.00 = 66.50 above the sea, ridge +5.78, slopes 32% north, 39% and 68% south, the
    porch's 160%. The x here is the plan's y. The bay window's little roof is two steps."""
    north, south, steep = lambda y: 5.78 - .32 * (y - 6.9), lambda y: 5.78 - .39 * (6.9 - y), lambda y: 5.78 - .68 * (6.9 - y)
    b = lambda x0, x1, y0, y1: box(y0, -x1, y1, -x0)
    p = lambda walls, roof, z, slab, low=-.6: piece(b(*walls), b(*roof), z, low, slab)
    r = lambda roof, z, thick, step: [f for f in piece(b(*roof), b(*roof), z, 0, None, thick, step) if f[0] == "roof"]
    return (p((.6, 11.1, .75, 6.9), (.6, 11.1, .75, 6.9), south, .9, -1.9) + r((0, .6, 0, 6.9), steep, .85, 1) + r((11.1, 11.65, 0, 6.9), steep, .85, 1)
            + r((.6, 11.1, 0, .75), steep, .6, 1) + p((.6, 11.1, 6.9, 15.85), (0, 11.65, 6.9, 17.7), north, None)
            + p((11.1, 12.25, 10.7, 15.85), (11.65, 13.4, 9.3, 17.7), north, None) + r((11.65, 13.4, 5.95, 9.3), lambda y: 5.01 - 1.6 * (9.3 - y), 1.1, .56)
            + [("ground", -.6, 2.8, b(12.25, 12.85, 11.8, 14.5)), ("ground", -.6, 3.9, b(12.65, 12.85, 9.3, 10.7)), ("ground", -.6, 2, b(2.2, 6, 15.85, 17.2)),
               ("ground", -.6, 2.2, b(0, .6, 5.6, 9.3)), ("roof", 2.2, 2.6, b(-.65, .6, 5, 9.9)), ("roof", 2.6, 3.1, b(-.2, .6, 6, 8.9))])


def house_5511():
    """Written: 21.60 x 13.90 over the roof, 0.00 = 64.10 above the sea; levels above the sea: ridges 71.45 and 70.45, eaves
    66.70 and 66.30 (west). Two crossing gables, the notches between them under small lean-tos."""
    main = lambda x: 7.35 - .81 * abs(x - 5.85)
    wing = lambda y: 6.35 - (.664 * (5.75 - y) if y < 5.75 else .557 * (y - 5.75))
    back = lambda fs: [(k, lo, hi, [(-v, u) for u, v in q]) for k, lo, hi, q in fs]      # the wing slopes along y
    flip = lambda q: [(y, -x) for x, y in q]
    f = []
    for q in (box(.85, 1.87, 1.7, 8.9), box(1.7, 1.87, 5.85, 12.4), box(5.85, 1.87, 10.35, 12.4), box(3.95, .87, 7.3, 1.87), box(3.35, 12.4, 6.2, 13.1), box(10.35, 1.87, 10.9, 7.7)):
        f += [x for x in piece(q, q, main, -1, None, .95) if x[0] != "roof"]
    for q in (box(0, 0, 5.85, 13.9), box(5.85, 0, 11.6, 13.9)):
        f += [x for x in piece(q, q, main, -1, None, .95) if x[0] == "roof"]
    for q in (box(10.9, 2.9, 14.4, 5.75), box(10.9, 5.75, 15.4, 7.7), box(14.4, .9, 18.03, 5.75), box(15.4, 5.75, 20.76, 10.57), box(20.56, 10.57, 20.76, 11.6), box(20.56, .9, 20.76, 1.5)):
        f += back([x for x in piece(flip(q), flip(q), wing, -.5, None, .75) if x[0] != "roof"])
    for q in ([(7.08, 5.75), (13.65, 5.75), (13.65, 2.47), (9.78, 2.47)], box(13.65, .1, 21.6, 5.75), [(7.08, 5.75), (14.6, 5.75), (14.6, 8.26), (8.8, 8.26)], box(14.6, 5.75, 21.6, 13.2)):
        f += back([x for x in piece(flip(q), flip(q), wing, -.5, None, .75) if x[0] == "roof"])
    for q, z in ((box(11.6, 1.93, 13.65, 2.9), lambda y: 2.6 + .664 * (y - 1.93)), ([(11.6, 10.1), (14.6, 10.1), (14.6, 7.7), (10.4, 7.7)], lambda y: 2.6 + .557 * (10.1 - y))):
        f += back([x for x in piece(flip(q), flip(q), z, -.5, None) if x[0] == "roof"])
    return f


def house_920094():
    """Written: 11.70 x 16.90, 0.00 = 65.30 above the sea, north storeys at -1.40 and +1.40, south at 0.00 and +2.80, ridge
    +7.10, dormer +5.40, north eave +4.10. The rest is measured off the roof plan. The parking under the north gable is open.
    The dormer runs down over the balcony, as on the photo; the plan ends it at y 3.06 and leaves the balcony open."""
    north, south, dormer = lambda y: 7.1 - .403 * (y - 8.83), lambda y: 7.1 - .45 * (8.83 - y), lambda y: 7.1 - .295 * (8.83 - y)
    b = lambda x0, x1, y0, y1: box(y0, -x1, y1, -x0)
    only = lambda k, fs: [f for f in fs if (f[0] == "roof") == (k == "roof")]
    walls = lambda q, z, slab, low: only("walls", piece(b(*q), b(*q), z, low, slab))
    roof = lambda q, z, thick=.5, step=1.0: only("roof", piece(b(*q), b(*q), z, 0, None, thick, step))
    turn = lambda fs: [(k, lo, hi, [(y, -x) for x, y in r]) for k, lo, hi, r in fs]      # the gable slopes along x
    gable = lambda x: 6.55 - .87 * abs(x - 6.35)
    f = [("ground", -1.8, 1.1, b(*q)) for q in ((1.25, 4.35, 9.1, 15.9), (4.35, 8.45, 8.83, 12.7), (8.45, 11.75, 8.83, 15.7), (11.75, 12.15, 8.83, 10.8), (4.15, 4.35, 15.9, 17.4), (8.45, 8.65, 15.9, 17.4))]
    for q in ((1.25, 11.95, 10.8, 15.9), (.45, 12.15, 8.83, 10.1), (1.25, 12.15, 10.1, 10.8)):
        f += walls(q, north, None, 1.1)
    f += turn(only("walls", piece(box(4.15, 15.9, 8.65, 17.4), box(4.15, 15.9, 8.65, 17.4), gable, 1.1, None, .5, .75)))
    f += [("ground", -.6, 2.5, b(.85, 4.55, 1.9, 8.83)), ("ground", -.6, 2.3, [(y, -x) for x, y in ((.85, 1.9), (1.25, .9), (2.25, .5), (3.15, .5), (4.15, .9), (4.55, 1.9))]), ("ground", 2.5, 2.8, b(.85, 4.55, 1.1, 3.57))]
    f += walls((4.55, 10.75, 1.9, 8.83), south, 2.8, -.6) + walls((.45, 4.55, 3.57, 8.83), south, None, 2.5) + walls((1.2, 4.75, 3.57, 8.83), dormer, None, 2.8)
    f += roof((.72, 12.71, 8.83, 16.28), north) + roof((0, .72, 8.83, 10.48), north) + roof((0, 1.55, 0, 8.83), south) + roof((4.53, 11.25, 0, 8.83), south) + roof((1.55, 4.53, 0, 1), south)
    f += roof((1, 5.03, 1, 8.83), dormer) + roof((11.25, 12.71, 4.92, 8.83), lambda y: 7.1 - 1.71 * (8.83 - y), 1.0, .5)
    ring = [(3.56, 16.28), (6.35, 10.24), (9.15, 16.28), (9.15, 17.9), (3.56, 17.9)]
    return f + turn(only("roof", piece(ring, ring, gable, 0, None, .75, .7)))


def flat(rects, slab, top, bays, low=-.3):
    """The centre's prefabricated flat-roofed buildings. rects: [(x0, y0, x1, y1), the sides with a parapet, of l r b t]; slab: the
    roof's top in each; bays: boxes of the deep window frames, which stand out from the wall between the sill and the lintel."""
    f, w = [], .2
    for (q, sides), z in zip(rects, slab):
        x0, y0, x1, y1 = q
        f += [("ground", low, z - .12, box(*q)), ("roof", z - .12, z, box(*q))]
        f += [("roof", z, top, box(*{"l": (x0, y0, x0 + w, y1), "r": (x1 - w, y0, x1, y1), "b": (x0, y0, x1, y0 + w), "t": (x0, y1 - w, x1, y1)}[k])) for k in sides]
    return f + [("ground", .9, 2.9, box(*q)) for q in bays]


def club_5412():
    """Written: 14.72 x 11.12 less 7.20 x 3.60, parapet +3.62, hall 2.80 + 0.35 + 0.05, side rooms 2.80 + 0.12."""
    at = (1.96, 5.56, 9.16, 12.76)
    return flat([((0, 3.6, 14.72, 11.12), "lrt"), ((7.2, 0, 14.72, 3.6), "lrb")], (3.2, 2.92), 3.62,
                [(x - 1, 11.12, x + 1, 11.6) for x in at] + [(-.48, y - 1, 0, y + 1) for y in (5.56, 9.16)]) + [("roof", 3.2, 3.62, box(0, 3.6, 7.2, 3.8))]


def shop_5411():
    """Written: the same prefabricated system, 14.72 x 11.12 less 7.20 x 3.60, parapet +3.62, all of it 2.80 + 0.35 + 0.05."""
    return flat([((3.6, 0, 11.12, 14.72), "rbt"), ((0, 7.2, 3.6, 14.72), "lbt")], (3.2, 3.2), 3.62,
                [(11.12, y - 1, 11.6, y + 1) for y in (1.96, 5.56, 9.16, 12.76)] + [(x - 1, -.48, x + 1, 0) for x in (5.56, 9.16)]) + [("roof", 3.2, 3.62, box(3.6, 0, 3.8, 7.2))]


def clinic_54080():
    """Written: the first building of 1982, 7.52 x 7.52 less 3.60 x 3.60, and the enlargement of 1983, 11.12 x 7.52; 2.80 + 0.12 + 0.70."""
    return flat([((0, 3.79, 7.52, 7.71), "lbt"), ((3.6, .19, 7.52, 3.79), "lrb"), ((7.54, 3.6, 18.66, 11.12), "lrbt")], (2.92,) * 3, 3.62,
                [(x - 1, 11.12, x + 1, 11.55) for x in (9.5, 13.1, 16.7)] + [(x - 1, 7.71, x + 1, 8.14) for x in (1.96, 5.56)])


def office_5413():
    """The secretariat. Written: a stepped shape in a square of 14.72, every step 3.60, 125.95 m2; parapet +3.62, rooms 2.80 + 0.12."""
    q = [(3.6, 0), (3.6, -3.6), (0, -3.6), (0, -14.72), (3.92, -14.72), (3.92, -11.12), (7.52, -11.12), (7.52, -7.52), (11.12, -7.52), (11.12, -3.92), (14.72, -3.92), (14.72, 0)]
    return [("ground", -.3, 2.8, q), ("roof", 2.8, 2.92, q)] + rim(q + q[:1], 2.92, 3.62)


def shelter_5409():
    """The public shelter. Written: 14.30 x 7.30 under the ground, its roof slab is 0.00, 0.10 above the ground; the two stair heads +2.80, the hatch +1.30."""
    return [("ground", -.2, 0, box(0, -7.35, 14.3, 0)), ("upper", 0, 2.8, [(10.8, -3.5), (12.3, -3.5), (12.3, -5.5), (14.3, -5.5), (14.3, 0), (10.8, 0)]),
            ("upper", 0, 2.8, [(0, -7.35), (3.55, -7.35), (3.55, -3.68), (2, -3.68), (2, -1.85), (0, -1.85)]), ("upper", 0, 1.3, box(6.1, -8.1, 8, -5.7))]


def armoury_20060505():
    """Written on 20221371, the permit to move this same movable store: 3.06 x 4.41, roof slab +2.75, parapet 3.16 x 4.51 up to +3.03. x along the front, y inwards."""
    r = box(-.05, -.05, 3.11, 4.46)
    return [("ground", -.15, 2.63, box(0, 0, 3.06, 4.41)), ("roof", 2.63, 2.75, r)] + rim(r + r[:1], 2.75, 3.03, .18)


def room_20050346():
    """Written: the standard protected room of 2005, 3.00 x 3.00, roof slab +2.85, parapet +3.15."""
    r = box(-1.5, -1.5, 1.5, 1.5)
    return [("ground", -.2, 2.73, r), ("roof", 2.73, 2.85, r)] + rim(r + r[:1], 2.85, 3.15)


# Protected rooms beside houses, of the 114 of request 20050346, that no model of a house had: middle and turn from the 2023 photo, each within 8 m of its mark on the plan's map
ROOMS = [(156442.2, 609400.4, -3), (156823.2, 609370.2, 42), (156334.1, 609296.4, -17), (156589.4, 609280.7, 4), (156669.6, 609289.4, 6), (156736.5, 609266.7, 11), (156262.4, 609211.4, -9),
         (156145, 609104, -11), (156291.7, 609076.8, -43), (156229.9, 608778, -6), (156014.5, 608553, -39), (156025, 608578.6, -44), (156036.8, 608505.2, 42), (156325.5, 609060, -42), (156337.8, 609047.8, -44)]


def rail(q, sides, lo, hi, w=.2):
    x0, y0, x1, y1 = q
    return [("roof", lo, hi, box(*{"l": (x0, y0, x0 + w, y1), "r": (x1 - w, y0, x1, y1), "b": (x0, y0, x1, y0 + w), "t": (x0, y1 - w, x1, y1)}[k])) for k in sides]


def house_5673():
    """Written: 18.00 x 21.00, 0.00 = 60.30 above the sea, roofs +3.55 and +3.05, parapets +4.00 and, on the west room, +3.70. The
    round terrace and the entrance are open under the roof. The lower storey is under the ground and is not shown."""
    arc = lambda q, a, b: [(8.9 + q * math.cos(math.radians(t)), 5.1 + q * math.sin(math.radians(t))) for t in range(a, b + 1, 10)]
    f = [("ground", -.9, z, box(*q)) for q, z in (((3.8, 14.3, 12.6, 21), 3.35), ((12.6, 15.1, 14, 19.2), 3.35), ((8.9, 8.6, 13.3, 15.1), 2.85), ((10.3, 8.6, 13.3, 14.3), 3.35),
         ((0, 4, 3.8, 8.6), 2.85), ((3.8, 5.2, 10.3, 8.6), 2.85), ((10.3, 5.2, 11.9, 8.6), 3.35), ((8.9, 0, 14, 5.2), 2.85), ((14, 8.2, 18, 12.4), 2.85))]
    f += [("ground", -.9, 0, arc(5.1, 180, 270) + [(8.9, 5.2), (3.8, 5.2)]), ("ground", 2.85, 3.35, arc(5.1, 270, 360) + [(14, 5.2), (8.9, 5.2)])]
    f += [("roof", 3.35, 3.55, q) for q in (box(3.8, 14.3, 14, 21), box(10.3, 5.1, 14, 14.3), arc(5.1, 180, 360))]
    f += [("roof", 2.85, 3.05, box(*q)) for q in ((3.8, 5.1, 10.3, 8.6), (8.9, 8.6, 10.3, 14.3), (0, 4, 3.8, 8.6), (14, 8.2, 18, 12.4), (12.6, 0, 14, 1.6))]
    f += rail((3.8, 14.3, 14, 21), "ltb", 3.55, 4) + rail((10.3, 5.1, 14, 21), "r", 3.55, 4) + rail((10.3, 5.1, 14, 14.4), "l", 3.05, 4) + rail((3.8, 5, 10.5, 8.6), "b", 3.05, 4)
    f += rail((0, 4, 3.8, 8.6), "lrbt", 3.05, 4) + rail((14, 8.2, 18, 12.4), "rbt", 3.05, 3.7)
    o, i = arc(5.1, 180, 360), arc(4.9, 180, 360)
    return f + [("roof", 3.55, 4, [o[k], o[k + 1], i[k + 1], i[k]]) for k in range(len(o) - 1)]


def house_5607():
    """Written: 19.30 x 21.80 with the parking's walls, 0.00 = 51.50 above the sea; roofs +4.50 (living), +4.00 (bedrooms, floor
    +0.90), +3.80 (kitchen) and +2.80, parapets +4.80, +4.80 and +4.10. The parking is open under the roof; the parking's walls
    past the roof, the railings and the steps are left out, and so is the lower storey, which is mostly under the ground."""
    f = [("ground", -.9, z, box(*q)) for q, z in (((0, 5.2, 5.4, 11.6), 4.3), ((7.55, 1, 11.35, 8.2), 2.6), ((11.35, 1, 14.45, 3.4), 2.6), ((5.4, 6, 7.55, 8.8), 2.6), ((7.55, 8.2, 10.1, 8.8), 2.6),
         ((9.1, 8.8, 10.1, 13.7), 2.6), ((10.1, 8.2, 17, 16.7), 3.8), ((12.1, 16.7, 15.9, 20.8), 3.8), ((9.1, 13.7, 17, 21.5), .9))]
    f += [("ground", 2.8, 3.6, box(7.4, .9, 14.5, 5.2)), ("roof", 4.3, 4.5, box(0, 5.2, 5.4, 11.6)), ("roof", 3.6, 3.8, box(7.4, .9, 14.5, 5.2))]
    f += [("roof", 3.8, 4, box(10.1, 8.1, 17, 17.3)), ("roof", 3.8, 4, box(10.1, 17.3, 15.9, 20.8))]
    f += [("roof", 2.6, 2.8, box(*q)) for q in ((5.3, 0, 15.5, 8.2), (5.4, 8.2, 10.1, 8.8), (9.1, 8.8, 10.1, 12.6), (5.4, 10.7, 9.1, 11.6))]
    f += rail((0, 5.2, 5.4, 11.6), "lrbt", 4.5, 4.8) + rail((7.4, .9, 14.5, 5.2), "lrbt", 3.8, 4.1) + rail((10.1, 8.1, 17, 17.3), "rb", 4, 4.8)
    return f + rail((10.1, 8.1, 15.9, 20.8), "lt", 4, 4.8) + rail((15.7, 17.3, 15.9, 20.8), "r", 4, 4.8) + rail((15.7, 17.1, 17, 17.3), "t", 4, 4.8)


def house_5516():
    """Written: 19.54 long, 0.00 = 51.50 above the sea, south part's floor +0.80, ridges +6.10 (south) and +5.30 (north); slopes 36%
    west and 27% east, measured off section B-B. The x here is the plan's y. Open under the roof: the parking and the north corner.
    The beams over the west terrace carry no roof and are left out."""
    z = lambda top: lambda y: top - (.27 * (7.45 - y) if y < 7.45 else .36 * (y - 7.45))
    b = lambda x0, x1, y0, y1: box(y0, -x1, y1, -x0)
    f = []
    for top, walls, roof in ((6.1, ((0, 8.85, 1.2, 7.45), (1.05, 8.85, 7.45, 9.1), (1.05, 7, 9.1, 12.9), (2.9, 8.75, 0, 1.2)),
                              ((-.45, 9.1, .43, 7.45), (-.45, 9.1, 7.45, 8), (.5, 7.35, 8, 13.4), (7.35, 9.1, 8, 9.7), (2.7, 9.1, -2.2, .43), (4.4, 9.1, -3.3, -2.2))),
                             (5.3, ((8.75, 15.65, 1.2, 7.45), (8.75, 14, 7.45, 13.2), (14, 19.5, 7.45, 11.85), (15.3, 18.95, 0, 4.7)),
                              ((9.1, 15.5, .65, 7.45), (15.5, 19.85, -.5, 7.45), (9.1, 16.9, 7.45, 13.85), (16.9, 20.3, 7.45, 12.6)))):
        f += [x for q in walls for x in piece(b(*q), b(*q), z(top), -.7, None, .2) if x[0] != "roof"]
        f += [x for q in roof for x in piece(b(*q), b(*q), z(top), 0, None, .3) if x[0] == "roof"]
    return f


def lean(q, z, lo, axis="x", kind="ground", thick=.3, step=1.0):
    """A part under a roof that slopes along x or y. q: (x0, y0, x1, y1) or a ring; lo None: only the roof itself, thick deep"""
    sw = (lambda r: r) if axis == "x" else (lambda r: [(y, x) for x, y in r])
    ring = sw(box(*q) if len(q) == 4 and not isinstance(q[0], tuple) else q)
    x0, x1 = min(p[0] for p in ring), max(p[0] for p in ring)
    n, f = max(1, round((x1 - x0) / step)), []
    for i in range(n):
        a, b = x0 + (x1 - x0) * i / n, x0 + (x1 - x0) * (i + 1) / n
        r, t = strip(ring, a, b), z((a + b) / 2)
        if len(r) > 2 and abs(area(r)) > .05 and (lo is None or t - thick > lo):
            f.append(("roof", t - thick, t, sw(r)) if lo is None else (kind, lo, t - thick, sw(r)))
    return f


def arc(x, y, r, a, b, step=15):
    return [(x + r * math.cos(math.radians(t)), y + r * math.sin(math.radians(t))) for t in range(a, b + 1, step)]


def rim(pts, lo, hi, w=.2):
    """A parapet along a line of points; the inside is on the left"""
    f = []
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        d = math.hypot(x1 - x0, y1 - y0)
        u, v = -(y1 - y0) / d * w, (x1 - x0) / d * w
        f.append(("roof", lo, hi, [(x0, y0), (x1, y1), (x1 + u, y1 + v), (x0 + u, y0 + v)]))
    return f


def house_5736():
    """Written: 13.40 x 17.10 over the roof, storeys -1.40, -0.30, 0.00 and +1.40, ridge +7.10, eave +2.70, wall tops +3.90 and
    +4.00. The parking and the porch are open under the roof; the hollow of the roof over the bay is drawn as a hole."""
    north, south = lambda y: 7.1 - .456 * (y - 7.45), lambda y: 7.1 - .45 * (7.45 - y)
    f = [("ground", -.6, 2.5, box(8.9, 13.6, 12.5, 14.25)), ("ground", -.6, 2.5, arc(10.65, 14.25, 1.75, 0, 180)), ("roof", 2.5, 2.7, box(8.9, 14.25, 12.5, 15.9))]
    f += [("ground", -1.6, 1.1, box(*q)) for q in ((.95, 3.7, 4.6, 7.3), (4.6, 3.7, 9.45, 6.4), (6.55, .5, 9.45, 3.7), (.5, .5, .75, .9))]
    f += [("ground", 1.1, 1.4, box(.5, .5, 9.95, 6.4)), ("ground", -.6, 2.6, box(.65, 9.4, .95, 9.7))]
    for q in ((3.25, 7.45, 9.05, 14.25), (9.05, 7.45, 12.5, 13.6)):
        f += lean(q, north, -.6, "y")
    f += lean((3.25, 6.4, 12.5, 7.45), south, -.6, "y") + lean((.5, .5, 9.95, 6.4), south, 1.4, "y", "upper") + lean((.5, 6.4, 3.25, 7.45), south, 1.4, "y", "upper")
    for q in ((2.4, 7.45, 8.4, 17.1), (0, 7.45, 2.4, 10.5), (8.4, 7.45, 13.4, 14.2), (8.4, 15.9, 13.4, 17.1), (13.1, 14.2, 13.4, 15.9)):
        f += lean(q, north, None, "y")
    return f + lean((0, 5.9, 13.4, 7.45), south, None, "y") + lean((0, 0, 10.45, 5.9), south, None, "y")


def house_5528():
    """Written: 20.00 x 17.50, 0.00 = 63.30 above the sea; west part at -1.12 and +1.44, its two sheds from +7.50 down to +4.44, the
    east part's two from +5.70 down to +3.00, flat roofs +4.44 and +3.70."""
    a, b = lambda x: 7.4 - .33 * (9.2 - x), lambda y: 7.4 - .41 * (y - 10.2)
    c, d = lambda x: 5.6 - .3 * (x - 12), lambda y: 5.6 - .375 * (7.8 - y)
    bay = arc(1.75, 15.15, 1.75, 90, 270) + [(2.9, 13.4), (2.9, 16.9)]
    f = [("ground", -1.3, 1.44, box(*q)) for q in ((0, 0, 9.2, 10.2), (0, 10.2, 2.9, 12.6), (2.9, 10.2, 5.5, 16.9), (5.5, 10.2, 9.2, 17.5))]
    f += [("ground", -1.3, 4.24, bay), ("roof", 4.24, 4.44, bay), ("upper", 1.44, 4.1, box(0, 10.2, 2.9, 12.6)), ("roof", 4.1, 4.44, box(0, 10.2, 2.9, 12.7))]
    f += rail((0, 0, 9.2, 3), "lrb", 1.44, 2.34) + [("upper", 2.34, 4.1, box(*q)) for q in ((0, 0, .2, .6), (9, 0, 9.2, .6), (0, 2.2, .2, 3), (9, 2.2, 9.2, 4.1))]
    f += lean((0, 3, 6.2, 10.2), a, 1.44, kind="upper") + lean((6.2, 4.1, 9.2, 10.2), a, 1.44, kind="upper") + lean((-.6, 0, 9.2, 10.2), a, None)
    f += lean((2.9, 10.2, 5.5, 16.9), b, 1.44, "y", "upper") + lean((5.5, 10.2, 9.2, 17.5), b, 1.44, "y", "upper") + lean((2.2, 10.2, 9.2, 18.1), b, None, "y")
    f += [("ground", -.6, 4.24, box(9.2, 7.8, 12, 11)), ("roof", 4.24, 4.44, box(9.2, 7.8, 12, 11.1)), ("ground", -.6, 2.8, box(9.2, 6.6, 12, 7.8))]
    f += lean((12, 7.8, 19.1, 11.6), c, -.6) + lean((12, 4, 20, 7.8), d, -.6, "y") + lean((17.6, 2.4, 20, 4), d, -.6, "y") + [("ground", -.6, 2.8, arc(17.35, 11.6, 1.9, 0, 180))]
    f += lean((12, 7.8, 20.6, 11.9), c, None) + lean((14.7, 11.9, 20.6, 14.25), c, None) + [("roof", 3.5, 3.7, box(12, 11.9, 14.7, 14.25)), ("ground", -.6, 3.5, box(12, 13.9, 12.4, 14.25)), ("ground", -.6, 2.8, box(19.6, 13.9, 20, 14.25))]
    return f + lean((9.2, 1.4, 20, 7.8), d, None, "y")


def house_5592():
    """Written: flat roofs +3.30, +2.90 and +2.50 with parapets +3.80, +3.30 and +3.00. The canopy's beams in the north are left out."""
    bay = [(8.5, 11.9), (12.2, 11.9)] + arc(10.35, 13.45, 1.85, 0, 180)
    f = [("ground", -.7, 3.1, box(5, 6.55, 16.5, 11.9)), ("roof", 3.1, 3.3, box(5, 6.55, 16.5, 11.9)), ("ground", -.7, 3.1, bay), ("roof", 3.1, 3.3, bay)]
    for q, z, top, sides in (((1.65, 0, 8.35, 6.55), 2.9, 3.3, "lrb"), ((0, 6.75, 5, 10.3), 2.9, 3.3, "lbt"), ((3.1, 11.95, 6.5, 17), 2.5, 3, "lt"), ((6.5, 11.95, 8.5, 18.5), 2.9, 3.3, "lt")):
        f += [("ground", -.9, z - .2, box(*q)), ("roof", z - .2, z, box(*q))] + rail(q, sides, z, top)
    return f + rail((5, 6.55, 16.5, 11.9), "lrb", 3.3, 3.8) + rail((5, 6.55, 8.5, 11.9), "t", 3.3, 3.8) + rail((12.2, 6.55, 16.5, 11.9), "t", 3.3, 3.8) + rim([(12.2, 11.9)] + arc(10.35, 13.45, 1.85, 0, 180) + [(8.5, 11.9)], 3.3, 3.8)


def house_5640():
    """Written: 16.50 x 13.60, 0.00 = 59.20 above the sea, flat roofs +4.40 and +3.72, parapets +4.90 and +4.22, open terrace +3.06 with
    a parapet of up to +3.96, ridge +6.90. The entrance is open under the terrace."""
    east = [(15.9, 6.1), (16.4, 7), (16.5, 8), (16.2, 9), (15.5, 9.8), (14.2, 10.1), (12.1, 12.3), (7.4, 12.3)]
    deck = [(6.6, 3.5), (7.2, 2.2), (7.5, 1.3), (8.3, .6), (9.2, .5), (10.1, .9), (10.8, 1.5)] + east
    tiles = [(3.1, 3.5), (10.3, 3.5), (12.9, 6), (13.2, 7.2), (12.8, 8.3), (12, 8.7), (8, 8.7), (7.3, 9.2), (6.2, 9.4), (5, 9.2), (3.1, 9.2)]
    z = lambda x: 6.9 - .347 * max(0, 10.3 - x)
    f = [("ground", -.9, 2.8, [(6.6, 3.5), (7.5, 2.5), (9.4, 2.5), (10.5, 1.6), (10.8, 1.5)] + east), ("roof", 2.8, 3.06, deck)] + rim(deck[1:], 3.06, 3.96)
    for q, z1, top, sides, lo in (((1.2, 9.1, 7.4, 13.6), 4.4, 4.9, "lrt", -1.5), ((0, 5.7, 3.1, 9.1), 4.4, 4.9, "lbt", -1.5), ((0, .5, 3.1, 5.7), 3.72, 4.22, "lb", -.9), ((3.1, 0, 6.6, 3.5), 3.72, 4.22, "rb", -.9)):
        f += [("ground", lo, z1 - .2, box(*q)), ("roof", z1 - .2, z1, box(*q))] + rail(q, sides, z1, top)
    return f + lean(tiles, z, 3.06, kind="upper") + lean(tiles, z, None)


def house_5589():
    """Written: 17.65 x 17.30, 0.00 = 46.82 above the sea, sheds from +7.24 to +3.24 and from +4.74 to +2.64, flat roofs +2.70, terrace
    +2.72 with a parapet of +3.62. The parking and the two porches are open; the courtyard is open to the sky, as in the plan."""
    a, b = lambda y: 7.24 - .404 * (9.9 - y), lambda x: 4.74 - .42 * (x - 12.3)
    f = [("ground", -.3, 2.4, box(*q)) for q in ((4.7, 14.3, 9, 17.3), (5.8, 9.9, 9, 14.3), (9, 10.4, 12.5, 12.3), (4.7, 4.1, 7.5, 9.9), (7.5, 8.9, 9.4, 10.4), (7.5, 4.1, 12.3, 5.1), (14.3, 2.5, 17.1, 5.1))]
    f += [("roof", 2.4, 2.7, box(*q)) for q in ((0, 14.3, 5.6, 17.3), (4.5, 9.9, 5.6, 14.3), (5.6, 8.9, 9.4, 17.3), (9.4, 8.9, 12.3, 12.5), (4.7, 4.1, 7.5, 8.9), (7.5, 4.1, 12.3, 5.1), (12.3, 2.2, 17.4, 5.1))]
    f += rail((5.6, 8.9, 9.4, 17.3), "lt", 2.7, 3.62) + rail((9.2, 12.5, 9.4, 17.3), "r", 2.7, 3.62) + rail((9.4, 12.3, 12.3, 12.5), "t", 2.7, 3.62) + rail((7.5, 8.9, 12.3, 9.1), "b", 2.7, 3.62)
    f += [("ground", -.3, 1.8, box(*q)) for q in ((0, 14.3, 4.2, 14.5), (0, 17.1, 4.2, 17.3))] + [("upper", 2.7, 5, box(4.7, 7.4, 6.2, 9.9)), ("roof", 5, 5.3, box(4.7, 7.4, 6.2, 9.9))]
    f += lean((1.1, 4.1, 4.7, 9.9), a, -.3, "y") + lean((1.1, .3, 12.3, 4.1), a, -.3, "y") + lean((1.1, 4.1, 4.7, 9.9), a, None, "y") + lean((1.1, 0, 12.3, 4.1), a, None, "y")
    return f + lean((12.3, 5.1, 17.1, 10.7), b, -.3) + lean((12.3, 5.1, 17.4, 12.75), b, None)


def house_5525():
    """Written: 0.00 = 59.00 above the sea, storeys -1.40, 0.00 and +1.40, ridges +5.10 (south) and +3.70. The north roof
    covers the terrace east of the house, as on the photo; the carport past it was not built as drawn and is left out."""
    s, n, l = lambda y: 5.1 - .36 * abs(y - 3.65), lambda y: 3.7 - .35 * abs(y - 13.9), lambda x: 3.7 - .35 * abs(x - 4.8)
    link = [(1.1, 7.3), (8.35, 7.3), (8.35, 10.3), (4.8, 13.9), (1.1, 10.2)]
    f = [("ground", -1.6, 1.2, box(.4, .6, 10.8, 6.7))] + lean((.4, .6, 10.8, 6.7), s, 1.2, "y", "upper") + lean((0, 0, 11.25, 7.3), s, None, "y")
    f += lean((1.8, 6.7, 7.75, 9), l, -.6) + lean((1.8, 9, 6.5, 10.8), l, -.6)
    for q in ((.7, 10.8, 11.4, 15.4), (.7, 15.4, 4.9, 16.9), (7.9, 15.4, 11.4, 16.9)):
        f += lean(q, n, -.6, "y")
    return f + lean((0, 10.25, 14.4, 17.5), n, None, "y") + lean(link, l, None)


def house_5509():
    """Written: 16.10 x 11.80 (walls), 0.00 = 52.75 above the sea, storeys 0.00, +1.65 and +3.15, sheds of 35%, the high one's top +7.50,
    terrace wall +4.15. The frame of beams round the bay's upper part is left out."""
    main, west = lambda y: 7.5 - .35 * (8.45 - y), lambda x: 6.2 - .35 * (6.7 - x)
    f = [("ground", -.5, 2.9, box(*q)) for q in ((5.75, 4.4, 10.9, 12.1), (5.25, .4, 8.1, 4.4), (9.9, 2.4, 14.65, 8.95), (8.1, 4.4, 9.9, 8.95))] + [("ground", -.5, 2.9, arc(14.65, 7.4, 1.65, -90, 90)), ("roof", 2.9, 3.15, arc(14.65, 7.4, 1.65, -90, 90))]
    f += [("ground", 2.9, 3.15, box(5.95, 2.4, 14.65, 8.95)), ("ground", 2.9, 3.15, box(6.7, 8.95, 10.9, 12.1))] + rim([(10.9, 8.95), (10.9, 12.1), (6.7, 12.1)], 3.15, 4.15)
    f += lean((5.95, 2.35, 15.3, 8.1), main, 3.15, "y", "upper") + lean((11, 8.1, 14.65, 9.5), lambda y: 5.95 - .35 * (y - 8.1), 3.15, "y", "upper")
    f += lean((5.57, 1.95, 15.8, 8.45), main, None, "y") + lean((11, 8.45, 15.3, 9.8), lambda y: 5.95 - .35 * (y - 8.1), None, "y") + lean((5.05, 0, 8.9, 1.95), lambda y: 3.7 - .35 * (1.95 - y), None, "y")
    for q in ((2.64, 8.6, 5.85, 12.1), (.38, 5.25, 5.85, 8.6), (1.77, 1.64, 5.85, 5.25)):
        f += lean(q, west, -.5)
    return f + [x for q in ((2.4, 8.5, 6.7, 13.3), (0, 5.2, 6.7, 8.5), (1.4, 1.3, 5.6, 5.2)) for x in lean(q, west, None)]


def house_5728():
    """Written: 16.40 x 15.30, 0.00 = 64.30 above the sea, floors -0.65, 0.00, +0.875 and +1.925, roofs +6.10, +4.75 and +3.60, parapets
    +6.40, +5.00 and +3.80, terraces +3.50 and +2.96. The free beams of the frame and the pergolas are left out, but for the frame on the west room."""
    porch = [(5.75, 5.75), (5.75, 0), (8.4, -2.5), (9.65, -1.4), (9.65, 5.75)]
    f = [("ground", -.9, 3.3, box(0, 0, 5.8, 5.8)), ("roof", 3.3, 3.5, box(0, 0, 5.8, 5.8)), ("ground", -.9, 2.76, box(5.8, 1.4, 9.65, 13.6)), ("roof", 2.76, 2.96, box(5.8, 1.4, 9.65, 13.6)), ("roof", 2.76, 2.96, porch)]
    f += rail((0, 0, 5.8, 5.8), "lb", 3.5, 6.4) + rail((0, 0, 5.8, 5.8), "rt", 6, 6.4) + rim([(5.75, 0), (8.4, -2.5)], 2.96, 3.8) + rail((5.8, 11.5, 9.65, 13.6), "lrt", 2.96, 3.8)
    f += [("upper", 2.96, 5.9, box(5.7, 5.75, 9.65, 11.5)), ("roof", 5.9, 6.1, box(5.7, 5.75, 9.65, 11.5))] + rail((5.7, 5.75, 9.65, 11.5), "lrbt", 6.1, 6.4)
    f += [("ground", -.9, 4.55, box(9.65, 5.2, 16, 11.5)), ("roof", 4.55, 4.75, box(9.65, 5.2, 16, 11.5))] + rail((9.65, 5.2, 16, 11.5), "lrbt", 4.75, 5)
    f += [("ground", -.9, 3.4, box(9.65, -1.5, 16.1, 5.2)), ("roof", 3.4, 3.6, box(9.65, -1.5, 16.1, 5.2))] + rail((9.65, -1.5, 16.1, 5.2), "lrb", 3.6, 3.8)
    return f + [("ground", -.9, 0, box(0, 5.8, 5.8, 15.3))]


def plane(ring, ze, zr, thick=.45, step=.8):
    """One face of a hipped roof, a convex ring whose first two points are its eave at height ze; its farthest point is at zr"""
    (x0, y0), (x1, y1) = ring[:2]
    d = math.hypot(x1 - x0, y1 - y0)
    c, s = (x1 - x0) / d, (y1 - y0) / d
    q = [(-(x - x0) * s + (y - y0) * c, (x - x0) * c + (y - y0) * s) for x, y in ring]
    g = 1 if max(p[0] for p in q) > -min(p[0] for p in q) else -1
    q = [(g * a, b) for a, b in q]
    far = max(a for a, _ in q)
    return [(k, lo, hi, [(x0 - g * a * s + b * c, y0 + g * a * c + b * s) for a, b in r]) for k, lo, hi, r in lean(q, lambda a: ze + (zr - ze) * a / far, None, "x", "roof", thick, step)]


def sheet(x0, y0, k):
    """Points read off the drawing, in its pixels: k to a metre, (x0, y0) its lower left corner"""
    return lambda *pts: [((x - x0) / k, (y0 - y) / k) for x, y in pts]


def house_5647():
    """Written: 19.40 x 19.75 at the walls, 0.00 = 63.50 above the sea, the upper wing's floor +1.32 over a storey at -1.20. The roof's faces are
    the plan's; eaves and ridges (+2.45 and +4.25, +3.60 and +4.95) are measured off the sections."""
    m = sheet(34, 1246, 50.5)
    a, b, c, d, e = (811, 324), (987, 506), (984, 628), (493, 317), (872, 550)
    f = [("ground", -1.4, 3.75, m((368, 194), (852, 205), (850, 348), (925, 428), (1105, 432), (1100, 745), (868, 739), e, (764, 438), (473, 434), (365, 434))),
         ("ground", -.4, 2.3, m((143, 400), (290, 404), (365, 337), (365, 434), (573, 434), (573, 547), (478, 634), (475, 775), (565, 868), (563, 918), (811, 925), (806, 1132), (740, 1194), (504, 1190),
                                 (418, 1100), (335, 1099), (287, 1145), (221, 1144), (85, 1002), (88, 870), (134, 826), (134, 760), (165, 732), (245, 734), (245, 664), (167, 663), (137, 631)))]
    for r in (((320, 143), (921, 157), a, d), ((320, 143), (312, 487), d), ((473, 487), (743, 490), a, d, (385, 418), (473, 418)), ((921, 157), (916, 326), a), ((916, 326), (990, 398), b, a),
              ((743, 490), (820, 570), b, a), ((990, 398), (1160, 402), b), ((1160, 402), (1150, 797), c, b), ((1150, 797), (814, 789), c), ((814, 789), (820, 570), b, c)):
        f += plane(m(*r), 3.6, 4.95)
    g, h, i, j = (303, 916), (438, 1053), (670, 1057), (310, 570)
    for r, ze, zr in ((((93, 348), (312, 352), j), 2.45, 4.25), (((87, 670), (93, 348), j, (308, 670)), 2.45, 4.25), (((41, 718), (34, 1018), g, (306, 718)), 2.1, 4.25), (((34, 1018), (207, 1197), (305, 1197), (378, 1130), h, g), 2.1, 4.25),
                      (((484, 1240), (762, 1245), i, h, (378, 1130)), 2.45, 4.25), (((865, 875), (858, 1155), i), 2.45, 4.25), (((858, 1155), (762, 1245), i), 2.45, 4.25), (((638, 870), (865, 875), i, h), 2.45, 4.25),
                      (((528, 759), (638, 870), h, g), 2.45, 4.25), (((530, 655), (528, 759), g, j, (385, 570)), 2.45, 4.25), (((626, 563), (530, 655), (385, 570), (473, 487)), 2.45, 3.7), (((627, 490), (626, 563), (473, 487)), 2.45, 3.7)):
        f += plane(m(*r), ze, zr)
    hexa = m((312, 487), (312, 570), (385, 570), (473, 487), (473, 418), (385, 418), (312, 487))
    return f + [("roof", 2.65, 2.9, hexa[:-1])] + rim(hexa, 2.9, 4.45) + [("roof", 3.95, 4.25, m((235, 670), (307, 670), (307, 718), (235, 718)))]


def house_5574():
    """Written: 16.00 x 18.01, 0.00 = 64.20 above the sea, floors -1.40, 0.00, +1.05 and +2.98, roofs +4.05 (behind walls up to +6.00) and +5.78, all
    parapets +6.00, the round kitchen +2.96 with a parapet to +3.88. The oval terrace is open, with its ring beam."""
    m = sheet(0, 945, 38)
    a, b, c = m((552, 208), (795, 443), (715, 520), (525, 590), (355, 425)), m((355, 425), (530, 588), (397, 728), (215, 560)), m((450, 680), (530, 745), (665, 740), (668, 942), (470, 945), (470, 800), (400, 728))
    f = [("ground", -1.7, 3.8, a), ("roof", 3.8, 4.05, a)] + rim(m((715, 520), (795, 443), (552, 208), (355, 425)), 4.05, 6)
    for r in (b, c):
        f += [("upper", -.4, 5.5, r), ("roof", 5.5, 5.78, r)] + rim(r[::-1] + r[-1:], 5.78, 6)
    k = arc(6.05, 9.47, 2.9, 0, 345)
    dining = m((319, 800), (470, 945), (470, 800), (397, 728))
    f += [("ground", -.4, 2.7, k), ("roof", 2.7, 2.96, k)] + rim(k + k[:1], 2.96, 3.88) + [("ground", -.4, 2.7, dining), ("roof", 2.7, 2.96, dining)] + rim(m((319, 800), (470, 945)), 2.96, 3.28) + rim(m((210, 695), (319, 800)), 2.9, 3.28)
    oval = m((665, 740), (745, 650), (758, 590), (720, 520), (640, 500))
    return f + rim(oval, 3.28, 3.88) + [("ground", -.8, 0, m((450, 680), (530, 745), (665, 740), (745, 650), (758, 590), (720, 520), (640, 500), (525, 590)))] + [("ground", 0, 3.28, box(x - .12, y - .12, x + .12, y + .12)) for x, y in oval[:4]]


def house_5612():
    """Written: 18.60 x 24.80, 0.00 = 65.00 above the sea, floors -0.45, 0.00 and -0.90, roofs +2.45, +2.90 and +3.55, parapets +2.75, +3.20 and
    +3.95. The patio between the wings and the little court in the main one are open; the tiled porches and their beams are left out."""
    f = []
    for q, top, par, sides in (((0, 10.1, 6.35, 22.2), 2.45, 2.75, "lrbt"), ((5.1, 17.15, 8.8, 24.6), 2.45, 2.75, "rbt"), ((3.73, 10, 6.35, 12.3), 2.9, 3.2, "lrt"), ((3.73, 5.4, 12.6, 10), 2.9, 3.2, "lr"),
                               ((3.73, 3.25, 6.1, 5.4), 2.9, 3.2, "l"), ((9.3, 3.25, 12.6, 5.4), 2.9, 3.2, "r"), ((12.6, 7.7, 18.6, 17.3), 3.55, 3.95, "rbt"), ((6.35, 7.7, 12.6, 10.1), 3.55, 3.95, "lbt")):
        f += [("ground", -1, top - .25, box(*q)), ("roof", top - .25, top, box(*q))] + rail(q, sides, top, par)
    q = (3.73, 0, 12.6, 3.25)
    return f + [("ground", -1, 2.65, box(10.3, 0, 12.6, 3.25)), ("ground", -1, 2.65, box(3.73, 0, 10.3, .2)), ("roof", 2.65, 2.9, box(*q))] + rail(q, "lrb", 2.9, 3.2)


def house_5590():
    """Written: 19.50 x 18.20 at the walls, 0.00 = 63.80 above the sea, floors -0.30, 0.00 and +2.80, ridges +6.50 and +6.85, eaves +2.35, chimney
    +7.50. Under the wide roof the porch and the parking are open."""
    wide, long = lambda y: 6.5 - .63 * abs(y - 13.2), lambda x: 6.85 - 1.02 * abs(x - 16.8)
    f = [("ground", -.6, 2.5, box(*q)) for q in ((6.55, 12.4, 14, 18.15), (3.9, 7.6, 10.35, 13.5), (10.35, 9.2, 14, 12.4), (.8, 16.2, 3.6, 19), (14, 15.2, 19.2, 18.8), (14, 12.3, 20.2, 15.2), (14, 7.55, 18.95, 12.3), (13.15, .8, 20.05, 7.55), (.8, 7.4, 1, 7.9))]
    f += [("roof", 2.5, 2.8, box(.8, 7.4, 13.15, 19))] + lean((.8, 7.4, 14, 19), wide, 2.8, "y", "upper", .7) + lean((13.15, .8, 20.2, 19), long, 2.5, "x", "upper", 1.05)
    return f + lean([(0, 6.6), (12.4, 6.6), (16.5, 13.2), (12.4, 19.8), (0, 19.8)], wide, None, "y", "roof", .7) + lean((12.4, 0, 21.2, 19.8), long, None, "x", "roof", 1.05) + [("roof", 2.8, 7.5, box(9.4, 12.8, 10.6, 13.5))]


def house_5883():
    """Written: 18.50 x 13.50 at the walls, floors 0.00, +0.34 and +1.02, top +6.00 round a sunken flat roof at about +4.00. The roof's faces are the
    plan's; the eaves (+3.75, the lower ones +3.25, the upper ones +5.15) are measured off section A-A."""
    m = sheet(32, 458, 30.93)
    f = [("ground", -.6, 3.15, box(*q)) for q in ((.5, 3.7, 5.2, 10.15), (4.7, 3.1, 8.6, 8.2))] + [("ground", -.6, 3.6, box(6.9, 3.1, 11.4, 12.6)), ("ground", -1.8, 3.6, box(11.3, .55, 19.1, 13.3)), ("ground", -.6, 3.15, box(8.5, .55, 11.4, 3.2))]
    f += [("upper", 3.1, 4.7, box(3.9, 3.9, 12.5, 10.1)), ("roof", 3.7, 4, box(5.7, 5.6, 13.9, 8.2))] + rim(m((206, 285), (463, 285), (463, 203), (206, 203), (206, 285)), 4, 6)
    for r, ze, zr in ((((134, 128), (134, 355), (206, 285), (206, 203)), 5.15, 5.95), (((134, 128), (357, 128), (357, 203), (206, 203)), 5.15, 5.95), (((357, 28), (637, 28), (463, 203), (357, 203)), 3.75, 5.95),
                      (((637, 28), (637, 458), (463, 285), (463, 203)), 3.75, 5.95), (((637, 458), (418, 458), (418, 285), (463, 285)), 3.75, 5.95), (((418, 355), (134, 355), (206, 285), (418, 285)), 5.15, 5.95),
                      (((103, 50), (357, 50), (357, 128), (180, 128)), 3.25, 4.4), (((103, 127), (103, 50), (180, 127)), 3.25, 4.4), (((32, 458), (32, 127), (134, 232), (134, 355)), 3.25, 4.7), (((32, 127), (134, 127), (134, 232)), 3.25, 4.7),
                      (((32, 458), (418, 458), (418, 355), (134, 355)), 3.25, 4.7)):
        f += plane(m(*r), ze, zr)
    return f


def house_55260():
    """Written: 15.56 x 10.98, 0.00 = 63.00 above the sea, upper floor +2.80, ridges +6.60 and +4.60, the porch roof from +3.50 down. The porch on
    two sides is open, and so is the parking under the lower roof."""
    high, low = lambda x: 6.6 - .37 * abs(x - 5.82), lambda x: 4.6 - .35 * abs(x - 5.82)
    f = [("ground", -.9, 2.8, box(2.1, 4.5, 9.4, 14.25)), ("ground", -.9, 2.6, box(1.5, 7.35, 2.1, 10.2)), ("roof", 2.6, 2.85, box(.85, 7.1, 2.1, 10.8)), ("ground", -.9, 2.5, box(4.15, .45, 11.2, .6))]
    f += lean((.6, .45, 4.15, 4.6), low, -.9) + lean((2.1, 4.5, 9.4, 14.25), high, 2.8, "x", "upper") + lean((1.46, 4.15, 10.2, 14.9), high, None, "x", "roof", .5) + lean((0, 0, 11.8, 5.15), low, None, "x", "roof", .5)
    f += plane([(11.8, 16.1), (11.8, 5.1), (9.4, 5.1), (9.4, 14.3)], 2.75, 3.5) + plane([(2.15, 16.1), (11.8, 16.1), (9.4, 14.3), (2.15, 14.3)], 2.75, 3.5)
    f += [("ground", -.9, -.15, box(9.4, 4.6, 11.6, 15.9)), ("ground", -.9, -.15, box(2.1, 14.25, 9.4, 15.9)), ("roof", 2.8, 7.2, box(4.95, 14.1, 6, 14.6)), ("ground", -.9, 2.8, box(4.95, 14.1, 6, 14.6))]
    return f + [("ground", -.15, 2.5, box(x - .08, y - .08, x + .08, y + .08)) for x, y in ((11.5, 4.7), (11.5, 9.7), (11.5, 12.7), (11.5, 15.8), (8.4, 15.8), (5.2, 15.8), (2.25, 15.8))]


def house_5674():
    """Written: 16.10 x 12.90 over the roofs, floors +0.68, 0.00 and -0.35, wall top +3.18, slopes 40% and 35%. Two sheds back to back: the section has the high
    one up to about +6.60 and the low one to +5.30, the elevations write +5.82 and +4.90; the section and its 40% are used, as the photo has it."""
    high, low = lambda x: 2.98 + .4 * x, lambda x: 5.3 - .4 * (x - 9.08)
    f = lean((.45, .3, 9.08, 11.4), high, -1, thick=.2) + lean((0, 0, 9.08, 11.7), high, None, thick=.2)
    for q in ((9.08, .3, 15.4, 11.4), (11.2, 11.4, 15.4, 12.6)):
        f += lean(q, low, -.8, thick=.2)
    for q in ((9.08, 0, 15.4, 11.7), (15.4, 5.7, 15.9, 11.7), (10.87, 11.7, 15.9, 12.92)):
        f += lean(q, low, None, thick=.2)
    return f + lean((9.37, 11, 10.87, 12.58), lambda x: 2.4 + .4 * (x - 9.37), None, thick=.2) + [("ground", -.8, 2, box(15.4, 8.8, 18.1, 11.6)), ("roof", 2, 2.2, box(15.4, 8.62, 18.29, 11.71)), ("roof", 2, 2.2, box(15.4, 2.58, 18.34, 5.7))]


def house_900136():
    """Written: 16.00 x 13.05, floors 0.00, +0.68 and -2.20, ridge +5.00, eaves +2.20 west and +2.80 east. The lower storey's front is open to the slope."""
    z = lambda x: 5 - (.341 * (8.2 - x) if x < 8.2 else .282 * (x - 8.2))
    return [x for q, lo in (((0, 2, 8.1, 10.7), -.4), ((8.1, 0, 16, 6.83), -2.4), ((8.1, 6.83, 13.76, 13.1), -2.4)) for x in lean(q, z, lo, thick=.2) + lean(q, z, None, thick=.2)]


def house_910093():
    """Written: 17.10 x 9.20 round a court of 4.90, 0.00 = 47.80 above the sea, eaves +2.46, ridges +3.68 and +3.48, slope 40%. The concrete part
    outside the roof has no height in the plan and is drawn up to the eaves."""
    m = sheet(43, 624, 40.65)
    a, b, c, d, e, g = (196, 357), (196, 478), (217, 330), (624, 322), (648, 343), (650, 467)
    f = [("ground", -.3, 2.4, r) for r in (box(.45, .45, 6.55, 9.65), box(6.55, 4.55, 11.45, 9.65), box(11.45, .45, 17.9, 9.65), box(.45, 9.65, 5.2, 12.4))]
    for r, zr in ((((43, 212), (53, 624), b, a), 3.68), (((53, 624), (342, 615), b), 3.68), (((342, 615), (340, 451), c, a, b), 3.68), (((340, 451), (505, 448), d, c), 3.48),
                  (((505, 448), (508, 612), g, e, d), 3.68), (((508, 612), (800, 606), g), 3.68), (((800, 606), (790, 198), e, g), 3.68), (((790, 198), (43, 212), a, c, d, e), 3.5)):
        f += plane(m(*r), 2.46, zr, .2)
    return f


def house_910080():
    """Written: 0.00 = 48.50 above the sea, ridge +5.10, slope 35%, the porches' eaves +2.05. Measured off section A-A: the main slopes are 33%. The porches and the
    parking are open under the roof; the wooden pergola is left out."""
    m = sheet(137, 876, 33.13)
    y0 = 279 / 33.13
    z = lambda y: 5.1 - .33 * abs(y - y0)
    low = lambda y: 2.05 + .3 * (y - .81)
    n = m((137, 347), (276, 347), (276, 297), (528, 297), (528, 366), (794, 366), (794, 480), (690, 597), (277, 597))
    s = m((277, 597), (690, 597), (794, 714), (538, 714), (538, 676), (466, 676), (466, 803), (351, 803), (351, 876), (137, 876))
    f = lean(n, z, None, "y", thick=.25) + lean(s, z, None, "y", thick=.25) + plane(m((137, 347), (137, 876), (277, 597)), 2.4, 5.1, .25) + plane(m((794, 714), (794, 480), (690, 597)), 3.85, 5.1, .25)
    f += lean(m((466, 676), (538, 676), (538, 714), (765, 714), (765, 744), (588, 744), (588, 849), (351, 849), (351, 803), (466, 803)), low, None, "y", thick=.25)
    b = lambda x0, x1, y0, y1: m((x0, y1), (x1, y1), (x1, y0), (x0, y0))
    f += [("ground", -.3, 2.2, b(*q)) for q in ((155, 277, 365, 858),)] + [("ground", -.3, 3.5, b(*q)) for q in ((690, 761, 400, 695), (761, 776, 497, 695))]
    for q in ((277, 332, 365, 597), (332, 442, 474, 597), (442, 671, 384, 597), (671, 690, 400, 597), (277, 452, 597, 790), (277, 303, 790, 858), (452, 550, 597, 661), (550, 690, 597, 695)):
        f += lean(b(*q), z, -.3, "y", thick=.25)
    return f


def house_910256():
    """Written: 0.00 = 67.50 above the sea, floors 0.00, +1.40 and -1.40, ridge +6.90 behind a wall, eaves +4.10 (upper wing) and +2.80, slope 35%; the
    roofs of concrete +4.10 inside a parapet of +4.90, and +3.55. The pergola is left out."""
    m = sheet(47, 667, 38.3)
    right, left = lambda x: 6.9 - .304 * (x - 5.69), lambda x: 4.1 + .492 * x
    a, c, g = (265, 527), (265, 388), (655, 305)
    f = [("ground", -1.6, 3.9, m(*q)) for q in (((80, 515), (80, 268), (120, 222), (265, 222), (265, 515)), ((143, 515), (143, 636), (407, 636), (407, 515)))]
    f += [("ground", -1, 2.6, m(*q)) for q in (((265, 515), (740, 515), (755, 490), (755, 395), (732, 375), (265, 375)), ((410, 375), (410, 305), (523, 305), (523, 375)), ((523, 375), (523, 205), (710, 205), (710, 375)))]
    f += lean(m((265, 515), (740, 515), (740, 375), (265, 375)), right, 2.6, kind="upper", thick=.3) + lean(m((80, 515), (265, 515), (265, 388), (80, 388)), left, 3.9, kind="upper", thick=.3)
    f += lean(m((47, 255), (47, 541), (265, 541), c), left, None) + lean(m((265, 541), (782, 541), (782, 173), g, (634, 284), (380, 284), (380, 330), (265, 330)), right, None)
    for r, ze, zr in ((((47, 255), (107, 194), c), 4.1, 6.9), (((107, 194), (265, 194), c), 4.1, 6.9), (((113, 541), (113, 667), a), 4.1, 6.9), (((113, 667), (430, 667), a), 4.1, 6.9), (((430, 667), (430, 541), a), 4.1, 6.9),
                      (((500, 173), (782, 173), g), 2.8, 3.8), (((500, 284), (500, 173), g, (634, 284)), 2.8, 3.8)):
        f += plane(m(*r), ze, zr, .3)
    q, r = m((265, 330), (400, 330), (400, 235), (265, 235)), m((430, 541), (654, 541), (654, 548), (612, 592), (430, 592))
    f += [("ground", -1, 3.9, q), ("roof", 3.9, 4.1, q), ("roof", 3.25, 3.55, r)] + rim(q + q[:1], 4.1, 4.9)
    return f + lean(m((265, 400), (273, 400), (273, 187), (265, 187)), lambda y: 7.1 - .4 * (y - 7), -1.6, "y", "roof", 0)


def house_950117():
    """Written: 18.29 x 11.48, 0.00 floor, ceiling +2.72, ridges +6.21 and +4.73, slope 57.7%. The plan of the enlargement of 1995, which put this roof over the whole house."""
    m = sheet(97, 822, 34.07)
    a, b, c = (549, 607), (463, 524), (228, 524)
    f = [("ground", -.4, 2.6, m(*q)) for q in (((115, 408), (750, 408), (750, 635), (115, 635)), ((349, 635), (750, 635), (750, 805), (349, 805)))]
    for r, zr in ((((766, 822), (766, 392), a), 6.21), (((331, 822), (766, 822), a), 6.21), (((331, 822), (331, 652), b, a), 6.21), (((766, 392), (97, 392), c, b, a), 6.21), (((97, 392), (97, 652), c), 4.75), (((97, 652), (331, 652), b, c), 4.75)):
        f += plane(m(*r), 2.55, zr, .3)
    return f


def house_930222():
    """Written: 12.70 x 13.00 over the roof, floors 0.00 and +2.70, ridges +6.80 (middle) and +5.40, all eaves +3.00, 30 degrees."""
    wing, mid = lambda x: 5.4 - .565 * abs(x - 8.45), lambda x: 6.8 - .598 * abs(x - 6.35)
    f = []
    for q, w, z in (((4.2, 0, 12.7, 5), (5.2, .2, 11.7, 5), wing), ((0, 5, 12.7, 9.2), (1, 5, 11.7, 9.2), mid), ((4.2, 9.2, 12.7, 13), (5.2, 9.2, 11.7, 12.8), wing)):
        x = q[0] + (q[2] - q[0]) / 2
        f += [("ground", -.2, 2.7, box(*w)), ("roof", 2.7, 3, box(*q))]
        for a, b in ((q[0], x), (x, q[2])):
            f += lean((a, q[1], b, q[3]), z, None, thick=.3) + lean((a, w[1], b, w[3]), z, 3, kind="upper", thick=.3)
    return f


def house_930021():
    """Written: 18.90 x 21.10 with the round terraces, floors 0.00 and +0.45, roofs +3.30, +3.70, +2.80 and +2.40, parapets +3.90, +3.60, +4.70 and +3.20. The
    round terrace is open under a ring beam of +3.60 and its spokes; the small one by the entrance is left out."""
    m = sheet(127, 762, 31.6)
    b = lambda x0, x1, y0, y1: (m((x0, y1))[0] + m((x1, y0))[0])
    f = []
    for q, top, par, sides in (((425, 647, 192, 532), 3.3, 3.9, "lrbt"), ((552, 717, 532, 653), 3.3, 3.6, "rb"), ((420, 552, 532, 762), 3.3, 3.6, "lrb"), ((212, 420, 510, 622), 2.8, 3.2, "lt"), ((350, 420, 565, 682), 2.8, 3.2, "b"), ((127, 420, 622, 712), 2.4, 2.7, "lb"), ((127, 212, 570, 622), 2.4, 2.7, "lt")):
        q = b(*q)
        f += [("ground", -.6, top - .2, box(*q)), ("roof", top - .2, top, box(*q))] + rail(q, sides, top, par)
    t = m((350, 565), (463, 565), (463, 436), (405, 436), (366, 452), (350, 492))
    f += [("upper", 2.8, 3.5, t), ("roof", 3.5, 3.7, t)] + rim(t + t[:1], 3.7, 4.7)
    c = m((418, 515))[0]
    o, i = arc(*c, 8.45, 90, 180, 10), arc(*c, 7.75, 90, 180, 10)
    f += [("roof", 3, 3.6, [o[k], o[k + 1], i[k + 1], i[k]]) for k in range(len(o) - 1)]
    for t in (120, 150):
        u, v = math.cos(math.radians(t)), math.sin(math.radians(t))
        f.append(("roof", 3.2, 3.6, [(c[0] + r * u - w * v, c[1] + r * v + w * u) for r, w in ((2.2, -.15), (7.8, -.15), (7.8, .15), (2.2, .15))]))
    return f


def house_5882():
    """Written: 0.00 = 61.00 above the sea, high edges +6.20 (west shed) and +5.27 (east shed), low eaves +2.40 and +2.33. Two sheds with a passage between them, which is
    roofed low in its middle; the patio in the west one is open."""
    west, east = lambda x: 2.4 + .384 * x, lambda x: 5.27 - .465 * (x - 11.75)
    f = []
    for q in ((0, 0, 9.9, 4.3), (4.55, 4.3, 9.9, 6.55), (0, 6.55, 9.9, 10), (2.95, 10, 9.9, 11.1), (5.2, 11.1, 9.9, 12.4)):
        f += lean(q, west, None)
    for q in ((.3, .3, 9.5, 4.3), (4.55, 4.3, 9.5, 6.55), (.3, 6.55, 9.5, 9.7), (3.25, 9.7, 9.5, 10.8), (5.5, 10.8, 9.5, 12.1)):
        f += lean(q, west, -.8)
    f += lean((11.75, 1.45, 18.1, 14.4), east, None) + lean((11.95, 1.75, 17.7, 14.1), east, -.8)
    return f + [("roof", 2.35, 2.6, box(9.9, 3, 11.75, 9)), ("ground", -.8, 2.2, box(16, 1.6, 19.7, 4.7)), ("roof", 2.2, 2.4, box(16, 1.6, 19.7, 4.7))]


def house_55750():
    """Written: 17.05 x 15.90 over the roof, 0.00 = 61.50 above the sea, floors -0.30, 0.00 and +1.00, ridge +8.50, slopes 63%, wall tops +2.70 and +3.70. The
    parking under the hip is open."""
    main, front = lambda x: 8.5 - .63 * abs(x - 9.36), lambda x: 6.71 - .63 * abs(x - 12.2)
    f = []
    for a, b in ((0, 9.36), (9.36, 17.05)):
        f += lean((a, 1.2, b, 11.55), main, None, thick=.35) + lean((max(a, .6), 1.8, min(b, 16.5), 11), main, -.5, thick=.35)
    for a, b in ((5.45, 12.2), (12.2, 17.05)):
        f += lean((a, 0, b, 1.2), front, None, thick=.35) + lean((max(a, 6), .6, min(b, 15), 1.8), front, -.5, thick=.35)
    hip = (3.17, 11.55)
    for r in (((0, 15.9), (0, 11.55), hip), ((6.4, 11.55), (6.4, 15.9), hip), ((6.4, 15.9), (0, 15.9), hip)):
        f += plane(list(r), 2.6, 4.6, .3)
    return f + [("ground", -.3, 2.5, box(x, y, x + .3, y + .3)) for x, y in ((.5, 15.1), (5.6, 15.1))]


def house_5695():
    """Written: the plan of plot 15 turned over, 0.00 = 59.50 above the sea."""
    return [(k, lo, hi, [(-x, y) for x, y in r]) for k, lo, hi, r in house_55750()]


def house_5642():
    """Written: top of the parapet +5.75 = 69.85 above the sea, roofs +5.45, +3.80 (floor +1.10) and, over the round kitchen, +2.73. The round terrace is open; its free wall
    is drawn as a frame of +3.05."""
    f, high, low = [], box(6.9, 6.5, 13, 15.65), [(1.75, 0), (7.9, 0), (7.9, 6.55), (5, 6.55), (5, 8.75), (1.75, 8.75)]
    for r, top, par in ((high, 5.45, 5.75), (low, 3.8, 4.1)):
        f += [("ground", -.5, top - .25, r), ("roof", top - .25, top, r)] + rim(r + r[:1], top, par)
    k = [(8, 6.5)] + arc(8, 6.5, 4, -90, 0)
    f += [("ground", -.5, 2.45, k), ("roof", 2.45, 2.73, k)]
    o, i = arc(6.2, 8.9, 6.2, 90, 180), arc(6.2, 8.9, 6, 90, 180)
    return f + [("ground", -.5, 2.6, box(5, 6.55, 6.9, 12)), ("roof", 2.6, 2.8, box(5, 6.55, 6.9, 12))] + [("roof", 2.6, 3.05, [o[j], o[j + 1], i[j + 1], i[j]]) for j in range(len(o) - 1)]


def px(x0, y0, k):
    """Rectangles read off the drawing, in its pixels (left, top, right, bottom), and single points as rings"""
    def f(*a):
        if isinstance(a[0], tuple):
            return [((x - x0) / k, (y0 - y) / k) for x, y in a]
        return ((a[0] - x0) / k, (y0 - a[3]) / k, (a[2] - x0) / k, (y0 - a[1]) / k)
    return f


def hips(q, eave, slope, sides="lrbt", step=.4):
    """A hipped roof over a rectangle, in steps; roofs of one eave and one slope over rectangles that overlap make the whole roof"""
    x0, y0, x1, y1 = q
    f, k = [("roof", eave - .15, eave, box(*q))], 0
    while True:
        d = (k + .5) * step / slope
        r = (x0 + d * ("l" in sides), y0 + d * ("b" in sides), x1 - d * ("r" in sides), y1 - d * ("t" in sides))
        if r[2] - r[0] < .05 or r[3] - r[1] < .05:
            return f
        f.append(("roof", eave + k * step, eave + (k + 1) * step, box(*r)))
        k += 1


def fill(ring, z, lo, axis="x", step=.5):
    """A part under one roof slope: the wall under it from lo, and the roof itself"""
    return lean(ring, z, lo, axis, "ground", .25, step) + lean(ring, z, None, axis, "roof", .25, step)


def walls(lo, hi, *rects):
    return [("ground", lo, hi, box(*q)) for q in rects]


def frame(q, lo, hi, n=0, axis="x", w=.2):
    """An open pergola of concrete: its edge beams and n beams across"""
    x0, y0, x1, y1 = q
    f = rail(q, "lrbt", lo, hi, w)
    for i in range(1, n + 1):
        t = i / (n + 1)
        a, b = x0 + (x1 - x0) * t, y0 + (y1 - y0) * t
        f.append(("roof", lo, hi, box(a, y0, a + w, y1) if axis == "x" else box(x0, b, x1, b + w)))
    return f


def house_980219():
    m, k = px(207, 730, 38.75), 38.75
    r, l, t = lambda x: 7.6 - .4 * (x - 311 / k), lambda x: 7.6 - .4 * (311 / k - x), lambda y: 6.4 + .4 * (545 / k - y)
    f = walls(-.4, 3.2, m(222, 490, 655, 716), m(345, 200, 667, 490)) + walls(3.2, 5.75, m(222, 505, 418, 622), m(360, 360, 655, 575), m(418, 200, 655, 360), m(415, 575, 560, 716))
    f += fill(m((404, 185), (518, 300), (518, 350), (404, 350)), l, 5.75) + fill(m(345, 350, 518, 585), l, 5.75)
    f += fill(m((632, 185), (682, 185), (682, 585), (518, 585), (518, 300)), r, 5.75) + fill(m((404, 185), (632, 185), (518, 300)), t, 5.75, "y")
    f += hips(m(207, 492, 520, 636), 5.9, .4, "lbt") + hips(m(399, 550, 573, 730), 5.9, .4, "lrb")
    f += fill(m(300, 636, 400, 730), lambda y: 2.6 + .4 * y, 2.3, "y")
    f += frame(m(207, 131, 404, 320), 2.9, 3.2, 3) + frame(m(207, 350, 285, 490), 2.9, 3.2, 3, "y")
    return f + rail(m(290, 323, 345, 490), "l", 3.2, 4.2) + rail(m(572, 590, 668, 728), "rb", 3.2, 4.2)


def house_980121():
    m, k = px(200, 968, 40.6), 40.6
    f = walls(-.3, 3.4, m(222, 680, 645, 940), m(435, 612, 585, 700)) + walls(-.3, 5.3, m(245, 380, 440, 655), m(245, 437, 645, 545), m(245, 545, 585, 612))
    f += hips(m(202, 700, 667, 965), 3.52, .4, "lrb")
    f += fill(m(202, 655, 435, 700), lambda x: 3.52 + .4 * (x - 2 / k), 3.4) + fill(m(435, 612, 607, 700), lambda x: 3.52 + .4 * (467 / k - x), 3.4)
    f += hips(m(233, 355, 456, 612), 5.42, .4, "lrt") + hips(m(233, 416, 607, 612), 5.42, .4, "lrt") + hips(m(300, 416, 673, 566), 5.42, .4, "rtb")
    return f + fill(m(233, 612, 420, 655), lambda x: 5.42 + .4 * (x - 33 / k), 3.4)


def house_990087():
    m, k = px(148, 988, 36.9), 36.9
    s, n, w = lambda y: 5.84 - .4 * (195 / k - y), lambda y: 5.84 - .27 * (y - 195 / k), lambda y: 4.04 - .25 * (y - 345 / k)
    f = walls(-.3, 3.6, m(168, 780, 731, 938), m(305, 938, 455, 972), m(570, 938, 731, 967)) + walls(-.3, 4.7, m(229, 695, 712, 790)) + walls(-.3, 3, m(163, 530, 409, 713), m(562, 523, 756, 697))
    for q in ((155, 793, 747, 948), (291, 948, 468, 986), (557, 948, 747, 981)):
        f += fill(m(*q), s, 3.5, "y")
    for q in ((215, 683, 723, 793), (153, 767, 215, 793), (723, 767, 742, 793)):
        f += fill(m(*q), n, 4.6, "y")
    f += fill(m(148, 515, 424, 728), w, 2.8, "y") + fill(m(547, 508, 771, 711), w, 2.8, "y")
    return f + walls(-.3, 5.9, m(353, 658, 438, 740)) + hips(m(338, 643, 452, 755), 5.9, .4, step=.2)


def house_990099():
    m, k = px(189, 1027, 29.25), 29.25
    l, r = lambda x: 2.95 + .5 * (x - 6 / k), lambda x: 2.95 + .5 * (501 / k - x)
    t, b = lambda y: 2.95 + .5 * (389 / k - y), lambda y: 2.95 + .5 * (y - 12 / k)
    f = walls(-.3, 2.8, m(213, 656, 672, 826), m(213, 826, 343, 997), m(454, 826, 672, 997))
    f += fill(m((195, 638), (343, 786), (343, 867), (195, 1015)), l, 2.8) + fill(m((343, 786), (383, 826), (343, 826)), l, 2.8)
    f += fill(m((195, 638), (590, 638), (590, 826), (383, 826)), t, 2.8, "y") + fill(m((590, 638), (690, 638), (590, 738)), t, 2.8, "y")
    f += fill(m((195, 1015), (343, 867), (343, 1015)), b, 2.8, "y") + fill(m(454, 826, 590, 1015), b, 2.8, "y") + fill(m((590, 1015), (590, 915), (690, 1015)), b, 2.8, "y")
    f += fill(m((690, 638), (690, 1015), (590, 915), (590, 738)), r, 2.8)
    return f + walls(2.8, 6.37, m(587, 730, 593, 916)) + walls(-.3, 6.37, m(340, 826, 346, 1003), m(340, 823, 457, 829), m(451, 826, 457, 1003))


def house_980112():
    m, k = px(176, 1017, 44.5), 44.5
    a, b = lambda x: 4.5 - .364 * abs(x - 330 / k), lambda x: 5 - .385 * abs(x - 291 / k)
    f = walls(-.3, 2.5, m(375, 347, 728, 790), m(286, 488, 375, 628), m(331, 628, 375, 790), m(199, 790, 734, 1014))
    for q in ((262, 347, 506, 652), (309, 652, 506, 790), (506, 347, 752, 790)):
        f += fill(m(*q), a, 2.4)
    return f + fill(m(176, 790, 467, 1014), b, 2.4) + fill(m(467, 790, 757, 1014), b, 2.4)


def house_990192():
    m, f = px(65, 1094, 47.5), []
    for q in ((80, 343, 612, 570), (205, 343, 612, 607), (205, 343, 518, 1094), (143, 660, 581, 1094), (65, 815, 638, 1094), (143, 696, 638, 1094)):
        f += hips(m(*q), 3, .4)
    f += walls(-.4, 2.85, m(105, 365, 588, 547), m(457, 365, 588, 585), m(228, 547, 457, 690), m(166, 684, 495, 1070), m(88, 838, 612, 1070), m(495, 719, 612, 1070))
    return f + walls(2.85, 5.2, m(443, 572, 468, 600))


def house_990116():
    m = px(71, 673, 38.85)
    z = lambda y: 6.7 - .629 * abs(y - 6.2)
    return walls(-.3, 2.8, m(88, 213, 661, 589), m(272, 589, 661, 658)) + fill(m(71, 197, 677, 432), z, 2.6, "y") + fill(m(71, 432, 677, 673), z, 2.6, "y")


def house_990179():
    m, k = px(92, 1315, 34.2), 34.2
    l, r = lambda x: 8 - .59 * (300 / k - x), lambda x: 8 - .6 * (x - 300 / k)
    e, g, h = lambda x: 6.8 - .57 * (x - 436 / k), lambda y: 6.8 - .57 * abs(y - 230 / k), lambda y: 6.15 - .57 * abs(y - 108 / k)
    f = walls(-.3, 2.9, m(118, 1145, 288, 1293), m(205, 935, 288, 1145), m(288, 903, 450, 1243)) + walls(-1.3, 4.4, m(510, 900, 655, 1293))
    f += fill(m(288, 903, 392, 1243), l, 2.9) + fill(m((288, 1085), (288, 1243), (262, 1293), (185, 1293), (185, 1145), (240, 1055)), l, 2.6) + fill(m(110, 1145, 185, 1293), l, 2.6)
    f += fill(m(392, 903, 450, 1243), r, 2.9) + walls(-.3, 5.55, m(450, 900, 510, 1243)) + [("roof", 5.55, 5.7, box(*m(450, 900, 510, 1243)))]
    f += fill(m(528, 900, 655, 1293), e, 4.4) + walls(4.4, 6.6, m(510, 900, 528, 1293))
    for q in ((528, 980, 655, 1085), (528, 1085, 655, 1148)):
        f += fill(m(*q), g, 4.4, "y")
    for q in ((567, 1150, 655, 1207), (567, 1207, 655, 1270)):
        f += fill(m(*q), h, 4.4, "y")
    f += walls(2.9, 6, m(205, 935, 288, 1085)) + rail(m(205, 935, 288, 1085), "lt", 6, 6.45) + walls(-.3, 3.6, m(275, 1243, 445, 1300))
    return f + frame(m(110, 930, 205, 1145), 2.9, 3.2, 6, "y")


def house_980442():
    m = px(228, 900, 37.3)
    f = hips(m(228, 250, 625, 900), 3.17, .5) + hips(m(244, 570, 729, 890), 3.17, .5)
    f += walls(-.3, 3.05, m(247, 270, 606, 742), m(325, 590, 710, 870))
    return f + frame(m(625, 290, 697, 568), 2.75, 3.05, 2, "y")


def house_990061():
    m, k = px(152, 978, 31.7), 31.7
    n, s = lambda y: 7.25 - .56 * (y - 185 / k), lambda y: 7.25 - .53 * (185 / k - y)
    f = walls(-.6, 2.5, m(262, 555, 578, 735), m(210, 690, 475, 825)) + walls(-.3, 4, m(152, 825, 470, 950), m(470, 797, 535, 950))
    f += fill(m(262, 540, 580, 735), n, 2.3, "y") + fill(m(262, 735, 475, 793), n, 2.3, "y") + fill(m(210, 690, 262, 793), n, 2.3, "y")
    f += fill(m(210, 793, 470, 968), s, 4, "y") + fill(m(152, 825, 210, 968), s, 4, "y") + fill(m((470, 797), (530, 797), (615, 890), (525, 975), (470, 975)), s, 4, "y")
    f += lean(m(578, 440, 587, 720), lambda y: n(y) + .2, -.6, "y", "ground", 0, .5)
    f += walls(-.3, 2.8, m(475, 735, 550, 797), m(128, 740, 210, 840)) + rail(m(128, 740, 210, 840), "lbt", 2.8, 3.5) + rail(m(475, 735, 550, 797), "r", 2.8, 3.2)
    return f + frame(m(165, 545, 262, 700), 2.3, 2.63)


def house_980469():
    m, f = px(85, 1059, 35.9), []
    for q in ((150, 427, 388, 900), (150, 457, 523, 1059), (150, 457, 539, 728), (85, 716, 523, 1005), (260, 546, 560, 728)):
        f += hips(m(*q), 2.7, .5)
    return f + walls(-.3, 2.6, m(171, 448, 367, 1038), m(171, 478, 518, 707), m(171, 478, 502, 1038), m(106, 737, 502, 984), m(281, 567, 539, 707))


def house_990267():
    m, k = px(128, 1226, 44.6), 44.6
    ring = lambda r: [(390 / k + r / k * math.cos(math.radians(a)), 151 / k + r / k * math.sin(math.radians(a))) for a in range(0, 360, 45)]
    z = lambda x: 6.13 - .4 * abs(x - 235 / k)
    f = hips(m(340, 447, 538, 849), 3.05, .4) + hips(m(128, 575, 341, 840), 3.05, .4)
    f += hips(m(187, 632, 480, 860), 5.75, .4) + hips(m(245, 632, 480, 910), 5.75, .4, "lrt") + hips(m(360, 721, 508, 871), 5.75, .4)
    f += hips(m(165, 950, 562, 1225), 4.37, .4, "lrb") + fill(m(245, 912, 363, 950), z, 4.2) + fill(m(363, 912, 562, 950), z, 4.2)
    f += walls(-.3, 2.95, m(150, 597, 460, 830), m(360, 470, 516, 830), m(267, 830, 516, 912)) + walls(2.95, 5.6, m(208, 655, 460, 838), m(267, 838, 460, 912), m(382, 744, 486, 850))
    f += walls(-1.6, 4.25, m(187, 972, 540, 1202), m(267, 912, 540, 972)) + [("ground", -1.6, 6.4, ring(83))]
    return f + [("roof", 6.34 + .2 * i, 6.54 + .2 * i, ring(max(8, 105 - 22 * i + 11 * (i > 0)))) for i in range(5)]


def house_980338():
    m = px(176, 1098, 38.8)
    f = walls(-.3, 2.8, m(245, 548, 600, 757), m(378, 757, 600, 1052), m(252, 510, 378, 600), m(515, 463, 647, 548)) + walls(-.3, 3.8, m(177, 757, 380, 970)) + walls(-.3, 3, m(179, 501, 252, 597))
    f += [("roof", 2.8, 3, box(*m(*q))) for q in ((245, 548, 600, 757), (378, 757, 600, 1052), (252, 510, 378, 600), (515, 463, 647, 548), (600, 548, 642, 903))]
    f += [("roof", 3.8, 4, box(*m(177, 757, 380, 970))), ("roof", 3, 3.2, box(*m(179, 501, 252, 597)))]
    f += rail(m(177, 757, 380, 970), "lrbt", 4, 4.7) + rail(m(179, 501, 252, 597), "lrbt", 3.2, 4) + rail(m(357, 548, 600, 1052), "rbt", 3, 4.2) + rail(m(378, 970, 600, 1052), "l", 3, 4.2)
    f += rail(m(515, 463, 647, 548), "lrt", 3, 3.4) + rail(m(600, 548, 642, 903), "rb", 3, 3.4) + rail(m(252, 510, 378, 600), "tr", 3, 3.4) + rail(m(245, 597, 378, 757), "l", 3, 3.4)
    f += rail(m(380, 757, 456, 912), "rt", 3, 4.5)
    return f + rail(m(185, 970, 634, 1098), "lb", 2.6, 3) + rail(m(600, 903, 634, 1098), "r", 2.6, 3) + rail(m(187, 597, 245, 757), "l", 2.6, 3) + walls(2.6, 3.4, m(369, 1052, 461, 1104))


def house_990211():
    m, k = px(155, 929, 31.25), 31.25
    f = hips(m(210, 392, 558, 904), 3, .75) + hips(m(157, 637, 385, 834), 3, .8, "ltb")
    f += fill(m(287, 740, 490, 855), lambda x: 6.6 - .75 * abs(x - 231 / k), 3)
    return f + walls(-.3, 2.9, m(231, 408, 540, 885), m(175, 655, 231, 816), m(345, 885, 440, 925))


def house_980452():
    m = px(148, 1168, 35.3)
    q = ((285, 598, 584, 820), (167, 782, 447, 1151), (447, 920, 584, 1151))
    f = walls(-.6, 3.5, *(m(*r) for r in q)) + [("roof", 3.5, 3.68, box(*m(*r))) for r in q]
    f += rail(m(*q[0]), "lrbt", 3.68, 4.65) + rail(m(*q[1]), "lb", 3.68, 4.65) + rail(m(167, 782, 285, 1151), "t", 3.68, 4.65) + rail(m(*q[2]), "rbt", 3.68, 4.65)
    f += frame(m(165, 598, 285, 782), 3.4, 3.68, 4, "y") + frame(m(447, 820, 584, 920), 3.4, 3.68, 2) + walls(-.3, 5.4, m(441, 820, 448, 928))
    return f + rail(m(148, 580, 601, 1168), "lrbt", 3.55, 3.93, .52)


def house_990349():
    m, k = px(130, 779, 40.5), 40.5
    y, x = lambda y: 4.2 - .4 * abs(y - 405 / k), lambda x: 4.5 - .4 * abs(x - 363 / k)
    f = hips(m(315, 232, 662, 512), 4.5, .4) + hips(m(434, 232, 666, 646), 4.5, .4)
    f += walls(-.3, 2.7, m(152, 255, 336, 495), m(343, 255, 645, 500), m(343, 495, 648, 758)) + walls(2.7, 4.4, m(336, 252, 642, 495), m(455, 495, 645, 626))
    f += fill(m(133, 235, 318, 374), y, 2.6, "y") + fill(m(133, 374, 318, 516), y, 2.6, "y") + lean(m(133, 516, 184, 668), y, None, "y", "roof", .25, .5)
    return f + fill(m(322, 512, 434, 778), x, 2.6) + fill(m(434, 646, 493, 778), x, 2.6) + fill(m(493, 646, 667, 778), x, 2.6)


def house_990009():
    m, k = px(202, 550, 34), 34
    f = fill(m((553, 103), (798, 103), (583, 320), (468, 208)), lambda y: 4.2 + .5 * (447 / k - y), -.6, "y")
    f += fill(m((798, 103), (798, 424), (654, 424), (654, 400), (583, 320)), lambda x: 4.2 + .5 * (596 / k - x), -.6)
    f += fill(m((278, 549), (622, 549), (622, 450), (605, 450), (478, 345)), lambda y: 5.44 + .5 * y, -.6, "y")
    f += fill(m((278, 549), (278, 380), (310, 262), (405, 262), (478, 345)), lambda x: 5.44 + .5 * (x - 76 / k), -.6)
    f += [("ground", -.6, 5.8, m((395, 240), (445, 195), (620, 370), (575, 420))), ("roof", 5.8, 6, m((395, 240), (445, 195), (620, 370), (575, 420)))]
    f += walls(-.6, 2.74, m(233, 262, 310, 405)) + [("roof", 2.55, 2.95, box(*m(*q))) for q in ((202, 95, 233, 438), (202, 95, 427, 126), (202, 408, 278, 438))]
    return f + frame(m(233, 126, 440, 262), 2.9, 3.2, 3)


def house_980067():
    m, k = px(100, 929, 35.1), 35.1
    s, n, w = lambda y: 7.53 - (289 / k - y), lambda y: 7.53 - (y - 289 / k), lambda x: 7.08 - abs(x - 381 / k)
    f = walls(-.3, 2.8, m(121, 500, 644, 780), m(415, 780, 608, 908))
    f += fill(m(100, 640, 665, 801), s, 2.6, "y") + fill(m(165, 479, 605, 640), lambda y: 7.53 - .404 * (y - 289 / k), 2.8, "y")
    f += fill(m(100, 479, 165, 640), n, 2.6, "y") + fill(m(605, 479, 665, 640), n, 2.6, "y")
    return f + fill(m(334, 685, 481, 929), w, 2.6) + fill(m(481, 685, 629, 929), w, 2.6)


def house_990117():
    m, k = px(160, 787, 35), 35
    f = walls(-.3, 2.8, m(185, 365, 760, 505)) + [("ground", -.3, 2.8, m((185, 505), (565, 505), (620, 668), (530, 760), (300, 768), (200, 672))), ("ground", -.3, 2.8, m((585, 505), (760, 505), (765, 592), (690, 592)))]
    f += fill(m((160, 335), (775, 335), (590, 515), (338, 515)), lambda y: 2.82 + .53 * (452 / k - y), 2.7, "y")
    f += fill(m((166, 340), (338, 515), (185, 685), (170, 675)), lambda x: 2.82 + .53 * (x - 6 / k), 2.7) + fill(m((775, 330), (785, 608), (686, 614), (590, 515)), lambda x: 2.82 + .53 * (622 / k - x), 2.7)
    f += plane(m((293, 787), (536, 779), (405, 513)), 2.82, 6.03) + plane(m((185, 685), (293, 787), (405, 513), (338, 515)), 2.82, 6.03) + plane(m((536, 779), (638, 670), (568, 507), (405, 513)), 2.82, 6.03)
    return f + walls(2.8, 6.23, m(338, 507, 568, 515))


def house_980481():
    m = px(133, 774, 45.2)
    return hips(m(133, 88, 723, 638), 2.9, .35) + hips(m(427, 88, 723, 774), 2.9, .35) + walls(-.3, 2.8, m(156, 111, 700, 615), m(450, 600, 700, 763))


def house_990060():
    m, f = px(204, 803, 29.7), []
    for q in ((211, 329, 428, 513), (243, 396, 511, 637), (204, 547, 492, 725), (243, 396, 492, 725), (268, 329, 428, 781), (268, 396, 492, 781), (352, 396, 492, 803)):
        f += hips(m(*q), 2.4, .6)
    return f + walls(-.3, 2.3, m(229, 347, 410, 495), m(261, 414, 493, 619), m(222, 565, 474, 707), m(286, 414, 474, 763), m(370, 414, 474, 785))


def house_970087():
    m, f = px(157, 862, 34.2), []
    for q in ((160, 273, 432, 860), (160, 380, 570, 860), (420, 593, 611, 779)):
        f += hips(m(*q), 2.15, .44)
    return f + walls(-.3, 2.1, m(181, 294, 412, 600), m(267, 401, 549, 660), m(284, 600, 549, 840), m(500, 625, 588, 748))


def house_990130():
    m, k = px(164, 865, 37.8), 37.8
    n, s = lambda y: 6.3 - .4 * (y - 335 / k), lambda y: 6.3 - .26 * (335 / k - y)
    f = []
    for q in ((170, 340, 330, 530), (330, 246, 455, 530), (455, 286, 560, 434), (455, 434, 467, 530)):
        f += fill(m(*q), n, -.3, "y")
    for q in ((164, 530, 467, 770), (467, 564, 612, 770), (164, 770, 322, 860), (373, 770, 543, 865), (543, 770, 612, 811)):
        f += fill(m(*q), s, -.3, "y")
    return f


def house_980413():
    m, k = px(45, 645, 31.5), 31.5
    a, b = lambda x: 6.5 - .4 * abs(x - 200 / k), lambda x: 7.5 - .4 * abs(x - 278 / k)
    f = walls(-.3, 2.7, m(190, 135, 505, 362)) + walls(-.3, 4.5, m(140, 362, 425, 628)) + walls(-.3, 2.7, m(430, 430, 500, 520), m(430, 520, 513, 600))
    f += fill(m(182, 127, 245, 362), a, 2.6) + fill(m(245, 127, 530, 362), a, 2.6)
    f += fill(m(119, 410, 323, 640), b, 4.4) + fill(m(140, 362, 323, 410), b, 4.4) + fill(m(323, 400, 430, 628), b, 4.4)
    return f + frame(m(45, 127, 182, 362), 2.6, 2.9, 3, "y") + frame(m(530, 127, 575, 362), 1.9, 2.2, 3, "y")


def house_990098():
    m, k = px(152, 652, 30.2), 30.2
    a, b = lambda y: 7.4 - 1.06 * abs(y - 387 / k), lambda x: 6.4 - .75 * abs(x - 234 / k)
    f = walls(-.3, 2.8, m(167, 155, 512, 370), m(290, 370, 485, 632))
    f += fill(m(153, 133, 528, 265), a, 2.7, "y") + fill(m(153, 265, 528, 395), a, 2.7, "y")
    return f + fill(m(242, 285, 386, 651), b, 2.7) + fill(m(386, 285, 533, 651), b, 2.7)


def house_990333():
    m = px(147, 826, 37)
    low = (m(152, 562, 550, 820), m(550, 670, 596, 820), m(252, 400, 446, 566))
    a, b = m((157, 312), (255, 207), (309, 266), (309, 430), (252, 400)), m((309, 266), (334, 234), (388, 234), (418, 266), (470, 207), (579, 310), (460, 430), (309, 430))
    f = walls(-.3, 2.7, *low) + [("roof", 2.7, 2.9, box(*q)) for q in low] + [("ground", -.3, 2.7, a), ("roof", 2.7, 2.9, a), ("ground", -.3, 3.2, b), ("roof", 3.2, 3.4, b)]
    f += rim(m((152, 824), (596, 818), (594, 670), (550, 670), (550, 566), (446, 566), (446, 430), (460, 430), (579, 310), (470, 207), (418, 266), (388, 234), (334, 234), (309, 266), (255, 207), (157, 312), (252, 400), (252, 562), (147, 562), (152, 824)), 2.9, 4)
    return f + walls(3.4, 4, m(543, 340, 550, 566))


def house_980432():
    return walls(-.4, 3.2, (.6, .6, 12.4, 17.5)) + hips((0, 0, 13, 18.1), 3.32, .4)


def house_970288():
    m, k = px(114, 767, 30.2), 30.2
    a, b = lambda y: 8.05 - abs(y - 356 / k), lambda x: 8.2 - abs(x - 169 / k)
    f = walls(-.3, 3.2, m(135, 290, 490, 534), m(135, 534, 330, 750)) + fill(m(114, 270, 508, 411), a, 3, "y") + fill(m(114, 411, 508, 554), a, 3, "y")
    return f + fill(m(117, 411, 283, 767), b, 2.6) + fill(m(283, 411, 346, 767), b, 2.6) + walls(-.3, 9.95, m(127, 605, 160, 640))


def edge(ring, lo, hi, w=.2, kind="roof"):
    """A low wall along the whole edge of a flat roof of any shape, inside it"""
    if area(ring) < 0:
        ring = ring[::-1]
    f = []
    for a, b in zip(ring, ring[1:] + ring[:1]):
        n = math.dist(a, b)
        u, v = -(b[1] - a[1]) / n * w, (b[0] - a[0]) / n * w
        f.append((kind, lo, hi, [a, b, (b[0] + u, b[1] + v), (a[0] + u, a[1] + v)]))
    return f


def line(points, lo, w=.3):
    """A free wall along a line whose top changes: points (x, y, top)"""
    f = []
    for a, b in zip(points, points[1:]):
        n = math.dist(a[:2], b[:2])
        u, v = -(b[1] - a[1]) / n * w / 2, (b[0] - a[0]) / n * w / 2
        f.append(("ground", lo, (a[2] + b[2]) / 2, [(a[0] + u, a[1] + v), (b[0] + u, b[1] + v), (b[0] - u, b[1] - v), (a[0] - u, a[1] - v)]))
    return f


def house_930053():
    a, b = box(0, 4.4, 8.6, 13), box(4.4, 0, 13, 8.6)
    low = [(0, 4.4), (4.4, 4.4), (4.4, 8.6), (8.6, 8.6), (8.6, 13), (0, 13)]
    f = [("ground", -1.4, 1.2, a), ("upper", 1.2, 4.12, a), ("roof", 4.12, 4.32, low), ("ground", -.6, 2.6, b), ("upper", 2.6, 5.16, b), ("roof", 5.16, 5.36, b)]
    f += [("ground", -.6, 2.6, box(2.8, 2.4, 4.4, 4.4)), ("roof", 2.6, 2.8, box(2.6, 2.4, 4.4, 4.4))]
    return f + rail((0, 4.4, 8.6, 13), "lt", 4.32, 4.7) + rail((0, 4.4, 4.4, 13), "b", 4.32, 4.7) + rail((0, 8.6, 8.6, 13), "r", 4.32, 4.7) + edge(b, 5.36, 5.76)


def house_5832():
    m = px(195, 375, 15.95)
    low = m((195, 170), (255, 170), (250, 143), (305, 143), (312, 125), (345, 125), (348, 180), (352, 235), (352, 335), (333, 335), (333, 312), (272, 312), (272, 298), (218, 298), (218, 250), (195, 250))
    up = m((352, 235), (418, 235), (418, 215), (472, 215), (472, 375), (352, 375))
    tower = m((292, 172), (345, 172), (370, 190), (380, 222), (380, 247), (275, 247), (275, 232), (292, 232))
    f = [("ground", -.9, 2.9, low), ("roof", 2.9, 3.1, low), ("ground", -1.74, 1.15, m((352, 235), (418, 235), (418, 375), (352, 375))), ("upper", 1.15, 4.15, up), ("roof", 4.15, 4.35, up)]
    f += [("ground", -.9, 5.05, tower), ("roof", 5.05, 5.25, tower)] + edge(low, 3.1, 3.7) + edge(up, 4.35, 4.6) + edge(tower, 5.25, 5.5)
    return f + [("ground", -1.74, 1.15, box(*m(x, y, x + 5, y + 5))) for x, y in ((467, 215), (467, 292), (467, 370))]


def house_588900():
    m, k = px(60, 650, 32.9), 32.9
    w, e = lambda x: 7.5 - .5 * (267 / k - x), lambda x: 7.5 - .5 * (x - 267 / k)
    f = walls(-.1, 3.5, m(107, 212, 330, 327), m(85, 322, 330, 497), m(107, 492, 245, 627)) + walls(-.4, 3, m(325, 324, 595, 449), m(425, 254, 595, 324), m(325, 182, 367, 327)) + walls(-.4, 2.5, m(315, 449, 547, 587), m(325, 50, 332, 212), m(325, 50, 490, 57), m(484, 184, 490, 190))
    f += [("upper", 2.8, 5.35, box(*m(325, 449, 572, 605))), ("upper", 2.8, 5.35, box(*m(325, 600, 378, 628))), ("roof", 2.5, 2.8, box(*m(318, 449, 638, 642)))] + rail(m(572, 452, 638, 605), "rtb", 2.8, 4.1)
    f += [("ground", -.4, 2.5, box(*m(x, y, x + 9, y + 9))) for x, y in ((330, 633), (430, 633), (530, 633), (629, 633), (629, 540), (629, 452))]
    f += fill(m(60, 190, 327, 512), w, 3.4) + fill(m(62, 512, 275, 650), w, 3.4) + fill(m(327, 230, 618, 440), e, 2.95)
    return f + hips(m(325, 50, 522, 232), 2.35, .5, "lrt") + hips(m(318, 442, 605, 642), 5.3, .5, "rtb")


def house_970066():
    m, k = px(101, 535, 18.79), 18.79
    s, n = lambda y: 4.8 - .4 * (107 / k - y), lambda y: 4.8 - .4 * (y - 107 / k)
    b, t = lambda y: 5.94 - .4 * (161 / k - y), lambda y: 5.94 - .4 * (y - 161 / k)
    g = px(1435, 470, 15.75)
    f = walls(-.3, 2.6, g(1443, 325, 1660, 462)) + walls(-.3, 3.9, g(1553, 285, 1742, 400))
    f += fill(m((101, 325), (235, 325), (237, 380), (300, 426), (207, 428)), n, 2.5, "y") + fill(m((101, 535), (207, 428), (310, 425), (345, 445), (372, 490), (375, 535)), s, 2.5, "y")
    f += fill(m((101, 325), (207, 428), (101, 535)), lambda x: 4.8 - .4 * (106 / k - x), 2.5)
    f += fill(m((235, 278), (473, 278), (380, 374), (235, 374)), t, 3.7, "y") + fill(m(235, 240, 473, 278), t, 2.95, "y") + fill(m((240, 240), (255, 222), (285, 203), (362, 203), (362, 240)), t, 2.2, "y")
    f += fill(m((262, 374), (380, 374), (473, 467), (362, 467), (300, 418), (264, 392)), b, 3.7, "y") + fill(m((380, 374), (473, 278), (473, 467)), lambda x: 5.94 - .4 * (x - 279 / k), 3.7)
    f += walls(-.3, 2.95, m(240, 262, 248, 278), m(462, 244, 470, 252)) + walls(-.3, 2.25, m(352, 207, 360, 215))
    top = ((280, 203, 2.9), (252, 215, 3.2), (236, 245, 3.8), (235, 325, 5.5), (236, 378, 6.5), (262, 405, 5.9), (300, 420, 5.55), (345, 445, 5), (372, 490, 4.1), (380, 550, 2.9))
    return f + line([m((x, y))[0] + (z,) for x, y, z in top], -.3)


def house_20000103():
    m = px(83, 827, 48.8)
    body = m((130, 317), (343, 317), (343, 445), (440, 445), (440, 405), (487, 405), (487, 358), (440, 330), (440, 160), (578, 160), (578, 137), (754, 137), (757, 598), (782, 622), (782, 775), (440, 780), (440, 801), (232, 801), (232, 724), (132, 724), (132, 676), (102, 648), (102, 560), (130, 525))
    f = [("ground", -1, 3.33, body)] + hips(m(83, 292, 804, 822), 3.48, .4) + hips(m(415, 113, 804, 822), 3.48, .4)
    f += frame(m(457, 822, 775, 888), 2.9, 3.1, 9) + frame(m(45, 378, 102, 722), 2.4, 2.55, 8, "y", .1)
    return f + walls(-.5, 2.9, m(457, 878, 467, 888), m(765, 878, 775, 888))


def house_20000087():
    m = px(128.8, 587.2, 30.3)
    f = walls(-.3, 2.6, m(280, 77, 508, 160), m(187, 160, 508, 322), m(150, 322, 480, 427), m(215, 427, 340, 535), m(340, 392, 512, 570), m(144, 78, 156, 89), m(150, 565, 160, 576))
    return f + hips((0, 0, 13, 17.5), 2.6, .6)


def house_20000130():
    m, w, k = px(106, 672, 33), px(143.7, 543.3, 26.6), .466
    f = walls(-.3, 3, w(157, 295, 268, 530), w(268, 270, 367, 530), w(367, 322, 400, 530), w(400, 322, 440, 475), w(425, 270, 587, 400), w(440, 400, 587, 530), w(460, 530, 512, 540))
    f += [("ground", -.3, 3, w((187, 300), (187, 265), (212, 243), (243, 243), (268, 268), (268, 300))), ("ground", -.3, 3, w((475, 275), (475, 270), (500, 245), (555, 245), (580, 270), (580, 275)))]
    f += fill(m((106, 314), (290, 493), (106, 672)), lambda x: 3.2 + k * x, 3) + fill(m((672, 314), (672, 672), (490, 493)), lambda x: 3.2 + k * (17.15 - x), 3)
    f += fill(m((106, 672), (290, 493), (490, 493), (672, 672), (472, 672), (472, 605), (436, 605), (436, 672)), lambda y: 3.2 + k * y, 3, "y")
    f += fill(m((106, 314), (388, 314), (388, 380), (450, 380), (450, 314), (672, 314), (490, 493), (290, 493)), lambda y: 3.2 + k * (10.85 - y), 3, "y")
    f += fill(m(140, 300, 281, 382), lambda x: 4.32 - k * abs(x - 3.15), 3) + fill(m(496, 300, 673, 400), lambda x: 4.63 - k * abs(x - 14.55), 3)
    return f + frame(w(471, 169, 582, 245), 2.4, 2.98, 0) + walls(-.3, 2.4, w(471, 169, 482, 181), w(571, 169, 582, 181))


def house_20000338():
    m = px(84.8, 669.2, 38.4)
    f = walls(-.3, 2.6, m(104, 205, 255, 650), m(255, 265, 313, 405), m(255, 405, 282, 650), m(313, 205, 737, 405), m(527, 405, 580, 470), m(580, 405, 737, 520), m(362, 516, 370, 524), m(362, 641, 370, 649))
    f += [("ground", -.3, 2.6, m((282, 405), (368, 405), (282, 465))), ("upper", 2.6, 5.4, box(1.25, 7, 16.25, 12))]
    return f + hips((0, 7.1, 17.5, 13), 2.6, .4, "lrt", .25) + hips((0, 0, 7.9, 7.2), 2.6, .4, "lrb") + hips((11, 3.4, 17.5, 7.2), 2.6, .4, "lrb") + hips((.75, 6.5, 16.75, 12.5), 5.4, .4)


def house_20010113():
    m, w, s = px(55, 880, 42.9), px(754.9, 805.9, 39.4), .4
    f = walls(-.6, 3.43, *(w(*q) for q in ((775, 188, 973, 382), (973, 143, 1121, 455), (1121, 182, 1234, 322), (890, 382, 1135, 485), (1060, 455, 1165, 550), (820, 480, 1065, 620), (800, 617, 1048, 765), (1048, 545, 1227, 783))))
    f += fill(m((55, 186), (265, 183), (265, 135), (476, 135), (476, 178), (600, 177), (472, 298), (200, 298)), lambda y: 3.63 + s * (16.85 - y), 3.4, "y")
    f += fill(m((55, 186), (200, 298), (200, 503), (55, 503)), lambda x: 4.07 + s * (x - .51), 3.4) + fill(m((600, 177), (600, 374), (472, 374), (472, 298)), lambda x: 4.03 + s * (12.19 - x), 3.4)
    f += fill(m(472, 374, 545, 567), lambda x: 3.63 + s * (10.4 - x), 3.4) + fill(m((81, 503), (200, 503), (200, 752), (88, 880)), lambda x: 3.63 + s * (x - 1.14), 3.4)
    f += fill(m((593, 567), (593, 875), (472, 752), (472, 567)), lambda x: 3.63 + s * (12.03 - x), 3.4) + fill(m((88, 880), (200, 752), (472, 752), (593, 875)), lambda y: 3.63 + s * (y - .58), 3.4, "y")
    f += [("upper", 3.4, 5.6, box(*m(200, 298, 472, 752))), ("upper", 6, 7.7, box(*m(293, 346, 327, 367)))] + hips(m(177, 277, 493, 773), 5.6, s)
    f += frame(m(75, 78, 265, 183), 2.7, 2.9, 7) + walls(-.3, 2.7, w(775, 64, 783, 76), w(775, 125, 783, 137))
    return f + frame(w(1234, 182, 1320, 322), 2.7, 2.9, 3) + walls(-.3, 2.7, w(1269, 181, 1277, 189), w(1312, 181, 1320, 189))


def house_20020067():
    m, w = px(232, 477, 24.1), px(918.2, 469.8, 23.6)
    f = walls(-.3, 4.1, *(w(*q) for q in ((940, 164, 1273, 245), (940, 245, 1017, 272), (1017, 240, 1162, 330), (962, 270, 1045, 320), (1162, 240, 1270, 322), (930, 317, 1225, 437), (1037, 430, 1225, 460))))
    f += hips(m(232, 154, 556, 457), 4.24, .4) + hips(m(232, 154, 604, 339), 4.24, .4) + hips(m(339, 154, 556, 477), 4.24, .4)
    f += frame(m(160, 319, 232, 443), 2.6, 2.9, 1, "y") + frame(m(556, 339, 592, 464), 2.6, 2.9, 2, "y")
    return f + walls(-.3, 2.6, *(m(x, y, x + 5, y + 5) for x, y in ((160, 319), (160, 378), (160, 438), (587, 400), (587, 459))))


def house_20040160():
    m, w = px(160, 692, 31.2), px(762.3, 865, 35.5)
    f = walls(-.3, 2.8, *(w(*q) for q in ((825, 252, 1217, 445), (850, 235, 1188, 255), (937, 440, 1217, 595), (795, 592, 1217, 780), (1008, 775, 1217, 835), (780, 617, 800, 757))))
    return f + hips(m(187, 113, 585, 692), 2.8, .425) + hips(m(160, 424, 400, 645), 2.8, .425) + walls(-.3, 2.8, w(828, 824, 840, 836))


def house_20040391():
    m, w = px(102, 678, 33.8), px(778, 713, 34.6)
    f = walls(-1, 3.3, *(w(*q) for q in ((912, 127, 1122, 440), (804, 268, 1122, 690), (1000, 357, 1155, 440), (1100, 437, 1220, 690))))
    f += hips(m(103, 323, 555, 678), 3.4, .35) + hips(m(103, 171, 462, 678), 3.4, .35) + hips(m(204, 80, 462, 500), 3.4, .35)
    f += [("upper", 3.4, 6.15, box(*m(305, 242, 332, 258)))] + frame(m(462, 104, 538, 323), 2.75, 2.95, 9, "y")
    return f + walls(-1, 3.3, w(802, 202, 812, 212), w(900, 202, 910, 212)) + walls(-1, 2.75, *(w(1216, y, 1225, y + 10) for y in (125, 235, 345)))


def house_20101080():
    m = px(234, 545, 22)
    low, living, top = m((234, 185), (392, 185), (392, 207), (420, 207), (420, 185), (492, 185), (492, 330), (425, 330), (425, 367), (234, 367)), m(234, 365, 446, 482), m((258, 226), (318, 226), (318, 242), (408, 242), (408, 365), (258, 365))
    kitchen = m(322, 481, 446, 545)
    f = [("ground", -.6, 3.05, low), ("ground", -.6, 5.6, box(*living)), ("ground", -.6, 3.05, box(*kitchen)), ("upper", 3.05, 6.2, top)]
    f += edge(low, 3.05, 3.6) + edge(box(*kitchen), 3.05, 3.6) + rail(living, "lrbt", 5.6, 6.2) + edge(top, 6.2, 7)
    f += [("roof", 6.2, 7.7, box(*m(*q))) for q in ((328, 265, 333, 312), (283, 307, 328, 312))]                        # the screen of the boiler
    f += [("roof", 3.05, 4.3, box(*m(*q))) for q in ((436, 242, 440, 328), (408, 324, 436, 328))]                        # the terrace's rail
    f += frame(m(455, 368, 511, 544), 3.25, 3.6, 6, "y", .3) + [("roof", 2.3, 2.6, box(*m(230, 491, 322, 500)))]
    return f + walls(-.6, 3.25, m(502, 368, 511, 377), m(502, 535, 511, 544))


def house_20101234():
    m, w = px(223, 855, 37.15), px(1150.5, 761.5, 33)
    f = [("ground", -1, 3, w((1167, 297), (1522, 297), (1522, 460), (1568, 460), (1568, 617), (1627, 617), (1627, 745), (1229, 745), (1229, 627), (1167, 627)))]
    top = m((223, 313), (640, 313), (640, 522), (692, 522), (692, 700), (778, 700), (778, 855), (293, 855), (293, 727), (312, 727), (312, 611), (223, 611))
    f += [("roof", 3, 3.25, top)] + edge(top, 3.25, 3.65) + rail(m(223, 611, 312, 727), "lrbt", 3, 3.65)          # the laundry's low roof is open
    f += frame(m(640, 313, 778, 522), 3.25, 3.65, 9, "y") + frame(m(692, 522, 778, 700), 3.25, 3.65, 8, "y")
    return f + rail(m(398, 561, 528, 712), "lrbt", 3.25, 5.45) + walls(-1, 3.25, m(766, 313, 778, 325))


def house_20121052():
    m = px(324, 911, 36.2)
    q = m((324, 316), (686, 316), (686, 482), (723, 482), (723, 911), (324, 911))
    f = [("ground", -.8, 3, q)] + edge(q, 3, 3.65) + [("roof", 3, 4.8, m((518, 685), (568, 727), (520, 790), (468, 748)))]
    for a in ((686, 316, 759, 482), (723, 475, 759, 653), (251, 444, 324, 515)):
        f += frame(m(*a), 2.75, 2.95)
    return f + walls(-.8, 2.75, *(m(*a) for a in ((752, 316, 759, 323), (752, 475, 759, 482), (752, 646, 759, 653), (251, 444, 258, 451), (251, 508, 258, 515))))


def house_20120708():
    m = px(239, 773, 30.25)
    low = m((239, 264), (504, 264), (504, 370), (406, 370), (406, 410), (364, 410), (364, 637), (456, 637), (456, 752), (420, 752), (420, 733), (239, 733))
    high = m((406, 370), (546, 370), (546, 616), (602, 616), (602, 756), (456, 756), (456, 637), (364, 637), (364, 410), (406, 410))
    f = [("ground", -1.2, 3.05, low), ("ground", -1.2, 3.55, high), ("roof", 2.5, 3.85, box(*m(333, 733, 420, 773)))]
    f += [("roof", 3.05, 3.85, box(*m(*q))) for q in ((239, 264, 245, 733), (245, 264, 504, 270), (498, 270, 504, 370), (239, 727, 333, 733))]
    f += [("roof", 3.05, 5.3, box(*m(*q))) for q in ((364, 410, 370, 637), (364, 404, 406, 410), (400, 370, 406, 404), (364, 631, 456, 637))]
    f += [("roof", 3.55, 5.3, box(*m(*q))) for q in ((406, 370, 506, 376), (456, 631, 506, 637))]
    f += [("roof", 3.55, 4.3, box(*m(*q))) for q in ((506, 370, 546, 376), (540, 376, 546, 616), (546, 616, 602, 622), (596, 622, 602, 756), (456, 750, 596, 756), (456, 637, 462, 750))]
    f += frame(m(504, 264, 602, 370), 3, 3.2, 3, "y", .15) + frame(m(546, 370, 637, 616), 3, 3.2, 7, "y", .15)
    return f + walls(-1.2, 3, *(m(*q) for q in ((596, 264, 602, 270), (631, 370, 637, 376), (631, 490, 637, 496), (631, 610, 637, 616))))


def house_20130681():
    q = [(0, 0), (10.5, 0), (10.5, 16.5), (3.8, 16.5), (3.8, 17.5), (0, 17.5)]
    f = [("ground", -.8, 3.4, [(0, 0), (10.5, 0), (10.5, 16.5), (3.8, 16.5), (3.8, 17.5), (0, 17.5), (0, 12.2), (1.2, 12.2), (1.2, 4.9), (0, 4.9)]), ("ground", 3.4, 4, q)]
    f += edge(q, 4, 5.1) + rail((2.2, 14.3, 5.8, 16.5), "lrbt", 4, 5.8) + [("roof", 3.2, 3.4, box(-.5, 4.9, 1.2, 12.4))]
    f += frame((10.5, -.5, 13.2, 17.5), 3.8, 4, 4, "y", .3) + frame((3.8, 16.5, 10.5, 17.5), 3.8, 4, 1) + [("roof", 3.8, 4, box(2.5, -.5, 10.5, 0))]
    return f + walls(-.8, 3.8, *((12.9, y, 13.2, y + .3) for y in (4.5, 8.3, 12.1, 15.9)))


def house_20120537():
    m, g = px(185, 607, 27.25), px(1593, 682, 31)
    up = m((185, 270), (284, 270), (284, 382), (330, 382), (330, 358), (512, 358), (512, 513), (342, 513), (342, 607), (274, 607), (274, 577), (185, 577))
    f = [("ground", -.5, 3.4, g((1593, 226), (1745, 226), (1745, 281), (1906, 281), (1906, 407), (1965, 407), (1965, 670), (1825, 670), (1825, 640), (1770, 640), (1770, 682), (1695, 682), (1695, 652), (1593, 652)))]
    f += [("upper", 3.4, 6.7, up)] + edge(up, 6.7, 7.3)
    f += [("roof", 3.4, 4.1, box(*m(*q))) for q in ((185, 200, 190, 270), (190, 200, 318, 205), (313, 205, 318, 248), (318, 248, 460, 253), (455, 253, 460, 358), (506, 513, 512, 592), (392, 587, 506, 592), (392, 567, 397, 587), (342, 567, 392, 572))]
    f += [("roof", 6.7, 8.5, box(*m(*q))) for q in ((274, 475, 280, 607), (336, 475, 342, 607), (280, 601, 336, 607))]                              # the screen over the stairs
    f += frame(m(185, 160, 512, 200), 3.4, 3.6, 12) + frame(m(318, 200, 512, 248), 3.4, 3.6, 7) + frame(m(460, 248, 512, 358), 3.4, 3.6, 4, "y") + frame(m(342, 592, 512, 632), 3.4, 3.6, 7)
    return f + walls(-.5, 3.4, m(185, 160, 196, 171), m(501, 160, 512, 171), m(484, 621, 490, 637), m(495, 621, 501, 637))


def house_20110335():
    m = px(278, 780, 51.1)
    f = [("ground", -.5, 3.4, m((278, 325), (892, 325), (892, 180), (1096, 180), (1096, 780), (278, 780)))]
    return f + hips((-.5, -.5, 16.5, 9.5), 3.63, .464) + hips((11.5, 4.5, 16.5, 12.4), 3.63, .464, "lrt")


def house_20121026():
    m, w = px(62, 604, 40.34), px(1293, 545, 28.48)
    f = [("ground", -.5, 3.6, w((1342, 204), (1546, 204), (1546, 252), (1750, 252), (1750, 374), (1790, 374), (1790, 512), (1672, 512), (1672, 483), (1609, 483), (1609, 545), (1293, 545), (1293, 360), (1342, 360)))]
    for q in ((42, 322, 530, 624), (118, 101, 441, 624), (118, 170, 734, 576), (300, 338, 785, 576)):
        f += hips(m(*q), 3.85, .4)
    f += frame(m(441, 121, 848, 170), 2.7, 3.1, 7) + frame(m(734, 170, 848, 358), 2.7, 3.1, 4, "y")
    return f + walls(-.5, 2.7, m(832, 121, 848, 137), m(832, 342, 848, 358))


def house_20150504():
    m = px(121, 464, 22.62)
    top = m((161, 186), (346, 186), (346, 379), (184, 379), (184, 270), (161, 270))
    f = [("ground", -.8, 3.72, m((161, 186), (346, 186), (346, 335), (236, 335), (236, 441), (148, 441), (148, 270), (161, 270))), ("ground", -.8, 3.59, box(*m(236, 335, 534, 464)))]
    f += [("roof", 3.4, 3.72, box(*m(121, 270, 148, 441))), ("upper", 3.72, 6.5, m((161, 186), (346, 186), (346, 369), (199, 369), (199, 300), (161, 300))), ("roof", 6.5, 6.74, top)] + edge(top, 6.74, 7.74)
    f += [("roof", 7.74, 8.24, box(*m(*q))) for q in ((184, 270, 189, 379), (189, 374, 265, 379))] + rail(m(265, 186, 346, 263), "lrt", 6.74, 8.5)
    f += [("roof", 3.72, 5.17, box(*m(*q))) for q in ((121, 270, 126, 441), (126, 436, 236, 441), (126, 270, 161, 275), (236, 459, 306, 464), (236, 441, 241, 459))]
    f += [("roof", 3.59, 4.77, box(*m(*q))) for q in ((306, 459, 534, 464), (529, 335, 534, 459), (346, 335, 529, 340))]
    return f + [("roof", 3.59, 7.24, box(*m(346, 330, 366, 350)))]


def house_20170595():
    m = px(144, 926, 40.45)
    mid = m((166, 271), (604, 271), (604, 516), (166, 516))
    f = [("ground", -.6, 3, box(*m(*q))) for q in ((144, 66, 400, 271), (400, 96, 604, 271), (166, 516, 763, 678), (593, 604, 856, 926))]
    f += [("ground", -.6, 3.86, m((222, 271), (604, 271), (604, 516), (166, 516), (166, 360), (222, 360))), ("roof", 3.4, 3.86, box(*m(166, 271, 222, 360)))]
    f += edge(mid, 3.86, 4.45) + rail(m(144, 66, 400, 271), "lrbt", 3, 4.85) + rail(m(400, 96, 604, 271), "rt", 3, 4.45) + rail(m(593, 604, 856, 926), "lrbt", 3, 4.85)
    f += rail(m(166, 516, 763, 678), "lbt", 3, 4.45) + rail(m(593, 516, 763, 604), "r", 3, 4.45)
    return f + frame(m(604, 96, 752, 527), 3, 3.4, 8, "y") + walls(-.6, 3, m(744, 96, 752, 104), m(744, 305, 752, 313), m(744, 519, 752, 527))


def house_20190260():
    m, k = px(180, 749, 35.67), 35.67
    X, Y = (577 - 180) / k, (749 - 565) / k
    main = lambda x: 7.2 - (.447 * (X - x) if x < X else .4 * (x - X))
    wing, side = lambda x: 6 - .45 * (x - 291 / k), lambda y: 5.6 - .45 * abs(y - Y)
    f = fill(m((337, 289), (471, 289), (471, 386), (577, 386), (577, 733), (560, 749), (377, 749), (337, 722)), main, -1.3)
    for q in (m((577, 386), (704, 386), (704, 566), (577, 566)), m((704, 469), (760, 469), (790, 499), (790, 566), (704, 566)), m((577, 566), (844, 566), (844, 669), (813, 699), (673, 699), (643, 669), (577, 669))):
        f += fill(q, main, -1.3)
    f += fill(m(471, 289, 606, 386), wing, -1.3) + fill(m((303, 565), (470, 565), (356, 465), (303, 465)), side, -1.3, "y") + fill(m((303, 565), (470, 565), (356, 666), (303, 666)), side, -1.3, "y")
    f += [("ground", -1, 4.42, box(*m(180, 540, 303, 672))), ("ground", -1, 4.42, box(*m(243, 489, 323, 540))), ("ground", -1.3, 2.9, box(*m(797, 555, 897, 566)))]
    f += [("roof", 2.45, 2.6, box(*m(560, 706, 816, 847))), ("roof", 2.8, 2.96, m((709, 379), (796, 379), (884, 462), (884, 555), (790, 555), (790, 499), (760, 469), (709, 469))), ("roof", 1.04, 1.19, box(*m(593, 140, 753, 379)))]
    return f + walls(-1.3, 2.45, *(m(x, 837, x + 7, 844) for x in (564, 685, 805))) + walls(-1.3, 2.8, m(872, 467, 879, 474), m(872, 543, 879, 550)) + walls(-1.7, 1.04, m(596, 143, 603, 150), m(743, 143, 750, 150))


def house_20190260_back():
    m, k = px(427, 681, 22.2), 22.2
    a, b = lambda x: 3.95 - .307 * abs(x - 83 / k), lambda x: 3.95 - .286 * abs(x - 348 / k)
    f = fill(m(427, 256, 510, 544), a, -.6) + fill(m(510, 256, 593, 544), a, -.6)
    f += fill(m((686, 470), (737, 470), (737, 448), (775, 448), (775, 681), (686, 681)), b, -.6) + fill(m(775, 448, 864, 681), b, -.6)
    flat = m((593, 474), (686, 474), (686, 681), (632, 681), (632, 544), (593, 544))
    f += [("ground", -.6, 3, flat)] + edge(flat, 3, 3.25) + fill(m(864, 417, 963, 535), lambda x: 3.5 - .12 * (x - 437 / k), -.6)
    f += [("ground", -.6, 3.8, box(*m(*q))) for q in ((610, 258, 676, 325), (786, 355, 852, 417))] + walls(-.6, 3, m(593, 275, 610, 310), m(806, 417, 832, 448))
    f += [("roof", 3.25, 3.4, box(*m(864, 535, 963, 757))), ("roof", 3.25, 3.4, box(*m(757, 681, 864, 757)))] + frame(m(351, 403, 427, 544), 2.4, 2.6, 5, "y", .12) + frame(m(438, 544, 582, 613), 2.4, 2.6, 5, "x", .12)
    return f + walls(-.6, 3.25, *(m(x, y, x + 4, y + 4) for x, y in ((757, 752), (860, 752), (957, 752), (957, 676), (957, 606)))) + walls(-.6, 2.4, m(351, 403, 355, 407), m(351, 540, 355, 544), m(438, 608, 442, 612), m(577, 608, 581, 612))


def house_20130691():
    m = px(411, 524, 22.07)
    low = m((545, 346), (655, 346), (655, 319), (707, 319), (707, 259), (858, 259), (858, 506), (766, 506), (766, 525), (712, 525), (712, 501), (641, 501), (641, 455), (606, 455), (606, 443), (545, 443))
    f = [("ground", -2.8, 0, box(*m(704, 259, 858, 435))), ("ground", -1.1, 3.25, low), ("ground", -1.1, 4.25, box(*m(425, 236, 545, 510))), ("ground", -1.1, 6.05, box(*m(411, 348, 425, 422)))]
    f += edge(low, 3.25, 4.45) + rail(m(425, 236, 545, 510), "lrbt", 4.25, 5.45) + [("roof", 4.45, 5.85, box(*m(545, 346, 738, 351))), ("ground", -1.1, 6.05, box(*m(602, 528, 608, 555))), ("roof", 5.5, 6.05, box(*m(602, 443, 608, 528)))]
    f += frame(m(346, 436, 425, 576), 3.2, 3.4, 6, "y") + frame(m(425, 510, 510, 576), 3.2, 3.4, 3) + frame(m(545, 443, 602, 502), 3, 3.35, 2) + frame(m(545, 207, 654, 346), 3.2, 3.45, 5) + [("roof", 3.05, 3.25, box(*m(642, 259, 707, 319)))]
    return f + walls(-1.1, 3.2, m(346, 436, 350, 440), m(346, 572, 350, 576), m(506, 572, 510, 576), m(545, 207, 549, 211), m(650, 207, 654, 211))


def house_20200002():
    m = px(281, 1053, 22.34)
    high = m((281, 692), (546, 688), (546, 633), (687, 632), (690, 833), (648, 833), (646, 805), (480, 808), (482, 852), (363, 855), (363, 868), (285, 870))
    low = m((334, 868), (363, 868), (363, 855), (482, 852), (480, 808), (646, 805), (648, 833), (706, 830), (709, 1031), (477, 1032), (477, 1052), (338, 1053))
    f = [("ground", -.6, 5.45, high), ("ground", -.6, 3.75, low)] + edge(high, 5.45, 6) + edge(low, 3.75, 4.7)
    f += frame(m(287, 607, 546, 690), 4.05, 4.3, 12) + walls(-.6, 4.05, m(287, 607, 291, 611), m(415, 607, 419, 611))
    f += hips(m(593, 1080, 731, 1192), 2.36, .34, "bt") + walls(-.4, 2.21, *(m(x, y, x + 4, y + 4) for x in (593, 727) for y in (1080, 1188)))
    q = m(511, 1120, 583, 1192)
    return f + [("ground", -.4, 2.21, box(*q))] + hips(q, 2.36, .51)


def house_20200002_old():
    main = lambda y: 5.01 - .4 * abs(y - 4.055)
    wing = lambda x: 4.18 - (.38 * (13.3 - x) if x < 13.3 else .4 * (x - 13.3))
    f = fill((0, 0, 16.07, 4.055), main, -.5, "y") + fill((0, 4.055, 16.07, 8.11), main, -.5, "y")
    for q in ((9.7, 10.1, 11.36, 14), (11.36, 8.11, 13.3, 14), (13.3, 8.11, 15.1, 14)):
        f += fill(q, wing, -.5)
    f += lean([(11.36, 7.3), (13.3, 6.13), (13.3, 8.11), (11.36, 8.11)], wing, None, "x", "roof", .25, .5) + lean([(13.3, 6.13), (15.1, 7.9), (15.1, 8.11), (13.3, 8.11)], wing, None, "x", "roof", .25, .5)
    f += [("ground", -.5, 3.39, box(2.9, 9.36, 5.94, 12.4)), ("ground", -.5, 3, box(3.67, 8.11, 5.3, 9.36)), ("ground", -.5, 3.4, box(16.07, 2.8, 19.65, 6.8))]
    return f + frame((15.1, 8.11, 18.5, 14), 2.6, 2.8, 8, "y", .12) + walls(-.5, 2.6, (18.3, 8.11, 18.5, 8.31), (18.3, 13.8, 18.5, 14))


def house_20130443():
    m = px(204, 622, 32.65)
    body = m((253, 251), (376, 251), (376, 290), (482, 290), (482, 235), (510, 235), (510, 517), (434, 517), (434, 622), (253, 622), (253, 522), (204, 522), (204, 441), (253, 441))
    up = m((543, 235), (730, 235), (730, 601), (510, 601), (510, 440), (583, 440), (583, 303), (543, 303))
    f = [("ground", -.5, z, box(*m(*q))) for z, q in ((2.73, (253, 251, 376, 340)), (3.36, (253, 340, 376, 622)), (3.36, (376, 517, 434, 622)), (3.53, (376, 290, 510, 517)), (3.53, (482, 235, 510, 290)), (3.36, (204, 441, 253, 522)), (3.3, (510, 235, 730, 566)))]
    f += edge(body, 2.73, 4.63) + rail(m(376, 290, 510, 517), "l", 3.53, 4.63) + [("upper", 3.3, 6.5, up)] + edge(up, 6.5, 7) + frame(m(510, 235, 583, 440), 6.2, 6.41, 8, "y", .12)
    f += rail(m(130, 441, 434, 733), "lb", 4.15, 4.63) + [("roof", 4.15, 4.63, box(*m(130, 441, 204, 448))), ("roof", 4.15, 4.63, box(*m(427, 622, 434, 733)))]
    return f + walls(-.5, 4.15, m(130, 441, 137, 460), m(130, 714, 137, 733), m(427, 720, 434, 733))


def house_20221146():
    m, k = px(296, 1244, 50.57), 50.57
    R, T = (954 - 296) / k, (1244 - 182) / k
    f = [("ground", -.9, 2.9, m((316, 304), (635, 304), (635, 370), (842, 370), (842, 704), (800, 704), (800, 795), (842, 795), (842, 846), (407, 846), (407, 693), (316, 693))), ("ground", -.9, 2.9, box(*m(625, 203, 934, 380)))]
    f += hips(m(296, 284, 903, 852), 2.9, .5, "lrt") + lean(m((605, 182), (954, 182), (600, 586), (600, 284), (605, 284)), lambda y: 2.9 + .375 * (T - y), None, "y", "roof", .25, .5) + lean(m((954, 182), (954, 404), (760, 404)), lambda x: 2.9 + .43 * (R - x), None, "x", "roof", .25, .5)
    f += [("ground", -.9, 4, m((316, 852), (882, 852), (882, 1174), (695, 1174), (695, 1224), (316, 1224)))] + hips(m(296, 852, 903, 1244), 4, .383, "lrb")
    f += lean(m(296, 846, 600, 856), lambda x: 4.2 + .383 * x, 2.5, "x", "ground", .01, .5) + lean(m(600, 846, 903, 856), lambda x: 4.2 + .383 * (12 - x), 2.5, "x", "ground", .01, .5)
    f += [("ground", -.9, 4.13, box(*m(695, 1244, 882, 1351))), ("ground", -.9, 2.75, box(*m(155, 304, 316, 552)))]
    return f + frame(m(155, 552, 296, 852), 2.65, 2.85, 8, "y", .15) + walls(-.9, 2.65, m(155, 675, 165, 695), m(155, 832, 165, 852))


def house_20221146_guest():
    m, k = px(389, 727, 50.57), 50.57
    f = fill(m((389, 314), (616, 314), (616, 499), (389, 727)), lambda x: 2.6 + .12 * x, -.5) + fill(m((616, 499), (803, 499), (803, 727), (389, 727)), lambda y: 2.6 + .12 * y, -.5, "y")
    f += [("ground", -.6, 2.6, box(*m(191, 348, 343, 500))), ("ground", -.6, 2.6, box(*m(343, 382, 389, 465)))]
    f += [("roof", 2.3, 2.45, m((351, 242), (760, 242), (820, 300), (820, 510), (803, 510), (803, 499), (616, 499), (616, 314), (351, 314)))]
    return f + walls(-.4, 2.3, *(m(x, y, x + 7, y + 7) for x, y in ((398, 243), (592, 243), (755, 245), (812, 300))))


def house_20221146_back():
    m, k = px(383, 945, 50.57), 50.57
    f = fill(m(385, 290, 549, 944), lambda x: 2.72 + .154 * x, -.3) + fill(m(549, 290, 713, 944), lambda x: 3.22 - .154 * (x - 166 / k), -.3)
    f += [("ground", -.3, 2.67, box(*m(174, 457, 324, 608))), ("ground", -.3, 2.67, box(*m(324, 490, 385, 574)))]
    f += lean(m((374, 166), (716, 168), (716, 290), (386, 290)), lambda y: 2.5 - .083 * (y - 655 / k), None, "y", "roof", .1) + lean(m(714, 296, 889, 599), lambda x: 2.5 - .058 * (x - 331 / k), None, "x", "roof", .1)
    return f + walls(-.2, 2.2, m(376, 168, 383, 175), m(706, 170, 713, 177), m(882, 300, 889, 307), m(882, 592, 889, 599))


def house_20221145():
    m, k = px(152, 872, 45.3), 45.3
    n, s = lambda y: 3 + .431 * (620 / k - y), lambda y: 3 + .431 * y
    f = []
    for q in (((152, 252), (655, 252), (655, 562), (462, 562)), ((809, 252), (1170, 252), (860, 562), (809, 562)), ((655, 470), (809, 470), (809, 562), (655, 562))):
        f += lean(m(*q), n, None, "y", "roof", .25, .5)
    f += lean(m((462, 562), (860, 562), (1170, 872), (152, 872)), s, None, "y", "roof", .25, .5) + lean(m((152, 252), (462, 562), (152, 872)), lambda x: 3 + .431 * x, None, "x", "roof", .25, .5)
    f += lean(m((1170, 252), (1170, 872), (860, 562)), lambda x: 3 + .431 * (1018 / k - x), None, "x", "roof", .25, .5) + lean(m(1170, 252, 1311, 827), lambda x: 3 - .45 * (x - 1018 / k), None, "x", "roof", .2, .5)
    f += [("ground", -1.3, 3, m((186, 286), (655, 286), (655, 723), (468, 723), (468, 818), (186, 818))), ("ground", -1.3, 3, box(*m(655, 407, 1145, 690))), ("ground", -1.3, 3, box(*m(655, 690, 1033, 828)))]
    deck = m(655, 207, 809, 470)
    f += [("ground", -1.3, 2.54, box(*deck))] + rail(deck, "lrt", 2.54, 3.24) + [("ground", 2.54, 4.4, box(*m(655, 466, 809, 475)))] + [("ground", 2.54, 3.6, box(*m(*q))) for q in ((650, 330, 659, 475), (805, 405, 814, 475))]
    f += [("ground", -1.3, 4.06, box(*m(37, 48, 254, 220))), ("ground", -1.3, 4.06, box(*m(236, 133, 315, 286))), ("roof", 2.3, 2.44, box(*m(468, 828, 777, 1000)))]
    return f + walls(-1.3, 2.3, m(470, 990, 478, 998), m(767, 990, 775, 998)) + walls(-1.3, 1.6, *(m(1295, y, 1303, y + 8) for y in (260, 530, 811))) + walls(-1.3, 3, m(1155, 262, 1163, 270), m(1155, 812, 1163, 820))


def house_20221145_back():
    m, k = px(290, 976, 50.4), 50.4
    w, e = lambda x: 3.15 + .0474 * x, lambda x: 3.5 - .0482 * (x - 372 / k)
    f = [("ground", -.7, 3.1, m((362, 308), (960, 308), (960, 586), (1005, 586), (1005, 722), (870, 722), (870, 940), (369, 940), (369, 770), (308, 770), (308, 685), (362, 685)))]
    f += lean(m(290, 274, 662, 772), w, None, "x", "roof", .1) + lean(m(347, 772, 662, 976), w, None, "x", "roof", .1) + lean(m(662, 274, 1028, 976), e, None, "x", "roof", .1)
    f += [("ground", -.7, 3, box(*m(156, 654, 307, 803)))] + lean(m((145, 319), (290, 313), (290, 479), (138, 479)), lambda x: 2.9 + .15 * x, None, "x", "roof", .1)
    return f + walls(-.7, 2.35, m(148, 321, 155, 328), m(142, 471, 149, 478))


def house_20221173():
    m, k = px(1079, 729, 20.55), 20.55
    f = [("ground", -1.1, 2.73, box(*m(1087, 356, 1260, 638))), ("ground", -1.1, 2.73, box(*m(1197, 630, 1263, 721)))] + hips(m(1077, 347, 1270, 647), 2.73, .327) + hips(m(1189, 560, 1271, 729), 2.73, .354, "lrb")
    f += lean(m(1005, 359, 1077, 436), lambda y: 2.58 - .075 * (y - 293 / k), None, "y", "roof", .12) + lean(m(1005, 436, 1077, 513), lambda y: 2.58 - .075 * (293 / k - y), None, "y", "roof", .12) + [("ground", -1.1, 0, box(*m(1005, 359, 1087, 513)))]
    return f + walls(0, 2.3, *(m(1006, y, 1010, y + 4) for y in (360, 434, 508)))


def house_20221173_back():
    m = px(1535, 705, 20.55)
    f = [("ground", -.3, 2.9, box(*m(1544, 546, 1762, 696)))] + hips(m(1535, 537, 1771, 705), 2.9, .462)
    f += [("ground", -.3, 2.75, box(*m(1551, 720, 1612, 781))), ("ground", -.3, 2.75, box(*m(1565, 696, 1598, 720))), ("roof", 2.55, 2.8, box(*m(1660, 504, 1707, 546))), ("roof", 2.42, 2.57, box(*m(1762, 548, 1838, 642)))]
    return f + walls(-.2, 2.42, m(1833, 550, 1837, 554), m(1833, 637, 1837, 641)) + walls(-.2, 2.55, m(1661, 505, 1664, 508), m(1703, 505, 1706, 508))


def house_20221173_store():
    m = px(1313, 672, 20.55)
    return fill(m(1313, 557, 1511, 672), lambda y: 2.8 + .089 * y, -.4, "y") + [("ground", -.4, 2.93, box(*m(1377, 688, 1447, 770))), ("ground", -.4, 2.93, box(*m(1414, 672, 1447, 688)))]


def house_20221143():
    m, k = px(485, 1035, 40), 40
    f = [("ground", -1.5, 3.65, box(*m(*q))) for q in ((413, 278, 815, 484), (531, 476, 805, 683), (795, 331, 955, 605))] + [("ground", -.5, 3, box(*m(*q))) for q in ((527, 683, 805, 1010), (735, 820, 1040, 1010))]
    f += hips(m(380, 244, 841, 517), 3.65, .42) + hips(m(510, 381, 845, 683), 3.65, .34, "lr") + hips(m(667, 307, 988, 632), 3.65, .207, "rtb")
    f += hips(m(485, 683, 845, 1035), 3, .3, "lrb") + hips(m(485, 788, 1082, 1033), 3, .36)
    f += [("ground", -.5, 3.4, box(*m(526, 1084, 733, 1250))), ("ground", -.5, 3.4, box(*m(600, 1010, 733, 1084))), ("roof", 2.65, 2.8, box(*m(733, 1035, 893, 1290)))]
    f += lean(m(519, 78, 793, 278), lambda y: 1.41 - .1 * (y - 791 / k), None, "y", "roof", .12)
    return f + walls(-.4, 2.65, m(884, 1050, 891, 1057), m(884, 1195, 891, 1202), m(884, 1282, 891, 1289), m(735, 1282, 742, 1289)) + walls(-1.5, .85, m(520, 80, 526, 86), m(653, 80, 659, 86), m(786, 80, 792, 86))


def house_20221143_third():
    m, k = px(284, 602, 45), 45
    s, n = lambda y: 2.9 + .485 * y, lambda y: 4.85 - .485 * (y - 181 / k)
    f = fill(m(284, 421, 961, 580), s, -.5, "y") + fill(m(284, 262, 961, 421), n, -.5, "y") + lean(m(284, 580, 961, 602), s, None, "y", "roof", .2) + lean(m(284, 241, 961, 262), n, None, "y", "roof", .2)
    f += fill(m(85, 262, 284, 463), lambda x: 3.7 + .08 * x, -.5) + fill(m(961, 264, 1144, 454), lambda x: 3.7 - .08 * (x - 677 / k), -.5) + fill(m(961, 454, 1103, 577), lambda x: 3.7 - .08 * (x - 677 / k), -.5)
    return f + [("ground", -.6, 3.33, box(*m(148, 463, 284, 580)))]


def house_20180725():
    m, k = px(226, 1494, 23.4), 23.4
    n, s = lambda y: 3.9 - .128 * (y - 150 / k), lambda y: 3.6 - .264 * (111 / k - y)
    f = []
    for q in ((226, 1230, 279, 1344), (279, 1179, 436, 1344), (436, 1274, 588, 1344)):
        f += fill(m(*q), n, -.4, "y")
    f += fill(m(279, 1344, 588, 1383), lambda y: 3.6 - .39 * (y - 111 / k), -.4, "y") + fill(m(279, 1383, 588, 1438), s, -.4, "y") + fill(m(484, 1438, 588, 1494), s, -.4, "y")
    f += [("ground", -.4, 3, box(*m(612, 1276, 682, 1346))), ("ground", -.4, 3, box(*m(588, 1296, 612, 1332)))]
    f += [("roof", 2.6, 2.75, box(*m(*q))) for q in ((279, 1084, 432, 1179), (436, 1183, 498, 1274), (229, 1344, 279, 1433))]
    return f + walls(-.4, 2.6, *(m(x, y, x + 3, y + 3) for x, y in ((281, 1086), (427, 1086), (493, 1185), (231, 1428))))


def house_20180725_son():
    m, k = px(457, 1571, 23.4), 23.4
    w, e = lambda x: 3.28 + .302 * x, lambda x: 4.74 - .302 * (x - 113 / k)
    f = [("ground", -.3, 3.28, box(*m(466, 1572, 675, 1704)))] + fill(m(466, 1572, 570, 1704), w, 3) + fill(m(570, 1572, 675, 1704), e, 3) + lean(m(457, 1572, 466, 1704), w, None, "x", "roof", .2) + lean(m(675, 1572, 684, 1704), e, None, "x", "roof", .2)
    for y in (1567, 1704):
        f += lean(m(466, y, 570, y + 5), lambda x: w(x) + .1, -.3, "x", "ground", .01) + lean(m(570, y, 675, y + 5), lambda x: e(x) + .1, -.3, "x", "ground", .01)
    f += lean(m(517, 1504, 675, 1567), lambda y: 3.4 - .39 * (y - 4 / k), None, "y", "roof", .15, .5) + walls(-.3, 2.2, m(519, 1505, 523, 1509), m(670, 1505, 674, 1509))
    return f + [("ground", -.3, 3, box(*m(531, 1737, 602, 1805))), ("ground", -.3, 3, box(*m(548, 1709, 587, 1737)))]


def house_20180725_store():
    m = px(53, 1676, 23.4)
    return fill(m((53, 1525), (302, 1521), (305, 1671), (56, 1676)), lambda y: 2.95 + .031 * y, -.3, "y", 1)


def house_20180700():
    m, k = px(124, 628, 23.64), 23.64
    w, e = lambda x: 5.28 - .347 * (208 / k - x), lambda x: 6.08 - .318 * (x - 208 / k)
    f = []
    for q in ((153, 328, 281, 464), (125, 464, 263, 614), (263, 464, 332, 527), (281, 398, 332, 464), (299, 358, 332, 398)):
        f += fill(m(*q), w, -.8)
    for q in ((332, 331, 468, 626), (468, 416, 526, 628)):
        f += fill(m(*q), e, -.8)
    f += [("ground", -.8, 2.84, box(*m(163, 298, 276, 328)))] + [("roof", 2.24, 2.44, box(*m(163, 219, 276, 298)))] + rail(m(163, 219, 276, 298), "lrt", 2.24, 2.84) + walls(-.8, 2.24, m(163, 219, 168, 224), m(271, 219, 276, 298))
    f += [("roof", 1.55, 1.7, m((129, 614), (524, 626), (520, 652), (461, 690), (334, 690), (129, 676)))]
    return f + walls(-.6, 1.55, m(131, 670, 135, 674), m(330, 683, 334, 687), m(457, 685, 461, 689))


def house_20180700_son():
    m, k = px(228, 1498, 23.64), 23.64
    s, n = lambda y: 2.81 + .32 * y, lambda y: 3.95 - .32 * (y - 84 / k)
    f = [("ground", -.4, 2.8, box(*m(236, 1337, 541, 1491)))]
    f += fill(m(236, 1414, 541, 1491), s, 2.5, "y") + fill(m(236, 1337, 541, 1414), n, 2.5, "y")
    for a, b in ((228, 236), (541, 549)):
        f += lean(m(a, 1414, b, 1498), s, None, "y", "roof", .2) + lean(m(a, 1330, b, 1414), n, None, "y", "roof", .2)
    f += lean(m(236, 1491, 541, 1498), s, None, "y", "roof", .2) + lean(m(236, 1330, 541, 1337), n, None, "y", "roof", .2)
    return f + [("ground", -.4, 3, box(*m(466, 1520, 539, 1590))), ("ground", -.4, 3, box(*m(484, 1491, 521, 1520)))]


def house_20221087():
    m = px(368, 713, 20.4)
    high = m((568, 507), (630, 507), (650, 495), (670, 465), (700, 442), (743, 430), (743, 574), (568, 574))
    mid = m((743, 428), (874, 428), (874, 497), (810, 497), (810, 574), (853, 574), (853, 653), (611, 653), (611, 574), (743, 574))
    low = m((466, 550), (568, 550), (568, 574), (611, 574), (611, 602), (546, 602), (546, 713), (466, 713))
    safe = m((857, 552), (894, 552), (894, 533), (950, 533), (950, 630), (857, 630))
    nw = m((368, 453), (568, 453), (568, 550), (368, 550))
    f = [("ground", -1.2, 4.4, high)] + edge(high, 4.4, 4.8) + [("ground", -1.2, 3.2, low)] + edge(low, 3.2, 3.6)
    for q in (mid, safe, nw):
        f += [("ground", -1.2, 3.8, q)] + edge(q, 3.8, 4.2)
    f += frame(m(568, 398, 743, 507), 4.3, 4.8, 6) + walls(-1.2, 4.3, m(568, 398, 572, 507), m(739, 398, 743, 432)) + [("ground", -1.2, 1.7, box(*m(572, 398, 739, 402))), ("ground", -1.2, .9, box(*m(810, 497, 874, 552)))]
    f += frame(m(546, 602, 641, 713), 3.2, 3.6, 4, "y") + walls(-1, 3.2, m(637, 653, 641, 713)) + frame(m(435, 550, 466, 713), 2.45, 2.65, 4, "y") + frame(m(336, 550, 466, 581), 2.45, 2.65, 2) + walls(-1, 2.45, *(m(435, y, 439, y + 4) for y in (579, 612, 645, 678, 709)), m(336, 550, 340, 554), m(336, 577, 340, 581))
    return f + [("roof", 3, 3.12, box(*m(644, 653, 945, 785)))] + walls(-.2, 3, m(646, 779, 650, 783), m(745, 779, 749, 783), m(845, 779, 849, 783), m(939, 779, 943, 783))


def house_20221087_son():
    m, k = px(1265, 612, 20.4), 20.4
    f = fill(m(1265, 354, 1341, 612), lambda x: 2.72 + .113 * x, -.5) + fill(m(1341, 354, 1418, 612), lambda x: 3.14 - .113 * (x - 76 / k), -.5)
    f += [("ground", -.6, 3, box(*m(1358, 266, 1420, 326))), ("ground", -.6, 3, box(*m(1378, 326, 1404, 354)))]
    f += [("roof", 2.35, 2.47, box(*m(*q))) for q in ((1194, 505, 1265, 612), (1282, 615, 1408, 666), (1410, 614, 1508, 683))]
    return f + walls(-.2, 2.35, *(m(x, y, x + 4, y + 4) for x, y in ((1194, 506), (1194, 608), (1282, 661), (1345, 661), (1408, 679), (1466, 679))))


def house_20221087_third():
    m, k = px(1521, 776, 20.4), 20.4
    z = lambda y: 2.28 + .027 * (243 / k - y)
    f = fill(m(1526, 533, 1652, 685), z, -1.4, "y", 1) + fill(m(1652, 555, 1712, 682), z, -1.4, "y", 1) + fill(m(1522, 685, 1657, 762), lambda y: 2.48, -.6, "y", 5) + fill(m(1522, 762, 1622, 776), lambda y: 2.48, -.6, "y", 5)
    f += [("ground", -1.4, 3, box(*m(1740, 557, 1800, 618))), ("ground", -1.4, 3, box(*m(1712, 570, 1740, 602))), ("roof", 2.3, 2.42, box(*m(1657, 682, 1712, 778)))] + walls(-.4, 2.3, m(1707, 773, 1711, 777), m(1657, 773, 1661, 777))
    f += fill(m(1527, 362, 1653, 528), lambda y: .91 + .074 * (y - 248 / k), -1.7, "y", 1)
    f += lean(m(1653, 366, 1745, 531), lambda x: 1.2 + .213 * (x - 132 / k), None, "x", "roof", .12) + lean(m(1745, 368, 1866, 534), lambda x: 2.16 - .135 * (x - 224 / k), None, "x", "roof", .12)
    return f + walls(-1.7, 1.1, m(1654, 368, 1658, 372), m(1654, 526, 1658, 530), m(1861, 370, 1865, 374), m(1861, 529, 1865, 533)) + walls(-1.7, 2, m(1743, 369, 1747, 373), m(1743, 528, 1747, 532))


def clip(parts, *rects):
    """Parts with rectangular rings, cut to the rectangles the roof really covers."""
    f = []
    for kind, lo, hi, ring in parts:
        X, Y = [p[0] for p in ring], [p[1] for p in ring]
        for r in rects:
            U, W = [p[0] for p in r], [p[1] for p in r]
            a, b, c, d = max(min(X), min(U)), max(min(Y), min(W)), min(max(X), max(U)), min(max(Y), max(W))
            if c - a > .02 and d - b > .02:
                f.append((kind, lo, hi, [(a, b), (c, b), (c, d), (a, d)]))
    return f


def house_20230417():
    m, k = px(345, 1000, 45), 45
    f = [("ground", -.5, 2.74, box(*m(370, 190, 977, 995)))] + hips(m(351, 158, 1003, 1017), 2.74, .395)
    f += [("ground", -.5, 2.6, box(*m(160, 701, 339, 940))), ("ground", -.5, 2.6, box(*m(339, 767, 372, 864)))]
    f += lean(m(219, 304, 360, 498), lambda x: 1.74 + .3 * (x + 126 / k), None, "x", "roof", .15) + walls(-.4, 1.8, m(221, 306, 227, 312), m(221, 490, 227, 496))
    f += lean(m(977, 412, 1171, 672), lambda x: 2.5 - .1 * (x - 632 / k), None, "x", "roof", .12) + walls(-.2, 1.95, *(m(1142, y, 1150, y + 8) for y in (427, 534, 643)))
    return f + [("roof", 1.98, 2.1, box(*m(643, -19, 964, 155)))] + walls(-.8, 1.98, *(m(x, -15, x + 8, -7) for x in (645, 800, 954)))


def house_20230417_west():
    m = px(202, 764, 45)
    f = [("ground", -.5, 3, box(*m(*q))) for q in ((226, 236, 640, 740), (632, 86, 925, 667))]
    f += clip(hips(m(202, 212, 951, 764), 3, .409), box(*m(202, 212, 667, 764)), box(*m(667, 212, 951, 690)))
    return f + hips(m(608, 62, 948, 600), 3, .41, "ltr")


def house_20230417_east():
    m = px(52, 946, 45)
    cover = [box(*m(*q)) for q in ((243, 138, 746, 414), (243, 414, 592, 437), (291, 437, 592, 506), (188, 506, 802, 749), (244, 749, 802, 775), (244, 775, 757, 855), (393, 855, 757, 946))]
    f = [("ground", -.4, 3.55, box(*m(*q))) for q in ((275, 170, 715, 385), (320, 385, 565, 530))] + [("ground", -.4, 3.12, box(*m(*q))) for q in ((219, 530, 772, 720), (275, 720, 728, 825), (424, 825, 728, 915))]
    f += clip(hips(m(188, 81, 802, 946), 3.15, .36), *cover)
    f += [("ground", -.4, 3, box(*m(52, 590, 188, 726)))]
    f += frame(m(746, 160, 842, 510), 2.7, 2.84, 8, "y") + frame(m(592, 414, 746, 506), 2.7, 2.84, 2, "y") + walls(-.2, 2.7, *(m(832, y, 841, y + 9) for y in (160, 320, 490)))
    return f + [("roof", 2.72, 2.86, box(*m(265, -170, 580, 118)))] + walls(-.6, 2.72, *(m(x, y, x + 9, y + 9) for x in (268, 568) for y in (-167, 106)))


def house_20160438():
    m = px(71, 922, 45)
    west = m((71, 384), (516, 384), (516, 789), (178, 789), (178, 747), (71, 747))
    east = m((1210, 632), (1476, 632), (1476, 741), (1594, 741), (1594, 922), (1181, 922), (1181, 790), (1210, 790))
    high, screen, link = box(*m(595, 293, 1221, 541)), box(*m(338, 333, 516, 432)), m((516, 408), (595, 408), (595, 541), (1221, 541), (1221, 500), (1329, 500), (1329, 632), (1210, 632), (1210, 641), (516, 641))
    f = []
    for q, z, t in ((west, 3.05, 4.1), (screen, 3.05, 5.05), (link, 3.05, 3.2), (high, 4.25, 6.05), (east, 3.75, 4.75)):
        f += [("ground", -.5, z, q)] + edge(q, z, t)
    return f + frame(m(602, 84, 1216, 293), 3.1, 3.4, 24) + walls(-.2, 3.1, *(m(x, 86, x + 7, 93) for x in (610, 800, 1010, 1200)))


def house_20160438_back():
    m, k = px(144, 1136, 45), 45
    z = lambda x: 2.26 + .1017 * x
    f = fill(m(293, 156, 605, 945), z, -.5) + lean(m(144, 156, 293, 945), z, None, "x", "roof", .12) + walls(-.3, 2.12, *(m(146, y, 152, y + 6) for y in (160, 315, 470, 625, 780, 935)))
    f += lean(m(605, 718, 848, 950), lambda x: 2.97 - .1 * (x - 461 / k), None, "x", "roof", .12) + walls(-.4, 2.3, m(840, 720, 846, 726), m(840, 942, 846, 948))
    return f + [("ground", -.3, 3.1, box(*m(434, 1003, 568, 1136))), ("ground", -.3, 2.7, box(*m(470, 945, 545, 1003)))]


def house_20221211_son():
    m, k = px(64, 799, 45), 45
    w, e = lambda x: 2.3 + .134 * (x - 164 / k), lambda x: 3.38 - .078 * (x - 526 / k)
    f = fill(m(228, 238, 594, 641), w, -.5) + fill(m(590, 195, 796, 799), e, -.5) + fill(m(796, 480, 925, 799), e, -.5)
    f += lean(m(796, 228, 1024, 480), lambda x: 2.65 - .08 * (x - 732 / k), None, "x", "roof", .12) + lean(m(796, -50, 1020, 228), lambda x: 2.8 - .08 * (x - 732 / k), None, "x", "roof", .12)
    f += walls(-.4, 2.15, *(m(1012, y, 1018, y + 6) for y in (-46, 90, 230, 472)), m(798, -46, 804, -40))
    return f + [("ground", -.6, 3, box(*m(64, 478, 199, 610))), ("ground", -.6, 2.4, box(*m(196, 510, 232, 575)))]


def house_20221211_third():
    m, k = px(188, 704, 45), 45
    n, s = lambda y: 3.14 - .068 * (y - 302 / k), lambda y: 2.99 + .035 * (y - 110 / k)
    f = fill(m(414, 402, 687, 594), s, -.6, "y", 1) + fill(m(414, 210, 687, 402), n, -.6, "y", 1)
    f += lean(m(414, 594, 687, 704), lambda y: 2.39 + .245 * y, None, "y", "roof", .12) + walls(-.4, 2.35, *(m(x, 665, x + 6, 671) for x in (417, 543, 680)))
    for q in ((188, 358, 354, 686), (354, 320, 414, 686)):
        f += lean(m(*q), lambda x: 2.7 + .058 * x, None, "x", "roof", .12, 1)
    f += walls(-1.2, 2.56, *(m(190, y, 196, y + 6) for y in (360, 520, 678)))
    return f + [("ground", -.6, 3.28, box(*m(219, 222, 354, 356))), ("ground", -.6, 2.7, box(*m(354, 263, 414, 310)))]


def skew(x0, y0, k, tilt):
    """Boxes given by two corners read off a drawing where the house itself lies turned clockwise by tilt degrees"""
    c, s = math.cos(math.radians(tilt)), math.sin(math.radians(tilt))
    g = lambda x, y: (((x - x0) * c - (y0 - y) * s) / k, ((x - x0) * s + (y0 - y) * c) / k)
    return lambda a, b, c_, d: (*g(a, d), *g(c_, b))


def house_20230245():
    m = lambda *q: (min(q[0], q[2]), min(q[1], q[3]), max(q[0], q[2]), max(q[1], q[3]))
    s = skew(158, 740, 34, 1.6)
    living, strip_, link, low = m(*s(364, 63, 578, 257)), m(*s(576, 128, 594, 258)), m(*s(468, 252, 592, 380)), m(*s(208, 316, 455, 654))
    study, room, wing, end = m(*s(208, 316, 347, 512)), m(*s(165, 548, 280, 741)), m(*s(458, 410, 762, 663)), m(*s(758, 418, 885, 626))
    f = walls(-.6, 4.5, living, strip_) + walls(-.6, 2.8, link, low) + walls(2.8, 3.8, study) + walls(-.6, 3.1, room) + walls(-.6, 4, wing, end)
    f += edge(box(*living), 4.5, 4.8) + edge(box(*study), 3.8, 4.1) + edge(box(*room), 3.1, 3.4)
    a, b = wing, end
    f += edge([(a[0], a[1]), (a[2], a[1]), (a[2], b[1]), (b[2], b[1]), (b[2], a[3]), (a[0], a[3])], 4, 4.8)
    return f + [("roof", 2.6, 2.8, box(*m(*s(176, 240, 364, 318))))]


def house_20230245_third():
    m = px(807, 732, 60)
    f = walls(-.4, 3.05, m(808, 156, 1072, 732), m(1072, 212, 1357, 672), m(1072, 672, 1142, 732))
    return f + hips((-.5, -.5, 9.65, 10.1), 3.2, .341)


def house_20230245_back():
    f = walls(-1, 4.15, (.3, .3, 11.27, 10.02), (4.5, 5.86, 14.05, 13.55), (4.5, 13.55, 10.8, 19.58), (.3, 15.4, 3.35, 18.44), (3.35, 16.2, 4.5, 17.9))
    f += walls(-1.2, 0, (10.8, 13.55, 14.05, 19.58)) + walls(0, 4.15, *((x, y, x + .15, y + .15) for x, y in ((13.9, 19.43), (13.9, 16.5))))
    f += hips((0, 0, 11.57, 10.32), 4.3, .233) + hips((4.18, 5.56, 14.35, 19.88), 4.3, .295) + hips((0, 15.09, 14.35, 19.88), 4.3, .295)
    f += walls(2.65, 2.85, (.3, -3.77, 11.27, 0), (11.57, 1.25, 14.1, 5.56), (13.5, -4.1, 19.9, 1.2), (14.35, 13.5, 19.6, 17))
    post = lambda x, y: (x, y, x + .12, y + .12)
    return f + walls(-.2, 2.65, *(post(x, -3.77) for x in (.3, 3.4, 7.9, 11.1)), *(post(x, y) for x in (13.5, 19.78) for y in (-4.1, 1)), post(13.98, 1.4)) + walls(-1.2, 2.65, post(19.48, 13.5), post(19.48, 16.88))


def house_20120428():
    m, k = px(56, 810, 35), 35
    z = lambda x: 4.9 - .248 * (x - 468 / k)
    f = []
    for q, lo in (((616, 245, 784, 695), -2.6), ((524, 485, 616, 640), -1.5), ((573, 640, 705, 797), -2), ((705, 695, 733, 797), -2)):
        f += fill(box(*m(*q)), z, lo)
    f += fill(box(*m(171, 101, 346, 248)), lambda y: 4.12 - .25 * (y - 562 / k), -2.4, "y") + fill(box(*m(56, 164, 178, 370)), lambda x: 3.06 + .25 * x, -1.5)
    f += fill(box(*m(369, 636, 495, 810)), lambda y: 3.06 + .22 * y, -1.8, "y")
    # the living room stands at 45 degrees to the rest: made straight, then turned round its corner
    c, s = math.cos(math.radians(45.2)), math.sin(math.radians(45.2))
    ox, oy = (37 - 56) / k, (810 - 579) / k
    f += [(a, b, t, [(ox + x * c + y * s, oy + y * c - x * s) for x, y in r]) for a, b, t, r in fill(box(0, 0, 4.85, 6.53), lambda y: 3 + .23 * y, -1.6, "y")]
    flat_ = m((171, 248), (346, 248), (346, 362), (405, 422), (616, 422), (616, 485), (524, 485), (524, 640), (573, 640), (573, 770), (495, 770), (495, 636), (369, 636), (369, 735), (337, 735), (228, 625), (320, 537), (198, 417), (137, 480), (115, 370), (178, 370), (178, 248))
    return f + [("ground", -1.6, 2.8, flat_)] + edge(flat_, 2.8, 3.1)


def house_20120428_back():
    m = px(95, 912, 35)
    ring = m((206, 125), (350, 125), (350, 160), (515, 160), (515, 686), (745, 686), (745, 620), (941, 620), (941, 881), (774, 881), (774, 912), (306, 912), (306, 881), (145, 881), (145, 338), (206, 338))
    f = [("ground", -.7, 3.6, ring)] + edge(ring, 3.6, 3.9)
    f += walls(3.6, 5, m(206, 125, 350, 132), m(343, 160, 515, 167), m(508, 160, 515, 620), m(306, 905, 774, 912), m(306, 852, 313, 905), m(767, 852, 774, 905))
    return f + frame(m(95, 125, 206, 338), 2.8, 3.4, 9, "y") + walls(-.4, 2.8, m(95, 125, 102, 132), m(95, 331, 102, 338))


def house_20120428_store():
    m, k = px(862, 703, 24.9), 24.9
    f = lean(m(937, 516, 1216, 666), lambda y: 2.85 + .075 * (y - 37 / k), None, "y", "roof", .15) + lean(m(937, 527, 1209, 654), lambda y: 2.7 + .075 * (y - 37 / k), -.3, "y", "ground")
    f += fill(box(*m(862, 516, 937, 627)), lambda y: 3.35 + .078 * (y - 76 / k), -.3, "y")
    f += [("ground", -.3, 2.9, box(*m(862, 627, 937, 703)))] + edge(box(*m(862, 627, 937, 703)), 2.9, 3.3)
    return f + lean(m(958, 446, 1057, 516), lambda y: 2.65 - .09 * (y - 187 / k), None, "y", "roof", .1) + walls(-.1, 2.3, m(960, 448, 963, 451), m(1052, 448, 1055, 451))


def house_20160758():
    m, k = px(615, 1376, 45.4), 45.4
    up, down = lambda y: 5.6 + .54 * ((1376 - 745) / k - y), lambda y: 5.6 + .5 * y
    f = fill(m((797, 745), (1100, 745), (1100, 945), (888, 945), (797, 857)), up, -.7, "y")
    f += fill(m((615, 920), (730, 920), (820, 1012), (820, 1222), (615, 1222)), lambda x: 5.6 + .53 * x, -.7)
    f += fill(box(*m(1100, 847, 1256, 1100)), lambda x: 5.6 + .5 * (641 / k - x), -.6) + fill(box(*m(722, 1222, 1000, 1376)), down, -.8, "y")
    c, s = math.cos(math.radians(44)), math.sin(math.radians(44))
    ox, oy = (726 - 615) / k, (1376 - 920) / k
    f += [(a, b, t, [(ox + x * s + y * c, oy - x * c + y * s) for x, y in r]) for a, b, t, r in fill(box(0, 0, 2.77, 2.12), lambda x: 5.85 + .77 * x, -.6)]
    f.append(("ground", -.7, 5.3, m((888, 945), (1100, 945), (1100, 1080), (957, 1222), (820, 1222), (820, 1012))))
    terrace, porch, garage = m(638, 768, 797, 920), m((1085, 1100), (1150, 1100), (1150, 1265), (1000, 1265), (1000, 1180)), m((878, 601), (1173, 601), (1173, 847), (1100, 847), (1100, 745), (878, 745))
    f += [("roof", 2.5, 3, box(*terrace)), ("roof", 2.4, 2.9, porch), ("roof", 2.5, 3, garage)] + edge(porch, 2.9, 3.7) + rail(terrace, "lt", 3, 3.7)
    f += walls(-.6, 2.5, m(711, 768, 764, 777), m(955, 601, 1085, 610), m(1164, 838, 1173, 847)) + walls(-.6, 2.4, m(1141, 1256, 1150, 1265))
    room = m(421, 1224, 675, 1386)
    return f + walls(-1, 3.1, room) + edge(box(*room), 3.1, 3.4) + [("roof", 2.5, 2.7, box(*m(675, 1224, 722, 1310)))]


def house_20180698():
    m, k = px(405, 900, 35.3), 35.3
    top = 328 / k
    left, right = lambda x: 2.7 + .613 * x, lambda x: 8.4 - .613 * (x - top)
    f = lean(m((405, 377), (611, 377), (611, 339), (733, 339), (733, 748), (572, 748), (405, 900)), left, None, "x", "roof", .25, .5)
    f += lean(m((733, 339), (983, 339), (983, 469), (1012, 469), (1012, 748), (733, 748)), right, None, "x", "roof", .25, .5)
    f += lean(m((405, 900), (740, 900), (572, 748)), lambda y: 2.7 + .67 * y, None, "y", "roof", .25, .5) + lean(m((740, 900), (740, 748), (572, 748)), lambda x: 2.7 + .61 * (335 / k - x), None, "x", "roof", .25, .5)
    f += lean(m((458, 395), (733, 395), (733, 731), (423, 731), (423, 600), (458, 565)), left, -.6, "x", "ground", .6) + lean(m((733, 356), (965, 356), (965, 490), (994, 490), (994, 731), (733, 731)), right, -.3, "x", "ground", .6)
    room, park = m(1000, 344, 1146, 485), m(827, 1045, 1042, 1297)
    f += walls(-.4, 2.5, m(423, 731, 608, 883)) + walls(-.4, 2.5, m(715, 876, 722, 883)) + walls(.2, 4.1, room) + edge(box(*room), 4.1, 4.4)
    mid = (park[1] + park[3]) / 2
    f += lean((park[0], park[1], park[2], mid), lambda y: 3.05 + .21 * (y - park[1]), None, "y", "roof", .1, .6) + lean((park[0], mid, park[2], park[3]), lambda y: 3.05 + .21 * (park[3] - y), None, "y", "roof", .1, .6)
    f += walls(.9, 2.95, *((x, y, x + .12, y + .12) for x in (park[0], park[2] - .12) for y in (park[1], mid, park[3] - .12)))
    return f + frame(m(606, 225, 738, 339), 3.15, 3.3, 3) + walls(-.2, 3.15, m(606, 225, 611, 230), m(733, 225, 738, 230))


def house_20180698_son():
    s = skew(258, 2337, 35.3, 1.2)
    a, b = s(293, 1736, 752, 1868), s(290, 1868, 750, 1986)
    b = (b[0], b[1], b[2], a[1])
    f = lean(a, lambda y: 2.6 + .115 * (a[3] - y), None, "y", "roof", .15, .6) + lean(b, lambda y: 2.6 + .135 * (y - b[1]), None, "y", "roof", .15, .6)
    f += walls(-.8, 2.5, (a[0] + .2, b[1] + .2, a[2] - .2, a[3] - .2))
    west, link, room = s(286, 1986, 404, 2074), s(286, 2074, 340, 2122), s(258, 2122, 364, 2225)
    south, neck, room2 = s(590, 1986, 746, 2185), s(640, 2185, 686, 2232), s(608, 2230, 714, 2337)
    for q in (west, link, room, south, neck, room2):
        f += walls(-.8, 2.8, q) + (edge(box(*q), 2.8, 2.98) if q not in (link, neck) else [])
    q, p, r = s(404, 1986, 590, 2235), s(293, 1650, 417, 1736), s(752, 1762, 886, 1930)
    f += lean(q, lambda y: 2.4 + .06 * (y - q[1]), None, "y", "roof", .1) + lean(p, lambda y: 2.6 - .16 * (y - p[1]), None, "y", "roof", .1) + lean(r, lambda x: 2.6 - .1 * (x - r[0]), None, "x", "roof", .1)
    post = lambda x, y: (x, y, x + .12, y + .12)
    return f + walls(-.7, 2.15, post(p[0], p[3] - .12), post(p[2] - .12, p[3] - .12)) + walls(-.2, 2.15, post(r[2] - .12, r[1]), post(r[2] - .12, r[3] - .12)) + walls(-.4, 2.3, post(q[0] + 1, q[1]))




def house_20160944():
    m = px(1029, 1250, 16.86)
    low = m((1029, 1084), (1099, 1084), (1099, 1003), (1168, 1003), (1168, 1084), (1232, 1084), (1232, 952), (1340, 952), (1340, 1175), (1051, 1175), (1051, 1131), (1029, 1131))
    top = m((1099, 880), (1207, 880), (1207, 1003), (1168, 1003), (1168, 1129), (1099, 1129))
    room = m(1187, 1175, 1260, 1250)
    f = [("ground", -.7, 3.0, low)] + edge(low, 3.0, 3.9) + [("ground", -.7, 5.8, top)] + edge(top, 5.8, 6.1)
    return f + walls(-.7, 2.9, room) + edge(box(*room), 2.9, 3.9)


def house_20170208():
    m, k = px(430, 1179, 36), 36
    west = lambda y: 8.5 - .535 * (311 / k - y)
    east = lambda y: 8.5 - .55 * (y - 311 / k)
    f = lean(m(430, 980, 871, 1179), west, None, "y", "roof", .35, .55) + lean(m(475, 868, 889, 980), west, None, "y", "roof", .35, .55)
    f += lean(m(475, 491, 889, 868), east, None, "y", "roof", .35, .55) + lean(m(430, 715, 475, 980), lambda y: 6.83 - .55 * (y - 199 / k), None, "y", "roof", .35, .55)
    f += lean(m((889, 491), (1013, 491), (889, 661)), lambda y: 2.75 + .55 * (688 / k - y), None, "y", "roof", .35, .55)
    f += lean(m((889, 661), (1013, 491), (1013, 875), (889, 710)), lambda x: 2.75 + .72 * (583 / k - x), None, "x", "roof", .35, .55)
    f += lean(m((889, 710), (1013, 875), (889, 875)), lambda y: 2.75 + .55 * (y - 304 / k), None, "y", "roof", .35, .55)
    dormer = lambda y: 8.5 - .45 * (y - 311 / k)
    f += lean(m(584, 666, 716, 868), dormer, None, "y", "roof", .3, .55) + lean(m(590, 672, 710, 840), dormer, 4.0, "y", "ground", .3)
    f += lean(m(445, 868, 853, 1160), west, -.2, "y", "ground", .65) + lean(m(494, 518, 853, 868), east, -.4, "y", "ground", .65)
    return f + walls(-.4, 2.6, m(853, 518, 985, 860)) + walls(2.6, 4.0, m(853, 600, 915, 775))


def house_20160695():
    m, k = px(20, 1040, 40), 40
    a = lambda y: 2.4 + .4 * (498 / k - y)
    b = lambda x: 5.9 - .4 * (x - 307 / k)
    f = lean(m((40, 542), (491, 542), (491, 677), (240, 677), (240, 805), (40, 805)), a, -.6, "y", "ground", 0, .5)
    rim = lambda *r: sum((lean(q, lambda y: a(y) + .35, None, "y", "roof", .55, .5) for q in r), [])
    f += rim(m(40, 542, 52, 805), m(479, 542, 491, 677), m(240, 677, 252, 793), m(52, 793, 252, 805), m(252, 677, 479, 689))
    f += lean(m((327, 730), (480, 730), (480, 677), (666, 677), (666, 1040), (366, 1040), (366, 915), (520, 915), (520, 805), (327, 805)), b, -.4, "x", "ground", 0, .5)
    rim = lambda *r: sum((lean(q, lambda x: b(x) + .55, None, "x", "roof", .75, .5) for q in r), [])
    f += rim(m(327, 730, 480, 742), m(327, 742, 339, 793), m(327, 793, 520, 805), m(480, 677, 666, 689), m(480, 689, 492, 742), m(508, 805, 520, 915), m(366, 915, 520, 927), m(366, 927, 378, 1028), m(366, 1028, 666, 1040), m(654, 689, 666, 1028))
    f += walls(-.4, 2.71, m(240, 689, 366, 925), m(366, 805, 520, 915), m(327, 677, 480, 730)) + walls(2.71, 3.62, m(240, 805, 248, 925), m(248, 917, 366, 925))
    room = m((20, 806), (241, 806), (241, 917), (165, 917), (165, 989), (20, 989))
    f += [("ground", -.6, 3.1, room)] + edge(room, 3.1, 3.4)
    port = m((443, 395), (571, 395), (571, 438), (812, 438), (812, 566), (443, 566))
    f += [("roof", 2.0, 2.4, port)] + edge(port, 2.4, 2.7) + walls(-.4, 2.0, m(451, 403, 571, 558), m(571, 438, 812, 446), m(571, 558, 812, 566)) + walls(2.7, 7.9, m(218, 678, 240, 702))
    f += frame(m(122, 445, 367, 542), 2.15, 2.3, 7) + walls(-.5, 2.15, m(122, 445, 128, 451), m(361, 445, 367, 451))
    return f + frame(m(491, 566, 660, 677), 2.15, 2.3, 5, "y") + walls(-.4, 2.15, m(654, 610, 660, 616))




def house_20180704():
    m = px(645, 912, 32.24)
    a, r, b = m(658, 425, 772, 755), m(772, 425, 884, 757), m(741, 757, 875, 912)
    f = []
    for q, z in ((a, lambda x: 2.72 + .87 * (x - a[0]) / (a[2] - a[0])), (r, lambda x: 2.72 + .87 * (r[2] - x) / (r[2] - r[0]))):
        f += lean(q, z, None, "x", "roof", .15, .5) + lean((max(q[0], a[0] + .3), q[1] + .1, min(q[2], r[2] - .3), q[3] - .1), z, -.6, "x", "ground", .3)
    room = m(645, 292, 746, 392)
    f += walls(-.4, 2.9, room, m(671, 392, 722, 425)) + edge(box(*room), 2.9, 4.8)
    return f + frame(b, 2.4, 2.55, 3) + walls(-.6, 2.4, (b[0], b[1], b[0] + .12, b[1] + .12), (b[2] - .12, b[1], b[2], b[1] + .12))


def house_20190309():
    m, k = px(80, 827, 33.3), 33.3
    west, east = lambda x: 4.13 - .364 * (277 / k - x), lambda x: 4.13 - .43 * (x - 277 / k)
    f = lean(m((219, 264), (357, 264), (357, 625), (205, 540), (217, 540)), west, None, "x", "roof", .2, .55)
    f += lean(m((357, 264), (473, 264), (482, 508), (471, 690), (357, 690)), east, None, "x", "roof", .2, .55)
    f += lean(m((80, 543), (205, 540), (357, 625), (195, 625)), lambda y: 4.13 - .6 * (y - 202 / k), None, "y", "roof", .25, .45)
    f += lean(m((195, 625), (357, 625), (357, 690), (275, 690), (240, 707), (80, 707)), lambda y: 4.13 - .6 * (202 / k - y), None, "y", "roof", .25, .45)
    f += lean(m((80, 543), (195, 625), (80, 707)), lambda x: 2.6 + .443 * x, None, "x", "roof", .2, .55)
    f += lean(m(238, 266, 357, 540), west, -.5, "x", "ground", .35) + lean(m(357, 266, 454, 688), east, -.5, "x", "ground", .35) + walls(-.5, 2.5, m(95, 556, 357, 690))
    room = m(493, 485, 593, 585)
    f += walls(-.5, 2.9, room, m(454, 508, 502, 560)) + edge(box(*room), 2.9, 3.0)
    f += [("roof", 2.33, 2.45, m((111, 692), (446, 692), (446, 827), (243, 825), (243, 771), (112, 771)))]
    post = lambda x, y: (x, y, x + .12, y + .12)
    f += walls(-.4, 2.33, post(31 / k, 56 / k), post(163 / k, .06), post(362 / k, .02))
    return f


def house_20200842():
    m = px(728, 711, 25.55)
    f = []
    q, s = m(728, 406, 907, 711), .3
    n = 7
    for i in range(n):
        d = 3.5 * i / n
        f.append(("roof", 2.55 + s * d, 2.7 + s * (d + 3.5 / n), box(q[0] + d, q[1] + d, q[2] - d, q[3] - d)))
    room = m(927, 425, 1003, 502)
    return f + walls(-.5, 2.6, (q[0] + .41, q[1] + .39, q[2] - .41, q[3] - .44)) + walls(-.5, 2.8, room, m(897, 443, 927, 484)) + edge(box(*room), 2.8, 3.16)


def house_20180699():
    m, k = px(440, 945, 36.2), 36.2
    y0 = lambda p: (945 - p) / k
    down = lambda p, z, g: (lambda y: z + g * abs(y - y0(p)))
    a, b, c, d = down(151, 2.8, .0325), down(271, 2.7, .03), down(593, 3.9, -.14), down(593, 3.9, -.265)
    e, h, t = down(819, 3.9, -.277), down(819, 3.9, -.244), down(493, 3.1, -.148)
    f = lean(m((261, 151), (489, 151), (489, 477), (463, 485), (243, 485), (243, 271), (261, 271)), a, None, "y", "roof", .15, 3)
    f += lean(m((489, 271), (626, 271), (626, 326), (612, 326), (612, 477), (489, 477)), b, None, "y", "roof", .15, 3)
    f += lean(m((463, 477), (855, 477), (855, 545), (882, 545), (882, 593), (463, 593)), c, None, "y", "roof", .2, .7)
    f += lean(m((463, 593), (882, 593), (882, 709), (440, 709), (440, 628), (463, 628)), d, None, "y", "roof", .2, .55)
    f += lean(m(622, 709, 1021, 819), e, None, "y", "roof", .2, .55) + lean(m(622, 819, 1021, 945), h, None, "y", "roof", .2, .55)
    f += walls(-.6, 2.65, m(261, 271, 489, 482), m(463, 156, 472, 271)) + walls(-.6, 2.55, m(489, 275, 612, 477))
    f += lean(m(463, 482, 882, 593), c, -.6, "y", "ground", .4) + lean(m(463, 593, 882, 706), d, -.6, "y", "ground", .4) + walls(-.6, 2.8, m(440, 628, 463, 706))
    f += lean(m(634, 712, 1012, 819), e, -.4, "y", "ground", .4) + lean(m(634, 819, 1012, 939), h, -.4, "y", "ground", .4)
    r1, r2, shed = m(671, 338, 775, 445), m(882, 461, 977, 566), m(977, 420, 1132, 566)
    f += walls(-.6, 2.9, r1, m(626, 367, 671, 420), r2, m(855, 488, 882, 545)) + edge(box(*r1), 2.9, 3.15) + edge(box(*r2), 2.9, 3.15)
    f += lean(shed, lambda x: 3.17 - .047 * (x - shed[0]), None, "x", "roof", .12, 2) + walls(-.4, 2.85, m(978, 426, 1125, 564))
    f += lean(m(262, 493, 463, 652), t, None, "y", "roof", .15, .75)
    f += lean(m(440, 709, 622, 943), lambda x: 2.4 + .129 * x, None, "x", "roof", .15, .85)
    return f + walls(-.5, 2.3, *(m(x, y, x + 5, y + 5) for x, y in ((264, 156), (278, 630), (370, 632), (445, 820), (445, 932))))


def house_20190301():
    m, k = px(370, 855, 34.4), 34.4
    main, wing = m(524, 434, 757, 772), m(370, 647, 524, 855)
    high, low = lambda x: 4.0 - .19 * (x - main[0]), lambda x: 2.78 + .2 * (x - wing[0])
    f = lean(main, high, None, "x", "roof", .2, .6) + lean(wing, low, None, "x", "roof", .2, .6)
    f += lean((main[0], main[1] + .15, main[2] - .3, main[3] - .15), high, -.5, "x", "ground", .4) + lean((wing[0] + .3, wing[1] + .15, wing[2], wing[3] - .15), low, -.5, "x", "ground", .4)
    room = m(791, 444, 895, 547)
    f += walls(-.5, 2.9, room, m(749, 470, 791, 525)) + edge(box(*room), 2.9, 3.0)
    f += lean(m(530, 772, 746, 869), lambda y: 2.5 + .14 * ((869 - 855) / k - y), None, "y", "roof", .12, .7)
    f += lean(m((211, 666), (370, 666), (370, 855), (226, 855)), lambda x: 2.2 + .12 * (x + 159 / k), None, "x", "roof", .12, 1.2)
    return f + walls(-.4, 2.3, m(536, 852, 545, 861), m(733, 852, 742, 861)) + walls(-.4, 2.15, m(240, 678, 248, 686), m(240, 838, 248, 846))


def house_20190024():
    m, k = px(445, 478, 36.4), 36.4
    main, z = m(445, 238, 802, 478), lambda y: 4.0 - .194 * y
    f = lean(main, z, None, "y", "roof", .2, .6) + lean((main[0] + .1, main[1], main[2] - .1, main[3] - .3), z, -.5, "y", "ground", .4)
    room = m(292, 218, 401, 327)
    f += walls(-.5, 2.9, room, m(401, 240, 450, 298)) + edge(box(*room), 2.9, 3.0)
    f += lean(m(646, 478, 796, 580), lambda y: 2.9 + .214 * y, None, "y", "roof", .12, .6)
    return f + walls(-.4, 2.2, m(650, 570, 655, 575), m(787, 570, 792, 575))


def house_20150525():
    m = px(177, 585, 34.34)
    west = m((177, 194), (299, 194), (299, 237), (425, 237), (425, 310), (463, 310), (463, 515), (500, 515), (500, 585), (177, 585))
    east = m((646, 370), (780, 370), (780, 482), (770, 482), (770, 582), (579, 582), (579, 515), (646, 515))
    tower, room = m(463, 269, 646, 515), m(49, 305, 177, 463)
    f = [("ground", -.6, 3.05, west), ("ground", -.6, 3.25, east)] + walls(-.6, 3.25, tower) + walls(-1.0, 3.1, room)
    f += edge(west, 3.05, 3.65) + edge(east, 3.25, 4.25) + edge(box(*tower), 3.25, 5.25) + edge(box(*room), 3.1, 3.5)
    f += frame(m(646, 238, 780, 370), 2.85, 3.1, 7, "y") + walls(-.4, 2.85, m(769, 239, 779, 249))
    return f + frame(m(500, 515, 579, 585), 2.85, 3.1, 4, "y")


def house_20180451():
    m, k = px(400, 733, 32.2), 32.2
    old = m(318, 104, 663, 344)
    z = lambda y: 2.75 + .06 * (old[3] - y)
    f = lean(old, z, None, "y", "roof", .15, 2) + lean((old[0] + .15, old[1] + .3, old[2] - .15, old[3] - .15), z, -.5, "y", "ground", .3)
    f += [("roof", 2.45, 2.6, box(*m(335, 52, 430, 104))), ("roof", 2.85, 3.0, box(*m(643, 344, 686, 462)))] + walls(-.4, 2.45, m(336, 53, 340, 57), m(425, 53, 429, 57))
    room = m(549, 367, 643, 462)
    f += walls(-.5, 2.9, room, m(571, 340, 618, 367)) + edge(box(*room), 2.9, 3.05)
    new = m((477, 463), (903, 463), (903, 733), (797, 733), (797, 687), (757, 687), (757, 733), (655, 733), (655, 707), (620, 707), (620, 733), (400, 733), (400, 610), (477, 610))
    f += [("ground", -.6, 3.1, new)] + edge(new, 3.1, 3.25)
    f += edge(m((757, 606), (903, 606), (903, 733), (797, 733), (797, 687), (757, 687)), 3.25, 4.75)
    return f + frame(m(400, 740, 592, 791), 2.65, 2.8, 7, "y") + walls(-.4, 2.65, m(401, 786, 405, 790), m(587, 786, 591, 790))


def house_20190025():
    m, k = px(379, 657, 38.2), 38.2
    r = (585 - 379) / k
    west, east = lambda x: 3.18 - .105 * (r - x), lambda x: 3.18 - .106 * (x - r)
    f = lean(m((374, 285), (535, 285), (535, 201), (581, 201), (589, 657), (379, 657)), west, None, "x", "roof", .15, 1)
    f += lean(m((581, 201), (787, 201), (791, 412), (624, 415), (627, 657), (589, 657)), east, None, "x", "roof", .15, 1)
    f += lean(m(377, 288, 585, 655), west, -.8, "x", "ground", .3) + lean(m(585, 204, 788, 410), east, -.8, "x", "ground", .3) + lean(m(585, 410, 625, 655), east, -.8, "x", "ground", .3)
    f += walls(-.8, 2.45, m(371, 192, 585, 288)) + [("roof", 2.45, 2.65, box(*m(368, 189, 535, 285)))]
    f += [("roof", 2.55, 2.72, box(*m(140, 106, 368, 325)))] + walls(-1.0, 2.55, *(m(x, y, x + 5, y + 5) for x in (171, 332) for y in (138, 290)))
    room = m(516, 704, 632, 817)
    return f + walls(-.8, 2.9, room, m(541, 655, 602, 704)) + edge(box(*room), 2.9, 3.0)


def house_20190202_front():
    m = px(442, 697, 26.2)
    low = m((473, 323), (640, 323), (640, 537), (807, 537), (807, 695), (613, 695), (613, 548), (473, 548))
    f = [("ground", -1.4, 2.98, low)] + edge(low, 2.98, 3.2)
    for q in (m(442, 548, 613, 695), m(807, 449, 945, 614)):
        f += walls(-1.4, 5.9, q) + edge(box(*q), 5.9, 6.2)
    f += walls(-1.4, 6.2, m(668, 690, 812, 697), m(938, 614, 945, 697)) + [("roof", 5.4, 6.2, box(*m(812, 690, 938, 697)))]
    f += [("roof", 5.7, 6.0, box(*m(x, 614, x + 4, 690))) for x in (830, 855, 880, 907)]
    f += [("ground", -1.0, 3.0, m((610, 697), (700, 697), (695, 717), (628, 735), (610, 725)))]
    room = m(374, 604, 442, 692)
    f += walls(-1.0, 2.73, room) + edge(box(*room), 2.73, 2.95)
    return f + lean(m((845, 354), (945, 354), (945, 447), (803, 447), (803, 403), (830, 395), (845, 380)), lambda y: 3.1 - .15 * (y - 250 / 26.2), -1.8, "y", "ground", .3)


def house_20160837_back():
    m, k = px(1334, 610, 25), 25
    low, top = 2.3, 4.46
    f = lean(m((1226, 168), (1443, 168), (1334, 262)), lambda y: low + .574 * (442 / k - y), None, "y", "roof", .2, .5)
    f += lean(m((1226, 168), (1334, 262), (1334, 542), (1226, 475)), lambda x: top + .5 * x, None, "x", "roof", .2, .55)
    f += lean(m((1443, 168), (1334, 262), (1334, 542), (1443, 610)), lambda x: top - .495 * x, None, "x", "roof", .2, .55)
    f += lean(m((994, 475), (1226, 475), (1334, 542), (1075, 542)), lambda y: top - .806 * (y - 68 / k), None, "y", "roof", .25, .45)
    f += lean(m((994, 610), (1443, 610), (1334, 542), (1075, 542)), lambda y: low + .794 * y, None, "y", "roof", .25, .45)
    f += lean(m((994, 475), (1075, 542), (994, 610)), lambda x: low + .667 * (x + 340 / k), None, "x", "roof", .2, .55)
    f += walls(-.4, 2.6, m(1250, 273, 1419, 597), m(1020, 490, 1250, 597)) + walls(-.4, 2.45, m(1250, 192, 1256, 198), m(1413, 192, 1419, 198))
    room = m(1267, 629, 1341, 702)
    return f + walls(-.4, 3.1, room, m(1284, 597, 1320, 629)) + edge(box(*room), 3.1, 3.34)


def house_20221166():
    m, k = px(426, 898, 33.93), 33.93
    f = lean(m(309, 446, 426, 898), lambda x: 3.79 + .297 * x, None, "x", "roof", .15, .6) + lean(m(426, 446, 543, 898), lambda x: 3.79 - .297 * x, None, "x", "roof", .15, .6)
    f += lean(m(316, 453, 426, 892), lambda x: 3.79 + .297 * x, -.4, "x", "ground", .3) + lean(m(426, 453, 536, 892), lambda x: 3.79 - .297 * x, -.4, "x", "ground", .3)
    room = m(297, 933, 398, 1034)
    return f + walls(-.4, 2.9, room, m(320, 892, 374, 933)) + edge(box(*room), 2.9, 3.0)


def house_20221166_third():
    m = px(580, 1058, 33.93)
    q = m((580, 841), (707, 841), (707, 845), (798, 845), (798, 824), (936, 824), (936, 1046), (707, 1046), (707, 1058), (580, 1058))
    room = m(460, 984, 562, 1085)
    return [("ground", -.5, 3.3, q), ("upper", 3.3, 6.4, q)] + edge(q, 6.4, 7.41) + walls(-.3, 2.9, room, m(562, 1003, 580, 1051)) + edge(box(*room), 2.9, 3.15)


def house_20221088():
    m, k = px(1240, 565, 22), 22
    f = lean(m(1160, 278, 1240, 565), lambda x: 3.9 + .32 * x, None, "x", "roof", .12, .6) + lean(m(1240, 278, 1322, 565), lambda x: 3.9 - .317 * x, None, "x", "roof", .12, .6)
    f += lean(m(1173, 281, 1240, 562), lambda x: 3.9 + .32 * x, -.4, "x", "ground", .3) + lean(m(1240, 281, 1309, 562), lambda x: 3.9 - .317 * x, -.4, "x", "ground", .3)
    room = m(1152, 187, 1218, 252)
    return f + walls(-.4, 2.8, room, m(1168, 252, 1204, 281)) + edge(box(*room), 2.8, 3.0)


def house_20221088_third():
    m, k = px(1337, 645, 22), 22
    z = lambda y: 2.54 + .026 * y
    f = lean(m((1337, 528), (1575, 528), (1581, 650), (1337, 645)), z, None, "y", "roof", .14, 3) + lean(m(1341, 532, 1574, 643), z, -.5, "y", "ground", .14, 3)
    return f + [("roof", 2.33, 2.45, m((1382, 645), (1481, 645), (1481, 715), (1380, 717)))] + walls(-.4, 2.33, m(1382, 711, 1385, 714), m(1477, 711, 1480, 714))


def house_20221169():
    m = skew(315, 945, 22, 16.3)
    q = m(315, 699, 553, 945)
    r = (q[0] + q[2]) / 2
    west, east = lambda x: 3.91 - .3 * (r - x), lambda x: 3.91 - .3 * (x - r)
    a, b = (q[0], q[1], r, q[3]), (r, q[1], q[2], q[3])
    f = lean(a, west, None, "x", "roof", .12, .6) + lean(b, east, None, "x", "roof", .12, .6)
    f += lean((a[0] + .4, a[1] + .4, a[2], a[3] - .5), west, -.4, "x", "ground", .3) + lean((b[0], b[1] + .4, b[2] - .4, b[3] - .5), east, -.4, "x", "ground", .3)
    room = m(550, 735, 632, 780)
    f += walls(-.4, 2.8, room, m(534, 731, 562, 759)) + edge(box(*room), 2.8, 3.16)
    s, t = m(252, 853, 343, 917), m(354, 982, 437, 1037)
    f += lean((s[0], s[1], q[0] + .1, s[3]), lambda x: 2.65 - .07 * (q[0] - x), None, "x", "roof", .1, 1) + lean((t[0], t[1], t[2], q[1] + .1), lambda y: 2.5 - .1 * (q[1] - y), None, "y", "roof", .1, .8)
    post = lambda x, y: (x, y, x + .12, y + .12)
    return f + walls(-.4, 2.2, post(s[0] + .05, s[1] + .05), post(s[0] + .05, s[3] - .2)) + walls(-.4, 2.0, post(t[0] + .05, t[1] + .05), post(t[2] - .2, t[1] + .05))


def house_20221194():
    m = skew(383, 555, 16.97, 15.2)
    north, strip_, west, east = m(340, 286, 493, 316), m(332, 343, 436, 347), m(313, 375, 430, 420), m(383, 378, 545, 555)
    strip_ = (north[0] + .1, west[3], east[0], north[1])
    f = walls(-.7, 3.05, north, strip_, west) + walls(-.4, 2.65, east)
    f += edge(box(*north), 3.05, 4.05) + edge(box(*strip_), 3.05, 3.65) + edge(box(*west), 3.05, 5.05) + edge(box(*east), 2.65, 3.25)
    s = m(185, 588, 485, 585)
    s = (s[0], s[1], s[2], east[1])
    z = lambda y: 2.5 + .5 * (y - s[1]) / (s[3] - s[1])
    f += lean(s, z, None, "y", "roof", .1, .8) + lean((s[0] + .1, s[1] + .15, s[2] - .1, s[3]), z, -.4, "y", "ground", .1, .8)
    for room, link in ((m(116, 534, 177, 572), m(163, 550, 193, 580)), (m(522, 501, 583, 537), m(510, 497, 540, 522))):
        f += walls(-.6, 2.85, room, link) + edge(box(*room), 2.85, 3.0)
    return f


def house_20221167():
    m, k = px(809, 717, 26), 26
    top, low = 5.45, 2.95
    f = lean(m((708, 349), (811, 453), (808, 618), (711, 715)), lambda x: top + .647 * x, None, "x", "roof", .2, .5)
    f += lean(m((913, 351), (811, 453), (808, 618), (910, 717)), lambda x: top - .635 * x, None, "x", "roof", .2, .5)
    f += lean(m((708, 349), (913, 351), (811, 453)), lambda y: low + .625 * (367 / k - y), None, "y", "roof", .2, .5)
    f += lean(m((711, 715), (910, 717), (808, 618)), lambda y: low + .657 * y, None, "y", "roof", .2, .5)
    room = m(726, 259, 804, 336)
    return f + walls(-.4, 2.9, m(724, 367, 892, 705)) + walls(-.6, 2.9, room, m(743, 336, 786, 368)) + edge(box(*room), 2.9, 3.0)


def house_20221167_third():
    m = px(163, 570, 26)
    q = m((165, 256), (372, 259), (366, 570), (159, 567))
    return [("ground", -.6, 2.9, q)] + edge(q, 2.9, 3.05)


def house_20221170():
    m = skew(331, 530, 25.7, -44.8)
    main = m(331, 160, 227, 530)
    r = (main[0] + main[2]) / 2
    west, east = lambda x: 3.42 - .19 * (r - x), lambda x: 3.42 - .19 * (x - r)
    f = lean((main[0], main[1], r, main[3]), west, None, "x", "roof", .12, .9) + lean((r, main[1], main[2], main[3]), east, None, "x", "roof", .12, .9)
    f += lean((main[0] + .2, main[1], r, main[3] - .2), west, -.4, "x", "ground", .12, .9) + lean((r, main[1], main[2] - .2, main[3] - .2), east, -.4, "x", "ground", .12, .9)
    mid, wing, end = m(425, 395, 458, 616), m(570, 190, 722, 590), m(525, 533, 490, 633)
    z = lambda y: 2.82 + .035 * (y - wing[1])
    f += walls(-.5, 2.9, (main[0], mid[1], main[2], main[1])) + walls(-.5, 2.75, (mid[2], end[1], wing[0], end[3])) + lean(wing, z, None, "y", "roof", .12, 2) + lean((wing[0], wing[1] + .3, wing[2] - .2, wing[3]), z, -.6, "y", "ground", .12, 2)
    return f


def house_20170105():
    f = walls(-.5, 3.05, (.1, -8.7, 7.25, -1.6), (.1, -1.6, 4.5, -.9), (4.5, -12.9, 8.35, -8.7), (7.25, -11.1, 10.5, -5.6))
    f += [("ground", -.5, 3.05, [(.3, -8.7), (.3, -12.8), (1.93, -14.33), (4.55, -14.33), (4.55, -8.7)])]
    south, living = (10.47, -7.6, 14.67, -4.23), (10.47, -11.77, 15.5, -7.6)
    f += walls(-.5, 3.05, south, living) + rail(south, "lrt", 3.05, 4.1)
    rooms = [(.05, -6.87, 3.1, -.2), (3.1, -5.65, 6.5, -.95), (-.78, -3.45, .05, -.86), (-.5, -9.7, 3.75, -6.87), (.3, -13.52, 3.75, -9.7), (3.1, -11, 10, -5.65)]
    west, bump = (10, -11.8, 15.85, -7.6), (-1.1, -6.87, .66, -3.45)
    f += [("upper", 3.05, 6, box(*q)) for q in rooms + [west]] + [("upper", 3.05, 6.7, box(*bump)), ("roof", 6.7, 7, box(*bump))]
    f += rail(rooms[0], "t", 6, 6.6) + rail(rooms[1], "rt", 6, 6.3) + rail(rooms[2], "lbt", 6, 6.6) + rail(rooms[3], "lb", 6, 6.6) + rail(rooms[4], "lrb", 6, 6.6) + rail(rooms[5], "b", 6, 6.3) + rail(west, "lrbt", 6, 6.6)
    f += lean((9.98, -7.5, 12.1, -5.5), lambda y: 6.4 + 1.1 * (-5.5 - y), 3.05, "y", "upper", .15, .4) + [("upper", 3.05, 8.45, box(9.98, -8.3, 12.1, -7.5)), ("roof", 8.45, 8.6, box(9.98, -8.3, 12.1, -7.5))]
    f += [("roof", 2.75, 3.05, box(*q)) for q in ((3.7, -14.3, 14.95, -11.8), (3.75, -11.8, 10, -11), (-.45, -14.35, 3.7, -13.52), (-.45, -13.52, .3, -9.9))]
    f += rail((-.45, -14.35, 3.7, -9.9), "lb", 3.05, 3.55, .25) + rail((3.7, -14.6, 10.15, -14.3), "b", 2.75, 3.55, .3) + rail((10.15, -14.3, 14.95, -11.8), "rb", 3.05, 3.55, .25)
    f += frame((6.5, -5.65, 10, -4.25), 3.05, 3.3, 2)
    room = (-.14, 0, 4.4, 3.82)
    return f + walls(-.5, 3, room, (.6, -.9, 3, 0)) + rail(room, "lrbt", 3, 3.35)


def house_20160693():
    m = px(274, 1669, 26.5)
    west, east = lambda x: 5.5 - .4 * (m(406, 0, 406, 0)[0] - x), lambda x: 5.5 - .39 * (x - m(406, 0, 406, 0)[0])
    top = m(0, 1474, 0, 1474)[1]
    south, low = lambda y: 5.85 - .435 * (top - y), lambda y: 5.1 - .42 * (m(0, 1508, 0, 1508)[1] - y)
    A, B = m((274, 1474), (406, 1474), (406, 1201), (358, 1201), (358, 1162), (274, 1162)), m((406, 1474), (597, 1474), (597, 1427), (569, 1427), (569, 1264), (487, 1264), (487, 1232), (406, 1232))
    C = m((274, 1474), (518, 1474), (518, 1651), (455, 1651), (437, 1669), (381, 1669), (354, 1643), (302, 1643), (274, 1616))
    D = m((518, 1508), (630, 1508), (658, 1534), (658, 1641), (631, 1669), (521, 1669), (518, 1651))
    f = lean(A, west, None, "x", "roof", .15, .5) + lean(B, east, None, "x", "roof", .15, .5) + lean(C, south, None, "y", "roof", .15, .5) + lean(D, low, None, "y", "roof", .15, .5)
    a, b = m((285, 1474), (406, 1474), (406, 1212), (347, 1212), (347, 1173), (285, 1173)), m((406, 1474), (586, 1474), (586, 1438), (558, 1438), (558, 1275), (476, 1275), (476, 1243), (406, 1243))
    c = m((285, 1474), (518, 1474), (518, 1610), (448, 1610), (437, 1656), (381, 1656), (361, 1632), (307, 1632), (285, 1610))
    d = m((518, 1519), (626, 1519), (647, 1540), (647, 1636), (626, 1656), (530, 1656), (518, 1640))
    f += lean(a, west, -.5, "x", "ground", .3, .5) + lean(b, east, -.5, "x", "ground", .3, .5) + lean(c, south, -.5, "y", "ground", .3, .5) + lean(d, low, -.5, "y", "ground", .3, .5)
    room = m(478, 1132, 573, 1250)
    return f + walls(-.5, 3.61, room, m(484, 1250, 520, 1275)) + rail(room, "lrbt", 3.61, 3.91)


def house_20160837():
    m, k = px(1334, 610, 25), 25
    r = (610 - 396) / k
    north, south = lambda y: 7.3 - .84 * (y - r), lambda y: 7.3 - .42 * (r - y)
    f = [p for q in ((200, 225, 449, 396), (175, 320, 200, 396), (449, 320, 467, 396)) for p in lean(m(*q), north, None, "y", "roof", .2, .5)]
    f += [p for q in ((200, 396, 467, 654), (175, 396, 200, 564)) for p in lean(m(*q), south, None, "y", "roof", .2, .55)]
    f += [p for q in ((211, 239, 422, 320), (189, 320, 449, 396)) for p in lean(m(*q), north, -1.6, "y", "ground", .3, .5)]
    f += [p for q in ((189, 396, 449, 479), (219, 479, 449, 556), (219, 556, 384, 651)) for p in lean(m(*q), south, -1.2, "y", "ground", .3, .55)]
    x, y0, h = (334 - 1334) / k, (610 - 621) / k, 3.75
    while h < 6.5:
        w, y = (6.65 - h - .2) / .984, r - (7.3 - h) / .42
        f.append(("roof", h - .1, h + .4, box(x - w, y0, x + w, y)))
        h += .4
    f += walls(-.9, 2.35, m(211, 651, 519, 780)) + hips(m(199, 654, 533, 791), 2.5, .58)
    room = m(85, 656, 175, 768)
    return f + walls(-.8, 2.55, room, m(175, 690, 212, 768)) + rail(room, "lrbt", 2.55, 3.05)


def house_20170285():
    main, wing = lambda y: 7.4 - .9 * abs(y + 4.7), lambda x: 6.6 - .96 * abs(x - 3.3)
    f = lean((-1.5, -9.9, 12.9, -7.2), main, None, "y", "roof", .2, .45) + lean((-1.5, -2.2, 12.9, .5), main, None, "y", "roof", .2, .45)
    f += lean((0, -9, 12.5, -1.3), lambda y: min(5.15, main(y) - .15), 2.5, "y", "upper", .2, .45)
    h = 5.15
    while h < 7.3:
        w, e = (7.4 - h) / .9, (h - 5.15) / .95
        f.append(("roof", h, min(h + .4, 7.4), box(-1.5 + e, -4.7 - w, 12.9 - e, -4.7 + w)))
        h += .4
    f += lean((-.87, -16.2, 1.65, -5.6), wing, None, "x", "roof", .2, .45) + lean((4.95, -16.2, 7.47, -5.6), wing, None, "x", "roof", .2, .45)
    f += lean((.16, -15.65, 6.1, -9), lambda x: min(5, wing(x) - .15), 2.5, "x", "upper", .2, .45)
    h = 5
    while h < 6.5:
        w = (6.6 - h) / .96
        f.append(("roof", h, min(h + .4, 6.6), box(3.3 - w, -16.2 + h - 5, 3.3 + w, -5)))
        h += .4
    f += lean((5.1, -4, 9.6, -.7), lambda x: 6.5 - .8 * abs(x - 7.35), None, "x", "roof", .2, .45) + [("upper", 2.5, 4.7, box(5.45, -4, 9.23, -1.64))]
    f += lean((5.45, -4, 9.23, -1.64), lambda x: 6.3 - .8 * abs(x - 7.35), 4.7, "x", "upper", .2, .45)
    f += [("upper", 2.5, 2.75, box(5.45, -1.5, 9.23, .1))] + rail((5.45, -1.5, 9.23, .1), "lrt", 2.75, 3.65)
    f += walls(-.5, 2.5, (0, -9.2, 4.1, 0), (4.1, -9.1, 12.5, -1.4), (.46, -12.3, 6, -9.2), (-.06, -15.7, 1.6, -12.25), (1.6, -15.7, 6.04, -15.5), (6, -10.5, 9.2, -9.1))
    room = (0, 1.37, 4, 5.18)
    return f + walls(-.8, 2.7, room, (2.45, 0, 4.1, 1.37)) + rail(room, "lrbt", 2.7, 2.9)


def house_20100597():
    m, k = px(379, 705, 54.5), 54.5
    west = m((379, 42), (641, 42), (641, 125), (778, 125), (778, 213), (795, 213), (795, 600), (805, 600), (805, 716), (612, 716), (612, 704), (421, 704), (421, 461), (488, 461), (488, 341), (379, 341))
    mid = m((778, 191), (844, 191), (844, 257), (899, 257), (899, 279), (947, 279), (947, 622), (795, 622), (795, 213), (778, 213))
    east = m((899, 25), (1203, 25), (1203, 103), (1346, 103), (1346, 704), (947, 704), (947, 600), (899, 600))
    f = [("ground", -1.5, 3.75, west), ("ground", -1.5, 3.25, mid), ("ground", -2.6, 3.25, east)]
    f += edge(west, 3.75, 4.75, .2) + rail(m(795, 611, 947, 622), "b", 3.25, 4.1) + rail(m(834, 257, 899, 270), "t", 3.25, 4.1) + edge(east, 3.25, 4.5, .2)
    f += [("roof", 3.5, 4.1, box(*m(*q))) for q in ((352, 15, 668, 42), (352, 42, 379, 368), (379, 341, 488, 368), (393, 433, 488, 461), (393, 461, 421, 731), (421, 704, 612, 731), (612, 716, 834, 731), (805, 622, 834, 716), (641, 42, 668, 125))]
    f += [("roof", 3, 3.6, box(*m(*q))) for q in ((899, 0, 1230, 25), (1203, 25, 1230, 103), (1230, 77, 1374, 103), (1346, 103, 1374, 731), (919, 704, 1346, 731), (919, 622, 947, 704))]
    f += [("roof", 2.5, 2.9, box(*m(641, 125, 899, 191)))]
    f += [p for y in (113, 327, 474, 632) for p in walls(-1, 3.4, m(205, y - 13, 232, y + 13))] + [("roof", 3, 3.4, box(*m(203, 97, 219, 649)))]
    return f + [("roof", 3, 3.4, box(*m(219, y, e, y + 17))) for y, e in ((97, 352), (170, 352), (247, 352), (324, 352), (401, 488), (478, 393), (555, 393), (632, 393))]


def house_20140278_back():
    m = px(1232, 398, 18.8)
    f = hips(m(1106, 153, 1236, 403), 3.1, .63) + hips(m(1000, 308, 1236, 403), 3.1, .61) + hips(m(1093, 73, 1158, 163), 3.1, 1.1, step=.45)
    return f + walls(-.4, 2.95, m(1109, 155, 1232, 398), m(1003, 311, 1109, 398), m(1097, 77, 1155, 133), m(1109, 133, 1140, 155))


def kindergarten_20130548():
    m = px(793, 546, 38.08)
    f = [("roof", 2.3, 2.7, m((145, 112), (1439, 112), (1439, 455), (1521, 455), (1521, 747), (1230, 747), (1230, 948), (410, 948), (410, 887), (166, 887), (166, 795), (70, 795), (70, 405), (145, 405)))]
    f += [("roof", 2.3, 2.7, box(*m(*q))) for q in ((-294, 324, -216, 968), (-216, 897, 243, 968), (70, 795, 243, 897))]
    f += hips(m(-234, 203, 1406, 731), 3.4, .36)
    f += walls(-.4, 3.4, m(199, 220, 1391, 560), m(349, 560, 1300, 705), m(244, 672, 349, 799), m(349, 705, 1188, 806), m(490, 806, 1188, 866))
    f += walls(3.4, 4.7, m(243, 731, 251, 816), m(243, 808, 496, 816), m(488, 808, 496, 872), m(488, 864, 1183, 872), m(1175, 731, 1183, 872))
    f += walls(-.4, 3.1, m(-216, 355, 56, 897), m(81, 539, 246, 699)) + rail(m(-216, 731, 162, 897), "lrb", 3.1, 3.4) + [("roof", 2.8, 3.1, box(*m(56, 731, 162, 897)))]
    f += [("upper", 2.3, 3.4, box(*m(*q))) for q in ((-216, 213, 192, 224), (-216, 213, -205, 355))] + walls(-.4, 2.3, m(-216, 213, -190, 251), m(107, 213, 192, 220), m(56, 880, 233, 894), m(391, 882, 410, 962))
    return f + walls(-.4, 2.3, m(1508, 482, 1519, 701), m(539, 146, 807, 157), m(1132, 146, 1255, 157))


def kindergarten_20090225():
    """Written: 0.00 = 66.00, eaves +3.40, top +5.85, concrete canopies +2.30 to +2.60"""
    m = px(165, 603, 30.2)
    f = walls(-.4, 3.1, m(203, 355, 591, 560), m(203, 560, 420, 597), m(305, 178, 467, 355), m(462, 297, 591, 425), m(165, 597, 458, 610), m(235, 262, 310, 268), m(257, 310, 264, 355), m(581, 195, 591, 297))
    f += [("roof", 2.3, 2.6, box(*m(*q))) for q in ((152, 235, 203, 623), (203, 235, 305, 355), (420, 560, 603, 603), (467, 195, 581, 297))]
    return f + [("roof", 3.1, 3.25, box(*m(177, 176, 606, 623)))] + hips(m(177, 176, 606, 623), 3.4, .33)


def synagogue_20030221():
    """Written: 0.00 = 67.50, library +4.50 with a parapet of +5.00, hall +6.00 between walls of +7.00, eaves +5.70, skylight +8.15"""
    m, k = px(97, 50, 22.1), 22.1
    lib = m((159, 181), (246, 181), (306, 241), (306, 326), (246, 388), (159, 388), (97, 326), (97, 241))[::-1]
    f = [("ground", -.6, 4.5, lib)] + edge(lib, 4.5, 5)
    core = m((246, 109), (384, 109), (384, 146), (398, 146), (490, 51), (548, 109), (475, 192), (475, 312), (548, 389), (475, 461), (406, 390), (437, 338), (340, 240), (306, 240), (246, 181))
    slab = m((246, 109), (384, 109), (384, 146), (398, 146), (490, 51), (548, 109), (475, 192), (475, 312), (548, 389), (475, 461), (414, 396), (423, 388), (362, 326), (306, 326), (306, 241), (246, 181))
    f += [("ground", -.6, 3, core), ("ground", 3, 3.5, slab)] + edge(slab, 3.5, 4)
    f += walls(-.6, 6, m(475, 192, 738, 305)) + walls(-.6, 7, m(465, 189, 747, 196), m(465, 301, 747, 308)) + rail(m(475, 192, 738, 305), "lr", 6, 6.4)
    for i in range(6):
        a, b, z = i / 6, (i + 1) / 6, 6.7 - .17 * (i + .5)
        l, r = 475 + 73 * (a + b) / 2, 742 - 78 * (a + b) / 2
        for y0, y1 in ((192 - 83 * b, 192 - 83 * a), (305 + 84 * a, 305 + 84 * b)):
            f += walls(-.6, z - .25, m(l, y0, r, y1)) + [("roof", z - .25, z, box(*m(l, y0, r, y1)))]
    f += [("roof", 5.2, 5.7, box(*m(*q))) for q in ((550, 98, 660, 109), (550, 389, 660, 400))]
    f += [("ground", 6, 7, box(*m(568, 211, 643, 286)))] + [("roof", 7 + .23 * i, 7.23 + .23 * i, box(*m(568 + 7.5 * i, 211 + 7.5 * i, 643 - 7.5 * i, 286 - 7.5 * i))) for i in range(5)]
    x, y = m((738, 249))[0]
    f += [("ground", -.6, 3.5, arc(x, y, 1.75, -90, 90)), ("roof", 3.5, 4, arc(x, y, 1.75, -90, 90))]
    f += edge(m((248, 388), (306, 326), (362, 326), (423, 388), (414, 396), (475, 461), (397, 538))[::-1], 3, 4)
    return f + edge(m((375, 516), (397, 538), (419, 516), (415, 512), (397, 530), (379, 512))[::-1], -.6, 3, .15, "ground")


def kindergarten_20210596():
    """Written: 0.00 = 65.86, roof 11.75 x 17.30, eaves +3.40, ridge +5.75, 40%"""
    m = px(428, 1606, 79.2)
    f = walls(-.4, 3.15, m(428, 767, 1279, 1274), m(566, 514, 982, 767), m(982, 458, 1279, 767), m(428, 1274, 880, 1606), m(566, 316, 1113, 340), m(566, 340, 590, 514),
              m(428, 553, 460, 767), m(880, 1447, 1318, 1471), m(1255, 1376, 1279, 1447), m(880, 1582, 963, 1606))
    return f + [("roof", 3.15, 3.25, box(*m(388, 276, 1318, 1645)))] + hips(m(388, 276, 1318, 1645), 3.4, .4)


def house_20160349():
    """Written: 0.00 = 64.70, ridge +5.78, slope down to +2.90, flat roof +2.70 with a parapet of +3.70, east wing +4.72, small room +3.10 / +3.40"""
    m, k = px(123, 597, 26), 26
    s, n, e = lambda y: 5.78 + .4 * (y - 197 / k), lambda y: 4.94 + .25 * (284 / k - y), lambda x: 4.72 - .4 * (x - 277 / k)
    f = fill(m(148, 400, 275, 478), s, -.3, "y") + fill(m(123, 478, 366, 582), s, -.3, "y") + fill(m(275, 455, 366, 478), s, -.3, "y") + lean(m(123, 582, 366, 597), s, None, "y", "roof", .25, .6)
    f += fill(m(148, 329, 318, 400), n, -.3, "y") + lean(m(148, 313, 318, 329), n, None, "y", "roof", .25, .6)
    flat = m((201, 262), (225, 262), (225, 236), (329, 236), (329, 262), (400, 262), (400, 357), (318, 357), (318, 329), (201, 329))[::-1]
    f += [("ground", -.3, 2.7, flat)] + rim(m((201, 329), (201, 262), (225, 262), (225, 236), (329, 236), (329, 262), (400, 262))[::-1], 2.7, 3.7)
    f += fill(m(400, 262, 528, 455), e, -.3) + lean(m(528, 262, 544, 455), e, None, "x", "roof", .25, .6)
    f += walls(-.3, 2.7, m(366, 455, 440, 490)) + lean(m(366, 455, 544, 528), lambda y: 2.7 + .27 * (y - 69 / k), None, "y", "roof", .2, .7)
    room = m((549, 304), (645, 304), (645, 420), (590, 420), (590, 455), (549, 455))[::-1]
    return f + [("ground", -.3, 3.1, room)] + edge(room, 3.1, 3.4)


def house_20100885():
    """Written: 0.00 = 47.27, eaves +3.20, ridges +5.17 and +4.40, 40%; the south-eastern corner has no roof"""
    m = px(334, 877, 45)
    f = walls(-.4, 3, m(334, 438, 560, 877), m(560, 492, 1001, 787), m(560, 787, 766, 877)) + walls(-.4, 3.15, m(815, 838, 955, 975), m(847, 787, 917, 838))
    cx, cy = m((775, 780))[0]
    for kind, lo, hi, r in hips(m(311, 470, 1024, 900), 3.2, .4) + hips(m(311, 416, 582, 900), 3.2, .4):
        (x0, y0), (x1, y1) = r[0], r[2]
        f.append((kind, lo, hi, [(x0, y0), (cx, y0), (cx, cy), (x1, cy), (x1, y1), (x0, y1)] if x1 > cx and y0 < cy else r))
    return f


def house_20120832():
    """Written: 0.00 = 54.55, roof +3.75, parapets +4.50 that stand out 0.40 past the walls"""
    m = px(130, 1385, 60)
    wall = m((130, 247), (459, 247), (459, 195), (923, 195), (923, 640), (848, 640), (848, 878), (793, 878), (793, 1030), (848, 1030), (848, 1385), (638, 1385), (638, 1307), (457, 1307), (457, 1385),
             (130, 1385), (130, 1064), (372, 1064), (372, 1015), (422, 1015), (422, 643), (130, 643))[::-1]
    out = m((106, 222), (435, 222), (435, 171), (947, 171), (947, 664), (872, 664), (872, 902), (817, 902), (817, 1006), (872, 1006), (872, 1409), (614, 1409), (614, 1331), (481, 1331), (481, 1409),
            (106, 1409), (106, 1040), (348, 1040), (348, 991), (398, 991), (398, 667), (106, 667))[::-1]
    return [("ground", -.4, 3.75, wall)] + edge(wall, 3.75, 4.25) + edge(out, 4.25, 4.5, .6)


def house_20020378():
    """Written: eaves +3.00, ridges +5.45, +4.63 and +4.47, 50%"""
    m = px(187, 830, 60)
    f = walls(-.4, 2.8, m(187, 88, 1085, 422), m(327, 422, 860, 575), m(327, 575, 757, 612), m(860, 422, 1155, 830))
    return f + hips(m(157, 61, 1182, 450), 3, .5) + hips(m(299, 61, 1182, 645), 3, .5) + hips(m(836, 61, 1182, 860), 3, .5)


def house_20190375():
    """Written: 0.00 = 54.25, upper roof from +5.25 up to +7.75, lower roof from +3.50, flat roof +2.85 with a parapet of +3.45; the origin is a corner of the plot"""
    m, k = px(352, 354, 24), 24
    c, s = math.cos(math.radians(22.63)), math.sin(math.radians(22.63))
    there, back = lambda r: [(x * c + y * s, y * c - x * s) for x, y in r], lambda r: [(x * c - y * s, x * s + y * c) for x, y in r]
    up, y0 = lambda y: 5.25 + .347 * ((354 - 413) / k - y), there(m((697, 785)))[0][1]
    low = lambda y: 3.5 + .35 * (y - y0)
    flat = m((584, 420), (668, 420), (668, 580), (617, 580), (584, 503))[::-1]
    f = [("ground", -.6, 2.85, flat)] + edge(flat, 2.85, 3.45) + walls(-.6, 3.15, m(668, 420, 954, 580))
    for q in ((668, 420, 726, 580), (726, 485, 776, 580), (776, 420, 954, 580)):
        f += lean(m(*q), up, 3.15, "y", "upper", .25, .5)
    for q in ((662, 413, 726, 586), (726, 485, 776, 586), (776, 413, 960, 586)):
        f += lean(m(*q), up, None, "y", "roof", .25, .5)
    body = there(m((655, 580), (868, 580), (868, 618), (887, 618), (917, 691), (698, 779), (655, 684))[::-1])
    roof = there(m((607, 574), (662, 586), (917, 586), (956, 677), (697, 785))[::-1])
    return f + [(a, b, d, back(r)) for a, b, d, r in lean(body, low, -.6, "y", "ground", .25, .5) + lean(roof, low, None, "y", "roof", .25, .5)]


def house_20180542():
    """Written: 0.00 = 55.55, terraces +3.34, roof +6.42 with a parapet of +7.37, room on the roof +8.57, car port +2.60; the origin is a corner of the plot"""
    m = px(338, 44, 18)
    low = m((404, 235), (506, 235), (506, 217), (584, 217), (584, 302), (612, 302), (612, 489), (520, 489), (520, 425), (474, 425), (474, 489), (392, 489), (392, 380), (404, 380))[::-1]
    top = m((509, 244), (555, 244), (555, 260), (584, 260), (584, 302), (612, 302), (612, 489), (520, 489), (520, 425), (392, 425), (392, 380), (476, 380), (476, 350), (520, 350), (520, 302), (509, 302))[::-1]
    f = [("ground", -.5, 3.34, low)] + edge(low, 3.34, 3.67) + [("upper", 3.34, 6.42, top)] + edge(top, 6.42, 7.37)
    return f + rail(m(474, 350, 546, 397), "lrbt", 6.42, 8.57) + [("roof", 2.2, 2.6, box(*m(338, 357, 392, 489)))]


def house_20000242():
    """Written: 12.20 x 18.60, 0.00 = 65.50 above the sea, roof +3.15 with parapets +3.75 and, on the north side, +4.45, room on the
    roof +6.35 with a parapet to +6.85. The parking of 1999 was struck out in this plan of changes."""
    g, r = px(932, 1095, 35.8), px(115, 1074, 35.8)
    low = g((935, 486), (1067, 486), (1067, 430), (1190, 430), (1190, 466), (1367, 466), (1367, 772), (1212, 772), (1212, 908), (1367, 908), (1367, 1095), (1173, 1095), (1173, 1015), (947, 1015), (947, 908), (1007, 908), (1007, 752), (1073, 752), (1073, 727), (935, 727))
    top = r((117, 465), (249, 465), (249, 410), (373, 410), (373, 440), (551, 440), (551, 748), (390, 748), (390, 887), (551, 887), (551, 1074), (357, 1074), (357, 998), (132, 998), (132, 887), (192, 887), (192, 768), (262, 768), (262, 693), (117, 693))
    f = [("ground", -.5, 2.85, low), ("ground", 2.85, 3.15, top)] + edge(top, 3.15, 3.75)
    f += [("roof", 3.75, 4.45, box(*r(*q))) for q in ((117, 631, 124, 693), (117, 686, 262, 693), (185, 768, 192, 887), (132, 880, 192, 887), (132, 887, 139, 998), (132, 991, 357, 998))]
    f += [("upper", 3.15, 5.95, r((117, 465), (249, 465), (249, 408), (373, 408), (373, 585), (363, 585), (363, 553), (284, 553), (284, 631), (117, 631)))]
    up = r((117, 465), (249, 465), (249, 408), (395, 408), (395, 590), (284, 590), (284, 631), (117, 631))
    f += [("upper", 5.95, 6.35, up)] + edge(up, 6.35, 6.85)
    f += frame(r(373, 410, 551, 440), 3.15, 3.75, 5) + frame(r(117, 998, 357, 1064), 3.15, 3.75, 5)
    return f + walls(-.5, 2.85, g(1360, 430, 1367, 466)) + walls(-.5, 3.15, g(945, 1073, 960, 1088))


def cover(f):
    """The ground floor's area on the drawing: the walls that start by the ground, one over another counted once"""
    c, n = .1, set()
    for kind, lo, hi, ring in f:
        if kind == "ground" and lo < .5 < hi:
            y = min(p[1] for p in ring) // c * c + c / 2
            while y < max(p[1] for p in ring):
                xs = sorted(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]) for a, b in zip(ring, ring[1:] + ring[:1]) if (a[1] > y) != (b[1] > y))
                for a, b in zip(xs[::2], xs[1::2]):
                    n.update((round(y / c - .5), i) for i in range(round(a / c), round(b / c)))
                y += c
    return round(len(n) * c * c)


LOW = " גובה הרצפה נקבע לפי הקרקע במודל של המפה; בתוכנית כתוב {:.2f} מ׳ מעל הים."
BUILDINGS = [
    # mid: the plan's (x, y) that sits at the ITM point; turn: the plan's x axis, degrees from east. lift: 0.00 above the plan's
    # own ground at the house (site plan or section); sea: 0.00 above the sea, where the plan writes it
    {"name": "מועדון ובית כנסת", "file": "5412", "year": 1982, "area": 138, "storeys": 1, "era": "oct7", "lift": .3, "sea": 68.7,
     "mid": (7.36, 5.56), "itm": (156301.1, 609083), "turn": 44, "f": club_5412,
     "more": "השם הוא לפי ההיתר. הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. סככות ותוספות מאוחרות לא מוצגות."},
    {"name": "צרכנייה", "file": "5411", "year": 1982, "area": 138, "storeys": 1, "era": "oct7", "lift": .3, "sea": 68.7,
     "mid": (5.56, 7.36), "itm": (156326.6, 609083.3), "turn": 316, "f": shop_5411,
     "more": "השם הוא לפי ההיתר. הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות מצפון וממזרח, שאינן בתוכנית, לא מוצגות."},
    {"name": "מרפאה", "file": "54080", "year": 1983, "area": 127, "storeys": 1, "era": "oct7", "lift": .3, "sea": 68.2,
     "mid": (9.33, 5.64), "itm": (156327, 609052.9), "turn": 316, "f": clinic_54080,
     "more": "השם הוא לפי ההיתר. הצורה והגבהים הם מתוכנית ההרחבה מ-1983, שכוללת גם את המבנה הראשון מ-1982, והמיקום לפי מתאר המבנה במפת הוועדה. תוספת מאוחרת מצפון, שאינה בתוכנית, לא מוצגת."},
    {"name": "מזכירות", "file": "5413", "year": 1982, "area": 126, "storeys": 1, "era": "oct7", "lift": .3,
     "mid": (0, 0), "itm": (156301.3, 609041.4), "turn": 138.1, "f": office_5413,
     "more": "השם הוא לפי ההיתר. הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי תצלום האוויר מ-2023. הסככה שמצפון לבניין אינה מוצגת."},
    {"name": "מקלט ציבורי", "file": "5409", "year": 1982, "area": 50, "storeys": 1, "era": "oct7", "lift": .1,
     "mid": (0, 0), "itm": (156319.4, 609100.5), "turn": 139.5, "f": shelter_5409,
     "more": "השם הוא לפי ההיתר. המקלט עצמו נמצא מתחת לקרקע ואינו מוצג. המודל מראה את מה שמעל הקרקע: הגג השטוח, שני מבני המדרגות ופתח האוורור. הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי תצלום האוויר מ-2023."},
    {"name": "נשקייה", "file": "20060505", "file2": "20221371", "year": 2006, "area": None, "storeys": 1, "era": "oct7", "lift": .15,
     "mid": (1.53, 0), "itm": (156293.4, 609041.2), "turn": -41.9, "f": armoury_20060505,
     "more": "השם הוא לפי ההיתר. המקום מסומן במפה שבבקשה מ-2006, והמבנה נראה שם בתצלום האוויר מ-2023. המידות והגבהים הם מהתוכנית מ-2023 להעתקת הנשקייה למקום אחר: במקום החדש לא נראה מבנה בתצלום מ-2023. בתוכנית מ-2006 צויר מבנה גדול יותר, 4.24 על 4.74 מ׳, והוא אינו מתאים לתצלום."},
    *[{"name": "ממ״ד", "file": "20050346", "year": 2005, "area": 9, "storeys": 1, "era": "oct7", "lift": .15, "mid": (0, 0), "itm": (e, n), "turn": r, "f": room_20050346,
       "more": "חדר מוגן שנבנה ליד בניין קיים. המידות והגבהים הם מהתוכנית האחידה ל-114 חדרים כאלה ביישוב, והמיקום לפי תצלום האוויר מ-2023, ליד הסימון במפה שבתוכנית. המעבר שמחבר את החדר לבניין אינו מוצג."} for e, n, r in ROOMS],
    {"plot": 100, "file": "5559", "year": 1982, "area": 131, "storeys": 2, "era": "oct7", "lift": .8,
     "mid": (7.5, 6.2), "itm": (156476.9, 609314.8), "turn": 257.5, "f": house_5559,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. גג האגף הנמוך מצויר לפי התצלום, והוא שונה מעט מהתוכנית. תוספות מאוחרות מצפון ומדרום, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 56, "file": "6070", "year": 1985, "area": 237, "storeys": 2, "era": "oct7", "lift": 1.2, "sea": 66.7,
     "mid": (8.6, -10), "itm": (156209.9, 609121.1), "turn": 163, "f": house_6070,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות ממזרח ומצפון, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 49, "file": "5740", "year": 1983, "area": 255, "storeys": 2, "era": "oct7", "lift": 1.2, "sea": 66.5,
     "mid": (8.85, -6.7), "itm": (156210.6, 608889.4), "turn": 76, "f": house_5740,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הלוחות הסולריים שעל הגג לא מוצגים. הגג המשופע מצויר במדרגות."},
    {"plot": 48, "file": "5511", "year": 1982, "area": 167, "storeys": 1, "era": "oct7", "lift": .4, "sea": 64.1,
     "mid": (5.85, 6.95), "itm": (156184.3, 608858.3), "turn": 75, "f": house_5511,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 58, "file": "920094", "year": 1982, "area": 251, "storeys": 2, "era": "oct7", "lift": 1.1, "sea": 65.3,
     "mid": (8.95, -6.36), "itm": (156266.5, 609171.1), "turn": 78, "f": house_920094,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג שמעל המרפסת הדרומית מצויר לפי התצלום; בתוכנית המרפסת פתוחה. סככות ותוספות מאוחרות מצפון וממערב, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 103, "file": "5673", "year": 1983, "area": 181, "storeys": 1, "era": "oct7", "lift": .7, "sea": 60.3,
     "mid": (9, 10.5), "itm": (156403.7, 609235.8), "turn": 244, "f": house_5673,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות וסככות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    # by the ridge, which both photos put 2 m east of where the outline's best fit does: the west terrace, roofed later, pulls the outline
    {"plot": 65, "file": "5516", "year": 1982, "area": 212, "storeys": 1, "era": "oct7", "lift": .1, "sea": 51.5,
     "mid": (5.28, -9.93), "itm": (156474.8, 609382.2), "turn": 165, "f": house_5516,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי קו הרכס בתצלומים. קורות הפרגולה, הלוחות הסולריים ותוספות מאוחרות מצפון וממזרח, שאינן בתוכנית, לא מוצגים. הגג המשופע מצויר במדרגות."},
    {"plot": 94, "file": "5736", "year": 1983, "area": 220, "storeys": 2, "era": "oct7", "lift": 1.4, "sea": 53.0,
     "mid": (6.7, 8.55), "itm": (156645.7, 609327.7), "turn": 285, "f": house_5736,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הפרגולה לא מוצגת. הגג המשופע מצויר במדרגות. בתוכנית יש סתירה בגובה הקרקע ליד הבית: החתך מציג אותה נמוכה מזו שבתוכנית המגרש, והמודל הולך לפי החתך."},
    {"plot": 53, "file": "5528", "year": 1982, "area": 201, "storeys": 2, "era": "oct7", "lift": 0.6, "sea": 63.3,
     "mid": (10, 8.75), "itm": (156188.4, 609028.1), "turn": 78, "f": house_5528,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. קירות הגינה והסככות לא מוצגים. הגג המשופע מצויר במדרגות."},
    {"plot": 63, "file": "5592", "year": 1983, "area": 165, "storeys": 1, "era": "oct7", "lift": 0.6,
     "mid": (8.25, 9.25), "itm": (156423.5, 609332.2), "turn": 75, "f": house_5592,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. קורות הפרגולה, הסככות ותוספות מאוחרות לא מוצגות."},
    {"plot": 61, "file": "5640", "year": 1983, "area": 198, "storeys": 2, "era": "oct7", "lift": 0.7, "sea": 59.2,
     "mid": (8.25, 6.75), "itm": (156372.1, 609278.8), "turn": 57, "f": house_5640,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 67, "file": "5589", "year": 1983, "area": 201, "storeys": 2, "era": "oct7", "lift": 0.2, "sea": 46.82,
     "mid": (8.65, 8.65), "itm": (156474.1, 609448.1), "turn": 75, "f": house_5589,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הפרגולה לא מוצגת, והחצר הפנימית מוצגת פתוחה, כמו בתוכנית; בתצלום היא מקורה. הגג המשופע מצויר במדרגות."},
    {"plot": 60, "file": "5525", "year": 1982, "area": 195, "storeys": 2, "era": "oct7", "lift": 0.7, "sea": 59.0,
     "mid": (7.2, 8.75), "itm": (156343.9, 609251.8), "turn": 348, "f": house_5525,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. סככת הרכב שממזרח לבית לא מוצגת, כי בתצלום היא שונה מהתוכנית. הגג המשופע מצויר במדרגות."},
    {"plot": 95, "file": "5509", "year": 1982, "area": 189, "storeys": 2, "era": "oct7", "lift": 0.1, "sea": 52.75,
     "mid": (7.9, 6.65), "itm": (156609.4, 609336.3), "turn": 111, "f": house_5509,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הפרגולה, הקורות שסביב המרפסת והלוחות הסולריים לא מוצגים. הגג המשופע מצויר במדרגות."},
    {"plot": 54, "file": "5728", "year": 1983, "area": 196, "storeys": 2, "era": "oct7", "lift": 0.8, "sea": 64.3,
     "mid": (8.25, 6.95), "itm": (156184.4, 609062.1), "turn": 60, "f": house_5728,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. רוב הקורות החופשיות והפרגולות, וסככות מאוחרות שאינן בתוכנית, לא מוצגות."},
    {"plot": 2, "file": "5647", "year": 1983, "area": 200, "storeys": 2, "era": "oct7", "lift": 0.2, "sea": 63.5,
     "mid": (11.14, 10.93), "itm": (156369.4, 608980), "turn": 348, "f": house_5647,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. המרפסות ומדרגות החוץ לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 3, "file": "5574", "year": 1983, "area": 193, "storeys": 2, "era": "oct7", "lift": 0.7, "sea": 64.2,
     "mid": (12.04, 9.7), "itm": (156346, 608953.7), "turn": 348, "f": house_5574,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. סככות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 57, "file": "5612", "year": 1983, "area": 214, "storeys": 1, "era": "oct7", "lift": 0.5, "sea": 65,
     "mid": (9.23, 12.29), "itm": (156238.2, 609146.2), "turn": 52, "f": house_5612,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הפטיו מוצג פתוח, כמו בתוכנית; בתצלום הוא מקורה. הלוחות הסולריים והפרגולות לא מוצגים."},
    {"plot": 105, "file": "5590", "year": 1984, "area": 251, "storeys": 2, "era": "oct7", "lift": 0.3, "sea": 63.8,
     "mid": (10.62, 9.88), "itm": (156406.2, 609169.3), "turn": 256, "f": house_5590,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 83, "file": "5883", "year": 1984, "area": 208, "storeys": 1, "era": "oct7", "lift": .2,
     "mid": (9.78, 6.95), "itm": (156731.3, 609355.3), "turn": 316, "f": house_5883,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות סביב הבית, בהן אלה של ההיתר מ-1996, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 59, "file": "55260", "year": 1982, "area": 170, "storeys": 2, "era": "oct7", "lift": .5, "sea": 63,
     "mid": (5.9, 8.04), "itm": (156293.6, 609202.4), "turn": 344, "f": house_55260,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 5, "file": "910256", "year": 1991, "area": 191, "storeys": 2, "era": "oct7", "lift": 1.0, "sea": 67.5, "mid": (9.6, 6.45), "itm": (156292, 608901.7), "turn": 248, "f": house_910256,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 7, "file": "5674", "year": 1983, "area": 163, "storeys": 1, "era": "oct7", "lift": 0.6, "mid": (9.14, 6.46), "itm": (156239.5, 608849), "turn": 72, "f": house_5674,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 8, "file": "900136", "year": 1989, "area": 196, "storeys": 2, "era": "oct7", "lift": 1.1, "mid": (8, 6.56), "itm": (156212.5, 608823.7), "turn": 248, "f": house_900136,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 11, "file": "910093", "year": 1991, "area": 150, "storeys": 1, "era": "oct7", "lift": 0.3, "sea": 47.8, "mid": (9.31, 5.24), "itm": (156139.5, 608741), "turn": 252, "f": house_910093,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 12, "file": "910080", "year": 1991, "area": 144, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 48.5, "mid": (9.94, 8.75), "itm": (156115.1, 608718.9), "turn": 16, "f": house_910080,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 14, "file": "5882", "year": 1984, "area": 179, "storeys": 1, "era": "oct7", "lift": 0.6, "sea": 61, "mid": (10.7, 7.2), "itm": (156077.9, 608658.6), "turn": 348, "f": house_5882,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 15, "file": "55750", "year": 1983, "area": 151, "storeys": 1, "era": "oct7", "lift": 0.4, "sea": 61.5, "mid": (8.53, 7.95), "itm": (156084.5, 608626.7), "turn": 256, "f": house_55750,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 16, "file": "5642", "year": 1983, "area": 161, "storeys": 2, "era": "oct7", "lift": 0.4, "sea": 64.1, "mid": (6.5, 7.83), "itm": (156094.3, 608590.6), "turn": 104, "f": house_5642,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 24, "file": "930222", "year": 1993, "area": 121, "storeys": 2, "era": "oct7", "lift": 0.1, "mid": (6.35, 6.5), "itm": (156015, 608583.9), "turn": 220, "f": house_930222,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    # wait: the house on the photo bends in the middle and has no hip over the parking, so it is not this plan as drawn
    {"wait": 1, "plot": 25, "file": "5695", "year": 1983, "area": 168, "storeys": 1, "era": "oct7", "lift": 0.4, "sea": 59.5, "mid": (-8.53, 7.95), "itm": (156028.2, 608647.4), "turn": 304, "f": house_5695,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 46, "file": "950117", "year": 1995, "area": 159, "storeys": 1, "era": "oct7", "lift": 0.3, "mid": (9.82, 6.31), "itm": (156098.3, 608820.2), "turn": 76, "f": house_950117,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 79, "file": "930021", "year": 1993, "area": 210, "storeys": 1, "era": "oct7", "lift": 0.4, "mid": (9.34, 9.02), "itm": (156586.9, 609393.4), "turn": 348, "f": house_930021,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 110, "file": "980219", "year": 1998, "area": None, "storeys": 2, "era": "oct7", "lift": 0.5, "sea": 53, "mid": (6.4, 7.73), "itm": (155876, 608773.7), "turn": 284, "f": house_980219,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 111, "file": "980121", "year": 1998, "area": None, "storeys": 2, "era": "oct7", "lift": 0.3, "mid": (5.83, 7.55), "itm": (155840.1, 608762.4), "turn": 104, "f": house_980121,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי התצלום שבמפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 112, "file": "990087", "year": 1999, "area": None, "storeys": 1, "era": "oct7", "lift": 0.1, "sea": 52.8, "mid": (8.05, 4.1), "itm": (155833.7, 608781.9), "turn": 12, "f": house_990087,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 113, "file": "990099", "year": 1999, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 50.74, "mid": (8.72, 6.79), "itm": (155810.5, 608770.4), "turn": 12, "f": house_990099,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 117, "file": "990060", "year": 1999, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 51.1, "mid": (5.17, 7.98), "itm": (155736.2, 608722.9), "turn": 48, "f": house_990060,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 119, "file": "980112", "year": 1998, "area": None, "storeys": 1, "era": "oct7", "lift": 0.4, "mid": (6.53, 7.57), "itm": (155781, 608715.9), "turn": 38, "f": house_980112,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 123, "file": "970087", "year": 1997, "area": None, "storeys": 1, "era": "oct7", "lift": 0.3, "mid": (0.1, 8.65), "itm": (155854.3, 608700.4), "turn": 227.4, "f": house_970087,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי התצלום שבמפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 124, "file": "990130", "year": 1999, "area": None, "storeys": 1, "era": "oct7", "lift": 0.1, "mid": (5.93, 8.19), "itm": (155862.4, 608713.1), "turn": 228, "f": house_990130,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 125, "file": "980413", "year": 1998, "area": None, "storeys": 2, "era": "oct7", "lift": 0.2, "mid": (10.57, 12.7), "itm": (155885.4, 608689.7), "turn": 48, "f": house_980413,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי התצלום שבמפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 127, "file": "970288", "year": 1997, "area": None, "storeys": 2, "era": "oct7", "lift": 0.2, "mid": (6.47, 8.12), "itm": (155919.3, 608675.8), "turn": 44, "f": house_970288,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 131, "file": "990192", "year": 1999, "area": None, "storeys": 1, "era": "oct7", "lift": 0.4, "mid": (6.02, 7.94), "itm": (156509.3, 609491.8), "turn": 48, "f": house_990192,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 134, "file": "990116", "year": 1999, "area": None, "storeys": 2, "era": "oct7", "lift": 0.1, "mid": (7.8, 6.2), "itm": (156512.8, 609548.6), "turn": 320, "f": house_990116,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 137, "file": "990179", "year": 1999, "area": None, "storeys": 2, "era": "oct7", "lift": 0.1, "mid": (8.3, 6.14), "itm": (156484.4, 609610.1), "turn": 320, "f": house_990179,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 138, "file": "980442", "year": 1998, "area": None, "storeys": 1, "era": "oct7", "lift": 0.1, "sea": 39.55, "mid": (6.72, 8.77), "itm": (156500.3, 609625.9), "turn": 44, "f": house_980442,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 140, "file": "990061", "year": 1999, "area": None, "storeys": 1, "era": "oct7", "lift": 0.4, "sea": 38.18, "mid": (7.26, 6.99), "itm": (156430.8, 609624.2), "turn": 20, "f": house_990061,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 141, "file": "980469", "year": 1998, "area": None, "storeys": 1, "era": "oct7", "lift": 0.4, "sea": 40.1, "mid": (6.62, 8.8), "itm": (156408, 609600.6), "turn": 352, "f": house_980469,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 142, "file": "990267", "year": 1999, "area": None, "storeys": 2, "era": "oct7", "lift": 0.6, "mid": (4.9, 8.73), "itm": (156430, 609595.2), "turn": 352, "f": house_990267,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 143, "file": "980338", "year": 1998, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 41.3, "mid": (6.12, 8.18), "itm": (156429, 609559), "turn": 348, "f": house_980338,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 144, "file": "990211", "year": 1999, "area": None, "storeys": 1, "era": "oct7", "lift": 0.1, "mid": (7.42, 9.02), "itm": (156448.6, 609553.1), "turn": 168, "f": house_990211,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 145, "file": "990098", "year": 1999, "area": None, "storeys": 1, "era": "oct7", "lift": 0.3, "sea": 43, "mid": (6.31, 8.64), "itm": (156435.7, 609526.4), "turn": 348, "f": house_990098,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 148, "file": "980452", "year": 1998, "area": None, "storeys": 1, "era": "oct7", "lift": 0.4, "mid": (6.4, 8.32), "itm": (156469, 609481.2), "turn": 340, "f": house_980452,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 149, "file": "990349", "year": 1999, "area": None, "storeys": 2, "era": "oct7", "lift": 0.5, "sea": 55.45, "mid": (6.65, 6.83), "itm": (156831.9, 609327.2), "turn": 44, "f": house_990349,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 150, "file": "990009", "year": 1999, "area": None, "storeys": 2, "era": "oct7", "lift": 0.5, "sea": 55, "mid": (8.76, 6.68), "itm": (156847.8, 609340.4), "turn": 320, "f": house_990009,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 151, "file": "980067", "year": 1998, "area": None, "storeys": 2, "era": "oct7", "lift": 0.5, "sea": 54.3, "mid": (8.05, 6.41), "itm": (156896.5, 609337), "turn": 316, "f": house_980067,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 152, "file": "990117", "year": 1999, "area": None, "storeys": 1, "era": "oct7", "lift": 0.1, "sea": 54.8, "mid": (8.94, 6.61), "itm": (156880.3, 609321.6), "turn": 316, "f": house_990117,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 160, "file": "980481", "year": 1999, "area": None, "storeys": 1, "era": "oct7", "lift": 0.1, "mid": (0.07, 15.18), "itm": (156117.7, 608558), "turn": 343, "f": house_980481,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי התצלום שבמפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 161, "file": "990333", "year": 1999, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "mid": (6.07, 8.36), "itm": (156110.4, 608514.2), "turn": 344, "f": house_990333,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי התצלום שבמפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 166, "file": "980432", "year": 1998, "area": None, "storeys": 1, "era": "oct7", "lift": 0.4, "mid": (6.5, 9.05), "itm": (156085.3, 608436.2), "turn": 284, "f": house_980432,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 47, "file": "930053", "year": 1993, "area": None, "storeys": 3, "era": "oct7", "lift": 0.5, "sea": 62, "mid": (6.5, 6.5), "itm": (156159.8, 608833.9), "turn": 72, "f": house_930053,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 50, "file": "970066", "year": 1997, "area": None, "storeys": 2, "era": "oct7", "lift": 0.3, "mid": (9.9, 8.83), "itm": (156221.2, 608919.3), "turn": 74, "f": house_970066,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 91, "file": "5832", "year": 1984, "area": None, "storeys": 2, "era": "oct7", "lift": 0.9, "mid": (8.69, 7.84), "itm": (156753.5, 609303.7), "turn": 10, "f": house_5832,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 96, "file": "588900", "year": 1984, "area": None, "storeys": 2, "era": "oct7", "lift": 0.4, "sea": 52.5, "mid": (8.78, 9.12), "itm": (156573.9, 609346.8), "turn": 106, "f": house_588900,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 129, "file": "20000103", "year": 2000, "area": None, "storeys": 1, "era": "oct7", "lift": 0.5, "sea": 56.75, "mid": (7.41, 7.34), "itm": (155958.5, 608665.2), "turn": 45, "f": house_20000103,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 157, "file": "20000130", "year": 2000, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 56.5, "mid": (8.58, 5.42), "itm": (156828.8, 609264.6), "turn": 15, "f": house_20000130,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 159, "file": "20000087", "year": 2000, "area": None, "storeys": 1, "era": "oct7", "lift": 0.3, "mid": (6.5, 8.75), "itm": (156101.8, 608556.1), "turn": 345, "f": house_20000087,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 169, "file": "20000338", "year": 2000, "area": None, "storeys": 2, "era": "oct7", "lift": 0.4, "sea": 65.3, "mid": (8.75, 6.5), "itm": (156055.1, 608493.6), "turn": 318, "f": house_20000338,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 109, "file": "20010113", "year": 2001, "area": None, "storeys": 1, "era": "oct7", "lift": 0.3, "sea": 52.57, "mid": (6.35, 8.68), "itm": (155879.2, 608751.1), "turn": 98, "f": house_20010113,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 133, "file": "20020067", "year": 2002, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "mid": (7.72, 6.7), "itm": (156499.4, 609531.6), "turn": 314, "f": house_20020067,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 126, "file": "20040160", "year": 2004, "area": None, "storeys": 1, "era": "oct7", "lift": 0.1, "sea": 53.1, "mid": (6.84, 9.28), "itm": (155905.8, 608702.9), "turn": 225, "f": house_20040160,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 136, "file": "20040391", "year": 2004, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 41.05, "mid": (6.7, 8.85), "itm": (156506.5, 609580.2), "turn": 44, "f": house_20040391,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות. הגג המשופע מצויר במדרגות."},
    {"plot": 147, "file": "20101080", "year": 2010, "area": None, "storeys": 2, "era": "oct7", "lift": 0.2, "sea": 44.06, "mid": (5.86, 8.18), "itm": (156448.5, 609488.6), "turn": 172, "f": house_20101080,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 130, "file": "20101234", "year": 2010, "area": None, "storeys": 1, "era": "oct7", "lift": 0.5, "sea": 56.5, "mid": (7.47, 7.29), "itm": (155972.8, 608681.6), "turn": 46, "f": house_20101234,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 132, "file": "20121052", "year": 2012, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 44.0, "mid": (6.01, 8.22), "itm": (156523.7, 609508.6), "turn": 50, "f": house_20121052,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 135, "file": "20120708", "year": 2012, "area": None, "storeys": 1, "era": "oct7", "lift": 0.3, "sea": 41.0, "mid": (6.0, 8.41), "itm": (156487.9, 609563.9), "turn": 222, "f": house_20120708,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 162, "file": "20130681", "year": 2013, "area": None, "storeys": 1, "era": "oct7", "lift": 0.7, "sea": 65.7, "mid": (5.25, 8.75), "itm": (156130.95, 608509.6), "turn": 346, "f": house_20130681,
     "more": "הצורה והגבהים הם מתוכנית ההיתר. במפת הוועדה אין מתאר למבנה, ולכן המיקום נמדד מהתצלום שלה, בדיוק של מטר עד שניים. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 163, "file": "20120537", "year": 2012, "area": None, "storeys": 2, "era": "oct7", "lift": 0.1, "sea": 64.85, "mid": (6.0, 6.18), "itm": (156126.5, 608473.1), "turn": 164, "f": house_20120537,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 168, "file": "20110335", "year": 2011, "area": None, "storeys": 1, "era": "oct7", "lift": 0.3, "sea": 65.08, "mid": (8.0, 5.87), "itm": (156073.2, 608463.2), "turn": 314, "f": house_20110335,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. בתוכנית יש לגג שני שיפועים, ובתצלום של הוועדה ארבעה, וכך הוא מצויר, במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 107, "file": "20121026", "year": 2012, "area": None, "storeys": 1, "era": "oct7", "lift": 0.25, "sea": 53.9, "mid": (8.71, 5.99), "itm": (155909.2, 608742.7), "turn": 14, "f": house_20121026,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 128, "file": "20150504", "year": 2015, "area": None, "storeys": 2, "era": "oct7", "lift": 0.2, "sea": 55.0, "mid": (9.13, 6.15), "itm": (155934.4, 608692.1), "turn": 140, "f": house_20150504,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 6, "file": "20170595", "year": 2017, "area": None, "storeys": 1, "era": "oct7", "lift": 0.35, "sea": 67.2, "mid": (8.8, 10.63), "itm": (156266.5, 608874.9), "turn": 344, "f": house_20170595,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 64, "file": "20190260", "year": 2019, "area": None, "storeys": 2, "era": "oct7", "lift": 0.5, "sea": 52.92, "mid": (10.05, 7.16), "itm": (156448.6, 609353.4), "turn": 77, "f": house_20190260,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 64, "file": "20190260", "year": 2019, "area": None, "storeys": 1, "era": "oct7", "lift": 0.1, "sea": 51.13, "mid": (12.07, 9.57), "itm": (156402.6, 609369.2), "turn": 166, "f": house_20190260_back,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 80, "file": "20130691", "year": 2013, "area": None, "storeys": 2, "era": "oct7", "lift": 0.8, "sea": 52.6, "mid": (10.11, 6.52), "itm": (156624.3, 609385.3), "turn": 346, "f": house_20130691,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 84, "file": "20200002", "year": 2020, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 53.5, "mid": (9.58, 9.42), "itm": (156787.8, 609368.3), "turn": 316, "f": house_20200002,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 84, "file": "20200002", "year": 2020, "area": None, "storeys": 1, "era": "oct7", "lift": 0.1, "sea": 53.0, "mid": (9.82, 7.0), "itm": (156770.0, 609350.6), "turn": 319, "f": house_20200002_old,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 158, "file": "20130443", "year": 2013, "area": None, "storeys": 2, "era": "oct7", "lift": 0.2, "sea": 55.61, "mid": (6.92, 4.23), "itm": (156823.6, 609287.5), "turn": 195, "f": house_20130443,
     "more": "הצורה והגבהים הם מתוכנית ההיתר. מתאר המבנה במפת הוועדה גס, ולכן המיקום נמדד מהתצלום שלה, בדיוק של מטר עד שניים. הפרגולה מצוירת בעומק שבתצלום, גדול מזה שבתוכנית. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 66, "file": "20221146", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.15, "sea": 48.72, "mid": (5.14, 9.46), "itm": (156484.5, 609412.2), "turn": 346, "f": house_20221146,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות."},
    {"plot": 66, "file": "20221146", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.25, "sea": 48.97, "mid": (2.14, 4.08), "itm": (156457.5, 609409.8), "turn": 345, "f": house_20221146_guest,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות."},
    {"plot": 66, "file": "20221146", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.05, "sea": 47.31, "mid": (1.21, 6.48), "itm": (156442.0, 609423.6), "turn": 345, "f": house_20221146_back,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות."},
    {"plot": 26, "file": "20221145", "year": 2022, "area": None, "storeys": 2, "era": "oct7", "lift": 0, "sea": 57.86, "mid": (11.52, 7.68), "itm": (156001.8, 608666.2), "turn": 31, "f": house_20221145,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות."},
    {"plot": 26, "file": "20221145", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0, "sea": 58.51, "mid": (5.99, 6.96), "itm": (155968.1, 608624.6), "turn": 47, "f": house_20221145_back,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות."},
    {"plot": 13, "file": "20221173", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.5, "sea": 61.56, "mid": (4.62, 9.29), "itm": (156120.2, 608677.9), "turn": 343, "f": house_20221173,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות."},
    {"plot": 13, "file": "20221173", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.1, "sea": 61.12, "mid": (7.37, 2.24), "itm": (156142.7, 608666.5), "turn": 345, "f": house_20221173_back,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות."},
    {"plot": 13, "file": "20221173", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 61.01, "mid": (4.84, 0.41), "itm": (156129.7, 608668.8), "turn": 344, "f": house_20221173_store,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות."},
    {"plot": 22, "file": "20221143", "year": 2022, "area": None, "storeys": 2, "era": "oct7", "lift": 0.4, "sea": 66.06, "mid": (6.15, 7.2), "itm": (156058.5, 608538.2), "turn": 48, "f": house_20221143,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 22, "file": "20221143", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 64.17, "mid": (7.36, 4.01), "itm": (156024.5, 608501.8), "turn": 314, "f": house_20221143_third,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 90, "file": "20180725", "year": 2018, "area": None, "storeys": 1, "era": "oct7", "lift": 0.15, "sea": 56.42, "mid": (9.74, 6.73), "itm": (156801.4, 609255.0), "turn": 14, "f": house_20180725,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 90, "file": "20180725", "year": 2018, "area": None, "storeys": 1, "era": "oct7", "lift": 0.1, "sea": 57.19, "mid": (4.85, -3.57), "itm": (156809.4, 609242.6), "turn": 14, "f": house_20180725_son,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 90, "file": "20180725", "year": 2018, "area": None, "storeys": 1, "era": "oct7", "lift": -0.35, "sea": 56.55, "mid": (5.38, 3.31), "itm": (156792.7, 609241.1), "turn": 13, "f": house_20180725_store,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 92, "file": "20180700", "year": 2018, "area": None, "storeys": 2, "era": "oct7", "lift": 0.5, "sea": 54.73, "mid": (8.52, 8.67), "itm": (156717.5, 609311.8), "turn": 15, "f": house_20180700,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 92, "file": "20180700", "year": 2018, "area": None, "storeys": 1, "era": "oct7", "lift": 0.15, "sea": 55.82, "mid": (6.79, 1.61), "itm": (156702.7, 609267.6), "turn": 15, "f": house_20180700_son,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 104, "file": "20221087", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.3, "sea": 62.55, "mid": (14.26, 7.72), "itm": (156395.9, 609202.7), "turn": 343, "f": house_20221087,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 104, "file": "20221087", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.15, "sea": 62.91, "mid": (3.8, 8.5), "itm": (156429.6, 609199.0), "turn": 344, "f": house_20221087_son,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 104, "file": "20221087", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.4, "sea": 63.33, "mid": (6.84, 5.96), "itm": (156441.3, 609184.6), "turn": 344, "f": house_20221087_third,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 101, "file": "20230417", "year": 2023, "area": None, "storeys": 1, "era": "oct7", "lift": 0.3, "sea": 56.67, "mid": (7.28, 9.22), "itm": (156452.5, 609287.2), "turn": 345, "f": house_20230417,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 101, "file": "20230417", "year": 2023, "area": None, "storeys": 1, "era": "oct7", "lift": 0.4, "sea": 56.67, "mid": (8.32, 7.8), "itm": (156484.8, 609278.1), "turn": 346, "f": house_20230417_west,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 101, "file": "20230417", "year": 2023, "area": None, "storeys": 1, "era": "oct7", "lift": 0.25, "sea": 56.67, "mid": (8.33, 8.98), "itm": (156501.0, 609273.5), "turn": 346, "f": house_20230417_east,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 102, "file": "20160438", "year": 2016, "area": None, "storeys": 1, "era": "oct7", "lift": 0.25, "sea": 59.5, "mid": (16.92, 6.99), "itm": (156429.3, 609257.3), "turn": 0, "f": house_20160438,
     "more": "הצורה והגבהים הם מתוכנית ההיתר. הבית אינו מסומן במפת הוועדה, והמיקום לפי תצלום האוויר והמרחק מהבית השני במגרש, כפי שהתוכנית מראה. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 102, "file": "20160438", "year": 2016, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 59.03, "mid": (5.12, 10.89), "itm": (156460.6, 609250.1), "turn": 345, "f": house_20160438_back,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 62, "file": "20221211", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.4, "sea": 54.9, "mid": (10.63, 6.71), "itm": (156353.8, 609313.9), "turn": 346, "f": house_20221211_son,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 62, "file": "20221211", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.3, "sea": 54.25, "mid": (5.54, 5.49), "itm": (156350.9, 609329.5), "turn": 316, "f": house_20221211_third,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 78, "file": "20230245", "year": 2023, "area": None, "storeys": 2, "era": "oct7", "lift": 0.4, "sea": 51.31, "mid": (10.66, 10.11), "itm": (156554.1, 609404.7), "turn": 43, "f": house_20230245,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. פרגולות שאינן נראות בתצלום לא מוצגות."},
    {"plot": 78, "file": "20230245", "year": 2023, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 50.35, "mid": (4.575, 4.8), "itm": (156570.7, 609415.5), "turn": 44, "f": house_20230245_third,
     "more": "הצורה והגבהים הם מתוכנית ההיתר. הבית אינו מסומן במפת הוועדה, והמיקום לפי תצלום האוויר והמרחק מהבתים האחרים במגרש, כפי שהתוכנית מראה. הגג המשופע מצויר במדרגות."},
    {"plot": 78, "file": "20230245", "year": 2023, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 49.8, "mid": (9.95, 7.89), "itm": (156579.9, 609434.0), "turn": 45, "f": house_20230245_back,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. הסככות שליד הבית מוצגות לפי התוכנית."},
    {"plot": 1, "file": "20120428", "year": 2012, "area": None, "storeys": 2, "era": "oct7", "lift": 1.6, "sea": 67.12, "mid": (10.13, 10.13), "itm": (156393.9, 609005.0), "turn": 255, "f": house_20120428,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספת מתוכננת בקצה הבית, שאינה נראית בתצלום, לא מוצגת."},
    {"plot": 1, "file": "20120428", "year": 2012, "area": None, "storeys": 1, "era": "oct7", "lift": 0.1, "sea": 63.3, "mid": (7.11, 5.16), "itm": (156418.4, 608989.0), "turn": 345, "f": house_20120428_store,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה."},
    # wait: the house as built is about 2 m narrower than the plan
    {"wait": 1, "plot": 1, "file": "20120428", "year": 2012, "area": None, "storeys": 1, "era": "oct7", "lift": 0.4, "sea": 63.55, "mid": (12.09, 11.24), "itm": (156438.9, 608991.8), "turn": 345, "f": house_20120428_back,
     "more": "הצורה והגבהים הם מתוכנית ההיתר. הבית אינו מסומן במפת הוועדה, והמיקום לפי תצלום האוויר והמרחק מהבתים האחרים במגרש, כפי שהתוכנית מראה. הקירוי שבצד הבית מוצג כפרגולה, כפי שהוא נראה בתצלום."},
    {"plot": 4, "file": "20160758", "year": 2016, "area": None, "storeys": 2, "era": "oct7", "lift": 0.5, "sea": 66.47, "mid": (4.92, 8.43), "itm": (156320.5, 608927.1), "turn": 168, "f": house_20160758,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספות מאוחרות, שאינן בתוכנית, לא מוצגות."},
    {"plot": 25, "file": "20180698", "year": 2018, "area": None, "storeys": 2, "era": "oct7", "lift": -0.3, "sea": 59.24, "mid": (10.5, 3.94), "itm": (156025.0, 608640.0), "turn": 316, "f": house_20180698,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות. תוספת מתוכננת שאינה נראית בתצלום לא מוצגת."},
    {"plot": 25, "file": "20180698", "year": 2018, "area": None, "storeys": 1, "era": "oct7", "lift": 0.4, "sea": 60.4, "mid": (8.69, 9.88), "itm": (155996.2, 608618.4), "turn": 317, "f": house_20180698_son,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. הגג המשופע מצויר במדרגות."},
    {"plot": 77, "file": "20160944", "year": 2016, "area": None, "storeys": 2, "era": "oct7", "lift": 0.4, "sea": 48.59, "mid": (9.22, 10.97), "itm": (156531.6, 609427.9), "turn": 335, "f": house_20160944,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה ולפי תצלום האוויר. סככה שנוספה ליד הבית ואינה בתוכנית לא מוצגת."},
    {"plot": 97, "file": "20170208", "year": 2017, "area": None, "storeys": 2, "era": "oct7", "lift": 0.2, "sea": 51.2, "mid": (8.1, 9.56), "itm": (156539.6, 609357.8), "turn": 284, "f": house_20170208,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה ולפי תצלום האוויר. הגג המשופע מצויר במדרגות. הקצה המערבי של הבית נבנה אחרת מהתוכנית ולכן אינו מוצג."},
    {"plot": 76, "file": "20160695", "year": 2016, "area": None, "storeys": 2, "era": "oct7", "lift": 0.4, "sea": 47.15, "mid": (9.9, 8.06), "itm": (156518.6, 609460.0), "turn": 315, "f": house_20160695,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה ולפי תצלום האוויר. הגג המשופע מצויר במדרגות."},
    {"plot": 49, "file": "20180704", "year": 2018, "area": None, "storeys": 1, "era": "oct7", "lift": 0.3, "sea": 63.86, "mid": (3.71, 9.62), "itm": (156173.7, 608902.8), "turn": 346, "f": house_20180704,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה ולפי תצלום האוויר. הגג המשופע מצויר במדרגות."},
    {"plot": 2, "file": "20190309", "year": 2019, "area": None, "storeys": 1, "era": "oct7", "lift": 0.3, "sea": 63.09, "mid": (12.48, 9.54), "itm": (156412.2, 608970.3), "turn": 351, "f": house_20190309,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה ולפי תצלום האוויר. הגג המשופע מצויר במדרגות. הסככה שבתוכנית אינה מוצגת, כי בשטח נבנתה סככה אחרת."},
    {"plot": 11, "file": "20200842", "year": 2020, "area": None, "storeys": 1, "era": "oct7", "lift": 0.3, "sea": 58.95, "mid": (5.38, 5.97), "itm": (156160.8, 608737.8), "turn": 350, "f": house_20200842,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה ולפי תצלום האוויר. הגג המשופע מצויר במדרגות."},
    {"plot": 83, "file": "20180699", "year": 2018, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 51.63, "mid": (6.84, 10.97), "itm": (156763.0, 609389.2), "turn": 317, "f": house_20180699,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה ולפי תצלום האוויר. הגג המשופע מצויר במדרגות."},
    {"plot": 8, "file": "20190301", "year": 2019, "area": None, "storeys": 1, "era": "oct7", "lift": 0.1, "sea": 64.3, "mid": (5.32, 5.92), "itm": (156250.0, 608815.4), "turn": 344, "f": house_20190301,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה ולפי תצלום האוויר. הגג המשופע מצויר במדרגות."},
    {"plot": 95, "file": "20190024", "year": 2019, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 54.83, "mid": (2.8, 2.17), "itm": (156618.5, 609297.1), "turn": 16, "f": house_20190024,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה ולפי תצלום האוויר. הגג המשופע מצויר במדרגות."},
    {"plot": 114, "file": "20150525", "year": 2015, "area": None, "storeys": 1, "era": "oct7", "lift": 0.5, "sea": 51.4, "mid": (6.92, 5.69), "itm": (155802.4, 608791.6), "turn": 14, "f": house_20150525,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה ולפי תצלום האוויר."},
    {"plot": 60, "file": "20180451", "year": 2018, "area": None, "storeys": 1, "era": "oct7", "lift": 0.1, "sea": 56.64, "mid": (2.81, 15.81), "itm": (156307.2, 609259.2), "turn": 254, "f": house_20180451,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה ולפי תצלום האוויר. הגג המשופע מצויר במדרגות. המחסנים שבחצר אינם מוצגים."},
    {"plot": 50, "file": "20190025", "year": 2019, "area": None, "storeys": 1, "era": "oct7", "lift": 0.4, "sea": 64.44, "mid": (5.25, 4.03), "itm": (156184.0, 608926.7), "turn": 347, "f": house_20190025,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה ולפי תצלום האוויר. הגג המשופע מצויר במדרגות. תוספת בפינה הדרומית-מזרחית, שנראית בתצלום ואינה בתוכנית, אינה מוצגת."},
    {"plot": 107, "file": "20160837", "year": 2016, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 64.0, "mid": (-4.58, 6.52), "itm": (156454.6, 609087.7), "turn": 345, "f": house_20160837_back,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הגג המשופע מצויר במדרגות. הסככות והקרוואן שבחצר אינם מוצגים."},
    {"plot": 5, "file": "20221166", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 65.13, "mid": (-0.18, 4.66), "itm": (156329.6, 608888.5), "turn": 343, "f": house_20221166,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הגג המשופע מצויר במדרגות. הסככות והפרגולות אינן מוצגות."},
    {"plot": 5, "file": "20221166", "year": 2022, "area": None, "storeys": 2, "era": "oct7", "lift": 0.3, "sea": 64.51, "mid": (3.48, 3.05), "itm": (156335.7, 608879.8), "turn": 343, "f": house_20221166_third,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הסככות והפרגולות אינן מוצגות."},
    {"plot": 14, "file": "20221088", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.3, "sea": 61.41, "mid": (-0.43, 8.66), "itm": (156114.2, 608653.0), "turn": 345, "f": house_20221088,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הגג המשופע מצויר במדרגות. הסככות והפרגולות אינן מוצגות."},
    {"plot": 14, "file": "20221088", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.3, "sea": 61.58, "mid": (5.48, 1.0), "itm": (156121.3, 608639.4), "turn": 345, "f": house_20221088_third,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הגג המשופע מצויר במדרגות. הפרגולות והממ'ד שהתוכנית מציעה להוסיף אינם מוצגים."},
    {"plot": 16, "file": "20221169", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 63.7, "mid": (4.05, 6.83), "itm": (156133.2, 608579.3), "turn": 345, "f": house_20221169,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הגג המשופע מצויר במדרגות. המחסנים שבחצר אינם מוצגים."},
    {"plot": 57, "file": "20221194", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.4, "sea": 64.14, "mid": (-2.19, 5.95), "itm": (156198.6, 609157.9), "turn": 345, "f": house_20221194,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הגג המשופע מצויר במדרגות. הסככות והפרגולות אינן מוצגות."},
    {"plot": 67, "file": "20221167", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.2, "sea": 46.6, "mid": (-0.04, 9.04), "itm": (156437.1, 609461.4), "turn": 345.5, "f": house_20221167,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הגג המשופע מצויר במדרגות. הסככות והפרגולות אינן מוצגות."},
    {"plot": 67, "file": "20221167", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.1, "sea": 45.69, "mid": (3.94, 6.04), "itm": (156417.6, 609469.4), "turn": 345.5, "f": house_20221167_third,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הסככות והפרגולות אינן מוצגות."},
    {"plot": 3, "file": "20221170", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": 0.3, "sea": 63.38, "mid": (10.06, 2.45), "itm": (156388.0, 608937.5), "turn": 345.4, "f": house_20221170,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הגג המשופע מצויר במדרגות. הסככות והפרגולות אינן מוצגות."},
    {"plot": 52, "file": "20190202", "year": 2019, "area": None, "storeys": 1, "era": "oct7", "lift": 0.7, "sea": 64.19, "mid": (8.3, 6.41), "itm": (156195.7, 608991.6), "turn": 74, "f": house_20190202_front,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה ולפי תצלום האוויר."},
    {"plot": 93, "file": "20170105", "year": 2017, "area": None, "storeys": 2, "era": "oct7", "lift": 0.2, "sea": 54.2, "mid": (2.18, 1.92), "itm": (156693.4, 609312.8), "turn": 195, "f": house_20170105,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הגג המשופע הקטן מצויר במדרגות."},
    {"plot": 81, "file": "20160693", "year": 2016, "area": None, "storeys": 1, "era": "oct7", "lift": 0.5, "sea": 52.85, "mid": (7.25, 9.75), "itm": (156659.5, 609376), "turn": 322, "f": house_20160693,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הגג המשופע מצויר במדרגות. הסככות והפרגולות אינן מוצגות."},
    {"plot": 107, "file": "20160837", "year": 2016, "area": None, "storeys": 2, "era": "oct7", "lift": -0.3, "sea": 65.5, "mid": (-40.56, 4.4), "itm": (156419.3, 609095.0), "turn": 345, "f": house_20160837,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הגג המשופע מצויר במדרגות. הסככות והפרגולות אינן מוצגות."},
    {"plot": 51, "file": "20170285", "year": 2017, "area": None, "storeys": 2, "era": "oct7", "lift": 0.3, "sea": 65.35, "mid": (0, 0), "itm": (156207.9, 608965.3), "turn": 345.5, "f": house_20170285,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הגג המשופע מצויר במדרגות. הסככות והפרגולות אינן מוצגות."},
    {"plot": 10, "file": "20100597", "year": 2010, "area": None, "storeys": 1, "era": "oct7", "lift": 0.4, "sea": 60.0, "mid": (8.4, 6), "itm": (156164.1, 608768.5), "turn": 314, "f": house_20100597,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. המרתף אינו מוצג."},
    {"plot": 6, "file": "20140278", "year": 2014, "area": None, "storeys": 1, "era": "oct7", "lift": 0.15, "sea": 65.38, "mid": (0, 0), "itm": (156307.2, 608858.9), "turn": 345, "f": house_20140278_back,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הגג המשופע מצויר במדרגות."},
    {"name": "גן ילדים ומעון", "file": "20130548", "file2": "20200691", "year": 2014, "area": None, "storeys": 1, "era": "oct7", "lift": .15, "sea": 66.23,
     "mid": (0, 0), "itm": (156267.4, 609008.1), "turn": 346.5, "f": kindergarten_20130548,
     "more": "השם הוא לפי ההיתר. הצורה והגבהים הם מתוכנית ההיתר מ-2014 ומתוכנית ההרחבה מ-2020 (בקשה 20200691), והמיקום לפי מפת המדידה. הגג המשופע מצויר במדרגות. הפרגולה וגדרות החצר אינן מוצגות."},
    {"plot": 23, "file": "20160349", "year": 2016, "area": None, "storeys": 2, "era": "oct7", "lift": 0.1, "sea": 64.7, "mid": (15.576923076923077, 12.884615384615385), "itm": (156052.4, 608585), "turn": 45, "f": house_20160349,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הגג המשופע מצויר במדרגות. הפרגולה אינה מוצגת."},
    {"plot": 63, "file": "20120832", "year": 2013, "area": None, "storeys": 1, "era": "oct7", "lift": 0.15, "sea": 54.55, "mid": (0, 18.966666666666665), "itm": (156380.6, 609352.9), "turn": 345.5, "f": house_20120832,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הסככות והפרגולות אינן מוצגות. המחסן שבאותה תוכנית אינו מוצג."},
    {"plot": 342, "file": "20190375", "year": 2020, "area": None, "storeys": 2, "era": "oct7", "lift": 0.3, "sea": 54.25, "mid": (0, 0), "itm": (156748.33, 609162.96), "turn": 334.9, "f": house_20190375,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הגג המשופע מצויר במדרגות. הסככות והפרגולות אינן מוצגות."},
    {"plot": 361, "file": "20180542", "year": 2020, "area": None, "storeys": 2, "era": "oct7", "lift": 0.3, "sea": 55.55, "mid": (0, 0), "itm": (157003.1, 609232.95), "turn": 255.3, "f": house_20180542,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הפרגולות אינן מוצגות."},
    {"name": "בית כנסת", "file": "20030221", "year": 2003, "area": None, "storeys": 1, "era": "oct7", "lift": .65, "sea": 67.5,
     "mid": (23.03, -9), "itm": (156271.4, 609077.2), "turn": 1.6, "f": synagogue_20030221,
     "more": "השם הוא לפי ההיתר. הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי תוכנית ההעמדה שבה ולפי תצלום האוויר. הגג המשופע מצויר במדרגות."},
    {"name": "גן ילדים", "file": "20090225", "year": 2009, "area": None, "storeys": 1, "era": "oct7", "lift": .02, "sea": 66,
     "mid": (0, 0), "itm": (156333.8, 609158.3), "turn": 316.7, "f": kindergarten_20090225,
     "more": "השם הוא לפי ההיתר. הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבה. הגג המשופע מצויר במדרגות."},
    {"name": "גן ילדים", "file": "20210596", "year": 2022, "area": None, "storeys": 1, "era": "oct7", "lift": .1, "sea": 65.86,
     "mid": (5.35, 8.15), "itm": (156353.3, 609144.4), "turn": 46.7, "f": kindergarten_20210596,
     "more": "השם הוא לפי ההיתר. הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי תוכנית הפיתוח שבה ולפי תצלום האוויר. הגג המשופע מצויר במדרגות."},
    {"plot": 167, "file": "20000242", "year": 2000, "area": None, "storeys": 2, "era": "oct7", "lift": .4, "sea": 65.5,
     "mid": (12.15, 0), "itm": (156048.96, 608450.8), "turn": 225.5, "f": house_20000242,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מפת המדידה שבתוכנית הקודמת. המדרגות לגג אינן מוצגות."},
    # wait: ready from its plan but left out: the roof on the 2025 photo is wider to the south-west than the plan
    {"wait": 1, "plot": 77, "file": "20100885", "year": 2011, "area": None, "storeys": 1, "era": "oct7", "lift": .3, "sea": 47.27,
     "mid": (667 / 45, 385 / 45), "itm": (156568, 609451.2), "turn": 318, "f": house_20100885, "more": ""},
    # wait: ready from its plan but left out: the photo shows more roof to the north-west than the plan
    {"wait": 1, "plot": 76, "file": "20020378", "year": 2003, "area": None, "storeys": 1, "era": "oct7", "lift": .2, "sea": None,
     "mid": (0, 742 / 60), "itm": (156545.8, 609496.4), "turn": 318, "f": house_20020378, "more": ""},
    # wait: ready from its plan but left out: the east wing on the photos and on the outline is about 2 m wider than the plan
    {"wait": 1, "plot": 78, "file": "5607", "year": 1983, "area": 142, "storeys": 2, "era": "oct7", "lift": .7, "sea": 51.5,
     "mid": (8.5, 10.4), "itm": (156553.5, 609405.3), "turn": 314, "f": house_5607,
     "more": "הצורה והגבהים הם מתוכנית ההיתר, והמיקום לפי מתאר המבנה במפת הוועדה. מדרגות החוץ והמעקות לא מוצגים. תוספות וסככות מאוחרות, שאינן בתוכנית, לא מוצגות."},
]


# Buildings with no plan that fits what stands there (Guy, 2026-12-26: "yes, like in Be'eri"; the card says plainly that this is not from a plan).
# East, north and turn of a frame, and the parts of the roof read in it, in metres, on the Survey of Israel's photo of 2023 (GovMap): kind, x0, x1,
# y0, y1, top of the wall. F flat; X, Y a tiled gable with its ridge along x or y; H a tiled hipped roof; M, N the same as X, Y with a low slope
# (metal sheets); O a flat roof on the committee's outline itself. The walls were judged by the dark band north of the roof, about .35 m east and
# .8 m north for each metre of height (the 161 models with a plan, spread about .3), and by like houses with a plan: one storey 2.9 to 3.5.
SEEN = [
    (156128, 608443, 12, "H,-7.5,-.5,3.5,9.5,2.8 H,-4.5,5,-5.5,3.5,3 F,5,10,-1.5,6.5,2.9 X,-7.5,9.5,-9,-5.3,2.7"),   # outline 447
    (156149, 608470, -14, "H,-6.5,1.5,-10,5,3.2 H,-1.5,6.5,5,9.5,3.2 F,1.5,6.5,-1.5,5,3.1 F,6.5,11.5,-7.5,3,2.7"),   # outline 440
    (156296, 608478, 7.5, "F,-4,9,-2,4,4.5 F,-3,9,4,9.5,4.5 F,-9,-4,.5,4,3"),   # outline 439
    (156018, 608546, 41, "H,-17,-7.5,-10,-1,3"),   # outline 404
    (156018, 608546, 41, "H,.5,9.5,-1.5,6,3.1 H,1.5,8,-8,-1.5,3.1"),   # outline 399
    (156031, 608516, -43.3, "F,-6.5,4,2.5,7,3 F,-6.5,-4,-5,2.5,3 M,-4,10,-5.5,2.5,2.9"),   # outline 430
    (156141, 608542, -10.7, "F,-3,3.5,-3,2.7,2.5"),   # outline 403
    (156292, 608546, -3.2, "F,-6,6.5,-5,1.2,3.2"),   # outline 402
    (155999, 608579, -39.8, "F,-8,-1.3,-7.5,-2,2.6"),   # outline 392
    (156140, 608570, -24.5, "F,-4.5,4,-3.5,2.7,2.9"),   # outline 395
    (156455, 608585, 0, "F,-7,7.5,-2,15.5,4"),   # outline 421
    (156455, 608585, 0, "F,-5,4,-10,-2.3,3.5 F,-6,6,-16,-10,3"),   # outline 425
    (156129, 608613, -13.6, "F,-9.5,1.3,-11.5,3.3,3.3 F,-9.8,-2.9,3.3,7,3"),   # outline 382
    (156129, 608613, -13.6, "F,6,10.5,-7.2,1,3"),   # outline 383
    (156129, 608613, -13.6, "F,5,12.5,-13,-7.5,2.9 F,12.5,15.5,-11.5,-7.5,2.9"),   # outline 385
    (156541, 608655, -20.1, "F,-6.5,9,-7.8,4.5,4.8 F,-6,3,4.5,7.5,2.8"),   # outline 418
    (155904, 608686, 45, "F,-4,5.5,-3,1.9,2.7"),   # outline 360
    (156047, 608718, 14, "X,-7,.3,-5,3,2.9 X,.7,6.7,-5.2,4.4,3.2"),   # outline 349
    (156059, 608727, -16.2, "X,-2,7.5,3,10,3 X,-1.5,4,10,14.8,3 F,4,7.3,10,15.3,3"),   # outline 341
    (156135, 608677, -15.3, "F,-4,2.5,2,8.3,2.8"),   # outline 363
    (156135, 608677, -15.3, "F,9,16,-18,-14.5,2.6"),   # outline 371
    (156158, 608697, -24.7, "F,-2.5,3,-4.3,2.4,2.8"),   # outline 357
    (156453, 608693, 0, "F,-3.3,3.7,-4,4.8,4"),   # outline 416
    (156527, 608724, 0, "F,.5,4.7,-10.7,3.5,2.7"),   # outline 412
    (156527, 608724, 0, "F,-11.3,-4.7,-14.5,-6.5,2.8 F,-10.7,-4,-6.5,1.5,2.6"),   # outline 413
    (155751, 608738, -45, "H,-7,9.5,-6.5,4,3"),   # outline 335
    (155794, 608733, 45, "H,-8.5,6,-1.5,8.5,3.3 H,-7.5,3.5,-10.5,-1.5,3.3"),   # outline 340
    (155906, 608765, 14.7, "F,-6,3.5,-7.5,6,3.2 F,-3,6.5,-7.5,2.3,3.9"),   # outline 326
    (155949, 608741, 7.7, "H,-10,7.5,-16,-3,3.2"),   # outline 342
    (155976, 608745, 14.9, "H,-3,8.3,-2.5,4.5,3 H,-9.3,4.8,-6.8,2,3 F,-3,5,5,9,2.6"),   # outline 332
    (156114, 608785, -17.8, "H,-7.5,5,-5.5,6.2,3.2 H,-6.5,6,-11,-5.5,2.9"),   # outline 315
    (156150, 608743, -17.6, "F,-1.9,4,-5,4,2.6 F,-4.5,-1.9,-5,-1.1,2.6"),   # outline 336
    (156203, 608762, -14.7, "F,-10,1.5,-8,6,3.3 F,1.5,5,-7.5,0,3.3"),   # outline 327
    (156203, 608762, -14.7, "F,5.5,16.5,-2,7,3.3"),   # outline 328
    (156228, 608785, 0, "O,3.5,-3.2,6.9,6.1,4.6,4.4,-2,.4,-1,-.2,-2.3,-.2,-3.7,3.1,-4.3,2.4,-7,-6.2,-5"),   # outline 319
    (156242, 608785, 42.6, "F,1.5,8.5,-7,1.5,3.2 F,-1.5,1.5,-3.5,-.5,3 F,.5,5.5,-11.5,-7,3.2 F,8.5,12.5,-7,-3,3"),   # outline 317
    (156070, 608802, -15.1, "H,-7.5,9,-5,3.5,3"),   # outline 306
    (156080, 608825, -19.6, "H,-4,4.5,-11,5.5,3 F,-2.5,4.5,5.5,10.5,2.8"),   # outline 297
    (156121, 608848, -15.1, "F,-18,-7.8,5,11,3.1"),   # outline 281
    (156121, 608848, -15.1, "F,-3.5,4.2,-10.5,6,3.6 F,-6,-3.5,-10.5,0,2.6"),   # outline 286
    (156187, 608796, -16.3, "H,-4.5,5,-4,9,4.8 H,-6.5,6,-11.5,-4,3"),   # outline 307
    (156249, 608835, -15.5, "F,-4,4.5,-4,4,2.8"),   # outline 293
    (156284, 608837, -15.9, "F,-11.5,2.5,-7,3.3,3.5 F,-4.7,2.8,3.3,11,3.5"),   # outline 287
    (156294, 608834, 0, "O,2.7,-4.5,4,-3.5,4,5.8,-.3,4.8,-3.6,3.5,-4,1.5,-2.6,.5,-2.6,-5.8,.3"),   # outline 295
    (156147, 608872, -14.4, "F,-14,-8,10.5,14.3,2.5"),   # outline 273
    (156147, 608872, -14.4, "H,-3.5,9.5,-1,7.5,3.1 H,-9,9.5,-9.5,-.5,3.1 F,-3,2.5,5,9.8,2.9"),   # outline 276
    (156169, 608880, -11.2, "F,-4.5,4.5,-3,2.7,2.7"),   # outline 275
    (156356, 608891, -28.7, "F,-3.5,3.7,-4.2,4,2.8"),   # outline 272
    (156359, 608917, -15.2, "H,-5.5,5.5,-5.5,9,3.3 X,-10.5,-5.5,-7.5,-1,2.9 F,-13.7,-10.5,-7,-.7,2.6 F,5.5,10,-1.8,3.7,2.6 F,-4.5,5,-7.8,-5.5,2.6"),   # outline 266
    (156364, 608956, 28, "F,-4.5,3,-3,3,2.6 F,-3.2,3.2,3.2,9.2,2.7"),   # outline 256
    (156384, 608914, -45, "H,-12,6.5,-9,3,3.2 H,-4,8.5,-4,9,3.2"),   # outline 267
    (156161, 608970, -12.8, "F,-11.7,-5.5,.3,8.5,2.8"),   # outline 245
    (156161, 608970, -12.8, "H,.5,14.5,-1,6.5,3.2 H,2.5,12,-10.5,1,3.2 F,-2.5,2.5,-8.5,-1.5,2.7"),   # outline 248
    (156163, 609000, -12.4, "F,-11.5,-5,-4,8.7,3.3 F,-5,3,-6,7.5,3.3 F,-12,-6.5,-11.5,-7,2.7 F,1.5,7,-12.5,-7.5,2.7 F,-5,-1.5,-11,-6,2.9"),   # outline 234
    (156170, 609024, -15.2, "F,-3.7,3.5,-5.5,6.3,2.8"),   # outline 224
    (156424, 608974, 0, "O,3,-6.6,4.3,7.9,.7,7.2,-4,5.6,-4.3,-8,-.7"),   # outline 247
    (156146, 609069, -13.1, "M,-7.5,10.5,-5.3,5.7,3.2 F,-13,-7.5,-2,5,2.7"),   # outline 216
    (156146, 609069, -13.1, "F,5,9.7,-12.5,-6,2.6"),   # outline 220
    (156150, 609045, -13.7, "M,-6.5,11,-17,-8,3 M,-1,7.3,-8,5.3,3 F,-5,-1,-2,4,3"),   # outline 222
    (156178, 609129, -15.4, "H,-5,9,2,9,3.4 H,-6.5,9.5,-7.5,.5,3.4 F,-5,9,.5,2,3.2"),   # outline 95
    (156200, 609093, -9.9, "H,-7.5,8.5,-4,7.5,3.3 Y,-5.5,2,-9,0,3.3"),   # outline 110
    (156286, 609107, 0, "O,3.5,1.5,15.7,2.5,15.7,3.8,14.4,3.8,13.7,6.1,11.8,6.1,11.1,8.4,9.1,8.4,8.4,10.8,6.5,10.8,5.8,5.1,1.2,5.1,.2,6.5,-.8,7.5,-2.8,-3.1,-13.4,-3.8,-13.4,-6.1,-15.7,-10.7,-11.4,-5.4,-6.4,-8.7,-2.8,-8.7,-2.1,-10.4,-.8,-10.4,-.2,-5.1,4.8,-5.8,5.8,-8.1,6.8,-8.4,7.8,-7.8,7.8"),   # outline 102
    (156323, 609135, 42.2, "F,-10,16,-4.5,4.5,3.4 F,-1.5,9,-13,-4.5,3.3 F,-7,4,6.5,11,3"),   # outline 87
    (156415, 609136, -15, "H,-8.5,9.5,-5.5,4.5,3.4 H,-14,-8.5,-1.5,5,3"),   # outline 92
    (156452, 609123, -11.5, "F,-4.5,5.5,7,13,3.6 F,-7,-.5,-2,9,3.6 F,-5.5,2.5,-9.5,-2,3.6 F,2.5,7.5,-12,-7,3.6 F,-.5,5,0,6.5,2.8"),   # outline 97
    (156230, 609185, -15.2, "Y,-4.5,4,-8.5,4.2,3 F,-8,-4.5,-9.5,-5.5,2.6"),   # outline 72
    (156259, 609206, -17.4, "F,-8.5,-.9,-.5,9,2.8 F,-6.4,-1.5,-4.4,-.5,2.8"),   # outline 67
    (156439, 609159, -6.8, "F,-3.5,4.3,-7.5,7.5,3.6"),   # outline 83
    (156285, 609258, -5.2, "F,-3,3.5,-3,.5,2.6"),   # outline 57
    (156359, 609260, -11.7, "F,-3.7,3,-8.6,-3.4,2.5"),   # outline 58
    (156359, 609260, -11.7, "F,-13.5,-9.3,10.7,14,2.5"),   # outline 48
    (156445, 609227, -12.1, "F,-3.3,11,-4.5,5.5,3.3 F,5,10.5,-9,-4.5,3.3 F,10.5,14,-8,-.5,2.8 F,-9,-3.3,4.5,8.5,2.8"),   # outline 66
    (156659, 609267, -16.9, "Y,-4,4,-7,4,3"),   # outline 52
    (156658, 609280, 0, "O,2.9,1.1,4,2.7,.7,3.4,-2.3,-1.6,-4,-3.5,2.3"),   # outline 45
    (156700, 609260, 0, "F,-4.5,8.5,-19,-3.5,5"),   # outline 59
    (156686, 609250, 0, "O,2.8,-.3,5.1,3.3,5.1,3.7,-4.8,-2.9,-5.2,-3.6,4.7"),   # outline 60
    (156716, 609237, 0, "F,-2.5,4,-3.5,3.8,2.9"),   # outline 65
    (156745, 609273, 0, "O,2.9,2,5.9,2.7,5.6,3.3,-.7,.7,-1,1,-5.7,-1.9,-6,-3.3,5.2"),   # outline 191
    (156760, 609263, 12, "F,-2.5,7.5,-4.8,2.5,3.3 F,-2.2,1.3,2.5,6.5,3"),   # outline 209
    (156869, 609253, 19.3, "M,-8.8,8.7,-12.3,-5.8,3.3 F,-8.8,-1.5,-15.5,-12.3,3 F,.2,8.5,-4.9,-2.3,2.8 F,-8.7,-.5,-4.9,-2.2,2.6"),   # outline 211
    (156317, 609289, 0, "O,3,4,9.1,7,7.5,7.3,6.5,3,.2,3.3,-.5,5,-1.1,5,-2.1,3.3,-4.1,4.3,-5.1,1,-9.1,-.6,-7.8,-2.6,-7.1,-2.9,-6.4,-4.9,-5.8,-5.3,-5.1,-7.2,-4.5,-7.2,-3.5,-6.6,-3.1,-3.3,2.5,-1.9,2.8,-1.6,2.2,-1,2.2"),   # outline 34
    (156328, 609286, -9.2, "F,-3.5,1,-2.8,6.3,3.2 F,1,9.5,-4.3,9,3.3 F,-1.3,3.2,-9.7,-3,3"),   # outline 37
    (156339, 609311, -18.6, "F,-7.5,4.7,-2.8,1,2.8"),   # outline 29
    (156396, 609306, -25.9, "F,-7.5,8,-6.5,7,3.5 F,-12.8,-7.5,-.6,6,2.9 F,-1.2,7.5,-10.5,-6.5,2.9"),   # outline 27
    (156518, 609308, -5.2, "F,-6,1.5,-8,5.8,3.4 F,-15,-6,-1,6,3.4"),   # outline 26
    (156518, 609308, -5.2, "F,4.7,10,-9,-3,2.9 F,4.7,10,-14.5,-9,3"),   # outline 31
    (156550, 609320, 9.2, "H,-7,6.5,-7,1.8,3.1 Y,-1.5,2.5,0,6,3.1"),   # outline 23
    (156588, 609310, 14.5, "M,-9,7,-5,3,3 F,-7.2,-2,3,6,2.9"),   # outline 28
    (156588, 609310, 14.5, "M,-12.5,1.5,-16.2,-8.5,3"),   # outline 33
    (156588, 609310, 14.5, "F,7,10.3,11.5,14.7,2.5 F,11,14,6.5,13.5,2.6"),   # outline 22
    (156591, 609279, 12.3, "F,-8.7,-4,-6.8,6.6,3"),   # outline 44
    (156602, 609286, 0, "O,2.6,-3.6,3.1,4.3,2.1,3.7,-3.2,-4.3,-2.2"),   # outline 39
    (156631, 609287, 11.1, "F,-3,3,-3.3,2.5,2.5"),   # outline 38
    (156672, 609300, 9.9, "F,-19,-6.5,-10.8,-3,3 F,-17.5,-13,-3,-.7,2.8"),   # outline 36
    (156672, 609300, 9.9, "F,5.2,12.5,-7.5,4.2,3 F,5,12.5,4.2,8,2.8"),   # outline 30
    (156696, 609282, 9, "F,-9,9,-3,4,3 F,-9,-3.5,4,6,2.9"),   # outline 42
    (156729, 609288, 0, "O,2.8,.9,5.1,2.6,5.1,3.9,-4.1,-2.7,-5.1,-4,4.1"),   # outline 190
    (156731, 609277, 19, "F,-9.5,4.3,-8.5,-1.3,3.2 F,-13.2,-9.5,-8.5,-1.2,2.8 F,-13.5,-4,-13.5,-8.5,2.7"),   # outline 192
    (156848, 609328, 45, "F,-4.5,4,-4.3,3.3,2.6"),   # outline 202
    (156404, 609343, -14.7, "F,-6.7,6.5,-5.5,3.8,3.4"),   # outline 9
    (156505, 609348, -10.2, "H,-12,-1.5,-16.5,-3.5,3.1 F,-3,1,-16,-11,2.8"),   # outline 11
    (156510, 609332, 0, "O,2.8,-4.8,4.3,6.1,1.3,4.8,-4.3,-6.2,-1.4"),   # outline 18
    (156532, 609344, 19, "F,-2.8,2,-5,5,2.8"),   # outline 8
    (156572, 609385, -10.7, "F,-1.7,3.8,-5,1.3,2.6"),   # outline 179
    (156587, 609357, 0, "O,2.5,.8,3,2.8,2.6,3.5,-2,-2.5,-3,-3.5,2"),   # outline 5
    (156587, 609344, 15.6, "F,-1.8,5,-5,4.7,2.9"),   # outline 10
    (156803, 609339, -43.5, "H,-6.5,9.5,-12,-.8,3.2 F,-11.5,-6.5,-8,-3.3,2.7"),   # outline 199
    (156817, 609359, 42.5, "H,-7.5,8,-5,4.5,3.1 Y,-2.5,3.3,-9.5,-2,3.1"),   # outline 187
    (156817, 609359, 42.5, "Y,9,17,-13.5,.8,3.1"),   # outline 186
    (156845, 609367, -35.8, "F,-6,6,-5,6,3.2 F,-5,5,6,10.5,3"),   # outline 184
    (156415, 609400, -12.3, "F,-5,4.7,-8.5,10,3.4 F,-7.8,-5,-7,10.5,3.1"),   # outline 169
    (156415, 609400, -12.3, "F,-17,-8.5,-4.8,6,3.3"),   # outline 170
    (156436, 609392, -18.6, "F,-4,5,-7.7,8.7,3.2"),   # outline 175
    (156448, 609448, -10.7, "F,-2.3,3.8,-5,3.3,2.8"),   # outline 151
    (156618, 609424, 44.3, "H,-6.5,1.5,-8.5,5,3.1 H,-12,-6.5,-5.5,1.5,2.9 F,-6.3,0,5,8.8,2.8 F,1.5,4.5,0,9.5,2.7"),   # outline 157
    (156618, 609424, 44.3, "H,5,16.5,-3,9.5,3.1"),   # outline 153
    (156648, 609412, -45, "F,-3.6,5.2,12.5,19.5,3"),   # outline 158
    (156648, 609412, -45, "M,-6.5,6,-4,6.7,3.2 M,-6.5,8.7,-10,-4,3.2 F,6,15.3,3.2,9.5,2.9"),   # outline 162
    (156687, 609404, -40.1, "N,2.5,12.8,4,15.5,3"),   # outline 166
    (156687, 609404, -40.1, "X,-8.3,7.7,-4.7,3.9,3 F,7.7,11.3,-4.5,0,2.8"),   # outline 167
    (156721, 609394, -40.4, "H,-6.5,8,-5.5,5,3.1 Y,-5.5,-1.5,4,10.5,3 F,-.5,9.7,5.5,13.3,2.9 F,-11,-6,6,11.7,2.7"),   # outline 173
    (156420, 609456, -22.3, "F,-5,5,-8.3,5,3.1"),   # outline 148
    (156538, 609481, 37.4, "F,-14.3,-9.7,-8.7,-1.3,2.8"),   # outline 143
    (156560, 609455, -39.3, "H,-8,7.5,-8,1.5,3.1 F,-7,-2,3.5,6.3,2.9 F,-2,5.3,1.5,9,3.1 F,6.7,12.2,5.7,10.2,2.6"),   # outline 147
    (156570, 609498, 41.5, "Y,-3,3,-5.5,8,3.1 X,-3,9,-5,.8,3.1"),   # outline 137
    (156457, 609525, -13.1, "F,-7,3.7,12.3,15,2.6"),   # outline 133
    (156457, 609525, -13.1, "H,-5.5,7.5,-12,1,3.2 H,-5.5,.5,-2,5,3.2 F,2,7.5,1,5,2.9 F,-9,-5.5,6,10.7,2.6"),   # outline 134
    (156514, 609356, 9.8, "H,-6.5,6.5,-5.5,5.5,3.2"),   # outline 4
    (156547, 609488, 52.4, "H,-6.8,6.8,-7,7.2,3.3"),   # outline 140
    (155952, 608635, -37.5, "F,-2.7,3.9,-3.3,2,2.7"),   # outline 377
    (156452, 608786, 1.6, "F,-5.7,4.7,-3.7,3.2,3.5 F,-5.7,6,-9.5,-3.7,3.5 F,-5,-1.4,3.2,7,2.8"),   # outline 405
    (156538, 608820, -5.3, "F,-9.4,6.8,-9.5,9,4.7"),   # outline 301
    (156225, 608428, 2.4, "F,-11,-3,8,14.2,3 F,4.4,12,-3.6,9.1,3.2 F,4.6,13,-16,-3.6,3.2 F,-6.5,-.5,-16.5,-12.4,2.8"),   # outline 451
]


# The rest of the settlement (Guy, 2026-12-26: complete it at the level of buildings), read the same way after the whole photo was gone over, also where the
# committee's map shows nothing: about forty houses of the eastern neighbourhood and the edges, sheds, carports and rooms of about 8 square metres and up.
# More kinds: O with a height and a ring, and U, a higher part, with its bottom, top and ring. Then the outline on the committee's map, 0 when it has none,
# and "s" for a skeleton still being built on the photo, "t" for a roof under trees, taken from the committee's outline.
# Left out: outlines where nothing stands on the photo, shade cloth, pergolas, pools, tents, containers and vehicles, greenhouses in the fields, bare
# foundations and the walls of utility yards. The small shelters by the roads and the buildings at the gate are in (Guy, 2026-12-26: part of the debrief).
SEEN_MORE = [
    (156437, 608994, -13.3, "O,2.9,-8.5,11.7,3.7,11.7,3.7,1,11.4,1,11.4,-10.7,-8.5,-10.7 U,2.9,5.6,-8.5,11.7,3.7,11.7,3.7,1,11.4,1,11.4,-10.7,-8.5,-10.7", 0),
    (155763, 608812, 13.3, "H,-9.7,9.6,-5.8,5.7,3 O,2.7,-10,-5.6,0.7,-5.8,7.6,-5.8,7.6,-10.4,-10,-10.4 F,0.1,6.9,6.4,11.3,2.7", 0),
    (156929, 609212, 35.1, "O,3.8,-.7,10.5,6.1,10.5,6.1,-9.6,-7.4,-9.6,-7.4,6.9,-.7,6.9", 0),
    (156869, 609194, 0.4, "O,3.8,-6.6,6.8,0.1,6.8,0.1,5.7,6.2,5.7,6.2,-10.3,-6.6,-10.3 F,-4.9,7,7.1,10.3,2.8", 0),
    (156865, 609084, 1.1, "O,3.3,-6.1,9.9,6.1,9.9,6.1,-.2,5.8,-1.3,5.8,-5.5,5.8,-9.9,-1.1,-9.9,-1.4,-9.2,-6.1,-9.2,-6.1,2 U,3.3,6.4,-6.1,9.9,5.8,9.9,5.8,2,-6.1,2", 0),
    (156970, 609315, -12.3, "O,3.4,-4.8,6.5,8.3,6.5,8.3,-1.1,6.4,-1.1,6.4,-6.2,-8.3,-6.2,-8.3,0.4,-4.8,0.4,-4.8,1.6 U,3.4,4.2,-8.3,-.2,-3,-.4,6.4,-.4,6.4,-6.2,-8.3,-6.2", 0),
    (156908, 609306, -13, "O,4,-7.9,8.3,1.8,8.3,1.8,6.9,7,6.9,7,-8.6,-2,-8.6,-2,-4.8,-7.9,-4.8", 0),
    (156966, 609291, -13.1, "O,3.2,-6.1,7.6,6.7,7.6,6.7,-3.6,5.2,-3.6,5.2,-7.8,-6.1,-7.8 U,3.2,4,-5.6,7.6,6.7,7.6,6.7,3,-5.6,3 U,3.2,4.1,-6.7,-3.7,5.2,-3.7,5.2,-7.8,-6.7,-7.8", 0),
    (156998, 609282, -25.3, "O,3.5,-5.2,8.3,5.7,8.3,5.7,0.5,5.7,-7.5,-6,-7.5,-6,1.1,-6.7,1.1,-6.7,6 U,3.5,4.1,-6.1,0.8,5.9,0.8,5.9,-7.5,-6.1,-7.5", 0),
    (156980, 609209, -15.3, "O,3.6,-8.4,7.9,7.7,7.9,7.9,2.9,7.9,-7.8,-2,-7.8,-2,-3,-8.3,-3,-8.4,1.9", 0),
    (156833, 609192, 0.9, "O,4.2,-6,8,6.1,8,6.1,-8.1,-5.8,-8.1,-5.9,-1.4,-6,3.1", 0),
    (156812, 609153, 0.4, "O,3.3,-6.4,8.3,6.3,8.3,6.3,-8.2,-3.4,-8.2,-3.4,-3.8,-6.4,-3.8 U,3.3,6.2,-4,6.9,4.2,6.9,4.2,-1.2,-4,-1.2", 0),
    (156961, 609147, 35.3, "O,3.6,-7.7,7.1,-2.4,7.1,-2.4,0.7,-.6,0.7,-.6,8.7,6.1,8.7,6.1,0.7,6.1,-7.6,-.8,-7.5,-7.9,-7.5,-7.7,-1.3 U,3.6,4.6,1,-1.8,5.6,-1.8,5.6,-6,1,-6", 0),
    (156759, 609128, -0.9, "O,3.4,-7.9,6.1,-1.8,6.1,7.8,6.1,7.8,-5,-1,-5,-1,-6.2,-7.9,-6.2,-7.9,1.4", 0),
    (156768, 609094, 33.5, "X,-8.2,8.1,-6.2,6.1,3.2", 0),
    (156780, 609080, -42.3, "O,3.2,-5.9,8.7,5.2,8.7,6.6,4.5,6.6,-7.8,-5.9,-7.8 U,3.2,6.3,-5.9,8.7,5.2,8.7,6.6,4.5,6.6,-7.8,-5.9,-7.8", 0),
    (155766, 608791, 14.8, "O,2.9,-9.6,3.5,-5.3,3.5,-4.9,2.5,0.2,2.5,0.2,6.5,8.5,6.5,8.5,-6,0.8,-6,-9.6,-6 U,2.9,5.7,-9.6,3.5,-5.3,3.5,-4.9,2.5,0.2,2.5,0.2,6.5,8.5,6.5,8.5,-6,0.8,-6,-9.6,-6", 0),
    (155820, 608703, -42.3, "O,3.3,-7.2,2.3,-7.4,5.8,8.2,5.8,8.1,0.8,8.1,-6.9,2.6,-7,-7.1,-7,-7.2,-4 U,3.3,6.2,-7.6,1.5,-7.6,5.8,8.3,5.8,8.3,1.5", 0),
    (156072, 608510, -39.9, "H,-10.4,6.8,-6.6,3.5,3.6 F,-1.1,7.4,6.3,10.4,2.8", 432),
    (157017, 609322, -9, "O,3.3,-6.4,5.4,7,5.4,8.3,1.3,8.3,-5.6,2.1,-5.6,-7.7,-5.6,-7.7,1.7,-6.4,1.7 U,3.3,4.3,2.2,5.5,7,5.5,7,-1.3,2.2,-1.3", 0),
    (156947, 609294, -13.8, "O,3.3,-5.8,6.3,6.3,6.3,6.3,-6.5,-2.3,-6.5,-6.6,-6.5,-6.6,-1.5,-5.8,0 U,3.3,6.4,-2.7,6.3,6.3,6.3,6.3,0.9,-2.7,0.9", 0),
    (156896, 609266, -13.7, "H,-6.9,6.8,-6.6,6.1,3.2", 207),
    (157029, 609264, 43.9, "O,3.6,7.2,5.3,7.2,2,4.1,2,4.1,-1.8,6.2,-1.8,6.2,-6.4,-1.7,-6.4,-8.4,-4.5,-8.4,5.2,-2.2,5.3", 0),
    (157041, 609249, 34, "O,3.2,-9.1,2.8,-5,5,1,4.9,7.2,4.9,7.2,-5.3,-5.8,-5.3,-7.3,-4.8,-9.1,-2.7 U,3.2,6.2,1,5.1,7.2,5.1,7.2,-5.3,-6.4,-5.3,-6.4,0.5", 0),
    (157047, 609232, 14.4, "O,3.8,-8.1,4.1,-3.5,4.1,-3.5,6,3.1,6,3.1,3.4,7.7,3.4,7.7,-4.8,-1.8,-4.8,-8.1,-4.8", 0),
    (157050, 609213, 1, "O,3.3,-7.3,6.1,2.7,6.1,2.7,5.3,7.6,5.3,7.6,-4,3.8,-4,3.8,-6.1,-6.3,-6.1,-6.3,1.6,-7.3,1.6 U,3.3,5.6,-7.1,6.1,2.7,6.1,2.7,5.3,7.6,5.3,7.6,-.3,-7.1,-.3", 0),
    (156815, 609191, -0.2, "O,3.6,-6.3,5.4,0.9,5.4,0.9,6.9,6.2,6.9,6.2,-7.1,-3.8,-7.1,-3.8,-.8,-6.3,-.8 U,3.6,6.3,-6.3,5.4,0.8,5.4,0.8,-.5,-6.3,-.5", 0),
    (157048, 609189, -16, "O,3.2,-7.7,5.4,7.3,5.4,7.3,2.2,7.3,-5.3,-3.9,-5.3,-3.9,-3.9,-7.7,-3.9 U,3.2,4.4,-4.2,2.3,7.2,2.3,7.2,-5.3,-4.2,-5.3", 0),
    (156796, 609188, 29.8, "O,3.1,-5.1,7.3,-1.2,7.3,-1.2,3.8,5.4,3.8,5.4,6.3,6.8,6.3,6.8,-8.2,-5.1,-8.2 U,3.1,6,-5.1,7.3,-1.2,7.3,-1.2,3.8,5.4,3.8,5.4,6.3,6.8,6.3,6.8,-8.2,-5.1,-8.2", 0, "s"),
    (156884, 609157, 0.4, "O,3.2,-6.2,5.6,-.2,5.6,-.2,7.5,6.4,7.5,6.4,-5.2,1.4,-5.2,-.6,-7.5,-6.2,-7.5 U,3.2,6.2,-6.2,5.6,-.2,5.6,-.2,7.5,6.4,7.5,6.4,-5,-6.2,-5", 0),
    (157034, 609155, -40.9, "O,3.2,-6.3,5,0.7,5,2,6,5.9,6,5.9,-6,-6.3,-6 U,3.2,6.2,-6.3,5,0.7,5,2,6,5.9,6,5.9,-6,-6.3,-6", 0),
    (157005, 609133, 38.3, "O,4.6,5.8,6.6,5.8,-5.7,-5.7,-5.7,-5.7,5.3,0.7,5.3,0.7,6.6", 0),
    (156909, 609123, -1.9, "O,3.8,-6.2,8.7,1.5,8.7,1.5,-.1,6.5,-.1,6.5,-8.3,-6.2,-8.3", 0),
    (156990, 609122, 39.5, "O,4,3.4,8.2,3.4,-2.2,5.8,-2.2,5.8,-6.9,-5.8,-6.9,-5.8,-1.9,-5.8,8.2", 0),
    (156761, 609110, 10.2, "O,3.2,-6.8,6,8.2,6,8.2,-.4,6.1,-.4,6.1,-4.8,-.2,-4.8,-.2,-6.4,-6.7,-6.4,-6.8,-.5 U,3.2,6.1,-7.2,6,8.2,6,8.2,-.4,-7.2,-.4", 0),
    (156803, 609106, 32.4, "Y,-5.1,6.8,-6.9,5.9,3 O,2.8,-5.9,8,0.6,8,0.6,6.2,-5.1,6.2", 0),
    (156136, 609100, -12.6, "O,3.2,1.1,9.5,4.4,9.5,4.4,5.2,6.2,5.2,6.2,2.9,6.2,-7.7,-5.5,-7.7,-5.5,0.1,-1.7,0.1,-1.7,5.1,1.1,5.1", 107),
    (156938, 609087, 14.1, "O,4,-6.7,8.4,0.6,8.4,0.6,6.9,5.6,6.9,5.6,-6.2,-.6,-6.2,-.6,-6.8,-6.7,-6.8", 0),
    (156829, 609079, 26.3, "O,3.4,-7.8,5.1,-2.6,5,6.3,5,6.3,-9.5,1.8,-9.5,1.8,-5.7,-4.8,-5.7", 0),
    (156817, 609064, -45, "O,3.2,-6.4,6.3,7.5,6.3,7.5,-4.9,-8.7,-4.9,-8.7,-.6,-6.4,-.6 U,3.2,5.8,-4.7,2.7,5.1,2.7,5.1,-3.5,-4.7,-3.5", 0),
    (155834, 608758, 14, "O,2.8,-6,9,0.4,9,0.4,-1.7,7.6,-1.7,7.6,-6.2,3.7,-6.2,3.7,-7.6,-5.7,-7.6,-6,1.1", 0),
    (156017, 608733, 15.2, "O,2.9,-6.8,4.1,1.3,4.1,1.7,5.7,6,5.7,6,-5.4,-6.8,-5.4,-6.8,0.6 U,2.9,5.4,-6.8,4.1,1.3,4.1,1.7,5.7,6,5.7,6,-5.4,-6.8,-5.4,-6.8,0.6", 0),
    (155982, 608723, 13.7, "H,-7.2,5.1,-4.5,4.7,3 F,5.4,8.2,-1.1,2.1,2.7", 0),
    (156295, 608574, -0, "F,-4.9,4.8,-7.5,7.5,3.5", 394),
    (156733, 609411, -39.3, "H,-7.2,5.6,-3,3.3,2.9", 0),
    (156498, 609313, -15.8, "F,-3.9,4.1,-4.5,4.7,3.2", 0),
    (156690, 609266, 14.5, "O,2.9,-2.1,7.5,3.6,7.5,3.6,-1.1,3.6,-7.2,-5.3,-7.2,-5.3,-.7,-2.1,-.7", 49),
    (156868, 609264, 14.6, "O,3.3,-7.2,2.5,-4.9,2.5,-4.9,5.3,2.2,5.3,2.2,1.9,4.7,1.9,4.7,4.1,7.1,4.1,7.1,-4,-7.2,-4 U,3.3,4,-4.6,5.3,2.1,5.3,2.1,1.6,-4.6,1.6 X,-5,2.8,-3.2,1.2,4", 208),
    (156855, 609235, 16.6, "F,-4.6,4.6,-5.1,5.1,3.5", 0),
    (156243, 609206, -16.9, "H,-3.9,4.3,-.6,5.7,3.2 H,-5.7,7.1,-4.6,0.4,3.2", 0),
    (156347, 609093, -38.4, "O,3,-6.1,-3,-6.1,1.3,-3.3,2.2,-3.3,4.2,4.8,4.2,5.3,3.1,5.3,-2.9,4.4,-3.1,0.7,-3", 113, "t"),
    (155837, 608772, 15.4, "F,-11.5,11.4,-1.4,1.4,2.6", 325),
    (155946, 608751, 10.1, "O,3,-5.1,6.2,1,6.2,1,2.8,4.8,2.8,4.8,-.9,7.4,-.9,7.4,-4.5,-7.9,-4.5,-7.9,0.3,-5.1,1.2 U,3,6.4,-5,6.2,1,6.2,1,2.8,4.8,2.8,4.8,-.9,7.3,-.9,7.3,-4.1,-2,-4.2,-6.9,-4.2,-6.9,0", 330),
    (156399, 608730, -0, "F,-3.4,3.4,-5.6,5.7,3.5", 411),
    (156290, 608713, -0, "F,-5.2,5.2,-3.8,3.7,3", 351),
    (156238, 608447, 0.6, "O,4,-3.4,9.3,2.3,9.3,2.3,-5.8,3.5,-5.8,3.5,-9.3,-3.4,-9.3", 0),
    (156480, 609723, 18.4, "F,-1.8,1.9,-.8,1,2.4", 0),
    (156512, 609628, 40.6, "F,-3,3,-1.8,2.3,2.6", 0),
    (156482, 609624, 44, "F,-2.9,3,-2.4,2.5,2.6", 0),
    (156417, 609618, 18, "F,-2.4,2.4,-3,3,2.6", 0),
    (156497, 609617, -44.2, "F,-5.3,4.9,-1.9,1.2,2.6", 117),
    (156395, 609614, -13.8, "F,-2.6,2.6,-1.8,1.8,2.6", 119),
    (156419, 609608, -14, "F,-1.9,1.9,-1.9,1.9,2.6", 121),
    (156391, 609599, -11.9, "F,-2.2,2.1,-3,3.2,2.6", 123),
    (156398, 609591, -6.5, "F,-2.2,2.2,-2.6,2.7,2.9", 0),
    (156506, 609566, 43.1, "F,-1.2,1.3,-1.4,1.6,2.4", 0),
    (156504, 609561, -44.5, "F,-2.3,1.9,-2,2.2,2.6", 0),
    (156438, 609544, -24, "F,-2.8,2.8,-1.9,1.9,2.6", 0),
    (156449, 609521, -13.9, "F,-1.5,1.2,-3.9,3.9,2.8", 0),
    (156414, 609518, -12.8, "F,-4.9,4.7,-2.3,2.2,2.6", 0),
    (156448, 609512, -14, "F,-3.5,3.5,-3.1,3.1,2.6", 0),
    (156512, 609500, 38.9, "F,-1.7,1.6,-3.6,3.5,2.6", 0),
    (156522, 609490, -43.5, "F,-1.8,1.9,-1.6,1.6,2.6", 0),
    (156428, 609485, -16, "F,-1.3,1.3,-1.7,1.7,2.6", 0),
    (156523, 609479, 40, "F,-1,1,-2.3,2.3,2.6", 0),
    (156450, 609474, -12, "F,-3,3,-1.7,1.7,2.6", 0),
    (156530, 609462, -42.1, "F,-3.1,2.9,-1.3,1.6,2.6", 146),
    (156633, 609434, 43.2, "F,-1.6,1.6,-1.2,1.3,3.1", 0),
    (156431, 609432, -22, "F,-3.2,3.2,-1.4,1.4,2.6", 0),
    (156629, 609420, 34, "F,-2.4,2.4,-2.7,2.7,2.6", 160),
    (156653, 609419, -40, "F,-2,2,-1.4,1.4,2.6", 0),
    (156610, 609412, 43, "F,-1.6,1.3,-1.8,2,2.4", 165),
    (156599, 609410, -24, "F,-2.6,2.6,-2.5,2.5,2.6", 0),
    (156597, 609402, -12, "F,-2.7,2.7,-1.7,2.1,2.6", 0),
    (156626, 609401, -38, "F,-5,5,-1.8,1.8,2.6", 0),
    (156505, 609393, -42.7, "F,-.8,0.7,-2.2,2.4,2.4", 0),
    (156480, 609393, -6.8, "F,-2.3,2.2,-1.2,1.7,3.1", 0),
    (156427, 609386, -26, "F,-2.7,2.7,-1.8,1.8,2.6", 178),
    (156835, 609384, 42, "F,-2.3,2.3,-1.9,1.9,2.6", 0),
    (156832, 609380, -36, "F,-2.4,2.4,-2.9,2.9,2.6", 182),
    (156841, 609378, -34, "F,-1.7,1.7,-2.3,2.3,2.6", 0),
    (156519, 609374, -41.1, "F,-1.7,1.5,-1.7,1.9,2.3", 0),
    (156832, 609372, -40.7, "O,3,-2.7,2.5,3.6,2.5,3.6,-1.6,-3.8,-1.6", 186),
    (156721, 609362, -45, "F,-2.1,1.9,-3.6,3.5,2.7", 188),
    (156396, 609355, -13.5, "F,-3,2.6,-1,1.3,2.5", 0),
    (156513, 609348, 6.9, "F,-2.3,2.2,-1.5,1.4,2.8", 0),
    (156741, 609347, 42, "F,-1.9,2.1,-1.7,1.8,2.7", 0),
    (156755, 609346, -44.2, "X,-4.3,4.3,-2.8,2.9,2.8", 0),
    (156802, 609343, 44, "F,-1.5,1.5,-1.9,1.9,2.6", 198),
    (156546, 609340, 26, "F,-1.8,1.8,-1.6,1.6,2.6", 0),
    (156568, 609338, 12, "F,-2.3,2.3,-1.6,1.6,2.9", 0),
    (156806, 609338, -42, "F,-2.5,2.5,-2.1,2.1,2.6", 0),
    (156765, 609338, -44.2, "X,-4.3,4.3,-2.8,2.9,2.8", 0),
    (156882, 609333, -41.6, "F,-3.1,3.7,-1.5,1.6,2.6", 201),
    (156575, 609330, 30, "F,-2.7,2.7,-1.5,1.5,2.6", 0),
    (156362, 609327, -34, "F,-1.4,1.4,-2,2,2.6", 21),
    (156624, 609326, 10.4, "F,-2,2.1,-1.2,1.6,2.5", 0),
    (156558, 609326, 14, "F,-2,2,-1.1,1.1,2.6", 0),
    (156810, 609326, -44, "F,-1.9,1.9,-3,3,2.6", 0),
    (156405, 609325, -18, "F,-1.6,1.6,-1.6,1.6,2.6", 0),
    (156731, 609324, -8.6, "F,-2.9,2.8,-1.4,1.4,2.6", 0),
    (156414, 609322, -14, "F,-2.2,2.2,-3.3,3.3,2.6", 0),
    (156428, 609321, -12.8, "F,-2,1.8,-1.5,1.7,2.6", 0),
    (156652, 609319, 26, "F,-2.2,2.2,-1.9,1.9,2.9", 0),
    (156338, 609316, -16, "F,-1.7,1.7,-1.6,1.6,2.6", 0),
    (156596, 609314, 9.8, "F,-1.8,1.7,-1.6,1.6,2.6", 0),
    (156958, 609311, -5.4, "F,-1.9,2,-1.7,1.8,2.5", 0),
    (156523, 609310, -10.4, "F,-1.7,1.7,-1.6,1.5,2.8", 0),
    (156958, 609306, -12.7, "F,-1.6,1.5,-1.9,1.9,2.5", 0),
    (156957, 609298, -15.4, "F,-1.3,1.2,-3.1,2.8,2.5", 0),
    (156688, 609296, 13.8, "F,-2.1,2,-1.9,1.5,2.5", 0),
    (156591, 609292, 22, "F,-2.6,2.6,-1.8,1.8,2.6", 0),
    (156486, 609289, -9.1, "F,-3.1,2.9,-2.7,2.6,2.7", 0),
    (156614, 609286, 22, "F,-1.9,1.9,-2.8,2.8,2.6", 0),
    (156588, 609284, 6.8, "F,-1.3,1.4,-1.3,1.2,2.5", 0),
    (156685, 609278, 15, "F,-2.6,2.5,-3.5,3.2,2.8", 47),
    (156906, 609277, -10.6, "H,-2,2.3,-2.3,2.4,2.6", 0),
    (156681, 609277, 13.5, "F,-1.7,1.9,-1.8,1.8,2.5", 0),
    (156704, 609276, 14, "F,-2.5,2.5,-2.1,2.8,2.7", 0),
    (156934, 609268, -11.1, "F,-2.3,2.3,-1.2,1.3,2.3", 0),
    (156304, 609268, -14, "F,-1.9,1.9,-2.4,2.4,2.6", 51),
    (156924, 609268, -11, "F,-2.1,2,-1.7,1.7,2.2", 0),
    (156447, 609267, -21.5, "F,-3.5,3.1,-2.7,2.5,2.7", 0),
    (156416, 609265, -0, "F,-3,2.7,-2,1.9,3", 0),
    (156737, 609263, 7.8, "F,-1.3,1.4,-1.8,1.7,2.4", 0),
    (156343, 609263, -14, "F,-2.6,2.6,-1.7,1.7,2.6", 0),
    (156480, 609259, -4.5, "F,-1.6,1.7,-1.7,1.6,3.1", 0),
    (156768, 609258, 10, "F,-1.4,1.5,-1.7,1.9,2.6", 0),
    (156820, 609257, 11.9, "F,-1.9,1.7,-2.6,2.8,3", 0),
    (156919, 609256, -14.2, "F,-.5,0.6,-2.1,2.3,2.4", 0),
    (156886, 609256, 19.4, "F,-1.8,1.7,-2.4,1.9,2.6", 0),
    (156882, 609255, 12, "F,-1.8,1.8,-2.4,2.3,2.6", 0),
    (156873, 609254, 19.5, "F,-2.6,2.8,-1.1,2,2.6", 0),
    (156827, 609252, 17.5, "F,-3.1,3.1,-2.2,2.7,2.8", 0),
    (156475, 609251, -6.1, "F,-2.3,2.2,-1.3,1.4,2.4", 0),
    (156339, 609238, -12, "F,-2,2,-1.4,1.4,2.6", 0),
    (156344, 609237, -14, "F,-2.1,2.1,-1.6,1.6,2.6", 0),
    (156408, 609226, -28.4, "F,-2.4,2.3,-2,2,2.6", 0),
    (156914, 609219, 37.1, "F,-1.7,1.7,-2.2,2.3,2.6", 0),
    (157063, 609207, 2.6, "O,2.7,-3.8,0.9,-1.7,2.1,3.6,2.1,3.6,-2.1,-3.8,-2.1", 0),
    (156805, 609205, 5.2, "F,-1.7,1.7,-1.4,1.4,2.4", 0),
    (156294, 609189, -40.6, "F,-1.9,1.9,-2.1,1.9,2.6", 73),
    (156498, 609188, -8.8, "F,-1.6,1.6,-1.2,1.4,2.4", 0),
    (156487, 609178, -11.4, "F,-6.3,6.2,-1,1.1,2.6", 0),
    (156212, 609176, -14, "F,-4,4,-1.7,1.7,2.6", 79),
    (156920, 609173, 37.2, "F,-2.4,2.3,-1.1,1.2,2.4", 0),
    (156173, 609166, 43.2, "F,-.9,0.7,-2.5,2.5,2.5", 0),
    (156460, 609161, -12.7, "F,-2.5,2.4,-2.3,2.3,2.6", 0),
    (156398, 609159, -9.9, "F,-2.2,2,-2,2,2.9", 0),
    (156835, 609149, 4.7, "F,-1.4,1.5,-1.9,1.9,2.8", 0),
    (156326, 609147, -44, "F,-3,2.2,-1.7,1.7,2.6", 0),
    (156414, 609145, -0, "F,-2.7,2.7,-1.6,1.6,2.6", 0),
    (156476, 609131, -5.9, "F,-6.5,6.3,-1,1.7,2.6", 0),
    (156343, 609125, -39.1, "F,-2.6,2.7,-1.2,1.1,2.4", 0),
    (156948, 609125, 29.5, "O,2.4,-2,1.2,1.9,1.2,1.9,-1.1,-2.8,-1.1", 0),
    (156726, 609124, -7.3, "F,-2.8,2.8,-1.1,1.2,2.6", 0),
    (156154, 609122, -11.6, "F,-3.6,3.8,-1.8,1.9,2.7", 100),
    (156279, 609121, 38, "F,-2.6,2.6,-2.6,2.6,2.6", 101),
    (156175, 609120, -10.4, "F,-2.6,2.4,-1.5,1.7,2.8", 0),
    (156482, 609119, -2.7, "F,-2.3,2.2,-1.8,1.7,2.5", 0),
    (156273, 609114, -41.9, "F,-2.3,2.3,-2,2,2.5", 103),
    (156464, 609110, -14, "F,-2.2,2.2,-2,2,2.6", 0),
    (156245, 609106, -43, "F,-2.2,1.9,-.9,1.1,2.5", 0),
    (156316, 609093, 39.7, "F,-4.4,4.8,-1.7,1.9,2.7", 0),
    (156465, 609089, -8.4, "F,-.7,1.4,-1.5,1.5,2.5", 0),
    (156886, 609086, 1.3, "F,-2.3,2.4,-4.9,4.8,4.5", 0),
    (156360, 609081, -11.3, "F,-1.7,1.7,-3,2.8,2.6", 0),
    (156336, 609080, 42.3, "F,-1.1,1.5,-2,2.4,2.8", 112),
    (156477, 609079, -20, "F,-2.5,2.5,-1.3,1.3,2.6", 0),
    (156733, 609077, 13.5, "F,-2.4,2.1,-1.1,1.1,2.6", 0),
    (156857, 609076, 1.3, "F,-1.1,1.3,-1.9,1.9,2.4", 0),
    (156482, 609072, -20, "F,-1.2,1.2,-3,3,2.6", 0),
    (156138, 609063, -11, "F,-2,2,-2,1.9,2.9", 216),
    (156126, 609054, -12, "F,-2.4,2.4,-2.7,2.7,2.6", 0),
    (156174, 609045, -13.1, "O,2.5,-2.8,1.4,2.2,1.4,2.2,-1.4,-1.6,-1.4", 0),
    (156336, 609040, 43.1, "F,-2.3,2.5,-3.6,3.6,3", 0),
    (156249, 609031, -12.2, "F,-2,1.7,-1.3,1.2,3", 0),
    (156334, 609026, 44, "F,-1,1,-2.2,2.2,2.6", 226),
    (156510, 609023, -14.2, "F,-2.4,2.6,-1,1.3,2.6", 0),
    (156326, 609016, -32.6, "F,-3.5,3.5,-2.3,2.2,2.8", 229),
    (156334, 609014, -18.2, "F,-1.2,1.3,-2.1,2.2,2.5", 0),
    (156341, 609011, -13.8, "F,-2,2.1,-1.7,1.6,2.5", 230),
    (156858, 609011, -0, "F,-1.7,1.7,-2.2,2.3,2.6", 0),
    (156140, 608997, 4.5, "F,-1.7,1.4,-1.3,1.2,2.2", 233),
    (156856, 608993, 1, "F,-6.2,6.3,-.4,0.5,3", 0),
    (156330, 608988, 40.4, "F,-1.8,1.9,-1.8,1.9,2.6", 241),
    (156832, 608987, -9, "F,-2.1,2.3,-1.2,1.2,2.6", 0),
    (156144, 608983, 4.7, "F,-5.5,5.4,-1.9,1.8,2.8", 243),
    (156443, 608978, -13.1, "F,-2.3,2.2,-2.1,2.3,2.7", 0),
    (156148, 608975, -4.4, "F,-1.7,1.5,-3.2,2.9,2.6", 245),
    (156309, 608960, -20, "F,-2.5,2.5,-2.4,2.4,2.6", 251),
    (156286, 608960, -0, "F,-2.6,2.7,-1.1,1.2,2.4", 0),
    (156292, 608960, -0.9, "F,-1.9,1.8,-1.5,1.4,2.3", 0),
    (156242, 608959, -11.9, "F,-2.5,2.4,-1.3,1.1,2.6", 0),
    (156377, 608952, -13.6, "F,-4.2,4.1,-2.5,2.6,2.8", 257),
    (156389, 608946, -8.9, "F,-1,1.6,-1.8,1.8,2.8", 0),
    (156389, 608937, -14, "F,-2.8,3,-1.2,1.2,2.6", 0),
    (156366, 608935, -16, "F,-1.8,1.8,-2.5,2.5,2.6", 259),
    (156376, 608930, -6.5, "F,-2.2,2.1,-1.6,1.8,2.9", 264),
    (156363, 608929, 4.8, "F,-1.6,1.5,-1.1,1.2,2.4", 0),
    (156366, 608928, -18, "F,-1.2,1.2,-1.7,1.7,2.6", 0),
    (156225, 608904, -16, "F,-2.4,2.4,-1.9,1.9,2.6", 0),
    (156204, 608895, -6.6, "F,-1.7,1.6,-2.5,2.5,2.6", 0),
    (156337, 608894, -14, "F,-1.8,2.4,-5.6,5.6,2.6", 270),
    (156174, 608893, -14, "F,-1.7,2.3,-2.5,-.1,2.6", 0),
    (156327, 608872, -16, "F,-4.2,4.2,-2.5,2.5,2.6", 0),
    (156203, 608869, -16.4, "F,-2,2,-1.9,1.7,2.5", 0),
    (156118, 608858, -8, "F,-1.5,1.9,-1.5,1.5,2.9", 0),
    (156128, 608850, -18, "F,-1.7,1.7,-2.1,2.1,2.6", 285),
    (156141, 608849, -26, "F,-2.7,2.7,-3.6,3.6,2.6", 0),
    (156268, 608844, -14, "F,-1.9,1.9,-1.4,1.4,2.6", 0),
    (156257, 608840, -30, "F,-1.6,1.6,-2.2,2.2,2.6", 0),
    (156241, 608836, -13.1, "F,-2.6,2.5,-1.9,2,2.7", 0),
    (156220, 608831, -22, "F,-2,2,-2,2,2.6", 0),
    (156091, 608828, -28, "F,-2.6,1.8,-4.2,3.8,2.6", 0),
    (156145, 608828, -18, "F,-1.7,1.7,-2.1,2.1,2.6", 299),
    (156073, 608823, -44, "F,-1.8,1.6,-1.7,1.7,2.9", 0),
    (156082, 608814, -8, "F,-1.6,1.8,-1.5,1.5,2.9", 0),
    (156093, 608810, -11.1, "F,-2.6,2.5,-2.3,1.9,2.9", 0),
    (156102, 608803, -14, "F,-2.8,2.8,-1.9,1.9,2.6", 0),
    (156194, 608802, -10.4, "F,-.5,1.7,-1.5,1.5,3.1", 0),
    (155752, 608800, 11.7, "F,-2.2,2.2,-2.3,2.2,2.5", 309),
    (156082, 608800, -8.3, "F,-2,1.9,-1.5,1.6,3.1", 0),
    (155846, 608798, 12.4, "F,-2.2,2.2,-1.6,1.5,2.4", 310),
    (155813, 608797, 12.1, "F,-.9,4.2,-1.3,1.8,2.6", 0),
    (156081, 608796, -7, "F,-1.7,1.8,-1.4,1.4,2.4", 0),
    (156366, 608795, -0.2, "F,-4,3.8,-2,2,2.8", 0),
    (156353, 608795, -0, "F,-1.7,1.6,-1.4,1.4,2.4", 0),
    (155819, 608784, 10.1, "F,-2,1.5,-4.8,5.1,2.6", 0),
    (156363, 608782, 2.6, "F,-3,3,-4.1,4,2.8", 408),
    (156212, 608777, -8, "F,-2.5,2.5,-1.6,1.6,2.6", 0),
    (156363, 608770, -0, "F,-4.6,4.6,-2.5,2.6,2.8", 409),
    (156183, 608763, -12, "F,-3.4,3.4,-1.5,1.5,2.6", 0),
    (155905, 608753, 16, "F,-1.7,1.7,-1.7,1.7,2.9", 0),
    (156153, 608751, -16, "F,-3.5,3.5,-2.8,2.8,2.6", 0),
    (155849, 608751, -34, "F,-2.5,2.5,-2.2,2.2,2.6", 0),
    (155953, 608745, 15.1, "F,-3.1,3.1,-1.4,1.4,2.5", 337),
    (155960, 608743, 15.6, "F,-1.7,1.6,-1.6,1.6,2.5", 338),
    (156059, 608741, -11.3, "F,-2.2,1.8,-1.9,1.9,2.6", 0),
    (156053, 608740, -14, "F,-1.9,1.9,-1.4,1.4,2.6", 0),
    (156031, 608738, 16.4, "F,-1.4,1.3,-1.4,1.3,2.3", 0),
    (156058, 608738, -8.9, "F,-2.1,2.1,-1.3,1.3,2.6", 0),
    (155893, 608734, -1.4, "F,-3.3,3.1,-3.8,4,2.7", 343),
    (155960, 608730, 11.7, "F,-1.7,1.4,-2.7,2.7,2.6", 0),
    (156050, 608725, 16.4, "F,-1.5,1.5,-1.3,1.7,2.8", 0),
    (156178, 608721, -24, "F,-2.2,2.2,-2.2,2.2,2.6", 347),
    (155803, 608719, -43.3, "F,-1.7,1.9,-1.5,1.5,2.4", 0),
    (155732, 608714, -44, "F,-2,2,-1.9,1.9,2.6", 0),
    (155850, 608713, -40.3, "F,-2.6,2.6,-2.3,2.2,2.6", 352),
    (156390, 608710, -0, "F,-3.5,3.5,-2.2,2.1,2.8", 0),
    (155735, 608709, -44, "F,-2.3,2.3,-1.7,1.7,2.6", 0),
    (155773, 608702, -36, "F,-2,2,-1.9,1.9,2.6", 355),
    (156038, 608694, -44, "F,-1.8,1.8,-1.9,1.9,2.6", 0),
    (155929, 608693, -42, "F,-3.8,3.6,-2.8,2.8,2.6", 0),
    (155824, 608691, -43.6, "F,-1.8,1.8,-2.7,2.2,2.6", 0),
    (155846, 608688, -40.9, "F,-4.6,3.7,-1.3,1.8,2.6", 354),
    (155914, 608686, -42, "F,-2.4,2.4,-2.8,2.8,2.9", 0),
    (155832, 608686, -32.2, "F,-1.9,1.5,-1.9,1.8,2.4", 0),
    (156053, 608675, -8.1, "F,-1.1,1.2,-2.6,2.8,2.4", 0),
    (155974, 608667, -44, "F,-1.8,1.8,-1.5,1.5,2.6", 0),
    (155980, 608660, 40, "F,-4.2,4.2,-2.5,2.5,2.6", 0),
    (156065, 608658, -4, "F,-1.9,1.5,-2,2,2.6", 0),
    (156144, 608651, -8, "F,-3.4,3.4,-1.6,1.6,2.6", 0),
    (156088, 608651, -12, "F,-2,2,-2.6,2.6,2.6", 369),
    (156108, 608648, -12.9, "F,-2,1.4,-3.4,3.6,2.7", 370),
    (155998, 608647, 36, "F,-1.9,1.9,-3.4,3.4,2.6", 374),
    (156120, 608647, -14, "F,-2.4,2.4,-2.4,3,2.6", 370),
    (156096, 608641, -14, "F,-3.2,3.2,-2.1,2.1,2.6", 0),
    (156003, 608640, -42, "F,-2.7,2.7,-2.5,2.5,2.6", 0),
    (156017, 608639, -38, "F,-3.4,3.4,-4.3,2.3,2.6", 0),
    (155926, 608637, -7.3, "F,-1.1,1.2,-1.9,1.8,2.4", 0),
    (155983, 608636, -44, "F,-2,2,-1.5,1.5,2.6", 378),
    (155973, 608634, -40, "F,-2.9,2.9,-1.2,2,2.6", 0),
    (156540, 608633, 1.1, "F,-1.7,1.7,-1.6,1.6,2.6", 0),
    (156148, 608630, -8.9, "F,-1.6,1.4,-3,3.1,2.6", 0),
    (156060, 608602, 11.3, "F,-1.1,1.2,-2.6,2.7,2.6", 0),
    (155992, 608599, 43.5, "F,-1,0.9,-3.8,3.6,2.5", 0),
    (156106, 608594, -12.6, "F,-2.4,2,-2.3,2,2.7", 0),
    (156293, 608586, -0, "F,-3,3,-1.9,2,2.8", 0),
    (156143, 608583, -16, "F,-1.3,1.3,-3.2,3.2,2.6", 391),
    (156006, 608582, 42, "F,-2.3,2.3,-3.4,3.4,2.6", 0),
    (156112, 608561, -20, "F,-2.1,2.1,-1.8,1.8,2.6", 0),
    (156043, 608560, 38, "F,-2.2,2.2,-1.2,1.2,2.6", 0),
    (156133, 608559, -16, "F,-2,2,-1.7,1.7,2.6", 0),
    (156145, 608553, -18, "F,-2.7,2.7,-1.7,1.7,2.6", 400),
    (156008, 608552, -41.7, "F,-1.4,1.5,-1.7,1.6,2.5", 0),
    (156029, 608545, -28, "F,-.7,1.7,-3.9,3.9,2.6", 0),
    (156021, 608536, 42, "F,-3.5,3.5,-2.1,2.1,2.6", 0),
    (156378, 608535, -0, "F,-1.8,1.8,-2.1,2.1,2.8", 0),
    (156009, 608529, 5.8, "O,2.6,-1.3,2,1.4,1.2,1.4,-1.5,-1.3,-1.5", 0),
    (156142, 608521, -18, "F,-2,2,-1.7,1.7,2.6", 0),
    (156038, 608490, -43.4, "F,-1.4,1.2,-2.1,1.6,2.5", 0),
    (156033, 608483, 37.5, "F,-2.1,2.4,-1.3,1.8,2.5", 0),
    (156136, 608467, -12, "F,-2,2,-3.3,3.3,2.6", 0),
    (156057, 608461, 44.4, "F,-1.2,1.8,-3.3,3.3,2.6", 443),
    (156142, 608459, -13.6, "F,-6.3,6.1,-1.6,1.9,2.7", 0),
    (156217, 608446, -0, "F,-1.7,1.7,-1.9,1.8,2.6", 0),
    (156099, 608445, 4.6, "F,-2.5,3.1,-2.6,3.1,2.7", 0),
    (156085, 608444, 16, "F,-2,2,-1,2.2,2.6", 448),
    (156064, 608432, -44, "F,-1,1,-2,2,2.6", 0),
    (156072, 608430, 14, "F,-1.6,1.5,-5.3,4.7,2.6", 0),
    (156084, 608423, 18, "F,-2.7,2.7,-2.2,2.2,2.6", 0),
]
GIS = "https://mg2.gis-net.co.il/HofAshkelonGis/"


def seen_part(q):
    """One part of SEEN as walls and roof steps, in its own frame"""
    k, *v = q.split(",")
    v = [float(x) for x in v]
    if k == "O":
        return [("ground", -.2, v[0], list(zip(v[1::2], v[2::2])))]
    if k == "U":
        return [("upper", v[0], v[1], list(zip(v[2::2], v[3::2])))]
    x0, x1, y0, y1, h = v
    if k == "F":
        return [("ground", -.2, h, box(x0, y0, x1, y1))]
    f, slope = [("ground", -.2, h, box(x0, y0, x1, y1))], .12 if k in "MN" else .35
    if k == "H":
        return f + hips((x0, y0, x1, y1), h, slope)[1:]
    along, half = k in "XM", ((y1 - y0) if k in "XM" else (x1 - x0)) / 2
    n = max(2, round(half))
    for i in range(n):                       # steps that lie one on another, each narrower
        d = half * i / n
        f.append(("roof", h + slope * d, h + slope * half * (i + 1) / n, box(x0, y0 + d, x1, y1 - d) if along else box(x0 + d, y0, x1 - d, y1)))
    return f


SEEN_GONE = {(156587, 609357), (156729, 609288), (156835, 609149), (156510, 609023), (156031, 608738)}      # not there any more on the satellite photo of early 2025, the map's usual background
SEEN_VOL = {"asof": "לפי צילום אוויר מ-2023",
            "outline": ["תצלום האוויר של המרכז למיפוי ישראל מ-2023, בהשוואה למפה הפתוחה של הוועדה המקומית חוף אשקלון", GIS],
            "heights": ["הערכה לפי הצל בתצלום האוויר מ-2023 ולפי מבנים דומים ביישוב שיש להם תוכנית", "https://www.govmap.gov.il/"]}


PHOTO = "https://www.govmap.gov.il/"
SEEN_PHOTO = SEEN_VOL | {"outline": ["תצלום האוויר של המרכז למיפוי ישראל מ-2023 בלבד. המבנה אינו מסומן במפה של הוועדה המקומית", PHOTO]}
SEEN_TREES = SEEN_VOL | {"outline": ["המתאר שבמפה הפתוחה של הוועדה המקומית חוף אשקלון. בתצלום מ-2023 רוב הגג מוסתר בעצים", GIS]}


def seen_rows():
    for e, n, t, parts, on, how in [(*x, 1, "") for x in SEEN] + [(*x, "")[:6] for x in SEEN_MORE]:
        f = [x for q in parts.split() for x in seen_part(q)]
        sloped, flat = any(q[0] in "XYHMN" for q in parts.split()), any(q[0] in "FO" for q in parts.split())
        two = any(q[0] == "U" and float(q.split(",")[2]) > 5.3 for q in parts.split())
        yield {"noplan": 1, "vol": SEEN_TREES if how == "t" else SEEN_VOL if on else SEEN_PHOTO, "file": "", "year": None, "area": None, "storeys": 1 + two, "era": "oct7", "lift": .2, "mid": (0, 0), "itm": (e, n), "turn": t, "f": lambda f=f: f,
               "more": "הגובה הוערך לפי הצל בתצלום ולפי מבנים דומים ביישוב, והטעות יכולה להגיע למטר ויותר."
                       + (" שיפוע הגג לא נמדד, והגג המשופע מצויר במדרגות." if sloped else "") + (" הגג מוצג שטוח." if flat and not sloped else "")
                       + " סככות ותוספות קטנות אינן מוצגות."
                       + (" גם מספר הקומות הוערך לפי הגובה." if two else "")
                       + (" בתצלום מ-2023 המבנה נראה כשלד, בזמן הבנייה." if how == "s" else "")
                       + (" בתצלום הלוויין מתחילת 2025, שהוא הרקע במפה, המבנה כבר לא נראה. המודל מראה אותו כפי שהיה ב-2023." if (e, n) in SEEN_GONE else "")}


def lnglat(points):
    js = ("import('./static/js/crs.js').then(({CRS})=>{let s='';process.stdin.on('data',d=>s+=d).on('end',()=>"
          "console.log(JSON.stringify(JSON.parse(s).map(p=>CRS.itm.inv(p[0],p[1])))))})")
    return json.loads(subprocess.run(["node", "-e", js], input=json.dumps(points), capture_output=True, text=True, check=True).stdout)


def dem(path):
    import numpy as np
    from PIL import Image
    from pmtiles.reader import MmapSource, Reader
    src = open("pipeline/11_mapi_names.py", encoding="utf-8").read()
    i = src.index("class Dem")
    ns = {"np": np, "Image": Image, "Reader": Reader, "MmapSource": MmapSource, "BytesIO": BytesIO, "STEP_M": 5, "math": math}
    exec(src[i:src.find("\n\n\n", i)], ns)
    return ns["Dem"](path)


def main(tiles, out):
    d, ms = dem(tiles), []
    rows, ll = [], []
    for b in [x for x in BUILDINGS if "wait" not in x] + list(seen_rows()):
        c, s = math.cos(math.radians(b["turn"])), math.sin(math.radians(b["turn"]))
        at = lambda p: [b["itm"][0] + SHIFT[0] + (p[0] - b["mid"][0]) * c - (p[1] - b["mid"][1]) * s, b["itm"][1] + SHIFT[1] + (p[0] - b["mid"][0]) * s + (p[1] - b["mid"][1]) * c]
        f = [(k, lo, hi, [at(p) for p in r]) for k, lo, hi, r in b["f"]()]
        pts = [p for x in f for p in x[3]]
        mid = [(min(p[i] for p in pts) + max(p[i] for p in pts)) / 2 for i in (0, 1)]
        rows.append((b, f, mid, len(ll)))
        ll += [mid] + pts
    ll = lnglat(ll)                            # one call for all: starting node is the slow part
    for b, f, mid, k0 in rows:
        lng, lat = ll[k0]
        kx, ky = 111320 * math.cos(math.radians(lat)), 110900      # as the site turns metres back into degrees
        loc = iter([[round((x - lng) * kx, 2), round((y - lat) * ky, 2)] for x, y in ll[k0 + 1:k0 + 1 + sum(len(x[3]) for x in f)]])
        fs = []
        for k, lo, hi, r in f:
            q = [next(loc) for _ in r]
            if round(hi, 2) <= round(lo, 2):      # a roof step of no height; OVER refuses such parts
                continue
            a = area(q)
            fs.append({"k": k, "b": round(lo, 2), "t": round(hi, 2), "a": round(abs(a), 1), "r": [q[::-1] if a > 0 else q]})   # walls are lit clockwise
        g, plan = float(d.height(lng, lat)), FLOOR == "plan" and "sea" in b
        ms.append({"at": [round(lng, 7), round(lat, 7)], "f": fs, "id": f"hof-netiv-haasara-{mid[0]:.0f}-{mid[1]:.0f}", "name": b.get("name", "מבנה") + ", נתיב העשרה", "tik": b["file"], **({"tik2": b["file2"]} if "file2" in b else {}),
                   "url": FILE + b["file"] if b["file"] else GIS, **({"noplan": 1, "vol": b["vol"]} if "noplan" in b else {}), "year": b["year"], "zero": b["sea"] if plan else round(g + b["lift"], 1), "zest": not plan, "place": "gis", "place_m": 3,
                   "area": [b["area"] or cover(b["f"]()), None], "floors": b["storeys"], "below": 0, "era": b["era"], "more": b["more"] + ("" if plan or "sea" not in b else LOW.format(b["sea"]))})
        print(ms[-1]["id"], ms[-1]["at"], "ground", round(g, 1), "0.00 =", ms[-1]["zero"], len(fs), "parts, top", max(x["t"] for x in fs))
    if os.path.exists(out):                    # the file also holds the committee's other communities: keep them
        ms += [m for m in json.load(open(out, encoding="utf-8"))["m"] if not m["id"].startswith("hof-netiv-haasara-")]
    json.dump({"city": "חוף אשקלון", "archive": "הוועדה המקומית לתכנון ובנייה חוף אשקלון", "m": ms}, open(out, "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))


main(*sys.argv[1:])
