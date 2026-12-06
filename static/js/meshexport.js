// Terrain model export: a regular grid in projected metres clipped to a
// polygon, contour lines, and writers for DXF (R12, 3DFACE), OBJ, binary STL
// (closed solid with a flat base) and GeoTIFF. Pure functions, no DOM.

// ---------- grid over the polygon ----------
// ring: [[x, y], ...] in metres (open or closed). Returns the node grid and,
// per cell, 0 = outside, 1 = fully inside, 2 = crossed by the boundary.
export function planGrid(ring, cell) {
  ring = openRing(ring);
  if (signedArea(ring) < 0) ring = ring.slice().reverse();
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (const [x, y] of ring) { minx = Math.min(minx, x); miny = Math.min(miny, y); maxx = Math.max(maxx, x); maxy = Math.max(maxy, y); }
  const x0 = Math.floor(minx / cell) * cell, y0 = Math.floor(miny / cell) * cell;
  const nx = Math.floor((maxx - x0) / cell) + 2, ny = Math.floor((maxy - y0) / cell) + 2;
  return { ring, cell, x0, y0, nx, ny, area: signedArea(ring), bbox: [minx, miny, maxx, maxy] };
}

export function classify(g) {
  const { ring, cell, x0, y0, nx, ny } = g;
  const inside = new Uint8Array(nx * ny);
  const xs = [];
  for (let j = 0; j < ny; j++) {
    const y = y0 + j * cell;
    xs.length = 0;
    for (let k = 0, m = ring.length; k < m; k++) {
      const [ax, ay] = ring[k], [bx, by] = ring[(k + 1) % m];
      if ((ay > y) !== (by > y)) xs.push(ax + (y - ay) * (bx - ax) / (by - ay));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil((xs[k] - x0) / cell)), i1 = Math.min(nx - 1, Math.floor((xs[k + 1] - x0) / cell));
      for (let i = i0; i <= i1; i++) inside[j * nx + i] = 1;
    }
  }
  const cx = nx - 1, cy = ny - 1, cells = new Uint8Array(cx * cy);
  // cells the boundary passes through (sampled at a quarter cell)
  for (let k = 0, m = ring.length; k < m; k++) {
    const [ax, ay] = ring[k], [bx, by] = ring[(k + 1) % m];
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (cell / 4)));
    // a point on a grid line marks the cells on both sides
    const e = 1e-6;
    for (let s = 0; s <= steps; s++) {
      const fx = (ax + (bx - ax) * s / steps - x0) / cell, fy = (ay + (by - ay) * s / steps - y0) / cell;
      for (const i of new Set([Math.floor(fx - e), Math.floor(fx + e)])) for (const j of new Set([Math.floor(fy - e), Math.floor(fy + e)]))
        if (i >= 0 && j >= 0 && i < cx && j < cy) cells[j * cx + i] = 2;
    }
  }
  let full = 0, edge = 0;
  for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
    const c = j * cx + i, n = j * nx + i;
    const s = inside[n] + inside[n + 1] + inside[n + nx] + inside[n + nx + 1];
    if (cells[c] !== 2) cells[c] = s === 4 ? 1 : s === 0 ? 0 : 2;
    if (cells[c] === 1) full++; else if (cells[c] === 2) edge++;
  }
  // nodes we need heights for: every corner of a used cell
  const need = new Uint8Array(nx * ny);
  for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
    if (!cells[j * cx + i]) continue;
    const n = j * nx + i;
    need[n] = need[n + 1] = need[n + nx] = need[n + nx + 1] = 1;
  }
  return { ...g, inside, cells, need, full, edge };
}

// rough triangle count before any heights are known
export const estimateTris = (area, perimeter, cell) => Math.round(2 * area / (cell * cell) + 2.5 * perimeter / cell);

// ---------- mesh ----------
// z: Float32Array of node heights (NaN = no data). Returns vertices (x, y, z
// triples) and triangles (CCW seen from above), plus stats.
export function buildMesh(g, z) {
  const { ring, cell, x0, y0, nx, ny, cells } = g;
  const cx = nx - 1, cy = ny - 1;
  const V = [], T = [];
  const nodeVert = new Int32Array(nx * ny).fill(-1);
  const extra = new Map();
  let dropped = 0;
  const nodeV = (n) => {
    let v = nodeVert[n];
    if (v < 0) { v = nodeVert[n] = V.length / 3; V.push(x0 + (n % nx) * cell, y0 + Math.floor(n / nx) * cell, z[n]); }
    return v;
  };
  // points made by clipping sit on a millimetre grid, so neighbouring cells
  // agree on them exactly
  const pointV = (x, y, zz) => {
    const kx = Math.round(x * 1000), ky = Math.round(y * 1000), k = kx + "," + ky;
    let v = extra.get(k);
    if (v === undefined) { v = V.length / 3; V.push(kx / 1000, ky / 1000, zz); extra.set(k, v); }
    return v;
  };
  const eps = 0.0005;
  for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
    const c = cells[j * cx + i];
    if (!c) continue;
    const a = j * nx + i, b = a + 1, cc = a + nx + 1, d = a + nx;
    if (c === 1) {
      if (isNaN(z[a]) || isNaN(z[b]) || isNaN(z[cc]) || isNaN(z[d])) { dropped += 2; continue; }
      const va = nodeV(a), vb = nodeV(b), vc = nodeV(cc), vd = nodeV(d);
      T.push(va, vb, vc, va, vc, vd);
      continue;
    }
    // boundary cell: clip the polygon against each of the cell's two triangles
    const xa = x0 + i * cell, ya = y0 + j * cell;
    for (const tri of [[a, b, cc], [a, cc, d]]) {
      const P = tri.map((n) => [x0 + (n % nx) * cell, y0 + Math.floor(n / nx) * cell]);
      const piece = clipToTriangle(ring, P, xa, ya, cell);
      if (piece.length < 3) continue;
      const zs = tri.map((n) => z[n]);
      if (zs.some(isNaN)) { dropped++; continue; }
      const plane = planeOf(P, zs);
      const ids = piece.map(([x, y]) => {
        for (let k = 0; k < 3; k++) if (Math.abs(x - P[k][0]) < eps && Math.abs(y - P[k][1]) < eps) return nodeV(tri[k]);
        return pointV(x, y, plane(x, y));
      });
      for (const [p, q, r] of splitPinches(piece.map((_, k) => k), piece).flatMap((loop) => earClip(loop.map((k) => piece[k])).map((t) => t.map((k) => loop[k])))) {
        const A = ids[p], B = ids[q], C = ids[r];
        if (A === B || B === C || A === C) continue;
        // a sliver that snapping turned over is dropped rather than left inside out
        if ((V[3 * B] - V[3 * A]) * (V[3 * C + 1] - V[3 * A + 1]) - (V[3 * C] - V[3 * A]) * (V[3 * B + 1] - V[3 * A + 1]) < 0) continue;
        T.push(A, B, C);
      }
    }
  }
  const verts = Float64Array.from(V), tris = Uint32Array.from(T);
  let zmin = Infinity, zmax = -Infinity;
  for (let k = 2; k < verts.length; k += 3) { zmin = Math.min(zmin, verts[k]); zmax = Math.max(zmax, verts[k]); }
  return { verts, tris, zmin, zmax, dropped };
}

function planeOf(P, zs) {
  const [[x1, y1], [x2, y2], [x3, y3]] = P, [z1, z2, z3] = zs;
  const det = (x2 - x1) * (y3 - y1) - (x3 - x1) * (y2 - y1);
  return (x, y) => {
    const l2 = ((x - x1) * (y3 - y1) - (x3 - x1) * (y - y1)) / det;
    const l3 = ((x2 - x1) * (y - y1) - (x - x1) * (y2 - y1)) / det;
    return z1 + l2 * (z2 - z1) + l3 * (z3 - z1);
  };
}

// Sutherland-Hodgman: the (possibly concave) ring clipped by a convex CCW triangle.
// The ring is first cut to the cell's box so long rings stay cheap.
function clipToTriangle(ring, P, xa, ya, cell) {
  let poly = clipBox(ring, xa, ya, xa + cell, ya + cell);
  for (let k = 0; k < 3 && poly.length; k++) {
    const [px, py] = P[k], [qx, qy] = P[(k + 1) % 3];
    const side = (x, y) => (qx - px) * (y - py) - (qy - py) * (x - px);
    poly = clipHalf(poly, side);
  }
  return splitTouching(dedupe(poly));
}
// A piece can touch itself (a polygon corner lying on a grid line): split any
// edge that runs through one of the piece's own vertices, so no T-junction is left.
function splitTouching(poly) {
  const n = poly.length;
  if (n < 4) return poly;
  const out = [];
  for (let k = 0; k < n; k++) {
    const [ax, ay] = poly[k], [bx, by] = poly[(k + 1) % n];
    out.push(poly[k]);
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    if (L2 < 1e-12) continue;
    const on = [];
    for (let m = 0; m < n; m++) {
      const [px, py] = poly[m];
      const t = ((px - ax) * dx + (py - ay) * dy) / L2;
      if (t <= 1e-9 || t >= 1 - 1e-9) continue;
      if (Math.abs((px - ax) * dy - (py - ay) * dx) / Math.sqrt(L2) < 1e-6) on.push([t, poly[m]]);
    }
    on.sort((u, v) => u[0] - v[0]);
    for (const [, p] of on) out.push(p);
  }
  return out;
}
function clipBox(ring, x1, y1, x2, y2) {
  let poly = ring;
  poly = clipHalf(poly, (x, y) => x - x1);
  poly = clipHalf(poly, (x, y) => x2 - x);
  poly = clipHalf(poly, (x, y) => y - y1);
  poly = clipHalf(poly, (x, y) => y2 - y);
  return poly;
}
function clipHalf(poly, side) {
  const out = [], n = poly.length;
  if (!n) return out;
  let [sx, sy] = poly[n - 1], ss = side(sx, sy);
  for (let k = 0; k < n; k++) {
    const [ex, ey] = poly[k], es = side(ex, ey);
    if (es >= 0) {
      if (ss < 0) { const t = ss / (ss - es); out.push([sx + (ex - sx) * t, sy + (ey - sy) * t]); }
      out.push([ex, ey]);
    } else if (ss >= 0) {
      const t = ss / (ss - es); out.push([sx + (ex - sx) * t, sy + (ey - sy) * t]);
    }
    sx = ex; sy = ey; ss = es;
  }
  return out;
}
function dedupe(poly) {
  const out = [];
  for (const p of poly) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q[0] - p[0]) > 1e-6 || Math.abs(q[1] - p[1]) > 1e-6) out.push(p);
  }
  while (out.length > 1 && Math.abs(out[0][0] - out[out.length - 1][0]) < 1e-6 && Math.abs(out[0][1] - out[out.length - 1][1]) < 1e-6) out.pop();
  return out;
}

// split a loop (indices into pts) wherever it visits the same point twice,
// keeping the counter-clockwise parts
function splitPinches(loop, pts) {
  const same = (a, b) => pts[a][0] === pts[b][0] && pts[a][1] === pts[b][1];
  for (let i = 0; i < loop.length; i++) for (let j = i + 1; j < loop.length; j++) {
    if (!same(loop[i], loop[j])) continue;
    return [...splitPinches(loop.slice(i, j), pts), ...splitPinches([...loop.slice(j), ...loop.slice(0, i)], pts)];
  }
  return loop.length >= 3 && signedArea(loop.map((k) => pts[k])) > 0 ? [loop] : [];
}

// ear clipping for small CCW polygons; returns index triples
export function earClip(poly) {
  const n = poly.length;
  if (n === 3) return [[0, 1, 2]];
  const idx = [...Array(n).keys()], out = [];
  const cross = (a, b, c) => (poly[b][0] - poly[a][0]) * (poly[c][1] - poly[a][1]) - (poly[b][1] - poly[a][1]) * (poly[c][0] - poly[a][0]);
  // a vertex on the ear's border also blocks it: clipped pieces can touch themselves
  const same = (p, q) => poly[p][0] === poly[q][0] && poly[p][1] === poly[q][1];
  const inTri = (p, a, b, c) => !same(p, a) && !same(p, b) && !same(p, c) &&
    cross(a, b, p) >= -1e-9 && cross(b, c, p) >= -1e-9 && cross(c, a, p) >= -1e-9;
  let guard = 0;
  while (idx.length > 3 && guard++ < 4 * n * n) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const a = idx[(k + idx.length - 1) % idx.length], b = idx[k], c = idx[(k + 1) % idx.length];
      const cr = cross(a, b, c);
      if (cr < 0) continue;
      if (cr > 0 && idx.some((p) => p !== a && p !== b && p !== c && inTri(p, a, b, c))) continue;
      if (cr > 0) out.push([a, b, c]);
      idx.splice(k, 1);
      cut = true;
      break;
    }
    if (!cut) break;
  }
  if (idx.length === 3 && cross(idx[0], idx[1], idx[2]) > 0) out.push([idx[0], idx[1], idx[2]]);
  return out;
}

function openRing(r) {
  const a = r[0], b = r[r.length - 1];
  return a[0] === b[0] && a[1] === b[1] ? r.slice(0, -1) : r.slice();
}
export function signedArea(r) {
  let s = 0;
  for (let k = 0, n = r.length; k < n; k++) { const [ax, ay] = r[k], [bx, by] = r[(k + 1) % n]; s += ax * by - bx * ay; }
  return s / 2;
}

// ---------- contour lines (marching squares over the fully inside cells) ----------
export function contours(g, z, interval) {
  const { cell, x0, y0, nx, ny, cells } = g;
  const cx = nx - 1, cy = ny - 1;
  const byLevel = new Map();
  const pt = (L, e) => {   // point where level L crosses grid edge e (2*node + 0 horizontal / 1 vertical)
    const n = e >> 1, i = n % nx, j = Math.floor(n / nx);
    const m = e & 1 ? n + nx : n + 1;
    const t = (L - z[n]) / (z[m] - z[n]);
    return e & 1 ? [x0 + i * cell, y0 + (j + t) * cell] : [x0 + (i + t) * cell, y0 + j * cell];
  };
  for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
    if (cells[j * cx + i] !== 1) continue;
    const a = j * nx + i, b = a + 1, c = a + nx + 1, d = a + nx;
    const za = z[a], zb = z[b], zc = z[c], zd = z[d];
    if (isNaN(za + zb + zc + zd)) continue;
    const lo = Math.min(za, zb, zc, zd), hi = Math.max(za, zb, zc, zd);
    const e0 = 2 * a, e1 = 2 * b + 1, e2 = 2 * d, e3 = 2 * a + 1;
    for (let L = Math.ceil(lo / interval) * interval; L <= hi; L += interval) {
      // a value exactly on the level counts as above it
      const k = (za >= L ? 1 : 0) | (zb >= L ? 2 : 0) | (zc >= L ? 4 : 0) | (zd >= L ? 8 : 0);
      if (k === 0 || k === 15) continue;
      const center = (za + zb + zc + zd) / 4 >= L;
      let segs;
      switch (k) {
        case 1: case 14: segs = [[e3, e0]]; break;
        case 2: case 13: segs = [[e0, e1]]; break;
        case 3: case 12: segs = [[e3, e1]]; break;
        case 4: case 11: segs = [[e1, e2]]; break;
        case 6: case 9: segs = [[e0, e2]]; break;
        case 7: case 8: segs = [[e3, e2]]; break;
        case 5: segs = center ? [[e0, e1], [e2, e3]] : [[e3, e0], [e1, e2]]; break;
        case 10: segs = center ? [[e3, e0], [e1, e2]] : [[e0, e1], [e2, e3]]; break;
      }
      let list = byLevel.get(L);
      if (!list) byLevel.set(L, (list = []));
      for (const s of segs) list.push(s);
    }
  }
  // chain segments that share a grid edge into polylines
  const lines = [];
  for (const [L, segs] of byLevel) {
    const at = new Map();
    segs.forEach(([p, q], s) => {
      for (const e of [p, q]) { const l = at.get(e); l ? l.push(s) : at.set(e, [s]); }
    });
    const used = new Uint8Array(segs.length);
    // follow unused segments from grid edge e, returning the edges passed
    const follow = (e) => {
      const ch = [];
      while (true) {
        const next = (at.get(e) || []).find((t) => !used[t]);
        if (next === undefined) return ch;
        used[next] = 1;
        const [a, b] = segs[next];
        e = a === e ? b : a;
        ch.push(e);
      }
    };
    for (let s = 0; s < segs.length; s++) {
      if (used[s]) continue;
      const [p, q] = segs[s];
      used[s] = 1;
      const fwd = follow(q), back = follow(p);
      const edges = [...back.reverse(), p, q, ...fwd];
      const closed = edges.length > 3 && edges[0] === edges[edges.length - 1];
      const pts = (closed ? edges.slice(0, -1) : edges).map((e) => pt(L, e));
      lines.push({ level: L, pts, closed });
    }
  }
  return lines;
}

// ---------- writers ----------
// All writers return an array of string / ArrayBuffer parts for a Blob.
// off = [dx, dy] subtracted from x, y (a local origin), info = header lines.
const f3 = (v) => (Math.round(v * 1000) / 1000).toString();

export function writeDXF(mesh, { off = [0, 0], info = [], lines = [], boundary = null, indexEvery = 5, interval = 10 }) {
  const { verts: V, tris: T } = mesh;
  const [dx, dy] = off;
  const out = [];
  let s = "";
  for (const l of info) s += "999\n" + l + "\n";
  let minx = Infinity, miny = Infinity, minz = Infinity, maxx = -Infinity, maxy = -Infinity, maxz = -Infinity;
  for (let k = 0; k < V.length; k += 3) {
    minx = Math.min(minx, V[k] - dx); maxx = Math.max(maxx, V[k] - dx);
    miny = Math.min(miny, V[k + 1] - dy); maxy = Math.max(maxy, V[k + 1] - dy);
    minz = Math.min(minz, V[k + 2]); maxz = Math.max(maxz, V[k + 2]);
  }
  s += "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n" +
    `9\n$EXTMIN\n10\n${f3(minx)}\n20\n${f3(miny)}\n30\n${f3(minz)}\n9\n$EXTMAX\n10\n${f3(maxx)}\n20\n${f3(maxy)}\n30\n${f3(maxz)}\n` +
    "0\nENDSEC\n";
  const layers = [["TERRAIN", 8], ["CONTOURS", 34], ["CONTOURS_INDEX", 30], ["BOUNDARY", 1]];
  s += "0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLTYPE\n70\n1\n0\nLTYPE\n2\nCONTINUOUS\n70\n0\n3\nSolid line\n72\n65\n73\n0\n40\n0.0\n0\nENDTAB\n" +
    `0\nTABLE\n2\nLAYER\n70\n${layers.length}\n` +
    layers.map(([n, c]) => `0\nLAYER\n2\n${n}\n70\n0\n62\n${c}\n6\nCONTINUOUS\n`).join("") + "0\nENDTAB\n0\nENDSEC\n";
  s += "0\nSECTION\n2\nENTITIES\n";
  out.push(s);
  const v = (k, a) => `1${a}\n${f3(V[3 * k] - dx)}\n2${a}\n${f3(V[3 * k + 1] - dy)}\n3${a}\n${f3(V[3 * k + 2])}\n`;
  for (let t = 0; t < T.length; t += 30000) {
    let c = "";
    const end = Math.min(T.length, t + 30000);
    for (let k = t; k < end; k += 3) c += "0\n3DFACE\n8\nTERRAIN\n" + v(T[k], 0) + v(T[k + 1], 1) + v(T[k + 2], 2) + v(T[k + 2], 3);
    out.push(c);
  }
  // contours: 2D polylines carrying their elevation, as civil software expects
  let c = "";
  for (const ln of lines) {
    const layer = Math.round(ln.level / interval) % indexEvery === 0 ? "CONTOURS_INDEX" : "CONTOURS";
    c += `0\nPOLYLINE\n8\n${layer}\n66\n1\n10\n0.0\n20\n0.0\n30\n${f3(ln.level)}\n70\n${ln.closed ? 1 : 0}\n`;
    for (const [x, y] of ln.pts) c += `0\nVERTEX\n8\n${layer}\n10\n${f3(x - dx)}\n20\n${f3(y - dy)}\n30\n${f3(ln.level)}\n`;
    c += `0\nSEQEND\n8\n${layer}\n`;
    if (c.length > 4e6) { out.push(c); c = ""; }
  }
  if (boundary) {
    c += "0\nPOLYLINE\n8\nBOUNDARY\n66\n1\n10\n0.0\n20\n0.0\n30\n0.0\n70\n1\n";
    for (const [x, y] of boundary) c += `0\nVERTEX\n8\nBOUNDARY\n10\n${f3(x - dx)}\n20\n${f3(y - dy)}\n30\n0.0\n`;
    c += "0\nSEQEND\n8\nBOUNDARY\n";
  }
  out.push(c + "0\nENDSEC\n0\nEOF\n");
  return out;
}

export function writeOBJ(mesh, { off = [0, 0], info = [] }) {
  const { verts: V, tris: T } = mesh;
  const [dx, dy] = off;
  const out = [info.map((l) => "# " + l + "\n").join("") + "o terrain\n"];
  for (let k = 0; k < V.length; k += 60000) {
    let c = "";
    const end = Math.min(V.length, k + 60000);
    for (let i = k; i < end; i += 3) c += `v ${f3(V[i] - dx)} ${f3(V[i + 1] - dy)} ${f3(V[i + 2])}\n`;
    out.push(c);
  }
  for (let k = 0; k < T.length; k += 60000) {
    let c = "";
    const end = Math.min(T.length, k + 60000);
    for (let i = k; i < end; i += 3) c += `f ${T[i] + 1} ${T[i + 1] + 1} ${T[i + 2] + 1}\n`;
    out.push(c);
  }
  return out;
}

// Closed solid: the surface, walls down from its open edges, and a flat base
// (the surface's own triangulation, flipped). Coordinates must be local:
// STL stores 32-bit floats, about 6 cm precision at ITM magnitudes.
export function writeSTL(mesh, { off = [0, 0], base }) {
  const { verts: V, tris: T } = mesh;
  const [dx, dy] = off;
  const nv = V.length / 3;
  // edges used by one triangle only are the outline
  const count = new Map();
  for (let k = 0; k < T.length; k += 3) for (let e = 0; e < 3; e++) {
    const a = T[k + e], b = T[k + (e + 1) % 3];
    const key = a < b ? a * nv + b : b * nv + a;
    count.set(key, (count.get(key) || 0) + 1);
  }
  const walls = [];
  for (let k = 0; k < T.length; k += 3) for (let e = 0; e < 3; e++) {
    const a = T[k + e], b = T[k + (e + 1) % 3];
    if (count.get(a < b ? a * nv + b : b * nv + a) === 1) walls.push(a, b);
  }
  const n = 2 * (T.length / 3) + walls.length;   // top + bottom + 2 per outline edge
  const buf = new ArrayBuffer(84 + 50 * n), dv = new DataView(buf);
  const head = "mapa-laam terrain solid, metres";
  for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i));
  dv.setUint32(80, n, true);
  let o = 84;
  const P = (k, zb) => [V[3 * k] - dx, V[3 * k + 1] - dy, zb === undefined ? V[3 * k + 2] : zb];
  const tri = (p, q, r) => {
    const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2], vx = r[0] - p[0], vy = r[1] - p[1], vz = r[2] - p[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    for (const w of [nx / l, ny / l, nz / l, ...p, ...q, ...r]) { dv.setFloat32(o, w, true); o += 4; }
    dv.setUint16(o, 0, true); o += 2;
  };
  for (let k = 0; k < T.length; k += 3) tri(P(T[k]), P(T[k + 1]), P(T[k + 2]));
  for (let k = 0; k < T.length; k += 3) tri(P(T[k], base), P(T[k + 2], base), P(T[k + 1], base));
  for (let w = 0; w < walls.length; w += 2) {
    const a = walls[w], b = walls[w + 1];
    tri(P(a), P(a, base), P(b));
    tri(P(b), P(a, base), P(b, base));
  }
  return [buf];
}

// Float32 GeoTIFF of the node heights (NaN outside the polygon), pixel-is-point.
export function writeGeoTIFF(g, z, epsg) {
  const { nx: W, ny: H, cell, x0, y0, inside } = g;
  const data = new Float32Array(W * H);
  for (let r = 0; r < H; r++) {           // row 0 is the north edge
    const j = H - 1 - r;
    for (let i = 0; i < W; i++) { const n = j * W + i; data[r * W + i] = inside[n] ? z[n] : NaN; }
  }
  const nodata = "nan\0";
  const geokeys = [1, 1, 0, 4, 1024, 0, 1, 1, 1025, 0, 1, 2, 3072, 0, 1, epsg, 3076, 0, 1, 9001];
  const tags = [
    [256, 4, 1, [W]], [257, 4, 1, [H]], [258, 3, 1, [32]], [259, 3, 1, [1]], [262, 3, 1, [1]],
    [273, 4, 1, [0]], [277, 3, 1, [1]], [278, 4, 1, [H]], [279, 4, 1, [data.byteLength]], [284, 3, 1, [1]], [339, 3, 1, [3]],
    [33550, 12, 3, [cell, cell, 0]], [33922, 12, 6, [0, 0, 0, x0, y0 + (H - 1) * cell, 0]],
    [34735, 3, geokeys.length, geokeys], [42113, 2, nodata.length, nodata],
  ];
  const size = { 2: 1, 3: 2, 4: 4, 12: 8 };
  const ifdOff = 8, ifdLen = 2 + tags.length * 12 + 4;
  let extra = ifdOff + ifdLen;
  const extras = [];
  for (const t of tags) {
    const len = size[t[1]] * t[2];
    if (len > 4) { t.off = extra; extras.push(t); extra += len + (len & 1); }
  }
  const dataOff = Math.ceil(extra / 8) * 8;
  tags.find((t) => t[0] === 273)[3] = [dataOff];
  const head = new ArrayBuffer(dataOff), dv = new DataView(head);
  dv.setUint16(0, 0x4949); dv.setUint16(2, 42, true); dv.setUint32(4, ifdOff, true);
  dv.setUint16(ifdOff, tags.length, true);
  const put = (o, type, vals) => {
    for (const v of vals) {
      if (type === 2) { dv.setUint8(o, typeof v === "string" ? v.charCodeAt(0) : v); o += 1; }
      else if (type === 3) { dv.setUint16(o, v, true); o += 2; }
      else if (type === 4) { dv.setUint32(o, v, true); o += 4; }
      else { dv.setFloat64(o, v, true); o += 8; }
    }
  };
  tags.forEach((t, k) => {
    const o = ifdOff + 2 + k * 12;
    dv.setUint16(o, t[0], true); dv.setUint16(o + 2, t[1], true); dv.setUint32(o + 4, t[2], true);
    const vals = t[1] === 2 ? [...t[3]] : t[3];
    if (t.off) { dv.setUint32(o + 8, t.off, true); put(t.off, t[1], vals); } else put(o + 8, t[1], vals);
  });
  dv.setUint32(ifdOff + 2 + tags.length * 12, 0, true);
  return [head, data.buffer];
}
