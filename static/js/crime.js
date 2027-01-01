// Israel Police cases on the map, exactly as published (no figure is masked): the tool "פשיעה במרחב"
// (mode and key "crime") and the layer "תיקי משטרה" (key "cr"). Three levels: settlements and regional
// councils (2010 on), CBS 2011 statistical areas and police station areas (2021 on); one year, a
// timeline by year or quarter, or two years side by side ("לפני ואחרי"). Data: static/data/crime/
// (pipeline/34_crime_build.py). Never in an embed.
import { $, notify } from "./util.js";
import { touch } from "./state.js";

const SRC = "x-cr", DIR = "/static/data/crime/";
const RAMP = ["#FFF5D6", "#FDE3A0", "#FBC56B", "#F69A45", "#E8682E", "#C93D22", "#8E1B16"];
// before and after: fewer cases in blues, about the same grey, more in reds
const DIV = ["#1F5F9E", "#6BA3D0", "#BBD6EA", "#DADCE0", "#F6C3A5", "#E07B4F", "#A8321C"];
const DCUT = [-30, -15, -5, 5, 15, 30], DMIN = 20;      // percent; a first year under DMIN cases has no percent
const NODATA = "#C9CCD3";
const FLOOR = { a: 500, t: 1000, s: Infinity };         // residents under which a rate is not coloured
const FILES = { t: "places", a: "areas", s: "stations" };
const TSPEED = { 1: 2200, 2: 1300, 3: 650 };            // ms a step
const OVER_PAGE = "https://www.over.org.il/projects/crime";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (x, d = 0) => (x == null || !Number.isFinite(x) ? "אין נתון" : x.toLocaleString("he-IL", { maximumFractionDigits: d, minimumFractionDigits: d }));
const pct = (x) => `${x > 0 ? "+" : x < 0 ? "\u2212" : ""}${num(Math.abs(x))}%`;

// ---------- the data, each file read once when it is first needed ----------
const files = new Map();
function file(name) {
  if (!files.has(name)) {
    const p = fetch(DIR + name + ".json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
    files.set(name, p);
    p.catch(() => files.delete(name));
  }
  return files.get(name);
}
let P = null, IDX = null, OLD = null;                   // places.json, index.json, old.json
const L = {};                                           // level -> {items, by, feats}
const Q = {};                                           // level -> quarterly counts
const TY = new Map();                                   // group column -> its offences
function dec(r) {
  const out = [];
  let x = 0, y = 0;
  for (let i = 0; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; out.push([x / 1e5, y / 1e5]); }
  if (out.length && (out[0][0] !== out[out.length - 1][0] || out[0][1] !== out[out.length - 1][1])) out.push(out[0]);
  return out;
}
function level(l, items) {
  L[l] = { items, by: new Map(items.map((x, i) => [x.code, i])),
    feats: items.map((x, i) => ({ type: "Feature", id: i, properties: { i, k: x.kind }, geometry: { type: "MultiPolygon", coordinates: x.rings.map((pl) => pl.map(dec)) } })) };
}
async function need(l, { quarters = false, g = 0, typed = false } = {}) {
  if (!P) {
    P = await file("places");
    // councils first, so a town lies over the council around it
    level("t", P.p.map((p) => ({ code: p[0], name: p[1], kind: p[2], cluster: p[3], pop: p[6], n: p[7], near: p[8], rings: p[9] }))
      .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "c" ? -1 : 1)));
  }
  if (!IDX) IDX = await file("index").catch(() => ({ g: {} }));
  if (!L[l]) {
    const d = await file(FILES[l]);
    if (l === "a") level("a", d.a.map((a) => ({ code: a[0], town: a[1], no: a[2], pop1: a[3], use: a[4], rings: a[5], kind: "a" })));
    else level("s", d.s.map((s) => ({ code: s[0], name: s[0], merhav: s[1], rings: s[2], kind: "s" })));
  }
  if (!Q[l] && (quarters || l !== "t")) Q[l] = await file(`q-${FILES[l]}`);
  if (!Q.t && quarters) Q.t = await file(`q-${FILES.t}`);     // the whole country by quarter
  if (typed && !TY.has(g)) TY.set(g, await file(`t${g}`));
}

// ---------- figures. `s` says what is asked: {l: level, g: group column, ty: offence index or -1} ----------
const lastYear = () => P.years[P.years.length - 1];
const fullYear = () => { let y = lastYear(); while (P.partial[y]) y--; return y; };
const firstYear = (s) => (s.l === "t" && s.ty < 0 ? P.years[0] : P.police_from);
const yearsOf = (s) => P.years.filter((y) => y >= firstYear(s));
const label = (s) => (s.ty >= 0 && IDX.g[s.g]?.[s.ty] ? IDX.g[s.g][s.ty][0] : s.g ? P.g[s.g - 1] : "כל העבירות");
const itemName = (x) => (x.kind === "a" ? `${townName(x.town)}, אזור ${x.no}` : x.name);
const townName = (c) => L.t.items[L.t.by.get(c)]?.name || "יישוב";
const denseOf = new WeakMap();
function dense(sp, nq) {
  if (!sp) return null;
  if (!denseOf.has(sp)) { const a = new Float64Array(nq); for (let j = 0; j < sp.length; j += 2) a[sp[j]] = sp[j + 1]; denseOf.set(sp, a); }
  return denseOf.get(sp);
}
function typeRow(s) {
  const f = TY.get(s.g), k = f ? f.types.indexOf(IDX.g[s.g]?.[s.ty]?.[0]) : -1;
  return k < 0 ? null : { f, d: f.d[k] };
}
// a frame is {y} or {y, q}; the number of cases, or null where the police published nothing for the place
function cases(s, x, fr) {
  if (x && s.l === "t") {
    const base = x.n[P.years.indexOf(fr.y) * P.w];
    if (base == null) return null;
    if (s.ty < 0 && !fr.q) return x.n[P.years.indexOf(fr.y) * P.w + s.g];
  }
  if (!x && s.ty < 0 && !fr.q) { const n = P.nat.y[P.years.indexOf(fr.y) * P.w + s.g]; return n ?? null; }
  if (fr.y < P.police_from) return null;
  let arr, w, c, q0;
  if (s.ty >= 0) {
    const t = typeRow(s);
    if (!t) return null;
    arr = dense(x ? t.d[s.l][x.code] : t.d.n, t.f.nq); w = 1; c = 0; q0 = t.f.q0;
  } else {
    if (!x) return fr.q && Q.t ? Q.t.nat[(fr.y * 4 + fr.q - 1 - Q.t.q0) * Q.t.w + s.g] ?? null : null;
    const d = Q[s.l];
    if (!d) return null;
    arr = d.d[x.code]; w = d.w; c = s.g; q0 = d.q0;
  }
  if (s.l === "s" && x && !Q.s.d[x.code]) return null;   // a station area the yearly files do not name
  if (!arr) return 0;
  if (fr.q) return arr[(fr.y * 4 + fr.q - 1 - q0) * w + c] || 0;
  let n = 0;
  for (let k = 0; k < 4; k++) n += arr[(fr.y * 4 + k - q0) * w + c] || 0;
  return n;
}
function residents(x, y) {
  const row = x ? (x.kind === "a" ? null : x.pop) : P.nat.pop;
  if (x && x.kind === "a") return x.pop1;
  if (!row) return null;
  let i = Math.min(row.length - 1, Math.max(0, y - P.popy[0]));
  while (i >= 0 && row[i] == null) i--;
  return i >= 0 ? row[i] : row.find((v) => v != null) ?? null;
}
// a quarter, or a year the police have published only part of, is brought to a full year's pace
const pace = (fr) => (fr.q ? 4 : P.partial[fr.y] ? 4 / P.partial[fr.y] : 1);
function rate(s, x, fr) {
  const n = cases(s, x, fr), r = residents(x, fr.y);
  return n == null || !r ? null : (n * pace(fr) / r) * 1000;
}
const small = (s, x, y) => (residents(x, y) || 0) < FLOOR[s.l];
const value = (s, x, fr) => (s.v === "n" ? cases(s, x, fr) : small(s, x, fr.y) ? null : rate(s, x, fr));
// the change between two years: percent, of the count or of the rate
function change(s, x, y1, y2) {
  const a = cases(s, x, { y: y1 }), b = cases(s, x, { y: y2 });
  if (a == null || b == null || a < DMIN) return null;
  const f = (n, y) => { const k = n * pace({ y }); if (s.v === "n") return k; const r = residents(x, y); return r ? k / r : null; };
  const u = f(a, y1), w = f(b, y2);
  return u && w != null ? (w / u - 1) * 100 : null;
}

// 7 classes by quantiles of the values shown (zero kept apart, so empty places are the palest)
function makeBreaks(vals) {
  const s = vals.filter((x) => x != null && x > 0).sort((a, b) => a - b);
  if (!s.length) return [];
  const q = [];
  for (let k = 1; k < RAMP.length - 1; k++) q.push(s[Math.min(s.length - 1, Math.floor((k / (RAMP.length - 1)) * s.length))]);
  return [...new Set(q)];
}
function colour(x, breaks) {
  if (x == null) return NODATA;
  if (x === 0) return RAMP[0];
  let k = 1;
  while (k - 1 < breaks.length && x >= breaks[k - 1]) k++;
  return RAMP[Math.min(k, RAMP.length - 1)];
}
const divColour = (x) => (x == null ? NODATA : DIV[DCUT.filter((c) => x >= c).length]);
const frameName = (fr, short) => (fr.q ? (short ? `${fr.q}/${fr.y}` : `רבעון ${fr.q} של ${fr.y}`) : `${fr.y}${P.partial[fr.y] && !short ? ` (עד רבעון ${P.partial[fr.y]})` : ""}`);

// ---------- drawing, shared by the tool and the layer ----------
let map, before;
function hatch() {
  if (map.hasImage("x-cr-hatch")) return;
  const n = 12, d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if ((x + y) % n < 2) d.set([120, 126, 138, 190], (y * n + x) * 4);
  map.addImage("x-cr-hatch", { width: n, height: n, data: d }, { pixelRatio: 1.5 });
}
const boxes = new WeakMap();
function holds(f, x, y) {
  let b = boxes.get(f);
  if (!b) {
    b = [180, 90, -180, -90];
    for (const pl of f.geometry.coordinates) for (const [a, c] of pl[0]) { b[0] = Math.min(b[0], a); b[1] = Math.min(b[1], c); b[2] = Math.max(b[2], a); b[3] = Math.max(b[3], c); }
    boxes.set(f, b);
  }
  if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) return false;
  return f.geometry.coordinates.some((pl) => {
    let inside = false;                                 // even and odd over all the rings, so a hole is out
    for (const r of pl) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) inside = !inside;
    }
    return inside;
  });
}
class Fill {
  constructor(id) { this.id = id; this.l = null; this.nd = ""; }
  ids() { return ["-fill", "-nd", "-line", "-sel"].map((k) => this.id + k); }
  add() {
    const id = this.id, credit = `<a href="${OVER_PAGE}" target="_blank" rel="noopener">משטרת ישראל, דרך גרסאות לעם; אזורים: הלמ"ס ו-GovMap</a>`;
    hatch();
    if (!map.getSource(id)) { map.addSource(id, { type: "geojson", data: { type: "FeatureCollection", features: [] }, attribution: credit }); this.l = null; }
    const b = before && map.getLayer(before) ? before : undefined;
    const put = (l) => { if (!map.getLayer(l.id)) map.addLayer({ source: id, ...l }, b); };
    put({ id: id + "-fill", type: "fill", paint: { "fill-color": ["to-color", ["coalesce", ["feature-state", "c"], ["get", "c"]], "rgba(0,0,0,0)"], "fill-opacity": ["interpolate", ["linear"], ["zoom"], 8, 0.74, 15, 0.5] } });
    put({ id: id + "-nd", type: "fill", filter: ["==", ["get", "i"], -1], paint: { "fill-pattern": "x-cr-hatch", "fill-opacity": 0.6 } });
    put({ id: id + "-line", type: "line", paint: { "line-color": "#ffffff", "line-width": ["interpolate", ["linear"], ["zoom"], 7, 0.3, 14, 1.2], "line-opacity": 0.8 } });
    put({ id: id + "-sel", type: "line", filter: ["==", ["get", "i"], -1], paint: { "line-color": "#111827", "line-width": 3 } });
  }
  remove() {
    for (const k of this.ids()) if (map.getLayer(k)) map.removeLayer(k);
    if (map.getSource(this.id)) map.removeSource(this.id);
    this.l = null; this.nd = "";
  }
  /** One colour per item; an item whose colour is null has nothing published and is hatched. */
  paint(l, cols) {
    if (!map.getSource(this.id)) return;
    if (this.l !== l) {
      map.removeFeatureState({ source: this.id });
      map.getSource(this.id).setData({ type: "FeatureCollection", features: L[l].feats.map((f, i) => ({ ...f, properties: { ...f.properties, c: cols[i] || "rgba(0,0,0,0)" } })) });   // the first colours travel with the shapes
      this.l = l;
    }
    const nd = [];
    cols.forEach((c, i) => { if (c == null) nd.push(i); map.setFeatureState({ source: this.id, id: i }, { c: c || "rgba(0,0,0,0)" }); });
    const key = nd.join();
    if (key !== this.nd) { this.nd = key; map.setFilter(this.id + "-nd", ["in", ["get", "i"], ["literal", nd]]); }
  }
  select(i) { if (map.getLayer(this.id + "-sel")) map.setFilter(this.id + "-sel", ["==", ["get", "i"], i ?? -1]); }
  /** The place at a click, from our own outlines: the map's own query sometimes answered nothing over a drawn area. */
  hit(e) {
    if (!this.l) return null;
    const { lng, lat } = e.lngLat, { feats } = L[this.l];
    let council = null;
    for (let i = feats.length - 1; i >= 0; i--) {
      if (!holds(feats[i], lng, lat)) continue;
      if (feats[i].properties.k !== "c") return i;      // a town lies over the council around it
      council ??= i;
    }
    return council;
  }
}
const keyRow = (c, t, cls = "") => `<span class="k"><i class="${cls}" style="background:${c}"></i>${t}</span>`;
const HATCHKEY = keyRow("", "לא פורסם נתון", "cr-hk");
function rampKey(breaks, d) {
  const rows = [keyRow(RAMP[0], "0")];
  let lo = 0;
  breaks.forEach((b, k) => { rows.push(keyRow(RAMP[k + 1], `${k ? num(lo, d) + " עד " : "עד "}${num(b, d)}`)); lo = b; });
  if (breaks.length) rows.push(keyRow(RAMP[Math.min(breaks.length + 1, RAMP.length - 1)], `${num(lo, d)} ומעלה`));
  return rows.join("");
}

// ---------- the tool ----------
let good = null, active = false, busy = 0, breaks = [], bkey = "", sel = null;
const S = { l: "t", g: 0, ty: -1, v: "r" };             // what is asked
let mode = "y", year = null, y1 = null, y2 = null;      // y one year, t timeline, d before and after
let tu = "y", fi = null, tsp = 2, playing = false, timer = 0;
const fill = new Fill(SRC);
const frames = () => {
  const ys = yearsOf(S);
  if (tu === "y") return ys.map((y) => ({ y }));
  return ys.filter((y) => y >= P.police_from).flatMap((y) => [1, 2, 3, 4].filter((q) => q <= (P.partial[y] || 4)).map((q) => ({ y, q })));
};
const frame = () => (mode === "t" ? frames()[fi] : { y: mode === "d" ? y2 : year });
const st = () => (S.l === "s" ? { ...S, v: "n" } : S);   // a station area has no published population

function clampYears() {
  const ys = yearsOf(S), full = fullYear();
  if (!ys.includes(year)) year = full;
  if (!ys.includes(y2)) y2 = full;
  if (!ys.includes(y1) || y1 === y2) y1 = ys.includes(2019) && y2 !== 2019 ? 2019 : ys.find((y) => y !== y2);
  const n = frames().length;
  if (fi == null || fi >= n) fi = n - 1;
  if (fi < 0) fi = 0;
}
/** Read what the current choice needs, then draw. A newer choice cancels an older one's drawing. */
async function refresh() {
  if (!active) return;
  const my = ++busy;
  const wait = setTimeout(() => { if (my === busy) $("cr-status").textContent = "טוען את הנתונים..."; }, 200);
  try {
    await need(S.l, { quarters: mode === "t" && tu === "q", g: S.g, typed: S.ty >= 0 });
  } catch {
    clearTimeout(wait);
    if (my !== busy) return;
    if (good) { Object.assign(S, good); controls(); }     // stay with what is on the map
    $("cr-status").textContent = "לא היה אפשר לטעון את הנתונים. נסו שוב מאוחר יותר.";
    return;
  }
  clearTimeout(wait);
  if (my !== busy || !active) return;
  $("cr-status").textContent = "";
  good = { ...S };
  clampYears(); controls(); redraw();
}
function options(id, ys, cur) {
  const h = ys.slice().reverse().map((y) => `<option value="${y}">${frameName({ y })}</option>`).join("");
  if ($(id).innerHTML !== h) $(id).innerHTML = h;
  $(id).value = String(cur);
}
const mark = (id, attr, val) => { for (const b of $(id).querySelectorAll("button")) { const on = b.dataset[attr] === val; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); } };
function controls() {
  const el = $("cr-g");
  if (el.options.length < 2) el.innerHTML = `<option value="0">כל העבירות</option>` + P.g.map((n, i) => `<option value="${i + 1}">${esc(n)}</option>`).join("");
  el.value = String(S.g);
  tyList();
  mark("cr-l", "l", S.l); mark("cr-v", "v", S.v); mark("cr-m", "m", mode); mark("cr-tu", "u", tu); mark("cr-tsp", "sp", String(tsp));
  $("cr-v").hidden = S.l === "s";
  $("cr-y-row").hidden = mode !== "y"; $("cr-d-row").hidden = mode !== "d"; $("cr-time").hidden = mode !== "t";
  const ys = yearsOf(S);
  options("cr-y", ys, year); options("cr-y1", ys, y1); options("cr-y2", ys, y2);
  $("cr-tf").max = String(frames().length - 1);
}
function redraw() {
  if (!active || !L[S.l] || (mode === "t" && tu === "q" && !Q[S.l]) || (S.ty >= 0 && !TY.has(S.g))) return;   // not read yet: refresh draws
  const s = st(), items = L[S.l].items;
  if (mode === "d") {
    fill.paint(S.l, items.map((x) => (cases(s, x, { y: y1 }) == null || cases(s, x, { y: y2 }) == null ? null : divColour(change(s, x, y1, y2)))));
  } else {
    const fr = frame(), key = [S.l, s.g, s.ty, s.v, mode, mode === "t" ? tu : year].join("|");
    if (key !== bkey) {
      bkey = key;
      // a timeline's classes cover every frame at once, so a colour means the same all along
      breaks = makeBreaks((mode === "t" ? frames() : [fr]).flatMap((f) => items.map((x) => value(s, x, f))));
    }
    fill.paint(S.l, items.map((x) => (cases(s, x, fr) == null ? null : colour(value(s, x, fr), breaks))));
  }
  if (mode === "t") { $("cr-tf").value = String(fi); $("cr-tnow").textContent = frameName(frame()); $("cr-tplay").textContent = playing ? "השהיה" : "הפעלה"; $("cr-tplay").setAttribute("aria-pressed", playing); }
  const i = sel == null ? null : L[S.l].by.get(sel);
  fill.select(i);
  legend(s); spark(s); card(s, i == null ? null : items[i]); touch();
}
function legend(s) {
  const what = `<b>${esc(label(s))}, `, floor = `פחות מ-${num(FLOOR[s.l])} תושבים`;
  if (mode === "d") {
    const rows = DIV.map((c, i) => keyRow(c, i === 0 ? "ירידה של 30% ומעלה" : i === 6 ? "עלייה של 30% ומעלה" : i === 3 ? "בלי שינוי של ממש (עד 5%)" : i < 3 ? `ירידה של ${-DCUT[i]}% עד ${-DCUT[i - 1]}%` : `עלייה של ${DCUT[i - 1]}% עד ${DCUT[i]}%`)).join("");
    const nat = change({ ...s, l: "t" }, null, y1, y2);
    $("cr-legend").innerHTML = `${what}מ-${frameName({ y: y1 })} ל-${frameName({ y: y2 })}: שינוי ב${s.v === "n" ? "מספר התיקים" : "מספר התיקים לתושב"}</b>${rows}${keyRow(NODATA, `פחות מ-${DMIN} תיקים בשנה הראשונה, האחוז אינו מלמד`)}${HATCHKEY}`
      + `<p class="fine">${nat != null ? `בכל הארץ: ${pct(nat)}. ` : ""}המספרים עצמם בכרטיס של כל מקום.${bridge(y1, y2)}</p>`;
    return;
  }
  const fr = frame(), nat = s.v === "r" ? rate(s, null, fr) : cases(s, null, fr), p = pace(fr) !== 1;
  $("cr-legend").innerHTML = `${what}${mode === "t" ? `${frameName(frames()[0], true)} עד ${frameName(frames().at(-1), true)}` : frameName(fr)}: ${s.v === "n" ? "תיקים" : "תיקים לכל 1,000 תושבים"}</b>`
    + rampKey(breaks, s.v === "n" ? 0 : 1) + (s.v === "r" ? keyRow(NODATA, floor) : "") + HATCHKEY
    + `<p class="fine">${nat != null ? `בכל הארץ${mode === "t" ? ` ב${frameName(fr)}` : ""}: ${s.v === "n" ? `${num(nat)} תיקים` : `${num(nat, 1)} לכל 1,000 תושבים`}. ` : ""}`
    + `${s.v === "r" && p ? "השיעור מובא לקצב שנתי. " : ""}${mode === "t" ? "הצבעים קבועים לכל התקופה, כך ששינוי צבע הוא שינוי אמיתי." : ""}${mode === "t" && tu === "y" ? bridge(P.years[0], lastYear()) : ""}</p>`;
}
const bridge = (a, b) => (S.l === "t" && S.ty < 0 && Math.min(a, b) < P.police_from && Math.max(a, b) >= P.police_from ? " עד 2020 המספרים מתשובות המשטרה לבקשות חופש מידע, ומ-2021 מהקבצים השנתיים שלה, ולכן השוואה בין שתי התקופות פחות מדויקת." : "");
// the picked place (or the country) over the frames, right to left like the slider
function spark(s) {
  const el = $("cr-spark");
  if (mode !== "t") { el.innerHTML = ""; return; }
  const i = sel == null ? null : L[S.l].by.get(sel), x = i == null ? null : L[S.l].items[i], fs = frames(), n = fs.length;
  const get = (f) => (s.v === "n" ? cases(s, x, f) : rate(s, x, f)), ser = fs.map(get), mx = Math.max(1e-9, ...ser.map((v) => v || 0));
  const cut = fs.findIndex((f) => f.y >= P.police_from);
  el.innerHTML = `<svg viewBox="0 0 ${n} 30" preserveAspectRatio="none" aria-hidden="true">${ser.map((v, k) => (v ? `<rect x="${n - k - 1}" y="${(30 * (1 - v / mx)).toFixed(2)}" width="0.8" height="${(30 * v / mx).toFixed(2)}" class="${k === fi ? "on" : ""}"/>` : "")).join("")}`
    + `${cut > 0 ? `<line class="cr-cut" x1="${n - cut - 0.1}" x2="${n - cut - 0.1}" y1="0" y2="30"/>` : ""}</svg>`;
  const v = ser[fi];
  $("cr-tsub").textContent = `${x ? itemName(x) : "בכל הארץ"}: ${v == null ? "לא פורסם נתון" : s.v === "n" ? `${num(v)} תיקים` : `${num(v, 1)} לכל 1,000 תושבים${pace(fs[fi]) !== 1 ? " (בקצב שנתי)" : ""}`}`;
  $("cr-sp0").textContent = frameName(fs[0], true); $("cr-sp1").textContent = frameName(fs[n - 1], true);
}

// ---------- the card ----------
const bar = (x, max, c) => `<span class="cr-bar"><i style="width:${max > 0 && x ? Math.max(1, Math.round((x / max) * 100)) : 0}%;background:${c}"></i></span>`;
function cmpRows(s, x, fr) {
  const rows = [[itemName(x), rate(s, x, fr), "#C93D22"]];
  if (x.kind === "a") { const t = L.t.items[L.t.by.get(x.town)]; if (t) rows.push([t.name, rate({ ...s, l: "t" }, t, fr), "#6B7280"]); }
  if (x.near?.length && fr.y >= P.years[0]) {
    const r = x.near.map((c) => rate(s, L.t.items[L.t.by.get(c)] || null, fr)).filter((v) => v != null).sort((a, b) => a - b);
    if (r.length >= 5) rows.push([`יישובים דומים (${r.length}), החציון`, r.length % 2 ? r[(r.length - 1) / 2] : (r[r.length / 2 - 1] + r[r.length / 2]) / 2, "#6B7280"]);
  }
  rows.push(["כל הארץ", rate(s, null, fr), "#9CA3AF"]);
  const ok = rows.filter((r) => r[1] != null), max = Math.max(...ok.map((r) => r[1]), 0.1);
  return ok.map((r) => `<div><span>${esc(r[0])}</span>${bar(r[1], max, r[2])}<b>${num(r[1], 1)}</b></div>`).join("");
}
function yearRows(s, x, on) {
  const ys = yearsOf(s).map((y) => ({ y, n: cases(s, x, { y }), r: rate(s, x, { y }) })).filter((r) => r.n != null);
  const byN = s.v === "n" || s.l === "s", max = Math.max(...ys.map((r) => (byN ? r.n : r.r) || 0), 0.1);
  return ys.map((r) => `${r.y === P.police_from && ys[0].y < r.y ? `<p class="fine cr-src">מכאן: הקבצים השנתיים של המשטרה</p>` : ""}<div><span>${frameName({ y: r.y })}</span>${bar(byN ? r.n : r.r, max, on.includes(r.y) ? "#C93D22" : "#9CA3AF")}<b>${byN ? num(r.n) : num(r.r, 1)}</b></div>`).join("");
}
function groupTable(s, x, fr) {
  const pop = residents(x, fr.y), per = pop && !small(s, x, fr.y) && s.l !== "s", prev = { y: fr.y - 1, q: fr.q };
  const had = !P.partial[fr.y] && prev.y >= firstYear({ ...s, ty: -1 });
  const gs = P.g.map((name, k) => ({ name, k: k + 1, n: cases({ ...s, g: k + 1, ty: -1 }, x, fr), p: had ? cases({ ...s, g: k + 1, ty: -1 }, x, prev) : null })).filter((r) => r.n).sort((a, b) => b.n - a.n);
  if (!gs.length) return "";
  return `<h4 class="sub">לפי קבוצת עבירות, ${frameName(fr)}</h4><table class="cr-tab"><tr><th>קבוצה</th><th>תיקים</th>${per ? "<th>לכל 1,000</th>" : ""}${had ? `<th>${fr.q ? "רבעון מקביל" : "שנה קודמת"}</th>` : ""}</tr>`
    + gs.map((r) => `<tr><td><button type="button" class="linkbtn" data-cg="${r.k}">${esc(r.name)}</button></td><td>${num(r.n)}</td>${per ? `<td>${num((r.n * pace(fr) / pop) * 1000, 1)}</td>` : ""}${had ? `<td>${r.p == null ? "" : num(r.p)}</td>` : ""}</tr>`).join("")
    + `</table><p class="fine">תיק עם עבירות משתי קבוצות נספר בשתיהן, ולכן הקבוצות אינן מסתכמות לסך הכול.</p>`;
}
function oldRows(x) {
  const o = OLD?.d[x.code];
  if (!o) return "";
  if (o.villages) return `<details class="cr-old"><summary>יישובי המועצה אחד אחד, 2010 עד 2013</summary><table class="cr-tab"><tr><th>יישוב</th>${[2010, 2011, 2012, 2013].map((y) => `<th>${y}</th>`).join("")}</tr>${o.villages.map((v) => `<tr><td>${esc(v[0])}</td>${v[1].map((n) => `<td>${n == null ? "" : num(n)}</td>`).join("")}</tr>`).join("")}</table><p class="fine">תיקים, כל העבירות. מ-2014 המשטרה מפרסמת אותם רק יחד, במספר של המועצה.</p></details>`;
  const part = (t, d, to) => (d ? `<dt>${t}</dt><dd>${Object.entries(d).map(([y, n]) => `${y}${+to.slice(0, 4) === +y ? ` (עד ${+to.slice(5)}/${y})` : ""}: ${num(n)}`).join("; ")}</dd>` : "");
  return `<details class="cr-old"><summary>נתונים ישנים: סמים וקריאות למוקד 100</summary><dl>${part("תיקי סמים שנפתחו", o.drugs, OLD.drugs_to)}${part("קריאות למוקד 100", o.calls, OLD.calls_to)}</dl><p class="fine">מתשובות המשטרה לבקשות חופש מידע. התקופות האלה הן כל מה שפורסם, ואין להן המשך.</p></details>`;
}
function summary(s, x, fr) {
  const n = cases(s, x, fr), pop = residents(x, fr.y), r = s.l === "s" ? null : rate(s, x, fr);
  let sub = "";
  if (x.kind === "c") sub = "מועצה אזורית: המשטרה מפרסמת את יישובי המועצה יחד, חוץ מיישובים שהיא מונה בשמם.";
  else if (x.kind === "a") sub = `אזור סטטיסטי ${x.no} בחלוקת 2011 של הלמ"ס (קוד ${x.code})${x.use ? `. שימוש עיקרי: ${esc(x.use)}` : ""}`;
  else if (x.kind === "s") sub = `אזור תחנת משטרה${x.merhav ? `, ${esc(x.merhav)}` : ""}`;
  return `<b class="ov-h">${esc(itemName(x))}</b>${sub ? `<p class="fine">${sub}</p>` : ""}<p class="cr-big"><b>${n == null ? "לא פורסם נתון" : `${num(n)} תיקים`}</b> ${esc(label(s))}, ${frameName(fr)}`
    + `${r != null ? `<br>${num(r, 1)} לכל 1,000 תושבים${pace(fr) !== 1 ? " בקצב שנתי" : ""}${pop ? ` (${num(pop)} תושבים)` : ""}` : ""}</p>`
    + (r != null && small(s, x, fr.y) ? `<p class="notice">גרים כאן מעט אנשים, ולכן המספר לתושב אינו מלמד הרבה: אזורי מסחר, תעשייה ובילוי מושכים תיקים של מי שאינו גר בהם.</p>` : "");
}
function card(s, x) {
  const box = $("cr-card");
  if (!x) { box.hidden = true; return; }
  const fr = frame();
  let h = summary(s, x, fr);
  if (mode === "d") {
    const a = cases(s, x, { y: y1 }), b = cases(s, x, { y: y2 }), c = change(s, x, y1, y2);
    h += `<table class="cr-tab"><tr><th></th><th>${frameName({ y: y1 })}</th><th>${frameName({ y: y2 })}</th></tr><tr><td>תיקים</td><td>${num(a)}</td><td>${num(b)}</td></tr>`
      + (s.l === "s" ? "" : `<tr><td>לכל 1,000</td><td>${num(rate(s, x, { y: y1 }), 1)}</td><td>${num(rate(s, x, { y: y2 }), 1)}</td></tr>`) + `</table>`
      + (c != null ? `<p>שינוי: <b dir="ltr">${pct(c)}</b> ב${s.v === "n" ? "מספר התיקים" : "מספר התיקים לתושב"}</p>` : "");
  }
  if (s.l !== "s" && rate(s, x, fr) != null) {
    h += `<h4 class="sub">לכל 1,000 תושבים, בהשוואה</h4><div class="cr-cmp">${cmpRows(s, x, fr)}</div>`;
    if (!small(s, x, fr.y)) {
      const peers = L[s.l].items.filter((o) => (s.l === "a" ? o.town === x.town : true) && !small(s, o, fr.y)).map((o) => [o.code, rate(s, o, fr)]).filter((o) => o[1] != null).sort((a, b) => b[1] - a[1]);
      const k = peers.findIndex((o) => o[0] === x.code) + 1;
      if (k) h += `<p class="fine">מקום ${num(k)} מתוך ${num(peers.length)} ${s.l === "a" ? `אזורי ${esc(townName(x.town))}` : "יישובים ומועצות"}, מהגבוה לנמוך.</p>`;
    }
    if (x.near?.length) h += `<details class="cr-old"><summary>היישובים הדומים</summary><p class="fine">דומים בגודל ובאשכול החברתי-כלכלי: ${x.near.slice().sort((a, b) => townName(a).localeCompare(townName(b), "he")).map((c) => `<button type="button" class="linkbtn" data-ct="${esc(c)}">${esc(townName(c))}</button>`).join(", ")}</p></details>`;
  }
  h += `<h4 class="sub">לאורך השנים, ${s.v === "n" || s.l === "s" ? "תיקים" : "לכל 1,000 תושבים"}</h4><div class="cr-cmp">${yearRows(s, x, mode === "d" ? [y1, y2] : [fr.y])}</div>`;
  h += groupTable(s, x, fr);
  if (s.l === "t") h += oldRows(x);
  if (x.kind === "t" && hasAreas(x.code)) h += `<p><button type="button" class="linkbtn" data-areas="${esc(x.code)}">לאזורים הסטטיסטיים של ${esc(x.name)} ›</button></p>`;
  h += `<p class="fine"><a href="${OVER_PAGE}" target="_blank" rel="noopener">עוד על הנתונים, כולל מעצרים, סגירת תיקים וכתבי אישום בכל הארץ, בגרסאות לעם ↗</a></p>`;
  $("cr-card-body").innerHTML = h;
  box.hidden = false;
}
const hasAreas = (code) => (L.a ? L.a.items.some((a) => a.town === code) : (P.p.find((p) => p[0] === code)?.[6]?.at(-1) || 0) >= 5000);
function fit(idx, l) {
  const bb = [180, 90, -180, -90];
  for (const i of idx) for (const pl of L[l].feats[i].geometry.coordinates) for (const [x, y] of pl[0]) { bb[0] = Math.min(bb[0], x); bb[1] = Math.min(bb[1], y); bb[2] = Math.max(bb[2], x); bb[3] = Math.max(bb[3], y); }
  if (bb[0] < bb[2]) map.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], { padding: padding ? padding() : 40, maxZoom: 14 });
}
let padding = null, reveal = null;
async function cardClick(e) {
  const b = e.target.closest("button[data-cg], button[data-ct], button[data-areas]");
  if (!b) return;
  if (b.dataset.cg) { S.g = +b.dataset.cg; S.ty = -1; refresh(); }
  else if (b.dataset.ct) { S.l = "t"; sel = b.dataset.ct; await refresh(); const i = L.t.by.get(sel); if (i != null) fit([i], "t"); }
  else {
    const code = b.dataset.areas;
    S.l = "a"; sel = null; await refresh();
    const idx = L.a?.items.map((a, i) => (a.town === code ? i : -1)).filter((i) => i >= 0) || [];
    if (idx.length) fit(idx, "a"); else notify("המשטרה לא מפרסמת אזורים סטטיסטיים ביישוב הזה");
  }
}
export function onClick(e) {
  if (!L[S.l]) return;
  const i = fill.hit(e);
  sel = i == null ? null : L[S.l].items[i].code;
  redraw();
  if (sel != null && reveal && reveal()) $("cr-card").scrollIntoView({ block: "start" });   // phones: the card is the answer
}

// ---------- the offence list: our own, at the panel's width ----------
function tyList() {
  const list = IDX.g[S.g] || [];
  $("cr-ty-row").hidden = !S.g || list.length < 2;
  const row = (i, name, n) => `<li role="option" tabindex="-1" data-i="${i}" aria-selected="${i === S.ty}"${i === S.ty ? ' class="on"' : ""}><span>${esc(name)}</span>${n != null ? `<span class="n">${num(n)}</span>` : ""}</li>`;
  $("cr-ty-list").innerHTML = row(-1, "כל העבירות בקבוצה", null) + list.map((x, i) => row(i, x[0], x[1])).join("");
  $("cr-ty").textContent = $("cr-ty").title = S.ty >= 0 && list[S.ty] ? list[S.ty][0] : "כל העבירות בקבוצה";
}
function tyInit() {
  const tyl = $("cr-ty-list"), tyb = $("cr-ty");
  const open = (on, focus) => {
    tyl.hidden = !on; tyb.setAttribute("aria-expanded", on ? "true" : "false");
    if (!on) return;
    // phones: the half sheet left room for three rows, so lift the box to the top of the
    // panel's scroll area and let the list take the height left under it
    tyl.style.maxHeight = "";
    let sc = tyb.parentElement;
    while (sc && !(sc.scrollHeight > sc.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    if (sc && matchMedia("(max-width: 760px)").matches) {
      sc.scrollTop += tyb.getBoundingClientRect().top - sc.getBoundingClientRect().top - 8;
      tyl.style.maxHeight = `${Math.max(140, Math.min(320, sc.getBoundingClientRect().bottom - tyl.getBoundingClientRect().top - 8))}px`;
    }
    const li = tyl.querySelector("li.on") || tyl.querySelector("li");
    if (li) { li.scrollIntoView({ block: "nearest" }); if (focus) li.focus(); }
  };
  const pick = (li) => { open(false); tyb.focus(); stop(); S.ty = +li.dataset.i; refresh(); };
  tyb.onclick = () => open(tyl.hidden);
  tyb.onkeydown = (e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); open(true, true); } };
  tyl.onclick = (e) => { const li = e.target.closest("li[data-i]"); if (li) pick(li); };
  tyl.onkeydown = (e) => {
    const li = e.target.closest("li[data-i]");
    if (!li || !["Escape", "Enter", " ", "ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    if (e.key === "Escape") { open(false); tyb.focus(); }
    else if (e.key === "Enter" || e.key === " ") pick(li);
    else (e.key === "ArrowDown" ? li.nextElementSibling : e.key === "ArrowUp" ? li.previousElementSibling : e.key === "Home" ? tyl.firstElementChild : tyl.lastElementChild)?.focus();
  };
  document.addEventListener("pointerdown", (e) => { if (!tyl.hidden && !e.target.closest(".cr-tyw")) open(false); });
}
function play() {
  if (fi >= frames().length - 1) fi = 0;
  playing = true; redraw();
  const step = () => {
    if (!playing || !active) return;
    if (fi >= frames().length - 1) { stop(); return; }
    fi++; redraw();
    timer = setTimeout(step, TSPEED[tsp]);
  };
  timer = setTimeout(step, TSPEED[tsp]);
}
function stop() { if (!playing) return; playing = false; clearTimeout(timer); redraw(); }

export function init(m, o = {}) {
  map = m; before = o.beforeId; padding = o.pad || null; reveal = o.reveal || null;
  tyInit();
  const seg = (id, fn) => { $(id).onclick = (e) => { const b = e.target.closest("button"); if (b) { stop(); fn(b.dataset); } }; };
  $("cr-g").onchange = (e) => { stop(); S.g = +e.target.value; S.ty = -1; refresh(); };
  seg("cr-v", (d) => { S.v = d.v; refresh(); });
  seg("cr-l", (d) => { if (S.l !== d.l) { const fr = P && frame(); S.l = d.l; sel = null; if (mode === "t" && fr) keepFrame(fr); refresh(); } });
  seg("cr-m", (d) => { mode = d.m; refresh(); });
  seg("cr-tu", (d) => { if (d.u !== tu) { const fr = frame(); tu = d.u; keepFrame(fr); refresh(); } });
  $("cr-tsp").onclick = (e) => { const b = e.target.closest("button"); if (b) { const on = playing; stop(); tsp = +b.dataset.sp; controls(); if (on) play(); touch(); } };
  for (const [id, set] of [["cr-y", (y) => { year = y; }], ["cr-y1", (y) => { if (y === y2) y2 = y1; y1 = y; }], ["cr-y2", (y) => { if (y === y1) y1 = y2; y2 = y; }]])
    $(id).onchange = (e) => { set(+e.target.value); refresh(); };
  $("cr-x").onclick = () => { sel = null; redraw(); };
  $("cr-card-body").onclick = cardClick;
  $("cr-tf").oninput = (e) => { stop(); fi = +e.target.value; redraw(); };
  $("cr-tback").onclick = () => { stop(); fi = Math.max(0, fi - 1); redraw(); };
  $("cr-tfwd").onclick = () => { stop(); fi = Math.min(frames().length - 1, fi + 1); redraw(); };
  $("cr-tplay").onclick = () => (playing ? stop() : play());
  $("cr-spark").onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect(), n = frames().length;
    if (r.width) { stop(); fi = Math.max(0, Math.min(n - 1, Math.floor(((r.right - e.clientX) / r.width) * n))); redraw(); }
  };
  file("old").then((d) => { OLD = d; }).catch(() => {});
}
// keep the moment when the unit or the level changes: a quarter goes to its year, a year to its last quarter
function keepFrame(fr) {
  const fs = frames();
  let i = fs.findIndex((f) => f.y === fr.y && (!f.q || !fr.q || f.q === fr.q));
  if (i >= 0 && fs[i].q && !fr.q) while (fs[i + 1]?.y === fr.y) i++;
  fi = i >= 0 ? i : fr.y < fs[0].y ? 0 : fs.length - 1;
}
export async function activate() {
  active = true;
  layerVis();
  fill.add();
  await refresh();
}
export function deactivate() {
  active = false; busy++;
  playing = false; clearTimeout(timer);
  fill.remove(); bkey = "";
  layerVis();
}

// ---------- the link: crime=l:t|a|s;g:<column>;o:<offence>;v:n;md:t|d;y:<year>;ya:;yb:;u:q;at:<yyyy[q]>;sp:<1-3>;s:<code> ----------
// Links from before 2026-12-29 have no `l` for areas, `tl:1` for the timeline and `f` counted from 2021.
export function getState() {
  if (!P) return null;
  const o = { l: S.l };
  if (S.g) o.g = S.g;
  if (S.ty >= 0) o.o = label(S);
  if (S.v === "n") o.v = "n";
  if (sel != null) o.s = String(sel);
  if (mode === "y") { if (year !== fullYear()) o.y = year; }
  else if (mode === "d") { o.md = "d"; o.ya = y1; o.yb = y2; }
  else {
    o.md = "t";
    if (tu === "q") o.u = "q";
    const fr = frame();
    if (fr) o.at = fr.q ? fr.y * 10 + fr.q : fr.y;
    if (tsp !== 2) o.sp = tsp;
  }
  return o;
}
export async function setState(o) {
  try { await need("t"); } catch { notify("לא היה אפשר לטעון את נתוני הפשיעה", { type: "error" }); return; }
  S.l = ["t", "a", "s"].includes(o.l) ? o.l : "a";
  if (Number.isInteger(o.g) && o.g >= 0 && o.g <= P.g.length) S.g = o.g;
  S.ty = typeof o.o === "string" ? (IDX.g[S.g] || []).findIndex((x) => x[0] === o.o) : -1;
  if (o.v === "n") S.v = "n";
  if (o.s != null) sel = String(o.s).slice(0, 60);
  if (Number.isInteger(o.y)) year = o.y;
  if (o.md === "d") { mode = "d"; y1 = +o.ya || null; y2 = +o.yb || null; }
  else if (o.md === "t" || o.tl === 1) {
    mode = "t";
    tu = o.md === "t" ? (o.u === "q" ? "q" : "y") : o.u === "y" ? "y" : "q";
    if (TSPEED[o.sp]) tsp = o.sp;
    let fr = null;
    if (o.at > 9999) fr = { y: Math.floor(o.at / 10), q: o.at % 10 };
    else if (o.at) fr = { y: +o.at };
    else if (Number.isInteger(o.f)) fr = tu === "y" ? { y: P.police_from + o.f } : { y: P.police_from + Math.floor(o.f / 4), q: (o.f % 4) + 1 };
    if (fr) keepFrame(fr);
  }
  await refresh();
}

// ---------- the layer "תיקי משטרה": one year, no timeline ----------
const lay = new Fill("x-crl"), LS = { l: "t", g: 0, ty: -1, v: "r" };
let lOn = false, lYear = null, lBreaks = [], lBusy = 0, toTool = null;
const lst = () => (LS.l === "s" ? { ...LS, v: "n" } : LS);
function layerVis() {
  for (const id of lay.ids()) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", active ? "none" : "visible");
}
async function layerDraw() {
  if (!lOn) return;
  const my = ++lBusy;
  $("crl-info").textContent = "טוען את תיקי המשטרה...";
  try { await need(LS.l); } catch { if (my === lBusy) $("crl-info").textContent = "לא היה אפשר לטעון את הנתונים. נסו שוב מאוחר יותר."; return; }
  if (my !== lBusy || !lOn) return;
  const s = lst(), ys = yearsOf(s);
  if (!ys.includes(lYear)) lYear = fullYear();
  const el = $("crl-g");
  if (el.options.length < 2) el.innerHTML = `<option value="0">כל העבירות</option>` + P.g.map((n, i) => `<option value="${i + 1}">${esc(n)}</option>`).join("");
  el.value = String(LS.g); $("crl-l").value = LS.l; $("crl-v").value = LS.v; $("crl-v").closest("label").hidden = LS.l === "s";
  options("crl-y", ys, lYear);
  lay.add(); layerVis();
  const fr = { y: lYear }, items = L[LS.l].items, vals = items.map((x) => value(s, x, fr));
  lBreaks = makeBreaks(vals);
  lay.paint(LS.l, items.map((x, i) => (cases(s, x, fr) == null ? null : colour(vals[i], lBreaks))));
  $("crl-info").textContent = "";
  $("crl-legend").innerHTML = `<b>${esc(label(s))}, ${frameName(fr)}: ${s.v === "n" ? "תיקים" : "תיקים לכל 1,000 תושבים"}</b>${rampKey(lBreaks, s.v === "n" ? 0 : 1)}${s.v === "r" ? keyRow(NODATA, `פחות מ-${num(FLOOR[s.l])} תושבים`) : ""}${HATCHKEY}<p class="fine">תיקים שנפתחו, לא מדד לפשיעה: המספר תלוי גם בדיווח ובאכיפה.</p>`;
  touch();
}
function layerSet(on) {
  lOn = on;
  $("ly-cr").checked = on; $("ly-cr-opts").hidden = !on;
  if (on) layerDraw(); else { lBusy++; lay.remove(); $("crl-card").hidden = true; }
}
export function layerHide() { $("crl-card").hidden = true; lay.select(null); }
export function layerClick(e) {
  if (!lOn || active || !L[LS.l]) return false;
  const i = lay.hit(e);
  if (i == null) { layerHide(); return false; }
  const s = lst(), x = L[LS.l].items[i], fr = { y: lYear };
  lay.select(i);
  $("crl-card").innerHTML = `<h4 class="sub">תיקי משטרה</h4>${summary(s, x, fr)}${s.l !== "s" && rate(s, x, fr) != null ? `<div class="cr-cmp">${cmpRows(s, x, fr)}</div><p class="fine">לכל 1,000 תושבים.</p>` : ""}`
    + `<div class="actions"><button type="button" class="btn ghost" data-tool="${esc(x.code)}">בכלי: לאורך השנים ולפי עבירה ›</button></div>`;
  $("crl-card").hidden = false;
  return true;
}
function openTool(code) {
  Object.assign(S, LS); mode = "y"; year = lYear; sel = code ?? null;
  if (toTool) toTool("crime");
}
export function layerInit(o = {}) {
  toTool = o.setMode || null;
  if (o.addLayerIds) o.addLayerIds("ly-cr", ["x-crl-fill", "x-crl-nd"]);
  $("ly-cr").onchange = (e) => { layerSet(e.target.checked); touch(); };
  $("crl-g").onchange = (e) => { LS.g = +e.target.value; layerDraw(); };
  $("crl-l").onchange = (e) => { LS.l = e.target.value; layerHide(); layerDraw(); };
  $("crl-v").onchange = (e) => { LS.v = e.target.value; layerDraw(); };
  $("crl-y").onchange = (e) => { lYear = +e.target.value; layerDraw(); };
  $("crl-tool").onclick = () => openTool(null);
  $("crl-card").onclick = (e) => { const b = e.target.closest("button[data-tool]"); if (b) openTool(b.dataset.tool); };
  map.on("styledata", () => { if (lOn && P && !map.getSource(lay.id)) layerDraw(); });
}
// cr=on:1, or cr=l:<a|s>;g:<column>;v:n;y:<year>
export const layer = {
  getState: () => {
    if (!lOn) return null;
    const o = {};
    if (LS.l !== "t") o.l = LS.l;
    if (LS.g) o.g = LS.g;
    if (LS.v === "n") o.v = "n";
    if (P && lYear && lYear !== fullYear()) o.y = lYear;
    return Object.keys(o).length ? o : { on: 1 };
  },
  setState: (o) => {
    if (["a", "s"].includes(o.l)) LS.l = o.l;
    if (Number.isInteger(o.g) && o.g >= 0 && o.g < 20) LS.g = o.g;
    if (o.v === "n") LS.v = "n";
    if (Number.isInteger(o.y)) lYear = o.y;
    layerSet(true);
  },
};

/** What the layer draws now, for the download of what the map shows (viewexport.js): the figures as published. */
export function forCut() {
  if (!lOn || !L[LS.l] || !lYear) return null;
  const s = lst(), fr = { y: lYear }, { items, feats } = L[LS.l];
  return { credit: "משטרת ישראל, דרך גרסאות לעם; אזורים: הלמ\"ס ו-GovMap", features: items.map((x, i) => {
    const n = cases(s, x, fr), r = rate(s, x, fr), pop = residents(x, lYear);
    return { type: "Feature", geometry: feats[i].geometry, properties: { "קוד": x.code, "שם": itemName(x), "עבירות": label(s), "שנה": frameName(fr), "תיקים": n, ...(s.l !== "s" && { "תושבים": pop, "תיקים לכל 1,000 תושבים בשנה": r == null ? null : +r.toFixed(2) }) } };
  }) };
}
