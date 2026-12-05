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
// a floating window shows the date shown at every moment, with play/pause, and records one
// round of the animation to a video (MP4 or WebM), with the date drawn on it or without.
import { $, toast, toastErr } from "./util.js";
import { touch } from "./state.js";
import { pcS2Tiles, hidePhotos } from "./satlayers.js";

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
let shown = null, playing = false, open = false, run = 0, gen = 0, failed = 0;
let rec = null;   // the recording: { mr, draw, tick }

// ---------- frames ----------
const key = (u, v) => u + v;                 // "y2024", "q8096"
const fid = (k) => "x-tl-" + k;
// the first layer above "s2" and its frames: a frame put before it lands on top of the others
// (layer ids only: getStyle() would serialise the whole style for every frame added)
const aboveS2 = () => {
  const ls = map.getLayersOrder();
  let i = ls.indexOf("s2") + 1;
  while (ls[i].startsWith("x-tl-")) i++;
  return ls[i];
};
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
    paint: { "raster-opacity": k === shown ? 1 : 0, "raster-fade-duration": 0 } }, aboveS2());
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
// The new frame goes on top and fades in over the old one, which goes away only after that,
// so the picture underneath never shows through between two frames.
function show(k) {
  shown = k;
  if (map.getLayer(fid(k))) {
    map.moveLayer(fid(k), aboveS2());
    map.setPaintProperty(fid(k), "raster-opacity-transition", { duration: 300, delay: 0 });
    map.setPaintProperty(fid(k), "raster-opacity", 1);
  }
  for (const j of frames.keys()) {
    if (j === k || !map.getLayer(fid(j))) continue;
    map.setPaintProperty(fid(j), "raster-opacity-transition", { duration: 0, delay: 350 });
    map.setPaintProperty(fid(j), "raster-opacity", 0);
  }
}
function fail(e) {
  console.warn(e);
  if (Date.now() - failed > 10000) toastErr("תמונות הלוויין של הרבעון לא נטענו. השירות לא זמין כרגע, נסו שוב מאוחר יותר.");
  failed = Date.now();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// wait until frame k is loaded; false when this run was replaced (pause, another date, base change)
// A frame whose mosaic could not be set up (the service failed) is asked for again after
// a pause that doubles each time, from 1 s up to 30 s, not every 120 ms (docs/perf-audit.md #19).
const retry = new Map();     // frame key -> { at: next try (ms), wait: ms }
async function waitFor(k, r) {
  const t0 = Date.now();
  for (;;) {
    if (r !== run || !o.active()) return false;
    const rt = retry.get(k);
    if (!frames.has(k) && (!rt || Date.now() >= rt.at)) addFrame(k).then(() => retry.delete(k), (e) => {
      const wait = Math.min(30000, rt ? rt.wait * 2 : 1000);
      retry.set(k, { at: Date.now() + wait, wait });
      fail(e);
    });
    if (ready(k)) { $("tl-load").textContent = ""; return true; }
    if (Date.now() - t0 > 500) $("tl-load").textContent = rec ? "טוען (ההקלטה ממתינה)..." : "טוען...";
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
  if (await waitFor(key("q", q), r)) {
    show(key("q", q));
    // the old quarter goes once the new one has faded in over it
    const keep = shown;
    setTimeout(() => { if (r === run && shown === keep) dropFrames(new Set([keep])); }, 500);
  }
}
function seq() {
  if (unit === "y") return o.years.filter((y) => y >= Math.min(ya, yb) && y <= Math.max(ya, yb)).map((y) => key("y", y));
  const a = Math.min(qa, qb), b = Math.max(qa, qb);
  return Array.from({ length: b - a + 1 }, (_, i) => key("q", a + i));
}
const current = () => (unit === "y" ? key("y", o.getYear()) : key("q", qk));

const now = (k) => { $("tl-now").textContent = label(k); };
// Play the range in a loop; with `recording`, from its first frame, once round, into a video.
// A frame stays its time; if the next is not loaded by then, it waits (and the recording
// pauses meanwhile, so the video has no waits).
async function play(recording) {
  const r = ++run, s = seq();
  if (s.length < 2) { toast("בחרו טווח של שני תאריכים לפחות"); return; }
  playing = true; open = true; ui();
  // satellite layers from the layers panel lie over the base map and would hide every frame
  const hid = hidePhotos();
  if (hid) toast(`כיביתי את ${hid} משכבות המידע, כי היא מכסה את מפת הרקע ומסתירה את ההנפשה.`);
  // quarters exist only from zoom 9: zoomed out, every quarter would show the same yearly mosaic
  if (unit === "q" && map.getZoom() < 9) map.easeTo({ zoom: 10, duration: 800 });
  let cur = recording || !s.includes(current()) ? s[0] : current();
  now(cur);
  if (!frames.has(cur) || shown !== cur) {
    if (!(await waitFor(cur, r))) return;
    show(cur);
  }
  sliders(cur);
  if (recording && !(await startRec(r))) return;
  let shownFor = 0;
  while (r === run) {
    const i = s.indexOf(cur), next = s[(i + 1) % s.length];
    // load a few frames ahead; a short loop keeps every frame, a long one only these
    const ahead = new Set([cur]);
    for (let j = 1; j <= Math.min(5, s.length - 1); j++) ahead.add(s[(i + j) % s.length]);
    for (const j of ahead) addFrame(j).catch(fail);
    await sleep(SPEED[speed] * 1000);
    // a long round keeps only these; the frame before goes only now, long after the new one
    // covered it (dropping it at the switch let the base show through for a moment)
    if (s.length > 8) dropFrames(ahead);
    if (r !== run) return;
    if (rec && ++shownFor >= s.length) { stopRec(true); return; }
    if (!ready(next)) {
      recPause(true);
      if (!(await waitFor(next, r))) return;
      recPause(false);
    }
    cur = next; show(cur);
    if (unit === "q") qk = +cur.slice(1);
    sliders(cur); now(cur);
    touch();
  }
}
// pause on the frame shown: years go back to main's own layer, a quarter keeps its frame
function pause() {
  if (rec) return stopRec(false);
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

// ---------- video ----------
// As in flight.js: the map is copied, on every render, into a second canvas with the credits
// (and the date, if asked) drawn on it, and that canvas is recorded. A timer asks for renders,
// since a still map would otherwise give the video no frames.
async function startRec(r) {
  if (!window.MediaRecorder) { toast("הדפדפן הזה לא תומך בהקלטת וידאו", { type: "error" }); pause(); return false; }
  const src = map.getCanvas();
  const cv = document.createElement("canvas");
  cv.width = src.width - (src.width % 2); cv.height = src.height - (src.height % 2);
  const g = cv.getContext("2d");
  const dpr = devicePixelRatio || 1;
  const withDate = $("tl-rec-date").checked;
  const draw = () => {
    g.drawImage(src, 0, 0, cv.width, cv.height);
    const credit = [...document.querySelectorAll(".maplibregl-ctrl-attrib-inner")].map((e) => e.textContent).join(" ").replace(/\s+/g, " ").trim();
    g.direction = "rtl"; g.textAlign = "right";
    const fs = Math.round(11 * dpr);
    g.font = `${fs}px system-ui, sans-serif`;
    const text = "טופו ישראל · " + credit;
    const w = Math.min(cv.width - 8 * dpr, g.measureText(text).width + 12 * dpr);
    g.fillStyle = "rgba(255,255,255,.75)";
    g.fillRect(cv.width - w - 4 * dpr, cv.height - fs - 10 * dpr, w, fs + 8 * dpr);
    g.fillStyle = "#1d2420";
    g.fillText(text, cv.width - 10 * dpr, cv.height - 9 * dpr, w - 12 * dpr);
    if (withDate && shown) {
      const big = Math.round(Math.max(22, Math.min(40, cv.width / dpr / 28)) * dpr);
      g.font = `700 ${big}px system-ui, sans-serif`;
      const t = label(shown), tw = g.measureText(t).width, pad = big * 0.5;
      const x = cv.width - 16 * dpr, y = 16 * dpr;
      g.fillStyle = "rgba(255,255,255,.88)";
      g.beginPath(); g.roundRect(x - tw - 2 * pad, y, tw + 2 * pad, big + pad, big * 0.35); g.fill();
      g.fillStyle = "#1d2420";
      g.fillText(t, x - pad, y + big * 0.98);
    }
  };
  const types = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"];
  const type = types.find((t) => MediaRecorder.isTypeSupported(t)) || "";
  const mr = new MediaRecorder(cv.captureStream(30), { mimeType: type, videoBitsPerSecond: 12e6 });
  const chunks = [], s = seq(), name = `topo-il-sentinel-${label(s[0])}-${label(s[s.length - 1])}`.replace(/[^\w֐-׿-]+/g, "-");
  mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  mr.onstop = () => {
    if (!mr.keep) return;
    if (!chunks.length) return toast("ההקלטה נכשלה, לא נקלטו תמונות", { type: "error" });
    const blob = new Blob(chunks, { type: mr.mimeType || "video/webm" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name + "." + (blob.type.includes("mp4") ? "mp4" : "webm");
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast("הסרטון הורד", { type: "success" });
  };
  mr.onerror = () => { toast("ההקלטה נכשלה", { type: "error" }); stopRec(false); };
  rec = { mr, draw, tick: setInterval(() => map.triggerRepaint(), 33) };
  map.on("render", draw);
  ui();
  // load the first frames (a short round: all of it) before rolling, so the video starts smooth
  for (const k of s.slice(0, Math.min(s.length, 8))) {
    addFrame(k).catch(fail);
    if (!(await waitFor(k, r)) || !rec || rec.mr !== mr) return false;
  }
  // let the first frame finish drawing, but never wait for "idle" alone
  await Promise.race([new Promise((res) => map.once("idle", res)), sleep(4000)]);
  if (r !== run || !rec || rec.mr !== mr) return false;
  draw(); mr.start(500);
  toast("מקליט סבב אחד. הסרטון יורד בסופו.", { type: "loading" });
  return true;
}
function recPause(on) {
  if (!rec) return;
  if (on && rec.mr.state === "recording") rec.mr.pause();
  if (!on && rec.mr.state === "paused") rec.mr.resume();
}
// done: true at the end of the round (the video downloads), false when stopped by hand
function stopRec(done) {
  if (!rec) return;
  const { mr, draw, tick } = rec;
  rec = null;
  clearInterval(tick);
  map.off("render", draw);
  mr.keep = done;
  if (mr.state !== "inactive") mr.stop();
  if (!done) toast("ההקלטה בוטלה");
  pause();
}
function reset() {   // leave quarters or the base map: no frames at all
  if (rec) stopRec(false);
  playing = false; run++; gen++; shown = null;
  retry.clear();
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
  $("tl-bar").hidden = !(act && open);
  $("tl-bar-play").textContent = playing ? "⏸" : "▶";
  $("tl-bar-play").title = $("tl-bar-play").ariaLabel = playing ? "עצירה" : "הפעלה";
  $("tl-rec").classList.toggle("on", !!rec);
  $("tl-rec").textContent = rec ? "⏹ עצירת ההקלטה" : "⏺ הקלטה";
  if (open && !playing) now(current());
  zoomNote();
}
// Say in the floating window when what is shown cannot change from frame to frame.
function hint() {
  const z = map.getZoom();
  let t = "", go = null;
  if (unit === "q" && z < 9) { t = "רבעונים נראים רק מזום 9 ומעלה. עכשיו כל הרבעונים מציגים את אותו פסיפס שנתי."; go = 10; }
  else if (unit === "y" && z < 10) { t = "מרחוק כמעט לא רואים הבדל בין השנים. קרבו לאזור שהשתנה, למשל שכונה חדשה או שדות."; go = 12; }
  $("tl-hint").hidden = !t;
  $("tl-hint-t").textContent = t;
  $("tl-hint-go").onclick = () => map.easeTo({ zoom: go, duration: 800 });
}
function zoomNote() {
  hint();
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
  $("tl-bar-play").onclick = () => (playing ? pause() : play());
  $("tl-rec").onclick = () => (rec ? stopRec(false) : play(true));
  $("tl-bar-x").onclick = () => { pause(); open = false; ui(); };
  map.on("sourcedata", (e) => { if (e.tile && e.sourceId.startsWith("x-tl-")) { const f = frames.get(e.sourceId.slice(5)); if (f) f.seen = true; } });
  // only while the time-lapse base shows: a flight's jumpTo ends a zoom on every frame,
  // and this rewrites the panel text (ui() brings it up to date when the base comes on)
  map.on("zoomend", () => o.active() && zoomNote());
  fillRange();
  ui();
}
/** main.js calls this whenever the base map changes */
export function onBase() {
  if (!o) return;
  if (!o.active()) { open = false; if (frames.size || playing) reset(); }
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
