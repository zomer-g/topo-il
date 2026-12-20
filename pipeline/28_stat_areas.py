"""CBS 2022 statistical areas and the CBS crosswalk from the 2011 areas, as built-in analysis sources.

The police crime records (26_crime.py) give the CBS 2011 statistical area. The CBS published the
2022 division with 2024 population, and a crosswalk between the two divisions; OVER holds both
(2026-12-21):
  append_cbs_pub_file_a74ad779_a13c151c  the 2022 areas (3,858 polygons, Pop_Total of 2024)
  append_cbs_pub_file_9d5efea1_467188e7_74c626c4  the crosswalk (2,943 pairs of a 2011 and a 2022
      area that share ground; no geometry, so read as CSV from OVER's append route)

Outputs:
  static/data/stat-areas-2022.json {"v": 1, "src", "cols", "a": [[area_code_2022, town code, town,
      area number, population 2024, main function, religion, lng, lat]]}  (the "stat_areas_2022" source)
  static/data/stat-area-xwalk.json {"v": 1, "src", "cols", "x": [[area_code (2011), area_code_2022,
      town code 2011, town 2011, town code 2022, town 2022, change code, change]]}  ("stat_area_xwalk")
Codes are text without padding (town code x 10,000 + area), as in crime.json. Only towns divided into
areas are in the crosswalk (146 towns); the 1,243 towns that are one area in 2022 are not.

TypeChangeCode: 1 same, 2 same with a new code, 7 full merge, 9 whole area plus ground (an area's
counts move to 2022 exactly); 3 full split, 4 partial split, 5 first division, 6 split and merge
(they do not: one 2011 area has several 2022 parts, up to 18).

Usage: python -I pipeline/28_stat_areas.py static/data/stat-areas-2022.json static/data/stat-area-xwalk.json
Rerun when the CBS publishes new population figures for the 2022 areas.
"""
import csv
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

AREAS22 = "append_cbs_pub_file_a74ad779_a13c151c"
XWALK = ("467188e7-909c-4bb8-b8f2-c8f67ad79173", "append_cbs_pub_file_9d5efea1_467188e7_74c626c4")
FEAT = "https://www.over.org.il/api/tables/{}/features?limit=5000&offset={}"
CSV = "https://www.over.org.il/api/append/{}/download.csv?table={}&current=true"
HDR = {"User-Agent": "topo-il pipeline", **({"X-API-Key": os.environ["OVER_API_KEY"]} if os.environ.get("OVER_API_KEY") else {})}
MOVES = {1, 2, 7, 9}


def get(url, timeout=300):
    for k in range(6):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=HDR), timeout=timeout).read()
        except urllib.error.HTTPError as e:
            if e.code not in (429, 502, 503, 504) or k == 5:
                raise
        except (urllib.error.URLError, ConnectionError, TimeoutError):
            if k == 5:
                raise
        time.sleep(30 * (k + 1))


def code(v):
    try:
        return str(int(float(str(v).strip())))
    except (TypeError, ValueError):
        return None


def clean(s):
    return re.sub(r"\s+", " ", str(s or "").strip())


def areas22():
    out, off = [], 0
    while True:
        fs = json.loads(get(FEAT.format(AREAS22, off)))["features"]
        for f in fs:
            p, g = f["properties"], f.get("geometry") or {}
            c = code(p.get("YISHUV_STAT22"))
            if not c or g.get("type") not in ("Polygon", "MultiPolygon"):
                continue
            polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
            ring = max((pl[0] for pl in polys), key=len)
            lng, lat = sum(x for x, _ in ring) / len(ring), sum(y for _, y in ring) / len(ring)
            pop = code(p.get("Pop_Total"))
            out.append([c, code(p.get("SEMEL_YISHUV")), clean(p.get("SHEM_YISHUV")), code(p.get("STAT22")),
                        int(pop) if pop else None, clean(p.get("Main_Function_Txt")), clean(p.get("Religion_yishuv_Txt")),
                        round(lng, 5), round(lat, 5)])
        if len(fs) < 5000:
            return out
        off += 5000


def xwalk():
    text = get(CSV.format(*XWALK), timeout=600).decode("utf-8-sig")
    out = []
    for r in csv.DictReader(io.StringIO(text)):
        a, b, t = code(r.get("YISHUV_STAT11")), code(r.get("YESHUV_STAT_2022")), code(r.get("TypeChangeCode"))
        if not (a and b and t):            # the CBS sheet's Hebrew header row ("קוד זיהוי") and blanks
            continue
        out.append([a, b, code(r.get("LocalityCode2011")), clean(r.get("LocNameHeb2011")), code(r.get("LocalityCode2022")),
                    clean(r.get("LocNameHeb2022")), int(t), clean(r.get("TypeChangeHeb"))])
    return out


def main(out22, outx):
    sys.stdout.reconfigure(encoding="utf-8")
    a = areas22()
    x = xwalk()
    codes22 = {r[0] for r in a}
    lost = {r[1] for r in x} - codes22
    a11 = {r[0] for r in x}
    moving = {r[0] for r in x if r[6] in MOVES}
    split = a11 - moving
    print(f"{len(a):,} areas of 2022, population {sum(r[4] or 0 for r in a):,}; crosswalk {len(x):,} pairs, "
          f"{len(a11):,} areas of 2011 ({len(moving):,} move exactly, {len(split):,} split), "
          f"{len({r[1] for r in x}):,} of 2022; 2022 codes missing from the layer: {len(lost)}")
    src = "הלשכה המרכזית לסטטיסטיקה, דרך גרסאות לעם (over.org.il)"
    json.dump({"v": 1, "src": src, "table": AREAS22,
               "cols": ["area_code_2022", "town_code", "town", "stat", "population", "function", "religion", "lng", "lat"], "a": a},
              open(out22, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    json.dump({"v": 1, "src": src, "table": XWALK[1],
               "cols": ["area_code", "area_code_2022", "town_code", "town", "town_code_2022", "town_2022", "change_code", "change"], "x": x},
              open(outx, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    for p in (out22, outx):
        print(p, os.path.getsize(p))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
