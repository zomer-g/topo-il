"""Requests by visitors to model a building in Jerusalem from its permit drawings, and Guy's handling of them.

A request is one JSON object in storage, model-requests/<id>.json (locally a folder, MODELREQ_DIR), so two
processes during a deploy never overwrite each other's list. A write that fails raises Unavailable: nobody is
told "sent" about a request that was not kept (server/keep.py only logs, which is right for quotas, not here).

Approving only marks a request. The modelling is Guy's next press on the same screen: server/modelgen.py.

Who asks: anybody (Guy, 2026-12-24). A random token in a cookie of the browser stands for the person, and only its
hash is kept ("anon:<hash>"). The variable MODELREQ_SIGNIN=1 asks for the xhostd sign-in instead, and then `email`
is the address. The field is called `email` in both cases.

Personal data: that identity, of who asked and of who joined, the building's place and the free text. Only admins
(ASK_ADMINS) read them. Deleted KEEP_DAYS after the request was handled, or at once when the person cancels.
"""
import hashlib, json, math, os, re, secrets, tempfile, threading, time, urllib.request
from collections import deque

PREFIX = "model-requests/"
BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KINDS = {"public": "מבנה ציבור", "flats": "בניין מגורים", "house": "בית פרטי", "other": "אחר"}
STATUS = {"new": "ממתינה", "approved": "אושרה", "done": "המודל במפה", "rejected": "לא אושרה"}
PER_DAY, MAX_OPEN, KEEP_DAYS, SAME_M, NOTE_MAX, ALSO_MAX, IP_DAY = 10, 100, 90, 15, 300, 200, 20
BOX = (35.08, 31.70, 35.28, 31.89)          # a quick look, then the city boundary (in_city)
OVER = os.environ.get("OVER_API", "https://www.over.org.il/api").rstrip("/")
DAY = 86400

_lock = threading.RLock()
_items, _tags, _read_at = {}, {}, 0.0
_hits = {}


class Refused(ValueError):
    """A request we do not take; the text is for the person. `extra` goes with it to the page."""
    def __init__(self, msg, code=400, **extra):
        super().__init__(msg)
        self.code, self.extra = code, extra


class Unavailable(Exception):
    pass


# ---- storage ----
def _dir():
    d = os.environ.get("MODELREQ_DIR") or os.path.join(tempfile.gettempdir(), "topo-model-requests")
    os.makedirs(d, exist_ok=True)
    return d


def _list():
    if not os.environ.get("S3_BUCKET"):
        return {f[:-5]: str(os.stat(os.path.join(_dir(), f)).st_mtime_ns) for f in os.listdir(_dir()) if f.endswith(".json")}
    from server.tiles import s3, bucket
    out, tok = {}, None
    while True:
        r = s3().list_objects_v2(Bucket=bucket(), Prefix=PREFIX, **({"ContinuationToken": tok} if tok else {}))
        for o in r.get("Contents", []):
            if o["Key"].endswith(".json"):
                out[o["Key"][len(PREFIX):-5]] = o["ETag"]
        tok = r.get("NextContinuationToken")
        if not tok:
            return out


def _get(i):
    if not os.environ.get("S3_BUCKET"):
        with open(os.path.join(_dir(), i + ".json"), encoding="utf-8") as f:
            return json.load(f)
    from server.tiles import s3, bucket
    return json.loads(s3().get_object(Bucket=bucket(), Key=PREFIX + i + ".json")["Body"].read())


def _put(r):
    data = json.dumps(r, ensure_ascii=False, separators=(",", ":")).encode()
    try:
        if os.environ.get("S3_BUCKET"):
            from server.tiles import s3, bucket
            _tags[r["id"]] = s3().put_object(Bucket=bucket(), Key=PREFIX + r["id"] + ".json", Body=data, ContentType="application/json").get("ETag")
        else:
            with open(os.path.join(_dir(), r["id"] + ".json"), "wb") as f:
                f.write(data)
    except Exception as e:
        print("modelreq: save failed", type(e).__name__, flush=True)
        raise Unavailable()
    _items[r["id"]] = r


def _del(i):
    try:
        if os.environ.get("S3_BUCKET"):
            from server.tiles import s3, bucket
            s3().delete_object(Bucket=bucket(), Key=PREFIX + i + ".json")
        else:
            os.remove(os.path.join(_dir(), i + ".json"))
    except Exception as e:
        print("modelreq: delete failed", type(e).__name__, flush=True)
        raise Unavailable()
    _items.pop(i, None)
    _tags.pop(i, None)
    from server import modelgen
    modelgen.drop(i)


def sync(max_age=0):
    """Reads what changed in storage since the last look, and deletes what is past its time."""
    global _read_at
    with _lock:
        if _read_at and time.time() - _read_at < max_age:
            return
        try:
            tags = _list()
            for i in [i for i in _items if i not in tags]:
                _items.pop(i), _tags.pop(i, None)
            for i, t in tags.items():
                if _tags.get(i) != t or i not in _items:
                    _items[i], _tags[i] = _get(i), t
        except Exception as e:
            print("modelreq: read failed", type(e).__name__, flush=True)
            raise Unavailable()
        _read_at = time.time()
        for r in list(_items.values()):
            if r["st"] in ("done", "rejected") and time.time() - r.get("t1", r["t"]) > KEEP_DAYS * DAY:
                _del(r["id"])


def warm():
    """Twice a day, so old requests are deleted on time even when nobody opens the page."""
    def run():
        while True:
            try:
                sync()
            except Unavailable:
                pass
            time.sleep(DAY / 2)
    threading.Thread(target=run, daemon=True).start()


# ---- places ----
def dist(a, b):
    k = math.pi / 180
    return math.hypot((b[0] - a[0]) * k * math.cos((a[1] + b[1]) / 2 * k), (b[1] - a[1]) * k) * 6371000


def models():
    """Every model on the map: the pilot's file, the Western Negev one (outer volumes, pipeline/oct7_buildings) and
    those built on Guy's screen."""
    from server import modelgen
    out = []
    for n in ("building-models.json", "building-models-negev.json"):
        with open(os.path.join(BASE, "static", "data", n), encoding="utf-8") as f:
            out += json.load(f)["m"]
    return out + modelgen.published()


def modelled(at):
    """The model that already stands on this point (or within 2 m of its outline's box; the nearest when a garage
    reaches under a neighbour), else None."""
    far = lambda m: math.hypot((at[0] - m["at"][0]) * .85, at[1] - m["at"][1])
    for m in sorted(models(), key=far):
        x = (at[0] - m["at"][0]) * 111320 * math.cos(math.radians(at[1]))
        y = (at[1] - m["at"][1]) * 110900
        for f in m["f"]:
            r = f["r"][0]
            if f["k"] != "balcony" and min(p[0] for p in r) - 2 <= x <= max(p[0] for p in r) + 2 and min(p[1] for p in r) - 2 <= y <= max(p[1] for p in r) + 2:
                return {"id": m["id"], "name": m["name"]}
    return None


def in_city(at, _c={}):
    """Inside Jerusalem's municipal boundary (GovMap 125, pipeline/building_models_map/city.py). Not by the parcel:
    in parts of the centre the register has none near the point."""
    if not _c:
        with open(os.path.join(BASE, "static", "data", "jerusalem-boundary.json"), encoding="utf-8") as f:
            _c["p"] = json.load(f)["polys"]

    def ring(r):
        s, (x, y) = False, at
        for (ax, ay), (bx, by) in zip(r, r[1:]):
            if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
                s = not s
        return s
    return any(ring(p[0]) and not any(ring(h) for h in p[1:]) for p in _c["p"])


def place(at):
    """The address and parcel from OVER's register, None when it has no parcel there or does not answer
    (the building is known by its point, so a slow OVER must not lose the request)."""
    try:
        req = urllib.request.Request(f"{OVER}/nadlan/point?lat={at[1]:.6f}&lon={at[0]:.6f}&deals=false&limit=1", headers={"User-Agent": "omap.org.il (+https://omap.org.il/about)"})
        with urllib.request.urlopen(req, timeout=5) as r:
            d = (json.loads(r.read()).get("data") or [None])[0]
    except Exception as e:
        print("modelreq: place failed", type(e).__name__, flush=True)
        return None
    if not d or not d.get("identity") or (d["identity"].get("distance_m") or 0) > 30:
        return None
    i = d["identity"]
    near = [a for a in i.get("addresses") or [] if a.get("lat") is not None and a.get("street")]
    a = min(near, key=lambda a: dist(at, (a["lon"], a["lat"])), default=None)
    addr = f"{a['street']} {a.get('house') or ''}".strip() if a and dist(at, (a["lon"], a["lat"])) <= 80 else next(iter(i.get("streets") or []), "")
    return {"addr": str(addr)[:80], "g": i.get("gush"), "h": i.get("helka")}


# ---- what a person may do ----
def signin():
    return os.environ.get("MODELREQ_SIGNIN", "").strip().lower() in ("1", "true", "yes")


def anon(token):
    """The identity behind a browser's token, or None when it is not one of ours."""
    return "anon:" + hashlib.sha256(token.encode()).hexdigest()[:32] if re.fullmatch(r"[A-Za-z0-9_-]{32}", token or "", re.ASCII) else None


def _rate(key, n=30, per=3600):
    now = time.time()
    with _lock:
        if len(_hits) > 5000:
            _hits.clear()
        q = _hits.setdefault(key, deque())
        while q and now - q[0] > per:
            q.popleft()
        if len(q) >= n:
            raise Refused("יותר מדי פניות. נסו שוב מאוחר יותר.", 429)
        q.append(now)


def _mine(r, email):
    return r["email"] == email or any(a["email"] == email for a in r["also"])


def public(r, email):
    """What the person who asked sees: never anyone else's address or text."""
    own = r["email"] == email
    return {"id": r["id"], "t": r["t"], "at": r["at"], "addr": r["addr"], "g": r["g"], "h": r["h"], "st": r["st"], "status": STATUS[r["st"]],
            "own": own, "n": 1 + len(r["also"]), "msg": r.get("msg", ""), "model": r.get("model"),
            **({"kind": KINDS[r["kind"]], "tik": r["tik"], "note": r["note"]} if own else {})}


def mine(email):
    sync(20)
    with _lock:
        return [public(r, email) for r in sorted(_items.values(), key=lambda r: -r["t"]) if _mine(r, email)]


def _at(v):
    try:
        lng, lat = (round(float(x), 6) for x in v)
    except (TypeError, ValueError):
        raise Refused("חסר מיקום של בניין.")
    if not (BOX[0] <= lng <= BOX[2] and BOX[1] <= lat <= BOX[3] and in_city([lng, lat])):      # also refuses nan
        raise Refused("כרגע אפשר לבקש מודל רק לבניינים בירושלים.")
    return [lng, lat]


def create(email, ip, d):
    """A new request, or joining an open one for the same building. (public form, joined?)"""
    if not isinstance(d, dict):
        raise Refused("בקשה לא תקינה.")
    at = _at(d.get("at"))
    kind, tik, note = d.get("kind"), str(d.get("tik") or "").strip(), re.sub(r"\s+", " ", str(d.get("note") or "")).strip()
    if kind not in KINDS:
        raise Refused("בחרו סוג בניין.")
    if tik and not re.fullmatch(r"\d{4}/\d{1,5}(\.\d{1,2})?", tik, re.ASCII):
        raise Refused("מספר תיק בניין נראה כך: 2016/0223 או 2016/0223.00.")
    if len(note) > NOTE_MAX:
        raise Refused(f"ההערה ארוכה מדי (עד {NOTE_MAX} תווים).")
    if "@" in note or len(re.sub(r"[\s\-().+]", "", " ".join(re.findall(r"[\d][\d\s\-().+]{7,}\d", note)))) >= 9:
        raise Refused("אל תכתבו בהערה דוא\"ל, טלפון או מספר זהות.")
    has = modelled(at)
    if has:
        raise Refused(f"כבר יש במפה מודל לבניין הזה: {has['name']}.", 409, model=has["id"])
    _rate("ip:" + ip)
    _rate("em:" + email)
    p = place(at) or {"addr": "", "g": None, "h": None}
    sync()
    with _lock:
        now = time.time()
        for r in _items.values():
            if r["st"] in ("new", "approved") and dist(r["at"], at) <= SAME_M:
                if _mine(r, email):
                    raise Refused("כבר ביקשתם מודל לבניין הזה.", 409, id=r["id"])
                if len(r["also"]) < ALSO_MAX:
                    r = dict(r, also=r["also"] + [{"email": email, "t": int(now)}])
                    _put(r)
                return public(r, email), True
        if sum(r["email"] == email and now - r["t"] < DAY for r in _items.values()) >= PER_DAY:
            raise Refused(f"אפשר לבקש עד {PER_DAY} בניינים ביממה.", 429)
        if sum(r["st"] == "new" for r in _items.values()) >= MAX_OPEN:
            raise Refused("יש כרגע יותר מדי בקשות שממתינות. נסו שוב בעוד כמה ימים.", 429)
        _rate("new:" + ip, IP_DAY, DAY)          # a cookie is easy to drop, so new requests are counted by address too
        r = {"id": secrets.token_hex(8), "t": int(now), "email": email, "at": at, "kind": kind, "tik": tik, "note": note,
             "addr": p["addr"], "g": p["g"], "h": p["h"], "st": "new", "also": []}
        _put(r)
        return public(r, email), False


def cancel(email, i):
    """Takes this person out. The request goes too, unless others joined it: then it stays theirs, without the text."""
    sync()
    with _lock:
        r = _items.get(i)
        if not r or not _mine(r, email):
            raise Refused("הבקשה לא נמצאה.", 404)
        if r["email"] != email:
            _put(dict(r, also=[a for a in r["also"] if a["email"] != email]))
        elif r["also"]:
            _put(dict(r, email=r["also"][0]["email"], also=r["also"][1:], note=""))
        else:
            _del(i)


# ---- admin ----
def one(i):
    sync()
    with _lock:
        if i not in _items:
            raise Refused("הבקשה כבר לא קיימת. ייתכן שבוטלה.", 404)
        return dict(_items[i])


def exists(i):
    sync()
    return i in _items


def everything():
    sync()
    with _lock:
        return {"items": sorted(_items.values(), key=lambda r: -r["t"]), "kinds": KINDS, "status": STATUS,
                "models": [{"id": m["id"], "name": m["name"], **({"own": 1} if m["id"].startswith("r-") else {})} for m in models()], "keep_days": KEEP_DAYS}


def decide(i, d):
    st, msg, model = (d.get("st"), str(d.get("msg") or "").strip(), d.get("model") or None) if isinstance(d, dict) else (None, "", None)
    if st not in STATUS:
        raise Refused("מצב לא מוכר.")
    if len(msg) > NOTE_MAX:
        raise Refused(f"ההודעה ארוכה מדי (עד {NOTE_MAX} תווים).")
    if model and model not in {m["id"] for m in models()}:
        raise Refused("המודל לא נמצא במפה.")
    if st == "done" and not model:
        raise Refused("בחרו איזה מודל במפה שייך לבקשה.")
    sync()
    with _lock:
        r = _items.get(i)
        if not r:
            raise Refused("הבקשה כבר לא קיימת. ייתכן שבוטלה.", 404)
        r = dict(r, st=st, msg=msg, model=model if st == "done" else None, t1=int(time.time()))
        _put(r)
        return r


def remove(i):
    sync()
    with _lock:
        if i not in _items:
            raise Refused("הבקשה כבר לא קיימת.", 404)
        _del(i)
