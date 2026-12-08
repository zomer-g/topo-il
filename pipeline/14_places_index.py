"""The place search index: OSM places, streets, addresses and marked trails in one SQLite file.

Served by server/places.py as /api/places, searched while the viewer types
(docs/place-search-options.md, option 5).

Sources (all OpenStreetMap data, ODbL):
- Photon dumps that GraphHopper publishes daily, one per country:
  https://download1.graphhopper.com/public/asia/isreal/photon-dump-isreal-1.0-latest.jsonl.zst (~35 MB)
  https://download1.graphhopper.com/public/asia/palestine/photon-dump-palestine-1.0-latest.jsonl.zst (~7 MB,
  Judea and Samaria; places of both are kept, as Nominatim's countrycodes=il,ps did)
- the Overpass export of marked trails that pipeline/16_marked_trails.py saves (route relations
  with their member ways' geometry): every named route becomes one "trail" row with its extent
  and a point on the route (Photon dumps hold no route relations)
- pipeline/places-aliases.json: other names people search for (איכילוב, סבידור...)

Rows (table places):
  kind  setl (city, town, village, hamlet), area (suburb, neighbourhood, quarter, locality),
        rail (railway station), trail (a named marked route), nat (peaks, springs, streams,
        water), poi (anything else with a name), street (one row per street name and
        settlement: OSM has many ways per street), addr (house number and street, one row
        per number), stop (bus stops, platforms)
  name  name:he, else name (Arab towns carry Arabic in name and Hebrew in name:he)
  city  settlement, with the neighbourhood for points inside it
  alt   the other names, normalised, two spaces apart: name, name:en, name:ar, alt_name,
        old_name, short_name, official_name (and :he/:en/:ar), our aliases
  w s e n  extent, for kinds that have one (else null)
FTS5 table fts(name, alt, city), rowid = places.id, prefix index; words starting with the
article ה are also indexed without it ("יובל" finds "קריית היובל"). Text is normalised
as norm() in static/js/placenames.js.

Usage:
  python -I 14_places_index.py <out.sqlite> <dump.jsonl.zst> [<dump> ...]
         [--trails <overpass.json>] [--aliases <places-aliases.json>] [--test]
--test runs the 32 test queries of the doc through server/places.py and prints timings.
Needs the zstandard package. Rebuild monthly, then upload (places/ in storage, UPLOAD_ALLOW).
"""
import io, json, os, sys, time, sqlite3

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
from server.places import norm, search_db  # noqa: E402

SETL = {"city", "town", "village", "hamlet", "isolated_dwelling"}
AREA = {"suburb", "neighbourhood", "quarter", "locality", "borough", "city_block", "plot", "square"}
NAT_KEYS = {"natural", "waterway", "water", "mountain_pass"}
STOP = {"bus_stop", "platform", "stop_position", "tram_stop", "station_entrance"}
ALT_KEYS = ("name", "name:he", "name:en", "name:ar", "alt_name", "alt_name:he", "alt_name:en", "alt_name:ar",
            "old_name", "old_name:he", "old_name:en", "short_name", "short_name:he", "short_name:en",
            "official_name", "official_name:he", "official_name:en", "official_name:ar", "loc_name", "int_name")
WITH_EXTENT = ("setl", "area", "nat", "street", "trail", "poi")


def kind_of(p):
    k, v = p.get("osm_key"), p.get("osm_value")
    if k == "place" and v in SETL:
        return "setl"
    if k == "place" and v in AREA:
        return "area"
    if k == "boundary" and v == "administrative":
        return "setl"
    if (k == "railway" and v in ("station", "halt")) or (k == "building" and v == "train_station"):
        return "rail"
    if k in NAT_KEYS or (k == "place" and v in {"island", "islet"}) or (k == "landuse" and v == "forest"):
        return "nat"
    if (k == "highway" and v in STOP) or (k == "public_transport" and v in STOP) or (k == "railway" and v in ("stop", "platform")):
        return "stop"
    if p.get("address_type") == "street" or (k == "highway" and v not in STOP):
        return "street"
    return "poi"


def heb(d, key):
    return d.get(key + ":he") or d.get(key) or ""


def rows(path):
    import zstandard
    with open(path, "rb") as fh:
        for line in io.TextIOWrapper(zstandard.ZstdDecompressor().stream_reader(fh), encoding="utf-8"):
            line = line.strip()
            if not line.startswith('{"type":"Place"'):
                continue
            for p in json.loads(line)["content"]:
                yield p


def read_dumps(dumps):
    """-> list of [kind, name, city, lng, lat, imp, alts(set), bbox or None]"""
    places, streets, addrs = [], {}, {}
    seen = 0
    for dump in dumps:
        for p in rows(dump):
            seen += 1
            names = p.get("name") or {}
            addr = p.get("address") or {}
            city = heb(addr, "city") or heb(addr, "town") or heb(addr, "village") or heb(addr, "county")
            sub = heb(addr, "suburb") or heb(addr, "district")
            c = p.get("centroid") or (p.get("geometry") or {}).get("coordinates")
            if not c:
                continue
            lng, lat = c[0], c[1]
            imp = p.get("importance") or 0
            hn = addr.get("housenumber") or p.get("housenumber")
            street = heb(addr, "street")
            name = names.get("name:he") or names.get("name") or ""
            alts = {norm(names[k]) for k in ALT_KEYS if names.get(k)} - {norm(name), ""}
            if hn and street:
                key = (norm(street), norm(hn), norm(city))
                if key not in addrs:
                    addrs[key] = ["addr", f"{street} {hn}", city, lng, lat, imp, set(), None]
            if not name:
                continue
            k = kind_of(p)
            bb = p.get("bbox")   # Photon's extent is [west, north, east, south]
            if bb:
                bb = [min(bb[0], bb[2]), min(bb[1], bb[3]), max(bb[0], bb[2]), max(bb[1], bb[3])]
            if k == "street":
                key = (norm(name), norm(city))
                s = streets.get(key)
                bb = bb or [lng, lat, lng, lat]
                if s:
                    s[7] = [min(s[7][0], bb[0]), min(s[7][1], bb[1]), max(s[7][2], bb[2]), max(s[7][3], bb[3])]
                    s[5] = max(s[5], imp)
                    s[6] |= alts
                else:
                    streets[key] = ["street", name, city, lng, lat, imp, set(alts), list(bb)]
                continue
            where = city if k == "setl" else (f"{sub}, {city}" if sub and sub != name else city)
            places.append([k, name, where if where != name else "", lng, lat, imp, alts, bb])
    for s in streets.values():
        bb = s[7]
        s[3], s[4] = (bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2
        places.append(s)
    places += addrs.values()
    print(f"dump places read: {seen:,}")
    return places


def read_trails(path):
    """Named route relations of the trails export, one row each: the extent of its ways and a
    point on the route (the middle vertex of its middle way, so it lies on the trail)."""
    els = json.load(open(path, encoding="utf-8"))["elements"]
    ways = {e["id"]: e for e in els if e["type"] == "way"}
    best = {}
    for r in els:
        if r["type"] != "relation":
            continue
        t = r.get("tags") or {}
        name = t.get("name:he") or t.get("name")
        if not name:
            continue
        mw = [ways[m["ref"]] for m in r.get("members", []) if m["type"] == "way" and m["ref"] in ways]
        if not mw:
            continue
        w = min(x["bounds"]["minlon"] for x in mw)
        s = min(x["bounds"]["minlat"] for x in mw)
        e = max(x["bounds"]["maxlon"] for x in mw)
        n = max(x["bounds"]["maxlat"] for x in mw)
        g = mw[len(mw) // 2]["geometry"]
        mid = g[len(g) // 2]
        alts = {norm(t[k]) for k in ALT_KEYS + ("ref",) if t.get(k)} - {norm(name), ""}
        # importance: national routes first, then regional, then the rest; longer first
        net = t.get("network", "")
        imp = {"iwn": 0.5, "nwn": 0.5, "ncn": 0.45, "rwn": 0.35, "rcn": 0.3}.get(net, 0.15) + min(len(mw), 2000) / 20000
        what = {"hiking": "שביל הליכה", "foot": "שביל הליכה", "bicycle": "שביל אופניים", "mtb": "שביל אופניים"}.get(t.get("route"), "")
        row = ["trail", name, what, mid["lon"], mid["lat"], imp, alts, [w, s, e, n]]
        # the same name twice close by (a route split in two relations): one row, the joined extent
        key = norm(name)
        o = best.get(key)
        if o and abs(o[3] - row[3]) < 0.3 and abs(o[4] - row[4]) < 0.3:
            o[7] = [min(o[7][0], w), min(o[7][1], s), max(o[7][2], e), max(o[7][3], n)]
            o[5] = max(o[5], imp)
            o[6] |= alts
            continue
        best[key if not o else key + f"#{r['id']}"] = row
    print(f"trails: {len(best):,} named routes")
    return list(best.values())


def dedupe(places):
    """The same name of the same kind close by (a village's place node and its municipal area,
    a spring as node and as area) once, the more important kept."""
    places.sort(key=lambda r: -r[5])
    near, kept = {}, []
    for r in places:
        if r[0] in ("setl", "area", "nat", "poi", "rail"):
            d = 0.1 if r[0] == "setl" else 0.02
            key = (r[0], norm(r[1]))
            if any(abs(x - r[3]) < d and abs(y - r[4]) < d for x, y in near.get(key, ())):
                continue
            near.setdefault(key, []).append((r[3], r[4]))
        kept.append(r)
    return kept


def apply_aliases(places, path):
    doc = json.load(open(path, encoding="utf-8"))
    by_name = {}
    for r in places:
        by_name.setdefault(norm(r[1]), []).append(r)
    missing = []
    for a in doc["aliases"]:
        hits = [r for r in by_name.get(norm(a["name"]), [])
                if (not a.get("kind") or r[0] == a["kind"]) and (not a.get("city") or a["city"] in (r[2] or ""))]
        if not hits:
            missing.append(a["name"])
            continue
        hits.sort(key=lambda r: -r[5])
        hits[0][6] |= {norm(x) for x in a["alt"]}
    if missing:
        print("aliases that matched nothing:", ", ".join(missing))


def write(places, out):
    if os.path.exists(out):
        os.remove(out)
    db = sqlite3.connect(out)
    db.execute("create table places(id integer primary key, kind text, name text, city text, lng real, lat real, "
               "imp real, alt text, w real, s real, e real, n real)")
    db.execute("create virtual table fts using fts5(name, alt, city, content='', prefix='1 2 3', "
               "tokenize='unicode61 remove_diacritics 2')")
    for i, (k, name, city, lng, lat, imp, alts, bb) in enumerate(places, 1):
        alt = "  ".join(sorted(alts))
        bb = [round(v, 5) for v in bb] if bb and k in WITH_EXTENT and (bb[2] - bb[0] > 0.0005 or bb[3] - bb[1] > 0.0005) else [None] * 4
        db.execute("insert into places values(?,?,?,?,?,?,?,?,?,?,?,?)",
                   (i, k, name, city, round(lng, 6), round(lat, 6), round(imp, 5), alt or None, *bb))
        bare = " ".join(w[1:] for w in norm(name).split() if w.startswith("ה") and len(w) >= 4)
        db.execute("insert into fts(rowid, name, alt, city) values(?,?,?,?)", (i, norm(name), (alt + "  " + bare).strip(), norm(city)))
    db.commit()
    db.execute("insert into fts(fts) values('optimize')")
    db.commit()
    db.execute("vacuum")
    db.close()


TESTS = ["דיזנגוף 100 תל אביב", "הרצל 12 ראשון לציון", "יפו 50 ירושלים", "אבן גבירול 30 תל אביב", "נווה צדק",
         "רמת אביב ג", "קריית יובל", "כרם התימנים", "מצפה רמון", "כפר ורדים", "עין זיוון", "נטף", "אבו גוש",
         "תיכון אהל שם", "בית חולים איכילוב", "קניון עזריאלי", "תחנת רכבת סבידור", "אוניברסיטת בן גוריון",
         "עין חניה", "עין שוקק", "עין פרת", "שביל ישראל", "שביל סובב כנרת", "נחל עמוד", "מכתש רמון", "הר מירון",
         "Dizengoff Center", "Masada", "أم الفحم", "الناصرة", "דיזנג", "מצפה ר"]


def test(out):
    db = sqlite3.connect(out)
    times = []
    for q in TESTS:
        t = time.perf_counter()
        r = search_db(db, q)
        times.append((time.perf_counter() - t) * 1000)
        print(f"{q} [{times[-1]:.1f} ms]")
        for x in r[:3]:
            print(f"    {x['kind']:6} {x['name']} | {x['city']}")
    times.sort()
    print(f"median {times[len(times) // 2]:.1f} ms, max {times[-1]:.1f} ms")


def main(argv):
    flags = {"--trails": None, "--aliases": os.path.join(HERE, "places-aliases.json")}
    args, i = [], 0
    while i < len(argv):
        if argv[i] in flags:
            flags[argv[i]] = argv[i + 1]
            i += 2
        elif argv[i] == "--test":
            i += 1
        else:
            args.append(argv[i])
            i += 1
    out, dumps = args[0], args[1:]
    t = time.time()
    places = read_dumps(dumps)
    if flags["--trails"]:
        places += read_trails(flags["--trails"])
    places = dedupe(places)
    if flags["--aliases"]:
        apply_aliases(places, flags["--aliases"])
    write(places, out)
    counts = {}
    for p in places:
        counts[p[0]] = counts.get(p[0], 0) + 1
    for k in ("setl", "area", "rail", "trail", "nat", "poi", "street", "addr", "stop"):
        print(f"  {k:6} {counts.get(k, 0):>9,}")
    print(f"  total  {len(places):>9,}   built in {time.time() - t:.0f} s, {os.path.getsize(out) / 1e6:.1f} MB")
    if "--test" in argv:
        test(out)


if __name__ == "__main__":
    main(sys.argv[1:])
