// Pilot (docs/building-models-in-map.md): building models made from permit drawings.
// Data: static/data/building-models.json (pipeline/building_models_map/pack.py): floors as rings
// in metres east and north of a point, levels from the drawing's 0.00, and that 0.00 above sea level.
// Drawn by a custom WebGL layer, because MapLibre's fill-extrusion cannot show a drawing's levels on
// 3D ground: it adds the ground under each polygon's own middle, so floors of different shapes slide
// apart on a slope, and it takes no negative base, so no basements.
// The place of 0.00 follows the terrain's exaggeration, the building's own height does not (as the
// ordinary buildings). The lowest walls go down to the lowest ground under them.
// Models built on Guy's screen (server/modelgen.py) come with the pilot's in /api/building-models. bm=d:r<request id>
// shows one's draft too (the r keeps an id of digits from being read as a number), for an admin only: /admin/models opens the map this way in a frame and sends its corrections.
// About a hundred models over all Jerusalem: only those in view are drawn and get their neighbours back, and from
// afar each is a dot (x-bm-pt).
// Link: bm=on:1 (r:x draws the same floors as fill-extrusion, for the comparison only).
import { $, geojson, notify } from "./util.js";
import { touch } from "./state.js";
import { decodePolygons } from "./mvt.js";

const COL = { basement: [.6, .6, .63], ground: [.86, .74, .6], upper: [.93, .85, .74], roof_room: [.82, .7, .66], balcony: [.6, .74, .8] };
const M_LAT = 110900;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
let draft = null, map, on = false, how = "m", models = null, layer = null, sel = null;

export function init(m) { map = m; map.on("sourcedata", onTerrainTile); map.on("styledata", restVis); map.on("moveend", () => { tilesIn++; if (on) putBack(); }); }
const exag = () => (map.terrain ? map.terrain.exaggeration : 1);
// The lowest ground under each outline. Not map.queryTerrainElevation: it works out all the tiles of the
// view anew for every point, and with 291 models that took 4 of the first 7 seconds of a page. The heights
// are kept and read again only after terrain tiles arrive, at most every 300 ms (GROUND_MS) while they do.
const GROUND_MS = 300;
let tilesIn = 1, groundAt = 0, groundV = 0, groundK = 0;
function onTerrainTile(e) { if (e.sourceId === "terrain" && e.tile) tilesIn++; }
/** Called once a frame: true once the kept heights are out of date and may be read again. */
function groundTick(k) {
  if (groundV === tilesIn && groundK === k) return;
  const wait = groundAt + GROUND_MS - performance.now();
  if (wait > 0 && groundK === k) { setTimeout(() => map.triggerRepaint(), wait + 5); return; }
  groundAt = performance.now(); groundV = tilesIn; groundK = k;
}
function groundUnder(md) {
  if (md.gv === groundV && md.gk === groundK && md.gr === md.ring && md.ga === md.at) return md.low0;
  const z = map.terrain.tileManager.maxzoom;
  let low = Infinity;
  for (const p of md.ring) { const [lng, lat] = toLL(md, p), e = map.terrain.getElevationForLngLatZoom(new maplibregl.LngLat(lng, lat), z); if (e != null) low = Math.min(low, e); }
  md.gv = groundV; md.gk = groundK; md.gr = md.ring; md.ga = md.at;
  return (md.low0 = low);
}
// Models of the Western Negev communities (vol: an outer volume from an outline, not a permit drawing) are not
// shown beside the October 7 tool or layer. Looked at once a frame, so oct7.js needs to know nothing of it.
let calm = false;
const negev = (m) => m.id.startsWith("neg-");
function calmTick() {
  const c = document.body.dataset.mode === "oct7" || !!($("ly-o7") && $("ly-o7").checked);
  if (c === calm) return;
  calm = c;
  setTimeout(() => { if (!on) return; const md = calm && models.find((m) => m.id === sel); if (md && negev(md)) { sel = null; $("bm-card").hidden = true; } dotFilter(); hideTwins(false); hideTwins(true); map.triggerRepaint(); });
}
/** The models in or near the view; a wide margin, since a tall building shows before its foot does. */
function inView() {
  const b = map.getBounds(), [w, s, e, n] = [b.getWest() - .003, b.getSouth() - .003, b.getEast() + .003, b.getNorth() + .003];
  return new Set((models || []).filter((m) => !(calm && negev(m)) && m.mid[0] > w && m.mid[0] < e && m.mid[1] > s && m.mid[1] < n));
}
const toLL = (md, [x, y]) => [md.at[0] + x / (111320 * Math.cos((md.at[1] * Math.PI) / 180)), md.at[1] + y / M_LAT];

let loading = null;
const load = () => (loading = loading || read().catch((e) => { loading = null; throw e; }));
async function read() {
  const r0 = await fetch("/api/building-models");
  if (!r0.ok) throw new Error("models " + r0.status);
  models = (await r0.json()).m;
  if (draft) {
    const r = await fetch(`/api/admin/models/${encodeURIComponent(draft)}/work`).then((q) => (q.ok ? q.json() : null)).catch(() => null);
    if (r && r.model) { models = models.filter((m) => m.id !== r.model.id); models.push(r.model); }
  }
  models.forEach(ready);
}
/** The models as volumes for the viewshed and line of sight (buildings.js), whether the layer is on or not:
 *  [{ id, c, tw, bb, parts: [{ poly, b, top }], air: [{ poly, b, top }] }], levels in metres above sea level. Balconies
 *  (open, with air below) are apart in air, for the shadows; basements are left out (they reach under the yard
 *  and the neighbours). A part's b is its bottom, as drawn; without one it goes down to the ground: the lowest floors,
 *  ground floors (stepped up a slope) and those on a basement. */
export async function volumes() {
  await load();
  return models.map((md) => {
    const parts = md.f.filter((f) => f.k !== "balcony" && f.k !== "basement").map((f) => ({ poly: f.r.map((r) => r.map((p) => toLL(md, p))), b: f.b > md.base && f.k !== "ground" && !onBasement(md, f) ? md.zero + f.b : undefined, top: md.zero + f.t }));
    const all = parts.flatMap((p) => p.poly[0]), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
    const air = md.f.filter((f) => f.k === "balcony").map((f) => ({ poly: f.r.map((r) => r.map((p) => toLL(md, p))), b: md.zero + f.b, top: md.zero + f.t }));
    return { id: md.id, c: md.mid, tw: md.tw, parts, air, bb: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  }).filter((v) => v.parts.length);
}
// most of the floor lies right on basement floors (by a grid of points)
function onBasement(md, f) {
  const under = md.f.filter((g) => g.k === "basement" && g.t > f.b - 1 && g.b < f.b);
  if (!under.length) return false;
  const inside = ([x, y], rings) => {
    let c = false;
    for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++)
      if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
    return c;
  };
  const xs = f.r[0].map((p) => p[0]), ys = f.r[0].map((p) => p[1]), N = 16, x0 = Math.min(...xs), y0 = Math.min(...ys);
  let all = 0, on = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const p = [x0 + (i + .5) / N * (Math.max(...xs) - x0), y0 + (j + .5) / N * (Math.max(...ys) - y0)];
    if (!inside(p, f.r)) continue;
    all++;
    if (under.some((g) => inside(p, g.r))) on++;
  }
  return on * 2 > all;
}
function ready(md) {
  md.main = md.f.filter((f) => f.k !== "balcony");
  const r = md.main.reduce((a, f) => (f.a > a.a ? f : a)).r[0];
  md.mid = toLL(md, r.reduce((a, p) => [a[0] + p[0] / r.length, a[1] + p[1] / r.length], [0, 0]));
  if (md.tw === undefined) md.tw = md.mid;       // a point inside the same building on the base map; null: it is not there
  md.low = Math.min(...md.f.map((f) => f.b));
  md.base = Math.min(...md.main.map((f) => f.b));   // walls go down to the ground from here, balconies do not
  md.top = Math.max(...md.f.map((f) => f.t));
  md.ring = r;
}
// the admin page moves the draft while it is on screen
addEventListener("message", (e) => {
  const m = e.data && e.data.bmDraft;
  if (!draft || !m || !models || e.origin !== location.origin || e.source !== parent) return;
  const i = models.findIndex((q) => q.id === m.id);
  ready(m);
  if (i < 0) models.push(m); else { m.buf = models[i].buf; models[i] = m; }
  map.triggerRepaint();
});

// ---------- mesh: ear clipping is enough for outlines of up to some hundred corners ----------
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
function ears(ring) {
  let area = 0;
  ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; area += p[0] * q[1] - q[0] * p[1]; });
  const v = area > 0 ? ring.slice() : ring.slice().reverse(), out = [];
  while (v.length > 3) {
    let cut = -1;
    for (let i = 0; i < v.length && cut < 0; i++) {
      const a = v[(i + v.length - 1) % v.length], b = v[i], c = v[(i + 1) % v.length];
      if (cross(a, b, c) <= 1e-9) continue;
      if (!v.some((p) => p !== a && p !== b && p !== c && cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0)) cut = i;
    }
    if (cut < 0) cut = 0;   // a degenerate corner: drop it
    out.push([v[(cut + v.length - 1) % v.length], v[cut], v[(cut + 1) % v.length]]);
    v.splice(cut, 1);
  }
  out.push(v);
  return out;
}
// A hole joins the outline by the shortest cut that crosses nothing, so the ears leave courtyards and a stadium's pitch open.
function joined([out, ...holes]) {
  const turn = (r) => r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0);
  let v = turn(out) > 0 ? out.slice() : out.slice().reverse();
  const left = holes.filter((h) => h.length > 2).map((h) => (turn(h) < 0 ? h : h.slice().reverse()));
  while (left.length) {
    const all = [v, ...left], C = [];
    left.forEach((h, k) => v.forEach((p, i) => h.forEach((q, j) => C.push([Math.hypot(p[0] - q[0], p[1] - q[1]), k, i, j]))));
    C.sort((a, b) => a[0] - b[0]);
    const clear = ([, k, i, j]) => {
      const p = v[i], q = left[k][j], o = v[(i + v.length - 1) % v.length], n = v[(i + 1) % v.length];
      // a point used by an earlier cut stands twice in v: the cut goes from the copy whose inner side faces the hole
      const l = cross(o, p, q) > 0, m = cross(p, n, q) > 0;
      return (cross(o, p, n) > 0 ? l && m : l || m) && all.every((r) => r.every((a, m) => {
        const b = r[(m + 1) % r.length];
        return a === p || b === p || a === q || b === q || cross(p, q, a) * cross(p, q, b) > 0 || cross(a, b, p) * cross(a, b, q) > 0;
      }));
    };
    const [, k, i, j] = C.find(clear) || C[0], h = left.splice(k, 1)[0];
    v = [...v.slice(0, i + 1), ...h.slice(j), ...h.slice(0, j + 1), ...v.slice(i)];
  }
  return v;
}
function mesh(md, floor) {
  const T = [], E = [];
  for (const f of md.f) {
    const c = COL[f.k] || COL.upper, b = f.k !== "balcony" && f.b === md.base ? Math.min(f.b, floor) : f.b;
    for (const r of f.r) r.forEach((p, i) => {
      const q = r[(i + 1) % r.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, n = [(q[1] - p[1]) / l, (p[0] - q[0]) / l, 0];
      for (const [x, z] of [[p, b], [q, b], [q, f.t], [p, b], [q, f.t], [p, f.t]]) T.push(x[0], x[1], z, ...n, ...c);
      E.push(p[0], p[1], f.t + .03, q[0], q[1], f.t + .03);
      E.push(p[0], p[1], b, p[0], p[1], f.t);
    });
    for (const t of ears(joined(f.r))) for (const p of t) T.push(p[0], p[1], f.t, 0, 0, 1, ...c);
  }
  return { T: new Float32Array(T), E: new Float32Array(E) };
}

const VS = `attribute vec3 a_pos; attribute vec3 a_nrm; attribute vec3 a_col; uniform mat4 u_mvp; uniform vec3 u_sun; varying vec3 v_col;
void main(){ float l = .62 + .38 * max(0., dot(a_nrm, u_sun)); v_col = a_col * l; gl_Position = u_mvp * vec4(a_pos, 1.); }`;
const FS = `precision mediump float; varying vec3 v_col; uniform vec4 u_c; void main(){ gl_FragColor = u_c.a > 0. ? u_c : vec4(v_col, 1.); }`;
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
function makeLayer() {
  let gl, pr, loc = {};
  return {
    id: "x-bm-3d", type: "custom", renderingMode: "3d",
    onAdd(m, g) {
      gl = g; pr = gl.createProgram(); loc = {};
      for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); gl.attachShader(pr, h); }
      gl.linkProgram(pr);
      for (const md of models) md.buf = null;
    },
    render(g, args) {
      const vp = args.defaultProjectionData ? args.defaultProjectionData.mainMatrix : args.modelViewProjectionMatrix, k = exag();
      calmTick();
      gl.useProgram(pr);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
      const at = (n) => (loc[n] ??= gl.getAttribLocation(pr, n)), u = (n) => (loc[n] ??= gl.getUniformLocation(pr, n));
      if (map.getZoom() < 14) return;
      gl.uniform3f(u("u_sun"), ...sunDir);
      const seen = inView();
      if (map.terrain) groundTick(k);
      for (const md of models) {
        if (!seen.has(md)) { md.M = null; continue; }
        // the lowest ground under the outline, in the drawing's levels; read again when it changes (tiles arrive)
        const low = map.terrain ? groundUnder(md) : Infinity;
        // with 3D off the ground is flat at 0: the building stands with its ground floor on it
        const zero = map.terrain ? md.zero * k : -Math.min(...md.main.filter((f) => f.k !== "basement").map((f) => f.b));
        // the terrain's tile is not here yet (the ground reads exactly 0): a model now would hang high over it on endless walls;
        // the 80 m alone missed buildings that stand lower than that above the sea
        if (map.terrain && (!Number.isFinite(low) || low < zero + (md.low - 80) * k || (low === 0 && zero + md.low * k > 8))) { md.M = null; continue; }
        const floor = Number.isFinite(low) ? Math.floor((low - zero - .5) * 2) / 2 : md.low;
        if (!md.buf || md.floor !== floor) {
          const { T, E } = mesh(md, floor);
          md.floor = floor; md.T = T; md.n = T.length / 9; md.ne = E.length / 3;
          md.buf = md.buf || [gl.createBuffer(), gl.createBuffer()];
          [T, E].forEach((d, i) => { gl.bindBuffer(gl.ARRAY_BUFFER, md.buf[i]); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW); });
        }
        // plain numbers, not Float32Array: 32 bits hold a Mercator place only to 2 m
        const mc = maplibregl.MercatorCoordinate.fromLngLat(md.at, zero), s = mc.meterInMercatorCoordinateUnits();
        const M = mul(vp, [s, 0, 0, 0, 0, -s, 0, 0, 0, 0, s, 0, mc.x, mc.y, mc.z, 1]);
        md.M = M;
        gl.uniformMatrix4fv(u("u_mvp"), false, new Float32Array(M));
        gl.uniform4f(u("u_c"), 0, 0, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, md.buf[0]);
        [["a_pos", 0], ["a_nrm", 12], ["a_col", 24]].forEach(([n, o]) => { gl.enableVertexAttribArray(at(n)); gl.vertexAttribPointer(at(n), 3, gl.FLOAT, false, 36, o); });
        gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1);
        gl.drawArrays(gl.TRIANGLES, 0, md.n);
        gl.disable(gl.POLYGON_OFFSET_FILL);
        gl.disableVertexAttribArray(at("a_nrm")); gl.disableVertexAttribArray(at("a_col"));
        gl.bindBuffer(gl.ARRAY_BUFFER, md.buf[1]);
        gl.vertexAttribPointer(at("a_pos"), 3, gl.FLOAT, false, 12, 0);
        if (sel === md.id) gl.uniform4f(u("u_c"), .02, .36, .46, 1); else gl.uniform4f(u("u_c"), .33, .28, .24, 1);
        gl.drawArrays(gl.LINES, 0, md.ne);
      }
    },
  };
}
/** The model under a screen point: its triangles projected as they were drawn, the nearest one wins. */
function pick(pt) {
  const { clientWidth: W, clientHeight: H } = map.getCanvas();
  let best = null, bz = Infinity;
  for (const md of models || []) if (md.M && md.T) {
    const P = [];
    for (let i = 0; i < md.T.length; i += 9) {
      const [x, y, z] = [md.T[i], md.T[i + 1], md.T[i + 2]], m = md.M, w = m[3] * x + m[7] * y + m[11] * z + m[15];
      P.push([((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) * W / 2, (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) * H / 2, w]);
    }
    for (let i = 0; i < P.length; i += 3) {
      const [a, b, c] = [P[i], P[i + 1], P[i + 2]], q = [pt.x, pt.y];
      if (a[2] <= 0 || b[2] <= 0 || c[2] <= 0) continue;
      const s = [cross(a, b, q), cross(b, c, q), cross(c, a, q)];
      if (!(s.every((v) => v >= 0) || s.every((v) => v <= 0))) continue;
      const z = Math.min(a[2], b[2], c[2]);
      if (z < bz) { bz = z; best = md; }
    }
  }
  return best;
}

// ---------- the ordinary extrusion of the same building is hidden ----------
// The base map's tiles merge buildings with the same (default) height into one feature, so the
// filter that hides the twin takes its neighbours too: they are put back from the tile (x-bm-rest).
const HIDE = ["building-3d", "x-bld"], kept = {};
const REST = "x-bm-rest";
const twins = (md) => [md.tw, ...(md.tx || [])].filter(Boolean);     // tx: more buildings of the base map that the model covers
const inRing = ([x, y], g) => { let s = false; for (let i = 0, j = g.length - 1; i < g.length; j = i++) if ((g[i][1] > y) !== (g[j][1] > y) && x < ((g[j][0] - g[i][0]) * (y - g[i][1])) / (g[j][1] - g[i][1]) + g[i][0]) s = !s; return s; };
const done = new Map();       // z14 tile -> its features, once read
async function neighbours(near) {
  const n = 2 ** 14, N = 4096 * n, tiles = new Map();
  const px = ([lng, lat]) => [((lng + 180) / 360) * N, ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * N];
  const ll = ([x, y]) => [(x / N) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / N))) * 180) / Math.PI];
  const key = (p) => p.map((v) => Math.floor(v / 4096)).join("/"), want = new Set([...near].flatMap(twins).map((q) => key(px(q))).filter((k) => !done.has(k)));
  if (!want.size) return false;
  for (const t of models.flatMap(twins)) { const p = px(t), k = key(p); if (want.has(k)) tiles.set(k, [...(tiles.get(k) || []), p]); }
  const url = map.getSource("openmaptiles").tiles[0];
  await Promise.all([...tiles].map(async ([k, pts]) => {
    const [x, y] = k.split("/").map(Number), feats = [], r = await fetch(url.replace("{z}", 14).replace("{x}", x).replace("{y}", y)).catch(() => null);
    if (!r || !r.ok) return;
    for (const f of decodePolygons(await r.arrayBuffer(), ["building"], 14, x, y)) {
      const own = f.polys.filter((g) => pts.some((p) => inRing(p, g[0])));
      if (own.length && !f.props.hide_3d) for (const g of f.polys) if (!own.includes(g))
        feats.push({ type: "Feature", properties: { h: +f.props.render_height || 0, b: +f.props.render_min_height || 0 }, geometry: { type: "Polygon", coordinates: g.map((q) => q.map(ll)) } });
    }
    done.set(k, feats);
  }));
  return true;
}
async function putBack() {
  if (!models || map.getZoom() < 13.5) return;
  const news = await neighbours(inView()).catch(() => false);
  if (!on || !map.getLayer("building-3d") || !done.size) return;
  const rest = { type: "FeatureCollection", features: [...done.values()].flat() };
  if (map.getSource(REST)) { if (news) map.getSource(REST).setData(rest); }
  else geojson(map, REST, rest, [{ id: REST, type: "fill-extrusion", minzoom: 14, paint: {
    "fill-extrusion-color": map.getPaintProperty("building-3d", "fill-extrusion-color"), "fill-extrusion-opacity": map.getPaintProperty("building-3d", "fill-extrusion-opacity") ?? 1,
    "fill-extrusion-base": ["get", "b"], "fill-extrusion-height": ["get", "h"] } }]);
  restVis();
}
function restVis() {      // follows the 3D buildings switch
  if (!map.getLayer(REST)) return;
  const v = map.getLayoutProperty("building-3d", "visibility") || "visible";
  if ((map.getLayoutProperty(REST, "visibility") || "visible") !== v) map.setLayoutProperty(REST, "visibility", v);
}
function hideTwins(hide) {
  for (const id of HIDE) if (map.getLayer(id)) {
    if (hide && !(id in kept)) {
      kept[id] = map.getFilter(id) || null;
      const away = [">", ["distance", { type: "MultiPoint", coordinates: models.filter((m) => !(calm && negev(m))).flatMap(twins) }], 0];
      map.setFilter(id, kept[id] ? ["all", kept[id], away] : away);
    } else if (!hide && id in kept) { map.setFilter(id, kept[id]); delete kept[id]; }
  }
}
function extrusion() {      // the other way to draw, for the comparison in the report
  const fc = { type: "FeatureCollection", features: models.flatMap((md) => md.f.map((f) => ({ type: "Feature",
    properties: { b: f.b, t: f.t, c: "rgb(" + (COL[f.k] || COL.upper).map((v) => Math.round(v * 255)).join(",") + ")" },
    geometry: { type: "Polygon", coordinates: f.r.map((r) => [...r, r[0]].map((p) => toLL(md, p))) } }))) };
  geojson(map, "x-bm", fc, [{ id: "x-bm", type: "fill-extrusion", paint: { "fill-extrusion-color": ["get", "c"], "fill-extrusion-base": ["get", "b"], "fill-extrusion-height": ["get", "t"] } }]);
}
// Light and shadow draws the models whether this layer is on or not (their shadows are the models'),
// lit from its sun; no dots, list or card then.
const LIGHT = [-.448, -.647, .617];
let lent = false, sunDir = LIGHT;
export function lend(v) {
  if (v === lent) return;
  lent = v;
  if (!v) sunDir = LIGHT;
  if (v && models && !map.getLayer("x-bm-3d")) map.addLayer(layer = layer || makeLayer());
  else if (!v && (!on || how === "x") && map.getLayer("x-bm-3d")) map.removeLayer("x-bm-3d");
}
/** The sun over the models while lent: azimuth and altitude in degrees. */
export function light(az, alt) {
  const r = Math.PI / 180, a = Math.max(0, alt) * r;
  if (lent) sunDir = [-Math.sin(az * r) * Math.cos(a), -Math.cos(az * r) * Math.cos(a), Math.sin(a)];   // the outlines run clockwise, so the walls' normals point in
}
export async function show(v) {
  on = v;
  if (v) {
    await load();
    if (how === "x") extrusion(); else if (!map.getLayer("x-bm-3d")) map.addLayer(layer = layer || makeLayer());
    dots();
    list();
    hideTwins(true);
    putBack();
  } else {
    for (const id of [lent ? "" : "x-bm-3d", "x-bm", DOT, REST]) if (id && map.getLayer(id)) map.removeLayer(id);
    for (const id of ["x-bm", DOT, REST]) if (map.getSource(id)) map.removeSource(id);
    if (models) hideTwins(false);
    $("bm-card").hidden = true;
  }
  $("ly-bm").checked = v;
  $("ly-bm-opts").hidden = !v;
  touch();
}

// Straight down first and tilt only once the ground there has loaded: a tilted camera that lands
// before the terrain ends up under it. A drag, a wheel or another flight on the way cancels the tilt.
let trip = 0;
function flyTo(md) {
  const id = ++trip, stop = (e) => { if (e.originalEvent) trip++; };
  map.on("movestart", stop);
  map.flyTo({ center: md.mid, zoom: 16.5, pitch: 0, bearing: 0, speed: 1.6, maxDuration: 6000 });
  map.once("moveend", () => map.once("idle", () => {
    map.off("movestart", stop);
    if (id === trip && Math.hypot(map.getCenter().lng - md.mid[0], map.getCenter().lat - md.mid[1]) < .002)
      map.easeTo({ center: md.mid, zoom: 17.5, pitch: 58, bearing: -40, duration: 1500 });
  }));
}
/** Turns the layer on and flies to one model (modelreq.js). */
export async function open(id) {
  await show(true);
  const md = models.find((m) => m.id === id);
  if (md) flyTo(md);
}
// the models are easy to miss on a national map: dots from afar, and a list to fly by
const DOT = "x-bm-pt";
function dots() {
  if (map.getSource(DOT)) return;
  geojson(map, DOT, { type: "FeatureCollection", features: models.map((m) => ({ type: "Feature", properties: { id: m.id, vol: negev(m) ? 1 : 0 }, geometry: { type: "Point", coordinates: m.mid } })) },
    [{ id: DOT, type: "circle", maxzoom: 15, paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 2.5, 13, 6], "circle-color": "#b5651d", "circle-stroke-color": "#fff", "circle-stroke-width": 1.5,
      "circle-opacity": ["interpolate", ["linear"], ["zoom"], 14, 1, 15, 0], "circle-stroke-opacity": ["interpolate", ["linear"], ["zoom"], 14, 1, 15, 0] } }]);
  dotFilter();
}
const dotFilter = () => { if (map.getLayer(DOT)) map.setFilter(DOT, calm ? ["==", ["get", "vol"], 0] : null); };
function list() {
  const s = document.createElement("select"), ms = [...models].sort((a, b) => a.name.localeCompare(b.name, "he") || a.year - b.year);
  s.id = "bm-pick"; s.setAttribute("aria-label", "מעבר לבניין");
  s.append(new Option(`מעבר לאחד מ-${ms.length} הבניינים`, ""), ...ms.map((m) => new Option(m.name + (m.year ? ` (${m.year})` : ""), m.id)));
  s.onchange = () => { const md = models.find((m) => m.id === s.value); if (md) flyTo(md); };
  $("bm-go").replaceChildren(s);
}
// ---------- card ----------
const PLACE = { grid: "לפי רשת הקואורדינטות שבמפת המדידה", parcel: "לפי גבולות החלקה", osm: "הותאם למתאר הבניין במפת הרקע, המיקום והכיוון משוערים", hand: "סומן ידנית, משוער", gis: "לפי שכבת המבנים שממנה נלקח המתאר" };
// the file's page in the municipality's public archive: every model must show where it came from
const source = (md) => md.url || `https://ykpubdata.jerusalem.muni.il/#/Details?TikNum=${md.tik}&SystemCode=26400046&Page=ArchivInfo`;
const link = ([t, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)} ↗</a>`;
const srcRow = (md) => md.vol
  ? `${md.tik ? `<tr><td>תוכנית</td><td><a href="${esc(source(md))}" target="_blank" rel="noopener">תיק בניין <bdi>${esc(md.tik)}</bdi> ↗</a>, הארכיון ההנדסי של הוועדה המקומית לתכנון ובנייה נגב מערבי</td></tr>` : ""}<tr><td>מצב המבנה</td><td>${esc(md.vol.asof)}</td></tr><tr><td>מקור המתאר</td><td>${link(md.vol.outline)}</td></tr><tr><td>מקור הגבהים</td><td>${link(md.vol.heights)}</td></tr>`
  : `<tr><td>מקור</td><td><a href="${source(md)}" target="_blank" rel="noopener">${md.url && !negev(md) ? "תוכנית" : "תיק בניין"} <bdi>${esc(md.tik || "טיוטה")}</bdi> ↗</a>, ${negev(md) ? "הארכיון ההנדסי של הוועדה המקומית לתכנון ובנייה נגב מערבי" : md.url ? "מינהל התכנון" : "עיריית ירושלים"}${md.year ? `, ${md.year}` : ""}</td></tr>`;
const srcText = (md) => (md.vol ? `מתאר: ${md.vol.outline.join(", ")}. גבהים: ${md.vol.heights.join(", ")}` : `${negev(md) ? "הארכיון ההנדסי של הוועדה המקומית לתכנון ובנייה נגב מערבי, תיק" : md.url ? "מינהל התכנון, תוכנית" : "ארכיון תיקי הבניין של עיריית ירושלים, תיק"} ${md.tik || "טיוטה"} (${source(md)})`);
const num = (v, d = 1) => `<bdi>${v.toLocaleString("he-IL", { maximumFractionDigits: d })}</bdi>`;
export function onMapClick(e) {
  if (on && map.getZoom() < 14 && map.getLayer(DOT)) {
    const { x, y } = e.point, d = map.queryRenderedFeatures([[x - 8, y - 8], [x + 8, y + 8]], { layers: [DOT] })[0], m = d && models.find((q) => q.id === d.properties.id);
    if (m) { $("bm-card").hidden = true; flyTo(m); return true; }
  }
  const md = on && how === "m" && map.getZoom() >= 14 ? pick(e.point) : null, box = $("bm-card");
  sel = md ? md.id : null;
  map.triggerRepaint();
  box.hidden = !md;
  if (!md) return false;
  box.innerHTML = `<b>${esc(md.name)}</b><span class="bm-tag">${md.tag || "מודל לפי תוכנית היתר, לא לפי מה שנבנה"}</span>
    <table>${md.floors ? `<tr><td>קומות</td><td>${num(md.floors, 0)}${md.below ? " ומרתף" : ""}</td></tr>` : ""}<tr><td>גובה המודל</td><td>${num(md.top - Math.max(md.low, 0))} מ'</td></tr>
    <tr><td>שטח קומה</td><td>${num(md.area[0])} מ"ר${md.area[1] ? ` (${num(md.area[1])} לפי השרטוט)` : ""}</td></tr>
    <tr><td>מפלס הכניסה</td><td>${num(md.zero, 2)} מ' מעל פני הים${md.zest ? " (משוער, לפי מודל הקרקע)" : ""}</td></tr>
    <tr><td>מיקום</td><td>${PLACE[md.place]}${md.place_m ? `, דיוק כ-${num(md.place_m)} מ'` : ""}</td></tr>
    ${srcRow(md)}
    ${md.st ? `<tr><td>סטטוס בתיק</td><td>${md.st}</td></tr>` : ""}
    <tr><td>איך נבנה</td><td>${md.vol && !md.tik ? "מהמתאר ומהגבהים שלמעלה" : "לפי תוכנית הבניין"}, בתהליך שמשלב מודל שפה (AI) וקוד. <a href="/help#models" target="_blank">התהליך</a></td></tr></table>
    ${md.more ? `<p class="fine">${md.more}</p>` : ""}
    <div class="bm-dl"><b>הורדת המודל</b> <button type="button" class="btn ghost" data-x="glb" title="לתוכנות תלת-ממד">GLB</button> <button type="button" class="btn ghost" data-x="stl" title="להדפסה בתלת-ממד">STL</button> <button type="button" class="btn ghost" data-x="geojson" title="הקומות על המפה, לתוכנות GIS">GeoJSON</button>
      <p class="fine">GLB לתוכנות תלת-ממד, STL להדפסה (המידות במטרים, אז תוכנת הדפסה שקוראת מילימטרים תציג <bdi>1:1000</bdi>), GeoJSON לתוכנות GIS. בשימוש במודל ציינו את המקור.</p></div>
    <a class="btn ghost" href="mailto:guy@z-g.co.il?subject=${encodeURIComponent("טעות במודל בניין: " + md.name + " (" + md.id + ")")}">דיווח על טעות או בקשת הסרה</a>`;
  for (const q of box.querySelectorAll("[data-x]")) q.onclick = () => save(md, q.dataset.x);
  return true;
}
async function save(md, x) {
  try {
    const E = await import("./bldexport.js"), tri = (r) => ears(joined(r)), src = srcText(md);
    const data = x === "glb" ? E.glb(md, tri, COL, src) : x === "stl" ? E.stl(md, tri) : E.geojson(md, src);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([data], { type: { glb: "model/gltf-binary", stl: "model/stl", geojson: "application/geo+json" }[x] }));
    a.download = `omap-${md.id.replace(/[^\w.-]/g, "")}.${x}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  } catch { notify("ההורדה לא הצליחה. נסו שוב.", { error: true }); }
}
export const getState = () => (on ? { on: 1, r: how === "x" ? "x" : null, d: draft && "r" + draft } : null);
export async function setState(o) { how = o.r === "x" ? "x" : "m"; draft = /^r[0-9a-f]{16}$/.test(o.d) ? o.d.slice(1) : null; await show(true); }
