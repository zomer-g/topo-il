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
// the marks: every kind has a shape of its own and not only a colour, with a white edge inside a dark one, so it
// stands out on the photo and on the plain map and reads without colours. Red is the attackers, blue the forces.
const KIND = { k: "מוקד הרג", t: "מוקד חטיפה", b: "מוקד הרג וחטיפה" };
const FIG = { r: "מחבלים", w: "כיתת הכוננות והתושבים", g: "כוחות צה\"ל והביטחון", t: "טנק", h: "מסוק קרב" };
const RED = "#B3151A", BLUE = "#174A8B", AMBER = "#FFC933";
const ORD = ["", "ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי"];
const TIME = { x: "השעה כתובה בסרטון התחקיר", r: "טווח שעות, לפי סרטון התחקיר", d: "התחקיר מציין יום בלבד" };
const DRAWN = "לפי איור תחקיר צה\"ל";
const phone = matchMedia("(max-width: 760px)"), RM = matchMedia("(prefers-reduced-motion: reduce)");

let map, pad = (x) => x, foldSheet = null, quiet = () => {};
let list = null, data = null, active = false, want = 0;
let fresh = false;   // the map has not drawn the marks yet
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
  $("idf-list").onclick = (e) => { const b = e.target.closest("button[data-i]"); if (!b) return; go(+b.dataset.i); document.querySelector("#idf-steps .o7-bar").scrollIntoView({ block: "nearest", behavior: RM.matches ? "auto" : "smooth" }); };
  for (const id of ["idf-now", "idf-hd", "idf-more", "idf-etop"]) $(id).onclick = unfold;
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
  try { await load(id); } catch { if (n === want) $("idf-status").textContent = "לא היה אפשר לטעון את התחקיר. נסו שוב מאוחר יותר."; return false; }
  if (n !== want || !active) return false;
  $("idf-status").textContent = "";
  $("idf-body").hidden = false;
  addLayers(); panel(); draw();
  // a slow line: the panel is there long before the marks
  fresh = true; status();
  map.once("idle", () => { fresh = false; status(); });
  return true;
}

const status = () => { if (data) $("idf-status").textContent = fresh ? "המפה והסימונים נטענים..." : ""; };
let restored = false;   // a link is being restored: it sets the step and the camera itself
export async function activate() {
  active = true;
  quiet(true);
  if (!(await open(data && data.id))) return;
  fold(false, !restored);
}
export function deactivate() {
  active = false; restored = false; want++;
  quiet(false);
  document.body.classList.remove("idf-fold");
  for (const id of LAYERS.slice().reverse()) if (map.getLayer(id)) map.removeLayer(id);
  for (const s of ["x-idf", "x-idf-c"]) if (map.getSource(s)) map.removeSource(s);
}

// ---------- the marks ----------
const person = (g, x, y, k) => { g.beginPath(); g.arc(x, y - 3.4 * k, 2.5 * k, 0, 7); g.fill(); g.beginPath(); g.moveTo(x - 4.4 * k, y + 5 * k); g.quadraticCurveTo(x - 4.4 * k, y, x, y); g.quadraticCurveTo(x + 4.4 * k, y, x + 4.4 * k, y + 5 * k); g.closePath(); g.fill(); };
const poly = (...p) => (g) => { p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); };
const disc = (r) => (g) => g.arc(16, 16, r, 0, Math.PI * 2);
const square = (g) => g.rect(6.5, 6.5, 19, 19);
const half = (g) => { g.moveTo(16, 6); g.lineTo(26, 6); g.lineTo(26, 26); g.lineTo(16, 26); g.closePath(); };
const TANK = (g) => { g.moveTo(0.5, 8.5); g.lineTo(12, 8.5); g.lineTo(13, 5.5); g.lineTo(22, 5.5); g.lineTo(24, 11.5); g.lineTo(29, 11.5); g.lineTo(31, 16.5); g.quadraticCurveTo(31.5, 25.5, 25, 25.5); g.lineTo(7, 25.5); g.quadraticCurveTo(0.5, 25.5, 1.5, 16.5); g.lineTo(4.5, 11.5); g.lineTo(11, 11.5); g.lineTo(11, 11); g.lineTo(0.5, 11); g.closePath(); };
const HELI = (g) => { g.rect(3, 6, 22, 2.4); g.rect(12.8, 7, 2.4, 5); g.moveTo(5, 17); g.quadraticCurveTo(6, 11, 14, 11); g.lineTo(18, 11); g.lineTo(20, 14); g.lineTo(28, 14); g.lineTo(29, 10); g.lineTo(31, 10); g.lineTo(30.5, 17); g.lineTo(20, 18.5); g.quadraticCurveTo(18, 22, 13, 22); g.lineTo(9, 22); g.quadraticCurveTo(5, 21, 5, 17); g.closePath(); };
const MARK = {
  // [outline, fill, what is drawn on it]
  r: [poly([16, 2.5], [29.5, 16], [16, 29.5], [2.5, 16]), RED, (g) => { g.fillStyle = WHITE; person(g, 16, 15.5, 1.15); }],
  g: [square, BLUE, (g) => { g.fillStyle = WHITE; person(g, 16, 15.5, 1.3); }],
  w: [disc(11.5), AMBER, (g) => { g.fillStyle = INK; person(g, 16, 15.5, 1.3); }],
  t: [TANK, BLUE, (g) => { g.fillStyle = WHITE; g.fillRect(4, 15.6, 24.5, 1.5); g.fillRect(12, 11, 11, 1.1); for (const x of [6.8, 12.9, 19, 25.1]) { g.beginPath(); g.arc(x, 21.3, 2.1, 0, 7); g.fill(); } }],
  h: [HELI, BLUE, (g) => { g.fillStyle = WHITE; g.beginPath(); g.arc(9.5, 15.5, 1.7, 0, 7); g.fill(); }],
  br: [disc(11), WHITE, (g) => { g.strokeStyle = RED; g.lineWidth = 3; g.beginPath(); g.arc(16, 16, 9.5, 0, 7); g.stroke(); g.fillStyle = RED; g.beginPath(); poly([16, 9.5], [21.5, 16], [17.8, 16], [17.8, 22], [14.2, 22], [14.2, 16], [10.5, 16])(g); g.fill(); }],
  "e-k": [disc(10), RED], "e-t": [square, AMBER],
  "e-b": [(g) => { g.moveTo(16, 26); g.arc(16, 16, 10, Math.PI / 2, Math.PI * 1.5); g.lineTo(26, 6); g.lineTo(26, 26); g.closePath(); }, RED, (g) => { g.fillStyle = AMBER; g.beginPath(); half(g); g.fill(); g.strokeStyle = WHITE; g.lineWidth = 1.6; g.beginPath(); g.moveTo(16, 6); g.lineTo(16, 26); g.stroke(); }],
};
const R2 = 3;   // canvas pixels a css pixel
function paintMark(k) {
  const cv = document.createElement("canvas"), [out, fill, on] = MARK[k];
  cv.width = cv.height = 32 * R2;
  const g = cv.getContext("2d");
  g.scale(R2, R2); g.lineJoin = "round";
  g.beginPath(); out(g);
  g.strokeStyle = INK; g.lineWidth = 5.4; g.stroke(); g.strokeStyle = WHITE; g.lineWidth = 3.2; g.stroke();
  g.fillStyle = fill; g.fill();
  if (on) on(g);
  return cv;
}
const urls = {};
const pic = (k) => `<img class="idf-i" alt="" src="${(urls[k] ||= paintMark(k).toDataURL())}">`;
// the area: thin slanted lines, so what is drawn over it and the houses under it stay readable
function hatch() {
  const n = 32, cv = document.createElement("canvas"), g = cv.getContext("2d");
  cv.width = cv.height = n; g.fillStyle = "rgba(179,21,26,.12)"; g.fillRect(0, 0, n, n);
  g.strokeStyle = "rgba(190,24,30,.5)"; g.lineWidth = 2.4;
  for (const d of [-n, 0, n]) { g.beginPath(); g.moveTo(d - 3, n + 3); g.lineTo(d + n + 3, -3); g.stroke(); }
  return cv;
}
function images() {
  const add = (id, cv) => { if (!map.hasImage(id)) { const c = cv(); map.addImage(id, c.getContext("2d").getImageData(0, 0, c.width, c.height), { pixelRatio: id === "idf-hatch" ? 2 : R2 }); } };
  for (const k of Object.keys(MARK)) add(`idf-${k}`, () => paintMark(k));
  add("idf-hatch", hatch);
}

// ---------- the map ----------
const LAYERS = ["x-idf-dim", "x-idf-af", "x-idf-ac", "x-idf-al", "x-idf-fc", "x-idf-fence", "x-idf-rc", "x-idf-rt", "x-idf-uc", "x-idf-un", "x-idf-sq", "x-idf-fg", "x-idf-ev", "x-idf-sec", "x-idf-sel", "x-idf-br", "x-idf-lb"];
const is = (w) => ["==", ["get", "w"], w];
function addLayers() {
  if (map.getSource("x-idf")) return;
  images();
  const fc = { type: "FeatureCollection", features: [] };
  map.addSource("x-idf", { type: "geojson", data: fc, attribution: "תחקיר הקרב: צה\"ל" });
  const add = (id, type, w, paint, layout = {}) => map.addLayer({ id, type, source: "x-idf", filter: is(w), paint, layout });
  // the ground outside the fence a little quieter, so the marks read on a photo as well as on a map
  add("x-idf-dim", "fill", "dim", { "fill-color": "#fff", "fill-opacity": 0.3 });
  add("x-idf-af", "fill", "area", { "fill-pattern": "idf-hatch" });
  // a pale line under each line, or they vanish on the photo
  add("x-idf-ac", "line", "area", { "line-color": WHITE, "line-width": 4, "line-opacity": 0.75 });
  add("x-idf-al", "line", "area", { "line-color": BROWN, "line-width": 2.5, "line-dasharray": [2, 1.6] });
  add("x-idf-fc", "line", "fence", { "line-color": WHITE, "line-width": 5, "line-opacity": 0.85 });
  add("x-idf-fence", "line", "fence", { "line-color": INK, "line-width": 2, "line-opacity": 0.75 });
  add("x-idf-rc", "line", "route", { "line-color": WHITE, "line-width": 6, "line-opacity": 0.85 });
  add("x-idf-rt", "line", "route", { "line-color": "#A61E1E", "line-width": 3.5, "line-dasharray": [2.2, 1.2] });
  add("x-idf-uc", "line", "un", { "line-color": WHITE, "line-width": 5, "line-opacity": 0.8 });
  add("x-idf-un", "line", "un", { "line-color": ["get", "c"], "line-width": 2.5, "line-dasharray": [3, 2] });
  add("x-idf-sq", "line", "sq", { "line-color": INK, "line-width": 2.5 });
  const icon = (size, more = {}) => ({ "icon-image": ["get", "img"], "icon-size": ["interpolate", ["linear"], ["zoom"], ...size], "icon-allow-overlap": true, "icon-ignore-placement": true, ...more });
  add("x-idf-fg", "symbol", "fig", {}, icon([13, 0.4, 14.5, 0.6, 16, 0.9, 18, 1.15]));
  // up close about as large on the ground as the dots of the IDF's own map (20 m across)
  add("x-idf-ev", "symbol", "ev", {}, icon([13, 0.28, 14.5, 0.48, 16, 0.64, 17, 0.95, 19, 2.6]));
  add("x-idf-sec", "circle", "sel", { "circle-color": "rgba(0,0,0,0)", "circle-radius": ["interpolate", ["exponential", 2], ["zoom"], 13, 9, 17, 18, 19, 43], "circle-stroke-color": WHITE, "circle-stroke-width": 7 });
  add("x-idf-sel", "circle", "sel", { "circle-color": "rgba(0,0,0,0)", "circle-radius": ["interpolate", ["exponential", 2], ["zoom"], 13, 11, 17, 20, 19, 45], "circle-stroke-color": INK, "circle-stroke-width": 3 });
  // the arrow points into the community
  add("x-idf-br", "symbol", "br", {}, icon([13, 0.7, 16, 1.05], { "icon-rotate": ["get", "a"], "icon-rotation-alignment": "map" }));
  add("x-idf-lb", "symbol", "lb", { "text-color": INK, "text-halo-color": "rgba(255,255,255,.95)", "text-halo-width": 2 },
    { "text-field": ["get", "n"], "text-font": FONT, "text-size": 15, "text-anchor": ["coalesce", ["get", "an"], "top"], "text-offset": ["case", ["has", "an"], ["literal", [0, 0]], ["literal", [0, 1.1]]], "text-max-width": 12, "text-allow-overlap": true, "text-ignore-placement": true });
}
const F = (type, coordinates, w, p = {}) => ({ type: "Feature", geometry: { type, coordinates }, properties: { w, ...p } });
const mid = (r) => { const n = r.length - 1; return [r.slice(0, n).reduce((s, p) => s + p[0], 0) / n, r.slice(0, n).reduce((s, p) => s + p[1], 0) / n]; };

const heading = (a, b) => Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) * 180 / Math.PI;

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
      for (const [t, p] of data.breach) { fs.push(F("Point", p, "br", { img: "idf-br", a: heading(p, [(w + e) / 2, (s + n) / 2]) })); fs.push(F("Point", p, "lb", { n: t })); }
    }
    if (st.dash) { for (const l of data.dashed) fs.push(F("LineString", l, "un", { c: "#374151" })); fs.push(F("LineString", data.blue, "un", { c: "#1D4E89" })); }
    if (st.label) fs.push(F("Point", st.label[1], "lb", { n: st.label[0], an: "bottom-right" }));
    if (figs) for (const k of Object.keys(st.fig)) for (const p of st.fig[k]) fs.push(F("Point", p, "fig", { img: `idf-${k}` }));
  } else {
    fs.push(F("Polygon", [E.area], "area"));
    for (const l of E.route) fs.push(F("LineString", l, "route"));
    for (const k of ["k", "b", "t"]) if (!off.has(k)) E[k].forEach((p, i) => fs.push(F("Point", p, "ev", { img: `idf-e-${k}`, k, i })));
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
  const p = pad(50);
  if (typeof p === "object") p.left += 42;   // the map buttons stand on that side
  map.fitBounds([[w, s], [e, n]], { padding: p, pitch: 0, bearing: 0, duration: RM.matches ? 0 : 900 });
}

// ---------- the panel ----------
function panel() {
  $("idf-whobox").hidden = list.length < 2;
  $("idf-who").innerHTML = list.map((c) => `<option value="${esc(c.id)}"${c.id === data.id ? " selected" : ""}>${esc(c.name)}</option>`).join("");
  $("idf-title").textContent = data.title;
  $("idf-src").innerHTML = `המקור: צה"ל, ${esc(data.pub)}. זו גרסת הצבא. ${link(data.page, "לתחקיר באתר צה\"ל")}`;
  $("idf-lead").textContent = data.lead;
  $("idf-ename").textContent = data.events.name;
  // one numbering only, the steps'. The debrief's phases are headings in words over the steps that begin in them.
  let ph = -1;
  $("idf-list").innerHTML = data.steps.map((st, i) => {
    let head = "";
    if (st.ph !== ph) { ph = st.ph; const p = data.phases[ph - 1]; head = `<li class="idf-phh">${p ? `<b>שלב ${ORD[ph]} בתחקיר</b> <span>(${esc(p.when)})</span><br>${esc(p.t)}` : "<b>אחרי ששת השלבים</b>"}</li>`; }
    const [a, z] = st.when.split(" עד ");
    return `${head}<li><button type="button" data-i="${i}"><span class="idf-ln">${i + 1}</span><span class="idf-lt">${esc(a)}${z ? `<small>עד ${esc(z)}</small>` : ""}</span><span>${esc(st.h)}</span></button></li>`;
  }).join("");
  $("idf-trk").innerHTML = data.steps.map((st, i) => `<i${i && st.ph !== data.steps[i - 1].ph ? ' class="gap"' : ""}></i>`).join("");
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
    $("idf-now").textContent = st.when; $("idf-day").textContent = st.day;
    $("idf-n").textContent = `צעד ${si + 1} מתוך ${data.steps.length}`;
    $("idf-hd").textContent = st.h;
    $("idf-back").disabled = !si; $("idf-fwd").disabled = si === data.steps.length - 1;
    document.querySelectorAll("#idf-trk i").forEach((b, i) => { b.classList.toggle("past", i < si); b.classList.toggle("on", i === si); });
    document.querySelectorAll("#idf-list button").forEach((b, i) => { b.classList.toggle("on", i === si); if (i === si) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current"); });
    const p = (t, x) => (x ? `<p class="fine"><b>${t}</b> ${esc(x)}</p>` : ""), ph = data.phases[st.ph - 1];
    const vid = (at, t) => (at != null ? `<p class="fine">${link(`${data.video}&t=${at}s`, t)}</p>` : "");
    // ranges that began earlier and are not over yet
    const still = data.steps.slice(0, si).flatMap((q) => [q, ...(q.also ? [q.also] : [])]).filter((q) => q.z > st.t).map((q) => `${q.h} (${q.when})`);
    $("idf-card").innerHTML = `<p>${esc(st.x)}</p>${st.more ? `<p>${esc(st.more)}</p>` : ""}`
      + (st.also ? `<p><b>${esc(st.also.when)}, ${esc(st.also.h)}.</b> ${esc(st.also.x)}</p>` : "")
      + (still.length ? `<p class="idf-still"><b>נמשך באותן שעות:</b> ${still.map(esc).join(" · ")}</p>` : "")
      + `<p class="idf-map"><b>מה רואים במפה:</b> ${esc(st.map)}${!figs && Object.keys(st.fig).length ? " (סימוני הכוחות והמחבלים כבויים עכשיו.)" : ""}</p>`
      + p("השלב בתחקיר:", ph ? `${ORD[st.ph]}, ${ph.t} (${ph.when})` : "") + p("דיוק השעה:", TIME[st.tk] + ".") + p("דיוק המקום:", st.pl) + p("הבדל בין המקורות:", st.df)
      + vid(st.at, "הרגע הזה בסרטון של צה\"ל") + (st.also ? vid(st.also.at, `${st.also.h}, בסרטון של צה"ל`) : "");
    const ks = figs ? Object.keys(FIG).filter((k) => st.fig[k]) : [];
    $("idf-key").innerHTML = ks.map((k) => `<span>${pic(k)}${FIG[k]}</span>`).join("") + (ks.length ? `<span class="idf-ill">אילוסטרציה מהסרטון, לא מיקום מדויק ולא מספר</span>` : "");
    $("idf-leg").innerHTML = (st.area ? sw("area", `שטח שבו סומנו מחבלים, ${DRAWN}`) : "") + (st.route ? sw("route", `נתיב החדירה, ${DRAWN}`) + `<span>${pic("br")}נקודת חדירה שהתחקיר מציין</span>` : "")
      + (st.dash ? sw("un", "קווים שמופיעים בסרטון בלי הסבר") : "") + sw("fence", `גדר הקיבוץ, ${DRAWN}`);
    $("idf-figs").checked = figs;
    $("idf-figl").hidden = !Object.keys(st.fig).length;
  } else {
    const E = data.events;
    $("idf-kinds").innerHTML = Object.keys(KIND).map((k) => `<button type="button" data-k="${k}" class="${off.has(k) ? "" : "on"}" aria-pressed="${!off.has(k)}">${pic(`e-${k}`)}${KIND[k]} <span class="n">${E[k].length}</span></button>`).join("");
    document.querySelectorAll("#idf-goto button").forEach((b) => b.classList.toggle("on", b.dataset.p === pick));
    const c = $("idf-ecard");
    c.hidden = !pick;
    if (Array.isArray(pick)) c.innerHTML = `<b class="idf-h">${pic(`e-${pick[0]}`)}${KIND[pick[0]]}</b><p>כך סומן המקום במפת מוקדי האירועים של צה"ל.</p><p class="fine">התחקיר לא מציין מה קרה בכל סימון, למי ובאיזו שעה.</p>`;
    else if (pick) c.innerHTML = `<b class="idf-h">${esc(E[pick].h || E[pick].n)}</b>${E[pick].x.map((x) => `<p>${esc(x)}</p>`).join("")}${E[pick].note ? `<p class="fine">${esc(E[pick].note)}</p>` : ""}<p class="fine">${link(data.page, "הנוסח המלא באתר צה\"ל")}</p>`;
  }
}
const sw = (k, t) => `<span><i class="idf-s idf-s-${k}"></i>${t}</span>`;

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
  if (phone.matches && document.body.classList.contains("idf-fold")) unfold();
  draw(); touch();
  const at = Array.isArray(p) ? data.events[p[0]][p[1]] : mid(data.events[p].g);
  // a named place is flown to; on phones the open panel may cover the mark tapped, so it comes to the free part
  if (fly || phone.matches) map.easeTo({ center: at, zoom: fly ? Math.max(map.getZoom(), 17) : map.getZoom(), padding: { top: 0, bottom: 0, left: 0, right: 0 }, offset: offset(), duration: RM.matches ? 0 : 900 });
  requestAnimationFrame(() => $("idf-ecard").querySelector(".idf-h").scrollIntoView({ block: phone.matches ? "start" : "nearest" }));
}
// the middle of the part of the map the panel leaves free (phones)
function offset() {
  const p = pad(0);
  return typeof p === "number" ? [0, 0] : [(p.left - p.right) / 2, (p.top - p.bottom) / 2];
}
// phones: the panel folds to the bar of the tab shown
function unfold() {
  if (!phone.matches || !foldSheet) return;
  document.body.classList.remove("idf-fold");
  foldSheet(false);
}
// `then`: fit the map once the panel has its size
function fold(keep, then) {
  if (!phone.matches || !foldSheet) { if (then) fit(); return; }
  if (keep && !document.body.classList.contains("idf-fold")) return;   // open by the reader: stays open
  document.body.classList.add("idf-fold");
  foldSheet(true);
  requestAnimationFrame(() => {
    const sh = $("sheet"), b = document.querySelector(tab === "s" ? "#idf-steps .o7-bar" : "#idf-events .o7-bar");
    sh.style.setProperty("--idf-bh", `${b.offsetHeight}px`);
    sh.scrollTop += b.getBoundingClientRect().top - sh.getBoundingClientRect().top - 26;
    if (then) requestAnimationFrame(fit);
  });
}

export function onClick(e) {
  if (!data || tab !== "e" || !map.getLayer("x-idf-ev")) return;
  const { x, y } = e.point, r = phone.matches ? 12 : 5;
  const f = map.queryRenderedFeatures([[x - r, y - r], [x + r, y + r]], { layers: ["x-idf-ev"] });
  // the nearest mark, since the dots of one house and the next overlap
  const best = f.map((q) => { const p = map.project(q.geometry.coordinates); return [Math.hypot(p.x - x, p.y - y), q.properties]; }).sort((a, b) => a[0] - b[0])[0];
  if (best) { choose([best[1].k, best[1].i]); return; }
  for (const k of ["house", "clinic"]) {
    const ps = data.events[k].g.map((p) => map.project(p));
    if (x > Math.min(...ps.map((p) => p.x)) - r && x < Math.max(...ps.map((p) => p.x)) + r && y > Math.min(...ps.map((p) => p.y)) - r && y < Math.max(...ps.map((p) => p.y)) + r) { choose(k); return; }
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
  const i = data.steps.findIndex((s) => s.id === String(o.s || "") || s.old?.includes(String(o.s)));
  if (i >= 0) si = i;
  const p = String(o.p || ""), m = p.match(/^([ktb])(\d+)$/);
  if (p === "house" || p === "clinic") pick = p;
  else if (m && data.events[m[1]][+m[2]]) pick = [m[1], +m[2]];
  draw();
  fold(false, !ctx.camera);
}
