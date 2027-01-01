// What a visitor sends to the site's owner from the map (server/reports.py): "a mistake on the map" under every point of the
// point card, and in a bridge's card an order to model it by its approved plan. Both forms open in place. Nothing is sent
// before the person presses send. Never in an embed.
import { $, toastOk, notify } from "./util.js";

const API = "/api/reports";
const WHAT = [["bridge", "גשר או מנהרה"], ["building", "בניין או מודל תלת-ממדי"], ["terrain", "גובה או תבליט"], ["road", "כביש, שביל או שם"], ["layer", "נתון באחת השכבות"], ["other", "אחר"]];
let map, ll = null, raise = () => {};

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
async function call(url, body) {
  let r;
  try {
    r = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  } catch { return { error: "אין חיבור לשרת, ולא נשלח דבר. נסו שוב." }; }
  const j = await r.json().catch(() => ({}));
  return r.ok ? j : { ...j, error: j.error || "משהו השתבש, ולא נשלח דבר. נסו שוב." };
}

export function init(m, opts) {
  map = m;
  raise = opts.raise;
  $("rp-open").onclick = report;
}
/** From the point card: the point, or null when it goes. */
export function place(p) {
  ll = p;
  $("rp-form").hidden = true;
  $("rp-open").hidden = !p;
}

/** The view as its link holds it, without an address of somebody's own layer (it may carry a key) and layers of this browser. */
export function viewLink(search, hash) {
  const q = search.replace(/^\?/, "").split("&").filter((x) => x && !/^(ext|fl)=/.test(x)).join("&"), v = "/" + (q ? "?" + q : "") + hash;
  return v.length <= 1500 ? v : "/" + hash;
}

const PRIV = 'לא צריך להירשם. מה שכתבתם מקושר לדפדפן הזה, ורק מנהל האתר רואה אותו. <a href="/about#privacy" target="_blank">פרטיות</a>';
const ACTS = (go) => `<p class="mr-err" role="alert" hidden></p><div class="mr-acts"><button class="btn">${go}</button><button type="button" class="btn quiet" data-x>ביטול</button><button type="button" class="btn quiet" data-m>מה ששלחתי</button></div>`;
/** Wires a form: cancel, the list, and sending what `body` gives. */
function wire(box, opener, body, sent) {
  const form = box.querySelector("form"), err = form.querySelector(".mr-err"), go = form.querySelector(".mr-acts .btn");
  form.querySelector("[data-x]").onclick = () => { box.hidden = true; opener.hidden = false; opener.focus(); };
  form.querySelector("[data-m]").onclick = () => mine(box, opener);
  form.onsubmit = async (e) => {
    e.preventDefault();
    go.disabled = true; err.hidden = true;
    const r = await call(API, body(new FormData(form)));
    go.disabled = false;
    if (!form.isConnected || box.hidden) { r.error ? notify(r.error, { type: "error" }) : toastOk("נשלח, תודה"); return; }
    if (r.error) { err.hidden = false; err.textContent = r.error; return; }
    box.innerHTML = `<div role="status"><b>${sent(r)}</b></div><p>את הטיפול רואים ב"מה ששלחתי", מהדפדפן הזה. לא נשלח דוא"ל.</p><div class="mr-acts"><button type="button" class="btn ghost" data-m>מה ששלחתי</button><button type="button" class="btn quiet" data-x>סגירה</button></div>`;
    box.querySelector("[data-m]").onclick = () => mine(box, opener);
    box.querySelector("[data-x]").onclick = () => { box.hidden = true; opener.hidden = false; };
  };
}

function report() {
  const p = ll, box = $("rp-form");
  if (!p) return;
  const seen = (id) => $(id) && !$(id).hidden, guess = seen("brg-card") || seen("tun-card") ? "bridge" : seen("bm-card") ? "building" : "";
  $("rp-open").hidden = true;
  box.hidden = false;
  raise(p);
  box.innerHTML = `<form><b>דיווח על טעות במפה</b><p class="fine">הדיווח יישלח על הנקודה שסימנתם.</p>
    <fieldset><legend>במה הטעות</legend>${WHAT.map(([k, n]) => `<label><input type="radio" name="what" value="${k}" required${k === guess ? " checked" : ""}> ${n}</label>`).join("")}</fieldset>
    <label class="mr-f">מה לא נכון, ומה צריך להיות <textarea name="note" rows="3" maxlength="1000" required placeholder="למשל: הגשר כאן נמוך מדי"></textarea></label>
    <label class="rp-chk"><input type="checkbox" name="view" checked> לצרף קישור למה שמוצג עכשיו במפה (שכבות, כלים ונקודות)</label>
    <p class="fine">${PRIV}</p>${ACTS("שליחת הדיווח")}</form>`;
  box.scrollIntoView({ block: "start" });
  wire(box, $("rp-open"), (d) => ({ k: "report", at: [p.lng, p.lat], what: d.get("what"), note: d.get("note"), view: d.get("view") ? viewLink(location.search, location.hash) : "" }), () => "הדיווח נשלח, תודה");
}

/** In a bridge's card (bridges.js): the button and the form under what its height is based on. */
export const orderHtml = (part) => `<button type="button" id="br-open" class="pf-row"><b>הזמנת מידול</b><small>${part ? "גם של שאר הגשר, לפי תוכנית" : "של הגשר או המחלף, לפי תוכנית"}</small><i aria-hidden="true">‹</i></button><div id="br-form" class="mr-box" hidden></div>`;
export function orderWire(way) {
  const open = $("br-open"), box = $("br-form");
  open.onclick = () => {
    open.hidden = true;
    box.hidden = false;
    if (ll) raise(ll);
    box.innerHTML = `<form><b>הזמנת מידול לפי תוכנית</b><p class="fine">נחפש תוכנית מפורטת שרשומים בה גובהי הכביש, ונמדל לפיה. לא לכל גשר יש תוכנית כזו, ומנהל האתר מחליט מה לבצע.</p>
      <fieldset><legend>מה למדל</legend><label><input type="radio" name="scope" value="one" checked> הגשר הזה</label><label><input type="radio" name="scope" value="all"> כל המחלף</label></fieldset>
      <label class="mr-f">מספר תוכנית במבא"ת, אם ידוע <input name="plan" maxlength="40" placeholder="101-0186346" autocomplete="off"></label>
      <label class="mr-f">הערה, לא חובה <textarea name="note" rows="2" maxlength="1000" placeholder="למשל: מה נראה לא נכון בגשר"></textarea></label>
      <p class="fine">${PRIV}</p>${ACTS("שליחת ההזמנה")}</form>`;
    box.scrollIntoView({ block: "nearest" });
    wire(box, open, (d) => ({ k: "bridge", way, scope: d.get("scope"), plan: d.get("plan"), note: d.get("note") }),
      (r) => (r.joined ? `הצטרפתם להזמנה קיימת, ועכשיו רשומים בה ${r.item.n} אנשים` : "ההזמנה נשלחה"));
  };
}

async function mine(box, opener) {
  box.hidden = false;
  box.textContent = "רגע...";
  const r = await call(API), day = (t) => new Date(t * 1000).toLocaleDateString("he-IL");
  const shut = '<div class="mr-acts"><button type="button" class="btn quiet" data-x>סגירה</button></div>';
  if (r.error) box.innerHTML = `<p class="mr-err" role="alert">${esc(r.error)}</p>${shut}`;
  else if (!r.items.length) box.innerHTML = `<p class="fine">עוד לא נשלח דבר מהדפדפן הזה.</p>${shut}`;
  else box.innerHTML = `<b>מה ששלחתי</b><ul class="mr-list">${r.items.map((i) => `<li data-id="${esc(i.id)}"><div><b>${i.k === "bridge" ? "מידול: " : "טעות: "}${esc(i.title)}</b> <span class="mr-st mr-${esc(i.st)}">${esc(i.status)}</span></div>
    <small>${[day(i.t), esc(i.place), i.n > 1 ? `${i.n} אנשים הזמינו` : ""].filter(Boolean).join(" · ")}</small>${i.note ? `<p>${esc(i.note)}</p>` : ""}${i.msg ? `<p><b>תשובה:</b> ${esc(i.msg)}</p>` : ""}
    <div class="mr-acts"><button type="button" class="btn ghost" data-go>הצגה במפה</button><button type="button" class="btn quiet" data-del>${i.st === "new" || i.st === "approved" ? "ביטול" : "מחיקה"}</button></div></li>`).join("")}</ul>${shut}`;
  box.querySelector("[data-x]").onclick = () => { box.hidden = true; opener.hidden = false; };
  for (const li of box.querySelectorAll("li")) {
    const i = r.items.find((x) => x.id === li.dataset.id), del = li.querySelector("[data-del]");
    li.querySelector("[data-go]").onclick = () => map.flyTo({ center: i.at, zoom: Math.max(16, map.getZoom()) });
    del.onclick = async () => {
      if (!del.dataset.sure) { del.dataset.sure = 1; del.textContent = "בטוחים? לחצו שוב"; return; }
      del.disabled = true;
      const x = await call(`${API}/${i.id}/cancel`, {});
      if (x.error) { del.disabled = false; notify(x.error, { type: "error" }); } else { toastOk("נמחק"); mine(box, opener); }
    };
  }
}
