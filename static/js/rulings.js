// Rulings timeline (mode "rulings", tools list "ציר זמן של פסיקה"): a tour from document to document
// (the default) or an overview along time, of one legal plugin (the
// inspectors' verdicts, planning and building, each TAG-IT scope) played along its dates. A window
// of time slides to a date on a slider (or plays at a chosen speed); the documents dated inside it
// are drawn, the newest strongest, and the map either stays put or follows them (fits their middle
// 90% every step). Data and cards come from plugins.js. Never in an embed.
import { $, notify } from "./util.js";
import { touch, list } from "./state.js";
import * as plugins from "./plugins.js";

const SRC = "x-rt", DAY = 86400000;
const WINDOWS = { m1: 30, m3: 91, y: 365, a: 0 };            // days; a = everything up to the date
const SPEEDS = { 1: 7, 2: 30, 3: 120, 4: 365 };               // days a second
const FOLLOW_MS = 1400;
let map, pad = (x) => x, free = null, active = false;
// the area the timeline covers: [w, s, e, n], or null for the whole country. By default the part of
// the map in sight when the tool opens, so someone looking at Tel Aviv gets Tel Aviv's timeline.
let box = null, all = [], nAll = 0;
let cat = null, items = [], days = [], t0 = 0, t1 = 0, t = 0; // items sorted by day; days[i] = items[i]._d
let win = "m3", speed = 2, follow = true, playing = false, raf = 0, last = 0, lastFit = 0, fitTimer = 0;
let colour = "#7A1F1F", loading = 0, wantPlay = false;
let mode = "tour";                                          // tour: stop by stop; ov: the overview along time

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dayOf = (s) => { const v = Date.parse(String(s).slice(0, 10)); return Number.isFinite(v) ? Math.floor(v / DAY) : null; };
const dateTxt = (d) => new Date(d * DAY).toLocaleDateString("he-IL", { day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" });
const monthTxt = (d) => new Date(d * DAY).toLocaleDateString("he-IL", { month: "long", year: "numeric", timeZone: "UTC" });
const ymd = (d) => new Date(d * DAY).toISOString().slice(0, 10).replace(/-/g, "");

export function init(m, o = {}) {
  map = m;
  if (o.pad) pad = o.pad;
  if (o.free) free = o.free;
  $("rt-here").onclick = () => { stop(); box = viewBox(); applyArea(); touch(); };
  $("rt-all").onclick = () => { stop(); box = null; applyArea(); touch(); };
  $("rt-c").onchange = (e) => pick(e.target.value);
  $("rt-t").oninput = (e) => { stop(); seek(+e.target.value); };
  $("rt-play").onclick = () => (playing ? stop() : play());
  $("rt-back").onclick = () => { stop(); seek(t - step()); };
  $("rt-fwd").onclick = () => { stop(); seek(t + step()); };
  $("rt-w").onclick = (e) => { const b = e.target.closest("button[data-w]"); if (b) { win = b.dataset.w; draw(); fitSoon(); } };
  $("rt-s").onclick = (e) => { const b = e.target.closest("button[data-s]"); if (b) { speed = +b.dataset.s; marks(); touch(); } };
  $("rt-cam").onclick = (e) => { const b = e.target.closest("button[data-f]"); if (b) { follow = b.dataset.f === "1"; marks(); if (follow) fit(true); touch(); } };
  $("rt-hist").onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = (r.right - e.clientX) / r.width;   // the bars run right to left, like the slider in RTL
    const d = t0 + x * (t1 - t0);
    if (mode === "tour") { if (!stops.length) return; tourPause(); let i = stops.findIndex((q) => q.d >= d); if (i < 0) i = stops.length - 1; goStop(i, { quick: true }); return; }
    stop(); seek(d);
  };
  $("rt-x").onclick = () => { $("rt-card").hidden = true; };
  $("rt-md").onclick = (e) => { const b = e.target.closest("button[data-md]"); if (b && b.dataset.md !== mode) setMode(b.dataset.md); };
  $("rt-tplay").onclick = () => (touring ? tourPause() : tourPlay());
  $("rt-tprev").onclick = () => { tourPause(); goStop(si - 1, { quick: true }); };
  $("rt-tnext").onclick = () => { tourPause(); goStop(si + 1, { quick: true }); };
  $("rt-ti").oninput = (e) => { tourPause(); goStop(+e.target.value, { quick: true }); };
  $("rt-ts").onclick = (e) => { const b = e.target.closest("button[data-ts]"); if (b) { tspeed = +b.dataset.ts; tourUi(); touch(); } };
  $("rt-town").onchange = (e) => {
    tourPause();
    const k = si >= 0 ? stops[si].d : null;
    withTown = e.target.checked; buildStops();
    si = k == null ? -1 : Math.max(0, stops.findIndex((x) => x.d >= k));
    drawTour(); tourCard(); touch();
  };
  // a drag, a wheel or a pinch of the viewer pauses the tour (flyTo's own moves have no originalEvent)
  map.on("movestart", (e) => { if (touring && e.originalEvent) { tourPause(); $("rt-tst").textContent += " הסיור הושהה כי הזזתם את המפה."; } });
}
function setMode(m) {
  stop(); tourPause();
  mode = m;
  $("rt-tour").hidden = m !== "tour"; $("rt-ov").hidden = m === "tour";
  for (const b of $("rt-md").querySelectorAll("button")) b.classList.toggle("on", b.dataset.md === m);
  $("rt-card").hidden = true; $("rt-tcard").hidden = true;
  if (m === "tour") { buildStops(); si = -1; drawTour(); }
  else { dropTour(); if (items.length) { t = Math.max(t0, Math.min(t1, Math.round(t))); draw(); fitSoon(); } }
  touch();
}
// one step of the arrows: a tenth of the window, at least a week (the whole range for "everything")
const step = () => Math.max(7, Math.round((WINDOWS[win] || (t1 - t0) / 10) / (WINDOWS[win] ? 3 : 1)));

export async function activate() {
  active = true;
  box = viewBox();
  await plugins.whenReady();
  if (!active) return;
  const list = plugins.legal();
  const sel = $("rt-c");
  sel.innerHTML = list.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");
  if (!list.length) { $("rt-st").textContent = "אין כרגע שכבות פסיקה לטעינה."; return; }
  if (!cat || !list.some((p) => p.id === cat)) cat = list.some((p) => p.id === "tagit-sentences") ? "tagit-sentences" : list[0].id;
  sel.value = cat;
  await pick(cat, true);
}
export function deactivate() {
  active = false;
  stop();
  tourPause();
  dropTour();
  for (const id of ["x-rt-new", "x-rt-pt", "x-rt-box"]) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of [SRC, "x-rt-b"]) if (map.getSource(id)) map.removeSource(id);
}

async function pick(id, keepT) {
  cat = id;
  const p = plugins.legal().find((x) => x.id === id);
  colour = (p && p.legend && p.legend[0] && p.legend[0].color) || "#7A1F1F";
  const my = ++loading;
  stop();
  $("rt-st").textContent = "טוען...";
  let fc;
  try { fc = await plugins.data(id); } catch (e) {
    if (my !== loading) return;
    $("rt-st").textContent = `לא היה אפשר לטעון את השכבה: ${e.message || e}. ייתכן שהיא עוד נבנית; נסו שוב בעוד כמה דקות.`;
    return;
  }
  if (my !== loading || !active) return;
  const pts = (fc.features || []).filter((f) => f.geometry && f.geometry.type === "Point");
  const dated = [];
  for (const f of pts) {
    const d = dayOf(f.properties && f.properties.date);
    if (d != null) dated.push({ type: "Feature", geometry: f.geometry, properties: { ...f.properties, _d: d } });
  }
  dated.sort((a, b) => a.properties._d - b.properties._d);
  all = dated;
  nAll = pts.length - dated.length;
  $("rt-card").hidden = true;
  addLayers();
  applyArea(keepT);
  if (wantPlay) { wantPlay = false; if (mode === "ov") play(); }
}

// the visible part of the map (the panel, the top row and the nav bar left out), as [w, s, e, n];
// null when that is about the whole country (wider than 2.2 degrees), so the timeline covers all
function viewBox() {
  const c = map.getContainer();
  const W = c.clientWidth, H = c.clientHeight, cr = c.getBoundingClientRect();
  let a = { l: 0, t: 0, r: W, b: H };
  if (matchMedia("(max-width: 760px)").matches && free) a = free();       // phones: main.js knows the sheet, the top row, the nav
  else {                                                                  // computers: leave out a side panel that covers the map
    const sh = document.getElementById("sheet");
    if (sh && !document.body.classList.contains("sheet-closed")) {
      const r = sh.getBoundingClientRect();
      if (r.width && r.height > H * 0.5) {
        if (r.left - cr.left > W / 2) a.r = Math.max(80, r.left - cr.left);
        else a.l = Math.min(W - 80, r.right - cr.left);
      }
    }
  }
  const pts = [[a.l, a.t], [a.r, a.t], [a.r, a.b], [a.l, a.b]].map((p) => map.unproject(p));
  let w = Math.min(...pts.map((p) => p.lng)), e = Math.max(...pts.map((p) => p.lng));
  let s = Math.min(...pts.map((p) => p.lat)), n = Math.max(...pts.map((p) => p.lat));
  if (!(e > w && n > s) || e - w > 2.2 || n - s > 2.2) return null;
  return [w, s, e, n].map((v) => Math.round(v * 1e5) / 1e5);
}
const inBox = (f) => { if (!box) return true; const [x, y] = f.geometry.coordinates; return x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]; };
const docKey = (pr) => pr.id || pr.doc || pr.title;

// the documents inside the area, the slider and histogram over their dates
function applyArea(keepT) {
  if (!active) return;
  items = all.filter(inBox);
  days = items.map((f) => f.properties._d);
  outline();
  const docsAll = new Set(all.map((f) => docKey(f.properties))).size;
  const docs = new Set(items.map((f) => docKey(f.properties))).size;
  $("rt-area").textContent = box
    ? `השטח: מה שהוצג במפה (${docs.toLocaleString("he-IL")} מתוך ${docsAll.toLocaleString("he-IL")} המסמכים בכל הארץ).`
    : "השטח: כל הארץ.";
  $("rt-all").hidden = !box;
  map.getSource(SRC).setData({ type: "FeatureCollection", features: items });
  $("rt-card").hidden = true;
  $("rt-tour").hidden = mode !== "tour"; $("rt-ov").hidden = mode === "tour";
  for (const b of $("rt-md").querySelectorAll("button")) b.classList.toggle("on", b.dataset.md === mode);
  if (mode === "tour") { tourPause(); buildStops(); if (!keepT) si = -1; $("rt-tcard").hidden = true; }
  if (!items.length) {
    if (mode === "tour") drawTour();
    $("rt-st").textContent = all.length ? "אין בשטח הזה מסמכים עם תאריך. אפשר להזיז את המפה ולבחור \"השטח שמוצג עכשיו\", או לעבור לכל הארץ." : "אין בשכבה הזו מסמכים עם תאריך.";
    $("rt-hist").innerHTML = ""; $("rt-h0").textContent = ""; $("rt-h1").textContent = "";
    $("rt-date").textContent = "-"; $("rt-span").textContent = ""; $("rt-n").textContent = ""; $("rt-list").innerHTML = "";
    return;
  }
  t0 = days[0]; t1 = days[days.length - 1];
  // a long tail of old documents (sentences go back to 2003, most are recent): start the slider
  // where the first 2% are behind, but keep the whole range reachable
  const startAt = days[Math.floor(days.length * 0.02)];
  if (!keepT || !(t >= t0 && t <= t1)) t = Math.min(t1, startAt + (WINDOWS[win] || 0));
  const sl = $("rt-t");
  sl.min = String(t0); sl.max = String(t1); sl.step = "1";
  $("rt-st").textContent = `${docs.toLocaleString("he-IL")} מסמכים מ-${dateTxt(t0)} עד ${dateTxt(t1)}`
    + (nAll ? `. ${nAll.toLocaleString("he-IL")} נקודות בשכבה בלי תאריך לא מוצגות.` : ".");
  hist();
  seek(t, true);
  marks();
}
// a dashed frame round the area, so it is clear the timeline covers only it
function outline() {
  const fc = { type: "FeatureCollection", features: box ? [{ type: "Feature", properties: {}, geometry: { type: "LineString",
    coordinates: [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]], [box[0], box[1]]] } }] : [] };
  if (map.getSource("x-rt-b")) map.getSource("x-rt-b").setData(fc);
  else map.addSource("x-rt-b", { type: "geojson", data: fc });
  if (!map.getLayer("x-rt-box")) map.addLayer({ id: "x-rt-box", type: "line", source: "x-rt-b",
    paint: { "line-color": "#111827", "line-width": 1.6, "line-dasharray": [3, 2], "line-opacity": 0.7 } }, map.getLayer("x-rt-pt") ? "x-rt-pt" : undefined);
}

function addLayers() {
  if (!map.getSource(SRC)) map.addSource(SRC, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  if (!map.getLayer("x-rt-pt")) map.addLayer({ id: "x-rt-pt", type: "circle", source: SRC, filter: ["==", ["get", "_d"], -1],
    paint: { "circle-color": colour, "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, 4, 13, 7],
      "circle-stroke-color": "#ffffff", "circle-stroke-width": 1.2, "circle-opacity": 0.9, "circle-stroke-opacity": 0.9 } });
  if (!map.getLayer("x-rt-new")) map.addLayer({ id: "x-rt-new", type: "circle", source: SRC, filter: ["==", ["get", "_d"], -1],
    paint: { "circle-color": "rgba(0,0,0,0)", "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, 9, 13, 14],
      "circle-stroke-color": colour, "circle-stroke-width": 2, "circle-stroke-opacity": 0.75 } });
  map.setPaintProperty("x-rt-pt", "circle-color", colour);
  map.setPaintProperty("x-rt-new", "circle-stroke-color", colour);
}

// the window [a, t]: index range in the sorted items
const from = () => (WINDOWS[win] ? t - WINDOWS[win] + 1 : t0);
function range() {
  const a = from();
  let lo = 0, hi = days.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (days[m] < a) lo = m + 1; else hi = m; }
  let i = lo; hi = days.length;
  while (i < hi) { const m = (i + hi) >> 1; if (days[m] <= t) i = m + 1; else hi = m; }
  return [lo, i];
}

function seek(d, quiet) {
  if (!items.length) return;
  t = Math.max(t0, Math.min(t1, Math.round(d)));
  $("rt-t").value = String(t);
  draw();
  if (!playing) fitSoon();
  if (!quiet) touch();
}
function draw() {
  if (!items.length || !map.getLayer("x-rt-pt")) return;
  if (mode === "tour") { drawTour(); return; }
  const a = from(), span = Math.max(1, t - a);
  map.setFilter("x-rt-pt", ["all", [">=", ["get", "_d"], a], ["<=", ["get", "_d"], t]]);
  // the newest strongest: older documents in the window fade to a third
  const op = WINDOWS[win] ? ["interpolate", ["linear"], ["get", "_d"], a, 0.3, t, 0.95] : 0.85;
  map.setPaintProperty("x-rt-pt", "circle-opacity", op);
  map.setPaintProperty("x-rt-pt", "circle-stroke-opacity", op);
  // a ring round the documents of the last tenth of the window (at least a week): what just came
  const fresh = Math.max(7, Math.round((WINDOWS[win] || 30) / 10));
  map.setFilter("x-rt-new", ["all", [">", ["get", "_d"], t - fresh], ["<=", ["get", "_d"], t]]);
  const [lo, hi] = range();
  const docs = new Set();
  for (let i = lo; i < hi; i++) docs.add(items[i].properties.id || items[i].properties.doc || items[i].properties.title);
  $("rt-date").textContent = dateTxt(t);
  $("rt-span").textContent = WINDOWS[win] ? `${dateTxt(a)} עד ${dateTxt(t)}` : `מ-${dateTxt(t0)} עד ${dateTxt(t)}`;
  $("rt-n").textContent = docs.size ? `${docs.size.toLocaleString("he-IL")} מסמכים בחלון (${(hi - lo).toLocaleString("he-IL")} נקודות)` : "אין מסמכים בחלון הזה";
  newest(lo, hi);
  histCursor(a);
}
// the newest documents of the window, a click flies to one and opens its card
function newest(lo, hi) {
  const seen = new Set(), rows = [];
  for (let i = hi - 1; i >= lo && rows.length < 6; i--) {
    const pr = items[i].properties, k = pr.id || pr.doc || pr.title;
    if (seen.has(k)) continue;
    seen.add(k);
    rows.push(`<li><button type="button" class="linkbtn" data-i="${i}">${esc(dateTxt(pr._d))}: ${esc(String(pr.title || pr.case || "").slice(0, 70))}</button>${pr.place || pr.city ? ` <span class="fine">${esc(pr.place || pr.city)}</span>` : ""}</li>`);
  }
  const ul = $("rt-list");
  ul.innerHTML = rows.join("");
  ul.onclick = (e) => {
    const b = e.target.closest("button[data-i]");
    if (!b) return;
    const f = items[+b.dataset.i];
    stop();
    if (follow) { follow = false; marks(); }
    map.easeTo({ center: f.geometry.coordinates, zoom: Math.max(map.getZoom(), 13), duration: 800 });
    card([f]);
  };
}

// ---------- the histogram of documents per month, with the window shaded ----------
let bins = [], binW = 1;
function hist() {
  const span = t1 - t0 + 1;
  binW = span > 365 * 6 ? 91 : span > 365 * 2 ? 30 : span > 120 ? 7 : 1;
  const n = Math.ceil(span / binW);
  bins = new Array(n).fill(0);
  for (const d of days) bins[Math.min(n - 1, Math.floor((d - t0) / binW))]++;
  const max = Math.max(1, ...bins);
  // right to left: the first bin at the right edge
  const bars = bins.map((c, i) => c ? `<rect x="${n - i - 1}" y="${(40 * (1 - c / max)).toFixed(2)}" width="0.86" height="${(40 * c / max).toFixed(2)}"/>` : "").join("");
  $("rt-hist").innerHTML = `<svg viewBox="0 0 ${n} 40" preserveAspectRatio="none" aria-hidden="true"><rect id="rt-hw" y="0" height="40" x="0" width="0"/><g fill="${esc(colour)}">${bars}</g><rect id="rt-hc" y="0" height="40" width="${Math.max(0.6, n / 300)}" x="0"/></svg>`;
  $("rt-h0").textContent = monthTxt(t0);
  $("rt-h1").textContent = monthTxt(t1);
}
function histCursor(a) {
  const n = bins.length, w = $("rt-hw"), c = $("rt-hc");
  if (!w || !c) return;
  const x = (d) => n - (d - t0) / binW;
  c.setAttribute("x", String(x(t) - 0.3));
  w.setAttribute("x", String(x(t))); w.setAttribute("width", String(Math.max(0, x(Math.max(a, t0)) - x(t))));
}

// ---------- playing ----------
function play() {
  if (!items.length) { wantPlay = true; return; }
  if (t >= t1) seek(days[Math.floor(days.length * 0.02)] + (WINDOWS[win] || 0));
  playing = true; last = performance.now(); lastFit = 0;
  marks();
  const tick = (now) => {
    if (!playing) return;
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    const nt = t + SPEEDS[speed] * dt;
    if (nt >= t1) { seek(t1, true); stop(); touch(); return; }
    t = nt;
    $("rt-t").value = String(Math.round(t));
    if (Math.floor(t) !== lastDrawn) { lastDrawn = Math.floor(t); draw(); }
    if (follow && now - lastFit > FOLLOW_MS) { lastFit = now; fit(); }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}
let lastDrawn = -1;
function stop() {
  if (!playing) return;
  playing = false;
  cancelAnimationFrame(raf);
  t = Math.round(t);
  marks();
  touch();
}
function marks() {
  $("rt-play").textContent = playing ? "השהיה" : "הפעלה";
  $("rt-play").setAttribute("aria-pressed", playing ? "true" : "false");
  for (const b of $("rt-w").querySelectorAll("button")) b.classList.toggle("on", b.dataset.w === win);
  for (const b of $("rt-s").querySelectorAll("button")) b.classList.toggle("on", +b.dataset.s === speed);
  for (const b of $("rt-cam").querySelectorAll("button")) b.classList.toggle("on", (b.dataset.f === "1") === follow);
}

// ---------- the camera ----------
function fitSoon() { if (!follow || mode === "tour") return; clearTimeout(fitTimer); fitTimer = setTimeout(() => fit(true), 350); }
// padding that keeps the fit beside the side panel (computers) or above the sheet (phones: main.js)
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
// fit the middle 90% of the window's points (so one far document does not zoom the map out to the country)
function fit(now) {
  if (!follow || !items.length) return;
  const [lo, hi] = range();
  if (hi <= lo) return;
  const xs = [], ys = [];
  for (let i = lo; i < hi; i++) { xs.push(items[i].geometry.coordinates[0]); ys.push(items[i].geometry.coordinates[1]); }
  xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
  const q = (arr, p) => arr[Math.min(arr.length - 1, Math.max(0, Math.round(p * (arr.length - 1))))];
  const cut = xs.length > 12 ? 0.05 : 0;
  const w = q(xs, cut), e = q(xs, 1 - cut), s = q(ys, cut), n = q(ys, 1 - cut);
  const dur = now ? 900 : Math.min(FOLLOW_MS - 100, 1300);
  if (e - w < 0.01 && n - s < 0.01) map.easeTo({ center: [(w + e) / 2, (s + n) / 2], zoom: 12, duration: dur, padding: padding() });
  else map.fitBounds([[w, s], [e, n]], { padding: padding(), maxZoom: 12.5, duration: dur });
}

// ---------- the tour: from document to document, one stop at a time ----------
// Each document once, at its most precise place; documents at the same spot within a week are one stop.
// The camera flies to a stop, the card opens, it waits (slow / normal / fast), then the next one.
// Past stops stay as fading dots joined by a line, the current one pulses with its date and place.
const PREC_RANK = { p: 0, a: 1, g: 2, s: 2, n: 3, t: 9 };
const PREC_TXT = { p: "לפי גוש וחלקה", a: "לפי כתובת", g: "במרכז הגוש", s: "לפי רחוב", n: "לפי שכונה או כפר", t: "במרכז היישוב בלבד, לא במקום המדויק" };
const ZOOM = { p: 15.6, a: 15.6, g: 14.8, s: 15, n: 14, t: 12.8 };
const DWELL = { 1: 10000, 2: 6500, 3: 3500 };
const TC = "#B4231A";                                        // the tour's own colour (some legends start grey)
const precOf = (pr) => pr.prec || pr.how || "a";
let stops = [], si = -1, touring = false, tspeed = 2, withTown = false, nTown = 0, ttimer = 0, ttoken = 0, pulse = 0, gapEl = null;

function buildStops() {
  const best = new Map();
  for (const f of items) {
    const k = docKey(f.properties), r = PREC_RANK[precOf(f.properties)] ?? 5, b = best.get(k);
    if (!b || r < b.r) best.set(k, { f, r });
  }
  let docs = [...best.values()];
  nTown = docs.filter((d) => d.r === 9).length;
  if (!withTown) docs = docs.filter((d) => d.r < 9);
  docs.sort((a, b) => a.f.properties._d - b.f.properties._d);
  stops = [];
  const open = new Map();
  for (const { f } of docs) {
    const [x, y] = f.geometry.coordinates, k = `${x.toFixed(4)},${y.toFixed(4)}`, s = open.get(k);
    if (s && f.properties._d - s.d <= 7) { s.fs.push(f); continue; }
    const ns = { d: f.properties._d, ll: [x, y], fs: [f], prec: precOf(f.properties) };
    stops.push(ns); open.set(k, ns);
  }
  if (si >= stops.length) si = stops.length - 1;
}
const placeOf = (pr) => String(pr.place || pr.address || pr.city || "").slice(0, 40);
function gapText(days) {
  if (days < 14) return "";
  const n = (v, one, two, many) => (v === 1 ? one : v === 2 ? two : `${v} ${many}`);
  if (days < 60) return `${n(Math.round(days / 7), "שבוע", "שבועיים", "שבועות")} אחר כך`;
  if (days < 700) return `${n(Math.round(days / 30.4), "חודש", "חודשיים", "חודשים")} אחר כך`;
  return `${n(Math.round(days / 365), "שנה", "שנתיים", "שנים")} אחר כך`;
}

function tourUi() {
  const N = stops.length, r = $("rt-ti");
  r.max = String(Math.max(0, N - 1)); r.value = String(Math.max(0, si));
  r.disabled = N < 2;
  $("rt-tplay").textContent = touring ? "השהיה" : si < 0 ? "התחלת הסיור" : si >= N - 1 ? "מההתחלה" : "המשך הסיור";
  $("rt-tplay").setAttribute("aria-pressed", touring ? "true" : "false");
  $("rt-tplay").disabled = !N;
  $("rt-tprev").disabled = si <= 0; $("rt-tnext").disabled = si >= N - 1;
  for (const b of $("rt-ts").querySelectorAll("button")) b.classList.toggle("on", +b.dataset.ts === tspeed);
  $("rt-town").checked = withTown;
  $("rt-town-row").hidden = !nTown;
  $("rt-town-t").textContent = `לצרף גם ${nTown.toLocaleString("he-IL")} מסמכים שמוקמו רק לפי מרכז היישוב`;
  if (!N) { $("rt-tst").textContent = items.length ? "אין בשטח הזה מסמכים במיקום מדויק." : ""; return; }
  const span = `מ-${dateTxt(stops[0].d)} עד ${dateTxt(stops[N - 1].d)}`;
  $("rt-tst").textContent = si < 0 ? `${N.toLocaleString("he-IL")} תחנות בסיור, ${span}.` : `תחנה ${(si + 1).toLocaleString("he-IL")} מתוך ${N.toLocaleString("he-IL")}, ${span}.`;
}
// the map: every document of the area faint, the stops seen so far, the line of the last few, the current one
function drawTour() {
  if (!map.getLayer("x-rt-pt")) return;
  map.setFilter("x-rt-pt", null);
  map.setPaintProperty("x-rt-pt", "circle-opacity", 0.16);
  map.setPaintProperty("x-rt-pt", "circle-stroke-opacity", 0.2);
  map.setFilter("x-rt-new", ["==", ["get", "_d"], -1]);
  const fs = [];
  if (si >= 0) {
    for (let j = Math.max(0, si - 40); j <= si; j++) {
      const s = stops[j], pr = s.fs[0].properties;
      fs.push({ type: "Feature", geometry: { type: "Point", coordinates: s.ll },
        properties: { age: si - j, cur: j === si ? 1 : 0, lbl: j === si ? `${dateTxt(s.d)}${placeOf(pr) ? "\n" + placeOf(pr) : ""}` : "" } });
    }
    const line = stops.slice(Math.max(0, si - 5), si + 1).map((s) => s.ll);
    if (line.length > 1) fs.push({ type: "Feature", geometry: { type: "LineString", coordinates: line }, properties: {} });
  }
  tourLayers();
  map.getSource("x-rt-tour").setData({ type: "FeatureCollection", features: fs });
  $("rt-date").textContent = si >= 0 ? dateTxt(stops[si].d) : "-";
  $("rt-span").textContent = si >= 0 && stops[si].fs.length > 1 ? `${stops[si].fs.length} מסמכים באותו מקום` : "";
  histCursor(si >= 0 ? stops[si].d : t0);
  tourUi();
}
function tourLayers() {
  if (!map.getSource("x-rt-tour")) map.addSource("x-rt-tour", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  const pt = ["==", ["geometry-type"], "Point"];
  const add = (l) => { if (!map.getLayer(l.id)) map.addLayer({ source: "x-rt-tour", ...l }); };
  add({ id: "x-rt-trail", type: "line", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round" },
    paint: { "line-color": TC, "line-width": 2.2, "line-opacity": 0.55, "line-dasharray": [1.5, 1.5] } });
  add({ id: "x-rt-seen", type: "circle", filter: ["all", pt, ["==", ["get", "cur"], 0]],
    paint: { "circle-color": TC, "circle-radius": 5.5, "circle-stroke-color": "#fff", "circle-stroke-width": 1.2,
      "circle-opacity": ["interpolate", ["linear"], ["get", "age"], 1, 0.85, 40, 0.12],
      "circle-stroke-opacity": ["interpolate", ["linear"], ["get", "age"], 1, 0.9, 40, 0.15] } });
  add({ id: "x-rt-halo", type: "circle", filter: ["all", pt, ["==", ["get", "cur"], 1]],
    paint: { "circle-color": TC, "circle-radius": 14, "circle-opacity": 0.3 } });
  add({ id: "x-rt-cur", type: "circle", filter: ["all", pt, ["==", ["get", "cur"], 1]],
    paint: { "circle-color": TC, "circle-radius": 9, "circle-stroke-color": "#fff", "circle-stroke-width": 2.5 } });
  add({ id: "x-rt-lbl", type: "symbol", filter: ["all", pt, ["==", ["get", "cur"], 1]],
    layout: { "text-field": ["get", "lbl"], "text-font": ["Noto Sans Regular"], "text-size": 13, "text-offset": [0, 1.4],
      "text-anchor": "top", "text-allow-overlap": true, "text-ignore-placement": true },
    paint: { "text-color": "#111827", "text-halo-color": "#fff", "text-halo-width": 2 } });
  if (!pulse) {
    let lastP = 0;
    const tick = (now) => {
      if (!active || mode !== "tour") { pulse = 0; return; }
      if (now - lastP > 50 && map.getLayer("x-rt-halo")) {
        lastP = now;
        const ph = (now % 1700) / 1700;
        map.setPaintProperty("x-rt-halo", "circle-radius", 10 + 20 * ph);
        map.setPaintProperty("x-rt-halo", "circle-opacity", 0.45 * (1 - ph));
      }
      pulse = requestAnimationFrame(tick);
    };
    pulse = requestAnimationFrame(tick);
  }
}
const TOUR_LAYERS = ["x-rt-lbl", "x-rt-cur", "x-rt-halo", "x-rt-seen", "x-rt-trail"];
function dropTour() {
  cancelAnimationFrame(pulse); pulse = 0;
  for (const id of TOUR_LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource("x-rt-tour")) map.removeSource("x-rt-tour");
  if (gapEl) gapEl.classList.remove("on");
  map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });   // flyTo's padding stays on the map otherwise
}

function tourCard() {
  const c = $("rt-tcard");
  if (si < 0) { c.hidden = true; return; }
  const s = stops[si];
  const body = plugins.itemCard(cat, s.fs, null, s.fs.length > 1 ? "באותו מקום, באותו שבוע" : "כאן");
  $("rt-tcard-body").innerHTML = `<div class="rt-th"><b>${esc(dateTxt(s.d))}</b> <span class="fine">תחנה ${si + 1} מתוך ${stops.length}</span></div>`
    + `<p class="fine rt-prec">המיקום ${esc(PREC_TXT[s.prec] || "")}${placeOf(s.fs[0].properties) ? `: ${esc(placeOf(s.fs[0].properties))}` : ""}</p>` + body;
  c.hidden = false;
  // phones: the half sheet opens on the tool's intro, so once per tour bring the stop's
  // controls and card up (later stops leave the viewer's own scrolling alone)
  if (scrollOnce && matchMedia("(max-width: 760px)").matches) {
    scrollOnce = false;
    const sc = $("rt-tst").closest("#sheet") || null, top = $("rt-tst");
    let el = top.parentElement;
    while (el && el !== sc && !(el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    if (el && el.scrollHeight > el.clientHeight + 4) el.scrollTo({ top: el.scrollTop + top.getBoundingClientRect().top - el.getBoundingClientRect().top - 8, behavior: "smooth" });
  }
}
let scrollOnce = false;
// a short title between two stops far apart in time ("חודשיים אחר כך"), in the middle of the free part of the map
function showGap(txt) {
  if (!gapEl) { gapEl = document.createElement("div"); gapEl.id = "rt-gap"; gapEl.setAttribute("aria-live", "polite"); }
  if (gapEl.parentNode !== map.getContainer()) map.getContainer().appendChild(gapEl);
  const p = padding(), W = map.getContainer().clientWidth;
  const l = typeof p === "object" ? p.left : p, r = typeof p === "object" ? p.right : p;
  gapEl.style.left = `${l + (W - l - r) / 2}px`;
  gapEl.textContent = txt;
  gapEl.classList.add("on");
}

function goStop(i, o = {}) {
  if (!stops.length) return;
  si = Math.max(0, Math.min(stops.length - 1, i));
  const s = stops[si], my = ++ttoken;
  t = s.d;
  clearTimeout(ttimer);
  if (gapEl) gapEl.classList.remove("on");
  const fly = () => {
    if (my !== ttoken || !active) return;
    drawTour(); tourCard();
    if (o.still) { arrived(my); return; }
    const z = ZOOM[s.prec] || 15;
    map.flyTo({ center: s.ll, zoom: Math.max(z, Math.min(map.getZoom(), z + 1)), pitch: 45,
      bearing: map.getBearing() + (si % 2 ? 10 : -10), padding: padding(), speed: 0.6, curve: 1.5, maxDuration: o.quick ? 1500 : 4000, essential: true });
    let done = false;
    const end = () => { if (done) return; done = true; arrived(my); };
    map.once("moveend", end);
    setTimeout(end, o.quick ? 1800 : 4500);
  };
  const prev = stops[si - 1], gap = o.auto && prev ? gapText(s.d - prev.d) : "";
  if (gap) { showGap(gap); ttimer = setTimeout(fly, 1700); } else fly();
  touch();
}
function arrived(my) {
  if (my !== ttoken) return;
  if (gapEl) gapEl.classList.remove("on");
  if (!touring) return;
  if (si >= stops.length - 1) { touring = false; tourUi(); $("rt-tst").textContent = `הסיור הסתיים: ${stops.length.toLocaleString("he-IL")} תחנות.`; touch(); return; }
  ttimer = setTimeout(() => { if (my === ttoken && touring) goStop(si + 1, { auto: true }); }, DWELL[tspeed] * Math.min(2, 1 + (stops[si].fs.length - 1) * 0.25));
}
function tourPlay() {
  if (!stops.length) return;
  touring = true; scrollOnce = true;
  if (si < 0 || si >= stops.length - 1) {
    // a look at all the stops first, then down to the first one
    si = -1; drawTour(); $("rt-tcard").hidden = true;
    const xs = stops.map((s) => s.ll[0]), ys = stops.map((s) => s.ll[1]);
    const b = box || [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: padding(), pitch: 0, bearing: 0, duration: 1200, maxZoom: 14 });
    const my = ++ttoken;
    ttimer = setTimeout(() => { if (my === ttoken && touring) goStop(0, { auto: true }); }, 2200);
    tourUi();
    touch();
    return;
  }
  tourUi();
  goStop(si + 1, { auto: true });
}
function tourPause() {
  if (!touring) return;
  touring = false;
  clearTimeout(ttimer);
  ttoken++;
  if (gapEl) gapEl.classList.remove("on");
  tourUi();
  touch();
}
function tourClick(e) {
  const r = 8, bx = [[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]];
  const fs = map.queryRenderedFeatures(bx, { layers: ["x-rt-cur", "x-rt-seen", "x-rt-pt"].filter((id) => map.getLayer(id)) });
  for (const f of fs) {
    const k = f.properties.cur != null ? null : docKey(f.properties);
    if (f.properties.cur === 1) return;                       // the current stop: its card is open already
    let i = -1;
    if (k) i = stops.findIndex((s) => s.fs.some((g) => docKey(g.properties) === k));
    else {
      const [x, y] = f.geometry.coordinates;
      let best = 1e-3;
      for (let j = Math.max(0, si - 40); j <= si; j++) { const dd = Math.hypot(stops[j].ll[0] - x, stops[j].ll[1] - y); if (dd < best) { best = dd; i = j; } }
    }
    if (i >= 0) { tourPause(); goStop(i, { quick: true }); return; }
  }
}

// ---------- clicks ----------
export function onClick(e) {
  if (!map.getLayer("x-rt-pt")) return;
  if (mode === "tour") { tourClick(e); return; }
  const r = 6, box = [[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]];
  const fs = map.queryRenderedFeatures(box, { layers: ["x-rt-pt"] });
  if (!fs.length) { $("rt-card").hidden = true; return; }
  stop();
  // newest first
  card(fs.sort((a, b) => b.properties._d - a.properties._d));
}
function card(fs) {
  const html = plugins.itemCard(cat, fs, null, "כאן, בחלון הזמן");
  if (!html) return;
  $("rt-card-body").innerHTML = html;
  $("rt-card").hidden = false;
}

// ---------- the link: rulings=c:<plugin>;r:<s,w>;<n,e>|all:1;t:<yyyymmdd>;w:<m1|m3|y|a>;s:<1-4>;f:0;p:1 ----------
// (no r and no all, as in links made before the area: the view at opening, like a fresh start)
export function getState() {
  const o = {};
  if (cat && cat !== "tagit-sentences") o.c = cat;
  if (box) o.r = [{ lng: box[0], lat: box[1] }, { lng: box[2], lat: box[3] }];
  else o.all = 1;
  if (items.length) o.t = ymd(Math.round(t));
  if (win !== "m3") o.w = win;
  if (speed !== 2) o.s = speed;
  if (!follow) o.f = 0;
  if (playing || touring) o.p = 1;
  if (mode === "ov") o.md = "o";
  else { if (tspeed !== 2) o.tv = tspeed; if (withTown) o.tt = 1; if (si < 0) delete o.t; else o.t = ymd(stops[si].d); }
  return Object.keys(o).length ? o : null;
}
export async function setState(o, ctx = {}) {
  const r = list(o.r);
  if (r.length === 2) {
    box = [Math.min(r[0].lng, r[1].lng), Math.min(r[0].lat, r[1].lat), Math.max(r[0].lng, r[1].lng), Math.max(r[0].lat, r[1].lat)];
    if (!ctx.camera) map.fitBounds([[box[0], box[1]], [box[2], box[3]]], { padding: padding(), duration: 0 });
  } else if (o.all === 1) box = null;
  if (typeof o.c === "string" && /^[\w-]{1,60}$/.test(o.c)) cat = o.c;
  if (o.w && WINDOWS[o.w] != null) win = o.w;
  if (SPEEDS[o.s]) speed = o.s;
  if (o.f === 0) follow = false;
  mode = o.md === "o" ? "ov" : "tour";
  if (DWELL[o.tv]) tspeed = o.tv;
  withTown = o.tt === 1;
  const hasT = /^\d{8}$/.test(String(o.t || ""));
  const ts = String(o.t || "");
  if (/^\d{8}$/.test(ts)) { const d = dayOf(`${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}`); if (d != null) t = d; }
  marks();
  if (o.p === 1) wantPlay = true;
  // activate has run (setMode comes first); pick again with the link's choices
  await plugins.whenReady();
  if (!active) return;
  if ($("rt-c").querySelector(`option[value="${cat}"]`)) $("rt-c").value = cat;
  else notify("שכבת הפסיקה שבקישור אינה זמינה כאן", { type: "error" });
  await pick($("rt-c").value || cat, true);
  if (mode === "tour" && active) {
    if (hasT && stops.length) { let i = stops.findIndex((q) => q.d >= t); if (i < 0) i = stops.length - 1; goStop(i, { still: !!ctx.camera }); }
    if (o.p === 1) tourPlay();
  }
}
