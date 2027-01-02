// The layers panel (#layers): a button on top that opens the main search box filtered to
// layers (search.js finds the toggles and OVER's ~1,500 layers), and a row of the layers that
// are on. "פעילות עכשיו" lists every layer that is on as a chip; its × turns the layer off.
// Not in the link: the layers themselves are saved by their own modules.

import * as state from "./state.js";
import { LAYERS as MOAG, layerIds as moagIds } from "./moag.js";
import { LAYERS as KKL, layerIds as kklIds } from "./kkl.js";
import { IDS as TRAIL_IDS } from "./trails.js";

const $ = (id) => document.getElementById(id);
export const norm = (s) => (s || "").toLowerCase().replace(/[֑-ׇ"'׳״\-–,.()]/g, " ").replace(/\s+/g, " ").trim();

// a Hebrew word ending in ה, ת, ים or ות also matches its other forms
// ("טמפרטורה" finds "טמפרטורת", "בניין" finds "בניינים")
export const stem = (w) => (w.length >= 5 ? w.replace(/(ים|ות)$/, "") : w).replace(/(?<=..)[הת]$/, "");

let panel;

// the built-in and satellite toggles (OVER rows live in #ov-on and are handled apart)
// (each sits straight in its subject group, a <details class="ly-grp">; option blocks hold
// their own label.chk rows, which are settings, not layers)
// (a profile's OVER rows, .prof-ov, only open an OVER layer, which has its own chip)
const toggles = () => [...panel.querySelectorAll(".ly-grp > label.chk:not(.prof-ov)")];
const nameOf = (lab) => {
  const inp = lab.querySelector("input");
  return (inp.dataset.name || lab.textContent).replace(/\s*\([^)]*\)\s*$/, "").replace(/:.*/, "").trim();
};

// A layer the search box picked while it was already on: bring its chip into view and flash
// it. key: a toggle's id, "ov:<table>" for an OVER layer, or "ov" for all that are on (their
// × is where room is made when 5 OVER layers are already shown).
export function highlight(key) {
  chips();
  let el = null;
  if (key === "ov") el = $("ly-on").hidden ? $("ov-head") : $("ly-on");
  else el = $("ly-chips").querySelector(`[data-key="${CSS.escape(key)}"]`)
    || (key.startsWith("ov:") && $("ov-on").querySelector(`.ov-row[data-table="${CSS.escape(key.slice(3))}"]`));
  if (!el) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.remove("flash");
  void el.offsetWidth;
  el.classList.add("flash");
  setTimeout(() => el.classList.remove("flash"), 2400);
}

// ---------- per-layer opacity (Gaia, CalTopo): ◐ on a chip opens a slider ----------
// The layers each toggle draws. Each satellite layer has its own, on top of the base opacity
// satlayers.js keeps (the link's sat=o:, no slider any more).
// Not in the link: a viewer's setting for this visit.
const LAYER_IDS = {
  "l-contours": ["contour-lines", "contour-labels"], "l-hillshade": ["hillshade"], "l-bike": ["bike-osm"], "ly-mt": TRAIL_IDS,
  "l-weather": ["x-wx-dot", "x-wx-lbl"], "l-buildings": ["building-3d"], "ly-bld": ["x-bld"], "ly-re": ["x-re-fill", "x-re-line"],
  ...Object.fromEntries(MOAG.map((l) => ["moag-" + l.id, moagIds(l.id)])),
  ...Object.fromEntries(KKL.map((l) => ["kkl-" + l.id, kklIds(l.id)])),
  ...Object.fromEntries(["s2", "s1", "wc", "lst", "sst", "ai"].map((id) => ["sat-" + id, ["x-sat-" + id]])),
};
// modules that add toggles later (plugins.js) name the map layers behind them
// (fn: also told the factor, for what is drawn outside the style's layers, like airspace bodies)
const OP_FN = {};
export function addLayerIds(key, ids, fn) { LAYER_IDS[key] = ids; if (fn) OP_FN[key] = fn; }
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
  // an OVER layer: "ov:<slot>", the row's data-slot (its colour may be a legend expression)
  const m = /^ov:(\d+)$/.exec(key);
  return m ? ["fill", "line", "pt", "nm"].map((t) => `x-ov${m[1]}-${t}`) : [];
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
  const v = Math.round((op.get(key) ?? 1) * 100);
  row.hidden = false;
  $("ly-op-n").textContent = name;
  $("ly-op-r").value = v; $("ly-op-v").textContent = v + "%";
  $("ly-op-r").oninput = (e) => {
    const n = +e.target.value;
    $("ly-op-v").textContent = n + "%";
    op.set(key, n / 100); applyOp(key);
    if (OP_FN[key]) OP_FN[key](n / 100);
  };
}

/** The layers that are on now, as the chips list them: [{ key, name }], an OVER layer as { key: "ov:<slot>", name, table }. */
export const shown = () => [
  ...toggles().filter((l) => l.querySelector("input").checked).map((l) => ({ key: l.querySelector("input").id, name: nameOf(l) })),
  ...[...document.querySelectorAll("#ov-on .ov-row")].filter((r) => r.querySelector("input")?.checked)
    .map((r) => ({ key: "ov:" + r.dataset.slot, name: r.querySelector("label span").textContent, table: r.dataset.table })),
];
function chips() {
  const box = $("ly-chips");
  box.innerHTML = "";
  const keys = [];
  const add = (key, name, off, color, id) => {
    keys.push(key);
    const w = document.createElement("span");
    w.className = "ly-chip-w" + (opKey === key ? " sel" : "");
    w.dataset.key = id || key;
    const canOp = !!map && (key.startsWith("ov:") || !!LAYER_IDS[key]);
    const canSet = !!settingsOf(key);
    w.className += canSet && setKey === key ? " set" : "";
    w.innerHTML = (canOp ? '<button type="button" class="ly-chip-op"></button>' : '<span class="ly-chip-op"></span>') +
      (canSet ? '<button type="button" class="ly-chip-set" aria-hidden="false">⚙</button>' : "") +
      '<button type="button" class="x" title="כיבוי השכבה"></button>';
    const b = w.firstChild;
    b.innerHTML = (color ? `<i style="background:${color}"></i>` : "") + "<span></span>" + (canOp ? ' <small aria-hidden="true">◐</small>' : "");
    b.querySelector("span").textContent = name;
    if (canOp) { b.title = "שקיפות השכבה"; b.setAttribute("aria-label", `שקיפות השכבה ${name}`); b.onclick = () => { opRow(key, name); chips(); }; }
    if (canSet) {
      const g = w.querySelector(".ly-chip-set");
      g.title = "הגדרות השכבה"; g.setAttribute("aria-label", `הגדרות השכבה ${name}`);
      g.setAttribute("aria-expanded", setKey === key ? "true" : "false");
      g.onclick = () => { setOpen(key, name); chips(); };
    }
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
    // the chip's x takes an OVER layer off the list (the row's x), not only hides it, so it
    // frees its place among the five
    const rm = row.querySelector(".x");
    add("ov:" + row.dataset.slot, row.querySelector("label span").textContent, () => (rm ? rm.click() : (inp.checked = false, inp.dispatchEvent(new Event("change", { bubbles: true })))), col, "ov:" + row.dataset.table);
  }
  if (opKey && !keys.includes(opKey)) { opKey = null; $("ly-op").hidden = true; }
  quickSync();
  if (setKey && !keys.includes(setKey)) setClose();
  $("ly-on").hidden = !box.children.length;
  groups();
}

// ---------- common layers as big tiles at the top of the pane (docs/mobile-ux-plan.md C2) ----------
// Under the base maps, up to 8 layers as tiles a thumb can hit, so the common ones need no
// group opened; the full list stays below, unchanged. A field's starred layers come first,
// then a fixed set. A tile clicks the real toggle, so modules, the link and analytics see the
// same change. On computers too (Guy, 2026-12-28). The models from permit plans always have a
// tile, and the recent satellite photo never does, whatever the field stars.
const QUICK = ["ly-mt", "ly-bm", "l-weather", "ly-rr", "ly-air", "ly-re", "ly-bld", "l-contours"];
// (hidden only within the panel counts: the whole pane is hidden while another one shows)
const usable = (inp) => {
  const lab = inp && inp.closest("label.chk"), h = lab && lab.closest("[hidden]");
  return !!lab && !!lab.closest(".ly-grp") && !(h && panel.contains(h));
};
export function quickDraw() {
  const box = $("ly-quick-grid");
  if (!box || !panel) return;
  const starred = [...panel.querySelectorAll(".ly-grp > label.chk.prof-star:not(.prof-ov) input")].map((i) => i.id);
  // phones: what is on comes first, since its chips are far below (as it was when the pane opened: tiles do not jump on a press)
  const lit = matchMedia("(max-width: 760px)").matches ? [...panel.querySelectorAll(".ly-grp > label.chk:not(.prof-ov) input:checked")].map((i) => i.id) : [];
  const all = [...new Set([...lit, ...starred, ...QUICK])].filter((id) => id !== "sat-s2" && usable($(id)));
  const ids = all.slice(0, 8);
  if (all.includes("ly-bm") && !ids.includes("ly-bm")) ids[7] = "ly-bm";
  box.innerHTML = "";
  for (const id of ids) {
    const inp = $(id), b = document.createElement("button");
    b.type = "button"; b.className = "lq"; b.dataset.for = id; b.setAttribute("aria-pressed", "false");
    b.textContent = nameOf(inp.closest("label.chk"));
    b.onclick = () => { inp.click(); quickSync(); };
    box.appendChild(b);
  }
  $("ly-quick").hidden = !ids.length;
  quickSync();
}
function quickSync() {
  for (const b of document.querySelectorAll("#ly-quick-grid .lq")) {
    const on = !!($(b.dataset.for) || {}).checked;
    if (b.classList.contains("on") !== on) { b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); }
  }
}

// ---------- a layer's settings, opened from ⚙ on its chip (docs/layers-panel-ux.md 2.1) ----------
// The block "<toggle id>-opts" moves from under its toggle to #ly-set, under the chips, and
// goes back when closed or when the layer goes off. Blocks are found by id, so modules that
// fill or hide them do not notice the move. Only blocks with controls; a legend stays put.
let setKey = null, setHome = null;
function settingsOf(key) {
  const el = $(key + "-opts");
  return el && el.querySelector(".seg, select, input, .btn") ? el : null;
}
function setClose() {
  if (setHome) { setHome.before(setKey && $(setKey + "-opts")); setHome.remove(); }
  setKey = null; setHome = null;
  $("ly-set").hidden = true;
}
function setOpen(key, name) {
  const was = setKey;
  setClose();
  if (was === key) return;
  const el = settingsOf(key);
  if (!el) return;
  setKey = key;
  setHome = document.createComment("opts");
  el.before(setHome);
  $("ly-set-body").appendChild(el);
  $("ly-set-n").textContent = name;
  $("ly-set").hidden = false;
}
// long "about the data" notes in a layer's block fold into one "על השכבה" (4.4)
function foldAbout() {
  for (const el of panel.querySelectorAll(".ly-grp > [id$='-opts']")) {
    if (el.querySelector(":scope > details.about")) continue;
    const ps = [...el.querySelectorAll(":scope > p.fine:not([id])")].filter((p) => p.textContent.length > 70);
    if (!ps.length) continue;
    const d = document.createElement("details");
    d.className = "about";
    d.innerHTML = "<summary>על השכבה</summary>";
    ps[0].before(d);
    d.append(...ps);
  }
}

// ---------- subject groups: closed <details>, each with its layers' names and how many are on ----------
const EMBED = document.documentElement.classList.contains("embed");
const seenOn = new WeakSet();
function groups() {
  for (const g of panel.querySelectorAll(".ly-grp")) {
    const labs = [...g.querySelectorAll(":scope > label.chk")].filter((l) => !l.hidden);
    let on = 0;
    for (const l of labs) {
      const i = l.querySelector("input");
      // a layer seen on for the first time opens its group, however it was turned on (a link,
      // a module restoring its toggle without events, a plugin whose row came later); a group
      // the viewer closed stays closed until another layer in it turns on. Layers on by default
      // (contours, hillshade) open nothing.
      if (i.checked) { on++; if (!seenOn.has(i)) { seenOn.add(i); if (!i.defaultChecked) g.open = true; } }
      else seenOn.delete(i);
    }
    if (g.dataset.g === "over") on = [...document.querySelectorAll("#ov-on .ov-row input")].filter((i) => i.checked).length;
    const badge = g.querySelector(".lg-on");
    badge.hidden = !on;
    const bt = on === 1 ? "אחת מוצגת" : `${on} מוצגות`;
    if (badge.textContent !== bt) badge.textContent = bt;   // (no change, no mutation: the observer below)
    if (g.dataset.g !== "over") {
      const names = labs.map(nameOf);
      const nt = names.slice(0, 4).join(", ") + (names.length > 4 ? ` ועוד ${names.length - 4}` : ""), ne = g.querySelector(".lg-names");
      if (ne.textContent !== nt) ne.textContent = nt;
      // an empty subject is left out ("השכבות שלי" always has the "from an address" form)
      g.hidden = !labs.length && !(g.dataset.g === "mine" && !EMBED);
    }
  }
}
// a layer turned on (in the panel or by the search box, which ticks the same input): open its
// group, so its settings show
function openFor(inp) {
  const g = inp && inp.closest(".ly-grp");
  if (g && !g.open && inp.closest(".ly-grp > label.chk")) g.open = true;
}
export function openGroupOf(id) { const i = $(id); if (i) { const g = i.closest(".ly-grp"); if (g) g.open = true; } }
// ---------- saved layer sets (Gaia's "map packs"): per viewer, in this browser ----------
// A set keeps the link keys that describe the map's look, not the place or the mode;
// choosing one rewrites those keys in the link and reloads, since the link holds the view.
const SET_KEYS = ["b", "y", "l", "v", "x", "sat", "moag", "kkl", "avn", "mt", "tun", "und", "brg", "ov", "realestate", "buildings", "wf", "aq", "o7l", "bm", "cr", "lrt"];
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
// one row "תצוגות מוכנות": the field's (profiles.js fills #ly-prof-sets) and then the viewer's own
export function drawSets() {
  const sets = setsGet(), box = $("ly-sets");
  for (const el of box.querySelectorAll(".ly-set-w")) el.remove();
  sets.forEach((st, i) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "ly-set";
    b.title = "תצוגה ששמרתם (המפה נטענת מחדש)";
    b.textContent = st.n;
    b.onclick = () => applySet(st.q);
    const x = document.createElement("button");
    x.type = "button"; x.className = "x"; x.title = "מחיקת התצוגה"; x.setAttribute("aria-label", `מחיקת התצוגה ${st.n}`);
    x.onclick = () => setsPut(setsGet().filter((_, j) => j !== i));
    const w = document.createElement("span"); w.className = "ly-set-w"; w.append(b, x);
    box.appendChild(w);
  });
  const form = !$("ly-save-form").hidden;
  $("ly-sets-box").hidden = !sets.length && !$("ly-prof-sets").children.length && !form;
  $("ly-sets-note").hidden = !sets.length && !form;
}

export function init(m) {
  panel = $("layers");
  map = m || null;
  // a module that rebuilds its layer (buildings, price areas) gets the viewer's opacity back
  if (map) map.on("styledata", () => { for (const k of op.keys()) applyOp(k); });
  $("ly-save").onclick = () => {
    $("ly-save-form").hidden = false; $("ly-sets-box").hidden = false; $("ly-sets-note").hidden = false;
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
  foldAbout();
  $("ly-set-x").onclick = () => { setClose(); chips(); };
  $("ly-find").onclick = () => document.dispatchEvent(new CustomEvent("topo:search-open", { detail: { scope: "layer" } }));
  // a change anywhere in the panel, an OVER layer added or removed, and the panel opening
  // (modules restore their toggles from the link without events)
  // plugins add their rows later, and profiles move rows between and within groups
  new MutationObserver(() => groups()).observe(panel, { childList: true, subtree: true });
  panel.addEventListener("change", (e) => { if (e.target.checked) openFor(e.target); setTimeout(chips); });
  new MutationObserver(() => chips()).observe($("ov-on"), { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  new MutationObserver(() => { if (!panel.hidden) { chips(); quickDraw(); } }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
  // the common-layers tiles: now, when a field reorders the panel, and when plugins add rows
  quickDraw();
  document.addEventListener("topo:profile", () => setTimeout(quickDraw));
  setTimeout(quickDraw, 3000);
  chips();
}
