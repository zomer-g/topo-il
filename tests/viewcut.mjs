// node tests/viewcut.mjs : cutting to a rectangle, joining the parts of map tiles, contour lines, limits and the zip
// (static/js/viewcut.js, used by the download of what the map shows).
import { readFileSync } from "node:fs";
import { inflateRawSync, crc32 } from "node:zlib";
import assert from "node:assert/strict";
const mod = (f) => import("data:text/javascript;base64," + Buffer.from(readFileSync(new URL("../static/js/" + f, import.meta.url), "utf8")).toString("base64"));
const C = await mod("viewcut.js"), X = await mod("meshexport.js");
const near = (a, b, d, m) => assert.ok(Math.abs(a - b) <= d, `${m || ""} ${a} is not ${b}`);
const box = [0, 0, 10, 10];
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// ---------- lines ----------
assert.deepEqual(C.clipLine([[-5, 5], [15, 5]], box), [[[0, 5], [10, 5]]]);
assert.deepEqual(C.clipLine([[1, 1], [2, 2], [3, 1]], box), [[[1, 1], [2, 2], [3, 1]]]);
assert.deepEqual(C.clipLine([[5, 5], [15, 5], [15, 6], [5, 6]], box), [[[5, 5], [10, 5]], [[10, 6], [5, 6]]]);   // out and back: two parts
assert.deepEqual(C.clipLine([[-5, 0], [0, -5]], box), []);
assert.deepEqual(C.clipLine([[-1, 1], [1, -1]], box), []);                                                      // touches the corner only
assert.deepEqual(C.clipLine([[5, 5, 100], [15, 5, 200]], box), [[[5, 5, 100], [10, 5, 150]]]);                 // heights are kept
const len = (l) => l.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - l[i][0], p[1] - l[i][1]), 0);
for (let t = 0; t < 400; t++) {
  const l = Array.from({ length: 12 }, () => [rnd() * 30 - 10, rnd() * 30 - 10]), got = C.clipLine(l, box).reduce((s, q) => s + len(q), 0);
  let want = 0;                                    // sampled
  for (let i = 0; i + 1 < l.length; i++) for (let k = 0; k < 400; k++) { const u = (k + .5) / 400, x = l[i][0] + u * (l[i + 1][0] - l[i][0]), y = l[i][1] + u * (l[i + 1][1] - l[i][1]); if (x > 0 && x < 10 && y > 0 && y < 10) want += len([l[i], l[i + 1]]) / 400; }
  near(got, want, .8, "line " + t);
}

// ---------- areas ----------
const sq = (x, y, a) => [[x, y], [x + a, y], [x + a, y + a], [x, y + a], [x, y]];
assert.equal(C.areaOf(C.clipPolygon([sq(-5, -5, 30)], box)), 100);                                               // the box lies inside
assert.equal(C.clipPolygon([sq(20, 20, 5)], box).length, 0);
assert.equal(C.areaOf(C.clipPolygon([sq(-5, -5, 30), sq(2, 2, 3)], box)), 91);                                    // a hole inside
assert.equal(C.areaOf(C.clipPolygon([sq(-5, -5, 30), sq(8, 8, 6)], box)), 96);                                    // a hole over the corner
assert.equal(C.clipPolygon([sq(-5, -5, 30), sq(-1, -1, 12)], box).length, 0);                                     // the box lies in the hole
// a comb: three teeth reach into the box, so three parts and no line between them along the edge
const comb = [[-5, 0], [-5, 9], [5, 9], [5, 7], [-3, 7], [-3, 6], [5, 6], [5, 4], [-3, 4], [-3, 3], [5, 3], [5, 1], [-3, 1], [-3, 0], [-5, 0]];
const teeth = C.clipPolygon([comb], box);
assert.equal(teeth.length, 3); assert.equal(C.areaOf(teeth), 30);
// an area whose edge runs along the box's own edge
assert.equal(C.areaOf(C.clipPolygon([[[0, 2], [12, 2], [12, 5], [0, 5], [0, 2]]], box)), 30);
assert.equal(C.areaOf(C.clipPolygon([[[-2, 0], [12, 0], [12, 5], [-2, 5], [-2, 0]]], box)), 50);
for (let t = 0; t < 500; t++) {                   // stars of all sizes, with a hole, on whole numbers too (corners on the edge)
  const n = 5 + Math.floor(rnd() * 14), cx = rnd() * 14 - 2, cy = rnd() * 14 - 2, whole = t % 3 === 0;
  const star = (f) => { const r = Array.from({ length: n }, (_, i) => { const a = (2 * Math.PI * i) / n, d = f * (2 + rnd() * 6), p = [cx + d * Math.cos(a), cy + d * Math.sin(a)]; return whole && f === 1 ? p.map(Math.round) : p; }); return [...r, r[0]]; };
  const out = star(1), rings = whole ? [out] : [out, sq(cx - .5, cy - .5, 1)], got = C.clipPolygon(rings, box);
  let hit = 0; const N = 60, inside = (p, ps) => ps.some((rs) => C.inRing(p, rs[0]) && !rs.slice(1).some((h) => C.inRing(p, h)));
  let off = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { const p = [(i + .37) / N * 10, (j + .61) / N * 10], a = rings.reduce((c, r) => c !== C.inRing(p, r), false); hit += a; off += a !== inside(p, got); }
  if (!whole) { assert.equal(off, 0, "star " + t); near(C.areaOf(got), (hit * 100) / N / N, 2, "area " + t); }
  for (const rs of got) for (const r of rs) { assert.deepEqual(r[0], r[r.length - 1]); for (const [x, y] of r) assert.ok(x >= 0 && x <= 10 && y >= 0 && y <= 10); }
}

// ---------- features ----------
const F = (type, coordinates, properties = {}) => ({ type: "Feature", properties, geometry: { type, coordinates } });
const cut = C.cutFeatures([F("Point", [5, 5]), F("Point", [15, 5]), F("MultiPoint", [[1, 1], [11, 1]]), F("LineString", [[5, 5], [15, 5]], { a: 1 }), F("Polygon", [sq(1, 1, 2)]), F("MultiPolygon", [[sq(1, 1, 2)], [sq(20, 20, 2)]]), { type: "Feature", properties: {}, geometry: null }], box);
assert.deepEqual(cut.map((f) => f.geometry.type), ["Point", "MultiPoint", "LineString", "Polygon", "Polygon"]);
assert.deepEqual(cut[2].properties, { a: 1, cut: true });
assert.equal(cut[3].properties.cut, undefined);

// ---------- tiles ----------
const E = 4096, line = (l) => ({ props: { n: "a" }, lines: [l] });
const T = (x, y, feats) => ({ x, y, feats });
let got = C.fromTiles([T(0, 0, [line([[100, 100], [4000, 200], [4200, 220]])]), T(1, 0, [line([[4000, 201], [4200, 221], [6000, 300]])])], 1, (p) => p.n);
assert.equal(got.length, 1); assert.equal(got[0].geometry.type, "LineString"); assert.equal(got[0].geometry.coordinates.length, 5);
got = C.fromTiles([T(0, 0, [line([[100, 100], [4200, 100]])]), T(1, 0, [line([[4000, 900], [6000, 900]])])], 1, (p) => p.n);
assert.equal(got[0].geometry.type, "MultiLineString");                                                            // far apart: not joined
assert.equal(C.joinLines([[[0, 5], [E, 5]], [[2 * E, 5], [E, 5]], [[2 * E, 5], [3 * E, 9]]]).length, 1);             // one of them runs backwards
// a polygon over four tiles, each with its own rounding and a margin of 64 units, comes back in one piece
for (let t = 0; t < 300; t++) {
  const n = 6 + Math.floor(rnd() * 10), cx = E + (rnd() - .5) * 3000, cy = E + (rnd() - .5) * 3000;
  const ring = Array.from({ length: n }, (_, i) => { const a = (2 * Math.PI * i) / n, d = 900 + rnd() * 1600; return [cx + d * Math.cos(a), cy + d * Math.sin(a)]; }), poly = [[...ring, ring[0]]];
  const parts = [0, 1].flatMap((x) => [0, 1].flatMap((y) => { const b = C.tileBox(x, y), m = [b[0] - 64, b[1] - 64, b[2] + 64, b[3] + 64]; return C.clipPolygon(poly, m).map((rs) => rs.map((r) => r.map((p) => p.map(Math.round)))).flatMap((rs) => C.clipPolygon(rs, b)); }));
  const j = C.joinPolygons(parts);
  near(C.areaOf(j), C.areaOf([poly]), .004 * C.areaOf([poly]), "joined " + t);
  assert.ok(j.length === 1, `joined ${t}: ${j.length} parts of ${parts.length}`);
}
// a ring-shaped area over four tiles: one polygon with its hole
const ringed = [0, 1].flatMap((x) => [0, 1].flatMap((y) => C.clipPolygon([sq(E - 2000, E - 2000, 4000), sq(E - 500, E - 500, 1000)], C.tileBox(x, y))));
assert.deepEqual(C.joinPolygons(ringed).map((p) => p.length), [2]);
// two buildings of the same height that do not touch stay two
assert.equal(C.joinPolygons([[sq(100, 100, 50)], [sq(E + 100, 100, 50)]]).length, 2);
assert.equal(C.tilesOf([35.2, 31.75, 35.24, 31.79], 14).length, 9);
const [u] = C.tilesOf([35.21, 31.77, 35.21, 31.77], 14), ll = C.unitToLL([u[0] * E, u[1] * E], 14);
assert.ok(ll[0] <= 35.21 && ll[1] >= 31.77 && 35.21 - ll[0] < .03);

// ---------- contour lines ----------
const TH = { 9: [100, 500], 11: [50, 250], 12: [20, 100], 13: [10, 50], 15: [5, 25] };
assert.deepEqual([8.9, 9, 12.4, 14.99, 15, 18].map((z) => C.intervalAt(TH, z)?.[0]), [undefined, 100, 20, 10, 5, 5]);
const B = [35.2, 31.77, 35.23, 31.79], { g, ll: at } = C.contourGrid(B, 8), z = new Float32Array(g.nx * g.ny);
for (let k = 0; k < z.length; k++) z[k] = 700 + (at[2 * k + 1] - 31.77) * 5000;                                    // a plane that rises to the north, 100 m
const lines = C.contourFeatures(X.contours(g, z, 10), B, [10, 50]);
assert.deepEqual(lines.map((f) => f.properties.ele).sort((a, b) => a - b).filter((e) => e > 700 && e < 800), [710, 720, 730, 740, 750, 760, 770, 780, 790]);
for (const f of lines) {
  const c = f.geometry.coordinates;
  if (f.properties.ele > 700 && f.properties.ele < 800) { near(Math.min(c[0][0], c.at(-1)[0]), B[0], 1e-7); near(Math.max(c[0][0], c.at(-1)[0]), B[2], 1e-7); }   // edge to edge
  for (const p of c) { near(700 + (p[1] - 31.77) * 5000, f.properties.ele, .05); assert.ok(p[0] >= B[0] - 1e-9 && p[0] <= B[2] + 1e-9 && p[1] <= B[3] + 1e-9); }
}
assert.equal(lines.find((f) => f.properties.ele === 750).properties.index, true);

// ---------- limits, the file, the zip ----------
near(C.sizeOf(B).km2, 2.84 * 2.218, .02);
assert.equal(C.overLimit({ km2: 60 }, { km2: 59, zoom: 13 }), "");
assert.match(C.overLimit({ km2: 60 }, { km2: 75.3, zoom: 13 }), /75.*60.*קרבו/);
assert.match(C.overLimit({ minz: 13 }, { km2: 1, zoom: 12 }), /קרבו/);
const text = C.fileText({ name: "שכבה", credit: '<a href="x">מקור &quot;א&quot;</a>', how: "נחתך", notes: ["הערה"], features: lines }, { box: B, date: "2026-12-30", page: "https://omap.org.il" }).join("");
const j = JSON.parse(text);
assert.equal(j.source, 'מקור "א"'); assert.deepEqual(j.rectangle, B); assert.equal(j.features.length, lines.length); assert.equal(j.downloaded, "2026-12-30");
assert.equal(JSON.parse(C.fileText({ name: "x", how: "", features: [] }, { box: B, date: "", page: "" }).join("")).features.length, 0);
const files = [{ name: "a.geojson", parts: [text] }, { name: "קרא אותי.txt", parts: ["שלום"] }], z1 = Buffer.from(await new Blob(await C.zip(files)).arrayBuffer());
let o = z1.readUInt32LE(z1.length - 6);
for (const f of files) {
  assert.equal(z1.readUInt32LE(o), 0x02014b50);
  const crc = z1.readUInt32LE(o + 16), size = z1.readUInt32LE(o + 20), nl = z1.readUInt16LE(o + 28), l = z1.readUInt32LE(o + 42);
  assert.equal(z1.toString("utf8", o + 46, o + 46 + nl), f.name);
  const raw = inflateRawSync(z1.subarray(l + 30 + nl, l + 30 + nl + size));
  assert.equal(raw.toString("utf8"), f.parts[0]); assert.equal(crc32(raw), crc);
  o += 46 + nl;
}
// ---------- what may be copied ----------
{
  const R = await import("data:text/javascript;base64," + Buffer.from(readFileSync(new URL("../static/js/viewrules.js", import.meta.url))).toString("base64"));
  const over = (table, info) => R.overPolicy({ table, info: { lic: null, src: "ckan", owner: "משרד התחבורה", title: "x", ...info } });
  assert.ok(over("append_bus", {}).licence);
  assert.equal(over("append_osm", { lic: "odbl", owner: null, src: "osm" }).licence, R.ODBL);
  for (const [table, info] of [
    ["govmap_1", { title: 'יער בניהול קק"ל', owner: null, src: "govmap" }], ["govmap_1", { owner: "קרן קיימת לישראל" }], ["append_iaa_survey_sites_1", {}], ["govmap_2", { owner: "רשות העתיקות" }],
    ["append_y", { owner: "החברה להגנת הטבע" }], ["append_y", { owner: "האוניברסיטה העברית", lic: "unknown" }], ["append_aeroinfo_notams_1", {}],
  ]) assert.ok(over(table, info).no, table + JSON.stringify(info));
  // Guy, 2026-12-31: these may be downloaded, and the file says that no clear licence was published
  for (const [table, info] of [["append_jerusalem_gis_layer_1", { lic: "muni", owner: "עיריית ירושלים" }], ["append_x", { lic: "unknown" }], ["govmap_3", { owner: null, src: "govmap" }]])
    assert.equal(over(table, info).licence, R.UNSTATED, table);
  assert.ok(over("append_moc_cellmaps_muni", { credit: "משרד התקשורת (נתוני Ookla Speedtest)" }).licence);
  assert.ok(over("parcelref_1", { url: "https://www.nadlan.gov.il/" }).licence);
  const plug = (id, license) => R.pluginPolicy({ id, license });
  assert.ok(plug("golan-water", "permission").licence && plug("x", "gov.il").licence);
  for (const id of ["tagit-tob", "tagit-hcj"]) assert.equal(plug(id, "permission").no, R.NO_TAGIT);
  assert.equal(plug("tagit-new", "gov.il").no, R.NO_TAGIT);
  assert.equal(plug("other", "permission").no, R.ASK);
  for (const k of ["ly-o7", "ly-air", "ly-rr", "l-hillshade"]) assert.ok(R.NOT_IN[k], k);
  for (const f of ["viewrules.js", "viewexport.js", "viewcut.js"]) assert.ok(!readFileSync(new URL("../static/js/" + f, import.meta.url), "utf8").includes("\u2014"), f + ": em dash");
}

console.log("viewcut: all good");
