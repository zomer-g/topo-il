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

Some sheets come split in two or four images with only a .tfw world file; each
image is read on its own. The work runs in parallel (ORTHO_PROCS processes, default 4, about
100 MB each; a crash resumes where it stopped): each process renders the whole subtree of one z11 tile, and the main
process builds z8-10 from their top tiles. All 79 sheets (102 images, 17 GB of
ZIPs): see CLAUDE.md for the time and size.

Usage: python 09_ortho2015.py out.pmtiles sheet.zip|sheet.tif|folder [...]
ZIPs are extracted once into ortho2015-sheets/ next to the output (~27 GB for all).
"""
import io, json, os, struct, sys, tempfile, time, zipfile
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")   # many processes: no per-process BLAS thread pools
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
        bits = tuple(t.get(258, ()))
        if t.get(259, 1) != 1 or bits not in ((8, 8, 8), (8, 8, 8, 8)) or t.get(284, 1) != 1:
            raise ValueError(f"{path}: expected uncompressed 8-bit RGB(A), chunky (see unpack())")
        self.bands = len(bits)                   # 4: the alpha band marks "no photo"
        self.w, self.h = im.size
        offs, cnts = t[273], t[279]
        if any(offs[i + 1] != offs[i] + cnts[i] for i in range(len(offs) - 1)):
            raise ValueError(f"{path}: strips are not contiguous")
        if 33922 in t and 33550 in t:
            tie, scale = t[33922], t[33550]      # ModelTiepoint, ModelPixelScale
            self.res = float(scale[0])
            self.x0 = tie[3] - tie[0] * self.res # ITM of the top-left pixel corner
            self.y0 = tie[4] + tie[1] * self.res
        else:                                    # split sheets: only the world file
            tfw = [f for f in os.listdir(os.path.dirname(path) or ".")
                   if f.lower() == os.path.splitext(os.path.basename(path))[0].lower() + ".tfw"]
            if not tfw:
                raise ValueError(f"{path}: no GeoTIFF tags and no .tfw")
            v = [float(x) for x in open(os.path.join(os.path.dirname(path), tfw[0])).read().split()]
            self.res = v[0]                      # .tfw holds the centre of the top-left pixel
            self.x0, self.y0 = v[4] - v[0] / 2, v[5] - v[3] / 2
        self.x1, self.y1 = self.x0 + self.w * self.res, self.y0 - self.h * self.res
        self.a = np.memmap(path, np.uint8, "r", offset=offs[0], shape=(self.h, self.w, self.bands))
        self.name = os.path.basename(path)
        # "no photo" (sea, outside the border, hidden sites) is one flat light grey per
        # image: 255 in most, 248-250 or 254 in about 20 of the southern ones. Any
        # exact grey from 245 up that covers over 0.5% of a sparse sample is fill.
        q = np.asarray(self.a[::10, ::10, :3]).reshape(-1, 3)
        g = q[(q[:, 0] == q[:, 1]) & (q[:, 1] == q[:, 2]), 0]
        vals, cnt = np.unique(g[g >= 245], return_counts=True)
        self.fill = np.array(sorted({255} | {int(v) for v, c in zip(vals, cnt) if c > 0.005 * len(q)}), np.uint8)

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
        # a pixel next to "no photo" fill is left out, so the photo under it shows
        # instead of a light fringe
        fill = self.fill
        white = lambda q: (q[:, 0] == q[:, 1]) & (q[:, 1] == q[:, 2]) & np.isin(q[:, 0], fill)
        ok = ~(white(a[r0, c0]) | white(a[r0, c0 + 1]) | white(a[r0 + 1, c0]) | white(a[r0 + 1, c0 + 1]))
        if self.bands == 4:
            ok &= v[:, 3] >= 128
        if not ok.all():
            idx = np.flatnonzero(inside)
            inside[idx[~ok]] = False
            v = v[ok]
        out[inside] = v[:, :3]
        return out, inside


def extract_sheets(args, workdir):
    """ZIPs (or .tif files, or folders of either) -> list of .tif paths; ZIPs are
    extracted into workdir once (with their .tfw world files)."""
    paths = []
    for p in args:
        if os.path.isdir(p):
            paths += [os.path.join(p, f) for f in sorted(os.listdir(p)) if f.lower().endswith((".zip", ".tif"))]
        else:
            paths.append(p)
    tifs = []
    for p in paths:
        if not p.lower().endswith(".zip"):
            tifs.append(p)
            continue
        with zipfile.ZipFile(p) as z:
            for n in z.namelist():
                if not n.lower().endswith((".tif", ".tfw")):
                    continue
                dst = os.path.join(workdir, os.path.basename(n))
                if not os.path.exists(dst) or os.path.getsize(dst) != z.getinfo(n).file_size:
                    print("extracting", n, flush=True)
                    with z.open(n) as src, open(dst, "wb") as out:
                        while True:
                            b = src.read(1 << 24)
                            if not b:
                                break
                            out.write(b)
                if n.lower().endswith(".tif"):
                    tifs.append(unpack(dst))
    return tifs


def unpack(path):
    """Some images are LZW-compressed (14 of 102, one RGBA) or keep their strips out
    of order: write those once as plain TIFFs with a .tfw world file, so they can be
    memory-mapped like the others."""
    im = Image.open(path)
    t = im.tag_v2
    offs, cnts = t[273], t[279]
    if t.get(259, 1) == 1 and all(offs[i + 1] == offs[i] + cnts[i] for i in range(len(offs) - 1)):
        return path   # plain and contiguous: memory-mapped as it is
    base = os.path.splitext(path)[0] + "_raw"
    if not os.path.exists(base + ".tif"):
        print("unpacking", os.path.basename(path), flush=True)
        t = im.tag_v2
        tie, scale = t[33922], t[33550]
        res = float(scale[0])
        x0, y0 = tie[3] - tie[0] * res, tie[4] + tie[1] * res
        im.load()
        im.save(base + ".tmp.tif", format="TIFF", compression=None)
        with open(base + ".tfw", "w") as f:
            f.write("\n".join(str(v) for v in (res, 0, 0, -res, x0 + res / 2, y0 - res / 2)) + "\n")
        os.replace(base + ".tmp.tif", base + ".tif")
        im.close()
    return base + ".tif"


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


# ---------- parallel build ----------
# Workers each take one z=ZSPLIT tile and render its whole subtree down to ZMAX.
# Each job writes j<x>_<y>.bin (tiles), .json (index) and .npy (its top tile) in
# <out>.work/, so a crash (this machine runs short of memory) resumes where it
# stopped. The main process builds the few levels above ZSPLIT from the tops.
ZSPLIT = 11
W = {}


def worker_init(tif_paths, workdir):
    W["sheets"] = [Sheet(p) for p in tif_paths]
    W["dir"] = workdir


def job_paths(xy):
    base = os.path.join(W["dir"], f"j{xy[0]}_{xy[1]}")
    return base + ".bin", base + ".json", base + ".npy"


def worker_task(xy):
    binp, idxp, topp = job_paths(xy)
    if os.path.exists(idxp):
        return xy
    sheets, index = W["sheets"], []
    f = open(binp + ".part", "wb")

    def rec(z, x, y):
        # tiles travel up as uint8 (1 MB each, not 4 MB) to keep the process small
        if not sheet_hits(sheets, z, x, y):
            return None
        if z == ZMAX:
            t = render_leaf(sheets, z, x, y)
        else:
            kids = {(dx, dy): rec(z + 1, 2 * x + dx, 2 * y + dy) for dx in (0, 1) for dy in (0, 1)}
            if all(k is None for k in kids.values()):
                return None
            t = downsample({k: (None if v is None else v.astype(np.float32)) for k, v in kids.items()})
            del kids
        if t is None or t[..., 3].max() <= 0:
            return None
        data = encode(t)
        index.append((zxy_to_tileid(z, x, y), f.tell(), len(data)))
        f.write(data)
        return np.clip(t + 0.5, 0, 255).astype(np.uint8)

    top = rec(ZSPLIT, *xy)
    f.close()
    os.replace(binp + ".part", binp)
    if top is not None:
        np.save(topp, top)
    with open(idxp + ".part", "w") as g:
        json.dump(index, g)
    os.replace(idxp + ".part", idxp)   # written last: marks the job done
    return xy


def ll_box(sheets):
    lons, lats = [], []
    for s in sheets:   # ITM corners to lon/lat, roughly (search box only)
        for e, n in ((s.x0, s.y0), (s.x1, s.y0), (s.x0, s.y1), (s.x1, s.y1)):
            lat = 31.7343936 + (n - 626907.39) / 110900.0
            lons.append(35.2045169 + (e - 219529.584) / (111320.0 * np.cos(np.radians(lat))))
            lats.append(lat)
    return min(lons) - 0.02, min(lats) - 0.02, max(lons) + 0.02, max(lats) + 0.02


def tile_range(box, z):
    lon0, lat0, lon1, lat1 = box
    n = 2 ** z
    ty = lambda la: int((1 - np.log(np.tan(np.radians(la)) + 1 / np.cos(np.radians(la))) / np.pi) / 2 * n)
    return range(int((lon0 + 180) / 360 * n), int((lon1 + 180) / 360 * n) + 1), range(ty(lat1), ty(lat0) + 1)


def build(tifs, out_path, procs):
    from concurrent.futures import ProcessPoolExecutor
    sheets = [Sheet(p) for p in tifs]
    box = ll_box(sheets)
    xs, ys = tile_range(box, ZSPLIT)
    jobs = [(x, y) for x in xs for y in ys if sheet_hits(sheets, ZSPLIT, x, y)]
    print(len(sheets), "images,", len(jobs), f"z{ZSPLIT} jobs on", procs, "processes", flush=True)
    workdir = os.path.abspath(out_path) + ".work"
    os.makedirs(workdir, exist_ok=True)
    W["dir"] = workdir
    left = [xy for xy in jobs if not os.path.exists(job_paths(xy)[1])]
    print(len(jobs) - len(left), "jobs already done", flush=True)
    t0 = time.time()
    with ProcessPoolExecutor(procs, initializer=worker_init, initargs=(tifs, workdir)) as ex:
        for i, _ in enumerate(ex.map(worker_task, left, chunksize=1)):
            if (i + 1) % 10 == 0 or i + 1 == len(left):
                print(f"  {len(jobs) - len(left) + i + 1}/{len(jobs)} jobs, {time.time() - t0:.0f} s", flush=True)
    index, tops = [], {}
    for xy in jobs:
        binp, idxp, topp = job_paths(xy)
        index += [(tid, binp, off, ln) for tid, off, ln in json.load(open(idxp))]
        if os.path.exists(topp):
            tops[xy] = np.load(topp)
    tmpdir = workdir
    # levels above ZSPLIT, from the tops
    main_path = os.path.join(tmpdir, "main.bin")
    with open(main_path, "wb") as mf:
        level = {k: v.astype(np.float32) for k, v in tops.items()}
        for z in range(ZSPLIT - 1, ZMIN - 1, -1):
            parents = {}
            for (x, y) in level:
                parents.setdefault((x // 2, y // 2), {})[(x % 2, y % 2)] = level[(x, y)]
            level = {}
            for (x, y), kids in parents.items():
                t = downsample({(dx, dy): kids.get((dx, dy)) for dx in (0, 1) for dy in (0, 1)})
                if t[..., 3].max() <= 0:
                    continue
                data = encode(t)
                index.append((zxy_to_tileid(z, x, y), main_path, mf.tell(), len(data)))
                mf.write(data)
                level[(x, y)] = t
    index.sort()
    files = {}
    with open(out_path, "wb") as f:
        wr = Writer(f)
        for tid, path, off, ln in index:
            src = files.get(path) or files.setdefault(path, open(path, "rb"))
            src.seek(off)
            wr.write_tile(tid, src.read(ln))
        lon0, lat0, lon1, lat1 = box
        wr.finalize({"tile_type": TileType.WEBP, "tile_compression": Compression.NONE,
                     "min_zoom": ZMIN, "max_zoom": ZMAX,
                     "min_lon_e7": int(lon0 * 1e7), "min_lat_e7": int(lat0 * 1e7),
                     "max_lon_e7": int(lon1 * 1e7), "max_lat_e7": int(lat1 * 1e7),
                     "center_zoom": 12, "center_lon_e7": int((lon0 + lon1) / 2 * 1e7),
                     "center_lat_e7": int((lat0 + lat1) / 2 * 1e7)},
                    {"name": "MAPI orthophoto 2015 (2 m)",
                     "sheets": ",".join(sorted({s.name.split("_")[0] for s in sheets})),
                     "attribution": "צילום אוויר 2015: המרכז למיפוי ישראל"})
    for h in files.values():
        h.close()
    for fn in os.listdir(workdir):
        os.remove(os.path.join(workdir, fn))
    os.rmdir(workdir)
    print(f"done: {len(index)} tiles, {os.path.getsize(out_path) / 1e6:.1f} MB, {time.time() - t0:.0f} s", flush=True)


if __name__ == "__main__":
    out = sys.argv[1]
    workdir = os.path.join(os.path.dirname(os.path.abspath(out)), "ortho2015-sheets")
    os.makedirs(workdir, exist_ok=True)
    tifs = extract_sheets(sys.argv[2:], workdir)
    procs = int(os.environ.get("ORTHO_PROCS", "4"))   # ~100 MB each; more if RAM allows
    build(tifs, out, procs)
