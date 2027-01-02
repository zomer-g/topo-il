"""topo-il: 3D topographic map of Israel.

- /                 the viewer (static/)
- /about            about page: why the site exists, privacy, accessibility
- /ride, /trees, /farm, /water, /hike, /plan, /teach, /nature, /fly, /law, /welfare, /environment, /ironswords, /crime, /building, /jerusalem, /transit
                    profile landing pages (server/landing.py, static/landing.html)
- /help             guide to every tool and how to use it
- /embed            the map for other sites' iframes: trimmed to the sources they may show
                    (static/js/embed.js), no analytics; /api/embed/stats counts loads per site
- /dem/{v}/{z}/{x}/{y}.webp  DEM tiles (Terrarium), read from the PMTiles archive in
                    object storage, cached in memory and by the browser for a year
- /ortho/{v}/{z}/{x}/{y}.webp  MAPI's 2015 aerial photo (pipeline/09_ortho2015.py), the same way
- /trails/{v}/{z}/{x}/{y}.pbf  OSM marked trails as vector tiles (pipeline/16_marked_trails.py), the same way
- /api/meta         tile version and bounds, so the viewer can build tile URLs
- /api/route        bike routing that weighs climbing (see server/router.py)
- /api/places       place search while typing (POST, see server/places.py)
- /api/weather/stations  public Netatmo stations over Israel (see server/weather.py)
- /api/aircraft     live aircraft over Israel from adsb.lol, one shared upstream call (server/aircraft.py)
- /api/radar/frames, /radar/{key}.png  the IMS rain radar, one shared upstream fetch (server/radar.py)
- /tiles/{name}     raw PMTiles with Range support (kept for older clients)
- /download/{name}  data files offered on the about page (the DEM as GeoTIFF),
                    streamed from object storage with Range support
- /upload/*         guarded multipart upload of data files
- /analysis, /api/analysis/*, /mcp  the analysis workspace and its MCP server, only after
                    xhostd's sign-in (server/xauth.py, server/analysis.py, server/mcp.py)

Uploads: large files are sent in parts to /upload/*. An upload is only
accepted for a filename whose expected SHA-256 is listed in the UPLOAD_ALLOW
variable ("name:sha256,name2:sha256"), so no secret is needed and nothing
else can be written. Clear UPLOAD_ALLOW when no upload is due: while a name is
listed, anyone may start an upload for it (it is discarded unless the hash
matches, but it costs storage and bandwidth until then). Files ending in .pmtiles land in tiles/, .npz in routing/,
.tif in downloads/, .sqlite in places/ (aircraft-db*.sqlite in aircraft/).
"""
import base64, gzip, hashlib, json, logging, os, re, secrets, threading, time, urllib.parse
from html import escape
from urllib.parse import quote, urlsplit
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware
from starlette.concurrency import run_in_threadpool

from server.tiles import PMTilesSource, s3, bucket
from server import access, acdb, aircraft, analysis, ask, ask_bench, bodycap, bridgefull, bridges, feedback, landing, mcp, modelgen, modeljobs, modelreq, overtab, places, plugins, radar, railplan, rails, reports, router, stations, tagit, terms, tunnels, weather, xauth, keep

BASE = os.path.dirname(os.path.abspath(__file__))
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)      # no public list of every route
app.add_middleware(GZipMiddleware, minimum_size=2000)


SLOW_S = float(os.environ.get("SLOW_LOG_S", "1"))


@app.middleware("http")
async def slow_log(request, call_next):
    # the access log has no timings, so a slow tail (p99 26 s on 2026-12-12) could not be
    # traced; a request slower than SLOW_S prints its path (never the query) and its time
    # to the first byte. A streamed download counts only until its headers.
    t0 = time.monotonic()
    resp = await call_next(request)
    dt = time.monotonic() - t0
    if dt >= SLOW_S:
        print(f"slow: {request.method} {request.url.path} {resp.status_code} {dt:.2f} s", flush=True)
    return resp


@app.middleware("http")
async def static_revalidate(request, call_next):
    # without this, browsers keep the viewer's JS/CSS by heuristic and miss a
    # deploy; "no-cache" still uses the copy, after a cheap ETag check
    resp = await call_next(request)
    if request.url.path.startswith("/static/") and resp.headers.get("Cache-Control") != YEAR:
        resp.headers["Cache-Control"] = "no-cache"
    return resp

CANONICAL = os.environ.get("CANONICAL_HOST", "omap.org.il")
OLD_HOSTS = {h.strip() for h in os.environ.get("REDIRECT_HOSTS", "topo-il-zomerg.xhostd.app,www.omap.org.il").split(",") if h.strip()}
# short addresses that open a tool on the map (Guy, 2026-12-22: omap.org.il/oct7database)
_O7 = ("m=oct7", "oct7database", "מאגר 7 באוקטובר במפה | מפה לעם",
       "איפה נרצחו, נפלו ונחטפו אנשים מאז 7 באוקטובר 2023: סיור באתרים של הימים הראשונים וציר זמן של כל המלחמה, לפי oct7database.com (מקור לא רשמי, באישור המאגר).")
# path -> (query of the map; the page's own name, for its address and preview image static/og/<name>.jpg; title; description)
SHORT = {"/oct7database": _O7, "/oct7database/": _O7, "/oct7": _O7, "/oct7/": _O7}
MOVED = {"/architecture": "/building"}         # a page that got a new address (Guy, 2026-12-30): old links go on
PAGES = {"/", "/about", "/help", "/feedback", "/plugins", "/analysis", "/analysis/privacy", *landing.PATHS, *SHORT, *MOVED, "/p53", "/models/request", "/admin", "/admin/models"}


@app.middleware("http")
async def canonical_host(request, call_next):
    # pages on the old address (or www) move to omap.org.il; the browser keeps
    # the #map= camera across a redirect. Tiles, API and assets stay served on
    # every host, so old clients and cached links keep working.
    host = (request.headers.get("x-forwarded-host") or request.headers.get("host") or "").split(",")[0].strip().split(":")[0].lower()
    if host in OLD_HOSTS and request.method in ("GET", "HEAD") and request.url.path in PAGES:
        q = request.url.query
        return Response(status_code=301, headers={"Location": f"https://{CANONICAL}{request.url.path}" + (f"?{q}" if q else ""), "Cache-Control": "public, max-age=86400"})
    return await call_next(request)


@app.middleware("http")
async def framing(request, call_next):
    # only /embed may sit in another site's iframe; the full site (Esri photo, GA,
    # share and file buttons) may be framed by itself only (docs/plugins-embed-research.md)
    resp = await call_next(request)
    ctype = resp.headers.get("content-type", "")
    if request.url.path == "/embed":
        resp.headers["Content-Security-Policy"] = "frame-ancestors *"
    elif ctype.startswith("text/html"):
        resp.headers.setdefault("Content-Security-Policy", "frame-ancestors 'self'")          # a page's own stricter one stays
        resp.headers["X-Frame-Options"] = "SAMEORIGIN"
    return resp


app.add_middleware(bodycap.Middleware)          # no body is read past a ceiling (server/bodycap.py)
keep.warm(("ask", "mcp", "terms"))


@app.exception_handler(keep.Unavailable)
async def kept_unavailable(request, exc):
    # the spending book, the MCP connections or the approvals could not be read: refused, not started empty
    t = "השירות לא זמין כרגע. נסו שוב בעוד דקה."
    h = {"Cache-Control": "no-store", "Retry-After": "30"}
    if request.method == "GET" and request.url.path in ("/analysis", "/mcp/oauth/authorize"):
        return HTMLResponse(mcp.page("השירות לא זמין", f"<h1>השירות לא זמין כרגע</h1><p>{t}</p>"), status_code=503, headers=h)
    return JSONResponse({"detail": t}, status_code=503, headers=h)


# tiles the archives do not hold (all sea, or outside the photo sheets) answer with a
# tile instead of a 404, which every browser logs as a red error near the coast:
# DEM: a flat 512 px Terrarium tile at sea level with the no-data mark (blue 1, read as
# NaN by analysis.worker.js); photo: one transparent pixel
SEA_DEM = base64.b64decode("UklGRiwAAABXRUJQVlA4TCAAAAAv/8F/AAcQBcz+BwQCyf7eMxTR/4z//Oc///nPf/7zfw==")
CLEAR_PX = base64.b64decode("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==")

DEM = PMTilesSource(os.environ.get("DEM_NAME", "israel-dem.pmtiles"))
ORTHO = PMTilesSource(os.environ.get("ORTHO_NAME", "mapi-ortho-2015.pmtiles"))
TRAILS = PMTilesSource(os.environ.get("TRAILS_NAME", "israel-marked-trails.pmtiles"))
NAME_RE = re.compile(r"^[A-Za-z0-9._-]+\.(pmtiles|npz|tif|sqlite)$")
YEAR = "public, max-age=31536000, immutable"


@app.on_event("startup")
def startup():
    threading.Thread(target=_pack_all, daemon=True, name="pack").start()
    router.load_async()
    places.load_async()
    acdb.load_async()      # aircraft registry for the aircraft card (server/acdb.py)
    modelreq.warm()  # old model requests are deleted on time (server/modelreq.py)
    reports.warm()   # and old reports of mistakes (server/reports.py)
    tagit.warm()   # TAG-IT map layers built in the background (server/tagit.py)
    analysis.warm_towns()   # town outlines for results grouped by town (analysis.present)
    weather.start()
    tunnels.start(DEM)   # OSM tunnels from OVER once a day, with an estimated height (server/tunnels.py)
    bridges.start(DEM)   # and OSM bridges, the same way (server/bridges.py)
    rails.start(DEM)     # and railways under construction (server/rails.py)
    bridgefull.start(DEM)   # bridges with all their elements, from plans (server/bridgefull.py)
    stations.start(DEM)  # underground stations, from plans (server/stations.py)
    railplan.start(DEM)  # railway tunnels planned and not built yet (server/railplan.py)
    aircraft.start()   # records a snapshot every few minutes for the history, watched or not
    try:
        DEM.header()
    except Exception as e:
        print("dem header failed", repr(e), flush=True)
    try:
        ORTHO.header()
    except Exception as e:
        print("ortho2015 not available", repr(e), flush=True)
    try:
        TRAILS.header()
    except Exception as e:
        print("marked trails not available", repr(e), flush=True)


def allowed():
    out = {}
    for item in os.environ.get("UPLOAD_ALLOW", "").split(","):
        if ":" in item:
            n, h = item.strip().split(":", 1)
            out[n] = h.lower()
    return out


# The viewer's modules and styles under a path that names their content, cached for a year.
# /static is "no-cache", so every visit re-checked each of ~35 modules, and a module was
# only found once its importer had arrived: rounds of checks up to 3 deep, ~0.3 s each in
# production. The page names main.js and the CSS as /v/<hash>/js/... and /v/<hash>/css/...;
# main.js's relative imports then resolve under the same path, so a visit re-checks only
# the page itself, and a deploy changes the hash (docs/perf-audit.md #7).
ASSET_DIRS = ("js", "css")
_assets = {"key": None, "ver": "", "at": 0.0}


def asset_version():
    # looked at once a second at most: an opening asks for over 80 files at once, and each used to stat all of them
    if _assets["ver"] and time.monotonic() - _assets["at"] < 1:
        return _assets["ver"]
    files = []
    for d in ASSET_DIRS:
        root = os.path.join(BASE, "static", d)
        for f in sorted(os.listdir(root)):
            st = os.stat(os.path.join(root, f))
            files.append((d, f, st.st_mtime_ns, st.st_size))
    key = tuple(files)
    if key != _assets["key"]:
        h = hashlib.sha1()
        for d, f, _, _ in files:
            h.update(f"{d}/{f}\0".encode())
            with open(os.path.join(BASE, "static", d, f), "rb") as fh:
                h.update(fh.read())
        _assets.update(key=key, ver=h.hexdigest()[:10])
    _assets["at"] = time.monotonic()
    return _assets["ver"]


# Each file is packed once and kept (about 1 MB in all). Packing them anew for every visitor made the files of one
# opening wait for each other, over a second in all (docs/performance/slow-map.md).
_packs = {}


def _packed(path):
    """(gzipped bytes, ETag) of a file of the site, packed again only when the file changes."""
    st = os.stat(path)
    key, p = (st.st_mtime_ns, st.st_size), _packs.get(path)
    if not p or p[0] != key:
        with open(path, "rb") as fh:
            b = gzip.compress(fh.read(), 9, mtime=0)
        p = _packs[path] = (key, b, f'W/"{hashlib.sha256(b).hexdigest()[:20]}"')
    return p[1], p[2]


def _pack_response(request, path, cache):
    b, tag = _packed(path)
    h = {"Cache-Control": cache, "ETag": tag, "Vary": "Accept-Encoding"}
    if tag in request.headers.get("if-none-match", ""):
        return Response(status_code=304, headers=h)
    kind = "text/css; charset=utf-8" if path.endswith(".css") else "text/javascript; charset=utf-8"
    if "gzip" in request.headers.get("accept-encoding", ""):
        return Response(b, media_type=kind, headers={**h, "Content-Encoding": "gzip"})
    return Response(gzip.decompress(b), media_type=kind, headers=h)


VENDOR = ("maplibre-gl.js", "maplibre-gl.css", "maplibre-contour.js", "mapbox-gl-rtl-text.js")


def _pack_all():
    for d in ASSET_DIRS:
        for f in os.listdir(os.path.join(BASE, "static", d)):
            if f.endswith((".js", ".css")):
                _packed(os.path.join(BASE, "static", d, f))
    for f in VENDOR:
        _packed(os.path.join(BASE, "static", "vendor", f))


@app.get("/v/{ver}/{kind}/{name}")
def versioned_asset(request: Request, ver: str, kind: str, name: str):
    if kind not in ASSET_DIRS or not re.fullmatch(r"[\w.-]+\.(js|css)", name):
        raise HTTPException(404)
    path = os.path.join(BASE, "static", kind, name)
    if not os.path.isfile(path):
        raise HTTPException(404)
    # a page from before a deploy may still ask for its old hash: answer with today's
    # file, but not as a year-long copy under that old name
    cache = YEAR if ver == asset_version() else "no-cache"
    return _pack_response(request, path, cache)


# What the map page would otherwise find out one step at a time (docs/perf-audit.md): all the modules
# main.js imports (each was found only once its importer had arrived, about a second on a first visit),
# /api/meta (asked only after them), and the terrain tile under the opening view's centre, from which
# main.js (openAtGround) puts the camera above the ground from the first frame.
_mods = {"ver": None, "list": []}


def _modules():
    v = asset_version()
    if _mods["ver"] != v:
        seen, todo = [], ["main.js"]
        while todo:
            f = todo.pop(0)
            if f in seen:
                continue
            p = os.path.join(BASE, "static", "js", f)
            if not os.path.isfile(p):
                continue
            seen.append(f)
            with open(p, encoding="utf-8") as fh:
                todo += re.findall(r"""^\s*(?:import|export)\b[^;'"]*?["']\./([\w.-]+\.js)["']""", fh.read(), flags=re.M)
        _mods.update(ver=v, list=seen)
    return v, _mods["list"]


MAP_LOAD = '<div id="map-load" role="status"><i></i>המפה נטענת...</div>\n'

DEM_AHEAD = """<script>
(function () {
  var m = window.TOPO_META = %s, q = new URLSearchParams(location.search), h = /[#&]map=([\\d.]+)\\/(-?[\\d.]+)\\/(-?[\\d.]+)/.exec(location.hash);
  if (!h || q.get("t") === "0") return;
  var z = Math.max(m.minzoom, Math.min(12, Math.floor(+h[1]))), n = Math.pow(2, z), s = Math.sin(+h[2] * Math.PI / 180);   // 12: the terrain source ends there (main.js)
  var x = (+h[3] + 180) / 360 * n, y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
  if (!(x >= 0 && x < n && y >= 0 && y < n)) return;
  window.TOPO_GROUND = fetch(m.dem_url.replace("{z}", z).replace("{x}", Math.floor(x)).replace("{y}", Math.floor(y))).then(function (r) { if (!r.ok) throw new Error(r.status); return r.blob(); }).then(createImageBitmap).then(function (b) {
    var c = document.createElement("canvas"), g = c.getContext("2d");
    c.width = c.height = 1;
    g.drawImage(b, Math.floor(x %% 1 * b.width), Math.floor(y %% 1 * b.height), 1, 1, 0, 0, 1, 1);
    var d = g.getImageData(0, 0, 1, 1).data, e = d[0] * 256 + d[1] + d[2] / 256 - 32768;
    return e < -1000 || d[2] === 1 ? null : e;      // blue 1: no data (sea)
  }).catch(function () { return null; });
})();
</script>
"""


def _head_start(html):
    """Goes before the stylesheets, after the script that picks a clean link's view."""
    v, mods = _modules()
    # high priority: until the page's body is there Chrome lets only two or three requests of a lower one go out at a
    # time, so on a first visit the 80 modules went one after the other, about 3 seconds (docs/performance/slow-map.md)
    out = '<link rel="preload" as="script" href="/static/vendor/maplibre-gl.js">\n'
    out += "".join(f'<link rel="modulepreload" fetchpriority="high" href="/v/{v}/js/{f}">\n' for f in mods)
    out += '<link rel="preload" as="fetch" crossorigin href="https://tiles.openfreemap.org/styles/liberty">\n'
    try:
        out += DEM_AHEAD % json.dumps(meta()).replace("<", "\\u003c")
    except Exception as e:      # no tiles yet: the page asks /api/meta itself, as before
        print("head start: no meta:", type(e).__name__)
    return html.replace('<link rel="stylesheet" href="/static/vendor/maplibre-gl.css">', out + '<link rel="stylesheet" href="/static/vendor/maplibre-gl.css">', 1)


@app.get("/")
def index(request: Request):
    with open(os.path.join(BASE, "static", "index.html"), encoding="utf-8") as fh:
        html = fh.read()
    # oEmbed discovery for this very view (the #map= camera never reaches the server)
    page = f"https://{CANONICAL}/" + (f"?{request.url.query}" if request.url.query else "")
    html = html.replace('<link rel="canonical"', f'<link rel="alternate" type="application/json+oembed" href="https://{CANONICAL}/oembed?url={quote(page, safe="")}" title="מפה לעם">\n<link rel="canonical"', 1)
    html = _head_start(html)
    v = asset_version()
    html = re.sub(r'(src|href)="/static/(js|css)/([\w.-]+\.(?:js|css))"', lambda m: f'{m[1]}="/v/{v}/{m[2]}/{m[3]}"', html)
    h = {"Cache-Control": "no-cache"}
    if os.environ.get("PERF_PROFILE"):
        h["Document-Policy"] = "js-profiling"
    return Response(html, media_type="text/html; charset=utf-8", headers=h)


# The embedded map: the same page, with embed.js in place of analytics.js and of the
# profile and start-view script (embed.js trims the link to what other sites may show).
# Loads are counted per host site (the Referer's host only; no IP, no cookie), since
# the page itself sends no analytics.
EMBED_HITS = {"since": int(time.time()), "days": {}}


def _count_embed(request):
    ref = request.headers.get("referer") or ""
    host = (urlsplit(ref).hostname or "") if ref else ""
    host = host.lower()[:80] or "(none)"
    day = time.strftime("%Y-%m-%d", time.gmtime())
    days = EMBED_HITS["days"]
    d = days.setdefault(day, {})
    if len(d) < 500 or host in d:
        d[host] = d.get(host, 0) + 1
    for k in sorted(days)[:-31]:
        del days[k]


@app.get("/embed")
def embed(request: Request):
    _count_embed(request)
    with open(os.path.join(BASE, "static", "index.html"), encoding="utf-8") as fh:
        html = fh.read()
    html = html.replace('<script src="/static/js/analytics.js" defer></script>\n', "")
    html = re.sub(r"<script>\n// A profile \(static/js/profiles\.js.*?</script>\n",
                  '<script type="module" src="/static/js/embed.js"></script>\n<meta name="robots" content="noindex">\n', html, count=1, flags=re.S)
    html = html.replace('<html lang="he" dir="rtl">', '<html lang="he" dir="rtl" class="embed">', 1)
    if "embed.js" not in html or 'class="embed"' not in html:
        raise HTTPException(500, "embed page template changed")
    # an iframe sandboxed without allow-same-origin (WordPress does that to oEmbed it
    # discovers) runs at an opaque origin, where module scripts and workers fail: say so
    html = html.replace('<meta name="robots"', '<script>if (self.origin === "null") document.documentElement.classList.add("embed-boxed"); if (/[?&]bare=1(&|$)/.test(location.search)) document.documentElement.classList.add("sdk-bare");</script>\n<meta name="robots"', 1)
    # "bare=1" (the SDK's chrome: false) hides our menu button and brand from the first
    # paint, before hello arrives; embed.js then drops the key from the address
    # "tap=1": load the map only on a click (embed.js draws a still hillshade first), so a
    # page with many embeds, or one high on a busy page, costs a few tiles until used
    if request.query_params.get("tap") == "1":
        later = re.search(r'<script src="/static/vendor/maplibre-gl\.js"></script>\n.*?<script type="module" src="/static/js/main\.js"></script>\n', html, flags=re.S)
        if not later:
            raise HTTPException(500, "embed page template changed")
        html = html.replace(MAP_LOAD, "")      # nothing loads before the click
        html = html.replace(later[0], f'<template id="embed-later">\n{later[0]}</template>\n')
    else:
        html = _head_start(html)
    v = asset_version()
    html = re.sub(r'(src|href)="/static/(js|css)/([\w.-]+\.(?:js|css))"', lambda m: f'{m[1]}="/v/{v}/{m[2]}/{m[3]}"', html)
    return Response(html, media_type="text/html; charset=utf-8", headers={"Cache-Control": "no-cache"})


# oEmbed (https://oembed.com): a site that is given a link to a map view gets the iframe
# of /embed for it. The link's query goes to /embed as it is; embed.js trims it there.
OEMBED_W, OEMBED_H = 800, 500


@app.get("/oembed")
def oembed(request: Request, url: str, maxwidth: int = 0, maxheight: int = 0, format: str = "json"):
    if format != "json":
        raise HTTPException(501, "json only")
    u = urlsplit(url)
    host = (u.hostname or "").lower()
    own = (request.url.hostname or "").lower()
    if u.scheme not in ("http", "https") or host not in {CANONICAL, *OLD_HOSTS, own} or u.path not in ("", "/", "/embed"):
        raise HTTPException(404, "not a map link")
    origin = f"https://{CANONICAL}" if host in {CANONICAL, *OLD_HOSTS} else f"{request.url.scheme}://{request.url.netloc}"
    q = "&".join(p for p in u.query.split("&") if p and not p.startswith("tap="))
    src = f"{origin}/embed" + (f"?{q}" if q else "") + (f"#{u.fragment}" if u.fragment else "")
    w, h = OEMBED_W, OEMBED_H
    if maxwidth and maxwidth < w:
        w, h = max(200, maxwidth), max(150, round(maxwidth * OEMBED_H / OEMBED_W))
    if maxheight and maxheight < h:
        h = max(150, maxheight)
    title = "מפה לעם: מפה טופוגרפית של ישראל"
    frame = (f'<iframe src="{escape(src)}" width="{w}" height="{h}" style="border:0;max-width:100%" loading="lazy" '
             f'allow="fullscreen" referrerpolicy="strict-origin-when-cross-origin" title="{title}"></iframe>')
    return Response(json.dumps({
        "version": "1.0", "type": "rich", "title": title,
        "provider_name": "מפה לעם", "provider_url": f"https://{CANONICAL}/",
        "html": frame, "width": w, "height": h, "cache_age": 86400,
        "thumbnail_url": f"https://{CANONICAL}/static/og.jpg", "thumbnail_width": 1200, "thumbnail_height": 630,
    }, ensure_ascii=False), media_type="application/json; charset=utf-8",
        headers={"Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=86400"})


# Data plugins (plugins/<id>.json, server/plugins.py): checked once at startup; a bad file
# is left out and logged. A plugin's own GeoJSON lives in plugins/data/.
PLUGINS = plugins.load(log=lambda m: print(m, flush=True))


@app.get("/api/plugins")
def plugin_list():
    return Response(json.dumps(PLUGINS, ensure_ascii=False, separators=(",", ":")), media_type="application/json; charset=utf-8",
                    headers={"Cache-Control": "public, max-age=600"})


# The plugin lab (/plugins page, and a plugin under test in plugins.js): the same check the
# server runs on plugins/<id>.json at startup, for one manifest sent by the viewer. Nothing is kept.
@app.post("/api/plugins/check")
async def plugin_check(request: Request):
    body = await request.body()
    if len(body) > plugins.MAX_FILE:
        return {"ok": False, "error": f"the manifest is over {plugins.MAX_FILE // 1024} KB"}
    try:
        m = json.loads(body)
    except ValueError as e:
        return {"ok": False, "error": f"not valid JSON: {e}"}
    try:
        return {"ok": True, "plugin": plugins.check(m)}
    except plugins.Bad as e:
        return {"ok": False, "error": str(e)}


@app.get("/plugins")
def plugins_page():
    return FileResponse(os.path.join(BASE, "static", "plugins.html"), headers={"Cache-Control": "no-cache"})


@app.get("/plugins/data/{name}")
def plugin_data(name: str):
    if not re.fullmatch(r"[\w.-]+\.geojson", name):
        raise HTTPException(404)
    path = os.path.join(plugins.DATA, name)
    if not os.path.isfile(path):
        raise HTTPException(404)
    return FileResponse(path, media_type="application/geo+json", headers={"Cache-Control": "public, max-age=86400"})


# The Claude skill for writing a plugin (skills/omap-plugin/, a download on /plugins#skill).
# Zipped once per process, with the live checkers (server/plugins.py and pluginrules.js), the
# Hebrew guide and the plugins themselves as examples, so the copy never drifts from the rules.
SKILL_ZIP = None


def skill_zip():
    global SKILL_ZIP
    if SKILL_ZIP is None:
        import io, zipfile
        top, src = "omap-plugin/", os.path.join(BASE, "skills", "omap-plugin")
        extra = [(os.path.join(BASE, "server", "plugins.py"), "scripts/plugin_rules.py"),
                 (os.path.join(BASE, "static", "js", "pluginrules.js"), "scripts/pluginrules.js"),
                 (os.path.join(plugins.ROOT, "README.md"), "reference/README-he.md")]
        extra += [(os.path.join(plugins.ROOT, f), "examples/" + f) for f in sorted(os.listdir(plugins.ROOT)) if f.endswith(".json")]
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
            for d, _, files in sorted(os.walk(src)):
                for f in sorted(files):
                    path = os.path.join(d, f)
                    z.write(path, top + os.path.relpath(path, src).replace(os.sep, "/"))
            for path, name in extra:
                z.write(path, top + name)
        SKILL_ZIP = buf.getvalue()
    return SKILL_ZIP


@app.get("/skills/omap-plugin.zip")
def skill_download():
    return Response(skill_zip(), media_type="application/zip",
                    headers={"Content-Disposition": 'attachment; filename="omap-plugin.zip"', "Cache-Control": "public, max-age=3600"})


# The host side of the embed SDK (static/sdk/omap-embed.js, docs/embed-sdk.md), at a fixed
# address per major version; the embedded map answers it in static/js/embedapi.js.
@app.get("/sdk/v1.js")
def sdk_v1():
    return FileResponse(os.path.join(BASE, "static", "sdk", "omap-embed.js"), media_type="text/javascript; charset=utf-8",
                        headers={"Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*"})


def _ops(request):
    # operator-only routes (security review L5, L6): the header X-Ops-Token equal to the secret
    # OPS_TOKEN, or a signed-in admin (ASK_ADMINS). The uploads too: with OPS_TOKEN unset they are closed.
    tok = os.environ.get("OPS_TOKEN", "").strip()
    got = request.headers.get("x-ops-token", "")
    if tok and got and secrets.compare_digest(got.encode(), tok.encode()):
        return
    u = xauth.user(request)
    if u and not u.get("denied") and ask.is_admin(u["email"]):
        return
    raise HTTPException(403, "operators only")


@app.get("/api/embed/stats")
def embed_stats(request: Request):
    # loads of /embed per host site and day (UTC), since the server started
    _ops(request)
    return EMBED_HITS


def _short(request: Request):
    """A short address: a page with its own link preview (WhatsApp and the like read the og tags and run no
    script) that moves the browser on to the map with its tool open; any query of its own goes along."""
    q, name, title, desc = SHORT[request.url.path]
    if request.url.query:
        q += "&" + request.url.query
    to = "/?" + q
    url = f"https://{CANONICAL}/{name}"
    img = f"https://{CANONICAL}/static/og/{name}.jpg"
    t, d = escape(title), escape(desc)
    js = json.dumps(to).replace("<", "\\u003c")
    page = f"""<!doctype html>
<html lang="he" dir="rtl"><head><meta charset="utf-8">
<title>{t}</title>
<meta name="description" content="{d}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="canonical" href="{url}">
<meta property="og:site_name" content="מפה לעם">
<meta property="og:title" content="{t}">
<meta property="og:description" content="{d}">
<meta property="og:locale" content="he_IL">
<meta property="og:type" content="website">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{img}">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{t}">
<meta name="twitter:description" content="{d}">
<meta name="twitter:image" content="{img}">
<script>location.replace({js});</script>
</head><body style="font-family:sans-serif"><p><a href="{escape(to)}">{t}</a></p></body></html>"""
    return HTMLResponse(page, headers={"Cache-Control": "no-cache"})


for _p in SHORT:
    app.add_api_route(_p, _short, methods=["GET", "HEAD"], include_in_schema=False)


# Company A of battalion 53 (static/js/pluga53.js): not ready for the public (Guy, 2026-12-22), so only the
# people on its list at /admin (server/access.py; and ASK_ADMINS) see it, after xhostd's sign-in. /p53 is the entry link: it signs in,
# checks the list, sets the hint cookie omap_p53 (the map shows the tool only with it) and opens the tool. The
# data itself (server/private/pluga-53*.json, never under static/) is served only to a listed, signed-in person.
P53_COOKIE = "omap_p53"
P53_FILES = {"data": "pluga-53.json", "legs": "pluga-53-legs.json"}


def _p53_user(request):
    u = xauth.user(request)      # denied there means not allowed to analyse, which does not matter here
    return u if u and access.allowed("p53", u["email"]) else None


@app.get("/p53")
def p53_entry(request: Request):
    u = xauth.user(request)
    if not u:
        return RedirectResponse(xauth.login_url("/p53"), status_code=303, headers=NOSTORE)
    if not access.allowed("p53", u["email"]):
        r = HTMLResponse(mcp.page("אין הרשאה", "<h1>אין הרשאה לכלי הזה</h1><p>הכלי עדיין בעבודה ופתוח רק לרשימת אנשים מצומצמת, "
                                  f"והכתובת שבה נכנסתם לא ברשימה. <a href=\"{escape(xauth.logout_url('/p53'), quote=True)}\">כניסה בחשבון אחר</a> "
                                  "או <a href=\"/\">חזרה למפה</a>.</p>"), status_code=403, headers=NOSTORE)
        r.delete_cookie(P53_COOKIE, path="/")
        return r
    r = RedirectResponse("/?m=p53", status_code=303, headers=NOSTORE)
    r.set_cookie(P53_COOKIE, "1", max_age=90 * 86400, samesite="lax", path="/",
                 secure=request.url.scheme == "https" or bool(os.environ.get("XHOSTD_HOSTNAME")))
    return r


@app.get("/api/p53/{what}")
def p53_data(what: str, request: Request):
    if what not in P53_FILES:
        raise HTTPException(404)
    if not _p53_user(request):
        return JSONResponse({"error": "sign_in", "login": "/p53"}, status_code=401, headers=NOSTORE)
    return FileResponse(os.path.join(os.path.dirname(os.path.abspath(__file__)), "server", "private", P53_FILES[what]),
                        media_type="application/json", headers={"Cache-Control": "private, no-cache"})


# ---- requests to model a building, and Guy's screen for them (server/modelreq.py) ----
MR_COOKIE = "omap_mradm"     # a hint for the menu only; every call checks the sign-in itself


def _mr_error(e):
    if isinstance(e, modelreq.Refused):
        return JSONResponse({"error": str(e), **e.extra}, status_code=e.code, headers=NOSTORE)
    return JSONResponse({"error": "השירות לא זמין כרגע, ולא נשמר דבר. נסו שוב בעוד כמה דקות."}, status_code=503, headers=NOSTORE)


async def _mr_body(request, most=8000):
    if not (request.headers.get("content-type") or "").startswith("application/json"):
        raise HTTPException(415)
    raw = bytearray()
    async for part in request.stream():
        raw += part
        if len(raw) > most:
            raise HTTPException(413)
    try:
        return json.loads(raw)
    except ValueError:
        raise HTTPException(400)


async def _mr_call(fn, *a):
    try:
        return JSONResponse(await run_in_threadpool(fn, *a), headers=NOSTORE)
    except (modelreq.Refused, modelreq.Unavailable) as e:
        return _mr_error(e)


MR_WHO = "omap_mr"           # who asks, when no sign-in is needed: a random token, only its hash is kept


def _mr_who(request, make=False):
    """(identity, a new token to set or None). Without a sign-in rule anybody may ask."""
    if modelreq.signin():
        return _mr_user(request), None
    who = modelreq.anon(request.cookies.get(MR_WHO))
    if who or not make:
        return who, None
    token = secrets.token_urlsafe(24)
    return modelreq.anon(token), token


def _mr_user(request, admin=False):
    u = xauth.user(request)      # "denied" there is about the analysis page, not about this
    if not u:
        raise HTTPException(401, "sign in")
    if admin and not ask.is_admin(u["email"]):
        raise HTTPException(403, "not allowed")
    return u["email"]


@app.get("/models/request")
def models_request(request: Request, at: str = ""):
    # the way through the sign-in and back to the same building, with the form open
    m = re.fullmatch(r"(-?\d{1,3}\.\d{1,6}),(-?\d{1,2}\.\d{1,6})", at, re.ASCII)
    if not m:
        return RedirectResponse("/", status_code=303, headers=NOSTORE)
    if (modelreq.signin() or request.cookies.get(MR_COOKIE)) and not xauth.user(request):
        return RedirectResponse(xauth.login_url("/models/request?at=" + at), status_code=303, headers=NOSTORE)
    lng, lat = m.groups()
    return RedirectResponse(f"/?explore=p:{lat},{lng}&mr=1#map=18/{lat}/{lng}", status_code=303, headers=NOSTORE)


@app.get("/api/models/requests")
async def models_mine(request: Request):
    who, _ = _mr_who(request)
    return await _mr_call(lambda: {"items": modelreq.mine(who) if who else [], "email": who if modelreq.signin() else None})


@app.post("/api/models/requests")
async def models_create(request: Request):
    _same_origin(request)
    who, token = _mr_who(request, make=True)
    body = await _mr_body(request)
    u = xauth.user(request)
    free = bool(u and ask.is_admin(u["email"]))          # Guy asks as much as he likes (2026-12-25), once signed in
    r = await _mr_call(lambda: dict(zip(("item", "joined"), modelreq.create(who, client_ip(request), body, free))))
    if r.status_code == 429 and request.cookies.get(MR_COOKIE):          # an admin's browser whose sign-in ran out
        r = JSONResponse({"error": "המגבלה לא חלה על מנהל האתר, אבל הכניסה שלך פגה.", "signin": True}, status_code=429, headers=NOSTORE)
    if token and r.status_code == 200:
        r.set_cookie(MR_WHO, token, max_age=365 * 86400, httponly=True, samesite="lax", path="/api/models",
                     secure=request.url.scheme == "https" or bool(os.environ.get("XHOSTD_HOSTNAME")))
    return r


@app.post("/api/models/requests/{rid}/cancel")
async def models_cancel(rid: str, request: Request):
    _same_origin(request)
    who, _ = _mr_who(request)
    await _mr_body(request)
    return await _mr_call(lambda: {"ok": modelreq.cancel(who, rid) is None})


# ---- mistakes that visitors report, and orders to model a bridge by its plan (server/reports.py) ----
RP_WHO = "omap_rp"           # who sent, as MR_WHO


@app.get("/api/reports")
async def reports_mine(request: Request):
    who = modelreq.anon(request.cookies.get(RP_WHO))
    return await _mr_call(lambda: {"items": reports.mine(who) if who else []})


@app.post("/api/reports")
async def reports_create(request: Request):
    _same_origin(request)
    who, token = modelreq.anon(request.cookies.get(RP_WHO)), None
    if not who:
        token = secrets.token_urlsafe(24)
        who = modelreq.anon(token)
    body = await _mr_body(request, 12000)
    u = xauth.user(request)
    r = await _mr_call(lambda: dict(zip(("item", "joined"), reports.create(who, client_ip(request), body, bool(u and ask.is_admin(u["email"]))))))
    if token and r.status_code == 200:
        r.set_cookie(RP_WHO, token, max_age=365 * 86400, httponly=True, samesite="lax", path="/api/reports",
                     secure=request.url.scheme == "https" or bool(os.environ.get("XHOSTD_HOSTNAME")))
    return r


@app.post("/api/reports/{rid}/cancel")
async def reports_cancel(rid: str, request: Request):
    _same_origin(request)
    who = modelreq.anon(request.cookies.get(RP_WHO))
    if not who:
        raise HTTPException(404)
    await _mr_body(request)
    return await _mr_call(lambda: {"ok": reports.cancel(who, rid) is None})


@app.get("/api/admin/reports")
async def reports_admin(request: Request):
    _mr_user(request, admin=True)
    return await _mr_call(reports.everything)


@app.post("/api/admin/reports/{rid}")
async def reports_decide(rid: str, request: Request):
    _same_origin(request)
    _mr_user(request, admin=True)
    return await _mr_call(reports.decide, rid, await _mr_body(request))


@app.post("/api/admin/reports/{rid}/delete")
async def reports_delete(rid: str, request: Request):
    _same_origin(request)
    _mr_user(request, admin=True)
    await _mr_body(request)
    return await _mr_call(lambda: {"ok": reports.remove(rid) is None})


@app.get("/admin/models")
def models_admin():
    return RedirectResponse("/admin#models", status_code=303, headers=NOSTORE)


@app.get("/admin")
def admin_page(request: Request):
    """Guy's panel: requests for building models, and who may see the closed tools (server/access.py)."""
    u = xauth.user(request)
    if not u:
        return RedirectResponse(xauth.login_url("/admin"), status_code=303, headers=NOSTORE)
    if not ask.is_admin(u["email"]):
        r = HTMLResponse(mcp.page("אין הרשאה", "<h1>אין הרשאה לעמוד הזה</h1><p>העמוד פתוח רק למנהל האתר. "
                                  f"<a href=\"{escape(xauth.logout_url('/admin'), quote=True)}\">כניסה בחשבון אחר</a> "
                                  "או <a href=\"/\">חזרה למפה</a>.</p>"), status_code=403, headers=NOSTORE)
        r.delete_cookie(MR_COOKIE, path="/")
        return r
    r = FileResponse(os.path.join(BASE, "server", "admin.html"), media_type="text/html; charset=utf-8", headers=NOSTORE)
    r.set_cookie(MR_COOKIE, "1", max_age=180 * 86400, samesite="lax", path="/",
                 secure=request.url.scheme == "https" or bool(os.environ.get("XHOSTD_HOSTNAME")))
    return r


@app.get("/api/admin/access/{name}")
async def access_view(name: str, request: Request):
    _mr_user(request, admin=True)
    return await _mr_call(access.view, name)


@app.post("/api/admin/access/{name}")
async def access_change(name: str, request: Request):
    _same_origin(request)
    _mr_user(request, admin=True)
    return await _mr_call(access.change, name, await _mr_body(request, 40000))


@app.get("/api/admin/models")
async def models_admin_list(request: Request):
    _mr_user(request, admin=True)
    return await _mr_call(modelreq.everything)


@app.post("/api/admin/models/{rid}")
async def models_admin_decide(rid: str, request: Request):
    _same_origin(request)
    _mr_user(request, admin=True)
    return await _mr_call(modelreq.decide, rid, await _mr_body(request))


@app.post("/api/admin/models/{rid}/delete")
async def models_admin_delete(rid: str, request: Request):
    _same_origin(request)
    _mr_user(request, admin=True)
    await _mr_body(request)
    return await _mr_call(lambda: {"ok": modelreq.remove(rid) is None})


# building a model from the drawing, on Guy's screen (server/modelgen.py)
@app.get("/api/building-models")
def building_models():
    return JSONResponse({"m": modelreq.models()}, headers={"Cache-Control": "public, max-age=60"})


@app.get("/api/admin/model-budget")
async def model_budget(request: Request):
    _mr_user(request, admin=True)
    return await _mr_call(modelgen.budget)


@app.get("/api/admin/models/{rid}/work")
async def model_work(rid: str, request: Request):
    _mr_user(request, admin=True)
    # the job is read first: it ends only after its draft is written
    return await _mr_call(lambda: (modelreq.one(rid), {"job": modeljobs.view(rid), **modelgen.view(rid)})[1])


@app.get("/api/admin/models/{rid}/sheets")
async def model_sheets(rid: str, request: Request):
    _mr_user(request, admin=True)
    return await _mr_call(lambda: (modelreq.one(rid), modeljobs.sheets(rid))[1])


@app.post("/api/admin/models/{rid}/{what}")
async def model_step(rid: str, what: str, request: Request):
    _same_origin(request)
    _mr_user(request, admin=True)
    fn = {"build": modelgen.start, "adjust": modelgen.adjust, "publish": modelgen.publish,
          "worker": modeljobs.ask, "marks": modeljobs.mark, "worker-stop": lambda r, _: modeljobs.stop(r)}.get(what)
    if not fn:
        raise HTTPException(404)
    return await _mr_call(fn, rid, await _mr_body(request, {"build": 20_000_000, "worker": 40000}.get(what, 8000)))


@app.post("/api/admin/model-remove/{mid}")
async def model_remove(mid: str, request: Request):
    _same_origin(request)
    _mr_user(request, admin=True)
    await _mr_body(request)
    return await _mr_call(lambda: {"ok": modelgen.unpublish(mid) is None})


@app.get("/about")
def about():
    return FileResponse(os.path.join(BASE, "static", "about.html"), headers={"Cache-Control": "no-cache"})


@app.get("/help")
def help_page():
    return FileResponse(os.path.join(BASE, "static", "help.html"), headers={"Cache-Control": "no-cache"})


@app.get("/feedback")
def feedback_page():
    # records live in OVER (product omap or both); feedback.py caches them a few minutes
    with open(os.path.join(BASE, "static", "feedback.html"), encoding="utf-8") as f:
        page = feedback.render(f.read())
    return Response(page, media_type="text/html; charset=utf-8", headers={"Cache-Control": "no-cache"})


def _landing(slug):
    def page():
        return Response(landing.render(slug), media_type="text/html; charset=utf-8", headers={"Cache-Control": "no-cache"})
    page.__name__ = f"landing_{slug}"
    return page


for _slug in landing.PAGES:
    app.get("/" + _slug)(_landing(_slug))


def _moved(request: Request):
    q = request.url.query
    return Response(status_code=301, headers={"Location": MOVED[request.url.path] + (f"?{q}" if q else ""), "Cache-Control": "public, max-age=86400"})


for _p in MOVED:
    app.add_api_route(_p, _moved, methods=["GET", "HEAD"], include_in_schema=False)


@app.get("/robots.txt")
def robots():
    # pages and the map may be indexed; the API, tiles and downloads are not pages
    body = ("User-agent: *\n"
            "Disallow: /api/\nDisallow: /dem/\nDisallow: /ortho/\nDisallow: /trails/\n"
            "Disallow: /radar/\nDisallow: /download/\nDisallow: /tiles/\nDisallow: /upload/\n"
            "Disallow: /embed\nDisallow: /analysis\nDisallow: /mcp\nDisallow: /p53\nDisallow: /models/\nDisallow: /admin\n")
    return Response(content=body, media_type="text/plain", headers={"Cache-Control": "public, max-age=86400"})


@app.get("/favicon.ico")
def favicon():
    # for clients that ask the root path without reading the page's <link>
    return FileResponse(os.path.join(BASE, "static", "icons", "favicon.ico"),
                        headers={"Cache-Control": "public, max-age=86400"})


@app.get("/api/weather/stations")
def weather_stations(ims: int = 0):
    # refreshed every 20 minutes on the server; let browsers and proxies keep it 5.
    # ims=1 (the embedded map): the IMS stations only, never the Netatmo ones
    d = weather.stations()
    if ims:
        d = {k: d[k] for k in ("ti", "i") if k in d}
    return Response(json.dumps(d, separators=(",", ":")), media_type="application/json",
                    headers={"Cache-Control": "public, max-age=300"})


@app.get("/api/weather/agro/{tag}")
def weather_agro(tag: str):
    # one Ministry of Agriculture station's latest reading, for its card (server/weather.py)
    if not re.fullmatch(r"[A-Za-z0-9_]{1,16}", tag):
        return JSONResponse({"error": "bad tag"}, status_code=400)
    try:
        d = weather.agro_station(tag)
    except Exception:
        return JSONResponse({"error": "source"}, status_code=502)
    if d is None:
        return JSONResponse({"error": "unknown"}, status_code=404)
    return JSONResponse(d, headers={"Cache-Control": "public, max-age=60"})


@app.get("/api/weather/status")
def weather_status():
    return weather.status()


# Live aircraft (server/aircraft.py): the browser polls this while the aircraft tool is open;
# upstream is asked at most every 12 s, and much less when the daily quota is short.
# Fields of each row in "a": hex, callsign, lon, lat, alt_baro (ft, 0 on the ground), alt_geom (ft),
# gs (kt), track (deg), vertical rate (ft/min), type, registration, squawk, category,
# position age (s, at t), on ground, emergency, military, mlat ("m") / tis-b ("t").
@app.get("/api/aircraft")
def aircraft_now():
    return Response(json.dumps(aircraft.snapshot(), separators=(",", ":")), media_type="application/json",
                    headers={"Cache-Control": "no-store"})


@app.get("/api/aircraft/trail/{hex_}")
def aircraft_trail(hex_: str):
    if not re.fullmatch(r"~?[0-9a-fA-F]{6}", hex_):
        raise HTTPException(404)
    return Response(json.dumps({"p": aircraft.trail(hex_)}, separators=(",", ":")), media_type="application/json",
                    headers={"Cache-Control": "no-store"})


# Recorded snapshots (server/aircraft.py), for replaying another time: t0, t1 in ms, up to 3 h
@app.get("/api/aircraft/history")
def aircraft_history(t0: int, t1: int):
    if t1 < t0:
        raise HTTPException(400)
    past = t1 < time.time() * 1000 - 3600 * 1000
    return Response(json.dumps(aircraft.history(t0, t1), separators=(",", ":")), media_type="application/json",
                    headers={"Cache-Control": "public, max-age=86400" if past else "no-store"})


# One aircraft's recorded path (server/aircraft.py track): t0, t1 in ms, up to 26 h, split into appearances
@app.get("/api/aircraft/track/{hex_}")
def aircraft_track(hex_: str, t0: int, t1: int):
    if not re.fullmatch(r"~?[0-9a-fA-F]{6}", hex_) or t1 < t0:
        raise HTTPException(404 if t1 >= t0 else 400)
    past = t1 < time.time() * 1000 - 3600 * 1000
    return Response(json.dumps(aircraft.track(hex_, t0, t1), separators=(",", ":")), media_type="application/json",
                    headers={"Cache-Control": "public, max-age=86400" if past else "no-store"})


# Search the recorded hours (server/aircraft.py find) for a callsign, registration or ICAO address:
# t0, t1 in ms, up to 9 days (default the last 7). A registration the recordings lack is also
# looked up in the registry (server/acdb.py), so its ICAO address is found too.
@app.get("/api/aircraft/find")
def aircraft_find(q: str, t0: int = 0, t1: int = 0):
    q = q.strip()[:20]
    if not re.fullmatch(r"~?[A-Za-z0-9][A-Za-z0-9 \-]{1,19}", q):
        raise HTTPException(400)
    now = int(time.time() * 1000)
    t1 = t1 or now
    t0 = t0 or t1 - 7 * 24 * 3600 * 1000
    d = aircraft.find(q, t0, t1, acdb.hex_of_reg(q))
    for e in d["a"]:
        if not e["r"] or not e["t"]:
            rr = acdb.reg_of(e["hex"])
            if rr:
                e["r"] = e["r"] or rr[0] or ""
                e["t"] = e["t"] or rr[1] or ""
    return Response(json.dumps(d, separators=(",", ":"), ensure_ascii=False), media_type="application/json",
                    headers={"Cache-Control": "no-store"})


# Registry details of one aircraft (server/acdb.py, Mictronics aircraft database, ODC-By):
# registration, type, type name, military flag, and the airline of the callsign `cs`
@app.get("/api/aircraft/info/{hex_}")
def aircraft_info(hex_: str, cs: str = ""):
    if not re.fullmatch(r"~?[0-9a-fA-F]{6}", hex_) or len(cs) > 8:
        raise HTTPException(404)
    d = acdb.info("" if hex_.startswith("~") else hex_, cs)   # a ~ address is not ICAO: only the airline
    if d is None:
        return Response(json.dumps({"ready": False, **acdb.status()}), media_type="application/json", headers={"Cache-Control": "no-store"})
    return Response(json.dumps(d, separators=(",", ":")), media_type="application/json",
                    headers={"Cache-Control": "public, max-age=86400"})


@app.get("/api/aircraft/range")
def aircraft_range():
    return Response(json.dumps(aircraft.history_range()), media_type="application/json", headers={"Cache-Control": "no-store"})


@app.get("/api/aircraft/status")
def aircraft_status():
    return aircraft.status()


# Road and rail tunnels with an estimated height (server/tunnels.py, static/js/tunnels.js).
def _osm_list(request, b):
    """b: the list, packed once when it was made (packing the bridges anew took 0.3 s a visit)."""
    if b is None:      # not read yet, or OVER has no such table yet: the page asks again later
        return JSONResponse({"ready": False, "t": []}, headers={"Cache-Control": "no-store"})
    tag = f'W/"{hashlib.sha256(b).hexdigest()[:20]}"'
    h = {"Cache-Control": "public, max-age=3600", "ETag": tag, "Vary": "Accept-Encoding"}
    if tag in request.headers.get("if-none-match", ""):
        return Response(status_code=304, headers=h)
    if "gzip" in request.headers.get("accept-encoding", ""):
        return Response(b, media_type="application/json", headers={**h, "Content-Encoding": "gzip"})
    return Response(gzip.decompress(b), media_type="application/json", headers=h)


@app.get("/api/tunnels")
def tunnels_all(request: Request):
    return _osm_list(request, tunnels.body())


# Road and rail bridges, the same way (server/bridges.py, static/js/bridges.js).
@app.get("/api/bridges")
def bridges_all(request: Request):
    return _osm_list(request, bridges.body())


# Railways under construction (server/rails.py, static/js/rails.js).
@app.get("/api/rails")
def rails_all(request: Request):
    return _osm_list(request, rails.body())


@app.get("/api/bridges/elements")
def bridges_elements(request: Request):
    return _osm_list(request, bridgefull.body())


# Underground stations, from plans (server/stations.py, static/js/stations.js).
@app.get("/api/stations")
def stations_all(request: Request):
    return _osm_list(request, stations.body())


# Railway tunnels that a plan lays and that are not built yet (server/railplan.py), drawn by static/js/tunnels.js.
@app.get("/api/rail-plan")
def rail_plan(request: Request):
    return _osm_list(request, railplan.body())


# IMS rain radar (server/radar.py): the frame list (every 5 minutes, about 2 hours back) and
# the frames themselves, which IMS serves without CORS. "f": [[key, unix], ...] oldest first,
# "b": the image's west, south, east, north, "c": the mm/h colour bar [[from, colour], ...].
@app.get("/api/radar/frames")
def radar_frames():
    return Response(json.dumps(radar.frames(), separators=(",", ":")), media_type="application/json",
                    headers={"Cache-Control": "public, max-age=60"})


@app.get("/radar/{key}.png")
def radar_frame(key: str):
    b = radar.frame(key)
    if b is None:
        raise HTTPException(404)
    # a frame's time is in its name and it does not change; it drops out of the list after 2 hours
    return Response(b, media_type="image/png", headers={"Cache-Control": "public, max-age=86400"})


@app.get("/api/radar/status")
def radar_status():
    return radar.status()


@app.get("/api/tagit/status")
def tagit_status():
    # whether the TAG-IT key works (server/tagit.py); the key itself never leaves the server
    return tagit.status()


@app.get("/api/tagit/tob.geojson")
async def tagit_tob():
    # planning and building decisions placed on the map (plugin tagit-tob; server/tagit.py)
    d = await run_in_threadpool(tagit.tob_geojson)
    return Response(json.dumps(d, ensure_ascii=False, separators=(",", ":")), media_type="application/geo+json",
                    headers={"Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*"})



@app.get("/api/tagit/s/{slug}.geojson")
async def tagit_scope(slug: str):
    # one legal scope's documents placed by the places they name (plugins tagit-<slug>; server/tagit.py)
    d = await run_in_threadpool(tagit.scope_geojson, slug)
    if d is None:
        return Response("unknown scope", status_code=404)
    cc = "no-store" if not d.get("features") and d.get("meta", {}).get("building") else "public, max-age=3600"
    return Response(json.dumps(d, ensure_ascii=False, separators=(",", ":")), media_type="application/geo+json",
                    headers={"Cache-Control": cc, "Access-Control-Allow-Origin": "*"})

# the page a reader sees when a decision's file cannot be opened (Hebrew, RTL, the site's colours)
_TAGIT_ERR = {
    403: ("TAG-IT לא מאפשר לפתוח את המסמך הזה", "ייתכן שהמסמך הוסר מהפרסום. אפשר לנסות שוב מאוחר יותר."),
    404: ("המסמך לא נמצא", "ייתכן שהקישור ישן או שהמסמך הוסר מ-TAG-IT."),
    410: ("הקובץ כבר לא נשמר ב-TAG-IT", "פרטי ההחלטה עדיין מופיעים בכרטיס שעל המפה."),
    429: ("נפתחו הרבה מסמכים בזמן קצר", "כדי לא להעמיס על TAG-IT יש מגבלה על מספר המסמכים שנפתחים. נסו שוב בעוד דקה."),
    503: ("פתיחת מסמכים לא מוגדרת כרגע", "נסו שוב מאוחר יותר."),
}
_TAGIT_DOWN = ("פסק הדין לא זמין כרגע", "המסמכים נשמרים אצל TAG-IT, והשרת שלהם לא עונה כרגע. זו בדרך כלל תקלה זמנית: נסו שוב בעוד כמה דקות.")


def _tagit_error_page(status):
    import html as _h
    title, text = _TAGIT_ERR.get(status, _TAGIT_DOWN)
    retry = status not in (404, 410)
    btn = '<button onclick="location.reload()">ניסיון חוזר</button>' if retry else ""
    return f"""<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>{_h.escape(title)} | מפה לעם</title><link rel="icon" href="/static/icons/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/static/css/fonts.css"><style>
body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#F6F6F6;color:#111827;
  font-family:"Rubik",system-ui,"Segoe UI","Noto Sans Hebrew",Arial,sans-serif;line-height:1.65}}
main{{background:#fff;border:1px solid #E5E7EB;border-radius:16px;padding:28px 30px;max-width:440px;margin:20px}}
h1{{font-size:21px;margin:0 0 8px;color:#044E66}} p{{margin:0 0 20px;color:#464F5E}}
.row{{display:flex;gap:10px;flex-wrap:wrap}}
button,a{{font:inherit;font-weight:600;border-radius:10px;padding:8px 16px;cursor:pointer;text-decoration:none}}
button{{background:#065B76;color:#fff;border:0}} a{{background:#E8F5F9;color:#065B76}}
</style></head><body><main><h1>{_h.escape(title)}</h1><p>{_h.escape(text)}</p>
<div class="row">{btn}<a href="https://omap.org.il/">חזרה למפה</a></div></main></body></html>"""


def client_ip(request):
    # the address the xhostd proxy saw: the right-most X-Forwarded-For entry (the proxy appends
    # it), never the left-most, which the client may write itself (security review M2)
    # every line of the header: a client may send one of its own beside the proxy's
    xff = [p.strip() for p in ",".join(request.headers.getlist("x-forwarded-for")).split(",") if p.strip()]
    return xff[-1] if xff else (request.client.host if request.client else "")


@app.get("/api/tagit/file/{doc_id}")
def tagit_file(doc_id: int, request: Request):
    # the original file of one TAG-IT document: a redirect to a signed link that opens it
    # with no key or sign-in for 15 minutes (server/tagit.py file_link); never cached.
    # Only documents our layers show, with a per-address and a daily limit (file_guard).
    if doc_id <= 0:
        return Response("bad id", status_code=400)
    try:
        tagit.file_guard(doc_id, client_ip(request))
        url = tagit.file_link(doc_id)
    except tagit.FileError as e:
        return HTMLResponse(_tagit_error_page(e.status), status_code=e.status,
                            headers={"Cache-Control": "no-store", "X-Robots-Tag": "noindex"})
    return RedirectResponse(url, status_code=302, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex"})



# ── analysis workspace and MCP, behind xhostd's sign-in (docs/analysis-workspace-research.md, 9) ──

ANA_LIMITS = {}          # email -> [times], 30 runs a minute and 2,000 a day per person


async def _slotted(who, fn, *args):
    # one running recipe per person and a few at once on the server (analysis.slot, security review H1);
    # a worker thread is taken only once it is this run's turn
    async with analysis.slot(who):
        return await run_in_threadpool(fn, *args)


async def _mcp_one(msg, gid, g, base):
    call = lambda: run_in_threadpool(mcp.handle, msg, gid, g, base, _ana_rate)
    if not mcp.is_run(msg):
        return await call()
    try:
        async with analysis.slot(g.get("email")):
            return await call()
    except analysis.RecipeError as e:
        return mcp.busy(msg, e)


def _ana_rate(email):
    now = time.time()
    xs = [t for t in ANA_LIMITS.get(email, []) if now - t < 86400]
    if len(xs) >= 2000 or sum(1 for t in xs if now - t < 60) >= 30:
        ANA_LIMITS[email] = xs
        return False
    xs.append(now)
    ANA_LIMITS[email] = xs
    return True


def _ana_user(request, api=True):
    u = xauth.user(request)
    if not u:
        if api:
            raise HTTPException(401, {"error": "sign_in", "login": xauth.login_url("/analysis")})
        return None
    if u.get("denied"):
        raise HTTPException(403, {"error": "not_allowed", "email": u["email"]})
    if api and not terms.agreed(u["email"]):
        # the trial notice and the privacy policy are approved on the page first (server/terms.py)
        raise HTTPException(403, {"error": "terms", "url": "/analysis"})
    return u


def _same_origin(request):
    # the cookie rides on every request to us, so a write from another site must be refused
    o = request.headers.get("origin")
    if o and urlsplit(o).hostname != xauth.host_of(request):
        raise HTTPException(403, "cross-site request")


NOSTORE = {"Cache-Control": "no-store"}


def _ana_meta(request):
    """Link preview tags for /analysis: the recipe named in ?r= gives the title and description,
    so a shared analysis link shows what it is even though the page itself needs sign-in."""
    q = request.url.query
    rec = next((r for r in analysis.RECIPES if r["id"] == request.query_params.get("r")), None)
    if request.query_params.get("r") == "custom":
        rec = {"title": "ניתוח משלכם", "about": "ניתוח שנבנה שלב אחר שלב, בלי קוד: מקור, סינון, קיבוץ וספירה, חיבור ויחס, עם טבלה, גרף ומפה."}
    title = f"{rec['title']} | ניתוח נתונים, מפה לעם" if rec else "ניתוח נתונים | מפה לעם"
    desc = rec["about"] if rec else ("ניתוחים מוכנים על מסגרות רווחה, בתי ספר ופסקי דין: לפי יישוב, באזור שמציירים על המפה "
                                     "או בתוך שכבה מקובץ משלכם, עם טבלה, גרף ומפה. דרושה כניסה בחשבון Google.")
    url = f"https://{CANONICAL}/analysis" + (f"?{q}" if q else "")
    e = lambda t: escape(t, quote=True)
    tags = (f'<meta name="description" content="{e(desc)}">\n'
            f'<meta property="og:site_name" content="מפה לעם">\n<meta property="og:title" content="{e(title)}">\n'
            f'<meta property="og:description" content="{e(desc)}">\n<meta property="og:locale" content="he_IL">\n'
            f'<meta property="og:type" content="website">\n<meta property="og:url" content="{e(url)}">\n'
            f'<meta property="og:image" content="https://{CANONICAL}/static/og/analysis.jpg">\n'
            '<meta property="og:image:type" content="image/jpeg">\n<meta property="og:image:width" content="1200">\n'
            '<meta property="og:image:height" content="630">\n<meta name="twitter:card" content="summary_large_image">\n')
    return title, desc, tags


@app.get("/analysis")
def analysis_page(request: Request):
    u = xauth.user(request)
    title, desc, tags = _ana_meta(request)
    back = "/analysis" + (f"?{request.url.query}" if request.url.query else "")
    if not u:
        # a page, not a 303, so link previews (WhatsApp, X, Facebook) read the tags; people read the
        # trial notice and approve the privacy policy here, then go on to the sign-in (server/terms.py)
        return Response(terms.gate_page(title, desc, tags, back), media_type="text/html; charset=utf-8", headers=NOSTORE)
    if u.get("denied"):
        return HTMLResponse(mcp.page("אין הרשאה", f"<h1>אין עדיין הרשאה לניתוח</h1><p>נכנסתם בתור <b>{escape(u['email'])}</b>, "
                                     f"והכתובת הזו לא ברשימת המורשים. <a href=\"{xauth.logout_url('/analysis')}\">כניסה בחשבון אחר</a></p>"),
                            status_code=403, headers=NOSTORE)
    if not terms.agreed(u["email"]):
        if request.cookies.get(terms.COOKIE) == terms.VERSION:
            terms.record(u["email"])                 # approved just before the sign-in
        else:
            return Response(terms.gate_page(title, desc, tags, back, u["email"]), media_type="text/html; charset=utf-8", headers=NOSTORE)
    with open(os.path.join(BASE, "static", "analysis.html"), encoding="utf-8") as fh:
        html = fh.read()
    v = asset_version()
    html = re.sub(r'(src|href)="/static/(js|css)/([\w.-]+\.(?:js|css))"', lambda m: f'{m[1]}="/v/{v}/{m[2]}/{m[3]}"', html)
    html = html.replace("<!-- meta -->", tags.strip())
    return Response(html, media_type="text/html; charset=utf-8", headers=NOSTORE)


@app.post("/analysis/agree")
async def analysis_agree(request: Request):
    """The approval of the analysis privacy policy and trial notice (server/terms.py): written down
    for a signed-in person, else carried through the sign-in in a short-lived cookie."""
    _same_origin(request)
    form = dict(urllib.parse.parse_qsl((await request.body()).decode("utf-8", "replace")))
    back = terms.safe_back(form.get("back"))
    if form.get("privacy") != "1":
        return HTMLResponse(mcp.page("נדרש אישור", '<h1>נדרש אישור</h1><p>כדי להמשיך צריך לסמן שקראתם את מדיניות הפרטיות '
                                     f'והסכמתם לה. <a href="{escape(back, quote=True)}">חזרה</a></p>'), status_code=400, headers=NOSTORE)
    u = xauth.user(request)
    if u and not u.get("denied"):
        terms.record(u["email"])
        return RedirectResponse(back, status_code=303, headers=NOSTORE)
    r = RedirectResponse(xauth.login_url(back), status_code=303, headers=NOSTORE)
    r.set_cookie(terms.COOKIE, terms.VERSION, max_age=3600, httponly=True, samesite="lax",
                 secure=request.url.scheme == "https" or bool(os.environ.get("XHOSTD_HOSTNAME")), path="/analysis")
    return r


@app.get("/analysis/privacy")
def analysis_privacy():
    return HTMLResponse(terms.privacy_page(), headers={"Cache-Control": "no-cache"})


@app.get("/api/analysis/me")
def analysis_me(request: Request):
    u = _ana_user(request)
    return JSONResponse({"email": u["email"], "name": u.get("name"), "logout": xauth.logout_url("/"),
                         "mcp": mcp.origin(request) + "/mcp", "grants": mcp.my_grants(u["email"]),
                         "ask": {"on": ask.enabled(), "admin": ask.is_admin(u["email"]), **ask.account(u["email"])}}, headers=NOSTORE)


@app.get("/api/analysis/catalog")
def analysis_catalog(request: Request):
    _ana_user(request)
    return JSONResponse({"sources": analysis.describe_sources(),
                         "recipes": [{k: r[k] for k in ("id", "title", "about", "params", "show", "area") if k in r} for r in analysis.RECIPES]}, headers=NOSTORE)


@app.post("/api/analysis/run")
async def analysis_run(request: Request):
    _same_origin(request)
    u = _ana_user(request)
    if not _ana_rate(u["email"]):
        raise HTTPException(429, "יותר מדי הרצות. נסו שוב בעוד דקה.")
    raw = await request.body()
    if len(raw) > 200_000:
        raise HTTPException(413, "המתכון גדול מדי")
    try:
        body = json.loads(raw or b"{}")
    except ValueError:
        raise HTTPException(400, "JSON לא תקין")
    area = None
    if isinstance(body.get("bbox"), list):
        area = {"bbox": body["bbox"]}
    elif isinstance(body.get("polygon"), list):
        area = {"polygon": body["polygon"]}
    try:
        if body.get("recipe_id"):
            out = await _slotted(u["email"], analysis.run_recipe, str(body["recipe_id"]), body.get("params") or {}, area)
            steps, hint = out["recipe"].get("steps"), out["recipe"].get("show")
        else:
            rec = body.get("recipe") or {}
            if area and isinstance(rec, dict) and isinstance(rec.get("steps"), list) and rec["steps"]:
                rec = dict(rec, steps=[rec["steps"][0], dict(area, op="within"), *rec["steps"][1:]])
            out = await _slotted(u["email"], analysis.run, rec)
            steps, hint = rec.get("steps"), rec.get("show")
        if not out.get("styled"):
            # colour, size and scale, town areas and the grey rest (analysis.present)
            out = await run_in_threadpool(analysis.present, out, steps, hint)
    except analysis.Loading as e:
        # an OVER table is being read in the background (server/overtab.py): the page asks again
        return JSONResponse({"loading": True, "detail": str(e), "read": e.read, "total": e.total,
                             "layers": e.layers, "why": e.why}, status_code=202, headers=NOSTORE)
    except analysis.RecipeError as e:
        raise HTTPException(400, str(e))
    return JSONResponse(out, headers=NOSTORE)


@app.post("/api/analysis/context")
async def analysis_context(request: Request):
    # the rows a none / any step left out, drawn grey under the result (analysis.context); the page
    # asks for it after the result is shown, since at OVER it is a second query
    _same_origin(request)
    u = _ana_user(request)
    if not _ana_rate(u["email"]):
        raise HTTPException(429, "יותר מדי הרצות. נסו שוב בעוד דקה.")
    raw = await request.body()
    if len(raw) > 200_000:
        raise HTTPException(413, "המתכון גדול מדי")
    try:
        body = json.loads(raw or b"{}")
    except ValueError:
        raise HTTPException(400, "JSON לא תקין")
    rec = body.get("recipe") or {}
    area = {"bbox": body["bbox"]} if isinstance(body.get("bbox"), list) else {"polygon": body["polygon"]} if isinstance(body.get("polygon"), list) else None
    if area and isinstance(rec, dict) and isinstance(rec.get("steps"), list) and rec["steps"]:
        rec = dict(rec, steps=[rec["steps"][0], dict(area, op="within"), *rec["steps"][1:]])
    try:
        analysis.validate(rec)
        out = await _slotted(u["email"], analysis.context, rec)
    except analysis.Loading as e:
        return JSONResponse({"loading": True, "detail": str(e)}, status_code=202, headers=NOSTORE)
    except analysis.RecipeError as e:
        raise HTTPException(400, str(e))
    return JSONResponse(out, headers=NOSTORE)


@app.post("/api/analysis/points")
async def analysis_points(request: Request):
    # a source's points within a bbox, for counting inside the viewer's own file in the browser
    _same_origin(request)
    u = _ana_user(request)
    if not _ana_rate(u["email"]):
        raise HTTPException(429, "יותר מדי הרצות. נסו שוב בעוד דקה.")
    try:
        body = json.loads(await request.body() or b"{}")
        b = body.get("bbox")
        if not (isinstance(b, list) and len(b) == 4 and all(isinstance(x, (int, float)) for x in b)):
            raise analysis.RecipeError("bbox הוא [מערב, דרום, מזרח, צפון]")
        out = await run_in_threadpool(analysis.points, str(body.get("source")), b, body.get("where"))
    except (ValueError, analysis.RecipeError) as e:
        raise HTTPException(400, str(e))
    return JSONResponse(out, headers=NOSTORE)


@app.get("/api/analysis/over/search")
async def analysis_over_search(request: Request, q: str = ""):
    # OVER layers by words in their title or source, for the recipe "שכבה מגרסאות לעם"
    _ana_user(request)
    try:
        out = await run_in_threadpool(overtab.search, q[:100], 25)
    except overtab.OverError as e:
        raise HTTPException(503, str(e))
    return JSONResponse({"layers": out, "max_rows": overtab.MAX_ROWS}, headers=NOSTORE)


@app.get("/api/analysis/status")
async def analysis_status():
    """Public and harmless: whether OVER's analysis engine accepts our key (no data, no key, 10 min cache)."""
    return JSONResponse(await run_in_threadpool(overtab.status), headers=NOSTORE)


@app.get("/api/analysis/over/fields")
async def analysis_over_fields(request: Request, t: str = ""):
    u = _ana_user(request)
    if not _ana_rate(u["email"]):
        raise HTTPException(429, "יותר מדי הרצות. נסו שוב בעוד דקה.")
    try:
        out = await run_in_threadpool(overtab.describe, t)
    except overtab.Loading as e:
        return JSONResponse({"loading": True, "detail": str(e), "read": e.read, "total": e.total}, status_code=202, headers=NOSTORE)
    except overtab.OverError as e:
        raise HTTPException(400, str(e))
    return JSONResponse(out, headers=NOSTORE)


@app.post("/api/analysis/ask")
async def analysis_ask(request: Request):
    """A question in plain words -> an editable recipe (server/ask.py), within the person's budget."""
    _same_origin(request)
    u = _ana_user(request)
    if not _ana_rate(u["email"]):
        raise HTTPException(429, "יותר מדי בקשות. נסו שוב בעוד דקה.")
    try:
        body = json.loads(await request.body() or b"{}")
    except ValueError:
        raise HTTPException(400, "JSON לא תקין")
    try:
        # prev: the analysis on the page when the question refines it ({"title", "steps"}, checked in ask._prev)
        jid = ask.start(u["email"], body.get("q"), prev=body.get("prev") if isinstance(body, dict) else None)
    except ask.AskError as e:
        raise HTTPException(400, str(e))
    return JSONResponse({"job": jid}, status_code=202, headers=NOSTORE)


@app.get("/api/analysis/ask/job/{jid}")
def analysis_ask_job(jid: str, request: Request):
    # the page asks every couple of seconds until the question is done
    u = _ana_user(request)
    j = ask.job(u["email"], jid)
    if j is None:
        raise HTTPException(404, "השאלה לא נמצאה. נסו שוב.")
    return JSONResponse(j, headers=NOSTORE)


@app.get("/api/analysis/ask/admin")
def analysis_ask_admin(request: Request):
    u = _ana_user(request)
    if not ask.is_admin(u["email"]):
        raise HTTPException(403, "רק למנהלים")
    return JSONResponse({"users": ask.users(), "default": ask.default_limit(), "on": ask.enabled()}, headers=NOSTORE)


@app.post("/api/analysis/ask/admin")
async def analysis_ask_admin_set(request: Request):
    _same_origin(request)
    u = _ana_user(request)
    if not ask.is_admin(u["email"]):
        raise HTTPException(403, "רק למנהלים")
    try:
        body = json.loads(await request.body() or b"{}")
        lim = body.get("limit")
        out = ask.set_limit(str(body.get("email") or ""), None if lim in (None, "") else float(lim))
    except (ValueError, TypeError) as e:
        raise HTTPException(400, str(e) or "ערך לא תקין")
    return JSONResponse(out, headers=NOSTORE)


def _ask_admin(request):
    u = _ana_user(request)
    if not ask.is_admin(u["email"]):
        raise HTTPException(403, "רק למנהלים")
    return u


@app.get("/api/analysis/ask/bench")
def analysis_ask_bench(request: Request, run: str = ""):
    """The benchmark of free questions (server/ask_bench.py): its questions and the last run, admins only."""
    _ask_admin(request)
    return JSONResponse({"cases": ask_bench.cases(), "run": ask_bench.status(run or None), "on": ask.enabled()}, headers=NOSTORE)


@app.post("/api/analysis/ask/bench")
async def analysis_ask_bench_start(request: Request):
    _same_origin(request)
    _ask_admin(request)
    if not ask.enabled():
        raise HTTPException(400, "אין מפתח למודל")
    try:
        body = json.loads(await request.body() or b"{}")
    except ValueError:
        body = {}
    only = [str(x) for x in (body.get("only") or [])][:50] or None
    try:
        rid = ask_bench.start(only)
    except ask.AskError as e:
        raise HTTPException(409, str(e))
    return JSONResponse({"run": rid}, status_code=202, headers=NOSTORE)


@app.post("/api/analysis/grants/{gid}/delete")
def analysis_grant_drop(gid: str, request: Request):
    _same_origin(request)
    u = _ana_user(request)
    return {"ok": mcp.drop_grant(u["email"], gid)}


# MCP: OAuth discovery, registration, consent, tokens, and the endpoint itself
def _cors(resp):
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    resp.headers["Access-Control-Expose-Headers"] = "WWW-Authenticate, Mcp-Session-Id"
    return resp


@app.get("/.well-known/oauth-protected-resource")
@app.get("/.well-known/oauth-protected-resource/mcp")
def mcp_resource_meta(request: Request):
    return _cors(JSONResponse(mcp.protected_resource(request)))


@app.get("/.well-known/oauth-authorization-server")
@app.get("/.well-known/oauth-authorization-server/mcp")
def mcp_auth_meta(request: Request):
    return _cors(JSONResponse(mcp.auth_server(request)))


@app.options("/{path:path}")
def mcp_preflight(path: str):
    if path.startswith((".well-known/oauth", "mcp")):
        return _cors(Response(status_code=204))
    raise HTTPException(404)


@app.post("/mcp/oauth/register")
async def mcp_register(request: Request):
    try:
        body = json.loads(await request.body() or b"{}")
    except ValueError:
        body = {}
    code, out = mcp.register(body if isinstance(body, dict) else {}, client_ip(request))
    return _cors(JSONResponse(out, status_code=code, headers=NOSTORE))


@app.get("/mcp/oauth/authorize")
def mcp_authorize(request: Request):
    q = dict(request.query_params)
    err = mcp.authorize_check(q)
    if err:
        return HTMLResponse(mcp.page("שגיאה", f"<h1>אי אפשר לחבר</h1><p>{escape(err)}</p>"), status_code=400, headers=NOSTORE)
    u = xauth.user(request)
    if not u:
        return RedirectResponse(xauth.login_url("/mcp/oauth/authorize?" + request.url.query), status_code=303, headers=NOSTORE)
    if u.get("denied"):
        return HTMLResponse(mcp.page("אין הרשאה", f"<h1>אין הרשאה</h1><p>{escape(u['email'])} לא ברשימת המורשים לניתוח.</p>"), status_code=403, headers=NOSTORE)
    # no script at all on the consent page, and no framing (security review M1)
    return HTMLResponse(mcp.consent_page(q, u), headers={**NOSTORE, "Content-Security-Policy":
                        "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'"})


@app.post("/mcp/oauth/authorize")
async def mcp_authorize_post(request: Request):
    _same_origin(request)
    form = dict(urllib.parse.parse_qsl((await request.body()).decode("utf-8", "replace")))
    u = xauth.user(request)
    if form.get("ok") == "1":
        if form.get("terms") != "1":
            return HTMLResponse(mcp.page("נדרש אישור", "<h1>נדרש אישור</h1><p>כדי לחבר צריך לסמן שקראתם את מדיניות הפרטיות "
                                         "של סביבת הניתוח והסכמתם לה. התחילו את החיבור מחדש מהאפליקציה.</p>"), status_code=400, headers=NOSTORE)
        if u and not u.get("denied"):
            terms.record(u["email"])
    url, err = mcp.consent_answer(form.get("nonce"), form.get("ok") == "1", u if u and not u.get("denied") else None)
    if err:
        return HTMLResponse(mcp.page("שגיאה", f"<h1>אי אפשר לחבר</h1><p>{escape(err)}</p>"), status_code=400, headers=NOSTORE)
    return RedirectResponse(url, status_code=303, headers=NOSTORE)


@app.post("/mcp/oauth/token")
async def mcp_token(request: Request):
    form = dict(urllib.parse.parse_qsl((await request.body()).decode("utf-8", "replace")))
    code, out = mcp.token(form)
    return _cors(JSONResponse(out, status_code=code, headers={"Cache-Control": "no-store", "Pragma": "no-cache"}))


@app.post("/mcp/oauth/revoke")
async def mcp_revoke(request: Request):
    form = dict(urllib.parse.parse_qsl((await request.body()).decode("utf-8", "replace")))
    mcp.revoke_token(form.get("token"))
    return _cors(Response(status_code=200))


def _mcp_unauth(request):
    meta = mcp.origin(request) + "/.well-known/oauth-protected-resource/mcp"
    return _cors(JSONResponse({"error": "invalid_token"}, status_code=401,
                              headers={"WWW-Authenticate": f'Bearer resource_metadata="{meta}"'}))


@app.post("/mcp")
async def mcp_post(request: Request):
    gid, g = mcp.bearer(request)
    if not g:
        return _mcp_unauth(request)
    raw = await request.body()
    if len(raw) > 300_000:
        return _cors(JSONResponse({"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "too large"}}, status_code=413))
    try:
        msg = json.loads(raw)
    except ValueError:
        return _cors(JSONResponse({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}, status_code=400))
    base = mcp.origin(request)
    if isinstance(msg, list):
        out = [a for a in [await _mcp_one(m, gid, g, base) for m in msg[:20]] if a]
    else:
        out = await _mcp_one(msg, gid, g, base)
    if not out:
        return _cors(Response(status_code=202))
    return _cors(JSONResponse(out, headers=NOSTORE))


@app.get("/mcp")
def mcp_get(request: Request):
    gid, g = mcp.bearer(request)
    if not g:
        return _mcp_unauth(request)
    return _cors(Response(status_code=405, headers={"Allow": "POST"}))


@app.get("/api/status/mem")
def mem_status(request: Request):
    # this process's memory (Linux /proc): now and its peak, plus what /tmp holds, which may
    # be RAM in the container; a deploy overlaps two such processes for a short while
    _ops(request)
    out = {}
    try:
        with open("/proc/self/status") as f:
            for line in f:
                k, _, v = line.partition(":")
                if k in ("VmRSS", "VmHWM"):
                    out[k.lower() + "_mb"] = round(int(v.split()[0]) / 1024)
    except OSError:
        pass
    try:
        out["tmp_mb"] = round(sum(e.stat().st_size for e in os.scandir("/tmp") if e.is_file()) / 2**20)
    except OSError:
        pass
    return out


@app.get("/healthz")
def healthz():
    return {"ok": True, "routing": router.status()["state"]}


@app.get("/api/meta")
def meta():
    h = DEM.header()
    return {
        "dem_version": DEM.version,
        "dem_url": f"/dem/{DEM.version}/{{z}}/{{x}}/{{y}}.webp",
        "minzoom": h["min_zoom"], "maxzoom": h["max_zoom"],
        "bounds": [h["min_lon_e7"] / 1e7, h["min_lat_e7"] / 1e7, h["max_lon_e7"] / 1e7, h["max_lat_e7"] / 1e7],
        "routing": router.status(),
        "places": places.status()["state"],
        "ortho2015": _tiles_meta(ORTHO, "ortho", "webp"),
        "trails": _tiles_meta(TRAILS, "trails", "pbf"),
    }


_meta_miss = {}


def _tiles_meta(src, path, ext):
    """URL, zooms and bounds of an optional archive (the 2015 photo, the marked trails), or None
    while it is not there (a miss is remembered for 10 minutes, so page loads do not each ask
    the storage)."""
    if time.time() - _meta_miss.get(path, 0.0) < 600:
        return None
    try:
        h = src.header()
    except Exception:
        _meta_miss[path] = time.time()
        return None
    return {"url": f"/{path}/{src.version}/{{z}}/{{x}}/{{y}}.{ext}",
            "minzoom": h["min_zoom"], "maxzoom": h["max_zoom"],
            "bounds": [h["min_lon_e7"] / 1e7, h["min_lat_e7"] / 1e7, h["max_lon_e7"] / 1e7, h["max_lat_e7"] / 1e7]}


@app.get("/dem/{ver}/{z}/{x}/{y}.webp")
def dem_tile(ver: str, z: int, x: int, y: int):
    data = DEM.get(z, x, y) or SEA_DEM
    return Response(content=data, media_type="image/webp",
                    headers={"Cache-Control": YEAR if ver == DEM.version else "no-cache",
                             "Access-Control-Allow-Origin": "*"})


@app.get("/ortho/{ver}/{z}/{x}/{y}.webp")
def ortho_tile(ver: str, z: int, x: int, y: int):
    try:
        data = ORTHO.get(z, x, y)
    except Exception:
        data = None
    if not data:
        return Response(content=CLEAR_PX, media_type="image/webp",
                        headers={"Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*"})
    return Response(content=data, media_type="image/webp",
                    headers={"Cache-Control": YEAR if ver == ORTHO.version else "no-cache",
                             "Access-Control-Allow-Origin": "*"})


@app.get("/trails/{ver}/{z}/{x}/{y}.pbf")
def trails_tile(ver: str, z: int, x: int, y: int):
    # the archive keeps each tile gzipped; it goes out as it is, with Content-Encoding
    # (the gzip middleware leaves a response that already has one alone)
    try:
        data = TRAILS.get(z, x, y)
    except Exception:
        data = None
    if not data:
        # no trail in this tile: an empty answer MapLibre takes as an empty tile
        return Response(status_code=204, headers={"Cache-Control": "public, max-age=86400",
                                                  "Access-Control-Allow-Origin": "*"})
    return Response(content=data, media_type="application/x-protobuf",
                    headers={"Content-Encoding": "gzip",
                             "Cache-Control": YEAR if ver == TRAILS.version else "no-cache",
                             "Access-Control-Allow-Origin": "*"})


def _pt(s):
    try:
        lng, lat = (float(v) for v in s.split(","))
    except Exception:
        raise HTTPException(400, "bad point, expected lng,lat")
    if not (33.5 < lng < 36.5 and 29.0 < lat < 33.8):
        raise HTTPException(400, "נקודה מחוץ לאזור המפה")
    return lng, lat


# Place search while typing. POST, so the typed text stays out of the address and therefore
# out of access logs and the platform's traffic stats; nothing here logs or keeps it.
# Answers {"ready": false, "r": []} until the index has loaded (the viewer then waits for Enter).
@app.post("/api/places")
async def places_search(request: Request):
    try:
        b = await request.json()
        q = str(b.get("q") or "")[:80]
        lng, lat = float(b.get("lng", 34.9)), float(b.get("lat", 31.9))
        limit = max(1, min(int(b.get("limit", 8)), 20))
    except Exception:
        raise HTTPException(400, "bad request")
    if not (-180 <= lng <= 180 and -90 <= lat <= 90):
        lng, lat = 34.9, 31.9
    r = await run_in_threadpool(places.search, q, lng, lat, limit)   # a few ms of SQLite off the event loop
    return Response(json.dumps({"ready": r is not None, "r": r or []}, ensure_ascii=False),
                    media_type="application/json", headers={"Cache-Control": "no-store"})


@app.get("/api/route")
def route(start: str, end: str, avoid_unpaved: bool = False, climb_weight: float | None = None):
    a, b = _pt(start), _pt(end)
    st = router.status()
    if st["state"] != "ready":
        raise HTTPException(503, "מנוע הניתוב עדיין נטען" if st["state"] == "loading" else "מנוע הניתוב אינו זמין")
    try:
        routes = router.plan(a, b, avoid_unpaved=avoid_unpaved, climb_weight=climb_weight)
    except ValueError as e:
        raise HTTPException(422, str(e))
    if not routes:
        raise HTTPException(404, "לא נמצא מסלול בין הנקודות")
    return {"routes": routes}


# ---- raw PMTiles with Range support (legacy) ----
@app.api_route("/tiles/{name}", methods=["GET", "HEAD"])
def tiles(name: str, request: Request):
    if not NAME_RE.match(name) or not name.endswith(".pmtiles"):
        raise HTTPException(404)
    return serve_object(f"tiles/{name}", request, "application/octet-stream", {"Access-Control-Allow-Origin": "*"})


@app.api_route("/download/{name}", methods=["GET", "HEAD"])
def download(name: str, request: Request):
    if not NAME_RE.match(name) or not name.endswith(".tif"):
        raise HTTPException(404)
    return serve_object(f"downloads/{name}", request, "image/tiff",
                        {"Content-Disposition": f'attachment; filename="{name}"'})


def serve_object(key, request, mime, extra):
    c = s3()
    try:
        size, etag = object_size(c, key)
    except Exception as e:
        print("size lookup failed", repr(e), flush=True)
        raise HTTPException(404)
    base = {"Accept-Ranges": "bytes", "Cache-Control": "public, max-age=86400", "ETag": etag,
            "Access-Control-Expose-Headers": "ETag, Content-Range, Content-Length", **extra}
    if request.method == "HEAD":
        return Response(headers={**base, "Content-Length": str(size)}, media_type=mime)
    rng = request.headers.get("range")
    m = re.match(r"bytes=(\d*)-(\d*)$", rng or "")
    if not m:
        o = c.get_object(Bucket=bucket(), Key=key)
        return StreamingResponse(o["Body"].iter_chunks(1 << 16), headers={**base, "Content-Length": str(size)},
                                 media_type=mime)
    a, b = m.groups()
    if a == "":
        start, end = max(0, size - int(b)), size - 1
    else:
        start, end = int(a), (int(b) if b else size - 1)
    end = min(end, size - 1)
    if start > end:
        return Response(status_code=416, headers={"Content-Range": f"bytes */{size}"})
    end = min(end, start + (64 << 20) - 1)  # a download manager may ask for the rest in one go
    data = c.get_object(Bucket=bucket(), Key=key, Range=f"bytes={start}-{end}")["Body"].read()
    return Response(content=data, status_code=206, media_type=mime,
                    headers={**base, "Content-Range": f"bytes {start}-{start + len(data) - 1}/{size}"})


_SIZES = {}
def object_size(c, key):
    """Size of an object; the storage gateway sometimes omits ContentLength on HEAD."""
    if key in _SIZES:
        return _SIZES[key]
    h = c.head_object(Bucket=bucket(), Key=key)
    hdr = h.get("ResponseMetadata", {}).get("HTTPHeaders", {})
    size = h.get("ContentLength") or hdr.get("content-length") or hdr.get("x-amz-decoded-content-length")
    if not size:
        o = c.get_object(Bucket=bucket(), Key=key, Range="bytes=0-0")
        cr = o.get("ContentRange") or o["ResponseMetadata"]["HTTPHeaders"].get("content-range", "")
        size = cr.rsplit("/", 1)[-1]
    _SIZES[key] = (int(size), h.get("ETag", ""))
    return _SIZES[key]


# ---- guarded multipart upload ----
# Each upload gets its own incoming key with a random part, returned only to
# the caller of /start, so nobody else can overwrite the object between the
# hash check and the copy. Parts are capped so one request cannot fill memory.
PART_MAX = 64 << 20

def _dest(name):
    if name.startswith("aircraft-db") and name.endswith(".sqlite"):
        return "aircraft/" + name   # the aircraft registry (server/acdb.py)
    return {"npz": "routing/", "tif": "downloads/", "sqlite": "places/"}.get(name.rsplit(".", 1)[-1], "tiles/") + name

def _incoming(name, key):
    if name not in allowed() or not NAME_RE.match(name):
        raise HTTPException(403, "not allowed")
    if not re.fullmatch(r"incoming/" + re.escape(name) + r"\.[0-9a-f]{32}", key or ""):
        raise HTTPException(400, "bad key")
    return key

@app.post("/upload/{name}/start")
def up_start(name: str, request: Request):
    _ops(request)
    if name not in allowed() or not NAME_RE.match(name):
        raise HTTPException(403, "not allowed")
    key = f"incoming/{name}.{secrets.token_hex(16)}"
    r = s3().create_multipart_upload(Bucket=bucket(), Key=key)
    return {"upload_id": r["UploadId"], "key": key}

@app.put("/upload/{name}/part")
async def up_part(name: str, upload_id: str, n: int, key: str, request: Request):
    _ops(request)
    key = _incoming(name, key)
    if not 1 <= n <= 10000:
        raise HTTPException(400, "bad part number")
    if int(request.headers.get("content-length") or 0) > PART_MAX:
        raise HTTPException(413, "part too large")
    body = bytearray()
    async for b in request.stream():
        body += b
        if len(body) > PART_MAX:
            raise HTTPException(413, "part too large")
    r = s3().upload_part(Bucket=bucket(), Key=key, UploadId=upload_id, PartNumber=n, Body=bytes(body))
    return {"etag": r["ETag"], "n": n, "bytes": len(body)}

@app.post("/upload/{name}/finish")
async def up_finish(name: str, upload_id: str, key: str, request: Request):
    _ops(request)
    key = _incoming(name, key)
    exp = allowed()[name]
    c = s3()
    try:
        parts = (await request.json())["parts"]
        c.complete_multipart_upload(Bucket=bucket(), Key=key, UploadId=upload_id,
            MultipartUpload={"Parts": [{"ETag": p["etag"], "PartNumber": p["n"]} for p in parts]})
    except Exception:
        try:      # leave no half upload behind in storage
            c.abort_multipart_upload(Bucket=bucket(), Key=key, UploadId=upload_id)
        except Exception:
            pass
        raise HTTPException(400, "upload could not be completed, discarded")
    h = hashlib.sha256()
    for chunk in c.get_object(Bucket=bucket(), Key=key)["Body"].iter_chunks(1 << 20):
        h.update(chunk)
    if h.hexdigest() != exp:
        c.delete_object(Bucket=bucket(), Key=key)
        raise HTTPException(400, "sha256 mismatch, upload discarded")
    c.copy(CopySource={"Bucket": bucket(), "Key": key}, Bucket=bucket(), Key=_dest(name))
    c.delete_object(Bucket=bucket(), Key=key)
    return {"ok": True, "name": name, "key": _dest(name)}

@app.get("/api/files")
def files(request: Request):
    _ops(request)
    out = []
    for prefix in ("tiles/", "routing/", "downloads/", "places/"):
        r = s3().list_objects_v2(Bucket=bucket(), Prefix=prefix)
        out += [{"name": o["Key"], "bytes": o["Size"]} for o in r.get("Contents", [])]
    return out

class Static(StaticFiles):
    async def get_response(self, path, scope):
        # the map library (1 MB, 0.1 s to pack) is packed once, like the modules (_packed)
        d, f = os.path.split(path)
        if d == "vendor" and f in VENDOR and scope["method"] == "GET":
            return _pack_response(Request(scope), os.path.join(BASE, "static", "vendor", f), YEAR if b"v=" in scope["query_string"] else "no-cache")
        return await super().get_response(path, scope)


app.mount("/static", Static(directory=os.path.join(BASE, "static")), name="static")
