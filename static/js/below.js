// Two buttons beside 3D (Guy, 2027-01-01): what stands above the ground and what lies under it, both on at first, each off when
// it confuses. Never both off: turning the second one off brings the first back.
//   under off      the tunnels' layer off (ly-tun), the same switch as in the layers panel;
//   above off      buildings, building models and bridges go. Where there is a tunnel or a station to see, the ground itself fades too:
//   a pale sheet   laid over everything the map has drawn, with the tubes and the stations moved above it. Nothing is taken off the
//                  map, so no tile is read again and the way back is at once (hiding the layers one by one reads them all).
// On the ground (walk.js) everything is there as ever, and a tool's own drawing is never faded.
import { $ } from "./util.js";
import * as tunnels from "./tunnels.js";
import * as stations from "./stations.js";

const SHEET = [0.925, 0.935, 0.945], THICK = 0.83, LEAST = 12.5, FADE = 300;
const TALL = ["x-bm-3d", "x-brg-3d", "x-walk-in"], BLD = "building-3d";
let map = null, hooks = {}, off = false, now = false, later = "",      // off: above the ground is turned off; now: the sheet is down
  gl = null, pr = null, buf = null, at0 = 0, was = null;
const sheet = {
  id: "x-below", type: "custom", renderingMode: "2d",
  onAdd(m, g) { gl = g; pr = null; at0 = performance.now(); },
  onRemove() { if (pr) { gl.deleteProgram(pr); gl.deleteBuffer(buf); } pr = null; },
  render() {
    if (!pr) {
      pr = gl.createProgram();
      for (const [t, src] of [[gl.VERTEX_SHADER, "attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }"], [gl.FRAGMENT_SHADER, "precision mediump float; uniform vec4 c; void main() { gl_FragColor = c; }"]]) { const x = gl.createShader(t); gl.shaderSource(x, src); gl.compileShader(x); gl.attachShader(pr, x); }
      gl.linkProgram(pr); buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    }
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches, f = calm ? 1 : Math.min(1, (performance.now() - at0) / FADE), a = THICK * f, l = gl.getAttribLocation(pr, "p");
    gl.useProgram(pr); gl.uniform4f(gl.getUniformLocation(pr, "c"), ...SHEET.map((v) => v * a), a);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.depthMask(false);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
    if (f < 1) map.triggerRepaint();
  },
};

// layers come back to life while it is on (a new base map, models read late), so this is asked again whenever the map rests
function tall() {
  const gone = off && !hooks.ground();
  for (const id of TALL) { const l = map.getLayer(id); if (l && (l.visibility || "visible") !== (gone ? "none" : "visible")) map.setLayoutProperty(id, "visibility", gone ? "none" : "visible"); }
  if (!map.getLayer(BLD)) return;
  const o = map.getPaintProperty(BLD, "fill-extrusion-opacity");
  if (gone) { if (o !== 0) { was = o; map.setPaintProperty(BLD, "fill-extrusion-opacity", 0); } }
  else if (o === 0) map.setPaintProperty(BLD, "fill-extrusion-opacity", was === null ? undefined : was);
}
export const on = () => now;
/** What stands above the ground: shown (true) or not. -> is the sheet down now */
export function above(v) {
  if (off === !v) return now;
  off = !v;
  if (off) {
    hooks.entering();
    if (!tunnels.shown()) tunnels.show(true);
    document.dispatchEvent(new CustomEvent("topo:feature", { detail: { id: "below_ground", name: "הסתרת מה שמעל הקרקע" } }));      // analytics.js
  } else later = "";
  sync();
  return now;
}
/** Once more what is shown: after a move, another tool, the tunnels' layer, 2D, the ground. */
export function sync() {
  if (!map) return;
  if (off && !tunnels.shown()) off = false;
  const v = off && tunnels.ready() && hooks.explore() && map.getZoom() >= LEAST && (tunnels.inView(map.getBounds()) || !!stations.near());      // a station whose tunnels are only lines has its sheet too
  if (v !== now) {
    now = v;
    tunnels.cover(v ? sheet : null, () => setTimeout(sync));
    if (!v) stations.pick("");
    stations.below(v); map.triggerRepaint();
  }
  if (now && stations.picked()) { const s = stations.near(); if (s && !stations.groups(s).some((g) => g.id === stations.picked())) stations.pick(""); }      // a station without that level
  tall();
  hooks.basements?.(now);
  if (now) { tunnels.restack(); if (later) { const l = later; later = ""; stations.pick(l); } }
  bar();
}

// ---------- the buttons and the bar ----------
function bar() {
  for (const [id, v] of [["btn-above", !off], ["btn-under", tunnels.shown()]]) { $(id).classList.toggle("on", v); $(id).setAttribute("aria-pressed", String(v)); }
  $("bel-bar").hidden = !now;
  if (!now) return;
  const s = stations.near(), L = s ? stations.groups(s) : [], cur = stations.picked(), key = s ? s.n : "";
  $("bel-lv").hidden = !s;
  $("bel-name").textContent = s ? stations.title(s, stations.coast(s)) : "מתחת לקרקע";
  if ($("bel-lv").dataset.of !== key) {
    $("bel-lv").dataset.of = key;
    $("bel-lv").replaceChildren(...(s ? [["", "הכול"], ...L.map((g) => [g.id, g.name])] : []).map(([id, name]) => { const x = document.createElement("button"); x.type = "button"; x.className = "chip"; x.dataset.lv = id; x.textContent = name; return x; }));
  }
  for (const x of $("bel-lv").children) { const y = x.dataset.lv === cur; x.classList.toggle("on", y); x.setAttribute("aria-pressed", String(y)); if (y && s) $("bel-lv").scrollLeft += x.getBoundingClientRect().left - $("bel-lv").getBoundingClientRect().left - 40; }
  const g = L.find((x) => x.id === cur);
  $("bel-info").textContent = g ? stations.saying(s, g) : "מה שמעל הקרקע מוסתר. הרחובות נשארו חיוורים, להתמצאות.";
}
export function getState() { return off ? { on: 1, l: stations.picked() || later || null } : null; }
export async function setState(s) {
  if (!s || !s.on) return;
  off = true; later = s.l ? String(s.l) : "";
  await Promise.all([tunnels.load(), stations.load()]);
  sync();      // and again when the map rests, should the terrain still be on its way
}
export function init(m, h) {
  map = m; hooks = h;
  $("btn-above").onclick = () => above(off);
  $("btn-under").onclick = () => { const v = !tunnels.shown(); if (!v && off) above(true); tunnels.show(v); };
  $("bel-x").onclick = () => above(true);
  $("bel-lv").onclick = (e) => { const b = e.target.closest("button"); if (b) stations.pick(b.dataset.lv); };
  stations.onPick(bar);
  map.on("moveend", sync); map.on("idle", sync); map.on("terrain", () => setTimeout(sync));
  bar();
}
