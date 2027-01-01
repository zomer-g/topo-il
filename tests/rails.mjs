// node tests/rails.mjs : a track on the ground is as wide as its deck on a bridge (width in static/js/rails.js and the sum in bridges.js)
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const src = readFileSync(new URL("../static/js/rails.js", import.meta.url), "utf8").replace(/^import .*util\.js";$/m, "const $ = () => null, UNDER_BRIDGES = '';").replace(/^import .*tunnels\.js";$/m, "const CREDIT = '', esc = String, flatAt = () => null, go = () => '';");
const dir = mkdtempSync(join(tmpdir(), "rail-")), file = join(dir, "r.mjs");
writeFileSync(file, src);
const { width, style, BED, LEAST, LIGHT } = await import(pathToFileURL(file));
rmSync(dir, { recursive: true });

const at = (e, z, yard) => {      // an "interpolate" rule at a zoom
  const s = e.slice(3), v = (x) => (Array.isArray(x) ? x[yard ? 2 : 3] : x);
  if (z <= s[0]) return v(s[1]);
  for (let i = 2; i < s.length; i += 2) if (z <= s[i]) return v(s[i - 1]) + (v(s[i + 1]) - v(s[i - 1])) * (2 ** (z - s[i - 2]) - 1) / (2 ** (s[i] - s[i - 2]) - 1);
  return v(s.at(-1));
};
for (const half of Object.values(BED)) for (const f of [1, LIGHT]) for (let z = 13.5; z <= 20; z += 0.25) {
  const mpp = 40075016.7 * Math.cos(31.8 * Math.PI / 180) / 512 / 2 ** z;
  assert.ok(Math.abs(at(width(half, f), z) - 2 * f * Math.max(LEAST, half / mpp)) < 0.02, `zoom ${z}`);
}
for (const half of Object.values(BED)) { const s = width(half).slice(3).filter((_, i) => i % 2 === 0); assert.ok(s.every((z, i) => !i || z > s[i - 1])); }
assert.ok(at(width(BED.rail), 8) <= 0.6 && at(width(BED.rail), 11, true) < 0.5);      // the whole country stays light
const s = { layers: ["road_major_rail", "road_major_rail_hatching", "bridge_transit_rail", "bridge_transit_rail_hatching", "road_minor"].map((id) => ({ id, type: "line", filter: ["all"], paint: {} })) };
style(s, false);
assert.deepEqual(s.layers.map((l) => l.id), ["road_major_rail", "road_major_rail_bed", "road_major_rail_line", "bridge_transit_rail", "bridge_transit_rail_bed", "bridge_transit_rail_line", "road_minor"]);
console.log("rails ok");
