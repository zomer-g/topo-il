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
// a bridge with all its elements that our list has not: drawn from its plan; a railway's takes the place of our estimate, a road's does not
{
  const cut = src.slice(src.indexOf("function drawn("), src.indexOf("// ---------- the decks")) + src.match(/function near1\([\s\S]*?\n}/)[0] + src.slice(src.indexOf("function shape("), src.indexOf("const BED"));
  const go = (list, b) => new Function("list", "b", `const RAD = Math.PI / 180; let T = list; const WHOLE = new Map(); ${cut} drawn(b); return { T, WHOLE, shape };`)(list, b);
  const line = Array.from({ length: 101 }, (_, i) => [x(i), 32]), b = { k: "1/b", n: "b", ways: [7], rail: true, step: 1, line, up: line.map(() => 120), un: line.map((_, i) => (i === 50 ? null : 116)), edge: line.map(() => [5.9, 5.9]), gr: line.map(() => 100) };
  let r = go([{ id: 1 }], b), t = r.T[1];
  assert(r.T.length === 2 && t.ok && t.lone && t.p.length === 21 && t.L === 100 && r.WHOLE.get(t.id) === b);
  assert(r.shape(b, t.p).every((s) => s.deep === 4 && s.wide === 5.9));              // also beside a reading that is missing
  assert.equal(r.shape(b, [[x(50), 32.01]])[0], null);
  r = go([{ id: 1 }, { id: 7 }], b); assert(r.T.length === 2 && !r.T.some((q) => q.id === 7) && !r.T[1].lone);
  r = go([{ id: 1 }, { id: 7 }], { ...b, rail: false }); assert(r.T.length === 2 && r.WHOLE.has(7));
  r = go([{ id: 1 }], { ...b, gr: line.map(() => null) }); assert(r.T.length === 1);      // no ground: nothing to stand on
}
// whether a click lies in a four-sided piece of a deck, whichever way its corners run
{
  const within = new Function(src.match(/export (function within\([\s\S]*?\n})/)[1] + " return within;")(), q = [[0, 0], [10, 2], [10, 12], [0, 10]];
  for (const s of [q, [...q].reverse()]) { assert(within(s, 5, 6)); assert(!within(s, 5, 0.5)); assert(!within(s, 11, 6)); assert(!within(s, 5, 11.5)); }
}
console.log("ok");
