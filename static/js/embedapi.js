// The embedded map's side of the SDK (/embed only; the host side is static/sdk/omap-embed.js,
// the guide docs/embed-sdk.md). The page that holds the iframe talks to the map with
// postMessage; nothing of theirs runs here, and nothing of ours runs there.
//
// Messages are plain objects with omap: 1.
//   host -> map   { omap: 1, v: 1, id, method, params }      (hello first)
//   map -> host   { omap: 1, id, result } or { omap: 1, id, error }
//   map -> host   { omap: 1, event, data }                     (ready, click, move)
// Only the parent window may call. Answers go to the origin that asked; events go to the
// origin that said hello, and to nobody before that ("ready" alone goes to any parent, and
// says nothing). Calls are limited (CAP), so a host cannot turn the map into a free
// elevation service for its own visitors' machines beyond what a page view would do.
import { call } from "./util.js";
import { profileLine, openRoute } from "./section.js";
import { touch } from "./state.js";

export const VERSION = 1;
const MAX_POINTS = 1000, MAX_LINE = 500, MAX_SAMPLES = 1000, MAX_LAYERS = 10, MAX_BYTES = 2 * 1024 * 1024;
const CAP = { per: 1000, n: 30 };       // at most 30 calls a second
let map = null, host = null, calls = [], bytes = new Map();
const layers = new Map();               // id -> { ids, source }

const num = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const isLngLat = (p) => Array.isArray(p) && num(p[0], -180, 180) && num(p[1], -85, 85);
function points(arr, max, what) {
  if (!Array.isArray(arr) || !arr.length || arr.length > max || !arr.every(isLngLat)) throw new Error(`${what}: 1 to ${max} [lng, lat] pairs`);
  return arr.map((p) => [+p[0], +p[1]]);
}
function view(p = {}) {
  const o = {};
  if (p.lng != null || p.lat != null) {
    if (!num(p.lng, -180, 180) || !num(p.lat, -85, 85)) throw new Error("lng, lat: numbers");
    o.center = [p.lng, p.lat];
  }
  if (p.zoom != null) { if (!num(p.zoom, 0, 22)) throw new Error("zoom: 0 to 22"); o.zoom = p.zoom; }
  if (p.bearing != null) { if (!num(p.bearing, -360, 360)) throw new Error("bearing: degrees"); o.bearing = p.bearing; }
  if (p.pitch != null) { if (!num(p.pitch, 0, 85)) throw new Error("pitch: 0 to 85"); o.pitch = p.pitch; }
  return o;
}
function getView() {
  const c = map.getCenter();
  const b = map.getBounds();
  const r = (x) => +x.toFixed(5);
  return { lng: +c.lng.toFixed(6), lat: +c.lat.toFixed(6), zoom: +map.getZoom().toFixed(2), bearing: +map.getBearing().toFixed(1), pitch: +map.getPitch().toFixed(1),
    bounds: [r(b.getWest()), r(b.getSouth()), r(b.getEast()), r(b.getNorth())] };
}
const moved = () => new Promise((r) => map.once("moveend", r));

// ---------- the host's own GeoJSON (drawn above our layers, never sent anywhere) ----------
function addGeoJSON({ id, data, style = {} }) {
  if (typeof id !== "string" || !/^[\w-]{1,40}$/.test(id)) throw new Error("id: 1 to 40 of a-z, 0-9, _ and -");
  if (!data || !/^(FeatureCollection|Feature)$/.test(data.type)) throw new Error("data: a GeoJSON Feature or FeatureCollection");
  const size = JSON.stringify(data).length;
  const total = [...bytes.values()].reduce((a, b) => a + b, 0) - (bytes.get(id) || 0) + size;
  if (total > MAX_BYTES) throw new Error("all layers together: up to 2 MB");
  if (!layers.has(id) && layers.size >= MAX_LAYERS) throw new Error(`up to ${MAX_LAYERS} layers`);
  const color = typeof style.color === "string" && /^#[0-9a-f]{3,8}$/i.test(style.color) ? style.color : "#d6336c";
  const width = num(style.width, 0.5, 12) ? style.width : 2.5;
  const radius = num(style.radius, 1, 20) ? style.radius : 6;
  const opacity = num(style.opacity, 0, 1) ? style.opacity : 0.25;
  const ring = style.ring === true;                 // a highlight: points as rings, areas as outlines only
  const minz = num(style.labelMinzoom, 0, 22) ? style.labelMinzoom : 0;
  const src = "x-sdk-" + id;
  if (map.getSource(src)) { map.getSource(src).setData(data); bytes.set(id, size); return true; }
  map.addSource(src, { type: "geojson", data });
  const ids = [src + "-fill", src + "-line", src + "-pt", src + "-lbl"];
  map.addLayer({ id: ids[0], type: "fill", source: src, filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": ["coalesce", ["get", "_c"], color], "fill-opacity": ring ? 0 : opacity } });
  map.addLayer({ id: ids[1], type: "line", source: src, filter: ["!=", ["geometry-type"], "Point"], layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": color, "line-width": width } });
  map.addLayer({ id: ids[2], type: "circle", source: src, filter: ["==", ["geometry-type"], "Point"], paint: {
    // a feature's own _c (colour) and _r (radius) win, so a host can draw classes and sizes
    "circle-color": ["coalesce", ["get", "_c"], color], "circle-radius": ["coalesce", ["get", "_r"], radius],
    "circle-stroke-color": ring ? color : "#fff", "circle-stroke-width": ring ? width : 1.5, ...(ring ? { "circle-opacity": 0 } : {}) } });
  const label = typeof style.label === "string" && /^[\w:.-]{1,60}$/.test(style.label) ? style.label : null;
  if (label) map.addLayer({ id: ids[3], type: "symbol", source: src, ...(minz ? { minzoom: minz } : {}), layout: { "text-field": ["to-string", ["coalesce", ["get", label], ""]], "text-font": ["Noto Sans Regular"], "text-size": 12, "text-offset": [0, 1.1], "text-anchor": "top", "text-optional": true }, paint: { "text-color": "#333", "text-halo-color": "#fff", "text-halo-width": 1.4 } });
  layers.set(id, { ids: label ? ids : ids.slice(0, 3), src });
  bytes.set(id, size);
  return true;
}
function removeGeoJSON({ id }) {
  const l = layers.get(id);
  if (!l) return false;
  for (const x of l.ids) if (map.getLayer(x)) map.removeLayer(x);
  if (map.getSource(l.src)) map.removeSource(l.src);
  layers.delete(id); bytes.delete(id);
  return true;
}

const METHODS = {
  hello: (p, origin) => {
    host = origin;
    if (p && p.card === false) document.documentElement.classList.add("sdk-nocard");
    if (p && p.chrome === false) document.documentElement.classList.add("sdk-bare");   // no reader menu, no brand link
    return { version: VERSION, view: getView() };
  },
  getView: () => getView(),
  setView: async (p) => {
    const o = view(p);
    if (p.animate) { const w = moved(); map.easeTo({ ...o, duration: 800 }); await w; } else map.jumpTo(o);
    touch();
    return getView();
  },
  flyTo: async (p) => { const o = view(p); const w = moved(); map.flyTo({ ...o, essential: true }); await w; touch(); return getView(); },
  fitBounds: async (p) => {
    const b = p && p.bounds;
    if (!Array.isArray(b) || b.length !== 4 || !isLngLat([b[0], b[1]]) || !isLngLat([b[2], b[3]]) || b[0] >= b[2] || b[1] >= b[3]) throw new Error("bounds: [west, south, east, north]");
    const w = moved();
    map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: num(p.padding, 0, 300) ? p.padding : 40, duration: p.animate ? 800 : 0 });
    await w; touch();
    return getView();
  },
  elevation: async (p) => {
    const pts = points(p && p.points, MAX_POINTS, "points");
    const e = await call("elevations", { points: pts });
    return Array.from(e, (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null));
  },
  profile: async (p) => {
    const line = points(p && p.line, MAX_LINE, "line");
    if (line.length < 2) throw new Error("line: at least 2 points");
    const n = num(p.samples, 10, MAX_SAMPLES) ? Math.round(p.samples) : 300;
    const r = await profileLine(line, n);
    if (!r) return null;
    const s = r.stats, out = [];
    for (let i = 0; i < r.dist.length; i++) out.push([Math.round(r.dist[i]), Number.isNaN(r.ele[i]) ? null : Math.round(r.ele[i] * 10) / 10]);
    return { length: Math.round(s.length), ascent: Math.round(s.up), descent: Math.round(s.down),
      min: Math.round(s.min * 10) / 10, max: Math.round(s.max * 10) / 10, samples: out };
  },
  showSection: (p) => {
    const line = points(p && p.line, MAX_LINE, "line");
    if (line.length < 2) throw new Error("line: at least 2 points");
    // the section shows under the mode that owns it: the one open now (explore, as a rule)
    openRoute(typeof p.title === "string" ? p.title.slice(0, 60) : "הקו", line, document.body.dataset.mode || "explore");
    return true;
  },
  addGeoJSON: (p) => addGeoJSON(p || {}),
  removeGeoJSON: (p) => removeGeoJSON(p || {}),
};

function allowed() {
  const now = Date.now();
  calls = calls.filter((t) => now - t < CAP.per);
  if (calls.length >= CAP.n) return false;
  calls.push(now);
  return true;
}
function emit(event, data) {
  if (!host || window.parent === window) return;
  window.parent.postMessage({ omap: 1, event, data }, host);
}

export function init(m) {
  map = m;
  if (window.parent === window) return;
  addEventListener("message", async (e) => {
    const d = e.data;
    if (e.source !== window.parent || !d || d.omap !== 1 || typeof d.method !== "string") return;
    const reply = (o) => e.source.postMessage({ omap: 1, id: d.id, ...o }, e.origin);
    if (d.v !== VERSION) return reply({ error: `version ${VERSION} only (the SDK asked for ${d.v})` });
    if (d.method !== "hello" && e.origin !== host) return reply({ error: "say hello first" });
    const fn = Object.prototype.hasOwnProperty.call(METHODS, d.method) && METHODS[d.method];
    if (!fn) return reply({ error: "unknown method " + d.method });
    if (!allowed()) return reply({ error: "too many calls; at most 30 a second" });
    try { reply({ result: await fn(d.params || {}, e.origin) }); }
    catch (err) { reply({ error: String(err && err.message || err) }); }
  });
  // what the viewer does on the map: a click (with the height there and the host's own
  // features under it) and the view after a move
  map.on("click", async (e) => {
    if (!host) return;
    const ids = [...layers.values()].flatMap((l) => l.ids).filter((x) => map.getLayer(x));
    const pad = 5;
    const fs = ids.length ? map.queryRenderedFeatures([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]], { layers: ids }) : [];
    let h = null;
    try { const [v] = await call("elevations", { points: [[e.lngLat.lng, e.lngLat.lat]] }); h = Number.isFinite(v) ? Math.round(v * 10) / 10 : null; } catch {}
    const seen = new Set();
    emit("click", {
      lng: +e.lngLat.lng.toFixed(6), lat: +e.lngLat.lat.toFixed(6), elevation: h,
      features: fs.filter((f) => { const k = f.source + JSON.stringify(f.properties); return !seen.has(k) && seen.add(k); })
        .slice(0, 20).map((f) => ({ layer: f.source.slice(6), properties: f.properties })),
    });
  });
  map.on("moveend", () => emit("move", getView()));
  // the page is ready: tell any parent, with nothing in it
  window.parent.postMessage({ omap: 1, event: "ready", data: { version: VERSION } }, "*");
}
