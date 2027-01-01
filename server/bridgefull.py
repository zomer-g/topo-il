"""A bridge with all its elements as its plan gives them, and the clear height under it (docs/bridge-full-model.md).

OVER's table over_bridge_plan_elements has a row per value read: the road's surface along the axis of the bridge and of every road
or railway that passes under it, the underside of the deck or the deck's depth, crossfalls, edges, piers and abutments, and a clear
height when the plan writes one. Each says its sheet and whether it was read, calculated by us or is missing.

From them: along the bridge, its surface and underside on the axis; and for every crossing the clear height, the smallest across
the lanes at each place (crossfalls and edges decide where). Nothing is ever filled in from an assumption: between two readings that
are far apart, and past the last one, there is no value. Without crossfalls or edges only the axis is compared, and that is said.

A bridge that OpenStreetMap still has as under construction, or not at all, is drawn from its plan alone: for that `line` also comes
with the ground under it from our DEM (`gr`). The ground line of a plan's long section is a line of kind `ground`.

Rows of a plan named TEST are for tests only and are dropped from what OVER answers.
"""
import math, os, time, urllib.error
from collections import defaultdict

from server.tunnels import Daily, Ground

TEST = "בדיקה"
DECK = ("surface", "underside", "depth", "fall_left", "fall_right", "edge_left", "edge_right", "pier", "abutment")
UNDER = ("surface", "fall_left", "fall_right", "edge_left", "edge_right", "clearance")
HOW = ("read", "calculated", "missing")
# how far apart two readings may be for the line between them to be drawn. A road's surface is a curve: 25 m apart it is within some centimetres
GAP = {"surface": 25, "underside": 25, "depth": 25, "fall_left": 60, "fall_right": 60, "edge_left": 60, "edge_right": 60}


def _mix(q, s, gap):
    """The value at s between two readings (station, value), or None."""
    for a, b in zip(q, q[1:]):
        if a[0] <= s <= b[0] and b[0] - a[0] <= gap:
            return a[1] + (b[1] - a[1]) * (s - a[0]) / (b[0] - a[0] or 1)
    return next((v for t, v in q if abs(t - s) < .01), None)


class Axis:
    """One line of the plan: its place on the ground by station, and its readings."""

    def __init__(self, rows, o):
        self.o, self.kx = o, 111320 * math.cos(math.radians(o[1]))
        pts = {r["station"]: self.xy(r["at"]) for r in rows if r["side"] == 0 and r["element"] not in ("pier", "abutment")}
        self.line = sorted(pts.items())
        self.q = defaultdict(list)              # (element, side) -> [(station, value)]
        for r in rows:
            if r["value"] is not None:
                self.q[r["element"], r["side"]].append((r["station"], r["value"]))
        for v in self.q.values():
            v.sort()
        self.sides = sorted({side for e, side in self.q if e == "underside"})

    def xy(self, p):
        return (p[0] - self.o[0]) * self.kx, (p[1] - self.o[1]) * 110574

    def ll(self, x, y):
        return [round(self.o[0] + x / self.kx, 7), round(self.o[1] + y / 110574, 7)]

    def get(self, e, s, side=0):
        return _mix(self.q.get((e, side), ()), s, GAP[e])

    def point(self, s, x=0):
        """The place at a station, x metres to the right."""
        for (a, p), (b, q) in zip(self.line, self.line[1:]):
            if a <= s <= b:
                f, dx, dy = (s - a) / (b - a), q[0] - p[0], q[1] - p[1]
                l = math.hypot(dx, dy) or 1
                return p[0] + dx * f + dy / l * x, p[1] + dy * f - dx / l * x

    def find(self, x, y):
        """(station, metres to the right) of a place beside the line, or None past its ends."""
        best = None
        for (a, p), (b, q) in zip(self.line, self.line[1:]):
            dx, dy = q[0] - p[0], q[1] - p[1]
            l = math.hypot(dx, dy)
            if l < .01:
                continue
            f = ((x - p[0]) * dx + (y - p[1]) * dy) / l / l
            g = min(1, max(0, f))
            d = math.hypot(x - p[0] - g * dx, y - p[1] - g * dy)
            if best is None or d < best[0]:
                best = d, a + g * (b - a), ((x - p[0]) * dy - (y - p[1]) * dx) / l, (f - g) * l
        return best[1:3] if best and not (best[3] < -.5 and best[1] == self.line[0][0] or best[3] > .5 and best[1] == self.line[-1][0]) else None

    def surface(self, s, x=0):
        h = self.get("surface", s)
        if h is None or not x:
            return h
        k = self.get("fall_right" if x > 0 else "fall_left", s)
        return None if k is None else h + abs(x) * k / 100

    def underside(self, s, x=0):
        """Read at several places across the deck: between them. Read on the axis, or from the deck's depth: along with the road's crossfall."""
        at = [(w, v) for w in self.sides if (v := self.get("underside", s, w)) is not None]
        if len(at) > 1:
            return _mix(at, min(max(x, at[0][0]), at[-1][0]) if at[0][0] - .3 <= x <= at[-1][0] + .3 else x, 1e9)
        if at and at[0][0] == 0:
            k = self.get("fall_right" if x > 0 else "fall_left", s) if x else 0
            return None if k is None else at[0][1] + abs(x) * k / 100
        d, h = self.get("depth", s), self.surface(s, x)
        return None if d is None or h is None else h - d


def _crossing(deck, low, s0, step, n):
    """(what is not known, {index along the bridge: (clear, level below, underside, x, y)}), the smallest across the lanes at each place."""
    has = lambda a, *e: all(any(k[0] == x for k in a.q) for x in e)
    miss = []
    if not has(deck, "surface") and not has(deck, "underside"):
        miss.append("deck_surface")
    if not has(deck, "underside") and not has(deck, "depth"):
        miss.append("underside")
    if not has(low, "surface"):
        miss.append("low_surface")
    flat = not (has(deck, "fall_left", "fall_right") or len(deck.sides) > 1)
    for bad, name in ((flat, "deck_fall"), (not has(deck, "edge_left", "edge_right"), "deck_edges"), (not has(low, "fall_left", "fall_right"), "low_fall"), (not has(low, "edge_left", "edge_right"), "low_edges")):
        if bad:
            miss.append(name)
    out = {}
    if len(low.line) < 2 or len(deck.line) < 2:
        return miss, out
    t = low.line[0][0]
    while t <= low.line[-1][0]:
        el, er = low.get("edge_left", t), low.get("edge_right", t)
        wide = el is not None and er is not None and "low_fall" not in miss
        for x in ({-el, er, *(k / 2 for k in range(math.ceil(-el * 2), math.floor(er * 2) + 1))} if wide else (0,)):
            p = low.point(t, x)
            at = p and deck.find(*p)
            h = low.surface(t, x) if at else None
            if h is None:
                continue
            s, w = at
            dl, dr = deck.get("edge_left", s), deck.get("edge_right", s)
            if flat or dl is None or dr is None:    # only the middle line of the deck is known
                if abs(w) > .6:
                    continue
                w = 0
            elif not -dl <= w <= dr:
                continue
            u = deck.underside(s, w)
            i = round((s - s0) / step)
            if u is not None and 0 <= i < n and (i not in out or u - h < out[i][0]):
                out[i] = (u - h, h, u, *p)
        t += .5
    return miss, out


def _rows(features, test=False):
    for f in features:
        p = f.get("properties") or {}
        try:
            role, el, how = p["role"], p["element"], p["how"]
            v = None if p.get("value") is None else float(p["value"])
            r = {**{k: str(p.get(k) or "") for k in ("plan", "plan_name", "url", "sheet", "bridge", "osm_way", "line", "road", "kind", "note")}, "role": role, "element": el, "how": how,
                 "station": float(p["station"]), "side": float(p.get("side") or 0), "value": v, "at": [float(x) for x in f["geometry"]["coordinates"][:2]]}
        except (KeyError, TypeError, ValueError):
            continue
        if role not in ("deck", "under") or el not in (DECK if role == "deck" else UNDER) or how not in HOW or (v is not None if how == "missing" else v is None and el not in ("pier", "abutment")):
            continue
        if not all(math.isfinite(x) for x in (r["station"], r["side"], *r["at"], v or 0)) or not r["bridge"] or (r["plan"] == TEST and not test):
            continue
        yield r


def build(features, test=False):
    """[{k, n, ways, plan, ...}], one for every bridge that has its elements."""
    by = defaultdict(list)
    for r in _rows(features, test):
        by[r["plan"], r["bridge"]].append(r)
    out = []
    for (plan, name), rows in by.items():
        mine = [r for r in rows if r["role"] == "deck"]
        if not mine:
            continue
        deck = Axis(mine, mine[0]["at"])
        if len(deck.line) < 2:
            continue
        ends = sorted(r["station"] for r in mine if r["element"] == "abutment" and r["how"] != "missing")
        s0, s1 = (max(ends[0], deck.line[0][0]), min(ends[-1], deck.line[-1][0])) if len(ends) > 1 else (deck.line[0][0], deck.line[-1][0])
        if s1 - s0 < 1:
            continue
        n = min(1000, max(2, round(s1 - s0) + 1))
        step = (s1 - s0) / (n - 1)
        S = [*(s0 + i * step for i in range(n - 1)), s1]
        r2 = lambda v: None if v is None else round(v, 2)
        ways = sorted({int(w) for r in mine for w in r["osm_way"].replace(",", ";").split(";") if w.strip().isdigit()})
        lows, cross = defaultdict(list), []
        for r in rows:
            if r["role"] == "under":
                lows[r["line"]].append(r)
        for line, q in lows.items():
            miss, at = _crossing(deck, Axis(q, deck.o), s0, step, n)
            c = {"road": q[0]["road"], "rail": q[0]["kind"] == "rail", "ground": q[0]["kind"] == "ground", "miss": miss, "at": [[i, *(round(v, 2) for v in a[:3]), *deck.ll(*a[3:])] for i, a in sorted(at.items())],
                 "written": [{"v": r2(r["value"]), "sheet": r["sheet"], "note": r["note"]} for r in q if r["element"] == "clearance" and r["value"] is not None]}
            if at:
                c["min"] = min(at, key=lambda i: at[i][0])
            cross.append(c)
        cross.sort(key=lambda c: (c["ground"], c["at"][0][0] if c["at"] else n))
        of = []                                 # every kind of value: its sheet and how we have it
        edge = [(r2(deck.get("edge_left", s)), r2(deck.get("edge_right", s))) for s in S]
        for role, line, q, want in [("deck", "", mine, DECK), *(("under", l, q, UNDER) for l, q in lows.items())]:
            for e in want:
                x = [r for r in q if r["element"] == e]
                if not x:
                    if e in ("clearance", "underside") or (e == "depth" and any(r["element"] == "underside" and r["value"] is not None for r in q)):
                        continue                # not every plan writes one, and the underside is known by either of two
                    of.append({"low": q[0]["road"] if role == "under" else "", "e": e, "how": "missing", "sheet": "", "note": ""})
                for how, sheet, note in dict.fromkeys((r["how"], r["sheet"], r["note"]) for r in x):
                    of.append({"low": q[0]["road"] if role == "under" else "", "e": e, "how": how, "sheet": sheet, "note": note})
        place = [deck.point(s) for s in S]
        out.append({"k": f"{plan}/{name}", "n": name, "ways": ways, "plan": plan, "pn": mine[0]["plan_name"], "u": mine[0]["url"] if mine[0]["url"].startswith("https://") else "", "step": round(step, 3), "rail": mine[0]["kind"] == "rail",
                    "line": [deck.ll(*p) for p in place], "up": [r2(deck.surface(s)) for s in S], "un": [r2(deck.underside(s)) for s in S], "edge": edge if any(l and r for l, r in edge) else None, "cross": cross, "ends": [round(s - s0, 1) for s in ends],
                    "piers": sorted(round(r["station"] - s0, 1) for r in mine if r["element"] == "pier" and r["how"] != "missing" and s0 <= r["station"] <= s1), "of": of})
    return out


class Elements(Daily):
    """The same list, kept in storage; while OVER has no such table, an empty one."""

    def fetch(self):
        try:
            return super().fetch()
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
            return []

    def refresh(self, src):
        d = {"t": build(self.fetch(), bool(os.environ.get(self.env))), "at": int(time.time())}
        if d["t"]:
            ground = Ground(src)
            for b in d["t"]:
                b["gr"] = [round(h, 1) if (h := ground(*p)) == h else None for p in b["line"]]
        self.put(d)
        from server import keep
        keep.save(self.kept, d)

    def start(self, src):
        self.put({"t": [], "at": 0})            # the page asks for it with the bridges: an answer at once
        super().start(src)


DAILY = Elements("bridge elements", "over_bridge_plan_elements", "bridge-elements-3", None, "BRIDGE_ELEMENTS_FILE", "bridge-elements-2")
start, body = DAILY.start, DAILY.body


def has(way):
    """Whether a bridge is already modelled with its elements."""
    import gzip, json
    return bool(body()) and any(way in b["ways"] for b in json.loads(gzip.decompress(body()))["t"])


def levels():
    """The road surfaces read along the axes, as rows of over_road_plan_levels: a bridge's own plan also tells where it is drawn.
    Not a railway's (a road beside it would be taken for it), nor what was read along the bridge above and not along the road itself."""
    out, rows = [], list(_rows(DAILY.fetch()))
    by = defaultdict(list)
    for r in rows:
        by[r["plan"], r["bridge"], r["role"] == "under" and r["line"]].append(r)
    decks = {k[:2]: Axis(q, q[0]["at"]) for k, q in by.items() if not k[2]}

    def along(k, q):
        d = k[2] and decks.get(k[:2])
        return bool(d) and len(d.line) > 1 and all((x := d.find(*d.xy(r["at"]))) is None or abs(x[1]) < .5 for r in q)

    skip = {k for k, q in by.items() if q[0]["kind"] != "road" or along(k, q)}
    for r in rows:
        if (r["plan"], r["bridge"], r["role"] == "under" and r["line"]) in skip:
            continue
        if r["element"] == "surface" and r["side"] == 0 and r["value"] is not None:
            out.append({"properties": {"plan": r["plan"], "plan_name": r["plan_name"], "url": r["url"], "axis": f"{r['bridge']}/{r['line']}", "station": r["station"], "height": r["value"]}, "geometry": {"coordinates": r["at"]}})
    return out
