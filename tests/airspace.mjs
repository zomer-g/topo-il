// node tests/airspace.mjs [restricted_areas.geojson] : heights and shapes of the airspace bodies (static/js/airspace3d.js);
// with OVER's file, every area in it too.
import fs from "node:fs";
import assert from "node:assert/strict";
import { limits, body, shell, planes, toLngLat, inside, ownPoint, SINK, OPEN_TOP } from "../static/js/airspace3d.js";
const src = fs.readFileSync("static/js/bldmodels.js", "utf8"), a = src.indexOf("const cross ="), b = src.indexOf("/** Triangles T:");
const { ears, joined } = new Function(src.slice(a, b) + ";return {ears,joined}")(), tri = (r) => ears(joined(r));
const L = (lower_ref, lower_m, upper_ref, upper_m) => limits({ lower_ref, lower_m, upper_ref, upper_m });

assert.deepEqual(L("ground", 0, "amsl", 914.4), { lo: SINK, floor: false, hi: 914.4, roof: true });
assert.deepEqual(L("surface", 0, "amsl", 609.6), { lo: SINK, floor: false, hi: 609.6, roof: true });
assert.deepEqual(L("amsl", 1524, "amsl", 3352.8), { lo: 1524, floor: true, hi: 3352.8, roof: true });
assert.deepEqual(L("amsl", 1524, "pressure", 12192), { lo: 1524, floor: true, hi: 12192, roof: true });
assert.deepEqual(L("ground", 0, "unlimited", undefined), { lo: SINK, floor: false, hi: OPEN_TOP, roof: false });
assert.equal(L("ground", 0, "amsl", -161.5).hi, -161.5);          // LLD42: a ceiling under the sea's level is a real one
assert.deepEqual(L("ground", 0, "ground", 91.4), { lo: SINK, floor: false, hi: 91.4, roof: true, above: true });
assert.equal(L("amsl", 100, "ground", 91.4), null);
assert.equal(L("amsl", 0, undefined, undefined), null);           // CTR Haifa: no ceiling given
assert.equal(L(undefined, undefined, undefined, undefined), null);

const area = (T, z) => { let s = 0; for (let i = 0; i < T.length; i += 15) if ([2, 7, 12].every((k) => Math.abs(T[i + k] - z) < .01)) s += Math.abs((T[i + 5] - T[i]) * (T[i + 11] - T[i + 1]) - (T[i + 6] - T[i + 1]) * (T[i + 10] - T[i])) / 2; return s; };
const ringArea = (B, r) => { const k = Math.cos(B.at[1] * Math.PI / 180), R = 6371008.8, D = Math.PI / 180, y = (l) => Math.log(Math.tan(Math.PI / 4 + l * D / 2)) * R * k;
  return Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * D * R * k * y(q[1]) - q[0] * D * R * k * y(p[1]); }, 0)) / 2; };
// a ceiling that follows the ground: on a slope it is a plane, so every point of it is known
const plane = ([lng, lat]) => 300 + (lng - 35) * 2000 + (lat - 31.5) * 1500;
const st = { corners: 0, tris: 0, big: 0, ms: 0 };
function checkShell(f, l, want) {
  const n = f.properties.designator, S = shell(f), H = new Float32Array(S.ll.length / 2);
  for (let i = 0; i < H.length; i++) H[i] = plane([S.ll[2 * i], S.ll[2 * i + 1]]);
  const t0 = performance.now(), B = S.make(H); st.ms += performance.now() - t0; st.corners += H.length; st.tris += B.T.length / 15; st.big = Math.max(st.big, B.T.length / 15);
  assert.ok(B.T.every(Number.isFinite) && B.E.every(Number.isFinite), n + " numbers");
  const R = B.T.length - B.P.length; let s = 0, off = 0;
  for (let i = 0; i < R; i += 15) s += Math.abs((B.T[i + 5] - B.T[i]) * (B.T[i + 11] - B.T[i + 1]) - (B.T[i + 6] - B.T[i + 1]) * (B.T[i + 10] - B.T[i])) / 2;
  for (let i = 0; i < R; i += 5) off = Math.max(off, Math.abs(B.T[i + 2] - plane(toLngLat(B, [B.T[i], B.T[i + 1]])) - l.hi));
  assert.ok(Math.abs(s - want(B)) < want(B) * .003 + 60, `${n} ceiling ${s} of ${want(B)}`);
  assert.ok(off < .5, `${n} is ${off} m off its height above the ground`);
  return 1;
}
function check(f) {
  const l = limits(f.properties), n = f.properties.designator;
  const parts = !f.geometry || !/Polygon/.test(f.geometry.type) ? [] : f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
  if (l && l.above) return checkShell(f, l, (B) => parts.reduce((s, p) => s + p.reduce((x, r, i) => x + (i ? -1 : 1) * ringArea(B, r), 0), 0));
  const B = body(f, tri);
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
const G = { designator: "G", lower_ref: "ground", lower_m: 0, upper_ref: "ground", upper_m: 91.44 };
check({ properties: G, geometry: { type: "Polygon", coordinates: [sq(35, 31, 35.02, 31.02), sq(35.005, 31.005, 35.01, 31.01)] } });
{ // water is as low as its shore, not 0
  const S = shell({ properties: G, geometry: { type: "Polygon", coordinates: [sq(35.4, 31.4, 35.41, 31.41)] } }), n = S.ll.length / 2, H = new Float32Array(n).fill(-400);
  H[Math.floor(n / 2)] = NaN; const B = S.make(H); let lo = 9e9, hi = -9e9;
  for (let i = 0; i < B.T.length - B.P.length; i += 5) { lo = Math.min(lo, B.T[i + 2]); hi = Math.max(hi, B.T[i + 2]); }
  assert.ok(Math.abs(lo + 308.56) < .01 && Math.abs(hi + 308.56) < .01, "water " + lo + " " + hi);
}
{ // building limits (plans): sloping planes have base_m and edge_m, never two level limits, so never a box: planes() draws them
  const f = { properties: { designator: "LLHZ", base_m: 82, edge_m: 117 }, geometry: { type: "Polygon", coordinates: [sq(35, 31, 35.2, 31.2), sq(35.05, 31.05, 35.15, 31.15)] } };
  assert.equal(limits(f.properties), null); assert.equal(body(f, tri), null);
  // a name's place: in the area, not in its hole and not under a smaller area on it
  const big = { geometry: { type: "Polygon", coordinates: [sq(35, 31, 35.2, 31.2)] } }, small = { geometry: { type: "MultiPolygon", coordinates: [[sq(35.05, 31.05, 35.15, 31.15)]] } };
  for (const p of [ownPoint(f), ownPoint(big, [small])]) assert.ok(inside(big, p) && !inside(small, p), String(p));
}
{ // the page's head asks early for exactly the files that are on by default in each row (index.html, TOPO_AVN)
  const js = fs.readFileSync("static/js/aviation.js", "utf8"), html = fs.readFileSync("static/index.html", "utf8");
  const from = js.indexOf("const CREDIT ="), SETS = new Function("PAGE", js.slice(from, js.indexOf("const HOLLOW")).replace("export const SETS", "const SETS") + ";return SETS")("");
  const a = html.indexOf("var F = {") + 8, F = new Function("return " + html.slice(a, html.indexOf("};", a) + 1))();
  assert.deepEqual(F, Object.fromEntries(SETS.map((S) => [S.id, S.files.filter((f) => f[3]).flatMap((f) => (f[4] ? [f[0], f[4]] : [f[0]]))])));
  for (const S of SETS) assert.ok(html.includes(`id="avn-${S.id}"`) && html.includes(`id="avn-${S.id}-opts"`), S.id);
}
/** Sheets cover their area once, and every corner has the height the plan gives there. */
function sheets(F) {
  let n = 0;
  planes(F, tri).forEach((P, i) => {
    const p = F[i].properties, polys = F[i].geometry.type === "Polygon" ? [F[i].geometry.coordinates] : F[i].geometry.coordinates;
    if (!Number.isFinite(p.base_m)) return assert.equal(P, null, p.name);
    if (!P) return;
    n++;
    const k = Math.cos(P.at[1] * Math.PI / 180), R = 6371008.8 * Math.PI / 180, ar = (r) => Math.abs(r.reduce((s, q, j) => { const o = r[(j + 1) % r.length]; return s + (q[0] - P.at[0]) * (o[1] - P.at[1]) - (o[0] - P.at[0]) * (q[1] - P.at[1]); }, 0) / 2);
    const want = polys.reduce((s, q) => s + q.reduce((t, r, j) => t + (j ? -1 : 1) * ar(r), 0), 0) * R * R * k;
    let got = 0, lo = Infinity, hi = -Infinity;
    for (let j = 0; j < P.sheet; j += 15) { const t = P.T; got += Math.abs((t[j + 5] - t[j]) * (t[j + 11] - t[j + 1]) - (t[j + 10] - t[j]) * (t[j + 6] - t[j + 1])) / 2;
      const h = [t[j + 2], t[j + 7], t[j + 12]]; lo = Math.min(lo, ...h); hi = Math.max(hi, ...h); if (p.base_m < p.edge_m) assert.ok(Math.max(...h) > Math.min(...h), p.name + ": a level piece in a slope"); }
    assert.ok(Math.abs(got / want - 1) < .003, `${p.name}: covers ${got / want}`);
    assert.deepEqual([lo, hi], [p.base_m, p.edge_m], p.name);
    for (let j = 2; j < P.E.length; j += 5) assert.ok(P.E[j] === SINK || (P.E[j] >= lo && P.E[j] <= hi), p.name);
  });
  return n;
}
{
  const a = (name, base_m, edge_m, ...coordinates) => ({ properties: { name, base_m, edge_m }, geometry: { type: "Polygon", coordinates } }), ring = (...r) => [...r, r[0]];
  const strip = a("strip", undefined, undefined, sq(35, 31, 35.01, 31.002)), slope = a("slope", 37, 82, ring([35, 31.002], [35.01, 31.002], [35.02, 31.006], [35.012, 31.007], [34.998, 31.007], [34.99, 31.006]));
  const F = [a("level", 82, 82, sq(34.98, 30.98, 35.03, 31.02)), a("cone", 82, 117, sq(34.97, 30.97, 35.04, 31.03), sq(34.98, 30.98, 35.03, 31.02)), slope, strip];
  assert.equal(sheets(F), 4 - 1);
  const P = planes(F, tri)[2], low = []; // the low side is the one on the strip
  for (let j = 0; j < P.sheet; j += 5) if (P.T[j + 2] === 37) low.push(toLngLat(P, [P.T[j], P.T[j + 1]])[1]);
  assert.ok(low.length && low.every((y) => Math.abs(y - 31.002) < 1e-6));
  // an approach in sections: the second begins where the first ends, and a corner may lie off the strip
  const one = a("one", 29, 89, ring([35.0105, 31], [35.0105, 31.002], [35.03, 31.004], [35.03, 30.998])), two = a("two", 89, 180, ring([35.03, 30.998], [35.05, 30.996], [35.05, 31.006], [35.03, 31.004]));
  assert.equal(sheets([one, two, strip]), 2); assert.equal(planes([two, strip], tri)[0], null);
  assert.equal(planes([slope], tri)[0], null);   // no strip to say where it is low: not guessed
}
if (process.argv[2]) { const F = JSON.parse(fs.readFileSync(process.argv[2], "utf8")).features; if (F.some((f) => f.properties.base_m)) { console.log(sheets(F), "sheets"); assert.equal(sheets(F), F.filter((f) => Number.isFinite(f.properties.base_m)).length); } console.log(F.reduce((s, f) => s + check(f), 0), "bodies of", F.length); }
if (st.corners > 9999) console.log(st);
console.log("airspace: all good");
