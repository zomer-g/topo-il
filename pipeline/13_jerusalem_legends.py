"""Legends for the Jerusalem municipality GIS layers in OVER -> static/data/jerusalem-legends.json

The ~130 layers OVER copies from gisviewer.jerusalem.muni.il (ArcGIS MapServer
"BaseLayers", OVER source jerusalem_gis, tables append_jerusalem_gis_layer_*) keep
every attribute and its Hebrew caption, but not the layer's renderer (drawingInfo)
or its coded-value domains. Without them all features of a layer look the same:
"שבילי אופניים קיימים" mixes built paths with paths still in planning.

This script picks one category field per layer (CHOICE, by MapServer layer id),
reads the values and their counts from OVER, and writes a small legend file that
overlayers.js uses to colour the features, draw a legend under the layer's row and
let people hide classes. Status fields get colours by meaning (built, in works,
planned, cancelled); other fields a categorical palette.

OVER's SQL console needs a signed-in account, so the values come from a file:
  python pipeline/13_jerusalem_legends.py --sql > values.sql
  (run values.sql in OVER's SQL console, /data, or its MCP run_sql; save the JSON answer)
  python pipeline/13_jerusalem_legends.py --values values.json [--source DIR]

--source DIR: a folder of the source layers' own JSON (<id>.json, as
.../BaseLayers/MapServer/<id>?f=json answers). Where a file is there, its
uniqueValue renderer (field, values, labels, colours) and coded-value domains win
over the guesses here. The municipality's Akamai front refuses plain scripts, so
these are saved from a browser (or come from OVER once it keeps them).

Catalogue and geo-info are read from OVER's public API (cached in <out>.work).
Rerun when OVER adds Jerusalem layers or their values change.
"""
from __future__ import annotations

import argparse
import colorsys
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

API = os.environ.get("OVER_API", "https://www.over.org.il/api")
OUT = os.path.join(os.path.dirname(__file__), "..", "static", "data", "jerusalem-legends.json")
MAX_CLASSES = 12      # more values than this: the commonest 11, then "אחר"

# MapServer layer id -> the field to colour by. Status fields first, then a type
# that a reader of the map would want told apart. Layers left out keep one colour.
CHOICE: dict[int, str] = {
    14: "status",                         # שבילי אופניים קיימים (built / works / planning)
    2120: "type",                         # רשת שבילי אופניים - תוכנית אסטרטגית
    227: "See_Type_description",          # הסדרי חניה לאורך כביש (curb colour)
    89: "migzar", 86: "migzar", 88: "migzar", 87: "migzar", 3: "migzar", 85: "migzar",
    60: "type",                           # התחדשות עירונית תכניות בהתהוות
    2070: "yeud",                         # שטחים ירוקים מתאר 2000
    97: "status", 171: "status",          # קווי רכבת קלה
    245: "kupa",                          # קופות חולים
    215: "nafa",                          # אזורי גננות
    2090: "type",                         # מדיניות בניה קווי ר"קל
    67: "women_men",                      # מקוואות
    16: "SITE_TYPE",                      # גדרות וחזיתות לשימור
    1: "status",                          # רשימת השימור העירונית
    175: "status",                        # גינות כלבים
    591535: "station_type",               # תחנות ניטור
    82: "type",                           # מבני חברה ופנאי
    106: "LAYER",                         # אזורי תמ"א 38
    62: "type",                           # התחדשות עירונית תכניות מאושרות - יעודי קרקע
    310: "type_name",                     # תמ"א 1 קווי
    169: "sug",                           # תכניות אב ומתאר שכונתיות
    76: "type_teur",                      # מרכזי ספורט ופנאי
    165: "STATUS",                        # ייעודי קרקע ממשרד הפנים
    23: "Status",                         # רחובות בעיר העתיקה
    218: "Religion_Stat_Txt",             # אזורים סטטיסטיים 2011
    186: "TYPE_NAME",                     # תממ 1_30 - מגבלות
    236: "type",                          # מוריה מבני חינוך
    3100: "Status_description",           # פענוחי אכיפה ארצית לעבירות בניה
    173: "ReasonTitl",                    # עצים מיוחדים
    591520: "ptor",                       # היטל השבחה
    43: "TEXT", 44: "TEXT",               # תקן חנייה
    250: "Status_1",                      # שמורות טבע וגנים לאומיים
    181: "status",                        # תצ"ר עירייה
    63: "status",                         # התחדשות עירונית תמ"א 38
    2: "type_teur",                       # מוסדות ומבנים ציבוריים
    9: "SquareTypeDescription",           # ככרות
    232: "statusTeur",                    # היתרי חפירה בתוקף
    13: "SUG",                            # מנהלים קהילתיים
    300: "type_name",                     # תמ"א 1 פוליגונאלי
    237: "project_type",                  # פרויקטים בהתהוות - חברת מוריה
    280: "status",                        # מונומנטים
    2130: "sug_kli_description",          # כלי אצירה - מיחזור
    61: "type",                           # התחדשות עירונית תכניות מאושרות - גבולות
    93: "sug_dereh",                      # ימי טיאוט
    2100: "merchav",                      # אזורי רישוי עסקים
    8: "TEXT",                            # צמתים מרומזרים
    239: "company",                       # מערכות השקיה בקרי מחשוב
    52: "YK_TYPE",                        # בינוי מתאר 2000
    53: "YK_TYPE",                        # תכנית מתאר 2000
    187: "TYPE_NAME",                     # תממ 1_30 - ייעודי קרקע
    207: "TYPE_NAME",                     # תממ 1_30 קווי
    210: "TYPE_NAME",                     # תממ 1_30 נקודתי
    78: "facility",                       # מתקני ספורט
}

# Captions that OVER has wrong for the chosen field (its captions are shifted by one
# field in that layer): the legend and the card show these instead.
CAPTION: dict[int, str] = {
    1: "סטטוס",                           # רשימת השימור העירונית: OVER says "מספר תיק"
}

# Category fields that hold bare codes, with no caption for them in OVER (the
# source's coded-value domain or renderer labels were not kept). They are not
# coloured until OVER keeps the labels; listed for the report.
CODES_ONLY: dict[int, str] = {
    14: "codeStatus",                     # שבילי אופניים קיימים (the text is in "status")
    183: "status_num",                    # התחדשות עירונית פינוי בינוי, 1..7
    101: "Status",                        # גינות קהילתיות, 1..4
    161: "STATUS",                        # תב"ע ממשרד הפנים, 8400052 and such (MAVAT status codes)
    200: "ROAD_STAT",                     # תמ"א 3 - דרכים, 1..9
    221: "Sign_Type",                     # תחנות עגינה לדו גלגלי, 0..2
    34: "SitePreservationLevel",          # טבע עירוני - אתרים, 1..5
    11: "MainFeatureLocationType",        # טבע עירוני - מופעים, 1..2
    3100: "Status_tipul",                 # פענוחי אכיפה (the text is in Status_description)
    94: "kli_code",                       # כלי אצירה - אשפה (capacities)
}

# Status words by meaning: (regex, colour, dashed line, order). Checked in order.
STATUS_KINDS = [
    (r"בוטל|מבוטל|לא פעיל|נדחה|דחיית|נגנז|הוסר|הוצא מ|מושהה|הוקפא", "#9e9e9e", True, 4),
    (r"ביצוע|בבני|בעבודה|בהקמה|לקראת|תחילת|מכרז|בהתהוות|בטיפול|בתהליך|בהליך|הפקדה|הופקד|נפתח|פתיחת|מחדש|בקשה|התקבלו|נקלט|לא סופי",
     "#ef8a17", True, 2),
    (r"תכנון|מתוכנן|עתיד|מוצע|הצעה|רעיוני|יעד", "#7b61c9", True, 3),
    (r"קיים|קיימת|פעיל|מאושר|אושר|אישור|מוכרז|בתוקף|תקף|תקפה|הושלם|הושלמה|גמור|נבנה|בנוי|מבוצע|בוצע|הופק|כשרה|פורסמה|נקבעו|סופי",
     "#1a9850", False, 1),
]
# Values that are colour names (curb paint): drawn in that colour.
COLOR_WORDS = [(r"כחול לבן", "#1f5fbf"), (r"אדום לבן", "#d7301f"), (r"אפור", "#7a7a7a"),
               (r"^לבן$", "#e8e8e8"), (r"ללא אבן שפה", "#c9a26b"), (r"פח כתום", "#f28c28")]
STATUS_FIELD = re.compile(r"status|stat|maamad|סטטוס|מצב", re.I)
PALETTE = ["#1f77b4", "#ff7f0e", "#2ca02c", "#d62728", "#9467bd", "#8c564b",
           "#e377c2", "#17becf", "#bcbd22", "#393b79", "#ad494a", "#637939"]
OTHER = "#8a8a8a"


def get_json(url: str, tries: int = 6):
    for a in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "topo-il pipeline", **({"X-API-Key": os.environ["OVER_API_KEY"]} if os.environ.get("OVER_API_KEY") else {})}), timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code != 429 or a == tries - 1:
                raise
            time.sleep(int(e.headers.get("Retry-After") or 10) + 1)


def layers(work: str) -> list[dict]:
    """Jerusalem GIS entries of OVER's catalogue, each with its geo-info (cached)."""
    os.makedirs(work, exist_ok=True)
    cat = get_json(f"{API}/tables/geo/layers")["layers"]
    out = []
    for l in cat:
        if l.get("org") != "jerusalem-municipality" and not l["id"].startswith("append_jerusalem_gis_"):
            continue
        p = os.path.join(work, l["id"] + ".json")
        if not os.path.exists(p):
            d = get_json(f"{API}/tables/{l['id']}/geo-info")
            with open(p, "w", encoding="utf-8") as f:
                json.dump(d, f, ensure_ascii=False)
            time.sleep(1.2)            # OVER rate-limits geo-info
        with open(p, encoding="utf-8") as f:
            d = json.load(f)
        m = re.search(r"/MapServer/(\d+)", d.get("url") or l.get("url") or "")
        d["layer"] = int(m.group(1)) if m else None
        out.append(d)
    return out


def sql(ls: list[dict]) -> str:
    parts = []
    for d in ls:
        f = CHOICE.get(d["layer"])
        if not f or f not in (d.get("props") or []):
            continue
        q = f'"{f}"'
        parts.append(f"SELECT '{d['id']}' t, {q}::text v, count(*) n FROM current.\"{d['id']}\" GROUP BY 2")
    # one row per table, values as [[v, n], ...], so the answer stays small
    return ("SELECT t, json_agg(json_build_array(v, n) ORDER BY n DESC) a FROM (\n"
            + "\nUNION ALL\n".join(parts) + "\n) x GROUP BY t ORDER BY t")


def status_kind(v: str):
    for i, (rx, col, dash, order) in enumerate(STATUS_KINDS):
        if re.search(rx, v):
            return col, dash, order
    return None


def shade(hex_: str, k: int) -> str:
    """The k-th variant of a colour (darker / lighter), for several values of one kind."""
    if k == 0:
        return hex_
    r, g, b = (int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5))
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    l = max(0.2, min(0.8, l + (0.13 if k % 2 else -0.13) * ((k + 1) // 2)))
    r, g, b = colorsys.hls_to_rgb(h, l, s)
    return "#%02x%02x%02x" % (round(r * 255), round(g * 255), round(b * 255))


def from_source(meta: dict) -> dict | None:
    """The source's own uniqueValue renderer as a legend, or None."""
    r = ((meta.get("drawingInfo") or {}).get("renderer")) or {}
    if r.get("type") != "uniqueValue" or not r.get("field1") or r.get("field2"):
        return None
    doms = {f["name"]: {str(c["code"]): c["name"] for c in (f.get("domain") or {}).get("codedValues") or []}
            for f in meta.get("fields") or [] if (f.get("domain") or {}).get("type") == "codedValue"}
    cls = []
    for u in r.get("uniqueValueInfos") or []:
        sym = u.get("symbol") or {}
        c = sym.get("color") or (sym.get("outline") or {}).get("color")
        col = "#%02x%02x%02x" % tuple(c[:3]) if c else OTHER
        dash = (sym.get("style") or "").startswith("esriSLSDash") or (sym.get("style") or "") == "esriSLSDot"
        cls.append({"v": str(u.get("value")), "l": u.get("label") or str(u.get("value")), "c": col, **({"d": 1} if dash else {})})
    return {"f": r["field1"], "src": 1, "c": cls, "dom": doms.get(r["field1"]) or None}


def build(ls: list[dict], values: dict[str, list[tuple[str, int]]], source: str | None) -> dict:
    out = {}
    for d in ls:
        meta = None
        if source and d["layer"] is not None:
            p = os.path.join(source, f"{d['layer']}.json")
            if os.path.exists(p):
                with open(p, encoding="utf-8") as f:
                    meta = json.load(f)
        lg = from_source(meta) if meta else None
        if lg and lg["f"] not in (d.get("props") or []):
            print(f"  {d['layer']}: the source renderer's field {lg['f']} is not in OVER", file=sys.stderr)
            lg = None
        vals = values.get(d["id"]) or []
        if lg:
            counts = dict(vals) if CHOICE.get(d["layer"]) == lg["f"] else {}
            for c in lg["c"]:
                if c["v"] in counts:
                    c["n"] = counts[c["v"]]
            out[d["id"]] = {"layer": d["layer"], "f": lg["f"], "src": 1, "c": lg["c"]}
            continue
        f = CHOICE.get(d["layer"])
        blank = sum(n for v, n in vals if v is None or not str(v).strip() or v in ("None", "null"))
        vals = [(v, n) for v, n in vals if v is not None and str(v).strip() and v not in ("None", "null")]
        if not f or len(vals) < 2:
            continue
        vals.sort(key=lambda x: -x[1])
        rest = blank
        if len(vals) > MAX_CLASSES:
            rest += sum(n for _, n in vals[MAX_CLASSES - 1:])
            vals = vals[:MAX_CLASSES - 1]
        named = [next((c for rx, c in COLOR_WORDS if re.search(rx, v)), None) for v, _ in vals]
        cls = []
        status = bool(STATUS_FIELD.search(f)) or (d.get("labels") or {}).get(f, "") in ("סטטוס", "מעמד")
        kinds = [status_kind(v) for v, _ in vals] if status else []
        if status and sum(1 for k in kinds if k) >= max(2, len(vals) // 2):
            seen: dict[str, int] = {}
            for (v, n), k in zip(vals, kinds):
                col, dash, order = k or (OTHER, False, 5)
                i = seen.get(col, 0)
                seen[col] = i + 1
                cls.append({"v": v, "l": v, "c": shade(col, i), "n": n, **({"d": 1} if dash else {}), "o": order})
            cls.sort(key=lambda c: (c.pop("o"), -c["n"]))
            kind = "status"
        else:
            free = [c for c in PALETTE if c not in named]
            for i, (v, n) in enumerate(vals):
                cls.append({"v": v, "l": v.strip(), "c": named[i] or free[i % len(free)], "n": n})
            kind = "type"
        # values that differ only by spaces share one class (v becomes a list)
        merged: dict[str, dict] = {}
        for c in cls:
            m = merged.get(c["l"])
            if m:
                m["v"] = (m["v"] if isinstance(m["v"], list) else [m["v"]]) + [c["v"]]
                m["n"] += c["n"]
            else:
                merged[c["l"]] = c
        cls = list(merged.values())
        e = {"layer": d["layer"], "f": f, "k": kind, "c": cls}
        if d["layer"] in CAPTION:
            e["cap"] = CAPTION[d["layer"]]
        elif not (d.get("labels") or {}).get(f):          # no Hebrew caption in OVER
            e["cap"] = "סטטוס" if kind == "status" else "סוג"
        if rest:
            e["other"] = {"c": OTHER, "n": rest, "l": "ללא ערך" if rest == blank else "אחר"}
        out[d["id"]] = e
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--sql", action="store_true", help="print the value-count SQL and stop")
    ap.add_argument("--values", help="JSON answer of that SQL (rows of t, v, n)")
    ap.add_argument("--source", help="folder of the source layers' JSON (<id>.json)")
    ap.add_argument("--out", default=OUT)
    a = ap.parse_args()
    ls = layers(a.out + ".work")
    if a.sql:
        sys.stdout.reconfigure(encoding="utf-8")
        print(sql(ls))
        return
    if not a.values:
        ap.error("--values is needed (or --sql)")
    with open(a.values, encoding="utf-8") as f:
        raw = json.load(f)
    rows = raw.get("rows", raw) if isinstance(raw, dict) else raw
    values: dict[str, list] = {}
    for r in rows:
        a_ = r["a"] if isinstance(r["a"], list) else json.loads(r["a"])
        values[r["t"]] = [(v, int(n)) for v, n in a_]
    out = build(ls, values, a.source)
    doc = {"about": "Legends for OVER's Jerusalem municipality GIS layers (pipeline/13_jerusalem_legends.py). "
                    "Per table: f field, cap caption when OVER's is wrong, k status|type, c classes {v value, l label, c colour, n count, d dashed}, other.",
           "made": time.strftime("%Y-%m-%d"), "layers": out}
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(out)} of {len(ls)} layers with a legend -> {a.out}")


if __name__ == "__main__":
    main()
