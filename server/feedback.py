"""The public "פידבק משתמשים" page (/feedback): what people told us about מפה לעם, what we
found and what we did.

The records live in OVER (admin tab "פידבק משתמשים", one record per piece of feedback, with a
product field over / omap / both); מפה לעם keeps no copy, it only shows them. OVER answers
GET <OVER_API>/feedback with {"items": [...]}: published records only, newest first. We keep the
answer FRESH seconds and serve the last one while a new one is fetched, so visits to our page
never reach OVER more than once in a few minutes. Before OVER has the route (404) the page says
there is no feedback yet; other failures show the last answer we had, else an error note.

A sender is named only when they asked to be: OVER sends reporter_name only then, and the page
prints a fixed line otherwise. Nothing here tries to tell who a sender is.

Records Guy handles for מפה לעם alone may also sit in feedback-omap.json beside this file (same
fields, ids "omap-<n>"); they are shown with OVER's, and one OVER also has (same day and topic)
is shown once, from OVER.
"""
import datetime
import html
import json
import os
import threading
import time
import urllib.error
import urllib.request

API = os.environ.get("OVER_API", "https://www.over.org.il/api").rstrip("/")
URL = os.environ.get("FEEDBACK_URL", API + "/feedback")
FRESH = 300          # seconds an answer is served before it is fetched again
TIMEOUT = 8
PRODUCTS = {"omap", "both"}
ANON = "פונה שביקש לא להיות מזוהה"

VERDICT = {"correct": "נכון", "partly": "נכון חלקית", "incorrect": "לא נכון",
           "unclear_docs": "אי-הבנה בגלל תיעוד לא ברור", "open": "בבדיקה"}
STATUS = {"received": "התקבל", "in_progress": "בטיפול", "done": "טופל", "declined": "לא יטופל"}
PRODUCT = {"omap": "מפה לעם", "both": "מפה לעם וגרסאות לעם"}
FIELDS = ("id", "received_on", "product", "topic", "summary", "verdict", "status",
          "response", "link", "updated_at", "reporter_name")

LOCAL = os.path.join(os.path.dirname(__file__), "feedback-omap.json")

_lock = threading.Lock()
_cache = {"t": 0.0, "items": None, "err": None, "busy": False}


def _fetch():
    """Our items from OVER: [] when OVER has no such route yet (404)."""
    req = urllib.request.Request(URL, headers={"Accept": "application/json", "User-Agent": "omap.org.il feedback page"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            body = json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return []
        raise
    return clean(body.get("items") if isinstance(body, dict) else None)


def clean(items):
    """Only our product's records, only the known fields, as short strings."""
    out = []
    for it in items if isinstance(items, list) else []:
        if not isinstance(it, dict) or it.get("product") not in PRODUCTS:
            continue
        rec = {}
        for k in FIELDS:
            v = it.get(k)
            if v is None or isinstance(v, (dict, list)):
                continue
            v = str(v).strip()[:5000]
            if v:
                rec[k] = v
        out.append(rec)
    # OVER sends newest first; keep that, but make sure of it
    out.sort(key=lambda r: r.get("received_on", ""), reverse=True)
    return out


def _refresh():
    try:
        items, err = _fetch(), None
    except Exception as e:  # network, JSON, 5xx
        items, err = None, f"{type(e).__name__}: {e}"
        print(f"feedback: OVER failed: {err}", flush=True)
    with _lock:
        _cache["t"] = time.time()
        _cache["busy"] = False
        if items is not None:
            _cache["items"], _cache["err"] = items, None
        else:
            _cache["err"] = err


def items():
    """(items or None, error or None). Stale answers are served while a new one is fetched."""
    with _lock:
        fresh = time.time() - _cache["t"] < FRESH
        have = _cache["items"] is not None
        if fresh or (have and _cache["busy"]):
            return _cache["items"], _cache["err"] if not have else None
        if have:
            _cache["busy"] = True
            threading.Thread(target=_refresh, daemon=True).start()
            return _cache["items"], None
    _refresh()
    with _lock:
        return _cache["items"], _cache["err"] if _cache["items"] is None else None


# ---------- page ----------
e = lambda s: html.escape(str(s), quote=True)


def _date(s):
    try:
        d = datetime.date.fromisoformat(str(s)[:10])
        return f"{d.day}.{d.month}.{d.year}"
    except ValueError:
        return str(s)


def card(it):
    """One record as an <article>. The sender is named only from reporter_name."""
    verdict, status = it.get("verdict", ""), it.get("status", "")
    tags = []
    if status in STATUS:
        tags.append(f'<span class="tag st-{e(status)}">{e(STATUS[status])}</span>')
    if verdict in VERDICT:
        tags.append(f'<span class="tag vd-{e(verdict)}">{e(VERDICT[verdict])}</span>')
    meta = []
    if it.get("received_on"):
        meta.append(f'התקבל ב-<time datetime="{e(it["received_on"][:10])}">{e(_date(it["received_on"]))}</time>')
    if it.get("product") in PRODUCT:
        meta.append(f'נוגע ל{e(PRODUCT[it["product"]])}')
    rows = [("מה הועלה", it.get("summary")),
            ("מה מצאתי", VERDICT.get(verdict)),
            ("מה עשיתי", it.get("response"))]
    dl = "".join(f"<dt>{k}</dt><dd>{e(v)}</dd>" for k, v in rows if v)
    link = it.get("link", "")
    if link.startswith("https://"):
        dl += f'<dt>קישור</dt><dd><a href="{e(link)}" target="_blank" rel="noopener">{e(link)}</a></dd>'
    dl += f'<dt>פונה</dt><dd>{e(it["reporter_name"]) if it.get("reporter_name") else ANON}</dd>'
    upd = ""
    if it.get("updated_at"):
        upd = f'<p class="muted">עודכן ב-{e(_date(it["updated_at"]))}</p>'
    topic = it.get("topic") or "פידבק"
    aid = f' id="fb-{e(it["id"])}"' if it.get("id") else ""
    return (f'<article class="fb"{aid}><h2>{e(topic)}</h2>'
            f'<p class="meta">{" · ".join(meta)}{" " if meta and tags else ""}{"".join(tags)}</p>'
            f"<dl>{dl}</dl>{upd}</article>")


def body(recs, err):
    if recs is None:
        return ('<section class="state" role="status"><h2>לא היה אפשר לטעון את הפידבק</h2>'
                '<p>השרת שמחזיק את הרשומות לא ענה כרגע. נסו לרענן את הדף בעוד כמה דקות, '
                'או לקרוא את הדף המלא ב<a href="https://www.over.org.il/feedback">גרסאות לעם</a>.</p></section>')
    if not recs:
        return ('<section class="state" role="status"><h2>עדיין אין כאן פידבק</h2>'
                '<p>כשאקבל הערות ואטפל בהן על מפה לעם, הן יופיעו כאן.</p>'
                '<p>מצאתם טעות בשכבה, או שחסר לכם משהו? כתבו לי (הפרטים ב<a href="/about#contact">יצירת קשר</a>). '
                'בינתיים אפשר לראות את ההערות שהתקבלו על <a href="https://www.over.org.il/feedback">גרסאות לעם</a>.</p></section>')
    n = len(recs)
    count = "רשומה אחת" if n == 1 else f"{n:,} רשומות"
    return f'<p class="muted" role="status">{count}, החדשות קודם.</p>' + "".join(card(r) for r in recs)


def local():
    """Our own records (feedback-omap.json), cleaned like OVER's; [] when the file is missing or bad."""
    try:
        with open(LOCAL, encoding="utf-8") as f:
            return clean(json.load(f).get("items"))
    except (OSError, ValueError, AttributeError) as e:
        print(f"feedback: {LOCAL}: {e}", flush=True)
        return []


def merge(over, mine):
    """OVER's records and ours, newest first; ours drops out when OVER has the same day and topic."""
    key = lambda r: (r.get("received_on", "")[:10], r.get("topic", "").strip())
    seen = {key(r) for r in over}
    out = list(over) + [r for r in mine if key(r) not in seen]
    out.sort(key=lambda r: r.get("received_on", ""), reverse=True)
    return out


def render(template):
    recs, err = items()
    mine = local()
    if recs is not None or mine:
        recs = merge(recs or [], mine)
    return template.replace("<!-- items -->", body(recs, err))
