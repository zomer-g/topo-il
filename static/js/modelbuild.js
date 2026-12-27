// Guy's screen (/admin/models): from the building file's PDF to a model on the map (server/modelgen.py).
// The PDF is opened here, in the browser, and never leaves it. Only the frames drawn on it are sent, as the
// pictures shown under it, with whatever was blacked out burned in. The answer is laid on the building's outline
// from the base map, shown as a draft in the real map (a frame), and moved by hand when it does not fit.
import { decodePolygons } from "./mvt.js";

const PT_M = 72 / 2.54, LONG = 2400, VIEW = 1600, M_LAT = 110900;      // points per metre at 1:100; pixels of a crop; of the sheet on screen
let pdfjs = null;
async function lib() {
  if (!pdfjs) {
    pdfjs = await import("/static/vendor/pdfjs/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "/static/vendor/pdfjs/pdf.worker.min.mjs";
  }
  return pdfjs;
}

// ---- the ground: the building's outline from the base map and the lowest ground under it ----
const img = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
const px = ([lng, lat], N) => [((lng + 180) / 360) * N, ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * N];
const inRing = ([x, y], g) => { let s = false; for (let i = 0, j = g.length - 1; i < g.length; j = i++) if ((g[i][1] > y) !== (g[j][1] > y) && x < ((g[j][0] - g[i][0]) * (y - g[i][1])) / (g[j][1] - g[i][1]) + g[i][0]) s = !s; return s; };
async function outline(at) {
  const n = 2 ** 14, N = 4096 * n, p = px(at, N), [x, y] = p.map((v) => Math.floor(v / 4096));
  const url = (await (await fetch("https://tiles.openfreemap.org/planet")).json()).tiles[0];
  const r = await fetch(url.replace("{z}", 14).replace("{x}", x).replace("{y}", y));
  if (!r.ok) throw new Error();
  const k = 111320 * Math.cos((at[1] * Math.PI) / 180);
  const hits = decodePolygons(await r.arrayBuffer(), ["building"], 14, x, y).flatMap((f) => f.polys).filter((g) => inRing(p, g[0]));
  if (!hits.length) return null;
  return hits[0][0].slice(0, -1).map(([X, Y]) => [((X / N) * 360 - 180 - at[0]) * k, ((Math.atan(Math.sinh(Math.PI * (1 - (2 * Y) / N))) * 180) / Math.PI - at[1]) * M_LAT].map((v) => +v.toFixed(2)));
}
async function ground(at, foot) {
  const { dem_url } = await (await fetch("/api/meta")).json(), N = 512 * 2 ** 13, k = 111320 * Math.cos((at[1] * Math.PI) / 180), T = new Map();
  let low = Infinity;
  for (const [x, y] of [[0, 0], ...(foot || [])]) {
    const [X, Y] = px([at[0] + x / k, at[1] + y / M_LAT], N), t = [Math.floor(X / 512), Math.floor(Y / 512)], key = t.join("/");
    if (!T.has(key)) {
      const i = await img(dem_url.replace("{z}", 13).replace("{x}", t[0]).replace("{y}", t[1])), c = document.createElement("canvas");
      c.width = c.height = 512;
      const g = c.getContext("2d", { willReadFrequently: true });
      g.drawImage(i, 0, 0);
      T.set(key, g);
    }
    const [r, g, b] = T.get(key).getImageData(Math.floor(X) % 512, Math.floor(Y) % 512, 1, 1).data;
    low = Math.min(low, r * 256 + g + b / 256 - 32768);
  }
  return Math.round(low * 10) / 10;
}

export async function open(box, r, ui) {
  const { el, btn, call } = ui, w = await call(`/api/admin/models/${r.id}/work`), money = await call("/api/admin/model-budget");
  if (!w || !money) { box.textContent = "לא נטען. נסו שוב."; return; }
  const say = el("p", { className: "m", role: "status" }), out = el("div"), files = el("div"), far = el("div");
  box.replaceChildren(el("p", { className: "m", textContent: (money.on || w.job.on) && !money.spent ? "סכום ההוצאות לא נטען מגרסאות לעם." : money.on || w.job.on ? `הוצאות מודל השפה: החודש $${money.spent.month.toFixed(2)} מתוך $${money.cap.month}, היום $${money.spent.day.toFixed(2)} מתוך $${money.cap.day}.` : "אין מפתח למודל השפה בשרת." }), out, far, files, say, btn("סגירה", "q", () => (box.hidden = true)));
  if (w.st === "running") wait(); else state(w);
  if (w.job.on) robot(w.job); else if (money.on) picker();      // with the worker, only through it: the plan file is kept with the model

  function state(s) {
    if (s.err) say.textContent = s.err;
    if (s.st === "ready") draft(s);
  }
  async function wait() {
    for (;;) {
      const s = await call(`/api/admin/models/${r.id}/work`);
      if (!box.isConnected) return;
      if (s && s.st !== "running") { say.textContent = s.usd ? `עלות הקריאה: $${s.usd.toFixed(2)}.` : ""; state(s); return; }
      say.textContent = `מודל השפה קורא את השרטוט${s ? `, ${s.secs} שניות` : ""}. זה לוקח בדרך כלל פחות מדקה.`;
      await new Promise((ok) => setTimeout(ok, 2500));
    }
  }

  // ---- the worker (GOVSCRAPER, through the queue in OVER, server/modeljobs.py): it reads the drawing from the archive, Guy marks what may leave, it builds ----
  function robot(j) {
    const again = async () => { const s = await call(`/api/admin/models/${r.id}/work`); if (!box.isConnected || !s) return; if (s.job.st === "none" && s.st === "ready") { far.replaceChildren(); say.textContent = s.usd ? `עלות: $${s.usd.toFixed(2)}.` : ""; draft(s); } else robot(s.job); };
    const act = async (what, body) => { say.textContent = ""; if (await call(`/api/admin/models/${r.id}/${what}`, body)) await again(); };
    const p = (t) => el("p", { className: "m", textContent: t }), quiet = j.seen === null || j.seen > 600;
    const end = () => btn("ביטול העבודה של ה-worker", "q", () => act("worker-stop", {}));
    if (j.st === "wait" || j.st === "busy") {
      far.replaceChildren(p(j.st === "wait" ? `ממתין ל-worker, תיק ${j.tik}.${quiet ? " ה-worker לא פנה לגרסאות לעם ב-10 הדקות האחרונות. בדקו שהוא רץ." : ""}` : `ה-worker ${j.say}${j.note ? ": " + j.note : ""}...`), end());
      setTimeout(() => { if (box.isConnected && !box.hidden) again(); }, 5000);
      return;
    }
    if (j.st === "mark") { marks(j, act, end); return; }
    const tik = el("input", { value: j.tik || r.tik || "", placeholder: (r.city || "jerusalem") === "jerusalem" ? "2016/0223.00" : "", dir: "ltr", ariaLabel: "מספר תיק הבניין", style: "font:inherit;padding:7px 9px;border:1px solid var(--line);border-radius:9px;width:150px" });
    far.replaceChildren(...(j.err ? [el("p", { className: "err", textContent: j.err })] : []), p("ה-worker לוקח את התוכנית של תיק הבניין מארכיון העירייה, או מהתיקייה שלו אם כבר הורדה. אחר כך מסמנים כאן מה מותר לשלוח למודל השפה, והוא שומר את התוכנית בגרסאות לעם ובונה את המודל."),
      el("div", { className: "bar" }, el("label", {}, "תיק בניין ", tik), btn("שליחה ל-worker", "p", async (e) => {
        e.target.disabled = true;
        say.textContent = "קורא את מתאר הבניין והקרקע...";
        let foot, low;
        try { foot = await outline(r.at); low = await ground(r.at, foot); } catch { say.textContent = "מתאר הבניין או מודל הקרקע לא נטענו. נסו שוב."; e.target.disabled = false; return; }
        await act("worker", { tik: tik.value.trim(), foot, ground: low });
        e.target.disabled = false;
      })), ...(j.st === "failed" && j.doc ? [btn("חזרה לסימון הגיליון", "", () => marks(j, act, end))] : []));
  }
  async function marks(j, act, end) {
    const d = await call(`/api/admin/models/${r.id}/sheets`);
    if (!d) return;
    const M = {}, go = btn("שליחת החלקים המסומנים", "p", () => { go.disabled = true; act("marks", { marks: M, scale: +scale.value }).then(sync); });
    const scale = el("select", { ariaLabel: "קנה המידה של התוכניות" }, ...[100, 50, 200].map((v) => el("option", { value: v, textContent: "קנה מידה 1:" + v })));
    const sync = () => { const n = Object.values(M).flat().length; go.disabled = !n; go.textContent = n === 1 ? "שליחת החלק המסומן" : n ? `שליחת ${n} חלקים מסומנים` : "שליחת החלקים המסומנים"; };
    const pics = d.sheets.map((s) => {
      const im = el("img", { src: "data:image/jpeg;base64," + s.jpg, alt: `גיליון ${s.key}, ${Math.round(s.cm[0])} על ${Math.round(s.cm[1])} ס"מ`, draggable: false, style: "display:block;max-width:none" }), hold = el("div", {}, im);
      hold.onpointerdown = (e) => {
        if (e.button || e.target.tagName === "BUTTON") return;
        e.preventDefault();
        const at = (q) => { const R = im.getBoundingClientRect(); return [Math.min(1, Math.max(0, (q.clientX - R.left) / R.width)), Math.min(1, Math.max(0, (q.clientY - R.top) / R.height))]; }, [x, y] = at(e), box_ = el("i"), pane = hold.parentElement;
        let b = [x, y, x, y], last = e;
        hold.append(box_); hold.setPointerCapture(e.pointerId);
        const move = hold.onpointermove = (q) => { last = q; const [u, v] = at(q); b = [Math.min(x, u), Math.min(y, v), Math.max(x, u), Math.max(y, v)]; Object.assign(box_.style, { left: b[0] * 100 + "%", top: b[1] * 100 + "%", width: (b[2] - b[0]) * 100 + "%", height: (b[3] - b[1]) * 100 + "%" }); };
        const roll = setInterval(() => {                 // a frame wider than the window: the sheet rolls under the pointer
          const P = pane.getBoundingClientRect(), dx = last.clientX > P.right - 24 ? 14 : last.clientX < P.left + 24 ? -14 : 0;
          if (dx) { pane.scrollLeft += dx; move(last); }
        }, 30);
        hold.onpointerup = hold.onpointercancel = (q) => {
          clearInterval(roll);
          hold.onpointermove = hold.onpointerup = hold.onpointercancel = null;
          if (q.type === "pointercancel" || b[2] - b[0] < .01 || b[3] - b[1] < .01) { box_.remove(); return; }
          (M[s.key] ||= []).push(b);
          box_.append(el("button", { type: "button", textContent: "×", ariaLabel: "הסרת הסימון", style: "position:absolute;top:2px;right:2px;min-height:28px;padding:0 9px", onclick: () => { M[s.key].splice(M[s.key].indexOf(b), 1); if (!M[s.key].length) delete M[s.key]; box_.remove(); sync(); } }));
          sync();
        };
      };
      const pane = el("div", { className: "sheet draw" }, hold), go_ = (d) => pane.scrollBy({ left: d * pane.clientWidth * .8, behavior: "smooth" });
      return el("div", { style: "margin-bottom:10px" }, pane, el("div", { className: "bar" }, btn("ימינה בגיליון", "q", () => go_(1)), btn("שמאלה בגיליון", "q", () => go_(-1))));
    });
    far.replaceChildren(el("p", { className: "m", textContent: `${j.doc?.[0]?.name || "התוכנית"}${j.doc?.[0]?.date ? ", " + j.doc[0].date : ""}. סמנו במסגרות את תוכניות הקומות והחתכים, גם כמה מסגרות וכמה גיליונות. רק מה שבתוך המסגרות נשלח למודל השפה. השאירו בחוץ את הטופס, הטבלאות עם שמות, החותמות והחתימות. התצוגה מטושטשת בכוונה.` }), ...pics, el("div", { className: "bar" }, scale, go, end()));
    sync();
  }

  // ---- the drawing ----
  function picker() {
    const file = el("input", { type: "file", accept: "application/pdf,.pdf", ariaLabel: "קובץ PDF של התוכנית" });
    const sheet = el("div", { className: "sheet", hidden: true }), tools = el("div", { className: "bar", hidden: true }), thumbs = el("div", { className: "crops" }), crops = [];
    const pages = el("select", { ariaLabel: "עמוד" }), scale = el("select", { ariaLabel: "קנה המידה של התוכניות" }, ...[100, 50, 200].map((v) => el("option", { value: v, textContent: "קנה מידה 1:" + v })));
    let doc = null, page = null, mode = "crop", zoom = 1, marks = [];
    const bCrop = btn("סימון תוכנית", "on", () => pick("crop")), bBlack = btn("השחרה", "", () => pick("black"));
    const pick = (m) => { mode = mode === m ? "" : m; for (const [b, k] of [[bCrop, "crop"], [bBlack, "black"]]) { b.className = mode === k ? "on" : ""; b.ariaPressed = mode === k; } sheet.classList.toggle("draw", !!mode); };
    const go = btn("בניית המודל", "p", send);
    go.disabled = true;
    pages.onchange = () => draw(+pages.value);
    tools.append(pages, scale, bCrop, bBlack, btn("הגדלה", "", () => { zoom = Math.min(6, zoom * 1.5); size(); }), btn("הקטנה", "", () => { zoom = Math.max(.25, zoom / 1.5); size(); }));
    files.replaceChildren(el("p", { className: "m", textContent: "פותחים את קובץ ה-PDF של התוכנית, ומסמנים מסגרת סביב כל תוכנית קומה, וגם סביב חתך אחד עם מפלסים. הקובץ נשאר במחשב שלך, ורק מה שבמסגרות נשלח למודל השפה: בלי טופס, שמות, חתימות וחותמות. קובצי DWFX עדיין לא נתמכים כאן." }), file, tools, sheet, thumbs, go);
    mode = ""; pick("crop");

    file.onchange = async () => {
      if (!file.files[0]) return;
      say.textContent = "פותח את הקובץ...";
      try {
        const L = await lib();
        if (doc) doc.loadingTask.destroy();
        doc = await L.getDocument({ data: await file.files[0].arrayBuffer(), wasmUrl: "/static/vendor/pdfjs/", isEvalSupported: false }).promise;
        pages.replaceChildren(...Array.from({ length: Math.min(doc.numPages, 60) }, (_, i) => el("option", { value: i + 1, textContent: `עמוד ${i + 1} מתוך ${doc.numPages}` })));
        crops.length = 0; list();
        await draw(1);
        tools.hidden = sheet.hidden = false;
        say.textContent = "";
      } catch (e) { say.textContent = e && e.name === "PasswordException" ? "הקובץ מוגן בסיסמה." : "הקובץ לא נפתח. צריך קובץ PDF."; }
    };
    let cv = null, hold = null, base = 1;
    async function draw(n) {
      page = await doc.getPage(n);
      const v = page.getViewport({ scale: 1 });
      base = Math.min(7000 / Math.max(v.width, v.height), Math.max(VIEW / Math.max(v.width, v.height), 650 / Math.min(v.width, v.height)));      // long rolls are common
      cv = el("canvas");
      hold = el("div", {}, cv);
      marks = [];
      const q = page.getViewport({ scale: base * 2 });
      cv.width = q.width; cv.height = q.height;
      await page.render({ canvas: cv, viewport: q }).promise;
      sheet.replaceChildren(hold);
      zoom = 1; size();
      hold.onpointerdown = down;
    }
    function size() {
      cv.style.width = (cv.width / 2) * zoom + "px";
      for (const m of marks) lay(m);
    }
    const lay = (m) => Object.assign(m.box.style, { left: m.x0 * base * zoom + "px", top: m.y0 * base * zoom + "px", width: (m.x1 - m.x0) * base * zoom + "px", height: (m.y1 - m.y0) * base * zoom + "px" });
    function down(e) {
      if (!mode || e.button) return;
      e.preventDefault();
      const R = hold.getBoundingClientRect(), f = base * zoom, v = page.getViewport({ scale: 1 });
      const at = (q) => [Math.min(v.width, Math.max(0, (q.clientX - R.left) / f)), Math.min(v.height, Math.max(0, (q.clientY - R.top) / f))];
      const [x, y] = at(e), m = { black: mode === "black", x0: x, y0: y, x1: x, y1: y, box: el("i", { className: mode === "black" ? "k" : "" }) };
      hold.append(m.box);
      hold.setPointerCapture(e.pointerId);
      hold.onpointermove = (q) => { const [a, b] = at(q); Object.assign(m, { x0: Math.min(x, a), x1: Math.max(x, a), y0: Math.min(y, b), y1: Math.max(y, b) }); lay(m); };
      hold.onpointerup = hold.onpointercancel = async (q) => {
        hold.onpointermove = hold.onpointerup = hold.onpointercancel = null;
        if (q.type === "pointercancel" || (m.x1 - m.x0) * f < 12 || (m.y1 - m.y0) * f < 12) { m.box.remove(); return; }
        marks.push(m);
        if (m.black) for (const c of crops.filter((k) => k.page === page)) await cut(c); else { if (crops.length >= 14) { say.textContent = "אפשר לסמן עד 14 חיתוכים."; m.box.remove(); marks.pop(); return; } const c = { m, page, marks }; crops.push(c); await cut(c); }
        list();
      };
    }
    // the picture itself, drawn again from the PDF at full size, with the black boxes burned in
    async function cut(c) {
      const { m } = c, s = LONG / Math.max(m.x1 - m.x0, m.y1 - m.y0), k = el("canvas");
      k.width = Math.max(1, Math.round((m.x1 - m.x0) * s)); k.height = Math.max(1, Math.round((m.y1 - m.y0) * s));
      await c.page.render({ canvas: k, viewport: c.page.getViewport({ scale: s, offsetX: -m.x0 * s, offsetY: -m.y0 * s }) }).promise;
      const g = k.getContext("2d");
      g.fillStyle = "#000";
      for (const b of c.marks) if (b.black) g.fillRect((b.x0 - m.x0) * s, (b.y0 - m.y0) * s, (b.x1 - b.x0) * s, (b.y1 - b.y0) * s);
      for (let q = .9; ; q -= .15) { c.jpg = k.toDataURL("image/jpeg", q).split(",")[1]; if (c.jpg.length < 3.2e6 || q < .4) break; }
    }
    function list() {
      go.disabled = !crops.length;
      go.textContent = crops.length ? `בניית המודל מ-${crops.length} חיתוכים` : "בניית המודל";
      thumbs.replaceChildren(...crops.map((c, i) => {
        const src = "data:image/jpeg;base64," + c.jpg, big = () => { const d = el("dialog", { onclick: () => d.close(), onclose: () => d.remove() }, el("img", { src, alt: "" })); document.body.append(d); d.showModal(); };
        return el("figure", {}, el("img", { src, alt: `חיתוך ${i + 1}, לחיצה מגדילה`, onclick: big }), btn("הסרה", "q", () => { crops.splice(i, 1); c.m.box.remove(); c.marks.splice(c.marks.indexOf(c.m), 1); list(); }));
      }));
    }
    async function send() {
      go.disabled = true;
      say.textContent = "קורא את מתאר הבניין והקרקע...";
      let foot = null, low;
      try { foot = await outline(r.at); low = await ground(r.at, foot); } catch { say.textContent = "מתאר הבניין או מודל הקרקע לא נטענו, ולכן לא נשלח דבר. נסו שוב."; go.disabled = false; return; }
      const s = +scale.value, a = await call(`/api/admin/models/${r.id}/build`, { scale: s, foot, ground: low,
        crops: crops.map((c) => ({ m: [(c.m.x1 - c.m.x0) / PT_M * (s / 100), (c.m.y1 - c.m.y0) / PT_M * (s / 100)], jpg: c.jpg })) });
      if (a) { out.replaceChildren(); await wait(); } else say.textContent = "";
      go.disabled = !crops.length;
    }
  }

  // ---- the draft on the map ----
  function draft(s) {
    const A = { ...s.adj }, f = ui.frame(`/?bm=on:1;d:r${r.id}&b=streets#map=17.9/${r.at[1]}/${r.at[0]}/0/50`);
    let t = 0;
    const val = {}, put = (k, d) => { A[k] = Math.round((A[k] + d) * 10) / 10; if (k === "rot") A.rot = ((A.rot + 540) % 360) - 180; val[k].textContent = A[k]; clearTimeout(t); t = setTimeout(sendAdj, 250); };
    let last = Promise.resolve();
    const sendAdj = () => (last = last.then(async () => { const a = await call(`/api/admin/models/${r.id}/adjust`, A); if (a && f.contentWindow) f.contentWindow.postMessage({ bmDraft: a.model }, location.origin); return !!a; }));
    const row = (name, k, less, more, d) => [el("span", { textContent: name }), btn(less, "", () => put(k, -d)), btn(more, "", () => put(k, d)), (val[k] = el("bdi", { textContent: A[k] }))];
    const tik = el("input", { value: s.tik || "", placeholder: (r.city || "jerusalem") === "jerusalem" ? "2016/0223.00" : "", dir: "ltr", ariaLabel: "מספר תיק הבניין", style: "font:inherit;padding:7px 9px;border:1px solid var(--line);border-radius:9px;width:150px" });
    const notes = [s.iou === null ? "הבניין לא נמצא במפת הרקע, ולכן צריך למקם את המודל ידנית." : s.iou < .7 ? "המודל לא מתאים היטב למתאר הבניין במפה. כדאי להזיז או לסובב." : "", s.twice ? "אי אפשר לדעת מהצורה לאיזה כיוון הבניין פונה. אם הכיוון הפוך, מסובבים ב-90 או 180 מעלות." : "", ...(s.notes || [])].filter(Boolean);
    out.replaceChildren(el("h3", { textContent: "הטיוטה במפה" }), ...notes.map((n) => el("p", { className: "m", textContent: n })),
      ...(s.problems || []).length ? [el("details", {}, el("summary", { textContent: "מה מודל השפה לא הצליח לקרוא" }), ...s.problems.map((n) => el("p", { className: "m", textContent: n })))] : [],
      el("div", { className: "nums" }, ...row("מזרחה, מ'", "dx", "−", "+", .5), ...row("צפונה, מ'", "dy", "−", "+", .5), ...row("סיבוב, מעלות", "rot", "−", "+", 1), ...row("גובה, מ'", "dz", "−", "+", .5)),
      el("div", { className: "bar" }, btn("סיבוב ב-90 מעלות", "", () => put("rot", 90))),
      el("div", { className: "bar" }, el("label", {}, "תיק בניין ", tik), btn("הצגה באתר", "p", async (e) => {
        e.target.disabled = true;
        clearTimeout(t);
        if (await sendAdj() && await call(`/api/admin/models/${r.id}/publish`, { tik: tik.value.trim() })) { say.textContent = "המודל במפה."; await ui.reload(); } else e.target.disabled = false;
      })));
  }
}
