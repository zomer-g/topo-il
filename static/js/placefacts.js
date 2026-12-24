// The place under an explore click, in the point card: settlement (and regional council),
// the nearest street address, gush and helka, and the CBS statistical area.
// One light request per click, straight from the browser to OVER:
//   GET /api/nadlan/point?lat=&lon=&deals=false&stat_area=true&limit=1
// (the parcel under the point, or the nearest within 150 m, with its addresses, streets and
// stat area; no deals, crime or medians, which the full parcel card fetches on demand).
// Cached per point (about 1 m), an older request is aborted by a newer click, and nothing is
// asked while the map only moves. No parcel, the sea, or an error: the block stays hidden.
// Never in an embed (OVER is not shown there). localStorage "bld-api" points it at another OVER.
import { $ } from "./util.js";

const OVER = localStorage.getItem("bld-api") || "https://www.over.org.il";
const NEAR_M = 30;      // a parcel farther than this from the click is not "here"
const ADDR_M = 80;      // the nearest address must be this close to be named
const cache = new Map();
let ctl = null, onMore = null, onPlace = null;
let cur = null;   // the parcel id shown ("gush-helka"), for the full card

export function init(opts) { onMore = opts.more; onPlace = opts.place; $("pf-more").onclick = () => cur && onMore && onMore(cur); }

export function clear() {
  if (ctl) ctl.abort();
  ctl = null; cur = null;
  $("pt-place").hidden = true;
  if (onPlace) onPlace(null);
}

export async function at(ll) {
  clear();
  if (onPlace) onPlace(ll);      // at once: it needs neither OVER nor a registered parcel
  const key = `${ll.lat.toFixed(5)},${ll.lng.toFixed(5)}`;
  let d = cache.get(key);
  if (d === undefined) {
    const my = (ctl = new AbortController());
    try {
      const r = await fetch(`${OVER}/api/nadlan/point?lat=${ll.lat.toFixed(6)}&lon=${ll.lng.toFixed(6)}&deals=false&stat_area=true&limit=1`,
        { signal: my.signal, credentials: "omit" });
      d = r.ok ? ((await r.json()).data || [])[0] || null : null;
    } catch (e) { if (my.signal.aborted) return; d = null; }
    if (my !== ctl) return;
    ctl = null;
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    cache.set(key, d);
  }
  show(d, ll);
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// metres between two points (equirectangular, fine at these distances)
function dist(a, b) {
  const k = Math.PI / 180, x = (b.lng - a.lng) * k * Math.cos(((a.lat + b.lat) / 2) * k), y = (b.lat - a.lat) * k;
  return Math.hypot(x, y) * 6371000;
}

function show(d, ll) {
  const box = $("pt-place");
  if (!d || !d.identity) return;
  const id = d.identity, s = id.settlement || {};
  // the sea and the lakes are registered parcels too ("ים התיכון", no settlement code)
  if (s.code == null && /^(ים|ימת) /.test(s.name || "")) return;
  const here = !(id.distance_m > NEAR_M);
  const rows = [];
  const council = id.region && id.region.reg_mun;
  const place = [s.name && esc(s.name.replace(/\s*-\s*/g, "-")), council && council !== s.name ? `מועצה אזורית ${esc(council)}` : ""].filter(Boolean).join(" · ");
  if (here) {
    // the address nearest to the click, else the parcel's streets
    let best = null, bd = Infinity;
    for (const a of id.addresses || []) {
      if (a.lat == null || !a.street) continue;
      const m = dist(ll, { lat: a.lat, lng: a.lon });
      if (m < bd) { bd = m; best = a; }
    }
    if (best && bd <= ADDR_M) {
      const others = new Set((id.addresses || []).map((a) => `${a.street} ${a.house ?? ""}`)).size - 1;
      rows.push(["כתובת", `${esc(`${best.street} ${best.house ?? ""}${best.suffix || ""}`.trim())}` +
        (others > 0 ? ` <small>(ועוד <bdi>${others}</bdi> בחלקה)</small>` : "")]);
      if (best.neighbourhood) rows.push(["שכונה", esc(best.neighbourhood)]);
    } else if (id.streets && id.streets.length) {
      rows.push(["רחוב", esc(id.streets.slice(0, 2).join(", ")) + (id.streets.length > 2 ? ` <small>(ועוד <bdi>${id.streets.length - 2}</bdi>)</small>` : "")]);
    }
    rows.push(["גוש / חלקה", `<bdi>${esc(id.gush)}${id.gush_suffix ? "/" + esc(id.gush_suffix) : ""}</bdi> / <bdi>${esc(id.helka)}</bdi>`]);
    const sa = d.stat_area;
    // only in cities split into CBS quarters: elsewhere a village or a regional council is
    // one area numbered 1, which says nothing (open desert came out as "1, residential")
    if (sa && sa.code && sa.rova != null) rows.push(["אזור סטטיסטי", `<bdi>${esc(sa.code)}</bdi>` + (sa.main_function ? ` <small>(${esc(sa.main_function)})</small>` : "")]);
  }
  if (!place && !rows.length) return;
  $("pf-name").innerHTML = place;
  $("pf-name").hidden = !place;
  $("pf-rows").innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
  $("pf-rows").hidden = !rows.length;
  cur = here ? id.gp_key || `${id.gush}-${id.helka}` : null;
  $("pf-more").hidden = !cur;
  box.hidden = false;
}
