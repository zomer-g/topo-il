"""Gush (land registry block) index for the search box: gush number -> area and place.

The search box finds a parcel by gush and helka through OVER's nadlan endpoint
(/api/nadlan/parcel/{g}/{h}?geometry=true), but OVER has no lookup by gush alone. This
file answers "where is gush N" in the browser, so the map can fly there at once; the
outline itself is then read from OVER's tiles-free features endpoint with that bbox.

Source: MAPI "גושים shape" (data.gov.il israel_mapping_center/subgushallshape, open
government licence), mirrored by OVER as append_subgushallshape_aa29e909; one row per
sub-gush (37,389 rows).

Output (static/data/gush-index.json, served gzipped by the app):
  {"v": 1, "src": ..., "loc": [place names], "g": [[gush, w, s, e, n, loc], ...]}
w/s/e/n are the bbox of all the gush's sub-gushes in degrees * 1e4 (about 10 m, rounded
outwards), loc is an index into "loc": the locality, else the regional council, else (when
the mirror lost the name to an encoding slip) the nearest CBS settlement from
static/data/settlements.json.
Rows are sorted by gush.

Usage: python -I 18_gush_index.py out.json [raw.json]
raw.json caches the fetched features (read when it exists). Refresh yearly.
"""
import json, math, os, re, sys, urllib.request

TABLE = "append_subgushallshape_aa29e909"
API = ("https://www.over.org.il/api/tables/{}/features?limit=5000&offset={}"
       "&columns=GUSH_NUM,GUSH_SUFFI,LOCALITY_N,REG_MUN_NA")


def rows():
    out, off = [], 0
    while True:
        req = urllib.request.Request(API.format(TABLE, off), headers={"User-Agent": "topo-il pipeline", **({"X-API-Key": os.environ["OVER_API_KEY"]} if os.environ.get("OVER_API_KEY") else {})})
        fs = json.load(urllib.request.urlopen(req, timeout=180))["features"]
        out += fs
        print(f"  {len(out)} rows", flush=True)
        if len(fs) < 5000:
            return out
        off += 5000


def num(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


def coords(g):
    t, c = g["type"], g["coordinates"]
    if t == "Polygon":
        c = [c]
    for poly in c:
        for ring in poly:
            yield from ring


def clean(s):
    s = re.sub(r"\s+", " ", (s or "").strip())
    # about 45% of the mirrored names lost their Hebrew to an encoding slip (U+FFFD)
    return "" if s in ("", "0", "None", "null") or "Fffd" in s else s


def nearest(settl, x, y):
    k = math.cos(math.radians(y))
    best = min(settl, key=lambda r: ((r[2] / 1e5 - x) * k) ** 2 + (r[3] / 1e5 - y) ** 2)
    return best[0]


def main(out, raw=None):
    if raw and os.path.exists(raw):
        feats = json.load(open(raw, encoding="utf-8"))
    else:
        feats = rows()
        if raw:
            json.dump(feats, open(raw, "w", encoding="utf-8"), ensure_ascii=False)
    box, place = {}, {}
    for f in feats:
        p, g = f["properties"], f.get("geometry")
        n = num(p.get("GUSH_NUM"))
        if not n or not g:
            continue
        xs, ys = zip(*((x, y) for x, y, *_ in coords(g)))
        b = box.get(n)
        bb = (min(xs), min(ys), max(xs), max(ys))
        box[n] = bb if not b else (min(b[0], bb[0]), min(b[1], bb[1]), max(b[2], bb[2]), max(b[3], bb[3]))
        name = clean(p.get("LOCALITY_N")) or clean(p.get("REG_MUN_NA"))
        if name:
            place.setdefault(n, {}).setdefault(name, 0)
            place[n][name] += 1
    here = os.path.dirname(os.path.abspath(__file__))
    settl = json.load(open(os.path.join(here, "..", "static", "data", "settlements.json"), encoding="utf-8"))["n"]
    locs, li, items = [], {}, []
    for n in sorted(box):
        w, s, e, nn = box[n]
        names = place.get(n)
        best = max(names, key=names.get) if names else nearest(settl, (w + e) / 2, (s + nn) / 2)
        if best not in li:
            li[best] = len(locs)
            locs.append(best)
        items.append([n, math.floor(w * 1e4), math.floor(s * 1e4), math.ceil(e * 1e4), math.ceil(nn * 1e4), li[best]])
    doc = {"v": 1, "src": "המרכז למיפוי ישראל, שכבת גושים, דרך OVER", "loc": locs, "g": items}
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(feats)} rows, {len(items)} gushim, {len(locs)} places -> {out}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "gush-index.json", sys.argv[2] if len(sys.argv) > 2 else None)
