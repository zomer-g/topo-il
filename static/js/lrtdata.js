// The light rail layer's sums, without a map (lightrail.js draws; tests/lightrail.mjs). The file is described in
// pipeline/35_light_rail.py: edges of track with the lines on each, every line there pointing at a part, which holds its state.

export const STATES = [["r", "פועל"], ["b", "בהקמה"], ["p", "מתוכנן"]];
export const CITIES = { j: "ירושלים", t: "גוש דן" };
const ORDER = { r: 0, b: 1, p: 2 };

/** What is shown: c city ("", j, t), off lines hidden, s states shown, g "" | "u" under the ground only | "a" above it only */
export const fresh = () => ({ c: "", off: new Set(), s: new Set(["r", "b", "p"]), g: "" });
const shown = (v, d, id, part) => !v.off.has(id) && v.s.has(d.parts[part].s);

/** The lines to draw: one feature per line on an edge. o: its place beside the other lines shown there, in line widths, so
 *  that hiding a line closes the gap it leaves. */
export function lines(d, v) {
  const col = Object.fromEntries(d.lines.map((l) => [l.id, l.col])), out = [];
  d.edges.forEach((e, i) => {
    if ((v.c && e.c !== v.c) || (v.g && (v.g === "u") !== !!e.u)) return;
    const on = Object.entries(e.l).filter(([id, part]) => shown(v, d, id, part));
    on.forEach(([id, part], k) => out.push({ type: "Feature", geometry: { type: "LineString", coordinates: e.g },
      properties: { e: i, l: id, k: part, s: d.parts[part].s, u: e.u ? 1 : 0, c: col[id], o: k - (on.length - 1) / 2 } }));
  });
  return out;
}

/** The stations to draw: s the most advanced state among the lines shown there, u 1 when it is under the ground for all of them */
export function stops(d, v) {
  const out = [];
  d.stations.forEach((t, i) => {
    if (v.c && t.c !== v.c) return;
    const on = Object.entries(t.l).filter(([id, part]) => shown(v, d, id, part) && (!v.g || (v.g === "u") === t.u.includes(id)));
    if (!on.length) return;
    const s = on.map(([, part]) => d.parts[part].s).sort((a, b) => ORDER[a] - ORDER[b])[0];
    out.push({ type: "Feature", geometry: { type: "Point", coordinates: t.p }, properties: { i, n: t.n, s, u: on.every(([id]) => t.u.includes(id)) ? 1 : 0, m: on.length } });
  });
  return out;
}

/** Link: c:<city>;h:<hidden lines>;s:<states shown>;g:<u|a>, or on:1 when nothing is filtered */
export function toLink(v) {
  const o = {};
  if (v.c) o.c = v.c;
  if (v.off.size) o.h = [...v.off].join(".");
  if (v.s.size < 3) o.s = STATES.map(([k]) => k).filter((k) => v.s.has(k)).join("") || "0";
  if (v.g) o.g = v.g;
  return Object.keys(o).length ? o : { on: 1 };
}
export function fromLink(o, d) {
  const v = fresh(), ids = new Set(d.lines.map((l) => l.id));
  if (CITIES[o.c]) v.c = o.c;
  for (const id of String(o.h ?? "").split(".")) if (ids.has(id)) v.off.add(id);
  if (o.s != null) v.s = new Set([...String(o.s)].filter((k) => k in ORDER));
  if (o.g === "u" || o.g === "a") v.g = o.g;
  return v;
}

/** The first and last corner of a line, all its parts: [[w, s], [e, n]] */
export function box(d, id) {
  const b = [180, 90, -180, -90];
  for (const e of d.edges) if (id in e.l) for (const [x, y] of e.g) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
  return [[b[0], b[1]], [b[2], b[3]]];
}
