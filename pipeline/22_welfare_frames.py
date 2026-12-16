"""Welfare frames supervised by the Ministry of Welfare and Social Security as map layers.

Input: OVER's mirror of data.gov.il "מסגרות הרווחה שבפיקוח משרד הרווחה והביטחון החברתי"
(table append_welfare_frames_7820e576, one row per active frame, about 9,250, a single snapshot),
read as OVER's CSV download (all rows, also those without coordinates), with the points from
OVER's GeoJSON route /api/tables/<t>/features (WGS84, converted by OVER from the ITM GisX/GisY).

Output, in plugins/data/ (read by plugins/welfare-*.json):
  welfare-kids.geojson       children and youth (ילד ונוער: day care, after-school clubs, ...)
  welfare-youth.geojson      youth and young adults at risk (נוער וצעירים, שיקום הנוער, חסות
                             הנוער, מבחן נוער, the boarding yeshivas of מוסדות ציבור)
  welfare-elderly.geojson    senior citizens
  welfare-disability.geojson intellectual disability, autism, rehabilitation, the blind
  welfare-family.geojson     the individual and the family, women and girls, addiction,
                             adult probation, immigrant absorption
  welfare-coverage.geojson   one point per settlement: frames and places per audience, places per
                             1,000 residents (CBS population of static/data/settlements.json)

Privacy and placement:
  - the manager's name (Maneger_Name) is never read out; mobile numbers are dropped, landlines kept.
  - a frame the ministry published without an address or without coordinates is not drawn as a
    point (the ministry left out the addresses of hostels for young women, for one); it is only
    counted in its settlement's coverage, as "בלי כתובת מפורסמת".
  - many frames share one point (the town's welfare office or centre, not the frame): a point
    shared by 3 or more frames with 2 or more different addresses is marked approximate (ap=1) and
    its frames are spread on a small spiral (a few metres) so each can be clicked.

    python -I pipeline/22_welfare_frames.py plugins/data [--cache dir]

Rerun when the ministry updates the dataset (OVER keeps its versions), and set "updated" in the
plugin files.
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
MAX_BYTES = 3 * 1024 * 1024
HERE = os.path.dirname(os.path.abspath(__file__))
SETTLEMENTS = os.path.join(HERE, "..", "static", "data", "settlements.json")

# Head_Department -> (audience file, department code drawn as the colour in that file)
DEPT = {
    "ילד ונוער": ("kids", None),          # coloured by frame type instead
    "נוער וצעירים": ("youth", "y"),
    "שיקום הנוער": ("youth", "r"),
    "חסות הנוער": ("youth", "h"),
    "מבחן נוער": ("youth", "p"),
    "מוסדות ציבור": ("youth", "i"),
    "אזרחים ותיקים": ("elderly", None),   # coloured by frame type
    "אגף מש\"ה": ("disability", "m"),
    "אוטיסטים": ("disability", "a"),
    "שיקום ונכים": ("disability", "r"),
    "השרות לעיוור": ("disability", "b"),
    "מנהל מוגבלויות": ("disability", "r"),
    "רווחת הפרט ומש`": ("family", "f"),
    "נשים ונערות": ("family", "w"),
    "נפגעי התמכרויות": ("family", "x"),
    "מבחן מבוגרים": ("family", "p"),
    "מנהלת קליטה": ("family", "n"),
}
AUDIENCES = ["kids", "youth", "elderly", "disability", "family"]
# frame types that get their own colour in the files coloured by type
KIDS_TYPES = {"מעון יום": "d", "מועדונית": "c", "מרכז טיפולי": "t", "פנימיה": "b",
              "מרכז הורים ילדים": "p", "מעון רב תכליתי": "m"}
ELDER_TYPES = {"מועדון/מרכז קהילתי": "c", "סביבה תומכת": "s", "טיפול יום": "d", "פנימיה": "b"}


def get(url, binary=False):
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "omap-pipeline"})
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
    """Settlement names as both lists spell them: no spaces, dashes, quotes or apostrophes."""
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
        return None
    if not d.startswith("0"):
        d = "0" + d
    if d.startswith("05") or len(d) not in (9, 10):
        return None
    cut = 3 if d.startswith("07") else 2
    return d[:cut] + "-" + d[cut:]


def ftype(t):
    t = clean(t).replace(")מע\"ש(", "(מע\"ש)")
    return t


def write(path, feats):
    data = json.dumps({"type": "FeatureCollection", "features": feats}, ensure_ascii=False,
                      separators=(",", ":")).encode("utf-8")
    if len(data) > MAX_BYTES:
        sys.exit(f"{path}: {len(data):,} bytes, over the plugin cap of {MAX_BYTES:,}")
    open(path, "wb").write(data)
    return len(data)


def main(outdir, cache=None):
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

    # which points are a town-level stand-in rather than the frame's own place
    at = defaultdict(list)
    for r in rows:
        c = pts.get(r["Misgeret_Id"])
        if c and clean(r["Adrees"]):
            at[(round(c[0], 5), round(c[1], 5))].append(r)
    approx = {k for k, v in at.items() if len(v) >= 3 and len({clean(x["Adrees"]) for x in v}) >= 2}

    feats = {a: [] for a in AUDIENCES}
    towns = defaultdict(lambda: {"n": 0, "cap": 0, "hid": 0, "pts": [], **{a: 0 for a in AUDIENCES},
                                 **{a + "c": 0 for a in AUDIENCES}, "types": Counter()})
    skipped = Counter()
    for r in rows:
        dep = clean(r["Head_Department"])
        if dep not in DEPT:
            skipped["department " + dep] += 1
            continue
        aud, code = DEPT[dep]
        cap = num(r["Actual_Capacity"])
        city = clean(r["City_Name"])
        t = ftype(r["Type_Descr"])
        tw = towns[city]
        tw["n"] += 1
        tw["cap"] += cap
        tw[aud] += 1
        tw[aud + "c"] += cap
        tw["types"][t] += 1
        c = pts.get(r["Misgeret_Id"])
        addr = clean(r["Adrees"])
        if not c or not addr:
            tw["hid"] += 1
            skipped["no address or point"] += 1
            continue
        key = (round(c[0], 5), round(c[1], 5))
        tw["pts"].append(c)
        if aud == "kids":
            code = KIDS_TYPES.get(t, "o")
        elif aud == "elderly":
            code = ELDER_TYPES.get(t, "o")
        sc = clean(r["Second_Classific"])
        org = re.sub(r"^\d+\s*", "", clean(r["Organization"]))
        gen = clean(r["Gender_Descr"])
        a0, a1 = num(r["From_Age"]), num(r["To_Age"])
        start = clean(r["STARTD"])
        m = re.match(r"(\d\d)/(\d\d)/(\d{4})$", start)
        q = {
            "id": clean(r["Misgeret_Id"]),
            "name": clean(r["Name"]),
            "k": code,
            "t": t,
            "dep": dep.replace("`", "ה"),
            "sc": "" if sc == "לא משויך" else sc,
            "own": clean(r["Owner_Code_Descr"]),
            "org": "" if org == "ללא ארגון" else org,
            "addr": addr,
            "city": city,
            "auth": clean(r["Authoritys"]),
            "cap": cap,
            "capt": f"{cap:,}" if cap else "",
            "gen": {"זכר": "בנים / גברים", "נקבה": "בנות / נשים"}.get(gen, ""),
            "age": f"{a0} עד {a1}" if a1 else "",
            "rel": "" if clean(r["Religion"]) == "לא משויך" else clean(r["Religion"]),
            "edu": "" if clean(r["Educate"]) == "אחר" else clean(r["Educate"]),
            "from": f"{m.group(2)}/{m.group(3)}" if m else "",
            "tel": phone(r["Telephone"]),
            "ap": 1 if key in approx else 0,
        }
        q = {k: v for k, v in q.items() if v not in ("", None) and (k == "cap" or v != 0)}
        feats[aud].append((key, q))

    # spread the frames that share an approximate point on a golden-angle spiral, ~6 m apart
    for aud in AUDIENCES:
        seen = Counter()
        out = []
        for key, q in feats[aud]:
            x, y = key
            if q.get("ap"):
                i = seen[key]
                seen[key] += 1
                if i:
                    r_m, a = 6 * math.sqrt(i), i * 2.39996
                    x += r_m * math.cos(a) / (111320 * math.cos(math.radians(y)))
                    y += r_m * math.sin(a) / 110574
            out.append({"type": "Feature",
                        "geometry": {"type": "Point", "coordinates": [round(x, 6), round(y, 6)]},
                        "properties": q})
        out.sort(key=lambda f: -f["properties"]["cap"])  # small frames drawn on top
        size = write(os.path.join(outdir, f"welfare-{aud}.geojson"), out)
        print(f"welfare-{aud}: {len(out)} frames, {size:,} bytes")

    # coverage per settlement
    st = json.load(open(SETTLEMENTS, encoding="utf-8"))["n"]
    by = {norm(s[0]): s for s in st}
    cov, lost = [], []
    for city, tw in towns.items():
        s = by.get(norm(city))
        if s:
            lon, lat, pop, name = s[2] / 1e5, s[3] / 1e5, s[4], s[0]
        elif tw["pts"]:
            xs = sorted(p[0] for p in tw["pts"])
            ys = sorted(p[1] for p in tw["pts"])
            lon, lat, pop, name = xs[len(xs) // 2], ys[len(ys) // 2], 0, city
        else:
            lost.append(city)
            continue
        q = {"name": name, "n": tw["n"], "cap": tw["cap"], "capt": f"{tw['cap']:,}"}
        if pop:
            q["pop"] = f"{pop:,}"
            q["per"] = round(1000 * tw["cap"] / pop, 1)
        for a in AUDIENCES:
            if tw[a]:
                q[a] = f"{tw[a]:,} מסגרות" + (f", {tw[a + 'c']:,} מקומות" if tw[a + "c"] else "")
        if tw["hid"]:
            q["hid"] = tw["hid"]
        q["top"] = ", ".join(f"{t} {n}" for t, n in tw["types"].most_common(4))
        cov.append({"type": "Feature",
                    "geometry": {"type": "Point", "coordinates": [round(lon, 5), round(lat, 5)]},
                    "properties": q})
    cov.sort(key=lambda f: -f["properties"]["n"])
    size = write(os.path.join(outdir, "welfare-coverage.geojson"), cov)
    nopop = sum(1 for f in cov if "pop" not in f["properties"])
    print(f"welfare-coverage: {len(cov)} settlements ({nopop} without CBS population), {size:,} bytes")
    if lost:
        print(f"  not placed (no settlement match, no point): {len(lost)}: {', '.join(lost[:20])}")
    print(f"approximate points: {len(approx)} shared by {sum(len(at[k]) for k in approx)} frames")
    for k, v in skipped.items():
        print(f"  not drawn: {k}: {v}")


if __name__ == "__main__":
    a = sys.argv[1:]
    cache = None
    if "--cache" in a:
        i = a.index("--cache")
        cache = a[i + 1]
        del a[i:i + 2]
    main(a[0], cache)
