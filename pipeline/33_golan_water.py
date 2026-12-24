"""Golan canals and reservoirs for the drainage tool and the plugin golan-water.

python -I pipeline/33_golan_water.py <geojson folder> plugins/data/golan-water.geojson

Source: layers of the Israel Nature and Parks Authority, after the report and map of
"Nahara Ufashtiya" for the Authority (2011), updated by its hydrologist in December 2026;
the Authority approved publishing them, every field (Guy, 2026-12-24). The folder holds
canals, links, reservoirs and facilities .geojson (WGS84).

One file serves both: static/js/drainage.worker.js reads `k` (c canal, l link, r reservoir,
f facility), `id`, `u` (what to do with a canal), `to_id`, `from_id` and `st` (1 = a reservoir where
the flow ends); the other fields are the text of the card. The points of a routed canal are
put in the order of the flow here (the source does not keep it): it ends at the end nearer
the canal or reservoir it leads to.
"""
import json, math, os, sys

USE = {"route": "פעילה", "cross": "חוצה מעל תעלת קשת", "partial": "לא נכללת: רק חלק מהמים עובר כאן",
       "off": "לא נכללת", "unknown": "לא נכללת: תפקידה לא ידוע"}
# out of use by the source ("inactive", "old"): shown, but the flow is not stopped there
IDLE = {"R17", "R27"}
KX, KY = 111320 * math.cos(math.radians(33)), 110900


def read(folder, name):
    with open(os.path.join(folder, name + ".geojson"), encoding="utf-8") as f:
        return json.load(f)["features"]


def rings(g):
    return g["coordinates"] if g["type"] == "Polygon" else [g["coordinates"]]


def dist(p, line):
    """metres from a point to a polyline"""
    best = 1e18
    for a, b in zip(line, line[1:]):
        ax, ay, bx, by = (a[0] - p[0]) * KX, (a[1] - p[1]) * KY, (b[0] - p[0]) * KX, (b[1] - p[1]) * KY
        dx, dy = bx - ax, by - ay
        t = max(0, min(1, -(ax * dx + ay * dy) / ((dx * dx + dy * dy) or 1)))
        best = min(best, math.hypot(ax + t * dx, ay + t * dy))
    return best


def text(*parts):
    out = []
    for p in parts:
        p = str(p or "").strip()
        if p and p not in out:
            out.append(p if p[-1] in ".!?" else p + ".")
    return " ".join(out) or None


def main(folder, dest):
    src = {n: read(folder, n) for n in ("canals", "links", "reservoirs", "facilities")}
    by = {f["properties"]["id"]: f for fs in src.values() for f in fs}
    name = lambda i: by[i]["properties"].get("name_he") or i
    full = lambda i: ("מאגר " if i[0] == "R" and not name(i).startswith("ברכת") else "") + name(i)
    out, flipped = [], []
    for kind, layer in zip("clrf", src):
        for f in src[layer]:
            p, g = f["properties"], f["geometry"]
            i, to = p["id"], p.get("to_id")
            if to and to not in by:
                sys.exit(f"{i}: no {to}")
            c = g["coordinates"]
            if kind == "c" and p["model_use"] == "route":
                ends = [min(dist(e, r) for r in rings(by[to]["geometry"])) for e in (c[0], c[-1])]
                if ends[0] < ends[1]:
                    c = c[::-1]
                    flipped.append(i)
            rnd = lambda v: [round(x, 6) for x in v] if isinstance(v[0], (int, float)) else [rnd(x) for x in v]
            q = {"id": i, "k": kind}
            if kind == "c":
                q |= {"u": p["model_use"], "to_id": to, "name": p.get("name_he"), "kt": p.get("type_src"), "use": USE[p["model_use"]]}
            elif kind == "l":
                q |= {"from_id": p["from_id"], "name": f"{name(p['from_id'])}: חיבור סכמטי", "kt": "קו חיבור ישר, לא התוואי האמיתי", "use": "פעיל"}
            elif kind == "r":
                q |= {"st": 0 if i in IDLE else 1, "name": full(i), "kt": p.get("type_rep"),
                      "use": "לא עוצר את הזרימה: לא בשימוש" if i in IDLE else "עוצר את הזרימה"}
            else:
                q |= {"name": p.get("name_he"), "kt": p.get("type_src"), "use": "לא נכלל, להצגה בלבד"}
            q |= {"to": full(to) if to else None, "water": p.get("water_type"), "vol": p.get("vol_mcm"), "year": p.get("built_year"),
                  "elev": p.get("elev_m"), "basin": p.get("basin_km2"), "len_rep": p.get("len_rep_km"),
                  "len": p.get("len_gis_km") or p.get("len_km"), "out": p.get("outlet"), "river": p.get("river_dn"),
                  "desc": p.get("descr"), "rule": text(p.get("flow_rule"), p.get("main_path") and "רוב המים: " + p["main_path"]),
                  "agree": text(p.get("agree"), p.get("dates") and "תאריך: " + p["dates"]),
                  "perf": text(p.get("perform_01"), p.get("perform_02")), "rec": p.get("recomm"),
                  "note": text(p.get("notes"), p.get("note")), "src": p.get("geom_src")}
            out.append({"type": "Feature", "properties": {k: v for k, v in q.items() if v not in (None, "")},
                        "geometry": {"type": g["type"], "coordinates": rnd(c)}})
    s = json.dumps({"type": "FeatureCollection", "features": out}, ensure_ascii=False, separators=(",", ":")).replace("\u2014", ",").replace("\u2013", "-")
    with open(dest, "w", encoding="utf-8", newline="\n") as f:
        f.write(s)
    print(len(out), "features,", len(s.encode()) // 1024, "KB; turned to the flow:", *flipped)


if __name__ == "__main__":
    main(*sys.argv[1:3])
