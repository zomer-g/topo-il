// Public weather stations (Netatmo): the latest temperature and humidity of each
// station, as dots coloured by temperature, with the value written beside them
// when zoomed in. The server reads Netatmo every 20 minutes (server/weather.py);
// the layer asks again every 5 minutes while it is on. Layers panel checkbox
// "l-weather", link layer key "w".
import { $ } from "./util.js";

const SRC = "x-wx", OLD = 3 * 3600;   // readings older than 3 hours are left out
let map, timer = null, popup = null, last = null, count = 0;

const ago = (s) => {
  const m = Math.max(0, Math.round((Date.now() / 1000 - s) / 60));
  return m < 1 ? "עכשיו" : m < 60 ? `לפני ${m} דק'` : `לפני ${Math.floor(m / 60)} שע' ו-${m % 60} דק'`;
};

function geojson(d) {
  const now = Date.now() / 1000;
  return {
    type: "FeatureCollection",
    features: d.s.filter((s) => now - s[5] < OLD && s[3] > -30 && s[3] < 60).map((s) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [s[0], s[1]] },
      properties: { alt: s[2], t: s[3], h: s[4], ts: s[5], lbl: Math.round(s[3]) + "°" },
    })),
  };
}

function info() {
  const el = $("wx-info");
  if (!el) return;
  if (!last) { el.textContent = "טוען תחנות..."; return; }
  if (!last.t) { el.textContent = "אין עדיין נתונים מהשרת."; return; }
  el.textContent = `${count.toLocaleString("he-IL")} תחנות, עודכן ${ago(last.t)}. מקור: Netatmo, תחנות ביתיות ציבוריות.`;
}

async function load() {
  try {
    const r = await fetch("/api/weather/stations");
    if (!r.ok) throw new Error(r.status);
    last = await r.json();
    const g = geojson(last);
    count = g.features.length;
    map.getSource(SRC).setData(g);
  } catch (e) {
    console.warn("weather", e);
  }
  info();
}

function show(on) {
  for (const id of ["x-wx-dot", "x-wx-lbl"]) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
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
    attribution: '<a href="https://weathermap.netatmo.com" target="_blank" rel="noopener">Netatmo</a>' });
  map.addLayer({
    id: "x-wx-dot", type: "circle", source: SRC, layout: { visibility: "none" },
    paint: {
      "circle-color": TEMP_COLOR,
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, 4, 11, 7, 15, 10],
      "circle-stroke-color": "rgba(20,25,22,.75)", "circle-stroke-width": 1.5,
      "circle-pitch-alignment": "map",
    },
  });
  map.addLayer({
    id: "x-wx-lbl", type: "symbol", source: SRC, minzoom: 9, layout: {
      visibility: "none", "text-field": ["get", "lbl"], "text-size": 13, "text-offset": [0, -1.2],
      "text-font": ["Noto Sans Regular"], "text-allow-overlap": false,
    },
    paint: { "text-color": "#1d2420", "text-halo-color": "rgba(255,255,255,.9)", "text-halo-width": 1.5 },
  });
  map.on("mouseenter", "x-wx-dot", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "x-wx-dot", () => (map.getCanvas().style.cursor = ""));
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
  if (!f) return false;
  const p = f.properties;
  const row = (k, v) => `<dt>${k}</dt><dd>${v}</dd>`;
  popup && popup.remove();
  popup = new maplibregl.Popup({ closeButton: true, maxWidth: "240px", className: "wx-pop" })
    .setLngLat(f.geometry.coordinates)
    .setHTML(`<div dir="rtl"><div class="wx-t">${(+p.t).toFixed(1)}°</div><dl>` +
      (p.h !== "null" && p.h != null ? row("לחות", `${p.h}%`) : "") +
      (p.alt !== "null" && p.alt != null ? row("גובה התחנה", `${Math.round(p.alt)} מ'`) : "") +
      row("נמדד", ago(+p.ts)) + `</dl><p class="fine">תחנה ביתית ציבורית של Netatmo. המיקום מוצג בקירוב.</p></div>`)
    .addTo(map);
  return true;
}
