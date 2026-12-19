/*! מפה לעם, embed SDK v1. https://omap.org.il/about#embed . Guide: https://github.com/zomer-g/topo-il/blob/main/docs/embed-sdk.md
 *
 * Puts the map in an iframe on your page and lets your page talk to it. Your code stays on
 * your page and ours in the iframe; the two exchange messages only (postMessage), checked
 * by origin on both sides.
 *
 *   <div id="map"></div>
 *   <script src="https://omap.org.il/sdk/v1.js"></script>
 *   <script>
 *     OmapEmbed.create("#map", { view: { lng: 35.21, lat: 31.77, zoom: 12 }, height: 500 }).then((map) => {
 *       map.on("click", (e) => console.log(e.lng, e.lat, e.elevation));
 *     });
 *   </script>
 */
(function (root) {
  "use strict";
  var VERSION = 1;
  var DEFAULT = "https://omap.org.il";

  function el(x) {
    var n = typeof x === "string" ? document.querySelector(x) : x;
    if (!n) throw new Error("OmapEmbed: no element " + x);
    return n;
  }
  function src(base, view, tap, bare) {
    var q = "", h = "";
    if (typeof view === "string") {
      var i = view.indexOf("#");
      q = (i < 0 ? view : view.slice(0, i)).replace(/^[^?]*\?/, "").replace(/^\?/, "");
      h = i < 0 ? "" : view.slice(i);
    } else if (view && typeof view === "object" && isFinite(view.lng) && isFinite(view.lat)) {
      h = "#map=" + [view.zoom != null ? view.zoom : 12, view.lat, view.lng, view.bearing || 0, view.pitch || 0].join("/");
    }
    if (tap) q = (q ? q + "&" : "") + "tap=1";
    if (bare) q = (q ? q + "&" : "") + "bare=1";
    return base + "/embed" + (q ? "?" + q : "") + h;
  }

  function Embedded(iframe, opts) {
    var self = this;
    this.iframe = iframe;
    this.origin = new URL(iframe.src, location.href).origin;
    this._seq = 0;
    this._wait = {};
    this._on = {};
    this._msg = function (e) {
      var d = e.data;
      if (e.source !== iframe.contentWindow || e.origin !== self.origin || !d || d.omap !== 1) return;
      if (d.event) {
        if (d.event === "ready") self._hello();
        (self._on[d.event] || []).slice().forEach(function (fn) { try { fn(d.data); } catch (err) { setTimeout(function () { throw err; }); } });
        return;
      }
      var w = self._wait[d.id];
      if (!w) return;
      delete self._wait[d.id];
      clearTimeout(w.t);
      if (d.error) w.reject(new Error("OmapEmbed: " + d.error)); else w.resolve(d.result);
    };
    addEventListener("message", this._msg);
    this._opts = opts || {};
    // ready once the map answers hello; ask again until it does (it may still be loading,
    // or waiting for a click with tap: true)
    this.ready = new Promise(function (res) { self._ready = res; });
    this._tries = setInterval(function () { self._hello(); }, 600);
    iframe.addEventListener("load", function () { self._hello(); });
  }
  Embedded.prototype._send = function (method, params, timeout) {
    var self = this, id = ++this._seq;
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { delete self._wait[id]; reject(new Error("OmapEmbed: no answer to " + method)); }, timeout || 30000);
      self._wait[id] = { resolve: resolve, reject: reject, t: t };
      self.iframe.contentWindow.postMessage({ omap: 1, v: VERSION, id: id, method: method, params: params || {} }, self.origin);
    });
  };
  Embedded.prototype._hello = function () {
    var self = this;
    if (this._helloing || this._said) return;
    this._helloing = true;
    this._send("hello", { card: this._opts.card !== false, chrome: this._opts.chrome !== false }, 1500).then(function (r) {
      self._said = true;
      clearInterval(self._tries);
      self.version = r.version;
      self._ready(self);
    }, function () {}).then(function () { self._helloing = false; });
  };
  Embedded.prototype._call = function (m, p) {
    var self = this;
    return this.ready.then(function () { return self._send(m, p); });
  };
  /** Events: "click" { lng, lat, elevation, features: [{ layer, properties }] }, "move" { lng, lat, zoom, bearing, pitch }. */
  Embedded.prototype.on = function (ev, fn) { (this._on[ev] = this._on[ev] || []).push(fn); return this; };
  Embedded.prototype.off = function (ev, fn) { this._on[ev] = (this._on[ev] || []).filter(function (f) { return f !== fn; }); return this; };
  Embedded.prototype.getView = function () { return this._call("getView"); };
  /** { lng, lat, zoom, bearing, pitch, animate } (any of them) */
  Embedded.prototype.setView = function (v) { return this._call("setView", v); };
  Embedded.prototype.flyTo = function (v) { return this._call("flyTo", v); };
  /** [west, south, east, north], { padding, animate } */
  Embedded.prototype.fitBounds = function (b, o) { return this._call("fitBounds", { bounds: b, padding: o && o.padding, animate: o && o.animate }); };
  /** [[lng, lat], ...] (up to 1000) -> heights in metres above sea level (null at sea or outside the data) */
  Embedded.prototype.elevation = function (points) { return this._call("elevation", { points: points }); };
  /** [[lng, lat], ...] (up to 500) -> { length, ascent, descent, min, max, samples: [[metres along, height], ...] } */
  Embedded.prototype.profile = function (line, o) { return this._call("profile", { line: line, samples: o && o.samples }); };
  /** Opens the map's own elevation section along the line. */
  Embedded.prototype.showSection = function (line, o) { return this._call("showSection", { line: line, title: o && o.title }); };
  /** Draws your GeoJSON (up to 10 layers, 2 MB together). style: { color, width, radius, opacity, label (a property),
   *  labelMinzoom (labels only from that zoom), ring (points as rings of `color`, areas as outlines only) } */
  Embedded.prototype.addGeoJSON = function (id, data, style) { return this._call("addGeoJSON", { id: id, data: data, style: style }); };
  Embedded.prototype.removeGeoJSON = function (id) { return this._call("removeGeoJSON", { id: id }); };
  Embedded.prototype.destroy = function () {
    clearInterval(this._tries);
    removeEventListener("message", this._msg);
    if (this._own && this.iframe.parentNode) this.iframe.parentNode.removeChild(this.iframe);
  };

  /**
   * OmapEmbed.create(element or selector, options) -> Promise<Map>, once the map can be called.
   * options: view (a link from the map's share button, or { lng, lat, zoom, bearing, pitch }),
   *          width (default "100%"), height (default 500), tap (load on a click), card (false:
   *          your page shows its own card for a click), chrome (false: no "כלים ושכבות" menu and no
   *          "מפה לעם" link on the map), title, origin (default https://omap.org.il)
   */
  function create(target, o) {
    o = o || {};
    var box = el(target);
    var f = document.createElement("iframe");
    f.src = src((o.origin || DEFAULT).replace(/\/$/, ""), o.view, o.tap, o.chrome === false);
    f.width = o.width || "100%";
    f.height = o.height || 500;
    f.style.border = "0";
    f.style.maxWidth = "100%";
    f.loading = "lazy";
    f.allow = "fullscreen";
    f.referrerPolicy = "strict-origin-when-cross-origin";
    f.title = o.title || "מפה לעם: מפה טופוגרפית של ישראל";
    box.appendChild(f);
    var m = new Embedded(f, o);
    m._own = true;
    return m.ready;
  }
  /** OmapEmbed.attach(an iframe of /embed already on the page, options) -> Promise<Map> */
  function attach(iframe, o) { return new Embedded(el(iframe), o).ready; }

  root.OmapEmbed = { version: VERSION, create: create, attach: attach };
})(typeof window !== "undefined" ? window : this);
