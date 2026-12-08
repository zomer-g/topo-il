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
