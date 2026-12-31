// Pilot (docs/building-models-in-map.md): building models made from permit drawings.
// Data (pipeline/building_models_map/pack.py): floors as rings
// in metres east and north of a point, levels from the drawing's 0.00, and that 0.00 above sea level.
// Drawn by a custom WebGL layer, because MapLibre's fill-extrusion cannot show a drawing's levels on
// 3D ground: it adds the ground under each polygon's own middle, so floors of different shapes slide
// apart on a slope, and it takes no negative base, so no basements.
// The place of 0.00 follows the terrain's exaggeration, the building's own height does not (as the
// ordinary buildings). The lowest walls go down to the lowest ground under them.
// A model with `cut` stands in a slope that was dug away for it, while the ground model still has the hill there, and the
// exaggeration makes it higher yet: it would be buried. It is drawn higher, so that the highest ground under it comes no
// higher than its level `cut` (the drawing's metres). Only drawn so: its card, downloads, shadows and views keep `zero`.
// The map reads the models a few at a time (all of them as one file: bldall.js): at first only a name, a
// point and a radius of each (entry), and the geometry is taken from the list for the models near the middle of the view (want), or near a
// viewshed (volumes). A model without .f has not been read yet: it is a dot, and its building stays as on the base map.
// Models built on Guy's screen (server/modelgen.py) come with the others. bm=d:r<request id>
// shows one's draft too (the r keeps an id of digits from being read as a number), for an admin only: /admin/models opens the map this way in a frame and sends its corrections.
// About a hundred models over all Jerusalem: only those in view are drawn and get their neighbours back, and from
// afar each is a dot (x-bm-pt).
// The roofs are painted from the live aerial photo (roofphoto.js), on by default, with a switch (bm=...;p:0 when off). Not in
// light and shadow, never in a download.
// Link: bm=on:1 (r:x draws the same floors as fill-extrusion, for the comparison only).
import { $, geojson, notify } from "./util.js";
import { touch } from "./state.js";
import { decodePolygons } from "./mvt.js";
import * as roofs from "./roofphoto.js";
import * as wall from "./wallphoto.js";
import { HOME, citiesOf, fillCities, fromPlan, hand, noPlan, source, sourceText, townOf, wire } from "./bldall.js";

const COL = { basement: [.6, .6, .63], ground: [.86, .74, .6], upper: [.93, .85, .74], roof_room: [.82, .7, .66], balcony: [.6, .74, .8] };
const M_LAT = 110900;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
let draft = null, map, on = false, how = "m", models = null, layer = null, sel = null;

let photo = true;
export function init(m) { map = m; $("bm-photo").onchange = (e) => setPhoto(e.target.checked); map.on("sourcedata", onTerrainTile); map.on("styledata", restVis); map.on("moveend", () => { tilesIn++; if (on) fill(); }); }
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
// Models of the communities attacked on 7 October (Western Negev, Hof Ashkelon) are not shown beside the IDF debriefs' tool (idf). Beside the October 7 database, tool and
// layer, they are (Guy, 2026-12-26). Looked at once a frame, so idf.js needs to know nothing of it.
const OCT7 = ["הנגב המערבי", "חוף אשקלון"];
let calm = false;
const away = (m) => calm && OCT7.includes(m.city);
function calmTick() {
  const c = document.body.dataset.mode === "idf";
  if (c === calm) return;
  calm = c;
  setTimeout(() => {
    if (!on) return;
    const md = models.find((m) => m.id === sel);
    if (md && away(md)) { sel = null; $("bm-card").hidden = true; }
    dotFilter(); hideTwins(false); hideTwins(true); map.triggerRepaint();
  });
}
/** The models in or near the view; a wide margin, since a tall building shows before its foot does. */
function inView() {
  const b = map.getBounds(), [w, s, e, n] = [b.getWest() - .003, b.getSouth() - .003, b.getEast() + .003, b.getNorth() + .003];
  return new Set((models || []).filter((m) => m.f && !away(m) && m.mid[0] > w && m.mid[0] < e && m.mid[1] > s && m.mid[1] < n));
}
/** The highest ground under a model with `cut`, at the corners of all its floors; kept as long as groundUnder's. */
function groundOver(md) {
  if (md.hv === groundV && md.hk === groundK && md.hf === md.f && md.ha === md.at) return md.high0;
  const z = map.terrain.tileManager.maxzoom;
  let high = -Infinity;
  for (const f of md.main) for (const p of f.r[0]) { const [lng, lat] = toLL(md, p), e = map.terrain.getElevationForLngLatZoom(new maplibregl.LngLat(lng, lat), z); if (e != null) high = Math.max(high, e); }
  md.hv = groundV; md.hk = groundK; md.hf = md.f; md.ha = md.at;
  return (md.high0 = high);
}
// from the ground (walk.js) the middle of the map is far ahead of the viewer: what is near is near the eye
let eyeLL = null;
export const eyeAt = (ll) => { eyeLL = ll; };
/** How far a model stands above its own levels now (the exaggeration, a raised one), and its floors: { up, floors: [{ k, b, t }] },
 *  levels in metres above sea level before that. null: not read yet, or no ground there yet. */
export function standing(id) {
  const md = (models || []).find((m) => m.id === id);
  if (!md || !md.f || !map.terrain) return null;
  let zero = md.zero * exag();
  if (md.cut != null) zero = Math.max(zero, groundOver(md) - md.cut);
  return Number.isFinite(zero) ? { up: zero - md.zero, name: md.name, floors: md.f.map((f) => ({ k: f.k, b: md.zero + f.b, t: md.zero + f.t })) } : null;
}
export const shownNow = () => on;
/** The same as standing().up, without the floors: asked for at every step of a walk. */
export function raised(id) {
  const md = byId(id);
  if (!md || !md.f || !map.terrain) return null;
  const zero = md.cut != null ? Math.max(md.zero * exag(), groundOver(md) - md.cut) : md.zero * exag();
  return Number.isFinite(zero) ? zero - md.zero : null;
}
const byId = (id) => (models || []).find((m) => m.id === id);
/** Everything that is drawn of a model and is no part of its volume: balconies, and basements, which come out of a slope.
 *  [{ poly, b, top }], places and levels in metres above sea level. */
export function extras(id) {
  const md = byId(id);
  return !md || !md.f ? [] : md.f.filter((f) => f.k === "balcony" || f.k === "basement").map((f) => ({ poly: f.r.map((r) => r.map((p) => toLL(md, p))), b: md.zero + f.b, top: md.zero + f.t }));
}
/** The points inside the base map's buildings that are hidden because a model stands there. */
export const replaced = () => (on ? models || [] : []).filter((m) => m.f && !away(m)).flatMap(twins);
// the models one stands in now: glass.js draws them, see-through
let glass = new Set();
export function seeThrough(ids) {
  if (ids.length === glass.size && ids.every((id) => glass.has(id))) return;
  glass = new Set(ids);
  if (map) map.triggerRepaint();
}
/** A model's triangles and edges with no photos, for glass.js; null while its own mesh is not there. */
export function glassMesh(id) {
  const md = byId(id);
  if (!md || !md.bufs) return null;
  return mesh({ ...md, wall: null }, md.floor);
}
/** From its own metres to the screen: a model as it is drawn in this frame, or a place { at, zero }. */
export function matrixOf(vp, { id, at, zero }) {
  if (id) { const md = byId(id); return md ? md.M : null; }
  const mc = maplibregl.MercatorCoordinate.fromLngLat(at, zero), s = mc.meterInMercatorCoordinateUnits();
  return mul(vp, [s, 0, 0, 0, 0, -s, 0, 0, 0, 0, s, 0, mc.x, mc.y, mc.z, 1]);
}
const toLL = (md, [x, y]) => [md.at[0] + x / (111320 * Math.cos((md.at[1] * Math.PI) / 180)), md.at[1] + y / M_LAT];

let loading = null;
const load = () => (loading = loading || read().catch((e) => { loading = null; throw e; }));
async function read() {
  const r0 = await fetch("/api/building-models");
  if (!r0.ok) throw new Error("models " + r0.status);
  const all = (await r0.json()).m;
  whole = new Map(all.map((m) => [m.id, m]));
  models = all.map(entry);
  if (draft) {
    const r = await fetch(`/api/admin/models/${encodeURIComponent(draft)}/work`).then((q) => (q.ok ? q.json() : null)).catch(() => null);
    if (r && r.model) { models = models.filter((m) => m.id !== r.model.id); models.push(r.model); ready(r.model); r.model.draft = true; }
  }
}
// ---------- the geometry, a few models at a time ----------
const BATCH = 20, LOAD_Z = 15;                  // models at a time; from this zoom
let whole = new Map();                          // id -> the model as the server gave it
/** What finds a model before it is drawn: the middle of its largest floor, and its reach from there in metres. */
function entry(m) {
  const r = m.f.filter((f) => f.k !== "balcony").reduce((a, f) => (f.a > a.a ? f : a)).r[0];
  const x = r.reduce((s, p) => s + p[0], 0) / r.length, y = r.reduce((s, p) => s + p[1], 0) / r.length;
  const far = Math.max(...m.f.flatMap((f) => f.r[0].map((p) => Math.hypot(p[0] - x, p[1] - y))));
  return { id: m.id, name: m.name, year: m.year, mid: toLL(m, [x, y]), r: Math.ceil(far), city: m.city };
}
const coming = new Map();                       // id -> the request it is in
/** Reads the geometry of these models, once each. Fails when the network does; the next move asks again. */
async function want(list) {
  const need = list.filter((m) => !m.f && !coming.has(m.id)), wait = new Set(list.map((m) => coming.get(m.id)).filter(Boolean));
  for (let i = 0; i < need.length; i += BATCH) {
    const part = need.slice(i, i + BATCH), p = ask(part).finally(() => part.forEach((m) => coming.delete(m.id)));
    part.forEach((m) => coming.set(m.id, p));
    wait.add(p);
  }
  const done = await Promise.allSettled(wait), bad = done.find((d) => d.status === "rejected");
  if (bad) throw bad.reason;
}
async function ask(part) {
  for (const m of part) { const md = whole.get(m.id); if (md && !m.f) ready(Object.assign(m, md)); }
}
/** The models this view needs, the nearest to its middle first. */
function forView() {
  if (map.getZoom() < LOAD_Z) return [];
  const b = map.getBounds(), c = eyeLL || map.getCenter(), k = Math.cos((c.lat * Math.PI) / 180), far = (m) => Math.hypot((m.mid[0] - c.lng) * k, m.mid[1] - c.lat);
  // a tilted map sees far: past about a screen's length from the middle the buildings are small, and stay a dot
  const { clientWidth: W, clientHeight: H } = map.getCanvas(), reach = Math.hypot(W, H) * 78271.5 * k / 2 ** map.getZoom() / M_LAT;
  return models.filter((m) => far(m) < reach && m.mid[0] > b.getWest() - .003 && m.mid[0] < b.getEast() + .003 && m.mid[1] > b.getSouth() - .003 && m.mid[1] < b.getNorth() + .003)
    .sort((p, q) => far(p) - far(q));
}
/** Reads what the view needs and draws it. */
async function fill() {
  if (!models) return;                          // the map moved before the list came: show() calls again once it has
  if (map.getZoom() >= LOAD_Z) {
    const near = forView();
    if (near.some((m) => !m.f)) {
      await want(near).catch(() => {});
      if (!on) return;
    }
  }
  drawn();
}
let shown = "";        // the loaded models the map was last told about
function drawn() {
  const ids = models.filter((m) => m.f).map((m) => m.id).join();
  if (ids !== shown) {
    shown = ids;
    if (how === "x") extrusion();
    hideTwins(true);
    if (map.getLayer(WAIT)) map.setFilter(WAIT, waiting());
    map.triggerRepaint();
  }
  putBack();
}
/** The models within `m` metres of any of the points, as volumes for the viewshed and line of sight (buildings.js), whether
 *  the layer is on or not: { short: how many of them did not come, list: [{ id, c, tw, bb, parts: [{ poly, b, top }],
 *  air: [{ poly, b, top }] }] }, levels in metres above sea level. Balconies (open, with air below) are apart in air, for
 *  the shadows; basements are left out (they reach under the yard and the neighbours). A part's b is its bottom, as drawn;
 *  without one it goes down to the ground: the lowest floors, ground floors (stepped up a slope) and those on a basement. */
export async function volumes(pts, m) {
  await load();
  await want(near(pts, m)).catch(() => {});
  if (on) drawn();
  return got(pts, m);
}
/** The same at once, null when some still have to be asked for (dragging). */
export function volumesNow(pts, m) {
  return models && near(pts, m).every((q) => q.f) ? got(pts, m) : null;
}
/** The same for what is on screen (light and shadow): the models the layer would draw there. */
export async function volumesInView() {
  await load();
  const near = forView();
  await want(near).catch(() => {});
  if (on) drawn();
  return { short: near.filter((q) => !q.f).length, list: vol([...inView()]) };
}
const AROUND = 60;       // metres: a base-map building inside the distance may reach out of it to a model
const near = (pts, m) => models.filter((q) => {
  const k = 111320 * Math.cos((q.mid[1] * Math.PI) / 180), d = m + AROUND + (q.r || 100);
  return pts.some((p) => Math.hypot((p[0] - q.mid[0]) * k, (p[1] - q.mid[1]) * M_LAT) <= d);
});
function got(pts, m) {
  const all = near(pts, m), have = all.filter((q) => q.f);
  return { short: all.length - have.length, list: vol(have) };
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
// kept as `solid`: a model's own `vol` says where its outline and heights came from
const vol = (list) => list.map((md) => (md.solid = md.solid || volume(md))).filter((v) => v.parts.length);
function volume(md) {
  const parts = md.f.filter((f) => f.k !== "balcony" && f.k !== "basement").map((f) => ({ poly: f.r.map((r) => r.map((p) => toLL(md, p))), b: f.b > md.base && f.k !== "ground" && !onBasement(md, f) ? md.zero + f.b : undefined, top: md.zero + f.t }));
  const all = parts.flatMap((p) => p.poly[0]), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const air = md.f.filter((f) => f.k === "balcony").map((f) => ({ poly: f.r.map((r) => r.map((p) => toLL(md, p))), b: md.zero + f.b, top: md.zero + f.t }));
  return { id: md.id, c: md.mid, tw: md.tw, parts, air, bb: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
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
  if (i < 0) models.push(m); else { for (const k of ["bufs", "nr", "runs", "T", "n", "ne"]) m[k] = models[i][k]; models[i] = m; }      // the former mesh until the new one is made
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
    const all = [v, ...left];
    const clear = ([k, i, j]) => {
      const p = v[i], q = left[k][j], o = v[(i + v.length - 1) % v.length], n = v[(i + 1) % v.length];
      // a point used by an earlier cut stands twice in v: the cut goes from the copy whose inner side faces the hole
      const l = cross(o, p, q) > 0, m = cross(p, n, q) > 0;
      return (cross(o, p, n) > 0 ? l && m : l || m) && all.every((r) => r.every((a, m) => {
        const b = r[(m + 1) % r.length];
        return a === p || b === p || a === q || b === q || cross(p, q, a) * cross(p, q, b) > 0 || cross(a, b, p) * cross(a, b, q) > 0;
      }));
    };
    // Nearly always the nearest pair is clear, so a few are looked up one at a time: sorting them all froze the page for
    // seconds on a tower's top slab (170 corners, 70 openings). Only when those fail is everything sorted.
    let cut = null, first = null, d0 = -1, n0 = -1;
    for (let tries = 0; tries < 4 && !cut; tries++) {
      let best = null, bd = Infinity, bn = -1, n = 0;
      for (let k = 0; k < left.length; k++) for (let i = 0; i < v.length; i++) for (let j = 0; j < left[k].length; j++, n++) {
        const x = v[i][0] - left[k][j][0], y = v[i][1] - left[k][j][1], d = x * x + y * y;
        if (d < bd && (d > d0 || (d === d0 && n > n0))) { bd = d; bn = n; best = [k, i, j]; }
      }
      if (!best) break;
      first ??= best; d0 = bd; n0 = bn;
      if (clear(best)) cut = best;
    }
    if (!cut) {
      const C = [];
      left.forEach((h, k) => v.forEach((p, i) => h.forEach((q, j) => C.push([k, i, j, (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2]))));
      cut = C.sort((a, b) => a[3] - b[3]).find(clear) || first;
    }
    const [k, i, j] = cut, h = left.splice(k, 1)[0];
    v = [...v.slice(0, i + 1), ...h.slice(j), ...h.slice(0, j + 1), ...v.slice(i)];
  }
  return v;
}
/** Triangles T: the plain ones, the walls painted from each photo of md.wall (runs: [first, count] of each), the roofs that may
 *  take a photo last, from vertex nr on. S: the place whose picture each corner takes. Edges E. */
function mesh(md, floor) {
  const T = numbers(), E = numbers(), top = numbers(), paint = (md.wall || []).map(() => ({ T: numbers(), S: numbers() })), src = md.wall && wall.plan(md);
  for (const f of md.f) {
    const c = COL[f.k] || COL.upper, b = f.k !== "balcony" && f.b === md.base ? Math.min(f.b, floor) : f.b;
    f.r.forEach((r, h) => { const way = src && !h && f.k !== "basement" && src(r); r.forEach((p, i) => {
      const q = r[(i + 1) % r.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, nx = (q[1] - p[1]) / l, ny = (p[0] - q[0]) / l;
      for (const w of way ? way[i] : [{ k: -1, p, q }]) {
        const to = w.k < 0 ? null : paint[w.k];
        for (let k = 0; k < 6; k++) {                // two triangles: p low, q low, q high, p low, q high, p high
          const x = END[k] ? w.q : w.p;
          (to ? to.T : T).corner(x[0], x[1], HIGH[k] ? f.t : b, nx, ny, 0, c);
          if (to) { const s = END[k] ? w.e : w.s; to.S.two(s[0], s[1]); }
        }
      }
      E.three(p[0], p[1], f.t + .03); E.three(q[0], q[1], f.t + .03);
      E.three(p[0], p[1], b); E.three(p[0], p[1], f.t);
    }); });
    const to = roofs.paintable(f) ? top : T;
    for (const t of cut(md, f.r)) for (const p of t) to.corner(p[0], p[1], f.t, 0, 0, 1, c);
  }
  // the plain ones take the picture of their own place; then the walls of each photo; then the roofs
  const S = numbers(), own = (from) => { const a = T.all(); for (let i = from; i < a.length; i += 9) S.two(a[i], a[i + 1]); };
  own(0);
  const runs = paint.map((w) => { const first = T.n / 9; T.more(w.T.all()); S.more(w.S.all()); return [first, w.T.n / 9]; }), nr = T.n / 9;
  T.more(top.all()); own(nr * 9);
  return { nr, runs, T: T.all().slice(), S: S.all().slice(), E: E.all().slice() };
}
const END = [0, 1, 1, 0, 1, 0], HIGH = [0, 0, 1, 0, 1, 1];
/** A list of numbers for the graphics card that grows as it is filled; an ordinary array took most of the time of a mesh. */
function numbers() {
  let a = new Float32Array(1024);
  const room = (k) => { if (o.n + k > a.length) { const b = new Float32Array(Math.max(a.length * 2, o.n + k)); b.set(a); a = b; } };
  const o = {
    n: 0, all: () => a.subarray(0, o.n),
    two(x, y) { room(2); a[o.n++] = x; a[o.n++] = y; },
    three(x, y, z) { room(3); a[o.n++] = x; a[o.n++] = y; a[o.n++] = z; },
    corner(x, y, z, nx, ny, nz, c) { room(9); const i = o.n; a[i] = x; a[i + 1] = y; a[i + 2] = z; a[i + 3] = nx; a[i + 4] = ny; a[i + 5] = nz; a[i + 6] = c[0]; a[i + 7] = c[1]; a[i + 8] = c[2]; o.n += 9; },
    more(b) { room(b.length); a.set(b, o.n); o.n += b.length; },
  };
  return o;
}
/** The triangles of an outline of this model. A tower repeats one outline on many floors: each is cut once, and kept for its next mesh. */
function cut(md, r) {
  if (md.cutOf !== md.f) { md.cutOf = md.f; md.cuts = new Map(); md.cutN = 0; }
  const key = JSON.stringify(r);
  let t = md.cuts.get(key);
  if (!t) md.cuts.set(key, t = ears(joined(r)));
  return t;
}
/** Cuts the outlines of a model until `end`; true once all are cut. A few buildings have hundreds of different ones. */
function cutAll(md, end) {
  if (md.cutOf !== md.f) cut(md, md.f[0].r);
  while (md.cutN < md.f.length) { cut(md, md.f[md.cutN++].r); if (performance.now() > end) return md.cutN >= md.f.length; }
  return true;
}

const VS = `attribute vec3 a_pos; attribute vec3 a_nrm; attribute vec3 a_col; attribute vec2 a_src; uniform mat4 u_mvp; uniform vec3 u_sun; varying vec3 v_col; uniform vec4 u_box, u_lean; varying vec2 v_uv;
void main(){ v_uv = u_box.xy + (a_src + u_lean.xy + u_lean.zw * a_pos.z) * u_box.zw; float l = .62 + .38 * max(0., dot(a_nrm, u_sun)); v_col = a_col * l; gl_Position = u_mvp * vec4(a_pos, 1.); }`;
const FS = `precision highp float; varying vec3 v_col; varying vec2 v_uv; uniform vec4 u_c; uniform sampler2D u_tex; uniform float u_ph;
void main(){ vec3 p = texture2D(u_tex, v_uv).rgb; gl_FragColor = u_c.a > 0. ? u_c : vec4(mix(v_col, p, u_ph), 1.); }`;
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
// Milliseconds of building meshes in one frame, so that the page does not freeze when many models come into view: half the
// time a frame takes now (on a slow phone the smallest share alone would take ten seconds), between these two.
const BUILD_MS = [12, 60];
function makeLayer() {
  let gl, pr, blank, loc = {}, before = 0, frame = 0;
  return {
    id: "x-bm-3d", type: "custom", renderingMode: "3d",
    onAdd(m, g) {
      gl = g; pr = gl.createProgram(); loc = {};
      for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); gl.attachShader(pr, h); }
      gl.linkProgram(pr);
      for (const md of models) md.buf = md.bufs = null;
      roofs.clear();
      blank = gl.createTexture();      // something to read while no photo is drawn
      gl.bindTexture(gl.TEXTURE_2D, blank); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    },
    /** Makes the meshes of these models, those not standing yet and the nearest to the middle of the map first, as many as their time (BUILD_MS) allows; the rest in the
     *  next frames. Until then a model keeps its former mesh, and a new one is not there yet. */
    build(todo) {
      const c = map.getCenter(), far = ({ md }) => (md.mid[0] - c.lng) ** 2 * .72 + (md.mid[1] - c.lat) ** 2, end = performance.now() + Math.min(BUILD_MS[1], Math.max(BUILD_MS[0], frame / 2));
      for (const { md, floor } of todo.sort((a, b) => !!a.md.bufs - !!b.md.bufs || far(a) - far(b))) {
        if (!cutAll(md, end)) break;
        const { T, S, E, nr, runs } = mesh(md, floor);
        md.floor = floor; md.nr = nr; md.runs = runs; md.T = T; md.n = T.length / 9; md.ne = E.length / 3; md.wallOf = md.wall;
        md.buf = md.bufs = md.bufs || [gl.createBuffer(), gl.createBuffer(), gl.createBuffer()];
        [T, E, S].forEach((d, i) => { gl.bindBuffer(gl.ARRAY_BUFFER, md.buf[i]); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW); });
        if (performance.now() > end) break;
      }
      map.triggerRepaint();
    },
    render(g, args) {
      const t = performance.now(); frame = t - before; before = t;
      const vp = args.defaultProjectionData ? args.defaultProjectionData.mainMatrix : args.modelViewProjectionMatrix, k = exag();
      calmTick();
      gl.useProgram(pr);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
      const at = (n) => (loc[n] ??= gl.getAttribLocation(pr, n)), u = (n) => (loc[n] ??= gl.getUniformLocation(pr, n));
      if (map.getZoom() < 14) { if (credited) credit(false); return; }
      gl.uniform3f(u("u_sun"), ...sunDir);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, blank); gl.uniform1i(u("u_tex"), 0); gl.uniform1f(u("u_ph"), 0);
      const seen = inView(), paint = photo && !lent && !draft, zoom = map.getZoom(), todo = [];
      let used = false;
      if (map.terrain) groundTick(k);
      for (const md of models) {
        if (!seen.has(md)) { md.M = null; continue; }
        // the lowest ground under the outline, in the drawing's levels; read again when it changes (tiles arrive)
        const low = map.terrain ? groundUnder(md) : Infinity;
        // with 3D off the ground is flat at 0: the building stands with its ground floor on it
        let zero = map.terrain ? md.zero * k : -Math.min(...md.main.filter((f) => f.k !== "basement").map((f) => f.b));
        // the terrain's tile is not here yet (the ground reads exactly 0): a model now would hang high over it on endless walls;
        // the 80 m alone missed buildings that stand lower than that above the sea
        if (map.terrain && (!Number.isFinite(low) || low < zero + (md.low - 80) * k || (low === 0 && zero + md.low * k > 8))) { md.M = null; continue; }
        if (map.terrain && md.cut != null) zero = Math.max(zero, groundOver(md) - md.cut);
        const floor = Number.isFinite(low) ? Math.floor((low - zero - .5) * 2) / 2 : md.low;
        let side = paint ? wall.walls(md, zoom, () => map.triggerRepaint()) : null;
        if (!md.buf || md.floor !== floor) todo.push({ md, floor });
        if (!md.bufs) { md.M = null; continue; }
        if (md.wallOf !== side) side = null;             // the photos came, the mesh with their walls did not yet
        // plain numbers, not Float32Array: 32 bits hold a Mercator place only to 2 m
        const mc = maplibregl.MercatorCoordinate.fromLngLat(md.at, zero), s = mc.meterInMercatorCoordinateUnits();
        const M = mul(vp, [s, 0, 0, 0, 0, -s, 0, 0, 0, 0, s, 0, mc.x, mc.y, mc.z, 1]);
        md.M = M;
        if (glass.has(md.id)) continue;
        gl.uniformMatrix4fv(u("u_mvp"), false, new Float32Array(M));
        gl.uniform4f(u("u_c"), 0, 0, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, md.bufs[0]);
        [["a_pos", 0], ["a_nrm", 12], ["a_col", 24]].forEach(([n, o]) => { gl.enableVertexAttribArray(at(n)); gl.vertexAttribPointer(at(n), 3, gl.FLOAT, false, 36, o); });
        gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1);
        gl.bindBuffer(gl.ARRAY_BUFFER, md.bufs[2]); gl.enableVertexAttribArray(at("a_src")); gl.vertexAttribPointer(at("a_src"), 2, gl.FLOAT, false, 0, 0);
        const ph = paint ? roofs.roof(md, zoom, () => map.triggerRepaint()) : null;
        const plain = side && md.runs.length ? md.runs[0][0] : md.nr;
        gl.drawArrays(gl.TRIANGLES, 0, plain);
        if (!ph) gl.drawArrays(gl.TRIANGLES, md.nr, md.n - md.nr);
        if (side) {
          used = true;
          md.runs.forEach(([first, n], i) => {
            if (!n) return;
            const h = side[i];
            gl.bindTexture(gl.TEXTURE_2D, wall.texture(gl, h));
            gl.uniform4f(u("u_box"), ...h.ph.box); gl.uniform4f(u("u_lean"), ...h.ph.lean); gl.uniform1f(u("u_ph"), 1);
            gl.drawArrays(gl.TRIANGLES, first, n);
          });
          gl.uniform1f(u("u_ph"), 0); gl.bindTexture(gl.TEXTURE_2D, blank);
        }
        if (ph) {
          used = true;
          gl.bindTexture(gl.TEXTURE_2D, roofs.texture(gl, md));
          gl.uniform4f(u("u_box"), ...ph.box); gl.uniform4f(u("u_lean"), ...ph.lean); gl.uniform1f(u("u_ph"), 1);
          gl.drawArrays(gl.TRIANGLES, md.nr, md.n - md.nr);
          gl.uniform1f(u("u_ph"), 0); gl.bindTexture(gl.TEXTURE_2D, blank);
        }
        gl.disable(gl.POLYGON_OFFSET_FILL);
        gl.disableVertexAttribArray(at("a_src")); gl.disableVertexAttribArray(at("a_nrm")); gl.disableVertexAttribArray(at("a_col"));
        gl.bindBuffer(gl.ARRAY_BUFFER, md.bufs[1]);
        gl.vertexAttribPointer(at("a_pos"), 3, gl.FLOAT, false, 12, 0);
        if (sel === md.id) gl.uniform4f(u("u_c"), .02, .36, .46, 1); else gl.uniform4f(u("u_c"), .33, .28, .24, 1);
        gl.drawArrays(gl.LINES, 0, md.ne);
      }
      if (todo.length) this.build(todo);
      roofs.tidy(gl);
      if (used !== credited) credit(used);
    },
  };
}
// Esri's credit, while any roof shows its photo: an empty source that carries it (the photo base has it on its own)
const CREDIT = "x-bm-ph";
let credited = false;
function credit(v) {
  credited = v;
  setTimeout(() => {
    const has = !!map.getSource(CREDIT);
    if (credited === has) return;
    if (has) { map.removeLayer(CREDIT); map.removeSource(CREDIT); return; }
    map.addSource(CREDIT, { type: "geojson", data: { type: "FeatureCollection", features: [] }, attribution: map.getSource("sat").attribution });
    map.addLayer({ id: CREDIT, type: "circle", source: CREDIT });
  });
}
function setPhoto(v) {
  photo = v;
  $("bm-photo").checked = v;
  if (map) map.triggerRepaint();
  touch();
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
let more = new Map();         // model -> points in more buildings it covers (covers), while the view is from the ground
/** Buildings of the base map that a model covers without saying so (a tower drawn there as several parts): seen from inside the
 *  model they would stand in the room. id -> [[lng, lat]...]; an empty map shows them again. */
export function covers(m) {
  if (![...m].some(([k, v]) => (more.get(k) || []).length !== v.length) && m.size === more.size) return;
  more = new Map(m);
  for (const d of done.values()) d.n = -1;       // their neighbours are sorted anew
  if (on && models) { hideTwins(false); hideTwins(true); putBack(); }
}
const HIDE = ["building-3d", "x-bld"], kept = {};
const REST = "x-bm-rest";
const twins = (md) => [md.tw, ...(md.tx || []), ...(more.get(md.id) || [])].filter(Boolean);     // tx: more buildings of the base map that the model covers
const inRing = ([x, y], g) => { let s = false; for (let i = 0, j = g.length - 1; i < g.length; j = i++) if ((g[i][1] > y) !== (g[j][1] > y) && x < ((g[j][0] - g[i][0]) * (y - g[i][1])) / (g[j][1] - g[i][1]) + g[i][0]) s = !s; return s; };
const done = new Map();       // z14 tile -> { polys: its buildings, n: how many twins it was sorted by, feats: what to put back }
async function neighbours(near) {
  const n = 2 ** 14, N = 4096 * n, tiles = new Map();
  const px = ([lng, lat]) => [((lng + 180) / 360) * N, ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * N];
  const ll = ([x, y]) => [(x / N) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / N))) * 180) / Math.PI];
  const key = (p) => p.map((v) => Math.floor(v / 4096)).join("/"), mine = new Set([...near].flatMap(twins).map((q) => key(px(q))));
  for (const t of models.filter((q) => q.f).flatMap(twins)) { const p = px(t), k = key(p); if (mine.has(k)) tiles.set(k, [...(tiles.get(k) || []), p]); }
  for (const [k, pts] of tiles) if (done.has(k) && done.get(k).n === pts.length) tiles.delete(k);      // sorted by all the models read there
  if (!tiles.size) return false;
  const url = map.getSource("openmaptiles").tiles[0];
  await Promise.all([...tiles].map(async ([k, pts]) => {
    const [x, y] = k.split("/").map(Number), feats = [];
    let polys = done.get(k) && done.get(k).polys;
    if (!polys) {
      const r = await fetch(url.replace("{z}", 14).replace("{x}", x).replace("{y}", y)).catch(() => null);
      if (!r || !r.ok) return;
      polys = decodePolygons(await r.arrayBuffer(), ["building"], 14, x, y);
    }
    for (const f of polys) {
      const own = f.polys.filter((g) => pts.some((p) => inRing(p, g[0])));
      if (own.length && !f.props.hide_3d) for (const g of f.polys) if (!own.includes(g))
        feats.push({ type: "Feature", properties: { h: +f.props.render_height || 0, b: +f.props.render_min_height || 0 }, geometry: { type: "Polygon", coordinates: g.map((q) => q.map(ll)) } });
    }
    if (!done.has(k) || done.get(k).n < pts.length) done.set(k, { n: pts.length, polys, feats });
  }));
  return true;
}
async function putBack() {
  if (!models || map.getZoom() < 13.5) return;
  const news = await neighbours(inView()).catch(() => false);
  if (!on || !map.getLayer("building-3d") || !done.size) return;
  const rest = { type: "FeatureCollection", features: [...done.values()].flatMap((d) => d.feats) };
  if (map.getSource(REST)) { if (news) map.getSource(REST).setData(rest); }
  else geojson(map, REST, rest, [{ id: REST, type: "fill-extrusion", minzoom: 14, paint: {
    "fill-extrusion-color": map.getPaintProperty("building-3d", "fill-extrusion-color"), "fill-extrusion-opacity": map.getPaintProperty("building-3d", "fill-extrusion-opacity") ?? 1,
    "fill-extrusion-base": ["get", "b"], "fill-extrusion-height": ["get", "h"] } }]);
  if (map.getLayer("x-walk-in")) map.moveLayer("x-walk-in");      // glass.js: over everything solid
  restVis();
}
function restVis() {      // follows the 3D buildings switch
  if (!map.getLayer(REST)) return;
  const v = map.getLayoutProperty("building-3d", "visibility") || "visible";
  if ((map.getLayoutProperty(REST, "visibility") || "visible") !== v) map.setLayoutProperty(REST, "visibility", v);
}
function hideTwins(hide) {
  for (const id of HIDE) if (map.getLayer(id)) {
    const at = hide ? models.filter((md) => md.f && !away(md)).flatMap(twins) : [];
    if (at.length) {
      if (!(id in kept)) kept[id] = map.getFilter(id) || null;
      const apart = [">", ["distance", { type: "MultiPoint", coordinates: at }], 0];
      map.setFilter(id, kept[id] ? ["all", kept[id], apart] : apart);
    } else if (!hide && id in kept) { map.setFilter(id, kept[id]); delete kept[id]; }
  }
}
function extrusion() {      // the other way to draw, for the comparison in the report
  const fc = { type: "FeatureCollection", features: models.filter((md) => md.f).flatMap((md) => md.f.map((f) => ({ type: "Feature",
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
    shown = "";
    fill();
  } else {
    for (const id of [lent ? "" : "x-bm-3d", "x-bm", DOT, WAIT, REST]) if (id && map.getLayer(id)) map.removeLayer(id);
    for (const id of ["x-bm", DOT, REST]) if (map.getSource(id)) map.removeSource(id);
    if (models) hideTwins(false);
    if (!lent) credit(false);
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
  want([md]).catch(() => {});       // on the way there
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
/** From the tools list: the layer on, and the map over Jerusalem when no model is in view. */
export async function fromTools() {
  await show(true);
  const b = map.getBounds();
  if (map.getZoom() < 10 || !models.some((m) => b.contains(m.mid))) map.flyTo({ center: [35.215, 31.778], zoom: 13, pitch: 0, bearing: 0, maxDuration: 5000 });
}
// the models are easy to miss on a national map: dots from afar, and a list to fly by
const DOT = "x-bm-pt", WAIT = "x-bm-wait";       // WAIT: from up close, the models not read yet
const waiting = () => ["!", ["in", ["get", "id"], ["literal", models.filter((m) => m.f || away(m)).map((m) => m.id)]]];
function dotFilter() {
  if (map.getLayer(DOT)) map.setFilter(DOT, calm ? ["!", ["in", ["get", "city"], ["literal", OCT7]]] : null);
  if (map.getLayer(WAIT)) map.setFilter(WAIT, waiting());
}
function dots() {
  if (map.getSource(DOT)) return;
  geojson(map, DOT, { type: "FeatureCollection", features: models.map((m) => ({ type: "Feature", properties: { id: m.id, city: m.city || HOME }, geometry: { type: "Point", coordinates: m.mid } })) },
    [{ id: DOT, type: "circle", maxzoom: 15, paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 2.5, 13, 6], "circle-color": "#b5651d", "circle-stroke-color": "#fff", "circle-stroke-width": 1.5,
      "circle-opacity": ["interpolate", ["linear"], ["zoom"], 14, 1, 15, 0], "circle-stroke-opacity": ["interpolate", ["linear"], ["zoom"], 14, 1, 15, 0] } },
    { id: WAIT, type: "circle", minzoom: 14, filter: waiting(), paint: { "circle-radius": 6, "circle-color": "#b5651d", "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 } }]);
  dotFilter();
  // the marks of the October 7 layer and tool stay above the dots: a whole community of models covered them from afar
  const o7 = map.getLayersOrder().find((id) => id.startsWith("x-o7"));
  if (o7) for (const id of [DOT, WAIT]) map.moveLayer(id, o7);
}
function list() {
  const s = document.createElement("select"), ms = [...models].sort((a, b) => a.name.localeCompare(b.name, "he") || a.year - b.year);
  s.id = "bm-pick"; s.setAttribute("aria-label", "מעבר לבניין");
  s.append(new Option(`מעבר לאחד מ-${ms.length} הבניינים`, ""));
  const cities = citiesOf(ms);
  for (const c of cities) {
    const to = cities.length > 1 ? Object.assign(document.createElement("optgroup"), { label: c }) : s;
    to.append(...ms.filter((m) => townOf(m) === c).map((m) => new Option(m.name + (m.year ? ` (${m.year})` : ""), m.id)));
    if (to !== s) s.append(to);
  }
  s.onchange = () => { const md = models.find((m) => m.id === s.value); if (md) flyTo(md); };
  $("bm-go").replaceChildren(s);
  fillCities($("bm-all-city"), ms);
  wire($("bm-all"), $("bm-all-city"), () => notify("ההורדה לא הצליחה. נסו שוב.", { type: "error" }));
}
// ---------- card ----------
const PLACE = { grid: "לפי רשת הקואורדינטות שבמפת המדידה", parcel: "לפי גבולות החלקה", osm: "הותאם למתאר הבניין במפת הרקע, המיקום והכיוון משוערים", hand: "סומן ידנית, משוער", gis: "לפי שכבת המבנים שממנה נלקח המתאר" };
const link = ([t, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)} ↗</a>`;
const sourceRows = (md) => noPlan(md) ? "" : (md.vol
  ? `${md.tik ? `<tr><td>תוכנית</td><td><a href="${esc(source(md))}" target="_blank" rel="noopener">תיק בניין <bdi>${esc(md.tik)}</bdi> ↗</a>, ${esc(md.archive)}</td></tr>` : ""}<tr><td>מצב המבנה</td><td>${esc(md.vol.asof)}</td></tr><tr><td>מקור המתאר</td><td>${link(md.vol.outline)}</td></tr><tr><td>מקור הגבהים</td><td>${link(md.vol.heights)}</td></tr>`
  : `<tr><td>מקור</td><td><a href="${esc(source(md))}" target="_blank" rel="noopener">${fromPlan(md) ? "תוכנית" : "תיק בניין"} <bdi>${esc(md.tik || "טיוטה")}</bdi> ↗</a>, ${fromPlan(md) ? "מינהל התכנון" : md.city ? esc(md.archive) : "עיריית ירושלים"}${md.year ? `, ${md.year}` : ""}</td></tr>`);
const noPlanBox = (md) => `<div class="bm-noplan" role="note"><b>המודל הזה אינו לפי תוכנית בנייה</b>
    <p>לא נמצאה בארכיון הציבורי תוכנית שמתאימה למבנה. <b>הגובה משוער.</b></p>
    <p><b>המקורות בפועל:</b></p>
    <ul><li><b>מתאר:</b> ${link(md.vol.outline)}</li><li><b>גובה:</b> ${link(md.vol.heights)}</li><li><b>מצב המבנה:</b> ${esc(md.vol.asof)}</li></ul></div>`;
const day = (d) => `<bdi>${+d.slice(6)}.${+d.slice(4, 6)}.${d.slice(0, 4)}</bdi>`;
const photoRow = (md) => {
  const sw = `<button type="button" class="linkbtn" data-ph>${photo ? "הסתרה" : "הצגה"}</button>`, w = wall.dates(md), roof = md.ph && !md.ph.no;
  return (roof ? `<tr><td>תצלום הגג</td><td>צילום לוויין מ-${day(md.ph.date)}, Esri, Vantor. לא חלק מהמודל ולא בהורדה ${sw}</td></tr>` : "")
    + (w.length ? `<tr><td>תצלום הקירות</td><td>צילומי לוויין מ-${w.map(day).join(" ומ-")}, Esri, Vantor. <b>צד שלא צולם נצבע לפי הצד שמולו, וזו הנחה.</b> לא חלק מהמודל ולא בהורדה${roof ? "" : " " + sw}</td></tr>` : "");
};
const num = (v, d = 1) => `<bdi>${v.toLocaleString("he-IL", { maximumFractionDigits: d })}</bdi>`;
/** taken: the click hit a mark of the October 7 layer, which lies over the models: no building card beside the people's. */
export function onMapClick(e, taken = false) {
  if (taken) { sel = null; $("bm-card").hidden = true; map.triggerRepaint(); return false; }
  if (on && map.getLayer(DOT)) {
    const { x, y } = e.point, d = map.queryRenderedFeatures([[x - 8, y - 8], [x + 8, y + 8]], { layers: [map.getZoom() < 14 ? DOT : WAIT] })[0], m = d && models.find((q) => q.id === d.properties.id);
    if (m) { $("bm-card").hidden = true; flyTo(m); return true; }
  }
  const md = on && how === "m" && map.getZoom() >= 14 ? pick(e.point) : null, box = $("bm-card");
  sel = md ? md.id : null;
  map.triggerRepaint();
  box.hidden = !md;
  if (!md) return false;
  box.innerHTML = `<b>${esc(md.name)}</b>${noPlan(md) ? noPlanBox(md) : `<span class="bm-tag">${md.tag || "מודל לפי תוכנית היתר, לא לפי מה שנבנה"}</span>`}
    <table>${md.floors ? `<tr><td>קומות</td><td>${num(md.floors, 0)}${md.below ? " ומרתף" : ""}</td></tr>` : ""}<tr><td>גובה המודל</td><td>${num(md.top - Math.max(md.low, 0))} מ'${noPlan(md) ? " <b>(משוער)</b>" : ""}</td></tr>
    <tr><td>שטח קומה</td><td>${num(md.area[0])} מ"ר${md.area[1] ? ` (${num(md.area[1])} לפי השרטוט)` : ""}</td></tr>
    <tr><td>מפלס הכניסה</td><td>${num(md.zero, 2)} מ' מעל פני הים${md.zest ? " (משוער, לפי מודל הקרקע)" : ""}</td></tr>
    <tr><td>מיקום</td><td>${PLACE[md.place]}${md.place_m ? `, דיוק כ-${num(md.place_m)} מ'` : ""}</td></tr>
    ${sourceRows(md)}
    ${photoRow(md)}
    ${md.st ? `<tr><td>סטטוס בתיק</td><td>${md.st}</td></tr>` : ""}
    <tr><td>איך נבנה</td><td>${noPlan(md) ? "מהמתאר ומהגובה המשוער שלמעלה" : "לפי תוכנית הבניין"}, בתהליך שמשלב מודל שפה (AI) וקוד. <a href="/help#models" target="_blank">התהליך</a></td></tr></table>
    ${md.more ? `<p class="fine">${md.more}</p>` : ""}
    <div class="bm-dl"><b>הורדת המודל</b> <button type="button" class="btn ghost" data-x="glb" title="לתוכנות תלת-ממד">GLB</button> <button type="button" class="btn ghost" data-x="stl" title="להדפסה בתלת-ממד">STL</button> <button type="button" class="btn ghost" data-x="geojson" title="הקומות על המפה, לתוכנות GIS">GeoJSON</button>
      <p class="fine">GLB לתוכנות תלת-ממד, STL להדפסה (המידות במטרים, אז תוכנת הדפסה שקוראת מילימטרים תציג <bdi>1:1000</bdi>), GeoJSON לתוכנות GIS. בשימוש במודל ציינו את המקור.</p></div>
    <a class="btn ghost" href="mailto:guy@z-g.co.il?subject=${encodeURIComponent("טעות במודל בניין: " + md.name + " (" + md.id + ")")}">דיווח על טעות או בקשת הסרה</a>`;
  if (box.querySelector("[data-ph]")) box.querySelector("[data-ph]").onclick = (ev) => { setPhoto(!photo); ev.target.textContent = photo ? "הסתרה" : "הצגה"; };
  for (const q of box.querySelectorAll("[data-x]")) q.onclick = () => save(md, q.dataset.x);
  return true;
}
async function save(md, x) {
  try {
    const E = await import("./bldexport.js"), tri = (r) => ears(joined(r)), src = sourceText(md);
    const data = x === "glb" ? E.glb(md, tri, COL, src) : x === "stl" ? E.stl(md, tri) : E.geojson(md, src);
    hand(data, { glb: "model/gltf-binary", stl: "model/stl", geojson: "application/geo+json" }[x], `omap-${md.id.replace(/[^\w.-]/g, "")}.${x}`);
  } catch { notify("ההורדה לא הצליחה. נסו שוב.", { type: "error" }); }
}
export const getState = () => (on ? { on: 1, r: how === "x" ? "x" : null, d: draft && "r" + draft, p: photo ? null : 0 } : null);
export async function setState(o) { how = o.r === "x" ? "x" : "m"; draft = /^r[0-9a-f]{16}$/.test(o.d) ? o.d.slice(1) : null; setPhoto(o.p !== 0); await show(true); }
export { ears, joined };   // for airspace3d.js

// ---------- the models of a rectangle, for the download of what the map shows (viewexport.js) ----------
const reaches = (m, [w, s, e, n]) => { const dy = (m.r || 100) / M_LAT, dx = dy / Math.cos((m.mid[1] * Math.PI) / 180); return m.mid[0] > w - dx && m.mid[0] < e + dx && m.mid[1] > s - dy && m.mid[1] < n + dy; };
/** How many models may touch the box; null while the list is not here. */
export const countIn = (box) => (models ? models.filter((m) => !m.draft && reaches(m, box)).length : null);
/** These models, whole, with their floors; what is missing is read four requests at a time. */
export async function inBox(box, { signal, progress }) {
  await load();
  const all = models.filter((m) => !m.draft && reaches(m, box));
  for (let i = 0; i < all.length; i += 4 * BATCH) {
    signal.throwIfAborted();
    await want(all.slice(i, i + 4 * BATCH));
    progress(Math.min(1, i / all.length + 0.2));
  }
  if (on) drawn();
  // the reach is a circle: only a model with a floor's corner, or the box's middle, inside
  return all.filter((m) => m.f && m.f.some((f) => { const c = f.r[0].map((p) => toLL(m, p)), x = c.map((p) => p[0]), y = c.map((p) => p[1]); return Math.min(...x) <= box[2] && Math.max(...x) >= box[0] && Math.min(...y) <= box[3] && Math.max(...y) >= box[1]; }));
}
