"""OVER tables as sources for the analysis engine (stages 2a and 2b, docs/analysis-workspace-research.md
9.7 and 9.9).

Stage 2b: a recipe whose source is an OVER layer runs on OVER's own PostGIS through
POST /api/analysis/run (OVER PR #140, scope `analysis` on OVER_API_KEY), with no row cap and with
the spatial step join_within; `run_remote`. Fields are the layers' real column names, and their
types come from geo-info `kinds`, so a layer is described without reading it (`describe`).
What follows (reading a whole layer into memory) is the stage 2a fallback, used only when OVER's
endpoint is not available to us (no key, no scope) or the recipe mixes in our own datasets.

Any of OVER's ~1,800 tables with a geometry (its catalogue /api/tables/geo/layers) can be read
whole through OVER's public GeoJSON route /api/tables/<t>/features, in pages of 5,000, up to
30,000 rows, and then run through our own engine (server/analysis.py) like a built-in source.
Our server sends OVER_API_KEY as X-API-Key when it is set (higher per-key limits), never the
browser. Each table is read in a background thread (the first request waits up to 8 s, then
gets Loading with the progress and asks again), kept in memory for 6 hours, at most 6 at once,
with at most 2 loads running, so a busy hour costs OVER a few requests per table, not one per viewer.

Columns become fields c1, c2, ... (the engine's names are ASCII) labelled with OVER's captions
or the column name; a column is a number when nearly all its values read as numbers. A row's
place is its point, or the middle of its geometry's extent for lines and areas.

Never read: the IAA's archaeological survey and KKL's layers, which carry no licence to copy
(CLAUDE.md: live only, never copied).
"""
import json
import os
import re
import threading
import time
import urllib.parse
import urllib.request
from collections import OrderedDict

API = os.environ.get("OVER_API", "https://www.over.org.il/api").rstrip("/")
PAGE = 2500
MAX_ROWS = 30000
CAT_TTL = TAB_TTL = 6 * 3600
MAX_TABLES = 6
MAX_FIELDS = 60
TIMEOUT = 25
_ID = re.compile(r"^[a-z0-9_]{3,90}$")
NEVER = re.compile(r"^append_iaa_survey_|kkl", re.I)
NEVER_TEXT = re.compile(r"קק\"ל|קק״ל|קרן קיימת|KKL|רשות העתיקות", re.I)
SKIP_COL = re.compile(r"^(_|geom$|geometry$|the_geom$|wkb|first_seen|last_seen|scan_|row_hash|ogc_fid$|objectid$|fid$|oid$)", re.I)


def title(r, t=""):
    """A layer's title for people: OVER's long dash between name and publisher becomes a comma."""
    s = str(r.get("title") or t)
    parts, out = re.split(r"\s*[\u2014\u2013]\s*", s), []
    for x in parts:                                 # a title repeating its parts ("X, X, Y"): each part once
        if x.strip() and x.strip() not in out:
            out.append(x.strip())
    return ", ".join(out).strip(" ,")


class OverError(Exception):
    pass


def _get(path, params=None, timeout=TIMEOUT, key=True):
    url = f"{API}{path}" + ("?" + urllib.parse.urlencode(params) if params else "")
    h = {"User-Agent": "omap-analysis (omap.org.il)", "Accept": "application/json"}
    if key and os.environ.get("OVER_API_KEY"):
        h["X-API-Key"] = os.environ["OVER_API_KEY"]
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code == 401 and "X-API-Key" in h and not path.startswith("/analysis/"):
            return _get(path, params, timeout, key=False)   # a revoked or mistyped key: public routes still answer without it
        if e.code == 429 or e.code >= 500:
            raise OverError("גרסאות לעם עמוס כרגע. נסו שוב בעוד כמה דקות.") from None
        raise OverError(f"גרסאות לעם ענה {e.code}")
    except (urllib.error.URLError, TimeoutError, ValueError):
        raise OverError("גרסאות לעם לא ענה. נסו שוב מאוחר יותר.")


_remote = {"off_until": 0, "why": ""}


def remote_ok():
    """OVER's analysis endpoint is usable: a key is set and OVER did not refuse it lately."""
    return bool(os.environ.get("OVER_API_KEY")) and time.time() >= _remote["off_until"]


class RemoteBusy(OverError):
    pass


def run_remote(recipe):
    """Run a recipe on OVER (POST /api/analysis/run). Raises OverError with a Hebrew message,
    RemoteBusy (503, ask again), or Unavailable when we may not use the endpoint."""
    req_body = {"steps": recipe["steps"]}
    if shape_ok():                                 # outlines for area rows (OVER PR #147)
        req_body["geometry"] = "shape"
    body = json.dumps(req_body, ensure_ascii=False).encode("utf-8")
    h = {"User-Agent": "omap-analysis (omap.org.il)", "Accept": "application/json",
         "Content-Type": "application/json", "X-API-Key": os.environ.get("OVER_API_KEY", "")}
    req = urllib.request.Request(f"{API}/analysis/run", data=body, headers=h, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            out = json.loads(r.read().decode("utf-8"))
        out["engine"] = "over"
        return out
    except urllib.error.HTTPError as e:
        try:
            d = json.loads(e.read().decode("utf-8"))
        except Exception:  # noqa: BLE001
            d = {}
        msg = d.get("detail") if isinstance(d.get("detail"), str) else (d.get("detail") or {}).get("detail") if isinstance(d.get("detail"), dict) else None
        if e.code in (401, 403, 404):
            _remote.update(off_until=time.time() + 600, why=f"{e.code}")
            raise Unavailable(f"OVER answered {e.code}") from None
        if e.code == 422:
            raise OverError(msg or "גרסאות לעם דחה את המתכון.") from None
        if e.code in (429, 503):
            raise RemoteBusy("גרסאות לעם מריץ עכשיו ניתוחים אחרים. ממשיכים בעוד כמה שניות.") from None
        if e.code == 504:
            raise OverError("הניתוח ארך יותר מ-12 שניות בגרסאות לעם. צמצמו לאזור או הוסיפו סינון.") from None
        raise OverError(f"גרסאות לעם ענה {e.code}") from None
    except (urllib.error.URLError, TimeoutError, ValueError):
        raise OverError("גרסאות לעם לא ענה. נסו שוב מאוחר יותר.") from None


class Unavailable(OverError):
    pass


def status():
    """For /api/analysis/engine: can we use OVER's endpoint? (GET /api/analysis/ops, cached 10 min)"""
    if not os.environ.get("OVER_API_KEY"):
        return {"over": "no_key"}
    now = time.time()
    if now - _status.get("t", 0) < 600:
        return _status["v"]
    try:
        _get("/analysis/ops", timeout=15)
        v = {"over": "ok"}
        _remote["off_until"] = 0
    except OverError as e:
        v = {"over": "unavailable", "why": str(e)[:80]}
    _status.update(t=now, v=v)
    return v


_status = {}
_ops = {"t": 0, "v": None}
BASE_STEPS = {"source", "filter", "within", "join_within", "join", "group", "ratio", "sort", "limit", "select"}


def remote_steps():
    """The step names OVER's engine takes (GET /api/analysis/ops, cached 10 min), so a recipe
    with a step it does not know yet (near) runs here instead. The PR #140 set when unknown."""
    now = time.time()
    if _ops["v"] is not None and now - _ops["t"] < 600:
        return _ops["v"]
    v = set(BASE_STEPS)
    _ops["d"] = {}
    try:
        d = _get("/analysis/ops", timeout=10)
        _ops["d"] = d if isinstance(d, dict) else {}
        s = d.get("steps") if isinstance(d, dict) else None
        if isinstance(s, dict):
            v = set(s)
        elif isinstance(s, list):
            v = {x if isinstance(x, str) else (x.get("op") or x.get("name")) for x in s if isinstance(x, (str, dict))}
    except OverError:
        pass
    _ops.update(t=now, v={x for x in v if isinstance(x, str)})
    return _ops["v"]


def _opts():
    remote_steps()
    d = _ops.get("d") or {}
    o = d.get("options")
    return d, set(o) if isinstance(o, list) else set()


def shape_ok():
    """OVER returns area outlines when asked ("geometry": "shape", OVER PR #147)."""
    return "geometry:shape" in _opts()[1]


def near_area_edge():
    """OVER's near measures an area row from its edge, as ours does. Until it says so (an option
    "near:area_edge", or "area_edge": true on near in steps or at the top), near on an area
    layer runs here."""
    d, o = _opts()
    if "near:area_edge" in o:
        return True
    s = d.get("steps")
    n = s.get("near") if isinstance(s, dict) else next((x for x in s if isinstance(x, dict) and (x.get("op") or x.get("name")) == "near"), None) if isinstance(s, list) else None
    return bool((isinstance(n, dict) and n.get("area_edge")) or (isinstance(d.get("near"), dict) and d["near"].get("area_edge")))


_gtypes = {}


def is_area(t):
    """True when an OVER layer is polygons (geo-info, cached for the process)."""
    if t not in _gtypes:
        try:
            g = str(describe(t).get("geometry") or "")
        except OverError:
            g = ""
        _gtypes[t] = "POLYGON" in g.upper()
    return _gtypes[t]


# a Hebrew acronym: letters, a double quote in any of its forms, letters (נתב"ג, קק''ל, תמ״א)
_ACRONYM = re.compile("(?<=[א-ת])(?:\"|''|״|׳׳|”|“)(?=[א-ת])")


def _fold(s):
    s = _ACRONYM.sub("", str(s or ""))                 # its letters stay one word: נתב"ג is נתבג, never "נתב" and "ג"
    s = re.sub(r"[\"'״׳\-–_()]", " ", str(s or "").lower())
    return re.sub(r"\s+", " ", s.replace("יי", "י").replace("וו", "ו")).strip()


_cat = {"t": 0, "rows": [], "by": {}}
_cat_lock = threading.Lock()


def is_table(row):
    """A table without geometry (police crime, the CBS crosswalk): only OVER's engine reads it."""
    return (row or {}).get("kind") == "table"


def blocked(row):
    return bool(NEVER.search(row["id"]) or NEVER_TEXT.search(" ".join(str(row.get(k) or "") for k in ("title", "credit", "owner", "org"))))


def catalogue():
    with _cat_lock:
        if time.time() - _cat["t"] > CAT_TTL or not _cat["rows"]:
            try:
                d = _get("/tables/geo/layers?with_tables=true")   # tables without geometry too (kind "table")
                rows = [r for r in d.get("layers", []) if isinstance(r, dict) and _ID.match(str(r.get("id", "")))]
                _cat.update(t=time.time(), rows=rows, by={r["id"]: r for r in rows})
            except OverError:
                if not _cat["rows"]:
                    raise
        return _cat["rows"]


# ── finding layers: loose Hebrew matching, synonyms, partial matches ─────────
# OVER's titles are plain Hebrew phrases ("בתי מרקחת, משרד הבריאות"), while people and the model
# write other forms of the same words ("בית מרקחת", "תחנת אוטובוס", "pharmacy"). A query word
# matches a title word when they are the same after dropping a one- or two-letter prefix
# (ו ה ב ל מ ש כ), the plural ending and the vowel letters ו / י (`_skel`); groups of words
# that mean the same (`SYN`) are tried in place of each other.

_FINAL = str.maketrans("ךםןףץ", "כמנפצ")
_PFX = "ובלמהשכ"
SYN = [
    ["ארכיאולוגיה", "ארכיאולוגי", "ארכיאולוגיים", "ארכיאולוגיות", "עתיקות", "אתרי עתיקות", "סקר ארכיאולוגי"],
    ["קקל", "קרן קיימת", "kkl"],
    ["מרקחת", "pharmacy", "pharmacies", "רוקחות"],
    ["אוטובוס", "bus", "תחבורה ציבורית"],
    ["תחנות אוטובוס", "bus stops", "תחנות תחבורה ציבורית"],
    ["בתי ספר", "schools", "school", "מוסדות חינוך"],
    ["גני ילדים", "kindergartens", "kindergarten"],
    ["בתי חולים", "hospitals", "hospital"],
    ["מרפאות", "clinics", "clinic", "קופות חולים", "קופת חולים"],
    ["פארקים", "parks", "park", "גינות", "גנים ציבוריים"],
    ["מקלטים", "shelters", "shelter", "מרחב מוגן", "מרחבים מוגנים"],
    ["ותיקים", "קשישים", "זקנים", "elderly", "גיל הזהב"],
    ["רשויות מקומיות", "גבולות רשויות", "גבולות רשויות מקומיות", "רשויות", "עיריות", "מועצות", "municipalities", "authorities", "גבולות שיפוט", "שטח שיפוט"],
    ["אזורים סטטיסטיים", "אזור סטטיסטי", "statistical areas", "אס\"ס"],
    ["שכונות", "neighbourhoods", "neighborhoods", "שכונה"],
    ["יישובים", "ישובים", "settlements", "towns"],
    ["תאונות", "accidents", "תאונות דרכים"],
    ["אנטנות", "antennas", "סלולריות", "קרינה"],
    ["רעש", "noise"],
    ["עצים", "trees"],
    ["חניונים", "parking", "חניה", "חנייה"],
    ["בתי כנסת", "synagogues", "מקומות תפילה"],
    ["מסגדים", "mosques", "מקומות תפילה"],
    ["כנסיות", "churches", "מקומות תפילה"],
    ["openstreetmap", "osm"],
    ["תכניות", "תב\"ע", "plans", "תוכניות בניין עיר"],
    ["אוכלוסייה", "אוכלוסיה", "תושבים", "population"],
    ["פשיעה", "crime", "עבירות"],
    ["עסקאות", "מחירי דירות", "נדל\"ן", "נדלן", "real estate"],
    ["מים", "water"],
    ["כיבוי", "כבאות", "שריפות", "fire"],
    ["כבישים", "roads"],
    ["רכבת", "railway", "train", "מסילות"],
    ["ספורט", "sport", "מתקני ספורט"],
    ["ספריות", "libraries", "library"],
    ["מתנ\"סים", "מתנסים", "community centers", "מרכזים קהילתיים"],
    ["חנויות", "shops"],
    ["מסעדות", "restaurants", "בתי קפה"],
    ["רווחה", "welfare"],
    ["תיירות", "tourism", "מלונות", "hotels", "אכסון"],
    ["זיהום", "pollution", "מזהמים"],
    ["אסבסט", "asbestos"],
    ["שמורות טבע", "nature reserves", "גנים לאומיים", "שטחים פתוחים"],
    ["נחלים", "streams", "rivers", "ערוצים"],
    ["חקלאות", "agriculture", "חקלאי"],
    ["תעסוקה", "employment", "אזורי תעשייה"],
    ["מדד חברתי כלכלי", "אשכול חברתי כלכלי", "socio economic", "socioeconomic", "סוציו אקונומי"],
    ["דיור ציבורי", "public housing", "עמידר", "עמיגור"],
    ["התחדשות עירונית", "urban renewal", "פינוי בינוי", "תמ\"א 38"],
]


_IRREG = {"אתר": "אתרי", "אתרים": "אתרי", "בית": "בתי", "גן": "גני", "עיר": "ערי", "ערים": "ערי", "בתים": "בתי", "גנים": "גני", "שדה": "שדות",
          "קריה": "קריות", "מקום": "מקומות", "מוסד": "מוסדות", "רחוב": "רחובות", "ישוב": "יישוב", "ישובים": "יישוב",
          "יישובים": "יישוב", "תכנית": "תוכנית", "תכניות": "תוכנית", "תוכניות": "תוכנית"}


def _skel(w):
    """A word's skeleton for loose matching: final letters as plain ones, a few irregular forms
    (בית / בתי, גן / גני), the plural ending and a last ת / ה dropped (תחנת, תחנה, תחנות -> תחנ;
    שמורת, שמורות -> שמור; רשות, רשויות -> רשו)."""
    w = _IRREG.get(w, w).translate(_FINAL)
    if re.fullmatch(r"[a-z0-9]+", w):
        return w[:-1] if len(w) > 4 and w.endswith("s") else w
    for suf in ("יות", "ים", "ות"):
        if w.endswith(suf) and len(w) - len(suf) >= 2:
            w = w[:-len(suf)]
            break
    if len(w) > 3 and w[-1] in "תה":
        w = w[:-1]
    return w


def _forms(w):
    """The skeletons a query word may stand for: itself, and without one or two prefix letters
    (במרפאות, והשכונות)."""
    out = {_skel(w)}
    if len(w) >= 4 and w[0] in _PFX:
        out.add(_skel(w[1:]))
        if len(w) >= 5 and w[1] in _PFX:
            out.add(_skel(w[2:]))
    return out


_idx = {"rows": None, "sk": {}}


def _row_index(rows):
    """Per catalogue row: its folded text and the skeletons of its words (built once per catalogue)."""
    if _idx["rows"] is not rows:
        sk = {}
        for r in rows:
            text = " ".join(str(r.get(k) or "") for k in ("title", "credit", "owner", "org", "id", "src"))
            text += " " + " ".join(m.replace("_", " ") for m in re.findall(r"[\u05d0-\u05ea_]+", _ACRONYM.sub("_", text)) if "_" in m.strip("_"))   # and its parts, as some write it: נתב ג
            hay = re.sub(r"[_/.,:;]", " ", _fold(text))   # a mark beside a word is not part of it (נתב"ג:)
            s = set()
            for w in hay.split():
                s.add(_skel(w))
                if (len(w) >= 4 and w[0] in "הו") or (len(w) >= 5 and w[0] in "לב"):
                    s.add(_skel(w[1:]))                # a title's own article or prefix: החינוך, לקשיש
            sk[r["id"]] = (" " + hay + " ", s)
        _idx.update(rows=rows, sk=sk)
    return _idx["sk"]


def _variants(q):
    """The query and its forms with a synonym in place of a phrase of SYN (up to 12)."""
    f = " " + _fold(q) + " "
    out = [f.strip()]
    for grp in SYN:
        fg = [_fold(p) for p in grp]
        for p in sorted(fg, key=len, reverse=True):
            if f" {p} " in f:
                for o in fg:
                    if o != p:
                        v = re.sub(r"\s+", " ", f.replace(f" {p} ", f" {o} ")).strip()
                        ws, keep = v.split(), []
                        for w in ws:                   # "אתרים אתרי עתיקות": one word, not two
                            if _skel(w) not in {_skel(k) for k in keep}:
                                keep.append(w)
                        v = " ".join(keep)
                        if v not in out:
                            out.append(v)
                break
    return out[:12]


def _acronyms(s):
    """The acronyms of a text, folded: they are looked for whole, since חו"ל is not the start of חולים."""
    return {w for m in re.findall(r"\S+", str(s or "")) if _ACRONYM.search(m) for w in _fold(m).split()}


_SYN_ACRONYMS = {w for grp in SYN for p in grp for w in _acronyms(p)}


def _word_hit(w, hay, sk, whole=()):
    """A query word is in a layer's text: at the start of a word there (not one of `whole`), or the same skeleton."""
    return (len(w) >= 3 and w not in whole and f" {w}" in hay) or f" {w} " in hay or bool(_forms(w) & sk)


_DUP = re.compile(r"\(שכבה \d+\)|^DEMO|^MVT|\bCSV\b|\bITM\b", re.I)
_CITY = re.compile(r"עיריית|עירית|מועצה מקומית|מועצה אזורית|מועצת|municipality|^beer-sheva$", re.I)


def scope(r):
    """"city" for a layer of one municipality or council, else "national" (as far as its title,
    credit and owner tell)."""
    return "city" if _CITY.search(" ".join(str(r.get(k) or "") for k in ("title", "credit", "owner", "org"))) else "national"


BLOCKED_WHY = "השכבה קיימת בגרסאות לעם, אבל אין לה רישיון שימוש שמתיר להעתיק אותה לניתוח (אפשר רק לראות אותה במפה)"


def search(q, limit=20, blocked_too=False):
    """Layers matching q, best first. Every word of q (or of a synonym form) in the title, credit,
    owner or id comes first, the largest layers first; then, when those are few, layers that hold
    most of the words (`match: "part"`). Each hit says its rows, whether it is one city's layer
    (`scope`) and, when layers are read here, whether it is too big to read."""
    rows = catalogue()
    sk = _row_index(rows)
    best, whole = {}, _acronyms(q) | _SYN_ACRONYMS
    for vi, v in enumerate(_variants(q)):
        words = [w for w in v.split() if w][:8]
        if not words:
            continue
        for r in rows:
            hay, s = sk[r["id"]]
            hit = sum(1 for w in words if _word_hit(w, hay, s, whole))
            if not hit:
                continue
            full = hit == len(words)
            if not full and (len(words) < 3 or hit < len(words) - 1):
                continue
            score = (2 if full else hit / len(words)) - (0.1 if vi else 0)
            if score > best.get(r["id"], (-1, None))[0]:
                best[r["id"]] = (score, r)
    cap = None if remote_ok() else MAX_ROWS
    seen, out = set(), []
    order = sorted(best.values(), key=lambda x: (
        0 if x[0] >= 1.5 else 1,                           # all words first
        -round(x[0], 2) if x[0] < 1.5 else 0,
        1 if _DUP.search(str(x[1].get("title") or "")) else 0,
        1 if scope(x[1]) == "city" else 0,                 # a national layer before one city's
        0 if cap is None or (x[1].get("n") or 0) <= cap else 1,
        -(x[1].get("n") or 0)))
    shut = []
    for score, r in order:
        if blocked(r):
            if blocked_too and len(shut) < 3 and score >= 1.5:
                shut.append({"id": r["id"], "title": title(r), "credit": r.get("credit") or r.get("owner"),
                             "n": r.get("n"), "blocked": True, "why": BLOCKED_WHY})
            continue
        if len(out) >= max(1, min(int(limit), 50)):
            if blocked_too:
                continue                                   # still looking for a blocked one
            break
        key = _fold(title(r)) + "|" + str(r.get("n"))
        if key in seen:                                    # the same layer published twice
            continue
        seen.add(key)
        out.append({"id": r["id"], "title": title(r), "credit": r.get("credit") or r.get("owner"), "n": r.get("n"),
                    "scope": scope(r), "match": "all" if score >= 1.5 else "part", **({"table": True} if is_table(r) else {}),
                    "too_big": cap is not None and (r.get("n") or 0) > cap})
    return out + shut


def peek(ids, timeout=8.0, fields=14):
    """A short look at several layers at once (geo-info in parallel, cached 6 h): geometry and the
    most useful fields, so candidates can be compared without describing each in turn.
    -> {id: {"geometry", "fields": ["col: label (kind, n values)"]}}; a layer that does not answer
    in time is left out."""
    import concurrent.futures as cf
    out = {}

    def one(t):
        r, d = info(t)
        kinds = d.get("kinds") if isinstance(d.get("kinds"), dict) else {}
        labels = d.get("labels") if isinstance(d.get("labels"), dict) else {}
        fs = []
        for k in (d.get("props") or [])[:200]:
            if not isinstance(k, str) or SKIP_COL.search(k) or re.search(r"(^|_)(id|objectid|fid|osm_id|osm_type|shape_(area|len|leng))$", k, re.I):
                continue
            kd = kinds.get(k) if isinstance(kinds.get(k), dict) else {}
            if kd.get("k") == "empty":
                continue
            fs.append(f"{k}: {str(labels.get(k) or k)[:40]} ({kd.get('k') or 'text'}" + (f", {kd['nd']} values)" if kd.get("nd") is not None else ")"))
        return {"geometry": str(d.get("gt") or ""), "fields": fs[:fields], **({"more_fields": len(fs) - fields} if len(fs) > fields else {})}

    ex = cf.ThreadPoolExecutor(max_workers=6)
    futs = {ex.submit(one, t): t for t in ids}
    try:
        for f in cf.as_completed(futs, timeout=timeout):
            try:
                out[futs[f]] = f.result()
            except Exception:  # noqa: BLE001
                pass
    except cf.TimeoutError:
        pass
    ex.shutdown(wait=False, cancel_futures=True)
    return out


def meta(t):
    if not _ID.match(str(t or "")):
        raise OverError("שם טבלה לא תקין")
    catalogue()
    r = _cat["by"].get(t)
    if not r:
        raise OverError(f"אין בגרסאות לעם שכבה בשם {t}")
    if blocked(r):
        raise OverError("את השכבה הזו אסור להעתיק לניתוח (אין לה רישיון שימוש). אפשר רק לראות אותה במפה.")
    return r


def _point(g):
    """A row's place: the point, or the middle of the geometry's extent."""
    if not isinstance(g, dict):
        return None, None
    c = g.get("coordinates")
    if g.get("type") == "Point" and isinstance(c, list) and len(c) >= 2:
        return c[0], c[1]
    xs, ys = [], []

    def walk(a, depth=0):
        if depth > 5 or not isinstance(a, list):
            return
        if len(a) >= 2 and all(isinstance(v, (int, float)) for v in a[:2]):
            xs.append(a[0]); ys.append(a[1])
            return
        for b in a:
            walk(b, depth + 1)
    walk(c)
    if not xs:
        return None, None
    return (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2


def _thin(ring, tol):
    """Douglas-Peucker on one ring of [lng, lat], rounded to 5 decimals; None when it collapses."""
    pts = [p for p in ring if isinstance(p, list) and len(p) >= 2 and all(isinstance(v, (int, float)) for v in p[:2])]
    if len(pts) < 4:
        return None
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a][0], pts[a][1]
        bx, by = pts[b][0], pts[b][1]
        dx, dy = bx - ax, by - ay
        L = (dx * dx + dy * dy) ** 0.5
        far, at = 0.0, -1
        for k in range(a + 1, b):
            px, py = pts[k][0], pts[k][1]
            d = abs(dy * (px - ax) - dx * (py - ay)) / L if L else ((px - ax) ** 2 + (py - ay) ** 2) ** 0.5
            if d > far:
                far, at = d, k
        if at > 0 and far > tol:
            keep[at] = True
            stack += [(a, at), (at, b)]
    out = [[round(p[0], 5), round(p[1], 5)] for p, k in zip(pts, keep) if k]
    if len(out) < 4:
        return None
    if len(out) > 300:                              # a huge outline: every n-th point
        out = out[:-1:len(out) // 299 + 1] + [out[-1]]
    if out[0] != out[-1]:
        out.append(out[0])
    return out


def _shape(g, tol=0.0002):
    """A polygon layer's outline, thinned (about 20 m) for drawing on the analysis map, or None."""
    if not isinstance(g, dict) or g.get("type") not in ("Polygon", "MultiPolygon"):
        return None
    polys = [g.get("coordinates")] if g["type"] == "Polygon" else (g.get("coordinates") or [])
    out = []
    for poly in polys[:20]:
        if not isinstance(poly, list) or not poly:
            continue
        outer = _thin(poly[0], tol)
        if outer:
            out.append([outer] + [h for h in (_thin(r, tol) for r in poly[1:5]) if h])
    if not out:
        return None
    return {"type": "Polygon", "coordinates": out[0]} if len(out) == 1 else {"type": "MultiPolygon", "coordinates": out}


def _number(v):
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return v
    if isinstance(v, str):
        s = v.strip().replace(",", "")
        if re.fullmatch(r"-?\d+(\.\d+)?", s):
            return float(s) if "." in s else int(s)
    return None


_tabs = OrderedDict()            # t -> {"t", "rows", "src"}
_state = {}                      # t -> {"read", "total", "err", "at"} while reading (or after a failure)
_tab_lock = threading.Lock()
_loading = threading.BoundedSemaphore(2)


class Loading(Exception):
    """The table is being read from OVER in the background; ask again shortly."""
    def __init__(self, read, total, layers=None):
        self.read, self.total = read, total
        self.layers = layers or []
        super().__init__(f"מעתיקים את השכבה מגרסאות לעם ({read:,} מתוך כ-{total or 0:,} שורות). זה קורה פעם אחת, והניתוח ימשיך מעצמו.")


def _start(t, r):
    """Starts reading t in the background unless it is cached or already being read (call under _tab_lock).
    -> its state dict, or None when cached."""
    hit = _tabs.get(t)
    if hit and time.time() - hit["t"] < TAB_TTL:
        return None
    if is_table(r):
        raise OverError(f"\"{title(r, t)}\" היא טבלה בלי מיקום, ואותה קורא רק המנוע של גרסאות לעם: מתכון שלה רץ שם, "
                        "כשכל המקורות בו הם של גרסאות לעם (בלי המקורות המובנים כאן), ואם המנוע לא זמין כרגע, נסו שוב מאוחר יותר.")
    st = _state.get(t)
    if st and st["err"] and time.time() - st["at"] > 60:
        st = None                                   # a failure is retried after a minute
    if st is None:
        if (r.get("n") or 0) > MAX_ROWS:
            raise OverError(f"בשכבה {r.get('n'):,} שורות, והניתוח קורא עד {MAX_ROWS:,}. בחרו שכבה קטנה יותר.")
        now = time.time()
        st = _state[t] = {"read": 0, "total": r.get("n") or 0, "err": None, "at": now, "began": now, "moved": now}
        threading.Thread(target=_bg, args=(t, r, st), daemon=True, name=f"over-{t[:30]}").start()
    return st


def progress(ts):
    """Where the reading of each table stands, for the page's waiting panel."""
    out, now = [], time.time()
    with _tab_lock:
        for t in ts:
            r = (_cat.get("by") or {}).get(t) or {}
            hit = _tabs.get(t)
            st = _state.get(t)
            done = bool(hit and now - hit["t"] < TAB_TTL)
            out.append({"t": t, "title": title(r, t), "total": (st or {}).get("total") or r.get("n") or 0,
                        "read": (st or {}).get("read", 0) if not done else ((st or {}).get("total") or r.get("n") or 0),
                        "done": done, "waiting": bool(st and not done and st["read"] == 0 and _loading._value == 0),
                        "secs": int(now - st["began"]) if st and not done else 0,
                        "still": int(now - st["moved"]) if st and not done else 0,
                        "err": (st or {}).get("err")})
    return out


def prefetch(ts, wait=3.0):
    """Starts reading every table at once, waits up to `wait` seconds, then raises Loading with all
    their progress if any is not in yet."""
    rs = {t: meta(t) for t in ts}
    deadline = time.time() + wait
    while True:
        with _tab_lock:
            sts = {t: _start(t, r) for t, r in rs.items()}
            for t, st in sts.items():
                if st and st["err"]:
                    raise OverError(st["err"])
        pending = [t for t, st in sts.items() if st is not None]
        if not pending:
            return
        if time.time() >= deadline:
            ps = progress(list(rs))
            read = sum(p["read"] for p in ps if not p["done"])
            total = sum(p["total"] for p in ps if not p["done"])
            raise Loading(read, total, ps)
        time.sleep(0.4)


def table(t, wait=8.0):
    """(rows, source dict) for an OVER table. The first call starts reading it in the background
    and waits up to `wait` seconds; if it is not done by then, Loading is raised."""
    r = meta(t)
    deadline = time.time() + wait
    while True:
        with _tab_lock:
            hit = _tabs.get(t)
            if hit and time.time() - hit["t"] < TAB_TTL:
                _tabs.move_to_end(t)
                return hit["rows"], hit["src"]
            st = _start(t, r)
            if st["err"]:
                raise OverError(st["err"])
        if time.time() >= deadline:
            raise Loading(st["read"], st["total"], progress([t]))
        time.sleep(0.4)


def _bg(t, r, st):
    try:
        with _loading:
            hit = _read(t, r, st)
        with _tab_lock:
            _tabs[t] = hit
            _tabs.move_to_end(t)
            while len(_tabs) > MAX_TABLES:
                _tabs.popitem(last=False)
            _state.pop(t, None)
    except OverError as e:
        st["err"], st["at"] = str(e), time.time()
    except Exception as e:  # noqa: BLE001
        print("overtab:", t, repr(e))
        st["err"], st["at"] = "קריאת השכבה מגרסאות לעם נכשלה. נסו שוב בעוד דקה.", time.time()


CODE_COL = re.compile(r"(semel|uniq|code|mispar|^id$|_id$|^kod)", re.I)


def _restack(raw, cols):
    """A stacked layer keeps one row per institution even when a field changed between loads (an
    address, a type): when the rows came in several loads (_first_seen days) and a code column is
    unique within the newest load but repeats across loads, the newest row of each code is kept.
    raw: [(props, x, y, shape, when)] -> [(props, x, y, shape)]."""
    days = {w[:10] for *_, w in raw if w}
    if len(days) > 1:
        newest = max(days)
        last = [t for t in raw if t[4][:10] == newest]
        for c in cols:
            if not CODE_COL.search(c):
                continue
            vals = [t[0].get(c) for t in last if t[0].get(c) not in (None, "")]
            if len(vals) < 0.9 * len(last) or len(set(vals)) < 0.98 * len(vals):
                continue                                # not one code per row in a load
            allv = [t[0].get(c) for t in raw if t[0].get(c) not in (None, "")]
            if len(set(allv)) == len(allv):
                break                                   # nothing repeats: not stacked by this code
            best = {}
            for t in raw:
                k = t[0].get(c)
                if k in (None, ""):
                    best[id(t)] = t
                elif k not in best or t[4] > best[k][4]:
                    best[k] = t
            raw = list(best.values())
            break
    return [t[:4] for t in raw]


def _read(t, r, st):
    try:
        info = _get(f"/tables/{t}/geo-info")
    except OverError:
        info = {}
    labels = info.get("labels") if isinstance(info.get("labels"), dict) else {}
    feats, off = [], 0
    while off < MAX_ROWS:
        for attempt in range(3):
            try:
                d = _get(f"/tables/{t}/features", {"limit": PAGE, "offset": off}, timeout=120)
                break
            except OverError:
                if attempt == 2:
                    raise
                time.sleep(5 * (attempt + 1))
        f = d.get("features") or []
        feats += f
        st["read"], st["moved"] = len(feats), time.time()
        if len(f) < PAGE:
            break
        off += PAGE
    cols = []
    for f in feats[:2000]:
        for k in (f.get("properties") or {}):
            if k not in cols and not SKIP_COL.search(k) and len(cols) < MAX_FIELDS:
                cols.append(k)
    ids = {k: k for k in cols}
    # Many of OVER's GovMap mirrors stack every load of the layer, and GovMap renumbers objectId on
    # each load: the schools layer held 10,754 rows for 5,187 schools, so every count was about twice
    # too large. OVER's `current` view fixes that layer by layer (docs/analysis-api.md, "שכבות idx
    # שנערמו"); until then a row that repeats another in every field but the bookkeeping ones
    # (objectId, _first_seen) and the place is kept once, the newest load.
    raw, seen, stacked = [], {}, 0
    for f in feats[:MAX_ROWS]:
        p = f.get("properties") or {}
        x, y = _point(f.get("geometry"))
        key = json.dumps([[k, p.get(k)] for k in cols], ensure_ascii=False, default=str) + f"|{x and round(x, 5)}|{y and round(y, 5)}"
        when = str(p.get("_first_seen") or p.get("first_seen") or "")
        if key in seen:
            stacked += 1
            j = seen[key]
            if when > raw[j][4]:
                raw[j] = (p, x, y, _shape(f.get("geometry")), when)
            continue
        seen[key] = len(raw)
        raw.append((p, x, y, _shape(f.get("geometry")), when))
    raw = _restack(raw, cols)
    fields = {}
    for k in cols:
        vals = [p.get(k) for p, _, _, _ in raw if p.get(k) not in (None, "")]
        nums = sum(1 for v in vals if _number(v) is not None)
        isnum = bool(vals) and nums >= 0.9 * len(vals)
        label = str(labels.get(k) or k)[:80]
        fields[ids[k]] = ("number" if isnum else "text", label)
    if not cols:
        raise OverError("בשכבה אין שדות לניתוח.")
    rows = []
    for p, x, y, g in raw:
        row = {"lng": round(x, 6) if isinstance(x, (int, float)) else None,
               "lat": round(y, 6) if isinstance(y, (int, float)) else None}
        if g:
            row["_g"] = g                           # the outline, drawn instead of the point (not a field)
        for k, cid in ids.items():
            v = p.get(k)
            if fields[cid][0] == "number":
                v = _number(v)
            elif v is not None:
                v = v if isinstance(v, str) else json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else str(v)
                v = v.strip()[:300]
            row[cid] = v
        rows.append(row)
    credit = (r.get("credit") or r.get("owner") or r.get("org") or "גרסאות לעם")
    src = {"label": title(r, t)[:120], "credit": f"{credit}, דרך גרסאות לעם",
           "licence": r.get("lic") or "", "fields": fields, "table": t, "n": len(rows),
           "placed": sum(1 for x in rows if x["lng"] is not None), "stacked": len(feats[:MAX_ROWS]) - len(rows)}
    return {"t": time.time(), "rows": rows, "src": src}


_infos = OrderedDict()


def info(t):
    """geo-info of a layer (props, labels, kinds), cached 6 h."""
    r = meta(t)
    hit = _infos.get(t)
    if hit and time.time() - hit[0] < TAB_TTL:
        return r, hit[1]
    d = _get(f"/tables/{t}/geo-info")
    _infos[t] = (time.time(), d)
    while len(_infos) > 300:
        _infos.popitem(last=False)
    return r, d


KIND = {"number": "number", "date": "date"}


def fields_of(t):
    """{column: (type, label)} from geo-info: real column names, types from OVER's kinds."""
    r, d = info(t)
    labels = d.get("labels") if isinstance(d.get("labels"), dict) else {}
    kinds = d.get("kinds") if isinstance(d.get("kinds"), dict) else {}
    out = {}
    for k in (d.get("props") or [])[:200]:
        if not isinstance(k, str) or SKIP_COL.search(k):
            continue
        kd = kinds.get(k) if isinstance(kinds.get(k), dict) else {}
        out[k] = (KIND.get(kd.get("k"), "text"), str(labels.get(k) or k)[:80], kd.get("nd"))
    return r, out


def describe(t):
    r, f = fields_of(t)
    gt = str((_infos.get(t) or (0, {}))[1].get("gt") or "")
    credit = r.get("credit") or r.get("owner") or r.get("org") or "גרסאות לעם"
    return {"id": "over:" + t, "label": title(r, t)[:120], "credit": f"{credit}, דרך גרסאות לעם",
            "licence": r.get("lic") or "", "rows": r.get("n"), "geometry": gt, "engine": "over" if remote_ok() else "local",
            "fields": [{"id": k, "type": ty, "label": l, **({"distinct": nd} if nd is not None else {})} for k, (ty, l, nd) in f.items()]}
