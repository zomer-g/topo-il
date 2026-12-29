// Drainage mode: streams, drainage basins and divides for the visible area or
// a drawn rectangle / polygon, and the catchment above a clicked point.
// The hydrology runs in the analysis worker (drainage.worker.js).
import { $, call, fmt, latestOnly, setOverlay, removeLayer, geojson, emptyFC, toast, UNDER_OVER } from "./util.js";
import { touch } from "./state.js";
import { ladder } from "./numedit.js";

const BEFORE = UNDER_OVER;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const STREAM_KM2 = [0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 250];
const BASIN_KM2 = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
const KM2 = (v) => v < 0.1
  ? Math.round(v * 1000).toLocaleString("he-IL") + " דונם"
  : v.toLocaleString("he-IL", { maximumFractionDigits: v < 1 ? 2 : v < 10 ? 1 : 0 }) + ' קמ"ר';
const LAYERS = ["x-dr-basins", "x-dr-catch", "x-dr-divides", "x-dr-streams", "x-dr-catch-line", "x-dr-path", "x-dr-draw-fill", "x-dr-draw-line", "x-dr-draw-pt",
  "x-dr-gw-res", "x-dr-gw-edge", "x-dr-gw-line", "x-dr-gw-pump0", "x-dr-gw-pump", "x-dr-gw-lbl", "x-dr-gw-plbl"];

let map, active = false, area = "view", grid = null, net = null, lastCatch = null;
let draw = null;           // { kind: "rect"|"poly", pts: [[lng,lat],...] } while drawing
let region = null;         // { bounds, polygon } of the last computation
let outletMarker = null, basinsUrl = null, catchUrl = null;
let hier = false, level = 2;   // basins by size, or by rank in the drainage hierarchy
const RANK = ["", "ראשוני", "משני", "שלישוני", "רביעוני", "חמישוני"];
const rankName = (r) => RANK[r] || "דרגה " + r;

export function init(m) {
  map = m;
  document.querySelectorAll("#dr-area button").forEach((b) => (b.onclick = () => setArea(b.dataset.a)));
  $("dr-run").onclick = () => (area === "view" ? computeView() : startDraw(area));
  $("dr-done").onclick = finishPoly;
  $("dr-clear").onclick = () => { clearCatch(); if (area !== "view") setArea("view"); syncClear(); };
  for (const [id, list] of [["dr-s", STREAM_KM2], ["dr-b", BASIN_KM2]]) {
    $(id).max = list.length - 1;
    $(id).oninput = () => { labels(); };
    $(id).onchange = () => refreshNet();
    ladder(id, list, 'קמ"ר');
  }
  ["dr-l-streams", "dr-l-basins", "dr-l-divides"].forEach((id) => ($(id).onchange = showLayers));
  document.querySelectorAll("#dr-bmode button").forEach((b) => (b.onclick = () => {
    hier = b.dataset.m === "hier";
    document.querySelectorAll("#dr-bmode button").forEach((x) => x.classList.toggle("on", x === b));
    $("dr-levels").hidden = !hier;
    $("dr-b-l").textContent = hier ? "יובל מזערי לאגן" : "גודל אגן";
    $("dr-hier-note").hidden = !hier;
    refreshNet();
  }));
  document.querySelectorAll("#dr-level button").forEach((b) => (b.onclick = () => {
    level = +b.dataset.l;
    document.querySelectorAll("#dr-level button").forEach((x) => x.classList.toggle("on", x === b));
    refreshNet();
  }));
  $("dr-expand").onclick = fitWhole;
  $("dr-gw").onchange = redo;
  map.on("dblclick", (e) => { if (active && draw && draw.kind === "poly") { e.preventDefault(); finishPoly(); } });
  map.on("mousemove", (e) => { if (active && draw && draw.pts.length) drawPreview([e.lngLat.lng, e.lngLat.lat]); });
  labels();
}

export function activate() {
  active = true;
  showLayers();
  if (!grid) computeView();
}
export function deactivate() {
  active = false;
  stopDraw();
  for (const id of LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "none");
  if (outletMarker) outletMarker.remove();
}

export function onClick(e) {
  const ll = [e.lngLat.lng, e.lngLat.lat];
  if (draw) {
    draw.pts.push(ll);
    if (draw.kind === "rect" && draw.pts.length === 2) {
      const [a, b] = draw.pts;
      const poly = [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];
      stopDraw();
      run({ bounds: bbox(poly) });
    } else drawPreview();
    return;
  }
  if (grid) traceCatchment(ll);
}

// ---------- area selection ----------
function setArea(a) {
  area = a;
  document.querySelectorAll("#dr-area button").forEach((x) => x.classList.toggle("on", x.dataset.a === a));
  $("dr-run").textContent = a === "view" ? "חישוב לאזור המוצג" : a === "rect" ? "ציור מלבן" : "ציור מצולע";
  if (a === "view") stopDraw(); else startDraw(a);
}
function startDraw(kind) {
  draw = { kind, pts: [] };
  map.doubleClickZoom.disable();
  map.getCanvas().style.cursor = "crosshair";
  $("dr-draw-hint").hidden = false;
  $("dr-draw-hint").textContent = kind === "rect"
    ? "לחצו על שתי פינות נגדיות של המלבן."
    : "לחצו על קודקודי המצולע. לסיום: לחיצה כפולה או \"סיום\".";
  $("dr-done").hidden = kind !== "poly";
  syncClear();
  drawPreview();
}
function stopDraw() {
  if (!draw) return;
  draw = null;
  setTimeout(() => map.doubleClickZoom.enable(), 300);
  map.getCanvas().style.cursor = "";
  $("dr-draw-hint").hidden = true;
  $("dr-done").hidden = true;
  drawPreview();
  syncClear();
}
// "clear" shows while there is something of the user's on the map: a catchment or a drawing
function syncClear() { $("dr-clear").hidden = !draw && !lastCatch; }
function finishPoly() {
  if (!draw || draw.kind !== "poly") return;
  // a double click also adds its two clicks as vertices; drop near-duplicates
  const pts = draw.pts.filter((p, i, a) => !i || Math.abs(p[0] - a[i - 1][0]) + Math.abs(p[1] - a[i - 1][1]) > 1e-6);
  if (pts.length < 3) { toast("צריך לפחות שלוש נקודות", { type: "error" }); return; }
  stopDraw();
  run({ bounds: bbox(pts), polygon: pts });
}
function drawPreview(hover) {
  const f = [];
  if (draw) {
    let pts = draw.pts.slice();
    if (hover) pts.push(hover);
    if (draw.kind === "rect" && pts.length === 2) {
      const [a, b] = pts;
      pts = [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];
    }
    if (pts.length >= 3) f.push({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[...pts, pts[0]]] } });
    else if (pts.length === 2) f.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: pts } });
    for (const p of draw.pts) f.push({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: p } });
  }
  geojson(map, "x-dr-draw", { type: "FeatureCollection", features: f }, [
    { id: "x-dr-draw-fill", type: "fill", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": "#1565c0", "fill-opacity": 0.08 } },
    { id: "x-dr-draw-line", type: "line", filter: ["!=", ["geometry-type"], "Point"], paint: { "line-color": "#1565c0", "line-width": 2, "line-dasharray": [2, 1.5] } },
    { id: "x-dr-draw-pt", type: "circle", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 4, "circle-color": "#fff", "circle-stroke-color": "#1565c0", "circle-stroke-width": 2 } },
  ], before());
}
const bbox = (pts) => {
  let W = Infinity, S = Infinity, E = -Infinity, N = -Infinity;
  for (const [x, y] of pts) { W = Math.min(W, x); E = Math.max(E, x); S = Math.min(S, y); N = Math.max(N, y); }
  return [W, S, E, N];
};
// the visible area, without the far horizon when the map is tilted
function viewBounds() {
  const c = map.getCanvas(), w = c.clientWidth, h = c.clientHeight;
  const top = map.getPitch() > 35 ? h * 0.3 : 0;
  return bbox([[0, top], [w, top], [w, h], [0, h], [w / 2, top]].map((p) => map.unproject(p)).map((p) => [p.lng, p.lat]));
}
const before = () => (map.getLayer(BEFORE) ? BEFORE : undefined);

// ---------- canals and reservoirs in the Golan ----------
// Canals there carry water from one basin to another and reservoirs stop it, so the
// surface alone gives wrong basins. The worker gets the layer once (drainageFix) and
// follows it when the switch is on. The same file is the plugin golan-water.
const GOLAN = [35.6, 32.74, 35.88, 33.24], GW_URL = "/plugins/data/golan-water.geojson";
let gw = null, gwLoad = null;
const inGolan = ([w, s, e, n]) => w < GOLAN[2] && e > GOLAN[0] && s < GOLAN[3] && n > GOLAN[1];
const gwOn = (b) => $("dr-gw").checked && inGolan(b);
function loadGw() {
  return gwLoad ||= (async () => {
    const r = await fetch(GW_URL, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const fc = await r.json();
    await call("drainageFix", { features: fc.features });
    gw = fc;
  })().catch((e) => { gwLoad = null; throw e; });
}
// the same area again after the switch changed, with the thresholds and the point as they were
function redo() {
  if (!region) { touch(); return; }
  const reg = { ...region }, c = lastCatch, s = $("dr-s").value, b = $("dr-b").value;
  keepThr = { reg, f: () => { $("dr-s").value = s; $("dr-b").value = b; labels(); } };
  run(reg, c ? () => traceCatchment(c, true) : null);
}
function drawGw() {
  $("dr-gw-box").hidden = !region || !inGolan(region.bounds);
  $("dr-gw-leg").hidden = !(grid && grid.fix);
  if (!gw || !grid.fix || map.getSource("x-dr-gw")) return;
  map.addSource("x-dr-gw", { type: "geojson", data: { ...gw, features: gw.features.filter((f) => f.properties.k !== "f") },
    attribution: "תעלות ומאגרים בגולן: רשות הטבע והגנים" });
  const live = ["any", ["in", ["get", "u"], ["literal", ["route", "cross"]]], ["==", ["get", "k"], "l"], ["==", ["get", "st"], 1]];
  const area = ["==", ["get", "k"], "r"], line = ["all", ["!=", ["get", "k"], "r"], ["!=", ["get", "from_id"], "C23"]];
  const add = (l) => map.addLayer({ source: "x-dr-gw", ...l }, before());
  add({ id: "x-dr-gw-res", type: "fill", filter: area, paint: { "fill-color": ["case", live, "#4dd0e1", "#b0bec5"], "fill-opacity": 0.75 } });
  add({ id: "x-dr-gw-edge", type: "line", filter: area, paint: { "line-color": ["case", live, "#00695c", "#78909c"], "line-width": 1.4 } });
  add({ id: "x-dr-gw-line", type: "line", filter: line, layout: { "line-join": "round", "line-cap": "butt" },
    paint: { "line-color": ["case", live, "#00897b", "#78909c"], "line-width": ["interpolate", ["linear"], ["zoom"], 9, 1.6, 14, 4],
             "line-dasharray": ["case", ["==", ["get", "k"], "l"], ["literal", [2, 1.5]], ["literal", [1, 0]]] } });
  // the link of the Hamda canal: its water is pumped, uphill
  const pump = ["==", ["get", "from_id"], "C23"];
  add({ id: "x-dr-gw-pump0", type: "line", filter: pump, paint: { "line-color": "#ffffff",
    "line-width": ["interpolate", ["linear"], ["zoom"], 9, 4.6, 14, 8] } });
  add({ id: "x-dr-gw-pump", type: "line", filter: pump, paint: { "line-color": "#ff6d00", "line-dasharray": [2, 1],
    "line-width": ["interpolate", ["linear"], ["zoom"], 9, 2.4, 14, 5] } });
  map.addLayer({ source: "x-dr-gw", id: "x-dr-gw-plbl", type: "symbol", minzoom: 10.5, filter: pump,
    layout: { "text-field": "שאיבה", "text-font": ["Noto Sans Regular"], "text-size": 13, "symbol-placement": "line-center",
              "text-offset": [0, -1], "text-allow-overlap": true },
    paint: { "text-color": "#a33c00", "text-halo-color": "#ffffff", "text-halo-width": 1.8 } });
  map.addLayer({ source: "x-dr-gw", id: "x-dr-gw-lbl", type: "symbol", minzoom: 11.5, filter: area,
    layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 12 },
    paint: { "text-color": "#004d40", "text-halo-color": "#ffffff", "text-halo-width": 1.5 } });
}
// what the layer knows of a reservoir, above the numbers of its catchment
function resHtml(id) {
  const f = gw && gw.features.find((x) => x.properties.id === id), p = f && f.properties;
  if (!p) return "";
  const row = (k, v, unit = "") => (v == null ? "" : `<dt>${k}</dt><dd>${esc(String(v))}${unit}</dd>`);
  return row("נפח", p.vol, " מיליון מ\"ק") + row("מים", p.water) + row("שנת הקמה", p.year) + row("המוצא אל", p.out)
    + row("שטח האגן בדוח מ-2011", p.basin, ' קמ"ר');
}

// ---------- computation ----------
// Sea and lakes of at least 3 km² from the basemap tiles in view (small
// "lakes" there are mostly fish ponds and reservoirs, which the flow crosses)
function waterPolygons([w, s, e, n]) {
  const out = [];
  const km2 = (ring) => {
    let a = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
    return Math.abs(a / 2) * 111.32 * 111.32 * Math.cos((s + n) / 2 * Math.PI / 180);
  };
  let feats = [];
  try { feats = map.querySourceFeatures("openmaptiles", { sourceLayer: "water" }); } catch { return out; }
  for (const f of feats) {
    const cls = f.properties.class;
    if (cls !== "ocean" && cls !== "lake") continue;
    const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.type === "MultiPolygon" ? f.geometry.coordinates : [];
    for (const rings of polys) {
      const [W0, S0, E0, N0] = bbox(rings[0]);
      if (E0 < w || W0 > e || N0 < s || S0 > n) continue;
      if (cls === "lake" && km2(rings[0]) < 3) continue;
      out.push(rings.map((r) => r.map(([x, y]) => [+x.toFixed(5), +y.toFixed(5)])));
    }
  }
  return out;
}
function computeView() { run({ bounds: viewBounds() }); }

const run = latestOnly(async (reg, then) => {
  const prog = $("dr-prog");
  prog.hidden = false; prog.firstElementChild.style.width = "0";
  $("dr-run").disabled = $("dr-gw").disabled = true;
  try {
    let fix = gwOn(reg.bounds), noGw = false;
    if (fix) try { await loadGw(); } catch (e) { console.warn("golan water", e); fix = false; noGw = true; }
    grid = await call("drainage", { ...reg, water: waterPolygons(reg.bounds), maxPx: 1400, fix }, (f) => (prog.firstElementChild.style.width = Math.round(f * 100) + "%"));
    region = reg;
    clearCatch();
    autoThresholds();
    $("dr-info").hidden = false;
    $("dr-info").textContent = `שטח ${KM2(grid.areaKm2)}, תא ${Math.round(grid.cellM)} מ', ` +
      `${Math.round(grid.flatFrac * 100)}% מהתאים שטוחים ויושרו. חישוב ${(grid.ms / 1000).toFixed(1)} שנ'.`;
    $("dr-gw-note").textContent = noGw ? "נתוני התעלות והמאגרים לא נטענו, והחישוב הוא לפי פני הקרקע בלבד."
      : !fix ? "החישוב לפי פני הקרקע בלבד, בלי התעלות והמאגרים."
      : !grid.fix ? "האזור גדול מדי לתעלות ולמאגרים, והחישוב הוא לפי פני הקרקע בלבד. התקרבו וחשבו שוב."
      : `החישוב כולל ${grid.fix.canals} תעלות ו-${grid.fix.sinks} מאגרים.` + (grid.cellM > 100 ? " באזור גדול כזה אגנים של מאגרים קטנים לא מדויקים." : "");
    await refreshNet();
    if (then) await then();
    touch();   // the area and the catchment are part of the link
  } catch (e) {
    toast("החישוב נכשל: " + e.message, { type: "error" });
  } finally {
    prog.hidden = true;
    $("dr-run").disabled = $("dr-gw").disabled = false;
  }
});

// sensible defaults for the size of the area; never below ~12 cells per stream source
function autoThresholds() {
  const cellKm2 = grid.cellM ** 2 / 1e6;
  const pick = (list, want, min) => {
    let best = 0;
    list.forEach((v, i) => { if (Math.abs(Math.log(v / want)) < Math.abs(Math.log(list[best] / want))) best = i; });
    while (list[best] < min && best < list.length - 1) best++;
    return best;
  };
  const sMin = STREAM_KM2.findIndex((v) => v >= cellKm2 * 12);
  $("dr-s").min = Math.max(0, sMin);
  // only for the link's own area: a run that was already going finishes first
  if (keepThr && keepThr.reg === region) { const f = keepThr.f; keepThr = null; f(); return; }
  $("dr-s").value = pick(STREAM_KM2, grid.areaKm2 / 2500, cellKm2 * 12);
  $("dr-b").value = pick(BASIN_KM2, grid.areaKm2 / 50, cellKm2 * 100);
  labels();
}
function labels() {
  $("dr-s-v").textContent = KM2(STREAM_KM2[+$("dr-s").value]);
  $("dr-b-v").textContent = KM2(BASIN_KM2[+$("dr-b").value]);
}
const streamKm2 = () => STREAM_KM2[+$("dr-s").value];

const refreshNet = latestOnly(async () => {
  if (!grid) return;
  let basinKm2 = BASIN_KM2[+$("dr-b").value];
  if (basinKm2 < streamKm2()) basinKm2 = streamKm2();
  net = await call("drainageNet", { streamKm2: streamKm2(), basinKm2, hier, level });
  const url = URL.createObjectURL(net.basins);
  setOverlay(map, "x-dr-basins", url, net.coordinates, before(), 0.32);
  if (basinsUrl) setTimeout(((u) => () => URL.revokeObjectURL(u))(basinsUrl), 1500);
  basinsUrl = url;
  geojson(map, "x-dr-divides", net.divides, [{
    id: "x-dr-divides", type: "line", layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": "#ff8f00", "line-opacity": 0.95,
             "line-width": ["match", ["get", "lv"], 1, 3, 2, 2, 3, 1.4, 1],
             "line-dasharray": ["case", ["<=", ["get", "lv"], 2], ["literal", [1, 0]], ["literal", [2.5, 1.5]]] },
  }], before());
  geojson(map, "x-dr-streams", net.streams, [{
    id: "x-dr-streams", type: "line", layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": "#1565c0",  // set per mode below
             "line-width": ["interpolate", ["linear"], ["ln", ["max", 0.01, ["get", "a"]]], -3, 0.7, 0, 1.4, 3, 2.6, 6, 4.6, 8, 6] },
  }], before());
  drawGw();
  // the catchment layers stay above the network
  for (const id of ["x-dr-catch", "x-dr-catch-line", "x-dr-path", "x-dr-draw-fill", "x-dr-draw-line", "x-dr-draw-pt"])
    if (map.getLayer(id)) map.moveLayer(id, before());
  $("dr-net").hidden = false;
  // in the hierarchy streams take their system's hue, the main stems darkest
  map.setPaintProperty("x-dr-streams", "line-color", hier
    ? ["coalesce", ["get", "c"], "#1565c0"] : "#1565c0");
  // the hierarchy tells ranks apart by shade, which needs a stronger fill
  map.setPaintProperty("x-dr-basins", "raster-opacity", hier ? 0.5 : 0.32);
  const km = net.streamKm.toLocaleString("he-IL", { maximumFractionDigits: 0 });
  $("dr-net").textContent = hier
    ? `${km} ק"מ נחלים. ` + net.perRank.slice(0, level).map((n, i) => `${n.toLocaleString("he-IL")} ${i ? "אגנים" : "מערכות"} ברמה ${rankName(i + 1)}`).join(", ") + "."
    : `${km} ק"מ נחלים עד סדר ${net.maxOrder} (שטרהלר), ${net.nBasins.toLocaleString("he-IL")} אגנים.`;
  $("dr-leg-size").hidden = hier;
  $("dr-leg-hier").hidden = !hier;
  showLayers();
  if (lastCatch) traceCatchment(lastCatch, true);
});

function showLayers() {
  if (!active) return;
  const vis = (id, on) => map.getLayer(id) && map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  vis("x-dr-streams", $("dr-l-streams").checked);
  vis("x-dr-basins", $("dr-l-basins").checked);
  vis("x-dr-divides", $("dr-l-divides").checked);
  for (const id of ["x-dr-catch", "x-dr-catch-line", "x-dr-path", "x-dr-draw-fill", "x-dr-draw-line", "x-dr-draw-pt"]) vis(id, true);
  for (const id of ["x-dr-gw-res", "x-dr-gw-edge", "x-dr-gw-line", "x-dr-gw-pump0", "x-dr-gw-pump", "x-dr-gw-lbl", "x-dr-gw-plbl"]) vis(id, !!(grid && grid.fix));
  // above the longest flow path, which would hide that the water goes uphill there
  for (const id of ["x-dr-gw-pump0", "x-dr-gw-pump"]) if (map.getLayer(id)) map.moveLayer(id, before());
  if (outletMarker && lastCatch) outletMarker.addTo(map);
}

// ---------- catchment above a point ----------
// The click is traced on the grid of the computed area, the one the diagram of
// streams and basins comes from, and shown at once. When the catchment runs past
// that area, the worker traces the same channel again on larger temporary grids
// until the whole catchment is in, and that replaces it; the diagram is untouched.
let lastResult = null, catchSeq = 0;
function drawCatch(r) {
  lastResult = r;
  const url = URL.createObjectURL(r.fill);
  setOverlay(map, "x-dr-catch", url, r.coordinates, before(), 0.3);
  if (catchUrl) setTimeout(((u) => () => URL.revokeObjectURL(u))(catchUrl), 1500);
  catchUrl = url;
  geojson(map, "x-dr-catch-line", r.outline, [{ id: "x-dr-catch-line", type: "line",
    layout: { "line-join": "round" }, paint: { "line-color": "#d81b60", "line-width": 2.6 } }], before());
  geojson(map, "x-dr-path", r.path, [{ id: "x-dr-path", type: "line",
    layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#c62828", "line-width": 3.2 } }], before());
  if (!outletMarker) {
    const el = document.createElement("div");
    el.className = "marker-outlet";
    outletMarker = new maplibregl.Marker({ element: el });
  }
  outletMarker.setLngLat(r.outlet).addTo(map);
  showLayers();
  const slope = r.pathSlope * 100;
  $("dr-catch").hidden = false;
  const res = r.res && gw && gw.features.find((f) => f.properties.id === r.res);
  $("dr-catch-h").textContent = res ? "האגן שמתנקז אל " + res.properties.name : "האגן שמתנקז לנקודה";
  $("dr-catch-res").hidden = !res;
  $("dr-catch-stats").innerHTML =
    `<dt>שטח</dt><dd>${KM2(r.areaKm2)}</dd>` +
    (r.rank ? `<dt>דרגה בהיררכיה</dt><dd>נחל ${rankName(r.rank)}</dd>` : "") +
    (res ? resHtml(r.res) : "") +
    `<dt>מסלול הזרימה הארוך</dt><dd>${fmt.km(r.longestM)}</dd>` +
    `<dt>הפרש גובה באגן</dt><dd>${fmt.m(r.reliefM)}</dd>` +
    `<dt>גובה המוצא</dt><dd>${fmt.m(r.outletE)}</dd>` +
    `<dt>הנקודה הגבוהה</dt><dd>${fmt.m(r.maxE)}</dd>` +
    `<dt>שיפוע ממוצע במסלול</dt><dd>${fmt.pct(slope, slope < 10 ? 1 : 0)}</dd>`;
}
const note = (t, btn) => { $("dr-trunc").hidden = !t; $("dr-trunc-t").textContent = t || ""; $("dr-expand").hidden = !btn; };
async function traceCatchment(ll, quiet) {
  const seq = ++catchSeq;
  // snap: the largest channel within ~8 screen pixels, else the nearest stream within ~22
  const mPerPx = 40075016.7 * Math.cos(ll[1] * Math.PI / 180) / (512 * 2 ** map.getZoom());
  const r = await call("drainageCatch", { lng: ll[0], lat: ll[1], streamKm2: streamKm2(), snapM: Math.max(60, 22 * mPerPx), nearM: Math.max(30, 8 * mPerPx) });
  if (seq !== catchSeq) return;
  if (r.outside) { if (!quiet) toast("הנקודה מחוץ לאזור שחושב. חשבו מחדש לאזור שכולל אותה.", { type: "error" }); return; }
  lastCatch = ll;
  drawCatch(r);
  note(r.truncated ? "האגן נמשך אל מחוץ לאזור שחושב. משלימים את האגן כולו..." : "");
  syncClear();
  touch();
  // scroll only the panel (scrollIntoView would also shift the page on phones)
  if (!quiet) { const sh = $("sheet"), c = $("dr-catch"); sh.scrollTo({ top: Math.max(0, c.offsetTop - 50), behavior: "smooth" }); }
  if (!r.truncated) return;
  let w = null;
  try {
    const [bw, bs, be, bn] = r.bbox;
    w = await call("drainageWhole", { lng: r.outlet[0], lat: r.outlet[1], minAcc: r.areaKm2 * 1e6, bbox: r.bbox,
      water: waterPolygons([bw - 1, bs - 1, be + 1, bn + 1]), fix: !!grid.fix });
  } catch (e) { console.warn("drainage whole", e); }
  if (seq !== catchSeq) return;
  if (!w || w.areaKm2 <= r.areaKm2) { note("האגן נמשך אל מחוץ לאזור שחושב, ולכן הוא חלקי."); return; }
  w.rank = r.rank;   // the rank in the diagram's hierarchy
  drawCatch(w);
  note(w.truncated ? `האגן גדול מדי להשלמה, ומוצג ממנו ${KM2(w.areaKm2)}.`
    : `האגן כולו, גם מה שמחוץ לאזור שחושב (תא של ${Math.round(w.cellM)} מ').`, !inView(w.bbox));
}
const inView = ([w, s, e, n]) => { const b = map.getBounds(); return w >= b.getWest() && e <= b.getEast() && s >= b.getSouth() && n <= b.getNorth(); };
function clearCatch() {
  catchSeq++;
  lastCatch = null; lastResult = null;
  $("dr-catch").hidden = true;
  if (outletMarker) outletMarker.remove();
  for (const id of ["x-dr-catch-line", "x-dr-path"]) if (map.getSource(id)) map.getSource(id).setData(emptyFC);
  removeLayer(map, "x-dr-catch");
  syncClear();
}
// the camera only: show the whole catchment (the diagram stays as computed)
function fitWhole() {
  if (!lastResult) return;
  const [w, s, e, n] = lastResult.bbox;
  map.fitBounds([[w, s], [e, n]], {
    padding: matchMedia("(max-width: 760px)").matches ? 30 : { top: 60, bottom: 90, left: 70, right: 360 },
    pitch: map.getPitch(), bearing: map.getBearing(), duration: 800 });
}

// ---------- share link state (see state.js) ----------
// The link holds the computed area itself (its corners, or the drawn polygon),
// not just the camera: screens differ, so "the area in view" would not match.
// r: SW and NE corners, pg: polygon, c: the clicked catchment point,
// s / b: threshold steps, h / lv: hierarchy and its level, ly: hidden layers,
// gw: with the canals and reservoirs of the Golan (a link of an area there without it,
// as every link from before they were added, opens on the surface alone).
const pt = ([lng, lat]) => ({ lng, lat });
export function getState() {
  const o = { s: +$("dr-s").value, b: +$("dr-b").value,
              h: hier ? 1 : null, lv: hier ? level : null };
  if (region) {
    const [w, s, e, n] = region.bounds;
    if (region.polygon) o.pg = region.polygon.map(pt); else o.r = [pt([w, s]), pt([e, n])];
  }
  if (lastCatch) o.c = pt(lastCatch);
  const off = [["dr-l-streams", "s"], ["dr-l-basins", "b"], ["dr-l-divides", "d"]].filter(([id]) => !$(id).checked).map(([, k]) => k).join("");
  if (off) o.ly = off;
  if (region && gwOn(region.bounds)) o.gw = 1;
  return o;
}
let keepThr = null;        // thresholds from a link, applied instead of the automatic ones
export async function setState(o, ctx = {}) {
  if (o.h) { const b = document.querySelector('#dr-bmode button[data-m="hier"]'); b && b.onclick(); }
  if (o.lv) { const b = document.querySelector(`#dr-level button[data-l="${o.lv}"]`); b && b.onclick(); }
  if (typeof o.ly === "string") {
    for (const [id, k] of [["dr-l-streams", "s"], ["dr-l-basins", "b"], ["dr-l-divides", "d"]]) $(id).checked = !o.ly.includes(k);
    showLayers();
  }
  const thr = { s: o.s, b: o.b };
  const applyThr = () => {
    if (Number.isFinite(thr.s)) $("dr-s").value = thr.s;
    if (Number.isFinite(thr.b)) $("dr-b").value = thr.b;
    labels();
  };
  const poly = Array.isArray(o.pg) && o.pg.length >= 3 ? o.pg.map((p) => [p.lng, p.lat]) : null;
  const corners = Array.isArray(o.r) && o.r.length === 2 ? o.r : null;
  const reg = poly ? { bounds: bbox(poly), polygon: poly }
    : corners ? { bounds: [corners[0].lng, corners[0].lat, corners[1].lng, corners[1].lat] } : null;
  if (!reg) {
    // an older link: only the thresholds and the hierarchy
    applyThr(); refreshNet();
    return;
  }
  if (inGolan(reg.bounds)) $("dr-gw").checked = !!o.gw;
  if (!ctx.camera) {
    const [w, s, e, n] = reg.bounds;
    map.fitBounds([[w, s], [e, n]], { padding: matchMedia("(max-width: 760px)").matches ? 30 : { top: 60, bottom: 90, left: 70, right: 360 }, duration: 0 });
  }
  const c = o.c && Number.isFinite(o.c.lng) ? [o.c.lng, o.c.lat] : null;
  keepThr = { reg, f: applyThr };
  // replaces the "area in view" run that activate() started
  await run(reg, c ? () => traceCatchment(c, true) : null);
}
