// "קרבות בלימה" (mode "p53", tools list group "מלחמה וזיכרון"): the story of פלוגה א', reserve battalion 53
// (brigade 188), on 7 to 9 October 2023, from the company's own debrief (Guy Zomer). Each tank and its crew,
// their movements and engagements in time order: a tour stop by stop with the debrief's own words in every
// card, and a timeline by hour and minute with play. Search by person, tank or place; filters by tank.
// Data: static/data/pluga-53.json, written by hand from the debrief, every item citing its section. People are
// tokens ({id}) in the texts, so one switch ("names" in the data) shows names or only roles. Never in an
// embed, in no profile. Nothing is sent anywhere.
import { $ } from "./util.js";
import { touch } from "./state.js";

const FONT = ["Noto Sans Regular"];
const PSRC = "x-p53-path", ESRC = "x-p53-ev", TSRC = "x-p53-tk", CSRC = "x-p53-cur";
const LAYERS = ["x-p53-lbl", "x-p53-tkn", "x-p53-tkc", "x-p53-ring", "x-p53-evc", "x-p53-path"];
const DWELL = { 1: 14000, 2: 9000, 3: 5000 };      // ms a stop in the tour
const SPEEDS = { 1: 5, 2: 15, 3: 60 };             // minutes of the day a second in the timeline
const DAYS = { 7: "שבת, 7 באוקטובר", 8: "ראשון, 8 באוקטובר", 9: "שני, 9 באוקטובר" };
const DAYS_SHORT = { 7: "7.10", 8: "8.10", 9: "9.10" };

let map, pad = (x) => x, active = false, data = null, loading = null;
let ev = [], tanks = {}, tab = "s", picked = new Set(), si = -1, t = 0, t0 = 0, t1 = 0;
let playing = false, timer = 0, raf = 0, last = 0, tspeed = 2, speed = 2, wantStop = null, wantT = null, cardId = null;
let NAMES = true;
let legs = {};          // "<place>><place>": the road between them, an assumption (the debrief names places only)

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fold = (s) => String(s || "").replace(/[֑-ׇ"'׳״()\-.,]/g, "").replace(/\s+/g, " ").trim();
const mins = (e) => (e.d - 7) * 1440 + (+e.t.slice(0, 2)) * 60 + (+e.t.slice(3, 5));
const hm = (k) => { const m = ((k % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const dayOfK = (k) => 7 + Math.floor(k / 1440);

// a person by id: the name (with ז"ל where the debrief has it), or only the role when names are off
function who(id) {
  const p = data.people[id];
  if (!p) return id;
  return NAMES ? p.n + (p.z ? ` ${p.z}` : "") : p.r;
}
const fill = (s) => String(s || "").replace(/\{(\w+)\}/g, (_, id) => who(id));
const fillHtml = (s) => esc(fill(s));
const tankName = (k) => `צ' ${tanks[k].label || k}`;

function load() {
  if (!loading) loading = Promise.all([
    fetch("/static/data/pluga-53.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }),
    // road routes between a tank's places (pipeline/32_p53_legs.py); straight lines without them
    fetch("/static/data/pluga-53-legs.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
  ]).then(([d, lg]) => {
    data = d; legs = lg;
    NAMES = d.names !== false;
    for (const x of d.tanks) tanks[x.id] = x;
    ev = d.events.map((e) => ({ ...e, k: mins(e), ll: e.place ? d.places[e.place].p : null })).sort((a, b) => a.k - b.k);
    t0 = Math.floor(ev[0].k / 60) * 60; t1 = Math.ceil(ev[ev.length - 1].k / 60) * 60;
    t = t0;
    return d;
  });
  return loading;
}

export function init(m, o = {}) {
  map = m;
  if (o.pad) pad = o.pad;
  $("p53-tab").onclick = (e) => { const b = e.target.closest("button[data-tab]"); if (b) setTab(b.dataset.tab); };
  $("p53-tk").onclick = (e) => {
    const b = e.target.closest("button[data-k]"); if (!b) return;
    const k = b.dataset.k;
    if (!k || (picked.has(k) && picked.size === 1)) picked.clear();
    else if (!picked.size) picked = new Set([k]);
    else if (picked.has(k)) picked.delete(k); else picked.add(k);
    filtersChanged();
  };
  $("p53-tplay").onclick = () => (playing ? stop() : tourPlay());
  $("p53-tback").onclick = () => { stop(); goStop(si - 1); };
  $("p53-tfwd").onclick = () => { stop(); goStop(si + 1); };
  $("p53-ts").oninput = (e) => { stop(); goStop(+e.target.value); };
  $("p53-tsp").onclick = (e) => { const b = e.target.closest("button[data-tsp]"); if (b) { tspeed = +b.dataset.tsp; marks(); touch(); } };
  $("p53-play").onclick = () => (playing ? stop() : timePlay());
  $("p53-back").onclick = () => { stop(); seek(t - 30); };
  $("p53-fwd").onclick = () => { stop(); seek(t + 30); };
  $("p53-t").oninput = (e) => { stop(); seek(+e.target.value); };
  $("p53-sp").onclick = (e) => { const b = e.target.closest("button[data-sp]"); if (b) { speed = +b.dataset.sp; marks(); touch(); } };
  $("p53-days").onclick = (e) => { const b = e.target.closest("button[data-day]"); if (b) { stop(); seek((+b.dataset.day - 7) * 1440 + 360); } };
  $("p53-about-go").onclick = () => { const d = $("p53-about"); d.open = true; d.scrollIntoView({ block: "start", behavior: "smooth" }); };
  $("p53-q").oninput = () => results();
  $("p53-q").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); $("p53-res").querySelector("button")?.click(); } };
  $("p53-res").onclick = (e) => {
    const b = e.target.closest("button[data-r]"); if (!b) return;
    const [kind, id] = b.dataset.r.split(":");
    if (kind === "t") { picked = new Set([id]); filtersChanged(); }
    else if (kind === "e") showEvent(id, true);
    $("p53-q").value = ""; results();
  };
  $("p53-list").onclick = (e) => { const b = e.target.closest("button[data-e]"); if (b) showEvent(b.dataset.e, true); };
  $("p53-card").onclick = (e) => { const b = e.target.closest("button[data-k]"); if (b) { picked = new Set([b.dataset.k]); filtersChanged(); } };
  map.on("movestart", (e) => { if (active && playing && tab === "s" && e.originalEvent) { stop(); status("הסיור הושהה כי הזזתם את המפה."); } });
}

export async function activate() {
  active = true;
  status("טוען...");
  try { await load(); } catch { status("לא הצלחנו לטעון את הנתונים. נסו שוב מאוחר יותר."); return; }
  if (!active) return;
  status("");
  chips(); about(); addLayers();
  $("p53-t").min = t0; $("p53-t").max = t1; $("p53-t").step = 5;
  axis();
  setTab(tab, true);
  if (wantStop != null) { const i = wantStop; wantStop = null; goStop(Math.min(i, stopList().length - 1), { quick: true }); }
  else if (tab === "s" && si < 0) overview();
  if (wantT != null && tab === "t") { const k = wantT; wantT = null; seek(k); }
}
export function deactivate() {
  active = false;
  stop();
  for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of [PSRC, ESRC, TSRC, CSRC]) if (map.getSource(id)) map.removeSource(id);
}
const status = (s) => { $("p53-st").textContent = s; };

// ---------- panel ----------
function chips() {
  const n = (k) => ev.filter((e) => e.tanks.includes(k)).length;
  $("p53-tk").innerHTML = `<button type="button" data-k="">כל הטנקים</button>` +
    data.tanks.map((x) => `<button type="button" data-k="${esc(x.id)}" title="${esc(x.role)}"><i class="p53-sw" style="background:${x.c}"></i>${esc(tankName(x.id))} <span class="n">${n(x.id)}</span></button>`).join("");
  marks();
}
function marks() {
  for (const b of $("p53-tk").querySelectorAll("button")) {
    const k = b.dataset.k, on = k ? picked.has(k) : !picked.size;
    b.classList.toggle("on", on); b.setAttribute("aria-pressed", on);
  }
  for (const b of $("p53-tsp").querySelectorAll("button")) b.classList.toggle("on", +b.dataset.tsp === tspeed);
  for (const b of $("p53-sp").querySelectorAll("button")) b.classList.toggle("on", +b.dataset.sp === speed);
  for (const b of $("p53-tab").querySelectorAll("button")) { const on = b.dataset.tab === tab; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); }
  $("p53-tplay").textContent = playing && tab === "s" ? "השהיה" : (si < 0 ? "הפעלת הסיור" : "המשך");
  $("p53-play").textContent = playing && tab === "t" ? "השהיה" : "הפעלה";
  $("p53-tplay").setAttribute("aria-pressed", playing && tab === "s");
  $("p53-play").setAttribute("aria-pressed", playing && tab === "t");
  crew();
}
// the picked tanks' crews, as the debrief's table names them
function crew() {
  const box = $("p53-crew");
  if (!picked.size) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = [...picked].map((k) => {
    const x = tanks[k];
    const rows = x.crew.map(([role, ...ids]) => `<tr><th>${esc(role)}</th><td>${ids.map((id) => esc(who(id))).join(" ← ")}</td></tr>`).join("");
    return `<div class="p53-tank"><div class="p53-th"><b class="p53-num" style="background:${x.c}">${esc(x.label || x.id)}</b><span>${esc(x.role)}</span></div>
      <table class="p53-crewt">${rows}</table>
      <p class="fine">אזורי הלחימה: ${esc(x.areas)}${x.note ? `. ${esc(x.note)}` : ""}</p>
      <p class="fine p53-src">מתוך התחקיר: ${esc(data.sections[x.src])}</p></div>`;
  }).join("");
}
function about() {
  $("p53-sub").textContent = data.sub;
  $("p53-notes").textContent = data.notes;
  $("p53-names").textContent = NAMES ? "" : "השמות מוצגים כתפקידים בלבד.";
}
function setTab(x, quiet) {
  stop();
  tab = x === "t" ? "t" : "s";
  $("p53-tour").hidden = tab !== "s"; $("p53-time").hidden = tab !== "t";
  $("p53-card").hidden = true; cardId = null;
  if (tab === "t") { if (!t) t = t0; seek(t); }
  else { $("p53-ts").max = Math.max(0, stopList().length - 1); drawTour(); }
  marks();
  if (!quiet) touch();
}
function filtersChanged() {
  stop();
  marks();
  if (tab === "s") {
    const L = stopList();
    $("p53-ts").max = Math.max(0, L.length - 1);
    si = -1; $("p53-card").hidden = true; drawTour(); overview();
  } else { axis(); seek(t); }
  touch();
}

// search: people (the events that name them), tanks, places
function results() {
  const q = fold($("p53-q").value), box = $("p53-res");
  if (q.length < 2) { box.innerHTML = ""; return; }
  const out = [];
  for (const x of data.tanks) {
    const crewNames = x.crew.flatMap(([, ...ids]) => ids.map(who)).join(" ");
    if (fold(`${tankName(x.id)} ${x.id} ${x.role} ${crewNames}`).includes(q)) out.push(`<button type="button" class="linkbtn" data-r="t:${esc(x.id)}"><i class="p53-sw" style="background:${x.c}"></i>${esc(tankName(x.id))}: ${esc(x.role)}</button>`);
  }
  const people = Object.keys(data.people).filter((id) => fold(who(id)).includes(q));
  const hits = ev.filter((e) => people.some((id) => (e.x + (e.h || "") + (e.crew || "")).includes(`{${id}}`))
    || (e.place && fold(data.places[e.place].n).includes(q)) || fold(fill(e.h)).includes(q));
  for (const e of hits.slice(0, 25)) out.push(`<button type="button" class="linkbtn" data-r="e:${esc(e.id)}"><span class="fine">${esc(DAYS_SHORT[e.d])} ${esc(timeTxt(e))}</span> ${esc(fill(e.h))}${e.place ? `<span class="fine">, ${esc(data.places[e.place].n)}</span>` : ""}</button>`);
  box.innerHTML = out.length ? `<ul class="p53-res">${out.map((x) => `<li>${x}</li>`).join("")}</ul>` + (hits.length > 25 ? `<p class="fine">ועוד ${hits.length - 25}. דייקו את החיפוש.</p>` : "") : `<p class="fine">לא נמצא בתחקיר.</p>`;
}

// ---------- events and cards ----------
const visible = (e) => !picked.size || e.tanks.some((k) => picked.has(k)) || (!e.tanks.length && picked.size === 0);
const stopList = () => ev.filter((e) => (picked.size ? e.tanks.some((k) => picked.has(k)) : true));
function timeTxt(e) {
  return (e.est ? "בערך " : e.tq ? "בסביבות " : "") + e.t;
}
function cardHtml(e) {
  const pl = e.place ? data.places[e.place] : null;
  const tk = e.tanks.map((k) => `<button type="button" class="p53-chip" data-k="${esc(k)}" style="--c:${tanks[k].c}">${esc(tankName(k))}</button>`).join("");
  const src = e.src.map((s) => data.sections[s]).join(", ") + (e.who && e.who.length ? `, מדברי ${e.who.map(who).join(", ")}` : "");
  return `<div class="p53-when"><b>${esc(DAYS[e.d])}, ${esc(timeTxt(e))}</b>${e.est ? `<span class="fine"> (הערכה גסה בלבד: התחקיר אומר "${esc(e.tt || "")}")</span>` : e.tq ? `<span class="fine"> (שעה משוערת)</span>` : ""}</div>
    <h4 class="p53-h">${fillHtml(e.h)}</h4>
    ${tk ? `<div class="p53-tks">${tk}</div>` : ""}
    ${pl ? `<p class="fine p53-pl">${esc(pl.n)}${pl.a ? " (מיקום משוער)" : ""}</p>` : `<p class="fine p53-pl">בלי מקום במפה</p>`}
    ${e.crew ? `<p class="fine">הצוות כעת: ${fillHtml(e.crew)}</p>` : ""}
    <p class="p53-x">${fillHtml(e.x)}</p>
    <p class="fine p53-src">מתוך התחקיר: ${esc(src)}</p>`;
}
function showCard(e) {
  cardId = e.id;
  const c = $("p53-card");
  c.innerHTML = cardHtml(e);
  c.hidden = false;
  paintCurrent(e);
}
function showEvent(id, move) {
  const e = ev.find((x) => x.id === id);
  if (!e) return;
  stop();
  if (tab === "s") {
    let L = stopList(), i = L.indexOf(e);
    if (i < 0) { picked.clear(); marks(); L = stopList(); i = L.indexOf(e); $("p53-ts").max = L.length - 1; }
    goStop(i, { quick: !move });
  } else { seek(e.k); showCard(e); if (move && e.ll) fly(e.ll, 13); }
  touch();
}

// ---------- the map ----------
const empty = () => ({ type: "FeatureCollection", features: [] });
// a tank seen from the side, in its tank's colour: tracks with road wheels, hull, turret
// and gun; "-on" (the tank of the event shown) is larger with a dark outline
function tankIcon(c, on) {
  const r = 2, w = on ? 58 : 46, h = on ? 34 : 27, k = w / 46;
  const cv = document.createElement("canvas");
  cv.width = w * r; cv.height = h * r;
  const g = cv.getContext("2d");
  g.scale(r * k, r * k);
  g.lineJoin = "round";
  const edge = on ? "#1B1B1B" : "#fff", lw = on ? 2.2 : 1.6;
  const shape = (f) => { g.beginPath(); f(); g.fillStyle = shape.fill; g.fill(); g.strokeStyle = edge; g.lineWidth = lw; g.stroke(); };
  // gun
  shape.fill = "#3a3a3a"; shape(() => g.rect(26, 6.2, 18, 2.6));
  // tracks
  shape.fill = "#2b2b2b"; shape(() => { g.moveTo(5, 16); g.lineTo(39, 16); g.arc(36.5, 20.5, 4.5, -Math.PI / 2, Math.PI / 2); g.lineTo(9.5, 25); g.arc(9.5, 20.5, 4.5, Math.PI / 2, Math.PI * 1.5); g.closePath(); });
  g.fillStyle = "#8a8a8a";
  for (const x of [11, 17.5, 24, 30.5, 36]) { g.beginPath(); g.arc(x, 21, 2.1, 0, Math.PI * 2); g.fill(); }
  // hull and turret
  shape.fill = c; shape(() => { g.moveTo(3, 16.5); g.lineTo(7, 11); g.lineTo(41, 11); g.lineTo(43, 16.5); g.closePath(); });
  shape.fill = c; shape(() => { g.moveTo(13, 11); g.lineTo(15.5, 4); g.lineTo(28, 4); g.lineTo(30.5, 11); g.closePath(); });
  const d = g.getImageData(0, 0, cv.width, cv.height);
  return { width: cv.width, height: cv.height, data: d.data };
}
function icons() {
  for (const x of data.tanks) for (const on of [false, true]) {
    const id = `p53-tank-${x.id}${on ? "-on" : ""}`;
    if (!map.hasImage(id)) map.addImage(id, tankIcon(x.c, on), { pixelRatio: 2 });
  }
}
function addLayers() {
  if (map.getSource(PSRC)) return;
  for (const id of [PSRC, ESRC, TSRC, CSRC]) map.addSource(id, { type: "geojson", data: empty(), attribution: "תחקיר פלוגה א', גדוד 53" });
  map.addLayer({ id: "x-p53-path", type: "line", source: PSRC, layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": ["get", "c"], "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.6, 13, 3.5], "line-opacity": 0.38 } });
  map.addLayer({ id: "x-p53-evc", type: "circle", source: ESRC,
    paint: { "circle-color": ["get", "c"], "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 3, 13, 5], "circle-opacity": ["case", ["get", "past"], 0.85, 0.25], "circle-stroke-color": "#fff", "circle-stroke-width": 1 } });
  map.addLayer({ id: "x-p53-ring", type: "circle", source: CSRC,
    paint: { "circle-color": "rgba(0,0,0,0)", "circle-radius": 26, "circle-stroke-color": "#1B1B1B", "circle-stroke-width": 2.5 } });
  icons();
  map.addLayer({ id: "x-p53-tkc", type: "symbol", source: TSRC,
    layout: { "icon-image": ["concat", "p53-tank-", ["get", "k"], ["case", ["get", "now"], "-on", ""]], "icon-size": ["interpolate", ["linear"], ["zoom"], 8, 0.8, 13, 1],
      "icon-offset": ["array", "number", 2, ["get", "io"]], "icon-allow-overlap": true, "icon-ignore-placement": true, "symbol-sort-key": ["case", ["get", "now"], 1, 0] } });
  map.addLayer({ id: "x-p53-tkn", type: "symbol", source: TSRC,
    layout: { "text-field": ["get", "n"], "text-font": FONT, "text-size": ["case", ["get", "now"], 12, 11], "text-anchor": "top", "text-offset": ["array", "number", 2, ["get", "to"]],
      "text-allow-overlap": true, "text-ignore-placement": true },
    paint: { "text-color": ["get", "c"], "text-halo-color": "#fff", "text-halo-width": 2 } });
  map.addLayer({ id: "x-p53-lbl", type: "symbol", source: CSRC,
    layout: { "text-field": ["get", "n"], "text-font": FONT, "text-size": 13, "text-anchor": "bottom", "text-offset": [0, -2.3], "text-allow-overlap": true, "text-ignore-placement": true, "text-max-width": 16 },
    paint: { "text-color": "#1B1B1B", "text-halo-color": "#fff", "text-halo-width": 2 } });
}
const showTanks = () => (picked.size ? [...picked] : data.tanks.map((x) => x.id));
// everything up to the moment k: each tank's path through its places, each tank where it last was
// the way between two places along roads and tracks, as an assumption; else straight
function road(a, b) {
  const f = legs[`${a}>${b}`]; if (f) return f;
  const r = legs[`${b}>${a}`]; if (r) return [...r].reverse();
  return [data.places[a].p, data.places[b].p];
}
function drawUpTo(k, cur) {
  icons();
  if (!map.getSource(PSRC)) return;
  const lines = [], tk = [], pts = [];
  const at = {};       // place -> tanks standing there, so marks on one spot sit side by side
  for (const id of showTanks()) {
    const mine = ev.filter((e) => e.ll && e.tanks.includes(id));
    const past = mine.filter((e) => e.k <= k);
    const coords = []; let prev = null;
    for (const e of past) {
      if (e.place === prev) continue;
      if (prev == null) coords.push(e.ll);
      else coords.push(...road(prev, e.place).slice(1));
      prev = e.place;
    }
    if (coords.length > 1) lines.push({ type: "Feature", geometry: { type: "LineString", coordinates: coords }, properties: { c: tanks[id].c } });
    for (const e of mine) pts.push({ type: "Feature", geometry: { type: "Point", coordinates: e.ll }, properties: { c: tanks[id].c, past: e.k <= k, id: e.id } });
    if (past.length) { const e = past[past.length - 1]; (at[e.place] ||= []).push([id, e]); }
  }
  for (const list of Object.values(at)) {
    list.forEach(([id, e], i) => {
      // side by side on screen, a tank's width apart (icon pixels; the label in ems of 11 px)
      const dx = (i - (list.length - 1) / 2) * 52;
      tk.push({ type: "Feature", geometry: { type: "Point", coordinates: e.ll },
        properties: { k: id, c: tanks[id].c, n: tanks[id].label || id, now: !!(cur && cur.tanks.includes(id)), io: [dx, 0], to: [dx / 11, 1.3] } });
    });
  }
  map.getSource(PSRC).setData({ type: "FeatureCollection", features: lines });
  map.getSource(ESRC).setData({ type: "FeatureCollection", features: pts });
  map.getSource(TSRC).setData({ type: "FeatureCollection", features: tk });
}
function paintCurrent(e) {
  if (!map.getSource(CSRC)) return;
  const f = e && e.ll ? [{ type: "Feature", geometry: { type: "Point", coordinates: e.ll }, properties: { n: `${data.places[e.place].n}\n${DAYS_SHORT[e.d]}, ${timeTxt(e)}` } }] : [];
  map.getSource(CSRC).setData({ type: "FeatureCollection", features: f });
}
function padding() {
  const p = pad(60);
  if (typeof p === "object") return p;
  const sh = document.getElementById("sheet"), c = map.getContainer().getBoundingClientRect();
  if (!sh || document.body.classList.contains("sheet-closed")) return p;
  const r = sh.getBoundingClientRect();
  if (!r.width || r.height < c.height * 0.5) return p;
  const right = r.left > c.left + c.width / 2 ? Math.max(p, c.right - r.left + 24) : p;
  const left = r.left <= c.left + c.width / 2 ? Math.max(p, r.right - c.left + 24) : p;
  return { top: p, bottom: p, left, right };
}
function fly(ll, zoom) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) map.jumpTo({ center: ll, zoom, padding: padding() });
  else map.flyTo({ center: ll, zoom, speed: 0.6, curve: 1.2, padding: padding(), essential: true });
}
function overview() {
  const pts = stopList().filter((e) => e.ll).map((e) => e.ll);
  if (!pts.length) return;
  const xs = pts.map((c) => c[0]), ys = pts.map((c) => c[1]);
  map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: padding(), maxZoom: 12, duration: 900 });
}

// ---------- the tour ----------
function drawTour() {
  const L = stopList(), e = L[si];
  $("p53-stop").textContent = e ? `${si + 1} מתוך ${L.length}: ${fill(e.h)}` : `${L.length} תחנות, לפי סדר הזמן בתחקיר`;
  $("p53-ts").value = Math.max(0, si);
  drawUpTo(e ? e.k : -1, e);
  if (!e) { paintCurrent(null); $("p53-card").hidden = true; }
  marks();
}
function goStop(i, o = {}) {
  const L = stopList();
  if (!L.length) return;
  si = Math.max(0, Math.min(L.length - 1, i));
  const e = L[si];
  drawTour();
  showCard(e);
  if (e.ll) {
    const prev = L[si - 1];
    const zoom = /^beeri|^kfar_aza|^sderot_p/.test(e.place) ? 14 : 12.5;
    if (o.quick || (prev && prev.place === e.place)) map.easeTo({ center: e.ll, zoom: Math.max(map.getZoom(), zoom - 0.5), padding: padding(), duration: 600 });
    else fly(e.ll, zoom);
  }
  touch();
}
function tourPlay() {
  if (playing) return;
  const L = stopList();
  if (si >= L.length - 1) si = -1;
  playing = true; marks(); status("");
  const next = () => {
    if (!playing) return;
    if (si >= stopList().length - 1) { stop(); status("סוף הסיור: 9 באוקטובר בלילה, הטנקים בצומת גבולות."); return; }
    goStop(si + 1);
    timer = setTimeout(next, DWELL[tspeed] + Math.min(6000, (stopList()[si].x || "").length * 12));
  };
  next();
}
function stop() {
  playing = false;
  clearTimeout(timer); cancelAnimationFrame(raf);
  if ($("p53-tplay")) marks();
}

// ---------- the timeline ----------
// the scale under the time slider: a mark per hour, longer every 6 hours with its time,
// the start of each day with its date, a short line in the tank's colour per event, and
// the stretch already passed shaded. Positions follow the slider's own direction (its
// start is on the right in Hebrew) and allow for half the thumb at each end.
const frac = (k) => (k - t0) / Math.max(1, t1 - t0);
const at = (k) => `calc(9px + (100% - 18px) * ${frac(k).toFixed(5)})`;
function axis() {
  const box = $("p53-ticks");
  if (!box || t1 <= t0) return;
  const out = [`<div class="p53-prog" id="p53-prog"></div>`];
  if (t0 % 1440) out.push(`<span class="p53-tick p53-tick-d p53-tick-0" style="inset-inline-start:${at(t0)}"><b>${esc(DAYS_SHORT[dayOfK(t0)] || "")}</b></span>`);
  for (let h = Math.ceil(t0 / 60) * 60; h <= t1; h += 60) {
    const m = ((h % 1440) + 1440) % 1440;
    if (m === 0) out.push(`<span class="p53-tick p53-tick-d" style="inset-inline-start:${at(h)}"><b>${esc(DAYS_SHORT[dayOfK(h)] || "")}</b></span>`);
    else if (m % 360 === 0) out.push(`<span class="p53-tick p53-tick-6" style="inset-inline-start:${at(h)}"><i>${hm(h).slice(0, 2)}</i></span>`);
    else out.push(`<span class="p53-tick" style="inset-inline-start:${at(h)}"></span>`);
  }
  for (const e of ev) if (visible(e)) {
    const c = e.tanks.length ? tanks[e.tanks[0]].c : "#6b6b6b";
    out.push(`<span class="p53-tick-e" style="inset-inline-start:${at(e.k)};background:${c}"></span>`);
  }
  box.innerHTML = out.join("");
  progress();
}
function progress() {
  const p = $("p53-prog");
  if (p) p.style.width = `calc(9px + (100% - 18px) * ${frac(t || t0).toFixed(5)})`;
}
function seek(k) {
  t = Math.max(t0, Math.min(t1, Math.round(k)));
  $("p53-t").value = t;
  progress();
  const d = dayOfK(t);
  $("p53-now").textContent = `${DAYS[d] || ""}, ${hm(t)}`;
  for (const b of $("p53-days").querySelectorAll("button")) b.classList.toggle("on", +b.dataset.day === d);
  const past = ev.filter((e) => e.k <= t && visible(e));
  const cur = past[past.length - 1];
  drawUpTo(t, cur);
  if (cur && cardId !== cur.id && !playing) { /* keep the card the viewer picked */ }
  list(past);
  if (playing && cur && cardId !== cur.id) { showCard(cur); if (cur.ll) map.easeTo({ center: cur.ll, padding: padding(), duration: 900 }); }
  if (!cur) paintCurrent(null);
  if (!playing) touch();
}
// the latest events up to the time shown, newest first
function list(past) {
  const L = past.slice(-6).reverse();
  $("p53-list").innerHTML = L.length ? `<ul class="p53-res">${L.map((e) => `<li><button type="button" class="linkbtn" data-e="${esc(e.id)}"><span class="fine">${esc(DAYS_SHORT[e.d])} ${esc(timeTxt(e))}</span> ${e.tanks.map((k) => `<i class="p53-sw" style="background:${tanks[k].c}"></i>`).join("")}${esc(fill(e.h))}</button></li>`).join("")}</ul>` : `<p class="fine">עוד לא קרה דבר בשעה הזו.</p>`;
  const n = past.length, all = ev.filter(visible).length;
  $("p53-n").textContent = `${n} מתוך ${all} אירועים עד השעה הזו`;
}
function timePlay() {
  if (playing) return;
  if (t >= t1) t = t0;
  playing = true; marks(); last = performance.now();
  const step = (now) => {
    if (!playing) return;
    const dt = Math.min(0.25, (now - last) / 1000); last = now;
    // quiet hours (no event within 2 hours ahead) pass four times as fast
    const next = ev.find((e) => e.k > t && visible(e));
    const fast = !next || next.k - t > 120 ? 4 : 1;
    seek(t + dt * SPEEDS[speed] * fast);
    if (t >= t1) { stop(); seek(t1); return; }
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}

// ---------- clicks and the link ----------
export function onClick(e) {
  if (!map.getLayer("x-p53-evc")) return;
  const f = map.queryRenderedFeatures([[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]], { layers: ["x-p53-evc"] });
  if (f.length) showEvent(f[0].properties.id, false);
}
export function getState() {
  const o = {};
  if (picked.size) o.f = [...picked].join("_");
  if (tab === "t") { o.md = "t"; if (data && t !== t0) o.t = Math.round(t); if (speed !== 2) o.sp = speed; }
  else { if (si >= 0) o.s = si; if (tspeed !== 2) o.tsp = tspeed; }
  return Object.keys(o).length ? o : null;
}
export async function setState(o) {
  try { await load(); } catch { return; }
  if (o.f != null) picked = new Set(String(o.f).split("_").filter((k) => tanks[k]));
  tab = o.md === "t" ? "t" : "s";
  if (o.sp && SPEEDS[o.sp]) speed = +o.sp;
  if (o.tsp && DWELL[o.tsp]) tspeed = +o.tsp;
  if (tab === "t" && o.t != null) { t = +o.t; wantT = +o.t; }
  if (tab === "s" && o.s != null) wantStop = Math.max(0, +o.s);
  if (active) { chips(); setTab(tab, true); if (wantStop != null) { const i = wantStop; wantStop = null; goStop(i, { quick: true }); } }
}
