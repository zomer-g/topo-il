"""Which authority, settlement and planning committee a point is in, for requests for a model anywhere in the country.

python -I -X utf8 pipeline/building_models_map/country.py --cache <dir> [--skill <the skill's references folder>]

Writes server/authorities-geo.json (read by server/country.py only) and static/data/country-cells.json (what the browser
gets: cells of 0.01 degree the country touches, a few KB, enough to know when to show the button; the server decides).
With --skill also archives.json there: server/archives.json with the authorities and settlements of each committee, by name.

Sources, all OVER's mirrors of GovMap: 125 municipal boundaries (inside the Green Line and the Golan; it also names the
areas in no authority), 200541 areas of the settlements in Judea and Samaria with 232131 for the authority of each, and
202 planning areas, which are only sampled: every authority lies in one committee but for strips at its edges, so the
committee is kept by the authority's name and not as another set of outlines. Settlements: static/data/settlements.json.
Layers 125 and 202 hold two scans on top of each other; the same shape is taken once. Outlines are thinned to about 15 m,
so at a border the answer may be the neighbour. Rerun when boundaries change; server/archives.json is written by hand.
"""
import argparse, json, os, re, sys, urllib.request
from collections import Counter
import numpy as np

BASE = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, BASE)
from server.country import fold      # noqa: E402  the same spelling rule as the reader

LAYERS = {"muni": "govmap_125_eddf0e6e_53d1b1e3", "plan": "govmap_202_4df04ad3_e9dbbf16", "js": "govmap_200541_b19acb42_c2bd90e1", "jspt": "govmap_232131_71f725dc_70000041"}
KX, KY, TOL, CELL = 94000.0, 110900.0, 15.0, 1000      # metres a degree; cells in 1e-5 degree


def load(name, cache):
    p = os.path.join(cache, name + ".json")
    if not os.path.exists(p):
        os.makedirs(cache, exist_ok=True)
        req = urllib.request.Request(f"https://www.over.org.il/api/tables/{LAYERS[name]}/features?limit=2500", headers={"User-Agent": "omap.org.il (+https://omap.org.il/about)"})
        with urllib.request.urlopen(req, timeout=300) as r, open(p, "wb") as f:
            f.write(r.read())
    with open(p, encoding="utf-8") as f:
        return json.load(f)["features"]


def thin(ring):
    r = np.array(ring, float)[:, :2]
    p, n = r * (KX, KY), len(r)
    far = int(((p - p[0]) ** 2).sum(1).argmax())
    keep, todo = {0, far, n - 1}, [(0, far), (far, n - 1)]
    while todo:
        a, b = todo.pop()
        if b - a < 2:
            continue
        d, q = p[b] - p[a], p[a + 1:b] - p[a]
        m = d @ d
        e = q - (np.clip(q @ d / m, 0, 1) if m else np.zeros(len(q)))[:, None] * d
        e = (e * e).sum(1)
        i = int(e.argmax())
        if e[i] > TOL * TOL:
            keep.add(a + 1 + i)
            todo += [(a, a + 1 + i), (a + 1 + i, b)]
    return np.round(r[sorted(keep)] * 1e5).astype(int)


def shapes(features, name):
    """[(props, polygons)], one for each different shape."""
    seen, out = set(), []
    for f in features:
        g = f["geometry"]
        polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
        key = (name(f["properties"]), len(polys), round(sum(c[0] for p in polys for c in p[0]), 2))
        if key not in seen:
            seen.add(key)
            polys = [[t for t in map(thin, p) if len(t) >= 4] for p in polys]
            out.append((f["properties"], [p for p in polys if p]))
    return out


def in_ring(q, r):
    a, b = r[:-1], r[1:]
    x, y = q[:, :1], q[:, 1:2]
    with np.errstate(all="ignore"):
        return (np.sum(((a[:, 1] > y) != (b[:, 1] > y)) & (x < (b[:, 0] - a[:, 0]) * (y - a[:, 1]) / (b[:, 1] - a[:, 1]) + a[:, 0]), 1) % 2).astype(bool)


def inside(q, polys):
    out = np.zeros(len(q), bool)
    for p in polys:
        m = np.where(np.all((q >= p[0].min(0)) & (q <= p[0].max(0)), 1))[0]
        if len(m):
            k = in_ring(q[m], p[0])
            for h in p[1:]:
                k &= ~in_ring(q[m], h)
            out[m[k]] = True
    return out


def flat(polys):
    """Each ring as steps from the point before, the first from 0,0."""
    return [[np.diff(r, axis=0, prepend=[[0, 0]]).ravel().tolist() for r in p] for p in polys]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", required=True)
    ap.add_argument("--skill")
    a = ap.parse_args()
    with open(os.path.join(BASE, "server", "archives.json"), encoding="utf-8") as f:
        table = json.load(f)
    known = {fold(n): c["name"] for c in table["committees"] for n in [c["name"], *c.get("aka", [])]}

    muni = shapes(load("muni", a.cache), lambda p: p["muni_heb"])
    plan = shapes(load("plan", a.cache), lambda p: p["mt_heb"])
    rng = np.random.default_rng(1)
    auth, areas, missing = {}, [], set()          # auth: name -> [name, kind, committee]
    votes = {}
    for pr, polys in muni:
        name = re.sub(r"\s*\(.*$", "", pr["muni_heb"]).strip()
        none = pr["sug_muni"] == "ללא שיפוט"
        big = max(polys, key=lambda p: np.ptp(p[0], axis=0).prod())
        lo, hi = big[0].min(0), big[0].max(0)
        q = lo + rng.random((300, 2)) * (hi - lo)
        q = q[inside(q, [big])]
        v = votes.setdefault(name, Counter())
        for pp, s in plan:                        # a committee may come twice, with another shape
            v[pp["mt_heb"]] += int(inside(q, s).sum())
        auth.setdefault(name, [re.sub(r"^ללא שיפוט\s*-?\s*", "", name) if none else name, "" if none else pr["sug_muni"], None])
        areas.append((name, None, polys))
    for name, v in votes.items():
        best, n = v.most_common(1)[0]
        if n and not best.startswith("גלילי"):
            auth[name][2] = known.get(fold(best))
            if not auth[name][2]:
                missing.add(best)

    pts = [(np.array(f["geometry"]["coordinates"], float).reshape(-1, 2)[0] * 1e5, f["properties"]) for f in load("jspt", a.cache)]
    for pr, polys in shapes(load("js", a.cache), lambda p: p["name_name"]):
        town = pr["name_name"].strip()
        hit = next((p for _, p in pts if fold(p["settl_name_heb"]) == fold(town)), None) or next((p for at, p in pts if inside(at[None], polys)[0]), None)
        if not hit:                               # the nearest one: an outpost or a neighbourhood with a name of its own
            c = polys[0][0].mean(0)
            hit = min(pts, key=lambda t: float((((t[0] - c) * (KX, KY)) ** 2).sum()))[1]
        name = hit["rashut_name"].strip()
        if name not in auth:
            kind = hit["muni_status_name"]
            auth[name] = [name, "מועצה אזורית" if kind.startswith("מועצה אזורית") else kind, known.get(fold(name))]
            if not auth[name][2]:
                missing.add(name)
        areas.append((name, town, polys))

    order = {n: i for i, n in enumerate(auth)}
    with open(os.path.join(BASE, "static", "data", "settlements.json"), encoding="utf-8") as f:
        S = json.load(f)["n"]
    at = np.array([[s[2], s[3]] for s in S], float)
    own = np.full(len(S), -1)
    for name, _, polys in areas:
        own[inside(at, polys) & (own < 0)] = order[name]
    code = {fold(p["settl_name_heb"]): p["rashut_name"].strip() for _, p in pts}
    for i in np.where(own < 0)[0]:                # its point lies beside its area
        own[i] = order.get(code.get(fold(S[i][0])), -1)
    towns = [[s[0], s[2], s[3], int(o)] for s, o in zip(S, own) if o >= 0]
    with open(os.path.join(BASE, "server", "authorities-geo.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump({"src": "GovMap 125, 200541, 232131, 202, דרך גרסאות לעם; יישובים: הלמ\"ס", "auth": list(auth.values()),
                   "areas": [[order[n], t, flat(p)] for n, t, p in areas], "towns": towns}, f, ensure_ascii=False, separators=(",", ":"))

    cells = set()
    for _, _, polys in areas:
        for p in polys:
            for r in p:
                for u, v in zip(r, r[1:]):
                    n = int(np.abs(v - u).max() // 200) + 2
                    cells |= {tuple(c) for c in (np.linspace(u, v, n) // CELL).astype(int).tolist()}
        lo, hi = np.min([p[0].min(0) for p in polys], 0) // CELL, np.max([p[0].max(0) for p in polys], 0) // CELL
        g = np.stack(np.meshgrid(np.arange(lo[0], hi[0] + 1), np.arange(lo[1], hi[1] + 1)), -1).reshape(-1, 2)
        cells |= {tuple(c) for c in g[inside(g * float(CELL) + CELL / 2, polys)].tolist()}
    rows = {}
    for x, y in sorted(cells):
        r = rows.setdefault(y, [])
        if r and r[-1][0] + r[-1][1] == x:
            r[-1][1] += 1
        else:
            r.append([x, 1])
    with open(os.path.join(BASE, "static", "data", "country-cells.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump({"src": "GovMap, דרך גרסאות לעם", "y0": min(rows), "rows": [sum(rows.get(y, []), []) for y in range(min(rows), max(rows) + 1)]}, f, ensure_ascii=False, separators=(",", ":"))

    if a.skill:
        A = list(auth.values())
        out = dict(table, authorities={v[0]: v[2] for v in A if v[1]}, towns={t[0]: A[t[3]][0] for t in towns if A[t[3]][1]})
        with open(os.path.join(a.skill, "archives.json"), "w", encoding="utf-8", newline="\n") as f:
            json.dump(out, f, ensure_ascii=False, indent=1)
    sys_of = {c["name"]: (c["system"], c.get("how", "")) for c in table["committees"]}
    used = {v[2] for v in auth.values()}
    print("authorities", sum(bool(v[1]) for v in auth.values()), Counter(sys_of.get(v[2], ("none", "")) for v in auth.values() if v[1]))
    print("committees", len(sys_of), Counter(sys_of.values()), "with no authority:", [c for c in sys_of if c not in used])
    pop = Counter()
    for s, o in zip(S, own):
        pop[sys_of.get(list(auth.values())[o][2], ("none",))[0] if o >= 0 else "outside"] += s[4] or 0
    print("population", pop)
    print("not in the table:", missing, "| settlements outside:", [s[0] for s, o in zip(S, own) if o < 0][:40], "| cells", len(cells), "| no committee:", [v[0] for v in auth.values() if v[1] and not v[2]])


if __name__ == "__main__":
    main()
