// Aircraft layer ("זמן אמת" in the layers panel): the aircraft over Israel now, from the adsb.lol network (ODbL).
// The browser asks our server (/api/aircraft, server/aircraft.py), never adsb.lol: one
// upstream call serves everyone, within adsb.lol's daily quota. Updates may be minutes
// apart, so between them every aircraft moves by its own speed, course and climb rate
// (dead reckoning), and a new report eases it to the reported place over 2 s.
// On the map: a plane icon per aircraft, turned to its course and coloured by altitude,
// the callsign beside it from z7.5; in 3D (terrain on and the map tilted) a plane shape
// floats at its altitude (fill-extrusion) over a thin stalk, and the icon on the ground
// becomes its shadow. A click picks one: card in the panel, the trail of its last
// 20 minutes (kept by our server). Polls only while the layer is on and the tab shows.
// "זמן אחר" replays the snapshots the server records (one every few minutes, kept an
// hour per file): pick a date and time (Israel time), scrub the day, play at x1 to x300;
// between two snapshots an aircraft moves on the straight line between its two places.
// Two faces (Guy, 2026-12-19): the layer "מטוסים עכשיו" (main.js LAYER_MODS, key `air`) shows
// the live aircraft only, with its display settings and the click card in explore; the tool
// "מעקב טיסות" (a map mode, key `flt`, export `tool`) holds the search, "זמן אחר" with its
// player, a picked aircraft's day and the camera follow. Either one draws the aircraft; the
// tool also when the layer is off. The card moves into the tool's panel while it runs.
// In the tool, a picked aircraft also gets its whole recorded path of that (Israel) day from the server
// (/api/aircraft/track), drawn thin under the trail with its start and end times, and its
// appearances that day listed in the card (a click moves the replay there); "המצלמה עוקבת"
// keeps it in the middle of the map. The search box finds an aircraft by callsign,
// registration or ICAO address in every hour recorded over the last 7 days (the server's
// /api/aircraft/find), and a pick moves the replay to where it was seen (docs/flights-tool-ux.md).
// Link key `air` (the layer): s selected hex, l=0 labels off, g=0 aircraft on the ground
// hidden, tr=0 trail off. Key `flt` (the tool): s selected hex, f=0 whole day's path off,
// fo=1 camera follows; replay: w the time shown (minutes since 1970, UTC), p=1 playing,
// x speed. Old `air=` links with w, p, x, f or fo open the tool.
import { $, emptyFC } from "./util.js";
import { touch } from "./state.js";
import { define } from "./numedit.js";

const SRC = "x-air", SRC3 = "x-air-3d", SRCT = "x-air-trail", SRCF = "x-air-full", SRCM = "x-air-ends";
const L_ICON = "x-air-icon", L_SEL = "x-air-sel", L_3D = "x-air-3d", L_STALK = "x-air-stalk", L_TRAIL = "x-air-trail";
const L_FULL = "x-air-full", L_END = "x-air-end", L_ENDT = "x-air-endt";
const ATTR = '<a href="https://adsb.lol" target="_blank" rel="noopener">adsb.lol</a> (ODbL)';
const FT = 0.3048, KT = 1.852;
// Seconds an aircraft is moved on by its last speed and course before it stops and fades. Measured on two days
// of recordings (2026-12-29): within a minute the guess is right to a few hundred metres; at 1 to 4 minutes one in
// ten is 10 to 50 km off for aircraft that climb, land, turn or circle (an air force plane that turned back over
// Samaria was drawn deep in Jordan), and only civil aircraft in level cruise stay close.
const MAX_DR = 60, CRUISE_DR = 240;
const drMax = (r) => (!r[16] && r[4] >= 25000 && Math.abs(r[8] || 0) < 500 ? CRUISE_DR : MAX_DR);
const EASE = 2000;           // ms to ease a correction after a new report
const FRAME = 200;           // ms between redraws of the moving aircraft
// altitude bands (feet): colour of the icon, the 3D plane and the legend
const BANDS = [[2000, "#d9480f"], [5000, "#f08c00"], [10000, "#d6b100"], [20000, "#2f9e44"],
  [30000, "#1c7ed6"], [40000, "#5f3dc4"], [Infinity, "#ae3ec9"]];
const GROUND = "#868e96";
const CAT = { A1: "מטוס קל (עד 7 טון)", A2: "מטוס קטן (7 עד 34 טון)", A3: "מטוס גדול (34 עד 136 טון)",
  A4: "מטוס גדול עם מערבולת חזקה", A5: "מטוס כבד (מעל 136 טון)", A6: "ביצועים גבוהים", A7: "מסוק",
  B1: "דאון", B2: "כדור פורח", B3: "צניחה", B4: "רחפן אולטרה-לייט", B6: "כלי טיס בלתי מאויש", B7: "חללית",
  C1: "רכב חירום על הקרקע", C2: "רכב שירות על הקרקע", C3: "מכשול קבוע" };
const SQK = { 7500: "חטיפה", 7600: "תקלת קשר", 7700: "מצב חירום" };
const DIRS = ["צפון", "צפון-מזרח", "מזרח", "דרום-מזרח", "דרום", "דרום-מערב", "מערב", "צפון-מערב"];

let map, opts = {}, active = false, layerOn = false, toolOn = false, timer = null, frameT = null, pollAbort = null;
let snap = null;               // last answer: { t, a, next, err }
const ac = new Map();          // hex -> { r (row), t0 (ms of the position), corr: {dx, dy, t} }
let sel = null, selTrail = [];
let labels = true, ground = true, trailOn = true, linkSel = null, linkCamera = false;
let lastList = 0, was3d = null;
let fullOn = true, follow = false, full = null, fullFor = "", fullT = 0, fullAbort = null;   // full: /api/aircraft/track answer
let query = "", autoPicked = "", showLegs = false;   // showLegs: bring the day's appearances into view once they arrive
let fitOnTrack = false, notNow = null;   // a search pick: fit its day's path once it arrives; notNow {hex, t}: picked live but not in the air
let cur = [], curBy = new Map();   // what is drawn now: [{ hex, r, lon, lat, alt, trk, dt, ts }]
// replay of the recorded history
let past = false, playT = 0, playing = false, speed = 60, lastTick = 0, histFirst = null, histRec = 360;
const chunks = new Map();          // hour start (ms) -> snapshots [[t, rows]] or "loading"
let tracks = new Map();            // hex -> [{ t, lon, lat, alt, r }] over the loaded hours
const HOUR = 3600000, GAP_MAX = 20 * 60000;
const SPEEDS = [1, 10, 60, 300];

const band = (ft) => { for (let i = 0; i < BANDS.length; i++) if (ft < BANDS[i][0]) return i; return BANDS.length - 1; };
const altFt = (r) => (r[14] ? 0 : r[4] != null ? r[4] : r[5]);
const nf = (n, d = 0) => Number(n).toLocaleString("he-IL", { maximumFractionDigits: d });
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ago = (s) => (s < 60 ? `לפני ${Math.round(s)} שניות` : `לפני ${Math.round(s / 60)} דק'`);

// ---------- icons (drawn in code: one image per shape and colour) ----------
const PLANE = new Path2D("M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z");
function heli(ctx) {
  ctx.beginPath(); ctx.ellipse(12, 12, 3.2, 5, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillRect(11.3, 15, 1.4, 7); ctx.strokeRect(11.3, 15, 1.4, 7);
  ctx.save(); ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(3, 6); ctx.lineTo(21, 18); ctx.moveTo(21, 6); ctx.lineTo(3, 18); ctx.stroke(); ctx.restore();
}
function makeIcon(shape, color) {
  const px = 2, S = 24, c = document.createElement("canvas");
  c.width = c.height = S * px;
  const ctx = c.getContext("2d");
  ctx.scale(px, px);
  ctx.fillStyle = color; ctx.strokeStyle = "rgba(20,20,30,.9)"; ctx.lineWidth = 1.1; ctx.lineJoin = "round";
  if (shape === "h") { ctx.strokeStyle = color; heli(ctx); }
  else if (shape === "v") { ctx.beginPath(); ctx.arc(12, 12, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
  else { ctx.fill(PLANE); ctx.stroke(PLANE); }
  return { width: c.width, height: c.height, data: ctx.getImageData(0, 0, c.width, c.height).data };
}
function addIcons() {
  const cols = [GROUND, ...BANDS.map((b) => b[1])];
  for (const shape of ["p", "h", "v"]) cols.forEach((col, i) => {
    const id = `air-${shape}-${i}`;
    if (!map.hasImage(id)) map.addImage(id, makeIcon(shape, col), { pixelRatio: 2 });
  });
}
const shapeOf = (cat) => (cat === "A7" ? "h" : cat && cat[0] === "C" ? "v" : "p");
const sizeOf = (cat) => ({ A1: 0.7, B1: 0.7, B4: 0.65, B6: 0.6, A2: 0.85, A5: 1.25, A4: 1.1, A7: 0.95 }[cat] || 1);

// ---------- motion ----------
const M_LAT = 111320;
function moved(lon, lat, trackDeg, metres) {
  const a = trackDeg * Math.PI / 180;
  return [lon + metres * Math.sin(a) / (M_LAT * Math.cos(lat * Math.PI / 180)), lat + metres * Math.cos(a) / M_LAT];
}
/** Where an aircraft is now by its last report: [lon, lat, altFt, secondsSinceReport, stopped: too long to guess on]. */
function predict(o, now) {
  const r = o.r, dt = Math.max(0, (now - o.t0) / 1000), max = drMax(r), d = Math.min(dt, max);
  let lon = r[2], lat = r[3];
  if (r[6] && r[7] != null && !r[14]) [lon, lat] = moved(lon, lat, r[7], r[6] * KT / 3.6 * d);
  let alt = altFt(r);
  if (alt != null && r[8] && !r[14]) alt = Math.max(0, alt + r[8] * Math.min(d, 60) / 60);
  if (o.corr) {
    const k = 1 - (now - o.corr.t) / EASE;
    if (k > 0) { lon += o.corr.dx * k; lat += o.corr.dy * k; } else o.corr = null;
  }
  return [lon, lat, alt, dt, dt > max];
}

function ingest(d) {
  const now = Date.now(), seen = new Set();
  for (const r of d.a) {
    const hex = r[0], t0 = Math.min(now, d.t - r[13] * 1000);
    seen.add(hex);
    const old = ac.get(hex);
    const o = { r, t0, corr: null };
    if (old) {
      const [plon, plat] = predict(old, now), [nlon, nlat] = predict(o, now);
      const dx = plon - nlon, dy = plat - nlat;
      if (Math.abs(dx) < 0.3 && Math.abs(dy) < 0.3) o.corr = { dx, dy, t: now };
    }
    ac.set(hex, o);
  }
  for (const h of [...ac.keys()]) if (!seen.has(h)) ac.delete(h);
}

// ---------- replay: the recorded snapshots ----------
async function loadChunk(h) {
  if (chunks.has(h)) return;
  chunks.set(h, "loading");
  try {
    const r = await fetch(`/api/aircraft/history?t0=${h}&t1=${h + HOUR - 1}`);
    if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    if (d.first) histFirst = d.first;
    if (d.rec) histRec = d.rec;
    chunks.set(h, d.s || []);
  } catch (e) {
    console.warn("aircraft history", e);
    chunks.delete(h);
    return;
  }
  // keep the hours around the time shown, drop the rest
  for (const k of [...chunks.keys()]) if (Math.abs(k - (playT - playT % HOUR)) > 3 * HOUR) chunks.delete(k);
  rebuildTracks();
  applyLink();
}
/** Asks for the hours that the time shown needs (the one before, its own, the next while playing). */
function needChunks() {
  const h = playT - playT % HOUR;
  for (const k of [h - HOUR, h, h + HOUR]) if (k <= Date.now()) loadChunk(k);
}
function rebuildTracks() {
  const m = new Map();
  for (const k of [...chunks.keys()].sort((a, b) => a - b)) {
    const snaps = chunks.get(k);
    if (!Array.isArray(snaps)) continue;
    for (const [t, rows] of snaps) for (const r of rows) {
      const ts = t - r[13] * 1000;
      let a = m.get(r[0]);
      if (!a) m.set(r[0], (a = []));
      if (!a.length || a[a.length - 1].t < ts) a.push({ t: ts, lon: r[2], lat: r[3], alt: altFt(r), r });
    }
  }
  tracks = m;
}
function bearing(a, b) {
  const y = (b.lon - a.lon) * Math.cos(a.lat * Math.PI / 180), x = b.lat - a.lat;
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
/** An aircraft's place at time t from its recorded samples, or null when it was not seen then. */
function at(samples, t) {
  let lo = 0, hi = samples.length - 1;
  if (t < samples[0].t - 60000 || hi < 0) return null;
  if (t <= samples[0].t) { const s = samples[0]; return { r: s.r, lon: s.lon, lat: s.lat, alt: s.alt, trk: s.r[7] || 0, ts: s.t }; }
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (samples[mid].t <= t) lo = mid; else hi = mid - 1; }
  const a = samples[lo], b = samples[lo + 1];
  if (b && b.t - a.t <= GAP_MAX) {
    const f = (t - a.t) / (b.t - a.t);
    const far = Math.abs(b.lat - a.lat) + Math.abs(b.lon - a.lon) > 0.003;
    return { r: a.r, lon: a.lon + (b.lon - a.lon) * f, lat: a.lat + (b.lat - a.lat) * f,
      alt: a.alt == null || b.alt == null ? a.alt : a.alt + (b.alt - a.alt) * f,
      trk: far && !a.r[14] ? bearing(a, b) : a.r[7] || 0, ts: a.t };
  }
  // after its last sample: on by its speed and course for a little while, then gone
  if (t - a.t > Math.min(GAP_MAX, histRec * 1500)) return null;
  const [lon, lat, alt, , held] = predict({ r: a.r, t0: a.t, corr: null }, t);
  return { r: a.r, lon, lat, alt, trk: a.r[7] || 0, ts: a.t, est: true, held };
}

/** What to draw at time `now` (live: by the last reports; replay: from the recorded samples). */
function view(now) {
  const out = [];
  if (past) {
    for (const [hex, samples] of tracks) {
      const p = at(samples, now);
      if (p && (ground || !p.r[14])) out.push({ hex, ...p, dt: (now - p.ts) / 1000 });
    }
  } else {
    for (const [hex, o] of ac) {
      if (!ground && o.r[14]) continue;
      const [lon, lat, alt, dt, held] = predict(o, now);
      out.push({ hex, r: o.r, lon, lat, alt, trk: o.r[7] || 0, dt, ts: o.t0, est: true, held });
    }
  }
  return out;
}

// ---------- drawing ----------
function features() {
  const pts = [], solids = [], stalks = [];
  const is3d = !!map.getTerrain() && map.getPitch() > 15;
  const mpp = 40075016 * Math.cos(map.getCenter().lat * Math.PI / 180) / (512 * 2 ** map.getZoom());
  for (const { hex, r, lon, lat, alt, trk, held } of cur) {
    const ft = alt == null ? 0 : alt, b = r[14] ? 0 : band(ft) + 1;
    const props = { h: hex, i: `air-${shapeOf(r[12])}-${b}`, s: sizeOf(r[12]), tr: trk,
      cs: r[1] || r[10] || hex.toUpperCase(), fl: r[14] ? "קרקע" : alt == null ? "" : String(Math.round(ft / 100)).padStart(3, "0"),
      old: held && !r[14] ? 1 : 0, sel: hex === sel ? 1 : 0, c: b ? BANDS[b - 1][1] : GROUND, alt: ft };
    pts.push({ type: "Feature", geometry: { type: "Point", coordinates: [lon, lat] }, properties: props });
    if (is3d && !r[14] && alt != null) {
      const m = ft * FT;
      let g = 0;
      try { g = map.queryTerrainElevation([lon, lat]) || 0; } catch { g = 0; }
      const base = Math.max(40, m - g);
      const size = Math.max(70, 30 * mpp) * props.s;
      solids.push(shape3d(lon, lat, trk, size, base, Math.max(15, size * 0.06), props));
      const w = Math.max(6, 1.6 * mpp);
      stalks.push({ type: "Feature", properties: { c: props.c, top: base },
        geometry: { type: "Polygon", coordinates: [square(lon, lat, w)] } });
    }
  }
  return { pts, solids, stalks, is3d };
}
// the plane outline of the icon (24x24 units, nose up), turned and scaled to metres
const OUTLINE = [[12, 2], [13, 3.5], [13, 9], [21, 14], [21, 16], [13, 13.5], [13, 19], [15, 20.5], [15, 22], [12, 21], [9, 22], [9, 20.5], [11, 19], [11, 13.5], [3, 16], [3, 14], [11, 9], [11, 3.5]];
function shape3d(lon, lat, trackDeg, size, base, thick, props) {
  const a = trackDeg * Math.PI / 180, s = size / 24, cos = Math.cos(a), sin = Math.sin(a);
  const ring = OUTLINE.map(([x, y]) => {
    const ex = (x - 12) * s, ny = (12 - y) * s;            // east, north before turning
    const e = ex * cos + ny * sin, n = -ex * sin + ny * cos;
    return [lon + e / (M_LAT * Math.cos(lat * Math.PI / 180)), lat + n / M_LAT];
  });
  ring.push(ring[0]);
  return { type: "Feature", properties: { c: props.c, base, top: base + thick, h: props.h },
    geometry: { type: "Polygon", coordinates: [ring] } };
}
function square(lon, lat, w) {
  const dx = w / 2 / (M_LAT * Math.cos(lat * Math.PI / 180)), dy = w / 2 / M_LAT;
  return [[lon - dx, lat - dy], [lon + dx, lat - dy], [lon + dx, lat + dy], [lon - dx, lat + dy], [lon - dx, lat - dy]];
}

/** The time shown: now, or the replay clock (moved on by the speed while playing). */
function clock() {
  const real = Date.now();
  if (!past) return real;
  if (playing && lastTick) {
    playT += (real - lastTick) * speed;
    if (playT >= real - 60000) { playT = real - 60000; setPlaying(false); }
  }
  lastTick = real;
  return playT;
}
/** What the ground view draws in the sky (airsky.js). */
export const skyOn = () => active;
export const skyLabels = () => labels;
export const skyWhen = () => (past ? Date.now() : snap && snap.t);
export function skyList() {
  return cur.map(({ hex, r, lon, lat, alt, trk, held }) => ({ hex, lon, lat, ft: alt, trk, vs: r[8], ground: !!r[14], old: held && !r[14], shape: shapeOf(r[12]), size: sizeOf(r[12]),
    name: r[1] || r[10] || hex.toUpperCase(), color: r[14] ? GROUND : BANDS[band(alt == null ? 0 : alt)][1], sel: hex === sel }));
}
function draw() {
  if (!active || !map.getSource(SRC)) return;
  const now = clock();
  if (past && playing) needChunks();
  cur = view(now);
  curBy = new Map(cur.map((p) => [p.hex, p]));
  const sky = opts.sky && opts.sky();          // from the ground they are in the sky, and no icon lies on the ground
  if (sky) opts.sky(true);
  const { pts, solids, stalks, is3d } = sky ? { pts: [], solids: [], stalks: [], is3d: was3d } : features();
  map.getSource(SRC).setData({ type: "FeatureCollection", features: pts });
  map.getSource(SRC3).setData({ type: "FeatureCollection", features: solids });
  map.getSource(SRC3 + "-s").setData({ type: "FeatureCollection", features: stalks });
  if (is3d !== was3d && map.getLayer(L_ICON)) {
    was3d = is3d;
    map.setPaintProperty(L_ICON, "icon-opacity", is3d ? ["case", ["==", ["get", "old"], 1], 0.2, 0.45] : ["case", ["==", ["get", "old"], 1], 0.45, 1]);
  }
  if (sel && trailOn) drawTrail(now);
  if (sel && fullOn && toolOn) needFull(now);
  if (follow && toolOn && sel) {
    const p = curBy.get(sel);
    if (p && !userMoving) { followMoving = true; map.jumpTo({ center: [p.lon, p.lat] }); followMoving = false; }
  }
  const real = Date.now();
  if (real - lastList > 1000) { lastList = real; info(); if (sel) card(); if (past) clockShow(); }
}

function drawTrail(now) {
  const p = curBy.get(sel);
  const pts = past ? (tracks.get(sel) || []).filter((s) => s.t <= now && s.t >= now - 20 * 60000).map((s) => [s.t, s.lon, s.lat, s.alt])
    : selTrail.slice();
  // the line ends at the last report: only places that were received, never the guess after them
  if (p && !p.est) pts.push([now, p.lon, p.lat, p.alt]);
  else if (p && (!pts.length || pts[pts.length - 1][0] < p.ts - 1000)) pts.push([p.ts, p.r[2], p.r[3], p.alt]);
  const f = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], ft = b[3] == null ? 0 : b[3];
    f.push({ type: "Feature", properties: { c: BANDS[band(ft)][1] }, geometry: { type: "LineString", coordinates: [[a[1], a[2]], [b[1], b[2]]] } });
  }
  map.getSource(SRCT).setData({ type: "FeatureCollection", features: f });
}

// ---------- the whole recorded day of the picked aircraft ----------
/** Loads the day's track when the aircraft or the (Israel) day shown changes; live: again every 3 min. */
function needFull(now) {
  const d0 = dayStart(now), key = `${sel}|${d0}`;
  if (key === fullFor && (past || Date.now() - fullT < 180000)) return;
  fullFor = key; fullT = Date.now();
  loadFull(sel, d0);
}
async function loadFull(hex, d0) {
  if (fullAbort) fullAbort.abort();
  fullAbort = new AbortController();
  try {
    const r = await fetch(`/api/aircraft/track/${encodeURIComponent(hex)}?t0=${d0}&t1=${d0 + 24 * HOUR - 1}`, { signal: fullAbort.signal });
    if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    if (hex !== sel) return;
    full = d;
    drawFull();
    card();
    if (fitOnTrack && d.p.length) { fitOnTrack = false; fitFull(); }
    legsIntoView();
  } catch (e) {
    if (e.name !== "AbortError") { console.warn("aircraft track", e); fullFor = ""; fullT = Date.now(); }
  }
}
const hm = (ms) => { const p = tzParts(ms); return `${p2(p.hour)}:${p2(p.minute)}`; };
function drawFull() {
  if (!map.getSource(SRCF)) return;
  const lines = [], ends = [];
  if (full && fullOn && toolOn && full.hex === sel) {
    const P = full.p, many = full.legs.length > 1;
    full.legs.forEach(([ta, tb, ia, ib], k) => {
      for (let i = ia + 1; i <= ib; i++) {
        const a = P[i - 1], b = P[i];
        lines.push({ type: "Feature", properties: { c: b[6] ? GROUND : BANDS[band(b[3] || 0)][1] },
          geometry: { type: "LineString", coordinates: [[a[1], a[2]], [b[1], b[2]]] } });
      }
      const n = many ? ` (${k + 1})` : "";
      ends.push({ type: "Feature", properties: { k: ib > ia ? "a" : "o", t: `${ib > ia ? "התחלה" : "נקלט"} ${hm(ta)}${n}` }, geometry: { type: "Point", coordinates: [P[ia][1], P[ia][2]] } });
      if (ib > ia) ends.push({ type: "Feature", properties: { k: "b", t: `סוף ${hm(tb)}${n}` }, geometry: { type: "Point", coordinates: [P[ib][1], P[ib][2]] } });
    });
  }
  map.getSource(SRCF).setData({ type: "FeatureCollection", features: lines });
  map.getSource(SRCM).setData({ type: "FeatureCollection", features: ends });
}
function dur(ms) {
  const m = Math.round(ms / 60000);
  return m < 60 ? `${m} דק'` : `${Math.floor(m / 60)} ש' ${m % 60 ? (m % 60) + " דק'" : ""}`.trim();
}
// ---------- registry details and a photo of the picked aircraft ----------
// Details: our server (/api/aircraft/info, the Mictronics aircraft database, ODC-By; the card
// carries the licence notice of its section 4.3). Photo: the viewer's browser asks
// planespotters.net itself (its photo API terms: the photographer named next to the photo,
// the photo a plain link to its page there, images loaded straight from the URLs it returns,
// unchanged, never stored; the JSON may be kept up to 24 hours, here in memory only).
const infoCache = new Map(), photoCache = new Map();   // hex -> answer or "loading"
const PS_API = "https://api.planespotters.net/pub/photos/";
const PHOTO_TTL = 24 * HOUR;
function rowOf(hex) {
  const p = curBy.get(hex) || ac.get(hex);
  return p ? p.r : full && full.hex === hex ? full.r : null;
}
async function loadExtra(hex) {
  const r = rowOf(hex), cs = r && r[1] ? r[1] : "";
  const key = hex + "|" + cs;
  if (!infoCache.has(key)) {
    infoCache.set(key, "loading");
    fetch(`/api/aircraft/info/${encodeURIComponent(hex)}?cs=${encodeURIComponent(cs)}`)
      .then((x) => x.json()).then((d) => { infoCache.set(key, d.ready === false ? null : d); if (hex === sel) { card(); photo(hex); } })
      .catch(() => infoCache.set(key, null));
  } else photo(hex);
  while (infoCache.size > 200) infoCache.delete(infoCache.keys().next().value);
}
async function photo(hex) {
  const old = photoCache.get(hex);
  if (old === "loading" || (old && Date.now() - old.t < PHOTO_TTL)) return;
  if (hex[0] === "~") return;
  photoCache.set(hex, "loading");
  const ask = async (path) => {
    const x = await fetch(PS_API + path, { credentials: "omit" });
    if (!x.ok) throw new Error(x.status);
    const d = await x.json();
    return (d.photos || [])[0] || null;
  };
  let p = null;
  try {
    p = await ask("hex/" + encodeURIComponent(hex));
    const reg = (infoOf(hex) || {}).r || (rowOf(hex) || [])[10];
    // by registration only when it names one aircraft in the world (4X-EKA, N123AB): an air force's
    // tail number does not (the Israeli 452 brought a Greek Rafale with the same number)
    const mil = (rowOf(hex) || [])[16] || (infoOf(hex) || {}).mil;
    if (!p && reg && !mil && /^(?=.*[A-Z])([A-Z0-9]{1,2}-[A-Z0-9]{3,5}|N[1-9][0-9A-Z]{1,4}|(HL|JA)[0-9A-Z]{4})$/.test(reg)) p = await ask("reg/" + encodeURIComponent(reg));
  } catch (e) { console.warn("aircraft photo", e); }
  photoCache.set(hex, { t: Date.now(), p: okPhoto(p) });
  while (photoCache.size > 200) photoCache.delete(photoCache.keys().next().value);
  if (hex === sel) card();
}
/** Only an answer whose addresses are planespotters' own https ones is shown (and then unchanged). */
function okPhoto(p) {
  if (!p || typeof p.link !== "string" || !/^https:\/\/www\.planespotters\.net\//.test(p.link)) return null;
  const im = (p.thumbnail_large && p.thumbnail_large.src) ? p.thumbnail_large : p.thumbnail;
  if (!im || typeof im.src !== "string" || !/^https:\/\/[a-z0-9.-]+\.(plnspttrs|planespotters)\.net\//.test(im.src)) return null;
  return { src: im.src, w: im.size && im.size.width, h: im.size && im.size.height, link: p.link, by: String(p.photographer || "").slice(0, 80) };
}
function infoOf(hex) {
  for (const [k, v] of infoCache) if (k.startsWith(hex + "|") && v && v !== "loading") return v;
  return null;
}
function extraHtml() {
  if (!sel) return "";
  const r = rowOf(sel), cs = r && r[1] ? r[1] : "", d = infoCache.get(sel + "|" + cs), ph = photoCache.get(sel);
  let h = "";
  if (ph && ph !== "loading" && ph.p) {
    const p = ph.p;
    h += `<figure class="air-photo"><a href="${esc(p.link)}" target="_blank" rel="noopener">`
      + `<img src="${esc(p.src)}" alt="תמונה של כלי הטיס" loading="lazy"${p.w && p.h ? ` width="${+p.w}" height="${+p.h}"` : ""}></a>`
      + `<figcaption>צילום: <span dir="auto">${esc(p.by)}</span>, <a href="${esc(p.link)}" target="_blank" rel="noopener">Planespotters.net</a></figcaption></figure>`;
  }
  if (d && d !== "loading") {
    const rows = [];
    if (d.d) rows.push(`<dt>דגם</dt><dd dir="ltr">${esc(d.d)}</dd>`);
    if (d.r && (!r || d.r !== r[10])) rows.push(`<dt>רישום במאגר</dt><dd dir="ltr">${esc(d.r)}</dd>`);
    if (d.op && d.op.n) rows.push(`<dt>חברת תעופה</dt><dd><span dir="ltr">${esc(d.op.n)}</span>${d.op.k ? ` (<span dir="ltr">${esc(d.op.k)}</span>)` : ""}<br><span class="fine">לפי שלוש האותיות הראשונות של אות הקריאה</span></dd>`);
    if (d.mil && !(r && r[16])) rows.push(`<dt>הערה</dt><dd>כלי טיס צבאי לפי המאגר</dd>`);
    if (rows.length && d.src) {
      h += `<dl>${rows.join("")}</dl><p class="fine">מכיל מידע מ-<a href="${esc(d.src.url)}" target="_blank" rel="noopener">${esc(d.src.name)}</a>, `
        + `הזמין ברישיון <a href="${esc(d.src.licence_url)}" target="_blank" rel="noopener">ODC Attribution License</a>.</p>`;
    }
  }
  return h;
}

/** The card's list of the day's appearances (each a button that moves the replay there). */
function legsHtml() {
  if (!toolOn) return sel ? `<div class="actions"><button type="button" class="btn ghost" id="air-to-tool">מעקב אחריו והיסטוריה ›</button></div>` : "";
  if (!fullOn || !full || full.hex !== sel) return "";
  const T = past ? playT : Date.now(), dayTxt = fmtIL(full.t0).split(" ")[0];
  if (!full.legs.length) return `<h4>ביום ${dayTxt}</h4><p class="fine">אין לו הקלטות ביום הזה. חפשו אותו שוב כדי לעבור להופעה האחרונה שלו.</p>`;
  const rows = full.legs.map(([ta, tb, ia, ib], k) => {
    const on = T >= ta - 60000 && T <= tb + full.gap, n = full.legs.length > 1 ? ` (${k + 1})` : "";
    return `<button type="button" data-t="${ta}"${on ? ' class="on"' : ""}>`
      + (ib > ia ? `<b>${hm(ta)} עד ${hm(tb)}${n}</b><span>${dur(tb - ta)}, ${nf(ib - ia + 1)} דיווחים</span>`
        : `<b>${hm(ta)}${n}</b><span>דיווח אחד</span>`) + `</button>`;
  }).join("");
  const n = full.legs.length;
  return `<h4>${dayWord(full.t0 + HOUR)} (${dayTxt}): ${n === 1 ? "הופעה אחת" : `${nf(n)} הופעות`}</h4><div class="air-legs">${rows}</div>`
    + `<div class="air-legs-foot"><span class="fine">לחיצה על הופעה מעבירה אליה.</span><button type="button" class="btn ghost small" id="air-fit">כל המסלול במפה</button></div>`;
}
function goTime(t) {
  if (!past) return setPast(true, t);
  seek(t);
  const p = curBy.get(sel);
  if (p && !follow) map.easeTo({ center: [p.lon, p.lat] });
}
function fitFull() {
  if (!full || !full.p.length) return;
  let w = 180, s = 90, e = -180, n = -90;
  for (const p of full.p) { w = Math.min(w, p[1]); e = Math.max(e, p[1]); s = Math.min(s, p[2]); n = Math.max(n, p[2]); }
  if (follow) setFollow(false);
  // keep the path out from under the panel (side on computers, bottom on phones)
  const pad = { top: 60, bottom: 60, left: 60, right: 60 }, sh = document.getElementById("sheet");
  const b = sh && sh.offsetParent !== null ? sh.getBoundingClientRect() : null;
  if (b && b.width) {
    if (b.left > innerWidth / 2) pad.right += innerWidth - b.left;
    else if (b.right < innerWidth / 2) pad.left += b.right;
    else if (b.top > innerHeight / 4) pad.bottom += innerHeight - b.top;
  }
  map.fitBounds([[w, s], [e, n]], { padding: pad, maxZoom: 12 });
}

function addLayers() {
  addIcons();
  if (!map.getSource(SRC)) {
    map.addSource(SRC, { type: "geojson", data: emptyFC, attribution: ATTR });
    map.addSource(SRC3, { type: "geojson", data: emptyFC });
    map.addSource(SRC3 + "-s", { type: "geojson", data: emptyFC });
    map.addSource(SRCT, { type: "geojson", data: emptyFC });
    map.addSource(SRCF, { type: "geojson", data: emptyFC });
    map.addSource(SRCM, { type: "geojson", data: emptyFC });
  }
  if (map.getLayer(L_ICON)) return;
  map.addLayer({ id: L_FULL, type: "line", source: SRCF, layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": ["get", "c"], "line-width": 2, "line-opacity": 0.55, "line-dasharray": [2, 1.2] } });
  map.addLayer({ id: L_TRAIL, type: "line", source: SRCT, layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": ["get", "c"], "line-width": 3, "line-opacity": 0.85 } });
  map.addLayer({ id: L_STALK, type: "fill-extrusion", source: SRC3 + "-s",
    paint: { "fill-extrusion-color": ["get", "c"], "fill-extrusion-height": ["get", "top"], "fill-extrusion-base": 0, "fill-extrusion-opacity": 0.35 } });
  map.addLayer({ id: L_3D, type: "fill-extrusion", source: SRC3,
    paint: { "fill-extrusion-color": ["get", "c"], "fill-extrusion-height": ["get", "top"], "fill-extrusion-base": ["get", "base"], "fill-extrusion-opacity": 0.95 } });
  map.addLayer({ id: L_SEL, type: "circle", source: SRC, filter: ["==", ["get", "sel"], 1],
    paint: { "circle-radius": 17, "circle-color": "rgba(255,255,255,.35)", "circle-stroke-color": "#e03131", "circle-stroke-width": 2.5,
      "circle-pitch-alignment": "map" } });
  map.addLayer({ id: L_END, type: "circle", source: SRCM,
    paint: { "circle-radius": 5, "circle-color": ["match", ["get", "k"], "a", "#2f9e44", "o", "#868e96", "#e03131"], "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
  map.addLayer({ id: L_ENDT, type: "symbol", source: SRCM,
    layout: { "text-field": ["get", "t"], "text-font": ["Noto Sans Regular"], "text-size": 12, "text-offset": [0, 1], "text-anchor": "top", "text-optional": true },
    paint: { "text-color": "#1b1e2b", "text-halo-color": "#fff", "text-halo-width": 1.6 } });
  map.addLayer({ id: L_ICON, type: "symbol", source: SRC,
    layout: { "icon-image": ["get", "i"], "icon-size": ["interpolate", ["linear"], ["zoom"], 5, ["*", 0.75, ["get", "s"]], 9, ["get", "s"], 12, ["*", 1.25, ["get", "s"]]],
      "icon-rotate": ["get", "tr"], "icon-rotation-alignment": "map", "icon-pitch-alignment": "map",
      "icon-allow-overlap": true, "icon-ignore-placement": true, "symbol-sort-key": ["get", "alt"],
      "text-field": labels ? ["step", ["zoom"], "", 7.5, ["get", "cs"], 9.5, ["format", ["get", "cs"], {}, "\n", {}, ["get", "fl"], { "font-scale": 0.85 }]] : "",
      "text-font": ["Noto Sans Regular"], "text-size": 11.5, "text-offset": [1.3, 0], "text-anchor": "left", "text-optional": true },
    paint: { "text-color": "#1b1e2b", "text-halo-color": "#fff", "text-halo-width": 1.5 } });
}
function removeLayers() {
  for (const id of [L_ICON, L_ENDT, L_END, L_SEL, L_3D, L_STALK, L_TRAIL, L_FULL]) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of [SRC, SRC3, SRC3 + "-s", SRCT, SRCF, SRCM]) if (map.getSource(id)) map.removeSource(id);
}

// ---------- polling ----------
async function poll() {
  clearTimeout(timer); timer = null;
  if (!active || past) return;
  if (document.hidden) return;   // visibilitychange starts it again
  let wait = 15000;
  try {
    pollAbort = new AbortController();
    const r = await fetch("/api/aircraft", { signal: pollAbort.signal });
    if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    if (!active) return;
    const fresh = !snap || d.t !== snap.t;
    snap = d;
    if (fresh) { ingest(d); if (sel) loadTrail(); applyLink(); }
    // ask again a little after the server's next upstream call (at least 5 s, at most 60 s)
    wait = d.t ? Math.min(60000, Math.max(5000, (d.next + 2) * 1000)) : 2500;
  } catch (e) {
    if (e.name === "AbortError") return;
    console.warn("aircraft", e);
    snap = snap || { t: 0, a: [], err: "network" };
  }
  info();
  if (active) timer = setTimeout(poll, wait);
}
function onVisible() {
  if (!active) return;
  if (document.hidden) { clearTimeout(timer); timer = null; stopFrames(); }
  else { lastTick = 0; startFrames(); poll(); }
}
function startFrames() { if (!frameT) frameT = setInterval(draw, FRAME); }
function stopFrames() { clearInterval(frameT); frameT = null; }

async function loadTrail() {
  if (!sel || !trailOn || past) return;
  const hex = sel;
  try {
    const r = await fetch("/api/aircraft/trail/" + encodeURIComponent(hex));
    const d = await r.json();
    if (hex === sel) selTrail = d.p || [];
  } catch { /* the trail is optional */ }
}

// ---------- panel ----------
function info() {
  const el = infoEl;
  infoBoth();
  if (past) {
    const loading = [...chunks.values()].some((c) => c === "loading");
    if (cur.length) el.textContent = `${nf(cur.length)} כלי טיס באזור בזמן הזה (הקלטה כל כ-${Math.round(histRec / 60)} דקות).`;
    else if (loading) el.textContent = "טוען את ההקלטות של השעה הזאת...";
    else el.textContent = histFirst ? `אין הקלטה מהזמן הזה. ההקלטות מתחילות ב-${fmtIL(histFirst)}.`
      : "אין עדיין הקלטות. השרת שומר את מיקומי המטוסים כל כמה דקות מהרגע שהכלי עלה לאתר.";
    list();
    return;
  }
  if (!snap) { el.textContent = "טוען כלי טיס..."; return; }
  if (!snap.t) { el.textContent = snap.err ? "השירות לא זמין כרגע. ננסה שוב בעוד רגע." : "מבקש נתונים מ-adsb.lol..."; return; }
  const age = Math.max(0, (Date.now() - snap.t) / 1000);
  const n = [...ac.values()].filter((o) => ground || !o.r[14]).length;
  let s = `${nf(n)} כלי טיס באזור. הדיווח האחרון ${ago(age)}`;
  if (snap.next > 20) s += `, הבא בעוד כ-${snap.next < 90 ? Math.round(snap.next) + " שניות" : Math.round(snap.next / 60) + " דק'"}`;
  el.textContent = s + ".";
  list();
}

// info() writes into a detached element; both panels' status lines get its text
const infoEl = document.createElement("p");
function infoBoth() {
  queueMicrotask(() => { for (const id of ["air-info", "flt-info"]) { const e = $(id); if (e && e.textContent !== infoEl.textContent) e.textContent = infoEl.textContent; } });
}
/** Aircraft whose callsign, registration or ICAO address holds the query: [hex, row, alt, seen now]. */
function found(q) {
  const out = [], key = (r) => `${r[1] || ""} ${r[10] || ""} ${r[0]}`.toUpperCase().replace(/[-\s]/g, " ");
  const Q = q.toUpperCase().replace(/-/g, "");
  const hit = (r) => key(r).includes(q.toUpperCase()) || `${r[10] || ""}`.toUpperCase().replace(/-/g, "").includes(Q);
  if (past) {
    for (const [hex, samples] of tracks) {
      const s = samples[samples.length - 1];
      if (hit(s.r)) { const p = curBy.get(hex); out.push([hex, p ? p.r : s.r, p ? p.alt : s.alt, !!p]); }
    }
  } else for (const [hex, o] of ac) if (hit(o.r)) { const p = curBy.get(hex); out.push([hex, o.r, p ? p.alt : altFt(o.r), true]); }
  return out.sort((x, y) => y[3] - x[3] || (y[2] || 0) - (x[2] || 0));
}
/** The list of the aircraft in view (the search has its own list, #air-found). */
function list() {
  const box = $("air-list");
  if (!box || box.closest("details:not([open])")) return;
  const rows = [], b = map.getBounds();
  for (const p of cur) if (b.contains([p.lon, p.lat])) rows.push([p.hex, p.r, p.alt]);
  rows.sort((x, y) => (y[2] || 0) - (x[2] || 0));
  $("air-list-n").textContent = `(${nf(rows.length)})`;
  if (!rows.length) { box.innerHTML = `<p class="fine">${past ? "אין כלי טיס בתצוגה בזמן הזה." : "אין כרגע כלי טיס בתצוגה."}</p>`; return; }
  box.innerHTML = rows.slice(0, 60).map(([hex, r, alt]) => `<button type="button" data-h="${esc(hex)}"${hex === sel ? ' class="on"' : ""}>`
    + `<i style="background:${r[14] ? GROUND : BANDS[band(alt || 0)][1]}"></i><b dir="ltr">${esc(r[1] || r[10] || hex.toUpperCase())}</b>`
    + `<span dir="ltr">${esc(r[9] || "")}</span><span>${r[14] ? "קרקע" : alt == null ? "" : nf(Math.round(alt / 100) * 100) + " רגל"}</span></button>`).join("")
    + (rows.length > 60 ? `<p class="fine">ועוד ${nf(rows.length - 60)}. התקרבו כדי לראות אותם.</p>` : "");
}

// ---------- search: every aircraft recorded in the last days (server/aircraft.py find) ----------
let hits = null, hitsFor = "", findAbort = null, findT = null, findTries = 0, findRange = null;
const DAY = 24 * HOUR;
/** The days searched: the last 7 (live), or the 7 up to the end of the day shown (replay). */
function searchRange() {
  const t1 = past ? Math.min(Date.now(), dayStart(playT) + DAY) : Date.now();
  return [t1 - 7 * DAY, t1];
}
/** Matches among the aircraft loaded here, in the server's shape, shown while it answers. */
function localHits(q) {
  return found(q).map(([hex, r]) => {
    const s = past ? tracks.get(hex) : null, o = ac.get(hex);
    const sp = s && s.length ? [[s[0].t / 1000, s[s.length - 1].t / 1000]] : o ? [[o.t0 / 1000, o.t0 / 1000]] : [];
    return { hex, cs: r[1] ? [r[1]] : [], r: r[10] || "", t: r[9] || "", spans: sp, last: sp.length ? sp[sp.length - 1][1] : 0, local: true };
  });
}
function search(q) {
  clearTimeout(findT);
  if (findAbort) findAbort.abort();
  if (!q) { hits = null; hitsFor = ""; drawHits(); return; }
  if (q !== hitsFor) { hits = localHits(q); hitsFor = q; findTries = 0; }
  drawHits(true);
  findT = setTimeout(() => ask(q), 250);
}
async function ask(q) {
  findAbort = new AbortController();
  const [t0, t1] = findRange = searchRange();
  try {
    const r = await fetch(`/api/aircraft/find?q=${encodeURIComponent(q)}&t0=${Math.round(t0)}&t1=${Math.round(t1)}`, { signal: findAbort.signal });
    if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    if (q !== query) return;
    if (d.first) histFirst = d.first;
    hits = d.a; hits.more = d.more; hits.partial = d.partial; hits.t0 = d.t0; hits.t1 = d.t1;
    drawHits(false);
    // older hours not read yet: ask again in a moment
    if (d.partial && findTries++ < 6) findT = setTimeout(() => ask(q), 2500);
    autoPick(q);
  } catch (e) {
    if (e.name === "AbortError") return;
    console.warn("aircraft find", e);
    $("air-q-st").hidden = false;
    $("air-q-st").textContent = "החיפוש בהקלטות לא זמין כרגע. מוצגות רק ההתאמות מהנתונים שכבר נטענו.";
  }
}
const nrm = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9~]/g, "");
/** One aircraft whose callsign, registration or address is exactly the text (or the only match) picks itself. */
function autoPick(q) {
  if (!hits || q.length < 3 || q === autoPicked) return;
  const Q = nrm(q);
  const exact = hits.find((h) => nrm(h.r) === Q || nrm(h.hex) === Q || h.cs.some((c) => nrm(c) === Q));
  const one = exact || (hits.length === 1 && !hits.partial ? hits[0] : null);
  if (one && one.hex !== sel) { autoPicked = q; pickHit(one); }
}
function dayWord(ms) {
  const d = dayStart(ms), today = dayStart(Date.now());
  if (d === today) return "היום";
  if (d === dayStart(today - HOUR)) return "אתמול";
  const p = tzParts(ms);
  return `${p.day}.${p.month}`;
}
function spanTxt([a, b]) {
  a *= 1000; b *= 1000;
  return b - a < 90000 ? `${dayWord(a)} ${hm(a)}` : `${dayWord(a)} ${hm(a)} עד ${hm(b)}`;
}
const flyingNow = (hex) => { const o = ac.get(hex); return !!o && !o.r[14] && Date.now() - o.t0 < 5 * 60000; };
function drawHits(waiting) {
  const box = $("air-found"), st = $("air-q-st");
  if (!query) { box.hidden = true; st.hidden = true; return; }
  st.hidden = false;
  const list = hits || [];
  const from = histFirst && findRange && histFirst > findRange[0] ? histFirst : 0;   // the recording began inside the range
  const range = past ? `בשבוע שעד ${fmtIL(searchRange()[1] - 1).split(" ")[0]}` : "בשבעת הימים האחרונים";
  if (!list.length) {
    st.textContent = waiting ? "מחפש בהקלטות..." : `לא נמצא כלי טיס כזה בהקלטות ${range}${from ? ` (ההקלטות מתחילות ב-${fmtIL(from).split(" ")[0]})` : ""}. אפשר לחפש לפי אות קריאה, מספר זנב או כתובת ICAO.`;
    box.hidden = true;
    return;
  }
  st.textContent = waiting ? "מחפש בהקלטות..." : (`${list.length === 1 ? "נמצא כלי טיס אחד" : `נמצאו ${nf(list.length)} כלי טיס`} ${range}`
    + (list.more ? `, ועוד ${nf(list.more)}: דייקו את החיפוש` : "") + (list.partial ? ". עוד קורא הקלטות ישנות יותר..." : "."));
  box.hidden = false;
  box.innerHTML = list.map((h, i) => {
    const live = !past && flyingNow(h.hex), o = ac.get(h.hex), Q = nrm(query);
    const cs = h.cs.find((c) => nrm(c).includes(Q)) || h.cs[0] || "", name = cs || h.r || h.hex.toUpperCase();
    const others = h.cs.filter((c) => c !== cs).slice(0, 2);
    const sub = [cs && h.r ? h.r : "", h.t].filter(Boolean).map((x) => `<bdi>${esc(x)}</bdi>`).join(" · ")
      + (others.length ? ` · גם ${others.map((c) => `<bdi>${esc(c)}</bdi>`).join(", ")}` : "");
    const sp = h.spans || [], last = sp[sp.length - 1];
    const when = live ? "באוויר עכשיו" : last ? spanTxt(last) + (sp.length > 1 ? ` (${nf(sp.length)} הופעות)` : "") : "";
    const col = live ? BANDS[band(altFt(o.r) || 0)][1] : "transparent";
    return `<button type="button" data-i="${i}"${h.hex === sel ? ' class="on"' : ""}><i style="background:${col}"></i>`
      + `<b dir="ltr">${esc(name)}</b><span class="sub">${sub}</span><span class="when${live ? " live" : ""}">${esc(when)}</span></button>`;
  }).join("");
}
/** A pick from the search: the aircraft, at a time it was seen, and its day's path on the map. */
function pickHit(h) {
  const hex = h.hex, sp = (h.spans || []).map(([a, b]) => [a * 1000, b * 1000]);
  showLegs = true; fitOnTrack = true; notNow = null;
  $("air-found").hidden = true; $("air-q-st").hidden = true;
  if (!past && (flyingNow(hex) || !sp.length)) return select(hex);
  if (!sp.length) return select(hex, { near: true });
  let t;
  if (!past) t = sp[sp.length - 1][0];
  else {
    const T = playT, inside = sp.find(([a, b]) => T >= a - 60000 && T <= b + GAP_MAX);
    if (inside) t = T;
    else t = sp.reduce((best, [a, b]) => (Math.min(Math.abs(a - T), Math.abs(b - T)) < Math.min(Math.abs(best[0] - T), Math.abs(best[1] - T)) ? [a, b] : best))[0];
  }
  if (!past) { notNow = { hex, t }; setPast(true, t); } else if (t !== playT) seek(t);
  select(hex);
}
const HELD = `. <b>לא ידוע לאן המשיך מאז</b>, ולכן הוא נעצר במפה ומוצג חיוור עד הדיווח הבא`;
function card() {
  const el = $("air-card");
  const o = sel && curBy.get(sel);
  if (!o) {
    el.hidden = !sel;
    if (!sel) return;
    const r = full && full.hex === sel && full.r, name = r ? r[1] || r[10] || sel.toUpperCase() : sel.toUpperCase();
    const loading = past && [...chunks.values()].some((c) => c === "loading");
    setCard(`<div class="air-head"><b dir="ltr">${esc(name)}</b><button type="button" class="x" id="air-unsel" aria-label="ביטול הבחירה" title="ביטול הבחירה"></button></div>`
      + nowNote() + `<p class="fine air-away">${loading ? "טוען את ההקלטה של הזמן הזה..." : past ? "לא באוויר בזמן המוצג. בחרו הופעה ברשימה כדי לעבור אליה." : "לא באוויר עכשיו (נחת, יצא מהאזור או הפסיק לשדר)."}</p>`,
      legsHtml(), "", extraHtml(), "");
    placeOpts();
    return;
  }
  const { r, alt, dt, ts, est, held } = o;
  const row = (k, v) => (v === "" || v == null ? "" : `<dt>${k}</dt><dd>${v}</dd>`);
  const altTxt = r[14] ? "על הקרקע" : alt == null ? "" : `${nf(Math.round(alt / 25) * 25)} רגל (${nf(Math.round(alt * FT / 5) * 5)} מ')`;
  const geom = !r[14] && r[5] != null && r[4] != null && Math.abs(r[5] - r[4]) > 150 ? `<br><span class="fine">לפי GPS: ${nf(r[5])} רגל</span>` : "";
  const vr = r[8] && Math.abs(r[8]) >= 200 ? `${r[8] > 0 ? "טיפוס" : "ירידה"}, ${nf(Math.abs(r[8]))} רגל לדקה` : r[14] ? "" : "טיסה ישרה";
  const spd = r[6] != null ? `${nf(Math.round(r[6]))} קשר (${nf(Math.round(r[6] * KT))} קמ"ש)` : "";
  const trk = r[7] != null ? `<span dir="ltr">${Math.round(r[7])}°</span> (${DIRS[Math.round(r[7] / 45) % 8]})` : "";
  const sq = r[11] ? `<span dir="ltr">${esc(r[11])}</span>${SQK[r[11]] ? ` <b class="air-alert">${SQK[r[11]]}</b>` : ""}` : "";
  const src = r[17] === "m" ? "מולטילטרציה (חישוב מכמה מקלטים)" : r[17] === "t" ? "TIS-B (ממכ\"ם)" : "ADS-B (המטוס משדר את מיקומו)";
  const posAge = past ? `נקלט ב-${fmtIL(ts, true)}` + (est && dt > 30 && !r[14] ? (held ? HELD : ", ומכאן מוצג משוער") : "") : dt < 2 ? "עכשיו" : ago(dt);
  el.hidden = false;
  setCard(`<div class="air-head"><b dir="ltr">${esc(r[1] || r[10] || r[0].toUpperCase())}</b>`
    + (r[15] ? ` <b class="air-alert">חירום: ${esc(r[15])}</b>` : "")
    + `<button type="button" class="x" id="air-unsel" aria-label="ביטול הבחירה" title="ביטול הבחירה"></button></div>` + nowNote(), legsHtml(),
    `<dl>${row("גובה", altTxt + geom)}${row("קצב אנכי", vr)}${row("מהירות קרקע", spd)}${row("כיוון", trk)}`
    + row("סוג", r[9] ? `<span dir="ltr">${esc(r[9])}</span>` : "") + row("רישום", r[10] ? `<span dir="ltr">${esc(r[10])}</span>` : "")
    + row("קטגוריה", CAT[r[12]] || "") + row("סקווק", sq) + row("כתובת ICAO", `<span dir="ltr">${esc(r[0].toUpperCase())}</span>`)
    + row("מיקום מדווח", posAge + (!past && dt > 20 && !r[14] ? (held ? HELD : ", מוצג משוער לפי המהירות והכיוון") : "")) + row("מקור", src)
    + (r[16] ? row("הערה", "כלי טיס צבאי לפי מאגר adsb.lol") : "") + `</dl>`, extraHtml(),
    `<p class="fine"><a href="https://adsb.lol/?icao=${encodeURIComponent(r[0])}${past ? `&showTrace=${new Date(ts).toISOString().slice(0, 10)}&timestamp=${Math.round(ts / 1000)}` : ""}" target="_blank" rel="noopener">פתיחה ב-adsb.lol ↗</a></p>`);
}
/** The card in parts (head, the day's appearances, details, photo and registry, link), each
 * rewritten only when it changed (it is redrawn every second, and a part rebuilt under the
 * pointer would swallow the click, or reload the photo). */
function setCard(...parts) {
  const el = $("air-card");
  if (!el.querySelector(".air-p4")) {
    const o = $("flt-sel-opts");
    if (el.contains(o)) $("flt-card-slot").after(o);
    el.innerHTML = parts.map((_, i) => `<div class="air-p${i}"></div>`).join("");
  }
  parts.forEach((h, i) => { const d = el.querySelector(".air-p" + i); if (d._h !== h) { d._h = h; d.innerHTML = h; } });
  placeOpts();
}
/** In the tool, the switches of the picked aircraft (day's path, follow) sit under its appearances. */
function placeOpts() {
  const o = $("flt-sel-opts"), p1 = $("air-card").querySelector(".air-p1");
  if (toolOn && sel && p1) { if (o.previousElementSibling !== p1) p1.after(o); o.hidden = false; }
  else o.hidden = true;
}
/** Picked from the search while not in the air: said plainly, with the way back to now. */
function nowNote() {
  if (!toolOn || !notNow || notNow.hex !== sel || !past) return "";
  return `<p class="air-note">לא באוויר עכשיו. מוצג מההופעה האחרונה שלו, ${dayWord(notNow.t)} ${hm(notNow.t)}. <button type="button" class="btn ghost small" id="air-to-live">חזרה לעכשיו</button></p>`;
}

/** A pick from the list or the search: the aircraft, its card, and its day brought into view. */
function pickFound(hex) {
  showLegs = true;
  select(hex, { fly: true, near: true });
}
function legsIntoView() {
  if (!showLegs) return;
  showLegs = false;
  const p = $("air-card").querySelector(".air-p1");
  if (p && p.innerHTML) requestAnimationFrame(() => p.scrollIntoView({ block: "nearest", behavior: "smooth" }));
}

export function select(hex, { fly = false, near = false } = {}) {
  sel = hex || null;
  if (!sel || (notNow && notNow.hex !== sel)) notNow = null;
  if (!sel) fitOnTrack = false;
  selTrail = [];
  full = null; fullFor = "";
  if (fullAbort) fullAbort.abort();
  if (map.getSource(SRCT)) map.getSource(SRCT).setData(emptyFC);
  drawFull();
  // replay: an aircraft picked from the search that is not in the air at the time shown
  // moves the replay to its nearest recorded moment
  if (sel && near && past && !curBy.has(sel) && tracks.get(sel)) {
    let best = null;
    for (const x of tracks.get(sel)) if (best == null || Math.abs(x.t - playT) < Math.abs(best - playT)) best = x.t;
    seek(best);
  }
  card();
  if (toolOn) { if (sel && opts.showTool) opts.showTool(); }
  else if (sel && opts.show) opts.show();
  else if (!sel && opts.hide) opts.hide();
  if (sel) {
    loadTrail();
    loadExtra(sel);
    const p = curBy.get(sel);
    if (fly && p) map.easeTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 9) });
  }
  draw();
  touch();
}

let userMoving = false, followMoving = false;
/** main.js: while the camera follows a picked aircraft, the centre is not slid to the ground. */
export const holdsCamera = () => toolOn && follow && !!sel && curBy.has(sel);
function setFollow(on) {
  follow = on;
  $("air-follow").checked = on;
  touch();
}

export function onClick(e) {
  if (!map.getLayer(L_ICON)) return;
  const p = e.point, pad = 10;
  const hits = map.queryRenderedFeatures([[p.x - pad, p.y - pad], [p.x + pad, p.y + pad]], { layers: [L_ICON] });
  let best = null, bd = Infinity;
  for (const f of hits) {
    const q = map.project(f.geometry.coordinates), d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
    if (d < bd) { bd = d; best = f.properties.h; }
  }
  if (best) select(best);
  else if (sel) select(null);
  return !!best;
}

function setLabels() {
  if (map.getLayer(L_ICON)) map.setLayoutProperty(L_ICON, "text-field",
    labels ? ["step", ["zoom"], "", 7.5, ["get", "cs"], 9.5, ["format", ["get", "cs"], {}, "\n", {}, ["get", "fl"], { "font-scale": 0.85 }]] : "");
}

// a link's aircraft: picked once its report has arrived
function applyLink() {
  if (!linkSel) return;
  const hex = linkSel;
  cur = view(past ? playT : Date.now());
  curBy = new Map(cur.map((p) => [p.hex, p]));
  if (past && !curBy.has(hex) && [...chunks.values()].some((c) => c === "loading")) return;   // its hour is still on the way
  linkSel = null;
  select(hex, { fly: !linkCamera && curBy.has(hex) });
}

// ---------- replay controls (Israel time) ----------
const TZ = "Asia/Jerusalem";
const partsFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
function tzParts(ms) { const o = {}; for (const p of partsFmt.formatToParts(new Date(ms))) o[p.type] = +p.value; return o; }
const tzOffset = (ms) => { const p = tzParts(ms); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000; };
/** UTC ms of an Israel wall-clock time. */
function ilToUtc(y, mo, d, h, mi) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let t = guess - tzOffset(guess);
  const off2 = tzOffset(t);
  if (guess - off2 !== t) t = guess - off2;
  return t;
}
const p2 = (n) => String(n).padStart(2, "0");
function fmtIL(ms, secs = false) {
  const p = tzParts(ms);
  return `${p.day}.${p.month}.${p.year} ${p2(p.hour)}:${p2(p.minute)}${secs ? ":" + p2(p.second) : ""}`;
}
const WD = ["יום א'", "יום ב'", "יום ג'", "יום ד'", "יום ה'", "יום ו'", "שבת"];
const dayVal = (ms) => { const p = tzParts(ms); return `${p.year}-${p2(p.month)}-${p2(p.day)}`; };
function dayStart(ms) { const p = tzParts(ms); return ilToUtc(p.year, p.month, p.day, 0, 0); }
function clockShow() {
  const p = tzParts(playT), out = $("air-t-v");
  if (!out.querySelector("input")) out.textContent = `${p2(p.hour)}:${p2(p.minute)}${playing ? ":" + p2(p.second) : ""}`;
  if (document.activeElement !== $("air-t")) $("air-t").value = p.hour * 60 + p.minute;
  if (document.activeElement !== $("air-day")) $("air-day").value = dayVal(playT);
  $("air-day-txt").textContent = `${WD[new Date(dayStart(playT) + 12 * HOUR).getUTCDay()]} ${p.day}.${p.month}.${p.year} ▾`;
}
function setPlaying(on) {
  playing = on;
  lastTick = 0;
  $("air-play").textContent = on ? "עצירה" : "הפעלה";
  $("air-play").setAttribute("aria-pressed", on ? "true" : "false");
  touch();
}
function seek(t) {
  playT = Math.min(t, Date.now() - 60000);
  needChunks();
  rebuildTracks();
  clockShow();
  draw();
  touch();
}
function setPast(on, t) {
  past = on;
  for (const b of $("air-mode").querySelectorAll("button")) b.classList.toggle("on", (b.dataset.w === "past") === on);
  $("air-past").hidden = !on;
  if (on) {
    clearTimeout(timer); timer = null;
    if (pollAbort) pollAbort.abort();
    if (map.getSource(SRCT)) map.getSource(SRCT).setData(emptyFC);
    const t0 = t != null ? t : Date.now() - HOUR;
    fetch("/api/aircraft/range").then((r) => r.json()).then((d) => {
      histFirst = d.first; if (d.rec) histRec = d.rec;
      if (histFirst) $("air-day").min = dayVal(histFirst);
      // an hour back may be before the recording began: open on its start instead of
      // "אין הקלטה" (unless a link asked for a time, or the viewer moved meanwhile)
      if (t == null && past && playT === t0 && histFirst && histFirst > t0) seek(histFirst);
      info();
    }).catch(() => {});
    $("air-day").max = dayVal(Date.now());
    seek(t0);
  } else {
    setPlaying(false);
    notNow = null;
    chunks.clear(); tracks = new Map();
    if (sel) loadTrail();
    poll();
  }
  info();
  touch();
}

// ---------- on / off: the layer (main.js LAYER_MODS) and the tool (main.js modules.flt) ----------
const enter = () => { map.getCanvas().style.cursor = "pointer"; };
const leave = () => { map.getCanvas().style.cursor = ""; };
export function activate() { layerOn = true; start(); }
export function deactivate() {
  layerOn = false;
  if (!toolOn) { select(null); stop(); }
}
function start() {
  if (active) return;
  active = true;
  addLayers();
  map.on("mouseenter", L_ICON, enter);
  map.on("mouseleave", L_ICON, leave);
  document.addEventListener("visibilitychange", onVisible);
  startFrames();
  info();
  if (!past) poll();
}
function stop() {
  if (!active || layerOn || toolOn) return;
  active = false;
  clearTimeout(timer); timer = null;
  if (pollAbort) pollAbort.abort();
  stopFrames();
  document.removeEventListener("visibilitychange", onVisible);
  map.off("mouseenter", L_ICON, enter);
  map.off("mouseleave", L_ICON, leave);
  leave();
  removeLayers();
  was3d = null;
  ac.clear(); snap = null; sel = null; linkSel = null; selTrail = [];
  full = null; fullFor = ""; if (fullAbort) fullAbort.abort();
  if (past) setPast(false);
  clearTimeout(timer); timer = null;
  if (pollAbort) pollAbort.abort();
  $("air-card").hidden = true;
}

// the layer's link: display settings, and the aircraft picked in explore
export function getState() {
  const o = {};
  if (!toolOn && (sel || linkSel)) o.s = sel || linkSel;   // a link's aircraft stays in the link until its report arrives
  if (!labels) o.l = 0;
  if (!ground) o.g = 0;
  if (!trailOn) o.tr = 0;
  return Object.keys(o).length ? o : null;
}
export function setState(o, ctx = {}) {
  labels = o.l !== 0; ground = o.g !== 0; trailOn = o.tr !== 0;
  $("air-lbl").checked = labels; $("air-gnd").checked = ground; $("air-trail").checked = trailOn;
  setLabels();
  // an old link of the replay (before the tool): the tool opens with it
  if (o.w || o.p || o.x || o.fo || o.f === 0) {
    if (opts.openTool) opts.openTool();
    return toolSetState(o, ctx);
  }
  linkCamera = !!ctx.camera;
  if (o.s != null) linkSel = String(o.s).toLowerCase();
  if (linkSel && snap && snap.t) applyLink();
}

/** The tool "מעקב טיסות" as a map mode (main.js modules.flt, link key flt). */
export const tool = {
  activate() {
    toolOn = true;
    $("flt-card-slot").appendChild($("air-card"));
    start();
    card();
    info();
  },
  deactivate() {
    toolOn = false;
    if (past) setPast(false);
    if (follow) setFollow(false);
    full = null; fullFor = ""; if (fullAbort) fullAbort.abort();
    drawFull();
    $("flt-card-slot").after($("flt-sel-opts"));
    $("flt-sel-opts").hidden = true;
    $("air-card-home").after($("air-card"));
    // the layer keeps a live aircraft picked (its card back in explore), not one of the past
    if (layerOn && sel && ac.has(sel)) card(); else select(null);
    stop();
  },
  onClick(e) { onClick(e); },
  getState() {
    const o = {};
    if (sel || linkSel) o.s = sel || linkSel;
    if (!fullOn) o.f = 0;
    if (follow) o.fo = 1;
    if (past) { o.w = Math.round(playT / 60000); if (playing) o.p = 1; if (speed !== 60) o.x = speed; }
    return Object.keys(o).length ? o : null;
  },
  setState(o, ctx) { toolSetState(o, ctx); },
};
/** Opens the tool on the aircraft picked in the layer's card. */
function toTool() {
  const hex = sel;
  showLegs = true;
  if (opts.openTool) opts.openTool();
  if (hex && hex !== sel) select(hex);
  else if (hex) card();
}
function toolSetState(o, ctx = {}) {
  fullOn = o.f !== 0; follow = o.fo === 1;
  $("air-full").checked = fullOn; $("air-follow").checked = follow;
  linkCamera = !!ctx.camera;
  if (o.s != null) linkSel = String(o.s).toLowerCase();
  if (o.w) {
    speed = SPEEDS.includes(o.x) ? o.x : 60;
    for (const b of $("air-spd").querySelectorAll("button")) b.classList.toggle("on", +b.dataset.x === speed);
    setPast(true, o.w * 60000);
    if (o.p) setPlaying(true);
  } else if (linkSel && snap && snap.t) applyLink();
}

export function init(m, o = {}) {
  map = m;
  opts = o;
  $("air-lbl").onchange = (e) => { labels = e.target.checked; setLabels(); };
  $("air-gnd").onchange = (e) => { ground = e.target.checked; draw(); info(); };
  $("air-trail").onchange = (e) => {
    trailOn = e.target.checked;
    if (!trailOn && map.getSource(SRCT)) map.getSource(SRCT).setData(emptyFC);
    else loadTrail();
  };
  $("air-open-tool").onclick = () => opts.openTool && opts.openTool();
  $("air-full").onchange = (e) => { fullOn = e.target.checked; fullFor = ""; if (!fullOn) full = null; drawFull(); card(); touch(); };
  $("air-follow").onchange = (e) => setFollow(e.target.checked);
  // a hand on the map ends following (zoom and turning keep it)
  map.on("dragstart", () => { if (follow && !followMoving) setFollow(false); });
  map.on("movestart", (e) => { if (e.originalEvent) userMoving = true; });
  map.on("moveend", () => { userMoving = false; });
  // the search asks the server for every aircraft recorded in the last days; it picks by
  // itself when the text is exactly one aircraft's callsign, registration or address (or only
  // one matches); Enter picks the first row
  $("air-q").addEventListener("input", (e) => {
    query = e.target.value.trim().slice(0, 20);
    if (query.length < 2) query = "";
    search(query);
  });
  $("air-q").addEventListener("focus", () => { if (query && hits && hits.length) drawHits(false); });
  $("air-q").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (hits && hits.length) pickHit(hits[0]);
  });
  $("air-found").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-i]");
    if (b && hits && hits[+b.dataset.i]) pickHit(hits[+b.dataset.i]);
  });
  $("air-card").addEventListener("click", (e) => {
    if (e.target.id === "air-unsel") return select(null);
    if (e.target.id === "air-fit") return fitFull();
    if (e.target.id === "air-to-tool") return toTool();
    if (e.target.id === "air-to-live") return setPast(false);
    const b = e.target.closest(".air-legs button[data-t]");
    if (b) goTime(+b.dataset.t);
  });
  $("air-list").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-h]");
    if (b) pickFound(b.dataset.h);
  });
  $("air-list-box").addEventListener("toggle", () => list());
  $("air-mode").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-w]");
    if (b && (b.dataset.w === "past") !== past) setPast(b.dataset.w === "past");
  });
  $("air-day").addEventListener("click", (e) => { try { e.target.showPicker(); } catch { /* the browser opens its own */ } });
  $("air-day").addEventListener("change", (e) => {
    const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(e.target.value), p = tzParts(playT);
    if (m) seek(ilToUtc(+m[1], +m[2], +m[3], p.hour, p.minute));
  });
  // the time of day can be typed (numedit: a click on the time beside the date)
  define("air-t", { parse: (t) => { const m = String(t).trim().match(/^(\d{1,2})(?:[:.](\d{1,2}))?$/); return m && +m[1] < 24 && +(m[2] || 0) < 60 ? +m[1] * 60 + +(m[2] || 0) : null; } });
  $("air-t").addEventListener("input", (e) => seek(dayStart(playT) + e.target.value * 60000));
  $("air-play").onclick = () => { if (!playing && playT >= Date.now() - 2 * 60000) seek(Date.now() - HOUR); setPlaying(!playing); };
  $("air-back").onclick = () => seek(playT - 10 * 60000);
  $("air-fwd").onclick = () => seek(playT + 10 * 60000);
  $("air-spd").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-x]");
    if (!b) return;
    speed = +b.dataset.x;
    for (const x of $("air-spd").querySelectorAll("button")) x.classList.toggle("on", x === b);
    touch();
  });
  $("air-legend").innerHTML = `<span class="k"><i style="background:${GROUND}"></i>קרקע</span>`
    + BANDS.map((b, i) => `<span class="k"><i style="background:${b[1]}"></i>${i === BANDS.length - 1 ? "מעל " + nf(BANDS[i - 1][0]) : "עד " + nf(b[0])}</span>`).join("");
}
