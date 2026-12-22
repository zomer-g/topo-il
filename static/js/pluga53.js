// "קרבות בלימה" (mode "p53", tools list group "מלחמה וזיכרון"): the story of פלוגה א', reserve battalion 53
// (brigade 188), on 7 to 9 October 2023, from the company's own debrief (Guy Zomer). Each tank and its crew,
// their movements and engagements in time order: a tour by scenes (part of the day and area) with the
// debrief's own words in every card, and a timeline by hour and minute with play. One time bar serves both.
// Search by person, tank or place; filters by tank.
// Data: server/private/pluga-53.json, written by hand from the debrief, every item citing its section. People are
// tokens ({id}) in the texts, so one switch ("names" in the data) shows names or only roles. An event's
// `tanks` are whose story it is; `at` (default `tanks`) the tanks standing at its place; `ppl` crew members
// there without their tank; `st` a tank's state from then on (down, stuck, swap, ok). Tanks drive along
// server/private/pluga-53-legs.json (roads, an assumption) so they reach each place at the event's time.
// Never in an embed. Nothing is sent anywhere.
import { $ } from "./util.js";
import { touch } from "./state.js";

const FONT = ["Noto Sans Regular"];
const PSRC = "x-p53-path", ESRC = "x-p53-ev", TSRC = "x-p53-tk", CSRC = "x-p53-cur", MSRC = "x-p53-ppl";
const LAYERS = ["x-p53-lbl", "x-p53-pplt", "x-p53-ppli", "x-p53-tkn", "x-p53-tkc", "x-p53-ring", "x-p53-evc", "x-p53-path"];
const DWELL = { 1: 13000, 2: 8000, 3: 4500 };      // ms an event in the tour, after the camera has landed
const HOLD = { 1: 3500, 2: 2500, 3: 1500 };        // ms the timeline slows to a crawl on a new event while playing
const SPEEDS = { 1: 5, 2: 15, 3: 60 };             // minutes of the day a second in the timeline
const KMH = 20;                                    // a tank's assumed speed between two places
const DAYS = { 7: "שבת, 7 באוקטובר", 8: "ראשון, 8 באוקטובר", 9: "שני, 9 באוקטובר" };
const DAYS_SHORT = { 7: "7.10", 8: "8.10", 9: "9.10" };
const DAY_NAME = { 7: "שבת 7.10", 8: "ראשון 8.10", 9: "שני 9.10" };
const DAY_ABBR = { 7: "ש'", 8: "א'", 9: "ב'" };
const STATE = { down: "מושבת", stuck: "תקוע", swap: "הצוות עבר לטנק אחר", ok: "חוזר לנוע" };
// areas for the tour's scenes, by place id
const AREAS = [
  [/^beeri|^reim/, "בארי"], [/^kfar_aza|^sderot|^mefalsim/, "שדרות וכפר עזה"],
  [/^kissufim|^nir_oz|^nirim|^maon|^magen/, "כיסופים, ניר עוז ונירים"],
  [/^gvulot|^tzeelim|^urim/, "צאלים וצומת גבולות"], [/./, "ניר יצחק, סופה וחולית"],
];
const CLOSE = new Set(["בארי", "שדרות וכפר עזה"]);   // scenes inside a kibbutz or town: closer in
// sun in the Gaza envelope in early October: shaded on the time bar
const SUNSET = 17 * 60 + 55, SUNRISE = 6 * 60 + 20;

let map, pad = (x) => x, fold = null, active = false, data = null, loading = null;
let ev = [], tanks = {}, tab = "t", picked = new Set(), si = -1, t = 0, t0 = 0, t1 = 0, zoomDay = 0;
let playing = false, timer = 0, raf = 0, last = 0, tspeed = 2, speed = 2, wantStop = null, wantT = null, cardId = null;
let NAMES = true, run = 0, tok = 0, anim = 0, shownK = -1, lastIdx = -2, holdUntil = 0;
let legs = {};          // "<place>><place>": the road between them, an assumption (the debrief names places only)
let tracks = {};        // tank -> [{k, place, ll}] its places in time order (from `at`)
let routes = {};        // "<a>><b>" -> {c: coords, d: cumulative metres}
let tour = { L: [], S: [] };
const phone = matchMedia("(max-width: 760px)");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fold1 = (s) => String(s || "").replace(/[֑-ׇ"'׳״()\-.,]/g, "").replace(/\s+/g, " ").trim();
const mins = (e) => (e.d - 7) * 1440 + (+e.t.slice(0, 2)) * 60 + (+e.t.slice(3, 5));
const hm = (k) => { const m = ((Math.round(k) % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const dayOfK = (k) => 7 + Math.floor(k / 1440);
const sleep = (ms) => new Promise((r) => { timer = setTimeout(r, ms); });
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// a person by id: the name (with ז"ל where the debrief has it), or only the role when names are off
function who(id) {
  const p = data.people[id];
  if (!p) return id;
  return NAMES ? p.n + (p.z ? ` ${p.z}` : "") : p.r;
}
const fill = (s) => String(s || "").replace(/\{(\w+)\}/g, (_, id) => who(id));
const fillHtml = (s) => esc(fill(s));
const tankName = (k) => `צ' ${tanks[k].label || k}`;
const areaOf = (place) => (AREAS.find(([re]) => re.test(place)) || [0, ""])[1];

function load() {
  if (!loading) loading = Promise.all([
    // behind sign-in: only the people in P53_EMAILS get the data (app.py /p53, /api/p53/*)
    fetch("/api/p53/data", { credentials: "same-origin" }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }),
    // road routes between a tank's places (pipeline/32_p53_legs.py); straight lines without them
    fetch("/api/p53/legs", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
  ]).then(([d, lg]) => {
    data = d; legs = lg;
    NAMES = d.names !== false;
    for (const x of d.tanks) tanks[x.id] = x;
    ev = d.events.map((e) => ({ ...e, k: mins(e), atk: e.at || e.tanks, ppl: e.ppl || [], ll: e.place ? d.places[e.place].p : null }))
      .sort((a, b) => a.k - b.k);
    t0 = Math.floor(ev[0].k / 60) * 60; t1 = Math.ceil(ev[ev.length - 1].k / 60) * 60;
    t = t0;
    for (const x of d.tanks) {
      const L = [];
      for (const e of ev) if (e.ll && e.atk.includes(x.id)) {
        if (L.length && L[L.length - 1].place === e.place) continue;
        L.push({ k: e.k, place: e.place, ll: e.ll });
      }
      tracks[x.id] = L;
    }
    return d;
  });
  return loading;
}

export function init(m, o = {}) {
  map = m;
  if (o.pad) pad = o.pad;
  if (o.fold) fold = o.fold;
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
  $("p53-tsp").onclick = (e) => { const b = e.target.closest("button[data-tsp]"); if (b) { tspeed = +b.dataset.tsp; marks(); touch(); } };
  $("p53-play").onclick = () => (playing ? stop() : timePlay());
  $("p53-back").onclick = () => { stop(); seek(t - 30, true); };
  $("p53-fwd").onclick = () => { stop(); seek(t + 30, true); };
  $("p53-sp").onclick = (e) => { const b = e.target.closest("button[data-sp]"); if (b) { speed = +b.dataset.sp; marks(); touch(); } };
  $("p53-days").onclick = (e) => { const b = e.target.closest("button[data-day]"); if (b) dayZoom(+b.dataset.day); };
  for (const id of ["p53-stop", "p53-now"]) $(id).onclick = () => { if (phone.matches && fold) { document.body.classList.remove("p53-fold"); fold(false); } };
  $("p53-about-go").onclick = () => { const d = $("p53-about"); d.open = true; d.scrollIntoView({ block: "start", behavior: "smooth" }); };
  $("p53-q").oninput = () => results();
  $("p53-q").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); $("p53-res").querySelector("button")?.click(); } };
  $("p53-res").onclick = (e) => {
    const b = e.target.closest("button[data-r]"); if (!b) return;
    const [kind, id] = b.dataset.r.split(":");
    if (kind === "t") { picked = new Set([id]); $("p53-tkbox").open = true; filtersChanged(); }
    else if (kind === "e") showEvent(id, true);
    $("p53-q").value = ""; results();
  };
  $("p53-list").onclick = (e) => { const b = e.target.closest("button[data-e]"); if (b) showEvent(b.dataset.e, true); };
  $("p53-card").onclick = (e) => {
    const b = e.target.closest("button[data-k]");
    if (b) { picked = new Set([b.dataset.k]); $("p53-tkbox").open = true; filtersChanged(); return; }
    const g = e.target.closest("button[data-go]");
    if (g) { if (g.dataset.go === "t") setTab("t"); else { si = -1; tourPlay(); } }
  };
  barInit();
  map.on("movestart", (e) => { if (active && playing && e.originalEvent) { stop(); status(tab === "s" ? "הסיור הושהה כי הזזתם את המפה." : "ההפעלה הושהתה כי הזזתם את המפה."); } });
}

export async function activate() {
  active = true;
  status("טוען...");
  try { await load(); } catch (e) {
    loading = null;
    if (e.message === "401") {
      $("p53-st").innerHTML = 'הכלי פתוח רק למורשים, אחרי כניסה. <a href="/p53">כניסה</a>';
      return;
    }
    status("לא הצלחנו לטעון את הנתונים. נסו שוב מאוחר יותר."); return;
  }
  if (!active) return;
  status("");
  chips(); about(); addLayers();
  setTab(tab, true);
  if (wantStop != null) { const i = wantStop; wantStop = null; goStop(Math.min(i, tour.L.length - 1), { quick: true }); }
  else if (tab === "s" ? si < 0 : wantT == null) overview();
  if (wantT != null && tab === "t") { const k = wantT; wantT = null; seek(k, true); }
  if (phone.matches) requestAnimationFrame(foldBar);
}
export function deactivate() {
  active = false;
  stop();
  document.body.classList.remove("p53-fold");
  for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of [PSRC, ESRC, TSRC, CSRC, MSRC]) if (map.getSource(id)) map.removeSource(id);
}
const status = (s) => { $("p53-st").textContent = s; };

// phones: the panel folds to the play bar (the stop or time and play), so the map has the screen
function foldBar() {
  if (!phone.matches || !fold || !active) return;
  document.body.classList.add("p53-fold");
  fold(true);
  requestAnimationFrame(() => {
    const sh = $("sheet"), bar = document.querySelector(tab === "s" ? "#p53-tour .o7-bar" : "#p53-time .o7-bar");
    if (!sh || !bar) return;
    sh.style.setProperty("--p53-bh", `${bar.offsetHeight}px`);
    sh.scrollTop += bar.getBoundingClientRect().top - sh.getBoundingClientRect().top - 26;
  });
}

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
  $("p53-tkst").textContent = picked.size ? `(מוצג: ${[...picked].map(tankName).join(", ")})` : "";
  for (const b of $("p53-tsp").querySelectorAll("button")) b.classList.toggle("on", +b.dataset.tsp === tspeed);
  for (const b of $("p53-sp").querySelectorAll("button")) b.classList.toggle("on", +b.dataset.sp === speed);
  for (const b of $("p53-days").querySelectorAll("button")) b.classList.toggle("on", +b.dataset.day === zoomDay);
  for (const b of $("p53-tab").querySelectorAll("button")) { const on = b.dataset.tab === tab; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); }
  $("p53-tplay").textContent = playing && tab === "s" ? "השהיה" : (si < 0 ? "הפעלת הסיור" : "המשך");
  $("p53-play").textContent = playing && tab === "t" ? "השהיה" : "הפעלה";
  $("p53-tplay").setAttribute("aria-pressed", playing && tab === "s");
  $("p53-play").setAttribute("aria-pressed", playing && tab === "t");
  $("p53-tsp").hidden = tab !== "s"; $("p53-sp").hidden = tab !== "t"; $("p53-listbox").hidden = tab !== "t";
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
  $("p53-card").hidden = true; cardId = null; lastIdx = -2;
  buildTour(); barDraw();
  if (tab === "t") { if (!t) t = t0; seek(t, !quiet); }
  else drawTour();
  marks();
  if (!quiet) touch();
}
function filtersChanged() {
  stop();
  buildTour(); barDraw();
  marks(); lastIdx = -2;
  if (tab === "s") { si = -1; $("p53-card").hidden = true; drawTour(); overview(); }
  else seek(t, true);
  touch();
}

// search: people (the events that name them), tanks, places
function results() {
  const q = fold1($("p53-q").value), box = $("p53-res");
  if (q.length < 2) { box.innerHTML = ""; return; }
  const out = [];
  for (const x of data.tanks) {
    const crewNames = x.crew.flatMap(([, ...ids]) => ids.map(who)).join(" ");
    if (fold1(`${tankName(x.id)} ${x.id} ${x.role} ${crewNames}`).includes(q)) out.push(`<button type="button" class="linkbtn" data-r="t:${esc(x.id)}"><i class="p53-sw" style="background:${x.c}"></i>${esc(tankName(x.id))}: ${esc(x.role)}</button>`);
  }
  const people = Object.keys(data.people).filter((id) => fold1(who(id)).includes(q));
  const hits = ev.filter((e) => people.some((id) => (e.x + (e.h || "") + (e.crew || "")).includes(`{${id}}`) || e.ppl.includes(id))
    || (e.place && fold1(data.places[e.place].n).includes(q)) || fold1(fill(e.h)).includes(q));
  for (const e of hits.slice(0, 25)) out.push(`<button type="button" class="linkbtn" data-r="e:${esc(e.id)}"><span class="fine">${esc(DAYS_SHORT[e.d])} ${esc(timeTxt(e))}</span> ${esc(fill(e.h))}${e.place ? `<span class="fine">, ${esc(data.places[e.place].n)}</span>` : ""}</button>`);
  box.innerHTML = out.length ? `<ul class="p53-res">${out.map((x) => `<li>${x}</li>`).join("")}</ul>` + (hits.length > 25 ? `<p class="fine">ועוד ${hits.length - 25}. דייקו את החיפוש.</p>` : "") : `<p class="fine">לא נמצא בתחקיר.</p>`;
}

// ---------- events and cards ----------
const visible = (e) => !picked.size || e.tanks.some((k) => picked.has(k));
function timeTxt(e) {
  return (e.est ? "בערך " : e.tq ? "בסביבות " : "") + e.t;
}
// the last event of a tank in the debrief, for "this is the last one" in its card
function lastOf(k) { for (let i = ev.length - 1; i >= 0; i--) if (ev[i].atk.includes(k)) return ev[i]; return null; }
function cardHtml(e) {
  const pl = e.place ? data.places[e.place] : null;
  const tk = e.tanks.map((k) => `<button type="button" class="p53-chip" data-k="${esc(k)}" style="--c:${tanks[k].c}">${esc(tankName(k))}</button>`).join("");
  const src = e.src.map((s) => data.sections[s]).join(", ") + (e.who && e.who.length ? `, מדברי ${e.who.map(who).join(", ")}` : "");
  const notes = [];
  if (e.ppl.length) notes.push(`בלי הטנק שלו: ${e.ppl.map(who).join(", ")}`);
  for (const [k, s] of Object.entries(e.st || {})) notes.push(`${tankName(k)}: ${STATE[s] || s}`);
  for (const k of e.atk) if (lastOf(k) === e) notes.push(`זה האירוע האחרון של ${tankName(k)} בתחקיר.`);
  return `<div class="p53-when"><b>${esc(DAYS[e.d])}, ${esc(timeTxt(e))}</b>${e.est ? `<span class="fine"> (הערכה גסה בלבד: התחקיר אומר "${esc(e.tt || "")}")</span>` : e.tq ? `<span class="fine"> (שעה משוערת)</span>` : ""}</div>
    <h4 class="p53-h">${fillHtml(e.h)}</h4>
    ${tk ? `<div class="p53-tks">${tk}</div>` : ""}
    ${pl ? `<p class="fine p53-pl">${esc(pl.n)}${pl.a ? " (מיקום משוער)" : ""}</p>` : `<p class="fine p53-pl">בלי מקום במפה</p>`}
    ${notes.map((x) => `<p class="fine p53-note">${esc(x)}</p>`).join("")}
    ${e.crew ? `<p class="fine">הצוות כעת: ${fillHtml(e.crew)}</p>` : ""}
    <p class="p53-x">${fillHtml(e.x)}</p>
    <p class="fine p53-src">מתוך התחקיר: ${esc(src)}</p>`;
}
function showCard(e) {
  if (cardId === e.id && !$("p53-card").hidden) { paintCurrent(e); return; }
  cardId = e.id;
  const c = $("p53-card");
  c.classList.remove("p53-in"); void c.offsetWidth;
  c.innerHTML = cardHtml(e);
  c.hidden = false; c.classList.add("p53-in");
  paintCurrent(e);
}
function showEvent(id, move) {
  const e = ev.find((x) => x.id === id);
  if (!e) return;
  stop();
  if (tab === "s") {
    let i = tour.L.indexOf(e);
    if (i < 0) { picked.clear(); buildTour(); marks(); i = tour.L.indexOf(e); }
    goStop(i, { quick: !move });
  } else { seek(e.k); showCard(e); if (move && e.ll) map.easeTo({ center: e.ll, zoom: Math.max(map.getZoom(), 12.5), padding: padding(), duration: 900 }); }
  touch();
}

// ---------- where each tank is ----------
const metres = (a, b) => { const kx = 111320 * Math.cos(a[1] * Math.PI / 180); return Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * 110540); };
// the way between two places along roads and tracks, as an assumption; else straight
function route(a, b) {
  const key = `${a}>${b}`;
  if (routes[key]) return routes[key];
  let c = legs[key];
  if (!c) { const r = legs[`${b}>${a}`]; c = r ? [...r].reverse() : [data.places[a].p, data.places[b].p]; }
  const d = [0];
  for (let i = 1; i < c.length; i++) d.push(d[i - 1] + metres(c[i - 1], c[i]));
  return (routes[key] = { c, d });
}
// a tank at minute k: its position, the way behind it, and whether it is moving. Between two places it
// leaves as late as it can at KMH and arrives at the second event's time; before its first place, null.
function posAt(id, k) {
  const L = tracks[id];
  if (!L || !L.length || k < L[0].k) return null;
  const path = [L[0].ll];
  for (let j = 0; j < L.length; j++) {
    const a = L[j], b = L[j + 1];
    if (!b) return { ll: a.ll, path, moving: false, place: a.place };
    const r = route(a.place, b.place), len = r.d[r.d.length - 1];
    const dur = len / (KMH * 1000 / 60);
    const go = Math.max(a.k, b.k - dur);
    if (k < b.k) {
      if (k <= go || b.k <= go) return { ll: a.ll, path, moving: false, place: a.place };
      const want = len * (k - go) / (b.k - go);
      let i = 1; while (i < r.d.length - 1 && r.d[i] < want) i++;
      const f = (want - r.d[i - 1]) / Math.max(1e-6, r.d[i] - r.d[i - 1]);
      const p = [r.c[i - 1][0] + (r.c[i][0] - r.c[i - 1][0]) * f, r.c[i - 1][1] + (r.c[i][1] - r.c[i - 1][1]) * f];
      path.push(...r.c.slice(1, i), p);
      return { ll: p, path, moving: true, place: null };
    }
    path.push(...r.c.slice(1));
  }
  return null;
}
// a tank's state at minute k from the events' `st`
function stateAt(id, k) {
  let s = "ok";
  for (const e of ev) { if (e.k > k) break; if (e.st && e.st[id]) s = e.st[id]; }
  return s;
}

// ---------- the map ----------
const empty = () => ({ type: "FeatureCollection", features: [] });
// a tank seen from the side, in its tank's colour: tracks with road wheels, hull, turret
// and gun; "-on" (the tank of the event shown) is larger with a dark outline
function tankIcon(c, on, grey) {
  const r = 2, w = on ? 58 : 46, h = on ? 34 : 27, k = w / 46;
  const cv = document.createElement("canvas");
  cv.width = w * r; cv.height = h * r;
  const g = cv.getContext("2d");
  g.scale(r * k, r * k);
  g.lineJoin = "round";
  if (grey) g.globalAlpha = 0.75;
  const edge = on ? "#1B1B1B" : "#fff", lw = on ? 2.2 : 1.6;
  const shape = (f) => { g.beginPath(); f(); g.fillStyle = shape.fill; g.fill(); g.strokeStyle = edge; g.lineWidth = lw; g.stroke(); };
  shape.fill = "#3a3a3a"; shape(() => g.rect(26, 6.2, 18, 2.6));
  shape.fill = "#2b2b2b"; shape(() => { g.moveTo(5, 16); g.lineTo(39, 16); g.arc(36.5, 20.5, 4.5, -Math.PI / 2, Math.PI / 2); g.lineTo(9.5, 25); g.arc(9.5, 20.5, 4.5, Math.PI / 2, Math.PI * 1.5); g.closePath(); });
  g.fillStyle = "#8a8a8a";
  for (const x of [11, 17.5, 24, 30.5, 36]) { g.beginPath(); g.arc(x, 21, 2.1, 0, Math.PI * 2); g.fill(); }
  shape.fill = c; shape(() => { g.moveTo(3, 16.5); g.lineTo(7, 11); g.lineTo(41, 11); g.lineTo(43, 16.5); g.closePath(); });
  shape.fill = c; shape(() => { g.moveTo(13, 11); g.lineTo(15.5, 4); g.lineTo(28, 4); g.lineTo(30.5, 11); g.closePath(); });
  const d = g.getImageData(0, 0, cv.width, cv.height);
  return { width: cv.width, height: cv.height, data: d.data };
}
// a person (a crew member without the tank): head and shoulders, dark with a white edge
function personIcon() {
  const r = 2, w = 20, h = 24;
  const cv = document.createElement("canvas");
  cv.width = w * r; cv.height = h * r;
  const g = cv.getContext("2d");
  g.scale(r, r);
  g.fillStyle = "#1B1B1B"; g.strokeStyle = "#fff"; g.lineWidth = 1.6;
  g.beginPath(); g.arc(10, 7, 4.6, 0, Math.PI * 2); g.fill(); g.stroke();
  g.beginPath(); g.moveTo(2.5, 22.5); g.quadraticCurveTo(2.5, 13, 10, 13); g.quadraticCurveTo(17.5, 13, 17.5, 22.5); g.closePath(); g.fill(); g.stroke();
  const d = g.getImageData(0, 0, cv.width, cv.height);
  return { width: cv.width, height: cv.height, data: d.data };
}
function icons() {
  const add = (id, f) => { if (!map.hasImage(id)) map.addImage(id, f(), { pixelRatio: 2 }); };
  for (const x of data.tanks) for (const on of [false, true]) add(`p53-tank-${x.id}${on ? "-on" : ""}`, () => tankIcon(x.c, on));
  add("p53-tank-grey", () => tankIcon("#9a9a9a", false, true));
  add("p53-tank-grey-on", () => tankIcon("#9a9a9a", true, true));
  add("p53-person", personIcon);
}
function addLayers() {
  if (map.getSource(PSRC)) return;
  for (const id of [PSRC, ESRC, TSRC, CSRC, MSRC]) map.addSource(id, { type: "geojson", data: empty(), attribution: "תחקיר פלוגה א', גדוד 53" });
  map.addLayer({ id: "x-p53-path", type: "line", source: PSRC, layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": ["get", "c"], "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.6, 13, 3.5], "line-opacity": 0.38 } });
  map.addLayer({ id: "x-p53-evc", type: "circle", source: ESRC,
    paint: { "circle-color": ["get", "c"], "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 3, 13, 5], "circle-opacity": ["case", ["get", "past"], 0.85, 0.3], "circle-stroke-color": "#fff", "circle-stroke-width": 1 } });
  map.addLayer({ id: "x-p53-ring", type: "circle", source: CSRC,
    paint: { "circle-color": "rgba(0,0,0,0)", "circle-radius": 26, "circle-stroke-color": "#1B1B1B", "circle-stroke-width": 2.5 } });
  icons();
  map.addLayer({ id: "x-p53-tkc", type: "symbol", source: TSRC,
    layout: { "icon-image": ["get", "img"], "icon-size": ["interpolate", ["linear"], ["zoom"], 8, 0.8, 13, 1],
      "icon-offset": ["array", "number", 2, ["get", "io"]], "icon-allow-overlap": true, "icon-ignore-placement": true, "symbol-sort-key": ["case", ["get", "now"], 1, 0] } });
  map.addLayer({ id: "x-p53-tkn", type: "symbol", source: TSRC,
    layout: { "text-field": ["get", "n"], "text-font": FONT, "text-size": ["case", ["get", "now"], 12, 11], "text-anchor": "top", "text-offset": ["array", "number", 2, ["get", "to"]],
      "text-allow-overlap": true, "text-ignore-placement": true, "text-line-height": 1.1 },
    paint: { "text-color": ["get", "c"], "text-halo-color": "#fff", "text-halo-width": 2 } });
  map.addLayer({ id: "x-p53-ppli", type: "symbol", source: MSRC,
    layout: { "icon-image": "p53-person", "icon-offset": ["array", "number", 2, ["get", "io"]], "icon-allow-overlap": true, "icon-ignore-placement": true } });
  map.addLayer({ id: "x-p53-pplt", type: "symbol", source: MSRC,
    layout: { "text-field": ["get", "n"], "text-font": FONT, "text-size": 11.5, "text-anchor": "top", "text-offset": ["array", "number", 2, ["get", "to"]],
      "text-allow-overlap": true, "text-ignore-placement": true, "text-max-width": 9 },
    paint: { "text-color": "#1B1B1B", "text-halo-color": "#fff", "text-halo-width": 2 } });
  map.addLayer({ id: "x-p53-lbl", type: "symbol", source: CSRC,
    layout: { "text-field": ["get", "n"], "text-font": FONT, "text-size": 13, "text-anchor": "bottom", "text-offset": [0, -2.3], "text-allow-overlap": true, "text-ignore-placement": true, "text-max-width": 16 },
    paint: { "text-color": "#1B1B1B", "text-halo-color": "#fff", "text-halo-width": 2 } });
}
const showTanks = () => (picked.size ? [...picked] : data.tanks.map((x) => x.id));
// the tanks and their ways at minute k (every frame while playing: small); the event marks only when
// the latest event changes (`full`). `cur` is the event shown: its tanks are larger, its people drawn.
function drawUpTo(k, cur, full = true) {
  if (!map.getSource(PSRC)) return;
  icons();
  const lines = [], tk = [], spots = {};
  const shown = showTanks();
  for (const id of shown) {
    const p = posAt(id, k);
    if (!p) continue;
    if (p.path.length > 1) lines.push({ type: "Feature", geometry: { type: "LineString", coordinates: p.path }, properties: { c: tanks[id].c } });
    const key = p.ll.map((x) => x.toFixed(4)).join(",");
    (spots[key] ||= []).push([id, p]);
  }
  // a tank the crew left behind (`swap`) stays where it was, grey
  for (const e of ev) {
    if (e.k > k) break;
    for (const [id, s] of Object.entries(e.st || {})) if (s === "swap" && e.ll && shown.includes(id)) {
      const key = e.ll.map((x) => x.toFixed(4)).join(",");
      (spots[key] ||= []).push([id, { ll: e.ll, ghost: true }]);
    }
  }
  const nowTanks = cur ? cur.atk : [];
  for (const list of Object.values(spots)) {
    list.forEach(([id, p], i) => {
      // side by side on screen, a tank's width apart (icon pixels; the label in ems of 11 px)
      const dx = (i - (list.length - 1) / 2) * 52;
      const s = p.ghost ? "down" : stateAt(id, k), grey = s === "down" || s === "stuck";
      const now = !p.ghost && nowTanks.includes(id);
      const num = tanks[id].label || id;
      tk.push({ type: "Feature", geometry: { type: "Point", coordinates: p.ll },
        properties: { k: id, img: grey || p.ghost ? `p53-tank-grey${now ? "-on" : ""}` : `p53-tank-${id}${now ? "-on" : ""}`,
          c: grey || p.ghost ? "#555" : tanks[id].c, n: p.ghost ? `${num}\nהטנק שהוחלף` : grey ? `${num}\n${STATE[s]}` : num,
          now, io: [dx, 0], to: [dx / 11, 1.3] } });
    });
  }
  map.getSource(PSRC).setData({ type: "FeatureCollection", features: lines });
  map.getSource(TSRC).setData({ type: "FeatureCollection", features: tk });
  // people without their tank, only at the event shown
  const ppl = [];
  if (cur && cur.ll && cur.ppl.length) {
    const key = cur.ll.map((x) => x.toFixed(4)).join(","), n = (spots[key] || []).length;
    cur.ppl.forEach((id, i) => {
      const dx = (n ? (n / 2) * 52 + 18 : 0) + i * 34;
      ppl.push({ type: "Feature", geometry: { type: "Point", coordinates: cur.ll }, properties: { n: who(id), io: [-dx, 0], to: [-dx / 11.5, 1.1] } });
    });
  }
  map.getSource(MSRC).setData({ type: "FeatureCollection", features: ppl });
  if (!full) return;
  // event marks: what has happened by now; the whole story faint before the tour starts
  const pts = [];
  for (const e of ev) {
    if (!e.ll || !visible(e)) continue;
    const past = e.k <= k;
    if (!past && k >= 0) continue;
    const c = e.tanks.length ? tanks[e.tanks.find((x) => !picked.size || picked.has(x)) || e.tanks[0]].c : "#6b6b6b";
    pts.push({ type: "Feature", geometry: { type: "Point", coordinates: e.ll }, properties: { c, past, id: e.id } });
  }
  map.getSource(ESRC).setData({ type: "FeatureCollection", features: pts });
}
function paintCurrent(e) {
  if (!map.getSource(CSRC)) return;
  // the place, the date and the time on lines of their own (digits and Hebrew on one line come out reversed)
  const f = e && e.ll ? [{ type: "Feature", geometry: { type: "Point", coordinates: e.ll }, properties: { n: `${data.places[e.place].n}\n${DAYS_SHORT[e.d]}\n${timeTxt(e)}` } }] : [];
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
const bbox = (pts) => { const xs = pts.map((c) => c[0]), ys = pts.map((c) => c[1]); return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]]; };
// fly to bounds slowly (or jump when the viewer asked for less motion)
function flyBounds(b, maxZoom) {
  const cam = map.cameraForBounds(b, { padding: padding(), maxZoom });
  if (!cam) return;
  if (still()) map.jumpTo(cam);
  else map.flyTo({ ...cam, speed: 0.6, curve: 1.2, essential: true });
}
// is a point inside the part of the map not covered by the panel, with a margin
function inView(ll) {
  const p = map.project(ll), c = map.getContainer(), pd = padding(), m = 40;
  const P = typeof pd === "object" ? pd : { top: pd, bottom: pd, left: pd, right: pd };
  return p.x > P.left - 20 + m && p.x < c.clientWidth - P.right + 20 - m && p.y > m && p.y < c.clientHeight - m;
}
function overview() {
  const pts = tour.L.filter((e) => e.ll).map((e) => e.ll);
  if (!pts.length) return;
  map.fitBounds(bbox(pts), { padding: padding(), maxZoom: 12, duration: 900 });
}
// fit what is on the map at minute k: the tanks shown, else the latest events
function fitNow(k) {
  const pts = showTanks().map((id) => posAt(id, k)).filter(Boolean).map((p) => p.ll);
  if (!pts.length) return;
  const cam = map.cameraForBounds(bbox(pts), { padding: padding(), maxZoom: 13 });
  if (cam) map.easeTo({ ...cam, duration: 900 });
}
// once the camera has landed and the tiles are drawn (at most 3 s more)
function settle(my) {
  return new Promise((res) => {
    let done = false;
    const fin = () => { if (!done) { done = true; res(my === tok); } };
    const idle = () => { map.once("idle", fin); setTimeout(fin, 3000); };
    if (map.isMoving()) map.once("moveend", idle); else idle();
    setTimeout(fin, 15000);
  });
}
// the tanks driving from minute a to b over ms (the tour, while the camera moves)
function animate(a, b, cur, ms) {
  cancelAnimationFrame(anim);
  if (still() || ms <= 0 || a < 0 || b <= a) { shownK = b; drawUpTo(b, cur); return Promise.resolve(); }
  drawUpTo(a, cur);
  return new Promise((res) => {
    const s = performance.now();
    const step = (now) => {
      const f = Math.min(1, (now - s) / ms), e = f < 0.5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2;
      shownK = a + (b - a) * e;
      drawUpTo(shownK, cur, f >= 1);
      bar(shownK);
      if (f < 1) anim = requestAnimationFrame(step); else res();
    };
    anim = requestAnimationFrame(step);
  });
}

// ---------- the tour: scenes by part of the day and area ----------
// day (06:00 to 18:00) and night, the night named for its two days: about 23 parts in all
function partOf(k) {
  const d = dayOfK(k), m = k - (d - 7) * 1440;
  if (m < 360) return { id: `n${d - 1}`, name: `הלילה שבין ${d - 1} ל-${d} באוקטובר` };
  if (m < 1080) return { id: `d${d}`, name: `${DAYS[d]}, ביום` };
  return { id: `n${d}`, name: `הלילה שבין ${d} ל-${d + 1} באוקטובר` };
}
function buildTour() {
  const E = ev.filter(visible), groups = new Map();
  const first = E.find((e) => e.ll && e.atk.length);       // the call-up: everything before the first tank moves
  for (const e of E) {
    let key, title, area;
    if (first && e.k < first.k) { key = "open"; title = "בוקר 7.10: ההקפצה"; area = ""; }
    else {
      const p = partOf(e.k);
      area = e.place ? areaOf(e.place) : "";
      key = `${p.id}|${area}`; title = area ? `${p.name}: ${area}` : p.name;
    }
    if (!groups.has(key)) groups.set(key, { title, area, events: [] });
    groups.get(key).events.push(e);
  }
  // an event without a place joins the scene before it in time
  const S = [...groups.values()].sort((a, b) => a.events[0].k - b.events[0].k);
  const L = [];
  S.forEach((s, n) => {
    s.i0 = L.length; s.n = n;
    const pts = s.events.filter((e) => e.ll).map((e) => e.ll);
    if (!s.area) pts.push(data.places.tzeelim.p);
    s.b = pts.length ? bbox(pts) : null;
    for (const e of s.events) { e.scene = n; L.push(e); }
  });
  tour = { L, S };
}
function drawTour() {
  const { L, S } = tour, e = L[si];
  if (e) {
    const s = S[e.scene];
    $("p53-stop").textContent = fill(e.h);
    $("p53-scene").textContent = `${s.title} · אירוע ${si - s.i0 + 1} מתוך ${s.events.length} · חלק ${s.n + 1} מתוך ${S.length}`;
  } else {
    $("p53-stop").textContent = `${L.length} אירועים ב-${S.length} חלקים`;
    $("p53-scene").textContent = "לפי חלק היום והאזור, כמו בתחקיר.";
  }
  if (!e) { cancelAnimationFrame(anim); shownK = -1; drawUpTo(-1, null); paintCurrent(null); $("p53-card").hidden = true; }
  bar(e ? e.k : t0);
  marks();
}
// one event of the tour: a new scene flies to the scene's places, an event in the same scene moves only
// when it is out of sight; the tanks drive meanwhile. Resolves once the camera has landed.
function goStop(i, o = {}) {
  const { L, S } = tour;
  if (!L.length) return Promise.resolve(false);
  const before = L[si];
  si = Math.max(0, Math.min(L.length - 1, i));
  const e = L[si], my = ++tok;
  drawTour();
  showCard(e);
  const s = S[e.scene], newScene = !before || before.scene !== e.scene;
  if (o.quick) { if (s.b) map.fitBounds(s.b, { padding: padding(), maxZoom: CLOSE.has(s.area) ? 14 : 12.5, duration: 0 }); }
  else if (newScene && s.b) flyBounds(s.b, !s.area ? 10.5 : CLOSE.has(s.area) ? 14 : 12.5);
  else if (e.ll && !inView(e.ll)) map.easeTo({ center: e.ll, padding: padding(), duration: 900 });
  const from = o.quick || !before ? e.k : (shownK >= 0 ? shownK : before.k);
  const moving = animate(from, e.k, e, o.quick ? 0 : Math.min(2200, Math.max(900, (e.k - from) * 12)));
  touch();
  // a scene's bounds can leave its event at the edge (or behind the panel on phones): bring it in
  const landed = settle(my).then((ok) => { if (ok && e.ll && !inView(e.ll)) { map.easeTo({ center: e.ll, padding: padding(), duration: 600 }); return settle(my); } return ok; });
  return Promise.all([moving, landed]).then(([, ok]) => ok);
}
async function tourPlay() {
  if (playing) return;
  $("p53-card").classList.remove("p53-end");
  if (si >= tour.L.length - 1) si = -1;
  playing = true; marks(); status(""); foldBar();
  // `run` is this play's own count (stop() ends it); `tok` changes with every goStop, so it cannot tell
  // the loop to end (it did, and the tour stopped after one event: Guy, 2026-12-22)
  const my = ++run;
  while (playing && my === run) {
    if (si >= tour.L.length - 1) { stop(); tourEnd(); return; }
    await goStop(si + 1);
    if (!playing || my !== run) return;
    const e = tour.L[si];
    await sleep(DWELL[tspeed] + Math.min(6000, (e.x || "").length * 12));
  }
}
// the end of the tour: every way, a summary and where to go next
function tourEnd() {
  cancelAnimationFrame(anim);
  shownK = t1; drawUpTo(t1, null); paintCurrent(null);
  overview();
  const c = $("p53-card");
  cardId = null;
  c.innerHTML = `<h4 class="p53-h">סוף הסיור</h4><p class="p53-x">${tour.L.length} אירועים מהתחקיר, ${showTanks().length} טנקים, 7 עד 9 באוקטובר 2023. בלילה של 9.10 חזרו הטנקים לצומת גבולות.</p>
    <div class="actions"><button type="button" class="btn" data-go="t">לציר הזמן</button><button type="button" class="btn ghost" data-go="s">הסיור מההתחלה</button></div>`;
  c.hidden = false;
  bar(t1);
}
function stop() {
  playing = false; tok++; run++;
  clearTimeout(timer); cancelAnimationFrame(raf);
  if ($("p53-tplay")) marks();
}

// ---------- the time bar (both tabs) ----------
// day bands with their names, night shaded, hours every 3 (each hour and labels every 2 when one day is
// zoomed in), a row per tank with a dot per event, the stretch passed, a bubble with the time over the
// cursor. Right to left, as the panel. Dragging moves the time (the timeline) or the event (the tour).
const win = () => {
  if (!zoomDay) return [t0, t1];
  const a = (zoomDay - 7) * 1440;
  return [Math.max(t0, a), Math.min(t1, a + 1440)];
};
function pct(k) { const [a, b] = win(); return ((k - a) / Math.max(1, b - a)) * 100; }
function barDraw() {
  const box = $("p53-tb");
  if (!box || !data) return;
  const [a, b] = win(), out = [];
  const inW = (k) => k >= a && k <= b;
  const span = (x, y, cls, inner = "", st = "") => {
    const p = Math.max(0, pct(x)), q = Math.min(100, pct(y));
    if (q <= p) return;
    out.push(`<span class="${cls}" style="inset-inline-start:${p.toFixed(3)}%;width:${(q - p).toFixed(3)}%;${st}">${inner}</span>`);
  };
  out.push(`<div class="p53-tb-bub" id="p53-tbb"></div><div class="p53-tb-body" id="p53-tbbody">`);
  for (let d = 6; d <= 9; d++) span((d - 7) * 1440 + SUNSET, (d - 6) * 1440 + SUNRISE, "p53-tb-night");
  for (let d = 7; d <= 9; d++) span((d - 7) * 1440, (d - 6) * 1440, "p53-tb-day", `<b>${esc(DAY_NAME[d])}</b>`);
  const every = zoomDay ? 2 : 6;
  for (let h = Math.ceil(a / 60) * 60; h <= b; h += 60) {
    const m = ((h % 1440) + 1440) % 1440, H = m / 60;
    if (m === 0) out.push(`<span class="p53-tb-mid" style="inset-inline-start:${pct(h).toFixed(3)}%"></span>`);
    else if (H % every === 0 || (!zoomDay && H % 3 === 0)) out.push(`<span class="p53-tb-h p53-tb-hl" style="inset-inline-start:${pct(h).toFixed(3)}%">${H % every === 0 ? `<i>${String(H).padStart(2, "0")}</i>` : ""}</span>`);
    else out.push(`<span class="p53-tb-h" style="inset-inline-start:${pct(h).toFixed(3)}%"></span>`);
  }
  out.push(`<div class="p53-tb-prog" id="p53-tbp"></div>`);
  // rows: events without a tank first (grey), then each tank
  const rows = [["", "#6b6b6b"], ...data.tanks.map((x) => [x.id, x.c])];
  rows.forEach(([id, c], r) => {
    const dim = picked.size && (id ? !picked.has(id) : true);
    out.push(`<div class="p53-tb-row${dim ? " dim" : ""}" style="top:${44 + r * 6}px" title="${id ? esc(tankName(id)) : "כללי"}">`);
    for (const e of ev) {
      if (!inW(e.k) || (id ? !e.tanks.includes(id) : e.tanks.length)) continue;
      out.push(`<button type="button" class="p53-tb-dot" data-e="${esc(e.id)}" tabindex="-1" aria-label="${esc(fill(e.h))}" style="inset-inline-start:${pct(e.k).toFixed(3)}%;background:${c}"></button>`);
    }
    out.push(`</div>`);
  });
  out.push(`<div class="p53-tb-cur" id="p53-tbc"></div></div>`);
  box.innerHTML = out.join("");
  box.style.setProperty("--rows", rows.length);
  box.setAttribute("aria-valuemin", a); box.setAttribute("aria-valuemax", b);
  bar(tab === "t" ? t : (tour.L[si] ? tour.L[si].k : t0));
}
// move the cursor, the shading and the bubble to minute k
function bar(k) {
  const c = $("p53-tbc"), p = $("p53-tbp"), u = $("p53-tbb");
  if (!c) return;
  const [a, b] = win(), kk = Math.max(a, Math.min(b, k)), x = pct(kk);
  c.style.insetInlineStart = `${x}%`; p.style.width = `${x}%`;
  const d = dayOfK(kk), txt = `${DAY_ABBR[d] || ""} ${DAYS_SHORT[d] || ""}, ${hm(kk)}`;
  u.textContent = k < a || k > b ? (k < a ? `◀ ${txt}` : `${txt} ▶`) : txt;
  u.style.insetInlineStart = `clamp(0px, calc(${x}% - ${u.offsetWidth / 2}px), calc(100% - ${u.offsetWidth}px))`;
  $("p53-tb").setAttribute("aria-valuenow", Math.round(kk));
  $("p53-tb").setAttribute("aria-valuetext", `${DAYS[d] || ""}, ${hm(kk)}`);
  const on = tab === "t" ? cardId : (tour.L[si] || {}).id;
  for (const el of $("p53-tb").querySelectorAll(".p53-tb-dot.on")) el.classList.remove("on");
  if (on) for (const el of $("p53-tb").querySelectorAll(`.p53-tb-dot[data-e="${on}"]`)) el.classList.add("on");
}
function kAt(x) {
  const r = $("p53-tbbody").getBoundingClientRect(), [a, b] = win();
  const f = Math.max(0, Math.min(1, (r.right - x) / r.width));
  return a + f * (b - a);
}
// the tour's event nearest minute k
function nearStop(k) {
  let best = 0, bd = Infinity;
  tour.L.forEach((e, i) => { const d = Math.abs(e.k - k); if (d < bd) { bd = d; best = i; } });
  return best;
}
function barInit() {
  const box = $("p53-tb");
  let drag = false, moved = false, x0 = 0;
  box.addEventListener("pointerdown", (e) => {
    if (!data) return;
    drag = true; moved = false; x0 = e.clientX;
    box.setPointerCapture(e.pointerId);
    stop();
  });
  box.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (Math.abs(e.clientX - x0) > 4) moved = true;
    if (!moved) return;
    const k = kAt(e.clientX);
    if (tab === "t") seek(k);
    else bar(tour.L[nearStop(k)].k);
  });
  const end = (e) => {
    if (!drag) return;
    drag = false;
    const dot = !moved && document.elementFromPoint(e.clientX, e.clientY)?.closest?.(".p53-tb-dot");
    if (dot) { showEvent(dot.dataset.e, true); return; }
    const k = kAt(e.clientX);
    if (tab === "t") seek(k, true);
    else goStop(nearStop(k));
  };
  box.addEventListener("pointerup", end);
  box.addEventListener("pointercancel", () => { drag = false; });
  box.addEventListener("keydown", (e) => {
    // right to left: the left arrow goes forward
    const dir = { ArrowLeft: 1, ArrowRight: -1, ArrowDown: -1, ArrowUp: 1 }[e.key];
    if (!dir && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault(); stop();
    if (tab === "t") seek(e.key === "Home" ? t0 : e.key === "End" ? t1 : t + dir * (e.shiftKey ? 30 : 5), true);
    else goStop(e.key === "Home" ? 0 : e.key === "End" ? tour.L.length - 1 : si + dir);
  });
}
// the day buttons zoom the bar into one day (0: all three) and go to that day
function dayZoom(d) {
  zoomDay = d;
  barDraw(); marks();
  if (d) {
    const a = (d - 7) * 1440, b = a + 1440;
    if (tab === "t" && (t < a || t >= b)) { stop(); const e = ev.find((x) => x.k >= a && visible(x)); seek(e && e.k < b ? e.k : a + 360, true); }
    if (tab === "s") { const e = tour.L[si]; if (!e || e.k < a || e.k >= b) { const i = tour.L.findIndex((x) => x.k >= a && x.k < b); if (i >= 0) { stop(); goStop(i); } } }
  }
  touch();
}

// ---------- the timeline ----------
// commit: a drag ended, a button: the card of the latest event and the map fits what is shown
function seek(k, commit) {
  t = Math.max(t0, Math.min(t1, k));
  const d = dayOfK(t);
  $("p53-now").textContent = `${DAYS[d] || ""}, ${hm(t)}`;
  const past = [];
  for (const e of ev) { if (e.k > t) break; if (visible(e)) past.push(e); }
  const cur = past[past.length - 1], idx = past.length;
  if ($("p53-tbbody")) { const [a, b] = win(); if (zoomDay && (t < a || t > b)) { zoomDay = DAYS[dayOfK(t)] ? dayOfK(t) : 0; barDraw(); marks(); } }
  if (!$("p53-tbbody")) barDraw();
  const changed = idx !== lastIdx;
  drawUpTo(t, cur, changed);
  if (changed) { lastIdx = idx; list(past); }
  bar(t);
  if (commit) {
    if (cur) showCard(cur); else { $("p53-card").hidden = true; cardId = null; paintCurrent(null); }
    fitNow(t);
  }
  if (!playing) touch();
  return changed ? cur : null;
}
// the latest events up to the time shown, newest first
function list(past) {
  const L = past.slice(-6).reverse();
  $("p53-list").innerHTML = L.length ? `<ul class="p53-res">${L.map((e) => `<li><button type="button" class="linkbtn" data-e="${esc(e.id)}"><span class="fine">${esc(DAYS_SHORT[e.d])} ${esc(timeTxt(e))}</span> ${e.tanks.map((k) => `<i class="p53-sw" style="background:${tanks[k].c}"></i>`).join("")}${esc(fill(e.h))}</button></li>`).join("")}</ul>` : `<p class="fine">עוד לא קרה דבר בשעה הזו.</p>`;
  const n = past.length, all = ev.filter(visible).length;
  $("p53-n").textContent = `${n} מתוך ${all} אירועים עד השעה הזו. השעות משוערות.`;
}
// play: the clock runs (quiet hours four times as fast) and slows to a minute a second for a moment on
// every new event, so the card can be read, but it never stops (Guy, 2026-12-22: it kept getting stuck)
function timePlay() {
  if (playing) return;
  if (t >= t1) t = t0;
  playing = true; marks(); foldBar(); last = performance.now(); holdUntil = 0;
  const step = (now) => {
    if (!playing) return;
    const dt = Math.min(0.25, (now - last) / 1000); last = now;
    const next = ev.find((e) => e.k > t && visible(e));
    const rate = now < holdUntil ? 1 : SPEEDS[speed] * (!next || next.k - t > 120 ? 4 : 1);
    let k = t + dt * rate;
    if (next && k >= next.k) k = next.k;           // never skip past an event
    const cur = seek(k);
    if (cur) {
      showCard(cur);
      if (cur.ll && !inView(cur.ll)) map.easeTo({ center: cur.ll, padding: padding(), duration: 900 });
      holdUntil = now + HOLD[speed] + Math.min(1500, (cur.x || "").length * 3);
    }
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
  if (zoomDay) o.z = zoomDay;
  if (tab === "t") { if (data && t !== t0) o.t = Math.round(t); if (speed !== 2) o.sp = speed; }
  else { o.md = "s"; if (si >= 0) o.s = si; if (tspeed !== 2) o.tsp = tspeed; }
  return Object.keys(o).length ? o : null;
}
export async function setState(o) {
  try { await load(); } catch { return; }
  if (o.f != null) picked = new Set(String(o.f).split("_").filter((k) => tanks[k]));
  // the timeline is the default (Guy, 2026-12-22); older links (md:t for the timeline, s alone for the tour) still open as they did
  tab = o.md === "s" || (o.md == null && o.s != null) ? "s" : "t";
  if (o.z && DAYS[o.z]) zoomDay = +o.z;
  if (o.sp && SPEEDS[o.sp]) speed = +o.sp;
  if (o.tsp && DWELL[o.tsp]) tspeed = +o.tsp;
  if (tab === "t" && o.t != null) { t = +o.t; wantT = +o.t; }
  if (tab === "s" && o.s != null) wantStop = Math.max(0, +o.s);
  if (active) {
    chips(); setTab(tab, true); barDraw();
    if (wantStop != null) { const i = wantStop; wantStop = null; goStop(Math.min(i, tour.L.length - 1), { quick: true }); }
    if (wantT != null) { const k = wantT; wantT = null; seek(k, true); }
  }
}
