// The daily readings of an agro-meteorological station of the Ministry of Agriculture
// (agrometeorology.co.il), shown inside the station's card of the OVER layer
// append_agromet_stations_* (overlayers.js calls mount through the source tag's `after`).
// The readings are OVER's table append_agromet_daily_* (one row per station and day, from
// 2023, no geometry), read straight from the browser through OVER's archive rows route
// (CORS *): q is a substring search over every column and a page holds at most 500 rows,
// so the rows are kept only when the station id matches exactly; a short id that is part
// of other ids (1h24 is in a11h24) is asked again by the station's name. 3 to 6 s a call,
// so the first page (about 16 months) comes at once and the rest only for "הכול".
// The ten-minute stations have no readings in OVER; their card says so.

const API = (localStorage.getItem("ov-api") || "https://www.over.org.il/api").replace(/\/$/, "");
const DAILY = "3cec12b4-a9c7-46ae-80b8-6f8fb701e68f";   // OVER dataset of the daily readings
const SRC = "https://www.agrometeorology.co.il/MeasuredStationsScreen#/daily";
const PAGE = 500;
const ID = "מזהה תחנה", NAME = "שם תחנה", DATE = "תאריך", KIND = "סוג תחנה";
const C = {
  tmax: "טמפרטורה מקסימום (°C)", tmin: "טמפרטורה מינמום (°C)",
  hmax: "לחות יחסית מקסימום (%)", hmin: "לחות יחסית מינמום (%)",
  rmax: "קרינה מקסימלית (וואט)", rsum: "קרינה מצטברת (מגה ג'ואל)",
  rain: 'משקעים מצטברים (מ"מ)', wind: 'מהירות רוח ממוצעת (קמ"ש)', gust: 'משבי רוח (קמ"ש)',
  gmax: 'משב רוח מקסמילי (קמ"ש)', et: 'התאדות פנמן (מ"מ)', chill: "שעות קור",
};
// the measures of the chart: series (column, colour, name), unit, and bars for sums
const MEAS = [
  { k: "t", name: "טמפרטורה", unit: "°C", s: [["tmax", "#c2410c", "מקסימום"], ["tmin", "#2563eb", "מינימום"]] },
  { k: "p", name: "משקעים", unit: 'מ"מ', bars: true, sum: true, s: [["rain", "#0e7490", "משקעים"]] },
  { k: "h", name: "לחות", unit: "%", s: [["hmax", "#0f766e", "מקסימום"], ["hmin", "#a16207", "מינימום"]] },
  { k: "r", name: "קרינה", unit: "MJ/מ\"ר", s: [["rsum", "#ca8a04", "מצטברת"]] },
  { k: "w", name: "רוח", unit: 'קמ"ש', s: [["gust", "#7c3aed", "משבים"], ["wind", "#0369a1", "ממוצעת"]] },
  { k: "e", name: "התאדות", unit: 'מ"מ', bars: true, sum: true, s: [["et", "#15803d", "פנמן"]] },
  { k: "c", name: "שעות קור", unit: "שעות", bars: true, sum: true, s: [["chill", "#1e3a8a", "שעות קור"]] },
];
const RANGES = [[30, "30 יום"], [90, "3 חודשים"], [365, "שנה"], [0, "הכול"]];
const LATEST = [["tmax", "°C"], ["tmin", "°C"], ["hmax", "%"], ["hmin", "%"], ["rain", 'מ"מ'], ["rsum", "MJ/מ\"ר"],
  ["wind", 'קמ"ש'], ["gust", 'קמ"ש'], ["gmax", 'קמ"ש'], ["et", 'מ"מ'], ["chill", ""]];
const LABEL = { tmax: "טמפרטורה מרבית", tmin: "טמפרטורה מזערית", hmax: "לחות מרבית", hmin: "לחות מזערית",
  rain: "משקעים", rsum: "קרינה מצטברת", rmax: "קרינה מרבית", wind: "רוח ממוצעת", gust: "משבי רוח",
  gmax: "משב מרבי", et: "התאדות פנמן", chill: "שעות קור" };

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (v) => { if (v == null || String(v).trim() === "") return null; const x = Number(v); return Number.isFinite(x) ? x : null; };
const r1 = (x) => (x == null ? "-" : ((Math.abs(x) >= 100 ? Math.round(x) : Math.round(x * 10) / 10) || 0).toLocaleString("he-IL"));
const dIso = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s || ""); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN; };
const dTxt = (t) => { const d = new Date(t); return `${d.getUTCDate()}.${d.getUTCMonth() + 1}.${d.getUTCFullYear()}`; };
const DAY = 864e5;

const cache = new Map();   // station id -> {days, total, full, promise}

async function page(q, offset) {
  const u = `${API}/append/${DAILY}/rows?limit=${PAGE}&offset=${offset}&q=${encodeURIComponent(q)}` +
    `&sort=${encodeURIComponent(DATE)}&order=desc&current=true`;
  // OVER sometimes holds a request a long time while it is busy: give up after 25 s
  const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 25000);
  let r;
  try { r = await fetch(u, { credentials: "omit", signal: ac.signal }); }
  catch (e) { throw new Error(e && e.name === "AbortError" ? "busy" : "net"); }
  finally { clearTimeout(tm); }
  if (!r.ok) throw new Error(r.status === 429 || r.status >= 500 ? "busy" : "http " + r.status);
  return r.json();
}
const shape = (rows, id) => rows.filter((r) => r[ID] === id).map((r) => {
  const o = { t: dIso(r[DATE]) };
  for (const [k, col] of Object.entries(C)) o[k] = num(r[col]);
  return o;
}).filter((o) => Number.isFinite(o.t));

/** The station's days (newest first); `all` reads every page. */
async function load(id, name, all) {
  let c = cache.get(id);
  if (!c) {
    c = { days: [], q: id, total: 0, read: 0, full: false };
    const d = await page(id, 0);
    let days = shape(d.rows || [], id);
    // the id is part of other ids: ask by the name, which is rarer
    if (days.length < (d.rows || []).length && name) {
      const d2 = await page(name, 0);
      const days2 = shape(d2.rows || [], id);
      if (days2.length > days.length || (d2.total || 0) < (d.total || 0)) { c.q = name; days = days2; d.total = d2.total; d.rows = d2.rows; }
    }
    c.days = days; c.total = d.total || 0; c.read = (d.rows || []).length; c.full = c.read >= c.total;
    cache.set(id, c);
  }
  while (all && !c.full) {
    const d = await page(c.q, c.read);
    const got = d.rows || [];
    c.days = c.days.concat(shape(got, id)); c.read += got.length;
    c.full = !got.length || c.read >= (d.total || 0);
  }
  return c;
}

function latestHtml(day) {
  const cells = LATEST.filter(([k]) => day[k] != null)
    .map(([k, u]) => `<div><span>${LABEL[k]}</span><b>${r1(day[k])}${u ? " " + u : ""}</b></div>`).join("");
  const n = new Date(), today = Date.UTC(n.getFullYear(), n.getMonth(), n.getDate());
  const age = Math.round((today - day.t) / DAY);
  const when = age <= 1 ? "אתמול" : age < 7 ? `לפני ${age} ימים` : "";
  return `<p class="agm-day">היום האחרון שנמדד: <b>${dTxt(day.t)}</b>${when ? ` (${when})` : ""}</p><div class="agm-grid">${cells}</div>`;
}

// one chart, time from right (old) to left (new) as the site's other time charts
function chart(days, m, range) {
  const now = days.length ? days[0].t : Date.now();
  const from = range ? now - (range - 1) * DAY : days.length ? days[days.length - 1].t : now;
  const ds = days.filter((d) => d.t >= from).slice().reverse();   // oldest first
  const W = 300, H = 120, L = 30, R = 6, T = 8, B = 18;
  const vals = ds.flatMap((d) => m.s.map(([k]) => d[k])).filter((v) => v != null);
  if (!vals.length) return { svg: `<p class="fine">אין מדידות של ${m.name} בתקופה הזו.</p>`, ds, x: null };
  let lo = m.bars ? 0 : Math.min(...vals), hi = Math.max(...vals);
  if (hi === lo) hi = lo + 1;
  const pad = (hi - lo) * 0.08; if (!m.bars) lo -= pad; hi += pad;
  const span = Math.max(1, (now - from) / DAY);
  const x = (t) => W - R - ((t - from) / DAY / span) * (W - L - R);   // right to left
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  let body = "";
  for (let i = 0; i <= 3; i++) {
    const v = lo + (hi - lo) * i / 3, yy = y(v);
    body += `<line x1="${L - 2}" x2="${W - R}" y1="${yy}" y2="${yy}" class="agm-gl"/><text x="${L - 4}" y="${yy + 3}" class="agm-ax" text-anchor="end">${r1(v)}</text>`;
  }
  // month ticks
  const months = [];
  for (const d of ds) { const dt = new Date(d.t); if (dt.getUTCDate() === 1) months.push(d.t); }
  const step = Math.ceil(months.length / 6) || 1;
  months.forEach((t, i) => {
    if (i % step) return;
    const dt = new Date(t), lab = dt.getUTCMonth() === 0 || span > 400 ? `${dt.getUTCMonth() + 1}/${String(dt.getUTCFullYear()).slice(2)}` : `${dt.getUTCMonth() + 1}`;
    body += `<line x1="${x(t)}" x2="${x(t)}" y1="${H - B}" y2="${H - B + 3}" class="agm-gl"/><text x="${x(t)}" y="${H - 5}" class="agm-ax" text-anchor="middle">${lab}</text>`;
  });
  if (m.bars) {
    const [k, col] = m.s[0];
    const bw = Math.max(0.8, (W - L - R) / span - 0.6);
    body += ds.filter((d) => d[k] > 0).map((d) => `<rect x="${x(d.t) - bw / 2}" y="${y(d[k])}" width="${bw}" height="${Math.max(0.5, y(0) - y(d[k]))}" fill="${col}"/>`).join("");
  } else {
    for (const [k, col] of m.s) {
      let p = "", gap = true, last = null;
      for (const d of ds) {
        if (d[k] == null || (last != null && d.t - last > 3 * DAY)) gap = true;
        if (d[k] == null) continue;
        p += `${gap ? "M" : "L"}${x(d.t).toFixed(1)},${y(d[k]).toFixed(1)}`; gap = false; last = d.t;
      }
      body += `<path d="${p}" fill="none" stroke="${col}" stroke-width="1.4" stroke-linejoin="round"/>`;
    }
  }
  body += `<line class="agm-cur" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>`;
  const svg = `<svg class="agm-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(m.name)} לאורך הזמן">${body}</svg>`;
  return { svg, ds, x, from, span, W, L, R };
}

function summary(ds, m) {
  const parts = [];
  for (const [k, , nm] of m.s) {
    const v = ds.map((d) => d[k]).filter((x) => x != null);
    if (!v.length) continue;
    if (m.sum) {
      const s = v.reduce((a, b) => a + b, 0);
      parts.push(k === "rain" ? `סך הכול ${r1(s)} ${m.unit}, ${v.filter((x) => x >= 0.1).length} ימי גשם` : `סך הכול ${r1(s)} ${m.unit}`);
    } else {
      const avg = v.reduce((a, b) => a + b, 0) / v.length;
      parts.push(`${nm}: ממוצע ${r1(avg)}, ${k.endsWith("min") ? "הנמוך" : "הגבוה"} ${r1(k.endsWith("min") ? Math.min(...v) : Math.max(...v))} ${m.unit}`);
    }
  }
  return parts.join(" · ");
}

/** Fill `el` (an empty div in the station's card) with the station's readings. */
export function mount(el, props) {
  const id = String(props[ID] || "").trim(), name = String(props[NAME] || "").trim();
  if (!id) return;
  if (/10/.test(String(props[KIND] || ""))) {
    el.innerHTML = `<p class="fine agm-note">תחנה שמודדת כל 10 דקות (המדידה של עכשיו). גרסאות לעם שומרים כרגע רק את הסיכומים היומיים, ולכן את המדידה העדכנית רואים רק <a href="${SRC.replace("#/daily", "")}" target="_blank" rel="noopener">באתר השירות המטאורולוגי החקלאי ↗</a>. כשבאותו מקום יש גם תחנה יומית, הסיכומים היומיים שלה מופיעים בכרטיס שלה.</p>`;
    return;
  }
  const st = { m: MEAS[0], range: 30 };
  el.innerHTML = `<div class="agm"><b class="agm-h">המדידות היומיות של התחנה</b><p class="fine agm-st" aria-live="polite">טוען את המדידות מגרסאות לעם... (כמה שניות)</p></div>`;
  const box = el.firstChild, stEl = box.querySelector(".agm-st");
  let data = null;
  const draw = () => {
    if (!data || !data.days.length) return;
    const c = chart(data.days, st.m, st.range);
    const legend = st.m.s.length > 1 ? st.m.s.map(([, col, nm]) => `<span><i style="background:${col}"></i>${nm}</span>`).join("") : "";
    box.querySelector(".agm-chart").innerHTML =
      `<div class="seg agm-ms" role="group" aria-label="מה להציג">${MEAS.map((m) => `<button type="button" data-k="${m.k}"${m === st.m ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"'}>${m.name}</button>`).join("")}</div>` +
      `<div class="seg agm-rg" role="group" aria-label="תקופה">${RANGES.map(([d, t]) => `<button type="button" data-d="${d}"${d === st.range ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"'}>${t}</button>`).join("")}</div>` +
      c.svg + (legend ? `<p class="agm-lg">${legend}</p>` : "") +
      `<p class="fine agm-read">${c.ds.length ? `${dTxt(c.ds[0].t)} עד ${dTxt(c.ds[c.ds.length - 1].t)}: ${summary(c.ds, st.m)}` : ""}</p>`;
    const svg = box.querySelector(".agm-svg");
    if (svg && c.x) {
      const cur = svg.querySelector(".agm-cur"), read = box.querySelector(".agm-read"), base = read.textContent;
      svg.onpointermove = (e) => {
        const b = svg.getBoundingClientRect(), px = (e.clientX - b.left) / b.width * c.W;
        const t = c.from + ((c.W - c.R - px) / (c.W - c.L - c.R)) * c.span * DAY;
        let best = null; for (const d of c.ds) if (!best || Math.abs(d.t - t) < Math.abs(best.t - t)) best = d;
        if (!best) return;
        cur.setAttribute("x1", c.x(best.t)); cur.setAttribute("x2", c.x(best.t)); cur.setAttribute("visibility", "visible");
        read.textContent = `${dTxt(best.t)}: ` + st.m.s.map(([k, , nm]) => `${st.m.s.length > 1 ? nm + " " : ""}${r1(best[k])} ${st.m.unit}`).join(", ");
      };
      svg.onpointerleave = () => { cur.setAttribute("visibility", "hidden"); read.textContent = base; };
    }
  };
  box.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b || !box.contains(b)) return;
    e.stopPropagation();
    if (b.dataset.k) { st.m = MEAS.find((m) => m.k === b.dataset.k); draw(); }
    else if (b.dataset.d != null) {
      st.range = +b.dataset.d;
      if (!st.range && !data.full) {
        stEl.textContent = "טוען את כל המדידות מאז 2023..."; stEl.hidden = false;
        try { data = await load(id, name, true); stEl.hidden = true; } catch { stEl.textContent = "לא היה אפשר לטעון את כל המדידות. מוצגות המדידות שנטענו."; }
      }
      draw();
    }
  });
  const start = () => load(id, name, false).then((c) => {
    data = c;
    if (!c.days.length) { stEl.textContent = "אין לתחנה הזו מדידות יומיות בגרסאות לעם."; return; }
    stEl.hidden = true;
    stEl.insertAdjacentHTML("beforebegin", latestHtml(c.days[0]) + `<div class="agm-chart"></div>` +
      `<p class="fine">המקור: <a href="${SRC}" target="_blank" rel="noopener">השירות המטאורולוגי החקלאי, משרד החקלאות ↗</a>, דרך <a href="https://www.over.org.il/versions/${DAILY}" target="_blank" rel="noopener">גרסאות לעם</a>. ${c.total.toLocaleString("he-IL")} ימי מדידה בתחנה.</p>`);
    draw();
  }).catch((err) => {
    cache.delete(id);
    stEl.innerHTML = (err && err.message === "busy" ? "גרסאות לעם לא ענו בזמן (כנראה עומס רגעי). " : "לא היה אפשר לטעון את המדידות של התחנה. ") +
      '<button type="button" class="agm-retry">ניסיון חוזר</button>';
    stEl.querySelector(".agm-retry").onclick = (e) => { e.stopPropagation(); stEl.textContent = "טוען את המדידות מגרסאות לעם... (כמה שניות)"; start(); };
  });
  start();
}
