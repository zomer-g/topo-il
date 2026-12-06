// The layers panel (#layers): one search box on top and a row of the layers that are on.
// The box filters the built-in and satellite toggles as you type, and the same text
// searches OVER's ~1,400 layers (overlayers.js listens to it too, results under the box).
// "פעילות עכשיו" lists every layer that is on as a chip; its × turns the layer off.
// Not in the link: the layers themselves are saved by their own modules.

import * as state from "./state.js";
import { LAYERS as MOAG, layerIds as moagIds } from "./moag.js";

const $ = (id) => document.getElementById(id);
export const norm = (s) => (s || "").toLowerCase().replace(/[֑-ׇ"'׳״\-–,.()]/g, " ").replace(/\s+/g, " ").trim();

// a Hebrew word ending in ה, ת, ים or ות also matches its other forms
// ("טמפרטורה" finds "טמפרטורת", "בניין" finds "בניינים")
export const stem = (w) => (w.length >= 5 ? w.replace(/(ים|ות)$/, "") : w).replace(/(?<=..)[הת]$/, "");

let panel;

// the built-in and satellite toggles (OVER rows live in #ov-on and are handled apart)
const toggles = () => [...panel.querySelectorAll(":scope > label.chk")];
const nameOf = (lab) => {
  const inp = lab.querySelector("input");
  return (inp.dataset.name || lab.textContent).replace(/\s*\([^)]*\)\s*$/, "").replace(/:.*/, "").trim();
};

function filter() {
  const q = norm($("ov-q").value);
  panel.classList.toggle("filtering", q.length > 0);
  let any = false;
  for (const lab of toggles()) {
    // the group heading counts too, so "לוויין" finds every satellite layer
    let h = lab.previousElementSibling;
    while (h && !(h.tagName === "H3" && !h.classList.contains("sub"))) h = h.previousElementSibling;
    const hay = norm(lab.textContent + " " + (lab.title || "") + " " + (lab.querySelector("input").dataset.name || "") + " " + (h ? h.textContent : ""));
    const miss = q.length > 0 && !q.split(" ").every((w) => hay.includes(stem(w)));
    lab.classList.toggle("ly-miss", miss);
    if (!miss) any = true;
  }
  // a heading stays only while something under it matches
  for (const h of panel.querySelectorAll(":scope > h3:not(.sub)")) {
    let el = h.nextElementSibling, show = false, has = false;
    while (el && !(el.tagName === "H3" && !el.classList.contains("sub"))) {
      if (el.matches("label.chk")) { has = true; if (!el.classList.contains("ly-miss")) show = true; }
      el = el.nextElementSibling;
    }
    h.classList.toggle("ly-miss", q.length > 0 && has && !show);
    if (!has) h.classList.toggle("ly-miss", false);
  }
  $("ly-none").hidden = !(q.length > 0 && !any);
}

// ---------- per-layer opacity (Gaia, CalTopo): ◐ on a chip opens a slider ----------
// The layers each toggle draws; the satellite layers share their own slider (#sat-op).
// Not in the link: a viewer's setting for this visit.
const LAYER_IDS = {
  "l-contours": ["contour-lines", "contour-labels"], "l-hillshade": ["hillshade"], "l-bike": ["bike-osm"],
  "l-weather": ["x-wx-dot", "x-wx-lbl"], "l-buildings": ["building-3d"], "ly-bld": ["x-bld"], "ly-re": ["x-re-fill", "x-re-line"],
  ...Object.fromEntries(MOAG.map((l) => ["moag-" + l.id, moagIds(l.id)])),
};
const OPACITY = { fill: ["fill-opacity"], line: ["line-opacity"], circle: ["circle-opacity", "circle-stroke-opacity"], raster: ["raster-opacity"],
  "fill-extrusion": ["fill-extrusion-opacity"], symbol: ["text-opacity", "icon-opacity"], hillshade: ["hillshade-exaggeration"] };
const DEFAULT = { "hillshade-exaggeration": 0.5 };
let map = null, opKey = null;
const op = new Map();          // key -> factor 0.1..1
const orig = new Map();        // "layer|prop" -> the style's own value
// scale a paint value: numbers, or the outputs of a zoom curve (zoom must stay on top)
function scaled(v, f) {
  if (v == null) return null;
  if (typeof v === "number") return +(v * f).toFixed(3);
  if (Array.isArray(v) && (v[0] === "interpolate" || v[0] === "step") && JSON.stringify(v[v[0] === "step" ? 1 : 2]) === '["zoom"]') {
    const out = v.slice();
    const from = v[0] === "step" ? 2 : 3;
    out[from] = scaled(v[from], f);
    for (let k = from + 2; k < v.length; k += 2) out[k] = scaled(v[k], f);
    return out.some((x) => x === null) ? null : out;
  }
  return JSON.stringify(v).includes('"zoom"') ? null : ["*", v, f];
}
function layersOf(key) {
  if (LAYER_IDS[key]) return LAYER_IDS[key];
  if (key.startsWith("ov:")) {
    // an OVER layer: its slot is the one drawn in the row's colour
    const col = key.slice(3);
    for (const l of map.getStyle().layers) {
      const m = /^x-ov(\d+)-fill$/.exec(l.id);
      if (m && map.getPaintProperty(l.id, "fill-color") === col) return ["fill", "line", "pt"].map((t) => `x-ov${m[1]}-${t}`);
    }
  }
  return [];
}
function applyOp(key) {
  const f = op.get(key) ?? 1;
  for (const id of layersOf(key)) {
    const l = map.getLayer(id);
    if (!l) continue;
    for (const prop of OPACITY[l.type] || []) {
      const k = id + "|" + prop;
      const cur = map.getPaintProperty(id, prop);
      // a module that rebuilt its layer brought back the style's own value
      if (!orig.has(k) || JSON.stringify(cur) !== JSON.stringify(orig.get(k).set)) orig.set(k, { v: cur ?? DEFAULT[prop] ?? 1, set: undefined });
      const o = orig.get(k), want = f === 1 ? o.v : scaled(o.v, f);
      if (want == null) continue;
      if (JSON.stringify(cur) !== JSON.stringify(want)) map.setPaintProperty(id, prop, want);
      o.set = want;
    }
  }
}
function opRow(key, name) {
  const row = $("ly-op");
  if (opKey === key || !key) { opKey = null; row.hidden = true; return; }
  opKey = key;
  const sat = key.startsWith("sat-");
  const v = sat ? +$("sat-op").value : Math.round((op.get(key) ?? 1) * 100);
  row.hidden = false;
  $("ly-op-n").textContent = sat ? "שכבות הלוויין (כולן יחד)" : name;
  $("ly-op-r").value = v; $("ly-op-v").textContent = v + "%";
  $("ly-op-r").oninput = (e) => {
    const n = +e.target.value;
    $("ly-op-v").textContent = n + "%";
    if (sat) { $("sat-op").value = n; $("sat-op").dispatchEvent(new Event("input", { bubbles: true })); $("sat-op").dispatchEvent(new Event("change", { bubbles: true })); }
    else { op.set(key, n / 100); applyOp(key); }
  };
}

function chips() {
  const box = $("ly-chips");
  box.innerHTML = "";
  const keys = [];
  const add = (key, name, off, color) => {
    keys.push(key);
    const w = document.createElement("span");
    w.className = "ly-chip-w" + (opKey === key ? " sel" : "");
    const canOp = !!map && (key.startsWith("sat-") || key.startsWith("ov:") || !!LAYER_IDS[key]);
    w.innerHTML = (canOp ? '<button type="button" class="ly-chip-op"></button>' : '<span class="ly-chip-op"></span>') +
      '<button type="button" class="x" title="כיבוי השכבה"></button>';
    const b = w.firstChild;
    b.innerHTML = (color ? `<i style="background:${color}"></i>` : "") + "<span></span>" + (canOp ? ' <small aria-hidden="true">◐</small>' : "");
    b.querySelector("span").textContent = name;
    if (canOp) { b.title = "שקיפות השכבה"; b.setAttribute("aria-label", `שקיפות השכבה ${name}`); b.onclick = () => { opRow(key, name); chips(); }; }
    w.lastChild.setAttribute("aria-label", `כיבוי השכבה ${name}`);
    w.lastChild.onclick = off;
    box.appendChild(w);
  };
  for (const lab of toggles()) {
    const inp = lab.querySelector("input");
    if (!inp.checked) continue;
    add(inp.id, nameOf(lab), () => { inp.checked = false; inp.dispatchEvent(new Event("change", { bubbles: true })); });
  }
  for (const row of document.querySelectorAll("#ov-on .ov-row")) {
    const inp = row.querySelector("input");
    if (!inp || !inp.checked) continue;
    const sw = row.querySelector(".ov-sw"), col = sw && sw.style.background;
    add("ov:" + (map && sw ? normColor(col) : ""), row.querySelector("label span").textContent, () => { inp.checked = false; inp.dispatchEvent(new Event("change", { bubbles: true })); }, col);
  }
  if (opKey && !keys.includes(opKey)) { opKey = null; $("ly-op").hidden = true; }
  $("ly-on").hidden = !box.children.length;
}
// the swatch's colour comes back from the DOM as rgb(); the layer keeps what overlayers set
function normColor(c) {
  for (const l of map.getStyle().layers) {
    if (!/^x-ov\d+-fill$/.test(l.id)) continue;
    const pc = map.getPaintProperty(l.id, "fill-color");
    const probe = document.createElement("i"); probe.style.background = pc;
    if (probe.style.background === c) return pc;
  }
  return c;
}

// ---------- saved layer sets (Gaia's "map packs"): per viewer, in this browser ----------
// A set keeps the link keys that describe the map's look, not the place or the mode;
// choosing one rewrites those keys in the link and reloads, since the link holds the view.
const SET_KEYS = ["b", "y", "l", "v", "x", "sat", "moag", "ov", "realestate", "buildings"];
const SETS = "topo-layer-sets";
function setsGet() { try { return JSON.parse(localStorage.getItem(SETS)) || []; } catch { return []; } }
function setsPut(a) { try { localStorage.setItem(SETS, JSON.stringify(a)); } catch {} drawSets(); }
function currentQuery() {
  const q = new URL(state.url()).searchParams, o = {};
  for (const k of SET_KEYS) if (q.has(k)) o[k] = q.get(k);
  return o;
}
function applySet(o) {
  const u = new URL(state.url());
  for (const k of SET_KEYS) u.searchParams.delete(k);
  for (const [k, v] of Object.entries(o)) u.searchParams.set(k, v);
  location.replace(u.toString());
}
function drawSets() {
  const sets = setsGet(), box = $("ly-sets");
  box.innerHTML = "";
  sets.forEach((st, i) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "ly-set";
    b.title = "הצגת הצירוף (המפה נטענת מחדש)";
    b.textContent = st.n;
    b.onclick = () => applySet(st.q);
    const x = document.createElement("button");
    x.type = "button"; x.className = "x"; x.title = "הסרת הצירוף"; x.setAttribute("aria-label", `הסרת הצירוף ${st.n}`);
    x.onclick = () => setsPut(setsGet().filter((_, j) => j !== i));
    const w = document.createElement("span"); w.className = "ly-set-w"; w.append(b, x);
    box.appendChild(w);
  });
  $("ly-sets-box").hidden = !sets.length && $("ly-save-form").hidden;
}

export function init(m) {
  panel = $("layers");
  map = m || null;
  // a module that rebuilds its layer (buildings, price areas) gets the viewer's opacity back
  if (map) map.on("styledata", () => { for (const k of op.keys()) applyOp(k); });
  $("ly-save").onclick = () => {
    $("ly-save-form").hidden = false; $("ly-sets-box").hidden = false;
    $("ly-save-n").value = ""; $("ly-save-n").focus();
  };
  $("ly-save-form").onsubmit = (e) => {
    e.preventDefault();
    const n = $("ly-save-n").value.trim();
    if (!n) return;
    const sets = setsGet().filter((x) => x.n !== n);
    sets.unshift({ n: n.slice(0, 30), q: currentQuery() });
    $("ly-save-form").hidden = true;
    setsPut(sets.slice(0, 8));
  };
  $("ly-save-cancel").onclick = () => { $("ly-save-form").hidden = true; drawSets(); };
  drawSets();
  $("ov-q").addEventListener("input", filter);
  $("ov-q").addEventListener("keydown", (e) => { if (e.key === "Escape") setTimeout(filter); });
  // a change anywhere in the panel, an OVER layer added or removed, and the panel opening
  // (modules restore their toggles from the link without events)
  panel.addEventListener("change", () => setTimeout(chips));
  new MutationObserver(() => chips()).observe($("ov-on"), { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  new MutationObserver(() => { if (!panel.hidden) chips(); }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
  chips();
}
