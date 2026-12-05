// Satellite layers from other sensors, in the layers panel ("שכבות לוויין"); link key "sat".
// Everything is read by the browser straight from open services, no key and no load on
// our server:
//   s2   Sentinel-2 L2A, a mosaic of the clearest passes of the last 30 or 90 days, in one
//        of several band views (10 m; the short-wave infrared views 20 m)
//   s1   Sentinel-1 radar (RTC by Catalyst), the passes of the last 12 days (about 20 m)
//   wc   ESA WorldCover 2021 land cover (10 m)
//   lst  land surface temperature by day, MODIS Terra 8-day mean (1 km, NASA GIBS)
//   sst  sea surface temperature, MUR daily (about 1 km, NASA GIBS)
//   ai   dust and smoke: Sentinel-5P TROPOMI daily aerosol index (DLR, a few km)
// s2, s1 and wc are mosaics rendered by Microsoft Planetary Computer's data API
// (planetarycomputer.microsoft.com/api/data/v1): a search is registered once (POST
// /mosaic/register, answer cached for the day) and its tiles are asked by search id.
// PC serves these mosaics only from zoom 9 (Sentinel-2) or 8 (radar), so below that
// the layer is simply empty, and the panel says so.
//
// Load protection, as in overlayers.js: every tile goes through the "sat-tile://"
// protocol, at most MAX_INFLIGHT requests per host at once, finished tiles kept in a
// small LRU (GIBS sends no-store), stale requests aborted by MapLibre, and on 429/5xx
// all requests to that host pause (Retry-After, doubling back-off up to 5 minutes).
import { $, toastErr } from "./util.js";
import { touch } from "./state.js";

const PC = "https://planetarycomputer.microsoft.com/api/data/v1";
const GIBS = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best";
const DLR = "https://geoservice.dlr.de/eoc/atmosphere/wms";
const AREA = [[[33.6, 29.3], [36.3, 29.3], [36.3, 33.5], [33.6, 33.5], [33.6, 29.3]]];
const PROTO = "sat-tile";
const MAX_INFLIGHT = 6, CACHE = 600;
const YEAR = new Date().getUTCFullYear();
const S2_CREDIT = `Contains modified Copernicus Sentinel data ${YEAR}, via <a href="https://planetarycomputer.microsoft.com" target="_blank" rel="noopener">Microsoft Planetary Computer</a>`;
const GIBS_CREDIT = 'Imagery from <a href="https://earthdata.nasa.gov/gibs" target="_blank" rel="noopener">NASA GIBS</a>, part of NASA ESDIS';

// Sentinel-2 views: the render options Planetary Computer itself uses, index stretches tuned for Israel
const CF = "Gamma RGB 3.7 Saturation 1.5 Sigmoidal RGB 15 0.35";
export const S2_VIEWS = {
  tc: { name: "צבע טבעי", res: "10 מ'", q: { assets: ["B04", "B03", "B02"], nodata: 0, color_formula: "Gamma RGB 3.2 Saturation 0.8 Sigmoidal RGB 25 0.35" } },
  cir: { name: "אינפרא אדום: צמחייה באדום", res: "10 מ'", q: { assets: ["B08", "B04", "B03"], nodata: 0, color_formula: CF } },
  ndvi: { name: "מדד צמחייה (NDVI)", res: "10 מ'", legend: ["#a50026", "#f46d43", "#fee08b", "#d9ef8b", "#66bd63", "#006837"], ends: ["אין צמחייה (גם מים)", "צמחייה סבוכה"],
    q: { expression: "(B08-B04)/(B08+B04)", rescale: "-0.1,0.7", colormap_name: "rdylgn", asset_as_band: true, nodata: 0 } },
  ndmi: { name: "לחות הצמחייה (NDMI)", res: "20 מ'", legend: ["#67001f", "#f4a582", "#f7f7f7", "#92c5de", "#053061"], ends: ["יבש", "לח"],
    q: { expression: "(B8A-B11)/(B8A+B11)", rescale: "-0.4,0.4", colormap_name: "rdbu", asset_as_band: true, nodata: 0 } },
  swir: { name: "אינפרא אדום קצר: שריפות, שלג, מים", res: "20 מ'", q: { assets: ["B12", "B8A", "B04"], nodata: 0, color_formula: CF } },
};
const S1_EXPR = "0.03 + log (10e-4 - log (0.05 / (0.02 + 2 * vv)));0.05 + exp (0.25 * (log (0.01 + 2 * vv) + log (0.02 + 5 * vh)));1 - log (0.05 / (0.045 - 0.9 * vv))";
const WC_CLASSES = [["#006400", "יער"], ["#ffbb22", "שיחים"], ["#ffff4c", "עשב"], ["#f096ff", "חקלאות"], ["#fa0000", "בנוי"],
  ["#b4b4b4", "חשוף או דליל"], ["#0064c8", "מים"], ["#0096a0", "ביצה"], ["#f0f0f0", "שלג"]];

// the layers, bottom to top
const LAYERS = [
  { id: "s2", res: 10, minzoom: 9, maxzoom: 14 },
  { id: "s1", res: 20, minzoom: 8, maxzoom: 14, credit: `Contains modified Copernicus Sentinel data ${YEAR}, RTC by Catalyst, via <a href="https://planetarycomputer.microsoft.com" target="_blank" rel="noopener">Microsoft Planetary Computer</a> (CC BY 4.0)` },
  { id: "wc", res: 10, minzoom: 6, maxzoom: 14, credit: '© <a href="https://esa-worldcover.org" target="_blank" rel="noopener">ESA WorldCover project</a> 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium (CC BY 4.0)' },
  { id: "lst", res: 1000, minzoom: 0, maxzoom: 7, credit: GIBS_CREDIT + ", MODIS Terra LST (NASA LP DAAC)",
    tiles: `${GIBS}/MODIS_Terra_L3_Land_Surface_Temp_8Day_Day/default/default/GoogleMapsCompatible_Level7/{z}/{y}/{x}.png` },
  { id: "sst", res: 1000, minzoom: 0, maxzoom: 7, credit: GIBS_CREDIT + ", GHRSST MUR (NASA JPL)",
    tiles: `${GIBS}/GHRSST_L4_MUR_Sea_Surface_Temperature/default/default/GoogleMapsCompatible_Level7/{z}/{y}/{x}.png` },
  { id: "ai", res: 5500, minzoom: 0, maxzoom: 9, credit: `Contains modified Copernicus Sentinel data ${YEAR}, processed by <a href="https://geoservice.dlr.de" target="_blank" rel="noopener">DLR</a>`,
    tiles: `${DLR}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=S5P_TROPOMI_L3_P1D_AI_v2&STYLES=&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256&FORMAT=image/png&TRANSPARENT=true` },
];
const BY_ID = Object.fromEntries(LAYERS.map((l) => [l.id, l]));

let map, before = null;
let s2view = "tc", s2days = 30, opacity = 0.85;
const on = new Set();
let gen = 0;   // bumped on every rebuild, so a slow registration does not add a stale source

// ---------- tiles through one throttled protocol ----------
const hosts = new Map();   // host -> { inflight, queue: [], pauseUntil, backoff }
const lru = new Map();     // url -> ArrayBuffer
function host(h) {
  if (!hosts.has(h)) hosts.set(h, { inflight: 0, queue: [], pauseUntil: 0, backoff: 0 });
  return hosts.get(h);
}
function pump(h) {
  const s = host(h);
  const wait = s.pauseUntil - Date.now();
  if (wait > 0) { clearTimeout(s.t); s.t = setTimeout(() => pump(h), wait); return; }
  while (s.inflight < MAX_INFLIGHT && s.queue.length) {
    const job = s.queue.shift();
    if (job.signal.aborted) { job.reject(new DOMException("aborted", "AbortError")); continue; }
    s.inflight++;
    job.run().finally(() => { s.inflight--; pump(h); });
  }
}
async function load(params, abort) {
  const url = "https://" + params.url.slice(PROTO.length + 3);
  if (lru.has(url)) { const b = lru.get(url); lru.delete(url); lru.set(url, b); return { data: b }; }
  const h = new URL(url).host, s = host(h);
  return new Promise((resolve, reject) => {
    s.queue.push({ signal: abort.signal, reject, run: async () => {
      try {
        if (Date.now() < s.pauseUntil) throw new Error("paused");
        const r = await fetch(url, { signal: abort.signal });
        if (r.status === 429 || r.status >= 500) {
          // failures that arrive together raise the back-off once, not once each
          if (Date.now() >= s.pauseUntil) {
            const ra = +r.headers.get("Retry-After");
            s.backoff = Math.min(300, Math.max(s.backoff * 2 || 5, ra || 0));
            s.pauseUntil = Date.now() + s.backoff * 1000;
          }
          throw new Error(`${h} ${r.status}`);
        }
        s.backoff = 0;
        // 204: no picture here (outside the data, or below the service's minimum zoom)
        if (r.status === 204 || r.status === 404) return resolve({ data: EMPTY.slice(0) });
        if (!r.ok) throw new Error(`${h} ${r.status}`);
        const b = await r.arrayBuffer();
        lru.set(url, b);
        if (lru.size > CACHE) lru.delete(lru.keys().next().value);
        resolve({ data: b });
      } catch (e) { reject(e); }
    } });
    pump(h);
  });
}
// an empty answer (204: no picture here) becomes a transparent pixel, which MapLibre can decode
const EMPTY = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="), (c) => c.charCodeAt(0)).buffer;
const proto = (url) => PROTO + "://" + url.replace(/^https:\/\//, "");

// ---------- Planetary Computer mosaics ----------
const day = (d) => new Date(Date.now() - d * 864e5).toISOString().slice(0, 10);
async function register(collection, filters, sortby) {
  const body = {
    collections: [collection], "filter-lang": "cql2-json",
    filter: { op: "and", args: [{ op: "s_intersects", args: [{ property: "geometry" }, { type: "Polygon", coordinates: AREA }] }, ...filters] },
    ...(sortby ? { sortby } : {}),
  };
  const key = "pc-mosaic:" + JSON.stringify(body);
  const hit = sessionStorage.getItem(key);
  if (hit) return hit;
  const r = await fetch(`${PC}/mosaic/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`register ${r.status}`);
  const id = (await r.json()).searchid;
  sessionStorage.setItem(key, id);
  return id;
}
function query(q) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) for (const x of [].concat(v)) p.append(k, String(x));
  return p.toString();
}
async function pcTiles(id) {
  if (id === "s2") {
    const sid = await register("sentinel-2-l2a",
      [{ op: ">=", args: [{ property: "datetime" }, day(s2days) + "T00:00:00Z"] }, { op: "<=", args: [{ property: "eo:cloud_cover" }, 20] }],
      [{ field: "eo:cloud_cover", direction: "asc" }]);
    return `${PC}/mosaic/${sid}/tiles/WebMercatorQuad/{z}/{x}/{y}@1x?collection=sentinel-2-l2a&format=png&${query(S2_VIEWS[s2view].q)}`;
  }
  if (id === "s1") {
    const sid = await register("sentinel-1-rtc", [{ op: ">=", args: [{ property: "datetime" }, day(12) + "T00:00:00Z"] }],
      [{ field: "datetime", direction: "desc" }]);
    return `${PC}/mosaic/${sid}/tiles/WebMercatorQuad/{z}/{x}/{y}@1x?collection=sentinel-1-rtc&format=png&${query({ expression: S1_EXPR, rescale: ["0,.8", "0,1", "0,1"], asset_as_band: true })}`;
  }
  const sid = await register("esa-worldcover", [{ op: ">=", args: [{ property: "datetime" }, "2021-01-01T00:00:00Z"] }]);
  return `${PC}/mosaic/${sid}/tiles/WebMercatorQuad/{z}/{x}/{y}@1x?collection=esa-worldcover&format=png&assets=map&colormap_name=esa-worldcover`;
}

/** Tiles of a natural-colour Sentinel-2 mosaic of the clearest passes between two ISO times
 *  (for timelapse.js), through this module's throttled protocol. WebP keeps them small and
 *  transparent where there is no picture. */
export async function pcS2Tiles(from, to) {
  const sid = await register("sentinel-2-l2a",
    [{ op: ">=", args: [{ property: "datetime" }, from] }, { op: "<", args: [{ property: "datetime" }, to] },
     { op: "<=", args: [{ property: "eo:cloud_cover" }, 20] }],
    [{ field: "eo:cloud_cover", direction: "asc" }]);
  return proto(`${PC}/mosaic/${sid}/tiles/WebMercatorQuad/{z}/{x}/{y}@1x?collection=sentinel-2-l2a&format=webp&${query(S2_VIEWS.tc.q)}`);
}

// ---------- layers on the map ----------
const lid = (id) => "x-sat-" + id;
function remove(id) {
  if (map.getLayer(lid(id))) map.removeLayer(lid(id));
  if (map.getSource(lid(id))) map.removeSource(lid(id));
}
// the layer just above where satellite layer `id` goes: the next one that is on, else our anchor
function above(id) {
  for (const l of LAYERS.slice(LAYERS.indexOf(BY_ID[id]) + 1)) if (map.getLayer(lid(l.id))) return lid(l.id);
  return before;
}
async function add(id) {
  const g = gen, L = BY_ID[id];
  let tiles = L.tiles;
  if (!tiles) {
    try { tiles = await pcTiles(id); }
    catch (e) { console.warn(e); toastErr("שכבת הלוויין לא נטענה. השירות לא זמין כרגע, נסו שוב מאוחר יותר."); return; }
  }
  if (g !== gen || !on.has(id)) return;
  remove(id);
  map.addSource(lid(id), { type: "raster", tiles: [proto(tiles)], tileSize: 256, minzoom: L.minzoom, maxzoom: L.maxzoom,
    attribution: id === "s2" ? S2_CREDIT : L.credit });
  map.addLayer({ id: lid(id), type: "raster", source: lid(id),
    paint: { "raster-opacity": opacity,
             "raster-fade-duration": 150 } }, above(id));
}
function rebuild(id) { gen++; remove(id); if (on.has(id)) add(id); }

/** Turn off the layers that cover the base map with a picture of their own (for the
 *  time-lapse, which they would hide); returns their names, or "" when none was on. */
export function hidePhotos() {
  const ids = ["s2", "s1", "wc"].filter((id) => on.has(id));
  for (const id of ids) { on.delete(id); remove(id); }
  if (ids.length) { panel(); touch(); }
  return ids.length ? names(ids) : "";
}

// ---------- panel ----------
// Say why a layer that is on may look like nothing: too far out for the service, or so far
// in past the sensor's detail that the screen shows one or two of its pixels as a flat colour.
const names = (ids) => ids.map((id) => $("sat-" + id).dataset.name).join(", ");
function zoomNote() {
  const z = map.getZoom();
  const low = [...on].filter((id) => z < BY_ID[id].minzoom);
  // metres across the map's width; fewer than about 8 sensor pixels across reads as one colour
  const across = 40075016 * Math.cos(map.getCenter().lat * Math.PI / 180) / (512 * 2 ** z) * map.getContainer().clientWidth;
  const flat = [...on].filter((id) => across < 8 * BY_ID[id].res);
  const msg = [];
  if (low.length) msg.push(`${names(low)}: מופיע רק מזום ${Math.min(...low.map((id) => BY_ID[id].minzoom))} ומעלה. קרבו את המפה.`);
  if (flat.length) msg.push(`${names(flat)}: בזום הזה כל המסך הוא פיקסל או שניים של החיישן, ולכן רואים צבע כמעט אחיד. התרחקו כדי לראות הבדלים בין אזורים.`);
  $("sat-zoom").hidden = !msg.length;
  $("sat-zoom").textContent = msg.join(" ");
}
function legend() {
  const v = S2_VIEWS[s2view];
  const box = $("sat-s2-legend");
  box.hidden = !(on.has("s2") && v.legend);
  if (v.legend) box.innerHTML = `<i style="background:linear-gradient(to left,${v.legend.join(",")})"></i><span>${v.ends[0]}</span><span>${v.ends[1]}</span>`;
  $("sat-s2-res").textContent = v.res;
}
function panel() {
  for (const L of LAYERS) {
    $("sat-" + L.id).checked = on.has(L.id);
    const opts = $("sat-" + L.id + "-opts");
    if (opts) opts.hidden = !on.has(L.id);
  }
  $("sat-s2-view").value = s2view;
  document.querySelectorAll("#sat-s2-days button").forEach((b) => b.classList.toggle("on", +b.dataset.days === s2days));
  $("sat-op").value = Math.round(opacity * 100);
  $("sat-op-v").textContent = Math.round(opacity * 100) + "%";
  legend();
  zoomNote();
}

export function init(m, { beforeId }) {
  map = m; before = beforeId;
  maplibregl.addProtocol(PROTO, load);
  $("sat-wc-legend").innerHTML = WC_CLASSES.map(([c, n]) => `<span><i style="background:${c}"></i>${n}</span>`).join("");
  $("sat-s2-view").innerHTML = Object.entries(S2_VIEWS).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join("");
  for (const L of LAYERS) {
    $("sat-" + L.id).onchange = (e) => {
      if (e.target.checked) { on.add(L.id); add(L.id); } else { on.delete(L.id); remove(L.id); }
      panel(); touch();
    };
  }
  $("sat-s2-view").onchange = (e) => { s2view = e.target.value; rebuild("s2"); panel(); touch(); };
  document.querySelectorAll("#sat-s2-days button").forEach((b) => b.onclick = () => {
    s2days = +b.dataset.days; rebuild("s2"); panel(); touch();
  });
  $("sat-op").oninput = (e) => {
    opacity = +e.target.value / 100;
    $("sat-op-v").textContent = Math.round(opacity * 100) + "%";
    for (const id of on) if (map.getLayer(lid(id))) map.setPaintProperty(lid(id), "raster-opacity", opacity);
  };
  // only with a layer on (toggling one brings the note up to date): it reads the map's
  // width, and moveend comes every frame during a flight
  map.on("moveend", () => on.size && zoomNote());
  panel();
}

export function getState() {
  if (!on.size) return null;
  return {
    on: LAYERS.filter((l) => on.has(l.id)).map((l) => l.id).join("."),
    v: on.has("s2") && s2view !== "tc" ? s2view : null,
    d: on.has("s2") && s2days !== 30 ? s2days : null,
    o: Math.round(opacity * 100) !== 85 ? Math.round(opacity * 100) : null,
  };
}
export function setState(s) {
  if (S2_VIEWS[s.v]) s2view = s.v;
  if (s.d === 90) s2days = 90;
  if (Number.isFinite(s.o)) opacity = Math.max(0.1, Math.min(1, s.o / 100));
  for (const id of String(s.on || "").split(".")) if (BY_ID[id] && !on.has(id)) { on.add(id); add(id); }
  panel();
}
