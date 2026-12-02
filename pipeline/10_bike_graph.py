"""Build the bike routing graph from OSM roads and the project's own DEM.

Input:
  - Geofabrik "free" roads shapefile for Israel and Palestine
    (https://download.geofabrik.de/asia/israel-and-palestine-latest-free.shp.zip,
     file gis_osm_roads_free_1.*)
  - israel-dem.pmtiles (the same Terrarium tiles the viewer shows; z13 is ~8 m per pixel,
    resampled from the 10 m TIN DEM)

Output: bike-graph.npz, loaded by server/router.py.

Every way is densified to points at most 20 m apart and every point gets an
elevation from the DEM (bridges and tunnels are interpolated between their
ends instead of following the ground below). Ways are split into edges at
shared OSM nodes. Per edge we keep the length and a grade weighted climb in
each direction: a metre of climbing at grade g counts 1 + (g / 5%)^2, so steep
pitches cost much more than the same height gained gently.

Usage: python 10_bike_graph.py <roads_shp_without_ext> <dir_with_pmtiles> <out.npz>
"""
import io, math, os, sys, time
import numpy as np
import shapefile
from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

STEP_M = 20.0
EXCLUDE = {"motorway", "motorway_link", "busway"}
FACTOR = {
    "cycleway": 0.75, "living_street": 0.95, "residential": 1.0, "service": 1.1, "unclassified": 1.05,
    "pedestrian": 1.25, "tertiary": 1.1, "tertiary_link": 1.1, "secondary": 1.35, "secondary_link": 1.35,
    "primary": 1.7, "primary_link": 1.7, "trunk": 3.0, "trunk_link": 3.0,
    "track": 1.3, "track_grade1": 1.15, "track_grade2": 1.3, "track_grade3": 1.5, "track_grade4": 1.9,
    "track_grade5": 2.4, "path": 1.45, "footway": 1.5, "bridleway": 1.6, "unknown": 1.5, "steps": 15.0,
}
UNPAVED = {"track", "track_grade2", "track_grade3", "track_grade4", "track_grade5", "path", "bridleway"}
# classes where an OSM oneway tag is about cars and is respected for bikes too
ONEWAY_CLASSES = {"residential", "service", "unclassified", "tertiary", "tertiary_link", "secondary",
                  "secondary_link", "primary", "primary_link", "trunk", "trunk_link", "living_street"}
CLASS_IDS = {c: i for i, c in enumerate(sorted(FACTOR))}

R_LAT = 110574.0
def m_per_deg_lon(lat):
    return 111320.0 * np.cos(np.radians(lat))


def read_roads(path):
    r = shapefile.Reader(path)
    names = [f[0] for f in r.fields[1:]]
    i_f, i_o, i_b, i_t = names.index("fclass"), names.index("oneway"), names.index("bridge"), names.index("tunnel")
    lons, lats, way_of, cls, ow, flat = [], [], [], [], [], []
    w = 0
    for sr in r.iterShapeRecords():
        rec = sr.record
        fc = rec[i_f]
        if fc in EXCLUDE or fc not in FACTOR:
            continue
        pts = sr.shape.points
        parts = list(sr.shape.parts) + [len(pts)]
        for p0, p1 in zip(parts[:-1], parts[1:]):
            if p1 - p0 < 2:
                continue
            seg = np.asarray(pts[p0:p1], dtype=np.float64)
            lons.append(seg[:, 0]); lats.append(seg[:, 1])
            way_of.append(np.full(p1 - p0, w, np.int32))
            cls.append(CLASS_IDS[fc])
            o = rec[i_o] if fc in ONEWAY_CLASSES else "B"
            ow.append({"F": 1, "T": -1}.get(o, 0))
            flat.append(rec[i_b] == "T" or rec[i_t] == "T")
            w += 1
    return (np.concatenate(lons), np.concatenate(lats), np.concatenate(way_of),
            np.asarray(cls, np.int16), np.asarray(ow, np.int8), np.asarray(flat, bool))


class DemSampler:
    def __init__(self, tiles_dir, z=13):
        os.environ["TILES_DIR"] = tiles_dir
        from server.tiles import PMTilesSource
        self.src = PMTilesSource("israel-dem.pmtiles")
        self.z = z

    def tile(self, x, y):
        b = self.src.get(self.z, x, y)
        if not b:
            return None
        a = np.asarray(Image.open(io.BytesIO(b)).convert("RGB"), dtype=np.float32)
        return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768

    def sample(self, lon, lat):
        n = 2 ** self.z
        xf = (lon + 180) / 360 * n
        lr = np.radians(lat)
        yf = (1 - np.log(np.tan(lr) + 1 / np.cos(lr)) / math.pi) / 2 * n
        tx, ty = np.floor(xf).astype(np.int64), np.floor(yf).astype(np.int64)
        out = np.full(len(lon), np.nan, np.float32)
        key = tx * n + ty
        order = np.argsort(key, kind="stable")
        ks = key[order]
        cuts = np.flatnonzero(np.diff(ks)) + 1
        groups = np.split(order, cuts)
        for gi, idx in enumerate(groups):
            x, y = int(tx[idx[0]]), int(ty[idx[0]])
            h = self.tile(x, y)
            if h is None:
                continue
            S = h.shape[0]
            px = np.clip((xf[idx] - x) * S - 0.5, 0, S - 1.001)
            py = np.clip((yf[idx] - y) * S - 0.5, 0, S - 1.001)
            x0, y0 = px.astype(np.int64), py.astype(np.int64)
            fx, fy = px - x0, py - y0
            v = (h[y0, x0] * (1 - fx) * (1 - fy) + h[y0, x0 + 1] * fx * (1 - fy) +
                 h[y0 + 1, x0] * (1 - fx) * fy + h[y0 + 1, x0 + 1] * fx * fy)
            out[idx] = v
            if gi % 500 == 0:
                print(f"  dem tiles {gi}/{len(groups)}", flush=True)
        # tiles outside the data come back as nodata filled near the coast; sea is <= -30000
        out[out < -1000] = np.nan
        return out


def main(shp, tiles_dir, out):
    t0 = time.time()
    lon, lat, way, cls, ow, flat = read_roads(shp)
    W = len(cls)
    print(f"ways {W}, points {len(lon)}  ({time.time()-t0:.0f}s)", flush=True)

    # --- junctions: OSM nodes shared by several ways (identical coordinates) or way ends
    key = np.round(lon * 1e7).astype(np.int64) * (1 << 31) + np.round(lat * 1e7).astype(np.int64)
    uniq, node_of, counts = np.unique(key, return_inverse=True, return_counts=True)
    first = np.r_[True, way[1:] != way[:-1]]
    last = np.r_[way[1:] != way[:-1], True]
    junction = (counts[node_of] > 1) | first | last

    # --- densify every segment to <= STEP_M
    same = way[1:] == way[:-1]
    mlon = m_per_deg_lon((lat[1:] + lat[:-1]) / 2)
    dx = (lon[1:] - lon[:-1]) * mlon
    dy = (lat[1:] - lat[:-1]) * R_LAT
    seglen = np.hypot(dx, dy)
    nsub = np.where(same, np.maximum(1, np.ceil(seglen / STEP_M)).astype(np.int64), 1)
    # each original point i (except a way's last) emits nsub[i] points: itself + nsub-1 inserted
    emit = np.r_[np.where(same, nsub, 1), 1]
    emit[np.flatnonzero(~same)] = 1
    src = np.repeat(np.arange(len(lon)), emit)
    k = np.arange(len(src)) - np.repeat(np.cumsum(emit) - emit, emit)
    nxt = np.minimum(src + 1, len(lon) - 1)
    frac = np.where(k > 0, k / np.repeat(np.r_[nsub, 1], emit), 0.0)
    slon = lon[src] + (lon[nxt] - lon[src]) * frac
    slat = lat[src] + (lat[nxt] - lat[src]) * frac
    sway = way[src]
    sjunc = junction[src] & (k == 0)
    snode = np.where(sjunc, node_of[src], -1)
    print(f"densified points {len(slon)}  ({time.time()-t0:.0f}s)", flush=True)

    # --- elevation
    ele = DemSampler(tiles_dir).sample(slon, slat)
    print(f"dem sampled, missing {np.isnan(ele).mean()*100:.1f}%  ({time.time()-t0:.0f}s)", flush=True)
    wstart = np.flatnonzero(np.r_[True, sway[1:] != sway[:-1]])
    wend = np.r_[wstart[1:], len(sway)]
    for a, b in zip(wstart, wend):
        e = ele[a:b]
        bad = np.isnan(e)
        if flat[sway[a]] and not np.isnan(e[0]) and not np.isnan(e[-1]):
            ele[a:b] = np.linspace(e[0], e[-1], b - a)
        elif bad.any():
            if bad.all():
                ele[a:b] = 0
            else:
                ii = np.arange(b - a)
                ele[a:b] = np.interp(ii, ii[~bad], e[~bad])
    print(f"elevation fixed  ({time.time()-t0:.0f}s)", flush=True)

    # --- per segment length and weighted climb, cumulative within each way
    s_same = sway[1:] == sway[:-1]
    sm = m_per_deg_lon((slat[1:] + slat[:-1]) / 2)
    sl = np.hypot((slon[1:] - slon[:-1]) * sm, (slat[1:] - slat[:-1]) * R_LAT)
    dh = (ele[1:] - ele[:-1]).astype(np.float64)
    grade = np.clip(np.abs(dh) / np.maximum(sl, 1.0), 0, 0.35)
    wgt = 1 + (grade / 0.05) ** 2
    up = np.where(s_same, np.maximum(dh, 0) * wgt, 0)
    dn = np.where(s_same, np.maximum(-dh, 0) * wgt, 0)
    sl = np.where(s_same, sl, 0)
    def cum(v):
        c = np.r_[0.0, np.cumsum(v)]
        return (c - np.repeat(c[wstart], wend - wstart)).astype(np.float32)
    cumlen, cumup, cumdn = cum(sl), cum(up), cum(dn)

    # --- edges between consecutive junctions inside each way
    jpos = np.flatnonzero(snode >= 0)
    ea, eb = jpos[:-1], jpos[1:]
    keep = sway[ea] == sway[eb]
    ea, eb = ea[keep], eb[keep]
    # compact node ids
    used = np.unique(np.r_[snode[ea], snode[eb]])
    remap = np.full(len(uniq), -1, np.int64); remap[used] = np.arange(len(used))
    eu, ev = remap[snode[ea]], remap[snode[eb]]
    N = len(used)
    # self loops and parallel edges: split at an inner point (a new node) or drop
    seen = set()
    extra_nodes = {}
    new_a, new_b, new_u, new_v = [], [], [], []
    for a, b, u, v in zip(ea.tolist(), eb.tolist(), eu.tolist(), ev.tolist()):
        pair = (u, v) if u < v else (v, u)
        if u != v and pair not in seen:
            seen.add(pair); new_a.append(a); new_b.append(b); new_u.append(u); new_v.append(v); continue
        if b - a < 2:
            continue
        m = (a + b) // 2
        mid = extra_nodes.setdefault(m, N + len(extra_nodes))
        for (aa, bb, uu, vv) in ((a, m, u, mid), (m, b, mid, v)):
            p = (uu, vv) if uu < vv else (vv, uu)
            if uu != vv and p not in seen:
                seen.add(p); new_a.append(aa); new_b.append(bb); new_u.append(uu); new_v.append(vv)
    N += len(extra_nodes)
    ea, eb = np.asarray(new_a, np.int64), np.asarray(new_b, np.int64)
    eu, ev = np.asarray(new_u, np.int64), np.asarray(new_v, np.int64)
    E = len(ea)
    ew = sway[ea]
    e_cls = cls[ew]
    e_ow = ow[ew]
    e_len = cumlen[eb] - cumlen[ea]
    e_upf = cumup[eb] - cumup[ea]
    e_upr = cumdn[eb] - cumdn[ea]
    print(f"nodes {N}, edges {E}  ({time.time()-t0:.0f}s)", flush=True)

    # --- directed edges, sorted by source (CSR)
    fwd = e_ow >= 0
    rev = e_ow <= 0
    d_src = np.r_[eu[fwd], ev[rev]]
    d_dst = np.r_[ev[fwd], eu[rev]]
    d_eid = np.r_[np.flatnonzero(fwd), np.flatnonzero(rev)].astype(np.int32)
    d_dir = np.r_[np.ones(fwd.sum(), np.int8), -np.ones(rev.sum(), np.int8)]
    o = np.argsort(d_src, kind="stable")
    d_src, d_dst, d_eid, d_dir = d_src[o], d_dst[o], d_eid[o], d_dir[o]
    indptr = np.r_[0, np.cumsum(np.bincount(d_src, minlength=N))].astype(np.int64)

    # which edge each densified point belongs to (for snapping)
    seq_edge = np.full(len(slon), -1, np.int32)
    lens = (eb - ea).astype(np.int64)
    idx = np.repeat(ea, lens) + (np.arange(lens.sum()) - np.repeat(np.cumsum(lens) - lens, lens))
    seq_edge[idx] = np.repeat(np.arange(E, dtype=np.int32), lens)
    seq_edge[eb] = np.where(seq_edge[eb] < 0, np.arange(E, dtype=np.int32), seq_edge[eb])

    factor = np.array([FACTOR[c] for c in sorted(FACTOR)], np.float32)
    unpaved = np.array([c in UNPAVED for c in sorted(FACTOR)], bool)
    np.savez_compressed(
        out, version=np.int32(1), n_nodes=np.int64(N),
        indptr=indptr, d_dst=d_dst.astype(np.int32), d_eid=d_eid, d_dir=d_dir,
        e_a=ea.astype(np.int32), e_b=eb.astype(np.int32), e_cls=e_cls, e_len=e_len.astype(np.float32),
        e_upf=e_upf.astype(np.float32), e_upr=e_upr.astype(np.float32),
        s_lon=np.round(slon * 1e7).astype(np.int32), s_lat=np.round(slat * 1e7).astype(np.int32),
        s_ele=ele.astype(np.float32), s_cumlen=cumlen, s_cumup=cumup, s_cumdn=cumdn, s_edge=seq_edge,
        cls_factor=factor, cls_unpaved=unpaved, cls_names=np.array(sorted(FACTOR)),
    )
    print(f"wrote {out} {os.path.getsize(out)/1e6:.0f} MB  ({time.time()-t0:.0f}s)")


if __name__ == "__main__":
    main(*sys.argv[1:4])
