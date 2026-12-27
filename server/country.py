"""Which authority, settlement and planning committee a point is in, and which system keeps that committee's permit archive.

The outlines are server/authorities-geo.json (pipeline/building_models_map/country.py), the archives server/archives.json,
written by hand. Read on the first question, about 80,000 points in memory. Nothing here goes to the browser: it has only
static/data/country-cells.json, which says when to show the button.
"""
import functools, json, math, os, re

BASE = os.path.dirname(os.path.abspath(__file__))
SYSTEMS = {"complot": "קומפלוט", "bartech": "בר טכנולוגיה", "own": "מערכת של העירייה", "unknown": "לא ידוע"}


def fold(s):
    """One spelling for a name: no quotes, dashes or brackets, קריית as קרית, single yod and vav."""
    s = re.sub(r"\(.*?\)", " ", str(s or ""))
    s = re.sub(r"[\"'`׳״]", "", s)
    return " ".join(re.sub(r"[-־–,./]", " ", s).replace("יי", "י").replace("וו", "ו").split())


@functools.lru_cache(1)
def _geo():
    with open(os.path.join(BASE, "authorities-geo.json"), encoding="utf-8") as f:
        d = json.load(f)
    areas = []
    for a, town, polys in d["areas"]:
        for p in polys:
            rings = []
            for r in p:
                x = y = 0
                out = []
                for i in range(0, len(r), 2):
                    x, y = x + r[i], y + r[i + 1]
                    out.append((x, y))
                rings.append(out)
            xs, ys = [q[0] for q in rings[0]], [q[1] for q in rings[0]]
            areas.append((min(xs), min(ys), max(xs), max(ys), a, town, rings))
    return d["auth"], areas, d["towns"]


@functools.lru_cache(1)
def _archives():
    with open(os.path.join(BASE, "archives.json"), encoding="utf-8") as f:
        return {c["name"]: c for c in json.load(f)["committees"]}


def _ring(x, y, r):
    s = False
    for (ax, ay), (bx, by) in zip(r, r[1:]):
        if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
            s = not s
    return s


def _area(x, y):
    hits = [t for t in _geo()[1] if t[0] <= x <= t[2] and t[1] <= y <= t[3] and _ring(x, y, t[6][0]) and not any(_ring(x, y, h) for h in t[6][1:])]
    return next((t for t in hits if _geo()[0][t[4]][1]), hits[0] if hits else None)      # an authority before a piece that is in none


def at(p):
    """{auth, akind, town, plan} of [lng, lat], or None when it is in no area of ours: at sea, or past the border.
    `auth` is "" in the few areas that belong to no authority; then `town` names the area."""
    try:
        x, y = p[0] * 1e5, p[1] * 1e5
        if not (math.isfinite(x) and math.isfinite(y)):
            return None
    except (TypeError, IndexError):
        return None
    # the outlines are thinned, so between two neighbours a strip of some metres may be in neither
    t = _area(x, y) or next((t for t in (_area(x + dx, y + dy) for dx, dy in ((40, 0), (-40, 0), (0, 40), (0, -40), (28, 28), (-28, 28), (28, -28), (-28, -28))) if t), None)
    if not t:
        return None
    name, kind, plan = _geo()[0][t[4]]
    if not kind:
        return {"auth": "", "akind": "", "town": name, "plan": plan or ""}
    town = t[5] or ""
    if not town and kind == "מועצה אזורית":
        near = min((q for q in _geo()[2] if q[3] == t[4]), key=lambda q: math.hypot((q[1] - x) * .85, q[2] - y), default=None)
        if near and math.hypot((near[1] - x) * .94, (near[2] - y) * 1.109) <= 2500:      # metres
            town = near[0]
    return {"auth": name, "akind": kind, "town": "" if fold(town) == fold(name) else town, "plan": plan or ""}


def archive(plan):
    """The row of a committee: {committee, system, name, sure, url, site, note}. An unknown one says so."""
    c = _archives().get(plan) or {"system": "unknown"}
    return {"committee": plan or "", "system": c["system"], "name": SYSTEMS[c["system"]], "sure": c.get("how") == "seen",
            "url": c.get("url") or "", "site": c.get("site"), "note": c.get("note") or ""}
