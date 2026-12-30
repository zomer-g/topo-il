// The sums behind walk.js (moving by keyboard, and the view from a chosen height), with no
// browser in them, so that tests/walk.mjs runs them as they are.
//
// Places are metres round a point of our own (frame): x to the east, y to the north. Bearings
// are degrees clockwise from north; pitch is MapLibre's: 0 straight down, 90 level, more is up.

const RAD = Math.PI / 180, EARTH = (2 * Math.PI * 6371008.8) / 360;   // metres in a degree at the equator on the sphere MapLibre measures by
export const FLOOR_M = 3, EYE_M = 1.7;                    // a floor (as in the building heights layer) and a standing eye
export const RADIUS = 0.6;                                // how near to a wall one may come: past the near clipping plane
const SAME_LEVEL = 1.5;                                   // levels of a drawing nearer than this are one floor

/** Metres round a point, both ways. */
export function frame(lng0, lat0) {
  const kx = EARTH * Math.cos(lat0 * RAD);
  return {
    lng0, lat0,
    xy: ([lng, lat]) => [(lng - lng0) * kx, (lat - lat0) * EARTH],
    ll: ([x, y]) => [lng0 + x / kx, lat0 + y / EARTH],
  };
}
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** A bearing as -180..180, MapLibre's way. */
export const wrap = (b) => { const w = ((b + 180) % 360 + 360) % 360 - 180; return w === -180 ? 180 : w; };
/** The short way from one bearing to another. */
export const turnTo = (a, b) => wrap(b - a) || 0;
export const ahead = (b) => [Math.sin(b * RAD), Math.cos(b * RAD)];

/** The way moved: forward and right are -1..1, in metres for `dist` metres of travel; a diagonal is no faster. */
export function stride(forward, right, bearing, dist) {
  const n = Math.max(1, Math.hypot(forward, right)), [fx, fy] = ahead(bearing);
  return [((forward * fx + right * fy) / n) * dist, ((forward * fy - right * fx) / n) * dist];
}
/** Speed on its way to the wanted one: smooth starts and stops, the same at every frame rate. */
export const ease = (v, want, dt, t = 0.09) => { const u = want + (v - want) * Math.exp(-dt / t); return Math.abs(u - want) < 0.02 * Math.max(1, Math.abs(want)) ? want : u; };

// ---------- heights ----------
/** Eye height above the ground on floor n (0 is the ground floor). */
export const floorEye = (n) => n * FLOOR_M + EYE_M;
/** The floor a height is on. */
export const floorOf = (h) => Math.max(0, Math.floor((h - EYE_M) / FLOOR_M + 1e-6));

/** The floors of a drawing as one list from the ground up: floors: [{ k, b, t }]. Basements and balconies are no floor to
 *  stand on; a room on the roof is one. Several parts on nearly the same level are one floor (the lowest of them). */
export function levels(floors) {
  const own = floors.filter((f) => f.k !== "basement" && f.k !== "balcony").sort((p, q) => p.b - q.b), out = [];
  for (const f of own) {
    const last = out[out.length - 1];
    if (last && f.b - last.b < SAME_LEVEL) last.t = Math.max(last.t, f.t);
    else out.push({ b: f.b, t: f.t });
  }
  return out;
}

/**
 * Where the eye is. want: { k: "m" | "f", v } (metres above the ground, or a floor); ground: the ground under the
 * viewer; bld: null, or the building the viewer is in, { base, top, levels? } in the same heights, levels as drawn.
 * -> { alt, floor, on: "ground" | "floor" | "roof" | "air", known } (known: the floor's level is from a drawing)
 */
export function eyeAt(want, ground, bld) {
  if (want.k !== "f") {
    const alt = ground + want.v;
    return { alt, floor: floorOf(want.v), on: bld && alt < bld.top ? "floor" : want.v <= FLOOR_M ? "ground" : "air", known: false };
  }
  const n = Math.max(0, Math.round(want.v));
  if (!bld) return { alt: ground + floorEye(n), floor: n, on: n ? "air" : "ground", known: false };
  const lv = bld.levels, foot = lv && lv.length ? (n < lv.length ? lv[n].b : Infinity) : bld.base + n * FLOOR_M;
  if (foot + EYE_M >= bld.top) {
    // a low first floor (a shed of 1.5 m) is still where one stands; above the last floor is the roof
    if (n > 0 || foot >= bld.top) return { alt: bld.top + EYE_M, floor: n, on: "roof", known: !!lv };
  }
  return { alt: Math.max(foot, n ? -Infinity : ground) + EYE_M, floor: n, on: "floor", known: !!lv };
}
/** The first floor number that is the roof, which is also how many floors one can stand on inside. */
export function floorCount(bld) {
  let n = 0;
  while (n < 300 && eyeAt({ k: "f", v: n }, bld.base, bld).on !== "roof") n++;
  return n;
}

// ---------- buildings: rings are [[x, y], ...] closed or not, the first one the outline, the rest holes ----------
export function inside(rings, x, y) {
  let c = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
  return c;
}
// the edges a segment crosses: [{ t: 0..1 along the segment, e: [dx, dy] of the edge }]
function crossings(rings, x, y, dx, dy) {
  const out = [];
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const ex = r[i][0] - r[j][0], ey = r[i][1] - r[j][1], d = dx * ey - dy * ex;
    if (Math.abs(d) < 1e-12) continue;
    const t = ((r[j][0] - x) * ey - (r[j][1] - y) * ex) / d, u = ((r[j][0] - x) * dy - (r[j][1] - y) * dx) / d;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) out.push({ t, e: [ex, ey] });
  }
  return out;
}
/** Standing inside and looking along a bearing: the place just out of the last wall of these parts, `gap` metres past it. */
export function facade(parts, x, y, bearing, gap = RADIUS, far = 600) {
  const [fx, fy] = ahead(bearing);
  let last = 0;
  for (const rings of parts) for (const c of crossings(rings, x, y, fx * far, fy * far)) last = Math.max(last, c.t * far);
  // only as far as one is really inside: a courtyard or the space between two wings is outside already
  const ts = parts.flatMap((rings) => crossings(rings, x, y, fx * far, fy * far).map((c) => c.t * far)).sort((p, q) => p - q);
  for (const t of ts) {
    const p = [x + fx * (t + gap), y + fy * (t + gap)];
    if (!parts.some((rings) => inside(rings, ...p))) return p;
  }
  return last ? [x + fx * (last + gap), y + fy * (last + gap)] : [x, y];
}
const hits = (walls, x, y, dx, dy) => {
  let best = null;
  for (const rings of walls) for (const c of crossings(rings, x, y, dx, dy)) if (!best || c.t < best.t) best = c;
  return best;
};
/** Where to look on arrival: as asked when there are `clear` metres free that way, else the most open way, a near turn first. */
export function openWay(walls, x, y, bearing, clear = 25, far = 90) {
  const free = (b) => { const [fx, fy] = ahead(b), h = hits(walls, x, y, fx * far, fy * far); return h ? h.t * far : far; };
  if (free(bearing) >= clear) return bearing;
  let best = bearing, score = -Infinity;
  for (let d = 0; d < 360; d += 10) { const s = free(bearing + d) - Math.abs(wrap(d)) * 0.15; if (s > score) { score = s; best = wrap(bearing + d); } }
  return best;
}
/** A step among walls: as far as asked, or along the wall it meets, or nothing in a corner. One who is already inside a
 *  wall (the buildings came after the viewer) walks out freely. -> [x, y] */
export function walk(walls, x, y, dx, dy, radius = RADIUS) {
  const len = Math.hypot(dx, dy);
  if (!len) return [x, y];
  const near = walls.filter((w) => !inside(w, x, y));
  let [mx, my] = [dx, dy];
  for (let k = 0; k < 2; k++) {
    const l = Math.hypot(mx, my);
    if (l < 1e-6) return [x, y];
    const s = (l + radius) / l, h = hits(near, x, y, mx * s, my * s);
    if (!h) return [x + mx, y + my];
    // the part of the step that runs along the wall, kept off it
    const e = Math.hypot(...h.e), ux = h.e[0] / e, uy = h.e[1] / e, along = mx * ux + my * uy;
    [mx, my] = [ux * along, uy * along];
  }
  return [x, y];
}
/** Inside and staying inside (an upper floor, a roof): the step, or its part along the wall. */
export function stay(parts, x, y, dx, dy, radius = RADIUS) {
  const ok = (a, b) => { const l = Math.hypot(a, b); return l > 1e-6 && parts.some((r) => inside(r, x + a * (1 + radius / l), y + b * (1 + radius / l))); };
  if (ok(dx, dy)) return [x + dx, y + dy];
  const h = hits(parts, x, y, dx * (1 + (radius + 1) / (Math.hypot(dx, dy) || 1)), dy * (1 + (radius + 1) / (Math.hypot(dx, dy) || 1)));
  if (!h) return [x, y];
  const e = Math.hypot(...h.e), a = (dx * h.e[0] + dy * h.e[1]) / e, sx = (h.e[0] / e) * a, sy = (h.e[1] / e) * a;
  return ok(sx, sy) ? [x + sx, y + sy] : [x, y];
}

// ---------- the camera ----------
/** MapLibre holds the point in the middle of the screen, not the eye: that point, `d` metres from the eye along the gaze.
 *  -> { x, y (metres from the eye), up (metres above the eye) } */
export function middle(bearing, pitch, d) {
  const flat = Math.sin(pitch * RAD) * d, [fx, fy] = ahead(bearing);
  return { x: fx * flat, y: fy * flat, up: -Math.cos(pitch * RAD) * d };
}
/** Exactly level is a singular case in MapLibre (tan 90): the view bounds shrink to one point. */
export const level = (p) => (Math.abs(p - 90) < 0.1 ? 89.9 : p);

// ---------- the phone as a window: which way its back looks ----------
/** From a deviceorientation event (degrees) and the turn of the screen (screen.orientation.angle): the gaze and the top of the
 *  screen as directions, [east, north, up]. Its angles are Z-X'-Y'', counted against the clock. */
export function gaze(alpha, beta, gamma, screen = 0) {
  const [ca, sa, cb, sb, cg, sg] = [alpha, beta, gamma].flatMap((v) => [Math.cos(v * RAD), Math.sin(v * RAD)]);
  const X = [ca * cg - sa * sb * sg, sa * cg + ca * sb * sg, -cb * sg], Y = [-sa * cb, ca * cb, sb];
  const Z = [ca * sg + sa * sb * cg, sa * sg - ca * sb * cg, cb * cg], c = Math.cos(screen * RAD), s = Math.sin(screen * RAD);
  return { f: Z.map((v) => -v), u: X.map((v, i) => v * s + Y[i] * c) };
}
/** That gaze as a camera: bearing, pitch and roll; go: the way ahead, steady also when looking straight up or down. */
export function facing({ f, u }) {
  const b = Math.atan2(f[0], f[1]), p = clamp(Math.acos(clamp(-f[2], -1, 1)) / RAD, 1, 179);
  const cr = [Math.cos(b), -Math.sin(b), 0], cu = [cr[1] * f[2], -cr[0] * f[2], cr[0] * f[1] - cr[1] * f[0]];
  const dot = (v, w) => v[0] * w[0] + v[1] * w[1] + v[2] * w[2];
  return { b: b / RAD, p, roll: Math.atan2(dot(u, cr), dot(u, cu)) / RAD, go: Math.atan2(f[0] - u[0] * f[2], f[1] - u[1] * f[2]) / RAD };
}
/** From one gaze towards another, by a part k of the way. */
export function follow(a, b, k) {
  const unit = (v) => { const n = Math.hypot(...v) || 1; return v.map((q) => q / n); };
  const f = unit(a.f.map((v, i) => v + (b.f[i] - v) * k)), u = a.u.map((v, i) => v + (b.u[i] - v) * k), d = u[0] * f[0] + u[1] * f[1] + u[2] * f[2];
  return { f, u: unit(u.map((v, i) => v - d * f[i])) };
}
/** Degrees between two gazes, the turn of the screen included. */
export const apart = (a, b) => Math.max(...["f", "u"].map((k) => 2 * Math.asin(Math.min(1, Math.hypot(...a[k].map((v, i) => v - b[k][i])) / 2)))) / RAD;
/** The field of view, up and down: MapLibre's 37 degrees feel like a telescope from the ground. Taller screens get more, so
 *  that the sides are not a slit. */
export const fovFor = (w, h) => clamp(2 * Math.atan(Math.tan(27.5 * RAD) * Math.max(1, Math.min(1.6, (1.1 * h) / w))) / RAD, 55, 80);
