"""Railways under construction, for the map (static/js/rails.js).

The base map's tiles leave them out. OVER keeps them from OpenStreetMap in the table osm_rail_construction, refreshed once a
week there (© OpenStreetMap contributors, ODbL); our server reads it once a day, like the tunnels (server/tunnels.py). A track
that is only proposed is not in the table. They lie on the ground, but for one thing: a railway bridge that is drawn from its plan
(server/bridgefull.py) ends some metres over our ground, where a real one goes on along an embankment. So the tracks that go on
from such an end come down to the ground along `up`, an even slope that is OUR ESTIMATE, and the part of a track that lies under
the bridge or the slope is marked `o`: the page hides it while the bridge stands there.
"""
import gzip, json, math, time

from server import bridgefull, tunnels

KINDS = {"rail": "rail", "narrow_gauge": "rail", "light_rail": "light", "tram": "light", "subway": "light", "funicular": "funicular"}
SAID = ("construction", "railway_construction", "construction_railway", "planned", "proposed")


def _yes(v):
    return v not in (None, "", "no")


def build(features, ground=None):
    """[{id, k: rail | light | funicular | "", n: name, d: opening date as written, b: on a bridge, t: in a tunnel, p: [[lon, lat], ...]}]"""
    out = []
    for f in features:
        p, g = f.get("properties") or {}, f.get("geometry") or {}
        pts = [[round(c[0], 6), round(c[1], 6)] for c in g.get("coordinates") or []] if g.get("type") == "LineString" else []
        if len(pts) < 2:
            continue
        t = {"id": int(p["osm_id"]), "k": next((KINDS[p[k]] for k in SAID if p.get(k) in KINDS), ""), "n": str(p.get("name_he") or p.get("name") or "")[:80]}
        if p.get("opening_date"):
            t["d"] = str(p["opening_date"])[:40]
        for k, tag in (("b", "bridge"), ("t", "tunnel")):
            if _yes(p.get(tag)):
                t[k] = 1
        out.append({**t, "p": pts})
    return out


GRADE, LEAST, NEAR, STEP = .03, 80, 15, 10       # the slope, its least length, how far a track may lie from the middle of its bridge, metres between points


class _Flat:
    """Metres east and north of a place."""
    def __init__(self, o):
        self.o, self.kx = o, 111320 * math.cos(math.radians(o[1]))

    def __call__(self, p):
        return (p[0] - self.o[0]) * self.kx, (p[1] - self.o[1]) * 110574

    def back(self, x, y):
        return [round(self.o[0] + x / self.kx, 6), round(self.o[1] + y / 110574, 6)]


def _on(q, x, y):
    """(metres away, metres along, which piece, past an end) of the nearest place on a line to a point."""
    best, run = (1e9, 0, 0, False), 0
    for i, (a, b) in enumerate(zip(q, q[1:])):
        dx, dy = b[0] - a[0], b[1] - a[1]
        l = math.hypot(dx, dy) or 1e-9
        f = ((x - a[0]) * dx + (y - a[1]) * dy) / l / l
        g = min(1, max(0, f))
        d = math.hypot(x - a[0] - g * dx, y - a[1] - g * dy)
        if d < best[0]:
            best = d, run + g * l, i, (i == 0 and f * l < -.5) or (i == len(q) - 2 and (f - 1) * l > .5)
        run += l
    return best


def _every(q, step):
    """A line with points at most `step` metres apart."""
    out = [q[0]]
    for a, b in zip(q, q[1:]):
        n = max(1, math.ceil(math.hypot(b[0] - a[0], b[1] - a[1]) / step))
        out += [(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n) for k in range(1, n + 1)]
    return out


def _from(q, at, piece, ahead):
    """What is left of a line from a place on it, in one of its two directions."""
    return [at, *(q[piece + 1:] if ahead else q[piece::-1])]


def _slopes(deck, others, tracks, ground):
    """The slopes at the two ends of one bridge: [{p: [[lon, lat, height, ground], ...], a: the bridge's end}]."""
    F, out = _Flat(deck["line"][0]), []
    known = [i for i, (u, g) in enumerate(zip(deck["up"], deck.get("gr") or [])) if u is not None and g is not None]
    if len(known) < 2:
        return out
    line, lines = [F(p) for p in deck["line"]], {t["id"]: [F(p) for p in t["p"]] for t in tracks if not t.get("t")}
    for e, inner in ((known[0], known[0] + 5), (known[-1], known[-1] - 5)):
        x, y = line[e]
        h = deck["up"][e]
        if h - deck["gr"][e] < 1 or any(_on([F(p) for p in o["line"]], x, y)[0] < NEAR for o in others):
            continue                            # on the ground already, or it goes on as another bridge
        i = min(len(line) - 1, max(0, inner))
        ox, oy = x - line[i][0], y - line[i][1]
        for w, q in lines.items():
            d, _, k, past = _on(q, x, y)
            if d > NEAR or past:
                continue
            a, b = q[k], q[k + 1]
            l = math.hypot(b[0] - a[0], b[1] - a[1]) or 1e-9
            ahead = (b[0] - a[0]) * ox + (b[1] - a[1]) * oy > 0
            f = min(1, max(0, ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / l / l))
            way, used = _from(q, (a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f), k, ahead), {w}
            want = max(LEAST, (h - deck["gr"][e]) / GRADE)
            size = lambda v: sum(math.hypot(r[0] - s[0], r[1] - s[1]) for s, r in zip(v, v[1:]))
            while size(way) < want:             # on along the way that goes on from it, the straightest
                s, t = way[-2], way[-1]
                n, best = math.hypot(t[0] - s[0], t[1] - s[1]) or 1e-9, None
                for w2, q2 in lines.items():
                    for r in (q2, q2[::-1]) if w2 not in used else ():
                        if math.hypot(r[0][0] - t[0], r[0][1] - t[1]) < 1:
                            m = math.hypot(r[1][0] - r[0][0], r[1][1] - r[0][1]) or 1e-9
                            c = ((t[0] - s[0]) * (r[1][0] - r[0][0]) + (t[1] - s[1]) * (r[1][1] - r[0][1])) / n / m
                            if c > .9 and (best is None or c > best[0]):
                                best = c, w2, r
                if not best:
                    break
                used.add(best[1])
                way += best[2][1:]
            pts, run = [], 0
            for s in _every(way, STEP):
                run += math.hypot(s[0] - pts[-1][0], s[1] - pts[-1][1]) if pts else 0
                pts.append((*s, run))
                if run >= want:
                    break
            low = [ground(*F.back(p[0], p[1])) for p in pts]
            if len(pts) < 3 or pts[-1][2] < LEAST / 2 or any(v != v for v in low):
                continue
            end = pts[-1][2]
            out.append({"a": deck["line"][e], "p": [[*F.back(p[0], p[1]), round(max(g, h + (low[-1] - h) * p[2] / end), 1), round(g, 1)] for p, g in zip(pts, low)]})
    return out


def join(tracks, decks, ground):
    """The tracks cut where a bridge or its slope lies over them (`o`), and the slopes."""
    decks = [b for b in decks if b.get("rail") and len(b.get("line") or ()) > 1]
    up = [s for b in decks for s in _slopes(b, [o for o in decks if o is not b], tracks, ground)]
    over = [([*b["line"][::5], b["line"][-1]], NEAR) for b in decks] + [(s["p"], 1.5) for s in up]
    box = lambda q: (min(p[0] for p in q), min(p[1] for p in q), max(p[0] for p in q), max(p[1] for p in q))
    over = [(line, far, box(line)) for line, far in over]
    out = []
    for t in tracks:
        a = box(t["p"])
        by = [(line, far) for line, far, b in over if a[0] < b[2] + .001 and a[2] > b[0] - .001 and a[1] < b[3] + .001 and a[3] > b[1] - .001]
        if t.get("t") or not by:
            out.append(t)
            continue
        F = _Flat(t["p"][0])
        q = [F(p) for p in t["p"]]
        hide = [[F(p) for p in line] for line, _ in by]
        pts = _every(q, 4)
        under = lambda x, y: any(d < far and not past for h, (_, far) in zip(hide, by) for d, _, _, past in [_on(h, x, y)])
        flags = [under((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) for a, b in zip(pts, pts[1:])]
        s = 0
        for i in range(1, len(flags) + 1):
            if i == len(flags) or flags[i] != flags[s]:
                out.append({**t, **({"o": 1} if flags[s] else {}), "p": [F.back(*p) for p in pts[s:i + 1]]})
                s = i
    return out, up


class Rails(tunnels.Daily):
    def make(self, src):
        for _ in range(60):                     # the bridges of the plans are read at the same time: at most five minutes for them
            if bridgefull.DAILY.t:
                break
            time.sleep(5)
        decks = json.loads(gzip.decompress(bridgefull.body()))["t"] if bridgefull.body() else []
        t, up = join(self.build(self.fetch()), decks, tunnels.Ground(src))
        return {"t": t, "up": up}


DAILY = Rails("rails", "osm_rail_construction", "rails-1", build, "RAILS_FILE", "")
start, body = DAILY.start, DAILY.body
