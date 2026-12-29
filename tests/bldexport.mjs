// node tests/bldexport.mjs [part/parts] : every live model (about two minutes in one go; 1/4 to 4/4 side by side take a quarter each)
// every live model as GLB, STL and GeoJSON; solids closed, volumes right, files well formed
import fs from "fs";
import { glb, stl, geojson, geojsonAll, solids } from "../static/js/bldexport.js";
const src = fs.readFileSync("static/js/bldmodels.js", "utf8"), a = src.indexOf("const cross ="), b = src.indexOf("function mesh(");
const { ears, joined } = new Function(src.slice(a, b) + ";return {ears,joined}")(), tri = (r) => ears(joined(r));
const A = (r) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
const [part, parts] = (process.argv[2] || "1/1").split("/").map(Number);
if (!(part >= 1 && part <= parts)) throw new Error("part/parts, for example 2/4");
let n = 0, open = 0, vol = 0, bad = 0, max = 0;
for (const m of fs.readdirSync("static/data").filter((f) => /^building-models.*\.json$/.test(f)).flatMap((f) => JSON.parse(fs.readFileSync(`static/data/${f}`, "utf8")).m).filter((_, i) => i % parts === part - 1)) {
  solids(m, tri).forEach((s, i) => {
    n++;
    const f = m.f[i], want = (A(f.r[0]) - f.r.slice(1).reduce((x, h) => x + A(h), 0)) * (f.t - f.b), E = new Map();
    let v = 0;
    for (const [p, q, r] of s.tris) {
      v += (p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0])) / 6;
      for (const [x, y] of [[p, q], [q, r], [r, p]]) { const k = x + "|" + y, o = y + "|" + x; if (E.get(o)) E.set(o, E.get(o) - 1); else E.set(k, (E.get(k) || 0) + 1); }
    }
    if ([...E.values()].some(Boolean)) open++;
    if (Math.abs(v - want) > .01 * Math.abs(want) + 1) { vol++; if (vol < 6) console.log("volume", m.id, i, f.k, want.toFixed(1), v.toFixed(1)); }
  });
  const col = { upper: [.9, .8, .7] }, g = glb(m, tri, col, "x"), d = new DataView(g), t = stl(m, tri), j = JSON.parse(geojson(m, "x"));
  const L = d.getUint32(12, true), J = JSON.parse(new TextDecoder().decode(new Uint8Array(g, 20, L)));
  max = Math.max(max, g.byteLength, t.byteLength);
  if (d.getUint32(0, true) !== 0x46546c67 || d.getUint32(8, true) !== g.byteLength || J.buffers[0].byteLength !== g.byteLength - 28 - L || J.accessors.some((x) => (x.min || []).some((v) => !isFinite(v)))) { bad++; console.log("glb", m.id); }
  if (t.byteLength !== 84 + 50 * new DataView(t).getUint32(80, true)) { bad++; console.log("stl", m.id); }
  if (j.features.length !== m.f.length || j.features.some((f) => f.geometry.coordinates.some((r) => String(r[0]) !== String(r.at(-1))))) { bad++; console.log("geojson", m.id); }
}
console.log(n, "solids,", open, "not closed,", vol, "volumes off,", bad, "bad files, largest", Math.round(max / 1024), "KB");
const M = fs.readdirSync("static/data").filter((f) => /^building-models.*\.json$/.test(f)).flatMap((f) => JSON.parse(fs.readFileSync(`static/data/${f}`, "utf8")).m), all = geojsonAll(M, () => "x"), G = JSON.parse(all);
console.log("all in one:", G.features.length, "floors of", new Set(G.features.map((f) => f.properties.id)).size, "buildings,", Math.round(all.length / 1024), "KB");
if (vol || bad || G.features.length !== M.reduce((s, m) => s + m.f.length, 0) || (parts === 1 && G.features.length !== n) || new Set(G.features.map((f) => f.properties.id)).size !== M.length || /<[a-z]/.test(all)) process.exit(1);
// a model's own `vol` names its sources: the map must not keep its volumes for shadows and sight under that name (it did, 25.12.2026)
if (/\.vol\s*=(?!=)/.test(fs.readFileSync("static/js/bldmodels.js", "utf8"))) { console.log("bldmodels.js writes over .vol"); process.exit(1); }
