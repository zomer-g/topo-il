"""Superseded by 07_nodata.py (which also marks no-data over water).

Re-encode the DEM PMTiles: smooth out nearest-neighbour smears, then round
elevations to a fixed step.

Smears: 05_make_pmtiles.py filled pixels without data (outside the survey,
at the edges of the overviews) with the nearest valid value. That leaves
long straight runs of identical values, which hillshading draws as streaks
radiating out of the country. Real terrain from a TIN almost never has three
exactly equal neighbours, so such pixels are masked and refilled with a
smooth surface (normalized convolution at growing scales).

Rounding: Terrarium keeps 1/256 m in the blue channel. The DEM comes from 5 m
contour lines, so that precision is noise, and it is what makes lossless WebP
big. Rounding to 0.25 m makes tiles about 2.6x smaller with no visible change.

Usage: python 06_requantize.py in.pmtiles out.pmtiles [step_m]
"""
import io, sys, time
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from PIL import Image
from scipy import ndimage
from pmtiles.reader import Reader, MmapSource, all_tiles
from pmtiles.writer import Writer
from pmtiles.tile import zxy_to_tileid, Compression

STEP = float(sys.argv[3]) if len(sys.argv) > 3 else 0.25


def desmear(h):
    p = np.pad(h, 1, mode="edge")
    eq = np.zeros(h.shape, np.int8)
    H, W = h.shape
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            if dx or dy:
                eq += p[1 + dy:1 + dy + H, 1 + dx:1 + dx + W] == h
    m = eq >= 3
    if m.mean() < 0.002:
        return h
    m = ndimage.binary_closing(m, iterations=2) | m
    m = ndimage.binary_dilation(m, iterations=1)
    # leftover specks of "data" inside a smear are the smear's own edges
    lab, n = ndimage.label(~m)
    if n > 1:
        size = np.bincount(lab.ravel())
        m |= (size[lab] < 400) & (lab > 0)
    valid = ~m
    if not valid.any():
        return h
    # coarse to fine: each finer estimate is blended in where it has enough
    # support, so the filled surface has no steps where a scale runs out
    v = valid.astype(np.float64)
    hv = np.where(valid, h, 0.0)
    fill = np.full(h.shape, h[valid].mean())
    for sigma in (270, 90, 30, 10, 3):
        num = ndimage.gaussian_filter(hv, sigma, mode="nearest")
        den = ndimage.gaussian_filter(v, sigma, mode="nearest")
        est = num / np.maximum(den, 1e-9)
        w = np.clip(den / 0.25, 0, 1)
        fill = w * est + (1 - w) * fill
    out = np.where(valid, h, fill)
    # soften the seam between kept and refilled pixels
    blend = ndimage.gaussian_filter(m.astype(np.float64), 1.5)
    sm = ndimage.gaussian_filter(out, 1.5)
    return np.where(valid, out * (1 - blend) + sm * blend, out)


def recode(item):
    (z, x, y), data = item
    a = np.asarray(Image.open(io.BytesIO(data)).convert("RGB")).astype(np.float64)
    h = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    h = desmear(h)
    h = np.round(h / STEP) * STEP
    v = np.clip(h + 32768, 0, 65535.99)
    r = np.floor(v / 256); g = np.floor(v - r * 256); b = np.floor((v - np.floor(v)) * 256)
    bio = io.BytesIO()
    Image.fromarray(np.dstack([r, g, b]).astype(np.uint8)).save(bio, "WEBP", lossless=True, method=5)
    return zxy_to_tileid(z, x, y), bio.getvalue()


def main(src, dst):
    t0 = time.time()
    with open(src, "rb") as f:
        get = MmapSource(f)
        rd = Reader(get)
        header, meta = rd.header(), rd.metadata()
        items = list(all_tiles(get))
    print("tiles", len(items), flush=True)
    items.sort(key=lambda it: zxy_to_tileid(*it[0]))
    n_in = sum(len(d) for _, d in items)
    with ProcessPoolExecutor() as ex, open(dst, "wb") as f:
        w = Writer(f)
        n_out = 0
        for i, (tid, data) in enumerate(ex.map(recode, items, chunksize=8)):
            w.write_tile(tid, data)
            n_out += len(data)
            if i % 500 == 0:
                print(i, round(time.time() - t0), flush=True)
        keys = ["tile_type", "min_zoom", "max_zoom", "min_lon_e7", "min_lat_e7", "max_lon_e7", "max_lat_e7",
                "center_zoom", "center_lon_e7", "center_lat_e7"]
        hdr = {k: header[k] for k in keys}
        hdr["tile_compression"] = Compression.NONE
        meta = dict(meta, precision_m=STEP)
        w.finalize(hdr, meta)
    print(f"done {n_in/1e6:.0f} MB -> {n_out/1e6:.0f} MB in {time.time()-t0:.0f}s")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
