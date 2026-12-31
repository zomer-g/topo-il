// node tests/walk.mjs : the sums of moving by keyboard and of the view from a height (static/js/walkmath.js)
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const src = readFileSync(new URL("../static/js/walkmath.js", import.meta.url), "utf8");
const w = await import("data:text/javascript;base64," + Buffer.from(src).toString("base64"));
const near = (a, b, d = 1e-6, m = "") => assert.ok(Math.abs(a - b) <= d, `${m} ${a} is not ${b}`);
const at = (p, q, d = 1e-6) => { near(p[0], q[0], d, "x"); near(p[1], q[1], d, "y"); };

// metres and degrees, there and back
const f = w.frame(35.2137, 31.7683);
at(f.ll(f.xy([35.22, 31.77])), [35.22, 31.77], 1e-12);
near(f.xy([35.2137, 31.7783])[1], 1111.95, 0.01);

// moving follows the gaze: north, east, and sideways to its right
at(w.stride(1, 0, 0, 10), [0, 10]);
at(w.stride(1, 0, 90, 10), [10, 0]);
at(w.stride(0, 1, 0, 10), [10, 0]);
at(w.stride(0, 1, 90, 10), [0, -10]);
at(w.stride(-1, 0, 180, 10), [0, 10]);
near(Math.hypot(...w.stride(1, 1, 37, 10)), 10, 1e-9, "a diagonal");
near(Math.hypot(...w.stride(0.5, 0, 37, 10)), 5, 1e-9);

// bearings
assert.equal(w.wrap(190), -170); assert.equal(w.wrap(-540), 180); assert.equal(w.turnTo(170, -170), 20); assert.equal(w.turnTo(-170, 170), -20);

// speed: the same after a second whatever the frame rate, and it stops altogether
const run = (hz) => { let v = 0; for (let i = 0; i < hz; i++) v = w.ease(v, 4, 1 / hz); return v; };
near(run(60), run(20), 1e-2); assert.equal(run(60), 4);
let v = 4; for (let i = 0; i < 90; i++) v = w.ease(v, 0, 1 / 60); assert.equal(v, 0);

// floors: 3 m each, the eye 1.7 m over the floor
near(w.floorEye(0), 1.7); near(w.floorEye(4), 13.7);
for (const n of [0, 1, 2, 7, 30]) assert.equal(w.floorOf(w.floorEye(n)), n);
assert.equal(w.floorOf(0.5), 0);

// on the street, and in the air with no building
near(w.eyeAt({ k: "m", v: 1.7 }, 780, null).alt, 781.7);
assert.equal(w.eyeAt({ k: "m", v: 1.7 }, 780, null).on, "ground");
assert.equal(w.eyeAt({ k: "f", v: 3 }, 780, null).on, "air");
near(w.eyeAt({ k: "f", v: 3 }, 780, null).alt, 790.7);

// a building of 12 m: four floors, then the roof
const b = { base: 100, top: 112 };
near(w.eyeAt({ k: "f", v: 0 }, 100, b).alt, 101.7);
near(w.eyeAt({ k: "f", v: 3 }, 100, b).alt, 110.7); assert.equal(w.eyeAt({ k: "f", v: 3 }, 100, b).on, "floor");
near(w.eyeAt({ k: "f", v: 4 }, 100, b).alt, 113.7); assert.equal(w.eyeAt({ k: "f", v: 4 }, 100, b).on, "roof");
near(w.eyeAt({ k: "f", v: 40 }, 100, b).alt, 113.7);
assert.equal(w.floorCount(b), 4);
// on a slope the ground floor's eye never goes under the ground where one stands
near(w.eyeAt({ k: "f", v: 0 }, 103, b).alt, 104.7);
near(w.eyeAt({ k: "f", v: 1 }, 103, b).alt, 104.7);
// metres stay metres, inside or not
near(w.eyeAt({ k: "m", v: 25 }, 100, b).alt, 125); assert.equal(w.eyeAt({ k: "m", v: 5 }, 100, b).on, "floor");

// a building whose ground floor is above the ground where one stands: still inside it
assert.equal(w.eyeAt({ k: "m", v: 1.7 }, 97, b).on, "floor"); assert.equal(w.eyeAt({ k: "m", v: 30 }, 97, b).on, "air");

// a drawing's own levels: basement and balcony are not floors, split parts of one floor are one
const lv = w.levels([{ k: "basement", b: -3, t: 0 }, { k: "upper", b: 4.2, t: 7.5 }, { k: "ground", b: 0, t: 4.2 }, { k: "upper", b: 4.6, t: 7.6 },
  { k: "balcony", b: 4.2, t: 5.2 }, { k: "upper", b: 7.5, t: 10.8 }, { k: "roof_room", b: 10.8, t: 13 }]);
assert.deepEqual(lv.map((l) => l.b), [0, 4.2, 7.5, 10.8]);
const m = { base: 750, top: 763, levels: lv.map((l) => ({ b: l.b + 750, t: l.t + 750 })) };
near(w.eyeAt({ k: "f", v: 1 }, 750, m).alt, 755.9); assert.ok(w.eyeAt({ k: "f", v: 1 }, 750, m).known);
near(w.eyeAt({ k: "f", v: 3 }, 750, m).alt, 762.5);
assert.equal(w.eyeAt({ k: "f", v: 4 }, 750, m).on, "roof"); near(w.eyeAt({ k: "f", v: 4 }, 750, m).alt, 764.7);
assert.equal(w.floorCount(m), 4);
// under a lower wing the roof comes sooner, and a room on the roof elsewhere is not a floor here
assert.equal(w.floorCount({ ...m, top: 760.8 }), 3); assert.equal(w.floorCount({ base: 0, top: 1.5 }), 1);

// walls
const box = (x0, y0, x1, y1) => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
const A = box(0, 0, 20, 10);
assert.ok(w.inside(A, 5, 5)); assert.ok(!w.inside(A, 5, 11));
// arriving with one's face to a wall: turn to the open side; with room ahead: as asked
near(Math.abs(w.turnTo(w.openWay([A], -2, 5, 90), 90)), 70, 10.1); assert.equal(w.openWay([A], -40, 5, 90), 90); assert.equal(w.openWay([A], -2, 5, 0), 0);
const U = [[[0, 0], [30, 0], [30, 30], [20, 30], [20, 10], [10, 10], [10, 30], [0, 30], [0, 0]]];
assert.ok(w.inside(U, ...w.pointIn(U, [15, 20]))); at(w.pointIn(A, [3, 3]), [3, 3]);
// walking: free, stopped a body away straight ahead, along the wall at an angle, never through it
at(w.walk([A], -10, 5, 3, 0), [-7, 5]);
at(w.walk([A], -0.8, 5, 1, 0), [-0.6, 5], 1e-3);
at(w.walk([A], -0.6, 5, 1, 1), [-0.6, 6], 0.02);
let p = [-3, 2]; for (let i = 0; i < 400; i++) { p = w.walk([A], ...p, 0.3, 0.05); assert.ok(!w.inside(A, ...p)); }
assert.ok(p[0] > 20, "round the corner and on");
// however flat the way into a wall, and past its corner, a body's width is kept (it was 5 cm, and the picture cut the wall open)
for (const a of [2, 10, 30, 60, 89]) {
  p = [-1, -3];
  for (let i = 0; i < 200; i++) { p = w.walk([A], ...p, 0.1 * Math.sin((a * Math.PI) / 180), 0.1 * Math.cos((a * Math.PI) / 180)); assert.ok(w.clearance([A], [], ...p, 1) > w.RADIUS - 1e-3, a + " " + p); }
}
// fast: a step longer than the building does not jump over it
assert.ok(w.walk([A], -5, 5, 60, 0)[0] < 0);
// a corner between two buildings holds
p = [-5, -5]; for (let i = 0; i < 200; i++) p = w.walk([box(0, -20, 10, 20), box(-20, 0, 0, 10)], ...p, 0.2, 0.2);
assert.ok(p[0] < 0 && p[1] < 0);
// a narrow passage (0.8 m) lets one through, a crack (0.3 m) does not
const gap = (g) => { let q = [0, -5]; for (let i = 0; i < 200; i++) q = w.walk([box(-10, 0, -g / 2, 10), box(g / 2, 0, 10, 10)], ...q, 0.002, 0.1); return q[1]; };
assert.ok(gap(0.8) > 10); assert.ok(gap(0.3) < 0);
// standing right at a wall (by a click): away from it, not through it
p = [-0.05, 5]; for (let i = 0; i < 20; i++) { p = w.walk([A], ...p, 0.05, 0.1); assert.ok(p[0] < 0); }
near(p[0], -0.6, 1e-3);
// inside already: out it goes; the next building's wall holds, a seam between two pieces of the same one does not
at(w.walk([A], 1, 5, -3, 0), [-2, 5]);
assert.ok(w.walk([A, box(20, 0, 30, 10)], 5, 5, 40, 0)[0] < 20);
assert.ok(w.walk([A, box(15, 0, 30, 10)], 5, 5, 20, 0)[0] > 24.9);
// an upper floor holds one in, and lets one go along the wall
at(w.stay([A], 5, 5, 1, 0), [6, 5]); at(w.stay([A], 5, 9.2, 0, 1), [5, 9.4], 1e-3); at(w.stay([A], 5, 9.4, 1, 1), [6, 9.4], 0.02);
assert.ok(w.stay([A, box(20, 0, 30, 10)], 15, 5, 10, 0)[0] > 24.9, "two parts of one floor");
// the near clipping plane stays inside the free room round the eye, its corners too
for (const c of [0.1, 0.25, 0.6, 1]) { const n = w.nearFor(c, 55, 2.4), t = Math.tan((27.5 * Math.PI) / 180); assert.ok(n * Math.hypot(1, t, t * 2.4) < c + 0.05 && n <= 0.4); }
near(w.nearFor(1, 55, 1.6), 0.4);

// the middle of the screen from the eye: level it is as high as the eye, looking up it is above
const mid = w.middle(90, 90, 350); near(mid.x, 350); near(mid.up, 0, 1e-9);
assert.ok(w.middle(0, 100, 350).up > 0); assert.ok(w.middle(0, 60, 350).up < 0);
assert.equal(w.level(90), 89.9); assert.equal(w.level(95), 95);
near(w.fovFor(1400, 900), 55, 1e-9); assert.ok(w.fovFor(390, 800) > 70);

// the phone as a window. Upright facing north, then turned to the east (its angles count against the clock)
const see = (...a) => w.facing(w.gaze(...a));
let c = see(0, 90, 0); near(c.b, 0); near(c.p, 90); near(c.roll, 0); near(c.go, 0);
c = see(270, 90, 0); near(c.b, 90); near(c.p, 90); near(c.roll, 0);
// flat on a table: straight down, and ahead is where its top points; leaning back past upright: up to the sky
c = see(-40, 0, 0); near(c.p, 1); near(c.go, 40);
c = see(-40, 130, 0); near(c.p, 130); near(c.b, 40); near(c.go, 40);
c = see(-40, 180, 0); near(c.p, 179); near(c.go, 40);
// on its side (the screen turned with it) the horizon is level; the screen locked: the view is rolled
c = see(90, 0, -90, 90); near(c.p, 90); near(Math.abs(c.roll), 0);
near(Math.abs(see(90, 0, -90, 0).roll), 90);
// two ways to say the same place give the same gaze, all round the ball
for (let a = 0; a < 360; a += 37) for (let b = -170; b < 180; b += 31) for (let g = -80; g < 90; g += 23) {
  assert.ok(w.apart(w.gaze(a, b, g), w.gaze(a + 180, 180 - b, g + 180)) < 1e-4);
  // the camera built back from bearing, pitch and roll looks where the phone does
  const q = w.gaze(a, b, g), k = w.facing(q);
  if (k.p > 1 && k.p < 179) near(w.apart(q, rolled(k)), 0, 1e-3);
}
function rolled({ b, p, roll }) {           // an upright camera, then turned about its own gaze
  const R = Math.PI / 180, e = w.gaze(-b, p, 0), r = [Math.cos(b * R), -Math.sin(b * R), 0];
  return { f: e.f, u: e.u.map((v, i) => v * Math.cos(roll * R) + r[i] * Math.sin(roll * R)) };
}
near(w.apart(w.follow(w.gaze(0, 90, 0), w.gaze(-10, 90, 0), 0.5), w.gaze(-5, 90, 0)), 0, 1e-6);
console.log("walk: all good");
