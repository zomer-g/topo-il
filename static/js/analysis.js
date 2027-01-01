// The analysis workspace (/analysis): ready recipes run on our server behind xhostd's
// sign-in (server/analysis.py), a table and a chart, and the map at half screen (an /embed
// iframe driven through our own SDK, static/sdk/omap-embed.js). An area is the whole country,
// what the map shows, or a polygon drawn on the map. Counting inside the viewer's own file runs
// here in the browser only: the server sends the source's points within the file's bbox.
// Plan: docs/analysis-workspace-research.md, sections 9 and 9.6.
import { groupFiles, readLayers } from "./gisfiles.js";
import * as anabuilder from "./anabuilder.js";

const CUSTOM = { id: "custom", title: "ניתוח משלכם: בונים שלב אחר שלב", params: {},
  about: "בוחרים מקור (מובנה או שכבה מגרסאות לעם) ומוסיפים שלבים: סינון, קיבוץ וספירה, חיבור למקור אחר, יחס, מיון. בלי קוד. אפשר גם לפתוח כאן ניתוח מוכן ולשנות אותו." };
let builder = null;

// ---------- the start screen (plan 2.1): for the curious public, journalists and researchers, and
// the staff of authorities and public bodies (Guy, 2026-12-19) ----------
const Q = (o) => "/analysis?" + new URLSearchParams(o).toString();
const QB = (steps, show) => Q({ r: "custom", q: anabuilder.encode(show ? { steps, show } : { steps }) });
const QCARDS = [
  { q: "באיזה יישוב יש הכי הרבה מסגרות רווחה ביחס למספר התושבים?", sub: "מסגרות רווחה ואוכלוסייה, לפי יישוב", href: Q({ r: "welfare_per_1000" }) },
  { q: "כמה עולה תלמיד בבית ספר מוחלש, לעומת בית ספר חזק?", sub: "עלות חציונית לתלמיד לפי מדד טיפוח", href: Q({ r: "schools_by_tipuach" }) },
  { q: "באיזו רשות הכיתות הכי צפופות?", sub: "תלמידים בכיתה, ממוצע לרשות (רשויות עם 10 בתי ספר ומעלה)",
    href: QB([{ op: "source", from: "schools" },
      { op: "group", by: ["authority"], agg: [{ fn: "count", as: "schools", label: "בתי ספר" }, { fn: "avg", field: "class_size", as: "avg_class", label: "תלמידים בכיתה (ממוצע)" }] },
      { op: "filter", where: [["schools", ">=", 10]] }, { op: "sort", by: "avg_class", dir: "desc" }], { value: "avg_class", size: "schools" }) },
  { q: "איפה יש הכי הרבה מסגרות לאזרחים ותיקים, ביחס לגודל היישוב?", sub: "יישובים מעל 5,000 תושבים", href: Q({ r: "welfare_per_1000", audience: "אזרחים ותיקים", min_pop: 5000 }) },
  { q: "אילו בתי ספר רחוקים יותר מקילומטר מכל מסגרת רווחה לילדים ונוער?", sub: "בתי ספר ומסגרות רווחה, לפי מרחק",
    href: QB([{ op: "source", from: "schools" }, { op: "near", from: "welfare", within: 1000, mode: "none", where: [["audience", "=", "ילדים ונוער"]] }]) },
  { q: "אלה בתי הספר הגדולים בארץ", sub: "20 בתי הספר עם הכי הרבה תלמידים",
    href: QB([{ op: "source", from: "schools" }, { op: "sort", by: "pupils", dir: "desc" }, { op: "limit", n: 20 }], { value: "pupils", size: "pupils" }) },
  { q: "באיזו שנה ניתנו הכי הרבה פסקי דין של המפקחים על רישום מקרקעין?", sub: "פסקי דין לפי שנה", href: Q({ r: "verdicts_by_year" }) },
  { q: "מה יש באזור שמוצג עכשיו במפה?", sub: "מזיזים את המפה ומריצים שוב", href: Q({ r: "area_profile", v: 1 }) },
];
const TOWN_CHIPS = ["ירושלים", "תל אביב - יפו", "חיפה", "באר שבע", "נצרת", "רהט", "אשדוד", "קרית שמונה"];
const READY = [   // subject groups of the ready recipes
  ["מקום", ["town_profile", "area_profile"]],
  ["רווחה", ["welfare_per_1000", "welfare_by_type"]],
  ["חינוך", ["schools_by_authority", "schools_by_tipuach"]],
  ["מקרקעין ומשפט", ["verdicts_by_town", "verdicts_by_year"]],
  ["כל שכבה מגרסאות לעם", ["over_table"]],
];
// examples for the free question: they only fill the box, never send it (a question costs money)
const ASK_EX = ["כמה בתי ספר ותלמידים יש בכל זרם?", "באילו יישובים יש יותר מ-20 מסגרות רווחה לנוער וצעירים בסיכון?",
  "כמה מקלטים יש בכל שכונה בירושלים?", "אילו מסגרות לאזרחים ותיקים רחוקות יותר מקילומטר מבית ספר?"];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (v) => (typeof v === "number" ? v.toLocaleString("he-IL", { maximumFractionDigits: 2 }) : v == null ? "" : v === "" ? "(ללא ערך)" : v);
const num = (v) => v.toLocaleString("he-IL");
// years stay plain (2026, not 2,026)
const YEARISH = new Set();
const fmtc = (v, id) => (YEARISH.has(id) && Number.isInteger(v) ? String(v) : fmt(v));
// eight steps from light to the brand teal, for a value's class on the map
const RAMP = ["#fde0c5", "#facba6", "#f8b58b", "#f59e72", "#e9806b", "#c76a78", "#8f5a87", "#044E66"];
// a distance: near is calm, far is a warning; a change: below 0 blue, above 0 red, 0 pale
const RAMPS = {
  seq: RAMP,
  dist: ["#fff5c2", "#fde59a", "#fbc96f", "#f7a656", "#ee7f45", "#de5b3b", "#bf3a34", "#8e1f2b"],
  div: ["#2c5f8a", "#4f86b0", "#86afcf", "#c4d9e8", "#f6d2c4", "#eca084", "#d96a4f", "#a8332b"],
};
const ENDS = { seq: ["נמוך", "גבוה"], dist: ["קרוב", "רחוק"], div: ["ירידה", "עלייה"] };
const ONE = "#e9806b", GREY = "#b9c2c9";
const MAX_DRAW = 60;

let catalog = null, map = null, last = null, sortBy = null, sortDesc = true;
let drawn = null;            // [[lng, lat], ...] the finished polygon
let drawing = null;          // vertices while drawing
let runTimer = null;
let fileLayer = null;        // { name, fc, polys } from the viewer's file
let fromFile = false;        // the result shown came from the viewer's file (not in the link)
let mapP = null;             // the map loading (startMap), so a run never waits for it unless it needs it
let quietTill = 0;           // our own camera moves do not offer "run again for this area"
let drawnR = new Map();      // _i -> the radius a point row was drawn with (for the ring around a pick)
let lastFeats = [];          // what the map shows now, to fit it again
let scrollAfter = false;     // phones: after a run the person asked for, bring the result into view
const narrow = matchMedia("(max-width: 820px)");
let keyOpen = !narrow.matches;   // the map key starts folded on phones

async function api(path, opts = {}) {
  const r = await fetch(path, { credentials: "same-origin", ...opts });
  if (r.status === 401) { location.href = "/xhost-auth/login?return_to=" + encodeURIComponent(location.pathname + location.search); throw new Error("sign in"); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof j.detail === "string" ? j.detail : "שגיאה " + r.status);
  return j;
}
const post = (path, body) => api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function status(t, bad, el = $("status")) { el.textContent = t; el.classList.toggle("err", !!bad); }

// ---------- recipes and their parameters ----------
function drawParams(rec, given = {}) {
  $("about").textContent = rec.about;
  $("recipe-lbl").textContent = rec.id === "custom" ? "ניתוח משלכם" : "ניתוח מוכן";
  $("crumb-t").textContent = rec.id === "custom" ? "בונה" : rec.title;
  $("area").closest(".row").hidden = rec.area === "none";   // a town's view is its own area
  if (rec.area === "none") $("area").value = "";
  if (rec.id === "custom") {
    $("params").innerHTML = '<div id="builder" class="builder wide"></div>';
    builder = anabuilder.create($("builder"), { sources: catalog.sources, api, status, onChange: () => { clearTimeout(runTimer); runTimer = setTimeout(run, 400); } });
    builder.draw();
    return;
  }
  builder = null;
  $("params").innerHTML = Object.entries(rec.params).map(([k, p]) => {
    const v = given[k] ?? p.default;
    if (p.type === "choice") {
      return `<label>${esc(p.label)}<select data-k="${k}">${p.options.map((o) => `<option value="${esc(o)}"${o === String(v) ? " selected" : ""}>${o ? esc(o) : "הכול"}</option>`).join("")}</select></label>`;
    }
    if (p.type === "over_table") {
      return `<label>${esc(p.label)}<input type="search" id="ov-q" placeholder="חיפוש שכבה בגרסאות לעם, למשל: מקלטים, גני ילדים, תחנות" autocomplete="off"></label>` +
        `<label class="wide">תוצאות<select data-k="${k}" id="ov-pick">${v ? `<option value="${esc(v)}" data-pending="1" selected>טוען את שם השכבה...</option>` : '<option value="">הקלידו מילה לחיפוש</option>'}</select></label>` +
        '<p id="ov-meta" class="fine wide"></p>';
    }
    if (p.type === "over_field") {
      return `<label>${esc(p.label)}<select data-k="${k}" data-num="${p.num ? 1 : ""}" class="ov-field">${v ? `<option value="${esc(v)}" selected>${esc(v)}</option>` : '<option value="">(ללא)</option>'}</select></label>`;
    }
    if (p.type === "text") return `<label>${esc(p.label)}<input type="text" data-k="${k}" value="${esc(v)}" maxlength="60"></label>`;
    return `<label>${esc(p.label)}<input type="number" data-k="${k}" value="${esc(v)}"></label>`;
  }).join("");
  if (rec.area === "required" && !$("area").value) $("area").value = drawn ? "drawn" : "view";
}
function params() {
  const out = {};
  for (const el of $("params").querySelectorAll("[data-k]")) out[el.dataset.k] = el.type === "number" ? Number(el.value) : el.value.trim();
  return out;
}
const current = () => ($("recipe").value === "custom" ? CUSTOM : catalog.recipes.find((r) => r.id === $("recipe").value));

// ---------- the link keeps the recipe, its parameters and the area ----------
const encPoly = (p) => p.map(([x, y]) => `${x.toFixed(4)},${y.toFixed(4)}`).join(";");
function decPoly(s) {
  const p = String(s || "").split(";").map((t) => t.split(",").map(Number)).filter((c) => c.length === 2 && c.every(Number.isFinite));
  return p.length >= 3 && p.length <= MAX_DRAW ? p : null;
}
function toLink() {
  const q = new URLSearchParams({ r: $("recipe").value });
  for (const [k, v] of Object.entries(params())) if (v !== "" && v != null) q.set(k, v);
  if (builder && builder.ready()) q.set("q", anabuilder.encode(builder.recipe()));
  if ($("area").value === "view") q.set("v", "1");
  if ($("area").value === "drawn" && drawn) q.set("a", encPoly(drawn));
  if (!$("wrap").classList.contains("map-on")) q.set("m", "0");
  history.replaceState(null, "", "/analysis?" + q.toString());
}

// ---------- run ----------
// every run gets a number; a newer run, or a free question, makes an older one's answer and
// its "the layer is loading, ask again" loop go quiet
let runSeq = 0, waiting = false;
function stopRuns() { runSeq++; waiting = false; clearTimeout(retryTimer); clearTimeout(runTimer); loadTries = 0; waitHide(); $("run").disabled = false; }
async function run(again) {
  const seq = again === true ? runSeq : ++runSeq;
  if (again !== true) { clearTimeout(retryTimer); loadTries = 0; }
  const rec = current();
  if (rec.area === "required" && !$("area").value) $("area").value = drawn ? "drawn" : "view";
  $("run").disabled = true;
  $("map-rerun").hidden = true;
  if (!waiting) status("מריץ...");
  waiting = false;
  try {
    if (rec.id === "custom" && !(builder && builder.ready())) { status("בחרו מקור כדי להתחיל."); return; }
    const body = rec.id === "custom" ? { recipe: builder.recipe() } : { recipe_id: rec.id, params: params() };
    const a = $("area").value;
    if (a === "view") {
      if (!$("wrap").classList.contains("map-on")) throw new Error("הציגו את המפה כדי לנתח את מה שמוצג בה.");
      if (!map) { status("מחכים למפה, כדי לדעת מה מוצג בה..."); await startMap(); }
      if (!map) throw new Error("המפה לא נטענה, ולכן אי אפשר לנתח את מה שמוצג בה.");
      body.bbox = (await map.getView()).bounds;
    } else if (a === "drawn") {
      if (!drawn) throw new Error("עוד לא צוייר אזור. לחצו על \"ציור אזור\".");
      body.polygon = drawn;
    }
    fromFile = false;
    if (rec.id === "custom") toLink();   // a built recipe stays in the link even when it fails to run
    const res = await post("/api/analysis/run", body);
    if (seq !== runSeq) return;                      // a newer run or a question took over
    if (res.loading) { waitAndRetry(res, () => { if (seq === runSeq) run(true); }); return; }
    const area = !!(body.bbox || body.polygon);
    if (rec.id === "custom") {
      const st = body.recipe.steps;   // the server put its "within" step right after the source
      res.recipe = { id: "custom", title: builder.title(), show: res.show || builder.show(),
        steps: area ? [st[0], body.bbox ? { op: "within", bbox: body.bbox } : { op: "within", polygon: body.polygon }, ...st.slice(1)] : st };
      builder.counts(res.counts, area);
    }
    else if (res.show && res.recipe) res.recipe.show = { ...res.recipe.show, ...res.show };
    loadTries = 0;
    waitHide();
    show(res, a !== "view");
    status(last.n ? `${plural(last.n, "שורה אחת", "שורות")}.${res.note ? " " + res.note + "." : ""}` : `אין שורות שעונות על התנאים.${res.note ? " " + res.note + "." : ""}`);
    toLink();
    if (scrollAfter && narrow.matches) $("result").scrollIntoView({ block: "start", behavior: "smooth" });
    scrollAfter = false;
    pillCheck();
    if (res.context_of) greyRest(body, seq);
  } catch (e) {
    if (seq === runSeq) { waitHide(); status(e.message, true); }
  } finally {
    if (seq === runSeq && !waiting) $("run").disabled = false;
  }
}
// a none / any answer: the rows that did not pass, drawn grey under the result once they come
// (the same recipe with the opposite mode, a second query at OVER, so the result does not wait)
async function greyRest(body, seq) {
  const res = last;
  for (let k = 0; k < 20; k++) {
    let c;
    try { c = await post("/api/analysis/context", body); } catch { return; }
    if (seq !== runSeq || last !== res) return;
    if (c.loading) { await new Promise((ok) => setTimeout(ok, 3000)); continue; }
    last.context = c;
    await drawMap(false);
    return;
  }
}
// an OVER layer is read in the background the first time (server/overtab.py): ask again until it is in
let loadTries = 0, retryTimer = null, waitT0 = 0;
const WHY = {
  near: "בניתוח יש שלב קרבה, שגרסאות לעם עוד לא מריץ אצלו. לכן השרת של האתר מעתיק את השכבות מגרסאות לעם ומחשב כאן. ההעתקה קורית פעם אחת: אחריה השכבות שמורות 6 שעות, וכל ניתוח עליהן מיידי.",
  mixed: "הניתוח משלב שכבה מגרסאות לעם עם נתונים של האתר, ולכן השרת של האתר מעתיק את השכבה ומחשב כאן. ההעתקה קורית פעם אחת: אחריה השכבה שמורה 6 שעות, וכל ניתוח עליה מיידי.",
  local: "גרסאות לעם לא מריץ את הניתוח הזה כרגע, ולכן השרת של האתר מעתיק את השכבה ומחשב כאן. ההעתקה קורית פעם אחת: אחריה השכבה שמורה 6 שעות.",
};
// "about a minute", "about 4 minutes", "under a minute"
function mins(s) {
  if (s < 45) return "פחות מדקה";
  const m = Math.round(s / 60);
  return m <= 1 ? "כדקה" : `כ-${m} דקות`;
}
function clock(s) { return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; }
function waitHide() { $("wait").hidden = true; waitT0 = 0; }
function waitDraw(res) {
  if (!waitT0) waitT0 = Date.now();
  const el = $("wait"), ls = res.layers || [];
  el.hidden = false;
  let why = WHY[res.why] || WHY.local;
  if (ls.length === 1) why = why.replace("את השכבות", "את השכבה").replace("השכבות שמורות", "השכבה שמורה").replace("עליהן", "עליה");
  $("wait-why").textContent = why;
  // OVER sends about 2,500 rows every few seconds; before the first page there is only the size to go by
  let eta = 0, slow = false;
  $("wait-layers").innerHTML = ls.map((l) => {
    const pct = l.done ? 100 : l.total ? Math.min(99, Math.round((100 * l.read) / l.total)) : 0;
    const rate = l.read && l.secs ? l.read / l.secs : 0;
    const left = l.done ? 0 : rate ? (l.total - l.read) / rate : (l.total || 2500) / 500 + 10;
    eta = Math.max(eta, left);
    if (!l.done && l.still > 45) slow = true;
    const what = l.done ? "הועתקה" : l.waiting ? "ממתינה בתור" : l.read ? `${num(l.read)} מתוך ${num(l.total)} שורות` : `מתחילים (${num(l.total)} שורות)`;
    return `<li class="${l.done ? "done" : ""}"><span class="wl-name">${esc(l.title)}</span>` +
      `<span class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></span>` +
      `<span class="wl-n">${what}</span></li>`;
  }).join("");
  const gone = Math.round((Date.now() - waitT0) / 1000);
  $("wait-eta").textContent = (slow ? "גרסאות לעם עונה לאט כרגע, ממשיכים לנסות. " : `צפוי להסתיים בעוד ${mins(eta)}.`) + (gone >= 3 ? ` עברו ${clock(gone)}.` : "");
  status("");
}
function waitAndRetry(res, again) {
  if (++loadTries > 200) { loadTries = 0; waiting = false; waitHide(); status("ההעתקה מגרסאות לעם לוקחת יותר מדי זמן. נסו שוב מאוחר יותר.", true); return; }
  waiting = true;                                    // the run button stays off until the layers are in
  waitDraw(res);
  retryTimer = setTimeout(again, 3000);
}

// ---------- OVER layers: search, then the layer's fields ----------
let ovTimer = null;
function ovSearch() {
  clearTimeout(ovTimer);
  const q = $("ov-q").value.trim();
  if (q.length < 2) return;
  ovTimer = setTimeout(async () => {
    try {
      const r = await api("/api/analysis/over/search?q=" + encodeURIComponent(q));
      const cur = $("ov-pick").value;
      $("ov-pick").innerHTML = r.layers.length
        ? '<option value="">בחרו שכבה (' + r.layers.length + ")</option>" + r.layers.map((l) =>
          `<option value="${esc(l.id)}"${l.too_big ? " disabled" : ""}${l.id === cur ? " selected" : ""}>${esc(l.title)} (${esc(l.credit || "")}, ${num(l.n || 0)} שורות${l.too_big ? ", גדולה מדי" : ""})</option>`).join("")
        : '<option value="">לא נמצאו שכבות</option>';
    } catch (e) { status(e.message, true); }
  }, 300);
}
async function ovFields(keep = {}) {
  const t = $("ov-pick").value;
  for (const el of document.querySelectorAll(".ov-field")) el.innerHTML = '<option value="">(ללא)</option>';
  $("ov-meta").textContent = "";
  if (!t) return false;
  status("קורא את השכבה...");
  const d = await api("/api/analysis/over/fields?t=" + encodeURIComponent(t));
  if (d.loading) {
    status(d.detail);
    await new Promise((r) => setTimeout(r, 3000));
    return ovFields(keep);
  }
  const opt = $("ov-pick").selectedOptions[0];
  if (opt && opt.value === t && opt.dataset.pending) { opt.textContent = d.label; delete opt.dataset.pending; }
  for (const el of document.querySelectorAll(".ov-field")) {
    const fs = d.fields.filter((f) => !el.dataset.num || f.type === "number");
    el.innerHTML = '<option value="">(ללא)</option>' + fs.map((f) => `<option value="${esc(f.id)}">${esc(f.label)}${f.type === "number" ? " (מספר)" : ""}</option>`).join("");
    const want = keep[el.dataset.k];
    if (want && fs.some((f) => f.id === want)) el.value = want;
  }
  const size = typeof d.rows === "number" ? `${num(d.rows)} שורות${typeof d.placed === "number" ? `, ${num(d.placed)} עם מיקום` : ""}. ` : "";
  $("ov-meta").textContent = `${size}מקור: ${d.credit}${d.licence ? ", רישיון: " + d.licence : ""}.`;
  status("");
  return true;
}
async function paramsChanged(e) {
  if (e.target.id === "ov-q" || e.target.closest("#builder")) return;
  if (e.target.id === "ov-pick") {
    try { if (!(await ovFields())) return; } catch (err) { status(err.message, true); return; }
  }
  run();
}

async function show(result, fit) {
  last = result;
  sortBy = null;
  document.title = `${last.recipe.title} | ניתוח נתונים | מפה לעם`;
  drawTable();
  drawChart();
  $("steps-box").hidden = !last.recipe.steps;
  $("res-say").textContent = say();
  resMore();
  $("to-builder").hidden = !last.recipe.steps || last.recipe.id === "area_profile";
  $("dl-geo").hidden = !last.geo?.features?.length;
  await drawMap(fit);
}

// ---------- the result in one sentence (plan 2.5): how many, the top, the bottom, the median ----------
const plural = (n, one, many) => (n === 1 ? one : `${num(n)} ${many}`);
function say() {
  const n = last.n;
  if (last.recipe.id === "town_profile") {
    const ONE_OF = { "מסגרות רווחה": "מסגרת רווחה אחת", "בתי ספר": "בית ספר אחד", "פסקי דין של המפקחים": "פסק דין אחד של המפקחים" };
    const parts = last.rows.map((r) => (r.items === 1 && ONE_OF[r.source] ? ONE_OF[r.source] : `${num(r.items)} ${r.source}`) + (r.per_1000 != null ? ` (${fmt(r.per_1000)} לכל 1,000 תושבים, בכל הארץ ${fmt(r.country_1000)})` : ""));
    return `ב${last.town}${last.population ? ` (${num(last.population)} תושבים)` : ""}: ${parts.join("; ")}.`;
  }
  if (last.styled) return "באזור: " + last.rows.map((r) => `${num(r.items)} ${r.source}`).join(", ") + ".";
  if (!n) return "";
  const sh = last.recipe.show || {}, val = sh.value, vc = last.columns.find((c) => c.id === val), key = last.columns[0];
  let t = plural(n, "שורה אחת", "שורות");
  const rows = vc ? last.rows.filter((r) => typeof r[val] === "number") : [];
  if (!vc || rows.length < 2 || (last.truncated && last.pick !== "top")) return t + ".";
  const name = (r) => (key.id !== val && r[key.id] !== "" && r[key.id] != null ? fmtc(r[key.id], key.id) : null);
  const srt = [...rows].sort((a, b) => b[val] - a[val]);
  const hi = srt[0], lo = srt[srt.length - 1];
  const at = (r) => (name(r) ? `${name(r)} (${fmt(r[val])})` : fmt(r[val]));
  if (sh.chart === "time") return `${t}. הכי הרבה ${vc.label}: ${at(hi)}.`;
  t += `. ${vc.label}: הכי גבוה ${at(hi)}`;
  if (!last.truncated) {
    const m = srt.length % 2 ? srt[(srt.length - 1) / 2][val] : (srt[srt.length / 2 - 1][val] + srt[srt.length / 2][val]) / 2;
    t += `, הכי נמוך ${at(lo)}, חציון ${fmt(Math.round(m * 100) / 100)}`;
    if (val === sh.size && /מספר|^שורות$|^מסגרות$|^פסקי דין$|^בתי ספר$/.test(vc.label)) t += `, בסך הכול ${num(rows.reduce((a, r) => a + r[val], 0))}`;
  }
  return t + ".";
}
// next steps a result invites: a town's view links to the ready recipes for that town
function resMore() {
  const el = $("res-more");
  if (last.recipe.id === "town_profile" && last.town) {
    const t = last.town;
    el.innerHTML = `<span class="fine">עוד על ${esc(t)}:</span> ` + [
      [Q({ r: "welfare_by_type", town: t }), "מסגרות רווחה לפי סוג"],
      [Q({ r: "verdicts_by_year", town: t }), "פסקי דין לפי שנה"],
      [QB([{ op: "source", from: "schools" }, { op: "filter", where: [["authority", "=", t]] }, { op: "group", by: ["stream"], agg: [{ fn: "count", as: "schools", label: "בתי ספר" }, { fn: "sum", field: "pupils", as: "pupils", label: "תלמידים" }] }, { op: "sort", by: "pupils", dir: "desc" }]), "בתי ספר לפי זרם"],
    ].map(([h, l]) => `<a href="${esc(h)}" data-go>${esc(l)}</a>`).join(" · ");
    el.hidden = false;
  } else el.hidden = true;
}

// the value the recipe is about goes right after the name column, so it is in sight on phones too
function orderCols(cols, val) {
  const i = cols.findIndex((c) => c.id === val);
  if (i <= 1) return cols;
  const out = cols.slice();
  out.splice(1, 0, ...out.splice(i, 1));
  return out;
}

function drawTable() {
  const sh = last.recipe.show, cols = orderCols(last.columns, sh.value);
  YEARISH.clear();
  for (const c of cols) if (/שנה/.test(c.label)) YEARISH.add(c.id);
  $("result").hidden = false;
  $("res-title").textContent = last.recipe.title;
  $("res-n").textContent = last.truncated ? `מוצגות ${num(last.rows.length)} מתוך ${num(last.n)}${last.pick === "spread" ? ", מפוזרות על כל התוצאה" : last.pick === "top" && last.pick_by ? `, הראשונות לפי ${last.pick_by}` : ""}` : "";
  const rows = last.rows.map((r, i) => ({ r, i }));
  if (sortBy) {
    const isNum = cols.find((c) => c.id === sortBy)?.type === "number";
    rows.sort((a, b) => {
      const x = a.r[sortBy], y = b.r[sortBy];
      if (x == null || x === "") return 1;
      if (y == null || y === "") return -1;
      const d = isNum ? x - y : String(x).localeCompare(String(y), "he");
      return sortDesc ? -d : d;
    });
  }
  const max = Math.max(0, ...last.rows.map((r) => (typeof r[sh.value] === "number" ? r[sh.value] : 0)));
  $("tbl").tHead.innerHTML = "<tr>" + cols.map((c) => `<th data-c="${esc(c.id)}" scope="col">${esc(c.label)}${sortBy === c.id ? (sortDesc ? " ▼" : " ▲") : ""}</th>`).join("") + "</tr>";
  $("tbl").tBodies[0].innerHTML = rows.map(({ r, i }) => `<tr data-i="${i}">` + cols.map((c) => {
    const v = r[c.id];
    const bar = c.id === sh.value && typeof v === "number" && max > 0 ? `<span class="bar" style="width:${Math.round((v / max) * 60)}px"></span>` : "";
    return `<td class="${c.type === "number" ? "n" : ""}">${esc(fmtc(v, c.id))}${bar}</td>`;
  }).join("") + "</tr>").join("");
  $("credits").textContent = "מקורות: " + last.credits.join("; ");
  $("steps").textContent = last.recipe.steps ? JSON.stringify(last.recipe.steps, null, 1) : "";
  if (last.recipe.steps) {
    const says = anabuilder.sentences(last.recipe.steps, catalog.sources, builder ? builder.known() : {});
    const c = last.counts && last.counts.length === says.length ? last.counts : null;
    $("steps-say").innerHTML = says.map((t, k) => `<li>${esc(t)}${c ? ` <span class="fine">(${c[k] === 1 ? "שורה אחת" : num(c[k]) + " שורות"})</span>` : ""}</li>`).join("");
  }
}

// ---------- chart: horizontal bars of the top 20, or bars by year for a time recipe ----------
function drawChart() {
  const sh = last.recipe.show, cols = last.columns;
  const key = cols[0].id, val = sh.value;
  const vlabel = cols.find((c) => c.id === val)?.label || "";
  let rows = last.rows.filter((r) => typeof r[val] === "number");
  if (sh.chart !== "time") rows = [...rows].sort((a, b) => b[val] - a[val]).slice(0, 20);
  if (!rows.length) { $("chart").innerHTML = '<p class="fine">אין ערכים לגרף.</p>'; return; }
  const max = Math.max(...rows.map((r) => r[val])) || 1;
  if (sh.chart === "time") {
    const W = Math.max(320, rows.length * 44), H = 240, bw = W / rows.length;
    const bars = rows.map((r, k) => {
      const h = Math.round(((H - 50) * r[val]) / max), x = W - (k + 1) * bw;   // right to left: the first year at the right
      return `<rect data-i="${last.rows.indexOf(r)}" x="${x + 6}" y="${H - 24 - h}" width="${bw - 12}" height="${h}" fill="#065B76" rx="3"><title>${esc(fmtc(r[key], key))}: ${esc(fmt(r[val]))}</title></rect>` +
        `<text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${esc(fmtc(r[key], key))}</text>` +
        `<text x="${x + bw / 2}" y="${H - 30 - h}" text-anchor="middle">${esc(fmt(r[val]))}</text>`;
    }).join("");
    $("chart").innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="${esc(vlabel)} לפי ${esc(cols[0].label)}">${bars}</svg>`;
    return;
  }
  // as wide as the card allows (a phone is narrower than 560), names cut to the room they have
  const W = Math.max(280, Math.min(560, ($("result").clientWidth || 600) - 40)), L = Math.round(Math.min(150, W * 0.36)), rowH = 24, H = rows.length * rowH + 8;
  const chars = Math.max(8, Math.floor(L / 6.5));
  const bars = rows.map((r, k) => {
    const w = Math.max(1, Math.round(((W - L - 70) * r[val]) / max)), y = 4 + k * rowH;
    const name = String(fmt(r[key]));
    return `<text x="${W - 6}" y="${y + 16}" text-anchor="start" direction="rtl">${esc(name.length > chars ? name.slice(0, chars - 1) + "…" : name)}</text>` +
      `<rect data-i="${last.rows.indexOf(r)}" x="${W - L - w}" y="${y + 4}" width="${w}" height="${rowH - 8}" fill="#065B76" rx="3"><title>${esc(fmtc(r[key], key))}: ${esc(fmt(r[val]))}</title></rect>` +
      `<text x="${W - L - w - 6}" y="${y + 16}" text-anchor="end" direction="ltr">${esc(fmt(r[val]))}</text>`;
  }).join("");
  $("chart").innerHTML = `<p class="fine">${esc(vlabel)}${last.rows.length > 20 ? ", 20 הגבוהים" : ""}</p><svg width="${W}" height="${H}" role="img" aria-label="${esc(vlabel)}">${bars}</svg>`;
}

// ---------- the map at half screen ----------
function classes(vals, scale = "seq") {
  const ramp = RAMPS[scale] || RAMP;
  const xs = vals.filter((v) => typeof v === "number").sort((a, b) => a - b);
  if (!xs.length) return () => ramp[0];
  const q = (list, n) => Array.from({ length: n }, (_, k) => list[Math.min(list.length - 1, Math.floor(((k + 1) * list.length) / n))]);
  if (scale === "div") {
    // below 0 in the four blues, above 0 in the four reds, each side by its own quarters
    const neg = xs.filter((v) => v < 0), pos = xs.filter((v) => v > 0);
    const cn = q(neg, 4), cp = q(pos, 4);
    const side = (cuts, v) => { const k = cuts.findIndex((c) => v <= c); return k < 0 ? cuts.length - 1 : k; };
    return (v) => (typeof v !== "number" ? "#9aa5ae" : v === 0 ? "#f2eee9" : v < 0 ? ramp[side(cn, v)] : ramp[4 + side(cp, v)]);
  }
  const cut = q(xs, ramp.length);
  return (v) => (typeof v !== "number" ? "#9aa5ae" : ramp[cut.findIndex((c) => v <= c)] || ramp[ramp.length - 1]);
}
function boundsOf(coords) {
  const xs = coords.map((c) => c[0]), ys = coords.map((c) => c[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
// the map's key: what a mark is, what its colour says (low to high), and how many are drawn
// the key's title folds it (phones start folded); the body is what drawKey writes
function keyWrap(inner) {
  return `<button type="button" class="mk-fold" aria-expanded="${keyOpen}">מקרא<span aria-hidden="true">${keyOpen ? "▾" : "◂"}</span></button><div class="mk-body"${keyOpen ? "" : " hidden"}>${inner}</div>`;
}
function drawKey(feats, sh, ctx, cuts) {
  const el = $("map-key");
  if (last.styled && last.legend?.length) {          // "what is in the area": a colour per source
    const part = last.legend.some((l) => l.drawn < l.n);
    el.innerHTML = keyWrap(last.legend.map((l) => `<div class="mk-row"><i class="mk-dot" style="background:${esc(l.color)}"></i>${esc(l.label)}: ${num(l.n)}${l.drawn < l.n ? ` (במפה ${num(l.drawn)})` : ""}</div>`).join("") +
      (part ? '<div class="mk-part">במפה רק חלק מהנקודות, מפוזרות על כל האזור, כדי שהמפה תישאר קלה. המספרים בטבלה הם של כולן.</div>' : ""));
    el.hidden = false;
    return;
  }
  if (!feats.length || last.styled) { el.hidden = true; return; }
  const areas = feats.some((f) => f.geometry.type !== "Point"), pts = feats.some((f) => f.geometry.type === "Point");
  const lab = (id) => last.columns.find((c) => c.id === id)?.label;
  const vlab = lab(sh.value), slab = sh.size && sh.size !== sh.value ? lab(sh.size) : null;
  const what = (last.areas ? `כל שטח הוא ${last.areas === "רשויות מקומיות" ? "רשות מקומית" : "שורה"}${pts ? ", ויישוב בלי גבול משלו הוא עיגול" : ""}` : `${areas ? "כל שטח" : "כל נקודה"} היא שורה בטבלה`) +
    ". לחיצה מסמנת אותה בטבלה.";
  // only part of the result is drawn: say how many and how they were chosen
  const part = last.truncated ? `<div class="mk-part">במפה ובטבלה ${num(last.rows.length)} מתוך ${num(last.n)} שורות: ${
    last.pick === "spread" ? "מפוזרות על כל התוצאה" : last.pick === "top" && last.pick_by ? `הראשונות לפי ${esc(last.pick_by)}` : "הראשונות שהתקבלו"}.</div>` : "";
  let scale = "";
  if (vlab && cuts) {
    const ramp = RAMPS[sh.scale] || RAMP, ends = ENDS[sh.scale] || ENDS.seq;
    scale = `<div class="mk-t">${esc(vlab)}</div><div class="mk-ramp">${ramp.map((c) => `<i style="background:${c}"></i>`).join("")}</div>` +
      `<div class="mk-ends"><span>${ends[0]} ${esc(fmt(cuts[0]))}</span><span>${ends[1]} ${esc(fmt(cuts[1]))}</span></div>`;
  } else scale = `<div class="mk-row"><i class="mk-dot" style="background:${ONE}"></i>${esc(last.recipe.title || "התוצאה")}: ${num(last.n)}</div>`;
  const size = slab && pts ? `<div class="mk-row"><i class="mk-sz"></i>גודל העיגול: ${esc(slab)}</div>` : "";
  const grey = ctx ? `<div class="mk-row"><i class="mk-dot" style="background:${GREY}"></i>באפור: מה שלא עונה על התנאי (${num(ctx)})</div>` : "";
  el.innerHTML = keyWrap(`${scale}${size}${grey}${part}<div class="mk-w">${what}</div>`);
  el.hidden = false;
}
async function drawMap(fit) {
  if (!map || !last) return;
  await map.removeGeoJSON("sel").catch(() => {});
  $("map-all").hidden = true;
  if (!last.geo || last.recipe.show.nomap) { $("map-key").hidden = true; await map.removeGeoJSON("ana").catch(() => {}); await map.removeGeoJSON("ctx").catch(() => {}); return; }
  const sh = last.recipe.show;
  let feats, cuts = null;
  // the label: the first text column (a name), else the first column
  const name = (last.columns.find((c) => c.type !== "number") || last.columns[0] || {}).id;
  drawnR = new Map();
  if (last.styled) feats = last.geo.features;
  else {
    const vals = sh.value ? last.rows.map((r) => r[sh.value]).filter((v) => typeof v === "number") : [];
    const col = classes(vals, sh.scale);
    if (vals.length && Math.min(...vals) !== Math.max(...vals)) cuts = [Math.min(...vals), Math.max(...vals)];
    // the size is an amount (a count or a sum), never the colour's ratio or distance again
    const sizes = sh.size ? last.rows.map((r) => r[sh.size]).filter((v) => typeof v === "number" && v > 0) : [];
    const smax = Math.max(1, ...sizes);
    feats = last.geo.features.slice(0, 2000).map((f) => {
      const p = f.properties;
      const s = typeof p[sh.size] === "number" && p[sh.size] > 0 ? p[sh.size] : 0;
      const props = { _l: name != null && p[name] != null ? String(p[name]).slice(0, 40) : "", _i: p._i, _c: cuts ? col(p[sh.value]) : ONE };
      if (f.geometry.type === "Point") { props._r = sizes.length ? 4 + 14 * Math.sqrt(s / smax) : 6; drawnR.set(p._i, props._r); }
      return { type: "Feature", geometry: f.geometry, properties: props };
    });
  }
  // the grey rest (a none / any answer read against the whole), always under the result
  // the map takes up to 2 MB of layers in all: the grey rest gives way to the result (middles only, or none)
  let ctx = !last.styled && last.context ? last.context : { type: "FeatureCollection", features: [] };
  const room = 1_900_000 - JSON.stringify(feats).length - (drawn ? 20_000 : 0);
  if (JSON.stringify(ctx).length > room) {
    ctx = { type: "FeatureCollection", features: ctx.features.map((f) => {
      if (f.geometry.type === "Point") return f;
      const b = boundsOf(f.geometry.type === "Polygon" ? f.geometry.coordinates[0] : f.geometry.coordinates.flatMap((p) => p[0]));
      return { type: "Feature", geometry: { type: "Point", coordinates: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] }, properties: { _c: GREY, _r: 2.5 } };
    }) };
    if (JSON.stringify(ctx).length > room) ctx = { type: "FeatureCollection", features: [] };
  }
  await map.addGeoJSON("ctx", ctx, { opacity: 0.45, width: 0.5, color: "#6e78828c" }).catch(() => {});
  drawKey(feats, sh, ctx.features.length, cuts);
  // many marks: names only once the map is close enough for them to be read
  await map.addGeoJSON("ana", { type: "FeatureCollection", features: feats }, { label: last.styled ? "name" : "_l", labelMinzoom: feats.length > 60 ? 9.5 : 0, opacity: 0.7, width: 0.5, color: "#1e283280" });
  lastFeats = feats;
  if (fit && feats.length) await fitAll();
}
function quiet() { quietTill = Date.now() + 5000; }
async function fitAll() {
  if (!map || !lastFeats.length) return;
  const pts = lastFeats.flatMap((f) => (f.geometry.type === "Point" ? [f.geometry.coordinates] : f.geometry.type === "Polygon" ? f.geometry.coordinates[0] : f.geometry.coordinates.flatMap((p) => p[0])));
  const b = boundsOf(pts);
  if (b[0] < b[2] && b[1] < b[3]) { quiet(); await map.fitBounds(b, { padding: 40 }); }
}
// the map moved by hand while it is the area: offer to run again for what it shows now (never by itself)
function onMove() {
  if (drawing || Date.now() < quietTill || !last || fromFile) return;
  if ($("area").value === "view") $("map-rerun").hidden = false;
}
function startMap() {
  if (!window.OmapEmbed) return Promise.resolve(null);
  if (!mapP) mapP = (async () => {
    $("map-wait").hidden = false;
    const m = await window.OmapEmbed.create($("map"), { view: { lng: 35.0, lat: 31.6, zoom: 6.6 }, height: "100%", card: false, chrome: false, title: "מפת הניתוח", origin: location.origin });
    map = m;
    $("map-wait").hidden = true;
    map.on("click", (e) => {
      if (drawing) { addVertex([+e.lng.toFixed(5), +e.lat.toFixed(5)]); return; }
      const f = (e.features || []).find((x) => x.layer === "ana");
      if (f && f.properties._i != null) mark(f.properties._i, false);
    });
    map.on("move", onMove);
    if (drawn) await drawArea(drawn, true);
    await drawMap(true);
    return m;
  })().catch((e) => { mapP = null; $("map-wait").textContent = "המפה לא נטענה. רעננו את הדף כדי לנסות שוב."; throw e; });
  return mapP;
}
function mark(i, fly) {
  for (const tr of $("tbl").tBodies[0].rows) tr.classList.toggle("on", tr.dataset.i === String(i));
  const tr = $("tbl").querySelector(`tr[data-i="${i}"]`);
  if (tr && !fly) tr.scrollIntoView({ block: "nearest" });
  const f = map && last.geo ? last.geo.features.find((x) => x.properties._i === i) : null;
  if (!f) return;
  // a dark ring around the pick, so it stands out from its neighbours
  map.addGeoJSON("sel", { type: "FeatureCollection", features: [{ type: "Feature", geometry: f.geometry, properties: {} }] },
    { ring: true, color: "#111827", width: 3, radius: (drawnR.get(i) || 6) + 5 }).catch(() => {});
  if (!fly) return;
  quiet();
  if (f.geometry.type === "Point") map.flyTo({ lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], zoom: 11 });
  else {                                             // an area: fit its outline
    const ring = f.geometry.type === "Polygon" ? f.geometry.coordinates[0] : f.geometry.coordinates.flatMap((p) => p[0]);
    const b = boundsOf(ring);
    if (b[0] < b[2] && b[1] < b[3]) map.fitBounds(b, { padding: 60, maxZoom: 13 });
  }
  $("map-all").hidden = false;
}

// ---------- drawing an area on the map ----------
async function drawArea(pts, closed) {
  if (!map) return;
  const feats = pts.map((c) => ({ type: "Feature", geometry: { type: "Point", coordinates: c }, properties: { _r: 4, _c: "#111827" } }));
  if (pts.length >= 2) {
    const ring = closed && pts.length >= 3 ? [...pts, pts[0]] : pts;
    feats.push(closed && pts.length >= 3
      ? { type: "Feature", geometry: { type: "Polygon", coordinates: [ring] }, properties: {} }
      : { type: "Feature", geometry: { type: "LineString", coordinates: ring }, properties: {} });
  }
  await map.addGeoJSON("area", { type: "FeatureCollection", features: feats }, { color: "#111827", opacity: 0.06, width: 2.5 });
}
function drawHint() {
  const n = drawing.length;
  $("draw-hint").textContent = n < 3 ? `לחצו על המפה כדי להוסיף נקודות (${n} עד עכשיו, צריך לפחות 3).` : `${n} נקודות. אפשר להוסיף עוד או לסיים.`;
  $("draw-done").disabled = n < 3;
  $("draw-undo").disabled = !n;
}
function startDraw() {
  if (!$("wrap").classList.contains("map-on")) $("map-toggle").click();
  drawing = [];
  $("draw").hidden = true;
  $("draw-bar").hidden = false;
  drawHint();
  drawArea([], false);
  // on a phone the controls scroll under the map: bring the hint and its buttons into sight
  $("draw-bar").scrollIntoView({ block: "nearest", behavior: "smooth" });
}
function addVertex(c) {
  if (drawing.length >= MAX_DRAW) return;
  drawing.push(c);
  drawHint();
  drawArea(drawing, false);
}
function endDraw(keep) {
  if (keep && drawing.length >= 3) { drawn = drawing; $("area").value = "drawn"; }
  drawing = null;
  $("draw").hidden = false;
  $("draw-bar").hidden = true;
  if (drawn) drawArea(drawn, true); else map && map.removeGeoJSON("area").catch(() => {});
  if (keep) run();
}

// ---------- counting inside the viewer's own file, in the browser ----------
function ringsOf(g) {
  if (!g) return [];
  if (g.type === "Polygon") return [g.coordinates];
  if (g.type === "MultiPolygon") return g.coordinates;
  return [];
}
function inRing(x, y, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-12) + xi) c = !c;
  }
  return c;
}
// a polygon with holes: inside the outer ring and in none of the holes
const inPoly = (x, y, poly) => inRing(x, y, poly[0]) && !poly.slice(1).some((h) => inRing(x, y, h));

async function openFile() {
  const files = [...$("file").files];
  if (!files.length) return;
  status("קורא את הקובץ...", false, $("file-status"));
  try {
    const groups = groupFiles(files);
    const g = groups.find((x) => !x.err);
    if (!g) throw new Error(groups[0]?.err || "לא נמצא קובץ שאפשר לקרוא");
    const layers = await readLayers(g);
    const lay = layers.find((l) => l.fc.features.some((f) => ringsOf(f.geometry).length));
    if (!lay) throw new Error("אין בקובץ אזורים (פוליגונים). הספירה צריכה אזורים.");
    const polys = lay.fc.features.filter((f) => ringsOf(f.geometry).length);
    const keys = [...new Set(polys.flatMap((f) => Object.keys(f.properties || {})))].slice(0, 200);
    const nameKey = keys.find((k) => /name|שם|shem|title/i.test(k)) || keys[0] || "";
    $("file-name").innerHTML = `<option value="">מספר רץ</option>` + keys.map((k) => `<option value="${esc(k)}"${k === nameKey ? " selected" : ""}>${esc(k)}</option>`).join("");
    fileLayer = { name: lay.name, polys };
    $("file-opts").hidden = false;
    status(`${num(polys.length)} אזורים ב-${lay.name}. בחרו מה לספור ולחצו "ספירה".`, false, $("file-status"));
  } catch (e) {
    fileLayer = null;
    $("file-opts").hidden = true;
    status(e.message, true, $("file-status"));
  }
}
async function countFile() {
  if (!fileLayer) return;
  const src = $("file-src").value, key = $("file-name").value;
  const all = fileLayer.polys.flatMap((f) => ringsOf(f.geometry).flatMap((p) => p[0]));
  const bbox = boundsOf(all).map((v) => +v.toFixed(4));
  status("מקבל את הנקודות שבתיחום הקובץ וסופר...", false, $("file-status"));
  try {
    const pts = await post("/api/analysis/points", { source: src, bbox });
    const t0 = performance.now();
    const rows = fileLayer.polys.map((f, i) => {
      const polys = ringsOf(f.geometry);
      const bb = boundsOf(polys.flatMap((p) => p[0]));
      let n = 0, sum = 0;
      for (const [x, y, v] of pts.rows) {
        if (x < bb[0] || x > bb[2] || y < bb[1] || y > bb[3]) continue;
        if (polys.some((p) => inPoly(x, y, p))) { n++; sum += v || 0; }
      }
      const name = key ? String(f.properties?.[key] ?? "").slice(0, 80) : String(i + 1);
      return { area: name, count: n, amount: pts.amount ? sum : null };
    });
    const cols = [{ id: "area", type: "text", label: `אזור (${key || "מספר"})` }, { id: "count", type: "number", label: pts.label },
      ...(pts.amount ? [{ id: "amount", type: "number", label: pts.amount }] : [])];
    // the file's polygons, coloured by the count, unless the file is too big for the map
    const geo = { type: "FeatureCollection", features: fileLayer.polys.map((f, i) => ({ type: "Feature", geometry: f.geometry, properties: { area: rows[i].area, count: rows[i].count, _i: i } })) };
    const big = JSON.stringify(geo).length > 1.6e6;
    const result = {
      columns: cols, rows, credits: [pts.credit], n: rows.length, truncated: false, ms: Math.round(performance.now() - t0),
      geo: big ? { type: "FeatureCollection", features: fileLayer.polys.map((f, i) => {
        const b = boundsOf(ringsOf(f.geometry).flatMap((p) => p[0]));
        return { type: "Feature", geometry: { type: "Point", coordinates: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] }, properties: { area: rows[i].area, count: rows[i].count, _i: i } };
      }) } : geo,
      recipe: { title: `${pts.label} בכל אזור של ${fileLayer.name}`, show: { value: "count", size: "count", chart: "bar" } },
    };
    sortBy = null;
    fromFile = true;
    await show(result, true);
    sortBy = "count"; sortDesc = true; drawTable();
    const inside = rows.reduce((a, r) => a + r.count, 0);
    status(`נספרו ${num(inside)} ${pts.label} בתוך ${num(rows.length)} האזורים${big ? " (הקובץ גדול, במפה מוצג מרכז כל אזור)" : ""}. הקובץ לא נשלח לשרת, והתוצאה לא נשמרת בקישור.`, false, $("file-status"));
  } catch (e) {
    status(e.message, true, $("file-status"));
  }
}

// ---------- a ready analysis opened in the builder, to change it ----------
async function toBuilder() {
  const steps = last.recipe.steps;
  $("recipe").value = "custom";
  drawParams(CUSTOM);
  try { await builder.set({ steps }); } catch (e) { status(e.message, true); return; }
  $("recipe").scrollIntoView({ block: "start", behavior: "smooth" });
  run();
}

// ---------- copying the link of the analysis shown ----------
async function copyLink() {
  const b = $("copy-link");
  if (fromFile) {
    status("הספירה בתוך הקובץ לא נשמרת בקישור, כי הקובץ נשאר אצלכם. הקישור יפתח את הניתוח המוכן שבחרתם למעלה.", false, $("file-status"));
  }
  toLink();
  const url = location.origin + location.pathname + location.search;
  try {
    await navigator.clipboard.writeText(url);
    b.textContent = "הקישור הועתק";
  } catch {
    $("link-box").hidden = false;                   // no clipboard: the link in a field, selected
    $("link-field").value = url;
    $("link-field").focus();
    $("link-field").select();
  }
  setTimeout(() => { b.textContent = "העתקת קישור"; }, 2500);
}

// ---------- downloads (made in the browser from the result shown) ----------
function fileBase() {
  return String(last?.recipe?.title || "ניתוח").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 60) || "ניתוח";
}
function saveBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function downloadCsv() {
  if (!last) return;
  const cols = last.columns;
  const cell = (v) => {
    if (v == null) return "";
    let s = String(v);
    if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;   // a spreadsheet would read it as a formula
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [cols.map((c) => cell(c.label)).join(",")];
  for (const r of last.rows) lines.push(cols.map((c) => cell(r[c.id])).join(","));
  if (last.credits?.length) lines.push("", cell("מקורות: " + last.credits.join("; ")));
  saveBlob(new Blob(["\ufeff" + lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" }), fileBase() + ".csv");
}
function downloadGeo() {
  if (!last?.geo?.features?.length) return;
  const cols = last.columns, keys = new Map(), seen = new Set();
  for (const c of cols) { let k = c.label || c.id; if (seen.has(k)) k = `${k} (${c.id})`; seen.add(k); keys.set(c.id, k); }
  const features = last.geo.features.map((f) => ({
    type: "Feature", geometry: f.geometry,
    properties: Object.fromEntries(cols.map((c) => [keys.get(c.id), f.properties[c.id] ?? null])),
  }));
  const fc = { type: "FeatureCollection", name: fileBase(), credits: last.credits || [], features };
  saveBlob(new Blob([JSON.stringify(fc)], { type: "application/geo+json" }), fileBase() + ".geojson");
}

// ---------- analyses saved in this browser (localStorage topo-analyses, never sent) ----------
const SAVED = "topo-analyses", SAVED_MAX = 30;
function savedList() {
  try {
    const a = JSON.parse(localStorage.getItem(SAVED) || "[]");
    return Array.isArray(a) ? a.filter((x) => x && typeof x.name === "string" && typeof x.q === "string" && /^r=/.test(x.q)).slice(0, SAVED_MAX) : [];
  } catch { return []; }
}
function drawSaved() {
  const a = savedList();
  $("saved").hidden = !a.length;
  $("saved-list").innerHTML = a.map((s, i) =>
    `<li><a href="/analysis?${esc(s.q)}">${esc(s.name)}</a> <button type="button" class="x" data-del="${i}" aria-label="מחיקת ${esc(s.name)}">×</button></li>`).join("");
}
function saveCurrent() {
  if (!last) return;
  if (fromFile) { status("ספירה בתוך קובץ לא נשמרת, כי הקובץ נשאר אצלכם. נשמר הניתוח שבחרתם למעלה.", false, $("file-status")); }
  const f = $("save-form");
  if (!f.hidden) { f.hidden = true; return; }
  $("save-name").value = last.recipe.title || "";
  f.hidden = false;
  $("save-name").focus();
  $("save-name").select();
}
function saveNamed(e) {
  e.preventDefault();
  const name = $("save-name").value.trim().slice(0, 80);
  if (!name) { $("save-name").focus(); return; }
  $("save-form").hidden = true;
  toLink();
  const q = location.search.slice(1);
  const a = savedList().filter((s) => s.q !== q);
  a.unshift({ name, q, t: Date.now() });
  try { localStorage.setItem(SAVED, JSON.stringify(a.slice(0, SAVED_MAX))); } catch { status("הדפדפן לא מאפשר לשמור.", true); return; }
  drawSaved();
  const b = $("save");
  b.textContent = "נשמר";
  setTimeout(() => { b.textContent = "שמירה"; }, 2000);
}

// ---------- MCP connections ----------
// ---------- a question in plain words, turned into steps in the builder (server/ask.py) ----------
const ils = (x) => Number(x || 0).toLocaleString("he-IL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function drawLeft(a) {
  $("ask-left").textContent = a.left > 0 ? "" : "הגעתם לתקרת השימוש בשאלות חופשיות.";
  $("ask-go").disabled = !(a.left > 0);
}
let askHist = [];   // this page's questions, kept only here (lost on reload, never stored)
function askCard(q, r, says, layers) {
  return `<p class="ask-q">השאלה: "${esc(q)}"</p>` + (r.title ? `<h3>${esc(r.title)}</h3>` : "") + (r.explain ? `<p>${esc(r.explain)}</p>` : "") +
    (says ? `<p class="fine">מה נבנה:</p><ol class="steps-say">${says.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>` : "") +
    (layers && layers.length ? `<p class="fine">שכבות מגרסאות לעם: ${layers.map(esc).join("; ")}</p>` : "") +
    `<div class="row">${says ? '<button type="button" data-ask="edit">לשנות את השלבים</button>' : ""}<button type="button" data-ask="new">שאלה אחרת</button></div>`;
}
async function askOpen(h) {
  home(false);
  history.replaceState(null, "", "/analysis?r=custom");
  $("recipe").value = "custom";
  drawParams(CUSTOM);
  await builder.set(h.recipe);
  $("recipe-lbl").textContent = "השלבים שנבנו מהשאלה (אפשר לשנות כל שלב)";
  const known = builder.known();
  const layers = [...new Set(h.recipe.steps.map((st) => st.from).filter((f) => f && f.startsWith("over:")).map((f) => known[f]?.label || f.slice(5)))];
  const out = $("ask-out");
  out.hidden = false; out.classList.remove("err");
  $("ask-ex").hidden = true;
  out.innerHTML = askCard(h.q, h, anabuilder.sentences(h.recipe.steps, catalog.sources, known), layers);
  $("ask-hist").hidden = askHist.length < 2;
  $("ask-hist-list").innerHTML = askHist.map((x, k) => `<button type="button" class="chip${x === h ? " on" : ""}" data-h="${k}">${esc(x.title || x.q)}</button>`).join("");
  clearTimeout(runTimer);
  run();
}
async function askQ() {
  const q = $("ask-q").value.trim();
  if (q.length < 4) { $("ask-q").focus(); return; }
  const out = $("ask-out");
  out.hidden = false; out.classList.remove("err");
  out.textContent = "מתרגם את השאלה לשלבים: מחפש שכבות מתאימות, בונה שלבים ובודק שהם רצים. זה לוקח לרוב חצי דקה עד דקה וחצי.";
  $("ask-go").disabled = true;
  stopRuns();
  const card = $("recipe-card");
  card.classList.add("pending");
  status("השלבים של השאלה יופיעו כאן כשהתרגום יסתיים.");
  try {
    const { job } = await post("/api/analysis/ask", { q });
    let r = null;
    for (let k = 0; k < 120 && !r; k++) {           // up to about four minutes
      await new Promise((ok) => setTimeout(ok, 2000));
      let j;
      try { j = await api("/api/analysis/ask/job/" + encodeURIComponent(job)); }
      catch (e) { if (k < 119 && !/לא נמצאה/.test(e.message)) continue; throw e; }   // a dropped poll is retried
      if (j.error) throw new Error(j.error);
      if (j.done) r = j;
      else out.textContent = `מתרגם את השאלה לשלבים: מחפש שכבות מתאימות, בונה שלבים ובודק שהם רצים (${j.seconds} שניות).`;
    }
    if (!r) throw new Error("התרגום לוקח יותר מדי זמן. נסו שוב, אולי בניסוח קצר יותר.");
    drawLeft(r.account);
    if (!$("ask-admin").hidden) drawAdmin().catch(() => {});
    if (!r.recipe) { out.innerHTML = askCard(q, r, null); out.classList.add("err"); return; }
    const h = { q, title: r.title, explain: r.explain, recipe: r.recipe };
    askHist = [h, ...askHist.filter((x) => x.q !== q)].slice(0, 6);
    card.classList.remove("pending");
    await askOpen(h);
  } catch (e) {
    card.classList.remove("pending");
    status("");
    out.textContent = e.message; out.classList.add("err");
    api("/api/analysis/me").then((m) => drawLeft(m.ask)).catch(() => {});
  } finally {
    if (!$("ask-left").textContent.startsWith("הגעתם")) $("ask-go").disabled = false;
  }
}
async function drawAdmin() {
  const d = await api("/api/analysis/ask/admin");
  $("adm-def").textContent = ils(d.default);
  const when = (t) => (t ? new Date(t * 1000).toLocaleDateString("he-IL") : "");
  $("adm-tbl").tBodies[0].innerHTML = d.users.map((u) =>
    `<tr data-e="${esc(u.email)}" data-l="${u.custom ? u.limit : ""}"><td dir="ltr">${esc(u.email)}</td><td>${u.questions}</td><td>${ils(u.spent)}</td><td>${ils(u.limit)}${u.custom ? "" : " (ברירת מחדל)"}</td><td>${when(u.last)}</td></tr>`).join("")
    || '<tr><td colspan="5">עוד אין שימוש</td></tr>';
}
async function adminSet() {
  try {
    await post("/api/analysis/ask/admin", { email: $("adm-email").value.trim(), limit: $("adm-limit").value });
    await drawAdmin();
    $("adm-set").textContent = "נקבע";
    setTimeout(() => { $("adm-set").textContent = "קביעה"; }, 1500);
  } catch (e) { alert(e.message); }
}

// ---------- the free-question benchmark (server/ask_bench.py), admins only ----------
let benchTimer = null;
function benchDraw(d) {
  const run = d.run;
  const done = new Map((run ? run.results : []).map((r) => [r.id, r]));
  $("bench-tbl").tBodies[0].innerHTML = d.cases.map((c) => {
    const r = done.get(c.id);
    const mark = !r ? (run && !run.done ? "…" : "") : r.ok ? "✓" : "✗";
    const open = r && r.steps && r.steps.length ? `<a href="/analysis?r=custom&q=${encodeURIComponent(anabuilder.encode({ steps: r.steps }))}" target="_blank" rel="noopener">פתיחה</a>` : "";
    return `<tr class="${r ? (r.ok ? "ok" : "bad") : ""}"><td>${mark}</td><td>${esc(c.q)}</td><td>${r && r.rows != null ? num(r.rows) : ""}</td><td>${r ? esc(r.fails.join("; ")) : ""}</td><td>${r ? r.seconds : ""}</td><td>${open}</td></tr>`;
  }).join("");
  if (!run) { $("bench-status").textContent = "עוד לא הורץ מאז ההפעלה האחרונה של השרת."; return; }
  const n = run.results.length;
  $("bench-status").textContent = run.done
    ? `עברו ${run.passed} מתוך ${run.total}. עלות ${ils(run.cost)} ש"ח, ${Math.round(run.seconds / 60)} דקות.`
    : `רץ: ${n} מתוך ${run.total} (עברו ${run.passed}), ${run.seconds} שניות.`;
  $("bench-go").disabled = !run.done;
  clearTimeout(benchTimer);
  if (!run.done) benchTimer = setTimeout(() => benchLoad(run.id), 4000);
}
async function benchLoad(id) {
  try { benchDraw(await api("/api/analysis/ask/bench" + (id ? "?run=" + encodeURIComponent(id) : ""))); }
  catch (e) { $("bench-status").textContent = e.message; }
}
async function benchGo() {
  $("bench-go").disabled = true;
  try { const { run } = await post("/api/analysis/ask/bench", {}); benchLoad(run); }
  catch (e) { $("bench-status").textContent = e.message; $("bench-go").disabled = false; }
}

// ---------- the border between the analysis and the map: drag it, arrows, or a double click for half ----------
const SPLIT_KEY = "topo-ana-split";
function splitSet(pct, keep) {
  pct = Math.max(20, Math.min(80, Math.round(pct)));
  $("wrap").style.setProperty("--map-w", pct + "%");
  $("split").setAttribute("aria-valuenow", String(pct));
  if (keep) try { localStorage.setItem(SPLIT_KEY, String(pct)); } catch (e) { /* private mode */ }
}
function splitInit() {
  const bar = $("split"), wrap = $("wrap");
  bar.setAttribute("aria-valuemin", "20");
  bar.setAttribute("aria-valuemax", "80");
  let saved = 50;
  try { saved = Number(localStorage.getItem(SPLIT_KEY)) || 50; } catch (e) { /* private mode */ }
  splitSet(saved, false);
  // the map's share from the pointer: it sits on the left in RTL, on the right otherwise
  const pctAt = (x) => {
    const r = wrap.getBoundingClientRect();
    const mapLeft = $("map-pane").getBoundingClientRect().left <= $("ana").getBoundingClientRect().left;
    return (100 * (mapLeft ? x - r.left : r.right - x)) / r.width;
  };
  bar.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    bar.setPointerCapture(e.pointerId);
    document.body.classList.add("splitting");
    const move = (ev) => splitSet(pctAt(ev.clientX), false);
    const up = (ev) => {
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", up);
      bar.removeEventListener("pointercancel", up);
      document.body.classList.remove("splitting");
      splitSet(pctAt(ev.clientX), true);
    };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", up);
    bar.addEventListener("pointercancel", up);
  });
  bar.addEventListener("dblclick", () => splitSet(50, true));
  bar.addEventListener("keydown", (e) => {
    const now = Number(bar.getAttribute("aria-valuenow")) || 50;
    const mapLeft = $("map-pane").getBoundingClientRect().left <= $("ana").getBoundingClientRect().left;
    const step = e.shiftKey ? 10 : 5;
    let to = null;
    if (e.key === "ArrowLeft") to = now + (mapLeft ? -step : step);
    else if (e.key === "ArrowRight") to = now + (mapLeft ? step : -step);
    else if (e.key === "Home") to = 20;
    else if (e.key === "End") to = 80;
    else if (e.key === "Enter") to = 50;
    if (to != null) { e.preventDefault(); splitSet(to, true); }
  });
}

function drawMe(me) {
  $("me").innerHTML = `<span class="em">${esc(me.email)}</span> · <a href="${esc(me.logout)}">יציאה</a>`;
  $("mcp-url").textContent = me.mcp;
  const d = (t) => (t ? new Date(t * 1000).toLocaleDateString("he-IL") : "");
  $("grants").innerHTML = me.grants.length
    ? me.grants.map((g) => `<li>${esc(g.client)} (חובר ב-${d(g.created)}, שימוש אחרון ${d(g.used)}, ${g.calls} קריאות) <button data-g="${esc(g.id)}">ניתוק</button></li>`).join("")
    : "<li>אין עדיין חיבורים.</li>";
}

function tab(which) {
  const chart = which === "chart";
  $("tab-table").setAttribute("aria-selected", String(!chart));
  $("tab-chart").setAttribute("aria-selected", String(chart));
  $("pane-table").hidden = chart;
  $("pane-chart").hidden = !chart;
}

async function init() {
  const [me, cat] = await Promise.all([api("/api/analysis/me"), api("/api/analysis/catalog")]);
  catalog = cat;
  drawMe(me);
  if (me.ask && me.ask.on) {
    $("ask-card").hidden = false;
    drawLeft(me.ask);
    $("ask-go").onclick = askQ;
    $("ask-q").onkeydown = (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) askQ(); };
  }
  if (me.ask && me.ask.admin) {
    $("ask-admin").hidden = false;
    $("more-adm").hidden = false;
    $("adm-set").onclick = adminSet;
    $("adm-tbl").tBodies[0].onclick = (e) => {
      const tr = e.target.closest("tr[data-e]");
      if (tr) { $("adm-email").value = tr.dataset.e; $("adm-limit").value = tr.dataset.l; $("adm-limit").focus(); }
    };
    drawAdmin().catch(() => {});
    $("bench-go").onclick = benchGo;
    benchLoad();
  }
  splitInit();
  $("wait-stop").onclick = () => { stopRuns(); status("הניתוח בוטל. ההעתקה ממשיכה ברקע, כך שהרצה חוזרת תהיה מהירה יותר."); };
  const q = new URLSearchParams(location.search);
  $("recipe").innerHTML = cat.recipes.map((r) => `<option value="${r.id}">${esc(r.title)}</option>`).join("") +
    `<option value="custom">${esc(CUSTOM.title)}</option>`;
  $("to-builder").onclick = toBuilder;
  drawStart();
  if (q.get("m") === "0") { $("wrap").classList.remove("map-on"); $("map-toggle").setAttribute("aria-pressed", "false"); }

  $("recipe").onchange = () => {
    stopRuns();
    drawParams(current());
    if ($("ov-pick")) { status("חפשו שכבה ובחרו אותה מהרשימה."); $("ov-q").focus(); return; }
    run();
  };
  $("params").onchange = paramsChanged;
  $("params").oninput = (e) => { if (e.target.id === "ov-q") ovSearch(); };
  $("area").onchange = () => { $("map-rerun").hidden = true; if ($("area").value === "drawn" && !drawn) startDraw(); else run(); };
  $("run").onclick = () => { scrollAfter = true; run(); };
  $("map-rerun").onclick = () => run();
  $("map-all").onclick = () => { map && map.removeGeoJSON("sel").catch(() => {}); $("map-all").hidden = true; fitAll(); };
  $("chart").onclick = (e) => { const r = e.target.closest("[data-i]"); if (r && +r.dataset.i >= 0) mark(+r.dataset.i, true); };
  $("map-key").onclick = (e) => {
    const b = e.target.closest(".mk-fold");
    if (!b) return;
    keyOpen = !keyOpen;
    b.setAttribute("aria-expanded", String(keyOpen));
    b.lastElementChild.textContent = keyOpen ? "▾" : "◂";
    $("map-key").querySelector(".mk-body").hidden = !keyOpen;
  };
  $("link-close").onclick = () => { $("link-box").hidden = true; };
  for (const id of ["dl-csv", "dl-geo"]) $(id).addEventListener("click", () => { $("dl-menu").open = false; });
  resultPill();
  $("draw").onclick = startDraw;
  $("draw-done").onclick = () => endDraw(true);
  $("draw-cancel").onclick = () => endDraw(false);
  $("draw-undo").onclick = () => { drawing.pop(); drawHint(); drawArea(drawing, false); };
  $("map-toggle").onclick = () => {
    const on = $("wrap").classList.toggle("map-on");
    $("map-toggle").setAttribute("aria-pressed", String(on));
    mapBar();
    if (on) startMap().catch(() => {});
    toLink();
  };
  // phones: a bar right under the map (beside it when the phone is on its side) hides and shows it
  $("map-bar").onclick = () => $("map-toggle").click();
  mapBar();
  $("tab-table").onclick = () => tab("table");
  $("tab-chart").onclick = () => tab("chart");
  $("tbl").tHead.onclick = (e) => {
    const th = e.target.closest("th");
    if (!th) return;
    sortDesc = sortBy === th.dataset.c ? !sortDesc : true;
    sortBy = th.dataset.c;
    drawTable();
  };
  $("tbl").tBodies[0].onclick = (e) => { const tr = e.target.closest("tr"); if (tr) mark(+tr.dataset.i, true); };
  $("file").onchange = openFile;
  $("copy-link").onclick = copyLink;
  $("save").onclick = saveCurrent;
  $("save-form").onsubmit = saveNamed;
  $("save-cancel").onclick = () => { $("save-form").hidden = true; $("save").focus(); };
  $("save-name").onkeydown = (e) => { if (e.key === "Escape") $("save-cancel").click(); };
  $("dl-csv").onclick = downloadCsv;
  $("dl-geo").onclick = downloadGeo;
  $("saved-list").onclick = (e) => {
    const b = e.target.closest("button[data-del]");
    if (!b) return;
    const a = savedList();
    a.splice(Number(b.dataset.del), 1);
    localStorage.setItem(SAVED, JSON.stringify(a));
    drawSaved();
  };
  drawSaved();
  $("file-run").onclick = countFile;
  $("mcp-copy").onclick = () => navigator.clipboard.writeText(me.mcp).then(() => { $("mcp-copy").textContent = "הועתק"; });
  $("grants").onclick = async (e) => {
    const b = e.target.closest("button[data-g]");
    if (!b) return;
    await api(`/api/analysis/grants/${encodeURIComponent(b.dataset.g)}/delete`, { method: "POST" });
    drawMe(await api("/api/analysis/me"));
  };
  if ($("wrap").classList.contains("map-on")) startMap().catch(() => {});   // the run does not wait for it
  // links inside the page (cards, the crumb, "עוד על") open without a reload; back and forward too
  document.addEventListener("click", (e) => {
    const a = e.target.closest("a[data-go]");
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
    e.preventDefault();
    history.pushState(null, "", a.getAttribute("href"));
    openQuery();
  });
  addEventListener("popstate", () => openQuery());
  $("ask-out").onclick = (e) => {
    const b = e.target.closest("[data-ask]");
    if (!b) return;
    if (b.dataset.ask === "edit") $("recipe-card").scrollIntoView({ block: "start", behavior: "smooth" });
    else { $("ask-q").value = ""; $("ask-out").hidden = true; $("ask-ex").hidden = false; $("ask-q").focus(); $("ask-card").scrollIntoView({ block: "start", behavior: "smooth" }); }
  };
  $("ask-hist-list").onclick = (e) => { const b = e.target.closest("[data-h]"); if (b && askHist[+b.dataset.h]) askOpen(askHist[+b.dataset.h]); };
  $("ask-ex").onclick = (e) => { const b = e.target.closest("[data-ex]"); if (b) { $("ask-q").value = b.textContent; $("ask-q").focus(); } };
  await openQuery();
}

// what the address asks for: a recipe (with its parameters, area and built steps), else the start screen
async function openQuery() {
  const q = new URLSearchParams(location.search);
  const r = q.get("r");
  stopRuns();
  if (!(r === "custom" || catalog.recipes.some((x) => x.id === r))) { home(true); return; }
  home(false);
  const a = decPoly(q.get("a"));
  if (a) { drawn = a; if (map) drawArea(drawn, true).catch(() => {}); }
  $("recipe").value = r;
  $("area").value = a ? "drawn" : q.get("v") === "1" ? "view" : "";
  const given = Object.fromEntries([...q].filter(([k]) => !["r", "v", "m", "a", "q"].includes(k)));
  drawParams(current(), given);
  if (builder) {
    // a link to a built recipe: rebuild it, then run; without one, wait for a source
    const rec = anabuilder.decode(q.get("q"));
    if (!rec) { status("בחרו מקור כדי להתחיל."); return; }
    try { await builder.set(rec); } catch (e) { status(e.message, true); return; }
  }
  if ($("ov-pick")) {
    // a link to an OVER layer: read its fields first, then run; without a layer, wait for a pick
    if (!$("ov-pick").value) { status("חפשו שכבה ובחרו אותה מהרשימה."); $("ov-q").focus({ preventScroll: true }); return; }
    try { await ovFields(given); } catch (e) { status(e.message, true); return; }
  }
  run();
}

// the start screen and the work view take turns; the free question, saved analyses and the file
// count are in both
function home(on) {
  document.body.classList.toggle("home", on);
  $("start").hidden = !on;
  if (on) {
    document.title = "ניתוח נתונים | מפה לעם";
    $("result").hidden = true;
    $("status").textContent = "";
    $("ana").scrollTop = 0;
  }
  pillCheck();
}
function drawStart() {
  $("st-qs").innerHTML = QCARDS.map((c) => `<a class="qcard" href="${esc(c.href)}" data-go><b>${esc(c.q)}</b><span class="fine">${esc(c.sub)}</span></a>`).join("");
  $("st-town-chips").innerHTML = TOWN_CHIPS.map((t) => `<a class="chip" href="${esc(Q({ r: "town_profile", town: t }))}" data-go>${esc(t)}</a>`).join("");
  const byId = Object.fromEntries(catalog.recipes.map((r) => [r.id, r]));
  const kind = (r) => (r.show?.chart === "time" ? "גרף לפי שנה" : r.show?.nomap ? "טבלה וגרף" : "טבלה ומפה");
  $("st-ready").innerHTML = READY.map(([g, ids]) => {
    const cards = ids.filter((id) => byId[id]).map((id) => {
      const r = byId[id];
      const href = Q(r.area === "required" ? { r: id, v: 1 } : { r: id });
      return `<a class="rcard" href="${esc(href)}" data-go><b>${esc(r.title)}</b><span class="fine">${esc(r.about)}</span><span class="tag">${kind(r)}</span></a>`;
    }).join("");
    return cards ? `<h3>${esc(g)}</h3><div class="rcards">${cards}</div>` : "";
  }).join("");
  $("ask-ex").innerHTML = ASK_EX.map((t) => `<button type="button" class="chip" data-ex>${esc(t)}</button>`).join("");
  $("st-town-form").onsubmit = (e) => {
    e.preventDefault();
    const t = $("st-town-q").value.trim();
    if (!t) { $("st-town-q").focus(); return; }
    history.pushState(null, "", Q({ r: "town_profile", town: t }));
    openQuery();
  };
  // the town names for the box, from the public settlements file, once it is focused
  $("st-town-q").addEventListener("focus", () => {
    if ($("st-towns").childElementCount) return;
    fetch("/static/data/settlements.json").then((r) => r.json()).then((d) => {
      $("st-towns").innerHTML = d.n.filter((x) => x[4] >= 2000).map((x) => `<option value="${esc(x[0])}">`).join("");
    }).catch(() => {});
  }, { once: true });
  $("st-file").onclick = () => { $("file-card").scrollIntoView({ block: "start", behavior: "smooth" }); $("file").focus({ preventScroll: true }); };
}

// phones: a pill "לתוצאה ↓" while the result sits below what the panel shows
function pillCheck() {
  const pill = $("to-result"), res = $("result"), ana = $("ana");
  if (!pill) return;
  pill.hidden = !(narrow.matches && !res.hidden &&
    res.getBoundingClientRect().top > ana.getBoundingClientRect().bottom - 40);
}
function resultPill() {
  const pill = $("to-result"), res = $("result");
  $("ana").addEventListener("scroll", pillCheck, { passive: true });
  addEventListener("resize", pillCheck);
  narrow.addEventListener("change", pillCheck);
  new MutationObserver(pillCheck).observe(res, { attributes: true, attributeFilter: ["hidden"] });
  pill.onclick = () => { res.scrollIntoView({ block: "start", behavior: "smooth" }); pill.hidden = true; };
}

function mapBar() {
  const on = $("wrap").classList.contains("map-on");
  $("map-bar").setAttribute("aria-expanded", String(on));
  $("map-bar").querySelector(".mb-t").textContent = on ? "הסתרת המפה" : "הצגת המפה";
  $("map-bar").querySelector(".mb-ic").textContent = on ? "▲" : "▼";
}

// ---------- phones: the keyboard leaves room for the field, not for the map ----------
const phone = matchMedia("(max-width: 820px) and (pointer: coarse)");   // a touch keyboard, not a narrow window on a computer
const TYPED = /^(textarea|text|search|email|number|)$/;
let typingOff = null;
document.addEventListener("focusin", (e) => {
  const el = e.target;
  if (!phone.matches || !$("ana").contains(el) || !(el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && TYPED.test(el.getAttribute("type") || "")))) return;
  clearTimeout(typingOff);
  if (document.documentElement.classList.contains("typing")) return;
  document.documentElement.classList.add("typing");
  requestAnimationFrame(() => el.scrollIntoView({ block: "center" }));
});
document.addEventListener("focusout", () => {
  // a short wait, so moving from one field to the next does not bring the map back in between
  clearTimeout(typingOff);
  typingOff = setTimeout(() => {
    const a = document.activeElement;
    if (!a || !(a.tagName === "TEXTAREA" || a.tagName === "INPUT")) document.documentElement.classList.remove("typing");
  }, 150);
});
// a turned phone or a resized window: the chart fits its new width
let fitTimer = null;
addEventListener("resize", () => { clearTimeout(fitTimer); fitTimer = setTimeout(() => { if (last) drawChart(); }, 200); });

init().catch((e) => status(e.message, true));
