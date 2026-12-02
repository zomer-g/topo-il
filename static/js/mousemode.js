// Mouse style for the map, a personal setting kept in localStorage.
//
// "default": MapLibre's own: a right drag (or Ctrl + left drag) turns and tilts
// the map around the centre of the screen.
// "pointer": the same drag orbits the camera around the point
// under the pointer where the drag started, which stays fixed on the screen.
// Panning, the wheel, double click and touch are the same in both.
const KEY = "mouse-style";
const DEG_PX_BEARING = 0.8;   // MapLibre's own rates, so only the pivot differs
const DEG_PX_PITCH = 0.5;
const M_LAT = 110574, M_LNG = 111320;

let map, style = "default", drag = null, moved = false;

export const get = () => style;

export function set(s) {
  style = s === "pointer" ? "pointer" : "default";
  try { style === "pointer" ? localStorage.setItem(KEY, style) : localStorage.removeItem(KEY); } catch {}
  if (!map) return;
  style === "pointer" ? map.dragRotate.disable() : map.dragRotate.enable();
  document.querySelectorAll("#mouse-style button").forEach((b) => b.classList.toggle("on", b.dataset.mouse === style));
  const hint = document.getElementById("mouse-hint");
  if (hint) hint.textContent = style === "pointer"
    ? "גרירה עם הכפתור הימני (או Ctrl וגרירה) מסובבת ומטה את המבט סביב הנקודה שמתחת לסמן."
    : "גרירה עם הכפתור הימני (או Ctrl וגרירה) מסובבת ומטה את המפה סביב מרכז המסך.";
}

// the start of an orbit: the pivot on the ground and the camera relative to it, in metres
function start(e) {
  const r = map.getCanvas().getBoundingClientRect();
  const pt = [e.clientX - r.left, e.clientY - r.top];
  const ll = map.unproject(pt);   // the point on the terrain under the pointer
  if (!ll) return null;
  const pz = map.terrain ? (map.queryTerrainElevation(ll) || 0) : 0;
  const tr = map.transform;
  const cam = tr.getCameraLngLat();
  const k = Math.cos(ll.lat * Math.PI / 180);
  return {
    x: e.clientX, y: e.clientY, ll, pz, k,
    v: [(cam.lng - ll.lng) * M_LNG * k, (cam.lat - ll.lat) * M_LAT, tr.getCameraAltitude() - pz],
    b: map.getBearing(), p: map.getPitch(),
  };
}

function orbit(e) {
  const d = drag;
  const db = (e.clientX - d.x) * DEG_PX_BEARING;
  const p = Math.max(0, Math.min(map.getMaxPitch(), d.p - (e.clientY - d.y) * DEG_PX_PITCH));
  const dp = p - d.p, b = d.b + db;
  // the camera and the pivot turn as one rigid piece: first tilt in the vertical
  // plane of the starting view (forward f, up), then turn around the vertical
  const br = d.b * Math.PI / 180;
  const f = [Math.sin(br), Math.cos(br)], rt = [Math.cos(br), -Math.sin(br)];
  let [e0, n0, u0] = d.v;
  const fv = e0 * f[0] + n0 * f[1], rv = e0 * rt[0] + n0 * rt[1];
  const a = dp * Math.PI / 180;
  const fv2 = fv * Math.cos(a) - u0 * Math.sin(a), u2 = fv * Math.sin(a) + u0 * Math.cos(a);
  e0 = fv2 * f[0] + rv * rt[0]; n0 = fv2 * f[1] + rv * rt[1];
  const c = db * Math.PI / 180;
  const e1 = e0 * Math.cos(c) + n0 * Math.sin(c), n1 = -e0 * Math.sin(c) + n0 * Math.cos(c);
  const alt = d.pz + u2;
  const lng = d.ll.lng + e1 / (M_LNG * d.k), lat = d.ll.lat + n1 / M_LAT;
  // never below the ground under the camera
  const g = map.terrain ? (map.queryTerrainElevation({ lng, lat }) || 0) : 0;
  if (alt < g + 20) return;
  const o = map.calculateCameraOptionsFromCameraLngLatAltRotation({ lng, lat }, alt, b, p);
  // set the transform directly: jumpTo would fire a whole movestart/moveend per frame
  const tr = map._getTransformForUpdate();
  tr.setZoom(o.zoom);
  tr.setCenter(o.center);
  tr.setElevation(o.elevation);
  tr.setBearing(b);
  tr.setPitch(p);
  map._applyUpdatedTransform(tr);
  map.fire(new maplibregl.Event("move", { originalEvent: e }));
  map.triggerRepaint();
}

export const orbiting = () => !!drag;

export function init(m) {
  map = m;
  let s = "default";
  try { s = localStorage.getItem(KEY) || "default"; } catch {}
  set(s);
  document.querySelectorAll("#mouse-style button").forEach((b) => { b.onclick = () => set(b.dataset.mouse); });

  const canvas = map.getCanvasContainer();
  canvas.addEventListener("mousedown", (e) => {
    if (style !== "pointer" || !(e.button === 2 || (e.button === 0 && e.ctrlKey))) return;
    drag = start(e);
    moved = false;
    if (drag) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  window.addEventListener("mousemove", (e) => {
    if (!drag) return;
    if (!moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 3) return;
    if (!moved) { moved = true; map.fire(new maplibregl.Event("movestart", { originalEvent: e })); }
    orbit(e);
  });
  window.addEventListener("mouseup", (e) => {
    if (!drag) return;
    drag = null;
    if (moved) map.fire(new maplibregl.Event("moveend", { originalEvent: e }));
  });
  // a right drag that turned the view must not open the context menu
  canvas.addEventListener("contextmenu", (e) => { if (style === "pointer" && moved) { e.preventDefault(); moved = false; } }, true);
}
