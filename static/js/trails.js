// Marked trails from OpenStreetMap: hiking and bike route relations, coloured by their marks.
// Layers panel "שבילים מסומנים" (#ly-mt), link key "mt". Tiles are our own vector PMTiles
// (pipeline/16_marked_trails.py), served by app.py as /trails/{ver}/{z}/{x}/{y}.pbf; /api/meta
// gives their URL as "trails", and while it is null the toggle stays hidden.
//
// Drawn like the marks in the field: a white band with the colour in its middle, on a thin
// dark edge so white and yellow show on any base. A path carrying two marks (say the Israel
// Trail and a local green one) has one feature per mark, offset side by side (property o, in
// mark widths). Bike routes are dashed. As on the marked-trails maps, a path is one line and a
// dirt road or a road (the tile's hw) two: from about z12.5 its core is wider and a white line
// (x-mt-gap) runs down its middle. z8-9 tiles hold only national and regional routes.
// In explore, a click shows the routes under it in the explore panel (#mt-card).
import { $, UNDER_BRIDGES } from "./util.js";
import { touch } from "./state.js";

const SRC = "x-mt";
export const IDS = ["x-mt-edge", "x-mt-band", "x-mt-walk", "x-mt-bike", "x-mt-gap"];
const OSM = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© תורמי OpenStreetMap</a>';
const NONE = "#6d6d6d";

// the pipeline's colours, with their Hebrew names (legend and card)
const COLOURS = [
  ["#d7262b", "אדום"], ["#1f63c6", "כחול"], ["#1e9a3d", "ירוק"], ["#222222", "שחור"], ["#f08a00", "כתום"],
  ["#8e3bb8", "סגול"], ["#f2c200", "צהוב"], ["#8b3a1f", "חום"], ["#8b5a2b", "חום"], ["#1cb3c8", "תכלת"],
  ["#5aa9e6", "תכלת"], ["#e75ca8", "ורוד"], ["#808080", "אפור"], ["#ffffff", "לבן"], ["#13662a", "ירוק כהה"], ["#1d2f6f", "כחול כהה"],
];
const COLOUR_HE = Object.fromEntries(COLOURS);
const ROUTE_HE = { hiking: "שביל הליכה", foot: "שביל רגלי", mtb: "שביל אופני הרים", bicycle: "שביל אופניים" };
const NET_HE = { iwn: "שביל בינלאומי", nwn: "שביל ארצי", rwn: "שביל אזורי", lwn: "שביל מקומי",
  icn: "שביל אופניים בינלאומי", ncn: "שביל אופניים ארצי", rcn: "שביל אופניים אזורי", lcn: "שביל אופניים מקומי" };
const OP_HE = { itc: "הוועדה לשבילי ישראל", kkl: 'קק"ל', rtg: "רשות הטבע והגנים", inpa: "רשות הטבע והגנים" };
const HW_HE = { path: "שביל", track: "דרך עפר", footway: "שביל להולכי רגל", cycleway: "שביל אופניים", steps: "מדרגות",
  bridleway: "שביל רכיבה על סוסים", residential: "רחוב", service: "דרך שירות", unclassified: "כביש", tertiary: "כביש",
  secondary: "כביש", living_street: "רחוב", pedestrian: "מדרחוב" };
const SAC_HE = { hiking: "הליכה קלה", mountain_hiking: "הליכת הרים", demanding_mountain_hiking: "הליכת הרים קשה",
  alpine_hiking: "טיפוס קל", demanding_alpine_hiking: "טיפוס", difficult_alpine_hiking: "טיפוס קשה" };
const MTB_HE = ["קל מאוד, דרך חלקה", "קל", "בינוני", "קשה", "קשה מאוד", "קיצוני", "קיצוני"];
const VIS_HE = { excellent: "מצוין", good: "טוב", intermediate: "בינוני", bad: "גרוע", horrible: "גרוע מאוד", no: "אין שביל נראה לעין" };

let map = null, meta = null, on = false, kind = "a";

// widths of one mark (the coloured core) by zoom; the band adds white on both sides.
// CORE2 and GAP: the core of a mark on a road, and the white line that makes it two lines
const Z = [8, 11, 12, 13, 14, 17];
const CORE = [1.1, 2, 2.3, 2.7, 3, 5], PAD = [0.7, 1.2, 1.4, 1.7, 1.9, 2.8];
const CORE2 = [1.1, 2, 2.5, 4.2, 5.4, 9], GAP = [0, 0, 0, 1.4, 2, 3.8];
const PATHS = ["path", "footway", "steps", "bridleway", "cycleway", "pedestrian"];
const ONE = ["in", ["coalesce", ["get", "hw"], "path"], ["literal", PATHS]];
const curve = (f) => ["interpolate", ["linear"], ["zoom"], ...Z.flatMap((z, i) => [z, f(i)])];
const width = (extra) => curve((i) => ["case", ONE, CORE[i] + extra(i), CORE2[i] + extra(i)]);
const offset = () => curve((i) => ["*", ["get", "o"], ["case", ONE, CORE[i] + PAD[i] * 0.6, CORE2[i] + PAD[i] * 0.6]]);
const kindFilter = () => (kind === "w" ? ["==", ["get", "k"], 0] : kind === "b" ? ["==", ["get", "k"], 1] : true);

function add() {
  if (map.getSource(SRC)) return;
  map.addSource(SRC, { type: "vector", tiles: [location.origin + meta.url], minzoom: meta.minzoom, maxzoom: meta.maxzoom,
    bounds: meta.bounds, attribution: "שבילים מסומנים: " + OSM });
  const before = UNDER_BRIDGES;
  const base = { type: "line", source: SRC, "source-layer": "trails", layout: { "line-join": "round", "line-cap": "round" } };
  const f = kindFilter();
  map.addLayer({ ...base, id: "x-mt-edge", filter: f,
    paint: { "line-color": "rgba(30,30,30,.45)", "line-width": width((i) => 2 * PAD[i] + 1), "line-offset": offset() } }, before);
  map.addLayer({ ...base, id: "x-mt-band", filter: f,
    paint: { "line-color": "#ffffff", "line-width": width((i) => 2 * PAD[i]), "line-offset": offset() } }, before);
  map.addLayer({ ...base, id: "x-mt-walk", filter: ["all", ["==", ["get", "k"], 0], f],
    paint: { "line-color": ["coalesce", ["get", "c"], NONE], "line-width": width(() => 0), "line-offset": offset() } }, before);
  map.addLayer({ ...base, id: "x-mt-bike", filter: ["all", ["==", ["get", "k"], 1], f], layout: { "line-join": "round", "line-cap": "butt" },
    paint: { "line-color": ["coalesce", ["get", "c"], NONE], "line-width": width(() => 0), "line-offset": offset(), "line-dasharray": [2.2, 1.2] } }, before);
  map.addLayer({ ...base, id: "x-mt-gap", minzoom: 12, filter: ["all", ["!", ONE], f],
    paint: { "line-color": "#ffffff", "line-width": curve((i) => GAP[i]), "line-offset": offset() } }, before);
}
function remove() {
  for (const id of IDS) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SRC)) map.removeSource(SRC);
}
function filters() {
  if (!map.getLayer("x-mt-edge")) return;
  const f = kindFilter();
  map.setFilter("x-mt-edge", f);
  map.setFilter("x-mt-band", f);
  map.setFilter("x-mt-walk", ["all", ["==", ["get", "k"], 0], f]);
  map.setFilter("x-mt-bike", ["all", ["==", ["get", "k"], 1], f]);
  map.setFilter("x-mt-gap", ["all", ["!", ONE], f]);
}

// ---------- panel ----------
function note() {
  const z = map.getZoom(), el = $("mt-zoom");
  const msg = !on ? "" : z < meta.minzoom ? `השבילים מופיעים מזום ${meta.minzoom}. קרבו את המפה.`
    : z < 10 ? "בזום הזה מוצגים רק השבילים הארציים והאזוריים. כל השבילים המסומנים מזום 10." : "";
  el.hidden = !msg;
  el.textContent = msg;
}
function panel() {
  $("ly-mt").checked = on;
  $("ly-mt-opts").hidden = !on;
  for (const b of $("mt-kind").querySelectorAll("button")) b.classList.toggle("on", b.dataset.v === kind);
  note();
}
function legend() {
  const sw = (c, dash) => `<i class="mt-sw${dash ? " dash" : ""}" style="--c:${c}"></i>`;
  $("mt-legend").innerHTML = [["#d7262b", "אדום"], ["#1f63c6", "כחול"], ["#1e9a3d", "ירוק"], ["#222222", "שחור"]]
    .map(([c, n]) => `<span>${sw(c)}${n}</span>`).join("")
    + `<span>${sw("#f08a00")}שביל ישראל</span><span>${sw("#1f63c6", true)}אופניים (מקווקו)</span>`
    + `<span><i class="mt-ln"></i>קו אחד: שביל</span><span><i class="mt-ln two"></i>שני קווים: דרך עפר או כביש</span>`;
}
function set(yes) {
  on = yes;
  if (yes) add(); else remove();
  panel();
  if (!yes) hide();
}

// ---------- the click card (inside the explore panel) ----------
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
export function onMapClick(e) {
  if (!on || !map.getLayer("x-mt-walk")) { hide(); return false; }
  const pad = 6;
  const fs = map.queryRenderedFeatures([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]],
    { layers: ["x-mt-walk", "x-mt-bike"] });
  if (!fs.length) { hide(); return false; }
  const routes = new Map();
  let way = null;
  for (const f of fs) {
    const p = f.properties;
    if (!way) way = p;
    let rs = [];
    try { rs = JSON.parse(p.r || "[]"); } catch {}
    for (const [id, route, net, name, ref, op] of rs) if (!routes.has(id)) routes.set(id, { id, route, net, name, ref, op, c: p.c || "" });
  }
  const list = [...routes.values()].slice(0, 6).map((r) => {
    const cn = COLOUR_HE[r.c];
    const title = r.name || (cn ? `${ROUTE_HE[r.route] || "שביל"} מסומן ב${cn}` : ROUTE_HE[r.route] || "שביל מסומן");
    const sub = [cn && r.name ? `סימון ${cn}` : "", NET_HE[r.net] || "", r.ref ? `מספר ${r.ref}` : "",
      OP_HE[String(r.op).toLowerCase()] || r.op || ""].filter(Boolean);
    const dash = r.route === "mtb" || r.route === "bicycle";
    return `<li><i class="mt-sw${dash ? " dash" : ""}" style="--c:${r.c || NONE}"></i><div><b>${esc(title)}</b>`
      + `<span>${esc([ROUTE_HE[r.route] && r.name ? ROUTE_HE[r.route] : "", ...sub].filter(Boolean).join(" · "))}</span>`
      + ` <a href="https://www.openstreetmap.org/relation/${+r.id}" target="_blank" rel="noopener">ב-OSM</a></div></li>`;
  });
  const rows = [];
  if (way.wn) rows.push(["שם הדרך", way.wn]);
  if (HW_HE[way.hw]) rows.push(["סוג הדרך", HW_HE[way.hw]]);
  if (SAC_HE[way.ss]) rows.push(["קושי בהליכה", SAC_HE[way.ss]]);
  const ms = parseInt(way.ms, 10);
  if (Number.isFinite(ms) && MTB_HE[ms]) rows.push(["קושי באופניים", `${ms} מתוך 6: ${MTB_HE[ms]}`]);
  if (VIS_HE[way.tv]) rows.push(["השביל בשטח", VIS_HE[way.tv]]);
  $("mt-card-body").innerHTML = `<div dir="rtl"><section class="ov-sec"><b class="ov-h">שבילים מסומנים</b>`
    + `<ul class="mt-list">${list.join("")}</ul>`
    + (rows.length ? `<dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : "")
    + `</section><p class="fine">מקור: ${OSM}, מפה שבנו מתנדבים. הסימון בשטח קובע.</p></div>`;
  $("mt-card").hidden = false;
  return true;
}
export function hide() { const c = $("mt-card"); if (c) c.hidden = true; }

// ---------- link state: mt=on:1, or mt=k:w (walk only) / k:b (bike only) ----------
export function getState() {
  if (!on) return null;
  return kind === "a" ? { on: 1 } : { k: kind };
}
export function setState(s) {
  if (!meta) return;
  if (s.k === "w" || s.k === "b") kind = s.k;
  set(true);
  filters();
}

export function init(m, trailsMeta) {
  map = m;
  meta = trailsMeta || null;
  const row = $("ly-mt").closest("label");
  if (!meta) { row.hidden = true; return; }
  legend();
  $("ly-mt").onchange = (e) => { set(e.target.checked); touch(); };
  $("mt-kind").onclick = (e) => {
    const b = e.target.closest("button[data-v]");
    if (!b) return;
    kind = b.dataset.v;
    filters(); panel(); touch();
  };
  $("mt-card-x").onclick = hide;
  map.on("moveend", () => on && note());
  panel();
}

/** For the download of what the map shows (viewexport.js): where the tiles are, which features are drawn, and a feature's fields in words. */
export const forCut = () => ({ url: location.origin + meta.url, z: meta.maxzoom, layer: "trails", seen: (p) => kind === "a" || p.k === (kind === "b" ? 1 : 0),
  same: (p, id) => [id, p.k, p.o, p.c, p.r].join("|"),
  fields(p, id) {
    let rs = [];
    try { rs = JSON.parse(p.r || "[]"); } catch {}
    const all = (f) => [...new Set(rs.map(f).filter(Boolean))].join("; "), ms = parseInt(p.ms, 10);
    const o = { "שביל": all((r) => r[3]), "סוג": all((r) => ROUTE_HE[r[1]]), "צבע הסימון": COLOUR_HE[p.c] || "", "רשת": all((r) => NET_HE[r[2]]), "מספר": all((r) => r[4]),
      "גוף מסמן": all((r) => OP_HE[String(r[5]).toLowerCase()] || r[5]), "שם הדרך": p.wn, "סוג הדרך": HW_HE[p.hw] || p.hw, "קושי בהליכה": SAC_HE[p.ss], "קושי באופניים (0 עד 6)": Number.isFinite(ms) ? ms : "",
      osm_way: id, osm_relations: rs.map((r) => r[0]).join("; ") };
    return Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== ""));
  } });
