"""Small JSON state kept in object storage across restarts (state/<name>.json).

Each deploy starts a new process. Without this, the aircraft token bucket started full and
Netatmo ran a full pass at once on every start, so a day with many deploys went past
adsb.lol's daily and Netatmo's hourly quotas (docs/health-audit-2026-12-12.md). Best
effort: any storage error reads as "nothing kept" and a failed write is only logged.

Books that must not start empty by mistake (spending, connections, approvals) use must():
a storage error there raises Unavailable, so nothing is written over the kept book.
"""
import json, os, threading, time

from server.tiles import s3, bucket

PREFIX = "state/"
DOWN_S = 15              # after a failed read, callers are refused at once for this long
_got, _down = {}, {}     # name -> what warm() read; name -> time of the last failure


class Unavailable(Exception):
    """Storage did not answer, so what is kept is not known."""


def _fetch(name):
    """What is kept, None when nothing is; raises Unavailable on any other failure."""
    if not os.environ.get("S3_BUCKET"):
        return None
    try:
        d = json.loads(s3().get_object(Bucket=bucket(), Key=PREFIX + name + ".json")["Body"].read())
    except Exception as e:
        if (getattr(e, "response", None) or {}).get("Error", {}).get("Code") in ("NoSuchKey", "404"):
            return None
        print("keep: could not read", name, type(e).__name__, flush=True)
        _down[name] = time.time()
        raise Unavailable(name)
    _down.pop(name, None)
    return d


def must(name):
    if name in _got:
        return _got[name]
    if time.time() - _down.get(name, 0) < DOWN_S:
        raise Unavailable(name)
    return _fetch(name)


def warm(names):
    """Reads these in the background and keeps trying, so a request never waits on failing storage."""
    def work():
        left = list(names)
        while left:
            for n in list(left):
                try:
                    _got[n] = _fetch(n)
                    left.remove(n)
                except Unavailable:
                    pass
            if left:
                time.sleep(DOWN_S * 0.6)
    threading.Thread(target=work, daemon=True).start()


def load(name):
    if not os.environ.get("S3_BUCKET"):
        return None
    try:
        body = s3().get_object(Bucket=bucket(), Key=PREFIX + name + ".json")["Body"].read()
        return json.loads(body)
    except Exception:
        return None


def save(name, obj):
    if not os.environ.get("S3_BUCKET"):
        return
    try:
        s3().put_object(Bucket=bucket(), Key=PREFIX + name + ".json",
                        Body=json.dumps(obj, separators=(",", ":")).encode(), ContentType="application/json")
    except Exception as e:
        print("keep: could not save", name, repr(e)[:200], flush=True)
