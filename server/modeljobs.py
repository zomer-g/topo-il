"""The queue between Guy's screen (/admin/models) and the modelling worker in GOVSCRAPER (omap_models.py there).

The worker sits on a machine that can read the municipality's archive. Two steps, with Guy between them:
  read   it downloads the drawing of the building file and sends back small pictures of the sheets, too coarse to read
  model  Guy marked on them what may leave (no form, names or signatures); the worker cuts those parts only, asks
         the language model and sends back its numbers. The floors, the place on the map and the draft are made here (modelgen).

Money: the worker holds its own GEMINI_API_KEY, but asks here before every call (reserve), against the same ledger
and caps as the calls made on the screen. What is asked of the model (prompt, schema, model) also comes from here.

One object per job, model-jobs/<request id>.json, and its pictures in model-sheets/<request id>.json; both go when the
job ends or with the request. The worker never gets who asked or what they wrote. Its key: MODEL_WORKER_KEY.
"""
import base64, os, re, secrets, time

from server import modelgen, modelreq
from server.modelgen import _del, _get, _keys, _lock, _num, _put
from server.modelreq import Refused, Unavailable

JOBS, SHEETS = "model-jobs/", "model-sheets/"
LEASE, TRIES = 900, 3              # seconds without a word from the worker; times a drawing is read before giving up
MAX_SHEETS, MAX_PIC, MAX_MARKS, MAX_CALL = 24, 700_000, 24, .3
STEPS = {"read": "קורא את השרטוט מהארכיון", "model": "בונה את המודל"}
_seen = 0.0                        # when the worker last asked for work, in this process


def on():
    return len(os.environ.get("MODEL_WORKER_KEY", "").strip()) >= 24


def allowed(header):
    """Whether the Authorization header carries the worker's key."""
    k = os.environ.get("MODEL_WORKER_KEY", "").strip()
    return on() and secrets.compare_digest((header or "").encode(), ("Bearer " + k).encode())


def _job(rid):
    return _get(JOBS + rid + ".json")


def _save(j):
    _put(JOBS + j["id"] + ".json", j)


def tik(v):
    m = re.fullmatch(r"(\d{4})/(\d{1,5})(?:\.(\d{1,2}))?", str(v or "").strip(), re.ASCII)
    if not m:
        raise Refused("צריך את מספר תיק הבניין, למשל 2016/0223.00.")
    return f"{m[1]}/{m[2].zfill(4)}.{(m[3] or '00').zfill(2)}"


def drop(rid):
    _del(SHEETS + rid + ".json")
    _del(JOBS + rid + ".json")


def _expire(j):
    """A worker that went silent: reading is free, so it is done again; a paid step is never repeated by itself."""
    if j["st"] != "busy" or time.time() - j["beat"] < LEASE:
        return j
    if j["step"] == "read" and j["tries"] < TRIES:
        j = dict(j, st="wait")
    else:
        j = dict(j, st="failed", err="ה-worker הפסיק לענות באמצע." + (" ייתכן שקריאה למודל השפה חויבה, ולכן היא נרשמה במחיר המרבי." if j["step"] == "model" else ""))
    _save(j)
    return j


# ---- Guy's screen ----
def view(rid):
    with _lock:
        j = _job(rid)
        if not j:
            return {"on": on(), "st": "none", "seen": round(time.time() - _seen) if _seen else None}
        j = _expire(j)
        return {"on": on(), "seen": round(time.time() - _seen) if _seen else None, "say": STEPS[j["step"]], **{k: j.get(k) for k in ("st", "step", "tik", "err", "note", "doc")}}


def sheets(rid):
    return _get(SHEETS + rid + ".json") or {"sheets": []}


def _open(rid):
    if not on():
        raise Refused("ה-worker עוד לא חובר: חסר המפתח MODEL_WORKER_KEY בשרת.", 503)
    if modelreq.one(rid)["st"] != "approved":
        raise Refused("קודם מאשרים את הבקשה.")


def ask(rid, d):
    """Guy sends the building to the worker, with its outline on the base map and the ground under it."""
    _open(rid)
    d = d if isinstance(d, dict) else {}
    t, foot, ground = tik(d.get("tik")), modelgen.outline(d.get("foot")), _num(d.get("ground"), -450, 1300)
    with _lock:
        j = _job(rid)
        if j and _expire(j)["st"] == "busy":
            raise Refused("ה-worker עובד עכשיו על הבניין הזה.", 409)
        _del(SHEETS + rid + ".json")
        _save({"id": rid, "st": "wait", "step": "read", "tik": t, "foot": foot, "ground": ground, "t": round(time.time()), "tries": 0})
    return view(rid)


def mark(rid, d):
    """What Guy marked may leave: {sheet: [[x0, y0, x1, y1]]}, shares of the sheet."""
    _open(rid)
    d = d if isinstance(d, dict) else {}
    known, m = {s["key"] for s in sheets(rid)["sheets"]}, d.get("marks")
    if not isinstance(m, dict) or not m or not set(m) <= known or any(not isinstance(v, list) or not v for v in m.values()) or sum(map(len, m.values())) > MAX_MARKS:
        raise Refused("סמנו על הגיליון את החלק עם תוכניות הקומות והחתך.")
    out = {}
    for k, v in m.items():
        for b in v:
            if not isinstance(b, list) or len(b) != 4:
                raise Refused("סימון לא תקין.")
            b = [round(_num(x, 0, 1), 5) for x in b]
            if b[2] - b[0] < .005 or b[3] - b[1] < .005:
                raise Refused("סימון קטן מדי.")
            out.setdefault(k, []).append(b)
    scale = int(_num(d.get("scale"), 20, 500))
    with _lock:
        j = _job(rid)
        if not j or j["st"] not in ("mark", "failed"):
            raise Refused("אין גיליון שמחכה לסימון.", 409)
        _save(dict(j, st="wait", step="model", marks=out, scale=scale, tries=0, err=None, note=None))
    return view(rid)


def stop(rid):
    with _lock:
        drop(rid)
    return view(rid)


# ---- the worker ----
def waiting():
    global _seen
    _seen = time.time()
    n = 0
    with _lock:
        for k in _keys(JOBS):
            j = _get(k)
            if j and not modelreq.exists(j["id"]):          # its request was cancelled while the job was being saved
                drop(j["id"])
            elif j:
                n += _expire(j)["st"] == "wait"
    return {"waiting": n}


def claim(d):
    """The oldest waiting job, for this worker alone while it keeps in touch."""
    global _seen
    _seen = time.time()
    with _lock:
        todo = sorted((j for k in _keys(JOBS) for j in [_get(k)] if j and _expire(j)["st"] == "wait"), key=lambda j: j["t"])
        for j in todo:
            try:
                r = modelreq.one(j["id"])
            except Refused:                     # cancelled meanwhile
                drop(j["id"])
                continue
            if r["st"] != "approved":
                continue
            j = dict(j, st="busy", lease=secrets.token_urlsafe(18), beat=time.time(), tries=j["tries"] + 1, note=None)
            _save(j)
            out = {k: j[k] for k in ("id", "lease", "step", "tik")}
            if j["step"] == "model":
                out |= {"marks": j["marks"], "scale": j["scale"], "doc": j["doc"], "ask": modelgen.spec(j["scale"])}
            return {"job": out}
    return {"job": None}


def _mine(rid, d):
    """The job, when it is still this worker's."""
    j = _job(rid)
    if not j or j["st"] != "busy" or not isinstance(d, dict) or not secrets.compare_digest(str(d.get("lease") or "").encode(), j["lease"].encode()):
        raise Refused("the job is not yours any more", 409)
    return j


def _worker(fn):
    def call(rid, d):
        global _seen
        _seen = time.time()
        with _lock:
            return fn(_mine(rid, d), d)
    return call


@_worker
def beat(j, d):
    _save(dict(j, beat=time.time(), note=str(d.get("note") or "")[:120]))
    return {"ok": True}


@_worker
def fail(j, d):
    _save(dict(j, st="failed", err=str(d.get("err") or "ה-worker נכשל.")[:300]))
    return {"ok": True}


@_worker
def pictures(j, d):
    """The sheets of the drawing, small. doc: which document of the file it is, so the second step reads the same one."""
    out, L, doc = [], d.get("sheets"), d.get("doc")
    if j["step"] != "read" or not isinstance(L, list) or not 1 <= len(L) <= MAX_SHEETS or not isinstance(doc, list) or not 1 <= len(doc) <= 12:
        raise Refused("bad sheets")
    for x in doc:
        if not isinstance(x, dict) or not re.fullmatch(r"https://jerarchivews\.jerusalem\.muni\.il/api/items/[A-Za-z0-9{}-]{8,60}", str(x.get("url") or ""), re.ASCII):
            raise Refused("bad document")
    for s in L:
        try:
            key, raw = str(s["key"]), base64.b64decode(s["jpg"], validate=True)
            size = [_num(s["w_cm"], 1, 2000), _num(s["h_cm"], 1, 2000)]
        except (KeyError, TypeError, ValueError) as e:
            raise e if isinstance(e, Refused) else Refused("bad sheet")
        if not re.fullmatch(r"[a-z0-9_]{1,20}", key, re.ASCII) or raw[:3] != b"\xff\xd8\xff" or len(raw) > MAX_PIC:
            raise Refused("bad sheet")
        out.append({"key": key, "cm": size, "jpg": s["jpg"]})
    _put(SHEETS + j["id"] + ".json", {"sheets": out})
    _save(dict(j, st="mark", note=None, doc=[{k: str(x.get(k) or "")[:120] for k in ("url", "name", "date", "fmt")} for x in doc]))
    return {"ok": True}


@_worker
def reserve(j, d):
    if j["step"] != "model":
        raise Refused("nothing to pay for in this step")
    row = modelgen.reserve(j["id"], _num(d.get("usd"), 0.0001, MAX_CALL))
    _save(dict(j, beat=time.time(), rows=j.get("rows", []) + [row]))
    return {"row": row}


@_worker
def settle(j, d):
    if d.get("row") not in j.get("rows", []):
        raise Refused("unknown row")
    modelgen.settle(j["id"], d["row"], _num(d.get("usd"), 0, MAX_CALL))
    _save(dict(j, beat=time.time(), rows=[r for r in j["rows"] if r != d["row"]], usd=round(j.get("usd", 0) + d["usd"], 5)))
    return {"ok": True}


@_worker
def result(j, d):
    """The model's numbers, checked again and made into a draft exactly as when the screen asked for them."""
    if j["step"] != "model":
        raise Refused("nothing was asked")
    try:
        size = {str(c["name"])[:30]: [_num(v, .5, 1500) for v in c["m"]] for c in d["crops"]}
        if not size or len(size) > modelgen.MAX_CROPS or any(len(v) != 2 for v in size.values()):
            raise ValueError
    except (KeyError, TypeError, ValueError):
        raise Refused("bad crops")
    try:
        modelgen.accept(j["id"], d.get("answer"), size, j["foot"], j["ground"], j.get("usd", 0), j["tik"])
    except Unavailable:
        raise
    except Refused as e:
        _save(dict(j, st="failed", err=str(e)))
        return {"ok": False, "err": str(e)}
    drop(j["id"])
    return {"ok": True}
