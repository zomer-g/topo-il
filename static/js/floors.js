// A building model opened at one of its floors (bldmodels.js): what the floors are, and what is left to draw.
// Only levels that are written in the model count: a mass that stands for several floors is not divided, since where its floors
// are is not known. No map and no page here: node tests/floors.mjs.
const THICK = 1.8, APART = 2.2, WALL = 1.1;       // metres: a floor, not a parapet or a step of a sloping roof; two floors, not two wings at half a level; the walls left standing
/** [{ z, end, area, name }] from the lowest floor up: its level in the drawing, where the next begins, its area by the model. */
export function storeys(md) {
  const main = md.f.filter((f) => ["basement", "ground", "upper"].includes(f.k) && f.a >= 4);      // no posts, and no roofs over nothing
  if (!main.length) return [];
  let of = main.filter((f) => f.t - f.b >= THICK);
  const lo = Math.min(...main.map((f) => f.b)), hi = Math.max(...main.map((f) => f.t));
  // a building all of thin slices (domes, sloping walls): the slices are what there is
  if (!of.length || Math.max(...of.map((f) => f.t)) - Math.min(...of.map((f) => f.b)) < (hi - lo) / 2) of = main;
  const big = Math.max(...of.map((f) => f.a)), S = [];
  of = of.filter((f) => f.a >= Math.min(12, big * .1)).sort((a, b) => a.b - b.b);
  for (const f of of) {
    const s = S[S.length - 1];
    if (s && f.b < s.from + APART) s.f.push(f); else S.push({ from: f.b, f: [f] });
  }
  S.forEach((s, i) => {
    const main = s.f.reduce((a, f) => (f.a * (f.t - f.b) > a.a * (a.t - a.b) ? f : a));      // a low plinth is wider than the floor on it
    s.z = main.b;
    s.end = S[i + 1] ? S[i + 1].from : Math.max(s.from + THICK, main.t);
    // what stands beside the main mass, not the plinth under it or the slices above it
    s.area = s.f.filter((f) => f === main || (f.b < main.t - .3 && f.t > main.b + .3)).reduce((n, f) => n + f.a, 0);
  });
  const zero = S.reduce((a, s, i) => (Math.abs(s.z) < Math.abs(S[a].z) ? i : a), 0);
  return S.map((s, i) => ({ z: s.z, from: s.from, end: s.end, own: s.f, area: s.area, name: i === zero ? "קומת הכניסה" : i > zero ? `קומה ${i - zero}` : zero - i === 1 ? "קומה מתחת לכניסה" : `${zero - i} קומות מתחת לכניסה` }));
}
/** The masses to draw with floor i open: those under it whole; its own as a floor with low walls round it (`open`); nothing above. */
export function opened(md, S, i) {
  const { z, from, end, own } = S[i], out = [];
  for (const f of md.f) {
    if (f.b >= end - .5 && !own.includes(f)) continue;                 // the floors above, their balconies' slabs and the parapets of this one's roof
    if (f.t <= z + .3 && f.b < z) { out.push(f); continue; }
    if (f.k === "balcony") { out.push(f.t > end ? { ...f, t: Math.max(f.b + .1, z + WALL) } : f); continue; }
    out.push({ ...f, t: Math.min(f.t, (f.b < from - .01 ? z : f.b) + WALL), open: true });
  }
  return out;
}
