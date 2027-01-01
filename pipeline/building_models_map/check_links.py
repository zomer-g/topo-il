"""Do the building models meet the bridges, tunnels and planned tracks the map draws? (Guy, 2027-01-01: the Chords Bridge was drawn
twice, its model from the permit and the deck of the bridges layer three metres over it.)

    python -X utf8 -I pipeline/building_models_map/check_links.py [ids...] [--site https://omap.org.il] [--files <folder>] [--all]

Goes over the models in server/private/building-models*.json and every line with heights that the site serves, and lists where
a line runs through a model or close over one, 10 metres or more of it:
  twice     a bridge or a raised track lies on the model: the same thing is drawn by both. Its heights have to come from the same plan
            (rows in OVER's over_road_plan_levels with the model's file number); then the site draws the track on the model alone.
  through   a tunnel passes inside the model's masses.
  roof      a road or track lies on the roof of a basement, as streets over car parks do: right, and told only with --all. A road well under
            that roof is `twice` or `through`: our ground there is older than the building, and the plan of the yard tells the street's height.
  joined    the two are tied already (`md`): how far apart they are, which should be centimetres.
Ends with code 1 when something is twice or through, or joined by more than half a metre. Heights are metres above the sea, without
the map's exaggeration. A finding is to be looked at, not a verdict: our ground and heights are estimates where no plan tells them.
Standard library only, so that it runs anywhere.
"""
import argparse
import glob
import gzip
import json
import math
import os
import sys
import urllib.request

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
HERE = [os.path.join(ROOT, "server", "private"), os.path.join(ROOT, "static", "data")]      # the second: the public copy of the site
OVER, LONG = 4.5, 10        # metres over a mass that still count as lying on it; metres of a line before it is told


def get(site, path):
    r = urllib.request.Request(f"{site}/api/{path}", headers={"User-Agent": "Mozilla/5.0", "Accept-Encoding": "gzip"})
    try:
        with urllib.request.urlopen(r, timeout=50) as a:
            b = a.read()
    except OSError as e:
        sys.exit(f"{path}: {e}")
    return json.loads(gzip.decompress(b) if b[:2] == b"\x1f\x8b" else b)


def inside(x, y, ring):
    hit = False
    for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1]):
        if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
            hit = not hit
    return hit


def lines(site):
    b = get(site, "bridges?v=5")
    if not b.get("at"):
        print("note: the site is still reckoning its bridges; these are the ones before")
    yield from (("bridge", t, t["p"]) for t in b["t"] if t.get("ok"))
    yield from (("raised", t, t["p"]) for t in b.get("side") or [])
    yield from (("tunnel", t, t["p"]) for t in get(site, "tunnels?v=5")["t"] if t.get("ok"))
    yield from (("planned", t, t["p"]) for t in get(site, "rail-plan?v=1")["t"])


def steps(p, every=4):
    for a, b in zip(p, p[1:]):
        L = math.hypot((b[0] - a[0]) * 111320 * math.cos(math.radians(a[1])), (b[1] - a[1]) * 110574)
        n = max(1, round(L / every))
        for i in range(n):
            f = (i + .5) / n
            yield [a[k] + (b[k] - a[k]) * f for k in range(3)], L / n


def main():
    a = argparse.ArgumentParser()
    a.add_argument("ids", nargs="*")
    a.add_argument("--site", default="https://omap.org.il")
    a.add_argument("--files", default=next((d for d in HERE if glob.glob(os.path.join(d, "building-models*.json"))), HERE[0]))
    a.add_argument("--all", action="store_true", help="also what is joined well")
    a = a.parse_args()
    grid, n = {}, 0
    for path in glob.glob(os.path.join(a.files, "building-models*.json")):
        d = json.load(open(path, encoding="utf8"))
        for m in d["m"] if isinstance(d, dict) else d:
            if a.ids and m["id"] not in a.ids or not m.get("f") or m.get("zero") is None:
                continue
            n += 1
            kx, far = 111320 * math.cos(math.radians(m["at"][1])), max(math.hypot(*p) for f in m["f"] for p in f["r"][0])
            m["k"] = kx
            for i in range(math.floor((m["at"][0] - far / kx) * 500), math.floor((m["at"][0] + far / kx) * 500) + 1):
                for j in range(math.floor((m["at"][1] - far / 110574) * 500), math.floor((m["at"][1] + far / 110574) * 500) + 1):
                    grid.setdefault((i, j), []).append(m)
    found = {}
    for kind, t, p in lines(a.site):
        for (lng, lat, h), L in steps(p):
            for m in grid.get((math.floor(lng * 500), math.floor(lat * 500)), ()):
                x, y, z = (lng - m["at"][0]) * m["k"], (lat - m["at"][1]) * 110574, h - m["zero"]
                under = [f for f in m["f"] if f["b"] - .5 < z < f["t"] + OVER and inside(x, y, f["r"][0]) and not any(inside(x, y, r) for r in f["r"][1:])]
                here = [f for f in m["f"] if inside(x, y, f["r"][0])] if under and all(f["k"] == "basement" for f in under) else []
                roof = max((f["t"] for f in here if f["k"] == "basement"), default=None)
                if roof is not None and -1.2 < z - roof < 1.5 and t.get("md") != m["id"]:
                    e = found.setdefault((m["id"], "roof", str(t.get("id", "")), t.get("n") or t.get("c") or t["k"]), {"m": m, "L": 0, "d": [], "md": False})
                    e["L"] += L
                    e["d"].append(z - roof)
                    continue
                deck = [f for f in under if f["t"] < z + 2.5]           # not what stands over the road: a mast, a roof
                mass = [f for f in under if f["t"] > z]
                if kind in ("tunnel", "planned") and not mass or kind in ("bridge", "raised") and not (deck or mass):
                    continue
                e = found.setdefault((m["id"], kind, str(t.get("id", "")), t.get("n") or t.get("c") or t["k"]), {"m": m, "L": 0, "d": [], "md": t.get("md") == m["id"]})
                e["L"] += L
                top = z + (t.get("mo", 0) if e["md"] else 0)            # what is tied is drawn on the model's own surface
                e["d"].append(top - max((f["t"] for f in deck), default=top))
    bad = 0
    for (mid, kind, tid, name), e in sorted(found.items()):
        if e["L"] < LONG:
            continue
        d = sorted(e["d"])
        low, mid_, high = d[len(d) // 20], d[len(d) // 2], d[-1 - len(d) // 20]
        word = "roof" if kind == "roof" else "through" if kind in ("tunnel", "planned") else "twice" if not e["md"] else "joined"
        wrong = word in ("twice", "through") or word == "joined" and max(abs(low), abs(high)) > .5
        bad += wrong
        if wrong or a.all:
            print(f"{word:8} {mid:24} {e['m']['name'][:40]:40} {kind} {tid} {name}: {e['L']:.0f} m, over the model by {low:.1f} / {mid_:.1f} / {high:.1f} m")
    print(f"{n} models, {bad} to look at")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
