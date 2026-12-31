// Buildings mode (prototype): building heights including the ground they stand on.
// Footprints: OSM buildings already in the base map (OpenFreeMap "building" layer).
// Floors: OVER's assets gazetteer (Tax Authority), one value per parcel (floors_max).
//   In bulk: OVER's /api/buildings/floors/15/{x}/{y}.geojson, the parcels that have floors
//   with their shapes (properties id, f, y0, y1, d). Until that is deployed (404), the
//   fallback is a sample file for central Haifa (static/data/floors-haifa.txt) plus the
//   slow generic cadastre shapes (/api/tables/append_shape_ff3176b1/features?bbox=).
//   On click: the parcel card (parcelcard.js, OVER's /api/nadlan/card), which works
//   anywhere and also fills the clicked building's floors, years and address.
// Ground: our own DEM through the analysis worker (lowest point under the footprint).
import { $, geojson, emptyFC, call, latestOnly, UNDER_LABELS } from "./util.js";
import { touch } from "./state.js";
import * as card from "./parcelcard.js";
import { decodePolygons } from "./mvt.js";
import { volumes, volumesNow, volumesInView, lend } from "./bldmodels.js";

const OVER = localStorage.getItem("bld-api") || "https://www.over.org.il";
const FLOORS_API = OVER + "/api/buildings/floors/15";
const PARCELS = OVER + "/api/tables/append_shape_ff3176b1/features";
const FLOORS_FILE = "/static/data/floors-haifa.txt";
const FLOOR_M = 3.0;    // metres per floor (assumption)
const EXTRA_M = 1.5;    // higher ground floor, roof parapet and stairwell (assumption)
const MIN_AREA = 30;    // m²: smaller footprints (sheds, stairwells) keep the OSM height
const MINZ = 15;        // parcels and buildings load from this zoom
const PZ = 15;          // parcels are fetched per z15 tile
const MAX_PTILES = 9;

// colour by the roof's height above sea level, stretched over what is in view
const COLORS = ["#2c7bb6", "#00a6ca", "#00ccbc", "#90eb9d", "#ffff8c", "#f9d057", "#f29e2e", "#e76818", "#d7191c"];
const NOFLOORS = "#b8b8b8";

let map, active = false;
let floors = null;               // "gush-parcel" -> floors, from the sample file (fallback)
let useApi = true;               // false once the floors endpoint answers 404 (not deployed)
const live = new Map();          // "gush-parcel" -> OVER parcel details (or null on failure)
const ptiles = new Map();        // "x/y" -> Promise<parcel features>
let blds = [];                   // current buildings (GeoJSON features)
let sel = null;                  // selected building key
let range = [0, 100];
let bldVis = null;               // the base map's own 3D buildings, hidden while active
let hidden = false;
// another mode may borrow the buildings (light and shadow: their shadows); it gets
// the list after every rebuild, and they show in one plain colour
let lender = null;
const on = () => active || !!lender;

/** Lend the buildings to another mode: cb(list of features, { models, noModels }) after each rebuild (noModels: how
 *  many models in view did not load, true for all); null to stop. h is the top above the ground in metres, b (when there) the bottom; a geometry may be a MultiPolygon.
 *  While lent, buildings that have a model are the model, floor by floor (withShapes). */
export function borrow(cb) {
  lender = cb || null;
  if (lender) { hideBaseBuildings(true); vis(true); paint(); refresh(); }
  else { lend(false); if (!active) { vis(false); hideBaseBuildings(false); } else refresh(); }
}

export function init(m) {
  map = m;
  card.init(m, onCard);
  // A rebuild reads every building piece in view, sends their points to the worker and
  // replaces the layer, so it waits until the map has stopped for a moment (a run of
  // short moves, or the compass following on a phone, gives one rebuild, not many).
  let wait = 0;
  map.on("moveend", () => { if (!on()) return; clearTimeout(wait); wait = setTimeout(refresh, 300); });
  // the base map's tiles may arrive after that: note when they do, and rebuild once the
  // map settles; reading all building pieces on every "idle" to count them cost a full
  // query each time (docs/perf-audit.md #12)
  map.on("sourcedata", (e) => { if (e.sourceId === "openmaptiles" && e.tile && on()) tilesNew = true; });
  map.on("idle", () => {
    if (!on() || !tilesNew || refresh.busy || map.getZoom() < MINZ) return;
    tilesNew = false;
    refresh();
  });
}
let tilesNew = false;            // base-map tiles arrived since the last rebuild read them

export function activate() {
  active = true;
  hideBaseBuildings(true);
  vis(true);
  paint();
  card.hide(false);
  refresh();
}
export function deactivate() {
  active = false;
  card.hide(true);
  if (lender) { paint(); return; }
  vis(false);
  hideBaseBuildings(false);
}
function hideBaseBuildings(hide) {
  if (!map.getLayer("building-3d") || hide === hidden) return;
  hidden = hide;
  if (hide) { bldVis = map.getLayoutProperty("building-3d", "visibility"); map.setLayoutProperty("building-3d", "visibility", "none"); }
  else if (bldVis) map.setLayoutProperty("building-3d", "visibility", bldVis);
}
function vis(on) {
  // an invisible layer on the base map's buildings keeps their tiles loading when the
  // base map hides every layer of its own (OSM raster, clean imagery)
  if (on && !map.getLayer("x-bld-src") && map.getSource("openmaptiles"))
    map.addLayer({ id: "x-bld-src", type: "fill", source: "openmaptiles", "source-layer": "building", minzoom: MINZ, paint: { "fill-opacity": 0 } }, UNDER_LABELS);
  for (const id of ["x-bld", "x-bld-sel", "x-bld-src"]) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
}
function status(t) { $("bld-status").textContent = t || ""; $("bld-status").hidden = !t; }

// ---------- data ----------
async function loadFloors() {
  if (floors) return floors;
  const txt = await (await fetch(FLOORS_FILE)).text();
  floors = new Map();
  for (const line of txt.split(/\r?\n/)) {
    if (!line || line[0] === "#") continue;
    const [g, ...ps] = line.trim().split(/\s+/);
    for (const p of ps) { const [h, f] = p.split(":"); floors.set(g + "-" + h, +f); }
  }
  return floors;
}

const tile2lng = (x, z) => (x / 2 ** z) * 360 - 180;
const tile2lat = (y, z) => { const n = Math.PI - (2 * Math.PI * y) / 2 ** z; return (180 / Math.PI) * Math.atan(Math.sinh(n)); };
function tilesInView(z) {
  const b = map.getBounds(), n = 2 ** z;
  const tx = (lng) => Math.floor(((lng + 180) / 360) * n);
  const ty = (lat) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n); };
  const out = [];
  for (let x = tx(b.getWest()); x <= tx(b.getEast()); x++) for (let y = ty(b.getNorth()); y <= ty(b.getSouth()); y++) out.push([x, y]);
  const c = map.getCenter(), cx = tx(c.lng), cy = ty(c.lat);
  return out.sort((a, b2) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b2[0] - cx, b2[1] - cy));
}
function parcelTile(x, y) {
  const k = x + "/" + y;
  if (!ptiles.has(k) && useApi) {
    const p = fetch(`${FLOORS_API}/${x}/${y}.geojson`)
      .then((r) => {
        if (r.status === 404) { useApi = false; ptiles.delete(k); return parcelTile(x, y); }
        return r.ok ? r.json().then((j) => j.features.map(prepParcel).filter(Boolean)) : Promise.reject(r.status);
      })
      .catch(() => { ptiles.delete(k); return []; });
    ptiles.set(k, p);
  } else if (!ptiles.has(k)) {
    const bbox = [tile2lng(x, PZ), tile2lat(y + 1, PZ), tile2lng(x + 1, PZ), tile2lat(y, PZ)].map((v) => v.toFixed(6)).join(",");
    const p = fetch(`${PARCELS}?bbox=${bbox}&limit=5000&columns=GUSH_NUM,PARCEL`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((j) => j.features.map(prepParcel).filter(Boolean))
      .catch(() => { ptiles.delete(k); return []; });
    ptiles.set(k, p);
  }
  // keep the newest 64 tiles (Map keeps insertion order); a long session used to keep them all
  const out = ptiles.get(k);
  while (ptiles.size > 64) ptiles.delete(ptiles.keys().next().value);
  return out;
}
function prepParcel(f) {
  const g = f.geometry; if (!g) return null;
  const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  let x0 = 180, y0 = 90, x1 = -180, y1 = -90;
  for (const poly of polys) for (const [x, y] of poly[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const q = f.properties;
  const [gush, parcel] = q.id ? q.id.split("-").map(Number) : [parseInt(q.GUSH_NUM, 10), parseInt(q.PARCEL, 10)];
  // f (floors) comes with the floors endpoint; the generic shapes have none
  return { key: gush + "-" + parcel, gush, parcel, polys, bb: [x0, y0, x1, y1], f: q.f };
}
function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// The parcels by squares of about 50 m, made once for a list: 7,000 buildings against 6,000 parcels one by one froze
// the page for a quarter of a second after every move. Squares keep the list's order, so the first match is the same.
const CELL = 0.0005, WIDE = 400;            // degrees; a parcel over more squares than that (open country) is in every answer
const grids = new WeakMap();                // list of parcels -> { cells: Map, wide: [index] }
function gridOf(parcels) {
  let g = grids.get(parcels);
  if (g) return g;
  g = { cells: new Map(), wide: [] };
  parcels.forEach((p, n) => {
    const [x0, y0, x1, y1] = p.bb.map((v) => Math.floor(v / CELL));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > WIDE) { g.wide.push(n); return; }
    for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) { const k = i * 1e6 + j, c = g.cells.get(k); if (c) c.push(n); else g.cells.set(k, [n]); }
  });
  grids.set(parcels, g);
  return g;
}
function parcelAt(parcels, x, y) {
  const g = gridOf(parcels), near = g.cells.get(Math.floor(x / CELL) * 1e6 + Math.floor(y / CELL)) || [];
  for (const n of g.wide.length ? [...near, ...g.wide].sort((a, b) => a - b) : near) {
    const p = parcels[n];
    if (x < p.bb[0] || x > p.bb[2] || y < p.bb[1] || y > p.bb[3]) continue;
    for (const poly of p.polys) if (inRing(x, y, poly[0]) && !poly.slice(1).some((h) => inRing(x, y, h))) return p;
  }
  return null;
}
// centroid and area (m²) of the outer ring
function ringStats(ring) {
  const lat0 = (ring[0][1] * Math.PI) / 180, kx = 111320 * Math.cos(lat0), ky = 110540;
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const c = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    a += c; cx += (ring[j][0] + ring[i][0]) * c; cy += (ring[j][1] + ring[i][1]) * c;
  }
  if (!a) return { c: ring[0], area: 0 };
  return { c: [cx / (3 * a), cy / (3 * a)], area: Math.abs(a / 2) * kx * ky };
}

// The one height rule: floors of the parcel under the building's middle (gazetteer), else OSM.
function heightOf(c, area, osmH, parcels) {
  const p = parcelAt(parcels, c[0], c[1]);
  const lv = p && live.get(p.key);
  const fl = p && (lv && lv.floors_max != null ? lv.floors_max : p.f != null ? p.f : floors.get(p.key));
  const useF = fl != null && area >= MIN_AREA;
  return { p, fl, useF, h: useF ? fl * FLOOR_M + EXTRA_M : osmH };
}
// points under a footprint whose lowest is the ground: the middle and up to about 12 corners
function groundPts(c, r) {
  const step = Math.max(1, Math.floor(r.length / 12)), out = [c];
  for (let k = 0; k < r.length - 1; k += step) out.push(r[k]);
  return out;
}

// ---------- buildings around a place, whatever the map shows (viewshed and line of sight) ----------
// Read by z15 tile: the footprints from the base map's z14 tile, the floors from OVER, the
// ground from our DEM; the same rule as the layer above. A building without a known height
// (no floors, and OSM has only the 5 m that OpenMapTiles writes when nothing is mapped) is
// counted and left out.
const OSM_DEFAULT = 5;
const obsTiles = new Map();      // "x/y" (z15) -> { p: Promise, v: result once ready }
const osmTiles = new Map();      // "x/y" (z14) -> Promise of footprints
let osmUrl = null;
async function osmTile(x, y) {
  const k = x + "/" + y;
  if (!osmTiles.has(k)) {
    const p = (async () => {
      if (!osmUrl) {
        const src = map.getSource("openmaptiles");
        osmUrl = src && src.tiles && src.tiles[0] ||
          (await fetch(map.getStyle().sources.openmaptiles.url).then((r) => r.json())).tiles[0];
      }
      const r = await fetch(osmUrl.replace("{z}", 14).replace("{x}", x).replace("{y}", y));
      if (r.status === 404 || r.status === 204) return [];
      if (!r.ok) throw new Error("tile " + r.status);
      const n = 4096 * 2 ** 14, out = [];
      for (const f of decodePolygons(await r.arrayBuffer(), ["building"], 14, x, y)) {
        if (f.props.hide_3d) continue;   // an outline whose parts are mapped one by one
        for (const rings of f.polys) {
          const poly = rings.map((g) => g.map(([gx, gy]) => [(gx / n) * 360 - 180, tile2lat(gy / 4096, 14)]));
          const { c, area } = ringStats(poly[0]);
          if (area > 0) out.push({ poly, c, area, osmH: +f.props.render_height || 0, low: +f.props.render_min_height || 0 });
        }
      }
      return out;
    })();
    p.catch(() => osmTiles.delete(k));
    osmTiles.set(k, p);
    while (osmTiles.size > 24) osmTiles.delete(osmTiles.keys().next().value);
  }
  return osmTiles.get(k);
}
async function loadObsTile(x, y) {
  const [all, parcels] = await Promise.all([osmTile(x >> 1, y >> 1), floorsTile(x, y)]);
  await loadFloors();
  const w = tile2lng(x, PZ), e = tile2lng(x + 1, PZ), n = tile2lat(y, PZ), s = tile2lat(y + 1, PZ);
  const list = [], unknown = [];
  for (const b of all) {
    // a building cut by a tile edge has a piece in each tile; every piece goes by its middle
    if (b.c[0] < w || b.c[0] >= e || b.c[1] <= s || b.c[1] > n) continue;
    const { fl, useF, h } = heightOf(b.c, b.area, b.osmH, parcels.list);
    if (useF ? !(fl > 0) : !(b.osmH > 0) || b.osmH === OSM_DEFAULT) { unknown.push({ poly: b.poly, c: b.c, top: null }); continue; }
    list.push({ poly: b.poly, c: b.c, h });
  }
  const pts = [], idx = [];
  list.forEach((b, i) => { for (const q of groundPts(b.c, b.poly[0])) { pts.push(q); idx.push(i); } });
  const ele = pts.length ? await call("elevations", { points: pts }) : [];
  const g = new Array(list.length).fill(Infinity);
  ele.forEach((v, j) => { if (Number.isFinite(v)) g[idx[j]] = Math.min(g[idx[j]], v); });
  list.forEach((b, i) => { b.ground = Number.isFinite(g[i]) ? g[i] : 0; b.top = b.ground + b.h; });
  return { list, unknown, noFloors: parcels.failed };
}
// the floors of a tile, telling "none here" from "OVER did not answer"
async function floorsTile(x, y) {
  let late = 0;
  const wait = new Promise((ok) => { late = setTimeout(() => ok(null), 15000); });
  const list = await Promise.race([parcelTile(x, y), wait]);
  clearTimeout(late);
  return { list: list || [], failed: !list || (useApi && !ptiles.has(x + "/" + y)) };
}

/** The z15 tiles ("x/y") within `m` metres of any of the points. */
function tilesNear(points, m) {
  const n = 2 ** PZ, out = new Set();
  for (const [lng, lat] of points) {
    const px = ((lng + 180) / 360) * n, r = (lat * Math.PI) / 180;
    const py = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
    const d = m / ((40075016.7 * Math.cos(r)) / n);
    for (let x = Math.floor(px - d); x <= Math.floor(px + d); x++) for (let y = Math.floor(py - d); y <= Math.floor(py + d); y++) {
      const dx = Math.max(x - px, 0, px - x - 1), dy = Math.max(y - py, 0, py - y - 1);
      if (dx * dx + dy * dy <= d * d) out.add(x + "/" + y);
    }
  }
  return [...out];
}

// ---------- models made from permit drawings come before all that ----------
// Inside a model's outline only the model counts, floor by floor. A base-map building that the
// model covers for the most part is the same building and is dropped; one that reaches well
// beyond it (a model of one wing, a neighbour touched by a metre or two) stays outside it only.
const SAME = 0.5;                // share of the footprint under the model
let vols = [];                   // the volumes of the models around the last run
let against = new WeakMap();     // building -> its place against them
function setVols(list) { if (list.length !== vols.length || list.some((v, i) => v !== vols[i])) { vols = list; against = new WeakMap(); } }
const boxOf = (k) => { const [x, y] = k.split("/").map(Number); return [tile2lng(x, PZ), tile2lat(y + 1, PZ), tile2lng(x + 1, PZ), tile2lat(y, PZ)]; };
function share(poly, v) {        // of the polygon's area, by a grid of points
  const xs = poly[0].map((p) => p[0]), ys = poly[0].map((p) => p[1]), N = 24;
  const x0 = Math.min(...xs), y0 = Math.min(...ys), dx = (Math.max(...xs) - x0) / N, dy = (Math.max(...ys) - y0) / N;
  let all = 0, in_ = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x = x0 + (i + .5) * dx, y = y0 + (j + .5) * dy;
    if (!inRing(x, y, poly[0]) || poly.slice(1).some((h) => inRing(x, y, h))) continue;
    all++;
    if (v.some((o) => inRing(x, y, o))) in_++;
  }
  return all ? in_ / all : 0;
}
/** null: no model here; { same: true }: the model stands for it; { cut }: outlines it does not count in. */
function place(b) {
  if (!against.has(b)) {
    let x0 = 180, y0 = 90, x1 = -180, y1 = -90;
    for (const [x, y] of b.poly[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const cut = vols.filter((v) => v.bb[0] < x1 && v.bb[2] > x0 && v.bb[1] < y1 && v.bb[3] > y0).flatMap((v) => v.parts.map((p) => p.poly[0]));
    const s = cut.length ? share(b.poly, cut) : 0;
    against.set(b, s >= SAME ? { same: true } : s > 0 ? { cut } : null);
  }
  return against.get(b);
}
function withModels(out, tiles) {
  const fit = (list) => list.flatMap((b) => { const a = place(b); return !a ? [b] : a.same ? [] : [{ ...b, cut: a.cut }]; });
  // by its whole extent, not its middle: a large one may reach into these tiles from the next
  const box = tiles.map(boxOf);
  const mine = vols.filter(({ bb }) => box.some((t) => bb[0] < t[2] && bb[2] > t[0] && bb[1] < t[3] && bb[3] > t[1]));
  return { ...out, list: fit(out.list).concat(mine), unknown: fit(out.unknown) };
}

// The same for the lent buildings (light and shadow), which are drawn and swept as shapes and not looked up
// point by point: what is left of a building beyond a model is cut into strips a metre deep.
function strips(poly, cut) {
  const spans = (rings, y) => {
    const xs = [];
    for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if (yi > y !== yj > y) xs.push(((xj - xi) * (y - yi)) / (yj - yi) + xi);
    }
    return xs.sort((a, b) => a - b).reduce((o, x, i) => (i % 2 ? (o[o.length - 1].push(x), o) : [...o, [x]]), []);
  };
  const ys = poly[0].map((p) => p[1]), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const n = Math.min(200, Math.max(1, Math.ceil((y1 - y0) * 110900))), d = (y1 - y0) / n, out = [];
  for (let i = 0; i < n; i++) {
    const a = y0 + i * d, b = a + d, y = a + d / 2;
    let left = spans(poly, y);
    for (const c of cut) for (const [u, v] of spans([c], y))
      left = left.flatMap(([p, q]) => (v <= p || u >= q ? [[p, q]] : [[p, u], [v, q]].filter(([s, t]) => t > s)));
    for (const [p, q] of left) if (q - p > 3e-6) out.push([[[p, a], [q, a], [q, b], [p, b], [p, a]]]);
  }
  return out;
}
const feet = new WeakMap();      // model -> Promise of the ground under each of its floors
function footing(v) {
  if (!feet.has(v)) {
    const pts = [], idx = [], all = [...v.parts, ...v.air];
    all.forEach((p, i) => { const r = p.poly[0], step = Math.max(1, Math.floor(r.length / 12)); for (let k = 0; k < r.length; k += step) { pts.push(r[k]); idx.push(i); } });
    const p = call("elevations", { points: pts }).then((ele) => {
      const g = new Array(all.length).fill(Infinity);
      ele.forEach((e, j) => { if (Number.isFinite(e)) g[idx[j]] = Math.min(g[idx[j]], e); });
      if (g.some((e) => e === Infinity)) feet.delete(v);   // the heights did not load: read again next time
      return g;
    });
    p.catch(() => feet.delete(v));
    feet.set(v, p);
  }
  return feet.get(v);
}
async function withShapes(list, bounds) {
  const got = await volumesInView().catch(() => null);
  if (!got) return { drawn: list, shapes: [], n: 0, noModels: true };
  setVols(got.list);      // and used at once: the viewshed keeps its own there
  const [[w, s], [e, n]] = bounds;
  const mine = vols.filter(({ bb }) => bb[0] < e && bb[2] > w && bb[1] < n && bb[3] > s);
  const drawn = list.flatMap((f) => {
    const poly = f.geometry.coordinates, a = place({ poly });
    if (!a) return [f];
    const rest = a.same ? [] : strips(poly, a.cut);
    return rest.length ? [{ ...f, geometry: { type: "MultiPolygon", coordinates: rest } }] : [];
  });
  const shapes = [];
  const g = await Promise.all(mine.map(footing));
  mine.forEach((v, i) => [...v.parts, ...v.air].forEach((p, k) => {
    const h = p.top - g[i][k], up = p.b === undefined ? 0 : p.b - g[i][k];
    // a little into the floor below, so that no line of light shows between two floors; right over the ground it is closed
    const b = up > 2 ? up - 0.3 : 0;
    if (h > b && Number.isFinite(h)) shapes.push({ type: "Feature", properties: { h, b, model: v.id }, geometry: { type: "Polygon", coordinates: p.poly } });
  }));
  return { drawn, shapes, n: mine.length, noModels: got.short };
}

/** Buildings in the tiles within `m` metres of any of the points: { list: [{ poly, c, h, ground, top }] with a known height, unknown:
 *  [{ poly, c, top: null }], noFloors } (noFloors: tiles whose floors did not load). A model is in the list as
 *  { id, c, parts: [{ poly, b, top }] }, and what it stands for is not; noModels: how many models there did not load.
 *  Models are asked for only within that distance.
 *  With cached: true, null unless all are here already. */
export async function obstacles(pts, m, { cached = false } = {}) {
  const tiles = tilesNear(pts, m);
  const now = cached ? volumesNow(pts, m) : null;
  if (cached && (!now || tiles.some((k) => !(obsTiles.get(k) || {}).v))) return null;
  const models = now || volumes(pts, m).catch(() => null);
  const queue = tiles.slice(), got = [];
  let failed = null;
  const next = async () => {
    for (let k; !failed && (k = queue.shift()); ) {
      let t = obsTiles.get(k);
      if (!t) {
        const [x, y] = k.split("/").map(Number);
        t = { v: null, p: loadObsTile(x, y) };
        const me = t;
        t.p.then((v) => { if (v.noFloors) obsTiles.delete(k); else me.v = v; }, () => obsTiles.delete(k));
        obsTiles.set(k, t);
      }
      try { got.push(await t.p); } catch (err) { failed = err; }
    }
  };
  await Promise.all([next(), next(), next(), next()]);
  if (failed) throw failed;
  while (obsTiles.size > 80) obsTiles.delete(obsTiles.keys().next().value);
  const out = { list: [], unknown: [], noFloors: 0 };
  for (const t of got) { for (const b of t.list) out.list.push(b); for (const b of t.unknown) out.unknown.push(b); out.noFloors += t.noFloors ? 1 : 0; }
  const v = await models;
  setVols(v ? v.list : []);
  return { ...withModels(out, tiles), noModels: v ? v.short : true };
}

/** The buildings as the map draws them (the base map's own heights, no floors and no OVER) around the points, for walking among
 *  them (walk.js): { list: [{ poly, c, h, low, cut? }], models: volumes as in obstacles, covered: those a model stands on }. With models: false the layer is off. */
export async function drawnAround(pts, m, models) {
  const tiles = tilesNear(pts, m), up = [...new Set(tiles.map((k) => k.split("/").map((v) => v >> 1).join("/")))];
  const got = await Promise.all(up.map((k) => osmTile(...k.split("/").map(Number))));
  const v = models ? await volumes(pts, m).catch(() => null) : null;
  const all = got.flat().filter((b) => b.osmH > b.low).map((b) => ({ poly: b.poly, c: b.c, h: b.osmH, low: b.low }));
  if (!v) return { list: all, models: [], covered: [] };
  setVols(v.list);
  const out = withModels({ list: all, unknown: [] }, tiles).list;
  return { list: out.filter((b) => b.poly), models: out.filter((b) => b.parts), covered: all.filter((b) => (place(b) || {}).same) };
}

// ---------- build the layer ----------
const refresh = latestOnly(async () => {
  refresh.busy = true;
  try { await build(); } finally { refresh.busy = false; }
  // tiles that came during the build, with the map idle since: nothing else would read them
  if (tilesNew && on() && map.loaded() && map.getZoom() >= MINZ) { tilesNew = false; refresh(); }
});
async function build() {
  if (!on()) return;
  if (map.getZoom() < MINZ) { blds = []; setFC(emptyFC); if (lender) lender(blds); status("התקרבו למפה (רמת רחוב) כדי לראות בניינים."); return; }
  status("טוען חלקות ובניינים...");
  await loadFloors();
  const tl = tilesInView(PZ);
  const parcels = (await Promise.all(tl.slice(0, MAX_PTILES).map(([x, y]) => parcelTile(x, y)))).flat();
  if (!on()) return;

  // OSM footprints from the base map's vector tiles (pieces cut at tile edges are kept)
  tilesNew = false;
  const raw = map.querySourceFeatures("openmaptiles", { sourceLayer: "building" });
  const seen = new Set(), items = [];
  const b = map.getBounds().toArray();
  for (const f of raw) {
    const g = f.geometry;
    const rings = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
    for (const poly of rings) {
      const ring = poly[0];
      if (!ring || ring.length < 4) continue;
      const { c, area } = ringStats(ring);
      if (c[0] < b[0][0] || c[0] > b[1][0] || c[1] < b[0][1] || c[1] > b[1][1]) continue;
      const key = c[0].toFixed(6) + "," + c[1].toFixed(6);
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ ring: poly, c, area, osmH: +f.properties.render_height || 0 });
    }
  }
  // ground: the lowest of the centroid and the corners (at most 12 per building)
  const pts = [], idx = [];
  items.forEach((it, i) => {
    for (const q of groundPts(it.c, it.ring[0])) { pts.push(q); idx.push(i); }
  });
  const ele = pts.length ? await call("elevations", { points: pts }) : [];
  if (!on()) return;
  const gmin = new Array(items.length).fill(Infinity), gmax = new Array(items.length).fill(-Infinity);
  ele.forEach((e, j) => { if (Number.isFinite(e)) { const i = idx[j]; gmin[i] = Math.min(gmin[i], e); gmax[i] = Math.max(gmax[i], e); } });

  let withF = 0;
  blds = items.map((it, i) => {
    const { p, fl, useF, h } = heightOf(it.c, it.area, it.osmH, parcels);
    const ground = Number.isFinite(gmin[i]) ? gmin[i] : null;
    const top = ground == null ? null : ground + h;
    if (useF) withF++;
    return {
      type: "Feature",
      geometry: { type: "Polygon", coordinates: it.ring },
      properties: {
        id: it.c[0].toFixed(6) + "," + it.c[1].toFixed(6),
        src: useF ? "gaz" : "osm", floors: fl == null ? -1 : fl, h: Math.round(h * 10) / 10,
        ground: ground == null ? -9999 : Math.round(ground * 10) / 10,
        gspan: Number.isFinite(gmax[i]) && ground != null ? Math.round((gmax[i] - ground) * 10) / 10 : 0,
        top: top == null ? -9999 : Math.round(top * 10) / 10,
        area: Math.round(it.area), pk: p ? p.key : "",
      },
    };
  });
  // the ramp spans the 5th to 95th percentile of the roofs in view, so a few outliers
  // (a tower, a building by the sea at the edge) do not flatten the rest
  const tops = blds.map((f) => f.properties.top).filter((t) => t > -9999).sort((a, z) => a - z);
  if (tops.length) {
    const q = (p) => tops[Math.min(tops.length - 1, Math.floor(p * tops.length))];
    range = [Math.floor(q(0.05)), Math.max(Math.ceil(q(0.95)), Math.floor(q(0.05)) + 10)];
  }
  const own = lender && await withShapes(blds, b);
  if (!on()) return;
  const now = lender && own;    // lent when the build began and still
  if (now && now.noModels !== true) lend(true);
  setFC({ type: "FeatureCollection", features: now ? now.drawn : blds });
  paint();
  legend();
  if (now) lender(now.drawn.concat(now.shapes), { models: now.n, noModels: now.noModels });
  const n = blds.length;
  status(n ? `${n.toLocaleString("he-IL")} בניינים, ל-${withF.toLocaleString("he-IL")} מהם יש מספר קומות מהגזטיר.` +
    (tl.length > MAX_PTILES ? " החלקות נטענו רק במרכז המפה." : "") : "אין כאן בניינים במפת הבסיס.");
  if (sel) showInfo(blds.find((f) => f.properties.id === sel));
  touch();
}

function color() {
  const [a, z] = range, e = ["interpolate", ["linear"], ["get", "top"]];
  COLORS.forEach((c, i) => e.push(a + ((z - a) * i) / (COLORS.length - 1), c));
  return ["case", ["==", ["get", "src"], "osm"], NOFLOORS, e];
}
// borrowed (light and shadow): one light colour, so the shadows read clearly
function paint() { if (map.getLayer("x-bld")) map.setPaintProperty("x-bld", "fill-extrusion-color", active ? color() : "#ece7dd"); }
function setFC(fc) {
  if (map.getSource("x-bld")) { map.getSource("x-bld").setData(fc); return; }
  geojson(map, "x-bld", fc, [
    { id: "x-bld", type: "fill-extrusion", paint: {
      "fill-extrusion-color": color(), "fill-extrusion-height": ["get", "h"], "fill-extrusion-base": 0,
      "fill-extrusion-opacity": 0.9 } },
    { id: "x-bld-sel", type: "line", filter: ["==", ["get", "id"], sel || ""], paint: { "line-color": "#111", "line-width": 3 } },
  ]);
  map.moveLayer("x-bld-sel", UNDER_LABELS);
  if (!on()) vis(false);
}

function legend() {
  const [a, z] = range;
  $("bld-legend").innerHTML =
    `<span class="re-unit">גובה הגג מעל פני הים (מ')</span><span class="ramp re-ramp">` +
    COLORS.map((c) => `<i style="background:${c}"></i>`).join("") +
    `</span><span class="re-ends"><span><bdi>${a}</bdi></span><span><bdi>${Math.round((a + z) / 2)}</bdi></span><span><bdi>${z}</bdi></span></span>` +
    `<span class="k"><i style="background:${NOFLOORS}"></i>אין מספר קומות, גובה לפי OSM</span>`;
}

// ---------- click: details, and the parcel card from OVER ----------
export function onClick(e) {
  const f = map.getLayer("x-bld") && map.queryRenderedFeatures(e.point, { layers: ["x-bld"] })[0];
  sel = f ? f.properties.id : null;
  if (map.getLayer("x-bld-sel")) map.setFilter("x-bld-sel", ["==", ["get", "id"], sel || ""]);
  const full = f && blds.find((b) => b.properties.id === sel);
  showInfo(full || f);
  // one request: the card for the parcel under the click (a building or not)
  card.openAt(e.lngLat);
}
// the card's building section is the parcel's live record: keep it for the heights
function onCard(c) {
  const pk = c.parcel && c.parcel.id;
  if (!pk) return;
  const gz = c.building || {}, a = (c.parcel.addresses || [])[0];
  const had = live.has(pk);
  if (live.size > 2000) live.delete(live.keys().next().value);
  live.set(pk, { ...gz, address: a ? `${a.street || ""} ${a.house ?? ""}${a.suffix || ""}`.trim() : "" });
  const b = sel && blds.find((x) => x.properties.id === sel);
  if (b) showInfo(b);
  // the live floors may differ from the tiles (or fill a building that had none): rebuild
  if (!had && on() && gz.floors_max) refresh();
}

function showInfo(f) {
  const box = $("bld-info");
  if (!f) { box.hidden = true; return; }
  const p = f.properties, lv = p.pk ? live.get(p.pk) : null;
  const m = (v) => `<bdi>${(+v).toLocaleString("he-IL", { maximumFractionDigits: 1 })}</bdi> מ'`;
  const rows = [];
  if (lv && lv.address) rows.push(`<b>${esc(lv.address)}</b>`);
  if (p.pk) { const [g, h] = p.pk.split("-"); rows.push(`גוש ${g} חלקה ${h}`); }
  if (p.src === "gaz") rows.push(`${p.floors} קומות (גזטיר הנכסים), גובה מוערך ${m(p.h)}`);
  else rows.push(`אין מספר קומות בגזטיר${p.floors > 0 ? " (מבנה קטן מדי)" : ""}. גובה לפי OSM: ${m(p.h)}`);
  if (p.ground > -9999) {
    rows.push(`גובה הקרקע בבסיס: ${m(p.ground)} מעל פני הים` + (p.gspan >= 1 ? ` (הקרקע מתחת לבניין עולה עוד ${m(p.gspan)})` : ""));
    rows.push(`<b>גובה הגג: ${m(p.top)} מעל פני הים</b>`);
  }
  if (lv && lv.building_year_min) rows.push(`שנת בנייה: ${lv.building_year_min === lv.building_year_max || !lv.building_year_max ? lv.building_year_min : lv.building_year_min + "-" + lv.building_year_max}`);
  if (lv && lv.n_dwellings) rows.push(`${lv.n_dwellings} דירות בחלקה`);
  box.innerHTML = rows.join("<br>");
  box.hidden = false;
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ---------- share link state: the open parcel card (p = "gush-helka") ----------
export function getState() { const p = card.selected(); return p ? { p } : null; }
export function setState(o) {
  refresh();
  if (o && o.p) card.openParcel(String(o.p));
}

/** For the download of what the map shows (viewexport.js): the height of each footprint ([rings], whole) by the layer's own
 *  rule. `tiles` are the z15 tiles ([x, y]) they lie in. A height nobody knows is null. */
export async function heightsOf(polys, tiles, { signal, progress }) {
  await loadFloors();
  const parcels = [];
  for (let i = 0; i < tiles.length; i += 4) {
    signal.throwIfAborted();
    for (const t of await Promise.all(tiles.slice(i, i + 4).map(([x, y]) => floorsTile(x, y)))) {
      if (t.failed) throw new Error("floors 503");
      parcels.push(...t.list);
    }
    progress(Math.min(1, (i + 4) / tiles.length));
  }
  const pts = [], idx = [], st = polys.map(({ poly }) => ringStats(poly[0]));
  polys.forEach(({ poly }, i) => { for (const q of groundPts(st[i].c, poly[0])) { pts.push(q); idx.push(i); } });
  const ele = pts.length ? await call("elevations", { points: pts }) : [], g = new Array(polys.length).fill(Infinity);
  ele.forEach((v, j) => { if (Number.isFinite(v)) g[idx[j]] = Math.min(g[idx[j]], v); });
  const r1 = (v) => Math.round(v * 10) / 10;
  return polys.map(({ osmH }, i) => {
    const { p, fl, useF, h } = heightOf(st[i].c, st[i].area, osmH, parcels), known = useF ? fl > 0 : osmH > 0 && osmH !== OSM_DEFAULT, land = Number.isFinite(g[i]);
    return { "גובה הבניין (מ')": known ? r1(h) : null, "גובה הקרקע מעל פני הים (מ')": land ? r1(g[i]) : null, "גובה הגג מעל פני הים (מ')": known && land ? r1(g[i] + h) : null,
      "קומות": useF && known ? fl : null, "מקור הגובה": !known ? "לא ידוע" : useF ? "קומות בחלקה" : "OpenStreetMap", "גוש": p ? p.gush : null, "חלקה": p ? p.parcel : null };
  });
}
