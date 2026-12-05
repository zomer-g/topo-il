"""MAPI's 2015 aerial photo (orthophoto, 2 m) as a PMTiles base map.

Source: the Survey of Israel's sheets on data.gov.il, organisation
israel_mapping_center, datasets "תצלום אויר 2015 2 מטר - גליון <name>" (79 sheets,
one ZIP each, e.g. https://data.gov.il/dataset/yrs). Each ZIP holds one
uncompressed RGB GeoTIFF of 10,000 x 10,000 pixels, 2 m each (20 x 20 km), on the
Israeli TM Grid (EPSG:2039), plus a .tfw. data.gov.il blocks scripted downloads,
so the ZIPs are downloaded by hand in a browser.

Output: WebP tiles of 512 px, z8 to z15 (z15 is about 2 m a pixel here, the
photo's own size), in Web Mercator. z15 is sampled bilinearly from the sheets
(each output pixel's ITM position, via 07_nodata.wgs_to_itm); each lower zoom is
the average of its four children. Pixels no sheet covers are transparent, so the
viewer can draw the photo over another one and only the covered part changes.

The sheets are read with numpy memmap (uncompressed strips lie end to end), so
memory stays small whatever the number of sheets. No GDAL needed.

Usage: python 09_ortho2015.py out.pmtiles sheet.zip|sheet.tif|folder [...]
ZIPs are read in place (the TIFF is extracted next to the output once).
"""
import io, os, struct, sys, tempfile, time, zipfile
import numpy as np
from PIL import Image
from pmtiles.writer import Writer
from pmtiles.tile import zxy_to_tileid, TileType, Compression

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
wgs_to_itm = __import__("07_nodata").wgs_to_itm

TS = 512
ZMAX, ZMIN = 15, 8
QUALITY = 80
Image.MAX_IMAGE_PIXELS = None


# ---------- sheets ----------

class Sheet:
    def __init__(self, path):
        im = Image.open(path)
        t = im.tag_v2
        if t.get(259, 1) != 1 or tuple(t.get(258, ())) != (8, 8, 8) or t.get(284, 1) != 1:
            raise ValueError(f"{path}: expected uncompressed 8-bit RGB, chunky")
        self.w, self.h = im.size
        offs, cnts = t[273], t[279]
        if any(offs[i + 1] != offs[i] + cnts[i] for i in range(len(offs) - 1)):
            raise ValueError(f"{path}: strips are not contiguous")
        tie, scale = t[33922], t[33550]          # ModelTiepoint, ModelPixelScale
        self.res = float(scale[0])
        self.x0 = tie[3] - tie[0] * self.res     # ITM of the top-left pixel corner
        self.y0 = tie[4] + tie[1] * self.res
        self.x1, self.y1 = self.x0 + self.w * self.res, self.y0 - self.h * self.res
        self.a = np.memmap(path, np.uint8, "r", offset=offs[0], shape=(self.h, self.w, 3))
        self.name = os.path.basename(path)

    def sample(self, E, N):
        """Bilinear RGB at ITM points; returns (rgb float32 [n,3], inside bool [n])."""
        c = (E - self.x0) / self.res - 0.5
        r = (self.y0 - N) / self.res - 0.5
        inside = (c >= -0.5) & (c <= self.w - 0.5) & (r >= -0.5) & (r <= self.h - 0.5)
        out = np.zeros((len(E), 3), np.float32)
        if not inside.any():
            return out, inside
        c, r = np.clip(c[inside], 0, self.w - 1), np.clip(r[inside], 0, self.h - 1)
        c0, r0 = np.minimum(c.astype(np.int64), self.w - 2), np.minimum(r.astype(np.int64), self.h - 2)
        fc, fr = (c - c0)[:, None], (r - r0)[:, None]
        a = self.a
        v = (a[r0, c0] * (1 - fc) * (1 - fr) + a[r0, c0 + 1] * fc * (1 - fr)
             + a[r0 + 1, c0] * (1 - fc) * fr + a[r0 + 1, c0 + 1] * fc * fr)
        out[inside] = v
        return out, inside


def open_sheets(args, workdir):
    paths = []
    for p in args:
        if os.path.isdir(p):
            paths += [os.path.join(p, f) for f in sorted(os.listdir(p)) if f.lower().endswith((".zip", ".tif"))]
        else:
            paths.append(p)
    sheets = []
    for p in paths:
        if p.lower().endswith(".zip"):
            with zipfile.ZipFile(p) as z:
                for n in z.namelist():
                    if n.lower().endswith(".tif"):
                        dst = os.path.join(workdir, os.path.basename(n))
                        if not os.path.exists(dst) or os.path.getsize(dst) != z.getinfo(n).file_size:
                            print("extracting", n, flush=True)
                            with z.open(n) as src, open(dst, "wb") as out:
                                while True:
                                    b = src.read(1 << 24)
                                    if not b:
                                        break
                                    out.write(b)
                        sheets.append(Sheet(dst))
        else:
            sheets.append(Sheet(p))
    return sheets


# ---------- tiles ----------

def tile_lonlat(z, x, y):
    n = TS * 2 ** z
    j, i = np.mgrid[0:TS, 0:TS] + 0.5
    lon = (x * TS + i) / n * 360 - 180
    lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (y * TS + j) / n))))
    return lon.ravel(), lat.ravel()


def tile_bounds(z, x, y):
    n = 2 ** z
    lon0, lon1 = x / n * 360 - 180, (x + 1) / n * 360 - 180
    lat1 = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * y / n))))
    lat0 = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (y + 1) / n))))
    return lon0, lat0, lon1, lat1


def sheet_hits(sheets, z, x, y):
    lon0, lat0, lon1, lat1 = tile_bounds(z, x, y)
    E, N = wgs_to_itm(np.array([lat0, lat0, lat1, lat1]), np.array([lon0, lon1, lon0, lon1]))
    e0, e1, n0, n1 = E.min() - 50, E.max() + 50, N.min() - 50, N.max() + 50
    return [s for s in sheets if s.x0 < e1 and s.x1 > e0 and s.y1 < n1 and s.y0 > n0]


def render_leaf(sheets, z, x, y):
    hits = sheet_hits(sheets, z, x, y)
    if not hits:
        return None
    lon, lat = tile_lonlat(z, x, y)
    E, N = wgs_to_itm(lat, lon)
    rgb = np.zeros((TS * TS, 3), np.float32)
    alpha = np.zeros(TS * TS, bool)
    for s in hits:
        v, ins = s.sample(E, N)
        new = ins & ~alpha
        rgb[new] = v[new]
        alpha |= ins
    if not alpha.any():
        return None
    return np.dstack([rgb.reshape(TS, TS, 3), alpha.reshape(TS, TS).astype(np.float32) * 255])


def downsample(kids):
    """Four RGBA float tiles (or None) -> one, averaging with alpha weights."""
    big = np.zeros((2 * TS, 2 * TS, 4), np.float32)
    for (dx, dy), k in kids.items():
        if k is not None:
            big[dy * TS:(dy + 1) * TS, dx * TS:(dx + 1) * TS] = k
    a = big[..., 3:4]
    pre = big[..., :3] * a
    q = lambda v: v.reshape(TS, 2, TS, 2, v.shape[-1]).sum(axis=(1, 3))
    asum = q(a)
    rgb = np.where(asum > 0, q(pre) / np.maximum(asum, 1e-6), 0)
    return np.dstack([rgb, asum / 4])


def encode(t):
    a = np.clip(t + 0.5, 0, 255).astype(np.uint8)
    bio = io.BytesIO()
    if a[..., 3].min() == 255:
        Image.fromarray(a[..., :3], "RGB").save(bio, "WEBP", quality=QUALITY, method=4)
    else:
        a[a[..., 3] == 0, :3] = 0
        Image.fromarray(a, "RGBA").save(bio, "WEBP", quality=QUALITY, method=4, exact=False)
    return bio.getvalue()


def build(sheets, out_path):
    # top-level tiles: every z=ZMIN tile any sheet touches
    lon_all, lat_all = [], []
    for s in sheets:   # corners to lon/lat by inverting roughly (search box only)
        for e, n in ((s.x0, s.y0), (s.x1, s.y0), (s.x0, s.y1), (s.x1, s.y1)):
            lat = 31.7343936 + (n - 626907.39) / 110900.0
            lon = 35.2045169 + (e - 219529.584) / (111320.0 * np.cos(np.radians(lat)))
            lon_all.append(lon); lat_all.append(lat)
    lon0, lon1 = min(lon_all) - 0.02, max(lon_all) + 0.02
    lat0, lat1 = min(lat_all) - 0.02, max(lat_all) + 0.02
    n = 2 ** ZMIN
    tx0, tx1 = int((lon0 + 180) / 360 * n), int((lon1 + 180) / 360 * n)
    ty = lambda la: int((1 - np.log(np.tan(np.radians(la)) + 1 / np.cos(np.radians(la))) / np.pi) / 2 * n)
    ty0, ty1 = ty(lat1), ty(lat0)

    store = tempfile.TemporaryFile()
    index = []           # (tileid, offset, length)
    stats = {"leaf": 0, "tiles": 0, "bytes": 0, "t0": time.time()}

    def put(z, x, y, t):
        data = encode(t)
        off = store.tell(); store.write(data)
        index.append((zxy_to_tileid(z, x, y), off, len(data)))
        stats["tiles"] += 1; stats["bytes"] += len(data)

    def rec(z, x, y):
        if not sheet_hits(sheets, z, x, y):
            return None
        if z == ZMAX:
            t = render_leaf(sheets, z, x, y)
            stats["leaf"] += 1
            if stats["leaf"] % 200 == 0:
                print(f"  z{ZMAX} {stats['leaf']} tiles, {stats['bytes'] >> 20} MB, {time.time() - stats['t0']:.0f} s", flush=True)
        else:
            kids = {(dx, dy): rec(z + 1, 2 * x + dx, 2 * y + dy) for dx in (0, 1) for dy in (0, 1)}
            if all(k is None for k in kids.values()):
                return None
            t = downsample(kids)
        if t is not None and t[..., 3].max() > 0:
            put(z, x, y, t)
            return t
        return None

    for x in range(tx0, tx1 + 1):
        for y in range(ty0, ty1 + 1):
            rec(ZMIN, x, y)

    index.sort()
    with open(out_path, "wb") as f:
        wr = Writer(f)
        for tid, off, ln in index:
            store.seek(off)
            wr.write_tile(tid, store.read(ln))
        wr.finalize({"tile_type": TileType.WEBP, "tile_compression": Compression.NONE,
                     "min_zoom": ZMIN, "max_zoom": ZMAX,
                     "min_lon_e7": int(lon0 * 1e7), "min_lat_e7": int(lat0 * 1e7),
                     "max_lon_e7": int(lon1 * 1e7), "max_lat_e7": int(lat1 * 1e7),
                     "center_zoom": 12, "center_lon_e7": int((lon0 + lon1) / 2 * 1e7),
                     "center_lat_e7": int((lat0 + lat1) / 2 * 1e7)},
                    {"name": "MAPI orthophoto 2015 (2 m)",
                     "sheets": ",".join(s.name for s in sheets),
                     "attribution": "צילום אוויר 2015: המרכז למיפוי ישראל"})
    print(f"done: {stats['tiles']} tiles, {stats['bytes'] / 1e6:.1f} MB, {time.time() - stats['t0']:.0f} s", flush=True)


if __name__ == "__main__":
    out = sys.argv[1]
    workdir = os.path.join(os.path.dirname(os.path.abspath(out)), "ortho2015-sheets")
    os.makedirs(workdir, exist_ok=True)
    sh = open_sheets(sys.argv[2:], workdir)
    print(len(sh), "sheets:", ", ".join(f"{s.name} {s.x0:.0f},{s.y1:.0f}-{s.x1:.0f},{s.y0:.0f}" for s in sh), flush=True)
    build(sh, out)
