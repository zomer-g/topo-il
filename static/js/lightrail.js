// The light rail of Jerusalem and of Gush Dan. Layers panel "הרכבת הקלה" (#ly-lrt), its filters and legend in #ly-lrt-opts,
// link key "lrt", card #lrt-card. Data: /static/data/light-rail.json (pipeline/35_light_rail.py), read on first use; the sums
// are in lrtdata.js. Never in an embed, like the other government data.
//
// Three things are told apart at once, so each has a look of its own: the line by its colour; its state by the stroke (running
// solid, being built dashed, planned dotted); under the ground by a hollow stroke in a dark frame. Lines that share a track run
// side by side. No depth is drawn or said: none is published.
import { $, UNDER_LABELS, notify } from "./util.js";
import { touch } from "./state.js";
import { addLayerIds } from "./layerpanel.js";
import { STATES, CITIES, fresh, lines, stops, toLink, fromLink, box } from "./lrtdata.js";

const SRC = "x-lrt", ST = "x-lrt-st", FONT = ["Noto Sans Regular"];
const LINES = ["x-lrt-edge", "x-lrt-band", "x-lrt-r", "x-lrt-b", "x-lrt-p", "x-lrt-u"], STOPS = ["x-lrt-pt", "x-lrt-dot", "x-lrt-nm"];
const A = (href, text) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>`;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const CREDIT = "רכבת קלה: משרד התחבורה ועיריית ירושלים, דרך גרסאות לעם; © תורמי OpenStreetMap";
const SAY = { r: "פועל", b: "בהקמה", p: "מתוכנן" }, INK = "#1d2b36", DOT = { r: "#ffffff", b: "#ffb84d", p: "#c9d1d6" };
const day = (iso) => (iso ? iso.split("-").reverse().map(Number).join(".") : "");

let map = null, hooks = {}, on = false, d = null, loading = null, v = fresh(), wait = null;

function load() {
  return loading ||= fetch("/static/data/light-rail.json?v=1").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((x) => { d = x; if (wait) { v = fromLink(wait, d); wait = null; } controls(); return d; })
    .catch((e) => { loading = null; throw e; });
}

// ---------- drawing ----------
const Z = [8, 11, 13, 15, 18], W = [1.8, 2.8, 4, 6, 10];
const curve = (f) => ["interpolate", ["linear"], ["zoom"], ...Z.flatMap((z, i) => [z, f(W[i])])];
const side = curve((w) => ["*", ["get", "o"], w + 1.6]);
const fc = (features) => ({ type: "FeatureCollection", features });
function add() {
  if (map.getSource(SRC)) return;
  map.addSource(SRC, { type: "geojson", data: fc([]), maxzoom: 16, attribution: CREDIT });
  map.addSource(ST, { type: "geojson", data: fc([]), maxzoom: 16 });
  const line = (id, filter, paint, cap = "butt") => map.addLayer({ id, type: "line", source: SRC, filter, layout: { "line-join": "round", "line-cap": cap }, paint: { "line-offset": side, ...paint } }, UNDER_LABELS);
  const is = (s) => ["==", ["get", "s"], s], deep = ["==", ["get", "u"], 1];
  line("x-lrt-edge", ["literal", true], { "line-color": ["case", deep, INK, "rgba(29,43,54,.55)"], "line-width": curve((w) => ["case", deep, w + 3.2, w + 1.6]) });
  line("x-lrt-band", ["!", is("r")], { "line-color": "#ffffff", "line-width": curve((w) => w + 0.6) });
  line("x-lrt-r", is("r"), { "line-color": ["get", "c"], "line-width": curve((w) => w) });
  line("x-lrt-b", is("b"), { "line-color": ["get", "c"], "line-width": curve((w) => w), "line-dasharray": [2, 0.9] });
  line("x-lrt-p", is("p"), { "line-color": ["get", "c"], "line-width": curve((w) => w * 0.62), "line-dasharray": [0, 2] }, "round");
  line("x-lrt-u", deep, { "line-color": "#ffffff", "line-width": curve((w) => w * 0.36) });
  const grow = (a, b, c) => ["interpolate", ["linear"], ["zoom"], 10, a, 13, b, 16, c];
  map.addLayer({ id: "x-lrt-pt", type: "circle", source: ST, minzoom: 10.5, paint: { "circle-color": ["match", ["get", "s"], "r", DOT.r, "b", DOT.b, DOT.p],
    "circle-stroke-color": INK, "circle-radius": grow(1.6, 4, 7.5), "circle-stroke-width": grow(0.8, 1.4, 2.2) } });
  map.addLayer({ id: "x-lrt-dot", type: "circle", source: ST, minzoom: 11.5, filter: deep, paint: { "circle-color": INK, "circle-radius": grow(0.8, 1.9, 3.7) } });
  map.addLayer({ id: "x-lrt-nm", type: "symbol", source: ST, minzoom: 12.8, layout: { "text-field": ["get", "n"], "text-font": FONT, "text-size": ["interpolate", ["linear"], ["zoom"], 13, 11, 16, 13.5],
    "text-variable-anchor": ["right", "left", "top", "bottom"], "text-radial-offset": 0.9, "text-max-width": 9, "symbol-sort-key": ["-", 0, ["get", "m"]] },
  paint: { "text-color": INK, "text-halo-color": "#ffffff", "text-halo-width": 1.6 } });
}
function draw() {
  if (!on || !d) return;
  add();
  map.getSource(SRC).setData(fc(lines(d, v)));
  const s = stops(d, v);
  map.getSource(ST).setData(fc(s));
  const n = $("lrt-status");
  n.textContent = s.length ? `מוצגות ${s.length} תחנות. נכון ל-${day(d.asof)}.` : "שום קו לא עובר את הסינון הזה.";
}
function set(yes) {
  on = yes;
  $("ly-lrt").checked = on;
  $("ly-lrt-opts").hidden = !on;
  if (on) {
    $("lrt-status").textContent = d ? "" : "הקווים נטענים...";
    load().then(draw).catch(() => { $("lrt-status").textContent = "הקווים לא נטענו."; if (on) notify("שכבת הרכבת הקלה לא נטענה.", { type: "error", action: { label: "ניסיון חוזר", fn: () => set(true) } }); });
    return;
  }
  for (const id of [...STOPS, ...LINES]) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of [SRC, ST]) if (map.getSource(id)) map.removeSource(id);
  hide();
}

// ---------- the panel: filters that are also the legend ----------
/** A piece of line as the map draws it, for the legend and the card */
export function sample(col, s, u) {
  const dash = { r: "", b: ' stroke-dasharray="9 4"', p: ' stroke-dasharray="0 8" stroke-linecap="round"' }[s], w = s === "p" ? 3.4 : 5;
  const path = (c, width, more = "") => `<path d="M1 6H33" stroke="${c}" stroke-width="${width}"${more}/>`;
  return `<svg class="lrt-s" viewBox="0 0 34 12" width="34" height="12" aria-hidden="true">${path(u ? INK : "#7b858c", u ? 9 : 7)}${s === "r" ? "" : path("#fff", 5.6)}${path(esc(col), w, dash)}${u ? path("#fff", 2.1) : ""}</svg>`;
}
const dot = (s, u) => `<i class="lrt-d" style="background:${DOT[s]}">${u ? "<b></b>" : ""}</i>`;
function controls() {
  const one = (l) => `<button type="button" data-l="${l.id}" title="${esc(said(l))}"><i style="background:${esc(l.col)}"></i>${esc(l.n)}</button>`;
  $("lrt-lines").innerHTML = Object.entries(CITIES).map(([c, name]) => `<div class="lrt-c" data-c="${c}"><b>${name}</b><div class="lrt-ls" role="group" aria-label="הקווים, ${name}">${d.lines.filter((l) => l.c === c).map(one).join("")}</div></div>`).join("");
  $("lrt-state").innerHTML = STATES.map(([k, n]) => `<button type="button" data-s="${k}">${sample("#4a6a7a", k, 0)}${n}</button>`).join("");
  $("lrt-legend").innerHTML = `<span>${sample("#4a6a7a", "r", 1)}מתחת לקרקע</span><span>${dot("r")}תחנה פועלת</span><span>${dot("b")}בהקמה</span><span>${dot("p")}מתוכננת</span><span>${dot("r", 1)}תחנה מתחת לקרקע</span>`;
  $("lrt-src").innerHTML = "מצב הקווים לפי: " + Object.values(d.sources).map(([t, u, at]) => A(u, t) + (at ? ` (${day(at)})` : "")).join("; ") + ".";
  panel();
}
/** "פועל: א עד ב; בהקמה: ב עד ג" */
const said = (l) => STATES.map(([s, n]) => { const p = d.parts.filter((x) => x.l === l.id && x.s === s); return p.length ? `${n}: ${p.map((x) => `${x.a} עד ${x.b}`).join(", ")}` : ""; }).filter(Boolean).join("; ");
function panel() {
  if (!d) return;
  const press = (b, yes) => { b.classList.toggle("on", yes); b.setAttribute("aria-pressed", String(yes)); };
  for (const b of $("lrt-city").children) press(b, (b.dataset.v || "") === v.c);
  for (const b of $("lrt-ground").children) press(b, (b.dataset.v || "") === v.g);
  for (const b of $("lrt-state").children) press(b, v.s.has(b.dataset.s));
  for (const b of $("lrt-lines").querySelectorAll("button")) press(b, !v.off.has(b.dataset.l));
  for (const g of $("lrt-lines").children) g.hidden = !!v.c && g.dataset.c !== v.c;
  $("lrt-all").hidden = "on" in toLink(v);
}
/** The first press on a full row shows only the one pressed; the last one turned off brings all of them back. */
function pick(all, has, key) {
  const now = all.filter(has), next = now.length === all.length ? [key] : has(key) ? now.filter((k) => k !== key) : [...now, key];
  return next.length ? next : all;
}
function changed() { panel(); draw(); hide(); touch(); }

// ---------- the card ----------
const src = (part) => part.src.map((k) => { const [t, u, at] = d.sources[k]; return A(u, t) + (at ? ` (${day(at)})` : ""); }).join("; ");
const state = (p) => (p.s === "r" ? "פועל" : SAY[p.s] + (p.y ? `, פתיחה צפויה: ${p.y}` : ""));
function row(id, part, under, place) {
  const l = d.lines.find((x) => x.id === id), p = d.parts[part];
  return `<li>${sample(l.col, p.s, under)}<div><b>${esc(l.n)}${id[0] === "L" ? ` (${id})` : ""}</b><span class="lrt-t ${p.s}">${esc(state(p))}</span>`
    + `<span>${esc(p.a)} עד ${esc(p.b)}</span><span>${place}</span>${p.t ? `<span>${esc(p.t)}</span>` : ""}<small>המצב לפי: ${src(p)}</small>`
    + `<button type="button" class="lnk" data-fit="${id}">הקו כולו במפה</button></div></li>`;
}
export function onMapClick(e) {
  hide();
  if (!on || !d || !map.getLayer("x-lrt-pt")) return false;
  const at = (r, layers) => map.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers });
  const near = (f) => { const p = map.project(f.geometry.coordinates); return Math.hypot(p.x - e.point.x, p.y - e.point.y); };
  const s = at(8, ["x-lrt-pt"]).sort((a, b) => near(a) - near(b))[0];
  let head, sub, list;
  if (s) {
    const t = d.stations[s.properties.i];
    head = t.n; sub = `תחנת רכבת קלה, ${CITIES[t.c]}`;
    list = Object.entries(t.l).map(([id, k]) => row(id, k, t.u.includes(id), t.u.includes(id) ? "התחנה מתחת לקרקע" : "התחנה מעל הקרקע"));
  } else {
    const seen = new Map();
    // all the lines shown on the track under the click, not only the one that was hit
    const hit = new Set(at(5, ["x-lrt-edge"]).map((f) => f.properties.e));
    for (const f of hit.size ? lines(d, v) : []) if (hit.has(f.properties.e) && !seen.has(f.properties.l)) seen.set(f.properties.l, f.properties);
    if (!seen.size) return false;
    const all = [...seen.values()];
    head = all.length > 1 ? "קווי רכבת קלה" : d.lines.find((l) => l.id === all[0].l).n; sub = CITIES[d.edges[all[0].e].c];
    const where = (u) => (u === 1 ? `הקטע הזה מתחת לקרקע, לפי ${A("https://www.openstreetmap.org/copyright", "OpenStreetMap")}`
      : u === 2 ? "הקטע הזה מתחת לקרקע. קצה המנהרה לא פורסם, והוא סומן כאן בהערכה, לפי התחנות" : "הקטע הזה מעל הקרקע");
    list = all.map((p) => row(p.l, p.k, p.u, where(d.edges[p.e].u)));
  }
  $("lrt-card-body").innerHTML = `<div dir="rtl"><section class="ov-sec"><b class="ov-h">${esc(head)}</b><p class="fine">${esc(sub)}</p><ul class="lrt-list">${list.join("")}</ul></section>`
    + `<p class="fine">עומק המנהרות והתחנות לא פורסם, ולכן אינו מוצג.</p></div>`;
  $("lrt-card").hidden = false;
  return true;
}
export function hide() { const c = $("lrt-card"); if (c) c.hidden = true; }

// ---------- link ----------
export const getState = () => (on ? (d ? toLink(v) : wait || { on: 1 }) : null);
export function setState(o) {
  if (d) { v = fromLink(o, d); panel(); } else wait = o;
  set(true);
}

export function init(m, h = {}) {
  map = m; hooks = h;
  addLayerIds("ly-lrt", [...LINES, ...STOPS]);
  $("ly-lrt").onchange = (e) => { set(e.target.checked); touch(); };
  const seg = (id, key) => { $(id).onclick = (e) => { const b = e.target.closest("button"); if (b && d) { v[key] = b.dataset.v || ""; changed(); if (key === "c" && v.c) fit(v.c); } }; };
  seg("lrt-city", "c"); seg("lrt-ground", "g");
  $("lrt-state").onclick = (e) => { const b = e.target.closest("button"); if (b) { v.s = new Set(pick(STATES.map(([k]) => k), (k) => v.s.has(k), b.dataset.s)); changed(); } };
  $("lrt-lines").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const all = d.lines.filter((l) => !v.c || l.c === v.c).map((l) => l.id), next = pick(all, (k) => !v.off.has(k), b.dataset.l);
    for (const k of all) if (next.includes(k)) v.off.delete(k); else v.off.add(k);
    changed();
  };
  $("lrt-all").onclick = () => { v = fresh(); changed(); };
  $("lrt-card-x").onclick = hide;
  $("lrt-card-body").onclick = (e) => { const b = e.target.closest("[data-fit]"); if (b) show(box(d, b.dataset.fit)); };
}
const show = (b) => map.fitBounds(b, { padding: hooks.pad ? hooks.pad(50) : 50, pitch: map.getPitch(), maxZoom: 15 });
/** The city picked, when none of it is in sight */
function fit(c) {
  const all = d.lines.filter((l) => l.c === c).map((l) => box(d, l.id)), at = (i, k, f) => f(...all.map((b) => b[i][k])), b = [[at(0, 0, Math.min), at(0, 1, Math.min)], [at(1, 0, Math.max), at(1, 1, Math.max)]];
  const s = map.getBounds(), p = map.getCenter();
  if (p.lng < b[0][0] || p.lng > b[1][0] || p.lat < b[0][1] || p.lat > b[1][1] || s.getEast() - s.getWest() > 1) show(b);
}

/** For the download of what the map shows (viewexport.js) */
export const forCut = () => d && ({ credit: CREDIT, features: [
  ...lines(d, v).map((f) => { const p = f.properties, l = d.lines.find((x) => x.id === p.l), k = d.parts[p.k], u = d.edges[p.e].u;
    return { type: "Feature", geometry: f.geometry, properties: { "קו": l.n, ref: l.id, "עיר": CITIES[l.c], "מצב": SAY[k.s], "מ": k.a, "עד": k.b, "פתיחה צפויה": k.y, "מתחת לקרקע": u ? 1 : 0, ...(u === 2 ? { "הערה": "קצה המנהרה הוא הערכה" } : {}), color: l.col, "נכון ל": d.asof } }; }),
  ...stops(d, v).map((f) => { const t = d.stations[f.properties.i];
    return { type: "Feature", geometry: f.geometry, properties: { "תחנה": t.n, "עיר": CITIES[t.c], "קווים": Object.entries(t.l).map(([id, k]) => `${d.lines.find((l) => l.id === id).n}: ${SAY[d.parts[k].s]}`).join("; "), "מתחת לקרקע": t.u.length ? 1 : 0, "נכון ל": d.asof } }; }),
] });
