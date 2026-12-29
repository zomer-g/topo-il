// Light and shadow mode: the shadows the terrain casts from the real sun
// position, for any date and time, over the area in view, with a time-lapse
// of the day. The sun position is computed here (the formulas SunCalc uses,
// after the NOAA / Astronomical Algorithms approximations); the shadows are
// swept over the DEM tiles in the analysis worker (sun.worker.js).
import { $, call, latestOnly, setOverlay, toast, UNDER_OVER } from "./util.js";
import { touch } from "./state.js";
import * as buildings from "./buildings.js";
import { light } from "./bldmodels.js";
import { define } from "./numedit.js";

const BEFORE = UNDER_OVER;
const TZ = "Asia/Jerusalem";
let map, active = false, lastUrl = null;
let lastBounds = null, linkBounds = null;   // the computed area; an area from a link, used once
let moved = true;   // the map moved since the last computed area
let playing = false, hsSaved = null, timeMin = 720;   // minutes after midnight, Israel time
let lightSaved = null;   // the map's light for 3D buildings, put back when the mode ends
let blds = [];           // buildings lent by buildings.js (street zoom), for their shadows

// ---------- sun position ----------
const RAD = Math.PI / 180, DAY = 86400000, J1970 = 2440588, J2000 = 2451545, E = RAD * 23.4397;
const toDays = (ms) => ms / DAY - 0.5 + J1970 - J2000;
const fromJulian = (j) => (j + 0.5 - J1970) * DAY;
const meanAnomaly = (d) => RAD * (357.5291 + 0.98560028 * d);
function eclipticLng(M) {
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  return M + C + RAD * 102.9372 + Math.PI;
}
const declination = (L) => Math.asin(Math.sin(L) * Math.sin(E));
const rightAscension = (L) => Math.atan2(Math.sin(L) * Math.cos(E), Math.cos(L));

/** Sun azimuth (degrees from north, clockwise) and altitude (degrees) at a time (ms, UTC). */
export function sunPosition(ms, lat, lng) {
  const d = toDays(ms), L = eclipticLng(meanAnomaly(d));
  const dec = declination(L), ra = rightAscension(L);
  const H = RAD * (280.16 + 360.9856235 * d) + lng * RAD - ra, phi = lat * RAD;
  const alt = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
  return { az: (az / RAD + 180 + 360) % 360, alt: alt / RAD };
}

/** Sunrise, solar noon and sunset (ms, UTC) for the day around `ms`; rise/set null when there is none. */
export function sunTimes(ms, lat, lng) {
  const lw = -lng * RAD, phi = lat * RAD, J0 = 0.0009;
  const n = Math.round(toDays(ms) - J0 - lw / (2 * Math.PI));
  const ds = J0 + lw / (2 * Math.PI) + n;
  const M = meanAnomaly(ds), L = eclipticLng(M), dec = declination(L);
  const transit = (a) => J2000 + a + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  const noon = transit(ds);
  const c = (Math.sin(-0.833 * RAD) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec));
  if (Math.abs(c) > 1) return { noon: fromJulian(noon), rise: null, set: null };
  const set = transit(J0 + (Math.acos(c) + lw) / (2 * Math.PI) + n);
  return { noon: fromJulian(noon), rise: fromJulian(noon - (set - noon)), set: fromJulian(set) };
}

// ---------- Israel time ----------
const partsFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
function tzParts(ms) {
  const o = {};
  for (const p of partsFmt.formatToParts(new Date(ms))) o[p.type] = +p.value;
  return o;
}
const tzOffset = (ms) => { const p = tzParts(ms); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000; };
/** UTC ms of a local Israel time: date "YYYY-MM-DD", minutes after midnight. */
function localToUtc(date, min) {
  const [y, m, d] = date.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, min);
  let t = guess - tzOffset(guess);
  const off2 = tzOffset(t);
  if (guess - off2 !== t) t = guess - off2;
  return t;
}
const localMin = (ms) => { const p = tzParts(ms); return p.hour * 60 + p.minute + p.second / 60; };
const hhmm = (min) => { min = Math.round(min); return String(Math.floor(min / 60) % 24).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0"); };
function todayIL() { const p = tzParts(Date.now()); return p.year + "-" + String(p.month).padStart(2, "0") + "-" + String(p.day).padStart(2, "0"); }
const DIRS = ["צפון", "צפון-מזרח", "מזרח", "דרום-מזרח", "דרום", "דרום-מערב", "מערב", "צפון-מערב"];

// ---------- UI ----------
let day = null;   // { rise, set } in local minutes for the chosen date at the map centre

export function init(m) {
  map = m;
  $("sun-date").value = todayIL();
  $("sun-date").onchange = () => { if (!$("sun-date").value) $("sun-date").value = todayIL(); newDay(); compute(); };
  $("sun-today").onclick = () => { $("sun-date").value = todayIL(); newDay(); setTime(nowOrNoon()); compute(); };
  // building shadows are drawn at once (about 2 ms), not after the terrain's worker pass
  $("sun-t").oninput = () => { stop(); timeMin = +$("sun-t").value; drawBuildings(showSun()); compute(); };
  $("sun-play").onclick = () => (playing ? stop() : play());
  // a typed time: "14:30", "14.30" or "14"
  define("sun-t", { parse: (t) => { const m = String(t).trim().match(/^(\d{1,2})(?:[:.](\d{1,2}))?$/); return m && +m[1] < 24 && +(m[2] || 0) < 60 ? +m[1] * 60 + +(m[2] || 0) : null; } });
  $("sun-bld").onchange = () => { lendBuildings(); drawBuildings(sunNow()); touch(); };
  map.on("moveend", () => { moved = true; if (active && !playing) { newDay(true); compute(); } });
}

export function activate() {
  // keep the map's own slope-shading light, to put back when the mode ends
  if (map.getLayer("hillshade")) {
    // MapLibre's defaults when the style leaves them out
    hsSaved = [["direction", 335], ["altitude", 45]].map(([k, d]) => map.getPaintProperty("hillshade", "hillshade-illumination-" + k) ?? d);
  }
  active = true;
  lightSaved = map.getLight ? map.getLight() : null;
  lendBuildings();
  if (!day) { newDay(); setTime(nowOrNoon()); }
  if (map.getLayer("x-sun")) map.setLayoutProperty("x-sun", "visibility", "visible");
  compute();
}
export function deactivate() {
  active = false;
  stop();
  buildings.borrow(null);
  blds = [];
  if (map.getLayer("x-sun")) map.setLayoutProperty("x-sun", "visibility", "none");
  if (map.getLayer("x-sun-bld")) map.setLayoutProperty("x-sun-bld", "visibility", "none");
  if (lightSaved) map.setLight(lightSaved);
  if (hsSaved && map.getLayer("hillshade")) {
    map.setPaintProperty("hillshade", "hillshade-illumination-direction", hsSaved[0]);
    map.setPaintProperty("hillshade", "hillshade-illumination-altitude", hsSaved[1]);
  }
}

const centre = () => map.getCenter();
// the chosen day's sunrise and sunset at the map centre set the time slider's range
function newDay(keep = false) {
  const c = centre(), date = $("sun-date").value;
  const t = sunTimes(localToUtc(date, 12 * 60), c.lat, c.lng);
  day = t.rise ? { rise: localMin(t.rise), set: localMin(t.set), noon: localMin(t.noon) } : { rise: 0, set: 1439, noon: 720 };
  const s = $("sun-t"), cur = +s.value;
  s.min = Math.floor(day.rise / 5) * 5;
  s.max = Math.ceil(day.set / 5) * 5;
  if (keep) s.value = cur;   // a range keeps its value only inside min..max
  $("sun-rise").textContent = t.rise ? hhmm(day.rise) : "-";
  $("sun-set").textContent = t.set ? hhmm(day.set) : "-";
  const len = day.set - day.rise;
  $("sun-len").textContent = Math.floor(len / 60) + ":" + String(Math.round(len % 60)).padStart(2, "0") + " שע'";
  showSun();
}
function nowOrNoon() {
  if ($("sun-date").value === todayIL()) {
    const m = localMin(Date.now());
    if (m > day.rise + 10 && m < day.set - 10) return m;
  }
  return day.noon;
}
function setTime(min) {
  // past the slider's ends (a link's night time) the value is kept, not clamped
  $("sun-t").value = min;
  timeMin = min;
  showSun();
}

// current sun at the map centre, shown in the panel
function sunNow() {
  const c = centre();
  return sunPosition(localToUtc($("sun-date").value, timeMin), c.lat, c.lng);
}
function showSun() {
  const s = sunNow();
  $("sun-t-v").textContent = hhmm(timeMin);
  $("sun-alt").textContent = s.alt.toFixed(1) + "°";
  $("sun-az").textContent = Math.round(s.az) + "° " + DIRS[Math.round(s.az / 45) % 8];
  $("sun-night").hidden = s.alt > 0;
  // MapLibre's slope shading lit from the same sun
  if (active && map.getLayer("hillshade")) {
    map.setPaintProperty("hillshade", "hillshade-illumination-direction", Math.round(s.az) % 360);
    map.setPaintProperty("hillshade", "hillshade-illumination-altitude", Math.max(5, Math.min(90, s.alt)));
  }
  // 3D buildings lit from the same sun (position: radial, azimuth from north, polar from overhead)
  if (active) light(s.az, s.alt);
  if (active) map.setLight({ anchor: "map", color: "#ffffff", intensity: 0.5, position: [1.15, s.az, Math.max(0, Math.min(90, 90 - s.alt))] });
  return s;
}

// the visible area, without the far horizon when the map is tilted
function viewBounds() {
  const c = map.getCanvas(), w = c.clientWidth, h = c.clientHeight;
  const top = map.getPitch() > 35 ? h * 0.3 : 0;
  const pts = [[0, top], [w, top], [w, h], [0, h], [w / 2, top]].map((p) => map.unproject(p));
  let W = Infinity, S = Infinity, E2 = -Infinity, N = -Infinity;
  for (const p of pts) { W = Math.min(W, p.lng); E2 = Math.max(E2, p.lng); S = Math.min(S, p.lat); N = Math.max(N, p.lat); }
  return [W, S, E2, N];
}

const compute = latestOnly(async () => {
  if (!active) return;
  const s = showSun();
  drawBuildings(s);
  // the same area until the map moves (or, while playing, until it stops)
  const bounds = linkBounds || ((playing || !moved) && lastBounds) || viewBounds();
  if (!linkBounds && !playing) moved = false;
  linkBounds = null;
  if (s.alt <= 0) {
    // night: no direct sunlight anywhere, so no shadows to draw
    if (map.getLayer("x-sun")) map.setLayoutProperty("x-sun", "visibility", "none");
    $("sun-frac").textContent = "-";
    lastBounds = bounds;
    touch();
    return;
  }
  const prog = $("sun-prog");
  const slow = setTimeout(() => (prog.hidden = false), 400);
  try {
    const r = await call("sunShadow", { bounds, az: s.az, alt: s.alt, maxPx: 1400 });
    const url = URL.createObjectURL(r.blob);
    setOverlay(map, "x-sun", url, r.coordinates, map.getLayer(BEFORE) ? BEFORE : undefined, 0.85);
    map.setLayoutProperty("x-sun", "visibility", active ? "visible" : "none");
    if (lastUrl) setTimeout(((u) => () => URL.revokeObjectURL(u))(lastUrl), 1500);
    lastUrl = url;
    lastBounds = bounds;
    $("sun-frac").textContent = Math.round(r.shadeFrac * 100) + "%";
    touch();
  } catch (e) {
    stop();
    toast("החישוב נכשל: " + e.message, { type: "error" });
  } finally {
    clearTimeout(slow);
    prog.hidden = true;
  }
});

// ---------- building shadows ----------
// Footprints and heights come from the buildings mode (OSM footprints, floors from
// OVER's gazetteer, OSM heights otherwise). Each building's shadow on flat ground
// at its base: the footprint swept away from the sun by height / tan(altitude).
// A building with a 3D model from its permit drawing is the model instead, floor by floor
// (a balcony from its own bottom up), whether the models layer is on or not.
// Drawn opaque on one canvas and shown at one opacity, so overlaps do not darken.
function lendBuildings() {
  buildings.borrow(active && $("sun-bld").checked ? lent : null);
  if (!$("sun-bld").checked) { blds = []; $("sun-bm").hidden = true; }
}
function lent(list, { models = 0, noModels } = {}) {
  blds = list;
  const s = showSun(), n = $("sun-bm");
  n.textContent = noModels === true ? "המודלים התלת-ממדיים לא נטענו, והצל לפי הגובה המשוער של הבניינים."
    : [models === 1 ? "בניין אחד כאן מוצג לפי מודל תלת-ממדי, וגם הצל שלו."
      : models ? `${models} בניינים כאן מוצגים לפי מודל תלת-ממדי, וגם הצל שלהם.` : "",
    noModels === 1 ? "מודל אחד לא נטען, והצל שם לפי הגובה המשוער." : noModels ? `${noModels} מודלים לא נטענו, והצל שם לפי הגובה המשוער.` : ""].filter(Boolean).join(" ");
  n.hidden = !noModels && !models;
  drawBuildings(s);
}
const mx = (lng) => (lng + 180) / 360;
const my = (lat) => { const r = lat * RAD; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2; };
const myInv = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD;
// Footprints in Mercator units, worked out once per list of buildings; only the sweep
// away from the sun is redone for each sun position.
let fpCache = null;
function footprints() {
  if (fpCache && fpCache.list === blds) return fpCache;
  const polys = (g) => (g.type === "MultiPolygon" ? g.coordinates : [g.coordinates]);
  const lat0 = polys(blds[0].geometry)[0][0][0][1];
  const items = [];
  for (const f of blds) {
    const { h, b = 0 } = f.properties;
    if (!(h > 0)) continue;
    for (const p of polys(f.geometry)) items.push({ h, b, rings: p.map((ring) => {
      const a = new Float64Array(ring.length * 2 + 2);     // closed, also when the ring is not
      ring.concat([ring[0]]).forEach(([x, y], i) => { a[2 * i] = mx(x); a[2 * i + 1] = my(y); });
      return a;
    }) });
  }
  return (fpCache = { list: blds, lat0, mPerUnit: 40075016 * Math.cos(lat0 * RAD), items });
}
// The picture is drawn straight into the canvas of a MapLibre canvas source and handed
// to the GPU as it is, with no PNG encoding: the encoded pictures (toBlob, done by the
// browser in idle time) came 0.6 to 2 s apart during playback, so the shadows jumped.
let shadowCv = null, shadowCoords = "";
function drawBuildings(s) {
  const show = active && $("sun-bld").checked && s.alt > 0.5 && blds.length > 0;
  if (!show) { if (map.getLayer("x-sun-bld")) map.setLayoutProperty("x-sun-bld", "visibility", "none"); return; }
  const { items, mPerUnit } = footprints();
  if (!items.length) return;
  const tan = Math.tan(s.alt * RAD), sa = Math.sin(s.az * RAD), ca = Math.cos(s.az * RAD);
  // the shadow's offset per metre of length, in Mercator units (y grows southward)
  const ux = -sa / mPerUnit, uy = ca / mPerUnit;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const offs = new Float64Array(items.length * 4);
  items.forEach(({ h, b, rings: [a] }, k) => {
    const len = Math.min(h / tan, 1500);   // metres; a low sun casts very long shadows
    const dx = ux * len, dy = uy * len, low = Math.min(b / tan, 1500);
    offs.set([ux * low, uy * low, dx, dy], 4 * k);
    for (let i = 0; i < a.length; i += 2) {
      const x = a[i], y = a[i + 1];
      x0 = Math.min(x0, x, x + dx); x1 = Math.max(x1, x, x + dx);
      y0 = Math.min(y0, y, y + dy); y1 = Math.max(y1, y, y + dy);
    }
  });
  // about half a metre per pixel, at most one picture pixel per screen pixel at this zoom
  // and at most 2048 pixels a side (a canvas to clear and upload on every frame)
  const screen = 512 * Math.pow(2, map.getZoom()) * (window.devicePixelRatio || 1);
  const scale = Math.min(mPerUnit / 0.5, screen, 2048 / Math.max(x1 - x0, 1e-12), 2048 / Math.max(y1 - y0, 1e-12));
  const W = Math.max(1, Math.ceil((x1 - x0) * scale)), H = Math.max(1, Math.ceil((y1 - y0) * scale));
  const cv = shadowCv || (shadowCv = document.createElement("canvas"));
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const ctx = cv.getContext("2d");
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "rgb(22,26,62)";
  // per shape: its outline (holes left open) at its bottom and at its top, and the sweep of its walls
  // between them. The sweeps are one path, all turned the same way, so that they add up and cut no holes.
  const trace = (p) => { ctx.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]); ctx.closePath(); };
  items.forEach(({ rings }, k) => {
    const ax = offs[4 * k], ay = offs[4 * k + 1], bx = offs[4 * k + 2], by = offs[4 * k + 3];
    const at = (dx, dy) => rings.map((a) => {
      const o = new Float64Array(a.length);
      for (let i = 0; i < a.length; i += 2) { o[i] = (a[i] + dx - x0) * scale; o[i + 1] = (a[i + 1] + dy - y0) * scale; }
      return o;
    });
    const A = at(ax, ay), wx = (bx - ax) * scale, wy = (by - ay) * scale;
    ctx.beginPath(); A.forEach(trace); ctx.fill("evenodd");
    ctx.beginPath(); at(bx, by).forEach(trace); ctx.fill("evenodd");
    ctx.beginPath();
    for (const a of A) for (let i = 0; i + 3 < a.length; i += 2) {
      let x = a[i], y = a[i + 1], u = a[i + 2], v = a[i + 3];
      if ((u - x) * wy - (v - y) * wx < 0) [x, y, u, v] = [u, v, x, y];
      ctx.moveTo(x, y); ctx.lineTo(u, v); ctx.lineTo(u + wx, v + wy); ctx.lineTo(x + wx, y + wy); ctx.closePath();
    }
    ctx.fill();
  });
  const X1 = x0 + W / scale, Y1 = y0 + H / scale;
  const coords = [[x0 * 360 - 180, myInv(y0)], [X1 * 360 - 180, myInv(y0)], [X1 * 360 - 180, myInv(Y1)], [x0 * 360 - 180, myInv(Y1)]];
  const src = map.getSource("x-sun-bld");
  if (!src) {
    map.addSource("x-sun-bld", { type: "canvas", canvas: cv, coordinates: coords, animate: false });
    map.addLayer({ id: "x-sun-bld", type: "raster", source: "x-sun-bld", paint: { "raster-opacity": 0.62, "raster-fade-duration": 0, "raster-resampling": "linear" } }, map.getLayer(BEFORE) ? BEFORE : undefined);
  } else {
    const key = JSON.stringify(coords);
    if (key !== shadowCoords) src.setCoordinates(coords);
    // play() then pause() uploads the canvas to the GPU at once (pause runs prepare)
    if (src.play) { src.play(); src.pause(); }
    // with 3D terrain, raster layers are drawn into textures that are kept until a source
    // says it changed; a canvas source does not, so drop them (an image source did this)
    const tm = map.terrain && (map.terrain.tileManager || map.terrain.sourceCache);
    if (tm && tm.freeRtt) tm.freeRtt();
    map.triggerRepaint();
  }
  shadowCoords = JSON.stringify(coords);
  map.setLayoutProperty("x-sun-bld", "visibility", "visible");
}

// ---------- time-lapse ----------
const STEP = 6;   // minutes of sun time per frame
async function play() {
  playing = true;
  $("sun-play").classList.add("on");
  $("sun-play").textContent = "עצירה";
  if (!lastBounds) lastBounds = viewBounds();
  const altAt = (min) => { const c = centre(); return sunPosition(localToUtc($("sun-date").value, min), c.lat, c.lng).alt; };
  // at the end of the day (or before sunrise) start again from the first light
  if (altAt(timeMin + STEP) <= 0.2 || timeMin < day.rise) {
    timeMin = Math.floor(day.rise);
    while (altAt(timeMin) <= 0.2 && timeMin < day.set) timeMin++;
  }
  while (playing && active) {
    $("sun-t").value = timeMin;
    const t0 = performance.now();
    await compute();
    await new Promise((r) => setTimeout(r, Math.max(30, 120 - (performance.now() - t0))));
    if (!playing) break;
    // stop on the last frame with the sun still above the horizon
    if (altAt(timeMin + STEP) <= 0.2) break;
    timeMin += STEP;
  }
  stop();
  // the map moved while playing: now follow it
  if (moved && active) { newDay(true); compute(); }
}
function stop() {
  if (!playing) return;
  playing = false;
  $("sun-play").classList.remove("on");
  $("sun-play").textContent = "מהלך היום";
}

// ---------- share link state (see state.js) ----------
// d: date, t: minutes after midnight (Israel time), r: the computed area's SW and NE corners
export function getState() {
  const o = { d: $("sun-date").value, t: Math.round(timeMin), b: $("sun-bld").checked ? null : 0 };
  if (lastBounds) {
    const [w, s, e, n] = lastBounds;
    o.r = [{ lng: w, lat: s }, { lng: e, lat: n }];
  }
  return o;
}
export function setState(o, ctx = {}) {
  if (typeof o.d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.d)) $("sun-date").value = o.d;
  if (o.b === 0) { $("sun-bld").checked = false; lendBuildings(); }
  const r = Array.isArray(o.r) && o.r.length === 2 ? o.r : null;
  if (r) {
    linkBounds = [r[0].lng, r[0].lat, r[1].lng, r[1].lat];
    if (!ctx.camera) map.fitBounds([[r[0].lng, r[0].lat], [r[1].lng, r[1].lat]], { padding: 30, duration: 0 });
  }
  newDay();
  setTime(Number.isFinite(o.t) ? Math.max(0, Math.min(1439, o.t)) : nowOrNoon());
  compute();
}
