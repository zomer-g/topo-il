// Reading route files in the browser: KML, KMZ (zipped KML), GPX and GeoJSON.
// Nothing is uploaded. The result of parseFile() is
//   { lines: [{ name, parts: [[[lng, lat, ele?], ...], ...] }], points: [{ name, lng, lat }] }
// where a line is one track or route, and its parts are segments drawn apart
// (GPX trkseg, KML MultiGeometry, GeoJSON MultiLineString).
// Errors are thrown with a Hebrew message for the user.

import { toWgs84, crsFromGeoJSON, CrsError } from "./gisproj.js";

export const ACCEPT = ".kml,.kmz,.gpx,.geojson,.json";
const MAX_POINTS = 20000;     // per file, after simplification for display
const MAX_WPT = 2000;

class FileError extends Error {}
const fail = (msg) => { throw new FileError(msg); };

/** Read a File (or Blob with a name) into lines and points. */
export async function parseFile(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (!buf.length) fail("הקובץ ריק");
  const ext = (file.name || "").toLowerCase().split(".").pop();
  let out;
  if (ext === "kmz" || (buf[0] === 0x50 && buf[1] === 0x4b)) out = parseKml(await kmlFromZip(buf));
  else {
    const text = decodeText(buf);
    const head = text.slice(0, 2000).trimStart();
    if (ext === "geojson" || ext === "json" || head.startsWith("{")) out = parseGeoJSON(text);
    else {
      const doc = parseXml(text);
      const root = doc.documentElement.localName.toLowerCase();
      if (root === "gpx") out = parseGpx(doc);
      else if (root === "kml" || doc.getElementsByTagNameNS("*", "Placemark").length) out = parseKml(doc);
      else fail("הפורמט לא מוכר. אפשר לפתוח KML, KMZ, GPX או GeoJSON");
    }
  }
  return finish(out);
}

/**
 * The file's XML document (KML, the KML inside a KMZ, or GPX), or null for
 * GeoJSON, for readers that need more than lines (a Google Earth tour, flightfiles.js).
 */
export async function readXml(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (!buf.length) fail("הקובץ ריק");
  const ext = (file.name || "").toLowerCase().split(".").pop();
  if (ext === "kmz" || (buf[0] === 0x50 && buf[1] === 0x4b)) return kmlFromZip(buf);
  const text = decodeText(buf);
  if (ext === "geojson" || ext === "json" || text.trimStart().startsWith("{")) return null;
  return parseXml(text);
}

// ---------- text and XML ----------
// UTF-8 unless the XML declaration names another encoding (old Hebrew files: windows-1255)
function decodeText(buf) {
  let text = new TextDecoder("utf-8").decode(buf);
  const m = text.slice(0, 200).match(/^\s*<\?xml[^>]*encoding=["']([\w-]+)["']/i);
  if (m && !/^utf-?8$/i.test(m[1])) {
    try { text = new TextDecoder(m[1].toLowerCase()).decode(buf); } catch { /* unknown label: keep UTF-8 */ }
  }
  return text.replace(/^﻿/, "");
}
// A file is the viewer's own, but may come from anywhere: no DTD (entity expansion, "billion
// laughs"), and a zip entry may not unpack past MAX_UNZIP (a zip bomb), so a hostile file
// cannot hang or exhaust the tab. Nothing in a file is ever sent anywhere.
const MAX_UNZIP = 300e6;
const MAX_ZIP_ENTRIES = 5000;
function parseXml(text) {
  if (/<!(DOCTYPE|ENTITY)/i.test(text.slice(0, 65536))) fail("הקובץ מכיל הגדרות DTD, שלא נתמכות בקובץ מפה");
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) fail("הקובץ פגום: ה-XML בו לא תקין");
  return doc;
}
const tags = (el, name) => Array.from(el.getElementsByTagNameNS("*", name));
function childText(el, name) {
  for (const c of el.children) if (c.localName === name) return c.textContent.trim();
  return "";
}
const okLL = (lng, lat) => Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lng || lat);
function pt(lng, lat, ele) {
  if (!okLL(lng, lat)) return null;
  return Number.isFinite(ele) ? [lng, lat, ele] : [lng, lat];
}

// ---------- GPX ----------
function parseGpx(doc) {
  const lines = [], points = [];
  const seq = (els) => els.map((p) => pt(+p.getAttribute("lon"), +p.getAttribute("lat"), parseFloat(childText(p, "ele")))).filter(Boolean);
  for (const trk of tags(doc, "trk")) {
    const parts = tags(trk, "trkseg").map((s) => seq(tags(s, "trkpt")));
    lines.push({ name: childText(trk, "name"), parts });
  }
  for (const rte of tags(doc, "rte")) lines.push({ name: childText(rte, "name"), parts: [seq(tags(rte, "rtept"))] });
  for (const w of tags(doc, "wpt")) {
    const p = pt(+w.getAttribute("lon"), +w.getAttribute("lat"));
    if (p) points.push({ name: childText(w, "name"), lng: p[0], lat: p[1] });
  }
  return { lines, points };
}

// ---------- KML ----------
function kmlCoords(text) {
  return text.replace(/\s*,\s*/g, ",").trim().split(/\s+/).map((t) => {
    const [lng, lat, ele] = t.split(",").map(Number);
    return pt(lng, lat, ele);
  }).filter(Boolean);
}
function parseKml(doc) {
  const lines = [], points = [];
  const marks = tags(doc, "Placemark");
  for (const pm of marks) {
    const name = childText(pm, "name");
    const parts = [];
    for (const g of [...tags(pm, "LineString"), ...tags(pm, "LinearRing")]) {
      const c = tags(g, "coordinates")[0];
      if (c) parts.push(kmlCoords(c.textContent));
    }
    // gx:Track (and KML 2.3 Track): <gx:coord>lng lat alt</gx:coord>
    for (const t of tags(pm, "Track")) {
      parts.push(tags(t, "coord").map((c) => {
        const [lng, lat, ele] = c.textContent.trim().split(/\s+/).map(Number);
        return pt(lng, lat, ele);
      }).filter(Boolean));
    }
    if (parts.length) lines.push({ name, parts });
    for (const p of tags(pm, "Point")) {
      const c = tags(p, "coordinates")[0];
      const ll = c && kmlCoords(c.textContent)[0];
      if (ll) points.push({ name, lng: ll[0], lat: ll[1] });
    }
  }
  if (!marks.length && tags(doc, "NetworkLink").length) fail("הקובץ רק מפנה לנתונים ברשת (NetworkLink), ואין בו מסלול");
  return { lines, points };
}

// ---------- KMZ: a zip; take doc.kml or the first .kml in it ----------
async function kmlFromZip(buf) {
  const files = unzipList(buf);
  const kml = files.find((f) => /(^|\/)doc\.kml$/i.test(f.name)) || files.find((f) => /\.kml$/i.test(f.name));
  if (!kml) fail("בקובץ ה-KMZ אין קובץ KML");
  return parseXml(decodeText(await unzipEntry(buf, kml)));
}
export function unzipList(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // end of central directory: signature 0x06054b50, in the last 64 KB
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) fail("הקובץ הדחוס פגום (לא קובץ zip תקין)");
  const count = Math.min(dv.getUint16(eocd + 10, true), MAX_ZIP_ENTRIES);
  let p = dv.getUint32(eocd + 16, true);
  const out = [];
  for (let k = 0; k < count && p + 46 <= buf.length; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    const offset = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nl));
    out.push({ name, method, size, usize, offset });
    p += 46 + nl + xl + cl;
  }
  return out;
}
export async function unzipEntry(buf, f, max = MAX_UNZIP) {
  const big = () => fail(`קובץ בתוך ה-zip גדול מדי כשהוא פתוח (מעל ${Math.round(max / 1e6)} מגה-בייט)`);
  if (f.usize > max) big();
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const o = f.offset;
  if (dv.getUint32(o, true) !== 0x04034b50) fail("הקובץ הדחוס פגום");
  const start = o + 30 + dv.getUint16(o + 26, true) + dv.getUint16(o + 28, true);
  const data = buf.subarray(start, start + f.size);
  if (f.method === 0) { if (data.length > max) big(); return data; }
  if (f.method !== 8) fail("הקובץ דחוס בשיטה שלא נתמכת");
  if (typeof DecompressionStream === "undefined") fail("הדפדפן הזה לא יודע לפתוח קובץ דחוס. אפשר לחלץ את הקבצים שבו ולפתוח אותם");
  // count while unpacking: the sizes in the zip's directory may lie
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const parts = [];
  let total = 0;
  for (;;) {
    let r;
    try { r = await reader.read(); } catch { fail("הקובץ הדחוס פגום"); }
    if (r.done) break;
    total += r.value.length;
    if (total > max) { reader.cancel().catch(() => {}); big(); }
    parts.push(r.value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// ---------- GeoJSON ----------
function parseGeoJSON(text) {
  let j;
  try { j = JSON.parse(text); } catch { fail("הקובץ פגום: ה-JSON בו לא תקין"); }
  // rings of Israeli TM Grid (ITM) or another known grid: to WGS84 first (gisproj.js)
  const fc = j && j.type === "FeatureCollection" ? j : j && j.type === "Feature" ? { features: [j] } : { features: [{ geometry: j }] };
  fc.features = (fc.features || []).filter((f) => f && typeof f === "object");
  try { toWgs84(fc, crsFromGeoJSON(j)); } catch (e) { if (e instanceof CrsError) fail(e.message); throw e; }
  j = { type: "FeatureCollection", features: fc.features };
  const lines = [], points = [];
  const seq = (cs) => (Array.isArray(cs) ? cs.map((c) => Array.isArray(c) && pt(+c[0], +c[1], +c[2])).filter(Boolean) : []);
  const nameOf = (p) => (p && (p.name || p.Name || p.NAME || p.title || p.shem || p["שם"])) || "";
  function geom(g, name) {
    if (!g) return;
    const c = g.coordinates;
    switch (g.type) {
      case "LineString": lines.push({ name, parts: [seq(c)] }); break;
      case "MultiLineString": lines.push({ name, parts: (c || []).map(seq) }); break;
      case "Polygon": lines.push({ name, parts: (c || []).map(seq) }); break;
      case "MultiPolygon": lines.push({ name, parts: (c || []).flatMap((poly) => (poly || []).map(seq)) }); break;
      case "Point": { const p = seq([c])[0]; if (p) points.push({ name, lng: p[0], lat: p[1] }); break; }
      case "MultiPoint": for (const p of seq(c)) points.push({ name, lng: p[0], lat: p[1] }); break;
      case "GeometryCollection": for (const x of g.geometries || []) geom(x, name); break;
    }
  }
  function walk(o) {
    if (!o || typeof o !== "object") return;
    if (o.type === "FeatureCollection") for (const f of o.features || []) walk(f);
    else if (o.type === "Feature") geom(o.geometry, String(nameOf(o.properties)));
    else geom(o, "");
  }
  walk(j);
  return { lines, points };
}

// ---------- clean up and simplify ----------
function finish({ lines, points }) {
  for (const l of lines) {
    l.name = (l.name || "").trim();
    l.parts = l.parts.map(dedupe).filter((p) => p.length >= 2);
  }
  lines = lines.filter((l) => l.parts.length);
  points = points.slice(0, MAX_WPT).map((p) => ({ ...p, name: (p.name || "").trim() }));
  if (!lines.length && !points.length) fail("לא נמצאו בקובץ מסלולים או נקודות");
  const before = lines.reduce((s, l) => s + l.parts.reduce((t, p) => t + p.length, 0), 0);
  let after = before;
  // very long tracks: Douglas-Peucker, loosened until the whole file fits
  for (let tol = 1; after > MAX_POINTS && tol < 5000; tol *= 2) {
    for (const l of lines) l.parts = l.parts.map((p) => simplify(p, tol));
    after = lines.reduce((s, l) => s + l.parts.reduce((t, p) => t + p.length, 0), 0);
  }
  return { lines, points, simplified: after < before ? { before, after } : null };
}
function dedupe(p) {
  return p.filter((c, i) => !i || c[0] !== p[i - 1][0] || c[1] !== p[i - 1][1]);
}

/** Douglas-Peucker with a tolerance in metres; keeps the first and last point. */
export function simplify(coords, tolM) {
  const n = coords.length;
  if (n < 3) return coords.slice();
  const lat0 = coords[0][1] * Math.PI / 180, kx = 111320 * Math.cos(lat0), ky = 110540;
  const X = (c) => c[0] * kx, Y = (c) => c[1] * ky;
  const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = X(coords[a]), ay = Y(coords[a]), bx = X(coords[b]), by = Y(coords[b]);
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    let md = 0, mi = -1;
    for (let i = a + 1; i < b; i++) {
      const px = X(coords[i]) - ax, py = Y(coords[i]) - ay;
      let d;
      if (!L2) d = Math.hypot(px, py);
      else {
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / L2));
        d = Math.hypot(px - t * dx, py - t * dy);
      }
      if (d > md) { md = d; mi = i; }
    }
    if (md > tolM && mi > 0) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return coords.filter((_, i) => keep[i]);
}

/** Simplify until at most max points remain. */
export function simplifyTo(coords, max) {
  let out = coords, tol = 2;
  while (out.length > max && tol < 1e6) { out = simplify(coords, tol); tol *= 1.6; }
  return out;
}
