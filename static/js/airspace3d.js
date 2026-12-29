// Airspace limits as bodies in the air: the geometry, the drawing and the picking for aviation.js.
//
// Why not fill-extrusion: with the terrain on, MapLibre (5.24.1, checked) lifts a whole feature by the ground at its
// middle, cuts heights below 0 to 0 and does not exaggerate heights as it does the ground. A ceiling "above the sea"
// would hang too high by the ground's height, and LLD42's (-530 ft, by the Dead Sea) would be lost.
//
// Here every height is above the sea and is multiplied by the terrain's exaggeration, exactly as the ground is, so a
// ceiling stays level and meets the hills where it really does. A floor "on the ground" needs no heights at all: the
// walls go down under the lowest ground (SINK) and the terrain, which is drawn first, hides what is below it.
//
// A ceiling "above the ground" follows it: shell() lays a grid over the area, asks for the ground's height at the grid's
// corners and draws the ceiling that much higher.
//
// A plan's height limits (planes()) are sheets, level or sloping, at the heights the plan gives and no other; a faint
// curtain hangs from the edge of a sloping one to the ground, so that its height is seen.
//
// limits(), body(), shell() and planes() are pure, for tests/airspace.mjs.

export const SINK = -600;        // metres: under the Dead Sea's shore (about -435)
export const OPEN_TOP = 14000;   // where the walls of an area with no ceiling fade out: a drawing height, never shown as a limit
export const FLAT_AT = 25;       // degrees of tilt up to which only the footprints are drawn; the bodies come in over the next 10
const R = 6371008.8, RAD = Math.PI / 180;

/** The heights to draw, in metres above the sea, or null when the area stays flat.
 *  {lo, floor: draw a floor, hi, roof: draw a ceiling, above: hi is metres above the ground, for shell()}.
 *  No limit is guessed: with one missing the answer is null. */
export function limits(p) {
  const num = (v) => typeof v === "number" && Number.isFinite(v);
  let lo, floor = false, hi, roof = true;
  if (p.lower_ref === "surface" || (p.lower_ref === "ground" && p.lower_m === 0)) lo = SINK;
  else if (p.lower_ref === "amsl" && num(p.lower_m)) { lo = p.lower_m; floor = lo !== 0; }   // at 0 it would flicker in the sea's face
  else return null;
  if (p.upper_ref === "unlimited") { hi = OPEN_TOP; roof = false; }
  else if (p.upper_ref === "ground" && num(p.upper_m) && p.upper_m > 0 && !floor && lo === SINK) return { lo, floor, hi: p.upper_m, roof, above: true };
  else if ((p.upper_ref === "amsl" || p.upper_ref === "pressure") && num(p.upper_m)) hi = p.upper_m;
  else return null;
  return hi > lo ? { lo, floor, hi, roof } : null;
}

// MapLibre's own Earth radius (R), so that a metre here is its metre
const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2));
function frame(g) {
  const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  let w = 180, s = 90, e = -180, n = -90;
  for (const [x, y] of polys.flat(2)) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  const at = [(w + e) / 2, (s + n) / 2], k = Math.cos(at[1] * RAD), y0 = mercY(at[1]);
  return { polys, at, local: ([lng, lat]) => [(lng - at[0]) * RAD * R * k, (mercY(lat) - y0) * R * k] };
}
/** Whether a [lng, lat] lies in a feature's area; holes do not count. */
export function inside(f, [x, y]) {
  const g = f.geometry;
  return (g.type === "Polygon" ? [g.coordinates] : g.coordinates).some((poly) => {
    let k = false;
    for (const r of poly) for (let i = 0, o = r.length - 1; i < r.length; o = i++) if ((r[i][1] > y) !== (r[o][1] > y) && x < ((r[o][0] - r[i][0]) * (y - r[i][1])) / (r[o][1] - r[i][1]) + r[i][0]) k = !k;
    return k;
  });
}
/** Where an area's name goes: the point farthest from every outline, of those that are in it and in none of the areas
 *  `over` it (smaller areas drawn on top). A ring's middle, or a point under a smaller area, would name the wrong one. */
export function ownPoint(f, over = []) {
  const rings = (x) => (x.geometry.type === "Polygon" ? [x.geometry.coordinates] : x.geometry.coordinates).flat();
  const all = [f, ...over].flatMap(rings), xy = rings(f).flat(), N = 48;
  const x0 = Math.min(...xy.map((p) => p[0])), x1 = Math.max(...xy.map((p) => p[0])), y0 = Math.min(...xy.map((p) => p[1])), y1 = Math.max(...xy.map((p) => p[1]));
  const k = Math.cos((y0 + y1) / 2 * Math.PI / 180);
  const far = ([x, y]) => { let d = Infinity; for (const r of all) for (let i = 1; i < r.length; i++) {
    const ax = (r[i - 1][0] - x) * k, ay = r[i - 1][1] - y, bx = (r[i][0] - r[i - 1][0]) * k, by = r[i][1] - r[i - 1][1], t = Math.max(0, Math.min(1, -(ax * bx + ay * by) / (bx * bx + by * by || 1)));
    d = Math.min(d, Math.hypot(ax + t * bx, ay + t * by)); } return d; };
  let best = null, top = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const p = [x0 + (x1 - x0) * (i + .5) / N, y0 + (y1 - y0) * (j + .5) / N];
    if (!inside(f, p) || over.some((o) => inside(o, p))) continue;
    const d = far(p);
    if (d > top) { top = d; best = p; }
  }
  return best || [(x0 + x1) / 2, (y0 + y1) / 2];
}
const clean = (poly, local) => poly.map((r) => {
  const q = r.map(local).filter((p, i, a) => !i || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > .5);
  if (q.length > 1 && Math.hypot(q[0][0] - q.at(-1)[0], q[0][1] - q.at(-1)[1]) <= .5) q.pop();
  return q;
}).filter((r) => r.length > 2);
const turned = (o, a, b) => Math.abs(Math.atan2((a[0] - o[0]) * (b[1] - a[1]) - (a[1] - o[1]) * (b[0] - a[0]), (a[0] - o[0]) * (b[0] - a[0]) + (a[1] - o[1]) * (b[1] - a[1])));
/** A feature's body: T, triangles of [x, y, z, shade, fade]; E, edges of [x, y, z, along, fade]. x east and y north in
 *  Mercator metres from `at`, scaled to true metres there; z in metres above the sea. `tri(rings)` cuts a polygon to triangles. */
export function body(f, tri) {
  const L = limits(f.properties), g = f.geometry;
  if (!L || L.above || !g || !/Polygon$/.test(g.type)) return null;
  const { at, local, polys } = frame(g);
  const T = [], E = [], fade = L.roof ? 0 : 1;
  const v = (out, p, z, a) => out.push(p[0], p[1], z, a, fade && z === L.hi ? 0 : 1);
  for (const poly of polys) {
    const rings = clean(poly, local);
    if (!rings.length) continue;
    if (L.roof || L.floor) {
      const cut = tri(rings);
      for (const [yes, z, shade] of [[L.roof, L.hi, 1], [L.floor, L.lo, .5]]) if (yes) for (const t of cut) for (const p of t) v(T, p, z, shade);
    }
    for (const r of rings) {
      let run = 0, post = 0;
      // a body that floats: faint posts from its floor to the ground, about eight a ring, so that it does not read as standing
      const step = L.floor ? r.reduce((s, a, i) => { const b = r[(i + 1) % r.length]; return s + Math.hypot(b[0] - a[0], b[1] - a[1]); }, 0) / 8 : Infinity;
      r.forEach((a, i) => {
        if (run >= post) { post = run + step; if (L.floor) E.push(a[0], a[1], L.lo, 0, .4, a[0], a[1], SINK, 0, .4); }
        const b = r[(i + 1) % r.length], o = r[(i + r.length - 1) % r.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const shade = .8 + .2 * Math.abs((b[0] - a[0]) / len);   // walls to the north and south a little lighter
        for (const [p, z] of [[a, L.lo], [b, L.lo], [b, L.hi], [a, L.lo], [b, L.hi], [a, L.hi]]) v(T, p, z, shade);
        if (L.roof) { v(E, a, L.hi, run); v(E, b, L.hi, run + len); }
        if (L.floor) { v(E, a, L.lo, run); v(E, b, L.lo, run + len); }
        run += len;
        // an upright line at real corners only, not at every step of a circle
        if (turned(o, a, b) > .35) { v(E, a, L.lo, 0); v(E, a, L.hi, L.hi - L.lo); }
      });
    }
  }
  return T.length ? { at, ...L, T: new Float32Array(T), E: new Float32Array(E) } : null;
}

/** The surfaces of an airport's building limits, in the order of `features`: { at, T, E, hi, lo, ends } or null.
 *  A record gives two heights above the sea: base_m where the surface begins and edge_m where it ends. Where that is comes
 *  from the plan's own shapes: a ring round a hole begins at the hole; the others begin at the side on the runway strip, the
 *  record with no heights, or on the plane that ends at the height where they begin (an approach in sections), and rise to
 *  all the rest of their outline. A shape that does not say stays null, and flat.
 *  T is the surface (its first `sheet` numbers) and then the curtain; E also has a line every STEP metres of height, and
 *  faint posts to the ground. */
export const STEP = 10;
export function planes(features, tri) {
  const num = (v) => typeof v === "number" && Number.isFinite(v), area = (f) => /Polygon$/.test(f.geometry.type);
  const strips = features.filter((f) => area(f) && !num(f.properties.base_m) && !num(f.properties.edge_m));
  const zs = features.flatMap((f) => [f.properties.base_m, f.properties.edge_m]).filter(num), z0 = Math.min(...zs), z1 = Math.max(...zs);
  return features.map((f) => {
    const { base_m: lo, edge_m: hi } = f.properties;
    if (!area(f) || !num(lo) || !num(hi) || hi < lo) return null;
    const { at, local, polys } = frame(f.geometry);
    const under = features.filter((o) => strips.includes(o) || (area(o) && o.properties.edge_m === lo && o.properties.base_m < lo)).flatMap((o) => frame(o.geometry).polys.flat().map((r) => r.map(local)));
    const from = (p) => Math.min(...under.flatMap((r) => r.slice(1).map((b, i) => { const a = r[i], u = b[0] - a[0], v = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * u + (p[1] - a[1]) * v) / (u * u + v * v || 1))); return Math.hypot(a[0] + t * u - p[0], a[1] + t * v - p[1]); })));
    const T = [], E = [], C = [], shade = (z) => (z1 > z0 ? .4 + .6 * (z - z0) / (z1 - z0) : 1);
    let ends = null;
    for (const poly of polys) {
      const rings = clean(poly, local);
      if (!rings.length) continue;
      let tris, zOf;
      if (hi === lo) { tris = tri(rings); zOf = () => lo; }
      else if (rings.length === 2) { tris = band(rings[1], rings[0]); const low = new Set(rings[1]); zOf = (p) => (low.has(p) ? lo : hi); }
      else {
        const r = rings[0], n = r.length, d = r.map(from), o = [...d].sort((p, q) => p - q), s = d.findIndex((x, i) => x <= o[1] && d[(i + 1) % n] <= o[1]);
        // two neighbouring corners clearly nearest: a sheet at 1:50,000 leaves up to 150 m between a strip and its approach
        if (rings.length > 1 || !(o[1] < 200 && o[2] > 5 * Math.max(5, o[1])) || s < 0) return null;
        // a fan from each end of the strip, so that no triangle lies flat along the high edge
        const a = r[s], b = r[(s + 1) % n], rest = Array.from({ length: n - 2 }, (_, i) => r[(s + 2 + i) % n]), far = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
        let m = rest.findIndex((p) => far(p, a) < far(p, b)); if (m < 0) m = rest.length - 1;
        tris = [[a, b, rest[m]]];
        for (let i = 1; i <= m; i++) tris.push([b, rest[i - 1], rest[i]]);
        for (let i = m + 1; i < rest.length; i++) tris.push([a, rest[i - 1], rest[i]]);
        zOf = (p) => (p === a || p === b ? lo : hi);
      }
      for (const t of tris) {
        const h = t.map(zOf);
        t.forEach((p, i) => T.push(p[0], p[1], h[i], shade(h[i]), 1));
        for (let z = Math.floor(Math.min(...h) / STEP + 1) * STEP; z < Math.max(...h); z += STEP) {
          const c = [];
          for (let i = 0; i < 3; i++) { const j = (i + 1) % 3, k = (z - h[i]) / (h[j] - h[i]); if ((h[i] < z) !== (h[j] < z)) c.push([t[i][0] + k * (t[j][0] - t[i][0]), t[i][1] + k * (t[j][1] - t[i][1])]); }
          if (c.length === 2) for (const p of c) E.push(p[0], p[1], z, 0, .45);
        }
      }
      for (const r of rings) {
        const step = r.reduce((s, a, i) => { const b = r[(i + 1) % r.length]; return s + Math.hypot(b[0] - a[0], b[1] - a[1]); }, 0) / 8;
        let run = 0, post = 0;
        r.forEach((a, i) => {
          const b = r[(i + 1) % r.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]), za = zOf(a), zb = zOf(b);
          if (run >= post) { post = run + step; E.push(a[0], a[1], za, 0, .35, a[0], a[1], SINK, 0, .35); }
          E.push(a[0], a[1], za, run, 1, b[0], b[1], zb, run + len, 1);
          if (hi > lo && r === rings[0]) for (const [p, z] of [[a, SINK], [b, SINK], [b, zb], [a, SINK], [b, zb], [a, za]]) C.push(p[0], p[1], z, .75, .4);
          run += len;
        });
      }
      const all = rings.flat(), mid = (z) => { const q = all.filter((p) => zOf(p) === z); return [...q[q.length >> 1], z]; };
      ends ||= hi === lo ? { hi: mid(hi) } : { hi: mid(hi), lo: mid(lo) };
    }
    return T.length ? { at, lo, hi, floor: true, roof: true, sheet: T.length, ends, T: new Float32Array(T.concat(C)), E: new Float32Array(E) } : null;
  });
}
/** Triangles between two closed rings, one round the other, always across the shorter side. */
function band(a, b) {
  const ccw = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) > 0, d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  if (ccw(a) !== ccw(b)) b = [...b].reverse();
  const s = b.reduce((m, p, i) => (d(p, a[0]) < d(b[m], a[0]) ? i : m), 0), out = [];
  b = [...b.slice(s), ...b.slice(0, s)];
  const A = (i) => a[i % a.length], B = (j) => b[j % b.length];
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (j >= b.length || (i < a.length && d(A(i + 1), B(j)) < d(A(i), B(j + 1)))) { out.push([A(i), B(j), A(i + 1)]); i++; }
    else { out.push([A(i), B(j), B(j + 1)]); j++; }
  }
  return out;
}

/** The body of an area whose ceiling is so many metres above the ground. shell(f) gives { ll, make }: ll, a flat
 *  [lng, lat, ...] of the grid's corners, and make(heights), the body. Unknown heights (NaN) are water, which lies as
 *  low as its lowest shore; with no shore either, `sea`. P holds the walls alone, for pick(). */
export function shell(f) {
  const L = limits(f.properties), g = f.geometry;
  if (!L || !L.above || !g || !/Polygon$/.test(g.type)) return null;
  const { at, local, polys } = frame(g), ll = [], grids = [];
  for (const poly of polys) {
    const rings = clean(poly, local);
    if (!rings.length) continue;
    const xs = rings[0].map((p) => p[0]), ys = rings[0].map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
    const c = Math.min(200, Math.max(60, Math.sqrt((w * h) / 3000))), nx = Math.floor(w / c) + 1, ny = Math.floor(h / c) + 1, base = ll.length / 2;
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) ll.push(...toLngLat({ at }, [x0 + i * c, y0 + j * c]));
    grids.push({ rings, x0, y0, c, nx, ny, base });
  }
  return grids.length ? { ll, make: (H, sea = 0) => drape({ at, ...L }, grids, H, sea) } : null;
}
function drape(b, grids, H, sea) {
  const T = [], E = [], P = [];
  for (const { rings, x0, y0, c, nx, ny, base } of grids) {
    const W = nx + 1, N = W * (ny + 1), z = Float32Array.from(H.slice(base, base + N));
    // water: each lake or stretch of sea as low as the lowest ground beside it
    const seen = new Uint8Array(N);
    for (let s = 0; s < N; s++) if (Number.isNaN(z[s]) && !seen[s]) {
      const lake = [s]; let low = Infinity; seen[s] = 1;
      for (let q = 0; q < lake.length; q++) { const n = lake[q], i = n % W;
        for (const m of [i ? n - 1 : -1, i < nx ? n + 1 : -1, n - W, n + W]) if (m >= 0 && m < N) { if (!Number.isNaN(z[m]) && !seen[m]) low = Math.min(low, z[m]); else if (!seen[m]) { seen[m] = 1; lake.push(m); } } }
      for (const n of lake) z[n] = low < Infinity ? low : sea;
    }
    const cellOf = (x, y) => [Math.min(nx - 1, Math.max(0, Math.floor((x - x0) / c))), Math.min(ny - 1, Math.max(0, Math.floor((y - y0) / c)))];
    const top = (p, i, j) => { const u = (p[0] - x0) / c - i, v = (p[1] - y0) / c - j, n = j * W + i;   // straight along a cell's sides, so cells meet
      return z[n] * (1 - u) * (1 - v) + z[n + 1] * u * (1 - v) + z[n + W] * (1 - u) * v + z[n + W + 1] * u * v + b.hi; };
    const inside = (x, y) => { let k = false; for (const r of rings) for (let i = 0, o = r.length - 1; i < r.length; o = i++) if ((r[i][1] > y) !== (r[o][1] > y) && x < ((r[o][0] - r[i][0]) * (y - r[i][1])) / (r[o][1] - r[i][1]) + r[i][0]) k = !k; return k; };
    // the outline, cut at the grid's lines: walls, and what each cell has of it
    const cut = new Map();
    for (const r of rings) {
      let run = 0, post = -Infinity;
      r.forEach((a, n) => {
        const d = r[(n + 1) % r.length], o = r[(n + r.length - 1) % r.length], len = Math.hypot(d[0] - a[0], d[1] - a[1]), t = [0, 1], shade = .8 + .2 * Math.abs((d[0] - a[0]) / len);
        for (const [k, s0] of [[0, x0], [1, y0]]) { const p = (a[k] - s0) / c, q = (d[k] - s0) / c; for (let m = Math.ceil(Math.min(p, q)); m <= Math.max(p, q); m++) if (p !== q) t.push((m - p) / (q - p)); }
        t.sort((x, y) => x - y);
        let was = null;
        for (let m = 1; m < t.length; m++) {
          if (t[m] - t[m - 1] < 1e-9) continue;
          const p = [a[0] + (d[0] - a[0]) * t[m - 1], a[1] + (d[1] - a[1]) * t[m - 1]], q = [a[0] + (d[0] - a[0]) * t[m], a[1] + (d[1] - a[1]) * t[m]];
          const [i, j] = cellOf((p[0] + q[0]) / 2, (p[1] + q[1]) / 2), key = j * nx + i;
          if (!cut.has(key)) cut.set(key, []);
          cut.get(key).push([p, q]);
          const hp = top(p, i, j), hq = top(q, i, j);
          for (const [e, y] of [[p, b.lo], [q, b.lo], [q, hq], [p, b.lo], [q, hq], [p, hp]]) P.push(e[0], e[1], y, shade, 1);
          E.push(p[0], p[1], hp, run + len * t[m - 1], 1, q[0], q[1], hq, run + len * t[m], 1);
          if (was === null) was = hp;
        }
        // these outlines are ragged: an upright only at a sharp corner, and not one beside the other
        if (was !== null && turned(o, a, d) > .7 && run - post > 300) { post = run; E.push(a[0], a[1], b.lo, 0, 1, a[0], a[1], was, was - b.lo, 1); }
        run += len;
      });
    }
    // the ceiling: whole cells inside, and the cells the outline crosses in upright slices
    for (let j = 0; j < ny; j++) {
      const ym = y0 + (j + .5) * c, xs = [];
      for (const r of rings) for (let i = 0, o = r.length - 1; i < r.length; o = i++) if ((r[i][1] > ym) !== (r[o][1] > ym)) xs.push(((r[o][0] - r[i][0]) * (ym - r[i][1])) / (r[o][1] - r[i][1]) + r[i][0]);
      xs.sort((p, q) => p - q);
      let k = 0;
      for (let i = 0; i < nx; i++) {
        const xa = x0 + i * c, ya = y0 + j * c, own = cut.get(j * nx + i), quad = (...p) => { const v = p.map((q) => [q[0], q[1], top(q, i, j), 1, 1]); for (const m of [0, 1, 2, 0, 2, 3]) T.push(...v[m]); };
        while (k < xs.length && xs[k] < xa + c / 2) k++;
        if (!own) { if (k % 2) quad([xa, ya], [xa + c, ya], [xa + c, ya + c], [xa, ya + c]); continue; }
        const br = [xa, xa + c, ...own.flat().map((p) => p[0])].sort((p, q) => p - q);
        for (let m = 1; m < br.length; m++) {
          const p = br[m - 1], q = br[m];
          if (q - p < 1e-4) continue;
          const lines = own.map(([u, v]) => (u[0] < v[0] ? [u, v] : [v, u])).filter(([u, v]) => u[0] <= p + 1e-5 && v[0] >= q - 1e-5)
            .map(([u, v]) => { const s = (v[1] - u[1]) / (v[0] - u[0]); return [u[1] + s * (p - u[0]), u[1] + s * (q - u[0])]; }).sort((u, v) => u[0] + u[1] - v[0] - v[1]);
          const lv = [[ya, ya], ...lines, [ya + c, ya + c]]; let wide = 0, best = -1;
          for (let s = 0; s + 1 < lv.length; s++) { const d = lv[s + 1][0] + lv[s + 1][1] - lv[s][0] - lv[s][1]; if (d > best) { best = d; wide = s; } }
          const yes = inside((p + q) / 2, (lv[wide][0] + lv[wide][1] + lv[wide + 1][0] + lv[wide + 1][1]) / 4);
          for (let s = 0; s + 1 < lv.length; s++) if (((s - wide) % 2 === 0) === yes) quad([p, lv[s][0]], [q, lv[s][1]], [q, lv[s + 1][1]], [p, lv[s + 1][0]]);
        }
      }
    }
  }
  const roof = T.length, all = new Float32Array(roof + P.length);
  all.set(T); all.set(P, roof);
  return { ...b, T: all, P: all.subarray(roof), E: new Float32Array(E) };
}

const VS = `attribute vec3 a_pos; attribute vec2 a_ex; uniform mat4 u_mvp; varying vec2 v_ex;
void main(){ v_ex = a_ex; gl_Position = u_mvp * vec4(a_pos, 1.); }`;
// colours leave multiplied by their alpha, as MapLibre blends; u_line: x 1 for edges, y the dash in metres (0 none)
const FS = `precision highp float; varying vec2 v_ex; uniform vec4 u_col; uniform vec2 u_line;
void main(){ if (u_line.y > 0. && mod(v_ex.x, u_line.y) > u_line.y * .55) discard;
  float a = u_col.a * v_ex.y; gl_FragColor = vec4(u_col.rgb * mix(v_ex.x, 1., u_line.x) * a, a); }`;
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

/** The map layer. `list()` gives the bodies to draw: { ...body(), color, alpha, op, sel, dashed, f }; after() runs once they are drawn. */
export function layer(map, id, list, after = () => {}) {
  let gl, pr, a, u;
  return {
    id, type: "custom", renderingMode: "3d",
    onAdd(m, g) {
      gl = g; pr = gl.createProgram();
      for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); gl.attachShader(pr, h); }
      gl.linkProgram(pr);
      a = ["a_pos", "a_ex"].map((n) => gl.getAttribLocation(pr, n));
      u = Object.fromEntries(["u_mvp", "u_col", "u_line"].map((n) => [n, gl.getUniformLocation(pr, n)]));
      for (const b of list()) b.buf = null;
    },
    onRemove() { for (const b of list()) { if (b.buf) b.buf.forEach((x) => gl.deleteBuffer(x)); b.buf = b.M = null; } gl.deleteProgram(pr); },
    render(g, args) {
      const all = list(), in01 = Math.min(1, Math.max(0, (map.getPitch() - FLAT_AT) / 10)), come = in01 * in01 * (3 - 2 * in01);
      if (!map.terrain || !all.length || !come) { for (const b of all) b.M = null; after(); return; }   // without the terrain the ground is flat at 0
      const vp = args.defaultProjectionData ? args.defaultProjectionData.mainMatrix : args.modelViewProjectionMatrix;
      // MapLibre scales heights by the metre at the map's centre, everywhere on the screen: so do we, or the bodies would drift from the ground
      const up = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter()).meterInMercatorCoordinateUnits() * map.terrain.exaggeration;
      const dash = 2 ** (22 - map.getZoom()) * .26;   // about 14 pixels, in metres
      gl.useProgram(pr);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(false); gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      a.forEach((n) => gl.enableVertexAttribArray(n));
      const bind = (buf) => { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.vertexAttribPointer(a[0], 3, gl.FLOAT, false, 20, 0); gl.vertexAttribPointer(a[1], 2, gl.FLOAT, false, 20, 12); };
      for (const b of all) {
        if (!b.buf) b.buf = [b.T, b.E].map((d) => { const x = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, x); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW); return x; });
        const mc = maplibregl.MercatorCoordinate.fromLngLat(b.at), s = mc.meterInMercatorCoordinateUnits();
        b.M = mul(vp, [s, 0, 0, 0, 0, -s, 0, 0, 0, 0, up, 0, mc.x, mc.y, 0, 1]);
        const c = rgb(b.color);
        gl.uniformMatrix4fv(u.u_mvp, false, new Float32Array(b.M));
        gl.uniform4f(u.u_col, ...c, Math.min(.5, (b.alpha || .2) * (b.sel ? 1.8 : 1)) * (b.op ?? 1) * come); gl.uniform2f(u.u_line, 0, 0);
        bind(b.buf[0]); gl.drawArrays(gl.TRIANGLES, 0, b.T.length / 5);
        const d = b.sel ? .3 : .75;
        gl.uniform4f(u.u_col, c[0] * d, c[1] * d, c[2] * d, .9 * (b.op ?? 1) * come); gl.uniform2f(u.u_line, 1, b.dashed ? dash : 0);
        bind(b.buf[1]); gl.drawArrays(gl.LINES, 0, b.E.length / 5);
      }
      gl.depthMask(true);
      after();
    },
  };
}

/** Where the middle of a drawn body's ceiling ("hi") or floor ("lo") is on the screen, in CSS pixels; null when out of sight. */
export function project(map, b, which) {
  const c = map.getCanvas(), W = c.clientWidth, H = c.clientHeight, M = b.M;
  if (!M || !map.terrain) return null;
  let z = which === "hi" ? b.hi : b.lo, x0 = 0, y0 = 0;
  if (b.sheet) { if (!b.ends[which]) return null; [x0, y0, z] = b.ends[which]; }
  if (b.above || (which === "lo" && !b.floor)) {   // from the ground there
    const at = Math.floor(map.getZoom());
    if (b.gz !== at) { b.gz = at; b.g = map.terrain.getElevationForLngLatZoom(new maplibregl.LngLat(...b.at), map.terrain.tileManager.maxzoom) / map.terrain.exaggeration; }
    z = b.g + (which === "hi" ? b.hi : 0);
  }
  const at = (r) => M[r] * x0 + M[4 + r] * y0 + M[8 + r] * z + M[12 + r], w = at(3);
  if (w <= 0) return null;
  const x = (at(0) / w + 1) / 2 * W, y = (1 - at(1) / w) / 2 * H;
  return x > 0 && y > 0 && x < W && y < H ? [x, y] : null;
}

/** The bodies under a point of the screen (CSS pixels), nearest first: [{ b, z }], z in metres above the sea.
 *  What the ground hides below itself does not count; a hill in front does. */
export function pick(map, bodies, { x, y }) {
  const c = map.getCanvas(), W = c.clientWidth, H = c.clientHeight, X = (x / W) * 2 - 1, Y = 1 - (y / H) * 2, out = [];
  for (const b of bodies) {
    const M = b.M;
    if (!M) continue;
    let best = null;
    const V = b.P || b.T;   // a ceiling that follows the ground is found by its footprint: thousands of triangles
    for (let i = 0; i < V.length; i += 15) {
      const P = [0, 5, 10].map((o) => {
        const p = [V[i + o], V[i + o + 1], V[i + o + 2]], w = M[3] * p[0] + M[7] * p[1] + M[11] * p[2] + M[15];
        return { p, w, x: (M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12]) / w, y: (M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13]) / w };
      });
      if (P.some((q) => q.w <= 0)) continue;   // reaches behind the camera: its footprint still answers a click
      const [p, q, r] = P, d = (q.y - r.y) * (p.x - r.x) + (r.x - q.x) * (p.y - r.y);
      const l0 = ((q.y - r.y) * (X - r.x) + (r.x - q.x) * (Y - r.y)) / d, l1 = ((r.y - p.y) * (X - r.x) + (p.x - r.x) * (Y - r.y)) / d, l2 = 1 - l0 - l1;
      if (!(l0 >= 0 && l1 >= 0 && l2 >= 0)) continue;
      const k = [l0 / p.w, l1 / q.w, l2 / r.w], w = 1 / (k[0] + k[1] + k[2]);
      if (best && best.w <= w) continue;
      const at = [0, 1, 2].map((j) => (k[0] * p.p[j] + k[1] * q.p[j] + k[2] * r.p[j]) * w);
      const ground = map.terrain.getElevationForLngLatZoom(new maplibregl.LngLat(...toLngLat(b, at)), map.terrain.tileManager.maxzoom);
      if (at[2] * map.terrain.exaggeration < ground - 1) continue;
      best = { b, w, z: at[2] };
    }
    if (best) out.push(best);
  }
  return out.sort((m, n) => m.w - n.w);
}
export function toLngLat(b, [x, y]) {
  const k = Math.cos(b.at[1] * RAD);
  return [b.at[0] + x / (RAD * R * k), (2 * Math.atan(Math.exp(mercY(b.at[1]) + y / (R * k))) - Math.PI / 2) / RAD];
}
