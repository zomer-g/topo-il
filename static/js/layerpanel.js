// The layers panel (#layers): one search box on top and a row of the layers that are on.
// The box filters the built-in and satellite toggles as you type, and the same text
// searches OVER's ~1,400 layers (overlayers.js listens to it too, results under the box).
// "פעילות עכשיו" lists every layer that is on as a chip; its × turns the layer off.
// Not in the link: the layers themselves are saved by their own modules.

const $ = (id) => document.getElementById(id);
const norm = (s) => (s || "").toLowerCase().replace(/[֑-ׇ"'׳״\-–,.()]/g, " ").replace(/\s+/g, " ").trim();

// a Hebrew word ending in ה, ת, ים or ות also matches its other forms
// ("טמפרטורה" finds "טמפרטורת", "בניין" finds "בניינים")
const stem = (w) => (w.length >= 5 ? w.replace(/(ים|ות)$/, "") : w).replace(/(?<=..)[הת]$/, "");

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

export function init() {
  panel = $("layers");
  $("ov-q").addEventListener("input", filter);
  $("ov-q").addEventListener("keydown", (e) => { if (e.key === "Escape") setTimeout(filter); });
  // a change anywhere in the panel, an OVER layer added or removed, and the panel opening
  // (modules restore their toggles from the link without events)
  panel.addEventListener("change", () => setTimeout(chips));
  new MutationObserver(() => chips()).observe($("ov-on"), { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  new MutationObserver(() => { if (!panel.hidden) chips(); }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
  chips();
}
