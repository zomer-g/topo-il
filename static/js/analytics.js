// Google Analytics 4 (property "מפה לעם", account Z-G). Loaded from index, about and help.
// Privacy: the page address is sent without its query and #map= hash (so no places,
// routes or files from the link), no ads features, and nothing at all when the browser
// asks for Do Not Track / Global Privacy Control, or after the opt-out on the about page
// (localStorage "topo-no-ga"). Tool clicks are counted by event delegation, so the map
// modules need no changes.
(function () {
  var ID = "G-TRY95KSB35";
  var host = location.hostname;
  if (host === "localhost" || host === "127.0.0.1" || host.endsWith(".localhost")) return;
  var off = false;
  try { off = localStorage.getItem("topo-no-ga") === "1"; } catch (e) {}
  if (off || navigator.doNotTrack === "1" || window.doNotTrack === "1" || navigator.globalPrivacyControl) return;

  window.dataLayer = window.dataLayer || [];
  function gtag() { dataLayer.push(arguments); }
  window.gtag = gtag;
  gtag("js", new Date());
  gtag("config", ID, {
    page_location: location.origin + location.pathname,
    page_referrer: document.referrer ? document.referrer.split(/[?#]/)[0] : "",
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
  var s = document.createElement("script");
  s.async = true;
  s.src = "https://www.googletagmanager.com/gtag/js?id=" + ID;
  document.head.appendChild(s);

  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-nav], .tl-item, a[href^='/download/']");
    if (!b) return;
    if (b.dataset.nav === "share") gtag("event", "share", { method: "link" });
    else if (b.dataset.nav) gtag("event", "nav_open", { item: b.dataset.nav });
    else if (b.dataset.mode || b.dataset.act) gtag("event", "tool_open", { tool: b.dataset.mode || b.dataset.act });
    else gtag("event", "file_download", { file_name: b.getAttribute("href").split("/").pop() });
  }, true);
})();
