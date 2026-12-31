// Google Analytics 4 (property "מפה לעם", account Z-G). Loaded from index, about and help.
// Privacy: the page address is sent without its query and #map= hash (so no places,
// routes or files from the link), no ads features, and nothing at all when the browser
// asks for Do Not Track / Global Privacy Control, or after the opt-out on the about page
// (localStorage "topo-no-ga"). Feature use is counted here, by event delegation and by
// watching body[data-mode], so the map modules need no changes. Only names of tools,
// controls, layers and file types are sent: never what was typed, clicked on the map
// (places) or the content of files.
//
// Events (each param is registered in GA Admin as an event-scoped custom dimension):
//   tool_open      tool, via (list | pin | search | card | link | other)   a mode or shortcut opened
//                                          (pin: from the profile's group "בשבילכם")
//   tool_used      tool                     first map click in a tool since it opened
//   tool_action    tool, control            a button, chip, select or switch inside a tool panel
//   layer_toggle   layer, on (1/0), via     a layers-panel switch (via "pin" when ticked in "השכבות שלכם")
//   base_change    base                     a base map button
//   over_layer_add layer, via (search | pin) an OVER catalogue layer added from the search box or the
//                                          profile's layers (its public title)
//   search_submit  kind (text | coords | parcel) Enter in the search box (no text sent)
//   search_pick    kind, pos, via (click | key)   a search result chosen: kind is tool, base, layer,
//                                          over, place_mapi, place_idx (our index), place_osm, feature, coords, parcel (gush and helka), more, or recent_*;
//                                          pos its place in the list (no text, no place)
//   search_scope   scope                    a filter chip (all | place | tool | layer | over | org:<tag>)
//   search_empty   (none)                   typing found nothing local (counted, nothing else sent)
//   file_open      tool, ext                a route, layer or flight file opened (type only; tool layer: the layers pane's "פתיחת שכבה מקובץ")
//   file_export    tool, ext                a file saved from a tool (GPX, KML, STL, PNG, video...)
//   file_download  file_name                the DEM GeoTIFF, or the plugin skill ZIP
//   nav_open       item                     a nav bar item; share: method (link | embed: iframe code copied)
//                  item embed, via (share | menu)   the embed code dialog opened
//                  item profile_page, profile   the ↗ beside a profile in the menu (its landing page)
//   profile_set    profile, prev, via (menu | link)   a profile chosen (profiles.js; ids such as ride, hydro)
//   profile_clear  profile                  the profile given up ("בלי התאמה", or a link with ?p=)
// User property (registered in GA Admin as a user-scoped custom dimension):
//   profile        the viewer's profile id, or "none"
(function () {
  var ID = "G-TRY95KSB35";
  var host = location.hostname;
  var local = host === "localhost" || host === "127.0.0.1" || host.endsWith(".localhost");
  // locally nothing is sent; localStorage "topo-ga-debug" = "1" logs the events to the console instead
  var debug = false;
  try { debug = local && localStorage.getItem("topo-ga-debug") === "1"; } catch (e) {}
  if (local && !debug) return;
  var off = false;
  try { off = localStorage.getItem("topo-no-ga") === "1"; } catch (e) {}
  if (off || navigator.doNotTrack === "1" || window.doNotTrack === "1" || navigator.globalPrivacyControl) return;

  window.dataLayer = window.dataLayer || [];
  function gtag() { if (debug) console.log("[ga]", arguments[1], JSON.stringify(arguments[2] || {})); else dataLayer.push(arguments); }
  window.gtag = gtag;
  gtag("js", new Date());
  // the profile (profiles.js) as a user property, so every event can be split by it
  var prof = "";
  try { prof = localStorage.getItem("topo-profile") || ""; } catch (e) {}
  gtag("set", "user_properties", { profile: prof || "none" });
  gtag("config", ID, {
    page_location: location.origin + location.pathname,
    page_referrer: document.referrer ? document.referrer.split(/[?#]/)[0] : "",
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
  var s = document.createElement("script");
  s.async = true;
  s.src = "https://www.googletagmanager.com/gtag/js?id=" + ID;
  if (!debug) document.head.appendChild(s);

  function mode() { return (document.body && document.body.dataset.mode) || ""; }
  function clip(t) { return String(t || "").replace(/\s+/g, " ").trim().slice(0, 60); }
  function ext(name) { var m = /\.([a-z0-9]{1,5})$/i.exec(name || ""); return m ? m[1].toLowerCase() : ""; }

  // --- which tool opened, and from where
  var lastVia = "", lastViaAt = 0, used = false;
  var linkMode = (/[?&]m=([a-z]+)/.exec(location.search) || [])[1] || "";  // a shared link that opens straight into a tool
  function via(v) { lastVia = v; lastViaAt = Date.now(); }
  function onMode(m, how) {
    used = false;
    if (!m || m === "explore") return;
    if (!how && linkMode === m) how = "link";
    linkMode = "";
    gtag("event", "tool_open", { tool: m, via: how || (Date.now() - lastViaAt < 2000 ? lastVia : "other") });
  }
  if (document.body) {
    var cur = mode();
    new MutationObserver(function () { var m = mode(); if (m !== cur) { cur = m; onMode(m); } })
      .observe(document.body, { attributes: true, attributeFilter: ["data-mode"] });
    if (cur !== "explore") onMode(cur);
  }

  // --- first real use of the tool: a click on the map
  document.addEventListener("click", function (e) {
    if (used || !e.target.closest || !e.target.closest(".maplibregl-canvas-container")) return;
    var m = mode();
    if (m && m !== "explore") { used = true; gtag("event", "tool_used", { tool: m }); }
  }, true);

  // --- clicks: nav, tools list, search, base maps, OVER, buttons inside a tool
  var PANEL = "[data-panel], #tl-bar, #rr-bar, #bf-bar, #exp-pop, #cut-pop, #trk-pop, #cam";
  function panelName(p) { return p.dataset.panel || ({ "tl-bar": "timelapse", "rr-bar": "radar", "bf-bar": "floors", "exp-pop": "export", "cut-pop": "cut", "trk-pop": "files", "cam": "camera" })[p.id] || p.id; }
  function control(b) {
    if (b.id) return b.id;
    for (var k in b.dataset) if (k !== "tip") return k + ":" + b.dataset[k];
    return clip(b.getAttribute("aria-label") || b.title || b.textContent);
  }
  document.addEventListener("click", function (e) {
    var t = e.target.closest && e.target.closest("button, a, [role=button], li");
    if (!t) return;
    if (t.matches("a[href^='/download/'], a[href^='/skills/']")) { gtag("event", "file_download", { file_name: t.getAttribute("href").split("/").pop() }); return; }
    if (t.dataset.nav === "share") { gtag("event", "share", { method: "link" }); return; }
    // the embed code dialog (embedcode.js): opened from the share notice or the menu, code copied
    if (t.id === "toast-embed" || t.id === "menu-embed") { gtag("event", "nav_open", { item: "embed", via: t.id === "menu-embed" ? "menu" : "share" }); return; }
    if (t.id === "emb-copy") { gtag("event", "share", { method: "embed" }); return; }
    if (t.dataset.nav) { gtag("event", "nav_open", { item: t.dataset.nav }); return; }
    if (t.classList.contains("prof-page")) { gtag("event", "nav_open", { item: "profile_page", profile: t.dataset.page }); return; }
    if (t.classList.contains("tl-item")) {
      // the search box opens a tool by clicking its item in the list: keep "search"
      var fromSearch = lastVia === "search" && Date.now() - lastViaAt < 500;
      var from = fromSearch ? "search" : t.closest("#tl-prof") ? "pin" : "list";
      if (t.dataset.mode) { if (!fromSearch) via(from); }
      else if (t.dataset.act) gtag("event", "tool_open", { tool: t.dataset.act, via: from });
      return;
    }
    if (t.closest("#sr-scopes") && t.dataset.scope) { gtag("event", "search_scope", { scope: t.dataset.scope }); return; }
    if (t.closest("#results")) {
      var li = t.closest("li.opt");
      if (!li || (t.tagName === "BUTTON" && t !== li)) {
        // the start and end buttons beside a place in ride mode
        if (li && t.tagName === "BUTTON") gtag("event", "search_pick", { kind: "ride_point", pos: +li.dataset.pos || 0, via: "click" });
        return;
      }
      var k = li.dataset.kind || "";
      var how = li.dataset.via || "click";
      delete li.dataset.via;
      if (k !== "more") via("search");
      gtag("event", "search_pick", { kind: k, pos: +li.dataset.pos || 0, via: how });
      if (k === "over" || k === "recent_over") gtag("event", "over_layer_add", { layer: clip(li.dataset.title), via: "search" });
      return;
    }
    if (t.matches("#base button[data-base]")) { gtag("event", "base_change", { base: t.dataset.base }); return; }
    if (/^pt-(view|from|to)$/.test(t.id)) via("card");
    var p = t.closest(PANEL);
    if (p && (t.tagName === "BUTTON" || t.getAttribute("role") === "button"))
      gtag("event", "tool_action", { tool: panelName(p), control: control(t) });
  }, true);

  // --- profiles (profiles.js)
  document.addEventListener("topo:profile", function (e) {
    var d = e.detail || {};
    gtag("set", "user_properties", { profile: d.profile || "none" });
    if (d.profile) gtag("event", "profile_set", { profile: d.profile, prev: d.prev || "none", via: d.via || "other" });
    else if (d.prev) gtag("event", "profile_clear", { profile: d.prev });
  });

  // --- switches and selects: layers panel, and settings inside a tool
  var pinAt = 0;
  document.addEventListener("change", function (e) {
    var el = e.target;
    if (!el || !el.matches) return;
    if (el.matches("input[type=file]")) {
      var exts = [].slice.call(el.files || []).map(function (f) { return ext(f.name); }).filter(Boolean);
      if (exts.length) gtag("event", "file_open", { tool: el.id === "fly-input" ? "flight" : el.id === "fl-input" ? "layer" : "files", ext: exts.join(",") });
      return;
    }
    // a profile's OVER rows in the layers pane (profiles.js): they open an OVER layer
    if (el.closest(".prof-ov")) {
      if (el.checked) gtag("event", "over_layer_add", { layer: clip(el.dataset.ov), via: "pin" });
      return;
    }
    if (el.matches("#layers input[type=checkbox], #basemap input[type=checkbox]")) {
      if (el.id) gtag("event", "layer_toggle", Date.now() - pinAt < 500 ? { layer: el.id, on: el.checked ? 1 : 0, via: "pin" } : { layer: el.id, on: el.checked ? 1 : 0 });
      return;
    }
    var p = el.closest(PANEL);
    if (p && el.id && (el.matches("select, input[type=checkbox], input[type=radio]")))
      gtag("event", "tool_action", { tool: panelName(p), control: el.id + (el.tagName === "SELECT" ? ":" + clip(el.value) : el.checked ? ":on" : ":off") });
  }, true);

  // files dropped on the map (route files, or a flight path in flight mode)
  addEventListener("drop", function (e) {
    var fs = e.dataTransfer && e.dataTransfer.files;
    if (!fs || !fs.length) return;
    var exts = [].slice.call(fs).map(function (f) { return ext(f.name); }).filter(Boolean);
    if (exts.length) gtag("event", "file_open", { tool: mode() === "flight" ? "flight" : "files", ext: exts.join(",") });
  }, true);

  // --- search: Enter in the box (only whether it looked like coordinates); not when Enter picks a highlighted row
  document.addEventListener("topo:search-empty", function () { gtag("event", "search_empty", {}); });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Enter" || !e.target || e.target.id !== "q" || e.target.getAttribute("aria-activedescendant")) return;
    var v = e.target.value.trim();
    if (!v) return;
    via("search");
    gtag("event", "search_submit", { kind: /^-?\d+(\.\d+)?\s*[, ]\s*-?\d+(\.\d+)?$|^(utm|itm|3[67]\s*[a-z]?\s+\d{6})/i.test(v) ? "coords" : /גוש|חלק|גו"ח|^\d{3,6}\D{1,3}\d{1,5}$/.test(v) ? "parcel" : "text" });
  }, true);

  // --- files saved by a tool: modules save through a temporary <a download>
  var aClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    try {
      if (this.hasAttribute("download") && !/^\/download\//.test(this.getAttribute("href") || ""))
        gtag("event", "file_export", { tool: mode() || "explore", ext: ext(this.download) || "file" });
    } catch (e) {}
    return aClick.apply(this, arguments);
  };
})();
