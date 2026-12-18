"""Upload a data file to topo-il in 32 MB chunks, stdlib only.

The server accepts a name only when UPLOAD_ALLOW lists it with its SHA-256
("name:sha256,..."), and checks the hash after the last chunk. .pmtiles files
land in tiles/, .npz files in routing/, .tif in downloads/,
.sqlite (the place search index) in places/.

Usage:
    python upload_tiles.py <file> [name_on_server]
    python upload_tiles.py israel-dem.pmtiles.part0 israel-dem.pmtiles.part1 --name israel-dem.pmtiles
"""
import hashlib, json, os, sys, urllib.parse, urllib.request

BASE = os.environ.get("TOPO_BASE", "https://topo-il-zomerg.xhostd.app")
CHUNK = 32 * 1024 * 1024


def call(method, url, data=None, ctype="application/json"):
    h = {"Content-Type": ctype}
    if os.environ.get("OPS_TOKEN"):      # the server asks for it once its OPS_TOKEN secret is set
        h["X-Ops-Token"] = os.environ["OPS_TOKEN"]
    req = urllib.request.Request(url, data=data, method=method, headers=h)
    with urllib.request.urlopen(req, timeout=600) as r:
        return json.loads(r.read())


def stream(paths):
    buf = b""
    for p in paths:
        with open(p, "rb") as f:
            while True:
                b = f.read(CHUNK)
                if not b:
                    break
                buf += b
                while len(buf) >= CHUNK:
                    yield buf[:CHUNK]
                    buf = buf[CHUNK:]
    if buf:
        yield buf


def main(argv):
    if "--name" in argv:
        i = argv.index("--name")
        name, paths = argv[i + 1], argv[:i] + argv[i + 2:]
    elif len(argv) == 2:
        paths, name = [argv[0]], argv[1]
    else:
        paths, name = argv[:1], os.path.basename(argv[0])
    if not paths:
        sys.exit(__doc__)
    h = hashlib.sha256()
    for chunk in stream(paths):
        h.update(chunk)
    print(f"{name}: sha256 {h.hexdigest()} (must be in UPLOAD_ALLOW)")
    s = call("POST", f"{BASE}/upload/{name}/start")
    q = urllib.parse.urlencode({"upload_id": s["upload_id"], "key": s["key"]})
    done = []
    for n, chunk in enumerate(stream(paths), 1):
        for attempt in range(4):
            try:
                r = call("PUT", f"{BASE}/upload/{name}/part?{q}&n={n}", chunk, "application/octet-stream")
                break
            except Exception as e:
                print(f"  chunk {n} failed ({e}), retrying...")
        else:
            sys.exit("upload failed")
        done.append({"n": n, "etag": r["etag"]})
        print(f"chunk {n} uploaded ({len(chunk) // 1048576} MB)")
    print("finishing and verifying the checksum on the server...")
    print(call("POST", f"{BASE}/upload/{name}/finish?{q}", json.dumps({"parts": done}).encode()))


if __name__ == "__main__":
    main(sys.argv[1:])
