// Tunnels (docs/tunnels-research.md). Three things:
//   the layer ly-tun    from zoom 12 the tunnel itself, a tube under the ground, in place of the road on it (on by
//                       default; the link key "tun" is there only when it is off);
//   everywhere else     (farther out, in 2D, the layer off, a tunnel without a height or a short one) thin dashes on the
//                       ground above it. Either way no road names, numbers or arrows on it, and its name once;
//                       A tunnel without a tube still gets its mouths, and a few metres of it (stub);
//   along a line        its height in the section and in a measurement (along).
// The first needs only the base map's tiles. The rest reads /api/tunnels (server/tunnels.py), once, when it is needed.
// Its heights are OUR ESTIMATE: a straight line between the ground at the two portals, and on railways the whole line reckoned
// as one (`l`; `pl`: it also passes through the heights of a plan). Every place that shows one says so.
// The light rail of Tel Aviv comes from there too: `lplan` is being built, `lrt` (the Red Line) runs; its heights are partly assumed.
// Railway tunnels that a plan lays and that are not built yet (`plan`, `store`: /api/rail-plan, server/railplan.py) are tubes too,
// violet, at the plan's own heights; out of sight with the layer off, and left out of sections and of the download.
// The underground stations (stations.js) are a guest here: drawn right above the tubes, and no tube inside their halls.
import { $, UNDER_LABELS } from "./util.js";
import { addLayerIds } from "./layerpanel.js";

const R = 6371008.8, RAD = Math.PI / 180, ID3 = "x-tun-3d", NAME = { road: "מנהרת כביש", rail: "מנהרת רכבת", light: "מנהרת רכבת קלה", lplan: "מנהרת רכבת קלה בבנייה", lrt: "מנהרת רכבת קלה", plan: "מנהרת רכבת מתוכננת, עוד לא נבנתה", store: "מנהרה מתוכננת למסילות דיור (חניית רכבות), עוד לא נבנתה" };
export const CREDIT = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>';
let map = null, hooks = {}, T = null, PLANS = {}, guest = null, sheet = null, sheetOff = null, back = 1, on = true, op = 1;
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const title = (t) => t.n || (t.r ? NAME[t.k] + " (" + t.r + ")" : NAME[t.k]);

// ---------- on every base map: liberty's own tunnel layers, redrawn ----------
const HALO = ["motorway_link_casing", "link_casing", "secondary_tertiary_casing", "trunk_primary_casing", "motorway_casing"].map((k) => "tunnel_" + k);
const MAIN = ["motorway_link", "link", "secondary_tertiary", "trunk_primary", "motorway"].map((k) => "tunnel_" + k), MINOR = "tunnel_minor";
const RAIL = ["tunnel_major_rail", "tunnel_transit_rail"];
const LOOK = {   // [halo, main roads, streets, railways, names, their halo]
  map: ["rgba(255,255,255,.6)", "#b3703f", "#8a847c", "#666b73", "#7a3c14", "rgba(255,255,255,.9)"],
  photo: ["rgba(45,25,10,.5)", "#ffd9b0", "#f1ece4", "#dfe6f0", "#fff0df", "rgba(45,25,10,.85)"],
};
const colours = (photo) => {
  const [halo, main, minor, rail] = LOOK[photo ? "photo" : "map"], out = {};
  for (const id of HALO) out[id] = halo;
  for (const id of MAIN) out[id] = main;
  for (const id of RAIL) out[id] = rail;
  return { ...out, [MINOR]: minor };
};
const TUN = ["==", ["get", "brunnel"], "tunnel"], ROAD = ["match", ["get", "class"], ["motorway", "trunk", "primary", "secondary", "tertiary", "minor", "busway"], true, false];
/** Changes the base style before the map is made. Foot, service and track tunnels stay as liberty draws them. */
export function style(s, photo) {
  const by = Object.fromEntries(s.layers.map((l) => [l.id, l])), col = colours(photo);
  const paint = (id, p) => { if (by[id]) by[id].paint = { "line-color": col[id], ...p }; };
  for (const id of HALO) paint(id, { "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.5, 12, 4, 17, 10] });
  for (const id of MAIN) paint(id, { "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.8, 12, 1.8, 17, 5], "line-dasharray": [2, 1.6] });
  paint(MINOR, { "line-width": ["interpolate", ["linear"], ["zoom"], 13, 0.8, 17, 3.5], "line-dasharray": [2, 1.6] });
  for (const id of RAIL) paint(id, { "line-width": ["interpolate", ["linear"], ["zoom"], 9, 0.8, 14, 1.5, 17, 2.6], "line-dasharray": [4, 2.5] });
  s.layers = s.layers.filter((l) => !/^tunnel_(major|transit)_rail_hatching$/.test(l.id));
  for (const l of s.layers) if (l.id.startsWith("road_one_way_arrow")) l.filter = l.filter ? ["all", l.filter, ["!=", ["get", "brunnel"], "tunnel"]] : ["!=", ["get", "brunnel"], "tunnel"];
  // Road names and numbers come from transportation_name, which does not say what is a tunnel, and one line there runs
  // through the tunnel and on. So clear pictures are laid along every tunnel just above the road names: labels are placed
  // from the top layer down, and no road name or number finds room there. (Letters instead of a picture failed on tilted lines.)
  const i = s.layers.findIndex((l) => l.id === "highway-shield-non-us");
  if (i >= 0) s.layers.splice(i + 1, 0, { id: "tunnel_no_labels", type: "symbol", source: "openmaptiles", "source-layer": "transportation", minzoom: 10, filter: ["all", TUN, ROAD],
    layout: { "symbol-placement": "line", "symbol-spacing": 12, "icon-image": "tun-clear", "icon-allow-overlap": true, "icon-rotation-alignment": "viewport", "icon-padding": 1 } });
}
// The tubes are drawn in place of the dashes: only with the terrain, and not for a viewer standing on the ground.
const DASHES = [...HALO, ...MAIN, MINOR, ...RAIL], IN = 12, FULL = 12.5, FLAT = ["tunnel_flat_halo", "tunnel_flat_road", "tunnel_flat_rail"], PLAN = "tunnel_plan";
const planned = (t) => ["plan", "store", "lplan", "lrt"].includes(t.k), tubed = (t) => t.ok && t.L >= SHOWN, mouthed = (t) => !tubed(t) && t.L >= 80 && (t.ok || !!t.h), inTubes = () => !!(on && !broken && T && map.terrain && !hooks.ground());
function swap() {
  const v = inTubes();
  if (v) place(); else for (const id of [ID3, guest && guest.id]) if (id && map.getLayer(id)) map.removeLayer(id);
  if (!v && guest) guest.off();
  if (!v && sheet) sheetOff();
  const fade = (a, b) => ["interpolate", ["linear"], ["zoom"], IN, a, FULL, b];
  for (const id of DASHES) if (map.getLayer(id)) map.setPaintProperty(id, "line-opacity", v ? fade(1, 0) : 1);
  for (const id of FLAT) if (map.getLayer(id)) map.setPaintProperty(id, "line-opacity", v ? fade(0, 1) : 0);
  if (map.getLayer(PLAN)) map.setPaintProperty(PLAN, "line-opacity", !on ? 0 : v ? fade(0.9, 0) : 0.9);
  if (map.getLayer("tunnel_name")) map.setPaintProperty("tunnel_name", "text-opacity", ["case", ["get", "plan"], on ? 1 : 0, 1]);
  if (map.getLayer("tunnel_mouth")) map.setPaintProperty("tunnel_mouth", "icon-opacity", v ? ["step", ["zoom"], 1, FULL, ["case", ["get", "tube"], 0, 1]] : 1);
}
/** The colours that fit the base map, and what changes with it (applyBase in main.js). */
export function tint(photo) {
  if (!map) return;
  swap();
  for (const [id, c] of Object.entries(colours(photo))) if (map.getLayer(id)) map.setPaintProperty(id, "line-color", c);
  const L = LOOK[photo ? "photo" : "map"];
  if (map.getLayer(FLAT[0])) {
    map.setPaintProperty(FLAT[0], "line-color", L[0]); map.setPaintProperty(FLAT[1], "line-color", ["case", ["get", "main"], L[1], L[2]]); map.setPaintProperty(FLAT[2], "line-color", L[3]);
  }
  if (map.getLayer("tunnel_name")) { map.setPaintProperty("tunnel_name", "text-color", L[4]); map.setPaintProperty("tunnel_name", "text-halo-color", L[5]); }
}

// ---------- the data ----------
let asked = null, askedAt = 0;
/** The tunnels, or null while the server has none. Asked once; again after a minute when it failed. */
export function load() {
  if (T || (asked && Date.now() - askedAt < 60000)) return asked;
  askedAt = Date.now();
  const get = (u) => fetch(u).then((r) => (r.ok ? r.json() : null));
  return (asked = Promise.all([get("/api/tunnels?v=5"), get("/api/rail-plan?v=3").catch(() => null)]).then(([d, more]) => {
    if (!d || !d.ready || T) return T;
    T = without(d.t, (more && more.t) || []); PLANS = { ...(more && more.plans), ...d.plans }; marks();
    return T;
  }).catch(() => null));
}

/** The tunnels with those of the plans. Where a plan tells a light rail's tunnel, the base map's line of it, which has no depth, is not drawn too: only what is left of it. */
export function without(list, more) {
  const red = more.filter((t) => t.k === "lrt"), by = (p) => red.some((t) => t.p.some((a, i) => {
    const b = t.p[i + 1], k = 111195, c = Math.cos(p[1] * RAD) * k;
    if (!b) return false;
    const x = (b[0] - a[0]) * c, y = (b[1] - a[1]) * k, u = (p[0] - a[0]) * c, v = (p[1] - a[1]) * k, f = Math.min(1, Math.max(0, (u * x + v * y) / (x * x + y * y || 1)));
    return Math.hypot(u - f * x, v - f * y) < 45;
  }));
  return list.flatMap((t) => {
    if (!red.length || t.k !== "light" || t.ok) return [t];
    const at = t.p.map(by);
    if (!at.includes(true)) return [t];
    let run = [], best = [];
    at.forEach((v, i) => { run = v ? [] : [...run, i]; if (run.length > best.length) best = run; });
    if (best.length < 2) return [];
    const p = best.map((i) => t.p[i]), L = Math.round(p.slice(1).reduce((s, q, i) => s + Math.hypot((q[0] - p[i][0]) * Math.cos(q[1] * RAD), q[1] - p[i][1]) * 111195, 0)), first = best[0] === 0, last = best.at(-1) === t.p.length - 1;
    return L < 80 ? [] : [{ ...t, p, L, o: [t.o[0] && first, t.o[1] && last], ...(t.h ? { h: [first ? t.h[0] : null, last ? t.h[1] : null] } : {}) }];
  }).concat(more);
}

// a mark at each portal, and one name for the tubes of one tunnel
function marks() {
  const pts = [], names = [], named = new Map();
  const turn = (a, b) => (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * RAD), b[1] - a[1]) / RAD + 360) % 360;
  for (const t of [...T].sort((a, b) => b.L - a.L)) {
    if (t.L < (t.k === "road" ? 80 : 300)) continue;
    const p = t.p, mouth = (a, b) => pts.push({ type: "Feature", properties: { r: turn(a, b), L: t.L, tube: tubed(t) || mouthed(t) }, geometry: { type: "Point", coordinates: a.slice(0, 2) } });
    if (t.o[0]) mouth(p[0], p[1]);
    if (t.o[1]) mouth(p.at(-1), p.at(-2));
    if (!t.n || t.L < 250 || !/מנהר|תעלת|מעבר/.test(t.n)) continue;   // a road's own name is not the tunnel's
    const m = p[p.length >> 1], was = named.get(t.n) || [];
    if (was.some((q) => Math.hypot((q[0] - m[0]) * 0.85, q[1] - m[1]) < 0.006)) continue;
    named.set(t.n, [...was, m]);
    names.push({ type: "Feature", properties: { n: t.n, plan: planned(t) }, geometry: { type: "LineString", coordinates: p.map((q) => q.slice(0, 2)) } });
  }
  const src = (features) => ({ type: "geojson", data: { type: "FeatureCollection", features } }), vis = { visibility: hooks.roads() ? "visible" : "none" };
  map.addImage("tun-mouth", mouthIcon(), { pixelRatio: 2 });
  map.addSource("x-tun-p", src(pts)); map.addSource("x-tun-n", src(names));
  // above the clear pictures, so that they do not push the name out too
  const over = map.getLayersOrder(), at = over[over.indexOf("tunnel_no_labels") + 1];
  map.addLayer({ id: "tunnel_mouth", type: "symbol", source: "x-tun-p", minzoom: 12, filter: [">=", ["get", "L"], ["step", ["zoom"], 500, 13, 200, 14.5, 80]],
    layout: { ...vis, "icon-image": "tun-mouth", "icon-rotate": ["get", "r"], "icon-rotation-alignment": "map", "icon-size": ["interpolate", ["linear"], ["zoom"], 12, 0.55, 16, 1], "icon-allow-overlap": true, "icon-ignore-placement": true } }, at);
  map.addLayer({ id: "tunnel_name", type: "symbol", source: "x-tun-n", minzoom: 12.5,
    layout: { ...vis, "symbol-placement": "line-center", "text-field": ["get", "n"], "text-font": ["Noto Sans Regular"], "text-size": 11.5, "text-offset": [0, 1.1] },
    paint: { "text-halo-width": 1.5 } }, at);
  // the tunnels that get no tube, as dashes of our own: the base map's do not say which is which
  map.addSource("x-tun-f", src(T.filter((t) => !tubed(t)).map((t) => ({ type: "Feature", properties: { id: t.id, rail: t.k !== "road", main: !!t.m }, geometry: { type: "LineString", coordinates: t.p.map((q) => q.slice(0, 2)) } }))));
  const up = over[Math.max(...DASHES.map((id) => over.indexOf(id))) + 1], z = (a, b) => ["interpolate", ["linear"], ["zoom"], 12, a, 17, b], road = ["!", ["get", "rail"]];
  const line = (id, filter, width, dash) => map.addLayer({ id, type: "line", source: "x-tun-f", minzoom: IN, filter, layout: vis, paint: { "line-opacity": 0, "line-width": width, ...(dash ? { "line-dasharray": dash } : {}) } }, up);
  line(FLAT[0], road, z(["case", ["get", "main"], 4, 2.5], ["case", ["get", "main"], 10, 7]));
  line(FLAT[1], road, z(["case", ["get", "main"], 1.8, 0.8], ["case", ["get", "main"], 5, 3.5]), [2, 1.6]);
  line(FLAT[2], ["get", "rail"], z(1.2, 2.6), [4, 2.5]);
  map.addSource("x-tun-plan", src(T.filter((t) => planned(t) && t.k !== "lrt").map((t) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: t.p.map((q) => q.slice(0, 2)) } }))));
  map.addLayer({ id: PLAN, type: "line", source: "x-tun-plan", minzoom: 11, layout: vis, paint: { "line-color": "#7c3aed", "line-opacity": 0, "line-width": z(1.2, 2.6), "line-dasharray": [2, 2] } }, up);
  tint(hooks.photo());
}
// a bracket across the road, open toward the open road
function mouthIcon() {
  const c = document.createElement("canvas"); c.width = c.height = 48;
  const g = c.getContext("2d", { willReadFrequently: true });
  for (const [w, col] of [[9, "#fff"], [4.5, "#5b3212"]]) {
    g.strokeStyle = col; g.lineWidth = w; g.lineCap = "round"; g.lineJoin = "round";
    g.beginPath(); g.moveTo(5, 33); g.lineTo(12, 24); g.lineTo(36, 24); g.lineTo(43, 33); g.stroke();
  }
  return g.getImageData(0, 0, 48, 48);
}

// ---------- the layer: tubes under the ground ----------
// A tube with a real radius in metres (never thinner than a few pixels at the centre of the view, so near is thick and far is
// thin), the road going on inside it in the colour it has outside, rings along it, and a collar at each portal. All of it is
// drawn through the ground, and before the buildings and the names, so those stand in front of it as on the ground.
const COL = { road: [0.72, 0.42, 0.22], rail: [0.30, 0.40, 0.60], light: [0.58, 0.28, 0.52], lrt: [0.80, 0.20, 0.24], lplan: [0.16, 0.56, 0.34], plan: [0.52, 0.27, 0.86], store: [0.60, 0.50, 0.78] }, SIZE = { road: 6, rail: 4.5, light: 4, lrt: 4, lplan: 4, plan: 4, store: 4 }, SHOWN = 150;   // metres: shorter ones stay dashes
const DECK = { road: [1, 0.82, 0.48], rail: [0.88, 0.90, 0.94], light: [0.93, 0.86, 0.93], lrt: [1, 0.90, 0.88], lplan: [0.88, 1, 0.92], plan: [0.93, 0.88, 1], store: [0.90, 0.88, 0.95] };
const VS = `attribute vec3 c, n; attribute vec4 e; attribute vec3 k; uniform mat4 m; uniform vec3 eye; uniform float mu, ex, px, w0; varying vec3 col, nrm, see; varying vec4 q;
void main() {
  float r = max(e.y, px * e.y / 6.);   // px: the least radius of a road, in metres
  vec3 p = vec3(c.xy + n.xy * r * mu, c.z * ex + (n.z + .35 * e.w) * r);
  gl_Position = m * vec4(p, 1.);
  float far = gl_Position.w / w0;
  nrm = n; see = vec3((eye.xy - p.xy) / mu, eye.z - p.z); col = k;
  float step = exp2(ceil(log2(4. * r)));
  q = vec4(e.x / step, clamp((step / px * 5. / far - 5.) / 12., 0., 1.), (1. - smoothstep(1.7, 3.4, far)) * clamp(1. + e.z, 0., 1.) * (1. - .42 * smoothstep(2., 45., e.z) - .16 * smoothstep(45., 250., e.z)), n.z);
}`;
const FS = `precision highp float; uniform float al; uniform int part; varying vec3 col, nrm, see; varying vec4 q;
void main() {
  if (part == 1 || part == 3) { gl_FragColor = vec4(col, 1.) * al * (part == 1 ? .85 * q.z : 1.); return; }
  vec3 n = normalize(nrm); float d = dot(n, normalize(see));
  if (part == 0) { if (d > 0.) discard; gl_FragColor = vec4(col * .45, 1.) * al * q.z * .38; return; }
  if (d < 0.) discard;
  float rim = pow(1. - d, 1.6), ring = smoothstep(.80, .86, fract(q.x)) * (1. - smoothstep(.94, 1., fract(q.x))) * q.y;
  vec3 c = col * (.72 + .5 * max(0., dot(n, vec3(-.45, -.35, .82)))) + .35 * pow(max(0., dot(n, vec3(-.3, -.2, .93))), 12.);
  c = mix(c, col * .55, max(ring * .6, rim * .45));
  gl_FragColor = vec4(c, 1.) * al * q.z * clamp(.16 + .8 * rim + .3 * ring, 0., .95);
}`;
const S = 1e5;     // coordinates from an origin in the country, times S, stay within a float
let O = null, M = null, gl = null, pr = null, u = {}, at = [], cells = null, ex = 1;
const near = (p) => { const c = maplibregl.MercatorCoordinate.fromLngLat([p[0], p[1]]); return [(c.x - O.x) * S, (c.y - O.y) * S]; };
export const len = (a, b) => Math.hypot((b[0] - a[0]) * Math.cos(a[1] * RAD), b[1] - a[1]) * RAD * R;
export const mul = (a, b) => { const r = new Float64Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) r[j * 4 + i] += a[k * 4 + i] * b[j * 4 + k]; return r; };
// the points that matter: where it bends by more than a metre, and at least every 160 m
function thin(p) {
  const out = [p[0]];
  for (let i = 0; i < p.length - 1; ) {
    let j = i + 1;
    const a = p[i], cos = Math.cos(a[1] * RAD), off = (q, b) => { const x = (b[0] - a[0]) * cos, y = b[1] - a[1], l = Math.hypot(x, y) || 1e-12; return Math.abs((q[0] - a[0]) * cos * y - (q[1] - a[1]) * x) / l * RAD * R; };
    while (j + 1 < p.length && len(a, p[j + 1]) < 160 && p.slice(i + 1, j + 1).every((q) => off(q, p[j + 1]) < 1)) j++;
    out.push(p[j]); i = j;
  }
  return out;
}
// The country in squares, so that a view makes and draws only what lies in it, a square in one call (also for bridges.js).
const CELL = 0.1, BUILD_MS = 8;
export function cellsOf(list, near) {
  const by = new Map();
  for (const t of list) {
    const k = Math.floor(t.p[0][0] / CELL) + "," + Math.floor(t.p[0][1] / CELL), c = by.get(k) || { list: [], pts: [] };
    by.set(k, c); c.list.push(t);
    t.p.forEach((q, i) => { if (i % 5 === 0 || i === t.p.length - 1) c.pts.push([...near(q), q[2]]); });
  }
  return [...by.values()];
}
/** The squares with something in sight, their shapes made (`mesh`); a few at a time, the rest in the next frames. */
export function inSight(cells, M, ex, far, edge, mesh, map) {
  const seen = cells.filter(({ pts }) => pts.some(([x, y, h]) => {
    const w = M[3] * x + M[7] * y + M[11] * h * ex + M[15];
    return w > 0 && w < far && Math.abs(M[0] * x + M[4] * y + M[8] * h * ex + M[12]) < edge * w && Math.abs(M[1] * x + M[5] * y + M[9] * h * ex + M[13]) < edge * w;
  })), end = performance.now() + BUILD_MS;
  for (const c of seen) if (!c.b) { if (performance.now() > end) { map.triggerRepaint(); break; } mesh(c); }
  return seen.filter((c) => c.b);
}
/** The first metres of a tunnel from its portal at the start or the end: level, since how it goes on is not known, and gone by
 *  their end (a fourth number under 0: how much of it has faded). */
export function stub(t, end) {
  const p = end ? [...t.p].reverse() : t.p, h = t.ok ? p[0][2] : t.h[end], L = Math.min(70, t.L * 0.45), out = [[p[0][0], p[0][1], h, 0]];
  if (!t.o[end] || h === null || h === undefined) return null;
  for (let i = 1, d = 0; i < p.length && d < L; i++) {
    const a = p[i - 1], b = p[i], l = len(a, b), f = Math.min(1, (L - d) / (l || 1)), n = Math.max(1, Math.ceil(l * f / 12));
    for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * f * k / n, a[1] + (b[1] - a[1]) * f * k / n, h, -Math.min(1, (d + l * f * k / n) / L)]);
    d += l;
  }
  return out;
}
/** A tunnel without what lies inside a station's halls. */
function outside(t) {
  if (!guest || !t.pl) return [t];
  const out = [];
  let run = [];
  const end = () => { if (run.length > 1) out.push({ ...t, p: run, o: [t.o[0] && run[0] === t.p[0], t.o[1] && run.at(-1) === t.p.at(-1)] }); run = []; };
  t.p.forEach((b, i) => {
    const a = t.p[i - 1], n = i ? Math.max(1, Math.ceil(len(a, b) / 4)) : 1;
    for (let k = i ? 1 : n; k <= n; k++) { const q = k === n ? b : b.map((v, j) => a[j] + (v - a[j]) * k / n); if (guest.hole(q[0], q[1], q[2])) end(); else run.push(q); }
  });
  end();
  return out;
}
const stubs = (t) => [0, 1].map((end) => ({ k: t.k, p: stub(t, end), o: [true, false], part: true })).filter((x) => x.p);
const SIDES = 14, F = 13;
function mesh(cell) {
  const shell = [], deck = [], collar = [];
  const v = (out, s, nx, ny, nz, k, col, lift) => out.push(s.x, s.y, s.h, nx * k, ny * k, nz * k, s.d, s.R, s.deep, lift, ...col);
  for (const t of cell.list) {
    const p = t.part ? t.p : thin(t.p), xy = p.map(near), C = COL[t.k], D = DECK[t.k];
    let d = 0;
    const st = p.map((q, i) => {
      if (i) d += len(p[i - 1], q);
      const dir = (a, b) => { const x = xy[b][0] - xy[a][0], y = xy[b][1] - xy[a][1], l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
      const a = i ? dir(i - 1, i) : dir(0, 1), b = i < p.length - 1 ? dir(i, i + 1) : a, x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y) || 1;
      const miter = Math.min(1.6, 1 / Math.max(0.3, (a[0] * x + a[1] * y) / l));
      return { x: xy[i][0], y: xy[i][1], h: q[2], d, R: SIZE[t.k], deep: t.part ? q[3] : Math.max(0, q[3] - q[2]), l: [-y / l * miter, x / l * miter] };
    });
    const at = (out, s, j, k, col) => { const f = j / SIDES * 2 * Math.PI, c = Math.cos(f); v(out, s, s.l[0] * c, s.l[1] * c, Math.sin(f), k, col, 1); };
    for (let i = 1; i < st.length; i++) {
      const a = st[i - 1], b = st[i];
      for (let j = 0; j < SIDES; j++) for (const [s, o] of [[a, 0], [b, 0], [a, 1], [a, 1], [b, 0], [b, 1]]) at(shell, s, j + o, 1, C);
      for (const [w, col] of [[0.74, D.map((x) => x * 0.72)], [0.60, D]]) for (const [s, o] of [[a, -1], [b, -1], [a, 1], [a, 1], [b, -1], [b, 1]]) v(deck, s, s.l[0] * o, s.l[1] * o, 0, w, col, 0);
    }
    for (const [open, s] of [[t.o[0], st[0]], [t.o[1], st.at(-1)]]) if (open) for (const [r0, r1, col] of [[1.2, 1.42, [0.30, 0.22, 0.16]], [0.96, 1.24, [0.97, 0.94, 0.89]]])
      for (let j = 0; j < SIDES; j++) for (const [k, o] of [[r0, 0], [r1, 0], [r0, 1], [r0, 1], [r1, 0], [r1, 1]]) at(collar, s, j + o, k, col);
  }
  const put = (list) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.STATIC_DRAW); return b; };
  cell.b = [shell, deck, collar].map((l) => [put(l), l.length / F]);
}
// the eye: where the matrix sends x, y and w to nothing
export function eyeOf(m) {
  const r = [0, 1, 3].map((i) => [m[i], m[4 + i], m[8 + i], -m[12 + i]]), det = (a, b, c) => r[0][a] * (r[1][b] * r[2][c] - r[1][c] * r[2][b]) - r[0][b] * (r[1][a] * r[2][c] - r[1][c] * r[2][a]) + r[0][c] * (r[1][a] * r[2][b] - r[1][b] * r[2][a]);
  const d = det(0, 1, 2);
  return [det(3, 1, 2) / d, det(0, 3, 2) / d, det(0, 1, 3) / d];
}
let broken = false;
const layer3d = {
  id: ID3, type: "custom", renderingMode: "3d",
  onAdd(m, g) {
    gl = g; pr = cells = null;
    O = maplibregl.MercatorCoordinate.fromLngLat([35, 31.8]);
  },
  // only once there is a tube to draw: the browser stops until a program is compiled
  program() {
    pr = gl.createProgram();
    for (const [t, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const x = gl.createShader(t); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) console.error("tunnels:", gl.getShaderInfoLog(x)); gl.attachShader(pr, x); }
    gl.linkProgram(pr);
    u = Object.fromEntries(["m", "eye", "mu", "ex", "px", "w0", "al", "part"].map((k) => [k, gl.getUniformLocation(pr, k)]));
    at = [["c", 3, 0], ["n", 3, 12], ["e", 4, 24], ["k", 3, 40]].map(([k, n, o]) => [gl.getAttribLocation(pr, k), n, o]);
  },
  onRemove() { if (gl) { if (cells) for (const c of cells) if (c.b) c.b.forEach(([b]) => gl.deleteBuffer(b)); if (pr) gl.deleteProgram(pr); } pr = cells = M = null; },
  // an error here would stop the whole map from drawing: this layer goes off instead
  render(g, args) {
    if (broken) return;
    try { this.draw(g, args); } catch (e) { broken = true; console.error("tunnels:", e); setTimeout(() => { swap(); const m = map.terrain && map.terrain.tileManager; if (m && m.freeRtt) m.freeRtt(); map.triggerRepaint(); }); }
  },
  draw(g, args) {
    M = null;
    const z = map.getZoom();
    if (z <= IN || !inTubes() || !(hooks.roads() || sheet)) return;
    if (!cells) cells = cellsOf(T.flatMap((t) => (tubed(t) ? outside(t) : mouthed(t) ? stubs(t) : [])), near);
    const vp = args.defaultProjectionData ? args.defaultProjectionData.mainMatrix : args.modelViewProjectionMatrix, c = map.getCenter();
    const up = maplibregl.MercatorCoordinate.fromLngLat(c).meterInMercatorCoordinateUnits(), mpp = 40075016.7 * Math.cos(c.lat * RAD) / 512 / 2 ** z;
    ex = map.terrain.exaggeration;
    M = mul(vp, [1 / S, 0, 0, 0, 0, 1 / S, 0, 0, 0, 0, up, 0, O.x, O.y, 0, 1]);
    const [cx, cy] = near([c.lng, c.lat]), eye = eyeOf(M), e0 = map.getCenterElevation ? map.getCenterElevation() : 0;
    // only the tunnels in sight
    const w0 = M[3] * cx + M[7] * cy + M[11] * e0 + M[15], seen = inSight(cells, M, ex, 3.4 * w0, 1.4, mesh, map);
    if (!seen.length) return;
    if (!pr) this.program();
    gl.useProgram(pr);
    gl.uniformMatrix4fv(u.m, false, new Float32Array(M));
    gl.uniform3f(u.eye, ...eye); gl.uniform1f(u.mu, up * S); gl.uniform1f(u.ex, ex);
    gl.uniform1f(u.px, mpp * (3 + 2 * Math.min(1, Math.max(0, (z - 12) / 3)))); gl.uniform1f(u.w0, w0);
    // no depth test: the ground is always in front of a tunnel, and what stands on the ground is drawn after it
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.CULL_FACE); gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
    const al = op * back * Math.min(1, (z - IN) / (FULL - IN));
    [0, 1, 0, 2].forEach((of, part) => {
      gl.uniform1i(u.part, part); gl.uniform1f(u.al, al);
      for (const c of seen) {
        const [b, n] = c.b[of];
        if (!n) continue;
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        for (const [l, k, o] of at) if (l >= 0) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, k, gl.FLOAT, false, F * 4, o); }
        gl.drawArrays(gl.TRIANGLES, 0, n);
      }
    });
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
  },
};
// right above the ground's own layers and under the buildings and the names. With the base map's 3D buildings on, below them.
function place() {
  // under the ground the basements of the building models (bldmodels.js) stay on top, so that the sheet never covers them
  const L = map.getLayersOrder(), want = sheet ? (map.getLayer("x-bm-under") ? "x-bm-under" : undefined) : hooks.solid() ? "building-3d" : L.slice(L.indexOf(UNDER_LABELS) + 1).find((id) => id !== ID3 && !(guest && id === guest.id));
  const put = (id, layer, to) => { if (!map.getLayer(id)) return map.addLayer(layer, to); const now = map.getLayersOrder(); if (now[now.indexOf(id) + 1] !== to) map.moveLayer(id, to); };
  if (guest) put(guest.id, guest.layer, want);
  put(ID3, layer3d, guest ? guest.id : want);
  if (sheet) put(sheet.id, sheet, ID3);
}
/** The stations come in: { id, layer, hole(lng, lat, height): inside a hall, off(): the tubes are gone }. */
export function join(g) {
  guest = g;
  if (cells) for (const c of cells) if (c.b) c.b.forEach(([b]) => gl.deleteBuffer(b));
  cells = null;
  if (T) swap();
  map.triggerRepaint();
}
/** "Under the ground" (below.js): a sheet over all that is drawn, with the tubes and the stations above it. off(): no tubes any more. */
export function cover(layer, off) {
  if (sheet && !layer && map.getLayer(sheet.id)) map.removeLayer(sheet.id);
  sheet = layer; sheetOff = off;
  if (T) swap();
}
export const covered = () => !!sheet;
/** The tubes step back while one level of a station stands out. */
export const dim = (v) => { back = v ? 0.35 : 1; };
export const ready = () => inTubes();
export const shown = () => on;
export const restack = () => { if (sheet && inTubes()) place(); };
/** Is there a tube in these bounds? */
export const inView = (b) => !!T && T.some((t) => tubed(t) && t.p.some((p) => p[0] > b.getWest() && p[0] < b.getEast() && p[1] > b.getSouth() && p[1] < b.getNorth()));
export const opacity = () => op;
export async function show(v) {
  on = !!v; $("ly-tun").checked = on; $("ly-tun-opts").hidden = !on;
  hooks.changed && hooks.changed();
  if (!on) hide();
  if (T) swap();
  if (!on || (await load()) || !on) { $("tun-st").hidden = true; return; }
  $("tun-st").textContent = "הנתונים על המנהרות לא נטענו. כדאי לנסות שוב בעוד כמה דקות."; $("tun-st").hidden = false;
}

// ---------- the card ----------
// where a point of a tunnel is on the screen, as drawn; null when behind the eye
function screen(p) {
  const [x, y] = near(p), z = p[2] * ex, c = map.getCanvas(), w = M[3] * x + M[7] * y + M[11] * z + M[15];
  return w <= 0 ? null : [((M[0] * x + M[4] * y + M[8] * z + M[12]) / w + 1) / 2 * c.clientWidth, (1 - (M[1] * x + M[5] * y + M[9] * z + M[13]) / w) / 2 * c.clientHeight];
}
function hit(pt) {
  let best = null, bd = matchMedia("(pointer: coarse)").matches ? 20 : 9;
  for (const t of T) {
    if (!tubed(t)) continue;
    let a = screen(t.p[0]);
    for (let i = 1; i < t.p.length; i++) {
      const b = screen(t.p[i]);
      if (a && b) {
        const dx = b[0] - a[0], dy = b[1] - a[1], f = Math.max(0, Math.min(1, ((pt.x - a[0]) * dx + (pt.y - a[1]) * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(a[0] + f * dx - pt.x, a[1] + f * dy - pt.y);
        if (d < bd) { bd = d; best = t; }
      }
      a = b;
    }
  }
  return best;
}
export const go = (url, text) => `<a href="${url}" target="_blank" rel="noopener">${text} ↗</a>`;
/** Where the picture of a tunnel or a bridge comes from, with links: the line, its height, how it is reckoned. */
export const source = (id, line, height, help) => `<p class="osm-src"><b>מקור התצוגה</b><br>${line} מ-OpenStreetMap, מפה חופשית שמתנדבים מעדכנים, דרך גרסאות לעם. ${go("https://www.openstreetmap.org/way/" + +id, "הקטע ב-OpenStreetMap")}<br>` +
  `${height} ${go("https://www.over.org.il/versions/45197489-1ecf-4698-846f-2cbe2c010889", "קווי הגובה של המרכז למיפוי ישראל")}<br>${go("/help#" + help, "איך זה מחושב")}</p><p class="fine">${CREDIT}</p>`;
/** The one drawn as a line on the ground under a click, from our own layers `ids`. */
export function flatAt(m, pt, ids) {
  const l = ids.filter((id) => m.getLayer(id)), d = matchMedia("(pointer: coarse)").matches ? 14 : 6;
  const f = l.length && m.queryRenderedFeatures([[pt.x - d, pt.y - d], [pt.x + d, pt.y + d]], { layers: l })[0];
  return f ? f.properties.id : null;
}
export function hide() { const c = $("tun-card"); if (c) c.hidden = true; }
function planCard(t) {
  const h = t.p.map((p) => p[2]), d = t.p.map((p) => p[3] - p[2]), m0 = (v) => Math.round(v).toLocaleString("he-IL"), P = PLANS[t.pl] || {}, year = /^(\d{4})-(\d\d)-(\d\d)$/.exec(P.at || "");
  $("tun-card-body").innerHTML = `<b>${esc(t.n)}</b><p class="tun-plan">${t.k === "lrt" ? "קו פעיל. העומק כאן הוא הערכה: לא מצאנו תוכנית פתוחה של מה שנבנה" : t.k === "lplan" ? "בבנייה, עוד לא פעילה" : "מתוכננת, עוד לא נבנתה"}</p><dl><dt>המסילה</dt><dd>${esc(t.t)}</dd><dt>אורך</dt><dd>${(t.L / 1000).toLocaleString("he-IL", { maximumFractionDigits: 1 })} ק"מ</dd>` +
    `<dt>גובה המסילה</dt><dd>${m0(Math.max(...h))} עד ${m0(Math.min(...h))} מ' מעל פני הים</dd><dt>מתחת לקרקע</dt><dd>${m0(Math.min(...d))} עד ${m0(Math.max(...d))} מ'</dd><dt>רוחב המנהרה</dt><dd>${m0(t.w)} מ'</dd></dl>` +
    `<p class="osm-src"><b>מקור התצוגה</b><br>התוואי והגובה לפי התוכנית: ${P.u ? go(P.u, esc(P.n + " (" + t.pl + ")")) : esc(t.pl)}${year ? `, שאושרה ב-${+year[3]}.${+year[2]}.${year[1]}` : ""}. נקרא מהתוכנית בעזרת מודל שפה (AI), דרך גרסאות לעם.${t.note ? " " + esc(t.note) + "." : ""} ` +
    `גובה הקרקע לפי ${go("https://www.over.org.il/versions/45197489-1ecf-4698-846f-2cbe2c010889", "קווי הגובה של המרכז למיפוי ישראל")}<br>${go(t.k === "lrt" || t.k === "lplan" ? "/help#lrt-under" : "/help#rail-plan", "מה נקרא ומה הונח")}</p>`;
  $("tun-card").hidden = false;
}
export function onMapClick(e) {
  hide();
  if (!inTubes() || map.getZoom() < FULL) return;
  let t = M && hit(e.point);
  const flat = !t;
  if (flat) { const id = flatAt(map, e.point, FLAT); t = id && T.find((x) => x.id === id); }
  if (!t) return;
  if (planned(t)) return planCard(t);
  const deep = flat ? 0 : Math.max(...t.p.map((p) => p[3] - p[2])), round = deep < 20 ? 5 : 10;
  $("tun-card-body").innerHTML = `<b>${esc(title(t))}</b><dl><dt>סוג</dt><dd>${NAME[t.k]}</dd>` + (t.r ? `<dt>${t.k === "road" ? "כביש" : "קו"}</dt><dd>${esc(t.r)}</dd>` : "") +
    `<dt>אורך הקטע</dt><dd>${t.L < 1000 ? t.L + " מ'" : (t.L / 1000).toLocaleString("he-IL", { maximumFractionDigits: 1 }) + ' ק"מ'}</dd>` +
    (flat ? "" : `<dt>מתחת לקרקע, לפי הערכה</dt><dd>עד כ-${Math.max(round, Math.round(deep / round) * round)} מ'</dd>`) + "</dl>" +
    source(t.id, "תוואי המנהרה", flat ? "המנהרה מצוירת כקו מקווקו על פני הקרקע, כי היא קצרה או שאין הערכה סבירה לעומק שלה. הערכת עומק מתבססת על" :
      t.pl ? `העומק הוא הערכה של האתר ולא מדידה: קו הרכבת כולו, על הגשרים והמנהרות שלו, חושב כקו אחד בשיפוע שרכבת יכולה לעלות, והוא מגיע אל הרציפים בגובה שרשום בתוכנית: ${PLANS[t.pl] && PLANS[t.pl].u ? go(PLANS[t.pl].u, esc(PLANS[t.pl].n + " (" + t.pl + ")")) : esc(t.pl)}. גובה הקרקע לפי` :
      t.l ? "העומק הוא הערכה של האתר ולא מדידה: קו הרכבת, על הגשרים והמנהרות שלו, חושב כקו אחד בשיפוע שרכבת יכולה לעלות. לא מצאתי מקור שמפרסם את העומק האמיתי. גובה הקרקע לפי" :
      "העומק הוא הערכה של האתר ולא מדידה: קו ישר בין הקרקע בשני הפתחים. לא מצאתי מקור שמפרסם את העומק האמיתי. גובה הקרקע לפי", "tunnels");
  $("tun-card").hidden = false;
}

// ---------- along a line ----------
/** Where a sampled line ({ pts, dist, ele }, as the worker's "profile" gives) runs in tunnels: `h`, the estimated height in a
 *  tunnel and NaN elsewhere; `cross`, tunnels it only passes above; `names`, the longest first; `blind`, tunnels it follows that have no estimate;
 *  up / down with the tunnel in place of the ground. Null when there is nothing to say. */
export function alongOf(list, { pts, dist, ele }) {
  const n = pts.length, h = new Float64Array(n).fill(NaN), names = new Map(), blind = new Set();
  let cross = [];
  if (n < 2) return null;
  const cos = Math.cos(pts[0][1] * RAD), X = (p) => p[0] * cos * RAD * R, Y = (p) => p[1] * RAD * R, P = pts.map((p) => [X(p), Y(p)]);
  const bb = P.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [1e12, 1e12, -1e12, -1e12]);
  for (const t of list) {
    if (t.L < 60) continue;
    const q = t.p.map((p) => [X(p), Y(p), t.ok ? p[2] : 0]), tb = q.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [1e12, 1e12, -1e12, -1e12]);
    if (tb[2] < bb[0] - 50 || tb[0] > bb[2] + 50 || tb[3] < bb[1] - 50 || tb[1] > bb[3] + 50) continue;
    let from = -1, best = [];
    for (let i = 0; i <= n; i++) {
      let d = Infinity, z = 0;
      if (i < n && P[i][0] > tb[0] - 25 && P[i][0] < tb[2] + 25 && P[i][1] > tb[1] - 25 && P[i][1] < tb[3] + 25) for (let k = 1; k < q.length; k++) {
        const a = q[k - 1], b = q[k], dx = b[0] - a[0], dy = b[1] - a[1], f = Math.max(0, Math.min(1, ((P[i][0] - a[0]) * dx + (P[i][1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
        const e = Math.hypot(a[0] + f * dx - P[i][0], a[1] + f * dy - P[i][1]);
        if (e < d) { d = e; z = a[2] + f * (b[2] - a[2]); }
      }
      // 25 m: the tiles are simplified, and a line may change tubes
      if (d < 25) { if (from < 0) { from = i; best = []; } best.push([d, z]); continue; }
      if (from < 0) continue;
      const run = dist[i - 1] - dist[from];
      if (run > 0.5 * t.L || run > 400) {      // it keeps to the tunnel
        if (!t.ok) blind.add(title(t));
        else { best.forEach(([, zz], j) => { if (Number.isNaN(h[from + j])) h[from + j] = zz; }); names.set(title(t), (names.get(title(t)) || 0) + run); }
      } else if (t.ok && t.L > 150 && run < 80) {
        const j = best.reduce((m, b, k) => (b[0] < best[m][0] ? k : m), 0);
        if (!cross.some((c) => c.n === title(t) && Math.abs(dist[c.i] - dist[from + j]) < 150)) cross.push({ i: from + j, ele: best[j][1], n: title(t) });   // two tubes, one mark
      }
      from = -1;
    }
  }
  for (const b of names.keys()) blind.delete(b);
  cross = cross.filter((c) => !names.has(c.n));      // the other tube of a tunnel it is in
  if (!cross.length && !names.size && !blind.size) return null;
  let up = 0, down = 0, ref = NaN;
  for (let i = 0; i < n; i++) {
    const e = Number.isNaN(h[i]) ? ele[i] : h[i];
    if (Number.isNaN(e)) continue;
    if (Number.isNaN(ref)) ref = e; else if (e - ref >= 1) { up += e - ref; ref = e; } else if (ref - e >= 1) { down += ref - e; ref = e; }
  }
  return { h, cross, names: [...names].sort((a, b) => b[1] - a[1]).map(([k]) => k), blind: [...blind], up, down };
}
export const along = async (r) => { const t = r && (await load()); return t ? alongOf(t.filter((x) => !planned(x)), r) : null; };

// ---------- wiring ----------
export const getState = () => (on ? null : { on: 0 });
export const setState = (s) => { if (s && s.on !== undefined) show(!!s.on); };
/** For the download of what the map shows (viewexport.js). */
export const forCut = () => T && { credit: "© OpenStreetMap contributors, דרך גרסאות לעם; הגובה: הערכה של מפה לעם", features: T.filter((t) => tubed(t) && !planned(t)).map((t) => ({ type: "Feature",
  properties: { name: title(t), ref: t.r, kind: NAME[t.k], osm_way: t.id, length_m: t.L, height_is: "estimate" }, geometry: { type: "LineString", coordinates: t.p.map((p) => p.slice(0, 3)) } })) };
/** The clear picture that keeps names off a tunnel, there before the first tile asks for it: added later, on
    "styleimagemissing", it made the map read again every tile that uses it. */
export function clear(m) {
  const add = () => { if (!m.hasImage("tun-clear")) m.addImage("tun-clear", { width: 4, height: 4, data: new Uint8Array(64) }); };
  m.once("style.load", add);
  m.on("styleimagemissing", (e) => { if (e.id === "tun-clear") add(); });
}
export function init(m, h) {
  map = m; hooks = h;
  $("ly-tun").onchange = (e) => show(e.target.checked);
  $("tun-card-x").onclick = hide;
  addLayerIds("ly-tun", [], (f) => { op = f; map.triggerRepaint(); });
  // the portals and names show from zoom 12, so an opening far out asks for nothing
  const near12 = () => { if (map.getZoom() >= 12) load(); if (T) map.off("moveend", near12); };
  map.on("moveend", near12); map.on("terrain", swap);
  map.once("idle", near12);
}
