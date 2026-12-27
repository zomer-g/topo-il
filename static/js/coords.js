// How a point's coordinates are written and read: latitude and longitude (the default), UTM
// (WGS84, zone 36 north; zone 37 east of 36 degrees) or the Israeli TM Grid (ITM). The choice
// is the viewer's, kept in this browser only (localStorage "topo-coord-fmt"), never in a link,
// and never used in an embed. Used through fmt.coord (util.js) and the search box (search.js).
// No imports but crs.js, so node can test it: node tests/coords.mjs
import { CRS, utmZone } from "./crs.js";

export const FORMATS = { geo: "רוחב ואורך", utm: "UTM", itm: "רשת ישראל (ITM)" };
const KEY = "topo-coord-fmt";
const EMBED = typeof document !== "undefined" && document.documentElement.classList.contains("embed");
let cur = "geo";
if (!EMBED) try { const v = localStorage.getItem(KEY); if (Object.hasOwn(FORMATS, v)) cur = v; } catch { /* storage blocked */ }

export const format = () => cur;
export function setFormat(f) {
  if (!Object.hasOwn(FORMATS, f) || EMBED) return;
  cur = f;
  try { localStorage.setItem(KEY, f); } catch { /* for this visit only */ }
  document.dispatchEvent(new CustomEvent("topo:coord-fmt"));
}

const zoneOf = (lng) => Math.floor((lng + 180) / 6) + 1;
const utmOf = (z) => (z === 36 ? CRS.utm36 : utmZone(z));
// the grid is defined for Israel; away from it the numbers mean nothing
const inItm = (lng, lat) => lng > 33.9 && lng < 36 && lat > 29.3 && lat < 33.6;

/** A point as text. Where the chosen grid does not reach, latitude and longitude. */
export function text(lng, lat, f = cur) {
  if (f === "utm" && lat >= 0 && lat < 84) {
    const z = zoneOf(lng), [e, n] = utmOf(z).fwd(lng, lat);
    // the latitude band letter, as GPS devices write it: R up to 32 degrees north, then S
    return `${z}${"NPQRSTUVWXX"[Math.floor(lat / 8)]} ${Math.round(e)} ${Math.round(n)}`;
  }
  if (f === "itm" && inItm(lng, lat)) return CRS.itm.fwd(lng, lat).map(Math.round).join(", ");
  return lat.toFixed(5) + ", " + lng.toFixed(5);
}

const between = (v, a, b) => v >= a && v <= b;
/** Typed or pasted coordinates: { lng, lat, sys: "geo" | "utm" | "itm" }, else null.
 *  The sizes tell the systems apart: a UTM northing here has 7 digits (3.1 to 3.8 million), an
 *  ITM one 6 (370 to 810 thousand, always above its easting), degrees are under 180. Two grid
 *  numbers may come in either order. A zone ("36", "36N", "36R") is read when written first. */
export function parse(q) {
  let s = String(q || "").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\u00a0/g, " ").trim().toLowerCase();
  if (!s || s.length > 80) return null;
  const geo = /^(-?\d+(?:\.\d+)?)\s*°?\s*n?\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*°?\s*e?$/.exec(s);
  if (geo) {
    const a = +geo[1], b = +geo[2];
    // in Israel latitude (29 to 34) is always under longitude (34 to 36), whichever came first
    if (Math.abs(a) <= 180 && Math.abs(b) <= 180) return a > b ? { lng: a, lat: b, sys: "geo" } : { lng: b, lat: a, sys: "geo" };
  }
  let sys = null;
  s = s.replace(/\b(utm|itm)\b|רשת ישראל( החדשה)?/g, (w) => { sys = w === "utm" ? "utm" : "itm"; return " "; });
  s = s.replace(/\b(zone|wgs ?84)\b|(?<![א-ת])(אזור|נ"צ|נ״צ|נצ|מזרח|צפון)(?![א-ת])/g, " ").replace(/[:;/|()=]/g, " ").trim();
  let zone = null;
  const z = /^(\d{2})\s*([c-hj-np-x])?(?=[\s,])[\s,]*/.exec(s);
  if (z) { zone = +z[1]; s = s.slice(z[0].length); }
  // 709,643 -> 709643
  s = s.replace(/(?<![\d.,])\d{1,3}(?:,\d{3})+(?![\d,])/g, (t) => t.replace(/,/g, ""));
  const m = /^[xe]?\s*(\d{6,7}(?:\.\d+)?)\s*m?\s*[en]?\s*[, ]\s*[yn]?\s*(\d{6,7}(?:\.\d+)?)\s*m?\s*[en]?$/.exec(s);
  if (!m) return null;
  const [e, n] = [+m[1], +m[2]].sort((a, b) => a - b);   // the northing is the larger in both grids
  if (sys !== "itm" && between(n, 3.1e6, 3.8e6)) {
    const at = zone ?? 36;
    if (at === 36 ? !between(e, 5e5, 8e5) : at !== 37 || !between(e, 2e5, 5e5)) return null;
    const [lng, lat] = utmOf(at).inv(e, n);
    return { lng, lat, sys: "utm" };
  }
  if (sys !== "utm" && zone === null && between(e, 1e5, 3e5) && between(n, 3.7e5, 8.1e5)) {
    const [lng, lat] = CRS.itm.inv(e, n);
    return { lng, lat, sys: "itm" };
  }
  return null;
}
