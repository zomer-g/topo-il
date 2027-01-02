"""The street entrances of the Red Line's underground stations in Tel Aviv: static/data/lrt-entrances.json, next to OVER's pieces of
the same stations (server/stations.py adds it to them).

The plans we have do not draw these entrances (Yehudit's are in the plan of metro M2, and come from OVER). So:
  - where each one is, its letter, and which have a lift: (c) OpenStreetMap contributors, ODbL 1.0, read from Overpass on 2027-01-02
    (railway=subway_entrance with ref and wheelchair; highway=elevator at Arlozorov);
  - which way it goes down: compared with an aerial photo, by eye;
  - how deep: the floor of the ticket hall as in OVER's table, and the street as in our height model;
  - the sizes of the opening and of what goes down in it, the slope and the way to the hall: assumed, like the openings of Yehudit.
It is a file of its own, under ODbL, and not part of OVER's table.   python pipeline/36_lrt_entrances.py
"""
import json
import math
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "static" / "data" / "lrt-entrances.json"
# the grid to WGS84 around Tel Aviv, within 2 mm
LNG = (34.7865377036, .1059129785, -.0004102186, 8.841e-07, .000103993, -8.841e-07)
LAT = (32.0776019222, .0003492717, .0901774273, -4.42697e-05, 1.1706e-06, -6.448e-07)
SRC = {"plan": "OpenStreetMap", "plan_name": "© OpenStreetMap contributors, ODbL", "approved": "", "url": "https://www.openstreetmap.org/copyright", "sheet": "כניסות לתחנות"}
PLACE = "המקום, האות והנגישות של הכניסה מ-OpenStreetMap, והכיוון שלה הושווה לצילום אוויר. גודל הפתח הוא הנחה, לפי תחנת יהודית; גובה הרחוב לפי מודל הגבהים של המרכז למיפוי ישראל"
GUESS = "המקום של הכניסה מ-OpenStreetMap. הרוחב, השיפוע והמעבר לאולם הם הנחה: לא מצאנו תוכנית פתוחה של מה שנבנה"
WIDE, HOLE, SLOPE = 6.4, 15, 1.732          # metres; 30 degrees

# station: the hall's floor, its box (one end of its middle line, the other, half its width), and its entrances:
# letter, E, N of the upper end of its stairs, the way down (E, N), the street, and its lift: None, True (beside the opening) or its place
K = [(179552, 663552), (179596, 663584.1), (179663.6, 663650), (179754.2, 663737)]
STATIONS = (
    (("תחנת אלנבי",), 6.95, [(178841.3, 663310.6), (178949, 663383.4)], 10.75, (
        ("A", 178972.1, 663433.7, (-.68, -.73), 24.5, None), ("B", 178888.5, 663314.9, (.829, .56), 23.0, True), ("C", 178783.5, 663291.9, (.886, .463), 20.5, None))),
    (("תחנת קרליבך (הקו האדום)", "תחנת קרליבך (הקו הירוק)"), 13.9, K, 12.4, (
        ("A", 179674.7, 663716.6, (.87, -.48), 23.2, True), ("B", 179706, 663656.5, (.7, .71), 23.2, True), ("C", 179593.1, 663541.1, (.24, .97), 25.0, None))),
    (("תחנת שאול המלך",), 2.45, [(180489.4, 664829.8), (180545.2, 664947.2)], 10.75, (
        ("A", 180532.4, 664971.9, (-.65, -.76), 14.2, True), ("B", 180602.4, 664975, (-.56, -.83), 12.2, None), ("C", 180497.7, 664778.8, (.43, .9), 11.8, None))),
    (("תחנת ארלוזורוב (הקו האדום)",), -2.65, [(180871.1, 665421.2), (180998.9, 665444.8)], 10.75, (
        ("A", 180958, 665435.1, (-.54, .84), 10.0, (180950.7, 665456.9)), ("B", 180870, 665428.5, (.932, .362), 10.8, (180886.5, 665435.6)))),
)


def wgs(e, n):
    x, y = (e - 180000) / 1e4, (n - 665000) / 1e4
    b = (1, x, y, x * x, x * y, y * y)
    return [round(sum(c * v for c, v in zip(k, b)), 7) for k in (LNG, LAT)]


def nearest(p, line):
    """The place on a broken line nearest to p."""
    out = []
    for a, b in zip(line, line[1:]):
        v, w = (b[0] - a[0], b[1] - a[1]), (p[0] - a[0], p[1] - a[1])
        t = min(1, max(0, (v[0] * w[0] + v[1] * w[1]) / (v[0] ** 2 + v[1] ** 2)))
        out.append((a[0] + t * v[0], a[1] + t * v[1]))
    return min(out, key=lambda q: math.dist(p, q))


def inside(p, line, half):
    """Is p in the station's box?"""
    for a, b in zip(line, line[1:]):
        l = math.dist(a, b)
        v, w = ((b[0] - a[0]) / l, (b[1] - a[1]) / l), (p[0] - a[0], p[1] - a[1])
        if 0 <= v[0] * w[0] + v[1] * w[1] <= l and abs(v[0] * w[1] - v[1] * w[0]) <= half:
            return True
    return False


def main():
    rows = []

    def add(stations, part, name, kind, ring, floor, top, how, note):
        f, c = (v if isinstance(v, tuple) else (v, v) for v in (floor, top))
        for st in stations:
            rows.append({"type": "Feature", "properties": {"station": st, **SRC, "status": "planned" if "הירוק" in st else "built", "part": part, "name": name, "kind": kind, "seq": 100 + len(rows), "floor_a": round(f[0], 2), "floor_b": round(f[1], 2),
                                                           "top_a": round(c[0], 2), "top_b": round(c[1], 2), "how": how, "note": note},
                         "geometry": {"type": "Polygon", "coordinates": [[wgs(*p) for p in [*ring, ring[0]]]]}})

    for names, hall, mid, half, doors in STATIONS:
        for letter, e, n, (dx, dy), street, lift in doors:
            l = math.hypot(dx, dy)
            dx, dy = dx / l, dy / l
            at = lambda s, t: (e + dx * s - dy * t, n + dy * s + dx * t)          # s metres down the way, t to its left
            quad = lambda s0, s1, t, w: [at(s0, t + w / 2), at(s0, t - w / 2), at(s1, t - w / 2), at(s1, t + w / 2)]
            long = (street - hall) * SLOPE
            hole = min(HOLE, long)
            add(names, "opening", "כניסה " + letter, "opening", quad(-.6, hole, 0, WIDE + .6), street, street + 1.1, "assumed", PLACE)
            for part, name, kind, t, w in (("escalators", "מדרגות נעות, כניסה ", "escalator", 1.5, 3), ("stairs", "מדרגות, כניסה ", "stairs", -1.7, 2.6)):
                add(names, part, name + letter, kind, quad(0, long, t, w), (street, hall), (street, hall), "assumed", GUESS)
            if long > hole + 1:
                z = street - hole / SLOPE
                add(names, "escalator-tunnel", "מעבר משופע, כניסה " + letter, "box", quad(hole, long, 0, WIDE + .6), (z, hall), (z + 3.2, hall + 3.2), "assumed", GUESS)
            p = at(long, 0)
            q = nearest(p, mid)
            far = math.dist(p, q)
            if not inside(p, mid, half):          # the way to the hall's wall, and a metre in
                v = (q[0] - p[0]) / far, (q[1] - p[1]) / far
                go = next((k / 2 for k in range(int(far * 2)) if inside((p[0] + v[0] * k / 2, p[1] + v[1] * k / 2), mid, half)), far) + 1
                a, b = (p[0] - v[0] * 2, p[1] - v[1] * 2), (p[0] + v[0] * go, p[1] + v[1] * go)
                x, y = -v[1] * 3.2, v[0] * 3.2
                add(names, "passage", "מעבר, כניסה " + letter, "box", [(a[0] + x, a[1] + y), (a[0] - x, a[1] - y), (b[0] - x, b[1] - y), (b[0] + x, b[1] + y)], hall, hall + 3.4, "assumed", GUESS)
            if lift:
                s, t = (hole - 1.6, WIDE / 2 + 2.4) if lift is True else ((lift[0] - e) * dx + (lift[1] - n) * dy, -(lift[0] - e) * dy + (lift[1] - n) * dx)
                add(names, "lifts", "מעלית, כניסה " + letter, "lift", quad(s - 1.5, s + 1.5, t, 3), hall, street + 2.8, "assumed",
                    "מעלית מהרחוב לאולם. " + ("המקום שלה ברחוב מ-OpenStreetMap" if lift is not True else "ב-OpenStreetMap הכניסה מסומנת כנגישה; המקום המדויק של המעלית הוא הנחה"))
    OUT.write_text('{"type":"FeatureCollection","license":"ODbL 1.0, (c) OpenStreetMap contributors","features":[\n' + ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in rows) + "\n]}\n", encoding="utf8", newline="\n")
    print(len(rows), "pieces,", OUT.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
