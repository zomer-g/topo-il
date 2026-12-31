// Measure mode (מדידה): distance along a line, or the area and perimeter of a polygon.
// Each leg between two clicked points is one of three kinds:
//   "a" straight (מרחק אוויר), "r" along roads and paths (דרך), "l" along any existing
//   line (תוואי קיים: roads, paths, streams, railways, narrowed by the kind chips).
// Legs along a line reuse snapline.js: a click snaps to the nearest line and the way
// between two snapped points comes from its Dijkstra over the OpenMapTiles z14 lines.
// That works under every base map and costs the server nothing; the bike graph would
// only know the roads a bike may take.
// Heights: the whole line is sampled once in the analysis worker ("profile"), at the
// DEM resolution, and split back into legs for the surface length, climb and descent.
import { $, fmt, toast, toastOk, toastErr, call, latestOnly, geojson, emptyFC } from "./util.js";
import { touch, list } from "./state.js";
import * as tunnels from "./tunnels.js";
import * as snap from "./snapline.js";
import * as section from "./section.js";

const RAD = Math.PI / 180, R = 6371008.8;
const SNAP_MINZOOM = 11, MAX_SAMPLES = 6000;
const KIND_NAME = { a: "מרחק אוויר", r: "דרך", l: "תוואי קיים" };
const COLOR = "#1f6fd1";
const hoverDev = matchMedia("(hover: hover)");

let map, opts = {};
let active = false, drawing = false;
let type = "d";            // "d" distance, "a" area
let draw = "a";            // kind of the next leg
let lineKinds = "rwt";     // what "תוואי קיים" snaps to
let pts = [];              // [{ lng, lat, k, s }]: k = kind of the leg that ends here
                           // (for an area, pts[0].k is the closing leg); s = the line it is snapped to
let markers = [], labels = [], totalLabel = null;
let legs = [];             // [{ coords, k, ok }] from pts[i] to the next point
let result = null;         // the DEM numbers, or null while they are computed
let gen = 0, queue = Promise.resolve(), hoverSeq = 0, hoverRaf = 0, snapShown = false;
let rubber = null;         // the cursor while drawing (desktop), for the line to it

// ---------- setup ----------
export function init(m, o = {}) {
  map = m; opts = o;
  snap.init(map);
  document.querySelectorAll("#ms-type button").forEach((b) => (b.onclick = () => setType(b.dataset.t)));
  document.querySelectorAll("#ms-draw button").forEach((b) => (b.onclick = () => setDraw(b.dataset.d)));
  document.querySelectorAll("#ms-kinds button").forEach((b) => (b.onclick = () => {
    lineKinds = b.dataset.k;
    syncButtons(); hint();
    touch();
  }));
  $("ms-done").onclick = () => (drawing ? finish() : start());
  $("ms-undo").onclick = undo;
  $("ms-clear").onclick = () => { clear(); start(); };
  $("ms-copy").onclick = copy;
  $("ms-section").onclick = () => {
    const c = fullCoords();
    if (c.length >= 2) section.openRoute(type === "a" ? "היקף המצולע" : "המדידה", c, "measure");
  };
  map.on("dblclick", (e) => {
    if (!active || !drawing) return;
    e.preventDefault();
    // the two clicks of a double click each added a point; keep one
    while (pts.length > 1 && nearPx(pts[pts.length - 1], pts[pts.length - 2], 8)) pts.pop();
    syncMarkers(); recompute(); finish();
  });
  map.on("mousemove", (e) => {
    if (!active || !drawing || !hoverDev.matches) return;
    rubber = e.lngLat;
    drawRubber();
    hoverSnap(e.lngLat);
  });
  map.on("mouseout", () => { rubber = null; drawRubber(); showSnap(null); });
  map.on("zoomend", () => { if (active) hint(); });
  syncButtons();
}

function ensureLayers() {
  if (map.getSource("x-meas")) return;
  geojson(map, "x-meas", emptyFC, [
    { id: "x-meas-fill", type: "fill", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": COLOR, "fill-opacity": 0.14 } },
    { id: "x-meas-casing", type: "line", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#fff", "line-width": 6 } },
    { id: "x-meas-line", type: "line", filter: ["all", ["==", ["geometry-type"], "LineString"], ["==", ["get", "ok"], 1]], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": COLOR, "line-width": 3 } },
    // a leg that should follow a line but could not: drawn straight and dashed
    { id: "x-meas-dash", type: "line", filter: ["all", ["==", ["geometry-type"], "LineString"], ["==", ["get", "ok"], 0]], paint: { "line-color": COLOR, "line-width": 3, "line-dasharray": [1.5, 1.5] } },
  ]);
  geojson(map, "x-meas-rb", emptyFC, [
    { id: "x-meas-rb", type: "line", paint: { "line-color": COLOR, "line-width": 2, "line-opacity": 0.7, "line-dasharray": [2, 2] } },
  ]);
  geojson(map, "x-meas-snap", emptyFC, [
    { id: "x-meas-snap-line", type: "line", filter: ["==", ["geometry-type"], "LineString"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#e8a33d", "line-width": 8, "line-opacity": 0.55 } },
    { id: "x-meas-snap-pt", type: "circle", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 5, "circle-color": "#e8a33d", "circle-stroke-color": "#fff", "circle-stroke-width": 2 } },
  ]);
}
function setVisible(on) {
  for (const id of ["x-meas-fill", "x-meas-casing", "x-meas-line", "x-meas-dash", "x-meas-rb", "x-meas-snap-line", "x-meas-snap-pt"])
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  for (const mk of [...markers, ...labels, totalLabel]) if (mk) on ? mk.addTo(map) : mk.remove();
}

// ---------- mode ----------
export function activate() {
  active = true;
  ensureLayers();
  setVisible(true);
  if (!pts.length) start();
  syncButtons(); hint(); render();
}
export function deactivate() {
  if (drawing) finish(true);
  active = false;
  rubber = null; drawRubber(); showSnap(null);
  setVisible(false);
}

function start() {
  drawing = true;
  map.doubleClickZoom.disable();
  map.getCanvas().style.cursor = "crosshair";
  syncButtons(); hint();
}
function finish(quiet) {
  if (!drawing) return;
  drawing = false;
  rubber = null; drawRubber(); showSnap(null);
  map.getCanvas().style.cursor = "";
  setTimeout(() => map.doubleClickZoom.enable(), 350);
  syncButtons(); hint();
  if (!quiet && matchMedia("(max-width: 760px)").matches && opts.sheetMin && pts.length > 1) opts.sheetMin(false);
}

function setType(t) {
  type = t === "a" ? "a" : "d";
  syncButtons(); hint();
  recompute();
  touch();
}
function setDraw(d) {
  draw = KIND_NAME[d] ? d : "a";
  if (draw === "a") showSnap(null);
  // a new kind applies to the legs drawn from now on; picking one again draws more
  if (!drawing) start();
  syncButtons(); hint();
  touch();
}

function syncButtons() {
  document.querySelectorAll("#ms-type button").forEach((b) => b.classList.toggle("on", b.dataset.t === type));
  document.querySelectorAll("#ms-draw button").forEach((b) => b.classList.toggle("on", b.dataset.d === draw));
  document.querySelectorAll("#ms-kinds button").forEach((b) => b.classList.toggle("on", b.dataset.k === lineKinds));
  $("ms-kinds").hidden = draw !== "l";
  const n = pts.length, enough = n >= (type === "a" ? 3 : 2);
  $("ms-done").textContent = drawing ? "סיום" : "הוספת נקודות";
  $("ms-done").disabled = drawing && !enough;
  $("ms-undo").hidden = !n;
  $("ms-clear").hidden = !n;
  $("ms-copy").hidden = !enough;
  $("ms-section").hidden = !enough;
}

function hint() {
  const n = pts.length, touchDev = !hoverDev.matches;
  const need = type === "a" ? 3 : 2;
  let h;
  if (!drawing) h = touchDev ? "גררו נקודה כדי להזיז אותה. \"הוספת נקודות\" ממשיכה את הקו."
    : "גררו נקודה כדי להזיז אותה, לחיצה ימנית על נקודה מוחקת אותה. \"הוספת נקודות\" ממשיכה את הקו.";
  else if (draw !== "a" && map.getZoom() < SNAP_MINZOOM) h = "התקרבו למפה כדי להצמיד נקודות ל" + (draw === "r" ? "דרך." : "תוואי.");
  else if (draw === "r") h = n ? "לחצו על כביש או שביל. בין הנקודות המדידה הולכת לאורך הדרך." : "לחצו על כביש או שביל כדי לסמן את נקודת ההתחלה עליו.";
  else if (draw === "l") {
    const what = { r: "כביש או שביל", w: "נחל", t: "מסילה" }[lineKinds] || "כביש, שביל, נחל או מסילה";
    h = n ? "לחצו על " + what + ". בין הנקודות המדידה הולכת לאורך הקו." : "לחצו על " + what + " כדי לסמן נקודה עליו.";
  }
  else if (!n) h = type === "a" ? "לחצו על המפה כדי לסמן את פינות המצולע, לפי הסדר." : "לחצו על המפה כדי לסמן את נקודת ההתחלה.";
  else if (n < need) h = type === "a" ? "עוד פינות. המצולע נסגר מעצמו אל הנקודה הראשונה." : "לחצו על הנקודה הבאה.";
  else h = "עוד נקודות, או לחיצה כפולה או \"סיום\" כדי לסיים." + (type === "a" ? " לחיצה על הנקודה הראשונה גם מסיימת." : "");
  $("ms-hint").textContent = h;
}

// ---------- clicks ----------
export function onClick(e) {
  if (!drawing) return;
  const t = e.originalEvent && e.originalEvent.target;
  if (t && t.closest && t.closest(".maplibregl-marker")) return;
  const ll = { lng: e.lngLat.lng, lat: e.lngLat.lat };
  queue = queue.then(() => addPoint(ll)).catch((err) => console.warn(err));
}

function snapTol(ll) {
  const px = hoverDev.matches ? 14 : 24;
  return px * 40075016.7 * Math.cos(ll.lat * RAD) / (512 * 2 ** map.getZoom());
}
const kindsFor = (k) => (k === "r" ? "r" : lineKinds);

async function addPoint(ll) {
  const k = draw;
  let p = { lng: ll.lng, lat: ll.lat, k };
  if (k !== "a") {
    if (map.getZoom() < SNAP_MINZOOM) return toast("התקרבו למפה כדי להצמיד נקודות לתוואי");
    const s = await snap.nearest(ll, snapTol(ll), kindsFor(k)).catch(() => null);
    if (!s) return toast(k === "r" ? "אין כאן דרך. לחצו על כביש או שביל, או עברו למרחק אוויר." : "אין כאן קו להצמדה. לחצו על כביש, שביל או נחל, או עברו למרחק אוויר.");
    p = { lng: s.lng, lat: s.lat, k, s: { kind: s.kind, sig: s.sig } };
    showSnap(null);
  }
  // an area closes on its first point: a click on it ends the drawing
  if (type === "a" && pts.length >= 3 && nearPx(p, pts[0], 12)) { finish(); return; }
  // an area closes with the kind of leg drawn last
  if (type === "a" && pts.length) pts[0].k = k;
  pts.push(p);
  syncMarkers();
  recompute();
  touch();
}

function undo() {
  if (!pts.length) return;
  pts.pop();
  syncMarkers();
  recompute();
  if (!pts.length) start();
  touch();
}

export function clear() {
  pts = []; legs = []; result = null; gen++;
  syncMarkers();
  section.close("measure");
  render();
  touch();
}

// ---------- markers ----------
function syncMarkers() {
  while (markers.length > pts.length) markers.pop().remove();
  pts.forEach((p, i) => {
    if (!markers[i]) markers[i] = makeMarker();
    const el = markers[i].getElement();
    el.classList.toggle("end", i === 0 || (type === "d" && i === pts.length - 1));
    el.classList.toggle("snapped", !!p.s);
    markers[i].setLngLat(p);
    if (active) markers[i].addTo(map);
  });
  syncButtons(); hint();
}
function makeMarker() {
  const el = document.createElement("div");
  el.className = "meas-vtx";
  const mk = new maplibregl.Marker({ element: el, draggable: true });
  let dragged = false;
  mk.on("dragstart", () => (dragged = true));
  mk.on("drag", () => {
    const p = pts[markers.indexOf(mk)];
    if (!p) return;
    const ll = mk.getLngLat();
    p.lng = ll.lng; p.lat = ll.lat;
    recompute(true);
  });
  mk.on("dragend", async () => {
    setTimeout(() => (dragged = false), 0);
    const p = pts[markers.indexOf(mk)];
    if (!p) return;
    if (p.s) {
      // a snapped point stays on a line of its kind: snap it again where it was dropped
      const ll = mk.getLngLat();
      const s = await snap.nearest(ll, snapTol(ll) * 2, p.s.kind).catch(() => null);
      if (s) { p.lng = s.lng; p.lat = s.lat; p.s = { kind: s.kind, sig: s.sig }; mk.setLngLat(s); }
      else delete p.s;
      mk.getElement().classList.toggle("snapped", !!p.s);
    }
    recompute();
    touch();
  });
  el.addEventListener("click", (ev) => {
    ev.stopPropagation();
    if (dragged) return;
    // a tap on the first point closes the polygon
    if (drawing && type === "a" && markers.indexOf(mk) === 0 && pts.length >= 3) finish();
  });
  el.addEventListener("contextmenu", (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    const k = markers.indexOf(mk);
    pts.splice(k, 1); markers.splice(k, 1); mk.remove();
    syncMarkers(); recompute(); touch();
  });
  return mk;
}

// ---------- legs ----------
// leg i runs from pts[i] to pts[i + 1]; an area has one more, from the last point back to
// the first, of the kind stored on the first point
function legPairs() {
  const out = [];
  for (let i = 0; i + 1 < pts.length; i++) out.push([pts[i], pts[i + 1], pts[i + 1].k]);
  if (type === "a" && pts.length >= 3) out.push([pts[pts.length - 1], pts[0], pts[0].k]);
  return out;
}
const legCache = new Map();
async function legLine(a, b, k) {
  const straight = { coords: [[a.lng, a.lat], [b.lng, b.lat]], k, ok: 1 };
  if (k === "a") return straight;
  const key = [a.lng, a.lat, b.lng, b.lat, k, k === "l" ? lineKinds : ""].map((v) => (typeof v === "number" ? v.toFixed(6) : v)).join(",");
  if (legCache.has(key)) return legCache.get(key);
  const kinds = kindsFor(k);
  // both ends must be on a line; a point drawn as "straight" is looked up near where it is
  const on = async (p) => (p.s && kinds.includes(p.s.kind) ? { ...p, kind: p.s.kind, sig: p.s.sig }
    : snap.nearest(p, 80, kinds).then((s) => s && { ...s, kind: s.kind }).catch(() => null));
  const A = await on(a), B = await on(b);
  let line = null;
  if (A && B) { try { line = await snap.route(A, B); } catch (err) { console.warn(err); } }
  const res = line ? { coords: [[a.lng, a.lat], ...line, [b.lng, b.lat]].filter((c, i, arr) => !i || c[0] !== arr[i - 1][0] || c[1] !== arr[i - 1][1]), k, ok: 1 }
    : { ...straight, ok: 0 };
  if (legCache.size > 300) legCache.delete(legCache.keys().next().value);
  legCache.set(key, res);
  return res;
}

// fast: while a point is dragged the legs next to it are drawn straight
async function recompute(dragging = false) {
  const my = ++gen;
  const pairs = legPairs();
  if (dragging) {
    legs = pairs.map(([a, b, k], i) => {
      const old = legs[i];
      const moved = !old || old.coords[0][0] !== a.lng || old.coords[0][1] !== a.lat
        || old.coords[old.coords.length - 1][0] !== b.lng || old.coords[old.coords.length - 1][1] !== b.lat;
      return moved ? { coords: [[a.lng, a.lat], [b.lng, b.lat]], k, ok: k === "a" ? 1 : 0, temp: 1 } : old;
    });
    result = null;
    render();
    return;
  }
  // the straight legs show at once, the ones along a line as soon as they are found
  legs = pairs.map(([a, b, k]) => ({ coords: [[a.lng, a.lat], [b.lng, b.lat]], k, ok: k === "a" ? 1 : 0, temp: k !== "a" ? 1 : 0 }));
  result = null;
  render();
  const done = await Promise.all(pairs.map(([a, b, k]) => legLine(a, b, k)));
  if (my !== gen) return;
  if (done.some((l, i) => !l.ok && pairs[i][2] !== "a")) toast("לא נמצאה דרך לאורך התוואי בין חלק מהנקודות, והן חוברו בקו ישר (מקווקו)");
  legs = done;
  render();
  heights(my);
  if (section.isOpen("measure")) $("ms-section").onclick();
}

// ---------- numbers ----------
function hav(a, b) {
  const dLat = (b[1] - a[1]) * RAD, dLng = (b[0] - a[0]) * RAD;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
const lineLen = (c) => { let L = 0; for (let i = 1; i < c.length; i++) L += hav(c[i - 1], c[i]); return L; };
function fullCoords() {
  const out = [];
  for (const l of legs) for (const c of l.coords) {
    const q = out[out.length - 1];
    if (!q || q[0] !== c[0] || q[1] !== c[1]) out.push(c);
  }
  return out;
}
// area of a ring on the sphere, m² (the formula of Chamberlain and Duquette, as turf uses)
function ringArea(c) {
  const n = c.length;
  if (n < 3) return 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const p1 = c[i], p2 = c[(i + 1) % n], p3 = c[(i + 2) % n];
    s += (p3[0] - p1[0]) * RAD * Math.sin(p2[1] * RAD);
  }
  return Math.abs(s * R * R / 2);
}

// surface length, climb and descent from the DEM: the whole line sampled once,
// split back into its legs
const heights = latestOnly(async (my) => {
  const coords = fullCoords();
  if (coords.length < 2) return;
  const len = lineLen(coords);
  if (len < 1) return;
  const cell = 2 * Math.PI * 6378137 * Math.cos(coords[0][1] * RAD) / (512 * 2 ** (opts.maxzoom || 13));
  const step = Math.max(cell, len / MAX_SAMPLES);
  let r;
  try { r = await call("profile", { coords, step }); } catch (err) { console.warn(err); return; }
  if (my !== gen) return;
  // where each leg ends along the line
  const ends = [];
  let acc = 0;
  for (const l of legs) { acc += lineLen(l.coords); ends.push(acc); }
  const per = legs.map(() => ({ surf: 0, up: 0, down: 0, ref: NaN }));
  const all = { surf: 0, up: 0, down: 0, ref: NaN, min: Infinity, max: -Infinity, valid: 0 };
  const { dist, ele } = r;
  const climb = (o, e) => {
    if (Number.isNaN(e)) return;
    if (Number.isNaN(o.ref)) o.ref = e;
    else if (e - o.ref >= 1) { o.up += e - o.ref; o.ref = e; }
    else if (o.ref - e >= 1) { o.down += o.ref - e; o.ref = e; }
  };
  let li = 0;
  for (let i = 0; i < dist.length; i++) {
    while (li < ends.length - 1 && dist[i] > ends[li] + 0.01) { li++; climb(per[li], ele[i - 1]); }
    const e = ele[i];
    if (!Number.isNaN(e)) { all.valid++; if (e < all.min) all.min = e; if (e > all.max) all.max = e; }
    if (i) {
      const dd = dist[i] - dist[i - 1], dh = Number.isNaN(e) || Number.isNaN(ele[i - 1]) ? 0 : e - ele[i - 1];
      const s = Math.hypot(dd, dh);
      all.surf += s; per[li].surf += s;
    }
    climb(all, e); climb(per[li], e);
  }
  result = { all, per };
  render();
  // through a tunnel the line does not climb the mountain: the same sums with the tunnel's estimated height
  const tun = await tunnels.along(r);
  if (my !== gen || !tun || !(tun.names.length || tun.blind.length)) return;
  result.tun = tun;
  render();
});

function summary() {
  const len = legs.reduce((s, l) => s + lineLen(l.coords), 0);
  return { len, area: type === "a" && pts.length >= 3 ? ringArea(fullCoords()) : 0 };
}
const fmtArea = (a) => {
  const n = (v, d) => v.toLocaleString("he-IL", { maximumFractionDigits: d });
  const parts = [];
  if (a < 1e6) parts.push(n(Math.round(a), 0) + ' מ"ר');
  parts.push(n(a / 1000, a < 10000 ? 2 : a < 1e6 ? 1 : 0) + " דונם");
  if (a >= 1e5) parts.push(n(a / 1e6, a < 1e7 ? 2 : 1) + ' קמ"ר');
  return parts;
};
const legLabel = (l) => fmt.km(lineLen(l.coords));

// ---------- drawing ----------
function render() {
  const enough = pts.length >= (type === "a" ? 3 : 2);
  if (map.getSource("x-meas")) {
    const feats = legs.map((l) => ({ type: "Feature", properties: { ok: l.ok }, geometry: { type: "LineString", coordinates: l.coords } }));
    if (type === "a" && enough) {
      const ring = fullCoords();
      ring.push(ring[0]);
      feats.unshift({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } });
    }
    map.getSource("x-meas").setData({ type: "FeatureCollection", features: feats });
  }
  // a label on each leg (its map length), and the total at the end or in the middle of the area
  while (labels.length > legs.length) labels.pop().remove();
  legs.forEach((l, i) => {
    if (!labels[i]) {
      const el = document.createElement("div");
      el.className = "meas-lbl";
      labels[i] = new maplibregl.Marker({ element: el });
    }
    labels[i].getElement().textContent = legLabel(l);
    labels[i].setLngLat(midpoint(l.coords));
    if (active) labels[i].addTo(map);
  });
  const s = summary();
  if (enough && (type === "a" || legs.length > 1)) {
    if (!totalLabel) {
      const el = document.createElement("div");
      el.className = "meas-lbl total";
      totalLabel = new maplibregl.Marker({ element: el, offset: type === "a" ? [0, 0] : [0, -22] });
    }
    totalLabel.getElement().textContent = type === "a" ? fmtArea(s.area).slice(-2).join(" · ") : 'סה"כ ' + fmt.km(s.len);
    totalLabel.setLngLat(type === "a" ? centroid(fullCoords()) : pts[pts.length - 1]);
    if (active) totalLabel.addTo(map);
  } else if (totalLabel) { totalLabel.remove(); totalLabel = null; }
  if (active) panel(s);
}

function panel(s) {
  const enough = pts.length >= (type === "a" ? 3 : 2);
  const box = $("ms-stats");
  box.hidden = !enough;
  $("ms-legs").hidden = !enough || legs.length < 2;
  syncButtons();
  if (!enough) return;
  const a = result && result.all, wait = '<span class="loading">מחשב</span>';
  const rows = [];
  if (type === "a") {
    const [first, ...rest] = fmtArea(s.area);
    rows.push(`<div class="big"><span>${first}</span>${rest.length ? `<small> · ${rest.join(" · ")}</small>` : ""}</div>`);
  } else rows.push(`<div class="big"><span>${fmt.km(s.len)}</span><small> במפה</small></div>`);
  const dl = [];
  if (type === "a") dl.push(["היקף", fmt.km(s.len)]);
  dl.push([type === "a" ? "היקף על פני השטח" : "על פני השטח", a ? (a.valid ? fmt.km(a.surf) : "אין נתוני גובה") : wait]);
  if (!a || a.valid) {
    dl.push(["עלייה", a ? fmt.m(a.up) : wait], ["ירידה", a ? fmt.m(a.down) : wait]);
    dl.push(["נמוך / גבוה", a ? fmt.m(a.min) + " / " + fmt.m(a.max) : wait]);
  }
  const tun = a && a.valid && result.tun;
  rows.push("<dl>" + dl.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("") + "</dl>");
  if (tun && tun.names.length) rows.push(`<p class="ms-tun"><b>דרך המנהרה, לפי גובה משוער:</b> עלייה ${fmt.m(tun.up)}, ירידה ${fmt.m(tun.down)}</p>`);
  if (tun) rows.push(`<p class="fine">${tunnels.esc([...tun.names, ...tun.blind].join(", "))}: העלייה והירידה שלמעלה הן של הקרקע שמעל. ${tun.names.length ? "גובה המנהרה הוא הערכה, קו ישר בין הפתחים." : "אין לנו הערכה לגובה המנהרה."}</p>`);
  box.innerHTML = rows.join("");
  // one row per leg
  if (legs.length >= 2) {
    $("ms-legs").innerHTML = `<h3 class="sub">קטעים</h3><table><tbody>` + legs.map((l, i) => {
      const p = result && result.per[i];
      const kind = KIND_NAME[l.k] + (l.k !== "a" && !l.ok && !l.temp ? " (ישר)" : "");
      return `<tr><td>${i + 1}</td><td>${legLabel(l)}</td><td class="mut">${kind}</td><td class="mut">${p && result.all.valid ? `<bdi>↑${Math.round(p.up)}</bdi> <bdi>↓${Math.round(p.down)}</bdi> מ'` : ""}</td></tr>`;
    }).join("") + "</tbody></table>";
  }
}

function midpoint(c) {
  const L = lineLen(c) / 2;
  let acc = 0;
  for (let i = 1; i < c.length; i++) {
    const d = hav(c[i - 1], c[i]);
    if (acc + d >= L) { const f = d ? (L - acc) / d : 0; return [c[i - 1][0] + (c[i][0] - c[i - 1][0]) * f, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * f]; }
    acc += d;
  }
  return c[c.length - 1];
}
// the centre of mass of the polygon (a vertex average when it is degenerate)
function centroid(c) {
  let A = 0, x = 0, y = 0;
  for (let i = 0; i < c.length; i++) {
    const [x0, y0] = c[i], [x1, y1] = c[(i + 1) % c.length], f = x0 * y1 - x1 * y0;
    A += f; x += (x0 + x1) * f; y += (y0 + y1) * f;
  }
  if (Math.abs(A) < 1e-12) return [c.reduce((s, p) => s + p[0], 0) / c.length, c.reduce((s, p) => s + p[1], 0) / c.length];
  return [x / (3 * A), y / (3 * A)];
}

// the dashed line from the last point to the cursor while drawing straight legs
function drawRubber() {
  const src = map.getSource("x-meas-rb");
  if (!src) return;
  if (!rubber || !drawing || !pts.length || draw !== "a") { src.setData(emptyFC); return; }
  const last = pts[pts.length - 1], c = [[last.lng, last.lat], [rubber.lng, rubber.lat]];
  if (type === "a" && pts.length >= 2) c.push([pts[0].lng, pts[0].lat]);
  src.setData({ type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: c } }] });
}

// the line under the pointer, highlighted while drawing along lines
function hoverSnap(ll) {
  if (draw === "a" || map.getZoom() < SNAP_MINZOOM) { showSnap(null); return; }
  if (hoverRaf) cancelAnimationFrame(hoverRaf);
  hoverRaf = requestAnimationFrame(async () => {
    hoverRaf = 0;
    const my = ++hoverSeq;
    const s = await snap.nearest(ll, snapTol(ll), kindsFor(draw)).catch(() => null);
    if (my === hoverSeq && active && drawing) showSnap(s);
  });
}
function showSnap(s) {
  if (!s) hoverSeq++;
  const src = map.getSource("x-meas-snap");
  if (!src || (!s && !snapShown)) return;
  snapShown = !!s;
  src.setData(!s ? emptyFC : { type: "FeatureCollection", features: [
    { type: "Feature", geometry: { type: "MultiLineString", coordinates: s.lines }, properties: {} },
    { type: "Feature", geometry: { type: "Point", coordinates: [s.lng, s.lat] }, properties: {} },
  ] });
  map.getCanvas().style.cursor = s ? "pointer" : drawing ? "crosshair" : "";
}

// ---------- copy ----------
function copy() {
  const s = summary(), a = result && result.all, lines = [];
  if (type === "a") {
    lines.push("שטח: " + fmtArea(s.area).join(" / "));
    lines.push("היקף: " + fmt.km(s.len) + (a && a.valid ? " (על פני השטח " + fmt.km(a.surf) + ")" : ""));
  } else {
    lines.push("מרחק: " + fmt.km(s.len) + (a && a.valid ? " (על פני השטח " + fmt.km(a.surf) + ")" : ""));
    if (a && a.valid) lines.push("עלייה " + fmt.m(a.up) + ", ירידה " + fmt.m(a.down) + ", גובה " + fmt.m(a.min) + " עד " + fmt.m(a.max));
    if (a && a.valid && result.tun && result.tun.names.length) lines.push("דרך המנהרה (" + result.tun.names.join(", ") + "), לפי גובה משוער: עלייה " + fmt.m(result.tun.up) + ", ירידה " + fmt.m(result.tun.down));
  }
  if (legs.length > 1) legs.forEach((l, i) => lines.push(`קטע ${i + 1}: ${legLabel(l)} (${KIND_NAME[l.k]})`));
  lines.push(location.href);
  navigator.clipboard.writeText(lines.join("\n")).then(() => toastOk("התוצאה הועתקה")).catch(() => toastErr("ההעתקה נכשלה"));
}

// ---------- helpers ----------
function nearPx(a, b, px) {
  const p = map.project(a), q = map.project(b);
  return Math.hypot(p.x - q.x, p.y - q.y) < px;
}

// ---------- share link state (see state.js and CLAUDE.md) ----------
// t: "a" for an area; p: the clicked points; k: the kind of the leg ending at each point
// (a/r/l, one letter per point; for an area the first is the closing leg, which takes the
// kind of the last point added); d: the kind for
// new legs; lk: the line kinds of "תוואי קיים"; e=1 when the drawing was finished.
export function getState() {
  return {
    t: type === "a" ? "a" : null,
    p: pts.length ? pts.map((p) => ({ lng: p.lng, lat: p.lat })) : null,
    k: pts.length && pts.some((p) => p.k !== "a") ? pts.map((p) => p.k).join("") : null,
    d: draw === "a" ? null : draw,
    lk: lineKinds === "rwt" ? null : lineKinds,
    e: pts.length && !drawing ? 1 : null,
  };
}
export async function setState(o, ctx = {}) {
  if (o.t === "a") type = "a";
  if (KIND_NAME[o.d]) draw = o.d;
  if (typeof o.lk === "string" && /^[rwt]+$/.test(o.lk)) lineKinds = o.lk;
  const ps = list(o.p), ks = typeof o.k === "string" ? o.k : "";
  pts = ps.map((p, i) => ({ lng: p.lng, lat: p.lat, k: KIND_NAME[ks[i]] ? ks[i] : "a" }));
  ensureLayers();
  syncMarkers();
  if (o.e === 1 && drawing) finish(true);
  recompute();
  // points on a line find their line again, then the legs along lines are redone
  await Promise.all(pts.map(async (p) => {
    if (p.k === "a") return;
    const s = await snap.nearest(p, 5, p.k === "r" ? "r" : "rwt").catch(() => null);
    if (s) p.s = { kind: s.kind, sig: s.sig };
  }));
  syncMarkers();
  recompute();
  if (!ctx.camera && pts.length) {
    const xs = pts.map((p) => p.lng), ys = pts.map((p) => p.lat);
    map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: 60, maxZoom: 16, duration: 0 });
  }
}
