"""Railway tunnels that an approved plan lays, for static/js/tunnels.js, which draws them with the others: those not built yet, and
the Red Line in Tel Aviv (kind light, built), whose depth OpenStreetMap does not tell and whose heights here are partly assumed.

Source: OVER's table over_rail_plan_tracks: a row per track, its line, and the height of the rail at every vertex, as the plan gives
them. Nothing is reckoned here; only our ground above each point is added, for the depth in the card.

Read once a day like the tunnels; RAILPLAN_FILE points at a local file in the shape of OVER's answer.
"""
import math
import time

from server import bridgefull, keep
from server.tunnels import Ground, _dist


def build(features, ground):
    """[{id, k: plan | store | lplan (light rail being built) | lrt (light rail that runs), n, t: the track's name, L, w: the tunnel's width, pl, note, ok, o, p: [[lng, lat, rail, ground]]}], and the plans."""
    out, plans = [], {}
    for f in features:
        p, g = f.get("properties") or {}, f.get("geometry") or {}
        try:
            line = [(round(float(c[0]), 6), round(float(c[1]), 6)) for c in g["coordinates"]]
            h = [float(v) for v in p["heights"].split()]
            w, pl, track, name = float(p["width"]), str(p["plan"]), str(p["track"]), str(p["name"])
        except (KeyError, AttributeError, TypeError, ValueError, IndexError):
            continue
        light = p.get("kind") == "light"
        if g.get("type") != "LineString" or p.get("status") not in (("planned", "built") if light else ("planned",)) or len(line) < 2 or len(h) != len(line) or not 2 < w < 40 \
                or not all(math.isfinite(v) for v in [*h, *(v for c in line for v in c)]):
            continue
        up = [ground(*c) for c in line]
        if not all(v == v for v in up):
            continue
        url = str(p.get("url") or "")
        plans[pl] = {"n": str(p.get("plan_name") or "")[:120], "u": url if url.startswith("https://") else "", "at": str(p.get("approved") or "")}
        out.append({"id": f"{pl}/{track}", "k": ("lrt" if p["status"] == "built" else "lplan") if light else "store" if p.get("kind") == "storage" else "plan",
                    "n": "מנהרת " + " ".join(name.split(",")[0].split()[:2]) if light else "מנהרת רכבת מתוכננת", "r": "", "t": name[:80], "m": False, "o": [False, False],
                    "L": round(sum(map(_dist, line, line[1:]))), "w": w, "pl": pl, "note": str(p.get("note") or "")[:400], "ok": True,
                    "p": [[*c, round(a, 1), round(b, 1)] for c, a, b in zip(line, h, up)]})
    return out, plans


class RailPlan(bridgefull.Elements):
    """An empty list while OVER has no such table."""

    def refresh(self, src):
        t, plans = build(self.fetch(), Ground(src))
        d = {"t": t, "plans": plans, "at": int(time.time())}
        self.put(d)
        keep.save(self.kept, d)


DAILY = RailPlan("rail plan tracks", "over_rail_plan_tracks", "railplan-4", None, "RAILPLAN_FILE", "railplan-3")
start, body = DAILY.start, DAILY.body
