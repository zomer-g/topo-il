// Air quality now: the Ministry of Environmental Protection's monitoring stations
// (air.sviva.gov.il) with their latest air quality index and readings. Layers panel
// "איכות אוויר עכשיו" (#ly-aq), link key "aq". Never in an embed (no reuse terms checked).
//
// Data: OVER keeps the ministry's latest-reading page as a table refreshed every hour
// (source air_sviva, append_air_sviva_latest_*), one row per station; /features returns only
// the current rows, with CORS *, so the browser reads it straight from OVER. All values come
// as text ("" when missing). The index runs from 100 (clean) down to negative (polluted);
// the ministry gives each station a level name and colour, which we draw as they are.
//
// Link: aq=on:1, or aq=v:<metric> when the labels show a pollutant instead of the index.
import { $ } from "./util.js";
import { touch } from "./state.js";
import { addLayerIds } from "./layerpanel.js";

const TABLE = "append_air_sviva_latest_e0e09f11_8b4ca661";
const API = (localStorage.getItem("ov-api") || "https://www.over.org.il/api").replace(/\/$/, "");
const SRC = "x-aq", PT = "x-aq-pt", LBL = "x-aq-lbl";
const FONT = ["Noto Sans Regular"];
const EVERY = 10 * 60 * 1000;           // OVER refreshes hourly; a look every 10 minutes is plenty
const STALE_H = 3;                      // a reading older than this is shown as old
const CREDIT = 'איכות אוויר: <a href="https://air.sviva.gov.il" target="_blank" rel="noopener">המשרד להגנת הסביבה</a>, דרך <a href="https://www.over.org.il/sources/air_sviva" target="_blank" rel="noopener">גרסאות לעם</a>';

// readings: key in the table, Hebrew name
const POLL = [
  ["PM2.5", "חלקיקים עדינים PM2.5"], ["PM10", "חלקיקים PM10"], ["NO2", "חנקן דו-חמצני NO₂"],
  ["NOX", "תחמוצות חנקן NOx"], ["O3", "אוזון O₃"], ["SO2", "גופרית דו-חמצנית SO₂"],
  ["CO", "פחמן חד-חמצני CO"], ["Benzene", "בנזן"],
];
const MET = [["Temp", "טמפרטורה"], ["RH", "לחות יחסית"], ["WS", "מהירות רוח"], ["WD", "כיוון רוח"]];
const METRICS = { i: "מדד", "PM2.5": "PM2.5", PM10: "PM10", NO2: "NO₂", O3: "O₃" };

let map, on = false, data = null, metric = "i", timer = null, gen = 0, loadedAt = 0;

const num = (s) => (s === "" || s == null || isNaN(+s) ? null : +s);
const fmt = (v) => (v == null ? "" : Math.abs(v) >= 10 ? String(Math.round(v)) : String(Math.round(v * 10) / 10));
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const hm = new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit", day: "numeric", month: "numeric", hour12: false });
const hours = (t) => (Date.now() - t) / 3600e3;
function ago(t) {
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  return m < 60 ? `לפני ${m} דק'` : m < 48 * 60 ? `לפני ${Math.round(m / 60)} שע'` : `ב-${hm.format(new Date(t))}`;
}

// the table's rows as our own features: numbers parsed, the colour checked
function shape(fc) {
  const out = [];
  for (const f of (fc && fc.features) || []) {
    const p = f.properties || {}, g = f.geometry;
    if (!g || g.type !== "Point") continue;
    const t = Date.parse(p["זמן מדידה"] || p["זמן המדד"] || "") || null;
    const c = /^#[0-9a-f]{6}$/i.test(p["צבע המדד"] || "") ? p["צבע המדד"] : null;
    const o = {
      id: String(p["מזהה תחנה"] || ""), name: p["שם תחנה"] || "", city: p["עיר"] || "", owner: p["בעלים"] || "",
      i: num(p["מדד איכות אוויר"]), lvl: p["דרגת המדד"] || "", col: c || "#9aa0a6", key: p["המזהם הקובע"] || "",
      t, old: t ? (hours(t) > STALE_H ? 1 : 0) : 1,
    };
    for (const [k] of POLL.concat(MET)) { o[k] = num(p[k]); o[k + "u"] = p[k + " יחידות"] || ""; }
    out.push({ type: "Feature", id: out.length, geometry: g, properties: o });
  }
  return { type: "FeatureCollection", features: out };
}

function draw() {
  if (!data) return;
  const src = map.getSource(SRC);
  if (src) { src.setData(data); return; }
  map.addSource(SRC, { type: "geojson", data, attribution: CREDIT });
  map.addLayer({ id: PT, type: "circle", source: SRC, paint: {
    "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 5, 9, 9, 13, 13],
    "circle-color": ["get", "col"],
    "circle-opacity": ["case", ["==", ["get", "old"], 1], 0.45, 0.95],
    "circle-stroke-color": "#3a3a3a", "circle-stroke-width": 1.4,
  } });
  map.addLayer({ id: LBL, type: "symbol", source: SRC, minzoom: 8.5, layout: {
    "text-field": "", "text-font": FONT, "text-size": 11, "text-allow-overlap": true,
  }, paint: { "text-color": "#1b1b1b" } });
  addLayerIds("ly-aq", [PT, LBL]);
  setMetric(metric);
}
function remove() {
  for (const id of [LBL, PT]) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SRC)) map.removeSource(SRC);
}

async function load() {
  const g = ++gen;
  try {
    const r = await fetch(`${API}/tables/${TABLE}/features?limit=500`, { credentials: "omit" });
    if (!r.ok) throw new Error(r.status);
    const fc = await r.json();
    if (g !== gen || !on) return;
    data = shape(fc);
    loadedAt = Date.now();
    draw();
    info();
  } catch (e) {
    if (g !== gen || !on) return;
    info("נתוני איכות האוויר לא נטענו כרגע מגרסאות לעם. ננסה שוב בעוד כמה דקות.");
  }
}

function setMetric(m) {
  metric = METRICS[m] ? m : "i";
  for (const b of document.querySelectorAll("#aq-metric button")) b.classList.toggle("on", b.dataset.m === metric);
  // the value, rounded: whole numbers from 10 up, one decimal below
  const k = metric;
  if (map.getLayer(LBL)) map.setLayoutProperty(LBL, "text-field", ["case", ["==", ["typeof", ["get", k]], "number"],
    ["number-format", ["get", k], { "max-fraction-digits": ["case", ["<", ["abs", ["get", k]], 10], 1, 0] }], ""]);
  info();
}

// the legend and the age of the data, under the toggle
function info(err) {
  const el = $("aq-info");
  if (!el) return;
  if (err) { el.textContent = err; el.hidden = false; return; }
  if (!data) { el.textContent = "טוען את התחנות..."; el.hidden = false; return; }
  const fs = data.features.map((f) => f.properties);
  const lv = new Map();
  for (const p of fs) if (p.lvl && p.i != null) {
    const x = lv.get(p.lvl) || { col: p.col, n: 0, top: -1e9 };
    x.n++; x.top = Math.max(x.top, p.i); lv.set(p.lvl, x);
  }
  const none = fs.filter((p) => p.i == null).length;
  const rows = [...lv.entries()].sort((a, b) => b[1].top - a[1].top)
    .map(([n, x]) => `<span class="aq-lg"><i style="background:${x.col}"></i>${esc(n)} (${x.n})</span>`);
  if (none) rows.push(`<span class="aq-lg"><i style="background:#9aa0a6"></i>אין מדד (${none})</span>`);
  const ts = fs.map((p) => p.t).filter(Boolean).sort((a, b) => b - a);
  const newest = ts[0];
  const old = newest && hours(newest) > STALE_H;
  const what = metric === "i" ? "המספר על התחנה הוא מדד איכות האוויר: 100 נקי, ומתחת ל-0 מזוהם."
    : `המספר על התחנה הוא ריכוז ${METRICS[metric]} (מק"ג למ"ק). הצבע נשאר לפי המדד.`;
  el.innerHTML = `<span class="aq-legend">${rows.join("")}</span>`
    + `<span class="${old ? "aq-old" : ""}">${fs.length} תחנות, מדידה אחרונה ${newest ? ago(newest) : "לא ידועה"}.</span> ${what}`;
  el.hidden = false;
}

function set(v) {
  on = !!v;
  $("ly-aq").checked = on;
  $("ly-aq-opts").hidden = !on;
  clearInterval(timer);
  if (on) {
    if (data) { draw(); info(); }
    else info();
    if (!data || Date.now() - loadedAt > EVERY) load();
    timer = setInterval(() => { if (!document.hidden) load(); }, EVERY);
  } else {
    gen++;
    remove();
    hide();
  }
}

// ---------- the click card ----------
export function hide() { const c = $("aq-card"); if (c) c.hidden = true; }
export function onMapClick(e) {
  if (!on || !map.getLayer(PT)) { hide(); return false; }
  const b = 8, pt = e.point;
  const hit = map.queryRenderedFeatures([[pt.x - b, pt.y - b], [pt.x + b, pt.y + b]], { layers: [PT] });
  if (!hit.length) { hide(); return false; }
  const p = data.features[hit[0].id] ? data.features[hit[0].id].properties : hit[0].properties;
  const row = ([k, n]) => p[k] == null ? "" : `<tr><td>${n}${k === p.key ? ' <b class="aq-key">קובע</b>' : ""}</td><td>${fmt(p[k])} ${esc(p[k + "u"]).replace("deg", "°")}</td></tr>`;
  const polls = POLL.map(row).join(""), mets = MET.map(row).join("");
  const idx = p.i == null ? "<p>אין לתחנה הזו מדד כרגע.</p>"
    : `<p class="aq-idx"><i style="background:${p.col}"></i><b>${fmt(p.i)}</b> ${esc(p.lvl)}</p>`;
  $("aq-card").innerHTML = `<div dir="rtl"><b>איכות אוויר: ${esc(p.name)}</b>${p.city && p.city !== p.name ? `, ${esc(p.city)}` : ""}`
    + idx
    + `<p class="fine${p.old ? " aq-old" : ""}">מדידה ${p.t ? ago(p.t) : "בזמן לא ידוע"}${p.old ? " (מדידה ישנה)" : ""}. מפעילה: ${esc(p.owner) || "לא ידוע"}.</p>`
    + (polls ? `<table class="aq-t">${polls}</table>` : "")
    + (mets ? `<table class="aq-t">${mets}</table>` : "")
    + `<p class="fine">מדד איכות האוויר של המשרד להגנת הסביבה: 100 הוא אוויר נקי, וככל שהוא יורד (גם מתחת ל-0) האוויר מזוהם יותר. "קובע" הוא המזהם שקבע את המדד. `
    + `<a href="https://air.sviva.gov.il" target="_blank" rel="noopener">לאתר הניטור ↗</a></p></div>`;
  $("aq-card").hidden = false;
  return true;
}

// ---------- link state ----------
export function getState() {
  if (!on) return null;
  return metric !== "i" ? { v: metric } : { on: 1 };
}
export function setState(s) {
  if (!$("ly-aq")) return;
  if (s.v != null) metric = METRICS[s.v] ? String(s.v) : "i";
  set(true);
  setMetric(metric);
}

export function init(m) {
  map = m;
  $("ly-aq").onchange = (e) => { set(e.target.checked); touch(); };
  for (const b of document.querySelectorAll("#aq-metric button")) b.onclick = () => { setMetric(b.dataset.m); touch(); };
  map.on("styledata", () => { if (on && data && !map.getSource(SRC)) draw(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && on && Date.now() - loadedAt > EVERY) load(); });
}

/** The stations as drawn, for the download of what the map shows (viewexport.js). */
export const forCut = () => (data ? { credit: CREDIT, features: data.features.map((f) => {
  const p = f.properties, o = { "תחנה": p.name, "עיר": p.city, "מפעיל": p.owner, "זמן המדידה": p.t ? new Date(p.t).toISOString() : "", "מדד איכות אוויר": p.i, "דרגת המדד": p.lvl, "המזהם הקובע": p.key };
  for (const [k, l] of POLL.concat(MET)) if (p[k] != null) o[l + (p[k + "u"] ? ` (${p[k + "u"]})` : "")] = p[k];
  return { type: "Feature", geometry: f.geometry, properties: o };
}) } : null);
