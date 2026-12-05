// The layers panel (#layers): one search box on top and a row of the layers that are on.
// The box filters the built-in and satellite toggles as you type, and the same text
// searches OVER's ~1,400 layers (overlayers.js listens to it too, results under the box).
// "פעילות עכשיו" lists every layer that is on as a chip; its × turns the layer off.
// Not in the link: the layers themselves are saved by their own modules.

import * as state from "./state.js";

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

function chips() {
  const box = $("ly-chips");
  box.innerHTML = "";
  const add = (name, off, color) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "on ly-chip";
    b.title = "כיבוי השכבה";
    b.setAttribute("aria-label", `כיבוי השכבה ${name}`);
    b.innerHTML = (color ? `<i style="background:${color}"></i>` : "") + `<span></span> ×`;
    b.querySelector("span").textContent = name;
    b.onclick = off;
    box.appendChild(b);
  };
  for (const lab of toggles()) {
    const inp = lab.querySelector("input");
    if (!inp.checked) continue;
    add(nameOf(lab), () => { inp.checked = false; inp.dispatchEvent(new Event("change", { bubbles: true })); });
  }
  for (const row of document.querySelectorAll("#ov-on .ov-row")) {
    const inp = row.querySelector("input");
    if (!inp || !inp.checked) continue;
    const sw = row.querySelector(".ov-sw");
    add(row.querySelector("label span").textContent, () => { inp.checked = false; inp.dispatchEvent(new Event("change", { bubbles: true })); },
      sw && sw.style.background);
  }
  $("ly-on").hidden = !box.children.length;
}

// ---------- saved layer sets (Gaia's "map packs"): per viewer, in this browser ----------
// A set keeps the link keys that describe the map's look, not the place or the mode;
// choosing one rewrites those keys in the link and reloads, since the link holds the view.
const SET_KEYS = ["b", "y", "l", "v", "x", "sat", "ov", "realestate", "buildings"];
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

export function init() {
  panel = $("layers");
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
