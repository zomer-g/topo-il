// The embedded map (/embed, an iframe on other sites; docs/plugins-embed-research.md).
// A module in the head of /embed only, before main.js (modules run in page order), so it
// trims the link (embedrules.js) before the map reads it. Whatever is left out is dropped
// quietly; "מפה לעם ↗" opens the full view. No Google Analytics (analytics.js is not on
// the page), no profile.
import { trim } from "./embedrules.js";

window.TOPO_EMBED = true;
document.documentElement.classList.add("embed");

const { qs } = trim(location.search);
history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
// no camera in the link: the whole country, as for any link with a query
if (!location.search && location.hash.length < 4) history.replaceState(null, "", location.pathname + "?b=terrain");

// the way out to the full site: the trimmed link, live (the viewer may have moved)
function fullUrl() {
  const q = new URLSearchParams(location.search);
  if (q.get("b") === "terrain" && [...q.keys()].length === 1) q.delete("b");
  const s = q.toString().replace(/%3A/gi, ":").replace(/%2C/gi, ",").replace(/%3B/gi, ";");
  return "https://omap.org.il/" + (s ? "?" + s : "") + location.hash;
}
function link(id, html, title) {
  const a = document.createElement("a");
  a.id = id;
  a.target = "_blank";
  a.rel = "noopener";
  if (title) a.title = title;
  a.innerHTML = html;
  a.href = fullUrl();
  const fresh = () => (a.href = fullUrl());
  a.addEventListener("pointerdown", fresh);
  a.addEventListener("focus", fresh);
  document.body.appendChild(a);
}
function ui() {
  link("embed-brand", '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 20 9 7l4 7 3-4 6 10z"/></svg><span>מפה לעם</span><span aria-hidden="true">↗</span>',
    "פתיחת התצוגה הזאת באתר מפה לעם");
  // too small to be a map: a plain way out instead (the credits would not fit)
  link("embed-small", "פתיחת המפה במפה לעם ↗");
}
if (document.body) ui(); else document.addEventListener("DOMContentLoaded", ui);

// "tap=1" (app.py keeps maplibre and main.js in <template id="embed-later">): a still
// hillshade of the view from a few of our own DEM tiles, and the map loads on a click
const later = document.getElementById("embed-later");
if (later) poster(later);

function poster(tpl) {
  const box = document.createElement("div");
  box.id = "embed-poster";
  box.innerHTML = `<canvas aria-hidden="true"></canvas>
    <button type="button" id="embed-go"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>הצגת המפה</button>
    <span class="cr">גבהים: המרכז למיפוי ישראל</span>`;
  document.body.appendChild(box);
  hillshade(box.querySelector("canvas")).catch(() => box.classList.add("plain"));
  const go = box.querySelector("#embed-go");
  go.addEventListener("click", () => {
    box.remove();
    // classic scripts in order, then the map's module
    const srcs = [...tpl.content.querySelectorAll("script[src]")];
    const next = (i) => {
      if (i >= srcs.length) return;
      const s = document.createElement("script");
      if (srcs[i].type) s.type = srcs[i].type;
      s.src = srcs[i].getAttribute("src");
      s.onload = () => next(i + 1);
      document.body.appendChild(s);
    };
    next(0);
  }, { once: true });
}

// the camera's area (#map=zoom/lat/lng/...) shaded from the Terrarium tiles, seen from above
async function hillshade(cv) {
  const m = /^#map=([\d.]+)\/([\d.-]+)\/([\d.-]+)/.exec(location.hash);
  if (!m) throw new Error("no camera");
  const W = cv.width = Math.min(innerWidth, 1600), H = cv.height = Math.min(innerHeight, 1200);
  const meta = await (await fetch("/api/meta")).json();
  const lat = +m[2], lng = +m[3];
  let z = +m[1], tz = Math.max(5, Math.min(meta.maxzoom || 13, Math.floor(z)));
  // at most 12 tiles: a lower tile zoom drawn larger
  const span = (t) => Math.ceil(W / 512 / 2 ** (z - t) + 1) * Math.ceil(H / 512 / 2 ** (z - t) + 1);
  while (tz > 5 && span(tz) > 12) tz--;
  const k = 2 ** (z - tz), n = 2 ** tz;
  const wx = (lng + 180) / 360 * n * 512;
  const s = Math.sin(lat * Math.PI / 180);
  const wy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n * 512;
  const x0 = wx - W / 2 / k, y0 = wy - H / 2 / k;
  const ctx = cv.getContext("2d");
  const jobs = [];
  for (let ty = Math.floor(y0 / 512); ty <= Math.floor((y0 + H / k) / 512); ty++)
    for (let tx = Math.floor(x0 / 512); tx <= Math.floor((x0 + W / k) / 512); tx++) {
      if (ty < 0 || ty >= n) continue;
      const url = meta.dem_url.replace("{z}", tz).replace("{x}", ((tx % n) + n) % n).replace("{y}", ty);
      jobs.push(tile(url).then((c) => { if (c) ctx.drawImage(c, (tx * 512 - x0) * k, (ty * 512 - y0) * k, 512 * k, 512 * k); }));
    }
  await Promise.all(jobs);

  async function tile(url) {
    const r = await fetch(url);
    if (!r.ok) return null;
    const img = await createImageBitmap(await r.blob());
    const c = new OffscreenCanvas(512, 512), g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, 512, 512), p = d.data;
    const h = new Float32Array(512 * 512);
    for (let i = 0; i < h.length; i++) {
      const j = i * 4, v = p[j] * 256 + p[j + 1] + p[j + 2] / 256 - 32768;
      h[i] = v < -1000 || p[j + 2] === 1 ? NaN : v;
    }
    const mpp = 40075016 * Math.cos(lat * Math.PI / 180) / (n * 512);
    const ex = 1.6;   // a little exaggeration reads better on a still picture
    for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
      const i = y * 512 + x, j = i * 4, c0 = h[i];
      if (Number.isNaN(c0)) { p[j] = 170; p[j + 1] = 200; p[j + 2] = 222; p[j + 3] = 255; continue; }
      const at = (xx, yy) => { const v = h[Math.min(511, Math.max(0, yy)) * 512 + Math.min(511, Math.max(0, xx))]; return Number.isNaN(v) ? c0 : v; };
      const dx = (at(x + 1, y) - at(x - 1, y)) / (2 * mpp) * ex, dy = (at(x, y + 1) - at(x, y - 1)) / (2 * mpp) * ex;
      // light from the north-west, 45 degrees up
      const sh = Math.max(0, (dx * 0.5 + dy * 0.5 + 0.7071) / Math.sqrt(dx * dx + dy * dy + 1));
      const tint = Math.min(1, Math.max(0, c0 / 1000));
      const l = 0.35 + 0.75 * sh;
      p[j] = Math.min(255, (232 - 30 * tint) * l); p[j + 1] = Math.min(255, (226 - 45 * tint) * l); p[j + 2] = Math.min(255, (200 - 60 * tint) * l); p[j + 3] = 255;
    }
    g.putImageData(d, 0, 0);
    return c;
  }
}
