// The building a viewer on the ground (walk.js) stands in, drawn see-through: its nearest surface as a light tint with its edges,
// so that it can still be told, and what stands around shows through it. Other buildings stay solid.
//   a model (bldmodels.js)      drawn grey from the inside too: it is left out there while it is here;
//   a base map building         MapLibre draws only the outer side of its walls, so from inside there was nothing of it to see.
// The depth of the whole building is written first and only what is nearest then takes colour: one tint however many floors there are.
import { ears, glassMesh, joined, matrixOf, seeThrough } from "./bldmodels.js";
import { FLOOR_M } from "./walkmath.js";

const ID = "x-walk-in", TINT = 0.3, LINE = 0.55, FADE = 260;   // milliseconds from solid to see-through, and back
const GREY = [.78, .77, .75], SUN = [-.448, -.647, .617];
const items = new Map();                    // key -> { key, id? | at, zero, rings, b, t, skip?; k: 0 as it was .. 1 see-through; to }
let map, layer = null, last = 0;

const VS = `attribute vec3 a_pos; attribute vec3 a_nrm; attribute vec3 a_col; uniform mat4 u_mvp; uniform vec3 u_sun; varying vec3 v_col;
void main(){ v_col = a_col * (.62 + .38 * max(0., dot(a_nrm, u_sun))); gl_Position = u_mvp * vec4(a_pos, 1.); }`;
const FS = `precision highp float; varying vec3 v_col; uniform vec4 u_c; uniform float u_a;
void main(){ vec3 c = mix(v_col, u_c.rgb, u_c.a); gl_FragColor = vec4(c * u_a, u_a); }`;

/** A base map building as triangles and edges, [x, y, z, normal, colour]; skip(p, q): an edge that is no wall (the seam of a tile). */
function block({ rings, b, t, skip }) {
  const T = [], E = [], open = rings.map((r) => (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r)).filter((r) => r.length > 2);
  if (!open.length) return { T: new Float32Array(), E: new Float32Array() };
  for (const r of open) r.forEach((p, i) => {
    const q = r[(i + 1) % r.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, n = [(q[1] - p[1]) / l, (p[0] - q[0]) / l, 0];
    if (skip && skip(p, q)) return;
    for (const [x, z] of [[p, b], [q, b], [q, t], [p, b], [q, t], [p, t]]) T.push(x[0], x[1], z, ...n, ...GREY);
    E.push(p[0], p[1], t, q[0], q[1], t, p[0], p[1], b, p[0], p[1], t);
    for (let z = Math.max(b, 0) + FLOOR_M; z < t - 1; z += FLOOR_M) E.push(p[0], p[1], z, q[0], q[1], z);   // a line for every floor: a bare box has nothing to measure by
  });
  for (const tri of ears(joined(open))) for (const p of tri) T.push(p[0], p[1], t, 0, 0, 1, ...GREY);
  return { T: new Float32Array(T), E: new Float32Array(E) };
}

/** What the viewer is in now: [{ key, id } (a model) | { key, at, zero, rings, b, t, skip }]. calm: at once, with no fading. */
export function inside(m, list, calm) {
  map = m;
  const now = new Set(list.map((q) => q.key));
  let news = false;
  for (const q of list) {
    const it = items.get(q.key);
    if (!it) { items.set(q.key, { ...q, k: calm ? 1 : 0, to: 1 }); news = true; }
    else { it.to = 1; if (!q.id) it.zero = q.zero; }
  }
  for (const it of items.values()) if (!now.has(it.key)) { it.to = 0; if (calm || !it.id) { it.k = 0; news = true; drop(it); } }   // a solid base map building hides its own tint at once
  if (!items.size && !news) return;
  if (items.size) onTop();
  if (news) { tell(); map.triggerRepaint(); }
  else if ([...items.values()].some((it) => it.k !== it.to)) map.triggerRepaint();
}
/** The view from the ground is over: everything as it was. */
export function clear() {
  for (const it of [...items.values()]) drop(it);
  tell();
  if (map && map.getLayer(ID)) map.removeLayer(ID);
}
const tell = () => seeThrough([...items.values()].map((it) => it.id).filter(Boolean));
function drop(it) { items.delete(it.key); if (layer && it.bufs) layer.free(it); }
// over everything solid, since its depth covers what is behind it
function onTop() {
  if (!map.getLayer(ID)) map.addLayer(layer = layer || make());
  const o = map.style._order, i = o.indexOf(ID);
  if (["x-bm-3d", "x-bm-rest", "building-3d"].some((l) => o.indexOf(l) > i)) map.moveLayer(ID);
}

function make() {
  let gl, pr, at, u;
  return {
    id: ID, type: "custom", renderingMode: "3d",
    onAdd(m, g) {
      gl = g; pr = gl.createProgram();
      for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); gl.attachShader(pr, h); }
      gl.linkProgram(pr);
      at = Object.fromEntries(["a_pos", "a_nrm", "a_col"].map((n) => [n, gl.getAttribLocation(pr, n)]));
      u = Object.fromEntries(["u_mvp", "u_sun", "u_c", "u_a"].map((n) => [n, gl.getUniformLocation(pr, n)]));
      for (const it of items.values()) it.bufs = null;
    },
    onRemove() { for (const it of items.values()) this.free(it); gl.deleteProgram(pr); },
    free(it) { for (const b of it.bufs || []) gl.deleteBuffer(b); it.bufs = null; },
    build(it) {
      const mesh = it.id ? glassMesh(it.id) : block(it);
      if (!mesh) return false;
      it.bufs = [mesh.T, mesh.E].map((d) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW); return b; });
      it.n = mesh.T.length / 9; it.ne = mesh.E.length / 3; it.floor = mesh.floor;
      return true;
    },
    render(g, args) {
      const now = performance.now(), dt = Math.min(60, now - last), over = [];
      last = now;
      if (!items.size) return;
      const vp = args.defaultProjectionData ? args.defaultProjectionData.mainMatrix : args.modelViewProjectionMatrix;
      gl.useProgram(pr);
      gl.uniform3f(u.u_sun, ...SUN);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE); gl.disable(gl.STENCIL_TEST);
      gl.enable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      for (const it of items.values()) {
        const M = matrixOf(vp, it);
        if (!M || (!it.bufs && !this.build(it))) continue;
        if (it.k !== it.to) { it.k = it.to ? Math.min(1, it.k + dt / FADE) : Math.max(0, it.k - dt / FADE); map.triggerRepaint(); }
        if (!it.to && !it.k) over.push(it);
        gl.uniformMatrix4fv(u.u_mvp, false, new Float32Array(M));
        // the edges, behind what is solid but not behind the building's own walls
        gl.bindBuffer(gl.ARRAY_BUFFER, it.bufs[1]);
        gl.enableVertexAttribArray(at.a_pos); gl.vertexAttribPointer(at.a_pos, 3, gl.FLOAT, false, 12, 0);
        gl.depthMask(false);
        gl.uniform4f(u.u_c, .2, .17, .15, 1); gl.uniform1f(u.u_a, LINE * (it.id ? 1 : it.k));
        gl.drawArrays(gl.LINES, 0, it.ne);
        gl.bindBuffer(gl.ARRAY_BUFFER, it.bufs[0]);
        [["a_pos", 0], ["a_nrm", 12], ["a_col", 24]].forEach(([n, o]) => { gl.enableVertexAttribArray(at[n]); gl.vertexAttribPointer(at[n], 3, gl.FLOAT, false, 36, o); });
        gl.uniform4f(u.u_c, 0, 0, 0, 0);
        gl.depthMask(true); gl.colorMask(false, false, false, false);
        gl.drawArrays(gl.TRIANGLES, 0, it.n);
        gl.depthMask(false); gl.colorMask(true, true, true, true);
        gl.uniform1f(u.u_a, it.id ? 1 - (1 - TINT) * it.k : TINT * it.k);
        gl.drawArrays(gl.TRIANGLES, 0, it.n);
        gl.disableVertexAttribArray(at.a_nrm); gl.disableVertexAttribArray(at.a_col);
      }
      gl.depthMask(true);
      if (over.length) { for (const it of over) drop(it); tell(); map.triggerRepaint(); }
    },
  };
}
