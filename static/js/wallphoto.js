// The walls of the tall towers painted from satellite photos (Guy, 2026-12-27). The satellite looks at an angle, so a photo
// shows a tower's walls too: a point x, y, z of the model lies in it at x, y + o + L * z (roofphoto.js), and the walls that
// face the satellite can be read from it. Like the roofs: only in the browser, live from Esri, never in the downloads.
//
// VIEWS holds, for each area, the photos that see walls well. Over Tel Aviv today's photo was taken almost straight from above,
// so two older ones are read from Esri's Wayback archive (`rel`), which look from the north-west and the south-west.
// A wall that no photo sees is ASSUMED to look like one that is seen: it takes the picture of the opposite wall (Guy's
// decision), and the card says so. A tower newer than a photo is never painted from it.
import { crop, settle, texture } from "./roofphoto.js";

const VIEWS = [
  { box: [34.74, 32.03, 34.86, 32.13], photos: [
    { rel: 12457, date: "20230407", o: [1.47, -1.18], L: [.328, .285], w: 1 },
    { rel: 5314, date: "20190719", o: [.3, 1.17], L: [.503, -.393], w: .8 }] },
  { box: [35.1, 31.7, 35.3, 31.87], photos: [
    { rel: 0, date: "20250103", o: [.9, .5], L: [-.38, -.18], w: 1 },
    { rel: 49849, date: "20231023", o: [.52, 4.73], L: [.613, .075], w: 1 }] },
];
const TALL = 60;                                     // metres of the highest storey above 0.00; lower ones show little
const SEEN = .45;                                    // the cosine between a wall and the satellite's side, from which it is read
const PLAIN = new Set(["p-2004-0659", "p-1963-0132", "p-1963-0132.1", "p-2014-0461", "p-2022-0011", "p-2007-0700"]);                           // looked at: a bridge, building sites in the photo, walls that smear
const SAME = Math.cos(16 * Math.PI / 180), BEND = Math.cos(13 * Math.PI / 180);

const viewOf = ([x, y]) => VIEWS.find(({ box: b }) => x > b[0] && x < b[2] && y > b[1] && y < b[3]);
const top = (md) => Math.max(...md.f.filter((f) => f.k !== "basement").map((f) => f.t));
let busy = 0;

/** Every frame, for a model in view: the photos of its walls once they are here ([{ ph }], in the order of mesh's runs), else null. */
export function walls(md, zoom, repaint) {
  if (md.wNo || zoom < 15) return null;
  const now = performance.now();
  if (md.wall) {
    for (const h of md.wall) h.phSeen = now;
    if (md.wall.every((h) => h.ph)) return md.wall;
    md.wall = null; md.buf = null;                    // let go meanwhile: read again
  }
  if (md.wWait || busy >= 3 || md.wErr > now) return null;
  const v = !PLAIN.has(md.id) && viewOf(md.mid);
  if (!v || top(md) < TALL) { md.wNo = true; return null; }
  md.wWait = true; busy++;
  make(md, v).then((w) => { if (w.length) { md.wall = w; md.buf = null; } else md.wNo = true; })
    .catch(() => { md.wErr = performance.now() + 60e3; }).finally(() => { md.wWait = false; busy--; repaint(); });
  return null;
}
async function make(md, v) {
  const out = [], year = parseInt(md.year, 10) || 0;
  for (const p of v.photos) {
    const age = +p.date.slice(0, 4) - year, k = await crop(md, p, 18, p.rel, true);
    if (!k) continue;
    const s = await settle(k, md, p);
    if (age < 1 || s.sure < (age < 3 ? 2.6 : age < 6 ? 1.9 : 1.5)) continue;       // not built yet, or the outline is not there
    const lean = [p.o[0] + s.d[0], p.o[1] + s.d[1], ...p.L];
    out.push({ L: p.L, w: p.w, phSeen: performance.now(), ph: { c: k.c, date: p.date, lean, size: (k.W * k.H * 16) / 3, box: [k.ox / k.W, k.oy / k.H, k.w.kx / k.W, -k.w.ky / k.H], sure: s.sure, d: s.d } });
  }
  return out;
}
export { texture };

// ---------- which photo, and which part of it, each wall takes ----------
/** The straight stretches of a ring, each a wall: { a, b, l, n, e: [[edge, from, to]...] } with n pointing out. */
function stretches(r, flip) {
  const E = r.map((p, i) => { const q = r[(i + 1) % r.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1e-6; return { p, q, l, n: [(flip * (q[1] - p[1])) / l, (flip * (p[0] - q[0])) / l] }; });
  const same = (a, b, c) => a.n[0] * b.n[0] + a.n[1] * b.n[1] > c, N = E.length;
  let s = E.findIndex((e, i) => !same(e, E[(i + N - 1) % N], BEND));
  if (s < 0) s = 0;
  const out = [];
  for (let j = 0; j < N; j++) {
    const i = (s + j) % N, e = E[i], w = out[out.length - 1];
    if (w && same(e, w.first, BEND) && same(e, w.last, BEND)) { w.e.push([i, w.l, w.l + e.l]); w.l += e.l; w.b = e.q; w.last = e; }
    else out.push({ a: e.p, b: e.q, l: e.l, first: e, last: e, e: [[i, 0, e.l]] });
  }
  for (const w of out) { const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], d = Math.hypot(dx, dy) || 1; w.n = w.l < 1.05 * d ? [(flip * dy) / d, (flip * -dx) / d] : w.first.n; }
  return out;
}
const area = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
/** One photo for each direction of the whole tower, so that a wall that turns a little from storey to storey keeps its photo. */
function chooser(md) {
  const D = [];
  for (const f of md.f) if (f.k !== "basement") for (const w of stretches(f.r[0], Math.sign(area(f.r[0])) || 1)) {
    const d = D.find((q) => q.n[0] * w.n[0] + q.n[1] * w.n[1] > .985), m = w.l * (f.t - f.b);
    if (d) d.m += m; else D.push({ n: w.n, m });
  }
  D.sort((a, b) => b.m - a.m);
  const lead = [];
  for (const d of D) {
    if (lead.some((q) => q.n[0] * d.n[0] + q.n[1] * d.n[1] > SAME)) continue;
    let best = -1, top = 0;
    md.wall.forEach((h, i) => { const l = Math.hypot(...h.L), g = -(d.n[0] * h.L[0] + d.n[1] * h.L[1]) / l; if (g > SEEN && g * h.w > top) { top = g * h.w; best = i; } });
    lead.push({ n: d.n, k: best });
  }
  return (n) => lead.reduce((a, q) => { const c = q.n[0] * n[0] + q.n[1] * n[1]; return c > a.c ? { c, k: q.k } : a; }, { c: -2, k: -1 }).k;
}
/** For the storeys of a tower: ring => for each edge the pieces [{ k, p, q, s, e }], from p to q, painted from s to e of photo k; k -1 stays plain. */
export function plan(md) {
  const of = chooser(md), kept = new Map(), high = top(md) * .5;
  // the podium: a storey much wider than those of the tower. Its walls are behind trees and cars in the photo, so they stay plain
  const wide = md.f.filter((f) => f.k !== "basement" && f.t > high).map((f) => Math.abs(area(f.r[0]))).sort((a, b) => b - a)[0] * .75;
  return (r) => {
    if (Math.abs(area(r)) > wide * 1.5) return null;
    const key = JSON.stringify(r);
    if (kept.has(key)) return kept.get(key);
    const W = stretches(r, Math.sign(area(r)) || 1), out = r.map(() => []);
    for (const w of W) w.k = of(w.n);
    for (const w of W) {
      let d = w, n = 1;
      if (w.k < 0) {
        // not seen: the opposite wall first, and one of about the same length
        const c = W.filter((q) => q.k >= 0 && q.l > w.l * .2).map((q) => [q, -(q.n[0] * w.n[0] + q.n[1] * w.n[1]) + .6 * (Math.min(q.l, w.l) / Math.max(q.l, w.l))]).sort((a, b) => b[1] - a[1])[0];
        if (!c) { for (const [i] of w.e) out[i].push({ k: -1, p: r[i], q: r[(i + 1) % r.length] }); continue; }
        d = c[0];
        n = Math.max(1, Math.round(w.l / d.l / 1.1));           // much longer than its source: the picture again, mirrored, not stretched
      }
      const crop = w !== d && w.l < d.l * .67 ? w.l / d.l : 1, at = (u) => {     // much shorter: the middle of the source at its own size
        let t = (u / w.l) * n; const m = Math.min(n - 1, Math.floor(t + 1e-9)); t -= m; if (m % 2) t = 1 - t;
        t = .5 + (t - .5) * crop;
        return [d.a[0] + (d.b[0] - d.a[0]) * t, d.a[1] + (d.b[1] - d.a[1]) * t];
      };
      for (const [i, u0, u1] of w.e) {
        const p = r[i], q = r[(i + 1) % r.length];
        if (w === d) { out[i].push({ k: d.k, p, q, s: p, e: q }); continue; }
        const cut = [u0]; for (let m = 1; m < n; m++) { const c = (w.l * m) / n; if (c > u0 + .01 && c < u1 - .01) cut.push(c); } cut.push(u1);
        for (let j = 0; j + 1 < cut.length; j++) {
          const x = (u) => { const t = (u - u0) / (u1 - u0 || 1); return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]; }, e = (cut[j + 1] - cut[j]) * 1e-4;
          out[i].push({ k: d.k, p: x(cut[j]), q: x(cut[j + 1]), s: at(cut[j] + e), e: at(cut[j + 1] - e) });
        }
      }
    }
    kept.set(key, out);
    return out;
  };
}
/** The dates of the photos on its walls, newest first, for the card. */
export const dates = (md) => (md.wall || []).map((h) => h.ph && h.ph.date).filter(Boolean).sort().reverse();
