// Jerusalem's licensing and building files (the municipality's engineering archive,
// ykpubdata.jerusalem.muni.il), listed in the card of OVER's layer parcelref_76f0e069
// (the files drawn on their parcels; overlayers.js calls mount through the source tag's
// `after`). Rows come from OVER's register cube of the parcel, up to 25 a parcel, and one
// file may come several times (OVER keeps older samples), so the newest sample of each file
// number is kept. Each file links to its page in the municipal archive. The people named in a
// file are not listed here; the municipal page has them.
export const TABLE = "parcelref_76f0e069";
const OVER = localStorage.getItem("bld-api") || "https://www.over.org.il";
const ARCHIVE = "https://ykpubdata.jerusalem.muni.il/";
const cache = new Map();   // "g-h" -> {files, rows, total}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const day = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s || ""); return m ? `${+m[3]}.${+m[2]}.${m[1]}` : ""; };
const num = (n) => Number(n).toLocaleString("he-IL");

async function read(g, h) {
  const id = `${g}-${h}`;
  if (cache.has(id)) return cache.get(id);
  const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 20000);
  let d;
  try {
    const r = await fetch(`${OVER}/api/nadlan/parcel/${g}/${h}/layer/reg_${TABLE.slice(-8)}`, { credentials: "omit", signal: ac.signal });
    if (!r.ok) throw new Error(r.status);
    d = await r.json();
  } finally { clearTimeout(tm); }
  const by = new Map();
  let rows = 0;
  for (const ft of d.features || []) {
    const o = {};
    for (const f of ft.fields || []) o[f.key] = f.value == null ? "" : String(f.value).trim();
    rows++;
    if ("_match" in o) continue;   // names the gush only, not this parcel
    const k = o["מספר תיק"];
    if (!k) continue;
    const was = by.get(k);
    if (!was || (o["תאריך דגימה"] || "") > (was["תאריך דגימה"] || "")) by.set(k, o);
  }
  const files = [...by.values()].sort((a, b) => (b["תאריך סטטוס"] || "").localeCompare(a["תאריך סטטוס"] || ""));
  const res = { files, rows, total: Number(d.count) || rows };
  cache.set(id, res);
  if (cache.size > 100) cache.delete(cache.keys().next().value);
  return res;
}

function fileHtml(o) {
  const url = o["קישור לתיק"] || "";
  const head = `תיק <bdi>${esc(o["מספר תיק"])}</bdi>`;
  const when = day(o["תאריך סטטוס"]);
  const st = [o["סטטוס"], when].filter(Boolean).map(esc).join(", ");
  const use = [...new Set((o["שימוש"] || "").split(",").map((s) => s.trim()).filter(Boolean))].join(", ");
  const place = [o["רחוב"], o["מספר בית"]].filter((x) => x && x !== "0").join(" ");
  return `<li><b>${url.startsWith(ARCHIVE) ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${head} ↗</a>` : head}</b>` +
    (o["סוג בקשה"] ? `<span>${esc(o["סוג בקשה"])}</span>` : "") +
    (o["מהות הבקשה"] ? `<span class="jf-what">${esc(o["מהות הבקשה"])}</span>` : "") +
    `<small>${[st && `סטטוס: ${st}`, use && `שימוש: ${esc(use)}`, place && esc(place)].filter(Boolean).join(" · ")}</small></li>`;
}

/** Fill `el` with the files of the parcel clicked. */
export async function mount(el, p) {
  if (p.lvl !== "parcel" || !p.gush || !p.helka) {
    el.innerHTML = `<p class="fine">${p.lvl === "cluster" ? "הנקודה מרכזת כמה חלקות. מתקרבים, ואז לחיצה על חלקה מציגה את התיקים שלה."
      : "הרשומות האלה מציינות את הגוש בלבד, בלי חלקה, ולכן אי אפשר לשייך אותן למקום מדויק."}</p>`;
    return;
  }
  el.innerHTML = '<p class="loading">טוען את תיקי הבנייה של החלקה...</p>';
  try {
    const d = await read(+p.gush, +p.helka);
    if (!el.isConnected) return;
    el.innerHTML = d.files.length
      ? `<h3 class="sub">תיקי הבנייה של החלקה</h3><ul class="jf">${d.files.map(fileHtml).join("")}</ul>` +
        `<p class="fine">${d.total > d.rows ? `מתוך <bdi>${num(d.rows)}</bdi> הרשומות הראשונות של <bdi>${num(d.total)}</bdi> על החלקה. ` : ""}${d.rows > d.files.length ? "תיק אחד יכול להופיע בכמה רשומות, וכאן כל תיק מוצג פעם אחת. " : ""}לחיצה על תיק פותחת אותו באתר ארכיון ההנדסה של עיריית ירושלים.</p>`
      : '<p class="fine">לא נמצאו תיקים שמציינים את החלקה הזו.</p>';
  } catch {
    if (el.isConnected) el.innerHTML = '<p class="fine">לא הצלחתי לקרוא את תיקי הבנייה כרגע. אפשר ללחוץ שוב על החלקה.</p>';
  }
}
