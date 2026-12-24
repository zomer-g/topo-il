// Terrain analysis off the main thread: elevation lookups, profiles,
// viewshed, line of sight and a "dominance" index, all computed from the
// same Terrarium DEM tiles the map shows.
"use strict";

let TEMPLATE = null;            // "/dem/<ver>/{z}/{x}/{y}.webp" (absolute)
let MAXZ = 13;
const TS = 512;
const EARTH = 6371008.8, CIRC = 2 * Math.PI * 6378137, REFRACTION = 0.13;

// ---------- tile cache ----------
const cache = new Map();        // key -> Promise<Float32Array|null>
let MAX_TILES = 96;             // init may set a smaller cache (the quick-lookup worker)
function tileKey(z, x, y) { return z + "/" + x + "/" + y; }
function getTile(z, x, y) {
  const k = tileKey(z, x, y);
  let p = cache.get(k);
  if (p) { cache.delete(k); cache.set(k, p); return p; }
  p = fetchTile(z, x, y);
  cache.set(k, p);
  while (cache.size > MAX_TILES) cache.delete(cache.keys().next().value);
  return p;
}
async function fetchTile(z, x, y) {
  const url = TEMPLATE.replace("{z}", z).replace("{x}", x).replace("{y}", y);
  const r = await fetch(url);
  if (!r.ok) return null;
  const bmp = await createImageBitmap(await r.blob());
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  const d = g.getImageData(0, 0, bmp.width, bmp.height).data;
  const out = new Float32Array(bmp.width * bmp.height);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    const v = d[j] * 256 + d[j + 1] + d[j + 2] / 256 - 32768;
    // no data (sea, lakes, outside the survey): blue byte 1, see pipeline/07_nodata.py
    out[i] = v < -1000 || d[j + 2] === 1 ? NaN : v;
  }
  return out;
}

// ---------- projection helpers (global pixel coordinates at zoom z) ----------
const worldPx = z => TS * 2 ** z;
function lngLatToPx(lng, lat, z) {
  const W = worldPx(z), s = Math.sin(lat * Math.PI / 180);
  return [(lng + 180) / 360 * W, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * W];
}
function pxToLngLat(x, y, z) {
  const W = worldPx(z);
  const lng = x / W * 360 - 180;
  const n = Math.PI - 2 * Math.PI * y / W;
  return [lng, 180 / Math.PI * Math.atan(Math.sinh(n))];
}
const metersPerPx = (lat, z) => CIRC * Math.cos(lat * Math.PI / 180) / worldPx(z);

// Mosaic of a pixel window [x0,x1) x [y0,y1) at zoom z into one Float32Array.
async function mosaic(z, x0, y0, x1, y1) {
  x0 = Math.floor(x0); y0 = Math.floor(y0); x1 = Math.ceil(x1); y1 = Math.ceil(y1);
  const W = x1 - x0, H = y1 - y0, out = new Float32Array(W * H).fill(NaN);
  const tx0 = Math.floor(x0 / TS), tx1 = Math.floor((x1 - 1) / TS), ty0 = Math.floor(y0 / TS), ty1 = Math.floor((y1 - 1) / TS);
  const jobs = [];
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) jobs.push(getTile(z, tx, ty).then(t => [tx, ty, t]));
  for (const [tx, ty, t] of await Promise.all(jobs)) {
    if (!t) continue;
    const ox = tx * TS, oy = ty * TS;
    const sx0 = Math.max(x0, ox), sx1 = Math.min(x1, ox + TS), sy0 = Math.max(y0, oy), sy1 = Math.min(y1, oy + TS);
    for (let y = sy0; y < sy1; y++) {
      const src = (y - oy) * TS - ox, dst = (y - y0) * W - x0;
      for (let x = sx0; x < sx1; x++) out[dst + x] = t[src + x];
    }
  }
  return { z, x0, y0, W, H, data: out };
}

function bilinear(g, px, py) {
  const x = px - g.x0 - 0.5, y = py - g.y0 - 0.5;
  const xi = Math.max(0, Math.min(g.W - 2, Math.floor(x))), yi = Math.max(0, Math.min(g.H - 2, Math.floor(y)));
  const fx = Math.min(1, Math.max(0, x - xi)), fy = Math.min(1, Math.max(0, y - yi));
  const d = g.data, i = yi * g.W + xi;
  const a = d[i], b = d[i + 1], c = d[i + g.W], e = d[i + g.W + 1];
  if (Number.isNaN(a) || Number.isNaN(b) || Number.isNaN(c) || Number.isNaN(e)) {
    const n = d[Math.round(y) * g.W + Math.round(x)];
    return n === undefined ? NaN : n;
  }
  return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + e * fx * fy;
}

// ---------- elevation at points ----------
async function elevations(points, z = MAXZ) {
  const out = new Float64Array(points.length).fill(NaN);
  const byTile = new Map();
  points.forEach(([lng, lat], i) => {
    const [px, py] = lngLatToPx(lng, lat, z);
    const k = Math.floor(px / TS) + "," + Math.floor(py / TS);
    if (!byTile.has(k)) byTile.set(k, []);
    byTile.get(k).push([i, px, py]);
  });
  await Promise.all([...byTile.entries()].map(async ([k, list]) => {
    const [tx, ty] = k.split(",").map(Number);
    const t = await getTile(z, tx, ty);
    if (!t) return;
    const g = { x0: tx * TS, y0: ty * TS, W: TS, H: TS, data: t };
    for (const [i, px, py] of list) out[i] = bilinear(g, px, py);
  }));
  return out;
}

// Heights for many points at once (flat [lng, lat, lng, lat, ...]), a few
// tiles at a time so memory stays bounded; used by the 3D model export.
async function elevationsFlat(ll, z, progress) {
  const n = ll.length / 2, out = new Float32Array(n).fill(NaN), px = new Float64Array(ll.length);
  const byTile = new Map();
  for (let i = 0; i < n; i++) {
    const [x, y] = lngLatToPx(ll[2 * i], ll[2 * i + 1], z);
    px[2 * i] = x; px[2 * i + 1] = y;
    const k = Math.floor(x / TS) * 65536 + Math.floor(y / TS);
    let l = byTile.get(k);
    if (!l) byTile.set(k, (l = []));
    l.push(i);
  }
  const keys = [...byTile.keys()];
  for (let b = 0; b < keys.length; b += 8) {
    await Promise.all(keys.slice(b, b + 8).map(async (k) => {
      const tx = Math.floor(k / 65536), ty = k % 65536, t = await getTile(z, tx, ty);
      if (!t) return;
      const g = { x0: tx * TS, y0: ty * TS, W: TS, H: TS, data: t };
      for (const i of byTile.get(k)) out[i] = bilinear(g, px[2 * i], px[2 * i + 1]);
    }));
    progress(Math.min(1, (b + 8) / keys.length));
  }
  return out;
}

// slope (%) and aspect (deg, 0 = north, clockwise) at a point, from a 3x3 window
async function slopeAt(lng, lat) {
  const z = MAXZ, [px, py] = lngLatToPx(lng, lat, z);
  const g = await mosaic(z, px - 3, py - 3, px + 3, py + 3);
  const m = metersPerPx(lat, z);
  const e = (dx, dy) => bilinear(g, px + dx, py + dy);
  const dzdx = (e(1, 0) - e(-1, 0)) / (2 * m), dzdy = (e(0, 1) - e(0, -1)) / (2 * m);
  const slope = Math.hypot(dzdx, dzdy) * 100;
  let aspect = Math.atan2(-dzdx, dzdy) * 180 / Math.PI; // downslope direction
  aspect = (aspect + 360) % 360;
  return { slope, aspect };
}

// ---------- profile along a polyline ----------
function haversine(a, b) {
  const r = Math.PI / 180, dLat = (b[1] - a[1]) * r, dLng = (b[0] - a[0]) * r;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.sqrt(s));
}
function densify(coords, step) {
  const pts = [coords[0]], dist = [0];
  let acc = 0;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1], b = coords[i], d = haversine(a, b);
    const n = Math.max(1, Math.ceil(d / step));
    for (let k = 1; k <= n; k++) {
      const f = k / n;
      pts.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
      dist.push(acc + d * f);
    }
    acc += d;
  }
  return { pts, dist };
}
async function profile(coords, step = 10) {
  const { pts, dist } = densify(coords, step);
  const ele = await elevations(pts);
  return { pts, dist, ele: Array.from(ele) };
}

// ---------- line of sight between two points ----------
async function lineOfSight(a, b, hA, hB, blds) {
  const total = haversine(a, b);
  const step = blds ? Math.max(2, total / 3000) : Math.max(5, total / 1500);
  const { pts, dist, ele: land } = await profile([a, b], step);
  // with buildings, the surface: the roof wherever the line passes over a footprint
  // (a building whose height is not known, top null, is only counted)
  let ele = land, isBld = null, at = null, nOver = 0, nUnknown = 0;
  const over = new Set();                  // models the line passes over (each is several parts)
  let cols = null, hits = null;            // samples in a model with air under or between its floors: see column()
  if (blds) {
    ele = land.slice(); isBld = new Array(land.length).fill(false);
    at = { a: buildingAt(a[0], a[1], blds), b: buildingAt(b[0], b[1], blds) };
    const ownA = ownBuilding(a[0], a[1], land[0], hA, blds), ownB = ownBuilding(b[0], b[1], land[land.length - 1], hB, blds);
    hits = new Map(); cols = new Array(land.length);
    for (const bd of blds) {
      if (ownA(bd) || ownB(bd)) continue;   // the building an end stands in
      const cr = crossings(a, b, bd.poly);
      if (cr.length) bd.id ? over.add(bd.id) : bd.top == null ? nUnknown++ : nOver++;
      if (bd.top == null) continue;
      for (const [t0, t1] of cr) {
        const last = pts.length - 1;
        let i0 = Math.ceil(t0 * last), i1 = Math.floor(t1 * last);
        if (i0 > i1) i0 = i1 = Math.round((t0 + t1) / 2 * last);   // thinner than a step: still blocks
        for (let i = Math.max(1, i0); i <= Math.min(last - 1, i1); i++)
          if (bd.id) hits.has(i) ? hits.get(i).push([bd.b ?? -Infinity, bd.top]) : hits.set(i, [[bd.b ?? -Infinity, bd.top]]);
          else if (!(ele[i] >= bd.top) && !inCut(pts[i][0], pts[i][1], bd)) { ele[i] = bd.top; isBld[i] = true; }
      }
    }
    for (const [i, h] of hits) {
      const c = column(ele[i], h);
      if (c.top > (Number.isNaN(ele[i]) ? 0 : ele[i])) { ele[i] = c.top; isBld[i] = true; }
      if (c.air) cols[i] = c;
    }
    nOver += over.size;
  }
  const n = pts.length, D = dist[n - 1];
  const curv = d => d * d / (2 * EARTH) * (1 - REFRACTION);
  const eyeA = ele[0] + hA, tgtB = ele[n - 1] + hB;
  // curvature is taken off the terrain (as seen from A) rather than bending the line
  let blocked = -1, through = false;
  const seen = new Array(n).fill(true);   // ground at each sample visible from A
  const sky = new Horizon();
  for (let i = 1; i < n; i++) {
    const d = dist[i];
    const h = (Number.isNaN(ele[i]) ? 0 : ele[i]) - curv(d);
    const s = (h - eyeA) / d;
    seen[i] = sky.sees(s);
    if (cols && cols[i]) sky.column(cols[i], d, (dist[i] - dist[i - 1]) / 2, curv(d), eyeA);
    else sky.up(s);
  }
  const sB = (tgtB - curv(D) - eyeA) / D;
  for (let i = 1; i < n - 1; i++) {
    const h = (Number.isNaN(ele[i]) ? 0 : ele[i]) - curv(dist[i]);
    if (!((h - eyeA) / dist[i] > sB)) continue;
    const c = cols && cols[i], y = eyeA + sB * dist[i] + curv(dist[i]);     // the line's height here
    if (c && y >= c.solid && !inFloor(c, y)) { through = true; continue; }  // it passes in the air under a floor
    blocked = i; break;
  }
  // the sight line itself, drawn over the terrain profile (with curvature added back)
  const line = dist.map(d => eyeA + sB * d + curv(d));
  return { pts, dist, ele, land, isBld, seen, line, blocked, visible: blocked < 0, distance: D, eyeA, tgtB, groundA: ele[0], groundB: ele[n - 1], at, nOver, nUnknown, nModels: over.size,
    through: through && blocked < 0, open: cols && cols.some(Boolean) ? cols.map((c) => c && gaps(c)) : null };
}

// ---------- buildings: footprints with a roof height ({ poly: [outer, hole...], top }) ----------
// A model made from drawings comes as several parts (its floors) with one `id`, each from its own bottom `b` up
// (no b: down to the ground), so there may be air under a floor (an opening, a passage, a bridge); `cut` on an ordinary
// building: outlines of models that reach into it, where it does not count.
function inPoly(x, y, poly) {
  let inside = false;
  for (const ring of poly) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// the highest building with a known roof that a point stands in, or null
function buildingAt(x, y, blds) {
  let best = null;
  for (const b of blds) if (b.top != null && (!best || b.top > best.top) && inPoly(x, y, b.poly) && !inCut(x, y, b)) best = b;
  return best && { top: best.top, model: !!best.id };
}
const inCut = (x, y, b) => !!b.cut && b.cut.some((r) => inPoly(x, y, [r]));
// Which buildings do not block a point because it stands in them. A model does block from its own
// roof, and from the open air under one of its floors: its floors are known one by one, so a higher part of it,
// or the roof's edge, hides as it does there.
function ownBuilding(x, y, ground, h, blds) {
  const at = new Map(), eye = (Number.isNaN(ground) ? 0 : ground) + h;
  for (const b of blds) if (b.id && inPoly(x, y, b.poly)) at.has(b.id) ? at.get(b.id).push([b.b ?? -Infinity, b.top]) : at.set(b.id, [[b.b ?? -Infinity, b.top]]);
  const own = new Set();
  for (const [id, hits] of at) { const c = column(ground, hits); if (eye < c.solid || inFloor(c, eye)) own.add(id); }
  return (b) => (b.id ? own.has(b.id) : inPoly(x, y, b.poly) && !inCut(x, y, b));
}
// What stands on one spot: solid from the ground up to `solid`, then the floors that hang over air,
// air: [bottom, top, bottom, top...] (null when there are none). A slit under GAP metres is a drawing's
// rounding or a slab, and under GROUND_GAP over the ground, the ground's own error: both count as closed.
const GAP = 1, GROUND_GAP = 2;
function column(ground, hits) {
  if (Number.isNaN(ground)) ground = 0;
  hits.sort((p, q) => p[0] - q[0]);
  let solid = ground, air = null;
  for (const [b, t] of hits) {
    if (air) { const k = air.length - 1; if (b - air[k] <= GAP) { if (t > air[k]) air[k] = t; } else air.push(b, t); }
    else if (b - solid <= (solid > ground ? GAP : GROUND_GAP)) { if (t > solid) solid = t; }
    else if (t > solid) air = [b, t];
  }
  return { solid, air, top: air ? air[air.length - 1] : solid };
}
const inFloor = (c, y) => { if (c.air) for (let k = 0; k < c.air.length; k += 2) if (y > c.air[k] && y < c.air[k + 1]) return true; return false; };
const gaps = (c) => { const out = []; for (let k = 0, from = c.solid; k < c.air.length; from = c.air[k + 1], k += 2) out.push([from, c.air[k]]); return out; };
// What a ray has met so far, as slopes from the eye: everything up to `max` is hidden, and so are the stretches in
// `bands` above it (floors with air under them); between them one sees through.
class Horizon {
  constructor(max = -Infinity, bands = null) { this.max = max; this.bands = bands; }
  sees(s) {
    if (!(s >= this.max)) return false;
    if (this.bands) for (const [lo, hi] of this.bands) if (s > lo && s < hi) return false;
    return true;
  }
  up(s) { if (s > this.max) { this.max = s; if (this.bands) this.close(); } }
  close() {                                // bands that the solid part has reached
    for (let again = true; again; ) {
      again = false;
      this.bands = this.bands.filter(([lo, hi]) => { if (lo > this.max) return true; if (hi > this.max) { this.max = hi; again = true; } return false; });
    }
    if (!this.bands.length) this.bands = null;
  }
  band(lo, hi) {
    if (hi <= this.max) return;
    if (lo <= this.max) { this.up(hi); return; }
    const keep = [];
    for (const q of this.bands || []) if (q[1] < lo || q[0] > hi) keep.push(q); else { lo = Math.min(lo, q[0]); hi = Math.max(hi, q[1]); }
    keep.push([lo, hi]);
    this.bands = keep;
  }
  // a column() at distance d, half a step deep each way (so that a floor seen from below has no cracks)
  column(c, d, half, drop, eye) {
    this.up((c.solid - drop - eye) / d);
    const p = Math.max(d - half, half / 2, 0.1), q = d + half;
    for (let k = 0; k < c.air.length; k += 2) {
      const b = c.air[k] - drop - eye, t = c.air[k + 1] - drop - eye;
      this.band(b / (b > 0 ? q : p), t / (t > 0 ? p : q));
    }
  }
}
// the stretches of the segment a-b inside a polygon, as [from, to] fractions of its length
function crossings(a, b, poly) {
  const dx = b[0] - a[0], dy = b[1] - a[1], ts = [];
  for (const ring of poly) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const p = ring[j], q = ring[i];
    const sp = dx * (p[1] - a[1]) - dy * (p[0] - a[0]), sq = dx * (q[1] - a[1]) - dy * (q[0] - a[0]);
    if (sp > 0 === sq > 0) continue;
    const f = sp / (sp - sq), x = p[0] + (q[0] - p[0]) * f, y = p[1] + (q[1] - p[1]) * f;
    ts.push(Math.abs(dx) > Math.abs(dy) ? (x - a[0]) / dx : (y - a[1]) / dy);
  }
  ts.sort((m, n) => m - n);
  const out = [];
  for (let i = 0; i + 1 < ts.length; i += 2) if (ts[i + 1] > 0 && ts[i] < 1) out.push([Math.max(0, ts[i]), Math.min(1, ts[i + 1])]);
  return out;
}
// raise a grid's cells to the roofs of the buildings over them (cell centres, even-odd); cells where a model
// has air under a floor also get their column() in g.cols
function rasterRoofs(g, z, blds) {
  const hits = new Map();
  // ordinary buildings first: a model's floors stand over them
  for (const b of blds) if (!b.id) eachCell(g, z, b.poly, (i, x, y) => {
    if (!(g.data[i] >= b.top) && !(b.cut && inCut(...pxToLngLat(g.x0 + x + 0.5, g.y0 + y + 0.5, z), b))) g.data[i] = b.top;
  });
  for (const b of blds) if (b.id) {
    const h = [b.b ?? -Infinity, b.top];
    const add = (i) => { const c = hits.get(i); c ? c.push(h) : hits.set(i, [h]); };
    eachCell(g, z, b.poly, add);
    thinCells(g, z, b.poly, add);
  }
  for (const [i, h] of hits) {
    const c = column(g.data[i], h);
    if (!(g.data[i] >= c.top)) g.data[i] = c.top;
    if (c.air) (g.cols = g.cols || new Map()).set(i, c);
  }
}
function eachCell(g, z, poly, cb) {
  const rings = poly.map((r) => r.map(([lng, lat]) => { const p = lngLatToPx(lng, lat, z); return [p[0] - g.x0 - 0.5, p[1] - g.y0 - 0.5]; }));
  let y0 = Infinity, y1 = -Infinity;
  for (const [, y] of rings[0]) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  for (let y = Math.max(0, Math.ceil(y0)); y <= Math.min(g.H - 1, Math.floor(y1)); y++) {
    const xs = [];
    for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xa, ya] = r[j], [xb, yb] = r[i];
      if (ya > y !== yb > y) xs.push(xa + (xb - xa) * (y - ya) / (yb - ya));
    }
    xs.sort((m, n) => m - n);
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (let x = Math.max(0, Math.ceil(xs[k])), e = Math.min(g.W - 1, Math.floor(xs[k + 1])); x <= e; x++) cb(y * g.W + x, x, y);
  }
}

// a parapet is thinner than a cell and falls between the cells' centres: take every cell it runs through
function thinCells(g, z, poly, cb) {
  const mpp = metersPerPx(poly[0][0][1], z), done = new Set();
  let area = 0, len = 0;
  const rings = poly.map((r) => r.map(([lng, lat]) => { const p = lngLatToPx(lng, lat, z); return [p[0] - g.x0, p[1] - g.y0]; }));
  rings.forEach((r, n) => {
    let a = 0;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) { a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; len += Math.hypot(r[i][0] - r[j][0], r[i][1] - r[j][1]); }
    area += (n ? -1 : 1) * Math.abs(a) / 2;
  });
  if (2 * area / len * mpp > 1) return;    // its mean width, in metres
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xa, ya] = r[j], dx = r[i][0] - xa, dy = r[i][1] - ya, n = Math.max(1, Math.ceil(Math.hypot(dx, dy) * 4));
    for (let k = 0; k <= n; k++) {
      const x = Math.floor(xa + dx * k / n), y = Math.floor(ya + dy * k / n), c = y * g.W + x;
      if (x < 0 || y < 0 || x >= g.W || y >= g.H || done.has(c)) continue;
      done.add(c); cb(c);
    }
  }
}

// ---------- viewshed ----------
// Ray casting from the observer to every cell on the border of the square of
// side 2R: along each ray we keep the steepest angle to the horizon so far; a
// cell is visible when the angle to (ground + target height) is at least that.
// Cells with air under a floor (g.cols) hide only what is behind the floor itself (Horizon.bands).
// With `near` (the fine grid with buildings around the observer), a ray first climbs over what
// stands there, and only cells beyond its radius are written.
function castViewshed(g, ox, oy, R, eye, tgtH, mpp, out, val = 1, near = null) {
  const { W, H, data, cols } = g;
  const curvK = (1 - REFRACTION) / (2 * EARTH);
  const cx = ox - g.x0, cy = oy - g.y0;
  const border = [];
  const x0 = Math.round(cx - R), x1 = Math.round(cx + R), y0 = Math.round(cy - R), y1 = Math.round(cy + R);
  for (let x = x0; x <= x1; x++) { border.push([x, y0], [x, y1]); }
  for (let y = y0 + 1; y < y1; y++) { border.push([x0, y], [x1, y]); }
  const R2 = R * R;
  let count = 0, total = 0;
  for (const [ex, ey] of border) {
    const dx = ex - cx, dy = ey - cy, steps = Math.max(Math.abs(dx), Math.abs(dy));
    if (steps < 1) continue;
    const sx = dx / steps, sy = dy / steps, stepM = Math.hypot(sx, sy) * mpp;
    let k0 = 1, sky = new Horizon();
    if (near) {
      const len = Math.hypot(sx, sy);
      sky = steepest(near, sx / len, sy / len, eye);
      k0 = Math.max(1, Math.floor(near.R * near.mpp / stepM));
    }
    for (let k = k0; k <= steps; k++) {
      const fx = cx + sx * k, fy = cy + sy * k;
      const ix = Math.round(fx), iy = Math.round(fy);
      if (ix < 0 || iy < 0 || ix >= W || iy >= H) break;
      const rr = (fx - cx) ** 2 + (fy - cy) ** 2;
      if (rr > R2) break;
      const i = iy * W + ix;
      let h = data[i];
      if (Number.isNaN(h)) h = 0;          // sea / outside data: sea level
      const d = k * stepM, drop = d * d * curvK;
      const sGround = (h - drop - eye) / d;
      if (out) {
        const sT = (h + tgtH - drop - eye) / d;
        if (sky.sees(sT)) { if (out[i] !== val) out[i] = val; }
        else if (out[i] === 0) out[i] = 2;  // seen by a ray as hidden (keeps "inside radius")
      } else {
        total++;
        if (sky.sees((h + tgtH - drop - eye) / d)) count++;
      }
      const c = cols && cols.get(i);
      if (c) sky.column(c, d, stepM / 2, drop, eye);
      else sky.up(sGround);
    }
  }
  return { count, total };
}

// what one direction meets over the whole near grid (a Horizon)
function steepest({ g, cx, cy, R, mpp }, ux, uy, eye) {
  const { W, H, data, cols } = g, curvK = (1 - REFRACTION) / (2 * EARTH);
  const s = 1 / Math.max(Math.abs(ux), Math.abs(uy)), n = Math.floor(R / s), sky = new Horizon();
  for (let k = 1; k <= n; k++) {
    const ix = Math.round(cx + ux * s * k), iy = Math.round(cy + uy * s * k);
    if (ix < 0 || iy < 0 || ix >= W || iy >= H) break;
    let h = data[iy * W + ix];
    if (Number.isNaN(h)) h = 0;
    const d = k * s * mpp, drop = d * d * curvK, c = cols && cols.get(iy * W + ix);
    if (c) sky.column(c, d, s * mpp / 2, drop, eye);
    else sky.up((h - drop - eye) / d);
  }
  return sky;
}

// Viewshed with buildings: a fine grid (about 2 m) of the terrain and the roofs up to
// `nearM` metres, and past it the usual terrain grid, whose rays start with the horizon the
// near part left. Two pictures: near (x-viewshed-near) and far (null when the radius is all near).
async function viewshedBuildings({ lng, lat, obsH, tgtH, radius, fast, blds, nearM }) {
  const zn = fast ? 14 : 15, mpp = metersPerPx(lat, zn);
  const near = Math.min(radius, nearM), R = near / mpp;
  const [ox, oy] = lngLatToPx(lng, lat, zn);
  const x0 = Math.floor(ox - R) - 2, y0 = Math.floor(oy - R) - 2, S = Math.ceil(2 * R) + 5;
  const f = 2 ** (MAXZ - zn);
  const dem = await mosaic(MAXZ, x0 * f - 2, y0 * f - 2, (x0 + S) * f + 2, (y0 + S) * f + 2);
  const g = { x0, y0, W: S, H: S, data: new Float32Array(S * S) };
  for (let y = 0, i = 0; y < S; y++) for (let x = 0; x < S; x++, i++) g.data[i] = bilinear(dem, (x0 + x + 0.5) * f, (y0 + y + 0.5) * f);
  let ground = bilinear(dem, ox * f, oy * f);
  if (Number.isNaN(ground)) ground = 0;
  // the building the point stands in does not block it
  const eye = ground + obsH, own = ownBuilding(lng, lat, ground, obsH, blds);
  rasterRoofs(g, zn, blds.filter((b) => !own(b)));
  const vis = new Uint8Array(S * S);
  castViewshed(g, ox - 0.5, oy - 0.5, R, eye, tgtH, mpp, vis);
  const a = await paintVis(vis, g, zn, mpp);
  const out = { ground, eye, cellM: mpp, zoom: zn, nearM: near, at: buildingAt(lng, lat, blds), near: { blob: a.blob, coordinates: a.coordinates }, blob: null };
  let nv = a.nv * mpp * mpp, nt = a.nt * mpp * mpp;
  if (radius > near) {
    const z = pickZoom(radius, lat, fast ? 450 : 1000), m2 = metersPerPx(lat, z), R2 = Math.ceil(radius / m2);
    const [fx, fy] = lngLatToPx(lng, lat, z);
    const g2 = await mosaic(z, fx - R2 - 1, fy - R2 - 1, fx + R2 + 2, fy + R2 + 2);
    const v2 = new Uint8Array(g2.W * g2.H);
    castViewshed(g2, fx, fy, R2, eye, tgtH, m2, v2, 1, { g, cx: ox - 0.5 - x0, cy: oy - 0.5 - y0, R, mpp });
    // cells whose middle is inside the near circle belong to the near picture
    const c = await paintVis(v2, g2, z, m2, [fx - g2.x0, fy - g2.y0, near / m2]);
    out.blob = c.blob; out.coordinates = c.coordinates; out.farM = m2;
    nv += c.nv * m2 * m2; nt += c.nt * m2 * m2;
  }
  out.visibleFrac = nt ? nv / nt : 0; out.visibleKm2 = nv / 1e6;
  return out;
}

function pickZoom(radiusM, lat, maxPx) {
  for (let z = MAXZ; z >= 7; z--) if (radiusM / metersPerPx(lat, z) <= maxPx) return z;
  return 7;
}

async function viewshed(args) {
  if (args.blds && args.blds.length) return viewshedBuildings(args);
  const { lng, lat, obsH, tgtH, radius, fast } = args;
  const z = pickZoom(radius, lat, fast ? 450 : 1000);
  const mpp = metersPerPx(lat, z);
  const R = Math.ceil(radius / mpp);
  const [ox, oy] = lngLatToPx(lng, lat, z);
  const g = await mosaic(z, ox - R - 1, oy - R - 1, ox + R + 2, oy + R + 2);
  let ground = bilinear(g, ox, oy);
  if (Number.isNaN(ground)) ground = 0;
  // better ground height at the observer from the finest zoom
  if (z < MAXZ) { const e = (await elevations([[lng, lat]]))[0]; if (!Number.isNaN(e)) ground = e; }
  const eye = ground + obsH;
  const vis = new Uint8Array(g.W * g.H);
  castViewshed(g, ox, oy, R, eye, tgtH, mpp, vis);
  const { blob, coordinates, nv, nt } = await paintVis(vis, g, z, mpp);
  return {
    blob, coordinates,
    ground, eye, visibleFrac: nt ? nv / nt : 0, visibleKm2: nv * mpp * mpp / 1e6, cellM: mpp, zoom: z,
  };
}
// the picture of a viewshed grid, with its counts; hole: [x, y, radius] in cells to leave empty
async function paintVis(vis, g, z, mpp, hole) {
  const img = new ImageData(g.W, g.H), p = img.data;
  let nv = 0, nt = 0;
  for (let i = 0; i < vis.length; i++) {
    const v = vis[i];
    if (!v) continue;
    if (hole && Math.hypot(i % g.W + 0.5 - hole[0], Math.floor(i / g.W) + 0.5 - hole[1]) < hole[2]) continue;
    nt++;
    const j = i * 4;
    if (v === 1) { nv++; p[j] = 40; p[j + 1] = 200; p[j + 2] = 90; p[j + 3] = 115; }
    else { p[j] = 25; p[j + 1] = 20; p[j + 2] = 45; p[j + 3] = 100; }
  }
  const tl = pxToLngLat(g.x0, g.y0, z), br = pxToLngLat(g.x0 + g.W, g.y0 + g.H, z);
  const canvas = new OffscreenCanvas(g.W, g.H);
  canvas.getContext("2d").putImageData(img, 0, 0);
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return { blob, coordinates: [[tl[0], tl[1]], [br[0], tl[1]], [br[0], br[1]], [tl[0], br[1]]], nv, nt };
}

// ---------- dominance in the current view ----------
// "tpi": height above the mean of the surroundings within `scale` metres
//        (positive = commanding ground, negative = low / overlooked ground).
// "vis": how much of the surroundings (within `scale`) each point sees, from
//        a grid of observers; the slow but direct measure of control.
async function dominance({ bounds, scale, method, obsH, maxPx = 1400 }, progress) {
  const [w, s, e, n] = bounds;
  const lat = (s + n) / 2;
  let z = MAXZ;
  for (; z > 7; z--) {
    const a = lngLatToPx(w, n, z), b = lngLatToPx(e, s, z);
    if (Math.max(b[0] - a[0], b[1] - a[1]) <= maxPx) break;
  }
  if (method === "vis") z = Math.max(7, z - 1);
  const mpp = metersPerPx(lat, z);
  const pad = Math.ceil(scale / mpp);
  const a = lngLatToPx(w, n, z), b = lngLatToPx(e, s, z);
  const g = await mosaic(z, a[0] - pad, a[1] - pad, b[0] + pad, b[1] + pad);
  const { W, H, data } = g;
  // output window = the view itself (without the padding)
  const ox0 = Math.floor(a[0]) - g.x0, oy0 = Math.floor(a[1]) - g.y0;
  const OW = Math.min(W - ox0, Math.ceil(b[0] - a[0])), OH = Math.min(H - oy0, Math.ceil(b[1] - a[1]));
  const img = new ImageData(OW, OH), p = img.data;
  const color = (t) => {   // t in [-1,1]: blue (overlooked) .. transparent .. red (commanding)
    const c = Math.max(-1, Math.min(1, t));
    if (c >= 0) return [215, 48 + (1 - c) * 120, 31 + (1 - c) * 60, Math.round(40 + 170 * c)];
    return [33 + (1 + c) * 90, 102 + (1 + c) * 80, 172, Math.round(40 - 170 * c)];
  };
  let stats = {};
  if (method !== "vis") {
    // integral image of elevation (NaN -> sea level)
    const I = new Float64Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) {
      let row = 0;
      for (let x = 0; x < W; x++) {
        const v = data[y * W + x];
        row += Number.isNaN(v) ? 0 : v;
        I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row;
      }
    }
    const r = Math.max(2, Math.round(scale / mpp));
    const tpi = new Float32Array(OW * OH);
    let sum2 = 0, cnt = 0;
    for (let y = 0; y < OH; y++) for (let x = 0; x < OW; x++) {
      const gx = x + ox0, gy = y + oy0;
      const xa = Math.max(0, gx - r), xb = Math.min(W, gx + r + 1), ya = Math.max(0, gy - r), yb = Math.min(H, gy + r + 1);
      const S = I[yb * (W + 1) + xb] - I[ya * (W + 1) + xb] - I[yb * (W + 1) + xa] + I[ya * (W + 1) + xa];
      const mean = S / ((xb - xa) * (yb - ya));
      const v = data[gy * W + gx];
      const t = Number.isNaN(v) ? NaN : v - mean;
      tpi[y * OW + x] = t;
      if (!Number.isNaN(t)) { sum2 += t * t; cnt++; }
    }
    const sd = Math.sqrt(sum2 / Math.max(1, cnt)) || 1;
    for (let i = 0; i < tpi.length; i++) {
      if (Number.isNaN(tpi[i])) continue;
      const [R, G, B, A] = color(tpi[i] / (2 * sd));
      p[i * 4] = R; p[i * 4 + 1] = G; p[i * 4 + 2] = B; p[i * 4 + 3] = A;
    }
    stats = { sd };
  } else {
    // visibility index on an observer grid, then bilinear upsampling
    const NG = 36;
    const gx = NG, gy = Math.max(8, Math.round(NG * OH / OW));
    const R = Math.max(4, Math.round(scale / mpp));
    const vals = new Float32Array(gx * gy);
    for (let j = 0; j < gy; j++) {
      for (let i = 0; i < gx; i++) {
        const px = g.x0 + ox0 + (i + 0.5) / gx * OW, py = g.y0 + oy0 + (j + 0.5) / gy * OH;
        let h = bilinear(g, px, py);
        if (Number.isNaN(h)) { vals[j * gx + i] = NaN; continue; }
        const { count, total } = castViewshed(g, px, py, R, h + obsH, 0, mpp, null);
        vals[j * gx + i] = total ? count / total : 0;
      }
      if (progress) progress((j + 1) / gy);
    }
    let lo = Infinity, hi = -Infinity;
    for (const v of vals) if (!Number.isNaN(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const span = hi - lo || 1;
    for (let y = 0; y < OH; y++) for (let x = 0; x < OW; x++) {
      const fx = Math.max(0, Math.min(gx - 1.001, x / OW * gx - 0.5)), fy = Math.max(0, Math.min(gy - 1.001, y / OH * gy - 0.5));
      const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      const q = (a, b) => vals[b * gx + a];
      const v = q(ix, iy) * (1 - tx) * (1 - ty) + q(ix + 1, iy) * tx * (1 - ty) + q(ix, iy + 1) * (1 - tx) * ty + q(ix + 1, iy + 1) * tx * ty;
      if (Number.isNaN(v) || Number.isNaN(data[(y + oy0) * W + x + ox0])) continue;
      const [R2, G, B, A] = color(((v - lo) / span) * 2 - 1);
      const k = (y * OW + x) * 4;
      p[k] = R2; p[k + 1] = G; p[k + 2] = B; p[k + 3] = A;
    }
    stats = { lo, hi };
  }
  const tl = pxToLngLat(g.x0 + ox0, g.y0 + oy0, z), br = pxToLngLat(g.x0 + ox0 + OW, g.y0 + oy0 + OH, z);
  const canvas = new OffscreenCanvas(OW, OH);
  canvas.getContext("2d").putImageData(img, 0, 0);
  return { blob: await canvas.convertToBlob({ type: "image/png" }), coordinates: [[tl[0], tl[1]], [br[0], tl[1]], [br[0], br[1]], [tl[0], br[1]]],
           cellM: mpp, zoom: z, stats };
}

// ---------- skyline panorama (peak finder) ----------
// For every azimuth, march outwards with steps that grow with distance (so
// the angular sampling stays about even), reading coarser zoom levels farther
// away. Each time the elevation angle beats the highest one so far, the band
// of view between the two angles shows terrain at that distance: these
// "rises" (merged per distance class) are what the panorama paints, near
// dark and far light. The last rise is the skyline.
const SKY_BANDS = [[13, 3000], [12, 8000], [11, 25000], [10, 60000], [9, 170000]];
async function skyBands(lng, lat, range) {
  const out = [];
  let prev = 0;
  for (const [z, dmax] of SKY_BANDS) {
    if (prev >= range) break;
    const R = Math.min(range, dmax), mpp = metersPerPx(lat, z), Rp = Math.ceil(R / mpp) + 2;
    const [ox, oy] = lngLatToPx(lng, lat, z);
    out.push({ z, dmax: R, mpp, ox, oy, g: await mosaic(z, ox - Rp, oy - Rp, ox + Rp, oy + Rp) });
    prev = R;
  }
  return out;
}
function marcher(bands, eye, step0) {
  const curvK = (1 - REFRACTION) / (2 * EARTH);
  // calls fn(angleDeg, dist) for each sample along azimuth (sx, sy) up to dEnd
  return (sx, sy, dEnd, fn) => {
    let d = step0, b = 0;
    while (d <= dEnd) {
      while (d > bands[b].dmax && b < bands.length - 1) b++;
      const B = bands[b];
      let h = bilinear(B.g, B.ox + sx * d / B.mpp, B.oy + sy * d / B.mpp);
      if (Number.isNaN(h)) h = 0;
      fn(Math.atan2(h - d * d * curvK - eye, d) * 180 / Math.PI, d);
      d += Math.max(B.mpp * 0.7, d * 0.0025);
    }
  };
}
async function skyline({ lng, lat, obsH, range, step = 0.25, peaks = [] }) {
  range = Math.min(range, SKY_BANDS[SKY_BANDS.length - 1][1]);
  const bands = await skyBands(lng, lat, range);
  let ground = (await elevations([[lng, lat]]))[0];
  if (Number.isNaN(ground)) ground = 0;
  const eye = ground + obsH;
  const march = marcher(bands, eye, 6);
  const N = Math.round(360 / step);
  const skyA = new Float32Array(N), skyD = new Float32Array(N);
  const offs = new Uint32Array(N + 1);
  let ev = new Float32Array(N * 40), ne = 0;
  const cls = (d) => Math.floor(Math.log(d) / Math.log(1.12));
  let lowest = Infinity;
  for (let i = 0; i < N; i++) {
    const t = i * step * Math.PI / 180, sx = Math.sin(t), sy = -Math.cos(t);
    offs[i] = ne / 2;
    let maxA = -90, lastC = -1;
    march(sx, sy, range, (a, d) => {
      if (a <= maxA) return;
      const c = cls(d);
      if (c === lastC && ne) { ev[ne - 2] = a; ev[ne - 1] = d; }
      else {
        if (ne + 2 > ev.length) { const n2 = new Float32Array(ev.length * 2); n2.set(ev); ev = n2; }
        ev[ne++] = a; ev[ne++] = d; lastC = c;
      }
      maxA = a;
    });
    skyA[i] = maxA; skyD[i] = ne ? ev[ne - 1] : 0;
    if (maxA < lowest) lowest = maxA;
  }
  offs[N] = ne / 2;
  // peaks and places: visible when they stand at or above the steepest
  // terrain angle before them along their own line of sight
  const [ox13, oy13] = lngLatToPx(lng, lat, 13), mpp13 = metersPerPx(lat, 13);
  // summit height from the band grid at the peak's distance: the highest
  // cell around the point, since OSM summits rarely sit exactly on the DEM top
  const summit = (lng2, lat2, d) => {
    const B = bands.find((b) => d <= b.dmax) || bands[bands.length - 1];
    const [px, py] = lngLatToPx(lng2, lat2, B.z), r = Math.max(1, 40 / B.mpp);
    // nearest cells, no fallback: outside the data the point is not in the model
    const cell = (x, y) => {
      const ix = Math.floor(x) - B.g.x0, iy = Math.floor(y) - B.g.y0;
      return ix < 0 || iy < 0 || ix >= B.g.W || iy >= B.g.H ? NaN : B.g.data[iy * B.g.W + ix];
    };
    if (Number.isNaN(cell(px, py))) return -Infinity;
    let h = -Infinity;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const v = cell(px + i * r, py + j * r);
      if (!Number.isNaN(v)) h = Math.max(h, v);
    }
    return h;
  };
  const curvK = (1 - REFRACTION) / (2 * EARTH);
  const res = peaks.map((p) => {
    const [px, py] = lngLatToPx(p.lng, p.lat, 13);
    const dx = px - ox13, dy = py - oy13, d = Math.hypot(dx, dy) * mpp13;
    if (d < 50 || d > range) return null;
    let h = summit(p.lng, p.lat, d);
    // past the edge of the contour data the DEM is filled in and can sit far
    // below a summit (the Hermon reads ~1,200 m); then the OSM height is better
    const inModel = h > -Infinity && !(p.ele != null && p.ele - h > 150);
    if (!inModel) h = p.ele != null ? p.ele : NaN;
    if (Number.isNaN(h)) return null;
    h += p.add || 0;
    const sx = dx / (d / mpp13), sy = dy / (d / mpp13);
    let maxA = -90;
    march(sx, sy, d - Math.max(60, d * 0.01), (a) => { if (a > maxA) maxA = a; });
    const a = Math.atan2(h - d * d * curvK - eye, d) * 180 / Math.PI;
    const az = (Math.atan2(sx, -sy) * 180 / Math.PI + 360) % 360;
    return { i: p.i, az, d, a, h, visible: a >= maxA - 0.03, inModel, clear: a - maxA };
  }).filter(Boolean);
  return { step, N, skyA, skyD, offs, ev: ev.slice(0, ne), ground, eye, range, lowest, peaks: res };
}

// ---------- RPC ----------
const handlers = {
  init: ({ template, maxzoom, maxTiles }) => { TEMPLATE = template; MAXZ = maxzoom || 13; if (maxTiles) MAX_TILES = maxTiles; return true; },
  elevations: ({ points, z }) => elevations(points, z).then(a => Array.from(a)),
  elevationsFlat: ({ ll, z }, id) => elevationsFlat(ll, z, f => postMessage({ id, progress: f })),
  point: async ({ lng, lat }) => {
    const [e] = await elevations([[lng, lat]]);
    const s = await slopeAt(lng, lat);
    return { ele: e, ...s };
  },
  profile: ({ coords, step }) => profile(coords, step),
  los: ({ a, b, hA, hB, blds }) => lineOfSight(a, b, hA, hB, blds),
  viewshed: (args) => viewshed(args),
  skyline: (args) => skyline(args),
  dominance: (args, id) => dominance(args, f => postMessage({ id, progress: f })),
};
importScripts("drainage.worker.js");   // adds the drainage handlers
importScripts("sun.worker.js");        // adds the cast-shadow handler
self.onmessage = async (ev) => {
  const { id, op, args } = ev.data;
  try {
    const result = await handlers[op](args, id);
    postMessage({ id, result });
  } catch (err) {
    postMessage({ id, error: String(err && err.message || err) });
  }
};
