// The aircraft as seen from the ground view (walk.js): each one is drawn where it is in the sky, by the direction and the
// angle from the viewer's eye, on a canvas over the map. The layer's own icons lie on the ground and are put away meanwhile.
// An aircraft 30 km off would be a dot, so it is drawn at a least size; its direction, height and course are the reported ones.
// Nothing hides an aircraft here, also when a building or a hill stands in between. The list comes from aircraft.js.
const RAD = Math.PI / 180, M_LAT = 111320, FT = 0.3048;
export const FAR_M = 150000, FAR_GROUND_M = 8000;
const LEAST = 46;          // px, the smallest wing span of a large aircraft

/** Where a point e, n, u (metres east, north and up of the eye) falls on the screen: [x, y, depth], null when it is behind. */
export function project([e, n, u], c) {
  const b = c.b * RAD, p = c.p * RAD, r = (c.roll || 0) * RAD, sb = Math.sin(b), cb = Math.cos(b), sp = Math.sin(p), cp = Math.cos(p);
  const ahead = (e * sb + n * cb) * sp - u * cp;
  if (ahead <= 1) return null;
  const right = e * cb - n * sb, up = (e * sb + n * cb) * cp + u * sp, f = c.h / 2 / Math.tan((c.fov * RAD) / 2);
  const x = (f * right) / ahead, y = (-f * up) / ahead;
  return [c.w / 2 + x * Math.cos(r) - y * Math.sin(r), c.h / 2 + x * Math.sin(r) + y * Math.cos(r), ahead];
}
/** An aircraft from the eye: metres east, north and up, the distance along the ground, its direction and its angle over the level. */
export function from(eye, lon, lat, alt) {
  const e = (lon - eye.lng) * M_LAT * Math.cos(eye.lat * RAD), n = (lat - eye.lat) * M_LAT, u = alt - eye.alt, d = Math.hypot(e, n);
  return { v: [e, n, u], d, b: (Math.atan2(e, n) / RAD + 360) % 360, up: Math.atan2(u, d) / RAD };
}

// ---------- shapes: right, forward, up, in wing spans ----------
const BODY = [[0, .5], [.035, .44], [.045, .34], [.045, -.3], [.02, -.47], [-.02, -.47], [-.045, -.3], [-.045, .34], [-.035, .44]];
const both = (q) => [q, q.map(([x, y, z]) => [-x, y, z])];
const PLANE = [
  ...both([[.04, .14, 0], [.5, -.12, .05], [.5, -.17, .05], [.04, -.06, 0]]).map((q) => [q, .82]),        // wings
  ...both([[.02, -.36, .02], [.19, -.46, .03], [.19, -.5, .03], [.02, -.46, .02]]).map((q) => [q, .82]),  // tail plane
  ...both([[.13, .13, -.05], [.17, .13, -.05], [.17, -.01, -.05], [.13, -.01, -.05]]).map((q) => [q, .6]),  // engines
  [BODY.map(([x, y]) => [x, y, 0]), 1],
  [BODY.map(([x, y]) => [0, y, x]), 1],
  [[[0, -.3, .04], [0, -.42, .2], [0, -.49, .2], [0, -.46, .03]], .7],                                     // fin
];
const DISC = Array.from({ length: 16 }, (_, i) => [.5 * Math.cos((i * Math.PI) / 8), .1 + .5 * Math.sin((i * Math.PI) / 8), .14]);
const HELI = [
  [BODY.slice().map(([x, y]) => [x * 2, .1 + y * .5, 0]), 1], [BODY.map(([x, y]) => [0, .1 + y * .5, x * 2]), 1],
  [[[0, -.1, .03], [0, -.55, .04], [0, -.55, 0], [0, -.1, -.03]], .8], [[[0, -.48, .02], [0, -.56, .13], [0, -.6, .13], [0, -.56, .02]], .7], [DISC, .55, .35],
];
const shade = (hex, k) => "rgb(" + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k)).join(",") + ")";

let map, hooks = {}, cv = null, ctx = null, bar = null, drawn = [], turn = -1, wasOn = false;
export function init(m, h) { map = m; hooks = h; map.on("render", paint); }
function build() {
  const box = map.getCanvasContainer();
  cv = document.createElement("canvas");
  cv.id = "air-sky"; cv.setAttribute("aria-hidden", "true");
  box.appendChild(cv);
  ctx = cv.getContext("2d");
  bar = document.createElement("div");
  bar.id = "air-sky-bar";
  bar.innerHTML = '<span role="status"></span><button type="button"></button>';
  document.body.appendChild(bar);
  bar.querySelector("button").onclick = next;
}
const num = (v) => Math.round(v).toLocaleString("he-IL");
const eyeOf = (t) => { const q = t.getCameraLngLat(); return { lng: q.lng, lat: q.lat, alt: t.getCameraAltitude() }; };
/** Those near enough, the nearest first. */
function seen(eye) {
  const out = [];
  for (const a of hooks.list()) {
    const rough = from(eye, a.lon, a.lat, eye.alt);
    if (rough.d > (a.ground ? FAR_GROUND_M : FAR_M) || (!a.ground && a.ft == null)) continue;
    const g = a.ground || rough.d < 15000 ? hooks.groundAt([a.lon, a.lat]) : null, alt = a.ground ? (g ?? hooks.floor()) : Math.max(a.ft * FT, (g ?? -500) + 3);
    if (alt == null) continue;
    out.push({ ...a, alt, ...from(eye, a.lon, a.lat, alt + (a.ground ? 4 : 0)) });
  }
  return out.sort((a, b) => a.d - b.d);
}
/** Draws them all. Called on every frame of the map, and by aircraft.js each time they move. */
export function paint() {
  const on = hooks.on() && hooks.standing();
  if (on !== wasOn) { wasOn = on; turn = -1; if (on && !cv) build(); if (cv) { cv.hidden = bar.hidden = !on; drawn = []; } }
  if (!on) return;
  const t = map.transform, k = Math.min(2, devicePixelRatio || 1), c = { w: t.width, h: t.height, fov: t.fov, b: t.bearing, p: t.pitch, roll: t.roll || 0 };
  if (cv.width !== Math.round(c.w * k) || cv.height !== Math.round(c.h * k)) { cv.width = Math.round(c.w * k); cv.height = Math.round(c.h * k); }
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.clearRect(0, 0, c.w, c.h);
  const eye = eyeOf(t), all = seen(eye), f = c.h / 2 / Math.tan((c.fov * RAD) / 2), q = bar.getBoundingClientRect(), boxes = [[q.left, q.top, q.right, q.bottom]];
  drawn = [];
  const marks = all.map((a) => ({ a, s: project(a.v, c) })).filter(({ s }) => s && s[0] > -60 && s[0] < c.w + 60 && s[1] > -60 && s[1] < c.h + 60);
  for (const { a, s } of marks.slice().reverse()) {          // the nearest on top
    const real = (a.shape === "v" ? 6 : a.shape === "h" ? 15 : 38 * a.size), px = (real / s[2]) * f, span = Math.max(real, (real * LEAST * Math.min(1, a.size)) / px);
    ctx.globalAlpha = a.old ? .45 : 1;
    if (a.shape === "v") { ctx.beginPath(); ctx.arc(s[0], s[1], 4, 0, 7); ctx.fillStyle = a.color; ctx.fill(); ctx.strokeStyle = "#14141e"; ctx.lineWidth = 1; ctx.stroke(); }
    else body(a, span, c);
    if (a.sel) { ctx.beginPath(); ctx.arc(s[0], s[1], Math.max(24, (span / s[2]) * f * .65), 0, 7); ctx.strokeStyle = "#e03131"; ctx.lineWidth = 2.5; ctx.stroke(); }
    drawn.push({ hex: a.hex, x: s[0], y: s[1], r: Math.max(22, (span / s[2]) * f * .55) });
  }
  ctx.globalAlpha = 1;
  for (const { s } of marks) boxes.push([s[0] - 20, s[1] - 11, s[0] + 20, s[1] + 11]);      // no name over another aircraft
  for (const { a, s } of marks) if (a.shape !== "v") label(a, s, boxes, c);
  say(all);
}
function body(a, span, c) {
  const q = a.trk * RAD, sin = Math.sin(q), cos = Math.cos(q), lift = a.ground ? 0 : Math.max(-.2, Math.min(.2, ((a.vs || 0) * FT / 60) / 60));   // nose up or down a little, by the climb
  const parts = (a.shape === "h" ? HELI : PLANE).map(([ring, k, alpha]) => {
    const pts = ring.map(([x, y, z]) => project([a.v[0] + span * (x * cos + y * sin), a.v[1] + span * (-x * sin + y * cos), a.v[2] + span * (z + y * lift)], c));
    return pts.every(Boolean) && { pts, k, alpha, d: pts.reduce((m, p) => m + p[2], 0) / pts.length };
  }).filter(Boolean).sort((p, r) => r.d - p.d);
  ctx.lineJoin = "round";
  for (const [stroke, w] of [[true, 2.4], [false, 0]]) for (const { pts, k, alpha } of parts) {     // one dark edge round it all, then the faces
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
    const was = ctx.globalAlpha;
    if (alpha) ctx.globalAlpha = was * alpha;
    if (stroke) { ctx.strokeStyle = "rgba(20,20,30,.85)"; ctx.lineWidth = w; ctx.stroke(); } else { ctx.fillStyle = shade(a.color, k); ctx.fill(); ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = .8; ctx.stroke(); }
    ctx.globalAlpha = was;
  }
}
function label(a, s, boxes, c) {
  if (!hooks.labels() && !a.sel) return;
  const two = a.ground ? "על הקרקע" : `גובה ${num(Math.round(a.alt / 10) * 10)} מ'`, far = a.d < 1000 ? `${num(Math.round(a.d / 10) * 10)} מ'` : `${num(a.d / 1000)} ק"מ`;
  const line = `${two}, ${far} מכאן`, x = Math.max(74, Math.min(c.w - 74, s[0]));
  for (const y of [s[1] + 18, s[1] - 46]) {
    const b = [x - 72, y - 2, x + 72, y + 30];
    if (boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue;
    boxes.push(b);
    ctx.textAlign = "center"; ctx.textBaseline = "top"; ctx.lineWidth = 3.5; ctx.strokeStyle = "rgba(255,255,255,.92)"; ctx.fillStyle = "#14141e"; ctx.lineJoin = "round";
    ctx.direction = "ltr"; ctx.font = "700 13px Rubik, sans-serif"; ctx.strokeText(a.name, x, y); ctx.fillText(a.name, x, y);
    ctx.direction = "rtl"; ctx.font = "400 12px Rubik, sans-serif"; ctx.strokeText(line, x, y + 15); ctx.fillText(line, x, y + 15);
    return;
  }
}
let said = "";
function say(all) {
  const up = all.filter((a) => !a.ground), at = hooks.when(), age = at ? (Date.now() - at) / 1000 : 0;
  const text = !at ? "מחפש מטוסים בזמן אמת..." : (up.length ? (up.length === 1 ? "מטוס אחד באוויר" : `${up.length} מטוסים באוויר`) : "לא נקלטו כרגע מטוסים באוויר") + ` עד ${FAR_M / 1000} ק"מ מכאן`
    + (age > 90 ? `. הדיווח האחרון לפני ${Math.round(age / 60)} דק'` : "");
  const key = text + !!up.length;
  if (key === said) return;
  said = key;
  bar.querySelector("span").textContent = text;
  const b = bar.querySelector("button");
  b.textContent = "הצגת מטוס"; b.hidden = !up.length;
}
/** Turns the eyes to the nearest aircraft, and with every further press to the next one. */
function next() {
  const up = seen(eyeOf(map.transform)).filter((a) => !a.ground);
  if (!up.length) return;
  turn = (turn + 1) % up.length;
  hooks.face(up[turn].b, 90 + up[turn].up);
}
/** A click from the ground: the aircraft under it, or null. */
export function hit({ x, y }) {
  if (!wasOn) return null;
  let best = null, bd = Infinity;
  for (const d of drawn) { const q = Math.hypot(d.x - x, d.y - y); if (q < d.r && q <= bd) { bd = q; best = d.hex; } }
  return best;
}
