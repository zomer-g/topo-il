"""Try only (docs/tunnels-research.md): tunnels of OSM as lines with an ESTIMATED height.

Input: an Overpass answer (query in tunnels-research.md): tunnel ways with geometry, then the open ways that touch their ends.
Height: at a portal (an end that an open way touches) the ground of our DEM; between portals a straight line along the
length (harmonic where tunnels branch); an end with no open way (an underground station) has no height of its own and takes
its neighbour's. Never deeper or shallower than that: no figure here is measured.

python -X utf8 docs/tunnels/proto/build_tunnels.py <net.json> <dem.pmtiles dir> <out.json>
"""
import io, json, math, os, sys
from collections import defaultdict
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", ".."))
os.environ["TILES_DIR"] = sys.argv[2]
from server.tiles import PMTilesSource
SRC, Z, cache = PMTilesSource("israel-dem-v3.pmtiles"), 13, {}


def ground(lon, lat):
    n = 2 ** Z
    x = (lon + 180) / 360 * n
    r = math.radians(lat)
    y = (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * n
    k = (int(x), int(y))
    if k not in cache:
        b = SRC.get(Z, *k)
        a = None if not b else np.asarray(Image.open(io.BytesIO(b)).convert("RGB"), np.float32)
        cache[k] = None if a is None else np.where(a[..., 2] == 1, np.nan, a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768)
    h = cache[k]
    if h is None:
        return math.nan
    s = h.shape[0]
    px, py = min(max((x - k[0]) * s - .5, 0), s - 1.001), min(max((y - k[1]) * s - .5, 0), s - 1.001)
    i, j = int(px), int(py)
    u, v = px - i, py - j
    return float(h[j, i] * (1 - u) * (1 - v) + h[j, i + 1] * u * (1 - v) + h[j + 1, i] * (1 - u) * v + h[j + 1, i + 1] * u * v)


def dist(a, b):
    return math.hypot((b[0] - a[0]) * 111320 * math.cos(math.radians(a[1])), (b[1] - a[1]) * 110574)


els = json.load(open(sys.argv[1], encoding="utf8"))["elements"]
tun = [e for e in els if e["type"] == "way" and "geometry" in e]
ids = {w["id"] for w in tun}
open_nodes = {n for e in els if e["type"] == "way" and e["id"] not in ids for n in e["nodes"]}
use = defaultdict(int)
for w in tun:
    for n in w["nodes"]:
        use[n] += 1
pos = {n: (g["lon"], g["lat"]) for w in tun for n, g in zip(w["nodes"], w["geometry"])}
adj = defaultdict(list)
for w in tun:
    for a, b in zip(w["nodes"], w["nodes"][1:]):
        d = max(.5, dist(pos[a], pos[b]))
        adj[a].append((b, d)); adj[b].append((a, d))
ends = {n for w in tun for n in (w["nodes"][0], w["nodes"][-1])}
portal = {n for n in ends if n in open_nodes}
dead = {n for n in ends if len(adj[n]) == 1 and n not in portal}
# groups of connected tunnels
seen, groups = set(), []
for s in adj:
    if s in seen:
        continue
    q, g = [s], []
    seen.add(s)
    while q:
        n = q.pop(); g.append(n)
        for m, _ in adj[n]:
            if m not in seen:
                seen.add(m); q.append(m)
    groups.append(g)
H, exact = {}, {}
for g in groups:
    fix = {n: ground(*pos[n]) for n in g if n in portal}
    fix = {n: h for n, h in fix.items() if not math.isnan(h)}
    if not fix:
        continue
    free = [n for n in g if n not in fix]
    ix = {n: i for i, n in enumerate(free)}
    if free:
        A, b = np.zeros((len(free), len(free))), np.zeros(len(free))
        for n in free:
            i = ix[n]
            for m, d in adj[n]:
                A[i, i] += 1 / d
                if m in ix: A[i, ix[m]] -= 1 / d
                else: b[i] += fix[m] / d
        fix.update(zip(free, np.linalg.solve(A, b)))
    H.update(fix)

out, stat = [], []
for w in tun:
    if w["nodes"][0] not in H:
        continue
    t, P, G, L = w["tags"], [], [], 0
    for i, n in enumerate(w["nodes"]):
        if i:
            a, b = pos[w["nodes"][i - 1]], pos[n]
            d = dist(a, b); m = max(1, math.ceil(d / 40)); L += d
            for k in range(1, m):
                f = k / m
                P.append((a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, H[w["nodes"][i - 1]] * (1 - f) + H[n] * f))
        P.append((*pos[n], H[n]))
    G = [ground(p[0], p[1]) for p in P]
    cov = [g - p[2] for p, g in zip(P, G) if not math.isnan(g)]
    kind = "rail" if t.get("railway") == "rail" else "light" if t.get("railway") else "road"
    name = t.get("tunnel:name:he") or t.get("tunnel:name") or t.get("name:he") or t.get("name") or ""
    e = [w["nodes"][0] in portal, w["nodes"][-1] in portal]
    gr = abs(P[-1][2] - P[0][2]) / max(L, 1) * 100
    out.append({"id": w["id"], "k": kind, "c": t.get("highway") or t["railway"], "n": name, "r": t.get("ref", ""), "o": e, "L": round(L),
                "p": [[round(p[0], 6), round(p[1], 6), round(p[2], 1), None if math.isnan(q) else round(q, 1)] for p, q in zip(P, G)]})
    stat.append((kind, L, min(cov), max(cov), sum(c < 0 for c in cov) / len(cov), gr, name, w["id"], e))
json.dump({"note": "OSM (ODbL); heights are estimates: straight between the DEM's ground at the portals", "t": out}, open(sys.argv[3], "w", encoding="utf8"), ensure_ascii=False, separators=(",", ":"))
print("tunnel ways", len(tun), "written", len(out), "groups", len(groups), "dead ends", len(dead))
for k in ("road", "rail", "light"):
    for lo, hi in ((0, 100), (100, 300), (300, 1e9)):
        s = [x for x in stat if x[0] == k and lo <= x[1] < hi]
        if s:
            print(f"{k} {lo}-{hi:.0f} m: {len(s)} ways, {sum(x[1] for x in s)/1000:.1f} km; line above our ground by over 2 m somewhere: {sum(x[2] < -2 for x in s)}; "
                  f"median deepest {np.median([x[3] for x in s]):.0f} m; grade over 7%: {sum(x[5] > 7 for x in s)}")
for x in sorted(stat, key=lambda x: -x[1])[:46]:
    print(f"{x[0]:5} {x[1]:6.0f} m  cover {x[2]:6.1f}..{x[3]:6.1f}  above {x[4]*100:3.0f}%  grade {x[5]:4.1f}%  portals {x[8]}  {x[6]} {x[7]}")
