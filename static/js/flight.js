// Flight mode: draw a path, choose height and where the camera looks, then fly it.
// The camera runs along a smooth curve through the points, at a height above
// the ground that is smoothed so it does not bob over every bump, and can be
// recorded to a video or shared as a link.
import { $, fmt, call, toast, pin, geojson, emptyFC } from "./util.js";
import { share, list, touch } from "./state.js";
import { define } from "./numedit.js";
import * as snap from "./snapline.js";

const R = 6371008.8, RAD = Math.PI / 180;
let map, active = false, sheetMin = () => {};
const pts = [];            // control points {lng, lat}
const markers = [];
let target = null, targetMarker = null, targetSet = false, pickTarget = false;
let path = null;           // built flight: samples along the curve
let pos = 0;               // metres along the path
let playing = false, raf = 0, lastT = 0, rec = null, recStart = null;
let buildSeq = 0, recDraw = null;
let fromTrack = false;     // the points came from an imported track: small dots, not numbered pins
// heights above the ground from a file (KML relativeToGround): the camera follows
// them as they are, with light smoothing, instead of gliding over the ridges
let follow = false;
let view = "plan";         // "plan": the map from above, to draw the path; "cockpit": the view from the plane
let sel = -1;              // the point the sliders edit, or -1 for the whole path
// Drawing: "free" puts a point where the map is clicked; "snap" puts it on the
// nearest road, path, stream or railway, and between two such points (anchors,
// pts[i].a = the kind "r" / "w" / "t") adds points along the line (pts[i].m = 1).
let drawMode = "free", snapKinds = "rwt", snapQueue = Promise.resolve(), hoverSeq = 0, hoverRaf = 0;

// Height, tilt, speed and look direction: the path's values, and any point may have
// its own (pts[i].h / .tilt / .v / .yaw). Between two points the values blend smoothly.
// yaw: where the camera looks, in degrees from the direction of flight (0 ahead,
// 90 right, -90 left, 180 back), when it does not look at one point.
const defs = { h: 150, tilt: 15, v: 150, yaw: 0 };
const KEYS = ["h", "tilt", "v", "yaw"];
// an angle in (-180, 180]
const wrap180 = (a) => { a = ((a % 360) + 360) % 360; return a > 180 ? a - 360 : a; };
const eff = (i, k) => (pts[i] && pts[i][k] != null ? pts[i][k] : defs[k]);
const own = (i) => KEYS.some((k) => pts[i][k] != null);

const look = () => document.querySelector("#fly-look button.on").dataset.look;
// sliders run on a log scale: 0..100 -> lo..hi
const logv = (id, lo, hi) => lo * (hi / lo) ** (parseFloat($(id).value) / 100);
const logpos = (v, lo, hi) => (Math.log(v / lo) / Math.log(hi / lo)) * 100;
const sliderH = () => niceRound(logv("fly-h", 20, 3000));
const sliderV = () => niceRound(logv("fly-v", 20, 1500));
const sliderTilt = () => parseFloat($("fly-tilt").value);
function niceRound(v) { const p = 10 ** Math.floor(Math.log10(v)) / 2; return Math.round(v / p) * p; }
// the value at a distance along the built path
function along(arr, d) {
  const p = path;
  if (p.loop) d = ((d % p.L) + p.L) % p.L; else d = Math.max(0, Math.min(p.L, d));
  const f = d / p.step, i = Math.min(p.n - 1, Math.floor(f)), j = p.loop ? (i + 1) % p.n : Math.min(p.n - 1, i + 1), t = f - i;
  return arr[i] + (arr[j] - arr[i]) * t;
}
const speedAt = (d) => (path ? along(path.vA, d) : defs.v);
const timeAt = (d) => (path ? along(path.tc, Math.min(d, path.L)) : 0);
const exag = () => (map.terrain ? map.terrain.exaggeration : 1);

export const isPlaying = () => playing;
/** The flight places the camera (playing, or the cockpit view): others leave it be. */
export const holdsCamera = () => playing || (active && view === "cockpit");

export function init(m, opts = {}) {
  map = m;
  sheetMin = opts.sheetMin || sheetMin;
  document.querySelectorAll("#fly-look button").forEach((b) => (b.onclick = () => {
    document.querySelectorAll("#fly-look button").forEach((x) => x.classList.toggle("on", x === b));
    showLookOptions();
    preview();
  }));
  $("fly-h").oninput = () => { setVal("h", sliderH()); heightChanged(); };
  document.querySelectorAll('.chips[data-for="fly-h"] button').forEach((b) => (b.onclick = () => {
    $("fly-h").value = logpos(+b.dataset.v, 20, 3000); $("fly-h").oninput();
  }));
  $("fly-v").oninput = () => { setVal("v", sliderV()); paramsChanged(); };
  // typed values are kept exactly (the sliders run on a log scale and round)
  define("fly-h", { unit: "מ'", set: (v) => { v = Math.max(5, Math.min(10000, v)); $("fly-h").value = logpos(Math.max(20, Math.min(3000, v)), 20, 3000); setVal("h", v); heightChanged(); } });
  define("fly-v", { unit: 'קמ"ש', set: (v) => { v = Math.max(5, Math.min(5000, v)); $("fly-v").value = logpos(Math.max(20, Math.min(1500, v)), 20, 1500); setVal("v", v); paramsChanged(); } });
  $("fly-tilt").oninput = () => { setVal("tilt", sliderTilt()); paramsChanged(); };
  initDial();
  document.querySelectorAll("#fly-view button").forEach((b) => (b.onclick = () => setView(b.dataset.view)));
  $("fly-loop").onchange = () => { drawPath(); rebuild(); };
  // undo takes the last point, with the points along the line that led to it
  $("fly-undo").onclick = () => {
    if (!pts.length) return;
    do { pts.pop(); markers.pop().remove(); } while (pts.length && pts[pts.length - 1].m);
    if (sel >= pts.length) sel = -1;
    changed();
  };
  snap.init(map);
  document.querySelectorAll("#fly-draw button").forEach((b) => (b.onclick = () => setDraw(b.dataset.draw)));
  document.querySelectorAll("#fly-snap-kinds button").forEach((b) => (b.onclick = () => {
    snapKinds = b.dataset.k;
    document.querySelectorAll("#fly-snap-kinds button").forEach((x) => x.classList.toggle("on", x === b));
  }));
  map.on("mousemove", (e) => hover(e.lngLat));
  map.getCanvasContainer().addEventListener("mouseleave", () => hover(null));
  map.on("zoomend", () => { if (active && drawMode === "snap") hint(); });
  $("fly-clear").onclick = clear;
  $("fly-pick").onclick = () => { pickTarget = !pickTarget; $("fly-pick").classList.toggle("on", pickTarget); hint(); };
  $("fly-play").onclick = () => (playing ? pause() : play());
  $("fly-go").onclick = () => play(true);
  $("fly-rec").onclick = () => (rec ? stopRecording() : record());
  $("fly-share").onclick = () => (pts.length < 2 ? toast("סמנו לפחות שתי נקודות") : share());
  $("fly-exit").onclick = () => setView("plan");
  $("fly-seek").oninput = () => {
    if (!path) return;
    pos = (+$("fly-seek").value / 1000) * path.L;
    if (view !== "cockpit" && !playing) setView("cockpit"); else frame();
  };
  // the user grabbing the map takes the camera back
  map.getCanvas().addEventListener("pointerdown", () => { if (playing && !rec) pause(); });
  document.addEventListener("keydown", (e) => {
    if (!active || e.target.closest("input, textarea")) return;
    if (e.key === " ") { e.preventDefault(); playing ? pause() : play(); }
    if (e.key === "Escape" && playing) pause();
  });
  defs.h = sliderH(); defs.v = sliderV(); defs.tilt = sliderTilt();
  syncSliders();
  showLookOptions();
}

// ---------- per-point values ----------
// the sliders edit the selected point, or the whole path when none is selected
function setVal(k, v) {
  if (sel >= 0 && pts[sel]) pts[sel][k] = v; else defs[k] = v;
  showVals();
  selUI();
}
function showVals() {
  const i = sel >= 0 ? sel : -1, g = (k) => (i >= 0 ? eff(i, k) : defs[k]);
  $("fly-h-v").textContent = fmt.m(g("h"));
  $("fly-v-v").textContent = g("v") + ' קמ"ש';
  $("fly-tilt-v").textContent = g("tilt") + "°";
  showYaw(g("yaw"));
}
function syncSliders() {
  const i = sel, g = (k) => (i >= 0 ? eff(i, k) : defs[k]);
  $("fly-h").value = logpos(g("h"), 20, 3000);
  $("fly-v").value = logpos(g("v"), 20, 1500);
  $("fly-tilt").value = g("tilt");
  $("fly-yaw").value = g("yaw");
  showVals();
}
function select(i) {
  sel = i >= 0 && i < pts.length ? i : -1;
  syncSliders();
  selUI();
  // in the cockpit, picking a point moves the camera to it
  if (sel >= 0 && path && view === "cockpit" && !playing) { pos = path.cd[sel]; frame(); }
}
function selUI() {
  const box = $("fly-sel");
  $("fly-sel-box").hidden = pts.length < 2;
  const btn = (label, i, title) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.title = title;
    b.classList.toggle("on", sel === i);
    if (i >= 0 && own(i)) b.classList.add("own");
    b.onclick = () => select(sel === i ? -1 : i);
    return b;
  };
  // many points (an imported track): pick them on the map, not from a long row
  const many = pts.length > 30, idx = pts.map((_, i) => i).filter((i) => !pts[i].m || i === sel);
  box.replaceChildren(btn("כל המסלול", -1, "הערכים לכל נקודה שאין לה ערכים משלה"),
    ...(many ? (sel >= 0 ? [btn(label(sel), sel, "נקודה " + label(sel))] : []) : idx.map((i) => btn(label(i), i, "נקודה " + label(i)))));
  const note = $("fly-sel-note");
  note.replaceChildren();
  if (sel < 0 && many) note.append(`${pts.length} נקודות. לחצו על נקודה במפה כדי לקבוע לה ערכים משלה.`);
  if (sel >= 0) {
    const nm = pts[sel].m ? "הנקודה" : "נקודה " + label(sel), nm2 = pts[sel].m ? "לנקודה" : "לנקודה " + label(sel);
    note.append(own(sel) ? `${nm2} יש ערכים משלה. בדרך אליה ומשם הערכים משתנים בהדרגה. ` : `${nm} מקבלת את ערכי המסלול. הזיזו סרגל כדי לקבוע לה ערך משלה. `);
    if (own(sel)) {
      const r = document.createElement("button");
      r.className = "btn quiet"; r.textContent = "חזרה לערכי המסלול";
      r.onclick = () => { KEYS.forEach((k) => delete pts[sel][k]); syncSliders(); selUI(); paramsChanged(true); };
      note.append(r);
    }
  }
  markers.forEach((mk, i) => {
    const el = mk.getElement();
    el.classList.toggle("fly-own", own(i));
    el.classList.toggle("fly-sel", i === sel);
  });
}
// ---------- the look-direction dial ----------
// The dial is the plane seen from above, nose up: the handle points where the camera
// looks. It snaps to ahead, right, back and left within 7 degrees.
const SNAP = 7;
function initDial() {
  const svg = $("fly-dial"), ticks = $("fly-dial-ticks"), NS = "http://www.w3.org/2000/svg";
  for (let a = 0; a < 360; a += 15) {
    const major = a % 90 === 0, r0 = major ? 38 : a % 45 === 0 ? 41 : 43, s = Math.sin(a * RAD), c = -Math.cos(a * RAD);
    const t = document.createElementNS(NS, "line");
    t.setAttribute("x1", r0 * s); t.setAttribute("y1", r0 * c); t.setAttribute("x2", 46 * s); t.setAttribute("y2", 46 * c);
    t.setAttribute("class", "tick" + (major ? " major" : ""));
    ticks.append(t);
    if (major) {
      const l = document.createElementNS(NS, "text");
      l.setAttribute("x", 60 * s); l.setAttribute("y", 59 * c + (a === 0 ? -2 : 0));
      l.setAttribute("class", "tick-l");
      l.textContent = { 0: "קדימה", 90: "ימינה", 180: "אחורה", 270: "שמאלה" }[a];
      ticks.append(l);
    }
  }
  const fromEvent = (e) => {
    const b = svg.getBoundingClientRect();
    let a = Math.atan2(e.clientX - (b.left + b.width / 2), -(e.clientY - (b.top + b.height / 2))) / RAD;
    const q = Math.round(a / 90) * 90;
    a = Math.abs(a - q) <= SNAP ? q : Math.round(a);
    return wrap180(a);
  };
  let drag = false;
  svg.addEventListener("pointerdown", (e) => { drag = true; svg.setPointerCapture(e.pointerId); setYaw(fromEvent(e)); });
  svg.addEventListener("pointermove", (e) => { if (drag) setYaw(fromEvent(e)); });
  const end = () => { if (drag) { drag = false; touch(); } };
  svg.addEventListener("pointerup", end);
  svg.addEventListener("pointercancel", end);
  svg.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 15 : 5, cur = +$("fly-yaw").value;
    const d = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step }[e.key];
    if (d == null) return;
    e.preventDefault();
    setYaw(wrap180(cur + d));
    touch();
  });
  document.querySelectorAll("#fly-yaw-chips button").forEach((b) => (b.onclick = () => setYaw(+b.dataset.v)));
  $("fly-yaw").oninput = () => setYaw(wrap180(+$("fly-yaw").value));
  // typed: any angle, + to the right and - to the left
  define("fly-yaw", { unit: "°", get: () => +$("fly-yaw").value, set: (v) => setYaw(wrap180(Math.round(v * 10) / 10)) });
}
function setYaw(a) {
  $("fly-yaw").value = a;
  setVal("yaw", a);
  paramsChanged();
}
function showYaw(a) {
  $("fly-dial-hand").setAttribute("transform", `rotate(${a})`);
  $("fly-dial").setAttribute("aria-valuenow", a);
  const r = Math.round(Math.abs(a) * 10) / 10;
  const txt = a === 0 ? "קדימה" : Math.abs(a) === 180 ? "אחורה" : r + "° " + (a > 0 ? "ימינה" : "שמאלה");
  $("fly-yaw-v").textContent = txt;
  $("fly-dial").setAttribute("aria-valuetext", txt);
  document.querySelectorAll("#fly-yaw-chips button").forEach((b) => b.classList.toggle("on", wrap180(+b.dataset.v) === a));
}

// tilt or speed changed: rebuild the blended values; height also redoes the camera height
function paramsChanged(withHeight) {
  if (!path) return info();
  buildParams(path);
  if (withHeight) return heightChanged();
  info();
  preview();
}

// ---------- plan / cockpit ----------
function setView(v) {
  if (v === "cockpit" && !path) { toast("סמנו לפחות שתי נקודות"); v = "plan"; }
  if (playing && v === "plan") pause();
  view = v;
  document.querySelectorAll("#fly-view button").forEach((b) => b.classList.toggle("on", b.dataset.view === v));
  if (!active) return;
  if (v === "cockpit") {
    if (!map.terrain) $("btn-3d").click();
    showEditing(false);
    if (sel >= 0 && path && pos === 0) pos = path.cd[sel];
    frame();
  } else {
    showEditing(true);
    overview();
  }
  hint();
}
function showEditing(on) {
  setVis(on);
  if (on) { markers.forEach((mk) => mk.addTo(map)); showTarget(); }
  else { markers.forEach((mk) => mk.remove()); targetMarker && targetMarker.remove(); }
}

export function activate() {
  active = true;
  map.setMaxPitch(88);
  ensureLayers();
  view = "plan";
  document.querySelectorAll("#fly-view button").forEach((b) => b.classList.toggle("on", b.dataset.view === "plan"));
  showEditing(true);
  $("fly-bar").hidden = !path;
  selUI();
  hint();
}
export function deactivate() {
  pause();
  if (rec) stopRecording();
  active = false;
  setVis(false);
  markers.forEach((mk) => mk.remove());
  targetMarker && targetMarker.remove();
  $("fly-bar").hidden = true;
  if (map.getPitch() > 80) map.easeTo({ pitch: 70, duration: 400 });
  map.setMaxPitch(80);
}

export function onClick(e) {
  if (playing || view === "cockpit") return;
  if (e.originalEvent && e.originalEvent.target.closest && e.originalEvent.target.closest(".maplibregl-marker")) return;
  if (pickTarget) { setTarget(e.lngLat, true); pickTarget = false; $("fly-pick").classList.remove("on"); hint(); return; }
  if (drawMode === "snap") { const ll = e.lngLat; snapQueue = snapQueue.then(() => addSnapped(ll)); return; }
  addPoint(e.lngLat);
}

// ---------- snapping to an existing line ----------
function setDraw(m) {
  drawMode = m === "snap" ? "snap" : "free";
  document.querySelectorAll("#fly-draw button").forEach((b) => b.classList.toggle("on", b.dataset.draw === drawMode));
  $("fly-snap-kinds").hidden = drawMode !== "snap";
  if (drawMode !== "snap") showSnap(null);
  hint();
}
// how far from a line a click still snaps to it, in metres (about 14 px, more on touch)
function snapTol(ll) {
  const px = matchMedia("(hover: none)").matches ? 24 : 14;
  return px * 40075016.7 * Math.cos(ll.lat * RAD) / (512 * 2 ** map.getZoom());
}
const SNAP_MINZOOM = 11;
async function addSnapped(ll) {
  if (map.getZoom() < SNAP_MINZOOM) return toast("התקרבו למפה כדי להצמיד את המסלול לתוואי");
  const s = await snap.nearest(ll, snapTol(ll), snapKinds);
  if (!s) return toast("אין כאן קו להצמדה. לחצו על כביש, שביל או נחל, או עברו לציור חופשי.");
  showSnap(null);
  const a = { lng: s.lng, lat: s.lat, a: s.kind, sig: s.sig };
  const prev = pts[pts.length - 1];
  const along = prev && prev.a ? await legPoints(prev, a) : [];
  for (const q of along) pushPoint(q);
  pushPoint(a);
  changed();
  touch();
}
// the points along the line from anchor a to anchor b (not a and b themselves);
// none when the line does not connect them or they are on different kinds of line
// (a stream and a road): then the two are joined straight
async function legPoints(a, b) {
  if (a.a !== b.a) return [];
  let line = null;
  try { line = await snap.route({ ...a, kind: a.a }, { ...b, kind: b.a }); } catch (err) { console.warn(err); }
  if (!line) { toast("לא נמצאה דרך לאורך התוואי בין הנקודות, והן חוברו בקו ישר"); return []; }
  const L = snap.length(line);
  return snap.thin(line, Math.max(8, Math.min(40, L / 150)), 40).slice(1, -1).map(([lng, lat]) => ({ lng, lat, m: 1 }));
}
function pushPoint(q) {
  pts.push(q);
  markers.push(makeMarker(pts.length - 1));
  if (active && view === "plan") markers[markers.length - 1].addTo(map);
}
// redo the points along the line on both sides of anchor k (after a drag or a delete)
async function relink(k) {
  const prevA = (i) => { let j = i - 1; while (j >= 0 && pts[j].m) j--; return j; };
  const nextA = (i) => { let j = i + 1; while (j < pts.length && pts[j].m) j++; return j < pts.length ? j : -1; };
  const anchor = pts[k];
  // after the anchor first, so the index of the anchor stays good for the leg before it
  for (const side of [1, -1]) {
    const k2 = pts.indexOf(anchor);
    if (k2 < 0) return;
    const j = side > 0 ? nextA(k2) : prevA(k2);
    if (j < 0) continue;
    const [P0, P1] = side > 0 ? [pts[k2], pts[j]] : [pts[j], pts[k2]];
    const mids = P0.a && P1.a ? await legPoints(P0, P1) : [];
    const i0 = pts.indexOf(P0), i1 = pts.indexOf(P1);
    if (i0 >= 0 && i1 > i0) replaceRange(i0 + 1, i1, mids);
  }
  changed();
  touch();
}
// replace pts[from..to) with the given points, and their markers
function replaceRange(from, to, list) {
  const gone = markers.splice(from, to - from, ...list.map(() => null));
  gone.forEach((mk) => mk.remove());
  pts.splice(from, to - from, ...list);
  for (let i = from; i < from + list.length; i++) {
    markers[i] = makeMarker(i);
    if (active && view === "plan") markers[i].addTo(map);
  }
  if (sel >= from) sel = -1;
  syncSliders();
}
// the line under the pointer, highlighted while snapping
function hover(ll) {
  if (!ll || drawMode !== "snap" || !active || playing || view !== "plan" || pickTarget || map.getZoom() < SNAP_MINZOOM) { if (ll !== undefined) showSnap(null); return; }
  if (hoverRaf) cancelAnimationFrame(hoverRaf);
  hoverRaf = requestAnimationFrame(async () => {
    hoverRaf = 0;
    const my = ++hoverSeq;
    const s = await snap.nearest(ll, snapTol(ll), snapKinds).catch(() => null);
    if (my === hoverSeq) showSnap(s);
  });
}
let snapShown = false;
function showSnap(s) {
  if (!s) hoverSeq++;
  const src = map.getSource("x-fly-snap");
  if (!src || (!s && !snapShown)) return;
  snapShown = !!s;
  src.setData(!s ? emptyFC : { type: "FeatureCollection", features: [
    { type: "Feature", geometry: { type: "MultiLineString", coordinates: s.lines }, properties: {} },
    { type: "Feature", geometry: { type: "Point", coordinates: [s.lng, s.lat] }, properties: {} },
  ] });
  map.getCanvas().style.cursor = s ? "pointer" : "";
}

// ---------- path editing ----------
function addPoint(ll) {
  pts.push({ lng: ll.lng, lat: ll.lat });
  markers.push(makeMarker(pts.length - 1));
  if (active) markers[markers.length - 1].addTo(map);
  changed();
}
function makeMarker(i) {
  let el;
  if (fromTrack || pts[i].m) { el = document.createElement("div"); el.className = "fly-dot" + (pts[i].m ? " fly-along" : ""); }
  else el = pin(String(i + 1), "#6b3fa0");
  el.title = "לחיצה בוחרת את הנקודה, גרירה מזיזה, לחיצה ימנית מוחקת";
  const mk = new maplibregl.Marker({ element: el, draggable: true, anchor: "bottom" }).setLngLat(pts[i]);
  let dragged = false;
  mk.on("dragstart", () => (dragged = true));
  mk.on("drag", () => { const ll = mk.getLngLat(), p = pts[markers.indexOf(mk)]; p.lng = ll.lng; p.lat = ll.lat; drawPath(); });
  mk.on("dragend", async () => {
    setTimeout(() => (dragged = false), 0);
    const p = pts[markers.indexOf(mk)];
    if (p && p.a) {
      // an anchor stays on a line: snap it again where it was dropped, and redo the way to it
      const ll = mk.getLngLat(), s = await snap.nearest(ll, snapTol(ll) * 2, p.a === "w" ? "w" : p.a === "t" ? "t" : "r").catch(() => null);
      if (s) { p.lng = s.lng; p.lat = s.lat; p.sig = s.sig; mk.setLngLat(s); }
      else delete p.a;
      snapQueue = snapQueue.then(() => relink(pts.indexOf(p)));
      return;
    }
    if (p) delete p.m;
    changed();
  });
  el.addEventListener("click", (ev) => {
    ev.stopPropagation();
    if (dragged) return;
    const k = markers.indexOf(mk);
    select(sel === k ? -1 : k);
  });
  el.addEventListener("contextmenu", (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    const k = markers.indexOf(mk);
    const wasAnchor = !!pts[k].a;
    pts.splice(k, 1); markers.splice(k, 1); mk.remove();
    if (sel === k) sel = -1; else if (sel > k) sel--;
    syncSliders();
    // a deleted anchor takes the points along the line on both sides; the anchors
    // around it are joined along the line again
    if (wasAnchor) {
      let i = k - 1, j = k;
      while (i >= 0 && pts[i].m) i--;
      while (j < pts.length && pts[j].m) j++;
      replaceRange(i + 1, j, []);
      if (i >= 0 && pts[i].a) { const p = pts[i]; snapQueue = snapQueue.then(() => relink(pts.indexOf(p))); return; }
    }
    changed();
  });
  return mk;
}
// points are numbered among those the user placed (not the ones along a line)
function label(i) { let n = 0; for (let k = 0; k <= i; k++) if (!pts[k].m) n++; return pts[i].m ? "·" : String(n); }
function relabel() {
  markers.forEach((mk, i) => { const s = mk.getElement().querySelector("span"); if (s) s.textContent = label(i); });
}
function clear() {
  pause();
  follow = false;
  resetFns.forEach((fn) => fn());
  fromTrack = false;
  pts.length = 0; markers.splice(0).forEach((mk) => mk.remove());
  targetSet = false; target = null; targetMarker && targetMarker.remove();
  path = null; pos = 0;
  sel = -1; syncSliders();
  if (view === "cockpit") setView("plan");
  changed();
}
function changed() {
  relabel();
  selUI();
  if (!targetSet) autoTarget();
  drawPath();
  rebuild();
  hint();
}
function hint() {
  $("fly-hint").textContent = pickTarget ? "לחצו על המפה במקום שהמצלמה תביט אליו."
    : view === "cockpit" ? "זה מה שרואים מהמטוס. הסרגלים משנים את התמונה מיד, וסרגל ההתקדמות או בחירת נקודה מזיזים את המטוס."
    : drawMode === "snap" && map.getZoom() < SNAP_MINZOOM ? "התקרבו למפה כדי להצמיד את המסלול לכביש, לשביל או לנחל."
    : drawMode === "snap" && pts.length < 2 ? "לחצו על כביש, שביל או נחל כדי לסמן נקודה עליו. בין נקודה לנקודה המסלול הולך לאורך הקו."
    : !pts.length ? "לחצו על המפה כדי לסמן את נקודות המסלול, לפי הסדר."
    : pts.length < 2 ? "הוסיפו עוד נקודה לפחות."
    : fromTrack ? "המסלול נלקח מהקובץ. לחצו \"טיסה מההתחלה\", או גררו נקודה כדי לשנות אותו."
    : matchMedia("(hover: none)").matches ? "אפשר להוסיף נקודות ולגרור אותן. לחיצה על נקודה בוחרת אותה, כדי לקבוע לה גובה, זווית ומהירות משלה."
    : "אפשר להוסיף נקודות, לגרור אותן ולמחוק בלחיצה ימנית. לחיצה על נקודה בוחרת אותה, כדי לקבוע לה גובה, זווית ומהירות משלה.";
  $("fly-count").textContent = pts.length ? pts.length + " נקודות" : "";
  $("fly-undo").disabled = $("fly-clear").disabled = !pts.length;
}

// the default look-at point is the middle of the path: flying a ring inside a
// crater then looks at its walls on the far side
function autoTarget() {
  if (!pts.length) { target = null; showTarget(); return; }
  let x = 0, y = 0;
  for (const p of pts) { x += p.lng; y += p.lat; }
  target = { lng: x / pts.length, lat: y / pts.length };
  showTarget();
}
function setTarget(ll, byUser) {
  target = { lng: ll.lng, lat: ll.lat };
  if (byUser) targetSet = true;
  showTarget();
  rebuild();
}
function showTarget() {
  const on = active && target && look() === "target";
  if (!targetMarker) {
    const el = document.createElement("div");
    el.className = "marker-target";
    el.title = "נקודת המבט. אפשר לגרור.";
    targetMarker = new maplibregl.Marker({ element: el, draggable: true });
    targetMarker.on("dragend", () => setTarget(targetMarker.getLngLat(), true));
  }
  if (on) targetMarker.setLngLat(target).addTo(map); else targetMarker.remove();
}
function showLookOptions() {
  const l = look();
  $("fly-target-row").hidden = l !== "target";
  $("fly-tilt-row").hidden = l === "target";
  $("fly-yaw-row").hidden = l === "target";
  showTarget();
}

// ---------- map layers ----------
function ensureLayers() {
  geojson(map, "x-fly-snap", emptyFC, [
    { id: "x-fly-snap-line", type: "line", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#e8a33d", "line-width": 8, "line-opacity": 0.55 } },
    { id: "x-fly-snap-pt", type: "circle", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 5, "circle-color": "#e8a33d", "circle-stroke-color": "#fff", "circle-stroke-width": 2 } },
  ]);
  geojson(map, "x-fly-path", emptyFC, [
    { id: "x-fly-casing", type: "line", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#fff", "line-width": 6 } },
    { id: "x-fly-path", type: "line", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#6b3fa0", "line-width": 3, "line-dasharray": [2, 1.5] } },
  ]);
}
function setVis(on) {
  if (!on) showSnap(null);
  for (const id of ["x-fly-casing", "x-fly-path", "x-fly-snap-line", "x-fly-snap-pt"])
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
}
function drawPath() {
  if (!map.getSource("x-fly-path")) return;
  const c = pts.length >= 2 ? curve(pts, $("fly-loop").checked, 12).map((p) => [p.lng, p.lat]) : [];
  map.getSource("x-fly-path").setData(c.length ? { type: "Feature", geometry: { type: "LineString", coordinates: c }, properties: {} } : emptyFC);
}

// ---------- building the flight ----------
// a centripetal Catmull-Rom curve through the points, in local metres
function toXY(p, o) { return [(p.lng - o.lng) * RAD * R * Math.cos(o.lat * RAD), (p.lat - o.lat) * RAD * R]; }
function toLL(x, y, o) { return { lng: o.lng + x / (RAD * R * Math.cos(o.lat * RAD)), lat: o.lat + y / (RAD * R) }; }
function curve(points, loop, per) {
  const o = points[0], P = points.map((p) => toXY(p, o));
  if (loop) P.push(P[0]);
  const n = P.length, out = [];
  const at = (i) => loop ? P[((i % (n - 1)) + (n - 1)) % (n - 1)] : P[Math.max(0, Math.min(n - 1, i))];
  for (let i = 0; i < n - 1; i++) {
    const p0 = at(i - 1), p1 = P[i], p2 = P[i + 1], p3 = at(i + 2);
    const d = (a, b) => Math.max(1e-6, Math.hypot(b[0] - a[0], b[1] - a[1]) ** 0.5);
    const t0 = 0, t1 = d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
    for (let k = 0; k < per; k++) {
      const t = t1 + (t2 - t1) * (k / per);
      const L = (a, b, ta, tb) => [(tb - t) / (tb - ta) * a[0] + (t - ta) / (tb - ta) * b[0], (tb - t) / (tb - ta) * a[1] + (t - ta) / (tb - ta) * b[1]];
      const A1 = L(p0, p1, t0, t1), A2 = L(p1, p2, t1, t2), A3 = L(p2, p3, t2, t3);
      const B1 = L(A1, A2, t0, t2), B2 = L(A2, A3, t1, t3);
      const C = L(B1, B2, t1, t2);
      out.push(toLL(C[0], C[1], o));
    }
  }
  out.push(loop ? toLL(P[0][0], P[0][1], o) : points[points.length - 1]);
  return out;
}

async function rebuild() {
  if (pts.length < 2) { path = null; $("fly-bar").hidden = true; info(); return; }
  const my = ++buildSeq;
  const loop = $("fly-loop").checked;
  const dense = curve(pts, loop, 40);
  // resample at even steps
  const o = dense[0], xy = dense.map((p) => toXY(p, o));
  const cum = [0];
  for (let i = 1; i < xy.length; i++) cum.push(cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
  const L = cum[cum.length - 1];
  if (L < 50) { path = null; info(); return; }
  // where each control point falls along the path (curve() puts point i at index i * 40)
  const cd = [];
  for (let i = 0; i * 40 < cum.length; i++) cd.push(cum[i * 40]);
  const step = Math.max(8, L / 3000), n = Math.floor(L / step) + 1;
  const sx = new Float64Array(n), sy = new Float64Array(n);
  for (let i = 0, j = 0; i < n; i++) {
    const d = Math.min(L, i * step);
    while (j < cum.length - 2 && cum[j + 1] < d) j++;
    const f = (d - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
    sx[i] = xy[j][0] + (xy[j + 1][0] - xy[j][0]) * f;
    sy[i] = xy[j][1] + (xy[j + 1][1] - xy[j][1]) * f;
  }
  const ll = Array.from(sx, (x, i) => toLL(x, sy[i], o));
  $("fly-info").innerHTML = '<span class="loading">מחשב גבהים לאורך המסלול...</span>';
  const z = L > 80000 ? 11 : L > 25000 ? 12 : undefined;
  const ground = await call("elevations", { points: ll.map((p) => [p.lng, p.lat]), z });
  let tgtEle = 0;
  if (target) { const [e] = await call("elevations", { points: [[target.lng, target.lat]] }); tgtEle = Number.isFinite(e) ? e : 0; }
  if (my !== buildSeq) return;
  for (let i = 0; i < n; i++) if (!Number.isFinite(ground[i])) ground[i] = i ? ground[i - 1] : 0;
  // camera height: the highest ground near each point, then smoothed, so the
  // camera clears ridges early and glides instead of following every bump
  path = { o, sx, sy, ll, ground, step, n, L, loop, tgtEle, cd };
  buildParams(path);
  computeAlt(path);
  pos = Math.min(pos, L);
  $("fly-bar").hidden = !active;
  info();
  if (!playing) { if (view === "cockpit" && active) frame(); else syncSeek(); }
}
// camera height: the highest ground near each point, then smoothed, so the
// camera clears ridges early and glides instead of following every bump.
// Only this part depends on the height setting, so the slider can redo it live.
function computeAlt(p) {
  const { ground, step, loop, hA } = p;
  if (follow) {
    // the file's height above the ground at every sample, as it is: the ground is
    // the smooth TIN model, and even light smoothing lifts a steep dip to 10 m
    p.alt = Array.from(ground, (g, i) => g + Math.max(2, hA[i]));
    return;
  }
  const top = runningMax(ground, hA.map((h) => Math.max(1, Math.round(Math.max(150, h * 1.5) / step))), loop);
  let alt = smooth(top, hA.map((h) => Math.max(1, Math.round(Math.max(400, h * 4) / step))), loop);
  alt = alt.map((a, i) => Math.max(a, ground[i] + 0.25 * hA[i]) + hA[i]);
  p.alt = smooth(alt, Math.max(1, Math.round(200 / step)), loop);
}
// height, tilt and speed at every sample: each point's own value or the path's,
// blended between consecutive points with a smoothstep (no kink at the points;
// heights followed from a file blend straight)
function buildParams(p) {
  const m = pts.length, cd = p.cd.slice(0, p.loop ? m + 1 : m);
  const vals = (k) => { const v = pts.map((_, i) => eff(i, k)); if (p.loop) v.push(v[0]); return v; };
  const blend = (v, linear) => {
    const out = new Float64Array(p.n);
    for (let i = 0, j = 0; i < p.n; i++) {
      const d = Math.min(p.L, i * p.step);
      while (j < cd.length - 2 && cd[j + 1] < d) j++;
      const span = cd[j + 1] - cd[j];
      let t = span > 0 ? (d - cd[j]) / span : 0;
      t = Math.max(0, Math.min(1, t));
      const s = linear ? t : t * t * (3 - 2 * t);
      out[i] = v[j] + (v[j + 1] - v[j]) * s;
    }
    return out;
  };
  // heights followed from a file: straight between points, so a sharp dip stays sharp
  p.hA = blend(vals("h"), follow);
  p.tA = blend(vals("tilt"));
  // the look direction turns the short way round from one point to the next
  const yv = vals("yaw");
  for (let i = 1; i < yv.length; i++) yv[i] = yv[i - 1] + wrap180(yv[i] - yv[i - 1]);
  p.yA = blend(yv);
  p.vA = blend(vals("v"));
  // flying time to every sample, for the clock and the seek bar
  const tc = new Float64Array(p.n);
  for (let i = 1; i < p.n; i++) tc[i] = tc[i - 1] + p.step / (((p.vA[i - 1] + p.vA[i]) / 2) / 3.6);
  p.tc = tc;
  p.T = tc[p.n - 1] + Math.max(0, p.L - (p.n - 1) * p.step) / (p.vA[p.n - 1] / 3.6);
  buildTrack(p);
}
// The camera's track and heading. The curve passes every point, so short legs at a
// high speed made sharp corners, and the heading (a chord from behind to ahead)
// turned in kinks. The track is the curve averaged over about half a second of
// flight, so fast turns are rounded like a plane's and slow flights barely change
// (heights followed from a file keep the file's track); the heading is the track's
// direction averaged twice over about 1.5 s of flight (at least 120 m), so the turn
// rate itself changes smoothly.
function buildTrack(p) {
  const n = p.n, secs = (s, min) => Array.from(p.vA, (v) => Math.max(1, Math.round(Math.max(min, (v / 3.6) * s) / p.step)));
  const wp = secs(0.5, 0);
  p.fx = follow ? p.sx : smoothSym(smoothSym(p.sx, wp, p.loop), wp, p.loop);
  p.fy = follow ? p.sy : smoothSym(smoothSym(p.sy, wp, p.loop), wp, p.loop);
  const tx = new Float64Array(n), ty = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = p.loop ? (i - 1 + n) % n : Math.max(0, i - 1), b = p.loop ? (i + 1) % n : Math.min(n - 1, i + 1);
    const dx = p.fx[b] - p.fx[a], dy = p.fy[b] - p.fy[a], l = Math.hypot(dx, dy) || 1;
    tx[i] = dx / l; ty[i] = dy / l;
  }
  const wh = secs(1.5, 120);
  p.hx = smoothSym(smoothSym(tx, wh, p.loop), wh, p.loop);
  p.hy = smoothSym(smoothSym(ty, wh, p.loop), wh, p.loop);
}
// a moving average (w: a number or one per sample). An open path is extended past
// its ends by point reflection (a[-k] = 2 a[0] - a[k]), so the first and last
// samples stay where they are and the window keeps its size up to the ends.
function smoothSym(a, w, loop) {
  const n = a.length, out = new Float64Array(n);
  if (loop) return Float64Array.from(smooth(a, w, true));
  const m = n - 1, pre = new Float64Array(3 * n);
  const ext = (k) => (k < 0 ? 2 * a[0] - a[-k] : k > m ? 2 * a[m] - a[2 * m - k] : a[k]);
  for (let k = -m; k <= 2 * m; k++) pre[k + m + 1] = pre[k + m] + ext(k);
  for (let i = 0; i < n; i++) {
    const wi = Math.min(typeof w === "number" ? w : w[i], m);
    out[i] = (pre[i + wi + m + 1] - pre[i - wi + m]) / (2 * wi + 1);
  }
  return out;
}
let altRaf = 0;
function heightChanged() {
  if (!path || altRaf) return;
  altRaf = requestAnimationFrame(() => {
    altRaf = 0;
    buildParams(path);
    computeAlt(path);
    info();
    if (playing) return;           // the next frame picks it up
    if (view === "cockpit") frame(); else syncSeek();
  });
}
// window sizes may differ per sample (w is a number or an array)
function runningMax(a, w, loop) {
  const n = a.length, out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let m = -Infinity;
    const wi = typeof w === "number" ? w : w[i];
    for (let k = -wi; k <= wi; k++) {
      let j = i + k;
      if (loop) j = ((j % n) + n) % n; else if (j < 0 || j >= n) continue;
      if (a[j] > m) m = a[j];
    }
    out[i] = m;
  }
  return out;
}
function smooth(a, w, loop) {
  const n = a.length, out = new Array(n);
  if (loop) {
    // prefix sums over three copies, so windows can wrap around
    const pre = new Float64Array(3 * n + 1);
    for (let i = 0; i < 3 * n; i++) pre[i + 1] = pre[i] + a[i % n];
    for (let i = 0; i < n; i++) {
      const ww = Math.min(typeof w === "number" ? w : w[i], n - 1);
      out[i] = (pre[n + i + ww + 1] - pre[n + i - ww]) / (2 * ww + 1);
    }
    return out;
  }
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + a[i];
  for (let i = 0; i < n; i++) {
    const wi = typeof w === "number" ? w : w[i];
    const lo = Math.max(0, i - wi), hi = Math.min(n - 1, i + wi);
    out[i] = (pre[hi + 1] - pre[lo]) / (hi - lo + 1);
  }
  return out;
}
function info() {
  if (!path) { $("fly-info").textContent = pts.length >= 2 ? "" : "סמנו לפחות שתי נקודות."; return; }
  $("fly-info").textContent = `אורך ${fmt.km(path.L)} · משך ${clock(path.T)} · גובה ממוצע ${fmt.m(avg(path.alt))}`;
  $("fly-time").textContent = clock(timeAt(pos)) + " / " + clock(path.T);
}
const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;
function clock(s) { s = Math.round(s); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); }

// ---------- the camera ----------
function sample(d) {
  const p = path;
  if (p.loop) d = ((d % p.L) + p.L) % p.L; else d = Math.max(0, Math.min(p.L, d));
  const f = d / p.step, i = Math.min(p.n - 1, Math.floor(f)), j = p.loop ? (i + 1) % p.n : Math.min(p.n - 1, i + 1), t = f - i;
  return { x: p.fx[i] + (p.fx[j] - p.fx[i]) * t, y: p.fy[i] + (p.fy[j] - p.fy[i]) * t,
           alt: p.alt[i] + (p.alt[j] - p.alt[i]) * t, ground: p.ground[i] + (p.ground[j] - p.ground[i]) * t };
}
// the camera at a distance along the path: position, height above sea level
// (true metres, before the exaggeration k is applied to the scene), heading and pitch
function cameraAt(d, k = exag()) {
  const p = path;
  const c = sample(d);
  const ll = toLL(c.x, c.y, p.o);
  let bearing, pitch;
  const l = look();
  if (l === "target" && target) {
    const [tx, ty] = toXY(target, p.o);
    const dx = tx - c.x, dy = ty - c.y, hz = Math.hypot(dx, dy);
    bearing = Math.atan2(dx, dy) / RAD;
    // the scene is stretched vertically by the exaggeration, so is the view angle
    pitch = Math.atan2(hz, (c.alt - p.tgtEle) * k) / RAD;
  } else {
    // the smoothed heading (see buildTrack): turns start and end gently
    bearing = Math.atan2(along(p.hx, d), along(p.hy, d)) / RAD;
    bearing += along(p.yA, d);
    pitch = 90 - along(p.tA, d);
  }
  // past about 88° the point under the screen centre runs off to the horizon
  pitch = Math.max(0, Math.min(88, pitch));
  return { lng: ll.lng, lat: ll.lat, alt: c.alt, ground: c.ground, bearing: ((bearing % 360) + 360) % 360, pitch };
}
// MapLibre's calculateCameraOptionsFromCameraLngLatAltRotation does not suit a low
// camera: past ~84° pitch it puts the map centre 10 km out, so the zoom drops to ~13
// and the ground near the camera is drawn from coarse tiles (the low camera sits
// inside that mesh: the bottom of the picture is cut and streaked); below 84° it puts
// the centre on the ground, and a camera a few tens of metres up then needs a zoom
// above maxZoom, which jumpTo clamps by moving the camera up and back. The two
// alternate along a flight with low tilts, and the camera and the tiles jump.
// So the centre is placed here: on the view ray where it meets the ground, no
// nearer than maxZoom allows and no farther than 10 km. The camera is where asked.
function cameraOptions(c, k) {
  const tr = map.transform, alt = c.alt * k;
  const cam = maplibregl.MercatorCoordinate.fromLngLat({ lng: c.lng, lat: c.lat }, alt);
  const s = cam.meterInMercatorCoordinateUnits();
  const cosP = Math.cos(c.pitch * RAD), sinP = Math.sin(c.pitch * RAD);
  // the map's zoom follows from the distance to the centre (in mercator units)
  const ccd = tr.cameraToCenterDistance, ts = tr.tileSize || 512;
  const dMin = ccd / (ts * 2 ** (map.getMaxZoom() - 0.05)) / s;
  const agl = Math.max(1, (c.alt - c.ground) * k);
  const D = Math.max(dMin, Math.min(10000, cosP > 1e-3 ? agl / cosP : Infinity));
  const b = c.bearing * RAD, hz = D * sinP * s;
  const center = new maplibregl.MercatorCoordinate(cam.x + Math.sin(b) * hz, cam.y - Math.cos(b) * hz).toLngLat();
  return { center, elevation: alt - D * cosP, zoom: Math.log2(ccd / (D * s * ts)), bearing: c.bearing, pitch: c.pitch, roll: 0 };
}
function frame() {
  if (!path) return;
  const k = exag(), c = cameraAt(pos, k);
  map.jumpTo(cameraOptions(c, k));
  syncSeek();
}
function syncSeek() {
  if (!path) return;
  $("fly-seek").value = Math.round((pos / path.L) * 1000);
  $("fly-time").textContent = clock(timeAt(pos)) + " / " + clock(path.T);
  const c = sample(pos);
  $("fly-alt").textContent = "גובה " + fmt.m(c.alt) + " (" + fmt.m(c.alt - c.ground) + " מעל הקרקע)";
}
function preview() { if (path && active && !playing && view === "cockpit") frame(); }

async function play(fromStart) {
  if (!path) { if (pts.length >= 2) await rebuild(); if (!path) return toast("סמנו לפחות שתי נקודות"); }
  if (!map.terrain) $("btn-3d").click();
  if (fromStart || pos >= path.L - 1) pos = 0;
  playing = true;
  view = "cockpit";
  document.querySelectorAll("#fly-view button").forEach((b) => b.classList.toggle("on", b.dataset.view === "cockpit"));
  hint();
  // a recording still waiting for the tiles starts now, so the video has the whole flight
  if (recStart) recStart();
  document.body.classList.add("flying");
  setVis(false);
  markers.forEach((mk) => mk.remove());
  targetMarker && targetMarker.remove();
  $("fly-play").classList.add("on");
  $("fly-play").setAttribute("aria-label", "השהיה");
  sheetMin(true);
  lastT = performance.now();
  frame();
  raf = requestAnimationFrame(tick);
}
function tick(t) {
  if (!playing) return;
  const dt = Math.min(0.25, (t - lastT) / 1000);
  lastT = t;
  pos += dt * speedAt(pos) / 3.6;
  if (pos >= path.L) {
    if (path.loop && !rec) pos -= path.L;
    else { pos = path.L; frame(); pause(); if (rec) stopRecording(); return; }
  }
  frame();
  raf = requestAnimationFrame(tick);
}
function pause() {
  if (!playing) return;
  playing = false;
  cancelAnimationFrame(raf);
  if (rec) stopRecording();
  document.body.classList.remove("flying");
  $("fly-play").classList.remove("on");
  $("fly-play").setAttribute("aria-label", "הפעלה");
  // the camera stays where the flight stopped: that is the cockpit view, and the
  // editing markers come back with "מבט על"
}
function overview() {
  if (pts.length < 2) return;
  const b = new maplibregl.LngLatBounds();
  pts.forEach((p) => b.extend([p.lng, p.lat]));
  map.fitBounds(b, { padding: innerWidth < 760 ? 50 : { top: 90, bottom: 140, left: 80, right: 380 }, pitch: 45, duration: 900, maxZoom: 15 });
}

// ---------- video ----------
// the map is drawn into a second canvas with the credits on it, and that canvas is recorded
function record() {
  if (!path) return toast("סמנו לפחות שתי נקודות");
  if (!window.MediaRecorder) return toast("הדפדפן הזה לא תומך בהקלטת וידאו", { type: "error" });
  const src = map.getCanvas();
  const cv = document.createElement("canvas");
  cv.width = src.width - (src.width % 2); cv.height = src.height - (src.height % 2);
  const g = cv.getContext("2d");
  const credit = [...document.querySelectorAll(".maplibregl-ctrl-attrib-inner")].map((e) => e.textContent).join(" ").replace(/\s+/g, " ").trim();
  const dpr = devicePixelRatio || 1;
  const draw = () => {
    g.drawImage(src, 0, 0, cv.width, cv.height);
    const fs = Math.round(11 * dpr);
    g.font = `${fs}px system-ui, sans-serif`;
    const text = "טופו ישראל · " + credit;
    const w = Math.min(cv.width - 8 * dpr, g.measureText(text).width + 12 * dpr);
    g.fillStyle = "rgba(255,255,255,.75)";
    g.fillRect(cv.width - w - 4 * dpr, cv.height - fs - 10 * dpr, w, fs + 8 * dpr);
    g.fillStyle = "#1d2420"; g.direction = "rtl"; g.textAlign = "right";
    g.fillText(text, cv.width - 10 * dpr, cv.height - 9 * dpr, w - 12 * dpr);
  };
  const types = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"];
  const type = types.find((t) => MediaRecorder.isTypeSupported(t)) || "";
  const stream = cv.captureStream(30);
  const mr = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 12e6 });
  const chunks = [];
  mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  mr.onerror = () => { toast("ההקלטה נכשלה", { type: "error" }); stopRecording(); };
  mr.onstop = () => {
    if (!chunks.length) return toast("ההקלטה נכשלה, לא נקלטו תמונות", { type: "error" });
    const blob = new Blob(chunks, { type: mr.mimeType || "video/webm" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "topo-il-flight." + (blob.type.includes("mp4") ? "mp4" : "webm");
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast("הסרטון הורד", { type: "success" });
  };
  // draw on every render, right after MapLibre paints, while the frame is still there
  map.on("render", draw);
  recDraw = draw;
  rec = mr;
  $("fly-rec").classList.add("on");
  document.body.classList.add("recording");
  pos = 0; frame();
  // give the tiles at the start a moment to load before rolling, but never wait
  // for "idle" alone: at a high pitch over imagery it can take very long
  let wait = 0;
  const start = () => {
    clearTimeout(wait);
    if (rec !== mr || mr.state !== "inactive") return;
    recStart = null;
    draw(); mr.start(500);
    toast("מקליט. הסרטון יורד בסוף הטיסה.", { type: "loading" });
    if (!playing) play();
  };
  recStart = start;
  map.once("idle", start);
  wait = setTimeout(start, 4000);
  toast("מכין את ההקלטה...", { type: "loading" });
}
function stopRecording() {
  if (!rec) return;
  const mr = rec;
  rec = null;
  $("fly-rec").classList.remove("on");
  document.body.classList.remove("recording");
  recStart = null;
  map.off("render", recDraw);
  if (mr.state !== "inactive") mr.stop();
  else toast("ההקלטה בוטלה");
  pause();
}

/**
 * Fly along a given line (an imported track, see tracks.js and flightfiles.js):
 * [[lng, lat], ...] or [{ lng, lat, h?, tilt?, v? }, ...] (a point's own height
 * above ground, tilt and speed), already thinned to a few dozen points, since the
 * flight runs a smooth curve through them. o: { look, at, loop, h, tilt, v } for
 * the whole path. Call it after the app has switched to flight mode.
 */
export async function loadPath(line, o = {}) {
  const p = line.map((q) => (Array.isArray(q) ? { lng: q[0], lat: q[1] } : q));
  await load({ ...o, p });
}

/** The built flight, for the route-file export (flightfiles.js), or null. */
export function plan() {
  if (!path) return null;
  const p = path;
  return {
    state: getState(), L: p.L, T: p.T, loop: p.loop, look: look(),
    camera: (d) => cameraAt(d, 1), timeAt, speedAt,
    // the control points with their values, and where each falls along the path
    points: pts.map((q, i) => ({ lng: q.lng, lat: q.lat, d: p.cd[i], h: eff(i, "h"), tilt: eff(i, "tilt"), v: eff(i, "v"), yaw: eff(i, "yaw"), own: own(i) })),
  };
}
/**
 * Give each point its own height above the ground so that the camera passes it at
 * the given height above sea level (abs[i], null to leave a point alone). The camera
 * height is smoothed over the ground around it, so the heights are tuned a few times
 * against the built path. Used for heights from a route file.
 */
export function fitHeights(abs) {
  if (!path) return;
  const at = (i) => Math.min(path.n - 1, Math.round(path.cd[i] / path.step));
  pts.forEach((p, i) => { if (Number.isFinite(abs[i])) p.h = Math.max(20, Math.min(3000, abs[i] - path.ground[at(i)])); });
  for (let it = 0; it < 6; it++) {
    buildParams(path); computeAlt(path);
    let worst = 0;
    pts.forEach((p, i) => {
      if (!Number.isFinite(abs[i])) return;
      const err = path.alt[at(i)] - abs[i];
      const h = Math.max(20, Math.min(3000, p.h - err));
      worst = Math.max(worst, Math.abs(h - p.h));
      p.h = h;
    });
    if (worst < 5) break;
  }
  pts.forEach((p, i) => { if (Number.isFinite(abs[i])) p.h = Math.round(p.h / 5) * 5; });
  buildParams(path); computeAlt(path);
  syncSliders(); selUI(); info();
  if (view === "cockpit" && !playing) frame(); else syncSeek();
}
const resetFns = [];
/** fn() runs when the flight is cleared or replaced, so a note about a file goes stale. */
export function onReset(fn) { resetFns.push(fn); }

// Replace the whole flight: o.p the points (each may carry h / tilt / v), o.h,
// o.v, o.tilt the path's values, o.look (undefined keeps the current one), o.at
// (a look-at point), o.loop, o.f (follow the points' heights above the ground as they are).
async function load(o, { camera = false } = {}) {
  pause();
  resetFns.forEach((fn) => fn());
  if (Number.isFinite(o.h)) defs.h = o.h;
  if (Number.isFinite(o.v)) defs.v = o.v;
  if (Number.isFinite(o.tilt)) defs.tilt = o.tilt;
  $("fly-loop").checked = !!o.loop;
  follow = o.f === 1 || o.f === true;
  // no look given (a plain track): keep the one chosen. Old looks "left" / "right"
  // are a look direction of -90 / 90.
  let want = o.look === undefined ? look() : o.look || "forward";
  if (o.look !== undefined) defs.yaw = Number.isFinite(o.yaw) ? wrap180(o.yaw) : want === "left" ? -90 : want === "right" ? 90 : 0;
  if (want === "left" || want === "right") want = "forward";
  const lk = document.querySelector(`#fly-look button[data-look="${want}"]`) ? want : "forward";
  document.querySelectorAll("#fly-look button").forEach((b) => b.classList.toggle("on", b.dataset.look === lk));
  sel = -1; pos = 0;
  syncSliders();
  showLookOptions();
  pts.length = 0; markers.splice(0).forEach((mk) => mk.remove());
  fromTrack = o.p.length > 12 && !o.p.some((q) => q.a);
  if (o.sm != null) setDraw(o.sm ? "snap" : "free");
  for (const q of o.p) {
    const pt = { lng: q.lng, lat: q.lat };
    for (const k of KEYS) if (Number.isFinite(q[k])) pt[k] = k === "yaw" ? wrap180(q[k]) : q[k];
    if (q.a) pt.a = q.a;
    if (q.m) pt.m = 1;
    pts.push(pt);
    markers.push(makeMarker(pts.length - 1));
  }
  targetSet = false;
  if (o.at && o.at.lng != null) { target = { lng: o.at.lng, lat: o.at.lat }; targetSet = true; }
  if (view === "cockpit") setView("plan");
  else if (active) showEditing(true);
  changed();
  showTarget();
  await rebuild();
  if (!camera) overview();
}

// ---------- share link state (see state.js; old ?fly= links are read there too) ----------
export function getState() {
  if (!pts.length) return null;
  const lk = look();
  // points with their own values: "<index>h300t30v80y-90" per point, joined by "_"
  const ownStr = pts.map((p, i) => (own(i) ? i + (p.h != null ? "h" + p.h : "") + (p.tilt != null ? "t" + p.tilt : "") + (p.v != null ? "v" + p.v : "") + (p.yaw != null ? "y" + p.yaw : "") : null))
    .filter(Boolean).join("_");
  return {
    p: pts.map((p) => ({ lng: p.lng, lat: p.lat })), h: defs.h, v: defs.v, look: lk === "forward" ? null : lk,
    at: lk === "target" && targetSet ? target : null,
    tilt: lk === "target" ? null : defs.tilt, yaw: lk === "target" || !defs.yaw ? null : defs.yaw, loop: $("fly-loop").checked ? 1 : null, f: follow ? 1 : null,
    o: ownStr || null,
    // points snapped to a line: "<index><kind>" joined by "_"; the points between two
    // of them are the ones along the line
    s: pts.map((p, i) => (p.a ? i + p.a : null)).filter(Boolean).join("_") || null,
    sm: drawMode === "snap" ? 1 : null,
  };
}
export async function setState(o, ctx = {}) {
  const ps = list(o.p).map((p) => ({ lng: p.lng, lat: p.lat }));
  if (!ps.length) return;
  for (const part of String(o.o || "").split("_")) {
    const m = /^(\d+)((?:[htvy]-?\d+(?:\.\d+)?)+)$/.exec(part);
    if (!m || !ps[+m[1]]) continue;
    for (const [, k, v] of m[2].matchAll(/([htvy])(-?\d+(?:\.\d+)?)/g)) ps[+m[1]][{ h: "h", t: "tilt", v: "v", y: "yaw" }[k]] = +v;
  }
  let last = -1;
  for (const part of String(o.s || "").split("_")) {
    const m = /^(\d+)([rwt])$/.exec(part), i = m ? +m[1] : -1;
    if (!ps[i] || i <= last) continue;
    ps[i].a = m[2];
    if (last >= 0) for (let k = last + 1; k < i; k++) ps[k].m = 1;
    last = i;
  }
  // a link without a camera: frame the whole path
  await load({ ...o, look: o.look || "forward", p: ps }, { camera: !!ctx.camera });
}
