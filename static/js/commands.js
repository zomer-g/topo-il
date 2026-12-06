// The search box also finds the site's own tools, layers and base maps (docs/ux-research.md
// phase 4, after Google Earth's command palette): they match as you type, from the page
// itself, with no request; places still need Enter (Nominatim asks for one request per
// search). Ctrl+K (or Cmd+K) puts the cursor in the box.

import { norm, stem } from "./layerpanel.js";

const $ = (id) => document.getElementById(id);
const clean = (el) => el.textContent.replace(/\s+/g, " ").trim();

// every item: { name, sub, run }
function items() {
  const out = [];
  for (const b of document.querySelectorAll('#sheet [data-pane="tools"] .tl-grid:not(#tl-recent) .tl-item')) {
    out.push({ name: clean(b), sub: "כלי", extra: b.title || "", run: () => b.click() });
  }
  for (const b of document.querySelectorAll("#base button")) {
    if (b.hidden) continue;
    out.push({ name: clean(b), sub: "מפת רקע", extra: b.title || "", run: () => b.click(), on: () => b.classList.contains("on") });
  }
  for (const lab of document.querySelectorAll("#layers > label.chk, #basemap > label.chk, #basemap > label.switch-row")) {
    const inp = lab.querySelector("input");
    let h = lab.previousElementSibling;
    while (h && h.tagName !== "H3") h = h.previousElementSibling;
    out.push({
      name: clean(lab.querySelector("b") || lab), sub: "שכבה" + (h && !h.classList.contains("sub") ? ", " + clean(h) : ""), extra: (lab.title || "") + " " + (inp.dataset.name || ""),
      on: () => inp.checked,
      run: () => { inp.checked = !inp.checked; inp.dispatchEvent(new Event("change", { bubbles: true })); },
    });
  }
  return out;
}

/** Tools, layers and base maps whose name matches the query, best first (at most `max`). */
export function find(q, max = 6) {
  const words = norm(q).split(" ").filter(Boolean).map(stem);
  if (!words.length || norm(q).length < 2) return [];
  const scored = [];
  for (const it of items()) {
    const name = norm(it.name), hay = name + " " + norm(it.sub) + " " + norm(it.extra);
    if (!words.every((w) => hay.includes(w))) continue;
    // name start, then a word of the name, then anywhere
    const s = name.startsWith(words[0]) ? 0 : (" " + name).includes(" " + words[0]) ? 1 : name.includes(words[0]) ? 2 : 3;
    scored.push([s, it]);
  }
  return scored.sort((a, b) => a[0] - b[0]).slice(0, max).map((x) => x[1]);
}

/** Draw the matches at the top of the results list; returns how many. */
export function render(ul, q) {
  const found = find(q);
  for (const it of found) {
    const li = document.createElement("li");
    li.className = "cmd";
    const state = it.on ? (it.on() ? (it.sub === "מפת רקע" ? " (מוצגת)" : " (דלוקה, לחיצה מכבה)") : "") : "";
    li.innerHTML = '<div class="t"></div>';
    li.firstChild.textContent = it.name;
    const sm = document.createElement("small");
    sm.textContent = it.sub + state;
    li.firstChild.appendChild(sm);
    li.onclick = () => { ul.hidden = true; $("q").value = ""; it.run(); };
    ul.appendChild(li);
  }
  return found.length;
}

export function init() {
  addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      $("q").focus();
      $("q").select();
    }
  });
}
