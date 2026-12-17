"""CBS settlements as a small static file for the search box (typed search).

The MAPI names (11_mapi_names.py) are mostly nature and sites: many settlements are
missing there (Mitzpe Ramon, Kfar Vradim, Abu Ghosh, Ein Zivan were not found), so a
settlement was found only after Enter, by Nominatim. This adds the official list.

Sources, both CBS files mirrored by OVER:
- "שכבת יישובים נקודתית 2024" (append_cbs_pub_file_ddf6e5c7_e6182f55): one point per
  settlement, Hebrew and English name, settlement code. No Arabic names in it.
- "שכבת יישובים 2021 - נתוני מפקד 2022" (append_cbs_pub_file_15c218fe_32f9f1ee): the
  approximate population by settlement code, used only to rank (a city before a village
  of the same name start).

Output (static/data/settlements.json, served gzipped by the app):
  {"v": 1, "src": ..., "n": [[heb, eng, lng*1e5, lat*1e5, pop], ...]}
eng is in title case ("ELAT" -> "Elat"), pop is a whole number or 0 when unknown.

Usage: python 15_settlements.py out.json
Refresh once a year, when CBS publishes a new point layer (update POINTS).
"""
import os
import json, re, sys, urllib.request

POINTS = "append_cbs_pub_file_ddf6e5c7_e6182f55"
CENSUS = "append_cbs_pub_file_15c218fe_32f9f1ee"
API = "https://www.over.org.il/api/tables/{}/features?limit=5000&offset={}"


def rows(table):
    out, off = [], 0
    while True:
        req = urllib.request.Request(API.format(table, off), headers={"User-Agent": "topo-il pipeline", **({"X-API-Key": os.environ["OVER_API_KEY"]} if os.environ.get("OVER_API_KEY") else {})})
        fs = json.load(urllib.request.urlopen(req, timeout=120))["features"]
        out += fs
        if len(fs) < 5000:
            return out
        off += 5000


def code(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


def title(s):
    s = (s or "").strip()
    if not s:
        return ""
    if s.isupper() or s.islower():
        s = re.sub(r"[A-Za-z]+", lambda m: m.group(0).capitalize(), s.lower())
    return re.sub(r"\s+", " ", s)


def main(out):
    pop = {}
    for f in rows(CENSUS):
        p = f["properties"]
        c, n = code(p.get("SETL_CODE")), code(p.get("pop_approx"))
        if c is not None and n:
            pop[c] = n
    seen, items = set(), []
    for f in rows(POINTS):
        p, g = f["properties"], f.get("geometry")
        heb = re.sub(r"\s+", " ", (p.get("HEB_NAME") or "").strip())
        c = code(p.get("SETL_CODE"))
        if not heb or not g or g.get("type") != "Point" or c in seen:
            continue
        seen.add(c)
        lng, lat = g["coordinates"][:2]
        items.append([heb, title(p.get("ENG_NAME")), round(lng * 1e5), round(lat * 1e5), pop.get(c, 0)])
    items.sort(key=lambda r: -r[4])
    doc = {"v": 1, "src": "הלשכה המרכזית לסטטיסטיקה, שכבת יישובים נקודתית 2024, דרך OVER", "n": items}
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(items)} settlements, {sum(1 for r in items if r[4])} with population -> {out}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "settlements.json")
