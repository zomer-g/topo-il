// "עוד על החלקה": OVER's registers that name the parcel by gush/helka (decisive appraisals,
// Land Registry verdicts, green buildings, contaminated land, endowments, Jerusalem licensing
// files...), shown under the parcel card. Research: docs/over-parcel-collections.md.
// OVER serves them as cubes (OVER PRs #108 to #112, 2026-12-12):
//   GET /api/nadlan/parcel/{g}/{h}/registers         the registers with rows on the parcel or its gush
//                                                    (about 0.3 to 0.7 s): id reg_<8 hex of the dataset
//                                                    id>, title, hits, hits_parcel, hits_gush, has_geometry
//   GET /api/nadlan/parcel/{g}/{h}/layer/reg_<8>     up to 25 rows: features[].fields[{key, label, value, url?}],
//                                                    count, sources[{page_url, row_url}], notes. Rows naming
//                                                    the parcel first, then rows naming only its gush,
//                                                    which start with a field _match.
// The list shows at once from /registers; a register's rows are read only when it is opened
// (`?rows=` on /registers took about 6 s, so it is not used). Gush maps (a map layer with no
// row on the parcel itself) are left out here as well as by OVER (block_layer). If /registers fails, the slow /layers (all spatial probes, 4 to 33 s)
// gives the list instead. A register that is also an OVER map layer gets "הצגה במפה". Values
// are shown as OVER sends them (party names included: public records, Guy's call). An error
// hides the section. localStorage "bld-api" points it at another OVER.
import * as overlayers from "./overlayers.js";

const OVER = localStorage.getItem("bld-api") || "https://www.over.org.il";
const cache = new Map();   // "g-h" -> {cubes: [...]}; a cube's rows land in its `d` once read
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
  if (cache.has(id)) { draw(box, cache.get(id), p); return; }
  box.hidden = false;
  box.innerHTML = `<h3 class="sub">עוד על החלקה</h3><p class="loading">מחפש את הגוש והחלקה במאגרים של גרסאות לעם...</p>`;
  const base = `${OVER}/api/nadlan/parcel/${p.gush}/${p.helka}`;
  let list;
  try {
    let r = await fetch(`${base}/registers`);
    // /registers has its own one-second budget and answers 503 when busy (OVER PR #150):
    // ask again twice before falling back to the slow /layers
    for (let i = 0; i < 2 && r.status === 503 && alive(); i++) {
      await new Promise((ok) => setTimeout(ok, 1200));
      r = await fetch(`${base}/registers`);
    }
    // gush maps (גושים shape, תת"ג...) match every parcel of the gush: a map layer with no row
    // on the parcel itself is left out (OVER drops them too once its block_layer rule covers them)
    if (r.ok) list = ((await r.json()).data || []).filter((c) => c.hits > 0 && !(c.hits_parcel === 0 && c.has_geometry));
    else {
      r = await fetch(`${base}/layers`);
      if (!r.ok) throw new Error(r.status);
      list = ((await r.json()).data || []).filter((c) => /^reg_/.test(c.id) && c.hits > 0 && c.available !== false);
    }
  } catch (e) {
    if (alive()) { box.hidden = true; box.innerHTML = ""; }
    return;
  }
  // datasets that are also OVER map layers: table ids end with _<8 hex of the dataset id>
  // (a register without geometry of its own may have OVER's map of it on the parcels,
  // parcelref_<8 hex>, kind parcel_join, since 2026-12)
  let geo = new Map(), pj = new Map();
  try {
    const cat = await overlayers.loadCatalogue();
    for (const l of cat || []) {
      const m = /_([0-9a-f]{8})$/.exec(l.id || "");
      if (!m) continue;
      if (l.kind === "parcel_join" || /^parcelref_/.test(l.id)) { if (!pj.has(m[1])) pj.set(m[1], l); }
      else if (!geo.has(m[1])) geo.set(m[1], l);
    }
  } catch (e) { geo = new Map(); pj = new Map(); }
  const res = { cubes: list.map((c) => ({ c, d: null, layer: (c.has_geometry === false ? null : geo.get(c.id.slice(4))) || pj.get(c.id.slice(4)) || null })) };
  cache.set(id, res);
  if (cache.size > 100) cache.delete(cache.keys().next().value);
  if (alive()) draw(box, res, p);
}

// a register's rows, read when it is first opened
async function rows(box, res, p, x) {
  if (x.d || x.busy) return;
  x.busy = true;
  try {
    const r = await fetch(`${OVER}/api/nadlan/parcel/${p.gush}/${p.helka}/layer/${encodeURIComponent(x.c.id)}`);
    x.d = r.ok ? await r.json() : { features: [], failed: true };
  } catch (e) { x.d = { features: [], failed: true }; }
  x.busy = false;
  if (box.isConnected) draw(box, res, p);
}

function draw(box, res, p) {
  const open = new Set([...box.querySelectorAll("details.pr-c[open]")].map((d) => d.dataset.id));
  box.hidden = false;
  if (!res.cubes.length) {
    box.innerHTML = `<h3 class="sub">עוד על החלקה</h3><p class="fine">לא נמצאו רשומות על החלקה הזו במאגרים הנוספים של גרסאות לעם.</p>`;
    return;
  }
  // a register whose map layer is on and already shows this spot in the layer card above
  // (#ov-card) is not repeated here, only named
  const shown = (x) => x.layer && overlayers.isOn(x.layer.id) && !!document.querySelector(`#ov-card:not([hidden]) .ov-sec[data-table="${x.layer.id}"]`);
  const dup = res.cubes.filter(shown), rest = res.cubes.filter((x) => !shown(x));
  let h = `<h3 class="sub">עוד על החלקה</h3>`;
  if (rest.length) h += `<p class="fine">רשומות במאגרים של גרסאות לעם שמציינות את הגוש והחלקה האלה. לחיצה על מאגר פותחת את הרשומות:</p>` + rest.map((x) => cube(x, open.has(x.c.id))).join("");
  if (dup.length) h += `<p class="fine">${rest.length ? "ועוד " : ""}${dup.map((x) => `"${esc(x.c.title)}"`).join(", ")}: ${dup.length > 1 ? "מוצגים" : "מוצג"} כבר בכרטיס השכבה שלמעלה.</p>`;
  const note = res.cubes.map((x) => x.d && (x.d.notes || [])[0]).find(Boolean);
  if (note) h += `<p class="fine">${esc(note)}</p>`;
  box.innerHTML = h;
  box.querySelectorAll("details.pr-c").forEach((d) => {
    d.addEventListener("toggle", () => {
      const x = res.cubes.find((c) => c.c.id === d.dataset.id);
      if (d.open && x && !x.d) rows(box, res, p, x);
    });
  });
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
  const c = x.c, d = x.d;
  const f = d ? d.features || [] : [];
  const own = f.filter((ft) => !gushOnly(ft)), gush = f.filter(gushOnly);
  // counts: from /registers when it split them, else from the rows read
  const np = c.hits_parcel ?? (d ? own.length : null), ng = c.hits_gush ?? (d ? gush.length : null);
  const parts = [];
  if (np) parts.push(`<bdi>${n(np)}</bdi> על החלקה`);
  if (ng) parts.push(`<bdi>${n(ng)}</bdi> על הגוש`);
  if (np == null && ng == null) parts.push(`<bdi>${n(c.hits)}</bdi>`);
  let body;
  if (!d) body = `<p class="loading">טוען את הרשומות...</p>`;
  else if (d.failed && !f.length) body = `<p class="fine">לא הצלחתי לקרוא את הרשומות כרגע.</p>`;
  else {
    const total = d.count ?? c.hits;
    body = own.map(rowHtml).join("");
    if (gush.length) body += `<p class="pr-g">רשומות שמציינות רק את הגוש, בלי חלקה:</p>` + gush.map(rowHtml).join("");
    if (total > f.length) body += `<p class="fine">מוצגות <bdi>${n(f.length)}</bdi> מתוך <bdi>${n(total)}</bdi>.</p>`;
  }
  const src = (d && d.sources || [])[0] || {};
  const links = [];
  if (safeUrl(src.row_url)) links.push(`<a href="${esc(src.row_url)}" target="_blank" rel="noopener">כל השורות ב-OVER</a>`);
  if (safeUrl(src.page_url)) links.push(`<a href="${esc(src.page_url)}" target="_blank" rel="noopener">המאגר וגרסאותיו</a>`);
  if (x.layer) links.push(`<button class="btn ghost pr-map" data-id="${esc(c.id)}"${overlayers.isOn(x.layer.id) ? " disabled>מוצגת במפה" : ">הצגה במפה"}</button>`);
  if (links.length) body += `<p class="fine pr-links">${links.join(" · ")}</p>`;
  return `<details class="pr-c" data-id="${esc(c.id)}"${open ? " open" : ""}><summary>` +
    `<span class="pr-t">${esc(d && d.cube && d.cube.title || c.title)}</span><span class="pr-n">${parts.join(" · ")}</span>` +
    `</summary><div class="pr-rows">${body}</div></details>`;
}
