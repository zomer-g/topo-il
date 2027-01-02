// topo-il viewer: map setup, base maps and layers, modes, search.
import { $, fmt, aspectName, toast, toastOk, toastErr, call, latestOnly, notify, UNDER_BRIDGES, UNDER_LABELS, UNDER_OVER } from "./util.js";
import * as coords from "./coords.js";
import * as ride from "./ride.js";
import * as sight from "./sight.js";
import * as dominance from "./dominance.js";
import * as flight from "./flight.js";
import * as state from "./state.js";
import * as exp3d from "./export3d.js";
import * as drainage from "./drainage.js";
import * as section from "./section.js";
import * as tracks from "./tracks.js";
import * as filelayers from "./filelayers.js";
import * as flightfiles from "./flightfiles.js";
import * as realestate from "./realestate.js";
import * as sun from "./sun.js";
import * as buildings from "./buildings.js";
import * as bldmodels from "./bldmodels.js";
import * as modelreq from "./modelreq.js";
import * as reports from "./reports.js";
import * as numedit from "./numedit.js";
import * as mousemode from "./mousemode.js";
import * as imagery from "./imagery.js";
import * as weather from "./weather.js";
import * as radar from "./radar.js";
import * as airq from "./airq.js";
import * as welfare from "./welfare.js";
import * as lightrail from "./lightrail.js";
import * as overlayers from "./overlayers.js";
import * as layerpanel from "./layerpanel.js";
import * as search from "./search.js";
import * as parcelcard from "./parcelcard.js";
import * as parcelsearch from "./parcelsearch.js";
import * as placefacts from "./placefacts.js";
import * as measure from "./measure.js";
import * as compass from "./compass.js";
import * as satlayers from "./satlayers.js";
import * as timelapse from "./timelapse.js";
import * as moag from "./moag.js";
import * as kkl from "./kkl.js";
import * as aviation from "./aviation.js";
import * as trails from "./trails.js";
import * as tunnels from "./tunnels.js";
import * as stations from "./stations.js";
import * as below from "./below.js";
import * as bridges from "./bridges.js";
import * as rails from "./rails.js";
import * as profiles from "./profiles.js";
import * as embedcode from "./embedcode.js";
import * as plugins from "./plugins.js";
import * as embedapi from "./embedapi.js";
import * as embedmenu from "./embedmenu.js";
import * as air from "./aircraft.js";
import * as airsky from "./airsky.js";
import * as sim from "./airsim.js";
import * as crime from "./crime.js";
import * as oct7 from "./oct7.js";
import * as p53 from "./pluga53.js";
import * as idf from "./idf.js";
import * as rulings from "./rulings.js";
import * as walk from "./walk.js";

// load performance notes: docs/perf-research.md
maplibregl.setMaxParallelImageRequests(32);
imagery.init();
const ISRAEL = [[33.6, 29.3], [36.3, 33.5]];
// the map in another site's iframe (/embed, static/js/embed.js): no Esri photo at all,
// not even under the 2015 photo, and the credits never fold
const EMBED = !!window.TOPO_EMBED;
// company A of battalion 53: only after the /p53 sign-in, which sets this cookie (the data is checked on the server)
const P53 = !EMBED && /(?:^|;\s*)omap_p53=1/.test(document.cookie);
// Credits. Esri asks for "Powered by Esri" plus the service's own source line,
// read from the service since it changes (Nominatim's OSM credit is in search.js).
// The map does not wait for it (it took 0.2 to 0.5 s, up to its 3 s timeout, before the
// map could be built; docs/perf-audit.md #6): the credit starts with the usual line and
// is updated when the service answers.
const esriSourceP = EMBED ? Promise.resolve(null) : fetch("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer?f=json",
  { signal: AbortSignal.timeout(3000) }).then((r) => r.json()).then((d) => d.copyrightText).catch(() => null);
const satAttr = (src) => 'Powered by <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a> | ' + src;
// start the three startup fetches together instead of one after the other
// (the page itself carries it, app.py _head_start; a page without it asks)
const metaP = window.TOPO_META ? Promise.resolve(window.TOPO_META) : fetch("/api/meta").then((r) => r.json());
const libertyP = fetch("https://tiles.openfreemap.org/styles/liberty").then((r) => r.json());
// Yearly cloud-free Sentinel-2 mosaics by EOX (WMTS, 10 m, so detail ends near z14).
// 2016 is CC BY 4.0, 2017 on CC BY-NC-SA 4.0: free for this non-commercial site, with
// the credit line EOX asks for (cloudless.eox.at/documentation/license). EOX publishes
// a new year each spring; add it to S2_YEARS once its WMTS layer exists.
const S2_YEARS = [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];
const S2_LAST = S2_YEARS[S2_YEARS.length - 1];
// a year from the link or typed by hand: the nearest year there is, else the newest
const s2Year = (v) => (v == null || v === "" || !Number.isFinite(+v) ? S2_LAST
  : Math.max(S2_YEARS[0], Math.min(S2_LAST, Math.round(+v))));
function s2Source(y) {
  const layer = y === 2016 ? "s2cloudless_3857" : `s2cloudless-${y}_3857`;
  const lic = y === 2016 ? ["CC BY 4.0", "by/4.0"] : ["CC BY-NC-SA 4.0", "by-nc-sa/4.0"];
  // EOX's own table (cloudless.eox.at/license-non-commercial): the 2016 mosaic holds
  // data of 2016 and 2017, the 2018 one of 2017 and 2018, every other year its own.
  const data = y === 2016 ? "2016 & 2017" : y === 2018 ? "2017 & 2018" : String(y);
  return {
    type: "raster", tileSize: 256, maxzoom: 14,
    tiles: [`https://tiles.maps.eox.at/wmts/1.0.0/${layer}/default/g/{z}/{y}/{x}.jpg`],
    attribution: `<a href="https://cloudless.eox.at" target="_blank" rel="noopener">EOxCloudless https://cloudless.eox.at</a> by EOX IT Services GmbH ` +
      `(Contains modified Copernicus Sentinel data ${data}), <a href="https://creativecommons.org/licenses/${lic[1]}/" target="_blank" rel="noopener">${lic[0]}</a>`,
  };
}

// at once and not "lazy": every opening has Hebrew names, and a plugin that arrives after the first of them makes the
// map read every tile it has a second time (docs/performance/slow-map.md). The page asks for it as soon as the library
// is in (index.html); this is for a page that did not, as an embed that waits for a click
if (maplibregl.getRTLTextPluginStatus() === "unavailable") maplibregl.setRTLTextPlugin("/static/vendor/mapbox-gl-rtl-text.js?v=1", false).catch(() => {});

const meta = await metaP;
performance.mark("meta");
const demTemplate = location.origin + meta.dem_url;
call("init", { template: demTemplate, maxzoom: meta.maxzoom });

const dem = new mlcontour.DemSource({
  url: demTemplate, encoding: "terrarium", maxzoom: meta.maxzoom, minzoom: meta.minzoom,
  sparse: true, worker: true, cacheSize: 160, timeoutMs: 20000,
});
dem.setupMaplibre(maplibregl);
// contour intervals [line, bold line] in metres from each zoom on; the download of what the map shows draws the same ones
const CONTOUR_STEPS = { 9: [100, 500], 11: [50, 250], 12: [20, 100], 13: [10, 50], 15: [5, 25] };

// ---------- style: OpenFreeMap "liberty" + our terrain layers ----------
// Label trimming (docs/perf-audit.md #4b): symbol placement is 12% to 16% of frame time.
const DROP_LAYERS = new Set(["natural_earth", "highway-shield-us-interstate", "road_shield_us"]);
// transit stops had no min zoom, so bus stops of a whole city were placed at z12
const MINZ_LABELS = { poi_transit: 15 };
// on photo base maps these add clutter over the photo and cost placement time
const PHOTO_HIDDEN = new Set(["poi_r1", "poi_r7", "poi_r20", "poi_transit", "highway-name-path", "highway-name-minor"]);
// The "OSM" base: the same vector tiles in the colours of the openstreetmap.org map
// (OSM Carto). It used raster tiles from tile.openstreetmap.org, whose usage policy
// does not fit a public site's load and wants its credit always open; those tiles were
// also blurry in 3D and loaded about 390 requests on a short flight.
const cls = (pairs, other) => ["match", ["get", "class"], ...pairs, other];
const OSM_LOOK = {
  background: { "background-color": "#f2efe9" },
  park: { "fill-color": "#c8facc" },
  park_outline: { "line-color": "#a7d9a5" },
  landuse_residential: { "fill-color": "#e0dfdf" },
  landcover_wood: { "fill-color": "#add19e" },
  landcover_grass: { "fill-color": "#cdebb0" },
  landcover_sand: { "fill-color": "#f5e9c6" },
  landuse_cemetery: { "fill-color": "#aacbaf" },
  landuse_hospital: { "fill-color": "#ffffe5" },
  landuse_school: { "fill-color": "#ffffe5" },
  landuse_pitch: { "fill-color": "#aae0cb" },
  landuse_track: { "fill-color": "#aae0cb" },
  water: { "fill-color": "#aad3df" },
  waterway_river: { "line-color": "#aad3df" },
  waterway_other: { "line-color": "#aad3df" },
  waterway_tunnel: { "line-color": "#aad3df" },
  aeroway_fill: { "fill-color": "#e9e7e2" },
  aeroway_runway: { "line-color": "#bbbbcc" },
  aeroway_taxiway: { "line-color": "#bbbbcc" },
  building: { "fill-color": "#d9d0c9" },
  "building-3d": { "fill-extrusion-color": "#d9d0c9" },
  boundary_2: { "line-color": "#8d618b" },
  boundary_3: { "line-color": "#a58ca4" },
  boundary_disputed: { "line-color": "#8d618b" },
};
for (const k of ["road", "bridge"]) Object.assign(OSM_LOOK, {
  [k + "_motorway"]: { "line-color": "#e892a2" },
  [k + "_motorway_casing"]: { "line-color": "#dc2a67" },
  [k + "_motorway_link"]: { "line-color": "#e892a2" },
  [k + "_motorway_link_casing"]: { "line-color": "#dc2a67" },
  [k + "_trunk_primary"]: { "line-color": cls(["trunk", "#f9b29c"], "#fcd6a4") },
  [k + "_trunk_primary_casing"]: { "line-color": cls(["trunk", "#c84e2f"], "#a06b00") },
  [k + "_secondary_tertiary"]: { "line-color": cls(["secondary", "#f7fabf"], "#ffffff") },
  [k + "_secondary_tertiary_casing"]: { "line-color": cls(["secondary", "#707d05"], "#8f8f8f") },
  [k + "_link"]: { "line-color": "#fcd6a4" },
  [k + "_link_casing"]: { "line-color": "#a06b00" },
});
const LIBERTY_PAINT = {};
// put the OSM colours (on) or liberty's (off) into style layers (early) or the live map
function osmLookStyle(layers, on) {
  for (const l of layers) if (OSM_LOOK[l.id])
    for (const [p, v] of Object.entries(OSM_LOOK[l.id])) (l.paint = l.paint || {})[p] = on ? v : LIBERTY_PAINT[l.id + "|" + p];
}
const HE_NAME = ["coalesce", ["get", "name:he"], ["get", "name"], ["get", "name_en"]];
async function buildStyle() {
  const s = await libertyP;
  for (const l of s.layers) {
    if (l.type === "symbol" && l.layout && l.layout["text-field"] && !/shield|one_way/.test(l.id)) l.layout["text-field"] = HE_NAME;
    if (l.id === "building-3d") (l.layout = l.layout || {}).visibility = "none";
    // liberty draws flat buildings only to z14 and leaves the rest to building-3d, which
    // is off by default here: without this, every street map past z14 had no buildings
    // at all, and a new neighbourhood (Nurit, Rishon LeZion) looked empty beside the photo
    if (l.id === "building") delete l.maxzoom;
    // its road number filter compares ref_length, which most roads lack: a warning in the console on every load
    if (l.id === "highway-shield-non-us" && l.filter) l.filter = ["all", ["has", "ref_length"], l.filter];
    // Guy's choice: no "השטחים הפלסטיניים" country label (OSM place, iso_a2 PS; liberty's
    // label_country_3 at z2-9). Only that label is hidden; the data and credits stay as they are
    if (/^label_country/.test(l.id) && l.filter)
      l.filter = ["all", l.filter, ["!=", ["get", "iso_a2"], "PS"], ["!=", ["get", "name:en"], "Palestinian Territories"]];
  }
  const photo = ["sat", "satc", "s2", "m15"].includes(new URLSearchParams(location.search).get("b"));
  rails.style(s, photo);      // before the bridges, which copy its layers
  bridges.style(s);
  tunnels.style(s, photo);
  // US road shields never match in Israel, but each still runs its filter on every tile
  s.layers = s.layers.filter((l) => !DROP_LAYERS.has(l.id));
  for (const l of s.layers) {
    if (MINZ_LABELS[l.id]) l.minzoom = Math.max(l.minzoom || 0, MINZ_LABELS[l.id]);
    // liberty's own colours, to go back to when leaving the "OSM" look
    if (OSM_LOOK[l.id]) for (const p in OSM_LOOK[l.id]) LIBERTY_PAINT[l.id + "|" + p] = l.paint?.[p];
  }
  const b = meta.bounds;
  Object.assign(s.sources, {
    terrain: { type: "raster-dem", tiles: [demTemplate], tileSize: 512, encoding: "terrarium", minzoom: meta.minzoom, maxzoom: 12, bounds: b },
    shade: { type: "raster-dem", tiles: [demTemplate], tileSize: 512, encoding: "terrarium", minzoom: meta.minzoom, maxzoom: meta.maxzoom, bounds: b },
    contours: {
      type: "vector", maxzoom: 15, minzoom: 9, bounds: b,
      tiles: [dem.contourProtocolUrl({
        thresholds: CONTOUR_STEPS,
        elevationKey: "ele", levelKey: "level", contourLayer: "contours", overzoom: 1,
      })],
    },
    sat: { type: "raster", tiles: [imagery.TILES], tileSize: 256, maxzoom: 19, attribution: satAttr("Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community") },
    s2: s2Source(s2Year(new URLSearchParams(location.search).get("y"))),
  });
  // MAPI's 2015 aerial photo (2 m, pipeline/09_ortho2015.py): drawn over the Esri photo,
  // so where no sheet has been processed yet the current photo shows through
  if (meta.ortho2015) s.sources.m15 = {
    type: "raster", tiles: [location.origin + meta.ortho2015.url], tileSize: 512,
    minzoom: meta.ortho2015.minzoom, maxzoom: meta.ortho2015.maxzoom, bounds: meta.ortho2015.bounds,
    attribution: 'צילום אוויר 2015: <a href="https://data.gov.il/he/datasets?orgs=israel_mapping_center" target="_blank" rel="noopener">המרכז למיפוי ישראל</a>',
  };
  const at = (id) => s.layers.findIndex((l) => l.id === id);
  const insert = (beforeId, ...layers) => s.layers.splice(at(beforeId), 0, ...layers);
  // base imagery sits over the land/water fills and under roads; relief goes on top of the imagery
  insert("tunnel_motorway_link_casing",
    { id: "sat", type: "raster", source: "sat", layout: { visibility: "none" } },
    ...(meta.ortho2015 ? [{ id: "m15", type: "raster", source: "m15", layout: { visibility: "none" } }] : []),
    { id: "s2", type: "raster", source: "s2", layout: { visibility: "none" } },
    { id: "hillshade", type: "hillshade", source: "shade",
      paint: { "hillshade-exaggeration": 0.5, "hillshade-shadow-color": "#473b2a", "hillshade-highlight-color": "#fffdf5",
               "hillshade-accent-color": "#5b4f3d", "hillshade-illumination-anchor": "map" } },
    { id: "contour-lines", type: "line", source: "contours", "source-layer": "contours",
      paint: { "line-color": ["case", ["==", ["get", "level"], 1], "rgba(120,80,40,.55)", "rgba(120,80,40,.28)"],
               "line-width": ["case", ["==", ["get", "level"], 1], 1.1, 0.6] } },
  );
  // the arrows of one-way streets stand among the roads in the style, and split them from the bridges and from everything
  // of ours above: from z16 the terrain was drawn twice on every map. They go over the bridges, as the lowest of the labels
  const hidden = (id) => ({ id, type: "background", layout: { visibility: "none" } });
  const arrows = s.layers.filter((l) => l.id.startsWith("road_one_way_arrow"));
  if (arrows.length) insert(arrows[0].id, hidden(UNDER_BRIDGES));
  s.layers = s.layers.filter((l) => !arrows.includes(l));
  insert("waterway_line_label",
    ...(arrows.length ? [] : [hidden(UNDER_BRIDGES)]),
    { id: "bike-osm", type: "line", source: "openmaptiles", "source-layer": "transportation", layout: { visibility: "none" },
      filter: ["any", ["==", ["get", "subclass"], "cycleway"], ["==", ["get", "bicycle"], "designated"]],
      paint: { "line-color": "#0a7d3b", "line-width": ["interpolate", ["linear"], ["zoom"], 11, 1.2, 16, 4], "line-dasharray": [2, 1] } },
    hidden(UNDER_OVER), hidden(UNDER_LABELS), ...arrows,
    { id: "contour-labels", type: "symbol", source: "contours", "source-layer": "contours", filter: [">", ["get", "level"], 0],
      layout: { "symbol-placement": "line", "text-size": 10.5, "text-field": ["concat", ["number-format", ["get", "ele"], {}], ""],
                "text-font": ["Noto Sans Regular"], "symbol-spacing": 350 },
      paint: { "text-color": "#7a5530", "text-halo-color": "rgba(255,255,255,.85)", "text-halo-width": 1.3 } },
  );
  s.sky = { "sky-color": "#9cc8f2", "horizon-color": "#e9f1f8", "fog-color": "#f4f6f8", "sky-horizon-blend": 0.6,
            "horizon-fog-blend": 0.7, "fog-ground-blend": 0.35, "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 8, 0.6, 12, 0] };
  s.terrain = { source: "terrain", exaggeration: 1.5 };
  earlyView(s);
  return s;
}

// "כבישים ושמות" off hides every line, label and point of the vector base, on any base map;
// its area fills stay (the photo bases hide those anyway), and 3D buildings have their own switch
const AREA_TYPES = new Set(["background", "fill", "fill-extrusion"]);
// Apply the link's base map, layers and 3D switch to the style
// before the map is built, so a ?b=sat link does not first load the vector base
// (and wait for all of it) and only then start on the imagery. Same rules as applyBase.
function earlyView(s) {
  const q = new URLSearchParams(location.search);
  // "satc" (clean photo) was a base of its own: now it is the photo with roads and names off
  const b0 = q.get("b") || "terrain", b = b0 === "satc" ? "sat" : b0, l = q.get("l") || "ch";
  const roads = q.get("v") !== "0" && b0 !== "satc";
  const show = (l0, on) => ((l0.layout = l0.layout || {}).visibility = on ? "visible" : "none");
  for (const l0 of s.layers) {
    if (l0.id === "sat") { show(l0, !EMBED && (b === "sat" || b === "m15")); continue; }
    if (l0.id === "m15") { show(l0, b === "m15"); continue; }
    if (l0.id === "s2") { show(l0, b === "s2"); continue; }
    if (l0.id === "hillshade") { show(l0, l.includes("h")); continue; }
    if (l0.id.startsWith("contour-")) { show(l0, l.includes("c")); continue; }
    if (l0.id === "bike-osm") { show(l0, l.includes("k")); continue; }
    if ((b === "sat" || b === "s2" || b === "m15") && (l0.type === "fill" || l0.id === "park_outline" || l0.id === "building")) show(l0, false);
    if ((b === "sat" || b === "s2" || b === "m15") && PHOTO_HIDDEN.has(l0.id)) show(l0, false);
    if (!roads && !AREA_TYPES.has(l0.type)) show(l0, false);
    if (l0.id === "building-3d") show(l0, l.includes("d"));
  }
  if (b === "osm") osmLookStyle(s.layers, true);
  if (q.get("t") === "0") delete s.terrain;
}

performance.mark("pre-style");
const _st = await buildStyle(); performance.mark("style");
const startHash = location.hash.length > 3;
// a browser without WebGL (hardware acceleration off, a blocked graphics driver, remote
// desktop, a work policy) cannot draw the map: MapLibre throws and nothing else runs, which
// left a blank page with only the header. Say so, in place of the map.
function noMap(gl) {
  const el = document.createElement("div");
  el.className = "nomap"; el.setAttribute("role", "alert");
  el.innerHTML = gl
    ? `<h2>המפה לא נטענה</h2><p>הדפדפן הזה לא מצליח לצייר את המפה, כי WebGL (ציור בעזרת כרטיס המסך) כבוי או חסום בו.</p>
<p>מה אפשר לעשות:</p><ul>
<li>להפעיל האצת חומרה: בכרום ובאדג' בהגדרות, תחת "מערכת", להדליק את "האצת גרפיקה" (Hardware acceleration) ולהפעיל מחדש את הדפדפן. בפיירפוקס: הגדרות, "ביצועים".</li>
<li>לעדכן את הדפדפן ואת מנהל ההתקן (driver) של כרטיס המסך.</li>
<li>בחיבור מרחוק, במחשב וירטואלי או במחשב עבודה שחוסם זאת: לפתוח את האתר במחשב אחר או בטלפון.</li></ul>
<p>בדיקה מהירה: <a href="https://get.webgl.org/" target="_blank" rel="noopener">get.webgl.org</a></p>`
    : `<h2>המפה לא נטענה</h2><p>משהו השתבש בטעינת המפה. נסו לרענן את הדף או לפתוח אותו בדפדפן אחר.</p>`;
  $("map").appendChild(el);
  $("map-load")?.remove();
  document.body.classList.add("nomap-on");   // the map controls have nothing to work on
}
const hasGL = (() => { try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch (e) { return false; } })();
if (!hasGL) { noMap(true); throw new Error("no WebGL"); }
// The map opens with its centre at sea level and learns the ground's height only from the terrain tiles.
// A close view of high ground (Jerusalem, 780 m, times 1.5) then spends the whole load with its camera
// inside the hill: an empty or smeared screen until the first "idle", 5 to 8 seconds. So the head script
// (app.py _head_start) fetches the one terrain tile under the centre, and the camera starts at its height.
async function openAtGround() {
  if (!window.TOPO_GROUND || !_st.terrain) return;
  const c0 = map.getCenter(), h = await window.TOPO_GROUND;
  if (h == null) return;
  const lift = () => {
    // a viewer who already moved, or a tool that did, has a camera of their own
    const c = map.getCenter();
    if (!opening) { map.off("terrain", lift); map.off("moveend", lift); return; }
    if (map.isMoving() || Math.abs(map.transform.elevation) > 1 || Math.abs(c.lng - c0.lng) + Math.abs(c.lat - c0.lat) > 1e-4) return;
    const up = map.transform.clone();
    up.setElevation(h * (map.terrain ? map.terrain.exaggeration : _st.terrain.exaggeration));
    map._applyUpdatedTransform(up);
    map._update();
    performance.mark("ground");
  };
  // setTerrain and jumpTo read the height under the centre from tiles that are not here yet, and set 0
  map.on("terrain", lift); map.on("moveend", lift);
  lift();
}
// "המפה נטענת..." until the first tile of the map itself (not only of the terrain) is in
function loadNote() {
  const el = $("map-load");
  if (!el) return;
  const end = () => { map.off("sourcedata", on); clearTimeout(t); el.remove(); };
  const on = (e) => { if (e.tile && !["terrain", "shade", "contours"].includes(e.sourceId)) map.once("render", end); };
  const t = setTimeout(end, 20000);
  map.on("sourcedata", on);
}
let opening = true;   // see settleCenter
let map;
try {
map = new maplibregl.Map({
  container: "map", style: _st, hash: "map",
  center: [35.05, 31.6], zoom: 7.6, pitch: 45, bearing: -10,
  minZoom: 6.5, maxZoom: 18, maxPitch: 80, maxBounds: [[31.5, 27.8], [38.5, 35]],
  attributionControl: false, fadeDuration: 150,
  // keeping the camera centre at the ground made zooming jump as finer terrain tiles came in
  centerClampedToGround: false,
  cancelPendingTileRequestsWhileZooming: true,
});
} catch (e) { noMap(/webgl/i.test(e && e.message)); throw e; }
window.__map = map; performance.mark("map-ctor");
tunnels.clear(map);
// When the right-to-left plugin is in, the engine reads all its vector tiles again. Asked for before the map, as here, the
// worker has it before the first tile, so that one reload is only lost time: the tiles of the opening were read twice.
// (_rtlPluginLoaded in MapLibre 5.24.1; the first reload after the status turns to "loaded" is always that one)
map.once("style.load", () => {
  if (maplibregl.getRTLTextPluginStatus() !== "loading") return;
  for (const id of ["openmaptiles", "contours"]) {
    const t = map.style.tileManagers?.[id], reload = t?.reload;
    if (reload) t.reload = function (...a) {
      if (maplibregl.getRTLTextPluginStatus() !== "loaded") return reload.apply(this, a);
      delete t.reload;
    };
  }
});
openAtGround();
loadNote();
map.once("idle", () => performance.mark("first-idle"));   // the first full draw (perfbox.js, C3)
const scale = new maplibregl.ScaleControl({ unit: "metric" });
map.addControl(scale, "bottom-left");
// The scale bar measures two screen points with map.unproject on every "move".
// Over 3D terrain each unproject reads a pixel back from the GPU (readPixels),
// which stalls the frame; that was ~20% of main-thread time while flying.
// Even 4 refreshes a second kept it at 12%, so refresh it once a movement ends.
// A flight moves the camera with jumpTo, which fires "moveend" on every frame, so
// the scale waits for the flight to stop.
map.off("move", scale._onMove);
map.on("moveend", () => { if (!flight.isPlaying() && !sim.isPlaying() && !air.holdsCamera() && !p53.holdsCamera() && !walk.holdsCamera()) scale._onMove(); });
// credits always start open; on narrow screens MapLibre folds them to an (i)
// once the map is dragged, which the OSM attribution guidelines allow
// phones in landscape are wider than MapLibre's 640 px fold limit, so phones ask for compact
const attrib = new maplibregl.AttributionControl(
  EMBED ? { compact: false } : matchMedia("(max-width: 760px)").matches ? { compact: true } : {});
map.addControl(attrib, "bottom-right");
// phones: open, the credits grow to four lines over the middle of the map, so they fold to the
// (i) 6 s after the map is first drawn, on the first tap on the map and when a panel opens
// (docs/mobile-ux-plan.md A2); the (i) opens them again
function foldCredits() {
  const c = attrib._container;
  if (!EMBED && c && c.classList.contains("maplibregl-compact-show")) attrib._toggleAttribution();
}
if (!EMBED && matchMedia("(max-width: 760px)").matches) {
  map.once("idle", () => setTimeout(foldCredits, 6000));
  map.once("click", foldCredits);
}
esriSourceP.then((t) => {
  performance.mark("esri");
  const src = t && map.getSource("sat");
  if (src) { src.attribution = satAttr(t); attrib._updateAttributions(); }
});
const geo = new maplibregl.GeolocateControl({ trackUserLocation: false, showAccuracyCircle: true, fitBoundsOptions: { maxZoom: 14 } });
map.addControl(geo, "bottom-right");
geo._container.style.display = "none"; // driven by our own button

export { map };
export const OVERLAY_BEFORE = UNDER_OVER;

// wire the UI once the style is ready; "load" also waits for every tile in
// view (6-9 s at high pitch), and until then no button worked
await new Promise((r) => (map.isStyleLoaded() ? r() : map.once("style.load", r)));
performance.mark("ui-ready");
if (!startHash) map.fitBounds(ISRAEL, { padding: { top: 40, bottom: 80, left: 40, right: 360 }, pitch: 40, bearing: -10, duration: 0 });

// ---------- base maps and layers ----------
const LIBERTY_FILLS = (l) => l.type === "fill" || l.type === "fill-extrusion" || l.id === "park_outline";
const ours = new Set(["sat", "m15", "s2", "hillshade", "contour-lines", "contour-labels", "bike-osm"]);
let base = "terrain";
// whether the live map wears the OSM colours (earlyView may have put them in already)
let osmLooked = new URLSearchParams(location.search).get("b") === "osm";
let s2y = s2Year(new URLSearchParams(location.search).get("y"));
// imagery base maps: the vector base keeps its roads and names but not its area fills
const PHOTO = (b) => b === "sat" || b === "s2" || b === "m15";
function applyBase() {
  const style = map.getStyle();
  // only a real change: a layer with no "visibility" of its own is visible already, but setting it to
  // "visible" counts as a change, and the map then read every tile of the opening a second time
  const vis = (id, on) => {
    const l = map.getLayer(id), v = on ? "visible" : "none";
    if (l && (l.visibility || "visible") !== v) map.setLayoutProperty(id, "visibility", v);
  };
  for (const l of style.layers) {
    if (ours.has(l.id) || l.id.startsWith("x-")) continue;
    let on = true;
    if (PHOTO(base) && (l.type === "fill" || l.id === "park_outline")) on = false;
    if (PHOTO(base) && PHOTO_HIDDEN.has(l.id)) on = false;
    if (!$("l-roads").checked && !AREA_TYPES.has(l.type)) on = false;
    if (l.id === "building-3d") on = $("l-buildings").checked || walk.on();   // on the ground there are always buildings
    if (l.id === "building" && PHOTO(base)) on = false;
    if (walk.on() && l.id.startsWith("boundary")) on = false;   // above the buildings, they make the engine paint the ground twice
    if (walk.on() && l.id.startsWith("road_one_way")) on = false;
    vis(l.id, on);
  }
  vis("sat", !EMBED && (base === "sat" || base === "m15"));
  vis("m15", base === "m15");
  vis("x-m15-area", base === "m15");
  vis("s2", base === "s2");
  if (osmLooked !== (base === "osm")) {
    osmLooked = base === "osm";
    for (const id in OSM_LOOK) if (map.getLayer(id))
      for (const [p, v] of Object.entries(OSM_LOOK[id])) map.setPaintProperty(id, p, osmLooked ? v : LIBERTY_PAINT[id + "|" + p]);
  }
  tunnels.tint(PHOTO(base));
  rails.tint(PHOTO(base));
  bridges.tint();
  $("s2-box").hidden = base !== "s2";
  s2Note();
  timelapse.onBase();
  vis("hillshade", $("l-hillshade").checked && !(walk.on() && PHOTO(base)));   // on the ground the photo is enough, and the shade is painted anew with every tile
  vis("contour-lines", $("l-contours").checked);
  vis("contour-labels", $("l-contours").checked);
  vis("bike-osm", $("l-bike").checked);
  map.setPaintProperty("hillshade", "hillshade-exaggeration", base === "terrain" ? 0.5 : base === "streets" || base === "osm" ? 0.3 : 0.22);
  roadsSync();
  const dark = PHOTO(base);
  map.setPaintProperty("contour-lines", "line-color", ["case", ["==", ["get", "level"], 1],
    dark ? "rgba(255,240,210,.6)" : "rgba(120,80,40,.55)", dark ? "rgba(255,240,210,.3)" : "rgba(120,80,40,.28)"]);
  map.setPaintProperty("contour-labels", "text-color", dark ? "#fff3dc" : "#7a5530");
  map.setPaintProperty("contour-labels", "text-halo-color", dark ? "rgba(0,0,0,.6)" : "rgba(255,255,255,.85)");
}
// the 2015 photo button shows only when the server has its tiles
document.querySelector('#base button[data-base="m15"]').hidden = !meta.ortho2015;
document.querySelectorAll("#base button").forEach((b) => b.onclick = () => {
  document.querySelectorAll("#base button").forEach((x) => x.classList.toggle("on", x === b));
  base = b.dataset.base;
  if (base === "streets") $("l-contours").checked = false;
  if (base === "terrain") $("l-contours").checked = true;
  applyBase();
});
["l-roads", "l-contours", "l-hillshade", "l-buildings", "l-bike"].forEach((id) => ($(id).onchange = applyBase));
// Roads, names and borders: people did not find how to hide them, so the switch says its
// state in words, and the map controls carry a one-tap button for it (btn-labels)
function roadsSync() {
  const on = $("l-roads").checked;
  $("l-roads-s").textContent = on ? "מוצגים מעל המפה. כבו כדי לראות צילום או מפה נקיים." : "מוסתרים: המפה נקייה. הדליקו כדי להחזיר אותם.";
  $("btn-labels").classList.toggle("on", on);
  $("btn-labels").setAttribute("aria-pressed", String(on));
  $("btn-labels").title = on ? "הסתרת הכבישים, השמות והגבולות" : "הצגת הכבישים, השמות והגבולות";
}
$("btn-labels").onclick = () => {
  $("l-roads").checked = !$("l-roads").checked;
  $("l-roads").dispatchEvent(new Event("change", { bubbles: true }));
  toast($("l-roads").checked ? "הכבישים, השמות והגבולות מוצגים" : "הכבישים, השמות והגבולות מוסתרים");
};
// A note over the map when an imagery base silently shows something else, each with a
// one-click way out (each kind dismissed for the session):
//   s2   past z14.5 the 10 m mosaic is only enlarged, and buildings blur away
//   m15  outside the sheets built so far, the 2015 layer is empty and today's photo shows,
//        so it looks just like "צילום אוויר"; its covered area is outlined on the map
const notesOff = new Set();
let noteKind = null;
const m15Area = meta.ortho2015 && meta.ortho2015.bounds;
function m15Covers() {
  const [w, s0, e, n] = m15Area, c = map.getCenter();
  return c.lng >= w && c.lng <= e && c.lat >= s0 && c.lat <= n;
}
function s2Note() {
  noteKind = null;
  if (base === "s2" && map.getZoom() >= 14.5) noteKind = "s2";
  else if (base === "m15" && m15Area && !m15Covers()) noteKind = "m15";
  if (notesOff.has(noteKind)) noteKind = null;
  $("s2-note").hidden = !noteKind;
  if (noteKind === "s2") {
    $("s2-note-t").textContent = "בזום הזה תמונת הלוויין מטושטשת: כל פיקסל בה הוא 10 על 10 מטר, ולכן בתים לא נראים. צילום אוויר חד בהרבה, אבל רק מהשנים האחרונות.";
    $("s2-note-go").textContent = "הצגת צילום אוויר";
  } else if (noteKind === "m15") {
    $("s2-note-t").textContent = "צילום 2015 הוכן עד עכשיו רק לאזור ירושלים (המסגרת המקווקוות). כאן מוצג צילום האוויר העדכני, ולכן אין הבדל מ\"צילום אוויר\".";
    $("s2-note-go").textContent = "מעבר לירושלים";
  }
}
map.on("moveend", s2Note);
map.once("idle", s2Note);   // a link may open zoomed in, with no move
$("s2-note-x").onclick = () => { notesOff.add(noteKind); s2Note(); };
$("s2-note-go").onclick = () => {
  if (noteKind === "s2") document.querySelector('#base button[data-base="sat"]').click();
  else if (noteKind === "m15") map.fitBounds([[m15Area[0], m15Area[1]], [m15Area[2], m15Area[3]]], { padding: 40, duration: 1200 });
};
if (m15Area) {
  const [w, s0, e, n] = m15Area;
  map.addSource("x-m15-area", { type: "geojson", data: { type: "Feature", geometry: { type: "Polygon", coordinates: [[[w, s0], [e, s0], [e, n], [w, n], [w, s0]]] } } });
  map.addLayer({ id: "x-m15-area", type: "line", source: "x-m15-area", layout: { visibility: "none" },
    paint: { "line-color": "#fff", "line-width": 2, "line-dasharray": [3, 2], "line-opacity": 0.9 } }, "hillshade");
}
// Sentinel-2 year: the source is swapped whole so the credit line names the year shown
function setS2Year(y) {
  y = s2Year(y);
  $("s2y").value = S2_YEARS.indexOf(y);
  $("s2y-v").textContent = y;
  if (y === s2y) return;
  s2y = y;
  // layer ids only, and the layer spec from the layer itself: getStyle() serialised the
  // whole style three times per change
  const order = map.getLayersOrder();
  const above = order[order.indexOf("s2") + 1];
  const layer = map.getLayer("s2").serialize();
  map.removeLayer("s2");
  map.removeSource("s2");
  map.addSource("s2", s2Source(y));
  map.addLayer(layer, above);
  // the credits list only sources marked in use, which happens on the next render;
  // the control does not look again by itself, so ask once the map settles
  map.once("idle", () => attrib._updateAttributions());
}
$("s2y").max = S2_YEARS.length - 1;
// dragging shows the year at once and swaps the source when the slider is let go: each
// swap starts loading a whole year's tiles, dropped again at the next year passed
// (timelapse.js also listens to "input" here, to pause its playback)
$("s2y").oninput = () => { $("s2y-v").textContent = S2_YEARS[+$("s2y").value]; };
$("s2y").onchange = () => setS2Year(S2_YEARS[+$("s2y").value]);
setS2Year(s2y);
numedit.define("s2y", { set: setS2Year, get: () => s2y, parse: (t) => parseInt(t, 10), unit: "" });
applyBase();

// the header menu: help, about and the mouse setting
function menuShow(on) {
  $("menu").hidden = !on;
  $("btn-help").setAttribute("aria-expanded", String(on));
  $("btn-help").classList.toggle("on", on);
}
$("btn-help").onclick = () => menuShow($("menu").hidden);
document.addEventListener("pointerdown", (e) => { if (!$("menu").hidden && !e.target.closest("#menu-wrap")) menuShow(false); });
addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("menu").hidden) { menuShow(false); $("btn-help").focus(); } });

// ---------- 3D ----------
let is3d = true;
function exag() { return parseFloat($("exag").value); }
function set3d(on, animate = true) {
  is3d = on;
  $("btn-3d").classList.toggle("on", on);
  map.setTerrain(on ? { source: "terrain", exaggeration: exag() } : null);
  if (animate) map.easeTo({ pitch: on ? Math.max(map.getPitch(), 55) : 0, duration: 700 });
}
$("btn-3d").onclick = () => set3d(!is3d);
// setTerrain builds the terrain and its render targets anew, and a drag sends more input
// events than the map draws frames: apply the newest value once per frame, and slide the
// centre to the ground once the slider is let go (docs/perf-audit.md #8)
let exagRaf = 0;
$("exag").oninput = () => {
  $("exag-v").textContent = exag() + "×";
  $("bm-more-v").textContent = exag() + "×";
  if (exagRaf) return;
  exagRaf = requestAnimationFrame(() => {
    exagRaf = 0;
    if (is3d && !walk.on()) map.setTerrain({ source: "terrain", exaggeration: exag() });   // true proportions on the ground
    camUpdate();
  });
};
$("exag").onchange = () => { settleCenter(); if (walk.on()) toast("במבט מהקרקע הגבהים תמיד בפרופורציה האמיתית. ההגזמה תחול בחזרה למפה"); };

// The zoom "jump": with centerClampedToGround MapLibre re-reads the ground
// height under the centre on every frame, so as finer terrain tiles arrive
// during and after a zoom the view shifts, and at the end of a gesture it
// recomputes the zoom. We turn that off and, once a movement has ended,
// move the centre down to the ground without moving the camera at all.
// Until the map has first drawn in full, nobody has chosen this camera: the link gave the centre,
// and the map only now learns how high the ground there is. Sliding the centre then would open a
// tilted link over high ground more than a kilometre off (the Knesset, on a slow line), so the
// camera goes up instead and the centre stays.
map.on("movestart", (e) => { if (e.originalEvent) opening = false; });
function settleCenter(ev) {
  // the flight sets the centre itself (see cameraOptions in flight.js)
  if (!map.terrain || map.isMoving() || flight.holdsCamera() || sim.holdsCamera() || air.holdsCamera() || p53.holdsCamera() || walk.holdsCamera() || mousemode.orbiting()) return;
  const cur = map.transform;
  const e = map.terrain.getElevationForLngLatZoom(cur.center, cur.tileZoom);
  if (!Number.isFinite(e)) return;
  const first = opening;
  if (ev && ev.type === "idle") opening = false;
  if (Math.abs(e - cur.elevation) < 2) return;
  if (first) {
    const up = cur.clone();
    up.setElevation(e);
    map._applyUpdatedTransform(up);
    map._update();
    map.fire("move");   // markers were placed for the old height
    return;
  }
  // same camera position and direction; only the centre slides along the view ray
  const tr = cur.clone();
  tr.recalculateZoomAndCenter(map.terrain);
  // A flight keeps the ground height it started from, so one from low ground to a close view of
  // high ground (the Dead Sea to Jerusalem) ends with the camera under the terrain. The ray then
  // hits garbage (ground at -8,787 m was seen) and the map went blank: lift the camera instead,
  // same centre and zoom.
  const there = map.terrain.getElevationForLngLatZoom(tr.center, tr.tileZoom);
  if (!(Math.abs(tr.elevation - there) < 200)) {
    const up = cur.clone();
    up.setElevation(e);
    map._applyUpdatedTransform(up);
    map._update();
    map.fire("move");
    return;
  }
  // The ray hit (read from the GPU) and the DEM lookup above can differ by a few metres
  // for good, so the check above may never pass. When the ray gives the view we already
  // have, stop: a repaint would bring another "idle" and this would run forever
  // (about 55 frames a second with no input; docs/perf-audit.md #1).
  if (Math.abs(tr.zoom - cur.zoom) < 1e-4 && Math.abs(tr.center.lng - cur.center.lng) < 5e-6 &&
      Math.abs(tr.center.lat - cur.center.lat) < 5e-6) return;
  // not only a repaint: a link that opens close over high ground (zoom 17 in Jerusalem) chose its
  // tiles while the camera was still under the terrain, none, and stayed empty until the first move
  map._applyUpdatedTransform(tr);
  map._update();
  map.fire("move");   // the markers follow
}
map.on("moveend", settleCenter);
map.on("idle", settleCenter);
// Markers are placed on "move" only. The ground under a link's point often arrives after the last one, and the pin stayed
// tens of metres off until the map was first touched: once more when all is drawn.
map.once("idle", () => map.fire("move"));
compass.init(map);
$("btn-locate").onclick = () => geo.trigger();
// tilting by hand turns 3D on, so there is no "flat map at an angle" state to get lost in
map.on("pitchend", () => { if (!is3d && map.getPitch() > 20) set3d(true, false); });

// ---------- hover readout ----------
let hoverLL = null;
const readHover = latestOnly(async () => {
  if (!hoverLL) return;
  const { lng, lat } = hoverLL;
  const [e] = await call("elevations", { points: [[lng, lat]] });
  $("readout").textContent = (Number.isNaN(e) || e == null ? "אין נתוני גובה" : "גובה " + fmt.m(e)) + "  ·  \u2066" + fmt.coord(lng, lat) + "\u2069";
});
map.on("mousemove", (e) => { hoverLL = e.lngLat; readHover(); });
map.getCanvas().addEventListener("mouseleave", () => ($("readout").textContent = ""));

// ---------- explore mode ----------
const touchUI = matchMedia("(hover: none)").matches;
document.documentElement.classList.toggle("touch", touchUI);
if (touchUI)
  $("pt-hint").textContent = "הקישו על נקודה לגובה, שיפוע ונ\"צ. שתי אצבעות: גרירה למטה מטה את המפה, סיבוב מסובב אותה.";
let ptMarker = null, ptLL = null;
// phones: a low panel is as high as the first lines of the airspace or light rail card need, up to about half the screen
function avnPeek() {
  const c = $("lrt-card").hidden ? $("avn-card") : $("lrt-card");
  if (!phone.matches || sheetState() !== "peek" || c.hidden) return;
  sheet.scrollTop = 0;
  const rows = c.querySelectorAll(".avn-top,.avn-it>summary,#avn-card-body>div>p,#lrt-card .ov-h,#lrt-card li:first-child b,#lrt-card li:first-child span"), top = sheet.getBoundingClientRect().top;
  const b = [...rows].slice(0, 4).map((r) => r.getBoundingClientRect().bottom - top).filter((h) => h > 0 && h < innerHeight * .46);
  if (b.length) sheet.style.setProperty("--peek-h", Math.round(Math.max(170, ...b) + 8) + "px");
}
async function explorePoint(ll, { fly = false } = {}) {
  ptLL = ll;
  // a new point: the searched name (card heading and search box) belonged to the old one
  if (!$("pt-name").hidden && $("q").value === $("pt-name").textContent) $("q").value = "";
  $("pt-name").hidden = true;
  if (!ptMarker) {
    ptMarker = new maplibregl.Marker({ color: "#1d2420" });
    ptMarker.getElement().classList.add("pt-marker");   // hidden under an SDK host's card: false
  }
  ptMarker.setLngLat(ll).addTo(map);
  $("pt-card").hidden = false;
  // phones: a sheet that was closed or folded opens low, on the card's first lines
  const low = phone.matches && (document.body.classList.contains("sheet-closed") || sheetState() === "min");
  showPane("mode");
  if (low) sheetSet("peek");
  avnPeek();
  // phones: a point under the panel moves up into view (a search pick flies there itself)
  if (!fly && !restoring) keepVisible(ll);
  $("pt-ele").textContent = "...";
  // the place under the point (OVER: settlement, address, gush and helka); not in an embed
  if (!EMBED) placefacts.at(ll);
  // an open parcel card follows the new point (with the buildings layer on, its click already did);
  // left as it was, it showed the old parcel under the new point
  if (!EMBED && !restoring && !layerOn.buildings && !$("pc-card").hidden) parcelcard.openAt(ll);
  const p = await call("point", { lng: ll.lng, lat: ll.lat });
  $("pt-ele").textContent = Number.isNaN(p.ele) || p.ele == null ? "אין נתונים" : Math.round(p.ele).toLocaleString("he-IL");
  $("pt-slope").textContent = Number.isNaN(p.slope) ? "-" : fmt.pct(p.slope, 1) + " (" + Math.round(Math.atan(p.slope / 100) * 180 / Math.PI) + "°)";
  $("pt-aspect").textContent = p.slope < 1.5 || Number.isNaN(p.slope) ? "שטוח" : aspectName(p.aspect);
  $("pt-coord").textContent = fmt.coord(ll.lng, ll.lat);
}
$("pt-coord").onclick = () => {
  navigator.clipboard.writeText($("pt-coord").textContent).then(() => toastOk("הנ\"צ הועתק")).catch(() => toastErr("ההעתקה נכשלה"));
};
// latitude and longitude, UTM or ITM: one choice for every place that shows a point, kept in
// this browser and not in the link. An embed keeps the plain default.
if (EMBED) $("coord-fmt").remove();
else {
  for (const [id, name] of Object.entries(coords.FORMATS)) $("coord-fmt").add(new Option(name, id, false, id === coords.format()));
  $("coord-fmt").onchange = (e) => coords.setFormat(e.target.value);
  document.addEventListener("topo:coord-fmt", () => {
    if (ptLL) $("pt-coord").textContent = fmt.coord(ptLL.lng, ptLL.lat);
    camUpdate();
    ride.refreshPoints();
  });
}
$("pt-clear").onclick = () => {
  ptLL = null; ptMarker && ptMarker.remove(); $("pt-card").hidden = true;
  if (!$("pt-name").hidden && $("q").value === $("pt-name").textContent) $("q").value = "";
  $("pt-name").hidden = true;
  placefacts.clear();
  for (const id of ["wx-card", "rr-card", "aq-card", "o7l-card", "crl-card", "wf-card", "ov-card", "mt-card", "lrt-card", "tun-card", "sta-card", "brg-card", "rail-card", "pl-card", "fl-card", "moag-card", "kkl-card", "avn-card", "bm-card", "re-info", "bld-info", "pc-card"]) $(id).hidden = true;
  air.select(null);
  parcelsearch.clear();
  sheetClose(); state.touch();
};
// the full parcel card (deals, building, area) under the point's card, on demand
placefacts.init({ place: EMBED ? null : (p) => { modelreq.place(p); reports.place(p); }, more(id) { parcelcard.openParcel(id); $("pc-card").scrollIntoView({ behavior: "smooth", block: "start" }); } });
$("pt-view").onclick = () => { setMode("sight"); sight.placeObserver(ptLL); };
$("pt-from").onclick = () => { setMode("ride"); ride.setPoint("a", ptLL); };
$("pt-to").onclick = () => { setMode("ride"); ride.setPoint("b", ptLL); };

// ---------- modes ----------
const modules = { ride, sight, dominance, flight, drainage, sun, measure, sim, flt: air.tool, ...(EMBED ? {} : { crime, rulings, oct7, idf }), ...(P53 ? { p53 } : {}) };
// Real estate, building heights and aircraft now are layers, not modes (docs/ux-research.md phase 3):
// a toggle in the layers panel turns them on in any mode, their settings sit under the
// toggle, and in explore a click adds their card under the point's card.
const LAYER_MODS = { realestate: [realestate, "ly-re"], buildings: [buildings, "ly-bld"], air: [air, "ly-air"] };
let airLent = false;   // the aircraft were turned on by the view from the control tower, and go off with it
const layerOn = { realestate: false, buildings: false, air: false };
function layerMod(k, on) {
  if (k === "air" && !on) airLent = false;
  const [mod, id] = LAYER_MODS[k];
  $(id).checked = on;
  $(id + "-opts").hidden = !on;
  if (layerOn[k] === on) return;
  layerOn[k] = on;
  if (on) mod.activate(); else mod.deactivate();
  if (!on && k === "realestate") $("re-info").hidden = true;
  if (!on && k === "buildings") { $("bld-info").hidden = true; }
  // a point already picked in explore: the parcel card opens for it now, not only on the next
  // click; from another pane (the layers list) a notice leads to it
  if (on && k === "buildings" && mode === "explore" && ptLL && !restoring) {
    buildings.onClick({ lngLat: ptLL, point: map.project(ptLL) });
    if (pane !== "mode") notify("כרטיס החלקה נטען בחקירה, לנקודה שבחרתם", { action: { label: "הצגה", fn: () => showPane("mode") } });
  }
}
for (const k of Object.keys(LAYER_MODS)) $(LAYER_MODS[k][1]).onchange = (e) => layerMod(k, e.target.checked);
let mode = "explore";
export function setMode(m) {
  if (m === mode) return;
  if ([m, mode].some((k) => k === "sim" || k === "flight")) walk.release();   // these set their own camera limits
  modules[mode] && modules[mode].deactivate && modules[mode].deactivate();
  if (mode === "explore" && ptMarker) ptMarker.remove();
  mode = m;
  section.onMode(m);
  document.body.dataset.mode = m;
  document.querySelectorAll("#sheet section[data-panel]").forEach((s) => (s.hidden = s.dataset.panel !== m));
  if (m !== "explore" && !restoring) recentAdd(m);   // a shared link's tool is not one the viewer picked
  showPane("mode");
  if (m === "explore" && ptMarker && ptLL) ptMarker.addTo(map);
  // camera: the link being opened carries its own view, which a tool must not move
  modules[m] && modules[m].activate && modules[m].activate({ restoring, camera: restoring && startHash });
  below.sync();
}
// ---------- panes: one panel slot (docs/ux-research.md §4.3) ----------
// The side panel (the bottom sheet on phones) shows one pane at a time: "mode" (the active
// mode's section, explore included), "tools" (the list of all tools), "layers" (base map
// and data layers), "files" (route files, tracks.js), "export" (3D model, export3d.js) or "cut" (what the map shows, viewexport.js).
// A mode keeps running on the map while another pane is shown; the nav bar and the tool
// chip bring its panel back. Graphs and players stay in the dock at the bottom.
const PANE_POPS = { layers: ["basemap", "layers"], files: ["trk-pop"], export: ["exp-pop"], cut: ["cut-pop"], tools: [], mode: [] };
const POP_CLOSE = { "trk-pop": "trk-close", "exp-pop": "exp-close", "cut-pop": "cut-close" };
let pane = "mode";
let lastShown = "";   // the pane and mode last shown, so a new one starts at its top
let thSrc = null, thQueued = false;   // the tool's hint strip (thSync, below)
let profArrived = null;   // a field picked by a ?p= link (profShow, below)
const PERF = !EMBED && new URLSearchParams(location.search).get("perf") === "1";   // perfbox.js
let restoring = true;   // true while state.restore applies a link (see the end of this file)
const popOpen = (id) => $(id) && !$(id).hidden;
function popHide(id) {
  if (!popOpen(id)) return;
  if (POP_CLOSE[id]) $(POP_CLOSE[id]).click();   // the module's own close tidies up (drawing, markers)
  else $(id).hidden = true;
}
// what the explore pane has to show: a picked point, a picked aircraft or a section being drawn
const exploreHas = () => !!ptLL || !$("air-card").hidden || ($("sec-draw") && !$("sec-draw").hidden);
function showPane(p) {
  for (const [q, ids] of Object.entries(PANE_POPS)) if (q !== p) ids.forEach(popHide);
  if (p === "layers") { $("basemap").hidden = false; $("layers").hidden = false; }
  if (p === "files" && !popOpen("trk-pop")) $("btn-files").click();
  if (p === "export" && !popOpen("exp-pop")) $("btn-export").click();
  pane = p;
  document.body.dataset.pane = p;
  if (p !== "mode" || mode !== "explore" || exploreHas()) sheetOpen(); else sheetClose();
  // phones: the layers pane opens at half height, so a layer turned on shows on the map above
  // it (docs/mobile-ux-plan.md A6); a drag on the handle makes it tall
  // phones: a panel a link opens (its tool, its point) starts folded, so the shared map is seen first
  // (an embed is the exception: its page chose the tool, so its panel with the instructions
  // shows, unless the frame is too short to leave room for the map)
  if (restoring && phone.matches && !document.body.classList.contains("sheet-closed") && !(EMBED && innerHeight >= 420)) sheetSet("min");
  // another pane, or another tool's panel, starts at its top (its title and instructions),
  // not at the scroll the tools list was left at (docs/mobile-ux-plan.md A4)
  const shown = p + ":" + mode;
  if (p !== "mode" || shown !== lastShown) sheet.scrollTop = 0;
  lastShown = shown;
  if (phone.matches) foldCredits();
  navSync();
}
// a module may open its panel itself (tracks.js on a dropped file, export on a link),
// and a panel's own × closes it: follow both
function popsWatch() {
  for (const [q, ids] of Object.entries(PANE_POPS)) {
    if (q !== pane && ids.some(popOpen)) return showPane(q);
  }
  if (PANE_POPS[pane].length && !PANE_POPS[pane].some(popOpen)) showPane("mode");
}
// the tools list: recents first (per viewer, not in the link)
const RECENT_KEY = "topo-recent-tools";
function recentGet() { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch { return []; } }
function recentAdd(k) {
  const r = [k, ...recentGet().filter((x) => x !== k)].slice(0, 4);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(r)); } catch {}
  recentDraw();
}
function recentDraw() {
  const box = $("tl-recent");
  box.innerHTML = "";
  for (const k of recentGet()) {
    const src = document.querySelector(`#sheet [data-pane="tools"] .tl-grid:not(#tl-recent):not(#tl-prof) [data-mode="${k}"], #sheet [data-pane="tools"] .tl-grid:not(#tl-recent):not(#tl-prof) [data-act="${k}"]`);
    if (!src) continue;
    const b = src.cloneNode(true);
    box.appendChild(b);
  }
  $("tl-recent-box").hidden = !box.children.length;
  wireTools(box);
}
// a layer's row at the top of the pane, under the search button and chips that stay in place
function toLayer(id) {
  $(id).closest("label").scrollIntoView({ block: "start" });
  const under = $("ly-top").getBoundingClientRect().bottom + 6 - $(id).closest("label").getBoundingClientRect().top;
  if (under > 0) sheet.scrollTop -= under;
}
// shortcuts in the tools list that are not modes
let cutter = null;
const ACTS = {
  section() {
    setMode("explore");
    if (!$("sec-start").hidden) $("sec-start").click();
    showPane("mode");
    // the drawing instructions sit under an earlier point's card: bring them to the top
    const d = $("sec-draw");
    if (d && !d.hidden) sheet.scrollTop += d.getBoundingClientRect().top - sheet.getBoundingClientRect().top - 34;
  },
  timelapse() {
    const b = document.querySelector('#base button[data-base="s2"]');
    if (!b.classList.contains("on")) b.click();
    if ($("tl-bar").hidden) $("tl-play").click();
    showPane("mode");
  },
  export() { showPane("export"); },
  // the layers on the map, cut to the rectangle in sight; its code is read on the first opening
  cut() {
    cutter = cutter || import("./viewexport.js").then((m) => { m.init(map, { free: cutArea, is3d: () => is3d, flat: () => { set3d(false, false); map.easeTo({ pitch: 0, bearing: 0, duration: 700 }); }, contours: CONTOUR_STEPS, maxzoom: meta.maxzoom }); return m; });
    cutter.then((m) => { m.open(); showPane("cut"); }).catch(() => { cutter = null; notify("הכלי לא נטען. נסו שוב.", { error: true }); });
  },
  // the two data layers: turn on, and show their settings in the layers pane
  re() { layerMod("realestate", true); showPane("layers"); layerpanel.openGroupOf("ly-re"); toLayer("ly-re"); },
  bld() { layerMod("buildings", true); showPane("layers"); layerpanel.openGroupOf("ly-bld"); toLayer("ly-bld"); },
  bm() {
    showPane("layers"); layerpanel.openGroupOf("ly-bm");
    bldmodels.fromTools().catch(() => notify("המודלים לא נטענו. נסו שוב.", { error: true })).then(() => toLayer("ly-bm"));
  },
  cam() { $("btn-cam").click(); showPane("mode"); },
  walk() { sheetClose(); walk.open(); },
  // a GIS layer from a file on this device (filelayers.js): the layers pane at "השכבות שלי", and the file picker
  filelayer() { showPane("layers"); const g = $("lg-mine"); if (g) { g.open = true; $("fl-foot")?.scrollIntoView({ block: "center" }); } filelayers.pick(); },
};
function wireTools(root) {
  root.querySelectorAll(".tl-item").forEach((b) => (b.onclick = () => {
    if (b.dataset.mode) {
      if (b.dataset.mode === mode) showPane("mode");
      else setMode(b.dataset.mode);
    } else {
      if (!["export", "cam"].includes(b.dataset.act)) recentAdd(b.dataset.act);
      ACTS[b.dataset.act]();
    }
  }));
}
// the nav bar (bottom on phones, a rail on the start side on computers)
const NAV_TOOLS_HTML = $("nav-tool-ic").innerHTML;
function navSync() {
  const tool = mode !== "explore";
  const open = !document.body.classList.contains("sheet-closed");
  // an item is lit only while its panel is open; with the panel closed the bar is at rest (explore lit when no tool runs)
  // phones: while a tool runs, the tools item is lit with its panel (or with the bar at rest),
  // never explore, so the bar says that a tool is on (docs/mobile-ux-plan.md A9)
  const toolLit = tool && phone.matches;
  const on = !open ? { explore: !tool, tools: toolLit } : { explore: pane === "mode" && !tool, layers: pane === "layers", files: pane === "files",
    tools: pane === "tools" || pane === "export" || pane === "cut" || (toolLit && pane === "mode") };
  document.querySelectorAll("#modes [data-nav]").forEach((b) => {
    b.classList.toggle("on", !!on[b.dataset.nav]);
    b.setAttribute("aria-pressed", String(!!on[b.dataset.nav]));
  });
  // the tools item stays "כלים" and always opens the list; the chip is the way back to a running tool
  const src = tool && document.querySelector(`#sheet [data-pane="tools"] [data-mode="${mode}"]`);
  $("nav-tool-ic").innerHTML = NAV_TOOLS_HTML;
  $("nav-tool-l").textContent = "כלים";
  $("modes").querySelector('[data-nav="tools"]').classList.toggle("running", !!src);
  // the chip: a tool runs but its panel is not the one in view
  const chip = tool && (pane !== "mode" || !open);
  $("tool-chip").hidden = !chip;
  if (src) { $("chip-ic").innerHTML = src.querySelector("svg").outerHTML; $("chip-name").textContent = src.textContent.trim(); }
  const xl = src ? `יציאה מ${src.textContent.trim()}` : "יציאה מהכלי";
  $("chip-x").title = xl; $("chip-x").setAttribute("aria-label", xl);
  // the tools list says which tool is running, with a way back to it and a way out
  $("tl-running").hidden = !src;
  if (src) $("tl-run-name").innerHTML = `<b>${src.textContent.trim()}</b>`;
  document.querySelectorAll('#sheet [data-pane="tools"] .tl-item[data-mode]').forEach((b) => b.classList.toggle("running", tool && b.dataset.mode === mode));
  thQueue();
}
document.querySelectorAll("#modes [data-nav]").forEach((b) => (b.onclick = () => {
  const n = b.dataset.nav, closed = document.body.classList.contains("sheet-closed");
  if (n === "share") return state.share();
  if (n === "explore") {
    if (mode !== "explore") return setMode("explore");
    if (pane !== "mode") return showPane("mode");
    if (!closed) return sheetMin();
    return sheetOpen();
  }
  if (n === "tools") {
    // always the list of tools (a running tool keeps running; the chip brings its panel back);
    // a second press closes the list
    if (pane === "tools" && !closed) return mode !== "explore" ? sheetClose() : showPane("mode");
    return showPane("tools");
  }
  // layers and files: a second press closes the pane
  showPane(pane === n && !closed ? "mode" : n);
}));
$("tools-close").onclick = () => showPane("mode");
$("basemap-close").onclick = () => showPane("mode");
$("layers-close").onclick = () => showPane("mode");
$("chip-back").onclick = () => showPane("mode");
// leaving a tool closes the panel; an old explore point stays on the map but its card does not pop back
$("chip-x").onclick = () => { setMode("explore"); sheetClose(); };
$("sheet-tools").onclick = () => showPane("tools");
$("tl-run-back").onclick = () => showPane("mode");
$("tl-run-x").onclick = () => { setMode("explore"); showPane("tools"); };
// the old buttons (#legacy-tools) still open their panels when a module clicks them
$("btn-base").onclick = $("btn-layers").onclick = () => showPane("layers");
function panesInit() {
  // the floating panels move into the side panel, where they are panes
  for (const ids of Object.values(PANE_POPS)) for (const id of ids) if ($(id)) sheet.appendChild($(id));
  const obs = new MutationObserver(popsWatch);
  for (const ids of Object.values(PANE_POPS)) for (const id of ids) $(id) && obs.observe($(id), { attributes: true, attributeFilter: ["hidden"] });
  new MutationObserver(navSync).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  wireTools($("sheet").querySelector('[data-pane="tools"]'));
  // a profile's tools and layers first (profiles.js); after the wiring above, since it copies the buttons
  profiles.init({ wireTools, openMenu: () => menuShow(true), closeMenu: () => menuShow(false), arrived: (p) => { profArrived = p; } });
  recentDraw();
  navSync();
}
map.on("click", (e) => {
  const plane = mode === "explore" && airsky.hit(e.point);   // an aircraft in the sky of the ground view
  if (plane) return air.select(plane);
  if (walk.onMapClick(e)) return;   // picking where to stand, or a click on the sky from the ground
  if (exp3d.isDrawing()) return;   // drawing the export polygon takes the clicks
  if (section.onMapClick(e)) return;
  if (pane === "cut") return;   // the frame is moved by drags, and a drag that ends short is a click: it must not open a card over the tool
  if (mode === "explore") {
    // one card: the point, then a station, OVER features, a price area, the parcel
    // an aircraft under the click: its card alone, not the ground under it
    if (layerOn.air && air.onClick(e)) return;
    if (plugins.clusterClick(e)) return;   // a cluster of plugin points: zoom in to it
    if (welfare.clusterClick(e)) return;   // a cluster of welfare frames: the same
    if (below.on() && stations.onMapClick(e)) { for (const m of [tunnels, bridges, rails, bldmodels]) m.hide && m.hide(); explorePoint(e.lngLat); return; }   // what is above is not there to be clicked
    weather.onMapClick(e);
    radar.onMapClick(e);
    airq.onMapClick(e);
    const o7hit = !EMBED && oct7.layerClick(e);
    if (!EMBED) crime.layerClick(e);
    welfare.onMapClick(e);
    overlayers.onMapClick(e);
    trails.onMapClick(e);
    const lrtHit = !EMBED && lightrail.onMapClick(e);
    if (stations.onMapClick(e)) for (const m of [tunnels, bridges, rails]) m.hide();   // under everything else, and seen through it
    else { tunnels.onMapClick(e); if (below.on()) bridges.hide(); else bridges.onMapClick(e); if (lrtHit) rails.hide(); else rails.onMapClick(e); }
    plugins.onMapClick(e);
    filelayers.onMapClick(e);
    moag.onMapClick(e);
    if (!EMBED) kkl.onMapClick(e);
    if (!EMBED) aviation.onMapClick(e);
    if (!EMBED && !below.on()) bldmodels.onMapClick(e, o7hit);
    if (layerOn.realestate) realestate.onClick(e);
    if (layerOn.buildings) buildings.onClick(e);
    explorePoint(e.lngLat);
  } else modules[mode].onClick && modules[mode].onClick(e);
});
// ---------- bottom sheet (phones) ----------
// Three heights: folded (.min, the title only), half (default) and full (.full, up to the
// search bar). The CSS sets each height; dragging the handle follows the finger and then
// settles on the nearest one, a quick swipe moves one step, and a tap folds or unfolds.
const sheet = $("sheet");
const phone = matchMedia("(max-width: 760px)");
// phones on their side: the panel is at the start side, beside the map, not under it, and
// the nav bar is a rail on the start edge (docs/mobile-ux-plan.md B6)
const sideSheet = matchMedia("(max-width: 760px) and (max-height: 500px)");
function sheetSet(st) {
  sheet.classList.toggle("min", st === "min");
  sheet.classList.toggle("peek", st === "peek");   // phones: a click's card, its first lines
  sheet.classList.toggle("full", st === "full");
  document.body.classList.toggle("sheet-min", st === "min");
  document.body.classList.toggle("sheet-full", st === "full");
  if (st === "min") sheet.scrollTop = 0;   // folded, it shows its title
  if (st !== "peek") sheet.style.removeProperty("--peek-h");   // the layers pane's low height (B1)
}
const sheetState = () => (sheet.classList.contains("min") ? "min" : sheet.classList.contains("peek") ? "peek" : sheet.classList.contains("full") ? "full" : "half");
function sheetMin(on = sheetState() !== "min") { sheetSet(on ? "min" : "half"); }
function sheetOpen() {
  document.body.classList.remove("sheet-closed");
  sheetSet("half");
}
function sheetClose() { sheetSet("half"); document.body.classList.add("sheet-closed"); }
$("sheet-close").onclick = sheetClose;
export { sheetMin };
// the gap the panel keeps from the bottom: the mode bar's top plus 8 px (the mode bar
// itself rises above the Android gesture bar by the safe-area inset)
const modesEl = $("modes");
function measureModes() {
  if (!phone.matches || !modesEl.offsetParent) return;
  // on its side the nav bar is a rail on the start edge: the panel goes down to the bottom
  if (sideSheet.matches) { document.documentElement.style.setProperty("--sheet-bot", "max(8px, env(safe-area-inset-bottom))"); return; }
  const r = modesEl.getBoundingClientRect();
  const vh = window.visualViewport ? visualViewport.height : innerHeight;
  if (r.height) document.documentElement.style.setProperty("--sheet-bot", Math.round(Math.max(innerHeight, vh) - r.top + 8) + "px");
}
new ResizeObserver(measureModes).observe(modesEl);
// computers: the brand heads the nav rail and the help menu ends it, so the search box
// lines up with the panel; phones keep them in the top row. --sr-h is the open search
// list's height, which moves the panel down below it.
// the inline script after #modes may already have moved the brand into the rail
const brandEl = document.querySelector("#top > .brand, #modes > .brand"), menuWrap = $("menu-wrap"), topEl = $("top");
function railPlace() {
  if (phone.matches) { topEl.prepend(menuWrap); topEl.prepend(brandEl); }
  else { modesEl.prepend(brandEl); modesEl.append(menuWrap); }
}
phone.addEventListener("change", railPlace);
railPlace();
const srEl = $("sr");
new ResizeObserver(() => {
  const h = srEl.hidden || phone.matches ? 0 : srEl.offsetHeight;
  document.documentElement.style.setProperty("--sr-h", h ? h + "px" : "0px");
}).observe(srEl);
// desktop: docks and the tool chip start beside the tool column (the map controls)
const toolsEl = $("tools");
function measureLeftBar() {
  if (phone.matches) return;
  document.documentElement.style.setProperty("--lbar-w", Math.round(toolsEl.getBoundingClientRect().right + 10) + "px");
}
new ResizeObserver(measureLeftBar).observe(toolsEl);
addEventListener("resize", measureLeftBar);
measureLeftBar();
addEventListener("resize", measureModes);
measureModes();
// phones: the low "peek" panel does not scroll (overflow hidden), so a finger that tries
// to scroll it, a tap on its text, or a wheel opens it to half, where it scrolls as usual
let peekY = null;
sheet.addEventListener("touchstart", (e) => { peekY = sheetState() === "peek" ? e.touches[0].clientY : null; }, { passive: true });
sheet.addEventListener("touchmove", (e) => {
  if (peekY == null || e.target.closest("#sheet-grip")) return;
  if (peekY - e.touches[0].clientY > 10) { peekY = null; sheetSet("half"); }
}, { passive: true });
sheet.addEventListener("click", (e) => {
  if (sheetState() === "peek" && !e.target.closest("button, a, input, select, label, #sheet-grip, [tabindex]")) sheetSet("half");
});
sheet.addEventListener("wheel", (e) => { if (sheetState() === "peek" && e.deltaY > 0) sheetSet("half"); }, { passive: true });
// dragging the panel: from the handle (pointer events) and, on touch, from its title rows or
// its content (below); dragStart/dragMove/dragEnd are shared
function dragStart(y) { return { y, t: Date.now(), h: sheet.offsetHeight, st: sheetState(), moved: false }; }
function dragMove(g, y) {
  const dy = y - g.y;
  if (!g.moved && Math.abs(dy) < 8) return;
  g.moved = true;
  // follow the finger, from the folded height up to the full one
  const top = sheet.getBoundingClientRect().bottom;
  const h = Math.max(52, Math.min(top - 62, g.h - dy));
  sheet.classList.add("drag");
  sheet.classList.remove("min", "full", "peek");
  sheet.style.maxHeight = h + "px";
}
function dragEnd(g, y) {
  if (!g.moved) { sheetSet(g.st === "min" || g.st === "peek" ? "half" : "min"); return; }
  const h = sheet.offsetHeight;
  sheet.style.maxHeight = "";
  sheet.classList.add("drag");
  const dy = y - g.y, order = ["min", "half", "full"], i = Math.max(0, order.indexOf(g.st));
  // measure the height the CSS gives each state (transitions are off while .drag is on)
  const heights = {};
  for (const st of order) { sheetSet(st); heights[st] = sheet.offsetHeight; }
  sheetSet(g.st === "peek" ? "min" : g.st);
  // start the transition from where the finger left the panel
  sheet.style.maxHeight = h + "px";
  sheet.offsetHeight;
  sheet.classList.remove("drag");
  sheet.style.maxHeight = "";
  if (Date.now() - g.t < 250 && Math.abs(dy) > 25) {
    let st = order[Math.max(0, Math.min(2, i + (dy < 0 ? 1 : -1)))];
    if (st === "full" && heights.full - heights.half < 4) st = "half";
    sheetSet(st);
    return;
  }
  let best = "min";
  for (const st of order) if (Math.abs(heights[st] - h) < Math.abs(heights[best] - h)) best = st;
  // the content may be shorter than the full height: then half is enough
  if (best === "full" && heights.full - heights.half < 4) best = "half";
  sheetSet(best);
}
let grip = null;
const gripEl = $("sheet-grip");
gripEl.addEventListener("pointerdown", (e) => {
  grip = dragStart(e.clientY);
  gripEl.setPointerCapture(e.pointerId);
});
gripEl.addEventListener("pointermove", (e) => { if (grip) dragMove(grip, e.clientY); });
function gripEnd(e) {
  if (!grip) return;
  const g = grip;
  grip = null;
  dragEnd(g, e.clientY);
}
gripEl.addEventListener("pointerup", gripEnd);
gripEl.addEventListener("pointercancel", (e) => { if (grip) { grip.moved = true; gripEnd(e); } });
// phones: the panel also drags like the platforms' sheets (docs/mobile-ux-plan.md B2): from its
// title rows (the pane title, the tool's strip) up or down, and down from anywhere in its
// content while that is scrolled to its top. Sliders, chip rows and other sideways scrollers
// keep the finger, and so does a sideways move.
let tdrag = null;
sheet.addEventListener("touchstart", (e) => {
  tdrag = null;
  if (!phone.matches || sideSheet.matches || e.touches.length !== 1) return;
  const el = e.target;
  if (el.closest("#sheet-grip, input[type=range], .chips, .seg, #base, textarea, select, .dock")) return;
  const t = e.touches[0];
  const head = !!el.closest(".ph, h2, #tool-hint, #ly-top > h3") && !el.closest("button, a, input, label");
  tdrag = { x: t.clientX, y: t.clientY, head, top: sheet.scrollTop <= 0, g: null };
}, { passive: true });
sheet.addEventListener("touchmove", (e) => {
  if (!tdrag) return;
  const t = e.touches[0], dx = t.clientX - tdrag.x, dy = t.clientY - tdrag.y;
  if (!tdrag.g) {
    if (Math.abs(dy) < 8 || Math.abs(dy) < Math.abs(dx)) { if (Math.abs(dx) > 8) tdrag = null; return; }
    const st = sheetState();
    const down = dy > 0 && st !== "min" && (tdrag.head || (tdrag.top && sheet.scrollTop <= 0));
    // up: from a title row, or anywhere on the folded panel (the low card has its own rule above)
    const up = dy < 0 && st !== "peek" && st !== "full" && (tdrag.head || st === "min");
    if (!down && !up) { tdrag = null; return; }
    tdrag.g = dragStart(tdrag.y);
  }
  e.preventDefault();
  dragMove(tdrag.g, t.clientY);
}, { passive: false });
function touchDragEnd(e) {
  if (tdrag && tdrag.g) { const g = tdrag.g; g.moved = true; dragEnd(g, e.changedTouches[0].clientY); }
  tdrag = null;
}
sheet.addEventListener("touchend", touchDragEnd);
sheet.addEventListener("touchcancel", touchDragEnd);
// moving the map is a sign the user wants to see it: fold the panel out of the way
map.on("dragstart", () => { if (phone.matches) sheetMin(true); });
map.on("zoomstart", (e) => { if (phone.matches && e.originalEvent) sheetMin(true); });
// keep the elevation profile, the credits and the tool column just above the panel,
// whatever its height; the tool column goes when it has less than two rows of room
// The observer fires on every frame of the panel's open/close animation: write a variable
// on :root (a style pass over the whole page) only when its value changed (docs/perf-audit.md #20)
const rootVar = (k, v) => { if (rootVar[k] !== v) { rootVar[k] = v; document.documentElement.style.setProperty(k, v); } };
let dockWas = 0;
function sheetSpace() {
  const h = sheet.offsetHeight;
  // an open dock (profile, section, panorama, flight player) on top of the panel
  const dock = Math.max(0, ...[...document.querySelectorAll(".dock")].map((d) => d.offsetHeight));
  // phones: a dock that opens folds the panel, so the map keeps room between them, whichever
  // way the dock was opened (docs/mobile-ux-plan.md A5)
  if (dock && !dockWas && phone.matches && !sideSheet.matches && !document.body.classList.contains("sheet-closed") &&
      !["min", "peek"].includes(sheetState())) sheetSet("min");
  dockWas = dock;
  document.body.classList.toggle("dock-on", dock > 0);   // the dock and the panel join (C1, CSS)
  rootVar("--sheet-h", h + "px");
  rootVar("--dock-h", (dock ? dock + 8 : 0) + "px");
  // the room between the tool column's top (66 px) and the panel's top, less a 10 px gap
  const r = sheet.getBoundingClientRect();
  document.body.classList.toggle("tools-hide", phone.matches && h > 0 && r.left < 60 && r.top - dock - 106 < 88);
}
// phones: the on-screen keyboard (docs/mobile-ux-plan.md B7). Chrome on Android and Safari keep
// the page height when it opens, so dvh does not shrink: --kb is the height it covers. The
// search list stops above it, and while a field of the panel has the focus the panel rides
// above it, with the field scrolled into view.
const vv = window.visualViewport;
function kbSpace() {
  const kb = vv && phone.matches ? Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)) : 0;
  rootVar("--kb", kb + "px");
  const open = kb > 80;
  document.body.classList.toggle("kb", open);
  const f = document.activeElement;
  const inSheet = open && f && sheet.contains(f) && f.matches("input, textarea, select");
  document.body.classList.toggle("kb-in", !!inSheet);
  if (inSheet) setTimeout(() => {
    const r = f.getBoundingClientRect(), s = sheet.getBoundingClientRect();
    if (r.bottom > s.bottom - 4 || r.top < s.top + 30) f.scrollIntoView({ block: "center" });
  }, 260);
}
if (vv) { vv.addEventListener("resize", kbSpace); vv.addEventListener("scroll", kbSpace); }
document.addEventListener("focusin", () => setTimeout(kbSpace, 50));
document.addEventListener("focusout", () => setTimeout(kbSpace, 50));
const spaceObs = new ResizeObserver(sheetSpace);
spaceObs.observe(sheet);
document.querySelectorAll(".dock").forEach((d) => spaceObs.observe(d));
addEventListener("resize", sheetSpace);
// Phones: the part of the map that the top row, the panel, a dock and the nav bar leave
// visible, in screen pixels, so a picked place or point lands where it can be seen
// (docs/mobile-ux-plan.md A1). The panel is measured at the height it is heading to, not
// the one its transition has reached.
function freeArea() {
  const c = map.getContainer(), W = c.clientWidth, H = c.clientHeight;
  const a = { l: 0, t: Math.round($("top").getBoundingClientRect().bottom) + 8, r: W, b: H };
  const nav = modesEl.getBoundingClientRect();
  if (nav.height) { if (sideSheet.matches) a.r = Math.min(a.r, nav.left); else a.b = Math.min(a.b, nav.top); }
  if (!document.body.classList.contains("sheet-closed")) {
    sheet.classList.add("drag");
    const s = sheet.getBoundingClientRect();
    sheet.classList.remove("drag");
    if (sideSheet.matches) a.r = Math.min(a.r, s.left); else a.b = Math.min(a.b, s.top);
  }
  for (const d of document.querySelectorAll(".dock")) {
    if (!d.offsetHeight) continue;
    const r = d.getBoundingClientRect();
    if (r.width > W / 2) a.b = Math.min(a.b, r.top);
  }
  const bar = $("avn-bar");   // the airspace key, over the panel on phones
  if (bar && phone.matches && bar.offsetHeight) a.b = Math.min(a.b, bar.getBoundingClientRect().top);
  if (a.b - a.t < 80) a.b = a.t + 80;   // never aim at a sliver
  return a;
}
// the same for the download of what the map shows, on computers too: there the panel and the rail are at the side
function cutArea() {
  if (phone.matches) return freeArea();
  const c = map.getContainer(), side = [modesEl, ...(document.body.classList.contains("sheet-closed") ? [] : [sheet])];
  const wide = [...document.querySelectorAll(".dock")].filter((d) => d.offsetHeight && d.getBoundingClientRect().width > c.clientWidth / 2);
  return { l: 0, t: 0, r: Math.min(c.clientWidth, ...side.map((e) => e.getBoundingClientRect().left)), b: Math.min(c.clientHeight, ...wide.map((d) => d.getBoundingClientRect().top)) };
}
// the offset for flyTo that puts its target in the middle of that area (computers: none)
function freeOffset() {
  if (!phone.matches) return [0, 0];
  const a = freeArea(), c = map.getContainer();
  return [Math.round((a.l + a.r - c.clientWidth) / 2), Math.round((a.t + a.b - c.clientHeight) / 2)];
}
// fitBounds padding that keeps the bounds inside that area (computers: the same on every side)
function freePadding(px) {
  if (!phone.matches) return px;
  const a = freeArea(), c = map.getContainer();
  return { top: a.t + 12, bottom: c.clientHeight - a.b + 12, left: a.l + 12, right: c.clientWidth - a.r + 12 };
}
// a point outside that area (a tap low on the map, now under the panel) moves into its middle
// (easeTo with an offset, not panBy: in a tilted view a pixel pan overshoots)
function keepVisible(ll) {
  // an SDK host without our card (card: false) handles clicks itself: the map must stay put
  if (!phone.matches || walk.on() || document.documentElement.classList.contains("sdk-nocard")) return;
  const a = freeArea(), p = map.project(ll), m = 24;
  if (p.x >= a.l + m && p.x <= a.r - m && p.y >= a.t + m && p.y <= a.b - m) return;
  map.easeTo({ center: ll, offset: freeOffset(), duration: 350 });
}
// ---------- phones: a running tool's instruction stays in view (docs/mobile-ux-plan.md B4) ----------
// A tool that waits for taps on the map has a hint in its panel; on phones it moves into a
// strip at the top of the panel (#tool-hint, under the handle), which stays in view when the
// panel is folded or scrolled, with the tool's name and its finish button. The panel's own
// hint is mirrored, so the modules keep writing to it as before.
const TH_SRC = { ride: ["#ride-hint"], sight: ["section[data-panel=sight] .hint"], drainage: ["#dr-draw-hint"],
  measure: ["#ms-hint"], flight: ["#fly-hint"], explore: ["#sec-hint"] };
const TH_DONE = { measure: "ms-done", explore: "sec-done" };
const thShown = (el) => !!el && !!el.textContent.trim() && !el.closest("[hidden]");
function thSync() {
  thQueued = false;
  const box = $("tool-hint");
  let src = null;
  if (phone.matches && pane === "mode") for (const sel of TH_SRC[mode] || []) {
    src = [...document.querySelectorAll(sel)].find(thShown);
    if (src) break;
  }
  if (thSrc && thSrc !== src) thSrc.classList.remove("th-src");
  thSrc = src;
  document.body.classList.toggle("th-on", !!src);
  if (!src) { if (!box.hidden) box.hidden = true; return; }
  src.classList.add("th-src");
  const item = document.querySelector(`#sheet [data-pane="tools"] [data-mode="${mode}"]`);
  const name = mode === "explore" ? "חתך שטח" : item ? item.textContent.trim() : "";
  if ($("th-name").textContent !== name) $("th-name").textContent = name;
  const text = src.textContent.trim();
  if ($("th-text").textContent !== text) $("th-text").textContent = text;
  const done = TH_DONE[mode] && $(TH_DONE[mode]), d = $("th-done");
  const showDone = !!done && !done.closest("[hidden]");
  d.hidden = !showDone;
  if (showDone) { if (d.textContent !== done.textContent) d.textContent = done.textContent; d.disabled = done.disabled; }
  if (box.hidden) box.hidden = false;
  rootVar("--th-h", box.offsetHeight + "px");
}
function thQueue() { if (!thQueued) { thQueued = true; requestAnimationFrame(thSync); } }
$("th-done").onclick = () => { const d = TH_DONE[mode] && $(TH_DONE[mode]); if (d) d.click(); };
new MutationObserver((recs) => { if (recs.some((r) => !$("tool-hint").contains(r.target))) thQueue(); })
  .observe(sheet, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden", "disabled"] });
// ---------- phones: the layers pane keeps the map in view (docs/mobile-ux-plan.md B1) ----------
// A layer turned on by hand lowers the pane to the "shown now" chips, so the layer is seen at
// once; the chip's ◐ opens the opacity slider in a strip floating over the map (CSS), and the
// pane lowers the same way, so the layer is in view while the slider moves.
function layersPeek() {
  if (!phone.matches || sideSheet.matches || pane !== "layers" || document.body.classList.contains("sheet-closed")) return;
  const top = $("ly-top");
  if (!top || !top.offsetHeight) return;
  // scroll so the chips stick under the handle, then fold to them
  const lt = $("layers");
  if (sheet.scrollTop < lt.offsetTop) sheet.scrollTop = lt.offsetTop;
  sheet.style.setProperty("--peek-h", Math.round(24 + top.offsetHeight + 2) + "px");
  sheet.classList.add("peek"); sheet.classList.remove("min", "full");
  document.body.classList.remove("sheet-min", "sheet-full");
}
$("layers").addEventListener("change", (e) => {
  if (e.isTrusted && e.target.checked && !e.target.closest("#ly-op")) setTimeout(layersPeek, 60);
});
// a common-layer tile (C2) that turns its layer on does the same
$("basemap").addEventListener("click", (e) => {
  const t = e.isTrusted && e.target.closest(".lq");
  if (t && ($(t.dataset.for) || {}).checked) setTimeout(layersPeek, 60);
});
new MutationObserver(() => {
  document.body.classList.toggle("op-on", !$("ly-op").hidden);   // the map controls rise above the slider
  if (!$("ly-op").hidden) setTimeout(layersPeek, 30);
})
  .observe($("ly-op"), { attributes: true, attributeFilter: ["hidden"] });
if (phone.matches) sheetMin(true);

// ---------- camera panel: where the view is from ----------
const cam = $("cam");
let camLL = null;
function camUpdate() {
  if (cam.hidden) return;
  const tr = map.transform;
  camLL = tr.getCameraLngLat();
  const alt = tr.getCameraAltitude();
  const b = (map.getBearing() + 360) % 360;
  $("cam-needle").style.transform = `rotate(${b}deg)`;
  $("cam-bearing").textContent = Math.round(b) + "° " + aspectName(b);
  const p = map.getPitch();
  $("cam-pitch").textContent = p < 1 ? "מבט אנכי" : Math.abs(90 - p) < 0.6 ? "אל האופק" : p > 90 ? Math.round(p - 90) + "° מעל לאופק" : Math.round(90 - p) + "° מתחת לאופק";
  // the 3D scene stretches heights by the exaggeration; divide it out so the
  // numbers are real metres, like every other height in the app
  const k = map.terrain ? map.terrain.exaggeration : 1;   // 1 on the ground, whatever the slider says (walk.js)
  const ground = map.terrain ? map.terrain.getElevationForLngLatZoom(camLL, tr.tileZoom) : 0;
  $("cam-alt").textContent = fmt.m(alt / k);
  $("cam-agl").textContent = map.terrain ? fmt.m((alt - ground) / k) : "-";
  $("cam-coord").textContent = fmt.coord(camLL.lng, camLL.lat);
  $("cam-note").hidden = k === 1;
  $("cam-note").textContent = `הגבהים אמיתיים; התמונה מוגזמת לגובה פי ${k}.`;
}
let camRaf = 0;
map.on("move", () => { if (!cam.hidden && !camRaf) camRaf = requestAnimationFrame(() => { camRaf = 0; camUpdate(); }); });
map.on("idle", camUpdate);
function camShow(on) {
  cam.hidden = !on;
  $("btn-cam").classList.toggle("on", on);
  $("btn-cam").setAttribute("aria-pressed", on);
  localStorage.setItem("topo-cam", on ? "1" : "");
  camUpdate();
}
$("btn-cam").onclick = () => camShow(cam.hidden);
$("cam-close").onclick = () => camShow(false);
$("cam-coord").onclick = () => navigator.clipboard.writeText($("cam-coord").textContent).then(() => toastOk("הנ\"צ הועתק")).catch(() => toastErr("ההעתקה נכשלה"));
camShow(!!localStorage.getItem("topo-cam"));

ride.init(map);
sight.init(map);
dominance.init(map);
drainage.init(map);
realestate.init(map);
sun.init(map);
// police data through gov.il: never in an embed, like the welfare frames
if (EMBED) { document.querySelector(".tl-item[data-mode='crime']")?.remove(); $("ly-cr").closest("label").remove(); $("ly-cr-opts").remove(); }
else { crime.init(map, { beforeId: OVERLAY_BEFORE, pad: freePadding, reveal: () => { if (!phone.matches) return false; showPane("mode"); if (sheetState() !== "full") sheetSet("half"); return true; } }); crime.layerInit({ addLayerIds: layerpanel.addLayerIds, setMode }); }
// the rulings timeline: TAG-IT and gov.il layers, never in an embed
if (EMBED) document.querySelector(".tl-item[data-mode='rulings']")?.remove(); else rulings.init(map, { pad: freePadding, free: freeArea });
// oct7database (unofficial, shown with its owners' approval): never in an embed
if (EMBED) { document.querySelector(".tl-item[data-mode='oct7']")?.remove(); $("lg-war").remove(); }
else { oct7.init(map, { pad: freePadding, fold: sheetMin, setMode }); oct7.layerInit(map, { addLayerIds: layerpanel.addLayerIds }); }
// the IDF's own debriefs by community: never in an embed; the volunteers' October 7 layer steps aside meanwhile
if (EMBED) { document.querySelector(".tl-item[data-mode='idf']")?.remove(); document.querySelector("section[data-panel='idf']")?.remove(); }
else idf.init(map, { pad: freePadding, fold: sheetMin, quiet: oct7.layerQuiet });
// the company debrief "קרבות בלימה" (פלוגה א', גדוד 53): never in an embed, in no profile
if (!P53) { document.querySelector(".tl-item[data-mode='p53']")?.remove(); document.querySelector("section[data-panel='p53']")?.remove(); }
else p53.init(map, { pad: freePadding, fold: sheetMin });
buildings.init(map);
numedit.init();
mousemode.init(map);
weather.init(map);
// IMS rain radar, never in an embed (IMS has no terms for reuse)
if (EMBED) { $("ly-rr").closest("label").hidden = true; $("ly-aq").closest("label").hidden = true; $("ly-air").closest("label").hidden = true; $("ly-wf").closest("label").hidden = true; $("ly-lrt").closest("label").hidden = true; }
else { radar.init(map, { beforeId: OVERLAY_BEFORE }); airq.init(map); welfare.init(map); lightrail.init(map, { pad: freePadding }); }
overlayers.init(map);
satlayers.init(map, { beforeId: "hillshade" });
moag.init(map);
// KKL's layers: no licence beyond a disclaimer, so never in an embed (docs/kkl-layers.md)
if (EMBED) document.querySelectorAll("input[id^='kkl-']").forEach((i) => { i.closest("label").hidden = true; });
else kkl.init(map);
// airspace: gov.il data, never in an embed
if (EMBED) $("lg-air").remove();
else aviation.init(map, { at(ll) { if (mode !== "explore") setMode("explore"); explorePoint(ll, { fly: true }); } });
trails.init(map, meta.trails);
stations.init(map, { roads: () => $("l-roads").checked, offset: () => { const s = $("sheet").getBoundingClientRect(); return phone.matches ? freeOffset() : [document.body.classList.contains("sheet-closed") ? 0 : -Math.round(s.width / 2), 0]; }, building: EMBED ? null : () => { below.above(true); bldmodels.show(true); }, below: below.above });
tunnels.init(map, { roads: () => $("l-roads").checked, photo: () => PHOTO(base), ground: () => walk.on(), solid: () => $("l-buildings").checked, changed: below.sync });
below.init(map, { explore: () => mode === "explore", ground: () => walk.on(), entering: () => { if (!EMBED) bldmodels.closeRoof(); }, basements: EMBED ? null : bldmodels.under });
rails.init(map, { roads: () => $("l-roads").checked, photo: () => PHOTO(base) });
bridges.init(map, { roads: () => $("l-roads").checked, photo: () => PHOTO(base), model: EMBED ? null : (id) => (bldmodels.shownNow() ? bldmodels.raised(id) : null), building: rails, order: EMBED ? null : { html: reports.orderHtml, wire: reports.orderWire } });
plugins.init(map);
layerpanel.init(map);
timelapse.init(map, { years: S2_YEARS, yearSource: s2Source, getYear: () => s2y, setYear: setS2Year, active: () => base === "s2" });
flight.init(map, { sheetMin });
measure.init(map, { sheetMin, maxzoom: meta.maxzoom });
air.init(map, {
  sky: (draw) => { if (draw) airsky.paint(); return walk.on(); },
  // a picked aircraft (map or list): the explore panel with its card alone
  show() {
    if (restoring) return;   // a link's aircraft: its card waits for a click
    if (mode !== "explore") setMode("explore");
    ptLL = null; ptMarker && ptMarker.remove(); $("pt-card").hidden = true;
    placefacts.clear();
    for (const id of ["wx-card", "rr-card", "aq-card", "o7l-card", "crl-card", "wf-card", "ov-card", "mt-card", "lrt-card", "tun-card", "sta-card", "brg-card", "rail-card", "pl-card", "fl-card", "moag-card", "kkl-card", "avn-card", "bm-card", "re-info", "bld-info", "pc-card"]) $(id).hidden = true;
    showPane("mode");
    requestAnimationFrame(() => $("air-card").scrollIntoView({ block: "nearest" }));
  },
  // the tool "מעקב טיסות" (air.tool, mode flt): a pick shows its own panel with the card
  showTool() {
    if (restoring) return;
    showPane("mode");
    requestAnimationFrame(() => $("air-card").scrollIntoView({ block: "nearest" }));
  },
  openTool() { if (mode !== "flt") setMode("flt"); },
  // unpicked: an explore panel left with nothing in it closes
  hide() { if (mode === "explore" && pane === "mode" && !exploreHas()) sheetClose(); },
});
sim.init(map);

// ---------- view state in the URL (see state.js and CLAUDE.md) ----------
const LAYERS = { c: "l-contours", h: "l-hillshade", d: "l-buildings", k: "l-bike", w: "l-weather" };
state.registerGlobals(() => {
  const l = Object.keys(LAYERS).filter((k) => $(LAYERS[k]).checked).join("") || "-";
  return {
    m: mode === "explore" ? null : mode,
    b: base === "terrain" ? null : base,
    y: base === "s2" && s2y !== S2_LAST ? s2y : null,
    l: l === "ch" ? null : l,
    v: $("l-roads").checked ? null : 0,
    x: exag() === 1.5 ? null : exag(),
    t: is3d ? null : 0,
    cam: cam.hidden ? null : 1,
  };
}, (g) => {
  if (!location.search) return;
  // old links: "satc" is the photo with roads and names off
  const gb = g.b === "satc" ? "sat" : g.b;
  if (gb && document.querySelector(`#base button[data-base="${gb}"]`)) {
    base = gb;
    document.querySelectorAll("#base button").forEach((x) => x.classList.toggle("on", x.dataset.base === base));
  }
  if (g.y) setS2Year(g.y);
  const l = g.l == null ? "ch" : String(g.l);
  for (const [k, id] of Object.entries(LAYERS)) $(id).checked = l.includes(k);
  $("l-roads").checked = g.v !== 0 && g.b !== "satc";
  applyBase();
  weather.sync();
  if (Number.isFinite(g.x)) { $("exag").value = g.x; $("exag").oninput(); }
  if (g.t === 0) set3d(false, !startHash);
  camShow(g.cam === 1);
  // old links: m=realestate and m=buildings were modes; now they turn the layer on
  if (LAYER_MODS[g.m]) layerMod(g.m, true);
  if (g.m && (g.m === "explore" || modules[g.m])) setMode(g.m);
});
state.register("explore", {
  getState: () => ptLL && { p: ptLL },
  setState: (o) => { if (o.p && o.p.lng) explorePoint(o.p); },
}, { mode: true });
for (const [k, m] of Object.entries(modules)) state.register(k, m, { mode: true });
// a layer module is saved while it is on; its key in a link turns it on
for (const [k, [mod]] of Object.entries(LAYER_MODS)) state.register(k, {
  getState: () => {
    if (!layerOn[k]) return null;
    const o = mod.getState() || {};
    for (const x of Object.keys(o)) if (o[x] == null) delete o[x];
    return Object.keys(o).length ? o : { on: 1 };
  },
  setState: (o, ctx) => { layerMod(k, true); const { on, ...rest } = o || {}; return mod.setState(rest, ctx); },
}, { mode: false });
state.register("sec", section, { mode: false });
// prototype: models from permit drawings, never in an embed (docs/building-models-in-map.md)
if (EMBED) { $("ly-bm").closest("label").remove(); document.querySelector('.tl-item[data-act="bm"]').remove(); }
else { bldmodels.init(map, { look: (ll, o) => { sheetClose(); walk.lookFrom(ll, o); if (!layerOn.air) { airLent = true; layerMod("air", true); } }, pad: freePadding, fold: () => { if (phone.matches) sheetMin(true); } }); const raise = (ll) => { if (phone.matches) { sheetSet("half"); keepVisible(ll); } }; modelreq.init(map, { raise }); reports.init(map, { raise }); state.register("bm", bldmodels, { mode: false }); $("ly-bm").onchange = (e) => bldmodels.show(e.target.checked); }
$("btn-share").onclick = state.share;
if (EMBED) { $("ly-cut").remove(); document.querySelector('.tl-item[data-act="cut"]').remove(); } else $("ly-cut").onclick = ACTS.cut;
if (!EMBED) embedcode.init();
exp3d.init(map, { maxzoom: meta.maxzoom });
section.init(map, { sheetMin, maxzoom: meta.maxzoom });
flightfiles.init();
// in flight mode a dropped file becomes the flight path instead of a route file on the map
tracks.init(map, { setMode, bounds: meta.bounds,
  takeLayers: (files) => filelayers.take(files),
  toLayer: async (f) => { const n = filelayers.count(); await filelayers.take([f], { force: true }); return filelayers.count() > n; },
  takeDrop: (files) => mode === "flight" && (flightfiles.open(files), true),
  dropText: () => mode === "flight" && "שחררו כדי לטוס לאורך הקובץ" });
filelayers.init(map, {
  showLayers: () => showPane("layers"),
  closeFiles: () => { if (!$("trk-pop").hidden) $("trk-close").click(); },
  toTrack: (f) => tracks.load([f]),
});
state.register("trk", tracks, { mode: false });
if (!EMBED) state.register("fl", filelayers.flState, { mode: false });
state.register("ov", overlayers, { mode: false });
state.register("sat", satlayers, { mode: false });
state.register("moag", moag, { mode: false });
if (!EMBED) state.register("kkl", kkl, { mode: false });
if (!EMBED) state.register("avn", aviation, { mode: false });
state.register("mt", trails, { mode: false });
state.register("tun", tunnels, { mode: false });
state.register("und", below, { mode: false });
state.register("brg", bridges, { mode: false });
if (!EMBED) state.register("rr", radar, { mode: false });
if (!EMBED) state.register("aq", airq, { mode: false });
if (!EMBED) state.register("o7l", oct7.layer, { mode: false });
if (!EMBED) state.register("wf", welfare, { mode: false });
if (!EMBED) state.register("lrt", lightrail, { mode: false });
if (!EMBED) state.register("cr", crime.layer, { mode: false });
state.register("pl", plugins.pl, { mode: false });
state.register("ext", plugins.extState, { mode: false });
state.register("tl", timelapse, { mode: false });
// moving by keyboard and buttons, and the view from the ground: not in an embed, whose map keeps MapLibre's own keys
if (EMBED) { $("btn-walk").remove(); $("pt-walk").remove(); document.querySelector('.tl-item[data-act="walk"]').remove(); }
else {
  walk.init(map, {
    busy: () => flight.holdsCamera() || sim.holdsCamera() || air.holdsCamera() || p53.holdsCamera(),
    terrain: () => map.setTerrain(is3d ? { source: "terrain", exaggeration: exag() } : null),
    applyBase, point: () => ptLL, left: () => { if (airLent) layerMod("air", false); airsky.paint(); }, entering: () => { compass.stop(); bldmodels.closeRoof(); if (pane === "cut") $("cut-close").click(); }, fold: () => (exploreHas() ? sheetMin(true) : sheetClose()),
  });
  state.register("walk", walk, { mode: false });
  airsky.init(map, { on: air.skyOn, standing: walk.on, list: air.skyList, labels: air.skyLabels, when: air.skyWhen, groundAt: walk.groundAt, floor: () => walk.peek()?.ground, face: walk.face });
}
panesInit();
// docks that modules built after the panel observer started (the section) are watched too
document.querySelectorAll(".dock").forEach((d) => spaceObs.observe(d));
// the reader's tools-and-layers menu in an embed (embedmenu.js; the host page limits it with "ui")
if (EMBED) { embedmenu.init(); state.register("ui", embedmenu.uiState, { mode: false }); }
state.restore({ map, camera: startHash }).finally(() => { restoring = false; }).then(() => {
  performance.mark("ready");
  profShow();
  // ?perf=1: a load-time readout for tests on real phones, nothing sent (perfbox.js)
  if (PERF) import("./perfbox.js").then((m) => m.show());
  // the host page's SDK (static/sdk/omap-embed.js) may talk to the embedded map from here on
  if (EMBED) embedapi.init(map);
});

// phones: a link with ?p= (the landing pages' "open" links) opens the tools list low, at the
// field's tools ("בשבילכם"), in place of a notice, so the fitting is seen (docs/mobile-ux-plan.md
// B8); only on a plain map (no tool or point from the link)
function profShow() {
  const p = profArrived;
  profArrived = null;
  if (!p || !phone.matches || EMBED || mode !== "explore" || ptLL) return;
  const box = $("tl-prof-box");
  if (!box || box.hidden) return;
  showPane("tools");
  sheet.scrollTop = Math.max(0, box.offsetTop - 30);
  sheet.style.setProperty("--peek-h", Math.round(24 + box.offsetHeight + 6) + "px");
  sheet.classList.add("peek"); sheet.classList.remove("min", "full");
  document.body.classList.remove("sheet-min", "sheet-full");
}

// ---------- search: one box for places, tools and layers (search.js) ----------
function goTo({ lng, lat, name, bbox, zoom }) {
  if (bbox) {
    const [s, n, w, e] = bbox.map(Number);
    if (n - s > 0.02) { map.fitBounds([[w, s], [e, n]], { padding: freePadding(60), pitch: map.getPitch(), maxZoom: 15 }); return; }
  }
  // explore first, so the panel has its new height before the camera aims above it
  if (mode === "explore") {
    explorePoint({ lng, lat }, { fly: true });
    // a place's name (not typed coordinates) heads its card and stays in the search box
    if (name && !/^-?\d/.test(name)) { $("pt-name").textContent = name; $("pt-name").hidden = false; $("q").value = name; }
  }
  map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), zoom || 14), essential: true, offset: freeOffset() });
}
search.init(map, {
  goTo,
  mode: () => mode,
  ridePoint(k, ll) { ride.setPoint(k, ll); map.flyTo({ center: [ll.lng, ll.lat], zoom: Math.max(map.getZoom(), 12) }); },
  // a layer that is already on: the layers pane, with its chip flashing
  openLayers(key) { showPane("layers"); setTimeout(() => layerpanel.highlight(key), 50); },
  // a parcel found by gush and helka: in explore, its point and the parcel card under it
  // (null: close an earlier parcel's card)
  parcel(p) {
    if (!p) { if (!$("pc-card").hidden) parcelcard.close(); return; }
    if (mode !== "explore") return;
    for (const id of ["wx-card", "rr-card", "aq-card", "o7l-card", "crl-card", "wf-card", "ov-card", "mt-card", "lrt-card", "tun-card", "sta-card", "brg-card", "rail-card", "pl-card", "fl-card", "moag-card", "kkl-card", "avn-card", "bm-card", "re-info", "bld-info", "pc-card"]) $(id).hidden = true;
    explorePoint({ lng: p.lng, lat: p.lat }, { fly: true });
    parcelcard.openParcel(p.id);
  },
});
