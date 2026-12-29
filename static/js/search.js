// The one search box (#q): places, tools and layers in one list (docs/unified-search-plan.md).
//
// While typing (120 ms after the last key, from 2 characters), all from the browser:
//   tools and base maps, the layers-panel toggles (commands.js reads them from the page),
//   OVER's ~1,500 map layers (overlayers.js catalogue, fetched once on the first focus),
//   and MAPI place names and CBS settlements (placenames.js, files of this site); plus, from
//   our own server, OSM places, streets, addresses and marked trails (/api/places,
//   server/places.py), asked after the same pause, stale requests aborted.
// On Enter, once per search: Nominatim (its usage policy forbids search-as-you-type) and
// OVER's search inside the layers' features (/api/tables/geo/search; quietly skipped while
// OVER answers 404, so this site does not depend on it).
//
// Source filters ("הכול", "מקומות", "כלים", "שכבות", "OVER", a source tag) narrow the list and
// lift the per-group caps. An empty box shows the recent picks (localStorage, never sent).
// Matching: every word must appear (Hebrew endings folded by stem()); a few synonym groups;
// and when a group finds nothing, one typo (a letter missing, extra, wrong or swapped) per word.
// Keyboard: arrows, Home/End, Enter, Escape (twice clears). aria: combobox + listbox.
// Gush and helka ("גוש 6638 חלקה 12", "6638/12", "גוש 6638"): parcelsearch.js parses them and
// the group "גוש וחלקה" offers the parcel (OVER's parcel card answer: outline, then the card in
// explore) and the whole gush (a bbox from a file of this site, the outline from OVER).
// Nothing typed is sent to analytics: analytics.js counts only the kind and the position of a pick.

import * as commands from "./commands.js";
import * as overlayers from "./overlayers.js";
import * as placenames from "./placenames.js";
import * as profiles from "./profiles.js";
import * as aviation from "./aviation.js";
import * as parcels from "./parcelsearch.js";
import * as coords from "./coords.js";
import { norm, stem } from "./layerpanel.js";
import { toast, toastErr, notify } from "./util.js";

const $ = (id) => document.getElementById(id);
const phone = matchMedia("(max-width: 760px)");
// touch screens have no Enter key in sight: the keyboard's own search key does it
const ENTER = () => (document.documentElement.classList.contains("touch") ? "<b>חיפוש</b> במקלדת" : "<b>Enter</b>");
const RECENT = "topo-recent-search";

// group: [title, cap on computers, cap on phones]
const GROUPS = {
  recent: ["אחרונים", 6, 5], coords: ["נקודת ציון", 1, 1], parcel: ["גוש וחלקה", 2, 2], tool: ["כלים ומפות רקע", 3, 3], layer: ["שכבות", 4, 3], avn: ["אזורים ונקודות תעופה", 5, 4],
  over: ["שכבות מ-OVER", 4, 3], place: ["מקומות", 6, 4], osm: ["מקומות ב-OpenStreetMap", 7, 5], feat: ["בתוך שכבות OVER", 8, 5],
};
const SCOPES = [["all", "הכול"], ["place", "מקומות"], ["tool", "כלים"], ["layer", "שכבות"], ["over", "OVER"], ["kkl", 'קק"ל']];
// our own KKL layers (kkl.js, toggles kkl-*): a chip of their own, and a row for all of them
// when the query names KKL
const KKL_WORDS = 'קק"ל קקל קרן קיימת קימת לישראל kkl jnf';
// KKL's layers that OVER mirrors from GovMap (regions, forest blocks, campsites...) count too
const KKL_RE = /קק["'״׳]{1,2}ל|קרן קיי?מת/;
const isKklOver = (c) => KKL_RE.test(c.l.title || "");
const isKkl = (it) => it.kind === "layer" && /^kkl-/.test(it.id) && !(document.getElementById(it.id)?.closest("label")?.hidden);
const SCOPED_CAP = 60;

// a few words people use for the same thing (whole query words or phrases, after norm)
const SYN = [
  ["גן ילדים", "גני ילדים", "גנים", "גן"], ["מקלט", "מקלטים", "מרחב מוגן", "מרחבים מוגנים", "מיגון"],
  ["בית ספר", "בתי ספר", "מוסדות חינוך", "חינוך"], ["תחנת אוטובוס", "תחנות", "תחבורה ציבורית", "תחצ"],
  ["קובץ", "קבצים", "מקובץ", "העלאה", "העלאת קובץ", "ייבוא", "יבוא", "שכבה מקובץ", "קובץ gis"], ["shapefile", "shp", "שייפ", "שייפפייל"], ["dxf", "dwg", "cad", "קובץ cad", "אוטוקאד", "autocad", "שרטוט", "שרטוט cad"],
  ["מעיין", "מעיינות", "עין", "מקורות מים"], ["שביל", "שבילים", "מסלול", "מסלולים"],
  ["קווי גובה", "קווי מתאר", "טופוגרפיה"], ["sentinel", "סנטינל"], ["לוויין", "לווין", "צילום אוויר", "תצלום אוויר", "אורתופוטו", "צילום"],
  ["גבול", "גבולות", "תחום שיפוט", "שיפוט"], ["עץ", "עצים", "עצי"], ["חניה", "חנייה", "חניון", "חניונים"],
  ["דיור", "נדלן", "מחירי דיור", "עסקאות"], ["טמפרטורה", "חום", "מזג אוויר", "מזג"], ["שריפה", "שריפות", "אש", "דליקות"],
  ["ניקוז", "אגן", "אגני", "נגר"], ["בניינים", "מבנים", "בנייה", "בניה"], ["אופניים", "רכיבה", "אופנים"],
  ["שמורה", "שמורות", "שמורות טבע", "גן לאומי", "גנים לאומיים"], ["רחוב", "רחובות", "כביש", "כבישים", "דרכים"],
  ["מטוס", "מטוסים", "כלי טיס", "טיסות"], ["היסטוריה", "היסטוריית", "זמן אחר", "הקלטות"], ["מספר זנב", "זנב", "רישום מטוס"],
  ["רחפן", "רחפנים", "כטבם", "כטב ם", "drone", "drones", "uav"], ["מרחב אווירי", "airspace", "תעופה"],
  ["תאורה", "פנסים", "תאורת רחוב"], ["ביוב", "מים", "תשתיות"], ["ספורט", "מגרש", "מגרשים", "מגרשי ספורט"],
];
const SYN_N = SYN.map((g) => g.map(norm));

let map, hooks, scope = "all", active = -1, timer = null, seq = 0, lastQ = "", emptySent = "";
let options = [];            // the rows that can be picked, in order: { el, run, kind }
let catalogue = null, places = null, local = null, localAt = 0;
let featDown = false;        // OVER's feature search answered 404: skip it for this visit
// /api/places: the answer for one query (normalised), and the request in flight
let idx = { q: null, items: [] }, idxCtl = null, idxDown = false;

// ---------- matching ----------
// the query as alternatives: the words as typed, and each synonym swap (at most 6)
function variants(q) {
  const n = norm(q), out = [{ words: n.split(" ").filter(Boolean), syn: 0 }];
  for (const g of SYN_N) {
    for (const term of g) {
      const re = new RegExp(`(^| )${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`);
      if (!re.test(n)) continue;
      for (const alt of g) {
        if (alt === term || out.length >= 6) continue;
        out.push({ words: n.replace(re, `$1${alt}$2`).split(" ").filter(Boolean), syn: 1 });
      }
      break;
    }
  }
  for (const v of out) v.words = v.words.map(stem);
  return out;
}
// at most one edit (insert, delete, change or swap of neighbours) between a and b
function near1(a, b) {
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}
// a query word against the words of a name: the word itself, or its start (typing), one edit off
function fuzzyIn(w, hayWords) {
  if (w.length < 4) return false;
  for (const h of hayWords) {
    if (h.length < 3) continue;
    if (near1(w, h) || (h.length > w.length && (near1(w, h.slice(0, w.length)) || near1(w, h.slice(0, w.length + 1))))) return true;
  }
  return false;
}
// a word of the query at the start of a word of the text, or after a one-letter Hebrew prefix
// ("הלוויין", "ומעיין"), so "גני" finds "גני ילדים" but not "אגני ניקוז"
const PRE = "והבלמשכ";
function has(hay, w) {
  for (let i = hay.indexOf(w); i >= 0; i = hay.indexOf(w, i + 1)) {
    if (i === 0 || hay[i - 1] === " ") return true;
    if (PRE.includes(hay[i - 1]) && (i === 1 || hay[i - 2] === " ")) return true;
  }
  return false;
}
// score an item { n: name, hay, hw: hay words } against the variants; lower is better, null for no match
function score(it, vs, fuzzy) {
  let best = null;
  for (const v of vs) {
    const ws = v.words;
    if (!ws.length) continue;
    let s;
    if (ws.every((w) => has(it.hay, w))) {
      const f = ws[0];
      s = it.n === ws.join(" ") ? 0 : it.n.startsWith(f) ? 1 : (" " + it.n).includes(" " + f) ? 2 : it.n.includes(f) ? 3 : 4;
    } else if (fuzzy && !v.syn && ws.every((w) => has(it.hay, w) || fuzzyIn(w, it.hw))) s = 6;
    else continue;
    s += v.syn * 0.5;
    if (best === null || s < best) best = s;
  }
  return best;
}
function rank(list, vs, cap, tie) {
  let hits = [];
  for (const it of list) { const s = score(it, vs, false); if (s !== null) hits.push([s, it]); }
  if (!hits.length) for (const it of list) { const s = score(it, vs, true); if (s !== null) hits.push([s, it]); }
  hits.sort((a, b) => a[0] - b[0] || (tie ? tie(a[1], b[1]) : 0));
  return { total: hits.length, best: hits.length ? hits[0][0] : null, items: hits.slice(0, cap).map((h) => h[1]) };
}
const prep = (o, name, extra) => {
  o.n = norm(name); o.hay = o.n + " " + norm(extra || ""); o.hw = o.hay.split(" ");
  return o;
};

// ---------- the sources ----------
function localItems() {
  // the page changes (a base appears, a toggle is renamed) rarely; rebuild at most each second
  if (local && Date.now() - localAt < 1000) return local;
  local = commands.items().map((it) => prep({ ...it }, it.name, `${it.sub} ${it.extra}`));
  localAt = Date.now();
  return local;
}
function loadData() {
  if (!catalogue) overlayers.loadCatalogue().then((c) => {
    catalogue = c.map((l) => prep({ l, org: overlayers.orgOf(l) }, overlayers.shortTitle(l),
      `${l.title} ${(overlayers.orgOf(l) || {}).tag || ""} ${(overlayers.orgOf(l) || {}).name || ""} ${l.org || ""}`));
    if (!$("sr").hidden) update(true);
  }).catch(() => { if (!$("sr").hidden) update(true); });
  if (!places) placenames.load().then((all) => {
    places = all.map((p) => prep({ p }, p.name, p.alt || ""));
    if (!$("sr").hidden) update(true);
  }).catch(() => { places = []; });
}
const KIND_RANK = { setl: -1, peak: 0, ridge: 1, spring: 2, ruin: 3, cave: 3, valley: 4, stream: 4, pass: 4, cliff: 4 };

// ---------- drawing ----------
const ul = () => $("results");
let gid = 0;
function group(key, title, extra) {
  const li = document.createElement("li");
  li.className = "grp";
  li.setAttribute("role", "group");
  const h = document.createElement("div");
  h.className = "gh"; h.id = `sr-g${++gid}`;
  h.textContent = title;
  if (extra) { const s = document.createElement("span"); s.textContent = extra; h.appendChild(s); }
  li.setAttribute("aria-labelledby", h.id);
  const inner = document.createElement("ul");
  inner.setAttribute("role", "presentation");
  li.append(h, inner);
  li.dataset.group = key;
  ul().appendChild(li);
  return inner;
}
function line(parent, text, cls = "note") {
  const li = document.createElement("li");
  li.className = cls; li.setAttribute("role", "presentation");
  if (text instanceof Node) li.appendChild(text); else li.innerHTML = text;
  (parent || ul()).appendChild(li);
  return li;
}
function option(parent, { name, sub, kind, run, extra, title, warm }) {
  const li = document.createElement("li");
  li.className = "opt";
  li.id = `sr-o${options.length}`;
  li.setAttribute("role", "option");
  li.setAttribute("aria-selected", "false");
  li.dataset.kind = kind;
  li.dataset.pos = String(options.length + 1);
  if (title) li.dataset.title = title;
  const t = document.createElement("div");
  t.className = "t";
  const b = document.createElement("span");
  b.textContent = name;
  t.appendChild(b);
  if (sub) { const s = document.createElement("small"); if (sub instanceof Node) s.appendChild(sub); else s.textContent = sub; t.appendChild(s); }
  li.appendChild(t);
  if (extra) li.appendChild(extra);
  const o = { el: li, run, kind, warm };
  li.onclick = (e) => { if (e.target.closest("button")) return; pick(o); };
  li.onmousemove = () => { if (active !== options.indexOf(o)) setActive(options.indexOf(o), false); };
  options.push(o);
  parent.appendChild(li);
  return li;
}
function more(parent, n, sc, label) {
  const li = option(parent, { name: label || `עוד ${n.toLocaleString("he-IL")}`, kind: "more", run: () => setScope(sc, true) });
  li.classList.add("more");
  return li;
}
// a source tag marked "soon" (its layers are not in OVER's catalogue yet) gets no chip and no row
const orgsShown = () => overlayers.ORGS.filter((o) => !o.soon || (catalogue && catalogue.some((x) => x.org === o)));
function chips() {
  const box = $("sr-scopes"), keep = box.scrollLeft;
  box.innerHTML = "";
  const all = [...SCOPES, ...orgsShown().map((o) => ["org:" + o.tag, o.tag])];
  for (const [k, label] of all) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "sr-scope" + (scope === k ? " on" : "");
    b.textContent = label;
    b.dataset.scope = k;
    b.setAttribute("aria-pressed", String(scope === k));
    b.onmousedown = (e) => e.preventDefault();   // keep the cursor in the box
    b.onclick = () => setScope(scope === k && k !== "all" ? "all" : k, true);
    box.appendChild(b);
  }
  // phones scroll the row sideways (computers wrap it): keep where it was, and bring the
  // chosen chip into view, which had sat cut off at the far end
  box.scrollLeft = keep;
  const on = box.querySelector(".on"), r = on && on.getBoundingClientRect(), br = box.getBoundingClientRect();
  if (r && (r.left < br.left || r.right > br.right)) box.scrollLeft += r.left < br.left ? r.left - br.left - 8 : r.right - br.right + 8;
  // the box says where it searches
  const label = scope === "all" ? null : scope.startsWith("org:") ? scope.slice(4) : (SCOPES.find(([k]) => k === scope) || [])[1];
  $("q").placeholder = label ? `חיפוש בתוך: ${label}` : PLACEHOLDER;
}
let PLACEHOLDER = "";
let warmT = 0;
function setActive(i, scroll = true) {
  if (options[active]) { options[active].el.classList.remove("sel"); options[active].el.setAttribute("aria-selected", "false"); }
  active = i;
  const o = options[i];
  if (o) {
    o.el.classList.add("sel"); o.el.setAttribute("aria-selected", "true");
    $("q").setAttribute("aria-activedescendant", o.el.id);
    if (scroll) o.el.scrollIntoView({ block: "nearest" });
    clearTimeout(warmT);
    if (o.warm) warmT = setTimeout(o.warm, 150);
  } else $("q").removeAttribute("aria-activedescendant");
}
function show(v) {
  $("sr").hidden = !v;
  $("q").setAttribute("aria-expanded", String(v));
  if (!v) setActive(-1);
}
function say(t) { $("sr-live").textContent = t; }
const cap = (k) => (scope === "all" ? GROUPS[k][phone.matches ? 2 : 1] : SCOPED_CAP);
const inScope = (k) => scope === "all" || scope === k || (scope === "layer" && (k === "layer" || k === "over" || k === "base"))
  || (scope === "kkl" && (k === "layer" || k === "over")) || (scope.startsWith("org:") && k === "over") || (scope === "place" && (k === "osm" || k === "feat" || k === "coords" || k === "parcel")) || (scope === "over" && k === "feat");
const m = (v) => `${Math.round(v).toLocaleString("he-IL")} מ'`;

// latitude and longitude, UTM or ITM (coords.js); a row says which it was read as
const SYS_NAME = { utm: "UTM", itm: "רשת ישראל (ITM)" };

// ---------- our place index (server/places.py) ----------
// POST, so the typed text is not in any address or log. The answer is kept for the query
// it belongs to; a newer query aborts the older request. Not ready yet or failed: the
// group shows the local names only, and Enter still asks Nominatim.
// poi and nat say what they are, or the fortress "מצדה" reads as its regional council (B5)
const IDX_KIND = { setl: "יישוב", area: "שכונה", rail: "תחנת רכבת", street: "רחוב", addr: "כתובת", stop: "תחנה", poi: "מקום", nat: "טבע" };
function askIndex(q) {
  const k = norm(q);
  if (idxDown || k.length < 2 || idx.q === k || (idxCtl && idxCtl.k === k)) return;
  if (idxCtl) idxCtl.abort();
  const ctl = new AbortController();
  ctl.k = k;
  idxCtl = ctl;
  const c = map.getCenter();
  fetch("/api/places", {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: ctl.signal,
    body: JSON.stringify({ q, lng: +c.lng.toFixed(3), lat: +c.lat.toFixed(3), limit: 10 }),
  }).then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then((d) => {
    if (idxCtl === ctl) idxCtl = null;
    if (!d.ready) return;
    idx = { q: k, items: d.r.map((x) => ({ p: { ...x, idx: true, key: norm(x.name) } })) };
    if (!$("sr").hidden && norm($("q").value.trim()) === k) update(true);
    houseLookup(k);
  }).catch((e) => {
    if (idxCtl === ctl) idxCtl = null;
    if (e && e.name === "AbortError") return;
    if (e === 404) idxDown = true;   // an older server without the endpoint
  });
}
// A house number OSM does not have ("מודיעין 9, אשקלון"): the index answers the street with
// `num`, and OVER's address register (GovMap, the address register and municipal layers, about
// 770k points) gives the house: /api/nadlan/lookup?city=&street=&number= (CORS *, about 0.3 to
// 1.5 s). The house goes first; without it the street row says the number was not found.
// Only the street, town and number go to OVER, as the parcel lookups do.
const OVER = localStorage.getItem("bld-api") || "https://www.over.org.il";
const houses = new Map();   // "town|street|number" -> {lng, lat} or null
let houseCtl = null;
function houseLookup(k) {
  const st = idx.items.find((x) => x.p.num && x.p.kind === "street");
  if (!st) return;
  const p = st.p, town = (p.city || "").split(",")[0].replace(/[-–—־]/g, " ").replace(/\s+/g, " ").trim();
  if (!town) return;
  const key = `${town}|${p.name}|${p.num}`;
  const put = (a) => {
    if (idx.q !== k) return;
    if (a) {
      const name = `${p.name} ${p.num}`;
      idx.items.unshift({ p: { name, kind: "addr", city: p.city, lng: a.lng, lat: a.lat, bbox: null, idx: true, over: true, key: norm(name) } });
    } else p.miss = true;
    if (!$("sr").hidden && norm($("q").value.trim()) === k) update(true);
  };
  if (houses.has(key)) return put(houses.get(key));
  if (houseCtl) houseCtl.abort();
  const ctl = (houseCtl = new AbortController());
  const m = /^(\d+)(\D?)$/.exec(p.num), n = +m[1], suf = m[2] || null;
  fetch(`${OVER}/api/nadlan/lookup?` + new URLSearchParams({ city: town, street: p.name, number: p.num, fields: "addresses", limit: "10" }), { signal: ctl.signal })
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then((j) => {
      if (houseCtl === ctl) houseCtl = null;
      // that house on that street, near the street the index found (OVER's town match is loose)
      const near = (a) => Math.abs(a.lat - p.lat) < 0.03 && Math.abs(a.lon - p.lng) < 0.035;
      const all = (j.data || []).flatMap((d) => (d.identity && d.identity.addresses) || d.addresses || [])
        .filter((a) => a.house === n && a.lat != null && norm(a.street || "") === norm(p.name) && near(a));
      const a = all.find((x) => (x.suffix || null) === suf && !x.entrance) || all.find((x) => (x.suffix || null) === suf) || (suf ? null : all[0]);
      const v = a ? { lng: +a.lon, lat: +a.lat } : null;
      houses.set(key, v);
      if (houses.size > 200) houses.delete(houses.keys().next().value);
      put(v);
    }).catch((e) => {
      if (houseCtl === ctl) houseCtl = null;
      if (e && e.name === "AbortError") return;
      put(null);
    });
}
// the local names (MAPI, CBS) and the index's in one list: local names that start with the whole query first
// (the name itself or its start), then the index in its own order, then the other local
// ones; the same name close by (5 km for a settlement, 2 km else) once
function mergePlaces(local, cap) {
  const k = norm($("q").value.trim());
  const strong = [], weak = [];
  for (const x of local) (x.n.startsWith(k) ? strong : weak).push(x);
  const remote = idx.q === k ? idx.items : [];
  const out = [];
  for (const x of [...strong, ...remote, ...weak]) {
    const p = x.p, key = p.key || norm(p.name);
    const dup = out.find((o) => {
      const d = o.p.kind === "setl" || p.kind === "setl" ? 0.05 : 0.02;
      return (o.p.key || norm(o.p.name)) === key && Math.abs(o.p.lat - p.lat) < d && Math.abs(o.p.lng - p.lng) < d;
    });
    if (dup) { if (p.bbox && !dup.p.bbox) dup.p.bbox = p.bbox; continue; }
    out.push(x);
    if (out.length === cap) break;
  }
  return out;
}

// ---------- the local list (while typing) ----------
function update(keep = false) {
  const q = $("q").value.trim();
  const prev = keep && options[active] ? options[active].el.id : null;
  ul().innerHTML = ""; options = []; active = -1; gid = 0;
  chips();
  const org = scope.startsWith("org:") ? overlayers.ORGS.find((o) => "org:" + o.tag === scope) : null;
  // a query that is a source's tag is that filter
  const tag = !org && overlayers.ORGS.find((o) => norm(o.tag) === norm(q));
  if (tag) { $("q").value = ""; return setScope("org:" + tag.tag, true); }
  if (q.length < 2 && scope === "all") { drawRecent(); show(true); return; }

  const vs = q.length >= 2 ? variants(q) : null;
  orgHits = [];
  const counts = {};
  let order = ["coords", "parcel", "tool", "layer", "avn", "over", "place"];
  const res = {};
  // gush and helka win over a coordinate ("6638 12" is a parcel; "31.77 35.21" is not); a
  // lone number ("11877") only adds the gush, when there is one, next to the other groups
  const pq = parcels.parse(q), pc = pq && !pq.bare ? pq : null;
  const ll = pc ? null : coords.parse(q);
  if (ll && inScope("coords")) res.coords = { total: 1, best: 0, items: [ll] };
  if (pq && inScope("parcel")) {
    if (!parcels.ready() && !parcels.loadFailed()) parcels.load().then(() => { if (!$("sr").hidden) update(true); });
    const items = pq.h ? [pq, { g: pq.g, h: null }] : [pq];
    if (pc || parcels.gush(pq.g)) res.parcel = { total: items.length, best: 0, items };
  }
  const loc = localItems();
  const tools = loc.filter((it) => it.kind === "tool" || it.kind === "base");
  const lays = loc.filter((it) => it.kind === "layer" && (scope !== "kkl" || isKkl(it)));
  const kklN = loc.filter(isKkl).length;
  let kklHit = false;
  if (vs && !ll && !pc) {
    // within a group, equal matches: the viewer's profile first (profiles.js)
    const pref = (a, b) => profiles.prefers(b.id) - profiles.prefers(a.id);
    if (inScope("tool") || inScope("base")) res.tool = rank(scope === "layer" ? tools.filter((t) => t.kind === "base") : tools, vs, cap("tool"), pref);
    if (inScope("layer")) res.layer = rank(lays, vs, cap("layer"), pref);
    if (scope === "all" || scope === "layer") {
      const l = aviation.find(q, () => { if (!$("sr").hidden) update(true); });
      if (l.length) res.avn = { total: Math.min(l.length, cap("avn")), best: l[0].best, items: l.slice(0, cap("avn")) };
    }
    if (inScope("over") && catalogue) {
      const list = org ? catalogue.filter((c) => c.org === org) : scope === "kkl" ? catalogue.filter(isKklOver) : catalogue;
      res.over = rank(list, vs, org ? Infinity : cap("over"), (a, b) => profiles.prefers(b.l.id) - profiles.prefers(a.l.id) || ((b.l.n || 0) > 0) - ((a.l.n || 0) > 0));
    }
    if (inScope("place") && places) {
      res.place = rank(places, vs, cap("place") * 3, (a, b) => (KIND_RANK[a.p.kind] ?? 5) - (KIND_RANK[b.p.kind] ?? 5) || (b.p.pop || 0) - (a.p.pop || 0) || a.p.name.length - b.p.name.length);
      // the same name a few hundred metres apart (a spring and the place named after it) once
      const seen = [];
      res.place.items = res.place.items.filter((x) => {
        if (seen.some((o) => o.n === x.n && Math.abs(o.p.lat - x.p.lat) < 0.02 && Math.abs(o.p.lng - x.p.lng) < 0.02)) return false;
        seen.push(x); return true;
      });
      askIndex(q);
      const before = res.place.total;
      res.place.items = mergePlaces(res.place.items, cap("place"));
      res.place.total = Math.max(before, res.place.items.length);
      // the index's names count too: the name itself 0, its start 1
      const kq = norm(q);
      for (const x of res.place.items) {
        if (!x.p.idx) continue;
        const b = x.p.key === kq ? 0 : x.p.key.startsWith(kq) ? 1 : 2;
        if (res.place.best === null || b < res.place.best) res.place.best = b;
      }
    }
    // groups with a strong match (the name itself, or a name starting with the query) come
    // first, in the fixed order; an exact place name beats looser tool and layer matches
    // a query that names a source ("אקלים", "ירושלים GIS"): a row for all its layers, first
    if (scope === "all" && kklN && vs.some((v) => v.words.every((w) => has(norm(KKL_WORDS), w)))) {
      kklHit = true;
      res.layer = res.layer || { total: 0, best: null, items: [] };
      res.layer.best = 0;
    }
    if (scope === "all" && catalogue) {
      orgHits = orgsShown().filter((o) => vs.some((v) => v.words.every((w) => has(norm(o.tag + " " + o.name), w))));
      if (orgHits.length) {
        res.over = res.over || { total: 0, best: null, items: [] };
        res.over.best = Math.min(res.over.best ?? 1, 1);
      }
    }
    const strong = (k) => res[k] && res[k].best !== null && res[k].best <= 1;
    if (res.place && res.place.best === 0 && !strong("tool") && !strong("layer")) order = ["coords", "parcel", "place", "tool", "layer", "avn", "over"];
    const first = (k) => k === "coords" || k === "parcel";
    order = [...order.filter((k) => first(k) || strong(k)), ...order.filter((k) => !first(k) && !strong(k))];
  } else if (!vs && scope !== "all") {
    // a filter with an empty box: the whole short lists, or all of a source's layers
    if (scope === "tool") res.tool = { total: tools.length, items: tools };
    if (scope === "layer") { res.tool = { total: 0, items: tools.filter((t) => t.kind === "base") }; res.layer = { total: lays.length, items: lays }; }
    if (scope === "kkl") {
      res.layer = { total: lays.length, items: lays };
      if (catalogue) { const list = catalogue.filter(isKklOver).sort((a, b) => a.n.localeCompare(b.n, "he")); res.over = { total: list.length, items: list }; }
    }
    if (org && catalogue) {
      const list = catalogue.filter((c) => c.org === org).sort((a, b) => a.n.localeCompare(b.n, "he"));
      res.over = { total: list.length, items: list };
    }
  }

  for (const k of order) {
    const r = res[k];
    if (!r || (!r.items.length && !(k === "over" && orgHits.length) && !(k === "layer" && kklHit))) continue;
    counts[k] = r.items.length + (k === "over" ? orgHits.length : 0) + (k === "layer" && kklHit ? 1 : 0);
    const title = k === "tool" && scope === "layer" ? "מפות רקע" : k === "over" && org ? `שכבות מ${org.name}` : k === "layer" && scope === "kkl" ? 'שכבות קק"ל' : k === "over" && scope === "kkl" ? 'שכבות קק"ל מ-OVER (GovMap)' : GROUPS[k][0];
    const g = group(k, title, r.total > r.items.length ? `${r.items.length} מתוך ${r.total.toLocaleString("he-IL")}` : k === "over" && org ? `${r.total.toLocaleString("he-IL")}` : "");
    if (k === "layer" && kklHit) {
      const li = option(g, { name: `כל ${kklN} השכבות של קק"ל`, sub: 'יערות, עומדי יער, שריפות, מרעה, מאגרים, שבילים ומחקרים', kind: "more", run: () => { $("q").value = ""; setScope("kkl", true); } });
      li.classList.add("more");
    }
    if (k === "over") for (const o of orgHits) {
      const n = catalogue.filter((c) => c.org === o).length;
      const li = option(g, { name: `כל ${n.toLocaleString("he-IL")} השכבות של ${o.tag}`, sub: o.name, kind: "more", run: () => { $("q").value = ""; setScope("org:" + o.tag, true); } });
      li.classList.add("more");
    }
    for (const it of r.items) drawItem(g, k, it);
    if (r.total > r.items.length && scope === "all") more(g, r.total - r.items.length, k === "tool" ? "tool" : k);
  }
  // loading and failures of the two files
  if (vs && !pc && inScope("over") && !catalogue) {
    const p = overlayers.pausedFor();
    line(group("over", GROUPS.over[0]), p ? `OVER עמוס כרגע. נסו שוב בעוד ${p} שניות.` : overlayers.catalogueFailed() ? "שכבות OVER אינן זמינות כרגע." : '<span class="loading">טוען את רשימת השכבות...</span>');
  }
  if (vs && !pc && inScope("place") && !places) line(group("place", GROUPS.place[0]), '<span class="loading">טוען שמות מקומות...</span>');
  if (counts.place) {
    const shownP = res.place.items.map((x) => x.p);
    const local = shownP.filter((p) => !p.idx);
    line(null, [local.length ? placenames.credit(local) : "", shownP.some((p) => p.idx && !p.over) ? '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' : "", shownP.some((p) => p.over) ? 'כתובות: <a href="https://www.over.org.il" target="_blank" rel="noopener">גרסאות לעם</a>' : ""].filter(Boolean).join(" · "), "credit");
  }
  const n = Object.values(counts).reduce((a, b) => a + b, 0);
  if (vs && !n) {
    line(null, scope === "all" || scope === "place" ? `אין כלים או שכבות בשם הזה. ${ENTER()}: חיפוש מקום.` : "לא נמצא דבר בסינון הזה. <b>הכול</b> מחפש בכל המקורות.");
    if (q.length >= 3 && emptySent !== q && catalogue && places) { emptySent = q; document.dispatchEvent(new CustomEvent("topo:search-empty")); }
  }
  if (counts.parcel) line(null, `גושים: ${parcels.credit()}. חלקות: דרך <a href="https://www.over.org.il/projects/nadlan" target="_blank" rel="noopener">גרסאות לעם</a>`, "credit");
  if (vs && !ll && !pc && (scope === "all" || scope === "place" || scope === "over" || org)) {
    line(null, `${ENTER()}: חיפוש מקום גם ב-OpenStreetMap${featDown ? "" : " ובתוך שכבות OVER"}`, "hint");
  }
  if (!vs && org && !catalogue) line(group("over", `שכבות מ${org.name}`), overlayers.catalogueFailed() ? "שכבות OVER אינן זמינות כרגע." : '<span class="loading">טוען את רשימת השכבות...</span>');
  if (!vs && scope === "layer") line(null, "הקלידו כדי לחפש גם בכ-1,500 שכבות של OVER.", "hint");
  if (!vs && (scope === "place" || scope === "over")) line(null, scope === "place" ? "הקלידו שם של מקום, הר, מעיין או יישוב." : "הקלידו שם של שכבה, למשל מקלטים או גני ילדים.", "hint");
  if (prev) { const i = options.findIndex((o) => o.el.id === prev); if (i >= 0) setActive(i, false); }
  show(true);
  lastQ = q;
  clearTimeout(sayT);
  sayT = setTimeout(() => say(n ? `${n === 1 ? "תוצאה אחת" : n + " תוצאות"}: ` + order.filter((k) => counts[k]).map((k) => `${counts[k]} ${GROUPS[k][0]}`).join(", ") : vs ? "אין תוצאות" : ""), 600);
}
let sayT = null, orgHits = [];

function drawItem(g, k, it) {
  if (k === "coords") {
    return option(g, { name: "\u2066" + coords.text(it.lng, it.lat) + "\u2069", sub: SYS_NAME[it.sys] ? `מעבר לנקודה. זוהה כ: ${SYS_NAME[it.sys]}` : "מעבר לנקודה", kind: "coords",
      run: () => hooks.goTo({ lng: it.lng, lat: it.lat }) });
  }
  if (k === "parcel") return parcelRow(g, it);
  if (k === "avn") return option(g, { name: it.name, sub: it.sub, kind: "avn", run: () => { $("q").value = ""; show(false); it.run(); } });
  if (k === "tool" || k === "layer") {
    const on = it.on ? it.on() : false;
    const sub = it.sub + (on ? (it.kind === "base" ? " (מוצגת)" : it.kind === "layer" ? " · דלוקה" : "") : "");
    return option(g, { name: it.name, sub, kind: it.kind, run: () => runLocal(it) });
  }
  if (k === "over") {
    const l = it.l, isOn = overlayers.isOn(l.id);
    const sub = document.createDocumentFragment();
    if (it.org) { const tg = document.createElement("span"); tg.className = "ov-tag"; tg.textContent = it.org.tag; sub.appendChild(tg); sub.append(" "); }
    else sub.append(overlayers.srcName(l));
    if (l.n) sub.append(` · ${l.n >= 100 ? "כ-" : ""}${Math.round(l.n).toLocaleString("he-IL")} ישויות`);
    if (isOn) sub.append(" · מוצגת");
    return option(g, { name: overlayers.shortTitle(l), sub, kind: "over", title: l.title, run: () => runOver(l), warm: () => overlayers.prefetch(l.id) });
  }
  if (k === "place") {
    const p = it.p;
    if (p.idx) {
      const what = IDX_KIND[p.kind];
      const sub = [what, p.city].filter(Boolean).join(", ") + (p.miss ? ` · מספר ${p.num} לא נמצא` : "");
      const bbox = p.bbox ? [p.bbox[1], p.bbox[3], p.bbox[0], p.bbox[2]] : null;   // [s, n, w, e] as Nominatim
      return placeRow(g, { name: p.name, sub, lng: p.lng, lat: p.lat, bbox, kind: "place_idx" });
    }
    return placeRow(g, { name: p.name, sub: placenames.KIND_HE[p.kind] + (p.ele != null ? `, ${m(p.ele)}` : ""), lng: p.lng, lat: p.lat, kind: "place_mapi" });
  }
}
function placeRow(g, { name, sub, lng, lat, bbox, kind }) {
  let extra = null;
  if (hooks.mode() === "ride") {
    extra = document.createElement("span");
    extra.className = "acts";
    for (const [k, label] of [["a", "מוצא"], ["b", "יעד"]]) {
      const bt = document.createElement("button");
      bt.className = "btn ghost"; bt.textContent = label; bt.type = "button";
      bt.onclick = (ev) => { ev.stopPropagation(); close(true); hooks.ridePoint(k, { lng, lat }); };
      extra.appendChild(bt);
    }
  }
  return option(g, { name, sub, kind, extra, run: () => { remember({ k: "place", name, sub, lng, lat }); hooks.goTo({ lng, lat, name, bbox }); } });
}

// ---------- gush and helka (parcelsearch.js) ----------
const parcelName = ({ g, h }) => (h ? `גוש ${g} חלקה ${h}` : `גוש ${g}`);
function parcelRow(g, it, kind = "parcel") {
  const info = parcels.gush(it.g);
  const where = info ? info.place : parcels.ready() ? "לא נמצא במפת הגושים" : parcels.loadFailed() ? "" : "...";
  const what = it.h ? "החלקה, קווי הגבול ופרטיה" : "הגוש כולו";
  const sub = [where, what].filter(Boolean).join(" · ");
  return option(g, { name: parcelName(it), sub, kind, run: () => runParcel(it) });
}
let parcelSeq = 0;
async function runParcel({ g, h }) {
  const my = ++parcelSeq;
  remember({ k: "parcel", g, h: h || null, name: parcelName({ g, h }) });
  await parcels.load();
  if (my !== parcelSeq) return;
  const info = parcels.gush(g);
  parcels.clear();
  hooks.parcel(null);   // the card of an earlier parcel
  if (!h) return runGush(g, info, my);
  // the gush first, so the map moves at once; the parcel's own outline follows
  if (info) fit(info.bbox, 16, true);
  let p;
  try { p = await parcels.parcel(g, h); }
  catch { if (my === parcelSeq) toastErr("לא ניתן להתחבר כרגע לגרסאות לעם, שמחזיק את מפת החלקות. נסו שוב בעוד רגע."); return; }
  if (my !== parcelSeq) return;
  if (!p) {
    toastErr(info ? `לא נמצאה חלקה ${h} בגוש ${g} במאגר החלקות. מוצג הגוש כולו.` : `לא נמצאו גוש ${g} וחלקה ${h}.`);
    if (info) runGush(g, info, my);
    return;
  }
  parcels.outline(p.geometry);
  fit(p.bbox, 18, true);
  hooks.parcel(p);
}
async function runGush(g, info, my) {
  if (!info) { toastErr(`גוש ${g} לא נמצא במפת הגושים של המרכז למיפוי ישראל.`); return; }
  fit(info.bbox, 17);
  try {
    const fc = await parcels.gushShape(g, info.bbox);
    if (my === parcelSeq && fc.features.length) parcels.outline(fc, "gush");
  } catch { if (my === parcelSeq) toastErr("קווי הגוש לא נטענו מגרסאות לעם. המפה מראה את האזור שלו."); }
}
// fit an area, clear of the side panel (bottom sheet on phones) that explore is about to open
function fit([w, s, e, n], maxZoom, opens = false) {
  const base = phone.matches ? 40 : 80, pad = { top: base, bottom: base, left: base, right: base };
  const sh = $("sheet"), m = map.getContainer().getBoundingClientRect();
  if (sh && hooks.mode() === "explore" && (opens || !document.body.classList.contains("sheet-closed"))) {
    const r = sh.getBoundingClientRect();
    if (phone.matches) pad.bottom += Math.min(m.height * 0.45, 260);
    else if (r.width && r.width < m.width / 2) {
      if (r.left - m.left > m.width / 2) pad.right += m.right - r.left; else pad.left += r.right - m.left;
    }
  }
  map.fitBounds([[w, s], [e, n]], { padding: pad, maxZoom, pitch: map.getPitch(), essential: true });
}

// ---------- recents (this browser only, never sent) ----------
function recentGet() { try { return JSON.parse(localStorage.getItem(RECENT)) || []; } catch { return []; } }
function remember(r) {
  const key = (x) => x.k + ":" + (x.id || (x.k === "parcel" ? x.name : `${x.name}@${x.lat},${x.lng}`));
  const list = [r, ...recentGet().filter((x) => key(x) !== key(r))].slice(0, 8);
  try { localStorage.setItem(RECENT, JSON.stringify(list)); } catch {}
}
function drawRecent() {
  const loc = localItems();
  const rows = [];
  for (const r of recentGet()) {
    if (r.k === "local") { const it = loc.find((x) => x.id === r.id); if (it) rows.push(["l", it]); }
    else if (r.k === "over") rows.push(["o", r]);
    else if (r.k === "place" && Number.isFinite(r.lat)) rows.push(["p", r]);
    else if (r.k === "parcel" && r.g) rows.push(["g", r]);
    if (rows.length >= cap("recent")) break;
  }
  if (rows.length) {
    const g = group("recent", GROUPS.recent[0]);
    for (const [t, r] of rows) {
      if (t === "l") drawItem(g, r.kind === "layer" ? "layer" : "tool", r);
      else if (t === "o") {
        const l = (catalogue && catalogue.find((c) => c.l.id === r.id)) || null;
        if (l) drawItem(g, "over", l);
        else option(g, { name: r.name, sub: "שכבה מ-OVER", kind: "over", title: r.name, run: () => runOver({ id: r.id, title: r.name }) });
      } else if (t === "g") {
        if (!parcels.ready()) parcels.load().then((ok) => { if (ok && !$("sr").hidden && !$("q").value.trim()) update(true); });
        parcelRow(g, { g: r.g, h: r.h }, "recent_parcel");
      } else placeRow(g, { name: r.name, sub: r.sub, lng: r.lng, lat: r.lat, kind: "recent_place" });
    }
    options.forEach((o) => { if (!o.kind.startsWith("recent_")) o.el.dataset.kind = "recent_" + o.kind; });
    line(null, '<button type="button" class="link" id="sr-clear">ניקוי האחרונים</button>', "hint");
    $("sr-clear").onmousedown = (e) => e.preventDefault();
    $("sr-clear").onclick = () => { try { localStorage.removeItem(RECENT); } catch {} update(); };
  } else {
    line(null, 'הקלידו שם של מקום, נ"צ, גוש וחלקה, כלי (למשל "ניקוז") או שכבה (למשל "מקלטים").<span class="kbd-only"> <kbd>Ctrl</kbd>+<kbd>K</kbd> מגיע לכאן מכל מקום.</span>', "hint");
  }
}

// ---------- picking ----------
function close(clear) {
  show(false);
  // a pick ends the filter too, and the box says so (docs/mobile-ux-plan.md A7)
  if (clear) { $("q").value = ""; scope = "all"; $("q").placeholder = PLACEHOLDER; }
}
function pick(o) {
  close(o.kind !== "more");
  if (o.kind !== "more") $("q").blur();
  o.run();
}
function runLocal(it) {
  remember({ k: "local", id: it.id });
  if (it.kind === "layer" && it.on() && it.panel === "layers") {
    // already on: show it among the layers that are on, not turn it off
    hooks.openLayers(it.id);
    return;
  }
  const was = it.on ? it.on() : false;
  it.run();
  if (it.kind === "layer" && !was) {
    const z = /מזום (\d+)/.exec(it.extra || "");
    toast(z && map.getZoom() < +z[1] - 0.5 ? `${it.name}: מוצגת מזום ${z[1]}. התקרבו כדי לראות.` : `${it.name}: מוצגת.`);
  }
}
async function runOver(l, { fly = true } = {}) {
  if (overlayers.isOn(l.id)) { remember({ k: "over", id: l.id, name: l.title }); hooks.openLayers("ov:" + l.id); return; }
  overlayers.makeRoom();
  if (overlayers.count() >= overlayers.MAX_ON) {
    toastErr(`אפשר להציג עד ${overlayers.MAX_ON} שכבות מ-OVER בבת אחת. הסירו אחת כדי להוסיף אחרת.`);
    hooks.openLayers("ov");
    return false;
  }
  // geo-info can take seconds on OVER (a table it has not read lately), so say so at once;
  // the layers panel shows a waiting row meanwhile
  const name = overlayers.shortTitle(l);
  const busy = notify(`טוענת את השכבה "${name}" מ-OVER...`, { type: "loading" });
  let d;
  try { d = await overlayers.add(l.id, { fit: fly, quiet: true, title: name }); }
  catch (e) {
    busy();
    if (e && e.message === "too many") toastErr(`אפשר להציג עד ${overlayers.MAX_ON} שכבות מ-OVER בבת אחת. הסירו אחת כדי להוסיף אחרת.`);
    else notify(overlayers.pausedFor() ? `OVER עמוס כרגע, "${name}" לא נטענה.` : `לא ניתן לטעון את "${name}" מ-OVER.`,
      { type: "error", ms: 12000, action: { label: "ניסיון חוזר", fn: () => runOver(l, { fly }) } });
    return false;
  }
  remember({ k: "over", id: l.id, name: l.title });
  const mz = d && d.mz;
  toast(mz != null && map.getZoom() < mz - 0.5 ? `נוספה: ${name}. היא מוצגת מזום ${mz}, התקרבו כדי לראות.` : `נוספה: ${name}`);
  return true;
}

// ---------- Enter: OpenStreetMap and the features inside OVER's layers ----------
async function submit() {
  const q = $("q").value.trim();
  if (!q) return;
  if (options[active]) return pick(options[active]);
  const pq = parcels.parse(q);
  if (pq && !pq.bare) { close(false); $("q").blur(); return runParcel(pq); }
  const ll = coords.parse(q);
  if (ll) { close(true); return hooks.goTo({ lng: ll.lng, lat: ll.lat }); }
  // a lone number that is a gush: the gush (a zip code or a house number would find nothing here)
  if (pq && (await parcels.load()) && parcels.gush(pq.g)) { close(false); $("q").blur(); return runParcel(pq); }
  clearTimeout(timer);
  update();
  ul().querySelectorAll("li.hint").forEach((x) => x.remove());
  const my = ++seq;
  const wantOsm = scope === "all" || scope === "place";
  const org = scope.startsWith("org:") ? overlayers.ORGS.find((o) => "org:" + o.tag === scope) : null;
  const wantFeat = !featDown && (scope === "all" || scope === "place" || scope === "over" || !!org);
  const osmG = wantOsm ? group("osm", GROUPS.osm[0]) : null;
  const featG = wantFeat ? group("feat", GROUPS.feat[0]) : null;
  const wait1 = osmG && line(osmG, '<span class="loading">מחפש ב-OpenStreetMap...</span>');
  const wait2 = featG && line(featG, '<span class="loading">מחפש בתוך השכבות...</span>');
  show(true);
  const jobs = [];
  if (wantOsm) {
    const url = "https://nominatim.openstreetmap.org/search?" + new URLSearchParams({
      q, format: "jsonv2", limit: "10", "accept-language": "he", countrycodes: "il,ps", viewbox: "33.9,33.4,36.0,29.4", bounded: "1",
    });
    jobs.push(fetch(url).then((r) => r.json()).then((rs) => {
      if (my !== seq) return;
      wait1.remove();
      // places the MAPI group already shows (same name within about a kilometre, 5 km for
      // a settlement, whose CBS point may lie far from OSM's centre) once
      const shown = options.filter((o) => o.kind === "place_mapi").map((o) => o.el);
      const mapi = (places || []).filter((x) => shown.some((el) => el.querySelector(".t > span").textContent === x.p.name)).map((x) => x.p);
      if (idx.q === norm(q)) {
        const shownIdx = options.filter((o) => o.kind === "place_idx").map((o) => o.el.querySelector(".t > span").textContent);
        for (const x of idx.items) if (shownIdx.includes(x.p.name)) mapi.push({ ...x.p, kind: x.p.kind === "setl" ? "setl" : x.p.kind });
      }
      const rows = [];
      for (const r of rs) {
        const parts = r.display_name.split(",");
        const name = parts[0].trim(), lng = +r.lon, lat = +r.lat, key = norm(name);
        if (mapi.some((p) => { const d = p.kind === "setl" ? 0.05 : 0.01; return norm(p.name) === key && Math.abs(p.lat - lat) < d && Math.abs(p.lng - lng) < d; })) continue;
        // the same name touching an earlier row (a neighbourhood and its street, a town and
        // its municipal area) joins that row, which takes the larger extent
        const bb = r.boundingbox ? r.boundingbox.map(Number) : [lat, lat, lng, lng];   // [s, n, w, e]
        const pad = 0.002;
        const same = rows.find((o) => o.key === key && bb[0] <= o.bb[1] + pad && o.bb[0] <= bb[1] + pad && bb[2] <= o.bb[3] + pad && o.bb[2] <= bb[3] + pad);
        if (same) { same.bb = [Math.min(same.bb[0], bb[0]), Math.max(same.bb[1], bb[1]), Math.min(same.bb[2], bb[2]), Math.max(same.bb[3], bb[3])]; continue; }
        rows.push({ key, name, sub: parts.slice(1, 3).join(","), lng, lat, bb });
      }
      let n = 0;
      for (const o of rows.slice(0, 7)) {
        placeRow(osmG, { name: o.name, sub: o.sub, lng: o.lng, lat: o.lat, bbox: o.bb.map(String), kind: "place_osm" });
        n++;
      }
      if (!n) line(osmG, "לא נמצאו מקומות נוספים.");
      line(osmG, 'חיפוש: Nominatim, © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors', "credit");
    }).catch(() => { if (my === seq && wait1) wait1.innerHTML = "החיפוש ב-OpenStreetMap נכשל. בדקו את החיבור ונסו שוב."; }));
  }
  if (wantFeat) {
    const b = map.getBounds();
    const tables = org && catalogue ? catalogue.filter((c) => c.org === org).map((c) => c.l.id) : null;
    jobs.push(overlayers.findFeatures(q, { bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], tables, limit: cap("feat") })
      .then((d) => {
        if (my !== seq) return;
        if (d === null) { featDown = true; featG.parentElement.remove(); return; }
        wait2.remove();
        // an OVER whose name index is not built yet answers empty and partial: say nothing
        if (!d.results.length && d.partial) { featG.parentElement.remove(); return; }
        if (!d.results.length) { line(featG, "לא נמצאו ישויות בשם הזה בשכבות."); return; }
        for (const f of d.results) {
          const lay = catalogue && catalogue.find((c) => c.l.id === f.t);
          const title = lay ? overlayers.shortTitle(lay.l) : f.title || f.t;
          option(featG, { name: f.name, sub: `${title}${f.col ? ` · ${f.col}` : ""}`, kind: "feature", title,
            run: () => runFeature(f, lay ? lay.l : { id: f.t, title: f.title || f.t }) });
        }
        if (d.partial) line(featG, "החיפוש נקטע. נסו מילים מדויקות יותר.");
      })
      .catch(() => { if (my === seq && wait2) wait2.textContent = overlayers.pausedFor() ? "OVER עמוס כרגע. נסו שוב בעוד רגע." : "החיפוש בתוך השכבות נכשל."; }));
  }
  await Promise.all(jobs);
  if (my === seq) say(options.length === 1 ? "תוצאה אחת" : `${options.length} תוצאות`);
}
async function runFeature(f, l) {
  const ok = overlayers.isOn(l.id) || await runOver(l, { fly: false });
  if (ok === false) return;
  if (f.bbox && (f.bbox[2] - f.bbox[0] > 0.002 || f.bbox[3] - f.bbox[1] > 0.002)) {
    map.fitBounds([[f.bbox[0], f.bbox[1]], [f.bbox[2], f.bbox[3]]], { padding: 60, maxZoom: 17, pitch: map.getPitch() });
  } else hooks.goTo({ lng: f.lng, lat: f.lat, name: f.name, zoom: 17 });
}

function setScope(sc, focus) {
  scope = sc;
  if (focus) $("q").focus();
  loadData();
  update();
}

/** Open the box with a filter (the layers panel's "חיפוש שכבה", a source tag). */
export function open(sc = "all", q = "") {
  if (q) $("q").value = q;
  setScope(sc, true);
}

export function init(m, h) {
  map = m; hooks = h;
  // phones: a shorter hint that fits the box
  if (phone.matches) $("q").placeholder = "חיפוש מקום, כלי או שכבה";
  PLACEHOLDER = $("q").placeholder;
  parcels.init(m);
  const q = $("q");
  q.addEventListener("focus", () => { loadData(); if (!q.value.trim() || $("sr").hidden) update(); });
  q.addEventListener("input", () => {
    loadData();
    clearTimeout(timer);
    ++seq;
    timer = setTimeout(update, 120);
  });
  q.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if ($("sr").hidden) { update(); return; }
      if (!options.length) return;
      const d = e.key === "ArrowDown" ? 1 : -1;
      setActive(active < 0 ? (d > 0 ? 0 : options.length - 1) : (active + d + options.length) % options.length);
    } else if ((e.key === "Home" || e.key === "End") && active >= 0) {
      e.preventDefault();
      setActive(e.key === "Home" ? 0 : options.length - 1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (!$("sr").hidden) show(false); else { q.value = ""; scope = "all"; }
    } else if (e.key === "Enter" && options[active]) {
      e.preventDefault();
      options[active].el.dataset.via = "key";
      options[active].el.click();
    }
  });
  $("search").addEventListener("submit", (e) => { e.preventDefault(); submit(); });
  // a press anywhere else closes the list (the text stays)
  document.addEventListener("pointerdown", (e) => { if (!$("search").contains(e.target)) show(false); });
  // Ctrl+K (or Cmd+K) puts the cursor in the box
  addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      q.focus(); q.select();
    }
  });
  // other modules open the box with a filter without importing it
  document.addEventListener("topo:search-open", (e) => open((e.detail && e.detail.scope) || "all", (e.detail && e.detail.q) || ""));
  phone.addEventListener("change", () => { if (!$("sr").hidden) update(true); });
}
