"""The Red Line's underground stations east of Tel Aviv, what is known only from OpenStreetMap: static/data/lrt-east.json.

  - the street entrances of Abba Hillel, Bialik and Ben Gurion, whose halls come from the plan of 2003 through OVER;
  - Aharonovich and Gesher Em HaMoshavot as a whole: the first was built 400 metres east of its place in that plan and the second is
    not in it, so their places are from OpenStreetMap. Their sizes and levels are those of the plan's typical station: an assumption.
Places: (c) OpenStreetMap contributors, ODbL 1.0, read from Overpass on 2027-01-02. Which way each entrance goes down: an aerial photo,
by eye. The street: our height model. A file of its own under ODbL, not part of OVER's table; server/stations.py adds it.
Uses the tools of 36_lrt_entrances.py, which it leaves as they are.   python pipeline/37_lrt_east.py
"""
import importlib.util
import json
import math
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("doors", HERE / "36_lrt_entrances.py")
doors = importlib.util.module_from_spec(spec)
spec.loader.exec_module(doors)
OUT = HERE.parent / "static" / "data" / "lrt-east.json"
HALF, LONG = 10.1, 64.5          # half the box's width and length, like the three stations in OVER's table

# name, the rail, the middle of the platform, the line's direction, half the distance between the tracks (None: the station is in OVER's table), why
PUBLISHED = "לפי ויקיפדיה עומק התחנה "
STATIONS = (
    ("תחנת אבא הלל", -2.0, (181553.5, 665581.5), (80, 8.6), None, ""),
    ("תחנת ביאליק", 2.5, (182449, 666037), (64, 47), None, ""),
    ("תחנת בן גוריון", .9, (183516.5, 666477), (78, 19.5), None, ""),
    ("תחנת אהרונוביץ'", 7.5, (184905.5, 666657.5), (80, -3.8), 6.55,
     "התחנה נבנתה כ-400 מטר מזרחה ממקומה בתוכנית 2003. המקום לאורך הקו הוא האמצע בין שתי הכניסות ב-OpenStreetMap. גובה המסילה, 7.5 מטר מעל פני הים, הוא של תוכנית 2003 במקום הזה. " + PUBLISHED + "27 מטר, יותר מכאן"),
    ("תחנת גשר אם המושבות", 2.6, (185648.3, 667345), (57.5, 205), 5.3,
     "התחנה לא נמצאת בתוכנית 2003, ולא מצאתי תוכנית פתוחה שלה. המקום, הכיוון והמרחק בין המסילות מ-OpenStreetMap. גובה המסילה, 2.6 מטר מעל פני הים, לפי עומק של 15 מטר שמופיע בוויקיפדיה; במקום אחר שם כתוב 23"),
)
# letter, E, N of the upper end of its stairs, the way down, the street, its lift (see 36_lrt_entrances.py)
DOORS = (
    (("A", 181620.4, 665604.1, (-1, -.05), 18, None), ("B", 181530.7, 665565.3, (1, .05), 15, None), ("C", 181534.8, 665608.2, (-.99, -.1), 15, (181520.4, 665602.7))),
    (("A", 182537.4, 666113, (-.83, -.56), 18, None), ("B", 182433.4, 666005.5, (.84, .53), 17, None), ("C", 182421.2, 666026.7, (.84, .53), 17, True)),
    (("A", 183581.3, 666476.7, (-.97, -.24), 15, True), ("B", 183466.8, 666492.5, (.97, .24), 15, (183464.6, 666487))),
    (("A", 184931.3, 666642, (-1, .05), 25, None), ("B", 184879.9, 666670, (1, -.05), 25, None)),
    (("A", 185617.5, 667318.9, (.27, .963), 15, True), ("B", 185640.3, 667380.1, (.27, .963), 15, (185647.1, 667387.5))),
)
LIKE = "קו בנוי, ואלה לא נתונים של מה שנבנה. הרוחב, הגבהים והסידור לפי התחנה הטיפוסית של תוכנית 2003 (תממ/5/1). "
TILT = {"תחנת אהרונוביץ'": "הכניסה בתוך מבנה, ולכן הכיוון שלה הוא הנחה"}


def ends(c, way, half):
    l = math.hypot(*way)
    return [(c[0] + s * way[0] / l * half, c[1] + s * way[1] / l * half) for s in (-1, 1)]


def itm(lng, lat):
    """Back from doors.wgs to the grid."""
    e, n = 180000.0, 665000.0
    for _ in range(6):
        x, y = doors.wgs(e, n)
        e, n = e + (lng - x) * 94400, n + (lat - y) * 110900
    return e, n


def main():
    doors.OUT = OUT
    doors.STATIONS = tuple(((n,), r + 6, ends(c, way, LONG), HALF, d) for (n, r, c, way, _, _), d in zip(STATIONS, DOORS))
    doors.main()
    rows = json.loads(OUT.read_text(encoding="utf8"))["features"]
    for f in rows:
        p = f["properties"]
        if p["part"] == "opening" and p["station"] in TILT and p["name"].endswith("A"):
            p["note"] += ". " + TILT[p["station"]]
    # a street lift that comes down beside the hall: a short way from it to the hall's wall
    for (name, r, c, way, _, _), _ in zip(STATIONS, DOORS):
        mid = ends(c, way, LONG)
        for f in [f for f in rows if f["properties"]["kind"] == "lift" and f["properties"]["station"] == name]:
            ring = f["geometry"]["coordinates"][0][:4]
            p = itm(sum(x for x, _ in ring) / 4, sum(y for _, y in ring) / 4)
            if doors.inside(p, mid, HALF - 1):
                continue
            q = doors.nearest(p, mid)
            far = math.dist(p, q)
            v = (q[0] - p[0]) / far, (q[1] - p[1]) / far
            go = next(k / 2 for k in range(int(far * 2) + 1) if doors.inside((p[0] + v[0] * k / 2, p[1] + v[1] * k / 2), mid, HALF)) + 1
            a, b = (p[0] - v[0] * 1.5, p[1] - v[1] * 1.5), (p[0] + v[0] * go, p[1] + v[1] * go)
            x, y = -v[1] * 1.5, v[0] * 1.5
            quad = [(a[0] + x, a[1] + y), (a[0] - x, a[1] - y), (b[0] - x, b[1] - y), (b[0] + x, b[1] + y)]
            rows.append({"type": "Feature", "properties": {**f["properties"], "part": "passage", "kind": "box", "name": f["properties"]["name"].replace("מעלית", "מעבר למעלית"), "seq": 200 + len(rows), "floor_a": r + 6, "floor_b": r + 6,
                                                           "top_a": r + 9.4, "top_b": r + 9.4, "note": "המעבר מהמעלית לאולם הוא הנחה: לא מצאנו תוכנית פתוחה של מה שנבנה"},
                         "geometry": {"type": "Polygon", "coordinates": [[doors.wgs(*q) for q in [*quad, quad[0]]]]}})
    for name, r, c, way, apart, why in STATIONS:
        if apart is None:
            continue
        l = math.hypot(*way)
        u = way[0] / l, way[1] / l
        run = lambda s0, s1, t, w: [(c[0] + u[0] * s - u[1] * v, c[1] + u[1] * s + u[0] * v) for s, v in ((s0, t + w / 2), (s0, t - w / 2), (s1, t - w / 2), (s1, t + w / 2))]
        seq = {}

        def add(part, title, kind, ring, floor, top, note=LIKE + why):
            f, t = (v if isinstance(v, tuple) else (v, v) for v in (floor, top))
            seq[part] = seq.get(part, 0) + 1
            rows.append({"type": "Feature", "properties": {"station": name, **doors.SRC, "sheet": "מקום התחנה", "status": "built", "part": part, "name": title, "kind": kind, "seq": seq[part],
                                                           "floor_a": round(f[0], 2), "floor_b": round(f[1], 2), "top_a": round(t[0], 2), "top_b": round(t[1], 2), "how": "assumed", "note": note},
                         "geometry": {"type": "Polygon", "coordinates": [[doors.wgs(*p) for p in [*ring, ring[0]]]]}})

        width = 2 * apart - 2.75          # the platform: to the edge of the trains, as in the plan's section
        add("cavern-north", "קומת הרציף", "box", run(-LONG, LONG, 0, 2 * HALF), r, r + 5.45)
        add("platform-north", "הרציף", "platform", run(-40, 40, 0, width), r, r + .3)
        for side in (apart, -apart):
            add("track-north", "מסילה", "track", run(-LONG, LONG, side, 2.4), r, r)
        add("hall", "אולם הכרטיסים", "box", run(-LONG, LONG, 0, 2 * HALF), r + 6, r + 10.5)
        inside = LIKE + "מקום המדרגות והמעלית לא נבדק מול מה שנבנה"
        for s in (-1, 1):
            for part, title, kind, t, w in (("escalators", "מדרגות נעות", "escalator", 1.5, 1.8), ("stairs", "מדרגות", "stairs", -1.28, 2.15)):
                add(part, title, kind, run(s * 18.5, s * 28.4, t, w) if s > 0 else run(-18.5, -28.4, t, w), (r + 6, r + .3), (r + 6, r + .3), inside)
        add("lifts", "מעלית לרציף", "lift", run(-1.4, 1.4, 0, 2.4), r + .3, r + 9.5, inside)
    OUT.write_text('{"type":"FeatureCollection","license":"ODbL 1.0, (c) OpenStreetMap contributors","features":[\n' + ",\n".join(json.dumps(f, ensure_ascii=False, separators=(",", ":")) for f in rows) + "\n]}\n", encoding="utf8", newline="\n")
    print(len(rows), "pieces,", OUT.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
