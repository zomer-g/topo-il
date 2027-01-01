"""What visitors send to Guy from the map (his request, 2027-01-01): a mistake they found at a point, and an order to model a
bridge or an interchange by its approved plan.

One JSON object each in storage, map-reports/<id>.json (locally a folder, REPORTS_DIR), written like the requests for building
models (server/modelreq.py), and by the same rules: a write that fails is an error to the person, never "sent"; anybody may
send, a random token in a cookie stands for them and only its hash is kept; only admins (ASK_ADMINS) read what was written.

  k "report"  a mistake: what (WHAT), note, and the address of the view when they chose to add it
  k "bridge"  an order: way (the bridge in OSM), name, scope (this bridge or the whole interchange), plan, note. The place and the
              name are ours, by the way's number. A second person who asks for the same bridge joins the open order.

Deleted KEEP_DAYS after it was handled, or at once when the person cancels.
"""
import gzip, json, os, re, secrets, tempfile, threading, time

from server import bridgefull, bridges, country
from server.modelreq import ALSO_MAX, DAY, Refused, Unavailable, _rate, dist

PREFIX = "map-reports/"
WHAT = {"bridge": "גשר או מנהרה", "building": "בניין או מודל תלת-ממדי", "terrain": "גובה או תבליט", "road": "כביש, שביל או שם", "layer": "נתון באחת השכבות", "other": "אחר"}
SCOPE = {"one": "הגשר הזה", "all": "כל המחלף"}
STATUS = {"report": {"new": "ממתין", "approved": "בטיפול", "done": "טופל", "rejected": "נבדק, בלי שינוי"},
          "bridge": {"new": "ממתינה", "approved": "בטיפול", "done": "מודל לפי תוכנית", "rejected": "לא אפשרי כרגע"}}
PER_DAY, IP_DAY, MAX_OPEN, KEEP_DAYS, NOTE_MAX, VIEW_MAX = 10, 30, 500, 90, 1000, 1500
BOX = (33.5, 29, 36.5, 34)         # what the map shows, neighbours and sea too
ID = re.compile(r"[0-9a-f]{16}")

_lock = threading.RLock()
_items, _tags, _read_at = {}, {}, 0.0


# ---- storage ----
def _dir():
    d = os.environ.get("REPORTS_DIR") or os.path.join(tempfile.gettempdir(), "topo-map-reports")
    os.makedirs(d, exist_ok=True)
    return d


def _s3():
    from server.tiles import s3, bucket
    return s3(), bucket()


def _list():
    if not os.environ.get("S3_BUCKET"):
        return {f[:-5]: str(os.stat(os.path.join(_dir(), f)).st_mtime_ns) for f in os.listdir(_dir()) if f.endswith(".json")}
    c, b = _s3()
    out, tok = {}, None
    while True:
        r = c.list_objects_v2(Bucket=b, Prefix=PREFIX, **({"ContinuationToken": tok} if tok else {}))
        out.update({o["Key"][len(PREFIX):-5]: o["ETag"] for o in r.get("Contents", []) if o["Key"].endswith(".json")})
        tok = r.get("NextContinuationToken")
        if not tok:
            return out


def _get(i):
    if not os.environ.get("S3_BUCKET"):
        with open(os.path.join(_dir(), i + ".json"), encoding="utf-8") as f:
            return json.load(f)
    c, b = _s3()
    return json.loads(c.get_object(Bucket=b, Key=PREFIX + i + ".json")["Body"].read())


def _put(r):
    data = json.dumps(r, ensure_ascii=False, separators=(",", ":")).encode()
    try:
        if os.environ.get("S3_BUCKET"):
            c, b = _s3()
            _tags[r["id"]] = c.put_object(Bucket=b, Key=PREFIX + r["id"] + ".json", Body=data, ContentType="application/json").get("ETag")
        else:
            with open(os.path.join(_dir(), r["id"] + ".json"), "wb") as f:
                f.write(data)
    except Exception as e:
        print("reports: save failed", type(e).__name__, flush=True)
        raise Unavailable()
    _items[r["id"]] = r


def _del(i):
    try:
        if os.environ.get("S3_BUCKET"):
            c, b = _s3()
            c.delete_object(Bucket=b, Key=PREFIX + i + ".json")
        else:
            os.remove(os.path.join(_dir(), i + ".json"))
    except Exception as e:
        print("reports: delete failed", type(e).__name__, flush=True)
        raise Unavailable()
    _items.pop(i, None)
    _tags.pop(i, None)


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
            print("reports: read failed", type(e).__name__, flush=True)
            raise Unavailable()
        _read_at = time.time()
        for r in list(_items.values()):
            if r["st"] in ("done", "rejected") and time.time() - r.get("t1", r["t"]) > KEEP_DAYS * DAY:
                _del(r["id"])


def warm():
    """Twice a day, so old ones are deleted on time even when nobody opens the page."""
    def run():
        while True:
            try:
                sync()
            except Unavailable:
                pass
            time.sleep(DAY / 2)
    threading.Thread(target=run, daemon=True).start()


# ---- what a person may do ----
def _note(v, need=False):
    s = re.sub(r"[ \t]+", " ", re.sub(r"[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]", "", str(v or ""))).strip()
    if need and len(s) < 5:
        raise Refused("כתבו בכמה מילים מה לא נכון.")
    if len(s) > NOTE_MAX:
        raise Refused(f"הטקסט ארוך מדי (עד {NOTE_MAX:,} תווים).")
    if re.search(r"\S@\S", s) or re.search(r"(?<!\d)(?:\+972[- ]?|0)\d{1,2}[- ]?\d{3}[- ]?\d{4}(?!\d)|(?<![\d.])\d{9}(?!\d)", s):
        raise Refused("אל תכתבו דוא\"ל, טלפון או מספר זהות.")
    return s


def _at(v):
    try:
        lng, lat = (round(float(x), 6) for x in v)
    except (TypeError, ValueError):
        raise Refused("חסר מיקום.")
    if not (BOX[0] <= lng <= BOX[2] and BOX[1] <= lat <= BOX[3]):       # nan is not in it either
        raise Refused("המקום הזה מחוץ לשטח של המפה.")
    return [lng, lat]


def _view(v):
    v = str(v or "")
    return v if len(v) <= VIEW_MAX and re.fullmatch(r"/[?#][^\s<>\"'\\]*", v) else ""


def _bridge(way):
    """{way, name, ref, at} of a bridge the map draws, by its number in OSM."""
    raw = bridges.body()
    if not raw:
        raise Refused("הנתונים על הגשרים עוד נטענים. נסו שוב בעוד כמה דקות.", 503)
    b = next((b for b in json.loads(gzip.decompress(raw))["t"] if b["id"] == way), None) if isinstance(way, int) else None
    if not b:
        raise Refused("הגשר לא נמצא במפה.", 404)
    if bridgefull.has(way):
        raise Refused("הגשר הזה כבר ממודל במלואו לפי תוכנית.", 409)
    p = b["p"][len(b["p"]) // 2]
    return {"way": way, "name": str(b.get("n") or ""), "ref": str(b.get("r") or ""), "at": [round(p[0], 6), round(p[1], 6)]}


def _mine(r, who):
    return r["email"] == who or any(a["email"] == who for a in r["also"])


def public(r, who):
    """What the sender sees: never anyone else's text."""
    own = r if r["email"] == who else next((a for a in r["also"] if a["email"] == who), {})
    return {"id": r["id"], "k": r["k"], "t": r["t"], "at": r["at"], "place": r["town"] or r["auth"], "st": r["st"], "status": STATUS[r["k"]][r["st"]], "msg": r.get("msg", ""),
            "n": 1 + len(r["also"]), "note": own.get("note", ""), "title": WHAT[r["what"]] if r["k"] == "report" else r["name"] or "גשר" + (f" ({r['ref']})" if r["ref"] else "")}


def mine(who):
    sync(20)
    with _lock:
        return [public(r, who) for r in sorted(_items.values(), key=lambda r: -r["t"]) if _mine(r, who)]


def create(who, ip, d, free=False):
    """A new report or order, or joining the open order of the same bridge. (public form, joined?) `free`: a signed-in admin, no quotas."""
    if not isinstance(d, dict) or d.get("k") not in STATUS:
        raise Refused("בקשה לא תקינה.")
    if not free:
        _rate("rp-ip:" + ip)
        _rate("rp-em:" + who)
    k = d["k"]
    note = _note(d.get("note"), need=k == "report")
    if k == "report":
        if d.get("what") not in WHAT:
            raise Refused("בחרו במה הטעות.")
        r = {"at": _at(d.get("at")), "what": d["what"], "view": _view(d.get("view"))}
    else:
        plan = str(d.get("plan") or "").strip()
        if d.get("scope") not in SCOPE:
            raise Refused("בחרו מה למדל.")
        if len(plan) > 40 or not re.fullmatch(r"[\w\s\"'/.\-]*", plan):
            raise Refused("במספר תוכנית כותבים רק אותיות, ספרות, קו נטוי ומקף, עד 40 תווים. אם אתם לא בטוחים, השאירו ריק.")
        r = {**_bridge(d.get("way")), "scope": d["scope"], "plan": plan}
    sync()
    with _lock:
        now = time.time()
        if k == "bridge":
            for o in _items.values():
                if o["k"] == k and o["way"] == r["way"] and o["st"] in ("new", "approved"):
                    if _mine(o, who):
                        raise Refused("כבר הזמנתם מידול לגשר הזה.", 409, id=o["id"])
                    if len(o["also"]) < ALSO_MAX:
                        o = dict(o, also=o["also"] + [{"email": who, "t": int(now), "scope": r["scope"], "plan": r["plan"], "note": note}])
                        _put(o)
                    return public(o, who), True
        elif any(o["k"] == k and o["email"] == who and o["st"] == "new" and o["note"] == note and dist(o["at"], r["at"]) < 30 for o in _items.values()):
            raise Refused("הדיווח הזה כבר נשלח.", 409)
        if not free:
            if sum(_mine(o, who) and now - o["t"] < DAY for o in _items.values()) >= PER_DAY:
                raise Refused(f"אפשר לשלוח עד {PER_DAY} דיווחים ובקשות ביממה.", 429)
            if sum(o["st"] == "new" for o in _items.values()) >= MAX_OPEN:
                raise Refused("יש כרגע יותר מדי דיווחים שממתינים. נסו שוב בעוד כמה ימים.", 429)
            _rate("rp-new:" + ip, IP_DAY, DAY)          # a cookie is easy to drop, so they are counted by address too
        w = country.at(r["at"]) or {"auth": "", "town": ""}
        r = {"id": secrets.token_hex(8), "k": k, "t": int(now), "email": who, **r, "auth": w["auth"], "town": w["town"], "note": note, "st": "new", "also": []}
        _put(r)
        return public(r, who), False


def cancel(who, i):
    """Takes this person out with what they wrote. An order that others joined stays theirs."""
    sync()
    with _lock:
        r = _items.get(i)
        if not r or not _mine(r, who):
            raise Refused("לא נמצא. ייתכן שכבר נמחק.", 404)
        if r["email"] != who:
            _put(dict(r, also=[a for a in r["also"] if a["email"] != who]))
        elif r["also"]:
            _put({**r, **r["also"][0], "also": r["also"][1:]})
        else:
            _del(i)


# ---- admin ----
def everything():
    sync()
    with _lock:
        return {"items": sorted(_items.values(), key=lambda r: -r["t"]), "what": WHAT, "scope": SCOPE, "status": STATUS}


def decide(i, d):
    st, msg = (d.get("st"), str(d.get("msg") or "").strip()) if isinstance(d, dict) else (None, "")
    if st not in STATUS["report"]:
        raise Refused("מצב לא מוכר.")
    if len(msg) > 300:
        raise Refused("ההודעה ארוכה מדי (עד 300 תווים).")
    sync()
    with _lock:
        r = _items.get(i)
        if not r:
            raise Refused("הפריט כבר לא קיים. ייתכן שהשולח ביטל.", 404)
        r = dict(r, st=st, msg=msg, t1=int(time.time()))
        _put(r)
        return r


def remove(i):
    sync()
    with _lock:
        if i not in _items:
            raise Refused("הפריט כבר לא קיים.", 404)
        _del(i)
