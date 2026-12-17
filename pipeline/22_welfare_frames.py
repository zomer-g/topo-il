"""Welfare frames supervised by the Ministry of Welfare and Social Security, for the map layer
"מסגרות רווחה" (static/js/welfare.js, design in docs/welfare-frames.md).

Input: OVER's mirror of data.gov.il "מסגרות הרווחה שבפיקוח משרד הרווחה והביטחון החברתי"
(table append_welfare_frames_7820e576, one row per active frame, about 9,250, a single snapshot),
read as OVER's CSV download (all rows, also those without coordinates), with the points from
OVER's GeoJSON route /api/tables/<t>/features (WGS84, converted by OVER from the ITM GisX/GisY).

Output: static/data/welfare-frames.json (force-added past the data/ ignore):
  {"v": 1, "date", "src", "types": [...], "own": [...], "orgs": [...], "rel": [...], "edu": [...],
   "cols": [...], "f": [[...], ...],             one row per frame with an address and a point
   "towns": {name: [population or 0, frames, places, frames without an address]}}
Each frame row follows "cols": lng, lat, id, name, audience code, type index, ownership index,
operator index (-1 none), capacity, gender (0 unknown, 1 male, 2 female), age from, age to,
religion index (-1), stream index (-1), sub-classification, address, settlement, authority,
since (mm/yyyy), phone, approximate (0/1).

Audiences (by Head_Department): k children and youth, y youth and young adults at risk (with
שיקום הנוער, חסות הנוער, מבחן נוער and the boarding yeshivas of מוסדות ציבור), e senior citizens,
d disabilities (מש"ה, autism, rehabilitation, the blind), f family, women, addiction, probation,
absorption.

Privacy and placement:
  - the manager's name (Maneger_Name) is never read out; mobile numbers are dropped, landlines kept.
  - a frame the ministry published without an address or without coordinates is not drawn (the
    ministry left out the addresses of hostels for young women, for one); it is only counted in its
    settlement's line, as "פורסמו בלי כתובת".
  - many frames share one point (the town's welfare office or centre, not the frame): a point
    shared by 3 or more frames with 2 or more different addresses is marked approximate, and its
    frames are spread on a small spiral (a few metres) so each can be clicked.

    python -I pipeline/22_welfare_frames.py static/data/welfare-frames.json [--cache dir]

Rerun when the ministry updates the dataset (OVER keeps its versions).
"""
import csv
import io
import json
import math
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter, defaultdict

TABLE = "append_welfare_frames_7820e576"
CSV_URL = "https://www.over.org.il/api/append/7820e576-fdba-4c73-85e6-2258c125cc5b/download.csv"
API = "https://www.over.org.il/api/tables"
HERE = os.path.dirname(os.path.abspath(__file__))
SETTLEMENTS = os.path.join(HERE, "..", "static", "data", "settlements.json")

AUD = {
    "ילד ונוער": "k",
    "נוער וצעירים": "y", "שיקום הנוער": "y", "חסות הנוער": "y", "מבחן נוער": "y", "מוסדות ציבור": "y",
    "אזרחים ותיקים": "e",
    "אגף מש\"ה": "d", "אוטיסטים": "d", "שיקום ונכים": "d", "השרות לעיוור": "d", "מנהל מוגבלויות": "d",
    "רווחת הפרט ומש`": "f", "נשים ונערות": "f", "נפגעי התמכרויות": "f", "מבחן מבוגרים": "f", "מנהלת קליטה": "f",
}
COLS = ["lng", "lat", "id", "name", "a", "t", "o", "org", "cap", "g", "a0", "a1", "rel", "edu", "sc",
        "addr", "city", "auth", "from", "tel", "ap"]


def get(url, binary=False):
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "omap-pipeline", **({"X-API-Key": os.environ["OVER_API_KEY"]} if os.environ.get("OVER_API_KEY") else {})})
            data = urllib.request.urlopen(req, timeout=180).read()
            return data if binary else json.loads(data)
        except Exception as e:  # noqa: BLE001
            print("retry", url[:90], e, file=sys.stderr)
            time.sleep(15 * (attempt + 1))
    sys.exit(f"OVER did not answer: {url}")


def pull_points():
    out, off, lim = {}, 0, 5000
    while True:
        q = urllib.parse.urlencode({"bbox": "34,29,36.5,33.5", "columns": "Misgeret_Id",
                                    "limit": lim, "offset": off})
        d = get(f"{API}/{TABLE}/features?{q}")
        f = d["features"]
        for x in f:
            if x.get("geometry"):
                out[str(x["properties"]["Misgeret_Id"])] = x["geometry"]["coordinates"]
        print(f"{off + len(f)} points", file=sys.stderr)
        if len(f) < d.get("limit", lim) or not f:
            return out
        off += len(f)
        time.sleep(2.5)  # OVER allows 30 requests a minute on this route


def clean(s):
    return re.sub(r"\s+", " ", str(s or "")).strip()


def norm(s):
    """Settlement names as both lists spell them: no brackets, spaces, dashes or quotes; יי and וו as one."""
    s = re.sub(r"\(.*?\)", "", str(s or ""))
    s = re.sub(r"[\s\-־'\"`׳״]", "", s)
    return s.replace("יי", "י").replace("וו", "ו")


def num(s):
    try:
        return int(float(str(s).strip()))
    except ValueError:
        return 0


def phone(s):
    """A landline or a 07x line as 0X-XXXXXXX; mobiles (05x) and empty values are dropped."""
    d = re.sub(r"\D", "", str(s or ""))
    if len(d) < 8 or set(d) == {"0"}:
        return ""
    if not d.startswith("0"):
        d = "0" + d
    if d.startswith("05") or len(d) not in (9, 10):
        return ""
    cut = 3 if d.startswith("07") else 2
    return d[:cut] + "-" + d[cut:]


def main(out, cache=None):
    if cache and os.path.exists(os.path.join(cache, "wf.csv")):
        text = open(os.path.join(cache, "wf.csv"), encoding="utf-8-sig").read()
        pts = json.load(open(os.path.join(cache, "wf-points.json"), encoding="utf-8"))
    else:
        text = get(CSV_URL, binary=True).decode("utf-8-sig")
        pts = pull_points()
        if cache:
            os.makedirs(cache, exist_ok=True)
            open(os.path.join(cache, "wf.csv"), "w", encoding="utf-8").write(text)
            json.dump(pts, open(os.path.join(cache, "wf-points.json"), "w", encoding="utf-8"))
    rows = list(csv.DictReader(io.StringIO(text)))
    print(f"{len(rows)} rows, {len(pts)} with a point", file=sys.stderr)
    date = max((r.get("first_seen") or "")[:10] for r in rows)

    # which points are a town-level stand-in rather than the frame's own place
    at = defaultdict(list)
    for r in rows:
        c = pts.get(r["Misgeret_Id"])
        if c and clean(r["Adrees"]):
            at[(round(c[0], 5), round(c[1], 5))].append(r)
    approx = {k for k, v in at.items() if len(v) >= 3 and len({clean(x["Adrees"]) for x in v}) >= 2}

    def ftype(r):
        return clean(r["Type_Descr"]).replace(")מע\"ש(", "(מע\"ש)")

    def org(r):
        o = re.sub(r"^\d+\s*", "", clean(r["Organization"]))
        return "" if o == "ללא ארגון" else o

    def opt(v, none):
        v = clean(v)
        return "" if v == none else v

    rows = [r for r in rows if clean(r["Head_Department"]) in AUD]
    lists = {
        "types": sorted({ftype(r) for r in rows}),
        "own": sorted({clean(r["Owner_Code_Descr"]) for r in rows} - {""}),
        "orgs": sorted({org(r) for r in rows} - {""}),
        "rel": sorted({opt(r["Religion"], "לא משויך") for r in rows} - {""}),
        "edu": sorted({opt(r["Educate"], "אחר") for r in rows} - {""}),
    }
    ix = {k: {v: i for i, v in enumerate(vs)} for k, vs in lists.items()}

    towns = defaultdict(lambda: [0, 0, 0, 0])
    frames, seen = [], Counter()
    for r in rows:
        city = clean(r["City_Name"])
        cap = num(r["Actual_Capacity"])
        tw = towns[city]
        tw[1] += 1
        tw[2] += cap
        c = pts.get(r["Misgeret_Id"])
        addr = clean(r["Adrees"])
        if not c or not addr:
            tw[3] += 1
            continue
        key = (round(c[0], 5), round(c[1], 5))
        x, y = key
        ap = 1 if key in approx else 0
        if ap:
            i = seen[key]
            seen[key] += 1
            if i:  # a golden-angle spiral, about 6 m between neighbours
                r_m, a = 6 * math.sqrt(i), i * 2.39996
                x += r_m * math.cos(a) / (111320 * math.cos(math.radians(y)))
                y += r_m * math.sin(a) / 110574
        gen = {"זכר": 1, "נקבה": 2}.get(clean(r["Gender_Descr"]), 0)
        m = re.match(r"(\d\d)/(\d\d)/(\d{4})$", clean(r["STARTD"]))
        sc = opt(r["Second_Classific"], "לא משויך")
        rel, edu = opt(r["Religion"], "לא משויך"), opt(r["Educate"], "אחר")
        frames.append([
            round(x, 6), round(y, 6), clean(r["Misgeret_Id"]), clean(r["Name"]), AUD[clean(r["Head_Department"])],
            ix["types"][ftype(r)], ix["own"].get(clean(r["Owner_Code_Descr"]), -1), ix["orgs"].get(org(r), -1),
            cap, gen, num(r["From_Age"]), num(r["To_Age"]), ix["rel"].get(rel, -1), ix["edu"].get(edu, -1), sc,
            addr, city, clean(r["Authoritys"]), f"{m.group(2)}/{m.group(3)}" if m else "", phone(r["Telephone"]), ap])

    st = json.load(open(SETTLEMENTS, encoding="utf-8"))["n"]
    pop = {norm(s[0]): s[4] for s in st}
    for city, tw in towns.items():
        tw[0] = pop.get(norm(city), 0)
    doc = {"v": 1, "date": date, "src": "משרד הרווחה והביטחון החברתי, data.gov.il, דרך גרסאות לעם",
           **lists, "cols": COLS, "f": frames, "towns": {k: v for k, v in towns.items() if k}}
    data = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    open(out, "wb").write(data)
    nopop = sum(1 for v in towns.values() if not v[0])
    print(f"{len(frames)} frames drawn, {sum(v[3] for v in towns.values())} without an address or point, "
          f"{len(towns)} settlements ({nopop} without CBS population), {len(approx)} approximate points; "
          f"{len(data):,} bytes")


if __name__ == "__main__":
    a = sys.argv[1:]
    cache = None
    if "--cache" in a:
        i = a.index("--cache")
        cache = a[i + 1]
        del a[i:i + 2]
    main(a[0], cache)
