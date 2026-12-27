"""Guy's screen (/admin) and the modelling worker: the queue between them is in OVER (over.org.il), which also
keeps the permit plans and the finished models (Guy, 2026-12-25). The worker is omap_models.py in GOVSCRAPER and never
calls this site. Contract: docs/building-models-api.md in OVER's repo.

Two steps, with Guy between them:
  read   the worker finds the drawing of the building file (in the archive, or among files put in its folder) and sends back small pictures of its sheets, too coarse to read
  model  Guy marked on them what may go to the language model (no form, names or signatures); the worker stores the plan
         file in OVER, cuts those parts only, asks the model and sends its numbers

What is ours: what is asked of the model (modelgen.spec), and turning the numbers into a draft on the map (modelgen.accept).
That happens when the screen looks at a job that has an answer. Publishing sends the model to OVER with its plan files.

OVER's ledger and caps count what the worker spends. The worker never gets who asked, what they wrote, or the outline.
Key: OVER_MODELS_KEY, an API key of OVER with the scope "models"; without it the whole thing is off.
"""
import json, os, re, threading, urllib.error, urllib.request

from server import modelgen, modelreq
from server.modelgen import _num
from server.modelreq import Refused, Unavailable

API = os.environ.get("OVER_API", "https://www.over.org.il/api").rstrip("/")
STEPS = {"read": "קורא את השרטוט מהארכיון", "model": "בונה את המודל"}
SHOWN = ("st", "step", "tik", "err", "note", "doc", "seen")
_taking = threading.Lock()         # one look at a time turns an answer into a draft


def _key():
    return os.environ.get("OVER_MODELS_KEY", "").strip()


def on():
    return bool(_key())


class _Stay(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a):          # the key is not carried elsewhere
        return None


_open_url = urllib.request.build_opener(_Stay).open


def call(method, path, body=None):
    """OVER's answer. A refusal comes with OVER's own words; no answer at all is Unavailable."""
    if not on():
        raise Refused("ה-worker עוד לא חובר: חסר המפתח OVER_MODELS_KEY בשרת.", 503)
    req = urllib.request.Request(API + path, None if body is None else json.dumps(body).encode(), method=method,
                                 headers={"X-API-Key": _key(), "Content-Type": "application/json", "User-Agent": "omap.org.il"})
    try:
        with _open_url(req, timeout=30) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        print("modeljobs: OVER answered", e.code, method, path.split("/")[1], flush=True)
        if e.code in (404, 409, 413, 422, 429):
            try:
                said = json.loads(e.read()).get("detail")
            except Exception:
                said = None
            raise Refused(said if isinstance(said, str) else "גרסאות לעם לא קיבל את הנתונים.", 400 if e.code == 422 else e.code)
        if e.code in (401, 403):
            raise Refused("גרסאות לעם לא קיבל את המפתח OVER_MODELS_KEY.", 503)
        raise Unavailable()
    except Exception as e:
        print("modeljobs: OVER did not answer", type(e).__name__, flush=True)
        raise Unavailable()


def tik(v, city="jerusalem"):
    """The building file's number as the city's archive writes it."""
    if city != "jerusalem":
        v, c = str(v or "").strip(), next((c for c in modelreq.cities() if c["id"] == city), None)
        if not c:
            raise Refused("ה-worker עוד לא בונה מודלים במקום הזה.")
        if not modelreq.tik_ok(c, v):
            raise Refused(f"מספר תיק בניין ב{c['name']} נראה כך: {c['eg']}.")
        return v
    m = re.fullmatch(r"(\d{4})/(\d{1,5})(?:\.(\d{1,2}))?", str(v or "").strip(), re.ASCII)
    if not m:
        raise Refused("צריך את מספר תיק הבניין, למשל 2016/0223.00.")
    return f"{m[1]}/{m[2].zfill(4)}.{(m[3] or '00').zfill(2)}"


def budget():
    return call("GET", "/building-jobs/budget")


def view(rid):
    """How the job stands. An answer that waits becomes a draft here, and the job is over."""
    if not on():
        return {"on": False, "st": "none", "seen": None}
    try:
        j = call("GET", "/building-jobs/" + rid)
        if j["st"] == "answer":
            j = _take(rid)
    except Unavailable:
        j = {"st": "failed", "err": "גרסאות לעם לא ענה, ולכן מצב העבודה לא ידוע. נסו לפתוח שוב בעוד דקה."}
    return {"on": True, "say": STEPS.get(j.get("step")), **{k: j.get(k) for k in SHOWN}}


def _take(rid):
    with _taking:
        j = call("GET", "/building-jobs/" + rid)
        if j["st"] != "answer":                     # another look took it meanwhile
            return j
        c, size = j["context"], {x["name"]: x["m"] for x in j["crops"]}
        try:
            modelgen.accept(rid, j["answer"], size, c.get("foot"), c["ground"], j["usd"], j["tik"], j["plans"])
        except Unavailable:
            raise
        except Refused as e:
            call("POST", f"/building-jobs/{rid}/refuse", {"err": str(e)[:300]})
            return dict(j, st="failed", err=str(e))
        call("DELETE", "/building-jobs/" + rid)
        return {"st": "none", "seen": j.get("seen")}


def sheets(rid):
    return call("GET", f"/building-jobs/{rid}/sheets")


def _approved(rid):
    if modelreq.one(rid)["st"] != "approved":
        raise Refused("קודם מאשרים את הבקשה.")


def ask(rid, d):
    """Guy sends the building to the worker. Its outline on the base map and the ground under it wait beside the job."""
    _approved(rid)
    city = modelreq.city_of(modelreq.one(rid))
    if city != "jerusalem" and city not in modelgen.PAGES:
        raise Refused("ה-worker עוד לא בונה מודלים במקום הזה. המודל נבנה בסשן מידול, ואז בוחרים אותו ב\"המודל במפה\".")
    d = d if isinstance(d, dict) else {}
    t, foot, ground = tik(d.get("tik"), city), modelgen.outline(d.get("foot")), _num(d.get("ground"), -450, 1300)
    call("PUT", "/building-jobs/" + rid, {"city": city, "tik": t, "context": {"foot": foot, "ground": ground}})
    return view(rid)


def mark(rid, d):
    """What Guy marked may go to the language model: {sheet: [[x0, y0, x1, y1]]}, shares of the sheet."""
    _approved(rid)
    d = d if isinstance(d, dict) else {}
    scale = int(_num(d.get("scale"), 20, 500))
    call("POST", f"/building-jobs/{rid}/marks", {"marks": d.get("marks") if isinstance(d.get("marks"), dict) else {}, "scale": scale, "ask": modelgen.spec(scale)})
    return view(rid)


def stop(rid):
    call("DELETE", "/building-jobs/" + rid)
    return view(rid)


def drop(rid):
    """With the request goes its job. When OVER does not answer the request still goes: the job holds nothing about
    who asked, and OVER deletes it by itself after 90 days."""
    if on():
        try:
            call("DELETE", "/building-jobs/" + rid)
        except (Refused, Unavailable):
            pass


def publish(m, plans, city):
    """The model, with its plan files, into OVER."""
    call("PUT", "/building-models/" + m["id"], {"city": city, "model": m, "plans": [{"plan_id": p} for p in plans]})


def unpublish(mid, city):
    try:
        call("DELETE", f"/building-models/{mid}?city={city}")
    except Refused as e:
        if e.code != 404:
            raise
