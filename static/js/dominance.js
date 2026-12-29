// Dominance mode: commanding vs overlooked ground over the visible area.
import { $, call, latestOnly, setOverlay, toast, UNDER_OVER } from "./util.js";
import { touch } from "./state.js";
import { ladder } from "./numedit.js";

const BEFORE = UNDER_OVER;
const SCALES = [150, 400, 1000, 2500, 6000, 15000];
const LABEL = (m) => (m < 1000 ? m + " מ'" : m / 1000 + ' ק"מ');
let map, active = false, method = "tpi", lastUrl = null;
let lastBounds = null, linkBounds = null;   // the computed area; an area from a link, used once

export function init(m) {
  map = m;
  document.querySelectorAll("#dom-method button").forEach((b) => (b.onclick = () => {
    method = b.dataset.m;
    document.querySelectorAll("#dom-method button").forEach((x) => x.classList.toggle("on", x === b));
    $("dom-desc").textContent = method === "tpi"
      ? "כמה הנקודה גבוהה מהממוצע של סביבתה. מהיר, מתעדכן עם תזוזת המפה."
      : "כמה מהסביבה רואים מכל נקודה, בבדיקת קווי ראייה מרשת של תצפיות. המדד הישיר לשליטה, אבל איטי יותר.";
    $("dom-auto").checked = method === "tpi";
    compute();
  }));
  $("dom-s").oninput = () => ($("dom-s-v").textContent = LABEL(SCALES[+$("dom-s").value]));
  $("dom-s").onchange = () => compute();
  ladder("dom-s", SCALES, "מ'");
  $("dom-run").onclick = () => compute();
  map.on("moveend", () => { if (active && $("dom-auto").checked) compute(); });
}

export function activate() {
  active = true;
  if (map.getLayer("x-dominance")) map.setLayoutProperty("x-dominance", "visibility", "visible");
  compute();
}
export function deactivate() {
  active = false;
  if (map.getLayer("x-dominance")) map.setLayoutProperty("x-dominance", "visibility", "none");
}

// the visible area, without the far horizon when the map is tilted
function viewBounds() {
  const c = map.getCanvas(), w = c.clientWidth, h = c.clientHeight;
  const top = map.getPitch() > 35 ? h * 0.3 : 0;
  const pts = [[0, top], [w, top], [w, h], [0, h], [w / 2, top]].map((p) => map.unproject(p));
  let W = Infinity, S = Infinity, E = -Infinity, N = -Infinity;
  for (const p of pts) { W = Math.min(W, p.lng); E = Math.max(E, p.lng); S = Math.min(S, p.lat); N = Math.max(N, p.lat); }
  return [W, S, E, N];
}

const compute = latestOnly(async () => {
  if (!active) return;
  const scale = SCALES[+$("dom-s").value];
  const prog = $("dom-prog");
  // measured progress for the slow method; a moving bar if the fast one takes a while
  prog.classList.toggle("indet", method !== "vis");
  prog.firstElementChild.style.width = "0";
  const slow = setTimeout(() => (prog.hidden = false), method === "vis" ? 0 : 300);
  try {
    const bounds = linkBounds || viewBounds();
    linkBounds = null;
    const r = await call("dominance", { bounds, scale, method, obsH: 1.7, maxPx: method === "vis" ? 900 : 1400 },
      (f) => (prog.firstElementChild.style.width = Math.round(f * 100) + "%"));
    const url = URL.createObjectURL(r.blob);
    setOverlay(map, "x-dominance", url, r.coordinates, map.getLayer(BEFORE) ? BEFORE : undefined, 0.85);
    if (!active) map.setLayoutProperty("x-dominance", "visibility", "none");
    if (lastUrl) setTimeout(((u) => () => URL.revokeObjectURL(u))(lastUrl), 1500);
    lastUrl = url;
    lastBounds = bounds;
    touch();
  } catch (e) {
    toast("החישוב נכשל: " + e.message, { type: "error" });
  } finally {
    clearTimeout(slow);
    prog.hidden = true;
  }
});

// ---------- share link state (see state.js) ----------
// r: the computed area's SW and NE corners, kept when it does not follow the map
// (screens differ, so "the area in view" would not match on another one)
export function getState() {
  const o = { m: method === "tpi" ? null : method, s: +$("dom-s").value === 2 ? null : +$("dom-s").value,
              a: $("dom-auto").checked === (method === "tpi") ? null : $("dom-auto").checked ? 1 : 0 };
  if (!$("dom-auto").checked && lastBounds) {
    const [w, s, e, n] = lastBounds;
    o.r = [{ lng: w, lat: s }, { lng: e, lat: n }];
  }
  return o;
}
export function setState(o, ctx = {}) {
  if (Number.isFinite(o.s)) { $("dom-s").value = o.s; $("dom-s").oninput(); }
  const r = Array.isArray(o.r) && o.r.length === 2 ? o.r : null;
  if (r) {
    linkBounds = [r[0].lng, r[0].lat, r[1].lng, r[1].lat];
    $("dom-auto").checked = false;   // the area is fixed, so the move below must not recompute
    if (!ctx.camera) map.fitBounds([[r[0].lng, r[0].lat], [r[1].lng, r[1].lat]], { padding: 30, duration: 0 });
  }
  // the method button sets its default for "auto" and computes
  document.querySelector(`#dom-method button[data-m="${o.m === "vis" ? "vis" : "tpi"}"]`).onclick();
  if (o.a != null) $("dom-auto").checked = !!o.a;
  else if (r) $("dom-auto").checked = false;
}
