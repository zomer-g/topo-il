// Raised roads meet the ground that is shown on the screen, without a step and without a bend (static/js/bridges.js). Run: node tests/bridges.mjs
import fs from "fs";
import assert from "assert";
const src = fs.readFileSync(new URL("../static/js/bridges.js", import.meta.url), "utf8").replace(/\r/g, "");
const code = src.slice(src.indexOf("function nets("), src.indexOf("const now =")), spot = src.match(/const spot = .*;/)[0];
const len = (a, b) => Math.hypot((b[0] - a[0]) * 94400, (b[1] - a[1]) * 110574);
function run(list, shown) {
  const map = { terrain: { tileManager: { maxzoom: 12 }, exaggeration: 1.5, getElevationForLngLatZoom: (l) => shown(l.a) * 1.5 } };
  const maplibregl = { LngLat: class { constructor(a, b) { this.a = a; this.b = b; } } };
  const f = new Function("len", "map", "maplibregl", `let readV = 1; ${spot} ${code} return { nets, lay, move, under };`)(len, map, maplibregl);
  f.nets(list); for (const t of list) f.lay(t.net);
  return f;
}
// a ramp, a bridge and a ramp, on ground at 100 m
const x = (m) => 35 + m / 94400, at = (m, h) => [x(m), 32, h, 100];
const make = () => [{ p: [at(0, 100), at(50, 103), at(100, 106)] }, { p: [at(100, 106), at(150, 107), at(200, 106)] }, { p: [at(200, 106), at(300, 100)] }];

let l = make(), f = run(l, () => 98);                    // the whole ground is shown 2 m lower: all go down by 2, with no bend
for (const t of l) t.p.forEach((q, i) => assert(Math.abs(f.move(t, i) + 2) < 0.01));

l = make(); f = run(l, (lng) => 98 + (lng - 35) * 94400 / 100);   // 2 m lower at one end, 1 m higher at the other: evenly between
for (const t of l) t.p.forEach((q, i) => assert(Math.abs(f.move(t, i) - (-2 + (q[0] - 35) * 94400 / 100)) < 0.05));

l = make(); f = run(l, (lng) => (Math.abs((lng - 35) * 94400 - 150) < 1 ? 105 : 98));     // a hill is shown under the middle: room is kept
assert(107 + f.move(l[1], 1) - 105 > 4.8);
assert(Math.abs(f.move(l[0], 0) + 2) < 0.01 && Math.abs(f.move(l[0], 2) - f.move(l[1], 0)) < 1e-6);   // pieces that join stay joined

l = make(); f = run(l, () => 0);                         // no terrain tile yet: nothing moves
for (const t of l) t.p.forEach((q, i) => assert.equal(f.move(t, i), 0));
l = make(); l[1].n = "גשר מוצא"; run(l, () => 98);        // the name of a bridge, which its card opens with, is left alone (it was not, 2027-01-01)
assert.equal(l[1].n, "גשר מוצא");
console.log("ok");
