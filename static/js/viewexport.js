// "הורדת מה שמוצג": the layers that are on now, only what lies in the rectangle of the map in sight, as files (docs/download-view.md).
// Loaded when its pane is first opened (main.js). Everything is cut and written in the browser: layers the browser already
// holds come from memory, the others are asked for once each through their own module, with its pauses and back-off.
// A flat map with north up only (Guy, 2026-12-30), so that the rectangle is one. Never in an embed.
// Limits and what may be copied: viewrules.js. A layer describe() does not know stays out and is named.
import { $, call } from "./util.js";
import { CRS } from "./crs.js";
import * as C from "./viewcut.js";
import { contours, writeDXF } from "./meshexport.js";
import { featuresOf, NOTE } from "./bldexport.js";
import { sourceText, hand, noPlan } from "./bldall.js";
import { decodeLines, decodePolygons } from "./mvt.js";
import { shown } from "./layerpanel.js";
import { MAX_KM2, CONTOUR_KM2, CELL, MODELS, MAX_MODELS, MOAG_KM2, MOAG_REST, TILE_KM2, MAX_TILES, PRICE_KM2, HEIGHTS, TRAILS, BIKE, BUILDINGS, PICTURE, ODBL, OSM, GOV, NOT_IN, NO_KKL, NO_NOTAM, overPolicy, pluginPolicy } from "./viewrules.js";
import * as bldmodels from "./bldmodels.js";
import * as overlayers from "./overlayers.js";
import * as moag from "./moag.js";
import * as plugins from "./plugins.js";
import * as aviation from "./aviation.js";
import * as trails from "./trails.js";
import * as welfare from "./welfare.js";
import * as lightrail from "./lightrail.js";
import * as airq from "./airq.js";
import * as weather from "./weather.js";
import * as crime from "./crime.js";
import * as tunnels from "./tunnels.js";
import * as bridges from "./bridges.js";
import * as realestate from "./realestate.js";
import * as buildings from "./buildings.js";
import * as filelayers from "./filelayers.js";

// ---------- the layers: { key, name, no } or { key, name, slug, lim, credit, licence, notes, run(box, { signal, progress }) } ----------
const REST = "קווים ושטחים נחתכו בגבול המלבן (cut: true), ונקודות נכללו רק אם הן בתוכו.";
const TILE_NOTE = "הצורות מאריחי המפה, מעוגלות לחצי מטר בערך";
const FROM_TILES = "הצורות נלקחו מאריחי המפה ולא מהמקור: הן מעוגלות לחצי מטר בערך, וחלקים של אותו פריט חוברו.";
let map = null, hooks = {};
const cutTo = (list, box) => ({ features: C.cutFeatures(list, box) });
// an area with a figure that is true of all of it (cases in a town, homes in a statistical area) stays whole
const WHOLE = "כל שטח שנוגע במלבן נכלל שלם, כי הנתון שלו הוא על כולו. נקודות נכללו רק אם הן בתוך המלבן.";
const wholeIn = (list, box) => ({ features: list.filter((f) => C.cutFeatures([f], box).length) });
const held = (get, slug, more) => ({ slug, lim: {}, ...more, run: async (box) => { const d = get(); if (!d) throw new Error("השכבה עוד לא נטענה"); return { ...(more.how ? wholeIn : cutTo)(d.features, box), credit: d.credit }; } });

function describe(l) {
  const key = l.key, name = [...new Set(l.name.split(/\s*\u2014\s*/))].join(", "), base = { key, name };
  if (NOT_IN[key]) return { ...base, no: NOT_IN[key] };
  if (/^sat-/.test(key)) return { ...base, no: PICTURE };
  if (/^kkl-/.test(key)) return { ...base, no: NO_KKL };
  if (key === "l-contours") return { ...base, ...contourLayer() };
  if (key === "ly-bm") return { ...base, ...modelLayer() };
  if (key === "ly-mt") { const t = trails.forCut(); return { ...base, slug: "marked-trails", lim: TRAILS, credit: OSM, licence: ODBL, partly: TILE_NOTE, notes: [FROM_TILES], run: tileRun({ template: async () => t.url, z: t.z, read: (b, x, y) => decodeLines(b, [t.layer], t.z, x, y), ...t }) }; }
  if (key === "ly-tun") return { ...base, ...held(tunnels.forCut, "tunnels", { licence: ODBL, notes: ["הגובה של כל נקודה הוא הערכה של האתר: קו ישר בין הקרקע בשני הפתחים, וברכבת קו אחד לאורך המסילה כולה. הוא לא נמדד ולא נלקח מתוכנית.", "מנהרות שאין להן הערכה סבירה לא נכללו."] }) };
  if (key === "ly-brg") return { ...base, ...held(bridges.forCut, "bridges", { licence: ODBL, notes: ["הגובה של כל נקודה הוא הערכה של האתר, לפי הקרקע, הכבישים שממשיכים מהגשר ומה שעובר מתחתיו. הוא לא נמדד ולא נלקח מתוכנית.", "נכללים רק גשרים שעוברים מעל ואדי או מדרון. לגשרים במחלפים ובמישור אין הערכת גובה."] }) };
  if (key === "l-bike") return { ...base, slug: "bike-paths", lim: BIKE, credit: OSM, licence: ODBL, partly: TILE_NOTE, notes: [FROM_TILES],
    run: tileRun({ template: osmTiles, z: 14, read: (b, x, y) => decodeLines(b, ["transportation"], 14, x, y), seen: (p) => p.subclass === "cycleway" || p.bicycle === "designated", same: JSON.stringify, fields: (p) => p }) };
  if (key === "l-buildings") return { ...base, slug: "osm-buildings", lim: BUILDINGS, credit: OSM, licence: ODBL, partly: TILE_NOTE, notes: [FROM_TILES, "render_height הוא הגובה במטרים. 5 הוא ערך ברירת מחדל לבניין שגובהו לא ידוע."],
    run: async (box, o) => cutTo(await osmBuildings(box, o), box) };
  if (key === "l-weather") return { ...base, name: "מזג אוויר עכשיו (תחנות רשמיות)", ...held(weather.forCut, "weather-stations", { credit: "השירות המטאורולוגי; משרד החקלאות וביטחון המזון", licence: GOV, notes: ["מדידות של הרגע שבו הקובץ ירד. תחנות ביתיות (Netatmo) לא נכללות: התנאים שלהן אינם מתירים העתקה."] }), partly: "בלי התחנות הביתיות (Netatmo)" };
  if (key === "ly-lrt") return { ...base, ...held(lightrail.forCut, "light-rail", { licence: ODBL, notes: ["רק הקווים והתחנות שעוברים את הסינון שנבחר במפה.", "קווים שחולקים מסילה מופיעים כל אחד לעצמו, על אותו תוואי.", "ירושלים: עיריית ירושלים. גוש דן: משרד התחבורה. המנהרות, וחלק מהתוואי של הקו הסגול: OpenStreetMap."] }) };
  if (key === "ly-aq") return { ...base, ...held(airq.forCut, "air-quality", { licence: GOV, notes: ["מדידות של הרגע שבו הקובץ ירד."] }) };
  if (key === "ly-wf") return { ...base, ...held(welfare.forCut, "welfare-frames", { licence: GOV, notes: ["רק המסגרות שעוברות את הסינון שנבחר במפה."] }) };
  if (key === "ly-cr") return { ...base, ...held(crime.forCut, "police-cases", { licence: GOV, how: WHOLE, notes: ["תיק נספר פעם אחת. ערך חסר: לא פורסם נתון, וזה לא אפס."] }) };
  if (key === "ly-re") return { ...base, ...priceLayer() };
  if (key === "ly-bld") return { ...base, ...heightLayer() };
  if (key === "avn-nt") return { ...base, no: NO_NOTAM };
  if (/^avn-/.test(key)) return { ...base, ...flightLayer(key.slice(4)) };
  if (/^moag-/.test(key)) { const id = key.slice(5); return { ...base, slug: "moag-" + id, lim: { km2: MOAG_KM2[id] || MOAG_REST }, credit: moag.CREDIT, licence: GOV, notes: ["הנתונים מהשירות של המשרד, בלי הפישוט של המפה.", "אינו מהווה אסמכתא לכל עניין."],
    run: async (box, { signal, progress }) => { progress(0.2); const r = await moag.features(id, box, { signal }); return { ...cutTo(r.features, box), more: r.more }; } }; }
  if (/^fl-/.test(key)) return { ...base, ...held(() => filelayers.forCut(key.slice(3)), "my-layer", { credit: "שכבה מקובץ שלכם", notes: ["נחתך בדפדפן שלכם, מתוך הקובץ שפתחתם."] }) };
  if (/^pl-/.test(key)) return { ...base, ...pluginLayer(key.slice(3)) };
  if (/^ov:/.test(key)) return { ...base, ...overLayer(key) };
  return { ...base, no: "ההורדה עוד לא מכירה את השכבה הזאת." };
}

function contourLayer() {
  const step = C.intervalAt(hooks.contours, Math.min(15, map.getZoom()));
  if (!step) return { no: "קווי הגובה מופיעים מזום 9. קרבו את המפה." };
  const [every] = step, cell = CELL[every] || 40;
  return { slug: `contours-${every}m`, lim: { km2: CONTOUR_KM2[every] || MAX_KM2 }, partly: `קו כל ${every} מ', כמו במפה עכשיו`, dxf: true,
    credit: "המרכז למיפוי ישראל, קווי גובה; עיבוד: מפה לעם", licence: GOV,
    notes: [`ele הוא הגובה במטרים מעל פני הים. קו כל ${every} מ', index מסמן קו מודגש.`, "הקווים צוירו מחדש ממודל הגבהים (רשת של 10 מ'), ולכן אינם זהים בדיוק לקווי המקור."],
    how: "הקווים נחתכו בגבול המלבן.",
    async run(box, { signal, progress }) {
      const { g, ll } = C.contourGrid(box, cell), z = await call("elevationsFlat", { ll, z: cell > 30 ? Math.min(11, hooks.maxzoom) : cell > 8 ? Math.min(12, hooks.maxzoom) : hooks.maxzoom }, (f) => progress(0.7 * f));
      signal.throwIfAborted();
      const features = C.contourFeatures(contours(g, z, every), box, step);
      return { features, unit: "קווים", files: $("cut-dxf").checked && features.length ? [{ ext: "dxf", type: "application/dxf", parts: contourDxf(features, box, step) }] : [] };
    } };
}
/** The same lines in the Israeli grid, for CAD software: layers CONTOURS and CONTOURS_INDEX, the height as the line's elevation. */
function contourDxf(features, box, [every, index]) {
  const itm = ([x, y]) => CRS.itm.fwd(x, y), lines = features.map((f) => ({ level: f.properties.ele, closed: false, pts: f.geometry.coordinates.map(itm) }));
  const ring = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map(itm), hs = lines.map((l) => l.level);
  const lo = hs.reduce((a, b) => Math.min(a, b)), hi = hs.reduce((a, b) => Math.max(a, b));
  return writeDXF({ verts: ring.flatMap(([x, y], i) => [x, y, i ? hi : lo]), tris: [] }, { lines, interval: every, indexEvery: index / every, boundary: ring, info: [
    "omap.org.il contour lines, every " + every + " m", "CRS: Israeli TM Grid (EPSG:2039), units: metres, heights above mean sea level",
    "Source: Survey of Israel contour lines, redrawn from a 10 m height model", "Rectangle W S E N (WGS84): " + box.map((v) => v.toFixed(6)).join(" "), "Created: " + today()] });
}
function modelLayer() {
  return { slug: "building-models", lim: MODELS, licence: "מידע סטטוטורי מתוכניות היתר. חובה לציין את המקור שרשום בכל בניין.", credit: "תוכניות היתר מהארכיונים ההנדסיים, עיבוד: מפה לעם",
    how: "כל בניין שנוגע במלבן נכלל שלם, גם אם חלקו מחוץ לו.", notes: [NOTE, "כל קומה היא שטח, עם גובה התחתית והראש מ-0.00 (base_m, top_m) ומעל פני הים (base_asl_m, top_asl_m).", "התמונות שעל הגגות והקירות לא נכללות."],
    check(box) { const n = bldmodels.countIn(box); return n > MAX_MODELS ? `יש כאן כ-${C.num(n)} מודלים, ואפשר להוריד עד ${MAX_MODELS} בבת אחת. קרבו את המפה.` : ""; },
    async run(box, o) {
      const ms = await bldmodels.inBox(box, o), bare = ms.filter(noPlan).length;
      return { features: featuresOf(ms, sourceText), count: ms.length, unit: ms.length === 1 ? "בניין" : "בניינים",
        notes: bare ? [`שימו לב: ${bare} מהמודלים אינם לפי תוכנית בנייה, והגובה שלהם משוער. זה כתוב בשדה source של כל אחד מהם.`] : [] };
    } };
}
function priceLayer() {
  const p = realestate.forCut();
  return { slug: `home-prices-${p.level}`, lim: { km2: PRICE_KM2[p.level], minz: p.min }, partly: `${p.name}, ${p.kind}, ${p.years === 1 ? "שנה אחרונה" : p.years + " שנים אחרונות"}`, how: WHOLE, licence: GOV,
    credit: "רשות המסים, מאגר עסקאות הנדל\"ן; גבולות: המרכז למיפוי ישראל והלמ\"ס; דרך גרסאות לעם, https://www.over.org.il",
    notes: [`${p.kind}, ${p.years} שנים.`, "המחיר הוא חציון למ\"ר, מנורמל לפי החלק שנמכר. כשיש מעט עסקאות הוא מלמד מעט."],
    async run(box, o) {
      const by = new Map();
      for (const list of await inTurn(C.tilesOf(box, p.z), ([x, y]) => p.tile(x, y, o.signal), o)) for (const f of list) by.set(f.properties.id, f);
      return wholeIn([...by.values()].map((f) => ({ type: "Feature", properties: p.fields(f.properties), geometry: f.geometry })), box);
    } };
}
function heightLayer() {
  return { slug: "building-heights", lim: HEIGHTS, partly: "גובה משוער לפי מספר הקומות", credit: `קווי הבניינים: ${OSM}; קומות: גזטיר הנכסים של רשות המסים, וחלקות של המרכז למיפוי ישראל, דרך גרסאות לעם; גובה הקרקע: מודל הגבהים של מפה לעם`, licence: ODBL,
    notes: [FROM_TILES, "גובה הבניין הוא הערכה ולא מדידה: מספר הקומות המרבי בחלקה כפול 3 מ', ועוד 1.5 מ'. בלי מספר קומות: הגובה ב-OpenStreetMap. ערך חסר: הגובה לא ידוע."],
    async run(box, { signal, progress }) {
      const list = (await osmBuildings(box, { signal, progress: (f) => progress(f * 0.4) })).filter((f) => C.cutFeatures([f], box).length);
      const up = await buildings.heightsOf(list.map((f) => ({ poly: f.geometry.coordinates, osmH: +f.properties.render_height || 0 })), C.tilesOf(box, 15), { signal, progress: (f) => progress(0.4 + f * 0.5) });
      return cutTo(list.map((f, i) => ({ ...f, properties: up[i] })), box);
    } };
}
function flightLayer(id) {
  const d = aviation.forCut(id);
  return { slug: "airspace-" + id, lim: {}, credit: d.credit, licence: GOV, notes: d.notes, partly: id === "lm" ? "לא תשובה לשאלה אם מותר לבנות" : "לא לניווט ולא לתכנון טיסה",
    async run(box) { const now = aviation.forCut(id); if (now.missing) throw new Error("חלק מהשכבה עוד לא נטען"); return cutTo(now.features, box); } };
}
function pluginLayer(id) {
  const d = plugins.forCut(id);
  if (!d || d.p.personal || d.p.dev || d.p.outside) return { no: "שכבה פרטית או מכתובת שהוספתם: המקור כבר אצלכם." };
  const p = d.p;
  if (p.data.type !== "geojson") return { no: PICTURE };
  const r = pluginPolicy(p);
  if (r.no) return { no: r.no };
  return { slug: id, lim: {}, credit: `${p.credit}${p.source ? `, ${p.source.url}` : ""}`, licence: r.licence, how: WHOLE,
    async run(box) { const q = plugins.forCut(id); if (!q.features) throw new Error("השכבה עוד לא נטענה"); return wholeIn(q.features.map((f) => ({ ...f, properties: q.fields(f.properties) })), box); } };
}
function overLayer(key) {
  const o = overlayers.forCut()[key];
  if (!o) return { no: "השכבה עוד לא נטענה." };
  const r = overPolicy(o);
  if (r.no) return { no: r.no };
  const more = { slug: o.tiles ? o.table.replace("ref_", "s-") : o.table.replace(/^append_/, "").replace(/(_[0-9a-f]{8}){1,2}$/, ""), licence: r.licence, credit: `${o.credit || o.info.title}, דרך גרסאות לעם (OVER), https://www.over.org.il` };
  if (o.tiles) return { ...more, lim: { km2: TILE_KM2, minz: Math.max(o.info.mz || 0, 12) }, partly: TILE_NOTE, notes: [FROM_TILES, "רשומות לפי גוש וחלקה, על גבולות החלקות."], run: overTiles(o) };
  return { ...more, lim: { minz: o.info.mz || 0 }, notes: ["הצורות והשדות מהמקור כפי שנשמרו ב-OVER, בלי הפישוט של המפה."],
    async run(box, { signal, progress }) {
      progress(0.2);
      const d = await overlayers.features(o.table, box, signal);
      return { ...cutTo(d.features.filter((f) => o.seen(f.properties || {})).map((f) => ({ ...f, properties: o.fields(f.properties || {}) })), box), more: d.more };
    } };
}

// ---------- layers that exist only as map tiles ----------
const osmTiles = async () => map.getSource("openmaptiles").tiles[0];
async function inTurn(list, each, { signal, progress }, at = 4) {
  const out = [];
  for (let i = 0; i < list.length; i += at) { signal.throwIfAborted(); out.push(...await Promise.all(list.slice(i, i + at).map(each))); progress(0.9 * Math.min(1, (i + at) / list.length)); }
  return out;
}
const tileRun = (spec) => async (box, o) => cutTo(await tileFeatures(spec, box, o), box);
async function tileFeatures({ template, z, read, seen, same, fields, apart }, box, o) {
  const url = await template();
  const tiles = await inTurn(C.tilesOf(box, z), async ([x, y]) => {
    const r = await fetch(url.replace("{z}", z).replace("{x}", x).replace("{y}", y), { signal: o.signal });
    if (!r.ok && r.status !== 404) throw new Error("האריחים לא נטענו (" + r.status + ")");
    return { x, y, feats: r.status === 200 ? read(await r.arrayBuffer(), x, y).filter((f) => seen(f.props)) : [] };
  }, o);
  let list = C.fromTiles(tiles, z, same);
  // the tiles put buildings of one height together: each is a feature of its own here
  if (apart) list = list.flatMap((f) => (f.geometry.type === "MultiPolygon" ? f.geometry.coordinates.map((c) => ({ ...f, geometry: { type: "Polygon", coordinates: c } })) : [f]));
  return list.map((f) => ({ type: "Feature", properties: fields(f.properties, f.id), geometry: f.geometry }));
}
const osmBuildings = (box, o) => tileFeatures({ template: osmTiles, z: 14, read: (b, x, y) => decodePolygons(b, ["building"], 14, x, y), seen: (p) => !p.hide_3d, same: JSON.stringify, fields: (p) => p, apart: true }, box, o);
const overTiles = (o) => async (box, ctx) => {
  // the finest tiles that do not need too many requests; areas are in them from polygon_z on
  const from = Math.max(o.info.polygon_z || 14, o.info.mz || 0);
  let z = Math.max(16, from);
  while (z > from && C.tilesOf(box, z).length > MAX_TILES) z--;
  let more = false;
  const tiles = await inTurn(C.tilesOf(box, z), async ([x, y]) => {
    const b = await overlayers.tile(o.table, z, x, y, ctx.signal);
    if (new TextDecoder("latin1").decode(b).includes("_over")) more = true;
    return { x, y, feats: [...decodePolygons(b, ["f"], z, x, y), ...decodeLines(b, ["f"], z, x, y)].filter((f) => o.seen(f.props)) };
  }, ctx, 3);
  return { ...cutTo(C.fromTiles(tiles, z, (p, id) => id ?? JSON.stringify(p)).map((f) => ({ ...f, properties: o.fields(f.properties) })), box), more };
};

// ---------- the rectangle ----------
const INSET = 10;                                // pixels: the whole frame is inside the free part of the map
const flat = () => !hooks.is3d() && map.getPitch() < 0.5, north = () => Math.abs(map.getBearing()) < 0.05;
function boxNow() {
  const a = hooks.free(), p = map.unproject([a.l + INSET, a.b - INSET]), q = map.unproject([a.r - INSET, a.t + INSET]);
  return [p.lng, p.lat, q.lng, q.lat].map((v) => +v.toFixed(6));
}
// The frame is fixed to the screen (an element over the map), so it fills the free part of it at every moment of a move or a
// zoom. Only while files are made it stays on their rectangle, wherever the map goes.
function frame() {
  const f = $("cut-frame"), on = openNow() && (job ? !!jobBox : flat() && north());
  f.hidden = !on;
  if (!on) return;
  let l, t, r, b;
  if (job) {
    const at = [[jobBox[0], jobBox[1]], [jobBox[2], jobBox[1]], [jobBox[2], jobBox[3]], [jobBox[0], jobBox[3]]].map((q) => map.project(q)), xs = at.map((q) => q.x), ys = at.map((q) => q.y);
    [l, t, r, b] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  } else { const a = hooks.free(); [l, t, r, b] = [a.l + INSET, a.t + INSET, a.r - INSET, a.b - INSET]; }
  Object.assign(f.style, { left: l + "px", top: t + "px", width: Math.max(0, r - l) + "px", height: Math.max(0, b - t) + "px" });
}
const sizeText = (at) => `השטח במסגרת: ${at.km2 < 0.1 ? C.num(Math.round(at.km2 * 1e6)) + ' מ"ר' : C.num(at.km2) + ' קמ"ר'} (${km(at.width)} על ${km(at.height)}).`;
let raf = 0;
function moving() {
  if (!openNow() || raf) return;
  raf = requestAnimationFrame(() => { raf = 0; frame(); if (!job && !$("cut-frame").hidden) $("cut-size").textContent = sizeText(C.sizeOf(boxNow())); });
}
/** The zoom at which a layer that is over its limit can be downloaded. */
const fitZoom = (it, at) => { const z = map.getZoom(), k = Math.min(it.lim.km2 || Infinity, MAX_KM2); return Math.max(z + (at.km2 > k ? Math.log2(at.km2 / k) / 2 + 0.05 : it.lim.minz > z ? 0 : 0.7), it.lim.minz || 0); };

// ---------- the pane ----------
const HTML = `
<div class="ph"><b>הורדת מה שמוצג במפה</b><button id="cut-close" class="x" aria-label="סגירה" title="סגירה"></button></div>
<p class="hint">השכבות שדלוקות עכשיו, רק מה שבתוך המסגרת הכתומה. המסגרת קבועה וממלאת את המסך: מזיזים את המפה שמתחתיה, ומתקרבים עד מבנה בודד.</p>
<div class="notice warn" id="cut-turn" hidden><span id="cut-turn-t"></span> <button type="button" class="btn" id="cut-turn-go"></button></div>
<div id="cut-body">
  <p id="cut-size"></p>
  <button type="button" class="btn quiet" id="cut-near" hidden>התקרבות עד הגודל המותר</button>
  <div id="cut-list"></div>
  <label class="chk" id="cut-dxf-row"><input type="checkbox" id="cut-dxf"> <span>קווי הגובה גם כ-DXF (לתוכנות שרטוט, ברשת ישראל)</span></label>
  <div class="actions"><button type="button" class="btn" id="cut-go">הורדה</button><button type="button" class="btn quiet" id="cut-stop" hidden>ביטול</button></div>
  <div class="progress" id="cut-prog" hidden><i></i></div>
  <p id="cut-st" role="status" aria-live="polite"></p>
</div>
<details id="cut-no" hidden><summary></summary><ul></ul></details>
<p class="fine">הקבצים הם GeoJSON (קואורדינטות WGS84), ונפתחים ב-<span dir="ltr">QGIS, ArcGIS</span> וגם כאן, ב"שכבה מקובץ". כמה שכבות יורדות יחד בקובץ zip. בכל קובץ רשומים המקור, התאריך והמלבן.</p>`;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const off = new Set();                           // keys the viewer unticked
let items = [], box = null, job = null, jobBox = null, lastHtml = "", timer = 0;
const openNow = () => !$("cut-pop").hidden;
const km = (m) => (m < 1000 ? Math.round(m) + " מ'" : C.num(m / 1000) + ' ק"מ');

function refresh() {
  if (!openNow() || job) return;
  const ok = flat() && north();
  let vast = "";
  $("cut-turn").hidden = ok; $("cut-body").hidden = !ok;
  if (!ok) {
    $("cut-turn-t").textContent = flat() ? "המפה מסובבת, ולכן השטח שבמסך אינו מלבן לפי צפון ודרום." : "ההורדה עובדת רק במפה שטוחה (2D): בתלת-ממד השטח שבמסך הוא טרפז ולא מלבן.";
    $("cut-turn-go").textContent = flat() ? "סיבוב לצפון" : "מעבר ל-2D";
  }
  box = ok ? boxNow() : null;
  frame();
  items = shown().map(describe);
  if (ok) {
    const at = { ...C.sizeOf(box), zoom: map.getZoom() };
    vast = C.overLimit({ km2: MAX_KM2 }, at);
    for (const it of items) if (!it.no) it.over = vast || C.overLimit(it.lim, at) || (it.check ? it.check(box) : "");
    $("cut-size").textContent = `${sizeText(at)}${vast ? ` זה גדול מדי: אפשר להוריד עד ${C.num(MAX_KM2)} קמ"ר בבת אחת. קרבו את המפה.` : ""}`;
    $("cut-near").hidden = !vast;
    $("cut-size").className = vast ? "notice warn" : "";
  }
  const yes = items.filter((i) => !i.no), no = items.filter((i) => i.no);
  const html = yes.map((i, n) => `<label class="chk cut-l${i.over ? " over" : ""}"><input type="checkbox" data-i="${n}"${i.over ? " disabled" : off.has(i.key) ? "" : " checked"}> <span>${esc(i.name)}${i.partly ? ` <small>${esc(i.partly)}</small>` : ""}${i.over && !vast ? `<small class="cut-over">${esc(i.over)}</small>` : ""}</span></label>${i.over && !vast ? `<button type="button" class="link cut-near" data-i="${n}">התקרבות עד שאפשר להוריד</button>` : ""}`).join("")
    || `<p class="hint">אין עכשיו שכבה דלוקה שאפשר להוריד. מדליקים שכבות בחלונית "שכבות".</p>`;
  if (html !== lastHtml) {
    $("cut-list").innerHTML = lastHtml = html;
    for (const c of $("cut-list").querySelectorAll("input")) c.onchange = () => { const k = yes[+c.dataset.i].key; c.checked ? off.delete(k) : off.add(k); ready(); };
  }
  for (const b of $("cut-list").querySelectorAll(".cut-near")) b.onclick = () => map.easeTo({ zoom: fitZoom(yes[+b.dataset.i], C.sizeOf(boxNow())), duration: 600 });
  $("cut-no").hidden = !no.length;
  $("cut-no").querySelector("summary").textContent = `מוצגות אבל לא יורדות (${no.length})`;
  $("cut-no").querySelector("ul").innerHTML = no.map((i) => `<li><b>${esc(i.name)}</b>: ${esc(i.no)}</li>`).join("");
  ready();
}
const chosen = () => items.filter((i) => !i.no && !i.over && !off.has(i.key));
function ready() {
  $("cut-dxf-row").hidden = !chosen().some((i) => i.dxf);
  $("cut-go").disabled = !chosen().length;
}
const soon = () => { clearTimeout(timer); timer = setTimeout(refresh, 120); };

// ---------- the job ----------
const today = () => new Date().toLocaleDateString("en-CA");
const why = (e) => (/paused|429|50\d/.test(e.message) ? "השרת של המקור עמוס כרגע, נסו שוב בעוד דקה" : /[א-ת]/.test(e.message) ? e.message : "המקור לא ענה, נסו שוב");
function say(text, bad) { $("cut-st").textContent = text; $("cut-st").className = bad ? "notice warn" : ""; }
async function run() {
  if (job) return;
  refresh();
  const list = chosen(), at = box;
  if (!list.length || !at) return;
  jobBox = at;
  const ctl = (job = new AbortController()), bar = $("cut-prog").firstElementChild, files = [], report = [], lost = [], empty = [], names = new Set(), date = today();
  $("cut-go").disabled = true; $("cut-stop").hidden = false; $("cut-prog").hidden = false; bar.style.width = "2%";
  for (const c of $("cut-list").querySelectorAll("input")) c.disabled = true;
  try {
    for (const [n, it] of list.entries()) {
      say(`מכין: ${it.name} (${n + 1} מתוך ${list.length})`);
      const progress = (f) => { bar.style.width = Math.max(2, (100 * (n + Math.min(1, f))) / list.length) + "%"; };
      let r;
      try { r = await Promise.race([it.run(at, { signal: ctl.signal, progress }), new Promise((_, no) => ctl.signal.addEventListener("abort", () => no(ctl.signal.reason), { once: true }))]); }
      catch (e) { ctl.signal.throwIfAborted(); console.warn(e); lost.push(`${it.name}: ${why(e)}`); continue; }
      ctl.signal.throwIfAborted();
      if (r.more) { lost.push(`${it.name}: יש כאן יותר פריטים ממה שהמקור נותן בבת אחת. קרבו את המפה`); continue; }
      if (!r.features.length) { empty.push(it.name); continue; }
      let slug = it.slug;
      for (let k = 2; names.has(slug); k++) slug = `${it.slug}-${k}`;
      names.add(slug);
      const how = it.how || REST, notes = [...(it.notes || []), ...(r.notes || [])], credit = r.credit || it.credit, many = r.count ?? r.features.length, count = many === 1 && (!r.unit || r.unit === "קווים") ? (r.unit ? "קו אחד" : "פריט אחד") : `${C.num(many)} ${r.unit || "פריטים"}`;
      files.push({ name: slug + ".geojson", type: "application/geo+json", parts: C.fileText({ name: it.name, credit, licence: it.licence, notes, how, features: r.features }, { box: at, date, page: location.origin }) });
      for (const f of r.files || []) files.push({ name: `${slug}.${f.ext}`, type: f.type, parts: f.parts });
      report.push([`${it.name} (${slug}.geojson${(r.files || []).map((f) => `, ${slug}.${f.ext}`).join("")}): ${count}`, "מקור: " + C.plain(credit), it.licence && "רישיון: " + it.licence, how, ...notes.map(C.plain)].filter(Boolean).join("\n"));
      it.done = count;
      await new Promise((go) => setTimeout(go));   // the bar and the cancel button stay alive
    }
    const missing = (empty.length ? ` אין פריטים במסגרת: ${empty.join(", ")}.` : "") + (lost.length ? ` לא ירדו: ${lost.join(". ")}.` : "");
    if (!files.length) { say(`לא נוצר קובץ.${missing}`, true); return; }
    let blob, name;
    if (files.length === 1) { blob = new Blob(files[0].parts, { type: files[0].type }); name = `omap-${files[0].name.replace(/(\.\w+)$/, `-${date}$1`)}`; } else {
      const left = items.filter((i) => i.no || i.over).map((i) => `${i.name}: ${i.no || i.over}`);
      const text = [`הורדה ממפה לעם, ${location.origin}`, `תאריך: ${date}`, `המלבן (WGS84): מערב ${at[0]}, דרום ${at[1]}, מזרח ${at[2]}, צפון ${at[3]}`, "", report.join("\n\n"), ...(empty.length ? ["", "אין פריטים בתוך המלבן: " + empty.join(", ")] : []), ...(lost.length ? ["", "לא ירדו:", ...lost] : []), ...(left.length ? ["", "הוצגו במפה ולא נכללו:", ...left] : [])].join("\n");
      say("אורז את הקבצים...");
      blob = new Blob(await C.zip([...files, { name: "readme-קראו-אותי.txt", parts: ["\ufeff" + text.replace(/\n/g, "\r\n")] }]), { type: "application/zip" });
      ctl.signal.throwIfAborted();
      name = `omap-view-${date}.zip`;
    }
    bar.style.width = "100%";
    const got = list.filter((i) => i.done);
    hand(blob, blob.type, name);
    say(`ירד: ${name}, ${blob.size < 1e6 ? Math.max(1, Math.round(blob.size / 1e3)) + " KB" : C.num(blob.size / 1e6) + " MB"}. ${got.length > 4 ? `${got.length} שכבות, והפירוט בקובץ readme שבתוכו` : got.map((i) => `${i.name}: ${i.done}`).join(", ")}.${missing}`, !!lost.length);
    window.__lastCut = { name, blob, box: at };    // for checks from the console
  } catch (e) {
    if (!ctl.signal.aborted) console.warn(e);
    say(ctl.signal.aborted ? "ההורדה בוטלה." : "ההורדה לא הצליחה. נסו שוב, או קרבו את המפה.", !ctl.signal.aborted);
  } finally {
    job = null; jobBox = null; lastHtml = "";
    $("cut-stop").hidden = true; $("cut-prog").hidden = true;
    refresh();
  }
}

// ---------- start ----------
/** hooks: { free() the part of the map no panel covers, is3d(), flat() to 2D, contours: the map's thresholds, maxzoom, closed() } */
export function init(m, h) {
  map = m; hooks = h;
  const pop = $("cut-pop");
  pop.innerHTML = HTML;
  const f = document.createElement("div");
  f.id = "cut-frame"; f.hidden = true;
  map.getContainer().appendChild(f);
  map.on("move", moving);
  map.on("zoomend", limitBack);
  $("cut-near").onclick = () => map.easeTo({ zoom: fitZoom({ lim: {} }, C.sizeOf(boxNow())), duration: 600 });
  $("cut-close").onclick = close;
  $("cut-turn-go").onclick = () => (flat() ? map.easeTo({ bearing: 0, duration: 500 }) : hooks.flat());
  $("cut-go").onclick = run;
  $("cut-stop").onclick = () => job && job.abort();
  $("cut-dxf").onchange = ready;
  for (const ev of ["moveend", "pitchend", "rotateend", "resize", "idle"]) map.on(ev, () => { if (openNow()) soon(); });
  // the panel's own size sets what is free (a phone's sheet pulled up or folded, another pane)
  new ResizeObserver(() => { if (openNow()) { moving(); soon(); } }).observe($("sheet"));
  $("sheet").addEventListener("transitionend", (e) => { if (openNow() && e.target === $("sheet")) soon(); });
}
// the map stops at zoom 18, some 380 by 260 m on a wide screen; here one goes on down to a single building
const CLOSEST = 22;
let mapMax = 0;                                  // the map's own limit
// closed (to turn a layer on, say), the map stays where it is: its limit comes back as the viewer zooms out
function limitBack() {
  if (!mapMax || openNow() || document.body.classList.contains("walking")) return;   // walk.js holds the limits while on the ground
  const z = map.getZoom();
  map.setMaxZoom(Math.max(mapMax, z));
  if (z <= mapMax) mapMax = 0;
}
export function open() {
  mapMax = mapMax || map.getMaxZoom();
  map.setMaxZoom(Math.max(mapMax, CLOSEST));
  say(""); lastHtml = ""; $("cut-pop").hidden = false; moving(); soon();
}
export function close() {
  if (job) job.abort();
  $("cut-pop").hidden = true; $("cut-frame").hidden = true;
  limitBack();
}
