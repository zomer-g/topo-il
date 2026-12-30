// Cutting layers to a rectangle, for the download of what the map shows (viewexport.js). Pure functions, no DOM;
// tests: node tests/viewcut.mjs. A box is [west, south, east, north] in degrees (any units work).

// ---------- the rectangle ----------
const RAD = Math.PI / 180;
/** Width, height (metres) and area (square km) of a box in degrees. */
export function sizeOf([w, s, e, n]) {
  const width = (e - w) * 111320 * Math.cos(((s + n) / 2) * RAD), height = (n - s) * 110900;
  return { width, height, km2: (width * height) / 1e6 };
}
export const bboxOf = (g, b = [Infinity, Infinity, -Infinity, -Infinity]) => {
  const walk = (c) => {
    if (typeof c[0] === "number") { if (c[0] < b[0]) b[0] = c[0]; if (c[1] < b[1]) b[1] = c[1]; if (c[0] > b[2]) b[2] = c[0]; if (c[1] > b[3]) b[3] = c[1]; } else for (const q of c) walk(q);
  };
  if (g.geometries) for (const q of g.geometries) bboxOf(q, b); else if (g.coordinates) walk(g.coordinates);
  return b;
};
const apart = (a, b) => a[0] > b[2] || a[2] < b[0] || a[1] > b[3] || a[3] < b[1];
const within = (a, b) => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3];
const same = (p, q) => p[0] === q[0] && p[1] === q[1];

// ---------- lines ----------
/** The parts of a line inside the box: a list of lines. A cut end lies exactly on the edge. */
export function clipLine(line, [x0, y0, x1, y1]) {
  const out = [];
  let cur = null;
  for (let k = 0; k + 1 < line.length; k++) {
    const a = line[k], b = line[k + 1], dx = b[0] - a[0], dy = b[1] - a[1];
    let t0 = 0, t1 = 1, e0 = -1, e1 = -1, ok = true;
    // Liang and Barsky: e0 and e1 say which edge cut each end
    [[-dx, a[0] - x0], [dx, x1 - a[0]], [-dy, a[1] - y0], [dy, y1 - a[1]]].forEach(([p, q], i) => {
      if (!ok) return;
      if (p === 0) { if (q < 0) ok = false; return; }
      const t = q / p;
      if (p < 0) { if (t > t1) ok = false; else if (t > t0) { t0 = t; e0 = i; } } else if (t < t0) ok = false; else if (t < t1) { t1 = t; e1 = i; }
    });
    if (!ok || (t0 === t1 && (dx || dy))) { cur = null; continue; }
    const at = (t, e) => {
      const p = [a[0] + t * dx, a[1] + t * dy];
      if (e >= 0) p[e > 1 ? 1 : 0] = [x0, x1, y0, y1][e];
      if (a.length > 2) p[2] = a[2] + t * ((b[2] ?? a[2]) - a[2]);
      return p;
    };
    const p = e0 < 0 ? a : at(t0, e0), q = e1 < 0 ? b : at(t1, e1);
    if (!cur || e0 >= 0 || !same(cur[cur.length - 1], p)) out.push((cur = [p]));
    if (!same(cur[cur.length - 1], q)) cur.push(q);
    if (e1 >= 0) cur = null;
  }
  return out.filter((l) => l.length > 1);
}

// ---------- areas ----------
/** Twice the signed area, measured from the first corner so that small shapes far from 0 keep their digits. */
const area2 = (r) => { let s = 0; const [ox, oy] = r[0]; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; s += (p[0] - ox) * (q[1] - oy) - (q[0] - ox) * (p[1] - oy); } return s; };
export const areaOf = (polys) => polys.reduce((s, rings) => s + rings.reduce((t, r, i) => t + (i ? -1 : 1) * Math.abs(area2(r)) / 2, 0), 0);
const open = (r) => (r.length > 1 && same(r[0], r[r.length - 1]) ? r.slice(0, -1) : r);
const close = (r) => [...r, r[0]];
export function inRing([x, y], r) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
  return c;
}
// Sutherland and Hodgman: right in area, but parts of one ring stay joined along the edge
function clipSH(r, [x0, y0, x1, y1]) {
  let P = r;
  for (const [i, lim, sg] of [[0, x0, 1], [0, x1, -1], [1, y0, 1], [1, y1, -1]]) {
    const Q = [], n = P.length, d = (p) => sg * (p[i] - lim);
    for (let k = 0; k < n; k++) {
      const a = P[k], b = P[(k + 1) % n], da = d(a), db = d(b);
      if (da >= 0) Q.push(a);
      if (da > 0 !== db > 0 && da !== 0 && db !== 0) { const t = da / (da - db), p = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]; p[i] = lim; Q.push(p); }
    }
    P = Q.filter((p, k) => !same(p, Q[(k + 1) % Q.length]));
    if (P.length < 3) return [];
  }
  return Math.abs(area2(P)) > 0 ? P : [];
}
/** Rings put together: outer ones counter-clockwise, each hole with the smallest outer ring round it. */
function nest(rings) {
  const outer = rings.filter((r) => area2(r) > 0).map((r) => ({ r, a: area2(r), holes: [] })), holes = rings.filter((r) => area2(r) < 0);
  for (const h of holes) {
    // a point of the hole can lie on the outer ring: most of its corners decide
    const own = outer.filter((o) => o.a >= -area2(h) && h.filter((p) => inRing(p, o.r)).length * 2 > h.length).sort((a, b) => a.a - b.a)[0];
    if (own) own.holes.push(h);
  }
  return outer.map((o) => [close(o.r), ...o.holes.map(close)]);
}
/** One polygon (rings) cut to the box: a list of polygons, separate parts apart. */
export function clipPolygon(rings, box) {
  const [x0, y0, x1, y1] = box, W = x1 - x0, H = y1 - y0;
  const turned = rings.map((r, i) => { const q = open(r); return q.length > 2 && area2(q) > 0 === (i === 0) ? q : q.slice().reverse(); }).filter((r) => r.length > 2 && area2(r) !== 0);
  if (!turned.length) return [];
  if (turned.every((r) => within(bboxOf({ coordinates: r }), box))) return [turned.map(close)];
  const sh = turned.map((r) => clipSH(r, box)).filter((r) => r.length), want = sh.reduce((s, r) => s + area2(r), 0);
  if (!sh.length || !(want > 0)) return [];
  // walk: the pieces of every ring inside the box, joined along its edge counter-clockwise (the inside is on the left)
  const pos = ([x, y]) => (y === y0 && x < x1 ? x - x0 : x === x1 && y < y1 ? W + y - y0 : y === y1 && x > x0 ? W + H + x1 - x : 2 * W + H + y1 - y), L = 2 * (W + H);
  const corners = [[0, [x0, y0]], [W, [x1, y0]], [W + H, [x1, y1]], [2 * W + H, [x0, y1]]];
  const whole = [], parts = [];
  for (const r of turned) {
    if (within(bboxOf({ coordinates: r }), box)) { whole.push(r); continue; }
    // begin outside, so that no piece is split at the ring's first corner
    const k = r.findIndex(([x, y]) => x < x0 || x > x1 || y < y0 || y > y1), q = [...r.slice(k), ...r.slice(0, k)];
    parts.push(...clipLine(close(q), box).filter((l) => !l.every((p) => p[0] === l[0][0]) || (l[0][0] !== x0 && l[0][0] !== x1)).filter((l) => !l.every((p) => p[1] === l[0][1]) || (l[0][1] !== y0 && l[0][1] !== y1)));
  }
  const out = whole.slice();
  if (!parts.length) { const r = corners.map((c) => c[1]); out.push(r); } else {
    const starts = parts.map((p, i) => [pos(p[0]), i]).sort((a, b) => a[0] - b[0]), used = new Set();
    for (let s = 0; s < parts.length; s++) {
      if (used.has(s)) continue;
      const ring = [];
      for (let i = s; !used.has(i);) {
        used.add(i);
        ring.push(...parts[i]);
        const from = pos(parts[i][parts[i].length - 1]), next = starts.find(([a]) => a >= from) || starts[0], to = next[0] >= from ? next[0] : next[0] + L;
        for (const add of [0, L]) for (const [a, c] of corners) if (a + add > from && a + add < to) ring.push(c);
        i = next[1];
      }
      const r = ring.filter((p, k) => !same(p, ring[(k + 1) % ring.length]));
      if (r.length > 2) out.push(r);
    }
  }
  const got = nest(out);
  if (Math.abs(areaOf(got) - want / 2) <= 1e-6 * (want / 2) + 1e-9 * W * H) return got;
  // corners that only touch the edge can mislead the walk: the plain cut is right in area
  return nest(sh);
}

// ---------- features ----------
/** A geometry cut to the box, or null when nothing of it is inside. */
export function clipGeometry(g, box) {
  if (!g) return null;
  if (g.type === "GeometryCollection") { const q = g.geometries.map((x) => clipGeometry(x, box)).filter(Boolean); return q.length ? { type: g.type, geometries: q } : null; }
  const b = bboxOf(g);
  if (apart(b, box)) return null;
  if (within(b, box)) return g;
  if (/Point$/.test(g.type)) {
    const q = (g.type === "Point" ? [g.coordinates] : g.coordinates).filter(([x, y]) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]);
    return q.length ? (g.type === "Point" ? g : { type: "MultiPoint", coordinates: q }) : null;
  }
  const many = /^Multi/.test(g.type), parts = many ? g.coordinates : [g.coordinates];
  const poly = /Polygon$/.test(g.type), q = parts.flatMap((p) => (poly ? clipPolygon(p, box) : clipLine(p, box)));
  if (!q.length) return null;
  const type = poly ? "Polygon" : "LineString";
  return q.length === 1 ? { type, coordinates: q[0] } : { type: "Multi" + type, coordinates: q };
}
const round = (c, d) => (typeof c[0] === "number" ? c.map((v, i) => +v.toFixed(i < 2 ? d : 2)) : c.map((q) => round(q, d)));
const rounded = (g, d) => (g.geometries ? { ...g, geometries: g.geometries.map((q) => rounded(q, d)) } : { type: g.type, coordinates: round(g.coordinates, d) });
/** Features cut to the box, 7 decimals (a centimetre). `cut` marks one that goes on outside it. */
export function cutFeatures(list, box) {
  const out = [];
  for (const f of list) {
    const g = f && f.geometry && clipGeometry(f.geometry, box);
    if (g) out.push({ type: "Feature", ...(f.id != null && { id: f.id }), properties: { ...f.properties, ...(g !== f.geometry && !/Point$/.test(g.type) && { cut: true }) }, geometry: rounded(g, 7) });
  }
  return out;
}

// ---------- features from map tiles ----------
// Tiles split a feature at their edges and repeat a margin of it. Coordinates are global tile units (mvt.js: 4096 a tile),
// so each tile's part is first cut to the tile, then the parts of one feature are joined at the edges.
const E = 4096, NEAR = 3;                        // units: the same crossing in two tiles may be rounded apart
export const tileBox = (x, y) => [x * E, y * E, (x + 1) * E, (y + 1) * E];
export const unitToLL = ([gx, gy], z) => { const n = E * 2 ** z; return [(gx / n) * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / n))) / RAD]; };

/** Lines of one feature, from several tiles: joined where their ends meet at a tile's edge. */
export function joinLines(lines) {
  const on = (v) => Math.abs(v - Math.round(v / E) * E) < 1e-6, edge = (p) => on(p[0]) || on(p[1]), cell = (v) => Math.floor(v / NEAR);
  const L = lines.map((l) => l.slice()), at = new Map(), gone = new Set();
  const end = (i, s) => (s ? L[i][L[i].length - 1] : L[i][0]), key = (x, y) => x + "," + y;
  const put = (i) => { for (const s of [0, 1]) { const p = end(i, s); if (edge(p)) { const k = key(cell(p[0]), cell(p[1])); at.has(k) ? at.get(k).push([i, s]) : at.set(k, [[i, s]]); } } };
  const find = (p, not) => {
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++)
      for (const [i, s] of at.get(key(cell(p[0]) + a, cell(p[1]) + b)) || []) if (i !== not && !gone.has(i) && Math.hypot(end(i, s)[0] - p[0], end(i, s)[1] - p[1]) <= NEAR) return [i, s];
    return null;
  };
  L.forEach((_, i) => put(i));
  for (let i = 0; i < L.length; i++) {
    if (gone.has(i)) continue;
    for (const side of [1, 0]) for (;;) {
      const p = end(i, side);
      if (!edge(p)) break;
      const hit = find(p, i);
      if (!hit) break;
      const [j, s] = hit;
      gone.add(j);
      // the other line turned so that it begins (side 1) or ends (side 0) at the meeting point
      const o = s === (side ? 0 : 1) ? L[j] : L[j].slice().reverse();
      L[i] = side ? [...L[i], ...o.slice(1)] : [...o.slice(0, -1), ...L[i]];
    }
    put(i);
  }
  return L.filter((_, i) => !gone.has(i));
}

/** Areas of one feature, each already cut to its tile: the shared tile edges are taken out. A part that cannot be joined stays apart. */
export function joinPolygons(all) {
  // only parts that reach a tile's edge can have a neighbour
  const polys = [], whole = [];
  for (const p of all) (p[0].some((q) => line(q[0]) != null || line(q[1]) != null) ? polys : whole).push(p);
  if (polys.length < 2) return all;
  return [...whole, ...joined(polys)];
}
const line = (v) => (Math.abs(v - Math.round(v / E) * E) < 1e-6 ? Math.round(v / E) * E : null);
function joined(polys) {
  const want = areaOf(polys), rings = polys.flatMap((rs) => rs.map((r, i) => { const q = open(r); return area2(q) > 0 === (i === 0) ? q : q.slice().reverse(); }));
  // corners on the same tile edge that are almost at one place become one place
  const marks = new Map();                       // "x4096" or "y8192" -> places along it
  const mark = (k, v) => { const l = marks.get(k) || marks.set(k, []).get(k), m = l.find((q) => Math.abs(q - v) <= NEAR); if (m != null) return m; l.push(v); return v; };
  const snap = (p) => {
    const X = line(p[0]), Y = line(p[1]);
    if (X != null && Y != null) { mark("x" + X, Y); mark("y" + Y, X); return [X, Y]; }
    return X != null ? [X, mark("x" + X, p[1])] : Y != null ? [mark("y" + Y, p[0]), Y] : p;
  };
  // tile corners first, so that others are drawn to them
  for (const r of rings) for (const p of r) if (line(p[0]) != null && line(p[1]) != null) snap(p);
  const S = rings.map((r) => r.map(snap).filter((p, i, a) => !same(p, a[(i + 1) % a.length]))).filter((r) => r.length > 2);
  const edges = new Map(), key = (p) => p[0] + "," + p[1];
  const add = (a, b) => {
    const k = key(a) + "|" + key(b), o = key(b) + "|" + key(a), n = edges.get(o);
    if (n) { n.length > 1 ? n.pop() : edges.delete(o); return; }
    edges.has(k) ? edges.get(k).push([a, b]) : edges.set(k, [[a, b]]);
  };
  for (const r of S) r.forEach((a, i) => {
    const b = r[(i + 1) % r.length], v = a[0] === b[0] && line(a[0]) != null ? 0 : a[1] === b[1] && line(a[1]) != null ? 1 : -1;
    if (v < 0) return add(a, b);
    // along a tile edge: split at every corner the neighbours have there
    const w = 1 - v, lo = Math.min(a[w], b[w]), hi = Math.max(a[w], b[w]), stops = (marks.get((v ? "y" : "x") + a[v]) || []).filter((q) => q > lo && q < hi).sort((p, q) => (p - q) * (b[w] - a[w]));
    let from = a;
    for (const q of stops) { const p = v ? [q, a[1]] : [a[0], q]; add(from, p); from = p; }
    add(from, b);
  });
  const out = new Map();
  for (const l of edges.values()) for (const e of l) { const k = key(e[0]); out.has(k) ? out.get(k).push(e) : out.set(k, [e]); }
  const loops = [];
  for (const [k, l] of out) while (l.length) {
    const ring = [];
    let e = l.pop(), ok = true;
    for (;;) {
      ring.push(e[0]);
      if (key(e[1]) === k) break;
      const next = out.get(key(e[1]));
      if (!next || !next.length) { ok = false; break; }
      // where rings touch, the sharpest left turn keeps them apart
      const back = Math.atan2(e[0][1] - e[1][1], e[0][0] - e[1][0]);
      let best = 0, turn = -1;
      next.forEach((q, i) => { let t = back - Math.atan2(q[1][1] - q[0][1], q[1][0] - q[0][0]); while (t <= 1e-12) t += 2 * Math.PI; if (turn < 0 || t < turn) { turn = t; best = i; } });
      e = next.splice(best, 1)[0];
    }
    if (!ok) return polys;
    // corners that only marked a tile edge go
    const r = ring.filter((p, i) => { const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length]; return !((a[0] === p[0] && p[0] === b[0] && line(p[0]) != null) || (a[1] === p[1] && p[1] === b[1] && line(p[1]) != null)); });
    if (r.length > 2) loops.push(r);
  }
  const got = nest(loops);
  return Math.abs(areaOf(got) - want) <= 0.02 * want + 50 ? got : polys;
}
/** Decoded tiles to whole features: [{ x, y, feats: [{ id?, props, lines | polys }] }] at zoom z -> GeoJSON features.
 *  sameOf(props, id) names a feature across tiles. */
export function fromTiles(tiles, z, sameOf) {
  const by = new Map();
  for (const { x, y, feats } of tiles) {
    const box = tileBox(x, y);
    for (const f of feats) {
      const kind = f.lines ? "l" : "p", k = kind + sameOf(f.props, f.id);
      let o = by.get(k);
      if (!o) by.set(k, (o = { id: f.id, props: f.props, kind, parts: [] }));
      if (kind === "l") for (const l of f.lines) o.parts.push(...clipLine(l, box));
      else for (const p of f.polys) o.parts.push(...clipPolygon(p, box));
    }
  }
  const ll = (p) => unitToLL(p, z), out = [];
  for (const o of by.values()) {
    if (!o.parts.length) continue;
    const parts = o.kind === "l" ? joinLines(o.parts).map((l) => l.map(ll)) : joinPolygons(o.parts).map((rs) => rs.map((r) => r.map(ll).reverse()));
    const type = o.kind === "l" ? "LineString" : "Polygon";
    out.push({ type: "Feature", ...(o.id != null && { id: o.id }), properties: o.props, geometry: parts.length === 1 ? { type, coordinates: parts[0] } : { type: "Multi" + type, coordinates: parts } });
  }
  return out;
}
/** The tiles that cover a box in degrees at zoom z. */
export function tilesOf([w, s, e, n], z) {
  const N = 2 ** z, X = (v) => Math.floor(((v + 180) / 360) * N), Y = (v) => Math.floor(((1 - Math.asinh(Math.tan(v * RAD)) / Math.PI) / 2) * N), out = [];
  for (let x = X(w); x <= X(e); x++) for (let y = Y(n); y <= Y(s); y++) out.push([x, y]);
  return out;
}

// ---------- contour lines ----------
const R = 6378137;
export const toMerc = ([lng, lat]) => [lng * RAD * R, Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)) * R];
export const fromMerc = ([x, y]) => [x / R / RAD, (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) / RAD];
/** The interval the map draws at a zoom (the thresholds of main.js: { zoom: [interval, index] }). */
export function intervalAt(thresholds, zoom) {
  const z = Object.keys(thresholds).map(Number).sort((a, b) => b - a).find((k) => k <= Math.floor(zoom + 1e-6));
  return z == null ? null : thresholds[z];
}
/** A grid of points over the box, one cell beyond it, for meshexport.js contours(): Web Mercator metres, `cell` metres on the ground. */
export function contourGrid(box, cell) {
  const c = cell / Math.cos(((box[1] + box[3]) / 2) * RAD), [x0, y0] = toMerc([box[0], box[1]]), [x1, y1] = toMerc([box[2], box[3]]);
  const nx = Math.ceil((x1 - x0) / c) + 1, ny = Math.ceil((y1 - y0) / c) + 1, ll = new Float64Array(nx * ny * 2);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const p = fromMerc([x0 + i * c, y0 + j * c]), k = 2 * (j * nx + i); ll[k] = p[0]; ll[k + 1] = p[1]; }
  return { g: { cell: c, x0, y0, nx, ny, cells: new Uint8Array((nx - 1) * (ny - 1)).fill(1) }, ll };
}
/** Marching-squares lines to features: cut to the box, the height in `ele`, the thicker lines of the map marked. */
export function contourFeatures(lines, box, [, index]) {
  const out = [];
  for (const l of lines) {
    const pts = (l.closed ? [...l.pts, l.pts[0]] : l.pts).map(fromMerc);
    for (const c of clipLine(pts, box)) out.push({ type: "Feature", properties: { ele: l.level, index: l.level % index === 0 }, geometry: { type: "LineString", coordinates: round(c, 7) } });
  }
  return out;
}

// ---------- limits and the file ----------
/** Why a layer cannot be cut now, in Hebrew, or "" : lim { km2, minz }, what { km2, zoom }. */
export function overLimit(lim, { km2, zoom }) {
  if (lim.km2 && km2 > lim.km2) return `השטח גדול מדי לשכבה הזאת (${num(km2)} קמ"ר, עד ${num(lim.km2)}). קרבו את המפה.`;
  if (lim.minz && zoom < lim.minz) return "השכבה לא מוצגת בזום הזה. קרבו את המפה.";
  return "";
}
export const num = (v) => v.toLocaleString("he-IL", { maximumFractionDigits: v < 10 ? 1 : 0 });
/** Tags out, entities back: credits are written for the page. */
export const plain = (s) => String(s ?? "").replace(/<[^>]*>/g, "").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
/** The GeoJSON text of one layer: where it came from, when, which rectangle, and how it was cut. */
export function fileText({ name, credit, licence, notes = [], how, features }, { box, date, page }) {
  const head = { type: "FeatureCollection", name, source: plain(credit), ...(licence && { licence }), downloaded: date, downloaded_from: page, rectangle: box.map((v) => +v.toFixed(6)), rectangle_order: "west, south, east, north (WGS84)", cutting: how, notes: notes.map(plain).filter(Boolean) };
  // a feature a line: easy on the browser's memory, and on whoever opens the file as text
  return [JSON.stringify(head).slice(0, -1) + ',"features":[\n', ...features.map((f, i) => (i ? ",\n" : "") + JSON.stringify(f)), "\n]}\n"];
}

// ---------- several files in one zip ----------
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
/** files: [{ name (Latin or Hebrew), parts: Blob parts }] -> Blob parts of a zip, packed by the browser itself. */
export async function zip(files, when = new Date()) {
  const out = [], dir = [], enc = new TextEncoder();
  const stamp = [(when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1), ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate()];
  let at = 0, size = 0;
  const head = (sig, n) => { const b = new Uint8Array(n), v = new DataView(b.buffer); v.setUint32(0, sig, true); return [b, v]; };
  for (const f of files) {
    const raw = new Uint8Array(await new Blob(f.parts).arrayBuffer()), name = enc.encode(f.name);
    let crc = 0xffffffff;
    for (let i = 0; i < raw.length; i++) crc = CRC[(crc ^ raw[i]) & 255] ^ (crc >>> 8);
    const data = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
    // version, UTF-8 names, deflate, time, date, checksum, sizes, length of the name
    const common = (v, o) => { [[20, 2], [0x800, 2], [8, 2], [stamp[0], 2], [stamp[1], 2], [~crc >>> 0, 4], [data.length, 4], [raw.length, 4], [name.length, 2]].forEach(([x, n]) => { n === 2 ? v.setUint16(o, x, true) : v.setUint32(o, x, true); o += n; }); };
    const [l, lv] = head(0x04034b50, 30), [c, cv] = head(0x02014b50, 46);
    common(lv, 4); cv.setUint16(4, 20, true); common(cv, 6); cv.setUint32(42, at, true);
    out.push(l, name, data); dir.push(c, name);
    at += 30 + name.length + data.length; size += 46 + name.length;
  }
  const [e, ev] = head(0x06054b50, 22);
  ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, size, true); ev.setUint32(16, at, true);
  return [...out, ...dir, e];
}
