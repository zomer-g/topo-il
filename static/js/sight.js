// Sight mode: viewshed from (or towards) a draggable point, and line of sight.
import { $, fmt, call, latestOnly, pin, eye, setOverlay, removeLayer, geojson, emptyFC } from "./util.js";
import { showProfile, hideProfile, setProfileHover } from "./profile.js";
import * as peaks from "./peaks.js";

const BEFORE = "waterway_line_label";
let map, active = false, tool = "viewshed";
let obs = null, obsMarker = null, lastUrl = null;
let dir = "from";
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
  if (map.getLayer("x-viewshed")) map.setLayoutProperty("x-viewshed", "visibility", v ? "visible" : "none");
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
  removeLayer(map, "x-viewshed");
  $("vs-stats").hidden = true; $("vs-actions").hidden = true;
}
function clearLos() {
  los.a = los.b = los.res = null;
  for (const k of ["ma", "mb", "hover"]) los[k] && los[k].remove();
  if (map.getSource("x-los-line")) map.getSource("x-los-line").setData(emptyFC);
  $("los-verdict").hidden = true; $("los-actions").hidden = true;
  hideProfile();
}

const run = latestOnly(async (fast) => {
  if (!obs) return;
  const mine = obs;
  // "who sees this point": same rays, with the heights swapped (sight lines are symmetric)
  const h1 = num("vs-obs"), h2 = num("vs-tgt");
  // from: eye h1 at the point, targets h2 above the ground around it.
  // to: an object h1 tall at the point, watchers h2 tall around it (at least a person).
  const args = { lng: obs.lng, lat: obs.lat, radius: num("vs-r") * 1000, fast,
                 obsH: h1, tgtH: dir === "to" ? Math.max(h2, 1.7) : h2 };
  const t0 = performance.now();
  const r = await call("viewshed", args);
  if (obs !== mine && !obs) return;   // cleared while computing
  const url = URL.createObjectURL(r.blob);
  setOverlay(map, "x-viewshed", url, r.coordinates, map.getLayer(BEFORE) ? BEFORE : undefined);
  if (!active || tool !== "viewshed") map.setLayoutProperty("x-viewshed", "visibility", "none");
  if (lastUrl) setTimeout(((u) => () => URL.revokeObjectURL(u))(lastUrl), 1500);
  lastUrl = url;
  const st = $("vs-stats");
  st.hidden = false;
  st.innerHTML = `גובה הקרקע בנקודה: <b>${fmt.m(r.ground)}</b><br>` +
    (dir === "from" ? "נראה מהנקודה: " : "רואים את הנקודה מ: ") +
    `<b>${fmt.pct(r.visibleFrac * 100)}</b> מהשטח ברדיוס (${Math.round(r.visibleKm2).toLocaleString("he-IL")} קמ"ר)` +
    `<br><small>רזולוציה ${Math.round(r.cellM)} מ' · ${Math.round(performance.now() - t0)} מ"ש${fast ? " · תצוגה מהירה" : ""}</small>`;
});

// ---------- line of sight ----------
function setLosPoint(k, ll) {
  los[k] = { lng: ll.lng, lat: ll.lat };
  const mk = k === "a" ? "ma" : "mb";
  if (!los[mk]) {
    los[mk] = new maplibregl.Marker({ element: pin(k === "a" ? "א" : "ב", k === "a" ? "#1f4fa8" : "#8e44ad"), draggable: true, anchor: "bottom" });
    los[mk].on("drag", () => { los[k] = los[mk].getLngLat(); runLos(); });
  }
  los[mk].setLngLat(los[k]).addTo(map);
  $("los-actions").hidden = false;
  runLos();
}

const runLos = latestOnly(async () => {
  if (!los.a || !los.b) return;
  const r = await call("los", { a: [los.a.lng, los.a.lat], b: [los.b.lng, los.b.lat], hA: num("los-ha"), hB: num("los-hb") });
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
    ? `יש קו ראייה בין הנקודות (${fmt.km(r.distance)})`
    : `אין קו ראייה. הקו נחסם במרחק ${fmt.km(r.dist[r.blocked])} מנקודה א, בגובה ${fmt.m(r.ele[r.blocked])}`;
  profileLos();
});

function profileLos() {
  const r = los.res;
  showProfile({
    title: "פרופיל קו ראייה", dist: r.dist, ele: r.ele, line: r.line, blockedIdx: r.blocked,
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
    return { t: "los", a: los.a, b: los.b, ha: num("los-ha"), hb: num("los-hb") };
  }
  if (!obs) return null;
  return { o: obs, d: dir === "to" ? "to" : null, h: num("vs-obs"), g: num("vs-tgt"), r: num("vs-r") };
}
export function setState(o) {
  const setv = (id, v) => { if (Number.isFinite(v)) $(id).value = v; };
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
