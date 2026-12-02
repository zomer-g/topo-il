"""Rebuild the DEM PMTiles with a real no-data mark over water and outside the
survey, replacing 06_requantize.py's output (israel-dem-v2).

Why: 05_make_pmtiles.py has no per-pixel no-data. It fills every pixel without
data with the nearest valid value, and 06_requantize.py then refills those
areas ("smears") with a smooth surface built from the land around them. Over
the sea and the lakes that surface is invented terrain: the sea off Ashdod
read 44 m at z10, the Dead Sea +49 m, the Kinneret -21 m at z12. Even z13
tiles on the coast held 17 m over the sea. Only tiles with no data at all were
left out, which is why z13 looked right away from the coast.

What this does, per tile of the original nearest-filled archive
(israel-dem.pmtiles, all zooms):
1. Builds the exact land mask that 03_tin_interpolate.py used (the
   02_sea_mask.py rule, 50 m blocks in ITM), and samples it under every tile
   pixel. At coarse zooms a pixel counts as land if any 50 m block in its
   footprint is land, which is how 04_overviews.py averaged them.
2. Fills the no-data pixels with a calm surface: the smooth fill of
   06_requantize.py, but never above the nearest shore value. Water therefore
   lies flat at its shore level (sea about 0, Kinneret about -210, Dead Sea
   about -420) instead of rising into hills, and land beyond the borders keeps
   the smooth look without streaks. MapLibre's terrain and hillshade draw this.
3. Rounds land to 0.25 m (as 06 does) and marks no-data in the encoding: the
   blue byte of a no-data pixel is 1, while every land pixel has blue 0, 64,
   128 or 192. That is +1/256 m, invisible to MapLibre, and the analysis
   worker reads it back as NaN (static/js/analysis.worker.js, fetchTile).
   Tiles with no land at all are still left out, as before.

Inputs (paths are arguments, so it runs from anywhere):
  python 07_nodata.py israel-dem.pmtiles dem_raw_10m.tif out.pmtiles [step_m]
Needs numpy, scipy, Pillow and pmtiles only (no GDAL: the TIFF and the ITM
projection are read and computed here).
"""
import io, os, sys, time, zlib
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from PIL import Image
from scipy import ndimage
from pmtiles.reader import Reader, MmapSource, all_tiles
from pmtiles.writer import Writer
from pmtiles.tile import zxy_to_tileid, Compression

TS = 512
STEP = 0.25
NODATA_BLUE = 1

# ---------- land mask (02_sea_mask.py, without rasterio) ----------

def land_mask(tif):
    """Return (land, x0, y0, res): land blocks of B*10 m in ITM, top-left origin."""
    Image.MAX_IMAGE_PIXELS = None
    t = Image.open(tif).tag_v2
    W, H, TW, TH = t[256], t[257], t[322], t[323]
    offs, cnts = t[324], t[325]
    assert t[259] == 8 and t[317] == 3 and t[339] == (3,), "expects deflate, float predictor, float32"
    B = 5
    bar = np.zeros(((H + B - 1) // B, (W + B - 1) // B), bool)
    ntx = (W + TW - 1) // TW
    with open(tif, "rb") as f:
        for i, (o, n) in enumerate(zip(offs, cnts)):
            f.seek(o)
            a = np.frombuffer(zlib.decompress(f.read(n)), np.uint8).reshape(TH, TW * 4)
            a = np.cumsum(a, axis=1, dtype=np.uint8)            # undo the byte differencing
            v = a.reshape(TH, 4, TW).transpose(0, 2, 1).copy().view(">f4")[..., 0]
            ys, xs = np.nonzero(v != -32768)
            if len(ys):
                ys = ys + (i // ntx) * TH; xs = xs + (i % ntx) * TW
                k = (ys < H) & (xs < W)
                bar[ys[k] // B, xs[k] // B] = True
    T = 20  # 1 km, as in 02_sea_mask.py
    core = ndimage.distance_transform_edt(~bar) > T
    outside = (ndimage.distance_transform_edt(~core) <= T) & ~bar
    tp, sc = t[33922], t[33550]
    return ~outside, tp[3], tp[4], sc[0] * B

# ---------- WGS84 -> Israeli TM Grid (EPSG:2039) ----------

A, F_W, F_G = 6378137.0, 1 / 298.257223563, 1 / 298.257222101
TOWGS = (23.772, 17.49, 17.859, -0.3132, -1.85274, 1.67299, -5.4262)

def _ecef(lat, lon, f):
    e2 = f * (2 - f); N = A / np.sqrt(1 - e2 * np.sin(lat) ** 2)
    return N * np.cos(lat) * np.cos(lon), N * np.cos(lat) * np.sin(lon), N * (1 - e2) * np.sin(lat)

def _geo(x, y, z, f):
    e2 = f * (2 - f); p = np.hypot(x, y); lat = np.arctan2(z, p * (1 - e2))
    for _ in range(4):
        N = A / np.sqrt(1 - e2 * np.sin(lat) ** 2); h = p / np.cos(lat) - N
        lat = np.arctan2(z, p * (1 - e2 * N / (N + h)))
    return lat, np.arctan2(y, x)

def wgs_to_itm(lat, lon):
    x, y, z = _ecef(np.radians(lat), np.radians(lon), F_W)
    tx, ty, tz, rx, ry, rz, s = TOWGS; k = np.pi / 180 / 3600
    rx, ry, rz, m = rx * k, ry * k, rz * k, 1 + s * 1e-6
    x, y, z = x - tx, y - ty, z - tz
    x, y, z = (x + rz * y - ry * z) / m, (-rz * x + y + rx * z) / m, (ry * x - rx * y + z) / m
    phi, lam = _geo(x, y, z, F_G)
    e2 = F_G * (2 - F_G); ep2 = e2 / (1 - e2)
    phi0, lam0, k0 = np.radians(31.7343936111111), np.radians(35.2045169444444), 1.0000067
    def M(p):
        return A * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * p
                    - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * np.sin(2 * p)
                    + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * np.sin(4 * p) - 35 * e2 ** 3 / 3072 * np.sin(6 * p))
    N = A / np.sqrt(1 - e2 * np.sin(phi) ** 2); T = np.tan(phi) ** 2; C = ep2 * np.cos(phi) ** 2
    a = (lam - lam0) * np.cos(phi)
    E = 219529.584 + k0 * N * (a + (1 - T + C) * a ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * a ** 5 / 120)
    Nn = 626907.390 + k0 * (M(phi) - M(phi0) + N * np.tan(phi) * (a * a / 2 + (5 - T + 9 * C + 4 * C * C) * a ** 4 / 24
                                                                 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * a ** 6 / 720))
    return E, Nn

# ---------- per tile ----------

G = {}

def init(mask_file, step=STEP):
    global STEP
    STEP = step
    d = np.load(mask_file)
    land = d["land"]
    pyr = [land]
    while min(pyr[-1].shape) > 2:   # "any land" pyramid: level k = blocks of res*2^k
        a = pyr[-1]; a = np.pad(a, ((0, a.shape[0] % 2), (0, a.shape[1] % 2)))
        pyr.append(a.reshape(a.shape[0] // 2, 2, a.shape[1] // 2, 2).any(axis=(1, 3)))
    G.update(pyr=pyr, x0=float(d["x0"]), y0=float(d["y0"]), res=float(d["res"]))

def tile_land(z, x, y):
    n = TS * 2 ** z
    j, i = np.mgrid[0:TS, 0:TS] + 0.5
    lon = (x * TS + i) / n * 360 - 180
    lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (y * TS + j) / n))))
    px = 40075016.7 * np.cos(np.radians(lat.mean())) / n          # ground size of one pixel
    k = int(np.clip(np.floor(np.log2(max(px / G["res"], 1))), 0, len(G["pyr"]) - 1))
    L, r = G["pyr"][k], G["res"] * 2 ** k
    E, N = wgs_to_itm(lat, lon)
    c = np.floor((E - G["x0"]) / r).astype(int); rr = np.floor((G["y0"] - N) / r).astype(int)
    ok = (c >= 0) & (rr >= 0) & (c < L.shape[1]) & (rr < L.shape[0])
    out = np.zeros((TS, TS), bool)
    out[ok] = L[rr[ok], c[ok]]
    return out

def smooth_fill(h, valid):
    """06_requantize.py's coarse-to-fine normalized convolution over the no-data part."""
    v = valid.astype(np.float64); hv = np.where(valid, h, 0.0)
    fill = np.full(h.shape, h[valid].mean())
    for sigma in (270, 90, 30, 10, 3):
        num = ndimage.gaussian_filter(hv, sigma, mode="nearest")
        den = ndimage.gaussian_filter(v, sigma, mode="nearest")
        w = np.clip(den / 0.25, 0, 1)
        fill = w * (num / np.maximum(den, 1e-9)) + (1 - w) * fill
    return fill

def process(h, land):
    """h: nearest-filled heights (from 05), land: bool. Returns heights and the no-data mask."""
    nod = ~land
    if not nod.any():
        return h, nod
    if not land.any():
        return h, nod
    near = h[tuple(ndimage.distance_transform_edt(nod, return_distances=False, return_indices=True))]
    # nearest is streaky beyond rugged borders; blurred, it stays flat at a shore
    near = ndimage.gaussian_filter(near, 12, mode="nearest")
    fill = np.minimum(smooth_fill(h, land), near)
    fill = ndimage.gaussian_filter(fill, 2, mode="nearest")      # soften the min() seams
    out = np.where(land, h, fill)
    blend = ndimage.gaussian_filter(nod.astype(np.float64), 1.5) * land  # seam on the land side only
    return np.where(land, out * (1 - blend) + ndimage.gaussian_filter(out, 1.5) * blend, out), nod

def decode(data):
    a = np.asarray(Image.open(io.BytesIO(data)).convert("RGB")).astype(np.float64)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768

def encode(h, nod):
    h = np.round(h / STEP) * STEP
    v = np.clip(h + 32768, 0, 65535.75)
    r = np.floor(v / 256); g = np.floor(v - r * 256); b = np.floor((v - np.floor(v)) * 256)
    b[nod] = NODATA_BLUE
    bio = io.BytesIO()
    Image.fromarray(np.dstack([r, g, b]).astype(np.uint8)).save(bio, "WEBP", lossless=True, method=5)
    return bio.getvalue()

def recode(item):
    (z, x, y), data = item
    land = tile_land(z, x, y)
    h, nod = process(decode(data), land)
    return zxy_to_tileid(z, x, y), encode(h, nod), int(nod.sum())

def main(src, tif, dst):
    t0 = time.time()
    mask_file = os.path.splitext(dst)[0] + ".land50.npz"
    if not os.path.exists(mask_file):
        land, x0, y0, res = land_mask(tif)
        np.savez_compressed(mask_file, land=land, x0=x0, y0=y0, res=res)
        print("land mask", land.shape, round(land.mean(), 3), round(time.time() - t0), "s", flush=True)
    with open(src, "rb") as f:
        get = MmapSource(f); rd = Reader(get)
        header, meta = rd.header(), rd.metadata()
        items = sorted(all_tiles(get), key=lambda it: zxy_to_tileid(*it[0]))
    print("tiles", len(items), flush=True)
    with ProcessPoolExecutor(int(os.environ.get("WORKERS", "6")), initializer=init, initargs=(mask_file, STEP)) as ex, open(dst, "wb") as f:
        w = Writer(f); n_out = 0; n_nod = 0
        for i, (tid, data, nn) in enumerate(ex.map(recode, items, chunksize=8)):
            w.write_tile(tid, data); n_out += len(data); n_nod += nn
            if i % 1000 == 0:
                print(i, round(time.time() - t0), flush=True)
        keys = ["tile_type", "min_zoom", "max_zoom", "min_lon_e7", "min_lat_e7", "max_lon_e7", "max_lat_e7",
                "center_zoom", "center_lon_e7", "center_lat_e7"]
        hdr = {k: header[k] for k in keys}
        hdr["tile_compression"] = Compression.NONE
        w.finalize(hdr, dict(meta, precision_m=STEP, nodata="blue channel == 1"))
    print(f"done {n_out/1e6:.0f} MB, {n_nod/1e6:.0f} M no-data px, {time.time()-t0:.0f}s")


if __name__ == "__main__":
    if len(sys.argv) > 4:
        STEP = float(sys.argv[4])  # module global, passed to the workers by init()
    main(sys.argv[1], sys.argv[2], sys.argv[3])
