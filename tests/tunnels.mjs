// node tests/tunnels.mjs : where a line runs in a tunnel (alongOf in static/js/tunnels.js) and the base style's changes
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
// the module without its page: what it imports is not needed for the sums
const src = readFileSync(new URL("../static/js/tunnels.js", import.meta.url), "utf8").replace(/^import .*util\.js";$/m, "const $ = () => null, notify = () => {};").replace(/^import .*layerpanel\.js";$/m, "const addLayerIds = () => {};");
const dir = mkdtempSync(join(tmpdir(), "tun-")), file = join(dir, "t.mjs");
writeFileSync(file, src);
const { alongOf, stub, style, without } = await import(pathToFileURL(file));
rmSync(dir, { recursive: true });

const M = 1 / (111320 * 0.848);
const tunnel = (x0, x1, y, more) => ({ k: "road", n: "מנהרה", r: "", L: x1 - x0, ok: true, o: [true, true], p: Array.from({ length: 11 }, (_, i) => [35 + (x0 + (x1 - x0) * i / 10) * M, 32 + y / 110574, 100, 180]), ...more });
const line = (x0, x1, y0, y1, n = 201) => { const pts = [], dist = [], ele = [], L = Math.hypot(x1 - x0, y1 - y0);
  for (let i = 0; i < n; i++) { const f = i / (n - 1), x = x0 + (x1 - x0) * f; pts.push([35 + x * M, 32 + (y0 + (y1 - y0) * f) / 110574]); dist.push(L * f); ele.push(x > 500 && x < 1500 ? 180 : 100); }
  return { pts, dist, ele }; };

let r = alongOf([tunnel(500, 1500, 0)], line(0, 2000, 3, 3));
assert.deepEqual(r.names, ["מנהרה"]);
assert.ok(r.up < 1 && r.down < 1, "no climb through the tunnel");
assert.ok(Number.isNaN(r.h[0]) && Math.abs(r.h[100] - 100) < 0.1 && Number.isNaN(r.h[200]));
r = alongOf([tunnel(500, 1500, 0), tunnel(500, 1500, 20)], line(1000, 1000, -500, 500));
assert.equal(r.names.length, 0); assert.equal(r.cross.length, 1, "two tubes, one mark");
assert.equal(alongOf([tunnel(500, 1500, 0)], line(0, 2000, 200, 200)), null, "a line beside it");
r = alongOf([tunnel(500, 1500, 0, { ok: false, p: tunnel(500, 1500, 0).p.map((p) => p.slice(0, 2)) })], line(0, 2000, 0, 0));
assert.deepEqual([r.names, r.blind], [[], ["מנהרה"]]); assert.ok(r.h.every(Number.isNaN), "no height without an estimate");

const blind = { L: 1000, ok: false, o: [true, false], h: [50, null], p: [[35, 32], [35.0106, 32]] }, m = stub(blind, 0);
assert.equal(stub(blind, 1), null, "no mouth where it is no portal");
assert.deepEqual(m[0], [35, 32, 50, 0]);
assert.ok(m.every((q) => q[2] === 50) && Math.abs(m.at(-1)[3] + 1) < 1e-6, "level, and gone by its end");

const s = { layers: ["tunnel_motorway_casing", "tunnel_service_track", "tunnel_motorway", "tunnel_major_rail_hatching", "road_one_way_arrow", "highway-name-major", "highway-shield-non-us", "airport"].map((id) => ({ id, type: "line", paint: { "line-color": "red" } })) };
style(s, false);
const ids = s.layers.map((l) => l.id);
assert.equal(ids[ids.indexOf("highway-shield-non-us") + 1], "tunnel_no_labels");
assert.ok(!ids.includes("tunnel_major_rail_hatching"));
assert.equal(s.layers.find((l) => l.id === "tunnel_service_track").paint["line-color"], "red");
assert.ok(s.layers.find((l) => l.id === "tunnel_motorway").paint["line-dasharray"]);
console.log("tunnels: ok");
// the base map's flat line of a light rail gives way to the plan's tubes, and what is beyond them stays
{
  const flat = { id: 1, k: "light", ok: false, L: 900, o: [true, false], h: [5, null], p: [[34.770, 32.06], [34.772, 32.06], [34.774, 32.06], [34.778, 32.06], [34.780, 32.06]] }, tube = { k: "lrt", p: [[34.777, 32.0601], [34.79, 32.0601]] };
  const [left, same] = without([flat, { ...flat, id: 2, k: "road" }], [tube]);
  assert.deepEqual([left.p.length, left.o, left.h], [3, [true, false], [5, null]]);
  assert.ok(Math.abs(left.L - 377) < 2 && same.p.length === 5 && without([flat], []).length === 1);
  assert.equal(without([{ ...flat, p: flat.p.slice(3) }], [tube]).length, 1);
}
