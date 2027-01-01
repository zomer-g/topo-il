// October 7 and the Iron Swords war (mode "oct7", tools list "מאגר 7 באוקטובר"): the places where the
// people in oct7database.com were killed, fell or were taken, over the whole war, with a search by name
// or place, filters (front, role, what happened), the war's chapters as quick ranges, and a timeline
// (histogram, slider, play). oct7database is a volunteer database, NOT an official source: the panel,
// the legend and every card say so. Its owners approved showing it here (Guy, 2026-12-22).
// Data: static/data/oct7.json from pipeline/31_oct7.py. Everyone by name, the hostages who survived
// captivity too (Guy, same day). Never in an embed. Nothing is sent anywhere.
import { $ } from "./util.js";
import { touch } from "./state.js";

const SRC = "x-o7", NSRC = "x-o7-new", ASRC = "x-o7-ar", SSRC = "x-o7-sel", LSRC = "x-o7-lb", DAY = 86400000;
const FONT = ["Noto Sans Regular"];
const RED = "#B3261E", BLUE = "#2456A6", PINK = "#C2185B";
// history in one quiet shade each; a person who just came up gets a soft light, like a candle (a pale core
// with a thin dark edge in a warm glow, cool for those who survived), that fades slowly into the history
const OLD_RED = "#A35B54", OLD_BLUE = "#6F82A6";
const HALO_RED = "#F2B25C", HALO_BLUE = "#93B6EC", CORE = "#FFFDF6", EDGE_RED = "#6B3A1F", EDGE_BLUE = "#1F3F7A";
const SPEEDS = { 1: 1, 2: 7, 3: 30 };   // days a second
export const NOTE = "מקור לא רשמי: oct7database.com, מאגר מתנדבים אזרחי, מוצג באישור המאגר. לא אימתתי את המידע, והוא עלול להכיל טעויות. תיקונים: info@oct7database.com.";
const SITE = "https://www.oct7database.com";
// role groups, as on their map
const RGROUP = { civ: ["אזרח", "צוות רפואי", "כבאי"], pol: ["שוטר"], frc: ["חייל", "כיתת כוננות", 'שב"כ'] };
const RNAME = { civ: "אזרחים, כבאים וצוותים רפואיים", pol: "משטרה", frc: 'חיילים, שב"כ וכיתות כוננות' };
const PREC = { e: "מיקום מדויק", a: "מיקום מקורב", n: "השכונה בלבד (כתובות בבתים לא פורסמו)", c: "מקבץ אזורי: המיקום המדויק ידוע למאגר ואינו מוצג" };
// the war's chapters, as on their map (7 to 10 October have their own tour of the sites, a chip leads there)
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
let wantPlay = false, wantPerson = null, toMode = null, foldSheet = null, selAt = null, qMax = 30, recentKey = "", tGo = 0, painted = "";
const phone = matchMedia("(max-width: 760px)");
// the tour of 7 to 10 October (tab "s"): day by day, north to south; nearby places of one event are one stop
const TOUR_A = "2023-10-07", TOUR_Z = "2023-10-10";
const TSPEED = { 1: 1.6, 2: 1, 3: 0.55 };   // dwell factor
// the timeline keeps the Gaza Strip apart from Israel and the other fronts (Guy): separate events
// the Strip, roughly (the fence and the coast); a point inside it is "g", anywhere else "i"
const GAZA = [[34.2195, 31.3233], [34.4905, 31.596], [34.5675, 31.5455], [34.505, 31.492], [34.456, 31.433], [34.385, 31.37], [34.363, 31.309], [34.267, 31.22]];
const ZNAME = { i: "ישראל וזירות אחרות", g: "עזה" };
let zone = "i";
function inGaza([x, y]) {
  let c = false;
  for (let i = 0, j = GAZA.length - 1; i < GAZA.length; j = i++) {
    const [x1, y1] = GAZA[i], [x2, y2] = GAZA[j];
    if ((y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) c = !c;
  }
  return c;
}
let tab = "s", stops = [], stopOf = new Map(), ti = -1, tpos = -1, tspeed = 2, tStart = 0, tDwell = 0, tourWanted = null;
// no motion: the reader asked the system for less motion, or ticked it here (kept in this browser)
const RM = matchMedia("(prefers-reduced-motion: reduce)");
let still = localStorage.getItem("topo-o7-still") != null ? localStorage.getItem("topo-o7-still") === "1" : RM.matches;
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
  if (o.fold) foldSheet = o.fold;
  if (o.setMode) toMode = o.setMode;
  $("o7-note").innerHTML = noteLinks();
  $("o7-still").checked = still;
  $("o7-about-go").onclick = () => { const d = $("o7-about"); d.open = true; d.scrollIntoView({ block: "start", behavior: still ? "auto" : "smooth" }); };
  $("o7-still").onchange = (e) => { still = e.target.checked; localStorage.setItem("topo-o7-still", still ? "1" : "0"); painted = ""; paintTime(); };
  $("o7-end").onclick = (e) => { const b = e.target.closest("button[data-end]"); if (!b) return; if (b.dataset.end === "t") setTab("t"); else { ti = -1; tourPlay(); } };
  $("o7-ch").innerHTML = `<button type="button" data-c="tour">7 עד 10 באוקטובר: לסיור</button>` + CHAPTERS.map((c, i) => `<button type="button" data-c="${i}"${i ? "" : ' class="on"'}>${esc(c.n)}</button>`).join("");
  $("o7-ch").onclick = (e) => { const b = e.target.closest("button[data-c]"); if (!b) return; if (b.dataset.c === "tour") setTab("s"); else chapter(+b.dataset.c); };
  $("o7-fr").onclick = (e) => { const b = e.target.closest("button[data-f]"); if (b) { toggle(fronts, b.dataset.f, b.dataset.f === ""); redraw(true); } };
  $("o7-ro").onclick = (e) => { const b = e.target.closest("button[data-r]"); if (b) { toggle(roles, b.dataset.r, b.dataset.r === ""); redraw(true); } };
  // every chip row works alike: "all" is on when nothing is picked, the first press shows only that one
  $("o7-st").onclick = (e) => {
    const b = e.target.closest("button[data-s]"); if (!b) return;
    const k = b.dataset.s, all = show.size === 3;
    if (!k || (show.has(k) && show.size === 1)) show = new Set(["k", "c", "h"]);
    else if (all) show = new Set([k]);
    else if (show.has(k)) show.delete(k);
    else show.add(k);
    redraw(true);
  };
  $("o7-b").onclick = (e) => { const b = e.target.closest("button[data-b]"); if (b) { basis = b.dataset.b; redraw(true); } };
  $("o7-t").oninput = (e) => { stop(); t = +e.target.value; draw(); };
  $("o7-play").onclick = () => (playing ? stop() : play());
  $("o7-back").onclick = () => { stop(); seek(t - step()); };
  $("o7-fwd").onclick = () => { stop(); seek(t + step()); };
  $("o7-sp").onclick = (e) => { const b = e.target.closest("button[data-sp]"); if (b) { speed = +b.dataset.sp; marks(); touch(); } };
  $("o7-fit").onclick = () => fitVisible();
  $("o7-zn").onclick = (e) => { const b = e.target.closest("button[data-zn]"); if (b && b.dataset.zn !== zone) { stop(); zone = b.dataset.zn; redraw(true); fitVisible(undefined, true); } };
  $("o7-tab").onclick = (e) => { const b = e.target.closest("button[data-tab]"); if (b) setTab(b.dataset.tab); };
  $("o7-tplay").onclick = () => (playing ? stop() : tourPlay());
  $("o7-tback").onclick = () => { stop(); goStop(ti - 1); touch(); };
  $("o7-tfwd").onclick = () => { stop(); goStop(ti + 1); touch(); };
  $("o7-ts").oninput = (e) => { stop(); goStop(+e.target.value); touch(); };
  $("o7-tsp").onclick = (e) => { const b = e.target.closest("button[data-tsp]"); if (b) { tspeed = +b.dataset.tsp; if (playing && stops[ti]) tDwell = dwell(stops[ti]); marks(); touch(); } };
  $("o7-tcard").onclick = (e) => { const b = e.target.closest("button[data-p]"); if (b) { stop(); pickPerson(+b.dataset.p, true); } };
  $("o7-recent").onclick = (e) => { const b = e.target.closest("button[data-p]"); if (b) { stop(); pickPerson(+b.dataset.p, true); } };
  $("o7-chap").onclick = (e) => { const b = e.target.closest("[data-c]"); if (b) chapter(+b.dataset.c); };
  $("o7-hist").onmousemove = (e) => histTip(e);
  $("o7-hist").onmouseleave = () => { $("o7-htip").textContent = ""; };
  $("o7-stop").onclick = () => { if (phone.matches && foldSheet) foldSheet(false); };
  // a drag or a wheel on the map pauses the tour, so the viewer can look around
  map.on("movestart", (e) => { if (active && playing && tab === "s" && e.originalEvent) stop(); });
  $("o7-hist").onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    stop(); seek(a + ((r.right - e.clientX) / r.width) * (z - a));   // right to left, like the slider in RTL
  };
  $("o7-q").oninput = () => { clearTimeout(qTimer); qTimer = setTimeout(() => { q = $("o7-q").value; qMax = 30; results(); }, 150); };
  $("o7-q").addEventListener("search", () => { q = $("o7-q").value; qMax = 30; results(); });
  $("o7-q").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); $("o7-res").querySelector("button")?.click(); } };
  $("o7-res").onclick = (e) => {
    const b = e.target.closest("button[data-p], button[data-site], button[data-more]");
    if (!b) return;
    if (b.dataset.more) { qMax += 50; results(); }
    else if (b.dataset.site != null) pickSite(+b.dataset.site);
    else pickPerson(+b.dataset.p, true);
  };
  $("o7-x").onclick = () => { sel = null; selAt = null; $("o7-card").hidden = true; drawSel(); touch(); };
  $("o7-card").onclick = (e) => {
    const b = e.target.closest("button[data-p]");
    if (b) pickPerson(+b.dataset.p, true);
  };
}
function toggle(set, v, all) {
  if (all) { set.clear(); return; }
  if (set.has(v)) set.delete(v); else set.add(v);
}

export async function activate({ restoring, camera } = {}) {
  active = true;
  $("o7-status").textContent = "טוען...";
  try { await load(); } catch (e) { $("o7-status").textContent = "לא היה אפשר לטעון את הנתונים. נסו שוב מאוחר יותר."; return; }
  if (!active) return;
  $("o7-status").textContent = "";
  $("o7-upd").textContent = `הנתונים נקראו מהמאגר ב-${dateTxt(dayOf(data.u))}.`;
  addLayers();
  marks();
  redraw();
  context();
  // the marks are drawn at once; say so while the base map is still loading
  if (!map.areTilesLoaded()) {
    $("o7-status").textContent = "מפת הרקע נטענת...";
    const done = () => { if ($("o7-status").textContent === "מפת הרקע נטענת...") $("o7-status").textContent = ""; };
    map.once("idle", done); setTimeout(done, 15000);
  }
  layerVis();
  if (wantPerson == null && !camera) fitEnvelope(restoring || still ? 0 : 1200);
  if (wantPerson != null) { const id = wantPerson; wantPerson = null; const p = data.p.find((x) => x.i === id); if (p && !inTour(p) && tab === "s") setTab("t"); pickPerson(id, true); }
  if (wantPlay) { wantPlay = false; play(); }
}
// one quiet sentence of context at the top
function context() {
  const last = Math.max(...data.p.map((p) => p.d).filter((d) => d != null));
  $("o7-ctx").textContent = `${num(data.p.length)} אנשים, מ-7 באוקטובר 2023 עד ${dateTxt(last)}. כל נקודה היא המקום שבו אדם נרצח, נפל או נחטף. לחצו על נקודה, או חפשו לפי שם או מקום.`;
}
export function deactivate() {
  active = false;
  stop();
  document.body.classList.remove("o7-fold");
  $("o7-end").hidden = true;
  for (const id of ["x-o7-sl", "x-o7-sd", "x-o7-sr", "x-o7-sq", "x-o7-stl", "x-o7-nm", "x-o7-ring", "x-o7-glow", "x-o7-sn", "x-o7-pt", "x-o7-al", "x-o7-af"]) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of [SRC, NSRC, ASRC, SSRC, LSRC]) if (map.getSource(id)) map.removeSource(id);
  layerVis();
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
  // the people who just came up: a soft light in a glow that fades slowly into the place under it, and
  // close in their name; always above every older mark (paint set by paintTime)
  const halo = ["case", ["==", ["get", "b"], 1], HALO_BLUE, HALO_RED], edge = ["case", ["==", ["get", "b"], 1], EDGE_BLUE, EDGE_RED];
  map.addLayer({ id: "x-o7-ring", type: "circle", source: NSRC, layout: { "circle-sort-key": ["get", "d"] },
    paint: { "circle-color": halo, "circle-blur": 1, "circle-opacity": 0, "circle-radius": 14 } });
  map.addLayer({ id: "x-o7-glow", type: "circle", source: NSRC, layout: { "circle-sort-key": ["get", "d"] },
    paint: { "circle-color": CORE, "circle-stroke-color": edge, "circle-stroke-width": 1.3, "circle-opacity": 0, "circle-stroke-opacity": 0, "circle-radius": 5 } });
  map.addLayer({ id: "x-o7-nm", type: "symbol", source: NSRC, minzoom: 9,
    layout: { "text-field": ["get", "n"], "text-font": FONT, "text-size": 12, "text-offset": [0, -1.2], "text-anchor": "bottom", "symbol-sort-key": ["-", 0, ["get", "d"]] },
    paint: { "text-color": "#111827", "text-halo-color": "#fff", "text-halo-width": 1.5, "text-opacity": 0 } });
  // the tour's stop: its name, day and count on the map, beside the place itself
  map.addSource(LSRC, { type: "geojson", data: empty() });
  map.addLayer({ id: "x-o7-stl", type: "symbol", source: LSRC,
    layout: { "text-field": ["format", ["get", "n"], { "font-scale": 1.25 }, "\n", {}, ["get", "s"], { "font-scale": 0.9 }],
      "text-font": FONT, "text-size": 14, "text-anchor": "bottom", "text-offset": [0, -1.1], "text-allow-overlap": true, "text-ignore-placement": true, "text-max-width": 14 },
    paint: { "text-color": "#111827", "text-halo-color": "rgba(255,255,255,.95)", "text-halo-width": 2.2 } });
  // the picked person (or place): a ring on the event place, the death place (when different) and a line between;
  // small rings on what the search found
  map.addLayer({ id: "x-o7-sq", type: "circle", source: SSRC, filter: ["==", ["get", "w"], "q"],
    paint: { "circle-radius": 7, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": "#111827", "circle-stroke-width": 1.5, "circle-stroke-opacity": 0.8 } });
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

// the window (in days) a new mark stays lit on the timeline: about two and a half seconds of playing
const WIN = { 1: 1, 2: 7, 3: 30 }, WNAME = { 1: "ביום הזה", 2: "בשבוע האחרון", 3: "בחודש האחרון" };
const glowDays = () => Math.max(1, 2.4 * (t < a0 + 3 && speed > 1 ? 1.5 : SPEEDS[speed]));
const clamp = (v) => Math.max(0, Math.min(1, v));
function setPaint(pv) {
  const k = JSON.stringify(pv);
  if (k === painted) return;   // the same as last frame
  painted = k;
  for (const [id, prop, v] of pv) map.setPaintProperty(id, prop, v);
}
function paintTime() {
  if (!map.getLayer("x-o7-glow")) return;
  const on = tab === "s" ? ti >= 0 : playing || t < z;
  if (on !== glowShown) {
    glowShown = on;
    for (const id of ["x-o7-glow", "x-o7-ring", "x-o7-nm"]) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  }
  if (!on) return;
  if (tab === "s") {
    // the tour: only the stop shown is lit; it comes up gently, and the stop before fades within a second
    const el = performance.now() - tGo;
    const cur = playing && !still ? clamp(el / 900) : 1, prev = playing && !still ? clamp(1 - el / 1100) : 0;
    const r2 = (x) => Math.round(x * 50) / 50;
    const m = (c, p) => ["match", ["get", "d"], Math.max(0, ti), r2(c), Math.max(0, ti) - 1, r2(p), 0];
    setPaint([
      ["x-o7-glow", "circle-opacity", m(cur, prev)], ["x-o7-glow", "circle-stroke-opacity", m(cur, prev)],
      ["x-o7-glow", "circle-radius", 5],
      ["x-o7-ring", "circle-opacity", m(0.6 * cur, 0.6 * prev)], ["x-o7-ring", "circle-radius", 15],
      ["x-o7-nm", "text-opacity", 0],   // the stop's names are listed in the panel; on the map only its label
    ]);
    return;
  }
  // the timeline: paused on a day, that whole day is lit
  const W = glowDays(), T = Math.min(t, z) + (playing ? 0 : 1);
  const age = ["-", T, ["get", "d"]];
  const live = ["all", [">=", ["get", "d"], lo()], [">=", age, 0], ["<=", age, W]];
  const fade = (from, to) => ["case", live, ["interpolate", ["linear"], age, 0, from * 0.55, W * 0.12, from, W, to], 0];
  map.setPaintProperty("x-o7-glow", "circle-opacity", fade(1, 0));
  map.setPaintProperty("x-o7-glow", "circle-stroke-opacity", fade(1, 0));
  map.setPaintProperty("x-o7-glow", "circle-radius", ["case", live, ["interpolate", ["linear"], age, 0, 6, W, 4], 4]);
  map.setPaintProperty("x-o7-ring", "circle-opacity", fade(0.75, 0));
  map.setPaintProperty("x-o7-ring", "circle-radius", ["case", live, ["interpolate", ["linear"], age, 0, 18, W, 9], 9]);
  map.setPaintProperty("x-o7-nm", "text-opacity", ["case", live, ["interpolate", ["linear"], age, 0, 1, W * 0.6, 1, W, 0], 0]);
  painted = "";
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
    const tt = Math.floor(Math.min(t, z));
    $("o7-date").textContent = t >= z ? `עד ${dateTxt(z)}` : dateTxt(tt);
    $("o7-range").textContent = `טווח: ${dateTxt(a)} עד ${dateTxt(z)}`;
    $("o7-n").textContent = `מוצגים ${num(n)} מתוך ${num(total)} אנשים בטווח.`;
    recent(tt);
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

// the people who came up lately on the timeline, newest first, while it moves or stands before the end
function recent(tt) {
  const box = $("o7-recent");
  if (!(playing || t < z)) { if (recentKey) { recentKey = ""; box.hidden = true; } return; }
  const w = WIN[speed];
  const ps = data.p.filter((p) => { if (!passes(p)) return false; const d = when(p); return d != null && d <= tt && d > tt - w && d >= a; })
    .sort((x, y) => when(y) - when(x) || x.n.localeCompare(y.n, "he"));
  const k = tt + "|" + ps.length + "|" + w;
  if (k === recentKey) return;
  recentKey = k;
  const MAX = 8;
  box.innerHTML = `<b>${WNAME[speed]}: ${num(ps.length)} ${ps.length === 1 ? "אדם" : "אנשים"}</b>`
    + (ps.length ? `<ul>${ps.slice(0, MAX).map((p) => `<li><button type="button" class="linkbtn" data-p="${p.i}">${esc(p.n)}</button> <span class="fine">${esc(String(p.l || "").split(";")[0])}, ${dateTxt(when(p))}</span></li>`).join("")}</ul>${ps.length > MAX ? `<span class="fine">ועוד ${num(ps.length - MAX)}</span>` : ""}` : "");
  box.hidden = false;
}

// ---------- filters ----------
// one look for every chip row: ✓ on what is picked, "הכול" on when nothing is, grey when it has nobody
function chip(attr, v, label, c, on, dot) {
  return `<button type="button" ${attr}="${esc(v)}" aria-pressed="${on}" class="${on ? "on" : ""}${c === 0 && !on ? " zero" : ""}">${dot ? `<i style="background:${dot}"></i>` : ""}${esc(label)}${c != null ? ` <span class="n">${num(c)}</span>` : ""}</button>`;
}
function marksFilters() {
  const base = data.p.filter((p) => { if (tab === "s") return inTour(p); const d = when(p); return d != null && d >= a && d <= z; });
  const cnt = (f) => base.filter(f).length;
  const frs = [...new Set(data.fr)];
  const frN = frs.map((f) => [f, cnt((p) => data.fr[p.f] === f && passesExcept(p, "f"))]).filter(([f, c]) => c || fronts.has(f)).sort((x, y) => y[1] - x[1]);
  $("o7-fr").innerHTML = chip("data-f", "", "הכול", null, !fronts.size) + frN.map(([f, c]) => chip("data-f", f, f, c, fronts.has(f))).join("");
  $("o7-ro").innerHTML = chip("data-r", "", "הכול", null, !roles.size) + Object.keys(RNAME).map((g) => chip("data-r", g, RNAME[g], cnt((p) => p._g === g && passesExcept(p, "r")), roles.has(g))).join("");
  const gN = (k) => cnt((p) => data.sg[p.s] === k && passesExcept(p, "s"));
  const all = show.size === 3;
  $("o7-st").innerHTML = chip("data-s", "", "הכול", null, all) + [["k", "נרצחו או נפלו במקום", RED], ["c", "מתו בשבי או שגופתם נחטפה", RED], ["h", "שרדו את השבי", BLUE]]
    .map(([k, l, col]) => chip("data-s", k, l, gN(k), !all && show.has(k), col)).join("");
  for (const b of $("o7-b").querySelectorAll("button")) b.classList.toggle("on", b.dataset.b === basis);
  if (tab === "t") $("o7-zn").innerHTML = ["i", "g"].map((k) => `<button type="button" data-zn="${k}"${zone === k ? ' class="on"' : ""}>${ZNAME[k]} <span class="n">${num(cnt((p) => p._z === k && passesExcept(p, "z")))}</span></button>`).join("");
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
  fitVisible(undefined, true);
}
function chapterMark() {
  const i = CHAPTERS.findIndex((c) => (c.a ? dayOf(c.a) : a0) === a && (c.z ? dayOf(c.z) : z0) === z && [...fronts].sort().join() === [...(c.f || [])].sort().join());
  for (const b of $("o7-ch").querySelectorAll("button")) b.classList.toggle("on", +b.dataset.c === i);
}

// ---------- the timeline ----------
// right to left, like the slider in RTL: the share of the width from the right edge for a day
const rightOf = (d) => (100 * (d - a)) / Math.max(1, z - a + 1);
function hist() {
  const span = z - a + 1;
  binW = span > 365 * 2 ? 30 : span > 120 ? 7 : 1;
  const n = Math.max(1, Math.ceil(span / binW));
  bins = new Array(n).fill(0);
  for (const p of data.p) { if (!passes(p)) continue; const d = when(p); if (d != null && d >= a && d <= z) bins[Math.min(n - 1, Math.floor((d - a) / binW))]++; }
  // the first days of the war are hundreds of times the rest: a bar far above the others is cut,
  // its real number written on it, and the rest are drawn to scale
  const sorted = bins.slice().sort((x, y) => y - x);
  const cap = sorted[0] > 3 * Math.max(1, sorted[1]) ? Math.max(1, sorted[1]) * 1.25 : Math.max(1, sorted[0]);
  const H = 40, h = (c) => (H * Math.min(c, cap)) / cap;
  let bars = "", cuts = "";
  bins.forEach((c, i) => {
    if (!c) return;
    const x = n - i - 1;
    bars += `<rect x="${x}" y="${(H - h(c)).toFixed(2)}" width="0.86" height="${h(c).toFixed(2)}"/>`;
    // (at the right edge the number stays inside the graph)
    const r = (100 * (i + 0.5)) / n;
    if (c > cap) cuts += `<span class="o7-hcut" style="${r < 8 ? "right:0;transform:none" : `right:${r.toFixed(2)}%`}">${num(c)}</span>`;
  });
  // year lines (and month marks over a short range)
  let ticks = "", labels = "";
  const y0 = new Date(a * DAY).getUTCFullYear(), y1 = new Date(z * DAY).getUTCFullYear();
  const xOf = (d) => (n - (d - a) / binW).toFixed(2);
  if (span <= 500) for (let y = y0; y <= y1; y++) for (let m = 0; m < 12; m++) {
    const d = Math.floor(Date.UTC(y, m, 1) / DAY);
    if (d > a && d <= z) ticks += `<line x1="${xOf(d)}" x2="${xOf(d)}" y1="${H - 4}" y2="${H}" class="o7-tm"/>`;
  }
  for (let y = y0 + 1; y <= y1; y++) {
    const d = Math.floor(Date.UTC(y, 0, 1) / DAY);
    if (d <= a || d > z) continue;
    ticks += `<line x1="${xOf(d)}" x2="${xOf(d)}" y1="0" y2="${H}" class="o7-ty"/>`;
    labels += `<span class="o7-hyr" style="right:${rightOf(d).toFixed(2)}%">${y}</span>`;
  }
  $("o7-hist").innerHTML = `<svg viewBox="0 0 ${n} ${H}" preserveAspectRatio="none" aria-hidden="true"><rect id="o7-hw" y="0" height="${H}" x="0" width="0"/>${ticks}<g fill="${RED}">${bars}</g></svg>${cuts}${labels}<span id="o7-hc"></span>`;
  // the war's chapters as bands under the graph, when the range holds more than one
  const bands = CHAPTERS.map((c, i) => ({ c, i, s: c.a ? dayOf(c.a) : null, e: c.z ? dayOf(c.z) : null }))
    .filter((b) => b.s != null && b.e != null && b.s < z && b.e > a && (b.e - b.s) < (z - a) * 0.9);
  $("o7-chap").innerHTML = bands.map((b) => {
    const s = Math.max(a, b.s), e = Math.min(z, b.e);
    return `<button type="button" data-c="${b.i}" title="${esc(b.c.n)}: ${dateTxt(b.s)} עד ${dateTxt(b.e)}" style="right:${rightOf(s).toFixed(2)}%;width:${Math.max(1.5, rightOf(e + 1) - rightOf(s)).toFixed(2)}%">${esc(b.c.n)}</button>`;
  }).join("");
  $("o7-chap").hidden = !bands.length;
  $("o7-h0").textContent = span > 60 ? monthTxt(a) : dateTxt(a);
  $("o7-h1").textContent = span > 60 ? monthTxt(z) : dateTxt(z);
  chapterMark();
}
function histTip(e) {
  if (!bins.length) return;
  const r = e.currentTarget.getBoundingClientRect();
  const i = Math.max(0, Math.min(bins.length - 1, Math.floor(((r.right - e.clientX) / r.width) * bins.length)));
  const d = a + i * binW;
  const what = binW === 1 ? dateTxt(d) : binW === 7 ? `השבוע של ${dateTxt(d)}` : monthTxt(d + 3);
  $("o7-htip").textContent = `${what}: ${num(bins[i])} ${bins[i] === 1 ? "אדם" : "אנשים"}`;
}
function histCursor() {
  const n = bins.length, w = $("o7-hw"), c = $("o7-hc");
  if (!w || !c) return;
  const x = (d) => n - (d - a + 1) / binW;   // the end of the day shown
  const tt = Math.min(Math.floor(t), z);
  w.setAttribute("x", String(x(tt))); w.setAttribute("width", String(Math.max(0, n - x(tt))));
  c.style.right = `${Math.min(100, rightOf(tt + 1)).toFixed(2)}%`;
}
const step = () => Math.max(1, Math.round((z - a) / 20));
function seek(d) { t = Math.max(a, Math.min(z, Math.round(d))); draw(); touch(); }
function play() {
  if (!data) { wantPlay = true; return; }
  if (tab === "s") { tourPlay(); return; }
  if (t >= z) t = a;
  playing = true; last = performance.now();
  marks(); foldBar();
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
  draw(); marks(); paintTime(); touch();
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

// phones: while playing, the panel folds to its play bar, so the map has the screen
function foldBar() {
  if (!phone.matches || !foldSheet) return;
  document.body.classList.add("o7-fold");
  foldSheet(true);
  requestAnimationFrame(() => {
    const sh = $("sheet"), bar = document.querySelector(tab === "s" ? "#o7-tour .o7-bar" : "#o7-time .o7-bar");
    if (!sh || !bar) return;
    sh.style.setProperty("--o7-bh", `${bar.offsetHeight}px`);
    sh.scrollTop += bar.getBoundingClientRect().top - sh.getBoundingClientRect().top - 26;
  });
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
// entering the tool shows every community of the Gaza envelope, from above (Guy, 2026-12-26);
// the box is the war profile's start view in index.html
function fitEnvelope(duration) {
  const [w, s, e, n] = window.TOPO_PROFILE_START.war.box;
  map.fitBounds([[w, s], [e, n]], { padding: padding(), pitch: 0, bearing: 0, duration });
}
// all: the whole range of the timeline, not only up to the date shown
function fitVisible(duration, all) {
  if (!data) return;
  const pts = data.p.filter((p) => { if (!passes(p)) return false; if (tab === "s") return stopOf.has(p.i); const d = when(p); return all ? d != null && d >= a && d <= z : inRange(d); }).map((p) => p.c);
  fitTo(pts, 12, duration);
}

// ---------- the tour of 7 to 10 October ----------
// a place named by where it lies ("a shelter at", "near", "the junction of"...) belongs to the event nearby
const DESC = /^(מיגונית|סמוך|צומת|כביש|בין|מזרחית|מערבית|צפונית|דרומית|מדרום|מצפון|בכניסה|עיקול|מטע|יער|אנטנה|שדות|ליד|בדרך|שער|עוטף)/;
const km = (p, q) => Math.hypot((p[0] - q[0]) * 95, (p[1] - q[1]) * 111);
const MID = [34.48, 31.42];   // the Gaza envelope; places far from it come last in their day
function buildTour() {
  const med = (v) => v.slice().sort((x, y) => x - y)[v.length >> 1];
  const places = new Map();
  for (const p of data.p) {
    if (!inTour(p) || !passes(p)) continue;
    const name = String(p.l || "").split(";")[0].trim() || "מקום לא ידוע";
    const k = p.d + "|" + name;
    let g = places.get(k);
    if (!g) places.set(k, (g = { day: p.d, name, ids: [], pts: [] }));
    g.ids.push(p.i); g.pts.push(p.c);
  }
  const list = [...places.values()].map((g) => ({ ...g, c: [med(g.pts.map((c) => c[0])), med(g.pts.map((c) => c[1]))] }));
  const out = [];
  for (const day of [...new Set(list.map((g) => g.day))].sort((x, y) => x - y)) {
    const ps = list.filter((g) => g.day === day).sort((x, y) => y.ids.length - x.ids.length);
    // stops: places named for themselves with 3 people or more, and big named-by-location ones (25 or more)
    const st = ps.filter((g) => (!DESC.test(g.name) && g.ids.length >= 3) || g.ids.length >= 25).map((g) => ({ ...g, ids: g.ids.slice(), pts: g.pts.slice(), main: g.pts, subs: [] }));
    for (const g of ps) {
      if (st.some((s) => s.name === g.name)) continue;
      // the rest join the nearest stop: within 2 km for a place named by location, 10 km for one or two people
      const lim = g.ids.length <= 2 ? 10 : DESC.test(g.name) ? 2 : 0;
      let best = null, bd = lim;
      for (const s of st) { const d = km(s.c, g.c); if (d <= bd) { bd = d; best = s; } }
      if (best) { best.ids.push(...g.ids); best.pts.push(...g.pts); best.subs.push({ name: g.name, n: g.ids.length }); }
      else st.push({ ...g, ids: g.ids.slice(), pts: g.pts.slice(), main: g.pts, subs: [] });
    }
    // north to south, the places far from the envelope after the rest
    const far = (s) => km(s.c, MID) > 30;
    st.sort((x, y) => far(x) - far(y) || y.c[1] - x.c[1]);
    out.push(...st);
  }
  const prev = stops[ti] && stops[ti].day + "|" + stops[ti].name;
  stops = out;
  stopOf = new Map();
  stops.forEach((g, i) => g.ids.forEach((id) => stopOf.set(id, i)));
  if (tourWanted != null) { ti = Math.min(tourWanted, stops.length - 1); tourWanted = null; }
  else if (prev) { const j = stops.findIndex((g) => g.day + "|" + g.name === prev); ti = j >= 0 ? j : Math.min(ti, stops.length - 1); }
  else ti = Math.min(ti, stops.length - 1);
  tpos = ti;
  $("o7-ts").max = String(Math.max(0, stops.length - 1));
}
const tourDays = () => [...new Set(stops.map((g) => g.day))];
// the stop's name on the map, by its place
function stopLabel() {
  if (!map.getSource(LSRC)) return;
  const g = tab === "s" && stops[ti];
  // above the stop's northmost mark; the count and the date on lines of their own (mixed digits and Hebrew
  // on one line come out in the wrong order on the map)
  const top = g && Math.max(...(g.main || g.pts).map((c) => c[1]));
  map.getSource(LSRC).setData(g ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [g.c[0], top] },
    properties: { n: g.name, s: `${num(g.ids.length)} ${g.ids.length === 1 ? "אדם" : "אנשים"}\n${dateTxt(g.day)}` } }] } : empty());
}
function tourText(n, total) {
  const g = stops[ti];
  $("o7-ts").value = String(Math.max(0, ti));
  stopLabel();
  $("o7-stop").textContent = g ? `${g.name}, ${dateTxt(g.day)}` : `${dateTxt(dayOf(TOUR_A))} עד ${dateTxt(dayOf(TOUR_Z))}`;
  const seen = stops.slice(0, ti + 1).reduce((s, x) => s + x.ids.length, 0);
  const days = tourDays();
  const mins = Math.round(stops.reduce((s, x) => s + dwell(x) + 3500, 0) / 60000);
  $("o7-tn").textContent = g ? `יום ${num(days.indexOf(g.day) + 1)} מתוך ${num(days.length)}, תחנה ${num(ti + 1)} מתוך ${num(stops.length)}. עד כאן ${num(seen)} מתוך ${num(total)} אנשים.`
    : `${num(total)} אנשים ב-${num(stops.length)} תחנות, בערך ${num(mins)} דקות. "הפעלת הסיור" עוברת עליהן אחת אחת.`;
  const box = $("o7-tcard");
  if (!g) { box.hidden = true; box.dataset.i = ""; return; }
  if (box.dataset.i === String(ti)) return;
  box.dataset.i = String(ti);
  const ps = g.ids.map((id) => data.p.find((p) => p.i === id)).sort((x, y) => x.n.localeCompare(y.n, "he"));
  const subs = g.subs.length ? `<p class="fine">כולל גם: ${g.subs.slice().sort((x, y) => y.n - x.n).map((s) => `${esc(s.name)} (${num(s.n)})`).join(", ")}</p>` : "";
  box.innerHTML = `<b>${esc(g.name)}</b> <span class="fine">${dateTxt(g.day)}, ${num(ps.length)} ${ps.length === 1 ? "אדם" : "אנשים"}</span>${subs}`
    + `<ul class="o7-names">${ps.map(nameLi).join("")}</ul>`;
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
  const pts = g.main || g.pts, maxZoom = g.ids.length >= 20 ? 13 : 13.5;
  const xs = pts.map((c) => c[0]).sort((x, y) => x - y), ys = pts.map((c) => c[1]).sort((x, y) => x - y);
  const k = Math.floor(pts.length * 0.04), h = pts.length - 1 - k;
  const pad = 0.0015;
  const box = [[xs[k] - pad, ys[k] - pad], [xs[h] + pad, ys[h] + pad]];
  if (still) map.fitBounds(box, { padding: padding(), maxZoom, animate: false });
  else map.fitBounds(box, { padding: padding(), maxZoom, speed: 0.45, curve: 1.1, maxDuration: 5000, essential: true });
}
function goStop(i, fly = true) {
  if (!stops.length) return;
  ti = Math.max(0, Math.min(stops.length - 1, i)); tpos = ti;
  const g = stops[ti];
  if (fly) flyStop(g);
  tDwell = dwell(g); tGo = performance.now();
  $("o7-end").hidden = true;
  draw();
  settle(() => { arrive = true; tStart = performance.now(); });
}
// the start: the whole area with every site, held until the map is loaded, then the first site
function tourIntro() {
  ti = -1; tpos = -1;
  draw();
  $("o7-end").hidden = true;
  fitTo(stops.flatMap((g) => g.pts), 11, still ? 0 : 2500);
  $("o7-tn").textContent = `${num(stops.length)} תחנות. המפה נטענת, והסיור מתחיל ב-7 באוקטובר, מצפון לדרום...`;
  settle(() => goStop(0), still ? 600 : 1800);
}
// the end of the tour: every site again, what it covered, and a way on
function tourEnd() {
  playing = false; tpos = ti; draw(); marks(); touch();
  const n = stops.reduce((s, g) => s + g.ids.length, 0);
  $("o7-end").innerHTML = `<p><b>הסיור הסתיים.</b> ${num(n)} אנשים, ${num(tourDays().length)} ימים, ${num(stops.length)} תחנות.</p>`
    + `<p class="o7-mem">לזכר מי שנרצחו ונפלו.</p>`
    + `<div class="actions"><button type="button" class="btn" data-end="t">לציר הזמן של המלחמה</button><button type="button" class="btn ghost" data-end="s">מההתחלה</button></div>`;
  $("o7-end").hidden = false;
  settle(() => fitTo(stops.flatMap((g) => g.pts), 11, still ? 0 : 2500), 2500);
}
function tourPlay() {
  if (!stops.length) return;
  playing = true; marks(); foldBar();
  if (ti < 0 || ti >= stops.length - 1) tourIntro(); else goStop(ti + 1);
  const tick = (now) => {
    if (!playing) return;
    if (ti >= 0) paintTime();
    if (arrive && ti >= 0) {
      const el = now - tStart;
      if (el >= tDwell) {
        if (ti >= stops.length - 1) { tourEnd(); return; }
        goStop(ti + 1);
      } else tpos = ti + 0.6 * (el / tDwell);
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
  sel = null; selAt = null; drawSel(); $("o7-card").hidden = true; $("o7-end").hidden = true;
  marks(); redraw(true); stopLabel(); fitVisible(undefined, true);
}

// ---------- search ----------
// places: the first part of a place name, with its people and where they are
let sites = null;
function siteList() {
  if (sites) return sites;
  const m = new Map();
  for (const p of data.p) {
    const name = String(p.l || "").split(";")[0].trim();
    if (!name) continue;
    let s = m.get(name);
    if (!s) m.set(name, (s = { name, f: fold(name), ids: [], pts: [], d: p.d }));
    s.ids.push(p.i); s.pts.push(p.c); if (p.d < s.d) s.d = p.d;
  }
  return (sites = [...m.values()].sort((x, y) => y.ids.length - x.ids.length));
}
function results() {
  const box = $("o7-res");
  const words = fold(q).split(" ").filter((w) => w.length > 1 || /\d/.test(w));
  if (!data || !words.length) { box.innerHTML = ""; $("o7-qn").textContent = ""; marksQ([]); return; }
  const hit = (f) => words.every((w) => f.includes(w));
  const ss = siteList().filter((s) => hit(s.f)).slice(0, 5);
  const ps = data.p.filter((p) => hit(p._f));
  ps.sort((x, y) => (fold(x.n).startsWith(words[0]) ? 0 : 1) - (fold(y.n).startsWith(words[0]) ? 0 : 1) || x.d - y.d);
  $("o7-qn").textContent = ps.length || ss.length ? `${ss.length ? `${num(ss.length)} מקומות, ` : ""}${num(ps.length)} אנשים.` : "לא נמצאו התאמות.";
  const siteRows = ss.map((s) => `<li><button type="button" class="linkbtn o7-site" data-site="${siteList().indexOf(s)}"><span class="o7-pin" aria-hidden="true"></span><b>${esc(s.name)}</b> <span class="fine">${num(s.ids.length)} ${s.ids.length === 1 ? "אדם" : "אנשים"}, מ-${dateTxt(s.d)}</span></button></li>`).join("");
  box.innerHTML = (siteRows ? `<li class="o7-rh">מקומות</li>${siteRows}` : "") + (ps.length ? `<li class="o7-rh">אנשים</li>` : "")
    + ps.slice(0, qMax).map((p) => `<li><button type="button" class="linkbtn" data-p="${p.i}"><span class="o7-dot" style="background:${data.sg[p.s] === "h" ? BLUE : RED}"></span><b>${esc(p.n)}</b> <span class="fine">${esc(p.l)}, ${dateTxt(p.d)}</span></button></li>`).join("")
    + (ps.length > qMax ? `<li><button type="button" class="btn ghost o7-more" data-more="1">עוד ${num(Math.min(50, ps.length - qMax))} (נותרו ${num(ps.length - qMax)})</button></li>` : "");
  marksQ(ps.length < 200 ? ps.map((p) => p.c) : []);
}
// small rings on the map on what the search found
let qPts = [];
function marksQ(pts) { qPts = pts; drawSel(); }
function pickSite(i) {
  const s = siteList()[i];
  if (!s) return;
  // in the tour, the stop that holds the place; otherwise fly there and list its people
  const st = stopOf.get(s.ids[0]);
  stop();
  if (tab === "s" && st != null) { goStop(st); touch(); return; }
  sel = null; selAt = s.pts[0];
  drawSel();
  personCard(s.ids.map((id) => data.p.find((p) => p.i === id)));
  fitTo(s.pts, 14);
  touch();
}
function pickPerson(id, fly) {
  const p = data && data.p.find((x) => x.i === id);
  if (!p) return;
  sel = id; selAt = null;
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
  for (const c of qPts) fs.push({ type: "Feature", geometry: { type: "Point", coordinates: c }, properties: { w: "q" } });
  if (selAt) fs.push({ type: "Feature", geometry: { type: "Point", coordinates: selAt }, properties: { w: "e" } });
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
// in the card one short source line; the full note stays once at the top of the tool
const creditHtml = () => `<p class="fine o7-src">מקור: <a href="${SITE}" target="_blank" rel="noopener">oct7database.com</a>, לא רשמי, באישור המאגר. <a href="mailto:info@oct7database.com">תיקונים</a> · <a href="https://info.oct7database.com/locations.html" target="_blank" rel="noopener">המפה שלהם ↗</a></p>`;
// a person: the name first, then what happened, where and when, in a sentence; the details small at the end
const ageRes = (p) => [p.ag != null && p.ag !== "" ? `גיל ${p.ag}` : "", p.re || ""].filter(Boolean).join(", ");
function one(p) {
  const link = p.u ? `<a href="${esc(p.u)}" target="_blank" rel="noopener">${esc(p.us || "פרסום")} ↗</a>` : "";
  const sub = ageRes(p);
  const died = p.x != null && p.x !== p.d ? ` תאריך המוות: ${dateTxt(p.x)}${p.dl ? `, ${p.dl}${p.dk === "c" ? " (מקורב)" : ""}` : ""}.` : p.dl ? ` מקום המוות: ${p.dl}.` : "";
  const who = [data.ro[p.r], data.fr[p.f] ? `זירה: ${data.fr[p.f]}` : ""].filter(Boolean).join(", ");
  return `<div class="o7-who"><b class="o7-name">${esc(p.n)}</b>${sub ? `<span class="o7-sub">${esc(sub)}</span>` : ""}</div>`
    + `<p class="o7-what">${esc(data.st[p.s])}: ${esc(p.l)}${p.d != null ? `, ${dateTxt(p.d)}` : ""}.${esc(died)}</p>`
    + (who ? `<p class="fine">${esc(who)}</p>` : "")
    + (link ? `<p class="fine">פרסום על המקרה: ${link}</p>` : "")
    + `<p class="fine o7-prec">${esc(PREC[p.k] || "")}</p>`;
}
// a name in a list: a plain link, with the age and the home in grey
const nameLi = (p) => `<li><button type="button" class="linkbtn o7-nm" data-p="${p.i}">${esc(p.n)}</button>${ageRes(p) ? ` <span class="fine">${esc(ageRes(p))}</span>` : ""}</li>`;
function personCard(ps) {
  ps = ps.slice().sort((x, y) => x.d - y.d || x.n.localeCompare(y.n, "he"));
  let body;
  if (ps.length === 1) body = one(ps[0]);
  else {
    const p0 = ps[0];
    const head = `<p class="fine"><b>${num(ps.length)} אנשים במקום הזה</b>: ${esc(p0.l)}. ${esc(PREC[p0.k])}.</p>`;
    const MAX = 60;
    body = head + `<ul class="o7-names">${ps.slice(0, MAX).map(nameLi).join("")}</ul>` + (ps.length > MAX ? `<details><summary>עוד ${num(ps.length - MAX)}</summary><ul class="o7-names">${ps.slice(MAX).map(nameLi).join("")}</ul></details>` : "");
  }
  show_(body);
}
function show_(body) {
  const card = $("o7-card");
  $("o7-card-body").innerHTML = body + creditHtml();
  // under the controls of the tab shown, so play and its list stay where they are
  const slot = $(tab === "s" ? "o7-card-s" : "o7-card-t");
  if (card.parentNode !== slot) slot.appendChild(card);
  card.hidden = false;
  card.scrollIntoView({ block: "nearest" });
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
  sel = null; selAt = f.geometry.coordinates; drawSel();
  personCard(ps);
  touch();
}

// ---------- the link ----------
export function getState() {
  const o = {};
  if (fronts.size) o.f = [...fronts].map((f) => data ? data.fr.indexOf(f) : f).join("_");
  if (roles.size) o.r = [...roles].join("_");
  if (show.size !== 3) o.s = [...show].join("");
  if (tab === "t") { o.md = "t"; if (zone !== "i") o.zn = zone; }
  else if (ti >= 0) o.ts = ti;
  if (tspeed !== 2) o.tsp = tspeed;
  if (basis === "x") o.b = "x";
  if (data && a !== a0) o.a = ymd(a);
  if (data && z !== z0) o.z = ymd(z);
  if (data && Math.floor(t) < z) o.t = ymd(Math.floor(t));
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
  zone = o.zn === "g" ? "g" : "i";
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
  else if (!ctx.camera) { if (tab === "s") fitEnvelope(0); else fitVisible(0); }
  // a shared link opens paused, at its stop or date ("המשך הסיור" picks it up)
}


// ---------- the layer (layers panel "מאגר 7 באוקטובר", key o7l) ----------
// Everyone at once, without time: one quiet mark per place and colour, a count from z8, a card in explore
// that lists the people there and opens the tool on one of them. Hidden while the tool itself runs.
const LS = "x-o7l", LPT = "x-o7l-pt", LSN = "x-o7l-sn", LSEL = "x-o7l-sel";
let lOn = false, lList = null;
function layerDraw() {
  if (!lOn || !data) return;
  const groups = new Map();
  for (const p of data.p) {
    const b = blueOf(p), k = p.c.join(",") + "," + b;
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { c: p.c, k: p.k, b, n: 0, ids: [] }));
    g.n++; g.ids.push(p.i);
  }
  const reds = new Set([...groups.values()].filter((g) => !g.b).map((g) => g.c.join(",")));
  const fc = { type: "FeatureCollection", features: [...groups.values()].map((g) => ({ type: "Feature",
    geometry: { type: "Point", coordinates: g.b && reds.has(g.c.join(",")) ? [g.c[0] + 0.0002, g.c[1]] : g.c },
    properties: { n: g.n, k: g.k, b: g.b, ids: g.ids.join(",") } })) };
  if (map.getSource(LS)) { map.getSource(LS).setData(fc); return; }
  map.addSource(LS, { type: "geojson", data: fc, attribution: credit() });
  const col = ["case", ["==", ["get", "b"], 1], OLD_BLUE, OLD_RED];
  map.addLayer({ id: LPT, type: "circle", source: LS, paint: { "circle-color": col,
    "circle-opacity": ["case", ["==", ["get", "k"], "e"], 0.75, 0.4],
    "circle-stroke-color": ["case", ["==", ["get", "k"], "e"], "#fff", col], "circle-stroke-width": 1.2,
    "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, ["interpolate", ["linear"], ["sqrt", ["get", "n"]], 1, 3, 5, 9, 30, 22],
      12, ["interpolate", ["linear"], ["sqrt", ["get", "n"]], 1, 5, 4, 11, 20, 26]] } });
  map.addLayer({ id: LSN, type: "symbol", source: LS, filter: [">", ["get", "n"], 1], minzoom: 8,
    layout: { "text-field": ["to-string", ["get", "n"]], "text-font": FONT, "text-size": 11 },
    paint: { "text-color": "#fff", "text-halo-color": col, "text-halo-width": 1 } });
  map.addSource(LSEL, { type: "geojson", data: empty() });
  map.addLayer({ id: LSEL, type: "circle", source: LSEL, paint: { "circle-radius": 13, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": "#111827", "circle-stroke-width": 2.5 } });
  if (layerIds) layerIds("ly-o7", [LPT, LSN]);
  layerVis();
}
function layerRemove() {
  for (const id of [LSEL, LSN, LPT]) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of [LSEL, LS]) if (map.getSource(id)) map.removeSource(id);
}
// the tool draws the same people; the layer steps aside while it runs
let quiet = false;   // the IDF debriefs' tool is open (idf.js): the two sources are never shown together
export function layerQuiet(on) { quiet = !!on; layerVis(); }
function layerVis() {
  if (!map || !map.getLayer(LPT)) return;
  for (const id of [LPT, LSN, LSEL]) map.setLayoutProperty(id, "visibility", active || quiet ? "none" : "visible");
}
function layerInfo() {
  const el = $("o7l-info");
  if (!el) return;
  if (!data) { el.textContent = "טוען..."; return; }
  const h = data.p.filter((p) => blueOf(p)).length;
  el.innerHTML = `${num(data.p.length)} אנשים, מ-7 באוקטובר 2023. כל נקודה היא המקום שבו נרצחו, נפלו או נחטפו (מספר: כמה אנשים באותה נקודה). `
    + `<span class="o7-leg3"><span><i class="o7-sw" style="background:${OLD_RED}"></i>מתו (${num(data.p.length - h)})</span><span><i class="o7-sw" style="background:${OLD_BLUE}"></i>שרדו את השבי (${num(h)})</span><span><i class="o7-sw o7-pale"></i>מיקום מקורב</span></span>`
    + `<span class="o7-srcl">מקור לא רשמי: <a href="${SITE}" target="_blank" rel="noopener">oct7database.com</a>, באישור המאגר, עלול להכיל טעויות.</span>`;
}
async function layerSet(v) {
  lOn = !!v;
  $("ly-o7").checked = lOn;
  $("ly-o7-opts").hidden = !lOn;
  if (!lOn) { layerRemove(); layerHide(); return; }
  layerInfo();
  try { await load(); } catch { $("o7l-info").textContent = "לא היה אפשר לטעון את הנתונים. נסו שוב מאוחר יותר."; return; }
  if (!lOn) return;
  layerInfo();
  layerDraw();
}
export function layerHide() {
  const c = $("o7l-card"); if (c) c.hidden = true;
  if (map && map.getSource(LSEL)) map.getSource(LSEL).setData(empty());
}
function layerCard(ps, at) {
  lList = ps.length > 1 ? { ps, at } : lList;
  const c = $("o7l-card");
  let body;
  if (ps.length === 1) {
    const back = lList && lList.ps.length > 1 && lList.ps.includes(ps[0]) ? `<button type="button" class="linkbtn o7-back" data-back="1">‹ כל ${num(lList.ps.length)} האנשים במקום</button>` : "";
    body = back + one(ps[0]) + `<div class="actions"><button type="button" class="btn ghost" data-tool="${ps[0].i}">בכלי: סיור וציר זמן ›</button></div>`;
  } else {
    const p0 = ps[0];
    body = `<p class="fine"><b>${num(ps.length)} אנשים במקום הזה</b>: ${esc(p0.l)}. ${esc(PREC[p0.k])}.</p><ul class="o7-names">${ps.map(nameLi).join("")}</ul>`;
  }
  c.innerHTML = `<div dir="rtl">${body}${creditHtml()}</div>`;
  c.hidden = false;
  if (at && map.getSource(LSEL)) map.getSource(LSEL).setData({ type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: at }, properties: {} }] });
}
export function layerClick(e) {
  if (!lOn || active || !data || !map.getLayer(LPT)) { layerHide(); return false; }
  const r = 5, fs = map.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers: [LPT] });
  if (!fs.length) { layerHide(); return false; }
  const ids = new Set(fs.flatMap((f) => String(f.properties.ids).split(",").map(Number)));
  const ps = data.p.filter((p) => ids.has(p.i)).sort((x, y) => x.d - y.d || x.n.localeCompare(y.n, "he"));
  lList = null;
  layerCard(ps, fs[0].geometry.coordinates);
  return true;
}
let layerIds = null;
export function layerInit(m, o = {}) {
  map = m;
  layerIds = o.addLayerIds || null;
  $("ly-o7").onchange = (e) => { layerSet(e.target.checked); touch(); };
  $("o7l-tool").onclick = () => { if (toMode) toMode("oct7"); };
  $("o7l-card").onclick = (e) => {
    const b = e.target.closest("button[data-p], button[data-back], button[data-tool]");
    if (!b) return;
    if (b.dataset.back) { layerCard(lList.ps, lList.at); return; }
    if (b.dataset.tool) { wantPerson = +b.dataset.tool; layerHide(); if (toMode) toMode("oct7"); if (active && data && wantPerson != null) { const id = wantPerson; wantPerson = null; pickPerson(id, true); } return; }
    const p = data.p.find((x) => x.i === +b.dataset.p);
    if (p) { layerCard([p], p.c); map.easeTo({ center: p.c, zoom: Math.max(map.getZoom(), p.k === "e" ? 15 : 13), padding: padding(), duration: still ? 0 : 900 }); }
  };
  map.on("styledata", () => { if (lOn && data && !map.getSource(LS)) layerDraw(); });
}
export const layer = {
  getState: () => (lOn ? { on: 1 } : null),
  setState: () => layerSet(true),
};
