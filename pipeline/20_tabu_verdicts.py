"""Verdicts of the Land Registry inspectors (המפקחים על רישום מקרקעין) as a map layer.

Input: OVER's SQL console answer (JSON with "rows") for the query below, run through OVER's SQL
connector (the public /api/tables/sql route needs a sign-in). The register is OVER's scrape of
gov.il's dynamic collector "tabu_search_verdict" (dataset 9628311a); places come from OVER's
parcel table over_re_parcels: by gush and helka ("p"), else by the street address
(over_address_parcel, "a"), else the middle of the gush ("g"). About half the verdicts carry
neither (gush 0 and no street) and are left out.

Output: plugins/data/tabu-verdicts.geojson, one point per verdict, read by plugins/tabu-verdicts.json.

    python -I pipeline/20_tabu_verdicts.py <sql-answer.json> plugins/data/tabu-verdicts.geojson

The query (rerun monthly; the register grows by a few dozen verdicts a month):

with v as (
  select row_number() over () rid, nullif("Data.Block",'') g, nullif("Data.Plot",'') h, "Data.Municipality" m,
    "Data.Street" s, "Data.House" hn, "Data.Office" o, "Data.Supervisor" sup, "Data.FolderNum" f,
    "Data.PsakDinType" t, left("Data.PsakDinDate",10) d, "Data.DocSummary.Description_text" subj,
    "Data.Prosecuters" pr, "Data.Defendants" df,
    substring(attachment_url from '/Documents/Tabu/([^; ]+)') doc
  from idx.tabu_search_verdict_2c31ede5_9628311a),
gh as (select distinct on (v.rid) v.rid, p.lat, p.lon, 'p' how from v join over_re_parcels p
  on g ~ '^[1-9][0-9]*$' and h ~ '^[1-9][0-9]*$' and p.gush = g::int and p.parcel = h::int and p.lat is not null
  order by v.rid, p.gush_suffix),
ad as (select v.rid, p.lat, p.lon, 'a' how from v join over_re_parcels p on p.parcel_key = over_address_parcel(v.m, v.s, v.hn)
  where v.rid not in (select rid from gh) and coalesce(v.s,'')<>'' and p.lat is not null),
gu as (select v.rid, avg(p.lat) lat, avg(p.lon) lon, 'g' how from v join over_re_parcels p on g ~ '^[1-9][0-9]*$' and p.gush = g::int
  where v.rid not in (select rid from gh) and v.rid not in (select rid from ad) and p.lat is not null group by v.rid),
loc as (select * from gh union all select * from ad union all select * from gu)
select round(l.lon::numeric,6) x, round(l.lat::numeric,6) y, l.how, v.g, v.h, v.m, v.s, v.hn, v.o, v.sup, v.f, v.t, v.d,
  v.subj, v.pr, v.df, v.doc
from v join loc l using (rid) order by v.d desc
"""
import json
import re
import sys


def clean(s, n=None):
    s = re.sub(r"\s+", " ", str(s or "")).strip()
    if n and len(s) > n:
        s = s[: n - 1].rsplit(" ", 1)[0] + "…"
    return s


def main(src, out):
    rows = json.load(open(src, encoding="utf-8"))["rows"]
    feats = []
    for r in rows:
        g, h = clean(r["g"]), clean(r["h"])
        addr = " ".join(x for x in (clean(r["s"]), clean(r["hn"])) if x and x != "0")
        p = {
            "type": clean(r["t"]) or "פסק דין",
            "date": clean(r["d"]),
            "year": int(r["d"][:4]) if re.match(r"\d{4}", r["d"] or "") else 0,
            "file": clean(r["f"]),
            "city": clean(r["m"]).replace(" - ", "-"),
            "address": addr,
            "gh": f"{g} / {h}" if g and g != "0" and h and h != "0" else (g if g and g != "0" else ""),
            "office": clean(r["o"]),
            "inspector": clean(r["sup"]),
            "subject": clean(r["subj"], 400),
            "plaintiffs": clean(r["pr"], 160),
            "defendants": clean(r["df"], 160),
            "how": r["how"],
            "doc": clean(r["doc"]),
        }
        p["title"] = f"{p['type']} {p['file']}".strip()
        feats.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [float(r["x"]), float(r["y"])]},
                      "properties": {k: v for k, v in p.items() if v not in ("", None)}})
    fc = {"type": "FeatureCollection", "features": feats}
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        json.dump(fc, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(feats)} verdicts -> {out}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
