// Data plugins (plugins/<id>.json in the public repo, checked by server/plugins.py and served
// at /api/plugins; format in plugins/README.md) and a layer from an address the viewer pastes.
//
// A plugin is data only: one source (raster or vector tiles, or a GeoJSON), up to 6 MapLibre
// layers whose paint and layout the server limited to their own type, a legend, a text-only
// card and a credit and licence. Its toggle sits in the layers panel under "תוספים", so the
// search box, the "פעילות עכשיו" chips and opacity treat it as any other layer. Link key
// "pl" (pl=on:<id>.<id>); in an embed only plugins whose licence allows it ("embed": true).
//
// A layer from an address ("ext", never in an embed): XYZ raster tiles, a WMS, or a GeoJSON,
// over https only. Nothing loads before the viewer agrees, since their browser then asks a
// server we never checked (it sees their IP address): in the panel after pasting, and from a
// link through a notice with a button. Requests go without cookies and without a referrer.
// Link key "ext" (ext=u:<address>), kept while the notice waits.
//
// A plugin under test (the lab on /plugins, never in an embed): the manifest the viewer pasted
// there sits in localStorage "topo-plugin-dev", is checked again by /api/plugins/check on every
// load, and shows in this browser only, marked "בבדיקה", in place of a plugin with the same id.
//
// Personal plugins ("התוספים שלי", managed on /plugins#mine, never in an embed): up to 20
// manifests in localStorage "topo-my-plugins", checked here in the browser (pluginrules.js),
// so neither they nor their addresses ever reach our server. They show under "תוספים" marked
// "(פרטי)", with the internal id my-<id>. One may ask for the viewer's sign-in on its own
// server (data.credentials): its GeoJSON is fetched with cookies, and its tiles go through
// map.setTransformRequest with credentials "include", only for that exact origin.
import { $, notify, UNDER_BRIDGES } from "./util.js";
import { touch } from "./state.js";
import { addLayerIds } from "./layerpanel.js";
import { extendLayers } from "./profiles.js";
import { check, myList } from "./pluginrules.js";

const EMBED = !!window.TOPO_EMBED;
const MAX_GEOJSON = 5 * 1024 * 1024;
const FONT = ["Noto Sans Regular"];
let map = null, list = [], ready = null;
const byId = new Map(), allById = new Map();   // shown here; every plugin (for the embed dialog)
const on = new Set();            // plugin ids shown
let ext = null;                  // { url, kind, host } while an outside layer is shown or waits
let extShown = false;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const srcId = (id) => "x-pl-" + id;
// a GeoJSON plugin drawn only with circles and labels is points: zoomed out they gather into
// clusters (a count in a circle of the legend's first colour), so a whole country is not a rain of dots
const clusters = (p) => p.data.type === "geojson" && p.layers.every((l) => l.type === "circle" || l.type === "symbol");
const clusterIds = (p) => (clusters(p) ? [`x-pl-${p.id}-cl`, `x-pl-${p.id}-cn`, `x-pl-${p.id}-st`, `x-pl-${p.id}-sn`] : []);
const layerIds = (p) => [...p.layers.map((_, i) => `x-pl-${p.id}-${i}`), ...clusterIds(p)];
const CLUSTER_MAX = 11;   // clusters up to this zoom, single points from the next


async function fetchGeojson(url, outside, signIn) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20000);
  try {
    // signIn: a personal plugin's own server, which needs the viewer's cookies (and may check where the request came from)
    const r = await fetch(url, { signal: ctl.signal, credentials: signIn ? "include" : outside ? "omit" : "same-origin",
      referrerPolicy: outside && !signIn ? "no-referrer" : "strict-origin-when-cross-origin" });
    if (!r.ok) throw new Error("השרת ענה " + r.status);
    if (+r.headers.get("content-length") > MAX_GEOJSON) throw new Error("הקובץ גדול מ-5 מגה-בייט");
    const text = await r.text();
    if (text.length > MAX_GEOJSON) throw new Error("הקובץ גדול מ-5 מגה-בייט");
    const j = JSON.parse(text);
    if (!j || !/^(FeatureCollection|Feature)$/.test(j.type)) throw new Error("זה לא GeoJSON");
    return j;
  } finally { clearTimeout(t); }
}

// ---------- drawing a plugin ----------
async function draw(p) {
  const id = srcId(p.id), d = p.data;
  if (map.getSource(id)) return;
  const attribution = p.source ? `<a href="${esc(p.source.url)}" target="_blank" rel="noopener">${esc(p.credit)}</a>` : esc(p.credit);
  const zooms = {};
  for (const k of ["minzoom", "maxzoom", "bounds"]) if (d[k] != null) zooms[k] = d[k];
  if (d.type === "raster") map.addSource(id, { type: "raster", tiles: [d.url], tileSize: d.tile_size || 256, attribution, ...zooms });
  else if (d.type === "vector") map.addSource(id, { type: "vector", tiles: [d.url], attribution, ...zooms });
  else {
    const data = await fetchGeojson(d.url, p.outside || /^https?:/.test(d.url), !!d.credentials);   // another site: no cookies, no referrer
    if (!on.has(p.id) && !p.outside) return;          // turned off while loading
    if (map.getSource(id)) return;
    if (clusters(p)) { stackCount(data); fcs.set(p.id, data); }
    map.addSource(id, { type: "geojson", data, attribution, ...(d.maxzoom != null ? { maxzoom: d.maxzoom } : {}),
      ...(clusters(p) ? { cluster: true, clusterMaxZoom: CLUSTER_MAX, clusterRadius: 44 } : {}) });
  }
  const before = UNDER_BRIDGES;
  // MapLibre reports a layer it rejects (a bad expression) as an "error" event, not a throw:
  // collect those, so a plugin under test says what is wrong instead of drawing nothing
  const bad = [];
  const onErr = (e) => bad.push(String(e.error?.message || e.error || e).replace(/^layers\.x-pl-[\w-]+?-(\d+)\./, "layers[$1]."));
  map.on("error", onErr);
  try {
    const single = ["!", ["has", "point_count"]];
    p.layers.forEach((l, i) => {
      const spec = { ...l, id: `x-pl-${p.id}-${i}`, source: id };
      if (d.type === "vector") spec["source-layer"] = d.source_layer;
      if (l.type === "symbol") spec.layout = { ...(l.layout || {}), "text-font": FONT };
      if (clusters(p)) spec.filter = l.filter ? ["all", single, l.filter] : single;
      // points and labels lie on top of the streets, buildings and place names; areas and lines under the names
      map.addLayer(spec, l.type === "symbol" || l.type === "circle" ? undefined : before);
    });
    if (clusters(p)) {
      const c = (p.legend && p.legend[0] && p.legend[0].color) || "#065B76";
      const [cl, cn] = clusterIds(p);
      map.addLayer({ id: cl, type: "circle", source: id, filter: ["has", "point_count"],
        paint: { "circle-color": c, "circle-opacity": 0.85, "circle-stroke-color": "#ffffff", "circle-stroke-width": 2,
          "circle-radius": ["step", ["get", "point_count"], 12, 10, 16, 50, 21, 200, 26] } });
      map.addLayer({ id: cn, type: "symbol", source: id, filter: ["has", "point_count"],
        layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": FONT, "text-size": 12, "text-allow-overlap": true },
        paint: { "text-color": "#ffffff" } });
      // several items on the very same point (a town-level place, say) look like one dot once the
      // clusters come apart: a ring with their number there, and the card lists them all
      const [st, sn] = clusterIds(p).slice(2), many = ["all", single, [">", ["get", "_n"], 1]];
      map.addLayer({ id: st, type: "circle", source: id, filter: many,
        paint: { "circle-color": "#ffffff", "circle-opacity": 0.9, "circle-stroke-color": c, "circle-stroke-width": 2.5,
          "circle-radius": ["step", ["get", "_n"], 9, 10, 11, 100, 14] } });
      map.addLayer({ id: sn, type: "symbol", source: id, filter: many,
        layout: { "text-field": ["to-string", ["get", "_n"]], "text-font": FONT, "text-size": 11, "text-allow-overlap": true, "text-ignore-placement": true },
        paint: { "text-color": c } });
    }
  } finally { map.off("error", onErr); }
  if (bad.length) { undraw(p); throw new Error(bad[0]); }
}
// _n on every point: how many items share its exact place (only shown when more than one)
function stackCount(fc) {
  const fs = fc && fc.type === "FeatureCollection" && Array.isArray(fc.features) ? fc.features : [];
  const key = (f) => (f && f.geometry && f.geometry.type === "Point" ? f.geometry.coordinates.slice(0, 2).join(",") : null);
  const n = new Map();
  for (const f of fs) { const k = key(f); if (k) n.set(k, (n.get(k) || 0) + 1); }
  for (const f of fs) { const k = key(f); if (k && n.get(k) > 1) f.properties = { ...(f.properties || {}), _n: n.get(k) }; }
}
const fcs = new Map();   // plugin id -> its GeoJSON, for the items of a ring or a cluster
function undraw(p) {
  fcs.delete(p.id);
  for (const id of layerIds(p)) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(srcId(p.id))) map.removeSource(srcId(p.id));
}

async function set(p, yes, quiet) {
  const inp = $("pl-" + p.id);
  if (yes) on.add(p.id); else on.delete(p.id);
  if (inp) inp.checked = yes;
  const opts = $("pl-" + p.id + "-opts");
  if (opts) opts.hidden = !yes;
  if (!yes) { undraw(p); hide(); return; }
  try { await draw(p); }
  catch (e) {
    on.delete(p.id);
    if (inp) inp.checked = false;
    if (opts) opts.hidden = true;
    if (!quiet || p.dev) notify(`לא הצלחנו לטעון את "${p.name}": ${e.message || e}`, { type: "error", ms: p.dev ? 15000 : undefined });
  }
}

// ---------- the panel ----------
function legendHtml(p) {
  if (!p.legend) return "";
  return `<div class="sat-classes">${p.legend.map((r) =>
    `<span><i class="pl-sw ${r.kind}" style="--c:${esc(r.color)}"></i>${esc(r.label)}</span>`).join("")}</div>`;
}
function rowFor(p, after) {
  const lab = document.createElement("label");
  lab.className = "chk";
  lab.title = p.description;
  lab.innerHTML = `<input type="checkbox" id="pl-${esc(p.id)}" data-name="${esc(p.name)}"> <span></span>`;
  lab.querySelector("span").textContent = p.name;
  const opts = document.createElement("div");
  opts.id = `pl-${p.id}-opts`;
  opts.className = "sat-opts";
  opts.hidden = true;
  const meta = [
    p.source && `מקור: <a href="${esc(p.source.url)}" target="_blank" rel="noopener">${esc(p.source.name)}</a>`,
    p.license && `רישיון: <a href="${esc(p.license_url)}" target="_blank" rel="noopener">${esc(p.license_he)}</a>`,
    p.updated && `עדכון ${esc(p.updated)}`,
    p.author && `תוסף מאת <a href="${esc(p.author.url)}" target="_blank" rel="noopener">${esc(p.author.name)}</a>`,
    p.personal && (`תוסף פרטי, שמור רק בדפדפן הזה` + (p.data.credentials ? ", נטען עם הכניסה שלכם לשרת שלו" : "")),
  ].filter(Boolean);
  opts.innerHTML = legendHtml(p) + (p.description ? `<p class="fine">${esc(p.description)}</p>` : "")
    + (meta.length ? `<p class="fine">${meta.join(" · ")}</p>` : "");
  if (after) after.after(lab, opts);
  else groupOf(p).append(lab, opts);
  lab.querySelector("input").onchange = (e) => { set(p, e.target.checked); touch(); };
  return opts;
}

// the subject group (a <details> in #layers) a plugin sits under: its own `group`, the viewer's
// own and test plugins in "השכבות שלי", anything else under science
function groupOf(p) {
  const g = p.personal || p.dev ? "mine" : p.group || "sci";
  return $("lg-" + g) || $("lg-sci");
}
function panelInit() {
  for (const p of list) rowFor(p);
  const foot = document.createElement("div");
  foot.id = "pl-foot";
  foot.innerHTML = (EMBED ? "" : `<button type="button" class="link" id="pl-ext-open" title="אריחי XYZ, WMS או GeoJSON">הוספת שכבה מכתובת אינטרנט</button>
    <form id="pl-ext-form" class="pl-ext" hidden>
      <input id="pl-ext-url" class="ov-q" type="url" dir="ltr" placeholder="https://.../{z}/{x}/{y}.png" aria-label="כתובת השכבה" required>
      <button class="btn">המשך</button>
    </form>
    <div id="pl-ext-ask" class="pl-ask" hidden></div>`)
    + (list.some((p) => p.personal) ? `<p class="fine pl-mine-note">תוספים שמסומנים "פרטי" הם התוספים שלכם: שמורים רק בדפדפן הזה, ולא נשלחים אלינו. <a href="/plugins#mine">ניהול התוספים שלי</a></p>` : "")
    + (list.some((p) => p.dev) ? `<p class="fine pl-dev-note">התוסף שמסומן "בבדיקה" הגיע ממעבדת התוספים ומוצג רק בדפדפן הזה. <a href="/plugins#lab">עריכה</a> · <button type="button" class="link" id="pl-dev-x">הסרה</button></p>` : "")
    ;   // what a plugin is: in the panel's "מקורות ותנאי שימוש" (#ly-src) and on /plugins
  $("lg-mine").appendChild(foot);
  if (EMBED) return;
  const devX = $("pl-dev-x");
  if (devX) devX.onclick = () => {
    try { localStorage.removeItem(DEV_KEY); } catch {}
    const p = list.find((q) => q.dev);
    if (p) set(p, false);
    touch();
    location.reload();
  };
  $("pl-ext-open").onclick = () => { $("pl-ext-form").hidden = false; $("pl-ext-url").focus(); };
  $("pl-ext-form").onsubmit = (e) => {
    e.preventDefault();
    const k = kindOf($("pl-ext-url").value.trim());
    if (k.err) { notify(k.err, { type: "error" }); return; }
    ask(k);
  };
}

// ---------- a layer from an address ----------
function kindOf(raw) {
  let u;
  try { u = new URL(raw); } catch { return { err: "זו לא כתובת" }; }
  if (u.protocol !== "https:") return { err: "רק כתובות https" };
  const s = u.toString().replace(/%7B/gi, "{").replace(/%7D/gi, "}");
  const q = new URLSearchParams(u.search.toLowerCase());
  if (/\{z\}/.test(s) && /\{x\}/.test(s) && /\{y\}/.test(s)) {
    if (/\.(pbf|mvt)(\?|$)/i.test(u.pathname)) return { err: "אריחים וקטוריים צריכים הגדרת סגנון, ולכן הם רק כתוסף" };
    return { url: s, kind: "xyz", host: u.hostname };
  }
  if (q.get("service") === "wms" || /\{bbox-epsg-3857\}/.test(s)) {
    if (/\{bbox-epsg-3857\}/.test(s)) return { url: s, kind: "wms", host: u.hostname };
    if (!q.get("layers")) return { err: "בכתובת WMS חסר layers=" };
    const keep = [...u.searchParams].filter(([k]) => !/^(request|bbox|width|height|srs|crs|format|transparent|service|version|styles)$/i.test(k));
    const base = u.origin + u.pathname + "?" + keep.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
    return { url: base + "&service=WMS&request=GetMap&version=1.1.1&styles=&format=image/png&transparent=true&srs=EPSG:3857&width=256&height=256&bbox={bbox-epsg-3857}", kind: "wms", host: u.hostname };
  }
  return { url: u.toString(), kind: "geojson", host: u.hostname };
}
const KIND_HE = { xyz: "אריחי תמונה", wms: "שכבת WMS", geojson: "קובץ GeoJSON" };
function ask(k) {
  const box = $("pl-ext-ask");
  box.hidden = false;
  box.innerHTML = `<p><b>${esc(KIND_HE[k.kind])} מהאתר <bdi dir="ltr">${esc(k.host)}</bdi></b></p>
    <p class="fine">לא בדקנו את השכבה הזאת. הדפדפן שלכם יפנה ישירות לשרת הזה, והוא יראה את כתובת ה-IP שלכם (בלי עוגיות). התוכן באחריות מי שמפרסם אותו. השכבה לא תוצג במפה מוטמעת.</p>
    <div class="row"><button type="button" class="btn" id="pl-ext-yes">טעינה</button><button type="button" class="btn ghost" id="pl-ext-no">ביטול</button></div>`;
  $("pl-ext-yes").onclick = () => { box.hidden = true; $("pl-ext-form").hidden = true; showExt(k); };
  $("pl-ext-no").onclick = () => { box.hidden = true; };
  $("pl-ext-yes").focus();
}
function extPlugin(k) {
  const geo = k.kind === "geojson";
  const color = "#d6336c";
  return {
    id: "ext", outside: true, name: "שכבה מהאתר " + k.host, credit: k.host,
    source: { url: new URL(k.url.replace(/\{[^}]+\}/g, "0")).origin, name: k.host },
    data: geo ? { type: "geojson", url: k.url } : { type: "raster", url: k.url, tile_size: 256 },
    layers: geo ? [
      { type: "fill", filter: ["==", ["geometry-type"], "Polygon"], paint: { "fill-color": color, "fill-opacity": 0.2 } },
      { type: "line", filter: ["!=", ["geometry-type"], "Point"], paint: { "line-color": color, "line-width": 2 } },
      { type: "circle", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-color": color, "circle-radius": 5, "circle-stroke-color": "#fff", "circle-stroke-width": 1.2 } },
    ] : [{ type: "raster", paint: { "raster-opacity": 0.85 } }],
    card: geo ? { fallback: "פריט מהשכבה", all: true } : null,
  };
}
async function showExt(k) {
  hideExt();
  ext = k;
  const p = extPlugin(k);
  try { await draw(p); }
  catch (e) { notify(`לא הצלחנו לטעון את השכבה מ-${k.host}: ${e.message || e}`, { type: "error" }); ext = null; touch(); return; }
  extShown = true;
  byId.set("ext", p);
  addLayerIds("pl-ext", layerIds(p));
  // its switch in the panel, so it has a chip, opacity and a way off
  const lab = document.createElement("label");
  lab.className = "chk";
  lab.id = "pl-ext-row";
  lab.title = k.url;
  lab.innerHTML = `<input type="checkbox" id="pl-ext" checked> <span>שכבה מהאתר <bdi dir="ltr"></bdi></span> <small class="prof-src">מכתובת</small>`;
  lab.querySelector("bdi").textContent = k.host;
  lab.querySelector("input").dataset.name = p.name;
  lab.querySelector("input").onchange = () => { hideExt(); touch(); };
  $("pl-foot").before(lab);
  $("layers").dispatchEvent(new Event("change", { bubbles: true }));
  touch();
}
function hideExt() {
  const p = byId.get("ext");
  if (p) undraw(p);
  byId.delete("ext");
  const row = $("pl-ext-row");
  if (row) row.remove();
  ext = null; extShown = false;
  hide();
}

// ---------- the click card (inside the explore panel) ----------
// "format": date / datetime (epoch ms or ISO text, shown in Israel time), round0..2
const DATE = new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric", year: "numeric" });
const DATETIME = new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
function formatted(fmt, v) {
  if (fmt === "date" || fmt === "datetime") {
    const d = new Date(typeof v === "number" || /^-?\d+$/.test(v) ? Number(v) : v);
    return isNaN(d) ? v : (fmt === "date" ? DATE : DATETIME).format(d);
  }
  const n = Number(v);
  return isNaN(n) ? v : n.toFixed(Number(fmt.slice(5)));
}
function fieldText(f, v) {
  if (v == null || v === "") return null;
  if (f.format) v = formatted(f.format, v);
  if (f.values) v = f.values[String(v)] ?? v;
  return String(v) + (f.unit ? " " + f.unit : "");
}
function linkFor(c, props) {
  if (!c.link) return "";
  let ok = true;
  const href = c.link.template.replace(/\{([^}]*)\}/g, (_, k) => {
    const v = props[k];
    if (v == null || v === "") ok = false;
    return encodeURIComponent(v ?? "").replace(/%2F/g, "/");
  });
  return ok && href.startsWith("https://") ? ` <a href="${esc(href)}" target="_blank" rel="noopener">${esc(c.link.label)}</a>` : "";
}
// a click on a cluster (explore): zoom in until it comes apart, and nothing else (main.js)
export function clusterClick(e) {
  const pad = 4, box = [[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]];
  for (const p of [...on].map((id) => byId.get(id)).filter(Boolean)) {
    const cl = clusterIds(p)[0];
    if (!cl || !map.getLayer(cl)) continue;
    const f = map.queryRenderedFeatures(box, { layers: [cl] })[0];
    if (!f) continue;
    if (f.properties.point_count <= MAX_LIST) return false;   // a small one: onMapClick lists its items
    Promise.resolve(map.getSource(srcId(p.id)).getClusterExpansionZoom(f.properties.cluster_id))
      .then((z) => map.easeTo({ center: f.geometry.coordinates, zoom: Math.min(z + 0.3, CLUSTER_MAX + 2) }))
      .catch(() => map.easeTo({ center: f.geometry.coordinates, zoom: map.getZoom() + 2 }));
    return true;
  }
  return false;
}
const MAX_LIST = 40;   // a cluster up to this many is listed on a click, a bigger one zooms in
export function onMapClick(e) {
  const pad = 6, box = [[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]];
  for (const p of [...[...on].map((id) => byId.get(id)), byId.get("ext")]) {
    if (!p || !p.card) continue;
    const [cl, , st] = clusterIds(p);
    // a cluster: exactly its items, so the card's count is the number on the circle
    const hit = cl && map.getLayer(cl) && map.queryRenderedFeatures(box, { layers: [cl] })[0];
    if (hit) {
      const n = hit.properties.point_count, at = hit.geometry.coordinates;
      Promise.resolve(map.getSource(srcId(p.id)).getClusterLeaves(hit.properties.cluster_id, MAX_LIST, 0))
        .then((fs) => showCard(p, fs, n, () => map.easeTo({ center: at, zoom: Math.max(map.getZoom() + 2, CLUSTER_MAX + 1.2) })))
        .catch(() => hide());
      return true;
    }
    // a ring of items on one spot: exactly the items at that spot
    const ring = st && map.getLayer(st) && map.queryRenderedFeatures(box, { layers: [st] })[0];
    if (ring && fcs.has(p.id)) {
      const k = ring.geometry.coordinates.map((x) => x.toFixed(5)).join(",");
      const fs = fcs.get(p.id).features.filter((f) => f.geometry && f.geometry.type === "Point"
        && f.geometry.coordinates.slice(0, 2).map((x) => x.toFixed(5)).join(",") === k);
      if (fs.length) { showCard(p, fs, fs.length, null, "באותה נקודה בדיוק. לפעמים זה מקום כללי (מרכז יישוב או רחוב) ולא כתובת מדויקת"); return true; }
    }
    const skip = new Set(clusterIds(p));
    const ids = layerIds(p).filter((id) => !skip.has(id) && map.getLayer(id) && map.getLayer(id).type !== "symbol");
    if (!ids.length) continue;
    const fs = map.queryRenderedFeatures(box, { layers: ids });
    if (!fs.length) continue;
    showCard(p, fs);
    return true;
  }
  hide();
  return false;
}
// the card of a plugin's items: the first three open, the rest folded; n = how many there are
function showCard(p, fs, n, zoom, phrase) {
  $("pl-card-body").innerHTML = cardHtml(p, fs, n, zoom, phrase);
  $("pl-card").hidden = false;
  if (zoom && $("pl-zoom")) $("pl-zoom").onclick = zoom;
}
// the card of one plugin's items as HTML (also for the rulings timeline, rulings.js)
export const whenReady = () => ready || Promise.resolve();
export function itemCard(id, fs, n, phrase) { const p = byId.get(id); return p && p.card ? cardHtml(p, fs, n, null, phrase) : ""; }
// the legal plugins drawn from one GeoJSON with dated items (group law), for the rulings timeline
export const legal = () => [...byId.values()].filter((p) => p.group === "law" && p.data && p.data.type === "geojson" && p.card && !p.dev && !p.outside);
export function data(id) {
  const p = byId.get(id);
  if (!p) return Promise.reject(new Error("אין תוסף כזה"));
  if (fcs.has(id)) return Promise.resolve(fcs.get(id));
  return fetchGeojson(p.data.url, /^https?:/.test(p.data.url), !!p.data.credentials);
}
function cardHtml(p, fs, n, zoom, phrase) {
  {
    const c = p.card, seen = new Set(), items = [];
    const MAX = MAX_LIST;
    for (const f of fs) {
      const key = JSON.stringify(f.properties);
      if (seen.has(key)) continue;
      seen.add(key);
      const pr = f.properties || {};
      const title = (c.title && pr[c.title]) || c.fallback;
      const rows = c.all
        ? Object.entries(pr).filter(([k]) => !k.startsWith("_")).slice(0, 14).filter(([, v]) => v != null && v !== "" && typeof v !== "object").map(([k, v]) => [k, String(v).slice(0, 200)])
        : c.fields.map((fd) => [fd.label, fieldText(fd, pr[fd.field])]).filter(([, v]) => v != null);
      items.push(`<b class="ov-h">${esc(title)}</b>${linkFor(c, pr)}`
        + (rows.length ? `<dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : ""));
      if (items.length === MAX) break;
    }
    const credit = p.outside
      ? `שכבה מכתובת: <span dir="ltr">${esc(p.credit)}</span>. לא נבדקה על ידינו.`
      : !p.source ? `${esc(p.name)}.`
      : `${esc(p.name)}. מקור: <a href="${esc(p.source.url)}" target="_blank" rel="noopener">${esc(p.source.name)}</a>${p.license ? `, רישיון ${esc(p.license_he)}` : ""}.`;
    // several items here (often on one town's point): say how many, the first three open, the rest folded
    const sec = (s) => `<section class="ov-sec">${s}</section>`;
    const count = n || items.length;
    const head = count > 1 ? `<p class="fine pl-many">${count} פריטים ${zoom ? "בקבוצה הזו" : phrase || "ליד המקום שנלחץ"}.${count > items.length ? ` מוצגים ${items.length}.` : ""}${zoom ? ` <button type="button" class="linkbtn" id="pl-zoom">התקרבות אליהם במפה</button>` : ""}</p>` : "";
    const rest = items.length > 3 ? `<details class="pl-more"><summary>עוד ${items.length - 3}</summary>${items.slice(3).map(sec).join("")}</details>` : "";
    return `<div dir="rtl">${head}${items.slice(0, 3).map(sec).join("")}${rest}<p class="fine">${credit}</p></div>`;
  }
}
export function hide() { const c = $("pl-card"); if (c) c.hidden = true; }

// ---------- embed dialog: plugins that an embed leaves out ----------
export function embedDropped(ids) {
  return ids.map((id) => allById.get(id)).filter((p) => p && !p.embed).map((p) => p.name);
}

// ---------- link state ----------
// pl=on:<id>.<id>
export const pl = {
  getState: () => (on.size ? { on: [...on].join(".") } : null),
  setState: async (s) => {
    await ready;
    for (const id of String(s.on || "").split(".")) {
      const p = byId.get(id);
      if (p && id !== "ext") await set(p, true, true);
    }
  },
};
// ext=u:<address>: from a link, only after the viewer agrees
export const extState = {
  getState: () => (ext ? { u: ext.url } : null),
  setState: async (s) => {
    if (EMBED || !s.u) return;
    await ready;
    const k = kindOf(String(s.u));
    if (k.err) return;
    ext = k;   // kept in the link while the notice waits
    notify(`בקישור יש שכבה מאתר אחר שלא בדקנו (${KIND_HE[k.kind]} מ-${k.host}). לטעון אותה? הדפדפן שלכם יפנה ישירות לשרת שלה.`, {
      ms: 20000,
      action: { label: "טעינת השכבה", id: "pl-ext-link", fn: () => showExt(k) },
    });
  },
};

// the plugin under test, checked again by the server (null when none, or when it no longer passes)
const DEV_KEY = "topo-plugin-dev";
async function devPlugin() {
  let raw = null;
  try { raw = localStorage.getItem(DEV_KEY); } catch {}
  if (EMBED || !raw) return null;
  try {
    const p = check(JSON.parse(raw));
    return { ...p, dev: true, embed: false, name: p.name + " (בבדיקה)" };
  } catch (e) {
    notify(`התוסף שבבדיקה לא עבר את הבדיקה: ${e.message}`, { type: "error", ms: 12000 });
    return null;
  }
}

// the viewer's own plugins, checked here; a bad one is named and skipped
function myPlugins() {
  if (EMBED) return [];
  const out = [];
  for (const raw of myList()) {
    try {
      const p = check(raw, { personal: true });
      out.push({ ...p, id: "my-" + p.id, personal: true, embed: false, name: p.name + " (פרטי)" });
    } catch (e) {
      notify(`התוסף הפרטי "${String(raw?.name || raw?.id || "?").slice(0, 40)}" לא נטען: ${e.message}`, { type: "error", ms: 12000 });
    }
  }
  return out;
}

// tiles of a personal plugin that signs in: cookies go to that plugin's own origin only
const signInOrigins = new Set();
function signInTiles(mine) {
  for (const p of mine) {
    if (!p.data.credentials || p.data.type === "geojson") continue;
    try { signInOrigins.add(new URL(p.data.url.replace(/\{[^}]*\}/g, "0")).origin); } catch {}
  }
  if (!signInOrigins.size || !map.setTransformRequest) return;
  map.setTransformRequest((url) => {
    try { if (signInOrigins.has(new URL(url).origin)) return { url, credentials: "include" }; } catch {}
    return { url };
  });
}

export function init(m) {
  map = m;
  $("pl-card-x").onclick = hide;
  const plugins = fetch("/api/plugins").then((r) => (r.ok ? r.json() : [])).catch(() => []);
  ready = Promise.all([plugins, devPlugin()]).then(([all, dev]) => {
    if (dev) all = [dev, ...all.filter((p) => p.id !== dev.id)];
    const mine = myPlugins();
    signInTiles(mine);
    all = [...mine, ...all];
    list = EMBED ? all.filter((p) => p.embed) : all;
    for (const p of all) allById.set(p.id, p);
    for (const p of list) byId.set(p.id, p);
    panelInit();
    for (const p of list) addLayerIds("pl-" + p.id, layerIds(p));
    // a profile lists the plugins that name it among its layers ("השכבות שלכם")
    if (!EMBED) extendLayers(list.flatMap((p) => (p.profiles || []).map((pr) => [pr, ["pl-" + p.id, p.name]])));
  });
  return ready;
}

/** The plugin behind a toggle and its data as drawn, for the download of what the map shows (viewexport.js). */
export function forCut(id) {
  const p = byId.get(id);
  if (!p) return null;
  const src = p.data.type === "geojson" && map.getSource(srcId(id)), d = src && src.serialize().data, F = (p.card && p.card.fields) || [];
  const fields = (q) => {
    const o = {};
    for (const [k, v] of Object.entries(q || {})) {
      if (k === "_n" || v == null || v === "") continue;
      const f = F.find((x) => x.field === k);
      o[f && !(f.label in o) ? f.label + (f.unit ? ` (${f.unit})` : "") : k] = f && f.values ? f.values[String(v)] ?? v : f && /^date/.test(f.format || "") && typeof v === "number" ? new Date(v).toISOString() : v;
    }
    return o;
  };
  return { p, features: d && typeof d === "object" ? d.features || [d] : null, fields };
}
