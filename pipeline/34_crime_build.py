"""The data of the map tool "פשיעה במרחב" (static/js/crime.js) and of the layer "תיקי משטרה".

Official figures exactly as published: every count is shown, small ones too, and nothing is masked
(Guy, 2026-12-29: the authorities decide what to censor, we show what they publish).

Two sources meet at 2020/2021:
  2010-2020  police answers to freedom of information requests, by settlement or regional council,
             offence group and year (OVER's data/crime/cases_settlement.parquet)
  2021 on    the police's yearly files (pipeline/33_crime_fetch.py), by settlement, CBS 2011
             statistical area and police station, group, type and quarter
A case is a distinct id within a year's file; it counts once in every group it has an offence in, so
groups do not add up to the total. A regional council is counted as OVER counts it all along: without
the members the 2014-2020 answers list by name (app/services/crime/series.py, used here as it is).

Input: --files <dir of 33_crime_fetch.py>, --over <a checkout of ckan-version-tracker>,
--shapes <dir with settlement.json, stat_area.json, station.json of OVER's /api/crime/map/shapes?level=, and
js.json, OVER's /api/tables/govmap_200541_b19acb42_c2bd90e1/features?limit=5000>.
Run with a Python that has duckdb (OVER's venv).

Output, static/data/crime/:
  places.json    {"years", "police_from", "partial": {year: last quarter}, "editions", "g": [groups], "w",
                  "nat": {"pop": [by year], "y": flat year x column}, "p": [[code, name, kind t|c, cluster,
                  lng, lat, [residents by year], [cases, year x column, null = not published], [similar places], rings]]}
  areas.json     {"a": [[code, town code, area number, residents 2022, main use, rings]]}
  stations.json  {"s": [[name, region, rings]]}
  q-<places|areas|stations>.json  {"q0", "nq", "w", "d": {code: flat quarter x column}} (2021 on;
                  places also "nat", the whole country the same way)
  t<col>.json    the offences of one group: {"q0", "nq", "types", "d": [{"a", "t", "s": {code: sparse}, "n": sparse}]}
  index.json     {"g": {col: [[type, cases], ...]}}
  old.json       {code: {"drugs": {year: cases opened}, "calls": {year: calls to 100}, "villages": [[name, [cases
                  2010..2013]]]}}: the 2015-2018 answers, and a council's villages while they were named one by one
Column 0 is every offence (the police's "סעיפי הגדרה" and "שגיאת הזנה" too), then the groups of "g".
Rings are integers in 1e-5 degrees, the first point whole, then steps; a polygon's holes are left out
of "rings" only where they are under a pixel.

Usage: python -X utf8 pipeline/34_crime_build.py --files D --over D --shapes D [--out static/data/crime]
"""
import argparse
import importlib.util
import json
import os
import re
import shutil
import sys
import tempfile
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DROP = {"סעיפי הגדרה", "שגיאת הזנה", "לא צוין", "לא ידוע", "-", ""}
FROM = 2021
# The columns' order is part of the tool's links (crime=g:<column>): never reorder, add at the end.
ORDER = ["עבירות נגד גוף", "עבירות מרמה", "עבירות כלפי הרכוש", "עבירות סדר ציבורי", "עבירות כלפי המוסר", "עבירות מין",
         "עבירות בטחון", "עבירות כלכליות", "עבירות תנועה", "עבירות רשוי", "עבירות מנהליות", "שאר עבירות", "עבירות נגד אדם"]


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(ROOT, "pipeline", file))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def polys(g):
    return [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"] if g["type"] == "MultiPolygon" else []


def main():
    ap = argparse.ArgumentParser()
    for k in ("files", "over", "shapes"):
        ap.add_argument("--" + k, required=True)
    ap.add_argument("--out", default=os.path.join(ROOT, "static/data/crime"))
    a = ap.parse_args()
    sys.path.insert(0, os.path.abspath(a.over))
    thin, m25 = load("thin", "thin.py"), load("m25", "25_authorities.py")
    import duckdb
    from app.services.crime import police, police_build, series

    def rings(g, tol, small=0.0004):
        """[[outer, hole, ...], ...] encoded; holes and specks under `small` degrees are dropped."""
        out = []
        for pl in polys(g):
            rs = []
            for i, r in enumerate(pl):
                xs, ys = [p[0] for p in r], [p[1] for p in r]
                if len(r) < 4 or (max(xs) - min(xs) < small and max(ys) - min(ys) < small):
                    if i == 0:
                        break
                    continue
                rs.append(thin.enc(thin.dp([p[:2] for p in r], tol)))
            if rs:
                out.append(rs)
        return out

    # ---- the police's yearly files -> one table of rows (OVER's own reader)
    ed = json.load(open(os.path.join(a.files, "editions.json"), encoding="utf-8"))
    police.UNTYPED_GROUPS = police_build.police.UNTYPED_GROUPS = ("__none__",)      # every type is kept
    work = os.path.join(tempfile.gettempdir(), "crime-build")
    man = police_build.build({int(y): {"path": os.path.join(a.files, f"crime-{y}.csv")} for y in ed}, work)
    pyears = sorted(int(y) for y in man["years"])
    db = duckdb.connect()
    db.execute(f"CREATE TABLE r AS SELECT * FROM read_parquet('{work}/rows.parquet')".replace("\\", "/"))
    groups = [g for (g,) in db.execute("SELECT DISTINCT grp FROM r ORDER BY 1").fetchall() if g not in DROP]
    groups = [g for g in ORDER if g in groups] + [g for g in groups if g not in ORDER]
    col = {g: i + 1 for i, g in enumerate(groups)}
    w = len(groups) + 1
    q0 = pyears[0] * 4
    nq = (pyears[-1] - pyears[0]) * 4 + man["years"][str(pyears[-1])]["quarters"]
    partial = {str(y): v["quarters"] for y, v in man["years"].items() if v["quarters"] < 4}

    # ---- 2010 on by settlement and council, as OVER assembles it
    cube = []
    ends = {1: "03-31", 2: "06-30", 3: "09-30", 4: "12-31"}
    for grp in (False, True):
        for code, mun, y, g, q, n in db.execute(f"""
                SELECT coalesce(yeshuv_code::VARCHAR, ''), CASE WHEN yeshuv_code IS NULL THEN coalesce(municipal, '') ELSE '' END,
                       year, {'grp' if grp else "''"}, max(quarter), count(DISTINCT case_no)
                FROM r GROUP BY 1, 2, 3, 4""").fetchall():
            cube.append({"period_start": f"{y}-01-01", "period_end": f"{y}-{ends[man['years'][str(y)]['quarters']]}",
                         "count": n, "area_code": code, "place_raw": mun, "offence_group": g})
    old = series._published()
    d = series.assemble(old["rows"], cube, old["places"], old["councils"], old["seed"])
    years = d["years"]
    missing = [g for g in d["groups"] if g not in col and g not in DROP]
    print("groups only in the older answers:", missing)
    popy = [str(y) for y in years if y <= 2024]

    # ---- outlines
    def feats(name):
        fs = json.load(open(os.path.join(a.shapes, name + ".json"), encoding="utf-8"))["features"]
        return {str(f["properties"]["code"]): f for f in fs}
    gt, ga, gs = feats("settlement"), feats("stat_area"), feats("station")
    auth = {m25.KEY(x["name"]): x for x in m25.load().values() if "אזורית" in x["kind"]}
    members = defaultdict(list)
    for r in old["seed"]:
        members[str(r.get("local_authority_code"))].append(str(r["code"]))
    # CBS gives a West Bank settlement as a 50 m square, so its outline comes from GovMap 200541 by name;
    # a place with neither gets an octagon of about 300 m round its point.
    loose = lambda n: re.sub("[וי]", "", m25.KEY(n))
    with open(os.path.join(a.shapes, "js.json"), encoding="utf-8") as fh:
        js = {loose(f["properties"]["name_name"]): f["geometry"] for f in json.load(fh)["features"]}
    byhand = []

    def outline(code, name, xy=None):
        g = gt[code]["geometry"] if code in gt else None
        if g:
            pts = [q for pl in polys(g) for q in pl[0]]
            if max(max(q[i] for q in pts) - min(q[i] for q in pts) for i in (0, 1)) >= 0.0015:
                return g
            xy = xy or pts[0]
        for n in (name, gt[code]["properties"]["name"] if code in gt else ""):
            if loose(n) in js:
                return js[loose(n)]
        if not xy:
            return None
        byhand.append(name)
        r = 0.0027
        return {"type": "Polygon", "coordinates": [[[xy[0] + dx * r * 1.18, xy[1] + dy * r] for dx, dy in
                ((1, .4), (.4, 1), (-.4, 1), (-1, .4), (-1, -.4), (-.4, -1), (.4, -1), (1, -.4), (1, .4))]]}
    snames = {str(r["code"]): r["name"] for r in old["seed"]}
    names = {r[0]: r[1] for r in db.execute(
        "SELECT yeshuv_code::VARCHAR, arg_max(yeshuv, year) FROM r WHERE yeshuv_code IS NOT NULL GROUP BY 1").fetchall()}

    places, lost = [], []
    for code, info in d["info"].items():
        row = [series.value(d, code, g, y) for y in years for g in ["", *groups]]
        council = info["kind"] == "council"
        late = any(row[i * w] is not None for i, y in enumerate(years) if y >= 2014)
        if not late:                       # named one by one in 2010-2013 only: inside its council
            continue
        if council:
            x = auth.get(m25.KEY(series_name(info["name"])))
            g = {"type": "MultiPolygon", "coordinates": x["polys"]} if x else {
                "type": "MultiPolygon", "coordinates": [pl for m in members[code] if m in gt for pl in polys(outline(m, snames.get(m, "")) or gt[m]["geometry"])]}
        else:
            g = outline(code, info["name"], info["xy"]) or {"type": "MultiPolygon", "coordinates": []}
        rs = rings(g, 0.0004 if council else 0.0001, 0.002 if council else 0.0004)
        if not rs:
            lost.append((code, info["name"]))
        xy = info["xy"]
        if not xy and rs:
            big = max((r[0] for r in rs), key=len)
            px, py, pts = 0, 0, []
            for i in range(0, len(big), 2):
                px += big[i]; py += big[i + 1]; pts.append((px / 1e5, py / 1e5))
            xy = [sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)]
        near, _ = series.peers(d, code)
        places.append([code, info["name"] if council else (names.get(code) or info["name"]), "c" if council else "t", info["cluster"],
                       round(xy[0], 5) if xy else None, round(xy[1], 5) if xy else None,
                       [info["pop"].get(y) for y in popy], row, near, rs])
    places.sort(key=lambda p: p[1])

    nat_pop = [sum((v["pop"].get(y) or 0) for v in old["places"]["settlements"].values()) or None for y in popy]
    nat = [[0] * w for _ in years]
    con = duckdb.connect()
    foi = os.path.join(series.DATA, "cases_settlement.parquet").replace("\\", "/")
    for y, g, n in con.execute(f"SELECT year(period_start), offence_group, sum(count)::INT FROM read_parquet('{foi}') GROUP BY 1, 2").fetchall():
        c = 0 if g == "" else col.get(g)
        if c is not None and y < FROM:
            nat[years.index(y)][c] += n
    for y, g, n in db.execute("SELECT year, '', count(DISTINCT case_no) FROM r GROUP BY 1 UNION ALL "
                              "SELECT year, grp, count(DISTINCT case_no) FROM r GROUP BY 1, 2").fetchall():
        c = 0 if g == "" else col.get(g)
        if c is not None:
            nat[years.index(y)][c] = n

    shutil.rmtree(a.out, ignore_errors=True)
    os.makedirs(a.out)

    def save(name, doc):
        p = os.path.join(a.out, name)
        with open(p, "w", encoding="utf-8") as fh:
            json.dump(doc, fh, ensure_ascii=False, separators=(",", ":"))
        return os.path.getsize(p)
    save("places.json", {"v": 2, "years": years, "popy": [int(y) for y in popy], "police_from": FROM, "partial": partial,
                         "editions": {y: e["modified"][:10] for y, e in sorted(ed.items())}, "g": groups, "w": w,
                         "nat": {"pop": nat_pop, "y": [n for r in nat for n in r]}, "p": places,
                         "src": "משטרת ישראל. 2010 עד 2020: תשובות לבקשות חופש מידע. 2021 ואילך: data.gov.il"})

    covered = {x for (x,) in db.execute("SELECT DISTINCT (area_kod // 10000)::VARCHAR FROM r WHERE area_kod IS NOT NULL").fetchall()}
    areas = []
    for code, f in ga.items():
        p = f["properties"]
        if str(p["settlement"]) in covered:
            areas.append([code, str(p["settlement"]), int(code) % 10000, p.get("population"), p.get("use") or "",
                          rings(f["geometry"], 0.00004, 0.0001)])
    have = {x[0] for x in areas}
    gone = [c for (c,) in db.execute("SELECT DISTINCT area_kod::VARCHAR FROM r WHERE area_kod IS NOT NULL").fetchall() if c not in have]
    save("areas.json", {"v": 2, "pop_year": 2022, "a": areas,
                        "src": "הלשכה המרכזית לסטטיסטיקה, אזורים סטטיסטיים בחלוקת 2011, אוכלוסיית 2022"})
    save("stations.json", {"v": 2, "s": [[c, f["properties"].get("merhav") or "", rings(f["geometry"], 0.0003, 0.001)] for c, f in gs.items()],
                           "src": "אזורי תחנות: משטרת ישראל, GovMap"})

    # ---- by quarter, 2021 on. A council's quarter: its own rows and its folded members, as by the year
    listed = {c for c, l, g, y, _ in old["rows"] if l == "settlement" and g == "" and 2014 <= y < FROM}
    member = {str(r["code"]): str(r["local_authority_code"]) for r in old["seed"] if str(r.get("local_authority_code")) in old["councils"]}
    by_name = {series.si.norm(n): c for c, n in old["councils"].items()}
    by_name.update({series.si.norm(k): str(v) for k, v in series.RENAMED.items()})
    KEYS = {"places": "coalesce(yeshuv_code::VARCHAR, 'm:' || municipal)", "areas": "area_kod::VARCHAR", "stations": "station_area"}
    pcodes = {p[0] for p in places}

    def spread(k):
        """The places of the map a row's key counts in."""
        if k.startswith("m:"):
            raw = k[2:]
            c = by_name.get(series.si.norm(raw[len(series.COUNCIL):])) if raw.startswith(series.COUNCIL) else None
            return [c] if c else []
        c = member.get(k)
        return [k] + ([c] if c and k not in listed else [])
    for lvl, key in KEYS.items():
        dd = {}
        for k, qi, g, n in db.execute(f"""
                SELECT {key} AS k, (year * 4 + quarter - 1 - {q0})::INT, '', count(DISTINCT case_no) FROM r WHERE k IS NOT NULL AND quarter IS NOT NULL GROUP BY 1, 2
                UNION ALL SELECT {key} AS k, (year * 4 + quarter - 1 - {q0})::INT, grp, count(DISTINCT case_no) FROM r WHERE k IS NOT NULL AND quarter IS NOT NULL GROUP BY 1, 2, 3""").fetchall():
            c = 0 if g == "" else col.get(g)
            if c is None:
                continue
            for kk in (spread(k) if lvl == "places" else [k]):
                if lvl == "places" and kk not in pcodes:
                    continue
                dd.setdefault(kk, [0] * (nq * w))[qi * w + c] += n
        doc = {"v": 2, "q0": q0, "nq": nq, "w": w, "d": dd}
        if lvl == "places":
            doc["nat"] = [0] * (nq * w)
            for qi, g, n in db.execute(f"""SELECT (year * 4 + quarter - 1 - {q0})::INT, '', count(DISTINCT case_no) FROM r WHERE quarter IS NOT NULL GROUP BY 1
                    UNION ALL SELECT (year * 4 + quarter - 1 - {q0})::INT, grp, count(DISTINCT case_no) FROM r WHERE quarter IS NOT NULL GROUP BY 1, 2""").fetchall():
                c = 0 if g == "" else col.get(g)
                if c is not None:
                    doc["nat"][qi * w + c] = n
        print(lvl, len(dd), save(f"q-{lvl}.json", doc))

    # ---- the offences inside the groups
    typ = defaultdict(lambda: {"a": defaultdict(list), "t": defaultdict(dict), "s": defaultdict(list), "n": []})
    for short, lvl in (("n", None), ("t", "places"), ("a", "areas"), ("s", "stations")):
        key = KEYS[lvl] if lvl else "''"
        for g, t, k, qi, n in db.execute(f"""SELECT grp, coalesce(typ, 'לא צוין'), {key} AS k, (year * 4 + quarter - 1 - {q0})::INT AS qi, count(DISTINCT case_no)
                FROM r WHERE k IS NOT NULL AND quarter IS NOT NULL GROUP BY 1, 2, 3, 4 ORDER BY 4""").fetchall():
            if g not in col:
                continue
            x = typ[(col[g], t)]
            if short == "n":
                x["n"] += [qi, n]
            elif short == "t":
                for kk in spread(k):
                    if kk in pcodes:
                        x["t"][kk][qi] = x["t"][kk].get(qi, 0) + n
            else:
                x[short][k] += [qi, n]
    index = {}
    for c in range(1, w):
        ts = sorted((t for t in typ if t[0] == c), key=lambda t: -sum(typ[t]["n"][1::2]))
        index[c] = [[t[1], sum(typ[t]["n"][1::2])] for t in ts]
        save(f"t{c}.json", {"v": 2, "q0": q0, "nq": nq, "types": [t[1] for t in ts],
                            "d": [{**typ[t], "t": {k: [v for kv in sorted(q.items()) for v in kv] for k, q in typ[t]["t"].items()}} for t in ts]})
    save("index.json", {"v": 2, "g": index})

    # ---- older answers about drugs and calls to 100, by authority
    extra = {}
    of = os.path.join(a.over, "data/crime_outcomes.parquet").replace("\\", "/")
    for s, code, y, n in con.execute(f"""SELECT series, area_code, year(period_start), sum(count)::INT FROM read_parquet('{of}')
            WHERE series IN ('drugs_offence.opened', 'calls.events') AND grain = 'quarter' AND area_code <> '' AND offence_group = '' AND offence_type = ''
            GROUP BY 1, 2, 3 ORDER BY 3""").fetchall():
        if code in pcodes:
            extra.setdefault(code, {}).setdefault("drugs" if s.startswith("drugs") else "calls", {})[str(y)] = n
    # 2010-2013 name every village one by one, and later years only its council: kept for the council's card
    vill = defaultdict(list)
    for code, info in d["info"].items():
        c = member.get(code)
        if c and code not in pcodes and info["kind"] != "council":
            vill[c].append([info["name"], [series.value(d, code, "", y) for y in range(2010, 2014)]])
    for c, v in vill.items():
        extra.setdefault(c, {})["villages"] = sorted(v)
    print("outlines drawn as a small octagon:", byhand)
    save("old.json", {"v": 2, "d": extra, "drugs_to": "2018-06", "calls_to": "2017-05"})
    print(f"{len(places)} places ({sum(p[2] == 'c' for p in places)} councils), no outline: {lost}\n"
          f"{len(areas)} areas, police areas without an outline: {len(gone)}; {len(gs)} stations; years {years[0]}-{years[-1]}, {nq} quarters\n"
          f"nat {dict(zip(years, [n[0] for n in nat]))}\nold {len(extra)}; "
          f"{sum(os.path.getsize(os.path.join(a.out, f)) for f in os.listdir(a.out)) / 1e6:.1f} MB")


def series_name(n):
    return re.sub(r"^מועצה אזורית ", "", n)


if __name__ == "__main__":
    main()
