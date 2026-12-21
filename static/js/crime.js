// Crime in space (mode "crime", tools list "פשיעה במרחב"): Israel Police cases by CBS 2011
// statistical area (the latest year) or by town (2021 on), per 1,000 residents or as a count, for
// every offence or one offence group. Data: static/data/crime-map.json (pipeline/27_crime_map.py
// from the police tables on data.gov.il through OVER and the CBS area outlines). Never in an embed.
import { $, notify } from "./util.js";
import { touch } from "./state.js";

const SRC = "x-cr", TSRC = "x-cr-t", FLOOR = 500, TFLOOR = 2000;
const RAMP = ["#FFF5D6", "#FDE3A0", "#FBC56B", "#F69A45", "#E8682E", "#C93D22", "#8E1B16"];
const NODATA = "#C9CCD3";
let map, before, data = null, loading = null, active = false;
let g = 0, v = "r", lvl = "a", year = null, sel = null;   // group column, value r(ate)/n, level a(rea)/t(own), town year, picked code
let breaks = [];
// the timeline (crime-time.json, pipeline/29_crime_time.py): cases per quarter of every area and town
let tl = false, tu = "q", fr = null, tplaying = false, tsp = 2, tdata = null, tloading = null, ttimer = 0, tkey = "", tmax = 1, geomSet = false;
const TSPEED = { 1: 2200, 2: 1300, 3: 650 };   // ms a step
// one offence inside the group (the police's StatisticType): crime-types/index.json lists them, a group's
// counts (crime-types/g<col>.json) load when one of its offences is picked
let ty = -1, tyIndex = null, tyFiles = new Map(), tyCur = null;   // tyCur: the picked offence's counts, dense per quarter

// ---------- one offence ----------
async function loadIndex() {
  if (tyIndex) return tyIndex;
  try { tyIndex = await (await fetch("/static/data/crime-types/index.json")).json(); } catch { tyIndex = { g: {} }; }
  return tyIndex;
}
function tyList() {
  const list = (tyIndex && tyIndex.g[String(g)]) || [];
  $("cr-ty-row").hidden = !g || list.length < 2;
  const row = (i, name, n) => `<li role="option" tabindex="-1" data-i="${i}" aria-selected="${i === ty}"${i === ty ? ' class="on"' : ""}><span>${esc(name)}</span>${n != null ? `<span class="n">${num(n)}</span>` : ""}</li>`;
  $("cr-ty-list").innerHTML = row(-1, "כל העבירות בקבוצה", null) + list.map((x, i) => row(i, x[0], x[1])).join("");
  $("cr-ty").textContent = ty >= 0 && list[ty] ? list[ty][0] : "כל העבירות בקבוצה";
  $("cr-ty").title = $("cr-ty").textContent;
}
async function setType(i) {
  ty = -1; tyCur = null; tkey = "";
  const list = (tyIndex && tyIndex.g[String(g)]) || [];
  if (!(i >= 0 && i < list.length)) { tyList(); return; }
  let f = tyFiles.get(g);
  if (!f) {
    $("cr-status").textContent = "טוען את העבירות...";
    try { f = await (await fetch(`/static/data/crime-types/g${g}.json`)).json(); } catch { f = null; }
    $("cr-status").textContent = f ? "" : "לא הצלחנו לטעון את העבירה. נסו שוב מאוחר יותר.";
    if (!f) { tyList(); return; }
    tyFiles.set(g, f);
  }
  const k = f.types.indexOf(list[i][0]);
  if (k < 0) { tyList(); return; }
  const d = f.d[k], dense = (sp) => { const a = new Float64Array(f.nq); for (let j = 0; j < sp.length; j += 2) a[sp[j]] = sp[j + 1]; return a; };
  const m = (o) => new Map(Object.entries(o).map(([c, sp]) => [c, dense(sp)]));
  tyCur = { q0: f.q0, nq: f.nq, areas: m(d.a), towns: m(d.t), nat: dense(d.n) };
  ty = i;
  tyList();
}
const label = () => (ty >= 0 && tyIndex ? tyIndex.g[String(g)][ty][0] : gName(g));
// the cases of a year of data.years in a picked offence's quarter list
function ysum(arr, y) {
  if (!arr) return 0;
  const q = data.years[y] * 4 - tyCur.q0;
  let n = 0;
  for (let k = 0; k < 4; k++) n += arr[q + k] || 0;
  return n;
}
const aN = (a) => (tyCur ? ysum(tyCur.areas.get(a[0]), data.years.indexOf(data.year)) : a[5][g]);
const tN = (t, y) => (tyCur ? ysum(tyCur.towns.get(t[1]), y) : t[5][y] ? t[5][y][g] : null);
const natN = (y) => (tyCur ? ysum(tyCur.nat, y) : data.nat.cases[y][g]);

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (x, d = 0) => (x == null || !Number.isFinite(x) ? "אין נתון" : x.toLocaleString("he-IL", { maximumFractionDigits: d, minimumFractionDigits: d }));
const gName = (k) => (k === 0 ? "כל העבירות" : data.g[k - 1]);

export function init(m, o = {}) {
  map = m; before = o.beforeId;
  $("cr-g").onchange = (e) => { g = +e.target.value; ty = -1; tyList(); redraw(); };
  // the offence list: our own, at the panel's width (a native select stretched to its longest name)
  const tyl = $("cr-ty-list"), tyb = $("cr-ty");
  const tyOpen = (on, focus) => {
    tyl.hidden = !on; tyb.setAttribute("aria-expanded", on ? "true" : "false");
    if (on) {
      // phones: the half sheet left room for three rows, so lift the box to the top of the
      // panel's scroll area and let the list take the height left under it
      tyl.style.maxHeight = "";
      let sc = tyb.parentElement;
      while (sc && !(sc.scrollHeight > sc.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
      if (sc && matchMedia("(max-width: 760px)").matches) {
        sc.scrollTop += tyb.getBoundingClientRect().top - sc.getBoundingClientRect().top - 8;
        const room = sc.getBoundingClientRect().bottom - tyl.getBoundingClientRect().top - 8;
        tyl.style.maxHeight = `${Math.max(140, Math.min(320, room))}px`;
      }
      const li = tyl.querySelector("li.on") || tyl.querySelector("li"); if (li) { li.scrollIntoView({ block: "nearest" }); if (focus) li.focus(); }
    }
  };
  const tyPick = async (li) => { tyOpen(false); tyb.focus(); await setType(+li.dataset.i); redraw(); };
  tyb.onclick = () => tyOpen(tyl.hidden);
  tyb.onkeydown = (e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); tyOpen(true, true); } };
  tyl.onclick = (e) => { const li = e.target.closest("li[data-i]"); if (li) tyPick(li); };
  tyl.onkeydown = (e) => {
    const li = e.target.closest("li[data-i]");
    if (!li) return;
    if (e.key === "Escape") { e.preventDefault(); tyOpen(false); tyb.focus(); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tyPick(li); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const n = e.key === "ArrowDown" ? li.nextElementSibling : li.previousElementSibling; if (n) n.focus(); }
    else if (e.key === "Home" || e.key === "End") { e.preventDefault(); (e.key === "Home" ? tyl.firstElementChild : tyl.lastElementChild)?.focus(); }
  };
  document.addEventListener("pointerdown", (e) => { if (!tyl.hidden && !e.target.closest(".cr-tyw")) tyOpen(false); });
  $("cr-v").onclick = (e) => { const b = e.target.closest("button[data-v]"); if (b) { v = b.dataset.v; redraw(); } };
  $("cr-l").onclick = (e) => { const b = e.target.closest("button[data-l]"); if (b) { lvl = b.dataset.l; sel = null; redraw(); } };
  $("cr-y").onchange = (e) => { year = +e.target.value; redraw(); };
  $("cr-x").onclick = () => { sel = null; drawSel(); card(); spark(); touch(); };
  $("cr-m").onclick = (e) => { const b = e.target.closest("button[data-m]"); if (b) setTl(b.dataset.m === "t"); };
  $("cr-tu").onclick = (e) => {
    const b = e.target.closest("button[data-u]");
    if (!b || b.dataset.u === tu || !tdata) return;
    // keep the moment: a quarter goes to its year, a year to its last quarter
    fr = b.dataset.u === "y" ? Math.floor(fr / 4) : Math.min(tdata.nq - 1, fr * 4 + 3);
    tu = b.dataset.u; redraw();
  };
  $("cr-tsp").onclick = (e) => { const b = e.target.closest("button[data-sp]"); if (b) { tsp = +b.dataset.sp; tmarks(); touch(); if (tplaying) { tstop(); tplay(); } } };
  $("cr-tf").oninput = (e) => { tstop(); fr = +e.target.value; redraw(); };
  $("cr-tback").onclick = () => { tstop(); fr = Math.max(0, fr - 1); redraw(); };
  $("cr-tfwd").onclick = () => { tstop(); fr = Math.min(frames() - 1, fr + 1); redraw(); };
  $("cr-tplay").onclick = () => (tplaying ? tstop() : tplay());
  $("cr-spark").onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (!tdata || !r.width) return;
    tstop(); fr = Math.max(0, Math.min(frames() - 1, Math.floor(((r.right - e.clientX) / r.width) * frames()))); redraw();
  };
}

// ---------- the timeline ----------
async function loadTime() {
  if (tdata) return tdata;
  if (!tloading) tloading = fetch("/static/data/crime-time.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  try { tdata = await tloading; } catch (e) { tloading = null; throw e; }
  return tdata;
}
const frames = () => (tu === "q" ? tdata.nq : tdata.nq / 4);
const per = () => (tu === "q" ? 4 : 1);          // a quarter's rate times 4: per 1,000 residents a year
function frameName(f, short) {
  if (tu === "y") return String(Math.floor(tdata.q0 / 4) + f);
  const q = tdata.q0 + f, y = Math.floor(q / 4), k = (q % 4) + 1;
  return short ? `${k}/${y}` : `רבעון ${k} של ${y}`;
}
// cases in frame f of a flat quarter list (a year sums its four quarters)
function tc(arr, f) {
  if (!arr) return 0;
  const w = tyCur ? 1 : tdata.w, c = tyCur ? 0 : g;
  if (tu === "q") return arr[f * w + c] || 0;
  let n = 0;
  for (let k = 0; k < 4; k++) n += arr[(f * 4 + k) * w + c] || 0;
  return n;
}
// the quarter list of a place (or the country) for the timeline: the picked offence's or the groups'
const ta = (a) => (tyCur ? tyCur.areas.get(a[0]) : tdata.areas[a[0]]);
const tt = (t) => (tyCur ? tyCur.towns.get(t[1]) : tdata.towns[t[1]]);
const tn = () => (tyCur ? tyCur.nat : tdata.nat);
function areaValT(a, f) {
  const n = tc(ta(a), f);
  if (v === "n") return n;
  return a[3] && a[3] >= FLOOR ? (n * per() / a[3]) * 1000 : null;
}
function townValT(t, f) {
  const n = tc(tt(t), f);
  if (v === "n") return n;
  return t[2] && t[2] >= TFLOOR ? (n * per() / t[2]) * 1000 : null;
}
const natValT = (f) => (v === "n" ? tc(tn(), f) : (tc(tn(), f) * per() / data.nat.pop) * 1000);
// the classes over every frame at once, so a colour means the same in 2021 and in 2025
function poolBreaks() {
  const key = `${g}|${ty}|${v}|${lvl}|${tu}`;
  if (key === tkey) return;
  tkey = key;
  const vals = [];
  let mx = 1;
  for (let f = 0; f < frames(); f++) {
    if (lvl === "a") for (const a of data.areas) vals.push(areaValT(a, f));
    else for (const t of data.towns) { vals.push(townValT(t, f)); mx = Math.max(mx, tc(tt(t), f)); }
  }
  breaks = makeBreaks(vals);
  tmax = mx;
}
async function setTl(on) {
  tstop();
  if (on) {
    $("cr-status").textContent = "טוען את ציר הזמן...";
    try { await loadTime(); } catch {
      $("cr-status").textContent = "לא הצלחנו לטעון את ציר הזמן. נסו שוב מאוחר יותר.";
      return;
    }
    $("cr-status").textContent = "";
    if (fr == null || fr >= frames()) fr = frames() - 1;
  }
  tl = on && !!tdata;
  tkey = "";
  redraw();
}
function tplay() {
  if (!tdata) return;
  if (fr >= frames() - 1) fr = 0;
  tplaying = true; tmarks(); redraw();
  const step = () => {
    if (!tplaying || !active) return;
    if (fr >= frames() - 1) { tstop(); touch(); return; }
    fr++; redraw();
    ttimer = setTimeout(step, TSPEED[tsp]);
  };
  ttimer = setTimeout(step, TSPEED[tsp]);
}
function tstop() {
  if (!tplaying) return;
  tplaying = false; clearTimeout(ttimer); tmarks(); touch();
}
function tmarks() {
  $("cr-tplay").textContent = tplaying ? "השהיה" : "הפעלה";
  $("cr-tplay").setAttribute("aria-pressed", tplaying ? "true" : "false");
  for (const b of $("cr-tu").querySelectorAll("button")) b.classList.toggle("on", b.dataset.u === tu);
  for (const b of $("cr-tsp").querySelectorAll("button")) b.classList.toggle("on", +b.dataset.sp === tsp);
  for (const b of $("cr-m").querySelectorAll("button")) b.classList.toggle("on", (b.dataset.m === "t") === tl);
}
// the series of the picked place (or the country) over the frames, right to left like the slider
function spark() {
  const el = $("cr-spark");
  if (!tl || !tdata) { el.innerHTML = ""; return; }
  let name = "בכל הארץ", ser;
  const n = frames();
  const a = lvl === "a" && sel != null && data.byCode.has(sel) ? data.areas[data.byCode.get(sel)] : null;
  const t = lvl === "t" && sel != null ? data.towns.find((x) => x[1] === String(sel)) : null;
  if (a) { name = `${data.towns[a[1]][0]}, אזור ${a[2]}`; ser = [...Array(n).keys()].map((f) => areaValT(a, f)); }
  else if (t) { name = t[0]; ser = [...Array(n).keys()].map((f) => townValT(t, f)); }
  else ser = [...Array(n).keys()].map(natValT);
  const mx = Math.max(1e-9, ...ser.map((x) => x || 0));
  const bars = ser.map((x, i) => x ? `<rect x="${n - i - 1}" y="${(30 * (1 - x / mx)).toFixed(2)}" width="0.8" height="${(30 * x / mx).toFixed(2)}" class="${i === fr ? "on" : ""}"/>` : "").join("");
  el.innerHTML = `<svg viewBox="0 0 ${n} 30" preserveAspectRatio="none" aria-hidden="true">${bars}</svg>`;
  const cur = ser[fr];
  $("cr-tsub").textContent = `${name}: ${cur == null ? "אין נתון" : v === "n" ? `${num(cur)} תיקים` : `${num(cur, 1)} לכל 1,000 תושבים${tu === "q" ? " (בקצב שנתי)" : ""}`}`;
  $("cr-sp0").textContent = frameName(0, true); $("cr-sp1").textContent = frameName(n - 1, true);
}

async function load() {
  if (data) return data;
  if (!loading) loading = fetch("/static/data/crime-map.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  try { data = await loading; } catch (e) { loading = null; throw e; }
  const sel = $("cr-g");
  sel.innerHTML = `<option value="0">כל העבירות</option>` + data.g.map((n, i) => `<option value="${i + 1}">${esc(n)}</option>`).join("");
  sel.value = String(g);
  $("cr-y").innerHTML = data.years.slice().reverse().map((y) => `<option>${y}</option>`).join("");
  if (year == null || !data.years.includes(year)) year = data.years[data.years.length - 1];
  $("cr-y").value = String(year);
  data.feats = data.areas.map((a, i) => ({ type: "Feature", id: i, properties: { i },
    geometry: { type: "MultiPolygon", coordinates: a[6].map((r) => [dec(r)]) } }));
  data.byCode = new Map(data.areas.map((a, i) => [a[0], i]));
  return data;
}
// a ring from integers in 1e-5 degrees, the first point whole and then steps
function dec(r) {
  const out = [];
  let x = 0, y = 0;
  for (let i = 0; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; out.push([x / 1e5, y / 1e5]); }
  if (out.length && (out[0][0] !== out[out.length - 1][0] || out[0][1] !== out[out.length - 1][1])) out.push(out[0]);
  return out;
}

export async function activate() {
  active = true;
  $("cr-status").textContent = "טוען את נתוני הפשיעה...";
  try { await load(); } catch (e) {
    $("cr-status").textContent = "לא הצלחנו לטעון את הנתונים. נסו שוב מאוחר יותר.";
    return;
  }
  if (!active) return;
  $("cr-status").textContent = "";
  await loadIndex();
  tyList();
  addLayers();
  redraw();
}
export function deactivate() {
  active = false;
  tstop();
  geomSet = false;
  for (const id of ["x-cr-fill", "x-cr-line", "x-cr-sel", "x-cr-tc", "x-cr-tl"]) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of [SRC, TSRC]) if (map.getSource(id)) map.removeSource(id);
}

function addLayers() {
  const credit = `<a href="https://www.over.org.il" target="_blank" rel="noopener">${esc(data.src)}; אזורים: הלמ"ס</a>`;
  if (!map.getSource(SRC)) map.addSource(SRC, { type: "geojson", data: { type: "FeatureCollection", features: [] }, attribution: credit });
  if (!map.getSource(TSRC)) map.addSource(TSRC, { type: "geojson", data: { type: "FeatureCollection", features: [] }, attribution: credit });
  const b = before && map.getLayer(before) ? before : undefined;
  if (!map.getLayer("x-cr-fill")) map.addLayer({ id: "x-cr-fill", type: "fill", source: SRC,
    paint: { "fill-color": ["coalesce", ["feature-state", "c"], ["get", "c"]], "fill-opacity": ["interpolate", ["linear"], ["zoom"], 8, 0.72, 15, 0.5] } }, b);
  if (!map.getLayer("x-cr-line")) map.addLayer({ id: "x-cr-line", type: "line", source: SRC,
    paint: { "line-color": "#ffffff", "line-width": ["interpolate", ["linear"], ["zoom"], 9, 0.3, 14, 1.2], "line-opacity": 0.8 } }, b);
  if (!map.getLayer("x-cr-sel")) map.addLayer({ id: "x-cr-sel", type: "line", source: SRC, filter: ["==", ["get", "i"], -1],
    paint: { "line-color": "#111827", "line-width": 3 } }, b);
  if (!map.getLayer("x-cr-tc")) map.addLayer({ id: "x-cr-tc", type: "circle", source: TSRC,
    paint: { "circle-color": ["get", "c"], "circle-opacity": 0.88, "circle-radius": ["get", "r"],
      "circle-stroke-color": ["case", ["get", "s"], "#111827", "#ffffff"], "circle-stroke-width": ["case", ["get", "s"], 3, 1] } });
  if (!map.getLayer("x-cr-tl")) map.addLayer({ id: "x-cr-tl", type: "symbol", source: TSRC, minzoom: 8.5,
    layout: { "text-field": ["get", "n"], "text-font": ["Noto Sans Regular"], "text-size": 11, "text-offset": [0, 1.4], "text-anchor": "top" },
    paint: { "text-color": "#1f2937", "text-halo-color": "#ffffff", "text-halo-width": 1.4 } });
}

// ---------- values ----------
const yi = () => data.years.indexOf(year);
function areaVal(a) {
  const n = aN(a), pop = a[3];
  if (v === "n") return n;
  return pop && pop >= FLOOR ? (n / pop) * 1000 : null;
}
function townCases(t, y = yi()) { return tN(t, y); }
function townVal(t, y) {
  const n = townCases(t, y);
  if (v === "n") return n;
  return t[2] && t[2] >= TFLOOR && n != null ? (n / t[2]) * 1000 : null;
}
const natRate = (y = data.years.indexOf(data.year)) => (natN(y) / data.nat.pop) * 1000;
// a town's rate from its areas (the year of the areas), the comparison line in an area's card
function townOfArea(ti) {
  const t = data.towns[ti], y = data.years.indexOf(data.year);
  const n = tN(t, y);
  return { name: t[0], n, rate: t[2] && n != null ? (n / t[2]) * 1000 : null };
}

// 7 classes by quantiles of the values shown (zero kept apart, so empty areas are the palest)
function makeBreaks(vals) {
  const s = vals.filter((x) => x != null && x > 0).sort((a, b) => a - b);
  if (!s.length) return [];
  const q = [];
  for (let k = 1; k < RAMP.length - 1; k++) q.push(s[Math.min(s.length - 1, Math.floor((k / (RAMP.length - 1)) * s.length))]);
  return [...new Set(q)];
}
function colour(x) {
  if (x == null) return NODATA;
  if (x === 0) return RAMP[0];
  let k = 1;
  while (k - 1 < breaks.length && x >= breaks[k - 1]) k++;
  return RAMP[Math.min(k, RAMP.length - 1)];
}

function redraw() {
  if (!data || !active) return;
  $("cr-g").value = String(g);
  for (const b of $("cr-v").querySelectorAll("button")) b.classList.toggle("on", b.dataset.v === v);
  for (const b of $("cr-l").querySelectorAll("button")) b.classList.toggle("on", b.dataset.l === lvl);
  $("cr-y-row").hidden = lvl !== "t" || tl;
  $("cr-time").hidden = !tl;
  if (tl) {
    poolBreaks();
    const s = $("cr-tf");
    s.max = String(frames() - 1); s.value = String(fr);
    $("cr-tnow").textContent = frameName(fr);
    tmarks();
  }
  $("cr-y").value = String(year);
  const areas = lvl === "a";
  for (const id of ["x-cr-fill", "x-cr-line", "x-cr-sel"]) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", areas ? "visible" : "none");
  for (const id of ["x-cr-tc", "x-cr-tl"]) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", areas ? "none" : "visible");
  if (areas) {
    if (tl) {
      // only the colours change from step to step: feature state, not a new copy of the outlines
      if (!geomSet) { data.feats.forEach((f) => { f.properties.c = NODATA; }); map.getSource(SRC).setData({ type: "FeatureCollection", features: data.feats }); geomSet = true; }
      data.areas.forEach((a, i) => map.setFeatureState({ source: SRC, id: i }, { c: colour(areaValT(a, fr)) }));
    } else {
      const vals = data.areas.map(areaVal);
      breaks = makeBreaks(vals);
      data.feats.forEach((f, i) => { f.properties.c = colour(vals[i]); });
      map.removeFeatureState({ source: SRC });
      map.getSource(SRC).setData({ type: "FeatureCollection", features: data.feats });
      geomSet = true;
    }
    map.getSource(TSRC).setData({ type: "FeatureCollection", features: [] });
  } else {
    const vals = data.towns.map((t) => (tl ? townValT(t, fr) : townVal(t)));
    if (!tl) breaks = makeBreaks(vals);
    const cs = (t) => (tl ? tc(tt(t), fr) : townCases(t) || 0);
    const max = tl ? tmax : Math.max(1, ...data.towns.map(cs));
    const fs = data.towns.map((t, i) => ({ type: "Feature", geometry: { type: "Point", coordinates: [t[3], t[4]] },
      properties: { i, c: colour(vals[i]), n: t[0], s: sel === t[1],
        r: 4 + 22 * Math.sqrt(cs(t) / max) } }));
    fs.sort((a, b) => b.properties.r - a.properties.r);   // big circles under the small ones
    map.getSource(TSRC).setData({ type: "FeatureCollection", features: fs });
  }
  legend();
  drawSel();
  card();
  spark();
  touch();
}
function drawSel() {
  if (!map.getLayer("x-cr-sel")) return;
  const i = lvl === "a" && sel != null && data.byCode.has(sel) ? data.byCode.get(sel) : -1;
  map.setFilter("x-cr-sel", ["==", ["get", "i"], i]);
}

function legend() {
  const unit = (v === "n" ? "תיקים" : "תיקים לכל 1,000 תושבים") + (lvl === "a" ? ", לפי אזורים סטטיסטיים בחלוקת 2011" : "");
  const yr = tl ? `${frameName(0)} עד ${frameName(frames() - 1)}` : lvl === "a" ? data.year : year;
  const rows = [];
  rows.push(`<span class="k"><i style="background:${RAMP[0]}"></i>0</span>`);
  let lo = 0;
  const d = v === "n" ? 0 : 1;
  breaks.forEach((b, k) => { rows.push(`<span class="k"><i style="background:${RAMP[k + 1]}"></i>${k ? num(lo, d) + " עד " : "עד "}${num(b, d)}</span>`); lo = b; });
  rows.push(`<span class="k"><i style="background:${RAMP[Math.min(breaks.length + 1, RAMP.length - 1)]}"></i>${num(lo, d)} ומעלה</span>`);
  if (v === "r") rows.push(`<span class="k"><i style="background:${NODATA}"></i>${lvl === "a" ? `פחות מ-${FLOOR} תושבים` : `פחות מ-${num(TFLOOR)} תושבים`}, או אין נתון</span>`);
  const nat = tl ? natValT(fr) : natRate(data.years.indexOf(yr));
  const tlNote = tl ? ` הצבעים קבועים לכל התקופה, כך ששינוי צבע הוא שינוי אמיתי.${tu === "q" && v === "r" ? " השיעור ברבעון מוכפל ב-4 (בקצב שנתי)." : ""}` : "";
  $("cr-legend").innerHTML = `<b>${esc(label())}, ${yr}: ${unit}</b>${rows.join("")}`
    + (v === "r" ? `<p class="fine">בכל הארץ${tl ? ` ב${frameName(fr)}` : ""}: ${num(nat, 1)} תיקים לכל 1,000 תושבים.${lvl === "t" ? " גודל העיגול לפי מספר התיקים." : ""}${tlNote}</p>` : tlNote ? `<p class="fine">${tlNote.trim()}</p>` : "");
}

// ---------- clicks and the card ----------
export function onClick(e) {
  if (!data) return;
  if (lvl === "a") {
    const f = map.queryRenderedFeatures(e.point, { layers: ["x-cr-fill"] })[0];
    sel = f ? data.areas[f.properties.i][0] : null;
  } else {
    const pad = 4, box = [[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]];
    const f = map.queryRenderedFeatures(box, { layers: ["x-cr-tc"] })[0];
    sel = f ? data.towns[f.properties.i][1] : null;
    redraw();
    return;
  }
  drawSel(); card(); spark(); touch();
}

function bar(x, max, c) {
  const w = max > 0 && x != null ? Math.max(1, Math.round((x / max) * 100)) : 0;
  return `<span class="cr-bar"><i style="width:${w}%;background:${c}"></i></span>`;
}
function card() {
  const box = $("cr-card");
  if (!data || sel == null) { box.hidden = true; return; }
  let html = "";
  if (lvl === "a") {
    const i = data.byCode.get(String(sel));
    if (i == null) { box.hidden = true; return; }
    const a = data.areas[i], t = townOfArea(a[1]), pop = a[3];
    const rate = pop ? (aN(a) / pop) * 1000 : null, nat = natRate();
    // rank within the town, among its areas with enough residents
    const peers = data.areas.filter((b) => b[1] === a[1] && b[3] >= FLOOR).map((b) => ({ c: b[0], r: (aN(b) / b[3]) * 1000 }))
      .sort((x, y) => y.r - x.r);
    const rank = peers.findIndex((p) => p.c === a[0]) + 1;
    const small = !pop || pop < FLOOR;
    const max = Math.max(rate || 0, t.rate || 0, nat);
    html += `<b class="ov-h">${esc(t.name)}, אזור סטטיסטי ${esc(a[2])} (חלוקת 2011)</b>`
      + `<p class="fine">קוד האזור בלמ"ס: ${esc(a[0])}, בחלוקת האזורים הסטטיסטיים של 2011. בחלוקת 2022 המספרים שונים.</p>`
      + `<dl><dt>שימוש עיקרי</dt><dd>${esc(a[4] || "לא ידוע")}</dd><dt>תושבים (2019)</dt><dd>${num(pop)}</dd>`
      + `<dt>תיקים ב-${data.year}</dt><dd>${num(aN(a))} (${esc(label())})</dd></dl>`
      + (small ? `<p class="notice">באזור יש ${pop ? "רק " + num(pop) : "אפס"} תושבים, כך שהשיעור לתושב אינו משמעותי: אזורי מסחר, תעשייה ובילוי מושכים תיקים של מי שאינו גר בהם.</p>` : "")
      + `<div class="cr-cmp">`
      + (rate != null ? `<div><span>האזור</span>${bar(rate, max, "#C93D22")}<b>${num(rate, 1)}</b></div>` : "")
      + (t.rate != null ? `<div><span>${esc(t.name)}</span>${bar(t.rate, max, "#6B7280")}<b>${num(t.rate, 1)}</b></div>` : "")
      + `<div><span>כל הארץ</span>${bar(nat, max, "#9CA3AF")}<b>${num(nat, 1)}</b></div></div>`
      + `<p class="fine">תיקים לכל 1,000 תושבים.${rank && !small ? ` במקום ${rank} מתוך ${peers.length} אזורי ${esc(t.name)} עם ${FLOOR} תושבים לפחות.` : ""}</p>`;
    // the offence groups of the area, largest first
    const gs = data.g.map((n, k) => ({ n, c: a[5][k + 1] })).filter((x) => x.c > 0).sort((x, y) => y.c - x.c).slice(0, 8);
    if (gs.length) html += `<h4 class="sub">לפי קבוצת עבירה</h4><table class="cr-tab"><tr><th>קבוצה</th><th>תיקים</th>${pop >= FLOOR ? "<th>לכל 1,000</th>" : ""}</tr>`
      + gs.map((x) => `<tr><td>${esc(x.n)}</td><td>${num(x.c)}</td>${pop >= FLOOR ? `<td>${num((x.c / pop) * 1000, 1)}</td>` : ""}</tr>`).join("") + "</table>";
  } else {
    const t = data.towns.find((x) => x[1] === String(sel));
    if (!t) { box.hidden = true; return; }
    const ys = data.years.map((y, k) => { const n = tN(t, k); return { y, n, r: t[2] && n != null ? (n / t[2]) * 1000 : null }; });
    const max = Math.max(...ys.map((x) => (v === "n" ? x.n : x.r) || 0), 1);
    const cur = ys[yi()];
    html += `<b class="ov-h">${esc(t[0])}</b><dl><dt>תושבים</dt><dd>${num(t[2])}</dd>`
      + `<dt>תיקים ב-${year}</dt><dd>${num(cur.n)} (${esc(label())})</dd>`
      + `<dt>לכל 1,000 תושבים</dt><dd>${num(cur.r, 1)} (בכל הארץ ${num(natRate(yi()), 1)})</dd></dl>`
      + `<h4 class="sub">לאורך השנים</h4><div class="cr-cmp">`
      + ys.map((x) => `<div><span>${x.y}</span>${bar(v === "n" ? x.n : x.r, max, x.y === year ? "#C93D22" : "#9CA3AF")}<b>${v === "n" ? num(x.n) : num(x.r, 1)}</b></div>`).join("")
      + `</div><p class="fine">${v === "n" ? "מספר תיקים." : "תיקים לכל 1,000 תושבים, לפי אוכלוסיית היישוב היום."}</p>`;
    if (data.areas.some((a) => data.towns[a[1]] === t)) html += `<button type="button" class="linkbtn" id="cr-to-areas">לאזורים הסטטיסטיים של ${esc(t[0])}</button>`;
  }
  if (tl && tdata) {
    const a = lvl === "a" ? data.areas[data.byCode.get(String(sel))] : null, t = lvl === "t" ? data.towns.find((x) => x[1] === String(sel)) : null;
    const n = a ? tc(ta(a), fr) : t ? tc(tt(t), fr) : null, r = a ? areaValT(a, fr) : t ? townValT(t, fr) : null;
    if (n != null) html = `<p class="cr-tnowc">ב${esc(frameName(fr))}: <b>${num(n)}</b> תיקים${r != null && v === "r" ? `, ${num(r, 1)} לכל 1,000 תושבים${tu === "q" ? " בקצב שנתי" : ""}` : ""} (${esc(label())})</p>` + html;
  }
  $("cr-card-body").innerHTML = html;
  box.hidden = false;
  const go = $("cr-to-areas");
  if (go) go.onclick = () => {
    const t = data.towns.find((x) => x[1] === String(sel)), ti = data.towns.indexOf(t);
    lvl = "a"; sel = null;
    const bb = [180, 90, -180, -90];
    for (const a of data.areas) if (a[1] === ti) for (const r of data.feats[data.areas.indexOf(a)].geometry.coordinates) for (const [x, y] of r[0]) {
      bb[0] = Math.min(bb[0], x); bb[1] = Math.min(bb[1], y); bb[2] = Math.max(bb[2], x); bb[3] = Math.max(bb[3], y);
    }
    redraw();
    if (bb[0] < bb[2]) map.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], { padding: 40 });
  };
}

// ---------- the link: crime=g:<group>;o:<offence name>;v:n;l:t;y:<year>;s:<code>;tl:1;u:y;f:<frame>;sp:<1-3>;p:1 ----------
export function getState() {
  const o = {};
  if (g) o.g = g;
  if (ty >= 0) o.o = label();
  if (v === "n") o.v = "n";
  if (lvl === "t") { o.l = "t"; if (data && year !== data.years[data.years.length - 1]) o.y = year; }
  if (sel != null) o.s = String(sel);
  if (tl && tdata) {
    o.tl = 1;
    if (tu === "y") o.u = "y";
    if (fr !== frames() - 1) o.f = fr;
    if (tsp !== 2) o.sp = tsp;
    if (tplaying) o.p = 1;
  }
  return Object.keys(o).length ? o : null;
}
export async function setState(o) {
  if (Number.isFinite(o.g) && o.g >= 0 && o.g < 40) g = o.g;
  if (o.v === "n") v = "n";
  if (o.l === "t") lvl = "t";
  if (Number.isFinite(o.y)) year = o.y;
  if (o.s != null && /^\d{1,9}$/.test(String(o.s))) sel = String(o.s);
  try { await load(); } catch { notify("לא הצלחנו לטעון את נתוני הפשיעה", { type: "error" }); return; }
  if (g > data.g.length) g = 0;
  await loadIndex();
  const list = (tyIndex.g[String(g)] || []);
  if (typeof o.o === "string") { const i = list.findIndex((x) => x[0] === o.o); if (i >= 0) await setType(i); }
  tyList();
  if (!data.years.includes(year)) year = data.years[data.years.length - 1];
  if (o.u === "y") tu = "y";
  if (TSPEED[o.sp]) tsp = o.sp;
  if (o.tl === 1) {
    if (Number.isFinite(o.f)) fr = o.f;
    await setTl(true);
    if (tdata && fr >= frames()) fr = frames() - 1;
    if (o.p === 1) tplay();
    return;
  }
  redraw();
}
