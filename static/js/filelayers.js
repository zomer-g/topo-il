// Layers from the viewer's own files ("שכבה מקובץ"): a Shapefile, GeoJSON, KML / KMZ, CSV, GPX
// or DXF read in the browser (gisfiles.js, dxf.js) and drawn as a GIS layer: areas filled, lines,
// points, a colour per file or by a field (with a legend), names from a field, and every attribute
// in a card on an explore click. A DXF drawing is drawn in its own look by default (colours, line
// types as dashes, line weights, texts at their height and angle; "צבעי הקובץ"), or in ours, and
// its CAD layers are a list that turns each on and off (off and frozen ones start hidden). Not routes: those stay in tracks.js, which hands over the files
// that look like layers (take()), and either side can pass a file to the other.
//
// Nothing leaves the browser. Each layer is kept in this browser only (IndexedDB
// "topo-file-layers": its data and its look apart), until removed; never in the share link,
// never in an embed. The link keeps only which of this browser's layers are on (fl=on:<id>.<id>,
// random local ids), so a reload restores the view and anyone else's browser ignores them.
// Toggles sit in the layers panel group "השכבות שלי" (so search, chips, opacity and the ⚙
// settings block treat them as layers), and the files pane lists them too.
import { $, notify, toastOk, toastErr, UNDER_BRIDGES } from "./util.js";
import * as state from "./state.js";
import { addLayerIds, highlight, openGroupOf } from "./layerpanel.js";
import { groupFiles, kindOf, readLayers, placeDxf, CrsAsk, LAYER_ACCEPT } from "./gisfiles.js";
import { CRS_HE, extent } from "./gisproj.js";

const EMBED = !!window.TOPO_EMBED;
const MAX_LAYERS = 12;
const MAX_SIZE = 100e6;
const FONT = ["Noto Sans Regular"];
const COLORS = ["#1c7ed6", "#e8590c", "#0ca678", "#7048e8", "#d6336c", "#1098ad", "#5c940d", "#c2255c"];
// classes of a field: 12 distinct colours (Tableau 10 and two more), 5 for numbers (light to dark)
const PAL = ["#4e79a7", "#f28e2b", "#e15759", "#76b7b2", "#59a14f", "#edc948", "#b07aa1", "#ff9da7", "#9c755f", "#2f4b7c", "#a0cbe8", "#8cd17d"];
const SEQ = ["#fde0a1", "#f9a65a", "#e8603c", "#b5253f", "#5f0f40"];
const GREY = "#9aa0a6";
const NAME_RE = /^(name|names|שם|שם_?עברי|שם_?בעברית|name_?he|heb_?name|hebrew_?name|title|label|shem|כותרת|תיאור_?קצר)$/i;

let map = null, opts = {}, layers = [], ready = Promise.resolve();
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const isPoly = ["match", ["geometry-type"], ["Polygon", "MultiPolygon"], true, false];
const isLine = ["match", ["geometry-type"], ["LineString", "MultiLineString"], true, false];
const isPoint = ["match", ["geometry-type"], ["Point", "MultiPoint"], true, false];
const BASE = ["fill", "edge", "line", "pt", "lbl"], DXF_MORE = ["d1", "d2", "d3", "d4", "txt"];
const ids = (L) => (L.dxf ? BASE.concat(DXF_MORE) : BASE).map((k) => `x-fl-${L.id}-${k}`);
// the dash classes of dxf.js (_d): dashed, dotted, dash dot, dash dot dot, in line widths
const DASHES = { d1: [4, 3], d2: [0.1, 2.2], d3: [6, 2.2, 0.1, 2.2], d4: [6, 2.2, 0.1, 2.2, 0.1, 2.2] };
const src = (L) => "x-fl-" + L.id;
const phone = matchMedia("(max-width: 760px)");
const n2 = (n) => n.toLocaleString("he-IL");

// ---------- storage: this browser only ----------
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open("topo-file-layers", 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("meta", { keyPath: "id" }); r.result.createObjectStore("data", { keyPath: "id" }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(stores, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(stores, mode);
    const out = fn(t);
    t.oncomplete = () => res(out instanceof IDBRequest ? out.result : undefined);
    t.onerror = t.onabort = () => rej(t.error);
  });
}
const meta = (L) => ({ id: L.id, name: L.name, file: L.file, color: L.color, by: L.by, label: L.label, crs: L.crs, ts: L.ts, n: L.fc.features.length,
  ...(L.dxf ? { dxf: L.dxf, look: L.look, hide: L.hide } : {}) });
async function saveMeta(L) { try { await tx(["meta"], "readwrite", (t) => t.objectStore("meta").put(meta(L))); } catch (e) { console.warn("file layer meta", e); } }
async function saveAll(L) {
  try {
    await tx(["meta", "data"], "readwrite", (t) => { t.objectStore("data").put({ id: L.id, fc: L.fc }); t.objectStore("meta").put(meta(L)); });
    L.saved = true;
  } catch (e) {
    console.warn("file layer save", e);
    L.saved = false;
    notify(`השכבה "${L.name}" מוצגת, אבל לא נשמרה בדפדפן (אין מקום, או שהדפדפן חוסם שמירה). אחרי רענון יהיה צריך לפתוח אותה שוב.`, { type: "error", ms: 9000 });
  }
}
async function unsave(id) { try { await tx(["meta", "data"], "readwrite", (t) => { t.objectStore("meta").delete(id); t.objectStore("data").delete(id); }); } catch (e) { console.warn("file layer delete", e); } }
async function loadSaved() {
  let metas = [];
  try { metas = await tx(["meta"], "readonly", (t) => t.objectStore("meta").getAll()); } catch (e) { console.warn("file layers", e); return; }
  metas = (metas || []).sort((a, b) => a.ts - b.ts);
  for (const raw of metas) {
    // the stored copy is trusted no more than a file: ids, colours and field names are checked again
    const m = checkMeta(raw);
    if (!m) { if (raw && raw.id != null) unsave(raw.id); continue; }
    let d = null;
    try { d = await tx(["data"], "readonly", (t) => t.objectStore("data").get(m.id)); } catch {}
    if (!d || !d.fc || !Array.isArray(d.fc.features)) { unsave(m.id); continue; }
    const L = make({ ...m, fc: { type: "FeatureCollection", features: d.fc.features }, on: false, saved: true });
    if (L.by && !L.fields.includes(L.by)) L.by = null;
    if (L.label && !L.fields.includes(L.label)) L.label = null;
    layers.push(L);
    row(L);
  }
  render();
}

const ID_RE = /^[a-z0-9]{4,12}$/, COLOR_RE = /^#[0-9a-f]{6}$/i;
function checkMeta(m) {
  if (!m || !ID_RE.test(String(m.id)) || layers.some((L) => L.id === m.id) || layers.length >= MAX_LAYERS) return null;
  const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : null);
  const out = { id: m.id, name: str(m.name, 200) || "שכבה", file: str(m.file, 300), color: COLOR_RE.test(m.color) ? m.color : COLORS[0],
    by: str(m.by, 100), label: str(m.label, 100), crs: m.crs in CRS_HE ? m.crs : "wgs84", ts: Number(m.ts) || 0 };
  if (m.dxf && typeof m.dxf === "object") {
    const lays = Array.isArray(m.dxf.layers) ? m.dxf.layers : [];
    out.dxf = { note: str(m.dxf.note, 800) || "", layers: lays.slice(0, MAX_DXF_LAYERS).filter((l) => l && typeof l.name === "string")
      .map((l) => ({ name: l.name.slice(0, 100), n: Math.max(0, Number(l.n) || 0), color: COLOR_RE.test(l.color) ? l.color : GREY })) };
    out.look = m.look === "ours" ? "ours" : "file";
    out.hide = Array.isArray(m.hide) ? m.hide.filter((h) => typeof h === "string").slice(0, MAX_DXF_LAYERS).map((h) => h.slice(0, 100)) : [];
  }
  return out;
}
const MAX_DXF_LAYERS = 500;

// ---------- reading files ----------
// does a GeoJSON or KML look like a GIS layer (areas, attributes, many items) rather than a route?
function looksLikeLayer(fc) {
  const fs = fc.features;
  const SKIP = /^(name|description|desc|time|timestamp|ele|styleurl|stroke.*|fill.*|marker.*|visibility|cmt|sym|type|_.*|id)$/i;
  let poly = 0, line = 0, extra = 0, desc = 0;
  for (const f of fs) {
    const t = f.geometry && f.geometry.type;
    if (t === "Polygon" || t === "MultiPolygon") poly++;
    else if (t === "LineString" || t === "MultiLineString") line++;
    const p = f.properties || {};
    if (Object.keys(p).some((k) => !SKIP.test(k))) extra++;
    if (p.description) desc++;
  }
  if (poly) return true;
  if (extra) return true;
  if (desc && !line) return true;
  return fs.length > 50;
}

/**
 * Take the files that are layers; give back the rest (routes) for tracks.js.
 * force: every file as a layer (the "open a layer" buttons). from: "files" or "layers" (which pane opened it).
 */
export async function take(list, { force = false, from = "files" } = {}) {
  if (EMBED || !map) return list;
  const rest = [];
  let added = null, more = 0;
  if (list.length > 60) { toastErr("יותר מדי קבצים בבת אחת (עד 60)"); return []; }
  for (const g of groupFiles(list)) {
    const k = kindOf(g);
    if (k.err) { notify(k.err, { type: "error", ms: 10000 }); continue; }
    if (k === "track" && !force) { rest.push(g.file); continue; }
    const size = g.file ? g.file.size : Object.values(g.parts).reduce((s, f) => s + f.size, 0);
    if (size > MAX_SIZE) { toastErr(`${g.name} גדול מדי (יותר מ-100 מ"ב)`); continue; }
    const done = notify("קורא את " + g.name + "...", { type: "loading" });
    let read;
    try { read = await readLayers(g); }
    catch (e) {
      done();
      if (e instanceof CrsAsk) {
        const crs = await askCrs(e.message);
        if (!crs) continue;
        try { read = [placeDxf(e.read, crs)]; }
        catch (e2) { notify(e2.message || "לא היה אפשר למקם את השרטוט", { type: "error", ms: 10000 }); continue; }
      } else { notify(e.message || "לא היה אפשר לקרוא את הקובץ", { type: "error", ms: 10000 }); continue; }
    }
    done();
    if (k === "maybe" && !force && !read.some((l) => looksLikeLayer(l.fc))) { rest.push(g.file); continue; }
    for (const l of read) {
      if (layers.length >= MAX_LAYERS) { toastErr(`אפשר עד ${MAX_LAYERS} שכבות מקבצים. הסירו אחת כדי לפתוח עוד`); break; }
      added = add(l, g);
      more++;
    }
  }
  if (added) arrived(added, more, from);
  return rest;
}

function make(o) {
  const L = { by: null, label: null, on: true, ...o };
  L.bbox = extent(L.fc);
  L.kinds = { pg: 0, ln: 0, pt: 0 };
  for (const f of L.fc.features) {
    const t = f.geometry && f.geometry.type;
    if (/Polygon/.test(t)) L.kinds.pg++; else if (/LineString/.test(t)) L.kinds.ln++; else if (/Point/.test(t)) L.kinds.pt++;
  }
  L.fields = fieldsOf(L.fc).filter((f) => !(L.dxf && f.startsWith("_")));
  if (L.dxf) {
    L.look = L.look === "ours" ? "ours" : "file";
    L.hide = Array.isArray(L.hide) ? L.hide : [];
    const [w, s, e, n] = L.bbox;
    // pixels per metre at zoom 0 (512 px tiles), at the drawing's latitude, for text heights
    L.k0 = 512 / (40075016.686 * Math.cos(((Number.isFinite(s) ? (s + n) / 2 : 31.5) * Math.PI) / 180));
    void w; void e;
  }
  return L;
}
function add(l, g) {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join("");
  const used = new Set(layers.map((x) => x.color));
  const L = make({ id, name: l.name, file: g.file ? g.file.name : g.name + ".shp", fc: l.fc, crs: l.crs, ts: Date.now(),
    color: COLORS.find((c) => !used.has(c)) || COLORS[layers.length % COLORS.length],
    ...(l.dxf ? { dxf: { note: l.dxf.note || "", layers: l.dxf.layers.slice(0, MAX_DXF_LAYERS).map(({ name, n, color }) => ({ name, n, color })) },
      look: "file", hide: l.dxf.layers.filter((x) => x.hidden).map((x) => x.name), by: "שכבה" } : {}) });
  const nf = L.dxf ? null : L.fields.find((f) => NAME_RE.test(f));
  if (nf && L.fc.features.length <= 5000) L.label = nf;
  layers.push(L);
  row(L);
  draw(L);
  render();
  saveAll(L).then(render);
  state.touch();
  return L;
}
function arrived(L, count, from) {
  fit(L);
  const kinds = [L.kinds.pg && `${n2(L.kinds.pg)} שטחים`, L.kinds.ln && `${n2(L.kinds.ln)} קווים`, L.kinds.pt && `${n2(L.kinds.pt)} נקודות`].filter(Boolean).join(", ");
  const conv = (L.crs && L.crs !== "wgs84" ? ` הקואורדינטות הומרו מ${CRS_HE[L.crs]}.` : "") +
    (L.dxf && L.hide.length ? ` ${n2(L.hide.length)} שכבות שרטוט כבויות או מוקפאות בקובץ מוסתרות (אפשר להציג אותן בהגדרות השכבה).` : "");
  const [w, s, e, n] = L.bbox;
  const out = !(w <= 38.5 && e >= 31.5 && s <= 35 && n >= 27.8);
  notify(count > 1 ? `נפתחו ${count} שכבות.${conv}` : `"${L.name}" נפתחה כשכבה: ${kinds}.${conv}${out ? " השכבה מחוץ לאזור המפה." : ""}`,
    { type: out ? "error" : "ok", ms: 7000 });
  if (from === "layers") { highlight("fl-" + L.id); return; }
  if (phone.matches && opts.closeFiles) opts.closeFiles();
}
function fit(L) {
  const [w, s, e, n] = L.bbox;
  if (!Number.isFinite(w)) return;
  const pad = phone.matches ? { top: 110, bottom: 60 + innerHeight * 0.4, left: 30, right: 30 } : { top: 80, bottom: 100, left: 360, right: 370 };
  if (e - w < 0.002 && n - s < 0.002) map.flyTo({ center: [(w + e) / 2, (s + n) / 2], zoom: 15 });
  else map.fitBounds([[w, s], [e, n]], { padding: pad, duration: 900, maxZoom: 16, pitch: Math.min(map.getPitch(), 45) });
}

// ---------- fields and classes ----------
function fieldsOf(fc) {
  const seen = new Set();
  for (const f of fc.features.slice(0, 3000)) for (const k of Object.keys(f.properties || {})) { seen.add(k); if (seen.size >= 80) break; }
  return [...seen];
}
// a field's colours: up to 12 values (by count) or, for a number field with more, 5 classes by quantile
function classesOf(L, field) {
  const counts = new Map();
  let num = true;
  const nums = [];
  for (const f of L.fc.features) {
    const v = f.properties ? f.properties[field] : undefined;
    if (v == null || v === "") continue;
    const k = String(v);
    counts.set(k, (counts.get(k) || 0) + 1);
    const x = typeof v === "number" ? v : Number(String(v).trim());
    if (num && Number.isFinite(x) && String(v).trim() !== "") nums.push(x); else num = false;
  }
  if (num && counts.size > 12 && nums.length) {
    nums.sort((a, b) => a - b);
    const breaks = [];
    for (let i = 1; i < 5; i++) { const b = nums[Math.floor(nums.length * i / 5)]; if (!breaks.length || b > breaks[breaks.length - 1]) breaks.push(b); }
    if (breaks[0] === nums[0]) breaks.shift();
    const edges = [nums[0], ...breaks, nums[nums.length - 1]];
    const fmt = (x) => (Math.abs(x) >= 100 ? Math.round(x) : +x.toPrecision(3)).toLocaleString("he-IL");
    const rows = edges.slice(0, -1).map((a, i) => ({ label: `${fmt(a)} עד ${fmt(edges[i + 1])}`, color: SEQ[Math.round(i * (SEQ.length - 1) / Math.max(1, edges.length - 2))], n: 0 }));
    for (const x of nums) { let i = 0; while (i < breaks.length && x >= breaks[i]) i++; rows[i].n++; }
    return { kind: "num", breaks, colors: rows.map((r) => r.color), rows };
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const keep = top.slice(0, 12);
  const rest = top.slice(12).reduce((s, [, n]) => s + n, 0) + (L.fc.features.length - top.reduce((s, [, n]) => s + n, 0));
  const rows = keep.map(([v, n], i) => ({ value: v, label: v, color: PAL[i], n }));
  if (rest) rows.push({ label: top.length > 12 ? "אחר או ללא ערך" : "ללא ערך", color: GREY, n: rest });
  return { kind: "cat", rows };
}
function colorExpr(L) {
  if (!L.by) return L.color;
  const c = L.cls || (L.cls = classesOf(L, L.by));
  if (c.kind === "num") {
    const stops = [];
    c.breaks.forEach((b, i) => stops.push(b, c.colors[i + 1]));
    return ["case", ["!", ["has", L.by]], GREY,
      ["step", ["to-number", ["get", L.by], -1e308], GREY, -1e307, c.colors[0], ...stops]];
  }
  const vals = c.rows.filter((r) => r.value !== undefined);
  if (!vals.length) return L.color;
  return ["match", ["to-string", ["get", L.by]], ...vals.flatMap((r) => [r.value, r.color]), GREY];
}

// ---------- the map ----------
// what each map layer shows, and how: one place for draw() and restyle()
function looks(L) {
  const C = L.dxf && L.look === "file" ? ["coalesce", ["get", "_c"], L.color] : colorExpr(L);
  const shown = L.dxf && L.hide.length ? ["match", ["get", "שכבה"], L.hide, false, true] : true;
  const all = (...f) => ["all", ...f, shown];
  const dash = ["coalesce", ["get", "_d"], 0];
  const notText = ["!", ["has", "_t"]];
  const w = (a, b) => (L.dxf && L.look === "file"
    ? ["interpolate", ["linear"], ["zoom"], 8, ["*", a / 1.8, ["coalesce", ["get", "_w"], 1.2]], 15, ["*", b / 3.5, ["coalesce", ["get", "_w"], 1.6]]]
    : ["interpolate", ["linear"], ["zoom"], 8, a, 15, b]);
  const o = {
    fill: { filter: all(isPoly), paint: { "fill-color": C, "fill-opacity": L.dxf ? ["coalesce", ["get", "_f"], 0.32] : 0.32 } },
    edge: { filter: L.dxf ? all(isPoly, ["==", dash, 0]) : isPoly, paint: { "line-color": C, "line-width": w(0.8, 1.8) } },
    line: { filter: L.dxf ? all(isLine, ["==", dash, 0]) : isLine, paint: { "line-color": C, "line-width": w(1.8, 3.5) } },
    pt: { filter: L.dxf ? all(isPoint, notText) : isPoint, paint: { "circle-color": C } },
    lbl: { filter: L.dxf ? all(notText) : undefined },
  };
  if (L.dxf) {
    for (const k of Object.keys(DASHES)) o[k] = { filter: all(["!", isPoint], ["==", dash, +k[1]]), paint: { "line-color": C, "line-width": w(1.4, 2.8) } };
    // a text at its height in metres: pixels = height x k0 x 2^zoom; shown from the zoom where it
    // reaches 4 px (_z, a step per zoom since a filter cannot compare zoom with a field)
    const steps = [];
    for (let z = 1; z <= 24; z++) steps.push(z, ["case", ["<=", ["get", "_z"], z], 1, 0]);
    o.txt = { filter: all(["has", "_t"]),
      paint: { "text-color": L.look === "file" ? ["coalesce", ["get", "_c"], "#1d2420"] : "#1d2420", "text-opacity": ["step", ["zoom"], ["case", ["<=", ["get", "_z"], 0], 1, 0], ...steps] },
      // a stop at every zoom: symbol sizes are interpolated between the two stops around the tile's zoom
      size: ["interpolate", ["exponential", 2], ["zoom"], ...Array.from({ length: 25 }, (_, z) => [z, ["*", ["coalesce", ["get", "_h"], 1], L.k0 * 2 ** z]]).flat()] };
  }
  return o;
}
// the zoom at which each text reaches 4 px, once per layer
function textZooms(L) {
  if (!L.dxf || L.zDone) return;
  for (const f of L.fc.features) {
    const p = f.properties;
    if (p && p._t) p._z = Math.max(0, Math.ceil(Math.log2(4 / Math.max(1e-6, (p._h || 1) * L.k0))));
  }
  L.zDone = true;
}
function draw(L) {
  if (!map || map.getSource(src(L))) { if (map) restyle(L); return; }
  textZooms(L);
  map.addSource(src(L), { type: "geojson", data: L.fc, attribution: "שכבה מקובץ שלכם" });
  const [fill, edge, line, pt, lbl] = ids(L), o = looks(L), before = UNDER_BRIDGES;
  const F = (k) => (o[k].filter ? { filter: o[k].filter } : {});
  map.addLayer({ id: fill, type: "fill", source: src(L), ...F("fill"), paint: o.fill.paint }, before);
  map.addLayer({ id: edge, type: "line", source: src(L), ...F("edge"), paint: o.edge.paint }, before);
  map.addLayer({ id: line, type: "line", source: src(L), ...F("line"), layout: { "line-cap": "round", "line-join": "round" }, paint: o.line.paint }, before);
  if (L.dxf) for (const k of Object.keys(DASHES)) {
    map.addLayer({ id: `x-fl-${L.id}-${k}`, type: "line", source: src(L), filter: o[k].filter,
      layout: { "line-cap": k === "d1" ? "butt" : "round", "line-join": "round" }, paint: { ...o[k].paint, "line-dasharray": DASHES[k] } }, before);
  }
  map.addLayer({ id: pt, type: "circle", source: src(L), ...F("pt"),
    paint: { ...o.pt.paint, "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, L.dxf ? 2.5 : 3.5, 14, L.dxf ? 4.5 : 6.5], "circle-stroke-color": "#ffffff", "circle-stroke-width": L.dxf ? 1 : 1.5, "circle-pitch-alignment": "map" } });
  if (L.dxf) {
    map.addLayer({ id: `x-fl-${L.id}-txt`, type: "symbol", source: src(L), filter: o.txt.filter,
      layout: { "text-field": ["get", "_t"], "text-font": FONT, "text-size": o.txt.size, "text-rotate": ["-", 0, ["coalesce", ["get", "_r"], 0]],
        "text-rotation-alignment": "map", "text-pitch-alignment": "map", "text-anchor": ["coalesce", ["get", "_a"], "bottom-left"],
        "text-allow-overlap": true, "text-ignore-placement": true, "text-max-width": 1000, "text-line-height": 1.25, "text-padding": 0 },
      paint: { ...o.txt.paint, "text-halo-color": "rgba(255,255,255,.7)", "text-halo-width": 0.6 } });
  }
  map.addLayer({ id: lbl, type: "symbol", source: src(L), ...F("lbl"),
    layout: { visibility: L.label ? "visible" : "none", "text-field": L.label ? ["to-string", ["get", L.label]] : "", "text-font": FONT, "text-size": 12,
      "text-max-width": 9, "text-optional": true, "text-padding": 3,
      "text-anchor": ["match", ["geometry-type"], ["Point", "MultiPoint"], "top", "center"],
      "text-offset": ["match", ["geometry-type"], ["Point", "MultiPoint"], ["literal", [0, 0.8]], ["literal", [0, 0]]] },
    paint: { "text-color": "#1d2420", "text-halo-color": "rgba(255,255,255,.92)", "text-halo-width": 1.5 } });
}
function restyle(L) {
  const [fill, edge, line, pt, lbl] = ids(L), o = looks(L);
  if (!map.getLayer(fill)) return;
  const byKey = { fill, edge, line, pt, lbl };
  if (L.dxf) for (const k of [...Object.keys(DASHES), "txt"]) byKey[k] = `x-fl-${L.id}-${k}`;
  for (const [k, id] of Object.entries(byKey)) {
    if (!map.getLayer(id)) continue;
    if (o[k].filter) map.setFilter(id, o[k].filter);
    for (const [prop, v] of Object.entries(o[k].paint || {})) map.setPaintProperty(id, prop, v);
  }
  map.setLayoutProperty(lbl, "visibility", L.label ? "visible" : "none");
  if (L.label) map.setLayoutProperty(lbl, "text-field", ["to-string", ["get", L.label]]);
}
function undraw(L) {
  for (const id of ids(L)) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(src(L))) map.removeSource(src(L));
}
function set(L, on) {
  L.on = on;
  const inp = $("fl-" + L.id);
  if (inp) inp.checked = on;
  const o = $(`fl-${L.id}-opts`);
  if (o) o.hidden = !on;
  if (on) draw(L); else { undraw(L); hide(); }
  render();
  $("layers").dispatchEvent(new Event("change", { bubbles: true }));
  state.touch();
}
function remove(L) {
  undraw(L);
  layers = layers.filter((x) => x !== L);
  for (const id of [`fl-${L.id}-row`, `fl-${L.id}-opts`]) { const el = $(id); if (el) el.remove(); }
  unsave(L.id);
  hide();
  render();
  $("layers").dispatchEvent(new Event("change", { bubbles: true }));
  state.touch();
  toastOk(`"${L.name}" הוסרה מהמפה ומהדפדפן`);
}
function download(L) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(L.fc)], { type: "application/geo+json" }));
  a.download = (L.name.replace(/[\\/:*?"<>|]+/g, "_") || "layer") + ".geojson";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- the layers panel: a toggle and its settings block ----------
function row(L) {
  const grp = $("lg-mine");
  if (!grp) return;
  const lab = document.createElement("label");
  lab.className = "chk fl-row";
  lab.id = `fl-${L.id}-row`;
  lab.title = `שכבה מקובץ: ${L.file || L.name}, ${n2(L.fc.features.length)} פריטים. שמורה רק בדפדפן הזה`;
  lab.innerHTML = `<input type="checkbox" id="fl-${L.id}"> <span></span> <small class="prof-src">מקובץ</small>`;
  lab.querySelector("span").textContent = L.name;
  const inp = lab.querySelector("input");
  inp.dataset.name = L.name;
  inp.checked = L.on;
  inp.onchange = () => set(L, inp.checked);
  const o = document.createElement("div");
  o.id = `fl-${L.id}-opts`;
  o.className = "sat-opts fl-opts";
  o.hidden = !L.on;
  const opt = (v, t, sel) => `<option value="${esc(v)}"${sel ? " selected" : ""}>${esc(t)}</option>`;
  const fields = L.fields.map((f) => [f, f]);
  const dxfTop = L.dxf ? `<div class="seg fl-look" id="fl-${L.id}-look" role="group" aria-label="צבעים"><button type="button" data-look="file"${L.look === "file" ? ' class="on"' : ""} title="הצבעים, סוגי הקו, העוביים והטקסטים כפי שהם בשרטוט">צבעי הקובץ</button><button type="button" data-look="ours"${L.look === "ours" ? ' class="on"' : ""} title="צבע לפי שדה לבחירה, למשל שכבת השרטוט, עם מקרא">צבע לפי שדה</button></div>` : "";
  const dxfList = L.dxf ? `<details class="fl-dxl" id="fl-${L.id}-dxl"${L.dxf.layers.length <= 12 ? " open" : ""}><summary>שכבות בשרטוט (${n2(L.dxf.layers.length)})</summary>
      <div class="row fl-dxl-acts"><button type="button" class="link" data-all="1">הצגת הכול</button><button type="button" class="link" data-all="0">הסתרת הכול</button></div><div class="fl-dxl-list"></div></details>
    ${L.dxf.note ? `<p class="fine fl-note"></p>` : ""}` : "";
  o.innerHTML = `${dxfTop}<div class="fl-legend" id="fl-${L.id}-lg"></div>
    <label class="plain fl-by" id="fl-${L.id}-byl"${L.dxf && L.look === "file" ? " hidden" : ""}>צבע לפי <select id="fl-${L.id}-by">${opt("", "צבע אחד", !L.by)}${fields.map(([v, t]) => opt(v, t, v === L.by)).join("")}</select></label>
    <label class="plain">שמות על המפה <select id="fl-${L.id}-lb">${opt("", "בלי שמות", !L.label)}${fields.map(([v, t]) => opt(v, t, v === L.label)).join("")}</select></label>
    <label class="plain fl-color" id="fl-${L.id}-cl"${L.by || L.dxf && L.look === "file" ? " hidden" : ""}>צבע השכבה <input type="color" id="fl-${L.id}-c" value="${esc(L.color)}"></label>
    ${dxfList}
    <div class="row fl-acts"><button type="button" class="btn quiet" data-a="fit">התמקדות</button><button type="button" class="btn quiet" data-a="dl" title="הורדה כ-GeoJSON ב-WGS84, למשל להמרה של Shapefile">הורדת GeoJSON</button>${L.kinds.ln || L.kinds.pt ? `<button type="button" class="btn quiet" data-a="trk" title="פתיחה כמסלול: חתך שטח, עלייה וירידה, טיסה לאורכו">כמסלול</button>` : ""}<button type="button" class="btn quiet" data-a="rm">הסרה</button></div>
    <p class="fine">${n2(L.fc.features.length)} פריטים${L.crs && L.crs !== "wgs84" ? `, הומרו מ${esc(CRS_HE[L.crs])}` : ""}. השכבה נקראה בדפדפן ושמורה רק בו: היא לא נשלחת לשרת, לא נכללת בקישור השיתוף ולא מוצגת במפה מוטמעת.</p>`;
  const foot = $("fl-foot");
  if (foot) foot.before(lab, o); else grp.append(lab, o);
  o.querySelector(`#fl-${L.id}-by`).onchange = (e) => { L.by = e.target.value || null; L.cls = null; o.querySelector(`#fl-${L.id}-cl`).hidden = !!L.by; restyle(L); legend(L); saveMeta(L); };
  if (L.dxf) dxfControls(L, o);
  o.querySelector(`#fl-${L.id}-lb`).onchange = (e) => { L.label = e.target.value || null; restyle(L); saveMeta(L); };
  o.querySelector(`#fl-${L.id}-c`).oninput = (e) => { if (!COLOR_RE.test(e.target.value)) return; L.color = e.target.value; restyle(L); render(); };
  o.querySelector(`#fl-${L.id}-c`).onchange = () => saveMeta(L);
  o.querySelector(".fl-acts").onclick = (e) => {
    const a = e.target.closest("button")?.dataset.a;
    if (a === "fit") fit(L);
    else if (a === "dl") download(L);
    else if (a === "rm") remove(L);
    else if (a === "trk" && opts.toTrack) opts.toTrack(new File([JSON.stringify(L.fc)], L.name + ".geojson", { type: "application/geo+json" }));
  };
  addLayerIds("fl-" + L.id, ids(L));
  legend(L);
}
function legend(L) {
  const box = $(`fl-${L.id}-lg`);
  if (!box) return;
  if (!L.by || L.dxf && L.look === "file") { box.innerHTML = ""; return; }
  const c = L.cls || (L.cls = classesOf(L, L.by));
  box.innerHTML = `<div class="sat-classes">${c.rows.map((r) => `<span><i class="pl-sw fill" style="--c:${esc(r.color)}"></i>${esc(r.label)} <small>(${n2(r.n)})</small></span>`).join("")}</div>`;
}

// a DXF drawing's settings: the look switch, and its CAD layers with counts, each on or off
function dxfControls(L, o) {
  const note = o.querySelector(".fl-note");
  if (note) note.textContent = L.dxf.note;
  o.querySelector(`#fl-${L.id}-look`).onclick = (e) => {
    const b = e.target.closest("button[data-look]");
    if (!b || b.dataset.look === L.look) return;
    L.look = b.dataset.look;
    for (const x of o.querySelectorAll(".fl-look button")) x.classList.toggle("on", x === b);
    o.querySelector(`#fl-${L.id}-byl`).hidden = L.look === "file";
    o.querySelector(`#fl-${L.id}-cl`).hidden = L.look === "file" || !!L.by;
    restyle(L); legend(L); render(); saveMeta(L);
  };
  const list = o.querySelector(".fl-dxl-list");
  const hidden = new Set(L.hide);
  for (const [i, l] of L.dxf.layers.entries()) {
    const lab = document.createElement("label");
    lab.className = "chk fl-dxl-row";
    lab.innerHTML = `<input type="checkbox" data-i="${i}"> <i class="pl-sw fill"></i><span dir="auto"></span> <small></small>`;
    lab.querySelector("input").checked = !hidden.has(l.name);
    lab.querySelector("i").style.setProperty("--c", COLOR_RE.test(l.color) ? l.color : GREY);
    lab.querySelector("span").textContent = l.name;
    lab.querySelector("small").textContent = `(${n2(l.n)})`;
    list.append(lab);
  }
  const apply = () => {
    L.hide = [...list.querySelectorAll("input")].filter((x) => !x.checked).map((x) => L.dxf.layers[+x.dataset.i].name);
    restyle(L); saveMeta(L);
  };
  list.onchange = (e) => { e.stopPropagation(); apply(); };
  o.querySelector(".fl-dxl-acts").onclick = (e) => {
    const b = e.target.closest("button[data-all]");
    if (!b) return;
    for (const x of list.querySelectorAll("input")) x.checked = b.dataset.all === "1";
    apply();
  };
}

/** Ask which coordinate system a drawing is in (CAD files carry none). Resolves "itm", "utm36", "wgs84" or null. */
function askCrs(msg) {
  return new Promise((res) => {
    let d = $("fl-crs-dlg");
    if (!d) {
      d = document.createElement("dialog");
      d.id = "fl-crs-dlg";
      d.dir = "rtl";
      d.innerHTML = `<form method="dialog" class="emb"><h2>באיזו מערכת קואורדינטות השרטוט?</h2><p class="fine" id="fl-crs-msg"></p>
        <label class="chk"><input type="radio" name="crs" value="itm" checked> רשת ישראל החדשה (ITM, EPSG:2039), הנפוצה בשרטוטי מדידה בארץ</label>
        <label class="chk"><input type="radio" name="crs" value="utm36"> UTM אזור 36 צפון (EPSG:32636)</label>
        <label class="chk"><input type="radio" name="crs" value="wgs84"> קו רוחב וקו אורך (WGS84)</label>
        <p class="fine">שרטוט בקואורדינטות מקומיות (שמתחיל בנקודה 0,0 של האתר) אי אפשר למקם: צריך לשמור אותו מחדש בקואורדינטות ITM. ברשת ישראל הישנה (קסיני) צריך להמיר ל-ITM.</p>
        <div class="emb-acts"><button class="btn" value="ok">מיקום השרטוט</button><button class="btn quiet" value="">ביטול</button></div></form>`;
      document.body.append(d);
    }
    d.querySelector("#fl-crs-msg").textContent = msg;
    d.onclose = () => res(d.returnValue === "ok" ? d.querySelector("input[name=crs]:checked").value : null);
    d.returnValue = "";
    d.showModal();
  });
}

// ---------- the files pane: a list of the layers ----------
function render() {
  const ul = $("fl-list");
  if (!ul) return;
  ul.innerHTML = "";
  $("fl-list-h").hidden = !layers.length;
  for (const L of layers) {
    const li = document.createElement("li");
    li.className = "trk-file fl-file";
    li.style.setProperty("--c", L.color);
    const k = [L.kinds.pg && `${n2(L.kinds.pg)} שטחים`, L.kinds.ln && `${n2(L.kinds.ln)} קווים`, L.kinds.pt && `${n2(L.kinds.pt)} נקודות`].filter(Boolean).join(" · ");
    li.innerHTML = `<div class="trk-h"><i class="sw"></i><b dir="auto"></b><span class="info">${k}</span></div>
      <div class="row trk-act"><button type="button" class="btn ghost" data-a="on">${L.on ? "הסתרה" : "הצגה"}</button><button type="button" class="btn ghost" data-a="fit">התמקדות</button><button type="button" class="btn ghost" data-a="set">צבעים ושדות</button><button type="button" class="btn ghost" data-a="rm">הסרה</button></div>`;
    li.querySelector("b").textContent = L.name;
    li.querySelector("b").title = L.file || L.name;
    li.querySelector(".trk-act").onclick = (e) => {
      const a = e.target.closest("button")?.dataset.a;
      if (a === "on") set(L, !L.on);
      else if (a === "fit") { if (!L.on) set(L, true); fit(L); }
      else if (a === "rm") remove(L);
      else if (a === "set") showSettings(L);
    };
    ul.appendChild(li);
  }
}
function showSettings(L) {
  if (!L.on) set(L, true);
  if (opts.showLayers) opts.showLayers();
  openGroupOf("fl-" + L.id);
  requestAnimationFrame(() => {
    const gear = $("ly-chips") && $("ly-chips").querySelector(`[data-key="fl-${CSS.escape(L.id)}"] .ly-chip-set`);
    if (gear) gear.click(); else highlight("fl-" + L.id);
  });
}

// ---------- the click card (explore) ----------
export function onMapClick(e) {
  const box = [[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]];
  const secs = [];
  for (const L of layers) {
    if (!L.on) continue;
    const ls = ids(L).filter((id) => !id.endsWith("-lbl") && map.getLayer(id));
    if (!ls.length) continue;
    const seen = new Set();
    for (const f of map.queryRenderedFeatures(box, { layers: ls })) {
      const key = JSON.stringify(f.properties);
      if (seen.has(key)) continue;
      seen.add(key);
      const p = f.properties || {};
      const nf = L.label || L.fields.find((k) => NAME_RE.test(k));
      const title = (nf && p[nf] != null && String(p[nf])) || (L.dxf && (p["טקסט"] || (p["סוג"] && `${String(p["סוג"]).replace(/ \(.*$/, "")} בשכבה ${p["שכבה"]}`))) || "פריט מ" + L.name;
      const rows = Object.entries(p).filter(([k, v]) => v != null && v !== "" && !(L.dxf && k.startsWith("_"))).slice(0, 40).map(([k, v]) => {
        const t = String(v).slice(0, 600);
        const val = /^https:\/\/\S+$/.test(t) ? `<a href="${esc(t)}" target="_blank" rel="noopener noreferrer">פתיחה ↗</a>` : esc(t).replace(/\n/g, "<br>");
        return `<dt>${esc(k)}</dt><dd dir="auto">${val}</dd>`;
      });
      secs.push(`<b class="ov-h" dir="auto">${esc(title)}</b>${rows.length ? `<dl>${rows.join("")}</dl>` : ""}<p class="fine">${esc(L.name)}: שכבה מקובץ שלכם, שמורה רק בדפדפן הזה.</p>`);
      if (secs.length >= 4) break;
    }
    if (secs.length >= 4) break;
  }
  if (!secs.length) { hide(); return false; }
  $("fl-card-body").innerHTML = `<div dir="rtl">${secs.map((s) => `<section class="ov-sec">${s}</section>`).join("")}</div>`;
  $("fl-card").hidden = false;
  return true;
}
export function hide() { const c = $("fl-card"); if (c) c.hidden = true; }

// ---------- link: which of this browser's layers are on ----------
export const flState = {
  getState: () => { const on = layers.filter((L) => L.on).map((L) => L.id); return on.length ? { on: on.join(".") } : null; },
  setState: async (s) => {
    await ready;
    for (const id of String(s.on || "").split(".")) {
      const L = layers.find((x) => x.id === id);
      if (L && !L.on) set(L, true);
    }
  },
};

export function init(m, o = {}) {
  map = m; opts = o;
  if (EMBED) return;
  $("fl-card-x").onclick = hide;
  // the way in from the layers panel: "השכבות שלי"
  const grp = $("lg-mine");
  if (grp) {
    const foot = document.createElement("div");
    foot.id = "fl-foot";
    foot.innerHTML = `<button type="button" class="link" id="fl-open" title="Shapefile (zip), GeoJSON, KML, KMZ, GPX, CSV עם קואורדינטות או שרטוט DXF, גם ברשת ישראל (ITM)">פתיחת שכבה מקובץ במחשב</button>
      <input type="file" id="fl-input" accept="${LAYER_ACCEPT}" multiple hidden>
      <p class="fine">Shapefile (קובץ zip, או shp עם dbf ו-prj יחד), GeoJSON, KML, KMZ, GPX, CSV עם קואורדינטות או שרטוט DXF (אוטוקאד), גם ברשת ישראל (ITM). הקובץ נקרא בדפדפן, לא נשלח לשרת, ונשמר רק בדפדפן הזה.</p>`;
    grp.querySelector("summary").after(foot);
    $("fl-open").onclick = () => $("fl-input").click();
    $("fl-input").onchange = (e) => { const f = [...e.target.files]; e.target.value = ""; take(f, { force: true, from: "layers" }); };
  }
  state.addShareNote(() => (layers.some((L) => L.on) ? "שכבות מקבצים לא נכללות בקישור: הן שמורות רק בדפדפן שלכם." : null));
  ready = (typeof indexedDB === "undefined" ? Promise.resolve() : loadSaved()).catch((e) => console.warn("file layers", e));
}

/** How many layers there are (to tell whether a take() added one). */
export const count = () => layers.length;

/** Open the file picker for a layer (the tools list item "שכבה מקובץ"). */
export function pick() { const i = $("fl-input"); if (i) i.click(); }

/** A layer of the viewer's own, as drawn, for the download of what the map shows (viewexport.js, in this browser only). */
export function forCut(id) {
  const L = layers.find((x) => x.id === id), hide = new Set((L && L.hide) || []);
  return L ? { features: L.fc.features.filter((f) => !(L.dxf && hide.has(f.properties?.["שכבה"]))).map((f) => ({ ...f, properties: Object.fromEntries(Object.entries(f.properties || {}).filter(([k]) => k[0] !== "_")) })) } : null;
}
