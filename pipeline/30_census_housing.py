"""Owned and rented homes by CBS 2022 statistical area, for the plugin cbs-own-2022.

The 2022 census layer in OVER ("שכבת אזורים סטטיסטיים 2022 - נתוני מפקד 2022",
append_cbs_pub_file_7a4d3897_38170565, 3,857 areas) has own_pcnt and rent_pcnt, but OVER's map
tiles carry only a layer's first 30 columns, so the map cannot colour it by them (Guy wanted the
areas in reds by the share of households in owned homes, 2026-12-22). This reads the features
through OVER's public /features route, thins the outlines (Douglas-Peucker, --tol degrees, about 16 m by default, points at 4 decimals, to stay under the plugins/data cap of 3 MB) and
writes a small GeoJSON with only what the plugin draws and its card shows:

  t town, a area number (STAT_2022), fn main use, p population (approx.), hh households,
  o % households in owned homes, r % in rented homes, x % other arrangement (100 - o - r).

Areas without a figure (CBS hides small ones) keep the outline with no o / r.

Usage: python -I pipeline/30_census_housing.py plugins/data/cbs-own-2022.geojson [--tol 0.00016] [--cache f.json]
Rerun when OVER loads a newer census layer.
"""
import json
import os
import sys
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
TABLE = "append_cbs_pub_file_7a4d3897_38170565"
FEAT = "https://www.over.org.il/api/tables/{}/features?limit=5000&offset={}"
HDR = {"User-Agent": "topo-il pipeline", **({"X-API-Key": os.environ["OVER_API_KEY"]} if os.environ.get("OVER_API_KEY") else {})}


def dp(pts, tol):
    import importlib
    return importlib.import_module("27_crime_map").dp(pts, tol)


def pull():
    out, off = [], 0
    while True:
        req = urllib.request.Request(FEAT.format(TABLE, off), headers=HDR)
        with urllib.request.urlopen(req, timeout=300) as r:
            fs = json.load(r).get("features") or []
        out += fs
        if len(fs) < 5000:
            return out
        off += 5000


def num(v):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if x == x else None


def ring(r, tol):
    pts = dp([(round(x, 6), round(y, 6)) for x, y, *_ in r], tol)
    out = []
    for x, y in pts:
        q = [round(x, 4), round(y, 4)]
        if not out or q != out[-1]:
            out.append(q)
    return out


def main(out, tol, cache):
    if cache and os.path.exists(cache):
        fs = json.load(open(cache, encoding="utf-8"))["features"]
    else:
        fs = pull()
    rows = []
    for f in fs:
        p, g = f.get("properties") or {}, f.get("geometry")
        if not g:
            continue
        polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        polys = [[ring(r, tol) for r in poly] for poly in polys]
        polys = [poly for poly in polys if poly and len(poly[0]) >= 4]
        if not polys:
            continue
        o, r = num(p.get("own_pcnt")), num(p.get("rent_pcnt"))
        pr = {"t": (p.get("SHEM_YISHUV_HEB") or "").strip(), "a": p.get("STAT_2022"),
              "fn": (p.get("Main_Function_Txt") or "").strip() or None,
              "p": num(p.get("pop_approx")), "hh": num(p.get("hh_total_approx")), "o": o, "r": r,
              "x": round(max(0.0, 100 - o - r), 1) if o is not None and r is not None else None}
        for k in ("p", "hh"):
            if pr[k] is not None:
                pr[k] = int(round(pr[k]))
        for k in ("o", "r"):
            if pr[k] is not None:
                pr[k] = round(pr[k], 1)
        if isinstance(pr["a"], str) and pr["a"].replace(".0", "").isdigit():
            pr["a"] = int(float(pr["a"]))
        rows.append({"type": "Feature", "properties": {k: v for k, v in pr.items() if v not in (None, "")},
                     "geometry": {"type": "MultiPolygon", "coordinates": polys} if len(polys) > 1
                     else {"type": "Polygon", "coordinates": polys[0]}})
    with open(out, "w", encoding="utf-8") as fh:
        json.dump({"type": "FeatureCollection", "features": rows}, fh, ensure_ascii=False, separators=(",", ":"))
    n = sum(1 for x in rows if "o" in x["properties"])
    print(f"{len(rows)} areas, {n} with a figure, {os.path.getsize(out) / 1e6:.2f} MB")


if __name__ == "__main__":
    a = sys.argv[1:]
    tol = float(a[a.index("--tol") + 1]) if "--tol" in a else 0.00016
    cache = a[a.index("--cache") + 1] if "--cache" in a else None
    main(a[0], tol, cache)
