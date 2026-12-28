"""TAG-IT (tag-it.biz) through our server: research and plan in docs/tagit-api.md.

TAG-IT's REST API needs a key (secret TAGIT_API_KEY, sent as the X-API-Key header, never in a
URL) and refuses our origin for CORS, so the browser never calls it. For now only a status
check: /api/tagit/status calls GET /scopes and reports whether the key works and how many
scopes and documents it sees, never the key itself. Answers are kept 10 minutes so the check
costs TAG-IT nothing much.
"""
import json, os, threading, time, urllib.error, urllib.request

BASE = os.environ.get("TAGIT_API_URL", "https://tag-it.biz/api/public/rulings").rstrip("/")
UA = "omap.org.il (topo-il)"
_lock = threading.Lock()
_cache = {"t": 0.0, "v": None}


def _get(path, timeout=30):
    key = os.environ.get("TAGIT_API_KEY", "").strip()
    req = urllib.request.Request(BASE + path, headers={"X-API-Key": key, "Accept": "application/json", "User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


class TooHeavy(Exception):
    """TAG-IT's 504 query_too_heavy: ask a narrower window, never the same query again."""


def _get_q(path, timeout=60, tries=3):
    """A query of the layer builds, as TAG-IT asked (2026-12-13): on 429 or 503 wait its
    Retry-After (30 s now) and try again, on 504 raise TooHeavy so the caller narrows the window.
    Limits for our key: 300 requests a minute, 6 at once; heavy queries (ai.* / sql.* filters
    without updated_since) run at most 2 at once site-wide, 30 s each, so ours go one at a time."""
    for i in range(tries):
        wait = _pause["until"] - time.time()
        if wait > 0:
            time.sleep(min(wait, 120))
        try:
            return _get(path, timeout)
        except urllib.error.HTTPError as e:
            if e.code == 504:
                raise TooHeavy() from e
            if e.code not in (429, 503) or i == tries - 1:
                raise
            _pause_from(e)


# On 429 / 503 TAG-IT asks that nothing more be sent until Retry-After has passed: the builds
# sleep and file links answer "busy" until then.
_pause = {"until": 0.0}


def _pause_from(e):
    try:
        wait = float(e.headers.get("Retry-After") or 30)
    except ValueError:
        wait = 30
    _pause["until"] = max(_pause["until"], time.time() + min(max(wait, 5), 120))


def status():
    if not os.environ.get("TAGIT_API_KEY", "").strip():
        return {"configured": False}
    with _lock:
        if _cache["v"] and time.time() - _cache["t"] < 600:
            return _cache["v"]
        t0 = time.time()
        out = {"configured": True}
        try:
            d = _get("/scopes")
            sc = d.get("scopes", d) if isinstance(d, dict) else d
            sc = sc if isinstance(sc, list) else []
            out.update(ok=True, scopes=len(sc), documents=sum(int(s.get("doc_count") or 0) for s in sc if isinstance(s, dict)))
        except urllib.error.HTTPError as e:
            out.update(ok=False, status=e.code, error="key refused" if e.code in (401, 403) else f"HTTP {e.code}")
        except Exception as e:
            out.update(ok=False, error=type(e).__name__)
        out["ms"] = round((time.time() - t0) * 1000)
        out["checked"] = int(time.time())
        _cache.update(t=time.time(), v=out)
        return out


# Signed file links (TAG-IT, 2026-12-13): GET /documents/{id}/file-link?ttl= answers
# {"id", "url", "expires_at", "ttl"}; the url opens that one file with no key or sign-in until
# it expires. /api/tagit/file/{id} redirects to it, so pages hold our address, never a signed
# one. A link is reused until 2 minutes before it expires, so repeated clicks cost one call.
FILE_TTL = 900
FILE_WAIT = 10  # seconds to wait for TAG-IT before giving up
DOWN_S = 60  # after a timeout, answer "unavailable" at once for this long
_down = {"until": 0.0}
_links = {}  # id -> (url, expires at, epoch s)


class FileError(Exception):
    def __init__(self, status):
        self.status = status


# The route is open to anyone, so (TAG-IT's advice, 2026-12-14) it opens only documents our
# layers show, at most IP_PER_MIN files a minute per address and DAY_MAX a UTC day in all
# (TAG-IT allows our key 3,000 files a day, signed links included). Otherwise it would hand out
# the whole archive without a key.
IP_PER_MIN = 20
IP_PER_DAY = 100
DAY_MAX = 2500
_ips = {}  # ip -> [epoch s of recent opens]
_ipday = {}  # ip -> opens this UTC day
_day = {"d": "", "n": 0}
_known = {"ids": None}  # the ids the layers showed at their last full build, kept in storage


def _ids_now():
    ids = {f.get("properties", {}).get("id") for f in ((_tob.get("v") or {}).get("features") or [])}
    for c in _sc.values():
        ids |= set(c.get("docs", {}))
    return {i for i in ids if isinstance(i, int)}


def _shown(doc_id):
    """True when a layer shows this document; False once every layer is built and none does; None
    while they are still building (after a restart) and the id is not in the last build kept in
    storage. The route fails closed: None answers 503, never a file (security review M2)."""
    if doc_id in _ids_now():
        return True
    if _tob.get("v") is not None and all(_sc.get(s, {}).get("v") is not None for s in SCOPES):
        return False
    if _known["ids"] is None:
        from server import keep
        _known["ids"] = {i for i in (keep.load("tagit-ids") or []) if isinstance(i, int)}
    return True if doc_id in _known["ids"] else None


def file_guard(doc_id, ip):
    """Raise FileError when this open is not allowed."""
    shown = _shown(doc_id)
    if shown is False:
        raise FileError(404)
    if shown is None:
        raise FileError(503)
    now = time.time()
    with _lock:
        if len(_ips) > 5000:
            for k in [k for k, v in _ips.items() if not v or now - v[-1] > 60]:
                _ips.pop(k, None)
        t = [x for x in _ips.get(ip, []) if now - x < 60]
        if len(t) >= IP_PER_MIN:
            _ips[ip] = t
            raise FileError(429)
        day = time.strftime("%Y-%m-%d", time.gmtime(now))
        if _day["d"] != day:
            _day.update(d=day, n=0)
            _ipday.clear()
        if _day["n"] >= DAY_MAX or _ipday.get(ip, 0) >= IP_PER_DAY:
            raise FileError(429)
        _ips[ip] = t + [now]
        _ipday[ip] = _ipday.get(ip, 0) + 1
        _day["n"] += 1


def file_link(doc_id):
    if not os.environ.get("TAGIT_API_KEY", "").strip():
        raise FileError(503)
    now = time.time()
    with _lock:
        hit = _links.get(doc_id)
        if hit and hit[1] - now > 120:
            return hit[0]
    # TAG-IT did not answer a moment ago: fail at once rather than make every reader wait
    if now < _down["until"]:
        raise FileError(504)
    if now < _pause["until"]:
        raise FileError(429)
    try:
        d = _get(f"/documents/{doc_id}/file-link?ttl={FILE_TTL}", timeout=FILE_WAIT)
    except urllib.error.HTTPError as e:
        if e.code in (429, 503):
            _pause_from(e)
            raise FileError(429)
        raise FileError(e.code if e.code in (403, 404, 410) else 502)
    except Exception as e:
        timed_out = isinstance(e, TimeoutError) or "timed out" in str(e)
        if timed_out:
            _down["until"] = time.time() + DOWN_S
        raise FileError(504 if timed_out else 502)
    url = d.get("url") if isinstance(d, dict) else None
    if not isinstance(url, str) or not url.startswith("https://"):
        raise FileError(502)
    with _lock:
        if len(_links) > 500:
            for k in [k for k, v in _links.items() if v[1] - now <= 120] or list(_links)[:250]:
                _links.pop(k, None)
        _links[doc_id] = (url, now + min(FILE_TTL, int(d.get("ttl") or FILE_TTL)))
    return url


# ---- planning and building decisions on the map (scope 20, plugin tagit-tob) ----
# /api/tagit/tob.geojson: every decision whose property location is written in the decision
# itself, placed by gush/helka (OVER's parcel point), else the neighbourhood or village (our
# places index), else the town (CBS settlements). A town taken only from the prosecuting
# committee's name (מקור = שם_הוועדה) is not a location and is left out. Built from TAG-IT
# at most every 6 hours; on an error the last build keeps being served.
import math, re, urllib.parse
from pathlib import Path

TOB_SCOPE = 20
TOB_TTL = 6 * 3600
LOC = "sql.מיקום_הנכס"
TOB_FIELDS = ["meta.case_number", "meta.case_name", "meta.court_name", "meta.document_date", "meta.judges",
              "meta.fine_shekels", "meta.offenses", LOC, "ai.אזכורי_מיקום", "sql.צווים.סוג_הצו", "sql.הבנייה", "ai.תקציר"]
TOB_FILTER = {"op": "or", "clauses": [{"field": LOC + ".יישוב", "op": "not_null"},
                                      {"field": LOC + ".שכונה_או_כפר", "op": "not_null"},
                                      {"field": LOC + ".גוש", "op": "not_null"},
                                      {"field": "ai.אזכורי_מיקום", "op": "not_null"}]}
# spellings in decisions that our gazetteers know by another name
ALIAS = {"פרדיס": "פוריידיס", "מועאוויה": "מעלה עירון", "מועאויה": "מעלה עירון", "תל אביב": "תל אביב -יפו",
         "תל אביב יפו": "תל אביב -יפו"}
_tob = {"t": 0.0, "v": None, "err": None}
_tob_lock = threading.Lock()
_parcels = {}
_setl = None


def _n(s):
    s = re.sub(r"[\u0591-\u05C7\"'`\u05F3\u05F4]", "", s or "")
    return re.sub(r"\s+", " ", re.sub(r"[-\u2013\u2014_]", " ", s)).strip()


def _spellings(s):
    """The name, its alias, and with a word-final ס read as ם (a common OCR slip: אוס אל פחם)."""
    s = _n(s)
    out = [s, _n(ALIAS.get(s, ""))]
    out.append(" ".join(w[:-1] + "ם" if len(w) > 2 and w.endswith("ס") else w for w in s.split()))
    return [x for i, x in enumerate(out) if x and x not in out[:i]]


def _settlements():
    global _setl
    if _setl is None:
        p = Path(__file__).resolve().parent.parent / "static" / "data" / "settlements.json"
        try:
            rows = json.loads(p.read_text(encoding="utf-8"))["n"]
            _setl = {_n(r[0]).replace(" ", ""): (r[2] / 1e5, r[3] / 1e5, r[0]) for r in rows}
        except Exception:
            _setl = {}
    return _setl


def _town(name):
    for s in _spellings(name):
        hit = _settlements().get(s.replace(" ", ""))
        if hit:
            return hit
    from server import places
    for s in _spellings(name):
        for r in places.search(s, limit=3):
            if r.get("kind") == "setl" and _n(r["name"]).replace(" ", "") == s.replace(" ", ""):
                return (r["lng"], r["lat"], r["name"])
    return None


def _nbhd(name, town):
    """A neighbourhood or village: an area or settlement of that name, else the first named thing
    starting with it (a bus stop "עיסאוויה כניסה מזרחית") within 8 km of the town."""
    from server import places
    near = town[:2] if town else (34.9, 31.9)
    for s in _spellings(name):
        rows = places.search(s + (" " + town[2] if town else ""), near[0], near[1], 8) + places.search(s, near[0], near[1], 8)
        for r in rows:
            if r.get("kind") in ("area", "setl") and _n(r["name"]) == s:
                return (r["lng"], r["lat"], r["name"])
        for r in rows:
            far = town and math.hypot((r["lng"] - town[0]) * 95, (r["lat"] - town[1]) * 111) > 8
            if _n(r["name"]).startswith(s) and not far:
                return (r["lng"], r["lat"], s)
    return None


def _over_headers():
    """OVER's API key (secret OVER_API_KEY) lifts our rate limits; sent only as a header, never logged."""
    h = {"User-Agent": UA}
    key = os.environ.get("OVER_API_KEY", "").strip()
    if key:
        h["X-API-Key"] = key
    return h


def _parcel(g, h):
    k = f"{g}/{h}"
    if k not in _parcels:
        try:
            req = urllib.request.Request(f"https://www.over.org.il/api/nadlan/card?gush={int(g)}&helka={int(h)}", headers=_over_headers())
            with urllib.request.urlopen(req, timeout=20) as r:
                pt = (json.loads(r.read().decode("utf-8")).get("parcel") or {}).get("point") or {}
            _parcels[k] = (float(pt["lon"]), float(pt["lat"])) if pt.get("lat") else None
        except Exception:
            return None   # not cached: tried again next build
    return _parcels[k]


def _digits(v):
    v = str(v or "").strip()
    return v if v.isdigit() else None


def _place(it):
    """(lng, lat, precision, label) for a decision, or None."""
    loc = (it.get("sql") or {}).get("מיקום_הנכס") or {}
    ments = [m for m in (it.get("ai") or {}).get("אזכורי_מיקום") or [] if isinstance(m, dict)]
    explicit = loc.get("מקור") not in (None, "שם_הוועדה")
    if not explicit and not ments:
        return None
    towns = [t for t in [loc.get("יישוב") if explicit else None] + [m.get("יישוב") for m in ments] if t]
    town = next((x for x in map(_town, towns) if x), None)
    gh = [(loc.get("גוש"), loc.get("חלקה"))] + [(m.get("גוש"), m.get("חלקה")) for m in ments]
    for g, h in gh:
        if _digits(g) and _digits(h):
            p = _parcel(g, h)
            if p:
                return (*p, "p", f"גוש {g} חלקה {h}" + (f", {town[2]}" if town else ""))
    nb = loc.get("שכונה_או_כפר") if explicit else None
    if nb:
        p = _nbhd(nb, town)
        if p:
            return (p[0], p[1], "n", nb + (f", {town[2]}" if town and _n(town[2]) != _n(nb) else ""))
        t = _town(nb)   # a village that is its own settlement, or an alias (מועאוויה: מעלה עירון)
        if t:
            return (t[0], t[1], "t", nb if _n(nb) == _n(t[2]) else f"{nb} ({t[2]})")
    if town:
        return (town[0], town[1], "t", town[2])
    return None


def _list(v):
    return ", ".join(dict.fromkeys(str(x) for x in v if x)) if isinstance(v, list) else (str(v) if v else "")


def _feature(it, pl):
    m, s, a = it.get("meta") or {}, it.get("sql") or {}, it.get("ai") or {}
    loc = s.get("מיקום_הנכס") or {}
    b = s.get("הבנייה") or {}
    area = b.get('שטח_מ"ר')
    build = (b.get("תיאור") or "") + (f" ({area} מ\"ר)" if area else "")
    quote = loc.get("ציטוט") or next((x.get("הקשר") for x in a.get("אזכורי_מיקום") or [] if isinstance(x, dict) and x.get("הקשר")), "")
    date = str(m.get("document_date") or "")[:10]
    fine = m.get("fine_shekels")
    p = {"id": it["id"], "title": m.get("case_name") or m.get("case_number") or "", "case": m.get("case_number") or "",
         "court": m.get("court_name") or "", "date": date, "year": int(date[:4]) if date[:4].isdigit() else None,
         "judge": _list(m.get("judges")), "offenses": _list(m.get("offenses")), "orders": _list(s.get("צווים.סוג_הצו")),
         "fine": f"{int(fine):,} ₪" if isinstance(fine, (int, float)) and fine else "", "build": build.strip(),
         "place": pl[3], "prec": pl[2], "quote": (quote or "")[:300], "summary": (a.get("תקציר") or "")[:500]}
    p = {k: v for k, v in p.items() if v not in ("", None)}
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [round(pl[0], 6), round(pl[1], 6)]}, "properties": p}


def _tob_items():
    q = {"scope": TOB_SCOPE, "fields": ",".join(TOB_FIELDS), "filter": json.dumps(TOB_FILTER, ensure_ascii=False),
         "sort": "-meta.document_date", "size": 100}
    items = []
    for page in range(1, 21):
        d = _get_q("/documents?" + urllib.parse.urlencode({**q, "page": page}))
        rows = d.get("items") or []
        items += rows
        if len(rows) < 100 or len(items) >= int(d.get("total") or 0):
            break
    return items


def tob_build(items):
    feats, skipped, seen = [], 0, set()
    for it in items:
        if not isinstance(it, dict) or it.get("id") in seen:
            continue
        seen.add(it.get("id"))
        pl = _place(it)
        if pl:
            feats.append(_feature(it, pl))
        else:
            skipped += 1
    return {"type": "FeatureCollection", "features": feats,
            "meta": {"built": int(time.time()), "decisions": len(seen), "placed": len(feats), "unplaced": skipped}}


def _tob_sig():
    return [TOB_SCOPE, TOB_FIELDS, TOB_FILTER]


def tob_geojson():
    if not os.environ.get("TAGIT_API_KEY", "").strip():
        return {"type": "FeatureCollection", "features": [], "meta": {"configured": False}}
    from server import places
    if places._status.get("state") == "loading":   # places would all miss: wait, never cache that
        return {"type": "FeatureCollection", "features": [], "meta": {"loading": True}}
    with _tob_lock:
        if _tob["v"] is None or time.time() - _tob["t"] > TOB_TTL:
            try:
                items = _tob_items()
                _tob["v"], _tob["err"] = tob_build(items), None
                _keep_save("tob", _tob_sig(), {"t": time.time(), "items": items})
            except Exception as e:
                _tob["err"] = getattr(e, "code", None) or type(e).__name__
                if _tob["v"] is None:
                    _tob["t"] = time.time() - TOB_TTL + 300   # try again in 5 minutes
                    return {"type": "FeatureCollection", "features": [], "meta": {"error": str(_tob["err"])}}
            _tob["t"] = time.time()
        return _tob["v"]


# ---- every other legal scope on the map (plugins tagit-<slug>) ----
# /api/tagit/s/<slug>.geojson: the documents of one scope whose base analysis found a place
# (ai.אזכורי_מיקום), one point per distinct place at the document's best precision (up to 4):
# gush/helka (OVER's parcel point), a street address (our places index), a street, else the
# town. Mentions are any place the text names, not only the case's own, so contexts that
# describe somewhere else (service work, the probation officer, a court, where a party lives,
# another case's title) are dropped. TAG-IT is adding a role per mention (`תפקיד`:
# נכס_נשוא_ההליך, מקום_האירוע, מגורים, מוסד_או_משרד, אחר) and `עיקרי`
# (docs/tagit-request-2026-12-13-location-role.md): once a mention has one, the case's property
# and the event's place are kept, residence and institutions dropped, "אחר" goes through SKIP;
# when some kept mentions are marked main, only those are drawn. Minors' sentences (scope 10) are left out:
# a place could identify a minor. Built at most every 6 hours per scope.
SCOPES = {  # slug: (scope id, query by year windows: scopes where an ai.* filter times out otherwise)
    "sentences": (1, True), "appeals": (2, False), "defamation": (4, False), "foi": (6, False),
    "arrests": (8, False), "hcj": (9, False), "class": (12, False), "conditional": (18, True),
}
SC_FIELDS = ["meta.case_number", "meta.case_name", "meta.court_name", "meta.document_date", "meta.judges",
             "ai.אזכורי_מיקום", "ai.תקציר"]
MENT = {"field": "ai.אזכורי_מיקום", "op": "not_null"}
SKIP = re.compile(r"עבודות ה?שירות|הממונה|שירות המבחן|להתייצב|יתייצב|תתייצב|התייצבות|בית ה?משפט|בית ה?דין|"
                  r"לשכת|בית ה?סוהר|כלא |תושב|מתגורר|מגוריו|מגוריה|כתובתו|כתובתה|מענו|מענה| נ' | נגד ")
_sc = {}
_sc_lock = threading.Lock()
_addr = {}


def _city_ok(city, town):
    return not town or _n(town).replace(" ", "") in _n(city).replace(" ", "") or _n(city).replace(" ", "") in _n(town).replace(" ", "")


def _ps(places, *a):
    return places.search(*a) or []   # None while the index is still loading


def _address(street, num, town):
    """(lng, lat, precision, label) for a street address ("a") or a whole street ("s"), or None."""
    k = (street, num, town)
    if k in _addr:
        return _addr[k]
    from server import places
    out, st = None, _n(street)
    near = _town(town) if town else None
    lng, lat = (near[0], near[1]) if near else (34.9, 31.9)
    first = re.match(r"\d+", num or "")
    if first:
        for r in _ps(places, f"{street} {first.group()} {town or ''}".strip(), lng, lat, 5):
            nm = _n(r["name"])
            if r["kind"] == "addr" and st in nm and nm.endswith(" " + first.group()) and _city_ok(r.get("city", ""), town):
                out = (r["lng"], r["lat"], "a", f"{street} {num}" + (f", {town}" if town else ""))
                break
    if not out and town:
        for r in _ps(places, f"{street} {town}", lng, lat, 5):
            if r["kind"] == "street" and _n(r["name"]) == st and _city_ok(r.get("city", ""), town):
                out = (r["lng"], r["lat"], "s", f"רחוב {street}, {town}")
                break
    _addr[k] = out
    return out


def _mention(m):
    g, h, town = _digits(m.get("גוש")), _digits(m.get("חלקה")), (m.get("יישוב") or "").strip()
    if g and h:
        p = _parcel(g, h)
        if p:
            return (*p, "p", f"גוש {g} חלקה {h}" + (f", {town}" if town else ""))
    st = (m.get("רחוב") or "").strip()
    if st and not st.isdigit():
        p = _address(st, (m.get("מספר_בית") or "").strip(), town)
        if p:
            return p
    if town:
        t = _town(town)
        if t:
            return (t[0], t[1], "t", t[2])
    return None


RANK = {"p": 0, "a": 1, "s": 2, "t": 3}


ROLE_KEEP = {"נכס_נשוא_ההליך", "מקום_האירוע"}
ROLE_DROP = {"מגורים", "מוסד_או_משרד"}


def _doc_places(it):
    """[(place, quote)] for one document: its usable mentions at their best precision, distinct."""
    ms = []
    for m in (it.get("ai") or {}).get("אזכורי_מיקום") or []:
        if not isinstance(m, dict):
            continue
        role = (m.get("תפקיד") or "").strip()
        if role in ROLE_DROP or (role not in ROLE_KEEP and SKIP.search(" " + (m.get("הקשר") or "") + " ")):
            continue
        ms.append(m)
    if any(m.get("עיקרי") is True for m in ms):
        ms = [m for m in ms if m.get("עיקרי") is True]
    got = []
    for m in ms:
        p = _mention(m)
        if p:
            got.append((p, (m.get("הקשר") or "")[:300]))
    if not got:
        return []
    best = min(RANK[p[2]] for p, _ in got)
    out, seen = [], set()
    for p, q in got:
        k = (round(p[0], 4), round(p[1], 4))
        if RANK[p[2]] == best and k not in seen:
            seen.add(k)
            out.append((p, q))
    return out[:4]


def _sc_feature(it, pl, quote):
    m, a = it.get("meta") or {}, it.get("ai") or {}
    date = str(m.get("document_date") or "")[:10]
    p = {"id": it["id"], "title": m.get("case_name") or m.get("case_number") or "", "case": m.get("case_number") or "",
         "court": m.get("court_name") or "", "date": date, "year": int(date[:4]) if date[:4].isdigit() else None,
         "judge": _list(m.get("judges")), "place": pl[3], "prec": pl[2], "quote": quote,
         "summary": (a.get("תקציר") or "")[:500]}
    p = {k: v for k, v in p.items() if v not in ("", None)}
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [round(pl[0], 6), round(pl[1], 6)]}, "properties": p}


def _halves(w):
    """A date window split in two, or None when it is a month or less."""
    import datetime as dt
    a, b = (dt.date.fromisoformat(x) for x in w)
    if (b - a).days < 32:
        return None
    m = a + (b - a) / 2
    return [((m + dt.timedelta(days=1)).isoformat(), w[1]), (w[0], m.isoformat())]


def _pages(q):
    """(every row, the first page's answer)."""
    rows_all, first = [], None
    for page in range(1, 31):
        d = _get_q("/documents?" + urllib.parse.urlencode({**q, "page": page}))
        first = first or d
        rows = d.get("items") or []
        rows_all += rows
        if len(rows) < 100:
            break
    return rows_all, first or {}


def _sc_items(scope, by_year):
    """(items, windows that failed). Big scopes go by half-year windows (an ai.* filter over the
    whole scope times out at TAG-IT); a window TAG-IT finds too heavy (504) is split in two, down
    to a month; a window that still fails is skipped, so one slow half-year does not empty the
    layer, and the build is retried sooner (warm)."""
    base = {"scope": scope, "fields": ",".join(SC_FIELDS), "sort": "-meta.document_date", "size": 100}
    if by_year:
        y = time.gmtime().tm_year
        wins = [w for yr in range(y + 1, 2014, -1) for w in ((f"{yr}-07-01", f"{yr}-12-31"), (f"{yr}-01-01", f"{yr}-06-30"))]
        wins.append(("1900-01-01", "2014-12-31"))
    else:
        wins = [None]
    items, failed = [], 0
    while wins:
        w = wins.pop(0)
        f = MENT if not w else {"op": "and", "clauses": [MENT, {"field": "meta.document_date", "op": "ge", "value": w[0]},
                                                         {"field": "meta.document_date", "op": "le", "value": w[1]}]}
        try:
            got, _ = _pages({**base, "filter": json.dumps(f, ensure_ascii=False)})
        except TooHeavy:
            parts = w and _halves(w)
            if parts:
                wins[:0] = parts
                continue
            if not w:
                raise
            failed += 1
            print("tagit scope", scope, "window", w[0], "too heavy even as a month", flush=True)
            continue
        except Exception as e:
            if not w:
                raise
            failed += 1
            print("tagit scope", scope, "window", w[0], "failed:", repr(e)[:120], flush=True)
            continue
        items += got
    if by_year and not items and failed:
        raise RuntimeError("every window failed")
    return items, failed


def _sc_changes(scope, since):
    """(documents changed since `since`, the next since) with TAG-IT's updated_since (live
    2026-12-13): not a heavy query up to 2,000 documents. No ai.* filter, so a document that lost
    its mentions comes back too and leaves the layer. Windows overlap, so ids repeat."""
    q = {"scope": scope, "fields": ",".join(SC_FIELDS), "size": 100, "updated_since": since}
    rows, first = _pages(q)
    # the cursor of the run's first page, as TAG-IT asks: later pages may carry a later one,
    # which would skip what changed while we paged
    return rows, first.get("next_updated_since") or since


def scope_build(items):
    feats, skipped, seen = [], 0, set()
    for it in items:
        if not isinstance(it, dict) or it.get("id") in seen:
            continue
        seen.add(it.get("id"))
        pls = _doc_places(it)
        feats += [_sc_feature(it, p, q) for p, q in pls]
        skipped += not pls
    return {"type": "FeatureCollection", "features": feats,
            "meta": {"built": int(time.time()), "documents": len(seen), "points": len(feats), "unplaced": skipped}}


# What a build read from TAG-IT is kept in storage (state/tagit-layer-<name>.json), so a deploy
# does not read everything again: on 2026-12-24/25 every deploy of a busy day cost TAG-IT a full
# scan of about 120 requests, 157 of them in 28 hours, and our key passed its daily documents
# budget. The documents are kept, not the points: a restart places them again with the code it
# runs. `sig` is what was asked; when the scope, the fields or the filter change, nothing kept fits.
KEEP_MAX = 2 * 86400   # older than this: a full scan, not a long list of changes
RETRY = 600            # after a failed or partial pass


def _keep_save(name, sig, d):
    from server import keep
    keep.save("tagit-layer-" + name, {"sig": sig, **d})


def _keep_load(name, sig):
    from server import keep
    d = keep.load("tagit-layer-" + name)
    # sig went through JSON, so compare it the same way
    if not isinstance(d, dict) or d.get("sig") != json.loads(json.dumps(sig)):
        return None
    t = d.get("t")
    return d if isinstance(t, (int, float)) and 0 <= time.time() - t < KEEP_MAX else None


def _sc_sig(slug):
    return [*SCOPES[slug], SC_FIELDS, MENT]


def _sc_save(slug, c):
    _keep_save(slug, _sc_sig(slug), {"t": c["t"], "since": c["since"], "full": c["full"],
                                     "partial": c["partial"], "docs": list(c["docs"].values())})


def _restore():
    """The layers of the last process, at once and with no call to TAG-IT. A layer that cannot
    be read is left out and built as the first time."""
    if _tob["v"] is None:
        try:
            d = _keep_load("tob", _tob_sig())
            if d:
                v = tob_build(d["items"])
                with _tob_lock:
                    if _tob["v"] is None:
                        _tob.update(v=v, t=d["t"], err=None)
        except Exception as e:
            print("tagit tob not restored:", repr(e)[:200], flush=True)
    for slug in SCOPES:
        if slug in _sc:
            continue
        try:
            d = _keep_load(slug, _sc_sig(slug))
            if not d:
                continue
            c = {"t": d["t"], "docs": {it["id"]: it for it in d["docs"]}, "since": d["since"],
                 "full": d["full"], "partial": d["partial"]}
            c["v"] = scope_build(list(c["docs"].values()))
            if c["partial"]:
                c["v"]["meta"]["partial"] = c["partial"]
            _sc[slug] = c
        except Exception as e:
            print("tagit scope", slug, "not restored:", repr(e)[:200], flush=True)


def _due(slug):
    """When a scope's next pass is due: 6 hours after the last, sooner after a partial one."""
    c = _sc.get(slug)
    if not c or c["v"] is None:
        return 0.0
    return c["t"] + (RETRY if c["partial"] else TOB_TTL)


FULL_EVERY = 7 * 86400   # a full scan a week finds documents removed, made private or merged


def _iso(t):
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(t))


def _scope_refresh(slug):
    """One scope: a full scan (the first time, after a partial one, and once a week), else only
    the documents changed since the last pass (updated_since). The documents are kept by id."""
    c = _sc.setdefault(slug, {"t": 0.0, "v": None, "docs": {}, "since": None, "full": 0.0, "partial": 0})
    scope, by_year = SCOPES[slug]
    try:
        if c["since"] and not c["partial"] and time.time() - c["full"] < FULL_EVERY:
            rows, nxt = _sc_changes(scope, c["since"])
            for it in rows:
                if not isinstance(it, dict) or not it.get("id"):
                    continue
                if (it.get("ai") or {}).get("אזכורי_מיקום"):
                    c["docs"][it["id"]] = it
                else:
                    c["docs"].pop(it["id"], None)
            c["since"] = nxt
            failed = 0
        else:
            t0 = time.time()
            items, failed = _sc_items(scope, by_year)
            new = {it["id"]: it for it in items if isinstance(it, dict) and it.get("id")}
            # a complete scan replaces what we had (removals); a partial one only adds
            c["docs"] = new if not failed else {**c["docs"], **new}
            c["partial"] = failed
            if not failed:
                c["full"] = t0
                c["since"] = _iso(t0 - 60)
        v = scope_build(list(c["docs"].values()))
        if failed:
            v["meta"]["partial"] = failed   # windows missing: retried in 10 minutes
        c["v"] = v
        c["t"] = time.time()
        _sc_save(slug, c)
        return not failed
    except Exception as e:
        print("tagit scope", slug, "failed:", repr(e)[:200], flush=True)
        return False


def scope_geojson(slug):
    """The last build of one scope, at once: builds run in the background (warm), since a first
    build takes minutes and the map gives up on a plugin's data after 20 s."""
    if slug not in SCOPES:
        return None
    if not os.environ.get("TAGIT_API_KEY", "").strip():
        return {"type": "FeatureCollection", "features": [], "meta": {"configured": False}}
    c = _sc.get(slug)
    if c and c["v"] is not None:
        return c["v"]
    return {"type": "FeatureCollection", "features": [], "meta": {"building": True}}


def _warm_loop():
    from server import places
    for _ in range(120):   # up to 10 minutes for the places index, or every place would miss
        if places._status.get("state") not in ("idle", "loading"):
            break
        time.sleep(5)
    t0 = time.time()
    _restore()
    print(f"tagit layers restored in {time.time() - t0:.0f}s:", sorted(_sc), "tob" if _tob["v"] else "", flush=True)
    while True:
        time.sleep(_warm_pass())


def _warm_pass():
    """Refresh what is due, keep the ids, and say how many seconds to sleep."""
    t0 = time.time()
    try:
        tob_geojson()      # keeps its own 6 hours
    except Exception as e:
        print("tagit tob failed:", repr(e)[:200], flush=True)
    ok, ran = True, []
    for slug in SCOPES:   # one at a time, so TAG-IT never sees our scopes at once
        if _due(slug) > time.time():
            ok = ok and not _sc[slug]["partial"]
            continue
        ran.append(slug)
        ok = _scope_refresh(slug) and ok
        time.sleep(2)
    print(f"tagit layers built in {time.time() - t0:.0f}s, refreshed {ran}:",
          {k: (v["v"] or {}).get("meta", {}).get("points") for k, v in _sc.items()}, flush=True)
    if ok and _tob.get("v") is not None:     # the ids the file route may open after a restart
        ids = _ids_now()
        _known["ids"] = ids
        from server import keep
        keep.save("tagit-ids", sorted(ids))
    # the next one due; TAG-IT down or refusing: again in 10 minutes instead of 6 hours
    due = min([_due(slug) for slug in SCOPES] + [_tob["t"] + TOB_TTL])
    return max(RETRY, due - time.time())


def warm():
    if os.environ.get("TAGIT_API_KEY", "").strip():
        threading.Thread(target=_warm_loop, daemon=True, name="tagit-warm").start()
