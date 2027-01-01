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
// its levels and its picture from the side
const { frame, groups, saying, section } = await import("../static/js/stationlevels.js");
const m = (x, y) => [35.2 + x / (111195 * Math.cos(31.79 * Math.PI / 180)), 31.79 + y / 111195], rect = (x0, x1, y0, y1) => [m(x0, y0), m(x0, y1), m(x1, y1), m(x1, y0)];
const part = (k, t, p, f, c = f) => ({ k, t, p, f, c, n: k });
const st = { n: "s", street: 815, platform: 740, parts: [part("cavern-north", "vault", rect(0, 300, 0, 20), [737, 737], [759, 759]), part("platform-north", "platform", rect(0, 300, 5, 15), [738, 738], [740, 740]),
  part("hall", "vault", rect(30, 270, 30, 42), [746, 746], [755, 755]), part("escalators", "escalator", rect(50, 180, 30, 38), [799, 746]), part("floor-entrance", "floor", rect(0, 60, 0, 60), [808, 808])] };
assert.deepEqual(levels(st).map((x) => x[1]), [815, 808, 746, 740]);
assert.deepEqual(groups(st).map((g) => g.id), ["in", "way", "hall", "plat"]);
assert.ok(Math.abs(frame(st)(m(120, 7)) - 120) < 0.5);
assert.match(saying(st, groups(st)[3]), /740 .* 75 /);
assert.match(saying(st, groups(st)[1]), /799 .*746 /);
const svg = section(st, "hall"), names = [...svg.matchAll(/<text[^>]* y="([\d.]+)"/g)].map((x) => +x[1]);
assert.ok(!/NaN|undefined|Infinity/.test(svg) && names.every((v, i) => !i || v - names[i - 1] >= 14));
assert.equal((svg.match(/class="lv on"/g) || []).length, 1); assert.equal((section(st, "").match(/ dim"| on"/g) || []).length, 0);
console.log("stations: ok");
