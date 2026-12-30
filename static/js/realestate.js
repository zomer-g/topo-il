// Real-estate mode: areas (neighbourhoods, statistical areas, blocks, parcels) coloured by
// the median price per sqm of their home deals, from OVER's price map
// (/api/deals/price-map/{level}/{z}/{x}/{y}.geojson, the Tax Authority register).
// Each level is served as tiles at one zoom; an area that crosses tiles comes back whole
// in each, with the same id, so the features are merged by id.
import { $, geojson, emptyFC, UNDER_OVER } from "./util.js";
import { touch } from "./state.js";

const API = localStorage.getItem("re-api") || "https://www.over.org.il/api/deals/price-map";
const BEFORE = UNDER_OVER;
// tile zoom of each level (fixed by the server) and the least map zoom that shows it
const LEVELS = {
  hood: { z: 12, min: 10.5, name: "שכונות" },
  stat: { z: 12, min: 10.5, name: "אזורים סטטיסטיים" },
  gush: { z: 13, min: 12, name: "גושים" },
  parcel: { z: 15, min: 14.5, name: "חלקות" },
};
const MAX_TILES = 30;
const MIN_N = 3;   // fewer deals than this: drawn grey, the median says little

// colours: price is a sequential ramp, change a diverging one around 0
const PRICE = { stops: [10000, 15000, 20000, 25000, 30000, 40000, 50000, 65000],
  colors: ["#ffffcc", "#ffeda0", "#fed976", "#feb24c", "#fd8d3c", "#fc4e2a", "#e31a1c", "#bd0026", "#800026"] };
const CHANGE = { stops: [-10, 0, 5, 10, 15, 20, 30, 40],
  colors: ["#2166ac", "#67a9cf", "#d1e5f0", "#fddbc7", "#f4a582", "#ef8a62", "#d6604d", "#b2182b", "#67001f"] };
const COUNT = { stops: [5, 10, 20, 50, 100, 200, 500, 1000],
  colors: ["#f7fcf5", "#e5f5e0", "#c7e9c0", "#a1d99b", "#74c476", "#41ab5d", "#238b45", "#006d2c", "#00441b"] };
const METRICS = { p: { prop: "med", ramp: PRICE }, c: { prop: "chg", ramp: CHANGE }, n: { prop: "n", ramp: COUNT } };

let map, active = false;
let level = "hood", kind = "apt", years = 3, metric = "p", sel = null, linkSel = null;
const cache = new Map();        // tile url -> features
let drawQueued = false;
let shown = "", held = null;     // the tiles drawn now, and the source holding them
let ctrl = null, retryT = null;

const K = (v) => (v >= 1000 ? Math.round(v / 1000) + "K" : String(v));
const nis = (v) => Math.round(v).toLocaleString("he-IL") + " ₪";

function step(prop, ramp) {
  const e = ["step", ["get", prop], ramp.colors[0]];
  ramp.stops.forEach((s, i) => e.push(s, ramp.colors[i + 1]));
  return e;
}
function fillColor() {
  const { prop, ramp } = METRICS[metric];
  return ["case",
    ["any", ["!", ["has", prop]], ["==", ["get", prop], null], ["<", ["get", "n"], MIN_N]], "#9e9e9e",
    step(prop, ramp)];
}

export function init(m) {
  map = m;
  const seg = (id, set) => document.querySelectorAll(`#${id} button`).forEach((b) => (b.onclick = () => {
    document.querySelectorAll(`#${id} button`).forEach((x) => x.classList.toggle("on", x === b));
    set(b.dataset.v);
  }));
  seg("re-level", (v) => { level = v; sel = null; showInfo(null); load(); });
  seg("re-kind", (v) => { kind = v; cache.clear(); load(); });
  seg("re-years", (v) => { years = +v; cache.clear(); load(); });
  seg("re-metric", (v) => { metric = v; paint(); legend(); showInfo(sel && current().get(sel)); });
  map.on("moveend", () => active && load());
  legend();
}

export function activate() {
  active = true;
  vis(true);
  load();
}
export function deactivate() {
  active = false;
  vis(false);
  if (ctrl) ctrl.abort();
  clearTimeout(retryT);
}
function vis(on) {
  for (const id of ["x-re-fill", "x-re-line", "x-re-sel"])
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
}

export function onClick(e) {
  const f = map.getLayer("x-re-fill") && map.queryRenderedFeatures(e.point, { layers: ["x-re-fill"] })[0];
  sel = f ? f.properties.id : null;
  if (map.getLayer("x-re-sel")) map.setFilter("x-re-sel", ["==", ["get", "id"], sel || ""]);
  showInfo(f ? f.properties : null);
  touch();
}

// ---------- tiles ----------
function tilesInView(z) {
  const b = map.getBounds();
  const n = 2 ** z;
  const tx = (lng) => Math.floor(((lng + 180) / 360) * n);
  const ty = (lat) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n); };
  const x0 = Math.max(0, tx(b.getWest())), x1 = Math.min(n - 1, tx(b.getEast()));
  const y0 = Math.max(0, ty(b.getNorth())), y1 = Math.min(n - 1, ty(b.getSouth()));
  const out = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([x, y]);
  // nearest the centre first, so a capped view still fills the middle
  const c = map.getCenter(), cx = tx(c.lng), cy = ty(c.lat);
  return out.sort((a, b2) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b2[0] - cx, b2[1] - cy));
}
const tileUrl = (x, y) => `${API}/${level}/${LEVELS[level].z}/${x}/${y}.geojson?kind=${kind}&years=${years}`;

function current() {
  const byId = new Map();
  for (const [x, y] of tilesInView(LEVELS[level].z).slice(0, MAX_TILES)) {
    const fs = cache.get(tileUrl(x, y));
    if (fs) for (const f of fs) if (!byId.has(f.properties.id)) byId.set(f.properties.id, f.properties);
  }
  return byId;
}

function draw() {
  const byId = new Map(), have = tilesInView(LEVELS[level].z).slice(0, MAX_TILES).map(([x, y]) => tileUrl(x, y)).filter((u) => cache.has(u));
  // every move ends here: with the same tiles in view there is nothing to redraw, and handing the map the same
  // areas again made it cut them all once more
  const key = have.slice().sort().join("|"), src = map.getSource("x-re");
  if (src && src === held && key === shown && !linkSel) return;
  for (const u of have) {
    for (const f of cache.get(u)) if (!byId.has(f.properties.id)) byId.set(f.properties.id, f);
  }
  setFC({ type: "FeatureCollection", features: [...byId.values()] });
  shown = key; held = map.getSource("x-re");
  if (!active) vis(false);
  if (linkSel) {   // a selection from a link waits for its area to arrive
    const p = byId.get(linkSel);
    if (p) { sel = linkSel; linkSel = null; map.setFilter("x-re-sel", ["==", ["get", "id"], sel]); showInfo(p.properties); }
  }
}

// the source and its three layers, made on first use (and again if a new base map style
// dropped them)
function setFC(fc) {
  if (map.getSource("x-re")) { map.getSource("x-re").setData(fc); return; }
  const before = map.getLayer(BEFORE) ? BEFORE : undefined;
  geojson(map, "x-re", fc, [
    { id: "x-re-fill", type: "fill", paint: { "fill-color": fillColor(), "fill-opacity": 0.6 } },
    { id: "x-re-line", type: "line", paint: { "line-color": "#ffffff", "line-opacity": 0.85,
      "line-width": ["interpolate", ["linear"], ["zoom"], 11, 0.4, 16, 1.4] } },
    { id: "x-re-sel", type: "line", filter: ["==", ["get", "id"], sel || ""],
      paint: { "line-color": "#111", "line-width": 3 } },
  ], before);
  if (!active) vis(false);
}

function paint() {
  if (map.getLayer("x-re-fill")) map.setPaintProperty("x-re-fill", "fill-color", fillColor());
}

function status(t) {
  $("re-status").textContent = t || "";
  $("re-status").hidden = !t;
}

async function load() {
  if (!active) return;
  clearTimeout(retryT);
  if (ctrl) ctrl.abort();
  const L = LEVELS[level];
  if (map.getZoom() < L.min) {
    setFC(emptyFC);
    shown = ""; held = null;
    status(`התקרבו למפה כדי לראות ${L.name}.`);
    return;
  }
  const tiles = tilesInView(L.z);
  const want = tiles.slice(0, MAX_TILES).map(([x, y]) => tileUrl(x, y)).filter((u) => !cache.has(u));
  draw();
  if (!want.length) { status(tiles.length > MAX_TILES ? `מוצג רק מרכז המפה. התקרבו כדי לראות את כל ה${L.name}.` : ""); return; }
  const c = (ctrl = new AbortController());
  let done = 0, wait = false, failed = 0;
  status(`טוען ${L.name}...`);
  $("re-prog").hidden = false;
  const bar = $("re-prog").firstElementChild;
  bar.style.width = "0";
  // six at a time, each drawn as it lands
  const queue = [...want];
  const worker = async () => {
    while (queue.length && !c.signal.aborted) {
      const u = queue.shift();
      try {
        const r = await fetch(u, { signal: c.signal });
        if (r.status === 503) { wait = true; continue; }
        if (!r.ok) throw new Error(r.status);
        const j = await r.json();
        cache.set(u, j.features);
        // keep the newest 400 tiles (Map keeps insertion order); it used to grow all session
        while (cache.size > 400) cache.delete(cache.keys().next().value);
        // each draw merges every tile and replaces the layer: one per frame at most, not one
        // per tile (up to 30) as they land (docs/perf-audit.md #18)
        if (!c.signal.aborted && !drawQueued) { drawQueued = true; requestAnimationFrame(() => { drawQueued = false; if (!c.signal.aborted) draw(); }); }
      } catch (e) {
        if (c.signal.aborted) return;
        failed++;
      } finally {
        done++;
        bar.style.width = Math.round((done / want.length) * 100) + "%";
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  if (c.signal.aborted) return;
  $("re-prog").hidden = true;
  if (wait) {
    status("נתוני המחירים בהכנה בשרת. ננסה שוב בעוד דקה.");
    retryT = setTimeout(load, 60000);
  } else if (failed) status(`${failed} אזורים במפה לא נטענו. הזיזו את המפה כדי לנסות שוב.`);
  else status(tiles.length > MAX_TILES ? `מוצג רק מרכז המפה. התקרבו כדי לראות את כל ה${L.name}.` : "");
  touch();
}

// ---------- legend and the selected area ----------
function legend() {
  const { ramp } = METRICS[metric];
  const lab = (v) => (metric === "c" ? (v > 0 ? "+" : "") + v + "%" : metric === "p" ? K(v) : String(v));
  const mid = (r) => `<bdi>${lab(r.stops[Math.floor(r.stops.length / 2) - 1])}</bdi>`;
  const unit = metric === "p" ? '₪ למ"ר' : metric === "c" ? "שינוי מהתקופה הקודמת" : "עסקאות";
  $("re-legend").innerHTML =
    `<span class="re-unit">${unit}</span><span class="ramp re-ramp">` +
    ramp.colors.map((c, i) => `<i style="background:${c}" title="${i ? lab(ramp.stops[i - 1]) : ""}"></i>`).join("") +
    `</span><span class="re-ends"><span>עד <bdi>${lab(ramp.stops[0])}</bdi></span><span>${mid(ramp)}</span><span><bdi>${lab(ramp.stops[ramp.stops.length - 1])}</bdi> ומעלה</span></span>` +
    `<span class="k"><i style="background:#9e9e9e"></i>פחות מ-${MIN_N} עסקאות</span>`;
}

function showInfo(p) {
  const box = $("re-info");
  if (!p) { box.hidden = true; return; }
  const per = years === 1 ? "בשנה האחרונה" : `ב-${years} השנים האחרונות`;
  const rows = [`<b>${esc(p.name || "")}</b>`];
  if (p.med != null && p.n) rows.push(`חציון <bdi>${nis(p.med)}</bdi> למ"ר, ${p.n.toLocaleString("he-IL")} עסקאות ${per}`);
  else rows.push(`אין עסקאות ${per}`);
  if (p.chg != null) rows.push(`שינוי לעומת ${years === 1 ? "השנה" : years + " השנים"} שלפני כן: <bdi dir="ltr">${p.chg > 0 ? "+" : ""}${p.chg}%</bdi>`);
  else if (p.n0) rows.push(`בתקופה שלפני כן: ${p.n0.toLocaleString("he-IL")} עסקאות, מעט מדי להשוואה`);
  box.innerHTML = rows.join("<br>");
  box.hidden = false;
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ---------- share link state (see state.js) ----------
export function getState() {
  return { l: level === "hood" ? null : level, k: kind === "apt" ? null : kind,
           y: years === 3 ? null : years, v: metric === "p" ? null : metric, s: sel || linkSel };
}
export function setState(o) {
  const press = (id, v) => { const b = v != null && document.querySelector(`#${id} button[data-v="${v}"]`); if (b) b.onclick(); };
  press("re-kind", o.k); press("re-years", o.y); press("re-metric", o.v); press("re-level", o.l);
  if (o.s != null) linkSel = String(o.s);
  load();
}

/** For the download of what the map shows (viewexport.js): the level, kind and years chosen, and its areas in a box from the
 *  same tiles, those the map has read already from memory. `tiles` is viewcut.js's tilesOf. */
export const forCut = () => {
  const L = LEVELS[level], lv = level, k = kind, yr = years, url = (x, y) => `${API}/${lv}/${L.z}/${x}/${y}.geojson?kind=${k}&years=${yr}`;
  return { level, z: L.z, min: L.min, name: L.name, kind: { apt: "דירות", house: "בתים צמודי קרקע", res: "כל הדיור" }[k] || k, years,
    async tile(x, y, signal) {
      const u = url(x, y);
      if (!cache.has(u)) {
        const r = await fetch(u, { signal });
        if (!r.ok) throw new Error("price map " + r.status);
        cache.set(u, (await r.json()).features);
      }
      return cache.get(u);
    },
    fields: (p) => ({ "אזור": p.name, "עסקאות": p.n, "מחיר חציוני למ\"ר (₪)": p.med ?? null, "עסקאות בתקופה הקודמת": p.n0 ?? null, "שינוי במחיר (%)": p.chg ?? null, id: p.id }) };
};
