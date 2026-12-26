// The IDF's debriefs of the battles of 7 October, community by community (mode "idf", tools list "תחקירי
// צה"ל לפי יישובים"); Be'eri first. An official source, the army's own version, and never mixed with the
// volunteers' October 7 database: that layer steps aside while this runs (hooks.quiet). Two tabs: the
// battle step by step (no running clock: the debrief gives few exact times) and the debrief's map of where
// people were killed and taken, shown in full, houses included (Guy, 2026-12-26). Everything on the map is
// "לפי איור תחקיר צה"ל". Data: static/data/idf/index.json and <id>.json (pipeline/34_idf_beeri.py); another
// community is another file. Never in an embed. Nothing is sent anywhere.
import { $ } from "./util.js";
import { touch } from "./state.js";

const FONT = ["Noto Sans Regular"];
const BROWN = "#A33B2A", INK = "#1F2933", WHITE = "#fff";
const KIND = { k: ["מוקד הרג", "#A61E1E"], t: ["מוקד חטיפה", "#F2C21A"], b: ["מוקד הרג וחטיפה", "#EE7B1C"] };
const FIG = { r: ["מחבלים", "#A61E1E"], w: ["כיתת הכוננות והתושבים", "#FFFFFF"], g: ["כוחות צה\"ל והביטחון", "#4C8C2B"], t: ["טנק", "#1B1B1B"], h: ["מסוק קרב", "#1D4E89"] };
const TIME = { x: "השעה כתובה בסרטון התחקיר", r: "טווח שעות, לפי סרטון התחקיר", d: "התחקיר מציין יום בלבד" };
const DRAWN = "לפי איור תחקיר צה\"ל";
const phone = matchMedia("(max-width: 760px)"), RM = matchMedia("(prefers-reduced-motion: reduce)");

let map, pad = (x) => x, foldSheet = null, quiet = () => {};
let list = null, data = null, active = false, want = 0;
let tab = "s", si = 0, figs = true, off = new Set(), pick = null;   // pick: "house", "clinic" or [kind, index]

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const link = (u, t) => (/^https:\/\//.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)} ↗</a>` : "");
const json = async (n) => { const r = await fetch(`/static/data/idf/${n}.json`); if (!r.ok) throw new Error(r.status); return r.json(); };

async function load(id) {
  if (!list) list = await json("index");
  const c = list.find((x) => x.id === id) || list[0];
  if (!data || data.id !== c.id) { data = await json(c.id); si = 0; pick = null; }
  return data;
}

export function init(m, o = {}) {
  map = m;
  if (o.pad) pad = o.pad;
  if (o.fold) foldSheet = o.fold;
  if (o.quiet) quiet = o.quiet;
  $("idf-tab").onclick = (e) => { const b = e.target.closest("button[data-tab]"); if (b) setTab(b.dataset.tab); };
  $("idf-back").onclick = () => go(si - 1);
  $("idf-fwd").onclick = () => go(si + 1);
  $("idf-ph").onclick = (e) => { const b = e.target.closest("button[data-i]"); if (b) go(+b.dataset.i); };
  $("idf-now").onclick = () => { if (phone.matches && foldSheet) { foldSheet(false); document.body.classList.remove("idf-fold"); } };
  $("idf-figs").onchange = (e) => { figs = e.target.checked; draw(); touch(); };
  $("idf-kinds").onclick = (e) => { const b = e.target.closest("button[data-k]"); if (!b) return; const k = b.dataset.k; if (off.has(k)) off.delete(k); else off.add(k); if (Array.isArray(pick) && off.has(pick[0])) pick = null; draw(); touch(); };
  $("idf-goto").onclick = (e) => { const b = e.target.closest("button[data-p]"); if (b) choose(b.dataset.p, true); };
  document.querySelector("section[data-panel=idf]").addEventListener("click", (e) => { if (e.target.closest("[data-house]")) { setTab("e"); choose("house", true); } });
  $("idf-who").onchange = async (e) => { await open(e.target.value); fit(); touch(); };
  $("idf-fit").onclick = () => fit();
}

async function open(id) {
  const n = ++want;
  $("idf-status").textContent = "טוען...";
  try { await load(id); } catch { if (n === want) $("idf-status").textContent = "לא הצלחנו לטעון את התחקיר. נסו שוב מאוחר יותר."; return false; }
  if (n !== want || !active) return false;
  $("idf-status").textContent = "";
  $("idf-body").hidden = false;
  addLayers(); panel(); draw();
  return true;
}

let restored = false;   // a link is being restored: it sets the step and the camera itself
export async function activate() {
  active = true;
  quiet(true);
  if (!(await open(data && data.id))) return;
  if (!restored) fit();
  fold();
}
export function deactivate() {
  active = false; restored = false; want++;
  quiet(false);
  document.body.classList.remove("idf-fold");
  for (const id of LAYERS.slice().reverse()) if (map.getLayer(id)) map.removeLayer(id);
  for (const s of ["x-idf", "x-idf-c"]) if (map.getSource(s)) map.removeSource(s);
}

// ---------- the map ----------
const LAYERS = ["x-idf-dim", "x-idf-af", "x-idf-ac", "x-idf-al", "x-idf-fc", "x-idf-fence", "x-idf-rc", "x-idf-rt", "x-idf-uc", "x-idf-un", "x-idf-sq", "x-idf-fg", "x-idf-ev", "x-idf-sel", "x-idf-br", "x-idf-lb"];
const is = (w) => ["==", ["get", "w"], w];
function addLayers() {
  if (map.getSource("x-idf")) return;
  const fc = { type: "FeatureCollection", features: [] };
  map.addSource("x-idf", { type: "geojson", data: fc, attribution: "תחקיר הקרב: צה\"ל" });
  const add = (id, type, w, paint, layout = {}) => map.addLayer({ id, type, source: "x-idf", filter: is(w), paint, layout });
  // the ground outside the fence a little quieter, so the marks read on a photo as well as on a map
  add("x-idf-dim", "fill", "dim", { "fill-color": "#fff", "fill-opacity": 0.18 });
  add("x-idf-af", "fill", "area", { "fill-color": BROWN, "fill-opacity": 0.32 });
  // a pale line under each line, or they vanish on the photo
  add("x-idf-ac", "line", "area", { "line-color": WHITE, "line-width": 4, "line-opacity": 0.75 });
  add("x-idf-al", "line", "area", { "line-color": BROWN, "line-width": 2, "line-dasharray": [2, 1.6] });
  add("x-idf-fc", "line", "fence", { "line-color": WHITE, "line-width": 5, "line-opacity": 0.85 });
  add("x-idf-fence", "line", "fence", { "line-color": INK, "line-width": 2, "line-opacity": 0.75 });
  add("x-idf-rc", "line", "route", { "line-color": WHITE, "line-width": 6, "line-opacity": 0.85 });
  add("x-idf-rt", "line", "route", { "line-color": "#A61E1E", "line-width": 3.5, "line-dasharray": [2.2, 1.2] });
  add("x-idf-uc", "line", "un", { "line-color": WHITE, "line-width": 5, "line-opacity": 0.8 });
  add("x-idf-un", "line", "un", { "line-color": ["get", "c"], "line-width": 2.5, "line-dasharray": [3, 2] });
  add("x-idf-sq", "line", "sq", { "line-color": INK, "line-width": 2.5 });
  add("x-idf-fg", "circle", "fig", { "circle-color": ["get", "c"], "circle-radius": ["interpolate", ["linear"], ["zoom"], 13, 2.5, 16, 5, 19, 9],
    "circle-stroke-color": ["case", ["==", ["get", "c"], "#FFFFFF"], INK, WHITE], "circle-stroke-width": 1.3, "circle-opacity": 0.8 });
  // about as large on the ground as the dots of the IDF's own map (20 m across)
  add("x-idf-ev", "circle", "ev", { "circle-color": ["get", "c"], "circle-radius": ["interpolate", ["exponential", 2], ["zoom"], 13, 3, 15, 5, 17, 10, 19, 34],
    "circle-stroke-color": WHITE, "circle-stroke-width": 1.4, "circle-opacity": 0.82 });
  add("x-idf-sel", "circle", "sel", { "circle-color": "rgba(0,0,0,0)", "circle-radius": ["interpolate", ["exponential", 2], ["zoom"], 13, 9, 17, 16, 19, 41], "circle-stroke-color": INK, "circle-stroke-width": 2.5 });
  add("x-idf-br", "circle", "br", { "circle-color": "#1D4E89", "circle-radius": 7, "circle-stroke-color": WHITE, "circle-stroke-width": 2 });
  add("x-idf-lb", "symbol", "lb", { "text-color": INK, "text-halo-color": "rgba(255,255,255,.95)", "text-halo-width": 2 },
    { "text-field": ["get", "n"], "text-font": FONT, "text-size": 15, "text-anchor": "top", "text-offset": [0, 0.8], "text-max-width": 12, "text-allow-overlap": true, "text-ignore-placement": true });
}
const F = (type, coordinates, w, p = {}) => ({ type: "Feature", geometry: { type, coordinates }, properties: { w, ...p } });
const mid = (r) => { const n = r.length - 1; return [r.slice(0, n).reduce((s, p) => s + p[0], 0) / n, r.slice(0, n).reduce((s, p) => s + p[1], 0) / n]; };

function draw() {
  if (!data || !map.getSource("x-idf")) return;
  const fs = [], E = data.events;
  const [w, s, e, n] = box(data.fence), big = 0.05;
  fs.push(F("Polygon", [[[w - big, s - big], [e + big, s - big], [e + big, n + big], [w - big, n + big], [w - big, s - big]], data.fence.slice().reverse()], "dim"));
  fs.push(F("LineString", data.fence, "fence"));
  if (tab === "s") {
    const st = data.steps[si];
    if (st.area) fs.push(F("Polygon", [data.areas[st.area]], "area"));
    if (st.route) {
      fs.push(F("LineString", data.route, "route"));
      for (const [t, p] of data.breach) { fs.push(F("Point", p, "br")); fs.push(F("Point", p, "lb", { n: t })); }
    }
    if (st.dash) { for (const l of data.dashed) fs.push(F("LineString", l, "un", { c: "#374151" })); fs.push(F("LineString", data.blue, "un", { c: "#1D4E89" })); }
    if (st.label) fs.push(F("Point", st.label[1], "lb", { n: st.label[0] }));
    if (figs) for (const k of Object.keys(st.fig)) for (const p of st.fig[k]) fs.push(F("Point", p, "fig", { c: FIG[k][1] }));
  } else {
    fs.push(F("Polygon", [E.area], "area"));
    for (const l of E.route) fs.push(F("LineString", l, "route"));
    for (const k of ["k", "b", "t"]) if (!off.has(k)) E[k].forEach((p, i) => fs.push(F("Point", p, "ev", { c: KIND[k][1], k, i })));
    for (const k of ["clinic", "house"]) { fs.push(F("LineString", E[k].g, "sq")); fs.push(F("Point", mid(E[k].g), "lb", { n: E[k].n })); }
    if (Array.isArray(pick)) fs.push(F("Point", E[pick[0]][pick[1]], "sel"));
  }
  map.getSource("x-idf").setData({ type: "FeatureCollection", features: fs });
  marks();
}
const box = (r) => [Math.min(...r.map((p) => p[0])), Math.min(...r.map((p) => p[1])), Math.max(...r.map((p) => p[0])), Math.max(...r.map((p) => p[1]))];
function fit() {
  if (!data) return;
  const all = data.fence.concat(data.route), [w, s, e, n] = box(all);
  map.fitBounds([[w, s], [e, n]], { padding: pad(50), pitch: 0, bearing: 0, duration: RM.matches ? 0 : 900 });
}

// ---------- the panel ----------
function panel() {
  $("idf-whobox").hidden = list.length < 2;
  $("idf-who").innerHTML = list.map((c) => `<option value="${esc(c.id)}"${c.id === data.id ? " selected" : ""}>${esc(c.name)}</option>`).join("");
  $("idf-title").textContent = data.title;
  $("idf-src").innerHTML = `המקור: צה"ל, ${esc(data.pub)}. זו גרסת הצבא. ${link(data.page, "לתחקיר באתר צה\"ל")}`;
  $("idf-lead").textContent = data.lead;
  $("idf-ename").textContent = data.events.name;
  $("idf-ph").innerHTML = data.phases.map((p) => {
    const i = data.steps.findIndex((s) => s.ph.includes(p.n));
    return `<button type="button" data-i="${i}" data-n="${p.n}" title="${esc(p.t)}" aria-label="שלב ${p.n}: ${esc(p.t)}">${p.n}</button>`;
  }).join("");
  $("idf-goto").innerHTML = ["house", "clinic"].map((k) => `<button type="button" data-p="${k}">${esc(data.events[k].n)}</button>`).join("");
  $("idf-num").innerHTML = `<table class="idf-t">${data.figures.map(([a, b]) => `<tr><th scope="row">${esc(a)}</th><td>${esc(b)}</td></tr>`).join("")}</table><p class="fine">${esc(data.fignote)}</p>`;
  $("idf-ratio").innerHTML = `<table class="idf-t idf-r"><thead><tr><th scope="col">שעה</th><th scope="col">מחבלים</th><th scope="col">כוחות צה"ל</th></tr></thead><tbody>${data.ratio.map(([t, a, b, x]) =>
    `<tr><th scope="row">${esc(t)}${x ? `<small>${esc(x)}</small>` : ""}</th><td>${bar(a, "r")}</td><td>${bar(b, "g")}</td></tr>`).join("")}</tbody></table><p class="fine">${esc(data.rationote)}</p>`;
  $("idf-forces").innerHTML = data.forces.map(([t, l]) => `<h4 class="sub">${esc(t)}</h4><p>${l.map(esc).join(" · ")}</p>`).join("") + `<p class="fine">${esc(data.forcenote)}</p>`;
  const concl = (l) => l.map(([t, x]) => `<p><b>${esc(t)}</b> ${x === "@house" ? `<button type="button" class="linkbtn" data-house="1">לפרק על האירוע ולמקום במפה</button>` : esc(x)}</p>`).join("");
  $("idf-team").innerHTML = concl(data.team);
  $("idf-chief").innerHTML = concl(data.chief);
  $("idf-about-b").innerHTML = data.about.map((x) => `<p>${esc(x)}</p>`).join("") + `<h4 class="sub">כמה זה מדויק</h4>` + data.acc.map((x) => `<p>${esc(x)}</p>`).join("")
    + `<p class="fine">${link(data.page, "עמוד התחקיר")} · ${link(data.video, "סרטון מהלך הקרב")}</p>`;
}
const bar = (v, k) => (v == null ? `<span class="fine">לא נרשם</span>` : `<i class="idf-b idf-b-${k}" style="width:${Math.max(3, Math.round(v / 730 * 60))}px"></i>${v}`);

function marks() {
  document.querySelectorAll("#idf-tab button").forEach((b) => { const o = b.dataset.tab === tab; b.classList.toggle("on", o); b.setAttribute("aria-selected", o); });
  $("idf-steps").hidden = tab !== "s"; $("idf-events").hidden = tab !== "e";
  if (tab === "s") {
    const st = data.steps[si];
    $("idf-now").textContent = st.when;
    $("idf-n").textContent = `${si + 1} מתוך ${data.steps.length}: ${st.h}`;
    $("idf-back").disabled = !si; $("idf-fwd").disabled = si === data.steps.length - 1;
    document.querySelectorAll("#idf-ph button").forEach((b) => { const o = st.ph.includes(+b.dataset.n); b.classList.toggle("on", o); if (o) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current"); });
    $("idf-pht").textContent = st.ph.map((n) => `שלב ${n}: ${data.phases[n - 1].t}`).join(" · ");
    const p = (t, x) => (x ? `<p class="fine"><b>${t}</b> ${esc(x)}</p>` : "");
    $("idf-card").innerHTML = `<b class="idf-h">${esc(st.h)}</b><p>${esc(st.x)}</p>${st.more ? `<p>${esc(st.more)}</p>` : ""}`
      + p("השעה:", TIME[st.tk] + ".") + p("המקום:", st.pl) + p("הבדל בין המקורות:", st.df)
      + (st.at != null ? `<p class="fine">${link(`${data.video}&t=${st.at}s`, "הרגע הזה בסרטון של צה\"ל")}</p>` : "");
    const ks = figs ? Object.keys(st.fig) : [];
    $("idf-leg").innerHTML = (st.area ? sw("area", `שטח שבו סומנו מחבלים, ${DRAWN}`) : "") + (st.route ? sw("route", `נתיב החדירה, ${DRAWN}`) + sw("br", "נקודת חדירה שהתחקיר מציין") : "")
      + (st.dash ? sw("un", "קווים שמופיעים בסרטון בלי הסבר") : "") + ks.map((k) => dot(FIG[k][1], `${FIG[k][0]} (אילוסטרציה)`)).join("");
    $("idf-figs").checked = figs;
    $("idf-figl").hidden = !Object.keys(st.fig).length;
  } else {
    const E = data.events;
    $("idf-kinds").innerHTML = Object.keys(KIND).map((k) => `<button type="button" data-k="${k}" class="${off.has(k) ? "" : "on"}" aria-pressed="${!off.has(k)}"><i style="background:${KIND[k][1]}"></i>${KIND[k][0]} <span class="n">${E[k].length}</span></button>`).join("");
    document.querySelectorAll("#idf-goto button").forEach((b) => b.classList.toggle("on", b.dataset.p === pick));
    const c = $("idf-ecard");
    c.hidden = !pick;
    if (Array.isArray(pick)) c.innerHTML = `<b class="idf-h">${KIND[pick[0]][0]}</b><p>כך סומן המקום במפת מוקדי האירועים של צה"ל.</p><p class="fine">התחקיר לא מציין מה קרה בכל סימון, למי ובאיזו שעה.</p>`;
    else if (pick) c.innerHTML = `<b class="idf-h">${esc(E[pick].h || E[pick].n)}</b>${E[pick].x.map((x) => `<p>${esc(x)}</p>`).join("")}${E[pick].note ? `<p class="fine">${esc(E[pick].note)}</p>` : ""}<p class="fine">${link(data.page, "הנוסח המלא באתר צה\"ל")}</p>`;
  }
}
const sw = (k, t) => `<span><i class="idf-s idf-s-${k}"></i>${t}</span>`;
const dot = (c, t) => `<span><i class="idf-s idf-s-dot" style="background:${c}"></i>${t}</span>`;

function go(i) {
  if (!data) return;
  si = Math.max(0, Math.min(data.steps.length - 1, i));
  draw(); fold(true); touch();
}
function setTab(t) {
  tab = t === "e" ? "e" : "s";
  draw(); touch();
}
function choose(p, fly) {
  pick = p;
  draw(); touch();
  if (typeof p === "string" && fly) map.easeTo({ center: mid(data.events[p].g), zoom: Math.max(map.getZoom(), 17), padding: { top: 0, bottom: 0, left: 0, right: 0 }, offset: offset(), duration: RM.matches ? 0 : 900 });
  if (!$("idf-ecard").hidden && !phone.matches) $("idf-ecard").scrollIntoView({ block: "nearest" });
}
// the middle of the part of the map the panel leaves free (phones)
function offset() {
  const p = pad(0);
  return typeof p === "number" ? [0, 0] : [(p.left - p.right) / 2, (p.top - p.bottom) / 2];
}
// phones: the panel folds to the bar with the time and the two buttons
function fold(keep) {
  if (!phone.matches || !foldSheet || tab !== "s") return;
  if (keep && !document.body.classList.contains("idf-fold")) return;   // open by the reader: stays open
  document.body.classList.add("idf-fold");
  foldSheet(true);
  requestAnimationFrame(() => {
    const sh = $("sheet"), b = document.querySelector("#idf-steps .o7-bar");
    sh.style.setProperty("--idf-bh", `${b.offsetHeight}px`);
    sh.scrollTop += b.getBoundingClientRect().top - sh.getBoundingClientRect().top - 26;
  });
}

export function onClick(e) {
  if (!data || tab !== "e" || !map.getLayer("x-idf-ev")) return;
  const { x, y } = e.point, r = phone.matches ? 12 : 5;
  const f = map.queryRenderedFeatures([[x - r, y - r], [x + r, y + r]], { layers: ["x-idf-ev"] });
  // the nearest mark, since the dots of one house and the next overlap
  const best = f.map((q) => { const p = map.project(q.geometry.coordinates); return [Math.hypot(p.x - x, p.y - y), q.properties]; }).sort((a, b) => a[0] - b[0])[0];
  if (best) { choose([best[1].k, best[1].i]); if (phone.matches && foldSheet) foldSheet(false); return; }
  for (const k of ["house", "clinic"]) {
    const ps = data.events[k].g.map((p) => map.project(p));
    if (x > Math.min(...ps.map((p) => p.x)) - r && x < Math.max(...ps.map((p) => p.x)) + r && y > Math.min(...ps.map((p) => p.y)) - r && y < Math.max(...ps.map((p) => p.y)) + r) { choose(k); if (phone.matches && foldSheet) foldSheet(false); return; }
  }
  if (pick) { pick = null; draw(); touch(); }
}

// ---------- the link: c community, s step id (it stays when steps are added), v:e the events map ----------
export function getState() {
  const o = {};
  if (data) { o.c = data.id; if (tab === "s") o.s = data.steps[si].id; }
  if (tab === "e") { o.v = "e"; if (off.size) o.h = [...off].join(""); if (pick) o.p = Array.isArray(pick) ? pick.join("") : pick; }
  if (!figs) o.fg = 0;
  return Object.keys(o).length ? o : null;
}
export async function setState(o, ctx = {}) {
  restored = true;
  tab = o.v === "e" ? "e" : "s";
  figs = String(o.fg ?? 1) !== "0";
  off = new Set(String(o.h || "").split("").filter((k) => KIND[k]));
  if (!(await open(String(o.c || "")))) return;
  const i = data.steps.findIndex((s) => s.id === String(o.s || ""));
  if (i >= 0) si = i;
  const p = String(o.p || ""), m = p.match(/^([ktb])(\d+)$/);
  if (p === "house" || p === "clinic") pick = p;
  else if (m && data.events[m[1]][+m[2]]) pick = [m[1], +m[2]];
  draw();
  if (!ctx.camera) fit();
  fold();
}
