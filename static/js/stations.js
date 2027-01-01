// Underground railway stations, drawn through the ground together with the tunnels (tunnels.js calls `swap`): halls, passages,
// shafts, escalators and platforms, each at the height its plan gives. Source: /api/stations (server/stations.py), OVER's
// over_station_elements. What a piece's card says about its height (read, calculated, assumed by us) comes with the data.
// The building above the ground is not here: it is one of the building models (bldmodels.js).
import { $ } from "./util.js";
import * as tunnels from "./tunnels.js";
const { esc, go, mul } = tunnels;

const ID = "x-sta-3d", IN = 13.5, FULL = 14.2, STEP = 16;      // STEP: metres between the ribs of a hall
let map = null, hooks = {}, T = null, PLANS = {}, asked = null, gl = null, pr = null, u = {}, at = [], M = null, ex = 1, sel = -1, broken = false;
// colour and how solid, by the piece, else by its kind
const LOOK = { platform: [0.98, 0.72, 0.22, 0.96], escalator: [0.16, 0.62, 0.60, 0.9], floor: [0.95, 0.93, 0.88, 0.5], track: [0.25, 0.28, 0.34, 0.85], vault: [0.30, 0.48, 0.78, 0.2], box: [0.42, 0.62, 0.84, 0.24],
  shaft: [0.55, 0.45, 0.72, 0.26], block: [0.80, 0.66, 0.46, 0.18], "escalator-tunnel": [0.30, 0.66, 0.66, 0.16], hall: [0.36, 0.60, 0.86, 0.22] };
const SHELL = new Set(["vault", "box", "shaft", "block"]);

// ---------- shapes, in metres from the station's middle ----------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const normal = (a, b, c) => { const p = sub(b, a), q = sub(c, a), n = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]], l = Math.hypot(...n) || 1; return n.map((v) => v / l); };
/** The triangles of a simple polygon, [[i, j, k], ...] (ear cutting: the outlines have some ten corners). */
export function ears(p) {
  const area = p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0), ix = p.map((_, i) => i), out = [];
  if (area < 0) ix.reverse();
  const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let left = 2 * ix.length; ix.length > 3 && left > 0; left--) {
    const i = ix.findIndex((_, k) => {
      const [a, b, c] = [ix.at(k - 1), ix[k], ix[(k + 1) % ix.length]].map((j) => p[j]);
      return turn(a, b, c) > 0 && !ix.some((j) => { const q = p[j]; return q !== a && q !== b && q !== c && turn(a, b, q) >= 0 && turn(b, c, q) >= 0 && turn(c, a, q) >= 0; });
    });
    if (i < 0) break;
    out.push([ix.at(i - 1), ix[i], ix[(i + 1) % ix.length]]); ix.splice(i, 1);
  }
  if (ix.length === 3) out.push([...ix]);
  return out;
}
// across a hall: [left to right 0..1, height 0..1], from the left foot over the arch to the right one
const ARCH = [[0, 0], ...Array.from({ length: 11 }, (_, i) => { const a = Math.PI * (1 - i / 10); return [0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a)]; }), [1, 0]], BOX = [[0, 0], [0, 1], [1, 1], [1, 0]];
/** One piece as triangles and lines: { tri: [[a, b, c, normal]], line: [[a, b]] }. q: its outline in metres. */
export function shape(kind, q, f, c) {
  const tri = [], line = [], put = (a, b, d) => tri.push([a, b, d, normal(a, b, d)]), quad = (a, b, d, e) => { put(a, b, d); put(a, d, e); };
  if (kind === "shaft" || kind === "block" || (kind === "floor" && q.length !== 4)) {
    const ring = (z) => q.map((p) => [...p, z]), lo = ring(f[0]), hi = ring(c[0]), flat = ears(q), area = q.reduce((s, a, i) => { const b = q[(i + 1) % q.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0);
    for (const [i, j, k] of flat) { put(hi[i], hi[j], hi[k]); if (kind !== "floor") put(lo[k], lo[j], lo[i]); }
    const rings = kind === "floor" ? [hi] : kind === "shaft" ? Array.from({ length: Math.max(2, Math.round((c[0] - f[0]) / 6)) + 1 }, (_, i, n = Math.max(2, Math.round((c[0] - f[0]) / 6))) => ring(f[0] + (c[0] - f[0]) * i / n)) : [lo, hi];
    for (const r of rings) r.forEach((p, i) => line.push([p, r[(i + 1) % r.length]]));
    for (let n = 1; n < rings.length; n++) q.forEach((_, i) => { const j = (i + 1) % q.length, [a, b, d, e] = [rings[n - 1][i], rings[n - 1][j], rings[n][j], rings[n][i]]; if (area > 0) quad(a, b, d, e); else quad(b, a, e, d); });
    if (kind === "block") q.forEach((_, i) => line.push([lo[i], hi[i]]));
    return { tri, line };
  }
  // from one end to the other: corners left and right at the first, right and left at the second
  const mix = (a, b, t) => a + (b - a) * t, L = Math.hypot((q[2][0] + q[3][0] - q[0][0] - q[1][0]) / 2, (q[2][1] + q[3][1] - q[0][1] - q[1][1]) / 2), n = Math.max(1, Math.round(L / STEP));
  const place = (t, w, v) => { const l = [mix(q[0][0], q[3][0], t), mix(q[0][1], q[3][1], t)], r = [mix(q[1][0], q[2][0], t), mix(q[1][1], q[2][1], t)], z = mix(f[0], f[1], t); return [mix(l[0], r[0], w), mix(l[1], r[1], w), mix(z, mix(c[0], c[1], t), v)]; };
  const thick = kind === "escalator" || kind === "floor" ? 1.2 : 0, flat = kind === "track", P = flat ? [[0, 1], [1, 1]] : kind === "vault" ? ARCH : BOX;
  const sec = (t) => P.map(([w, v]) => { const p = place(t, w, v); if (thick && !v) p[2] -= thick; return p; });
  let a = sec(0);
  const ends = (s, back) => { if (flat) return; for (let i = 2; i < s.length; i++) if (back) put(s[0], s[i], s[i - 1]); else put(s[0], s[i - 1], s[i]); };
  const rim = (s) => s.forEach((p, i) => { if (i || !flat) line.push([p, s[(i || s.length) - 1]]); });
  ends(a, true); rim(a);
  for (let k = 1; k <= n; k++) {
    const b = sec(k / n);
    for (let i = 0; i < a.length - (flat ? 1 : 0); i++) { const j = (i + 1) % a.length; quad(a[i], a[j], b[j], b[i]); }
    if (SHELL.has(kind) || k === n) rim(b);
    a = b;
  }
  ends(a, false);
  const along = (w, v) => line.push([place(0, w, v), place(1, w, v)]);
  for (const w of kind === "escalator" ? Array.from({ length: Math.max(1, Math.round(Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1]) / 1.8)) + 1 }, (_, i, m = Math.max(1, Math.round(Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1]) / 1.8))) => i / m) : flat ? [0.2, 0.8] : [0, 1]) along(w, SHELL.has(kind) ? 0 : 1);
  return { tri, line };
}
/** Whether a place lies in one of the platforms' halls: there the plan's tracks are drawn and not the tunnels of the base map's line. */
const inHall = (lng, lat) => !!T && T.some((s) => s.parts.some((x) => x.k.startsWith("cavern") && x.p.reduce((r, a, i) => { const b = x.p[(i + 1) % x.p.length]; return (a[1] > lat) !== (b[1] > lat) && lng < (b[0] - a[0]) * (lat - a[1]) / (b[1] - a[1]) + a[0] ? !r : r; }, false)));

// ---------- the layer ----------
const VS = `attribute vec3 c, n; attribute vec4 k; attribute float i; uniform mat4 m; uniform float ex, sel; varying vec3 nrm, pos; varying vec4 col;
void main() { pos = vec3(c.xy, c.z * ex); gl_Position = m * vec4(pos, 1.); nrm = n; col = k; if (i == sel) col = vec4(mix(k.rgb, vec3(1., .95, .55), .45), min(1., k.a * 1.9)); }`;
const FS = `precision highp float; uniform vec3 eye; uniform float al; uniform int line; varying vec3 nrm, pos; varying vec4 col;
void main() {
  if (line == 1) { gl_FragColor = vec4(col.rgb * .42, 1.) * al * .7; return; }
  float d = abs(dot(nrm, normalize(eye - pos))), lit = .74 + .34 * max(0., dot(nrm, vec3(-.4, .35, .85)));
  float a = col.a > .8 ? col.a : min(.9, col.a * (1. + 1.3 * pow(1. - d, 2.)));
  gl_FragColor = vec4(min(vec3(1.), col.rgb * lit), 1.) * a * al;
}`;
function make(s) {
  const mid = s.parts.flatMap((x) => x.p).reduce((a, p, _, all) => [a[0] + p[0] / all.length, a[1] + p[1] / all.length], [0, 0]);
  s.o = maplibregl.MercatorCoordinate.fromLngLat(mid); s.mu = s.o.meterInMercatorCoordinateUnits(); s.mid = mid;
  const V = [], E = [];
  s.mid3 = []; s.of = [];
  s.parts.forEach((x, i) => {
    const q = x.p.map((p) => { const c = maplibregl.MercatorCoordinate.fromLngLat(p); return [(c.x - s.o.x) / s.mu, (s.o.y - c.y) / s.mu]; }), { tri, line } = shape(x.t, q, x.f, x.c), K = LOOK[x.k] || LOOK[x.t];
    for (const [a, b, c, n] of tri) { for (const p of [a, b, c]) V.push(...p, ...n, ...K, i); s.mid3.push([0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3)); s.of.push(i); }
    for (const [a, b] of line) for (const p of [a, b]) E.push(...p, 0, 0, 1, ...K, i);
  });
  s.v = V;
  const put = (kind, data) => { const b = gl.createBuffer(); gl.bindBuffer(kind, b); if (data) gl.bufferData(kind, new Float32Array(data), gl.STATIC_DRAW); return b; };
  s.b = [put(gl.ARRAY_BUFFER, V), put(gl.ARRAY_BUFFER, E), gl.createBuffer()]; s.lines = E.length / 11;
  s.order = s.mid3.map((_, i) => i); s.index = new Uint16Array(s.order.length * 3);
}
const layer3d = {
  id: ID, type: "custom", renderingMode: "3d",
  onAdd(m, g) { gl = g; pr = null; },
  onRemove() { if (T) for (const s of T) { if (s.b) s.b.forEach((b) => gl.deleteBuffer(b)); s.b = s.m = null; } if (pr) gl.deleteProgram(pr); pr = null; },
  program() {
    pr = gl.createProgram();
    for (const [t, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const x = gl.createShader(t); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) console.error("stations:", gl.getShaderInfoLog(x)); gl.attachShader(pr, x); }
    gl.linkProgram(pr);
    u = Object.fromEntries(["m", "eye", "ex", "sel", "al", "line"].map((k) => [k, gl.getUniformLocation(pr, k)]));
    at = [["c", 3, 0], ["n", 3, 12], ["k", 4, 24], ["i", 1, 40]].map(([k, n, o]) => [gl.getAttribLocation(pr, k), n, o]);
  },
  // an error here would stop the whole map from drawing: this layer goes off instead
  render(g, args) { if (broken) return; try { this.draw(args); } catch (e) { broken = true; console.error("stations:", e); } },
  draw(args) {
    const z = map.getZoom();
    for (const s of T || []) s.m = null;
    if (!T || z <= IN || !hooks.roads() || !map.terrain) return;
    const vp = args.defaultProjectionData ? args.defaultProjectionData.mainMatrix : args.modelViewProjectionMatrix, b = map.getBounds();
    ex = map.terrain.exaggeration;
    for (const [n, s] of T.entries()) {
      const p = s.parts[0].p[0];
      if (p[0] < b.getWest() - 0.01 || p[0] > b.getEast() + 0.01 || p[1] < b.getSouth() - 0.01 || p[1] > b.getNorth() + 0.01) continue;
      if (!pr) this.program();
      if (!s.b) make(s);
      const m = s.m = mul(vp, [s.mu, 0, 0, 0, 0, -s.mu, 0, 0, 0, 0, s.mu, 0, s.o.x, s.o.y, 0, 1]), eye = tunnels.eyeOf(m);
      // what is farther first, since the pieces are seen through each other
      const far = s.mid3.map((c) => (c[0] - eye[0]) ** 2 + (c[1] - eye[1]) ** 2 + (c[2] * ex - eye[2]) ** 2);
      s.order.sort((i, j) => far[j] - far[i]);
      s.order.forEach((t, i) => { s.index[i * 3] = t * 3; s.index[i * 3 + 1] = t * 3 + 1; s.index[i * 3 + 2] = t * 3 + 2; });
      gl.useProgram(pr);
      gl.uniformMatrix4fv(u.m, false, new Float32Array(m)); gl.uniform3f(u.eye, ...eye); gl.uniform1f(u.ex, ex); gl.uniform1f(u.sel, n === 0 ? sel : -1);
      gl.uniform1f(u.al, tunnels.opacity() * Math.min(1, (z - IN) / (FULL - IN)));
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.CULL_FACE); gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
      for (const line of [0, 1]) {
        gl.uniform1i(u.line, line); gl.bindBuffer(gl.ARRAY_BUFFER, s.b[line]);
        for (const [l, k, o] of at) if (l >= 0) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, k, gl.FLOAT, false, 44, o); }
        if (line) { gl.drawArrays(gl.LINES, 0, s.lines); continue; }
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, s.b[2]); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, s.index, gl.DYNAMIC_DRAW);
        gl.drawElements(gl.TRIANGLES, s.index.length, gl.UNSIGNED_SHORT, 0);
      }
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
    }
  },
};

// ---------- the card ----------
// the piece under a click: what one stands on before the walls around it, and the nearest of those
function hit(pt) {
  const cv = map.getCanvas(), W = cv.clientWidth, H = cv.clientHeight;
  let best = null;
  for (const s of T || []) if (s.m) {
    const m = s.m, v = s.v, to = (i) => { const x = v[i], y = v[i + 1], z = v[i + 2] * ex, w = m[3] * x + m[7] * y + m[11] * z + m[15]; return w > 0 && [((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) / 2 * W, (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) / 2 * H, w]; };
    for (let t = 0; t < s.of.length; t++) {
      const [a, b, c] = [0, 11, 22].map((k) => to(t * 33 + k));
      if (!a || !b || !c) continue;
      const side = (p, q) => (q[0] - p[0]) * (pt.y - p[1]) - (q[1] - p[1]) * (pt.x - p[0]), d = [side(a, b), side(b, c), side(c, a)];
      if (!(d.every((x) => x >= 0) || d.every((x) => x <= 0))) continue;
      const wall = SHELL.has(s.parts[s.of[t]].t) ? 1 : 0, w = a[2];
      if (!best || wall < best.wall || (wall === best.wall && w < best.w)) best = { s, i: s.of[t], wall, w };
    }
  }
  return best;
}
const m1 = (v) => v.toLocaleString("he-IL", { minimumFractionDigits: 1, maximumFractionDigits: 1 }), HOW = { read: "נקרא מהתוכנית", calculated: "חושב לפי התוכנית", assumed: "כולל הנחה" };
/** The levels from the street down: [[name, height]]. */
export function levels(s) {
  const of = (k) => s.parts.find((x) => x.k === k), out = [["הרחוב", s.street]];
  for (const [k, n] of [["floor-entrance", "קומת הכניסה"], ["floor-passengers", "אולם הנוסעים"], ["hall", "האולם המרכזי"]]) { const x = of(k); if (x) out.push([n, x.f[0]]); }
  return [...out, ["הרציפים", s.platform]];
}
export function hide() { const c = $("sta-card"); if (c) c.hidden = true; if (sel >= 0) { sel = -1; if (map) map.triggerRepaint(); } }
export function onMapClick(e) {
  hide();
  const h = map.getLayer(ID) && map.getZoom() >= FULL && hit(e.point);
  if (!h) return false;
  const { s } = h, x = s.parts[h.i], span = (v) => (Math.abs(v[0] - v[1]) < 0.3 ? m1(v[0]) : m1(Math.max(...v)) + " עד " + m1(Math.min(...v)));
  sel = h.i; map.triggerRepaint();
  $("sta-card-body").innerHTML = `<b>${esc(s.n)}</b><dl><dt>עומק הרציפים מתחת לרחוב</dt><dd>כ-${Math.round(s.street - s.platform)} מ'</dd><dt>אורך הרציפים</dt><dd>${s.L} מ'</dd></dl>` +
    `<table class="sta-lv"><thead><tr><th>מפלס</th><th>מעל פני הים</th><th>מתחת לרחוב</th></tr></thead><tbody>${levels(s).map(([n, v]) => `<tr><td>${n}</td><td>${m1(v)}</td><td>${v === s.street ? "" : m1(s.street - v)}</td></tr>`).join("")}</tbody></table>` +
    `<p class="sta-part"><b>${esc(x.n)}</b><br>${SHELL.has(x.t) ? `רצפה ${span(x.f)}, תקרה ${span(x.c)} מ' מעל פני הים` : `בגובה ${span(x.c)} מ' מעל פני הים`}. ${HOW[x.how]}: ${esc(x.sheet)}.${x.note ? " " + esc(x.note) + "." : ""}</p>` +
    `<div class="row"><button type="button" class="btn" id="sta-side">מבט מהצד</button>${hooks.building ? '<button type="button" class="btn" id="sta-up">הצגת המבנה שלמעלה</button>' : ""}</div>` +
    `<p class="osm-src"><b>מקור התצוגה</b><br>${Object.entries(PLANS).filter(([k]) => s.parts.some((p) => p.pl === k)).map(([k, p]) => (p.u ? go(p.u, esc(p.n + " (" + k + ")")) : esc(p.n))).join("<br>")}<br>` +
    `נקרא מהתוכניות בעזרת מודל שפה (AI), דרך גרסאות לעם. זה מה שתוכנן, ולא מדידה של מה שנבנה. ${go("/help#station", "מה נקרא ומה הונח")}</p>`;
  $("sta-side").onclick = () => look(s);
  if (hooks.building) $("sta-up").onclick = (b) => { b.target.disabled = true; hooks.building(); };      // the building models come on, the view stays
  $("sta-card").hidden = false;
  return true;
}
/** Along the station from its side, where its depth is seen. */
function look(s) {
  const p = s.parts.find((x) => x.t === "platform").p, k = Math.cos(p[0][1] * Math.PI / 180), turn = Math.atan2((p[3][0] - p[0][0]) * k, p[3][1] - p[0][1]) * 180 / Math.PI;
  const ll = [s.parts[0].p, s.parts.find((x) => x.t === "platform").p].flat().reduce((a, q, _, all) => [a[0] + q[0] / all.length, a[1] + q[1] / all.length], [0, 0]);
  map.flyTo({ center: ll, zoom: matchMedia("(max-width: 720px)").matches ? 15.8 : 16.6, pitch: 74, bearing: turn - 90, maxDuration: 4000, offset: hooks.offset() });
}
export const fly = async () => { await load(); if (T && T[0]) look(T[0]); };

// ---------- wiring ----------
function load() {
  return T || asked || (asked = fetch("/api/stations?v=1").then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (!d || !d.ready || !d.t.length) return null;
    T = d.t; PLANS = d.plans || {};
    if ($("sta-go")) $("sta-go").hidden = false;
    tunnels.join({ id: ID, layer: layer3d, hole: inHall, off: hide });
    return T;
  }).catch(() => null));
}
export function init(m, h) {
  map = m; hooks = h;
  $("sta-card-x").onclick = hide;
  if ($("sta-go")) $("sta-go").onclick = fly;
  const near12 = () => { if (map.getZoom() >= 12) { load(); map.off("moveend", near12); } };
  map.on("moveend", near12); map.once("idle", near12);
}
