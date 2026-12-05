// 3D model export: draw a polygon on the map, then download the terrain inside
// it as DXF (3DFACE + contours), OBJ, STL (closed solid) or GeoTIFF, in real
// metres on the Israeli TM Grid (EPSG:2039) or UTM 36N.
// A tool, not a mode: it lives in its own pop-up panel and only takes map
// clicks while a polygon is being drawn (see isDrawing in main.js).
import { $, call, toast, geojson, emptyFC } from "./util.js";
import { CRS } from "./crs.js";
import * as X from "./meshexport.js";

const CELLS = [5, 10, 20, 50, 100, 250];
const AUTO_TRIS = 300000;                                       // "auto" picks the finest cell under this
const CAP = { dxf: 600000, obj: 3000000, stl: 1500000 };         // triangles; above this the browser struggles
const CAP_TIF = 25e6;                                            // grid nodes
const BYTES = { dxf: 190, obj: 38, stl: 102 };                   // per triangle, roughly
const WARN_MB = 60;
const FMT = {
  dxf: { ext: "dxf", mime: "application/dxf", desc: "משטח משולשים (3DFACE) עם קווי גובה, בשכבות נפרדות. נפתח ישירות בתוכנות <span dir='ltr'>AutoCAD, Civil 3D, Rhino, Revit, SketchUp, QGIS</span>." },
  obj: { ext: "obj", mime: "model/obj", desc: "רשת משולשים לתוכנות תלת-ממד: <span dir='ltr'>Blender, 3ds Max, Rhino, SketchUp, Unreal</span>. ציר Z הוא הגובה." },
  stl: { ext: "stl", mime: "model/stl", desc: "גוף סגור עם בסיס שטוח, להדפסה בתלת-ממד. הקואורדינטות מקומיות: הפינה הדרום-מערבית היא 0,0, הגובה נשאר אמיתי." },
  tif: { ext: "tif", mime: "image/tiff", desc: "רסטר גבהים (Float32) עם מערכת הקואורדינטות, לתוכנות <span dir='ltr'>QGIS, ArcGIS, Global Mapper</span>. מחוץ למצולע אין ערך." },
};
const CIRC = 40075016.686;

let map, maxzoom = 13;
const pts = [];             // [lng, lat]
let drawing = false, closed = false, cursor = null, busy = false;
let fmt = "dxf", crsKey = "itm";

export const isDrawing = () => drawing;

const HTML = `
<div class="ph"><b>ייצוא מודל תלת-ממדי</b><button id="exp-close" class="x" aria-label="סגירה" title="סגירה"></button></div>
<p class="hint" id="exp-hint"></p>
<div class="actions" id="exp-draw">
  <button class="btn" id="exp-finish">סיום</button>
  <button class="btn quiet" id="exp-undo">ביטול נקודה</button>
  <span class="count" id="exp-count"></span>
  <button class="btn quiet end" id="exp-clear">ניקוי</button></div>
<div id="exp-opts" hidden>
  <dl><dt>שטח</dt><dd id="exp-area">-</dd><dt>היקף</dt><dd id="exp-per">-</dd></dl>
  <h3>פורמט</h3>
  <div class="seg" id="exp-fmt"><button data-f="dxf" class="on">DXF</button><button data-f="obj">OBJ</button><button data-f="stl">STL</button><button data-f="tif">GeoTIFF</button></div>
  <p class="fine" id="exp-fdesc"></p>
  <h3>רזולוציה</h3>
  <select id="exp-cell" aria-label="גודל תא">
    <option value="auto">אוטומטית</option>
    ${CELLS.map((c) => `<option value="${c}">תא של ${c} מ'</option>`).join("")}
  </select>
  <h3>מערכת קואורדינטות</h3>
  <div class="seg" id="exp-crs"><button data-c="itm" class="on">רשת ישראל (ITM)</button><button data-c="utm36">UTM 36N</button></div>
  <label class="chk" id="exp-cont-row"><input type="checkbox" id="exp-cont" checked> קווי גובה כל
    <select id="exp-int" aria-label="מרווח קווי גובה">${[1, 2, 5, 10, 20, 50, 100].map((v) => `<option${v === 10 ? " selected" : ""}>${v}</option>`).join("")}</select> מ'</label>
  <label class="chk" id="exp-local-row"><input type="checkbox" id="exp-local"> ראשית מקומית, לתוכנות כמו <span dir='ltr'>SketchUp, Blender</span></label>
  <div class="stats" id="exp-est"></div>
  <p class="notice warn" id="exp-warn" hidden></p>
  <div class="actions"><button class="btn" id="exp-go">הורדה</button><button class="btn quiet end" id="exp-redraw">ניקוי</button></div>
  <div class="progress" id="exp-prog" hidden><i></i></div>
  <p class="fine">יחידות: מטרים. הגבהים אמיתיים מעל פני הים, בלי ההגזמה של המפה. מקור: קווי גובה של המרכז למיפוי ישראל; בין הקווים הגובה משוער, ובניינים וצמחייה אינם במודל.</p>
</div>`;

export function init(m, opts = {}) {
  map = m;
  maxzoom = opts.maxzoom || 13;
  const css = document.createElement("link");
  css.rel = "stylesheet"; css.href = "/static/css/export3d.css";
  document.head.appendChild(css);
  const pop = document.createElement("div");
  pop.id = "exp-pop"; pop.className = "pop"; pop.hidden = true; pop.dir = "rtl";
  pop.innerHTML = HTML;
  document.body.appendChild(pop);

  $("btn-export").onclick = () => (pop.hidden ? open() : close());
  $("exp-close").onclick = close;
  // the layers and route-file pops sit in the same place
  for (const id of ["btn-base", "btn-layers", "btn-files"]) $(id) && $(id).addEventListener("click", () => { if (!pop.hidden) close(); });
  $("exp-finish").onclick = finish;
  $("exp-undo").onclick = () => { if (pts.length) { pts.pop(); if (!drawing) startDraw(); redraw(); } };
  $("exp-clear").onclick = clear;
  $("exp-redraw").onclick = clear;
  $("exp-go").onclick = run;
  document.querySelectorAll("#exp-fmt button").forEach((b) => (b.onclick = () => { fmt = b.dataset.f; seg("exp-fmt", b); update(); }));
  document.querySelectorAll("#exp-crs button").forEach((b) => (b.onclick = () => { crsKey = b.dataset.c; seg("exp-crs", b); update(); }));
  ["exp-cell", "exp-int", "exp-cont", "exp-local"].forEach((id) => ($(id).onchange = update));

  map.on("click", onClick);
  map.on("dblclick", (e) => { if (drawing) { e.preventDefault(); finish(); } });
  map.on("mousemove", (e) => { if (drawing) { cursor = [e.lngLat.lng, e.lngLat.lat]; redraw(); } });
  document.addEventListener("keydown", (e) => {
    if (!drawing) return;
    if (e.key === "Enter") finish();
    if (e.key === "Escape") close();
    if (e.key === "Backspace" && pts.length && document.activeElement === document.body) { pts.pop(); redraw(); }
  });
}

const seg = (id, on) => document.querySelectorAll(`#${id} button`).forEach((x) => x.classList.toggle("on", x === on));

function open() {
  $("exp-pop").hidden = false;
  $("btn-export").classList.add("on");
  $("layers").hidden = $("basemap").hidden = true;
  if (!closed) startDraw();
  redraw();
}
function close() {
  $("exp-pop").hidden = true;
  $("btn-export").classList.remove("on");
  stopDraw();
  geojson(map, "x-exp", emptyFC, LAYERS);
}
function clear() {
  pts.length = 0; closed = false;
  startDraw();
  redraw();
}
function startDraw() {
  drawing = true; closed = false;
  map.doubleClickZoom.disable();
  map.getCanvas().style.cursor = "crosshair";
}
function stopDraw() {
  if (!drawing) return;
  drawing = false; cursor = null;
  map.getCanvas().style.cursor = "";
  // re-enabled a moment later so the second click of a double click does not zoom
  setTimeout(() => map.doubleClickZoom.enable(), 350);
}
function finish() {
  if (pts.length < 3) { toast("צריך לפחות שלוש נקודות", { type: "error" }); return; }
  stopDraw();
  closed = true;
  redraw();
}

function onClick(e) {
  if (!drawing) return;
  const p = [e.lngLat.lng, e.lngLat.lat];
  if (pts.length) {
    const a = map.project(pts[pts.length - 1]), b = e.point;
    if (Math.hypot(a.x - b.x, a.y - b.y) < 6) return;        // second click of a double click
    const f = map.project(pts[0]);
    if (pts.length >= 3 && Math.hypot(f.x - b.x, f.y - b.y) < 12) { finish(); return; }   // back on the first point
  }
  pts.push(p);
  redraw();
}

const LAYERS = [
  { id: "x-exp-fill", type: "fill", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": "#e67e22", "fill-opacity": 0.18 } },
  { id: "x-exp-line", type: "line", filter: ["!", ["get", "open"]], paint: { "line-color": "#c0560f", "line-width": 2.2 } },
  { id: "x-exp-open", type: "line", filter: ["get", "open"], paint: { "line-color": "#c0560f", "line-width": 2, "line-dasharray": [2, 1.5] } },
  { id: "x-exp-pts", type: "circle", filter: ["==", ["geometry-type"], "Point"],
    paint: { "circle-radius": ["case", ["get", "first"], 6, 4.5], "circle-color": "#fff", "circle-stroke-color": "#c0560f", "circle-stroke-width": 2 } },
];
function redraw() {
  const f = [];
  if (closed && pts.length >= 3) f.push({ type: "Feature", properties: { open: false }, geometry: { type: "Polygon", coordinates: [[...pts, pts[0]]] } });
  else {
    const line = cursor && drawing ? [...pts, cursor] : pts.slice();
    if (line.length >= 3) f.push({ type: "Feature", properties: { open: true }, geometry: { type: "Polygon", coordinates: [[...line, line[0]]] } });
    else if (line.length === 2) f.push({ type: "Feature", properties: { open: true }, geometry: { type: "LineString", coordinates: line } });
  }
  pts.forEach((p, i) => f.push({ type: "Feature", properties: { first: i === 0 && !closed }, geometry: { type: "Point", coordinates: p } }));
  // the fill layer only matches polygons, but the line layer draws their outline too
  geojson(map, "x-exp", { type: "FeatureCollection", features: f }, LAYERS);
  $("exp-hint").textContent = closed ? "האזור נבחר. בחרו פורמט ורזולוציה והורידו."
    : matchMedia("(hover: none)").matches ? "לחצו על המפה כדי לסמן את פינות האזור, ואז \"סיום\"."
    : "לחצו על המפה כדי לסמן את פינות האזור. לחיצה כפולה, Enter או \"סיום\" סוגרים את המצולע.";
  $("exp-count").textContent = pts.length ? pts.length + " נקודות" : "";
  $("exp-draw").hidden = closed;
  $("exp-finish").disabled = pts.length < 3;
  $("exp-undo").disabled = !pts.length;
  $("exp-opts").hidden = !closed;
  if (closed) update();
}

// ---------- estimates ----------
function ringXY() { const c = CRS[crsKey]; return pts.map(([lng, lat]) => c.fwd(lng, lat)); }
function measure(r) {
  let per = 0;
  for (let k = 0; k < r.length; k++) { const a = r[k], b = r[(k + 1) % r.length]; per += Math.hypot(b[0] - a[0], b[1] - a[1]); }
  return { area: Math.abs(X.signedArea(r)), per };
}
function pickCell(area, per) {
  const v = $("exp-cell").value;
  if (v !== "auto") return +v;
  return CELLS.slice(1).find((c) => X.estimateTris(area, per, c) <= AUTO_TRIS) || CELLS[CELLS.length - 1];
}
function selfIntersects(r) {
  const n = r.length;
  const cr = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    const a = r[i], b = r[(i + 1) % n], c = r[j], d = r[(j + 1) % n];
    if (cr(a, b, c) * cr(a, b, d) < 0 && cr(c, d, a) * cr(c, d, b) < 0) return true;
  }
  return false;
}
const nf = (v, d = 0) => v.toLocaleString("he-IL", { maximumFractionDigits: d });
const mb = (b) => (b < 1e6 ? nf(b / 1e3) + " KB" : nf(b / 1e6, b < 1e7 ? 1 : 0) + " MB");

function plan() {
  const r = ringXY(), { area, per } = measure(r), cell = pickCell(area, per);
  const tris = X.estimateTris(area, per, cell);
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (const [x, y] of r) { minx = Math.min(minx, x); miny = Math.min(miny, y); maxx = Math.max(maxx, x); maxy = Math.max(maxy, y); }
  const nodes = (Math.floor((maxx - minx) / cell) + 3) * (Math.floor((maxy - miny) / cell) + 3);
  const bytes = fmt === "tif" ? nodes * 4 : tris * BYTES[fmt];
  const over = fmt === "tif" ? nodes > CAP_TIF : tris > CAP[fmt] || nodes > 60e6;
  return { r, area, per, cell, tris, nodes, bytes, over };
}
function update() {
  if (!closed) return;
  const p = plan();
  $("exp-area").textContent = p.area < 1e6 ? nf(p.area / 1000, p.area < 1e4 ? 1 : 0) + " דונם" : nf(p.area / 1e6, 2) + ' קמ"ר (' + nf(p.area / 1000) + " דונם)";
  $("exp-per").textContent = p.per < 1000 ? nf(p.per) + " מ'" : nf(p.per / 1000, 2) + ' ק"מ';
  $("exp-fdesc").innerHTML = FMT[fmt].desc;
  $("exp-cont-row").hidden = fmt !== "dxf";
  $("exp-local-row").hidden = fmt === "stl" || fmt === "tif";
  const auto = $("exp-cell").value === "auto";
  $("exp-est").innerHTML = (fmt === "tif"
    ? `רסטר של ${nf(Math.round(Math.sqrt(p.nodes)))}² תאים בערך, תא של ${p.cell} מ'`
    : `כ-${nf(p.tris)} משולשים, תא של ${p.cell} מ'${auto ? " (נבחר אוטומטית)" : ""}`) + `<br>גודל קובץ משוער: ${mb(p.bytes)}`;
  const w = [];
  if (p.over) w.push(fmt === "tif" ? "האזור גדול מדי לרסטר בגודל התא הזה. בחרו תא גדול יותר או אזור קטן יותר."
    : `יותר מדי משולשים ל-${fmt.toUpperCase()} (המקסימום ${nf(CAP[fmt])}). בחרו תא גדול יותר או אזור קטן יותר.`);
  else if (p.bytes > WARN_MB * 1e6) w.push("קובץ גדול: ההכנה וההורדה עלולות לקחת זמן, ובטלפון ייתכן שלא יצליחו.");
  if (p.cell < 10) w.push("מודל הגבהים בנוי בתא של כ-10 מ', ולכן תא של 5 מ' מוסיף משולשים אבל לא פרטים.");
  if (selfIntersects(p.r)) w.push("המצולע חותך את עצמו. כדאי לצייר אותו מחדש.");
  $("exp-warn").hidden = !w.length;
  $("exp-warn").textContent = w.join(" ");
  $("exp-go").disabled = p.over || busy;
}

// ---------- build and download ----------
const tick = () => new Promise((r) => setTimeout(r, 0));
function progress(f) {
  $("exp-prog").hidden = false;
  $("exp-prog").firstElementChild.style.width = Math.round(f * 100) + "%";
}

async function run() {
  if (busy) return;
  const p = plan();
  if (p.over) return;
  busy = true; $("exp-go").disabled = true; $("exp-go").textContent = "מכין...";
  progress(0.02);
  try {
    const crs = CRS[crsKey], cell = p.cell;
    await tick();
    const g = X.classify(X.planGrid(p.r, cell));
    // heights for every node the mesh touches
    const ids = [];
    for (let n = 0; n < g.need.length; n++) if (g.need[n]) ids.push(n);
    const ll = new Float64Array(ids.length * 2);
    for (let k = 0; k < ids.length; k++) {
      const n = ids[k], [lng, lat] = crs.inv(g.x0 + (n % g.nx) * cell, g.y0 + Math.floor(n / g.nx) * cell);
      ll[2 * k] = lng; ll[2 * k + 1] = lat;
    }
    const lat = ll.length ? ll[1] : 31.5;
    let z = maxzoom;
    for (let t = 8; t <= maxzoom; t++) if (CIRC * Math.cos(lat * Math.PI / 180) / (512 * 2 ** t) <= cell * 0.85) { z = t; break; }
    const h = await call("elevationsFlat", { ll, z }, (f) => progress(0.05 + 0.65 * f));
    const zz = new Float32Array(g.nx * g.ny).fill(NaN);
    let missing = 0;
    for (let k = 0; k < ids.length; k++) { zz[ids[k]] = h[k]; if (Number.isNaN(h[k])) missing++; }
    if (missing === ids.length) throw new Error("אין נתוני גובה באזור הזה");
    progress(0.75); await tick();

    const cx = p.r.reduce((s, q) => s + q[0], 0) / p.r.length, cy = p.r.reduce((s, q) => s + q[1], 0) / p.r.length;
    const name = `topo-il_${crsKey === "itm" ? "ITM" : "UTM36N"}_${Math.round(cx)}_${Math.round(cy)}_${cell}m.${FMT[fmt].ext}`;
    const local = fmt === "stl" || (fmt !== "tif" && $("exp-local").checked);
    const off = local ? [g.x0, g.y0] : [0, 0];
    const info = [
      "topo-il terrain model - https://topo-il-zomerg.xhostd.app",
      "CRS: " + crs.name + ", units: metres",
      local ? `Local origin: add X=${off[0]} Y=${off[1]} to get ${crs.name.split(" (")[0]} coordinates` : "Coordinates are true map coordinates (no offset)",
      "Heights: metres above mean sea level, no vertical exaggeration",
      `Grid cell: ${cell} m, clipped to the drawn polygon`,
      "Source: Survey of Israel 5 m contour lines, interpolated (TIN); buildings and vegetation are not modelled",
      "Created: " + new Date().toISOString().slice(0, 10),
    ];
    let parts, stats = "";
    if (fmt === "tif") {
      parts = X.writeGeoTIFF(g, zz, crs.epsg);
    } else {
      const mesh = X.buildMesh(g, zz);
      if (!mesh.tris.length) throw new Error("לא נוצרו משולשים; נסו תא קטן יותר");
      progress(0.85); await tick();
      if (fmt === "dxf") {
        const interval = +$("exp-int").value;
        const lines = $("exp-cont").checked ? X.contours(g, zz, interval) : [];
        parts = X.writeDXF(mesh, { off, info, lines, interval, boundary: g.ring });
      } else if (fmt === "obj") parts = X.writeOBJ(mesh, { off, info });
      else {
        const base = Math.floor(mesh.zmin - Math.max(5, 0.1 * (mesh.zmax - mesh.zmin)));
        parts = X.writeSTL(mesh, { off, base });
      }
      stats = `${nf(mesh.tris.length / 3)} משולשים, גובה ${nf(mesh.zmin)} עד ${nf(mesh.zmax)} מ'`;
    }
    progress(0.97); await tick();
    const blob = new Blob(parts, { type: FMT[fmt].mime });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    progress(1);
    toast(`הורד ${name} (${mb(blob.size)})${stats ? ": " + stats : ""}${missing ? ". בחלק מהשטח אין נתוני גובה" : ""}`, { type: "success", ms: 6000 });
    window.__lastExport = { name, size: blob.size, blob };     // for checks from the console
  } catch (err) {
    toast("הייצוא נכשל: " + (err.message || err), { type: "error" });
  } finally {
    busy = false;
    $("exp-go").textContent = "הורדה";
    setTimeout(() => ($("exp-prog").hidden = true), 800);
    update();
  }
}
