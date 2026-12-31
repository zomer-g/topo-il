// The reader's menu in an embedded map (/embed only): a "כלים ושכבות" button that lets the
// reader switch between the tools an embed may show, pick a base map and turn layers on, all
// within what embedrules.js allows (the page's link already went through trim()).
//
// The host page decides with the link key "ui":
//   absent        everything below
//   ui=0          no menu (the embed shows only what the link opened)
//   ui=<list>     only these, joined by ".": explore, sight, flight, measure, section (tools),
//                 tools (all five), base (base maps), layers (layer toggles). e.g. ui=sight.measure.layers
// state.js keeps it in the link as ui=v:<list>, so a reload inside the frame keeps the choice.
//
// The menu drives the page's own (hidden) controls: the tools list buttons, the base map
// buttons and the layer checkboxes, so every module reacts as it does on the full site.

const $ = (id) => document.getElementById(id);
const TOOLS = [
  ["explore", "חקירה", "גובה ושיפוע בכל נקודה"],
  ["sight", "תצפית", "מה רואים מנקודה"],
  ["section", "חתך שטח", "פרופיל גובה לאורך קו"],
  ["measure", "מדידה", "מרחק ושטח"],
  ["flight", "טיסה", "טיסה תלת-ממדית לאורך מסלול"],
];
const BASES = ["terrain", "streets", "osm", "m15"];
const LAYERS = ["l-contours", "l-hillshade", "ly-mt", "ly-tun", "ly-brg", "l-weather", "l-bike", "l-buildings"];
const ALL = new Set([...TOOLS.map((t) => t[0]), "base", "layers"]);

let raw = null;   // the "ui" value as the link gave it (kept in the link by state.js)
let want = ALL;
let box = null, btn = null;

function parse(v) {
  v = String(v ?? "").replace(/^v:/, "");
  if (v === "0" || v === "off" || v === "none") return new Set();
  const s = new Set(v.split(/[.,]/).flatMap((k) => (k === "tools" ? TOOLS.map((t) => t[0]) : [k])).filter((k) => ALL.has(k)));
  return s.size ? s : ALL;
}

export const uiState = {
  getState: () => (raw != null ? { v: raw } : null),
  setState: () => {},
};

function icon(sel) {
  const el = document.querySelector(sel);
  const svg = el && el.querySelector("svg");
  return svg ? svg.outerHTML : "";
}
const modeNow = () => document.body.dataset.mode || "explore";

function pickTool(k) {
  if (k === "explore") document.querySelector('#modes [data-nav="explore"]')?.click();
  else if (k === "section") document.querySelector('.tl-item[data-act="section"]')?.click();
  else document.querySelector(`.tl-item[data-mode="${k}"]`)?.click();
}

function render() {
  const parts = [];
  const tools = TOOLS.filter(([k]) => want.has(k));
  if (tools.length) {
    const cur = modeNow();
    parts.push(`<h3>כלים</h3><div class="em-tools">` + tools.map(([k, name, hint]) => {
      const ic = k === "explore" ? icon('#modes [data-nav="explore"]') : k === "section" ? icon('.tl-item[data-act="section"]') : icon(`.tl-item[data-mode="${k}"]`);
      const on = k === cur;
      return `<button type="button" data-tool="${k}" class="${on ? "on" : ""}" title="${hint}" aria-pressed="${on}">${ic}<span>${name}</span></button>`;
    }).join("") + `</div>`);
  }
  if (want.has("base")) {
    const bs = BASES.map((b) => document.querySelector(`#basemap [data-base="${b}"]`)).filter((el) => el && !el.hidden);
    if (bs.length > 1) {
      parts.push(`<h3>מפת רקע</h3><div class="seg small em-bases">` + bs.map((el) =>
        `<button type="button" data-base="${el.dataset.base}" class="${el.classList.contains("on") ? "on" : ""}">${el.textContent.trim()}</button>`).join("") + `</div>`);
    }
  }
  if (want.has("layers")) {
    const ids = [...LAYERS, ...[...document.querySelectorAll('#layers input[id^="pl-"]')].map((i) => i.id).filter((id) => id !== "pl-ext")];
    const rows = ids.map((id) => $(id)).filter(Boolean).map((inp) => {
      const name = inp.dataset.name || inp.closest("label")?.textContent.trim() || inp.id;
      return `<label class="chk"><input type="checkbox" data-mirror="${inp.id}" ${inp.checked ? "checked" : ""}> ${name.replace(/[<>&]/g, "")}</label>`;
    });
    if (rows.length) parts.push(`<h3>שכבות</h3>` + rows.join(""));
  }
  box.innerHTML = parts.join("");
}

function open(yes) {
  box.hidden = !yes;
  btn.setAttribute("aria-expanded", String(yes));
  btn.classList.toggle("on", yes);
  if (yes) render();
}

export function init() {
  const q = new URLSearchParams(location.search);
  if (q.has("ui")) raw = q.get("ui").replace(/^v:/, "");
  want = raw == null ? ALL : parse(raw);
  if (!want.size) return;
  document.documentElement.classList.add("embed-menu");

  btn = document.createElement("button");
  btn.type = "button";
  btn.id = "embed-menu-btn";
  btn.setAttribute("aria-haspopup", "true");
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("aria-controls", "embed-menu");
  btn.title = "כלים ושכבות";
  btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg><span>כלים ושכבות</span>`;
  box = document.createElement("div");
  box.id = "embed-menu";
  box.hidden = true;
  document.body.append(btn, box);

  btn.onclick = () => open(box.hidden);
  box.addEventListener("click", (e) => {
    const t = e.target.closest("[data-tool]");
    if (t) { pickTool(t.dataset.tool); open(false); return; }
    const b = e.target.closest("[data-base]");
    if (b) { document.querySelector(`#basemap [data-base="${b.dataset.base}"]`)?.click(); render(); }
  });
  box.addEventListener("change", (e) => {
    const m = e.target.dataset.mirror && $(e.target.dataset.mirror);
    if (m && m.checked !== e.target.checked) m.click();
    setTimeout(render, 50);   // a layer that failed to load turns its box back off
  });
  document.addEventListener("pointerdown", (e) => {
    if (!box.hidden && !box.contains(e.target) && !btn.contains(e.target)) open(false);
  });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && !box.hidden) { open(false); btn.focus(); } });
}
