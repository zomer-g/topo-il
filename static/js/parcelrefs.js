// "What else is known about this parcel": OVER's collections keyed by gush/helka (registers
// with no geometry: Land Registry ownership type, decisive appraisals, Jerusalem licensing
// files, green buildings, endowments, appeals decisions...), joined to the parcel by OVER.
// Research and the request to OVER: docs/over-parcel-collections.md and
// docs/over-request-2026-12-12-parcel-collections.md.
//   GET /api/nadlan/parcel/{g}/{h}/collections            -> {data: [{id, title, owner, n, last_date, page_url, summary}]}
//   GET /api/nadlan/parcel/{g}/{h}/collection/{id}?limit=&offset=
//                                                          -> {columns: [{key, label, kind}], rows, total, row_url}
// One request when the parcel card opens, rows only when a collection is opened. A 404 (OVER
// without the endpoint) or any error hides the section. localStorage "bld-api" points it at
// another OVER (as parcelcard.js).
const OVER = localStorage.getItem("bld-api") || "https://www.over.org.il";
const PAGE = 20;
const cache = new Map();   // "g-h" -> list (null when OVER has none)
let seq = 0;

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const n = (v) => Number(v).toLocaleString("he-IL");
const date = (s) => (/^\d{4}-\d{2}-\d{2}/.test(s || "") ? s.slice(0, 10).split("-").reverse().join("/") : s || "");
const safeUrl = (u) => (/^https:\/\//i.test(u || "") ? u : null);

/** Fill `box` (an empty element in the parcel card) for parcel {gush, helka}. */
export async function load(box, p) {
  if (!box || !p || !p.gush || !p.helka) return;
  const my = ++seq, id = `${p.gush}-${p.helka}`;
  box.hidden = true;
  let list = cache.get(id);
  if (list === undefined) {
    try {
      const r = await fetch(`${OVER}/api/nadlan/parcel/${p.gush}/${p.helka}/collections`);
      list = r.ok ? ((await r.json()).data || []) : null;
    } catch (e) { list = null; }
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    cache.set(id, list);
  }
  if (my !== seq || !box.isConnected) return;
  if (!list) return;   // no endpoint yet, or OVER down: nothing to say
  box.hidden = false;
  if (!list.length) {
    box.innerHTML = `<h3 class="sub">עוד על החלקה</h3><p class="fine">אין לחלקה רשומות במאגרים הנוספים של גרסאות לעם (לפי גוש וחלקה).</p>`;
    return;
  }
  box.innerHTML = `<h3 class="sub">עוד על החלקה</h3><p class="fine">מאגרים שמזכירים את הגוש והחלקה האלה:</p>` +
    list.map((c, i) => `<details class="pr-c" data-i="${i}"><summary>` +
      `<span class="pr-t">${esc(c.title)}</span>` +
      `<span class="pr-n"><bdi>${n(c.n || 0)}</bdi>${c.summary ? ` · ${esc(c.summary)}` : ""}${c.last_date ? ` · <bdi>${date(c.last_date)}</bdi>` : ""}</span>` +
      `</summary><div class="pr-rows"><p class="loading">טוען...</p></div></details>`).join("") +
    `<p class="fine">גוש וחלקה כפי שנרשמו במקור; רשומות על חלקות שאינן במפה של היום לא מופיעות כאן.</p>`;
  box.querySelectorAll("details.pr-c").forEach((d) => {
    d.addEventListener("toggle", () => {
      if (d.open && !d.dataset.loaded) { d.dataset.loaded = "1"; rows(d.querySelector(".pr-rows"), p, list[+d.dataset.i], 0); }
    });
  });
}

async function rows(el, p, c, offset) {
  let j;
  try {
    const r = await fetch(`${OVER}/api/nadlan/parcel/${p.gush}/${p.helka}/collection/${encodeURIComponent(c.id)}?limit=${PAGE}&offset=${offset}`);
    if (!r.ok) throw new Error(r.status);
    j = await r.json();
  } catch (e) {
    if (!offset) el.innerHTML = `<p class="notice error">לא ניתן לטעון את הרשומות כרגע.</p>`;
    return;
  }
  const cols = j.columns || [];
  const cell = (col, v) => {
    if (v == null || v === "") return null;
    if (col.kind === "url" || /^https?:\/\/\S+$/i.test(v)) {
      const u = safeUrl(v);
      return u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">פתיחה ↗</a>` : null;
    }
    if (col.kind === "date") return `<bdi>${esc(date(v))}</bdi>`;
    if (col.kind === "number") return `<bdi>${esc(v)}</bdi>`;
    return esc(v);
  };
  const html = (j.rows || []).map((r) =>
    `<dl class="pr-row">` + cols.map((col, k) => {
      const v = cell(col, r[k]);
      return v == null ? "" : `<dt>${esc(col.label || col.key)}</dt><dd>${v}</dd>`;
    }).join("") + `</dl>`).join("");
  const more = (j.total || 0) > offset + (j.rows || []).length;
  const tail = (more ? `<button class="btn ghost pr-more">עוד רשומות (<bdi>${n(j.total - offset - j.rows.length)}</bdi>)</button>` : "") +
    `<p class="fine">${c.owner ? `${esc(c.owner)}, דרך ` : ""}<a href="${esc(safeUrl(c.page_url) || "https://www.over.org.il")}" target="_blank" rel="noopener">גרסאות לעם</a>` +
    (safeUrl(j.row_url) ? ` · <a href="${esc(j.row_url)}" target="_blank" rel="noopener">כל השורות ב-OVER</a>` : "") + `</p>`;
  if (!offset) el.innerHTML = html || `<p class="fine">אין רשומות.</p>`;
  else { el.querySelectorAll(".pr-more, .pr-rows > p.fine").forEach((x) => x.remove()); el.insertAdjacentHTML("beforeend", html); }
  el.insertAdjacentHTML("beforeend", tail);
  const b = el.querySelector(".pr-more");
  if (b) b.onclick = () => { b.disabled = true; rows(el, p, c, offset + PAGE); };
}
