// Map layers from OVER (over.org.il): the ~1,500 tables there that carry a geometry
// (GovMap layers, data.gov.il shapefiles, municipal GIS servers) and draw any of them.
// They are found in the main search box (search.js); the layers panel's section
// "שכבות מ-OVER" lists those on the map. Link key "ov" (i: the table ids joined by ".").
//
// Depends on OVER's map-layer endpoints (app/api/geo_layers.py in the OVER repo,
// PR zomer-g/ckan-version-tracker#86, live):
//   GET /api/tables/geo/layers                       compact catalogue, fetched once
//   GET /api/tables/{table}/geo-info                 geometry type, extent, min zoom
//   GET /api/tables/{table}/tiles/{z}/{x}/{y}.mvt    vector tile, source layer "f"
//   GET /api/tables/geo/search?q=&bbox=&tables=      features by name (findFeatures; optional)
// geo-info's "labels" map column names to their captions (GovMap fields are value0,
// value1, ...), used in the feature card.
// For local testing: localStorage.setItem("ov-api", "<base url ending in /api>").
//
// Legends: a layer with a legend is coloured by one category field (a status or a type),
// with a legend under its row whose classes can be hidden, and the class shown in the
// feature card. OVER keeps neither the source's renderer nor its coded-value domains, so
// for the Jerusalem municipality's layers the legends come from a static file built by
// pipeline/13_jerusalem_legends.py (static/data/jerusalem-legends.json: per table, f the
// field, k "status" or "type", c the classes {v value or values, l label, c colour, n count,
// d dashed}, other {c, n, l} for the rest). A "legend" of the same shape in geo-info wins,
// so OVER can take this over. Status legends draw planned / in-works lines dashed.
//
// Load protection (OVER and this client both bound the work):
// - the catalogue is one cached document searched in the browser, so typing sends nothing;
//   the search inside features is asked only on Enter
// - features come only as vector tiles of what is in view, and only from the
//   layer's minimum zoom (set by OVER from its size; OVER answers empty below it)
// - OVER caps a tile at 2000 features and marks a capped tile (layer "_over"),
//   shown here as "too dense, zoom in"
// - at most MAX_ON layers at once; at most MAX_INFLIGHT tile requests at once;
//   finished tiles kept in memory (LRU) and in the HTTP cache (Cache-Control)
// - stale requests are aborted (MapLibre aborts tiles that left the view)
// - on 429 or 5xx every request to OVER pauses, honouring Retry-After, with a
//   doubling back-off up to 5 minutes
import { $, toastErr, UNDER_LABELS } from "./util.js";
import { touch } from "./state.js";
import * as agromet from "./agromet.js";
import * as jlmfiles from "./jlmfiles.js";

const API = (localStorage.getItem("ov-api") || "https://www.over.org.il/api").replace(/\/$/, "");
const PROTO = "over-mvt";
export const MAX_ON = 5;
const MAX_INFLIGHT = 6, TILE_CACHE = 400, MAX_Z = 16;
const COLORS = ["#d7301f", "#2b6cb0", "#8e24aa", "#d69e00", "#1b8a5a"];
// streams and rivers drawn as lines are blue unless the source has colours of its own; the
// second is for when the first is taken by another layer
const WATER = ["#2b6cb0", "#0097c4"];
const isStream = (d) => /LINE/i.test(d.gt || "") && /(^|[^א-ת])[הוב]?(נחל|נחלים|נהר|נהרות|ואדי|ואדיות)(?![א-ת])/.test(d.title || "")
  && !/שביל|מסלול|דרך|דרכים|כביש|אופניים/.test(d.title || "");
const SRC_NAME = { govmap: "GovMap", ckan: "data.gov.il", scraper: "אתר ממשלתי", over: "OVER", odata: "OData" };
// Sources that get their own tag in the list. A tag click (or typing the tag) lists all of
// that source's layers, with no cap. The Jerusalem municipality's GIS server
// (gisviewer.jerusalem.muni.il, ArcGIS MapServer layers) comes into OVER as the source
// jerusalem_gis: tables append_jerusalem_gis_layer_*, org "jerusalem-municipality", titles
// "עיריית ירושלים", a dash, then the layer (that prefix is dropped next to the tag). New layers OVER adds
// there are picked up by themselves.
// The survey's periods (OVER column "תקופות", a site's periods joined by "; "; one "תקופה"
// in the per-period table) gathered into eras by words in their names, so new spellings
// fall in place without a list: 149 names on 2026-12-17, about 40 of them variants.
// k: a word anywhere in a name; x: a whole name (the bare "Islamic" ones).
const IAA_ERAS = [
  { l: "פרהיסטוריה", c: "#5d4037", k: ["פרהיסטור", "פליאולית", "תקופת האבן", "מזולית", "כבארית", "נטופית", "אשלית", "מוסטרית"] },
  { l: "ניאולית", c: "#a0763c", k: ["ניאולית", "נאולית", "ואדי רבה"] },
  { l: "כלקולית", c: "#c9a227", k: ["כלקולי", "ע'סולית"] },
  { l: "ברונזה", c: "#e07b1e", k: ["ברונזה", "כנענית"] },
  { l: "ברזל", c: "#b23a2e", k: ["ברזל", "ישראלית", "הבית הראשון", "הממלכה המאוחדת"] },
  { l: "בבלית ופרסית", c: "#8e24aa", k: ["בבלית", "פרסית"] },
  { l: "הלניסטית", c: "#3949ab", k: ["הלניסט", "חשמונא", "סלווק", "נבט"] },
  { l: "רומית", c: "#1e88e5", k: ["רומי", "הורדוס", "הרודיאנ", "הבית השני", "המאה הד"] },
  { l: "ביזנטית", c: "#00897b", k: ["ביזנט"] },
  { l: "אסלאמית קדומה", c: "#43a047", k: ["ערבית", "אסלאמית הקדומה", "אסלאמית קדומה", "אומאית", "עבאס", "פאטימ"], x: ["האסלאמית", "אסלאם", "אסלאמי", "אסלאמית"] },
  { l: "צלבנית וממלוכית", c: "#9e9d24", k: ["צלבנ", "איובית", "ממלוכ", "ימי הביניים", "אסלאמית המאוחרת", "אסלאמית מאוחרת", "אסלאמי מאוחר"] },
  { l: "עות'מאנית ומודרנית", c: "#546e7a", k: ["עות'מ", "עות׳מ", "בדווית", "מנדט", "מודרנ"] },
];
function iaaEras(f) {
  const P = ["concat", "; ", ["to-string", ["coalesce", ["get", f], ""]], ";"];
  const has = IAA_ERAS.map((e) => ["any", ...e.k.map((w) => ["in", w, P]), ...(e.x || []).map((t) => ["in", `; ${t};`, P])]);
  const hasJs = (e, p) => { const s = `; ${p[f] ?? ""};`; return e.k.some((w) => s.includes(w)) || (e.x || []).some((t) => s.includes(`; ${t};`)); };
  return {
    own: true, f, cap: "התקופה המוקדמת", any: has,
    help: "צבע לפי התקופה המוקדמת באתר. לחיצה על תקופה מציגה רק אתרים שיש בהם אותה; לחיצות נוספות מוסיפות תקופות.",
    ex: ["case", ...has.flatMap((h, i) => [h, String(i)]), ""],
    fn: (p) => { const i = IAA_ERAS.findIndex((e) => hasJs(e, p)); return i < 0 ? "" : String(i); },
    c: IAA_ERAS.map((e, i) => ({ v: String(i), l: e.l, c: e.c })),
    other: { c: "#b0b0b0", l: "ללא תקופה בסקר" },
  };
}

// Jerusalem's licensing and building files on their parcels (parcelref_76f0e069, a parcel_join
// layer without a legend): coloured by the number of rows; rows that name only a gush cover the
// whole gush, so they are the "other" class, drawn grey.
const JLM_BINS = [[1, "1", "#fdd49e"], [3, "2 עד 3", "#fdbb84"], [6, "4 עד 6", "#fc8d59"], [12, "7 עד 12", "#d7301f"], [Infinity, "מעל 12", "#7f0000"]];
const jlmLegend = () => ({
  own: true, f: "n", cap: "רשומות בארכיון הרישוי",
  ex: ["case", ["==", ["get", "lvl"], "gush"], "", ["step", ["to-number", ["get", "n"], 0], "0", ...JLM_BINS.slice(0, -1).flatMap(([m], i) => [m + 1, String(i + 1)])]],
  fn: (p) => (p.lvl === "gush" ? "" : String(JLM_BINS.findIndex(([m]) => (+p.n || 0) <= m))),
  c: JLM_BINS.map(([, l, c], i) => ({ v: String(i), l, c })),
  other: { c: "#b0b0b0", l: "גוש שלם, בלי חלקה" },
});

const ENFORCE = /^(over_crime_(stat_area|station)|govmap_(24|168|200550|458|191|210|211|364|200719|242999|227452|249455|249832|232868)_[0-9a-f]{8}_[0-9a-f]{8}|append_accid_taz_\w+|append_police_receptions_\w+|append_20\d\d_puf_\w+)$/;
export const ORGS = [
  // before the municipality's GIS server and the parcel_join tag: OVER lists it under another city
  { tag: "ארכיון הרישוי ירושלים", name: "תיקי רישוי ובנייה, ארכיון ההנדסה של עיריית ירושלים", credit: "עיריית ירושלים",
    test: (l) => (l.id || l.table) === jlmfiles.TABLE,
    prefix: /^עיריית ירושלים\s*[‐-―-]\s*/,
    hide: /^(lvl|k)$/,
    legend: jlmLegend,
    after: jlmfiles.mount },
  { tag: "GIS ירושלים", name: "שרת ה-GIS של עיריית ירושלים", credit: "עיריית ירושלים",
    test: (l) => l.org === "jerusalem-municipality" || /^append_jerusalem_gis_/.test(l.id || ""),
    prefix: /^עיריית ירושלים\s*[‐-―-]\s*/ },
  // police, prisons, enforcement and road accidents: one tag over layers of several owners, so the
  // credit is each layer's own (the profile "פשיעה ואכיפה")
  { tag: "פשיעה ואכיפה", name: "משטרה, כליאה, אכיפה ותאונות דרכים", credit: (d) => d.credit || "GovMap",
    test: (l) => ENFORCE.test(l.id || l.table || "") },
  // The Ministry of Environmental Protection's climate risk portal
  // (israel-climate-risks.sviva.gov.il, ArcGIS FeatureServer layers): OVER source
  // climate_risks, tables append_climate_risks_layer_*, titles "סיכוני אקלים", a dash, the layer.
  { tag: "סיכוני אקלים", name: "פורטל סיכוני האקלים של המשרד להגנת הסביבה", credit: "המשרד להגנת הסביבה",
    test: (l) => /^append_climate_risks_/.test(l.id || ""),
    prefix: /^סיכוני אקלים\s*[‐-―-]\s*/ },
  // The Ministry of Communications' cellular coverage map (israelmoc.cellmaps.com, Ookla
  // Speedtest medians per H3 hexagon and per municipality): OVER source moc_cellmaps, tables
  // append_moc_cellmaps_*, nine layers, titles "מפת הסלולר של משרד התקשורת", a dash, the layer.
  // Every place has one row per operator (and "Max", the best of them), stacked.
  { tag: "קליטה סלולרית", name: "מפת קליטת הסלולר של משרד התקשורת", credit: "משרד התקשורת (נתוני Ookla Speedtest)",
    test: (l) => /^append_moc_cellmaps_/.test(l.id || ""),
    prefix: /^מפת הסלולר של משרד התקשורת\s*[‐-―-]\s*/ },
  // The ministry's Tableau dashboard of antenna sites: OVER source moc_cellular, the current
  // sites (main) and every half-year report since 2021 stacked (history), both titled
  // "משרד התקשורת", a dash, "דשבורד אתרי הסלולר"; told apart here by table name.
  { tag: "אתרי סלולר", name: "דשבורד אתרי הסלולר של משרד התקשורת", credit: "משרד התקשורת",
    test: (l) => /^append_moc_cellular_/.test(l.id || ""),
    prefix: /^משרד התקשורת\s*[‐-―-]\s*/,
    short: (l) => (/_history_/.test(l.id) ? "אתרי הסלולר, כל הדיווחים מאז 2021 (חצי שנתיים)"
      : /_main_/.test(l.id) ? "אתרי הסלולר, הדיווח האחרון" : null),
    // OVER has no renderer for a Tableau sheet: colour the sites by network (company)
    legend: (d) => (d.props || []).includes("חברה") && { t: "uv", f: "חברה", c: [
      { v: "PHI", l: "PHI (פרטנר והוט)", c: "#8e24aa" },
      { v: "פלאפון", l: "פלאפון", c: "#2b6cb0" },
      { v: "CMG", l: "CMG (סלקום וגולן)", c: "#d7301f" },
      { default: true, l: "אחר", c: "#666666" }] } },
  // The Israel Antiquities Authority's Archaeological Survey of Israel (survey.iaa.org.il,
  // docs/iaa-survey.md): OVER source iaa_survey, tables append_iaa_survey_* (sites, map
  // sheets, development surveys and their remains), titles "רשות העתיקות", a dash, the layer.
  // No licence (© IAA): shown live with credit and a link back, never in an embed.
  { tag: "סקר ארכיאולוגי", name: "הסקר הארכיאולוגי של ישראל, רשות העתיקות",
    credit: "רשות העתיקות, הסקר הארכיאולוגי של ישראל",
    test: (l) => /^append_iaa_survey_/.test(l.id || ""),
    prefix: /^רשות העתיקות\s*[‐-―-]\s*/,
    // OVER has no renderer: the sheets by whether the survey map is published on the site
    // (the source's own colours are a status legend it does not explain)
    legend: (d) => ((d.props || []).includes("תקופות") ? iaaEras("תקופות") : (d.props || []).includes("תקופה") ? iaaEras("תקופה") : null) ||
      ((d.props || []).includes("פורסמה באתר") && { t: "uv", f: "פורסמה באתר", c: [
      { v: "כן", l: "מפת סקר שפורסמה", c: "#8e24aa" },
      { default: true, l: "ריבוע בלי מפה מפורסמת", c: "#9e9e9e", d: true }] }),
    // ids, coordinates and the source's colour name say nothing to a reader
    hide: /^(מזהה .*|lat|lon|first_seen|צבע במפת האתר|קישור)$/,
    // per-site pages fall back to the map page there, so link the map or the development survey
    links: (p) => [
      p["מזהה מפה"] && { href: `https://survey.iaa.org.il/#/MapSurvey/${encodeURIComponent(p["מזהה מפה"])}`, text: "מפת הסקר באתר רשות העתיקות" },
      p["מזהה סקר"] && { href: `https://survey.iaa.org.il/#/DEV/${encodeURIComponent(p["מזהה סקר"])}/DEVintro`, text: "סקר הפיתוח באתר רשות העתיקות" },
    ].filter(Boolean) },
  // OVER collections with a gush/helka and no geometry of their own (ownership type, decisive
  // appraisals, Jerusalem licensing files...), drawn by OVER on the parcel polygons: virtual
  // tables parcelref_<8 hex of the dataset id>, kind "parcel_join", from z14
  // (docs/over-request-2026-12-12-parcel-collections.md). New collections are picked up by themselves.
  // The Ministry of Agriculture's agro-meteorological stations (agrometeorology.co.il):
  // OVER source agromet, tables append_agromet_stations_* (245 stations, points) and
  // append_agromet_daily_* (daily readings per station, no geometry, so only the analysis
  // engine reads it), titles "משרד החקלאות", a dash, the dataset. In the catalogue since
  // 2026-12-21 (52 daily stations have no point there, Yiftach's a176h24 among them).
  { tag: "מטאורולוגיה חקלאית", name: "התחנות המטאורולוגיות של משרד החקלאות", credit: "משרד החקלאות",
    test: (l) => /^append_agromet_/.test(l.id || ""),
    prefix: /^משרד החקלאות\s*[‐-―-]\s*/,
    hide: /^(lat|lon|geometry_wkt|first_seen|last_seen)$/,
    // the station's daily readings under its fields (agromet.js)
    after: (el, props) => /^append_agromet_stations_/.test(el.dataset.table || "") && agromet.mount(el, props) },
  { tag: "לפי גוש וחלקה", name: "מאגרים לפי גוש וחלקה, על החלקות", credit: (l) => l.owner || "גרסאות לעם",
    test: (l) => l.kind === "parcel_join" || /^parcelref_/.test(l.id || l.table || ""),
    prefix: /\s*\(לפי גוש וחלקה\)\s*$/ },
];
const creditOf = (o, d) => (typeof o.credit === "function" ? o.credit(d) : o.credit);
export const orgOf = (l) => ORGS.find((o) => o.test(l));
export const shortTitle = (l) => {
  const o = orgOf(l);
  return o ? (o.short && o.short(l)) || l.title.replace(o.prefix, "") || l.title : l.title;
};
const GT_NAME = { POINT: "נקודות", MULTIPOINT: "נקודות", LINESTRING: "קווים", MULTILINESTRING: "קווים",
  POLYGON: "שטחים", MULTIPOLYGON: "שטחים" };

let map, catalogue = null, catalogueP = null, popup = null;
const on = [];                 // [{id, info, color, slot, visible, dense}]
const infoCache = new Map();   // table -> geo-info
const LEGENDS_URL = "/static/data/jerusalem-legends.json";
let legendsP = null;
let noteT = null;
const infoP = new Map();    // table -> geo-info in flight
const adding = new Map();   // table -> {title, p}: picked, geo-info not back yet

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
export const pausedFor = () => Math.max(0, Math.ceil((pauseUntil - Date.now()) / 1000));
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

// ---------- the catalogue (searched by search.js, the main search box) ----------
let catFailed = false;
export function loadCatalogue() {
  if (catalogue) return Promise.resolve(catalogue);
  if (!catalogueP) {
    catalogueP = getJSON(`${API}/tables/geo/layers`)
      .then((d) => { catalogue = d.layers || []; catFailed = false; return catalogue; })
      .catch((e) => { catalogueP = null; catFailed = true; throw e; });
  }
  return catalogueP;
}
export const catalogueFailed = () => catFailed;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (n) => Math.round(n).toLocaleString("he-IL");
export const srcName = (l) => (orgOf(l) || {}).name || SRC_NAME[l.src] || l.org || l.src || "";
const tagHtml = (l) => { const o = orgOf(l); return o ? `<span class="ov-tag" role="button" tabindex="0" data-tag="${esc(o.tag)}" title="כל השכבות מ${esc(o.name)}">${esc(o.tag)}</span>` : ""; };

// Search inside the layers' features (OVER /api/tables/geo/search, a name index; asked once
// per submitted search, never while typing). null while OVER does not have it (404), so the
// map works with an OVER that predates it.
let featGone = false;
export async function findFeatures(q, { bbox, tables, limit = 8 } = {}) {
  if (featGone) return null;
  const p = new URLSearchParams({ q, limit: String(limit) });
  if (bbox) p.set("bbox", bbox.map((v) => v.toFixed(4)).join(","));
  if (tables && tables.length) p.set("tables", tables.slice(0, 200).join(","));
  if (pausedFor() > 0) throw new Error("paused");
  const r = await fetch(`${API}/tables/geo/search?${p}`);
  if (r.status === 404 || r.status === 405) { featGone = true; return null; }
  if (r.status === 429 || r.status >= 500) { failed(r); throw new Error(`OVER ${r.status}`); }
  if (!r.ok) throw new Error(`OVER ${r.status}`);
  ok();
  const d = await r.json();
  return { results: Array.isArray(d.results) ? d.results.filter((f) => f && f.t && f.name && Number.isFinite(f.lng) && Number.isFinite(f.lat)) : [], partial: !!d.partial };
}

// on the map and showing: a layer turned off from its chip or row stays listed, hidden
export const isOn = (table) => on.some((o) => o.id === table && o.visible);
export const count = () => on.length + adding.size;
/** Layers turned off (hidden, still listed) give way to a new one when the cap is reached,
 * oldest first, so a full list is never only layers the viewer no longer sees. */
export function makeRoom() {
  while (count() >= MAX_ON) {
    const h = on.find((o) => !o.visible);
    if (!h) break;
    remove(h.id);
  }
}

// ---------- layers on the map ----------
// the last, the names, exists only while the viewer shows them
const ids = (o) => [`x-ov${o.slot}-fill`, `x-ov${o.slot}-line`, `x-ov${o.slot}-pt`, `x-ov${o.slot}-nm`];
const src = (o) => `x-ov${o.slot}`;
const POLY = ["in", ["geometry-type"], ["literal", ["Polygon", "MultiPolygon"]]];
const PT = ["in", ["geometry-type"], ["literal", ["Point", "MultiPoint"]]];

// geo-info of a table OVER has not read for a while takes seconds (2 to 7 s seen on
// 2026-12-10 for tables of 60k to 90k rows; then 0.1 s from its 6 h cache), so the search
// list asks for it as soon as the pointer or the arrow keys rest on a row (prefetch).
function info(table) {
  if (infoCache.has(table)) return Promise.resolve(infoCache.get(table));
  if (!infoP.has(table)) {
    infoP.set(table, getJSON(`${API}/tables/${encodeURIComponent(table)}/geo-info`)
      .then((d) => { infoCache.set(table, d); return d; })
      .finally(() => infoP.delete(table)));
  }
  return infoP.get(table);
}
/** Warm geo-info for a layer the viewer may pick next (a row they point at). */
export function prefetch(table) {
  if (infoCache.has(table) || infoP.has(table) || pausedFor() > 0 || isOn(table)) return;
  info(table).catch(() => {});
}

// ---------- legends ----------
function legends() {
  if (!legendsP) legendsP = fetch(LEGENDS_URL).then((r) => (r.ok ? r.json() : {})).then((d) => d.layers || {})
    .catch(() => { legendsP = null; return {}; });
  return legendsP;
}
// Layers OVER gives no legend and no source tag, coloured here by one number field (OVER's
// class-breaks shape). The CBS census layers by stat area: households in owned homes, in reds
// (Guy, 2026-12-22): the 2008 census (GovMap 318 and its CBS twin). The 2022 layer's tiles lack
// own_pcnt (OVER sends a layer's first 30 columns), so it is the plugin cbs-own-2022 instead;
// listed here in case OVER's tiles gain the column.
const OWN = { t: "cb", f: "own_pcnt", cap: "אחוז משקי הבית שגרים בדירה בבעלות",
  c: [[0, 30, "#fee5d9"], [30, 45, "#fcbba1"], [45, 55, "#fc9272"], [55, 65, "#fb6a4a"],
    [65, 75, "#ef3b2c"], [75, 85, "#cb181d"], [85, 100, "#99000d"]]
    .map(([a, b, c], i) => ({ v: [a, b], l: i ? (b === 100 ? `מעל ${a}%` : `${a}% עד ${b}%`) : `עד ${b}%`, c })) };
// OVER's two crime layers (its crime project) come without a renderer: the colours of our own tool
const CASES = (f, cap, cuts) => ({ t: "cb", f, cap, c: cuts.map((a, i) => ({ v: [a, cuts[i + 1] ?? 1e6], l: cuts[i + 1] ? (i ? `${a} עד ${cuts[i + 1]}` : `עד ${cuts[1]}`) : `${a} ומעלה`,
  c: ["#FDE3A0", "#FBC56B", "#F69A45", "#E8682E", "#C93D22", "#8E1B16"][i] })) });
// CBS socio-economic index 2021 by statistical area: its ten clusters in pairs, 1 the lowest
const ESHKOL = { t: "cb", f: "eshkol_madad2021", cap: "אשכול חברתי-כלכלי (1 נמוך, 10 גבוה)",
  c: ["#C6E3DF", "#8CC5C4", "#4E9FA8", "#21748A", "#0A4A66"].map((c, i) => ({ v: [i * 2, i * 2 + 2], l: `אשכול ${i * 2 + 1} עד ${i * 2 + 2}`, c })) };
const TABLE_LEGEND = {
  append_cbs_pub_file_afb48290_5fa5cab4: ESHKOL,
  over_crime_stat_area: CASES("rate_2025", "תיקים לכל 1,000 תושבים, 2025", [0, 11, 16, 21, 28, 41]),
  over_crime_station: CASES("cases_2025", "תיקים שנפתחו ב-2025", [0, 1500, 2500, 3500, 4500, 6000]),
  append_cbs_pub_file_7a4d3897_38170565: OWN,
  govmap_318_c99d164a_ef831cfc: OWN,
  append_cbs_pub_file_49cd4e06_dc0fcb8f: OWN,
};
async function legendFor(table, d) {
  const mine = !d.legend && TABLE_LEGEND[table];
  if (mine && (d.props || []).includes(mine.f)) {
    const lg = fromBreaks(mine);
    if (lg) return { ...lg, cap: mine.cap, other: { c: "#c8c8c8", l: "אין נתון" } };
  }
  const st = orgOf(d) ? (await legends())[table] : null;
  const own = st && st.f && (d.props || []).includes(st.f) ? st : null;
  // a source tag may lend a legend in OVER's shape where OVER has none (ORGS legend)
  const org = !d.legend && orgOf(d);
  const lent = org && org.legend ? org.legend(d) : null;
  if (lent && lent.own) return lent;   // already in our shape (a computed key)
  return fromOver(lent ? { ...d, legend: lent } : d, own) || own;
}
// OVER's geo-info legend is the source's own renderer (OVER PR #94): t "uv" (unique values
// of field f, or of the fields fs joined by dl) or "simple" (one symbol). Classes {v, l, c,
// d dashed, w width, default: the "all other values" symbol}; "<Null>" is the empty value.
// Made into our shape here; a static legend of the same field still lends its kind (k).
function fromOver(d, st) {
  const lg = d.legend;
  if (!lg || !Array.isArray(lg.c) || !lg.c.length) return null;
  const props = d.props || [];
  if (lg.t === "cb") return lg.f && props.includes(lg.f) ? fromBreaks(lg) : null;
  if (lg.t !== "uv" || !lg.f) return null;
  let fs = Array.isArray(lg.fs) && lg.fs.length > 1 ? lg.fs : [lg.f];
  let byLabel = false;
  if (!fs.every((f) => props.includes(f))) {
    // OVER kept the name next to a code the renderer reads (TYPE_CODE -> TYPE_NAME): match labels
    const alt = fs.length === 1 && fs[0].replace(/CODE$/i, (m) => (m === "code" ? "name" : "NAME"));
    if (!alt || alt === fs[0] || !props.includes(alt)) return null;
    fs = [alt];
    byLabel = true;
  }
  const out = { f: fs[0], fs: fs.length > 1 ? fs : undefined, dl: lg.dl || ", ", c: [], over: true };
  // white is a picture or hatch fill in the source viewer, which would vanish here
  let pal = 0;
  const col = (c) => (!okColor(c) || /^#f{6}$/i.test(c) ? COLORS[pal++ % COLORS.length] : c);
  // names typed by hand differ in quotes and spaces (תמ"א 8 / תמא 8, "פארק עירוני ")
  const forms = (s) => [...new Set([s, s.trim(), s.replace(/["'״׳]/g, "").trim()])];
  const taken = new Set();
  for (const c of lg.c) {
    if (!c.c) continue;
    if (c.default) { out.other = { c: col(c.c), l: c.l && !/^<.*>$/.test(c.l) ? c.l : "אחר" }; continue; }
    const v = byLabel ? c.l || "" : c.v == null || c.v === "<Null>" ? "" : String(c.v);
    const vs = (byLabel ? forms(v) : [v]).filter((x) => !taken.has(x));   // match wants each value once
    if (!vs.length) continue;
    vs.forEach((x) => taken.add(x));
    const l = c.l === "<Null>" ? "ללא ערך" : c.l || v;
    const same = out.c.find((x) => x.l === l);   // one class per label
    if (same) same.v = [].concat(same.v, vs);
    else out.c.push({ v: vs, l, c: col(c.c), d: !!c.d });
  }
  if (!out.c.length) return null;
  if (st && st.f === out.f && st.k) out.k = st.k;
  return out;
}
// t "cb", class breaks of a number field: classes {v: [min, max], l, c}, each up to and
// including its max (ArcGIS classMaxValue), the first from its min. The field is binned into
// the class index ("0", "1", ...; "" outside them or without a number), which then works as a
// unique value everywhere else (colour, hiding, the card, the link).
function fromBreaks(lg) {
  const cs = lg.c.filter((c) => c.c && !c.default && Array.isArray(c.v) && Number.isFinite(+c.v[1]))
    .sort((a, b) => a.v[1] - b.v[1]);
  if (!cs.length) return null;
  const cb = [];
  for (const c of cs) if (!cb.length || +c.v[1] > cb[cb.length - 1]) cb.push(+c.v[1]);
  if (cb.length !== cs.length) return null;
  const lo = Number.isFinite(+cs[0].v[0]) ? Math.min(+cs[0].v[0], cb[0]) : -1e12;
  return { f: lg.f, cb, lo, dl: ", ", over: true,
    c: cs.map((c, i) => ({ v: [String(i)], l: c.l || `${c.v[0]} - ${c.v[1]}`, c: okColor(c.c) ? c.c : COLORS[i % COLORS.length], d: !!c.d })) };
}
const EPS = 1e-9;
function binExpr(lg) {
  const x = ["to-number", ["get", lg.f], -1e12];
  const e = ["step", x, ""];
  if (lg.lo < lg.cb[0]) e.push(lg.lo, "0"); else e[2] = "0";
  lg.cb.forEach((m, i) => e.push(m + EPS, i + 1 < lg.cb.length ? String(i + 1) : ""));
  return ["case", ["==", one(lg.f), ""], "", e];
}
function binOf(lg, raw) {
  if (raw == null || String(raw).trim() === "") return "";
  const x = +raw;
  if (!Number.isFinite(x) || x < lg.lo) return "";
  const i = lg.cb.findIndex((m) => x < m + EPS);
  return i < 0 ? "" : String(i);
}
// a "simple" legend: the layer's one colour in the source's own viewer
// a colour from OVER (the source portal's renderer) reaches style="" and MapLibre: only plain
// #hex or rgb()/rgba(), anything else is dropped (security review M1)
const okColor = (c) => typeof c === "string" && (/^#[0-9a-f]{3,8}$/i.test(c) || /^rgba?\(\s*[\d.]+%?(\s*,\s*[\d.]+%?){2,3}\s*\)$/i.test(c));
function simpleColor(d) {
  const lg = d.legend;
  const c = lg && lg.t === "simple" && lg.c && lg.c[0] && lg.c[0].c;
  return c && /^#[0-9a-f]{6}$/i.test(c) && !/^#(f{6}|0{6})$/i.test(c) ? c : null;
}
const vals = (c) => (Array.isArray(c.v) ? c.v : [c.v]).map(String);
const one = (f) => ["to-string", ["coalesce", ["get", f], ""]];
const KEY = (lg) => (lg.ex ? lg.ex : lg.cb ? binExpr(lg) : lg.fs ?["concat", ...lg.fs.flatMap((f, i) => (i ? [lg.dl, one(f)] : [one(f)]))] : one(lg.f));
const keyOf = (lg, p) => (lg.fn ? lg.fn(p) : lg.cb ? binOf(lg, p[lg.f]) : lg.fs ?lg.fs.map((f) => String(p[f] ?? "")).join(lg.dl) : String(p[lg.f] ?? ""));
const otherCol = (lg) => (lg.other && lg.other.c) || "#8a8a8a";
// MapLibre's match wants at least one label: [] stands for "no value"
const matchIn = (lg, list, yes, no) => (list.length ? ["match", KEY(lg), list, yes, no] : no);
function colorExpr(o) {
  const lg = o.legend;
  if (!lg) return o.color;
  const e = ["match", KEY(lg)];
  for (const c of lg.c) e.push(vals(c), c.c);
  e.push(otherCol(lg));
  return e;
}
function dashExpr(o) {
  const lg = o.legend;
  const dashed = lg ? lg.c.filter((c) => c.d).flatMap(vals) : [];
  return matchIn(lg, dashed, ["literal", [2, 1.6]], ["literal", [1, 0]]);
}
// the class filter: hidden classes (indices into lg.c; lg.c.length is "other") left out
function classFilter(o) {
  const lg = o.legend;
  if (!lg || !o.off.size) return true;
  if (lg.any) {
    // a site has several periods: show it when any of its eras is shown (or, with "other"
    // shown, when it has none)
    const parts = lg.any.filter((h, i) => !o.off.has(i));
    if (!o.off.has(lg.c.length)) parts.push(["!", ["any", ...lg.any]]);
    return parts.length ? ["any", ...parts] : false;
  }
  const shown = lg.c.filter((c, i) => !o.off.has(i)).flatMap(vals);
  if (!o.off.has(lg.c.length)) return ["!", matchIn(lg, lg.c.filter((c, i) => o.off.has(i)).flatMap(vals), true, false)];
  return matchIn(lg, shown, true, false);
}
function applyClasses(o) {
  const [fl, ln, pt, nm] = ids(o);
  const f = classFilter(o);
  const all = (g) => (f === true ? g : ["all", g, f]);
  map.setFilter(fl, all(POLY));
  map.setFilter(ln, all(["!", PT]));
  map.setFilter(pt, all(PT));
  if (map.getLayer(nm)) map.setFilter(nm, f === true ? null : f);
}
/** The legend class of a feature, or null. */
function classOf(o, props) {
  const lg = o.legend;
  if (!lg) return null;
  const v = keyOf(lg, props);
  const c = lg.c.find((x) => vals(x).includes(v));
  return c ? { l: c.l, c: c.c } : { l: v.trim() || (lg.other && lg.other.l) || "ללא ערך", c: otherCol(lg) };
}

// ---------- the viewer's own look: colour, and names from a field ----------
/** The colour a layer gets by itself, from the layers before it in the list, so a link that
 *  opens them in that order gives the same colours. */
function autoColor(d, lg, s, before) {
  const own = !lg && simpleColor(d);
  if (own) return own;
  const taken = new Set(before.map((o) => o.color));
  const free = (list) => list.find((c) => !taken.has(c));
  if (!lg && isStream(d)) return free(WATER) || WATER[0];
  const c = COLORS[s % COLORS.length];
  return taken.has(c) ? free(COLORS) || c : c;
}
const okHex = (c) => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c);
// darker, so small text in the layer's colour can be read over its white halo
const dark = (hex) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.55).toString(16).padStart(2, "0")).join("");
/** The text fields that can name a feature on the map, the likeliest first: [{ i, f, l }],
 *  i the field's place in geo-info's props (what the link keeps). */
function nameFields(d) {
  const lb = d.labels || {}, kinds = d.kinds || {}, org = orgOf(d) || {};
  return (d.props || []).map((f, i) => {
    const k = kinds[f], cap = lb[f] || "", t = f + " " + cap;
    if (HIDE.test(f) || (org.hide && org.hide.test(f))) return null;
    if (/url|http|link|קישור|geometr|wkt|גאומטריה/i.test(t)) return null;
    // a field with one value (or none) in the whole layer names nothing
    if (k && (!/^(text|category)$/.test(k.k) || k.nd < 2)) return null;
    let r = /^(name|label|title|f_?name\d?|shem|name_heb|heb_name|hebname|שם)$/i.test(f) || /^שם$/.test(cap) ? 0
      : /name|shem|label|(^|[^א-ת])ה?שם([^א-ת]|$)/i.test(t) ? 1 : 2;
    if (r && /plan|pl_|mavat|layer|user|editor|creat|status|type|תוכנית|תכנית|סיווג|שכבה|סטטוס|סוג/i.test(t)) r = 3;
    if (!k && r > 1) return null;      // no word on the field's kind: only what is called a name
    return { i, f, l: cap && cap !== f ? cap : r ? f : `שם (${f})`, r, nd: k ? k.nd : 0 };
  }).filter(Boolean).sort((a, b) => a.r - b.r || (a.r < 2 ? b.nd - a.nd : 0) || a.i - b.i).slice(0, 15);
}
function setColor(o, c) {
  o.color = c;
  const [fl, ln, pt, nm] = ids(o);
  map.setPaintProperty(fl, "fill-color", c);
  map.setPaintProperty(ln, "line-color", c);
  map.setPaintProperty(pt, "circle-color", c);
  if (map.getLayer(nm)) map.setPaintProperty(nm, "text-color", dark(c));
  // a new swatch element, not a changed one: the chips follow the list's children
  const sw = o.row && o.row.querySelector(".ov-sw");
  if (sw) { const n = sw.cloneNode(); n.style.background = c; sw.replaceWith(n); }
}
/** Names along the lines, beside the points or in the areas, from field f ("" takes them off). */
function setNames(o, f) {
  const nm = ids(o)[3];
  if (map.getLayer(nm)) map.removeLayer(nm);
  o.nameF = f || "";
  if (!f) return;
  const line = /LINE/i.test(o.info.gt || ""), pt = /POINT/i.test(o.info.gt || "");
  map.addLayer({ id: nm, type: "symbol", source: src(o), "source-layer": "f",
    layout: { "text-field": ["to-string", ["coalesce", ["get", f], ""]], "text-font": ["Noto Sans Regular"],
      "text-size": ["interpolate", ["linear"], ["zoom"], 8, 11, 15, 13.5], "text-max-width": 9, "text-padding": 4,
      visibility: o.visible ? "visible" : "none",
      ...(line ? { "symbol-placement": "line", "symbol-spacing": 320, "text-max-angle": 40, "text-letter-spacing": 0.08 }
        : pt ? { "text-anchor": "top", "text-offset": [0, 0.7] } : {}) },
    paint: { "text-color": o.legend ? "#1f2937" : dark(o.color), "text-halo-color": "rgba(255,255,255,.92)", "text-halo-width": 1.6 } });
  applyClasses(o);
}
// under the row; the chip's ⚙ (layerpanel.js) moves this block up to the chips by its id
function optsHtml(o) {
  const nf = nameFields(o.info);
  if (o.legend && !nf.length) return "";
  return `<div class="ov-opts" id="ov:${o.slot}-opts">` +
    (o.legend ? "" : `<label>צבע <input type="color" class="ov-col" value="${okHex(o.color) ? o.color : COLORS[0]}"></label>`) +
    (nf.length ? `<label>שמות על המפה <select class="ov-nm"><option value="">ללא</option>${nf.map((x) =>
      `<option value="${x.i}"${x.f === o.nameF ? " selected" : ""}>${esc(x.l)}</option>`).join("")}</select></label>` : "") + "</div>";
}
function wireOpts(o, row) {
  const c = row.querySelector(".ov-col"), n = row.querySelector(".ov-nm");
  if (c) { c.oninput = () => setColor(o, c.value); c.onchange = () => { setColor(o, c.value); touch(); }; }
  if (n) n.onchange = () => { setNames(o, n.value === "" ? "" : o.info.props[+n.value]); touch(); };
}

/** Add a layer; resolves to its geo-info (undefined when it was on already). A picked layer
 * shows at once as a waiting row in the panel (title: its name there) until geo-info is back. */
export function add(table, { fit = false, quiet = false, title = "" } = {}) {
  const had = on.find((o) => o.id === table);
  if (had) {
    // listed but turned off (the chip's x only hides it): picking it again shows it
    if (!had.visible) { setVisible(had, true); renderOn(); touch(); return Promise.resolve(had.info); }
    return Promise.resolve();
  }
  if (adding.has(table)) return adding.get(table).p;
  makeRoom();
  if (count() >= MAX_ON) {
    if (!quiet) toastErr(`אפשר להציג עד ${MAX_ON} שכבות מ-OVER בבת אחת. הסירו שכבה כדי להוסיף אחרת.`);
    return Promise.reject(new Error("too many"));
  }
  const cat = (catalogue || []).find((c) => c.id === table);
  const p = addNow(table, { fit, quiet }).finally(() => { adding.delete(table); renderOn(); });
  adding.set(table, { title: title || (cat ? shortTitle(cat) : table), p });
  renderOn();
  return p;
}
async function addNow(table, { fit, quiet }) {
  let d;
  try { d = await info(table); }
  catch (e) {
    if (!quiet) toastErr(pausedFor() ? "OVER עמוס כרגע. נסו שוב בעוד רגע." : "לא ניתן לטעון את השכבה מ-OVER.");
    throw e;
  }
  let lg = null;
  try { lg = await legendFor(table, d); } catch { lg = null; }
  if (on.some((o) => o.id === table) || on.length >= MAX_ON) return;
  const used = new Set(on.map((o) => o.slot));
  let s = 0;
  while (used.has(s)) s++;
  const o = { id: table, info: d, color: autoColor(d, lg, s, on), nameF: "", slot: s, visible: true, dense: false, legend: lg, off: new Set() };
  on.push(o);
  const mz = Math.max(0, Math.min(MAX_Z, d.mz ?? 11));
  map.addSource(src(o), {
    type: "vector", tiles: [`${PROTO}://${table}/{z}/{x}/{y}`], minzoom: mz, maxzoom: Math.max(mz, d.maxzoom || MAX_Z),
    attribution: (orgOf(d) ? `${esc(creditOf(orgOf(d), d))}, דרך ` : "") + '<a href="https://www.over.org.il" target="_blank" rel="noopener">גרסאות לעם (OVER)</a>',
  });
  const c = colorExpr(o), below = map.getLayer(UNDER_LABELS) ? UNDER_LABELS : undefined;
  map.addLayer({ id: ids(o)[0], type: "fill", source: src(o), "source-layer": "f", filter: POLY,
    paint: { "fill-color": c, "fill-opacity": lg ? 0.32 : 0.22 } }, below);
  map.addLayer({ id: ids(o)[1], type: "line", source: src(o), "source-layer": "f", filter: ["!", PT],
    layout: lg ? { "line-cap": "butt", "line-join": "round" } : {},
    paint: { "line-color": c, "line-width": ["interpolate", ["linear"], ["zoom"], 8, lg ? 1.6 : 1.2, 15, lg ? 3.4 : 2.6],
      ...(lg && lg.c.some((x) => x.d) ? { "line-dasharray": dashExpr(o) } : {}) } }, below);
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
  return d;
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
  for (const id of ids(o)) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", v ? "visible" : "none");
  scheduleNote();
}

function renderOn() {
  const box = $("ov-on");
  box.innerHTML = "";
  box.hidden = !on.length && !adding.size;
  for (const o of on) {
    const row = document.createElement("div");
    row.className = "ov-row";
    row.dataset.table = o.id;
    row.dataset.slot = o.slot;
    const d = o.info;
    const gt = GT_NAME[(d.gt || "").toUpperCase()] || "";
    row.innerHTML = `<label class="chk"><input type="checkbox" ${o.visible ? "checked" : ""}>` +
      `<i class="ov-sw" style="background:${swatch(o)}"></i><span>${esc(shortTitle(d))}</span></label>` +
      `<button class="x" type="button" aria-label="הסרת השכבה" title="הסרת השכבה"></button>` +
      `<p class="fine">${orgOf(d) ? tagHtml(d) : esc(srcName(d))}${gt ? " · " + gt : ""}${d.n ? ` · ${d.n >= 100 ? "כ-" : ""}${num(d.n)} ישויות` : ""}` +
      (/^https:\/\//i.test(d.url || "") ? ` · <a href="${esc(d.url)}" target="_blank" rel="noopener">מקור</a>` : "") +
      ` · <a href="https://www.over.org.il/data?table=${encodeURIComponent(o.id)}" target="_blank" rel="noopener">ב-OVER</a></p>` +
      `<p class="fine ov-note" hidden></p>` + optsHtml(o) + legendHtml(o);
    wireLegend(o, row);
    wireOpts(o, row);
    row.querySelector("input").onchange = (e) => { setVisible(o, e.target.checked); touch(); };
    row.querySelector(".x").onclick = () => remove(o.id);
    o.row = row;
    box.appendChild(row);
  }
  for (const [, a] of adding) {
    const row = document.createElement("div");
    row.className = "ov-row ov-wait";
    row.innerHTML = `<p class="fine"><span class="loading">טוענת את "${esc(a.title)}" מ-OVER...</span></p>`;
    box.appendChild(row);
  }
  $("ov-max").hidden = count() < MAX_ON;
  scheduleNote();
}

// the row's swatch: the legend's first colours, or the layer's own colour
function swatch(o) {
  if (!o.legend) return o.color;
  const cs = o.legend.c.slice(0, 4).map((c) => c.c);
  return cs.length > 1 ? `linear-gradient(135deg, ${cs.map((c, i) => `${c} ${i * 100 / cs.length}% ${(i + 1) * 100 / cs.length}%`).join(", ")})` : cs[0];
}
const dashSw = (c) => `background:repeating-linear-gradient(90deg, ${c} 0 5px, transparent 5px 8px)`;
function legendHtml(o) {
  const lg = o.legend;
  if (!lg) return "";
  const lb = o.info.labels || {};
  const cap = lg.cap || (lg.fs || [lg.f]).map((f) => lb[f] || f).join(" ו");
  const line = /LINE/i.test(o.info.gt || "");
  const item = (i, c, l, n, dash) => `<button type="button" class="ov-lc" data-i="${i}" aria-pressed="${!o.off.has(i)}"` +
    ` title="${o.off.has(i) ? "הצגה" : "הסתרה"}: ${esc(l)}"><i class="ov-sw${line ? " ln" : ""}" style="${dash && line ? dashSw(c) : `background:${c}`}"></i>` +
    `<span>${esc(l)}</span>${n ? `<small>${num(n)}</small>` : ""}</button>`;
  // a long legend (land use has over 500 classes) shows its first 12 until asked
  const FOLD = 12;
  const fold = lg.c.length > FOLD + 3 && !o.allCls;
  const items = (fold ? lg.c.slice(0, FOLD) : lg.c).map((c, i) => item(i, c.c, c.l, c.n, c.d));
  if (fold) items.push(`<button type="button" class="ov-la" data-more="1">עוד ${num(lg.c.length - FOLD)} סוגים</button>`);
  if (lg.other) items.push(item(lg.c.length, lg.other.c, lg.other.l || "אחר", lg.other.n));
  // a status legend whose first class is the built / approved one gets "only that"
  const first = lg.k === "status" && lg.c.length > 1 && !lg.c[0].d ? lg.c[0] : null;
  const acts = (first ? `<button type="button" class="ov-la" data-only="0">רק "${esc(first.l)}"</button>` : "") +
    (o.off.size ? '<button type="button" class="ov-la" data-all="1">הצגת הכול</button>' : "");
  return `<div class="ov-lg" role="group" aria-label="מקרא: ${esc(cap)}"><p class="fine ov-lh">${lg.help ? esc(lg.help) : `צבע לפי ${esc(cap)}. לחיצה על סוג מסתירה או מציגה אותו.`}${acts ? " " + acts : ""}</p>` +
    `<div class="ov-lcs">${items.join("")}</div></div>`;
}
function wireLegend(o, row) {
  const lg = o.legend;
  if (!lg) return;
  const n = lg.c.length + (lg.other ? 1 : 0);
  const redraw = () => {
    applyClasses(o);
    const box = row.querySelector(".ov-lg");
    box.outerHTML = legendHtml(o);
    wireLegend(o, row);
    touch();
  };
  row.querySelector(".ov-lg").onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.more) o.allCls = true;
    else if (b.dataset.all) o.off.clear();
    else if (b.dataset.only != null) { o.off = new Set([...Array(n).keys()].filter((i) => i !== +b.dataset.only)); }
    else if (lg.any && !o.off.size) { const i = +b.dataset.i; o.off = new Set([...Array(n).keys()].filter((k) => k !== i)); }   // a filter: the first press picks one
    else { const i = +b.dataset.i; o.off.has(i) ? o.off.delete(i) : o.off.add(i); }
    if (o.off.size >= n) o.off.clear();
    redraw();
  };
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
      let ready = true;
      try { ready = map.isSourceLoaded(src(o)); } catch { /* removed meanwhile */ }
      if (!ready) t = "טוען את הישויות מ-OVER...";
      else if (dense) t = `צפוף מדי כאן: בכל אריח מוצגות עד ${o.info.max_features_per_tile || 2000} ישויות בלבד. התקרבו כדי לראות הכול.`;
    }
    el.textContent = t;
    el.classList.toggle("loading", t === "טוען את הישויות מ-OVER...");
    el.hidden = !t;
  }
  if (p) noteT = setTimeout(notes, 1000);
}

// ---------- feature card ----------
const HIDE = /^(objectid|fid|oid|globalid|shape_.*|_.*)$/i;
// geometry written out as text (a WKT column such as "גאומטריה (רשת ישראל החדשה)" in the RMI tenders)
const WKT = /^\s*(MULTI)?(POINT|LINESTRING|POLYGON)\s*Z?\s*\(/i;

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
  const afters = [];   // a source tag's `after` fills its div once the card is in the page
  const sections = on.filter((o) => per.has(o)).map((o) => {
    const feats = [...per.get(o).values()];
    const labels = o.info.labels || {};
    const dom = o.info.domains || {};   // coded values: {field: {code: text}} (OVER PR #94)
    const org = orgOf(o.info) || {};    // a source tag may hide fields and add links back
    const cards = feats.slice(0, PER_LAYER).map((f) => {
      const k = classOf(o, f.properties);
      const head = k ? `<p class="ov-cls"><i class="ov-sw" style="background:${k.c}"></i>${esc(o.legend.cap || labels[o.legend.f] || o.legend.f)}: <b>${esc(k.l)}</b></p>` : "";
      const rows = Object.entries(f.properties)
        .filter(([k, v]) => !HIDE.test(k) && !(org.hide && org.hide.test(k)) && v != null && String(v).trim() !== "" && String(v) !== "null" && !WKT.test(String(v)))
        .slice(0, 30)
        .map(([k, v]) => {
          const code = String(v);
          const s = dom[k] && dom[k][code] != null && dom[k][code] !== code ? `${dom[k][code]} (${code})` : code;
          const val = /^https?:\/\/\S+$/.test(s) ? `<a href="${esc(s)}" target="_blank" rel="noopener">קישור</a>` : esc(s);
          return `<dt>${esc((o.legend && o.legend.cap && !o.legend.own && k === o.legend.f && o.legend.cap) || labels[k] || k)}</dt><dd>${val}</dd>`;
        }).join("");
      const links = (org.links ? org.links(f.properties) : [])
        .filter((l) => /^https:\/\//.test(l.href))
        .map((l) => `<a href="${esc(l.href)}" target="_blank" rel="noopener">${esc(l.text)} ↗</a>`).join(" · ");
      const after = org.after ? `<div class="ov-after" data-i="${afters.push([org, f.properties]) - 1}" data-table="${esc(o.info.id)}"></div>` : "";
      return head + (rows ? `<dl>${rows}</dl>` : '<p class="fine">אין מאפיינים לישות הזו.</p>') +
        (links ? `<p class="fine">${links}</p>` : "") + after;
    }).join('<hr class="ov-sep">');
    const more = feats.length > PER_LAYER ? `<p class="fine">ועוד ${feats.length - PER_LAYER} ישויות מהשכבה הזו בנקודה.</p>` : "";
    return `<section class="ov-sec" data-table="${esc(o.info.id)}"><b class="ov-h"><i class="ov-sw" style="background:${swatch(o)}"></i>${esc(shortTitle(o.info))}</b>${cards}${more}</section>`;
  });
  if (!sections.length) { cardHide(); return false; }
  const html = `<div dir="rtl">${sections.join("")}` +
    `<p class="fine">מתוך <a href="https://www.over.org.il" target="_blank" rel="noopener">גרסאות לעם</a>. ערכים ארוכים מקוצרים.</p></div>`;
  // the card is part of the explore panel (docs/ux-research.md: one card for a click),
  // under the point's height and slope, on phones and computers alike
  popup && popup.remove();
  $("ov-card-body").innerHTML = html;
  for (const el of $("ov-card-body").querySelectorAll(".ov-after")) {
    const [org, props] = afters[+el.dataset.i] || [];
    try { org && org.after(el, props); } catch (err) { console.warn(err); }
  }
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
  // c: hidden legend classes, "<position>-<class>.<class>" joined by "_" (the class
  // index in the legend; one past the last is "other")
  const c = on.map((o, k) => (o.off && o.off.size ? `${k}-${[...o.off].sort((a, b) => a - b).join(".")}` : "")).filter(Boolean);
  // k: colours the viewer chose, "<position>-<hex>"; n: names shown, "<position>-<field>" (the
  // field's place in geo-info's props); both joined by "_", and only what differs from the default
  const k = on.map((o, j) => (o.legend || o.color === autoColor(o.info, null, j, on.slice(0, j)) ? "" : `${j}-${o.color.slice(1)}`)).filter(Boolean);
  const n = on.map((o, j) => (o.nameF ? `${j}-${o.info.props.indexOf(o.nameF)}` : "")).filter(Boolean);
  return { i: on.map((o) => o.id).join("."), k: k.length ? k.join("_") : null, n: n.length ? n.join("_") : null, h: h.length ? h.join("_") : null, c: c.length ? c.join("_") : null };
}

export async function setState(s) {
  const list = String(s.i || "").split(".").filter((t) => /^[a-z0-9_]+$/.test(t)).slice(0, MAX_ON);
  const hidden = new Set(String(s.h ?? "").split("_").filter(Boolean).map(Number));
  const cls = new Map(String(s.c ?? "").split("_").map((p) => /^(\d+)-([\d.]+)$/.exec(p)).filter(Boolean)
    .map((m) => [+m[1], m[2].split(".").map(Number)]));
  const pairs = (v, re) => new Map(String(v ?? "").split("_").map((p) => re.exec(p)).filter(Boolean).map((m) => [+m[1], m[2]]));
  const cols = pairs(s.k, /^(\d+)-([0-9a-f]{6})$/i), names = pairs(s.n, /^(\d+)-(\d+)$/);
  for (const [k, t] of list.entries()) {
    try { await add(t, { quiet: true }); } catch { continue; }
    const o = on.find((x) => x.id === t);
    if (o && !o.legend && cols.has(k)) setColor(o, "#" + cols.get(k).toLowerCase());
    if (o && names.has(k)) {
      const f = nameFields(o.info).find((x) => x.i === +names.get(k));
      if (f) setNames(o, f.f);
    }
    if (o && (cols.has(k) || names.has(k))) renderOn();
    if (o && o.legend && cls.has(k)) {
      const n = o.legend.c.length + (o.legend.other ? 1 : 0);
      o.off = new Set(cls.get(k).filter((i) => i >= 0 && i < n));
      if (o.off.size >= n) o.off.clear();
      applyClasses(o);
      renderOn();
    }
    if (hidden.has(k)) { o && (setVisible(o, false), renderOn()); }
  }
  if (list.length && on.length < list.length) toastErr("חלק משכבות OVER בקישור לא נטענו.");
  touch();
}

export function init(m) {
  map = m;
  maplibregl.addProtocol(PROTO, loadTile);
  // a source tag opens the main search box on all that source's layers
  const byTag = (e) => {
    const t = e.target.closest && e.target.closest(".ov-tag");
    if (!t || (e.type === "keydown" && e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    document.dispatchEvent(new CustomEvent("topo:search-open", { detail: { scope: "org:" + t.dataset.tag } }));
  };
  $("ov-on").addEventListener("click", byTag);
  // the layers pane: one chip per source tag (and "all"), each opens the search on it
  const orgs = $("ov-orgs");
  if (orgs) {
    for (const o of ORGS) {
      if (o.soon) continue;
      const b = document.createElement("button");
      b.type = "button"; b.className = "chip"; b.dataset.scope = "org:" + o.tag;
      b.textContent = o.tag; b.title = o.name;
      orgs.appendChild(b);
    }
    orgs.onclick = (e) => {
      const b = e.target.closest("button[data-scope]");
      if (b) document.dispatchEvent(new CustomEvent("topo:search-open", { detail: { scope: b.dataset.scope } }));
    };
  }
  $("ov-on").addEventListener("keydown", byTag);
  map.on("moveend", scheduleNote);
  map.on("sourcedata", (e) => { if (e.sourceId && e.sourceId.startsWith("x-ov") && e.isSourceLoaded) scheduleNote(); });
}

// ---------- the features themselves, for the download of what the map shows (viewexport.js) ----------
const MAX_FEATS = 5000;                          // OVER's own limit in one answer
/** The layers shown, by the panel's key: { "ov:<slot>": { table, info, tag, tiles } }; tiles: OVER has no features of it, only its map tiles. */
export const forCut = () => Object.fromEntries(on.filter((o) => o.visible).map((o) => {
  const org = orgOf(o.info);
  return ["ov:" + o.slot, { table: o.id, info: o.info, tag: org && org.tag, credit: org ? creditOf(org, o.info) : o.info.credit || o.info.owner || srcName(o.info), tiles: o.info.kind === "parcel_join",
    // hidden legend classes stay out, as on the map
    seen(p) { const lg = o.legend; if (!lg || !o.off.size) return true; const k = keyOf(lg, p), i = lg.c.findIndex((c) => vals(c).includes(k)); return !o.off.has(i < 0 ? lg.c.length : i); },
    /** The table's fields by their captions, bookkeeping left out, numbers as numbers. */
    fields(p) {
      const labels = o.info.labels || {}, kinds = o.info.kinds || {}, dom = o.info.domains || {}, out = {};
      for (const [k, v] of Object.entries(p)) {
        if (/^(_.*|first_seen|shape_.*)$/i.test(k) || v == null || v === "" || (org && org.hide && org.hide.test(k)) || WKT.test(String(v))) continue;
        const l = labels[k] && !(labels[k] in out) ? labels[k] : k, coded = dom[k] && dom[k][String(v)];
        out[l] = coded ?? (kinds[k] && kinds[k].k === "number" && Number.isFinite(+v) ? +v : v);
      }
      return out;
    } }];
}));
/** One request: the table's own features in the box, not the simplified ones of the tiles. { features, more } */
export async function features(table, box, signal) {
  const j = await getJSON(`${API}/tables/${table}/features?bbox=${box.map((v) => v.toFixed(6)).join(",")}&limit=${MAX_FEATS}`, signal);
  return { features: j.features || [], more: !!j.exceededTransferLimit || (j.features || []).length >= MAX_FEATS };
}
export const tile = async (table, z, x, y, signal) => (await loadTile({ url: `${PROTO}://${table}/${z}/${x}/${y}` }, { signal })).data;
