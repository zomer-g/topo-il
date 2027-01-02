"""The light rail of Jerusalem and of Gush Dan for static/js/lightrail.js -> static/data/light-rail.json.

python -I -X utf8 pipeline/35_light_rail.py static/data/light-rail.json --cache <dir> [--fetch]

Lines and stations
  Jerusalem   the municipality's GIS through OVER (future network, which also holds the lines in use)
  Gush Dan    the Ministry of Transport's lrt_line and lrt_stat (data.gov.il) through OVER
  both        OpenStreetMap (ODbL): which part is in a tunnel, the public name of a station in use, and the place of the
              eastern half of the Purple Line, where the ministry's drawing is some 20 m off the track
State of every part: the table PARTS below, set by hand from the sources in SOURCES. Nothing is guessed from the geometry.
  r running (this line carries passengers here)   b being built   p planned
Whether a line runs at all is checked against the ministry's own timetable (GTFS routes.txt): a route there that PARTS does
not call running, or the other way round, stops the build.

Lines that share a track are brought onto one geometry ("edges", each with the lines on it), so that the map can draw them
side by side. u: 1 on an edge in a tunnel, 2 where the end of the tunnel is not published and is drawn by the stations.
The output holds OpenStreetMap data, so the file itself is under ODbL 1.0.
"""
import csv, datetime, io, json, math, os, sys, time, urllib.parse, urllib.request, zipfile

OVER = "https://www.over.org.il/api/tables/%s/features?limit=2500"
T = {"jl": "append_jerusalem_gis_layer_f9812e17_14ceb59c", "js": "append_jerusalem_gis_layer_faa041d8_f292af8e",
     "tl": "append_lrt_line_2c1dcc6b", "ts": "append_lrt_stat_b4aacea3_b2ca8ac5"}
GTFS = "https://gtfs.mot.gov.il/gtfsfiles/israel-public-transportation.zip"
BOX = "(31.5,34.6,32.4,35.4)"
OSM_Q = ('[out:json][timeout:55];(way["railway"~"^(light_rail|construction|proposed)$"]' + BOX + ';'
         'node["railway"~"^(station|tram_stop|stop)$"]' + BOX + ';);out tags geom;')

# id, city, public name, colour. Jerusalem: the colours of the municipality's own map. Gush Dan: the shades
# seen on NTA's own site, as sampled there by Wikipedia's editors (en: Module:Adjacent stations/Tel Aviv Light Rail). NTA has
# no open colour specification, so this is what NTA shows and not what it has published as the colour.
LINES = [
    ("L1", "j", "הקו האדום", "#ff0000"), ("L2", "j", "הקו הוורוד", "#ff73df"), ("L3", "j", "הקו הצהוב", "#ffff00"),
    ("L4", "j", "הקו הירוק", "#38a800"), ("L5", "j", "הקו הירוק הבהיר", "#a3ff73"), ("L6", "j", "הקו הכחול", "#005ce6"),
    ("L7", "j", "הקו התכלת", "#99ebeb"), ("L8", "j", "הקו הסגול", "#c500ff"), ("L10", "j", "הקו החום", "#a87000"),
    ("R", "t", "הקו האדום", "#eb5757"), ("G", "t", "הקו הירוק", "#089b4d"), ("P", "t", "הקו הסגול", "#ba34b1"),
]
SOURCES = {
    "gtfs": ["קובץ לוחות הזמנים של התחבורה הציבורית (GTFS), משרד התחבורה", "https://www.gov.il/he/departments/general/gtfs_general_transit_feed_specifications", None],
    "jgis": ["שכבת הרשת העתידית, מערכת המידע הגאוגרפי של עיריית ירושלים", "https://www.over.org.il/versions/14ceb59c-79fa-435c-889e-67bd694b6709", "2026-12-07"],
    "mot": ["קווי רכבת קלה, משרד התחבורה ב-data.gov.il", "https://data.gov.il/he/datasets/ministry_of_transport/lrt_line", "2026-12-26"],
    "ptest": ["מרכז הנדל\"ן על נסיעות המבחן של הקו הסגול", "https://www.nadlancenter.co.il/article/16117", "2026-12-15"],
    "l4": ["כיפה על פתיחת הקו הירוק עד גילה", "https://www.kipa.co.il/%D7%97%D7%93%D7%A9%D7%95%D7%AA/1238029-0/", "2026-12-03"],
    "rlz": ["ביזפורטל על שלוש שנים לקו האדום, לפי נת\"ע", "https://www.bizportal.co.il/car/news/article/20039340", "2026-08-18"],
    "t28": ["ynet על יעדי הפתיחה של משרד התחבורה ונת\"ע", "https://www.ynet.co.il/news/article/rykwppw5yx", "2025-02-18"],
}
# a part: line, state, which drawing it comes from, from - to, expected opening, what its state is based on, a remark
def jl(full): return ("jl", "line_full", full)
def tl(name, start): return ("tl", name, start)
PARTS = [
    ("L1", "r", jl("L1"), "הדסה עין כרם", "נווה יעקב", "", ["gtfs"], ""),
    ("L2", "p", jl("L2 JNET"), "הדסה עין כרם", "שער שכם", "2027 עד 2029", ["jgis"], "המסילה עצמה קיימת, של הקו האדום. זהו שירות נוסף עליה."),
    ("L3", "r", jl("L3 הקו הכחול"), "הגן הטכנולוגי מלחה", "שער שכם", "", ["gtfs"], ""),
    ("L3", "b", jl("L3 JNET"), "שער שכם", "האוניברסיטה הר הצופים", "2027", ["jgis", "l4"], ""),
    ("L4", "r", jl("L4 JNET 2.4"), "גילה - מערב", "הטורים", "", ["gtfs", "l4"], ""),
    ("L4", "b", jl("L4"), "קריית הממשלה", "האוניברסיטה הר הצופים", "2027", ["jgis", "l4"], ""),
    ("L5", "b", jl("L5"), "גבעת שאול", "נווה יעקב", "2027", ["jgis"], ""),
    ("L6", "b", jl("L6"), "גילה", "רמות", "2029 עד 2031, בשלבים", ["jgis"], ""),
    ("L7", "b", jl("L7"), "מלחה", "האוניברסיטה הר הצופים", "2029 עד 2031, בשלבים", ["jgis"], ""),
    ("L8", "p", jl("L8 שלב א"), "הדסה עין כרם", "גבעת המטוס", "2031 עד 2033", ["jgis"], "לפי העירייה: לקראת ביצוע."),
    ("L8", "p", jl("L8"), "תלפיות", "ארמון הנציב", "2033", ["jgis"], "שלוחה, בתכנון."),
    ("L10", "p", jl("L10"), "עטרות", "שער הפרחים", "2039", ["jgis"], "בתכנון סטטוטורי."),
    ("R", "r", tl("אדום", "אהרונוביץ"), "אהרונוביץ'", "הקוממיות", "", ["gtfs"], ""),
    # (the ministry also draws a track from Kiryat Arye straight to Petah Tikva, for the depot: no line of the timetable uses it)
    ("R", "r", tl("אדום", "קרית אריה>אהרונוביץ"), "קריית אריה", "אהרונוביץ'", "", ["gtfs"], ""),
    ("R", "r", tl("אדום", "תחנה מרכזית פתח תקוה"), "תחנה מרכזית פתח תקווה", "אהרונוביץ'", "", ["gtfs"], ""),
    ("R", "b", tl("אדום", "הקוממיות"), "הקוממיות", "שמעון ישראלי", "", ["rlz", "mot"], "ההארכה לראשון לציון. באוגוסט 2026 פורסם שהעבודות החלו, בלי פירוט של סוגן ובלי שנת פתיחה. בשכבה של משרד התחבורה, שנתוניה כאן מ-2021, הקטע עוד רשום בתכנון."),
    ("G", "b", tl("ירוק", "הנשיאים>הקריה החקלאית"), "צומת חולון", "הקריה החקלאית", "2028", ["mot", "t28"], ""),
    ("G", "b", tl("ירוק", "הנשיאים>מסוף דיין"), "צומת חולון", "מסוף דיין", "2028", ["mot", "t28"], ""),
    ("G", "b", tl("ירוק", "איינשטיין"), "איינשטיין", "צומת חולון", "2028 מלוינסקי דרומה, 2030 צפונה", ["mot", "t28"], ""),
    ("G", "b", tl("ירוק", "אבא אבן"), "אבא אבן", "איינשטיין", "2030", ["mot", "t28"], ""),
    ("G", "b", tl("ירוק", "נווה שרת"), "נווה שרת", "איינשטיין", "2030", ["mot", "t28"], ""),
    ("P", "b", tl("סגול", "הטייסים"), "הטייסים", "אפעל צפון", "2028", ["mot", "ptest"], "ביהוד כבר נערכות נסיעות מבחן, בלי נוסעים."),
    ("P", "b", tl("סגול", "אפעל צפון"), "אפעל צפון", "תל אביב - מרכז", "2028", ["mot", "ptest"], ""),
    ("P", "b", tl("סגול", "כפר גנים"), "כפר גנים", "אפעל צפון", "2028", ["mot", "ptest"], ""),
]
RUNS = {"73001": "L1", "93003": "L3", "69004": "L4", "65002": "R", "79001": "R", "86003": "R"}      # route_desc of the timetable -> line
RANK = {"r": 0, "b": 1, "p": 2}
STEP, NEAR, LEAST = 8.0, 14.0, 45.0      # metres: sampling, two lines on one track, the shortest stretch that counts

KX, KY = 111320 * math.cos(math.radians(31.95)), 110900
xy = lambda p: (p[0] * KX, p[1] * KY)
ll = lambda p: [round(p[0] / KX, 6), round(p[1] / KY, 6)]


def get(url, data=None, timeout=60):
    return urllib.request.urlopen(urllib.request.Request(url, data, {"User-Agent": "omap-data-build"}), timeout=timeout).read()


class Ranged(io.RawIOBase):
    """Reads one small file out of the ministry's 140 MB zip, without the rest."""
    def __init__(s, url):
        r = urllib.request.urlopen(urllib.request.Request(url, method="HEAD"), timeout=30)
        s.u, s.n, s.p, s.date = url, int(r.headers["Content-Length"]), 0, r.headers.get("Last-Modified")
    def seekable(s): return True
    def readable(s): return True
    def tell(s): return s.p
    def seek(s, o, w=0): s.p = o + (0, s.p, s.n)[w]; return s.p
    def readinto(s, b):
        k = min(len(b), s.n - s.p)
        if k <= 0: return 0
        r = urllib.request.urlopen(urllib.request.Request(s.u, headers={"Range": f"bytes={s.p}-{s.p + k - 1}"}), timeout=60)
        if r.status != 206: raise SystemExit("the timetable server does not give parts of a file")
        d = r.read(); b[:len(d)] = d; s.p += len(d); return len(d)


def fetch(cache):
    os.makedirs(cache, exist_ok=True)
    for k, t in T.items():
        d = get(OVER % t); json.loads(d); open(os.path.join(cache, k + ".json"), "wb").write(d); time.sleep(1)
    d = get("https://overpass-api.de/api/interpreter", urllib.parse.urlencode({"data": OSM_Q}).encode()); json.loads(d)
    open(os.path.join(cache, "osm.json"), "wb").write(d)
    f = Ranged(GTFS)
    rows = zipfile.ZipFile(io.BufferedReader(f, 1 << 18)).read("routes.txt")
    day = datetime.datetime.strptime(f.date[5:16], "%d %b %Y").date().isoformat()
    json.dump({"date": day, "routes": [r for r in csv.DictReader(io.StringIO(rows.decode("utf-8-sig"))) if r["route_type"] == "0"]},
              open(os.path.join(cache, "gtfs.json"), "w", encoding="utf8"), ensure_ascii=False)


# ---------- geometry ----------
def dense(c, step=STEP):
    out = [c[0]]
    for a, b in zip(c, c[1:]):
        n = max(1, math.ceil(math.dist(a, b) / step))
        out += [(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(1, n + 1)]
    return out


class Poly:
    def __init__(s, c):
        s.c = c; s.s = [0.0]
        for a, b in zip(c, c[1:]): s.s.append(s.s[-1] + math.dist(a, b))
        s.box = (min(p[0] for p in c), min(p[1] for p in c), max(p[0] for p in c), max(p[1] for p in c))
        s.on = []      # (from, to, line, state, part)
        s.dug = []     # (from, to, u)
    def near(s, p, far):
        """-> (distance, place along, direction) of the closest point, or None"""
        if not (s.box[0] - far < p[0] < s.box[2] + far and s.box[1] - far < p[1] < s.box[3] + far): return None
        best = None
        for i, (a, b) in enumerate(zip(s.c, s.c[1:])):
            dx, dy = b[0] - a[0], b[1] - a[1]; l = dx * dx + dy * dy
            if not l: continue
            t = max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)); d = math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)
            if d <= far and (best is None or d < best[0]): best = (d, s.s[i] + t * math.sqrt(l), math.atan2(dy, dx))
        return best
    def at(s, v):
        v = max(0, min(s.s[-1], v))
        for i in range(1, len(s.s)):
            if v <= s.s[i]:
                l = s.s[i] - s.s[i - 1]; t = (v - s.s[i - 1]) / l if l else 0; a, b = s.c[i - 1], s.c[i]
                return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
        return s.c[-1]
    def cut(s, a, b): return [s.at(a)] + [p for p, v in zip(s.c, s.s) if a + 0.5 < v < b - 0.5] + [s.at(b)]


def turn(a, b):      # the angle between two undirected directions
    d = abs(a - b) % math.pi
    return min(d, math.pi - d)


def heading(pts, i):
    a, b = pts[max(0, i - 2)], pts[min(len(pts) - 1, i + 2)]
    return math.atan2(b[1] - a[1], b[0] - a[0])


def runs(pts, polys, near, bend=0.6):
    """Where a sampled line lies on one of the polys: [(first, last, poly or None)], short ones joined to what is before them."""
    own = []
    for i, p in enumerate(pts):
        h, best = heading(pts, i), None
        for q in polys:
            m = q.near(p, near)
            if m and turn(m[2], h) < bend:
                d = m[0] - (4 if own and own[-1] is q else 0)      # stays on the same one when two are as good
                if best is None or d < best[0]: best = (d, q)
        own.append(best[1] if best else None)
    while True:
        out, i = [], 0
        while i < len(own):
            j = i
            while j + 1 < len(own) and own[j + 1] is own[i]: j += 1
            out.append([i, j, own[i]]); i = j + 1
        short = [r for r in out if (r[1] - r[0] + 1) * STEP < LEAST]
        if not short or len(out) == 1: return out
        r = min(short, key=lambda r: r[1] - r[0]); k = out.index(r)
        to = out[k - 1] if k else out[k + 1]
        if k and k + 1 < len(out) and out[k + 1][1] - out[k + 1][0] > to[1] - to[0]: to = out[k + 1]
        for i in range(r[0], r[1] + 1): own[i] = to[2]


def lay(polys, c, line, state, part):
    pts = dense(c); got = runs(pts, polys, NEAR); new = []
    for k, (i, j, q) in enumerate(got):
        if q is None:
            cc = pts[i:j + 1]
            if k: m = got[k - 1][2].near(pts[i], 40) if got[k - 1][2] else None; cc = ([got[k - 1][2].at(m[1])] if m else []) + cc
            if k + 1 < len(got): m = got[k + 1][2].near(pts[j], 40) if got[k + 1][2] else None; cc = cc + ([got[k + 1][2].at(m[1])] if m else [])
            n = Poly(thin(cc)); n.on.append((0, n.s[-1], line, state, part)); new.append(n)
        else:
            v = [m[1] for m in (q.near(p, 60) for p in (pts[i], pts[j])) if m]
            if len(v) == 2 and abs(v[0] - v[1]) > 5: q.on.append((min(v), max(v), line, state, part))
    polys += new


def thin(c, tol=0.6):
    if len(c) < 3: return c
    a, b = c[0], c[-1]; l = math.dist(a, b); far, at = 0, 0
    for i in range(1, len(c) - 1):
        p = c[i]; d = abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / l if l else math.dist(a, p)
        if d > far: far, at = d, i
    return [a, b] if far <= tol else thin(c[:at + 1], tol)[:-1] + thin(c[at:], tol)


def onto_osm(c, ways):
    """The ministry's line moved onto the tracks of OSM, where they run along it within 45 m: the middle of what is there."""
    pts, mv = dense(c, 20), []
    W = [Poly(w) for w in ways]
    for i, p in enumerate(pts):
        h = heading(pts, i); nx, ny = -math.sin(h), math.cos(h)
        o = []
        for w in W:
            m = w.near(p, 45)
            if m and turn(m[2], h) < 0.5:
                q = w.at(m[1]); o.append((q[0] - p[0]) * nx + (q[1] - p[1]) * ny)
        mv.append((min(o) + max(o)) / 2 if o and max(o) - min(o) < 14 else (min(o, key=abs) if o else None))
    for i, v in enumerate(mv):
        if v is None:
            a = next((mv[j] for j in range(i - 1, -1, -1) if mv[j] is not None), 0) if i < len(mv) else 0
            mv[i] = a * 0.8
    sm = [sum(mv[max(0, i - 3):i + 4]) / len(mv[max(0, i - 3):i + 4]) for i in range(len(mv))]
    return thin([(p[0] - math.sin(heading(pts, i)) * sm[i], p[1] + math.cos(heading(pts, i)) * sm[i]) for i, p in enumerate(pts)], 1)


def face(edges):
    """Edges that follow one another are turned to run the same way, so that lines side by side keep their sides."""
    left = set(range(len(edges)))
    while left:
        todo = [max(left, key=lambda i: len(edges[i]["l"]))]; left.discard(todo[0])
        while todo:
            a = edges[todo.pop(0)]
            for i in sorted(left):
                b = edges[i]
                if a["c"] != b["c"] or not set(a["l"]) & set(b["l"]): continue
                ends = [(math.dist(a["g"][x], b["g"][y]), x, y) for x in (0, -1) for y in (0, -1)]; d, x, y = min(ends)
                if d > 15: continue
                if x == y: b["g"].reverse()
                left.discard(i); todo.append(i)


# ---------- the build ----------
def clean(s): return " ".join(str(s or "").replace('""', '"').replace("־", "-").replace("–", "-").replace("׳", "'").split())
# lines the lists leave out. Turim: for now the Green Line ends there, off the route of the municipality's plan (the timetable).
# Carlebach: built for both lines, and the ministry's list names it under the Red Line only
ALSO = {"הטורים": ["L4"], "קרליבך": ["G"]}
NAMES = {"הבעש\"\"ט": "הבעש\"ט", "קרית אריה": "קריית אריה"}


def build(cache):
    D = {k: json.load(open(os.path.join(cache, k + ".json"), encoding="utf8")) for k in [*T, "osm", "gtfs"]}
    runs_now = {RUNS.get(r["route_desc"].split("-")[0]) or "?" + r["route_desc"] for r in D["gtfs"]["routes"]}
    said = {p[0] for p in PARTS if p[1] == "r"}
    if runs_now != said: raise SystemExit(f"the timetable and PARTS differ: timetable {runs_now}, PARTS {said}")
    SOURCES["gtfs"][2] = D["gtfs"]["date"]
    ways = [e for e in D["osm"]["elements"] if e["type"] == "way"]
    light = [w for w in ways if "light_rail" in (w["tags"].get("railway"), w["tags"].get("construction"), w["tags"].get("proposed")) and not w["tags"].get("service")]
    geo = lambda w: [xy((q["lon"], q["lat"])) for q in w["geometry"]]
    city = {l[0]: l[1] for l in LINES}
    polys = {"j": [], "t": []}
    for n, (line, state, (src, a, b), *_rest) in enumerate(PARTS):
        fs = D[src]["features"]
        if src == "jl": f = [x for x in fs if x["properties"]["line_full"] == b]
        else:
            st, _, to = b.partition(">")
            f = [x for x in fs if "תל אביב" in x["properties"]["MTR_AREA"] and x["properties"]["NAME"] == a and x["properties"]["START_"] == st and (not to or clean(x["properties"]["DESTNATION"]).rstrip("'") == to)]
        if not f: raise SystemExit(f"no drawing for {line} {b}")
        for x in f:
            g = x["geometry"]
            for c in ([g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]):
                c = [xy(p) for p in c]
                if (line, b) == ("P", "הטייסים"): c = onto_osm(c, [geo(w) for w in light if w["tags"].get("name") in (None, "הקו הסגול")])
                lay(polys[city[line]], c, line, state, n)

    # tunnels: OSM's ways, each only on the line it belongs to
    unused = []
    for w in light:
        t = w["tags"]
        if t.get("tunnel") not in ("yes", "building_passage") : continue
        c = geo(w); g = "j" if w["geometry"][0]["lon"] > 35 else "t"
        who = {"הקו האדום": "R", "הקו הירוק": "G", "הקו הסגול": "P", "מנהרת הקו הכחול": "L6"}.get(t.get("name")) if g == "t" or "כחול" in (t.get("name") or "") else None
        who = who or ("R" if g == "t" and t["railway"] == "light_rail" else None)
        hit = False
        for q in polys[g]:
            lines = {o[2] for o in q.on}
            if who and who not in lines: continue
            pts = dense(c, 4); v = []
            for i, p in enumerate(pts):
                m = q.near(p, 30)
                if m and turn(m[2], heading(pts, i)) < 0.5: v.append(m[1])
            if len(v) * 4 > 0.5 * min(200, len(pts) * 4) and max(v) - min(v) > 30:
                q.dug.append((min(v), max(v), 1)); hit = True
        if not hit: unused.append((w["id"], t.get("name"), round(Poly(c).s[-1])))

    stations = read_stations(D, polys, city)
    # the Blue Line's tunnel: OSM has its northern part only; the three stations under the ground are the ministry's, and the
    # southern end is published only as "near Jaffa - Centre", so the rest is drawn up to 150 m before that station (u 2)
    name = {s["n"]: s for s in stations if s["c"] == "j"}
    for q in polys["j"]:
        if "L6" not in {o[2] for o in q.on}: continue
        pos = [q.near(xy(name[k]["p"]), 80) for k in ("בר אילן", "צפניה", "מאה שערים", "יפו - מרכז")]
        if all(pos):
            v = [m[1] for m in pos]; d = 1 if v[3] > v[0] else -1; a, b = v[0], v[3] - d * 150
            q.dug.append((min(a, b), max(a, b), 2))

    edges = []
    for c, qs in polys.items():
        for q in qs:
            marks = sorted({0.0, q.s[-1], *(v for o in q.on for v in o[:2]), *(v for o in q.dug for v in o[:2])}); cuts = [marks[0]]
            for v in marks[1:]:
                if v - cuts[-1] > 20: cuts.append(v)
            if len(cuts) > 1: cuts[-1] = q.s[-1]
            last = None
            for a, b in zip(cuts, cuts[1:]):
                m = (a + b) / 2; on = {}
                for x, y, line, state, part in q.on:
                    if x <= m <= y and (line not in on or RANK[state] < RANK[PARTS[on[line]][1]]): on[line] = part
                if not on: last = None; continue
                u = min((d[2] for d in q.dug if d[0] <= m <= d[1]), default=0)
                if last and last["l"] == on and last["u"] == u: last["r"][1] = b
                else: last = {"c": c, "q": q, "r": [a, b], "l": on, "u": u}; edges.append(last)
    for e in edges: e["g"] = e["q"].cut(*e["r"])
    other = lambda e, p, far: [(m[0], x, m[1]) for x in edges if x is not e and x["c"] == e["c"] for m in [Poly(x["g"]).near(p, far)] if m]
    for e in edges:      # a few metres of daylight between two tunnels are where two drawings meet, not an opening
        if not e["u"] and e["r"][1] - e["r"][0] < 40 and all(any(x["u"] for _, x, _ in other(e, e["g"][k], 25)) for k in (0, -1)): e["u"] = 1
    for e in edges:      # and a branch begins on the line it leaves
        for k in (0, -1):
            o = min(other(e, e["g"][k], 12), key=lambda v: v[0], default=None)
            if o and o[0] > 0.5: e["g"].insert(0 if k == 0 else len(e["g"]), Poly(o[1]["g"]).at(o[2]))
    signs = [(xy((e["lon"], e["lat"])), e["tags"]) for e in D["osm"]["elements"] if e["type"] == "node" and (e["tags"].get("name:he") or e["tags"].get("name"))]
    for s in stations:
        p = xy(s["p"]); parts = {}
        for e in edges:
            if e["c"] != s["c"]: continue
            m = e["q"].near(p, 130)
            if not m or not e["r"][0] - 60 <= m[1] <= e["r"][1] + 60: continue
            for line, part in e["l"].items():
                if line in s["l"] and (line not in parts or (RANK[PARTS[part][1]], m[0]) < parts[line][:2]): parts[line] = (RANK[PARTS[part][1]], m[0], part)
        miss = [l for l in s["l"] if l not in parts]
        if miss: print("station off its line:", s["n"], miss)
        s["l"] = {l: parts[l][2] for l in s["l"] if l in parts}
        # in use: the name on the signs today, from OSM (the same as in the timetable); both GIS lists hold older ones
        if "r" in {PARTS[x][1] for x in s["l"].values()}:
            d, n = min((math.dist(q, p), t.get("name:he") or t["name"]) for q, t in signs); n = clean(n)
            if d < 100 and n.replace("ו", "") != s["n"].replace("ו", ""): s["n"] = n
        near = [(m[0], i, m[1]) for i, e in enumerate(edges) if e["c"] == s["c"] and set(e["l"]) & set(s["l"]) for m in [Poly(e["g"]).near(p, 40)] if m]
        if near: d, i, at = min(near); s["p"] = ll(Poly(edges[i]["g"]).at(at))      # on its line: the published points are of a platform or of the middle of a road
    stations = [s for s in stations if s["l"]]
    face(edges)
    out_e = [{"c": e["c"], "u": e["u"], "l": e["l"], "g": [ll(p) for p in thin(e["g"], 1)]} for e in edges]
    order = [l[0] for l in LINES]
    for o in out_e + stations: o["l"] = dict(sorted(o["l"].items(), key=lambda kv: order.index(kv[0])))
    report(out_e, stations, unused)
    return {"made": datetime.date.today().isoformat(), "asof": D["gtfs"]["date"], "licence": "ODbL 1.0: contains OpenStreetMap data, (c) OpenStreetMap contributors",
            "sources": SOURCES, "lines": [dict(zip(("id", "c", "n", "col"), l)) for l in LINES],
            "parts": [{"l": p[0], "s": p[1], "a": p[3], "b": p[4], "y": p[5], "src": p[6], **({"t": p[7]} if p[7] else {})} for p in PARTS],
            "edges": out_e, "stations": stations}


def read_stations(D, polys, city):
    out, dug = [], {}
    for x in D["ts"]["features"]:
        p = x["properties"]
        if "ירושלים" in p["MTR_AREA"]: dug[clean(p["STAT_NAME"])] = (p["TYPE"], xy(x["geometry"]["coordinates"]))
    for x in D["js"]["features"]:
        p = x["properties"]; c = x["geometry"]["coordinates"][:2]
        ls = [l for l in (w.strip().split(" ")[0] for w in p["Color_symbology1"].split(",")) if l in city]
        n = clean(p["name1"]); ls = list(dict.fromkeys(ls + ALSO.get(n, []))); u = any(t == "תחתית" and math.dist(q, xy(c)) < 20 for t, q in dug.values())
        out.append({"n": n, "c": "j", "p": [round(v, 6) for v in c], "l": ls, "u": ls[:] if u else []})
    by = {"אדום": "R", "ירוק": "G", "סגול": "P"}
    for x in D["ts"]["features"]:
        p = x["properties"]
        if "תל אביב" not in p["MTR_AREA"]: continue
        c = x["geometry"]["coordinates"][:2]; n = NAMES.get(p["STAT_NAME"], clean(p["STAT_NAME"])); l = by[p["LINE"]]
        same = next((s for s in out if s["c"] == "t" and math.dist(xy(s["p"]), xy(c)) < 150 and s["n"] == n), None)
        if same: same["l"].append(l); same["u"] += [l] * (p["TYPE"] == "תחתית"); continue
        out.append({"n": n, "c": "t", "p": [round(v, 6) for v in c], "l": [l, *ALSO.get(n, [])], "u": [l, *ALSO.get(n, [])] if p["TYPE"] == "תחתית" else []})
    return out


def report(edges, stations, unused):
    L = {}
    for e in edges:
        k = sum(math.dist(xy(a), xy(b)) for a, b in zip(e["g"], e["g"][1:])) / 1000
        for l, part in e["l"].items(): x = L.setdefault((l, PARTS[part][1]), [0, 0]); x[0] += k; x[1] += k if e["u"] else 0
    for k, v in sorted(L.items()): print(*k, f"{v[0]:.1f} km, {v[1]:.1f} under the ground,", sum(1 for s in stations if k[0] in s["l"] and PARTS[s["l"][k[0]]][1] == k[1]), "stations")
    print(len(edges), "edges,", len(stations), "stations; under the ground:", ", ".join(s["n"] for s in stations if s["u"]))
    print("tunnels not used:", unused)


if __name__ == "__main__":
    cache = sys.argv[sys.argv.index("--cache") + 1]
    if "--fetch" in sys.argv: fetch(cache)
    d = build(cache)
    with open(sys.argv[1], "w", encoding="utf8", newline="\n") as f: json.dump(d, f, ensure_ascii=False, separators=(",", ":"))
    print(os.path.getsize(sys.argv[1]), "bytes")
