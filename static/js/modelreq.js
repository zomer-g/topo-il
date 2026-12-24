// Asking for a model of a building in Jerusalem (server/modelreq.py): a button in the point card, a short
// form in its place, and "my requests" in the layer's settings. Open to all, the browser's own cookie says
// whose request it is. With MODELREQ_SIGNIN on the server, sending needs a sign-in (401), which leaves the page: /models/request?at= brings the person back to the same building with the form open (?mr=1).
// Nothing is sent before the person presses send. Never in an embed.
import { $, geojson, toastOk, notify } from "./util.js";
import * as bldmodels from "./bldmodels.js";

const API = "/api/models/requests", KINDS = [["public", "מבנה ציבור"], ["flats", "בניין מגורים"], ["house", "בית פרטי"], ["other", "אחר"]];
const back = /[?&]mr=1(&|$)/.test(location.search);     // read before state.js rewrites the address
let map, ll = null, want = back, raise = () => {};

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const day = (t) => new Date(t * 1000).toLocaleDateString("he-IL");
async function call(url, body) {
  let r;
  try {
    r = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  } catch { return { code: 0, error: "אין חיבור לשרת. נסו שוב." }; }
  const j = await r.json().catch(() => ({}));
  return r.ok ? j : { ...j, code: r.status, error: j.error || "משהו השתבש. נסו שוב." };
}

export function init(m, opts) {
  map = m;
  raise = opts.raise;
  $("mr-open").onclick = openForm;
  $("mr-mine-btn").onclick = () => { const b = $("mr-mine"); if (b.hidden) mine(b); else b.hidden = true; };
  if (/(?:^|;\s*)omap_mradm=1/.test(document.cookie)) $("menu-models").hidden = false;
}

/** Is the point inside the city? The boundary (GovMap 125) is read on the first click near Jerusalem; the server checks the same file. */
let city = null;
async function inCity(p) {
  if (p.lng < 35.08 || p.lng > 35.28 || p.lat < 31.7 || p.lat > 31.89) return false;
  city ||= fetch("/static/data/jerusalem-boundary.json").then((r) => (r.ok ? r.json() : Promise.reject())).catch(() => { city = null; return { polys: [] }; });
  const q = [p.lng, p.lat];
  return (await city).polys.some(([out, ...holes]) => inRing(q, out) && !holes.some((h) => inRing(q, h)));
}

/** From the point card: the point, or null when it goes. */
let turn = 0;
export async function place(p) {
  const my = ++turn;
  close();
  ll = null;
  $("mr-open").hidden = true;
  if (!p || !(await inCity(p)) || my !== turn) return;
  ll = $("bm-card").hidden ? p : null;     // not on a model that is showing
  $("mr-open").hidden = !ll;
  if (ll && want) { want = false; openForm(); }
}
function close() {
  $("mr-form").hidden = true;
  if (map && map.getLayer("x-mr")) { map.removeLayer("x-mr"); map.removeSource("x-mr"); }
}

const inRing = ([x, y], g) => { let s = false; for (let i = 0, j = g.length - 1; i < g.length; j = i++) if ((g[i][1] > y) !== (g[j][1] > y) && x < ((g[j][0] - g[i][0]) * (y - g[i][1])) / (g[j][1] - g[i][1]) + g[i][0]) s = !s; return s; };
/** The base map's building under the point, so two people who click its two ends ask for the same thing. */
function building(p) {
  const q = [p.lng, p.lat];
  let hit = null;
  if (map.getSource("openmaptiles")) for (const f of map.querySourceFeatures("openmaptiles", { sourceLayer: "building" }))
    for (const g of f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates || [])
      if (inRing(q, g[0]) && (!hit || g[0].length > hit.length)) hit = g[0];
  if (!hit) return { at: q };
  let a = 0, x = 0, y = 0;
  const [ox, oy] = hit[0];
  hit.forEach((c, i) => { const d = hit[(i + 1) % hit.length], k = (c[0] - ox) * (d[1] - oy) - (d[0] - ox) * (c[1] - oy); a += k; x += (c[0] + d[0] - 2 * ox) * k; y += (c[1] + d[1] - 2 * oy) * k; });
  const c = a ? [ox + x / (3 * a), oy + y / (3 * a)] : q;
  return { at: inRing(c, hit) ? c : q, ring: hit };
}

async function openForm() {
  const p = ll, box = $("mr-form");
  if (!p) return;
  $("mr-open").hidden = true;
  box.hidden = false;
  raise(p);
  box.textContent = "רגע...";
  const me = await call(API);
  if (p !== ll) return;
  if (me.code === 401) {
    box.innerHTML = `<b>בקשת מודל תלת-ממדי</b><p>כדי לבקש נכנסים בחשבון Google, ואז חוזרים לכאן לאותו בניין.</p>
      <div class="mr-acts"><a class="btn" href="/models/request?at=${p.lng.toFixed(6)},${p.lat.toFixed(6)}">כניסה והמשך</a><button type="button" class="btn quiet" data-x>ביטול</button></div>`;
    return bindClose(box);
  }
  if (me.error) { box.innerHTML = `<p class="mr-err" role="alert">${esc(me.error)}</p><button type="button" class="btn quiet" data-x>סגירה</button>`; return bindClose(box); }
  let b = { at: [p.lng, p.lat] };
  // the form shows at once; back from the sign-in the buildings around the point are still loading
  const look = async () => {
    for (let i = 0; i < 120 && !b.ring; i++) {
      if (p !== ll || !$("mr-which")) return;
      b = building(p);
      if (b.ring || (i > 12 && map.loaded() && map.areTilesLoaded())) break;     // "loaded" is also true before the first tiles are asked for
      await new Promise((r) => setTimeout(r, 250));
    }
    $("mr-which").textContent = b.ring ? "הבקשה היא לבניין שמסומן במפה בקו אדום." : "אין במפת הבסיס בניין בנקודה הזאת, אז הבקשה תישלח על הנקודה עצמה.";
    if (b.ring && !map.getSource("x-mr")) geojson(map, "x-mr", { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: b.ring } }, [{ id: "x-mr", type: "line", paint: { "line-color": "#C62828", "line-width": 3 } }]);
  };
  box.innerHTML = `<form><b>בקשת מודל תלת-ממדי</b>
    <p class="fine"><span id="mr-which">מחפשים את קווי הבניין...</span> המודל נבנה מתוכנית ההיתר, ומנהל האתר בוחר אילו בקשות לאשר.</p>
    <fieldset><legend>סוג הבניין</legend>${KINDS.map(([k, n]) => `<label><input type="radio" name="kind" value="${k}" required> ${n}</label>`).join("")}</fieldset>
    <label class="mr-f">מספר תיק בניין, אם ידוע <input name="tik" dir="ltr" maxlength="16" placeholder="2016/0223" autocomplete="off"></label>
    <label class="mr-f">הערה, לא חובה <textarea name="note" rows="2" maxlength="300" placeholder="בלי שמות, טלפונים ופרטים אישיים"></textarea></label>
    <p class="fine">${me.email ? `הבקשה נשמרת עם הכתובת <bdi>${esc(me.email)}</bdi>, ורק מנהל האתר רואה אותה.` : "לא צריך להירשם. הבקשה מקושרת לדפדפן הזה, ורק מנהל האתר רואה אותה."} <a href="/about#privacy" target="_blank">פרטיות</a></p>
    <p class="mr-err" role="alert" hidden></p>
    <div class="mr-acts"><button class="btn">שליחת הבקשה</button><button type="button" class="btn quiet" data-x>ביטול</button></div></form>`;
  bindClose(box);
  box.scrollIntoView({ block: "start" });
  look();
  const form = box.querySelector("form"), err = form.querySelector(".mr-err"), go = form.querySelector(".mr-acts .btn");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const d = new FormData(form);
    go.disabled = true; err.hidden = true;
    const r = await call(API, { at: b.at, kind: d.get("kind"), tik: d.get("tik"), note: d.get("note") });
    go.disabled = false;
    if (p !== ll) { if (!r.error) toastOk("הבקשה נשלחה"); return; }
    if (r.error) {
      err.hidden = false;
      err.textContent = r.error;
      if (r.model) { const s = document.createElement("button"); s.type = "button"; s.className = "btn ghost"; s.textContent = "הצגה במפה"; s.onclick = () => bldmodels.open(r.model); err.append(" ", s); }
      return;
    }
    close();
    box.hidden = false;
    box.innerHTML = `<b>${r.joined ? "הצטרפתם לבקשה קיימת" : "הבקשה נשלחה"}</b><p>${r.joined ? `כבר ביקשו מודל לבניין הזה, ועכשיו רשומים בה ${r.item.n} אנשים.` : "מנהל האתר יחליט אם לאשר אותה."} את המצב רואים בשכבה "מודלים לפי תוכניות היתר", תחת "הבקשות שלי". לא נשלח דוא"ל.</p><div class="mr-acts"><button type="button" class="btn ghost" data-m>הבקשות שלי</button></div>`;
    box.querySelector("[data-m]").onclick = () => mine(box);
  };
}
function bindClose(box) { box.querySelector("[data-x]").onclick = () => { close(); $("mr-open").hidden = !ll; }; }

async function mine(box) {
  box.hidden = false;
  box.textContent = "רגע...";
  const r = await call(API);
  if (r.code === 401) { box.innerHTML = '<p class="fine">הבקשות מוצגות אחרי כניסה. לוחצים על בניין בירושלים, ואז על "בקשת מודל תלת-ממדי".</p>'; return; }
  if (r.error) { box.innerHTML = `<p class="mr-err" role="alert">${esc(r.error)}</p>`; return; }
  if (!r.items.length) { box.innerHTML = `<p class="fine">אין כאן בקשות.${r.email ? "" : " רואים רק בקשות שנשלחו מהדפדפן הזה."}</p>`; return; }
  box.innerHTML = `<b>הבקשות שלי</b><ul class="mr-list">${r.items.map((i) => `<li data-id="${esc(i.id)}"><div><b>${esc(i.addr || "בניין בלי כתובת")}</b> <span class="mr-st mr-${esc(i.st)}">${esc(i.status)}</span></div>
    <small>${day(i.t)}${i.kind ? " · " + esc(i.kind) : ""}${i.g ? ` · גוש <bdi>${esc(i.g)}</bdi> חלקה <bdi>${esc(i.h)}</bdi>` : ""}${i.n > 1 ? ` · ${i.n} אנשים ביקשו` : ""}</small>
    ${i.msg ? `<p>${esc(i.msg)}</p>` : ""}<div class="mr-acts"><button type="button" class="btn ghost" data-go>${i.model ? "הצגת המודל" : "הצגה במפה"}</button><button type="button" class="btn quiet" data-del>${i.st === "new" || i.st === "approved" ? "ביטול הבקשה" : "מחיקה"}</button></div></li>`).join("")}</ul>`;
  for (const li of box.querySelectorAll("li")) {
    const i = r.items.find((x) => x.id === li.dataset.id), del = li.querySelector("[data-del]");
    li.querySelector("[data-go]").onclick = () => (i.model ? bldmodels.open(i.model) : map.flyTo({ center: i.at, zoom: 18 }));
    del.onclick = async () => {
      if (!del.dataset.sure) { del.dataset.sure = 1; del.textContent = "בטוחים? לחצו שוב"; return; }
      del.disabled = true;
      const x = await call(`${API}/${i.id}/cancel`, {});
      if (x.error) { del.disabled = false; notify(x.error, { type: "error" }); } else { toastOk("הבקשה נמחקה"); mine(box); }
    };
  }
}
