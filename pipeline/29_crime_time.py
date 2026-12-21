"""Crime by quarter, for the timeline of the map tool "פשיעה במרחב" (static/js/crime.js).

Reads the Israel Police yearly tables (data.gov.il crime_records_data, OVER's CSV copies, the same
download and reader as pipeline/26_crime.py; --cache keeps them) and static/data/crime-map.json
(pipeline/27_crime_map.py: which towns, areas and offence groups the map shows), and counts distinct
cases per quarter for every town and every CBS 2011 statistical area of the map. Every year from 2021
carries both the quarter and the statistical area, not only the latest one.

Output (static/data/crime-time.json):
  {"v": 1, "src", "q0": first quarter as year * 4 + quarter - 1, "nq": number of quarters, "w": columns,
   "towns": {town code: counts}, "areas": {area code: counts}, "nat": counts}
"counts" is one flat list, quarter by quarter, of "w" columns each: index 0 every offence (the police's
"סעיפי הגדרה" and "שגיאת הזנה" too), then the groups of crime-map.json's "g" in order, so
counts[q * w + col]. A case is counted in the quarter the police give it; the four quarters of a year
add up to the year in crime-map.json (a case open in two places counts in both).

The offences inside the groups (the police's StatisticType, about 170) go to one file per group,
static/data/crime-types/g<col>.json (col as above), loaded only when a viewer picks an offence:
  {"v": 1, "q0", "nq", "types": [names], "d": [per type {"a": {area: sparse}, "t": {town: sparse}, "n": sparse}]}
"sparse" is [quarter, cases, quarter, cases, ...] for the quarters with cases. And an index,
static/data/crime-types/index.json: {"v": 1, "g": {col: [[type name, cases 2021 on], ...]}}, the
types of each group largest first, so the tool lists them without loading the counts.

Usage: python -I pipeline/29_crime_time.py static/data/crime-time.json --cache <dir>
Rerun after 26_crime.py and 27_crime_map.py, when the police publish a new year.
"""
import importlib.util
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location("crime26", os.path.join(ROOT, "pipeline", "26_crime.py"))
c26 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(c26)


def main(out, cache):
    cm = json.load(open(os.path.join(ROOT, "static/data/crime-map.json"), encoding="utf-8"))
    col = {g: k + 1 for k, g in enumerate(cm["g"])}
    w = len(cm["g"]) + 1
    towns = {t[1] for t in cm["towns"]}
    areas = {a[0] for a in cm["areas"]}
    years = sorted(c26.TABLES)
    q0, nq = years[0] * 4, len(years) * 4
    tc, ac, nc = {}, {}, {}   # (key, quarter, column) -> cases (a set of case ids while the year is read)
    xt = {}                   # (group col, type) -> {"a": {(area, qi): n}, "t": {...}, "n": {qi: n}}
    for year in years:
        n = 0
        ytc, yac, ync, yx = {}, {}, {}, {}
        for r in c26.read_rows(c26.retry(c26.fetch_csv, year, cache)):
            case = r.get("FictiveIDNumber")
            qs = (r.get("Quarter") or "").strip().upper().lstrip("Q")
            if not case or qs not in ("1", "2", "3", "4"):
                continue
            try:
                yr = int(float(r.get("Year") or year))
            except ValueError:
                yr = year
            qi = yr * 4 + int(qs) - 1 - q0
            if not 0 <= qi < nq:
                continue
            n += 1
            cols = [0]
            k = col.get(c26.clean(r.get("StatisticGroup")))
            if k:
                cols.append(k)
            t, a = c26.code(r.get("YeshuvKod")), c26.code(r.get("StatisticAreaKod"))
            for c in cols:
                ync.setdefault((qi, c), set()).add(case)
                if t in towns:
                    ytc.setdefault((t, qi, c), set()).add(case)
                if a in areas:
                    yac.setdefault((a, qi, c), set()).add(case)
            if k:
                ty = (k, c26.clean(r.get("StatisticType")) or "לא ידוע")
                yx.setdefault((ty, "n", qi), set()).add(case)
                if t in towns:
                    yx.setdefault((ty, "t", (t, qi)), set()).add(case)
                if a in areas:
                    yx.setdefault((ty, "a", (a, qi)), set()).add(case)
        # the year's quarters are complete: keep counts, not the case ids
        for src, dst in ((ytc, tc), (yac, ac), (ync, nc)):
            for key, cs in src.items():
                dst[key] = len(cs)
        for (ty, kind, key), cs in yx.items():
            xt.setdefault(ty, {"a": {}, "t": {}, "n": {}})[kind][key] = len(cs)
        del ytc, yac, ync, yx
        print(f"{year}: {n:,} rows", file=sys.stderr)

    def flat(cells):
        res = {}
        for (key, qi, c), s in cells.items():
            res.setdefault(key, [0] * (nq * w))[qi * w + c] = s
        return res
    nat = [0] * (nq * w)
    for (qi, c), s in nc.items():
        nat[qi * w + c] = s
    doc = {"v": 1, "src": cm["src"], "q0": q0, "nq": nq, "w": w, "towns": flat(tc), "areas": flat(ac), "nat": nat}
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(doc['towns'])} towns, {len(doc['areas'])} areas, {nq} quarters, {os.path.getsize(out) / 1e6:.2f} MB", file=sys.stderr)

    # the offences, one file per group
    tdir = os.path.join(os.path.dirname(os.path.abspath(out)), "crime-types")
    os.makedirs(tdir, exist_ok=True)
    index = {}
    for k in sorted({ty[0] for ty in xt}):
        tys = sorted((ty for ty in xt if ty[0] == k), key=lambda ty: -sum(xt[ty]["n"].values()))
        index[k] = [[ty[1], sum(xt[ty]["n"].values())] for ty in tys]
        d = []
        for ty in tys:
            x = xt[ty]
            def sp(cells):
                res = {}
                for (key, qi), v in sorted(cells.items(), key=lambda kv: kv[0][1]):
                    res.setdefault(key, []).extend([qi, v])
                return res
            nn = []
            for qi, v in sorted(x["n"].items()):
                nn += [qi, v]
            d.append({"a": sp(x["a"]), "t": sp(x["t"]), "n": nn})
        with open(os.path.join(tdir, f"g{k}.json"), "w", encoding="utf-8") as fh:
            json.dump({"v": 1, "q0": q0, "nq": nq, "types": [ty[1] for ty in tys], "d": d}, fh, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(tdir, "index.json"), "w", encoding="utf-8") as fh:
        json.dump({"v": 1, "g": index}, fh, ensure_ascii=False, separators=(",", ":"))
    size = sum(os.path.getsize(os.path.join(tdir, f)) for f in os.listdir(tdir))
    print(f"{sum(len(v) for v in index.values())} offences in {len(index)} groups, {size / 1e6:.2f} MB", file=sys.stderr)


if __name__ == "__main__":
    a = sys.argv[1:]
    cache = None
    if "--cache" in a:
        i = a.index("--cache"); cache = a[i + 1]; del a[i:i + 2]
    if cache:
        os.makedirs(cache, exist_ok=True)
    main(a[0] if a else "crime-time.json", cache)
