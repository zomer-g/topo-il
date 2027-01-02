// The plugin manifest check, in the browser: the same rules as server/plugins.py (keep the
// two in step), so a personal plugin ("התוספים שלי") is checked without its address ever
// reaching our server. Returns the cleaned manifest, or throws an Error with the first problem.
//
// personal: a plugin kept in one browser only (localStorage "topo-my-plugins"), never public
// and never in an embed. It may skip author, source and licence, may carry a key or token in
// its address (it stays in that browser), may read http://localhost, and may ask for the viewer's sign-in on its own
// server: data.credentials true sends that server's cookies with every request to it.

export const LICENSES = {
  "public-domain": { embed: true, he: "נחלת הכלל" },
  "CC0-1.0": { embed: true, he: "CC0" },
  "CC-BY-4.0": { embed: true, he: "CC BY 4.0" },
  "CC-BY-SA-4.0": { embed: true, he: "CC BY-SA 4.0" },
  "ODbL-1.0": { embed: true, he: "ODbL" },
  "data.gov.il": { embed: true, he: "תנאי השימוש של data.gov.il" },
  "gov.il": { embed: false, he: "תנאי השימוש של gov.il" },
  "CC-BY-NC-4.0": { embed: false, he: "CC BY-NC 4.0" },
  "CC-BY-NC-SA-4.0": { embed: false, he: "CC BY-NC-SA 4.0" },
  permission: { embed: false, he: "באישור בעל הנתונים" },
};
const TYPES = new Set(["raster", "vector", "geojson"]);
const LAYER_TYPES = new Set(["fill", "line", "circle", "symbol", "fill-extrusion", "heatmap", "raster"]);
const SYMBOL_OK = new Set(["symbol-placement", "symbol-spacing", "symbol-sort-key", "symbol-z-order", "symbol-avoid-edges", "visibility"]);
const SYMBOL_BAD = /^(icon-|text-font$)/;
const LAYER_KEYS = new Set(["type", "paint", "layout", "filter", "minzoom", "maxzoom"]);
const TOP_KEYS = new Set(["id", "name", "description", "tags", "author", "source", "license", "license_url", "credit", "embed",
  "data", "layers", "legend", "card", "profiles", "group", "updated"]);
const GROUPS = new Set(["terrain", "hike", "live", "city", "agri", "water", "sat", "law", "sci"]);   // the layers pane subject a plugin sits under
const PROFILES = new Set(["ride", "tree", "agri", "hydro", "hike", "plan", "edu", "geo", "eco", "avi", "law", "welfare", "env", "war", "jlm", "crime", "arch", "transit"]);
const FORMATS = new Set(["date", "datetime", "round0", "round1", "round2"]);
const SECRET = /[?&](key|apikey|api_key|token|access_token|secret|sig|signature)=/i;
const ID = /^[a-z0-9][a-z0-9-]{2,39}$/;
const FIELD = /^[\w:.\-]{1,60}$/;
const COLOR = /^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8}|rgba?\([\d\s.,%]+\))$/;
export const MAX_FILE = 64 * 1024;

const bad = (msg) => { throw new Error(msg); };
const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
const extra = (o, keys) => Object.keys(o).filter((k) => !keys.has(k));

function https(u, what, { template = false, personal = false } = {}) {
  if (typeof u !== "string" || u.length > (personal ? 2000 : 500)) bad(`${what}: a URL of up to ${personal ? 2000 : 500} characters`);
  let p;
  try { p = new URL(u.replace(/\{[^}]*\}/g, "0")); } catch { bad(`${what}: https only (${u})`); }
  // a personal plugin may also read a server on the viewer's own computer (e.g. QGIS Server)
  const local = personal && p.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(p.hostname);
  if ((p.protocol !== "https:" && !local) || !p.hostname) bad(`${what}: https only (${u})`);
  if (!personal && SECRET.test(u)) bad(`${what}: no keys or tokens in a public file`);
  if (template && !((u.includes("{z}") && u.includes("{x}") && u.includes("{y}")) || u.includes("{bbox-epsg-3857}")))
    bad(`${what}: a tile template needs {z}, {x} and {y} (or {bbox-epsg-3857} for WMS)`);
  return u;
}
function text(v, what, n, need = true) {
  if (v == null && !need) return null;
  if (typeof v !== "string" || !v.trim() || v.length > n) bad(`${what}: text of up to ${n} characters`);
  if (v.includes("<") || v.includes("\u2014")) bad(`${what}: plain text (no HTML, no em dash)`);
  return v.trim();
}
function num(v, what, lo, hi) {
  if (typeof v !== "number" || !(v >= lo && v <= hi)) bad(`${what}: a number from ${lo} to ${hi}`);
  return v;
}
function layer(i, l, dtype) {
  const what = `layers[${i}]`;
  if (!isObj(l) || extra(l, LAYER_KEYS).length) bad(`${what}: only ${[...LAYER_KEYS].sort().join(", ")}`);
  const t = l.type;
  if (!LAYER_TYPES.has(t) || (t === "raster") !== (dtype === "raster")) bad(`${what}: type ${JSON.stringify(t)} does not fit a ${dtype} source`);
  for (const part of ["paint", "layout"]) {
    const props = l[part] ?? {};
    if (!isObj(props)) bad(`${what}.${part}: an object`);
    for (const [k, v] of Object.entries(props)) {
      const ok = k.startsWith(t + "-") || k === "visibility" || (t === "symbol" && (k.startsWith("text-") || SYMBOL_OK.has(k)));
      if (!ok || (t === "symbol" && SYMBOL_BAD.test(k))) bad(`${what}.${part}: '${k}' is not allowed on a ${t} layer`);
      if (k.includes("image") || k.includes("pattern")) bad(`${what}.${part}: '${k}': no images or patterns`);
      if (JSON.stringify(v).length > 4000) bad(`${what}.${part}.${k}: too long`);
    }
  }
  if ("filter" in l && !Array.isArray(l.filter)) bad(`${what}.filter: an expression`);
  for (const z of ["minzoom", "maxzoom"]) if (z in l) num(l[z], `${what}.${z}`, 0, 22);
  return l;
}

export function check(m, { personal = false } = {}) {
  if (!isObj(m)) bad("a JSON object");
  const ex = extra(m, TOP_KEYS);
  if (ex.length) bad(`unknown keys: ${ex.sort().join(", ")}`);
  if (typeof m.id !== "string" || !ID.test(m.id)) bad("id: 3-40 of a-z, 0-9 and -");
  const out = { id: m.id, name: text(m.name, "name", 60) };
  out.description = text(m.description, "description", 400, !personal) || "";
  const tags = m.tags ?? [];
  if (!Array.isArray(tags) || tags.length > 12) bad("tags: up to 12");
  out.tags = tags.map((t) => text(t, "tags", 30));
  const who = (v, what) => {
    if (v == null && personal) return null;
    if (!isObj(v)) bad(`${what}: {name, url}`);
    return { name: text(v.name, `${what}.name`, what === "source" ? 120 : 80), url: https(v.url, `${what}.url`) };
  };
  out.author = who(m.author, "author");
  out.source = who(m.source, "source");
  if (m.license == null && personal) { out.license = null; out.license_he = null; out.license_url = null; }
  else {
    if (!(m.license in LICENSES)) bad(`license: one of ${Object.keys(LICENSES).sort().join(", ")}`);
    out.license = m.license;
    out.license_he = LICENSES[m.license].he;
    out.license_url = https(m.license_url, "license_url");
  }
  out.credit = text(m.credit, "credit", 120, !personal) || out.name;
  const want = m.embed ?? false;
  if (typeof want !== "boolean") bad("embed: true or false");
  out.embed = !personal && want && !!LICENSES[m.license]?.embed;
  if (m.updated != null) {
    if (typeof m.updated !== "string" || !/^\d{4}-\d{2}(-\d{2})?$/.test(m.updated)) bad("updated: YYYY-MM or YYYY-MM-DD");
    out.updated = m.updated;
  }
  const prof = m.profiles ?? [];
  if (!Array.isArray(prof) || prof.some((p) => !PROFILES.has(p))) bad(`profiles: some of ${[...PROFILES].sort().join(", ")}`);
  out.profiles = prof;
  if (m.group != null) {
    if (!GROUPS.has(m.group)) bad(`group: one of ${[...GROUPS].sort().join(", ")}`);
    out.group = m.group;
  }

  const d = m.data;
  if (!isObj(d) || !TYPES.has(d.type)) bad(`data.type: one of ${[...TYPES].sort().join(", ")}`);
  const dt = d.type;
  const allowed = new Set(["type", "url", "minzoom", "maxzoom", "bounds", ...(dt === "raster" ? ["tile_size"] : []),
    ...(dt === "vector" ? ["source_layer"] : []), ...(personal ? ["credentials"] : [])]);
  const exd = extra(d, allowed);
  if (exd.length) bad(`data: only ${[...allowed].sort().join(", ")} for ${dt}`);
  const dd = { type: dt };
  if (dt === "geojson" && typeof d.url === "string" && !/^https?:/.test(d.url)) {
    if (personal) bad("data.url: https://... (a file in plugins/data is only for public plugins)");
    if (!/^data\/[\w.-]+\.geojson$/.test(d.url)) bad("data.url: https://... or data/<name>.geojson");
    dd.url = "/plugins/" + d.url;   // the server checks that the file exists
  } else dd.url = https(d.url, "data.url", { template: dt !== "geojson", personal });
  if (dt === "vector") {
    if (typeof d.source_layer !== "string" || !FIELD.test(d.source_layer)) bad("data.source_layer: the layer name inside the tiles");
    dd.source_layer = d.source_layer;
  }
  if (dt === "raster") {
    dd.tile_size = d.tile_size ?? 256;
    if (dd.tile_size !== 256 && dd.tile_size !== 512) bad("data.tile_size: 256 or 512");
  }
  for (const z of ["minzoom", "maxzoom"]) if (z in d) dd[z] = num(d[z], "data." + z, 0, 22);
  if ("bounds" in d) {
    const b = d.bounds;
    if (!(Array.isArray(b) && b.length === 4 && b.every((x) => typeof x === "number") && -180 <= b[0] && b[0] < b[2] && b[2] <= 180 && -90 <= b[1] && b[1] < b[3] && b[3] <= 90))
      bad("data.bounds: [west, south, east, north]");
    dd.bounds = b;
  }
  if ("credentials" in d) {
    if (typeof d.credentials !== "boolean") bad("data.credentials: true or false");
    if (d.credentials) dd.credentials = true;
  }
  out.data = dd;

  const layers = m.layers || (dt === "raster" ? [{ type: "raster" }] : null);
  if (!Array.isArray(layers) || layers.length < 1 || layers.length > 6) bad("layers: 1 to 6 MapLibre layers");
  out.layers = layers.map((l, i) => layer(i, l, dt));

  if (m.legend != null) {
    if (!Array.isArray(m.legend) || m.legend.length > 20) bad("legend: up to 20 rows of {color, label, kind}");
    out.legend = m.legend.map((r) => {
      if (!isObj(r) || !COLOR.test(String(r.color ?? "")) || !["fill", "line", "circle"].includes(r.kind ?? "fill"))
        bad("legend: each row {color: #rrggbb, label, kind: fill | line | circle}");
      return { color: r.color, label: text(r.label, "legend.label", 60), kind: r.kind ?? "fill" };
    });
  }
  const c = m.card;
  if (c != null) {
    if (dt === "raster") bad("card: only vector and geojson layers have features to show");
    if (!isObj(c) || extra(c, new Set(["title", "fallback", "fields", "link"])).length) bad("card: {title, fallback, fields, link}");
    const card = {};
    if ("title" in c) {
      if (!FIELD.test(String(c.title))) bad("card.title: a property name");
      card.title = c.title;
    }
    card.fallback = text(c.fallback, "card.fallback", 60, false) || out.name;
    const fields = c.fields ?? [];
    if (!Array.isArray(fields) || fields.length > 20) bad("card.fields: up to 20");
    card.fields = fields.map((f) => {
      if (!isObj(f) || !FIELD.test(String(f.field ?? "")) || extra(f, new Set(["field", "label", "unit", "values", "format"])).length)
        bad("card.fields: each {field, label, unit?, values?, format?}");
      const row = { field: f.field, label: text(f.label, "card.fields.label", 40) };
      if ("unit" in f) row.unit = text(f.unit, "card.fields.unit", 12);
      if ("format" in f) {
        if (!FORMATS.has(f.format)) bad(`card.fields.format: one of ${[...FORMATS].sort().join(", ")}`);
        row.format = f.format;
      }
      if ("values" in f) {
        if (!isObj(f.values) || Object.keys(f.values).length > 60) bad("card.fields.values: {value: text}, up to 60");
        row.values = Object.fromEntries(Object.entries(f.values).map(([k, t]) => [String(k), text(t, "card.fields.values", 60)]));
      }
      return row;
    });
    if ("link" in c) {
      const l = c.link;
      if (!isObj(l) || typeof l.template !== "string" || !/^https:\/\/[^\s<>"']+$/.test(l.template)) bad("card.link: {template: https://...{field}..., label}");
      for (const [, k] of l.template.matchAll(/\{([^}]*)\}/g)) if (!FIELD.test(k)) bad("card.link: {field} names only");
      card.link = { template: l.template, label: text(l.label, "card.link.label", 40) };
    }
    out.card = card;
  }
  return out;
}

// ---------- the personal list, in this browser only ----------
export const MY_KEY = "topo-my-plugins";
export const MY_MAX = 20;
export function myList() {
  try {
    const a = JSON.parse(localStorage.getItem(MY_KEY) || "[]");
    return Array.isArray(a) ? a.filter(isObj) : [];
  } catch { return []; }
}
export function mySave(list) {
  localStorage.setItem(MY_KEY, JSON.stringify(list.slice(0, MY_MAX)));
}
