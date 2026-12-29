// node tests/airspace.mjs [restricted_areas.geojson] : heights and shapes of the airspace bodies (static/js/airspace3d.js);
// with OVER's file, every area in it too.
import fs from "node:fs";
import assert from "node:assert/strict";
import { limits, body, toLngLat, SINK, OPEN_TOP } from "../static/js/airspace3d.js";
const src = fs.readFileSync("static/js/bldmodels.js", "utf8"), a = src.indexOf("const cross ="), b = src.indexOf("/** Triangles T:");
const { ears, joined } = new Function(src.slice(a, b) + ";return {ears,joined}")(), tri = (r) => ears(joined(r));
const L = (lower_ref, lower_m, upper_ref, upper_m) => limits({ lower_ref, lower_m, upper_ref, upper_m });

assert.deepEqual(L("ground", 0, "amsl", 914.4), { lo: SINK, floor: false, hi: 914.4, roof: true });
assert.deepEqual(L("surface", 0, "amsl", 609.6), { lo: SINK, floor: false, hi: 609.6, roof: true });
assert.deepEqual(L("amsl", 1524, "amsl", 3352.8), { lo: 1524, floor: true, hi: 3352.8, roof: true });
assert.deepEqual(L("amsl", 1524, "pressure", 12192), { lo: 1524, floor: true, hi: 12192, roof: true });
assert.deepEqual(L("ground", 0, "unlimited", undefined), { lo: SINK, floor: false, hi: OPEN_TOP, roof: false });
assert.equal(L("ground", 0, "amsl", -161.5).hi, -161.5);          // LLD42: a ceiling under the sea's level is a real one
assert.equal(L("ground", 0, "ground", 91.4), null);               // follows the ground: flat until that is built
assert.equal(L("amsl", 0, undefined, undefined), null);           // CTR Haifa: no ceiling given
assert.equal(L(undefined, undefined, undefined, undefined), null);

const area = (T, z) => { let s = 0; for (let i = 0; i < T.length; i += 15) if ([2, 7, 12].every((k) => Math.abs(T[i + k] - z) < .01)) s += Math.abs((T[i + 5] - T[i]) * (T[i + 11] - T[i + 1]) - (T[i + 6] - T[i + 1]) * (T[i + 10] - T[i])) / 2; return s; };
const ringArea = (B, r) => { const k = Math.cos(B.at[1] * Math.PI / 180), R = 6371008.8, D = Math.PI / 180, y = (l) => Math.log(Math.tan(Math.PI / 4 + l * D / 2)) * R * k;
  return Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * D * R * k * y(q[1]) - q[0] * D * R * k * y(p[1]); }, 0)) / 2; };
function check(f) {
  const B = body(f, tri), l = limits(f.properties), n = f.properties.designator;
  if (!l) { assert.equal(B, null, n); return 0; }
  assert.ok(B.T.every(Number.isFinite) && B.E.every(Number.isFinite), n + " numbers");
  const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
  const want = polys.reduce((s, p) => s + p.reduce((x, r, i) => x + (i ? -1 : 1) * ringArea(B, r), 0), 0);
  if (l.roof) assert.ok(Math.abs(area(B.T, l.hi) - want) < want * .002 + 1, `${n} ceiling ${area(B.T, l.hi)} of ${want}`);
  if (l.floor) assert.ok(Math.abs(area(B.T, l.lo) - want) < want * .002 + 1, `${n} floor`);
  const xs = polys.flat(2).map((p) => p[0]), out = [];
  for (let i = 0; i < B.T.length; i += 5) out.push(toLngLat(B, [B.T[i], B.T[i + 1]])[0]);
  assert.ok(Math.abs(Math.min(...xs) - Math.min(...out)) < 1e-5 && Math.abs(Math.max(...xs) - Math.max(...out)) < 1e-5, n + " place");
  return 1;
}
const sq = (w, s, e, n) => [[w, s], [e, s], [e, n], [w, n], [w, s]];
const P = { designator: "T", lower_ref: "amsl", lower_m: 500, upper_ref: "amsl", upper_m: 1000 };
check({ properties: P, geometry: { type: "Polygon", coordinates: [sq(35, 31, 35.2, 31.2)] } });
check({ properties: P, geometry: { type: "Polygon", coordinates: [sq(35, 31, 35.2, 31.2), sq(35.05, 31.05, 35.1, 31.1)] } });
check({ properties: P, geometry: { type: "MultiPolygon", coordinates: [[sq(35, 31, 35.2, 31.2)], [sq(34, 30, 34.1, 30.1)]] } });
if (process.argv[2]) { const F = JSON.parse(fs.readFileSync(process.argv[2], "utf8")).features; console.log(F.reduce((s, f) => s + check(f), 0), "bodies of", F.length); }
console.log("airspace: all good");
