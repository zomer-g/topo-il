// Weather stations: the latest temperature and humidity of each station, as dots
// coloured by temperature, with the value written beside them when zoomed in.
// Three sources: the Israel Meteorological Service's own stations (IMS, larger dots
// with a dark ring, names), the Ministry of Agriculture's agro-meteorological stations
// (agrometeorology.co.il, a green ring, names; not in embeds) and public Netatmo home
// stations (small dots). Property `ims`: 0 Netatmo, 1 IMS, 2 agriculture.
// The server reads IMS every 10 minutes and Netatmo every 20 (server/weather.py);
// the layer asks again every 5 minutes while it is on. Layers panel checkbox
// "l-weather", link layer key "w".
import { $, aspectName } from "./util.js";

// in another site's iframe (/embed) only the IMS stations: Netatmo data stays on our own site
const EMBED = !!window.TOPO_EMBED;

const SRC = "x-wx", OLD = 3 * 3600;   // readings older than 3 hours are left out
let map, timer = null, popup = null, last = null, count = 0, countIms = 0, countAgro = 0;

const ago = (s) => {
  const m = Math.max(0, Math.round((Date.now() / 1000 - s) / 60));
  return m < 1 ? "עכשיו" : m < 60 ? `לפני ${m} דק'` : `לפני ${Math.floor(m / 60)} שע' ו-${m % 60} דק'`;
};

function geojson(d) {
  const now = Date.now() / 1000;
  const ok = (s) => now - s[5] < OLD && s[3] > -30 && s[3] < 60;
  const f = (s, ims) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [s[0], s[1]] },
    properties: { alt: s[2], t: s[3], h: s[4], ts: s[5], ims, name: s[6] || "", tag: s[7] || "",
      lbl: Math.round(s[3]) + "°" },
  });
  // IMS last, so they are drawn on top
  return { type: "FeatureCollection",
    features: [...(d.s || []).filter(ok).map((s) => f(s, 0)), ...(EMBED ? [] : (d.a || []).filter(ok).map((s) => f(s, 2))),
      ...(d.i || []).filter(ok).map((s) => f(s, 1))] };
}

function info() {
  const el = $("wx-info");
  if (!el) return;
  if (!last) { el.innerHTML = '<p class="fine">טוען תחנות...</p>'; return; }
  if (!last.t && !last.ti && !last.ta) { el.innerHTML = '<p class="fine">אין עדיין נתונים מהשרת.</p>'; return; }
  // the key: what each kind of circle is, in plain words, then the colour scale
  const kind = (cls, name, what, n) => `<li><i class="wx-k ${cls}"></i><span><b>${name}</b> <small>(${n})</small><br>${what}</span></li>`;
  const rows = [kind("wx-k-ims", "השירות המטאורולוגי", "תחנות רשמיות ומכוילות של המדינה, מדידה כל 10 דקות", countIms)];
  if (!EMBED) {
    rows.push(kind("wx-k-agro", "משרד החקלאות", "תחנות מזג אוויר בשטחים חקלאיים (השירות המטאורולוגי החקלאי), מדידה כל 10 דקות", countAgro));
    rows.push(kind("wx-k-home", "תחנות ביתיות (Netatmo)", "חיישנים של אנשים פרטיים בחצר או במרפסת. יש הרבה, אבל פחות מדויקים", count - countIms - countAgro));
  }
  const stops = [[-5, "#3b4cc0"], [5, "#6f92f3"], [12, "#aac7fd"], [18, "#f7f7f7"], [24, "#f5b294"], [30, "#e7745b"], [38, "#b40426"]];
  el.innerHTML = `<ul class="wx-kinds">${rows.join("")}</ul>` +
    `<div class="wx-scale"><span>קר</span><i style="background:linear-gradient(to left,${stops.map((s) => s[1]).join(",")})"></i><span>חם</span></div>` +
    `<div class="wx-ticks">${stops.filter((_, i) => i % 2 === 0).map((s) => `<span>${s[0]}°</span>`).join("")}</div>` +
    `<p class="fine">צבע העיגול הוא הטמפרטורה, והמספר לידו במעלות. לחיצה על תחנה (במצב חקירה) פותחת את כל המדידות שלה. עודכן ${ago(Math.max(last.t, last.ti, last.ta || 0))}.</p>`;
}

async function load() {
  try {
    const r = await fetch(EMBED ? "/api/weather/stations?ims=1" : "/api/weather/stations");
    if (!r.ok) throw new Error(r.status);
    last = await r.json();
    const g = geojson(last);
    count = g.features.length;
    countIms = g.features.filter((f) => f.properties.ims === 1).length;
    countAgro = g.features.filter((f) => f.properties.ims === 2).length;
    map.getSource(SRC).setData(g);
  } catch (e) {
    console.warn("weather", e);
  }
  info();
}

// MapLibre runs a feature query (4 GPU read-backs over 3D terrain) on every mouse move
// for each layer with mouseenter/mouseleave listeners, even a hidden one, so they are
// attached only while the stations show (docs/perf-audit.md #3)
const cursorOn = () => (map.getCanvas().style.cursor = "pointer");
const cursorOff = () => (map.getCanvas().style.cursor = "");
let shown = false;

function show(on) {
  if (on === shown) return;      // init and the link's sync may both ask; load once
  shown = on;
  for (const id of ["x-wx-dot", "x-wx-lbl"]) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  map[on ? "on" : "off"]("mouseenter", "x-wx-dot", cursorOn);
  map[on ? "on" : "off"]("mouseleave", "x-wx-dot", cursorOff);
  $("wx-info").hidden = !on;
  clearInterval(timer);
  timer = null;
  if (!on) { popup && popup.remove(); return; }
  info();
  load();
  timer = setInterval(load, 5 * 60 * 1000);
}

const TEMP_COLOR = ["interpolate", ["linear"], ["get", "t"],
  -5, "#3b4cc0", 5, "#6f92f3", 12, "#aac7fd", 18, "#f7f7f7", 24, "#f5b294", 30, "#e7745b", 38, "#b40426"];

export function init(m) {
  map = m;
  map.addSource(SRC, { type: "geojson", data: { type: "FeatureCollection", features: [] },
    attribution: EMBED ? 'מקור: <a href="https://ims.gov.il" target="_blank" rel="noopener">השירות המטאורולוגי</a> (השירות אינו אחראי לפרסום)'
      : '<a href="https://ims.gov.il" target="_blank" rel="noopener">השירות המטאורולוגי</a> | <a href="https://www.agrometeorology.co.il/MeasuredStationsScreen" target="_blank" rel="noopener">משרד החקלאות, השירות המטאורולוגי החקלאי</a> | <a href="https://weathermap.netatmo.com" target="_blank" rel="noopener">Netatmo</a>' });
  map.addLayer({
    id: "x-wx-dot", type: "circle", source: SRC, layout: { visibility: "none" },
    paint: {
      "circle-color": TEMP_COLOR,
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, ["match", ["get", "ims"], 1, 6, 2, 5.5, 4],
        11, ["match", ["get", "ims"], 1, 10, 2, 9, 7], 15, ["match", ["get", "ims"], 1, 13, 2, 12, 10]],
      "circle-stroke-color": ["match", ["get", "ims"], 1, "#1d2420", 2, "#2e7d32", "rgba(20,25,22,.6)"],
      "circle-stroke-width": ["match", ["get", "ims"], 1, 3, 2, 3, 1.2],
      "circle-pitch-alignment": "map",
    },
  });
  map.addLayer({
    id: "x-wx-lbl", type: "symbol", source: SRC, layout: {
      visibility: "none", "symbol-sort-key": ["match", ["get", "ims"], 1, 0, 2, 1, 2],
      "text-field": ["step", ["zoom"], ["case", [">=", ["get", "ims"], 1], ["get", "lbl"], ""],
        9, ["case", [">=", ["get", "ims"], 1], ["concat", ["get", "lbl"], " ", ["get", "name"]], ["get", "lbl"]]],
      "text-size": 13, "text-offset": [0, -1.3], "text-anchor": "bottom",
      "text-font": ["Noto Sans Regular"], "text-allow-overlap": false,
    },
    paint: { "text-color": "#1d2420", "text-halo-color": "rgba(255,255,255,.9)", "text-halo-width": 1.5 },
  });
  const box = $("l-weather");
  box.addEventListener("change", () => show(box.checked));
  if (box.checked) show(true);
}

/** Re-apply after the link turned the checkbox on or off. */
export const sync = () => show($("l-weather").checked);

/** A click on a station opens its card; true when it took the click. */
export function onMapClick(e) {
  if (!$("l-weather").checked) return false;
  const f = map.queryRenderedFeatures(e.point, { layers: ["x-wx-dot"] })[0];
  const card = $("wx-card");
  if (!f) { card.hidden = true; return false; }
  const p = f.properties;
  const row = (k, v) => `<dt>${k}</dt><dd>${v}</dd>`;
  // the station's card is part of the explore panel, under the point (one card for a click)
  popup && popup.remove();
  if (+p.ims === 2) { agroCard(card, p); return true; }
  card.innerHTML = (`<div dir="rtl">${p.name ? `<b>${String(p.name).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]))}</b>` : ""}<div class="wx-t">${(+p.t).toFixed(1)}°</div><dl>` +
      (p.h !== "null" && p.h != null ? row("לחות", `${Math.round(+p.h)}%`) : "") +
      (p.alt !== "null" && p.alt != null ? row("גובה התחנה", `${Math.round(p.alt)} מ'`) : "") +
      row("נמדד", ago(+p.ts)) + `</dl><p class="fine">${+p.ims
        ? "תחנה של השירות המטאורולוגי (מדידה תקנית, 10 דקות)."
        : "תחנה ביתית ציבורית של Netatmo. המיקום מוצג בקירוב, והדיוק תלוי בהצבת החיישן."}</p></div>`);
  card.hidden = false;
  return true;
}

const escH = (v) => String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const n1 = (v, d = 1) => (typeof v === "number" && Number.isFinite(v) ? (Math.round(v * 10 ** d) / 10 ** d || 0).toLocaleString("he-IL") : null);

// A Ministry of Agriculture station: the map has whole numbers, the card asks our server
// for the station's full latest reading (decimals, wind, rain since midnight)
let agroReq = 0;
async function agroCard(card, p) {
  const row = (k, v) => (v == null ? "" : `<dt>${k}</dt><dd>${v}</dd>`);
  const head = `<b>${escH(p.name || "")}</b>`;
  const foot = `<p class="fine">תחנה של השירות המטאורולוגי החקלאי במשרד החקלאות (מדידה כל 10 דקות). ` +
    `<a href="https://www.agrometeorology.co.il/MeasuredStationsScreen" target="_blank" rel="noopener">באתר המקור ↗</a>.</p>`;
  card.innerHTML = `<div dir="rtl">${head}<div class="wx-t">${Math.round(+p.t)}°</div><p class="fine">טוען את המדידה המלאה...</p>${foot}</div>`;
  card.hidden = false;
  const my = ++agroReq;
  let d = null;
  try {
    const r = await fetch(`/api/weather/agro/${encodeURIComponent(p.tag)}`);
    if (r.ok) d = await r.json();
  } catch { /* the map's own numbers stay */ }
  if (my !== agroReq || card.hidden) return;
  if (!d) {
    card.innerHTML = `<div dir="rtl">${head}<div class="wx-t">${Math.round(+p.t)}°</div><dl>` +
      row("לחות", p.h !== "null" && p.h != null ? `${Math.round(+p.h)}%` : null) + row("נמדד", ago(+p.ts)) + `</dl>${foot}</div>`;
    return;
  }
  const wind = d.monWS != null ? `${n1(d.monWS)} קמ"ש` + (d.monWD != null ? ` מ${aspectName(d.monWD)}` : "") : null;
  card.innerHTML = `<div dir="rtl">${head}<div class="wx-t">${n1(d.monT)}°</div><dl>` +
    row("לחות", d.monRH != null ? `${Math.round(d.monRH)}%` : null) +
    row("נקודת טל", d.DewPoint != null ? `${n1(d.DewPoint)}°` : null) +
    row("רוח", wind) +
    row("גשם מחצות", d.SumPrec != null ? `${n1(d.SumPrec)} מ"מ` : null) +
    row("גשם ב-10 הדקות האחרונות", d.monPREC10 ? `${n1(d.monPREC10)} מ"מ` : null) +
    row("קרינה", d.monRAD != null ? `${Math.round(d.monRAD)} וואט למ"ר` : null) +
    row("גובה התחנה", d.alt != null ? `${Math.round(d.alt)} מ'` : null) +
    row("נמדד", d.ts ? ago(d.ts) : null) + `</dl>${foot}<div class="wx-hist"></div></div>`;
  // its history: the daily summaries OVER keeps, under the station's daily twin
  const hist = card.querySelector(".wx-hist");
  if (!d.daily) {
    hist.innerHTML = '<p class="fine">לתחנה הזאת אין סיכומים יומיים בגרסאות לעם, ולכן אין כאן היסטוריה.</p>';
    return;
  }
  try {
    const agromet = await import("./agromet.js");
    if (my !== agroReq || !hist.isConnected) return;
    agromet.mount(hist, { "מזהה תחנה": d.daily.id, "שם תחנה": d.daily.name, "סוג תחנה": "יומי" });
  } catch { /* the live reading stays */ }
}

/** The official stations, for the download of what the map shows (viewexport.js); never the Netatmo ones, whose terms do not allow it. */
export const forCut = () => (last ? { features: geojson(last).features.filter((f) => f.properties.ims > 0).map((f) => {
  const p = f.properties;
  return { type: "Feature", geometry: f.geometry, properties: { "תחנה": p.name, "מקור": p.ims === 1 ? "השירות המטאורולוגי" : "משרד החקלאות", "טמפרטורה (מעלות)": p.t, "לחות יחסית (%)": p.h, "גובה (מ')": p.alt, "זמן המדידה": new Date(p.ts * 1000).toISOString() } };
}) } : null);
