"""Small JSON state kept in object storage across restarts (state/<name>.json).

Each deploy starts a new process. Without this, the aircraft token bucket started full and
Netatmo ran a full pass at once on every start, so a day with many deploys went past
adsb.lol's daily and Netatmo's hourly quotas (docs/health-audit-2026-12-12.md). Best
effort: any storage error reads as "nothing kept" and a failed write is only logged.
"""
import json, os

from server.tiles import s3, bucket

PREFIX = "state/"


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
