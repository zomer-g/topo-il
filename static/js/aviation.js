// Airspace layers ("תעופה" in the layers panel), link key "avn": the 19 files of OVER's project "תעופה לעם"
// (https://www.over.org.il/projects/aviation), drawn from the Civil Aviation Authority's domestic AIP.
//
// Read from OVER each time a layer is turned on and never copied here, so a new edition arrives by itself. Six rows and
// not nineteen: each row is a subject, its files are switches under it. Not data plugins: a plugin is one address and one
// row, and heights above the sea need code of our own (airspace3d.js). Never in an embed, like the other gov.il data.
//
// Nothing here was checked by a person: records marked "review" are dashed, and their card says why.
// Bodies in the air (3D): every area with two limits. A ceiling "above the sea" is level; one "above the ground" (nature
// areas, drones) follows it, and those are built from the terrain's heights only for what is in sight, from zoom NEAR.
// Seen from straight above a ceiling is drawn kilometres off its area's border, so bodies fade in between 25 and 35 degrees.
//
// Every file loads, draws and fails alone: one that did not come is tried again, then named on the map, and stays in the
// link. An empty map must never pass for "nothing here" while a file is on its way or missing.
import { $, call } from "./util.js";
import { touch } from "./state.js";
import { addLayerIds, sign } from "./layerpanel.js";
import { ears, joined } from "./bldmodels.js";
import { body, shell, limits, layer as layer3d, pick } from "./airspace3d.js";

const API = "https://www.over.org.il/api/aviation/layers/";
export const PAGE = "https://www.over.org.il/projects/aviation";
const CREDIT = `<a href="${PAGE}" target="_blank" rel="noopener">רשות התעופה האזרחית, דרך תעופה לעם</a>`;
const MAX = 5 * 1024 * 1024, FONT = ["Noto Sans Regular"], ID3 = "x-avn-3d";

// files: [name, its label, colour (or a match on "kind": [[kind, colour], ...]), on by default, points or null, bare]. A route's file takes its
// points with it. bare: an outline with no filling, for areas a flight is asked for in: a filled green one read as "allowed here".
const KIND = (pairs, other) => ["match", ["get", "kind"], ...pairs.flat(), other];
const RA = [["אזור אסור לטיסה", "#d32f2f"], ["אזור מוגבל", "#e67700"], ["אזור מסוכן", "#7b1fa2"]];
const CZ = [["CTR", "#1565c0"], ["ATZ", "#00838f"], ["CTA", "#5e35b1"]];
export const SETS = [
  { id: "ra", name: "אזורים אסורים, מוגבלים ומסוכנים", d3: true, files: [["restricted_areas", "", RA, 1]] },
  { id: "cz", name: "אזורי פיקוח", d3: true, alpha: .11, files: [["control_zones", "CTR, ATZ ו-CTA", CZ, 1], ["tma", "TMA", "#283593", 1],
    ["fir", "FIR", "#455a64", 0], ["published_lines", "קווי הגבלה וגבולות", "#b71c1c", 0]] },
  { id: "dr", name: "כטב\"ם ורחפנים", d3: true, alpha: .16, files: [["drone_prohibited_areas", "אסור לכטב\"ם קטן", "#c2185b", 1],
    ["drone_flying_areas", "אזורי טיסה לכטב\"ם (נדרש אישור)", "#5c6bc0", 1, null, true], ["lla_drone_activities", "פעילויות רחפנים (LLA)", "#ef6c00", 1]] },
  { id: "na", name: "הגבלות טיסה בשמורות טבע", d3: true, alpha: .22, files: [["nature_areas", "", "#558b2f", 1]] },
  { id: "fd", name: "שדות תעופה ומנחתים", files: [["airfields", "שדות תעופה ומנחתים", "#1a237e", 1], ["helipads", "מנחתי מסוקים", "#ad1457", 1],
    ["runways", "מסלולים", "#37474f", 1], ["offshore_rigs", "אסדות ימיות", "#bf360c", 1]] },
  { id: "rt", name: "נתיבי טיסה", files: [["cvfr_routes", "CVFR", "#0277bd", 1, "cvfr_points"],
    ["light_aviation_routes", "תעופה ספורטיבית", "#ef6c00", 0, "light_aviation_points"], ["ifr_routes", "IFR", "#6a1b9a", 0, "ifr_points"]] },
];
const FILE = new Map(SETS.flatMap((S) => S.files.map((f) => [f[0], f])));
const NOT_NAV = "לא לניווט ולא לתכנון טיסה";

let map = null;
const flat = new Set();              // sets whose bodies the viewer turned off
const on = new Set();                // set ids shown
const show = new Set(SETS.flatMap((S) => S.files.filter((f) => f[3]).map((f) => f[0])));   // files ticked inside the sets
const data = new Map();              // file -> a promise of its GeoJSON, kept for the visit
const got = new Map();               // file -> its GeoJSON, once here
const busy = new Set();              // files being loaded now
const state = new Map();             // file -> "wait" | "bad"; none: drawn, or not asked for
const RETRY_MS = 4000, SLOW_MS = 5000;
const opac = new Map();              // set id -> the ◐ slider's factor
let bodies = [];                     // what is drawn now
const made = new Map();              // file -> its level bodies
const shells = new Map();            // feature -> its ground-following body (null: being built or failed)
const since = new Map();             // file -> when it was asked for
const PITCH = 25;                    // degrees: below it only the areas on the ground
const NEAR = 10, SHELL_DEM = 11, MAX_TRI = matchMedia("(pointer: coarse)").matches || innerWidth < 768 ? 150000 : 450000, MAX_AT_ONCE = 24;
const LOW = new Set(["nature_areas", "drone_prohibited_areas"]);   // their ceilings follow the ground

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
    j.lost = j.features.filter((f) => f && f.properties && !f.geometry).map((f) => f.properties.designator).filter(Boolean);
    j.features = j.features.filter((f) => f && f.properties && f.geometry);   // three LLA records have no place
    j.features.forEach((f, i) => { f.id = i; });
    got.set(file, j);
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
    if (area) map.addLayer({ id: fill, type: "fill", source: id, filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": c, "fill-opacity": ground(name, S) } }, before);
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
  told.delete(file);
}
/** A set as it should be now: its files drawn, asked for, or taken off. Never waits for OVER. */
function sync(S) {
  for (const [file] of S.files) if (want(file, S)) load(file, S); else { undraw(file); state.delete(file); }
  solid();
  signs();
}
/** One file, by itself: loaded and drawn, tried once more by itself, and marked when it did not come. */
async function load(file, S) {
  if (busy.has(file) || (!state.has(file) && map.getSource("x-avn-" + file))) return;
  busy.add(file);
  state.set(file, "wait");
  since.set(file, Date.now());
  signs();
  for (let k = 0; ; k++) {
    try { await draw(file, S); if (want(file, S)) state.delete(file); break; }
    catch (e) {
      console.warn("aviation", file, e);
      if (k || !want(file, S)) { if (want(file, S)) state.set(file, "bad"); break; }
      await new Promise((r) => setTimeout(r, RETRY_MS));
      if (!want(file, S)) break;
    }
  }
  busy.delete(file);
  if (!want(file, S)) { undraw(file); state.delete(file); }
  solid();
  signs();
}
const stands = (S) => S.d3 && on.has(S.id) && !flat.has(S.id);
const bare = (file) => !!FILE.get(file)[5];
const extra = (S, file, f) => ({ f, file, set: S.id, alpha: bare(file) ? 0 : S.alpha, color: colorOf(file, f.properties.kind), dashed: f.properties.status === "review" });
/** How much the bodies show at this tilt: 0 from above, all of them from 35 degrees, in tenths. */
const tilted = () => Math.round(Math.min(1, Math.max(0, (map.getPitch() - PITCH) / 10)) * 10) / 10;
/** The filling of an area on the ground: fainter while its body stands over it. */
function ground(file, S) {
  if (bare(file)) return 0.01;   // not 0, so that a click inside still finds it
  const k = stands(S) && map.terrain ? tilted() : 0, v = +(0.14 - 0.09 * k).toFixed(3);
  return k && LOW.has(file) ? ["step", ["zoom"], 0.14, NEAR, v] : v;
}
const told = new Map();              // file -> the filling last set, so that the ◐ slider's own value is not undone
/** The bodies follow the sets, their switches, the tilt and the terrain. Only what is here already; load() calls again. */
function solid() {
  for (const S of SETS.filter(stands)) for (const [file] of S.files) if (want(file, S) && got.has(file) && !made.has(file)) {
    const tri = (r) => ears(joined(r));
    made.set(file, got.get(file).features.map((f) => { const b = body(f, tri); return b && Object.assign(b, extra(S, file, f)); }).filter(Boolean));
  }
  gather();
  const yes = SETS.some(stands);
  if (yes && !map.getLayer(ID3)) map.addLayer(layer3d(map, ID3, () => bodies, (b) => tilted() * (opac.get(b.set) ?? 1)));
  if (!yes && map.getLayer(ID3)) map.removeLayer(ID3);
  faint();
  near().catch((e) => console.warn("aviation 3D", e));
}
function faint() {
  for (const S of SETS) if (S.d3) {
    for (const [file] of S.files) {
      const l = parts(file)[0];
      if (!map.getLayer(l)) continue;
      const v = ground(file, S), k = JSON.stringify(v);
      if (told.get(file) !== k) { told.set(file, k); map.setPaintProperty(l, "fill-opacity", v); }
    }
    note3(S);
  }
}
function gather() {
  const was = new Set(bodies), shown3 = SETS.filter(stands).flatMap((S) => S.files.filter(([f]) => want(f, S)).map(([f]) => f));
  bodies = shown3.flatMap((f) => made.get(f) || []);
  if (map.getZoom() >= NEAR) for (const b of shells.values()) if (b && shown3.includes(b.file)) bodies.push(b);
  for (const b of bodies) was.delete(b);
  const gl = map.painter.context.gl;
  for (const b of was) { if (b.buf) b.buf.forEach((x) => gl.deleteBuffer(x)); b.buf = b.M = null; }
  map.triggerRepaint();
}
/** Ground-following bodies for the areas in sight, the nearest to the middle first; the far ones are let go. */
let job = 0;
async function near() {
  const me = ++job, sets = SETS.filter(stands);
  if (!map.terrain || map.getZoom() < NEAR || !sets.length || !tilted()) return;
  const v = map.getBounds(), c = map.getCenter(), todo = [], k = Math.cos(c.lat * Math.PI / 180);
  for (const S of sets) for (const [file] of S.files) if (want(file, S) && got.has(file)) for (const f of got.get(file).features) {
    if (!(limits(f.properties) || {}).above) continue;
    if (!f.box) { const p = (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).flat(2), x = p.map((q) => q[0]), y = p.map((q) => q[1]); f.box = [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]; }
    const [w, s, e, n] = f.box;
    if (w > v.getEast() || e < v.getWest() || s > v.getNorth() || n < v.getSouth()) continue;
    todo.push({ S, file, f, d: Math.hypot(Math.max(w - c.lng, 0, c.lng - e) * k, Math.max(s - c.lat, 0, c.lat - n)) });
  }
  if (me !== job) return;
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
    for (const t of part) { const b = shells.get(t.f); if (b) { keep.add(t.f); tris += b.T.length / 15; } }
    gather();
    await new Promise((r) => setTimeout(r));
    if (me !== job) return;
  }
  for (const f of shells.keys()) if (!keep.has(f)) shells.delete(f);
  gather();
}

// ---------- the panel ----------
function legend(S) {
  return S.files.filter((f) => show.has(f[0])).flatMap((f) => (typeof f[2] === "string" ? [[f[1] || S.name, f[2]]] : f[2]))
    .map(([n, c]) => `<span><i class="pl-sw${S.files.some((f) => f[2] === c && f[5]) ? " avn-bare" : ""}" style="--c:${c}"></i>${esc(n)}</span>`).join("") + '<span><i class="avn-dash"></i>דורש בדיקה</span>';
}
function build(S) {
  const box = $(`avn-${S.id}-opts`);
  box.innerHTML = (S.d3 ? `<label class="chk"><input type="checkbox" id="avn-3d-${S.id}" checked> גופים תלת-ממדיים לפי גבולות הגובה</label>
      <p class="fine" id="avn-3d-note-${S.id}" hidden></p><div class="actions"><button type="button" class="btn ghost" id="avn-tilt-${S.id}" hidden>הטיית המפה</button></div>` : "")
    + (S.files.length > 1 ? S.files.map((f) => `<label class="chk"><input type="checkbox" data-file="${f[0]}"> ${esc(f[1])}</label>`).join("") : "")
    + (S.id === "dr" ? `<p class="fine avn-more" id="avn-more"><b>אלה לא כל ההגבלות.</b> גם אזורים אסורים, אזורי פיקוח ושמורות טבע חלים על כטב"ם, והם בשכבות אחרות. <button type="button" class="avn-lnk" id="avn-all">הדלקת כולן</button></p>` : "")
    + `<div class="sat-classes" data-legend></div>
      <p class="fine" id="avn-lost-${S.id}" hidden></p>
      <p class="fine"><b>${NOT_NAV}</b></p>
      <p class="fine">לחיצה על המפה במצב חקירה מציגה את הפרטים. המידע חולץ אוטומטית מהפמ"ת, ושום רשומה לא אושרה בידי אדם.</p>
      <p class="fine">מקור: <a href="${PAGE}" target="_blank" rel="noopener">רשות התעופה האזרחית, דרך תעופה לעם</a></p>`;
  box.querySelectorAll("[data-file]").forEach((i) => { i.onchange = () => { if (i.checked) show.add(i.dataset.file); else show.delete(i.dataset.file); hide(); sync(S); touch(); }; });
  if (S.d3) {
    $("avn-3d-" + S.id).onchange = (e) => { if (e.target.checked) flat.delete(S.id); else flat.add(S.id); solid(); touch(); };
    $("avn-tilt-" + S.id).onclick = () => map.easeTo({ pitch: 60 });
  }
  if (S.id === "dr") $("avn-all").onclick = () => { for (const X of SETS) if (WITH_DRONES.includes(X.id) && !on.has(X.id)) $("avn-" + X.id).click(); };
  $("avn-" + S.id).onchange = (e) => { set(S, e.target.checked); touch(); };
  addLayerIds("avn-" + S.id, S.files.flatMap(([f]) => drawn(f).flatMap(parts)), (k) => { opac.set(S.id, k); map.triggerRepaint(); });
}
const WITH_DRONES = ["ra", "cz", "na"];
function panel(S) {
  $("avn-" + S.id).checked = on.has(S.id);
  const box = $(`avn-${S.id}-opts`);
  box.hidden = !on.has(S.id);
  box.querySelectorAll("[data-file]").forEach((i) => { i.checked = show.has(i.dataset.file); });
  box.querySelector("[data-legend]").innerHTML = legend(S);
  if (S.id === "dr") $("avn-more").hidden = WITH_DRONES.every((k) => on.has(k));
  const lost = S.files.filter(([f]) => show.has(f) && got.has(f)).flatMap(([f]) => got.get(f).lost), n = $("avn-lost-" + S.id);
  n.hidden = !lost.length;
  n.textContent = lost.length ? `${lost.length === 1 ? "רשומה אחת" : lost.length + " רשומות"} בלי מיקום במקור, ולכן לא על המפה: ${lost.join(", ")}.` : "";
}
/** What is on its way and what did not come: beside each row, on its chip, and in one line on the map. */
let timer = null;
const names2 = (how) => SETS.flatMap((S) => { const all = S.files.filter(([f]) => want(f, S)), f = all.filter(([x]) => state.get(x) === how);
  return !f.length ? [] : f.length === all.length ? [S.name] : f.map((x) => x[1]); });
function signs() {
  clearTimeout(timer);
  for (const S of SETS) {
    const st = S.files.filter(([f]) => want(f, S)).map(([f]) => state.get(f));
    sign("avn-" + S.id, st.includes("wait") ? "wait" : st.includes("bad") ? "bad" : "");
    panel(S);
  }
  const box = $("avn-sign"), wait = names2("wait"), bad = names2("bad");
  const age = wait.length ? Date.now() - Math.min(...[...state].filter(([, v]) => v === "wait").map(([f]) => since.get(f))) : 0;
  const soon = wait.length && age < 400, list = (a) => esc(a.slice(0, 2).join(", ") + (a.length > 2 ? ` ועוד ${a.length - 2}` : ""));
  const html = (wait.length && !soon ? `<div class="avn-w"><i></i><span>${age > SLOW_MS ? "גרסאות לעם מגיב לאט. עדיין טוען" : "טוען"}: ${list(wait)}</span>${age > SLOW_MS ? '<button type="button" data-do="stop">ביטול</button>' : ""}</div>` : "")
    + (bad.length ? `<div class="avn-b"><span><b>לא נטען: ${list(bad)}.</b> המפה חלקית.</span><button type="button" data-do="again">ניסיון חוזר</button></div>` : "");
  if (box._h !== html) { box._h = html; box.innerHTML = html; }
  box.hidden = !html;
  if (wait.length && age <= SLOW_MS) timer = setTimeout(signs, soon ? 420 - age : SLOW_MS + 20 - age);
}
function again() { for (const S of SETS) for (const [f] of S.files) if (want(f, S) && state.get(f) === "bad") load(f, S); }
function stop() {
  for (const S of SETS) {
    const all = S.files.filter(([f]) => want(f, S)), w = all.filter(([f]) => state.get(f) === "wait");
    if (!w.length) continue;
    if (w.length === all.length) on.delete(S.id); else for (const [f] of w) show.delete(f);
    panel(S); sync(S);
    $("avn-" + S.id).dispatchEvent(new Event("change", { bubbles: true }));
  }
}
function note3(S) {
  const n = $("avn-3d-note-" + S.id), t = $("avn-tilt-" + S.id), live = stands(S);
  $("avn-3d-" + S.id).checked = !flat.has(S.id);
  n.textContent = !live ? "" : !map.terrain ? "הגופים מוצגים כשהתלת-ממד של המפה פועל (הכפתור 3D)."
    : map.getZoom() < NEAR && S.files.some(([f]) => LOW.has(f) && show.has(f)) ? (S.id === "na" ? "הגופים עוקבים אחרי הקרקע ומופיעים בהתקרבות." : "האזורים האסורים לכטב\"ם עוקבים אחרי הקרקע ומופיעים כגופים בהתקרבות.")
    : map.getPitch() < PITCH ? "מלמעלה רואים רק את השטח. הטו את המפה כדי לראות את הגבהים." : "";
  n.hidden = !n.textContent;
  t.hidden = !(live && map.terrain && map.getPitch() < PITCH);
}
function set(S, yes) {
  if (yes === on.has(S.id) && yes) return;
  if (yes) on.add(S.id); else { on.delete(S.id); hide(); }
  sync(S);
}

// ---------- the click card ----------
const ROWS = [["lower", "תחתית"], ["upper", "תקרה"], ["altitude", "גובה הנתיב"], ["elevation", "גובה השדה"], ["limits_note", "הערה לגבולות"], ["activity_hours", "שעות פעילות"],
  ["season", "עונה"], ["applies_to", "חל על"], ["exceptions", "חריגים"], ["coordination", "תיאום"], ["effective_from", "בתוקף מ"], ["amendment", "מהדורה"]];
function item(file, p) {
  const st = p.status === "matched" ? "תואם למקור נוסף (הצלבה אוטומטית)" : p.status === "review" ? "דורש בדיקה" + (p.review_reasons ? ": " + p.review_reasons : "") : "לא נבדק מול מקור נוסף";
  const src = /^https:\/\//.test(p.source_url || "") ? `<a href="${esc(p.source_url)}" target="_blank" rel="noopener">${esc(p.source_title || "המסמך")}${p.source_page ? `, עמוד ${esc(p.source_page)}` : ""} ↗</a>` : esc(p.source_title);
  const extra = p.upper_ref === "pressure" ? "מפלס טיסה נמדד לפי לחץ האוויר, ולכן הגובה שמצויר במפה מקורב."
    : p.upper_ref === "unlimited" && FILE.get(file) && !flat.has("ra") && map.terrain && tilted() ? "במפה הגוף נמוג כלפי מעלה, כי אין לו תקרה."
    : p.lower_ref === undefined && p.upper_ref === undefined && !p.lower && !p.upper && AREA.has(file) ? "במקור לא נרשמו גבולות גובה, ולכן אין גוף במפה."
    : AREA.has(file) && !p.upper ? "במקור לא נרשמה תקרה, ולכן אין גוף במפה."
    : AREA.has(file) && !p.lower ? "במקור לא נרשמה תחתית, ולכן אין גוף במפה." : "";
  const date = (v) => (/^\d{4}-\d\d-\d\d$/.test(v) ? v.split("-").reverse().map(Number).join(".") : v);
  return `<section class="ov-sec"><b class="ov-h"><i class="ov-sw" style="background:${colorOf(FILE.has(file) ? file : main(file), p.kind)}"></i>${esc(p.name || p.designator)}</b>
    <p class="fine">${esc(p.kind)} · <bdi dir="auto">${esc(p.designator)}</bdi></p>
    <dl>${ROWS.filter(([k]) => p[k] != null && p[k] !== "").map(([k, l]) => `<dt>${l}</dt><dd>${esc(date(String(p[k])))}</dd>`).join("")}<dt>מצב הבדיקה</dt><dd>${esc(st)}</dd><dt>מקור</dt><dd>${src}</dd></dl>
    ${extra ? `<p class="fine">${extra}</p>` : ""}</section>`;
}
const AREA = new Set(SETS.filter((S) => S.d3).flatMap((S) => S.files.map((f) => f[0])).filter((f) => f !== "published_lines"));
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
  const missing = [...names2("wait"), ...names2("bad")], part = missing.length ? `<p class="fine avn-part"><b>התשובה חלקית:</b> ${esc(missing.join(", "))} עוד לא על המפה.</p>` : "";
  if (!hits.size) {
    if (!SETS.some((S) => S.d3 && on.has(S.id))) return false;
    $("avn-card-body").innerHTML = `<div dir="rtl"><section class="ov-sec"><b class="ov-h">תעופה</b>${part}<p class="fine">אין כאן רשומה בשכבות התעופה הדולקות. <b>זה לא אומר שמותר לטוס כאן.</b> ${NOT_NAV}.</p></section></div>`;
    $("avn-card").hidden = false;
    return true;
  }
  const all = [...hits.values()].map((h) => item(...h)), rest = all.slice(3);
  $("avn-card-body").innerHTML = `<div dir="rtl"><p class="fine"><b>${NOT_NAV}</b>${all.length > 1 ? ` · ${all.length} רשומות במקום הזה` : ""}</p>${part}${all.slice(0, 3).join("")}
    ${rest.length ? `<details><summary>עוד ${rest.length}</summary>${rest.join("")}</details>` : ""}</div>`;
  $("avn-card").hidden = false;
  return true;
}
export const shown = () => bodies;   // for checks of their height in the browser
export function hide() { const c = $("avn-card"); if (c) c.hidden = true; }

// ---------- link: avn=on:ra.cz;n:<files turned off>;y:<files turned on>;f:<sets without bodies> ----------
const CODE = [...FILE.keys()];
export function getState() {
  if (!on.size) return null;
  const pickd = (def) => CODE.filter((k) => FILE.get(k)[3] === def && show.has(k) !== !!def).join(".");
  return { on: SETS.filter((S) => on.has(S.id)).map((S) => S.id).join("."), n: pickd(1), y: pickd(0), f: [...flat].filter((k) => on.has(k)).join(".") };
}
export function setState(s) {
  for (const k of String(s.f || "").split(".")) if (SETS.some((S) => S.id === k && S.d3)) flat.add(k);
  for (const k of String(s.n || "").split(".")) if (FILE.has(k)) show.delete(k);
  for (const k of String(s.y || "").split(".")) if (FILE.has(k)) show.add(k);
  const ids = String(s.on || "").split(".");
  for (const S of SETS) if (ids.includes(S.id)) set(S, true);   // not awaited: a slow OVER would hold back the rest of the link
}

export function init(m) {
  map = m;
  for (const S of SETS) { build(S); panel(S); }
  $("avn-card-x").onclick = hide;
  map.on("terrain", () => { if (on.size) solid(); });
  let was = null;
  map.on("pitch", () => { if (!on.size) return; const k = tilted(); if (k !== was) { was = k; faint(); } });
  $("avn-sign").onclick = (e) => { const d = e.target.dataset.do; if (d === "again") again(); else if (d === "stop") stop(); touch(); };
  map.on("moveend", () => { if (!on.size) return; SETS.filter((S) => S.d3).forEach(note3); gather(); near().catch((e) => console.warn("aviation 3D", e)); });
}
