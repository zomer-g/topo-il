"""Road and rail tunnels, with an ESTIMATED height, for static/js/tunnels.js (docs/tunnels-research.md).

Source: OVER's table osm_tunnels (OpenStreetMap, ODbL, reloaded there every week): one row per tunnel way with its line,
highway / railway, names, ref, and open_start / open_end = "yes" where an open road or track goes on from that end.

No source publishes how high a tunnel lies. So a height here is ours: the ground of our DEM at the two portals and a straight
line between them (an even spread along the way where tunnels branch). `ok` says the estimate may be shown at all; it is
false where it plainly fails: an end that is no portal (an underground station), a line that comes out above the ground, a
grade no road or railway has.

Railways are told better (server/raillines.py): the whole line as one, kilometres of it, through its bridges and tunnels, and
through the heights of an approved plan where there is one (`l` on a tunnel, `pl` the plan's number, `plans` in the answer).
So the tunnel under the entrance to Jerusalem goes on down to the platforms of the Yitzhak Navon station.

Read once a day in the background; the last answer is kept in storage (state/tunnels-4.json), so neither a restart nor OVER
being down empties the map. TUNNELS_FILE points at a local file in the shape of OVER's answer.
"""
import gzip
import io, json, math, os, threading, time, urllib.parse, urllib.request
from collections import defaultdict

import numpy as np

from server import keep

TABLE = "osm_tunnels"
API = os.environ.get("OVER_API", "https://www.over.org.il/api").rstrip("/")
KEPT = "tunnels-4"      # a new name when the list changes its shape, so that a restart reads it afresh
EVERY, AGAIN = 24 * 3600, 1800
Z, STEP, MIN_L = 13, 40, 60          # the DEM's zoom, metres between points, shorter tunnels get no height
ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "busway"}
MAIN = {"motorway", "trunk", "primary", "secondary", "tertiary"}
RAILS = {"rail": "rail", "light_rail": "light", "tram": "light", "funicular": "light"}
MAX_GRADE = {"road": 8.0, "rail": 4.0, "light": 8.0}   # percent, over a whole tunnel


def _dist(a, b):
    return math.hypot((b[0] - a[0]) * 111320 * math.cos(math.radians(a[1])), (b[1] - a[1]) * 110574)


class Ground:
    """Our DEM's height at a point; NaN where there is none."""

    def __init__(self, src):
        self.src, self.tiles = src, {}

    def __call__(self, lon, lat):
        n, r = 2 ** Z, math.radians(lat)
        x, y = (lon + 180) / 360 * n, (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * n
        k = (int(x), int(y))
        if k not in self.tiles:
            from PIL import Image
            b = self.src.get(Z, *k)
            if len(self.tiles) > 24:
                self.tiles.clear()
            self.tiles[k] = np.asarray(Image.open(io.BytesIO(b)).convert("RGB")) if b else None
        h = self.tiles[k]
        if h is None:
            return math.nan
        s = h.shape[0]
        px, py = min(max((x - k[0]) * s - .5, 0), s - 1.001), min(max((y - k[1]) * s - .5, 0), s - 1.001)
        i, j = int(px), int(py)
        u, v = px - i, py - j
        at = lambda j, i: (lambda r, g, b: math.nan if b == 1 else r * 256 + g + b / 256 - 32768)(*h[j, i].tolist())
        return at(j, i) * (1 - u) * (1 - v) + at(j, i + 1) * u * (1 - v) + at(j + 1, i) * (1 - u) * v + at(j + 1, i + 1) * u * v


def _ways(features):
    out = []
    for f in features:
        p, g = f.get("properties") or {}, f.get("geometry") or {}
        base = (p.get("highway") or "").removesuffix("_link")
        kind = "road" if base in ROADS else RAILS.get(p.get("railway") or "")
        pts = [(round(c[0], 7), round(c[1], 7)) for c in g.get("coordinates") or []] if g.get("type") == "LineString" else []
        if not kind or len(pts) < 2:
            continue
        name = next((p[k] for k in ("tunnel_name_he", "tunnel_name", "name_he", "name") if p.get(k)), "")
        out.append({"id": int(p["osm_id"]), "k": kind, "n": str(name)[:80], "r": str(p.get("ref") or "")[:20], "pts": pts, "m": base in MAIN,
                    "open": (p.get("open_start") == "yes", p.get("open_end") == "yes")})
    return out


def _heights(ways, ground):
    """point -> estimated height, and the ends that are neither a portal nor joined to another tunnel."""
    adj, portal = defaultdict(list), set()
    for w in ways:
        for a, b in zip(w["pts"], w["pts"][1:]):
            d = max(.5, _dist(a, b))
            adj[a].append((b, d)); adj[b].append((a, d))
        portal.update(e for e, is_open in zip((w["pts"][0], w["pts"][-1]), w["open"]) if is_open)
    ends = {e for w in ways for e in (w["pts"][0], w["pts"][-1])}
    dead = {e for e in ends if len(adj[e]) == 1 and e not in portal}
    H, blind, seen = {}, set(), set()
    for s in list(adj):
        if s in seen:
            continue
        stack, group = [s], []
        seen.add(s)
        while stack:
            n = stack.pop(); group.append(n)
            for m, _ in adj[n]:
                if m not in seen:
                    seen.add(m); stack.append(m)
        fix = {n: ground(*n) for n in group if n in portal}
        fix = {n: h for n, h in fix.items() if h == h}
        if any(n in dead for n in group):
            blind.update(group)
        if not fix:
            continue
        free = [n for n in group if n not in fix]
        if free:
            ix = {n: i for i, n in enumerate(free)}
            A, b = np.zeros((len(free), len(free))), np.zeros(len(free))
            for n, i in ix.items():
                for m, d in adj[n]:
                    A[i, i] += 1 / d
                    if m in ix: A[i, ix[m]] -= 1 / d
                    else: b[i] += fix[m] / d
            try:
                fix.update(zip(free, np.linalg.solve(A, b).tolist()))
            except np.linalg.LinAlgError:
                continue
        H.update(fix)
    return H, blind, portal


def _told(ways, plans):
    """The points of every group of joined tunnels in which a plan tells a height: {point: the plan}."""
    by, out = defaultdict(list), {}
    for w in ways:
        for p in (w["pts"][0], w["pts"][-1]):
            by[p].append(w)
    for w in ways:
        q = w["pts"]
        hit = next((v[1] for a, p, b in zip([q[0], *q], q, [*q[1:], q[-1]]) if (v := plans.at(a, p, b))), None) if w["k"] == "rail" and q[0] not in out else None
        stack = [w] if hit else []
        while stack:
            x = stack.pop()
            if x["pts"][0] in out and x["pts"][-1] in out:
                continue
            out.update(dict.fromkeys(x["pts"], hit))
            stack += [y for e in (x["pts"][0], x["pts"][-1]) for y in by[e] if y["k"] == "rail"]
    return out


def _on_line(q, g, line, mouths):
    """The heights along q by the railway's line, or None where it does not tell them all. At a mouth where our ground lies higher
    the tunnel begins at the ground and eases into the line, or its mouth would be buried; a mouth over our ground stays there."""
    at = [line.at(a[:2], p[:2], b[:2]) for a, p, b in zip([q[0], *q], q, [*q[1:], q[-1]])]
    if not all(at):
        return None
    h, far = [v[0] for v in at], [0.0]
    for a, b in zip(q, q[1:]):
        far.append(far[-1] + _dist(a, b))
    L = far[-1]
    for mouth, e, way in ((mouths[0], 0, far), (mouths[1], -1, [L - d for d in far])):
        up = g[e] - h[e]
        if mouth and up > 0:
            over = min(max(100, up / .012), L)
            h = [v + up * max(0, 1 - d / over) for v, d in zip(h, way)]
    return h


def build(features, ground, line=None, plans=None):
    """The list the page draws: [{id, k, n, r, m: a main road, o: [portal at its start, at its end], L, ok, p: [[lng, lat, height, ground]]}].
    One without an estimate has p: [[lng, lat]] and h: the ground at each portal, for its mouths.
    line, plans: the railways' heights (raillines.fit) and those of plans; a tunnel told by them has l: 1, and pl: the plan."""
    ways = list({w["id"]: w for w in _ways(features)}.values())      # pages carry no order: a row may come twice
    H, blind, portal = _heights(ways, ground)
    told = _told(ways, plans) if plans and plans.segs else {}
    out = []
    for w in ways:
        q, L, pts = [], 0.0, w["pts"]
        have = all(p in H for p in pts)
        for i, b in enumerate(pts):
            if i:
                a = pts[i - 1]
                d = _dist(a, b); m = max(1, math.ceil(d / STEP)); L += d
                for k in range(1, m):
                    f = k / m
                    q.append((a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, H[a] * (1 - f) + H[b] * f if have else math.nan))
            q.append((*b, H[b] if have else math.nan))
        g = [ground(x, y) for x, y, _ in q] if L >= MIN_L else []
        ok = L >= MIN_L and have and pts[0] not in blind and all(v == v for v in g)
        mouths = pts[0] in portal, pts[-1] in portal
        known = line and w["k"] == "rail" and g and all(v == v for v in g) and (pts[0] not in blind or pts[0] in told) and _on_line(q, g, line, mouths)
        if known:
            q = [(x, y, h) for (x, y, _), h in zip(q, known)]
        # a railway that does not run from portal to portal leads to a station under the ground, whose depth is unknown
        ok = bool(known) or ok and (w["k"] == "road" or all(mouths))
        if ok:
            over = sum(h > v + 2 for (_, _, h), v in zip(q, g)) / len(q)
            ok = over <= .03 and abs(q[-1][2] - q[0][2]) / L * 100 <= MAX_GRADE[w["k"]]
        if not g:
            q, g = [(*p, math.nan) for p in pts], pts
        num = lambda v: round(v, 1) if v == v else None
        out.append({"id": w["id"], "k": w["k"], "n": w["n"], "r": w["r"], "m": w["m"], "o": list(mouths), "L": round(L), "ok": ok,
                    "p": [[round(x, 6), round(y, 6), *((num(h if known else min(h, v)), num(v)) if ok else ())] for (x, y, h), v in zip(q, g)]})
        if ok and known:
            out[-1].update({"l": 1, **({"pl": told[pts[0]]} if pts[0] in told else {})})
        if not ok:
            out[-1]["h"] = [num(ground(*p)) if p in portal else None for p in (pts[0], pts[-1])]
    return out


class Daily:
    """One OSM table of OVER, read once a day, built into the list the page draws and kept in storage."""

    def __init__(self, what, table, kept, build, env, before=""):
        self.before = before                # the list of the version before: shown at once, until the first new one is made
        self.what, self.table, self.kept, self.build, self.env = what, table, kept, build, env
        self.packed, self.t, self.error = None, 0, None

    def fetch(self):
        path = os.environ.get(self.env)
        if path:
            with open(path, encoding="utf8") as f:
                return json.load(f)["features"]
        out, page = [], 2000
        head = {"User-Agent": "omap.org.il " + self.what}
        if os.environ.get("OVER_API_KEY"):
            head["X-API-Key"] = os.environ["OVER_API_KEY"]
        while len(out) < 20000:
            u = f"{API}/tables/{self.table}/features?" + urllib.parse.urlencode({"limit": page, "offset": len(out)})
            with urllib.request.urlopen(urllib.request.Request(u, headers=head), timeout=120) as r:
                d = json.load(r)
            out += d.get("features") or []
            if not d.get("features") or not d.get("exceededTransferLimit"):
                return out
        return out

    every = EVERY

    def make(self, src):
        return {"t": self.build(self.fetch(), Ground(src))}

    def old(self):
        d = keep.load(self.kept)
        if d or not self.before:
            return d
        d = keep.load(self.before)
        return {**d, "at": 0} if d and d.get("t") else None

    def refresh(self, src):
        d = self.make(src)
        if not d["t"]:
            raise ValueError("nothing in the answer")
        d.setdefault("at", int(time.time()))
        self.put(d)
        keep.save(self.kept, d)

    def put(self, d):
        self.packed = gzip.compress(json.dumps({"ready": True, **d}, ensure_ascii=False, separators=(",", ":")).encode(), mtime=0)
        self.t, self.error = d["at"], None

    def start(self, src):
        def work():
            old = self.old()
            if old and old.get("t"):
                self.put(old)
            while True:
                left = self.every - (time.time() - self.t)
                if left > 0:
                    time.sleep(left)
                try:
                    self.refresh(src)
                except Exception as e:
                    self.error = type(e).__name__
                    print(f"{self.what}: could not refresh", repr(e)[:200], flush=True)
                    time.sleep(AGAIN)
        threading.Thread(target=work, daemon=True).start()

    def body(self):
        """The answer as gzipped JSON, or None before there is one."""
        return self.packed


def tied(tunnels, raised, most=15):
    """The tunnels with their portals at the height of the raised road or track that comes to them ([[lng, lat, height, ground], ...]
    lines of server/bridges.py). Our ground is some metres off on a steep slope, and a track went in over its tunnel's mouth
    (Guy, 2027-01-01). Only upwards: one that comes lower lies in a cutting, and there the line on the ground is what is drawn."""
    at = {}
    for p in raised:
        for q in (p[0], p[-1]):
            if len(q) > 3:
                at[round(q[0], 5), round(q[1], 5)] = q[2]
    out = []
    for t in tunnels:
        p = t["p"]
        up = [0.0, 0.0]
        for e, q in enumerate((p[0], p[-1])):
            g = q[2] if t["ok"] else (t.get("h") or (None, None))[e]
            h = at.get((round(q[0], 5), round(q[1], 5)))
            if t["o"][e] and g is not None and h is not None and .3 < h - g <= most:
                up[e] = h - g
        if any(up) and t["ok"]:
            far = [0.0]
            for a, b in zip(p, p[1:]):
                far.append(far[-1] + _dist(a, b))
            t = {**t, "p": [[x, y, round(h + up[0] + (up[1] - up[0]) * d / (far[-1] or 1), 1), g] for (x, y, h, g), d in zip(p, far)]}
        elif any(up):
            t = {**t, "h": [h if h is None else round(h + u, 1) for h, u in zip(t["h"], up)]}
        out.append(t)
    return out


class Tunnels(Daily):
    """Served with the portals of the raised roads and tracks, kept without them: the bridges are read on their own days."""
    raw, raised = None, ()

    def make(self, src):
        from server import bridges, raillines       # they read this module
        roads, ground = bridges.Roads(), Ground(src)
        plans = roads.plans()
        t = self.build(self.fetch(), ground, raillines.fit(dict(roads.rails_()), ground, plans), plans)
        used = {x["pl"] for x in t if "pl" in x}
        d = {"t": t, "plans": {k: v for k, v in plans.names.items() if k in used}}
        if roads.failed and t:              # without the railways or the plans: try again in an hour, not in a day
            d["at"] = int(time.time()) - self.every + 3600
        return d

    def put(self, d):
        self.raw = d
        super().put({**d, "t": tied(d["t"], self.raised)})

    def tie(self, raised):
        self.raised = raised
        if self.raw:
            self.put(self.raw)


DAILY = Tunnels("tunnels", TABLE, KEPT, build, "TUNNELS_FILE", "tunnels-3")
start, body, tie = DAILY.start, DAILY.body, DAILY.tie
