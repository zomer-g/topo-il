"""Write the site's DEM as one GeoTIFF for download: the whole country, 10 m
cells on the Israeli TM Grid (EPSG:2039), heights in metres above sea level.

Source: the same Terrarium tiles the viewer draws (israel-dem-v3.pmtiles, z13,
about 8 m per pixel), sampled bilinearly at the centre of every cell of the
original 10 m grid (dem_raw_10m.tif, from 01_rasterize.bat), so the cells line
up with the TIN DEM that 03_tin_interpolate.py built. Pixels the tiles mark as
no-data (blue byte 1: sea, lakes, outside the survey, see 07_nodata.py) are
NaN here. Heights are rounded to 0.25 m, as in the tiles.

The file is a tiled Float32 GeoTIFF, deflate with the floating-point
predictor, NaN as no-data (GDAL_NODATA), with internal overviews at 1/4,
1/16 and 1/64 so GIS programs show the whole country quickly. Written with
numpy and zlib only (no GDAL on this machine).

Usage: python 08_geotiff.py israel-dem-v3.pmtiles dem_raw_10m.tif out.tif
"""
import io, math, os, struct, sys, time, zlib
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
_07 = __import__("07_nodata")
wgs_to_itm = _07.wgs_to_itm

TS = 512          # GeoTIFF tile and Terrarium tile size
Z = 13
RES = 10.0
STEP = 0.25
OVR = (4, 16, 64)
WORLD = (1 << Z) * TS

# ---------- ITM -> WGS84, numerically (07 has only the forward way) ----------

def itm_to_wgs(E, N):
    lat = 31.7343936111111 + (N - 626907.390) / 110900.0
    lon = 35.2045169444444 + (E - 219529.584) / (111320.0 * np.cos(np.radians(lat)))
    d = 1e-5
    for _ in range(4):
        e0, n0 = wgs_to_itm(lat, lon)
        e1, n1 = wgs_to_itm(lat + d, lon)
        e2, n2 = wgs_to_itm(lat, lon + d)
        a, b, c, dd = (e1 - e0) / d, (e2 - e0) / d, (n1 - n0) / d, (n2 - n0) / d
        re, rn = E - e0, N - n0
        det = a * dd - b * c
        lat = lat + (dd * re - b * rn) / det
        lon = lon + (a * rn - c * re) / det
    return lat, lon

# ---------- worker: one row of output tiles ----------

G = {}

def init(src):
    from pmtiles.reader import Reader, MmapSource
    G["r"] = Reader(MmapSource(open(src, "rb")))
    G["cache"] = {}

def tile(x, y):
    c = G["cache"]
    if (x, y) not in c:
        if len(c) > 400:
            c.clear()
        data = G["r"].get(Z, x, y)
        if data is None:
            c[(x, y)] = None
        else:
            a = np.asarray(Image.open(io.BytesIO(data)).convert("RGB"))
            h = a[..., 0] * 256.0 + a[..., 1] + a[..., 2] / 256.0 - 32768
            c[(x, y)] = (h.astype(np.float32), a[..., 2] == 1)
    return c[(x, y)]

def block(x0, y0, w, h):
    """Heights of a w x h block of cells whose top-left corner is ITM (x0, y0)."""
    # exact lat/lon on a coarse grid, bilinear in between (error well under 1 mm)
    s = 32
    gi = np.arange(0, w + s, s, dtype=np.float64); gj = np.arange(0, h + s, s, dtype=np.float64)
    GE, GN = np.meshgrid(x0 + gi * RES, y0 - gj * RES)
    lat, lon = itm_to_wgs(GE, GN)
    def interp(g):
        fi = (np.arange(w) + 0.5) / s; fj = (np.arange(h) + 0.5) / s
        i0 = np.minimum(fi.astype(int), len(gi) - 2); j0 = np.minimum(fj.astype(int), len(gj) - 2)
        ti = fi - i0; tj = fj - j0
        a = g[j0][:, i0] * (1 - ti) + g[j0][:, i0 + 1] * ti
        b = g[j0 + 1][:, i0] * (1 - ti) + g[j0 + 1][:, i0 + 1] * ti
        return a * (1 - tj)[:, None] + b * tj[:, None]
    la, lo = np.radians(interp(lat)), interp(lon)
    px = (lo + 180) / 360 * WORLD - 0.5
    py = (1 - np.log(np.tan(la) + 1 / np.cos(la)) / math.pi) / 2 * WORLD - 0.5
    tx0, ty0 = int(np.floor(px.min())) // TS, int(np.floor(py.min())) // TS
    tx1, ty1 = int(np.floor(px.max())) // TS + 1, int(np.floor(py.max())) // TS + 1
    nx, ny = tx1 - tx0 + 1, ty1 - ty0 + 1
    hm = np.zeros((ny * TS, nx * TS), np.float32); nd = np.ones((ny * TS, nx * TS), bool)
    for j in range(ny):
        for i in range(nx):
            t = tile(tx0 + i, ty0 + j)
            if t is not None:
                hm[j * TS:(j + 1) * TS, i * TS:(i + 1) * TS] = t[0]
                nd[j * TS:(j + 1) * TS, i * TS:(i + 1) * TS] = t[1]
    if nd.all():
        return np.full((h, w), np.nan, np.float32)
    px -= tx0 * TS; py -= ty0 * TS
    i0 = np.floor(px).astype(int); j0 = np.floor(py).astype(int)
    fx = (px - i0).astype(np.float32); fy = (py - j0).astype(np.float32)
    out = np.zeros((h, w), np.float32); wsum = np.zeros((h, w), np.float32)
    for dj, di, wt in ((0, 0, (1 - fx) * (1 - fy)), (0, 1, fx * (1 - fy)),
                       (1, 0, (1 - fx) * fy), (1, 1, fx * fy)):
        ok = ~nd[j0 + dj, i0 + di]
        out += np.where(ok, hm[j0 + dj, i0 + di] * wt, 0); wsum += np.where(ok, wt, 0)
    near = ~nd[j0 + (fy >= 0.5), i0 + (fx >= 0.5)]  # no data where the nearest pixel has none
    out = np.where(near & (wsum > 0), out / np.maximum(wsum, 1e-6), np.nan)
    return (np.round(out / STEP) * STEP).astype(np.float32)

def pack(a):
    """One TIFF tile: float predictor (byte planes, then byte differencing), deflate."""
    full = np.full((TS, TS), np.nan, np.float32); full[:a.shape[0], :a.shape[1]] = a
    b = full.astype(">f4").view(np.uint8).reshape(TS, TS, 4).transpose(0, 2, 1).reshape(TS, TS * 4)
    d = np.diff(b, axis=1, prepend=np.uint8(0)).astype(np.uint8)
    return zlib.compress(d.tobytes(), 6)

def reduce(a, f):
    h, w = a.shape
    a = np.pad(a, ((0, (-h) % f), (0, (-w) % f)), constant_values=np.nan)
    v = a.reshape(a.shape[0] // f, f, a.shape[1] // f, f)
    with np.errstate(invalid="ignore"):
        return np.nanmean(v, axis=(1, 3)).astype(np.float32)

def do_row(args):
    j, W, H, X0, Y0 = args
    tiles, small = [], []
    h = min(TS, H - j * TS)
    for i in range((W + TS - 1) // TS):
        w = min(TS, W - i * TS)
        a = block(X0 + i * TS * RES, Y0 - j * TS * RES, w, h)
        tiles.append(pack(a)); small.append(reduce(a, OVR[0]))
    return j, tiles, np.hstack(small)

# ---------- TIFF writer ----------

def tags_for(W, H, offs, cnts, X0, Y0, res, extra):
    geokeys = [1, 1, 0, 4, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, 2039, 3076, 0, 1, 9001]
    t = [(256, 4, [W]), (257, 4, [H]), (258, 3, [32]), (259, 3, [8]), (262, 3, [1]),
         (277, 3, [1]), (284, 3, [1]), (317, 3, [3]), (322, 3, [TS]), (323, 3, [TS]),
         (324, 4, offs), (325, 4, cnts), (339, 3, [3])]
    if extra:
        t = [(254, 4, [1])] + t
    else:
        t += [(33550, 12, [res, res, 0.0]), (33922, 12, [0.0, 0.0, 0.0, X0, Y0, 0.0]),
              (34735, 3, geokeys), (42113, 2, "nan")]
    return t

def write_ifd(f, tags, next_ifd_pos_fix):
    """Write one IFD at the end of f, values after it. Returns its offset."""
    size = {2: 1, 3: 2, 4: 4, 12: 8}; fmt = {3: "H", 4: "I", 12: "d"}
    pos = f.seek(0, 2)
    if pos % 2:
        f.write(b"\0"); pos += 1
    n = len(tags)
    data_pos = pos + 2 + n * 12 + 4
    head, blob = [struct.pack("<H", n)], b""
    for tag, typ, val in tags:
        if typ == 2:
            raw = val.encode() + b"\0"; cnt = len(raw)
        else:
            raw = struct.pack("<%d%s" % (len(val), fmt[typ]), *val); cnt = len(val)
        if len(raw) <= 4:
            head.append(struct.pack("<HHI", tag, typ, cnt) + raw.ljust(4, b"\0"))
        else:
            if len(blob) % 2:
                blob += b"\0"
            head.append(struct.pack("<HHII", tag, typ, cnt, data_pos + len(blob)))
            blob += raw
    f.write(b"".join(head)); nxt = f.tell(); f.write(b"\0\0\0\0"); f.write(blob)
    f.seek(next_ifd_pos_fix); f.write(struct.pack("<I", pos))
    return nxt

def tiles_of(a):
    H, W = a.shape
    return [pack(a[j:j + TS, i:i + TS]) for j in range(0, H, TS) for i in range(0, W, TS)]

def main(src, raw, dst):
    Image.MAX_IMAGE_PIXELS = None
    t = Image.open(raw).tag_v2
    W, H = t[256], t[257]; X0, Y0 = t[33922][3], t[33922][4]
    assert t[33550][0] == RES
    rows = (H + TS - 1) // TS
    print(f"{W} x {H} cells, {rows} rows of tiles", flush=True)
    t0 = time.time()
    levels = [None] * rows; done = 0
    with open(dst, "wb") as f, ProcessPoolExecutor(os.cpu_count(), initializer=init, initargs=(src,)) as ex:
        f.write(b"II*\0\0\0\0\0")
        offs, cnts = [None] * rows, [None] * rows
        for j, tl, small in ex.map(do_row, [(j, W, H, X0, Y0) for j in range(rows)]):
            o = []
            for b in tl:
                o.append(f.tell()); f.write(b)
            offs[j], cnts[j] = o, [len(b) for b in tl]
            levels[j] = small; done += 1
            if done % 10 == 0:
                print(f"{done}/{rows} rows, {f.tell() / 1e6:.0f} MB, {time.time() - t0:.0f}s", flush=True)
        offs = [x for r in offs for x in r]; cnts = [x for r in cnts for x in r]
        ovr = [np.vstack(levels)]
        ovr += [reduce(ovr[0], OVR[1] // OVR[0]), reduce(ovr[0], OVR[2] // OVR[0])]
        ovr_tiles = []
        for a in ovr:
            o, c = [], []
            for b in tiles_of(a):
                o.append(f.tell()); f.write(b); c.append(len(b))
            ovr_tiles.append((a, o, c))
        fix = 4
        fix = write_ifd(f, tags_for(W, H, offs, cnts, X0, Y0, RES, False), fix)
        for k, (a, o, c) in enumerate(ovr_tiles):
            fix = write_ifd(f, tags_for(a.shape[1], a.shape[0], o, c, X0, Y0, RES * OVR[k], True), fix)
        size = f.seek(0, 2)
    assert size < 2 ** 32, "over 4 GB: would need BigTIFF"
    print(f"done: {dst}, {size / 1e6:.0f} MB, {time.time() - t0:.0f}s", flush=True)

if __name__ == "__main__":
    main(*sys.argv[1:4])
