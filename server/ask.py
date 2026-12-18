"""A question in plain words turned into an editable analysis recipe (stage 4, plan section 9.12).

The page sends the question; this module asks a language model (DeepSeek's OpenAI-compatible
chat API, secret DEEPSEEK_API_KEY, server side only) to write a recipe for server/analysis.py,
letting it search and describe OVER layers and try a recipe before it answers. The page then
opens the recipe in the builder, where the person sees every step and can change it. The model
is never named to the person, and nothing of theirs but the question goes out (no e-mail).

Spending: every call's tokens are priced (ASK_PRICE_* in US dollars per million tokens, ASK_USD_ILS)
and added to the person's total, kept in storage state/ask.json (server/keep.py). A person may spend
up to ASK_LIMIT_ILS (0.5 by default) in all; the people in ASK_ADMINS may raise anyone's limit on
the analysis page. The question text itself is never stored or logged.
"""
import json, os, re, threading, time, urllib.error, urllib.request

from server import analysis, keep, overtab

URL = os.environ.get("ASK_API_URL", "https://api.deepseek.com/chat/completions")
MODEL = os.environ.get("ASK_MODEL", "deepseek-chat")
MAX_ROUNDS = 7
MAX_TOKENS = 1800
MAX_Q = 600


def _f(name, default):
    try:
        return float(os.environ.get(name, default))
    except ValueError:
        return float(default)


def prices():
    # US dollars per million tokens: input from the cache, input not cached, output
    return _f("ASK_PRICE_HIT", 0.028), _f("ASK_PRICE_IN", 0.28), _f("ASK_PRICE_OUT", 0.42), _f("ASK_USD_ILS", 3.7)


def default_limit():
    return _f("ASK_LIMIT_ILS", 0.5)


def daily_cap():
    # the whole site's spending a UTC day, whatever the number of accounts (security review M3)
    return _f("ASK_DAILY_ILS", 20.0)


def enabled():
    return bool(os.environ.get("DEEPSEEK_API_KEY"))


def admins():
    return {x for x in os.environ.get("ASK_ADMINS", "").lower().replace(",", " ").split() if x}


def is_admin(email):
    return (email or "").lower() in admins()


# ── the spending book ────────────────────────────────────────────────────────

_lock = threading.Lock()
_book = None          # {"u": {email: {"s": spent ILS, "n": questions, "l": limit ILS or absent, "t": last}}}
_busy = set()         # people with a question running
_gate = threading.BoundedSemaphore(3)


def _load():
    global _book
    if _book is None:
        b = keep.load("ask")
        _book = b if isinstance(b, dict) and isinstance(b.get("u"), dict) else {"u": {}}
    return _book


def account(email):
    with _lock:
        u = _load()["u"].get(email.lower(), {})
        lim = u.get("l", default_limit())
        return {"spent": round(u.get("s", 0.0), 4), "limit": lim, "left": round(max(0.0, lim - u.get("s", 0.0)), 4),
                "questions": u.get("n", 0), "custom": "l" in u}


def _charge(email, ils):
    with _lock:
        u = _load()["u"].setdefault(email.lower(), {})
        u["s"] = u.get("s", 0.0) + ils
        u["t"] = int(time.time())
        d, today = _book.setdefault("d", {}), time.strftime("%Y-%m-%d", time.gmtime())
        if d.get("date") != today:
            d.clear()
            d["date"] = today
        d["s"] = d.get("s", 0.0) + ils
        snap = json.loads(json.dumps(_book))
    keep.save("ask", snap)


def day_spent():
    with _lock:
        d = _load().get("d") or {}
        return d.get("s", 0.0) if d.get("date") == time.strftime("%Y-%m-%d", time.gmtime()) else 0.0


def _count(email):
    with _lock:
        u = _load()["u"].setdefault(email.lower(), {})
        u["n"] = u.get("n", 0) + 1


def set_limit(email, limit):
    """limit in ILS, or None for the default."""
    email = (email or "").strip().lower()
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email) or len(email) > 200:
        raise ValueError("כתובת לא תקינה")
    with _lock:
        u = _load()["u"].setdefault(email, {})
        if limit is None:
            u.pop("l", None)
        else:
            if not 0 <= limit <= 1000:
                raise ValueError("תקרה בין 0 ל-1,000 ש\"ח")
            u["l"] = round(float(limit), 2)
        snap = json.loads(json.dumps(_book))
    keep.save("ask", snap)
    return account(email)


def users():
    with _lock:
        book = _load()["u"]
        out = []
        for e, u in book.items():
            lim = u.get("l", default_limit())
            out.append({"email": e, "spent": round(u.get("s", 0.0), 4), "limit": lim, "custom": "l" in u,
                        "questions": u.get("n", 0), "last": u.get("t")})
    return sorted(out, key=lambda x: -(x["last"] or 0))


def _cost(usage):
    hit, miss, out, rate = prices()
    if not isinstance(usage, dict):
        return 0.0
    p_hit = usage.get("prompt_cache_hit_tokens")
    p_miss = usage.get("prompt_cache_miss_tokens")
    if p_hit is None or p_miss is None:
        p_hit, p_miss = 0, usage.get("prompt_tokens", 0)
    usd = (p_hit * hit + p_miss * miss + usage.get("completion_tokens", 0) * out) / 1e6
    return usd * rate


# ── what the model is told ───────────────────────────────────────────────────

def _values(sid, field, cap=40):
    """A built-in source's distinct values of a text field, most common first, or None when many."""
    rows, _ = analysis.source_rows(sid)
    n = {}
    for r in rows:
        v = r.get(field)
        if isinstance(v, str) and v:
            n[v] = n.get(v, 0) + 1
    return [v for v, _ in sorted(n.items(), key=lambda x: -x[1])][:cap] if 0 < len(n) <= cap else None


def _system():
    src = []
    for s in analysis.describe_sources():
        fields = {}
        for f in s["fields"]:
            d = f"{f['label']} ({f['type']})"
            vals = _values(s["id"], f["id"], 25) if f["type"] == "text" else None
            if vals:
                d += " values: " + " | ".join(vals)
            fields[f["id"]] = d
        src.append({"id": s["id"], "label": s["label"], "fields": fields})
    return f"""You turn a question in Hebrew (or another language) about Israeli open data into a recipe for a fixed analysis engine.
The person sees the recipe as editable steps in a builder, so keep it simple and correct. Never write SQL or code.

Recipe: {{"steps": [...]}}. The first step is {{"op": "source", "from": <source id>}}.
Steps:
- filter {{"where": [[field, op, value], ...]}}; ops =, !=, in, not_in, >, >=, <, <=, contains, empty, not_empty.
- group {{"by": [fields], "agg": [{{"fn": count|sum|avg|median|min|max|distinct, "field": f, "as": name, "label": Hebrew}}]}}.
- join {{"from": <source id>, "on": [field here, field there], "fields": [...]}} (town names matched loosely; settlements has population by town).
- join_within {{"from": "over:<polygon layer>", "fields": [...], "inside_only": true}}: each row gets the polygon it lies in. Only when the source and the polygons are both OVER layers, and before group.
- near {{"from": <source id>, "within": metres, "mode": count|nearest|none|any, "where"?: [[f, op, v]], "sum"?: field (count), "take"?: field (nearest), "as": name, "label": Hebrew}}: what another source has near each row. count up to 10,000 m; nearest up to 50,000 m; none / any keep only rows with no / some point within the distance.
- ratio {{"num", "den", "per", "as", "label"}}; sort {{"by", "dir": asc|desc}}; limit {{"n"}}. Do not use select.
Names you make up ("as") are lower-case latin letters, digits and _. Labels are short Hebrew.
Do not add an area step (within): the page applies the area the person picks on the map. If the question names a town, filter by the town field instead.

Built-in sources: {json.dumps(src, ensure_ascii=False)}
Any of about 1,800 OVER (גרסאות לעם) map layers is a source too, as "over:<table id>": GovMap, ministries, municipalities, and OpenStreetMap (osm_health, osm_education, osm_shelters, osm_transport_stops, osm_shops, osm_food, osm_leisure, ...). Find them with search_over_layers and read their real field names with describe_over_layer before using them. Field names must be exactly as listed.
Coded fields: never guess what a code means. When a layer has a code and a text description of it (for example SHLAV_CHINUH and TEUR_SHLAV_HINUH), filter on the description with real values from field_values; "high school" is every value with "עליונה", kindergartens are "גן ילדים".
Filter values must be real values of the field: for built-in sources they are listed above (e.g. the elderly are "אזרחים ותיקים", not "קשישים"); for other fields call field_values. Prefer "=" or "in" with real values over "contains".
Size: a recipe that runs here (any near step, or a join of our own sources) copies each OVER layer, up to 30,000 rows. For a bigger OVER point layer counted by town or area, use join_within with an OVER polygon layer of towns or areas and group: that runs at OVER with no size limit. If test_recipe says a layer is too big, change the recipe that way or pick a smaller layer; never answer with a recipe that failed.
near and areas: when the rows are areas (polygon layers such as statistical areas, neighbourhoods, plans), near measures from the area's edge and a point inside it is 0 m away. So "in the area" / "בשטח" / "בתוכו" means within 1; "near" / "ליד" / "בקרבת" means a distance (default 1000 for areas, 500 for points). Say in explain which you chose.
Match what the question names: when it names a kind (high schools, elementary schools, clinics, a stream or sector), pick a source that has that kind as a field and filter it in near's where. The built-in "schools" source has stage (שלב חינוך): high schools are stage contains "עליונה", elementary "יסודי", junior high "חט\"ב"; it has no kindergartens. A source without the kind (for example an OVER layer of all education institutions with only names and coordinates) is wrong for such a question. If no source has the kind, say so in explain.
Use test_recipe to try your recipe (at most twice). If it returns 0 rows, a filter value is almost surely wrong: check it with field_values and fix it before answering.

The map: every row with a place is drawn (an area as its outline, rows grouped by town as the town's area, a point as a circle), coloured by one number and sized by another. Say how in "show":
- value: the number that answers the question (a count, a ratio per 1,000, an average, a distance); null for a list that only shows where (none / any, a filter).
- size: an amount for the circle size (a count or a sum, e.g. the frames behind a ratio, the pupils); null when nothing fits. Never the same ratio or distance as value.
- scale: "dist" for a distance (far is bad), "div" for a change that can go below 0, else "seq".

When done, answer with ONLY a JSON object, no prose around it:
{{"title": "<short Hebrew title>", "explain": "<one or two Hebrew sentences: what the recipe does and any assumption you made>", "steps": [...], "show": {{"value": <name or null>, "size": <name or null>, "scale": "seq|dist|div"}}}}
If the data cannot answer the question, answer {{"title": "", "explain": "<Hebrew: why, and what is close>", "steps": []}}.
Never use the em dash character."""


TOOLS = [
    {"type": "function", "function": {"name": "search_over_layers", "description": "Search OVER's map layers by words (Hebrew works best). Returns ids, titles, row counts and sources.",
                                      "parameters": {"type": "object", "properties": {"q": {"type": "string"}}, "required": ["q"]}}},
    {"type": "function", "function": {"name": "describe_over_layer", "description": "An OVER layer's fields: real names, types, Hebrew labels; also its geometry type.",
                                      "parameters": {"type": "object", "properties": {"table": {"type": "string"}}, "required": ["table"]}}},
    {"type": "function", "function": {"name": "field_values", "description": "The most common values of a field, with counts: a built-in source, or an OVER layer as \"over:<table id>\".",
                                      "parameters": {"type": "object", "properties": {"source": {"type": "string"}, "field": {"type": "string"}}, "required": ["source", "field"]}}},
    {"type": "function", "function": {"name": "test_recipe", "description": "Run a recipe and get its row count, columns and first rows, or the error.",
                                      "parameters": {"type": "object", "properties": {"steps": {"type": "array", "items": {"type": "object"}}}, "required": ["steps"]}}},
]


def _over_values(sid, f):
    """The most common values of an OVER layer's field with their counts (a group run, on OVER
    when it can, else on the layer read here)."""
    out = analysis.run({"steps": [{"op": "source", "from": sid},
                                  {"op": "group", "by": [f], "agg": [{"fn": "count", "as": "n", "label": "n"}]},
                                  {"op": "sort", "by": "n", "dir": "desc"}, {"op": "limit", "n": 40}]})
    return [[r.get(f), r.get("n")] for r in out["rows"]]


def _tool(name, args, tests):
    try:
        if name == "search_over_layers":
            ls = overtab.search(str(args.get("q") or "")[:100], 15)
            return [{"id": "over:" + l["id"], "title": l.get("title"), "rows": l.get("n"), "source": l.get("credit")} for l in ls]
        if name == "describe_over_layer":
            d = overtab.describe(str(args.get("table") or "").removeprefix("over:"))
            return {"label": d.get("label"), "geometry": d.get("geometry"), "rows": d.get("rows"),
                    "fields": [{"id": f["id"], "type": f["type"], "label": f["label"]} for f in d.get("fields", [])][:80]}
        if name == "field_values":
            sid, f = str(args.get("source") or ""), str(args.get("field") or "")
            if sid.startswith("over:"):
                return {"values": _over_values(sid, f)}
            if sid not in analysis.SOURCES or f not in analysis.SOURCES[sid]["fields"]:
                return {"error": "a built-in source and one of its fields"}
            return {"values": _values(sid, f, 60) or "too many distinct values; use contains"}
        if name == "test_recipe":
            if tests[0] >= 2:
                return {"error": "no more tests: give your final answer"}
            tests[0] += 1
            out = analysis.run({"steps": args.get("steps") or []})
            tests.append(json.dumps(args.get("steps") or [], sort_keys=True))     # passed
            res = {"rows": out["n"], "columns": [c["label"] for c in out["columns"]], "first": out["rows"][:3]}
            if not out["n"]:
                res["hint"] = "0 rows: check every filter value with field_values (or describe_over_layer), then fix the recipe"
            return res
    except analysis.Loading:
        return {"note": "the layer is being read; assume the fields from describe_over_layer and answer"}
    except (analysis.RecipeError, overtab.OverError) as e:
        return {"error": str(e)}
    return {"error": "unknown tool"}


def _chat(messages):
    body = json.dumps({"model": MODEL, "messages": messages, "tools": TOOLS, "temperature": 0.1,
                       "max_tokens": MAX_TOKENS}, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(URL, data=body, method="POST", headers={
        "Content-Type": "application/json", "Authorization": "Bearer " + os.environ.get("DEEPSEEK_API_KEY", "")})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        print("ask: model answered", e.code, flush=True)
        if e.code in (429, 503):
            raise AskError("השירות עמוס כרגע. נסו שוב בעוד דקה.")
        raise AskError("לא הצלחנו לתרגם את השאלה כרגע. נסו שוב מאוחר יותר.")
    except (urllib.error.URLError, TimeoutError, ValueError):
        raise AskError("לא הצלחנו לתרגם את השאלה כרגע. נסו שוב מאוחר יותר.")


class AskError(Exception):
    pass


def _final(text):
    m = re.search(r"\{.*\}", text or "", re.S)
    if not m:
        return None
    try:
        d = json.loads(m.group(0))
    except ValueError:
        return None
    return d if isinstance(d, dict) and isinstance(d.get("steps"), list) else None


# ── background jobs: a question takes up to a minute or more, longer than a request may stay open ──

_jobs = {}            # id -> {"email", "t", "done", "out" | "error"}


def start(email, question):
    """Checks what can be checked at once, then runs the question in a thread. -> job id."""
    import secrets
    q = re.sub(r"\s+", " ", str(question or "")).strip()
    if len(q) < 4:
        raise AskError("כתבו שאלה")
    if not enabled():
        raise AskError("שאלה חופשית עוד לא פעילה באתר.")
    if account(email)["left"] <= 0:
        raise AskError(CAP_MSG)
    if day_spent() >= daily_cap() and not is_admin(email):
        raise AskError(DAY_MSG)
    now = time.time()
    with _lock:
        for k in [k for k, j in _jobs.items() if now - j["t"] > 900]:
            _jobs.pop(k)
        if any(j["email"] == email.lower() and not j["done"] for j in _jobs.values()):
            raise AskError("שאלה קודמת שלכם עוד בעבודה.")
        jid = secrets.token_urlsafe(12)
        _jobs[jid] = {"email": email.lower(), "t": now, "done": False}

    def work():
        try:
            out = {"out": ask(email, question)}
        except AskError as e:
            out = {"error": str(e)}
        except Exception as e:  # noqa: BLE001
            print("ask: failed", repr(e)[:200], flush=True)
            out = {"error": "לא הצלחנו לתרגם את השאלה כרגע. נסו שוב מאוחר יותר."}
        with _lock:
            if jid in _jobs:
                _jobs[jid].update(out, done=True)
    threading.Thread(target=work, daemon=True).start()
    return jid


def job(email, jid):
    with _lock:
        j = _jobs.get(str(jid))
        if not j or j["email"] != email.lower():
            return None
        return {"done": j["done"], "seconds": int(time.time() - j["t"]),
                **({"error": j["error"]} if "error" in j else {}), **(j.get("out") or {})}


DAY_MSG = "השאלה החופשית הגיעה לתקרת השימוש היומית של האתר. נסו שוב מחר, או בנו את הניתוח בבונה."
CAP_MSG = "הגעתם לתקרת השימוש בשאלות חופשיות. אפשר להמשיך לבנות ניתוחים בבונה, או לבקש הרחבה מצוות האתר."


def ask(email, question):
    """-> {title, explain, recipe {steps} or None, cost, account}. Raises AskError."""
    q = re.sub(r"\s+", " ", str(question or "")).strip()[:MAX_Q]
    if len(q) < 4:
        raise AskError("כתבו שאלה")
    if not enabled():
        raise AskError("שאלה חופשית עוד לא פעילה באתר.")
    if account(email)["left"] <= 0:
        raise AskError(CAP_MSG)
    if day_spent() >= daily_cap() and not is_admin(email):
        raise AskError(DAY_MSG)
    key = email.lower()
    with _lock:
        if key in _busy:
            raise AskError("שאלה קודמת שלכם עוד בעבודה.")
        _busy.add(key)
    try:
        if not _gate.acquire(timeout=20):
            raise AskError("השירות עמוס כרגע. נסו שוב בעוד דקה.")
        try:
            return _ask(email, q)
        finally:
            _gate.release()
    finally:
        with _lock:
            _busy.discard(key)


def _try(steps, tests):
    """None when the recipe runs (or was already tested as it is, or a layer is still loading);
    else the error, in Hebrew."""
    steps = [s for s in steps if isinstance(s, dict) and s.get("op") != "within"]
    if json.dumps(steps, sort_keys=True) in tests[1:]:
        return None
    try:
        analysis.run({"steps": steps})
    except analysis.Loading:
        return None
    except analysis.RecipeError as e:
        return str(e)
    except Exception as e:  # noqa: BLE001
        return f"{e}"[:300]
    return None


def _ask(email, q):
    _count(email)
    msgs = [{"role": "system", "content": _system()}, {"role": "user", "content": q}]
    spent, tests, ans, fixed = 0.0, [0], None, False
    for rnd in range(MAX_ROUNDS):
        last = rnd == MAX_ROUNDS - 1
        if last:
            msgs.append({"role": "user", "content": "Give your final JSON answer now, without calling tools."})
        r = _chat(msgs)
        c = _cost(r.get("usage"))
        spent += c
        _charge(email, c)
        msg = (r.get("choices") or [{}])[0].get("message") or {}
        calls = msg.get("tool_calls") or []
        if calls and not last:
            msgs.append({"role": "assistant", "content": msg.get("content") or "", "tool_calls": calls})
            for tc in calls[:4]:
                try:
                    args = json.loads(tc.get("function", {}).get("arguments") or "{}")
                except ValueError:
                    args = {}
                res = _tool(tc.get("function", {}).get("name"), args, tests)
                msgs.append({"role": "tool", "tool_call_id": tc.get("id"),
                             "content": json.dumps(res, ensure_ascii=False, default=str)[:6000]})
            for tc in calls[4:]:
                msgs.append({"role": "tool", "tool_call_id": tc.get("id"), "content": '{"error": "too many calls at once"}'})
            if account(email)["left"] <= 0:
                break
            continue
        ans = _final(msg.get("content"))
        if ans and ans.get("steps") and not fixed:
            err = _try(ans["steps"], tests)
            if err:                                    # one round to fix a recipe that fails
                fixed = True
                msgs.append({"role": "assistant", "content": msg.get("content") or ""})
                msgs.append({"role": "user", "content": f"Running your recipe failed: {err[:500]}\nFix it (field names exactly as describe_over_layer lists them; a smaller or different layer if it is too big) and answer with the JSON again, without calling tools. If it cannot work, answer with empty steps and say why in explain."})
                r = _chat(msgs)
                c = _cost(r.get("usage"))
                spent += c
                _charge(email, c)
                ans = _final(((r.get("choices") or [{}])[0].get("message") or {}).get("content"))
                if ans and ans.get("steps"):
                    err = _try(ans["steps"], tests)
                    if err:
                        ans = {"title": ans.get("title") or "", "steps": [],
                               "explain": "לא הצלחנו לבנות מתכון שרץ על השאלה הזו: " + err[:300]}
        break
    if not ans:
        raise AskError("לא הצלחנו לתרגם את השאלה למתכון. נסו לנסח אותה אחרת, או לבנות אותה בבונה.")
    steps = [s for s in ans["steps"] if isinstance(s, dict) and s.get("op") != "within"]
    rec = {"steps": steps} if steps else None
    sh = ans.get("show")
    if rec and isinstance(sh, dict):          # checked against the result's columns when it runs (analysis.present)
        rec["show"] = {k: sh.get(k) for k in ("value", "size", "scale") if isinstance(sh.get(k), str) or sh.get(k) is None}
    note = ""
    if rec:
        try:
            analysis.validate(rec)
        except analysis.RecipeError as e:
            rec, note = None, str(e)
    clean = lambda s, n: re.sub("\u2014", ",", str(s or ""))[:n]
    return {"title": clean(ans.get("title"), 80), "explain": clean(ans.get("explain"), 500) or note,
            "recipe": rec, "cost": round(spent, 4), "account": account(email)}
