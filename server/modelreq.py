"""Requests by visitors to model a building, anywhere in the country, from its permit drawings, and Guy's handling of them.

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
from server import country

PREFIX = "model-requests/"
BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KINDS = {"public": "מבנה ציבור", "flats": "בניין מגורים", "house": "בית פרטי", "other": "אחר"}
STATUS = {"new": "ממתינה", "approved": "אושרה", "done": "המודל במפה", "rejected": "לא אושרה"}
PER_DAY, MAX_OPEN, KEEP_DAYS, SAME_M, NOTE_MAX, ALSO_MAX, IP_DAY = 10, 300, 90, 15, 300, 200, 10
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


DATA = os.path.join(BASE, "static", "data", "building-models.json")
_file = (None, [])
CITIES = {"telaviv": "tlv-", "haifa": "hfa-", "beersheva": "b7-", "ramatgan": "rg-", "givatayim": "gv-", "negev": "neg-", "hof-ashkelon": "hof-", "more": "il-"}      # building-models-<city>.json, each written by its own session. "more" holds buildings of many towns, each model with its own city and archive


def models():
    """Every model on the map: the published file and those built on Guy's screen. Read-only: the lists are shared."""
    global _file
    from server import modelgen
    paths = [DATA] + [DATA[:-5] + f"-{c}.json" for c in CITIES]
    t = [os.stat(p).st_mtime_ns if os.path.exists(p) else 0 for p in paths]      # 0: a copy of the code without the data
    if _file[0] != t:
        out = []
        if t[0]:
            with open(DATA, encoding="utf-8") as f:
                out = json.load(f)["m"]
        for c, p, on in zip(CITIES, paths[1:], t[1:]):
            out = out + (_city(p, CITIES[c]) if on else [])
        _file = (t, out)
    return _file[1] + modelgen.published()


def _vol(m):
    """An outer volume from an outline, not from a plan: it names where its outline and its heights came from instead of a file number."""
    v = m.get("vol")
    return bool(v and v["asof"] and all(len(v[k]) == 2 and v[k][1].startswith("https://") for k in ("outline", "heights")) and not re.search(r'[<>"]', v["asof"] + "".join(v["outline"] + v["heights"])))


def _city(path, prefix):
    """The models of another city, each with its city and archive. A bad one, or a bad file, is left out and logged."""
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
        city, archive, ms = d["city"], d["archive"], d["m"]
    except (OSError, ValueError, KeyError, TypeError) as e:
        print("models:", os.path.basename(path), "not read:", type(e).__name__, flush=True)
        return []
    out, seen = [], set()
    for m in ms:
        try:
            c, a = (m["city"], m["archive"]) if prefix == CITIES["more"] else (city, archive)
            text = [c, a, m["id"], m["name"], m["tik"], m["url"], m.get("more") or "", m.get("tag") or "", m.get("st") or ""]
            ok = m["id"].startswith(prefix) and m["id"] not in seen and m["url"].startswith("https://") and (m["tik"] or _vol(m)) and not re.search(r'[<>"]', "".join(text))
            ok = ok and c.strip() and a.strip() and len(m["at"]) == 2 and m["f"] and isinstance(m["zero"], (int, float)) and any(f["k"] not in ("balcony", "basement") for f in m["f"])
        except (KeyError, TypeError, AttributeError):
            ok = False
        if ok:
            seen.add(m["id"])
            out.append({**m, "city": c, "archive": a})
        else:
            print("models:", os.path.basename(path), "left out:", str(m.get("id") if isinstance(m, dict) else m)[:60], flush=True)
    return out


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


def cities(_c=[]):
    """The cities whose permit archives the worker and the admin page know, with their boundaries. One file with the page's
    form. Everywhere else a request has the city OTHER, and server/country.py says where it is."""
    if not _c:
        with open(os.path.join(BASE, "static", "data", "model-cities.json"), encoding="utf-8") as f:
            _c.extend(json.load(f)["cities"])
    return _c


#: a request from outside those cities: its authority, settlement and planning committee are in `auth`, `town`, `plan`
OTHER = {"id": "other", "name": "", "eg": "1234"}


def city_of(r):
    return r.get("city") or "jerusalem"          # requests from before the other cities carry none


def where(r):
    """{auth, town, plan} of a request. One from before 2026-12-27 has none written: they come from its point."""
    return {k: r[k] for k in ("auth", "town", "plan")} if "auth" in r else {k: v for k, v in (country.at(r["at"]) or {"auth": "", "town": "", "plan": ""}).items() if k != "akind"}


def city_name(r):
    w = where(r)
    return next((c["name"] for c in cities() if c["id"] == city_of(r)), "") or w["town"] or w["auth"]


def in_city(at):
    """The city whose municipal boundary (GovMap 125, pipeline/building_models_map/city.py) holds the point, or None.
    Not by the parcel: in parts of Jerusalem's centre the register has none near the point."""

    def ring(r):
        s, (x, y) = False, at
        for (ax, ay), (bx, by) in zip(r, r[1:]):
            if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
                s = not s
        return s
    return next((c for c in cities() if any(ring(p[0]) and not any(ring(h) for h in p[1:]) for p in c["polys"])), None)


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
    return {"id": r["id"], "t": r["t"], "at": r["at"], "addr": r["addr"], "place": city_name(r), "g": r["g"], "h": r["h"], "st": r["st"], "status": STATUS[r["st"]],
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
    w, city = country.at([lng, lat]), in_city([lng, lat])          # nan is in neither
    if not w and not city:
        raise Refused("המקום הזה מחוץ לשטח הרשויות המקומיות בישראל, ואין לאתר ארכיון של תוכניות היתר בשבילו.")
    w = w or {"auth": city["name"], "town": "", "plan": ""}
    return [lng, lat], city or OTHER, {k: w[k] for k in ("auth", "town", "plan")}


def tik_ok(city, tik):
    """A building file number as the city's archive writes it: 2016/0223 in Jerusalem, digits elsewhere (small archives have short ones)."""
    return bool(re.fullmatch(r"\d{4}/\d{1,5}(\.\d{1,2})?" if city["id"] == "jerusalem" else r"\d[\d/-]{0,14}" if city["id"] == "other" else r"\d[\d/-]{2,14}", tik, re.ASCII))


def create(email, ip, d, free=False):
    """A new request, or joining an open one for the same building. (public form, joined?) `free`: a signed-in admin, no quotas."""
    if not isinstance(d, dict):
        raise Refused("בקשה לא תקינה.")
    at, city, w = _at(d.get("at"))
    kind, tik, note = d.get("kind"), str(d.get("tik") or "").strip(), re.sub(r"\s+", " ", str(d.get("note") or "")).strip()
    if kind not in KINDS:
        raise Refused("בחרו סוג בניין.")
    if tik and not tik_ok(city, tik):
        raise Refused(f"מספר תיק בניין ב{city['name']} נראה כך: {city['eg']}." if city["name"] else "במספר תיק בניין כותבים רק ספרות, קו נטוי או מקף. אם אתם לא בטוחים, השאירו ריק.")
    if len(note) > NOTE_MAX:
        raise Refused(f"ההערה ארוכה מדי (עד {NOTE_MAX} תווים).")
    if "@" in note or len(re.sub(r"[\s\-().+]", "", " ".join(re.findall(r"[\d][\d\s\-().+]{7,}\d", note)))) >= 9:
        raise Refused("אל תכתבו בהערה דוא\"ל, טלפון או מספר זהות.")
    has = modelled(at)
    if has:
        raise Refused(f"כבר יש במפה מודל לבניין הזה: {has['name']}.", 409, model=has["id"])
    if not free:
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
        if not free and sum(r["email"] == email and now - r["t"] < DAY for r in _items.values()) >= PER_DAY:
            raise Refused(f"אפשר לבקש עד {PER_DAY} בניינים ביממה.", 429)
        if not free and sum(r["st"] == "new" for r in _items.values()) >= MAX_OPEN:
            raise Refused("יש כרגע יותר מדי בקשות שממתינות. נסו שוב בעוד כמה ימים.", 429)
        if not free:
            _rate("new:" + ip, IP_DAY, DAY)          # a cookie is easy to drop, so new requests are counted by address too
        r = {"id": secrets.token_hex(8), "t": int(now), "email": email, "at": at, "city": city["id"], **w, "kind": kind, "tik": tik, "note": note,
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
        items = [dict(r, **w, arch=country.archive(w["plan"])) for r in sorted(_items.values(), key=lambda r: -r["t"]) for w in [where(r)]]
        return {"items": items, "kinds": KINDS, "status": STATUS, "cities": {c["id"]: c["name"] for c in cities()},
                "models": [{"id": m["id"], "name": m["name"], **({"own": 1} if re.match(r"(?:[a-z0-9-]+-)?r-[0-9a-f]{16}$", m["id"]) else {})} for m in models()], "keep_days": KEEP_DAYS}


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
