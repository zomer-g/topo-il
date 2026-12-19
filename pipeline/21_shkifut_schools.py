"""Schools of the Ministry of Education's "שקיפות בחינוך" site as a map layer.

Input: OVER's mirror of the site's schools table, one row per school per school year
(table append_shkifut_schools_16e09ec5_7966f353, 2014 on, about 59,000 rows), read through
OVER's public GeoJSON route /api/tables/<t>/features in pages of 5,000 with only the columns
used here. The school's point does not move between years.

Output: plugins/data/shkifut-schools.geojson, one point per school of the latest year in the
table (about 5,750 in 2025), read by plugins/shkifut-schools.json. Each point also carries the
school's pupils in its first year in the table, for the card's trend line.

    python -I pipeline/21_shkifut_schools.py plugins/data/shkifut-schools.geojson [--cache all.json]

Rerun once a year, when OVER's copy gains a new school year (the site adds one each autumn),
and set "updated" in the plugin file.
"""
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

TABLE = "append_shkifut_schools_16e09ec5_7966f353"
API = "https://www.over.org.il/api/tables"
COLS = ["SEMEL_MOSAD", "SHANA_LOAZITH", "שנה עברית", "סטטוס באתר", "SHEM_MOSAD", "MIGZAR_YY",
        "PIKOH_YY", "MAAMAD_MISHPATI", "SUG_CHINUCH", "SHLAVE_CHINUCH_MOSAD_YY", "SHICHVA_AD_SHICHVA",
        "SHEM_RASHUT_YY", "KTOVET_MOSAD", "HAMISHON_TIPUACH", "BANIM", "BANOT",
        "MISPAR_TALMIDIM_BE_KITA", "SACH_KITOT_MOSAD", "ALUT_TALMID", "HARAVOT_BARZEL_IND_TEUR"]
MAX_BYTES = 3 * 1024 * 1024


def pull():
    out, off, lim = [], 0, 5000
    while True:
        q = urllib.parse.urlencode({"bbox": "34,29,36.5,33.5", "columns": ",".join(COLS),
                                    "limit": lim, "offset": off})
        for attempt in range(5):
            try:
                req = urllib.request.Request(f"{API}/{TABLE}/features?{q}",
                                             headers={"User-Agent": "omap-pipeline", **({"X-API-Key": os.environ["OVER_API_KEY"]} if os.environ.get("OVER_API_KEY") else {})})
                d = json.load(urllib.request.urlopen(req, timeout=180))
                break
            except Exception as e:  # noqa: BLE001
                print("retry", off, e, file=sys.stderr)
                time.sleep(15 * (attempt + 1))
        else:
            sys.exit(f"OVER did not answer at offset {off}")
        f = d["features"]
        out += f
        print(f"{off + len(f)} rows", file=sys.stderr)
        if len(f) < d.get("limit", lim) or not f:
            return out
        off += len(f)
        time.sleep(2.5)  # OVER allows 30 requests a minute on this route


def num(s):
    s = str(s or "").strip()
    try:
        return float(s)
    except ValueError:
        return None


def clean(s):
    return re.sub(r"\s+", " ", str(s or "")).strip()


def stream(p):
    """One colour field: the Jewish schools by supervision, the others by sector."""
    m, k = clean(p.get("MIGZAR_YY")), clean(p.get("PIKOH_YY"))
    if m == "יהודי":
        return {"ממלכתי": "m", "ממלכתי דתי": "d", "חרדי": "h"}.get(k, "o")
    return {"ערבי": "a", "בדואי": "b", "דרוזי": "z", "צרקסי": "z"}.get(m, "o")


def main(out, cache=None):
    if cache and os.path.exists(cache):
        rows = json.load(open(cache, encoding="utf-8"))
    else:
        rows = pull()
        if cache:
            json.dump(rows, open(cache, "w", encoding="utf-8"), ensure_ascii=False)
    years = sorted({int(r["properties"]["SHANA_LOAZITH"]) for r in rows
                    if str(r["properties"].get("SHANA_LOAZITH") or "").isdigit()})
    last = years[-1]
    pupils = lambda p: (num(p.get("BANIM")) or 0) + (num(p.get("BANOT")) or 0)  # noqa: E731
    first = {}  # school -> (year, pupils) of its first year in the table
    for r in rows:
        p = r["properties"]
        y = int(p["SHANA_LOAZITH"]) if str(p.get("SHANA_LOAZITH") or "").isdigit() else None
        if y is None or y == last:
            continue
        s = p["SEMEL_MOSAD"]
        if s not in first or y < first[s][0]:
            first[s] = (y, pupils(p))
    feats, done = [], set()
    for r in rows:
        p = r["properties"]
        if p.get("SHANA_LOAZITH") != str(last) or not r.get("geometry"):
            continue
        # OVER's table holds some school-years twice (two loads stacked): 428 of 5,749 in 2025
        if p["SEMEL_MOSAD"] in done:
            continue
        done.add(p["SEMEL_MOSAD"])
        x, y = r["geometry"]["coordinates"]
        n = pupils(p)
        q = {
            "id": clean(p["SEMEL_MOSAD"]),
            "name": clean(p.get("SHEM_MOSAD")),
            "s": stream(p),
            "auth": clean(p.get("SHEM_RASHUT_YY")),
            "addr": clean(p.get("KTOVET_MOSAD")),
            "stage": clean(p.get("SHLAVE_CHINUCH_MOSAD_YY")),
            "gr": clean(p.get("SHICHVA_AD_SHICHVA")),
            "legal": clean(p.get("MAAMAD_MISHPATI")),
            "sp": 1 if clean(p.get("SUG_CHINUCH")) == "מיוחד" else 0,
            "n": int(n),
            "nt": f"{int(n):,}",
            "cls": int(num(p.get("SACH_KITOT_MOSAD")) or 0) or None,
            "avg": num(p.get("MISPAR_TALMIDIM_BE_KITA")),
            "cost": f"{int(num(p.get('ALUT_TALMID')) or 0):,}" if num(p.get("ALUT_TALMID")) else None,
            "tip": clean(p.get("HAMISHON_TIPUACH")),
            "war": clean(p.get("HARAVOT_BARZEL_IND_TEUR")),
            "closed": 1 if clean(p.get("סטטוס באתר")) == "נסגר" else 0,
        }
        if q["war"] == "שאר":
            q["war"] = ""
        f0 = first.get(p["SEMEL_MOSAD"])
        if f0:
            q["was"] = f"{int(f0[1]):,} תלמידים ב-{f0[0]}"
        q = {k: v for k, v in q.items() if v not in ("", None) and (k in ("n",) or v != 0)}
        feats.append({"type": "Feature",
                      "geometry": {"type": "Point", "coordinates": [round(x, 5), round(y, 5)]},
                      "properties": q})
    feats.sort(key=lambda f: -f["properties"]["n"])  # small schools drawn on top
    data = json.dumps({"type": "FeatureCollection", "features": feats}, ensure_ascii=False,
                      separators=(",", ":")).encode("utf-8")
    if len(data) > MAX_BYTES:
        sys.exit(f"{len(data):,} bytes, over the plugin cap of {MAX_BYTES:,}")
    open(out, "wb").write(data)
    print(f"{len(feats)} schools of {last} ({years[0]} to {last} in OVER), {len(data):,} bytes")


if __name__ == "__main__":
    a = sys.argv[1:]
    cache = None
    if "--cache" in a:
        i = a.index("--cache")
        cache = a[i + 1]
        del a[i:i + 2]
    main(a[0], cache)
