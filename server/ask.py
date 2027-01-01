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
MAX_ROUNDS = 10       # model calls for one question (searches, reads, tests and the answer)
MAX_CALLS = 6         # tool calls the model may make at once
MAX_TOKENS = 2400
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
        b = keep.must("ask")          # storage down: refused, never an empty book saved over the real one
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

def _values(sid, field, cap=40, contains=None):
    """A built-in source's distinct values of a text field, most common first, or None when many."""
    rows, _ = analysis.source_rows(sid)
    n = {}
    c = analysis.fold(contains) if contains else None
    for r in rows:
        v = r.get(field)
        if isinstance(v, str) and v and (c is None or c in analysis.fold(v)):
            n[v] = n.get(v, 0) + 1
    return [v for v, _ in sorted(n.items(), key=lambda x: -x[1])][:cap] if 0 < len(n) <= cap else None


# Layers that many questions need, found in OVER's catalogue by title (ids change when OVER
# publishes a layer again), each with what it is for. analysis.MUNI holds the town outlines.
ANCHORS = [
    ("towns", None, "local authority boundaries (cities, local and regional councils); for join_within to give each point its authority; name field muni_heb"),
    ("ys", None, "settlements of Judea and Samaria (outlines); name field name_name"),
    ("statpop", "אזורים סטטיסטיים 2022 נתוני אוכלוסייה", "CBS statistical areas 2022 with population (Pop_Total, ages); the finest unit with population; town name SHEM_YISHUV"),
    ("socio", "מדד חברתי כלכלי 2019 לאזורים סטטיסטיים", "CBS socio-economic cluster (1 low to 10 high) per statistical area 2011"),
    ("hoods", "שכונות המרכז למיפוי ישראל", "neighbourhoods (outlines), with their town"),
]
_anchor = {"t": 0, "v": []}

# One layer per common subject, so the same question gets the same layer every time (kindergartens
# came once from govmap_18, once from append_kindergarten). govmap_18 held 51,468 stacked rows until
# OVER rebuilt it on 2026-12-19: 21,872 kindergartens of the Ministry of Education, with supervision
# and sector, against append_kindergarten's 11,149.
PREFER = [
    ("schools", "schools", "the built-in source (one row per school, with pupils, stage, stream); for near, its points"),
    ("kindergartens", "over:govmap_18_5e512807_af3fceaf", "Ministry of Education, one row per kindergarten; town shem_yishuv, code semel_misgeret_irgunit"),
    ("pharmacies", "over:govmap_104_c6441e05_de0691e7", "Ministry of Health; town city_desc"),
    ("fuel stations", "over:govmap_228305_af2b1090_84ecfadc", "MAPI"),
    ("bus stops", "over:append_bus_stops_61bf506b", "one row per stop; town CityName"),
    ("shelters", "over:govmap_417_bbd1243d_ece1cf3b", "MAPI, one load; no town field (join_within). Not govmap_226453: its full table keeps every past load (86,630 rows, 21,661 in force)"),
    ("authorities with population", "authorities", "built-in; boundaries for join_within: over:govmap_125_eddf0e6e_53d1b1e3"),
    ("settlements with population", "settlements", "built-in"),
    ("crime by offence type (vehicle theft, burglary)", "crime", "built-in: Israel Police cases per year (2021 to September 2026), town and offence type"),
    ("crime over many years, before 2021, or a town's trend per resident", "crime_series", "built-in: distinct cases per year 2010 to September 2026, settlement or regional council, group, with that year's residents"),
    ("crime by offence group or all crime (violence, property)", "crime_groups", "built-in: distinct cases per year, town and group, and the group \"כל העבירות\""),
    ("crime by statistical area or neighbourhood", "crime_areas", "built-in: the latest year by CBS 2011 statistical area and type (crime_area_groups by group)"),
    ("population of statistical areas", "stat_areas", "built-in: CBS 2011 areas with 2022 population, the police's division"),
    ("population of the 2022 statistical areas", "stat_areas_2022", "built-in: CBS 2022 areas with 2024 population (also OVER's layer over:append_cbs_pub_file_a74ad779_a13c151c, key YISHUV_STAT22)"),
    ("2011 to 2022 statistical areas", "stat_area_xwalk", "built-in CBS crosswalk, `moves` true where an area was not split (also over:append_cbs_pub_file_9d5efea1_467188e7_74c626c4, a table without geometry, only at OVER's engine)"),
]

# Subjects whose data is a built-in source and not an OVER map layer: the layer search names the
# source, since a question about crime once got "OVER has no crime data" (the police tables have no
# geometry, so the geo catalogue never lists them).
BUILTIN_WORDS = [
    (("פשיע", "עביר", "גניב", "פריצ", "משטר", "אלימות", "תקיפ", "סמים", "שוד", "רצח", "הצתות", "מרמה", "crime", "police", "theft"),
     "crime", "Israel Police cases: crime (by year, town and offence type), crime_groups (by offence group, a case counted once), crime_series (2010 on, by settlement or council and group, with residents), crime_areas and crime_area_groups (by statistical area, the latest year). Not OVER layers: use them as the source."),
]


def _prefer():
    out = []
    for what, sid, note in PREFER:
        if sid.startswith("over:"):
            try:
                overtab.meta(sid[5:])
            except overtab.OverError:
                continue
        out.append({"subject": what, "source": sid, "note": note})
    return out


def _anchors():
    """[{id, title, rows, use, geometry, fields}] for ANCHORS, resolved once in 6 hours."""
    if time.time() - _anchor["t"] < 6 * 3600 and _anchor["v"]:
        return _anchor["v"]
    out = []
    try:
        for key, q, use in ANCHORS:
            if key == "towns":
                t = analysis.MUNI[0][0]
            elif key == "ys":
                t = analysis.MUNI[1][0]
            else:
                hit = overtab.search(q, 1)
                if not hit:
                    continue
                t = hit[0]["id"]
            try:
                r = overtab.meta(t)
            except overtab.OverError:
                continue
            out.append({"id": "over:" + t, "title": overtab.title(r), "rows": r.get("n"), "use": use})
        p = overtab.peek([a["id"][5:] for a in out], timeout=8, fields=12)
        for a in out:
            a.update(p.get(a["id"][5:]) or {})
    except overtab.OverError:
        return _anchor["v"]
    _anchor.update(t=time.time(), v=out)
    return out


# Worked examples, each a real question and a recipe that runs. A layer named here that is no
# longer in OVER's catalogue drops its example (`_examples`).
EXAMPLES = [
    ("כמה מסגרות רווחה לקשישים יש לכל 1,000 תושבים בכל יישוב?",
     "built-in source; filter on a real value; group by town; join the population; ratio; sort.",
     {"title": "מסגרות לאזרחים ותיקים לכל 1,000 תושבים", "assumptions": ["\"קשישים\" הם הקהל \"אזרחים ותיקים\" במאגר", "רק יישובים עם 2,000 תושבים לפחות"],
      "steps": [{"op": "source", "from": "welfare"}, {"op": "filter", "where": [["audience", "=", "אזרחים ותיקים"]]},
                {"op": "group", "by": ["town"], "agg": [{"fn": "count", "as": "frames", "label": "מסגרות"}]},
                {"op": "join", "from": "settlements", "on": ["town", "town"], "fields": ["population"]},
                {"op": "filter", "where": [["population", ">=", 2000]]},
                {"op": "ratio", "num": "frames", "den": "population", "per": 1000, "as": "per1000", "label": "מסגרות לכל 1,000 תושבים"},
                {"op": "sort", "by": "per1000", "dir": "desc"}],
      "show": {"value": "per1000", "size": "frames", "scale": "seq"}}),
    ("כמה תחנות אוטובוס יש לכל 1,000 תושבים בכל יישוב?",
     "an OVER layer with its own town field: group by it, then join our population. A layer over 30,000 rows still works: the group runs at OVER and the join here.",
     {"title": "תחנות אוטובוס לכל 1,000 תושבים", "assumptions": ["היישוב של כל תחנה לפי השדה CityName בשכבת התחנות"],
      "steps": [{"op": "source", "from": "over:append_bus_stops_61bf506b"},
                {"op": "group", "by": ["CityName"], "agg": [{"fn": "count", "as": "stops", "label": "תחנות"}]},
                {"op": "join", "from": "settlements", "on": ["CityName", "town"], "fields": ["population"]},
                {"op": "filter", "where": [["population", ">=", 2000]]},
                {"op": "ratio", "num": "stops", "den": "population", "per": 1000, "as": "per1000", "label": "תחנות לכל 1,000 תושבים"},
                {"op": "sort", "by": "per1000", "dir": "desc"}],
      "show": {"value": "per1000", "size": "stops", "scale": "seq"}}),
    ("כמה מקלטים יש בכל רשות מקומית?",
     "a layer without a town field: join_within the authority boundaries gives each point its authority, then group.",
     {"title": "מקלטים לפי רשות מקומית", "assumptions": ["שכבת המקלטים של המרכז למיפוי ישראל; מקלט מחוץ לכל רשות לא נספר"],
      "steps": [{"op": "source", "from": "over:govmap_417_bbd1243d_ece1cf3b"},
                {"op": "join_within", "from": "over:govmap_125_eddf0e6e_53d1b1e3", "fields": ["muni_heb"], "inside_only": True},
                {"op": "group", "by": ["muni_heb"], "agg": [{"fn": "count", "as": "shelters", "label": "מקלטים"}]},
                {"op": "sort", "by": "shelters", "dir": "desc"}],
      "show": {"value": "shelters", "size": None, "scale": "seq"}}),
    ("כמה בתי מרקחת יש לכל 1,000 תושבים בכל רשות מקומית?",
     "per capita by AUTHORITY: join_within the boundaries with the code, group, join the built-in authorities by code (never settlements by name), a population floor, ratio.",
     {"title": "בתי מרקחת לכל 1,000 תושבים לפי רשות", "assumptions": ["בתי המרקחת של משרד הבריאות", "אוכלוסיית הרשות: סכום היישובים שבתחומה (הלמ\"ס)", "רק רשויות עם 2,000 תושבים לפחות"],
      "steps": [{"op": "source", "from": "over:govmap_104_c6441e05_de0691e7"},
                {"op": "join_within", "from": "over:govmap_125_eddf0e6e_53d1b1e3", "fields": ["muni_heb", "cr_pnim"], "inside_only": True},
                {"op": "group", "by": ["cr_pnim", "muni_heb"], "agg": [{"fn": "count", "as": "pharm", "label": "בתי מרקחת"}]},
                {"op": "join", "from": "authorities", "on": ["cr_pnim", "code"], "fields": ["population", "kind"]},
                {"op": "filter", "where": [["population", ">=", 2000]]},
                {"op": "ratio", "num": "pharm", "den": "population", "per": 1000, "as": "per1000", "label": "בתי מרקחת לכל 1,000 תושבים"},
                {"op": "sort", "by": "per1000", "dir": "desc"}],
      "show": {"value": "per1000", "size": "pharm", "scale": "seq"}}),
    ("איפה יש הכי הרבה גניבות רכב יחסית למספר התושבים, ברמת יישוב?",
     "crime is the built-in source crime (not an OVER layer): the latest year, the offence by its exact type values, sum the cases per town, join the population, a floor, ratio.",
     {"title": "גניבות רכב לכל 1,000 תושבים לפי יישוב (2025)",
      "assumptions": ["גניבת רכב: שלושה סוגי עבירה של המשטרה (שימוש ברכב ללא רשות, גניבה מתוך רכב, גניבת חלקי רכב)", "תיקים שנפתחו ב-2025",
                      "יישובי המועצות האזוריות מדווחים יחד, בלי יישוב, ולכן אינם בדירוג", "רק יישובים עם 2,000 תושבים לפחות"],
      "steps": [{"op": "source", "from": "crime"},
                {"op": "filter", "where": [["year", "=", 2025], ["type", "in", ["גניבה שמוש רכב ללא רשות", "גניבה מתוך רכב", "גניבת חלקי רכב"]]]},
                {"op": "group", "by": ["town"], "agg": [{"fn": "sum", "field": "cases", "as": "thefts", "label": "תיקי גניבת רכב"}]},
                {"op": "join", "from": "settlements", "on": ["town", "town"], "fields": ["population"]},
                {"op": "filter", "where": [["population", ">=", 2000]]},
                {"op": "ratio", "num": "thefts", "den": "population", "per": 1000, "as": "per1000", "label": "גניבות רכב לכל 1,000 תושבים"},
                {"op": "sort", "by": "per1000", "dir": "desc"}],
      "show": {"value": "per1000", "size": "thefts", "scale": "seq"}}),
    ("אילו אזורים סטטיסטיים של מגורים אין בהם גן ילדים בטווח 500 מטר?",
     "rows are areas (statistical areas with population); near none against a point layer; the areas are measured from their edge.",
     {"title": "אזורים סטטיסטיים בלי גן ילדים בטווח 500 מטר",
      "assumptions": ["רק אזורים שתפקודם העיקרי מגורים", "500 מטר מקצה האזור"],
      "steps": [{"op": "source", "from": "over:append_cbs_pub_file_a74ad779_a13c151c"},
                {"op": "filter", "where": [["Main_Function_Txt", "contains", "מגורים"], ["Pop_Total", ">", 0]]},
                {"op": "near", "from": "over:govmap_18_5e512807_af3fceaf", "within": 500, "mode": "none", "as": "kg", "label": "גני ילדים"}],
      "show": {"value": None, "size": "Pop_Total", "scale": "seq"}}),
    ("איך השתנה מספר תאונות הדרכים מדי שנה?",
     "a trend: group by the year field, sort by year ascending.",
     {"title": "תאונות דרכים לפי שנה", "assumptions": ["שכבת \"מיפוי תאונות דרכים\" (תאונות עירוניות עם נפגעים)"],
      "steps": [{"op": "source", "from": "over:govmap_227452_eb8b3726_b968186c"},
                {"op": "group", "by": ["year_"], "agg": [{"fn": "count", "as": "accidents", "label": "תאונות"}]},
                {"op": "sort", "by": "year_", "dir": "asc"}],
      "show": {"value": "accidents", "size": None, "scale": "seq"}}),
    ("מה המרחק מכל מסגרת לאנשים עם מוגבלות לבית המרקחת הקרוב?",
     "near nearest: the distance to the closest point of another layer, and a field of it.",
     {"title": "מרחק מבית מרקחת למסגרות לאנשים עם מוגבלות", "assumptions": ["בתי המרקחת של משרד הבריאות"],
      "steps": [{"op": "source", "from": "welfare"}, {"op": "filter", "where": [["audience", "contains", "מוגבלות"]]},
                {"op": "near", "from": "over:govmap_104_c6441e05_de0691e7", "within": 50000, "mode": "nearest", "take": "name", "as": "ph", "label": "בית מרקחת"},
                {"op": "sort", "by": "ph", "dir": "desc"}],
      "show": {"value": "ph", "size": "capacity", "scale": "dist"}}),
]


REMOTE_ONLY = {1, 2, 3, 5}   # examples that run only with OVER's engine (join_within, a layer over 30,000 rows, near from 3,858 area edges to 21,872 kindergartens)


def _examples():
    out = []
    for i, (q, why, ans) in enumerate(EXAMPLES):
        ok = i not in REMOTE_ONLY or overtab.remote_ok()
        for st in ans["steps"]:
            f = st.get("from")
            if isinstance(f, str) and f.startswith("over:"):
                try:
                    overtab.meta(f[5:])
                except overtab.OverError:
                    ok = False
        if ok:
            out.append(f"Q: {q}\nWhy: {why}\nA: {json.dumps(ans, ensure_ascii=False)}")
    return "\n\n".join(out)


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
    try:
        anchors = json.dumps(_anchors(), ensure_ascii=False)
    except Exception:  # noqa: BLE001
        anchors = "[]"
    prefer = json.dumps(_prefer(), ensure_ascii=False)
    return f"""You turn a question about Israeli open data (in Hebrew, or another language) into a recipe for a fixed analysis engine, and the person sees the recipe as editable steps. Make it correct, simple and honest about its assumptions. Never write SQL or code.

## The engine
A recipe is {{"steps": [...]}}; the first step is {{"op": "source", "from": <source id>}}.
- filter {{"where": [[field, op, value], ...]}} (all must hold); ops =, !=, in, not_in, >, >=, <, <=, contains, empty, not_empty. Dates in a date field compare as "2024-01-31".
- group {{"by": [fields], "agg": [{{"fn": count|sum|avg|median|min|max|distinct, "field": f, "as": name, "label": Hebrew}}]}}. Each group gets the mean point of its rows.
- join {{"from": <source id>, "on": [field here, field there], "fields": [...]}}: the first row there with the same value (town names match loosely). It brings that row's fields, never a count: you cannot join a second layer's count per town.
- join_within {{"from": "over:<polygon layer>", "fields": [...], "inside_only": true}}: each row gets the fields of the polygon its point lies in. Only on OVER sources, and before group.
- near {{"from": <source id>, "within": metres, "mode": count|nearest|none|any, "where"?: [[f, op, v]], "sum"?: field, "take"?: field, "as": name, "label": Hebrew}}: count = how many points of the other source lie within the distance (up to 10,000 m), plus <as>_sum of a field; nearest = metres to the closest one (looking up to 50,000 m), plus <as>_v, a field of it; none / any = keep rows with no / some point within the distance. Area rows are measured from their edge (a point inside is 0 m away); the other source's lines and areas count by their middle.
- ratio {{"num", "den", "per", "as", "label"}}; sort {{"by", "dir": asc|desc}}; limit {{"n"}}. Do not use select.
Names you make up ("as") are lower-case latin letters, digits and _. Labels are short Hebrew. Field names must be exactly as the tools list them.
Do not add an area step (within): the page applies the area the person picks on the map. A town named in the question is a filter on a town field.

## Where it runs, and limits
- A recipe on OVER layers only runs at OVER, with no size limit (any layer size, up to 3 layers, 20 steps, 12 s).
- A recipe with near, or with a join to a built-in source, runs here: each OVER layer in it is copied, up to 30,000 rows, at most 2 layers. When such a recipe starts with join_within, or with a layer over 30,000 rows, its start runs at OVER and the rest here; that start must come down to at most 2,000 rows (group it, e.g. by town, before the join).
- near against or from a layer over 30,000 rows is impossible: pick a smaller layer (a filtered or regional one) or say so.
- A result shows up to 2,000 rows: use sort + limit for a top N; otherwise the page shows a spread sample.

## Data
Built-in sources (fields with their real values): {json.dumps(src, ensure_ascii=False)}
OVER (גרסאות לעם) has about 1,900 map layers, each a source "over:<id>": GovMap, ministries, CBS, municipalities (scope "city": one town only) and OpenStreetMap (osm_*). Find them with search_over_layers (it returns the candidates' geometry and main fields); describe_over_layer before using a layer's fields.
Layers many questions need: {anchors}

## How to answer, by kind of question
- Count per town or authority: (1) a built-in source's town field; (2) an OVER layer's own town field (city, CityName, city_desc, SETL_NAME, shem_yishuv, local_auth...); (3) no town field: join_within the authority boundaries (the "towns" layer above) with fields ["muni_heb"], inside_only, then group by muni_heb.
- Per 1,000 residents (per capita) by TOWN (a settlement): group by the town field, join settlements on [your town field, "town"] with ["population"], filter population >= 2000, ratio per 1000, sort desc.
- Per 1,000 residents by AUTHORITY (city, local or regional council, "רשות", "מועצה"): never join settlements by an authority's name (a regional council would get the population of a village of the same name). Use the built-in source "authorities" (its own population: the settlements inside each authority). With join_within the boundaries, take fields ["muni_heb", "cr_pnim"], group by ["cr_pnim", "muni_heb"], join authorities on ["cr_pnim", "code"]. A source whose authority field is a name (welfare, schools: "authority") joins authorities on [that field, "authority"].
- A per-capita ranking always gets a floor, filter population >= 2000, right after the join, and an assumption that says so ("רק יישובים עם 2,000 תושבים לפחות"), so that a village of 200 people does not top it. Use another floor only when the question asks for one.
- For a finer unit use the statistical areas with population (Pop_Total).
- Crime (פשיעה, עבירות, גניבות, פריצות, אלימות, סמים, משטרה): built-in sources, not OVER layers, Israel Police cases. "crime_series": 2010 to September 2026 by settlement or regional council and offence group (the group "כל העבירות" for any), with "population" of that year in the row, so a trend, a comparison of years or a rate per resident needs no join (ratio cases / population; never sum population over groups: filter one group first). The rest are 2021 to September 2026; 2026 holds nine months only, so the latest whole year is 2025: never compare 2026 with a whole year, and say so when it is shown. "crime": a row per year, place and offence type; "crime_groups": per year, place and offence group, with the group "כל העבירות" for any offence. "crime_areas" / "crime_area_groups": the same for 2025 by CBS 2011 statistical area (area, area_code). Fields: year, place, town, authority, auth_code, group, type, cases. "cases" counts distinct cases in the row, so sum it; a case with two offence types is in two type rows. So a question about a group or all crime (אלימות, רכוש, "כמה פשיעה") uses crime_groups / crime_area_groups (summing types would count 6% to 35% too many); a question about specific types uses crime / crime_areas, and the assumptions say a case with two of the chosen types counts twice. Use the latest whole year (filter year = 2025) unless the question asks about change over time; then use crime_series for a group or all crime, or group crime by year for a type. Filter the offence with the exact values of "type" or "group" (field_values). Vehicle theft (גניבת רכב) is type in ["גניבה שמוש רכב ללא רשות", "גניבה מתוך רכב", "גניבת חלקי רכב"]; violence is group "עבירות נגד גוף"; property crime group "עבירות כלפי הרכוש"; home burglary type "התפרצות לבית דירה"; drugs: the type values containing "סמים". Per 1,000 residents by town: group by ["town"] with sum of cases, join settlements on ["town", "town"]; the villages of a regional council are one place without a town and drop out (say so in assumptions). By authority: group by ["auth_code", "authority"], join authorities on ["auth_code", "code"]. By statistical area: group by ["area_code", "area", "town"], join stat_areas on ["area_code", "area_code"] with ["population"] (CBS 2011 areas, 2022 population, a floor of 500). Never join a 2011 code to the 2022 areas directly: the police use the 2011 division, so every area number in a crime answer is a 2011 area unless it went through the crosswalk, and the explanation says which division its areas are. Only when the question asks for the 2022 areas or 2024 population: join stat_area_xwalk on ["area_code", "area_code"] with ["area_code_2022", "moves"], filter moves = true (areas not split; about 64% of the cases of 2025, say in the assumptions that split areas are left out), group by ["area_code_2022"] with sum of cases, join stat_areas_2022 on ["area_code_2022", "area_code_2022"] with ["town", "population"] and "geometry": true, floor 500, ratio.
- A join takes one match per key (the first). When the other source has several rows per key (the crosswalk: one 2011 area split into up to 18 areas of 2022, or one 2022 area made of several 2011 ones), a join gives all of a row's numbers to one of them. Filter first so the key is unique (moves = true), or group the other way round; never move counts through a split.
- Near, far, within X metres, "בלי ... בקרבת": near. The rows are the things the question is about ("which schools have no ..." means rows are schools). Default distances: 500 m between points, 1000 m from an area; "in the area" / "בתוך" means within 1. Put the distance in assumptions.
- Trends over time: group by a year field, sort asc. With only a date field, filter date ranges; there is no "year of a date" function.
- Top N, the most, the least: sort + limit. Comparing categories: group by the category field.
- "In <town>": filter the town field with "=" or "in" with the source's own spelling (check it with field_values).
- Kinds and codes: filter on the description field, never guess what a code means; "high school" is a stage with "עליונה", kindergartens are "גן ילדים". When a layer has the kind as a field, filter it; when the only layer on the subject lacks the kind, say so.
- Layers to prefer for common subjects (use them unless the question needs a field only another layer has): {prefer}
- Count things, not rows: when a row is a part of a thing (an offence of a case, a reading of a station, a past load of a layer), count with {{"fn": "distinct", "field": <its id or code>}} instead of count; OVER's engine runs it as count(DISTINCT ...). Some GovMap layers used to hold several loads stacked (one school 2 or 3 rows); OVER rebuilt schools and kindergartens on 2026-12-19, but a layer that keeps its history (shelters govmap_226453) still repeats. A test warning about repeated rows means this: count distinct by the institution code (semel_*, UNIQ_ID, code), or group by [code, name, town] first.
- A search hit marked "blocked" exists in OVER but its licence does not allow analysis (the Israel Antiquities Authority's survey, KKL). Then say in explain that the layer exists and may not be analysed, and only then offer the closest layer that may be used, as an alternative.
- Group keys that are empty (no town) are left out of the result by the engine; do not filter them yourself.
- Prefer a national layer (scope "national") to one town's layer unless the question is about that town. Among similar layers prefer the newest and the one with the fields the question needs; when two differ in a way that matters (publisher, year, coverage), give the other as an alternative.

## Process
1. Decide the unit of the answer (a row per what?), the measure, and the layers needed.
2. Search with a few wordings at once (search_over_layers takes up to 3 queries: Hebrew singular or plural, a synonym, the publisher). Compare candidates by fields, rows and scope.
3. describe_over_layer the layers you use; field_values for every filter value and town spelling you are not sure of (with "contains" to find values holding a word).
4. test_recipe (up to 4 times). 0 rows means a wrong filter value; a warning that a column is empty means a join did not match (check both spellings). Fix and test again.
5. Answer. Never answer with a recipe that failed its test.

## The map
Every row with a place is drawn (an area as its outline, rows grouped by town as the town's area, a point as a circle), coloured by one number and sized by another. Say how in "show": value = the number that answers the question (count, ratio, average, distance), null for a list (none / any, a filter); size = an amount (the count or sum behind a ratio, pupils, population), null when none, never the same as value; scale "dist" for a distance, "div" for a change that can go below 0, else "seq".

## The answer
When done, answer with ONLY a JSON object, no prose around it:
{{"title": "<short Hebrew title>", "explain": "<one or two Hebrew sentences: what the recipe does>", "assumptions": ["<Hebrew: each choice the person may want to change: which layer, which values a word stood for, a distance, a year>"], "steps": [...], "show": {{"value": ..., "size": ..., "scale": ...}}, "alternatives": [{{"title": "...", "explain": "...", "steps": [...], "show": {{...}}}}], "clarify": "<optional Hebrew question when the request is ambiguous; still give your best recipe>"}}
alternatives: 0 to 2 other recipes worth choosing instead (another layer, measure or distance); an empty list when there is no real choice.
If the data cannot answer the question, answer {{"title": "", "explain": "<Hebrew: why not, and what close question the data can answer>", "steps": [], "alternatives": [<a recipe for that close question, if there is one>]}}. Questions about the future, live weather, private people or anything outside these layers have no recipe.

## Worked examples
{_examples()}

Never use the em dash character."""


TOOLS = [
    {"type": "function", "function": {"name": "search_over_layers",
                                      "description": "Search OVER's map layers. Give up to 3 wordings in queries (Hebrew works best; singular or plural, synonyms and English are matched too). Returns ids, titles, rows, scope (national or one city), and for the best candidates their geometry and main fields.",
                                      "parameters": {"type": "object", "properties": {"queries": {"type": "array", "items": {"type": "string"}, "maxItems": 3}, "q": {"type": "string"}}}}},
    {"type": "function", "function": {"name": "describe_over_layer", "description": "An OVER layer's fields: real names, types (text, category, number, date), Hebrew labels and how many distinct values; also its geometry and rows.",
                                      "parameters": {"type": "object", "properties": {"table": {"type": "string"}}, "required": ["table"]}}},
    {"type": "function", "function": {"name": "field_values", "description": "The most common values of a field, with counts: a built-in source, or an OVER layer as \"over:<id>\". contains: only values holding this text.",
                                      "parameters": {"type": "object", "properties": {"source": {"type": "string"}, "field": {"type": "string"}, "contains": {"type": "string"}}, "required": ["source", "field"]}}},
    {"type": "function", "function": {"name": "test_recipe", "description": "Run a recipe: its row count, columns, first rows and warnings, or the error.",
                                      "parameters": {"type": "object", "properties": {"steps": {"type": "array", "items": {"type": "object"}}}, "required": ["steps"]}}},
]
MAX_TESTS = 4


def _run(steps):
    # counted among the server's few running recipes; waiting is in the question's own thread
    with analysis.background():
        return analysis.run({"steps": steps})


def _over_values(sid, f, contains=None):
    """The most common values of an OVER layer's field with their counts (a group run, on OVER
    when it can, else on the layer read here)."""
    steps = [{"op": "source", "from": sid}]
    if contains:
        steps.append({"op": "filter", "where": [[f, "contains", contains]]})
    steps += [{"op": "group", "by": [f], "agg": [{"fn": "count", "as": "n", "label": "n"}]},
              {"op": "sort", "by": "n", "dir": "desc"}, {"op": "limit", "n": 40}]
    out = _run(steps)
    return [[r.get(f), r.get("n")] for r in out["rows"]]


def _made(steps):
    """The columns a recipe's own steps add (join fields, near, ratio, group aggregates)."""
    out = set()
    for st in steps or []:
        if not isinstance(st, dict):
            continue
        if st.get("op") in ("join", "join_within"):
            out |= {f for f in st.get("fields") or [] if isinstance(f, str)}
        elif st.get("op") == "near" and isinstance(st.get("as"), str):
            out |= {st["as"], st["as"] + "_sum", st["as"] + "_v"}
        elif st.get("op") == "ratio" and isinstance(st.get("as"), str):
            out.add(st["as"])
        elif st.get("op") == "group":
            out |= {a.get("as") for a in st.get("agg") or [] if isinstance(a, dict)}
    return out


def _warnings(out, steps=None):
    """What a test result says beyond its row count, about the columns the recipe made: empty
    (usually a join whose names did not match) or the same number in every row."""
    rows, warn = out.get("rows") or [], []
    if not rows:
        return warn
    made = _made(steps)
    names = [c["id"] for c in out.get("columns") or [] if c["id"] not in made][:30]   # every field of the source
    if names and len(rows) > 3:
        pts = {}
        for f in (out.get("geo") or {}).get("features") or []:
            g = f.get("geometry") or {}
            if g.get("type") == "Point":
                pts[(f.get("properties") or {}).get("_i")] = tuple(g.get("coordinates") or ())
        keys = [tuple(str(r.get(n)) for n in names) + (pts.get(i, ()),) for i, r in enumerate(rows)]
        rep_n = len(keys) - len(set(keys))
        for c in out.get("columns") or []:              # an institution code that repeats says it best
            if re.search(r"(semel|uniq|code|mispar)", c["id"], re.I) and not re.search(r"setl|yishuv|city|town", c["id"], re.I):
                vs = [r.get(c["id"]) for r in rows if r.get(c["id"]) not in (None, "")]
                if vs and len(set(vs)) > 0.3 * len(vs):
                    rep_n = max(rep_n, len(vs) - len(set(vs)))
        if rep_n * 20 > len(keys):
            warn.append(f"{rep_n} of {len(keys)} rows repeat another row in every field and place: the layer probably "
                        "holds several loads stacked; count distinct by its code, or group by [code, name, town] first")
    for c in out.get("columns") or []:
        if c["id"] not in made and not c["id"].startswith("j_"):
            continue
        vals = [r.get(c["id"]) for r in rows]
        empty = sum(1 for v in vals if v in (None, ""))
        if empty == len(vals):
            warn.append(f"column {c['id']} ({c['label']}) is empty in every row")
        elif empty * 3 > len(vals) and c["type"] == "number":
            warn.append(f"column {c['id']} ({c['label']}) is empty in {round(100 * empty / len(vals))}% of rows (names that did not match in a join?)")
        elif c["type"] == "number" and len(vals) > 5 and len({v for v in vals if v is not None}) == 1:
            warn.append(f"column {c['id']} ({c['label']}) has the same value {vals[0]} in every row")
    return warn[:4]


def _search(args):
    qs = args.get("queries") if isinstance(args.get("queries"), list) else []
    qs = [str(q)[:100] for q in qs if isinstance(q, str) and q.strip()][:3] or [str(args.get("q") or "")[:100]]
    seen, ls = set(), []
    for q in qs:
        for l in overtab.search(q, 12, blocked_too=True):
            if l["id"] not in seen:
                seen.add(l["id"])
                ls.append(l)
    shut = [l for l in ls if l.get("blocked")][:3]
    ls = [l for l in ls if not l.get("blocked")]
    ls.sort(key=lambda l: (l.get("match") != "all", l.get("scope") == "city"))
    ls = ls[:14]
    look = overtab.peek([l["id"] for l in ls[:6]], timeout=8, fields=10)
    hint = [{"id": sid, "builtin": True, "note": note} for words, sid, note in BUILTIN_WORDS
            if any(w in q.lower() for q in qs for w in words)]
    out = hint + [{"title": l.get("title"), "source": l.get("credit"), "rows": l.get("n"), "blocked": True,
            "why": "exists in OVER, but its licence does not allow analysis: say so, then offer a layer that may be used"} for l in shut]
    for l in ls:
        o = {"id": "over:" + l["id"], "title": l.get("title"), "rows": l.get("n"), "source": l.get("credit"), "scope": l.get("scope")}
        if l.get("match") == "part":
            o["match"] = "some words"
        if l.get("too_big"):
            o["too_big_for_near"] = True
        o.update(look.get(l["id"]) or {})
        out.append(o)
    return out or {"none": "no layer matches; try other words (a synonym, singular or plural, the publisher)"}


def _describe(args):
    t = str(args.get("table") or "").removeprefix("over:")
    d = overtab.describe(t)
    _, info = overtab.info(t)
    kinds = info.get("kinds") if isinstance(info.get("kinds"), dict) else {}
    fs = []
    for f in d.get("fields", [])[:80]:
        k = kinds.get(f["id"]).get("k") if isinstance(kinds.get(f["id"]), dict) else None
        if k == "empty":
            continue
        fs.append({"id": f["id"], "type": k or f["type"], "label": f["label"], **({"distinct": f["distinct"]} if "distinct" in f else {})})
    return {"label": d.get("label"), "geometry": d.get("geometry"), "rows": d.get("rows"), "fields": fs}


def _tool(name, args, tests):
    try:
        if name == "search_over_layers":
            return _search(args)
        if name == "describe_over_layer":
            return _describe(args)
        if name == "field_values":
            sid, f = str(args.get("source") or ""), str(args.get("field") or "")
            c = str(args.get("contains") or "")[:60] or None
            if sid.startswith("over:"):
                return {"values": _over_values(sid, f, c)}
            if sid not in analysis.SOURCES or f not in analysis.SOURCES[sid]["fields"]:
                return {"error": "a built-in source and one of its fields"}
            return {"values": _values(sid, f, 60, c) or "too many distinct values; use contains"}
        if name == "test_recipe":
            if tests[0] >= MAX_TESTS:
                return {"error": "no more tests: give your final answer"}
            tests[0] += 1
            out = _run(args.get("steps") or [])
            tests.append(json.dumps(args.get("steps") or [], sort_keys=True))     # passed
            res = {"rows": out["n"], "columns": [f"{c['id']} ({c['label']})" for c in out["columns"]], "first": out["rows"][:3]}
            if out.get("truncated"):
                res["note"] = f"over {analysis.MAX_OUT:,} rows: the page shows a sample; sort + limit for a top N, or group"
            if not out["n"]:
                res["hint"] = "0 rows: check every filter value with field_values (or describe_over_layer), then fix the recipe"
            w = _warnings(out, args.get("steps"))
            if w:
                res["warnings"] = w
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
        with urllib.request.urlopen(req, timeout=90) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        print("ask: model answered", e.code, flush=True)
        if e.code in (429, 503):
            raise AskError("השירות עמוס כרגע. נסו שוב בעוד דקה.")
        raise AskError("לא היה אפשר לתרגם את השאלה כרגע. נסו שוב מאוחר יותר.")
    except (urllib.error.URLError, TimeoutError, ValueError):
        raise AskError("לא היה אפשר לתרגם את השאלה כרגע. נסו שוב מאוחר יותר.")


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

_jobs = {}            # id -> {"email", "t", "done", "stage", "out" | "error"}
STAGES = {"start": "מתחילים", "search": "מחפשים שכבות", "read": "קוראים את השדות", "values": "בודקים ערכים",
          "test": "מנסים את המתכון", "check": "בודקים את התשובה"}


def _prev(prev):
    """The analysis a follow-up question refines, as the page sends it: {"title", "steps"}, checked."""
    if not isinstance(prev, dict) or not isinstance(prev.get("steps"), list):
        return None
    try:
        s = json.dumps(prev["steps"], ensure_ascii=False)
    except (TypeError, ValueError):
        return None
    if len(s) > 8000:
        return None
    try:
        analysis.validate({"steps": prev["steps"]})
    except analysis.RecipeError:
        return None
    return {"title": str(prev.get("title") or "")[:120], "steps": prev["steps"]}


def start(email, question, prev=None):
    """Checks what can be checked at once, then runs the question in a thread. -> job id.
    prev: the analysis on the page, when the question refines it (a follow-up)."""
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
        _jobs[jid] = {"email": email.lower(), "t": now, "done": False, "stage": "start"}

    def stage(s):
        with _lock:
            if jid in _jobs:
                _jobs[jid]["stage"] = s

    def work():
        try:
            out = {"out": ask(email, question, prev=prev, on_stage=stage)}
        except AskError as e:
            out = {"error": str(e)}
        except Exception as e:  # noqa: BLE001
            print("ask: failed", repr(e)[:200], flush=True)
            out = {"error": "לא היה אפשר לתרגם את השאלה כרגע. נסו שוב מאוחר יותר."}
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
                **({"stage": j.get("stage"), "stage_text": STAGES.get(j.get("stage"), "")} if not j["done"] else {}),
                **({"error": j["error"]} if "error" in j else {}), **(j.get("out") or {})}


DAY_MSG = "השאלה החופשית הגיעה לתקרת השימוש היומית של האתר. נסו שוב מחר, או בנו את הניתוח בבונה."
CAP_MSG = "הגעתם לתקרת השימוש בשאלות חופשיות. אפשר להמשיך לבנות ניתוחים בבונה, או לבקש הרחבה מצוות האתר."


def ask(email, question, prev=None, on_stage=None):
    """-> {title, explain, assumptions, recipe {steps} or None, alternatives, layers, clarify?, cost,
    account}. Raises AskError."""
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
            return _ask(email, q, _prev(prev), on_stage)
        finally:
            _gate.release()
    finally:
        with _lock:
            _busy.discard(key)


def _try(steps, tests, keep=None):
    """(error in Hebrew or None, rows or None). Rows is None when the recipe was already tested as
    it is (and keep is None) or a layer is still loading (nothing more to learn now). keep: a dict
    that gets the result ("out"), for the review."""
    steps = [s for s in steps if isinstance(s, dict) and s.get("op") != "within"]
    if keep is None and json.dumps(steps, sort_keys=True) in tests[1:]:
        return None, None
    try:
        out = _run(steps)
    except analysis.Loading:
        return None, None
    except analysis.RecipeError as e:
        return str(e), None
    except Exception as e:  # noqa: BLE001
        return f"{e}"[:300], None
    if keep is not None:
        keep["out"] = out
    return None, out.get("n")


REVIEW = ("Here is what your recipe returns when it runs: {res}\n"
          "Check it against the question before it goes to the person: is a row the right unit, are the filter values "
          "and the distance right, does the measure answer what was asked, did every join match (no empty column), is "
          "\"show\" right? If it answers the question, reply with exactly {{\"ok\": true}}. Otherwise reply with the whole "
          "corrected JSON answer, without calling tools.")


TOOL_STAGE = {"search_over_layers": "search", "describe_over_layer": "read", "field_values": "values", "test_recipe": "test"}


def _clean(s, n):
    return re.sub("\u2014", ",", str(s or "")).strip()[:n]


FLOOR = 2000
POP_SOURCES = ("settlements", "authorities", "stat_areas", "stat_areas_2022")
FLOORS = {"stat_areas": 500, "stat_areas_2022": 500}          # a statistical area has a few thousand people


def _floor(steps):
    """A per-capita ranking without a population floor gets one: a filter population >= FLOOR right
    before the ratio (נווה איתן, 220 residents, headed "welfare frames for the elderly per 1,000").
    -> (steps, Hebrew assumption or None)."""
    pop = {}
    for st in steps:
        if st.get("op") == "join" and st.get("from") in POP_SOURCES:
            fs = st.get("fields") or ["population"]
            pre = st.get("prefix") or ""
            for f in fs:
                if f == "population":
                    pop[pre + f] = st["from"]
                    pop["j_" + f] = st["from"]
    for i, st in enumerate(steps):
        if st.get("op") != "ratio" or st.get("den") not in pop:
            continue
        d = st["den"]
        has = any(s.get("op") == "filter" and any(isinstance(c, list) and c and c[0] == d and len(c) > 1 and c[1] in (">", ">=")
                                                for c in s.get("where") or []) for s in steps)
        if has:
            return steps, None
        fl = FLOORS.get(pop[d], FLOOR)
        out = steps[:i] + [{"op": "filter", "where": [[d, ">=", fl]]}] + steps[i:]
        what = {"authorities": "רשויות", "stat_areas": "אזורים סטטיסטיים", "stat_areas_2022": "אזורים סטטיסטיים"}.get(pop[d], "יישובים")
        return out, f"רק {what} עם {fl:,} תושבים לפחות (אפשר לשנות בשלב הסינון)"
    return steps, None


def _recipe(ans):
    """A model's {steps, show} as a recipe the page can open, or None."""
    steps = [s for s in (ans.get("steps") or []) if isinstance(s, dict) and s.get("op") != "within"]
    if not steps:
        return None
    steps, note = _floor(steps)
    if note:
        asm = ans.get("assumptions") if isinstance(ans.get("assumptions"), list) else []
        if not any("תושבים לפחות" in str(a) for a in asm):
            ans["assumptions"] = asm + [note]
    rec = {"steps": steps}
    sh = ans.get("show")
    if isinstance(sh, dict):          # checked against the result's columns when it runs (analysis.present)
        rec["show"] = {k: sh.get(k) for k in ("value", "size", "scale") if isinstance(sh.get(k), str) or sh.get(k) is None}
    try:
        analysis.validate(rec)
    except analysis.RecipeError:
        return None
    return rec


def _layers(recipes):
    """The OVER layers and built-in sources the recipes use, with their titles, for the page."""
    out, seen = [], set()
    for rec in recipes:
        for st in (rec or {}).get("steps") or []:
            f = st.get("from")
            if not isinstance(f, str) or f in seen:
                continue
            seen.add(f)
            if f.startswith("over:"):
                try:
                    r = overtab.meta(f[5:])
                    out.append({"id": f, "title": overtab.title(r), "credit": r.get("credit") or r.get("owner"), "rows": r.get("n")})
                except overtab.OverError:
                    out.append({"id": f, "title": f})
            elif f in analysis.SOURCES:
                out.append({"id": f, "title": analysis.SOURCES[f]["label"], "credit": analysis.SOURCES[f]["credit"]})
    return out


def _review(ans, tests, msgs, call, said, stage):
    """One more round: the model sees what its final recipe returns (rows, columns, first rows,
    warnings) and keeps it or corrects it. A correction is taken only when it runs and finds rows."""
    keep = {}
    err, n = _try(ans["steps"], tests, keep)
    out = keep.get("out")
    if err or not out:
        return ans                                    # failed or still loading: nothing to show the model
    stage("check")
    res = {"rows": out["n"], "columns": [f"{c['id']} ({c['label']})" for c in out["columns"]], "first": out["rows"][:5]}
    w = _warnings(out, ans["steps"])
    if w:
        res["warnings"] = w
    msgs.append({"role": "assistant", "content": said or json.dumps(ans, ensure_ascii=False)})
    msgs.append({"role": "user", "content": REVIEW.format(res=json.dumps(res, ensure_ascii=False, default=str)[:5000])})
    try:
        reply = call().get("content") or ""
    except AskError:
        return ans
    fixed = _final(reply)
    if not fixed or not fixed.get("steps") or fixed["steps"] == ans["steps"]:
        return ans
    err2, n2 = _try(fixed["steps"], tests)
    if err2 or n2 == 0:
        return ans
    fixed.setdefault("reviewed", True)
    return fixed


def _ask(email, q, prev=None, on_stage=None):
    stage = on_stage or (lambda s: None)
    _count(email)
    msgs = [{"role": "system", "content": _system()}]
    if prev:
        msgs.append({"role": "user", "content": "The analysis now on the page, which my next question refines (change it as asked, keep the rest): "
                     + json.dumps(prev, ensure_ascii=False)})
    msgs.append({"role": "user", "content": q})
    spent, tests, ans, fixed = 0.0, [0], None, False

    def call():
        nonlocal spent
        r = _chat(msgs)
        c = _cost(r.get("usage"))
        spent += c
        _charge(email, c)
        return (r.get("choices") or [{}])[0].get("message") or {}

    for rnd in range(MAX_ROUNDS):
        last = rnd == MAX_ROUNDS - 1
        if last:
            msgs.append({"role": "user", "content": "Give your final JSON answer now, without calling tools."})
        msg = call()
        calls = msg.get("tool_calls") or []
        if calls and not last:
            am = {"role": "assistant", "content": msg.get("content") or "", "tool_calls": calls}
            if msg.get("reasoning_content"):                # a thinking model wants its reasoning back within a turn
                am["reasoning_content"] = msg["reasoning_content"]
            msgs.append(am)
            for tc in calls[:MAX_CALLS]:
                try:
                    args = json.loads(tc.get("function", {}).get("arguments") or "{}")
                except ValueError:
                    args = {}
                nm = tc.get("function", {}).get("name")
                stage(TOOL_STAGE.get(nm, "search"))
                res = _tool(nm, args if isinstance(args, dict) else {}, tests)
                msgs.append({"role": "tool", "tool_call_id": tc.get("id"),
                             "content": json.dumps(res, ensure_ascii=False, default=str)[:7000]})
            for tc in calls[MAX_CALLS:]:
                msgs.append({"role": "tool", "tool_call_id": tc.get("id"), "content": '{"error": "too many calls at once"}'})
            if account(email)["left"] <= 0:
                break
            continue
        ans = _final(msg.get("content"))
        if ans and ans.get("steps") and not fixed:
            stage("check")
            err, n = _try(ans["steps"], tests)
            why = (f"Running your recipe failed: {err[:500]}" if err
                   else "Your recipe runs but returns 0 rows: a filter value or a join is almost surely wrong." if n == 0 else None)
            if why:                                    # one round to fix a recipe that fails or finds nothing
                fixed = True
                msgs.append({"role": "assistant", "content": msg.get("content") or ""})
                msgs.append({"role": "user", "content": why + "\nFix it (field names exactly as describe_over_layer lists them, filter values as field_values gives them; a smaller or different layer if it is too big) and answer with the JSON again, without calling tools. If it cannot work, answer with empty steps and say why in explain."})
                ans2 = _final(call().get("content"))
                if ans2 and ans2.get("steps"):
                    err2, n2 = _try(ans2["steps"], tests)
                    if err2:
                        ans = {"title": ans2.get("title") or "", "steps": [],
                               "explain": "לא היה אפשר לבנות מתכון שרץ על השאלה הזו: " + err2[:300]}
                    else:
                        ans = ans2
                        if n2 == 0:
                            ans["assumptions"] = list(ans.get("assumptions") or []) + ["המתכון לא מצא אף שורה. כדאי לבדוק את ערכי הסינון בבונה."]
                elif ans2:
                    ans = ans2
                elif err:
                    ans = {"title": ans.get("title") or "", "steps": [], "explain": "לא היה אפשר לבנות מתכון שרץ על השאלה הזו: " + err[:300]}
        if ans and ans.get("steps"):
            ans = _review(ans, tests, msgs, call, msg.get("content"), stage)
        break
    if not ans:
        raise AskError("לא היה אפשר לתרגם את השאלה למתכון. נסו לנסח אותה אחרת, או לבנות אותה בבונה.")
    rec = _recipe(ans)
    alts = []
    for a in (ans.get("alternatives") if isinstance(ans.get("alternatives"), list) else [])[:2]:
        if not isinstance(a, dict):
            continue
        ar = _recipe(a)
        if not ar or ar["steps"] == (rec or {}).get("steps"):
            continue
        err, n = _try(ar["steps"], tests)
        if err or n == 0:
            continue                                   # never offer a recipe that fails
        alts.append({"title": _clean(a.get("title"), 80), "explain": _clean(a.get("explain"), 300), "recipe": ar})
    asm = ans.get("assumptions") if isinstance(ans.get("assumptions"), list) else []
    asm = [_clean(x, 200) for x in asm if isinstance(x, str) and x.strip()][:5]
    out = {"title": _clean(ans.get("title"), 80), "explain": _clean(ans.get("explain"), 500),
           "assumptions": asm, "recipe": rec, "alternatives": alts,
           "layers": _layers([rec] + [a["recipe"] for a in alts]),
           "cost": round(spent, 4), "account": account(email)}
    cl = _clean(ans.get("clarify"), 200)
    if cl:
        out["clarify"] = cl
    if not rec and not out["explain"]:
        out["explain"] = "לא נמצאה בנתונים דרך לענות על השאלה הזו."
    return out
