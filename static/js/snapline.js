// Snapping to line features of the base map (OpenMapTiles vector tiles): roads and
// paths, streams, railways. Used by the flight to follow an existing route.
// The tiles are read on their own (mvt.js), so it works under every base map and
// does not depend on what is drawn. Lines are clipped to their tile, and vertices
// on a tile edge are joined across tiles, so a small graph of the lines in an area
// gives the way along them between two points.
//
// Kinds: "r" roads and paths, "w" streams and rivers, "t" railways.
import { decodeLines } from "./mvt.js";

const Z = 14, E = 4096, RAD = Math.PI / 180;
let map = null, tileUrl = null;
const cache = new Map();

export function init(m) { map = m; }

// The tiles are decoded and the way is searched in a worker (snapline.worker.js, which
// loads this same file): on the page it held each click for 0.4 to 0.7 s, 1.3 to 1.5 s
// on a slow phone (docs/perf-audit.md #15). The page side only finds the tile address.
const inWorker = typeof window === "undefined";
let worker = null, wseq = 0, noWorker = false;
const wpend = new Map();
function viaWorker(op, args, here) {
  if (noWorker) return here(...args);
  if (!worker) {
    try {
      worker = new Worker(new URL("./snapline.worker.js", import.meta.url), { type: "module" });
    } catch (e) { noWorker = true; return here(...args); }
    worker.onmessage = ({ data: { id, result, error } }) => {
      const p = wpend.get(id); if (!p) return;
      wpend.delete(id);
      error ? p.reject(new Error(error)) : p.resolve(result);
    };
    // a browser without module workers: do it here from now on, including what was asked
    worker.onerror = (e) => {
      e.preventDefault(); noWorker = true; worker = null;
      for (const p of wpend.values()) p.retry();
      wpend.clear();
    };
  }
  return template().then((url) => new Promise((resolve, reject) => {
    const id = ++wseq;
    wpend.set(id, { resolve, reject, retry: () => here(...args).then(resolve, reject) });
    worker.postMessage({ id, op, args, tileUrl: url });
  }));
}
/** In the worker: the tile address the page found. */
export function setTemplate(u) { tileUrl = u; }

async function template() {
  if (tileUrl) return tileUrl;
  const src = map.getSource("openmaptiles");
  if (src && src.tiles && src.tiles[0]) return (tileUrl = src.tiles[0]);
  const tj = await fetch(map.getStyle().sources.openmaptiles.url).then((r) => r.json());
  return (tileUrl = tj.tiles[0]);
}

// global units at zoom z (E per tile) <-> lng/lat
const gx = (lng, z) => ((lng + 180) / 360) * E * 2 ** z;
const gy = (lat, z) => { const s = Math.sin(lat * RAD); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * E * 2 ** z; };
const toLL = (x, y, z) => {
  const n = E * 2 ** z;
  return [(x / n) * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) / RAD];
};
// metres per global unit at a latitude
const mpu = (lat, z) => (40075016.7 * Math.cos(lat * RAD)) / (E * 2 ** z);

function kindOf(layer, p) {
  if (layer === "waterway") return "w";
  if (p.class === "ferry" || p.class === "aerialway") return null;
  return p.class === "rail" || p.class === "transit" ? "t" : "r";
}
const nameOf = (p) => p["name:he"] || p.name || p.name_en || "";
// what counts as "the same line" when choosing the way between two points
const sigOf = (f) => f.kind + ":" + (f.name || "~" + f.cls);

/** One tile's line pieces, clipped to the tile: [{ kind, cls, name, sig, pts: [[x, y]...], bb }] */
function tile(z, x, y) {
  const k = z + "/" + x + "/" + y;
  if (!cache.has(k)) {
    if (cache.size > 400) cache.delete(cache.keys().next().value);
    cache.set(k, template()
      .then((t) => fetch(t.replace("{z}", z).replace("{x}", x).replace("{y}", y)))
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((b) => (b ? pieces(decodeLines(b, ["transportation", "waterway"], z, x, y), x, y) : []))
      .catch(() => { cache.delete(k); return []; }));
  }
  return cache.get(k);
}

function pieces(feats, tx, ty) {
  const x0 = tx * E, x1 = x0 + E, y0 = ty * E, y1 = y0 + E, out = [];
  for (const f of feats) {
    const kind = kindOf(f.layer, f.props);
    if (!kind) continue;
    const meta = { kind, cls: f.props.class || "", name: nameOf(f.props) };
    meta.sig = sigOf(meta);
    for (const line of f.lines)
      for (const pts of clip(line, x0, y0, x1, y1)) {
        let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
        for (const [x, y] of pts) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
        out.push({ ...meta, pts, bb: [a, b, c, d] });
      }
  }
  return out;
}

// clip a polyline to a box; points cut at an edge get the edge value exactly
function clip(line, x0, y0, x1, y1) {
  const out = [];
  let cur = null;
  const inside = (p) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1;
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, ay] = line[i], [bx, by] = line[i + 1];
    const dx = bx - ax, dy = by - ay;
    let t0 = 0, t1 = 1, ok = true;
    for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]]) {
      if (p === 0) { if (q < 0) { ok = false; break; } continue; }
      const r = q / p;
      if (p < 0) { if (r > t1) { ok = false; break; } if (r > t0) t0 = r; }
      else { if (r < t0) { ok = false; break; } if (r < t1) t1 = r; }
    }
    if (!ok) { cur = null; continue; }
    const snap = (x, y) => [Math.abs(x - x0) < 1e-4 ? x0 : Math.abs(x - x1) < 1e-4 ? x1 : x, Math.abs(y - y0) < 1e-4 ? y0 : Math.abs(y - y1) < 1e-4 ? y1 : y];
    const A = t0 === 0 ? line[i] : snap(ax + dx * t0, ay + dy * t0);
    const B = t1 === 1 ? line[i + 1] : snap(ax + dx * t1, ay + dy * t1);
    if (!cur || t0 > 0) { cur = [A]; out.push(cur); }
    cur.push(B);
    if (t1 < 1 || !inside(line[i + 1])) cur = null;
  }
  return out.filter((l) => l.length > 1);
}

function tilesAround(lng, lat, rM, z) {
  const u = rM / mpu(lat, z), x = gx(lng, z), y = gy(lat, z), n = 2 ** z;
  const xs = [], ys = [];
  for (let t = Math.floor((x - u) / E); t <= Math.floor((x + u) / E); t++) xs.push(t);
  for (let t = Math.floor((y - u) / E); t <= Math.floor((y + u) / E); t++) ys.push(t);
  const out = [];
  for (const tx of xs) for (const ty of ys) if (tx >= 0 && ty >= 0 && tx < n && ty < n) out.push([tx, ty]);
  return out;
}

// the closest point on a segment to (px, py), with the squared distance
function onSeg(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / l2)) : 0;
  const x = a[0] + dx * t, y = a[1] + dy * t;
  return { x, y, t, d2: (px - x) ** 2 + (py - y) ** 2 };
}

/**
 * The nearest line to a point, within tolM metres, of the given kinds ("rwt").
 * Returns { lng, lat, kind, sig, name, cls, lines } (lines: the whole feature as
 * far as it is loaded, [[lng, lat]...][], for highlighting), or null.
 */
export function nearest(ll, tolM, kinds = "rwt") {
  return inWorker ? nearestHere(ll, tolM, kinds) : viaWorker("nearestHere", [ll, tolM, kinds], nearestHere);
}
export async function nearestHere(ll, tolM, kinds = "rwt") {
  const z = Z, ts = tilesAround(ll.lng, ll.lat, tolM, z);
  const all = (await Promise.all(ts.map(([x, y]) => tile(z, x, y)))).flat();
  const px = gx(ll.lng, z), py = gy(ll.lat, z), u = tolM / mpu(ll.lat, z);
  let best = null, bd = u * u;
  for (const f of all) {
    if (!kinds.includes(f.kind)) continue;
    const [a, b, c, d] = f.bb;
    if (px < a - u || px > c + u || py < b - u || py > d + u) continue;
    for (let i = 0; i + 1 < f.pts.length; i++) {
      const s = onSeg(px, py, f.pts[i], f.pts[i + 1]);
      // a small preference for roads over the streams under them and so on is not
      // needed: the nearest wins, and the kind buttons narrow the choice
      if (s.d2 < bd) { bd = s.d2; best = { f, x: s.x, y: s.y }; }
    }
  }
  if (!best) return null;
  const [lng, lat] = toLL(best.x, best.y, z), f = best.f;
  // the whole line: every loaded piece with the same name, or this piece when unnamed
  const same = f.name ? [...cache].filter(([k]) => k.startsWith(z + "/")).map(([, v]) => v) : null;
  let lines = [f.pts];
  if (same) {
    lines = [];
    for (const p of same) {
      const arr = await p;
      for (const g of arr) if (g.sig === f.sig && near(g.bb, px, py, 6000)) lines.push(g.pts);
    }
  }
  return { lng, lat, kind: f.kind, sig: f.sig, name: f.name, cls: f.cls, lines: lines.map((l) => l.map(([x, y]) => toLL(x, y, z))) };
}
const near = (bb, x, y, u) => x > bb[0] - u && x < bb[2] + u && y > bb[1] - u && y < bb[3] + u;

/**
 * The way along the lines between two snapped points a and b ({lng, lat, kind, sig}).
 * Lines of the kinds of a and b only (flight.js asks only for two of one kind); lines with the same name or class as a or b
 * cost less, so the way keeps to the chosen line rather than cutting across.
 * Returns [[lng, lat]...] from a to b, or null when they do not connect.
 */
export function route(a, b) {
  return inWorker ? routeHere(a, b) : viaWorker("routeHere", [a, b], routeHere);
}
export async function routeHere(a, b) {
  const kinds = (a.kind || "r") + (b.kind || "r");
  const lat = (a.lat + b.lat) / 2;
  const dist = Math.hypot((b.lng - a.lng) * Math.cos(lat * RAD), b.lat - a.lat) * RAD * 6371008.8;
  const margin = Math.max(500, dist * 0.25);
  let z = Z, ts;
  for (; z >= 12; z--) {
    ts = tilesBox(a, b, margin, z);
    if (ts.length <= 100) break;
  }
  if (z < 12) return null;
  const all = (await Promise.all(ts.map(([x, y]) => tile(z, x, y)))).flat().filter((f) => kinds.includes(f.kind));
  const m = mpu(lat, z), sigs = new Set([a.sig, b.sig]);
  // other lines cost more: much more when a or b is on a named line (a stream keeps to
  // its own bed) or both are on the same class of road (a highway is not left for a
  // shortcut through a village), a little otherwise (roads have no names in these tiles)
  const other = a.sig === b.sig || [a.sig, b.sig].some((g) => g && !g.includes(":~")) ? 2 : 1.2;

  // nodes: exact for inner vertices; on a tile edge, joined to one within 3 units
  const ids = new Map(), edgeN = new Map(), X = [], Y = [];
  const node = (x, y) => {
    const ex = x % E === 0, ey = y % E === 0;
    if (!ex && !ey) {
      const k = x + "," + y;
      let id = ids.get(k);
      if (id === undefined) { id = X.length; X.push(x); Y.push(y); ids.set(k, id); }
      return id;
    }
    const line = ex ? "X" + x : "Y" + y, v = ex ? y : x, bk = Math.round(v / 3);
    for (let d = -1; d <= 1; d++) {
      const arr = edgeN.get(line + ":" + (bk + d));
      if (arr) for (const id of arr) if (Math.abs((ex ? Y[id] : X[id]) - v) <= 3) return id;
    }
    const id = X.length; X.push(x); Y.push(y);
    const kk = line + ":" + bk;
    if (!edgeN.has(kk)) edgeN.set(kk, []);
    edgeN.get(kk).push(id);
    return id;
  };
  const adj = [];
  const link = (i, j, w) => { (adj[i] ||= []).push(j, w); (adj[j] ||= []).push(i, w); };
  const segs = [];   // [i, j, factor] for finding where a and b lie
  for (const f of all) {
    const fac = sigs.has(f.sig) ? 1 : other;
    let prev = node(f.pts[0][0], f.pts[0][1]);
    for (let k = 1; k < f.pts.length; k++) {
      const cur = node(f.pts[k][0], f.pts[k][1]);
      if (cur !== prev) {
        link(prev, cur, Math.hypot(X[cur] - X[prev], Y[cur] - Y[prev]) * m * fac);
        segs.push(prev, cur, fac);
      }
      prev = cur;
    }
  }
  // The tiles are simplified, so a side road often ends on the middle of a main road
  // where the main road has no vertex left. Join every line end (within 4 units, about
  // 2 m at z14) and every other vertex (within 1 unit) to a segment it lies on.
  const G = 64, grid = new Map(), n0 = X.length;
  for (let s = 0; s < segs.length; s += 3) {
    const i = segs[s], j = segs[s + 1];
    const cx0 = Math.floor((Math.min(X[i], X[j]) - 4) / G), cx1 = Math.floor((Math.max(X[i], X[j]) + 4) / G);
    const cy0 = Math.floor((Math.min(Y[i], Y[j]) - 4) / G), cy1 = Math.floor((Math.max(Y[i], Y[j]) + 4) / G);
    for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) {
      const k = cx + "," + cy;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(s);
    }
  }
  for (let id = 0; id < n0; id++) {
    const deg = adj[id] ? adj[id].length / 2 : 0, tol = deg === 1 ? 4 : 1;
    const cell = grid.get(Math.floor(X[id] / G) + "," + Math.floor(Y[id] / G));
    if (!cell) continue;
    for (const s of cell) {
      const i = segs[s], j = segs[s + 1];
      if (i === id || j === id) continue;
      const r = onSeg(X[id], Y[id], [X[i], Y[i]], [X[j], Y[j]]);
      if (r.d2 > tol * tol || r.t <= 0 || r.t >= 1) continue;
      const fac = segs[s + 2];
      link(id, i, Math.hypot(X[i] - r.x, Y[i] - r.y) * m * fac);
      link(id, j, Math.hypot(X[j] - r.x, Y[j] - r.y) * m * fac);
    }
  }
  // put a and b on the graph, on their nearest segment
  const place = (p) => {
    const px = gx(p.lng, z), py = gy(p.lat, z);
    let best = -1, bd = Infinity, bs = null;
    for (let s = 0; s < segs.length; s += 3) {
      const r = onSeg(px, py, [X[segs[s]], Y[segs[s]]], [X[segs[s + 1]], Y[segs[s + 1]]]);
      if (r.d2 < bd) { bd = r.d2; best = s; bs = r; }
    }
    // coarser tiles may lack the small line a point was put on: take a near one
    if (best < 0 || Math.sqrt(bd) * m > (z === Z ? 60 : 250)) return null;
    const id = X.length; X.push(bs.x); Y.push(bs.y);
    const i = segs[best], j = segs[best + 1], fac = segs[best + 2];
    link(id, i, Math.hypot(X[i] - bs.x, Y[i] - bs.y) * m * fac);
    link(id, j, Math.hypot(X[j] - bs.x, Y[j] - bs.y) * m * fac);
    return { id, seg: best, fac };
  };
  const A = place(a), B = place(b);
  if (!A || !B) return null;
  if (A.seg === B.seg) link(A.id, B.id, Math.hypot(X[A.id] - X[B.id], Y[A.id] - Y[B.id]) * m * A.fac);

  // Dijkstra with a binary heap
  const n = X.length, dist0 = new Float64Array(n).fill(Infinity), from = new Int32Array(n).fill(-1);
  const heap = [];
  const push = (d, i) => {
    heap.push([d, i]);
    for (let c = heap.length - 1; c > 0; ) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let c = 0; ; ) {
        const l = 2 * c + 1, r = l + 1;
        let s = c;
        if (l < heap.length && heap[l][0] < heap[s][0]) s = l;
        if (r < heap.length && heap[r][0] < heap[s][0]) s = r;
        if (s === c) break;
        [heap[s], heap[c]] = [heap[c], heap[s]]; c = s;
      }
    }
    return top;
  };
  dist0[A.id] = 0; push(0, A.id);
  while (heap.length) {
    const [d, i] = pop();
    if (d > dist0[i]) continue;
    if (i === B.id) break;
    const e = adj[i];
    if (!e) continue;
    for (let k = 0; k < e.length; k += 2) {
      const j = e[k], nd = d + e[k + 1];
      if (nd < dist0[j]) { dist0[j] = nd; from[j] = i; push(nd, j); }
    }
  }
  if (!Number.isFinite(dist0[B.id])) return null;
  const out = [];
  for (let i = B.id; i >= 0; i = from[i]) out.push(toLL(X[i], Y[i], z));
  out.reverse();
  out[0] = [a.lng, a.lat]; out[out.length - 1] = [b.lng, b.lat];
  return out;
}

function tilesBox(a, b, margin, z) {
  const lat = (a.lat + b.lat) / 2, u = margin / mpu(lat, z), n = 2 ** z;
  const x0 = Math.floor((Math.min(gx(a.lng, z), gx(b.lng, z)) - u) / E), x1 = Math.floor((Math.max(gx(a.lng, z), gx(b.lng, z)) + u) / E);
  const y0 = Math.floor((Math.min(gy(a.lat, z), gy(b.lat, z)) - u) / E), y1 = Math.floor((Math.max(gy(a.lat, z), gy(b.lat, z)) + u) / E);
  const out = [];
  for (let x = Math.max(0, x0); x <= Math.min(n - 1, x1); x++) for (let y = Math.max(0, y0); y <= Math.min(n - 1, y1); y++) out.push([x, y]);
  return out;
}

/**
 * Thin a line to the points that keep it within tol metres (Douglas-Peucker),
 * raising tol until at most max points are left. Keeps the ends.
 */
export function thin(line, tolM, max) {
  if (line.length <= 2) return line.slice();
  const lat = line[0][1], kx = Math.cos(lat * RAD) * RAD * 6371008.8, ky = RAD * 6371008.8;
  const P = line.map(([lng, lat2]) => [lng * kx, lat2 * ky]);
  const run = (tol) => {
    const keep = new Uint8Array(P.length);
    keep[0] = keep[P.length - 1] = 1;
    const st = [[0, P.length - 1]];
    while (st.length) {
      const [i, j] = st.pop();
      let bi = -1, bd = tol * tol;
      for (let k = i + 1; k < j; k++) { const r = onSeg(P[k][0], P[k][1], P[i], P[j]); if (r.d2 > bd) { bd = r.d2; bi = k; } }
      if (bi > 0) { keep[bi] = 1; st.push([i, bi], [bi, j]); }
    }
    return line.filter((_, k) => keep[k]);
  };
  let tol = tolM, out = run(tol);
  while (out.length > max) { tol *= 1.4; out = run(tol); }
  return out;
}

/** Length of a [[lng, lat]...] line in metres. */
export function length(line) {
  let L = 0;
  for (let i = 1; i < line.length; i++) {
    const lat = (line[i][1] + line[i - 1][1]) / 2;
    L += Math.hypot((line[i][0] - line[i - 1][0]) * Math.cos(lat * RAD), line[i][1] - line[i - 1][1]) * RAD * 6371008.8;
  }
  return L;
}
