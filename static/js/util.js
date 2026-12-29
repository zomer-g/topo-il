// Shared helpers: DOM, formatting, the analysis worker and markers.
import { text as coordText } from "./coords.js";
export const $ = (id) => document.getElementById(id);

export const fmt = {
  m: (v) => (v == null || Number.isNaN(v) ? "-" : Math.round(v).toLocaleString("he-IL") + " מ'"),
  km: (m) => (m < 1000 ? Math.round(m) + " מ'" : (m / 1000).toLocaleString("he-IL", { maximumFractionDigits: m < 10000 ? 2 : 1 }) + ' ק"מ'),
  pct: (v, d = 0) => v.toLocaleString("he-IL", { maximumFractionDigits: d }) + "%",
  min: (m) => (m < 60 ? m + " דק'" : Math.floor(m / 60) + ":" + String(Math.round(m % 60)).padStart(2, "0") + " שע'"),
  coord: (lng, lat) => coordText(lng, lat),   // in the viewer's format (coords.js)
};

const DIRS = ["צפון", "צפון-מזרח", "מזרח", "דרום-מזרח", "דרום", "דרום-מערב", "מערב", "צפון-מערב"];
export const aspectName = (deg) => DIRS[Math.round(deg / 45) % 8];

// ---- notices: one message at a time, top centre (see docs/ux-spec.md) ----
// type: "info" | "success" | "error" | "loading". loading stays until replaced
// or until the returned function is called. action: { label, fn } adds a button.
let toastTimer, toastSeq = 0;
export function notify(msg, { type = "info", ms, action, field } = {}) {
  const t = $("toast");
  const my = ++toastSeq;
  t.className = "t-" + type;
  t.textContent = msg;
  // a text to copy by hand (the link, when neither sharing nor the clipboard works)
  if (field != null) {
    const f = document.createElement("input");
    f.className = "t-field";
    f.readOnly = true;
    f.value = field;
    f.dir = "ltr";
    f.onclick = (e) => { e.stopPropagation(); f.select(); };
    t.append(f);
  }
  if (action) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "t-act";
    b.id = action.id || "";
    b.textContent = action.label;
    b.onclick = (e) => { e.stopPropagation(); t.hidden = true; action.fn(); };
    t.append(" ", b);
  }
  t.hidden = false;
  t.onclick = () => (t.hidden = true);
  clearTimeout(toastTimer);
  if (ms == null) ms = type === "loading" ? 0 : type === "error" ? 6000 : 3200;
  if (ms) toastTimer = setTimeout(() => (t.hidden = true), ms);
  return () => { if (my === toastSeq) t.hidden = true; };
}
/** Short form: an info notice, or { type } as the second argument. */
export function toast(msg, ms = 3200) {
  return typeof ms === "object" ? notify(msg, ms) : notify(msg, { ms });
}
export const toastOk = (msg) => notify(msg, { type: "success" });
export const toastErr = (msg) => notify(msg, { type: "error" });

// ---- analysis worker RPC ----
const worker = new Worker("/static/js/analysis.worker.js");
// Small lookups (the hover readout, a clicked point, heights for buildings and routes) go
// to a second worker, so they still answer while a drainage, dominance or viewshed job
// keeps the first one busy for seconds (docs/perf-audit.md #13). It keeps fewer tiles.
const quick = new Worker("/static/js/analysis.worker.js");
const QUICK = new Set(["elevations", "point"]);
let seq = 0;
const pending = new Map();
worker.onmessage = quick.onmessage = (ev) => {
  const { id, result, error, progress } = ev.data;
  const p = pending.get(id);
  if (!p) return;
  if (progress != null) { p.onProgress && p.onProgress(progress); return; }
  pending.delete(id);
  error ? p.reject(new Error(error)) : p.resolve(result);
};
export function call(op, args, onProgress) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
    if (op === "init") quick.postMessage({ id: 0, op, args: { ...args, maxTiles: 32 } });
    (QUICK.has(op) ? quick : worker).postMessage({ id, op, args });
  });
}

// Run at most one job at a time; while it runs keep only the latest request.
export function latestOnly(fn) {
  let running = false, queued = null;
  const run = async (...args) => {
    if (running) { queued = args; return; }
    running = true;
    try { await fn(...args); } finally {
      running = false;
      if (queued) { const q = queued; queued = null; run(...q); }
    }
  };
  return run;
}

export function pin(label, color) {
  const el = document.createElement("div");
  el.className = "marker-pin";
  el.style.background = color;
  el.innerHTML = `<span>${label}</span>`;
  return el;
}

export function eye() {
  const el = document.createElement("div");
  el.className = "marker-eye";
  el.innerHTML = '<svg viewBox="0 0 24 24"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  return el;
}

export function setOverlay(map, id, url, coordinates, beforeId, opacity = 1) {
  const src = map.getSource(id);
  if (src) { src.updateImage({ url, coordinates }); return; }
  map.addSource(id, { type: "image", url, coordinates });
  map.addLayer({ id, type: "raster", source: id, paint: { "raster-opacity": opacity, "raster-fade-duration": 0, "raster-resampling": "linear" } }, beforeId);
}

export function removeLayer(map, id) {
  if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(id)) map.removeSource(id);
}

export function geojson(map, id, data, layers, beforeId) {
  const src = map.getSource(id);
  if (src) { src.setData(data); return; }
  map.addSource(id, { type: "geojson", data, lineMetrics: false });
  for (const l of layers) map.addLayer({ source: id, ...l }, l.before || beforeId);
}

// Where a map layer of areas, lines or pictures goes: under all the labels of the base map. Over 3D terrain MapLibre lays
// all such layers on the ground in one pass, as long as no label (or circle, or 3D layer) stands between them. One above a
// label costs another pass over the whole terrain in every frame, about 10 ms on a good computer, even when the layer is
// empty or transparent (docs/performance/heavy-layers.md). Circles, icons and names go on top, with no "before".
// The places are hidden layers of the style (main.js), so they cost nothing. From the bottom:
// UNDER_BRIDGES: above the roads, below bridges, flat buildings and borders: areas that should leave those readable.
// UNDER_OVER: above the whole base map, below the layers from OVER, whichever was turned on first: strong colours over a
// whole area (crime, prices, rain, the pictures of the tools) must not cover OVER's lines.
// UNDER_LABELS: above all of these, right under the first label.
export const UNDER_BRIDGES = "x-under-bridges", UNDER_OVER = "x-under-over", UNDER_LABELS = "x-under-labels";

export const emptyFC = { type: "FeatureCollection", features: [] };
