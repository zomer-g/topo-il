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
    try:
        d = _get(f"/documents/{doc_id}/file-link?ttl={FILE_TTL}", timeout=20)
    except urllib.error.HTTPError as e:
        raise FileError(e.code if e.code in (403, 404, 410) else 502)
    except Exception:
        raise FileError(502)
    url = d.get("url") if isinstance(d, dict) else None
    if not isinstance(url, str) or not url.startswith("https://"):
        raise FileError(502)
    with _lock:
        if len(_links) > 500:
            for k in [k for k, v in _links.items() if v[1] - now <= 120] or list(_links)[:250]:
                _links.pop(k, None)
        _links[doc_id] = (url, now + min(FILE_TTL, int(d.get("ttl") or FILE_TTL)))
    return url
