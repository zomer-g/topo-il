// Welfare frames: every frame supervised by the Ministry of Welfare and Social Security, as one
// layer with filters (design in docs/welfare-frames.md). Layers panel "מסגרות רווחה" (#ly-wf), its
// filters in #ly-wf-opts under it, link key "wf". Never in an embed (gov.il terms, like the
// other gov.il layers).
//
// Data: /static/data/welfare-frames.json from pipeline/22_welfare_frames.py, fetched on first use:
// compact rows (lookup lists for types, ownership, operators, religion and stream) and a line per
// settlement (population, frames, places, frames published without an address).
//
// The map: one clustered GeoJSON source. The filters rebuild the source's data in the browser
// (8,800 points), so a cluster counts only what passes. Clusters say "<n> מסגרות"; a single frame
// is coloured by audience and sized by capacity, faded where its point is a town-level stand-in.
// In explore a click on a cluster zooms in; on a frame it shows #wf-card with the frame and its
// settlement's line in words.
//
// Link: wf=on:1, or a:<audience codes joined by .>, t:<type>, o:<ownership>, org:<operator>,
// g:1|2 (boys and men / girls and women), q:<name text>. Old links pl=on:welfare-<audience>
// (the six plugins of the first version) open the layer with those audiences.
import { $ } from "./util.js";
import { touch } from "./state.js";
import { addLayerIds } from "./layerpanel.js";

const SRC = "x-wf";
const IDS = [SRC + "-cl", SRC + "-cn", SRC + "-pt", SRC + "-lb"];
const FONT = ["Noto Sans Regular"];
const CLUSTER_MAX = 11;
const URL_DATA = "/static/data/welfare-frames.json";
export const AUD = [
  ["k", "ילדים ונוער", "#e67e22"],
  ["y", "נוער וצעירים בסיכון", "#16a085"],
  ["e", "אזרחים ותיקים", "#8e44ad"],
  ["d", "אנשים עם מוגבלות", "#2e86c1"],
  ["f", "משפחה, נשים והתמכרויות", "#c2185b"],
];
const AUD_NAME = Object.fromEntries(AUD.map(([k, n]) => [k, n]));
// the first version's plugins, for old links
const OLD = { "welfare-kids": "k", "welfare-youth": "y", "welfare-elderly": "e", "welfare-disability": "d", "welfare-family": "f", "welfare-coverage": "" };
const CREDIT = 'מסגרות רווחה: <a href="https://data.gov.il/he/datasets/ministry_of_social_affairs/welfare-frames" target="_blank" rel="noopener">משרד הרווחה והביטחון החברתי</a>, דרך <a href="https://www.over.org.il/versions/7820e576-fdba-4c73-85e6-2258c125cc5b" target="_blank" rel="noopener">גרסאות לעם</a>';

let map, on = false, data = null, loading = null;
// the filter: audiences shown (all when empty), type, ownership, operator, gender, name text
const flt = { a: new Set(), t: "", o: "", org: "", g: 0, q: "" };

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const n0 = (n) => Number(n || 0).toLocaleString("he-IL");
const col = (k) => data.cols.indexOf(k);

// ---------- data ----------
function load() {
  if (!loading) loading = fetch(URL_DATA).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((d) => {
      const C = Object.fromEntries(d.cols.map((k, i) => [k, i]));
      // rows as objects once; the strings stay shared with the lookup lists
      d.rows = d.f.map((r) => ({
        lng: r[C.lng], lat: r[C.lat], id: r[C.id], name: r[C.name], a: r[C.a], t: d.types[r[C.t]] || "",
        o: d.own[r[C.o]] || "", org: d.orgs[r[C.org]] || "", cap: r[C.cap] || 0, g: r[C.g], a0: r[C.a0], a1: r[C.a1],
        rel: d.rel[r[C.rel]] || "", edu: d.edu[r[C.edu]] || "", sc: r[C.sc], addr: r[C.addr], city: r[C.city],
        auth: r[C.auth], from: r[C.from], tel: r[C.tel], ap: r[C.ap],
      }));
      d.byId = new Map(d.rows.map((r) => [r.id, r]));
      data = d;
      return d;
    })
    .catch((e) => { loading = null; throw e; });
  return loading;
}

// what passes the filter, but for one of its parts (counts for that part's own choices)
function pass(r, skip) {
  if (skip !== "a" && flt.a.size && !flt.a.has(r.a)) return false;
  if (skip !== "t" && flt.t && r.t !== flt.t) return false;
  if (skip !== "o" && flt.o && r.o !== flt.o) return false;
  if (skip !== "org" && flt.org && r.org !== flt.org) return false;
  if (skip !== "g" && flt.g && r.g !== flt.g) return false;
  if (skip !== "q" && flt.q) {
    const q = flt.q.trim();
    if (q && !(r.name.includes(q) || r.t.includes(q) || r.org.includes(q) || r.city.includes(q))) return false;
  }
  return true;
}
const filtered = () => data.rows.filter((r) => pass(r));
const isFiltered = () => !!(flt.a.size || flt.t || flt.o || flt.org || flt.g || flt.q.trim());

function geojson(rows) {
  return { type: "FeatureCollection", features: rows.map((r) => ({ type: "Feature",
    geometry: { type: "Point", coordinates: [r.lng, r.lat] },
    properties: { id: r.id, name: r.name, a: r.a, cap: r.cap, ap: r.ap } })) };
}

// ---------- the map ----------
function draw() {
  const rows = filtered();
  const src = map.getSource(SRC);
  if (src) { src.setData(geojson(rows)); return rows; }
  map.addSource(SRC, { type: "geojson", data: geojson(rows), attribution: CREDIT,
    cluster: true, clusterMaxZoom: CLUSTER_MAX, clusterRadius: 46 });
  const colour = ["match", ["get", "a"], ...AUD.flatMap(([k, , c]) => [k, c]), "#7f8c8d"];
  map.addLayer({ id: IDS[0], type: "circle", source: SRC, filter: ["has", "point_count"],
    paint: { "circle-color": "#065B76", "circle-opacity": 0.88, "circle-stroke-color": "#ffffff", "circle-stroke-width": 2,
      "circle-radius": ["step", ["get", "point_count"], 17, 20, 21, 100, 26, 400, 31] } });
  map.addLayer({ id: IDS[1], type: "symbol", source: SRC, filter: ["has", "point_count"],
    layout: { "text-field": ["format", ["get", "point_count_abbreviated"], { "font-scale": 1 }, "\n", {}, "מסגרות", { "font-scale": 0.72 }],
      "text-font": FONT, "text-size": 13, "text-line-height": 1.0, "text-allow-overlap": true },
    paint: { "text-color": "#ffffff" } });
  map.addLayer({ id: IDS[2], type: "circle", source: SRC, filter: ["!", ["has", "point_count"]],
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"],
        11, ["interpolate", ["linear"], ["get", "cap"], 0, 3.5, 20, 4.5, 100, 7, 500, 11],
        15, ["interpolate", ["linear"], ["get", "cap"], 0, 5.5, 20, 7, 100, 11, 500, 17],
        18, ["interpolate", ["linear"], ["get", "cap"], 0, 8, 20, 10, 100, 15, 500, 24]],
      "circle-color": colour,
      "circle-opacity": ["case", ["==", ["get", "ap"], 1], 0.5, 0.9],
      "circle-stroke-color": ["case", ["==", ["get", "ap"], 1], "#4d4d4d", "#ffffff"],
      "circle-stroke-width": 1.3 } });
  map.addLayer({ id: IDS[3], type: "symbol", source: SRC, minzoom: 15, filter: ["!", ["has", "point_count"]],
    layout: { "text-field": ["get", "name"], "text-font": FONT, "text-size": 11, "text-offset": [0, 1.3],
      "text-anchor": "top", "text-optional": true },
    paint: { "text-color": "#1b2631", "text-halo-color": "#ffffff", "text-halo-width": 1.4 } });
  return rows;
}
function remove() {
  for (const id of IDS) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(SRC)) map.removeSource(SRC);
}

// ---------- the panel ----------
function optionsOf(sel, key, all, list) {
  const counts = new Map();
  for (const r of data.rows) if (pass(r, key) && r[key]) counts.set(r[key], (counts.get(r[key]) || 0) + 1);
  const items = (list || [...counts.keys()]).filter((v) => counts.get(v) || v === flt[key])
    .sort((x, y) => (counts.get(y) || 0) - (counts.get(x) || 0));
  sel.innerHTML = `<option value="">${esc(all)}</option>`
    + items.map((v) => `<option value="${esc(v)}"${v === flt[key] ? " selected" : ""}>${esc(v)} (${n0(counts.get(v) || 0)})</option>`).join("");
}
function panel(rows) {
  if (!data) return;
  const cnt = {};
  for (const r of data.rows) if (pass(r, "a")) cnt[r.a] = (cnt[r.a] || 0) + 1;
  $("wf-aud").innerHTML = AUD.map(([k, n, c]) => {
    const pressed = !flt.a.size || flt.a.has(k);
    return `<button type="button" data-a="${k}" aria-pressed="${pressed}" class="${pressed ? "on" : ""}">`
      + `<i style="background:${c}"></i>${esc(n)} <small>${n0(cnt[k] || 0)}</small></button>`;
  }).join("");
  optionsOf($("wf-type"), "t", "כל סוגי המסגרות");
  optionsOf($("wf-own"), "o", "כל סוגי הבעלות", data.own);
  optionsOf($("wf-org"), "org", "כל הארגונים", data.orgs);
  for (const b of $("wf-gen").querySelectorAll("button")) b.classList.toggle("on", +b.dataset.g === flt.g);
  if ($("wf-q").value !== flt.q) $("wf-q").value = flt.q;
  const places = rows.reduce((s, r) => s + r.cap, 0);
  const hidden = Object.values(data.towns).reduce((s, t) => s + t[3], 0);
  $("wf-status").innerHTML = rows.length
    ? `מוצגות <b>${n0(rows.length)}</b>` + (isFiltered() ? ` מתוך ${n0(data.rows.length)}` : "") + " מסגרות"
      + (places ? ` (${n0(places)} מקומות)` : "") + "."
      + (isFiltered() ? "" : ` עוד ${n0(hidden)} מסגרות פורסמו בלי כתובת, והן נספרות רק בשורת היישוב שבכרטיס.`)
    : "אף מסגרת לא מתאימה לסינון הזה.";
  $("wf-clear").hidden = !isFiltered();
}
function apply() {
  if (!on || !data) return;
  const rows = draw();
  panel(rows);
  touch();
}

async function set(yes) {
  on = yes;
  $("ly-wf").checked = yes;
  $("ly-wf-opts").hidden = !yes;
  if (!yes) { remove(); hide(); return; }
  $("wf-status").textContent = "טוען את המסגרות...";
  try { await load(); }
  catch { if (on) $("wf-status").textContent = "לא היה אפשר לטעון את המסגרות. נסו שוב מאוחר יותר."; return; }
  if (!on) return;
  apply();
}

// ---------- explore ----------
export function hide() { const c = $("wf-card"); if (c) c.hidden = true; }
const box = (e, pad) => [[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]];
/** A click on a cluster zooms in to it, and nothing else (main.js calls this first). */
export function clusterClick(e) {
  if (!on || !map.getLayer(IDS[0])) return false;
  const f = map.queryRenderedFeatures(box(e, 4), { layers: [IDS[0]] })[0];
  if (!f) return false;
  Promise.resolve(map.getSource(SRC).getClusterExpansionZoom(f.properties.cluster_id))
    .then((z) => map.easeTo({ center: f.geometry.coordinates, zoom: Math.min(z + 0.3, CLUSTER_MAX + 2) }))
    .catch(() => map.easeTo({ center: f.geometry.coordinates, zoom: map.getZoom() + 2 }));
  return true;
}
function townLine(r) {
  const t = data.towns[r.city];
  if (!t) return "";
  const [pop, n, cap, hid] = t;
  const same = data.rows.filter((x) => x.city === r.city && x.t === r.t).length;
  let s = `ב${esc(r.city)} ${n0(n)} מסגרות רווחה`;
  if (cap) s += `, ${n0(cap)} מקומות`;
  if (pop && cap) s += `: ${(1000 * cap / pop).toLocaleString("he-IL", { maximumFractionDigits: 1 })} מקומות לכל 1,000 תושבים`;
  s += ".";
  if (same > 1) s += ` ${n0(same)} מהן מסוג "${esc(r.t)}".`;
  if (hid) s += ` ${n0(hid)} מהן פורסמו בלי כתובת ואינן על המפה.`;
  return s;
}
function card(r) {
  const rows = [
    ["סוג המסגרת", r.t], ["סיווג משנה", r.sc], ["קהל יעד", AUD_NAME[r.a]], ["כתובת", r.addr], ["יישוב", r.city],
    ["רשות מקומית", r.auth !== r.city ? r.auth : ""], ["קיבולת בפועל", r.cap ? `${n0(r.cap)} מקומות` : ""],
    ["מיועדת ל", r.g === 1 ? "בנים וגברים" : r.g === 2 ? "בנות ונשים" : ""],
    ["גילים", r.a1 ? `${r.a0} עד ${r.a1}` : ""], ["דת", r.rel], ["זרם", r.edu], ["בעלות", r.o], ["ארגון מפעיל", r.org],
    ["פועלת מאז", r.from], ["מספר מסגרת", r.id],
  ].filter(([, v]) => v);
  const tel = r.tel ? `<div><span>טלפון</span><b><a href="tel:${esc(r.tel.replace(/-/g, ""))}" dir="ltr">${esc(r.tel)}</a></b></div>` : "";
  return `<div dir="rtl" class="wf-c"><h4><i style="background:${(AUD.find((x) => x[0] === r.a) || [])[2]}"></i>${esc(r.name)}</h4>`
    + `<div class="wf-rows">${rows.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("")}${tel}</div>`
    + (r.ap ? `<p class="fine">המיקום משוער: הנקודה משותפת לכמה מסגרות ביישוב (כנראה מרכז היישוב או לשכת הרווחה), ולא מקום המסגרת עצמה.</p>` : "")
    + `<p class="wf-town">${townLine(r)}</p>`
    + `<p class="fine">מקור: <a href="https://data.gov.il/he/datasets/ministry_of_social_affairs/welfare-frames" target="_blank" rel="noopener">מאגר מסגרות הרווחה של משרד הרווחה ↗</a>, נכון ל-${esc(data.date.split("-").reverse().join("/"))}.</p></div>`;
}
/** In explore, a click on a frame adds its card to the explore panel. */
export function onMapClick(e) {
  if (!on || !data || !map.getLayer(IDS[2])) { hide(); return false; }
  const ids = [...new Set(map.queryRenderedFeatures(box(e, 6), { layers: [IDS[2]] }).map((f) => String(f.properties.id)))];
  const list = ids.map((id) => data.byId.get(id)).filter(Boolean);
  if (!list.length) { hide(); return false; }
  show(list, 0);
  return true;
}
/** Frames that share a point (one building, or a town stand-in) are all listed under the first. */
function show(list, i) {
  const r = list[i], el = $("wf-card");
  const more = list.length > 1
    ? `<div class="wf-more"><p>${n0(list.length)} מסגרות בנקודה הזאת:</p>`
      + list.map((x, j) => `<button type="button" data-j="${j}"${j === i ? ' aria-current="true"' : ""}>`
        + `<i style="background:${(AUD.find((a) => a[0] === x.a) || [])[2]}"></i>${esc(x.name)}<small>${esc(x.t || "")}</small></button>`).join("")
      + "</div>"
    : "";
  el.innerHTML = card(r) + more;
  el.hidden = false;
  for (const b of el.querySelectorAll(".wf-more button")) b.onclick = () => { show(list, +b.dataset.j); el.scrollIntoView({ block: "nearest" }); };
}

// ---------- link state ----------
export function getState() {
  if (!on) return null;
  const o = {};
  if (flt.a.size) o.a = AUD.map(([k]) => k).filter((k) => flt.a.has(k)).join(".");
  for (const k of ["t", "o", "org", "q"]) if (flt[k] && String(flt[k]).trim()) o[k] = String(flt[k]).trim();
  if (flt.g) o.g = flt.g;
  return Object.keys(o).length ? o : { on: 1 };
}
export function setState(s) {
  if (!$("ly-wf")) return;
  flt.a = new Set(String(s.a || "").split(".").filter((k) => AUD_NAME[k]));
  if (flt.a.size === AUD.length) flt.a.clear();
  flt.t = s.t ? String(s.t) : ""; flt.o = s.o ? String(s.o) : ""; flt.org = s.org ? String(s.org) : "";
  flt.g = s.g === 1 || s.g === 2 ? s.g : 0; flt.q = s.q ? String(s.q) : "";
  if (on) apply(); else set(true);
}

export function init(m) {
  map = m;
  addLayerIds("ly-wf", IDS);
  $("ly-wf").onchange = (e) => { set(e.target.checked); touch(); };
  $("wf-aud").onclick = (e) => {
    const b = e.target.closest("button[data-a]");
    if (!b) return;
    const k = b.dataset.a;
    // the first press on a full set shows that audience alone; after that each press adds or removes it
    if (!flt.a.size) flt.a = new Set([k]);
    else if (flt.a.has(k)) flt.a.delete(k);
    else flt.a.add(k);
    if (flt.a.size === AUD.length) flt.a.clear();
    apply();
  };
  $("wf-type").onchange = (e) => { flt.t = e.target.value; apply(); };
  $("wf-own").onchange = (e) => { flt.o = e.target.value; apply(); };
  $("wf-org").onchange = (e) => { flt.org = e.target.value; apply(); };
  $("wf-gen").onclick = (e) => { const b = e.target.closest("button[data-g]"); if (b) { flt.g = +b.dataset.g; apply(); } };
  let qt = 0;
  $("wf-q").oninput = (e) => { clearTimeout(qt); qt = setTimeout(() => { flt.q = e.target.value; apply(); }, 200); };
  $("wf-clear").onclick = () => { flt.a.clear(); flt.t = flt.o = flt.org = flt.q = ""; flt.g = 0; apply(); };
  // old links of the first version: pl=on:welfare-<audience>
  const pl = new URLSearchParams(location.search).get("pl") || "";
  const old = (pl.match(/^on:(.*)$/) || [, ""])[1].split(".").filter((id) => id in OLD);
  if (old.length && !new URLSearchParams(location.search).has("wf")) {
    const a = old.map((id) => OLD[id]);
    setState({ a: a.includes("") ? "" : a.join(".") });
  }
}

/** The frames that pass the filters, for the download of what the map shows (viewexport.js). */
export const forCut = () => (data ? { credit: CREDIT, features: filtered().map((r) => ({ type: "Feature", geometry: { type: "Point", coordinates: [r.lng, r.lat] },
  properties: { "שם": r.name, "אוכלוסייה": AUD_NAME[r.a] || "", "סוג מסגרת": r.t, "בעלות": r.o, "גוף מפעיל": r.org, "מקומות": r.cap, "כתובת": r.addr || "", "יישוב": r.city || "", "טלפון": r.tel || "", "מיקום משוער": !!r.ap, id: r.id } })) } : null);
