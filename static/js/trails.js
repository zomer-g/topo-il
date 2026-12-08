// Marked trails from OpenStreetMap: hiking and bike route relations, coloured by their marks.
// Layers panel "שבילים מסומנים" (#ly-mt), link key "mt". Tiles are our own vector PMTiles
// (pipeline/16_marked_trails.py), served by app.py as /trails/{ver}/{z}/{x}/{y}.pbf; /api/meta
// gives their URL as "trails", and while it is null the toggle stays hidden.
//
// Drawn like the marks in the field: a white band with the colour in its middle, on a thin
// dark edge so white and yellow show on any base. A path carrying two marks (say the Israel
// Trail and a local green one) has one feature per mark, offset side by side (property o, in
// mark widths). Bike routes are dashed. z8-9 tiles hold only national and regional routes.
// In explore, a click shows the routes under it in the explore panel (#mt-card).
import { $ } from "./util.js";
import { touch } from "./state.js";

const SRC = "x-mt";
export const IDS = ["x-mt-edge", "x-mt-band", "x-mt-walk", "x-mt-bike"];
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

// widths of one mark (the coloured core) by zoom; the band adds white on both sides
const Z = [8, 11, 14, 17];
const CORE = [1.1, 2, 3, 5], PAD = [0.7, 1.2, 1.9, 2.8];
const curve = (vals) => ["interpolate", ["linear"], ["zoom"], ...Z.flatMap((z, i) => [z, vals[i]])];
const offset = () => ["interpolate", ["linear"], ["zoom"], ...Z.flatMap((z, i) => [z, ["*", ["get", "o"], CORE[i] + PAD[i] * 0.6]])];
const kindFilter = () => (kind === "w" ? ["==", ["get", "k"], 0] : kind === "b" ? ["==", ["get", "k"], 1] : true);

function firstSymbol() {
  for (const l of map.getStyle().layers) if (l.type === "symbol") return l.id;
  return undefined;
}
function add() {
  if (map.getSource(SRC)) return;
  map.addSource(SRC, { type: "vector", tiles: [location.origin + meta.url], minzoom: meta.minzoom, maxzoom: meta.maxzoom,
    bounds: meta.bounds, attribution: "שבילים מסומנים: " + OSM });
  const before = firstSymbol();
  const base = { type: "line", source: SRC, "source-layer": "trails", layout: { "line-join": "round", "line-cap": "round" } };
  const f = kindFilter();
  map.addLayer({ ...base, id: "x-mt-edge", filter: f,
    paint: { "line-color": "rgba(30,30,30,.45)", "line-width": curve(CORE.map((c, i) => c + 2 * PAD[i] + 1)), "line-offset": offset() } }, before);
  map.addLayer({ ...base, id: "x-mt-band", filter: f,
    paint: { "line-color": "#ffffff", "line-width": curve(CORE.map((c, i) => c + 2 * PAD[i])), "line-offset": offset() } }, before);
  map.addLayer({ ...base, id: "x-mt-walk", filter: ["all", ["==", ["get", "k"], 0], f],
    paint: { "line-color": ["coalesce", ["get", "c"], NONE], "line-width": curve(CORE), "line-offset": offset() } }, before);
  map.addLayer({ ...base, id: "x-mt-bike", filter: ["all", ["==", ["get", "k"], 1], f], layout: { "line-join": "round", "line-cap": "butt" },
    paint: { "line-color": ["coalesce", ["get", "c"], NONE], "line-width": curve(CORE), "line-offset": offset(), "line-dasharray": [2.2, 1.2] } }, before);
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
    + `<span>${sw("#f08a00")}שביל ישראל</span><span>${sw("#1f63c6", true)}אופניים (מקווקו)</span>`;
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
