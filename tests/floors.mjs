// node tests/floors.mjs : the floors of a building model and what is drawn when it is opened (static/js/floors.js)
import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
const src = readFileSync(new URL("../static/js/floors.js", import.meta.url), "utf8");
const { storeys, opened } = await import("data:text/javascript;base64," + Buffer.from(src).toString("base64"));
const sq = [[0, 0], [10, 0], [10, 10], [0, 10]], m = (k, b, t, a = 100) => ({ k, b, t, a, r: [sq] });
// a plain house: basement, ground, two floors, parapet, a room on the roof, a balcony with its railing
let md = { f: [m("basement", -3, 0), m("ground", 0, 3), m("upper", 3, 6), m("upper", 6, 9, 80), m("upper", 9, 10, 5), m("roof_room", 9, 12, 20), m("balcony", 2.75, 3, 4), m("balcony", 3, 4.05, 1)] };
let S = storeys(md);
assert.deepEqual(S.map((s) => s.z), [-3, 0, 3, 6]);
assert.deepEqual(S.map((s) => s.name), ["קומה מתחת לכניסה", "קומת הכניסה", "קומה 1", "קומה 2"]);
assert.deepEqual(S.map((s) => s.area), [100, 100, 100, 80]);
let o = opened(md, S, 1);
assert.equal(o.length, 2);                                   // the floor above and its balcony are gone
assert.ok(!o[0].open && o[1].open && Math.abs(o[1].t - 1.1) < 1e-9);
o = opened(md, S, 2);
assert.equal(o.filter((f) => f.k === "balcony").length, 2);
assert.ok(o.every((f) => f.t <= 4.1 + 1e-9));
o = opened(md, S, 3);
assert.ok(!o.some((f) => f.b >= 9));                         // no parapet and no roof room over an open top floor
assert.deepEqual(md.f.map((f) => f.t), [0, 3, 6, 9, 10, 12, 3, 4.05]);      // the model itself is not touched
// wings half a level apart are one floor; a tall hall beside them stays open to its own bottom
md = { f: [m("ground", 0, 3), m("ground", 1.5, 4.5, 90), m("upper", 3, 6), m("upper", 4.5, 7.5, 90), m("ground", 0, 7, 300)] };
S = storeys(md);
assert.equal(S.length, 2);
o = opened(md, S, 1);
assert.ok(o.some((f) => f.a === 300 && f.b === 0 && f.open && Math.abs(f.t - 4.1) < 1e-9));
// every model there is
let n = 0, none = 0, one = 0, many = 0; const dir = new URL("../static/data/", import.meta.url);
for (const f of readdirSync(dir)) if (/^building-models.*\.json$/.test(f)) for (const q of JSON.parse(readFileSync(new URL(f, dir), "utf8")).m || []) {
  const S = storeys(q);
  if (!S.length) { none++; n++; continue; }
  S.forEach((s, i) => {
    assert.ok(Number.isFinite(s.z) && s.end > s.from && s.area > 0, q.id);
    if (i) assert.ok(s.from >= S[i - 1].from + 2.2 - 1e-9, q.id);
    const o = opened(q, S, i);
    assert.ok(o.some((f) => f.open), `${q.id} floor ${i}: nothing open`);
    assert.ok(o.every((f) => f.t >= f.b), `${q.id} floor ${i}: upside down`);
  });
  n++; if (S.length === 1) one++; if (q.floors && Math.abs(S.length - q.floors - (q.below ? 1 : 0)) > 1) many++;
  if (process.argv[2] === q.id) console.log(S);
}
console.log(`floors ok: ${n} models, ${none} with none (sheds), ${one} with one floor, ${many} whose count is off by more than one from the card's`);
