// KKL (Keren Kayemeth LeIsrael) layers from its open GIS site, link key "kkl".
// The site (open-data-kkl.hub.arcgis.com, "אתר המידע הפתוח של ממ"ג קק"ל") publishes its layers as
// ArcGIS Online hosted feature services (services2.arcgis.com/utNNrmXb4IZOLXXs, CORS *, no key)
// and a few on KKL's own ArcGIS Server (kklrgm.kkl.org.il, CORS for the asking origin). The site
// invites the public to view and use the layers and gives no licence beyond a disclaimer (the
// data is not authoritative, KKL takes no responsibility), so the layers are read live, never
// copied to our server, never shown in an embed, and every card repeats the disclaimer.
// Terms as found, the dataset list and what was left out: docs/kkl-layers.md.
//
// Same reading as moag.js: each layer is read in square cells of a fixed zoom (L.tz), only the
// cells in view and only from the layer's minimum zoom, one envelope query per cell, paged when
// the service caps the answer, geometry thinned to about the cell's pixel, features merged by
// their object id. At most MAX_INFLIGHT requests at once, an LRU of finished cells, and a shared
// pause on 429/5xx (Retry-After, doubling back-off up to 5 minutes).
//
// Never asked for: names and phone numbers of KKL staff (region managers, foresters, inspectors),
// researchers' names, planners, editors. Layers that are mostly such fields are left out.
import { $ } from "./util.js";
import { touch } from "./state.js";

const AGOL = "https://services2.arcgis.com/utNNrmXb4IZOLXXs/arcgis/rest/services/";
const KRGM = "https://kklrgm.kkl.org.il/kklags/rest/services/";
const HUB = "https://open-data-kkl.hub.arcgis.com";
export const CREDIT = `קק"ל, <a href="${HUB}" target="_blank" rel="noopener">אתר המידע הפתוח של ממ"ג קק"ל</a>`;
const MAX_INFLIGHT = 4, CACHE = 400, MAX_CELLS = 48, MAX_PAGES = 6;

const match = (prop, pairs, other) => ["match", ["get", prop], ...pairs.flat(), other];
// a pair list keyed by coded value, shown in the legend by name
const coded = (pairs) => pairs.map(([code, , c]) => [code, c]);
const named = (pairs) => pairs.map(([, n, c]) => [n, c]);

const STANDS = [
  [1900, "יער מחטני", "#2e7d32"], [1991, "יער מעורב", "#7cb342"], [1910, "יער מעורב אחר", "#9ccc65"],
  [2900, "יער רחבי עלים", "#00897b"], [2100, "יער איקליפטוס", "#26a69a"], [2200, "יער שיטים", "#c0ca33"],
  [2250, "יער שיטים פולשני", "#ef6c00"], [3060, "יער אשלים", "#80cbc4"], [2990, "בוסתנים ומטעים", "#8d6e63"],
  [3900, "חורש", "#558b2f"], [3935, "יער גדות נחלים", "#0277bd"], [3960, "שיחייה", "#aed581"],
  [3970, "בתה", "#e6ee9c"], [3980, "עשבוני", "#fff59d"], [9990, "לא יער", "#bdbdbd"],
];
const ECO = [
  [1, "יער רב תכליתי", "#a5d6a7"], [2, "מורשת ותצורות נוף ייחודיות", "#fdd835"], [3, "נופש וטיילות", "#f48fb1"],
  [4, "ערכי טבע ובתי גידול ייחודיים", "#2e7d32"], [5, "אזור חיץ", "#c62828"], [6, "יער קהילתי", "#fb8c00"],
  [7, "מחקר", "#4fc3f7"],
];
const GRAZE = [["1", "קבוע", "#1565c0"], ["2", "עונתי", "#43a047"], ["6", "לא מוסדר", "#e53935"],
  ["7", "מבוטל", "#fb8c00"], ["8", "לבירור", "#8e24aa"]];
const WATER = [["מתקני קולחין", "מתקני קולחין", "#6d4c41"], ["מאגרים ובריכות חקלאיות", "מאגרים ובריכות חקלאיות", "#1e88e5"],
  ["מאגרי וסכרי שטפונות", "מאגרי וסכרי שטפונות", "#00838f"], ["מאגרים תירותיים", "מאגרים תיירותיים", "#26c6da"],
  ["מאגרי מים מליחים", "מאגרי מים מליחים", "#7e57c2"], ['מאגרי מי שפד"ן', 'מאגרי מי שפד"ן', "#8d6e63"]];
const POOLS = [["בריכה", "בריכה", "#0288d1"], ["אזור הצפה", "אזור הצפה", "#4fc3f7"], ["אגן ניקוז", "אגן ההיקוות", "#90a4ae"]];
const BIKE = [["שביל אופניים", "שביל אופניים", "#d81b60"], ["שביל אופניים סלול", "שביל אופניים סלול", "#1e88e5"],
  ["דרך רב תכליתית", "דרך רב תכליתית", "#8d6e63"]];
// fire year from the date (epoch ms in the GeoJSON answer)
const YEAR = ["+", 1970, ["floor", ["/", ["to-number", ["get", "FireDate"], 0], 31557600000]]];
const FIRE_RAMP = ["#fff176", "#fb8c00", "#d84315", "#6d1b0b"];

// The layers, bottom to top. g: the layers panel group. fields: [field, Hebrew label, kind]
// in the card's order: "d" a date (epoch ms or ISO text), "y" a year (0 is left out), "n" a number, "u" an https link, "a" square metres shown
// in dunams. Coded values are named from the service's own domains (read once per layer).
const LAYERS = [
  { id: "ap", g: "agri", name: "תכנית אסטרטגית ליער: מכלולים", url: AGOL + "KKLASTRPLAN/FeatureServer/4", tz: 8, minz: 7,
    kind: "outline", thin: 768, color: "#00796b", op: 0.04,
    title: "MichlolName", fields: [["MichlolNo", "מספר מכלול"], ["HativatNof", "חטיבת נוף"], ["ForestServices", "שירותי יער"],
      ["IntervensionLvl", "רמת התערבות"], ["KklAreaPercent", 'אחוז מקרקעי קק"ל', "n"], ["Description", "תיאור המכלול"],
      ["ExistPublicDesc", "קהל מבקרים היום"], ["ExistVegSpecial", "צומח ובתי גידול ייחודיים"],
      ["ExistEndgSpcs", "מינים בסכנת הכחדה"], ["FuturePublicDesc", "קהל מבקרים רצוי"], ["FuturePublicDev", "פיתוח רצוי לקהל"]] },
  { id: "gz", g: "agri", name: "משבצות מרעה", url: AGOL + "GrazingAllocationPublicView/FeatureServer/0", oid: "OBJECTID_1",
    tz: 9, minz: 9, kind: "fill", color: match("contract_type", coded(GRAZE), "#9e9e9e"), op: 0.35, legend: named(GRAZE),
    title: "FOREST_NAME", fields: [["key_", "מספר משבצת"], ["grazing_patterns", "דפוס רעייה"], ["contract_type", "סוג חוזה"],
      ["DUNAM", "דונם", "n"], ["GUSH_NAME", "גוש יערני"], ["EZOR_NAME", "אזור"], ["MERHAV_NAME", "מרחב"]] },
  { id: "hk", g: "agri", name: "הכשרות קרקע חקלאיות", url: AGOL + "KKLHachsharotKarkaOpenDataView/FeatureServer/0",
    tz: 9, minz: 9, kind: "fill", color: "#8e24aa", op: 0.35,
    title: "Settlement", fields: [["Date", "תאריך ביצוע", "d"], ["Bitzua", "אופן הביצוע"], ["Area_Dnms", "דונם", "n"],
      ["District", "מועצה"], ["Merchav", "מרחב"]] },
  { id: "yr", g: "agri", name: 'יערות בניהול קק"ל', url: AGOL + "yaar_VIEW_OD/FeatureServer/0", oid: "FID",
    tz: 8, minz: 7, kind: "fill", thin: 768, color: "#2e7d32", op: 0.25,
    title: "FOR_Name", fields: [["FOR_Num", "מספר יער"], ["Gush_Name", "גוש יערני"], ["District_N", 'אזור קק"ל'],
      ["Region_Nam", "מרחב"], ["Shape__Area", "שטח בדונם", "a"]] },
  { id: "em", g: "agri", name: "יחידות ממשק אקולוגי", url: AGOL + "Yehidot_Mimshak/FeatureServer/0",
    tz: 9, minz: 9, kind: "fill", color: match("PrimaryLandUseDesignation", coded(ECO), "#e0e0e0"), op: 0.4, legend: named(ECO),
    title: "PrimaryLandUseDesignation", fields: [["ManagementUnit", "מספר יחידה"], ["SecondaryLandUseDesignation", "ייעוד משני"],
      ["Description", "תיאור וערכים ייחודיים"], ["VegUnit_VegForm", "תצורת צומח היום"], ["VegUnitCover", "כיסוי צמרות"],
      ["PrimaryLayer_AgeGroup", "קבוצת גיל"], ["ForestHealth", "בריאות היער"], ["DesiredVegForm", "תצורת צומח רצויה"],
      ["Management", "פעולות ממשק"], ["Thinning", "מטרת דילול"], ["GrazingPurpose", "רעייה"],
      ["InvasiveManag", "מינים פולשים"], ["Area", "שטח בדונם", "n"]] },
  { id: "st", g: "agri", name: "עומדי יער: תצורת צומח", url: AGOL + "SeMY_Stands__TTTSIBURI/FeatureServer/0",
    tz: 13, minz: 13, kind: "fill", color: match("ForestVegForm", coded(STANDS), "#e0e0e0"), op: 0.45, legend: named(STANDS),
    title: "forest_name", fields: [["ForestVegForm", "תצורת צומח"], ["totalCanopyCover", "כיסוי צמרות"],
      ["primary_layerDesc", "שכבה ראשית"], ["secondary_layerDesc", "שכבה משנית"], ["GroundLevelFloorVegForm", "קומת הקרקע"],
      ["START_YEAR", "שנת הקמה", "y"], ["Date", "סקר אחרון", "d"], ["Dunam", "דונם", "n"], ["HELKA", "חלקה"], ["STAND_NO", "עומד"],
      ["forest_gush_name", "גוש יערני"]] },
  { id: "fs", g: "agri", name: "שטחי שריפות ביערות", url: AGOL + "FireScarsPublicView/FeatureServer/0",
    tz: 10, minz: 9, kind: "fill",
    color: ["case", ["<", YEAR, 2000], "#9e9e9e",
      ["interpolate", ["linear"], YEAR, 2000, FIRE_RAMP[0], 2010, FIRE_RAMP[1], 2020, FIRE_RAMP[2], 2026, FIRE_RAMP[3]]],
    op: 0.55, ramp: FIRE_RAMP, ends: ["2000", "היום"], note: "אפור: שריפות לפני 2000.",
    title: null, fields: [["FireDate", "תאריך השריפה", "d"], ["FireType", "אופי השריפה"], ["FireAreaDunam", "שטח בדונם", "n"],
      ["FireMappingDate", "תאריך המיפוי", "d"]] },
  { id: "ft", g: "agri", name: "מגדלי תצפית אש", url: KRGM + "allLayersForAgol_b/FeatureServer/37", tz: 6, minz: 6,
    kind: "point", color: "#d84315",
    title: "TowerName", fields: [["TowerMaterial", "סוג המגדל"], ["TowerElevationAboveGround", "גובה מעל הקרקע (מ')", "n"],
      ["TowerElevationAboveSeaLevel", "גובה מעל הים (מ')", "n"]] },
  { id: "wp", g: "water", name: "בריכות חורף", url: AGOL + "Winter_Pools/FeatureServer/0", tz: 9, minz: 9,
    kind: "fill", color: match("סוג", coded(POOLS), "#90a4ae"), op: 0.4, legend: named(POOLS),
    title: "שם", fields: [["סוג", "סוג"], ["אזור", "אזור"], ["מרחב", "מרחב"], ["הערות", "הערות"]] },
  { id: "wr", g: "water", name: 'מאגרי מים של קק"ל', url: AGOL + "WaterReservoirsOpenDataView/FeatureServer/0", tz: 9, minz: 8,
    kind: "fill", color: match("PrType", coded(WATER), "#1e88e5"), op: 0.5, legend: named(WATER),
    title: "ProjectName", fields: [["PrType", "סוג"], ["Area_Dunam", "דונם", "n"], ["Merchav", "מרחב"], ["Date", "תאריך", "d"]] },
  { id: "bk", g: "hike", name: "תכנית אב לשבילי אופניים", url: AGOL + "TochnitAv/FeatureServer/9", oid: "OBJECTID_1",
    tz: 9, minz: 8, kind: "line", color: match("SHVIL_TYPE", coded(BIKE), "#8d6e63"), legend: named(BIKE),
    dashed: ["==", ["get", "STATUS"], "מתוכנן"], note: "קו מלא: קיים. קו מקווקו: מתוכנן.",
    title: "SHVIL_NAME", fields: [["SHVIL_TYPE", "סוג"], ["STATUS", "סטטוס"], ["NAGISH", "נגישות לבעלי מוגבלויות"],
      ["ACHRAYUT", "אחריות ניהול"], ["EXECUTION", "תאריך ביצוע"], ["Shape__Length", "אורך (מ')", "n"], ["NOTES", "הערות"]] },
  { id: "lk", g: "hike", name: "מצפורי נוף", url: AGOL + "LookoutPoints/FeatureServer/0", oid: "FID", where: "display=1",
    tz: 6, minz: 6, kind: "point", color: "#6a1b9a",
    title: "name", fields: [["location_name", "מקום"], ["summary", "תקציר"], ["LandingPageURL", 'באתר קק"ל', "u"]] },
  { id: "bw", g: "hike", name: "אתרי צפרות ביערות", url: AGOL + "Bird_watching_OD/FeatureServer/15", tz: 6, minz: 6,
    kind: "point", color: "#0277bd", title: "Name", fields: [] },
  { id: "rs", g: "sci", name: 'מחקרים בתמיכת קק"ל', url: AGOL + "מחקרים_בתמיכת_קקל_-_עותק_לאתר_הפתוח/FeatureServer/4",
    tz: 6, minz: 6, kind: "point", color: "#5d4037",
    title: "ResearchName", fields: [["ResearchCategory", "תחום"], ["ResearchSubDomain", "תת תחום"], ["Institution", "מוסד"],
      ["ResearchStatus", "סטטוס"], ["ResearchStartYear", "שנת התחלה", "y"], ["ResearchEndYear", "שנת סיום", "y"],
      ["BriefExplanation", "הסבר קצר"], ["LocationName1", "מיקום"], ["Keywords", "מילות מפתח"],
      ["DocumentLink1", 'דו"ח מסכם', "u"], ["ArticleLink_1", "מאמר", "u"], ["DataDownloadLink", "נתונים", "u"]] },
];
const BY_ID = Object.fromEntries(LAYERS.map((l) => [l.id, l]));
const GROUPS = [...new Set(LAYERS.map((l) => l.g))];

let map = null;
const on = new Set();
const cells = new Map();   // "id/z/x/y" -> Feature[] (LRU)
const pending = new Set(); // cell keys queued or in flight
const queue = [];
const domains = {};        // id -> { field: { code: name } }
let inflight = 0, pauseUntil = 0, backoff = 0, pumpT = 0, failed = 0;

// ---------- cells ----------
const lng2x = (lng, z) => Math.floor((lng + 180) / 360 * 2 ** z);
const lat2y = (lat, z) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); };
const x2lng = (x, z) => x / 2 ** z * 360 - 180;
const y2lat = (y, z) => { const n = Math.PI - 2 * Math.PI * y / 2 ** z; return 180 / Math.PI * Math.atan(Math.sinh(n)); };
function wanted(L) {
  if (map.getZoom() < L.minz) return [];
  const b = map.getBounds(), z = L.tz;
  // in a tilted view the bounds reach the horizon: keep the cells nearest the centre
  const x0 = lng2x(Math.max(b.getWest(), 33.5), z), x1 = lng2x(Math.min(b.getEast(), 36.5), z);
  const y0 = lat2y(Math.min(b.getNorth(), 33.6), z), y1 = lat2y(Math.max(b.getSouth(), 29.3), z);
  const c = map.getCenter(), cx = (c.lng + 180) / 360 * 2 ** z, cy = lat2y(c.lat, z) + 0.5;
  const out = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([x, y, (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2]);
  return out.sort((a, b) => a[2] - b[2]).slice(0, MAX_CELLS).map(([x, y]) => `${L.id}/${z}/${x}/${y}`);
}
function cellUrl(L, z, x, y, offset) {
  const w = x2lng(x, z), e = x2lng(x + 1, z), n = y2lat(y, z), s = y2lat(y + 1, z);
  const oid = L.oid || "OBJECTID";
  const p = new URLSearchParams({
    where: L.where || "1=1", geometry: `${w},${s},${e},${n}`, geometryType: "esriGeometryEnvelope", inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    outFields: [...new Set([oid, L.title, ...L.fields.map((f) => f[0]), ...(L.dashed ? ["STATUS"] : [])].filter(Boolean))].join(","),
    outSR: "4326", f: "geojson", orderByFields: oid, resultOffset: String(offset),
  });
  if (L.kind !== "point") { p.set("maxAllowableOffset", String((e - w) / (L.thin || 2048))); p.set("geometryPrecision", "6"); }
  return `${encodeURI(L.url)}/query?${p}`;
}
async function fetchCell(key) {
  const [id, z, x, y] = key.split("/"), L = BY_ID[id];
  const feats = [];
  for (let page = 0, offset = 0; page < MAX_PAGES; page++) {
    // no cookies either way: KKL's own server sets tracking cookies on every answer
    const r = await fetch(cellUrl(L, +z, +x, +y, offset), { credentials: "omit", referrerPolicy: "strict-origin" });
    if (r.status === 429 || r.status >= 500) {
      if (Date.now() >= pauseUntil) {
        const ra = +r.headers.get("Retry-After");
        backoff = Math.min(300, Math.max(backoff * 2 || 5, ra || 0));
        pauseUntil = Date.now() + backoff * 1000;
      }
      throw new Error("kkl " + r.status);
    }
    if (!r.ok) throw new Error("kkl " + r.status);
    const j = await r.json();
    if (j.error) throw new Error("kkl " + (j.error.message || j.error.code));
    backoff = 0;
    feats.push(...(j.features || []));
    if (!(j.properties && j.properties.exceededTransferLimit) || !(j.features || []).length) break;
    offset += j.features.length;
  }
  return feats;
}
// coded values (forest types, cover classes, contract types...) as the service names them
function loadDomains(L) {
  if (domains[L.id]) return;
  domains[L.id] = {};
  fetch(`${encodeURI(L.url)}?f=json`, { credentials: "omit", referrerPolicy: "strict-origin" })
    .then((r) => r.ok ? r.json() : null).then((j) => {
      for (const f of (j && j.fields) || []) {
        const cv = f.domain && f.domain.codedValues;
        if (cv) domains[L.id][f.name] = Object.fromEntries(cv.map((c) => [String(c.code), c.name]));
      }
    }).catch(() => { delete domains[L.id]; });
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
  const order = [...current];
  queue.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  pump();
  status();
}

// ---------- map layers ----------
const src = (id) => "x-kkl-" + id;
export const layerIds = (id) => {
  const k = BY_ID[id].kind;
  return k === "point" ? [src(id) + "-pt"] : k === "line" ? [src(id) + "-line", src(id) + "-dash"] : [src(id) + "-fill", src(id) + "-line"];
};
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
function firstSymbol() {
  for (const l of map.getStyle().layers) if (l.type === "symbol") return l.id;
  return undefined;
}
// the layer just above where layer `id` goes: the next one of ours that is on, else the labels
// (points go on top of everything, like the other point layers)
function above(id) {
  if (BY_ID[id].kind === "point") return undefined;
  for (const l of LAYERS.slice(LAYERS.indexOf(BY_ID[id]) + 1)) {
    if (l.kind === "point") continue;
    const ids = layerIds(l.id).filter((x) => map.getLayer(x));
    if (ids.length) return ids[0];
  }
  return firstSymbol();
}
function add(id) {
  const L = BY_ID[id];
  remove(id);
  loadDomains(L);
  map.addSource(src(id), { type: "geojson", data: { type: "FeatureCollection", features: [] }, attribution: CREDIT });
  const before = above(id);
  if (L.kind === "point") {
    map.addLayer({ id: src(id) + "-pt", type: "circle", source: src(id), minzoom: L.minz,
      paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, 3.5, 14, 7], "circle-color": L.color,
               "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 } }, before);
  } else if (L.kind === "line") {
    const width = ["interpolate", ["linear"], ["zoom"], 8, 1.2, 14, 3.2];
    const solid = L.dashed ? ["!", L.dashed] : true;
    map.addLayer({ id: src(id) + "-line", type: "line", source: src(id), minzoom: L.minz, filter: solid,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": L.color, "line-width": width, "line-opacity": 0.9 } }, before);
    map.addLayer({ id: src(id) + "-dash", type: "line", source: src(id), minzoom: L.minz, filter: L.dashed || false,
      layout: { "line-join": "round" },
      paint: { "line-color": L.color, "line-width": width, "line-opacity": 0.9, "line-dasharray": [2, 1.5] } }, before);
  } else {
    map.addLayer({ id: src(id) + "-fill", type: "fill", source: src(id), minzoom: L.minz,
      paint: { "fill-color": L.color, "fill-opacity": L.op } }, before);
    map.addLayer({ id: src(id) + "-line", type: "line", source: src(id), minzoom: L.minz,
      paint: { "line-color": L.color,
               "line-width": L.kind === "outline" ? 1.6 : ["interpolate", ["linear"], ["zoom"], 9, 0.4, 15, 1.2],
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
  for (const g of GROUPS) {
    const el = $("kkl-zoom-" + g);
    if (!el) continue;
    const mine = [...on].filter((id) => BY_ID[id].g === g);
    const low = mine.filter((id) => z < BY_ID[id].minz);
    const msg = [];
    if (low.length) msg.push(low.map((id) => `${BY_ID[id].name}: מזום ${BY_ID[id].minz}`).join(". ") + ". קרבו את המפה.");
    if (mine.some((id) => [...pending].some((k) => k.startsWith(id + "/")))) msg.push('טוען מאתר קק"ל...');
    else if (failed && mine.length) msg.push('חלק מהשכבה לא נטען. השירות של קק"ל לא זמין כרגע, נסו שוב מאוחר יותר.');
    el.hidden = !msg.length;
    el.textContent = msg.join(" ");
  }
}
function panel() {
  for (const L of LAYERS) {
    $("kkl-" + L.id).checked = on.has(L.id);
    const opts = $("kkl-" + L.id + "-opts");
    if (opts) opts.hidden = !on.has(L.id);
  }
  status();
}
function legends() {
  for (const L of LAYERS) {
    const box = $("kkl-" + L.id + "-legend");
    if (!box) continue;
    let h = "";
    if (L.legend) h = `<div class="sat-classes">${L.legend.map(([n, c]) => `<span><i style="background:${c}"></i>${n}</span>`).join("")}</div>`;
    else if (L.ramp) h = `<div class="sat-ramp"><i style="background:linear-gradient(to left,${L.ramp.join(",")})"></i><span>${L.ends[0]}</span><span>${L.ends[1]}</span></div>`;
    if (L.note) h += `<p class="fine">${L.note}</p>`;
    box.innerHTML = h;
  }
}
function set(id, yes) {
  if (yes) { on.add(id); add(id); } else { on.delete(id); remove(id); }
  refresh(); panel();
}

// ---------- the click card (inside the explore panel, under the point's card) ----------
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function val(L, k, v, kind) {
  const dm = domains[L.id] && domains[L.id][k];
  if (dm && dm[String(v)] != null) return esc(dm[String(v)]);
  if (kind === "d") { const d = new Date(Number.isFinite(+v) ? +v : String(v)); return esc(Number.isNaN(+d) ? String(v) : d.toLocaleDateString("he-IL")); }
  if (kind === "y") return +v > 0 ? esc(v) : "";
  if (kind === "a" && Number.isFinite(+v)) return (+v / 1000).toLocaleString("he-IL", { maximumFractionDigits: 0 });
  if (kind === "n" && Number.isFinite(+v)) return (+v).toLocaleString("he-IL", { maximumFractionDigits: 1 });
  if (kind === "u") return /^https:\/\/[^\s"<>]+$/i.test(String(v).trim())
    ? `<a href="${esc(String(v).trim())}" target="_blank" rel="noopener noreferrer">פתיחה ↗</a>` : "";
  return esc(v);
}
export function onMapClick(e) {
  const ids = [...on].flatMap(layerIds).filter((x) => map.getLayer(x));
  if (!ids.length) { hide(); return false; }
  const pad = 5;
  const fs = map.queryRenderedFeatures([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]], { layers: ids });
  const per = new Map();
  for (const f of fs) {
    const id = f.layer.id.replace(/^x-kkl-/, "").replace(/-(fill|line|dash|pt)$/, "");
    if (!per.has(id)) per.set(id, new Map());
    if (!per.get(id).has(f.id)) per.get(id).set(f.id, f);
  }
  // points first, then the rest top to bottom, as drawn
  const order = [...LAYERS.filter((L) => L.kind === "point"), ...LAYERS.filter((L) => L.kind !== "point").reverse()];
  const secs = order.filter((L) => per.has(L.id)).map((L) => {
    const feats = [...per.get(L.id).values()].slice(0, 2);
    const c = feats[0].layer.paint && (feats[0].layer.paint["fill-color"] || feats[0].layer.paint["circle-color"] || feats[0].layer.paint["line-color"]);
    const sw = typeof L.color === "string" ? L.color
      : c && typeof c.r === "number" ? `rgb(${Math.round(c.r * 255 / (c.a || 1))},${Math.round(c.g * 255 / (c.a || 1))},${Math.round(c.b * 255 / (c.a || 1))})` : "#607d8b";
    return `<section class="ov-sec"><b class="ov-h"><i class="ov-sw" style="background:${sw}"></i>${esc(L.name)}</b>` + feats.map((f) => {
      const p = f.properties;
      const head = L.title && p[L.title] != null && String(p[L.title]).trim() ? `<b>${val(L, L.title, p[L.title])}</b>` : "";
      const rows = L.fields.filter(([k]) => p[k] != null && String(p[k]).trim() !== "")
        .map(([k, lab, kind]) => [lab, val(L, k, p[k], kind)]).filter(([, v]) => v !== "")
        .map(([lab, v]) => `<dt>${esc(lab)}</dt><dd>${v}</dd>`).join("");
      return head + (rows ? `<dl>${rows}</dl>` : "");
    }).join('<hr class="ov-sep">') + "</section>";
  });
  if (!secs.length) { hide(); return false; }
  $("kkl-card-body").innerHTML = `<div dir="rtl">${secs.join("")}<p class="fine">מקור: ${CREDIT}. קק"ל מעדכנת את המידע מעת לעת. המידע אינו מהווה אסמכתא לצורכי רישום, לצורך מקצועי או לכל צורך אחר, וקק"ל לא נושאת באחריות לשימוש בו.</p></div>`;
  $("kkl-card").hidden = false;
  return true;
}
export function hide() { const c = $("kkl-card"); if (c) c.hidden = true; }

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
  for (const L of LAYERS) $("kkl-" + L.id).onchange = (e) => { set(L.id, e.target.checked); touch(); };
  $("kkl-card-x").onclick = hide;
  map.on("moveend", () => on.size && refresh());
  panel();
}
export { LAYERS };
