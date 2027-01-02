"""Underground railway stations with their halls, shafts, stairs and platforms, as approved plans give them (static/js/stations.js).

Source: OVER's table over_station_elements: a row per piece, its outline, and the height above the sea of its floor and its top at
its two ends, with the sheet it was read from and whether it was read, calculated or assumed by us. Nothing is added here.

Read once a day like the tunnels; STATIONS_FILE points at a local file in the shape of OVER's answer.
"""
import math
import time

from server import bridgefull, keep

KINDS = {"vault", "box", "shaft", "block", "floor", "platform", "escalator", "track"}


def build(features):
    """[{n, planned: not built yet, street, platform: heights above the sea, rail, L: the platforms' length, parts: [{k, n, t: kind, how, note, sheet, pl, p: [[lng, lat]], f, c: floor and top at both ends}]}]."""
    by, plans = {}, {}
    for f in features:
        p, g = f.get("properties") or {}, f.get("geometry") or {}
        try:
            ring = [[round(float(x), 7), round(float(y), 7)] for x, y in g["coordinates"][0]]
            fl, top = [float(p["floor_a"]), float(p["floor_b"])], [float(p["top_a"]), float(p["top_b"])]
            name, part = str(p["station"]), {"k": str(p["part"]), "n": str(p["name"]), "t": p["kind"], "how": p["how"], "note": str(p.get("note") or ""), "sheet": str(p["sheet"]), "pl": str(p["plan"])}
        except (KeyError, TypeError, ValueError, IndexError):
            continue
        if ring[0] == ring[-1]:
            ring.pop()
        if g.get("type") != "Polygon" or part["t"] not in KINDS or part["how"] not in ("read", "calculated", "assumed") or len(ring) < (3 if part["t"] == "floor" else 4) \
                or not all(math.isfinite(v) for v in [*fl, *top, *(c for q in ring for c in q)]):
            continue
        url = str(p.get("url") or "")
        plans[part["pl"]] = {"n": str(p.get("plan_name") or "")[:120], "u": url if url.startswith("https://") else "", "at": str(p.get("approved") or "")}
        by.setdefault(name, []).append({**part, "planned": p.get("status") == "planned", "seq": int(p.get("seq") or 0), "p": ring, "f": fl, "c": top})
    out = []
    for name, parts in by.items():
        parts.sort(key=lambda x: (x["k"], x["seq"]))
        plat = [x for x in parts if x["t"] == "platform"]
        street = [x["c"][0] for x in parts if x["t"] == "block"] or [x["c"][0] for x in parts if x["k"] == "entrance-site"][:1]      # where only the entrances' places are known: the ground at the main one
        if not plat or not street:
            continue
        a, b = plat[0]["p"][0], plat[0]["p"][3]         # along the platform: the first corner of each end
        out.append({"n": name, "planned": all(x["planned"] for x in parts), "street": max(street), "platform": round(sum(sum(x["c"]) for x in plat) / 2 / len(plat), 1), "rail": round(sum(sum(x["f"]) for x in plat) / 2 / len(plat), 1),
                    "L": round(math.hypot((b[0] - a[0]) * 111320 * math.cos(math.radians(a[1])), (b[1] - a[1]) * 110574)),
                    "parts": [{k: v for k, v in x.items() if k not in ("seq", "planned")} for x in parts]})
    return out, plans


class Stations(bridgefull.Elements):
    """An empty list while OVER has no such table."""

    def refresh(self, src):
        t, plans = build(self.fetch())
        d = {"t": t, "plans": plans, "at": int(time.time())}
        self.put(d)
        keep.save(self.kept, d)


DAILY = Stations("stations", "over_station_elements", "stations-3", None, "STATIONS_FILE", "stations-2")
start, body = DAILY.start, DAILY.body
