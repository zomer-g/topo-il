// Map layers from OVER (over.org.il): search the ~1,400 tables there that carry a
// geometry (GovMap layers, data.gov.il shapefiles and more) and draw any of them.
// Layers panel, section "שכבות מ-OVER"; link key "ov" (i: the table ids joined by ".").
//
// Depends on OVER's map-layer endpoints (app/api/geo_layers.py in the OVER repo,
// PR zomer-g/ckan-version-tracker#86, live):
//   GET /api/tables/geo/layers                       compact catalogue, fetched once
//   GET /api/tables/{table}/geo-info                 geometry type, extent, min zoom
//   GET /api/tables/{table}/tiles/{z}/{x}/{y}.mvt    vector tile, source layer "f"
// geo-info's "labels" map column names to their captions (GovMap fields are value0,
// value1, ...), used in the feature card.
// For local testing: localStorage.setItem("ov-api", "<base url ending in /api>").
//
// Load protection (OVER and this client both bound the work):
// - the catalogue is one cached document searched here, so typing sends nothing;
//   search waits 300 ms after the last key and needs 2 characters
// - features come only as vector tiles of what is in view, and only from the
//   layer's minimum zoom (set by OVER from its size; OVER answers empty below it)
// - OVER caps a tile at 2000 features and marks a capped tile (layer "_over"),
//   shown here as "too dense, zoom in"
// - at most MAX_ON layers at once; at most MAX_INFLIGHT tile requests at once;
//   finished tiles kept in memory (LRU) and in the HTTP cache (Cache-Control)
// - stale requests are aborted (MapLibre aborts tiles that left the view)
// - on 429 or 5xx every request to OVER pauses, honouring Retry-After, with a
//   doubling back-off up to 5 minutes
import { $, toastErr } from "./util.js";
import { touch } from "./state.js";

const API = (localStorage.getItem("ov-api") || "https://www.over.org.il/api").replace(/\/$/, "");
const PROTO = "over-mvt";
const MAX_ON = 5, MAX_INFLIGHT = 6, MAX_RESULTS = 40, TILE_CACHE = 400, MAX_Z = 16;
const COLORS = ["#d7301f", "#2b6cb0", "#8e24aa", "#d69e00", "#1b8a5a"];
const SRC_NAME = { govmap: "GovMap", ckan: "data.gov.il", scraper: "אתר ממשלתי", over: "OVER", odata: "OData" };
// Sources that get their own tag in the list. A tag click (or typing the tag) lists all of
// that source's layers, with no cap. The Jerusalem municipality's GIS server
// (gisviewer.jerusalem.muni.il, ArcGIS MapServer layers) comes into OVER as the source
// jerusalem_gis: tables append_jerusalem_gis_layer_*, org "jerusalem-municipality", titles
// "עיריית ירושלים", a dash, then the layer (that prefix is dropped next to the tag). New layers OVER adds
// there are picked up by themselves.
const ORGS = [
  { tag: "GIS ירושלים", name: "שרת ה-GIS של עיריית ירושלים", credit: "עיריית ירושלים",
    test: (l) => l.org === "jerusalem-municipality" || /^append_jerusalem_gis_/.test(l.id || ""),
    prefix: /^עיריית ירושלים\s*[‐-―-]\s*/ },
];
const orgOf = (l) => ORGS.find((o) => o.test(l));
const shortTitle = (l) => { const o = orgOf(l); return o ? l.title.replace(o.prefix, "") || l.title : l.title; };
const GT_NAME = { POINT: "נקודות", MULTIPOINT: "נקודות", LINESTRING: "קווים", MULTILINESTRING: "קווים",
  POLYGON: "שטחים", MULTIPOLYGON: "שטחים" };

let map, catalogue = null, catalogueP = null, popup = null;
const on = [];                 // [{id, info, color, slot, visible, dense}]
const infoCache = new Map();   // table -> geo-info
let searchT = null, infoCtrl = null, noteT = null;

// ---------- requests to OVER: pause on 429/5xx ----------
let pauseUntil = 0, backoff = 0;
// Requests in flight together (up to 6) often fail together: those that fail
// while a pause is already running do not double the back-off again, so one
// brief overload costs seconds, not minutes. A longer Retry-After still wins.
function failed(r) {
  const ra = +r.headers.get("Retry-After");
  const now = Date.now();
  if (now >= pauseUntil) backoff = Math.min(300, backoff ? backoff * 2 : 5);
  pauseUntil = Math.max(pauseUntil, now + 1000 * Math.max(backoff, Number.isFinite(ra) ? ra : 0));
  scheduleNote();
}
const ok = () => { backoff = 0; };
const pausedFor = () => Math.max(0, Math.ceil((pauseUntil - Date.now()) / 1000));
async function waitPause(signal) {
  while (Date.now() < pauseUntil) {
    if (signal && signal.aborted) throw new DOMException("aborted", "AbortError");
    await new Promise((res) => setTimeout(res, Math.min(1000, pauseUntil - Date.now())));
  }
}
async function getJSON(url, signal) {
  if (pausedFor() > 0) throw new Error("paused");
  const r = await fetch(url, { signal });
  if (r.status === 429 || r.status >= 500) { failed(r); throw new Error(`OVER ${r.status}`); }
  if (!r.ok) throw new Error(`OVER ${r.status}`);
  ok();
  return r.json();
}

// ---------- tiles: over-mvt://{table}/{z}/{x}/{y} ----------
const tiles = new Map();   // path -> ArrayBuffer (LRU by insertion order)
let inflight = 0;
const queue = [];
const slot = () => (inflight < MAX_INFLIGHT ? (inflight++, Promise.resolve())
  : new Promise((res) => queue.push(res)));
const release = () => { const next = queue.shift(); next ? next() : inflight--; };

async function loadTile(params, abort) {
  const path = params.url.slice(PROTO.length + 3);
  const hit = tiles.get(path);
  if (hit) { tiles.delete(path); tiles.set(path, hit); return { data: hit.slice(0) }; }
  const [table, z, x, y] = path.split("/");
  const signal = abort.signal;
  await waitPause(signal);
  await slot();
  try {
    if (signal.aborted) throw new DOMException("aborted", "AbortError");
    const r = await fetch(`${API}/tables/${table}/tiles/${z}/${x}/${y}.mvt`, { signal });
    if (r.status === 429 || r.status >= 500) { failed(r); throw new Error(`OVER ${r.status}`); }
    if (r.status === 204) { ok(); return { data: new ArrayBuffer(0) }; }
    if (!r.ok) throw new Error(`OVER ${r.status}`);
    ok();
    const buf = await r.arrayBuffer();
    tiles.set(path, buf);
    while (tiles.size > TILE_CACHE) tiles.delete(tiles.keys().next().value);
    return { data: buf.slice(0) };
  } finally { release(); }
}

// ---------- the catalogue and its search ----------
function loadCatalogue() {
  if (catalogue) return Promise.resolve(catalogue);
  if (!catalogueP) {
    catalogueP = getJSON(`${API}/tables/geo/layers`)
      .then((d) => {
        catalogue = (d.layers || []).map((l) => {
          const o = orgOf(l);
          return { ...l, hay: `${l.title} ${l.org} ${l.id}${o ? ` ${o.tag} ${o.name}` : ""}`.toLowerCase() };
        });
        return catalogue;
      })
      .catch((e) => { catalogueP = null; throw e; });
  }
  return catalogueP;
}

// the source whose tag is the whole query, if any
const tagQuery = (q) => ORGS.find((o) => o.tag.toLowerCase() === q.trim().toLowerCase().replace(/\s+/g, " "));

function search(q) {
  const t = tagQuery(q);
  if (t) return catalogue.filter((l) => t.test(l)).sort((a, b) => shortTitle(a).localeCompare(shortTitle(b), "he"));
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = [];
  for (const l of catalogue) {
    if (words.every((w) => l.hay.includes(w))) hits.push(l);
  }
  const first = words[0] || "";
  hits.sort((a, b) => (shortTitle(b).toLowerCase().startsWith(first) - shortTitle(a).toLowerCase().startsWith(first))
    || ((b.n || 0) > 0) - ((a.n || 0) > 0));
  return hits;
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (n) => Math.round(n).toLocaleString("he-IL");
const srcName = (l) => (orgOf(l) || {}).name || SRC_NAME[l.src] || l.org || l.src || "";
const tagHtml = (l) => { const o = orgOf(l); return o ? `<span class="ov-tag" role="button" tabindex="0" data-tag="${esc(o.tag)}" title="כל השכבות מ${esc(o.name)}">${esc(o.tag)}</span>` : ""; };

function renderResults(list, q) {
  const ul = $("ov-results");
  ul.innerHTML = "";
  ul.hidden = false;
  if (!list.length) { ul.innerHTML = `<li class="fine">לא נמצאו שכבות עבור "${esc(q)}".</li>`; return; }
  const t = tagQuery(q);
  const cap = t ? Infinity : MAX_RESULTS;
  if (t) {
    const head = document.createElement("li");
    head.className = "fine";
    head.textContent = `${list.length} שכבות מ${t.name}, דרך גרסאות לעם.`;
    ul.appendChild(head);
  }
  for (const l of list.slice(0, cap)) {
    const li = document.createElement("li");
    li.dataset.title = l.title;
    const isOn = on.some((o) => o.id === l.id);
    const og = orgOf(l);
    li.innerHTML = `<div class="t"><b>${esc(shortTitle(l))}</b><small>${og ? tagHtml(l) : esc(srcName(l))}` +
      (l.n ? ` · ${l.n >= 100 ? "כ-" : ""}${num(l.n)} ישויות` : "") + `</small></div>`;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn ghost";
    b.textContent = isOn ? "מוצגת" : "הצגה";
    b.disabled = isOn;
    b.onclick = () => add(l.id, { fit: true }).then(() => { b.textContent = "מוצגת"; b.disabled = true; });
    li.appendChild(b);
    ul.appendChild(li);
  }
  if (list.length > cap) {
    const li = document.createElement("li");
    li.className = "fine";
    li.textContent = `ועוד ${list.length - MAX_RESULTS} שכבות. חדדו את החיפוש.`;
    ul.appendChild(li);
  }
}

function onInput(e, now = false) {
  clearTimeout(searchT);
  const q = $("ov-q").value.trim();
  if (q.length < 2) { $("ov-results").hidden = true; return; }
  searchT = setTimeout(async () => {
    const ul = $("ov-results");
    if (!catalogue) { ul.hidden = false; ul.innerHTML = '<li class="fine">טוען את רשימת השכבות...</li>'; }
    try { await loadCatalogue(); }
    catch (e) {
      ul.hidden = false;
      ul.innerHTML = `<li class="fine">${pausedFor() ? `OVER עמוס כרגע. נסו שוב בעוד ${pausedFor()} שניות.`
        : "רשימת השכבות של OVER אינה זמינה כרגע."}</li>`;
      return;
    }
    if ($("ov-q").value.trim() !== q) return;
    renderResults(search(q), q);
    // the list opens below the box: on a short panel (phones) bring it into view
    ul.scrollIntoView({ block: "nearest" });
  }, now ? 0 : 300);
}

// ---------- layers on the map ----------
const ids = (o) => [`x-ov${o.slot}-fill`, `x-ov${o.slot}-line`, `x-ov${o.slot}-pt`];
const src = (o) => `x-ov${o.slot}`;
const POLY = ["in", ["geometry-type"], ["literal", ["Polygon", "MultiPolygon"]]];
const PT = ["in", ["geometry-type"], ["literal", ["Point", "MultiPoint"]]];

async function info(table) {
  if (infoCache.has(table)) return infoCache.get(table);
  infoCtrl && infoCtrl.abort();
  infoCtrl = new AbortController();
  const d = await getJSON(`${API}/tables/${encodeURIComponent(table)}/geo-info`, infoCtrl.signal);
  infoCache.set(table, d);
  return d;
}

async function add(table, { fit = false, quiet = false } = {}) {
  if (on.some((o) => o.id === table)) return;
  if (on.length >= MAX_ON) {
    if (!quiet) toastErr(`אפשר להציג עד ${MAX_ON} שכבות מ-OVER בבת אחת. הסירו שכבה כדי להוסיף אחרת.`);
    throw new Error("too many");
  }
  let d;
  try { d = await info(table); }
  catch (e) {
    if (e.name === "AbortError") throw e;
    if (!quiet) toastErr(pausedFor() ? "OVER עמוס כרגע. נסו שוב בעוד רגע." : "לא ניתן לטעון את השכבה מ-OVER.");
    throw e;
  }
  if (on.some((o) => o.id === table) || on.length >= MAX_ON) return;
  const used = new Set(on.map((o) => o.slot));
  let s = 0;
  while (used.has(s)) s++;
  const o = { id: table, info: d, color: COLORS[s % COLORS.length], slot: s, visible: true, dense: false };
  on.push(o);
  const mz = Math.max(0, Math.min(MAX_Z, d.mz ?? 11));
  map.addSource(src(o), {
    type: "vector", tiles: [`${PROTO}://${table}/{z}/{x}/{y}`], minzoom: mz, maxzoom: Math.max(mz, d.maxzoom || MAX_Z),
    attribution: (orgOf(d) ? `${esc(orgOf(d).credit)}, דרך ` : "") + '<a href="https://www.over.org.il" target="_blank" rel="noopener">גרסאות לעם (OVER)</a>',
  });
  const c = o.color;
  map.addLayer({ id: ids(o)[0], type: "fill", source: src(o), "source-layer": "f", filter: POLY,
    paint: { "fill-color": c, "fill-opacity": 0.22 } });
  map.addLayer({ id: ids(o)[1], type: "line", source: src(o), "source-layer": "f", filter: ["!", PT],
    paint: { "line-color": c, "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.2, 15, 2.6] } });
  map.addLayer({ id: ids(o)[2], type: "circle", source: src(o), "source-layer": "f", filter: PT,
    paint: { "circle-color": c, "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 2.5, 12, 4.5, 16, 7],
      "circle-stroke-color": "#fff", "circle-stroke-width": 1, "circle-pitch-alignment": "map" } });
  hover(o, true);
  renderOn();
  touch();
  if (fit && d.bbox) {
    const [w, s0, e, n] = d.bbox;
    const v = map.getBounds();
    const inView = !(e < v.getWest() || w > v.getEast() || n < v.getSouth() || s0 > v.getNorth());
    if (!inView) map.fitBounds([[w, s0], [e, n]], { padding: 40, maxZoom: Math.max(mz, 12), pitch: map.getPitch() });
    else if (map.getZoom() < mz && (e - w) < 1.5) map.fitBounds([[w, s0], [e, n]], { padding: 40, maxZoom: Math.max(mz, 12) });
  }
}

function remove(table) {
  const i = on.findIndex((o) => o.id === table);
  if (i < 0) return;
  const o = on[i];
  hover(o, false);
  for (const id of ids(o)) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(src(o))) map.removeSource(src(o));
  on.splice(i, 1);
  for (const k of [...tiles.keys()]) if (k.startsWith(table + "/")) tiles.delete(k);
  popup && popup.remove();
  cardHide();
  renderOn();
  touch();
  if (!$("ov-results").hidden) onInput();
}

// The pointer cursor over features. MapLibre runs a feature query (4 GPU read-backs over
// 3D terrain) per layer and mouse move for these listeners, hidden layers included, so they
// live only while the layer shows and go with it (docs/perf-audit.md #3).
const cursorOn = () => (map.getCanvas().style.cursor = "pointer");
const cursorOff = () => (map.getCanvas().style.cursor = "");
function hover(o, v) {
  if (!!o.hover === v) return;
  o.hover = v;
  for (const id of ids(o)) { map[v ? "on" : "off"]("mouseenter", id, cursorOn); map[v ? "on" : "off"]("mouseleave", id, cursorOff); }
  if (!v) map.getCanvas().style.cursor = "";
}

function setVisible(o, v) {
  o.visible = v;
  hover(o, v);
  for (const id of ids(o)) map.setLayoutProperty(id, "visibility", v ? "visible" : "none");
  scheduleNote();
}

function renderOn() {
  const box = $("ov-on");
  box.innerHTML = "";
  box.hidden = !on.length;
  for (const o of on) {
    const row = document.createElement("div");
    row.className = "ov-row";
    const d = o.info;
    const gt = GT_NAME[(d.gt || "").toUpperCase()] || "";
    row.innerHTML = `<label class="chk"><input type="checkbox" ${o.visible ? "checked" : ""}>` +
      `<i class="ov-sw" style="background:${o.color}"></i><span>${esc(shortTitle(d))}</span></label>` +
      `<button class="x" type="button" aria-label="הסרת השכבה" title="הסרת השכבה"></button>` +
      `<p class="fine">${orgOf(d) ? tagHtml(d) : esc(srcName(d))}${gt ? " · " + gt : ""}${d.n ? ` · ${d.n >= 100 ? "כ-" : ""}${num(d.n)} ישויות` : ""}` +
      (d.url ? ` · <a href="${esc(d.url)}" target="_blank" rel="noopener">מקור</a>` : "") +
      ` · <a href="https://www.over.org.il/data?table=${encodeURIComponent(o.id)}" target="_blank" rel="noopener">ב-OVER</a></p>` +
      `<p class="fine ov-note" hidden></p>`;
    row.querySelector("input").onchange = (e) => { setVisible(o, e.target.checked); touch(); };
    row.querySelector(".x").onclick = () => remove(o.id);
    o.row = row;
    box.appendChild(row);
  }
  $("ov-max").hidden = on.length < MAX_ON;
  scheduleNote();
}

// "zoom in" and "too dense" notes, per layer
function scheduleNote() { clearTimeout(noteT); noteT = setTimeout(notes, 250); }
function notes() {
  const z = map.getZoom();
  const p = pausedFor();
  for (const o of on) {
    const el = o.row && o.row.querySelector(".ov-note");
    if (!el) continue;
    const mz = o.info.mz ?? 11;
    let t = "";
    if (!o.visible) t = "";
    else if (p) t = `OVER עמוס כרגע, ממשיכים בעוד ${p} שניות.`;
    else if (z < mz - 0.01) t = `השכבה גדולה: היא מוצגת מזום ${mz} ומעלה (עכשיו ${z.toFixed(1)}). התקרבו כדי לראות אותה.`;
    else {
      let dense = false;
      try { dense = map.querySourceFeatures(src(o), { sourceLayer: "_over" }).length > 0; } catch { /* not loaded yet */ }
      if (dense) t = `צפוף מדי כאן: בכל אריח מוצגות עד ${o.info.max_features_per_tile || 2000} ישויות בלבד. התקרבו כדי לראות הכול.`;
    }
    el.textContent = t;
    el.hidden = !t;
  }
  if (p) noteT = setTimeout(notes, 1000);
}

// ---------- feature card ----------
const HIDE = /^(objectid|fid|oid|globalid|shape_.*|_.*)$/i;

/** A click on a feature of an OVER layer opens its card; true when it took the click. */
export function onMapClick(e) {
  const layers = on.filter((o) => o.visible).flatMap(ids).filter((id) => map.getLayer(id));
  if (!layers.length) return false;
  const pad = 4;
  const fs = map.queryRenderedFeatures([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]], { layers });
  if (!fs.length) { cardHide(); return false; }
  // Every layer under the click gets its own section, in the list's order.
  // A feature is drawn by a fill and a line layer and may come from several
  // tiles, so features are told apart by their properties.
  const per = new Map();
  for (const f of fs) {
    const o = on.find((x) => ids(x).includes(f.layer.id));
    if (!o) continue;
    if (!per.has(o)) per.set(o, new Map());
    const key = f.id != null ? `#${f.id}` : JSON.stringify(f.properties);
    if (!per.get(o).has(key)) per.get(o).set(key, f);
  }
  const PER_LAYER = 3;
  const sections = on.filter((o) => per.has(o)).map((o) => {
    const feats = [...per.get(o).values()];
    const labels = o.info.labels || {};
    const cards = feats.slice(0, PER_LAYER).map((f) => {
      const rows = Object.entries(f.properties)
        .filter(([k, v]) => !HIDE.test(k) && v != null && String(v).trim() !== "" && String(v) !== "null")
        .slice(0, 30)
        .map(([k, v]) => {
          const s = String(v);
          const val = /^https?:\/\/\S+$/.test(s) ? `<a href="${esc(s)}" target="_blank" rel="noopener">קישור</a>` : esc(s);
          return `<dt>${esc(labels[k] || k)}</dt><dd>${val}</dd>`;
        }).join("");
      return rows ? `<dl>${rows}</dl>` : '<p class="fine">אין מאפיינים לישות הזו.</p>';
    }).join('<hr class="ov-sep">');
    const more = feats.length > PER_LAYER ? `<p class="fine">ועוד ${feats.length - PER_LAYER} ישויות מהשכבה הזו בנקודה.</p>` : "";
    return `<section class="ov-sec"><b class="ov-h"><i class="ov-sw" style="background:${o.color}"></i>${esc(shortTitle(o.info))}</b>${cards}${more}</section>`;
  });
  if (!sections.length) { cardHide(); return false; }
  const html = `<div dir="rtl">${sections.join("")}` +
    `<p class="fine">מתוך <a href="https://www.over.org.il" target="_blank" rel="noopener">גרסאות לעם</a>. ערכים ארוכים מקוצרים.</p></div>`;
  // the card is part of the explore panel (docs/ux-research.md: one card for a click),
  // under the point's height and slope, on phones and computers alike
  popup && popup.remove();
  $("ov-card-body").innerHTML = html;
  $("ov-card").hidden = false;
  return true;
}
const phone = matchMedia("(max-width: 760px)");
function cardHide() { const c = $("ov-card"); if (c) c.hidden = true; }
$("ov-card-x").onclick = cardHide;

// ---------- link state ----------
export function getState() {
  if (!on.length) return null;
  // h: the positions in i of layers that are on the list but turned off, joined by "_"
  const h = on.map((o, k) => (o.visible ? -1 : k)).filter((k) => k >= 0);
  return { i: on.map((o) => o.id).join("."), h: h.length ? h.join("_") : null };
}

export async function setState(s) {
  const list = String(s.i || "").split(".").filter((t) => /^[a-z0-9_]+$/.test(t)).slice(0, MAX_ON);
  const hidden = new Set(String(s.h ?? "").split("_").filter(Boolean).map(Number));
  for (const [k, t] of list.entries()) {
    try { await add(t, { quiet: true }); } catch { continue; }
    if (hidden.has(k)) { const o = on.find((x) => x.id === t); o && (setVisible(o, false), renderOn()); }
  }
  if (list.length && on.length < list.length) toastErr("חלק משכבות OVER בקישור לא נטענו.");
  touch();
}

export function init(m) {
  map = m;
  maplibregl.addProtocol(PROTO, loadTile);
  // a source tag lists all that source's layers
  const byTag = (e) => {
    const t = e.target.closest && e.target.closest(".ov-tag");
    if (!t || (e.type === "keydown" && e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    $("ov-q").value = t.dataset.tag;
    $("ov-q").dispatchEvent(new Event("input", { bubbles: true }));
  };
  for (const id of ["ov-results", "ov-on"]) { $(id).addEventListener("click", byTag); $(id).addEventListener("keydown", byTag); }
  $("ov-q").addEventListener("input", onInput);
  $("ov-q").addEventListener("focus", () => { loadCatalogue().catch(() => {}); }, { once: true });
  $("ov-q").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); onInput(e, true); return; }
    if (e.key === "Escape") { $("ov-q").value = ""; $("ov-results").hidden = true; } });
  map.on("moveend", scheduleNote);
  map.on("sourcedata", (e) => { if (e.sourceId && e.sourceId.startsWith("x-ov") && e.isSourceLoaded) scheduleNote(); });
}
