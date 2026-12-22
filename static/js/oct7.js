// October 7 and the Iron Swords war (mode "oct7", tools list "מאגר 7 באוקטובר"): the places where the
// people in oct7database.com were killed, fell or were taken, over the whole war, with a search by name
// or place, filters (front, role, what happened), the war's chapters as quick ranges, and a timeline
// (histogram, slider, play). oct7database is a volunteer database, NOT an official source: the panel,
// the legend and every card say so. Its owners approved showing it here (Guy, 2026-12-22).
// Data: static/data/oct7.json from pipeline/31_oct7.py. Everyone by name, the hostages who survived
// captivity too (Guy, same day). Never in an embed. Nothing is sent anywhere.
import { $ } from "./util.js";
import { touch } from "./state.js";

const SRC = "x-o7", NSRC = "x-o7-new", ASRC = "x-o7-ar", SSRC = "x-o7-sel", DAY = 86400000;
const FONT = ["Noto Sans Regular"];
const RED = "#B3261E", BLUE = "#2456A6", PINK = "#C2185B";
// history in one quiet shade each; a person who just came up on the timeline flashes bright and fades into it
const OLD_RED = "#A35B54", OLD_BLUE = "#6F82A6", NEW_RED = "#FF2A1A", NEW_BLUE = "#1F7BFF";
const SPEEDS = { 1: 1, 2: 7, 3: 30 };   // days a second
export const NOTE = "מקור לא רשמי: oct7database.com, מאגר מתנדבים אזרחי, מוצג באישור המאגר. המידע לא אומת על ידינו ועלול להכיל טעויות. תיקונים: info@oct7database.com.";
const SITE = "https://www.oct7database.com";
// role groups, as on their map
const RGROUP = { civ: ["אזרח", "צוות רפואי", "כבאי"], pol: ["שוטר"], frc: ["חייל", "כיתת כוננות", 'שב"כ'] };
const RNAME = { civ: "אזרחים, כבאים וצוותים רפואיים", pol: "משטרה", frc: 'חיילים, שב"כ וכיתות כוננות' };
const PREC = { e: "מיקום מדויק", a: "מיקום מקורב", n: "השכונה בלבד (כתובות בבתים לא פורסמו)", c: "מקבץ אזורי: המיקום המדויק ידוע למאגר ואינו מוצג" };
// the war's chapters, as on their map
// (7 to 10 October have their own tour of the sites, so the timeline starts on the 11th)
const CHAPTERS = [
  { n: "מ-11 באוקטובר", a: "2023-10-11" },
  { n: "כל המלחמה" },
  { n: "התמרון בעזה", a: "2023-10-27", z: "2025-10-10", zn: "g" },
  { n: "עם כלביא (איראן)", a: "2025-06-13", z: "2025-06-24", zn: "i" },
  { n: "שאגת הארי", a: "2026-02-28", z: "2026-06-17", f: ["צפון", "איראן"], zn: "i" },
  { n: "הצפון", f: ["צפון", "עיראק"], zn: "i" },
];

let map, pad = (x) => x, data = null, loading = null, active = false;
let fronts = new Set(), roles = new Set(), show = new Set(["k", "c", "h"]), basis = "d";
let a0 = 0, z0 = 0, a = 0, z = 0, t = 0;          // data range; the chosen range; the slider's date
let playing = false, speed = 2, raf = 0, last = 0, lastDrawn = -1, lastDrawAt = 0;
let sel = null, q = "", qTimer = 0, bins = [], binW = 1;
let wantPlay = false;
// the tour of 7 to 10 October (tab "s"): stops are a day and a site, north to south within a day
const TOUR_A = "2023-10-07", TOUR_Z = "2023-10-10";
const TSPEED = { 1: 1.6, 2: 1, 3: 0.55 };   // dwell factor
// the timeline keeps the Gaza Strip apart from Israel and the other fronts (Guy): separate events
// the Strip, roughly (the fence and the coast); a point inside it is "g", anywhere else "i"
const GAZA = [[34.2195, 31.3233], [34.4905, 31.596], [34.5675, 31.5455], [34.505, 31.492], [34.456, 31.433], [34.385, 31.37], [34.363, 31.309], [34.267, 31.22]];
const ZNAME = { g: "רצועת עזה", i: "ישראל ושאר הזירות" };
let zone = "g";
function inGaza([x, y]) {
  let c = false;
  for (let i = 0, j = GAZA.length - 1; i < GAZA.length; j = i++) {
    const [x1, y1] = GAZA[i], [x2, y2] = GAZA[j];
    if ((y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) c = !c;
  }
  return c;
}
let tab = "s", stops = [], stopOf = new Map(), ti = -1, tpos = -1, tspeed = 2, tStart = 0, tDwell = 0, tourWanted = null;
let tok = 0, arrive = true;   // a camera move under way; the stop's time starts once it has landed and the map is drawn

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (n) => Number(n).toLocaleString("he-IL");
const dayOf = (s) => { const v = Date.parse(String(s).slice(0, 10)); return Number.isFinite(v) ? Math.floor(v / DAY) : null; };
const dateTxt = (d) => new Date(d * DAY).toLocaleDateString("he-IL", { day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" });
const monthTxt = (d) => new Date(d * DAY).toLocaleDateString("he-IL", { month: "long", year: "numeric", timeZone: "UTC" });
const ymd = (d) => new Date(d * DAY).toISOString().slice(0, 10).replace(/-/g, "");
const fromYmd = (s) => { const m = String(s).match(/^(\d{4})(\d{2})(\d{2})$/); return m ? dayOf(`${m[1]}-${m[2]}-${m[3]}`) : null; };
const fold = (s) => String(s || "").replace(/[֑-ׇ"'`׳״\-–,;.()]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
const when = (p) => (basis === "x" && p.x != null ? p.x : p.d);
const inTour = (p) => { const d = p.d; return d != null && d >= dayOf(TOUR_A) && d <= dayOf(TOUR_Z); };
// the axis the map moves along: the date on the timeline, the stop's number on the tour
const key = (p) => (tab === "s" ? stopOf.get(p.i) : when(p));
const lo = () => (tab === "s" ? 0 : a), hi = () => (tab === "s" ? stops.length - 1 : z);
const cur = () => (tab === "s" ? hi() : Math.min(t, z));   // the tour shows every site from the start
const roleGroup = (r) => Object.keys(RGROUP).find((g) => RGROUP[g].includes(data.ro[r])) || "civ";

async function load() {
  if (data) return data;
  if (!loading) loading = fetch("/static/data/oct7.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  try { data = await loading; } catch (e) { loading = null; throw e; }
  for (const p of data.p) { p._z = inGaza(p.c) ? "g" : "i"; p._g = roleGroup(p.r); p._f = fold(`${p.n} ${p.l} ${p.dl || ""} ${p.re || ""}`); }
  const ds = data.p.map((p) => p.d).concat(data.p.map((p) => p.x).filter((x) => x != null)).filter((x) => x != null);
  a0 = Math.min(...ds); z0 = Math.max(...ds);
  if (!a) { a = a0; z = z0; t = z0; }
  return data;
}

export function init(m, o = {}) {
  map = m;
  if (o.pad) pad = o.pad;
  $("o7-note").innerHTML = noteLinks();
  $("o7-ch").innerHTML = CHAPTERS.map((c, i) => `<button type="button" data-c="${i}"${i ? "" : ' class="on"'}>${esc(c.n)}</button>`).join("");
  $("o7-ch").onclick = (e) => { const b = e.target.closest("button[data-c]"); if (b) chapter(+b.dataset.c); };
  $("o7-fr").onclick = (e) => { const b = e.target.closest("button[data-f]"); if (b) { toggle(fronts, b.dataset.f, b.dataset.f === ""); redraw(true); } };
  $("o7-ro").onclick = (e) => { const b = e.target.closest("button[data-r]"); if (b) { toggle(roles, b.dataset.r, b.dataset.r === ""); redraw(true); } };
  $("o7-st").onclick = (e) => { const b = e.target.closest("button[data-s]"); if (!b) return; const k = b.dataset.s; if (show.has(k)) { if (show.size > 1) show.delete(k); } else show.add(k); redraw(true); };
  $("o7-b").onclick = (e) => { const b = e.target.closest("button[data-b]"); if (b) { basis = b.dataset.b; redraw(true); } };
  $("o7-t").oninput = (e) => { stop(); t = +e.target.value; draw(); };
  $("o7-play").onclick = () => (playing ? stop() : play());
  $("o7-back").onclick = () => { stop(); seek(t - step()); };
  $("o7-fwd").onclick = () => { stop(); seek(t + step()); };
  $("o7-sp").onclick = (e) => { const b = e.target.closest("button[data-sp]"); if (b) { speed = +b.dataset.sp; marks(); touch(); } };
  $("o7-fit").onclick = () => fitVisible();
  $("o7-zn").onclick = (e) => { const b = e.target.closest("button[data-zn]"); if (b && b.dataset.zn !== zone) { stop(); zone = b.dataset.zn; redraw(true); fitVisible(); } };
  $("o7-tab").onclick = (e) => { const b = e.target.closest("button[data-tab]"); if (b) setTab(b.dataset.tab); };
  $("o7-tplay").onclick = () => (playing ? stop() : tourPlay());
  $("o7-tback").onclick = () => { stop(); goStop(ti - 1); touch(); };
  $("o7-tfwd").onclick = () => { stop(); goStop(ti + 1); touch(); };
  $("o7-ts").oninput = (e) => { stop(); goStop(+e.target.value); touch(); };
  $("o7-tsp").onclick = (e) => { const b = e.target.closest("button[data-tsp]"); if (b) { tspeed = +b.dataset.tsp; if (playing && stops[ti]) tDwell = dwell(stops[ti]); marks(); touch(); } };
  $("o7-tcard").onclick = (e) => { const b = e.target.closest("button[data-p]"); if (b) { stop(); pickPerson(+b.dataset.p, true); } };
  // a drag or a wheel on the map pauses the tour, so the viewer can look around
  map.on("movestart", (e) => { if (active && playing && tab === "s" && e.originalEvent) stop(); });
  $("o7-hist").onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    stop(); seek(a + ((r.right - e.clientX) / r.width) * (z - a));   // right to left, like the slider in RTL
  };
  $("o7-q").oninput = () => { clearTimeout(qTimer); qTimer = setTimeout(() => { q = $("o7-q").value; results(); }, 150); };
  $("o7-q").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); $("o7-res").querySelector("button")?.click(); } };
  $("o7-res").onclick = (e) => {
    const b = e.target.closest("button[data-p]");
    if (b) pickPerson(+b.dataset.p, true);
  };
  $("o7-x").onclick = () => { sel = null; $("o7-card").hidden = true; drawSel(); touch(); };
  $("o7-card").onclick = (e) => {
    const b = e.target.closest("button[data-p]");
    if (b) pickPerson(+b.dataset.p, true);
  };
}
function toggle(set, v, all) {
  if (all) { set.clear(); return; }
  if (set.has(v)) set.delete(v); else set.add(v);
}

export async function activate() {
  active = true;
  $("o7-status").textContent = "טוען...";
  try { await load(); } catch (e) { $("o7-status").textContent = "לא הצלחנו לטעון את הנתונים. נסו שוב מאוחר יותר."; return; }
  if (!active) return;
  $("o7-status").textContent = "";
  $("o7-upd").textContent = `הנתונים נקראו מהמאגר ב-${dateTxt(dayOf(data.u))}.`;
  addLayers();
  marks();
  redraw();
  if (wantPlay) { wantPlay = false; play(); }
}
export function deactivate() {
  active = false;
  stop();
  for (const id of ["x-o7-sl", "x-o7-sd", "x-o7-sr", "x-o7-nm", "x-o7-ring", "x-o7-glow", "x-o7-sn", "x-o7-pt", "x-o7-al", "x-o7-af"]) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of [SRC, NSRC, ASRC, SSRC]) if (map.getSource(id)) map.removeSource(id);
}

// ---------- the map ----------
const empty = () => ({ type: "FeatureCollection", features: [] });
function addLayers() {
  if (map.getSource(SRC)) return;
  glowShown = null;
  map.addSource(ASRC, { type: "geojson", data: empty(), attribution: credit() });
  // the places as of the date shown: one circle per place and colour, set again when the day changes
  // (no clustering: clusters regrouping every day made the map flicker instead of moving through time)
  map.addSource(SRC, { type: "geojson", data: empty() });
  // every person in the range, set only when the filters change; the timeline moves them by paint alone
  map.addSource(NSRC, { type: "geojson", data: empty() });
  map.addSource(SSRC, { type: "geojson", data: empty() });
  map.addLayer({ id: "x-o7-af", type: "fill", source: ASRC, paint: { "fill-color": PINK, "fill-opacity": 0.08 } });
  map.addLayer({ id: "x-o7-al", type: "line", source: ASRC, paint: { "line-color": PINK, "line-width": 1.6, "line-dasharray": [2, 1.5] } });
  const old = ["case", ["==", ["get", "b"], 1], OLD_BLUE, OLD_RED];
  // newer places drawn over older ones
  map.addLayer({ id: "x-o7-pt", type: "circle", source: SRC, layout: { "circle-sort-key": ["get", "t"] },
    paint: { "circle-color": old,
      "circle-opacity": ["case", ["==", ["get", "k"], "e"], 0.75, 0.4],
      "circle-stroke-color": ["case", ["==", ["get", "k"], "e"], "#fff", old],
      "circle-stroke-width": 1.2,
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, ["interpolate", ["linear"], ["sqrt", ["get", "n"]], 1, 3, 5, 9, 30, 22],
        12, ["interpolate", ["linear"], ["sqrt", ["get", "n"]], 1, 5, 4, 11, 20, 26]] } });
  map.addLayer({ id: "x-o7-sn", type: "symbol", source: SRC, filter: [">", ["get", "n"], 1], minzoom: 8,
    layout: { "text-field": ["to-string", ["get", "n"]], "text-font": FONT, "text-size": 11, "symbol-sort-key": ["get", "t"] },
    paint: { "text-color": "#fff", "text-halo-color": old, "text-halo-width": 1 } });
  // the people who just came up: a bright dot that shrinks and fades into the place under it, a ring
  // spreading out from it, and close in their name; always above every older mark
  const now = ["case", ["==", ["get", "b"], 1], NEW_BLUE, NEW_RED];
  map.addLayer({ id: "x-o7-ring", type: "circle", source: NSRC, layout: { "circle-sort-key": ["get", "d"] },
    paint: { "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": now, "circle-stroke-width": 2, "circle-opacity": 0, "circle-stroke-opacity": 0, "circle-radius": 6 } });
  map.addLayer({ id: "x-o7-glow", type: "circle", source: NSRC, layout: { "circle-sort-key": ["get", "d"] },
    paint: { "circle-color": now, "circle-stroke-color": "#fff", "circle-stroke-width": 1.5, "circle-opacity": 0, "circle-stroke-opacity": 0, "circle-radius": 6 } });
  map.addLayer({ id: "x-o7-nm", type: "symbol", source: NSRC, minzoom: 11,
    layout: { "text-field": ["get", "n"], "text-font": FONT, "text-size": 12, "text-offset": [0, -1.4], "text-anchor": "bottom", "symbol-sort-key": ["-", 0, ["get", "d"]] },
    paint: { "text-color": "#111827", "text-halo-color": "#fff", "text-halo-width": 1.5, "text-opacity": 0 } });
  // the picked person: a ring on the event place, the death place (when different) and a line between
  map.addLayer({ id: "x-o7-sl", type: "line", source: SSRC, filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": "#111827", "line-width": 1.5, "line-dasharray": [2, 2] } });
  map.addLayer({ id: "x-o7-sr", type: "circle", source: SSRC, filter: ["==", ["get", "w"], "e"],
    paint: { "circle-radius": 13, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": "#111827", "circle-stroke-width": 2.5 } });
  map.addLayer({ id: "x-o7-sd", type: "circle", source: SSRC, filter: ["==", ["get", "w"], "d"],
    paint: { "circle-radius": 6, "circle-color": "#fff", "circle-stroke-color": "#111827", "circle-stroke-width": 2 } });
}
const credit = () => `<a href="${SITE}" target="_blank" rel="noopener">oct7database.com</a> (מקור לא רשמי, באישור המאגר)`;

// who passes the filters, regardless of the date
function passes(p) {
  if (tab === "t" && p._z !== zone) return false;
  if (fronts.size && !fronts.has(data.fr[p.f])) return false;
  if (roles.size && !roles.has(p._g)) return false;
  return show.has(data.sg[p.s]);
}
const inRange = (d) => d != null && d >= lo() && d <= cur();

// a blue place on the very same point as a red one (a neighbourhood's middle) moves a little east, so both show
let redAt = new Set(), glowShown = null;
const at = (c, blue) => (blue && redAt.has(c.join(",")) ? [c[0] + 0.0002, c[1]] : c);
const blueOf = (p) => (data.sg[p.s] === "h" ? 1 : 0);

// everyone in the range who passes the filters, for the bright "just now" marks
function people() {
  if (!data || !map.getSource(NSRC)) return;
  const ps = data.p.filter((p) => { if (!passes(p)) return false; const d = key(p); return d != null && d >= lo() && d <= hi(); });
  redAt = new Set(ps.filter((p) => !blueOf(p)).map((p) => p.c.join(",")));
  map.getSource(NSRC).setData({ type: "FeatureCollection", features: ps.map((p) => ({ type: "Feature",
    geometry: { type: "Point", coordinates: at(p.c, blueOf(p)) }, properties: { d: key(p), b: blueOf(p), n: p.n } })) });
}

// how long (in days of the timeline) a new mark stays bright: about a second and a half of playing
const glowDays = () => (tab === "s" ? 1.6 : Math.max(1, 1.6 * (t < a0 + 3 && speed > 1 ? 1.5 : SPEEDS[speed])));
function paintTime() {
  if (!map.getLayer("x-o7-glow")) return;
  const on = tab === "s" ? ti >= 0 : playing || t < z;
  if (on !== glowShown) {
    glowShown = on;
    for (const id of ["x-o7-glow", "x-o7-ring", "x-o7-nm"]) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  }
  if (!on) return;
  // paused on a day: that whole day is new; on the tour the stop's marks fade over the next stop
  const W = glowDays(), T = tab === "s" ? tpos : Math.min(t, z) + (playing ? 0 : 1);
  const age = ["-", T, ["get", "d"]];
  const live = ["all", [">=", ["get", "d"], lo()], [">=", age, 0], ["<=", age, W]];
  const fade = (from, to) => ["case", live, ["interpolate", ["linear"], age, 0, from, W, to], 0];
  map.setPaintProperty("x-o7-glow", "circle-opacity", fade(1, 0));
  map.setPaintProperty("x-o7-glow", "circle-stroke-opacity", fade(1, 0));
  map.setPaintProperty("x-o7-glow", "circle-radius", ["case", live, ["interpolate", ["linear"], age, 0, 11, W, 5], 5]);
  map.setPaintProperty("x-o7-ring", "circle-stroke-opacity", playing ? fade(0.9, 0) : 0);   // the ring only while moving
  map.setPaintProperty("x-o7-ring", "circle-radius", ["case", live, ["interpolate", ["linear"], age, 0, 8, W, 34], 8]);
  map.setPaintProperty("x-o7-nm", "text-opacity", ["case", live, ["interpolate", ["linear"], age, 0, 1, W * 0.6, 1, W, 0], 0]);
}

function draw() {
  if (!data || !map.getSource(SRC)) return;
  lastDrawAt = performance.now();
  const groups = new Map();
  let n = 0, total = 0;
  const areas = new Set();
  for (const p of data.p) {
    if (!passes(p)) continue;
    const d = key(p);
    if (d != null && d >= lo() && d <= hi()) total++;
    if (!inRange(d)) continue;
    n++;
    const blue = blueOf(p);
    const gk = p.c.join(",") + "," + blue;
    let g = groups.get(gk);
    if (!g) groups.set(gk, (g = { c: p.c, k: p.k, b: blue, n: 0, ids: [], t: d }));
    g.n++; g.ids.push(p.i); if (d > g.t) g.t = d;
    if (p.a != null) areas.add(p.a);
  }
  map.getSource(SRC).setData({ type: "FeatureCollection", features: [...groups.values()].map((g) => ({ type: "Feature", geometry: { type: "Point", coordinates: at(g.c, g.b) }, properties: { n: g.n, k: g.k, b: g.b, ids: g.ids.join(","), t: g.t } })) });
  map.getSource(ASRC).setData({ type: "FeatureCollection", features: [...areas].map((i) => ({ type: "Feature", geometry: { type: "Polygon", coordinates: [data.ar[i].g] }, properties: { n: data.ar[i].n } })) });
  if (tab === "s") tourText(n, total);
  else {
    $("o7-t").min = String(a); $("o7-t").max = String(z); $("o7-t").value = String(Math.round(Math.min(t, z)));
    $("o7-date").textContent = t >= z ? `${dateTxt(a)} עד ${dateTxt(z)}` : `${dateTxt(a)} עד ${dateTxt(Math.floor(t))}`;
    $("o7-n").textContent = `מוצגים ${num(n)} מתוך ${num(total)} אנשים בטווח.`;
  }
  histCursor();
  paintTime();
}
function redraw(user) {
  if (!data) return;
  if (tab === "s") buildTour();
  marksFilters();
  if (tab === "t") hist();
  people();
  draw();
  if (user) touch();
}

// ---------- filters ----------
function marksFilters() {
  const base = data.p.filter((p) => { if (tab === "s") return inTour(p); const d = when(p); return d != null && d >= a && d <= z; });
  const cnt = (f) => base.filter(f).length;
  const frs = [...new Set(data.fr)];
  const frN = frs.map((f) => [f, cnt((p) => data.fr[p.f] === f && passesExcept(p, "f"))]).filter(([, c]) => c).sort((x, y) => y[1] - x[1]);
  $("o7-fr").innerHTML = `<button type="button" data-f=""${fronts.size ? "" : ' class="on"'}>כל הזירות</button>` + frN.map(([f, c]) => `<button type="button" data-f="${esc(f)}"${fronts.has(f) ? ' class="on"' : ""}>${esc(f)} <span class="n">${num(c)}</span></button>`).join("");
  $("o7-ro").innerHTML = `<button type="button" data-r=""${roles.size ? "" : ' class="on"'}>כולם</button>` + Object.keys(RNAME).map((g) => `<button type="button" data-r="${g}"${roles.has(g) ? ' class="on"' : ""}>${esc(RNAME[g])} <span class="n">${num(cnt((p) => p._g === g && passesExcept(p, "r")))}</span></button>`).join("");
  const gN = (k) => cnt((p) => data.sg[p.s] === k && passesExcept(p, "s"));
  $("o7-st").innerHTML = [["k", "נרצחו או נפלו במקום", gN("k"), RED], ["c", "מתו בשבי או שגופתם נחטפה", gN("c"), RED], ["h", "שרדו את השבי", gN("h"), BLUE]]
    .map(([k, l, c, col]) => `<button type="button" data-s="${k}"${show.has(k) ? ' class="on"' : ""}><i style="background:${col}"></i>${l} <span class="n">${num(c)}</span></button>`).join("");
  for (const b of $("o7-b").querySelectorAll("button")) b.classList.toggle("on", b.dataset.b === basis);
  if (tab === "t") $("o7-zn").innerHTML = ["g", "i"].map((k) => `<button type="button" data-zn="${k}"${zone === k ? ' class="on"' : ""}>${ZNAME[k]} <span class="n">${num(cnt((p) => p._z === k && passesExcept(p, "z")))}</span></button>`).join("");
  marks();
}
function passesExcept(p, skip) {
  if (skip !== "z" && tab === "t" && p._z !== zone) return false;
  if (skip !== "f" && fronts.size && !fronts.has(data.fr[p.f])) return false;
  if (skip !== "r" && roles.size && !roles.has(p._g)) return false;
  if (skip !== "s" && !show.has(data.sg[p.s])) return false;
  return true;
}
function chapter(i) {
  stop();
  const c = CHAPTERS[i];
  a = c.a ? dayOf(c.a) : a0; z = c.z ? dayOf(c.z) : z0; t = z;
  fronts = new Set(c.f || []); roles.clear();
  if (c.zn) zone = c.zn;
  for (const b of $("o7-ch").querySelectorAll("button")) b.classList.toggle("on", +b.dataset.c === i);
  redraw(true);
  fitVisible();
}
function chapterMark() {
  const i = CHAPTERS.findIndex((c) => (c.a ? dayOf(c.a) : a0) === a && (c.z ? dayOf(c.z) : z0) === z && [...fronts].sort().join() === [...(c.f || [])].sort().join());
  for (const b of $("o7-ch").querySelectorAll("button")) b.classList.toggle("on", +b.dataset.c === i);
}

// ---------- the timeline ----------
function hist() {
  const span = z - a + 1;
  binW = span > 365 * 2 ? 30 : span > 120 ? 7 : 1;
  const n = Math.max(1, Math.ceil(span / binW));
  bins = new Array(n).fill(0);
  for (const p of data.p) { if (!passes(p)) continue; const d = when(p); if (d != null && d >= a && d <= z) bins[Math.min(n - 1, Math.floor((d - a) / binW))]++; }
  // the first days of the war are hundreds of times the rest: a square root scale keeps the rest visible
  const max = Math.sqrt(Math.max(1, ...bins));
  const h = (c) => (40 * Math.sqrt(c)) / max;
  const bars = bins.map((c, i) => (c ? `<rect x="${n - i - 1}" y="${(40 - h(c)).toFixed(2)}" width="0.86" height="${h(c).toFixed(2)}"/>` : "")).join("");
  $("o7-hist").innerHTML = `<svg viewBox="0 0 ${n} 40" preserveAspectRatio="none" aria-hidden="true"><rect id="o7-hw" y="0" height="40" x="0" width="0"/><g fill="${RED}">${bars}</g><rect id="o7-hc" y="0" height="40" width="${Math.min(0.6, Math.max(n / 300, 0.03))}" x="0"/></svg>`;
  $("o7-h0").textContent = span > 60 ? monthTxt(a) : dateTxt(a);
  $("o7-h1").textContent = span > 60 ? monthTxt(z) : dateTxt(z);
  chapterMark();
}
function histCursor() {
  const n = bins.length, w = $("o7-hw"), c = $("o7-hc");
  if (!w || !c) return;
  const x = (d) => n - (d - a + 1) / binW;   // the end of the day shown
  const tt = Math.min(Math.floor(t), z);
  c.setAttribute("x", String(Math.max(0, x(tt) - +c.getAttribute("width") / 2)));
  w.setAttribute("x", String(x(tt))); w.setAttribute("width", String(Math.max(0, n - x(tt))));
}
const step = () => Math.max(1, Math.round((z - a) / 20));
function seek(d) { t = Math.max(a, Math.min(z, Math.round(d))); draw(); touch(); }
function play() {
  if (!data) { wantPlay = true; return; }
  if (tab === "s") { tourPlay(); return; }
  if (t >= z) t = a;
  playing = true; last = performance.now();
  marks();
  const tick = (now) => {
    if (!playing) return;
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    // the first days of the war at a day a second whatever the speed, so they do not flash by
    const sp = t < a0 + 3 && speed > 1 ? 1.5 : SPEEDS[speed];
    const nt = t + sp * dt;
    if (nt >= z) { t = z; playing = false; draw(); marks(); touch(); return; }
    t = nt;
    if (Math.floor(t) !== lastDrawn && now - lastDrawAt > 80) { lastDrawn = Math.floor(t); draw(); }
    else paintTime();
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}
function stop() {
  if (!playing) return;
  playing = false; cancelAnimationFrame(raf);
  if (tab === "s") { tpos = ti; tok++; arrive = true; }
  draw(); marks(); touch();
}
function marks() {
  $("o7-play").textContent = playing ? "השהיה" : "הפעלה";
  $("o7-play").setAttribute("aria-pressed", String(playing));
  $("o7-tplay").textContent = playing ? "השהיה" : ti >= 0 && ti < stops.length - 1 ? "המשך הסיור" : "הפעלת הסיור";
  $("o7-tplay").setAttribute("aria-pressed", String(playing));
  for (const b of $("o7-tsp").querySelectorAll("button")) b.classList.toggle("on", +b.dataset.tsp === tspeed);
  for (const b of $("o7-tab").querySelectorAll("button")) { b.classList.toggle("on", b.dataset.tab === tab); b.setAttribute("aria-selected", String(b.dataset.tab === tab)); }
  $("o7-tour").hidden = tab !== "s"; $("o7-time").hidden = tab !== "t";
  for (const b of $("o7-sp").querySelectorAll("button")) b.classList.toggle("on", +b.dataset.sp === speed);
}

// ---------- the camera ----------
function padding() {
  const p = pad(60);
  if (typeof p === "object") return p;
  const sh = document.getElementById("sheet"), c = map.getContainer().getBoundingClientRect();
  if (!sh || document.body.classList.contains("sheet-closed")) return p;
  const r = sh.getBoundingClientRect();
  if (!r.width || r.height < c.height * 0.5) return p;
  const right = r.left > c.left + c.width / 2 ? Math.max(p, c.right - r.left + 24) : p;
  const left = r.left <= c.left + c.width / 2 ? Math.max(p, r.right - c.left + 24) : p;
  return { top: p, bottom: p, left, right };
}
function fitTo(pts, maxZoom = 13, duration = 900) {
  if (!pts.length) return;
  const xs = pts.map((c) => c[0]).sort((x, y) => x - y), ys = pts.map((c) => c[1]).sort((x, y) => x - y);
  // the middle 92%, so far places (the Emirates, Iran) do not zoom the map out to the region
  const k = Math.floor(pts.length * 0.04), hi = pts.length - 1 - k;
  const w = xs[k], e = xs[hi], s = ys[k], n = ys[hi];
  if (e - w < 0.005 && n - s < 0.005) map.easeTo({ center: [(w + e) / 2, (s + n) / 2], zoom: Math.min(maxZoom, 14), padding: padding(), duration });
  else map.fitBounds([[w, s], [e, n]], { padding: padding(), maxZoom, duration });
}
function fitVisible(duration) {
  if (!data) return;
  const pts = data.p.filter((p) => passes(p) && (tab === "s" ? stopOf.has(p.i) && (ti < 0 || stopOf.get(p.i) <= ti) : inRange(when(p)))).map((p) => p.c);
  fitTo(pts, 12, duration);
}

// ---------- the tour of 7 to 10 October ----------
function buildTour() {
  const groups = new Map();
  for (const p of data.p) {
    if (!inTour(p) || !passes(p)) continue;
    const name = String(p.l || "").split(";")[0].trim() || "מקום לא ידוע";
    const k = p.d + "|" + name;
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { day: p.d, name, ids: [], pts: [] }));
    g.ids.push(p.i); g.pts.push(p.c);
  }
  const med = (v) => v.slice().sort((x, y) => x - y)[v.length >> 1];
  const prev = stops[ti] && stops[ti].day + "|" + stops[ti].name;
  stops = [...groups.values()].map((g) => ({ ...g, c: [med(g.pts.map((c) => c[0])), med(g.pts.map((c) => c[1]))] }))
    .sort((x, y) => y.ids.length - x.ids.length || x.day - y.day || y.c[1] - x.c[1]);   // the largest sites first
  stopOf = new Map();
  stops.forEach((g, i) => g.ids.forEach((id) => stopOf.set(id, i)));
  if (tourWanted != null) { ti = Math.min(tourWanted, stops.length - 1); tourWanted = null; }
  else if (prev) { const j = stops.findIndex((g) => g.day + "|" + g.name === prev); ti = j >= 0 ? j : Math.min(ti, stops.length - 1); }
  else ti = Math.min(ti, stops.length - 1);
  tpos = ti;
  $("o7-ts").max = String(Math.max(0, stops.length - 1));
}
function tourText(n, total) {
  const g = stops[ti];
  $("o7-ts").value = String(Math.max(0, ti));
  $("o7-stop").textContent = g ? `${dateTxt(g.day)}: ${g.name}` : `${dateTxt(dayOf(TOUR_A))} עד ${dateTxt(dayOf(TOUR_Z))}`;
  const seen = stops.slice(0, ti + 1).reduce((s, x) => s + x.ids.length, 0);
  $("o7-tn").textContent = g ? `אתר ${num(ti + 1)} מתוך ${num(stops.length)}. עד כאן ${num(seen)} מתוך ${num(total)} אנשים.`
    : `${num(total)} אנשים ב-${num(stops.length)} אתרים. "הפעלת הסיור" עוברת עליהם אחד אחד.`;
  const box = $("o7-tcard");
  if (!g) { box.hidden = true; box.dataset.i = ""; return; }
  if (box.dataset.i === String(ti)) return;
  box.dataset.i = String(ti);
  const ps = g.ids.map((id) => data.p.find((p) => p.i === id)).sort((x, y) => x.n.localeCompare(y.n, "he"));
  box.innerHTML = `<b>${esc(g.name)}</b> <span class="fine">${dateTxt(g.day)}, ${num(ps.length)} ${ps.length === 1 ? "אדם" : "אנשים"}</span>`
    + `<ul>${ps.map((p) => `<li><button type="button" class="linkbtn" data-p="${p.i}"><span class="o7-dot" style="background:${blueOf(p) ? BLUE : RED}"></span>${esc(p.n)}</button></li>`).join("")}</ul>`;
  box.hidden = false;
}
const dwell = (g) => (1800 + Math.min(5000, 380 * Math.sqrt(g.ids.length))) * TSPEED[tspeed];
// once the camera has landed and the map has drawn its tiles (at most 3 s more), after a hold, run cb;
// a newer move or a stop cancels it
function settle(cb, hold = 0) {
  const my = ++tok;
  arrive = false;
  const landed = () => {
    if (my !== tok) return;
    let done = false;
    const fin = () => { if (done || my !== tok) return; done = true; setTimeout(() => { if (my === tok) cb(); }, hold); };
    if (map.areTilesLoaded()) fin();
    else { setTimeout(fin, 3000); map.once("idle", fin); }
  };
  if (map.isMoving()) map.once("moveend", landed); else landed();
}
// a slow flight with little zooming out on the way; big sites framed whole, small ones not too close
function flyStop(g) {
  const pts = g.pts, maxZoom = g.ids.length >= 20 ? 13 : 13.5;
  const xs = pts.map((c) => c[0]).sort((x, y) => x - y), ys = pts.map((c) => c[1]).sort((x, y) => x - y);
  const k = Math.floor(pts.length * 0.04), h = pts.length - 1 - k;
  const pad = 0.0015;
  map.fitBounds([[xs[k] - pad, ys[k] - pad], [xs[h] + pad, ys[h] + pad]], { padding: padding(), maxZoom, speed: 0.45, curve: 1.1, maxDuration: 5000, essential: true });
}
function goStop(i, fly = true) {
  if (!stops.length) return;
  ti = Math.max(0, Math.min(stops.length - 1, i)); tpos = ti;
  const g = stops[ti];
  if (fly) flyStop(g);
  tDwell = dwell(g);
  draw();
  settle(() => { arrive = true; tStart = performance.now(); });
}
// the start: the whole area with every site, held until the map is loaded, then the first site
function tourIntro() {
  ti = -1; tpos = -1;
  draw();
  fitTo(stops.flatMap((g) => g.pts), 11, 2500);
  $("o7-tn").textContent = `${num(stops.length)} אתרים. המפה נטענת, והסיור מתחיל מהאתרים הגדולים...`;
  settle(() => goStop(0), 1800);
}
function tourPlay() {
  if (!stops.length) return;
  playing = true; marks();
  if (ti < 0 || ti >= stops.length - 1) tourIntro(); else goStop(ti + 1);
  const tick = (now) => {
    if (!playing) return;
    if (arrive && ti >= 0) {
      const el = now - tStart;
      if (el >= tDwell) {
        if (ti >= stops.length - 1) { playing = false; tpos = ti; draw(); marks(); touch(); return; }
        goStop(ti + 1);
      } else { tpos = ti + 0.6 * (el / tDwell); paintTime(); }
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  touch();
}
function setTab(k) {
  if (k === tab) return;
  stop();
  tab = k;
  if (tab === "t" && a === a0 && z === z0 && t >= z) { const c = CHAPTERS[0]; a = dayOf(c.a); z = z0; t = z; }
  sel = null; drawSel(); $("o7-card").hidden = true;
  marks(); redraw(true); fitVisible();
}

// ---------- search ----------
function results() {
  const box = $("o7-res");
  const words = fold(q).split(" ").filter((w) => w.length > 1 || /\d/.test(w));
  if (!data || !words.length) { box.innerHTML = ""; $("o7-qn").textContent = ""; return; }
  const hit = (f) => words.every((w) => f.includes(w));
  const ps = data.p.filter((p) => hit(p._f));
  ps.sort((x, y) => (fold(x.n).startsWith(words[0]) ? 0 : 1) - (fold(y.n).startsWith(words[0]) ? 0 : 1) || x.d - y.d);
  const MAX = 30;
  $("o7-qn").textContent = ps.length ? `נמצאו ${num(ps.length)} אנשים${ps.length > MAX ? `, מוצגים ${MAX}` : ""}.` : "לא נמצאו התאמות.";
  box.innerHTML = ps.slice(0, MAX).map((p) => `<li><button type="button" class="linkbtn" data-p="${p.i}"><span class="o7-dot" style="background:${data.sg[p.s] === "h" ? BLUE : RED}"></span><b>${esc(p.n)}</b> <span class="fine">${esc(p.l)}, ${dateTxt(p.d)}</span></button></li>`).join("");
}
function pickPerson(id, fly) {
  const p = data && data.p.find((x) => x.i === id);
  if (!p) return;
  sel = id;
  drawSel();
  personCard([p]);
  if (fly) {
    const pts = [p.c].concat(p.dc ? [p.dc] : []);
    if (p.a != null) fitTo(data.ar[p.a].g, 15); else if (pts.length > 1 && Math.abs(pts[0][0] - pts[1][0]) + Math.abs(pts[0][1] - pts[1][1]) < 3) fitTo(pts, 15);
    else map.easeTo({ center: p.c, zoom: Math.max(map.getZoom(), p.k === "e" ? 15 : 13), padding: padding(), duration: 900 });
  }
  touch();
}
function drawSel() {
  if (!map.getSource(SSRC)) return;
  const fs = [];
  const p = sel != null && data.p.find((x) => x.i === sel);
  if (p) {
    fs.push({ type: "Feature", geometry: { type: "Point", coordinates: p.c }, properties: { w: "e" } });
    if (p.dc) {
      fs.push({ type: "Feature", geometry: { type: "Point", coordinates: p.dc }, properties: { w: "d" } });
      fs.push({ type: "Feature", geometry: { type: "LineString", coordinates: [p.c, p.dc] }, properties: {} });
    }
  }
  map.getSource(SSRC).setData({ type: "FeatureCollection", features: fs });
}

// ---------- cards ----------
// the note with the database's name as a link to their site and the address as a mail link
function noteLinks() {
  return esc(NOTE).replace("oct7database.com,", `<a href="${SITE}" target="_blank" rel="noopener">oct7database.com</a>,`)
    .replace("info@oct7database.com", `<a href="mailto:info@oct7database.com">info@oct7database.com</a>`);
}
const noteHtml = () => `<p class="o7-note">${noteLinks()}</p>`;
const creditHtml = () => `<p class="fine">מקור: <a href="${SITE}" target="_blank" rel="noopener">oct7database.com</a> (לא רשמי, באישור המאגר). למפה המקורית: <a href="https://info.oct7database.com/locations.html" target="_blank" rel="noopener">מפת המיקומים שלהם ↗</a>.</p>`;
function row(k, v) { return v == null || v === "" ? "" : `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`; }
function one(p) {
  const link = p.u ? `<a href="${esc(p.u)}" target="_blank" rel="noopener">${esc(p.us || "פרסום")} ↗</a>` : "";
  return `<b class="ov-h">${esc(p.n)}</b><dl>`
    + row("מה קרה", data.st[p.s])
    + row("תפקיד", data.ro[p.r])
    + row("זירה", data.fr[p.f])
    + row("גיל", p.ag)
    + row("מקום מגורים", p.re)
    + row("תאריך האירוע", p.d != null ? dateTxt(p.d) : "")
    + row("תאריך המוות", p.x != null && p.x !== p.d ? dateTxt(p.x) : "")
    + row("מקום האירוע", p.l)
    + row("דיוק המיקום", PREC[p.k])
    + row("מקום המוות", p.dl ? `${p.dl}${p.dk === "c" ? " (מקורב)" : ""}` : "")
    + `</dl>${link ? `<p class="fine">פרסום על המקרה: ${link}</p>` : ""}`;
}
function personCard(ps) {
  ps = ps.slice().sort((x, y) => x.d - y.d || x.n.localeCompare(y.n, "he"));
  let body;
  if (ps.length === 1) body = one(ps[0]);
  else {
    const p0 = ps[0];
    const head = `<p class="fine"><b>${num(ps.length)} אנשים במקום הזה</b>: ${esc(p0.l)}. ${esc(PREC[p0.k])}.</p>`;
    const MAX = 60;
    const li = (p) => `<li><button type="button" class="linkbtn" data-p="${p.i}">${esc(p.n)}</button> <span class="fine">${esc(data.ro[p.r])}, ${dateTxt(p.d)}</span></li>`;
    body = head + `<ul class="rt-list">${ps.slice(0, MAX).map(li).join("")}</ul>` + (ps.length > MAX ? `<details><summary>עוד ${num(ps.length - MAX)}</summary><ul class="rt-list">${ps.slice(MAX).map(li).join("")}</ul></details>` : "");
  }
  show_(body);
}
function show_(body) {
  $("o7-card-body").innerHTML = noteHtml() + body + creditHtml();
  $("o7-card").hidden = false;
}

export function onClick(e) {
  if (!data || !map.getSource(SRC)) return;
  const r = 5, bb = [[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]];
  const fs = map.queryRenderedFeatures(bb, { layers: ["x-o7-pt"] });
  if (!fs.length) return;
  const f = fs.reduce((x, y) => (y.properties.t > x.properties.t ? y : x));   // the newest, drawn on top
  const ids = new Set(String(f.properties.ids).split(",").map(Number));
  const ps = data.p.filter((p) => ids.has(p.i));
  if (ps.length === 1) { pickPerson(ps[0].i, false); return; }
  sel = null; drawSel();
  personCard(ps);
  touch();
}

// ---------- the link ----------
export function getState() {
  const o = {};
  if (fronts.size) o.f = [...fronts].map((f) => data ? data.fr.indexOf(f) : f).join("_");
  if (roles.size) o.r = [...roles].join("_");
  if (show.size !== 3) o.s = [...show].join("");
  if (tab === "t") { o.md = "t"; if (zone !== "g") o.zn = zone; }
  else if (ti >= 0) o.ts = ti;
  if (tspeed !== 2) o.tsp = tspeed;
  if (basis === "x") o.b = "x";
  if (data && a !== a0) o.a = ymd(a);
  if (data && z !== z0) o.z = ymd(z);
  if (data && Math.floor(t) < z) o.t = ymd(Math.floor(t));
  if (playing) o.p = 1;
  if (speed !== 2) o.sp = speed;
  if (sel != null) o.id = sel;
  return Object.keys(o).length ? o : null;
}
export async function setState(o, ctx = {}) {
  try { await load(); } catch { return; }
  if (o.f != null) fronts = new Set(String(o.f).split("_").map((i) => data.fr[+i]).filter(Boolean));
  if (o.r) roles = new Set(String(o.r).split("_").filter((g) => RGROUP[g]));
  if (o.s) { const s = new Set(String(o.s).split("").filter((k) => "kch".includes(k))); if (s.size) show = s; }
  basis = o.b === "x" ? "x" : "d";
  // links from before the tour (any date key) open the timeline
  tab = o.md === "t" || (o.md == null && (o.a || o.z || o.t)) ? "t" : "s";
  if (o.tsp && TSPEED[o.tsp]) tspeed = +o.tsp;
  zone = o.zn === "i" ? "i" : "g";
  if (o.ts != null) tourWanted = Math.max(0, +o.ts);
  a = (o.a && fromYmd(o.a)) ?? a0; z = (o.z && fromYmd(o.z)) ?? z0;
  if (z < a) { a = a0; z = z0; }
  t = (o.t && fromYmd(o.t)) ?? z;
  t = Math.max(a, Math.min(z, t));
  if (o.sp && SPEEDS[o.sp]) speed = +o.sp;
  if (!map.getSource(SRC)) addLayers();
  marks();
  redraw();
  if (o.id != null) pickPerson(+o.id, !ctx.camera);
  else if (tab === "s" && ti >= 0 && !ctx.camera) goStop(ti);
  else if (!ctx.camera) fitVisible(0);
  if (o.p) play();
}
