// Peak finder (a tool of the sight mode): from an observer point, the skyline
// panorama all around, with the named peaks and places that can be seen from
// there, where they stand on the horizon.
import { $, fmt, call, latestOnly, eye, geojson, emptyFC, toast, aspectName } from "./util.js";
import { decodePoints } from "./mvt.js";
import * as placenames from "./placenames.js";

let map, shown = false;
let obs = null, obsMarker = null, res = null, items = [];
let center = 0, fov = 100;              // panorama view: centre azimuth and width, degrees
let hoverAz = null, hoverMarker = null;
let compass = false, heading = null;
const pano = $("pano"), cv = $("pano-canvas");
const num = (id) => parseFloat($(id).value);

export function init(m) {
  map = m;
  $("pk-h").oninput = () => { $("pk-h-v").textContent = num("pk-h") + " מ'"; };
  $("pk-h").onchange = () => run();
  $("pk-r").oninput = () => { $("pk-r-v").textContent = num("pk-r") + ' ק"מ'; };
  $("pk-r").onchange = () => run();
  $("pk-places").onchange = () => run();
  $("pk-me").onclick = locate;
  $("pk-clear").onclick = clear;
  // the map's own "my location" button also moves the observer while this tool is open
  $("btn-locate").addEventListener("click", () => { if (shown) locate(); });
  $("pano-close").onclick = () => { pano.hidden = true; };
  $("pano-open").onclick = () => { if (res) { pano.hidden = false; draw(); } };
  const touch = matchMedia("(hover: none)").matches && "DeviceOrientationEvent" in window;
  $("pano-compass").hidden = !touch;
  $("pano-compass").onclick = toggleCompass;
  setupPointer();
  new ResizeObserver(() => { if (!pano.hidden) { prerender(); draw(); } }).observe(cv);
}

export function show(on) {
  shown = on;
  obsMarker && (on && obs ? obsMarker.addTo(map) : obsMarker.remove());
  for (const id of ["x-pk-ray", "x-pk-pts", "x-pk-lbl"]) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  pano.hidden = !(on && res);
  $("pano-open").hidden = !(on && res);
  if (!on) { hoverMarker && hoverMarker.remove(); if (compass) toggleCompass(); }
  else if (res) { prerender(); draw(); }
}

export function onClick(e) { setObserver(e.lngLat); }

export function setObserver(ll, fly = false) {
  obs = { lng: ll.lng, lat: ll.lat };
  if (!obsMarker) {
    obsMarker = new maplibregl.Marker({ element: eye(), draggable: true });
    obsMarker.on("dragend", () => { obs = obsMarker.getLngLat(); run(); });
  }
  obsMarker.setLngLat(obs);
  if (shown) obsMarker.addTo(map);
  if (!res) { center = ((map.getBearing() % 360) + 360) % 360; fov = innerWidth < 760 ? 60 : 100; }
  if (fly) map.flyTo({ center: [obs.lng, obs.lat], zoom: Math.max(map.getZoom(), 12) });
  run();
}

function locate() {
  if (!navigator.geolocation) return toast("הדפדפן לא מאפשר לאתר מיקום", { type: "error" });
  const done = toast("מאתר מיקום...", { type: "loading" });
  navigator.geolocation.getCurrentPosition(
    (p) => done() || setObserver({ lng: p.coords.longitude, lat: p.coords.latitude }, true),
    () => toast("לא היה אפשר לאתר את המיקום", { type: "error" }), { enableHighAccuracy: true, timeout: 15000 });
}

// ---------- names: peaks and places from the OpenMapTiles vector tiles, plus MAPI summits ----------
const tileCache = new Map();
let tileUrl = null;
async function template() {
  if (tileUrl) return tileUrl;
  const src = map.getSource("openmaptiles");
  if (src && src.tiles && src.tiles[0]) return (tileUrl = src.tiles[0]);
  const tj = await fetch(map.getStyle().sources.openmaptiles.url).then((r) => r.json());
  return (tileUrl = tj.tiles[0]);
}
function tileXY(lng, lat, z) {
  const n = 2 ** z, s = Math.sin(lat * Math.PI / 180);
  return [Math.floor((lng + 180) / 360 * n), Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n)];
}
async function tile(z, x, y) {
  const k = z + "/" + x + "/" + y;
  if (!tileCache.has(k)) {
    tileCache.set(k, template().then((t) => fetch(t.replace("{z}", z).replace("{x}", x).replace("{y}", y)))
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((b) => (b ? decodePoints(b, ["mountain_peak", "place"], z, x, y) : []))
      .catch(() => { tileCache.delete(k); return []; }));
  }
  return tileCache.get(k);
}
// finer tiles near the observer (they list more of the small peaks), coarser farther out
async function names(lng, lat, range, places) {
  const jobs = [];
  for (const [z, r] of [[10, Math.min(range, 30000)], [9, Math.min(range, 90000)], [8, range]]) {
    if (z === 9 && range <= 30000) continue;
    if (z === 8 && range <= 90000) continue;
    const dl = r / 111320, dg = dl / Math.cos(lat * Math.PI / 180);
    const [x0, y0] = tileXY(lng - dg, lat + dl, z), [x1, y1] = tileXY(lng + dg, lat - dl, z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push(tile(z, x, y));
  }
  const all = (await Promise.all(jobs)).flat(), seen = new Map();
  for (const f of all) {
    const p = f.props, nm = p["name:he"] || p.name;
    if (!nm) continue;
    let kind;
    if (f.layer === "mountain_peak") { if (p.class && p.class !== "peak" && p.class !== "volcano") continue; kind = "peak"; }
    else { if (!places || !["city", "town", "village"].includes(p.class)) continue; kind = p.class; }
    const key = kind + "|" + nm + "|" + f.lng.toFixed(2) + "," + f.lat.toFixed(2);
    if (!seen.has(key)) seen.set(key, { name: nm, kind, lng: f.lng, lat: f.lat, ele: typeof p.ele === "number" ? p.ele : null });
  }
  const out = [...seen.values()];
  // MAPI summits (placenames.js) add the many hills OSM does not name; an OSM peak
  // within 400 m, or one of the same name within 3 km, is the same summit and wins
  let mapi = [];
  try { mapi = await placenames.near(lng, lat, range, ["peak"]); } catch { /* no names file */ }
  const osmPeaks = out.filter((q) => q.kind === "peak");
  const close = (a, b, m) => Math.hypot((a.lng - b.lng) * 111320 * Math.cos(a.lat * Math.PI / 180), (a.lat - b.lat) * 111320) < m;
  for (const m of mapi) {
    if (osmPeaks.some((q) => close(q, m, 400) || (q.name === m.name && close(q, m, 3000)))) continue;
    out.push({ name: m.name, kind: "peak", lng: m.lng, lat: m.lat, ele: m.ele, mapi: true });
  }
  return out;
}

// ---------- compute ----------
const run = latestOnly(async () => {
  if (!obs) return;
  const range = num("pk-r") * 1000;
  const st = $("pk-stats");
  st.hidden = false; st.innerHTML = '<span class="loading">מחשב את קו הרקיע...</span>';
  $("pk-clear").hidden = false;
  const t0 = performance.now();
  let list = [];
  try { list = await names(obs.lng, obs.lat, range, $("pk-places").checked); } catch { /* no names: still draw the skyline */ }
  // places: a few metres up, for the buildings that stand out on a hill
  const peaks = list.map((p, i) => ({ i, lng: p.lng, lat: p.lat, ele: p.kind === "peak" ? p.ele : null, add: p.kind === "peak" ? 0 : 8 }));
  const r = await call("skyline", { lng: obs.lng, lat: obs.lat, obsH: num("pk-h"), range, step: 0.25, peaks });
  res = r;
  items = r.peaks.map((q) => ({ ...list[q.i], ...q }));
  const vis = items.filter((p) => p.visible);
  const vp = vis.filter((p) => p.kind === "peak").length;
  st.innerHTML = `גובה הקרקע בנקודה: <b>${fmt.m(r.ground)}</b><br>` +
    `נראות <b>${vp}</b> פסגות` + ($("pk-places").checked ? ` ו-<b>${vis.length - vp}</b> יישובים` : "") +
    ` מתוך ${items.length} ברדיוס` +
    `<br><small>${Math.round(performance.now() - t0)} מ"ש` +
    (vis.some((p) => p.mapi) ? ` · ${placenames.CREDIT}` : "") + "</small>";
  renderList(vis);
  mapLayers(vis);
  if (shown) { pano.hidden = false; $("pano-open").hidden = false; prerender(); draw(); }
});

function renderList(vis) {
  const ul = $("pk-list");
  ul.innerHTML = "";
  vis.filter((p) => p.kind === "peak").sort((a, b) => b.h - a.h).slice(0, 40).forEach((p) => {
    const li = document.createElement("li");
    li.innerHTML = `<b></b><span></span>`;
    li.firstChild.textContent = p.name;
    li.lastChild.textContent = `${fmt.m(p.ele ?? p.h)} · ${fmt.km(p.d)} · ${Math.round(p.az)}°`;
    li.onclick = () => { center = p.az; draw(); flyTo(p); };
    ul.appendChild(li);
  });
}

function mapLayers(vis) {
  const fc = { type: "FeatureCollection", features: vis.map((p) => ({
    type: "Feature", properties: { peak: p.kind === "peak" }, geometry: { type: "Point", coordinates: [p.lng, p.lat] } })) };
  geojson(map, "x-pk-pts", fc, [
    { id: "x-pk-pts", type: "circle", paint: { "circle-radius": ["case", ["get", "peak"], 5, 3.5], "circle-color": ["case", ["get", "peak"], "#e8590c", "#1f4fa8"],
      "circle-stroke-color": "#fff", "circle-stroke-width": 1.5, "circle-pitch-alignment": "map" } },
  ]);
  geojson(map, "x-pk-ray", emptyFC, [
    { id: "x-pk-ray", type: "line", paint: { "line-color": "#e8590c", "line-width": 2.5, "line-dasharray": [2, 1.5] } },
  ]);
  if (!shown) for (const id of ["x-pk-ray", "x-pk-pts"]) map.setLayoutProperty(id, "visibility", "none");
}

function flyTo(p) {
  map.flyTo({ center: [p.lng, p.lat], zoom: Math.max(12, Math.min(14, map.getZoom())), essential: true });
}

// destination point from the observer, azimuth (deg) and distance (m)
function dest(az, d) {
  const R = 6371008.8, t = az * Math.PI / 180, la = obs.lat * Math.PI / 180, lo = obs.lng * Math.PI / 180, k = d / R;
  const la2 = Math.asin(Math.sin(la) * Math.cos(k) + Math.cos(la) * Math.sin(k) * Math.cos(t));
  const lo2 = lo + Math.atan2(Math.sin(t) * Math.sin(k) * Math.cos(la), Math.cos(k) - Math.sin(la) * Math.sin(la2));
  return [lo2 * 180 / Math.PI, la2 * 180 / Math.PI];
}

// ---------- panorama drawing ----------
// One column per azimuth sample, painted once into an offscreen canvas
// (heights in the global angle range); the view blits the window it needs.
const LBL = 70, AXIS = 18, ROW = 34;            // label strip on top, compass scale at the bottom (CSS px)
let off = null, vr = null;            // offscreen panorama, vertical range {lo, hi}
const NEAR = [30, 44, 36], MID = [104, 124, 128], FAR = [212, 224, 236];
function distColor(d) {
  // square root of the distance share: spreads the shades over the far ridges too
  const t = Math.max(0, Math.min(1, Math.sqrt(d / res.range)));
  const [A, B, u] = t < 0.45 ? [NEAR, MID, t / 0.45] : [MID, FAR, (t - 0.45) / 0.55];
  return A.map((c, i) => Math.round(c + (B[i] - c) * u));
}
// vertical range fitted to the skyline in (a little more than) the view
function viewRange() {
  let lo = Infinity, hi = -Infinity;
  const half = Math.min(180, fov / 2 + 4);
  for (let a = center - half; a <= center + half; a += res.step) {
    const v = sampleAt(a).a;
    if (v < lo) lo = v; if (v > hi) hi = v;
  }
  const span = Math.max(0.5, hi - lo);
  return { lo: lo - span * 0.9 - 0.15, hi: hi + span * 0.12 + 0.05 };
}
function prerender(force = true) {
  if (!res) return;
  const dpr = devicePixelRatio || 1;
  const H = Math.max(40, Math.round((cv.clientHeight - LBL - AXIS) * dpr));
  const want = viewRange();
  if (!force && off && off.height === H && vr && Math.abs(want.lo - vr.lo) + Math.abs(want.hi - vr.hi) < (vr.hi - vr.lo) * 0.04) return;
  vr = want;
  const N = res.N;
  off = new OffscreenCanvas(N, H);
  const g = off.getContext("2d");
  const img = g.createImageData(N, H), p = img.data;
  const Y = (a) => (1 - (a - vr.lo) / (vr.hi - vr.lo)) * H;
  for (let i = 0; i < N; i++) {
    let prevY = H;
    const s = res.offs[i], e = res.offs[i + 1];
    for (let k = s; k < e; k++) {
      const a = res.ev[k * 2], d = res.ev[k * 2 + 1];
      const y = Math.max(0, Math.round(Y(a)));
      if (y >= prevY) continue;
      const [R, G, B] = distColor(d);
      // a ridge: the top of a nearer layer in front of much farther ground
      const nd = k + 1 < e ? res.ev[k * 2 + 3] : Infinity;
      const ridge = nd > d * 1.35;
      for (let yy = y; yy < prevY; yy++) {
        const j = (yy * N + i) * 4, edge = ridge && yy - y < Math.max(1, dpr);
        p[j] = edge ? R * 0.62 : R; p[j + 1] = edge ? G * 0.62 : G; p[j + 2] = edge ? B * 0.62 : B; p[j + 3] = 255;
      }
      prevY = y;
    }
  }
  g.putImageData(img, 0, 0);
}

const wrap = (a) => ((a % 360) + 360) % 360;
const dAz = (a, b) => ((a - b + 540) % 360) - 180;   // signed difference a - b in (-180, 180]
let hits = [];
function draw() {
  if (!res || pano.hidden) return;
  prerender(false);
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, Hc = cv.clientHeight;
  if (!W || !Hc) return;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(Hc * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(Hc * dpr); }
  const g = cv.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, Hc);
  const th = Hc - LBL - AXIS;                  // terrain area height
  const X = (az) => W / 2 + dAz(az, center) / fov * W;
  const Y = (a) => LBL + (1 - (a - vr.lo) / (vr.hi - vr.lo)) * th;
  // sky
  const sky = g.createLinearGradient(0, 0, 0, LBL + th);
  sky.addColorStop(0, "#8fbfe9"); sky.addColorStop(1, "#eef4f9");
  g.fillStyle = sky; g.fillRect(0, 0, W, LBL + th);
  // terrain: the offscreen strip, wrapped around 360
  g.imageSmoothingEnabled = true;
  const pxPerDeg = W / fov, step = res.step;
  const left = wrap(center - fov / 2);         // azimuth at x = 0
  for (let k = -1; k <= Math.ceil(fov / 360) + 1; k++) {
    // column i covers azimuth [i*step - step/2, i*step + step/2)
    const x0 = (k * 360 - left - step / 2) * pxPerDeg;
    if (x0 > W || x0 + 360 * pxPerDeg < 0) continue;
    g.drawImage(off, 0, 0, off.width, off.height, x0, LBL, 360 * pxPerDeg, th);
  }
  // true horizontal (0°), when it is in the picture
  if (vr.lo < 0 && vr.hi > 0) {
    g.strokeStyle = "rgba(30,60,90,.35)"; g.setLineDash([4, 4]); g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, Y(0)); g.lineTo(W, Y(0)); g.stroke(); g.setLineDash([]);
  }
  // compass scale
  g.fillStyle = "rgba(255,255,255,.92)"; g.fillRect(0, Hc - AXIS, W, AXIS);
  g.fillStyle = "#4a554e"; g.strokeStyle = "#9aa59e"; g.font = "11px system-ui"; g.textAlign = "center";
  const tick = fov > 180 ? 30 : fov > 60 ? 10 : 5;
  const DIRS = { 0: "צ", 45: "צמ", 90: "מז", 135: "דמ", 180: "ד", 225: "דמע", 270: "מע", 315: "צמע" };
  for (let a = Math.floor((center - fov / 2) / tick) * tick; a <= center + fov / 2 + tick; a += tick) {
    const x = X(wrap(a)), w = wrap(a);
    g.beginPath(); g.moveTo(x, Hc - AXIS); g.lineTo(x, Hc - AXIS + (w % 45 ? 4 : 7)); g.stroke();
    const t = DIRS[w] != null ? DIRS[w] : (w % (tick * 2) === 0 || tick >= 30 ? w + "°" : "");
    if (t) { g.font = DIRS[w] != null ? "bold 11px system-ui" : "11px system-ui"; g.fillText(t, x, Hc - 4); }
  }
  // labels: greedy, most important first, in two rows
  hits = [];
  const rows = [[], []], placed = [];
  const vis = items.filter((p) => p.visible && Math.abs(dAz(p.az, center)) < fov / 2 + 2);
  const score = (p) => p.kind === "peak" ? (p.ele ?? p.h) - p.d / 60 + 800 : ({ city: 2200, town: 900, village: 0 }[p.kind] - p.d / 30);
  vis.sort((a, b) => score(b) - score(a));
  g.direction = "rtl";
  for (const p of vis) {
    const x = X(p.az), y = Y(p.a);
    const isPeak = p.kind === "peak";
    const l1 = p.name, l2 = isPeak ? `${fmt.m(p.ele ?? p.h)} · ${fmt.km(p.d)}` : fmt.km(p.d);
    g.font = "bold 12px system-ui"; const w1 = g.measureText(l1).width;
    g.font = "11px system-ui"; const w2 = g.measureText(l2).width;
    const w = Math.max(w1, w2) + 10, h = 30;
    let row = -1;
    for (let r = 0; r < rows.length && row < 0; r++) if (!rows[r].some(([a, b]) => x - w / 2 < b + 3 && x + w / 2 > a - 3)) row = r;
    if (row < 0) continue;
    rows[row].push([x - w / 2, x + w / 2]);
    placed.push({ p, x, y, w, h, row, l1, l2, isPeak });
  }
  // leaders first, then the label boxes over them
  for (const L of placed) {
    const by = 2 + L.row * ROW + L.h;
    g.strokeStyle = L.isPeak ? "rgba(160,60,10,.75)" : "rgba(31,79,168,.7)"; g.lineWidth = 1;
    g.beginPath(); g.moveTo(L.x, Math.min(by, L.y)); g.lineTo(L.x, L.y); g.stroke();
    g.fillStyle = L.isPeak ? "#e8590c" : "#1f4fa8";
    g.beginPath(); g.arc(L.x, L.y, 2.5, 0, Math.PI * 2); g.fill();
  }
  for (const L of placed.slice().sort((a, b) => b.row - a.row)) {
    const bx = L.x - L.w / 2, by = 2 + L.row * ROW;
    g.fillStyle = "rgba(255,255,255,.93)"; g.strokeStyle = L.isPeak ? "rgba(232,89,12,.6)" : "rgba(31,79,168,.5)";
    g.beginPath(); g.roundRect(bx, by, L.w, L.h, 6); g.fill(); g.stroke();
    g.textAlign = "center";
    g.fillStyle = "#1d2420"; g.font = "bold 12px system-ui"; g.fillText(L.l1, L.x, by + 13);
    g.fillStyle = "#5f6b64"; g.font = "11px system-ui"; g.fillText(L.l2, L.x, by + 26);
    hits.push({ x0: bx, x1: bx + L.w, y0: by, y1: by + L.h, p: L.p });
  }
  g.direction = "ltr";
  // hover line
  if (hoverAz != null) {
    const x = X(hoverAz);
    g.strokeStyle = "rgba(232,89,12,.9)"; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(x, LBL - 4); g.lineTo(x, Hc - AXIS); g.stroke();
  }
  // where the phone points
  if (compass && heading != null) {
    g.fillStyle = "#e8590c";
    g.beginPath(); g.moveTo(W / 2 - 7, Hc - AXIS); g.lineTo(W / 2 + 7, Hc - AXIS); g.lineTo(W / 2, Hc - AXIS - 9); g.fill();
  }
  $("pano-info").textContent = hoverAz != null ? hoverText(hoverAz) : `מרכז ${Math.round(wrap(center))}° ${aspectName(wrap(center))} · רוחב ${Math.round(fov)}°`;
}

function sampleAt(az) {
  const i = Math.round(wrap(az) / res.step) % res.N;
  return { a: res.skyA[i], d: res.skyD[i] };
}
function hoverText(az) {
  const s = sampleAt(az);
  return `כיוון ${Math.round(wrap(az))}° ${aspectName(wrap(az))} · קו הרקיע במרחק ${fmt.km(s.d)}, ${s.a.toFixed(2)}° ${s.a >= 0 ? "מעל" : "מתחת ל"}אופק`;
}
function setHover(az) {
  hoverAz = az;
  draw();
  if (az == null || !obs) {
    hoverMarker && hoverMarker.remove();
    map.getSource("x-pk-ray") && map.getSource("x-pk-ray").setData(emptyFC);
    return;
  }
  const s = sampleAt(az), pt = dest(wrap(az), s.d);
  if (!hoverMarker) { const el = document.createElement("div"); el.className = "hover-dot"; hoverMarker = new maplibregl.Marker({ element: el }); }
  hoverMarker.setLngLat(pt).addTo(map);
  map.getSource("x-pk-ray") && map.getSource("x-pk-ray").setData({ type: "Feature", properties: {},
    geometry: { type: "LineString", coordinates: [[obs.lng, obs.lat], pt] } });
}

// drag pans, the wheel (or a pinch) zooms, a tap on a label flies the map there
function setupPointer() {
  const pts = new Map();
  let drag = null, moved = false;
  const azAt = (x) => center + (x / cv.clientWidth - 0.5) * fov;
  cv.addEventListener("pointerdown", (e) => {
    cv.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, e.clientX);
    moved = false;
    drag = { x: e.clientX, c: center, f: fov, d: pts.size === 2 ? Math.abs([...pts.values()][0] - [...pts.values()][1]) : 0 };
  });
  cv.addEventListener("pointermove", (e) => {
    const r = cv.getBoundingClientRect();
    if (!drag) { if (e.pointerType === "mouse") setHover(azAt(e.clientX - r.left)); return; }
    pts.set(e.pointerId, e.clientX);
    if (pts.size === 2 && drag.d) {
      const v = [...pts.values()], d = Math.abs(v[0] - v[1]);
      fov = Math.max(20, Math.min(360, drag.f * drag.d / Math.max(20, d)));
      moved = true; draw(); return;
    }
    const dx = e.clientX - drag.x;
    if (Math.abs(dx) > 4) moved = true;
    if (moved) {
      if (compass) toggleCompass();
      center = wrap(drag.c - dx / cv.clientWidth * fov);
      if (e.pointerType === "mouse") hoverAz = azAt(e.clientX - r.left);
      draw();
    }
  });
  const end = (e) => {
    pts.delete(e.pointerId);
    if (!drag) return;
    if (!moved && e.type === "pointerup") {
      const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      const h = hits.find((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1);
      if (h) flyTo(h.p);
      else setHover(azAt(x));   // a tap shows the direction on the map (on phones there is no hover)
    }
    drag = pts.size ? { x: [...pts.values()][0], c: center, f: fov, d: 0 } : null;
  };
  cv.addEventListener("pointerup", end);
  cv.addEventListener("pointercancel", end);
  cv.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !drag) setHover(null); });
  cv.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { center = wrap(center + e.deltaX / cv.clientWidth * fov); draw(); return; }
    const r = cv.getBoundingClientRect(), x = e.clientX - r.left, a = azAt(x);
    fov = Math.max(20, Math.min(360, fov * Math.exp(e.deltaY * 0.0015)));
    center = wrap(a - (x / cv.clientWidth - 0.5) * fov);   // keep the azimuth under the cursor in place
    hoverAz = a;
    draw();
  }, { passive: false });
}

// ---------- compass (phones) ----------
function onOrient(e) {
  let h = null;
  if (e.webkitCompassHeading != null) h = e.webkitCompassHeading;          // iOS: degrees from north
  else if (e.absolute && e.alpha != null) h = 360 - e.alpha;               // Android: alpha counter-clockwise
  if (h == null) return;
  h = wrap(h + ((screen.orientation && screen.orientation.angle) || 0));
  heading = heading == null ? h : wrap(heading + dAz(h, heading) * 0.25);   // smooth the jitter
  center = heading;
  draw();
}
async function toggleCompass() {
  const btn = $("pano-compass");
  if (compass) {
    compass = false; heading = null;
    removeEventListener("deviceorientationabsolute", onOrient);
    removeEventListener("deviceorientation", onOrient);
    btn.classList.remove("on"); draw();
    return;
  }
  if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
    // iOS asks the user here; other browsers that have the call may answer
    // "denied" and still send the events, so only iOS stops on a refusal
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    let ok = false;
    try { ok = (await DeviceOrientationEvent.requestPermission()) === "granted"; } catch { /* no prompt possible */ }
    if (!ok && ios) return toast("אין הרשאה למצפן", { type: "error" });
  }
  compass = true; btn.classList.add("on");
  if ("ondeviceorientationabsolute" in window) addEventListener("deviceorientationabsolute", onOrient);
  else addEventListener("deviceorientation", onOrient);
  setTimeout(() => { if (compass && heading == null) toast("לא מתקבל כיוון מהמצפן במכשיר הזה", { type: "error" }); }, 2500);
}

function clear() {
  obs = null; res = null; items = [];
  obsMarker && obsMarker.remove();
  hoverMarker && hoverMarker.remove();
  pano.hidden = true;
  $("pano-open").hidden = true; $("pk-clear").hidden = true; $("pk-stats").hidden = true;
  $("pk-list").innerHTML = "";
  if (map.getSource("x-pk-pts")) mapLayers([]);
  if (map.getSource("x-pk-lbl")) map.getSource("x-pk-lbl").setData(emptyFC);
}

// ---------- share link state (see state.js); sight.js passes it through ----------
export function getState() {
  if (!obs) return null;
  return { o: obs, h: num("pk-h"), r: num("pk-r"), p: $("pk-places").checked };
}
export function setState(o) {
  for (const [k, id] of [["h", "pk-h"], ["r", "pk-r"]]) if (Number.isFinite(o[k])) { $(id).value = o[k]; $(id).oninput(); }
  if (o.p != null) $("pk-places").checked = !!o.p;
  if (o.o && o.o.lng != null) setObserver(o.o);
}
