// Airspace layers ("תעופה" in the layers panel), link key "avn": the 19 files of OVER's project "תעופה לעם"
// (https://www.over.org.il/projects/aviation), drawn from the Civil Aviation Authority's domestic AIP,
// and four files of building and noise limits around Herzliya and Ben Gurion from the Planning Administration's plans.
//
// Read from OVER each time a layer is first turned on, so a new edition arrives by itself; our server holds no copy. The
// browser keeps the last good answer of each file (Cache Storage): it is drawn at once while OVER is asked again, and
// stays, with its date, when OVER does not answer. NOTAMs ("nt") are the exception: they are short lived, so no copy is
// kept and they are read again when ten minutes old. Eight rows and not twenty four: each row is a subject, its files are
// switches under it. Not data plugins: a plugin is one address and one row, and heights above the sea need code of our
// own (airspace3d.js). Never in an embed, like the other gov.il data.
//
// Every file loads, fails and is drawn on its own: one that fails turns nothing else off and stays in the link.
// Nothing here was checked by a person: records marked "review" are dashed, and their card says why.
// Bodies in the air (3D): every area with two limits. A ceiling "above the sea" is level; one "above the ground" (nature
// areas, drones) follows it, and those are built from the terrain's heights only for what is in sight, from zoom NEAR.
// Seen from straight above (pitch under FLAT_AT) only the footprints are drawn: a ceiling is nearer to the eye and lands
// kilometres off its place.
import { $, notify, call, UNDER_BRIDGES, UNDER_LABELS } from "./util.js";
import { touch } from "./state.js";
import { addLayerIds, norm } from "./layerpanel.js";
import { ears, joined } from "./bldmodels.js";
import { body, shell, planes, limits, layer as layer3d, pick, project, inside, ownPoint, FLAT_AT, STEP } from "./airspace3d.js";

const API = "https://www.over.org.il/api/aviation/layers/";
export const PAGE = "https://www.over.org.il/projects/aviation";
const CREDIT = `<a href="${PAGE}" target="_blank" rel="noopener">רשות התעופה האזרחית, דרך תעופה לעם</a>`;
const CREDIT_PLAN = `<a href="${PAGE}" target="_blank" rel="noopener">מינהל התכנון, דרך תעופה לעם</a>`;
const MAX = 5 * 1024 * 1024, FONT = ["Noto Sans Regular"], ID3 = "x-avn-3d";

const KIND = (pairs, other, key = "kind") => ["match", ["get", key], ...pairs.flat(), other];
// Colours: reds, orange and purple for restrictions, blues for controlled airspace, violet outlines without a fill where a
// flight is coordinated (they are not permission), olive brown for nature areas. Green is not used: it reads as "allowed".
const RA = [["אזור אסור לטיסה", "#d32f2f"], ["אזור מוגבל", "#e67700"], ["אזור מסוכן", "#7b1fa2"]];
const CZ = [["CTR", "#1565c0"], ["ATZ", "#00838f"], ["CTA", "#0097c4"]];
// noise by its lowest level, pale to dark; the third value is the key's words
const NOISE = [[60, "#f08c00", "רעש 60"], [65, "#e8590c", "רעש 65"], [70, "#c92a2a", "רעש 70"], [75, "#7a1032", "רעש 75"]];
// file: [name, label, colour (or pairs by "kind", or by the field in BY), on by default, its points' file]
export const SETS = [
  { id: "ra", name: "אזורים אסורים, מוגבלים ומסוכנים", d3: true, files: [["restricted_areas", "", RA, 1]] },
  { id: "cz", name: "אזורי פיקוח", d3: true, alpha: .11, files: [["control_zones", "CTR, ATZ ו-CTA", CZ, 1], ["tma", "TMA", "#283593", 1],
    ["fir", "FIR", "#455a64", 0], ["published_lines", "קווי הגבלה וגבולות", "#b71c1c", 0]] },
  { id: "dr", name: "כטב\"ם ורחפנים", d3: true, alpha: .16, files: [["drone_prohibited_areas", "אסור לכטב\"ם קטן", "#c2185b", 1],
    ["drone_flying_areas", "אזור טיסה לכטב\"ם (נדרש אישור)", "#6741d9", 1], ["lla_drone_activities", "פעילות רחפנים (LLA)", "#9775fa", 1]] },
  { id: "na", name: "הגבלות טיסה בשמורות טבע", d3: true, alpha: .22, files: [["nature_areas", "", "#6b5b1e", 1]] },
  { id: "fd", name: "שדות תעופה ומנחתים", files: [["airfields", "שדות תעופה ומנחתים", "#1a237e", 1], ["helipads", "מנחתי מסוקים", "#00695c", 1],
    ["runways", "מסלולים", "#37474f", 1], ["offshore_rigs", "אסדות ימיות", "#bf360c", 1]] },
  { id: "rt", name: "נתיבי טיסה", files: [["cvfr_routes", "CVFR", "#0277bd", 1, "cvfr_points"],
    ["light_aviation_routes", "תעופה ספורטיבית", "#00897b", 0, "light_aviation_points"], ["ifr_routes", "IFR", "#5d4037", 0, "ifr_points"]] },
  // plans, not airspace: the height planes, level and sloping (base_m, edge_m), stand as sheets; the rest has no height
  { id: "lm", name: "מגבלות בנייה ורעש סביב שדות", d3: true, plan: true, alpha: .3, credit: CREDIT_PLAN, files: [["herzliya_height", "הרצליה: מישורי גובה לבנייה", "#3b5bdb", 1], ["herzliya_noise", "הרצליה: אזורי רעש", NOISE, 1],
    ["natbag_height", "נתב\"ג: מישורי גובה לבנייה", "#7048e8", 1], ["natbag_limits", "נתב\"ג: קווי מגבלת גובה וציפורים", [["מגבלת גובה", "#9c36b5", "נתב\"ג: קו מגבלת גובה"], ["מגבלת ציפורים", "#0b7285", "נתב\"ג: מגבלת ציפורים"]], 1], ["natbag_noise", "נתב\"ג: קווי רעש", NOISE, 1]] },
];
// notices to pilots, from the airports authority's page through OVER: only what is in force and has a shape. Their heights are
// words inside the text, so they are drawn on the ground and never as bodies
SETS.push({ id: "nt", name: "הודעות לטייסים (NOTAM)", live: true, credit: `<a href="${PAGE}" target="_blank" rel="noopener">רשות שדות התעופה, דרך תעופה לעם</a>`, files: [["notams", "הודעות לטייסים (NOTAM)", "#d6006c", 1]] });
const LIVE = "notams", LIVE_PAGE = "https://aeroinfo.iaa.gov.il/", LIVE_MS = 10 * 60000;
const BY = { herzliya_noise: "noise_from", natbag_noise: "noise_from", natbag_limits: "name" };   // what a file is coloured by, when not "kind"
const byOf = (file, p) => p[BY[file] || "kind"];
const HOLLOW = new Set(["drone_flying_areas", "lla_drone_activities"]);   // an outline only
const FILE = new Map(SETS.flatMap((S) => S.files.map((f) => [f[0], f])));
const PLANES = new Set(["herzliya_height", "natbag_height"]), rises = (S, file) => S.d3 && (!S.plan || PLANES.has(file));   // has heights to draw
const NOT_NAV = "לא לניווט ולא לתכנון טיסה", NOT_PERMIT = "המפה אינה תשובה לשאלה אם מותר לבנות.";

const TRY_MS = 20000, AGAIN_MS = 4000, SLOW_MS = 5000, KEEP_DAYS = 30, STORE = "topo-avn-1";

let map = null, hooks = {};
const flat = new Set();              // sets whose bodies the viewer turned off
const on = new Set();                // set ids shown
const show = new Set(SETS.flatMap((S) => S.files.filter((f) => f[3]).map((f) => f[0])));   // files ticked inside the sets
const data = new Map();              // file -> a promise of its GeoJSON, kept for the visit
const fcs = new Map();               // file -> its GeoJSON, once read
const st = new Map();                // file -> { s: load | ok | copy (drawn, OVER still asked) | old (OVER did not answer) | fail, at, since, ctl }
let bodies = [];                     // what is drawn now
const made = new Map();              // file -> its level bodies
const shells = new Map();            // feature -> its ground-following body (null: failed), the latest used last
let live = new Set();                // features whose ground-following body is drawn now
const NEAR = 10, SHELL_DEM = 11, MAX_TRI = matchMedia("(pointer: coarse)").matches || innerWidth < 768 ? 150000 : 450000, MAX_AT_ONCE = 24;
const LOW = new Set(["nature_areas", "drone_prohibited_areas"]);   // their ceilings follow the ground
const LEVELS = [500, 1000, 2000, 3000, 5000, 8000, 11000, Infinity];   // "up to" heights, feet above the sea
let upTo = Infinity;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const drawn = (file) => (FILE.get(file)[4] ? [file, FILE.get(file)[4]] : [file]);   // a route and its points
const parts = (file) => ["fill", "line", "dash", "pt", "lbl", "alt"].map((t) => `x-avn-${file}-${t}`);
const main = (name) => [...FILE.keys()].find((k) => drawn(k).includes(name));
const setOf = (file) => SETS.find((S) => S.files.some((f) => f[0] === file));
const labelOf = (file) => FILE.get(file)[1] || setOf(file).name;
const colorOf = (file, kind) => { const c = FILE.get(file)[2]; return typeof c === "string" ? c : (c.find((x) => x[0] === kind) || c[0])[1]; };
const darker = (hex) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * .68).toString(16).padStart(2, "0")).join("");
const paintOf = (file, fn = (c) => c) => { const c = FILE.get(file)[2]; return typeof c === "string" ? fn(c) : KIND(c.map(([k, v]) => [k, fn(v)]), fn(c[0][1]), BY[file]); };
const want = (file, S) => on.has(S.id) && show.has(file);
const wanted = () => SETS.flatMap((S) => S.files.filter(([f]) => want(f, S)).map(([f]) => f));
const day = (t) => new Date(t).toLocaleDateString("he-IL", { day: "numeric", month: "numeric", year: "numeric" });

// ---------- reading ----------
function parse(text) {
  if (text.length > MAX) throw new Error("הקובץ גדול מדי");
  const j = JSON.parse(text);
  if (!j || !Array.isArray(j.features)) throw new Error("תשובה לא צפויה");
  j.nowhere = j.features.filter((f) => f && f.properties && !f.geometry).map((f) => String(f.properties.designator));   // three LLA records have no place
  j.features = j.features.filter((f) => f && f.properties && f.geometry);
  if (j.features.some((f) => f.properties.notam_id) || "in_force" in j) notams(j);
  j.features.forEach((f, i) => {
    f.id = i;
    const p = f.properties, c = /Polygon$/.test(f.geometry.type) ? (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).flat(2)
      : f.geometry.type === "Point" ? [f.geometry.coordinates] : f.geometry.type === "MultiLineString" ? f.geometry.coordinates.flat() : f.geometry.coordinates;
    const x = c.map((q) => q[0]), y = c.map((q) => q[1]);
    f.box = [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)];
    // where an area begins, for "up to a height": only a floor the source gives in metres above the sea
    if (/Polygon$/.test(f.geometry.type) && (p.lower_ref === "amsl" || p.lower_ref === "pressure") && Number.isFinite(p.lower_m)) p._lo = Math.round(p.lower_m / .3048);
  });
  return j;
}
/** A NOTAM in the shape of the other records; one of several points becomes a record at each. */
function notams(j) {
  j.features = j.features.flatMap((f) => (f.geometry.type === "MultiPoint" ? f.geometry.coordinates.map((c) => ({ ...f, properties: { ...f.properties }, geometry: { type: "Point", coordinates: c } })) : [f]));
  for (const { properties: p } of j.features) Object.assign(p, { designator: p.notam_id, name: p.notam_id, kind: "הודעה לטייסים (NOTAM)" });
}
const url = (name) => (name === LIVE ? API.replace("layers/", "") : API) + name + ".geojson";
/** The browser's own last good answer, or null (none, too old, or a browser that keeps nothing). */
async function copyOf(name) {
  try {
    const r = await (await caches.open(STORE)).match(url(name)), at = r && +r.headers.get("x-at");
    return at && Date.now() - at < KEEP_DAYS * 864e5 ? { text: await r.text(), at } : null;
  } catch { return null; }
}
function keepCopy(name, text) {
  try { caches.open(STORE).then((c) => c.put(url(name), new Response(text, { headers: { "x-at": String(Date.now()), "Content-Type": "application/geo+json" } }))).catch(() => {}); } catch { /* private window */ }
}
async function ask(name, ctl) {
  const t = setTimeout(() => ctl.abort(new Error("אין תשובה")), TRY_MS);
  try {
    // the page's head already asked for a link's files (index.html, TOPO_AVN): use that answer once
    const early = (window.TOPO_AVN || {})[name];
    if (early) delete window.TOPO_AVN[name];
    const gone = new Promise((_, no) => ctl.signal.addEventListener("abort", () => no(ctl.signal.reason || new Error("בוטל"))));
    gone.catch(() => {});
    const r = await Promise.race([early || fetch(url(name), { signal: ctl.signal, credentials: "omit", referrerPolicy: "no-referrer" }), gone]);
    if (!r.ok) throw new Error("השרת ענה " + r.status);
    return await Promise.race([r.text(), gone]);
  } finally { clearTimeout(t); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Two tries, some seconds apart. A cancelled read does not try again. */
async function fromOver(name, S) {
  for (let i = 0; ; i++) {
    S.ctl = new AbortController();
    try { const text = await ask(name, S.ctl); return { text, fc: parse(text) }; }
    catch (e) { if (i || S.cancelled) throw e; await wait(AGAIN_MS); if (S.cancelled) throw e; }
  }
}
function read(name) {
  if (data.has(name)) return data.get(name);
  const S = { s: "load", since: Date.now() }, live = name === LIVE;
  st.set(name, S); status();
  const net = fromOver(name, S);
  net.catch(() => {});
  const p = (async () => {
    const c = live ? null : await Promise.race([copyOf(name), wait(1500).then(() => null)]);   // a store that hangs must not hold OVER's answer
    let fc = null;
    if (c) try { fc = parse(c.text); } catch { /* a broken copy: wait for OVER */ }
    if (!fc) {
      const n = await net;
      fcs.set(name, n.fc); S.s = "ok"; S.got = Date.now(); if (!live) keepCopy(name, n.text);
      return n.fc;
    }
    fcs.set(name, fc); S.s = "copy"; S.at = c.at;
    net.then((n) => {
      S.s = "ok"; keepCopy(name, n.text);
      if (n.text !== c.text) { fcs.set(name, n.fc); data.set(name, Promise.resolve(n.fc)); renew(name, fc); }
    }, () => { S.s = "old"; }).finally(status);
    return fc;
  })();
  data.set(name, p);
  p.catch((e) => { console.warn("aviation", name, e); S.s = "fail"; data.delete(name); }).finally(status);
  return p;
}
/** A newer edition than the browser's copy came: the same layers again, from it. */
function renew(name, old) {
  const file = main(name), S = setOf(file);
  for (const f of old.features) shells.delete(f);
  live = new Set([...live].filter((f) => !old.features.includes(f)));
  made.delete(file);
  if (sel && old.features.includes(sel.f)) { select(null); hide(); }
  undraw(file);
  if (want(file, S)) draw(file, S).then(solid).catch(() => {});
}

// ---------- the map ----------
/** One name per area, at the middle of its largest outline: a polygon's own label repeats in every tile. */
function names(name, fc, plan) {
  return { type: "FeatureCollection", features: fc.features.map((f, i) => {
    const g = f.geometry, p = f.properties;
    // plans: the code is the airport's and the same in every record, and the areas lie on each other, the larger first
    if (plan && /Polygon$/.test(g.type)) return { type: "Feature", properties: { far: p.name, near: p.name }, geometry: { type: "Point", coordinates: ownPoint(f, fc.features.slice(i + 1).filter((o) => /Polygon$/.test(o.geometry.type))) } };
    if (g.type === "Point") return { ...f, properties: { ...p, far: p.name || p.designator, near: p.name || p.designator } };
    if (!/Polygon$/.test(g.type)) return null;
    const area = (r) => Math.abs(r.reduce((s, q, i) => { const o = r[(i + 1) % r.length]; return s + q[0] * o[1] - o[0] * q[1]; }, 0));
    const r = (g.type === "Polygon" ? [g.coordinates] : g.coordinates).map((q) => q[0]).sort((a, b) => area(b) - area(a))[0];
    const x = r.map((q) => q[0]), y = r.map((q) => q[1]);
    // far: the code (a zone's name, since its code only repeats it); near: the name with the code under it
    const own = p.name && p.name !== p.designator, zone = name === "control_zones" || name === "tma" || name === "fir";
    return { type: "Feature", id: i, properties: { kind: p.kind, area: 1, far: zone ? p.name || p.designator : p.designator, near: zone ? p.name || p.designator : own ? `${p.name}\n${p.designator}` : p.designator, ...(p._lo != null && { _lo: p._lo }) },
      geometry: { type: "Point", coordinates: [(Math.min(...x) + Math.max(...x)) / 2, (Math.min(...y) + Math.max(...y)) / 2] } };
  }).filter(Boolean) };
}
const base = new Map();   // map layer -> its filter without the height
const withHeight = (f) => (upTo === Infinity ? f : ["all", f, ["any", ["!", ["has", "_lo"]], ["<=", ["get", "_lo"], upTo]]]);
function add(l, before) { base.set(l.id, l.filter); map.addLayer({ ...l, filter: withHeight(l.filter) }, before); }
async function draw(file, S) {
  const c = paintOf(file), dark = paintOf(file, darker);
  await Promise.all(drawn(file).map(async (name) => {
    const fc = await read(name), id = "x-avn-" + name;
    if (!want(file, S) || map.getSource(id)) return;
    map.addSource(id, { type: "geojson", data: fc, attribution: S.credit || CREDIT });
    const [fill, line, dash, pt, lbl, alt] = parts(name), before = UNDER_BRIDGES, kinds = new Set(fc.features.map((f) => f.geometry.type));
    const review = ["==", ["get", "status"], "review"], area = [...kinds].some((k) => /Polygon$/.test(k)), lines = kinds.has("LineString") || kinds.has("MultiLineString");
    const width = ["interpolate", ["linear"], ["zoom"], 7, HOLLOW.has(name) ? 1.6 : 1, 12, HOLLOW.has(name) ? 3 : 2.4], notPt = ["!=", ["geometry-type"], "Point"];
    if (area) add({ id: fill, type: "fill", source: id, filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": c, "fill-opacity": 0.14 } }, before);
    if (area || lines) {
      const before = S.plan || S.live ? UNDER_LABELS : UNDER_BRIDGES;   // in a town the buildings would cut a full line into what looks like a dashed one
      add({ id: line, type: "line", source: id, filter: ["all", notPt, ["!", review]], paint: { "line-color": c, "line-width": width, "line-opacity": 0.9 } }, before);
      add({ id: dash, type: "line", source: id, filter: ["all", notPt, review], paint: { "line-color": c, "line-width": width, "line-opacity": 0.9, "line-dasharray": [3, 2] } }, before);
    }
    const routePoint = name !== file, minzoom = routePoint ? 9 : 0;
    if (kinds.has("Point") && !S.live) add({ id: pt, type: "circle", source: id, minzoom, filter: ["==", ["geometry-type"], "Point"],
      paint: { "circle-color": ["case", review, "#ffffff", c], "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, routePoint ? 2.5 : 4, 13, routePoint ? 4.5 : 7],
        "circle-stroke-color": ["case", review, c, "#ffffff"], "circle-stroke-width": 1.5 } });
    // most NOTAM areas are a few hundred metres wide: from afar each has a dot
    if (S.live) map.addSource(id + "-n", { type: "geojson", data: names(name, fc) });
    if (S.live) add({ id: pt, type: "circle", source: id + "-n", filter: ["has", "far"], paint: { "circle-color": c, "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 4, 11, 6], "circle-stroke-color": "#ffffff", "circle-stroke-width": 1.5,
      "circle-opacity": ["step", ["zoom"], 1, 12, ["case", ["has", "area"], 0, 1]], "circle-stroke-opacity": ["step", ["zoom"], 1, 12, ["case", ["has", "area"], 0, 1]] } });
    const halo = { "text-color": dark, "text-halo-color": "#ffffff", "text-halo-width": 1.8 };
    if (area || kinds.has("Point")) {
      if (!S.live) map.addSource(id + "-n", { type: "geojson", data: names(name, fc, S.plan) });
      add({ id: lbl, type: "symbol", source: id + "-n", filter: ["has", "far"], minzoom: S.live ? 7 : kinds.has("Point") ? 10 : S.plan ? 11 : name === "nature_areas" ? 11 : 8.5,
        layout: { "text-field": ["step", ["zoom"], ["get", "far"], 12, ["get", "near"]], "text-font": FONT, "text-size": 11, "text-max-width": 9,
          "text-offset": kinds.has("Point") ? [0, 1.1] : [0, 0], "text-anchor": kinds.has("Point") ? "top" : "center" }, paint: halo });
    }
    // a route's own height, in the source's words, along it
    const along = S.plan ? "name" : "altitude";   // a plan's line has no other place for its name
    if (lines && fc.features.some((f) => f.properties[along])) add({ id: alt, type: "symbol", source: id, minzoom: S.plan ? 9.5 : 11, filter: ["has", along],
      layout: { "symbol-placement": "line", "text-field": ["get", along], "text-font": FONT, "text-size": 10.5, "text-offset": [0, -.9], "symbol-spacing": 320 }, paint: halo });
  }));
}
function undraw(file) {
  for (const name of drawn(file)) {
    for (const id of parts(name)) { if (map.getLayer(id)) map.removeLayer(id); base.delete(id); }
    for (const s of ["x-avn-" + name, `x-avn-${name}-n`]) if (map.getSource(s)) map.removeSource(s);
  }
}
/** Every wanted file on its own: its areas, then its bodies. A file that fails says so in its row and in the bar. */
async function sync(S) {
  panel(S); status();
  const bad = [];
  if (S.d3) solid();   // what was turned off goes at once
  await Promise.all(S.files.map(async ([file]) => {
    if (!want(file, S)) return undraw(file);
    try { await draw(file, S); if (S.d3) solid(); }
    catch { if (want(file, S)) bad.push(file); }
  }));
  panel(S); status();
  if (bad.length) failed(bad);
}
let lost = [], lostT = 0;
/** One notice for everything that failed together. */
function failed(files) {
  lost.push(...files);
  clearTimeout(lostT);
  lostT = setTimeout(() => {
    const l = [...new Set(lost)].filter((f) => want(f, setOf(f)) && state(f) === "fail"); lost = [];
    if (l.length) notify(`לא נטענו מגרסאות לעם: ${l.map(labelOf).join(", ")}. המפה לא מלאה.`, { type: "error", ms: 9000, action: { label: "ניסיון חוזר", fn: retry } });
  }, 600);
}
function retry() { for (const S of SETS) if (S.files.some(([f]) => want(f, S) && state(f) === "fail")) sync(S); }
/** Stop waiting: what has not come is marked as not loaded, and stays ticked and in the link. */
function cancel() { for (const f of wanted()) for (const n of drawn(f)) { const S = st.get(n); if (S && S.s === "load") { S.cancelled = true; S.ctl.abort(new Error("בוטל")); } } }
/** A file's state with its points': the worse of the two. */
function state(file) {
  const s = drawn(file).map((n) => (st.get(n) || {}).s);
  return ["fail", "load", "old", "copy"].find((x) => s.includes(x)) || "ok";
}

const stands = (S) => S.d3 && on.has(S.id) && !flat.has(S.id);
const tilted = () => map.getPitch() > FLAT_AT + 4;
const extra = (S, file, f) => ({ f, file, S, color: colorOf(file, byOf(file, f.properties)), dashed: f.properties.status === "review" });
const faint = () => (SETS.filter(stands).length > 2 ? .55 : 1);   // three subjects and more: the lines tell them apart, not the fills
const opac = new Map();   // set -> the opacity slider's factor
/** The bodies follow the sets, their switches and the terrain; the footprint under them gets fainter while they stand. */
function solid() {
  for (const S of SETS.filter(stands)) for (const [file] of S.files) if (rises(S, file) && want(file, S) && fcs.has(file) && !made.has(file)) {
    const tri = (r) => ears(joined(r));
    const fs = fcs.get(file).features, flats = S.plan && planes(fs, tri);
    made.set(file, fs.map((f, i) => { const b = flats ? flats[i] : body(f, tri); return b && Object.assign(b, extra(S, file, f)); }).filter(Boolean));
  }
  gather();
  const yes = SETS.some(stands);
  if (yes && !map.getLayer(ID3)) map.addLayer(layer3d(map, ID3, () => bodies, sticks));
  if (!yes && map.getLayer(ID3)) map.removeLayer(ID3);
  fills();
  for (const S of SETS) if (S.d3) note3(S);
  near().catch((e) => console.warn("aviation 3D", e));
}
let wasUp = false;
function fills() {
  wasUp = tilted();
  for (const S of SETS) for (const [file] of S.files) if (rises(S, file)) {
    const l = parts(file)[0], up = stands(S) && map.terrain && wasUp, low = LOW.has(file), k = faint(), flatV = HOLLOW.has(file) ? 0 : +(0.14 * k).toFixed(3), upV = HOLLOW.has(file) ? 0 : +(0.05 * k).toFixed(3);
    if (map.getLayer(l)) map.setPaintProperty(l, "fill-opacity", !up ? flatV : low ? ["step", ["zoom"], flatV, NEAR, upV] : upV);
    if (S.plan) for (const e of parts(file).slice(1, 3)) if (map.getLayer(e)) map.setPaintProperty(e, "line-opacity", up ? .3 : .9);   // the sheets' own edges are the ones to read
  }
}
const under = (p) => p._lo == null || p._lo <= upTo;
function gather() {
  const was = new Set(bodies), shown3 = SETS.filter(stands).flatMap((S) => S.files.filter(([f]) => want(f, S)).map(([f]) => f)), k = faint();
  bodies = shown3.flatMap((f) => made.get(f) || []);
  if (map.getZoom() >= NEAR) for (const f of live) { const b = shells.get(f); if (b && shown3.includes(b.file)) bodies.push(b); }
  bodies = bodies.filter((b) => under(b.f.properties));
  for (const b of bodies) { was.delete(b); b.op = opac.get(b.S.id) ?? 1; b.alpha = (HOLLOW.has(b.file) ? .05 : b.S.alpha || .2) * k; b.sel = !!sel && sel.f === b.f; }
  const gl = map.painter.context.gl;
  for (const b of was) { if (b.buf) b.buf.forEach((x) => gl.deleteBuffer(x)); b.buf = b.M = null; }
  map.triggerRepaint();
}
/** Ground-following bodies for the areas in sight, the nearest to the middle first. Those that leave the view stay in
 *  memory, up to twice what is drawn, so that coming back does not build them again. */
let job = 0;
async function near() {
  const me = ++job, sets = SETS.filter(stands);
  if (!map.terrain || map.getZoom() < NEAR || !sets.length || map.getPitch() <= FLAT_AT) return;
  const v = map.getBounds(), c = map.getCenter(), todo = [], k = Math.cos(c.lat * Math.PI / 180);
  for (const S of sets) for (const [file] of S.files) if (want(file, S) && fcs.has(file)) for (const f of fcs.get(file).features) {
    const [w, s, e, n] = f.box;
    if (w > v.getEast() || e < v.getWest() || s > v.getNorth() || n < v.getSouth() || !(limits(f.properties) || {}).above) continue;
    todo.push({ S, file, f, d: Math.hypot(Math.max(w - c.lng, 0, c.lng - e) * k, Math.max(s - c.lat, 0, c.lat - n)) });
  }
  todo.sort((a, b) => a.d - b.d);
  let tris = 0;
  const keep = new Set();
  for (let i = 0; i < todo.length && tris < MAX_TRI; i += MAX_AT_ONCE) {
    const part = todo.slice(i, i + MAX_AT_ONCE), fresh = part.filter((t) => !shells.has(t.f)).map((t) => ({ ...t, s: shell(t.f) })).filter((t) => t.s);
    if (fresh.length) {
      const ll = new Float64Array(fresh.reduce((n, t) => n + t.s.ll.length, 0)); let o = 0;
      for (const t of fresh) { ll.set(t.s.ll, o); t.o = o / 2; o += t.s.ll.length; }
      const H = await call("elevationsFlat", { ll, z: SHELL_DEM });
      if (me !== job) return;   // the map moved on: what was built stays, the rest is asked again for the new view
      if (!map.terrain) return;
      const ex = map.terrain.exaggeration;
      for (const t of fresh) {
        const h = H.slice(t.o, t.o + t.s.ll.length / 2);
        const e = h.every(Number.isNaN) ? map.terrain.getElevationForLngLatZoom(new maplibregl.LngLat((t.f.box[0] + t.f.box[2]) / 2, (t.f.box[1] + t.f.box[3]) / 2), map.terrain.tileManager.maxzoom) / ex || 0 : 0;   // all water
        shells.set(t.f, Object.assign(t.s.make(h, e), extra(t.S, t.file, t.f)));
      }
    }
    for (const t of part) { const b = shells.get(t.f); if (b) { shells.delete(t.f); shells.set(t.f, b); keep.add(t.f); live.add(t.f); tris += b.T.length / 15; } }
    gather();
    await wait(0);
    if (me !== job) return;
  }
  live = keep;
  let all = 0;
  for (const b of shells.values()) if (b) all += b.T.length / 15;
  for (const [f, b] of shells) { if (all <= MAX_TRI * 2) break; if (!keep.has(f)) { shells.delete(f); all -= b ? b.T.length / 15 : 0; } }
  gather();
}

// ---------- the record picked: a heavy outline on the ground, and its two limits beside its body ----------
let sel = null;   // { file, f }
const EMPTY = { type: "FeatureCollection", features: [] };
function select(file, f) {
  sel = f ? { file, f } : null;
  const fc = f ? { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: f.geometry }] } : EMPTY;
  const s = map.getSource("x-avn-sel");
  if (s) s.setData(fc);
  else if (f) map.addSource("x-avn-sel", { type: "geojson", data: fc });
  if (f && !map.getLayer("x-avn-sel-l")) {
    const below = UNDER_LABELS;   // over the names the terrain would be drawn in one more pass on every frame
    map.addLayer({ id: "x-avn-sel-w", type: "line", source: "x-avn-sel", paint: { "line-color": "#ffffff", "line-width": 6, "line-opacity": .9 } }, below);
    map.addLayer({ id: "x-avn-sel-l", type: "line", source: "x-avn-sel", paint: { "line-color": "#111827", "line-width": 3 } }, below);
    map.addLayer({ id: "x-avn-sel-p", type: "circle", source: "x-avn-sel", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 11, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": "#111827", "circle-stroke-width": 3 } });
  }
  gather(); sticks();
}
const stick = {};
/** The limits of the picked body, in the source's words, at its ceiling and its floor. Called after each drawing. */
function sticks() {
  const b = sel && bodies.find((x) => x.f === sel.f && x.M), p = sel && sel.f.properties;
  for (const k of ["hi", "lo"]) {
    const el = stick[k] || (stick[k] = map.getContainer().appendChild(Object.assign(document.createElement("div"), { className: "avn-stick", hidden: true })));
    const text = !b ? "" : b.sheet ? (b.ends[k] ? `${b[k]} מ' מעל הים` : "") : k === "hi" ? (b.roof ? p.upper : "") : p.lower;
    const at = text && project(map, b, k);
    el.hidden = !at;
    if (!at) continue;
    if (el.textContent !== text) el.textContent = text;
    el.style.transform = `translate(${at[0].toFixed(1)}px,${at[1].toFixed(1)}px) translate(-50%,${k === "hi" ? "-115%" : "15%"})`;
  }
}

// ---------- the bar on the map: the key, what is loading or missing, and the warning ----------
const small = matchMedia("(max-width: 760px)");
let picked = null, tick = 0;   // the key opened or folded by hand; until then folded on phones only
const keyOpen = () => picked ?? !small.matches;
function keyOf(files) {
  const rows = files.flatMap((f) => { const c = FILE.get(f)[2], h = HOLLOW.has(f) ? " avn-ring" : ""; return typeof c === "string" ? [[labelOf(f), c, h]] : c.map(([n, x, l]) => [l || n, x, h]); })
    .filter((r, i, a) => a.findIndex((o) => o[0] === r[0] && o[1] === r[1]) === i);   // two files of one colour scale: once
  const review = files.some((f) => fcs.has(f) && fcs.get(f).features.some((x) => x.properties.status === "review"));
  return rows.map(([n, c, h]) => `<span><i class="pl-sw${h}" style="--c:${c}"></i>${esc(n)}</span>`).join("") + (review ? '<span><i class="avn-dash"></i>דורש בדיקה</span>' : "");
}
function hiddenByHeight() { return wanted().reduce((n, f) => n + (fcs.has(f) ? fcs.get(f).features.filter((x) => !under(x.properties)).length : 0), 0); }
const feet = (h) => h.toLocaleString("he-IL") + " רגל";
function status() {
  clearTimeout(tick);
  const bar = $("avn-bar");
  if (!bar || !map) return;
  const files = wanted(), by = (s) => files.filter((f) => state(f) === s), load = by("load"), fail = by("fail"), old = by("old"), copy = by("copy");
  bar.hidden = !on.size;
  document.body.classList.toggle("avn-on", !!on.size);
  const open = keyOpen();
  const since = Math.min(...load.flatMap((f) => drawn(f)).map((n) => st.get(n)).filter((s) => s && s.s === "load").map((s) => s.since)), slow = load.length && Date.now() - since > SLOW_MS;
  if (load.length && !slow) tick = setTimeout(status, SLOW_MS + 50 - (Date.now() - since));
  // many files: their rows' names, or the line would fill the bar
  const list = (l) => esc((l.length > 3 ? [...new Set(l.map((f) => setOf(f).name))] : l.map(labelOf)).join(", "));
  const kept = (l) => Math.min(...l.flatMap((f) => drawn(f)).map((n) => (st.get(n) || {}).at || Infinity));
  const L = files.includes(LIVE) && by("ok").includes(LIVE) && fcs.get(LIVE);
  const say = [
    L ? `<p class="avn-asof">NOTAM: נכון ל-${stamp(L.data_as_of)}</p>` : "",
    load.length ? `<p class="avn-wait"><i class="avn-spin"></i>${slow ? "OVER מגיב לאט. עדיין טוען" : "טוען"}: ${list(load)}${slow ? ' <button type="button" class="link" data-do="cancel">ביטול</button>' : ""}</p>` : "",
    fail.length ? `<p class="avn-bad">לא נטען: ${list(fail)}. המפה לא מלאה. <button type="button" class="link" data-do="retry">ניסיון חוזר</button></p>` : "",
    old.length ? `<p class="avn-bad">OVER לא ענה. מוצג עותק מ-${day(kept(old))} ששמור בדפדפן: ${list(old)}. <button type="button" class="link" data-do="again">בדיקה חוזרת</button></p>` : "",
    copy.length ? `<p class="avn-wait"><i class="avn-spin"></i>עותק מ-${day(kept(copy))}, נבדק מול OVER</p>` : "",
  ].join("");
  if ($("avn-bar-st").innerHTML !== say) $("avn-bar-st").innerHTML = say;
  $("avn-bar-more").hidden = !open;
  $("avn-bar-x").setAttribute("aria-expanded", String(open));
  $("avn-bar-x").textContent = open ? "הסתרת המקרא" : `מקרא: ${on.size === 1 ? "שכבה אחת" : on.size + " שכבות"}`;
  $("avn-key").innerHTML = keyOf(files.filter((f) => state(f) !== "fail"));
  const d3 = SETS.some((S) => S.d3 && !S.plan && on.has(S.id)), n = upTo === Infinity ? 0 : hiddenByHeight();
  $("avn-h-row").hidden = !d3;
  $("avn-h").value = LEVELS.indexOf(upTo);
  $("avn-h-v").textContent = upTo === Infinity ? "בכל גובה" : "עד " + feet(upTo);
  $("avn-h").setAttribute("aria-valuetext", $("avn-h-v").textContent);
  // said outside the fold: what is hidden must not go unnoticed
  $("avn-h-n").hidden = upTo === Infinity;
  $("avn-h-n").innerHTML = upTo === Infinity ? "" : `${n === 1 ? "אזור אחד מוסתר, כי הוא מתחיל" : `${n} אזורים מוסתרים, כי הם מתחילים`} מעל ${feet(upTo)} מעל פני הים. אזור בלי תחתית במקור נשאר. <button type="button" class="link" data-do="all">הצגת הכול</button>`;
  for (const S of SETS) {
    const s = !on.has(S.id) ? "" : S.files.some(([f]) => load.includes(f)) ? "busy" : S.files.some(([f]) => fail.includes(f)) ? "bad" : "";
    const lab = $("avn-" + S.id).closest("label"), chip = document.querySelector(`#ly-chips [data-key="avn-${S.id}"]`);
    for (const el of [lab, chip]) if (el) { el.classList.toggle("ly-busy", s === "busy"); el.classList.toggle("ly-bad", s === "bad"); }
    const box = $(`avn-${S.id}-opts`), row = box.querySelector("[data-st]"), mine = S.files.map((f) => f[0]).filter((f) => want(f, S));
    const t = !on.has(S.id) ? "" : [mine.some((f) => load.includes(f)) && "טוען: " + list(mine.filter((f) => load.includes(f))),
      mine.some((f) => fail.includes(f)) && `לא נטען: ${list(mine.filter((f) => fail.includes(f)))}. <button type="button" class="link" data-do="retry">ניסיון חוזר</button>`,
      S.live && fcs.has(LIVE) && liveSays(fcs.get(LIVE)),
      ...mine.filter((f) => !S.live && fcs.has(f) && fcs.get(f).nowhere.length).map((f) => `${fcs.get(f).nowhere.length === 1 ? "רשומה אחת" : fcs.get(f).nowhere.length + " רשומות"} בלי מיקום במקור, ולכן לא במפה: ${esc(fcs.get(f).nowhere.join(", "))}`)].filter(Boolean).join("<br>");
    if (row.innerHTML !== t) row.innerHTML = t;
    row.hidden = !t;
  }
}
/** The source writes UTC; the viewer reads Israel time. */
function stamp(v) {
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", " בשעה") : "";
}
function liveSays(j) {
  const k = new Set(j.features.map((f) => f.properties.notam_id)).size;
  return `במפה ${k} מתוך ${esc(j.in_force)} ההודעות שבתוקף, נכון ל-${stamp(j.data_as_of)}. ${j.without_shape ? `ב-${esc(j.without_shape)} אין מיקום שאפשר לצייר, והן נמצאות רק ב` : "הרשימה המלאה נמצאת ב"}<a href="${LIVE_PAGE}" target="_blank" rel="noopener">אתר רשות שדות התעופה ↗</a>`;
}
function setHeight(h) {
  upTo = h;
  for (const [id, f] of base) if (map.getLayer(id)) map.setFilter(id, withHeight(f));
  gather(); status(); hide(); touch();
}
function act(e) {
  const b = e.target.closest("[data-do]"), what = b && b.dataset.do;
  if (what === "cancel") cancel();
  if (what === "retry") retry();
  if (what === "all") setHeight(Infinity);
  if (what === "again") {
    const files = wanted().filter((f) => state(f) === "old");
    for (const f of files) for (const n of drawn(f)) if (st.get(n).s === "old") recheck(n);
  }
  if (what === "llhz" || what === "llbg") {   // to the airport, beside the panel on computers
    const bg = what === "llbg", side = small.matches ? 24 : 60;
    map.fitBounds(bg ? [[34.8, 31.95], [34.955, 32.065]] : [[34.816, 32.168], [34.852, 32.189]], { padding: { top: side, bottom: small.matches ? innerHeight * .45 : 110, left: side, right: small.matches ? side : 540 }, pitch: 62, bearing: -20, duration: 2500 });
  }
  if (what === "limits") { for (const id of ["ra", "cz", "na"]) { const S = SETS.find((x) => x.id === id); S.files.forEach((f) => f[3] && show.add(f[0])); if (!on.has(id)) set(S, true); } touch(); }
}
function recheck(n) {
  const S = st.get(n), was = fcs.get(n);
  S.s = "copy"; S.cancelled = false; status();
  fromOver(n, S).then((r) => {
    S.s = "ok"; keepCopy(n, r.text);
    fcs.set(n, r.fc); data.set(n, Promise.resolve(r.fc)); renew(n, was);
  }, () => { S.s = "old"; }).finally(status);
}

// ---------- the panel ----------
function build(S) {
  const box = $(`avn-${S.id}-opts`);
  box.innerHTML = '<p class="fine" data-st hidden></p>'
    + (S.id === "dr" ? `<p class="fine"><b>אלה רק האזורים שפורסמו לכטב"ם.</b> גם אזורים אסורים, אזורי פיקוח ושמורות טבע מגבילים רחפנים, והם בשכבות האחרות. מקום ריק במפה אינו היתר לטוס.</p>
      <div class="actions"><button type="button" class="btn ghost" data-do="limits">הדלקת כל ההגבלות</button></div>` : "")
    + (S.d3 ? `<label class="chk"><input type="checkbox" id="avn-3d-${S.id}" checked> ${S.plan ? "מישורי הגובה בתלת-ממד" : "גופים תלת-ממדיים לפי גבולות הגובה"}</label>
      ${S.plan ? `<p class="fine">כל מישור מצויר בגובהו מעל פני הים לפי התכנית, עם קו דק כל ${STEP} מטר. הרעש, הקווים של תמ"מ 3/21, רצועות המסלולים ומישור המעבר של נתב"ג נשארים על הקרקע, כי אין להם גובה אחד במקור.</p>
      <div class="actions"><button type="button" class="btn ghost" data-do="llhz">למפת הרצליה</button><button type="button" class="btn ghost" data-do="llbg">למפת נתב"ג</button></div>` : ""}
      <p class="fine" id="avn-3d-note-${S.id}" hidden></p><div class="actions"><button type="button" class="btn ghost" id="avn-tilt-${S.id}" hidden>הטיית המפה</button></div>` : "")
    + (S.files.length > 1 ? S.files.map((f) => `<label class="chk"><input type="checkbox" data-file="${f[0]}"> ${esc(f[1])}</label>`).join("") : "")
    + `<div class="sat-classes" data-legend></div>
      <p class="fine"><b>${NOT_NAV}</b></p>
      ${S.plan ? `<p class="fine"><b>${NOT_PERMIT}</b></p>
      <p class="fine">הנוסח המחייב הוא התכנית עצמה. מה שידוע על תוקפה כתוב בכרטיס.</p>
      <p class="fine">הרצליה, תמ"א 15/ב: השטחים הם ספרות שלנו מהתשריט. נתב"ג, תמ"א 2/4: מישורי הגובה מקובץ המפה הרשמי של התשריט, בקנה מידה 1:50,000. נתב"ג, תמ"מ 3/21: קווי גבול כפי שפורסמו בשירות המפות של מינהל התכנון, ולא שטחים. מספרי הרעש הם Ldn, מדד רעש ליממה שלמה.</p>
      <p class="fine">לחיצה על המפה במצב חקירה מציגה את הפרטים.</p>`
      : S.live ? '<p class="fine">הודעות זמניות: סגירת אזור, עגורן, פעילות רחפנים ועוד. לחיצה במצב חקירה מציגה את נוסח ההודעה. הצורות הופקו אוטומטית מהנוסח ולא נבדקו בידי אדם, והגובה כתוב בנוסח ולא מצויר. מה שקובע הוא מה שפרסמה רשות שדות התעופה.</p>'
      : '<p class="fine">לחיצה על המפה במצב חקירה מציגה את הפרטים. המידע חולץ אוטומטית מהפמ"ת, ושום רשומה לא אושרה בידי אדם.</p>'}
      <p class="fine">מקור: ${S.credit || CREDIT}</p>`;
  box.addEventListener("click", act);
  box.querySelectorAll("[data-file]").forEach((i) => { i.onchange = () => { if (i.checked) show.add(i.dataset.file); else show.delete(i.dataset.file); hide(); sync(S); touch(); }; });
  if (S.d3) {
    $("avn-3d-" + S.id).onchange = (e) => { if (e.target.checked) flat.delete(S.id); else flat.add(S.id); solid(); touch(); };
    $("avn-tilt-" + S.id).onclick = () => map.easeTo({ pitch: 60 });
  }
  $("avn-" + S.id).onchange = (e) => { set(S, e.target.checked); touch(); };
  addLayerIds("avn-" + S.id, S.files.flatMap(([f]) => drawn(f).flatMap(parts)), S.d3 && ((k) => { opac.set(S.id, k); gather(); }));
}
function panel(S) {
  $("avn-" + S.id).checked = on.has(S.id);
  const box = $(`avn-${S.id}-opts`);
  box.hidden = !on.has(S.id);
  box.querySelectorAll("[data-file]").forEach((i) => { i.checked = show.has(i.dataset.file); });
  box.querySelector("[data-legend]").innerHTML = keyOf(S.files.map((f) => f[0]).filter((f) => show.has(f)));
}
function note3(S) {
  const n = $("avn-3d-note-" + S.id), t = $("avn-tilt-" + S.id), up = stands(S);
  $("avn-3d-" + S.id).checked = !flat.has(S.id);
  n.textContent = !up ? "" : !map.terrain ? "הגופים מוצגים כשהתלת-ממד של המפה פועל (הכפתור 3D)."
    : !tilted() ? "מלמעלה מוצגים רק השטחים, במקומם המדויק. הטו את המפה כדי לראות את הגבהים."
    : map.getZoom() < NEAR && S.files.some(([f]) => LOW.has(f) && show.has(f)) ? (S.id === "na" ? "הגופים עוקבים אחרי הקרקע ומופיעים בהתקרבות." : "האזורים האסורים לכטב\"ם עוקבים אחרי הקרקע ומופיעים כגופים בהתקרבות.") : "";
  n.hidden = !n.textContent;
  t.hidden = !(up && map.terrain && !tilted());
}
function set(S, yes) {
  const L = st.get(LIVE);
  if (yes && S.live && L && L.s === "ok" && Date.now() - L.got > LIVE_MS) { undraw(LIVE); data.delete(LIVE); fcs.delete(LIVE); }
  if (yes) on.add(S.id); else on.delete(S.id); if (!yes) hide(); return sync(S);
}

// ---------- the click card ----------
const ROWS = [["rule", "הוראה"], ["clause", "סעיף בתכנית"], ["applies_to", "חל על"], ["coordination", "תיאום"], ["activity_hours", "שעות פעילות"], ["season", "עונה"], ["exceptions", "חריגים"], ["limits_note", "הערה לגבולות"]];
const CHECK = [["effective_from", "בתוקף מ"], ["amendment", "מהדורה"]];
const date = (v) => (/^\d{4}-\d\d-\d\d$/.test(v) ? v.split("-").reverse().map(Number).join(".") : v);
const PLAN_FILES = SETS.filter((S) => S.plan).flatMap((S) => S.files.map((f) => f[0]));
const isArea = (f) => /Polygon$/.test(f.geometry.type);
/** The limits in the source's words; a missing one is said, never filled in. */
export function limitsText(f) {
  const p = f.properties;
  if (p.notam_id) return p.valid_to ? "בתוקף עד " + stamp(p.valid_to) : "בתוקף בלי מועד סיום";
  if (p.altitude) return p.altitude;
  if (p.build_height) return "גובה לפי התכנית: " + p.build_height;
  if (p.noise) return "רעש: " + p.noise;
  if (PLAN_FILES.some((k) => fcs.has(k) && fcs.get(k).features.includes(f))) return "קו גבול. במקור לא צוין ערך";
  if (p.lower && p.upper) return `${p.lower} עד ${p.upper}`;
  if (p.lower) return `מ${p.lower.startsWith("פני") ? "" : "-"}${p.lower}. במקור לא נרשמה תקרה`;
  if (p.upper) return `עד ${p.upper}. במקור לא נרשמה תחתית`;
  if (p.elevation) return "גובה השדה: " + p.elevation;
  return isArea(f) ? "במקור לא נרשמו גבולות גובה" : "";
}
/** A NOTAM's card: its own words, as they were published. */
function notam(f, i, opened) {
  const p = f.properties, row = (l, v) => (v ? `<dt>${l}</dt><dd>${v}</dd>` : "");
  return `<details class="avn-it" data-i="${i}"${opened ? " open" : ""}><summary><i class="ov-sw" style="background:${colorOf(LIVE)}"></i><span><b><bdi dir="ltr">${esc(p.notam_id)}</bdi></b><small>${esc(limitsText(f))}</small></span></summary>
    <p class="fine">${esc(p.kind)}</p>${p.status === "overdue" ? '<p class="fine"><b>המועד המשוער לסיום עבר</b>, אבל ההודעה לא בוטלה ולכן היא עדיין בתוקף.</p>' : ""}
    <pre class="avn-notam" dir="ltr" lang="en">${esc(p.text)}</pre>
    <dl>${row("מקום", p.location ? `<bdi dir="ltr">${esc(p.location)} ${esc(p.location_name)}</bdi>` : "")}${row("בתוקף מ", stamp(p.valid_from))}${row("עד", p.valid_to ? stamp(p.valid_to) + (p.estimated_end === "כן" ? " (משוער)" : "") : "לא צוין מועד סיום")}${row("שעות (UTC)", p.schedule && `<bdi dir="ltr">${esc(p.schedule)}</bdi>`)}${row("פורסם", stamp(p.created))}${row("הערה לצורה", esc(p.geometry_note))}
    ${row("מקור", `<a href="${LIVE_PAGE}" target="_blank" rel="noopener">רשות שדות התעופה, Aeroinfo ↗</a>`)}</dl></details>`;
}
// ---------- the passage of the source itself, as pictures cut from the document at OVER (localStorage "avn-api": another OVER) ----------
const CUT = new Set(["restricted_areas", "drone_prohibited_areas", "drone_flying_areas", "lla_drone_activities", "nature_areas", "airfields", "helipads", "offshore_rigs"]), cuts = new Map();   // the files that have them; file -> promise of the list
const overBase = () => { try { return localStorage.getItem("avn-api") || "https://www.over.org.il"; } catch { return "https://www.over.org.il"; } };
function cutsOf(file) {
  if (!cuts.has(file)) {
    const p = fetch(`${overBase()}/api/aviation/sources/${file}.json`, { credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(20000) })
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); });
    cuts.set(file, p);
    p.catch(() => cuts.delete(file));   // asked again at the next opening
  }
  return cuts.get(file);
}
async function showCut(el, file, p) {
  const box = el.lastElementChild;
  if (el.dataset.s) return;
  el.dataset.s = "load"; box.innerHTML = '<p class="fine" role="status">טוען את קטע המקור...</p>';
  const page = (n) => `<a href="${esc(String(p.source_url).split("#")[0])}#page=${+n}" target="_blank" rel="noopener">עמוד ${+n} במסמך ↗</a>`;
  try {
    const j = await cutsOf(file), A = j.areas || {}, code = p.designator;
    const list = (code ? A[code] || A[`${code}|${p.name}`] : A[p.name]) || [];   // two records may share a code
    el.dataset.s = "ok";
    box.innerHTML = list.length ? list.map((c) => { const u = esc(overBase() + c.url); return `<figure><figcaption>${esc(c.title)}, ${page(c.page)}</figcaption>
      <a href="${u}" target="_blank" rel="noopener" title="פתיחה בגודל מלא"><img src="${u}" width="${+c.width}" height="${+c.height}" loading="lazy" alt="${esc(`${c.title} של ${code || p.name}, צילום מהמסמך`)}"></a></figure>`; }).join("")
      + `<p class="fine">לחיצה על הצילום מגדילה אותו. המסמך: ${esc(j.document || p.source_title)}${p.amendment ? `, עדכון ${esc(p.amendment)}` : ""}.</p>`
      : `<p class="fine">אין צילום של הקטע לרשומה הזאת. ${page(p.source_page)}</p>`;
    box.querySelectorAll("img").forEach((im) => { im.onerror = () => { im.parentElement.outerHTML = '<p class="fine avn-bad">התמונה לא נטענה.</p>'; }; });
  } catch {
    el.dataset.s = "";
    box.innerHTML = `<p class="fine avn-bad">קטע המקור לא נטען. אפשר לסגור ולפתוח שוב, או לעבור אל ${page(p.source_page)}</p>`;
  }
}
function item(file, f, i, opened) {
  if (f.properties.notam_id) return notam(f, i, opened);
  const p = f.properties, name = p.name || p.designator, code = p.designator && p.designator !== name ? ` <bdi dir="auto" class="avn-code">${esc(p.designator)}</bdi>` : "";
  const check = p.status === "matched" ? "תואם למקור נוסף (הצלבה אוטומטית)" : p.status === "review" ? "דורש בדיקה" : "לא נבדק מול מקור נוסף";
  const src = /^https:\/\//.test(p.source_url || "") ? `<a href="${esc(p.source_url)}" target="_blank" rel="noopener">${esc(p.source_title || "המסמך")}${p.source_page ? `, עמוד ${esc(p.source_page)}` : ""} ↗</a>` : esc(p.source_title);
  const S = setOf(main(file)), notes = [
    p.status === "review" ? "<b>דורש בדיקה</b>" + (p.review_reasons ? ": " + esc(p.review_reasons) : "") : "",
    file === "drone_flying_areas" ? "אזור שפורסם לטיסה בתיאום ובאישור. אינו היתר לטוס, וייתכן שחלות כאן הגבלות נוספות." : "",
    S.plan ? (!PLANES.has(file) || Number.isFinite(p.base_m) ? "" : Number.isFinite(p.edge_m) ? "הגובה שממנו המישור מתחיל משתנה לאורך המסלול, ולכן הוא מוצג על הקרקע." : "בתכנית אין לשטח הזה גובה במספרים, ולכן הוא מוצג על הקרקע.")
      : S.d3 && isArea(f) && !limits(p) ? "חסר גבול גובה במקור, ולכן האזור מוצג כשטח בלי גוף." : "",
    p.upper_ref === "pressure" ? "מפלס טיסה נמדד לפי לחץ האוויר, ולכן הגובה שמצויר במפה מקורב." : "",
    p.upper_ref === "unlimited" && stands(S) && map.terrain ? "במפה הגוף נמוג כלפי מעלה, כי אין לו תקרה." : ""].filter(Boolean);
  const dl = (rows) => rows.filter(([k]) => p[k] != null && p[k] !== "").map(([k, l]) => `<dt>${l}</dt><dd>${esc(date(String(p[k])))}</dd>`).join("");
  return `<details class="avn-it" data-i="${i}"${opened ? " open" : ""}><summary><i class="ov-sw" style="background:${colorOf(main(file), byOf(main(file), p))}"></i><span><b>${esc(name)}</b>${code}<small>${esc(limitsText(f))}</small></span></summary>
    ${S.plan ? "" : `<p class="fine">${esc(p.kind)}</p>`}${notes.map((n) => `<p class="fine">${n}</p>`).join("")}<dl>${dl(ROWS)}</dl>
    ${CUT.has(file) && src.startsWith("<a") && p.source_page ? '<details class="avn-src avn-cut"><summary>כך זה כתוב במקור</summary><div></div></details>' : ""}<details class="avn-src"><summary>מקור ובדיקה</summary><dl><dt>מצב הבדיקה</dt><dd>${check}</dd>${dl(CHECK)}<dt>מקור</dt><dd>${src}</dd></dl></details></details>`;
}
const height = (f) => { const p = f.properties, m = Number.isFinite(p.lower_m) && p.lower_ref !== "ground" && p.lower_ref !== "surface" ? p.lower_m : p.lower_ref ? 0 : 1e6; return m * 1e5 + (Number.isFinite(p.upper_m) ? p.upper_m : 5e4); };
/** What the click found, in two groups: at the point itself, and what only lies near it or in the line of sight. */
export function onMapClick(e) {
  hide();
  if (!on.size) return false;
  const P = [e.lngLat.lng, e.lngLat.lat], at = new Map(), by = new Map(); let over = 0;
  const put = (m, file, f) => { if (f && !at.has(f)) m.set(f, file); };
  const files = wanted(), pad = 6;
  for (const file of files) if (fcs.has(file)) for (const f of fcs.get(file).features) if (isArea(f) && inside(f, P)) { if (under(f.properties)) put(at, file, f); else over++; }
  const ids = files.flatMap(drawn).flatMap((n) => parts(n).slice(1, 4)).filter((id) => map.getLayer(id));
  const fs = ids.length ? map.queryRenderedFeatures([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]], { layers: ids }) : [];
  for (const h of fs) { const name = h.layer.id.replace(/^x-avn-|-(line|dash|pt)$/g, ""), f = fcs.get(name).features[h.id]; if (f) put(isArea(f) && name !== LIVE ? by : at, name, f); }
  if (map.getLayer(ID3) && map.terrain) for (const h of pick(map, bodies, e.point)) put(by, h.b.file, h.b.f);
  const zones = SETS.some((S) => S.d3 && !S.plan && on.has(S.id));
  if (!at.size && !by.size && !zones) return false;
  card(at, by, over);
  return true;
}
function card(at, by, over) {
  // a plan's records after the airspace, the smallest area first (the files go from the largest down)
  const plan = (r) => { const i = PLAN_FILES.indexOf(r[0]); return i < 0 ? 0 : 1e4 * (i + 1) - r[1].id; };
  const rows = (m) => [...m].map(([f, file]) => [file, f]).sort((a, b) => plan(a) - plan(b) || height(a[1]) - height(b[1])), A = rows(at), B = rows(by), all = [...A, ...B];
  const miss = wanted().filter((f) => state(f) === "fail" || state(f) === "load"), CAP = 6, n = A.length;
  // what the plan's lines are and what binds: said once a plan, outside the folded records
  const plans = new Map();
  for (const [file, { properties: p }] of all) if (PLAN_FILES.includes(file)) { const k = p.kind + "|" + p.warning, g = plans.get(k) || plans.set(k, { p, src: new Set() }).get(k); if (p.geometry_source) g.src.add(p.geometry_source); }
  const many = A.filter(([file]) => PLANES.has(file)).length, build = on.has("lm");
  const html = A.map(([file, f], i) => item(file, f, i, n === 1));
  $("avn-card-body").innerHTML = `<div dir="rtl"><p class="avn-top"><b>תעופה: ${n === 0 ? "אין רשומה בנקודה הזו" : n === 1 ? "רשומה אחת בנקודה" : n + " רשומות בנקודה"}</b><small>${NOT_NAV}</small></p>
    ${n ? "" : `<p class="fine">אין רשומה בשכבות הדולקות. זה לא אומר שמותר לטוס${build ? " או לבנות" : ""} כאן.</p>`}
    ${miss.length ? `<p class="fine avn-bad">לא נטענו: ${esc(miss.map(labelOf).join(", "))}. ייתכן שיש כאן רשומות נוספות.</p>` : ""}
    ${over ? `<p class="fine">${over === 1 ? "רשומה אחת נוספת מוסתרת" : over + " רשומות נוספות מוסתרות"} לפי הגובה שבחרתם. <button type="button" class="link" data-do="all">הצגת הכול</button></p>` : ""}
    ${[...plans.values()].map(({ p, src }) => `<p class="fine avn-plan"><b>${esc(p.kind)}.</b> ${esc(p.warning)}<br>מקור הקווים: ${esc([...src].join("; "))}.</p>`).join("")}
    ${plans.size ? `<p class="fine"><b>${NOT_PERMIT}</b>${many > 1 ? ` בנקודה הזו ${many} מישורי גובה, וכולם מופיעים כאן. לפי התכנית הנמוך מביניהם קובע.` : ""}</p>` : ""}
    ${html.slice(0, CAP).join("")}${n > CAP ? `<details><summary>עוד ${n - CAP}</summary>${html.slice(CAP).join("")}</details>` : ""}
    ${B.length ? `<details class="avn-more"><summary>ליד הנקודה או בקו המבט: ${B.length}</summary><p class="fine">לא נמצאים בנקודה שלחצתם. במפה מוטה רואים אותם מאחוריה או לפניה.</p>${B.map(([file, f], i) => item(file, f, n + i)).join("")}</details>` : ""}</div>`;
  $("avn-card-body").querySelectorAll(".avn-it").forEach((el) => {
    const r = all[+el.dataset.i], go = () => { if (!sel || sel.f !== r[1]) select(...r); };
    el.firstElementChild.addEventListener("pointerenter", (ev) => { if (ev.pointerType === "mouse") go(); });
    el.firstElementChild.addEventListener("focus", go);
    el.firstElementChild.addEventListener("click", go);
    const cut = el.querySelector(".avn-cut");
    if (cut) cut.addEventListener("toggle", () => { if (cut.open) showCut(cut, r[0], r[1].properties); });
  });
  $("avn-card").hidden = false;
  if (n) select(...A[0]); else select(null);
}
export const shown = () => bodies;   // for checks of their height in the browser
export function hide() { const c = $("avn-card"); if (c) c.hidden = true; if (sel) select(null); }

// ---------- search: a code ("LLP08") or a name, from the files already read ----------
const CODES = { p: ["restricted_areas", "nature_areas", "offshore_rigs"], r: ["restricted_areas"], d: ["restricted_areas"], u: ["drone_prohibited_areas"], a: ["lla_drone_activities"] };
const asked = new Set();   // files a search already waits for
const tight = (s) => norm(s).replace(/ /g, "");
/** Records for the search box, codes first. A typed code reads the file it belongs to; `done` is called when it came. */
export function find(q, done) {
  const k = tight(q), m = /^ll([prdua])\d/.exec(k), words = norm(q).split(" ").filter(Boolean), out = [];
  if (!map || k.length < 3) return [];
  if (m) for (const f of CODES[m[1]]) if (!fcs.has(f) && !asked.has(f) && (st.get(f) || {}).s !== "fail") { asked.add(f); read(f).then(done, () => {}).finally(() => asked.delete(f)); }
  for (const [name, fc] of fcs) for (const f of fc.features) {
    const code = tight(f.properties.designator), nm = norm(f.properties.name), w = ` ${nm} `;
    const best = code === k ? 0 : code.startsWith(k) && k.length > 3 ? 1 : nm && words.every((x) => x.length > 1 && w.includes(" " + x)) ? 2 : -1;
    if (best >= 0) out.push({ best, name: f.properties.name && f.properties.name !== f.properties.designator ? `${f.properties.name} (${f.properties.designator})` : String(f.properties.designator), sub: `${f.properties.kind} · ${limitsText(f) || "תעופה"}`, run: () => go(name, f) });
  }
  return out.sort((a, b) => a.best - b.best);
}
function go(name, f) {
  const file = main(name), S = setOf(file), [w, s, e, n] = f.box;
  show.add(file);
  if (!under(f.properties)) setHeight(Infinity);
  set(S, true); touch();
  card(new Map([[f, name]]), new Map(), 0);
  if (hooks.at) hooks.at({ lng: (w + e) / 2, lat: (s + n) / 2 });
  map.fitBounds([[w, s], [e, n]], { padding: small.matches ? 50 : 120, maxZoom: 13, pitch: map.getPitch(), bearing: map.getBearing() });
}

// ---------- link: avn=on:ra.cz;n:<files turned off>;y:<files turned on>;f:<sets without bodies>;h:<up to, feet> ----------
const CODE = [...FILE.keys()];
export function getState() {
  if (!on.size) return null;
  const pickd = (def) => CODE.filter((k) => FILE.get(k)[3] === def && show.has(k) !== !!def).join(".");
  return { on: SETS.filter((S) => on.has(S.id)).map((S) => S.id).join("."), n: pickd(1), y: pickd(0), f: [...flat].filter((k) => on.has(k)).join("."), h: upTo === Infinity ? null : upTo };
}
export function setState(s) {
  for (const k of String(s.f || "").split(".")) if (SETS.some((S) => S.id === k && S.d3)) flat.add(k);
  for (const k of String(s.n || "").split(".")) if (FILE.has(k)) show.delete(k);
  for (const k of String(s.y || "").split(".")) if (FILE.has(k)) show.add(k);
  if (LEVELS.includes(+s.h)) upTo = +s.h;
  const ids = String(s.on || "").split(".");
  for (const S of SETS) if (ids.includes(S.id)) set(S, true);   // not awaited: a slow OVER would hold back the rest of the link
}

export function init(m, h = {}) {
  map = m; hooks = h;
  for (const S of SETS) { build(S); panel(S); }
  $("avn-card-x").onclick = hide;
  $("avn-card-body").addEventListener("click", act);
  $("avn-bar").addEventListener("click", act);
  // the rain radar's player sits in the same place: the bar stands on it, whatever its height
  new ResizeObserver(() => { const h = $("rr-bar").offsetHeight; if (h) document.documentElement.style.setProperty("--rr-h", h + "px"); }).observe($("rr-bar"));
  $("avn-bar-x").onclick = () => { picked = !keyOpen(); status(); };
  small.addEventListener("change", () => { if (on.size) status(); });
  $("avn-h").max = LEVELS.length - 1;
  $("avn-h").oninput = (e) => setHeight(LEVELS[+e.target.value]);
  // another card's click, "ניקוי" and the like hide the card by its attribute: the outline goes with it
  new MutationObserver(() => { if ($("avn-card").hidden && sel) select(null); }).observe($("avn-card"), { attributes: true, attributeFilter: ["hidden"] });
  // the layers panel redraws its chips: their loading sign again
  new MutationObserver(() => { if (on.size) status(); }).observe($("ly-chips"), { childList: true });
  map.on("terrain", () => { if (on.size) solid(); });
  map.on("pitch", () => { if (on.size && tilted() !== wasUp) { fills(); SETS.filter((S) => S.d3).forEach(note3); } });
  map.on("moveend", () => { if (!on.size) return; SETS.filter((S) => S.d3).forEach(note3); gather(); near().catch((e) => console.warn("aviation 3D", e)); });
}

/** What a row draws now, for the download of what the map shows (viewexport.js): the source's own records, those the height slider hides left out. */
export function forCut(id) {
  const S = SETS.find((x) => x.id === id), files = S.files.filter(([f]) => want(f, S)).map(([f]) => f), names = files.flatMap(drawn), have = names.filter((n) => fcs.has(n));
  return { missing: names.length - have.length, credit: S.credit || CREDIT, notes: S.plan ? [NOT_PERMIT, "הנוסח המחייב הוא התכנית עצמה."] : ["המידע " + NOT_NAV + "."],
    features: have.flatMap((n) => fcs.get(n).features.filter((f) => under(f.properties)).map((f) => {
      const { _lo, ...p } = f.properties;
      return { type: "Feature", properties: { "שכבה": labelOf(main(n)), ...p }, geometry: f.geometry };
    })) };
}
