// The roofs of the building models painted from Esri's aerial photo (docs/model-textures-research.md on branch claude/model-textures-research-6ed2bb). Only here, in the
// browser and while the map is open: the tiles come straight from Esri as for the photo base, nothing is kept or sent on,
// and the downloads and OVER's copies of the models stay plain (bldexport.js knows nothing of this file).
//
// The satellite looks at an angle, so a roof lies in the photo away from its building's foot. In one satellite photo the
// shift is the same everywhere: a point x, y, z of a model (metres; z above 0.00) lies at x, y + o + L * z.
// FIT holds o and L per photo, by its date (what Esri's identify answers for the place). When Esri replaces a photo its
// date is not here: then only low buildings are painted, and only where the outline is plainly found in the photo.
// A new photo gets a line by laying the outlines of some ten buildings of different heights on it (CLAUDE.md says how).
// On top of that each building is moved by up to REACH metres to where its outline fits the photo's edges best.
import { tile } from "./imagery.js";

const FIT = {
  20250103: { o: [.9, .5], L: [-.38, -.18] },       // Jerusalem
  20250204: { o: [0, 0], L: [-.08, -.21] },         // Jerusalem, a strip in it (one tall building)
  20231106: { o: [-.56, .5], L: [.08, -.09] },      // Tel Aviv
  20231021: { o: [0, 0], L: [.05, .11] },           // Tel Aviv, a part
  20250226: { o: [-.4, .3], L: [0, 0] },            // Jaffa; low buildings only
  20250228: { o: [1.2, -2], L: [.08, -.445] },      // Haifa
  20230515: { o: [-1.2, -1.4], L: [.56, -.1] },     // Beer Sheva
  20241107: { o: [0, 0], L: [.42, .12] },           // Beer Sheva, a part; low buildings only
  20241224: { o: [0, 0], L: [.46, -.44] },          // Beer Sheva, a part; low buildings only
};
// The communities attacked on 7 October (Guy, 2026-12-26: painted too). The photo there is from early 2025, so it shows the
// roofs as they were then. All is low, close together and under trees: one fixed shift, checked by eye on all 292 models,
// lies better than settle(). A photo with no line here (Esri replaced it) is not used until it has been looked at.
const AREA = {
  neg: { 20250125: { o: [-.4, 2.4], L: [0, 0] }, 20250109: { o: [-1.2, 0], L: [0, 0] } },      // Beeri; Nir Oz
  hof: { 20250125: { o: [-.2, 1.6], L: [0, 0] }, 20250227: { o: [0, .5], L: [0, 0] }, 20250327: { o: [0, .5], L: [0, 0] } },
};
// Buildings of 7 October that are not there in the photo (bare ground): their roofs stay plain. Look at every new model
// (the sheet of roof_fit.py) and add those with no roof.
const GONE = new Set([...["151596-592631", "152004-592725", "151942-592748", "151601-592418", "151570-592412", "151556-592549", "151725-592649", "151591-592549", "151606-592550", "151583-592552", "151782-592529", "151840-592588", "151816-592568",
  "151863-592568", "151843-592544", "151886-592546", "151397-592612", "151387-592581", "151445-592533", "151470-592748", "151477-592533", "151473-592461", "151596-592645"].map((k) => "neg-beeri-" + k),
  // Nir Oz: under trees, in shade or not seen, so there is no roof to take from the photo
  ...["142931-580002", "142844-580150", "142959-579891", "142933-579857", "143053-580219", "143016-580209"].map((k) => "neg-nir-oz-" + k)]);
const PLAIN = ["basement", "balcony"];              // a basement's top is the yard, a balcony is too small
const REACH = 4, M_LAT = 110900, R = Math.PI / 180, WORLD = 40075016.686;
const small = matchMedia("(max-width: 760px), (pointer: coarse)").matches;
const ROOM = (small ? 48 : 160) * 2 ** 20;          // bytes of textures kept, but never less than what is on screen
export const paintable = (f) => !PLAIN.includes(f.k);

// ---------- which photo is it ----------
const photos = [];                                  // { date, max, rings } of the photos met so far
const asking = new Map();
function within([x, y], rings) {
  let c = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
  return c;
}
async function photoAt(p) {
  for (;;) {
    const known = photos.find((q) => within(p, q.rings));
    if (known) return known;
    const k = p.map((v) => Math.floor(v / .02)).join();     // neighbours wait for one answer: it brings the photo's whole outline
    if (!asking.has(k)) { const a = identify(p).finally(() => asking.delete(k)); asking.set(k, a); return a; }
    await asking.get(k);
  }
}
async function identify([x, y]) {
  const e = .0006, r = await fetch("https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/identify?f=json&geometryType=esriGeometryPoint&sr=4326&layers=visible:0&tolerance=0"
    + `&geometry=${x.toFixed(5)},${y.toFixed(5)}&mapExtent=${[x - e, y - e, x + e, y + e].map((v) => v.toFixed(5))}&imageDisplay=600,600,96&returnGeometry=true&geometryPrecision=5`);
  if (!r.ok) throw new Error("photo " + r.status);
  const a = ((await r.json()).results || [])[0], at = a && a.attributes;
  if (!at) throw new Error("photo: no answer");
  const q = { date: String(at["DATE (YYYYMMDD)"] || ""), max: Math.min(19, Math.max(16, +at.MaxMapLevel || 18)), rings: (a.geometry && a.geometry.rings) || [] };
  if (q.rings.length) photos.push(q);
  return q;
}

// ---------- the piece of the photo under one model ----------
const bitmaps = new Map();                          // "z/y/x" -> promise of a picture; the last 160
function bitmap(z, y, x) {
  const k = `${z}/${y}/${x}`;
  let p = bitmaps.get(k);
  if (p) bitmaps.delete(k);
  else { p = tile(z, y, x).then((b) => createImageBitmap(new Blob([b]))); p.catch(() => bitmaps.delete(k)); }
  bitmaps.set(k, p);
  if (bitmaps.size > 160) { const [old] = bitmaps.keys(); bitmaps.delete(old); }
  return p;
}
const world = (z, md) => {                          // metres of the model -> pixels of the photo at zoom z
  const N = 256 * 2 ** z, cos = Math.cos(md.at[1] * R), s = Math.sin(md.at[1] * R);
  const cx = (md.at[0] / 360 + .5) * N, cy = (.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * N;
  return { cx, cy, kx: N / (360 * 111320 * cos), ky: N / (360 * M_LAT * cos), mpp: (WORLD * cos) / N };
};
async function crop(md, fit, zMax) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const f of md.f) if (paintable(f)) for (const p of f.r[0]) {
    const x = p[0] + fit.o[0] + fit.L[0] * f.t, y = p[1] + fit.o[1] + fit.L[1] * f.t;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (!(x1 > x0)) return null;
  const m = REACH + 3;
  x0 -= m; y0 -= m; x1 += m; y1 += m;
  let z = zMax;
  while (z > 15 && Math.max(x1 - x0, y1 - y0) / world(z, md).mpp > 1600) z--;
  const w = world(z, md), px = Math.floor(w.cx + x0 * w.kx), py = Math.floor(w.cy - y1 * w.ky), W = Math.ceil(w.cx + x1 * w.kx) - px, H = Math.ceil(w.cy - y0 * w.ky) - py;
  const c = new OffscreenCanvas(W, H), g = c.getContext("2d", { willReadFrequently: true }), jobs = [];
  for (let ty = Math.floor(py / 256); ty * 256 < py + H; ty++) for (let tx = Math.floor(px / 256); tx * 256 < px + W; tx++)
    jobs.push(bitmap(z, ty, tx).then((b) => g.drawImage(b, tx * 256 - px, ty * 256 - py, 256, 256)));
  await Promise.all(jobs);
  return { c, g, W, H, w, ox: w.cx - px, oy: w.cy - py, z };
}
// How well an outline lies on the photo's edges, moved by dx, dy metres: the slope of the brightness across it.
// { d: the best small move, sure: how far it stands out of the others, in standard deviations }
function settle(k, md, fit) {
  const f = md.f.filter(paintable).reduce((a, b) => (b.a * Math.max(b.t, .1) > a.a * Math.max(a.t, .1) ? b : a)), { W, H, w } = k, D = k.g.getImageData(0, 0, W, H).data;
  const G = new Float32Array(W * H);
  for (let i = 0; i < G.length; i++) G[i] = Math.log1p(.299 * D[i * 4] + .587 * D[i * 4 + 1] + .114 * D[i * 4 + 2]);
  const P = [], r = f.r[0];
  r.forEach((p, i) => {
    const q = r[(i + 1) % r.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    for (let t = .25; t < l; t += .5) P.push([k.ox + (p[0] + ((q[0] - p[0]) * t) / l + fit.o[0] + fit.L[0] * f.t) * w.kx, k.oy - (p[1] + ((q[1] - p[1]) * t) / l + fit.o[1] + fit.L[1] * f.t) * w.ky, (q[1] - p[1]) / l, (q[0] - p[0]) / l]);
  });
  const skip = Math.ceil(P.length / 700), S = [], N = 6 / .5;
  for (let a = -N; a <= N; a++) for (let b = -N; b <= N; b++) {
    const dx = b * .5 * w.kx, dy = -a * .5 * w.ky;
    let s = 0, n = 0;
    for (let i = 0; i < P.length; i += skip) {
      const x = Math.floor(P[i][0] + dx), y = Math.floor(P[i][1] + dy);
      n++;
      if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) continue;
      const j = y * W + x;
      s += Math.min(.12, Math.abs(((G[j + 1] - G[j - 1]) * P[i][2] + (G[j + W] - G[j - W]) * P[i][3]) / 2));
    }
    S.push([b * .5, a * .5, s / (n || 1)]);
  }
  const mean = S.reduce((a, s) => a + s[2], 0) / S.length, dev = Math.sqrt(S.reduce((a, s) => a + (s[2] - mean) ** 2, 0) / S.length) || 1;
  let best = [0, 0], top = -Infinity, sure = 0;
  for (const [x, y, v] of S) {
    const z = (v - mean) / dev, e = Math.hypot(x, y);
    if (e <= REACH && z - e * e / 18 > top) { top = z - e * e / 18; best = [x, y]; sure = z; }
  }
  return { d: sure > 2 ? best : [0, 0], sure };
}

// ---------- the queue and the textures ----------
let now = [], busy = 0, bytes = 0, drop = [], again = () => {};
const have = new Set();                             // the models with a texture
/** Called for every model drawn, every frame: its photo once it is there ({ tex, box, lean, date }), else null and it is asked for. */
export function roof(md, zoom, repaint) {
  again = repaint;
  md.phSeen = performance.now();
  const lod = small || zoom < 16.8 ? 18 : 19, ph = md.ph;
  if ((!ph || (ph.lod < lod && !ph.no)) && !md.phWait && !(md.phErr > performance.now())) { md.phWait = lod; now.push(md); setTimeout(next); }
  return ph && ph.tex ? ph : ph && ph.c ? ph : null;
}
function next() {
  now = now.filter((md) => performance.now() - md.phSeen < 1500 || void (md.phWait = 0));      // out of view by now
  while (busy < 4 && now.length) {
    const md = now.shift();
    busy++;
    make(md).catch(() => { md.phErr = performance.now() + 60e3; }).finally(() => { busy--; md.phWait = 0; next(); });
  }
}
async function make(md) {
  if (GONE.has(md.id)) { md.ph = { no: true, lod: 99 }; return; }
  const lod = md.phWait, q = await photoAt(md.mid), area = AREA[md.id.slice(0, 3)], known = (area || FIT)[q.date], fit = known || { o: [0, 0], L: [0, 0] }, top = Math.max(...md.f.filter(paintable).map((f) => f.t), 0);
  const no = () => { if (!md.ph) md.ph = { no: true, lod }; };
  if (!known && (area || top > 9)) return no();
  const k = await crop(md, fit, Math.min(lod, q.max));
  if (!k) return no();
  const s = area ? { d: [0, 0], sure: 9 } : settle(k, md, fit);
  // newer than the photo, perhaps: a building site or the field before it. Shown only when its outline is there.
  if (s.sure < (!known ? 3.5 : +q.date.slice(0, 4) - (parseInt(md.year, 10) || 0) <= 4 ? 2.6 : -9)) return no();
  await new Promise((r) => setTimeout(r));
  const w = k.w;
  if (md.ph && md.ph.tex) drop.push(md.ph);
  md.ph = { lod, c: k.c, date: q.date, lean: [fit.o[0] + s.d[0], fit.o[1] + s.d[1], ...fit.L], size: (k.W * k.H * 16) / 3,
    box: [k.ox / k.W, k.oy / k.H, w.kx / k.W, -w.ky / k.H], sure: s.sure, d: s.d };
  again();
}
/** The texture of a photo, made on its first use in a frame. */
export function texture(gl, md) {
  const ph = md.ph;
  if (!ph.tex) {
    ph.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, ph.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ph.c);
    ph.c = null;
    const two = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;      // WebGL 1 has no mipmaps for such sizes
    if (two) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, two ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const x = gl.getExtension("EXT_texture_filter_anisotropic");
    if (x) gl.texParameterf(gl.TEXTURE_2D, x.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    have.add(md); bytes += ph.size;
  }
  return ph.tex;
}
/** Once a frame: lets go of replaced textures, and of the longest unseen ones past ROOM. */
export function tidy(gl) {
  for (const ph of drop.splice(0)) { gl.deleteTexture(ph.tex); bytes -= ph.size; }
  if (bytes <= ROOM) return;
  const t = performance.now() - 2000;
  for (const md of [...have].filter((m) => m.phSeen < t).sort((a, b) => a.phSeen - b.phSeen)) {
    if (bytes <= ROOM) break;
    gl.deleteTexture(md.ph.tex); bytes -= md.ph.size; md.ph = null; have.delete(md);
  }
}
/** The map lost its GL objects (a new layer or context), or the photos were turned off. */
export function clear(gl) {
  if (gl) for (const md of have) if (md.ph && md.ph.tex) gl.deleteTexture(md.ph.tex);
  for (const md of have) md.ph = null;
  have.clear(); drop = []; bytes = 0;
}
export const stats = () => ({ textures: have.size, mb: +(bytes / 2 ** 20).toFixed(1), waiting: now.length + busy });
