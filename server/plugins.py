"""Data plugins: declarative layers in plugins/<id>.json (format in plugins/README.md).

A plugin is data, never code: a source (raster or vector tiles, or one GeoJSON), MapLibre
layers limited to paint and layout properties of their own type, a legend, a text-only card,
and a credit and licence that must be there. The server reads every file at startup, checks
it here, and serves the good ones at /api/plugins (static/js/plugins.js draws them). A file
that fails is left out and logged, so one bad PR cannot break the page.

Reviewers run the same check: python -m server.plugins [plugins/<id>.json ...]
"""
import json, os, re, sys
from urllib.parse import urlsplit

ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "plugins")
DATA = os.path.join(ROOT, "data")
MAX_FILE = 64 * 1024            # the manifest itself
MAX_DATA = 3 * 1024 * 1024      # a GeoJSON kept in plugins/data/
ID = re.compile(r"^[a-z0-9][a-z0-9-]{2,39}$")
FIELD = re.compile(r"^[\w:.\-]{1,60}$")
COLOR = re.compile(r"^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8}|rgba?\([\d\s.,%]+\))$")

# licences a plugin may carry; "embed" says whether other sites' iframes may show it too
# (non-commercial licences stay on omap.org.il only, as the 2017+ Sentinel-2 years do)
LICENSES = {
    "public-domain": {"embed": True, "he": "נחלת הכלל"},
    "CC0-1.0": {"embed": True, "he": "CC0"},
    "CC-BY-4.0": {"embed": True, "he": "CC BY 4.0"},
    "CC-BY-SA-4.0": {"embed": True, "he": "CC BY-SA 4.0"},
    "ODbL-1.0": {"embed": True, "he": "ODbL"},
    "data.gov.il": {"embed": True, "he": "תנאי השימוש של data.gov.il"},
    "gov.il": {"embed": False, "he": "תנאי השימוש של gov.il"},
    "CC-BY-NC-4.0": {"embed": False, "he": "CC BY-NC 4.0"},
    "CC-BY-NC-SA-4.0": {"embed": False, "he": "CC BY-NC-SA 4.0"},
    "permission": {"embed": False, "he": "באישור בעל הנתונים"},
}
TYPES = {"raster", "vector", "geojson"}
LAYER_TYPES = {"fill", "line", "circle", "symbol", "fill-extrusion", "heatmap", "raster"}
# symbol layers: text only (our own fonts), no icons or sprites from the plugin
SYMBOL_OK = {"symbol-placement", "symbol-spacing", "symbol-sort-key", "symbol-z-order", "symbol-avoid-edges", "visibility"}
SYMBOL_BAD = re.compile(r"^(icon-|text-font$)")
LAYER_KEYS = {"type", "paint", "layout", "filter", "minzoom", "maxzoom"}
TOP_KEYS = {"id", "name", "description", "tags", "author", "source", "license", "license_url", "credit", "embed",
            "data", "layers", "legend", "card", "profiles", "group", "updated"}
# card value formats: a date or a date and time (Israel time) from epoch milliseconds or ISO text;
# a number rounded to 0-2 decimals
FORMATS = {"date", "datetime", "round0", "round1", "round2"}
GROUPS = {"terrain", "hike", "live", "city", "agri", "water", "sat", "law", "sci"}   # the layers pane subject a plugin sits under
PROFILES = {"ride", "tree", "agri", "hydro", "hike", "plan", "edu", "geo", "eco", "avi", "law", "welfare", "env", "war", "jlm", "crime", "arch", "transit"}
SECRET = re.compile(r"[?&](key|apikey|api_key|token|access_token|secret|sig|signature)=", re.I)


class Bad(ValueError):
    pass


def _https(u, what, template=False):
    if not isinstance(u, str) or len(u) > 500:
        raise Bad(f"{what}: a URL of up to 500 characters")
    p = urlsplit(u)
    if p.scheme != "https" or not p.hostname:
        raise Bad(f"{what}: https only ({u})")
    if SECRET.search(u):
        raise Bad(f"{what}: no keys or tokens in a public file")
    if template and not (("{z}" in u and "{x}" in u and "{y}" in u) or "{bbox-epsg-3857}" in u):
        raise Bad(f"{what}: a tile template needs {{z}}, {{x}} and {{y}} (or {{bbox-epsg-3857}} for WMS)")
    return u


def _text(v, what, n, need=True):
    if v is None and not need:
        return None
    if not isinstance(v, str) or not v.strip() or len(v) > n:
        raise Bad(f"{what}: text of up to {n} characters")
    if "<" in v or "\u2014" in v:
        raise Bad(f"{what}: plain text (no HTML, no em dash)")
    return v.strip()


def _num(v, what, lo, hi):
    if not isinstance(v, (int, float)) or isinstance(v, bool) or not lo <= v <= hi:
        raise Bad(f"{what}: a number from {lo} to {hi}")
    return v


def _layer(i, l, dtype):
    what = f"layers[{i}]"
    if not isinstance(l, dict) or set(l) - LAYER_KEYS:
        raise Bad(f"{what}: only {sorted(LAYER_KEYS)}")
    t = l.get("type")
    if t not in LAYER_TYPES or (t == "raster") != (dtype == "raster"):
        raise Bad(f"{what}: type {t!r} does not fit a {dtype} source")
    for part in ("paint", "layout"):
        props = l.get(part, {})
        if not isinstance(props, dict):
            raise Bad(f"{what}.{part}: an object")
        for k, v in props.items():
            ok = k.startswith(t + "-") or k == "visibility" or (t == "symbol" and (k.startswith("text-") or k in SYMBOL_OK))
            if not ok or (t == "symbol" and SYMBOL_BAD.match(k)):
                raise Bad(f"{what}.{part}: {k!r} is not allowed on a {t} layer")
            if "image" in k or "pattern" in k:
                raise Bad(f"{what}.{part}: {k!r}: no images or patterns")
            if len(json.dumps(v)) > 4000:
                raise Bad(f"{what}.{part}.{k}: too long")
    if "filter" in l and not isinstance(l["filter"], list):
        raise Bad(f"{what}.filter: an expression")
    for z in ("minzoom", "maxzoom"):
        if z in l:
            _num(l[z], f"{what}.{z}", 0, 22)
    return l


def check(m, name=None):
    """The manifest, cleaned, or Bad with the first problem found."""
    if not isinstance(m, dict):
        raise Bad("a JSON object")
    extra = set(m) - TOP_KEYS
    if extra:
        raise Bad(f"unknown keys: {sorted(extra)}")
    pid = m.get("id")
    if not isinstance(pid, str) or not ID.match(pid):
        raise Bad("id: 3-40 of a-z, 0-9 and -")
    if name and name != pid:
        raise Bad(f"id {pid!r} must match the file name {name!r}")
    out = {"id": pid, "name": _text(m.get("name"), "name", 60), "description": _text(m.get("description"), "description", 400)}
    tags = m.get("tags", [])
    if not isinstance(tags, list) or len(tags) > 12:
        raise Bad("tags: up to 12")
    out["tags"] = [_text(t, "tags", 30) for t in tags]
    a = m.get("author")
    if not isinstance(a, dict):
        raise Bad("author: {name, url}")
    out["author"] = {"name": _text(a.get("name"), "author.name", 80), "url": _https(a.get("url"), "author.url")}
    s = m.get("source")
    if not isinstance(s, dict):
        raise Bad("source: {name, url}")
    out["source"] = {"name": _text(s.get("name"), "source.name", 120), "url": _https(s.get("url"), "source.url")}
    lic = m.get("license")
    if lic not in LICENSES:
        raise Bad(f"license: one of {sorted(LICENSES)}")
    out["license"] = lic
    out["license_he"] = LICENSES[lic]["he"]
    out["license_url"] = _https(m.get("license_url"), "license_url")
    out["credit"] = _text(m.get("credit"), "credit", 120)
    want = m.get("embed", False)
    if not isinstance(want, bool):
        raise Bad("embed: true or false")
    out["embed"] = want and LICENSES[lic]["embed"]
    if m.get("updated") is not None:
        if not isinstance(m["updated"], str) or not re.fullmatch(r"\d{4}-\d{2}(-\d{2})?", m["updated"]):
            raise Bad("updated: YYYY-MM or YYYY-MM-DD")
        out["updated"] = m["updated"]
    prof = m.get("profiles", [])
    if not isinstance(prof, list) or set(prof) - PROFILES:
        raise Bad(f"profiles: some of {sorted(PROFILES)}")
    out["profiles"] = prof
    if m.get("group") is not None:
        if m["group"] not in GROUPS:
            raise Bad(f"group: one of {sorted(GROUPS)}")
        out["group"] = m["group"]

    d = m.get("data")
    if not isinstance(d, dict) or d.get("type") not in TYPES:
        raise Bad(f"data.type: one of {sorted(TYPES)}")
    dt = d["type"]
    allowed = {"type", "url", "minzoom", "maxzoom", "bounds"} | ({"tile_size"} if dt == "raster" else set()) | ({"source_layer"} if dt == "vector" else set())
    if set(d) - allowed:
        raise Bad(f"data: only {sorted(allowed)} for {dt}")
    dd = {"type": dt}
    u = d.get("url")
    if dt == "geojson" and isinstance(u, str) and not u.startswith("https:"):
        # a file kept beside the manifest: plugins/data/<name>.geojson
        if not re.fullmatch(r"data/[\w.-]+\.geojson", u or ""):
            raise Bad("data.url: https://... or data/<name>.geojson")
        path = os.path.join(ROOT, u)
        if not os.path.isfile(path):
            raise Bad(f"data.url: {u} is not in plugins/")
        if os.path.getsize(path) > MAX_DATA:
            raise Bad(f"data.url: {u} is over {MAX_DATA // 1024 // 1024} MB; host it elsewhere or use tiles")
        dd["url"] = "/plugins/" + u
    else:
        dd["url"] = _https(u, "data.url", template=dt != "geojson")
    if dt == "vector":
        if not isinstance(d.get("source_layer"), str) or not FIELD.match(d["source_layer"]):
            raise Bad("data.source_layer: the layer name inside the tiles")
        dd["source_layer"] = d["source_layer"]
    if dt == "raster":
        dd["tile_size"] = d.get("tile_size", 256)
        if dd["tile_size"] not in (256, 512):
            raise Bad("data.tile_size: 256 or 512")
    for z in ("minzoom", "maxzoom"):
        if z in d:
            dd[z] = _num(d[z], "data." + z, 0, 22)
    if "bounds" in d:
        b = d["bounds"]
        if not (isinstance(b, list) and len(b) == 4 and all(isinstance(x, (int, float)) for x in b) and -180 <= b[0] < b[2] <= 180 and -90 <= b[1] < b[3] <= 90):
            raise Bad("data.bounds: [west, south, east, north]")
        dd["bounds"] = b
    out["data"] = dd

    layers = m.get("layers") or ([{"type": "raster"}] if dt == "raster" else None)
    if not isinstance(layers, list) or not 1 <= len(layers) <= 6:
        raise Bad("layers: 1 to 6 MapLibre layers")
    out["layers"] = [_layer(i, l, dt) for i, l in enumerate(layers)]

    lg = m.get("legend")
    if lg is not None:
        if not isinstance(lg, list) or len(lg) > 20:
            raise Bad("legend: up to 20 rows of {color, label, kind}")
        rows = []
        for r in lg:
            if not isinstance(r, dict) or not COLOR.match(str(r.get("color", ""))) or r.get("kind", "fill") not in ("fill", "line", "circle"):
                raise Bad("legend: each row {color: #rrggbb, label, kind: fill | line | circle}")
            rows.append({"color": r["color"], "label": _text(r.get("label"), "legend.label", 60), "kind": r.get("kind", "fill")})
        out["legend"] = rows
    c = m.get("card")
    if c is not None:
        if dt == "raster":
            raise Bad("card: only vector and geojson layers have features to show")
        if not isinstance(c, dict) or set(c) - {"title", "fallback", "fields", "link"}:
            raise Bad("card: {title, fallback, fields, link}")
        card = {}
        if "title" in c:
            if not FIELD.match(str(c["title"])):
                raise Bad("card.title: a property name")
            card["title"] = c["title"]
        card["fallback"] = _text(c.get("fallback"), "card.fallback", 60, need=False) or out["name"]
        fields = c.get("fields", [])
        if not isinstance(fields, list) or len(fields) > 20:
            raise Bad("card.fields: up to 20")
        card["fields"] = []
        for f in fields:
            if not isinstance(f, dict) or not FIELD.match(str(f.get("field", ""))) or set(f) - {"field", "label", "unit", "values", "format"}:
                raise Bad("card.fields: each {field, label, unit?, values?, format?}")
            row = {"field": f["field"], "label": _text(f.get("label"), "card.fields.label", 40)}
            if "unit" in f:
                row["unit"] = _text(f["unit"], "card.fields.unit", 12)
            if "format" in f:
                if f["format"] not in FORMATS:
                    raise Bad(f"card.fields.format: one of {sorted(FORMATS)}")
                row["format"] = f["format"]
            if "values" in f:
                v = f["values"]
                if not isinstance(v, dict) or len(v) > 60:
                    raise Bad("card.fields.values: {value: text}, up to 60")
                row["values"] = {str(k): _text(t, "card.fields.values", 60) for k, t in v.items()}
            card["fields"].append(row)
        if "link" in c:
            l = c["link"]
            if not isinstance(l, dict) or not isinstance(l.get("template"), str) or not l["template"].startswith("https://") or not re.fullmatch(r"https://[^\s<>\"']+", l["template"]):
                raise Bad("card.link: {template: https://...{field}..., label}")
            for k in re.findall(r"\{([^}]*)\}", l["template"]):
                if not FIELD.match(k):
                    raise Bad("card.link: {field} names only")
            card["link"] = {"template": l["template"], "label": _text(l.get("label"), "card.link.label", 40)}
        out["card"] = card
    return out


def load(root=ROOT, log=print):
    """Every good plugin in plugins/, sorted by name. Bad files are logged and skipped."""
    out = []
    if not os.path.isdir(root):
        return out
    for f in sorted(os.listdir(root)):
        if not f.endswith(".json"):
            continue
        path = os.path.join(root, f)
        try:
            if os.path.getsize(path) > MAX_FILE:
                raise Bad(f"over {MAX_FILE // 1024} KB")
            with open(path, encoding="utf-8") as fh:
                out.append(check(json.load(fh), f[:-5]))
        except (Bad, ValueError) as e:
            log(f"plugin {f} left out: {e}")
    out.sort(key=lambda p: p["name"])
    return out


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    files = sys.argv[1:] or [os.path.join(ROOT, f) for f in sorted(os.listdir(ROOT)) if f.endswith(".json")]
    bad = 0
    for path in files:
        try:
            with open(path, encoding="utf-8") as fh:
                p = check(json.load(fh), os.path.basename(path)[:-5])
            print(f"ok   {os.path.basename(path)}: {p['name']} ({p['data']['type']}, {p['license']}{', embed' if p['embed'] else ''})")
        except (Bad, ValueError, OSError) as e:
            bad += 1
            print(f"BAD  {os.path.basename(path)}: {e}")
    sys.exit(1 if bad else 0)
