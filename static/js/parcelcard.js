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

let heightOf = () => 0;     // parcel id -> tallest building on it (m above ground), from buildings.js

export function init(m, cb, heights) { map = m; onData = cb || null; if (heights) heightOf = heights; }
/** Buildings were rebuilt: lift the ring to the new roof height. */
export function reheight() { if (cur && cur.parcel && cur.parcel.geometry) outline(cur.parcel.geometry); }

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
export function hide(h) {
  for (const id of ["x-pc-line", "x-pc-ring"]) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", h ? "none" : "visible");
}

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
    identity(card.parcel) + building(card.building) + deals(card.deals) + area(card.area, card.partial, card.parcel) + about(card);
  bindClose();
  const more = box.querySelector(".pc-more");
  if (more) more.onclick = () => { box.querySelectorAll(".pc-deals tr.x").forEach((t) => t.classList.remove("x")); more.remove(); };
  outline(card.parcel.geometry);
  onData && onData(card);
  touch();
}
function bindClose() { const x = $("pc-card").querySelector(".x"); if (x) x.onclick = close; }

// The parcel's edge twice: a dashed line on the ground (seen from above and where there are
// no buildings), and a thin red ring floating just above the parcel's tallest roof, drawn as
// a 3D layer so the buildings in front cannot hide it.
const RING_W = 1.3, RING_H = 2.2;   // metres
function outline(geom) {
  if (!map) return;
  const fc = geom ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: geom, properties: {} }] } : emptyFC;
  geojson(map, "x-pc", fc, [{ id: "x-pc-line", type: "line", paint: { "line-color": "#d7191c", "line-width": 2.5, "line-dasharray": [2, 1] } }]);
  const top = geom && cur && cur.parcel ? (heightOf(cur.parcel.id) || 0) + 1 : 0;
  const ring = geom ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: ringOf(geom), properties: { b: top, t: top + RING_H } }] } : emptyFC;
  geojson(map, "x-pc-ring", ring, [{ id: "x-pc-ring", type: "fill-extrusion", paint: {
    "fill-extrusion-color": "#d7191c", "fill-extrusion-base": ["get", "b"], "fill-extrusion-height": ["get", "t"], "fill-extrusion-opacity": 0.95 } }]);
}

// a polygon's rings -> a MultiPolygon of thin quads along every edge (plus a square at each corner)
function ringOf(g) {
  const rings = g.type === "Polygon" ? g.coordinates : g.type === "MultiPolygon" ? g.coordinates.flat() : [];
  const out = [];
  for (const r of rings) {
    if (!r.length) continue;
    const lat = r[0][1] * Math.PI / 180, kx = 111320 * Math.cos(lat), ky = 110540;
    const h = RING_W / 2;
    for (let i = 0; i + 1 < r.length; i++) {
      const [x0, y0] = r[i], [x1, y1] = r[i + 1];
      const dx = (x1 - x0) * kx, dy = (y1 - y0) * ky, L = Math.hypot(dx, dy);
      if (L < 0.05) continue;
      const nx = (-dy / L) * h / kx, ny = (dx / L) * h / ky;
      out.push([[[x0 + nx, y0 + ny], [x1 + nx, y1 + ny], [x1 - nx, y1 - ny], [x0 - nx, y0 - ny], [x0 + nx, y0 + ny]]]);
      const cx = h / kx, cy = h / ky;
      out.push([[[x1 - cx, y1 - cy], [x1 + cx, y1 - cy], [x1 + cx, y1 + cy], [x1 - cx, y1 + cy], [x1 - cx, y1 - cy]]]);
    }
  }
  return { type: "MultiPolygon", coordinates: out };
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

function area(a, partial, parcel) {
  let h = `<h3 class="sub">האזור</h3>`;
  if (!a) return h + `<div class="stats pc-s">${row("אזור סטטיסטי", null)}</div>`;
  const so = a.socio;
  h += `<div class="stats pc-s">` +
    row("אזור סטטיסטי (2022)", a.code ? `<bdi>${a.code}</bdi>` : null) +
    row("תושבים", a.population ? `<bdi>${n(a.population)}</bdi>` + (a.population_year ? ` <small>(${a.population_year})</small>` : "") : null) +
    row("שימוש עיקרי", a.main_function ? esc(a.main_function) : null) +
    row("אשכול חברתי-כלכלי", so && so.eshkol ? `<bdi>${so.eshkol}</bdi> מתוך 10 <small>(מדד ${so.index_year})</small>` : null) + `</div>`;
  return h + crime(a.crime, partial, parcel);
}

// ---------- crime: the area against its neighbourhood, surroundings, city, cluster, country ----------
const pct = (r) => Math.round(Math.abs(r - 1) * 100);
// "נמוך ב-13%" / "גבוה פי 2.2" / "דומה" for a ratio area/other
function rel(r) {
  if (r == null || !isFinite(r)) return null;
  if (r >= 1.5) return `גבוה פי <bdi>${n(r, 1)}</bdi>`;
  if (r >= 1.1) return `גבוה ב-<bdi>${pct(r)}%</bdi>`;
  if (r > 0.9) return "דומה";
  return `נמוך ב-<bdi>${pct(r)}%</bdi>`;
}
const relCls = (r) => (r == null ? "" : r >= 1.1 ? "hi" : r <= 0.9 ? "lo" : "");

function crime(c, partial, parcel) {
  let h = `<h3 class="sub">פשיעה באזור</h3>`;
  if (!c) return h + `<div class="stats pc-s">${row("תיקים", null)}</div>` +
    (partial ? `<p class="fine">נתוני הפשיעה יוצגו כשהשירות יעודכן בגרסאות לעם.</p>` : "");
  const ar = c.area, ct = c.city;
  const cityName = (parcel && parcel.settlement && parcel.settlement.name) || "היישוב";
  // older OVER answers have no compare list: build it from the city figures
  const cmp = c.compare || [{ level: "area", rate: ar.rate_per_1000, cases: ar.cases, population: ar.population_est },
    { level: "city", rate: ct.rate_per_1000, areas: ct.areas_rated }];
  const by = Object.fromEntries(cmp.map((x) => [x.level, x]));
  const mine = ar.rate_per_1000;
  const chg = ar.cases_prev_year ? Math.round((ar.cases / ar.cases_prev_year - 1) * 100) : null;
  h += `<div class="stats pc-s">` +
    row(`תיקים ב-${c.year}`, `<bdi>${n(ar.cases)}</bdi>` + (chg != null ? ` <small>(<bdi>${chg > 0 ? "+" : ""}${chg}%</bdi> משנה קודמת)</small>` : "")) +
    row("ל-1,000 תושבים", mine != null ? `<bdi>${n(mine, 1)}</bdi>` : null) + `</div>`;
  if (mine == null) {
    h += `<p class="fine">באזור פחות מ-300 תושבים (לפי האומדן), ולכן אין לו שיעור לתושב.</p>`;
  } else {
    // one sentence: against the neighbourhood (or surroundings), the city and the country
    const parts = [];
    const near = by.hood || by.near;
    if (near && near.rate) parts.push(`${rel(mine / near.rate)} ${by.hood ? "מהשכונה" : "מהסביבה"}`);
    if (by.city && by.city.rate) parts.push(`${rel(mine / by.city.rate)} מ${esc(cityName)}`);
    if (by.national && by.national.rate) parts.push(`${rel(mine / by.national.rate)} מהממוצע הארצי`);
    if (parts.length) h += `<p class="pc-verdict">שיעור התיקים באזור ${parts.join(", ")}.</p>`;
    h += compareBars(cmp, cityName, ar);
  }
  // ranks
  const ranks = [];
  if (c.rank_pct != null) ranks.push(`ב${esc(cityName)}: גבוה מ-<bdi>${c.rank_pct}%</bdi> מהאזורים`);
  if (c.hood_rank) ranks.push(`בשכונה: מקום <bdi>${c.hood_rank.pos}</bdi> מתוך <bdi>${c.hood_rank.of}</bdi> <small>(1 = השיעור הגבוה)</small>`);
  if (c.rank_national_pct != null) ranks.push(`בכל הארץ: גבוה מ-<bdi>${c.rank_national_pct}%</bdi> מהאזורים`);
  if (ranks.length) h += `<ul class="pc-ranks">${ranks.map((r) => `<li>${r}</li>`).join("")}</ul>`;
  if (c.trend && c.trend.length > 1) h += trendChart(c.trend, cityName);
  const g = (ar.groups || []).slice(0, 8);
  if (g.length) {
    const hasHood = g.some((x) => x.hood_rate != null), hasNat = g.some((x) => x.national_rate != null);
    const cell = (v, r) => `<td class="${relCls(r)}"><bdi>${v != null ? n(v, 1) : ""}</bdi></td>`;
    h += `<table class="pc-deals pc-crime"><thead><tr><th>סוג עבירה</th><th>תיקים</th><th>ל-1,000</th>${hasHood ? "<th>שכונה</th>" : ""}<th>יישוב</th>${hasNat ? "<th>ארץ</th>" : ""}</tr></thead><tbody>` +
      g.map((x) => {
        const r = x.rate != null && x.city_rate ? x.rate / x.city_rate : null;
        return `<tr><td>${esc(x.group.replace(/^עבירות /, ""))}</td><td><bdi>${n(x.n)}</bdi></td>${cell(x.rate, r)}` +
          (hasHood ? cell(x.hood_rate) : "") + cell(x.city_rate) + (hasNat ? cell(x.national_rate) : "") + `</tr>`;
      }).join("") + `</tbody></table>`;
    h += `<p class="fine">צבע בעמודת האזור: גבוה (כתום) או נמוך (ירוק) ב-10% ומעלה מהשיעור ב${esc(cityName)} לאותו סוג עבירה.</p>`;
  }
  const notes = [`אזור המשטרה: ${esc(ar.name || "")} (חלוקת ${c.division} של הלמ"ס${ar.main_function ? `, ${esc(ar.main_function)}` : ""}).`,
    `מספר התושבים לאזור הוא אומדן${ar.population_est ? ` (<bdi>${n(ar.population_est)}</bdi>)` : ""}.`];
  if (ar.main_function && !/מגורים/.test(ar.main_function)) notes.push("זה אינו אזור מגורים בעיקרו, ולכן השיעור לתושב גבוה מטבעו.");
  if (ct.cases_without_area) notes.push(`<bdi>${n(ct.cases_without_area)}</bdi> מתוך <bdi>${n(ct.cases_total)}</bdi> התיקים ב${esc(cityName)} אינם משויכים לאזור.`);
  return h + `<p class="fine">${notes.join(" ")}</p>`;
}

function compareBars(cmp, cityName, ar) {
  const names = {
    area: (x) => "האזור",
    hood: (x) => `השכונה${x.label ? `: ${esc(String(x.label).split(",")[0])}` : ""}`,
    near: (x) => `בטווח ק"מ <small>(<bdi>${x.areas}</bdi> אזורים)</small>`,
    city: () => esc(cityName),
    socio: (x) => `אשכול <bdi>${x.label}</bdi> בכל הארץ`,
    national: () => "כל הארץ",
  };
  const rows = cmp.filter((x) => x.rate != null);
  if (rows.length < 2) return "";
  const max = Math.max(...rows.map((x) => x.rate));
  return `<div class="pc-cmp" role="list" aria-label="תיקים ל-1,000 תושבים">` + rows.map((x) =>
    `<div class="pc-cmp-r${x.level === "area" ? " me" : ""}" role="listitem"><span>${(names[x.level] || (() => x.level))(x)}</span>` +
    `<i><b style="width:${Math.max(2, (x.rate / max) * 100).toFixed(1)}%"></b></i><em><bdi>${n(x.rate, 1)}</bdi></em></div>`).join("") +
    `<small>תיקים ל-1,000 תושבים (לפי אומדן התושבים)</small></div>`;
}

// rate per 1,000 by year: the area, its neighbourhood and its city
function trendChart(t, cityName) {
  const W = 280, H = 104, P = 22, B = 16;
  const series = [["rate", "האזור", "#d7191c"], ["hood_rate", "השכונה", "#f29e2e"], ["city_rate", cityName, "#2c7bb6"]]
    .filter(([k]) => t.filter((r) => r[k] != null).length > 1);
  if (!series.length) return "";
  const vals = t.flatMap((r) => series.map(([k]) => r[k]).filter((v) => v != null));
  const y1 = Math.max(...vals) * 1.1, y0 = 0;
  const x0 = t[0].year, x1 = t[t.length - 1].year;
  const X = (y) => W - P - ((y - x0) / Math.max(1, x1 - x0)) * (W - 2 * P);   // RTL: newest at the left
  const Y = (v) => H - B - ((v - y0) / (y1 - y0)) * (H - B - P);
  let svg = series.map(([k, , col]) => {
    const pts = t.filter((r) => r[k] != null);
    return `<polyline points="${pts.map((r) => `${X(r.year).toFixed(1)},${Y(r[k]).toFixed(1)}`).join(" ")}" style="stroke:${col}"/>` +
      pts.map((r) => `<circle cx="${X(r.year).toFixed(1)}" cy="${Y(r[k]).toFixed(1)}" r="2.6" style="fill:${col}"><title>${r.year}: ${n(r[k], 1)}</title></circle>`).join("");
  }).join("");
  svg += t.map((r) => `<text x="${X(r.year).toFixed(1)}" y="${H - 2}" text-anchor="middle">${r.year}</text>`).join("");
  const last = t[t.length - 1];
  // the area's value above each of its points
  // (below the point when the area is under the other lines that year, so it does not sit on them)
  svg += t.filter((r) => r.rate != null).map((r) => {
    const others = [r.hood_rate, r.city_rate].filter((v) => v != null);
    const below = others.length && r.rate < Math.max(...others);
    return `<text x="${X(r.year).toFixed(1)}" y="${(Y(r.rate) + (below ? 13 : -6)).toFixed(1)}" text-anchor="middle" style="fill:#d7191c">${n(r.rate, 1)}</text>`;
  }).join("");
  // the zero line, so the heights read as rates and not as a zoomed band
  svg = `<line x1="${P - 14}" x2="${W - P + 14}" y1="${Y(0)}" y2="${Y(0)}" class="base"/>` + svg;
  const legend = series.map(([, name, col]) => `<span><i style="background:${col}"></i>${esc(name)}</span>`).join("");
  return `<div class="pc-spark pc-trend"><small>תיקים ל-1,000 תושבים לפי שנה</small>` +
    `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="מגמת הפשיעה">${svg}</svg><div class="pc-leg">${legend}</div></div>`;
}

function about(card) {
  const cav = (card.caveats || []).map((c) => `<p class="fine">${esc(c)}</p>`).join("");
  const p = card.parcel;
  const pt = p.point;
  const link = pt ? `https://www.over.org.il/projects/nadlan?lat=${(+pt.lat).toFixed(6)}&lon=${(+pt.lon).toFixed(6)}` : "https://www.over.org.il/projects/nadlan";
  return `<details class="about"><summary>על הנתונים</summary>` + cav +
    `<p class="fine">מקורות: מפ"י (חלקות), גזטיר הנכסים, דואר ישראל (מיקוד), רשות המסים (עסקאות), הלמ"ס ומשטרת ישראל, דרך <a href="${link}" target="_blank" rel="noopener">גרסאות לעם</a>.</p></details>`;
}
