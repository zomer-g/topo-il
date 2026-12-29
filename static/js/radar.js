// Rain radar of the Israel Meteorological Service (IMS): a frame every 5 minutes, about
// 2 hours back, as one MapLibre image source draped on the terrain. Layers panel
// "מכ"ם גשם" (#ly-rr), link key "rr". Never in an embed (IMS has no terms for reuse).
//
// The server (server/radar.py) reads IMS's frame list and the PNG frames, which IMS serves
// without CORS: /api/radar/frames gives the keys (yyyymmddHHMM, Israel time) with their
// unix time, the image's corners and the mm/h colour bar; /radar/<key>.png is a frame.
// A player (#rr-bar) shows the time of the frame on screen, plays the frames in a loop,
// and greys the time when the newest frame is old. In explore, a click reads the colour
// under it back into mm/h (#rr-card).
//
// Link: rr=on:1 (newest frame), rr=k:<key> (a frame held on screen, while it is still in the
// list), pl:1 (playing).
import { $ } from "./util.js";
import { touch } from "./state.js";
import { addLayerIds } from "./layerpanel.js";

const SRC = "x-rr";
const STEP_MS = 450, HOLD_MS = 1600;   // per frame while playing; the newest stays longer
const LIST_EVERY = 150 * 1000;
const STALE_S = 30 * 60;               // newest frame older than this: grey time, note (IMS lags ~10 min)
const CREDIT = 'מכ"ם: <a href="https://ims.gov.il/he/RadarSatellite" target="_blank" rel="noopener">השירות המטאורולוגי</a>';

let map, beforeId, on = false, data = null, idx = -1, pinned = false, playing = false;
let playTimer = null, listTimer = null, barOpen = true, loaded = new Map(), gen = 0;

const hm = new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit", hour12: false });
const time = (u) => hm.format(new Date(u * 1000));
const ago = (u) => {
  const m = Math.max(0, Math.round((Date.now() / 1000 - u) / 60));
  return m < 1 ? "עכשיו" : m < 60 ? `לפני ${m} דק'` : `לפני ${Math.floor(m / 60)} שע' ו-${m % 60} דק'`;
};
const url = (k) => `/radar/${k}.png`;
const frames = () => (data && data.f) || [];

function coords() {
  const [w, s, e, n] = data.b;
  return [[w, n], [e, n], [e, s], [w, s]];
}

// ---------- the map layer ----------
function show(i) {
  const f = frames();
  if (!f.length) return;
  idx = Math.max(0, Math.min(f.length - 1, i));
  const src = map.getSource(SRC);
  if (src) src.updateImage({ url: url(f[idx][0]), coordinates: coords() });
  else {
    const before = map.getLayer(beforeId) ? beforeId : undefined;
    map.addSource(SRC, { type: "image", url: url(f[idx][0]), coordinates: coords() });
    map.addLayer({ id: SRC, type: "raster", source: SRC,
      paint: { "raster-opacity": 0.75, "raster-fade-duration": 0, "raster-resampling": "linear" } }, before);
    // an image source takes no attribution: the credit rides on an empty GeoJSON source
    map.addSource(SRC + "-c", { type: "geojson", data: { type: "FeatureCollection", features: [] }, attribution: CREDIT });
    map.addLayer({ id: SRC + "-c", type: "circle", source: SRC + "-c" });   // on top: a circle among the areas would cost a pass (UNDER_LABELS)
  }
  barDraw();
}
function remove() {
  for (const id of [SRC, SRC + "-c"]) {
    if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(id)) map.removeSource(id);
  }
}

// every frame into the browser's cache (and decoded), so playing never waits on the network
function img(k) {
  if (!loaded.has(k)) {
    const im = new Image();
    im.src = url(k);
    loaded.set(k, im.decode().then(() => im, () => null));
  }
  return loaded.get(k);
}
const preload = () => Promise.all(frames().map((f) => img(f[0])));

// ---------- the frame list ----------
async function load(first) {
  const g = gen;
  try {
    const r = await fetch("/api/radar/frames");
    if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    if (g !== gen || !on) return;
    const key = idx >= 0 && frames()[idx] ? frames()[idx][0] : null;
    data = d;
    const f = frames();
    for (const k of [...loaded.keys()]) if (!f.some((x) => x[0] === k)) loaded.delete(k);
    legend();
    if (!f.length) { remove(); barDraw(); info(); return; }
    // keep the frame on screen unless it was the newest (then follow), or it left the list
    let i = key ? f.findIndex((x) => x[0] === key) : -1;
    if (i < 0 || (!pinned && !playing)) i = f.length - 1;
    if (first || i !== idx || !map.getSource(SRC)) show(i); else barDraw();
    if (playing) preload();
  } catch (e) {
    console.warn("radar", e);
    if (first) data = data || { f: [], err: 1 };
    barDraw();
  }
  info();
}

// ---------- playing ----------
function stop() { clearTimeout(playTimer); playTimer = null; }
async function play(yes) {
  stop();
  playing = yes;
  barDraw();
  if (!yes) { touch(); return; }
  const g = gen;
  $("rr-load").textContent = "טוען את התמונות...";
  await preload();
  if (g !== gen || !playing) return;
  $("rr-load").textContent = "";
  const tick = () => {
    if (!playing || !on) return;
    const f = frames();
    show(idx >= f.length - 1 ? 0 : idx + 1);
    playTimer = setTimeout(tick, idx === f.length - 1 ? HOLD_MS : STEP_MS);
  };
  if (idx >= frames().length - 1) show(0);
  playTimer = setTimeout(tick, STEP_MS);
  touch();
}

// ---------- panel, player and legend ----------
function stale() {
  const f = frames();
  return !f.length || Date.now() / 1000 - f[f.length - 1][1] > STALE_S;
}
function info() {
  const el = $("rr-info");
  const f = frames();
  if (!on) { el.hidden = true; return; }
  el.hidden = false;
  if (!data) el.textContent = "טוען את רשימת התמונות...";
  else if (!f.length) el.textContent = data.on === 0 ? 'המכ"ם של השירות המטאורולוגי לא פעיל כרגע.'
    : 'אין כרגע תמונות מכ"ם. ננסה שוב בעוד כמה דקות.';
  else el.textContent = `${f.length} תמונות, כל 5 דקות, מ-${time(f[0][1])} עד ${time(f[f.length - 1][1])}. האחרונה ${ago(f[f.length - 1][1])}.`;
  $("rr-open").hidden = barOpen || !f.length;
}
function barDraw() {
  const bar = $("rr-bar");
  const f = frames();
  bar.hidden = !on || !barOpen || !data;
  if (bar.hidden) return;
  const cur = f[idx];
  const old = stale();
  bar.classList.toggle("stale", old);
  $("rr-now").textContent = cur ? time(cur[1]) : "--:--";
  $("rr-ago").textContent = cur ? ago(cur[1]) : "";
  $("rr-note").hidden = !old;
  $("rr-note").textContent = !f.length ? (data.on === 0 ? 'המכ"ם לא פעיל כרגע.' : 'אין תמונות מכ"ם כרגע.')
    : `התמונה האחרונה מ-${time(f[f.length - 1][1])}, ${ago(f[f.length - 1][1])}. ייתכן שהמכ"ם לא מעדכן.`;
  const r = $("rr-range");
  r.max = Math.max(0, f.length - 1);
  r.value = Math.max(0, idx);
  r.disabled = f.length < 2;
  const pb = $("rr-play");
  pb.textContent = playing ? "❚❚" : "▶";
  pb.title = playing ? "השהיה" : "הפעלה";
  pb.setAttribute("aria-label", pb.title);
  pb.disabled = f.length < 2;
  $("rr-last").hidden = !cur || idx === f.length - 1;
}
function legend() {
  const bar = ((data && data.c) || []).slice().sort((a, b) => a[0] - b[0]);
  const show = new Set([0.1, 1.2, 6, 24, 100]);
  $("rr-legend").innerHTML = bar.map(([m, c]) =>
    `<span style="background:${c}">${show.has(m) ? `<i>${m}</i>` : ""}</span>`).join("");
}

function set(yes) {
  if (yes === on) return;
  on = yes;
  gen++;
  $("ly-rr").checked = on;
  $("ly-rr-opts").hidden = !on;
  clearInterval(listTimer);
  stop();
  if (!on) {
    playing = false; pinned = false; idx = -1; data = null; loaded.clear();
    remove(); hide(); barDraw(); info();
    return;
  }
  barOpen = true;
  info();
  load(true);
  listTimer = setInterval(() => { if (!document.hidden) load(false); }, LIST_EVERY);
}

// ---------- explore click: the colour under the point back into mm/h ----------
const canvas = document.createElement("canvas");
const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
function rgb(hex) { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
function mmh([r, g, b]) {
  // the frames blend the colour bar smoothly, so find the closest point between two
  // neighbouring classes and take the value between them on a log scale
  const bar = data.c.slice().sort((a, b) => a[0] - b[0]).map(([m, c]) => [m, rgb(c)]);
  let best = null;
  for (let i = 0; i < bar.length - 1; i++) {
    const [m0, a] = bar[i], [m1, c] = bar[i + 1];
    const d = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const len = d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1;
    const t = Math.max(0, Math.min(1, ((r - a[0]) * d[0] + (g - a[1]) * d[1] + (b - a[2]) * d[2]) / len));
    const e = (r - a[0] - t * d[0]) ** 2 + (g - a[1] - t * d[1]) ** 2 + (b - a[2] - t * d[2]) ** 2;
    if (!best || e < best.e) best = { e, v: Math.exp(Math.log(m0) + t * (Math.log(m1) - Math.log(m0))) };
  }
  return best && best.v;
}
async function sample(lngLat) {
  const cur = frames()[idx];
  if (!cur) return null;
  const [w, s, e, n] = data.b;
  if (lngLat.lng < w || lngLat.lng > e || lngLat.lat < s || lngLat.lat > n) return { out: 1, t: cur[1] };
  const im = await img(cur[0]);
  if (!im) return null;
  const x = Math.floor(((lngLat.lng - w) / (e - w)) * im.naturalWidth);
  const y = Math.floor(((mercY(n) - mercY(lngLat.lat)) / (mercY(n) - mercY(s))) * im.naturalHeight);
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.clearRect(0, 0, 1, 1);
  ctx.drawImage(im, x, y, 1, 1, 0, 0, 1, 1);
  const p = ctx.getImageData(0, 0, 1, 1).data;
  return { t: cur[1], v: p[3] < 32 ? 0 : mmh([p[0], p[1], p[2]]) };
}
export function hide() { const c = $("rr-card"); if (c) c.hidden = true; }
/** In explore, a click adds the rain at that point to the explore panel. */
export async function onMapClick(e) {
  if (!on || !data || !frames().length) { hide(); return false; }
  const g = gen, at = e.lngLat;
  const r = await sample(at).catch(() => null);
  if (g !== gen || !r) { hide(); return false; }
  const v = r.v;
  const txt = r.out ? 'הנקודה מחוץ לתחום המכ"ם.'
    : !v ? "אין גשם בנקודה הזו."
    : `כ-${v < 1 ? v.toFixed(1) : Math.round(v)} מ"מ לשעה`;
  $("rr-card").innerHTML = `<div dir="rtl"><b>מכ"ם גשם, ${time(r.t)}</b><div class="rr-v">${txt}</div>`
    + `<p class="fine">לפי צבע התמונה של השירות המטאורולוגי, בקירוב. המכ"ם מודד בגובה, ולא תמיד זה מה שמגיע לקרקע.</p></div>`;
  $("rr-card").hidden = false;
  return true;
}

// ---------- link state ----------
export function getState() {
  if (!on) return null;
  const f = frames(), o = {};
  if (pinned && f[idx] && idx !== f.length - 1) o.k = f[idx][0];
  if (playing) o.pl = 1;
  return Object.keys(o).length ? o : { on: 1 };
}
export async function setState(s) {
  if (!$("ly-rr")) return;
  set(true);
  // wait for the list, then pick the frame of the link if it is still there
  for (let i = 0; i < 40 && !data; i++) await new Promise((r) => setTimeout(r, 100));
  const f = frames();
  if (s.k != null) {
    const i = f.findIndex((x) => x[0] === String(s.k));
    if (i >= 0) { pinned = true; show(i); }
  }
  if (s.pl === 1 && f.length > 1) play(true);
}

export function init(m, opts = {}) {
  map = m;
  beforeId = opts.beforeId;
  addLayerIds("ly-rr", [SRC]);
  $("ly-rr").onchange = (e) => { set(e.target.checked); touch(); };
  $("rr-play").onclick = () => {
    if (playing) { play(false); pinned = idx !== frames().length - 1; touch(); }
    else { pinned = false; play(true); }
  };
  $("rr-range").oninput = (e) => {
    const i = +e.target.value;     // before play(false), which redraws the slider
    play(false);
    pinned = i !== frames().length - 1;
    preload();
    show(i);
  };
  $("rr-last").onclick = () => { play(false); pinned = false; show(frames().length - 1); touch(); };
  $("rr-bar-x").onclick = () => { barOpen = false; play(false); barDraw(); info(); };
  $("rr-open").onclick = () => { barOpen = true; barDraw(); info(); };
  // a tab that comes back after a while: fetch the list at once
  document.addEventListener("visibilitychange", () => { if (!document.hidden && on) load(false); });
}
