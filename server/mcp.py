"""MCP server for the analysis engine, behind xhostd's sign-in.

We are our own OAuth 2.1 authorization server (PKCE S256, dynamic client registration, as
Claude.ai and Claude Code expect). The consent page is an ordinary page of the site, so it
sees the SSO cookie (server/xauth.py); whoever is not signed in goes through
/xhost-auth/login and comes back. Tokens are opaque: access 1 hour, refresh 30 days, rotated
on every use. Only their sha256 is kept, in storage state/mcp.json (server/keep.py), so a
restart does not disconnect anyone. Every call checks again that the person may analyse
(ANALYSIS_EMAILS).

Transport: Streamable HTTP with plain JSON answers (no SSE stream). Tools in TOOLS.
"""
import base64, hashlib, html, json, secrets, threading, time, urllib.parse

from server import analysis, keep, overtab, terms, xauth

VERSION = "2025-06-18"
ACCESS_S = 3600
REFRESH_S = 30 * 86400
CODE_S = 300
PER_MIN = 60
RUNS = ("run_recipe", "run_analysis")
MAX_CLIENTS = 500
MAX_GRANTS = 10          # connections per person; the oldest goes (security review L1)
REG_PER_HOUR = 10        # client registrations per address (L2)
_regs = {}               # address -> [times]
KNOWN = ("claude.ai", "claude.com", "chatgpt.com")

_lock = threading.Lock()
_state = None            # {"clients": {id: {...}}, "grants": {gid: {...}}}
_codes = {}              # code -> {...} (memory only, 5 min)
_consents = {}           # nonce -> {...} (memory only, 10 min)
_calls = {}              # gid -> [times]


def _sha(s):
    return hashlib.sha256(s.encode()).hexdigest()


def _load():
    global _state
    if _state is None:
        s = keep.must("mcp") or {}
        _state = {"clients": s.get("clients", {}), "grants": s.get("grants", {})}
    return _state


def _save():
    now = time.time()
    st = _load()
    st["grants"] = {g: v for g, v in st["grants"].items() if v.get("rexp", 0) > now}
    keep.save("mcp", st)


def origin(request):
    host = xauth.host_of(request)
    scheme = "http" if host in xauth.LOCAL else "https"
    port = request.url.port
    return f"{scheme}://{host}" + (f":{port}" if host in xauth.LOCAL and port else "")


def protected_resource(request):
    o = origin(request)
    return {"resource": o + "/mcp", "authorization_servers": [o], "bearer_methods_supported": ["header"],
            "resource_name": "מפה לעם: ניתוח נתונים"}


def auth_server(request):
    o = origin(request)
    return {"issuer": o, "authorization_endpoint": o + "/mcp/oauth/authorize", "token_endpoint": o + "/mcp/oauth/token",
            "registration_endpoint": o + "/mcp/oauth/register", "response_types_supported": ["code"],
            "grant_types_supported": ["authorization_code", "refresh_token"], "code_challenge_methods_supported": ["S256"],
            "token_endpoint_auth_methods_supported": ["none"], "scopes_supported": ["analysis"],
            "revocation_endpoint": o + "/mcp/oauth/revoke"}


def _redirect_ok(u):
    try:
        p = urllib.parse.urlsplit(u)
    except ValueError:
        return False
    if p.fragment or not p.netloc and p.scheme in ("http", "https"):
        return False
    if p.scheme == "https":
        return True
    if p.scheme == "http":
        return (p.hostname or "") in ("localhost", "127.0.0.1", "::1")
    # native app schemes (claude://, cursor://...), not javascript/data/file
    return p.scheme not in ("javascript", "data", "file", "vbscript", "") and len(p.scheme) < 40


def register(body, ip=""):
    now = time.time()
    with _lock:
        if len(_regs) > 5000:
            _regs.clear()
        xs = [t for t in _regs.get(ip, []) if now - t < 3600]
        if len(xs) >= REG_PER_HOUR:
            _regs[ip] = xs
            return 429, {"error": "slow_down"}
        _regs[ip] = xs + [now]
    uris = body.get("redirect_uris")
    if not isinstance(uris, list) or not 1 <= len(uris) <= 3 or not all(isinstance(u, str) and len(u) <= 300 and _redirect_ok(u) for u in uris):
        return 400, {"error": "invalid_redirect_uri"}
    name = str(body.get("client_name") or "לקוח MCP")
    name = "".join(ch for ch in name if ch.isprintable() and ch not in "‎‏‪‫‬‭‮⁦⁧⁨⁩")[:80]
    with _lock:
        st = _load()
        if len(st["clients"]) >= MAX_CLIENTS:   # drop the oldest unused
            old = sorted(st["clients"].items(), key=lambda kv: kv[1].get("at", 0))[: len(st["clients"]) - MAX_CLIENTS + 1]
            for k, _ in old:
                if not any(g["client"] == k for g in st["grants"].values()):
                    st["clients"].pop(k, None)
        cid = "omc_" + secrets.token_urlsafe(18)
        st["clients"][cid] = {"name": name, "uris": uris, "at": int(time.time())}
        _save()
    return 201, {"client_id": cid, "client_name": name, "redirect_uris": uris, "token_endpoint_auth_method": "none",
                 "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"]}


def _client(cid):
    return _load()["clients"].get(cid or "")


def authorize_check(q):
    """None when the request is sound, else an error text (shown, never redirected)."""
    c = _client(q.get("client_id"))
    if not c:
        return "הלקוח לא רשום. התחילו את החיבור מחדש מהאפליקציה."
    if q.get("redirect_uri") not in c["uris"]:
        return "כתובת החזרה לא תואמת לרישום של הלקוח."
    if q.get("response_type") != "code":
        return "response_type חייב להיות code."
    if q.get("code_challenge_method") != "S256" or not (43 <= len(q.get("code_challenge") or "") <= 128):
        return "חסר PKCE (S256)."
    return None


def consent_page(q, user):
    c = _client(q["client_id"])
    nonce = secrets.token_urlsafe(24)
    with _lock:
        now = time.time()
        for k in [k for k, v in _consents.items() if v["exp"] < now]:
            _consents.pop(k, None)
        _consents[nonce] = {"q": dict(q), "email": user["email"], "exp": now + 600}
    host = urllib.parse.urlsplit(q["redirect_uri"]).hostname or q["redirect_uri"].split(":")[0]
    known = host in ("localhost", "127.0.0.1", "::1") or any(host == k or host.endswith("." + k) for k in KNOWN)
    scheme = urllib.parse.urlsplit(q["redirect_uri"]).scheme
    warn = "" if known else '<p class="warn">שימו לב: זו לא כתובת של לקוח MCP מוכר. אשרו רק אם אתם יודעים מה זה.</p>'
    if scheme not in ("http", "https"):      # an app on a computer, which any program may claim (L7)
        warn += f'<p class="warn">הכתובת פותחת אפליקציה במחשב (<bdi dir="ltr">{html.escape(scheme)}://</bdi>). כל תוכנה במחשב יכולה לרשום לעצמה כתובת כזו: אשרו רק אם התחלתם את החיבור עכשיו מהאפליקציה הזו.</p>'
    e = html.escape
    body = f"""<h1>חיבור לניתוח הנתונים של מפה לעם</h1>
<p>אפליקציה שקוראת לעצמה <b>{e(c['name'])}</b> (השם נבחר על ידה) מבקשת להריץ ניתוחים בשמכם, <b>{e(user['email'])}</b>.</p>
<p>אחרי האישור היא תחזור לכתובת: <code dir="ltr">{e(q['redirect_uri'])}</code></p>{warn}
<p>היא תוכל לקרוא את רשימת המקורות והמתכונים ולהריץ ניתוחים, לא יותר. אפשר לנתק אותה בכל רגע בעמוד <a href="/analysis#mcp">ניתוח נתונים</a>.</p>
<div class="risk">{terms.RELIABILITY}</div>
<div class="warn">{terms.TRIAL}</div>
<form method="post" action="/mcp/oauth/authorize"><input type="hidden" name="nonce" value="{nonce}">
<p><label><input type="checkbox" name="terms" value="1" required> קראתי את <a href="/analysis/privacy">מדיניות הפרטיות של סביבת הניתוח</a> והסכמתי לה, והבנתי שהכלי בשלב ניסוי, שתוצאותיו עלולות להיות שגויות ושיש לתקף אותן מול המאגרים המקוריים.</label></p>
<button name="ok" value="1" class="ok">אישור</button> <button name="ok" value="0" formnovalidate>ביטול</button></form>"""
    return page("אישור חיבור MCP", body)


def page(title, body):
    return f"""<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>{html.escape(title)} | מפה לעם</title>
<style>body{{font-family:"Noto Sans Hebrew",Arial,sans-serif;max-width:560px;margin:48px auto;padding:0 16px;line-height:1.6;color:#1d2b36}}
h1{{font-size:22px}}code{{background:#f1f3f5;padding:2px 6px;border-radius:4px;word-break:break-all}}.risk{{background:#FDECEC;border:2px solid #C62828;padding:4px 12px;border-radius:6px;color:#5B1111;margin:12px 0}}.warn{{background:#fff3cd;padding:8px 12px;border-radius:6px}}
button{{font:inherit;padding:8px 20px;border-radius:6px;border:1px solid #888;background:#fff;cursor:pointer;margin-inline-end:8px}}.ok{{background:#0d5c63;color:#fff;border-color:#0d5c63}}</style>
</head><body>{body}</body></html>"""


def consent_answer(nonce, ok, user):
    """(redirect url or None, error text or None)."""
    with _lock:
        c = _consents.pop(nonce or "", None)
    if not c or c["exp"] < time.time() or not user or c["email"] != user["email"]:
        return None, "הבקשה פגה או לא שלכם. התחילו את החיבור מחדש מהאפליקציה."
    q = c["q"]
    sep = "&" if "?" in q["redirect_uri"] else "?"
    st = "&state=" + urllib.parse.quote(q["state"], safe="") if q.get("state") else ""
    if not ok:
        return q["redirect_uri"] + sep + "error=access_denied" + st, None
    code = secrets.token_urlsafe(32)
    with _lock:
        _codes[_sha(code)] = {"client": q["client_id"], "uri": q["redirect_uri"], "ch": q["code_challenge"],
                              "email": user["email"], "exp": time.time() + CODE_S}
    return q["redirect_uri"] + sep + "code=" + urllib.parse.quote(code) + st, None


def _issue(email, client, gid=None, request=None):
    at, rt = "oma_" + secrets.token_urlsafe(32), "omr_" + secrets.token_urlsafe(32)
    now = time.time()
    with _lock:
        st = _load()
        if not gid:
            gid = secrets.token_hex(8)
            mine = sorted((k for k, x in st["grants"].items() if x.get("email") == email), key=lambda k: st["grants"][k].get("used", 0))
            for k in mine[: max(0, len(mine) - MAX_GRANTS + 1)]:
                st["grants"].pop(k, None)
        g = st["grants"].get(gid) or {"email": email, "client": client, "created": int(now), "calls": 0}
        # the refresh token just replaced is kept as prev: presenting it again means it leaked
        g.update({"at": _sha(at), "aexp": int(now + ACCESS_S), "prev": g.get("rt"), "rt": _sha(rt), "rexp": int(now + REFRESH_S), "used": int(now)})
        st["grants"][gid] = g
        _save()
    return {"access_token": at, "token_type": "Bearer", "expires_in": ACCESS_S, "refresh_token": rt, "scope": "analysis"}


def token(form):
    gt = form.get("grant_type")
    if gt == "authorization_code":
        with _lock:
            c = _codes.pop(_sha(form.get("code") or ""), None)
        if not c or c["exp"] < time.time() or c["client"] != form.get("client_id") or c["uri"] != form.get("redirect_uri"):
            return 400, {"error": "invalid_grant"}
        v = form.get("code_verifier") or ""
        ch = base64.urlsafe_b64encode(hashlib.sha256(v.encode()).digest()).rstrip(b"=").decode()
        if not secrets.compare_digest(ch, c["ch"]):
            return 400, {"error": "invalid_grant", "error_description": "PKCE"}
        if not xauth.permitted(c["email"]):
            return 400, {"error": "invalid_grant"}
        return 200, _issue(c["email"], c["client"])
    if gt == "refresh_token":
        h = _sha(form.get("refresh_token") or "")
        with _lock:
            st = _load()
            gid = next((k for k, g in st["grants"].items() if g.get("rt") == h), None)
            g = st["grants"].get(gid) if gid else None
            reused = None if g else next((k for k, x in st["grants"].items() if x.get("prev") == h), None)
            if reused:      # an old refresh token again: someone else holds it, so end the grant (L7)
                st["grants"].pop(reused, None)
                _save()
        if not g or g["rexp"] < time.time() or form.get("client_id") != g["client"]:
            return 400, {"error": "invalid_grant"}
        if not xauth.permitted(g["email"]):
            return 400, {"error": "invalid_grant"}
        return 200, _issue(g["email"], g["client"], gid)
    return 400, {"error": "unsupported_grant_type"}


def revoke_token(tok):
    h = _sha(tok or "")
    with _lock:
        st = _load()
        for k in [k for k, g in st["grants"].items() if h in (g.get("at"), g.get("rt"))]:
            st["grants"].pop(k, None)
        _save()


def bearer(request):
    """(grant id, grant) for a valid access token, else (None, None)."""
    a = request.headers.get("authorization", "")
    if not a.lower().startswith("bearer "):
        return None, None
    h = _sha(a[7:].strip())
    with _lock:
        st = _load()
        for gid, g in st["grants"].items():
            if g.get("at") == h and g.get("aexp", 0) > time.time() and xauth.permitted(g["email"]):
                return gid, g
    return None, None


def my_grants(email):
    st = _load()
    out = []
    for gid, g in st["grants"].items():
        if g["email"] == email:
            c = st["clients"].get(g["client"], {})
            out.append({"id": gid, "client": c.get("name", "?"), "created": g.get("created"), "used": g.get("used"), "calls": g.get("calls", 0)})
    return sorted(out, key=lambda x: -(x["used"] or 0))


def drop_grant(email, gid):
    with _lock:
        st = _load()
        if st["grants"].get(gid, {}).get("email") == email:
            st["grants"].pop(gid)
            _save()
            return True
    return False


# ── the MCP itself ───────────────────────────────────────────────────────────

RECIPE_SCHEMA = {"type": "object", "description": "Analysis recipe: {steps: [...]}. First step {op:'source', from:<source id>}. "
                 "Ops: filter {where:[[field, op, value]]} (ops =, !=, in, not_in, >, >=, <, <=, contains, empty, not_empty); "
                 "within {bbox:[w,s,e,n]} or {polygon:[[lng,lat],...]}; group {by:[fields], agg:[{fn: count|sum|avg|median|min|max|distinct, field, as, label}]}; "
                 "join {from:<source id>, on:[field here, field there], fields:[...]} (town names matched loosely); "
                 "near {from:<source id>, within:<metres>, mode: count|nearest|none|any, where?:[[field, op, value]] (on the other source), sum?:<its number field> (count), take?:<its field> (nearest), as, label}: "
                 "count adds how many points of the other source lie within the distance (up to 10,000 m), nearest the metres to the nearest one (up to 50,000 m; none farther gives null), "
                 "none / any keep only rows with no / some point within the distance; "
                 "ratio {num, den, per, as, label}; sort {by, dir: asc|desc}; limit {n}; select {fields:[...]}. "
                 "Field names come from list_sources, or for an OVER layer (source id over:<table>) from describe_over_layer.",
                 "properties": {"steps": {"type": "array", "items": {"type": "object"}}}, "required": ["steps"]}

TOOLS = [
    {"name": "list_sources", "description": "The datasets the analysis can read, with their fields (id, type, Hebrew label), credit and licence. Call first.",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "list_recipes", "description": "Ready analyses with their parameters.", "inputSchema": {"type": "object", "properties": {}}},
    {"name": "run_recipe", "description": "Run a ready analysis by id with parameters, optionally only inside an area. Returns columns, up to 200 rows (more with limit), the total count, credits, and the steps it ran (a starting point for run_analysis).",
     "inputSchema": {"type": "object", "properties": {
         "id": {"type": "string"}, "params": {"type": "object"},
         "bbox": {"type": "array", "items": {"type": "number"}, "description": "[west, south, east, north]"},
         "polygon": {"type": "array", "items": {"type": "array", "items": {"type": "number"}}, "description": "one ring [[lng, lat], ...], 3 to 2,000 points; area_profile needs bbox or polygon"},
         "rows": {"type": "integer", "description": "rows to return, 1 to 2000, default 200"}}, "required": ["id"]}},
    {"name": "run_analysis", "description": "Run your own recipe over the sources (no SQL). Same answer as run_recipe. Steps: source, filter, within, group, join, ratio, sort, limit, select, and for OVER layers join_within {from: 'over:<polygon layer>', fields: [...], inside_only: true}, which gives each row the polygon it lies in (e.g. shelters per neighbourhood: source shelters, join_within neighbourhoods, group by the neighbourhood name). near measures distances to another source's points (e.g. welfare frames for the elderly with no school within 500 m: source welfare, filter audience, near {from: schools, within: 500, mode: none}); a recipe with near runs on our server, so its OVER layers are read here, up to 30,000 rows each. A recipe whose source is an OVER layer runs on OVER's database; a join to welfare/schools/settlements/verdicts there is limited to OVER layers up to 30,000 rows.",
     "inputSchema": {"type": "object", "properties": {"recipe": RECIPE_SCHEMA,
                                                      "rows": {"type": "integer", "description": "rows to return, 1 to 2000, default 200"}},
                     "required": ["recipe"]}},
    {"name": "search_over_layers", "description": "Search the ~1,800 map layers of OVER (גרסאות לעם, over.org.il: GovMap, ministries, municipalities) by words in their title or source. Any of them can be analysed as source over:<id> (the recipe runs on OVER's own database; gt tells points from polygons).",
     "inputSchema": {"type": "object", "properties": {"q": {"type": "string"}}, "required": ["q"]}},
    {"name": "describe_over_layer", "description": "List an OVER layer's fields: the real column names to use in recipes (often Latin, sometimes Hebrew), their types (number, date, text), Hebrew labels and distinct counts, plus row count, geometry type, credit and licence. Then use source over:<id> in run_analysis, or run_recipe over_table with params {table, by, sum}.",
     "inputSchema": {"type": "object", "properties": {"table": {"type": "string"}}, "required": ["table"]}},
    {"name": "map_link", "description": "A link to the analysis page for the person to open with its half-screen map: a ready analysis (id and params) or your own recipe (recipe, as in run_analysis), optionally with an area.",
     "inputSchema": {"type": "object", "properties": {"id": {"type": "string"}, "params": {"type": "object"}, "recipe": RECIPE_SCHEMA,
                                                      "polygon": {"type": "array", "items": {"type": "array", "items": {"type": "number"}}, "description": "one ring [[lng, lat], ...], up to 60 points"}}}},
]


def encode_recipe(rec):
    """The page's link form of a free recipe: base64url of compact JSON (static/js/analysis.js reads it)."""
    raw = json.dumps({"steps": rec.get("steps")}, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _rate(gid):
    now = time.time()
    xs = [t for t in _calls.get(gid, []) if now - t < 60]
    if len(xs) >= PER_MIN:
        _calls[gid] = xs
        return False
    xs.append(now)
    _calls[gid] = xs
    return True


def _is_call(m):
    return isinstance(m, dict) and m.get("jsonrpc") == "2.0" and m.get("method") == "tools/call" and m.get("id") is not None


def is_run(msg):
    """Whether this message runs a recipe: app.py takes analysis.slot for it before a worker thread."""
    p = msg.get("params") if _is_call(msg) else None
    return isinstance(p, dict) and p.get("name") in RUNS


def busy(msg, e):
    return {"jsonrpc": "2.0", "id": msg.get("id"), "result": {"isError": True, "content": [{"type": "text", "text": str(e)}]}}


def _trim(out, rows):
    n = rows if isinstance(rows, int) and 1 <= rows <= analysis.MAX_OUT else 200
    out = dict(out)
    out.pop("geo", None)
    out["rows_returned"] = min(n, len(out["rows"]))
    out["rows"] = out["rows"][:n]
    return out


def call_tool(name, args, base):
    try:
        return _call_tool(name, args, base)
    except (analysis.Loading, overtab.Loading) as e:
        return {"loading": True, "message": str(e), "retry_after_seconds": 15,
                "note": "The OVER layer is being read in the background. Call the same tool again in about 15 seconds."}
    except overtab.OverError as e:
        raise analysis.RecipeError(str(e))


def _call_tool(name, args, base):
    if name == "search_over_layers":
        return {"layers": overtab.search(str(args.get("q") or "")[:100], 25), "max_rows": overtab.MAX_ROWS}
    if name == "describe_over_layer":
        return overtab.describe(str(args.get("table") or "").removeprefix("over:"))
    if name == "list_sources":
        return analysis.describe_sources()
    if name == "list_recipes":
        return [{k: r[k] for k in ("id", "title", "about", "params") if k in r} | ({"needs": "bbox or polygon"} if r.get("area") == "required" else {}) for r in analysis.RECIPES]
    if name == "run_recipe":
        bbox, poly = args.get("bbox"), args.get("polygon")
        area = {"bbox": bbox} if bbox else {"polygon": poly} if poly else None
        return _trim(analysis.run_recipe(str(args.get("id")), args.get("params") or {}, area), args.get("rows"))
    if name == "run_analysis":
        return _trim(analysis.run(args.get("recipe") or {}), args.get("rows"))
    if name == "map_link" and isinstance(args.get("recipe"), dict):
        rec = args["recipe"]
        analysis.validate(rec)
        q = {"r": "custom", "q": encode_recipe(rec)}
        poly = args.get("polygon")
        if isinstance(poly, list) and 3 <= len(poly) <= 60:
            q["a"] = ";".join(f"{float(x):.4f},{float(y):.4f}" for x, y in poly)
        url = base + "/analysis?" + urllib.parse.urlencode(q)
        if len(url) > 6000:
            raise analysis.RecipeError("המתכון ארוך מדי לקישור")
        return {"url": url}
    if name == "map_link":
        rid = str(args.get("id"))
        if not any(r["id"] == rid for r in analysis.RECIPES):
            raise analysis.RecipeError(f"אין מתכון בשם {rid}")
        q = {"r": rid, **{k: v for k, v in (args.get("params") or {}).items() if isinstance(v, (str, int, float)) and len(str(v)) < 80}}
        return {"url": base + "/analysis?" + urllib.parse.urlencode(q)}
    raise KeyError(name)


def handle(msg, gid, g, base, person_rate=None):
    """One JSON-RPC message -> answer dict, or None for a notification. person_rate(email) is the
    page's own budget (30 a minute, 2,000 a day per person), shared by all of a person's connections."""
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0":
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid Request"}}
    mid, method, params = msg.get("id"), msg.get("method"), msg.get("params") or {}
    if mid is None:
        return None
    ok = lambda r: {"jsonrpc": "2.0", "id": mid, "result": r}
    if method == "initialize":
        return ok({"protocolVersion": VERSION if params.get("protocolVersion") in (None, VERSION) else params.get("protocolVersion", VERSION),
                   "capabilities": {"tools": {}},
                   "serverInfo": {"name": "omap-analysis", "title": "מפה לעם: ניתוח נתונים", "version": "1"},
                   "instructions": "Analysis over Israeli open data that the map מפה לעם (omap.org.il) shows: welfare frames, "
                                   "schools, CBS settlements, Land Registry verdicts, and any map layer of OVER (גרסאות לעם), run on OVER's database, "
                                   "with spatial joins between OVER layers (join_within) (search_over_layers, describe_over_layer, then source over:<id>). Call list_sources, then list_recipes or run_analysis. "
                                   "Answer the person in their language; credit the sources each answer returns."})
    if method == "ping":
        return ok({})
    if method == "tools/list":
        return ok({"tools": TOOLS})
    if method == "tools/call":
        if not _rate(gid) or (person_rate and params.get("name") in RUNS and not person_rate(g.get("email"))):
            return ok({"isError": True, "content": [{"type": "text", "text": "יותר מדי קריאות. נסו שוב בעוד דקה."}]})
        with _lock:
            g["calls"] = g.get("calls", 0) + 1
            g["used"] = int(time.time())
        try:
            res = call_tool(params.get("name"), params.get("arguments") or {}, base)
        except KeyError:
            return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32602, "message": "unknown tool"}}
        except analysis.RecipeError as e:
            return ok({"isError": True, "content": [{"type": "text", "text": str(e)}]})
        except (ValueError, TypeError, AttributeError):    # a malformed argument (security review L7)
            return ok({"isError": True, "content": [{"type": "text", "text": "ארגומנט לא תקין לכלי הזה."}]})
        text = json.dumps(res, ensure_ascii=False, separators=(",", ":"))
        return ok({"content": [{"type": "text", "text": text}], "structuredContent": res if isinstance(res, dict) else {"items": res}})
    return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": "Method not found"}}
