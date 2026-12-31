"""Road and rail bridges, with an ESTIMATED height, for static/js/bridges.js (docs/tunnels-research.md, "גשרים").

Source: OVER's table osm_bridges (OpenStreetMap, ODbL, reloaded there every week): one row per way on a bridge, and
open_start / open_end = "yes" where a road or track that is not on a bridge goes on from that end.

No source publishes how high a bridge stands. Which bridges are raised is found from the ground of our DEM where a bridge
comes down to it and a straight line between (the reckoning of server/tunnels.py). That finds a bridge over a valley. An
overpass on flat ground has no height this way, so it stays a line on the map: `ok` only when some bridge of a connected
group stands at least TALL metres over the ground, and nothing in the group fails.
How high those stand is then reckoned with the roads around them (server/bridgeheights.py), read from OVER's osm_roads a
square at a time and slowly; `side` in the answer is the raised road beside them. A group whose roads could not be read
keeps the straight line.

The list holds the others too, as plain lines: the page draws its own in place of the base map's, whose tiles do not say
which bridge is which. BRIDGES_FILE points at a local file in the shape of OVER's answer.
"""
import json
import math
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import OrderedDict, defaultdict

from server import bridgeheights, keep
from server.tunnels import API, Daily, Ground, _dist, _heights

STEP, TALL, MIN_L = 20, 3.0, 25      # metres between points; the least height over the ground, and length, of a bridge that is raised
CLUB = 80                           # the most bridge ways reckoned as one
MAX_GRADE = {"road": 10.0, "rail": 4.5}
MINOR = {"unclassified", "residential", "living_street", "road"}
MAIN = {"motorway", "trunk", "primary", "secondary", "tertiary"}
RAILS = {"rail": "rail", "narrow_gauge": "rail", "light_rail": "transit", "tram": "transit", "subway": "transit"}   # the base map's classes
WIDTH = {"motorway": 11, "trunk": 10, "primary": 10, "secondary": 10, "tertiary": 9, "minor": 8, "rail": 6, "transit": 5}


def _num(v, low, high):
    try:
        v = float(str(v).split()[0])
    except (ValueError, IndexError):
        return None
    return v if low <= v <= high else None


def _ways(features):
    out = []
    for f in features:
        p, g = f.get("properties") or {}, f.get("geometry") or {}
        hw = p.get("highway") or ""
        base = hw.removesuffix("_link")
        cls = base if base in MAIN else "minor" if hw in MINOR else RAILS.get(p.get("railway") or "")
        pts = [(round(c[0], 7), round(c[1], 7)) for c in g.get("coordinates") or []] if g.get("type") == "LineString" else []
        if not cls or len(pts) < 2:
            continue
        ramp, lanes = hw.endswith("_link"), _num(p.get("lanes"), 1, 10)
        w = _num(p.get("width"), 3, 60) or (lanes * 3.5 + 2 if lanes else 6.5 if ramp else WIDTH[cls])
        name = next((p[k] for k in ("bridge_name_he", "bridge_name", "name_he", "name") if p.get(k)), "")
        out.append({"id": int(p["osm_id"]), "c": cls, "ramp": int(ramp), "n": str(name)[:80], "r": str(p.get("ref") or "")[:20], "w": round(w, 1), "lay": int(_num(p.get("layer"), -5, 9) or 1),
                    "pts": pts, "open": (p.get("open_start") == "yes", p.get("open_end") == "yes")})
    return out


def _groups(ways):
    """Ways that share a point, together: one bridge is often several ways in a row."""
    up = list(range(len(ways)))

    def top(i):
        while up[i] != i:
            up[i] = up[up[i]]
            i = up[i]
        return i
    at = {}
    for i, w in enumerate(ways):
        for p in w["pts"]:
            up[top(i)] = top(at.setdefault(p, i))
    out = defaultdict(list)
    for i, w in enumerate(ways):
        out[top(i)].append(w)
    return list(out.values())


def _deck(w, H, blind, ground, strict=True):
    """The way's points every STEP metres as [lng, lat, height, ground], its length and height over the ground; None when it fails.
    Not strict: also one that is too steep or runs into the ground, which the roads around it may still put right."""
    q, L, pts = [], 0.0, w["pts"]
    if not all(p in H for p in pts) or pts[0] in blind:
        return None
    for i, b in enumerate(pts):
        if i:
            a = pts[i - 1]
            d = _dist(a, b)
            L += d
            m = max(1, math.ceil(d / STEP))
            q += [(a[0] + (b[0] - a[0]) * k / m, a[1] + (b[1] - a[1]) * k / m, H[a] + (H[b] - H[a]) * k / m) for k in range(1, m)]
        q.append((*b, H[b]))
    g = [ground(x, y) for x, y, _ in q]
    if any(v != v for v in g) or strict and sum(v > h + 2 for (_, _, h), v in zip(q, g)) / len(q) > .05:
        return None
    if strict and abs(q[-1][2] - q[0][2]) > 1 and abs(q[-1][2] - q[0][2]) / max(L, 1) * 100 > MAX_GRADE["rail" if w["c"] in ("rail", "transit") else "road"]:
        return None
    return [[round(x, 6), round(y, 6), round(max(h, v), 1), round(v, 1)] for (x, y, h), v in zip(q, g)], L, max(h - v for (_, _, h), v in zip(q, g))


class Roads:
    """OVER's osm_roads around a place, by squares of SIDE degrees: few are held at a time, and OVER is asked slowly.
    BRIDGE_ROADS points at a folder of such squares (<i>_<j>.json) for a local run."""
    SIDE, HELD, PACE = .02, 9, 2.0

    def __init__(self):
        self.held, self.last, self.failed, self.rails = OrderedDict(), 0.0, 0, None

    def _square(self, i, j):
        s = self.SIDE
        return self._get("osm_roads", f"{i}_{j}", {"bbox": f"{i * s:.4f},{j * s:.4f},{(i + 1) * s:.4f},{(j + 1) * s:.4f}"})

    def _rails(self):
        """The railways of the whole country, once: some 2,800 ways. OVER may not have them yet: then the bridges do without."""
        if self.rails is None:
            try:
                self.rails = bridgeheights.roads_of(self._get("osm_railways", "rails", {}))
            except Exception as e:
                self.rails, self.failed = {}, self.failed + 1
                print("bridges: no railways", repr(e)[:120], flush=True)
        return self.rails.items()

    def _get(self, table, name, where):
        path = os.environ.get("BRIDGE_ROADS")
        if path:
            with open(f"{path}/{name}.json", encoding="utf8") as f:
                return json.load(f)
        out, tries = [], 0
        head = {"User-Agent": "omap.org.il bridges"}
        if os.environ.get("OVER_API_KEY"):
            head["X-API-Key"] = os.environ["OVER_API_KEY"]
        while True:
            time.sleep(max(0.0, self.last + self.PACE - time.time()))
            self.last = time.time()
            u = f"{API}/tables/{table}/features?" + urllib.parse.urlencode({**where, "limit": 2000, "offset": len(out)})
            try:
                with urllib.request.urlopen(urllib.request.Request(u, headers=head), timeout=60) as r:
                    d = json.load(r)
            except Exception as e:
                tries += 1
                if tries > 4 or isinstance(e, urllib.error.HTTPError) and e.code == 404:
                    raise
                wait = e.headers.get("Retry-After") if isinstance(e, urllib.error.HTTPError) else None
                time.sleep(min(600, int(wait)) if str(wait or "").isdigit() else 20 * tries)
                continue
            out += d.get("features") or []
            if not d.get("features") or not d.get("exceededTransferLimit"):
                return out

    def near(self, x0, y0, x1, y1):
        out, s = {}, self.SIDE
        for i in range(math.floor(x0 / s), math.floor(x1 / s) + 1):
            for j in range(math.floor(y0 / s), math.floor(y1 / s) + 1):
                if (i, j) not in self.held:
                    self.held[i, j] = bridgeheights.roads_of(self._square(i, j))
                    while len(self.held) > self.HELD:
                        self.held.popitem(last=False)
                self.held.move_to_end((i, j))
                out.update(self.held[i, j])
        out.update((k, r) for k, r in self._rails() if any(x0 < p[0] < x1 and y0 < p[1] < y1 for p in r["pts"]))
        return out


def _reckon(group, ways, ground, roads):
    """The group's heights together with the roads around it, or None: then the straight line stays."""
    xs, ys = [p[0] for w in group for p in w["pts"]], [p[1] for w in group for p in w["pts"]]
    x0, y0, x1, y1 = min(xs) - .0035, min(ys) - .003, max(xs) + .0035, max(ys) + .003
    try:
        r = roads.near(x0, y0, x1, y1)
        return bridgeheights.solve(group, [w for w in ways if any(x0 < p[0] < x1 and y0 < p[1] < y1 for p in w["pts"])], r, ground)
    except Exception as e:
        roads.failed = getattr(roads, "failed", 0) + 1
        print("bridges: no roads for", group[0]["id"], repr(e)[:120], flush=True)
        return None


def build(features, ground, roads=None):
    """What the page draws, (bridges, sides): [{id, c: the base map's class, ramp, n, r, w: width, L, ok, p: [[lng, lat, height, ground]] or [[lng, lat]]}]."""
    ways = list({w["id"]: w for w in _ways(features)}.values())      # pages carry no order: a row may come twice
    ways.sort(key=lambda w: (int((w["pts"][0][0] + 180) / 360 * 8192), w["pts"][0][1]))      # tile after tile of the DEM
    H, blind, _ = _heights(ways, ground)
    groups = [(g, [_deck(w, H, blind, ground) for w in g]) for g in _groups(ways)]
    ok = [all(d) and max(x[2] for x in d) >= TALL and sum(x[1] for x in d) >= MIN_L for _, d in groups]
    may = [any(x and x[2] >= TALL for x in d) and sum(x[1] for x in d if x) >= MIN_L for d in ([_deck(w, H, blind, ground, False) for w in g] for g, _ in groups)]
    of = {w["id"]: k for k, (g, _) in enumerate(groups) for w in g}
    # A raised road may come to another bridge, which then has to be raised with it, or the road would end in the air:
    # such groups are joined and reckoned again as one.
    done = {}                               # group -> (the groups reckoned with it, the answer)
    def reckon(club):
        best = None
        while True:
            new = _reckon([w for i in sorted(club) for w in groups[i][0]], ways, ground, roads)
            if not new:
                break
            best = (frozenset(club), new)
            more = {of[t] for t in new[2]} - club
            for i in list(more):
                if i in done:
                    more |= done[i][0]
            if not more or sum(len(groups[i][0]) for i in club | more) > CLUB:
                break
            club |= more
        for i in best[0] if best else ():
            for x in done.get(i, ((), 0))[0]:
                done.pop(x, None)
        for i in best[0] if best else ():
            done[i] = best
    for k in range(len(groups)) if roads else ():
        if (ok[k] or may[k]) and k not in done:
            reckon({k})
    tried = set()
    while True:                             # and two that raise the same piece of road, each to a height of its own
        at, more = {}, None
        for club, new in {id(v): v for v in done.values()}.values():
            for r, p in new[1]:
                for q in p:
                    o = at.setdefault((r["id"], q[0], q[1]), (club, q[2]))
                    if o[0] != club and abs(o[1] - q[2]) > .5 and (o[0] | club) not in tried and sum(len(groups[i][0]) for i in o[0] | club) <= CLUB:
                        more = o[0] | club
            if more:
                break
        if not more:
            break
        tried.add(more)
        reckon(set(more))
    out, side, seen = [], [], set()
    for k, (group, decks) in enumerate(groups):
        new = done[k][1] if k in done else None
        for r, p in new[1] if new else ():  # two bridges near each other may both reckon the road between them
            key = (r["id"], p[0][0], p[0][1])
            if key not in seen:
                seen.add(key)
                base = r["t"].removesuffix("_link")
                lanes = _num(r["lanes"], 1, 10)
                side.append({"c": base if base in MAIN or base in ("rail", "transit") else "minor", "ramp": int(r["ramp"]), "w": round(lanes * 3.5 + 2 if lanes else 6.5 if r["ramp"] else WIDTH.get(base, 8), 1), "p": p})
        for w, d in zip(group, decks):
            L = d[1] if d else sum(_dist(a, b) for a, b in zip(w["pts"], w["pts"][1:]))
            p = new[0].get(w["id"]) if new else None
            p = p or (d[0] if ok[k] else None)
            out.append({**{x: w[x] for x in ("id", "c", "ramp", "n", "r", "w")}, "L": round(L), "ok": bool(p), "p": p or [[round(x, 6), round(y, 6)] for x, y in w["pts"]]})
    _down(out, side)
    return out, side


def _down(decks, side, over=80):
    """A raised road that nothing raised goes on from comes down to the ground over its last metres, and is not cut in the air."""
    at = {}                                 # every point of what is raised: a road may join a bridge in its middle
    for n, d in enumerate([*(d for d in decks if d["ok"]), *side]):
        for q in d["p"]:
            at.setdefault((round(q[0], 5), round(q[1], 5)), []).append((n, q[2]))
    first = sum(d["ok"] for d in decks)
    near = lambda q: [x for i in (-1, 0, 1) for j in (-1, 0, 1) for x in at.get((round(q[0] + i * 1e-5, 5), round(q[1] + j * 1e-5, 5)), ())]
    lone = [(s, q) for n, s in enumerate(side, first) for q in (s["p"], s["p"][::-1])
            if q[0][2] - q[0][3] > 1 and not any(m != n and abs(h - q[0][2]) < 1.5 for m, h in near(q[0]))]
    for s, q in lone:
        up, way = q[0][2] - q[0][3], [0.0]
        for a, z in zip(q, q[1:]):
            way.append(way[-1] + _dist(a, z))
            if way[-1] >= over or len(near(z)) > 1:      # another road leaves it here: this point stays as it was
                break
        for z, d in zip(q, way):            # the lists inside are the answer's own
            z[2] = round(max(z[3], z[2] - up * (1 - d / max(way[-1], 1))), 1)


class Weekly(Daily):
    """OVER reloads OSM once a week, and reading the roads takes some ten minutes."""
    every = 7 * 24 * 3600

    def make(self, src):
        roads = Roads()
        t, side = build(self.fetch(), Ground(src), roads)
        d = {"t": t, "side": side}
        if roads.failed:                    # some of them could not be read: try again tomorrow, not in a week
            d["at"] = int(time.time()) - self.every + 24 * 3600
        return d

    def old(self):
        d = keep.load(self.kept)
        if d:
            return d
        d = keep.load("bridges-3")          # the list of the version before: shown until the first one is made, at once
        return {**d, "at": 0} if d and d.get("t") else None


DAILY = Weekly("bridges", "osm_bridges", "bridges-4", build, "BRIDGES_FILE")
start, body = DAILY.start, DAILY.body
