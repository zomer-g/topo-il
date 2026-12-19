// Which coordinate system a GIS file is in, and turning it into WGS84 (lng, lat), in the browser.
// Israeli files are mostly on the Israeli TM Grid (ITM, EPSG:2039), so this matters more than
// anywhere else. Known: WGS84 (and Israel 1993 geographic, under a metre apart), ITM (also the
// Israeli Grid 05/12, EPSG:6991, the same to well under a metre), UTM 36N and Web Mercator; crs.js
// does the transverse Mercator maths. The old Israeli grid (Cassini-Soldner on the Palestine 1923
// datum, EPSG:28191/28193) is recognised and refused with a message, since it needs a datum shift
// we do not carry.
import { CRS } from "./crs.js";

export const CRS_HE = {
  wgs84: "קואורדינטות גאוגרפיות (WGS84)", swap: "WGS84, קו רוחב ואורך בסדר הפוך",
  itm: "רשת ישראל החדשה (ITM)", utm36: "UTM אזור 36 צפון", web: "Web Mercator",
};

export class CrsError extends Error {}

/** From a shapefile's .prj (WKT): "wgs84", "itm", "utm36", "web", "ics", "unknown", or null when there is none. */
export function crsFromPrj(text) {
  if (!text || !text.trim()) return null;
  const s = text.toUpperCase().replace(/\s+/g, "_");
  if (/CASSINI|PALESTINE|ISRAELI_CS|28191|28193/.test(s)) return "ics";
  if (/ISRAEL(I)?_TM|ISRAELI_TM|\bITM\b|_ITM_|ISRAELI_GRID_05|35\.20451694|EPSG","2039|EPSG",2039|EPSG","6991/.test(s)) return "itm";
  if (/UTM_ZONE_36N|UTM_36N|ZONE_36N|32636/.test(s)) return "utm36";
  if (/AUXILIARY_SPHERE|PSEUDO.?MERCATOR|POPULAR_VISUALISATION|3857|900913|102100/.test(s)) return "web";
  if (!/PROJCS|PROJCRS|PROJECTION/.test(s)) return "wgs84";
  return "unknown";
}

/** From a GeoJSON "crs" member (old GeoJSON, still written by QGIS and ArcGIS), or null. */
export function crsFromGeoJSON(j) {
  const name = j && j.crs && j.crs.properties && String(j.crs.properties.name || "");
  if (!name) return null;
  if (/CRS84|:4326$|:4141$|EPSG::?4326/i.test(name)) return "wgs84";
  const code = (/(\d{4,6})\s*$/.exec(name) || [])[1];
  return { 2039: "itm", 6991: "itm", 32636: "utm36", 3857: "web", 900913: "web", 102100: "web", 28191: "ics", 28193: "ics" }[code] || "unknown";
}

/** A guess from the extent [w, s, e, n] alone. */
export function crsFromRange([w, s, e, n]) {
  if (!(w <= e && s <= n)) return "unknown";
  const inside = (a, b) => w >= a[0] && e <= a[1] && s >= b[0] && n <= b[1];
  if (inside([-180, 180], [-90, 90])) {
    // latitude and longitude the wrong way round: Israel's 29..34 N as x and 34..36.5 E as y
    if (inside([28, 34.5], [33.5, 37]) && !inside([33.5, 37], [28, 34.5])) return "swap";
    return "wgs84";
  }
  if (inside([80000, 320000], [340000, 850000])) return "itm";
  if (inside([80000, 320000], [-150000, 340000]) || inside([80000, 320000], [850000, 1400000])) return "ics";
  if (inside([500000, 900000], [3100000, 3800000])) return "utm36";
  if (inside([3500000, 4400000], [3200000, 4100000])) return "web";
  return "unknown";
}

// [lng, lat] from [x, y] in each system
const R = 6378137;
const INV = {
  wgs84: null,
  swap: (x, y) => [y, x],
  itm: (x, y) => CRS.itm.inv(x, y),
  utm36: (x, y) => CRS.utm36.inv(x, y),
  web: (x, y) => [x / R * 180 / Math.PI, (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * 180 / Math.PI],
};

/** The extent of a FeatureCollection's coordinates, [w, s, e, n] (Infinity when empty). */
export function extent(fc) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  eachCoord(fc, (c) => {
    const x = c[0], y = c[1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y;
  });
  return b;
}
function eachCoord(fc, fn) {
  const walk = (cs, depth) => { if (depth === 0) fn(cs); else for (const c of cs || []) walk(c, depth - 1); };
  const geom = (g) => {
    if (!g) return;
    const d = { Point: 0, MultiPoint: 1, LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3 }[g.type];
    if (d !== undefined) walk(g.coordinates, d);
    else if (g.type === "GeometryCollection") for (const x of g.geometries || []) geom(x);
  };
  for (const f of fc.features) geom(f.geometry);
}
function mapCoords(fc, fn) {
  const walk = (cs, depth) => (depth === 0 ? fn(cs) : (cs || []).map((c) => walk(c, depth - 1)));
  const geom = (g) => {
    if (!g) return g;
    const d = { Point: 0, MultiPoint: 1, LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3 }[g.type];
    if (d !== undefined) return { type: g.type, coordinates: walk(g.coordinates, d) };
    if (g.type === "GeometryCollection") return { type: g.type, geometries: (g.geometries || []).map(geom) };
    return g;
  };
  for (const f of fc.features) f.geometry = geom(f.geometry);
}

/**
 * Bring a FeatureCollection to WGS84 in place. declared: what the file says ("itm", from a .prj
 * or a crs member) or null; force makes it win over the extent. Returns the system used ("wgs84" when nothing was done).
 * Throws CrsError (Hebrew) when the coordinates cannot be placed.
 */
export function toWgs84(fc, declared, force = false) {
  const bbox = extent(fc);
  if (!Number.isFinite(bbox[0])) return "wgs84";
  const guess = crsFromRange(bbox);
  // a declaration wins, unless the numbers are plainly degrees (a wrong or copied .prj);
  // force: the viewer chose the system by hand, so it wins regardless
  let use = declared && declared !== "unknown" ? declared : guess;
  if (!force && (guess === "wgs84" || guess === "swap")) use = guess;
  if (use === "ics") throw new CrsError("הקובץ ברשת ישראל הישנה (קסיני, לפני 1993). שמרו אותו ברשת ישראל החדשה (ITM, EPSG:2039) או ב-WGS84 ופתחו שוב");
  if (!(use in INV)) throw new CrsError("לא זיהינו את מערכת הקואורדינטות של הקובץ. שמרו אותו ב-WGS84 (EPSG:4326) או ברשת ישראל (ITM, EPSG:2039) ופתחו שוב");
  const f = INV[use];
  if (f) mapCoords(fc, (c) => {
    const [lng, lat] = f(+c[0], +c[1]);
    return c.length > 2 && Number.isFinite(+c[2]) ? [lng, lat, +c[2]] : [lng, lat];
  });
  return use;
}
