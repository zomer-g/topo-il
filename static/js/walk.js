// Moving over the map without a mouse, and the view from a person's height (docs in CLAUDE.md, "Moving by keyboard").
//
// Two states:
//   the map      keys and buttons slide, turn, tilt, raise and lower the ordinary map (pitch up to 80);
//   the ground   the camera is an eye at a height above the ground (metres, or a building's floor) that looks anywhere,
//   view         the horizon and the sky included, and walks along the terrain with that height kept.
// Keys are physical places (event.code), so the Hebrew layout works as the English one. They work while the map, nothing
// at all, or our own pad has the focus: never in a field, a list, a slider or an open dialog.
//
// What MapLibre 5.24 needs for an eye at 1.7 m (all undone on leaving; checked in the vendored file):
//   - the camera hangs on the middle of the screen, so that point is put D metres ahead along the gaze (walkmath middle);
//   - pitch: the limit is a setting (80 here), 180 is allowed; exactly 90 is singular;
//   - near clipping is height / 50 pixels, 9 m at this zoom, so the street would be cut away: overrideNearFarZ;
//   - tile detail goes by the angle to the middle, which collapses when the eye is as low as the middle: calculateTileZoom;
//   - past pitch 89 the ground fog turns the terrain white: no ground fog here;
//   - the terrain's exaggeration is 1 here (the slider keeps its value), so metres are metres on the ground too.
import { $, notify, toast } from "./util.js";
import { touch } from "./state.js";
import { drawnAround } from "./buildings.js";
import * as bm from "./bldmodels.js";
import * as glass from "./glass.js";
import * as w from "./walkmath.js";

const D = 350;                              // metres from the eye to the middle of the screen
const FAR = 20000;                          // metres: the horizon of a tall roof
const LOW = 0.6, HIGH = 0.45;               // metres under and over the eye: what is between them stops a walker
const AROUND = 260, AGAIN = 110;            // metres: buildings read around the viewer, and how far one goes before reading again
const MIN_H = 0.5, MAX_H = 3000;
const PITCH = [5, 150];                     // almost straight down to well into the sky
const SPEED = { view: [1.4, 4, 15, 50], map: [260, 520, 1040, 2080] };   // metres a second; screen pixels a second
const SPEED_NAME = { view: ["הליכה, 1.4 מ' בשנייה", "ריצה, 4 מ' בשנייה", "15 מ' בשנייה", "50 מ' בשנייה"], map: ["איטי", "רגיל", "מהיר", "מהיר מאוד"] };
const OFF_KEY = "topo-keys-off", NORTH_KEY = "topo-walk-compass";
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const small = matchMedia("(max-width: 760px)");
const rnd = (v, n) => Math.round(v * n) / n;

let map, hooks = {}, pad, S = null;         // S: the ground view, null on the ordinary map
let level = 2, want = { k: "m", v: w.EYE_M }, picking = false, keysOff = false;
export const on = () => !!S;
/** The state itself, for checks from the console. */
export const peek = () => S;
/** The camera is ours: nobody else slides it to the ground (main.js). */
export const holdsCamera = () => !!S || moving;

// ---------- the ground and the camera ----------
const LL = (p) => new maplibregl.LngLat(p[0], p[1]);
/** The ground's height in the scene, null while its tile is not here (it reads exactly 0 then; the sea reads 1/256 m). */
export function groundAt(p) {
  if (!map.terrain) return null;
  const e = map.terrain.getElevationForLngLatZoom(LL(p), map.terrain.tileManager.maxzoom);
  return Number.isFinite(e) && e !== 0 ? e : null;
}
let mine = false;                           // the "move" being fired is ours
function putCamera({ ll, alt, b, p, fov, roll = 0, near = 0.4 }) {
  const RAD = Math.PI / 180;
  p = w.level(p);
  const f = w.frame(...ll), m = w.middle(b, p, D), s = maplibregl.MercatorCoordinate.fromLngLat(LL(ll), alt).meterInMercatorCoordinateUnits();
  map._requestedCameraState = null;
  const tr = map._getTransformForUpdate();
  if (Math.abs(tr.fov - fov) > 1e-6) tr.setFov(fov);
  tr.setZoom(Math.log2(tr.cameraToCenterDistance / (D * s * 512)));
  tr.setCenter(LL(f.ll([m.x, m.y])));
  tr.setElevation(alt + m.up);
  tr.setBearing(b);
  tr.setPitch(p);
  tr.setRoll(roll);
  const px = tr.cameraToCenterDistance / D;
  tr.overrideNearFarZ(near * px, FAR * px);
  map._applyUpdatedTransform(tr);
  map._requestedCameraState = null;
  map._update();
  said();
}
let lastB = NaN;
function said(e) {
  mine = true;
  map.fire(new maplibregl.Event("move", e ? { originalEvent: e } : {}));
  if (map.getBearing() !== lastB) { lastB = map.getBearing(); map.fire(new maplibregl.Event("rotate")); }
  mine = false;
  at = [map.transform.center.lng, map.transform.center.lat, map.transform.bearing, map.transform.pitch];
}
let at = [];

// engine settings of the ground view, and their way back
let undo = [];
// the engine fires "move" for it, which is not somebody taking the camera (it ended the view at once on every later entry)
function sharp(r) { mine = true; try { map.setPixelRatio(r); } finally { mine = false; } }
function engine() {
  const tr = map.transform, was = { pitch: tr.maxPitch, zoom: tr.maxZoom, fov: tr.fov };
  map.stop();
  map._requestedCameraState = null;
  tr.setMaxPitch(180); tr.setMaxZoom(24);
  undo.push(() => { map._requestedCameraState = null; const t = map.transform; t.clearNearFarZOverride(); t.setRoll(0); t.setFov(was.fov); t.setMaxZoom(was.zoom); t.setMaxPitch(was.pitch); });
  // a sharp screen (2 and up) quadruples the work, and up close the photo has nothing finer to show
  if (map.getPixelRatio() > 1) {
    undo.push(() => map.setPixelRatio(undefined));
    if (map.getPixelRatio() > 1.5) sharp(1.5);
  }
  // each tile as fine as its own distance asks for, whatever the angle
  coarse = 0; slow = [];
  const lod = (z, d, g, v) => z - coarse + Math.log2(v / Math.max(d, v * 0.02));
  // the terrain's own tiles carry the painted ground (2048 pixels each) and the engine keeps only 30 of them painted: past that
  // it paints every one again on every frame. A z18 tile is 6 cm a pixel, finer than any photo here
  const ground = (z, d, g, v) => Math.min(18, z - 0.6 - coarse + Math.log2(v / Math.max(d, v * 0.02)));
  // roads, names and contours are drawn from the same z14 tile however near it is, but its names and arrows are laid out again for each
  // finer level, twice as dense every time: at z20 one tile had 7,000 one-way arrows, and placing them held a frame for 0.2 s
  const drawn = (...a) => Math.min(16, lod(...a));
  const tuned = new Map();
  const tune = () => {
    for (const id in map.style.tileManagers) {
      const src = map.style.tileManagers[id].getSource();
      const f = id === "terrain" ? ground : src.type.startsWith("raster") ? lod : drawn;
      if (src.calculateTileZoom === f) continue;
      tuned.set(src, src.calculateTileZoom);
      src.calculateTileZoom = f;
    }
  };
  tune();
  map.on("sourcedataloading", tune);
  undo.push(() => { map.off("sourcedataloading", tune); for (const [src, f] of tuned) if (f) src.calculateTileZoom = f; else delete src.calculateTileZoom; });
  const sky = map.style.sky;
  if (sky) { sky.calculateFogBlendOpacity = () => 0; undo.push(() => { delete sky.calculateFogBlendOpacity; }); }
  // the hand's own gestures: dragging looks around here
  const off = ["dragPan", "dragRotate", "scrollZoom", "touchZoomRotate", "touchPitch", "doubleClickZoom", "boxZoom", "keyboard"].filter((h) => map[h] && map[h].isEnabled());
  off.forEach((h) => map[h].disable());
  undo.push(() => off.forEach((h) => map[h].enable()));
  // the area on the screen, for the modules that ask what to load: a box round the viewer, not the strip to the horizon
  map.getBounds = () => {
    if (!S) return Object.getPrototypeOf(map).getBounds.call(map);   // on the way out, before this is undone
    const f = w.frame(...S.eye), r = S.alt - (S.ground || 0) > 40 ? 1400 : 700;
    return new maplibregl.LngLatBounds(f.ll([-r, -r]), f.ll([r, r]));
  };
  undo.push(() => { delete map.getBounds; });
  // the link's camera: the plain map at this spot, which any reader of the link can open
  const h = map._hash;
  if (h) {
    h.getHashString = (...a) => !S ? Object.getPrototypeOf(h).getHashString.apply(h, a) : `#17/${S.a[1].toFixed(6)}/${S.a[0].toFixed(6)}/${rnd(S.b, 10)}/60`.replace("#", h._hashName ? `#${h._hashName}=` : "#");
    undo.push(() => { delete h.getHashString; });
  }
  // a search result, a tool or a "back" that moves the map takes the camera
  for (const k of ["easeTo", "flyTo", "jumpTo"]) {
    map[k] = function (...a) { release(); return map[k](...a); };
    undo.push(() => { delete map[k]; });
  }
}
// buildings as solid things: the map's own switch and opacity are left as they were
function solid(v) {
  if (!map.getLayer("building-3d")) return;
  if (v) {
    const was = map.getPaintProperty("building-3d", "fill-extrusion-opacity");
    const set = (o) => { for (const id of ["building-3d", "x-bm-rest"]) if (map.getLayer(id)) map.setPaintProperty(id, "fill-extrusion-opacity", o); };
    set(1);
    undo.push(() => set(was));
  }
  hooks.applyBase();
}

// ---------- the buildings around ----------
/** Reads what stands around the viewer; until it is here one walks through. */
async function readAround() {
  const s = S;
  if (!s || s.reading || (s.read && Math.hypot(...s.read.xy(s.a)) < AGAIN)) return;
  s.reading = true;
  const f = w.frame(...s.a);
  try {
    const got = await drawnAround([s.a], AROUND, bm.shownNow());
    if (S !== s) return;
    const ring = (poly) => poly.map((r) => r.map(f.xy)), part = (p) => ({ rings: ring(p.poly), b: p.b, top: p.top });
    const gone = bm.replaced().map(f.xy);    // the map hides these, whatever share of them the model covers
    s.blds = got.list.map((b) => ({ key: b.c.map((v) => v.toFixed(6)).join(), rings: ring(b.poly), c: b.c, m: middleOf(b.poly), h: b.h, low: b.low, cut: b.cut && b.cut.map((r) => [r.map(f.xy)]) }))
      .filter((b) => !b.cut || !gone.some((p) => w.inside(b.rings, ...p)))
      .concat(got.models.map((m) => { const parts = m.parts.map(part); return { key: m.id, id: m.id, parts, all: parts.concat(bm.extras(m.id).map(part)) }; }));
    for (const b of s.blds) b.box = box(b);
    hideCovered(s, got, gone, f);
    s.blds = s.blds.filter(({ box: q }) => q[0] < AROUND && q[2] > -AROUND && q[1] < AROUND && q[3] > -AROUND);
    s.read = f;
    s.noBld = false;
  } catch { s.noBld = true; } finally { s.reading = false; }
  if (S === s) { place(); status(); }
}
// parts of the base map that stand inside a model and are not hidden with its twin
function hideCovered(s, got, gone, f) {
  const all = s.covers || (s.covers = new Map());
  for (const b of got.covered) {
    const rings = b.poly.map((r) => r.map(f.xy)), p = w.pointIn(rings, f.xy(b.c));
    if (!p || gone.some((q) => w.inside(rings, ...q))) continue;
    const m = got.models.reduce((a, q) => { const [x, y] = f.xy(q.c), d = Math.hypot(x - p[0], y - p[1]); return !a || d < a.d ? { d, id: q.id } : a; }, null);
    if (m) { all.set(m.id, [...(all.get(m.id) || []), f.ll(p)]); gone.push(p); }
  }
  bm.covers(all);
}
// the point whose ground the map stands a building on: the middle of its corners
function middleOf(poly) {
  const q = poly.flatMap((r) => r.slice(1));
  return [0, 1].map((k) => q.reduce((a, p) => a + p[k], 0) / q.length);
}
/** A building as it is drawn: [{ rings, b, t }], heights in the scene. One of the base map goes on 10 m into the ground
 *  under its middle, so on a slope its lower walls are walls too. */
function solids(b) {
  if (b.parts) {
    const up = bm.raised(b.id);
    return up == null ? [] : b.all.map((p) => ({ rings: p.rings, b: p.b === undefined ? -Infinity : p.b + up, t: p.top + up }));
  }
  const g = groundAt(b.m);
  return g == null ? [] : [{ rings: b.rings, b: g + (b.low || -10), t: g + b.h }];
}
/** The walls of one building between two heights. */
const walls = (b, lo, hi = lo) => solids(b).filter((p) => p.t > lo && p.b < hi).map((p) => p.rings);
const beside = (b, x, y, m) => x > b.box[0] - m && x < b.box[2] + m && y > b.box[1] - m && y < b.box[3] + m;
/** The buildings the eye is in, and how much room it has around it (to 1 m). One just left stays until it is a step away. */
function around() {
  if (!S.read) return { in: [], clear: 1 };
  const [x, y] = S.read.xy(S.a), was = S.in || [], out = [];
  let clear = 1;
  for (const b of S.blds) {
    if (!beside(b, x, y, 1)) continue;
    let mine = false;
    for (const p of solids(b)) {
      const up = Math.max(0, p.b - S.alt, S.alt - p.t);
      if (up >= 1) continue;
      const held = w.inside(p.rings, x, y), side = w.clearance([p.rings], [], x, y, 1);
      if (held && up < 0.3) mine = true;
      else if (up === 0 && side < w.RADIUS * 0.9 && was.some((q) => q.key === b.key)) mine = true;
      clear = Math.min(clear, up ? Math.hypot(up, held ? 0 : side) : side);
    }
    if (mine) out.push(b);
  }
  return { in: out, clear };
}
/** The same buildings for glass.js. */
function seen(b) {
  if (b.id) return { key: b.key, id: b.id };
  const f = S.read, at = f.xy(b.m), own = b.rings.map((r) => r.map((p) => [p[0] - at[0], p[1] - at[1]]));
  // a building cut by the edge of a map tile is there twice, each piece with a wall across the other
  const twin = S.blds.filter((q) => q !== b && !q.parts && q.h === b.h && q.box[0] < b.box[2] && q.box[2] > b.box[0] && q.box[1] < b.box[3] && q.box[3] > b.box[1]);
  const skip = (p, q) => { const x = (p[0] + q[0]) / 2 + at[0], y = (p[1] + q[1]) / 2 + at[1]; return twin.some((o) => w.inside(o.rings, x, y) && w.clearance([o.rings], [], x, y, 0.3) >= 0.3); };
  return { key: b.key, at: { lng: b.m[0], lat: b.m[1] }, zero: groundAt(b.m) || 0, rings: own, b: b.low || -10, t: b.h, skip };
}
const holds = (b, x, y) => x >= b.box[0] && x <= b.box[2] && y >= b.box[1] && y <= b.box[3] && (b.parts ? b.parts.some((p) => w.inside(p.rings, x, y)) : w.inside(b.rings, x, y) && !(b.cut || []).some((r) => w.inside(r, x, y)));
function buildingAt(p) {
  if (!S.read) return null;
  const [x, y] = S.read.xy(p), b = S.blds.find((q) => holds(q, x, y));
  if (!b) return null;
  if (!b.parts) { const g = groundAt(b.c); return g == null ? null : { b, base: g + b.low, top: g + b.h }; }
  const st = bm.standing(b.id);
  if (!st) return null;
  const lv = w.levels(st.floors).map((l) => ({ b: l.b + st.up, t: l.t + st.up }));
  const top = Math.max(...b.parts.filter((q) => w.inside(q.rings, x, y)).map((q) => q.top + st.up));
  return { b, base: lv.length ? lv[0].b : top - 3, top, levels: lv, name: st.name, tower: st.tower };
}

// ---------- the ground view ----------
/** Puts the eye where the state says. */
function place() {
  if (!S || S.flying) return false;
  const g = groundAt(S.a);
  if (g != null) S.ground = g;              // a tile that is not here yet: the height stays what it was
  if (S.ground == null) return false;
  const bld = buildingAt(S.a), e = w.eyeAt(want, S.ground, bld);
  S.bld = bld; S.on = e.on; S.known = e.known; S.floor = e.floor;
  S.eye = S.a;
  S.alt = Math.max(e.alt, S.ground + MIN_H);
  const near = around();
  S.in = near.in;
  glass.inside(map, near.in.map(seen), calm.matches);
  bm.eyeAt({ lng: S.eye[0], lat: S.eye[1] });
  const c = map.getCanvas(), v = fov();
  putCamera({ ll: S.eye, alt: S.alt, b: S.b, p: S.p, roll: S.roll, fov: v, near: w.nearFor(Math.min(near.clear, S.alt - S.ground), v, (c.clientWidth || 1) / (c.clientHeight || 1)) });
  return true;
}
const fov = () => { const c = map.getCanvas(); return w.fovFor(c.clientWidth || 1, c.clientHeight || 1); };

/** Stands at a place. o: { b, p, instant } */
export async function enter(ll, o = {}) {
  if (!map.style) return;
  if (hooks.busy()) { toast("הכלי הפעיל מחזיק עכשיו את המצלמה. עצרו או סגרו אותו, ואז אפשר לעמוד על הקרקע"); return; }
  hooks.entering();
  pickEnd();
  const a = [ll.lng, ll.lat];
  if (S) { S.a = a; S.ground = null; S.read = null; S.blds = []; const s = S; if (!place()) wait(s); status(); readAround().then(() => lookOut(s)); return; }
  // far away or small on the screen: the map goes there first, so that the ground there loads
  const p = map.project(ll), c = map.getCanvas();
  const near = map.getZoom() > 13.5 && p.x > 0 && p.y > 0 && p.x < c.clientWidth && p.y < c.clientHeight;
  if (!near) map.jumpTo({ center: ll, zoom: 16.5, pitch: Math.min(map.getPitch(), 60) });
  const tr = map.transform, eye = tr.getCameraLngLat();
  const from = { ll: [eye.lng, eye.lat], alt: tr.getCameraAltitude(), b: tr.bearing, p: tr.pitch, fov: tr.fov };
  S = { a, eye: a, alt: from.alt, ground: null, b: w.wrap(o.b ?? tr.bearing), p: w.clamp(o.p ?? 88, ...PITCH), blds: [], read: null, flying: true };
  const s = S;
  document.body.classList.add("walking");
  if (!map.terrain || map.terrain.exaggeration !== 1) { map.setTerrain({ source: "terrain", exaggeration: 1 }); undo.push(() => hooks.terrain()); }
  engine();
  solid(true);
  if (!bm.shownNow() || o.lent) { s.lent = true; undo.push(() => bm.show(false)); }
  if (!bm.shownNow()) s.models = bm.show(true).catch(() => {});
  if (small.matches) hooks.fold();
  show(true);
  status("טוען את השטח...");
  await wait(s, from, near && !o.instant && !calm.matches);
  if (S !== s) return;
  if (s.models) await s.models;
  await readAround();
  if (o.b == null) lookOut(s);
}
// on arrival nobody stands with their face to a wall
function lookOut(s) {
  if (S !== s || moving || !s.read || sense) return;
  const [x, y] = s.read.xy(s.a), b = w.openWay(s.blds.filter((q) => !s.bld || q !== s.bld.b).flatMap((q) => walls(q, s.alt)), x, y, s.b);
  if (b !== s.b) glance(b, s.p);
}
/** Waits for the ground under the viewer, then goes down to it. */
async function wait(s, from, fly) {
  const t0 = performance.now();
  while (S === s && groundAt(s.a) == null) {
    if (performance.now() - t0 > 12000) { notify("נתוני השטח כאן לא נטענו, ולכן אי אפשר לעמוד על הקרקע. נסו שוב.", { type: "error" }); leave(); return; }
    map.triggerRepaint();
    await new Promise((r) => setTimeout(r, 60));
  }
  if (S !== s) return;
  if (fly) {
    s.flying = false; mine = true;
    // the landing place, read without drawing it
    s.ground = groundAt(s.a);
    const to = { ll: s.a, alt: w.eyeAt(want, s.ground, null).alt, b: s.b, p: s.p, fov: fov() };
    mine = false; s.flying = true;
    const start = performance.now(), T = 1100, turn = w.turnTo(from.b, to.b);
    await new Promise((done) => {
      const f = () => {
        if (S !== s) return done();
        const t = Math.min(1, (performance.now() - start) / T), k = t * t * (3 - 2 * t), mix = (x, y) => x + (y - x) * k;
        const ll = [mix(from.ll[0], to.ll[0]), mix(from.ll[1], to.ll[1])], g = groundAt(ll);
        // heights by ratio, so that the last metres are not a crash
        const alt = to.alt + (from.alt - to.alt) * (1 - k) ** 2;
        putCamera({ ll, alt: g == null ? alt : Math.max(alt, g + MIN_H), b: from.b + turn * k, p: mix(from.p, to.p), fov: mix(from.fov, to.fov) });
        t < 1 ? requestAnimationFrame(f) : done();
      };
      f();
    });
    if (S !== s) return;
  }
  s.flying = false;
  place();
  ended();
  status();
}
/** Back to the map over the same spot. */
export function leave() {
  if (!S) return;
  const { a, b } = S;
  release();
  const to = { center: a, zoom: 17, pitch: 60, bearing: b };
  calm.matches ? map.jumpTo(to) : map.easeTo({ ...to, duration: 900 });
  if (document.activeElement === document.body || (pad && pad.contains(document.activeElement) && document.activeElement.hidden)) focusMap();
}
/** Gives the camera back as it is (someone else is moving it). */
export function release() {
  if (!S) return;
  senseEnd();
  stopAll();
  const todo = undo;
  undo = [];
  S = null;
  want = { k: "m", v: w.EYE_M };            // the next time starts from a person's height again, not from the last roof
  document.body.classList.remove("walking");
  bm.eyeAt(null);
  try { glass.clear(); bm.covers(new Map()); } catch (e) { console.warn("walk", e); }
  while (todo.length) { try { todo.pop()(); } catch (e) { console.warn("walk", e); } }
  hooks.applyBase();
  hooks.left && hooks.left();
  status();
  touch();
}

/** Turns the eyes (airsky.js: to an aircraft). */
export const face = (b, p) => { if (S && !S.flying) glance(w.wrap(b), w.clamp(p, ...PITCH)); };
/** main.js hands every map click here first: true when it was ours. */
export function onMapClick(e) {
  if (picking) { enter(e.lngLat); return true; }
  if (!S) return false;
  // the sky has no place on the map
  const t = map.transform, r = ((S.roll || 0) * Math.PI) / 180;
  const up = (((e.point.y - t.height / 2) * Math.cos(r) - (e.point.x - t.width / 2) * Math.sin(r)) / t.height) * t.fov;
  return t.pitch - up > 89.5;
}
function pickStart() {
  picking = true;
  map.getCanvas().style.cursor = "crosshair";
  toast("לחצו על הנקודה במפה שבה רוצים לעמוד");
  draw();
}
function pickEnd() {
  if (!picking) return;
  picking = false;
  map.getCanvas().style.cursor = "";
  draw();
}

// ---------- height ----------
/** A height chosen on the map stands the viewer there at once (stay: only the unit changes). */
function setHeight(k, v, stay) {
  if (!Number.isFinite(v)) return draw();
  want = k === "f" ? { k, v: w.clamp(Math.round(v), 0, 300) } : { k: "m", v: w.clamp(v, MIN_H, MAX_H) };
  if (S && S.bld && k === "f") want.v = Math.min(want.v, w.floorCount(S.bld));   // the last one is the roof
  if (!S) { status(); if (!stay) enter(map.getCenter()); return; }
  place();
  status();
  ended();
}
// a change of one floor, from metres too
function floorBy(n) { setHeight("f", (want.k === "f" ? want.v : S && S.floor != null ? S.floor : w.floorOf(want.v)) + n); }

// ---------- the frame loop: what is held down moves the view ----------
const held = new Map();                     // key code or "b:<action>" -> when it was pressed
let shift = false, raf = 0, then = 0, moving = false, beat = 0, vel = {}, floorAt = 0;
const MAP_KEYS = { KeyW: "fwd", KeyS: "back", KeyA: "left", KeyD: "right", ArrowUp: "fwd", ArrowDown: "back", ArrowLeft: "left", ArrowRight: "right",
  KeyI: "up", KeyK: "down", KeyJ: "tl", KeyL: "tr", KeyE: "rise", KeyQ: "sink", PageUp: "rise", PageDown: "sink" };
const VIEW_KEYS = { ...MAP_KEYS, ArrowLeft: "tl", ArrowRight: "tr" };
const SHIFT_KEYS = { ArrowUp: "tiltup", ArrowDown: "tiltdown", ArrowLeft: "spinl", ArrowRight: "spinr" };   // on the map, as MapLibre's own
const act = (c) => (c.startsWith("b:") ? c.slice(2) : S ? VIEW_KEYS[c] : (shift && SHIFT_KEYS[c]) || MAP_KEYS[c]);

function go() { if (!raf) { then = performance.now(); raf = requestAnimationFrame(frame); } }
function stopAll() { held.clear(); vel = {}; if (raf) cancelAnimationFrame(raf); raf = 0; if (moving) ended(); }
// the end of a movement, or a pause for the modules that load by it
function ended() {
  moving = false;
  mine = true;
  map.fire(new maplibregl.Event("moveend"));
  mine = false;
  touch();
}
function frame(now) {
  raf = 0;
  const dt = Math.min(0.25, Math.max(0.001, (now - then) / 1000));
  if (S && moving) pace(now - then); else slow = [];
  then = now;
  for (const [c, t] of held) if (t < 0 && now > -t) held.delete(c);   // a press by Enter lasts a moment
  const acts = new Set([...held.keys()].map(act)), axis = (a, b) => (acts.has(a) ? 1 : 0) - (acts.has(b) ? 1 : 0);
  const to = { f: axis("fwd", "back"), r: axis("right", "left"), t: axis("tr", "tl"), l: axis("up", "down"), z: axis("rise", "sink"), s: axis("spinr", "spinl"), p: axis("tiltup", "tiltdown") };
  let live = senseStep(dt);
  for (const k in to) { vel[k] = calm.matches ? to[k] : w.ease(vel[k] || 0, to[k], dt); if (vel[k]) live = true; }
  if (hooks.busy() || (S && S.flying)) { stopAll(); return; }
  if (!live && !held.size) { if (moving) ended(); return; }
  if (!moving) { moving = true; beat = now; mine = true; map.stop(); map.fire(new maplibregl.Event("movestart", { originalEvent: new Event("walk") })); mine = false; }
  if (live) S ? viewStep(dt, now) : mapStep(dt);
  if (S && now - beat > 1200) { beat = now; mine = true; map.fire(new maplibregl.Event("moveend")); mine = false; readAround(); }
  raf = requestAnimationFrame(frame);
}
// a computer that cannot keep up while walking gets a softer picture, then coarser distant tiles, until the view is left
const SLOW_MS = 45;
let slow = [], coarse = 0;
function pace(ms) {
  slow.push(ms);
  if (slow.length < (ms > 150 ? 6 : 14)) return;
  const m = slow.slice(2).sort((p, q) => p - q)[(slow.length - 2) >> 1];
  slow = [];
  if (m < SLOW_MS || coarse >= 1) return;
  if (map.getPixelRatio() > 1) sharp(1);
  else coarse = 1;
}
const fast = () => (shift ? 3 : 1);
function viewStep(dt, now) {
  if (sense) sense.turn += vel.t * 75 * dt;
  else {
    S.b = w.wrap(S.b + vel.t * 75 * dt);
    S.p = w.clamp(S.p + vel.l * 45 * dt, ...PITCH);
  }
  if (vel.f || vel.r) step(...w.stride(vel.f, vel.r, sense ? S.go : S.b, SPEED.view[level - 1] * fast() * dt));
  if (vel.z) {
    if (want.k === "f") { if (now - floorAt > 380) { floorAt = now; floorBy(Math.sign(vel.z)); } }
    else { want.v = w.clamp(want.v + vel.z * Math.max(1.2, want.v * 0.8) * (0.5 + level * 0.25) * fast() * dt, MIN_H, MAX_H); }
  } else floorAt = 0;
  place();
  statusSoon();
}
/** One step of the viewer, in metres, among what stands around. */
function step(dx, dy) {
  const f = S.read || w.frame(...S.a), [x, y] = f.xy(S.a);
  let p;
  if (S.bld && (S.on === "roof" || (S.on === "floor" && want.k === "f" && want.v > 0))) {
    // up in a building one stays in it: no walking out into the air
    p = w.stay(S.on === "roof" ? (S.bld.b.parts ? S.bld.b.parts.map((q) => q.rings) : [S.bld.b.rings]) : walls(S.bld.b, S.alt), x, y, dx, dy);
  } else {
    const about = S.blds.filter((b) => beside(b, x, y, Math.hypot(dx, dy) + 2)), here = (S.in || []).filter((b) => solids(b).some((q) => q.t > S.alt && q.b < S.alt && w.inside(q.rings, x, y)));
    // the one a viewer is in, on its ground floor, does not hold them
    const at = (l) => l.flatMap((b) => walls(b, S.alt - LOW, S.alt + HIGH));
    p = w.walk(at(about.filter((b) => !here.includes(b))), x, y, dx, dy, w.RADIUS, at(here));
  }
  S.a = f.ll(p);
}
function box(b) {
  const q = (b.parts ? b.parts.map((p) => p.rings) : [b.rings]).flatMap((r) => r[0]), xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
function mapStep(dt) {
  map._requestedCameraState = null;
  const tr = map._getTransformForUpdate(), sp = SPEED.map[level - 1];
  if (vel.f || vel.r) {
    const c = tr.center, m = (40075016.686 * Math.cos((c.lat * Math.PI) / 180)) / (512 * 2 ** tr.zoom);
    // "faster" by Shift works with the letters; Shift and an arrow turns, as always on this map
    tr.setCenter(LL(w.frame(c.lng, c.lat).ll(w.stride(vel.f, vel.r, tr.bearing, sp * fast() * m * dt))));
  }
  if (vel.s) tr.setBearing(tr.bearing + vel.s * 75 * dt);
  if (vel.p) tr.setPitch(w.clamp(tr.pitch + vel.p * 45 * dt, 0, map.getMaxPitch()));
  if (vel.t || vel.l || vel.z) {
    // the camera stays in its place and looks elsewhere, or goes straight up and down
    const cam = tr.getCameraLngLat(), b = tr.bearing + vel.t * 60 * dt, p = w.clamp(tr.pitch + vel.l * 40 * dt, 0, map.getMaxPitch());
    const g = groundAt([cam.lng, cam.lat]) || 0, high = tr.getCameraAltitude() - g;
    const alt = g + (vel.z ? Math.max(Math.min(high, 25), high * Math.exp(vel.z * (0.3 + level * 0.3) * fast() * dt)) : high);
    const o = map.calculateCameraOptionsFromCameraLngLatAltRotation({ lng: cam.lng, lat: cam.lat }, alt, b, p);
    // the map itself ends some 200 m up (its closest zoom): from there on down is the view from the ground
    if (vel.z < 0 && (o.zoom >= map.getMaxZoom() || high <= 26)) { land(); return; }
    if (o.zoom > map.getMinZoom() && o.zoom < map.getMaxZoom()) {
      tr.setZoom(o.zoom); tr.setCenter(o.center); tr.setElevation(o.elevation); tr.setBearing(b); tr.setPitch(p);
    }
  }
  map._applyUpdatedTransform(tr);
  map._requestedCameraState = null;
  map._update();
  said(new Event("walk"));
}

function land() {
  stopAll();
  want = { k: "m", v: w.EYE_M };
  show(true);
  enter(map.getCenter());
  if (S) toast("ירדתם לגובה אדם", 3500);
}

// ---------- the phone as a window: the view turns with it, all round, up and down ----------
// Android tells where north is by itself (deviceorientationabsolute). An iPhone's angles start anywhere, and its compass comes
// beside them: `off` is the difference, learnt from the compass slowly, so that its jumps do not shake the view. A phone with no
// compass goes on from where one was looking. `turn`: what the viewer added by hand (a drag, or the turning buttons).
const NORTH = 5;                            // degrees: magnetic north is this much east of true north in Israel
const canSense = () => "DeviceOrientationEvent" in window && matchMedia("(pointer: coarse)").matches;
let sense = null;
async function senseStart() {
  const DOE = window.DeviceOrientationEvent;
  if (typeof DOE.requestPermission === "function") {   // an iPhone asks, and only from a tap
    let ok = false;
    // true: north too, in browsers that ask for the compass apart
    for (const north of [true, false]) try { ok = ok || (await DOE.requestPermission(north)) === "granted"; } catch {}
    if (!ok) { notify("אין הרשאה לחיישן התנועה, ולכן המבט לא יכול להסתובב עם הטלפון. באייפון: סוגרים את הדף, פותחים אותו שוב ומאשרים.", { type: "error" }); return; }
  }
  if (!S || sense) return;
  const s = sense = { off: null, turn: 0, raw: null, now: null, abs: false, t0: performance.now() };
  addEventListener("deviceorientationabsolute", onSense);
  addEventListener("deviceorientation", onSense);
  setTimeout(() => {
    if (sense !== s || s.raw) return;
    senseEnd();
    draw();
    notify("הטלפון לא מדווח על התנועה שלו. ייתכן שהחיישנים חסומים בהגדרות הדפדפן.", { type: "error" });
  }, 2500);
  // nobody touches the screen while looking around, and it must not go dark
  navigator.wakeLock?.request("screen").then((l) => { if (sense === s) s.lock = l; else l.release(); }).catch(() => {});
  toast("הזיזו את הטלפון כדי להסתכל סביב. אם הכיוון לא מדויק, גררו הצידה לתיקון", 5000);
  draw();
}
/** Leaves the phone's movement; `level`: the view settles to an upright one, the way it faces. */
function senseEnd(level) {
  if (!sense) return;
  removeEventListener("deviceorientationabsolute", onSense);
  removeEventListener("deviceorientation", onSense);
  sense.lock?.release().catch(() => {});
  sense = null;
  if (level && S && S.go != null) glance(S.go, w.clamp(S.p, 30, 130));
}
function onSense(e) {
  const s = sense;
  if (!s || !S || e.beta == null || e.gamma == null || e.alpha == null) return;
  const abs = e.type === "deviceorientationabsolute" || e.absolute === true, apple = Number.isFinite(e.webkitCompassHeading) && !(e.webkitCompassAccuracy < 0);
  if (s.abs && !abs) return;                // both kinds arrive on Android: the one that knows north
  if (!abs && !apple && performance.now() - s.t0 < 400) return;   // the other kind may still come
  const g = w.gaze(e.alpha, e.beta, e.gamma, screen.orientation ? screen.orientation.angle : window.orientation || 0);
  if (abs && !s.abs) { s.abs = true; s.off = NORTH; }
  else if (!abs && apple) {
    // the compass reads the phone's top: comparable while it is neither flat nor upright
    const top = w.wrap(e.webkitCompassHeading + NORTH + e.alpha), fair = Math.abs(e.beta) < 75 && Math.abs(e.gamma) < 45;
    if (s.off == null) { s.off = top; s.rough = !fair; }
    else if (fair) { s.off = w.wrap(s.off + w.turnTo(s.off, top) * (s.rough ? 1 : 0.02)); s.rough = false; }
  } else if (s.off == null) s.off = w.turnTo(w.facing(g).go, S.b);
  s.raw = [e.alpha, e.beta, e.gamma];
  if (!S.flying && !raf && (!s.now || w.apart(s.now, aim()) > 0.25)) go();
}
const aim = () => w.gaze(sense.raw[0] - sense.off - sense.turn, sense.raw[1], sense.raw[2], screen.orientation ? screen.orientation.angle : window.orientation || 0);
/** One frame of it: the view goes most of the way to where the phone looks. True while it is not there yet. */
function senseStep(dt) {
  if (!sense || !sense.raw || !S || S.flying) return false;
  const to = aim(), from = sense.now || w.gaze(-S.b, S.p, 0);
  const far = w.apart(from, to);
  sense.now = far > 170 ? to : w.follow(from, to, calm.matches ? 1 : 1 - Math.exp(-dt / 0.07));
  const c = w.facing(sense.now);
  S.b = w.wrap(c.b); S.p = c.p; S.roll = c.roll; S.go = c.go;
  return far > 0.1;
}

// ---------- single actions ----------
const once = {
  enter() { S ? leave() : enter(map.getCenter()); },
  pick() { picking ? pickEnd() : pickStart(); },
  sense() { if (sense) senseEnd(true); else if (S) senseStart(); draw(); },
  north() { if (sense) { sense.turn = 0; go(); } else S ? glance(0, S.p) : map.easeTo({ bearing: 0, duration: calm.matches ? 0 : 500 }); },
  top() { S ? glance(S.b, 90) : map.easeTo({ pitch: map.getPitch() < 1 ? 60 : 0, duration: calm.matches ? 0 : 600 }); },
  floorup() { if (S) floorBy(1); },
  floordown() { if (S) floorBy(-1); },
  hup() { want.k === "f" ? floorBy(1) : setHeight("m", want.v < 3 ? want.v + 0.1 : want.v < 20 ? want.v + 1 : want.v * 1.1); },
  hdown() { want.k === "f" ? floorBy(-1) : setHeight("m", want.v <= 3 ? want.v - 0.1 : want.v <= 20 ? want.v - 1 : want.v / 1.1); },
  person() { setHeight("m", w.EYE_M); },
  keys() { keysShow(); },
  compass() { setCompass(!compassOn()); toast(compassOn() ? "המצפן מוצג" : "המצפן מוסתר. להצגה: C, או הכפתור \"מצפן\" בחלונית", 2500); },
};
// the arrow to the north beside the view: shown on a computer and not on a phone, as long as the viewer has not chosen
let compassSet = null;
const compassOn = () => compassSet ?? !small.matches;
function setCompass(v) {
  compassSet = v;
  try { localStorage.setItem(NORTH_KEY, v ? "1" : "0"); } catch {}
  draw();
}
function setLevel(n) { level = n; draw(); }
/** Turns the head, in a third of a second. */
function glance(b, p) {
  const s = S, b0 = s.b, p0 = s.p, r0 = s.roll || 0, d = w.turnTo(b0, b), t0 = performance.now(), T = calm.matches ? 1 : 350;
  const f = () => {
    if (S !== s || sense) return;
    const t = Math.min(1, (performance.now() - t0) / T), k = t * t * (3 - 2 * t);
    s.roll = w.wrap(r0) * (1 - k);
    s.b = w.wrap(b0 + d * k); s.p = p0 + (p - p0) * k;
    place();
    t < 1 ? requestAnimationFrame(f) : ended();
  };
  f();
}
const zoomBy = (d) => (S ? null : map.easeTo({ zoom: map.getZoom() + d, duration: calm.matches ? 0 : 250 }));

// ---------- keys ----------
const ONCE = { KeyG: "enter", KeyN: "north", KeyC: "compass", Digit0: "top", Numpad0: "top", Slash: "keys" };
const focusMap = () => map.getCanvas().focus({ preventScroll: true });
function free(e) {                          // whether the keys are the map's now
  if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return false;
  if (document.querySelector("dialog[open]")) return false;
  const t = e.target;
  if (t === map.getCanvas() || t === document.body || t === document.documentElement) return true;
  if (pad.contains(t)) return !t.matches("input,select,textarea");
  // a button just pressed elsewhere keeps the focus, and letters mean nothing to it
  return (!!S || !pad.hidden) && /^(Key[A-Z]|Escape)$/.test(e.code) && t.matches("button,a") && !t.closest("[role=listbox],[role=tablist],[role=menu],[role=radiogroup],#menu");
}
function onDown(e) {
  shift = e.shiftKey;
  if (e.key === "Escape") {
    if (e.defaultPrevented || (!S && !picking) || !free(e) || !$("menu").hidden) return;
    picking ? pickEnd() : leave();
    return;
  }
  if (keysOff || !free(e)) return;
  const c = e.code, a = act(c);
  if (hooks.busy() && c !== "KeyG" && c !== "Slash") return;
  const mineNow = () => { e.preventDefault(); e.stopPropagation(); };
  if (S && shift && (c === "PageUp" || c === "PageDown")) { mineNow(); floorBy(c === "PageUp" ? 1 : -1); return; }
  if (a) { mineNow(); if (!held.has(c) && !e.repeat) { held.set(c, performance.now()); go(); } return; }
  if (e.repeat) { if (ONCE[c]) mineNow(); return; }
  const digit = /^(?:Digit|Numpad)([1-4])$/.exec(c);
  if (digit) { mineNow(); setLevel(+digit[1]); toast("מהירות: " + SPEED_NAME[S ? "view" : "map"][level - 1], 1400); }
  else if (ONCE[c]) { mineNow(); once[ONCE[c]](); }
  else if (/^(Equal|NumpadAdd)$/.test(c)) { mineNow(); zoomBy(1); }
  else if (/^(Minus|NumpadSubtract)$/.test(c)) { mineNow(); zoomBy(-1); }
}
function onUp(e) { shift = e.shiftKey; held.delete(e.code); }

// ---------- the pad ----------
const ic = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const ARROW = { fwd: "M12 20V5m-6 6 6-6 6 6", back: "M12 4v15m-6-6 6 6 6-6", left: "M20 12H5m6-6-6 6 6 6", right: "M4 12h15m-6-6 6 6-6 6",
  tl: "M4 11a8 8 0 1 1 2 6M4 5v6h6", tr: "M20 11a8 8 0 1 0-2 6M20 5v6h-6", up: "M2 14s4-6 10-6 10 6 10 6M12 5V2m-2 2 2-2 2 2", down: "M2 10s4 6 10 6 10-6 10-6M12 19v3m-2-2 2 2 2-2",
  rise: "M5 21h14M12 17V3m-5 5 5-5 5 5", sink: "M5 21h14M12 3v14m-5-5 5 5 5-5" };
const NAME = { fwd: "קדימה", back: "אחורה", left: "הצידה שמאלה", right: "הצידה ימינה", tl: "סיבוב שמאלה", tr: "סיבוב ימינה", up: "מבט למעלה", down: "מבט למטה", rise: "עלייה", sink: "ירידה" };
const KEYCAP = { fwd: "W", back: "S", left: "A", right: "D", tl: "J", tr: "L", up: "I", down: "K", rise: "E", sink: "Q" };
const cap = (k) => `<kbd aria-hidden="true">${k}</kbd>`;
const btn = (a) => `<button type="button" data-go="${a}" aria-label="${NAME[a]}" title="${NAME[a]} (${KEYCAP[a]})">${ic(ARROW[a])}${cap(KEYCAP[a])}</button>`;
function build() {
  pad = document.createElement("div");
  pad.id = "walk"; pad.className = "lite"; pad.hidden = true; pad.dataset.panel = "walk";
  pad.setAttribute("role", "region");
  pad.setAttribute("aria-label", "ניווט במפה בכפתורים");
  pad.innerHTML = `
    <div class="ph"><b id="walk-title"></b><button type="button" class="btn" id="walk-go" data-once="enter"></button><button type="button" class="btn quiet" id="walk-keys-btn" data-once="keys" title="רשימת המקשים (?)">כל המקשים</button><button type="button" class="btn ghost" id="walk-more" aria-expanded="false">גובה ומהירות</button><button type="button" class="btn ghost" id="walk-help">?</button><button type="button" class="x" id="walk-x" aria-label="סגירה" title="סגירה"></button></div>
    <div class="wk-sense"><button type="button" class="wk-fwd" data-go="fwd">${ic(ARROW.fwd)}קדימה</button><button type="button" class="wk-back" data-go="back" aria-label="אחורה" title="אחורה">${ic(ARROW.back)}</button><button type="button" class="btn" id="walk-sense" data-once="sense"></button></div>
    <div class="wk-grid">
      <div class="wk-pad" dir="ltr" role="group" aria-label="תנועה וסיבוב">${["tl", "fwd", "tr", "left", "", "right", "up", "back", "down"].map((a) => (a ? btn(a) : "<i></i>")).join("")}</div>
      <div class="wk-lift" role="group" aria-label="עלייה וירידה">${btn("rise")}${btn("sink")}</div>
      <div class="wk-main">
        <button type="button" class="btn" id="walk-enter" data-once="enter"></button>
        <button type="button" class="btn ghost" id="walk-pick" data-once="pick"></button>
        <div class="wk-row"><button type="button" class="btn ghost" data-once="north" title="צפון (N)">צפון${cap("N")}</button><button type="button" class="btn ghost" id="walk-top" data-once="top"></button></div>
      </div>
    </div>
    <div class="wk-row wk-speed"><span id="walk-sp">מהירות</span><div class="seg" role="group" aria-labelledby="walk-sp" dir="ltr">${[1, 2, 3, 4].map((n) => `<button type="button" data-level="${n}">${n}</button>`).join("")}</div></div>
    <div class="wk-row wk-h">
      <label for="walk-h">גובה המבט</label>
      <span class="wk-num"><button type="button" data-once="hdown" aria-label="נמוך יותר">−</button><input id="walk-h" type="number" inputmode="decimal" step="any" dir="ltr"><button type="button" data-once="hup" aria-label="גבוה יותר">+</button></span>
      <div class="seg" role="group" aria-label="יחידת הגובה"><button type="button" data-kind="m">מטרים</button><button type="button" data-kind="f">קומה</button></div>
      <button type="button" class="btn ghost" id="walk-person" data-once="person" title="1.7 מ' מעל הקרקע">גובה אדם</button>
    </div>
    <label class="chk wk-compass"><input type="checkbox" id="walk-compass"> הצגת המצפן ${cap("C")}</label>
    <p class="fine" id="walk-st"></p>
    <p class="fine" id="walk-how">האותיות על הכפתורים הן המקשים במקלדת, גם כשהיא בעברית: מחזיקים מקש כדי לנוע. ${cap("Q")} יורד עד הקרקע, ${cap("E")} עולה, ${cap("Shift")} יחד עם מקש מאיץ, והספרות קובעות מהירות.</p>
    <p class="fine" id="walk-note">אלה השטח, הצילום והבניינים של המפה, לא צילומי רחוב. <span>עצים, גדרות ומכוניות אינם מוצגים.</span></p>
    <p class="sr-only" id="walk-live" aria-live="polite"></p>`;
  document.querySelector("#tools").after(pad);
  // held down with a finger or the mouse: goes on until let go
  pad.querySelectorAll("[data-go]").forEach((b) => {
    const c = "b:" + b.dataset.go, end = () => held.delete(c);
    b.addEventListener("pointerdown", (e) => { if (e.button) return; b.setPointerCapture(e.pointerId); held.set(c, performance.now()); go(); });
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) b.addEventListener(ev, end);
    b.addEventListener("contextmenu", (e) => e.preventDefault());
    // Enter or the space bar: a short push, and while it is held one after the other
    b.addEventListener("click", (e) => { if (e.detail === 0) { held.set(c, -(performance.now() + 260)); go(); } });
  });
  pad.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.once) once[b.dataset.once]();
    else if (b.dataset.level) setLevel(+b.dataset.level);
    else if (b.dataset.kind && b.dataset.kind !== want.k) b.dataset.kind === "f" ? setHeight("f", S && S.floor != null ? S.floor : w.floorOf(want.v), true) : setHeight("m", S && S.ground != null ? rnd(S.alt - S.ground, 10) : w.floorEye(want.v), true);
    else if (b.id === "walk-more") b.setAttribute("aria-expanded", String(pad.classList.toggle("more")));
    else if (b.id === "walk-help") lite(!pad.classList.contains("lite"));
    else if (b.id === "walk-x") { S ? leave() : 0; show(false); focusMap(); }
  });
  $("walk-compass").onchange = (e) => setCompass(e.target.checked);
  const h = $("walk-h");
  h.onchange = () => setHeight(want.k, parseFloat(h.value));
  h.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); h.onchange(); focusMap(); } else if (e.key === "Escape") { draw(); focusMap(); e.stopPropagation(); } };
}
/** On a computer the pad is one line; its "?" opens the buttons, each with its key (Guy: they crowd the view otherwise). */
function lite(v) { pad.classList.toggle("lite", v); draw(); }
function show(v) {
  pad.hidden = !v;
  if (!v) lite(true);                       // the next time starts small again
  $("btn-walk").setAttribute("aria-expanded", String(v));
  $("btn-walk").classList.toggle("on", v);
  if (v) draw();
}
/** The pad opened from the tools list, the search or the point card. */
export function open(ll) { show(true); if (ll) { enter(ll); focusMap(); } }
/** Looks around from a height inside a building: the control tower's cab (`look` in a building model). */
export function lookFrom(ll, { h, b }) {
  if (!hooks.busy()) want = { k: "m", v: w.clamp(h, MIN_H, MAX_H) };
  show(true); enter(ll, { b, p: 80 }); focusMap();
}
function draw() {
  if (!pad || pad.hidden) return;
  const few = pad.classList.contains("lite") && !small.matches, help = $("walk-help"), helpT = few ? "הצגת הכפתורים והמקשים" : "הסתרת הכפתורים והמקשים";
  pad.classList.toggle("sense", !!sense);
  document.body.classList.toggle("no-compass", !compassOn());
  $("walk-compass").checked = compassOn();
  pad.querySelector(".wk-compass").hidden = !S;
  pad.querySelector(".wk-sense").hidden = !S || !canSense();
  $("walk-sense").textContent = sense ? "עצירת הסיבוב" : "הסתכלות סביב עם הטלפון";
  $("walk-sense").title = sense ? "המבט נשאר במקומו, ומסתובבים שוב באצבע" : "המבט מסתובב עם הטלפון, לכל הכיוונים, למעלה ולמטה";
  $("walk-title").textContent = !S ? "ניווט במפה" : few && S.alt != null && S.ground != null && !S.flying ? (S.on === "roof" ? "על הגג, " : "גובה ") + rnd(S.alt - S.ground, 10) + " מ'" : "מבט מהקרקע";
  $("walk-go").textContent = S ? "חזרה למפה" : "עמידה על הקרקע";
  help.setAttribute("aria-expanded", String(!few)); help.setAttribute("aria-label", helpT); help.title = helpT;
  $("walk-enter").innerHTML = (S ? "חזרה למפה" : "עמידה על הקרקע") + cap(S ? "Esc" : "G");
  $("walk-enter").title = S ? "חזרה למפה (Esc)" : "מבט מגובה אדם, או מהגובה שנקבע למטה, במרכז המפה (G)";
  $("walk-pick").textContent = S ? "עמידה בנקודה אחרת" : "בחירת נקודה במפה";
  $("walk-pick").classList.toggle("on", picking);
  $("walk-pick").hidden = !!S;                // from the ground one walks there, or goes back to the map
  $("walk-top").innerHTML = (S ? "מבט ישר" : "מלמעלה") + cap("0");
  $("walk-top").title = S ? "מבט ישר קדימה, בגובה האופק (0)" : "מבט ישר מלמעלה, ושוב: בחזרה לזווית (0)";
  pad.querySelectorAll("[data-level]").forEach((b) => { const me = +b.dataset.level === level; b.classList.toggle("on", me); b.setAttribute("aria-pressed", me); b.title = SPEED_NAME[S ? "view" : "map"][b.dataset.level - 1]; b.setAttribute("aria-label", "מהירות " + b.title); });
  pad.querySelectorAll("[data-kind]").forEach((b) => { b.classList.toggle("on", b.dataset.kind === want.k); b.setAttribute("aria-pressed", b.dataset.kind === want.k); });
  const h = $("walk-h");
  if (document.activeElement !== h || !h.matches(":focus-visible")) h.value = rnd(want.v, want.k === "f" ? 1 : want.v < 100 ? 10 : 1);
  h.min = want.k === "f" ? 0 : MIN_H; h.max = want.k === "f" ? 300 : MAX_H;
}
function words() {
  const up = rnd(S.alt - S.ground, S.alt - S.ground < 100 ? 10 : 1), eye = `העיניים ${up} מ' מעל הקרקע`;
  const no = !S.read && !S.noBld ? " הבניינים סביב נטענים..." : S.noBld ? " הבניינים סביב לא נטענו, ולכן אפשר לעבור דרכם." : "";
  if (S.on === "roof") return `על הגג${S.bld.name ? " של " + S.bld.name : ""}. ${eye}.`;
  if (S.on === "floor" && S.bld) {
    const n = S.bld && S.bld.tower && want.k !== "f" ? "" : S.floor ? "קומה " + S.floor : "קומת קרקע", src = want.k !== "f" ? "" : S.known ? " לפי תוכנית הבנייה." : ` לפי ${w.FLOOR_M} מ' לקומה.`;
    if (S.in && S.in.length) return `${[n, S.bld.name || "בתוך בניין"].filter(Boolean).join(", ")}: הבניין שקוף למחצה, ורואים דרכו החוצה. ${eye}.${src}`;
  }
  if (S.on === "air" && want.k === "f") return `גובה קומה ${want.v}, לפי ${w.FLOOR_M} מ' לקומה. ${eye}.${no}`;
  return eye + "." + no;
}
let stT = 0, liveT = 0;
function status(t) {
  clearTimeout(stT); stT = 0;
  draw();
  const s = t || (S && S.ground != null ? words() : want.k === "f" ? `קומה ${want.v} היא ${rnd(w.floorEye(want.v), 10)} מ': ${w.FLOOR_M} מ' לקומה ועוד ${w.EYE_M} מ' לגובה העיניים.` : "");
  if ($("walk-st").textContent === s) return;
  $("walk-st").textContent = s;
  clearTimeout(liveT);
  liveT = setTimeout(() => { $("walk-live").textContent = s; }, 700);   // read aloud once it rests
}
function statusSoon() { if (!stT) stT = setTimeout(status, 200); }

// ---------- the list of keys ----------
export const KEYS = [
  ["תנועה קדימה, אחורה ולצדדים", ["W", "S", "A", "D"], "במפה גם ארבעת החיצים. במבט מהקרקע חץ למעלה ולמטה הולכים, וחץ לצד מסובב"],
  ["סיבוב המבט", ["J", "L"], ""],
  ["מבט למעלה ולמטה", ["I", "K"], ""],
  ["עלייה וירידה", ["E", "Q"], "או Page Up ו-Page Down. במפה, Q יורד עד גובה אדם על הקרקע"],
  ["קומה למעלה או למטה", ["Shift", "Page Up / Page Down"], "במבט מהקרקע"],
  ["מהר יותר", ["Shift"], "ביחד עם מקש תנועה"],
  ["מהירות קבועה", ["1", "2", "3", "4"], ""],
  ["כניסה למבט מהקרקע ויציאה ממנו", ["G"], "במרכז המפה. גם Esc יוצא"],
  ["צפון למעלה", ["N"], "במבט מהקרקע: פונים לצפון"],
  ["הצגה והסתרה של המצפן", ["C"], "במבט מהקרקע"],
  ["מבט מלמעלה", ["0"], "במבט מהקרקע: מבט ישר קדימה"],
  ["סיבוב והטיה סביב מרכז המפה", ["Shift", "חיצים"], "במפה הרגילה"],
  ["התקרבות והתרחקות", ["+", "−"], "במפה הרגילה"],
  ["הרשימה הזאת", ["?"], "המקש שליד Shift הימני"],
];
let dlg = null;
function keysShow() {
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "walk-keys";
    dlg.setAttribute("aria-labelledby", "walk-keys-t");
    dlg.innerHTML = `<div class="ph"><b id="walk-keys-t">ניווט במקלדת</b><button type="button" class="x" aria-label="סגירה" title="סגירה"></button></div>
      <p class="fine">המקשים פועלים כשהמפה במוקד: לחיצה על המפה, או Tab עד המסגרת הכחולה סביבה. לחיצה ארוכה נעה ברצף. המקום של המקש קובע, ולכן זה עובד גם כשהמקלדת בעברית.</p>
      <dl>${KEYS.map(([t, k, n]) => `<dt>${t}${n ? `<small>${n}</small>` : ""}</dt><dd dir="ltr">${k.map((x) => `<kbd>${x}</kbd>`).join(" ")}</dd>`).join("")}</dl>
      <label class="chk"><input type="checkbox" id="walk-keys-on"> קיצורי המקלדת פעילים</label>`;
    document.body.append(dlg);
    dlg.querySelector(".x").onclick = () => dlg.close();
    dlg.onclick = (e) => { if (e.target === dlg) dlg.close(); };
    $("walk-keys-on").onchange = (e) => {
      keysOff = !e.target.checked;
      // without ours, MapLibre's own arrows and plus / minus still work on the map
      try { keysOff ? localStorage.setItem(OFF_KEY, "1") : localStorage.removeItem(OFF_KEY); } catch {}
    };
  }
  stopAll();
  $("walk-keys-on").checked = !keysOff;
  dlg.showModal();
}

// ---------- the hand in the ground view: dragging looks around, the wheel walks ----------
function hands() {
  const el = map.getCanvasContainer();
  let drag = null;
  el.addEventListener("pointerdown", (e) => { if (S && !drag && e.isPrimary) drag = { id: e.pointerId, x: e.clientX, y: e.clientY, go: false }; });
  addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!S || S.flying) { drag = null; return; }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.go && Math.hypot(dx, dy) < 4) return;
    drag.go = true; drag.x = e.clientX; drag.y = e.clientY;
    const k = map.transform.fov / map.getCanvas().clientHeight;   // the scene stays under the finger
    if (sense) { sense.turn -= dx * k; go(); return; }   // up and down are the phone's, the direction can be put right by hand
    S.b = w.wrap(S.b - dx * k); S.p = w.clamp(S.p + dy * k, ...PITCH);
    if (!drag.raf) { const d = drag; d.raf = requestAnimationFrame(() => { d.raf = 0; place(); }); }
  });
  const end = (e) => { if (drag && e.pointerId === drag.id) { const g = drag.go; drag = null; if (g && S && !sense) { place(); ended(); } } };
  addEventListener("pointerup", end); addEventListener("pointercancel", end);
  let wheelT = 0;
  el.addEventListener("wheel", (e) => {
    if (!S || S.flying) return;
    e.preventDefault();
    step(...w.stride(-Math.sign(e.deltaY), 0, S.b, Math.min(1, Math.abs(e.deltaY) / 100) * SPEED.view[level - 1] * 0.4));
    place(); statusSoon();
    clearTimeout(wheelT); wheelT = setTimeout(() => { ended(); readAround(); }, 200);
  }, { passive: false });
}

// ---------- the link ----------
export function getState() {
  if (!S) return null;
  return { la: S.a[1].toFixed(6), lo: S.a[0].toFixed(6), b: rnd(S.b, 10) || null, v: rnd(w.clamp(S.p, ...PITCH), 10), [want.k === "f" ? "f" : "h"]: rnd(want.v, 100), m: S.lent ? 0 : null };
}
export function setState(o) {
  if (!Number.isFinite(o.la) || !Number.isFinite(o.lo) || Math.abs(o.la) > 85 || Math.abs(o.lo) > 180) return;
  want = Number.isFinite(o.f) ? { k: "f", v: w.clamp(Math.round(o.f), 0, 300) } : { k: "m", v: w.clamp(Number.isFinite(o.h) ? o.h : w.EYE_M, MIN_H, MAX_H) };
  enter({ lng: o.lo, lat: o.la }, { b: Number.isFinite(o.b) ? o.b : 0, p: Number.isFinite(o.v) ? o.v : 88, lent: o.m === 0, instant: true });   // not awaited: the rest of the link goes on
}

/** h: { busy(): another tool holds the camera, terrain(): puts the 3D switch and the exaggeration back, applyBase(), entering(): closes the download frame, which holds its own closest zoom, fold(): folds the phone's panel } */
export function init(m, h) {
  map = m; hooks = h;
  try { keysOff = localStorage.getItem(OFF_KEY) === "1"; const c = localStorage.getItem(NORTH_KEY); compassSet = c == null ? null : c === "1"; } catch {}
  build();
  hands();
  map.getCanvas().setAttribute("aria-label", "מפה. מקשי החיצים או WASD מזיזים אותה, סימן שאלה פותח את רשימת המקשים");
  const hint = document.createElement("p");
  hint.id = "walk-hint"; hint.setAttribute("aria-hidden", "true");
  hint.innerHTML = "<span dir=ltr><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></span> או חיצים: תנועה · <kbd>G</kbd> עמידה על הקרקע · <kbd>?</kbd> כל המקשים";
  $("map").after(hint);
  document.addEventListener("keydown", onDown, true);
  document.addEventListener("keyup", onUp, true);
  addEventListener("blur", () => { held.clear(); shift = false; });
  document.addEventListener("visibilitychange", () => { if (document.hidden) held.clear(); });
  $("btn-walk").onclick = (e) => { show(pad.hidden); if (!pad.hidden && e.detail) focusMap(); };   // by mouse: the keys work at once
  $("pt-walk").onclick = () => { const ll = hooks.point(); if (ll) open(ll); };
  // the map's own buttons, from the ground
  $("btn-north").addEventListener("click", (e) => { if (S) { e.stopImmediatePropagation(); once.north(); } }, true);
  $("btn-3d").addEventListener("click", (e) => { if (S) { e.stopImmediatePropagation(); leave(); } }, true);
  // someone moved the camera past us (a tool that sets it directly)
  map.on("move", () => {
    if (!S || mine) return;
    const c = map.transform;
    if (Math.abs(c.center.lng - at[0]) > 1e-7 || Math.abs(c.center.lat - at[1]) > 1e-7 || Math.abs(w.turnTo(c.bearing, at[2])) > 0.01 || Math.abs(c.pitch - at[3]) > 0.01) release();
  });
  map.on("resize", () => place());
  // finer ground came in under the viewer: the height above it is kept
  let t = 0;
  map.on("sourcedata", (e) => { if (S && !moving && e.sourceId === "terrain" && e.tile && !t) t = setTimeout(() => { t = 0; if (S && !moving) place(); }, 120); });
}
