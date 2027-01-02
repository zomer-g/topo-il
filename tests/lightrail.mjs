// The light rail layer: what the filters draw, and the link (node tests/lightrail.mjs)
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { fresh, lines, stops, toLink, fromLink, box } from "../static/js/lrtdata.js";

const d = JSON.parse(readFileSync(new URL("../static/data/light-rail.json", import.meta.url), "utf8"));
const all = lines(d, fresh());

// every line is drawn on every edge it has, side by side: places one apart, around the middle
for (const [i, e] of d.edges.entries()) {
  const o = all.filter((f) => f.properties.e === i).map((f) => f.properties.o);
  assert.equal(o.length, Object.keys(e.l).length);
  assert.ok(Math.abs(o.reduce((a, b) => a + b, 0)) < 1e-9);
  o.slice(1).forEach((v, k) => assert.equal(v - o[k], 1));
}
assert.equal(stops(d, fresh()).length, d.stations.length);

// a hidden line leaves no gap
const only = { ...fresh(), c: "j", off: new Set(d.lines.map((l) => l.id).filter((id) => id !== "L1")) };
assert.ok(lines(d, only).length && lines(d, only).every((f) => f.properties.l === "L1" && f.properties.o === 0));
assert.equal(stops(d, only).length, 35);

// state and ground
const runs = { ...fresh(), s: new Set("r") };
assert.deepEqual([...new Set(lines(d, runs).map((f) => f.properties.l))].sort(), ["L1", "L3", "L4", "R"]);
assert.ok(stops(d, runs).every((f) => f.properties.s === "r"));
const under = { ...fresh(), g: "u" }, above = { ...fresh(), g: "a" };
assert.ok(lines(d, under).every((f) => f.properties.u === 1));
assert.equal(lines(d, under).length + lines(d, above).length, all.length);
assert.ok(stops(d, under).some((f) => f.properties.n === "קרליבך") && !stops(d, above).some((f) => f.properties.n === "קרליבך"));
// Bar Ilan is under the ground for the Blue Line; the station above it, of other lines, is not
assert.equal(stops(d, under).filter((f) => f.properties.n === "צומת מרן הרב עובדיה יוסף").length, 0);

// the link there and back
for (const v of [fresh(), only, runs, under, { c: "t", off: new Set(["G", "P"]), s: new Set(["r", "p"]), g: "a" }, { ...fresh(), s: new Set() }]) assert.deepEqual(fromLink(toLink(v), d), v);
assert.deepEqual(toLink(fresh()), { on: 1 });
assert.deepEqual(fromLink({ c: "x", h: "ZZ.<b>", s: "q", g: 7 }, d), { ...fresh(), s: new Set() });      // nonsense in a link is dropped

for (const l of d.lines) { const [[w, s], [e, n]] = box(d, l.id); assert.ok(w < e && s < n && w > 34 && e < 36, l.id); }
console.log("light rail: ok");
