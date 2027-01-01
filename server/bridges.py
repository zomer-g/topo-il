"""Road and rail bridges, with an ESTIMATED height, for static/js/bridges.js (docs/tunnels-research.md, "גשרים").

Source: OVER's table osm_bridges (OpenStreetMap, ODbL, reloaded there every week): one row per way on a bridge, and
open_start / open_end = "yes" where a road or track that is not on a bridge goes on from that end.

No source publishes how high a bridge stands. Raised (`ok`) are
  - bridges over a valley: some bridge of a connected group stands at least TALL metres over the ground of our DEM, by the
    ground where it comes down and a straight line between (the reckoning of server/tunnels.py);
  - bridges that cross above a road, a railway or a lower bridge (interchanges, overpasses): the DEM does not see those.
How high they stand is reckoned with the roads around them (server/bridgeheights.py), read from OVER's osm_roads slowly;
`side` in the answer is the raised road beside them. A road in a cutting under a street comes out wrong: our ground is flat
there, so the street is raised. A valley's group whose roads could not be read keeps the straight line.
A bridge over a stream or a track on flat ground stays a line.

The list holds the others too, as plain lines: the page draws its own in place of the base map's, whose tiles do not say
which bridge is which. BRIDGES_FILE points at a local file in the shape of OVER's answer.

For a few interchanges the heights are those of an approved plan in mavat, not our estimate: OVER's over_road_plan_levels
(`pl` on a bridge, with `part` when the plan tells only a part of it, `plans` in the answer). PLANS_FILE is a local copy of it.
"""
import json
import math
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import OrderedDict, defaultdict

from server import bridgefull, bridgeheights, raillines
from server.tunnels import API, Daily, Ground, _dist, _heights, tie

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
                    "pts": pts, "box": (min(c[0] for c in pts), min(c[1] for c in pts), max(c[0] for c in pts), max(c[1] for c in pts)), "open": (p.get("open_start") == "yes", p.get("open_end") == "yes")})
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
    """OVER's osm_roads around a place: few squares are held at a time, and OVER is asked slowly. A square with more ways than
    one answer holds is asked again in quarters: some 700 answers for all the bridges, where small squares alone took 2,000.
    BRIDGE_ROADS names a folder that keeps the answers for local runs."""
    SIDES, HELD, PACE = (.08, .04, .02), 24, 2.0

    def __init__(self):
        self.held, self.last, self.failed, self.rails, self.big = OrderedDict(), 0.0, 0, None, set()

    def _square(self, lon, lat):
        """The largest square around the point that one answer holds (the smallest may take a few)."""
        for s in self.SIDES:
            i, j = math.floor(lon / s + 1e-9), math.floor(lat / s + 1e-9)
            k = (s, i, j)
            if k in self.big:
                continue
            if k not in self.held:
                d = self._get("osm_roads", f"{s}_{i}_{j}", {"bbox": f"{i * s:.4f},{j * s:.4f},{(i + 1) * s:.4f},{(j + 1) * s:.4f}"}, s != self.SIDES[-1])
                if d is None:
                    self.big.add(k)
                    continue
                self.held[k] = bridgeheights.roads_of(d)
                while len(self.held) > self.HELD:
                    self.held.popitem(last=False)
            self.held.move_to_end(k)
            return self.held[k]

    def rails_(self):
        """The railways of the whole country, once: some 2,800 ways. OVER may not have them yet: then the bridges do without."""
        if self.rails is None:
            try:
                self.rails = bridgeheights.roads_of(self._get("osm_railways", "rails", {}))
            except Exception as e:
                self.rails, self.failed = {}, self.failed + 1
                print("bridges: no railways", repr(e)[:120], flush=True)
        return self.rails.items()

    def plans(self):
        """The heights read from approved plans. Without them every bridge is an estimate."""
        try:
            path = os.environ.get("PLANS_FILE")
            if path:
                with open(path, encoding="utf8") as f:
                    return bridgeheights.Plans(json.load(f)["features"])
            return bridgeheights.Plans(self._ask("over_road_plan_levels", {}, False) + bridgefull.levels())
        except Exception as e:
            self.failed += 1
            print("bridges: no plan levels", repr(e)[:120], flush=True)
            return bridgeheights.Plans()

    def _get(self, table, name, where, one=False):
        """All the rows; with `one`, None when they do not fit in one answer."""
        path = os.environ.get("BRIDGE_ROADS")
        path = path and f"{path}/{name}.json"
        if path and os.path.exists(path):
            with open(path, encoding="utf8") as f:
                return json.load(f)
        out = self._ask(table, where, one)
        if path:
            with open(path, "w", encoding="utf8") as f:
                json.dump(out, f, ensure_ascii=False)
        return out

    def _ask(self, table, where, one):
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
                time.sleep(min(3700, int(wait) + 5) if str(wait or "").isdigit() else 20 * tries)
                continue
            out += d.get("features") or []
            if not d.get("features") or not d.get("exceededTransferLimit"):
                return out
            if one:
                return None

    def near(self, x0, y0, x1, y1):
        out, s = {}, self.SIDES[-1]
        for i in range(math.floor(x0 / s), math.floor(x1 / s) + 1):
            for j in range(math.floor(y0 / s), math.floor(y1 / s) + 1):
                out.update((k, r) for k, r in self._square((i + .5) * s, (j + .5) * s).items() if x0 < r["box"][2] and r["box"][0] < x1 and y0 < r["box"][3] and r["box"][1] < y1)
        out.update((k, r) for k, r in self.rails_() if x0 < r["box"][2] and r["box"][0] < x1 and y0 < r["box"][3] and r["box"][1] < y1)
        return out


def _twins(ways, of):
    """{group: the groups that hold the other carriageway beside a bridge of it}: one road, so they are reckoned together."""
    grid, out = {}, {}
    main = [w for w in ways if w["c"] in bridgeheights.TWIN and not w["ramp"]]
    for w in main:
        for a, b in zip(w["pts"], w["pts"][1:]):
            for k in {(round(p[0] * 300), round(p[1] * 300)) for p in (a, b, ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2))}:
                grid.setdefault(k, []).append((w, a, b))
    for w in main:
        n = len(w["pts"]) // 2
        p, q = w["pts"][n - 1], w["pts"][n]
        x, y = (p[0] + q[0]) / 2, (p[1] + q[1]) / 2
        kx = 111320 * math.cos(math.radians(y))
        u = (q[0] - p[0]) * kx, (q[1] - p[1]) * 110574
        for i, j in ((i, j) for i in (-1, 0, 1) for j in (-1, 0, 1)):
            for o, a, b in grid.get((round(x * 300) + i, round(y * 300) + j), ()):
                if o["c"] != w["c"] or of[o["id"]] == of[w["id"]]:
                    continue
                v = (b[0] - a[0]) * kx, (b[1] - a[1]) * 110574
                L = math.hypot(*v) or 1
                e = (x - a[0]) * kx, (y - a[1]) * 110574
                if (u[0] * v[0] + u[1] * v[1]) < -.95 * L * math.hypot(*u) and 0 <= (e[0] * v[0] + e[1] * v[1]) <= L * L \
                        and 4 < abs(e[0] * v[1] - e[1] * v[0]) / L < 28:
                    out.setdefault(of[w["id"]], set()).add(of[o["id"]])
                    out.setdefault(of[o["id"]], set()).add(of[w["id"]])
    return out


def _reckon(group, ways, ground, roads, known, plans=None, rails=None):
    """The group's heights together with the roads around it, or None: then the straight line stays. Not `known` to stand over
    the ground: only when it crosses above a road or a railway."""
    x0, y0, x1, y1 = (f(w["box"][k] for w in group) + m for k, (f, m) in enumerate(((min, -.0035), (min, -.003), (max, .0035), (max, .003))))
    try:
        r = roads.near(x0, y0, x1, y1)
        near = [w for w in ways if x0 < w["box"][2] and w["box"][0] < x1 and y0 < w["box"][3] and w["box"][1] < y1]
        if not known and not bridgeheights.passes_over(group, near, r):
            return None
        return bridgeheights.solve(group, near, r, ground, plans and plans.within(x0, y0, x1, y1), rails and rails.within(x0, y0, x1, y1))
    except Exception as e:
        roads.failed = getattr(roads, "failed", 0) + 1
        print("bridges: no roads for", group[0]["id"], repr(e)[:120], flush=True)
        return None


def build(features, ground, roads=None, plans=None, rails=None):
    """What the page draws, (bridges, sides): [{id, c: the base map's class, ramp, n, r, w: width, L, ok, p: [[lng, lat, height, ground]] or [[lng, lat]],
    pl: the plan its heights are from}]."""
    ways = list({w["id"]: w for w in _ways(features)}.values())      # pages carry no order: a row may come twice
    ways.sort(key=lambda w: (int((w["pts"][0][0] + 180) / 360 * 8192), w["pts"][0][1]))      # tile after tile of the DEM
    H, blind, _ = _heights(ways, ground)
    groups = [(g, [_deck(w, H, blind, ground) for w in g]) for g in _groups(ways)]
    ok = [all(d) and max(x[2] for x in d) >= TALL and sum(x[1] for x in d) >= MIN_L for _, d in groups]
    may = [any(x and x[2] >= TALL for x in d) and sum(x[1] for x in d if x) >= MIN_L for d in ([_deck(w, H, blind, ground, False) for w in g] for g, _ in groups)]
    of = {w["id"]: k for k, (g, _) in enumerate(groups) for w in g}
    # A raised road may come to another bridge, which then has to be raised with it, or the road would end in the air:
    # such groups are joined and reckoned again as one.
    twin = _twins(ways, of)
    done = {}                               # group -> (the groups reckoned with it, the answer)
    def reckon(club, known=False):
        best = None
        while True:
            new = _reckon([w for i in sorted(club) for w in groups[i][0]], ways, ground, roads, known or any(ok[i] or may[i] for i in club), plans, rails)
            if not new:
                break
            best = (frozenset(club), new)
            more = {of[t] for t in new[2]} - club
            for i in list(more):
                if i in done:
                    more |= done[i][0]
            if not more or sum(len(groups[i][0]) for i in club | more) > CLUB:
                break
            club, known = club | more, True
        for i in best[0] if best else ():
            for x in done.get(i, ((), 0))[0]:
                done.pop(x, None)
        for i in best[0] if best else ():
            done[i] = best
    for k in range(len(groups)) if roads else ():
        if k not in done:
            reckon({k} | {i for i in twin.get(k, ()) if i not in done})
            if k not in done:               # the two together come out as no road does: then each by itself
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
        reckon(set(more), True)
    out, side, seen = [], [], set()
    for k, (group, decks) in enumerate(groups):
        new = done[k][1] if k in done else None
        up = [q[2] - q[3] for w in group for q in (new[0].get(w["id"]) or ())] if new else []
        if up and not ok[k] and max(up) < 1.2:                  # reckoned only since another passes above it: a line
            new = (dict.fromkeys(new[0]), new[1], (), {})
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
            out.append({**{x: w[x] for x in ("id", "c", "ramp", "n", "r", "w")}, "L": round(L), "ok": bool(p), "p": p or [[round(x, 6), round(y, 6)] for x, y in w["pts"]],
                        **({"pl": new[3][w["id"]][0], **({} if new[3][w["id"]][1] else {"part": 1})} if new and w["id"] in new[3] and new[0].get(w["id"]) else {})})
    _down(out, side)
    for d in out + side:
        if len(d["p"][0]) == 4:
            d["p"] = _thin(d["p"])
    return out, side


def _thin(p):
    """The points that matter: the rest lie on the line between their neighbours (0.3 m sideways, 0.15 m in height, 0.7 m of ground)."""
    out, i = [p[0]], 0
    kx = 111320 * math.cos(math.radians(p[0][1]))

    def on(a, b, q):
        dx, dy = (b[0] - a[0]) * kx, (b[1] - a[1]) * 110574
        x, y, l2 = (q[0] - a[0]) * kx, (q[1] - a[1]) * 110574, dx * dx + dy * dy
        f = (x * dx + y * dy) / l2 if l2 else 0
        return math.hypot(x - f * dx, y - f * dy) < .3 and abs(a[2] + (b[2] - a[2]) * f - q[2]) < .15 and abs(a[3] + (b[3] - a[3]) * f - q[3]) < .7
    while i < len(p) - 1:
        j = i + 1
        while j + 1 < len(p) and j - i < 8 and all(on(p[i], p[j + 1], q) for q in p[i + 1:j + 1]):
            j += 1
        out.append(p[j])
        i = j
    return out


def _down(decks, side, over=80):
    """A raised road that nothing raised goes on from comes down to the ground over its last metres, and is not cut in the air."""
    at = {}                                 # every point of what is raised: a road may join a bridge in its middle
    for n, d in enumerate([*(d for d in decks if d["ok"]), *side]):
        for q in d["p"]:
            at.setdefault((round(q[0], 5), round(q[1], 5)), []).append((n, q[2]))
    first = sum(d["ok"] for d in decks)
    near = lambda q: [x for i in (-1, 0, 1) for j in (-1, 0, 1) for x in at.get((round(q[0] + i * 1e-5, 5), round(q[1] + j * 1e-5, 5)), ())]
    lone = [(s, q) for n, s in enumerate(side, first) for q in (s["p"], s["p"][::-1])
            if q[0][2] - q[0][3] > .2 and q[0][:2] != q[-1][:2] and not any(m != n and abs(h - q[0][2]) < 1.5 for m, h in near(q[0]))]
    drop, all_ = [], [*(d for d in decks if d["ok"]), *side]
    goes_on = lambda q, s: sum(1 if any(abs(e[0] - q[0]) + abs(e[1] - q[1]) < 3e-5 for e in (t["p"][0], t["p"][-1])) else 2 for t in (all_[m] for m in {m for m, h in near(q)}) if t is not s) > 1
    number = {id(t): m for m, t in enumerate(all_)}
    for s, q in lone:
        up, way, chain = q[0][2] - q[0][3], [0.0], {number[id(s)]}
        whole = len(q)
        while sum(_dist(a, z) for a, z in zip(q, q[1:])) < over:       # a short last piece: the one it goes on into comes down with it
            more = {m for m, h in near(q[-1])} - chain
            m = more.pop() if len(more) == 1 else 0
            t = all_[m]["p"] if m >= first else ()
            end = next((x for x in (t, t[::-1]) if x and abs(x[0][0] - q[-1][0]) + abs(x[0][1] - q[-1][1]) < 3e-5), None)
            if not end:
                break
            chain.add(m)
            q = q + end
        for a, z in zip(q, q[1:]):
            way.append(way[-1] + _dist(a, z))
            if way[-1] >= over or any(m not in chain for m, h in near(z)):      # another road leaves it here: this point stays as it was
                break
        if way[-1] < 15 and len(way) < whole:               # a stump past the junction
            k = len(way) - 1
            s["p"] = s["p"][k:] if q[0] is s["p"][0] else s["p"][:-k]
            continue
        # a short way off a raised road that goes on, steeper than any road: better the base map's line at the wall's foot
        # (and a few metres from the bridge's end to where the map knows no more of the road: the bridge ends at its abutment)
        if len(way) == len(q) == whole and len({m for m, h in near(q[-1])}) > 1 and (up > .3 * way[-1] or up > .14 * way[-1] and goes_on(q[-1], s)):
            drop.append(id(s))
            continue
        for z, d in zip(q, way):            # the lists inside are the answer's own
            z[2] = round(max(z[3], z[2] - up * (1 - d / max(way[-1], 1))), 1)
    side[:] = [s for s in side if id(s) not in drop and len(s["p"]) > 1]     # a stump cut at both ends leaves one point


class Weekly(Daily):
    """OVER reloads OSM once a week, and reading the roads takes some ten minutes."""
    every = 7 * 24 * 3600

    def put(self, d):
        super().put(d)
        tie([b["p"] for b in [*(b for b in d["t"] if b["ok"]), *(d.get("side") or ())]])

    def make(self, src):
        roads = Roads()
        plans = roads.plans()
        ground = Ground(src)
        t, side = build(self.fetch(), ground, roads, plans, raillines.fit(dict(roads.rails_()), ground, plans))
        used = {b["pl"] for b in t if "pl" in b}
        d = {"t": t, "side": side, "plans": {k: v for k, v in plans.names.items() if k in used}}
        if roads.failed:                    # some of them could not be read: try again tomorrow, not in a week
            d["at"] = int(time.time()) - self.every + 24 * 3600
        return d


DAILY = Weekly("bridges", "osm_bridges", "bridges-8", build, "BRIDGES_FILE", "bridges-7")
start, body = DAILY.start, DAILY.body
