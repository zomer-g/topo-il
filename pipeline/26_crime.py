"""Israel Police crime records (data.gov.il crime_records_data) as a built-in analysis source.

The free question said OVER has no crime data: the police tables have no geometry, so the geo
catalogue our layer search reads never lists them. This turns them into two small files the
analysis engine loads like its other sources.

Input: OVER's copies of the yearly tables, one row per offence of a case (a case with several
offences has several rows), downloaded as CSV from OVER's public append route (about 100 MB a
year, a few minutes each; --cache keeps them):
  FictiveIDNumber (the case), Year, Quarter, YeshuvKod/Yeshuv (about 250 towns),
  municipalKod/municipalName (set instead of the town for the villages of a regional council,
  which the police publish together, and for "מקום אחר" / "ישוב פלסטיני"), StatisticAreaKod/
  StatisticArea (CBS 2011 statistical area, town code x 10,000 + area), StatisticGroup (15 groups),
  StatisticType (about 160 types). Rows repeated across OVER's loads do not matter: every count
  is of distinct case ids.

Places: a town by its CBS settlement code (the CBS point layer gives its name and point, the same
names as static/data/settlements.json, so a join on the name is exact); its authority from the
GovMap 125 boundaries (pipeline/25_authorities.py: a city or local council by name, else the
boundary that holds the point); a regional council's villages by the council's name.

Output (static/data/crime.json):
  {"v": 1, "src", "years", "g": [groups], "gc": [police group codes], "t": [[type, group index, police type code]], "p": [[place, town, town code,
   authority, authority code, kind, lng, lat]], "y": [[year, place, type, cases]],
   "areas_year", "ar": [[area name, area code, place, lng, lat of the 2011 area]], "a": [[area, type, cases]]}
"y" is per year, place and offence type (all years); "a" per statistical area and type, the
latest year only. "cases" counts distinct cases, so a case with two offence types counts once in
each: summing types gives offences, not cases.

Also "yg" [[year, place, group or -1 for any offence, cases]] and "ag" [[area, group or -1, cases]]:
distinct cases per offence group, since summing the types counts a case once per type (6% to 35%
too many in a group). --areas writes the CBS 2011 statistical areas with their 2022 population
(static/data/stat-areas-2011.json, the "stat_areas" source).

Since 2026-12-29 the yearly files come from pipeline/33_crime_fetch.py (data.gov.il itself): give its
folder as --cache.

Usage: python -I pipeline/26_crime.py static/data/crime.json --areas static/data/stat-areas-2011.json --cache <dir>
Rerun when the police publish a new year (add it to TABLES, and move FULL when the year is whole).
"""
import http.client
import importlib.util
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

TABLES = {  # year -> OVER dataset id of the police table
    2021: "97dc679b-810a-4b8c-91b2-95304781472c",
    2022: "5fe1a12f-27cd-484e-9995-37cf61d61aab",
    2023: "daa38036-0de5-4bbe-9226-c929e9267453",
    2024: "a7958e37-2086-4514-a302-48fc1e71d687",
    2025: "69a37f7d-b7c0-4563-9aaf-0e928322d0af",
    2026: None,
}
FULL = 2025          # the last year the police have published whole; 2026 is quarters 1 to 3
CSV = "https://www.over.org.il/api/append/{}/download.csv"
POINTS = "append_cbs_pub_file_ddf6e5c7_e6182f55"   # CBS settlement points (15_settlements.py)
# The police's StatisticAreaKod is the CBS 2011 division (YISHUV_STAT11: town code x 10,000 + area, no
# padding; all 1,776 codes of 2025 are there, a third are missing from the 2022 division): the 2011
# areas with their 2022 population give each area its population and middle point.
STAT11 = "append_cbs_pub_file_903aed88_72ab26e6"
FEAT = "https://www.over.org.il/api/tables/{}/features?limit=5000&offset={}"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HDR = {"User-Agent": "topo-il pipeline", **({"X-API-Key": os.environ["OVER_API_KEY"]} if os.environ.get("OVER_API_KEY") else {})}

spec = importlib.util.spec_from_file_location("auth25", os.path.join(ROOT, "pipeline", "25_authorities.py"))
auth25 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(auth25)


def retry(fn, *a):
    """OVER answers 503 "the archive is busy" now and then: wait and try again, up to 6 times."""
    for i in range(6):
        try:
            return fn(*a)
        except urllib.error.HTTPError as e:
            if e.code not in (429, 502, 503, 504) or i == 5:
                raise
            print(f"OVER {e.code}, again in {30 * (i + 1)} s", file=sys.stderr)
            time.sleep(30 * (i + 1))
        except (http.client.IncompleteRead, urllib.error.URLError, ConnectionError, TimeoutError) as e:
            if i == 5:
                raise
            print(f"cut off ({type(e).__name__}), again in {30 * (i + 1)} s", file=sys.stderr)
            time.sleep(30 * (i + 1))


def fetch_csv(year, cache):
    path = os.path.join(cache, f"crime-{year}.csv") if cache else None
    if path and os.path.exists(path) and os.path.getsize(path) > 1000:
        return open(path, encoding="utf-8-sig", newline="")
    req = urllib.request.Request(CSV.format(TABLES[year]), headers=HDR)
    data = urllib.request.urlopen(req, timeout=1800).read()   # one at a time: OVER answers "busy" to parallel ones
    if not data.lstrip(b"\xef\xbb\xbf").startswith(b"FictiveIDNumber"):
        sys.exit(f"{year}: not the police CSV: {data[:200]!r}")
    if path:
        with open(path, "wb") as fh:
            fh.write(data)
        return open(path, encoding="utf-8-sig", newline="")
    return io.StringIO(data.decode("utf-8-sig"))


def read_rows(fh):
    """The CSV split on commas by hand: no value holds a comma, but some open with a stray quote
    ("אזור בית ספר...) that a CSV reader takes as a field running for megabytes, and 2021's rows often
    lack the last column."""
    head = fh.readline().lstrip("\ufeff").rstrip("\r\n").split(",")
    for line in fh:
        vals = line.rstrip("\r\n").split(",")
        if len(vals) < 19:
            continue
        yield {k: v.strip('"').replace('""', '"') for k, v in zip(head, vals)}


def code(v):
    try:
        return str(int(float(v)))
    except (TypeError, ValueError):
        return ""


def cbs_points():
    out, off = {}, 0
    while True:
        fs = json.load(urllib.request.urlopen(urllib.request.Request(FEAT.format(POINTS, off), headers=HDR), timeout=120))["features"]
        for f in fs:
            p, g = f["properties"], f.get("geometry") or {}
            try:
                c = int(float(p.get("SETL_CODE")))
            except (TypeError, ValueError):
                continue
            name = re.sub(r"\s+", " ", (p.get("HEB_NAME") or "").strip())
            if name and g.get("type") == "Point" and c not in out:
                out[c] = (name, g["coordinates"][0], g["coordinates"][1])
        if len(fs) < 5000:
            return out
        off += 5000


def stat11():
    """{code: [code, town, area number, population, lng, lat, main function]} of the CBS 2011 areas."""
    out, off = {}, 0
    while True:
        fs = json.load(urllib.request.urlopen(urllib.request.Request(FEAT.format(STAT11, off), headers=HDR), timeout=300))["features"]
        for f in fs:
            p, g = f["properties"], f.get("geometry") or {}
            c = code(p.get("YISHUV_STAT11"))
            if not c or g.get("type") not in ("Polygon", "MultiPolygon"):
                continue
            polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
            ring = max((pl[0] for pl in polys), key=len)
            lng, lat = sum(x for x, _ in ring) / len(ring), sum(y for _, y in ring) / len(ring)
            try:
                pop = int(float(p.get("Pop_Total")))
            except (TypeError, ValueError):
                pop = None
            out[c] = [c, clean(p.get("Shem_Yishuv")), code(p.get("STAT11")), pop, round(lng, 5), round(lat, 5),
                      clean(p.get("Main_Function_Txt"))]
        if len(fs) < 5000:
            return out
        off += 5000


def clean(s):
    return re.sub(r"\s+", " ", (s or "").strip())


def main(out, cache=None, areas_out=None):
    sys.stdout.reconfigure(encoding="utf-8")   # -I ignores PYTHONIOENCODING
    if cache:
        os.makedirs(cache, exist_ok=True)
    pts = retry(cbs_points)
    sa = retry(stat11)
    auth = retry(auth25.load)
    owner = auth25.owner_fn(auth)
    by_name = {auth25.KEY(a["name"]): a for a in auth.values()}
    ajs = json.load(open(os.path.join(ROOT, "static/data/authorities.json"), encoding="utf-8"))
    ix = {c: i for i, c in enumerate(ajs["cols"])}
    amid = {r[ix["code"]]: (r[ix["lng"]], r[ix["lat"]]) for r in ajs["a"]}

    places, pix = [], {}            # place key -> index
    groups, gix, types, tix, gcodes = [], {}, [], {}, []
    cells = {}                      # (year, place, type) -> set of cases
    acells, areas, arix = {}, [], {}
    gcells, agcells = {}, {}         # the same per offence group, and -1 for any offence: distinct cases
    last = FULL                     # the areas are of the last whole year
    lost_town = set()

    def place_of(r):
        code_, town = code(r.get("YeshuvKod")), clean(r.get("Yeshuv"))
        if code_ and town:
            k = ("t", code_)
            if k not in pix:
                c = int(code_)
                name, x, y = pts.get(c, (town, None, None))
                if c not in pts:
                    lost_town.add(town)
                a = owner(name, x, y) if x is not None else by_name.get(auth25.KEY(name))
                lng, lat = (x, y) if x is not None else (amid.get(a["code"]) if a else (None, None))
                pix[k] = len(places)
                places.append([name, name, str(c), a["name"] if a else "", a["code"] if a else "", "יישוב",
                               round(lng, 5) if lng else None, round(lat, 5) if lat else None])
            return pix[k]
        muni = clean(r.get("municipalName"))
        k = ("m", muni)
        if k not in pix:
            a = by_name.get(auth25.KEY(re.sub(r"^מועצה אזורית\s*", "", muni))) if muni.startswith("מועצה אזורית") else None
            lng, lat = amid.get(a["code"], (None, None)) if a else (None, None)
            label = (f"יישובי {a['name']}" if a else muni) or "ללא מקום"
            pix[k] = len(places)
            places.append([label, "", "", a["name"] if a else "", a["code"] if a else "",
                           "יישובי מועצה אזורית" if a else "אחר", lng, lat])
        return pix[k]

    for year in sorted(TABLES):
        n = 0
        for r in read_rows(retry(fetch_csv, year, cache)):
            case = r.get("FictiveIDNumber")
            if not case:
                continue
            n += 1
            g, t = clean(r.get("StatisticGroup")) or "לא ידוע", clean(r.get("StatisticType")) or "לא ידוע"
            if g not in gix:
                gix[g] = len(groups); groups.append(g); gcodes.append(code(r.get("StatisticGroupKod")))
            if (g, t) not in tix:
                tix[(g, t)] = len(types); types.append([t, gix[g], code(r.get("StatisticTypeKod"))])
            p, ti = place_of(r), tix[(g, t)]
            cells.setdefault((year, p, ti), set()).add(case)
            gi = gix[g]
            gcells.setdefault((year, p, gi), set()).add(case)
            gcells.setdefault((year, p, -1), set()).add(case)
            if year == last:
                ac, an = code(r.get("StatisticAreaKod")), clean(r.get("StatisticArea"))
                if ac:
                    if ac not in arix:
                        s11 = sa.get(ac)
                        arix[ac] = len(areas); areas.append([an or ac, ac, p, s11[4] if s11 else None, s11[5] if s11 else None])
                    acells.setdefault((arix[ac], ti), set()).add(case)
                    agcells.setdefault((arix[ac], gi), set()).add(case)
                    agcells.setdefault((arix[ac], -1), set()).add(case)
        print(f"{year}: {n:,} rows", file=sys.stderr)
    y = [[yr, p, t, len(s)] for (yr, p, t), s in sorted(cells.items())]
    a = [[ar, t, len(s)] for (ar, t), s in sorted(acells.items())]
    yg = [[yr, p, g, len(s)] for (yr, p, g), s in sorted(gcells.items())]
    ag = [[ar, g, len(s)] for (ar, g), s in sorted(agcells.items())]
    doc = {"v": 1, "src": "משטרת ישראל, נתוני פשיעה (data.gov.il), דרך גרסאות לעם", "years": sorted(TABLES),
           "g": groups, "gc": gcodes, "t": types, "p": places, "y": y, "yg": yg,
           "areas_year": last, "ar": areas, "a": a, "ag": ag}
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, separators=(",", ":"))
    miss = sum(1 for r in areas if r[1] not in sa)
    if areas_out:
        sdoc = {"v": 1, "src": "הלשכה המרכזית לסטטיסטיקה, אזורים סטטיסטיים 2011 עם אוכלוסיית 2022, דרך גרסאות לעם",
                "cols": ["code", "town", "stat", "population", "lng", "lat", "function"], "a": sorted(sa.values())}
        with open(areas_out, "w", encoding="utf-8") as fh:
            json.dump(sdoc, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(sa)} CBS 2011 areas, {miss} police areas not among them; {len(yg):,} town group rows, {len(ag):,} area group rows")
    print(f"{len(places)} places, {len(types)} types, {len(y):,} town rows, {len(areas):,} areas, {len(a):,} area rows,"
          f" {os.path.getsize(out):,} bytes; towns without a CBS point: {sorted(lost_town)}")


if __name__ == "__main__":
    args = sys.argv[1:]
    cache = areas = None
    if "--cache" in args:
        i = args.index("--cache"); cache = args[i + 1]; del args[i:i + 2]
    if "--areas" in args:
        i = args.index("--areas"); areas = args[i + 1]; del args[i:i + 2]
    main(args[0] if args else "crime.json", cache, areas)
