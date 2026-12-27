// node tests/coords.mjs : how typed coordinates are read (static/js/coords.js) and that they
// never take a gush and helka from parcelsearch.js, or the other way round.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const mod = (s) => "data:text/javascript;base64," + Buffer.from(s).toString("base64");
const read = (f) => readFileSync(new URL("../static/js/" + f, import.meta.url), "utf8");
const crs = mod(read("crs.js"));
const { parse, text } = await import(mod(read("coords.js").replace('"./crs.js"', JSON.stringify(crs))));
// parcelsearch.js without its browser parts
const ps = await import(mod(read("parcelsearch.js").replace(/^import .*$/gm, "").replace(/localStorage\.getItem\([^)]*\)/, "null")));

// PROJ (EPSG:4326 to 32636 and 32637)
const near = (a, b, d) => assert.ok(Math.abs(a - b) <= d, `${a} is not ${b}`);
const { CRS, utmZone } = await import(crs);
for (const [lng, lat, e, n] of [[35.2137, 31.7683, 709643.3253, 3516886.8487], [34.95, 29.55, 688934.575, 3270509.4248],
  [35.857, 33.416, 765673.1904, 3701055.916], [34.2, 31.3, 614202.9365, 3463471.6084]]) {
  const p = CRS.utm36.fwd(lng, lat);
  near(p[0], e, 0.001); near(p[1], n, 0.001);
  const g = CRS.utm36.inv(e, n);
  near(g[0], lng, 1e-7); near(g[1], lat, 1e-7);
}

assert.equal(text(35.2137, 31.7683, "geo"), "31.76830, 35.21370");
assert.equal(text(35.2137, 31.7683, "utm"), "36R 709643 3516887");
assert.equal(text(35.857, 33.416, "utm"), "36S 765673 3701056");
assert.equal(text(35.2137, 31.7683, "itm"), "220333, 630626");
assert.match(text(36.2, 33.5, "utm"), /^37S 2\d{5} 37\d{5}$/);          // east of zone 36
assert.equal(text(32.5, 30, "itm"), "30.00000, 32.50000");               // Sinai: no ITM there

const J = [35.2137, 31.7683];
const yes = (q, sys, [lng, lat] = J) => {
  const r = parse(q);
  assert.ok(r, `not read: ${q}`);
  assert.equal(r.sys, sys, q);
  near(r.lng, lng, 2e-5); near(r.lat, lat, 2e-5);
  const p = ps.parse(q);
  assert.ok(!p || p.bare, `a parcel too: ${q}`);
};
for (const q of ["31.7683, 35.2137", "31.7683 35.2137", "35.2137, 31.7683", "31.7683,35.2137", "31.7683° N, 35.2137° E", "\u200e31.7683, 35.2137\u200f"]) yes(q, "geo");
for (const q of ["36R 709643 3516887", "36N 709643 3516887", "36 709643 3516887", "709643 3516887", "709643, 3516887", "709643/3516887",
  "UTM 709643 3516887", "utm 36N 709643 3516887", "36R 709643E 3516887N", "36 R 709643 m E 3516887 m N", "709,643 3,516,887",
  "3516887 709643", "E 709643 N 3516887", "709643.3 3516886.8", "UTM אזור 36 709643 3516887", "WGS84 UTM zone 36N: 709643, 3516887"]) yes(q, "utm");
for (const q of ["220333, 630626", "220333 630626", "220333/630626", "ITM 220333 630626", "630626 220333", "220,333 630,626", "רשת ישראל 220333 630626"]) yes(q, "itm");
for (const f of ["geo", "utm", "itm"]) for (const p of [J, [34.95, 29.56], [35.8, 33.3], [34.3, 31.2]]) yes(text(...p, f), f, p);
yes(text(36.2, 33.5, "utm"), "utm", [36.2, 33.5]);

// parcels stay parcels
for (const [q, g, h] of [["6638 12", 6638, 12], ["6638/12", 6638, 12], ["6213-1475", 6213, 1475], ["גוש 6638 חלקה 12", 6638, 12], ["100200 300", 100200, 300], ["11877/5/2", 11877, 5]]) {
  const p = ps.parse(q);
  assert.deepEqual([p.g, p.h, p.bare], [g, h, false], q);
}
// neither
for (const q of ["", "רוטשילד 12", "36", "709643", "3516887", "35R 709643 3516887", "ITM 709643 3516887", "UTM 220333 630626", "170000 130000",
  "36R 220333 630626", "0501234567", "050 1234567", "709643 3516887 12", "709643 3516887 תל אביב"]) assert.equal(parse(q), null, q);
console.log("coords: all good");
