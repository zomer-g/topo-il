// Aircraft mode: the aircraft over Israel now, from the adsb.lol network (ODbL).
// The browser asks our server (/api/aircraft, server/aircraft.py), never adsb.lol: one
// upstream call serves everyone, within adsb.lol's daily quota. Updates may be minutes
// apart, so between them every aircraft moves by its own speed, course and climb rate
// (dead reckoning), and a new report eases it to the reported place over 2 s.
// On the map: a plane icon per aircraft, turned to its course and coloured by altitude,
// the callsign beside it from z7.5; in 3D (terrain on and the map tilted) a plane shape
// floats at its altitude (fill-extrusion) over a thin stalk, and the icon on the ground
// becomes its shadow. A click picks one: card in the panel, the trail of its last
// 20 minutes (kept by our server). Polls only while the mode is on and the tab shows.
// "זמן אחר" replays the snapshots the server records (one every few minutes, kept an
// hour per file): pick a date and time (Israel time), scrub the day, play at x1 to x300;
// between two snapshots an aircraft moves on the straight line between its two places.
// Link key `air`: s selected hex, l=0 labels off, g=0 aircraft on the ground hidden,
// tr=0 trail off; replay: w the time shown (minutes since 1970, UTC), p=1 playing, x speed.
import { $, emptyFC } from "./util.js";
import { touch } from "./state.js";

const SRC = "x-air", SRC3 = "x-air-3d", SRCT = "x-air-trail";
const L_ICON = "x-air-icon", L_SEL = "x-air-sel", L_3D = "x-air-3d", L_STALK = "x-air-stalk", L_TRAIL = "x-air-trail";
const ATTR = '<a href="https://adsb.lol" target="_blank" rel="noopener">adsb.lol</a> (ODbL)';
const FT = 0.3048, KT = 1.852;
const MAX_DR = 300;          // seconds of dead reckoning before an aircraft stops and fades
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

let map, opts = {}, active = false, timer = null, frameT = null, pollAbort = null;
let snap = null;               // last answer: { t, a, next, err }
const ac = new Map();          // hex -> { r (row), t0 (ms of the position), corr: {dx, dy, t} }
let sel = null, selTrail = [];
let labels = true, ground = true, trailOn = true, linkSel = null, linkCamera = false;
let lastList = 0, was3d = null;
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
/** Where an aircraft is now by its last report: [lon, lat, altFt, secondsSinceReport]. */
function predict(o, now) {
  const r = o.r, dt = Math.max(0, (now - o.t0) / 1000), d = Math.min(dt, MAX_DR);
  let lon = r[2], lat = r[3];
  if (r[6] && r[7] != null && !r[14]) [lon, lat] = moved(lon, lat, r[7], r[6] * KT / 3.6 * d);
  let alt = altFt(r);
  if (alt != null && r[8] && !r[14]) alt = Math.max(0, alt + r[8] * Math.min(d, 60) / 60);
  if (o.corr) {
    const k = 1 - (now - o.corr.t) / EASE;
    if (k > 0) { lon += o.corr.dx * k; lat += o.corr.dy * k; } else o.corr = null;
  }
  return [lon, lat, alt, dt];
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
  const [lon, lat, alt] = predict({ r: a.r, t0: a.t, corr: null }, t);
  return { r: a.r, lon, lat, alt, trk: a.r[7] || 0, ts: a.t };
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
      const [lon, lat, alt, dt] = predict(o, now);
      out.push({ hex, r: o.r, lon, lat, alt, trk: o.r[7] || 0, dt, ts: o.t0 });
    }
  }
  return out;
}

// ---------- drawing ----------
function features() {
  const pts = [], solids = [], stalks = [];
  const is3d = !!map.getTerrain() && map.getPitch() > 15;
  const mpp = 40075016 * Math.cos(map.getCenter().lat * Math.PI / 180) / (512 * 2 ** map.getZoom());
  for (const { hex, r, lon, lat, alt, trk, dt } of cur) {
    const ft = alt == null ? 0 : alt, b = r[14] ? 0 : band(ft) + 1;
    const props = { h: hex, i: `air-${shapeOf(r[12])}-${b}`, s: sizeOf(r[12]), tr: trk,
      cs: r[1] || r[10] || hex.toUpperCase(), fl: r[14] ? "קרקע" : alt == null ? "" : String(Math.round(ft / 100)).padStart(3, "0"),
      old: !past && dt > MAX_DR ? 1 : 0, sel: hex === sel ? 1 : 0, c: b ? BANDS[b - 1][1] : GROUND, alt: ft };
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
function draw() {
  if (!active || !map.getSource(SRC)) return;
  const now = clock();
  if (past && playing) needChunks();
  cur = view(now);
  curBy = new Map(cur.map((p) => [p.hex, p]));
  const { pts, solids, stalks, is3d } = features();
  map.getSource(SRC).setData({ type: "FeatureCollection", features: pts });
  map.getSource(SRC3).setData({ type: "FeatureCollection", features: solids });
  map.getSource(SRC3 + "-s").setData({ type: "FeatureCollection", features: stalks });
  if (is3d !== was3d && map.getLayer(L_ICON)) {
    was3d = is3d;
    map.setPaintProperty(L_ICON, "icon-opacity", is3d ? ["case", ["==", ["get", "old"], 1], 0.2, 0.45] : ["case", ["==", ["get", "old"], 1], 0.35, 1]);
  }
  if (sel && trailOn) drawTrail(now);
  const real = Date.now();
  if (real - lastList > 1000) { lastList = real; info(); if (sel) card(); if (past) clockShow(); }
}

function drawTrail(now) {
  const p = curBy.get(sel);
  const pts = past ? (tracks.get(sel) || []).filter((s) => s.t <= now && s.t >= now - 20 * 60000).map((s) => [s.t, s.lon, s.lat, s.alt])
    : selTrail.slice();
  if (p) pts.push([now, p.lon, p.lat, p.alt]);
  const f = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], ft = b[3] == null ? 0 : b[3];
    f.push({ type: "Feature", properties: { c: BANDS[band(ft)][1] }, geometry: { type: "LineString", coordinates: [[a[1], a[2]], [b[1], b[2]]] } });
  }
  map.getSource(SRCT).setData({ type: "FeatureCollection", features: f });
}

function addLayers() {
  addIcons();
  if (!map.getSource(SRC)) {
    map.addSource(SRC, { type: "geojson", data: emptyFC, attribution: ATTR });
    map.addSource(SRC3, { type: "geojson", data: emptyFC });
    map.addSource(SRC3 + "-s", { type: "geojson", data: emptyFC });
    map.addSource(SRCT, { type: "geojson", data: emptyFC });
  }
  if (map.getLayer(L_ICON)) return;
  map.addLayer({ id: L_TRAIL, type: "line", source: SRCT, layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": ["get", "c"], "line-width": 3, "line-opacity": 0.85 } });
  map.addLayer({ id: L_STALK, type: "fill-extrusion", source: SRC3 + "-s",
    paint: { "fill-extrusion-color": ["get", "c"], "fill-extrusion-height": ["get", "top"], "fill-extrusion-base": 0, "fill-extrusion-opacity": 0.35 } });
  map.addLayer({ id: L_3D, type: "fill-extrusion", source: SRC3,
    paint: { "fill-extrusion-color": ["get", "c"], "fill-extrusion-height": ["get", "top"], "fill-extrusion-base": ["get", "base"], "fill-extrusion-opacity": 0.95 } });
  map.addLayer({ id: L_SEL, type: "circle", source: SRC, filter: ["==", ["get", "sel"], 1],
    paint: { "circle-radius": 17, "circle-color": "rgba(255,255,255,.35)", "circle-stroke-color": "#e03131", "circle-stroke-width": 2.5,
      "circle-pitch-alignment": "map" } });
  map.addLayer({ id: L_ICON, type: "symbol", source: SRC,
    layout: { "icon-image": ["get", "i"], "icon-size": ["interpolate", ["linear"], ["zoom"], 5, ["*", 0.75, ["get", "s"]], 9, ["get", "s"], 12, ["*", 1.25, ["get", "s"]]],
      "icon-rotate": ["get", "tr"], "icon-rotation-alignment": "map", "icon-pitch-alignment": "map",
      "icon-allow-overlap": true, "icon-ignore-placement": true, "symbol-sort-key": ["get", "alt"],
      "text-field": labels ? ["step", ["zoom"], "", 7.5, ["get", "cs"], 9.5, ["format", ["get", "cs"], {}, "\n", {}, ["get", "fl"], { "font-scale": 0.85 }]] : "",
      "text-font": ["Noto Sans Regular"], "text-size": 11.5, "text-offset": [1.3, 0], "text-anchor": "left", "text-optional": true },
    paint: { "text-color": "#1b1e2b", "text-halo-color": "#fff", "text-halo-width": 1.5 } });
}
function removeLayers() {
  for (const id of [L_ICON, L_SEL, L_3D, L_STALK, L_TRAIL]) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of [SRC, SRC3, SRC3 + "-s", SRCT]) if (map.getSource(id)) map.removeSource(id);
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
  const el = $("air-info");
  if (!el) return;
  if (past) {
    const loading = [...chunks.values()].some((c) => c === "loading");
    if (cur.length) el.textContent = `${nf(cur.length)} כלי טיס באזור בזמן הזה. ההקלטות כל כ-${Math.round(histRec / 60)} דקות, ובין הקלטה להקלטה כל מטוס מוצג על הקו הישר בין שני המקומות שלו.`;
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
  if (snap.next > 20) s += `, הבא בעוד כ-${snap.next < 90 ? Math.round(snap.next) + " שניות" : Math.round(snap.next / 60) + " דק'"}; בינתיים כל מטוס נע לפי המהירות והכיוון שדיווח`;
  el.textContent = s + ".";
  list();
}

function list() {
  const box = $("air-list");
  if (!box || box.closest("details:not([open])")) return;
  const b = map.getBounds(), rows = [];
  for (const p of cur) if (b.contains([p.lon, p.lat])) rows.push([p.hex, p.r, p.alt]);
  rows.sort((x, y) => (y[2] || 0) - (x[2] || 0));
  $("air-list-n").textContent = `(${nf(rows.length)} בתצוגה)`;
  box.innerHTML = rows.slice(0, 60).map(([hex, r, alt]) => `<button type="button" data-h="${esc(hex)}"${hex === sel ? ' class="on"' : ""}>`
    + `<i style="background:${r[14] ? GROUND : BANDS[band(alt || 0)][1]}"></i><b dir="ltr">${esc(r[1] || r[10] || hex.toUpperCase())}</b>`
    + `<span dir="ltr">${esc(r[9] || "")}</span><span>${r[14] ? "קרקע" : alt == null ? "" : nf(Math.round(alt / 100) * 100) + " רגל"}</span></button>`).join("")
    + (rows.length > 60 ? `<p class="fine">ועוד ${nf(rows.length - 60)}. התקרבו כדי לראות אותם.</p>` : "");
}

function card() {
  const el = $("air-card");
  const o = sel && curBy.get(sel);
  if (!o) {
    el.hidden = !sel;
    if (sel) el.innerHTML = `<p class="fine">כלי הטיס <span dir="ltr">${esc(sel.toUpperCase())}</span> לא נמצא ${past ? "בהקלטה של הזמן הזה" : "בדיווח האחרון"} (נחת, יצא מהאזור או הפסיק לשדר).</p><button type="button" class="btn ghost" id="air-unsel">סגירה</button>`;
    return;
  }
  const { r, alt, dt, ts } = o;
  const row = (k, v) => (v === "" || v == null ? "" : `<dt>${k}</dt><dd>${v}</dd>`);
  const altTxt = r[14] ? "על הקרקע" : alt == null ? "" : `${nf(Math.round(alt / 25) * 25)} רגל (${nf(Math.round(alt * FT / 5) * 5)} מ')`;
  const geom = !r[14] && r[5] != null && r[4] != null && Math.abs(r[5] - r[4]) > 150 ? `<br><span class="fine">לפי GPS: ${nf(r[5])} רגל</span>` : "";
  const vr = r[8] && Math.abs(r[8]) >= 200 ? `${r[8] > 0 ? "טיפוס" : "ירידה"}, ${nf(Math.abs(r[8]))} רגל לדקה` : r[14] ? "" : "טיסה ישרה";
  const spd = r[6] != null ? `${nf(Math.round(r[6]))} קשר (${nf(Math.round(r[6] * KT))} קמ"ש)` : "";
  const trk = r[7] != null ? `<span dir="ltr">${Math.round(r[7])}°</span> (${DIRS[Math.round(r[7] / 45) % 8]})` : "";
  const sq = r[11] ? `<span dir="ltr">${esc(r[11])}</span>${SQK[r[11]] ? ` <b class="air-alert">${SQK[r[11]]}</b>` : ""}` : "";
  const src = r[17] === "m" ? "מולטילטרציה (חישוב מכמה מקלטים)" : r[17] === "t" ? "TIS-B (ממכ\"ם)" : "ADS-B (המטוס משדר את מיקומו)";
  const posAge = past ? `נקלט ב-${fmtIL(ts, true)}` + (dt > 30 ? ", ומכאן מוצג משוער" : "") : dt < 2 ? "עכשיו" : ago(dt);
  el.hidden = false;
  el.innerHTML = `<div class="air-head"><b dir="ltr">${esc(r[1] || r[10] || r[0].toUpperCase())}</b>`
    + (r[15] ? ` <b class="air-alert">חירום: ${esc(r[15])}</b>` : "")
    + `<button type="button" class="x" id="air-unsel" aria-label="ביטול הבחירה" title="ביטול הבחירה"></button></div>`
    + `<dl>${row("גובה", altTxt + geom)}${row("קצב אנכי", vr)}${row("מהירות קרקע", spd)}${row("כיוון", trk)}`
    + row("סוג", r[9] ? `<span dir="ltr">${esc(r[9])}</span>` : "") + row("רישום", r[10] ? `<span dir="ltr">${esc(r[10])}</span>` : "")
    + row("קטגוריה", CAT[r[12]] || "") + row("סקווק", sq) + row("כתובת ICAO", `<span dir="ltr">${esc(r[0].toUpperCase())}</span>`)
    + row("מיקום מדווח", posAge + (!past && dt > 20 ? ", מוצג משוער לפי המהירות והכיוון" : "")) + row("מקור", src)
    + (r[16] ? row("הערה", "כלי טיס צבאי לפי מאגר adsb.lol") : "") + `</dl>`
    + `<p class="fine"><a href="https://adsb.lol/?icao=${encodeURIComponent(r[0])}${past ? `&showTrace=${new Date(ts).toISOString().slice(0, 10)}&timestamp=${Math.round(ts / 1000)}` : ""}" target="_blank" rel="noopener">פתיחה ב-adsb.lol ↗</a></p>`;
}

export function select(hex, { fly = false } = {}) {
  sel = hex || null;
  selTrail = [];
  if (map.getSource(SRCT)) map.getSource(SRCT).setData(emptyFC);
  card();
  if (sel) {
    loadTrail();
    const p = curBy.get(sel);
    if (fly && p) map.easeTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 9) });
  }
  draw();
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
  select(best);
  // phones: a folded panel opens to half, so the picked aircraft's card shows
  const sh = $("sheet");
  if (best && opts.sheetMin && sh && sh.classList.contains("min")) opts.sheetMin(false);
  if (best) requestAnimationFrame(() => $("air-card").scrollIntoView({ block: "start" }));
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
const inputVal = (ms) => { const p = tzParts(ms); return `${p.year}-${p2(p.month)}-${p2(p.day)}T${p2(p.hour)}:${p2(p.minute)}`; };
function dayStart(ms) { const p = tzParts(ms); return ilToUtc(p.year, p.month, p.day, 0, 0); }
function clockShow() {
  const p = tzParts(playT);
  $("air-clock").textContent = fmtIL(playT, true) + " (שעון ישראל)";
  if (document.activeElement !== $("air-t")) $("air-t").value = p.hour * 60 + p.minute;
  if (document.activeElement !== $("air-when")) $("air-when").value = inputVal(playT);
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
      if (histFirst) $("air-when").min = inputVal(histFirst);
      // an hour back may be before the recording began: open on its start instead of
      // "אין הקלטה" (unless a link asked for a time, or the viewer moved meanwhile)
      if (t == null && past && playT === t0 && histFirst && histFirst > t0) seek(histFirst);
      info();
    }).catch(() => {});
    $("air-when").max = inputVal(Date.now());
    seek(t0);
  } else {
    setPlaying(false);
    chunks.clear(); tracks = new Map();
    if (sel) loadTrail();
    poll();
  }
  info();
  touch();
}

// ---------- mode ----------
const enter = () => { map.getCanvas().style.cursor = "pointer"; };
const leave = () => { map.getCanvas().style.cursor = ""; };
export function activate() {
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
export function deactivate() {
  if (!active) return;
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
  if (past) setPast(false);
  clearTimeout(timer); timer = null;
  if (pollAbort) pollAbort.abort();
  $("air-card").hidden = true;
}

export function getState() {
  const o = {};
  if (sel || linkSel) o.s = sel || linkSel;   // a link's aircraft stays in the link until its report arrives
  if (!labels) o.l = 0;
  if (!ground) o.g = 0;
  if (!trailOn) o.tr = 0;
  if (past) { o.w = Math.round(playT / 60000); if (playing) o.p = 1; if (speed !== 60) o.x = speed; }
  return Object.keys(o).length ? o : null;
}
export function setState(o, ctx = {}) {
  labels = o.l !== 0; ground = o.g !== 0; trailOn = o.tr !== 0;
  $("air-lbl").checked = labels; $("air-gnd").checked = ground; $("air-trail").checked = trailOn;
  setLabels();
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
  $("air-card").addEventListener("click", (e) => { if (e.target.id === "air-unsel") select(null); });
  $("air-list").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-h]");
    if (b) select(b.dataset.h, { fly: true });
  });
  $("air-list-box").addEventListener("toggle", () => list());
  $("air-mode").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-w]");
    if (b && (b.dataset.w === "past") !== past) setPast(b.dataset.w === "past");
  });
  $("air-when").addEventListener("change", (e) => {
    const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(e.target.value);
    if (m) seek(ilToUtc(+m[1], +m[2], +m[3], +m[4], +m[5]));
  });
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
