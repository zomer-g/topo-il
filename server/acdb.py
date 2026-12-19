"""Aircraft registry lookups for the aircraft card: registration, type, type name, military
flag, and the airline named by a callsign's first three letters.

Data: the Mictronics aircraft database (https://github.com/Mictronics/aircraft-database),
ODC Attribution License 1.0, built into a small SQLite file by pipeline/24_aircraft_db.py
and kept in object storage at aircraft/<ACDB_NAME> (default aircraft-db.sqlite, about 12 MB).
It is downloaded to /tmp at startup in a background thread and opened read-only with a
small page cache, so it costs almost no memory. Locally ACDB_PATH names the file.

ODC-By 4.2 / 4.3: every answer carries the database's name, its address and the licence's
address, and the card shows the notice ("מכיל מידע מ... ברישיון ODC Attribution License").
Findings and terms: docs/aircraft-registry.md.
"""
import os, re, sqlite3, threading, time

SOURCE = {"name": "Mictronics aircraft database", "url": "https://github.com/Mictronics/aircraft-database",
          "licence": "ODC Attribution License 1.0", "licence_url": "https://opendatacommons.org/licenses/by/1-0/"}
_status = {"state": "idle", "error": None, "built": None, "aircraft": None}
_lock = threading.Lock()
_local = threading.local()
_path = None


def status():
    return dict(_status)


def load_async():
    threading.Thread(target=_load, daemon=True, name="acdb").start()


def _load():
    global _path
    with _lock:
        if _status["state"] in ("loading", "ready"):
            return
        _status["state"] = "loading"
    try:
        t0 = time.time()
        path = os.environ.get("ACDB_PATH")
        if not path:
            if not os.environ.get("S3_BUCKET"):
                _status["state"] = "off"
                return
            from server.tiles import s3, bucket
            name = os.environ.get("ACDB_NAME", "aircraft-db.sqlite")
            path = "/tmp/" + name
            if not os.path.exists(path):
                s3().download_file(bucket(), "aircraft/" + name, path + ".part")
                os.replace(path + ".part", path)
        db = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        meta = dict(db.execute("select k, v from meta").fetchall())
        db.close()
        _path = path
        _status.update(state="ready", built=meta.get("built"), aircraft=meta.get("aircraft"))
        print(f"aircraft db ready in {time.time()-t0:.1f}s: {meta.get('aircraft')} aircraft, built {meta.get('built')}", flush=True)
    except Exception as e:  # the card then shows only what adsb.lol sends
        _status["state"] = "error"
        _status["error"] = repr(e)
        print("aircraft db failed", repr(e), flush=True)
        # not uploaded yet (or storage down): look again in 10 minutes, so an upload needs no restart
        t = threading.Timer(RETRY_S, _load)
        t.daemon = True
        t.start()


RETRY_S = 600


def _db():
    db = getattr(_local, "db", None)
    if db is None:
        db = _local.db = sqlite3.connect(f"file:{_path}?mode=ro", uri=True, check_same_thread=False)
        db.execute("pragma cache_size=-2000")
    return db


def info(hex_, callsign=""):
    """{r, t, d, mil, op, src} for an ICAO hex (and the airline of a callsign), or None before the file is ready."""
    if _status["state"] != "ready":
        return None
    db = _db()
    out = {"src": SOURCE}
    if re.fullmatch(r"[0-9a-fA-F]{6}", hex_ or ""):
        row = db.execute("select a.r, a.t, a.f, d.v from a left join d on d.i = a.d where a.h = ?", (int(hex_, 16),)).fetchone()
        if row:
            out.update(r=row[0], t=row[1], mil=1 if (row[2] or 0) & 1 else 0, d=row[3])
    m = re.match(r"([A-Za-z]{3})\d", callsign or "")
    if m:
        op = db.execute("select n, k, s from o where c = ?", (m.group(1).upper(),)).fetchone()
        if op:
            out["op"] = {"code": m.group(1).upper(), "n": op[0], "k": op[1], "s": op[2]}
    return out


def hex_of_reg(reg):
    """The ICAO address the registry gives a registration (dashes and spaces ignored), or None.
    The table has no index on r, so this scans it (about 50 ms); the search calls it once a query."""
    if _status["state"] != "ready":
        return None
    q = re.sub(r"[^A-Za-z0-9]", "", reg or "").upper()
    if not (4 <= len(q) <= 10 and re.search(r"[A-Z]", q) and re.search(r"\d", q)):
        return None
    row = _db().execute("select h from a where replace(replace(upper(r), '-', ''), ' ', '') = ? limit 1", (q,)).fetchone()
    return f"{row[0]:06x}" if row else None


def reg_of(hex_):
    """The registry's registration and type for an ICAO hex, or None."""
    if _status["state"] != "ready" or not re.fullmatch(r"[0-9a-fA-F]{6}", hex_ or ""):
        return None
    return _db().execute("select r, t from a where h = ?", (int(hex_, 16),)).fetchone()
