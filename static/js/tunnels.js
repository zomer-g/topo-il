// Tunnels (docs/tunnels-research.md). Three things:
//   on every base map   a tunnel is thin dashes on the ground above it, with no road names, numbers or arrows on it,
//                       a mark at each portal and the tunnel's name once (style, tint, marks);
//   the layer ly-tun    the tunnel itself under the ground, seen through it (off by default, link key "tun");
//   along a line        its height in the section and in a measurement (along).
// The first needs only the base map's tiles. The rest reads /api/tunnels (server/tunnels.py), once, when it is needed.
// Its heights are OUR ESTIMATE, a straight line between the ground at the two portals: every place that shows one says so.
import { $, notify } from "./util.js";
import { addLayerIds } from "./layerpanel.js";

const R = 6371008.8, RAD = Math.PI / 180, ID3 = "x-tun-3d", NAME = { road: "מנהרת כביש", rail: "מנהרת רכבת", light: "מנהרת רכבת קלה" };
export const CREDIT = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>';
let map = null, hooks = {}, T = null, on = false, op = 1, gone = false;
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
/** The colours that fit the base map (applyBase in main.js). */
export function tint(photo) {
  if (!map) return;
  for (const [id, c] of Object.entries(colours(photo))) if (map.getLayer(id)) map.setPaintProperty(id, "line-color", c);
  const L = LOOK[photo ? "photo" : "map"];
  if (map.getLayer("tunnel_name")) { map.setPaintProperty("tunnel_name", "text-color", L[4]); map.setPaintProperty("tunnel_name", "text-halo-color", L[5]); }
}

// ---------- the data ----------
let asked = null, askedAt = 0;
/** The tunnels, or null while the server has none. Asked once; again after a minute when it failed. */
export function load() {
  if (T || (asked && Date.now() - askedAt < 60000)) return asked;
  askedAt = Date.now();
  return (asked = fetch("/api/tunnels").then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (!d || !d.ready || T) return T;
    T = d.t; marks();
    return T;
  }).catch(() => null));
}

// a mark at each portal, and one name for the tubes of one tunnel
function marks() {
  const pts = [], names = [], named = new Map();
  const turn = (a, b) => (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * RAD), b[1] - a[1]) / RAD + 360) % 360;
  for (const t of [...T].sort((a, b) => b.L - a.L)) {
    if (t.L < (t.k === "road" ? 80 : 300)) continue;
    const p = t.p, mouth = (a, b) => pts.push({ type: "Feature", properties: { r: turn(a, b), L: t.L }, geometry: { type: "Point", coordinates: a.slice(0, 2) } });
    if (t.o[0]) mouth(p[0], p[1]);
    if (t.o[1]) mouth(p.at(-1), p.at(-2));
    if (!t.n || t.L < 250 || !/מנהר|תעלת|מעבר/.test(t.n)) continue;   // a road's own name is not the tunnel's
    const m = p[p.length >> 1], was = named.get(t.n) || [];
    if (was.some((q) => Math.hypot((q[0] - m[0]) * 0.85, q[1] - m[1]) < 0.006)) continue;
    named.set(t.n, [...was, m]);
    names.push({ type: "Feature", properties: { n: t.n }, geometry: { type: "LineString", coordinates: p.map((q) => q.slice(0, 2)) } });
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
  tint(hooks.photo());
}
// a bracket across the road, open toward the open road
function mouthIcon() {
  const c = document.createElement("canvas"); c.width = c.height = 48;
  const g = c.getContext("2d");
  for (const [w, col] of [[9, "#fff"], [4.5, "#5b3212"]]) {
    g.strokeStyle = col; g.lineWidth = w; g.lineCap = "round"; g.lineJoin = "round";
    g.beginPath(); g.moveTo(5, 33); g.lineTo(12, 24); g.lineTo(36, 24); g.lineTo(43, 33); g.stroke();
  }
  return g.getImageData(0, 0, 48, 48);
}

// ---------- the layer: under the ground ----------
const COL = { road: [0.86, 0.36, 0.08], rail: [0.20, 0.30, 0.52], light: [0.55, 0.16, 0.45] }, SHOWN = 150;   // metres: shorter ones are not drawn in 3D
const VS = `attribute vec3 a, b; attribute vec2 s; attribute vec3 c; uniform mat4 m; uniform vec2 px; uniform float w; varying float side; varying vec3 col;
void main() {
  vec4 p = m * vec4(a, 1.), q = m * vec4(b, 1.);
  vec2 t = (q.xy / max(q.w, 1e-6) - p.xy / max(p.w, 1e-6)) * px * s.y; float l = length(t); t = l > 1e-6 ? t / l : vec2(1., 0.);
  p.xy += vec2(-t.y, t.x) * s.x * w / px * p.w;
  gl_Position = p; side = s.x; col = c;
}`;
const FS = `precision highp float; uniform float al; varying float side; varying vec3 col;
void main() { gl_FragColor = vec4(mix(vec3(1.), col, smoothstep(1., .72, abs(side))), 1.) * al; }`;
const S = 1e5;     // coordinates from an origin in the country, times S, stay within a float
let O = null, M = null, gl = null, pr = null, u = {}, tubes = null, posts = null;
const near = (p) => { const c = maplibregl.MercatorCoordinate.fromLngLat([p[0], p[1]]); return [(c.x - O.x) * S, (c.y - O.y) * S]; };
const len = (a, b) => Math.hypot((b[0] - a[0]) * Math.cos(a[1] * RAD), b[1] - a[1]) * RAD * R;
const mul = (a, b) => { const r = new Float64Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) r[j * 4 + i] += a[k * 4 + i] * b[j * 4 + k]; return r; };
function mesh() {
  const v = [], q = [];
  const seg = (out, a, za, b, zb, k) => { const A = [...near(a), za], B = [...near(b), zb]; for (const [e, s] of [[0, -1], [0, 1], [1, -1], [1, -1], [0, 1], [1, 1]]) out.push(...(e ? B : A), ...(e ? A : B), s, e ? -1 : 1, ...COL[k]); };
  for (const t of T) {
    if (!t.ok || t.L < SHOWN) continue;
    for (let i = 1, run = 0; i < t.p.length; i++) {
      const a = t.p[i - 1], b = t.p[i];
      seg(v, a, a[2], b, b[2], t.k);
      run += len(a, b);
      if (run > 250 && b[3] - b[2] > 8) { run = 0; seg(q, b, b[2], b, b[3], t.k); }   // a thin line up to the ground
    }
  }
  const put = (list) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.STATIC_DRAW); return { b, n: list.length / 11 }; };
  tubes = put(v); posts = put(q);
}
const layer3d = {
  id: ID3, type: "custom", renderingMode: "3d",
  onAdd(m, g) {
    gl = g; pr = gl.createProgram(); tubes = null;
    for (const [t, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const x = gl.createShader(t); gl.shaderSource(x, src); gl.compileShader(x); gl.attachShader(pr, x); }
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) console.error("tunnels: ", gl.getProgramInfoLog(pr));
    u = Object.fromEntries(["m", "px", "w", "al"].map((k) => [k, gl.getUniformLocation(pr, k)]));
    O = maplibregl.MercatorCoordinate.fromLngLat([35, 31.8]);
  },
  onRemove() { if (gl) { for (const b of [tubes, posts]) if (b) gl.deleteBuffer(b.b); gl.deleteProgram(pr); } tubes = posts = M = null; },
  render(g, args) {
    M = null;
    if (!T || map.getZoom() < 10) return;
    if (!tubes) mesh();
    const vp = args.defaultProjectionData ? args.defaultProjectionData.mainMatrix : args.modelViewProjectionMatrix;
    const up = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter()).meterInMercatorCoordinateUnits() * (map.terrain ? map.terrain.exaggeration : 0);
    M = mul(vp, [1 / S, 0, 0, 0, 0, 1 / S, 0, 0, 0, 0, up, 0, O.x, O.y, 0, 1]);
    gl.useProgram(pr);
    gl.uniformMatrix4fv(u.m, false, new Float32Array(M));
    gl.uniform2f(u.px, gl.canvas.width / 2, gl.canvas.height / 2);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthMask(false);
    const at = [["a", 3, 0], ["b", 3, 12], ["s", 2, 24], ["c", 3, 32]].map(([k, n, o]) => [gl.getAttribLocation(pr, k), n, o]), dp = gl.canvas.width / gl.canvas.clientWidth;
    const draw = ({ b, n }, w, al, f) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      for (const [l, k, o] of at) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, k, gl.FLOAT, false, 44, o); }
      gl.depthFunc(f); gl.uniform1f(u.w, w * dp); gl.uniform1f(u.al, al * op); gl.drawArrays(gl.TRIANGLES, 0, n);
    };
    const w = 1.4 + 2.2 * Math.min(1, Math.max(0, (map.getZoom() - 10) / 4));
    draw(posts, 0.8, 0.45, gl.ALWAYS);
    draw(tubes, w, 0.8, gl.GREATER);     // behind the ground: seen through it
    draw(tubes, w, 1, gl.LEQUAL);
    gl.depthMask(true); gl.depthFunc(gl.LEQUAL);
  },
};
export async function show(v) {
  on = !!v; $("ly-tun").checked = on; $("ly-tun-opts").hidden = !on;
  hooks.changed && hooks.changed();
  if (!on) { hide(); if (map.getLayer(ID3)) map.removeLayer(ID3); return; }
  const t = await load();
  if (!on) return;
  $("tun-st").textContent = t ? "" : "הנתונים על המנהרות לא נטענו. כדאי לנסות שוב בעוד כמה דקות.";
  $("tun-st").hidden = !!t;
  if (t && !map.getLayer(ID3)) map.addLayer(layer3d);
  if (!t && !gone) { gone = true; notify("שכבת המנהרות לא נטענה", { type: "error" }); }
}

// ---------- the card ----------
// where a point of a tunnel is on the screen, as drawn; null when behind the eye
function screen(p) {
  const [x, y] = near(p), z = p[2], c = map.getCanvas(), w = M[3] * x + M[7] * y + M[11] * z + M[15];
  return w <= 0 ? null : [((M[0] * x + M[4] * y + M[8] * z + M[12]) / w + 1) / 2 * c.clientWidth, (1 - (M[1] * x + M[5] * y + M[9] * z + M[13]) / w) / 2 * c.clientHeight];
}
function hit(pt) {
  let best = null, bd = matchMedia("(pointer: coarse)").matches ? 20 : 9;
  for (const t of T) {
    if (!t.ok || t.L < SHOWN) continue;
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
export function hide() { const c = $("tun-card"); if (c) c.hidden = true; }
export function onMapClick(e) {
  hide();
  if (!on || !T || !M) return;
  const t = hit(e.point);
  if (!t) return;
  const deep = Math.max(...t.p.map((p) => p[3] - p[2])), round = deep < 20 ? 5 : 10;
  $("tun-card-body").innerHTML = `<b>${esc(title(t))}</b><dl><dt>סוג</dt><dd>${NAME[t.k]}</dd>` + (t.r ? `<dt>${t.k === "road" ? "כביש" : "קו"}</dt><dd>${esc(t.r)}</dd>` : "") +
    `<dt>אורך הקטע</dt><dd>${t.L < 1000 ? t.L + " מ'" : (t.L / 1000).toLocaleString("he-IL", { maximumFractionDigits: 1 }) + ' ק"מ'}</dd>` +
    `<dt>מתחת לקרקע, לפי הערכה</dt><dd>עד כ-${Math.max(round, Math.round(deep / round) * round)} מ'</dd></dl>` +
    `<p class="fine">הגובה משוער: קו ישר בין הקרקע בשני הפתחים, ולא תוכנית המנהרה. אין מקור שמפרסם את הגובה האמיתי. הקו: ${CREDIT}, דרך גרסאות לעם.</p>`;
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
export const along = async (r) => { const t = r && (await load()); return t ? alongOf(t, r) : null; };

// ---------- wiring ----------
export const getState = () => (on ? { on: 1 } : null);
export const setState = (s) => { if (s && s.on) show(true); };
/** For the download of what the map shows (viewexport.js). */
export const forCut = () => T && { credit: "© OpenStreetMap contributors, דרך גרסאות לעם; הגובה: הערכה של מפה לעם", features: T.filter((t) => t.ok && t.L >= SHOWN).map((t) => ({ type: "Feature",
  properties: { name: title(t), ref: t.r, kind: NAME[t.k], osm_way: t.id, length_m: t.L, height_is: "estimate" }, geometry: { type: "LineString", coordinates: t.p.map((p) => p.slice(0, 3)) } })) };
export function init(m, h) {
  map = m; hooks = h;
  map.on("styleimagemissing", (e) => { if (e.id === "tun-clear" && !map.hasImage("tun-clear")) map.addImage("tun-clear", { width: 4, height: 4, data: new Uint8Array(64) }); });
  $("ly-tun").onchange = (e) => show(e.target.checked);
  $("tun-card-x").onclick = hide;
  addLayerIds("ly-tun", [], (f) => { op = f; map.triggerRepaint(); });
  // the portals and names show from zoom 12, so an opening far out asks for nothing
  const near12 = () => { if (map.getZoom() >= 12) load(); if (T) map.off("moveend", near12); };
  map.on("moveend", near12);
  map.once("idle", near12);
}
