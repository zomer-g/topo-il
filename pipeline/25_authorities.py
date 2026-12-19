"""Local authorities with their own population, for per-capita analyses by authority.

Before this, a recipe grouped by authority (join_within the GovMap boundaries) and then joined
CBS settlements by name, so a regional council got the population of a village of the same name
(גזר 400, באר טוביה 1,400). Here every authority gets the sum of the CBS settlements whose point
lies inside its boundary, keyed by the Interior Ministry code (cr_pnim), so the analysis engine
can join by code (source "authorities" in server/analysis.py).

Sources:
- OVER's mirror of GovMap layer 125 "גבולות רשויות מקומיות" (govmap_125_eddf0e6e_53d1b1e3): 410
  polygons, 284 authorities by code (some in several parts), Israel only: the councils of Judea
  and Samaria are not in it, so they are left out.
- static/data/settlements.json (pipeline/15_settlements.py): CBS settlement points with the
  approximate population of the 2022 census.

Output static/data/authorities.json:
  {"v": 1, "src": ..., "cols": [...], "a": [[name, eng, kind, district, code, population,
   settlements, lng, lat], ...]}
lng/lat: the middle of the authority's largest part's extent (a fallback mark; the map draws the
outline itself). Rerun with 15_settlements.py, once a year.

Usage: python -I pipeline/25_authorities.py static/data/authorities.json
"""
import json
import os
import re
import sys
import urllib.request

LAYER = "govmap_125_eddf0e6e_53d1b1e3"
API = "https://www.over.org.il/api/tables/{}/features?limit=5000"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def inside(x, y, ring):
    n, c, j = len(ring), False, len(ring) - 1
    for i in range(n):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-15) + xi:
            c = not c
        j = i
    return c


def in_poly(x, y, poly):
    return inside(x, y, poly[0]) and not any(inside(x, y, h) for h in poly[1:])


KEY = lambda t: re.sub(r"[\"'״׳\-\s()]|יי|וו", "", (t or "").replace("קריית", "קרית"))


def load():
    """{cr_pnim: {name, eng, kind, district, polys, bbox}} from GovMap 125 through OVER."""
    req = urllib.request.Request(API.format(LAYER), headers={"User-Agent": "topo-il pipeline", **(
        {"X-API-Key": os.environ["OVER_API_KEY"]} if os.environ.get("OVER_API_KEY") else {})})
    feats = json.load(urllib.request.urlopen(req, timeout=300))["features"]
    auth = {}
    for f in feats:
        p, g = f["properties"], f.get("geometry") or {}
        code = str(p.get("cr_pnim") or "").split(".")[0].strip()
        if not code or g.get("type") not in ("Polygon", "MultiPolygon"):
            continue
        polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
        a = auth.setdefault(code, {"name": (p.get("muni_heb") or "").strip(), "eng": (p.get("muni_eng") or "").strip(),
                                   "kind": (p.get("sug_muni") or "").strip(), "district": (p.get("machoz") or "").strip(),
                                   "polys": []})
        a["polys"] += polys
    for code, a in auth.items():
        a["code"] = code
        a["bbox"] = [(min(c[0] for c in pl[0]), min(c[1] for c in pl[0]), max(c[0] for c in pl[0]), max(c[1] for c in pl[0])) for pl in a["polys"]]
    return auth


def owner_fn(auth):
    """-> owner(name, lng, lat): the authority of a settlement, or None. A city or local council is
    its own settlement, matched by name first (the CBS point of בסמת טבעון falls just inside קרית
    טבעון's boundary); else the smallest part that holds the point, so an enclave wins."""
    own = {KEY(a["name"]): a for a in auth.values() if a["kind"] in ("עירייה", "מועצה מקומית")}

    def owner(name, x, y):
        if KEY(name) in own:
            return own[KEY(name)]
        hit, best = None, None
        for a in auth.values():
            for b, pl in zip(a["bbox"], a["polys"]):
                if b[0] <= x <= b[2] and b[1] <= y <= b[3] and in_poly(x, y, pl):
                    area = (b[2] - b[0]) * (b[3] - b[1])
                    if best is None or area < best:
                        hit, best = a, area
        return hit
    return owner


def main(out):
    auth = load()
    for a in auth.values():
        a["pop"], a["n"] = 0, 0
    owner = owner_fn(auth)
    s = json.load(open(os.path.join(ROOT, "static/data/settlements.json"), encoding="utf-8"))
    lost = 0
    for name, _, lng, lat, pop in s["n"]:
        hit = owner(name, lng / 1e5, lat / 1e5)
        if hit:
            hit["pop"] += pop or 0
            hit["n"] += 1
        else:
            lost += 1
    rows = []
    for code, a in sorted(auth.items(), key=lambda kv: -kv[1]["pop"]):
        k = max(range(len(a["polys"])), key=lambda i: (a["bbox"][i][2] - a["bbox"][i][0]) * (a["bbox"][i][3] - a["bbox"][i][1]))
        b = a["bbox"][k]
        rows.append([a["name"], a["eng"], a["kind"], a["district"], code, a["pop"], a["n"],
                     round((b[0] + b[2]) / 2, 5), round((b[1] + b[3]) / 2, 5)])
    doc = {"v": 1, "src": "גבולות רשויות מקומיות (GovMap 125, משרד הפנים) ויישובי הלמ\"ס עם אוכלוסיית מפקד 2022, דרך גרסאות לעם",
           "cols": ["name", "eng", "kind", "district", "code", "population", "settlements", "lng", "lat"], "a": rows}
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(rows)} authorities, {sum(r[5] for r in rows):,} people, {lost} settlements outside every authority")


if __name__ == "__main__":
    main(sys.argv[1])
