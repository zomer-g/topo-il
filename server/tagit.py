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
    try:
        d = _get(f"/documents/{doc_id}/file-link?ttl={FILE_TTL}", timeout=FILE_WAIT)
    except urllib.error.HTTPError as e:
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


def _parcel(g, h):
    k = f"{g}/{h}"
    if k not in _parcels:
        try:
            req = urllib.request.Request(f"https://www.over.org.il/api/nadlan/card?gush={int(g)}&helka={int(h)}", headers={"User-Agent": UA})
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
        d = _get("/documents?" + urllib.parse.urlencode({**q, "page": page}), timeout=60)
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


def tob_geojson():
    if not os.environ.get("TAGIT_API_KEY", "").strip():
        return {"type": "FeatureCollection", "features": [], "meta": {"configured": False}}
    with _tob_lock:
        if _tob["v"] is None or time.time() - _tob["t"] > TOB_TTL:
            try:
                _tob["v"], _tob["err"] = tob_build(_tob_items()), None
            except Exception as e:
                _tob["err"] = getattr(e, "code", None) or type(e).__name__
                if _tob["v"] is None:
                    _tob["t"] = time.time() - TOB_TTL + 300   # try again in 5 minutes
                    return {"type": "FeatureCollection", "features": [], "meta": {"error": str(_tob["err"])}}
            _tob["t"] = time.time()
        return _tob["v"]
