// The embedded map (/embed, an iframe on other sites; docs/plugins-embed-research.md).
// Loaded in the head of /embed only, before main.js reads the link, so it can trim the
// link to what other sites may show:
//   - bases: terrain, streets, osm, m15 (MAPI photo, without the Esri photo under it),
//     s2 for 2016 only (CC BY; 2017 on are NC); never Esri ("sat"), never time-lapse;
//   - layers: contours, hillshade, buildings, OSM bike paths, weather (IMS stations only,
//     never Netatmo), marked trails, NASA GIBS (lst, sst); not OVER, MoAG, real estate,
//     buildings card, Planetary Computer or DLR layers;
//   - tools: explore, viewshed (sight), flight, measure, section; not the bike router.
// Whatever is left out is dropped quietly; "מפה לעם ↗" opens the full view of the link
// as given. No Google Analytics (analytics.js is not on the page), no profile.
(function () {
  window.TOPO_EMBED = true;
  document.documentElement.classList.add("embed");

  var BASES = { terrain: 1, streets: 1, osm: 1, m15: 1, s2: 1 };
  var MODES = { explore: 1, sight: 1, flight: 1, measure: 1 };
  var SAT = { lst: 1, sst: 1 };
  var KEEP = ["m", "b", "y", "l", "v", "x", "t", "cam", "explore", "sight", "flight", "measure", "sec", "mt", "sat", "trk"];

  var full = location.search + location.hash;   // the link as the host site gave it
  window.TOPO_EMBED_FULL = full;
  var u = new URLSearchParams(location.search), out = new URLSearchParams();
  KEEP.forEach(function (k) { if (u.has(k)) out.set(k, u.get(k)); });
  var m = out.get("m");
  if (m && !MODES[m]) out.delete("m");
  // a mode's own key stays only while that mode is the one opened
  ["sight", "flight", "measure"].forEach(function (k) { if (out.get("m") !== k) out.delete(k); });
  var b = out.get("b");
  if (b && (!BASES[b] || (b === "s2" && out.get("y") !== "2016"))) { out.delete("b"); out.delete("y"); }
  if (out.get("b") !== "s2") out.delete("y");
  if (out.has("l")) out.set("l", out.get("l").replace(/[^chdkw-]/g, "") || "-");
  if (out.has("sat")) {
    var parts = out.get("sat").split(";").map(function (p) {
      if (p.indexOf("on:") !== 0) return p;
      return "on:" + p.slice(3).split(".").filter(function (id) { return SAT[id]; }).join(".");
    });
    if (parts.some(function (p) { return p === "on:"; })) out.delete("sat"); else out.set("sat", parts.join(";"));
  }
  var qs = out.toString();
  history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
  // no camera in the link: the whole country, as for any link with a query
  if (!location.search && location.hash.length < 4) history.replaceState(null, "", location.pathname + "?b=terrain");

  // the way out to the full site: the trimmed link, live (the viewer may have moved)
  function fullUrl() {
    var q = new URLSearchParams(location.search);
    if (q.get("b") === "terrain" && [...q.keys()].length === 1) q.delete("b");
    var s = q.toString();
    return "https://omap.org.il/" + (s ? "?" + s : "") + location.hash;
  }
  document.addEventListener("DOMContentLoaded", function () {
    var a = document.createElement("a");
    a.id = "embed-brand";
    a.target = "_blank";
    a.rel = "noopener";
    a.title = "פתיחת התצוגה הזאת באתר מפה לעם";
    a.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 20 9 7l4 7 3-4 6 10z"/></svg><span>מפה לעם</span><span aria-hidden="true">↗</span>';
    a.href = fullUrl();
    a.addEventListener("pointerdown", function () { a.href = fullUrl(); });
    a.addEventListener("focus", function () { a.href = fullUrl(); });
    document.body.appendChild(a);
    // too small to be a map: a plain way out instead (the credits would not fit)
    var small = document.createElement("a");
    small.id = "embed-small";
    small.target = "_blank";
    small.rel = "noopener";
    small.textContent = "פתיחת המפה במפה לעם ↗";
    small.href = fullUrl();
    document.body.appendChild(small);
  });
})();
