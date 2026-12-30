// Ministry of Agriculture layers, in the layers panel ("משרד החקלאות"); link key "moag".
// The ministry's open GIS site (magal.moag.gov.il "מידע חופשי", which is the ArcGIS Hub
// site data1-moag.opendata.arcgis.com, listed on data.gov.il as dataset "gis" under the
// data.gov.il open licence) publishes its layers as ArcGIS Online hosted feature services:
// no key, CORS *, GeoJSON answers. See docs/moag-layers.md.
//
// Each layer is read in square cells of a fixed zoom (L.tz), only the cells in view and only
// from the layer's minimum zoom: one envelope query per cell, paged when the service caps
// the answer, geometry thinned to about the cell's pixel. A polygon crossing cells comes
// back in each, so features are merged by OBJECTID before they go into the GeoJSON source.
//
// Load protection, as in overlayers.js and satlayers.js: at most MAX_INFLIGHT requests at
// once, finished cells kept in an LRU, cells that left the view before their turn are
// dropped from the queue, and on 429/5xx every request pauses (Retry-After, doubling
// back-off up to 5 minutes).
import { $, toastErr, UNDER_BRIDGES } from "./util.js";
import { touch } from "./state.js";

const SVC = "https://services3.arcgis.com/Fqk0gVrfcnumlR5m/arcgis/rest/services/";
const HUB = "https://data1-moag.opendata.arcgis.com";
export const CREDIT = `משרד החקלאות וביטחון המזון, <a href="${HUB}" target="_blank" rel="noopener">מידע גיאוגרפי פתוח</a>`;
const MAX_INFLIGHT = 4, CACHE = 400, MAX_CELLS = 48, MAX_PAGES = 6;

const AG_COLORS = [
  ["מטעים בשטח פתוח", "#2e7d32"], ["הדרים בשטח פתוח", "#f9a825"], ['גד"ש וירקות בשטח פתוח', "#c0ca33"],
  ["ירקות בכיסוי", "#4fc3f7"], ["מטעים והדרים בכיסוי", "#0277bd"], ["פרחים", "#e91e63"],
  ["לא מעובד", "#9e9e9e"], ["שונות", "#8d6e63"],
];
// Finer cells and less thinning as one zooms in ([from map zoom, cell zoom, thin]): one z8 cell
// thinned to its 768th is about 170 m, so narrow soils along streams turned into spikes and
// neighbours, thinned each on its own, overlapped (Guy, 2026-12-22, Jezreel valley vs GovMap).
// About a screen pixel or less at every zoom: z10 cells 1/1024 (about 32 m), z12 cells (8 m).
const DETAIL = [[10, 10, 1024], [12, 12, 1024]];
const SOIL_COLORS = [
  ["טרה רוסות רנדזינות חומות ורנדזינות בה", "#a1452b"], ["קרקעות רג ואלוביום מדברי גס", "#e0c48a"], ["גרומוסולים", "#4e342e"],
  ["מחשופי סלע וליתוסולים מדבריים", "#bcaaa4"], ["רנדזינות חומות ובהירות", "#c8a27a"], ["קרקעות חמרה", "#e57373"],
  ["ליתוסוליםחומים וסירוזיומים לסיים", "#d7b98e"], ["רגוסולים חוליים וקרקעות חומות בהירו", "#f3dfa2"], ["סירוזיום לסיים", "#eed9b7"],
  ["קרקעות חומות כהות", "#795548"], ["פרוטוגרומוסולים בזלתיים גרומוסולים ח", "#37474f"], ["רנדזינות בהירות", "#efebe9"],
  ["קרקעות חומות בהירות לסיות", "#d4a373"], ["חולות נודדים", "#fff59d"],
];
// Israel's soil taxonomy (Soil Taxonomy, the official system since 2024): the seven orders found
// in Israel, in the ministry's own colours (the service's renderer), with the item's short
// explanation of each order.
const ORDER_COLORS = [
  ["ורטיסולס", "#005ce6", "חרסיתיות, נסדקות ביובש ותופחות ברטיבות"],
  ["מוליסולס", "#267300", "כהות ופוריות"],
  ["אלפיסולס", "#52ff00", "עם אופק חרסית בתת הקרקע"],
  ["אינספטיסולס", "#c2c28f", "מפותחות מעט, לא באקלים צחיח"],
  ["ארידיסולס", "#ffebaf", "קרקעות מדבר יבשות ומפותחות יחסית"],
  ["אנטיסולס", "#ffaa00", "מפותחות מעט או בכלל לא: חולות, דיונות, אפר געשי"],
  ["היסטוסולס", "#895a44", "התפתחו בחומר אורגני (כבול)"],
];
// the ministry's own map and explanation (Guy, 2026-12-22: "this is the source"); the Hub page downloads
export const TAXONOMY_PAGE = "https://experience.arcgis.com/experience/a3e2530b0f474f43bb5c7b14e7d27010";
const match = (prop, pairs, other) => ["match", ["get", prop], ...pairs.flat(), other];

// The layers, bottom to top. fields: [field, Hebrew label, kind] in the card's order ("d" a date).
// The services' own Hebrew field aliases are used where they read well.
const LAYERS = [
  // 10,468 polygons. A z8 cell is about 300 KB gzipped and 3 s, a z7 cell about 14 s, and the
  // lighter IsraelSoilTaxonomySubOrder service has the same 10,468 polygons, so: z8 cells from z8.
  { id: "tx", name: "טקסונומיית קרקעות", svc: "IsraelSoilTaxonomy", tz: 8, minz: 8, kind: "fill", thin: 768, lv: DETAIL,
    color: match("OrderHeb", ORDER_COLORS.map(([n, c]) => [n, c]), "#cfd8dc"), op: 0.45,
    title: "SoilDescHeb", fields: [["OrderHeb", "סדר"], ["SuborderHeb", "תת-סדר"], ["GreatGroupHeb", "קבוצה גדולה"],
      ["SoilAssoHeb", "חבורת קרקע"], ["SoilAssoSymHeb", "סמל החבורה"], ["SoilTypeHeb", "טיפוס קרקע"], ["SMR_Heb", "משטר לחות הקרקע"]],
    legend: ORDER_COLORS.map(([n, c, d]) => [`${n}: ${d}`, c]),
    link: [TAXONOMY_PAGE, "טקסונומיית קרקעות ישראל: המפה וההסבר של המשרד"] },
  { id: "sl", name: "חבורות קרקע (מפה היסטורית, דן וראז 1970)", svc: "SoilGroups_1_250_000", tz: 8, minz: 8, kind: "fill", thin: 768, lv: DETAIL,
    color: match("HK_GeneralDescription", SOIL_COLORS, "#cfd8dc"), op: 0.45,
    title: "HK_Description", fields: [["HK_GeneralDescription", "קבוצה"], ["HK_Type", "סמל"]],
    legend: SOIL_COLORS.slice(0, 8) },
  { id: "ag", name: "חלקות חקלאיות", svc: "חלקות_חקלאיות_ציבורי", tz: 13, minz: 13, kind: "fill",
    color: match("GrowthCat", AG_COLORS, "#8d6e63"), op: 0.55,
    title: "GrowthName", fields: [["GrowthCat", "קטגוריה"], ["AnafName", "ענף"], ["AnafSub", "ענף משנה"], ["PlantYear", "שנת נטיעה"],
      ["Dunam", "דונם", "n"], ["CoverType", "כיסוי"], ["WaterType", "מים"], ["Organic", "גידול אורגני"], ["YeshuvName", "יישוב"],
      ["Moatza", "מועצה"], ["Up_Date", "עודכן", "d"]],
    legend: AG_COLORS },
  { id: "dw", name: "מפעלי ניקוז מאושרים", svc: "מפעלי_ניקוז_מאושרים_לפי_חוק_הניקוז_חדש", tz: 9, minz: 9, kind: "fill",
    color: "#7b1fa2", op: 0.25,
    title: "Plan_name", fields: [["StreamName", "נחל"], ["Drainage_authority", "רשות ניקוז"], ["Program_number", "מספר תוכנית"],
      ["Year", "שנה"], ["PublishDate", "פורסם בילקוט הפרסומים", "d"], ["PublicationsNumber", "מספר ילקוט"]] },
  { id: "fr", name: "שמורות יער", svc: "Forest_Reserves_October_2025", tz: 8, minz: 8, kind: "fill",
    color: "#1b5e20", op: 0.28,
    title: "Shmura_Nam", fields: [["SHMURA_NO", "מספר שמורה"], ["Dunam", "דונם", "n"], ["DecTypeName", "סוג הכרזה"],
      ["Decla_Date", "תאריך הכרזה", "d"], ["OFF_PAPER", "ילקוט פרסומים"], ["NOTES", "הערות"]] },
  { id: "fb", name: "אזורי חיץ למניעת שריפות", svc: "FireBuffers", tz: 9, minz: 9, kind: "fill",
    color: ["interpolate", ["linear"], ["to-number", ["get", "FD_mean_in"], 0], 0, "#ffe082", 8, "#fb8c00", 20, "#b71c1c"], op: 0.4,
    title: "SHEM_YISHU", fields: [["FD_mean_in", "רמת סיכון"], ["Dunam_size", "שטח בדונם", "n"], ["Org_name", "ארגון"]],
    ramp: ["#ffe082", "#fb8c00", "#b71c1c"], ends: ["סיכון נמוך", "סיכון גבוה"] },
  { id: "sb", name: "תת-אגני ניקוז", svc: "תת_אגני_ניקוז", tz: 9, minz: 9, kind: "outline", thin: 768,
    color: "#1565c0", op: 0.03,
    title: "StreamName", fields: [["MainBasin", "אגן ראשי"], ["DrainageAuthority", "רשות ניקוז"], ["area_kmr", 'שטח בקמ"ר', "n"],
      ["BuiltAreaPercent", "אחוז שטח בנוי", "n"], ["Comments", "הערות"]] },
  // reporter name and e-mail are in the service but never asked for or shown
  { id: "ht", name: "עצי מורשת", svc: "MOAG_Heritage_Trees", tz: 8, minz: 8, kind: "point",
    color: match("TreeCategory", [["עץ מורשת", "#2e7d32"], ["עץ קדוש", "#6a1b9a"]], "#7cb342"),
    title: "TreeSpecies", fields: [["TreeCategory", "קטגוריה"], ["City", "יישוב"], ["Location", "מקום"], ["TreeEstimateAge", "גיל משוער"],
      ["TreeHeight", "גובה במטרים", "n"], ["StemPerimeter", "היקף הגזע במטרים", "n"], ["TreeCanopyDiameter", "קוטר הצמרת במטרים", "n"],
      ["PlantYear", "שנת נטיעה"], ["TreeMoreInfo", "סיפור העץ"]] },
];
const BY_ID = Object.fromEntries(LAYERS.map((l) => [l.id, l]));

let map = null;
const on = new Set();
const cells = new Map();   // "id/z/x/y" -> Feature[] (LRU)
const pending = new Set(); // cell keys queued or in flight
const queue = [];
let inflight = 0, pauseUntil = 0, backoff = 0, pumpT = 0, failed = 0;

// ---------- cells ----------
const lng2x = (lng, z) => Math.floor((lng + 180) / 360 * 2 ** z);
const lat2y = (lat, z) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); };
const x2lng = (x, z) => x / 2 ** z * 360 - 180;
const y2lat = (y, z) => { const n = Math.PI - 2 * Math.PI * y / 2 ** z; return 180 / Math.PI * Math.atan(Math.sinh(n)); };
function wanted(L) {
  if (map.getZoom() < L.minz) return [];
  const b = map.getBounds(), mz = map.getZoom();
  let z = L.tz;
  for (const [from, cz] of L.lv || []) if (mz >= from) z = cz;
  // in a tilted view the bounds reach the horizon: keep the cells nearest the centre
  const x0 = lng2x(Math.max(b.getWest(), 33.5), z), x1 = lng2x(Math.min(b.getEast(), 36.5), z);
  const y0 = lat2y(Math.min(b.getNorth(), 33.6), z), y1 = lat2y(Math.max(b.getSouth(), 29.3), z);
  const c = map.getCenter(), cx = (c.lng + 180) / 360 * 2 ** z, cy = lat2y(c.lat, z) + 0.5;
  const out = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([x, y, (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2]);
  return out.sort((a, b) => a[2] - b[2]).slice(0, MAX_CELLS).map(([x, y]) => `${L.id}/${z}/${x}/${y}`);
}
function thinAt(L, z) {
  const d = (L.lv || []).find((v) => v[1] === z);
  return d ? d[2] : L.thin || 2048;
}
function cellUrl(L, z, x, y, offset) {
  const w = x2lng(x, z), e = x2lng(x + 1, z), n = y2lat(y, z), s = y2lat(y + 1, z);
  const p = new URLSearchParams({
    where: "1=1", geometry: `${w},${s},${e},${n}`, geometryType: "esriGeometryEnvelope", inSR: "4326",
    spatialRel: "esriSpatialRelIntersects", outFields: ["OBJECTID", L.title, ...L.fields.map((f) => f[0])].join(","),
    outSR: "4326", f: "geojson", orderByFields: "OBJECTID",
    resultOffset: String(offset),
  });
  if (L.kind !== "point") { p.set("maxAllowableOffset", String((e - w) / thinAt(L, z))); p.set("geometryPrecision", "6"); }
  return `${SVC}${encodeURIComponent(L.svc)}/FeatureServer/0/query?${p}`;
}
async function ask(url, signal) {
  const r = await fetch(url, { signal });
  if (r.status === 429 || r.status >= 500) {
    if (Date.now() >= pauseUntil) {
      const ra = +r.headers.get("Retry-After");
      backoff = Math.min(300, Math.max(backoff * 2 || 5, ra || 0));
      pauseUntil = Date.now() + backoff * 1000;
    }
    throw new Error("moag " + r.status);
  }
  if (!r.ok) throw new Error("moag " + r.status);
  const j = await r.json();
  if (j.error) throw new Error("moag " + (j.error.message || j.error.code));
  backoff = 0;
  return j;
}
/** A layer's features in a box as the ministry keeps them, not thinned (the download of what the map shows, viewexport.js):
 *  one request after another, up to `pages`. { features, more } */
export async function features(id, [w, s, e, n], { signal, pages = 3 }) {
  const L = BY_ID[id], out = [];
  let more = true;
  for (let page = 0; page < pages && more; page++) {
    if (Date.now() < pauseUntil) throw new Error("paused");
    const u = new URL(cellUrl(L, 0, 0, 0, out.length));
    u.searchParams.set("geometry", [w, s, e, n].join(","));
    u.searchParams.delete("maxAllowableOffset"); u.searchParams.set("geometryPrecision", "7");
    const j = await ask(u, signal);
    out.push(...(j.features || []));
    more = !!(j.properties && j.properties.exceededTransferLimit) && !!(j.features || []).length;
  }
  const names = [[L.title, "שם"], ...L.fields], used = (p) => {
    const o = {};
    for (const [k, l, kind] of names) if (p[k] != null && String(p[k]).trim() !== "") o[l] = kind === "d" ? new Date(+p[k]).toISOString().slice(0, 10) : p[k];
    return o;
  };
  return { features: out.map((f) => ({ ...f, properties: used(f.properties) })), more };
}
async function fetchCell(key) {
  const [id, z, x, y] = key.split("/"), L = BY_ID[id];
  const feats = [];
  for (let page = 0, offset = 0; page < MAX_PAGES; page++) {
    const j = await ask(cellUrl(L, +z, +x, +y, offset));
    feats.push(...(j.features || []));
    if (!(j.properties && j.properties.exceededTransferLimit) || !(j.features || []).length) break;
    offset += j.features.length;
  }
  return feats;
}
function pump() {
  const wait = pauseUntil - Date.now();
  if (wait > 0) { clearTimeout(pumpT); pumpT = setTimeout(pump, wait); return; }
  while (inflight < MAX_INFLIGHT && queue.length) {
    const key = queue.shift();
    // left the view (or the layer was turned off) before its turn
    if (!on.has(key.split("/")[0]) || !current.has(key)) { pending.delete(key); continue; }
    inflight++;
    fetchCell(key).then((f) => {
      cells.set(key, f);
      if (cells.size > CACHE) cells.delete(cells.keys().next().value);
      failed = 0;
    }).catch((e) => { console.warn(e); failed++; })
      .finally(() => { inflight--; pending.delete(key); schedule(key.split("/")[0]); status(); pump(); });
  }
  status();
}
let current = new Set();
function refresh() {
  current = new Set();
  for (const id of on) {
    for (const key of wanted(BY_ID[id])) {
      current.add(key);
      if (cells.has(key)) { const v = cells.get(key); cells.delete(key); cells.set(key, v); continue; }
      if (!pending.has(key)) { pending.add(key); queue.push(key); }
    }
    schedule(id);
  }
  // nearest first: the queue follows the order of the cells in view
  const order = [...current];
  queue.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  pump();
  status();
}

// ---------- map layers ----------
const src = (id) => "x-moag-" + id;
export const layerIds = (id) => BY_ID[id].kind === "point" ? [src(id) + "-pt"] : [src(id) + "-fill", src(id) + "-line"];
const timers = {};
function schedule(id) {
  clearTimeout(timers[id]);
  timers[id] = setTimeout(() => {
    const s = map.getSource(src(id));
    if (!s) return;
    const seen = new Map();
    for (const key of current) {
      if (!key.startsWith(id + "/") || !cells.has(key)) continue;
      for (const f of cells.get(key)) if (!seen.has(f.id)) seen.set(f.id, f);
    }
    s.setData({ type: "FeatureCollection", features: [...seen.values()] });
  }, 120);
}
// the layer just above where layer `id` goes: the next one of ours that is on, else the labels
function above(id) {
  for (const l of LAYERS.slice(LAYERS.indexOf(BY_ID[id]) + 1)) {
    const ids = layerIds(l.id).filter((x) => map.getLayer(x));
    if (ids.length) return ids[0];
  }
  return UNDER_BRIDGES;
}
function add(id) {
  const L = BY_ID[id];
  remove(id);
  map.addSource(src(id), { type: "geojson", data: { type: "FeatureCollection", features: [] }, attribution: CREDIT });
  const before = above(id);
  if (L.kind === "point") {
    map.addLayer({ id: src(id) + "-pt", type: "circle", source: src(id), minzoom: L.minz,
      paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 2.5, 14, 6], "circle-color": L.color,
               "circle-stroke-color": "#fff", "circle-stroke-width": 1 } }, before);
  } else {
    map.addLayer({ id: src(id) + "-fill", type: "fill", source: src(id), minzoom: L.minz,
      paint: { "fill-color": L.color, "fill-opacity": L.op } }, before);
    map.addLayer({ id: src(id) + "-line", type: "line", source: src(id), minzoom: L.minz,
      paint: { "line-color": L.color,
               "line-width": L.kind === "outline" ? 1.4 : ["interpolate", ["linear"], ["zoom"], 9, 0.4, 15, 1.2],
               "line-opacity": L.kind === "outline" ? 0.85 : 0.7 } }, before);
  }
  schedule(id);
}
function remove(id) {
  for (const l of layerIds(id)) if (map.getLayer(l)) map.removeLayer(l);
  if (map.getSource(src(id))) map.removeSource(src(id));
}

// ---------- panel ----------
function status() {
  const z = map.getZoom();
  const low = [...on].filter((id) => z < BY_ID[id].minz);
  const msg = [];
  if (low.length) msg.push(low.map((id) => `${BY_ID[id].name}: מזום ${BY_ID[id].minz}`).join(". ") + ". קרבו את המפה.");
  if (pending.size) msg.push("טוען מאתר משרד החקלאות...");
  else if (failed && on.size) msg.push("חלק מהשכבה לא נטען. השירות לא זמין כרגע, נסו שוב מאוחר יותר.");
  $("moag-zoom").hidden = !msg.length;
  $("moag-zoom").textContent = msg.join(" ");
}
function panel() {
  for (const L of LAYERS) {
    $("moag-" + L.id).checked = on.has(L.id);
    const opts = $("moag-" + L.id + "-opts");
    if (opts) opts.hidden = !on.has(L.id);
  }
  status();
}
function legends() {
  for (const L of LAYERS) {
    const box = $("moag-" + L.id + "-legend");
    if (!box) continue;
    if (L.legend) box.innerHTML = L.legend.map(([n, c]) => `<span><i style="background:${c}"></i>${n}</span>`).join("");
    else if (L.ramp) box.innerHTML = `<i style="background:linear-gradient(to left,${L.ramp.join(",")})"></i><span>${L.ends[0]}</span><span>${L.ends[1]}</span>`;
  }
}
function set(id, yes) {
  if (yes) { on.add(id); add(id); } else { on.delete(id); remove(id); }
  refresh(); panel();
}

// ---------- the click card (inside the explore panel, under the point's card) ----------
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function val(v, kind) {
  if (kind === "d") { const d = new Date(+v); return Number.isNaN(+d) ? String(v) : d.toLocaleDateString("he-IL"); }
  if (kind === "n" && Number.isFinite(+v)) return (+v).toLocaleString("he-IL", { maximumFractionDigits: 1 });
  return String(v);
}
export function onMapClick(e) {
  const ids = [...on].flatMap(layerIds).filter((x) => map.getLayer(x));
  if (!ids.length) { hide(); return false; }
  const pad = 4;
  const fs = map.queryRenderedFeatures([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]], { layers: ids });
  const per = new Map();
  for (const f of fs) {
    const id = f.layer.id.replace(/^x-moag-/, "").replace(/-(fill|line|pt)$/, "");
    if (!per.has(id)) per.set(id, new Map());
    if (!per.get(id).has(f.id)) per.get(id).set(f.id, f);
  }
  // top layer first, as drawn
  const secs = LAYERS.slice().reverse().filter((L) => per.has(L.id)).map((L) => {
    const feats = [...per.get(L.id).values()].slice(0, 2);
    // the swatch takes the first feature's own colour (layers coloured by a field)
    const c = feats[0].layer.paint && (feats[0].layer.paint["fill-color"] || feats[0].layer.paint["circle-color"] || feats[0].layer.paint["line-color"]);
    const sw = typeof L.color === "string" ? L.color
      : c && typeof c.r === "number" ? `rgb(${Math.round(c.r * 255 / (c.a || 1))},${Math.round(c.g * 255 / (c.a || 1))},${Math.round(c.b * 255 / (c.a || 1))})` : "#607d8b";
    return `<section class="ov-sec"><b class="ov-h"><i class="ov-sw" style="background:${sw}"></i>${esc(L.name)}</b>` + feats.map((f) => {
      const p = f.properties;
      const head = p[L.title] != null && String(p[L.title]).trim() ? `<b>${esc(p[L.title])}</b>` : "";
      const rows = L.fields.filter(([k]) => p[k] != null && String(p[k]).trim() !== "")
        .map(([k, lab, kind]) => `<dt>${esc(lab)}</dt><dd>${esc(val(p[k], kind))}</dd>`).join("");
      return head + (rows ? `<dl>${rows}</dl>` : "");
    }).join('<hr class="ov-sep">')
      + (L.link ? `<p class="fine"><a href="${L.link[0]}" target="_blank" rel="noopener">${esc(L.link[1])} ↗</a></p>` : "") + "</section>";
  });
  if (!secs.length) { hide(); return false; }
  $("moag-card-body").innerHTML = `<div dir="rtl">${secs.join("")}<p class="fine">מקור: ${CREDIT}. אינו מהווה אסמכתא לכל עניין.</p></div>`;
  $("moag-card").hidden = false;
  return true;
}
export function hide() { const c = $("moag-card"); if (c) c.hidden = true; }

// ---------- link state ----------
export function getState() {
  if (!on.size) return null;
  return { on: LAYERS.filter((l) => on.has(l.id)).map((l) => l.id).join(".") };
}
export function setState(s) {
  for (const id of String(s.on || "").split(".")) if (BY_ID[id] && !on.has(id)) { on.add(id); add(id); }
  refresh(); panel();
}

export function init(m) {
  map = m;
  legends();
  for (const L of LAYERS) $("moag-" + L.id).onchange = (e) => { set(L.id, e.target.checked); touch(); };
  $("moag-card-x").onclick = hide;
  map.on("moveend", () => on.size && refresh());
  panel();
}
export { LAYERS };
