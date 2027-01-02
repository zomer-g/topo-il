// node tests/airsky.mjs: where an aircraft falls on the screen of the ground view
import assert from "node:assert";
import { project, from } from "../static/js/airsky.js";
const c = { w: 1000, h: 800, fov: 60, b: 0, p: 90 }, near = (a, b, e = .01) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);
let s = project([0, 1000, 0], c); near(s[0], 500); near(s[1], 400);                       // straight ahead, at eye level
s = project([100, 1000, 0], c); assert.ok(s[0] > 500); s = project([0, 1000, 100], c); assert.ok(s[1] < 400);
assert.equal(project([0, -1000, 0], c), null);                                             // behind
s = project([1000, 0, 0], { ...c, b: 90 }); near(s[0], 500); near(s[1], 400);              // looking east
s = project([0, 1000, 1000 * Math.tan(Math.PI / 6)], c); near(s[1], 0);                    // half the field of view up is the top edge
s = project([0, 1000, 1000 * Math.tan(Math.PI / 9)], { ...c, p: 110 }); near(s[1], 400);   // looking up 20 degrees at something 20 degrees up
s = project([0, 1000, 100], { ...c, roll: 90 }); near(s[1], 400); assert.ok(s[0] > 500);   // the screen turned on its side
const q = from({ lng: 34.87, lat: 32, alt: 124 }, 34.87, 32.1, 1124); near(q.d, 11132, 1); near(q.b, 0); near(q.v[2], 1000); near(q.up, 5.13, .01);
near(from({ lng: 34.87, lat: 32, alt: 0 }, 34.77, 32, 0).b, 270);
console.log("airsky: all good");
