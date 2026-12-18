// Weather stations: the latest temperature and humidity of each station, as dots
// coloured by temperature, with the value written beside them when zoomed in.
// Two sources: the Israel Meteorological Service's own stations (IMS, larger dots
// with a dark ring, names) and public Netatmo home stations (small dots).
// The server reads IMS every 10 minutes and Netatmo every 20 (server/weather.py);
// the layer asks again every 5 minutes while it is on. Layers panel checkbox
// "l-weather", link layer key "w".
import { $ } from "./util.js";

// in another site's iframe (/embed) only the IMS stations: Netatmo data stays on our own site
const EMBED = !!window.TOPO_EMBED;

const SRC = "x-wx", OLD = 3 * 3600;   // readings older than 3 hours are left out
let map, timer = null, popup = null, last = null, count = 0, countIms = 0;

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
    properties: { alt: s[2], t: s[3], h: s[4], ts: s[5], ims: ims ? 1 : 0, name: s[6] || "",
      lbl: Math.round(s[3]) + "°" },
  });
  // IMS last, so they are drawn on top
  return { type: "FeatureCollection",
    features: [...(d.s || []).filter(ok).map((s) => f(s, false)), ...(d.i || []).filter(ok).map((s) => f(s, true))] };
}

function info() {
  const el = $("wx-info");
  if (!el) return;
  if (!last) { el.textContent = "טוען תחנות..."; return; }
  if (!last.t && !last.ti) { el.textContent = "אין עדיין נתונים מהשרת."; return; }
  el.textContent = EMBED ? `${countIms} תחנות של השירות המטאורולוגי. עודכן ${ago(last.ti)}.` : `${countIms} תחנות של השירות המטאורולוגי (עיגול גדול עם מסגרת) ו-${count - countIms} תחנות ביתיות של Netatmo. עודכן ${ago(Math.max(last.t, last.ti))}.`;
}

async function load() {
  try {
    const r = await fetch(EMBED ? "/api/weather/stations?ims=1" : "/api/weather/stations");
    if (!r.ok) throw new Error(r.status);
    last = await r.json();
    const g = geojson(last);
    count = g.features.length;
    countIms = g.features.filter((f) => f.properties.ims).length;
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
      : '<a href="https://ims.gov.il" target="_blank" rel="noopener">השירות המטאורולוגי</a> | <a href="https://weathermap.netatmo.com" target="_blank" rel="noopener">Netatmo</a>' });
  map.addLayer({
    id: "x-wx-dot", type: "circle", source: SRC, layout: { visibility: "none" },
    paint: {
      "circle-color": TEMP_COLOR,
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, ["case", ["==", ["get", "ims"], 1], 6, 4],
        11, ["case", ["==", ["get", "ims"], 1], 10, 7], 15, ["case", ["==", ["get", "ims"], 1], 13, 10]],
      "circle-stroke-color": ["case", ["==", ["get", "ims"], 1], "#1d2420", "rgba(20,25,22,.6)"],
      "circle-stroke-width": ["case", ["==", ["get", "ims"], 1], 3, 1.2],
      "circle-pitch-alignment": "map",
    },
  });
  map.addLayer({
    id: "x-wx-lbl", type: "symbol", source: SRC, layout: {
      visibility: "none", "symbol-sort-key": ["-", 1, ["get", "ims"]],
      "text-field": ["step", ["zoom"], ["case", ["==", ["get", "ims"], 1], ["get", "lbl"], ""],
        9, ["case", ["==", ["get", "ims"], 1], ["concat", ["get", "lbl"], " ", ["get", "name"]], ["get", "lbl"]]],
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
  card.innerHTML = (`<div dir="rtl">${p.name ? `<b>${String(p.name).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]))}</b>` : ""}<div class="wx-t">${(+p.t).toFixed(1)}°</div><dl>` +
      (p.h !== "null" && p.h != null ? row("לחות", `${Math.round(+p.h)}%`) : "") +
      (p.alt !== "null" && p.alt != null ? row("גובה התחנה", `${Math.round(p.alt)} מ'`) : "") +
      row("נמדד", ago(+p.ts)) + `</dl><p class="fine">${+p.ims
        ? "תחנה של השירות המטאורולוגי (מדידה תקנית, 10 דקות)."
        : "תחנה ביתית ציבורית של Netatmo. המיקום מוצג בקירוב, והדיוק תלוי בהצבת החיישן."}</p></div>`);
  card.hidden = false;
  return true;
}
