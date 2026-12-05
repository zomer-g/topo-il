// Sentinel-2 through time, on the base map "לוויין לאורך זמן" (base s2); link key "tl".
// Two units:
//   years     EOX cloudless yearly mosaics (main.js owns the "s2" layer and its year slider);
//             fast, cached tiles at every zoom up to 14.
//   quarters  a mosaic of the clearest Sentinel-2 passes of each quarter since 2017, made on
//             the fly by Microsoft Planetary Computer (satlayers.pcS2Tiles), from zoom 9 only.
//             It is drawn over the yearly layer of the same year, so zoomed out (or where a
//             quarter has no picture) the year shows through.
// The animation draws each frame as its own raster layer just above "s2". Only the shown one
// has opacity; the next few are drawn at opacity 0, which still loads their tiles, and the
// animation moves on only once the next frame is loaded and its time is up. While it plays,
// a bar at the bottom of the map shows the date and a pause button.
import { $, toastErr } from "./util.js";
import { touch } from "./state.js";
import { pcS2Tiles } from "./satlayers.js";

const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
const Q0 = 2017 * 4;   // quarter k = year * 4 + (0..3)
const QN = new Date().getUTCFullYear() * 4 + Math.floor(new Date().getUTCMonth() / 3);   // the current one
const qName = (k) => `${MONTHS[(k % 4) * 3]} עד ${MONTHS[(k % 4) * 3 + 2]} ${Math.floor(k / 4)}` + (k === QN ? " (עד היום)" : "");
const qShort = (k) => `רבעון ${(k % 4) + 1}, ${Math.floor(k / 4)}`;
const qIso = (k) => `${Math.floor(k / 4)}-${String((k % 4) * 3 + 1).padStart(2, "0")}-01T00:00:00Z`;
const qCode = (k) => Math.floor(k / 4) * 10 + (k % 4) + 1;   // 2024 Q1 -> 20241, for the link
const qParse = (c) => { const q = c % 10, k = Math.floor(c / 10) * 4 + q - 1; return q >= 1 && q <= 4 && k >= Q0 && k <= QN ? k : null; };
const SPEED = { s: 3, m: 1.5, f: 0.7 };   // seconds a frame stays
const S2_CREDIT = (y) => `Contains modified Copernicus Sentinel data ${y}, via <a href="https://planetarycomputer.microsoft.com" target="_blank" rel="noopener">Microsoft Planetary Computer</a>`;

let map, o;   // o from main.js: { years, yearSource(y), getYear(), setYear(y), active() }
let unit = "y", qk = QN - 1, speed = "m";
let ya, yb, qa = QN - 8, qb = QN - 1;
const frames = new Map();   // frame key -> { born, seen }
let shown = null, playing = false, run = 0, gen = 0, failed = 0;

// ---------- frames ----------
const key = (u, v) => u + v;                 // "y2024", "q8096"
const fid = (k) => "x-tl-" + k;
const aboveS2 = () => { const ls = map.getStyle().layers; return ls[ls.findIndex((l) => l.id === "s2") + 1].id; };
async function addFrame(k) {
  if (frames.has(k)) return;
  const f = { born: Date.now(), seen: false };
  frames.set(k, f);
  const g = gen, v = +k.slice(1);
  let src;
  try {
    src = k[0] === "y" ? o.yearSource(v)
      : { type: "raster", tiles: [await pcS2Tiles(qIso(v), qIso(v + 1))], tileSize: 256, minzoom: 9, maxzoom: 14, attribution: S2_CREDIT(Math.floor(v / 4)) };
  } catch (e) { if (frames.get(k) === f) frames.delete(k); throw e; }
  if (g !== gen || frames.get(k) !== f || !o.active()) return;
  f.born = Date.now();
  map.addSource(fid(k), src);
  map.addLayer({ id: fid(k), type: "raster", source: fid(k),
    paint: { "raster-opacity": k === shown ? 1 : 0, "raster-opacity-transition": { duration: 350, delay: 0 }, "raster-fade-duration": 0 } }, aboveS2());
}
function dropFrame(k) {
  frames.delete(k);
  if (map.getLayer(fid(k))) map.removeLayer(fid(k));
  if (map.getSource(fid(k))) map.removeSource(fid(k));
}
function dropFrames(keep) { for (const k of [...frames.keys()]) if (!keep || !keep.has(k)) dropFrame(k); }
function ready(k) {
  const f = frames.get(k);
  if (!f || !map.getSource(fid(k)) || !map.isSourceLoaded(fid(k))) return false;
  // right after adding, a source can count as loaded before its tiles were even asked for
  return f.seen || Date.now() - f.born > 800;
}
function show(k) {
  shown = k;
  for (const j of frames.keys()) if (map.getLayer(fid(j))) map.setPaintProperty(fid(j), "raster-opacity", j === k ? 1 : 0);
}
function fail(e) {
  console.warn(e);
  if (Date.now() - failed > 10000) toastErr("תמונות הלוויין של הרבעון לא נטענו. השירות לא זמין כרגע, נסו שוב מאוחר יותר.");
  failed = Date.now();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// wait until frame k is loaded; false when this run was replaced (pause, another date, base change)
async function waitFor(k, r) {
  const t0 = Date.now();
  for (;;) {
    if (r !== run || !o.active()) return false;
    if (!frames.has(k)) addFrame(k).catch(fail);
    if (ready(k)) { $("tl-load").textContent = ""; return true; }
    if (Date.now() - t0 > 500) $("tl-load").textContent = "טוען...";
    await sleep(120);
  }
}

// ---------- what is shown ----------
const label = (k) => (k[0] === "y" ? k.slice(1) : qName(+k.slice(1)));
const yearOf = (q) => Math.max(o.years[0], Math.min(o.years[o.years.length - 1], Math.floor(q / 4)));
// one quarter, not playing: its frame over the yearly layer of its year
async function showQuarter(q) {
  qk = q;
  const r = ++run;
  o.setYear(yearOf(q));
  if (await waitFor(key("q", q), r)) { show(key("q", q)); dropFrames(new Set([shown])); }
}
function seq() {
  if (unit === "y") return o.years.filter((y) => y >= Math.min(ya, yb) && y <= Math.max(ya, yb)).map((y) => key("y", y));
  const a = Math.min(qa, qb), b = Math.max(qa, qb);
  return Array.from({ length: b - a + 1 }, (_, i) => key("q", a + i));
}
const current = () => (unit === "y" ? key("y", o.getYear()) : key("q", qk));

async function play() {
  const r = ++run, s = seq();
  if (s.length < 2) return;
  playing = true; ui();
  let cur = s.includes(current()) ? current() : s[0];
  if (!frames.has(cur) || shown !== cur) {
    $("tl-now").textContent = label(cur);
    if (!(await waitFor(cur, r))) return;
    show(cur);
  }
  let last = Date.now();
  while (r === run) {
    const i = s.indexOf(cur), next = s[(i + 1) % s.length];
    // load a few frames ahead; a short loop keeps every frame, a long one only these
    const ahead = new Set([cur]);
    for (let j = 1; j <= Math.min(3, s.length - 1); j++) ahead.add(s[(i + j) % s.length]);
    if (s.length > 8) dropFrames(ahead);
    for (const j of ahead) addFrame(j).catch(fail);
    if (!(await waitFor(next, r))) return;
    const rest = SPEED[speed] * 1000 - (Date.now() - last);
    if (rest > 0) await sleep(rest);
    if (r !== run) return;
    cur = next; show(cur); last = Date.now();
    if (unit === "q") qk = +cur.slice(1);
    sliders(cur);
    $("tl-now").textContent = label(cur);
    touch();
  }
}
// pause on the frame shown: years go back to main's own layer, a quarter keeps its frame
function pause() {
  if (!playing) return;
  playing = false; run++;
  $("tl-load").textContent = "";
  if (shown) {
    if (unit === "y") {
      o.setYear(+shown.slice(1));
      shown = null;
      // drop the frames once the yearly layer has drawn, so nothing blinks
      map.once("idle", () => { if (!playing && unit === "y") dropFrames(); });
    } else { qk = +shown.slice(1); o.setYear(yearOf(qk)); dropFrames(new Set([shown])); }
  }
  ui(); touch();
}
function reset() {   // leave quarters or the base map: no frames at all
  playing = false; run++; gen++; shown = null;
  dropFrames();
}

// ---------- panel ----------
function sliders(cur) {
  if (cur[0] === "y") { const y = +cur.slice(1); $("s2y").value = o.years.indexOf(y); $("s2y-v").textContent = y; }
  else { $("s2q").value = +cur.slice(1); $("s2q-v").textContent = qName(+cur.slice(1)); }
}
function fillRange() {
  const opts = unit === "y" ? o.years.map((y) => [y, y]) : Array.from({ length: QN - Q0 + 1 }, (_, i) => [Q0 + i, qShort(Q0 + i)]);
  const html = opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join("");
  $("tl-a").innerHTML = $("tl-b").innerHTML = html;
  $("tl-a").value = unit === "y" ? ya : qa;
  $("tl-b").value = unit === "y" ? yb : qb;
}
function ui() {
  const act = o.active();
  document.querySelectorAll("#tl-unit button").forEach((b) => b.classList.toggle("on", b.dataset.unit === unit));
  document.querySelectorAll("#tl-speed button").forEach((b) => b.classList.toggle("on", b.dataset.speed === speed));
  $("tl-ybox").hidden = unit !== "y";
  $("tl-qbox").hidden = unit !== "q";
  $("s2q").value = qk; $("s2q-v").textContent = qName(qk);
  $("tl-play").textContent = playing ? "⏸ עצירה" : "▶ הנפשה";
  $("tl-bar").hidden = !(act && playing);
  $("tl-bar-play").textContent = "⏸";
  zoomNote();
}
function zoomNote() {
  const low = unit === "q" && map.getZoom() < 9;
  $("tl-about").innerHTML = unit === "y"
    ? 'פסיפס של כל השנה בלי עננים, מלווייני Sentinel-2 של תוכנית Copernicus, בעיבוד <a href="https://cloudless.eox.at" target="_blank" rel="noopener">EOX</a>. 10 מטר לפיקסל: פחות חד מצילום האוויר, אבל אחיד, ומאפשר להשוות בין שנים.'
    : (low ? "<b>רבעונים מופיעים מזום 9 ומעלה. קרבו את המפה; עד אז רואים את הפסיפס של אותה שנה.</b> " : "") +
      "בכל רבעון: המעברים של הלוויין עם הכי מעט עננים באותם שלושה חודשים, מ-2017. כך רואים שינויים בתוך השנה, כמו שדות שמוריקים בחורף ומצהיבים בקיץ. כל תמונה מחושבת בזמן אמת, ולכן הסבב הראשון של ההנפשה איטי יותר.";
}
function setUnit(u) {
  if (u === unit) return;
  const was = playing;
  if (playing) pause();
  reset();
  unit = u;
  fillRange();
  if (unit === "q") showQuarter(qk);
  ui(); touch();
  if (was) play();
}

export function init(m, opts) {
  map = m; o = opts;
  ya = o.years[Math.max(0, o.years.length - 6)]; yb = o.years[o.years.length - 1];
  $("s2q").min = Q0; $("s2q").max = QN;
  document.querySelectorAll("#tl-unit button").forEach((b) => b.onclick = () => setUnit(b.dataset.unit));
  document.querySelectorAll("#tl-speed button").forEach((b) => b.onclick = () => { speed = b.dataset.speed; ui(); touch(); });
  $("s2q").oninput = (e) => { if (playing) pause(); $("s2q-v").textContent = qName(+e.target.value); };
  $("s2q").onchange = (e) => { showQuarter(+e.target.value); touch(); };
  $("s2y").addEventListener("input", () => { if (playing) pause(); });
  $("tl-a").onchange = (e) => { if (unit === "y") ya = +e.target.value; else qa = +e.target.value; if (playing) play(); touch(); };
  $("tl-b").onchange = (e) => { if (unit === "y") yb = +e.target.value; else qb = +e.target.value; if (playing) play(); touch(); };
  $("tl-play").onclick = () => (playing ? pause() : play());
  $("tl-bar-play").onclick = pause;
  map.on("sourcedata", (e) => { if (e.tile && e.sourceId.startsWith("x-tl-")) { const f = frames.get(e.sourceId.slice(5)); if (f) f.seen = true; } });
  map.on("zoomend", zoomNote);
  fillRange();
  ui();
}
/** main.js calls this whenever the base map changes */
export function onBase() {
  if (!o) return;
  if (!o.active()) { if (frames.size || playing) reset(); }
  else if (unit === "q" && !frames.size) showQuarter(qk);
  ui();
}

export function getState() {
  if (!o || !o.active()) return null;
  const q = unit === "q";
  const dy = ya === o.years[Math.max(0, o.years.length - 6)] && yb === o.years[o.years.length - 1];
  return {
    u: q ? "q" : null,
    q: q ? qCode(qk) : null,
    a: q ? qCode(Math.min(qa, qb)) : dy ? null : Math.min(ya, yb),
    b: q ? qCode(Math.max(qa, qb)) : dy ? null : Math.max(ya, yb),
    s: speed === "m" ? null : speed,
    pl: playing ? 1 : null,
  };
}
export function setState(s) {
  if (s.u === "q") {
    unit = "q";
    if (qParse(s.q) != null) qk = qParse(s.q);
    if (qParse(s.a) != null) qa = qParse(s.a);
    if (qParse(s.b) != null) qb = qParse(s.b);
  } else {
    if (o.years.includes(s.a)) ya = s.a;
    if (o.years.includes(s.b)) yb = s.b;
  }
  if (SPEED[s.s]) speed = s.s;
  fillRange();
  if (unit === "q" && o.active()) showQuarter(qk);
  ui();
  if (s.pl && o.active()) play();
}
