// Railways on the ground (Guy, 2027-01-01: the bridges and the tunnels showed, and between them the map looked empty).
//   in use    the base map's own tracks, which it draws as a pale hair, in the width and the colours of a railway's deck in
//             bridges.js, so that a track goes on over its bridge; farther out a thin line;
//   building  tracks under construction, which the base map leaves out: /api/rails (server/rails.py), dashed in a colour of
//             their own, with "בבנייה" in the name and in the card. Parts in a tunnel are thinner. Where a bridge that is
//             drawn from its plan stands over them (`o`), and the slope that comes down from it (`up`), bridges.js draws
//             those in the air and the line on the ground goes.
// None of the ids starts with "x-", so the switch of roads and names (applyBase in main.js) turns all of them off too.
import { $, UNDER_BRIDGES } from "./util.js";
import { CREDIT, esc, flatAt, go } from "./tunnels.js";

const MPP0 = 40075016.7 * Math.cos(31.8 * Math.PI / 180) / 512;
/** Half the width of a railway's bed in metres, the least of it in pixels, and the shares of it that are its light middle and its dark line. */
export const BED = { rail: 2.4, transit: 2 }, LEAST = 1.7, LIGHT = 0.6, DARK = 0.3;
export const VIOLET = "#6d3fa8", EDGE = "#858589", STONE = "#e6e3de", STEEL = "#55555c";
/** The drawn width in pixels (times `f`) as a style rule: a hair far out, LEAST from zoom 13.5, and its real width once that is more. */
export function width(half, f = 1, far = true) {
  const turn = Math.log2(LEAST * MPP0 / half), least = 2 * LEAST * f, yard = (v, y) => ["case", ["has", "service"], y, v];
  return ["interpolate", ["exponential", 2], ["zoom"], ...(far ? [8, yard(0.6, 0), 11, yard(1, 0.3)] : []), 13, yard(2 * f, 0.6 * f), 13.5, yard(least, 0.9 * f), turn, yard(least, 1.9 * f), 20, 2 * half * 2 ** 20 / MPP0 * f];
}
const KINDS = ["road", "bridge"].flatMap((w) => ["major", "transit"].map((k) => [`${w}_${k}_rail`, k === "major" ? BED.rail : BED.transit]));
const far = (photo) => ["interpolate", ["linear"], ["zoom"], 12.5, photo ? "#dfe6f0" : "#7c7f86", 13.5, EDGE];
/** Before the map is made (buildStyle in main.js), ahead of bridges.style, which copies the bridges among them. */
export function style(s, photo) {
  s.layers = s.layers.flatMap((l) => {
    const k = KINDS.find(([id]) => l.id === id || l.id === id + "_hatching");
    if (!k) return [l];
    if (l.id !== k[0]) return [];       // the ties of the base map: a middle and a line come in their place
    const layer = (id, paint, minzoom) => ({ ...l, id, ...(minzoom ? { minzoom } : {}), layout: { ...l.layout, "line-cap": "butt", "line-join": "round" }, paint });
    return [layer(l.id, { "line-color": far(photo), "line-width": width(k[1]) }),
      layer(l.id + "_bed", { "line-color": STONE, "line-width": width(k[1], LIGHT, false) }, 13),
      layer(l.id + "_line", { "line-color": STEEL, "line-width": width(k[1], DARK, false) }, 13)];
  });
}

// ---------- under construction ----------
let map = null, hooks = {}, T = null, asked = null, air = false;
const LINES = ["rail_build_bed", "rail_build_line", "rail_build_deep"], NAME = "rail_build_name";
const KIND = { rail: "מסילת רכבת", light: "רכבת קלה", funicular: "רכבל על מסילה" };
const LOOK = { map: [VIOLET, "rgba(255,255,255,.85)", "#5a2f92", "rgba(255,255,255,.95)"], photo: ["#e3ccff", "rgba(40,20,70,.6)", "#5a2f92", "rgba(255,255,255,.95)"] };
/** The answer of the server, or null while it has none. */
export function load() {
  return asked || (asked = fetch("/api/rails?v=2").then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (!d || !d.ready) return null;
    T = d.t;
    const f = T.map((t) => ({ type: "Feature", properties: { id: t.id, deep: !!t.t, over: !!t.o, n: (t.n || KIND[t.k] || "מסילה") + " (בבנייה)" }, geometry: { type: "LineString", coordinates: t.p } }));
    map.addSource("x-rail", { type: "geojson", data: { type: "FeatureCollection", features: f } });
    const vis = { visibility: hooks.roads() ? "visible" : "none" }, up = ["!", ["get", "deep"]];
    const w = (k) => ["interpolate", ["exponential", 2], ["zoom"], 9, 1.4 * k, 13.5, 3.4 * k, 15.5, 3.6 * k, 20, 76 * k];
    const line = (id, filter, paint, minzoom = 9) => map.addLayer({ id, type: "line", source: "x-rail", minzoom, filter, layout: { ...vis, "line-join": "round" }, paint }, UNDER_BRIDGES);
    line(LINES[0], up, { "line-width": w(1) }, 11);
    line(LINES[1], up, { "line-width": w(0.55), "line-dasharray": [3, 2] });
    line(LINES[2], ["get", "deep"], { "line-width": w(0.35), "line-dasharray": [2, 4] });
    const order = map.getLayersOrder(), at = order[order.indexOf("tunnel_no_labels") + 1];
    map.addLayer({ id: NAME, type: "symbol", source: "x-rail", minzoom: 12, filter: ["!", ["get", "over"]], layout: { ...vis, "symbol-placement": "line", "symbol-spacing": 350, "text-field": ["get", "n"], "text-font": ["Noto Sans Regular"], "text-size": 11.5, "text-offset": [0, 1.1], "text-padding": 20 }, paint: { "text-halo-width": 1.5 } }, at);
    tint(hooks.photo());
    return d;
  }).catch(() => { asked = null; return null; }));
}
/** The colours that fit the base map (applyBase in main.js, before bridges.tint). */
export function tint(photo) {
  if (!map) return;
  for (const [id] of KINDS) if (map.getLayer(id)) map.setPaintProperty(id, "line-color", far(photo));
  if (!map.getLayer(LINES[0])) return;
  const [line, bed, name, halo] = LOOK[photo ? "photo" : "map"];
  for (const id of LINES) map.setPaintProperty(id, "line-color", id === LINES[0] ? bed : line);
  map.setPaintProperty(NAME, "text-color", name); map.setPaintProperty(NAME, "text-halo-color", halo);
  raised(air);
}
/** Whether the bridges of the plans stand in the air now, from zoom 13 to 13.5: the line on the ground below them goes. */
export function raised(v) {
  air = v;
  if (!map || !map.getLayer(LINES[0])) return;
  const o = v ? ["interpolate", ["linear"], ["zoom"], 13, 1, 13.5, ["case", ["get", "over"], 0, 1]] : 1;
  for (const id of LINES) map.setPaintProperty(id, "line-opacity", o);
}
export function hide() { $("rail-card").hidden = true; }
/** After the bridges' click: a deck that answered it comes first. */
export function onMapClick(e) {
  hide();
  if (!T || !$("brg-card").hidden || !$("tun-card").hidden) return;
  const id = flatAt(map, e.point, LINES.slice(1)), t = id && T.find((x) => x.id === id);
  if (!t) return;
  $("rail-card-body").innerHTML = `<b>${esc(t.n || KIND[t.k] || "מסילה")}</b><div class="brg-basis"><b>בבנייה</b><p>לפי OpenStreetMap המסילה הזאת עוד לא בשימוש. התוואי עשוי להשתנות.</p></div>` +
    `<dl><dt>סוג</dt><dd>${(KIND[t.k] || "מסילה") + (t.t ? ", במנהרה" : t.b ? ", על גשר" : "")}</dd>` + (t.d ? `<dt>פתיחה צפויה, כפי שנכתב ב-OpenStreetMap</dt><dd><bdi>${esc(t.d)}</bdi></dd>` : "") + "</dl>" +
    `<p class="osm-src"><b>מקור התצוגה</b><br>התוואי מ-OpenStreetMap, מפה חופשית שמתנדבים מעדכנים, דרך גרסאות לעם. ${go("https://www.openstreetmap.org/way/" + +t.id, "הקטע ב-OpenStreetMap")}<br>${go("/help#rails", "איך זה מוצג")}</p><p class="fine">${CREDIT}</p>`;
  $("rail-card").hidden = false;
}
export function init(m, h) {
  map = m; hooks = h;
  $("rail-card-x").onclick = hide;
  const near = () => { if (map.getZoom() >= 8.5) load(); if (asked) map.off("moveend", near); };
  map.on("moveend", near); map.once("idle", near);
}
