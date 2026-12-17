"""MAPI geographic names as a small static file for search and the peak finder.

Source: GovMap layer 45 "שמות גאוגרפים" of the Survey of Israel (המרכז למיפוי
ישראל), about 15,000 named points (hills, springs, ruins, wadis, passes,
neighbourhoods...), mirrored by OVER as table govmap_45_eba6eb2c_0c90b9ec. The
layer has only the name, so the kind is guessed from the first word ("הר",
"עין", "חורבת"...), and the height comes from our own DEM tiles. The points are
label anchors, often beside the top (Mount Meron's is about 800 m off), so summit
names move to the summit:
- to an OpenStreetMap peak or hill of the same name (or the name without "הר") within
  1.5 km, when there is one (about half of them); its height is the highest DEM
  point within 60 m of it;
- otherwise they climb uphill from the anchor (steps of up to 50 m, within 700 m) to
  the first top they meet. That top keeps the name only if the highest point within
  700 m is at least twice as far from the anchor and the saddle between them is at
  least 30 m below the top; otherwise the highest point gets it.
The highest point alone, the old rule, gave a mesa such as Masada's name (anchored
below its eastern cliff) to a higher hill 600 m west of it.
OVER keeps one row per scan (15,227 rows), so rows are deduplicated by objectId
(10,527 names).

Output (static/data/mapi-names.json, served gzipped by the app):
  {"v": 1, "src": ..., "kinds": [...], "n": [[name, kind, lng*1e5, lat*1e5, ele], ...]}
ele is whole metres from the DEM, or null over sea, lakes and outside the survey.

Usage: python 11_mapi_names.py israel-dem-v3.pmtiles out.json
Refresh once a year or so; the layer rarely changes.
"""
import heapq, json, math, os, re, sys, urllib.parse, urllib.request
from io import BytesIO
import numpy as np
from PIL import Image
from pmtiles.reader import Reader, MmapSource

TABLE = "govmap_45_eba6eb2c_0c90b9ec"
API = f"https://www.over.org.il/api/tables/{TABLE}/features"
PAGE = 5000
SNAP_M = 700        # summit names move to the highest point this close
STEP_M = 50         # ... by climbing uphill from the anchor in steps of up to this
PROM_M = 30         # the top the climb reaches keeps the name if the saddle towards the
                    # highest point nearby is at least this far below it; else that point
FAR_X = 2           # ... and that point is at least this many times farther from the anchor
OSM_M = 1500        # an OSM peak of the same name this close wins
OVERPASS = "https://overpass-api.de/api/interpreter"
OSM_Q = '[out:json][timeout:160];node["natural"~"^(peak|hill)$"]["name"](29.4,34.2,33.4,35.95);out;'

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
        req = urllib.request.Request(url, headers={"User-Agent": "topo-il pipeline", **({"X-API-Key": os.environ["OVER_API_KEY"]} if os.environ.get("OVER_API_KEY") else {})})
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


def osm_peaks():
    """Named OSM peaks and hills in Israel: [(lng, lat, {normalised names})]."""
    cache = os.environ.get("OSM_PEAKS_CACHE")
    if cache and os.path.exists(cache):
        d = json.load(open(cache, encoding="utf-8"))
    else:
        data = urllib.parse.urlencode({"data": OSM_Q}).encode()
        req = urllib.request.Request(OVERPASS, data=data, headers={"User-Agent": "topo-il pipeline"})
        d = json.load(urllib.request.urlopen(req, timeout=200))
        if cache:
            json.dump(d, open(cache, "w", encoding="utf-8"), ensure_ascii=False)
    out = []
    for e in d["elements"]:
        names = {norm(v) for k, v in e.get("tags", {}).items() if k == "name" or k.startswith("name:")}
        out.append((e["lon"], e["lat"], names))
    print(f"  {len(out)} OSM peaks", flush=True)
    return out


def norm(s):
    return re.sub(r"\s+", " ", re.sub(r"[-'\"׳״]", " ", s)).strip()


def osm_match(peaks, name, lng, lat):
    """The nearest OSM peak named like the MAPI name (or the name without "הר")."""
    want = {norm(name)}
    if name.startswith("הר "):
        want.add(norm(name[3:]))
    best = None
    for plng, plat, names in peaks:
        if want & names:
            d = math.hypot((plng - lng) * 111320 * math.cos(math.radians(lat)), (plat - lat) * 110574)
            if d <= OSM_M and (best is None or d < best[0]):
                best = (d, plng, plat)
    return best and best[1:]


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

    def disk(self, x, y, r):
        for iy in range(int(y - r), int(y + r) + 1):
            for ix in range(int(x - r), int(x + r) + 1):
                if (ix - x) ** 2 + (iy - y) ** 2 <= r * r:
                    yield ix, iy

    def highest(self, x, y, r):
        best = None
        for ix, iy in self.disk(x, y, r):
            h = self.at(ix, iy)
            if h is not None and (best is None or h > best[0]):
                best = (h, ix, iy)
        return best

    def saddle(self, a, b, x, y, r):
        """The highest level at which the tops a and b (h, ix, iy) connect inside the
        disk: a flood from a that always takes the highest pixel on its edge."""
        inside = set(self.disk(x, y, r))
        seen, q, low = {(a[1], a[2])}, [(-a[0], a[1], a[2])], a[0]
        while q:
            nh, ix, iy = heapq.heappop(q)
            low = min(low, -nh)
            if (ix, iy) == (b[1], b[2]):
                return low
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)):
                p = (ix + dx, iy + dy)
                if p in seen or p not in inside:
                    continue
                seen.add(p)
                h = self.at(*p)
                if h is not None:
                    heapq.heappush(q, (-h, p[0], p[1]))
        return -1e9   # not connected (no data between): a hill of its own

    def top_near(self, lng, lat, radius_m):
        """The highest DEM pixel within radius_m (an OSM peak's own height)."""
        x, y = self.px(lng, lat)
        mpp = 40075016.7 * math.cos(math.radians(lat)) / (self.TS * 2 ** self.Z)
        t = self.highest(x, y, max(1, radius_m / mpp))
        return (lng, lat, None) if t is None else (lng, lat, round(t[0]))

    def summit(self, lng, lat, radius_m, step_m=STEP_M):
        """Climb from the anchor to the summit it stands on: MAPI's points are label
        anchors, often on the hill's flank (Mount Meron's is about 800 m off). Each
        step goes to the highest pixel within step_m, while that is higher, staying
        within radius_m of the anchor, so the climb stops on the first top it meets
        and skips bumps smaller than step_m. A plain "highest within 700 m" gave
        Masada's name, anchored below its eastern cliff, to a higher hill 600 m west."""
        x, y = self.px(lng, lat)
        mpp = 40075016.7 * math.cos(math.radians(lat)) / (self.TS * 2 ** self.Z)
        r, k = radius_m / mpp, max(1, round(step_m / mpp))
        cx, cy = int(x), int(y)
        h = self.at(cx, cy)
        best = None if h is None else (h, cx, cy)
        while best is not None:
            nxt = best
            for iy in range(cy - k, cy + k + 1):
                for ix in range(cx - k, cx + k + 1):
                    if (ix - cx) ** 2 + (iy - cy) ** 2 > k * k or (ix - x) ** 2 + (iy - y) ** 2 > r * r:
                        continue
                    hh = self.at(ix, iy)
                    if hh is not None and hh > nxt[0]:
                        nxt = (hh, ix, iy)
            if nxt is best:
                break
            best, cx, cy = nxt, nxt[1], nxt[2]
        if best is None:
            return lng, lat, None
        top = self.highest(x, y, r)
        near = lambda t: (t[1] + 0.5 - x) ** 2 + (t[2] + 0.5 - y) ** 2
        if top and top[0] >= best[0] and top[1:] != best[1:] and (near(top) < (FAR_X ** 2) * near(best)
                                         or best[0] - self.saddle(best, top, x, y, r) < PROM_M):
            best = top   # the higher hill is not much farther, or the climb ended on its shoulder
        lo, la = self.lnglat(best[1] + 0.5, best[2] + 0.5)
        return lo, la, round(best[0])


def main(dem_path, out):
    cache = os.environ.get("MAPI_NAMES_CACHE")   # optional: reuse a fetched copy
    if cache and os.path.exists(cache):
        feats = json.load(open(cache, encoding="utf-8"))
    else:
        feats = fetch_all()
        if cache:
            json.dump(feats, open(cache, "w", encoding="utf-8"), ensure_ascii=False)
    dem = Dem(dem_path)
    peaks = osm_peaks()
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
            m = osm_match(peaks, nm, lng, lat)
            lng, lat, ele = dem.top_near(*m, 60) if m else dem.summit(lng, lat, SNAP_M)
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
