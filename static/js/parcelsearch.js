// Search by gush and helka (Israeli land registry block and parcel) for the main search box.
//
// parse() reads "גוש 6638 חלקה 12", "ג' 6638 ח' 12", "6638/12", "6638-12" or "גוש 6638".
// Where is a gush: static/data/gush-index.json (pipeline/18_gush_index.py, MAPI's gush layer
// via OVER), fetched on the first query that looks like one: bbox and place per gush.
// A parcel: OVER's /api/nadlan/card?gush=&helka= through parcelcard.lookup (the same answer
// the parcel card shows, so opening the card after it costs nothing). A whole gush: its
// outline from OVER's features of the gush table in the index's bbox, filtered by number.
// The outline is a line on the ground, x-ps-line, until the next search or "ניקוי".
import { geojson, emptyFC } from "./util.js";
import * as card from "./parcelcard.js";

const OVER = localStorage.getItem("bld-api") || "https://www.over.org.il";
const GUSH_TABLE = "append_subgushallshape_aa29e909";

let map = null, index = null, loading = null, failed = false;

export function init(m) { map = m; }

/** "גוש 6638 חלקה 12" and friends -> { g, h } (h null for a whole gush), else null. */
export function parse(q) {
  const s = String(q || "").replace(/[״"]/g, '"').replace(/[׳`’]/g, "'").trim();
  if (!s || s.length > 60) return null;
  const n = (x) => (x == null ? null : parseInt(x, 10));
  const ok = (g, h) => g >= 1 && g <= 999999 && (h == null || (h >= 1 && h <= 99999)) ? { g, h } : null;
  // the plain pair: 6638/12, 6638-12, 6638\12 (a helka of up to 5 digits; gush numbers
  // start at 118, so 3 to 6 digits, and "1-2" is not one)
  let m = s.match(/^(\d{3,6})\s*[/\\-]\s*(\d{1,5})$/);
  if (m) return ok(n(m[1]), n(m[2]));
  if (!/גוש|^ג'|\sג'|חלק|ח'/.test(s)) return null;
  // words: גוש / ג' then a number (maybe "6638/12"); חלקה / ח' then a number; nothing else
  // but punctuation and "תת גוש N" (left out: the registry answers by gush and helka)
  const rest = s.replace(/תת[- ]?גוש\s*:?\s*\d+/, " ");
  const g = rest.match(/(?:גוש|(?:^|\s)ג')\s*:?\s*(\d{1,6})(?:\s*[/\\-]\s*(\d{1,5}))?/);
  const h = rest.match(/(?:חלקה|חלקות|(?:^|\s)ח')\s*:?\s*(\d{1,5})/);
  if (!g) return null;
  const left = rest.replace(g[0], " ").replace(h ? h[0] : "", " ").replace(/[\s,.:;'"()]+/g, "");
  if (left) return null;
  return ok(n(g[1]), g[2] ? n(g[2]) : h ? n(h[1]) : null);
}

/** The gush index (once). Resolves to true when loaded. */
export function load() {
  if (!loading) loading = fetch("/static/data/gush-index.json").then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((d) => { index = d; return true; })
    .catch(() => { failed = true; return false; });
  return loading;
}
export const ready = () => !!index;
export const loadFailed = () => failed;

/** { bbox: [w, s, e, n], place } for a gush in the index, else null. */
export function gush(g) {
  if (!index) return null;
  const a = index.g;
  let lo = 0, hi = a.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, r = a[mid];
    if (r[0] === g) return { bbox: [r[1] / 1e4, r[2] / 1e4, r[3] / 1e4, r[4] / 1e4], place: index.loc[r[5]] || "" };
    if (r[0] < g) lo = mid + 1; else hi = mid - 1;
  }
  return null;
}
export const credit = () => (index && index.src) || "המרכז למיפוי ישראל";

/** The parcel from OVER: { id, lng, lat, geometry, place } or null when the registry has none. */
export async function parcel(g, h) {
  const c = await card.lookup(g, h);
  const p = c && c.parcel;
  if (!p || !p.geometry) return null;
  const pt = p.point || {};
  let lng = +pt.lon, lat = +pt.lat;
  const b = bounds(p.geometry);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) { lng = (b[0] + b[2]) / 2; lat = (b[1] + b[3]) / 2; }
  return { id: p.id || `${g}-${h}`, lng, lat, geometry: p.geometry, bbox: b, place: p.settlement && p.settlement.name };
}

/** The gush outline: a FeatureCollection of its sub-gushes, from OVER, in the index's bbox. */
export async function gushShape(g, bbox) {
  const qs = new URLSearchParams({ bbox: bbox.map((v) => v.toFixed(5)).join(","), limit: "1000", columns: "GUSH_NUM,GUSH_SUFFI" });
  const r = await fetch(`${OVER}/api/tables/${GUSH_TABLE}/features?${qs}`);
  if (!r.ok) throw new Error(r.status);
  const d = await r.json();
  const features = (d.features || []).filter((f) => parseInt(f.properties && f.properties.GUSH_NUM, 10) === g);
  return { type: "FeatureCollection", features };
}

/** Draw an outline (a geometry or a FeatureCollection; null clears). */
export function outline(x, kind = "parcel") {
  if (!map) return;
  const fc = !x ? emptyFC : x.type === "FeatureCollection" ? x : { type: "FeatureCollection", features: [{ type: "Feature", geometry: x, properties: {} }] };
  for (const f of fc.features) f.properties = { ...(f.properties || {}), k: kind };
  geojson(map, "x-ps", fc, [
    { id: "x-ps-halo", type: "line", paint: { "line-color": "#ffffff", "line-width": 5, "line-opacity": 0.7 } },
    { id: "x-ps-line", type: "line", paint: { "line-color": "#d7191c", "line-width": ["match", ["get", "k"], "gush", 3, 2.5] } },
  ]);
}
export const clear = () => outline(null);

/** [w, s, e, n] of a GeoJSON geometry or FeatureCollection. */
export function bounds(x) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (c) => {
    if (typeof c[0] === "number") { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); return; }
    for (const y of c) walk(y);
  };
  if (x.type === "FeatureCollection") for (const f of x.features) walk(f.geometry.coordinates);
  else walk(x.coordinates);
  return b;
}
