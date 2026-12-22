// October 7 and the Iron Swords war (mode "oct7", tools list "מאגר 7 באוקטובר"): the places where the
// people in oct7database.com were killed, fell or were taken, over the whole war, with a search by name
// or place, filters (front, role, what happened), the war's chapters as quick ranges, and a timeline
// (histogram, slider, play). oct7database is a volunteer database, NOT an official source: the panel,
// the legend and every card say so. Its owners approved showing it here (Guy, 2026-12-22).
// Data: static/data/oct7.json from pipeline/31_oct7.py. Hostages who survived captivity have no
// names here: only a count per place of abduction. Never in an embed. Nothing is sent anywhere.
import { $ } from "./util.js";
import { touch } from "./state.js";

const SRC = "x-o7", HSRC = "x-o7-h", ASRC = "x-o7-ar", SSRC = "x-o7-sel", DAY = 86400000;
const FONT = ["Noto Sans Regular"];
const RED = "#B3261E", BLUE = "#2456A6", PINK = "#C2185B";
const SPEEDS = { 1: 1, 2: 7, 3: 30 };   // days a second
export const NOTE = "מקור לא רשמי: oct7database.com, מאגר מתנדבים אזרחי, מוצג באישור המאגר. המידע לא אומת על ידינו ועלול להכיל טעויות. תיקונים: info@oct7database.com.";
const SITE = "https://www.oct7database.com";
// role groups, as on their map
const RGROUP = { civ: ["אזרח", "צוות רפואי", "כבאי"], pol: ["שוטר"], frc: ["חייל", "כיתת כוננות", 'שב"כ'] };
const RNAME = { civ: "אזרחים, כבאים וצוותים רפואיים", pol: "משטרה", frc: 'חיילים, שב"כ וכיתות כוננות' };
const PREC = { e: "מיקום מדויק", a: "מיקום מקורב", n: "השכונה בלבד (כתובות בבתים לא פורסמו)", c: "מקבץ אזורי: המיקום המדויק ידוע למאגר ואינו מוצג" };
// the war's chapters, as on their map
const CHAPTERS = [
  { n: "כל המלחמה" },
  { n: "7 עד 9 באוקטובר", a: "2023-10-07", z: "2023-10-09" },
  { n: "התמרון בעזה", a: "2023-10-27", z: "2025-10-10", f: ["עזה"] },
  { n: "עם כלביא (איראן)", a: "2025-06-13", z: "2025-06-24" },
  { n: "שאגת הארי", a: "2026-02-28", z: "2026-06-17", f: ["צפון", "איראן"] },
  { n: "הצפון", f: ["צפון", "עיראק"] },
];

let map, pad = (x) => x, data = null, loading = null, active = false;
let fronts = new Set(), roles = new Set(), show = new Set(["k", "c", "h"]), basis = "d";
let a0 = 0, z0 = 0, a = 0, z = 0, t = 0;          // data range; the chosen range; the slider's date
let playing = false, speed = 2, raf = 0, last = 0, lastDrawn = -1;
let sel = null, selH = null, q = "", qTimer = 0, bins = [], binW = 1;
let wantPlay = false;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (n) => Number(n).toLocaleString("he-IL");
const dayOf = (s) => { const v = Date.parse(String(s).slice(0, 10)); return Number.isFinite(v) ? Math.floor(v / DAY) : null; };
const dateTxt = (d) => new Date(d * DAY).toLocaleDateString("he-IL", { day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" });
const monthTxt = (d) => new Date(d * DAY).toLocaleDateString("he-IL", { month: "long", year: "numeric", timeZone: "UTC" });
const ymd = (d) => new Date(d * DAY).toISOString().slice(0, 10).replace(/-/g, "");
const fromYmd = (s) => { const m = String(s).match(/^(\d{4})(\d{2})(\d{2})$/); return m ? dayOf(`${m[1]}-${m[2]}-${m[3]}`) : null; };
const fold = (s) => String(s || "").replace(/[֑-ׇ"'`׳״\-–,;.()]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
const when = (p) => (basis === "x" && p.x != null ? p.x : p.d);
const roleGroup = (r) => Object.keys(RGROUP).find((g) => RGROUP[g].includes(data.ro[r])) || "civ";

async function load() {
  if (data) return data;
  if (!loading) loading = fetch("/static/data/oct7.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  try { data = await loading; } catch (e) { loading = null; throw e; }
  for (const p of data.p) { p._g = roleGroup(p.r); p._f = fold(`${p.n} ${p.l} ${p.dl || ""} ${p.re || ""}`); }
  for (const h of data.h) h._f = fold(h.l);
  const ds = data.p.map((p) => p.d).concat(data.p.map((p) => p.x).filter((x) => x != null), data.h.map((h) => h.d)).filter((x) => x != null);
  a0 = Math.min(...ds); z0 = Math.max(...ds);
  if (!a) { a = a0; z = z0; t = z0; }
  return data;
}

export function init(m, o = {}) {
  map = m;
  if (o.pad) pad = o.pad;
  $("o7-note").textContent = NOTE;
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
  $("o7-hist").onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    stop(); seek(a + ((r.right - e.clientX) / r.width) * (z - a));   // right to left, like the slider in RTL
  };
  $("o7-q").oninput = () => { clearTimeout(qTimer); qTimer = setTimeout(() => { q = $("o7-q").value; results(); }, 150); };
  $("o7-q").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); $("o7-res").querySelector("button")?.click(); } };
  $("o7-res").onclick = (e) => {
    const b = e.target.closest("button[data-p],button[data-h]");
    if (!b) return;
    if (b.dataset.p) pickPerson(+b.dataset.p, true); else pickPlace(+b.dataset.h, true);
  };
  $("o7-x").onclick = () => { sel = null; selH = null; $("o7-card").hidden = true; drawSel(); touch(); };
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
  redraw();
  if (wantPlay) { wantPlay = false; play(); }
}
export function deactivate() {
  active = false;
  stop();
  for (const id of ["x-o7-sl", "x-o7-sd", "x-o7-sr", "x-o7-hn", "x-o7-hp", "x-o7-sn", "x-o7-pt", "x-o7-cn", "x-o7-cl", "x-o7-al", "x-o7-af"]) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of [SRC, HSRC, ASRC, SSRC]) if (map.getSource(id)) map.removeSource(id);
}

// ---------- the map ----------
const empty = () => ({ type: "FeatureCollection", features: [] });
function addLayers() {
  if (map.getSource(SRC)) return;
  map.addSource(ASRC, { type: "geojson", data: empty(), attribution: credit() });
  map.addSource(SRC, { type: "geojson", data: empty(), cluster: true, clusterMaxZoom: 10, clusterRadius: 42, clusterProperties: { sum: ["+", ["get", "n"]] } });
  map.addSource(HSRC, { type: "geojson", data: empty() });
  map.addSource(SSRC, { type: "geojson", data: empty() });
  map.addLayer({ id: "x-o7-af", type: "fill", source: ASRC, paint: { "fill-color": PINK, "fill-opacity": 0.08 } });
  map.addLayer({ id: "x-o7-al", type: "line", source: ASRC, paint: { "line-color": PINK, "line-width": 1.6, "line-dasharray": [2, 1.5] } });
  map.addLayer({ id: "x-o7-cl", type: "circle", source: SRC, filter: ["has", "point_count"],
    paint: { "circle-color": RED, "circle-opacity": 0.85, "circle-stroke-color": "#fff", "circle-stroke-width": 1.5,
      "circle-radius": ["interpolate", ["linear"], ["sqrt", ["get", "sum"]], 1, 9, 10, 18, 40, 34] } });
  map.addLayer({ id: "x-o7-cn", type: "symbol", source: SRC, filter: ["has", "point_count"],
    layout: { "text-field": ["to-string", ["get", "sum"]], "text-font": FONT, "text-size": 12, "text-allow-overlap": true },
    paint: { "text-color": "#fff" } });
  // one circle per place; exact places solid, approximate / neighbourhood / cluster places pale with a ring
  map.addLayer({ id: "x-o7-pt", type: "circle", source: SRC, filter: ["!", ["has", "point_count"]],
    paint: { "circle-color": RED,
      "circle-opacity": ["case", ["==", ["get", "k"], "e"], ["case", ["==", ["get", "nw"], 1], 0.95, 0.75], 0.35],
      "circle-stroke-color": ["case", ["==", ["get", "nw"], 1], "#111827", ["==", ["get", "k"], "e"], "#fff", RED],
      "circle-stroke-width": ["case", ["==", ["get", "nw"], 1], 2.2, 1.4],
      "circle-radius": ["interpolate", ["linear"], ["sqrt", ["get", "n"]], 1, 5, 4, 10, 20, 26] } });
  map.addLayer({ id: "x-o7-sn", type: "symbol", source: SRC, filter: ["all", ["!", ["has", "point_count"]], [">", ["get", "n"], 1]],
    layout: { "text-field": ["to-string", ["get", "n"]], "text-font": FONT, "text-size": 11, "text-allow-overlap": true, "text-ignore-placement": true },
    paint: { "text-color": "#fff", "text-halo-color": RED, "text-halo-width": 1 } });
  // survivors of captivity: a count per place of abduction, no names
  map.addLayer({ id: "x-o7-hp", type: "circle", source: HSRC,
    paint: { "circle-color": BLUE, "circle-opacity": ["case", ["==", ["get", "k"], "e"], 0.85, 0.4], "circle-stroke-color": "#fff", "circle-stroke-width": 1.4,
      "circle-radius": ["interpolate", ["linear"], ["sqrt", ["get", "n"]], 1, 5, 4, 10, 10, 16] } });
  map.addLayer({ id: "x-o7-hn", type: "symbol", source: HSRC, filter: [">", ["get", "n"], 1],
    layout: { "text-field": ["to-string", ["get", "n"]], "text-font": FONT, "text-size": 11, "text-allow-overlap": true, "text-ignore-placement": true },
    paint: { "text-color": "#fff" } });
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
  if (fronts.size && !fronts.has(data.fr[p.f])) return false;
  if (roles.size && !roles.has(p._g)) return false;
  return show.has(p.s === 0 ? "k" : "c");
}
const passesH = (h) => show.has("h") && (!fronts.size || fronts.has(data.fr[h.f])) && !roles.size;
const inRange = (d) => d != null && d >= a && d <= Math.min(t, z);

function draw() {
  if (!data || !map.getSource(SRC)) return;
  const groups = new Map();
  let n = 0, total = 0;
  const fresh = t - Math.max(3, (Math.min(t, z) - a) / 10);   // the last tenth of the time shown is ringed
  const areas = new Set();
  for (const p of data.p) {
    if (!passes(p)) continue;
    const d = when(p);
    if (d != null && d >= a && d <= z) total++;
    if (!inRange(d)) continue;
    n++;
    const key = p.c.join(",");
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { c: p.c, k: p.k, n: 0, ids: [], nw: 0 }));
    g.n++; g.ids.push(p.i);
    if (playing && d > fresh) g.nw = 1;
    if (p.a != null) areas.add(p.a);
  }
  const hs = [];
  let nh = 0, th = 0;
  for (let i = 0; i < data.h.length; i++) {
    const h = data.h[i];
    if (!passesH(h)) continue;
    if (h.d >= a && h.d <= z) th += h.n;
    if (!inRange(h.d)) continue;
    nh += h.n;
    hs.push({ type: "Feature", geometry: { type: "Point", coordinates: h.c }, properties: { i, n: h.n, k: h.k } });
    if (h.a != null) areas.add(h.a);
  }
  map.getSource(SRC).setData({ type: "FeatureCollection", features: [...groups.values()].map((g) => ({ type: "Feature", geometry: { type: "Point", coordinates: g.c }, properties: { n: g.n, k: g.k, ids: g.ids.join(","), nw: g.nw } })) });
  map.getSource(HSRC).setData({ type: "FeatureCollection", features: hs });
  map.getSource(ASRC).setData({ type: "FeatureCollection", features: [...areas].map((i) => ({ type: "Feature", geometry: { type: "Polygon", coordinates: [data.ar[i].g] }, properties: { n: data.ar[i].n } })) });
  $("o7-t").min = String(a); $("o7-t").max = String(z); $("o7-t").value = String(Math.round(Math.min(t, z)));
  $("o7-date").textContent = t >= z ? `${dateTxt(a)} עד ${dateTxt(z)}` : `${dateTxt(a)} עד ${dateTxt(Math.floor(t))}`;
  const hTxt = show.has("h") && !roles.size ? `, ו-${num(nh)} מתוך ${num(th)} חטופים ששרדו את השבי (ספירה לפי מקום החטיפה)` : "";
  $("o7-n").textContent = `מוצגים ${num(n)} מתוך ${num(total)} הרוגים בטווח${hTxt}.`;
  histCursor();
}
function redraw(user) {
  if (!data) return;
  marksFilters();
  hist();
  draw();
  if (user) touch();
}

// ---------- filters ----------
function marksFilters() {
  const base = data.p.filter((p) => { const d = when(p); return d != null && d >= a && d <= z; });
  const cnt = (f) => base.filter(f).length;
  const frs = [...new Set(data.fr)];
  const frN = frs.map((f) => [f, cnt((p) => data.fr[p.f] === f && passesExcept(p, "f"))]).filter(([, c]) => c).sort((x, y) => y[1] - x[1]);
  $("o7-fr").innerHTML = `<button type="button" data-f=""${fronts.size ? "" : ' class="on"'}>כל הזירות</button>` + frN.map(([f, c]) => `<button type="button" data-f="${esc(f)}"${fronts.has(f) ? ' class="on"' : ""}>${esc(f)} <span class="n">${num(c)}</span></button>`).join("");
  $("o7-ro").innerHTML = `<button type="button" data-r=""${roles.size ? "" : ' class="on"'}>כולם</button>` + Object.keys(RNAME).map((g) => `<button type="button" data-r="${g}"${roles.has(g) ? ' class="on"' : ""}>${esc(RNAME[g])} <span class="n">${num(cnt((p) => p._g === g && passesExcept(p, "r")))}</span></button>`).join("");
  const kN = cnt((p) => p.s === 0 && passesExcept(p, "s")), cN = cnt((p) => p.s > 0 && passesExcept(p, "s"));
  const hN = data.h.filter((h) => h.d >= a && h.d <= z && (!fronts.size || fronts.has(data.fr[h.f]))).reduce((s, h) => s + h.n, 0);
  $("o7-st").innerHTML = [["k", "נרצחו או נפלו במקום", kN, RED], ["c", "מתו בשבי או שגופתם נחטפה", cN, RED], ["h", "שרדו את השבי (בלי שמות)", hN, BLUE]]
    .map(([k, l, c, col]) => `<button type="button" data-s="${k}"${show.has(k) ? ' class="on"' : ""}><i style="background:${col}"></i>${l} <span class="n">${num(c)}</span></button>`).join("");
  for (const b of $("o7-b").querySelectorAll("button")) b.classList.toggle("on", b.dataset.b === basis);
  marks();
}
function passesExcept(p, skip) {
  if (skip !== "f" && fronts.size && !fronts.has(data.fr[p.f])) return false;
  if (skip !== "r" && roles.size && !roles.has(p._g)) return false;
  if (skip !== "s" && !show.has(p.s === 0 ? "k" : "c")) return false;
  return true;
}
function chapter(i) {
  stop();
  const c = CHAPTERS[i];
  a = c.a ? dayOf(c.a) : a0; z = c.z ? dayOf(c.z) : z0; t = z;
  fronts = new Set(c.f || []); roles.clear();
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
    if (Math.floor(t) !== lastDrawn) { lastDrawn = Math.floor(t); draw(); }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}
function stop() {
  if (!playing) return;
  playing = false; cancelAnimationFrame(raf);
  draw(); marks(); touch();
}
function marks() {
  $("o7-play").textContent = playing ? "השהיה" : "הפעלה";
  $("o7-play").setAttribute("aria-pressed", String(playing));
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
  const pts = data.p.filter((p) => passes(p) && inRange(when(p))).map((p) => p.c).concat(data.h.filter((h) => passesH(h) && inRange(h.d)).map((h) => h.c));
  fitTo(pts, 12, duration);
}

// ---------- search ----------
function results() {
  const box = $("o7-res");
  const words = fold(q).split(" ").filter((w) => w.length > 1 || /\d/.test(w));
  if (!data || !words.length) { box.innerHTML = ""; $("o7-qn").textContent = ""; return; }
  const hit = (f) => words.every((w) => f.includes(w));
  const ps = data.p.filter((p) => hit(p._f));
  const hs = data.h.map((h, i) => [h, i]).filter(([h]) => hit(h._f));
  ps.sort((x, y) => (fold(x.n).startsWith(words[0]) ? 0 : 1) - (fold(y.n).startsWith(words[0]) ? 0 : 1) || x.d - y.d);
  const MAX = 30;
  $("o7-qn").textContent = ps.length + hs.length ? `נמצאו ${num(ps.length)} אנשים${hs.length ? ` ו-${num(hs.length)} מקומות חטיפה של שורדי שבי` : ""}${ps.length > MAX ? `, מוצגים ${MAX}` : ""}.` : "לא נמצאו התאמות.";
  box.innerHTML = ps.slice(0, MAX).map((p) => `<li><button type="button" class="linkbtn" data-p="${p.i}"><b>${esc(p.n)}</b> <span class="fine">${esc(p.l)}, ${dateTxt(p.d)}</span></button></li>`).join("")
    + hs.slice(0, 10).map(([h, i]) => `<li><button type="button" class="linkbtn" data-h="${i}"><span class="o7-dot" style="background:${BLUE}"></span>${esc(h.l)} <span class="fine">${num(h.n)} ששרדו את השבי</span></button></li>`).join("");
}
function pickPerson(id, fly) {
  const p = data && data.p.find((x) => x.i === id);
  if (!p) return;
  sel = id; selH = null;
  drawSel();
  personCard([p]);
  if (fly) {
    const pts = [p.c].concat(p.dc ? [p.dc] : []);
    if (p.a != null) fitTo(data.ar[p.a].g, 15); else if (pts.length > 1 && Math.abs(pts[0][0] - pts[1][0]) + Math.abs(pts[0][1] - pts[1][1]) < 3) fitTo(pts, 15);
    else map.easeTo({ center: p.c, zoom: Math.max(map.getZoom(), p.k === "e" ? 15 : 13), padding: padding(), duration: 900 });
  }
  touch();
}
function pickPlace(i, fly) {
  const h = data && data.h[i];
  if (!h) return;
  selH = i; sel = null;
  drawSel();
  placeCard(h);
  if (fly) map.easeTo({ center: h.c, zoom: Math.max(map.getZoom(), 14), padding: padding(), duration: 900 });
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
  } else if (selH != null && data.h[selH]) fs.push({ type: "Feature", geometry: { type: "Point", coordinates: data.h[selH].c }, properties: { w: "e" } });
  map.getSource(SSRC).setData({ type: "FeatureCollection", features: fs });
}

// ---------- cards ----------
const noteHtml = () => `<p class="o7-note">${esc(NOTE)}</p>`;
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
    const head = `<p class="fine"><b>${num(ps.length)} הרוגים במקום הזה</b>: ${esc(p0.l)}. ${esc(PREC[p0.k])}.</p>`;
    const MAX = 60;
    const li = (p) => `<li><button type="button" class="linkbtn" data-p="${p.i}">${esc(p.n)}</button> <span class="fine">${esc(data.ro[p.r])}, ${dateTxt(p.d)}</span></li>`;
    body = head + `<ul class="rt-list">${ps.slice(0, MAX).map(li).join("")}</ul>` + (ps.length > MAX ? `<details><summary>עוד ${num(ps.length - MAX)}</summary><ul class="rt-list">${ps.slice(MAX).map(li).join("")}</ul></details>` : "");
  }
  show_(body);
}
function placeCard(h) {
  const parts = [];
  if (h.rs) parts.push(`${num(h.rs)} מהם חולצו במבצע`);
  if (h.ld) parts.push(`${num(h.ld)} נפטרו לאחר השחרור`);
  show_(`<b class="ov-h">${esc(h.l)}</b><dl>${row("חטופים ששרדו את השבי", num(h.n))}${row("תאריך החטיפה", h.d != null ? dateTxt(h.d) : "")}${row("זירה", data.fr[h.f])}${row("דיוק המיקום", PREC[h.k])}</dl>`
    + (parts.length ? `<p class="fine">${parts.join(", ")}.</p>` : "")
    + `<p class="fine">כאן מוצג רק מספר החטופים ששרדו את השבי לפי מקום החטיפה, בלי שמות.</p>`);
}
function show_(body) {
  $("o7-card-body").innerHTML = noteHtml() + body + creditHtml();
  $("o7-card").hidden = false;
}

export function onClick(e) {
  if (!data || !map.getSource(SRC)) return;
  const r = 5, bb = [[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]];
  const f = map.queryRenderedFeatures(bb, { layers: ["x-o7-cl", "x-o7-pt", "x-o7-hp"] })[0];
  if (!f) return;
  if (f.layer.id === "x-o7-cl") {
    Promise.resolve(map.getSource(SRC).getClusterExpansionZoom(f.properties.cluster_id))
      .then((zm) => map.easeTo({ center: f.geometry.coordinates, zoom: Math.min(zm + 0.3, 16), duration: 600 })).catch(() => {});
    return;
  }
  if (f.layer.id === "x-o7-hp") { pickPlace(f.properties.i, false); return; }
  const ids = new Set(String(f.properties.ids).split(",").map(Number));
  const ps = data.p.filter((p) => ids.has(p.i));
  if (ps.length === 1) { pickPerson(ps[0].i, false); return; }
  sel = null; selH = null; drawSel();
  personCard(ps);
  touch();
}

// ---------- the link ----------
export function getState() {
  const o = {};
  if (fronts.size) o.f = [...fronts].map((f) => data ? data.fr.indexOf(f) : f).join("_");
  if (roles.size) o.r = [...roles].join("_");
  if (show.size !== 3) o.s = [...show].join("");
  if (basis === "x") o.b = "x";
  if (data && a !== a0) o.a = ymd(a);
  if (data && z !== z0) o.z = ymd(z);
  if (data && Math.floor(t) < z) o.t = ymd(Math.floor(t));
  if (playing) o.p = 1;
  if (speed !== 2) o.sp = speed;
  if (sel != null) o.id = sel;
  else if (selH != null) o.h = selH;
  return Object.keys(o).length ? o : null;
}
export async function setState(o, ctx = {}) {
  try { await load(); } catch { return; }
  if (o.f != null) fronts = new Set(String(o.f).split("_").map((i) => data.fr[+i]).filter(Boolean));
  if (o.r) roles = new Set(String(o.r).split("_").filter((g) => RGROUP[g]));
  if (o.s) { const s = new Set(String(o.s).split("").filter((k) => "kch".includes(k))); if (s.size) show = s; }
  basis = o.b === "x" ? "x" : "d";
  a = (o.a && fromYmd(o.a)) ?? a0; z = (o.z && fromYmd(o.z)) ?? z0;
  if (z < a) { a = a0; z = z0; }
  t = (o.t && fromYmd(o.t)) ?? z;
  t = Math.max(a, Math.min(z, t));
  if (o.sp && SPEEDS[o.sp]) speed = +o.sp;
  if (!map.getSource(SRC)) addLayers();
  redraw();
  if (o.id != null) pickPerson(+o.id, !ctx.camera);
  else if (o.h != null) pickPlace(+o.h, !ctx.camera);
  else if (!ctx.camera) fitVisible(0);
  if (o.p) play();
}
