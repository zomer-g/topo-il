// A walk along one bridge, in its card: at every place the level of the road on it, the deck's underside, what passes below and the
// clear height between them, as the bridge's plan gives them (server/bridgefull.py, docs/bridge-full-model.md). Planned, not measured.
// A bridge whose elements were not read from a plan shows no number at all.
import { $ } from "./util.js";
import { esc, go } from "./tunnels.js";

const W = 300, H = 132, TOP = 14, BOT = 12;
const lvl = (v) => v.toLocaleString("he-IL", { minimumFractionDigits: 1, maximumFractionDigits: 1 }), num = (v) => `<bdi>${lvl(v)}</bdi> מ'`;
/** A clear height is rounded down, never up. */
export const clear = (v) => Math.floor(v * 10 + 1e-6) / 10;
const NAME = { surface: "גובה פני הכביש", underside: "תחתית הגשר", depth: "עובי הגשר", fall_left: "שיפוע לרוחב, שמאל", fall_right: "שיפוע לרוחב, ימין", edge_left: "קצה שמאל", edge_right: "קצה ימין", pier: "עמודים", abutment: "נציבי קצה", clearance: "מרווח שרשום בתוכנית" };
const HOW = { read: "נקרא מהתוכנית", calculated: "חושב על ידינו", missing: "חסר" };
const GONE = { deck_surface: "הגובה שעל הגשר", underside: "תחתית הגשר", low_surface: "גובה מה שעובר מתחת", deck_fall: "השיפוע לרוחב של הגשר", deck_edges: "קצות הגשר", low_fall: "השיפוע לרוחב למטה", low_edges: "הקצוות למטה" };
const sure = (c) => !c.miss.length, smallest = (c) => c.at.find((a) => a[0] === c.min);

/** What passes under the bridge at the place i: [crossing, its values there]. The ground only where no road or railway passes. */
export const under = (b, i) => { const q = b.cross.map((c) => [c, c.at.find((a) => a[0] === i)]).filter(([, a]) => a), r = q.filter(([c]) => !c.ground); return r.length ? r : q; };
/** The place of the smallest clear height along the bridge, or null. */
export function least(b) {
  let m = null;
  for (const c of b.cross) { const a = !c.ground && smallest(c); if (a && (!m || a[1] < m.a[1])) m = { c, a }; }
  return m;
}

export const none = () => '<p class="bw-none">אין לנו נתונים על המרווח מתחת לגשר הזה.</p>';

/** The long section, from the first abutment (left) to the last, its heights stretched to fit. */
export function picture(b) {
  const all = [...b.up, ...b.un, ...b.cross.flatMap((c) => c.at.map((a) => a[2]))].filter((v) => v !== null);
  const lo = Math.min(...all) - 1, hi = Math.max(...all) + 0.5, n = b.line.length - 1, X = (i) => (i / n) * W, Y = (v) => TOP + (hi - v) / (hi - lo || 1) * (H - TOP - BOT);
  const runs = (q, gap = 1) => { const o = []; for (const [i, v] of q) { if (!o.length || i - o.at(-1).at(-1)[0] > gap) o.push([]); o.at(-1).push([i, v]); } return o; };
  const line = (q, cls) => `<path class="${cls}" d="${q.map(([i, v], k) => (k ? "L" : "M") + X(i).toFixed(1) + " " + Y(v).toFixed(1)).join("")}${q.length === 1 ? "h.1" : ""}"/>`;
  const known = (a) => a.map((v, i) => [i, v]).filter(([, v]) => v !== null);
  const both = runs(known(b.up).filter(([i]) => b.un[i] !== null)).filter((q) => q.length > 1).map((q) => `<path class="bw-deck" d="M${[...q.map(([i, v]) => X(i).toFixed(1) + " " + Y(v).toFixed(1)), ...q.slice().reverse().map(([i]) => X(i).toFixed(1) + " " + Y(b.un[i]).toFixed(1))].join("L")}Z"/>`).join("");
  const floor = b.cross.find((c) => c.ground), foot = (i) => { const a = floor && floor.at.find((x) => x[0] === i); return a ? Y(a[2]).toFixed(1) : H - BOT; };
  const piers = b.piers.map((m) => { const i = Math.min(n, Math.round(m / b.step)), y = b.un[i] ?? b.up[i]; return y === null ? "" : `<path class="bw-pier" style="stroke-width:${Math.min(5, 100 / b.piers.length).toFixed(1)}" d="M${X(i).toFixed(1)} ${Y(y).toFixed(1)}V${foot(i)}"/>`; }).join("");
  const low = [...b.cross].reverse().map((c) => runs(c.at.map((a) => [a[0], a[2]]), 6).map((q) => line(q, c.ground ? "bw-low ground" : c.rail ? "bw-low rail" : "bw-low")).join("")).join("");
  const m = least(b), red = m ? `<path class="bw-min" d="M${X(m.a[0]).toFixed(1)} ${Y(m.a[3]).toFixed(1)}V${Y(m.a[2]).toFixed(1)}"/>` : "";
  return { X, Y, svg: `<svg class="bw-svg" viewBox="0 0 ${W} ${H}" aria-hidden="true">${both}${piers}${runs(known(b.up)).map((q) => line(q, "bw-up")).join("")}${low}${red}<path class="bw-cur" d="M0 ${TOP - 6}V${H - BOT}"/><path class="bw-gap" d=""/></svg>` };
}

export function html(b) {
  const m = least(b), n = b.line.length - 1, len = Math.round(n * b.step);
  const roads = b.cross.filter((c) => !c.ground), up = b.rail ? "פני המסילה" : "פני הכביש";
  // what is missing is said beside each road, or once when it is the same for all of them
  const gone = (c) => `${c.at.length ? "חושב רק על הציר. בצדדים המרווח יכול להיות קטן יותר. " : ""}חסר בתוכנית: ${c.miss.map((x) => GONE[x]).join(", ")}.`;
  const same = roads.length > 2 && roads[0].miss.length && roads.every((c) => gone(c) === gone(roads[0])) ? `<p class="fine">${gone(roads[0])}</p>` : "";
  const row = (c) => {
    const a = smallest(c), w = c.written.map((x) => `בתוכנית רשום: ${num(x.v)}${x.note ? ` (${esc(x.note)})` : ""}`).join(". ");
    return `<li><b>${esc(c.road)}</b> ${a ? `<button type="button" class="btn ghost" data-go="${a[0]}" aria-label="${esc(c.road)}: למקום הכי צר">${sure(c) ? "" : "על הציר "}${num(clear(a[1]))}</button>` : "<span>אין מספיק נתונים לחישוב המרווח</span>"}
      ${w ? `<small>${w}</small>` : ""}${c.miss.length && !same ? `<small>${gone(c)}</small>` : ""}</li>`;
  };
  const wrote = b.cross.flatMap((c) => c.written.map((x) => [x.v, c])).sort((p, q) => p[0] - q[0])[0], blank = roads.some((c) => !c.at.length);
  const plan = b.u ? go(esc(b.u), `תוכנית ${esc(b.plan)}`) : `תוכנית ${esc(b.plan)}`;
  return `<section class="bw" aria-label="מרווח מתוכנן לאורך הגשר"><b>מרווח מתוכנן לאורך הגשר</b>
    <p class="bw-warn">לפי התוכנית, לא מדידה. לא לתכנון מעבר של רכב גבוה.</p>
    ${m ? `<p>המרווח הקטן ביותר${sure(m.c) ? "" : " שחושב, על הציר"}: <b>${num(clear(m.a[1]))}</b>, מעל ${esc(m.c.road)}.${wrote && wrote[0] < m.a[1] ? ` בתוכנית עצמה רשום מרווח קטן יותר: <b>${num(wrote[0])}</b>, מעל ${esc(wrote[1].road)}.` : ""}${blank ? " יש מעבר נוסף שאין לנו די נתונים עליו." : ""}</p>` : ""}
    ${picture(b).svg}
    <div class="bw-go" dir="ltr"><button type="button" class="btn ghost" id="bw-prev" aria-label="5 מטרים אחורה">‹</button><input type="range" id="bw-at" dir="ltr" min="0" max="${n}" step="1" value="${m ? m.a[0] : 0}" aria-label="מקום לאורך הגשר"><button type="button" class="btn ghost" id="bw-next" aria-label="5 מטרים קדימה">›</button></div>
    <p class="bw-len"><span id="bw-m"></span> מתוך ${len} מ'</p>
    <div id="bw-out" aria-live="polite"></div>
    ${roads.length ? `<p class="bw-h">מה עובר מתחת, והמרווח הקטן ביותר בכל מקום</p>${same}<ul class="bw-list">${roads.map(row).join("")}</ul>${roads.length < b.cross.length ? '<p class="fine">בשאר המקומות רואים את הגובה מעל הקרקע, לפי קו הקרקע שבתוכנית.</p>' : ""}` : "<p>התוכנית לא מראה כביש או מסילה שעוברים מתחת לגשר.</p>"}
    <details><summary>מקור כל נתון</summary><table><thead><tr><th>נתון</th><th>מאיפה</th></tr></thead><tbody>${b.of.map((o) => `<tr><td>${o.e === "surface" ? (o.low ? "גובה" : up) : NAME[o.e]}${o.low ? ", " + esc(o.low) : ", הגשר"}</td><td>${HOW[o.how]}${o.sheet ? `. ${esc(o.sheet)}` : ""}${o.note ? `. ${esc(o.note)}` : ""}</td></tr>`).join("")}</tbody></table><p>${plan}, ${esc(b.pn)}. הקריאה נעשתה בעזרת מודל שפה (AI), והמרווחים חושבו על ידינו מהנתונים האלה.</p></details></section>`;
}

/** Wires the walk in a card that holds html(b). `mark` moves the sign on the map: the place on the deck and the lowest place under it. */
export function wire(b, mark) {
  const at = $("bw-at"), P = picture(b), svg = at.closest(".bw").querySelector("svg"), leap = Math.max(1, Math.round(5 / b.step));
  const draw = () => {
    const i = +at.value, x = P.X(i).toFixed(1), low = under(b, i), gap = low.map(([, a]) => `M${x} ${P.Y(a[3]).toFixed(1)}V${P.Y(a[2]).toFixed(1)}`).join("");
    svg.querySelector(".bw-cur").setAttribute("d", `M${x} ${TOP - 6}V${H - BOT}`);
    svg.querySelector(".bw-gap").setAttribute("d", gap);
    $("bw-m").textContent = Math.round(i * b.step) + " מ'";
    const v = (x) => (x === null ? "אין נתון" : num(x));
    $("bw-out").innerHTML = `<dl><dt>${b.rail ? "פני המסילה על הגשר" : "פני הכביש על הגשר"}</dt><dd>${v(b.up[i])}</dd><dt>תחתית הגשר</dt><dd>${v(b.un[i])}</dd>${low.map(([c, a]) => `<dt>${esc(c.road)}</dt><dd>${num(a[2])}</dd><dt class="bw-c">${c.ground ? "הגובה מעל הקרקע" : "המרווח המתוכנן"}${sure(c) ? "" : ", על הציר"}</dt><dd class="bw-c">${num(clear(a[1]))}</dd>`).join("")}</dl>${low.length ? "" : '<p class="fine">כאן לא עובר מתחת כביש או מסילה שיש לנו נתונים עליהם.</p>'}`;
    at.setAttribute("aria-valuetext", $("bw-m").textContent);
    const a = low.length && low.reduce((p, q) => (q[1][1] < p[1][1] ? q : p))[1];
    // how far down, not how high: until the map's own weekly reckoning has taken the plan's heights, the deck is drawn at another level
    mark(b.line[i], a ? [a[4], a[5], (b.up[i] ?? a[3]) - a[2]] : null);
  };
  const to = (i) => { at.value = i; draw(); };
  at.oninput = draw;
  $("bw-prev").onclick = () => to(+at.value - leap);
  $("bw-next").onclick = () => to(+at.value + leap);
  for (const x of at.closest(".bw").querySelectorAll("[data-go]")) x.onclick = () => to(+x.dataset.go);
  draw();
}
