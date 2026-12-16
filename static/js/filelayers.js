// Layers from the viewer's own files ("שכבה מקובץ"): a Shapefile, GeoJSON, KML / KMZ, CSV or
// GPX read in the browser (gisfiles.js) and drawn as a GIS layer: areas filled, lines, points,
// a colour per file or by a field (with a legend), names from a field, and every attribute in
// a card on an explore click. Not routes: those stay in tracks.js, which hands over the files
// that look like layers (take()), and either side can pass a file to the other.
//
// Nothing leaves the browser. Each layer is kept in this browser only (IndexedDB
// "topo-file-layers": its data and its look apart), until removed; never in the share link,
// never in an embed. The link keeps only which of this browser's layers are on (fl=on:<id>.<id>,
// random local ids), so a reload restores the view and anyone else's browser ignores them.
// Toggles sit in the layers panel group "השכבות שלי" (so search, chips, opacity and the ⚙
// settings block treat them as layers), and the files pane lists them too.
import { $, notify, toastOk, toastErr } from "./util.js";
import * as state from "./state.js";
import { addLayerIds, highlight, openGroupOf } from "./layerpanel.js";
import { groupFiles, kindOf, readLayers, LAYER_ACCEPT } from "./gisfiles.js";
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
const ids = (L) => ["fill", "edge", "line", "pt", "lbl"].map((k) => `x-fl-${L.id}-${k}`);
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
const meta = (L) => ({ id: L.id, name: L.name, file: L.file, color: L.color, by: L.by, label: L.label, crs: L.crs, ts: L.ts, n: L.fc.features.length });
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
  return { id: m.id, name: str(m.name, 200) || "שכבה", file: str(m.file, 300), color: COLOR_RE.test(m.color) ? m.color : COLORS[0],
    by: str(m.by, 100), label: str(m.label, 100), crs: m.crs in CRS_HE ? m.crs : "wgs84", ts: Number(m.ts) || 0 };
}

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
    catch (e) { done(); notify(e.message || "לא הצלחנו לקרוא את הקובץ", { type: "error", ms: 10000 }); continue; }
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
  L.fields = fieldsOf(L.fc);
  return L;
}
function add(l, g) {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join("");
  const used = new Set(layers.map((x) => x.color));
  const L = make({ id, name: l.name, file: g.file ? g.file.name : g.name + ".shp", fc: l.fc, crs: l.crs, ts: Date.now(),
    color: COLORS.find((c) => !used.has(c)) || COLORS[layers.length % COLORS.length] });
  const nf = L.fields.find((f) => NAME_RE.test(f));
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
  const conv = L.crs && L.crs !== "wgs84" ? ` הקואורדינטות הומרו מ${CRS_HE[L.crs]}.` : "";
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
function firstSymbol() {
  for (const l of map.getStyle().layers) if (l.type === "symbol" && !l.id.startsWith("x-")) return l.id;
  return undefined;
}
function draw(L) {
  if (!map || map.getSource(src(L))) { if (map) restyle(L); return; }
  map.addSource(src(L), { type: "geojson", data: L.fc, attribution: "שכבה מקובץ שלכם" });
  const [fill, edge, line, pt, lbl] = ids(L), C = colorExpr(L), before = firstSymbol();
  map.addLayer({ id: fill, type: "fill", source: src(L), filter: isPoly, paint: { "fill-color": C, "fill-opacity": 0.32 } }, before);
  map.addLayer({ id: edge, type: "line", source: src(L), filter: isPoly, paint: { "line-color": C, "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.8, 15, 1.8] } }, before);
  map.addLayer({ id: line, type: "line", source: src(L), filter: isLine, layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": C, "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.8, 15, 3.5] } }, before);
  map.addLayer({ id: pt, type: "circle", source: src(L), filter: isPoint,
    paint: { "circle-color": C, "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, 3.5, 14, 6.5], "circle-stroke-color": "#ffffff", "circle-stroke-width": 1.5, "circle-pitch-alignment": "map" } });
  map.addLayer({ id: lbl, type: "symbol", source: src(L),
    layout: { visibility: L.label ? "visible" : "none", "text-field": L.label ? ["to-string", ["get", L.label]] : "", "text-font": FONT, "text-size": 12,
      "text-max-width": 9, "text-optional": true, "text-padding": 3,
      "text-anchor": ["match", ["geometry-type"], ["Point", "MultiPoint"], "top", "center"],
      "text-offset": ["match", ["geometry-type"], ["Point", "MultiPoint"], ["literal", [0, 0.8]], ["literal", [0, 0]]] },
    paint: { "text-color": "#1d2420", "text-halo-color": "rgba(255,255,255,.92)", "text-halo-width": 1.5 } });
}
function restyle(L) {
  const [fill, edge, line, pt, lbl] = ids(L), C = colorExpr(L);
  if (!map.getLayer(fill)) return;
  map.setPaintProperty(fill, "fill-color", C);
  map.setPaintProperty(edge, "line-color", C);
  map.setPaintProperty(line, "line-color", C);
  map.setPaintProperty(pt, "circle-color", C);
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
  o.innerHTML = `<div class="fl-legend" id="fl-${L.id}-lg"></div>
    <label class="plain">צבע לפי <select id="fl-${L.id}-by">${opt("", "צבע אחד", !L.by)}${fields.map(([v, t]) => opt(v, t, v === L.by)).join("")}</select></label>
    <label class="plain">שמות על המפה <select id="fl-${L.id}-lb">${opt("", "בלי שמות", !L.label)}${fields.map(([v, t]) => opt(v, t, v === L.label)).join("")}</select></label>
    <label class="plain fl-color" id="fl-${L.id}-cl"${L.by ? " hidden" : ""}>צבע השכבה <input type="color" id="fl-${L.id}-c" value="${esc(L.color)}"></label>
    <div class="row fl-acts"><button type="button" class="btn quiet" data-a="fit">התמקדות</button><button type="button" class="btn quiet" data-a="dl" title="הורדה כ-GeoJSON ב-WGS84, למשל להמרה של Shapefile">הורדת GeoJSON</button>${L.kinds.ln || L.kinds.pt ? `<button type="button" class="btn quiet" data-a="trk" title="פתיחה כמסלול: חתך שטח, עלייה וירידה, טיסה לאורכו">כמסלול</button>` : ""}<button type="button" class="btn quiet" data-a="rm">הסרה</button></div>
    <p class="fine">${n2(L.fc.features.length)} פריטים${L.crs && L.crs !== "wgs84" ? `, הומרו מ${esc(CRS_HE[L.crs])}` : ""}. השכבה נקראה בדפדפן ושמורה רק בו: היא לא נשלחת לשרת, לא נכללת בקישור השיתוף ולא מוצגת במפה מוטמעת.</p>`;
  const foot = $("fl-foot");
  if (foot) foot.before(lab, o); else grp.append(lab, o);
  o.querySelector(`#fl-${L.id}-by`).onchange = (e) => { L.by = e.target.value || null; L.cls = null; o.querySelector(`#fl-${L.id}-cl`).hidden = !!L.by; restyle(L); legend(L); saveMeta(L); };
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
  if (!L.by) { box.innerHTML = ""; return; }
  const c = L.cls || (L.cls = classesOf(L, L.by));
  box.innerHTML = `<div class="sat-classes">${c.rows.map((r) => `<span><i class="pl-sw fill" style="--c:${esc(r.color)}"></i>${esc(r.label)} <small>(${n2(r.n)})</small></span>`).join("")}</div>`;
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
    const ls = ids(L).slice(0, 4).filter((id) => map.getLayer(id));
    if (!ls.length) continue;
    const seen = new Set();
    for (const f of map.queryRenderedFeatures(box, { layers: ls })) {
      const key = JSON.stringify(f.properties);
      if (seen.has(key)) continue;
      seen.add(key);
      const p = f.properties || {};
      const nf = L.label || L.fields.find((k) => NAME_RE.test(k));
      const title = (nf && p[nf] != null && String(p[nf])) || "פריט מ" + L.name;
      const rows = Object.entries(p).filter(([, v]) => v != null && v !== "").slice(0, 40).map(([k, v]) => {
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
    foot.innerHTML = `<button type="button" class="link" id="fl-open" title="Shapefile (zip), GeoJSON, KML, KMZ, GPX או CSV עם קואורדינטות, גם ברשת ישראל (ITM)">פתיחת שכבה מקובץ במחשב</button>
      <input type="file" id="fl-input" accept="${LAYER_ACCEPT}" multiple hidden>
      <p class="fine">Shapefile (קובץ zip, או shp עם dbf ו-prj יחד), GeoJSON, KML, KMZ, GPX או CSV עם קואורדינטות, גם ברשת ישראל (ITM). הקובץ נקרא בדפדפן, לא נשלח לשרת, ונשמר רק בדפדפן הזה.</p>`;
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
