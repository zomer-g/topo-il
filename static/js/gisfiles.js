// Reading GIS layers from the viewer's own files, in the browser only (nothing is uploaded).
// Shapefile (a .zip, or .shp with its .dbf, .prj and .cpg picked or dropped together), GeoJSON,
// KML / KMZ (with ExtendedData and the description), CSV (lat / lon, x / y or a WKT column) and
// GPX, and DXF drawings (dxf.js, with the drawing's own colours, line types and texts). The result is a WGS84 FeatureCollection with every attribute kept, for filelayers.js;
// ITM, UTM 36N and Web Mercator are converted by gisproj.js. Errors are thrown as GisError with
// a Hebrew message for the viewer.
import { readXml, unzipList, unzipEntry, parseFile } from "./trackfiles.js";
import { toWgs84, crsFromPrj, crsFromGeoJSON, crsFromRange, CrsError } from "./gisproj.js";
import { readDxf, DxfError } from "./dxf.js";

export const LAYER_ACCEPT = ".zip,.shp,.dbf,.shx,.prj,.cpg,.geojson,.json,.kml,.kmz,.gpx,.csv,.tsv,.txt,.gpkg,.dxf,.dwg";
const SHP_PARTS = new Set(["shp", "dbf", "shx", "prj", "cpg", "qpj", "sbn", "sbx", "qix", "fix", "xml"]);

export class GisError extends Error {}
const fail = (m) => { throw new GisError(m); };

// Limits, so that a hostile or broken file can only fail with a message, never hang or exhaust
// the tab: counts and lengths in the file are checked against the bytes actually there, zips
// unpack within a budget (trackfiles.js), XML may carry no DTD, nesting is bounded, and what
// reaches the map, the card and the browser's storage is capped and plain text.
const MAX_FEATURES = 300000;
const MAX_VERTICES = 6000000;
const MAX_PROPS = 200;          // fields per item
const MAX_KEY = 100, MAX_VALUE = 5000;
const MAX_ZIP_LAYERS = 12;
const ZIP_BUDGET = 400e6;       // bytes unpacked from one zip in all

const extOf = (name) => (/\.([^./\\]+)$/.exec(name || "") || [, ""])[1].toLowerCase();
const baseOf = (name) => String(name || "").replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "").replace(/\.shp$/i, "");

/**
 * The picked or dropped files as units: a shapefile's parts together (by name), every other
 * file alone. { name, ext, file } or { name, ext: "shp", parts: { shp, dbf, prj, cpg } }.
 */
export function groupFiles(list) {
  const out = [], shp = new Map();
  for (const f of list) {
    const ext = extOf(f.name);
    if (SHP_PARTS.has(ext) && (ext !== "xml" || /\.shp\.xml$/i.test(f.name))) {
      const key = baseOf(f.name).toLowerCase();
      if (!shp.has(key)) { const g = { name: baseOf(f.name), ext: "shp", parts: {} }; shp.set(key, g); out.push(g); }
      shp.get(key).parts[ext] = f;
    } else out.push({ name: baseOf(f.name), ext, file: f });
  }
  for (const g of shp.values()) {
    if (g.parts.shp) continue;
    // a .dbf alone is a table without places; anything else alone means the .shp was left behind
    g.err = g.parts.dbf ? `ל-${g.name}.dbf חסר קובץ ה-shp שלו. בחרו יחד את כל הקבצים בשם ${g.name} (shp, dbf, prj), או קובץ zip שלהם`
      : `חסר קובץ ה-shp של ${g.name}. בחרו יחד את כל הקבצים בשם הזה, או קובץ zip שלהם`;
  }
  return out;
}

/** "layer" (always a layer), "track" (GPX: a route unless asked), "maybe" (decided by the content) or an error message. */
export function kindOf(g) {
  if (g.err) return { err: g.err };
  if (g.ext === "shp" || g.ext === "dxf" || g.ext === "csv" || g.ext === "tsv" || g.ext === "txt" || g.ext === "zip") return "layer";
  if (g.ext === "gpx") return "track";
  if (["geojson", "json", "kml", "kmz"].includes(g.ext)) return "maybe";
  if (g.ext === "gpkg") return { err: `GeoPackage (${g.name}.gpkg) עוד לא נתמך. אפשר לשמור את השכבה כ-Shapefile, GeoJSON או KML (ב-QGIS: לחיצה ימנית על השכבה, Export, Save Features As) ולפתוח אותה` };
  if (g.ext === "dwg") return { err: `קובץ DWG (${g.name}.dwg) עוד לא נתמך. שמרו אותו כ-DXF (ב-AutoCAD: Save As ואז DXF; גם ב-DWG TrueView או ב-ODA File Converter החינמיים) ופתחו את ה-DXF` };
  return { err: `לא ידוע איך לפתוח את ${g.name}.${g.ext}. אפשר לפתוח Shapefile (zip), GeoJSON, KML, KMZ, GPX, CSV או DXF` };
}

/**
 * Read one unit into layers: [{ name, fc, crs }] (a zip may hold several shapefiles). fc is a
 * WGS84 FeatureCollection; crs says what the file was in (gisproj.js names).
 */
export async function readLayers(g) {
  try {
    if (g.ext === "shp") return [await readShapefile(g.name, g.parts)];
    if (g.ext === "dxf") return [placeDxf(parseDxf(g.name, new Uint8Array(await g.file.arrayBuffer())))];
    if (g.ext === "zip") return await readZip(g.file, g.name);
    if (g.ext === "csv" || g.ext === "tsv" || g.ext === "txt") return [finish(g.name, parseCsv(decode(new Uint8Array(await g.file.arrayBuffer()))), null)];
    if (g.ext === "geojson" || g.ext === "json") return [readGeoJSON(g.name, decode(new Uint8Array(await g.file.arrayBuffer())))];
    if (g.ext === "kml" || g.ext === "kmz") return [finish(g.name, kmlFeatures(await readXml(g.file)), "wgs84")];
    if (g.ext === "gpx") return [finish(g.name, await gpxFeatures(g.file), "wgs84")];
  } catch (e) {
    if (e instanceof CrsAsk) throw e;
    if (e instanceof CrsError || e instanceof DxfError) throw new GisError(e.message);
    if (e instanceof GisError || e.name === "Error" && /[א-ת]/.test(e.message)) throw new GisError(e.message);
    console.warn("gis file", g.name, e);
    throw new GisError(`לא הצלחנו לקרוא את ${g.name}: ${e.message || "שגיאה"}`);
  }
  fail(`לא ידוע איך לפתוח את ${g.name}`);
}

function finish(name, fc, declared, force = false) {
  fc.features = fc.features.filter((f) => f && f.geometry && typeof f.geometry === "object");
  if (!fc.features.length) fail(`לא נמצאו ב-${name} פריטים עם מיקום`);
  if (fc.features.length > MAX_FEATURES) fail(`ב-${name} יש ${fc.features.length.toLocaleString("he-IL")} פריטים, יותר ממה שהדפדפן יכול להציג (עד ${MAX_FEATURES.toLocaleString("he-IL")}). אפשר לחתוך את השכבה לאזור קטן יותר`);
  let v = 0;
  const count = (c, d) => { if (d > 4 || !Array.isArray(c)) return; if (typeof c[0] === "number") { v++; return; } for (const x of c) { count(x, d + 1); if (v > MAX_VERTICES) return; } };
  for (const f of fc.features) {
    count(f.geometry.coordinates, 0);
    if (f.geometry.type === "GeometryCollection") for (const g of f.geometry.geometries || []) count(g && g.coordinates, 0);
    if (v > MAX_VERTICES) fail(`${name} מפורט מדי לדפדפן (יותר מ-${(MAX_VERTICES / 1e6).toLocaleString("he-IL")} מיליון נקודות). אפשר לפשט את השכבה או לחתוך אותה`);
  }
  for (const f of fc.features) f.properties = clean(f.properties);
  const crs = toWgs84(fc, declared, force);
  return { name, fc: { type: "FeatureCollection", features: fc.features }, crs };
}

// properties as the map and the card get them: plain values, bounded, no "__proto__"
function clean(p) {
  const out = {};
  if (!p || typeof p !== "object") return out;
  let n = 0;
  for (const k of Object.keys(p)) {
    if (k === "__proto__" || n >= MAX_PROPS) continue;
    let v = p[k];
    if (v == null || v === "") continue;
    if (typeof v === "object") v = JSON.stringify(v);
    if (typeof v === "string" && v.length > MAX_VALUE) v = v.slice(0, MAX_VALUE) + "…";
    if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") v = String(v);
    out[String(k).slice(0, MAX_KEY)] = v;
    n++;
  }
  return out;
}

// ---------- DXF ----------
// A CAD drawing has no .prj, so its system is guessed from where most of it lies (a stray block
// at 0,0 or a title block far away must not decide), scaled by $INSUNITS when that is what makes
// it fall in Israel (many metre drawings carry AutoCAD's default millimetres, so the plain
// numbers come first). When nothing fits, CrsAsk lets the viewer pick, and placeDxf(read, crs)
// places it as told.
export class CrsAsk extends GisError { constructor(m, read) { super(m); this.read = read; } }
const DXF_CRS = ["itm", "utm36", "wgs84"];
function parseDxf(name, buf) {
  try { return { name, ...readDxf(buf) }; }
  catch (e) { if (e instanceof DxfError) throw new GisError(`${name}.dxf: ${e.message}`); throw e; }
}
const pct = (a, q) => a[Math.min(a.length - 1, Math.max(0, Math.floor(a.length * q)))];
function firstXY(g) { let c = g && g.coordinates; while (Array.isArray(c) && Array.isArray(c[0])) c = c[0]; return Array.isArray(c) ? c : null; }
function coreRange(fc, s) {
  const xs = [], ys = [];
  for (const f of fc.features) { const c = firstXY(f.geometry); if (c && Number.isFinite(c[0]) && Number.isFinite(c[1])) { xs.push(c[0] * s); ys.push(c[1] * s); } }
  if (!xs.length) return null;
  xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
  return [pct(xs, 0.02), pct(ys, 0.02), pct(xs, 0.98), pct(ys, 0.98)];
}
const NEAR_IL = ([w, s, e, n]) => w >= 25 && e <= 45 && s >= 25 && n <= 40;
/** Place a parsed DXF: crs given (the viewer's pick) or guessed. Throws CrsAsk when it cannot tell. */
export function placeDxf(read, crs = null) {
  const { name, fc } = read;
  let use = crs, scale = 1;
  if (!use) {
    const scales = [...new Set([1, read.units || 1, 0.001, 0.01])];
    for (const s of scales) {
      const r = coreRange(fc, s);
      if (!r) break;
      const g = crsFromRange(r);
      if (g === "ics") fail("הקובץ נראה ברשת ישראל הישנה (קסיני, לפני 1993). שמרו אותו ברשת ישראל החדשה (ITM, EPSG:2039) ופתחו שוב");
      if (g === "itm" || g === "utm36" || (g === "wgs84" || g === "swap") && s === 1 && NEAR_IL(r)) { use = g; scale = s; break; }
    }
    if (!use) throw new CrsAsk(`לא זיהינו איפה נמצא השרטוט ${name}.dxf: לקבצי CAD אין קובץ מערכת קואורדינטות, והמספרים בו לא נראים כמו רשת ישראל (ITM), UTM או מעלות. בחרו את המערכת שלו`, read);
  } else if (!DXF_CRS.includes(use)) fail("מערכת קואורדינטות לא מוכרת");
  // features far from the rest (outside the system's range) are left out and counted
  let dropped = 0;
  if (!crs) {
    const keep = [];
    for (const f of fc.features) {
      const c = firstXY(f.geometry);
      const g = c && crsFromRange([c[0] * scale, c[1] * scale, c[0] * scale, c[1] * scale]);
      if (g === use) keep.push(f); else dropped++;
    }
    fc.features = keep;
  }
  if (scale !== 1 || use === "wgs84") {
    const walk = (c) => (typeof c[0] === "number" ? c.map((v, i) => (i < 2 ? v * scale : v)) : c.map(walk));
    for (const f of fc.features) {
      f.geometry = { type: f.geometry.type, coordinates: walk(f.geometry.coordinates) };
      if (f.properties._h) f.properties._h *= use === "wgs84" ? 111320 : scale;
    }
  }
  const out = finish(name, fc, use, !!crs);
  const notes = [read.note, dropped && `${dropped.toLocaleString("he-IL")} פריטים רחוקים משאר השרטוט (למשל בנקודה 0,0) הושמטו`,
    scale !== 1 && `יחידות השרטוט ${scale === 0.001 ? "מילימטרים" : scale === 0.01 ? "סנטימטרים" : "לא מטרים"}, הוקטנו למטרים`].filter(Boolean);
  const names = new Set(out.fc.features.map((f) => f.properties["שכבה"]));
  out.dxf = { layers: read.layers.filter((l) => names.has(l.name)), note: notes.join(". ") };
  return out;
}

// ---------- text ----------
// UTF-8 unless that fails; then windows-1255, the encoding of older Hebrew files from Excel and ArcView
function decode(buf, label) {
  if (label) try { return new TextDecoder(label).decode(buf).replace(/^﻿/, ""); } catch { /* unknown label */ }
  try { return new TextDecoder("utf-8", { fatal: true }).decode(buf).replace(/^﻿/, ""); }
  catch { return new TextDecoder("windows-1255").decode(buf); }
}
// a .cpg names the .dbf's encoding: "UTF-8", "1255", "ANSI 1255", "CP1255", "88591"...
function cpgLabel(text) {
  const t = String(text || "").trim().toLowerCase();
  if (!t) return null;
  if (/utf-?8/.test(t)) return "utf-8";
  const n = (/(\d{3,5})/.exec(t) || [])[1];
  if (n && /^125\d$/.test(n)) return "windows-" + n;
  if (n && /^8859\d+$/.test(n)) return "iso-8859-" + n.slice(4);
  if (n === "862") return "ibm866";   // never seen for Hebrew in practice; DOS Hebrew 862 has no TextDecoder label
  try { new TextDecoder(t); return t; } catch { return null; }
}

// ---------- zip ----------
async function readZip(file, zipName) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const entries = unzipList(buf).filter((e) => !/(^|\/)(__MACOSX|\.)/.test(e.name) && e.size > 0);
  const byExt = (x) => entries.filter((e) => extOf(e.name) === x);
  let budget = ZIP_BUDGET;
  const get = async (e) => {
    const b = new Uint8Array(await unzipEntry(buf, e, Math.min(budget, 300e6)));
    budget -= b.length;
    if (budget <= 0) fail(`${zipName} גדול מדי כשהוא פתוח (מעל ${Math.round(ZIP_BUDGET / 1e6)} מגה-בייט)`);
    return b;
  };
  const shps = byExt("shp").slice(0, MAX_ZIP_LAYERS);
  if (shps.length) {
    const out = [];
    for (const s of shps) {
      const stem = s.name.replace(/\.shp$/i, "").toLowerCase();
      const part = (x) => entries.find((e) => e.name.toLowerCase() === stem + "." + x);
      const parts = { shp: await get(s) };
      for (const x of ["dbf", "prj", "cpg"]) { const e = part(x); if (e) parts[x] = await get(e); }
      out.push(await readShapefile(shps.length > 1 ? baseOf(s.name) : zipName, parts));
    }
    return out;
  }
  // a zip of other layers (data.gov.il sometimes zips a GeoJSON or a CSV)
  const other = entries.find((e) => ["geojson", "json", "kml", "csv"].includes(extOf(e.name)));
  if (!other) {
    if (byExt("gdb").length || entries.some((e) => /\.gdb\//i.test(e.name))) fail(`ב-${zipName} יש File Geodatabase של ArcGIS, שעוד לא נתמך. אפשר לייצא ממנו Shapefile או GeoJSON`);
    if (byExt("gpkg").length) fail(`ב-${zipName} יש GeoPackage, שעוד לא נתמך. אפשר לשמור את השכבה כ-Shapefile או GeoJSON`);
    fail(`ב-${zipName} לא נמצאה שכבה: אין בו קובץ shp, GeoJSON, KML או CSV`);
  }
  const x = extOf(other.name), text = decode(await get(other)), name = baseOf(other.name);
  if (x === "csv") return [finish(name, parseCsv(text), null)];
  if (x === "kml") {
    if (/<!(DOCTYPE|ENTITY)/i.test(text.slice(0, 65536))) fail("הקובץ מכיל הגדרות DTD, שלא נתמכות בקובץ מפה");
    return [finish(name, kmlFeatures(new DOMParser().parseFromString(text, "application/xml")), "wgs84")];
  }
  return [readGeoJSON(name, text)];
}

// ---------- Shapefile ----------
async function readShapefile(name, parts) {
  const bytes = async (p) => (p == null ? null : p instanceof Uint8Array ? p : new Uint8Array(await p.arrayBuffer()));
  const shp = await bytes(parts.shp), dbf = await bytes(parts.dbf), prj = await bytes(parts.prj), cpg = await bytes(parts.cpg);
  const geoms = parseShp(shp, name);
  const rows = dbf ? parseDbf(dbf, cpg && cpgLabel(new TextDecoder().decode(cpg))) : [];
  const features = [];
  geoms.forEach((g, i) => {
    const r = rows[i];
    if (r === null) return;        // deleted in the .dbf
    features.push({ type: "Feature", properties: r || {}, geometry: g });
  });
  const declared = prj ? crsFromPrj(new TextDecoder().decode(prj)) : null;
  return finish(name, { features }, declared);
}

function parseShp(buf, name) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.length < 100 || dv.getInt32(0, false) !== 9994) fail(`קובץ ה-shp של ${name} פגום`);
  const end = Math.min(buf.length, dv.getInt32(24, false) * 2 || buf.length);
  const xy = (o) => [dv.getFloat64(o, true), dv.getFloat64(o + 8, true)];
  const out = [];
  for (let p = 100; p + 12 <= end;) {
    const len = dv.getInt32(p + 4, false) * 2, c = p + 8;
    if (len < 4 || c + len > buf.length) break;
    if (out.length >= MAX_FEATURES) fail(`ב-${name} יש יותר מ-${MAX_FEATURES.toLocaleString("he-IL")} פריטים, יותר ממה שהדפדפן יכול להציג`);
    const t = dv.getInt32(c, true);
    let g = null;
    // every count is checked against the record's own length before it is read
    if ((t === 1 || t === 11 || t === 21) && len >= 20) g = { type: "Point", coordinates: xy(c + 4) };
    else if ((t === 8 || t === 18 || t === 28) && len >= 40 && dv.getInt32(c + 36, true) >= 0 && 40 + 16 * dv.getInt32(c + 36, true) <= len) {
      const n = dv.getInt32(c + 36, true), pts = [];
      for (let i = 0; i < n; i++) pts.push(xy(c + 40 + 16 * i));
      g = n === 1 ? { type: "Point", coordinates: pts[0] } : n ? { type: "MultiPoint", coordinates: pts } : null;
    } else if ([3, 13, 23, 5, 15, 25].includes(t) && len >= 44 && dv.getInt32(c + 36, true) >= 0 && dv.getInt32(c + 40, true) >= 0
      && 44 + 4 * dv.getInt32(c + 36, true) + 16 * dv.getInt32(c + 40, true) <= len) {
      const np = dv.getInt32(c + 36, true), n = dv.getInt32(c + 40, true), o = c + 44 + 4 * np;
      const rings = [];
      for (let i = 0; i < np; i++) {
        const a = Math.max(0, Math.min(n, dv.getInt32(c + 44 + 4 * i, true))), b = i + 1 < np ? Math.max(a, Math.min(n, dv.getInt32(c + 48 + 4 * i, true))) : n;
        const r = [];
        for (let k = a; k < b; k++) r.push(xy(o + 16 * k));
        if (r.length >= 2) rings.push(r);
      }
      if (!rings.length) g = null;
      else if (t === 3 || t === 13 || t === 23) g = rings.length === 1 ? { type: "LineString", coordinates: rings[0] } : { type: "MultiLineString", coordinates: rings };
      else g = polygon(rings);
    }
    out.push(g);
    p = c + len;
  }
  return out;
}
// shapefile rings: outer rings clockwise, holes counter-clockwise; a hole goes with the outer ring that holds it
function polygon(rings) {
  const area = (r) => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[i][0] - r[j][0]) * (r[i][1] + r[j][1]); return s / 2; };   // > 0: clockwise
  const inside = (pt, r) => {
    let c = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      if ((r[i][1] > pt[1]) !== (r[j][1] > pt[1]) && pt[0] < (r[j][0] - r[i][0]) * (pt[1] - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
    }
    return c;
  };
  const polys = [], holes = [];
  for (const r of rings) (area(r) >= 0 ? polys.push([r]) : holes.push(r));   // >= 0: clockwise
  if (!polys.length) return rings.length === 1 ? { type: "Polygon", coordinates: rings } : { type: "MultiPolygon", coordinates: rings.map((r) => [r]) };
  // a hostile file with a million rings must not take minutes: past this, holes go with the first ring
  const cheap = polys.length * holes.length > 2e6;
  for (const h of holes) {
    const home = cheap ? polys[0] : polys.find((p) => inside(h[0], p[0]));
    if (home) home.push(h); else polys.push([h]);
  }
  return polys.length === 1 ? { type: "Polygon", coordinates: polys[0] } : { type: "MultiPolygon", coordinates: polys };
}

function parseDbf(buf, label) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.length < 32) return [];
  const hl = dv.getUint16(8, true), rl = dv.getUint16(10, true);
  if (hl < 33 || hl > buf.length || rl < 1) return [];   // a broken header: places without attributes
  const n = Math.min(dv.getUint32(4, true), Math.floor((buf.length - hl) / rl));
  // the encoding: the .cpg, else language driver 0x7D (Hebrew Windows), else UTF-8 if all of it decodes, else windows-1255
  let enc = label || (buf[29] === 0x7d ? "windows-1255" : null);
  if (!enc) {
    try { new TextDecoder("utf-8", { fatal: true }).decode(buf.subarray(0, Math.min(buf.length, hl + rl * 20000))); enc = "utf-8"; }
    catch { enc = "windows-1255"; }
  }
  let dec;
  try { dec = new TextDecoder(enc); } catch { dec = new TextDecoder("windows-1255"); enc = "windows-1255"; }
  const single = enc !== "utf-8";
  const fields = [];
  for (let o = 32; o + 32 <= hl && buf[o] !== 0x0d; o += 32) {
    let e = o; while (e < o + 11 && buf[e]) e++;
    fields.push({ name: dec.decode(buf.subarray(o, e)).trim() || "שדה " + (fields.length + 1), type: String.fromCharCode(buf[o + 11]).toUpperCase(), len: buf[o + 16] });
    if (fields.length >= MAX_PROPS) break;
  }
  // names twice (ArcGIS cuts at 10 characters): keep both
  const seen = new Map();
  for (const f of fields) { const k = seen.get(f.name) || 0; seen.set(f.name, k + 1); if (k) f.name += "_" + (k + 1); }
  const ascii = (a, b) => { let s = ""; for (let i = a; i < b; i++) s += String.fromCharCode(buf[i]); return s; };
  const rows = [];
  for (let i = 0; i < n; i++) {
    const base = hl + i * rl;
    if (base + rl > buf.length) break;
    if (buf[base] === 0x2a) { rows.push(null); continue; }   // "*": deleted
    const rec = single ? dec.decode(buf.subarray(base, base + rl)) : null;   // one character per byte
    const props = {};
    let o = base + 1;
    for (const f of fields) {
      const a = o, b = Math.min(o + f.len, base + rl); o = b;
      let v;
      if (f.type === "N" || f.type === "F") {
        const t = ascii(a, b).trim();
        v = t === "" || /^\*+$/.test(t) ? null : Number(t);
        if (Number.isNaN(v)) v = t;
      } else if (f.type === "L") {
        const c = String.fromCharCode(buf[a]);
        v = /[YyTt]/.test(c) ? true : /[NnFf]/.test(c) ? false : null;
      } else if (f.type === "D") {
        const t = ascii(a, b).trim();
        v = /^\d{8}$/.test(t) && t !== "00000000" ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6)}` : null;
      } else {
        const t = (single ? rec.slice(a - base, b - base) : dec.decode(buf.subarray(a, b))).replace(/\0+/g, "").trim();
        v = t === "" ? null : t;
      }
      if (v !== null) props[f.name] = v;
    }
    rows.push(props);
  }
  return rows;
}

// ---------- GeoJSON ----------
function readGeoJSON(name, text) {
  let j;
  try { j = JSON.parse(text); } catch { fail(`${name}: ה-JSON בקובץ לא תקין`); }
  let features;
  if (Array.isArray(j)) features = j;
  else if (j && j.type === "FeatureCollection") features = j.features || [];
  else if (j && j.type === "Feature") features = [j];
  else if (j && j.type && j.coordinates || j && j.type === "GeometryCollection") features = [{ type: "Feature", properties: {}, geometry: j }];
  else fail(`${name}: זה לא קובץ GeoJSON`);
  features = features.filter((f) => f && f.type === "Feature").map((f) => ({ type: "Feature", properties: flat(f.properties), geometry: f.geometry }));
  return finish(name, { features }, crsFromGeoJSON(j));
}
// nested values as text, so the map and the card can show them
function flat(p) {
  const out = {};
  for (const [k, v] of Object.entries(p || {})) {
    if (v == null || v === "") continue;
    out[k] = typeof v === "object" ? JSON.stringify(v).slice(0, 500) : v;
  }
  return out;
}

// ---------- KML ----------
const kids = (el, name) => [...el.children].filter((c) => c.localName === name);
const kid = (el, name) => kids(el, name)[0];
const textOf = (el) => (el ? el.textContent.trim() : "");
function kmlCoords(t) {
  return String(t || "").trim().split(/\s+/).map((s) => s.split(",").map(Number)).filter((c) => c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]))
    .map((c) => (Number.isFinite(c[2]) ? [c[0], c[1], c[2]] : [c[0], c[1]]));
}
function kmlGeoms(el, out) {
  for (const c of el.children) {
    const n = c.localName;
    if (n === "Point") { const p = kmlCoords(textOf(kid(c, "coordinates")))[0]; if (p) out.push({ type: "Point", coordinates: p }); }
    else if (n === "LineString" || n === "LinearRing") { const l = kmlCoords(textOf(kid(c, "coordinates"))); if (l.length >= 2) out.push({ type: "LineString", coordinates: l }); }
    else if (n === "Polygon") {
      const ring = (b) => (b && kid(b, "LinearRing") ? kmlCoords(textOf(kid(kid(b, "LinearRing"), "coordinates"))) : []);
      const rings = [ring(kid(c, "outerBoundaryIs")), ...kids(c, "innerBoundaryIs").map(ring)].filter((r) => r.length >= 3);
      if (rings.length) out.push({ type: "Polygon", coordinates: rings });
    } else if (n === "MultiGeometry" || n === "MultiTrack") kmlGeoms(c, out);
    else if (n === "Track") {
      const l = [...c.children].filter((x) => x.localName === "coord").map((x) => x.textContent.trim().split(/\s+/).map(Number)).filter((v) => v.length >= 2 && v.every(Number.isFinite));
      if (l.length >= 2) out.push({ type: "LineString", coordinates: l });
    }
  }
  return out;
}
// a description is often HTML (Google My Maps writes "name: value<br>"): plain text only, never markup
function plainText(html) {
  if (!/[<&]/.test(html)) return html;
  const doc = new DOMParser().parseFromString(String(html).replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|tr|li)>/gi, "\n"), "text/html");
  return (doc.body.textContent || "").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
}
function kmlFeatures(doc) {
  if (!doc) fail("הקובץ לא נקרא");
  const features = [];
  for (const pm of doc.getElementsByTagNameNS("*", "Placemark")) {
    const props = {};
    const name = textOf(kid(pm, "name")), desc = plainText(textOf(kid(pm, "description")));
    if (name) props.name = name;
    const ed = kid(pm, "ExtendedData");
    if (ed) {
      for (const d of kids(ed, "Data")) { const v = textOf(kid(d, "value")); if (v) props[d.getAttribute("name") || "שדה"] = v; }
      for (const sd of kids(ed, "SchemaData")) for (const s of kids(sd, "SimpleData")) { const v = textOf(s); if (v) props[s.getAttribute("name") || "שדה"] = v; }
    }
    if (desc && !Object.values(props).includes(desc)) props.description = desc.slice(0, 2000);
    for (const g of kmlGeoms(pm, [])) features.push({ type: "Feature", properties: props, geometry: g });
  }
  if (!features.length && doc.getElementsByTagNameNS("*", "NetworkLink").length) fail("הקובץ רק מפנה לנתונים ברשת (NetworkLink), ואין בו שכבה");
  return { features };
}

// ---------- GPX (as a layer, when asked): the route reader's lines and points ----------
async function gpxFeatures(file) {
  const r = await parseFile(file);
  const features = [];
  for (const l of r.lines) features.push({ type: "Feature", properties: l.name ? { name: l.name } : {},
    geometry: { type: "MultiLineString", coordinates: l.parts.map((p) => p.map((c) => [c[0], c[1]])) } });
  for (const p of r.points) features.push({ type: "Feature", properties: p.name ? { name: p.name } : {}, geometry: { type: "Point", coordinates: [p.lng, p.lat] } });
  return { features };
}

// ---------- CSV ----------
const N = (h) => h.toLowerCase().replace(/["'׳״.\s_\-()]/g, "");
const COLS = {
  lat: /^(lat|latitude|wgslat|latwgs|latwgs84|y4326|קורוחב|רוחב|רוחבגאוגרפי)$/,
  lon: /^(lon|lng|long|longitude|wgslon|wgslng|lonwgs|lonwgs84|lngwgs84|x4326|קואורך|אורך|אורךגאוגרפי)$/,
  x: /^(x|east|easting|xitm|itmx|xcoord|coordx|pointx|נצx|נ?צ?מזרח|מזרח|קואורדינטתx|קואורדינטהx|ציר?x)$/,
  y: /^(y|north|northing|yitm|itmy|ycoord|coordy|pointy|נצy|נ?צ?צפון|צפון|קואורדינטתy|קואורדינטהy|ציר?y)$/,
  pair: /^(נצ|coordinates|coords|coord|location|latlon|latlng|מיקום|קואורדינטות)$/,
  wkt: /^(wkt|geom|geometry|thegeom|shape|geometrywkt|wktgeom|wktgeometry|גאומטריה)$/,
};
const WKT_RE = /^\s*(SRID=\d+;)?\s*(MULTI)?(POINT|LINESTRING|POLYGON)\s*(Z|M|ZM)?\s*\(/i;
function parseCsv(text) {
  const head = text.slice(0, (text.indexOf("\n") + 1 || text.length + 1) - 1);
  const delim = ["\t", ";", ",", "|"].map((d) => [d, head.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = csvRows(text, delim);
  if (rows.length < 2) fail("בקובץ ה-CSV אין שורות נתונים");
  const header = rows[0].map((h, i) => h.trim() || "עמודה " + (i + 1));
  const data = rows.slice(1).filter((r) => r.some((v) => v.trim() !== ""));
  const find = (re) => header.findIndex((h) => re.test(N(h)));
  const sample = (i) => data.slice(0, 50).map((r) => (r[i] || "").trim()).filter(Boolean);
  let wkt = find(COLS.wkt);
  if (wkt < 0 || !sample(wkt).some((v) => WKT_RE.test(v))) wkt = header.findIndex((_, i) => { const s = sample(i); return s.length && s.every((v) => WKT_RE.test(v)); });
  let xi = find(COLS.lon), yi = find(COLS.lat);
  if (xi < 0 || yi < 0) { xi = find(COLS.x); yi = find(COLS.y); }
  const pi = xi < 0 || yi < 0 ? find(COLS.pair) : -1;
  const num = (s) => { const v = Number(String(s ?? "").trim().replace(/[\s,](?=\d{3}\b)/g, "")); return String(s ?? "").trim() === "" ? NaN : v; };
  let pairLatFirst = true;
  if (wkt < 0 && pi < 0 && (xi < 0 || yi < 0))
    fail("לא מצאנו בקובץ עמודות של מיקום. צריך עמודות lat ו-lon (או קו רוחב וקו אורך), x ו-y (למשל ברשת ישראל), או עמודת WKT");
  if (pi >= 0) {
    // "31.77, 35.21": latitude first, as people write it; Israel's longitude is the larger number
    const s = sample(pi).map((v) => v.split(/[,;\s]+/).map(Number)).filter((a) => a.length >= 2);
    pairLatFirst = !s.length || s[0][0] < s[0][1] || s[0][0] > 1000;
  }
  const features = [];
  for (const r of data) {
    let g = null;
    if (wkt >= 0) g = parseWkt(r[wkt] || "");
    else if (pi >= 0) {
      const a = String(r[pi] || "").split(/[,;\s]+/).map(Number);
      if (a.length >= 2 && Number.isFinite(a[0]) && Number.isFinite(a[1])) g = { type: "Point", coordinates: pairLatFirst && a[0] < 1000 ? [a[1], a[0]] : [a[0], a[1]] };
    } else {
      const x = num(r[xi]), y = num(r[yi]);
      if (Number.isFinite(x) && Number.isFinite(y) && (x || y)) g = { type: "Point", coordinates: [x, y] };
    }
    if (!g) continue;
    const props = {};
    header.forEach((h, i) => { if (i === wkt) return; const v = (r[i] ?? "").trim(); if (v !== "") props[h] = v; });
    features.push({ type: "Feature", properties: props, geometry: g });
  }
  if (!features.length) fail("לא נמצאו בקובץ שורות עם מיקום תקין");
  return { features };
}
function csvRows(text, d) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"' && cell === "") q = true;
    else if (c === d) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
// WKT and EWKT: (MULTI)POINT / LINESTRING / POLYGON, Z and M dropped
export function parseWkt(s) {
  const m = WKT_RE.exec(s);
  if (!m) return null;
  const multi = !!m[2], kind = m[3].toUpperCase();
  const body = s.slice(m[0].length - 1).trim();
  let depth = 0, pos = 0;
  // to nested arrays: "(" opens, ")" closes, numbers in pairs
  const read = () => {
    const out = [];
    pos++; depth++;
    if (depth > 4) throw new Error("too deep");
    let cur = "";
    const flush = () => { const t = cur.trim(); if (t) { const v = t.split(/\s+/).map(Number); if (v.length >= 2 && Number.isFinite(v[0]) && Number.isFinite(v[1])) out.push([v[0], v[1]]); } cur = ""; };
    while (pos < body.length) {
      const c = body[pos];
      if (c === "(") { flush(); out.push(read()); continue; }
      if (c === ")") { flush(); pos++; depth--; return out; }
      if (c === ",") { flush(); pos++; continue; }
      cur += c; pos++;
    }
    flush();
    return out;
  };
  let a;
  try { a = read(); } catch { return null; }
  const pts = (x) => (Array.isArray(x[0]) && typeof x[0][0] === "number" ? x : x.map((y) => y[0]).filter(Boolean));
  if (kind === "POINT") {
    if (!multi) return a[0] ? { type: "Point", coordinates: a[0] } : null;
    const p = pts(a);
    return p.length ? { type: "MultiPoint", coordinates: p } : null;
  }
  if (kind === "LINESTRING") return multi ? { type: "MultiLineString", coordinates: a } : { type: "LineString", coordinates: a };
  return multi ? { type: "MultiPolygon", coordinates: a } : { type: "Polygon", coordinates: a };
}
