// The free recipe builder of the analysis page (stage 3, docs/analysis-workspace-research.md 9.8):
// a source, then steps added one by one (filter, group with counts and sums, join a source by a
// field, a spatial "which area is it in" on OVER layers, nearness to another source's points, ratio, sort, limit), each step's controls listing only the fields the steps before it
// leave. The result is the same recipe JSON the server's engine and the MCP take
// (server/analysis.py); no code and no SQL. Kept in the link as ?r=custom&q=<base64url JSON>.

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const FN = { count: "מספר", sum: "סכום", avg: "ממוצע", median: "חציון", min: "מינימום", max: "מקסימום", distinct: "ערכים שונים" };
const OPS = { "=": "שווה ל", "!=": "שונה מ", ">": "גדול מ", ">=": "לפחות", "<": "קטן מ", "<=": "לכל היותר", contains: "מכיל", empty: "ריק", not_empty: "לא ריק" };
const STEPS = { filter: "סינון", join_within: "שיוך לשטח", near: "קרבה", group: "קיבוץ וספירה", join: "חיבור למקור אחר", ratio: "יחס", sort: "מיון", limit: "הגבלת שורות" };
const ABOUT = {
  filter: "משאירים רק שורות שעונות על תנאי. כמה תנאים: כמה שלבי סינון.",
  group: "שורה אחת לכל ערך של השדה (או צירוף של שני שדות), עם ספירה, סכום, ממוצע ועוד.",
  join: "מוסיפים לכל שורה שדות ממקור אחר לפי שדה משותף, למשל אוכלוסייה לפי שם יישוב.",
  join_within: "לכל שורה, השטח משכבה אחרת (שכונה, אזור סטטיסטי, רשות) שהיא נמצאת בו, עם שדות ממנו. רץ בגרסאות לעם, לשכבות משם בלבד, לפני הקיבוץ.",
  near: "לכל שורה, מה יש בקרבתה ממקור אחר: כמה בטווח, המרחק לקרוב ביותר, או רק שורות שאין (או יש) לידן. למשל מסגרות לקשישים בלי מרפאה עד 500 מ'.",
  ratio: "חלוקה של שדה מספרי בשדה אחר, למשל מקומות לכל 1,000 תושבים.",
  sort: "סדר השורות לפי שדה.",
  limit: "רק השורות הראשונות.",
};
const MAX_STEPS = 18;
const NEAR_MODES = { count: "כמה יש בטווח", nearest: "מרחק לקרוב ביותר", none: "רק שורות שאין לידן", any: "רק שורות שיש לידן" };
const NEAR_D = [50, 100, 250, 500, 1000, 2000, 5000, 10000];
const NEAR_FAR = [1000, 2000, 5000, 10000, 20000, 50000];   // nearest: how far to look
const short = (l) => String(l || "").replace(/\s*\(.*$/, "").slice(0, 34);
const metres = (d) => (d >= 1000 ? `${(d / 1000).toLocaleString("he-IL")} ק"מ` : `${d} מ'`);

// ---------- a recipe in plain sentences (the steps box, the free question's answer) ----------
const DIRS = { desc: "מהגדול לקטן", asc: "מהקטן לגדול" };
const OPS_SAY = { ...OPS, in: "אחד מ", not_in: "אף אחד מ" };
// "שווה לילדים", "גדול מ-10", "לפחות 10": the Hebrew prefix words join the value
const opSay = (op, v) => { const o = OPS_SAY[op] || op, t = valSay(v); return /ל$/.test(o) ? o + t : / מ$/.test(o) ? o + (/^[\d-]/.test(t) ? "-" : "") + t : `${o} ${t}`; };
const valSay = (v) => (Array.isArray(v) ? v.slice(0, 6).join(", ") + (v.length > 6 ? "..." : "") : String(v ?? ""));
/** steps -> one Hebrew sentence each. sources: the catalog's; extra: {"over:<t>": {label, fields}} known to the page. */
export function sentences(steps, sources, extra = {}) {
  const srcs = Object.fromEntries((sources || []).map((s) => [s.id, s]));
  const info = (sid) => srcs[sid] || extra[sid] || null;
  const sl = (sid) => short(info(sid)?.label || (String(sid).startsWith("over:") ? "שכבה מגרסאות לעם" : sid));
  let labels = new Map();
  const add = (sid, pre = "") => { for (const f of info(sid)?.fields || []) if (!labels.has(pre + f.id)) labels.set(pre + f.id, f.label); };
  const L = (f) => labels.get(f) || f;
  const other = (sid, f) => (info(sid)?.fields || []).find((x) => x.id === f)?.label || f;
  return (steps || []).map((st) => {
    switch (st.op) {
      case "source": add(st.from); return `מתחילים מ${info(st.from)?.label || sl(st.from)}`;
      case "within": return st.bbox ? "רק מה שבתוך האזור שמוצג במפה" : "רק מה שבתוך האזור שצויר";
      case "filter": return "רק שורות שבהן " + (st.where || []).map(([f, op, v]) =>
        op === "empty" || op === "not_empty" ? `${L(f)} ${OPS[op]}` : `${L(f)} ${opSay(op, v)}`).join(" וגם ");
      case "group": {
        const by = (st.by || []).map(L), aggs = (st.agg || []).map((a) => a.label || (a.fn === "count" ? "מספר" : `${FN[a.fn] || a.fn} ${L(a.field)}`));
        labels = new Map((st.by || []).map((f, k) => [f, by[k]]));
        for (const a of st.agg || []) labels.set(a.as, a.label || a.as);
        return `שורה אחת לכל ${by.join(" ו")}, עם ${aggs.join(", ")}`;
      }
      case "join": {
        const take = (st.fields || []).map((f) => other(st.from, f));
        add(st.from); add(st.from, "j_");
        return `מוסיפים ${take.length ? take.join(", ") : "את כל השדות"} מ${sl(st.from)}, לפי ${L(st.on?.[0])}`;
      }
      case "join_within": add(st.from); return `משייכים כל שורה לשטח שהיא בתוכו, מ${sl(st.from)}`;
      case "near": {
        const w = st.where?.[0]?.[0] ? ` (רק ${other(st.from, st.where[0][0])} ${opSay(st.where[0][1] || "=", st.where[0][2])})` : "";
        if (st.as) labels.set(st.as, st.label || st.as);
        const d = metres(st.within || 0);
        if (st.mode === "nearest") return `המרחק ל${sl(st.from)}${w} הקרוב ביותר, עד ${d}`;
        if (st.mode === "none") return `רק שורות שאין לידן ${sl(st.from)}${w} עד ${d}`;
        if (st.mode === "any") return `רק שורות שיש לידן ${sl(st.from)}${w} עד ${d}`;
        return `כמה ${sl(st.from)}${w} יש עד ${d} מכל שורה`;
      }
      case "ratio": { const t = st.label || `${L(st.num)} חלקי ${L(st.den)}`; labels.set(st.as, t); return `מחשבים ${t}`; }
      case "sort": return `מסדרים לפי ${L(st.by)}, ${DIRS[st.dir === "asc" ? "asc" : "desc"]}`;
      case "limit": return `משאירים רק ${Number(st.n).toLocaleString("he-IL")} שורות`;
      case "select": return `מציגים ${(st.fields || []).slice(0, 6).map(L).join(", ")}${(st.fields || []).length > 6 ? " ועוד" : ""}`;
      default: return st.op;
    }
  });
}

export function encode(rec) {
  const bytes = new TextEncoder().encode(JSON.stringify(rec.show ? { steps: rec.steps, show: rec.show } : { steps: rec.steps }));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function decode(q) {
  try {
    const s = String(q || "").replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(s + "===".slice((s.length + 3) % 4));
    const rec = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    return rec && Array.isArray(rec.steps) && rec.steps[0]?.op === "source" ? rec : null;
  } catch { return null; }
}

/**
 * The builder inside `root`. opts: { sources (catalog sources), api (path -> json), onChange (the
 * recipe changed: run it), status (text, bad) }.
 */
export function create(root, opts) {
  const builtIn = Object.fromEntries(opts.sources.map((s) => [s.id, s]));
  let src = null;          // { id, label, fields: [{id, type, label}] }
  let steps = [];          // the steps after the source
  let ovTimer = null, jqTimer = null;
  let hint = null;         // how to show the result, from a free question or a link ({value, size, scale}); gone once a step changes
  let cnt = null;           // rows left after the source and after each step, from the last run (null at OVER's engine)
  const changed = () => { hint = null; cnt = null; opts.onChange(); };
  const cntSay = (n) => `<span class="b-cnt">${n === 1 ? "שורה אחת" : `${Number(n).toLocaleString("he-IL")} שורות`}</span>`;
  const other = {};        // "over:<t>" -> { label, fields } of layers a spatial step reads

  const fieldsOf = (sid) => (builtIn[sid] ? builtIn[sid].fields : other[sid] ? other[sid].fields : src && src.id === sid ? src.fields : []);
  async function loadOther(sid) {
    if (other[sid]) return other[sid];
    const d = await opts.api("/api/analysis/over/fields?t=" + encodeURIComponent(sid.slice(5)));
    if (d.loading) throw new Error(d.detail || "השכבה נטענת. נסו שוב בעוד רגע.");
    return (other[sid] = { label: d.label, fields: d.fields, geometry: d.geometry || "" });
  }
  // a spatial step still waiting for its layer ends the recipe there, so nothing runs half set
  const complete = (st) => st.op !== "join_within" || (st.from && st.fields && st.fields.length);
  const fmap = (list) => new Map(list.map((f) => [f.id, { type: f.type, label: f.label }]));

  // the fields each step sees: what the source has, changed by the steps before it
  function fieldsAt(i) {
    let m = fmap(src ? src.fields : []);
    for (const st of steps.slice(0, i)) {
      if (st.op === "group") {
        const n = new Map();
        for (const b of st.by || []) if (m.has(b)) n.set(b, m.get(b));
        for (const a of st.agg || []) n.set(a.as, { type: "number", label: a.label || a.as });
        m = n;
      } else if (st.op === "join" || st.op === "join_within") {
        const other = fmap(fieldsOf(st.from));
        const take = st.fields && st.fields.length ? st.fields : [...other.keys()].filter((f) => f !== st.on?.[1]);
        const pre = take.some((f) => m.has(f)) ? "j_" : "";
        for (const f of take) if (other.has(f)) m.set(pre + f, other.get(f));
      } else if (st.op === "near") {
        const o = fmap(fieldsOf(st.from));
        if (st.mode === "count" || st.mode === "nearest") m.set(st.as, { type: "number", label: st.label || st.as });
        if (st.mode === "count" && st.sum) m.set(st.as + "_sum", { type: "number", label: `${o.get(st.sum)?.label || st.sum} בטווח` });
        if (st.mode === "nearest" && st.take) m.set(st.as + "_v", { type: o.get(st.take)?.type || "text", label: `${o.get(st.take)?.label || st.take} (הקרוב)` });
      } else if (st.op === "ratio") {
        m.set(st.as, { type: "number", label: st.label || st.as });
      } else if (st.op === "select") {
        m = new Map([...m].filter(([k]) => (st.fields || []).includes(k)));
      }
    }
    return m;
  }
  const opts_ = (m, cur, pred = () => true, empty = "") =>
    (empty ? `<option value="">${esc(empty)}</option>` : "") +
    [...m].filter(([, f]) => pred(f)).map(([k, f]) => `<option value="${esc(k)}"${k === cur ? " selected" : ""}>${esc(f.label)}${f.type === "number" ? " (מספר)" : ""}</option>`).join("");
  const isNum = (f) => f.type === "number";
  const firstOf = (m, pred) => { for (const [k, f] of m) if (pred(f)) return k; return ""; };
  const uniq = (base, m) => { let n = base, k = 2; while (m.has(n)) n = `${base}_${k++}`; return n.slice(0, 40); };

  function aggLabel(a, m) {
    if (a.fn === "count") return "מספר";
    return `${FN[a.fn]} ${m.get(a.field)?.label || a.field}`.slice(0, 60);
  }
  function ratioLabel(st, m) {
    const n = m.get(st.num)?.label || st.num, d = m.get(st.den)?.label || st.den;
    return (st.per > 1 ? `${n} לכל ${Number(st.per).toLocaleString("he-IL")} ${d}` : `${n} ביחס ל${d}`).slice(0, 60);
  }

  const srcLabel = (sid) => builtIn[sid]?.label || other[sid]?.label || (src && src.id === sid ? src.label : sid);
  function nearLabel(st) {
    const l = short(srcLabel(st.from));
    return (st.mode === "nearest" ? `מרחק ל${l} הקרוב (מ')` : `${l}: מספר עד ${metres(st.within)}`).slice(0, 60);
  }
  function nearFix(st, m) {
    // as and label follow the mode; filters keep none
    if (st.mode === "count" || st.mode === "nearest") {
      const base = st.mode === "nearest" ? "near_m" : "near_n";
      if (!st.as || !st.as.startsWith(base)) st.as = uniq(base, m);
      st.label = nearLabel(st);
    } else { delete st.as; delete st.label; }
    if (st.mode !== "count") delete st.sum;
    if (st.mode !== "nearest") delete st.take;
    if (st.mode === "nearest" && !NEAR_FAR.includes(st.within)) st.within = 5000;
    if (st.mode !== "nearest" && st.within > 10000) st.within = 10000;
    if (!st.where || !st.where.length || !st.where[0][0]) delete st.where;
  }

  function newStep(op) {
    const m = fieldsAt(steps.length);
    const text = firstOf(m, (f) => f.type !== "number") || firstOf(m, () => true);
    const number = firstOf(m, isNum);
    if (op === "filter") return { op, where: [[text, "=", ""]] };
    if (op === "group") {
      // right after "which area is it in", group by that area
      const jw = [...steps].reverse().find((st) => st.op === "join_within" && st.fields?.length);
      const area = jw && [...m.keys()].find((k) => k === jw.fields[0] || k === "j_" + jw.fields[0]);
      return { op, by: [area || text], agg: [{ fn: "count", as: uniq("count", new Map()), label: "מספר" }] };
    }
    if (op === "join") {
      const town = [...m].find(([, f]) => /יישוב|ישוב|עיר|רשות/.test(f.label))?.[0] || text;
      return { op, from: "settlements", on: [town, "town"], fields: ["population"] };
    }
    if (op === "join_within") return { op, from: "", fields: [], inside_only: true };
    if (op === "near") {
      const from = ["schools", "welfare", "settlements"].find((x) => builtIn[x] && (!src || x !== src.id)) || opts.sources[0].id;
      const st = { op, from, mode: "count", within: 500 };
      nearFix(st, m);
      return st;
    }
    if (op === "ratio") {
      const nums = [...m].filter(([, f]) => isNum(f)).map(([k]) => k);
      const st = { op, num: nums[0] || "", den: nums[1] || nums[0] || "", per: 1000, as: uniq("ratio", m) };
      st.label = ratioLabel(st, m);
      return st;
    }
    if (op === "sort") {
      const nums = [...m].filter(([, f]) => isNum(f)).map(([k]) => k);
      return { op, by: nums[nums.length - 1] || text, dir: "desc" };
    }
    return { op: "limit", n: 50 };
  }

  // ---------- drawing ----------
  function draw() {
    const srcOpts = opts.sources.map((s) => `<option value="${esc(s.id)}"${src && src.id === s.id ? " selected" : ""}>${esc(s.label)}</option>`).join("");
    const isOver = src && src.id.startsWith("over:");
    root.innerHTML = `
      <div class="b-src">
        <label>מקור<select id="b-src"><option value="">בחרו מקור</option>${srcOpts}<option value="over"${isOver ? " selected" : ""}>שכבה מגרסאות לעם...</option></select></label>
        <span id="b-ov" ${isOver || root.dataset.ov ? "" : "hidden"}>
          <label>חיפוש שכבה<input type="search" id="b-ov-q" placeholder="למשל: מקלטים, גני ילדים" autocomplete="off"></label>
          <label class="wide">שכבה<select id="b-ov-pick">${isOver ? `<option value="${esc(src.id.slice(5))}" selected>${esc(src.label)}</option>` : '<option value="">הקלידו מילה לחיפוש</option>'}</select></label>
        </span>
      </div>${cnt && cnt[0] != null ? `<p class="fine b-src-n">במקור${cnt.area ? ", בתוך האזור" : ""}: ${cntSay(cnt[0])}</p>` : ""}
      <ol class="b-steps">${steps.map((st, i) => stepHtml(st, i)).join("")}</ol>
      <div class="b-add" ${src ? "" : "hidden"}>
        <span class="fine">הוספת שלב:</span>
        ${Object.entries(STEPS).filter(([op]) => op !== "join_within" || isOver).map(([op, l]) => `<button type="button" data-add="${op}" title="${esc(ABOUT[op])}">${esc(l)}</button>`).join("")}
      </div>`;
    if (!src) return;
  }
  function stepHtml(st, i) {
    const m = fieldsAt(i);
    let body = "";
    if (st.op === "filter") {
      const [f, op, v] = st.where?.[0] || ["", "=", ""];
      body = `<select data-p="f">${opts_(m, f)}</select>
        <select data-p="o">${Object.entries(OPS).map(([k, l]) => `<option value="${k}"${k === op ? " selected" : ""}>${l}</option>`).join("")}</select>
        ${op === "empty" || op === "not_empty" ? "" : `<input data-p="v" value="${esc(v ?? "")}" placeholder="ערך" size="14">`}`;
    } else if (st.op === "group") {
      const by = st.by || [];
      body = `<span>לפי</span><select data-p="b0">${opts_(m, by[0] || "")}</select>
        <select data-p="b1">${opts_(m, by[1] || "", () => true, "(ועוד שדה: לא)")}</select>
        <span class="b-aggs">${(st.agg || []).map((a, j) => `<span class="b-agg">
          <select data-p="fn" data-j="${j}">${Object.entries(FN).map(([k, l]) => `<option value="${k}"${k === a.fn ? " selected" : ""}>${l}</option>`).join("")}</select>
          ${a.fn === "count" ? "" : `<select data-p="af" data-j="${j}">${opts_(m, a.field || "", a.fn === "distinct" ? () => true : isNum)}</select>`}
          ${st.agg.length > 1 ? `<button type="button" class="x" data-p="adel" data-j="${j}" aria-label="הסרת החישוב">×</button>` : ""}</span>`).join("")}
          <button type="button" data-p="aadd">+ חישוב</button></span>`;
    } else if (st.op === "join") {
      const other = fmap(fieldsOf(st.from));
      body = `<span>מ</span><select data-p="from">${opts.sources.map((s) => `<option value="${esc(s.id)}"${s.id === st.from ? " selected" : ""}>${esc(s.label)}</option>`).join("")}</select>
        <span>לפי</span><select data-p="l">${opts_(m, st.on?.[0] || "")}</select><span>=</span><select data-p="r">${opts_(other, st.on?.[1] || "")}</select>
        <span>מוסיפים</span><select data-p="take">${opts_(other, (st.fields || [])[0] || "", (f) => true, "את כל השדות")}</select>`;
    } else if (st.op === "join_within") {
      const o = fmap(fieldsOf(st.from)), f = st.fields || [];
      body = `<label class="fine">שכבת שטחים<input type="search" data-p="jq" placeholder="למשל: שכונות, אזורים סטטיסטיים" size="22" autocomplete="off"></label>
        <select data-p="jfrom" class="wide">${st.from ? `<option value="${esc(st.from)}" selected>${esc(other[st.from]?.label || st.from)}</option>` : '<option value="">חפשו שכבת שטחים</option>'}</select>
        ${st.from ? `<span>מוסיפים</span><select data-p="jf0">${opts_(o, f[0] || "")}</select><select data-p="jf1">${opts_(o, f[1] || "", () => true, "(ועוד שדה: לא)")}</select>
        <label class="fine"><input type="checkbox" data-p="jin"${st.inside_only ? " checked" : ""}> רק מה שבתוך שטח</label>` : ""}`;
    } else if (st.op === "near") {
      const o = fmap(fieldsOf(st.from)), w = st.where?.[0] || ["", "=", ""];
      const isOv = st.from.startsWith("over:");
      const srcOpts = opts.sources.map((s) => `<option value="${esc(s.id)}"${s.id === st.from ? " selected" : ""}>${esc(s.label)}</option>`).join("")
        + (isOv ? `<option value="${esc(st.from)}" selected>${esc(srcLabel(st.from))}</option>` : "")
        + `<option value="over">שכבה מגרסאות לעם...</option>`;
      body = `<select data-p="nmode">${Object.entries(NEAR_MODES).map(([k, l]) => `<option value="${k}"${k === st.mode ? " selected" : ""}>${l}</option>`).join("")}</select>
        <span>מתוך</span><select data-p="nfrom" class="wide">${srcOpts}</select>
        <span class="n-ov" ${isOv || st._ov ? "" : "hidden"}><input type="search" data-p="nq" placeholder="חיפוש שכבה: מרפאות, מקלטים" size="20" autocomplete="off"></span>
        <span>${st.mode === "nearest" ? "עד" : "בטווח"}</span><select data-p="nd">${(st.mode === "nearest" ? NEAR_FAR : NEAR_D).map((d) => `<option value="${d}"${d === st.within ? " selected" : ""}>${metres(d)}</option>`).join("")}</select>
        <span class="fine">מתוכם רק לפי</span><select data-p="nwf">${opts_(o, w[0], (f) => f.type !== "number", "(כולם)")}</select>
        ${w[0] ? `<span>=</span><input data-p="nwv" value="${esc(w[2] ?? "")}" placeholder="ערך" size="12">` : ""}
        ${st.mode === "count" ? `<span class="fine">וסכום של</span><select data-p="nsum">${opts_(o, st.sum || "", isNum, "(בלי)")}</select>` : ""}
        ${st.mode === "nearest" ? `<span class="fine">ושם הקרוב</span><select data-p="ntake">${opts_(o, st.take || "", () => true, "(בלי)")}</select>` : ""}`;
    } else if (st.op === "ratio") {
      body = `<select data-p="num">${opts_(m, st.num, isNum)}</select><span>חלקי</span><select data-p="den">${opts_(m, st.den, isNum)}</select>
        <span>כפול</span><select data-p="per">${[1, 100, 1000, 10000, 100000].map((p) => `<option value="${p}"${p === Number(st.per) ? " selected" : ""}>${p.toLocaleString("he-IL")}</option>`).join("")}</select>`;
    } else if (st.op === "sort") {
      body = `<select data-p="by">${opts_(m, st.by)}</select><select data-p="dir"><option value="desc"${st.dir !== "asc" ? " selected" : ""}>מהגדול לקטן</option><option value="asc"${st.dir === "asc" ? " selected" : ""}>מהקטן לגדול</option></select>`;
    } else if (st.op === "limit") {
      body = `<input type="number" data-p="n" min="1" max="2000" value="${esc(st.n)}">`;
    } else {
      body = `<code dir="ltr">${esc(JSON.stringify(st))}</code>`;
    }
    const after = cnt && cnt[i + 1] != null ? `<span class="fine b-after">אחרי השלב: ${cntSay(cnt[i + 1])}</span>` : "";
    return `<li class="b-step" data-i="${i}"><b>${esc(STEPS[st.op] || st.op)}</b> ${body}
      <button type="button" class="x" data-p="del" aria-label="הסרת השלב">×</button>${after}</li>`;
  }

  // ---------- editing ----------
  function edit(i, p, el) {
    const st = steps[i], m = fieldsAt(i), v = el.value;
    const j = Number(el.dataset.j);
    if (st.op === "filter") {
      const w = st.where[0];
      if (p === "f") w[0] = v;
      if (p === "o") { w[1] = v; if (v === "empty" || v === "not_empty") w.length = 2; else if (w.length < 3) w[2] = ""; }
      if (p === "v") w[2] = m.get(w[0])?.type === "number" && v.trim() !== "" && !Number.isNaN(Number(v)) ? Number(v) : v;
    } else if (st.op === "group") {
      if (p === "b0") st.by[0] = v;
      if (p === "b1") st.by = v ? [st.by[0], v] : [st.by[0]];
      if (p === "fn" || p === "af") {
        const a = st.agg[j];
        if (p === "fn") { a.fn = v; if (v !== "count" && !a.field) a.field = firstOf(m, v === "distinct" ? () => true : isNum); if (v === "count") delete a.field; }
        else a.field = v;
        const others = new Map(st.agg.filter((_, k) => k !== j).map((x) => [x.as, 1]));
        a.as = uniq(a.fn === "count" ? "count" : `${a.fn}_${a.field}`.toLowerCase().replace(/[^a-z0-9_]/g, "_"), others);
        a.label = aggLabel(a, m);
      }
      if (p === "aadd") {
        const f = firstOf(m, isNum);
        const a = f ? { fn: "sum", field: f } : { fn: "distinct", field: firstOf(m, () => true) };
        a.as = uniq(`${a.fn}_${a.field}`.toLowerCase().replace(/[^a-z0-9_]/g, "_"), new Map(st.agg.map((x) => [x.as, 1])));
        a.label = aggLabel(a, m);
        st.agg.push(a);
      }
      if (p === "adel") st.agg.splice(j, 1);
    } else if (st.op === "join") {
      if (p === "from") { st.from = v; const o = fieldsOf(v); st.on = [st.on[0], (o.find((f) => /יישוב|ישוב/.test(f.label)) || o[0] || {}).id]; st.fields = []; }
      if (p === "l") st.on[0] = v;
      if (p === "r") st.on[1] = v;
      if (p === "take") st.fields = v ? [v] : [];
      if (!st.fields.length) delete st.fields;
    } else if (st.op === "join_within") {
      if (p === "jf0") st.fields = [v, ...(st.fields || []).slice(1)].filter(Boolean);
      if (p === "jf1") st.fields = [st.fields[0], v].filter(Boolean);
      if (p === "jin") { if (el.checked) st.inside_only = true; else delete st.inside_only; }
    } else if (st.op === "near") {
      if (p === "nmode") st.mode = v;
      if (p === "nd") st.within = Number(v);
      if (p === "nwf") st.where = v ? [[v, "=", ""]] : [];
      if (p === "nwv" && st.where?.[0]) st.where[0][2] = v;
      if (p === "nsum") { if (v) st.sum = v; else delete st.sum; }
      if (p === "ntake") { if (v) st.take = v; else delete st.take; }
      nearFix(st, new Map([...m].filter(([k]) => k !== st.as)));
    } else if (st.op === "ratio") {
      if (p === "num") st.num = v;
      if (p === "den") st.den = v;
      if (p === "per") st.per = Number(v);
      st.label = ratioLabel(st, m);
    } else if (st.op === "sort") {
      if (p === "by") st.by = v;
      if (p === "dir") st.dir = v;
    } else if (st.op === "limit") {
      st.n = Math.max(1, Math.min(2000, Math.round(Number(v)) || 50));
    }
  }

  async function pickSource(id) {
    steps = [];
    if (!id) { src = null; draw(); return; }
    if (id.startsWith("over:")) {
      const t = id.slice(5);
      opts.status("קורא את השכבה...");
      for (let k = 0; k < 80; k++) {
        const d = await opts.api("/api/analysis/over/fields?t=" + encodeURIComponent(t));
        if (!d.loading) { src = { id, label: d.label, fields: d.fields, credit: d.credit }; opts.status(""); break; }
        opts.status(d.detail);
        await new Promise((r) => setTimeout(r, 3000));
      }
      if (!src || src.id !== id) throw new Error("השכבה עדיין נטענת. נסו שוב בעוד כמה דקות.");
    } else {
      src = builtIn[id] ? { id, label: builtIn[id].label, fields: builtIn[id].fields } : null;
    }
    draw();
  }

  function ovSearch() {
    clearTimeout(ovTimer);
    const q = root.querySelector("#b-ov-q").value.trim();
    if (q.length < 2) return;
    ovTimer = setTimeout(async () => {
      try {
        const r = await opts.api("/api/analysis/over/search?q=" + encodeURIComponent(q));
        root.querySelector("#b-ov-pick").innerHTML = r.layers.length
          ? `<option value="">בחרו שכבה (${r.layers.length})</option>` + r.layers.map((l) =>
            `<option value="${esc(l.id)}"${l.too_big ? " disabled" : ""}>${esc(l.title)} (${esc(l.credit || "")}, ${(l.n || 0).toLocaleString("he-IL")} שורות${l.too_big ? ", גדולה מדי" : ""})</option>`).join("")
          : '<option value="">לא נמצאו שכבות</option>';
      } catch (e) { opts.status(e.message, true); }
    }, 300);
  }

  // the spatial step's own layer search: polygon layers only
  function jqSearch(input) {
    clearTimeout(jqTimer);
    const q = input.value.trim(), sel = input.closest(".b-step").querySelector('[data-p="jfrom"]');
    if (q.length < 2) return;
    jqTimer = setTimeout(async () => {
      try {
        const r = await opts.api("/api/analysis/over/search?q=" + encodeURIComponent(q));
        sel.innerHTML = r.layers.length
          ? `<option value="">בחרו שכבת שטחים (${r.layers.length})</option>` + r.layers.map((l) =>
            `<option value="over:${esc(l.id)}">${esc(l.title)} (${esc(l.credit || "")}, ${(l.n || 0).toLocaleString("he-IL")})</option>`).join("")
          : '<option value="">לא נמצאו שכבות</option>';
      } catch (e) { opts.status(e.message, true); }
    }, 300);
  }

  // the nearness step's own layer search: any OVER layer with points
  function nqSearch(input) {
    clearTimeout(jqTimer);
    const q = input.value.trim(), sel = input.closest(".b-step").querySelector('[data-p="nfrom"]');
    if (q.length < 2) return;
    jqTimer = setTimeout(async () => {
      try {
        const r = await opts.api("/api/analysis/over/search?q=" + encodeURIComponent(q));
        const keep = [...sel.options].filter((o) => !o.value.startsWith("over:") || o.selected).map((o) => o.outerHTML).join("");
        sel.innerHTML = keep + r.layers.filter((l) => !l.too_big).map((l) =>
          `<option value="over:${esc(l.id)}">${esc(l.title)} (${(l.n || 0).toLocaleString("he-IL")})</option>`).join("");
        opts.status(r.layers.length ? `נמצאו ${r.layers.length} שכבות: בחרו מהרשימה "מתוך"` : "לא נמצאו שכבות");
      } catch (e) { opts.status(e.message, true); }
    }, 300);
  }

  root.addEventListener("input", (e) => {
    if (e.target.id === "b-ov-q") ovSearch();
    else if (e.target.dataset.p === "jq") jqSearch(e.target);
    else if (e.target.dataset.p === "nq") nqSearch(e.target);
  });
  root.addEventListener("change", async (e) => {
    const el = e.target;
    try {
      if (el.id === "b-ov-q" || el.dataset.p === "jq" || el.dataset.p === "nq") return;
      if (el.dataset.p === "nfrom") {
        const i = Number(el.closest(".b-step").dataset.i), st = steps[i];
        if (el.value === "over") { st._ov = 1; draw(); root.querySelector(`.b-step[data-i="${i}"] [data-p="nq"]`)?.focus(); return; }
        if (el.value.startsWith("over:")) {
          opts.status("קורא את שדות השכבה...");
          const o = await loadOther(el.value);
          // the other layer's lines and areas count by their middle; the rows' own areas (an OVER
          // area layer as the source) are measured from their edge (server/analysis.py _area_dist)
          if (o.geometry && /POLYGON|LINE/i.test(o.geometry)) opts.status(`"${o.label}" היא שכבה של ${/LINE/i.test(o.geometry) ? "קווים" : "שטחים"}: כל ${/LINE/i.test(o.geometry) ? "קו" : "שטח"} שלה נספר לפי המרכז שלו. כשהשורות שלכם הן שטחים, המרחק נמדד מהשפה שלהן, ונקודה בתוך שטח רחוקה ממנו 0 מ'.`);
          else opts.status("");
        }
        delete st._ov;
        st.from = el.value;
        delete st.where; delete st.sum; delete st.take;
        nearFix(st, new Map([...fieldsAt(i)].filter(([k]) => k !== st.as)));
        draw();
        changed();
        return;
      }
      if (el.dataset.p === "jfrom") {
        const st = steps[Number(el.closest(".b-step").dataset.i)];
        if (!el.value) return;
        opts.status("קורא את שדות השכבה...");
        const o = await loadOther(el.value);
        if (o.geometry && !/POLYGON/i.test(o.geometry)) { opts.status(`"${o.label}" היא שכבה של ${/POINT/i.test(o.geometry) ? "נקודות" : "קווים"}, לא של שטחים. בחרו שכבת שטחים (שכונות, אזורים, רשויות).`, true); return; }
        opts.status("");
        st.from = el.value;
        const name = o.fields.find((f) => f.type !== "number" && /שם|שכונ|אזור|יישוב|ישוב|רשות/.test(f.label)) || o.fields.find((f) => f.type !== "number") || o.fields[0];
        st.fields = name ? [name.id] : [];
        draw();
        changed();
        return;
      }
      if (el.id === "b-src") {
        if (el.value === "over") { root.dataset.ov = "1"; src = null; steps = []; draw(); root.querySelector("#b-src").value = "over"; root.querySelector("#b-ov-q").focus(); return; }
        delete root.dataset.ov;
        await pickSource(el.value);
      } else if (el.id === "b-ov-pick") {
        if (!el.value) return;
        await pickSource("over:" + el.value);
      } else {
        const li = el.closest(".b-step");
        if (!li || !el.dataset.p) return;
        edit(Number(li.dataset.i), el.dataset.p, el);
        draw();
      }
      if (src) changed();
    } catch (err) { opts.status(err.message, true); }
  });
  root.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.add) {
      if (steps.length >= MAX_STEPS) { opts.status(`עד ${MAX_STEPS} שלבים`, true); return; }
      steps.push(newStep(b.dataset.add));
    } else if (b.dataset.p === "del") {
      steps.splice(Number(b.closest(".b-step").dataset.i), 1);
    } else if (b.dataset.p === "aadd" || b.dataset.p === "adel") {
      edit(Number(b.closest(".b-step").dataset.i), b.dataset.p, b);
    } else return;
    draw();
    changed();
  });

  return {
    ready: () => !!src,
    recipe: () => {
      const k = steps.findIndex((st) => !complete(st));
      const out = (k < 0 ? steps : steps.slice(0, k)).map(({ _ov, ...st }) => {
        if (st.op === "near" && st.where && (st.where[0][2] ?? "") === "") delete st.where;   // no value typed yet
        return st;
      });
      return hint ? { steps: [{ op: "source", from: src.id }, ...out], show: hint } : { steps: [{ op: "source", from: src.id }, ...out] };
    },
    // what the result should show: the last number a step added, sized by a count
    show() {
      let value = null, size = null;
      for (const st of steps) {
        if (st.op === "group") for (const a of st.agg || []) { value = a.as; if (a.fn === "count") size = a.as; }
        if (st.op === "ratio") value = st.as;
        if (st.op === "near" && st.as) { value = st.as; if (st.mode === "count") size = st.as; }
      }
      return { value, size: size || value, chart: "bar" };
    },
    title: () => (src ? `ניתוח משלכם: ${src.label}` : "ניתוח משלכם"),
    // rows after each step of the last run (counts of the engine; with an area, its "within" step
    // stands in for the source), drawn under the steps
    counts(c, area) {
      cnt = Array.isArray(c) ? (area ? [c[1], ...c.slice(2)] : c.slice()) : null;
      if (cnt) cnt.area = !!area;
      // patched in place, so a field being edited keeps its focus
      for (const el of root.querySelectorAll(".b-after, .b-src-n")) el.remove();
      if (!cnt) return;
      if (cnt[0] != null) root.querySelector(".b-src")?.insertAdjacentHTML("afterend", `<p class="fine b-src-n">במקור${cnt.area ? ", בתוך האזור" : ""}: ${cntSay(cnt[0])}</p>`);
      root.querySelectorAll(".b-step").forEach((li) => {
        const n = cnt[Number(li.dataset.i) + 1];
        if (n != null) li.insertAdjacentHTML("beforeend", `<span class="fine b-after">אחרי השלב: ${cntSay(n)}</span>`);
      });
    },
    // the OVER layers this builder knows, for sentences()
    known: () => ({ ...other, ...(src && src.id.startsWith("over:") ? { [src.id]: src } : {}) }),
    async set(rec) {
      const s0 = rec.steps[0];
      await pickSource(s0.from);
      steps = rec.steps.slice(1).filter((s) => s && s.op !== "within" && s.op !== "source").map((s) => JSON.parse(JSON.stringify(s)));
      for (const st of steps) if ((st.op === "join_within" || st.op === "near") && st.from?.startsWith("over:")) await loadOther(st.from).catch(() => {});
      hint = rec.show && typeof rec.show === "object" ? rec.show : null;
      draw();
    },
    draw,
  };
}
