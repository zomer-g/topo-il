// Reading a DXF drawing (AutoCAD's exchange format, ASCII or binary) into a FeatureCollection with
// the drawing's own look, in the browser only. Our own reader, like the SHP and DBF one: the
// format is a flat list of (group code, value) pairs, and owning it lets every count in the file
// be checked against hard limits. Research and choices: docs/dxf-dwg-layers.md.
//
// Geometry: LINE, LWPOLYLINE / POLYLINE (bulges as arcs, closed ones as areas), ARC, CIRCLE,
// ELLIPSE, SPLINE (sampled NURBS, or its fit points), POINT, TEXT / MTEXT / ATTRIB (as labels,
// MTEXT codes stripped), INSERT of blocks (nested up to MAX_DEPTH, scale, rotation, arrays, the
// block's attributes as fields), DIMENSION (its drawn block), LEADER, HATCH / SOLID / TRACE /
// 3DFACE as areas. 2D entities are taken from their object coordinate system (extrusion 210/220/230,
// AutoCAD's arbitrary axis rule), so mirrored arcs land right. Paper space (67=1) is left out.
// Anything else is counted and named in the result's note.
//
// Look: each feature carries what the map needs as properties starting with "_": _c colour (ACI
// with BYLAYER / BYBLOCK resolved, or true colour 420), _w line width in pixels (370), _d dash
// class (0 solid, 1 dashed, 2 dotted, 3 dash dot, 4 dash dot dot; from the line type's pattern or
// name), _f fill opacity, and for texts _t text, _h height in drawing units, _r rotation (degrees,
// counter-clockwise), _a anchor. The fields a viewer sees are Hebrew: שכבה, סוג, צבע, סוג קו,
// עובי קו, טקסט, בלוק, גובה, and the block attributes.
//
// Coordinates stay in drawing units; gisfiles.js picks the system (ITM, UTM 36N, WGS84, with
// $INSUNITS scaling for mm / cm files) and converts.

export class DxfError extends Error {}
const fail = (m) => { throw new DxfError(m); };

const MAX_DEPTH = 8;               // block nesting
const MAX_FEATURES = 300000;       // features out, after expanding blocks
const MAX_VERTICES = 6000000;
const MAX_INSERT_STEPS = 2000000;  // block entities visited while expanding, in all
const MAX_ARRAY = 100000;          // columns x rows of one array insert
const MAX_TEXT = 2000;
const MAX_ATTRS = 20;

// ---------- reading the pairs ----------
const BIN_SENTINEL = "AutoCAD Binary DXF\r\n\x1a\x00";

/** The bytes as a list of [code, value] pairs (flat: codes[i], values[i]). */
export function pairs(buf) {
  const head = String.fromCharCode(...buf.subarray(0, 22));
  return head === BIN_SENTINEL ? binaryPairs(buf) : asciiPairs(buf);
}

function codepageOf(latin) {
  const m = /\$DWGCODEPAGE\s*\r?\n\s*3\s*\r?\n\s*(\S+)/i.exec(latin);
  const n = m && (/(\d{3,4})/.exec(m[1]) || [])[1];
  return n && /^(125\d|874|932|936|949|950)$/.test(n) ? (n.length === 4 ? "windows-" + n : n === "874" ? "windows-874" : { 932: "shift_jis", 936: "gbk", 949: "euc-kr", 950: "big5" }[n]) : null;
}
function acadVer(latin) {
  const m = /\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*AC(\d{4})/i.exec(latin);
  return m ? +m[1] : 0;
}
// AutoCAD 2007 (AC1021) and later write UTF-8; older files are in $DWGCODEPAGE (ANSI_1255 for Hebrew)
function decoderFor(buf) {
  const latin = new TextDecoder("latin1").decode(buf.subarray(0, Math.min(buf.length, 65536)));
  const ver = acadVer(latin);
  if (ver >= 1021) return new TextDecoder("utf-8");
  try { new TextDecoder("utf-8", { fatal: true }).decode(buf); return new TextDecoder("utf-8"); } catch { /* not UTF-8 */ }
  let cp = codepageOf(latin);
  // many Israeli files keep AutoCAD's default ANSI_1252 while their text is Hebrew: bytes 0xE0 to
  // 0xFA (the Hebrew letters in windows-1255) outnumbering the other high bytes give it away
  if (cp !== "windows-1255") {
    let heb = 0, other = 0;
    for (let k = 0, n = Math.min(buf.length, 4e6); k < n; k++) { const b = buf[k]; if (b >= 0xe0 && b <= 0xfa) heb++; else if (b >= 0x80) other++; }
    if (heb > 2 * other) cp = "windows-1255";
  }
  if (cp) try { return new TextDecoder(cp); } catch { /* unknown label */ }
  return new TextDecoder("windows-1255");
}

function asciiPairs(buf) {
  const text = decoderFor(buf).decode(buf).replace(/^﻿/, "");
  const codes = [], values = [];
  let pos = 0;
  const n = text.length;
  const line = () => {
    if (pos >= n) return null;
    let e = text.indexOf("\n", pos);
    if (e < 0) e = n;
    let s = text.slice(pos, e);
    pos = e + 1;
    if (s.endsWith("\r")) s = s.slice(0, -1);
    return s;
  };
  for (;;) {
    const c = line();
    if (c === null) break;
    const v = line();
    if (v === null) break;
    const code = parseInt(c, 10);
    if (!Number.isFinite(code)) {
      if (!codes.length) fail("זה לא נראה כמו קובץ DXF (חסרים קודי הקבוצה בתחילתו)");
      fail("קובץ ה-DXF פגום (שורה שאינה קוד קבוצה)");
    }
    codes.push(code);
    values.push(typeOf(code) === "s" ? v : Number(v.trim()));
  }
  if (!codes.length) fail("קובץ ה-DXF ריק");
  return { codes, values };
}

// the value type of a group code (DXF reference, "Group Code Value Types")
function typeOf(c) {
  if (c >= 10 && c <= 59 || c >= 110 && c <= 149 || c >= 210 && c <= 239 || c >= 460 && c <= 469 || c >= 1010 && c <= 1059) return "d";
  if (c >= 60 && c <= 79 || c >= 170 && c <= 179 || c >= 270 && c <= 289 || c >= 370 && c <= 389 || c >= 400 && c <= 409 || c >= 1060 && c <= 1070) return "i16";
  if (c >= 90 && c <= 99 || c >= 420 && c <= 429 || c >= 440 && c <= 459 || c === 1071) return "i32";
  if (c >= 160 && c <= 169) return "i64";
  if (c >= 290 && c <= 299) return "b";
  if (c >= 310 && c <= 319 || c === 1004) return "bin";
  return "s";
}

function binaryPairs(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const dec = (() => {
    // a first pass over the header's strings is not worth it: try UTF-8, else Hebrew
    const u = new TextDecoder("utf-8", { fatal: true }), w = new TextDecoder("windows-1255");
    return (b) => { try { return u.decode(b); } catch { return w.decode(b); } };
  })();
  // R12 binary files have one-byte codes (255 then two bytes for a big one), R13 and later two
  let p = 22;
  const wide = buf[p] === 0 && buf[p + 1] === 0;
  const codes = [], values = [];
  const need = (k) => { if (p + k > buf.length) fail("קובץ ה-DXF הבינרי קטוע"); };
  while (p < buf.length) {
    let code;
    if (wide) { need(2); code = dv.getUint16(p, true); p += 2; }
    else { need(1); code = buf[p++]; if (code === 255) { need(2); code = dv.getUint16(p, true); p += 2; } }
    const t = typeOf(code);
    let v;
    if (t === "d") { need(8); v = dv.getFloat64(p, true); p += 8; }
    else if (t === "i16") { need(2); v = dv.getInt16(p, true); p += 2; }
    else if (t === "i32") { need(4); v = dv.getInt32(p, true); p += 4; }
    else if (t === "i64") { need(8); v = Number(dv.getBigInt64(p, true)); p += 8; }
    else if (t === "b") { need(1); v = buf[p++]; }
    else if (t === "bin") { need(1); const k = buf[p++]; need(k); p += k; v = ""; }
    else {
      const e = buf.indexOf(0, p);
      if (e < 0) fail("קובץ ה-DXF הבינרי קטוע");
      v = dec(buf.subarray(p, e));
      p = e + 1;
    }
    codes.push(code); values.push(v);
    if (code === 0 && v === "EOF") break;
  }
  return { codes, values };
}

// ---------- sections, tables, blocks ----------
// an entity: { type, g: [code, value, code, value, ...] } plus children (VERTEX, ATTRIB)
function structure({ codes, values }) {
  const header = {}, layers = new Map(), ltypes = new Map(), blocks = new Map(), entities = [];
  let i = 0;
  const N = codes.length;
  const readEntity = () => {           // at a code 0: reads until the next code 0
    const e = { type: String(values[i]).trim().toUpperCase(), g: [] };
    i++;
    while (i < N && codes[i] !== 0) { e.g.push(codes[i], values[i]); i++; }
    return e;
  };
  const readEntities = (until, out) => {
    while (i < N) {
      if (codes[i] !== 0) { i++; continue; }
      const t = String(values[i]).trim().toUpperCase();
      if (until.includes(t)) return t;
      const e = readEntity();
      if (e.type === "POLYLINE" || e.type === "INSERT" && get(e, 66, 0) === 1) {
        e.kids = [];
        while (i < N && codes[i] === 0) {
          const k = String(values[i]).trim().toUpperCase();
          if (k === "SEQEND") { readEntity(); break; }
          if (k !== "VERTEX" && k !== "ATTRIB") break;
          e.kids.push(readEntity());
        }
      }
      out.push(e);
    }
    return null;
  };
  while (i < N) {
    if (!(codes[i] === 0 && values[i] === "SECTION")) { i++; continue; }
    i++;
    const name = codes[i] === 2 ? String(values[i]).trim().toUpperCase() : "";
    i++;
    if (name === "HEADER") {
      let v = null;
      while (i < N && !(codes[i] === 0 && values[i] === "ENDSEC")) {
        if (codes[i] === 9) { v = String(values[i]).trim(); header[v] = header[v] || {}; }
        else if (v) header[v][codes[i]] = values[i];
        i++;
      }
    } else if (name === "TABLES") {
      while (i < N && !(codes[i] === 0 && values[i] === "ENDSEC")) {
        if (codes[i] === 0 && (values[i] === "LAYER" || values[i] === "LTYPE")) {
          const e = readEntity();
          const nm = String(get(e, 2, "")).trim();
          if (!nm) continue;
          if (e.type === "LAYER") {
            if (layers.size < 5000) layers.set(nm.toUpperCase(), { name: nm, color: get(e, 62, 7), tc: get(e, 420, null), flags: get(e, 70, 0), lt: String(get(e, 6, "CONTINUOUS")), lw: get(e, 370, -3), plot: get(e, 290, 1) });
          } else if (ltypes.size < 2000) {
            ltypes.set(nm.toUpperCase(), { name: nm, desc: String(get(e, 3, "")), els: all(e, 49).map(Number) });
          }
        } else i++;
      }
    } else if (name === "BLOCKS") {
      while (i < N && !(codes[i] === 0 && values[i] === "ENDSEC")) {
        if (codes[i] === 0 && values[i] === "BLOCK") {
          const b = readEntity();
          const nm = String(get(b, 2, "")).trim().toUpperCase();
          const ents = [];
          readEntities(["ENDBLK", "ENDSEC"], ents);
          if (i < N && values[i] === "ENDBLK") readEntity();
          if (nm && blocks.size < 20000) blocks.set(nm, { name: String(get(b, 2, "")).trim(), base: [get(b, 10, 0), get(b, 20, 0)], ents });
        } else i++;
      }
    } else if (name === "ENTITIES") {
      readEntities(["ENDSEC"], entities);
    } else {
      while (i < N && !(codes[i] === 0 && values[i] === "ENDSEC")) i++;
    }
  }
  return { header, layers, ltypes, blocks, entities };
}
function get(e, code, dflt) { const g = e.g; for (let k = 0; k < g.length; k += 2) if (g[k] === code) return g[k + 1]; return dflt; }
function all(e, code) { const g = e.g, out = []; for (let k = 0; k < g.length; k += 2) if (g[k] === code) out.push(g[k + 1]); return out; }

// ---------- colours ----------
// AutoCAD Color Index: 1-9 named, 10-249 24 hues x 5 shades x full / half saturation, 250-255 greys
const ACI = (() => {
  const t = new Array(256);
  const fixed = { 0: 0x000000, 1: 0xff0000, 2: 0xffff00, 3: 0x00ff00, 4: 0x00ffff, 5: 0x0000ff, 6: 0xff00ff, 7: 0xffffff, 8: 0x808080, 9: 0xc0c0c0,
    250: 0x333333, 251: 0x505050, 252: 0x696969, 253: 0x828282, 254: 0xbebebe, 255: 0xffffff };
  const V = [255, 165, 127, 76, 38];
  for (let i = 10; i <= 249; i++) {
    const h = Math.floor((i - 10) / 10) * 15, k = (i - 10) % 10, v = V[k >> 1], s = k & 1 ? 0.5 : 1;
    const c = v, m = Math.floor(v * (1 - s)), f = (h % 60) / 60;
    const up = Math.floor(m + (c - m) * f), dn = Math.floor(m + (c - m) * (1 - f));
    const [r, g, b] = [[c, up, m], [dn, c, m], [m, c, up], [m, dn, c], [up, m, c], [c, m, dn]][Math.floor(h / 60) % 6];
    t[i] = (r << 16) | (g << 8) | b;
  }
  for (const [k, v] of Object.entries(fixed)) t[k] = v;
  return t;
})();
const hex = (n) => "#" + (n & 0xffffff).toString(16).padStart(6, "0");
const ACI_HE = { 1: "אדום", 2: "צהוב", 3: "ירוק", 4: "תכלת", 5: "כחול", 6: "ארגמן", 7: "שחור או לבן", 8: "אפור כהה", 9: "אפור בהיר" };
/** The colour to draw: white (ACI 7, white on AutoCAD's black screen) is drawn dark on the map. */
export function aciHex(i) { return i === 7 ? "#1f2328" : hex(ACI[i] ?? 0xffffff); }
const colorName = (i, tc) => (tc != null ? hex(tc) : (ACI_HE[i] ? `${ACI_HE[i]} (${i})` : `צבע ${i}`));

// ---------- line types ----------
const DASH_HE = ["רציף", "מקווקו", "מנוקד", "קו נקודה", "קו נקודה נקודה"];
function dashOf(lt, ltypes) {
  const name = String(lt || "").toUpperCase();
  if (!name || name === "CONTINUOUS" || name === "BYLAYER" || name === "BYBLOCK") return 0;
  const t = ltypes.get(name);
  if (t && t.els.length) {
    const dash = t.els.filter((x) => x > 0), dot = t.els.filter((x) => x === 0);
    if (!dash.length && dot.length) return 2;
    if (dash.length === 1 && !dot.length) return 1;
    if (dash.length + dot.length === 2) return 3;
    if (dash.length + dot.length >= 3) return 4;
  }
  if (/PHANTOM|DIVIDE|DASHDOTDOT|DASH.?DOT.?DOT/.test(name)) return 4;
  if (/CENTER|CENTRE|DASHDOT|DASH_DOT|CHAIN|BORDER/.test(name)) return 3;
  if (/DOT/.test(name)) return 2;
  if (/DASH|HIDDEN|ACAD_ISO\d/.test(name)) return 1;
  return 0;
}
// line weight in hundredths of a millimetre, to screen pixels (0.25 mm about 1 px)
const lwPx = (lw) => Math.min(8, Math.max(0.8, Math.round(lw / 100 * 4 * 10) / 10));

// ---------- text ----------
// MTEXT inline codes: \P paragraph, \~ space, \S stacking, \f font, \H \C \c \T \Q \W \A \p values, toggles, braces
export function mtextPlain(s) {
  let t = String(s || "");
  t = t.replace(/\\[Pp](?![a-z0-9.,;]*;)/g, "\n").replace(/\\P/g, "\n");
  t = t.replace(/\\S([^;]*?)[\^/#]([^;]*?);/g, "$1/$2");
  t = t.replace(/\\[fFHhCcTtQqWwAap][^;]*;/g, "");
  t = t.replace(/\\[LlOoKkNn]/g, "").replace(/\\~/g, " ");
  t = t.replace(/\\([\\{}])/g, "\u0000$1").replace(/[{}]/g, "").replace(/\u0000/g, "");
  return special(t);
}
// %% codes of TEXT and MTEXT, and \U+XXXX escapes
function special(s) {
  return String(s || "")
    .replace(/\\U\+([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/%%[cC]/g, "Ø").replace(/%%[dD]/g, "°").replace(/%%[pP]/g, "±").replace(/%%[uUoOkK]/g, "")
    .replace(/%%(\d{3})/g, (_, d) => String.fromCharCode(+d)).replace(/%%%/g, "%")
    .replace(/[\u0000-\u0008\u000b-\u001f]/g, "").trim();
}
// Older AutoCAD had no right-to-left text, so Hebrew was often typed backwards to look right on
// screen. A Hebrew word that starts with a final letter (ם ן ץ ף ך) gives it away; then the
// string is turned around, and runs of digits and Latin letters back again.
export function fixHebrew(s) {
  if (!/[א-ת]/.test(s)) return s;
  const words = s.match(/[א-ת]{2,}/g) || [];
  let back = 0, fwd = 0;
  for (const w of words) { if (/^[םןץףך]/.test(w)) back++; if (/[םןץףך]$/.test(w)) fwd++; if (/[כמנפצ]$/.test(w)) back++; }
  if (back <= fwd) return s;
  return s.split("\n").map((line) => [...line].reverse().join("").replace(/[0-9A-Za-z.,:/\-+%°Ø±]+/g, (r) => [...r].reverse().join(""))
    .replace(/[()[\]{}<>]/g, (c) => ({ "(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{", "<": ">", ">": "<" })[c])).join("\n");
}

// ---------- geometry helpers ----------
// 2D affine [a, b, c, d, e, f]: X = a x + c y + e, Y = b x + d y + f
const I = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const ap = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
// the object coordinate system of an extrusion direction, as a 2D affine to world x, y
function ocs(e) {
  let nx = get(e, 210, 0), ny = get(e, 220, 0), nz = get(e, 230, 1);
  const L = Math.hypot(nx, ny, nz);
  if (!(L > 0) || Math.abs(nz / L - 1) < 1e-9) return I;
  nx /= L; ny /= L; nz /= L;
  let ax;
  if (Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64) ax = [nz, 0, -nx];      // Wy x N
  else ax = [-ny, nx, 0];                                                     // Wz x N
  const al = Math.hypot(...ax);
  ax = ax.map((v) => v / al);
  const ay = [ny * ax[2] - nz * ax[1], nz * ax[0] - nx * ax[2], nx * ax[1] - ny * ax[0]];
  const z = get(e, 38, null) ?? get(e, 30, 0);
  return [ax[0], ax[1], ay[0], ay[1], z * nx, z * ny];
}
const angStep = (r, sweep) => Math.max(4, Math.min(96, Math.ceil(Math.abs(sweep) / (Math.PI / 36))));
function arcPts(cx, cy, r, a0, a1) {        // radians, counter-clockwise from a0 to a1
  let sw = a1 - a0;
  while (sw <= 0) sw += 2 * Math.PI;
  const n = angStep(r, sw), out = [];
  for (let k = 0; k <= n; k++) { const a = a0 + sw * k / n; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return out;
}
// points of a polyline with bulges (bulge = tan(included angle / 4), positive counter-clockwise)
function bulgeLine(vs, closed) {
  const out = [];
  const n = vs.length;
  for (let k = 0; k < n; k++) {
    const [x1, y1, b] = vs[k];
    if (k === n - 1 && !closed) { out.push([x1, y1]); break; }
    const [x2, y2] = vs[(k + 1) % n];
    out.push([x1, y1]);
    if (b && Math.abs(b) > 1e-9 && (x1 !== x2 || y1 !== y2)) {
      const th = 4 * Math.atan(b), d = Math.hypot(x2 - x1, y2 - y1), r = d / (2 * Math.sin(th / 2));
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, h = r * Math.cos(th / 2);
      const ux = -(y2 - y1) / d, uy = (x2 - x1) / d;
      const cx = mx + ux * h, cy = my + uy * h;
      const a0 = Math.atan2(y1 - cy, x1 - cx), steps = angStep(Math.abs(r), th);
      for (let s = 1; s < steps; s++) { const a = a0 + th * s / steps; out.push([cx + Math.abs(r) * Math.cos(a), cy + Math.abs(r) * Math.sin(a)]); }
    }
  }
  if (closed && out.length) out.push(out[0].slice());
  return out;
}
// a B-spline (NURBS when weights) sampled with de Boor
function splinePts(ctrl, knots, deg, weights) {
  const n = ctrl.length;
  if (n < 2) return ctrl;
  if (deg < 1 || knots.length !== n + deg + 1) return ctrl;          // broken knots: the control polygon
  const lo = knots[deg], hi = knots[n], steps = Math.min(600, Math.max(16, n * 10)), out = [];
  const w = weights.length === n ? weights : null;
  for (let s = 0; s <= steps; s++) {
    const t = s === steps ? hi : lo + (hi - lo) * s / steps;
    let k = deg;
    while (k < n - 1 && t >= knots[k + 1]) k++;
    const d = [];
    for (let j = 0; j <= deg; j++) { const p = ctrl[k - deg + j], ww = w ? w[k - deg + j] : 1; d.push([p[0] * ww, p[1] * ww, ww]); }
    for (let r = 1; r <= deg; r++) for (let j = deg; j >= r; j--) {
      const i = k - deg + j, den = knots[i + deg - r + 1] - knots[i], a = den ? (t - knots[i]) / den : 0;
      d[j] = [(1 - a) * d[j - 1][0] + a * d[j][0], (1 - a) * d[j - 1][1] + a * d[j][1], (1 - a) * d[j - 1][2] + a * d[j][2]];
    }
    const q = d[deg];
    if (q[2]) out.push([q[0] / q[2], q[1] / q[2]]);
  }
  return out;
}
const ringArea = (r) => { let a = 0; for (let k = 0, j = r.length - 1; k < r.length; j = k++) a += (r[j][0] + r[k][0]) * (r[j][1] - r[k][1]); return a / 2; };
function inRing(p, r) {
  let inside = false;
  for (let k = 0, j = r.length - 1; k < r.length; j = k++) {
    const [xi, yi] = r[k], [xj, yj] = r[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// closed rings (outer and holes, any order) as a Polygon or MultiPolygon, nesting by containment
function rings2poly(rings) {
  rings = rings.filter((r) => r.length >= 4 && Math.abs(ringArea(r)) > 0).sort((a, b) => Math.abs(ringArea(b)) - Math.abs(ringArea(a)));
  if (!rings.length) return null;
  const polys = [];
  for (const r of rings) {
    let host = null;
    if (rings.length <= 400) for (let k = polys.length - 1; k >= 0; k--) { if (inRing(r[0], polys[k][0])) { host = polys[k]; break; } }
    if (host && !host.inHole) host.push(r); else polys.push([r]);
  }
  return polys.length === 1 ? { type: "Polygon", coordinates: polys[0] } : { type: "MultiPolygon", coordinates: polys };
}
const close = (r) => { if (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1])) r.push(r[0].slice()); return r; };

// ---------- entities to features ----------
const TYPE_HE = {
  LINE: "קו", LWPOLYLINE: "קו שבור", POLYLINE: "קו שבור", ARC: "קשת", CIRCLE: "מעגל", ELLIPSE: "אליפסה", SPLINE: "עקומה",
  POINT: "נקודה", TEXT: "טקסט", MTEXT: "טקסט", ATTRIB: "תכונת בלוק", HATCH: "מילוי", SOLID: "שטח מלא", TRACE: "שטח מלא",
  "3DFACE": "משטח", LEADER: "קו הפניה", INSERT: "בלוק", DIMENSION: "מידה",
};
const QUIET = new Set(["ATTDEF", "VIEWPORT", "SEQEND", "ENDBLK", "VERTEX"]);     // not drawn, not worth naming

/**
 * Parse a DXF file's bytes. Returns { fc, units, note, layers: [{ name, color, hidden }], unknown }.
 * fc is in drawing units; units is the $INSUNITS scale to metres (or null).
 */
export function readDxf(buf) {
  const d = structure(pairs(buf));
  const { layers, ltypes, blocks } = d;
  const feats = [];
  let verts = 0, steps = 0, paper = 0, outside = 0;
  const unknown = new Map();
  const miss = (t) => unknown.set(t, (unknown.get(t) || 0) + 1);
  const layerOf = (nm) => layers.get(String(nm || "0").toUpperCase());

  // inherited: { layer, color (ACI), tc, lt, lw, block, attrs } of the INSERT that holds an entity
  const resolve = (e, inh) => {
    let lay = String(get(e, 8, "0")).trim() || "0";
    if (inh && lay === "0") lay = inh.layer;
    const L = layerOf(lay);
    let aci = get(e, 62, 256), tc = get(e, 420, null), how = "";
    if (aci === 0) { aci = inh ? inh.color : 7; tc = inh ? inh.tc : null; how = "לפי הבלוק"; }
    else if (aci === 256 || aci == null) { aci = L ? Math.abs(L.color) || 7 : 7; tc = tc ?? (L ? L.tc : null); how = "לפי השכבה"; }
    aci = Math.abs(aci) % 256 || 7;
    let lt = String(get(e, 6, "BYLAYER")).trim().toUpperCase();
    if (lt === "BYBLOCK") lt = inh ? inh.lt : "CONTINUOUS";
    if (lt === "BYLAYER") lt = L ? L.lt.toUpperCase() : "CONTINUOUS";
    let lw = get(e, 370, -1);
    if (lw === -2) lw = inh ? inh.lw : -3;
    if (lw === -1) lw = L ? L.lw : -3;
    return { layer: L ? L.name : lay, color: aci, tc: tc == null ? null : tc, how, lt, lw };
  };
  const props = (e, r, inh, extra) => {
    const p = { "שכבה": r.layer, "סוג": `${TYPE_HE[e.type] || e.type} (${e.type})`, "צבע": colorName(r.color, r.tc) + (r.how ? `, ${r.how}` : "") };
    const dash = dashOf(r.lt, ltypes);
    if (r.lt && r.lt !== "CONTINUOUS") p["סוג קו"] = `${(ltypes.get(r.lt) || {}).name || r.lt} (${DASH_HE[dash]})`;
    if (r.lw >= 0) p["עובי קו"] = `${(r.lw / 100).toLocaleString("he-IL")} מ"מ`;
    if (inh && inh.block) p["בלוק"] = inh.block;
    if (inh && inh.attrs) Object.assign(p, inh.attrs);
    p._c = r.tc != null ? hex(r.tc) : aciHex(r.color);
    if (r.lw >= 0) p._w = lwPx(r.lw);
    if (dash) p._d = dash;
    return Object.assign(p, extra);
  };
  const emit = (geom, p) => {
    if (feats.length >= MAX_FEATURES) fail(`בשרטוט יותר מ-${MAX_FEATURES.toLocaleString("he-IL")} פריטים (אחרי פתיחת הבלוקים), יותר ממה שהדפדפן יכול להציג. אפשר לחתוך אותו או להקפיא שכבות ולשמור שוב`);
    feats.push({ type: "Feature", geometry: geom, properties: p });
  };
  const pts = (list, m) => {
    verts += list.length;
    if (verts > MAX_VERTICES) fail(`השרטוט מפורט מדי לדפדפן (יותר מ-${MAX_VERTICES / 1e6} מיליון נקודות)`);
    const out = [];
    for (const [x, y] of list) { const q = ap(m, x, y); if (Number.isFinite(q[0]) && Number.isFinite(q[1])) out.push(q); }
    return out;
  };
  const line = (list, m, e, r, inh, extra) => { const c = pts(list, m); if (c.length >= 2) emit({ type: "LineString", coordinates: c }, props(e, r, inh, extra)); };
  const area = (rings, m, e, r, inh, extra) => {
    const g = rings2poly(rings.map((x) => close(pts(x, m))));
    if (g) emit(g, props(e, r, inh, extra));
  };
  const text = (e, m, r, inh, raw, x, y, h, rot, anchor, extra) => {
    let t = raw.slice(0, MAX_TEXT);
    t = fixHebrew(t);
    if (!t) return;
    const [X, Y] = ap(m, x, y);
    if (!Number.isFinite(X) || !Number.isFinite(Y)) return;
    // height and angle after the insert's scale and rotation
    const a = rot * Math.PI / 180, ux = Math.cos(a), uy = Math.sin(a);
    const dx = m[0] * ux + m[2] * uy, dy = m[1] * ux + m[3] * uy;
    const hy = Math.hypot(-m[0] * uy + m[2] * ux, -m[1] * uy + m[3] * ux);
    const p = props(e, r, inh, extra);
    p["טקסט"] = t;
    p._t = t;
    p._h = Math.max(0, h) * (hy || 1);
    p._r = Math.round(Math.atan2(dy, dx) * 180 / Math.PI * 10) / 10;
    p._a = anchor;
    delete p._d; delete p._w;
    verts++;
    emit({ type: "Point", coordinates: [X, Y] }, p);
  };
  const TEXT_ANCHOR = (h72, v73) => {
    const hz = h72 === 1 || h72 === 4 ? "" : h72 === 2 ? "right" : h72 === 3 || h72 === 5 ? "" : "left";
    const vt = h72 === 4 ? "" : v73 === 3 ? "top" : v73 === 2 ? "" : "bottom";
    return [vt, hz].filter(Boolean).join("-") || "center";
  };
  const MTEXT_ANCHOR = ["top-left", "top-left", "top", "top-right", "left", "center", "right", "bottom-left", "bottom", "bottom-right"];

  function draw(e, m, inh, depth) {
    if (get(e, 67, 0) === 1 && !inh) { paper++; return; }
    if (++steps > MAX_INSERT_STEPS) fail("בשרטוט יותר מדי פריטים בתוך בלוקים. אפשר לפרק חלק מהבלוקים (EXPLODE) או לחתוך את השרטוט");
    const t = e.type;
    const r = resolve(e, inh);
    const lm = (t === "LINE" || t === "POINT" || t === "ELLIPSE" || t === "SPLINE" || t === "3DFACE" || t === "LEADER" || t === "MTEXT" || t === "DIMENSION") ? m : mul(m, ocs(e));
    switch (t) {
      case "LINE": return line([[get(e, 10, 0), get(e, 20, 0)], [get(e, 11, 0), get(e, 21, 0)]], lm, e, r, inh);
      case "LWPOLYLINE": {
        const vs = [];
        const g = e.g;
        for (let k = 0; k < g.length; k += 2) {
          if (g[k] === 10) vs.push([g[k + 1], 0, 0]);
          else if (g[k] === 20 && vs.length) vs[vs.length - 1][1] = g[k + 1];
          else if (g[k] === 42 && vs.length) vs[vs.length - 1][2] = g[k + 1];
        }
        return poly(vs, get(e, 70, 0) & 1, lm, e, r, inh);
      }
      case "POLYLINE": {
        const fl = get(e, 70, 0);
        if (fl & (16 | 64)) { miss("POLYLINE (רשת או משטח)"); return; }
        const vs = (e.kids || []).filter((v) => v.type === "VERTEX" && !(get(v, 70, 0) & 16)).map((v) => [get(v, 10, 0), get(v, 20, 0), get(v, 42, 0)]);
        return poly(vs, fl & 1, fl & 8 ? m : lm, e, r, inh);
      }
      case "ARC": {
        const a0 = get(e, 50, 0) * Math.PI / 180, a1 = get(e, 51, 360) * Math.PI / 180;
        return line(arcPts(get(e, 10, 0), get(e, 20, 0), get(e, 40, 0), a0, a1), lm, e, r, inh);
      }
      case "CIRCLE": return line(arcPts(get(e, 10, 0), get(e, 20, 0), get(e, 40, 0), 0, 2 * Math.PI), lm, e, r, inh);
      case "ELLIPSE": {
        const cx = get(e, 10, 0), cy = get(e, 20, 0), mx = get(e, 11, 1), my = get(e, 21, 0), ratio = get(e, 40, 1);
        const az = get(e, 230, 1) < 0 ? -1 : 1;
        const nx = -az * my * ratio, ny = az * mx * ratio;
        let t0 = get(e, 41, 0), t1 = get(e, 42, 2 * Math.PI);
        while (t1 <= t0) t1 += 2 * Math.PI;
        const n = angStep(1, t1 - t0), out = [];
        for (let k = 0; k <= n; k++) { const u = t0 + (t1 - t0) * k / n; out.push([cx + mx * Math.cos(u) + nx * Math.sin(u), cy + my * Math.cos(u) + ny * Math.sin(u)]); }
        return line(out, lm, e, r, inh);
      }
      case "SPLINE": {
        const g = e.g, ctrl = [], fit = [], knots = [], w = [];
        for (let k = 0; k < g.length; k += 2) {
          const c = g[k], v = g[k + 1];
          if (c === 10) ctrl.push([v, 0]); else if (c === 20 && ctrl.length) ctrl[ctrl.length - 1][1] = v;
          else if (c === 11) fit.push([v, 0]); else if (c === 21 && fit.length) fit[fit.length - 1][1] = v;
          else if (c === 40) knots.push(v); else if (c === 41) w.push(v);
        }
        if (ctrl.length > 20000 || fit.length > 20000) fail("עקומה (SPLINE) עם יותר מדי נקודות בקובץ");
        const p = ctrl.length >= 2 ? splinePts(ctrl, knots, get(e, 71, 3), w) : fit;
        return line(p, lm, e, r, inh);
      }
      case "POINT": {
        const [X, Y] = ap(lm, get(e, 10, 0), get(e, 20, 0)), z = get(e, 30, 0);
        if (!Number.isFinite(X) || !Number.isFinite(Y)) return;
        verts++;
        return emit({ type: "Point", coordinates: [X, Y] }, props(e, r, inh, z ? { "גובה": Math.round(z * 1000) / 1000 } : {}));
      }
      case "TEXT": case "ATTRIB": {
        if (t === "ATTRIB" && get(e, 70, 0) & 1) return;                    // invisible attribute
        const h72 = get(e, 72, 0), v73 = get(e, t === "ATTRIB" ? 74 : 73, 0);
        const aligned = h72 || v73;
        const x = aligned ? get(e, 11, get(e, 10, 0)) : get(e, 10, 0), y = aligned ? get(e, 21, get(e, 20, 0)) : get(e, 20, 0);
        const extra = t === "ATTRIB" ? { "תג": String(get(e, 2, "")).slice(0, 100) } : {};
        return text(e, lm, r, inh, special(get(e, 1, "")), x, y, get(e, 40, 1), get(e, 50, 0), TEXT_ANCHOR(h72, v73), extra);
      }
      case "MTEXT": {
        const raw = all(e, 3).join("") + String(get(e, 1, ""));
        let rot = get(e, 50, null);
        if (rot == null) { const dx = get(e, 11, null), dy = get(e, 21, 0); rot = dx == null ? 0 : Math.atan2(dy, dx) * 180 / Math.PI; }
        const mm = get(e, 230, 1) < 0 ? mul(m, ocs(e)) : m;
        return text(e, mm, r, inh, mtextPlain(raw.slice(0, MAX_TEXT * 4)), get(e, 10, 0), get(e, 20, 0), get(e, 40, 1), rot, MTEXT_ANCHOR[get(e, 71, 1)] || "top-left", {});
      }
      case "SOLID": case "TRACE": case "3DFACE": {
        const q = [[get(e, 10, 0), get(e, 20, 0)], [get(e, 11, 0), get(e, 21, 0)], [get(e, 12, 0), get(e, 22, 0)], [get(e, 13, get(e, 12, 0)), get(e, 23, get(e, 22, 0))]];
        const ring = t === "3DFACE" ? q : [q[0], q[1], q[3], q[2]];
        return area([ring], lm, e, r, inh, { _f: t === "3DFACE" ? 0.25 : 0.6 });
      }
      case "HATCH": {
        const rings = hatchRings(e);
        if (!rings.length) { miss("HATCH (בלי גבול סגור)"); return; }
        const solid = get(e, 70, 0) === 1;
        return area(rings, lm, e, r, inh, { "תבנית": String(get(e, 2, "")).slice(0, 60), _f: solid ? 0.55 : 0.3 });
      }
      case "LEADER": {
        const vs = [], g = e.g;
        for (let k = 0; k < g.length; k += 2) { if (g[k] === 10) vs.push([g[k + 1], 0]); else if (g[k] === 20 && vs.length) vs[vs.length - 1][1] = g[k + 1]; }
        return line(vs, lm, e, r, inh);
      }
      case "INSERT": case "DIMENSION": {
        const name = String(get(e, 2, "")).trim().toUpperCase();
        const b = blocks.get(name);
        if (!b) { miss(t === "DIMENSION" ? "DIMENSION (בלי ציור)" : "INSERT (בלוק חסר)"); return; }
        if (depth >= MAX_DEPTH) { miss("INSERT (קינון עמוק מדי)"); return; }
        // the attributes of this insert become fields of everything it draws, and labels
        let attrs = inh && inh.attrs ? { ...inh.attrs } : null;
        for (const k of e.kids || []) {
          if (k.type !== "ATTRIB") continue;
          const tag = String(get(k, 2, "")).trim().slice(0, 60), val = special(get(k, 1, "")).slice(0, 500);
          if (!tag || !val || tag.startsWith("_")) continue;
          attrs = attrs || {};
          if (Object.keys(attrs).length < MAX_ATTRS) attrs[tag] = val;
        }
        const inner = { layer: r.layer, color: r.color, tc: r.tc, lt: r.lt, lw: r.lw, block: inh && inh.block ? `${inh.block} › ${b.name}` : b.name, attrs };
        if (t === "DIMENSION") {
          inner.block = inh && inh.block ? inh.block : "מידה";
          for (const k of b.ents) draw(k, m, inner, depth + 1);
          return;
        }
        const sx = get(e, 41, 1), sy = get(e, 42, 1), rot = get(e, 50, 0) * Math.PI / 180;
        const cols = Math.max(1, get(e, 70, 1)), rows = Math.max(1, get(e, 71, 1)), cs = get(e, 44, 0), rs = get(e, 45, 0);
        if (cols * rows > MAX_ARRAY) fail(`בלוק במערך של ${(cols * rows).toLocaleString("he-IL")} עותקים, יותר ממה שהדפדפן יכול לפתוח`);
        if ((steps += cols * rows) > MAX_INSERT_STEPS) fail("בשרטוט יותר מדי פריטים בתוך בלוקים. אפשר לפרק חלק מהבלוקים (EXPLODE) או לחתוך את השרטוט");
        const c = Math.cos(rot), s = Math.sin(rot), px = get(e, 10, 0), py = get(e, 20, 0), [bx, by] = b.base;
        const om = mul(m, ocs(e));
        for (let j = 0; j < rows; j++) for (let k = 0; k < cols; k++) {
          const ox = px + c * k * cs - s * j * rs, oy = py + s * k * cs + c * j * rs;
          // T(insert point) R(rotation) S(scale) T(-base)
          const im = mul(om, [c * sx, s * sx, -s * sy, c * sy, ox - (c * sx * bx - s * sy * by), oy - (s * sx * bx + c * sy * by)]);
          for (const k2 of b.ents) draw(k2, im, inner, depth + 1);
        }
        for (const k of e.kids || []) if (k.type === "ATTRIB") draw(k, m, { ...inner, block: inner.block }, depth + 1);
        return;
      }
      default:
        if (!QUIET.has(t)) miss(t);
    }
  }
  function poly(vs, closed, m, e, r, inh) {
    if (vs.length < 2) return;
    if (vs.length > 200000) fail("קו שבור עם יותר מדי נקודות בקובץ");
    const c = bulgeLine(vs, !!closed);
    if (closed && c.length >= 4) return area([c], m, e, r, inh, { _f: 0.12 });
    return line(c, m, e, r, inh);
  }
  function hatchRings(e) {
    const g = e.g, rings = [];
    let k = 0;
    const at = (code) => { while (k < g.length && g[k] !== code) k += 2; return k < g.length; };
    if (!at(91)) return rings;
    const npaths = Math.min(10000, g[k + 1]); k += 2;
    const num = (code, d = 0) => { if (k < g.length && g[k] === code) { const v = g[k + 1]; k += 2; return v; } return d; };
    const skipTo = (codes) => { while (k < g.length && !codes.includes(g[k])) k += 2; };
    for (let p = 0; p < npaths && k < g.length; p++) {
      skipTo([92]);
      const flags = num(92);
      const ring = [];
      if (flags & 2) {
        const hasB = num(72), closed = num(73, 1), nv = Math.min(200000, num(93));
        const vs = [];
        for (let v = 0; v < nv && k < g.length; v++) {
          skipTo([10]); const x = num(10), y = num(20), b = hasB ? num(42) : 0;
          vs.push([x, y, b]);
        }
        ring.push(...bulgeLine(vs, true));
        void closed;
      } else {
        const ne = Math.min(100000, num(93));
        for (let q = 0; q < ne && k < g.length; q++) {
          skipTo([72]);
          const et = num(72);
          if (et === 1) { const x1 = num(10), y1 = num(20), x2 = num(11), y2 = num(21); if (!ring.length) ring.push([x1, y1]); ring.push([x2, y2]); }
          else if (et === 2) {
            const cx = num(10), cy = num(20), rr = num(40), a0 = num(50), a1 = num(51), ccw = num(73, 1);
            // a clockwise edge keeps its angles measured clockwise
            const seg = ccw ? arcPts(cx, cy, rr, a0 * Math.PI / 180, a1 * Math.PI / 180)
              : arcPts(cx, cy, rr, -a1 * Math.PI / 180, -a0 * Math.PI / 180).reverse();
            ring.push(...(ring.length ? seg.slice(1) : seg));
          } else if (et === 3) {
            const cx = num(10), cy = num(20), mx = num(11), my = num(21), ratio = num(40, 1), a0 = num(50) * Math.PI / 180, a1 = num(51) * Math.PI / 180, ccw = num(73, 1);
            let t0 = ccw ? a0 : -a1, t1 = ccw ? a1 : -a0;
            while (t1 <= t0) t1 += 2 * Math.PI;
            const n = angStep(1, t1 - t0), seg = [];
            for (let s = 0; s <= n; s++) {
              const u = t0 + (t1 - t0) * s / n, cu = Math.cos(u), su = Math.sin(u);
              seg.push([cx + mx * cu - my * ratio * su, cy + my * cu + mx * ratio * su]);
            }
            if (!ccw) seg.reverse();
            ring.push(...(ring.length ? seg.slice(1) : seg));
          } else if (et === 4) {
            const deg = num(94, 3); num(73); num(74);
            const nk = Math.min(20000, num(95)), nc = Math.min(20000, num(96));
            const knots = [], ctrl = [], w = [];
            for (let s = 0; s < nk; s++) { skipTo([40]); knots.push(num(40)); }
            for (let s = 0; s < nc; s++) { skipTo([10]); const x = num(10), y = num(20); ctrl.push([x, y]); if (g[k] === 42) w.push(num(42)); }
            ring.push(...splinePts(ctrl, knots, deg, w));
          } else break;
        }
      }
      skipTo([97, 92, 75]);
      if (g[k] === 97) { const ns = num(97); for (let s = 0; s < ns && g[k] === 330; s++) k += 2; }
      if (ring.length >= 3) rings.push(close(ring));
    }
    return rings;
  }

  for (const e of d.entities) draw(e, I, null, 0);
  void outside;

  const ins = d.header.$INSUNITS ? d.header.$INSUNITS[70] : null;
  const units = { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1, 7: 1000, 14: 0.1 }[ins] || null;
  const used = new Map();
  for (const f of feats) used.set(f.properties["שכבה"], (used.get(f.properties["שכבה"]) || 0) + 1);
  const lays = [...used.entries()].map(([name, n]) => {
    const L = layerOf(name);
    return { name, n, color: L ? (L.tc != null ? hex(L.tc) : aciHex(Math.abs(L.color) % 256 || 7)) : aciHex(7), hidden: !!L && (L.color < 0 || (L.flags & 1) === 1) || /^defpoints$/i.test(name) };
  }).sort((a, b) => b.n - a.n);
  const notes = [];
  if (unknown.size) notes.push("לא הוצגו: " + [...unknown.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t, n]) => `${n.toLocaleString("he-IL")} ${t}`).join(", "));
  if (paper) notes.push(`${paper.toLocaleString("he-IL")} פריטים בגיליון ההדפסה (paper space) לא הוצגו`);
  // off (negative colour) and frozen layers start hidden, and Defpoints, which AutoCAD never prints
  return { fc: { type: "FeatureCollection", features: feats }, units, layers: lays, note: notes.join(". "), unknown: Object.fromEntries(unknown) };
}
