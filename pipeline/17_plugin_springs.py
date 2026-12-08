"""Springs from OpenStreetMap as a data plugin (plugins/osm-springs.json, docs in plugins/README.md).

One Overpass query for natural=spring (nodes, and the centre of ways and areas) over Israel,
Judea and Samaria and the Golan, written as a small GeoJSON in plugins/data/osm-springs.geojson
(points only, a few tags kept). The raw answer is kept in Downloads/plugins/ for reruns.

Usage: python -I pipeline/17_plugin_springs.py [--raw <overpass.json>]
Rerun now and then (the data is a copy, not live); ODbL: the credit stays "© תורמי OpenStreetMap".
"""
import json, os, sys, time, urllib.parse, urllib.request

BBOX = (29.45, 34.2, 33.35, 35.95)   # south, west, north, east
QUERY = f"""[out:json][timeout:300];
nwr({BBOX[0]},{BBOX[1]},{BBOX[2]},{BBOX[3]})[natural=spring];
out tags center qt;"""
SERVERS = ["https://overpass-api.de/api/interpreter",
           "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
           "https://overpass.private.coffee/api/interpreter"]
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "plugins", "data", "osm-springs.geojson")
RAW = "C:/Users/zomer/Downloads/plugins/osm-springs-overpass.json"


def fetch():
    body = urllib.parse.urlencode({"data": QUERY}).encode()
    for attempt in range(2):
        for url in SERVERS:
            try:
                print("overpass:", url, flush=True)
                req = urllib.request.Request(url, data=body, headers={"User-Agent": "topo-il springs export (omap.org.il)"})
                raw = urllib.request.urlopen(req, timeout=400).read()
                j = json.loads(raw)
                if "remark" in j and not j.get("elements"):
                    raise RuntimeError(j["remark"])
                return raw
            except Exception as e:
                print("  failed:", repr(e)[:200], flush=True)
        time.sleep(30)
    sys.exit("every Overpass server failed")


def yes(v):
    return 1 if v in ("yes", "true", "1") else 0 if v in ("no", "false", "0") else None


def main():
    args = sys.argv[1:]
    if "--raw" in args:
        with open(args[args.index("--raw") + 1], "rb") as fh:
            raw = fh.read()
    else:
        raw = fetch()
        os.makedirs(os.path.dirname(RAW), exist_ok=True)
        with open(RAW, "wb") as fh:
            fh.write(raw)
    feats = []
    for el in json.loads(raw)["elements"]:
        t = el.get("tags", {})
        lat, lon = (el["lat"], el["lon"]) if "lat" in el else (el["center"]["lat"], el["center"]["lon"])
        p = {"osm": f"{el['type']}/{el['id']}"}
        name = t.get("name:he") or t.get("name") or t.get("name:ar") or t.get("name:en")
        if name:
            p["name"] = name
        if t.get("name:en") and t.get("name:en") != name:
            p["en"] = t["name:en"]
        dw = yes(t.get("drinking_water"))
        if dw is not None:
            p["drink"] = dw
        # flow: seasonal or dry springs (OSM intermittent / seasonal)
        p["k"] = 1 if yes(t.get("intermittent")) == 1 or t.get("seasonal") not in (None, "no") else 0
        if t.get("ele"):
            p["ele"] = t["ele"]
        feats.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [round(lon, 5), round(lat, 5)]}, "properties": p})
    feats.sort(key=lambda f: f["properties"]["osm"])
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump({"type": "FeatureCollection", "features": feats}, fh, ensure_ascii=False, separators=(",", ":"))
    named = sum(1 for f in feats if "name" in f["properties"])
    print(f"{len(feats)} springs ({named} named), {os.path.getsize(OUT) / 1024:.0f} KB -> {OUT}")


if __name__ == "__main__":
    main()
