// Parcel card (buildings mode): everything OVER knows about the parcel under a click.
// One request per click: OVER's GET /api/nadlan/card?lat=&lon= (or ?gush=&helka=), which
// answers parcel (גוש, חלקה, addresses, מיקוד, polygon), building (assets gazetteer),
// deals (newest deals, yearly median per sqm, 3-year medians for the parcel, its CBS
// statistical area and its settlement) and area (CBS stat area, socio-economic cluster,
// Israel Police crime cases against the settlement). Until that endpoint is live (404),
// the card falls back to /api/nadlan/point plus /api/nadlan/parcel/{g}/{h}/deals and
// shows crime and the medians as "אין נתון".
// localStorage "bld-api" points it at another OVER (as buildings.js).
import { $, geojson, emptyFC } from "./util.js";
import { touch } from "./state.js";

const OVER = localStorage.getItem("bld-api") || "https://www.over.org.il";
const NA = '<span class="pc-na">אין נתון</span>';

let map, cur = null, seq = 0, onData = null;
const cache = new Map();   // "gush-helka" -> card

export function init(m, cb) { map = m; onData = cb || null; }

/** Open the card for a map point (lngLat). */
export function openAt(ll) { load(`lat=${ll.lat.toFixed(6)}&lon=${ll.lng.toFixed(6)}`, null); }
/** Open the card for a parcel id "gush-helka". */
export function openParcel(id) {
  const [g, h] = String(id).split("-");
  if (!/^\d+$/.test(g) || !/^\d+$/.test(h)) return;
  if (cache.has(id)) { show(cache.get(id)); return; }
  load(`gush=${g}&helka=${h}`, id);
}
export function close() {
  cur = null; seq++;
  $("pc-card").hidden = true;
  outline(null);
  touch();
}
export const selected = () => (cur && cur.parcel ? cur.parcel.id : null);
export function hide(h) { if (map.getLayer("x-pc-line")) map.setLayoutProperty("x-pc-line", "visibility", h ? "none" : "visible"); }

async function load(q, id) {
  const my = ++seq, box = $("pc-card");
  box.hidden = false;
  box.innerHTML = skeleton();
  let card;
  try { card = await fetchCard(q); }
  catch (e) { card = { error: true }; }
  if (my !== seq) return;
  if (card.parcel && card.parcel.id) cache.set(card.parcel.id, card);
  show(card);
}

async function fetchCard(q) {
  const r = await fetch(`${OVER}/api/nadlan/card?${q}`);
  if (r.status !== 404) {
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }
  return fallback(q);   // OVER without the card endpoint yet
}

// The live nadlan endpoints, reshaped into the card's shape (no crime, no medians).
async function fallback(q) {
  const p = new URLSearchParams(q);
  const url = p.has("gush") ? `${OVER}/api/nadlan/parcel/${p.get("gush")}/${p.get("helka")}?geometry=true`
    : `${OVER}/api/nadlan/point?lat=${p.get("lat")}&lon=${p.get("lon")}&geometry=true`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(r.status);
  const d = (await r.json()).data[0];
  if (!d) return { parcel: null };
  const id = d.identity, src = d.sources || {};
  let deals = null;
  try {
    const rd = await fetch(`${OVER}/api/nadlan/parcel/${id.gush}/${id.helka}/deals?limit=15`);
    if (rd.ok) {
      const j = await rd.json();
      const list = j.data || j.deals || [];
      deals = { total: j.total ?? j.count ?? list.length, recent: list.slice(0, 15), series: null };
    }
  } catch (e) { /* deals stay empty */ }
  const sa = d.stat_area;
  return {
    parcel: {
      id: id.gp_key, point: id.point, gush: id.gush, gush_suffix: id.gush_suffix, helka: id.helka,
      settlement: id.settlement, legal_area: src.parcels?.fields?.legal_area, status: src.parcels?.fields?.status,
      streets: id.streets || [], addresses: id.addresses || [], zip7: id.zip7 || [], zip5: id.zip5 || [],
      near_m: id.distance_m > 0 ? id.distance_m : null, match: d.match,
      geometry: typeof d.geometry === "string" ? JSON.parse(d.geometry) : d.geometry,
    },
    building: src.gazetteer?.fields && Object.keys(src.gazetteer.fields).length ? src.gazetteer.fields : null,
    deals,
    area: sa ? { ...sa, crime: null } : null,
    partial: true,
  };
}

function show(card) {
  cur = card;
  const box = $("pc-card");
  box.hidden = false;
  if (card.error) { box.innerHTML = head("פרטי החלקה") + `<p class="notice error">לא ניתן להתחבר כרגע לגרסאות לעם. נסו שוב בעוד רגע.</p>`; bindClose(); outline(null); return; }
  if (!card.parcel) { box.innerHTML = head("פרטי החלקה") + `<p class="notice warn">${esc(card.miss || "לא נמצאה חלקה רשומה בנקודה הזו.")}</p>`; bindClose(); outline(null); return; }
  box.innerHTML = head(`גוש ${card.parcel.gush} חלקה ${card.parcel.helka}`) +
    identity(card.parcel) + building(card.building) + deals(card.deals) + area(card.area, card.partial) + about(card);
  bindClose();
  const more = box.querySelector(".pc-more");
  if (more) more.onclick = () => { box.querySelectorAll(".pc-deals tr.x").forEach((t) => t.classList.remove("x")); more.remove(); };
  outline(card.parcel.geometry);
  onData && onData(card);
  touch();
}
function bindClose() { const x = $("pc-card").querySelector(".x"); if (x) x.onclick = close; }

function outline(geom) {
  if (!map) return;
  const fc = geom ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: geom, properties: {} }] } : emptyFC;
  geojson(map, "x-pc", fc, [{ id: "x-pc-line", type: "line", paint: { "line-color": "#d7191c", "line-width": 2.5, "line-dasharray": [2, 1] } }]);
}

// ---------- sections ----------
const n = (v, d = 0) => (v == null || v === "" ? null : Number(v).toLocaleString("he-IL", { maximumFractionDigits: d }));
const nis = (v) => (v == null ? NA : `<bdi>${n(v)}</bdi> ₪`);
const row = (k, v) => `<div class="pc-r"><span>${k}</span><b>${v == null || v === "" ? NA : v}</b></div>`;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function head(t) {
  return `<div class="ph"><b>${esc(t)}</b><button class="x" aria-label="סגירה">×</button></div>`;
}
function skeleton() {
  return head("פרטי החלקה") + ["זיהוי", "בניין", "עסקאות", "האזור"].map((t) => `<h3 class="sub">${t}</h3><p class="loading">טוען...</p>`).join("");
}

function identity(p) {
  const addrs = (p.addresses || []).map((a) => `${a.street || ""} ${a.house ?? ""}${a.suffix || ""}`.trim()).filter(Boolean);
  const uniq = [...new Set(addrs)];
  const addr = uniq.length ? esc(uniq.slice(0, 4).join(", ")) + (uniq.length > 4 ? ` ועוד ${uniq.length - 4}` : "")
    : p.streets && p.streets.length ? esc(p.streets.join(", ")) + ' <span class="pc-na">(רחוב בלבד)</span>' : null;
  const zips = (p.zip7 && p.zip7.length ? p.zip7 : p.zip5 || []);
  let h = `<h3 class="sub">זיהוי</h3><div class="stats pc-s">` +
    row("יישוב", p.settlement && p.settlement.name ? esc(p.settlement.name) : null) +
    row("גוש / חלקה", `<bdi>${p.gush}${p.gush_suffix ? "/" + p.gush_suffix : ""}</bdi> / <bdi>${p.helka}</bdi>`) +
    row("כתובת", addr) +
    row("מיקוד", zips.length ? `<bdi>${esc(zips.slice(0, 3).join(", "))}</bdi>` : null) +
    row("שטח רשום", p.legal_area ? `<bdi>${n(p.legal_area)}</bdi> מ"ר` : null) +
    row("סטטוס", p.status ? esc(p.status) : null) + `</div>`;
  if (p.near_m) h += `<p class="fine">הנקודה לא בתוך חלקה; זו החלקה הקרובה (<bdi>${n(p.near_m)}</bdi> מ').</p>`;
  const notes = (p.match && p.match.notes) || [];
  if (p.match && p.match.confidence === "approximate") h += `<p class="fine">${esc(notes[0] || "הקישור לחלקה משוער.")}</p>`;
  return h;
}

function building(b) {
  let h = `<h3 class="sub">בניין</h3>`;
  if (!b) return h + `<div class="stats pc-s">${row("פרטי הבניין", null)}</div>`;
  const yrs = b.building_year_min ? (b.building_year_max && b.building_year_max !== b.building_year_min ? `${b.building_year_min}-${b.building_year_max}` : `${b.building_year_min}`) : null;
  return h + `<div class="stats pc-s">` +
    row("קומות", b.floors_max ? `<bdi>${b.floors_max}</bdi>` : null) +
    row("שנת בנייה", yrs ? `<bdi>${yrs}</bdi>` : null) +
    row("דירות", b.n_dwellings ? `<bdi>${n(b.n_dwellings)}</bdi>` : null) +
    row("נכסים רשומים", b.n_assets ? `<bdi>${n(b.n_assets)}</bdi>` : null) + `</div>`;
}

function deals(d) {
  let h = `<h3 class="sub">עסקאות</h3>`;
  if (!d) return h + `<div class="stats pc-s">${row("עסקאות", null)}</div>`;
  const m3 = d.median_3y || {};
  const med = (x) => (x && x.med ? `${nis(x.med)} <small>(<bdi>${n(x.n)}</bdi> עסקאות)</small>` : null);
  h += `<div class="stats pc-s">` + row("עסקאות בחלקה (כל השנים)", d.total != null ? `<bdi>${n(d.total)}</bdi>` : null);
  if (d.median_3y) {
    h += row('חציון למ"ר, 3 שנים: החלקה', med(m3.parcel)) +
      row("האזור הסטטיסטי", med(m3.stat_area)) +
      row("היישוב", med(m3.settlement));
  } else h += row('חציון למ"ר', null);
  h += `</div>`;
  h += bars(m3);
  if (d.series && d.series.length > 1) h += spark(d.series);
  const rec = d.recent || [];
  if (rec.length) {
    h += `<table class="pc-deals"><thead><tr><th>תאריך</th><th>מחיר</th><th>מ"ר</th><th>חדרים</th><th>₪ למ"ר</th></tr></thead><tbody>` +
      rec.map((r, i) => `<tr${i >= 5 ? ' class="x"' : ""}><td><bdi>${r.date ? r.date.split("-").reverse().join("/") : ""}</bdi></td><td><bdi>${n(r.amount) ?? ""}</bdi></td><td><bdi>${r.area_sqm ? n(r.area_sqm) : ""}</bdi></td><td><bdi>${r.rooms || ""}</bdi></td><td><bdi>${n(r.price_per_sqm_normalized) ?? ""}</bdi></td></tr>`).join("") +
      `</tbody></table>`;
    if (rec.length > 5) h += `<button class="btn ghost pc-more">עוד עסקאות (<bdi>${rec.length - 5}</bdi>)</button>`;
  }
  return h;
}

// three medians side by side as horizontal bars
function bars(m3) {
  const items = [["החלקה", m3.parcel], ["האזור", m3.stat_area], ["היישוב", m3.settlement]].filter(([, x]) => x && x.med);
  if (items.length < 2) return "";
  const max = Math.max(...items.map(([, x]) => x.med));
  return `<div class="pc-bars">` + items.map(([k, x], i) =>
    `<div class="pc-bar"><span>${k}</span><i style="width:${Math.max(4, (x.med / max) * 100).toFixed(0)}%" class="c${i}"></i><bdi>${n(Math.round(x.med / 1000))} אלף</bdi></div>`).join("") + `</div>`;
}

// yearly median per sqm of the parcel's home deals
function spark(s) {
  const W = 280, H = 70, P = 6;
  const ys = s.map((r) => r.med), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const x0 = s[0].year, x1 = s[s.length - 1].year;
  const X = (y) => W - P - ((y - x0) / Math.max(1, x1 - x0)) * (W - 2 * P);   // RTL: newest at the left
  const Y = (v) => H - P - ((v - y0) / Math.max(1, y1 - y0)) * (H - 2 * P - 12);
  const pts = s.map((r) => `${X(r.year).toFixed(1)},${Y(r.med).toFixed(1)}`).join(" ");
  const dots = s.map((r) => `<circle cx="${X(r.year).toFixed(1)}" cy="${Y(r.med).toFixed(1)}" r="${r.n >= 3 ? 2.6 : 1.6}"><title>${r.year}: ${n(r.med)} ₪ למ"ר (${r.n} עסקאות)</title></circle>`).join("");
  return `<div class="pc-spark"><small>חציון ₪ למ"ר לפי שנה (עסקאות מגורים בחלקה)</small>` +
    `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="מגמת מחירים"><polyline points="${pts}"/>${dots}` +
    `<text x="${W - P}" y="${H - 1}" text-anchor="end">${x0}</text><text x="${P}" y="${H - 1}">${x1}</text>` +
    `<text x="${P}" y="10">${n(y1)}</text></svg></div>`;
}

function area(a, partial) {
  let h = `<h3 class="sub">האזור</h3>`;
  if (!a) return h + `<div class="stats pc-s">${row("אזור סטטיסטי", null)}</div>`;
  const so = a.socio;
  h += `<div class="stats pc-s">` +
    row("אזור סטטיסטי (2022)", a.code ? `<bdi>${a.code}</bdi>` : null) +
    row("תושבים", a.population ? `<bdi>${n(a.population)}</bdi>` + (a.population_year ? ` <small>(${a.population_year})</small>` : "") : null) +
    row("שימוש עיקרי", a.main_function ? esc(a.main_function) : null) +
    row("אשכול חברתי-כלכלי", so && so.eshkol ? `<bdi>${so.eshkol}</bdi> מתוך 10 <small>(מדד ${so.index_year})</small>` : null) + `</div>`;
  h += `<h3 class="sub">פשיעה באזור</h3>`;
  const c = a.crime;
  if (!c) return h + `<div class="stats pc-s">${row("תיקים פתוחים", null)}</div>` +
    (partial ? `<p class="fine">נתוני הפשיעה יוצגו כשהשירות יעודכן בגרסאות לעם.</p>` : "");
  const ar = c.area, ct = c.city;
  const rel = ar.rate_per_1000 != null && ct.rate_per_1000 ? ar.rate_per_1000 / ct.rate_per_1000 : null;
  const relTxt = rel == null ? null : rel >= 1.15 ? `גבוה פי <bdi>${n(rel, 1)}</bdi> מהיישוב` : rel <= 0.87 ? `נמוך ב-<bdi>${n((1 - rel) * 100)}%</bdi> מהיישוב` : "דומה ליישוב";
  const chg = ar.cases_prev_year ? Math.round((ar.cases / ar.cases_prev_year - 1) * 100) : null;
  h += `<div class="stats pc-s">` +
    row(`תיקים ב-${c.year}`, `<bdi>${n(ar.cases)}</bdi>` + (chg != null ? ` <small>(<bdi>${chg > 0 ? "+" : ""}${chg}%</bdi> משנה קודמת)</small>` : "")) +
    row("ל-1,000 תושבים", ar.rate_per_1000 != null ? `<bdi>${n(ar.rate_per_1000, 1)}</bdi>` : null) +
    row("ביישוב כולו", ct.rate_per_1000 != null ? `<bdi>${n(ct.rate_per_1000, 1)}</bdi>` : null) +
    row("ביחס ליישוב", relTxt) +
    row("דירוג ביישוב", c.rank_pct != null ? `גבוה מ-<bdi>${c.rank_pct}%</bdi> מהאזורים` : null) + `</div>`;
  if (rel != null) {
    const pct = Math.min(100, (ar.rate_per_1000 / Math.max(ar.rate_per_1000, ct.rate_per_1000 * 2)) * 100);
    h += `<div class="pc-gauge" title="השיעור באזור ביחס ליישוב (הקו: היישוב)"><i style="width:${pct.toFixed(0)}%" class="${rel >= 1.15 ? "hi" : rel <= 0.87 ? "lo" : ""}"></i><b style="inset-inline-start:${(Math.min(100, (ct.rate_per_1000 / Math.max(ar.rate_per_1000, ct.rate_per_1000 * 2)) * 100)).toFixed(0)}%"></b></div>`;
  }
  const g = (ar.groups || []).slice(0, 6);
  if (g.length) {
    h += `<table class="pc-deals pc-crime"><thead><tr><th>סוג עבירה</th><th>תיקים</th><th>ל-1,000</th><th>ביישוב</th></tr></thead><tbody>` +
      g.map((x) => `<tr><td>${esc(x.group)}</td><td><bdi>${n(x.n)}</bdi></td><td><bdi>${x.rate != null ? n(x.rate, 1) : ""}</bdi></td><td><bdi>${x.city_rate != null ? n(x.city_rate, 1) : ""}</bdi></td></tr>`).join("") + `</tbody></table>`;
  }
  h += `<p class="fine">אזור המשטרה: ${esc(ar.name || "")} (חלוקת ${c.division}). מספר התושבים לאזור הוא אומדן${ar.population_est ? ` (<bdi>${n(ar.population_est)}</bdi>)` : ""}. ${(ct.cases_without_area ? `<bdi>${n(ct.cases_without_area)}</bdi> מתוך <bdi>${n(ct.cases_total)}</bdi> התיקים ביישוב אינם משויכים לאזור.` : "")}</p>`;
  return h;
}

function about(card) {
  const cav = (card.caveats || []).map((c) => `<p class="fine">${esc(c)}</p>`).join("");
  const p = card.parcel;
  const pt = p.point;
  const link = pt ? `https://www.over.org.il/projects/nadlan?lat=${(+pt.lat).toFixed(6)}&lon=${(+pt.lon).toFixed(6)}` : "https://www.over.org.il/projects/nadlan";
  return `<details class="about"><summary>על הנתונים</summary>` + cav +
    `<p class="fine">מקורות: מפ"י (חלקות), גזטיר הנכסים, דואר ישראל (מיקוד), רשות המסים (עסקאות), הלמ"ס ומשטרת ישראל, דרך <a href="${link}" target="_blank" rel="noopener">גרסאות לעם</a>.</p></details>`;
}
