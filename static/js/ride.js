// Ride mode: bike routes that weigh climbing, colored by grade, with a profile.
import { $, fmt, toast, pin, geojson, emptyFC, removeLayer } from "./util.js";
import { showProfile, hideProfile, setProfileHover, gradeColor, GRADE_COLORS } from "./profile.js";
import * as section from "./section.js";

let map, active = false;
const pts = { a: null, b: null };
const markers = {};
let routes = [], sel = 0, hoverMarker = null, busy = 0, weight = null;

export function init(m) {
  map = m;
  $("ride-swap").onclick = () => { [pts.a, pts.b] = [pts.b, pts.a]; syncMarkers(); plan(); };
  $("ride-clear").onclick = clear;
  $("ride-unpaved").onchange = () => plan();
  $("ride-custom").onclick = () => plan(parseFloat($("ride-w").value));
  $("ride-gpx").onclick = gpx;
  $("ride-section").onclick = () => routes[sel] && openSection(routes[sel]);
  legend();
  map.on("mousemove", "x-route-sel", onRouteHover);
  map.on("mouseleave", "x-route-sel", () => { setProfileHover(-1); hoverMarker && hoverMarker.remove(); });
  map.on("click", "x-route-alt", (e) => {
    const k = e.features[0].properties.idx;
    if (k != null) select(k);
  });
}

export function activate() {
  active = true;
  ensureLayers();
  setVis(true);
  for (const k of ["a", "b"]) if (pts[k]) markers[k].addTo(map);
  if (routes.length) select(sel);
}
export function deactivate() {
  active = false;
  setVis(false);
  for (const k of ["a", "b"]) markers[k] && markers[k].remove();
  hoverMarker && hoverMarker.remove();
  hideProfile();
}

export function onClick(e) {
  if (e.originalEvent && e.originalEvent.defaultPrevented) return;
  const hit = map.queryRenderedFeatures(e.point, { layers: ["x-route-alt"] });
  if (hit.length) return;
  setPoint(!pts.a ? "a" : !pts.b ? "b" : "b", e.lngLat);
}

export function setPoint(k, ll) {
  pts[k] = { lng: ll.lng, lat: ll.lat };
  syncMarkers();
  if (active) markers[k].addTo(map);
  plan();
}

// ---------- share link state (see state.js) ----------
export function getState() {
  if (!pts.a && !pts.b) return null;
  return { a: pts.a, b: pts.b, u: $("ride-unpaved").checked ? 1 : null,
           w: weight, r: routes.length || pts.a && pts.b ? sel : null };
}
export function setState(o, ctx = {}) {
  pts.a = o.a && o.a.lng != null ? o.a : null;
  pts.b = o.b && o.b.lng != null ? o.b : null;
  $("ride-unpaved").checked = !!o.u;
  if (Number.isFinite(o.w)) $("ride-w").value = o.w;
  sel = Number.isFinite(o.r) ? o.r : 0;
  syncMarkers();
  plan(Number.isFinite(o.w) ? o.w : undefined, { shared: true, keep: Number.isFinite(o.r) ? o.r : null, fit: !ctx.camera });
}

/** The two points' coordinates in the panel (again when the viewer changes the format). */
export function refreshPoints() {
  for (const k of ["a", "b"])
    $(k === "a" ? "ride-a" : "ride-b").textContent = pts[k] ? fmt.coord(pts[k].lng, pts[k].lat) : (k === "a" ? "לא נבחרה" : "לא נבחר");
}
function syncMarkers() {
  for (const k of ["a", "b"]) {
    if (!markers[k]) {
      markers[k] = new maplibregl.Marker({ element: pin(k === "a" ? "א" : "ב", k === "a" ? "#1f7a4d" : "#c0392b"), draggable: true, anchor: "bottom" });
      markers[k].on("dragend", () => { pts[k] = markers[k].getLngLat(); plan(); });
    }
    if (pts[k]) { markers[k].setLngLat(pts[k]); if (active) markers[k].addTo(map); }
    else markers[k].remove();
  }
  refreshPoints();
  $("ride-actions").hidden = !pts.a && !pts.b;
  $("ride-swap").hidden = !(pts.a && pts.b);
  $("ride-hint").textContent = !pts.a ? "לחצו על המפה לבחירת נקודת מוצא." : !pts.b ? "עכשיו לחצו על היעד." : "גררו סמן כדי לשנות. לחיצה על מסלול אפור בוחרת בו.";
}

function clear() {
  pts.a = pts.b = null; routes = []; weight = null;
  syncMarkers();
  $("ride-routes").innerHTML = ""; showResults(false);
  section.close("ride");
  if (map.getSource("x-route-sel")) { map.getSource("x-route-sel").setData(emptyFC); map.getSource("x-route-alt").setData(emptyFC); }
  hideProfile();
}

// opts (from a shared link): keep: route index to select, fit: zoom to the route
async function plan(customWeight, opts = {}) {
  if (!pts.a || !pts.b) return;
  weight = customWeight ?? null;
  const my = ++busy;
  $("ride-routes").innerHTML = '<div class="loading">מחשב מסלולים...</div>';
  showResults(false);
  const q = new URLSearchParams({ start: pts.a.lng + "," + pts.a.lat, end: pts.b.lng + "," + pts.b.lat, avoid_unpaved: $("ride-unpaved").checked });
  if (customWeight != null) q.set("climb_weight", customWeight);
  let res;
  try {
    const r = await fetch("/api/route?" + q);
    res = await r.json();
    if (!r.ok) throw new Error(res.detail || "שגיאה");
  } catch (err) {
    if (my !== busy) return;
    $("ride-routes").innerHTML = `<div class="notice error">${err.message}</div>`;
    // a shared link opened while the routing graph is still loading: try again shortly
    if (opts.shared && /נטען/.test(err.message)) setTimeout(() => my === busy && plan(customWeight, opts), 5000);
    return;
  }
  if (my !== busy) return;
  routes = res.routes.map(prepare);
  sel = routes.findIndex((r) => r.key === "balanced");
  if (sel < 0) sel = 0;
  if (opts.keep != null && routes[opts.keep]) sel = opts.keep;
  renderCards();
  select(sel, opts.fit ?? true);
}

// smoothed grade per point (over ~60 m) for coloring
function prepare(r) {
  const c = r.coords, n = c.length, dist = new Float64Array(n);
  const R = 6371008.8, rad = Math.PI / 180;
  for (let i = 1; i < n; i++) {
    const dy = (c[i][1] - c[i - 1][1]) * rad * R, dx = (c[i][0] - c[i - 1][0]) * rad * R * Math.cos(c[i][1] * rad);
    dist[i] = dist[i - 1] + Math.hypot(dx, dy);
  }
  const grades = new Float64Array(n);
  let j0 = 0, j1 = 0;
  for (let i = 0; i < n; i++) {
    while (dist[i] - dist[j0] > 30) j0++;
    while (j1 < n - 1 && dist[j1] - dist[i] < 30) j1++;
    const dd = dist[j1] - dist[j0];
    grades[i] = dd > 5 ? (c[j1][2] - c[j0][2]) / dd * 100 : 0;
  }
  return { ...r, dist: Array.from(dist), ele: c.map((p) => p[2]), grades: Array.from(grades) };
}

function renderCards() {
  const box = $("ride-routes");
  box.innerHTML = "";
  routes.forEach((r, i) => {
    const d = document.createElement("div");
    d.className = "route" + (i === sel ? " on" : "");
    const also = r.also.length ? " (גם " + r.also.map((k) => ({ short: "הכי ישיר", balanced: "מאוזן", flat: "מינימום עליות" }[k])).join(", ") + ")" : "";
    d.innerHTML = `<div class="h">${r.label}<small>${also}</small></div>
      <div class="m"><span><b>${fmt.km(r.distance_m)}</b></span><span>עלייה <b>${fmt.m(r.ascent_m)}</b></span>
      <span>ירידה ${fmt.m(r.descent_m)}</span><span>שיפוע מרבי <b>${r.max_grade}%</b></span><span>כ-${fmt.min(r.minutes)}</span></div>`;
    d.onclick = () => select(i);
    box.appendChild(d);
  });
  showResults(routes.length > 0);
}
// GPX, section and the grade legend belong to a computed route
function showResults(on) {
  $("ride-gpx").hidden = $("ride-section").hidden = $("ride-legend").hidden = !on;
}
// the colours of the chosen route, from the same table the profile uses
function legend() {
  const pct = (v) => (v > 0 ? "+" : "") + v + "%";
  const sw = GRADE_COLORS.map(([t, c], i) => {
    const next = GRADE_COLORS[i + 1];
    const range = !Number.isFinite(t) ? "ירידה של יותר מ-3%" : next ? pct(t) + " עד " + pct(next[0]) : "יותר מ-" + pct(t);
    return `<i style="background:${c}" title="${range}"></i>`;
  }).join("");
  $("ride-legend").innerHTML = `<span>שיפוע: ירידה</span><span class="ramp">${sw}</span><span>עלייה תלולה</span>`;
}

function ensureLayers() {
  if (map.getSource("x-route-sel")) return;
  geojson(map, "x-route-alt", emptyFC, [
    { id: "x-route-alt", type: "line", layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#6c7a72", "line-width": 5, "line-opacity": 0.55 } },
  ]);
  geojson(map, "x-route-sel", emptyFC, [
    { id: "x-route-casing", type: "line", layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#ffffff", "line-width": 9 } },
    { id: "x-route-sel", type: "line", layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": ["get", "color"], "line-width": 5.5 } },
  ]);
}
function setVis(on) {
  for (const id of ["x-route-alt", "x-route-casing", "x-route-sel"])
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
}

function select(i, fit = false) {
  if (!routes[i]) return;
  sel = i;
  ensureLayers();
  [...$("ride-routes").children].forEach((c, k) => c.classList.toggle("on", k === i));
  const alt = routes.map((r, k) => k === i ? null : { type: "Feature", properties: { idx: k }, geometry: { type: "LineString", coordinates: r.coords.map((p) => [p[0], p[1]]) } }).filter(Boolean);
  map.getSource("x-route-alt").setData({ type: "FeatureCollection", features: alt });
  // the chosen route as runs of the same grade color
  const r = routes[i], feats = [];
  let run = [r.coords[0]], col = gradeColor(r.grades[0]);
  for (let k = 1; k < r.coords.length; k++) {
    const c = gradeColor(r.grades[k]);
    run.push(r.coords[k]);
    if (c !== col || k === r.coords.length - 1) {
      feats.push({ type: "Feature", properties: { color: col }, geometry: { type: "LineString", coordinates: run.map((p) => [p[0], p[1]]) } });
      run = [r.coords[k]]; col = c;
    }
  }
  map.getSource("x-route-sel").setData({ type: "FeatureCollection", features: feats });
  if (fit) {
    const b = new maplibregl.LngLatBounds();
    r.coords.forEach((p) => b.extend([p[0], p[1]]));
    const narrow = innerWidth < 760;
    map.fitBounds(b, { padding: narrow ? { top: 80, bottom: 40 + innerHeight * 0.45, left: 30, right: 30 } : { top: 80, bottom: 270, left: 60, right: 370 }, duration: 900, pitch: Math.min(map.getPitch(), 50) });
  }
  showProfile({
    title: "פרופיל גובה: " + r.label, dist: r.dist, ele: r.ele, grades: r.grades,
    summary: `${fmt.km(r.distance_m)} · עלייה ${fmt.m(r.ascent_m)} · ירידה ${fmt.m(r.descent_m)}`,
    onHover: (k) => showHover(k),
  });
  if (section.isOpen("ride")) openSection(r);
}
const openSection = (r) => section.openRoute(r.label, r.coords);

function showHover(k) {
  const r = routes[sel];
  if (k < 0 || !r) { hoverMarker && hoverMarker.remove(); return; }
  if (!hoverMarker) { const el = document.createElement("div"); el.className = "hover-dot"; hoverMarker = new maplibregl.Marker({ element: el }); }
  hoverMarker.setLngLat([r.coords[k][0], r.coords[k][1]]).addTo(map);
}

function onRouteHover(e) {
  const r = routes[sel];
  if (!r) return;
  const { lng, lat } = e.lngLat, cos = Math.cos(lat * Math.PI / 180);
  let best = 0, bd = Infinity;
  r.coords.forEach((p, k) => { const d = ((p[0] - lng) * cos) ** 2 + (p[1] - lat) ** 2; if (d < bd) { bd = d; best = k; } });
  setProfileHover(best);
  showHover(best);
}

function gpx() {
  const r = routes[sel];
  if (!r) return;
  const pts = r.coords.map((p) => `<trkpt lat="${p[1]}" lon="${p[0]}"><ele>${p[2]}</ele></trkpt>`).join("\n");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="mapa-laam" xmlns="http://www.topografix.com/GPX/1/1">\n<metadata><copyright author="OpenStreetMap contributors"><license>https://opendatacommons.org/licenses/odbl/</license></copyright><link href="https://www.openstreetmap.org/copyright"><text>Route based on OpenStreetMap data</text></link></metadata>\n<trk><name>${r.label}</name><trkseg>\n${pts}\n</trkseg></trk>\n</gpx>`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([xml], { type: "application/gpx+xml" }));
  a.download = "mapa-laam-route.gpx";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast("קובץ ה-GPX הורד", { type: "success" });
}

export { removeLayer };
