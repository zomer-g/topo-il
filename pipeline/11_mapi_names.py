"""MAPI geographic names as a small static file for search and the peak finder.

Source: GovMap layer 45 "שמות גאוגרפים" of the Survey of Israel (המרכז למיפוי
ישראל), about 15,000 named points (hills, springs, ruins, wadis, passes,
neighbourhoods...), mirrored by OVER as table govmap_45_eba6eb2c_0c90b9ec. The
layer has only the name, so the kind is guessed from the first word ("הר",
"עין", "חורבת"...), and the height comes from our own DEM tiles. The points are
label anchors, so summit names are moved to the highest DEM point within 700 m.
OVER keeps one row per scan (15,227 rows), so rows are deduplicated by objectId
(10,527 names).

Output (static/data/mapi-names.json, served gzipped by the app):
  {"v": 1, "src": ..., "kinds": [...], "n": [[name, kind, lng*1e5, lat*1e5, ele], ...]}
ele is whole metres from the DEM, or null over sea, lakes and outside the survey.

Usage: python 11_mapi_names.py israel-dem-v3.pmtiles out.json
Refresh once a year or so; the layer rarely changes.
"""
import json, math, os, re, sys, urllib.request
from io import BytesIO
import numpy as np
from PIL import Image
from pmtiles.reader import Reader, MmapSource

TABLE = "govmap_45_eba6eb2c_0c90b9ec"
API = f"https://www.over.org.il/api/tables/{TABLE}/features"
PAGE = 5000
SNAP_M = 700        # summit names move to the highest point this close

# first word -> kind; order matters only for display (index in KINDS)
KINDS = ["peak", "ridge", "valley", "stream", "spring", "cave", "ruin", "pass", "cliff",
         "forest", "site", "nbhd", "junction", "place"]   # peaks (index 0) move to the summit
FIRST = {
    "peak": "הר פסגת גבעת גבעה קרן כרבולת כרבלת שן ראס רס ראוס ג'בל",
    "ridge": "רכס הרי גבעות רמת רמה שלוחת שלוחה כתף זהרת ז'הרת",
    "valley": "בקעת בקעה עמק מישור מכתש מפער גיא גאיות נקב ערבת עמקי",
    "stream": "נחל ואדי ודי ערוץ ערוצי יובל תעלת",
    "spring": "עין עינות עיון ביר באר בארות בור גב גבי מעין בריכת ברכת בריכות מאגר אגם",
    "cave": "מערת מערה מערות מע'רת מע'ארת מע'ר",
    "ruin": "חורבת חרבת ח'רבת ח'ירבת ח' ח'. תל מצד מצודת מבצר מצודה",
    "pass": "מעלה מעלות מעבר",
    "cliff": "צוק צוקי מצוק מצפה ערק",
    "forest": "יער חורשת חורשה",
    "site": "קבר נבי א-נבי שיח' א-שיח' שמורת",
    "nbhd": "שכ' שכונת שכונה שכון שיכון קרית קריית",
    "junction": "צומת מחלף",
}
WORD2KIND = {w: k for k, ws in FIRST.items() for w in ws.split()}


def fetch_all():
    seen = {}
    off = 0
    while True:
        url = f"{API}?limit={PAGE}&offset={off}"
        req = urllib.request.Request(url, headers={"User-Agent": "topo-il pipeline"})
        d = json.load(urllib.request.urlopen(req, timeout=120))
        fs = d["features"]
        for f in fs:
            p = f["properties"]
            oid = p.get("objectId")
            # OVER keeps one row per scan; the newest wins
            if oid not in seen or (p.get("_first_seen") or "") > (seen[oid]["properties"].get("_first_seen") or ""):
                seen[oid] = f
        print(f"  {off + len(fs)} rows, {len(seen)} names", flush=True)
        if len(fs) < PAGE:
            break
        off += PAGE
    return list(seen.values())


def clean(name):
    s = name or ""
    s = re.sub(r"\s*[_\\]\s*", " ", s).replace("־", "-")   # "מעלות _ דפנה" -> "מעלות דפנה"
    s = re.sub(r"\s+", " ", s).strip()
    # MAPI writes brackets mirrored: ")סדום(" -> "(סדום)"
    s = re.sub(r"\)([^()]*)\(", r"(\1)", s)
    s = s.replace("''", '"')
    return s.strip(" -")


def kind_of(name):
    w = name.split(" ", 1)[0].split("-", 1)[0]
    return WORD2KIND.get(w, "place")


class Dem:
    """Heights from the Terrarium PMTiles (blue byte 1 = no data, see 07_nodata.py)."""
    Z, TS = 12, 512

    def __init__(self, path):
        self.f = open(path, "rb")
        self.r = Reader(MmapSource(self.f))
        self.cache = {}

    def tile(self, x, y):
        k = (x, y)
        if k not in self.cache:
            b = self.r.get(self.Z, x, y)
            self.cache[k] = np.asarray(Image.open(BytesIO(b)).convert("RGB"), np.int32) if b else None
        return self.cache[k]

    def px(self, lng, lat):
        n = self.TS * 2 ** self.Z
        s = math.sin(math.radians(lat))
        return (lng + 180) / 360 * n, (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * n

    def lnglat(self, px, py):
        n = self.TS * 2 ** self.Z
        return px / n * 360 - 180, math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * py / n))))

    def at(self, ix, iy):
        a = self.tile(ix // self.TS, iy // self.TS)
        if a is None:
            return None
        r, g, b = a[iy % self.TS, ix % self.TS]
        return None if b == 1 else r * 256 + g + b / 256 - 32768

    def height(self, lng, lat):
        x, y = self.px(lng, lat)
        h = self.at(int(x), int(y))
        return None if h is None else round(h)

    def summit(self, lng, lat, radius_m):
        """The highest DEM pixel within radius_m: MAPI's points are label anchors,
        often beside the top (Mount Meron's is about 800 m off)."""
        x, y = self.px(lng, lat)
        mpp = 40075016.7 * math.cos(math.radians(lat)) / (self.TS * 2 ** self.Z)
        r = int(radius_m / mpp)
        best = None
        for iy in range(int(y) - r, int(y) + r + 1):
            for ix in range(int(x) - r, int(x) + r + 1):
                if (ix - x) ** 2 + (iy - y) ** 2 > r * r:
                    continue
                h = self.at(ix, iy)
                if h is not None and (best is None or h > best[0]):
                    best = (h, ix, iy)
        if best is None:
            return lng, lat, None
        lo, la = self.lnglat(best[1] + 0.5, best[2] + 0.5)
        return lo, la, round(best[0])


def main(dem_path, out):
    feats = fetch_all()
    dem = Dem(dem_path)
    rows, dup = [], set()
    for f in feats:
        nm = clean(f["properties"].get("text_1"))
        if not nm or f.get("geometry") is None:
            continue
        lng, lat = f["geometry"]["coordinates"][:2]
        key = (nm, round(lng, 3), round(lat, 3))
        if key in dup:
            continue
        dup.add(key)
        k = kind_of(nm)
        if k == "peak":
            lng, lat, ele = dem.summit(lng, lat, SNAP_M)
        else:
            ele = dem.height(lng, lat)
        rows.append([nm, KINDS.index(k), round(lng * 1e5), round(lat * 1e5), ele])
    rows.sort(key=lambda r: (r[1], r[0]))
    doc = {"v": 1, "src": "המרכז למיפוי ישראל, GovMap שכבה 45, דרך OVER", "kinds": KINDS, "n": rows}
    with open(out, "w", encoding="utf-8") as fo:
        json.dump(doc, fo, ensure_ascii=False, separators=(",", ":"))
    by = {}
    for r in rows:
        by[KINDS[r[1]]] = by.get(KINDS[r[1]], 0) + 1
    print(len(rows), "names,", os.path.getsize(out) // 1024, "KB;", by)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
