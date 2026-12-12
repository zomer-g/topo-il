// "עוד על החלקה": OVER's registers that name the parcel by gush/helka (decisive appraisals,
// Land Registry verdicts, green buildings, contaminated land, endowments, Jerusalem licensing
// files...), shown under the parcel card. Research: docs/over-parcel-collections.md.
// OVER serves them as cubes (OVER PRs #108 to #110, 2026-12-12):
//   GET /api/nadlan/parcel/{g}/{h}/layers            every cube with `hits`; the register cubes have
//                                                    ids reg_<8 hex of the dataset id>, grain gush_helka
//   GET /api/nadlan/parcel/{g}/{h}/layer/reg_<8>     up to 25 rows: features[].fields[{key, label, value, url?}],
//                                                    sources[{page_url, row_url}], notes. Rows naming the
//                                                    parcel first, then rows naming only its gush, which
//                                                    start with a field _match.
// /layers also runs OVER's spatial probes (about 1 to 4 s warm, 13 to 19 s cold), so the section
// shows a waiting line and fills in after the rest of the card. Every cube with hits is then read
// (3 at a time) so that the GovMap gush maps (גושים shape, שכבת גושים, תת"ג...), which match every
// parcel of the gush, can be left out: a cube with no rows, or with only gush-level rows of a
// dataset that is also an OVER map layer, is dropped. A register that is also a map layer gets
// "הצגה במפה". Values are shown as OVER sends them (party names included: public records, Guy's
// call). A 404 or an error hides the section. localStorage "bld-api" points it at another OVER.
import * as overlayers from "./overlayers.js";

const OVER = localStorage.getItem("bld-api") || "https://www.over.org.il";
const PAR = 3;
const cache = new Map();   // "g-h" -> {cubes: [...]} with rows, or null
let seq = 0;

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const n = (v) => Number(v).toLocaleString("he-IL");
const safeUrl = (u) => (/^https:\/\/\S+$/i.test(u || "") ? u : null);

// captions for registers whose columns carry no Hebrew caption in OVER
const LABELS = {
  "Data.FolderNum": "מספר תיק", "Data.Office": "לשכה", "Data.Supervisor": "המפקח/ת",
  "Data.Municipality": "יישוב", "Data.Street": "רחוב", "Data.House": "מספר בית",
  "Data.Prosecuters": "תובעים", "Data.Defendants": "נתבעים", "Data.Representatives": "מייצגים",
  "Data.PsakDinType": "סוג", "Data.PsakDinDate": "תאריך", "Data.DocSummary.Description_text": "תקציר",
  "Data.Title": "כותרת", "Data.OrderNumber": "מספר", "Data.Meshiv": "משיב", "Data.Mesig": "משיג",
  "Data.City": "יישוב", "Data.AvTipus": "סוג", "Data.MahutNechesSub": "מהות הנכס", "Data.EndDate": "תאריך",
  "Data.AppraisalHeader": "כותרת", "Data.AppraisalType": "סוג שומה", "Data.AppraisalVersion": "גרסה",
  "Data.DecisiveAppraiser": "שמאי מכריע", "Data.AppraiserType": "סוג שמאי", "Data.Committee": "ועדה",
  "Data.DecisionDate": "תאריך החלטה", "Data.PublicityDate": "תאריך פרסום",
  appraisal_header: "כותרת", appraisal_type: "סוג שומה", appraisal_version: "גרסה", appraiser_type: "סוג שמאי",
  committee: "ועדה", decision_date: "תאריך החלטה", decisive_appraiser: "שמאי מכריע",
  publicity_date: "תאריך פרסום", link: "מסמך", attachment_url: "מסמך", attachment_filename: "קובץ",
};
// the parcel's own numbers (already in the card's title) and bookkeeping
const SKIP = /^(_match|gush|helka|chelka|block|plot|parcel|גוש|חלקה|Data\.(Block|Plot|Gush|FromHelka)|department_id|objectid|oid|x|y|lat|lon|attachment_filename|_row_hash|_first_seen)$/i;

function value(f) {
  let v = f.value == null ? "" : String(f.value).trim();
  if (!v || /^#+$/.test(v) || v === "null") return null;
  const u = safeUrl(f.url) || safeUrl(v);
  if (u) return `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">פתיחה ↗</a>`;
  const iso = v.match(/^(\d{4})-(\d{2})-(\d{2})(T00:00:00(\.0+)?(Z|[+-]\d{2}:\d{2})?)?$/);
  if (iso) return `<bdi>${iso[3]}/${iso[2]}/${iso[1]}</bdi>`;
  if (/^\d{2}\/\d{2}\/\d{4} 00:00(:00)?$/.test(v)) return `<bdi>${v.slice(0, 10)}</bdi>`;
  return esc(v);
}
const label = (f) => LABELS[f.key] || (f.label && f.label !== f.key ? f.label : f.key.replace(/^Data\.(DocSummary\.)?/, ""));
const gushOnly = (ft) => ft.fields && ft.fields[0] && ft.fields[0].key === "_match";

function rowHtml(ft) {
  const rows = (ft.fields || []).filter((f) => !SKIP.test(f.key)).map((f) => {
    const v = value(f);
    return v == null ? "" : `<dt>${esc(label(f))}</dt><dd>${v}</dd>`;
  }).join("");
  return rows ? `<dl class="pr-row">${rows}</dl>` : "";
}

/** Fill `box` (an empty element in the parcel card) for parcel {gush, helka}. */
export async function load(box, p) {
  if (!box || !p || !p.gush || !p.helka) return;
  const my = ++seq, id = `${p.gush}-${p.helka}`;
  const alive = () => my === seq && box.isConnected;
  if (cache.has(id)) { draw(box, cache.get(id), false); return; }
  box.hidden = false;
  box.innerHTML = `<h3 class="sub">עוד על החלקה</h3><p class="loading">מחפש את הגוש והחלקה במאגרים של גרסאות לעם...</p>`;
  let list;
  try {
    const r = await fetch(`${OVER}/api/nadlan/parcel/${p.gush}/${p.helka}/layers`);
    if (!r.ok) throw new Error(r.status);
    list = ((await r.json()).data || []).filter((c) => /^reg_/.test(c.id) && c.hits > 0 && c.available !== false);
  } catch (e) {
    if (alive()) { box.hidden = true; box.innerHTML = ""; }
    return;
  }
  // datasets that are also OVER map layers: table ids end with _<8 hex of the dataset id>
  let geo = new Map();
  try {
    const cat = await overlayers.loadCatalogue();
    for (const l of cat || []) { const m = /_([0-9a-f]{8})$/.exec(l.id || ""); if (m && !geo.has(m[1])) geo.set(m[1], l); }
  } catch (e) { geo = new Map(); }
  const res = { cubes: list.map((c) => ({ c, d: null, layer: geo.get(c.id.slice(4)) || null })) };
  let next = 0;
  const work = async () => {
    while (next < res.cubes.length) {
      const x = res.cubes[next++];
      try {
        const r = await fetch(`${OVER}/api/nadlan/parcel/${p.gush}/${p.helka}/layer/${encodeURIComponent(x.c.id)}`);
        x.d = r.ok ? await r.json() : { features: [] };
      } catch (e) { x.d = { features: [], failed: true }; }
      if (alive()) draw(box, res, true);
    }
  };
  await Promise.all(Array.from({ length: PAR }, work));
  cache.set(id, res);
  if (cache.size > 100) cache.delete(cache.keys().next().value);
  if (alive()) draw(box, res, false);
}

// gush maps and empty answers are left out
function shown(x) {
  if (!x.d) return true;
  const f = x.d.features || [];
  if (!f.length) return false;
  if (x.layer && f.every(gushOnly)) return false;
  return true;
}

function draw(box, res, busy) {
  const open = new Set([...box.querySelectorAll("details.pr-c[open]")].map((d) => d.dataset.id));
  const items = res.cubes.filter(shown);
  const done = items.filter((x) => x.d);
  if (!busy && !done.length) {
    box.hidden = false;
    box.innerHTML = `<h3 class="sub">עוד על החלקה</h3><p class="fine">לא נמצאו רשומות על החלקה הזו במאגרים הנוספים של גרסאות לעם.</p>`;
    return;
  }
  box.hidden = false;
  let h = `<h3 class="sub">עוד על החלקה</h3><p class="fine">רשומות במאגרים של גרסאות לעם שמציינות את הגוש והחלקה האלה:</p>`;
  h += done.map((x) => cube(x, open.has(x.c.id))).join("");
  if (busy) h += `<p class="loading">בודק עוד ${items.length - done.length} מאגרים...</p>`;
  const note = done.map((x) => (x.d.notes || [])[0]).find(Boolean);
  if (note && !busy) h += `<p class="fine">${esc(note)}</p>`;
  box.innerHTML = h;
  box.querySelectorAll(".pr-map").forEach((b) => {
    b.onclick = async () => {
      const x = res.cubes.find((c) => c.c.id === b.dataset.id);
      b.disabled = true;
      try { await overlayers.add(x.layer.id, { title: overlayers.shortTitle(x.layer) }); b.textContent = "מוצגת במפה"; }
      catch (e) { b.disabled = false; }
    };
  });
}

function cube(x, open) {
  const f = x.d.features || [];
  const own = f.filter((ft) => !gushOnly(ft)), gush = f.filter(gushOnly);
  const total = x.d.count ?? x.c.hits;
  const parts = [];
  if (own.length) parts.push(`<bdi>${n(own.length)}</bdi> על החלקה`);
  if (gush.length) parts.push(`<bdi>${n(gush.length)}</bdi> על הגוש`);
  const src = (x.d.sources || [])[0] || {};
  let body = own.map(rowHtml).join("");
  if (gush.length) body += `<p class="pr-g">רשומות שמציינות רק את הגוש, בלי חלקה:</p>` + gush.map(rowHtml).join("");
  if (total > f.length) body += `<p class="fine">מוצגות <bdi>${n(f.length)}</bdi> מתוך <bdi>${n(total)}</bdi>.</p>`;
  const links = [];
  if (safeUrl(src.row_url)) links.push(`<a href="${esc(src.row_url)}" target="_blank" rel="noopener">כל השורות ב-OVER</a>`);
  if (safeUrl(src.page_url)) links.push(`<a href="${esc(src.page_url)}" target="_blank" rel="noopener">המאגר וגרסאותיו</a>`);
  if (x.layer) links.push(`<button class="btn ghost pr-map" data-id="${esc(x.c.id)}"${overlayers.isOn(x.layer.id) ? " disabled>מוצגת במפה" : ">הצגה במפה"}</button>`);
  body += `<p class="fine pr-links">${links.join(" · ")}</p>`;
  return `<details class="pr-c" data-id="${esc(x.c.id)}"${open ? " open" : ""}><summary>` +
    `<span class="pr-t">${esc(x.d.cube && x.d.cube.title || x.c.title)}</span><span class="pr-n">${parts.join(" · ")}</span>` +
    `</summary><div class="pr-rows">${body}</div></details>`;
}
