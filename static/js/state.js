import { toast, notify } from "./util.js";

// View state in the URL, so a link (or a reload) shows what was on screen.
//
// The camera stays in MapLibre's own "#map=" hash. Everything else goes in the
// query string, kept live with history.replaceState:
//   ?m=ride&b=sat&l=ch3&x=2&cam=1&ride=a:31.77812,35.23571;b:31.8,35.3;u:1;r:2
// Top-level keys belong to main.js (mode, base map, layers, exaggeration...).
// Each registered module gets one parameter named after it, holding its
// getState() object as "key:value" pairs joined by ";".
//
// Values a module may put in its object:
//   number, boolean (sent as 1/0), short string, point {lng, lat}
//   (sent as "lat,lng" at 5 decimals), or an array of points ("lat,lng_lat,lng").
// setState() receives them decoded: numbers, strings, points and point arrays.
// A one-element point array comes back as a single point; use list() to normalise.

const mods = new Map();   // key -> { mod, mode }
let globals = null;       // { get, set } from main.js
let live = false, timer = 0, last = "";

/** Register a module. mode: true means it is a map mode, saved only while active. */
export function register(key, mod, { mode = false } = {}) { mods.set(key, { mod, mode }); }
export function registerGlobals(get, set) { globals = { get, set }; }
// a module can add a sentence to the "link copied" notice (tracks.js: imported files are simplified)
const notes = [];
export function addShareNote(fn) { notes.push(fn); }

// ---------- encoding ----------
const isPt = (v) => v && typeof v === "object" && Number.isFinite(v.lng) && Number.isFinite(v.lat);
const ptStr = (p) => +p.lat.toFixed(5) + "," + +p.lng.toFixed(5);
const PT = /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/;
const NUM = /^-?\d+(\.\d+)?$/;

function encVal(v) {
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "number") return String(+v.toFixed(4));
  if (isPt(v)) return ptStr(v);
  if (Array.isArray(v)) return v.filter(isPt).map(ptStr).join("_");
  return encodeURIComponent(String(v));
}
function decVal(s) {
  if (PT.test(s)) { const [lat, lng] = s.split(",").map(Number); return { lng, lat }; }
  if (s.includes("_") && s.split("_").every((x) => PT.test(x))) return s.split("_").map(decVal);
  if (NUM.test(s)) return +s;
  return decodeURIComponent(s);
}
const keep = (v) => v != null && v !== "" && !(typeof v === "number" && !Number.isFinite(v)) && !(Array.isArray(v) && !v.length);

/** A module object as one parameter value: "k:v;k:v". */
export function encodeObj(o) {
  return Object.entries(o).filter(([, v]) => keep(v)).map(([k, v]) => k + ":" + encVal(v)).join(";");
}
export function decodeObj(s) {
  const o = {};
  for (const part of (s || "").split(";")) {
    const i = part.indexOf(":");
    if (i > 0) o[part.slice(0, i)] = decVal(part.slice(i + 1));
  }
  return o;
}
/** A point or point array as an array. */
export const list = (v) => (Array.isArray(v) ? v : isPt(v) ? [v] : []);

// ---------- reading and writing the URL ----------
function query() {
  const parts = [];
  const g = globals ? globals.get() : {};
  for (const [k, v] of Object.entries(g)) if (keep(v)) parts.push(k + "=" + encVal(v));
  for (const [key, { mod, mode }] of mods) {
    if (mode && g.m !== key && !(key === "explore" && !g.m)) continue;
    let o = null;
    try { o = mod.getState && mod.getState(); } catch (e) { console.warn("getState", key, e); }
    if (!o) continue;
    const s = encodeObj(o);
    if (s) parts.push(key + "=" + s);
  }
  return parts.join("&");
}

/** The link for the current view. */
export function url() {
  const q = query();
  return location.origin + location.pathname + (q ? "?" + q : "") + location.hash;
}

function write() {
  timer = 0;
  if (!live) return;
  const q = query();
  if (q === last) return;
  last = q;
  // MapLibre's hash code rewrites only the "#..." part, so the two do not fight
  history.replaceState(history.state, "", location.pathname + (q ? "?" + q : "") + location.hash);
}
/** Ask for the URL to be brought up to date (debounced). Modules may call it after async changes. */
export function touch() { if (live && !timer) timer = setTimeout(write, 250); }

/** Old flight links: ?fly=lat,lng;lat,lng&h=..&v=..&look=..&at=..&tilt=..&loop=1 */
function legacy(q) {
  const fly = q.get("fly");
  if (!fly) return null;
  const p = fly.split(";").filter((s) => PT.test(s)).map(decVal);
  const o = { p };
  for (const k of ["h", "v", "tilt"]) if (q.get(k)) o[k] = +q.get(k);
  if (q.get("look")) o.look = q.get("look");
  if (q.get("at") && PT.test(q.get("at"))) o.at = decVal(q.get("at"));
  if (q.get("loop") === "1") o.loop = 1;
  return { m: "flight", flight: o };
}

/**
 * Apply the state in the URL, then keep the URL live.
 * ctx.camera tells modules whether the link carried a camera (#map=), so they
 * should not move it (e.g. ride does not zoom to the route).
 */
export async function restore(ctx = {}) {
  const q = new URLSearchParams(location.search);
  const old = legacy(q);
  const g = {};
  if (old) g.m = old.m;
  else for (const [k, v] of q) if (!mods.has(k)) g[k] = decVal(v);
  try { globals && (await globals.set(g)); } catch (e) { console.warn("restore globals", e); }
  for (const [key, { mod, mode }] of mods) {
    const raw = old ? (key === "flight" ? old.flight : null) : q.get(key) && decodeObj(q.get(key));
    if (!raw || !mod.setState) continue;
    if (mode && (g.m || "explore") !== key) continue;
    try { await mod.setState(raw, ctx); } catch (e) { console.warn("setState", key, e); }
  }
  live = true;
  write();
  const map = ctx.map;
  if (map) { map.on("moveend", touch); map.on("idle", touch); }
  for (const ev of ["click", "input", "change", "pointerup", "keyup"]) document.addEventListener(ev, touch, true);
}

/** Copy (or on phones, share) the link to the current view. */
export async function share() {
  if (timer) { clearTimeout(timer); write(); }
  const u = url();
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    try { await navigator.share({ title: document.title, url: u }); return; }
    catch (e) { if (e.name === "AbortError") return; }
  }
  const extra = notes.map((f) => f()).filter(Boolean).join(" ");
  // the notice also offers the iframe code for this view (embedcode.js)
  const action = { label: "קוד להטמעה באתר", id: "toast-embed", fn: () => document.dispatchEvent(new CustomEvent("topo:embed-open")) };
  try { await navigator.clipboard.writeText(u); toast("הקישור הועתק" + (extra ? ". " + extra : ""), { type: "success", ms: extra ? 8000 : 6000, action }); }
  catch {
    // no clipboard (in-app browsers, an insecure page): the link in the notice, selected, to copy by hand
    notify("הקישור לתצוגה הזאת:", { ms: 20000, field: u });
    const f = document.querySelector("#toast .t-field");
    if (f) { f.focus(); f.select(); }
    let ok = false;
    try { ok = document.execCommand("copy"); } catch {}
    if (ok) toast("הקישור הועתק" + (extra ? ". " + extra : ""), { type: "success", ms: extra ? 8000 : 6000, action });
  }
}
