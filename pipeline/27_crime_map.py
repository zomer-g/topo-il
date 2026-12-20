"""Crime by CBS 2011 statistical area for the map tool "פשיעה במרחב" (static/js/crime.js).

Reads static/data/crime.json (pipeline/26_crime.py: Israel Police cases, distinct case ids, per
area and offence group for the latest year, per town, group and year for 2021 on) and the outlines
of the CBS 2011 statistical areas (OVER's copy of the CBS layer with 2019 population, the same table
26_crime.py reads), thinned for the map, and writes one compact file:

  {"v": 1, "src", "src_areas", "year", "years", "g": [offence groups shown],
   "areas": [[code, town index, area number, population 2019, main function, cases, rings]],
   "towns": [[name, town code, population, lng, lat, cases by year]],
   "nat": {"pop", "cases": cases by year}}

"cases" is a list per offence group: index 0 every offence, then one per group in "g" (the police's
own "סעיפי הגדרה" and "שגיאת הזנה" are counted only in the first). A town's "cases by year" is one
such list per year of "years". Only areas of towns where the police publish areas are written
(an area with no case there is 0, an area of another town has no figure at all). Rings are
integers in 1e-5 degrees, the first point whole and then the steps from the point before.

Usage: python -I pipeline/27_crime_map.py static/data/crime-map.json [--tol 0.00008]
Rerun after 26_crime.py.
"""
import json
import os
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STAT11 = "append_cbs_pub_file_3a8a81fc_bff0351f"   # CBS 2011 areas with 2019 population (as 26_crime.py)
FEAT = "https://www.over.org.il/api/tables/{}/features?limit=5000&offset={}"
HDR = {"User-Agent": "topo-il pipeline", **({"X-API-Key": os.environ["OVER_API_KEY"]} if os.environ.get("OVER_API_KEY") else {})}
DROP = {"סעיפי הגדרה", "שגיאת הזנה"}


def code(v):
    try:
        return str(int(float(v)))
    except (TypeError, ValueError):
        return ""


def dp(pts, tol):
    """Douglas-Peucker on a closed ring (first == last), keeping at least 4 points."""
    if len(pts) <= 5:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    # split the ring at its farthest point from the start, so a closed ring thins well
    far = max(range(len(pts)), key=lambda i: (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2)
    keep[far] = True
    stack = [(0, far), (far, len(pts) - 1)]
    t2 = tol * tol
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        ax, ay = pts[a]; bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        ll = dx * dx + dy * dy
        best, bi = -1, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            if ll == 0:
                d = (px - ax) ** 2 + (py - ay) ** 2
            else:
                t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / ll))
                d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2
            if d > best:
                best, bi = d, i
        if best > t2:
            keep[bi] = True
            stack += [(a, bi), (bi, b)]
    out = [p for p, k in zip(pts, keep) if k]
    return out if len(out) >= 4 else pts


def enc(ring):
    q = [(round(x * 1e5), round(y * 1e5)) for x, y in ring]
    out, px, py = [], 0, 0
    for i, (x, y) in enumerate(q):
        if i and x == px and y == py:
            continue
        out += [x - px, y - py] if out else [x, y]
        px, py = x, y
    return out


def outlines(tol):
    out, off = {}, 0
    while True:
        url = FEAT.format(STAT11, off)
        fs = json.load(urllib.request.urlopen(urllib.request.Request(url, headers=HDR), timeout=300))["features"]
        for f in fs:
            p, g = f["properties"], f.get("geometry") or {}
            c = code(p.get("YISHUV_STAT11"))
            if not c or g.get("type") not in ("Polygon", "MultiPolygon"):
                continue
            polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
            rings = [enc(dp(r, tol)) for pl in polys for r in pl if len(r) >= 4]
            try:
                pop = int(float(p.get("Pop_Total")))
            except (TypeError, ValueError):
                pop = None
            out[c] = (code(p.get("STAT11")), pop, " ".join((p.get("Main_Function_Txt") or "").split()), rings)
        if len(fs) < 5000:
            return out
        off += 5000


def main(out, tol):
    cr = json.load(open(os.path.join(ROOT, "static/data/crime.json"), encoding="utf-8"))
    st = json.load(open(os.path.join(ROOT, "static/data/settlements.json"), encoding="utf-8"))
    spop = {r[0]: r[4] for r in st["n"]}
    show = [i for i, g in enumerate(cr["g"]) if g not in DROP]
    col = {-1: 0, **{g: k + 1 for k, g in enumerate(show)}}
    width = len(show) + 1

    # towns (places with a CBS town code), and their cases per year and group
    towns, tix = [], {}
    for i, p in enumerate(cr["p"]):
        if p[2] and p[6] is not None:
            tix[i] = len(towns)
            towns.append([p[1] or p[0], p[2], spop.get(p[1]) or spop.get(p[0]), p[6], p[7], [[0] * width for _ in cr["years"]]])
    nat = [[0] * width for _ in cr["years"]]
    yi = {y: k for k, y in enumerate(cr["years"])}
    for y, pl, g, n in cr["yg"]:
        if g in col:
            nat[yi[y]][col[g]] += n
            if pl in tix:
                towns[tix[pl]][5][yi[y]][col[g]] += n

    # areas: every area of a town the police publish areas for
    geo = outlines(tol)
    cases = {}
    for ai, g, n in cr["ag"]:
        if g in col:
            cases.setdefault(ai, [0] * width)[col[g]] += n
    by_code = {r[1]: (k, r) for k, r in enumerate(cr["ar"])}
    town_of = {}
    for ac, (k, r) in by_code.items():
        if r[2] in tix:
            town_of[ac[:-4]] = tix[r[2]]
    areas, miss = [], 0
    for ac, (stat, pop, fn, rings) in geo.items():
        t = town_of.get(ac[:-4])
        if t is None:
            continue
        k = by_code.get(ac, (None,))[0]
        areas.append([ac, t, stat, pop, fn, cases.get(k, [0] * width), rings])
    miss = sum(1 for ac in by_code if ac not in geo)
    res = {"v": 1, "src": cr["src"],
           "src_areas": "הלשכה המרכזית לסטטיסטיקה, אזורים סטטיסטיים 2011 עם אוכלוסיית 2019, דרך גרסאות לעם",
           "year": cr["areas_year"], "years": cr["years"], "g": [cr["g"][i] for i in show],
           "areas": areas, "towns": towns, "nat": {"pop": sum(v for v in spop.values() if v), "cases": nat}}
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(res, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(areas)} areas in {len(town_of)} towns, {miss} police areas without an outline, {len(towns)} towns,"
          f" {os.path.getsize(out) / 1e6:.2f} MB")


if __name__ == "__main__":
    a = sys.argv[1:]
    tol = 0.00008
    if "--tol" in a:
        i = a.index("--tol"); tol = float(a[i + 1]); del a[i:i + 2]
    main(a[0] if a else "crime-map.json", tol)
