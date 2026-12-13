// The site's own tools, base maps and layer toggles, read from the page, for the search
// box (search.js). Nothing is requested: the list is the buttons and switches themselves.

const clean = (el) => el.textContent.replace(/\s+/g, " ").trim();

/** Every item: { id, kind (tool | base | layer), panel, name, sub, extra, on(), run() }. */
export function items() {
  const out = [];
  for (const b of document.querySelectorAll('#sheet [data-pane="tools"] .tl-grid:not(#tl-recent):not(#tl-prof) .tl-item')) {
    out.push({ id: "t:" + (b.dataset.mode || b.dataset.act), kind: "tool", name: clean(b), sub: "כלי", extra: b.title || "", run: () => b.click() });
  }
  for (const b of document.querySelectorAll("#base button")) {
    if (b.hidden) continue;
    out.push({ id: "b:" + b.dataset.base, kind: "base", name: clean(b), sub: "מפת רקע", extra: b.title || "", run: () => b.click(), on: () => b.classList.contains("on") });
  }
  for (const lab of document.querySelectorAll("#layers .ly-grp > label.chk:not(.prof-ov), #basemap > label.chk, #basemap > label.switch-row")) {
    const inp = lab.querySelector("input");
    const h = lab.closest(".ly-grp")?.querySelector(".lg-t");   // the layer's subject group
    out.push({
      id: inp.id, kind: "layer", panel: lab.closest("#layers, #basemap").id,
      name: clean(lab.querySelector("b") || lab), sub: "שכבה" + (h ? ", " + clean(h) : ""),
      extra: (lab.title || "") + " " + (inp.dataset.name || ""),
      on: () => inp.checked,
      run: () => { inp.checked = !inp.checked; inp.dispatchEvent(new Event("change", { bubbles: true })); },
    });
  }
  return out;
}
