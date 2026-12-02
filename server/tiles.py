"""PMTiles reading for the DEM, from a local file or from object storage.

The browser asks for plain /dem/{ver}/{z}/{x}/{y}.webp URLs. Those are cached
by the browser for a year (the version in the path changes when the file
does), unlike the 206 Range responses PMTiles clients make, which browsers
mostly do not cache. The PMTiles directories are read once and kept in
memory, and recently served tiles sit in an in-memory LRU, so a tile costs
one storage read at most.
"""
import os, threading, hashlib
from collections import OrderedDict
from pmtiles.tile import deserialize_header, deserialize_directory, find_tile, zxy_to_tileid

_s3 = None
_s3_lock = threading.Lock()

def s3():
    """One boto3 client for the process (clients are thread safe; creating one costs ~0.3 s)."""
    global _s3
    with _s3_lock:
        if _s3 is None:
            import boto3
            from botocore.config import Config
            _s3 = boto3.client(
                "s3",
                endpoint_url=os.environ["S3_ENDPOINT"],
                region_name=os.environ.get("S3_REGION", "auto"),
                aws_access_key_id=os.environ["S3_ACCESS_KEY_ID"],
                aws_secret_access_key=os.environ["S3_SECRET_ACCESS_KEY"],
                config=Config(signature_version="s3v4", s3={"addressing_style": "path"},
                              max_pool_connections=64, retries={"max_attempts": 3}),
            )
        return _s3

def bucket():
    return os.environ["S3_BUCKET"]


class LRU:
    def __init__(self, max_bytes):
        self.max = max_bytes
        self.size = 0
        self.d = OrderedDict()
        self.lock = threading.Lock()

    def get(self, k):
        with self.lock:
            v = self.d.get(k)
            if v is not None:
                self.d.move_to_end(k)
            return v

    def put(self, k, v):
        n = len(v) if v else 1
        with self.lock:
            if k in self.d:
                return
            self.d[k] = v
            self.size += n
            while self.size > self.max and self.d:
                _, old = self.d.popitem(last=False)
                self.size -= len(old) if old else 1


class PMTilesSource:
    """Random access to one PMTiles archive with directory caching."""

    def __init__(self, name):
        self.name = name
        local_dir = os.environ.get("TILES_DIR")
        self.local = os.path.join(local_dir, name) if local_dir else None
        self.key = f"tiles/{name}"
        self._dirs = {}
        self._lock = threading.Lock()
        self.tiles = LRU(int(os.environ.get("TILE_CACHE_MB", "256")) << 20)
        self._header = None
        self.version = None
        self.size = None

    def read(self, offset, length):
        if self.local:
            with open(self.local, "rb") as f:
                f.seek(offset)
                return f.read(length)
        r = s3().get_object(Bucket=bucket(), Key=self.key, Range=f"bytes={offset}-{offset + length - 1}")
        return r["Body"].read()

    def header(self):
        if self._header is None:
            with self._lock:
                if self._header is None:
                    raw = self.read(0, 16384)
                    h = deserialize_header(raw[:127])
                    # the root directory sits right after the header; keep it from the same read
                    if h["root_offset"] + h["root_length"] <= len(raw):
                        self._dirs[(h["root_offset"], h["root_length"])] = self._decode_dir(
                            raw[h["root_offset"]:h["root_offset"] + h["root_length"]], h)
                    self.version = hashlib.sha1(raw[:127]).hexdigest()[:10]
                    self._header = h
        return self._header

    def _decode_dir(self, data, h):
        # deserialize_directory gunzips by itself (PMTiles v3 directories are gzip by default)
        return deserialize_directory(data)

    def directory(self, offset, length):
        k = (offset, length)
        d = self._dirs.get(k)
        if d is None:
            d = self._decode_dir(self.read(offset, length), self.header())
            self._dirs[k] = d
        return d

    def get(self, z, x, y):
        k = (z, x, y)
        hit = self.tiles.get(k)
        if hit is not None:
            return hit or None
        h = self.header()
        if z < h["min_zoom"] or z > h["max_zoom"]:
            return None
        tid = zxy_to_tileid(z, x, y)
        off, ln = h["root_offset"], h["root_length"]
        data = b""
        for _ in range(4):
            e = find_tile(self.directory(off, ln), tid)
            if not e:
                break
            if e.run_length == 0:
                off, ln = h["leaf_directory_offset"] + e.offset, e.length
                continue
            data = self.read(h["tile_data_offset"] + e.offset, e.length)
            break
        self.tiles.put(k, data)
        return data or None
