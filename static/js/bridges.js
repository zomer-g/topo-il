// Bridges (docs/tunnels-research.md, "גשרים"): from zoom 13, with the terrain, a road or railway that crosses a valley, or passes
// above another road or railway (interchanges), goes on a deck in the air, on pillars, in place of the base map's line on the ground.
// The data is /api/bridges (server/bridges.py). Its heights are OUR ESTIMATE, from the ground, the roads that go on from the
// bridge and what passes under it (server/bridgeheights.py); `side` is the raised road beside a bridge. The pillars are only an
// illustration: the card and the layer's settings say so. A bridge over a stream or a track on flat ground stays a line on the
// map. Like the tunnels, the layer is on by default (key "brg" only when it is off).
import { $, UNDER_BRIDGES, UNDER_LABELS } from "./util.js";
import { addLayerIds } from "./layerpanel.js";
import * as walk from "./bridgewalk.js";
import { BED as BEDS, DARK, EDGE, LEAST, LIGHT, STEEL, STONE, VIOLET } from "./rails.js";
import { cellsOf, esc, flatAt, go, inSight, len, mul, source } from "./tunnels.js";

const ID3 = "x-brg-3d", RAD = Math.PI / 180, IN = 13, FULL = 13.5, S = 1e5;
let map = null, hooks = {}, T = null, SIDES = [], PLANS = {}, WHOLE = new Map(), RAMPS = false, on = true, op = 1;

// ---------- the base map's bridges ----------
// Its tiles do not say which bridge is which, so while the decks are drawn its bridge lines (bridge_land_*) fade out inside the country, and
// the bridges that have no deck are drawn from our data with the same layers. The outline runs a little inside the borders:
// between the two a bridge is drawn twice, the same, and beyond them the data has none and the base map's stay.
const LAND = { type: "Polygon", coordinates: [[[34.25, 31.37], [34.80, 32.80], [35.03, 33.075], [35.13, 33.08], [35.44, 33.06], [35.54, 33.10], [35.57, 33.25], [35.63, 33.24], [35.77, 33.30], [35.83, 33.10], [35.84, 32.95], [35.82, 32.87],
  [35.74, 32.74], [35.62, 32.68], [35.55, 32.63], [35.53, 32.40], [35.52, 32.10], [35.52, 31.80], [35.46, 31.50], [35.43, 31.20], [35.37, 30.95], [35.16, 30.60], [35.12, 30.30], [35.08, 30.00], [34.98, 29.62], [34.95, 29.55], [34.91, 29.52], [34.285, 31.225], [34.25, 31.37]]] };
const BASE = ["bridge_motorway_link_casing", "bridge_secondary_tertiary_casing", "bridge_trunk_primary_casing", "bridge_motorway_casing", "bridge_motorway_link", "bridge_street",
  "bridge_secondary_tertiary", "bridge_trunk_primary", "bridge_motorway", "bridge_major_rail", "bridge_major_rail_bed", "bridge_major_rail_line", "bridge_transit_rail", "bridge_transit_rail_bed", "bridge_transit_rail_line"];
const flat = (id) => id.replace("bridge_", "bridge_flat_"), land = (id) => id.replace("bridge_", "bridge_land_"), OURS = ["bridge_shadow", "bridge_no_labels"];
/** Before the map is made (buildStyle in main.js): the bridges inside the country get layers of their own. To fade them by a
 *  rule on where each line lies would do too, but turning such a rule on makes the map read all its street tiles again. */
export function style(s) {
  s.layers = s.layers.flatMap((l) => {
    if (!BASE.includes(l.id)) return [l];
    const f = l.filter || ["all"], own = { ...l, id: land(l.id), layout: { ...l.layout }, paint: { ...l.paint }, filter: ["all", f, ["within", LAND]] };
    return [{ ...l, filter: ["all", f, ["!", ["within", LAND]]] }, own];
  });
}
const inAir = () => !!(on && !broken && T && map.terrain);
function swap() {
  const v = inAir();
  if (v) place(); else if (map.getLayer(ID3)) map.removeLayer(ID3);
  const fade = (a, b) => ["interpolate", ["linear"], ["zoom"], IN, a, FULL, b];
  for (const id of BASE) {
    if (map.getLayer(land(id))) map.setPaintProperty(land(id), "line-opacity", v ? fade(1, 0) : 1);
    if (map.getLayer(flat(id))) map.setPaintProperty(flat(id), "line-opacity", v ? fade(0, 1) : 0);
  }
  if (map.getLayer(OURS[0])) map.setPaintProperty(OURS[0], "line-opacity", v ? fade(0, 0.22) : 0);
  if (map.getLayer(OURS[1])) map.setLayoutProperty(OURS[1], "visibility", v && hooks.roads() ? "visible" : "none");
  // railways under construction that are drawn from their plan: their own line on the ground goes while the deck is there
  if (hooks.building) hooks.building.raised(v && RAMPS);
}
/** After the base map or its colours changed (applyBase in main.js). */
export function tint() {
  if (!map) return;
  swap();
  for (const id of BASE) if (map.getLayer(id)) for (const x of [land(id), flat(id)]) if (map.getLayer(x)) map.setPaintProperty(x, "line-color", map.getPaintProperty(id, "line-color"));
  look = null;
}
function flats() {
  const src = (features) => ({ type: "geojson", data: { type: "FeatureCollection", features } }), vis = { visibility: hooks.roads() ? "visible" : "none" };
  const feat = (t) => ({ type: "Feature", properties: { id: t.id, class: t.c, ramp: t.ramp, w: t.w, brunnel: "bridge" }, geometry: { type: "LineString", coordinates: t.p.map((q) => q.slice(0, 2)) } });
  map.addSource("x-brg-f", src(T.filter((t) => !t.ok).map(feat)));
  map.addSource("x-brg-s", src([...T.filter((t) => t.ok), ...SIDES].map(feat)));
  const order = map.getLayersOrder();
  for (const id of BASE) {
    const l = map.getLayer(id) && map.getStyle().layers.find((x) => x.id === id);
    // filter[1]: the base map's own filter, without the "outside the country" that style() put around it
    if (l) map.addLayer({ id: flat(id), type: "line", source: "x-brg-f", minzoom: IN, filter: l.filter[1], layout: { ...l.layout, ...vis }, paint: { ...l.paint, "line-opacity": 0 } }, order[order.indexOf(land(id)) + 1]);
  }
  map.addLayer({ id: OURS[0], type: "line", source: "x-brg-s", minzoom: IN, layout: vis, paint: { "line-color": "#2b2118", "line-opacity": 0, "line-blur": 3, "line-width": ["interpolate", ["exponential", 2], ["zoom"], 13, 4, 20, ["*", ["get", "w"], 8]] } }, UNDER_BRIDGES);
  // names, numbers and arrows of a road would lie on the ground below its bridge: clear pictures keep them off, as in tunnels.js
  if (map.getLayer("tunnel_no_labels")) map.addLayer({ id: OURS[1], type: "symbol", source: "x-brg-s", minzoom: FULL, layout: { visibility: "none", "symbol-placement": "line", "symbol-spacing": 12, "icon-image": "tun-clear", "icon-allow-overlap": true, "icon-rotation-alignment": "viewport", "icon-padding": 1 } }, "tunnel_no_labels");
  tint();
}

// ---------- the data ----------
let asked = null, askedAt = 0;
function load() {
  if (T || (asked && Date.now() - askedAt < 60000)) return asked;
  askedAt = Date.now();
  // the few whose plan gave all their elements (server/bridgefull.py), by their ways. Not in an embed (no hooks.order there)
  const whole = hooks.order ? fetch("/api/bridges/elements").then((r) => (r.ok ? r.json() : null)).catch(() => null) : null;
  const building = hooks.order && hooks.building ? hooks.building.load() : null;
  return (asked = Promise.all([fetch("/api/bridges?v=5").then((r) => (r.ok ? r.json() : null)), whole, building]).then(([d, w, r]) => {
    if (!d || !d.ready || T) return T;
    T = d.t;
    for (const b of (w && w.t) || []) drawn(b); SIDES = (d.side || []).filter((s) => s.p.length > 1);
    // the slopes of the tracks that go on from a bridge drawn from its plan (server/rails.py)
    if (r && [...WHOLE.values()].some((b) => b.rail)) { RAMPS = true; for (const s of r.up || []) SIDES.push({ c: "rail", build: true, from: s.a, w: 5, p: s.p }); }
    PLANS = d.plans || {}; flats();
    return T;
  }).catch(() => null));
}

/** A bridge with all its elements. Our list may not have it (still under construction in OpenStreetMap), and a railway's height there is
 *  only our estimate: then it is drawn along the line of its plan, over our ground. */
function drawn(b) {
  const mine = T.filter((t) => b.ways.includes(t.id));
  if (mine.length && !b.rail) { for (const t of mine) WHOLE.set(t.id, b); return; }
  const n = b.line.length - 1, every = Math.max(1, Math.round(5 / b.step)), p = [], un = [];
  for (let i = 0; i <= n; i = i < n ? Math.min(n, i + every) : n + 1) {
    const h = b.up[i], g = b.gr && b.gr[i];
    if (h === null || g === null || g === undefined) continue;
    p.push([...b.line[i], h, g]); un.push(b.un[i]);
  }
  if (p.length < 2) return;
  const t = { id: "plan:" + b.k, way: b.ways[0], c: b.rail ? "rail" : "secondary", n: b.n, r: "", w: 12, L: Math.round(n * b.step), ok: true, p, lone: !mine.length };
  T = T.filter((x) => !mine.includes(x)); T.push(t); WHOLE.set(t.id, b);
}

// ---------- the decks ----------
// A deck is as wide as its road is drawn at this zoom: the road goes on in the air. Its real width made a slab of it.
const KIND = ["motorway", "trunk", "primary", "secondary", "tertiary", "minor", "ramp", "rail", "transit", "build"], K = Object.fromEntries(KIND.map((k, i) => [k, i]));
const FROM = [["bridge_motorway", "bridge_motorway_casing"], ["bridge_trunk_primary", "bridge_trunk_primary_casing"], ["bridge_trunk_primary", "bridge_trunk_primary_casing"], ["bridge_secondary_tertiary", "bridge_secondary_tertiary_casing"],
  ["bridge_secondary_tertiary", "bridge_secondary_tertiary_casing"], ["bridge_street", null], ["bridge_motorway_link", "bridge_motorway_link_casing"], ["bridge_major_rail", null], ["bridge_transit_rail", null], ["bridge_major_rail", null]];
const kindOf = (t) => (t.build ? K.build : t.c === "rail" || t.c === "transit" ? K[t.c] : t.ramp && t.c === "motorway" ? K.ramp : K[t.c]);
// c: a point of the middle line; l: sideways (longer in a bend); e: how far sideways (-1..1), metres along, 1 for the under side,
// shade; k: kind, height over the ground (-1: a wall or a pillar), 0 the road / 1 concrete.
// The ground on the screen is a coarser mesh than the one the heights come from, and may stand some metres over a road that
// comes down to it: near the ground the deck is judged as if it were that much nearer the eye, so that it goes on to its end.
// a railway wears what it wears on the ground (rails.js)
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
const VS = `#define DARK_ ${DARK.toFixed(3)}
attribute vec3 c; attribute vec2 l; attribute vec4 e; attribute vec3 k; uniform mat4 m; uniform float mu, ex, mpp; uniform vec2 px[10]; uniform vec3 inC[10], edC[10];
varying vec3 a, b; varying vec4 q;
void main() {
  int i = int(k.x + .5); float half_ = px[i].y * mpp, thick = max(1.8, 1.4 * mpp);
  vec2 along = vec2(l.y, -l.x);
  vec3 p = vec3(c.xy + (l * e.x * half_ + along * e.y * max(1.3, .7 * mpp)) * mu, c.z * ex + .4 + .5 * mpp - e.z * thick);
  gl_Position = m * vec4(p, 1.);
  float near_ = k.y < 0. ? 0. : 8. * (1. - smoothstep(2., 9., k.y));
  vec3 away = normalize(vec3(m[0][3] * mu, m[1][3] * mu, m[2][3]));
  vec4 n = m * vec4(p - away * near_ * vec3(mu, mu, 1.), 1.);
  if (near_ > 0. && n.w > 0.) gl_Position.z = n.z / n.w * gl_Position.w;
  a = inC[i]; b = edC[i]; q = vec4(e.x * half_, half_ * px[i].x / px[i].y, k.z > .5 ? e.w : -1., i > 8 ? -half_ * DARK_ : i > 6 ? half_ * DARK_ : 0.);
}`;
const FS = `precision highp float;
#define STEEL_ vec3(${hex(STEEL).map((v) => v.toFixed(3)).join(", ")})
#define VIOLET_ vec3(${hex(VIOLET).map((v) => v.toFixed(3)).join(", ")})
 varying vec3 a, b; varying vec4 q; uniform float al, mpp; uniform vec3 so;
void main() {
  vec3 c = q.z >= 2. ? so * (q.z - 2.) : q.z >= 0. ? vec3(.80, .78, .74) * q.z : mix(a, b, smoothstep(q.y - .5 * mpp, q.y + .5 * mpp, abs(q.x)));
  float w = abs(q.w);
  if (q.z < 0. && w > 0.) c = mix(q.w < 0. ? VIOLET_ : STEEL_, c, smoothstep(w - .5 * mpp, w + .5 * mpp, abs(q.x)));
  gl_FragColor = vec4(c, 1.) * al;
}`;
let O = null, M = null, gl = null, pr = null, u = {}, at = [], cells = null, ex = 1, look = null;
const F = 12, near = (p) => { const c = maplibregl.MercatorCoordinate.fromLngLat([p[0], p[1]]); return [(c.x - O.x) * S, (c.y - O.y) * S]; };
// The ground on the screen is made of coarser tiles than the heights come from, and here and there lies a metre or three beside them:
// a road that comes down to our ground would end in a step over the road that is drawn. So raised roads that join are moved together:
// where they touch the ground they go with the ground that is shown, and between those places the move changes evenly along the road
// (a bend in the deck is worse than a metre of height). Read again after terrain tiles arrive, not every frame.
const READ_MS = 300;
let tilesIn = 1, readAt = 0, readV = 0;
/** Every raised piece gets the group it joins (`t.net`): its points, and which are next to which. */
function nets(list) {
  const at = new Map(), up = [], root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  for (const t of list) t.at = t.p.map((q, j) => {
    const k = spot(j || !t.from ? q : t.from) /* a slope that starts beside the middle of its bridge moves with it */; let i = at.get(k);
    if (i === undefined) { at.set(k, i = up.length); up.push(i); }
    return i;
  });
  for (const t of list) for (const i of t.at) up[root(i)] = root(t.at[0]);
  const by = new Map();
  for (const t of list) {
    const r = root(t.at[0]); let g = by.get(r);
    if (!g) by.set(r, g = { of: new Map(), q: [], e: [], v: -1 });
    if (t.md) g.md = [...(g.md || []), t];
    t.at = t.at.map((i, j) => { let k = g.of.get(i); if (k === undefined) { g.of.set(i, k = g.q.length); g.q.push(t.p[j]); } return k; });
    for (let j = 1; j < t.at.length; j++) if (t.at[j] !== t.at[j - 1]) g.e.push([t.at[j - 1], t.at[j], 1 / Math.max(1, len(t.p[j - 1], t.p[j]))]);
    t.net = g;
  }
}
/** The even move of a group's points: `fix` holds the known ones (NaN elsewhere). Conjugate gradients. */
function even(n, e, fix) {
  const x = Float64Array.from(fix, (f) => f || 0), D = new Float64Array(n), free = (i) => fix[i] !== fix[i];
  for (const [a, b, w] of e) { D[a] += w; D[b] += w; }
  const by = (v) => { const o = new Float64Array(n); for (const [a, b, w] of e) { const d = w * (v[a] - v[b]); o[a] += d; o[b] -= d; } return o; };
  const r = by(x).map((v, i) => (free(i) ? -v : 0)), z = r.map((v, i) => v / (D[i] || 1)), p = z.slice();
  let rz = r.reduce((s, v, i) => s + v * z[i], 0);
  for (let k = 0; k < 2 * n + 20 && rz > 1e-8; k++) {
    const q = by(p).map((v, i) => (free(i) ? v : 0)), a = rz / (p.reduce((s, v, i) => s + v * q[i], 0) || 1);
    let s = 0;
    for (let i = 0; i < n; i++) { x[i] += a * p[i]; r[i] -= a * q[i]; z[i] = r[i] / (D[i] || 1); s += r[i] * z[i]; }
    for (let i = 0; i < n; i++) p[i] = z[i] + s / rz * p[i];
    rz = s;
  }
  return x;
}
function lay(g) {
  g.v = readV;
  const z = map.terrain.tileManager.maxzoom, k = map.terrain.exaggeration || 1, n = g.q.length;
  const d = g.q.map((q) => { const e = map.terrain.getElevationForLngLatZoom(new maplibregl.LngLat(q[0], q[1]), z), v = e ? e / k - q[3] : NaN; return Math.abs(v) < 15 ? v : NaN; });   // NaN: no tile there yet
  const fix = d.map((v, i) => (g.q[i][2] - g.q[i][3] <= 0.7 ? v : NaN));
  for (const t of g.md || []) t.p.forEach((q, j) => { const r = onModel(t, j); if (r !== null) fix[t.at[j]] = (q[2] + t.mo + r) / k - q[2]; });
  const as = (g.md || []).map((t) => MODELS.get(t.md)).join() + k;
  if (g.d && g.as === as && d.every((v, i) => Object.is(v, g.d[i]))) return;
  g.as = as;
  g.d = d; g.s = d.map((v) => v || 0); g.m = new Float64Array(n);
  if (!fix.some((v) => v === v)) return;
  // the ground under a deck moved too: where too little room would be left over it, that point is held up
  for (let round = 0; round < 4; round++) {
    g.m = even(n, g.e, fix);
    let more = false;
    for (let i = 0; i < n; i++) if (fix[i] !== fix[i] && d[i] === d[i]) {
      const h = g.q[i][2] - g.q[i][3], least = d[i] - h + Math.min(5, 0.7 * h);
      if (g.m[i] < least - 0.1) { fix[i] = least; more = true; }
    }
    if (!more) break;
  }
}
// A bridge that has a model from its own permit (`md`, server/bridges.py on_models) is that model while it is drawn: here only its
// tracks or road are laid on it, and the raised road on both sides goes up or down to it. The model is not exaggerated (bldmodels.js),
// so how far it stands from its own levels is asked for, and given to `lay` as a place whose height is known.
const MODELS = new Map();          // model -> metres it stands above its own levels now, null while it is not drawn
function models() {
  let changed = false;
  for (const [id, was] of MODELS) {
    const r = hooks.model ? hooks.model(id) : null, v = r === null ? null : Math.round(r * 20) / 20;
    if (v !== was) { MODELS.set(id, v); changed = true; }
  }
  if (changed) { tilesIn++; readAt = 0; }
}
const onModel = (t, i) => (t.md && i >= t.mr[0] && i <= t.mr[1] ? MODELS.get(t.md) ?? null : null);
const move = (t, i) => (t.net && t.net.m ? t.net.m[t.at[i]] : 0), under = (t, i) => (t.net && t.net.s ? t.net.s[t.at[i]] : 0);
const now = (t) => t.p.flatMap((q, i) => [move(t, i), under(t, i)]).concat(t.md && MODELS.get(t.md) !== null ? 99 : 0);
/** Squares in sight whose ground has changed on the screen are made again, a few milliseconds of them a frame. */
function reread(seen) {
  if (readV !== tilesIn) {
    const wait = readAt + READ_MS - performance.now();
    if (wait > 0) setTimeout(() => map.triggerRepaint(), wait + 5); else { readAt = performance.now(); readV = tilesIn; }
  }
  const end = performance.now() + 4;
  for (const c of seen) if (c.v !== readV) {
    if (performance.now() > end) { map.triggerRepaint(); return; }
    c.v = readV;
    for (const t of c.list) if (t.net.v !== readV) lay(t.net);
    if (c.list.some((t) => now(t).some((d, i) => Math.abs(d - t.d[i]) > 0.15))) { gl.deleteBuffer(c.b); mesh(c); }
  }
}
// where a bridge begins and ends: the wall of the road beside it is closed there, and goes on a little under the deck, over the
// round end of the base map's own line on the ground
let ends = null;
const spot = (q) => Math.round(q[0] * 1e5) * 1e8 + Math.round(q[1] * 1e5);
function bridgeEnd(q) {
  if (!ends) { ends = new Map(); for (const t of T) if (t.ok) { ends.set(spot(t.p[0]), [t.p[1], t.L]); ends.set(spot(t.p.at(-1)), [t.p.at(-2), t.L]); } }
  return ends.get(spot(q));
}
/** Where the piers of the plan stand along one way, in its metres: those within 15 m of it, and not past its ends. */
function piersOn(b, p, D) {
  return b.piers.map((m) => near1(p, b.line[Math.min(b.line.length - 1, Math.round(m / b.step))])).filter((x) => x.d < 15 && x.i + x.f > 0.01 && x.i + x.f < p.length - 1.01).map((x) => D[x.i] + (D[x.i + 1] - D[x.i]) * x.f);
}
/** The nearest place on a line to a point: d metres away, at the share f of its piece i. */
function near1(p, q) {
  let best = { d: 1e9 };
  const kx = Math.cos(q[1] * RAD) * 111320, ky = 110574;
  for (let i = 0; i < p.length - 1; i++) {
    const dx = (p[i + 1][0] - p[i][0]) * kx, dy = (p[i + 1][1] - p[i][1]) * ky, x = (q[0] - p[i][0]) * kx, y = (q[1] - p[i][1]) * ky, f = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(x - f * dx, y - f * dy);
    if (d < best.d) best = { d, i, f };
  }
  return best;
}
/** What the plan tells at the places of one line: the deck's depth and its edges, in metres. null where it does not. */
function shape(b, p) {
  return p.map((q) => {
    const x = near1(b.line, q), i = Math.min(b.line.length - 1, Math.round(x.i + x.f));
    if (x.d > 15) return null;
    const k = [0, 1, -1, 2, -2].map((d) => i + d).find((j) => b.up[j] != null && b.un[j] != null), e = b.edge && b.edge[i];
    return k === undefined ? null : { deep: b.up[k] - b.un[k], wide: e && e[0] && e[1] ? (e[0] + e[1]) / 2 : 0 };
  });
}
const BED = BEDS.rail;      // half the width a railway's deck is drawn at when its real one is not known
// the decks of one square of the country, made when it first comes into sight (all of them at once held the opening for 0.15 s)
function mesh(cell) {
  const out = [];
  for (const t of cell.list) {
    const wall = !t.id;         // the raised road beside a bridge: it stands on walls down to the ground, with no pillars
    const p = t.p, xy = p.map(near), kind = kindOf(t);
    if (t.net.v < 0) lay(t.net);
    t.d = now(t);
    const own = WHOLE.get(t.id), sh = own && shape(own, p), real = (i) => (sh && sh[i]) || null, big = (i) => (kind >= K.rail && real(i) && real(i).wide ? real(i).wide / BED : 1);
    const dir = (a, b) => { const x = xy[b][0] - xy[a][0], y = xy[b][1] - xy[a][1], l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
    const st = p.map((q, i) => {
      const a = i ? dir(i - 1, i) : dir(0, 1), b = i < p.length - 1 ? dir(i, i + 1) : a, x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y) || 1, mi = Math.min(1.6, 1 / Math.max(0.3, (a[0] * x + a[1] * y) / l));
      return { x: xy[i][0], y: xy[i][1], h: q[2] + move(t, i), g: q[3] + under(t, i), up: q[2] - q[3], l: [-y / l * mi * big(i), x / l * mi * big(i)], r: big(i), deep: real(i) ? real(i).deep : 0 };
    });
    t.st = st;
    // under side: as deep as the plan says, else a thickness that only illustrates (in the shader)
    const v = (s, h, side, along, low, shade, stone, l = s.l) => out.push(s.x, s.y, low && s.deep ? h - s.deep : h, ...l, side, along, low && s.deep ? 0 : low, shade, kind, stone === 2 ? -1 : s.up, stone ? 1 : 0);
    const quad = (f) => { for (const [i, j] of [[0, 0], [1, 0], [0, 1], [0, 1], [1, 0], [1, 1]]) f(i, j); };
    // always walls, also where a short piece is high: without them the base map's own line shows on the ground below it (Guy, 2027-01-01)
    // (its foot is a little wider than the road: the base map's line is not exactly ours, and would show as a thin strip along the wall)
    const foot = kind >= K.rail ? 1.6 : 1.15;
    // a track stands on a bank of earth, its sides sloping down to the ground: an upright wall of ten metres looked like a dam (Guy, 2027-01-01).
    // Not in a city or an interchange (a road bridge within 400 m), nor a light rail: a bank would cover the lanes and the tracks beside it
    const mid = p[p.length >> 1], earth = wall && (kind === K.build || kind === K.rail && !T.some((o) => o.ok && o.c !== "rail" && o.c !== "transit" && Math.abs(o.p[0][1] - mid[1]) < 0.01 && near1(o.p, mid).d < 400));
    const unit = maplibregl.MercatorCoordinate.fromLngLat([p[0][0], p[0][1]]).meterInMercatorCoordinateUnits() * S;
    const bank = (s, side, ahead) => { if (!earth || s.h - s.g < 1) return s; const o = Math.hypot(...s.l) || 1, d = Math.min(0.8, 9 / (s.h - s.g)) * (s.h - s.g + 3) * unit, [ax, ay] = ahead || [0, 0]; return { ...s, x: s.x + (s.l[0] / o * side + ax) * d, y: s.y + (s.l[1] / o * side + ay) * d }; };
    // a bank is lit from the north-west, whichever way its track was drawn (2 and on: the colour of earth, in the shader)
    const dim = (side, j, l) => (!earth ? (side < 0 ? 0.92 : 0.74) * (j ? 0.9 : 1) : 2 + (1 - 0.05 * side * (l[0] + l[1]) / (Math.hypot(...l) || 1)) * (j ? 0.96 : 1));
    const laid = (i) => onModel(t, i) !== null;
    for (let i = 1; i < st.length; i++) {
      const s = [st[i - 1], st[i]], top = laid(i - 1) && laid(i);      // on its model: the track alone
      if (sh && kind >= K.rail && s[0].r > 1) {      // the real deck: concrete, and on it one track or two
        quad((i2, j) => v(s[i2], s[i2].h, 2 * j - 1, 0, 0, 1.06, 1));
        // two tracks go on 3.55 m from the edges, so that they part where the deck grows wider before it parts
        const two = s[0].r * BED > 4.5 && s[1].r * BED > 4.5;
        for (const c of two ? [-1, 1] : [0]) for (const [a, b, shade, up] of [[-1.3, 1.3, 0.72, 0.12], [-0.85, -0.6, 0.38, 0.22], [0.6, 0.85, 0.38, 0.22]])
          quad((i2, j) => v(s[i2], s[i2].h + up, (c * (s[i2].r * BED - 3.55) + (j ? b : a)) / BED / s[i2].r, 0, 0, shade, 1));
      } else quad((i2, j) => v(s[i2], s[i2].h, 2 * j - 1, 0, 0, 1, 0));
      if (top) continue;
      if (wall) {
        for (const side of [-1, 1]) quad((i2, j) => v(j ? bank(s[i2], side) : s[i2], j ? s[i2].g - 3 : s[i2].h, j ? side * foot : side, 0, 0, dim(side, j, s[i2].l), 2));
        continue;
      }
      quad((i2, j) => v(s[i2], s[i2].h, 2 * j - 1, 0, 1, 0.52, 1));
      for (const side of [-1, 1]) quad((i2, j) => v(s[i2], s[i2].h, side, 0, j, side < 0 ? 0.92 : 0.74, 1));
    }
    if (wall) for (const [a, o] of [[0, 1], [p.length - 1, p.length - 2]]) {
      const b = st[a].up > 1 && !laid(a) && bridgeEnd(p[a]); if (!b) continue;
      const [x, y] = near(b[0]), dx = x - st[a].x, dy = y - st[a].y, l = Math.hypot(dx, dy) || 1, far = Math.min(6, b[1] * 0.15) * maplibregl.MercatorCoordinate.fromLngLat([p[a][0], p[a][1]]).meterInMercatorCoordinateUnits() * S;
      const s = st[a], e = { ...s, x: s.x + dx / l * far, y: s.y + dy / l * far, l: [-dy / l, dx / l] }, from = { ...s, l: e.l };
      const on = [dx / l, dy / l];
      for (const side of [-1, 1]) quad((i2, j) => v(j ? bank(i2 ? e : from, side, i2 && on) : i2 ? e : from, j ? s.g - 3 : s.h - 0.4, j ? side * foot : side, 0, 0, dim(a || earth ? side : -side, j, e.l), 2));   // at the start it looks back: left is right
      quad((i2, j) => v(j ? bank(e, 2 * i2 - 1, on) : e, j ? s.g - 3 : s.h - 0.4, (2 * i2 - 1) * (j ? foot : 1), 0, 0, earth ? 3 - 0.05 * (on[0] + on[1]) : j ? 0.76 : 0.84, 2));
    }
    // the ends of a deck drawn from its plan alone: a wall down to the ground where the plan has an abutment, else the box is closed
    if (sh && !wall) for (const [i, m] of [[0, 0], [st.length - 1, own.step * (own.line.length - 1)]]) if (st[i].deep) {
      const down = own.ends.some((e) => Math.abs(e - m) < 2);
      quad((i2, j) => v(st[i], j ? (down ? st[i].g - 3 : st[i].h - st[i].deep) : st[i].h, 2 * i2 - 1, 0, 0, j && down ? 0.74 : 0.84, down ? 2 : 1));
    }
    // pillars, evenly spread and standing where the deck is high enough, unless the bridge's plan says where they are
    const high = Math.max(...st.map((s) => s.h - s.g)), D = [0]; for (let i = 1; i < p.length; i++) D.push(D[i - 1] + len(p[i - 1], p[i]));
    const n = wall ? 0 : Math.max(1, Math.round(D.at(-1) / Math.min(60, Math.max(30, high * 0.9))));
    const even_ = Array.from({ length: Math.max(1, n - 1) }, (_, k) => D.at(-1) * (n === 1 ? 0.5 : (k + 1) / n));
    for (const d of wall ? [] : own && own.piers.length ? piersOn(own, p, D) : even_) {
      let i = 1; while (i < D.length - 1 && D[i] < d) i++;
      const f = (d - D[i - 1]) / (D[i] - D[i - 1] || 1), a = st[i - 1], b = st[i], mix = (z) => a[z] + (b[z] - a[z]) * f, s = { x: mix("x"), y: mix("y"), h: mix("h"), g: mix("g"), up: mix("up"), deep: mix("deep") };
      if (s.h - s.g < (own && own.piers.length ? 1 : 5) || laid(i - 1) && laid(i)) continue;
      const o = dir(i - 1, i), r = (a.r + b.r) / 2, l = [-o[1] * r, o[0] * r], w = 0.42;
      for (const [c1, c2, shade] of [[[-w, -1], [w, -1], 0.84], [[w, 1], [-w, 1], 0.84], [[w, -1], [w, 1], 0.68], [[-w, 1], [-w, -1], 0.90]])
        quad((i2, j) => { const c = i2 ? c2 : c1; v(s, j ? s.g - 6 : s.h - s.deep, c[0], c[1], s.deep ? 0 : 1, shade * (j ? 0.88 : 1), 2, l); });
    }
  }
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out), gl.STATIC_DRAW);
  cell.b = b; cell.n = out.length / F;
}
// the base map's own widths and colours, so that a road goes on over its bridge as it was
function widthAt(id, z) {
  const e = map.getPaintProperty(id, "line-width");
  if (typeof e === "number") return e;
  if (!Array.isArray(e) || e[0] !== "interpolate") return 2;
  const base = e[1][0] === "exponential" ? e[1][1] : 1, s = e.slice(3);
  if (z <= s[0]) return s[1];
  for (let i = 2; i < s.length; i += 2) if (z <= s[i]) {
    const d = s[i] - s[i - 2], x = z - s[i - 2], f = base === 1 ? x / d : (base ** x - 1) / (base ** d - 1);
    return s[i - 1] + (s[i + 1] - s[i - 1]) * f;
  }
  return s.at(-1);
}
let dab = null;
function rgb(id, or) {
  const c = (dab = dab || document.createElement("canvas").getContext("2d", { willReadFrequently: true }));
  c.fillStyle = or; const v = id && map.getLayer(id) && map.getPaintProperty(id, "line-color"); if (typeof v === "string") c.fillStyle = v;
  c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map((x) => x / 255);
}
function colours() {
  const a = [], b = [];
  FROM.forEach(([fill, edge], i) => { const rail = i >= K.rail; a.push(...(rail ? hex(STONE) : rgb(fill, "#fff"))); b.push(...(rail ? hex(EDGE) : rgb(edge, "#bdbab5"))); });
  // a bank of earth: near the colour of the land on each kind of base map
  return { a: new Float32Array(a), b: new Float32Array(b), so: hooks.photo && hooks.photo() ? [0.5, 0.46, 0.35] : [0.8, 0.8, 0.69] };
}
let broken = false, wide = null;      // wide: half the drawn width of every kind, in the units of `near`
const layer3d = {
  id: ID3, type: "custom", renderingMode: "3d",
  onAdd(m, g) {
    gl = g; pr = cells = null;
    O = maplibregl.MercatorCoordinate.fromLngLat([35, 31.8]);
  },
  // only once there is a deck to draw: the browser stops until a program is compiled
  program() {
    pr = gl.createProgram();
    for (const [t, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const x = gl.createShader(t); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) console.error("bridges:", gl.getShaderInfoLog(x)); gl.attachShader(pr, x); }
    gl.linkProgram(pr);
    u = Object.fromEntries(["m", "mu", "ex", "mpp", "px", "inC", "edC", "al", "so"].map((k) => [k, gl.getUniformLocation(pr, k)]));
    at = [["c", 3, 0], ["l", 2, 12], ["e", 4, 20], ["k", 3, 36]].map(([k, n, o]) => [gl.getAttribLocation(pr, k), n, o]);
  },
  onRemove() { if (gl) { if (cells) for (const c of cells) if (c.b) gl.deleteBuffer(c.b); if (pr) gl.deleteProgram(pr); } pr = cells = M = null; },
  // an error here would stop the whole map from drawing, names and all (it did, 2027-01-01): this layer goes off instead
  render(g, args) {
    if (broken) return;
    try { this.draw(g, args); } catch (e) { broken = true; console.error("bridges:", e); setTimeout(() => { swap(); const m = map.terrain && map.terrain.tileManager; if (m && m.freeRtt) m.freeRtt(); map.triggerRepaint(); }); }
  },
  draw(g, args) {
    M = null;
    const z = map.getZoom();
    if (z <= IN || !inAir() || !hooks.roads()) return;
    if (!cells) { const all = [...T.filter((t) => t.ok), ...SIDES]; nets(all); for (const t of all) if (t.md) MODELS.set(t.md, null); cells = cellsOf(all, near); }
    models();
    const vp = args.defaultProjectionData ? args.defaultProjectionData.mainMatrix : args.modelViewProjectionMatrix, c = map.getCenter();
    const up = maplibregl.MercatorCoordinate.fromLngLat(c).meterInMercatorCoordinateUnits(), mpp = 40075016.7 * Math.cos(c.lat * RAD) / 512 / 2 ** z;
    ex = map.terrain.exaggeration;
    M = mul(vp, [1 / S, 0, 0, 0, 0, 1 / S, 0, 0, 0, 0, up, 0, O.x, O.y, 0, 1]);
    const [cx, cy] = near([c.lng, c.lat]), e0 = map.getCenterElevation ? map.getCenterElevation() : 0, w0 = Math.abs(M[3] * cx + M[7] * cy + M[11] * e0 + M[15]);
    const seen = inSight(cells, M, ex, 6 * w0 + 2, 1.6, mesh, map);
    if (!seen.length) return;
    reread(seen);
    if (!pr) this.program();
    if (!look) look = colours();
    const px = FROM.flatMap(([fill, edge], i) => { if (i >= K.rail) { const w = Math.max(LEAST, (i === K.transit ? BEDS.transit : BEDS.rail) / mpp); return [w * LIGHT, w]; }   // as on the ground (rails.js)
      const a = widthAt(fill, z) / 2, b = edge ? widthAt(edge, z) / 2 : a + 0.6; return [a, Math.max(a + 0.3, b, 0.8)]; });
    wide = { px, k: mpp * up * S };
    gl.useProgram(pr); gl.uniformMatrix4fv(u.m, false, new Float32Array(M));
    gl.uniform1f(u.mu, up * S); gl.uniform1f(u.ex, ex); gl.uniform1f(u.mpp, mpp); gl.uniform1f(u.al, op * Math.min(1, (z - IN) / (FULL - IN)));
    gl.uniform2fv(u.px, new Float32Array(px)); gl.uniform3fv(u.inC, look.a); gl.uniform3fv(u.edC, look.b); gl.uniform3fv(u.so, look.so);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
    for (const c of seen) {
      gl.bindBuffer(gl.ARRAY_BUFFER, c.b);
      for (const [l, n, o] of at) if (l >= 0) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, F * 4, o); }
      gl.drawArrays(gl.TRIANGLES, 0, c.n);
    }
  },
};
// right above the ground's own layers and the tunnels, under the names
function place() {
  if (map.getLayer(ID3)) return;
  const L = map.getLayersOrder(); map.addLayer(layer3d, L.slice(L.indexOf(UNDER_LABELS) + 1).find((id) => id !== "x-tun-3d"));
}
export async function show(v) {
  on = !!v; $("ly-brg").checked = on; $("ly-brg-opts").hidden = !on;
  if (!on) hide();
  if (T) swap();
  if (!on || (await load()) || !on) { $("brg-st").hidden = true; return; }
  $("brg-st").textContent = "הנתונים על הגשרים לא נטענו. כדאי לנסות שוב בעוד כמה דקות."; $("brg-st").hidden = false;
}

// ---------- the card ----------
const screen = (p, d) => project(...near(p), p[2] + (d || 0));
function project(x, y, h) {
  const z = h * ex, c = map.getCanvas(), w = M[3] * x + M[7] * y + M[11] * z + M[15];
  return w <= 0 ? null : [((M[0] * x + M[4] * y + M[8] * z + M[12]) / w + 1) / 2 * c.clientWidth, (1 - (M[1] * x + M[5] * y + M[9] * z + M[13]) / w) / 2 * c.clientHeight, w];
}
function hit(pt, all) {
  let best = null, bd = matchMedia("(pointer: coarse)").matches ? 20 : 9;
  for (const t of all) {
    if (!t.p[0] || t.p[0].length < 3) continue;       // a bridge that is only a line on the ground
    let a = screen(t.p[0], move(t, 0));
    for (let i = 1; i < t.p.length; i++) {
      const b = screen(t.p[i], move(t, i));
      if (a && b) {
        const dx = b[0] - a[0], dy = b[1] - a[1], f = Math.max(0, Math.min(1, ((pt.x - a[0]) * dx + (pt.y - a[1]) * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(a[0] + f * dx - pt.x, a[1] + f * dy - pt.y);
        if (d < bd) { bd = d; best = t; }
      }
      a = b;
    }
  }
  return best;
}
/** The edges of a raised piece as it is drawn, `pad` pixels out from it: left, right, and the same two on the ground below. [x, y, depth], null behind the eye. */
function edges(t, pad) {
  const k = kindOf(t), half = wide.px[2 * k + 1] * wide.k, more = pad * wide.k;
  return t.st.map((s) => {
    const f = half + more / (s.r || 1), at = (e, h) => project(s.x + s.l[0] * f * e, s.y + s.l[1] * f * e, h);
    return [at(-1, s.h), at(1, s.h), at(-1, s.g), at(1, s.g)];
  });
}
/** Whether a place on the screen lies in a four-sided shape, its corners in order. */
export function within(q, x, y) {
  let o = false;
  for (let i = 0, j = 3; i < 4; j = i++) if ((q[i][1] > y) !== (q[j][1] > y) && x < (q[j][0] - q[i][0]) * (y - q[i][1]) / (q[j][1] - q[i][1]) + q[i][0]) o = !o;
  return o;
}
/** The raised piece at a place on the screen, the nearest to the eye: its deck, and with `below` also its piers, what is seen
 *  between them and the ground under it. */
function inside(pt, all, below) {
  let best = null, bd = Infinity;
  for (const t of all) {
    if (!t.st || !t.ok && t.id) continue;
    const e = edges(t, matchMedia("(pointer: coarse)").matches ? 10 : 3);
    for (let i = 1; i < e.length; i++) {
      const a = e[i - 1], b = e[i];
      if ([...a, ...b].some((q) => !q)) continue;
      for (const [p, q] of below ? [[0, 2], [1, 3], [2, 3]] : [[0, 1]]) if (a[p][2] < bd && within([a[p], b[p], b[q], a[q]], pt.x, pt.y)) { bd = a[p][2]; best = t; }
    }
  }
  return best;
}
/** The raised bridge nearest to a place on the ground: up to 60 m from one modelled by its plan, 25 m from another. */
function beside(at) {
  let best = null, bd = 1e9;
  const q = [at.lng, at.lat];
  for (const t of T) if (t.st && t.ok) { const d = near1(t.p, q).d; if (d < bd && d < (WHOLE.has(t.id) ? 60 : 25)) { bd = d; best = t; } }
  return best;
}
// a thin line round the piece that the card tells of, a few pixels out from its deck
let ring = null, picked = null;
function ringDraw() {
  if (!ring) return;
  const e = picked && picked.st && M && wide && inAir() && hooks.roads() && map.getZoom() > IN && !$("brg-card").hidden && edges(picked, 5);
  ring.style.display = e ? "" : "none";
  if (!e) return;
  let d = "", pen = false;
  for (const q of [...e.map((x) => x[0]), ...e.map((x) => x[1]).reverse(), e[0][0]]) { d += q ? (pen ? "L" : "M") + q[0].toFixed(1) + " " + q[1].toFixed(1) : ""; pen = !!q; }
  for (const p of ring.children) p.setAttribute("d", d);
}
function pick(t) {
  picked = t;
  if (!ring && t) {
    ring = document.createElementNS("http://www.w3.org/2000/svg", "svg"); ring.id = "brg-ring"; ring.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 2; i++) ring.append(document.createElementNS(ring.namespaceURI, "path"));
    map.getCanvasContainer().append(ring); map.on("render", ringDraw); new MutationObserver(ringDraw).observe($("brg-card"), { attributeFilter: ["hidden"] });
  }
  ringDraw();
}
// the place along the bridge that the card's walk shows: a dot on the deck, and a line down to what passes below
let sign = null, spotAt = null;
function signDraw() {
  if (!sign) return;
  const a = spotAt && M && !$("brg-card").hidden && screen(spotAt[0]), b = a && spotAt[1] && screen(spotAt[1]);
  sign.hidden = !a;
  if (!a) return;
  sign.style.transform = `translate(${a[0]}px,${a[1]}px)`;
  const l = sign.firstChild, d = b ? Math.hypot(b[0] - a[0], b[1] - a[1]) : 0;
  l.style.height = d + "px"; l.style.transform = `rotate(${b ? Math.atan2(-(b[0] - a[0]), b[1] - a[1]) : 0}rad)`;
}
function mark(b, q, low) {       // low: [lng, lat, metres below the road on the bridge]
  let best = { d: 30 };
  for (const t of T) if (WHOLE.get(t.id) === b) { const x = near1(t.p, q); if (x.d < best.d) best = { ...x, t }; }
  if (!best.t) { spotAt = null; return signDraw(); }
  // on the deck as it is drawn: its height here may have been moved a little to meet the ground that is shown
  const { t, i, f } = best, mix = (k) => t.p[i][k] + (t.p[i + 1][k] - t.p[i][k]) * f, shift = move(t, i) + (move(t, i + 1) - move(t, i)) * f, h = mix(2) + shift;
  if (!sign) { sign = document.createElement("div"); sign.id = "bw-sign"; sign.append(document.createElement("i"), document.createElement("b")); map.getCanvasContainer().append(sign); map.on("render", signDraw); new MutationObserver(signDraw).observe($("brg-card"), { attributeFilter: ["hidden"] }); }
  spotAt = [[mix(0), mix(1), h], low && [low[0], low[1], h - low[2]]];
  signDraw();
}
const unmark = () => { spotAt = null; signDraw(); };
const what = (t) => (t.c === "rail" ? "גשר רכבת" : t.c === "transit" ? "גשר רכבת קלה" : "גשר כביש"), title = (t) => t.n || what(t) + (t.r ? " (" + t.r + ")" : "");
/** The raised bridge that a raised road beside it leads to: the nearest one, up to 400 m. */
function bridgeOf(s) {
  if (s.from) return T.find((t) => WHOLE.has(t.id) && [t.p[0], t.p.at(-1)].some((a) => len(a, s.from) < 3));
  let best = null, bd = 400;
  for (const t of T) if (t.ok) for (const a of [t.p[0], t.p[t.p.length - 1]]) for (const b of s.p) { const d = len(a, b); if (d < bd) { bd = d; best = t; } }
  return best;
}
/** The first thing the card says: what the height is based on, an approved plan (with its link) or our general model. */
function basis(t, low, whole) {
  if (whole) return `<div class="brg-basis plan"><b>מידול מלא, לפי תוכנית</b><p>${whole.rail ? "המסילה" : "הכביש"}, תחתית הגשר ומה שעובר מתחתיו נקראו מתוכנית ${esc(whole.plan)}, ${esc(whole.pn)}. ${whole.u ? go(esc(whole.u), "התוכנית") : ""}</p><p>אלה הנתונים שרשומים בתוכנית, ולא מדידה.${t.lone ? " במפת OpenStreetMap הגשר מסומן כגשר בבנייה, ולכן גם הקו שלו במפה הוא מהתוכנית. ייתכן שנבנה אחרת." : ""}</p></div>`;
  const pl = !low && t.pl && PLANS[t.pl], permit = pl && pl.u && !pl.u.startsWith("https://mavat."), link = pl && (pl.u ? go(esc(pl.u), permit ? "התיק בארכיון העירייה" : "התוכנית באתר מבא\"ת") : "מבא\"ת");
  if (pl) return `<div class="brg-basis plan"><b>${t.part ? "מבוסס על תוכנית, בחלקו" : "מבוסס על תוכנית"}</b><p>${t.part ? "הגובה של חלק מהגשר" : "הגובה"} נקרא מ${permit ? "היתר הבנייה" : "התוכנית המפורטת"} ${esc(t.pl)}, ${esc(pl.n)}. ${link}</p>` +
    `<p>${t.part ? "שאר הגשר הוא מידול כללי, לפי הקרקע והכבישים שממשיכים ממנו. " : ""}הקריאה מגיליונות התוכנית נעשתה בעזרת מודל שפה (AI). זה הגובה שרשום בתוכנית, ולא מדידה.</p></div>`;
  return `<div class="brg-basis"><b>מידול כללי, לא לפי תוכנית</b><p>${low ? "הגשר מצויר כקו על פני הקרקע, כי אין הערכה לגובה שלו." :
    "הקו מ-OpenStreetMap, והגובה הוא הערכה: חישוב שפיתחתי בעזרת AI, לפי הקרקע, הכבישים שממשיכים מהגשר ומה שעובר מתחתיו. ייתכנו טעויות של כמה מטרים."}</p></div>`;
}
const highest = (t) => Math.max(...t.p.map((p) => p[2] - p[3]));
export function hide() { const c = $("brg-card"); if (c) c.hidden = true; unmark(); pick(null); }
export function onMapClick(e) {
  hide();
  if (!inAir() || map.getZoom() < FULL) return;
  // what was clicked: a deck, the raised road beside one, what stands or lies under a deck, a bridge that is only a line, the ground beside
  const air = M && wide && hooks.roads();
  let t = air && (inside(e.point, T) || hit(e.point, T));
  const s = !t && air && (inside(e.point, SIDES) || hit(e.point, SIDES));
  if (s) t = bridgeOf(s);
  if (!t && air) t = inside(e.point, T, true);
  let low = false;
  if (!t) { const id = flatAt(map, e.point, BASE.map(flat)); t = id && T.find((x) => x.id === id); low = !!t; }
  if (!t && air) t = beside(e.lngLat);
  if (!t) return;
  const h = low ? 0 : highest(t), round = h < 20 ? 1 : 5, pl = !low && t.pl && PLANS[t.pl], whole = WHOLE.get(t.id);
  $("brg-card-body").innerHTML = `<b>${esc(title(t))}</b>${s ? '<p>לחצתם על ' + (s.build ? "המסילה שעולה אל הגשר. השיפוע שלה הוא הערכה של האתר, והיא בבנייה." : "הכביש שעולה אל הגשר.") + ' הפרטים כאן הם של הגשר הסמוך.</p>' : ""}${basis(t, low, whole)}${whole ? walk.html(whole) : t.md ? "<p>הגשר כולו, עם הצורה והעמודים, ממודל לפי אותו היתר בשכבת מודלי הבניינים. כשהיא מוצגת, המסילה מונחת על המודל.</p>" : (hooks.order ? walk.none() + hooks.order.html() : "")}<dl><dt>סוג</dt><dd>${what(t)}</dd>` + (t.r ? `<dt>${t.c === "rail" || t.c === "transit" ? "קו" : "כביש"}</dt><dd>${esc(t.r)}</dd>` : "") +
    `<dt>אורך הקטע</dt><dd>${t.L < 1000 ? t.L + " מ'" : (t.L / 1000).toLocaleString("he-IL", { maximumFractionDigits: 1 }) + ' ק"מ'}</dd>` +
    (low ? "" : `<dt>מעל הקרקע, ${whole ? "לפי תוכנית" : pl ? (t.part ? "לפי תוכנית והערכה" : "לפי תוכנית") : "לפי הערכה"}</dt><dd>עד כ-${Math.max(1, Math.round(h / round) * round)} מ'</dd>`) + "</dl>" +
    (t.way ? `<p class="osm-src"><b>מקור התצוגה</b><br>הקו, הגבהים והעמודים מהתוכנית, דרך גרסאות לעם. צורת העמודים להמחשה. ${go("https://www.openstreetmap.org/way/" + +t.way, "הגשר ב-OpenStreetMap")}<br>גובה הקרקע שמתחת לפי קווי הגובה של המרכז למיפוי ישראל. ${go("/help#bridges", "איך זה מחושב")}</p>` :
    source(t.id, "תוואי הגשר", (low ? "" : whole && whole.piers.length ? "העמודים במקומם לפי התוכנית, והצורה שלהם להמחשה. " : "העמודים להמחשה בלבד. ") + "גובה הקרקע לפי", "bridges"));
  if ($("br-open")) hooks.order.wire(t.id);
  $("brg-card").hidden = false;
  pick(low ? null : t);
  if (whole) walk.wire(whole, (q, low_) => mark(whole, q, low_));
}

// ---------- wiring ----------
export const getState = () => (on ? null : { on: 0 });
export const setState = (s) => { if (s && s.on !== undefined) show(!!s.on); };
/** For the download of what the map shows (viewexport.js). */
export const forCut = () => T && { credit: "© OpenStreetMap contributors, דרך גרסאות לעם; הגובה: הערכה של מפה לעם, ובחלק מהמחלפים תוכנית במבא\"ת", features: T.filter((t) => t.ok).map((t) => ({ type: "Feature",
  properties: { name: title(t), ref: t.r, kind: what(t), osm_way: t.way || t.id, length_m: t.L, height_is: WHOLE.has(t.id) ? "plan " + WHOLE.get(t.id).plan : t.pl ? "plan " + t.pl + (t.part ? ", partly estimate" : "") : "estimate" }, geometry: { type: "LineString", coordinates: t.p.map((p) => p.slice(0, 3)) } })) };
export function init(m, h) {
  map = m; hooks = h;
  $("ly-brg").onchange = (e) => show(e.target.checked);
  $("brg-card-x").onclick = hide;
  addLayerIds("ly-brg", [], (f) => { op = f; map.triggerRepaint(); });
  const near13 = () => { if (map.getZoom() >= IN - 0.5) load(); if (T) map.off("moveend", near13); };
  tint();
  map.on("moveend", near13); map.on("terrain", swap); map.on("terrain", () => tilesIn++);
  map.on("sourcedata", (e) => { if (e.sourceId === "terrain" && e.tile) tilesIn++; });
  near13();      // at once and not on the first idle: a view of a bridge would open with its road down in the valley
}
