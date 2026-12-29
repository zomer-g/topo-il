// Airspace layers ("תעופה" in the layers panel), link key "avn": the 19 files of OVER's project "תעופה לעם"
// (https://www.over.org.il/projects/aviation), drawn from the Civil Aviation Authority's domestic AIP.
//
// Read from OVER each time a layer is turned on and never copied here, so a new edition arrives by itself. Six rows and
// not nineteen: each row is a subject, its files are switches under it. Not data plugins: a plugin is one address and one
// row, and heights above the sea need code of our own (airspace3d.js). Never in an embed, like the other gov.il data.
//
// Nothing here was checked by a person: records marked "review" are dashed, and their card says why.
// Bodies in the air (3D): only the prohibited, restricted and danger areas for now (Guy, 2026-12-29, wants to see a trial first).
import { $, notify } from "./util.js";
import { touch } from "./state.js";
import { addLayerIds } from "./layerpanel.js";
import { ears, joined } from "./bldmodels.js";
import { body, layer as layer3d, pick } from "./airspace3d.js";

const API = "https://www.over.org.il/api/aviation/layers/";
export const PAGE = "https://www.over.org.il/projects/aviation";
const CREDIT = `<a href="${PAGE}" target="_blank" rel="noopener">רשות התעופה האזרחית, דרך תעופה לעם</a>`;
const MAX = 5 * 1024 * 1024, FONT = ["Noto Sans Regular"], ID3 = "x-avn-3d";

// files: [name, its label, colour (or a match on "kind": [[kind, colour], ...]), on by default]. A route's file takes its points with it.
const KIND = (pairs, other) => ["match", ["get", "kind"], ...pairs.flat(), other];
const RA = [["אזור אסור לטיסה", "#d32f2f"], ["אזור מוגבל", "#e67700"], ["אזור מסוכן", "#7b1fa2"]];
const CZ = [["CTR", "#1565c0"], ["ATZ", "#00838f"], ["CTA", "#5e35b1"]];
export const SETS = [
  { id: "ra", name: "אזורים אסורים, מוגבלים ומסוכנים", d3: true, files: [["restricted_areas", "", RA, 1]] },
  { id: "cz", name: "אזורי פיקוח", files: [["control_zones", "CTR, ATZ ו-CTA", CZ, 1], ["tma", "TMA", "#283593", 1],
    ["fir", "FIR", "#455a64", 0], ["published_lines", "קווי הגבלה וגבולות", "#b71c1c", 0]] },
  { id: "dr", name: "כטב\"ם ורחפנים", files: [["drone_prohibited_areas", "אסור לכטב\"ם קטן", "#c2185b", 1],
    ["drone_flying_areas", "אזורי טיסה לכטב\"ם", "#2e7d32", 1], ["lla_drone_activities", "פעילויות רחפנים (LLA)", "#ef6c00", 1]] },
  { id: "na", name: "הגבלות טיסה בשמורות טבע", files: [["nature_areas", "", "#558b2f", 1]] },
  { id: "fd", name: "שדות תעופה ומנחתים", files: [["airfields", "שדות תעופה ומנחתים", "#1a237e", 1], ["helipads", "מנחתי מסוקים", "#ad1457", 1],
    ["runways", "מסלולים", "#37474f", 1], ["offshore_rigs", "אסדות ימיות", "#bf360c", 1]] },
  { id: "rt", name: "נתיבי טיסה", files: [["cvfr_routes", "CVFR", "#0277bd", 1, "cvfr_points"],
    ["light_aviation_routes", "תעופה ספורטיבית", "#ef6c00", 0, "light_aviation_points"], ["ifr_routes", "IFR", "#6a1b9a", 0, "ifr_points"]] },
];
const FILE = new Map(SETS.flatMap((S) => S.files.map((f) => [f[0], f])));
const NOT_NAV = "לא לניווט ולא לתכנון טיסה";

let map = null, flat3 = false;       // flat3: the viewer turned the bodies off
const on = new Set();                // set ids shown
const show = new Set(SETS.flatMap((S) => S.files.filter((f) => f[3]).map((f) => f[0])));   // files ticked inside the sets
const data = new Map();              // file -> a promise of its GeoJSON, kept for the visit
let bodies = [];

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const drawn = (file) => (FILE.get(file)[4] ? [file, FILE.get(file)[4]] : [file]);   // a route and its points
const parts = (file) => ["fill", "line", "dash", "pt", "lbl"].map((t) => `x-avn-${file}-${t}`);
const colorOf = (file, kind) => { const c = FILE.get(file)[2]; return typeof c === "string" ? c : (c.find((x) => x[0] === kind) || c[0])[1]; };

function read(file) {
  if (data.has(file)) return data.get(file);
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 20000);
  const p = fetch(API + file + ".geojson", { signal: ctl.signal, credentials: "omit", referrerPolicy: "no-referrer" }).then(async (r) => {
    if (!r.ok) throw new Error("השרת ענה " + r.status);
    const text = await r.text();
    if (text.length > MAX) throw new Error("הקובץ גדול מדי");
    const j = JSON.parse(text);
    if (!j || !Array.isArray(j.features)) throw new Error("תשובה לא צפויה");
    j.features = j.features.filter((f) => f && f.properties && f.geometry);   // three LLA records have no place
    j.features.forEach((f, i) => { f.id = i; });
    return j;
  }).finally(() => clearTimeout(t));
  data.set(file, p);
  p.catch(() => data.delete(file));   // so that a second try asks again
  return p;
}

// ---------- the map ----------
function firstSymbol() { for (const l of map.getStyle().layers) if (l.type === "symbol" && !l.id.startsWith("x-")) return l.id; return undefined; }
/** One name per area, at the middle of its largest outline: a polygon's own label repeats in every tile. */
function names(fc) {
  return { type: "FeatureCollection", features: fc.features.map((f) => {
    const g = f.geometry;
    if (g.type === "Point") return f;
    if (!/Polygon$/.test(g.type)) return null;
    const area = (r) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0));
    const r = (g.type === "Polygon" ? [g.coordinates] : g.coordinates).map((p) => p[0]).sort((a, b) => area(b) - area(a))[0];
    const x = r.map((p) => p[0]), y = r.map((p) => p[1]);
    return { type: "Feature", properties: { designator: f.properties.designator }, geometry: { type: "Point",
      coordinates: [(Math.min(...x) + Math.max(...x)) / 2, (Math.min(...y) + Math.max(...y)) / 2] } };
  }).filter(Boolean) };
}
const want = (file, S) => on.has(S.id) && show.has(file);
async function draw(file, S) {
  const main = FILE.get(file), c = typeof main[2] === "string" ? main[2] : KIND(main[2], main[2][0][1]);
  for (const name of drawn(file)) {
    const fc = await read(name), id = "x-avn-" + name;
    if (!want(file, S) || map.getSource(id)) continue;
    map.addSource(id, { type: "geojson", data: fc, attribution: CREDIT });
    const [fill, line, dash, pt, lbl] = parts(name), before = firstSymbol(), kinds = new Set(fc.features.map((f) => f.geometry.type));
    const review = ["==", ["get", "status"], "review"], area = [...kinds].some((k) => /Polygon$/.test(k)), lines = kinds.has("LineString") || kinds.has("MultiLineString");
    const width = ["interpolate", ["linear"], ["zoom"], 7, 1, 12, 2.4];
    if (area) map.addLayer({ id: fill, type: "fill", source: id, filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": c, "fill-opacity": 0.14 } }, before);
    if (area || lines) {
      map.addLayer({ id: line, type: "line", source: id, filter: ["all", ["!=", ["geometry-type"], "Point"], ["!", review]], paint: { "line-color": c, "line-width": width, "line-opacity": 0.9 } }, before);
      map.addLayer({ id: dash, type: "line", source: id, filter: ["all", ["!=", ["geometry-type"], "Point"], review], paint: { "line-color": c, "line-width": width, "line-opacity": 0.9, "line-dasharray": [3, 2] } }, before);
    }
    const routePoint = name !== file, minzoom = routePoint ? 9 : 0;
    if (kinds.has("Point")) map.addLayer({ id: pt, type: "circle", source: id, minzoom, filter: ["==", ["geometry-type"], "Point"],
      paint: { "circle-color": ["case", review, "#ffffff", c], "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, routePoint ? 2.5 : 4, 13, routePoint ? 4.5 : 7],
        "circle-stroke-color": ["case", review, c, "#ffffff"], "circle-stroke-width": 1.5 } });
    if (area || kinds.has("Point")) {
      map.addSource(id + "-n", { type: "geojson", data: names(fc) });
      map.addLayer({ id: lbl, type: "symbol", source: id + "-n", minzoom: kinds.has("Point") ? 10 : name === "nature_areas" ? 11 : 8.5,
        layout: { "text-field": ["coalesce", ["get", kinds.has("Point") ? "name" : "designator"], ["get", "designator"], ""], "text-font": FONT, "text-size": 11,
          "text-offset": kinds.has("Point") ? [0, 1.1] : [0, 0], "text-anchor": kinds.has("Point") ? "top" : "center" },
        paint: { "text-color": c, "text-halo-color": "#ffffff", "text-halo-width": 1.4 } });
    }
  }
}
function undraw(file) {
  for (const name of drawn(file)) {
    for (const id of parts(name)) if (map.getLayer(id)) map.removeLayer(id);
    for (const s of ["x-avn-" + name, `x-avn-${name}-n`]) if (map.getSource(s)) map.removeSource(s);
  }
}
async function sync(S) {
  const jobs = S.files.map(([file]) => (want(file, S) ? draw(file, S) : undraw(file)));
  panel(S);
  try { await Promise.all(jobs); if (S.d3) await solid(S); }
  catch (e) {
    console.warn("aviation", S.id, e);
    if (!on.has(S.id)) return;
    on.delete(S.id);
    S.files.forEach(([file]) => undraw(file));
    if (S.d3) solid(S);
    panel(S);
    notify(`לא הצלחנו לטעון את "${S.name}" מגרסאות לעם`, { type: "error", action: { label: "ניסיון חוזר", fn: () => set(S, true) } });
  }
}
/** The bodies follow the set, the switch and the terrain; the footprint under them gets fainter while they stand. */
async function solid(S) {
  const yes = on.has(S.id) && !flat3;
  if (yes && !bodies.length) {
    const tri = (r) => ears(joined(r)), out = [];
    for (const [file] of S.files) for (const f of (await read(file)).features) {
      const b = body(f, tri);
      if (b) out.push(Object.assign(b, { f, file, color: colorOf(file, f.properties.kind), dashed: f.properties.status === "review" }));
    }
    bodies = out;
  }
  const still = on.has(S.id) && !flat3;
  if (still && !map.getLayer(ID3)) map.addLayer(layer3d(map, ID3, () => bodies));
  if (!still && map.getLayer(ID3)) map.removeLayer(ID3);
  for (const [file] of S.files) { const l = parts(file)[0]; if (map.getLayer(l)) map.setPaintProperty(l, "fill-opacity", still && map.terrain ? 0.05 : 0.14); }
  note3();
}

// ---------- the panel ----------
function legend(S) {
  return S.files.filter((f) => show.has(f[0])).flatMap((f) => (typeof f[2] === "string" ? [[f[1] || S.name, f[2]]] : f[2]))
    .map(([n, c]) => `<span><i class="pl-sw" style="--c:${c}"></i>${esc(n)}</span>`).join("") + '<span><i class="avn-dash"></i>דורש בדיקה</span>';
}
function build(S) {
  const box = $(`avn-${S.id}-opts`);
  box.innerHTML = (S.d3 ? `<label class="chk"><input type="checkbox" id="avn-3d" checked> גופים תלת-ממדיים לפי גבולות הגובה</label>
      <p class="fine" id="avn-3d-note" hidden></p><div class="actions"><button type="button" class="btn ghost" id="avn-tilt" hidden>הטיית המפה</button></div>` : "")
    + (S.files.length > 1 ? S.files.map((f) => `<label class="chk"><input type="checkbox" data-file="${f[0]}"> ${esc(f[1])}</label>`).join("") : "")
    + `<div class="sat-classes" data-legend></div>
      <p class="fine"><b>${NOT_NAV}</b></p>
      <p class="fine">לחיצה על המפה במצב חקירה מציגה את הפרטים. המידע חולץ אוטומטית מהפמ"ת, ושום רשומה לא אושרה בידי אדם.</p>
      <p class="fine">מקור: <a href="${PAGE}" target="_blank" rel="noopener">רשות התעופה האזרחית, דרך תעופה לעם</a></p>`;
  box.querySelectorAll("[data-file]").forEach((i) => { i.onchange = () => { if (i.checked) show.add(i.dataset.file); else show.delete(i.dataset.file); hide(); sync(S); touch(); }; });
  $("avn-" + S.id).onchange = (e) => { set(S, e.target.checked); touch(); };
  addLayerIds("avn-" + S.id, S.files.flatMap(([f]) => drawn(f).flatMap(parts)));
}
function panel(S) {
  $("avn-" + S.id).checked = on.has(S.id);
  const box = $(`avn-${S.id}-opts`);
  box.hidden = !on.has(S.id);
  box.querySelectorAll("[data-file]").forEach((i) => { i.checked = show.has(i.dataset.file); });
  box.querySelector("[data-legend]").innerHTML = legend(S);
}
function note3() {
  const n = $("avn-3d-note"), t = $("avn-tilt"), live = on.has("ra") && !flat3;
  $("avn-3d").checked = !flat3;
  n.textContent = !live ? "" : !map.terrain ? "הגופים מוצגים כשהתלת-ממד של המפה פועל (הכפתור 3D)." : map.getPitch() < 25 ? "מלמעלה רואים רק את השטח. הטו את המפה כדי לראות את הגבהים." : "";
  n.hidden = !n.textContent;
  t.hidden = !(live && map.terrain && map.getPitch() < 25);
}
function set(S, yes) { if (yes) on.add(S.id); else { on.delete(S.id); hide(); } return sync(S); }

// ---------- the click card ----------
const ROWS = [["lower", "תחתית"], ["upper", "תקרה"], ["altitude", "גובה הנתיב"], ["elevation", "גובה השדה"], ["limits_note", "הערה לגבולות"], ["activity_hours", "שעות פעילות"],
  ["season", "עונה"], ["applies_to", "חל על"], ["exceptions", "חריגים"], ["coordination", "תיאום"], ["effective_from", "בתוקף מ"], ["amendment", "מהדורה"]];
function item(file, p) {
  const st = p.status === "matched" ? "תואם למקור נוסף (הצלבה אוטומטית)" : p.status === "review" ? "דורש בדיקה" + (p.review_reasons ? ": " + p.review_reasons : "") : "לא נבדק מול מקור נוסף";
  const src = /^https:\/\//.test(p.source_url || "") ? `<a href="${esc(p.source_url)}" target="_blank" rel="noopener">${esc(p.source_title || "המסמך")}${p.source_page ? `, עמוד ${esc(p.source_page)}` : ""} ↗</a>` : esc(p.source_title);
  const extra = p.upper_ref === "pressure" ? "מפלס טיסה נמדד לפי לחץ האוויר, ולכן הגובה שמצויר במפה מקורב."
    : p.upper_ref === "unlimited" && FILE.get(file) && !flat3 && map.terrain ? "במפה הגוף נמוג כלפי מעלה, כי אין לו תקרה." : "";
  const date = (v) => (/^\d{4}-\d\d-\d\d$/.test(v) ? v.split("-").reverse().map(Number).join(".") : v);
  return `<section class="ov-sec"><b class="ov-h"><i class="ov-sw" style="background:${colorOf(FILE.has(file) ? file : main(file), p.kind)}"></i>${esc(p.name || p.designator)}</b>
    <p class="fine">${esc(p.kind)} · <bdi dir="auto">${esc(p.designator)}</bdi></p>
    <dl>${ROWS.filter(([k]) => p[k] != null && p[k] !== "").map(([k, l]) => `<dt>${l}</dt><dd>${esc(date(String(p[k])))}</dd>`).join("")}<dt>מצב הבדיקה</dt><dd>${esc(st)}</dd><dt>מקור</dt><dd>${src}</dd></dl>
    ${extra ? `<p class="fine">${extra}</p>` : ""}</section>`;
}
const main = (name) => [...FILE.keys()].find((k) => drawn(k).includes(name));
export function onMapClick(e) {
  hide();
  if (!on.size) return false;
  const hits = new Map(), add = (file, p) => { const k = file + "|" + p.designator + "|" + p.name; if (!hits.has(k)) hits.set(k, [file, p]); };
  // a body under the pointer comes first, then whatever lies on the ground there
  if (map.getLayer(ID3) && map.terrain) for (const h of pick(map, bodies, e.point)) add(h.b.file, h.b.f.properties);
  const files = SETS.filter((S) => on.has(S.id)).flatMap((S) => S.files.filter((f) => show.has(f[0])).flatMap((f) => drawn(f[0]))), pad = 5;
  const at = (ids, box) => { ids = ids.filter((id) => map.getLayer(id)); return ids.length ? map.queryRenderedFeatures(box, { layers: ids }) : []; };
  const fs = [...at(files.flatMap((f) => parts(f).slice(1, 4)), [[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]]), ...at(files.map((f) => parts(f)[0]), e.point)]
    .sort((a, b) => (b.layer.type === "circle") - (a.layer.type === "circle"));
  for (const f of fs) add(f.layer.id.replace(/^x-avn-|-(fill|line|dash|pt)$/g, ""), f.properties);
  if (!hits.size) return false;
  const all = [...hits.values()].map((h) => item(...h)), rest = all.slice(3);
  $("avn-card-body").innerHTML = `<div dir="rtl"><p class="fine"><b>${NOT_NAV}</b>${all.length > 1 ? ` · ${all.length} רשומות במקום הזה` : ""}</p>${all.slice(0, 3).join("")}
    ${rest.length ? `<details><summary>עוד ${rest.length}</summary>${rest.join("")}</details>` : ""}</div>`;
  $("avn-card").hidden = false;
  return true;
}
export const shown = () => bodies;   // for checks of their height in the browser
export function hide() { const c = $("avn-card"); if (c) c.hidden = true; }

// ---------- link: avn=on:ra.cz;n:<files turned off>;y:<files turned on>;f:1 (no bodies) ----------
const CODE = [...FILE.keys()];
export function getState() {
  if (!on.size) return null;
  const pickd = (def) => CODE.filter((k) => FILE.get(k)[3] === def && show.has(k) !== !!def).join(".");
  return { on: SETS.filter((S) => on.has(S.id)).map((S) => S.id).join("."), n: pickd(1), y: pickd(0), f: flat3 && on.has("ra") ? 1 : null };
}
export async function setState(s) {
  flat3 = s.f == 1;
  for (const k of String(s.n || "").split(".")) if (FILE.has(k)) show.delete(k);
  for (const k of String(s.y || "").split(".")) if (FILE.has(k)) show.add(k);
  const ids = String(s.on || "").split(".");
  await Promise.all(SETS.filter((S) => ids.includes(S.id)).map((S) => set(S, true)));
}

export function init(m) {
  map = m;
  for (const S of SETS) { build(S); panel(S); }
  const S3 = SETS.find((S) => S.d3);
  $("avn-3d").onchange = (e) => { flat3 = !e.target.checked; solid(S3); touch(); };
  $("avn-tilt").onclick = () => map.easeTo({ pitch: 60 });
  $("avn-card-x").onclick = hide;
  map.on("terrain", () => solid(S3).catch(() => {}));
  map.on("moveend", note3);
}
