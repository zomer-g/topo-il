// Sight mode: viewshed from (or towards) a draggable point, and line of sight.
import { $, fmt, call, latestOnly, pin, eye, setOverlay, removeLayer, geojson, emptyFC, UNDER_OVER } from "./util.js";
import { showProfile, hideProfile, setProfileHover } from "./profile.js";
import * as peaks from "./peaks.js";
import * as buildings from "./buildings.js";

const BEFORE = UNDER_OVER;
let map, active = false, tool = "viewshed";
let obs = null, obsMarker = null, urls = [];
let dir = "from";
// Buildings as obstacles (off by default, link key bl:1; never in an embed, where OVER's floors
// may not be shown). Around the viewshed's point they count up to NEAR_M; along a line of sight
// up to LINE_M from each end, so a line of up to twice that is covered whole.
const EMBED = !!window.TOPO_EMBED;
const NEAR_M = 1500, LINE_M = 5000;
const withBld = () => !EMBED && $("sight-bld").checked;
const los = { a: null, b: null, ma: null, mb: null, res: null, hover: null };

const num = (id) => parseFloat($(id).value);
const out = (id, v) => ($(id).textContent = v);

export function init(m) {
  map = m;
  peaks.init(m);
  document.querySelectorAll("#sight-tool button").forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));
  document.querySelectorAll("#vs-dir button").forEach((b) => (b.onclick = () => {
    dir = b.dataset.dir;
    document.querySelectorAll("#vs-dir button").forEach((x) => x.classList.toggle("on", x === b));
    out("vs-obs-l", dir === "from" ? "גובה הצופה" : "גובה העצם בנקודה");
    out("vs-tgt-l", dir === "from" ? "גובה המטרה" : "גובה הצופים מסביב");
    run(false);
  }));
  for (const [id, v, unit] of [["vs-obs", "vs-obs-v", "מ'"], ["vs-tgt", "vs-tgt-v", "מ'"], ["vs-r", "vs-r-v", 'ק"מ']]) {
    $(id).oninput = () => { out(v, num(id) + " " + unit); run(true); };
    $(id).onchange = () => run(false);
  }
  document.querySelectorAll(".chips").forEach((c) => c.querySelectorAll("button").forEach((b) => (b.onclick = () => {
    const inp = $(c.dataset.for); inp.value = b.dataset.v; inp.oninput(); run(false);
  })));
  for (const [id, v] of [["los-ha", "los-ha-v"], ["los-hb", "los-hb-v"]]) $(id).oninput = () => { out(v, num(id) + " מ'"); runLos(); };
  if (EMBED) { $("sight-bld-box").remove(); $("sight-bld-about").textContent = "בניינים אינם במודל, ולכן בעיר הראייה בפועל קטנה יותר."; }
  else $("sight-bld").onchange = () => { bldNote(""); run(false); runLos(); };
  $("vs-clear").onclick = clearViewshed;
  $("los-clear").onclick = clearLos;
}

function setTool(t) {
  tool = t;
  document.querySelectorAll("#sight-tool button").forEach((b) => b.classList.toggle("on", b.dataset.tool === t));
  document.querySelectorAll("[data-sub]").forEach((s) => (s.hidden = s.dataset.sub !== t));
  showTool();
}
function showTool() {
  const v = active && tool === "viewshed", l = active && tool === "los";
  obsMarker && (v && obs ? obsMarker.addTo(map) : obsMarker.remove());
  if (!EMBED) { $("sight-bld-box").hidden = tool === "peaks"; bldNote(notes[tool] || ""); }
  for (const id of ["x-viewshed", "x-viewshed-near"]) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", v ? "visible" : "none");
  for (const k of ["ma", "mb"]) los[k] && (l && los[k === "ma" ? "a" : "b"] ? los[k].addTo(map) : los[k].remove());
  for (const id of ["x-los-line"]) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", l ? "visible" : "none");
  if (l && los.res) profileLos(); else hideProfile();
  if (!l) los.hover && los.hover.remove();
  peaks.show(active && tool === "peaks");
}

export function activate() { active = true; showTool(); }
export function deactivate() { active = false; showTool(); }

export function onClick(e) {
  if (tool === "viewshed") placeObserver(e.lngLat);
  else if (tool === "peaks") peaks.onClick(e);
  else {
    const k = !los.a ? "a" : !los.b ? "b" : "b";
    setLosPoint(k, e.lngLat);
  }
}

// ---------- viewshed ----------
export function placeObserver(ll) {
  if (tool !== "viewshed") setTool("viewshed");
  obs = { lng: ll.lng, lat: ll.lat };
  if (!obsMarker) {
    obsMarker = new maplibregl.Marker({ element: eye(), draggable: true });
    obsMarker.on("drag", () => { obs = obsMarker.getLngLat(); run(true); });
    obsMarker.on("dragend", () => { obs = obsMarker.getLngLat(); run(false); });
  }
  obsMarker.setLngLat(obs);
  if (active) obsMarker.addTo(map);
  $("vs-actions").hidden = false;
  run(false);
}
function clearViewshed() {
  obs = null;
  obsMarker && obsMarker.remove();
  removeLayer(map, "x-viewshed"); removeLayer(map, "x-viewshed-near");
  setNote("viewshed", "");
  $("vs-stats").hidden = true; $("vs-actions").hidden = true;
}
function clearLos() {
  los.a = los.b = los.res = null;
  for (const k of ["ma", "mb", "hover"]) los[k] && los[k].remove();
  if (map.getSource("x-los-line")) map.getSource("x-los-line").setData(emptyFC);
  setNote("los", "");
  $("los-verdict").hidden = true; $("los-actions").hidden = true;
  hideProfile();
}

// ---------- buildings as obstacles ----------
// each tool keeps its own note under the switch: what was counted, what was left out
const notes = {};
function bldNote(html) { if (!EMBED) { $("sight-bld-note").innerHTML = html; $("sight-bld-note").hidden = !html; } }
function setNote(t, html) { notes[t] = html; if (tool === t) bldNote(html); }
const n0 = (n) => `<bdi>${n.toLocaleString("he-IL")}</bdi>`;
const FAILED = 'הבניינים לא נטענו, והתוצאה לפי הקרקע בלבד. <button type="button" class="btn ghost" data-retry>ניסיון חוזר</button>';
const M_LAT = 110540, mLng = (lat) => 111320 * Math.cos(lat * Math.PI / 180);

/** The buildings for one run: { list, unknown, noFloors }, or null (dragging over a place not
 *  loaded yet, or a failure, with `failed` in the note). */
async function loadBld(t, pts, m, fast) {
  if (fast) return buildings.obstacles(pts, m, { cached: true });
  const slow = setTimeout(() => setNote(t, "טוען את הבניינים..."), 200);
  try { return await buildings.obstacles(pts, m); }
  catch (e) { return { failed: true }; }
  finally { clearTimeout(slow); }
}
// for the worker: a model goes as its floors, each with its own roof
const flat = (list) => list.flatMap((b) => (b.parts ? b.parts.map((p) => ({ ...p, id: b.id })) : [{ poly: b.poly, top: b.top, cut: b.cut }]));
const modelsLine = (n, all) => (n ? ` ${all === 1 ? "הוא" : n === 1 ? "אחד מהם" : `${n0(n)} מהם`} לפי מודל תלת ממדי מתוכנית ההיתר.` : "");
const noModelsLine = (b) => (b.noModels ? `<br>${b.noModels === true ? "המודלים התלת ממדיים לא נטענו, ולכן" : `${n0(b.noModels)} מהמודלים התלת ממדיים שבסביבה לא נטענו, ולכן אצלם`}` + " החישוב לפי הגובה המשוער בלבד. נסו שוב בעוד רגע." : "");
// "the point is on a building": heights stay from the ground; a button lifts to the roof
function roofLine(at, ground, input, label, add) {
  if (!at) return "";
  const h = at.top - ground, v = (Math.ceil((h + add) * 10) / 10).toFixed(1);
  const there = Math.abs(num(input) - v) < 0.05;
  return `<br>${label} על בניין בגובה כ-<b>${fmt.m(h)}</b>${at.model ? " (לפי המודל התלת ממדי)" : ""}, ` + (there ? "והגובה מכוון לגג שלו." : "והגובה נמדד מהקרקע. " +
    `<button type="button" class="btn ghost" data-roof="${input}" data-h="${v}">מעבר לגג</button>`);
}
function setHeight(id, v) {
  const r = $(id);
  if (v > +r.max) r.max = Math.ceil(v / 10) * 10;   // towers are taller than the slider
  r.value = v;
}
$("sight-bld-note").onclick = (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.roof) { setHeight(b.dataset.roof, +b.dataset.h); $(b.dataset.roof).oninput(); }
  if (tool === "viewshed") run(false); else runLos();
};
const noFloorsLine = (b) => (b.noFloors ? "<br>מספרי הקומות נטענו רק בחלק מהשטח, ולכן חסרים בניינים. נסו שוב בעוד רגע." : "");

const run = latestOnly(async (fast) => {
  if (!obs) return;
  const mine = obs, useB = withBld();
  let bld = null;
  if (useB) {
    const near = Math.min(NEAR_M, num("vs-r") * 1000);
    bld = await loadBld("viewshed", [[mine.lng, mine.lat]], near, fast);
    if (!obs || useB !== withBld()) return;
    if (bld && !bld.failed) {
      const kx = mLng(mine.lat), inside = (b) => Math.hypot((b.c[0] - mine.lng) * kx, (b.c[1] - mine.lat) * M_LAT) <= near;
      bld = { ...bld, list: bld.list.filter(inside), unknown: bld.unknown.filter(inside), near };
    }
  }
  // "who sees this point": same rays, with the heights swapped (sight lines are symmetric)
  const h1 = num("vs-obs"), h2 = num("vs-tgt");
  // from: eye h1 at the point, targets h2 above the ground around it.
  // to: an object h1 tall at the point, watchers h2 tall around it (at least a person).
  const args = { lng: obs.lng, lat: obs.lat, radius: num("vs-r") * 1000, fast,
                 obsH: h1, tgtH: dir === "to" ? Math.max(h2, 1.7) : h2 };
  if (bld && bld.list) { args.blds = flat(bld.list); args.nearM = NEAR_M; }
  const t0 = performance.now();
  const r = await call("viewshed", args);
  if (obs !== mine && !obs) return;   // cleared while computing
  const old = urls;
  urls = [];
  for (const [id, pic] of [["x-viewshed", r.blob && r], ["x-viewshed-near", r.near]]) {
    if (!pic) { removeLayer(map, id); continue; }
    const url = URL.createObjectURL(pic.blob);
    urls.push(url);
    setOverlay(map, id, url, pic.coordinates, map.getLayer(BEFORE) ? BEFORE : undefined);
    if (!active || tool !== "viewshed") map.setLayoutProperty(id, "visibility", "none");
  }
  if (old.length) setTimeout(() => old.forEach((u) => URL.revokeObjectURL(u)), 1500);
  const st = $("vs-stats");
  st.hidden = false;
  st.innerHTML = `גובה הקרקע בנקודה: <b>${fmt.m(r.ground)}</b><br>` +
    (dir === "from" ? "נראה מהנקודה: " : "רואים את הנקודה מ: ") +
    `<b>${fmt.pct(r.visibleFrac * 100, r.near && r.visibleFrac < 0.1 ? 1 : 0)}</b> מהשטח ברדיוס (${r.near ? r.visibleKm2.toLocaleString("he-IL", { maximumFractionDigits: r.visibleKm2 < 10 ? 2 : 0 }) : Math.round(r.visibleKm2).toLocaleString("he-IL")} קמ"ר)` +
    `<br><small>רזולוציה ${Math.round(r.cellM)} מ'${r.farM ? ` קרוב, ${Math.round(r.farM)} מ' רחוק` : ""} · ${Math.round(performance.now() - t0)} מ"ש${fast ? " · תצוגה מהירה" : ""}</small>`;
  setNote("viewshed", !useB ? "" : !bld ? "בזמן הגרירה: לפי הקרקע בלבד. הבניינים ייכנסו לחישוב כשתעזבו את הסמן."
    : bld.failed ? FAILED
    : (bld.list.length ? `${n0(bld.list.length)} בניינים עד ${fmt.km(bld.near)} מהנקודה נכללו בחישוב.` + modelsLine(bld.list.filter((b) => b.parts).length, bld.list.length) : `אין בניינים עם גובה ידוע עד ${fmt.km(bld.near)} מהנקודה.`) +
      (num("vs-r") * 1000 > bld.near ? " מעבר לזה רק הקרקע חוסמת." : "") +
      (bld.unknown.length ? `<br>ל-${n0(bld.unknown.length)} בניינים נוספים אין גובה ידוע, והם <b>לא</b> בחישוב.` : "") +
      noFloorsLine(bld) + noModelsLine(bld) + roofLine(r.at, r.ground, "vs-obs", "הנקודה", dir === "to" ? 0 : 1.7));
});

// ---------- line of sight ----------
function setLosPoint(k, ll) {
  los[k] = { lng: ll.lng, lat: ll.lat };
  const mk = k === "a" ? "ma" : "mb";
  if (!los[mk]) {
    los[mk] = new maplibregl.Marker({ element: pin(k === "a" ? "א" : "ב", k === "a" ? "#1f4fa8" : "#8e44ad"), draggable: true, anchor: "bottom" });
    los[mk].on("drag", () => { los[k] = los[mk].getLngLat(); runLos(true); });
    los[mk].on("dragend", () => { los[k] = los[mk].getLngLat(); if (withBld()) runLos(false); });
  }
  los[mk].setLngLat(los[k]).addTo(map);
  $("los-actions").hidden = false;
  runLos();
}

const runLos = latestOnly(async (fast) => {
  if (!los.a || !los.b) return;
  const args = { a: [los.a.lng, los.a.lat], b: [los.b.lng, los.b.lat], hA: num("los-ha"), hB: num("los-hb") };
  const useB = withBld();
  let bld = null, len = 0;
  if (useB) {
    // along the line, every 100 m, at most LINE_M from an end
    const [ax, ay] = args.a, kx = mLng(ay), vx = (args.b[0] - ax) * kx, vy = (args.b[1] - ay) * M_LAT;
    len = Math.hypot(vx, vy);
    const pts = [], n = Math.max(1, Math.ceil(len / 100));
    for (let i = 0; i <= n; i++) if (Math.min(i, n - i) * len / n <= LINE_M) pts.push([ax + (args.b[0] - ax) * i / n, ay + (args.b[1] - ay) * i / n]);
    bld = await loadBld("los", pts, 80, fast);
    if (!los.a || !los.b || useB !== withBld()) return;
    if (bld && !bld.failed) {
      // only what may touch the line (a building's middle up to 300 m from it)
      const close = (b) => {
        const x = (b.c[0] - ax) * kx, y = (b.c[1] - ay) * M_LAT, t = len ? (x * vx + y * vy) / len : 0;
        return Math.abs(len ? (x * vy - y * vx) / len : x) < 300 && t > -300 && t < len + 300 && Math.min(t, len - t) <= LINE_M;
      };
      args.blds = flat([...bld.list, ...bld.unknown].filter(close));
    }
  }
  const r = await call("los", args);
  if (!los.a || !los.b) return;   // cleared while computing
  los.res = r;
  // map line: green while A can see the ground, red where hidden
  const feats = [];
  let run = [r.pts[0]], cur = r.seen[0];
  for (let i = 1; i < r.pts.length; i++) {
    run.push(r.pts[i]);
    if (r.seen[i] !== cur || i === r.pts.length - 1) {
      feats.push({ type: "Feature", properties: { c: cur ? "#1f9a4d" : "#c0392b" }, geometry: { type: "LineString", coordinates: run } });
      run = [r.pts[i]]; cur = r.seen[i];
    }
  }
  geojson(map, "x-los-line", { type: "FeatureCollection", features: feats }, [
    { id: "x-los-casing", type: "line", paint: { "line-color": "#fff", "line-width": 7 } },
    { id: "x-los-line", type: "line", paint: { "line-color": ["get", "c"], "line-width": 4 } },
  ]);
  const v = $("los-verdict");
  v.hidden = false;
  v.className = "notice " + (r.visible ? "ok" : "error");
  v.innerHTML = r.visible
    ? `יש קו ראייה בין הנקודות (${fmt.km(r.distance)})${r.through ? ". הקו עובר דרך פתח או מתחת לקומה של בניין" : ""}`
    : `אין קו ראייה. הקו נחסם${r.isBld ? (r.isBld[r.blocked] ? " על ידי בניין" : " על ידי הקרקע") : ""} במרחק ${fmt.km(r.dist[r.blocked])} מנקודה א, בגובה ${fmt.m(r.ele[r.blocked])}`;
  setNote("los", !useB ? "" : !bld ? "בזמן הגרירה: לפי הקרקע בלבד. הבניינים ייכנסו לחישוב כשתעזבו את הסמן."
    : bld.failed ? FAILED
    : (r.nOver === 1 ? "הקו עובר מעל בניין אחד עם גובה ידוע, והוא נכלל בחישוב." : `הקו עובר מעל ${n0(r.nOver)} בניינים עם גובה ידוע, והם נכללו בחישוב.`) + modelsLine(r.nModels, r.nOver) +
      (r.nUnknown === 1 ? " לעוד בניין אחד אין גובה ידוע, והוא <b>לא</b> בחישוב." : r.nUnknown ? ` ל-${n0(r.nUnknown)} נוספים אין גובה ידוע, והם <b>לא</b> בחישוב.` : "") +
      (len > 2 * LINE_M ? `<br>בניינים נבדקו עד ${fmt.km(LINE_M)} מכל קצה. באמצע הקו רק הקרקע חוסמת.` : "") +
      noFloorsLine(bld) + noModelsLine(bld) + roofLine(r.at.a, r.groundA, "los-ha", "נקודה א", 1.7) + roofLine(r.at.b, r.groundB, "los-hb", "נקודה ב", 1.7));
  profileLos();
});

function profileLos() {
  const r = los.res;
  showProfile({
    title: "פרופיל קו ראייה", dist: r.dist, ele: r.ele, land: r.isBld ? r.land : null, open: r.open, line: r.line, blockedIdx: r.blocked,
    summary: `${fmt.km(r.distance)} · א: ${fmt.m(r.eyeA)} · ב: ${fmt.m(r.tgtB)}`,
    onHover: (i) => {
      if (i < 0) { los.hover && los.hover.remove(); return; }
      if (!los.hover) { const el = document.createElement("div"); el.className = "hover-dot"; los.hover = new maplibregl.Marker({ element: el }); }
      los.hover.setLngLat(r.pts[i]).addTo(map);
    },
  });
}

export { removeLayer, emptyFC, setProfileHover };

// ---------- share link state (see state.js) ----------
export function getState() {
  if (tool === "peaks") { const p = peaks.getState(); return p ? { t: "pk", ...p } : { t: "pk" }; }
  if (tool === "los") {
    if (!los.a && !los.b) return { t: "los" };
    return { t: "los", a: los.a, b: los.b, ha: num("los-ha"), hb: num("los-hb"), bl: withBld() ? 1 : null };
  }
  if (!obs) return null;
  return { o: obs, d: dir === "to" ? "to" : null, h: num("vs-obs"), g: num("vs-tgt"), r: num("vs-r"), bl: withBld() ? 1 : null };
}
export function setState(o) {
  const setv = (id, v) => { if (Number.isFinite(v)) id !== "vs-r" && o.bl && !EMBED ? setHeight(id, Math.min(v, 400)) : ($(id).value = v); };
  if (!EMBED) $("sight-bld").checked = !!o.bl;
  if (o.t === "pk") { setTool("peaks"); peaks.setState(o); return; }
  if (o.t === "los") {
    setTool("los");
    setv("los-ha", o.ha); setv("los-hb", o.hb);
    out("los-ha-v", num("los-ha") + " מ'"); out("los-hb-v", num("los-hb") + " מ'");
    if (o.a && o.a.lng != null) setLosPoint("a", o.a);
    if (o.b && o.b.lng != null) setLosPoint("b", o.b);
    return;
  }
  setTool("viewshed");
  const b = document.querySelector(`#vs-dir button[data-dir="${o.d === "to" ? "to" : "from"}"]`);
  b && b.onclick();
  setv("vs-obs", o.h); setv("vs-tgt", o.g); setv("vs-r", o.r);
  out("vs-obs-v", num("vs-obs") + " מ'"); out("vs-tgt-v", num("vs-tgt") + " מ'"); out("vs-r-v", num("vs-r") + ' ק"מ');
  if (o.o && o.o.lng != null) placeObserver(o.o);
}
