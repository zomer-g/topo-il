// "הטמעה באתר": the iframe code for the current view (/embed, CLAUDE.md "Embedding").
// Opened from the share notice ("קוד להטמעה באתר") and from the header menu. The code
// follows the view as it is when the dialog opens; the note lists what an embed leaves
// out (embedrules.js), since another site may not show every source.
import { $, toastOk } from "./util.js";
import { trim } from "./embedrules.js";
import * as state from "./state.js";
import { embedDropped } from "./plugins.js";

const SIZES = { s: [600, 400], m: [800, 500], w: ["100%", 500] };
let size = "m", src = "", dlg = null;

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

function build() {
  dlg = document.createElement("dialog");
  dlg.id = "emb-dlg";
  dlg.setAttribute("aria-labelledby", "emb-h");
  dlg.innerHTML = `<form method="dialog" class="emb">
    <button class="x" id="emb-x" value="close" aria-label="סגירה" title="סגירה"></button>
    <h2 id="emb-h">הטמעת המפה באתר</h2>
    <p class="fine">מעתיקים את הקוד ומדביקים אותו בדף באתר שלכם. המפה תיפתח בדיוק בתצוגה הזאת.</p>
    <div class="seg" id="emb-size" role="group" aria-label="גודל">
      <button type="button" data-s="s">קטן</button><button type="button" data-s="m">בינוני</button>
      <button type="button" data-s="w">ברוחב הדף</button><button type="button" data-s="c">גודל אחר</button>
    </div>
    <div id="emb-custom" class="emb-custom" hidden>
      <label>רוחב <input id="emb-w" type="text" inputmode="numeric" value="800" dir="ltr"></label>
      <label>גובה <input id="emb-hgt" type="text" inputmode="numeric" value="500" dir="ltr"></label>
      <span class="fine">בפיקסלים, או רוחב באחוזים (למשל 100%)</span>
    </div>
    <label class="emb-tap">תפריט לקורא: <select id="emb-ui">
      <option value="">כל הכלים, מפות הרקע והשכבות</option>
      <option value="base.layers">מפות רקע ושכבות בלבד</option>
      <option value="0">בלי תפריט, רק מה שבחרתם</option>
    </select></label>
    <label class="emb-tap"><input type="checkbox" id="emb-tap"> המפה נטענת רק בלחיצה (תמונת תבליט עד אז; מתאים לדף ארוך או לכמה מפות בדף)</label>
    <textarea id="emb-code" dir="ltr" readonly rows="5" aria-label="קוד ההטמעה"></textarea>
    <p id="emb-note" class="fine emb-note" hidden></p>
    <div class="emb-acts">
      <button type="button" class="btn" id="emb-copy">העתקת הקוד</button>
      <a class="btn ghost" id="emb-preview" target="_blank" rel="noopener">תצוגה מקדימה ↗</a>
    </div>
    <p class="fine">באתרים שתומכים ב-oEmbed אפשר גם להדביק את <a id="emb-link" target="_blank" rel="noopener">הקישור למפה</a> עצמו. בוורדפרס עדיף הקוד, בבלוק "HTML מותאם אישית".</p>
    <p class="fine">המפה המוטמעת מציגה רק מקורות שמותר להציג באתרים אחרים, בלי Google Analytics. אין להסתיר את שורת הקרדיטים. <a href="/about#embed" target="_blank" rel="noopener">תנאי ההטמעה</a></p>
  </form>`;
  document.body.appendChild(dlg);
  $("emb-size").onclick = (e) => {
    const b = e.target.closest("button[data-s]");
    if (!b) return;
    size = b.dataset.s;
    render();
  };
  $("emb-w").oninput = $("emb-hgt").oninput = $("emb-tap").onchange = $("emb-ui").onchange = render;
  $("emb-code").onfocus = () => $("emb-code").select();
  $("emb-copy").onclick = async () => {
    try { await navigator.clipboard.writeText($("emb-code").value); toastOk("קוד ההטמעה הועתק"); }
    catch { $("emb-code").focus(); $("emb-code").select(); }
  };
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });   // a click on the backdrop
}

// "100%", "800" or "800px" -> the attribute value, or null when it makes no sense
function dim(v, max) {
  const s = String(v).trim().replace(/px$/i, "");
  if (/^\d{1,3}%$/.test(s) && +s.slice(0, -1) > 0 && +s.slice(0, -1) <= 100) return s;
  if (/^\d{2,4}$/.test(s) && +s >= 200 && +s <= max) return s;
  return null;
}

function render() {
  for (const b of $("emb-size").children) b.classList.toggle("on", b.dataset.s === size);
  $("emb-custom").hidden = size !== "c";
  let [w, h] = SIZES[size] || [dim($("emb-w").value, 4000), dim($("emb-hgt").value, 3000)];
  if (size === "c") {
    $("emb-w").classList.toggle("bad", !w);
    $("emb-hgt").classList.toggle("bad", !h || /%$/.test(h));
    if (!w) w = 800;
    if (!h || /%$/.test(h)) h = 500;
  }
  // extra keys before the "#map=" camera
  const add = (u, kv) => u.replace(/^([^#]*?)(\?[^#]*)?(#.*)?$/, (_, a, q, h) => a + (q ? q + "&" : "?") + kv + (h || ""));
  let url = src;
  if ($("emb-ui").value) url = add(url, "ui=" + $("emb-ui").value);
  if ($("emb-tap").checked) url = add(url, "tap=1");
  $("emb-preview").href = url;
  const style = "border:0" + (w === "100%" || /%$/.test(w) ? "" : ";max-width:100%");
  $("emb-code").value = `<iframe src="${esc(url)}" width="${w}" height="${h}" style="${style}" loading="lazy" allow="fullscreen" referrerpolicy="strict-origin-when-cross-origin" title="מפה לעם: מפה טופוגרפית של ישראל"></iframe>`;
}

export function open() {
  if (!dlg) build();
  // the view right now, as /embed will show it
  const u = new URL(state.url());
  const t = trim(u.search);
  const pl = /(?:^|;)on:([^;]*)/.exec(u.searchParams.get("pl") || "");
  if (pl) t.dropped.push(...embedDropped(pl[1].split(".")).map((n) => `התוסף "${n}"`));
  src = u.origin + "/embed" + (t.qs ? "?" + t.qs : "") + u.hash;
  $("emb-link").href = u.href;
  const n = $("emb-note");
  n.hidden = !t.dropped.length;
  n.textContent = t.dropped.length
    ? "במפה המוטמעת לא יוצגו: " + t.dropped.join(", ") + (t.base ? ". המפה תוצג על הרקע הטופוגרפי." : ".")
    : "";
  render();
  dlg.showModal();
  $("emb-copy").focus();
}

export function init() {
  document.addEventListener("topo:embed-open", open);
  const m = $("menu-embed");
  if (m) m.onclick = (e) => { e.preventDefault(); $("menu").hidden = true; $("btn-help").setAttribute("aria-expanded", "false"); open(); };
}
