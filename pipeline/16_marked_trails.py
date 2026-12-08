"""Marked trails (hiking and bike routes) from OpenStreetMap as a vector PMTiles archive.

In Israel the marked trails are OSM route relations (type=route, route=hiking|foot|bicycle|mtb):
about 2,200 of them over 20,000 ways and 12,700 km (docs/osm-marked-trails.md). The trail
committee's marks (white-colour-white) are in osmc:symbol, "<colour>:white:<colour>_stripe";
bike singletracks carry colour on the relation; ways often repeat it as colour.

One Overpass export (falls back to mirrors on 502/504/timeouts) gives the relations with their
members and the member ways with geometry. Each way gets the list of its routes, grouped into
"slots" by (walk or bike, colour), so two marks on one path are drawn side by side.

Layer "trails", one LineString feature per (way, slot), properties:
  c   colour of the mark, #rrggbb ("" when the route has none)
  k   0 walk (hiking, foot), 1 bike (bicycle, mtb)
  o   offset of this slot, in slot widths from the way's centre (-0.5, 0.5, ...)
  n   number of slots on the way
  g   1 for national and regional routes (nwn, rwn, ncn, rcn, iwn, icn)
  r   JSON list of the slot's routes: [relation id, route, network, name, ref, operator]
  hw  highway; ms mtb:scale; ss sac_scale; tv trail_visibility; wn the way's name (when set)
Zoom 8-9 hold only national and regional routes; 10-14 everything. Tiles are gzip MVT.

Usage: python pipeline/16_marked_trails.py [--raw <overpass.json>] [--out <file.pmtiles>]
  --raw   reuse an earlier export instead of asking Overpass (default: a new export,
          saved under C:/Users/zomer/Downloads/marked-trails/)
  --out   default C:/Users/zomer/Downloads/israel-marked-trails.pmtiles
Data © OpenStreetMap contributors, ODbL.
"""
import argparse, datetime, gzip, json, math, os, re, sys, time, urllib.parse, urllib.request
from pmtiles.writer import Writer
from pmtiles.tile import zxy_to_tileid, TileType, Compression

BBOX = (29.45, 34.2, 33.35, 35.95)   # south, west, north, east: Israel, Judea and Samaria, the Golan
QUERY = f"""[out:json][timeout:900];
rel({BBOX[0]},{BBOX[1]},{BBOX[2]},{BBOX[3]})[type=route][route~"^(hiking|foot|bicycle|mtb)$"]->.r;
.r out body;
way(r.r);
out tags geom qt;"""
SERVERS = ["https://overpass-api.de/api/interpreter",
           "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
           "https://overpass.private.coffee/api/interpreter"]
DOWNLOADS = "C:/Users/zomer/Downloads"
MINZ, MAXZ, MAJOR_UNTIL = 8, 14, 9   # z8-9: national and regional routes only
EXTENT, BUFFER = 4096, 160

COLOURS = {
    "red": "#d7262b", "blue": "#1f63c6", "green": "#1e9a3d", "black": "#222222", "orange": "#f08a00",
    "purple": "#8e3bb8", "yellow": "#f2c200", "maroon": "#8b3a1f", "brown": "#8b5a2b", "aqua": "#1cb3c8",
    "cyan": "#1cb3c8", "lightblue": "#5aa9e6", "light_blue": "#5aa9e6", "pink": "#e75ca8", "grey": "#808080",
    "gray": "#808080", "white": "#ffffff", "darkgreen": "#13662a", "navy": "#1d2f6f",
}
MAJOR = {"nwn", "rwn", "ncn", "rcn", "iwn", "icn"}
NET_RANK = {"iwn": 0, "icn": 0, "nwn": 0, "ncn": 0, "rwn": 1, "rcn": 1, "lwn": 2, "lcn": 2}


def fetch():
    body = urllib.parse.urlencode({"data": QUERY}).encode()
    for attempt in range(2):
        for url in SERVERS:
            try:
                print("overpass:", url, flush=True)
                req = urllib.request.Request(url, data=body, headers={"User-Agent": "topo-il marked trails export (omap.org.il)"})
                raw = urllib.request.urlopen(req, timeout=1000).read()
                j = json.loads(raw)
                if "remark" in j and not j.get("elements"):
                    raise RuntimeError(j["remark"])
                return raw
            except Exception as e:
                print("  failed:", repr(e)[:200], flush=True)
        time.sleep(30)
    sys.exit("every Overpass server failed")


def colour(v):
    """A mark colour as #rrggbb, or "" for none or unknown."""
    if not v:
        return ""
    v = v.strip().lower().split(";")[0]
    if re.fullmatch(r"#[0-9a-f]{6}", v):
        return v
    if re.fullmatch(r"#[0-9a-f]{3}", v):
        return "#" + "".join(ch * 2 for ch in v[1:])
    return COLOURS.get(v, "")


def route_colour(tags):
    # osmc:symbol "<waycolour>:<background>[:<foreground>]...": the first part is the mark's colour
    osmc = tags.get("osmc:symbol", "")
    return colour(osmc.split(":")[0]) or colour(tags.get("colour"))


# ---------- geometry ----------
def project(lon, lat, z):
    s = EXTENT * 2 ** z
    x = (lon + 180) / 360 * s
    r = math.radians(lat)
    y = (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * s
    return x, y


def simplify(pts, tol):
    """Douglas-Peucker, iterative."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    t2 = tol * tol
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a]
        bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        L = dx * dx + dy * dy
        best, bi = -1.0, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            if L == 0:
                d = (px - ax) ** 2 + (py - ay) ** 2
            else:
                t = ((px - ax) * dx + (py - ay) * dy) / L
                t = 0 if t < 0 else 1 if t > 1 else t
                d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2
            if d > best:
                best, bi = d, i
        if best > t2:
            keep[bi] = True
            stack += [(a, bi), (bi, b)]
    return [p for p, k in zip(pts, keep) if k]


def clip(pts, x0, y0, x1, y1):
    """Clip a polyline to a rectangle (Liang-Barsky per segment); returns the parts inside."""
    parts, cur = [], []
    for (ax, ay), (bx, by) in zip(pts, pts[1:]):
        dx, dy = bx - ax, by - ay
        t0, t1, ok = 0.0, 1.0, True
        for p, q in ((-dx, ax - x0), (dx, x1 - ax), (-dy, ay - y0), (dy, y1 - ay)):
            if p == 0:
                if q < 0:
                    ok = False
                    break
            else:
                r = q / p
                if p < 0:
                    if r > t1:
                        ok = False
                        break
                    t0 = max(t0, r)
                else:
                    if r < t0:
                        ok = False
                        break
                    t1 = min(t1, r)
        if not ok:
            if len(cur) > 1:
                parts.append(cur)
            cur = []
            continue
        s = (ax + t0 * dx, ay + t0 * dy)
        e = (ax + t1 * dx, ay + t1 * dy)
        if not cur:
            cur = [s]
        elif cur[-1] != s:          # entered again after leaving
            if len(cur) > 1:
                parts.append(cur)
            cur = [s]
        cur.append(e)
        if t1 < 1:                  # left the rectangle
            if len(cur) > 1:
                parts.append(cur)
            cur = []
    if len(cur) > 1:
        parts.append(cur)
    return parts


# ---------- MVT encoding (protobuf by hand: only what a line layer needs) ----------
def varint(n):
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def field(num, wt, payload):
    if wt == 0:
        return varint(num << 3) + varint(payload)
    return varint(num << 3 | 2) + varint(len(payload)) + payload


def zz(n):
    return (n << 1) ^ (n >> 31)


def packed(nums):
    return b"".join(varint(n) for n in nums)


def geometry(parts):
    cmds, cx, cy = [], 0, 0
    for part in parts:
        x, y = part[0]
        cmds += [1 | 1 << 3, zz(x - cx), zz(y - cy)]
        cx, cy = x, y
        cmds.append(2 | (len(part) - 1) << 3)
        for x, y in part[1:]:
            cmds += [zz(x - cx), zz(y - cy)]
            cx, cy = x, y
    return cmds


def encode_value(v):
    if isinstance(v, str):
        return field(1, 2, v.encode())
    if isinstance(v, float):
        import struct
        return varint(3 << 3 | 1) + struct.pack("<d", v)
    if v >= 0:
        return field(5, 0, v)
    return field(6, 0, zz(v))


def encode_layer(name, feats):
    keys, kidx, vals, vidx = [], {}, [], {}
    fbytes = []
    for fid, props, parts in feats:
        tags = []
        for k, v in props.items():
            if v is None or v == "":
                continue
            if k not in kidx:
                kidx[k] = len(keys)
                keys.append(k)
            vk = (type(v).__name__, v)
            if vk not in vidx:
                vidx[vk] = len(vals)
                vals.append(v)
            tags += [kidx[k], vidx[vk]]
        f = field(1, 0, fid) + field(2, 2, packed(tags)) + field(3, 0, 2) + field(4, 2, packed(geometry(parts)))
        fbytes.append(field(2, 2, f))
    body = field(15, 0, 2) + field(1, 2, name.encode()) + b"".join(fbytes)
    body += b"".join(field(3, 2, k.encode()) for k in keys)
    body += b"".join(field(4, 2, encode_value(v)) for v in vals)
    body += field(5, 0, EXTENT)
    return field(3, 2, body)


# ---------- routes per way ----------
def build(data):
    rels, ways = {}, {}
    for e in data["elements"]:
        if e["type"] == "relation":
            rels[e["id"]] = e
        elif e["type"] == "way" and e.get("geometry"):
            ways[e["id"]] = e
    routes = {}
    of_way = {}
    for rid, r in rels.items():
        t = r.get("tags", {})
        kind = 1 if t.get("route") in ("bicycle", "mtb") else 0
        name = t.get("name:he") or t.get("name") or ""
        routes[rid] = {"id": rid, "kind": kind, "route": t.get("route", ""), "net": t.get("network", ""),
                       "name": name, "ref": t.get("ref", ""), "op": t.get("operator", ""),
                       "c": route_colour(t)}
        for m in r.get("members", []):
            if m["type"] == "way" and m["ref"] in ways:
                of_way.setdefault(m["ref"], []).append(rid)
    out = []
    for wid, rids in of_way.items():
        w = ways[wid]
        wt = w.get("tags", {})
        wc = colour(wt.get("colour"))
        slots = {}
        for rid in dict.fromkeys(rids):
            R = routes[rid]
            c = R["c"] or wc
            slots.setdefault((R["kind"], c), []).append(R)
        order = sorted(slots, key=lambda k: (min(NET_RANK.get(R["net"], 3) for R in slots[k]), k[0], k[1]))
        n = len(order)
        geom = [(p["lon"], p["lat"]) for p in w["geometry"]]
        for i, key in enumerate(order):
            rs = slots[key]
            major = any(R["net"] in MAJOR for R in rs)
            props = {
                "c": key[1], "k": key[0], "o": float(i - (n - 1) / 2), "n": n, "g": 1 if major else 0,
                "r": json.dumps([[R["id"], R["route"], R["net"], R["name"], R["ref"], R["op"]] for R in rs],
                                ensure_ascii=False, separators=(",", ":")),
                "hw": wt.get("highway", ""), "ms": wt.get("mtb:scale", ""), "ss": wt.get("sac_scale", ""),
                "tv": wt.get("trail_visibility", ""), "wn": wt.get("name:he") or wt.get("name") or "",
            }
            out.append((wid, props, geom, major))
    return out, routes, len(of_way)


def tiles(feats):
    """{(z, x, y): [(id, props, parts)]}"""
    acc = {}
    for z in range(MINZ, MAXZ + 1):
        tol = 1.0 if z == MAXZ else 1.5
        done = {}
        for wid, props, geom, major in feats:
            if z <= MAJOR_UNTIL and not major:
                continue
            key = (wid, z)
            if key not in done:   # the way's geometry is the same for all its slots
                pts = simplify([project(lon, lat, z) for lon, lat in geom], tol)
                done[key] = pts
            pts = done[key]
            xs = [p[0] for p in pts]
            ys = [p[1] for p in pts]
            tx0, tx1 = int((min(xs) - BUFFER) // EXTENT), int((max(xs) + BUFFER) // EXTENT)
            ty0, ty1 = int((min(ys) - BUFFER) // EXTENT), int((max(ys) + BUFFER) // EXTENT)
            for tx in range(tx0, tx1 + 1):
                for ty in range(ty0, ty1 + 1):
                    ox, oy = tx * EXTENT, ty * EXTENT
                    parts = []
                    for part in clip(pts, ox - BUFFER, oy - BUFFER, ox + EXTENT + BUFFER, oy + EXTENT + BUFFER):
                        q = []
                        for x, y in part:
                            p = (round(x - ox), round(y - oy))
                            if not q or q[-1] != p:
                                q.append(p)
                        if len(q) > 1:
                            parts.append(q)
                    if parts:
                        acc.setdefault((z, tx, ty), []).append((wid, props, parts))
        print(f"  z{z}: {sum(1 for k in acc if k[0] == z)} tiles", flush=True)
    return acc


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw")
    ap.add_argument("--out", default=os.path.join(DOWNLOADS, "israel-marked-trails.pmtiles"))
    a = ap.parse_args()
    if a.raw:
        raw = open(a.raw, "rb").read()
    else:
        os.makedirs(os.path.join(DOWNLOADS, "marked-trails"), exist_ok=True)
        raw = fetch()
        path = os.path.join(DOWNLOADS, "marked-trails", f"overpass-{datetime.date.today():%Y%m%d}.json")
        open(path, "wb").write(raw)
        print("export saved:", path, f"{len(raw) / 1e6:.1f} MB")
    data = json.loads(raw)
    stamp = data.get("osm3s", {}).get("timestamp_osm_base", "")
    feats, routes, nways = build(data)
    print(f"{len(routes)} routes, {nways} ways, {len(feats)} way slots, OSM as of {stamp}")
    acc = tiles(feats)
    lon0, lat0, lon1, lat1 = BBOX[1], BBOX[0], BBOX[3], BBOX[2]
    total = 0
    with open(a.out, "wb") as f:
        wr = Writer(f)
        for (z, x, y) in sorted(acc, key=lambda k: zxy_to_tileid(*k)):
            # props by way id then slot order, so a tile is the same from run to run
            data = gzip.compress(encode_layer("trails", sorted(acc[(z, x, y)], key=lambda t: (t[0], t[1]["o"]))), mtime=0)
            total += len(data)
            wr.write_tile(zxy_to_tileid(z, x, y), data)
        wr.finalize({"tile_type": TileType.MVT, "tile_compression": Compression.GZIP,
                     "min_lon_e7": int(lon0 * 1e7), "min_lat_e7": int(lat0 * 1e7),
                     "max_lon_e7": int(lon1 * 1e7), "max_lat_e7": int(lat1 * 1e7),
                     "center_zoom": 11, "center_lon_e7": int((lon0 + lon1) / 2 * 1e7),
                     "center_lat_e7": int((lat0 + lat1) / 2 * 1e7)},
                    {"name": "israel-marked-trails", "attribution": "© OpenStreetMap contributors",
                     "osm_timestamp": stamp,
                     "vector_layers": [{"id": "trails", "minzoom": MINZ, "maxzoom": MAXZ,
                                        "fields": {"c": "String", "k": "Number", "o": "Number", "n": "Number", "g": "Number",
                                                   "r": "String", "hw": "String", "ms": "String", "ss": "String",
                                                   "tv": "String", "wn": "String"}}]})
    print(f"{a.out}: {os.path.getsize(a.out) / 1e6:.1f} MB, {len(acc)} tiles, tile data {total / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
