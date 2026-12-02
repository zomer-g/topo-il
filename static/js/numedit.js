// Exact values for sliders: the value shown beside a slider (its <output>) is a
// button; clicking it opens a small number field, and Enter (or leaving the
// field) applies the typed value. Escape cancels.
//
// A plain slider takes the number as its own value: the slider's step is lifted
// so the value is kept exactly, and comes back on the next drag. A slider whose
// value is not the number shown (log scale, time of day) registers its own
// handling with define(id, { set(v), get(), parse(text) }).
import { touch } from "./state.js";

const specs = new Map();

/** Custom handling for slider `id`: set(v) applies a typed value, get() the value to start
 *  from, parse(text) turns the typed text into v (null when it is not a value). */
export function define(id, spec) { specs.set(id, spec); }

/** A slider that steps through a list of values (its value is the index): a typed
 *  value goes to the nearest one on a log scale. */
export function ladder(id, list, unit) {
  define(id, {
    unit,
    get: () => list[+document.getElementById(id).value],
    set: (v) => {
      if (!(v > 0)) return;
      const r = document.getElementById(id);
      let best = 0;
      list.forEach((x, i) => { if (Math.abs(Math.log(v / x)) < Math.abs(Math.log(v / list[best]))) best = i; });
      r.value = Math.max(+r.min, Math.min(+r.max, best));
      r.dispatchEvent(new Event("input", { bubbles: true }));
      r.dispatchEvent(new Event("change", { bubbles: true }));
    },
  });
}

const num = (t) => {
  const m = String(t).replace(/,/g, "").match(/-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
};

function plainSet(r, v) {
  if (!r.dataset.step0) r.dataset.step0 = r.getAttribute("step") || "1";
  r.step = "any";
  r.value = Math.max(+r.min, Math.min(+r.max, v));
  r.dispatchEvent(new Event("input", { bubbles: true }));
  r.dispatchEvent(new Event("change", { bubbles: true }));
}

function open(out, r) {
  if (out.querySelector("input")) return;
  const spec = specs.get(r.id) || {};
  const shown = out.textContent;
  const start = spec.get ? spec.get() : spec.parse ? shown : num(shown);
  // the unit shown beside the field: the spec's, or what the output shows after the number
  const unit = spec.unit != null ? spec.unit : spec.parse ? "" : shown.replace(/-?[\d,]+(\.\d+)?/, "").trim();
  const f = document.createElement("input");
  f.className = "numedit";
  f.type = spec.parse ? "text" : "number";
  f.inputMode = "decimal";
  f.dir = "ltr";
  if (!spec.parse && !spec.set) { f.min = r.min; f.max = r.max; f.step = "any"; }
  f.value = start == null ? "" : start;
  f.setAttribute("aria-label", "ערך מדויק");
  out.textContent = "";
  out.appendChild(f);
  if (unit) { const u = document.createElement("span"); u.className = "numedit-u"; u.textContent = unit; out.appendChild(u); }
  f.focus();
  f.select();
  let done = false;
  const finish = (apply) => {
    if (done) return;
    done = true;
    const text = f.value;
    out.textContent = shown;   // the slider's own handler writes the new value
    if (!apply) return;
    const v = spec.parse ? spec.parse(text) : num(text);
    if (v == null || !Number.isFinite(v)) return;
    if (spec.set) spec.set(v); else plainSet(r, v);
    touch();
  };
  f.onkeydown = (e) => {
    if (e.key === "Enter") { e.preventDefault(); finish(true); }
    else if (e.key === "Escape") { e.preventDefault(); finish(false); }
  };
  f.onblur = () => finish(true);
  // clicks inside the field must not reach the label (which would focus the slider)
  f.onclick = (e) => { e.preventDefault(); e.stopPropagation(); };
}

/** Make the value beside every slider (output id = slider id + "-v") editable. */
export function init(root = document) {
  for (const r of root.querySelectorAll('input[type="range"]')) {
    const out = document.getElementById(r.id + "-v");
    if (!out || out.dataset.numedit || r.dataset.noedit !== undefined) continue;
    out.dataset.numedit = "1";
    out.classList.add("editable");
    out.tabIndex = 0;
    out.setAttribute("role", "button");
    out.title = "הקלדת ערך מדויק";
    out.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); open(out, r); });
    out.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target === out) { e.preventDefault(); open(out, r); } });
    // dragging again brings back the slider's own step
    r.addEventListener("pointerdown", () => { if (r.dataset.step0) { r.step = r.dataset.step0; delete r.dataset.step0; } });
  }
}
