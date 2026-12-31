// Terrain cross-section (חתך): along a line drawn in explore mode (clicks or a
// freehand drag, with draggable points) or along a bike route from ride mode.
// The line is sampled at the DEM resolution in the analysis worker.
import { $, fmt, toast, call, latestOnly, geojson, emptyFC } from "./util.js";
import * as tunnels from "./tunnels.js";
import { drawSection, drawLegend } from "./section-chart.js";

const MAX_SAMPLES = 6000;
const VES = ["auto", "1", "2", "5"];
let map, opts = {};
let owner = null;              // mode the section belongs to: "explore" | "ride"
let mode = "explore";          // the app's current mode
let drawing = false, freehand = false;
let verts = [], markers = [];  // the drawn line
let routeCoords = null, title = "";
let data = null, geom = null, hover = -1, hoverMarker = null;
let ve = VES.includes(localStorage.getItem("topo-sec-ve")) ? localStorage.getItem("topo-sec-ve") : "auto";
let stroke = null, strokeLL = null, suppressClickUntil = 0;   // the freehand stroke on screen, and on the map
const phone = matchMedia("(max-width: 760px)");

// ---------- UI ----------
function buildUI() {
  const panel = document.createElement("div");
  panel.id = "section"; panel.className = "dock"; panel.hidden = true;
  panel.innerHTML = `
    <div class="ph"><b id="sec-title">חתך שטח</b><span class="info"></span>
      <div class="seg" id="sec-ve" title="הגזמת הגובה בגרף">${VES.map((v) => `<button data-ve="${v}">${v === "auto" ? "מותאם" : v + "×"}</button>`).join("")}</div>
      <button class="btn ghost" id="sec-png" title="הורדת הגרף כתמונה">PNG</button>
      <button class="btn ghost" id="sec-csv" title="הורדת הנקודות כטבלה">CSV</button>
      <button id="sec-close" class="x" aria-label="סגירה" title="סגירה"></button></div>
    <div class="sec-stats" id="sec-stats"></div>
    <canvas id="sec-canvas"></canvas>`;
  document.body.appendChild(panel);

  const box = document.createElement("div");
  box.className = "sec-tool";
  box.innerHTML = `
    <button class="btn ghost" id="sec-start">חתך שטח לאורך קו</button>
    <div id="sec-draw" hidden>
      <h3 class="sub">חתך שטח</h3>
      <p class="hint" id="sec-hint"></p>
      <label class="chk" id="sec-free-row"><input type="checkbox" id="sec-free"> ציור חופשי בגרירה</label>
      <div class="actions">
        <button class="btn" id="sec-done">סיום</button>
        <button class="btn quiet" id="sec-undo">ביטול נקודה</button>
        <button class="btn quiet end" id="sec-clear">ניקוי</button>
      </div>
    </div>`;
  const sec = document.querySelector('[data-panel="explore"]');
  sec.insertBefore(box, sec.querySelector(".panel-foot"));
}

export function init(m, o = {}) {
  map = m; opts = o;
  buildUI();
  $("sec-start").onclick = () => { clearAll(); owner = "explore"; startDrawing(); };
  $("sec-done").onclick = () => (drawing ? finishDrawing() : startDrawing());
  $("sec-undo").onclick = () => { verts.pop(); syncVerts(); compute(); };
  $("sec-clear").onclick = () => { clearAll(); };
  $("sec-close").onclick = () => clearAll();
  $("sec-free").onchange = (e) => setFreehand(e.target.checked);
  document.querySelectorAll("#sec-ve button").forEach((b) => (b.onclick = () => {
    ve = b.dataset.ve; localStorage.setItem("topo-sec-ve", ve); syncVe(); render();
  }));
  syncVe();
  $("sec-png").onclick = exportPng;
  $("sec-csv").onclick = exportCsv;

  const cv = $("sec-canvas");
  const onPtr = (e) => { if (data && geom) setHover(indexAtX(e.clientX - cv.getBoundingClientRect().left)); };
  cv.addEventListener("pointermove", onPtr);
  cv.addEventListener("pointerdown", onPtr);
  cv.addEventListener("pointerleave", () => setHover(-1));
  new ResizeObserver(() => render()).observe(cv);

  map.on("dblclick", (e) => {
    if (!drawing) return;
    e.preventDefault();
    // the two clicks of a double click each added a point; keep one
    while (verts.length > 1 && nearPx(verts[verts.length - 1], verts[verts.length - 2], 8)) verts.pop();
    syncVerts(); finishDrawing();
  });

  // freehand: drag on the map to draw
  const cont = map.getCanvasContainer();
  cont.addEventListener("pointerdown", (e) => {
    if (!drawing || !freehand || e.button !== 0 || e.target.closest(".maplibregl-marker")) return;
    e.stopPropagation();
    stroke = [xy(e)];
    strokeLL = [map.unproject(stroke[0]).toArray()];
    cont.setPointerCapture(e.pointerId);
  }, true);
  cont.addEventListener("pointermove", (e) => {
    if (!stroke) return;
    const p = xy(e), q = stroke[stroke.length - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 3) return;
    stroke.push(p);
    // each point is placed on the map once: over 3D terrain every unproject reads the GPU,
    // and redoing the whole stroke on each move grew slower as it got longer (docs/perf-audit.md #10)
    strokeLL.push(map.unproject(p).toArray());
    map.getSource("x-section") && map.getSource("x-section").setData(lineFC([...verts.map((v) => [v.lng, v.lat]), ...strokeLL]));
  }, true);
  const end = () => {
    if (!stroke) return;
    const s = stroke; stroke = null; strokeLL = null;
    if (s.length < 3) return;
    suppressClickUntil = performance.now() + 400;
    for (const p of simplify(s)) { const ll = map.unproject(p); verts.push({ lng: ll.lng, lat: ll.lat }); }
    syncVerts(); compute();
  };
  cont.addEventListener("pointerup", end, true);
  cont.addEventListener("pointercancel", end, true);
}

function syncVe() {
  document.querySelectorAll("#sec-ve button").forEach((b) => b.classList.toggle("on", b.dataset.ve === ve));
}

function syncTool() {
  const has = owner === "explore" && (drawing || verts.length > 0);
  $("sec-start").hidden = has;
  $("sec-draw").hidden = !has;
  $("sec-free-row").hidden = !drawing;
  $("sec-undo").hidden = !drawing;
  $("sec-done").textContent = drawing ? "סיום" : "הוספת נקודות";
  $("sec-done").disabled = drawing && verts.length < 2;
  $("sec-hint").textContent = !drawing
    ? (matchMedia("(hover: none)").matches ? "גררו נקודה כדי להזיז אותה. נגיעה בגרף מראה את המקום על הקו."
      : "גררו נקודה כדי להזיז אותה. ריחוף מעל הקו או הגרף מראה את המקום בשניהם.")
    : freehand ? "גררו על המפה כדי לצייר את הקו. אפשר לצייר כמה קטעים ברצף."
    : verts.length < 2 ? "לחצו על המפה כדי להוסיף נקודות לאורך הקו."
    : "עוד נקודות, או לחיצה כפולה או \"סיום\" כדי לסיים.";
}

// ---------- drawing ----------
function startDrawing() {
  drawing = true;
  map.doubleClickZoom.disable();
  map.getCanvas().style.cursor = "crosshair";
  ensureLayers();
  setFreehand($("sec-free").checked);
  syncTool();
}
function finishDrawing() {
  if (!drawing) return;
  drawing = false;
  setFreehand(false, true);
  map.getCanvas().style.cursor = "";
  setTimeout(() => map.doubleClickZoom.enable(), 350);
  if (verts.length < 2) { clearAll(); return; }
  syncTool();
  if (phone.matches && opts.sheetMin) opts.sheetMin(true);
}
function setFreehand(on, keepBox) {
  freehand = on && drawing;
  if (!keepBox) $("sec-free").checked = on;
  freehand ? map.dragPan.disable() : map.dragPan.enable();
  map.getCanvasContainer().style.touchAction = freehand ? "none" : "";
  syncTool();
}

// map click from main.js; returns true when the section used it
export function onMapClick(e) {
  const t = e.originalEvent && e.originalEvent.target;
  if (t && t.closest && t.closest(".sec-vtx")) return true;
  if (!drawing) return false;
  if (freehand || performance.now() < suppressClickUntil) return true;
  verts.push({ lng: e.lngLat.lng, lat: e.lngLat.lat });
  syncVerts(); compute();
  return true;
}

function syncVerts() {
  while (markers.length > verts.length) markers.pop().remove();
  verts.forEach((v, i) => {
    let mk = markers[i];
    if (!mk) {
      const el = document.createElement("div");
      el.className = "sec-vtx";
      mk = new maplibregl.Marker({ element: el, draggable: true });
      mk.on("drag", () => { const ll = mk.getLngLat(); verts[markers.indexOf(mk)] = { lng: ll.lng, lat: ll.lat }; drawLine(); compute(); });
      el.addEventListener("contextmenu", (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        verts.splice(markers.indexOf(mk), 1); syncVerts(); compute();
      });
      markers[i] = mk;
    }
    mk.getElement().classList.toggle("end", i === 0 || i === verts.length - 1);
    mk.setLngLat(v);
    if (shown()) mk.addTo(map); else mk.remove();
  });
  drawLine();
  syncTool();
}

// ---------- map layers ----------
function lineFC(coords) {
  return coords.length < 2 ? emptyFC : { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } }] };
}
function ensureLayers() {
  if (map.getSource("x-section")) return;
  geojson(map, "x-section", emptyFC, [
    { id: "x-section-casing", type: "line", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 6 } },
    { id: "x-section-line", type: "line", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#6b3fa0", "line-width": 3 } },
    { id: "x-section-hit", type: "line", paint: { "line-color": "#000", "line-opacity": 0, "line-width": 22 } },
  ]);
  map.on("mousemove", "x-section-hit", (e) => {
    if (!data || !shown() || drawing && freehand) return;
    setHover(nearest(e.lngLat), true);
  });
  map.on("mouseleave", "x-section-hit", () => setHover(-1));
}
function drawLine() {
  if (!map.getSource("x-section")) return;
  const coords = routeCoords || verts.map((v) => [v.lng, v.lat]);
  map.getSource("x-section").setData(lineFC(coords));
  // a route or an imported track is already drawn by its own module: keep only the hover target
  const vis = shown() ? "visible" : "none", own = routeCoords ? "none" : vis;
  map.setLayoutProperty("x-section-casing", "visibility", own);
  map.setLayoutProperty("x-section-line", "visibility", own);
  map.setLayoutProperty("x-section-hit", "visibility", vis);
}

// ---------- state ----------
const shown = () => owner != null && owner === mode;

export function onMode(m) {
  if (drawing && m !== "explore") finishDrawing();
  mode = m;
  refresh();
}
function refresh() {
  const s = shown();
  markers.forEach((mk) => (s ? mk.addTo(map) : mk.remove()));
  drawLine();
  $("section").hidden = !(s && data);
  document.body.classList.toggle("section-open", s && !!data);
  if (!s) setHover(-1);
  else render();
}

function clearAll() {
  if (drawing) { drawing = false; setFreehand(false); map.getCanvas().style.cursor = ""; setTimeout(() => map.doubleClickZoom.enable(), 350); }
  verts = []; syncVerts();
  owner = null; routeCoords = null; data = null; busy++;
  refresh();
  syncTool();
}

// a section of a given line ([[lng, lat, ...], ...]): a route in ride mode,
// or an imported track (tracks.js) in explore mode
export function openRoute(label, coords, o = "ride") {
  clearAll();
  owner = o; title = "חתך: " + label;
  routeCoords = coords.map((p) => [p[0], p[1]]);
  ensureLayers();
  compute();
  if (phone.matches && opts.sheetMin) opts.sheetMin(true);
}
export function isOpen(o) { return owner === o && (o !== "ride" || routeCoords != null); }
export function close(o) { if (owner === o) clearAll(); }

// ---------- sampling ----------
let busy = 0;
const compute = latestOnly(async () => {
  const my = ++busy;
  const coords = routeCoords || verts.map((v) => [v.lng, v.lat]);
  if (!coords || coords.length < 2) { data = null; refresh(); return; }
  if (!routeCoords) title = "חתך שטח";
  const r = await sample(coords, MAX_SAMPLES);
  if (my !== busy) return;
  data = r;
  refresh();
  // tunnels along the line, in place of the ground above them: an estimate, and shown as one
  if (!r) return;
  const tun = await tunnels.along(r);
  if (my === busy && data === r && tun) { r.tun = tun; refresh(); }
});

// one sample per DEM cell (about 8 m at z13), fewer on very long lines
async function sample(coords, maxSamples) {
  let len = 0;
  for (let i = 1; i < coords.length; i++) len += hav(coords[i - 1], coords[i]);
  if (len < 1) return null;
  const lat = coords[0][1] * Math.PI / 180;
  const cell = 2 * Math.PI * 6378137 * Math.cos(lat) / (512 * 2 ** (opts.maxzoom || 13));
  const step = Math.max(cell, len / maxSamples);
  return analyse(await call("profile", { coords: coords.map((p) => [p[0], p[1]]), step }), step);
}
/** The sampled profile of a line (embedapi.js): { pts, dist, ele, grade, stats }, or null when too short. */
export const profileLine = (coords, maxSamples) => sample(coords, maxSamples);
/** Length, climb, descent, lowest and highest point of a line, from the DEM (the same numbers the section shows). */
export async function measure(coords) {
  const r = await sample(coords, 3000);
  return r ? r.stats : null;
}

function analyse({ pts, dist, ele }, step) {
  const n = dist.length, grade = new Float64Array(n);
  // grade over a window of about 30 m (at least a few samples), in the direction of the line
  const W = Math.max(15, step * 1.5);
  let j0 = 0, j1 = 0;
  for (let i = 0; i < n; i++) {
    while (dist[i] - dist[j0] > W) j0++;
    while (j1 < n - 1 && dist[j1] - dist[i] < W) j1++;
    const dd = dist[j1] - dist[j0];
    const a = ele[j0], b = ele[j1];
    grade[i] = dd > 2 && !Number.isNaN(a) && !Number.isNaN(b) ? (b - a) / dd * 100 : 0;
  }
  let min = Infinity, max = -Infinity, iMin = -1, iMax = -1, up = 0, down = 0, ref = NaN, gUp = 0, gDown = 0, valid = 0;
  for (let i = 0; i < n; i++) {
    const e = ele[i];
    if (Number.isNaN(e)) continue;
    valid++;
    if (e < min) { min = e; iMin = i; }
    if (e > max) { max = e; iMax = i; }
    // climb and descent with a 1 m hysteresis so DEM noise does not add up
    if (Number.isNaN(ref)) ref = e;
    else if (e - ref >= 1) { up += e - ref; ref = e; }
    else if (ref - e >= 1) { down += ref - e; ref = e; }
    gUp = Math.max(gUp, grade[i]); gDown = Math.min(gDown, grade[i]);
  }
  if (!valid) { min = max = 0; }
  return { pts, dist, ele, grade, stats: { min, max, iMin, iMax, up, down, gUp, gDown, length: dist[n - 1], step, valid, n } };
}

// ---------- chart ----------
function render() {
  const cv = $("sec-canvas");
  if (!data || $("section").hidden) return;
  const w = cv.clientWidth, h = cv.clientHeight;
  if (!w || !h) return;
  const dpr = devicePixelRatio || 1;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const g = cv.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  geom = drawSection(g, w, h, data, { ve: ve === "auto" ? "auto" : +ve, compact: w < 520, hover });
  $("sec-title").textContent = title;
  $("sec-stats").innerHTML = statsHtml();
}

function statsHtml() {
  const s = data.stats;
  if (!s.valid) return "<span>אין נתוני גובה לאורך הקו</span>";
  const pct = (v) => (v > 0 ? "+" : "") + v.toFixed(0) + "%";
  const veTxt = ve === "auto" ? "הגזמה ×" + fmtVe(geom.veEff) : ve === "1" ? "קנה מידה אמיתי" : "הגזמה ×" + ve;
  return [
    ["אורך", fmt.km(s.length)], ["נמוך", fmt.m(s.min)], ["גבוה", fmt.m(s.max)],
    ["עלייה", fmt.m(s.up)], ["ירידה", fmt.m(s.down)], ["שיפוע מרבי", pct(s.gUp) + " / " + pct(s.gDown)],
  ].concat(data.tun && data.tun.names.length ? [["דרך המנהרה, לפי גובה משוער: עלייה", fmt.m(data.tun.up)], ["ירידה", fmt.m(data.tun.down)]] : [])
    .map(([k, v]) => `<span>${k} <b>${v}</b></span>`).join("") + (data.tun && data.tun.blind.length ? `<span>${data.tun.blind.map(tunnels.esc).join(", ")}: אין לנו הערכת גובה, והחתך מראה את הקרקע שמעל</span>` : "") + `<span class="ve">${veTxt}</span>`;
}
const fmtVe = (v) => (v >= 10 ? Math.round(v) : v.toFixed(1)).toLocaleString("he-IL");

function indexAtX(x) {
  const { x0, x1, sx } = geom;
  if (x > x0 + 4 || x < x1 - 4) return -1;
  const d = Math.min(data.stats.length, Math.max(0, (x0 - x) / sx));
  return nearestDist(d);
}
function nearestDist(d) {
  const a0 = data.dist;
  let a = 0, b = a0.length - 1;
  while (b - a > 1) { const m = (a + b) >> 1; a0[m] < d ? (a = m) : (b = m); }
  return Math.abs(a0[a] - d) < Math.abs(a0[b] - d) ? a : b;
}
function nearest(ll) {
  const cos = Math.cos(ll.lat * Math.PI / 180);
  let best = -1, bd = Infinity;
  data.pts.forEach((p, k) => { const d = ((p[0] - ll.lng) * cos) ** 2 + (p[1] - ll.lat) ** 2; if (d < bd) { bd = d; best = k; } });
  return best;
}

function setHover(i, fromMap = false) {
  if (i === hover) return;
  hover = i;
  render();
  if (i < 0 || !data || !shown()) { hoverMarker && hoverMarker.remove(); return; }
  if (!hoverMarker) { const el = document.createElement("div"); el.className = "hover-dot"; hoverMarker = new maplibregl.Marker({ element: el }); }
  hoverMarker.setLngLat(data.pts[i]).addTo(map);
}

// ---------- export ----------
function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function exportPng() {
  if (!data) return;
  const W = 1400, H = 620, s = 2, top = 74, foot = 46;
  const c = document.createElement("canvas");
  c.width = W * s; c.height = H * s;
  const g = c.getContext("2d");
  g.scale(s, s);
  g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
  g.direction = "rtl"; g.textAlign = "right"; g.textBaseline = "top"; g.fillStyle = "#1d2420";
  g.font = "700 22px system-ui, sans-serif"; g.fillText(title, W - 24, 16);
  g.font = "14px system-ui, sans-serif"; g.fillStyle = "#5f6b64";
  const tmp = document.createElement("div"); tmp.innerHTML = statsHtml();
  g.fillText([...tmp.children].map((x) => x.textContent).join("   ·   "), W - 24, 46);
  g.save(); g.translate(14, top);
  drawSection(g, W - 28, H - top - foot, data, { ve: ve === "auto" ? "auto" : +ve });
  g.restore();
  drawLegend(g, W - 24, H - foot / 2 - 4, 12.5);
  g.direction = "ltr"; g.textAlign = "left"; g.textBaseline = "middle"; g.fillStyle = "#9aa39d"; g.font = "12px system-ui, sans-serif";
  g.fillText(location.host + "  ·  MAPI contours", 24, H - foot / 2 - 4);
  c.toBlob((b) => { download(b, "mapa-laam-section.png"); toast("תמונת החתך הורדה", { type: "success" }); }, "image/png");
}
function exportCsv() {
  if (!data) return;
  const { pts, dist, ele, grade } = data;
  const tun = data.tun && data.tun.names.length ? data.tun.h : null;
  const rows = ["distance_m,lon,lat,elevation_m,grade_pct" + (tun ? ",tunnel_estimated_m" : "")];
  for (let i = 0; i < dist.length; i++)
    rows.push([dist[i].toFixed(1), pts[i][0].toFixed(6), pts[i][1].toFixed(6), Number.isNaN(ele[i]) ? "" : ele[i].toFixed(2), grade[i].toFixed(2), ...(tun ? [Number.isNaN(tun[i]) ? "" : tun[i].toFixed(1)] : [])].join(","));
  download(new Blob(["﻿" + rows.join("\r\n")], { type: "text/csv" }), "mapa-laam-section.csv");
  toast("קובץ ה-CSV הורד", { type: "success" });
}

// ---------- helpers ----------
function hav(a, b) {
  const r = Math.PI / 180, dLat = (b[1] - a[1]) * r, dLng = (b[0] - a[0]) * r;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(s));
}
function xy(e) {
  const r = map.getCanvasContainer().getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}
function nearPx(a, b, px) {
  const p = map.project(a), q = map.project(b);
  return Math.hypot(p.x - q.x, p.y - q.y) < px;
}
// Douglas-Peucker in screen pixels, loosened until the line has few enough points
function simplify(pts) {
  let tol = 1.5, out = pts;
  do { out = dp(pts, tol); tol *= 1.6; } while (out.length > 80);
  return out;
}
function dp(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b], L = Math.hypot(bx - ax, by - ay) || 1;
    let md = 0, mi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L;
      if (d > md) { md = d; mi = i; }
    }
    if (md > tol) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// ---------- share link state (see state.js): the line drawn in explore mode ----------
export function getState() {
  return owner === "explore" && verts.length >= 2 ? { v: verts } : null;
}
export function setState(o) {
  const v = Array.isArray(o.v) ? o.v : [];
  if (v.length < 2) return;
  clearAll();
  owner = "explore";
  verts = v.map((p) => ({ lng: p.lng, lat: p.lat }));
  ensureLayers();
  syncVerts();
  compute();
}
