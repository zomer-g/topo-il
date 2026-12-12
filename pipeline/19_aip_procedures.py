"""Instrument procedures of the Israeli AIP for the takeoff and landing simulator (static/js/airsim.js).

Source: the AIP Israel (פמ"ת) of the Civil Aviation Authority of Israel, one PDF of the whole
publication (the copy read on 2026-12-12 has 628 pages; AIRAC AMDT 002/2026). Each procedure
has a chart page and, for RNAV procedures, a coding table page (waypoint, path terminator,
course, distance, altitude and speed limits, coordinates).

What this script does:
  1. Reads every "<lat> <lon> <ident>" triple in the aerodrome pages (AD 2 LLHA, LLBG, LLER)
     into a fix dictionary. Fixes repeat across tables with the same coordinates.
  2. Parses the RNAV departure tables (SID) into legs automatically (names per page below).
  3. Takes the approaches, the conventional departures (defined by radials, no table) and
     Haifa's arrival from the hand-written lists below, read from the charts and tables
     (docs: ~/.claude/skills/aip-approach-charts/llbg-cards.md and ller-llha-cards.md).
  4. Renders each chart page to static/aip/<chart>.webp.
  5. Writes static/aip/procedures.json.

Leg format (see airsim.js): {"pd": path terminator, "fix": ident, "min"/"max"/"at": feet,
"spd": max knots, "crs": magnetic course, "true": true course, "turn": "L"/"R", "fo": fly-over,
"ctr": RF arc centre}. Synthetic fixes (a radial and distance from a VOR, a point along a
runway's centreline) carry names like "RAM/R002/4.2" and are made here.

Usage: python -I pipeline/19_aip_procedures.py <aip.pdf> [--no-images]
Rerun with the new PDF after each AIRAC amendment and check the page numbers in CHARTS.
"""
import json, math, os, re, sys

import pymupdf

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
OUT = os.path.join(ROOT, "static", "aip")
VAR = 5.0          # magnetic variation, degrees east (all three aerodromes' charts: VAR 5°E)
NM = 1852.0

# ---------------------------------------------------------------- the PDF
sys.stdout.reconfigure(encoding="utf-8")
pdf = pymupdf.open(sys.argv[1])
IMAGES = "--no-images" not in sys.argv


def text(n):
    return " ".join(pdf[n - 1].get_text().split())


def dms(d, m, s):
    return int(d) + int(m) / 60 + float(s) / 3600


# ---------------------------------------------------------------- 1. fixes
LAT = r"(\d{2})\s*[°º]\s*(\d{1,2})\s*['’]\s*([\d.]+)\s*(?:\"|”|'')?\s*N"
LON = r"0?(\d{2,3})\s*[°º]\s*(\d{1,2})\s*['’]\s*([\d.]+)\s*(?:\"|”|'')?\s*E"
FIXRX = re.compile(LAT + r"\s*" + LON + r"\s+([A-Z][A-Z0-9]{1,5})\b")
NOT_FIX = {"AIP", "CAA", "ATIS", "LEGEND", "REMARK", "JORDAN", "RWY", "IF", "FAF", "FAP", "BGN", "RAM", "INS", "ZFR"}
fixes = {}
for n in range(430, len(pdf) + 1):
    for m in FIXRX.finditer(text(n)):
        k = m[7]
        if k in NOT_FIX or (re.fullmatch(r"[A-Z]{1,2}\d+[A-Z]?", k) and not k.startswith(("BG", "ER"))):   # parking stands (V12, EH4A...)
            continue
        fixes.setdefault(k, (round(dms(m[4], m[5], m[6]), 6), round(dms(m[1], m[2], m[3]), 6)))

# navaids and points the tables give in another layout (checked on the charts)
fixes.update({
    "BGN": (dms(34, 52, 31.3), dms(32, 0, 47.2)),     # BEN GURION VOR/DME 113.5
    "RAM": (dms(35, 1, 13.9), dms(29, 45, 11.1)),     # EILAT RAMON DVOR/DME 113.85
    "BG999": (dms(34, 53, 10.0), dms(32, 5, 4.6)),    # RF centre, RNP Y RWY 21
    "LL26FAP": (dms(35, 4, 59.1), dms(32, 2, 47.9)),  # ILS RWY 26 FAP (9.9 DME BA)
    "ER19IF": (dms(35, 4, 18.5), dms(29, 55, 59.1)),  # ILS RWY 19 IF (11.7 DME RB)
    "ER19FAF": (dms(35, 2, 56.5), dms(29, 51, 7.0)),  # ILS RWY 19 FAF (6.7 DME RB)
    "ER01FAF": (dms(34, 59, 0.4), dms(29, 37, 16.1)), # ILS RWY 01 FAF (5.6 DME RC)
    "BG301": (dms(35, 2, 6.0), dms(32, 3, 0.9)),      # RNP Z RWY 30 table lists the ident first
    "ROMIE": (dms(35, 2, 0.7), dms(31, 57, 18.5)),
    "BG005": (dms(34, 58, 40.2), dms(31, 57, 23.3)),
    "YARON": (dms(34, 57, 36.9), dms(29, 32, 4.1)),
    "NURIT": (dms(35, 3, 57.0), dms(30, 4, 10.0)),
    "GALIM": (dms(34, 58, 0), dms(32, 50, 0)),
})

# ---------------------------------------------------------------- runways (AD 2.12)
# threshold, true bearing, length (m), threshold elevation (ft)
RWY = {
    "LLBG": {
        "03": ((dms(34, 53, 9.89), dms(31, 59, 46.38)), 28.98, 2772, 134),
        "21": ((dms(34, 54, 0.81), dms(32, 1, 5.25)), 208.98, 2772, 134),
        "08": ((dms(34, 51, 39.14), dms(32, 0, 46.29)), 80.00, 4062, 97),
        "26": ((dms(34, 53, 33.88), dms(32, 1, 3.83)), 260.00, 4062, 124),
        "12": ((dms(34, 52, 0.56), dms(32, 0, 51.14)), 121.40, 3112, 102),
        "30": ((dms(34, 53, 39.12), dms(31, 59, 59.88)), 301.40, 3112, 130),
    },
    "LLER": {
        "01": ((dms(35, 0, 34.77), dms(29, 42, 41.03)), 13.72, 3600, 252),
        "19": ((dms(35, 1, 6.55), dms(29, 44, 34.61)), 193.72, 3600, 272),
    },
    "LLHA": {
        "15": ((dms(35, 2, 29.26), dms(32, 48, 55.55)), 159.80, 1318, 26),
        "33": ((dms(35, 2, 44.14), dms(32, 48, 21.41)), 339.80, 1318, 16),
    },
}
AIRPORTS = {
    "LLBG": {"name": 'נתב"ג', "full": "TEL-AVIV / BEN-GURION (LLBG)", "elev": 134,
             "freq": "ATIS 132.50 · APP 120.50 · TWR 134.60"},
    "LLER": {"name": "רמון", "full": "EILAT / ILAN & ASAF RAMON (LLER)", "elev": 288,
             "freq": "ATIS 132.55 · ACC 120.90 · TWR 119.00"},
    "LLHA": {"name": "חיפה", "full": "HAIFA (LLHA)", "elev": 28,
             "freq": "ATIS 135.40 · ACC 121.40 · TWR 133.00"},
}


def move(p, brg_true, dist_m):
    """Point dist_m from p (lng, lat) on a true bearing (spherical)."""
    R = 6371008.8
    la1, lo1, b = math.radians(p[1]), math.radians(p[0]), math.radians(brg_true)
    d = dist_m / R
    la2 = math.asin(math.sin(la1) * math.cos(d) + math.cos(la1) * math.sin(d) * math.cos(b))
    lo2 = lo1 + math.atan2(math.sin(b) * math.sin(d) * math.cos(la1), math.cos(d) - math.sin(la1) * math.sin(la2))
    return (round(math.degrees(lo2), 6), round(math.degrees(la2), 6))


def rd(vor, radial_mag, nm):
    """A synthetic fix: radial (magnetic) and DME distance from a VOR."""
    k = f"{vor}/R{radial_mag:03d}/{nm}"
    fixes[k] = move(fixes[vor], radial_mag + VAR, nm * NM)
    return k


def toward(a, b, nm):
    """A synthetic fix nm from fix a towards fix b."""
    pa, pb = fixes[a], fixes[b]
    y = math.radians(pb[1] - pa[1])
    x = math.radians(pb[0] - pa[0]) * math.cos(math.radians(pa[1]))
    k = f"{a}>{b}/{nm}"
    fixes[k] = move(pa, math.degrees(math.atan2(x, y)), nm * NM)
    return k


def final_fix(ap, rwy, nm):
    """A synthetic fix on the extended centreline, nm before the threshold."""
    thr, brg, *_ = RWY[ap][rwy]
    k = f"{ap}{rwy}/{nm}"
    fixes[k] = move(thr, brg + 180, nm * NM)
    return k


# ---------------------------------------------------------------- 2. RNAV departure tables
HDR = re.compile(r"Remarks Speed \(Kts\) Altitude \(ft\) Turn Direction Distance \(NM\) Course/ ?Track M° \(T°\) "
                 r"Fly-? ?[Oo]ver Latitude Longitude Waypoint Identi(?:ﬁ|fi)er Path Descriptor \(Recommended\) "
                 r"Navigation Speci(?:ﬁ|fi)cation", re.I)
ROWRX = re.compile(r"(.*?)\b(IF|TF|CF|DF|CA|FM|HM|RF) (RNAV ?-?1|RNAV5|RNP APCH)\b")
COORD = re.compile(LAT + r"\s*" + LON + r"\s+([A-Z][A-Z0-9]{1,5})\s*$")


def parse_row(chunk, pd):
    s = chunk.replace("–", "-").strip()
    leg = {"pd": pd}
    m = COORD.search(s)
    if m:
        leg["fix"] = m[7]
        s = s[:m.start()]
    fo = re.search(r"\s(Y|-)\s*$", s)
    if fo:
        if fo[1] == "Y":
            leg["fo"] = 1
        s = s[:fo.start()]
    c = re.search(r"(\d{3}) \((\d{3}\.\d)\)\s*$", s)
    if c:
        leg["crs"], leg["true"] = int(c[1]), float(c[2])
        s = s[:c.start()]
    dm = re.search(r"\s(\d{1,2}\.\d)\s*$", s)
    if dm:
        s = s[:dm.start()]
    t = re.search(r"\s([LR])\s*$", " " + s)
    if t:
        leg["turn"] = t[1]
        s = (" " + s)[:t.start()]
    for sign, num in re.findall(r"([+@-])\s?(\d{1,2} \d{3}|\d{3,5}|FL ?\d{3})", s):
        v = int(num.replace(" ", "")[2:]) * 100 if num.startswith("FL") else int(num.replace(" ", ""))
        if sign == "-" and v < 400 and " " not in num:
            leg["spd"] = v
        elif sign == "+":
            leg["min"] = v
        elif sign == "-":
            leg["max"] = v
        else:
            leg["at"] = v
    return leg


def table_blocks(n):
    """The leg lists of one coding-table page, in page order."""
    parts = HDR.split(text(n))
    if len(parts) < 2:
        parts = re.split(r"\| ?", text(n))
    out = []
    for blk in parts[1:]:
        out.append([parse_row(m[1], m[2]) for m in ROWRX.finditer(blk)])
    return out


# (table page, chart page, chart id, [(name, runway), ...] in the order the tables stand)
SID_TABLES = [
    ("LLBG", 500, 499, "SID-12-26-30-1", [("PIDET 1E", "26"), ("RIPUD 1E", "26"), ("PIDET 1F", "30"), ("RIPUD 1F", "30"), ("PIDET 2C", "12")]),
    ("LLBG", 504, 503, "SID-08-1", [("SUVAS 1B", "08"), ("SALAM 4B", "08"), ("TOMAL 4B", "08")]),
    ("LLBG", 505, 503, "SID-08-1", [("MERVA 2B", "08"), ("DAFNA 1B", "08")]),
    ("LLBG", 508, 507, "SID-08-2", [("RAPIV 1B", "08"), ("IVONA 1B", "08"), ("TALMI 1B", "08"), ("SIGGA 1B", "08")]),
    ("LLBG", 510, 509, "SID-12-1", [("SUVAS 2C", "12"), ("SALAM 5C", "12"), ("TOMAL 5C", "12")]),
    ("LLBG", 511, 509, "SID-12-1", [("MERVA 3C", "12"), ("DAFNA 2C", "12")]),
    ("LLBG", 514, 513, "SID-26-1", [("SUVAS 1E", "26"), ("SALAM 4E", "26"), ("TOMAL 4E", "26")]),
    ("LLBG", 515, 513, "SID-26-1", [("MERVA 2E", "26"), ("DAFNA 1E", "26")]),
    ("LLBG", 518, 517, "SID-30-1", [("SUVAS 1F", "30"), ("SALAM 4F", "30"), ("TOMAL 4F", "30")]),
    ("LLBG", 519, 517, "SID-30-1", [("MERVA 2F", "30"), ("DAFNA 1F", "30")]),
    ("LLBG", 522, 521, "SID-03-08-12-21", [("SUVAS 1G", "21"), ("NAT 1D", "12"), ("NAT 1B", "08"), ("NAT 1A", "03")]),
    ("LLER", 600, 599, "SID-01NF", [("NURIT 1F", "01")]),
    ("LLER", 606, 605, "SID-19NJ", [("NURIT 1J", "19")]),
]

procs = []
charts = {}   # chart id -> page


def chart(ap, cid, page):
    key = f"{ap}-{cid}".lower()
    charts[key] = page
    return key


for ap, tpage, cpage, cid, names in SID_TABLES:
    blocks = table_blocks(tpage)
    assert len(blocks) == len(names), (tpage, len(blocks), names)
    for (name, rwy), legs in zip(names, blocks):
        assert legs and all("fix" in l or l["pd"] == "CA" for l in legs), (name, legs)
        procs.append({"ap": ap, "kind": "sid", "name": name, "rwy": rwy, "legs": legs,
                      "chart": chart(ap, cid, cpage), "table": tpage})

# departures without a table (conventional, flown on radials): from the charts
procs += [
    {"ap": "LLBG", "kind": "sid", "name": "ORLEV 1C", "rwy": "12", "chart": chart("LLBG", "SID-12-26-30-2", 501), "conv": 1,
     "legs": [{"pd": "CA", "crs": 116, "true": 121.4, "min": 1500}, {"pd": "TF", "fix": rd("BGN", 116, 4.6)},
              {"pd": "DF", "fix": "BGN", "turn": "R", "spd": 190}, {"pd": "TF", "fix": rd("BGN", 269, 7.0), "min": 3000},
              {"pd": "TF", "fix": "ORLEV", "min": 5000, "max": 8000}]},
    {"ap": "LLBG", "kind": "sid", "name": "ORLEV 1E", "rwy": "26", "chart": chart("LLBG", "SID-12-26-30-2", 501), "conv": 1,
     "legs": [{"pd": "CA", "crs": 255, "true": 260.0, "min": 600}, {"pd": "TF", "fix": rd("BGN", 269, 7.0), "min": 3000},
              {"pd": "TF", "fix": "ORLEV", "min": 5000, "max": 8000}]},
    {"ap": "LLBG", "kind": "sid", "name": "ORLEV 1F", "rwy": "30", "chart": chart("LLBG", "SID-12-26-30-2", 501), "conv": 1,
     "legs": [{"pd": "CA", "crs": 296, "true": 301.4, "min": 600}, {"pd": "TF", "fix": rd("BGN", 269, 7.0), "turn": "L", "min": 3000},
              {"pd": "TF", "fix": "ORLEV", "min": 5000, "max": 8000}]},
    {"ap": "LLER", "kind": "sid", "name": "NURIT 1K", "rwy": "19", "chart": chart("LLER", "SID-19NK", 601), "table": 602,
     "legs": [{"pd": "CA", "crs": 189, "true": 193.7, "min": 2000}, {"pd": "DF", "fix": "ESHEL", "turn": "R", "spd": 180, "min": 7000},
              {"pd": "TF", "fix": "RASAF", "turn": "L", "min": 7000}, {"pd": "TF", "fix": "NURIT", "min": 7000}]},
    {"ap": "LLER", "kind": "sid", "name": "NURIT 2H", "rwy": "01", "chart": chart("LLER", "SID-01NH", 603), "conv": 1,
     "legs": [{"pd": "CA", "crs": 9, "true": 13.7, "min": 800}, {"pd": "TF", "fix": rd("RAM", 2, 4.2), "turn": "L", "max": 4000},
              {"pd": "TF", "fix": rd("RAM", 2, 8.4), "min": 3200}, {"pd": "TF", "fix": "NURIT", "min": 5000}]},
    {"ap": "LLER", "kind": "sid", "name": "NURIT 1M", "rwy": "19", "chart": chart("LLER", "SID-19NM", 607), "conv": 1, "cat": "ABC",
     "legs": [{"pd": "CA", "crs": 188, "true": 193.0, "min": 2000}, {"pd": "DF", "fix": "RAM", "turn": "R", "spd": 180},
              {"pd": "TF", "fix": rd("RAM", 2, 4.1), "min": 7000}, {"pd": "TF", "fix": "NURIT", "min": 7000}]},
    {"ap": "LLER", "kind": "sid", "name": "NURIT 1N", "rwy": "19", "chart": chart("LLER", "SID-19NN", 609), "conv": 1,
     "legs": [{"pd": "CA", "crs": 188, "true": 193.0, "min": 2300}, {"pd": "DF", "fix": "RAM", "turn": "R", "spd": 220},
              {"pd": "TF", "fix": rd("RAM", 2, 4.1), "min": 7000}, {"pd": "TF", "fix": "NURIT", "min": 7000}]},
]
# climb targets: the departure's last altitude, or the chart's initial climb
for p in procs:
    tops = [l.get("at") or l.get("min") or 0 for l in p["legs"]]
    p["top"] = max(tops + [5000])
TOPS = {"ORLEV 1C": 5000, "ORLEV 1E": 4000, "ORLEV 1F": 4000, "NURIT 2H": 5000, "NURIT 1M": 8000, "NURIT 1N": 8000}
for p in procs:
    if p["name"] in TOPS:
        p["top"] = TOPS[p["name"]]


# ---------------------------------------------------------------- 3. approaches (from the charts)
def L(fix, alt=None, spd=None, pd="TF", **kw):
    """One leg to a fix; alt is the altitude flown there (the chart's figure)."""
    leg = {"pd": pd, "fix": fix}
    if alt is not None:
        leg["alt"] = alt
    if spd:
        leg["spd"] = spd
    leg.update(kw)
    return leg


MA_BG_12 = [L("BG002", pd="CF", min=1000, spd=190, fo=1), L("BG065", pd="CF", turn="R", min=3000, max=4000, spd=190),
            {"pd": "FM", "fix": "BG065", "true": 301.3}]
MA_BG_26 = [{"pd": "CA", "crs": 255, "true": 260.0, "min": 600, "spd": 220},
            L("BG070", pd="CF", turn="R", min=3000, max=4000, spd=220), {"pd": "FM", "fix": "BG070", "true": 275.0}]
MA_BG_30 = [{"pd": "CA", "crs": 296, "true": 301.3, "min": 700, "spd": 185},
            L("BG050", pd="DF", turn="L", min=3000, max=4000, spd=220), {"pd": "FM", "fix": "BG050", "true": 275.4}]
MA_BG_21 = [{"pd": "CA", "crs": 204, "true": 208.9, "min": 1000, "spd": 190},
            L("GEMDA", pd="DF", turn="L", at=5000, spd=190), {"pd": "HM", "fix": "GEMDA"}]
MA_BG_08 = [L("BG810", pd="CF", fo=1), L("NOGAH", pd="DF", turn="R", min=3000, spd=190),
            L("BG065", pd="CF", min=5000), {"pd": "FM", "fix": "BG065", "true": 305.0}]

ARR_BG_26 = [L("TADOV", 5000), L("HADAS", 5000), L("RABIN", 4000, 210), L("GINTU", 3800, 185), L("LASRI", 3400, 185)]
ARR_BG_GODED = [L("GODED", 5000, 230), L("BG123", 3000)]

# each approach: name, runway, chart id and page, entry routes (from the IAF to the IF),
# common legs to the final approach fix, the final (FAF, angle, RDH), OCA(H) per category
# A-D, missed approach legs and its climb altitude, and a short note
APPROACHES = [
    ("LLBG", "ILS RWY 12", "12", "IAC-12ILS", 541, 542,
     {"GODED": ARR_BG_GODED + [L("BG122", 2500)]}, [], ("BG121", 2500, 3.0, 54),
     [(300, 197)] * 4, MA_BG_12, 4000, "ILS: LOC 110.3 BG, GP 3.0°"),
    ("LLBG", "LOC RWY 12", "12", "IAC-12LOC", 547, 548,
     {"GODED": ARR_BG_GODED}, [], ("BG121", 2500, 3.0, 50),
     [(700, 597)] * 4, MA_BG_12, 4000, "LOC בלי GP: ירידה רציפה בשיפוע 5.2%"),
    ("LLBG", "RNP RWY 12", "12", "IAC-12RNP", 553, 554,
     {"GODED": ARR_BG_GODED}, [], ("BG121", 2500, 3.0, 50),
     [(610, 510)] * 4, MA_BG_12, 4000, "LNAV/VNAV"),
    ("LLBG", "ILS RWY 26", "26", "IAC-26ILS", 543, 544,
     {"TADOV": ARR_BG_26}, [], ("LL26FAP", 3400, 3.0, 50),
     [(270, 146), (282, 158), (290, 166), (300, 176)], MA_BG_26, 4000, "ILS: LOC 108.7 BA, GP 3.0°"),
    ("LLBG", "RNP RWY 26", "26", "IAC-26RNP", 557, 558,
     {"TADOV": ARR_BG_26}, [], ("BG07E", 2500, 3.0, 50),
     [(390, 270), (400, 280), (420, 300), (450, 330)], MA_BG_26, 4000, "LNAV/VNAV"),
    ("LLBG", "ILS RWY 30", "30", "IAC-30ILS", 545, 546,
     {"BG304": [L("BG304", 6000), L("BG303", 6000), L("BG302", 6000), L("BG301", 6000), L("GITAY", 5000),
                L("SHIRA", 4000), L("ROSSO", 4000, 185)],
      "LIMKO": [L("LIMKO", 5000, 220), L("REBDO", 5000, 220), L("GAVRI", 4000, 220), L("HILEL", 4000, 185),
                L("MAZAL", 3700, 185)]},
     [L("MOSHE", 3700, 185)], (final_fix("LLBG", "30", 8.7), 3200, 3.2, 49),
     [(321, 191), (333, 203), (341, 211), (352, 222)], MA_BG_30, 4000, "ILS: LOC 111.90 BD, GP 3.2°"),
    ("LLBG", "RNP X RWY 30", "30", "IAC-30RNPX", 559, 560,
     {"LIMKO": [L("LIMKO", 5000, 220), L("REBDO", 5000), L("GAVRI", 2500, 185), L("BG075", 2100, 185)]}, [],
     ("BG040", 1700, 3.2, 50), [(680, 550)] * 4, MA_BG_30, 4000, "LNAV"),
    ("LLBG", "RNP Z RWY 30", "30", "IAC-30RNPZ", 561, 562,
     {"BG304": [L("BG304", 6000), L("BG303", 6000), L("BG302", 5000), L("BG301", 4000), L("ROMIE", 2400, 185)]}, [],
     ("BG005", 1800, 3.2, 50), [(680, 550)] * 4, MA_BG_30, 4000, "LNAV"),
    ("LLBG", "LOC RWY 21", "21", "IAC-21LOC", 549, 550,
     {"TADOV": [L("TADOV", 5000), L("BETYO", 4000, 230), L("HADAS", 2600, 185)],
      "GINTU": [L("GINTU", 6000), L("RABIN", 4000, 220), L("DEMOV", 2600, 185)]},
     [L("GALGA", 2600)], ("BG074", 2600, 3.1, 50), [(870, 736)] * 4, MA_BG_21, 5000, "LOC 109.7 BN, ירידה ב-5.4%"),
    ("LLBG", "RNP Y RWY 21", "21", "IAC-21RNPY", 555, 556,
     {"TADOV": [L("TADOV", 5000), L("VATAT", 3500, 210)],
      "GINTU": [L("GINTU", 6000), L("RABIN", 4000), L("OFFIK", 3500), L("VATAT", 3500, 210)]},
     [L("NAMIM", 2500, 185), L("BG217", 1200, 185)], ("BG216", 1200, 3.0, 50, {"pd": "RF", "ctr": "BG999", "turn": "R"}),
     [(400, 270), (410, 280), (420, 290), (430, 300)], MA_BG_21, 5000, "פנייה ברדיוס קבוע (RF) לפני הסופי"),
    ("LLBG", "RNP RWY 08", "08", "IAC-08RNP", 551, 552,
     {"TAPUZ": [L("TAPUZ", 3000), L("BG800", 2400)]}, [], ("BG71W", 2400, 3.0, 50),
     [(530, 440), (540, 450), (550, 460), (550, 460)], MA_BG_08, 5000, "LNAV/VNAV"),
    ("LLER", "ILS RWY 01", "01", "IAC-01ILS", 615, 616,
     {"RAM": [L("RAM", 6000), L(rd("RAM", 197, 4.5), 4500), L(rd("RAM", 197, 13.4), 3300, 185)]},
     [L("YARON", 3300, 185, pd="CF", crs=9, true=13.7)], ("ER01FAF", 2100, 3.0, 50),
     [(426, 174), (438, 186), (446, 194), (456, 204)],
     [{"pd": "CA", "crs": 9, "true": 13.7, "min": 1000}, L(rd("RAM", 9, 7.9), min=3400, max=5000),
      L("NURIT", at=5000), {"pd": "HM", "fix": "NURIT"}], 5000, "ILS: LOC 108.70 RC. יציאה דרומה על רדיאל של RAM ופנייה חזרה (base turn)"),
    ("LLER", "ILS RWY 19", "19", "IAC-19ILS", 617, 618,
     {"NURIT": [L("NURIT", 5000, 220), L(toward("NURIT", "ER19IF", 3.1), 4000)]}, [L("ER19IF", 3500)],
     ("ER19FAF", 2500, 3.0, 49), [(426, 154), (438, 166), (446, 174), (457, 185)],
     [{"pd": "CA", "crs": 189, "true": 193.7, "min": 1000}, L(rd("RAM", 189, 12.4)),
      L(rd("RAM", 206, 7.0), turn="R", spd=185), L("RAM", min=5500), L(rd("RAM", 2, 4.1), min=7000),
      L("NURIT", at=8000), {"pd": "HM", "fix": "NURIT"}], 8000, "ILS: LOC 110.50 RB"),
    ("LLER", "RNP RWY 01", "01", "IAC-01RNP", 619, 620,
     {"ADIVI": [L("ADIVI", 6000, 230), L("ER122", 4000, 220), L("ER123", 3700, 185), L("ER124", 3400, 185)]}, [],
     ("ER125", 2400, 3.0, 50), [(640, 390), (640, 390), (640, 390), (670, 420)],
     [L("ER126", pd="TF"), L("ER127", turn="L", min=3400, max=5000), L("NURIT", at=5000), {"pd": "HM", "fix": "NURIT"}],
     5000, "LNAV/VNAV. פנייה בצורת U מעל אילת"),
    ("LLER", "RNP RWY 19", "19", "IAC-19RNP", 621, 622,
     {"NURIT": [L("NURIT", 5000, 220), L("ER193", 4000), L("ER192", 3600)]}, [],
     ("ER191", 2500, 3.0, 50), [(640, 370), (650, 380), (670, 400), (690, 420)],
     [L("ER923", pd="CF"), L("ESHEL", pd="DF", turn="R", min=7000, spd=185), L("NURIT", at=8000), {"pd": "HM", "fix": "NURIT"}],
     8000, "LNAV/VNAV"),
    ("LLER", "ADIVI RNAV VISUAL RWY 01", "01", "VAC-01-1", 623, 624,
     {"ESHEL": [L("ESHEL", 6000, 220), L("DUBIT", 5000), L("ADIVI", 4600), L("LIRAZ", 3200, 160)]}, [],
     ("ELDAD", 1900, None, 50), None,
     [L("ER127", min=3400, max=4000), L("NURIT", at=5000), {"pd": "HM", "fix": "NURIT"}], 5000,
     "גישת ראייה במסלול RNAV קבוע. דורשת אישור מראש"),
    ("LLER", "NURIT RNAV VISUAL RWY 19", "19", "VAC-19-1", 625, 626,
     {"NURIT": [L("NURIT", 5000, 220), L("ER015", 4000), L("ER012", 3500), L("ER007", 2500)]}, [],
     ("YANIV", 1900, 3.0, 50), None,
     [L("ER923", min=3000), L("ADIVI", pd="DF", turn="R", min=5000, spd=185), L("ESHEL", min=7000),
      L("NURIT", at=8000), {"pd": "HM", "fix": "NURIT"}], 8000, "גישת ראייה במסלול RNAV קבוע"),
]
for (ap, name, rwy, cid, page, table, branches, common, final, oca, missed, ma_top, note) in APPROACHES:
    faf, faf_alt, angle, rdh, *fx = final
    p = {"ap": ap, "kind": "app", "name": name, "rwy": rwy, "chart": chart(ap, cid, page),
         "branches": [{"name": k, "legs": v} for k, v in branches.items()],
         "legs": common + [dict({"pd": "TF", "fix": faf, "alt": faf_alt, "faf": 1}, **(fx[0] if fx else {}))],
         "final": {"angle": angle, "rdh": rdh}, "missed": missed, "top": ma_top, "note": note}
    if table:
        p["table"] = table
    if oca:
        p["oca"] = oca
    if name.endswith("VISUAL RWY 01") or name.endswith("VISUAL RWY 19"):
        p["visual"] = 1
    procs.append(p)

# Haifa: the STAR to GALIM, then (VFR, not a published path) the visual circuit to either runway
# as drawn on the Visual Circuit Chart: circuit east of the runway at 1 000 ft.
def circuit(rwy):
    thr, brg, length, elev = RWY["LLHA"][rwy]
    side = 90 if rwy == "33" else -90          # the circuit lies east of the runway
    other = RWY["LLHA"]["15" if rwy == "33" else "33"][0]
    k = {}
    k["dw1"] = move(move(other, brg, 1200), brg + side, 1500)       # downwind start, abeam the far end
    k["dw2"] = move(move(thr, brg + 180, 2400), brg + side, 1500)   # end of downwind, turn to base
    k["base"] = move(move(thr, brg + 180, 3600), brg + side, 300)   # end of base, turn to final about 2 NM out
    names = {}
    for n, v in k.items():
        names[n] = f"LLHA{rwy}/{n}"
        fixes[names[n]] = (round(v[0], 6), round(v[1], 6))
    return names


for rwy in ("33", "15"):
    c = circuit(rwy)
    procs.append({
        "ap": "LLHA", "kind": "app", "id": f"llha-app-galim1a-{rwy}", "name": f"מעגל ראייה למסלול {rwy} (דרך GALIM 1A)", "rwy": rwy,
        "chart": chart("LLHA", "STAR-1", 454), "chart2": chart("LLHA", "VCC-1", 456), "table": 455, "visual": 1,
        "branches": [{"name": "MERVA", "legs": [L("MERVA", 6000), L("ZAHAV", 3000, 230), L("GALIM", 3000, 200)]}],
        "legs": [L(c["dw1"], 1500, 160), L(c["dw2"], 1000, 140), L(c["base"], 800, 130, faf=1)],
        "final": {"angle": 3.0, "rdh": 50}, "missed": [L(c["dw1"], min=1000), L("GALIM", at=3000)], "top": 1500,
        "note": "STAR מכשירי עד GALIM. משם טיסה ראייה, והמעגל מצויר כאן משוער לפי תרשים המעגל (VCC), לא נוהל מפורסם"})

# ---------------------------------------------------------------- 4. ids, used fixes, chart dates
used, missing = set(), set()
for p in procs:
    p["id"] = p.get("id") or (p["ap"] + "-" + p["kind"] + "-" + re.sub(r"[^A-Za-z0-9]+", "", p["name"].split(" + ")[0]) + "-" + p["rwy"]).lower()
    for seq in [p["legs"], p.get("missed", [])] + [b["legs"] for b in p.get("branches", [])]:
        for l in seq:
            for k in ("fix", "ctr"):
                if k in l:
                    if l[k] not in fixes:
                        missing.add((p["name"], l[k]))
                    used.add(l[k])
assert not missing, sorted(missing)
ids = [p["id"] for p in procs]
assert len(ids) == len(set(ids)), [i for i in ids if ids.count(i) > 1]

chart_info = {}
for key, page in charts.items():
    t = text(page)
    dates = re.findall(r"\b(\d{2}) ?-?(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) ?-?(\d{2,4})\b", t)
    title = re.search(r"AD 2 LL[A-Z]{2} [A-Z]{2,4}-[A-Z0-9-]*[A-Z0-9]", t)
    d = max(dates, key=lambda x: (int(x[2][-2:]), "JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC".index(x[1]), int(x[0]))) if dates else None
    chart_info[key] = {"page": page, "img": f"/static/aip/{key}.webp",
                       "date": f"{d[0]} {d[1]} 20{d[2][-2:]}" if d else None,
                       "title": title[0].strip() if title else key.upper()}
    if IMAGES:
        os.makedirs(OUT, exist_ok=True)
        pg = pdf[page - 1]
        z = 1240 / pg.rect.width
        pix = pg.get_pixmap(matrix=pymupdf.Matrix(z, z))
        from PIL import Image
        Image.frombytes("RGB", (pix.width, pix.height), pix.samples).save(os.path.join(OUT, key + ".webp"), "WEBP", quality=72, method=6)

out = {
    "v": 1,
    "src": "AIP Israel, Civil Aviation Authority of Israel (CAAI), AIRAC AMDT 002/2026, read 2026-12-12",
    "var": VAR,
    "airports": {k: dict(v, rwy={r: {"thr": list(x[0]), "brg": x[1], "len": x[2], "elev": x[3]} for r, x in RWY[k].items()})
                 for k, v in AIRPORTS.items()},
    "fixes": {k: [round(fixes[k][0], 6), round(fixes[k][1], 6)] for k in sorted(used)},
    "charts": chart_info,
    "procs": procs,
}
os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, "procedures.json"), "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
print(len(procs), "procedures,", len(used), "fixes,", len(charts), "charts")
for p in procs:
    print(f'  {p["id"]:32} {p["name"]}')
