"""Who may see a closed tool, by the Google address they sign in with; Guy edits the lists at /admin (his request, 2026-12-27).

One JSON object in storage, access/<list>.json (locally a folder, ACCESS_DIR): {"m": {address: {"t": when added}}}.
Until it is first written the list is the one in the old variable (P53_EMAILS); from then on the variable is not read,
so an address removed here stays out. The site's admins (ASK_ADMINS) are always in and are not kept here.

Closed on doubt: when storage cannot be read and nothing was read before, only the admins are in. A change that was
not saved is an error to Guy, never "saved". Personal data: the addresses; they are never logged.
"""
import json, os, re, tempfile, threading, time

from server import ask
from server.modelreq import Refused, Unavailable

LISTS = {"p53": {"name": "קרבות בלימה, פלוגה א'", "env": "P53_EMAILS", "path": "/p53"}}
MOST, FRESH = 500, 30          # addresses in a list; seconds a read is good for (a deploy runs two servers for a while)
EMAIL = re.compile(r"[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}")
_lock = threading.RLock()
_seen = {}                     # list -> (read at, {address: {...}})


def key(email):
    """The same mailbox, however it is written: Gmail ignores dots and what follows a plus."""
    name, _, host = (email or "").strip().lower().partition("@")
    if host in ("gmail.com", "googlemail.com"):
        return name.partition("+")[0].replace(".", "") + "@gmail.com"
    return f"{name}@{host}"


def _path(name):
    d = os.environ.get("ACCESS_DIR") or os.path.join(tempfile.gettempdir(), "topo-access")
    os.makedirs(d, exist_ok=True)
    return os.path.join(d, name + ".json")


def _load(name):
    """What is stored, or None when nothing was ever stored. Any other trouble raises."""
    if not os.environ.get("S3_BUCKET"):
        try:
            with open(_path(name), encoding="utf-8") as f:
                return json.load(f)["m"]
        except FileNotFoundError:
            return None
    from server.tiles import s3, bucket
    k = f"access/{name}.json"       # asked for in a listing first: how this storage answers for an object that is not there is not to be relied on
    if not any(o["Key"] == k for o in s3().list_objects_v2(Bucket=bucket(), Prefix=k).get("Contents", [])):
        return None
    return json.loads(s3().get_object(Bucket=bucket(), Key=k)["Body"].read())["m"]


def _save(name, m):
    body = json.dumps({"m": m}, ensure_ascii=False).encode()
    try:
        if os.environ.get("S3_BUCKET"):
            from server.tiles import s3, bucket
            s3().put_object(Bucket=bucket(), Key=f"access/{name}.json", Body=body, ContentType="application/json")
        else:
            with open(_path(name) + ".new", "wb") as f:
                f.write(body)
            os.replace(_path(name) + ".new", _path(name))
    except Exception as e:
        print("access: save failed", type(e).__name__, flush=True)
        raise Unavailable()
    _seen[name] = (time.time(), m)


def _read(name, fresh=False):
    with _lock:
        at, m = _seen.get(name, (0, None))
        if m is not None and not fresh and time.time() - at < FRESH:
            return m
        try:
            m = _load(name)
        except Exception as e:
            print("access: read failed", type(e).__name__, getattr(e, "response", {}).get("Error", {}).get("Code", ""), flush=True)
            raise Unavailable()
        if m is None:
            raw = os.environ.get(LISTS[name]["env"], "").lower().replace(",", " ").split()
            m = {x: {"t": None} for x in raw if EMAIL.fullmatch(x)}
        _seen[name] = (time.time(), m)
        return m


def allowed(name, email):
    if not email:
        return False
    if ask.is_admin(email):
        return True
    try:
        m = _read(name)
    except Unavailable:
        m = _seen.get(name, (0, {}))[1]          # the last list that was read, else nobody
    return key(email) in {key(x) for x in m}


def view(name):
    if name not in LISTS:
        raise Refused("אין רשימה כזאת.", 404)
    m = _read(name, fresh=True)
    return {"name": LISTS[name]["name"], "path": LISTS[name]["path"], "admins": sorted(ask.admins()),
            "items": [{"email": e, "t": v.get("t")} for e, v in sorted(m.items(), key=lambda x: (-(x[1].get("t") or 0), x[0]))]}


def change(name, body):
    """{"add": "one or more addresses"} or {"remove": address}. All of them are good, or nothing changes."""
    if name not in LISTS:
        raise Refused("אין רשימה כזאת.", 404)
    add, out = (body.get("add"), body.get("remove")) if isinstance(body, dict) else (None, None)
    if not isinstance(add or out, str) or (add and out):
        raise Refused("חסרה כתובת מייל.")
    with _lock:
        m = dict(_read(name, fresh=True))
        have = {key(x): x for x in m}
        if out:
            if key(out) in have:
                del m[have[key(out)]]
                _save(name, m)
            return {**view(name), "added": 0}
        xs = [x for x in re.split(r"[\s,;<>\"]+", re.sub(r"[\u200e\u200f\u202a-\u202e\u2066-\u2069]", " ", add).lower()) if x]
        good, bad = [x for x in xs if EMAIL.fullmatch(x)], [x for x in xs if "@" in x and not EMAIL.fullmatch(x)]
        if bad or not good:
            raise Refused("הכתובת לא תקינה: " + bad[0][:80] if bad else "לא נמצאה כתובת מייל.")
        n = 0
        for x in good:
            if key(x) not in have and not ask.is_admin(x):
                m[x] = {"t": int(time.time())}
                have[key(x)] = x
                n += 1
        if len(m) > MOST:
            raise Refused(f"אפשר עד {MOST} כתובות ברשימה.")
        if n:
            _save(name, m)
        return {**view(name), "added": n}
