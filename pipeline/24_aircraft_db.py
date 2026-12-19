"""Aircraft registry for the aircraft card: Mictronics aircraft database -> a small SQLite file.

    python -I pipeline/24_aircraft_db.py <out.sqlite> [--zip indexedDB_old.zip]

Source: https://github.com/Mictronics/aircraft-database (indexedDB_old.zip, updated weekly),
Open Data Commons Attribution License 1.0 (ODC-By): credit only, no share-alike.
Credit: "Mictronics aircraft database (ODC-By)". Findings in docs/aircraft-registry.md.

Tables (all WITHOUT ROWID, so a lookup is one B-tree descent and the server keeps no rows
in Python memory):
  a(h integer hex, r registration, t ICAO type code, f flags (bit 1 military, 2 interesting), d type name id)
  d(i, v)  type names, each once
  o(c ICAO airline code, n name, k country, s radio callsign)
  meta(k, v)  source, licence, built (UTC), counts

Upload: put "aircraft-db.sqlite:<sha256>" in UPLOAD_ALLOW, redeploy, then
python pipeline/upload_tiles.py <out.sqlite> (lands in storage aircraft/). Rerun monthly.
"""
import argparse, datetime, hashlib, io, json, os, sqlite3, urllib.request, zipfile

URL = "https://github.com/Mictronics/aircraft-database/raw/refs/heads/main/indexedDB_old.zip"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--zip", help="a downloaded indexedDB_old.zip (else it is fetched)")
    a = ap.parse_args()
    if a.zip:
        raw = open(a.zip, "rb").read()
    else:
        req = urllib.request.Request(URL, headers={"User-Agent": "omap-aircraft-db (+https://omap.org.il/about)"})
        raw = urllib.request.urlopen(req, timeout=120).read()
    z = zipfile.ZipFile(io.BytesIO(raw))
    names = {n.rsplit("/", 1)[-1]: n for n in z.namelist()}
    ac = json.loads(z.read(names["aircrafts.json"]))
    ops = json.loads(z.read(names["operators.json"])) if "operators.json" in names else {}

    if os.path.exists(a.out):
        os.remove(a.out)
    db = sqlite3.connect(a.out)
    db.executescript("""
    create table a(h integer primary key, r text, t text, f integer, d integer) without rowid;
    create table d(i integer primary key, v text) without rowid;
    create table o(c text primary key, n text, k text, s text) without rowid;
    create table meta(k text primary key, v text) without rowid;
    """)
    tn, rows = {}, []
    for hx, v in ac.items():
        try:
            h = int(hx, 16)
        except ValueError:
            continue
        if not (0 <= h < 1 << 24) or not isinstance(v, dict):
            continue
        d = (v.get("d") or "").strip()[:80] or None
        if d and d not in tn:
            tn[d] = len(tn) + 1
        f = str(v.get("f") or "")
        fl = (1 if f[:1] == "1" else 0) | (2 if f[1:2] == "1" else 0)
        r = (v.get("r") or "").strip()[:12] or None
        t = (v.get("t") or "").strip()[:6] or None
        if r or t or d:
            rows.append((h, r, t, fl, tn.get(d)))
    db.executemany("insert or replace into a values(?,?,?,?,?)", rows)
    db.executemany("insert into d values(?,?)", [(i, s) for s, i in tn.items()])
    orow = []
    for c, x in ops.items():
        if isinstance(x, dict) and len(c) == 3 and c.isalpha():
            orow.append((c.upper(), (x.get("n") or "")[:80] or None, (x.get("c") or "")[:40] or None, (x.get("r") or "")[:40] or None))
    db.executemany("insert or replace into o values(?,?,?,?)", orow)
    meta = {"source": URL, "licence": "ODC-By 1.0", "credit": "Mictronics aircraft database (ODC-By)",
            "built": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d"),
            "aircraft": str(len(rows)), "operators": str(len(orow)), "types": str(len(tn))}
    db.executemany("insert into meta values(?,?)", meta.items())
    db.commit()
    db.execute("vacuum")
    db.close()
    sha = hashlib.sha256(open(a.out, "rb").read()).hexdigest()
    print(f"{a.out}: {len(rows)} aircraft, {len(tn)} type names, {len(orow)} operators, "
          f"{os.path.getsize(a.out) / 1e6:.1f} MB")
    print(f"UPLOAD_ALLOW entry: {os.path.basename(a.out)}:{sha}")


if __name__ == "__main__":
    main()
