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
// limits() and body() are pure, for tests/airspace.mjs.

export const SINK = -600;        // metres: under the Dead Sea's shore (about -435)
export const OPEN_TOP = 14000;   // where the walls of an area with no ceiling fade out: a drawing height, never shown as a limit
const R = 6371008.8, RAD = Math.PI / 180;

/** The heights to draw, in metres above the sea, or null when the area stays flat.
 *  {lo, floor: draw a floor, hi, roof: draw a ceiling}. Limits that follow the ground (a ceiling "above the ground",
 *  a floor some height above it) need the ground's shape: not drawn yet, so null and not a guess. */
export function limits(p) {
  const num = (v) => typeof v === "number" && Number.isFinite(v);
  let lo, floor = false, hi, roof = true;
  if (p.lower_ref === "surface" || (p.lower_ref === "ground" && p.lower_m === 0)) lo = SINK;
  else if (p.lower_ref === "amsl" && num(p.lower_m)) { lo = p.lower_m; floor = lo !== 0; }   // at 0 it would flicker in the sea's face
  else return null;
  if (p.upper_ref === "unlimited") { hi = OPEN_TOP; roof = false; }
  else if ((p.upper_ref === "amsl" || p.upper_ref === "pressure") && num(p.upper_m)) hi = p.upper_m;
  else return null;
  return hi > lo ? { lo, floor, hi, roof } : null;
}

// MapLibre's own Earth radius (R), so that a metre here is its metre
const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2));
/** A feature's body: T, triangles of [x, y, z, shade, fade]; E, edges of [x, y, z, along, fade]. x east and y north in
 *  Mercator metres from `at`, scaled to true metres there; z in metres above the sea. `tri(rings)` cuts a polygon to triangles. */
export function body(f, tri) {
  const L = limits(f.properties), g = f.geometry;
  if (!L || !g || !/Polygon$/.test(g.type)) return null;
  const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  let w = 180, s = 90, e = -180, n = -90;
  for (const [x, y] of polys.flat(2)) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  const at = [(w + e) / 2, (s + n) / 2], k = Math.cos(at[1] * RAD), y0 = mercY(at[1]);
  const local = ([lng, lat]) => [(lng - at[0]) * RAD * R * k, (mercY(lat) - y0) * R * k];
  const T = [], E = [], fade = L.roof ? 0 : 1;
  const v = (out, p, z, a) => out.push(p[0], p[1], z, a, fade && z === L.hi ? 0 : 1);
  for (const poly of polys) {
    const rings = poly.map((r) => {
      const q = r.map(local).filter((p, i, a) => !i || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > .5);
      if (q.length > 1 && Math.hypot(q[0][0] - q.at(-1)[0], q[0][1] - q.at(-1)[1]) <= .5) q.pop();
      return q;
    }).filter((r) => r.length > 2);
    if (!rings.length) continue;
    if (L.roof || L.floor) {
      const cut = tri(rings);
      for (const [yes, z, shade] of [[L.roof, L.hi, 1], [L.floor, L.lo, .75]]) if (yes) for (const t of cut) for (const p of t) v(T, p, z, shade);
    }
    for (const r of rings) {
      let run = 0;
      r.forEach((a, i) => {
        const b = r[(i + 1) % r.length], o = r[(i + r.length - 1) % r.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const shade = .8 + .2 * Math.abs((b[0] - a[0]) / len);   // walls to the north and south a little lighter
        for (const [p, z] of [[a, L.lo], [b, L.lo], [b, L.hi], [a, L.lo], [b, L.hi], [a, L.hi]]) v(T, p, z, shade);
        if (L.roof) { v(E, a, L.hi, run); v(E, b, L.hi, run + len); }
        if (L.floor) { v(E, a, L.lo, run); v(E, b, L.lo, run + len); }
        run += len;
        // an upright line at real corners only, not at every step of a circle
        const turn = Math.abs(Math.atan2((a[0] - o[0]) * (b[1] - a[1]) - (a[1] - o[1]) * (b[0] - a[0]), (a[0] - o[0]) * (b[0] - a[0]) + (a[1] - o[1]) * (b[1] - a[1])));
        if (turn > .35) { v(E, a, L.lo, 0); v(E, a, L.hi, L.hi - L.lo); }
      });
    }
  }
  return T.length ? { at, ...L, T: new Float32Array(T), E: new Float32Array(E) } : null;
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

/** The map layer. `list()` gives the bodies to draw: { ...body(), color, dashed, f }. */
export function layer(map, id, list) {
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
      const all = list();
      if (!map.terrain || !all.length) { for (const b of all) b.M = null; return; }   // without the terrain the ground is flat at 0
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
        gl.uniform4f(u.u_col, ...c, .2); gl.uniform2f(u.u_line, 0, 0);
        bind(b.buf[0]); gl.drawArrays(gl.TRIANGLES, 0, b.T.length / 5);
        gl.uniform4f(u.u_col, c[0] * .75, c[1] * .75, c[2] * .75, .9); gl.uniform2f(u.u_line, 1, b.dashed ? dash : 0);
        bind(b.buf[1]); gl.drawArrays(gl.LINES, 0, b.E.length / 5);
      }
      gl.depthMask(true);
    },
  };
}

/** The bodies under a point of the screen (CSS pixels), nearest first: [{ b, z }], z in metres above the sea.
 *  What the ground hides below itself does not count; a hill in front does. */
export function pick(map, bodies, { x, y }) {
  const c = map.getCanvas(), W = c.clientWidth, H = c.clientHeight, X = (x / W) * 2 - 1, Y = 1 - (y / H) * 2, out = [];
  for (const b of bodies) {
    const M = b.M;
    if (!M) continue;
    let best = null;
    for (let i = 0; i < b.T.length; i += 15) {
      const P = [0, 5, 10].map((o) => {
        const p = [b.T[i + o], b.T[i + o + 1], b.T[i + o + 2]], w = M[3] * p[0] + M[7] * p[1] + M[11] * p[2] + M[15];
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
