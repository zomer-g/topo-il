// node tests/stations.mjs : the shapes of an underground station (static/js/stations.js)
import assert from "node:assert";
globalThis.document = { getElementById: () => null }; globalThis.matchMedia = () => ({ matches: false }); globalThis.Worker = class { postMessage() {} addEventListener() {} };
globalThis.window = globalThis; globalThis.addEventListener = () => {}; globalThis.localStorage = { getItem: () => null, setItem() {} }; globalThis.location = { search: "", hash: "", href: "http://x/" };
document.addEventListener = () => {}; document.querySelector = () => null; document.querySelectorAll = () => []; document.documentElement = { classList: { contains: () => false } }; document.body = { classList: { contains: () => false } };
const { ears, levels, shape } = await import("../static/js/stations.js");
const size = (p, t) => t.reduce((s, [i, j, k]) => s + Math.abs((p[j][0] - p[i][0]) * (p[k][1] - p[i][1]) - (p[j][1] - p[i][1]) * (p[k][0] - p[i][0])) / 2, 0);
const L = [[0, 0], [10, 0], [10, 4], [4, 4], [4, 10], [0, 10]];
for (const p of [L, [...L].reverse()]) assert.equal(size(p, ears(p)), 64);
// how much room a closed shape holds: every wall is there and looks outward
const room = ({ tri }) => tri.reduce((s, [a, b, c]) => s + (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6, 0);
const q = [[0, 5], [0, -5], [100, -5], [100, 5]];
assert.ok(Math.abs(Math.abs(room(shape("box", q, [0, 0], [4, 4]))) - 4000) < 1);
assert.ok(Math.abs(Math.abs(room(shape("vault", q, [0, 10], [8, 18]))) - 100 * 10 * (4 + Math.PI)) < 150);
assert.ok(Math.abs(Math.abs(room(shape("block", L, [0, 0], [5, 5]))) - 320) < 1e-6);
assert.ok(shape("escalator", q, [20, 0], [20, 0]).tri.length && shape("floor", L, [3, 3], [3, 3]).tri.length === 4);
assert.deepEqual(levels({ street: 815, platform: 740, parts: [{ k: "hall", f: [746, 746] }] }).map((x) => x[1]), [815, 746, 740]);
console.log("stations: ok");
