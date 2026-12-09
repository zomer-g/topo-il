// Search by gush and helka (Israeli land registry block and parcel) for the main search box.
//
// parse() reads "גוש 6638 חלקה 12", "11877 גוש", "ג' 6638 ח' 12", "גוש11877", "6638/12",
// "6638-12", "6638 12", "6638.12", "גו"ח 6638/12/3" and many more (see parse), and a lone
// number as a suggested gush.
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

// The words, as tokens: G gush, H helka, T sub-gush and S sub-helka (their numbers are
// dropped: the registry answers by gush and helka), GH "gush and helka" (the numbers follow
// in that order). A one-letter Hebrew prefix (בגוש, לחלקה, ובחלקה) is allowed; ג and ח
// alone only right before a number. Longer phrases first.
const L = "א-ת";
const w = (re, tok) => [new RegExp(`(?<![${L}a-z])(?:[ובלמ]{1,2})?(?:${re})(?![${L}a-z])`, "g"), ` ${tok} `];
const WORDS = [
  w('גו"ח|גוש[ /-]*(?:ו|/)?[ ]*חלקה|ג/ח|ג"ח|gush[ /-]*helka|block[ /-]*parcel', "GH"),
  w('תת[- ]?חלקה|ת"ח', "S"), w("תת[- ]?גוש", "T"),
  w("גוש|גושים|ג'|ג[.]|gush|block", "G"), w("חלקה|חלקות|ח'|ח[.]|helka|parcel|plot", "H"),
  [new RegExp(String.raw`(?<![${L}])[ובלמ]?ג(?=\s*[-:.]?\s*\d)`, "g"), " G "], [new RegExp(String.raw`(?<![${L}])[ובלמ]?ח(?=\s*[-:.]?\s*\d)`, "g"), " H "],
  w("מס'|מס[.]|מספר|מס|no[.]?|nr[.]?|num", ""),
];
/** "גוש 6638 חלקה 12" and friends -> { g, h, bare } (h null for a whole gush; bare: a lone
 *  number, only a suggestion), else null. Reads the words before or after the number,
 *  without spaces ("גוש11877"), and any separator between gush and helka (/ \ - , . : ; |
 *  _ space and dashes), plus a third number (sub-helka, dropped). */
export function parse(q) {
  let s = String(q || "").toLowerCase().replace(/[״“”]/g, '"').replace(/[׳`’‘]/g, "'").replace(/[־–—]/g, "-").trim();
  if (!s || s.length > 60) return null;
  const words = /[א-תa-z]/.test(s);
  // no words: a coordinate ("31.77 35.21") or a decimal is not a parcel
  if (!words && /\d[.,]\d+\s*[, ]\s*\d/.test(s) && /\d\.\d/.test(s)) return null;
  for (const [re, tok] of WORDS) s = s.replace(re, tok);
  if (/[א-תa-z]/.test(s)) return null;   // other words: a place, not a parcel
  const toks = s.split(/[^0-9A-Z]+/).filter(Boolean);
  if (!toks.length || toks.some((t) => !/^(\d{1,6}|G|H|T|S|GH)$/.test(t))) return null;   // other words: not a parcel query
  const isNum = (t) => /^\d+$/.test(t);
  const used = new Set(), got = {};
  // a word takes the number after it ("גוש 6638"), else the one before; when the text starts
  // with a number and ends with a word ("12 חלקה 6638 גוש") the words follow their numbers
  const back = isNum(toks[0]) && !isNum(toks[toks.length - 1]);
  toks.forEach((t, i) => {
    if (isNum(t) || t === "GH") return;
    const a = i + 1 < toks.length && isNum(toks[i + 1]) && !used.has(i + 1) ? i + 1 : -1;
    const b = i > 0 && isNum(toks[i - 1]) && !used.has(i - 1) ? i - 1 : -1;
    const j = back ? (b >= 0 ? b : a) : (a >= 0 ? a : b);
    if (j < 0) return;
    used.add(j);
    if (!(t in got)) got[t] = +toks[j];
  });
  const free = toks.map((t, i) => (isNum(t) && !used.has(i) ? +t : null)).filter((x) => x !== null);
  let g = got.G, h = got.H;
  if (g == null) g = free.shift();
  if (h == null && free.length) h = free.shift();
  if (free.length > 1) return null;          // a fourth number: something else
  if (free.length && toks.includes("S")) return null;
  const kw = toks.some((t) => !isNum(t));
  if (g == null || g < 1 || g > 999999) return null;
  if (h != null && (h < 1 || h > 99999)) return null;
  // without words: gush numbers start at 118, so 3 to 6 digits ("1-2" is not one); a lone
  // number is only a suggestion
  if (!kw && g < 100) return null;
  return { g, h: h ?? null, bare: !kw && h == null };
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
