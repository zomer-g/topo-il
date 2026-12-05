// Buildings mode (prototype): building heights including the ground they stand on.
// Footprints: OSM buildings already in the base map (OpenFreeMap "building" layer).
// Floors: OVER's assets gazetteer (Tax Authority), one value per parcel (floors_max).
//   In bulk: OVER's /api/buildings/floors/15/{x}/{y}.geojson, the parcels that have floors
//   with their shapes (properties id, f, y0, y1, d). Until that is deployed (404), the
//   fallback is a sample file for central Haifa (static/data/floors-haifa.txt) plus the
//   slow generic cadastre shapes (/api/tables/append_shape_ff3176b1/features?bbox=).
//   On click: the parcel card (parcelcard.js, OVER's /api/nadlan/card), which works
//   anywhere and also fills the clicked building's floors, years and address.
// Ground: our own DEM through the analysis worker (lowest point under the footprint).
import { $, geojson, emptyFC, call, latestOnly } from "./util.js";
import { touch } from "./state.js";
import * as card from "./parcelcard.js";

const OVER = localStorage.getItem("bld-api") || "https://www.over.org.il";
const FLOORS_API = OVER + "/api/buildings/floors/15";
const PARCELS = OVER + "/api/tables/append_shape_ff3176b1/features";
const FLOORS_FILE = "/static/data/floors-haifa.txt";
const FLOOR_M = 3.0;    // metres per floor (assumption)
const EXTRA_M = 1.5;    // higher ground floor, roof parapet and stairwell (assumption)
const MIN_AREA = 30;    // m²: smaller footprints (sheds, stairwells) keep the OSM height
const MINZ = 15;        // parcels and buildings load from this zoom
const PZ = 15;          // parcels are fetched per z15 tile
const MAX_PTILES = 9;

// colour by the roof's height above sea level, stretched over what is in view
const COLORS = ["#2c7bb6", "#00a6ca", "#00ccbc", "#90eb9d", "#ffff8c", "#f9d057", "#f29e2e", "#e76818", "#d7191c"];
const NOFLOORS = "#b8b8b8";

let map, active = false;
let floors = null;               // "gush-parcel" -> floors, from the sample file (fallback)
let useApi = true;               // false once the floors endpoint answers 404 (not deployed)
const live = new Map();          // "gush-parcel" -> OVER parcel details (or null on failure)
const ptiles = new Map();        // "x/y" -> Promise<parcel features>
let blds = [];                   // current buildings (GeoJSON features)
let sel = null;                  // selected building key
let range = [0, 100];
let bldVis = null;               // the base map's own 3D buildings, hidden while active
let hidden = false;
// another mode may borrow the buildings (light and shadow: their shadows); it gets
// the list after every rebuild, and they show in one plain colour
let lender = null;
const on = () => active || !!lender;

/** Lend the buildings to another mode: cb(list of features) after each rebuild; null to stop. */
export function borrow(cb) {
  lender = cb || null;
  if (lender) { hideBaseBuildings(true); vis(true); paint(); refresh(); }
  else if (!active) { vis(false); hideBaseBuildings(false); }
}

export function init(m) {
  map = m;
  card.init(m, onCard);
  // A rebuild reads every building piece in view, sends their points to the worker and
  // replaces the layer, so it waits until the map has stopped for a moment (a run of
  // short moves, or the compass following on a phone, gives one rebuild, not many).
  let wait = 0;
  map.on("moveend", () => { if (!on()) return; clearTimeout(wait); wait = setTimeout(refresh, 300); });
  // the base map's tiles may arrive after that: note when they do, and rebuild once the
  // map settles; reading all building pieces on every "idle" to count them cost a full
  // query each time (docs/perf-audit.md #12)
  map.on("sourcedata", (e) => { if (e.sourceId === "openmaptiles" && e.tile && on()) tilesNew = true; });
  map.on("idle", () => {
    if (!on() || !tilesNew || refresh.busy || map.getZoom() < MINZ) return;
    tilesNew = false;
    refresh();
  });
}
let tilesNew = false;            // base-map tiles arrived since the last rebuild read them

export function activate() {
  active = true;
  hideBaseBuildings(true);
  vis(true);
  paint();
  card.hide(false);
  refresh();
}
export function deactivate() {
  active = false;
  card.hide(true);
  if (lender) { paint(); return; }
  vis(false);
  hideBaseBuildings(false);
}
function hideBaseBuildings(hide) {
  if (!map.getLayer("building-3d") || hide === hidden) return;
  hidden = hide;
  if (hide) { bldVis = map.getLayoutProperty("building-3d", "visibility"); map.setLayoutProperty("building-3d", "visibility", "none"); }
  else if (bldVis) map.setLayoutProperty("building-3d", "visibility", bldVis);
}
function vis(on) {
  // an invisible layer on the base map's buildings keeps their tiles loading when the
  // base map hides every layer of its own (OSM raster, clean imagery)
  if (on && !map.getLayer("x-bld-src") && map.getSource("openmaptiles"))
    map.addLayer({ id: "x-bld-src", type: "fill", source: "openmaptiles", "source-layer": "building", minzoom: MINZ, paint: { "fill-opacity": 0 } });
  for (const id of ["x-bld", "x-bld-sel", "x-bld-src"]) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
}
function status(t) { $("bld-status").textContent = t || ""; $("bld-status").hidden = !t; }

// ---------- data ----------
async function loadFloors() {
  if (floors) return floors;
  const txt = await (await fetch(FLOORS_FILE)).text();
  floors = new Map();
  for (const line of txt.split(/\r?\n/)) {
    if (!line || line[0] === "#") continue;
    const [g, ...ps] = line.trim().split(/\s+/);
    for (const p of ps) { const [h, f] = p.split(":"); floors.set(g + "-" + h, +f); }
  }
  return floors;
}

const tile2lng = (x, z) => (x / 2 ** z) * 360 - 180;
const tile2lat = (y, z) => { const n = Math.PI - (2 * Math.PI * y) / 2 ** z; return (180 / Math.PI) * Math.atan(Math.sinh(n)); };
function tilesInView(z) {
  const b = map.getBounds(), n = 2 ** z;
  const tx = (lng) => Math.floor(((lng + 180) / 360) * n);
  const ty = (lat) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n); };
  const out = [];
  for (let x = tx(b.getWest()); x <= tx(b.getEast()); x++) for (let y = ty(b.getNorth()); y <= ty(b.getSouth()); y++) out.push([x, y]);
  const c = map.getCenter(), cx = tx(c.lng), cy = ty(c.lat);
  return out.sort((a, b2) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b2[0] - cx, b2[1] - cy));
}
function parcelTile(x, y) {
  const k = x + "/" + y;
  if (!ptiles.has(k) && useApi) {
    const p = fetch(`${FLOORS_API}/${x}/${y}.geojson`)
      .then((r) => {
        if (r.status === 404) { useApi = false; ptiles.delete(k); return parcelTile(x, y); }
        return r.ok ? r.json().then((j) => j.features.map(prepParcel).filter(Boolean)) : Promise.reject(r.status);
      })
      .catch(() => { ptiles.delete(k); return []; });
    ptiles.set(k, p);
  } else if (!ptiles.has(k)) {
    const bbox = [tile2lng(x, PZ), tile2lat(y + 1, PZ), tile2lng(x + 1, PZ), tile2lat(y, PZ)].map((v) => v.toFixed(6)).join(",");
    const p = fetch(`${PARCELS}?bbox=${bbox}&limit=5000&columns=GUSH_NUM,PARCEL`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((j) => j.features.map(prepParcel).filter(Boolean))
      .catch(() => { ptiles.delete(k); return []; });
    ptiles.set(k, p);
  }
  // keep the newest 64 tiles (Map keeps insertion order); a long session used to keep them all
  const out = ptiles.get(k);
  while (ptiles.size > 64) ptiles.delete(ptiles.keys().next().value);
  return out;
}
function prepParcel(f) {
  const g = f.geometry; if (!g) return null;
  const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  let x0 = 180, y0 = 90, x1 = -180, y1 = -90;
  for (const poly of polys) for (const [x, y] of poly[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const q = f.properties;
  const [gush, parcel] = q.id ? q.id.split("-").map(Number) : [parseInt(q.GUSH_NUM, 10), parseInt(q.PARCEL, 10)];
  // f (floors) comes with the floors endpoint; the generic shapes have none
  return { key: gush + "-" + parcel, gush, parcel, polys, bb: [x0, y0, x1, y1], f: q.f };
}
function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function parcelAt(parcels, x, y) {
  for (const p of parcels) {
    if (x < p.bb[0] || x > p.bb[2] || y < p.bb[1] || y > p.bb[3]) continue;
    for (const poly of p.polys) if (inRing(x, y, poly[0]) && !poly.slice(1).some((h) => inRing(x, y, h))) return p;
  }
  return null;
}
// centroid and area (m²) of the outer ring
function ringStats(ring) {
  const lat0 = (ring[0][1] * Math.PI) / 180, kx = 111320 * Math.cos(lat0), ky = 110540;
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const c = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    a += c; cx += (ring[j][0] + ring[i][0]) * c; cy += (ring[j][1] + ring[i][1]) * c;
  }
  if (!a) return { c: ring[0], area: 0 };
  return { c: [cx / (3 * a), cy / (3 * a)], area: Math.abs(a / 2) * kx * ky };
}

// ---------- build the layer ----------
const refresh = latestOnly(async () => {
  refresh.busy = true;
  try { await build(); } finally { refresh.busy = false; }
});
async function build() {
  if (!on()) return;
  if (map.getZoom() < MINZ) { blds = []; setFC(emptyFC); if (lender) lender(blds); status("התקרבו למפה (רמת רחוב) כדי לראות בניינים."); return; }
  status("טוען חלקות ובניינים...");
  await loadFloors();
  const tl = tilesInView(PZ);
  const parcels = (await Promise.all(tl.slice(0, MAX_PTILES).map(([x, y]) => parcelTile(x, y)))).flat();
  if (!on()) return;

  // OSM footprints from the base map's vector tiles (pieces cut at tile edges are kept)
  tilesNew = false;
  const raw = map.querySourceFeatures("openmaptiles", { sourceLayer: "building" });
  const seen = new Set(), items = [];
  const b = map.getBounds().toArray();
  for (const f of raw) {
    const g = f.geometry;
    const rings = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
    for (const poly of rings) {
      const ring = poly[0];
      if (!ring || ring.length < 4) continue;
      const { c, area } = ringStats(ring);
      if (c[0] < b[0][0] || c[0] > b[1][0] || c[1] < b[0][1] || c[1] > b[1][1]) continue;
      const key = c[0].toFixed(6) + "," + c[1].toFixed(6);
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ ring: poly, c, area, osmH: +f.properties.render_height || 0 });
    }
  }
  // ground: the lowest of the centroid and the corners (at most 12 per building)
  const pts = [], idx = [];
  items.forEach((it, i) => {
    const r = it.ring[0];
    const step = Math.max(1, Math.floor(r.length / 12));
    pts.push(it.c); idx.push(i);
    for (let k = 0; k < r.length - 1; k += step) { pts.push(r[k]); idx.push(i); }
  });
  const ele = pts.length ? await call("elevations", { points: pts }) : [];
  if (!on()) return;
  const gmin = new Array(items.length).fill(Infinity), gmax = new Array(items.length).fill(-Infinity);
  ele.forEach((e, j) => { if (Number.isFinite(e)) { const i = idx[j]; gmin[i] = Math.min(gmin[i], e); gmax[i] = Math.max(gmax[i], e); } });

  let withF = 0;
  blds = items.map((it, i) => {
    const p = parcelAt(parcels, it.c[0], it.c[1]);
    const lv = p && live.get(p.key);
    const fl = p && (lv && lv.floors_max != null ? lv.floors_max : p.f != null ? p.f : floors.get(p.key));
    const useF = fl != null && it.area >= MIN_AREA;
    const h = useF ? fl * FLOOR_M + EXTRA_M : it.osmH;
    const ground = Number.isFinite(gmin[i]) ? gmin[i] : null;
    const top = ground == null ? null : ground + h;
    if (useF) withF++;
    return {
      type: "Feature",
      geometry: { type: "Polygon", coordinates: it.ring },
      properties: {
        id: it.c[0].toFixed(6) + "," + it.c[1].toFixed(6),
        src: useF ? "gaz" : "osm", floors: fl == null ? -1 : fl, h: Math.round(h * 10) / 10,
        ground: ground == null ? -9999 : Math.round(ground * 10) / 10,
        gspan: Number.isFinite(gmax[i]) && ground != null ? Math.round((gmax[i] - ground) * 10) / 10 : 0,
        top: top == null ? -9999 : Math.round(top * 10) / 10,
        area: Math.round(it.area), pk: p ? p.key : "",
      },
    };
  });
  // the ramp spans the 5th to 95th percentile of the roofs in view, so a few outliers
  // (a tower, a building by the sea at the edge) do not flatten the rest
  const tops = blds.map((f) => f.properties.top).filter((t) => t > -9999).sort((a, z) => a - z);
  if (tops.length) {
    const q = (p) => tops[Math.min(tops.length - 1, Math.floor(p * tops.length))];
    range = [Math.floor(q(0.05)), Math.max(Math.ceil(q(0.95)), Math.floor(q(0.05)) + 10)];
  }
  setFC({ type: "FeatureCollection", features: blds });
  paint();
  legend();
  if (lender) lender(blds);
  const n = blds.length;
  status(n ? `${n.toLocaleString("he-IL")} בניינים, ל-${withF.toLocaleString("he-IL")} מהם יש מספר קומות מהגזטיר.` +
    (tl.length > MAX_PTILES ? " החלקות נטענו רק במרכז המפה." : "") : "אין כאן בניינים במפת הבסיס.");
  if (sel) showInfo(blds.find((f) => f.properties.id === sel));
  touch();
}

function color() {
  const [a, z] = range, e = ["interpolate", ["linear"], ["get", "top"]];
  COLORS.forEach((c, i) => e.push(a + ((z - a) * i) / (COLORS.length - 1), c));
  return ["case", ["==", ["get", "src"], "osm"], NOFLOORS, e];
}
// borrowed (light and shadow): one light colour, so the shadows read clearly
function paint() { if (map.getLayer("x-bld")) map.setPaintProperty("x-bld", "fill-extrusion-color", active ? color() : "#ece7dd"); }
function setFC(fc) {
  if (map.getSource("x-bld")) { map.getSource("x-bld").setData(fc); return; }
  geojson(map, "x-bld", fc, [
    { id: "x-bld", type: "fill-extrusion", paint: {
      "fill-extrusion-color": color(), "fill-extrusion-height": ["get", "h"], "fill-extrusion-base": 0,
      "fill-extrusion-opacity": 0.9 } },
    { id: "x-bld-sel", type: "line", filter: ["==", ["get", "id"], sel || ""], paint: { "line-color": "#111", "line-width": 3 } },
  ]);
  if (!on()) vis(false);
}

function legend() {
  const [a, z] = range;
  $("bld-legend").innerHTML =
    `<span class="re-unit">גובה הגג מעל פני הים (מ')</span><span class="ramp re-ramp">` +
    COLORS.map((c) => `<i style="background:${c}"></i>`).join("") +
    `</span><span class="re-ends"><span><bdi>${a}</bdi></span><span><bdi>${Math.round((a + z) / 2)}</bdi></span><span><bdi>${z}</bdi></span></span>` +
    `<span class="k"><i style="background:${NOFLOORS}"></i>אין מספר קומות, גובה לפי OSM</span>`;
}

// ---------- click: details, and the parcel card from OVER ----------
export function onClick(e) {
  const f = map.getLayer("x-bld") && map.queryRenderedFeatures(e.point, { layers: ["x-bld"] })[0];
  sel = f ? f.properties.id : null;
  if (map.getLayer("x-bld-sel")) map.setFilter("x-bld-sel", ["==", ["get", "id"], sel || ""]);
  const full = f && blds.find((b) => b.properties.id === sel);
  showInfo(full || f);
  // one request: the card for the parcel under the click (a building or not)
  card.openAt(e.lngLat);
}
// the card's building section is the parcel's live record: keep it for the heights
function onCard(c) {
  const pk = c.parcel && c.parcel.id;
  if (!pk) return;
  const gz = c.building || {}, a = (c.parcel.addresses || [])[0];
  const had = live.has(pk);
  if (live.size > 2000) live.delete(live.keys().next().value);
  live.set(pk, { ...gz, address: a ? `${a.street || ""} ${a.house ?? ""}${a.suffix || ""}`.trim() : "" });
  const b = sel && blds.find((x) => x.properties.id === sel);
  if (b) showInfo(b);
  // the live floors may differ from the tiles (or fill a building that had none): rebuild
  if (!had && on() && gz.floors_max) refresh();
}

function showInfo(f) {
  const box = $("bld-info");
  if (!f) { box.hidden = true; return; }
  const p = f.properties, lv = p.pk ? live.get(p.pk) : null;
  const m = (v) => `<bdi>${(+v).toLocaleString("he-IL", { maximumFractionDigits: 1 })}</bdi> מ'`;
  const rows = [];
  if (lv && lv.address) rows.push(`<b>${esc(lv.address)}</b>`);
  if (p.pk) { const [g, h] = p.pk.split("-"); rows.push(`גוש ${g} חלקה ${h}`); }
  if (p.src === "gaz") rows.push(`${p.floors} קומות (גזטיר הנכסים), גובה מוערך ${m(p.h)}`);
  else rows.push(`אין מספר קומות בגזטיר${p.floors > 0 ? " (מבנה קטן מדי)" : ""}. גובה לפי OSM: ${m(p.h)}`);
  if (p.ground > -9999) {
    rows.push(`גובה הקרקע בבסיס: ${m(p.ground)} מעל פני הים` + (p.gspan >= 1 ? ` (הקרקע מתחת לבניין עולה עוד ${m(p.gspan)})` : ""));
    rows.push(`<b>גובה הגג: ${m(p.top)} מעל פני הים</b>`);
  }
  if (lv && lv.building_year_min) rows.push(`שנת בנייה: ${lv.building_year_min === lv.building_year_max || !lv.building_year_max ? lv.building_year_min : lv.building_year_min + "-" + lv.building_year_max}`);
  if (lv && lv.n_dwellings) rows.push(`${lv.n_dwellings} דירות בחלקה`);
  box.innerHTML = rows.join("<br>");
  box.hidden = false;
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ---------- share link state: the open parcel card (p = "gush-helka") ----------
export function getState() { const p = card.selected(); return p ? { p } : null; }
export function setState(o) {
  refresh();
  if (o && o.p) card.openParcel(String(o.p));
}
