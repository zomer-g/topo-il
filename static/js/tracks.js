// Route files from the user's device (KML, KMZ, GPX, GeoJSON), shown on the map. Files that
// look like GIS layers (a Shapefile, a CSV, areas, attributes) go to filelayers.js instead
// (opts.takeLayers), and the files pane lists those layers too (#fl-list).
// A tool, not a mode: the files stay on the map in every mode, listed in their
// own floating panel (#trk-pop) with a colour, a name and a remove button.
// Each track offers the existing tools: terrain section (section.js), climb and
// descent from our DEM (section.measure), a flight along it (flight.loadPath)
// and a GPX download. Files are read in the browser only (trackfiles.js).
import { $, fmt, notify, toastOk, toastErr, call, emptyFC } from "./util.js";
import { parseFile, simplifyTo } from "./trackfiles.js";
import { LAYER_ACCEPT } from "./gisfiles.js";
import * as section from "./section.js";
import * as flight from "./flight.js";
import * as state from "./state.js";

const COLORS = ["#d6336c", "#1c7ed6", "#e8590c", "#0ca678", "#7048e8", "#c2255c", "#1098ad", "#5c940d"];
const MAX_ROWS = 8;            // track rows listed per file
const MAX_STATS = 30;          // tracks measured per file
const MAX_SIZE = 60e6;
// share link: the first few tracks, thinned to a point budget, and a few waypoints
const LINK_LINES = 4, LINK_POINTS = 50, LINK_WPT = 8;

let map, opts = {}, files = [], nextId = 1, nextColor = 0, version = 0;
let pop, linkCache = null;
const touchUI = matchMedia("(hover: none)").matches;
const phone = matchMedia("(max-width: 760px)");

const HTML = `
  <div class="ph"><b>קבצים במפה</b><button id="trk-close" class="x" aria-label="סגירה" title="סגירה"></button></div>
  <p class="hint" id="trk-hint"></p>
  <ul class="trk-list" id="trk-list"></ul>
  <h4 class="fl-h" id="fl-list-h" hidden>שכבות מקבצים</h4>
  <ul class="trk-list" id="fl-list"></ul>
  <div class="actions">
    <button class="btn" id="trk-open">פתיחת קובץ</button>
    <button class="btn quiet end" id="trk-clear" hidden>ניקוי</button>
  </div>
  <input type="file" id="trk-input" accept="${LAYER_ACCEPT}" multiple hidden>
  <details class="about"><summary>על הקבצים</summary>
    <p class="fine">מסלול (GPX, KML, KMZ, GeoJSON) מוצג כקו עם הכלים של המסלול: חתך שטח, עלייה וירידה, טיסה לאורכו. שכבת GIS (Shapefile בקובץ zip או shp עם dbf ו-prj, GeoJSON, KML, CSV עם קואורדינטות או שרטוט DXF) מוצגת כשכבה: שטחים צבועים, צבע לפי שדה, וכל השדות בלחיצה במצב חקירה. קואורדינטות ברשת ישראל (ITM) מומרות מעצמן.</p>
    <p class="fine">הקובץ נקרא בדפדפן ולא נשלח לשרת. שכבה נשמרת רק בדפדפן הזה, עד שמסירים אותה.</p>
    <p class="fine">האורך, העלייה והירידה מחושבים ממודל הגבהים של האתר ולא מהגבהים שבקובץ, כמו בחתך השטח. מחוץ לתחום המודל אין גבהים, אבל המסלול מוצג.</p>
    <p class="fine">מסלול ארוך מאוד מפושט להצגה. קישור השיתוף כולל רק עותק מפושט של כמה מסלולים ראשונים.</p>
  </details>`;

export function init(m, o = {}) {
  map = m; opts = o;
  pop = document.createElement("div");
  pop.id = "trk-pop"; pop.className = "pop"; pop.hidden = true;
  pop.innerHTML = HTML;
  document.body.appendChild(pop);
  const drop = document.createElement("div");
  drop.id = "trk-drop"; drop.hidden = true;
  drop.innerHTML = "<div>שחררו כדי לפתוח את הקובץ על המפה</div>";
  document.body.appendChild(drop);

  $("trk-hint").textContent = touchUI
    ? "פתחו מסלול (GPX, KML) או שכבת GIS (Shapefile, GeoJSON, KML, CSV, DXF) מהטלפון. הקובץ נשאר במכשיר."
    : "פתחו מסלול (GPX, KML) או שכבת GIS (Shapefile, GeoJSON, KML, CSV, DXF), או גררו אותו אל המפה. הקובץ נשאר במחשב.";
  $("btn-files").onclick = () => (pop.hidden ? open() : close());
  $("trk-close").onclick = close;
  $("trk-open").onclick = () => $("trk-input").click();
  $("trk-input").onchange = (e) => { const f = [...e.target.files]; e.target.value = ""; load(f); };
  $("trk-clear").onclick = () => { files = []; changed(); };
  // the layers and export panels sit in the same place: one at a time
  for (const id of ["btn-base", "btn-layers", "btn-export"]) $(id).addEventListener("click", () => { if (!pop.hidden) close(); });

  // drag and drop anywhere on the page
  let depth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
  // another tool may take the drop (flight mode opens the file as its path)
  const dropText = () => (opts.dropText && opts.dropText()) || "שחררו כדי לפתוח את הקובץ על המפה";
  addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    if (!depth++) drop.firstChild.textContent = dropText();
    drop.hidden = false; e.preventDefault();
  });
  addEventListener("dragover", (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; });
  addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; drop.hidden = true; } });
  addEventListener("drop", (e) => {
    depth = 0; drop.hidden = true;
    if (!hasFiles(e)) return;
    e.preventDefault();
    const list = [...e.dataTransfer.files];
    if (opts.takeDrop && opts.takeDrop(list)) return;
    load(list);
  });

  state.addShareNote(() => {
    const l = link();
    if (!l.obj) return files.length ? "הקבצים שפתחתם לא נכללים בקישור." : null;
    return l.cut ? "מהקבצים נכללו רק המסלולים הראשונים, בצורה מפושטת." : "המסלולים מהקבצים נכללו בצורה מפושטת.";
  });
  render();
}

function open() {
  pop.hidden = false;
  $("layers").hidden = $("basemap").hidden = true;   // export3d.js closes its own panel on this button
  $("btn-files").classList.add("on");
  $("btn-files").setAttribute("aria-expanded", "true");
}
function close() {
  pop.hidden = true;
  $("btn-files").classList.remove("on");
  $("btn-files").setAttribute("aria-expanded", "false");
}

// ---------- loading ----------
export async function load(list) {
  if (!list.length) return;
  // GIS layers first (filelayers.js); what is left are routes
  if (opts.takeLayers) list = await opts.takeLayers(list);
  if (!list.length) return;
  let added = null;
  for (const f of list) {
    if (f.size > MAX_SIZE) { toastErr(`הקובץ ${f.name} גדול מדי (יותר מ-60 מ"ב)`); continue; }
    const done = notify("קורא את " + f.name + "...", { type: "loading" });
    let r;
    try { r = await parseFile(f); }
    catch (e) {
      done();
      console.warn("track file", f.name, e);
      toastErr(`לא ניתן לפתוח את ${f.name}: ${e.message || "שגיאה"}`);
      continue;
    }
    done();
    added = add({ name: f.name.replace(/\.(kml|kmz|gpx|geojson|json)$/i, ""), ...r, src: f });
  }
  if (!added) return;
  // on a phone the panel covers the map: close it so the file can be seen (the tool button reopens the list)
  phone.matches ? close() : open();
  fit(added);
  const where = coverage(added);
  if (where === "out") toastErr("הקובץ מחוץ לאזור המפה");
  else if (where === "nodem") notify("הקובץ מחוץ לתחום מודל הגבהים: הוא מוצג, אבל אין בו גבהים", { type: "info", ms: 6000 });
  else toastOk(list.length > 1 ? "הקבצים נפתחו" : "הקובץ נפתח");
}

function add({ name, lines, points, simplified, shared, src }) {
  const file = {
    id: nextId++, name: name || "קובץ", color: COLORS[nextColor++ % COLORS.length], shared: !!shared, simplified, src,
    lines: lines.map((l, i) => ({
      name: l.name || (lines.length > 1 ? "מסלול " + (i + 1) : ""),
      parts: l.parts,
      coords: l.parts.flat(),       // for the tools: the parts end to end
      stats: undefined,
    })),
    points,
  };
  file.bbox = bboxOf(file);
  files.push(file);
  changed();
  measureAll(file);
  return file;
}

async function measureAll(file) {
  for (const l of file.lines.slice(0, MAX_STATS)) {
    try { l.stats = await section.measure(l.coords); } catch (e) { console.warn("measure", e); l.stats = null; }
    if (!files.includes(file)) return;
    render();
  }
}

function changed() {
  version++;
  draw();
  render();
  state.touch();
}

// ---------- map ----------
function ensureLayers() {
  if (map.getSource("x-trk")) return;
  map.addSource("x-trk", { type: "geojson", data: emptyFC });
  const line = ["==", ["geometry-type"], "LineString"], point = ["==", ["geometry-type"], "Point"];
  map.addLayer({ id: "x-trk-casing", type: "line", source: "x-trk", filter: line, layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#ffffff", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 4, 14, 7], "line-opacity": 0.9 } });
  map.addLayer({ id: "x-trk-line", type: "line", source: "x-trk", filter: line, layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": ["get", "color"], "line-width": ["interpolate", ["linear"], ["zoom"], 8, 2.2, 14, 4] } });
  map.addLayer({ id: "x-trk-pt", type: "circle", source: "x-trk", filter: point,
    paint: { "circle-radius": 5.5, "circle-color": ["get", "color"], "circle-stroke-color": "#fff", "circle-stroke-width": 2, "circle-pitch-alignment": "map" } });
  map.addLayer({ id: "x-trk-label", type: "symbol", source: "x-trk", filter: ["all", point, ["!=", ["get", "name"], ""]],
    layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 12.5, "text-offset": [0, 0.9],
              "text-anchor": "top", "text-max-width": 10, "text-optional": true },
    paint: { "text-color": "#1d2420", "text-halo-color": "rgba(255,255,255,.92)", "text-halo-width": 1.5 } });
}
function draw() {
  if (!files.length && !map.getSource("x-trk")) return;
  ensureLayers();
  const feats = [];
  for (const f of files) {
    for (const l of f.lines) feats.push({ type: "Feature", properties: { color: f.color, fid: f.id },
      geometry: { type: "MultiLineString", coordinates: l.parts.map((p) => p.map((c) => [c[0], c[1]])) } });
    for (const p of f.points) feats.push({ type: "Feature", properties: { color: f.color, name: p.name || "" },
      geometry: { type: "Point", coordinates: [p.lng, p.lat] } });
  }
  map.getSource("x-trk").setData({ type: "FeatureCollection", features: feats });
}

function bboxOf(f) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  const ext = (x, y) => { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; };
  for (const l of f.lines) for (const c of l.coords) ext(c[0], c[1]);
  for (const p of f.points) ext(p.lng, p.lat);
  return [w, s, e, n];
}
// "in", "nodem" (on the map, but outside the elevation model) or "out" (outside the map area)
function coverage(f) {
  const [w, s, e, n] = f.bbox;
  const hit = (b) => w <= b[2] && e >= b[0] && s <= b[3] && n >= b[1];
  if (!hit([31.5, 27.8, 38.5, 35])) return "out";
  const dem = opts.bounds || [33.6, 29.3, 36.3, 33.5];
  return hit(dem) ? "in" : "nodem";
}
// dock: leave room for the section dock at the bottom instead of the file panel at the side
function fit(f, bbox = f.bbox, dock = false) {
  const [w, s, e, n] = bbox;
  const pad = phone.matches ? { top: 120, bottom: 40 + innerHeight * (dock ? 0.55 : 0.42), left: 30, right: 30 }
    : dock ? { top: 80, bottom: 300, left: 60, right: 370 } : { top: 80, bottom: 120, left: 360, right: 370 };
  if (e - w < 0.002 && n - s < 0.002) map.flyTo({ center: [(w + e) / 2, (s + n) / 2], zoom: 14 });
  else map.fitBounds([[w, s], [e, n]], { padding: pad, duration: 900, maxZoom: 15, pitch: Math.min(map.getPitch(), 50) });
}

// ---------- the list ----------
function render() {
  const ul = $("trk-list");
  ul.innerHTML = "";
  $("trk-clear").hidden = !files.length;
  $("trk-open").textContent = files.length ? "פתיחת קובץ נוסף" : "פתיחת קובץ";
  for (const f of files) {
    const li = document.createElement("li");
    li.className = "trk-file";
    li.style.setProperty("--c", f.color);
    const nl = f.lines.length, np = f.points.length;
    const count = [nl ? (nl === 1 ? "מסלול אחד" : nl + " מסלולים") : "", np ? (np === 1 ? "נקודה אחת" : np + " נקודות") : ""].filter(Boolean).join(" · ");
    li.innerHTML = `<div class="trk-h"><i class="sw"></i><b dir="auto"></b><span class="info">${count}</span>
      <button class="btn quiet trk-rm" title="הסרת הקובץ מהמפה">הסרה</button></div>`;
    li.querySelector("b").textContent = f.name;
    li.querySelector("b").title = f.name;
    li.querySelector(".trk-rm").onclick = () => remove(f);
    const where = coverage(f);
    if (where !== "in") note(li, where === "out" ? "הקובץ מחוץ לאזור המפה." : "הקובץ מחוץ לתחום מודל הגבהים: אין בו גבהים.");
    if (f.shared) note(li, "עותק מפושט מקישור ששותף, לא הקובץ המקורי.", "");
    else if (f.simplified) note(li, `המסלול ארוך מאוד ופושט להצגה (${f.simplified.after.toLocaleString("he-IL")} מתוך ${f.simplified.before.toLocaleString("he-IL")} נקודות).`, "");
    f.lines.slice(0, MAX_ROWS).forEach((l) => li.appendChild(lineRow(f, l)));
    if (nl > MAX_ROWS) {
      const more = document.createElement("p");
      more.className = "fine"; more.textContent = `ועוד ${nl - MAX_ROWS} מסלולים, מוצגים על המפה.`;
      li.appendChild(more);
    }
    const act = document.createElement("div");
    act.className = "row trk-act";
    act.innerHTML = `<button class="btn ghost" data-a="fit">התמקדות</button>${nl ? '<button class="btn ghost" data-a="gpx">הורדת GPX</button>' : ""}`
      + (f.src && opts.toLayer ? '<button class="btn ghost" data-a="layer" title="פתיחה כשכבת GIS: שטחים צבועים, צבע לפי שדה וכל השדות בלחיצה">כשכבה</button>' : "");
    act.querySelector('[data-a="fit"]').onclick = () => { fit(f); if (phone.matches) close(); };
    if (nl) act.querySelector('[data-a="gpx"]').onclick = () => gpx(f);
    const asLayer = act.querySelector('[data-a="layer"]');
    if (asLayer) asLayer.onclick = async () => { if (await opts.toLayer(f.src)) remove(f); };
    li.appendChild(act);
    ul.appendChild(li);
  }
}
function note(li, text, cls = "warn") {
  const p = document.createElement("p");
  p.className = cls ? "notice " + cls : "fine";
  p.textContent = text;
  li.appendChild(p);
}
function lineRow(f, l) {
  const d = document.createElement("div");
  d.className = "trk-line";
  const s = l.stats;
  const m = s === undefined ? '<span class="loading">מחשב גבהים...</span>'
    : !s ? "<span>אורך " + fmt.km(lengthOf(l.coords)) + "</span>"
    : !s.valid ? `<span><b>${fmt.km(s.length)}</b></span><span>אין נתוני גובה</span>`
    : `<span><b>${fmt.km(s.length)}</b></span><span>עלייה <b>${fmt.m(s.up)}</b></span><span>ירידה <b>${fmt.m(s.down)}</b></span><span>${fmt.m(s.min)} עד ${fmt.m(s.max)}</span>`;
  d.innerHTML = (l.name ? '<div class="n" dir="auto"></div>' : "") + `<div class="m">${m}</div>
    <div class="row"><button class="btn ghost" data-a="sec" title="חתך שטח לאורך המסלול">חתך שטח</button>
    <button class="btn ghost" data-a="fly" title="טיסה לאורך המסלול">טיסה לאורך המסלול</button></div>`;
  if (l.name) d.querySelector(".n").textContent = l.name;
  d.querySelector('[data-a="sec"]').onclick = () => {
    opts.setMode("explore");
    section.openRoute(l.name || f.name, l.coords, "explore");
    close();   // the section dock takes the bottom of the screen; the panel would cover it
    fit(f, bboxOfCoords(l.coords), true);
  };
  d.querySelector('[data-a="fly"]').onclick = async () => {
    close();
    opts.setMode("flight");
    await flight.loadPath(simplifyTo(l.coords, 60));
  };
  return d;
}
function remove(f) {
  files = files.filter((x) => x !== f);
  changed();
}

// ---------- GPX download: the file's tracks and waypoints, heights from our DEM ----------
async function gpx(f) {
  const all = f.lines.flatMap((l) => l.parts.flat());
  let ele = [];
  try { ele = await call("elevations", { points: all.map((c) => [c[0], c[1]]) }); } catch (e) { console.warn(e); }
  let k = 0;
  const x = (s) => String(s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));
  const trkpt = (c) => {
    const e = Number.isFinite(ele[k]) ? ele[k] : c[2];
    k++;
    return `<trkpt lat="${+c[1].toFixed(7)}" lon="${+c[0].toFixed(7)}">${Number.isFinite(e) ? `<ele>${+e.toFixed(1)}</ele>` : ""}</trkpt>`;
  };
  const wpt = f.points.map((p) => `<wpt lat="${+p.lat.toFixed(7)}" lon="${+p.lng.toFixed(7)}">${p.name ? `<name>${x(p.name)}</name>` : ""}</wpt>`);
  const trk = f.lines.map((l) => `<trk>${l.name ? `<name>${x(l.name)}</name>` : ""}\n${l.parts.map((p) => `<trkseg>\n${p.map(trkpt).join("\n")}\n</trkseg>`).join("\n")}\n</trk>`);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="mapa-laam" xmlns="http://www.topografix.com/GPX/1/1">\n<metadata><name>${x(f.name)}</name></metadata>\n${[...wpt, ...trk].join("\n")}\n</gpx>`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([xml], { type: "application/gpx+xml" }));
  a.download = (f.name.replace(/[\\/:*?"<>|]+/g, "_") || "track") + ".gpx";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toastOk("קובץ ה-GPX הורד");
}

// ---------- share link (see state.js): a thinned copy of the first tracks ----------
function link() {
  if (linkCache && linkCache.v === version) return linkCache;
  const lines = files.flatMap((f) => f.lines.map((l) => ({ name: l.name || f.name, coords: l.coords })));
  const wpts = files.flatMap((f) => f.points);
  const L = lines.slice(0, LINK_LINES), W = wpts.slice(0, LINK_WPT);
  const per = Math.max(8, Math.floor(LINK_POINTS / Math.max(1, L.length)));
  const short = (s, n) => String(s || "").replace(/\|/g, "/").slice(0, n);
  let obj = null;
  if (L.length || W.length) {
    obj = {};
    L.forEach((l, i) => {
      obj["l" + i] = simplifyTo(l.coords, per).map((c) => ({ lng: c[0], lat: c[1] }));
      obj["n" + i] = short(l.name, 20);
    });
    if (W.length) {
      obj.w = W.map((p) => ({ lng: p.lng, lat: p.lat }));
      if (W.some((p) => p.name)) obj.wn = W.map((p) => short(p.name, 14)).join("|");
    }
  }
  linkCache = { v: version, obj, cut: lines.length > L.length || wpts.length > W.length };
  return linkCache;
}
export function getState() { return link().obj; }
export function setState(o, ctx = {}) {
  const lines = [];
  for (let i = 0; i < 10; i++) {
    const pts = state.list(o["l" + i]);
    if (pts.length >= 2) lines.push({ name: o["n" + i] != null ? String(o["n" + i]) : "", parts: [pts.map((p) => [p.lng, p.lat])] });
  }
  const names = o.wn != null ? String(o.wn).split("|") : [];
  const points = state.list(o.w).map((p, i) => ({ name: names[i] || "", lng: p.lng, lat: p.lat }));
  if (!lines.length && !points.length) return;
  const f = add({ name: "מסלולים מהקישור", lines, points, shared: true });
  if (!ctx.camera) fit(f);
}

// ---------- helpers ----------
function bboxOfCoords(coords) { return bboxOf({ lines: [{ coords }], points: [] }); }
function lengthOf(c) {
  let s = 0;
  const r = Math.PI / 180;
  for (let i = 1; i < c.length; i++) {
    const dLat = (c[i][1] - c[i - 1][1]) * r, dLng = (c[i][0] - c[i - 1][0]) * r;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(c[i - 1][1] * r) * Math.cos(c[i][1] * r) * Math.sin(dLng / 2) ** 2;
    s += 2 * 6371008.8 * Math.asin(Math.sqrt(a));
  }
  return s;
}
