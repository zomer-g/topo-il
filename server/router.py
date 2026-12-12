"""Bike routing over the graph built by pipeline/10_bike_graph.py.

Cost of a directed edge = length * road class factor (x4 on unpaved when
asked to avoid it) + climb_weight * grade weighted climb in that direction.
climb_weight is "metres of extra riding worth one metre of (weighted) climb":
0 is the shortest ride, around 40 avoids climbs hard.

Routes start and end at the nearest point of the network, not at the
nearest junction: the start is a virtual node joined to both ends of its
edge, the end is reached through either end of its edge.
"""
import math, os, threading, time
import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

R_LAT = 110574.0
LON_M = 111320.0 * math.cos(math.radians(31.5))
PRESETS = [("short", "הכי ישיר", 0.0), ("balanced", "מאוזן", 12.0), ("flat", "מינימום עליות", 45.0)]

_graph = None
_status = {"state": "idle", "error": None}
_lock = threading.Lock()


def status():
    return dict(_status)


def load_async():
    threading.Thread(target=_load, daemon=True).start()


def _load():
    global _graph
    with _lock:
        if _graph is not None or _status["state"] == "loading":
            return
        _status["state"] = "loading"
    try:
        t0 = time.time()
        path = os.environ.get("BIKE_GRAPH_PATH")
        if not path:
            from server.tiles import s3, bucket
            path = "/tmp/bike-graph.npz"
            key = os.environ.get("BIKE_GRAPH_KEY", "routing/bike-graph.npz")
            if not os.path.exists(path):
                s3().download_file(bucket(), key, path + ".part")
                os.replace(path + ".part", path)
        _graph = Graph(path)
        if not os.environ.get("BIKE_GRAPH_PATH"):
            # every array is in memory now; /tmp may be RAM in the container, and during a
            # deploy two processes overlap, so the 179 MB copy would count twice
            try: os.remove(path)
            except OSError: pass
        _status["state"] = "ready"
        print(f"bike graph ready in {time.time()-t0:.1f}s: {_graph.N} nodes", flush=True)
    except Exception as e:  # keep serving tiles even when routing data is missing
        _status["state"] = "error"
        _status["error"] = repr(e)
        print("bike graph failed", repr(e), flush=True)


def graph():
    return _graph


class Graph:
    def __init__(self, path):
        z = np.load(path)
        self.N = int(z["n_nodes"])
        self.indptr = z["indptr"]
        self.d_dst = z["d_dst"]
        self.d_eid = z["d_eid"]
        self.d_dir = z["d_dir"]
        self.e_a, self.e_b, self.e_cls = z["e_a"], z["e_b"], z["e_cls"]
        self.e_len, self.e_upf, self.e_upr = z["e_len"], z["e_upf"], z["e_upr"]
        self.s_lon = z["s_lon"].astype(np.float64) / 1e7
        self.s_lat = z["s_lat"].astype(np.float64) / 1e7
        self.s_ele = z["s_ele"]
        self.s_cumlen, self.s_cumup, self.s_cumdn = z["s_cumlen"], z["s_cumup"], z["s_cumdn"]
        self.s_edge = z["s_edge"]
        self.cls_factor = z["cls_factor"]
        self.cls_unpaved = z["cls_unpaved"]
        self.cls_names = [str(s) for s in z["cls_names"]]
        # node id of each edge end, recovered from the directed list
        self.e_u = np.empty(len(self.e_a), np.int64)
        self.e_v = np.empty(len(self.e_a), np.int64)
        src = np.repeat(np.arange(self.N), np.diff(self.indptr))
        f = self.d_dir > 0
        self.e_u[self.d_eid[f]] = src[f]; self.e_v[self.d_eid[f]] = self.d_dst[f]
        r = ~f
        self.e_u[self.d_eid[r]] = self.d_dst[r]; self.e_v[self.d_eid[r]] = src[r]
        # snap only to the main network: small islands (a lone footway, a gated
        # compound) are reachable from nowhere and would only yield "no route"
        from scipy.sparse.csgraph import connected_components
        und = csr_matrix((np.ones(len(self.e_u)), (self.e_u, self.e_v)), shape=(self.N, self.N))
        ncomp, lab = connected_components(und, directed=False)
        sizes = np.bincount(lab)
        good_edge = sizes[lab[self.e_u]] >= 2000
        ok = np.flatnonzero((self.s_edge >= 0) & good_edge[np.maximum(self.s_edge, 0)])
        self.kd_idx = ok
        self.kd = cKDTree(np.c_[self.s_lon[ok] * LON_M, self.s_lat[ok] * R_LAT])
        e_f = self.cls_factor[self.e_cls]
        self.base_len = (self.e_len * e_f).astype(np.float64)[self.d_eid] + 0.01
        self.d_climb = np.where(self.d_dir > 0, self.e_upf[self.d_eid], self.e_upr[self.d_eid]).astype(np.float64)
        self.d_unp = self.cls_unpaved[self.e_cls][self.d_eid]

    # ---- snapping
    def snap(self, lng, lat):
        d, i = self.kd.query([lng * LON_M, lat * R_LAT])
        s = int(self.kd_idx[i])
        return s, int(self.s_edge[s]), float(d)

    def edge_factor(self, e, avoid_unpaved):
        f = float(self.cls_factor[self.e_cls[e]])
        if avoid_unpaved and self.cls_unpaved[self.e_cls[e]]:
            f *= 4
        return f

    def part_cost(self, e, i, j, lam, avoid):
        """Cost of riding along edge e from point index i to point index j."""
        f = self.edge_factor(e, avoid)
        L = abs(float(self.s_cumlen[j] - self.s_cumlen[i]))
        c = (self.s_cumup[j] - self.s_cumup[i]) if j >= i else (self.s_cumdn[i] - self.s_cumdn[j])
        return L * f + lam * float(c) + 0.01

    def route(self, a, b, lam, avoid_unpaved, limit=np.inf):
        sa, ea, da = a
        sb, eb, db = b
        N = self.N
        data = self.base_len.copy()
        if avoid_unpaved:
            data[self.d_unp] *= 4
        if lam:
            data += lam * self.d_climb
        A0, A1 = int(self.e_a[ea]), int(self.e_b[ea])
        ua, va = int(self.e_u[ea]), int(self.e_v[ea])
        cu = self.part_cost(ea, sa, A0, lam, avoid_unpaved)
        cv = self.part_cost(ea, sa, A1, lam, avoid_unpaved)
        G = csr_matrix((np.r_[data, cu, cv], np.r_[self.d_dst, ua, va], np.r_[self.indptr, self.indptr[-1] + 2]),
                       shape=(N + 1, N + 1))
        dist, pred = dijkstra(G, directed=True, indices=N, return_predecessors=True, limit=limit)
        B0, B1 = int(self.e_a[eb]), int(self.e_b[eb])
        ub, vb = int(self.e_u[eb]), int(self.e_v[eb])
        cands = [(dist[ub] + self.part_cost(eb, B0, sb, lam, avoid_unpaved), ub, B0),
                 (dist[vb] + self.part_cost(eb, B1, sb, lam, avoid_unpaved), vb, B1)]
        if ea == eb:
            cands.append((self.part_cost(ea, sa, sb, lam, avoid_unpaved), -1, None))
        cost, end_node, end_pt = min(cands, key=lambda c: c[0])
        if not np.isfinite(cost):
            return None
        if end_node == -1:
            return self._points(sa, sb), cost, (cost, 0.0)
        # walk back from end_node to the virtual start
        nodes = []
        n = end_node
        while n != N and n >= 0:
            nodes.append(n)
            n = int(pred[n])
        nodes.reverse()
        seq = []
        dlen = dclimb = 0.0
        first = nodes[0]
        seq.append(self._points(sa, A0 if first == ua else A1))
        for p, q in zip(nodes[:-1], nodes[1:]):
            lo, hi = self.indptr[p], self.indptr[p + 1]
            k = lo + int(np.flatnonzero(self.d_dst[lo:hi] == q)[0])
            e = int(self.d_eid[k])
            dlen += self.base_len[k] * (4 if avoid_unpaved and self.d_unp[k] else 1)
            dclimb += self.d_climb[k]
            ia, ib = int(self.e_a[e]), int(self.e_b[e])
            seq.append(self._points(ia, ib) if self.d_dir[k] > 0 else self._points(ib, ia))
        seq.append(self._points(end_pt, sb))
        # (length cost, climb) of the inner edges, to bound the search for other climb weights
        return np.concatenate([s if i == 0 else s[1:] for i, s in enumerate(seq)]), cost, (dlen, dclimb)

    def _points(self, i, j):
        return np.arange(i, j + 1) if j >= i else np.arange(i, j - 1, -1)

    def describe(self, pts):
        lon, lat, ele = self.s_lon[pts], self.s_lat[pts], self.s_ele[pts].astype(np.float64)
        seg = np.hypot(np.diff(lon) * LON_M, np.diff(lat) * R_LAT)
        dh = np.diff(ele)
        keep = np.r_[True, seg > 0.05]
        lon, lat, ele = lon[keep], lat[keep], ele[keep]
        seg = np.hypot(np.diff(lon) * LON_M, np.diff(lat) * R_LAT)
        dh = np.diff(ele)
        dist = float(seg.sum())
        asc = float(dh[dh > 0].sum()); desc = float(-dh[dh < 0].sum())
        # steepest sustained grade over ~100 m windows
        cum = np.r_[0, np.cumsum(seg)]
        j = np.searchsorted(cum, cum + 100)
        valid = j < len(cum)
        g = (ele[j[valid]] - ele[:valid.sum()]) / np.maximum(cum[j[valid]] - cum[:valid.sum()], 1) if valid.any() else np.array([0.0])
        max_up = float(max(0, g.max())) if len(g) else 0.0
        # rough riding time: 16 km/h on the flat plus a minute for each 10 m climbed
        minutes = dist / 1000 / 16 * 60 + asc / 10
        return {
            "coords": [[round(float(x), 6), round(float(y), 6), round(float(z), 1)] for x, y, z in zip(lon, lat, ele)],
            "distance_m": round(dist), "ascent_m": round(asc), "descent_m": round(desc),
            "max_grade": round(max_up * 100, 1), "minutes": round(minutes),
        }


def plan(a_lnglat, b_lnglat, avoid_unpaved=False, climb_weight=None):
    g = graph()
    if g is None:
        raise RuntimeError("routing not ready")
    a = g.snap(*a_lnglat)
    b = g.snap(*b_lnglat)
    if a[2] > 2000 or b[2] > 2000:
        raise ValueError("נקודה רחוקה מדי מדרך או שביל")
    presets = PRESETS if climb_weight is None else [("custom", "מותאם", float(climb_weight))]
    out, seen = [], {}
    straight = math.hypot((a_lnglat[0] - b_lnglat[0]) * LON_M, (a_lnglat[1] - b_lnglat[1]) * R_LAT)
    bound = None   # (length cost, climb) of a known route: its cost under any weight bounds the optimum
    for key, label, lam in presets:
        t0 = time.time()
        if bound is not None:
            limit = (bound[0] + lam * bound[1]) * 1.05 + 3000 + 2 * (a[2] + b[2])
        else:
            limit = straight * 2.5 * (4 if avoid_unpaved else 1) + 5000 + lam * 400
        r = g.route(a, b, lam, avoid_unpaved, limit)
        if r is None:
            r = g.route(a, b, lam, avoid_unpaved)
        if r is None:
            continue
        pts, cost, bound = r
        sig = (len(pts), int(pts[len(pts) // 2]))
        if sig in seen:
            seen[sig]["also"].append(key)
            continue
        d = g.describe(pts)
        d.update(key=key, label=label, climb_weight=lam, also=[], ms=round((time.time() - t0) * 1000))
        seen[sig] = d
        out.append(d)
    return out
