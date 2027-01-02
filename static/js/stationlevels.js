// The levels of an underground station, and its picture from the side (stations.js). No map here: node tests/stations.mjs.
// Which pieces of a station make a level, from the street down. `main`: the ones its name points at.
const OF = [["in", "קומת הכניסה", ["floor-entrance"], ["entrance"]], ["pas", "אולם הנוסעים", ["floor-passengers"], ["entrance"]], ["way", "מדרגות נעות ומעליות", ["escalators"], ["escalator-tunnel", "shaft", "stairs", "lifts", "opening", "floor-middle"]],
  ["hall", "האולם המרכזי", ["hall"], ["passage"]], ["plat", "הרציפים", ["platform-north", "platform-south"], ["cavern-north", "cavern-south", "track-north", "track-south", "platform-stairs"]]];
// The light rail of Tel Aviv: two sets of stairs and lifts, one from the street to the ticket hall and one from there to the platform
const COAST = [["way", "מהרחוב לאולם", ["escalators"], ["escalator-tunnel", "stairs", "lifts", "opening", "floor-middle"]], ["hall", "אולם הכרטיסים", ["hall"], ["passage", "hall-floor"]],
  ["down", "מהאולם לרציף", ["escalators-down", "stairs-down"], ["lifts-down"]], ["plat", "הרציפים", ["platform-north", "platform-south"], ["cavern-north", "track-north", "track-south"]]];
const WHAT = [["escalator", "מדרגות נעות"], ["stairs", "מדרגות"], ["lift", "מעליות"]];
/** Tells the two sets apart (by the height of the ticket hall's floor) and gives that floor a surface of its own. `seen`: halls that have one, since two stations may share a hall. */
export function stages(s, seen = new Set()) {
  const halls = s.parts.filter((x) => x.k === "hall");
  // one without a hall under the ground: everything is at the platforms' level, and the second set goes under the tracks from one to the other
  const flat = !halls.length, z = flat ? s.platform : Math.min(...halls.map((x) => x.f[0])), step = flat ? ["מהרחוב לרציפים", "בין הרציפים"] : ["מהרחוב לאולם", "מהאולם לרציף"];
  for (const x of s.parts) {
    const w = WHAT.find(([t]) => t === x.t);
    if (!w) continue;
    const down = Math.min(...x.f) < z - 1;
    if (down) { x.k += "-down"; x.n = `${w[1]}, ${step[1]}`; } else if (!x.n.includes("כניסה")) x.n += `, ${step[0]}`;
  }
  for (const x of halls) {
    const at = x.p[0].join() + x.f[0];
    if (!seen.has(at)) { seen.add(at); s.parts.push({ ...x, k: "hall-floor", t: "floor", n: "רצפת אולם הכרטיסים", c: x.f }); }
  }
  s.two = step;
}
/** Two lines in one station (Karlibach): the one in use comes first, and the level still being built knows it (`in`: the station in use that it is a part of). */
export function joined(T) {
  const halls = (s) => s.parts.filter((x) => x.k === "hall").map((x) => x.p[0].join() + x.f[0]), on = T.filter((s) => !s.planned);
  for (const s of T) if (s.planned) { const h = halls(s), t = h.length && on.find((x) => halls(x).some((k) => h.includes(k))); if (t) s.in = t; }
  return [...on, ...T.filter((s) => s.planned)];
}
/** Its name on the screen, and whether it is in use. */
export const title = (s, light) => (s.in ? s.n.replace(/ \((.*)\)$/, ", מפלס $1 (בבנייה)") : s.n + (s.planned ? (light ? " (בבנייה)" : " (מתוכננת)") : ""));
const m0 = (v) => (Math.round(v) || 0).toLocaleString("he-IL");
/** [{ id, name, tag (with its height), z (null for what joins levels), parts, main }] */
export function groups(s) {
  return s.lv || (s.lv = (s.two ? COAST : OF).map(([id, name, main, more]) => {
    if (s.two && (id === "way" || id === "down")) name = s.two[id === "way" ? 0 : 1];
    const own = s.parts.filter((x) => main.includes(x.k));
    const z = id === "way" || id === "down" ? null : id === "plat" ? s.platform : own.length ? own[0].f[0] : null;
    return { id, name, z, tag: z === null ? name : `${name}, ${m0(z)} מ'`, main: own, parts: own.concat(s.parts.filter((x) => more.includes(x.k))) };
  }).filter((g) => g.main.length));
}
/** The levels from the street down: [[name, height, id]]. */
export const levels = (s) => [["הרחוב", s.street, ""], ...groups(s).filter((g) => g.z !== null).map((g) => [g.name, g.z, g.id])];
/** A level in a sentence. */
export function saying(s, g) {
  if (g.z !== null) return `${g.name}: ${s.planned ? "מתוכננים ב-" : ""}${m0(g.z)} מ' מעל פני הים, ${m0(s.street - g.z)} מ' מתחת לרחוב.`;
  const z = g.main.flatMap((x) => x.c);
  if (s.two) { const w = WHAT.filter(([t]) => g.parts.some((x) => x.t === t)).map((x) => x[1]), last = w.pop(); return `${g.name}: ${w.join(", ")} ו${last}, מגובה ${m0(Math.max(...z))} לגובה ${m0(Math.min(...z))} מ' מעל פני הים.`; }
  return `${g.name}: יורדות מגובה ${m0(Math.max(...z))} לגובה ${m0(Math.min(...z))} מ' מעל פני הים.`;
}
/** How far along the platforms a place is, in metres from the start of the first. */
export function frame(s) {
  const p = s.parts.find((x) => x.t === "platform").p, k = Math.cos(p[0][1] * Math.PI / 180) * 111195, v = [(p[3][0] - p[0][0]) * k, (p[3][1] - p[0][1]) * 111195], l = Math.hypot(...v);
  return (q) => ((q[0] - p[0][0]) * k * v[0] + (q[1] - p[0][1]) * 111195 * v[1]) / l;
}
const W = 300, PW = 186, UP = 2.5, TOP = 16, INK = { in: "#a9814a", pas: "#a9814a", way: "#1f8f8b", down: "#7c3aed", hall: "#3b74b5", plat: "#d08a12" };
/** The station from its side as an SVG, heights 2.5 times what they are; `on`: the level that stands out. */
export function section(s, on) {
  const a = frame(s), all = s.parts.flatMap((x) => x.p.map(a)), a0 = Math.min(...all), sc = (PW - 8) / (Math.max(...all) - a0), low = Math.min(...s.parts.flatMap((x) => x.f));
  const X = (v) => (4 + (v - a0) * sc).toFixed(1), Y = (z) => (TOP + (s.street - z) * sc * UP).toFixed(1), H = Math.ceil(+Y(low) + 8);
  const piece = (x) => {
    const q = x.p.map(a), quad = q.length === 4 && !["box", "lift", "opening"].includes(x.t), e = quad ? [(q[0] + q[1]) / 2, (q[2] + q[3]) / 2] : [Math.min(...q), Math.max(...q)], f = quad ? x.f : [x.f[0], x.f[0]], c = quad ? x.c : [x.c[0], x.c[0]];
    if (["escalator", "stairs", "floor", "platform", "track"].includes(x.t)) return `<path class="ln${x.t === "track" ? " tr" : ""}" d="M${X(e[0])} ${Y(c[0])}L${X(e[1])} ${Y(c[1])}"/>`;
    return `<path class="sh" d="M${X(e[0])} ${Y(f[0])}L${X(e[1])} ${Y(f[1])}V${Y(c[1])}L${X(e[0])} ${Y(c[0])}Z"/>`;
  };
  const G = groups(s), done = new Set(), y = G.map((g) => (g.z === null ? (+Y(Math.max(...g.main.flatMap((x) => x.c))) + +Y(Math.min(...g.main.flatMap((x) => x.c)))) / 2 : +Y(g.z)));
  // names under each other, at least a line apart
  for (let i = 0, last = TOP; i < y.length; i++) { y[i] = Math.max(y[i], last + 15); last = y[i]; }
  const body = [...G].reverse().map((g) => ({ g, own: g.parts.filter((x) => !done.has(x) && done.add(x)) })).map(({ g, own }) => `<g data-lv="${g.id}" class="lv${on === g.id ? " on" : on ? " dim" : ""}" style="--c:${INK[g.id]}">${own.map(piece).join("")}</g>`).join("");
  const names = G.map((g, i) => {
    const ends = g.main.flatMap((x) => x.p.map(a)), to = Math.max(...ends), z = g.z === null ? Math.min(...g.main.flatMap((x) => x.c)) + 20 : g.z, from = g.z === null ? to - 50 : to;
    return `<g data-lv="${g.id}" class="nm${on === g.id ? " on" : on ? " dim" : ""}"><path d="M${X(from)} ${Y(z)}L${PW + 4} ${y[i].toFixed(1)}"/><text x="${PW + 7}" y="${(y[i] + 3.6).toFixed(1)}">${g.z === null ? (s.two ? g.name : "מדרגות ומעליות") : `${g.name} ${m0(g.z)}`}</text></g>`;
  }).join("");
  const h = Math.max(H, Math.ceil(y.at(-1) + 10));
  return `<svg class="sta-svg" viewBox="0 0 ${W} ${h}" role="img" aria-label="חתך של התחנה מהצד: ${levels(s).map(([n, v]) => `${n} ${m0(v)}`).join(", ")} מ' מעל פני הים"><rect class="earth" x="0" y="${TOP}" width="${PW}" height="${h - TOP}"/>` +
    `<path class="street" d="M0 ${TOP}H${PW}"/><text x="${PW + 7}" y="${TOP + 3}">הרחוב ${m0(s.street)}</text>${body}${names}</svg>`;
}
