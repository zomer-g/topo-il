// A load-time readout for tests on real phones (docs/mobile-ux-plan.md C3, the test round in
// docs/mobile-ux/test-script.md): a link with ?perf=1 shows, once the map has drawn, the
// page's own timing marks (main.js performance.mark), the first idle of the map and the first
// DEM tile, with the screen and connection, and a button that copies them, so a tester can
// paste them into a message. Nothing is sent anywhere and nothing is kept.

const $ = (id) => document.getElementById(id);
const ms = (t) => (t == null ? "-" : Math.round(t) + " ms");

function lines() {
  const marks = Object.fromEntries(performance.getEntriesByType("mark").map((m) => [m.name, m.startTime]));
  const nav = performance.getEntriesByType("navigation")[0];
  const dem = performance.getEntriesByType("resource").filter((e) => /\/dem\//.test(e.name));
  const c = navigator.connection || {};
  const out = [
    `screen ${innerWidth}x${innerHeight} @${devicePixelRatio}`,
    `net ${c.effectiveType || "-"}${c.downlink ? " " + c.downlink + " Mb/s" : ""}${c.rtt ? " rtt " + c.rtt + " ms" : ""}`,
    `cpu ${navigator.hardwareConcurrency || "-"} mem ${navigator.deviceMemory || "-"} GB`,
    `html ${ms(nav && nav.responseEnd)} dom ${ms(nav && nav.domContentLoadedEventEnd)}`,
  ];
  for (const k of ["meta", "style", "map-ctor", "ui-ready", "ready", "first-idle"]) out.push(`${k} ${ms(marks[k])}`);
  out.push(`dem first ${ms(dem.length ? Math.min(...dem.map((e) => e.responseEnd)) : null)} (${dem.length} tiles)`);
  out.push(navigator.userAgent.replace(/\s*\([^)]*\)\s*/, " ").slice(0, 90));
  return out;
}

export function show() {
  const draw = () => {
    if ($("perf-box")) $("perf-box").remove();
    const box = document.createElement("div");
    box.id = "perf-box";
    box.innerHTML = '<b>זמני טעינה</b><pre dir="ltr"></pre><div><button type="button" class="btn">העתקה</button> <button type="button" class="btn ghost">סגירה</button></div>';
    const text = lines().join("\n");
    box.querySelector("pre").textContent = text;
    const [copy, close] = box.querySelectorAll("button");
    copy.onclick = () => {
      (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(
        () => { copy.textContent = "הועתק"; },
        () => { const r = document.createRange(); r.selectNodeContents(box.querySelector("pre")); getSelection().removeAllRanges(); getSelection().addRange(r); copy.textContent = "סמנו והעתיקו"; });
    };
    close.onclick = () => box.remove();
    document.body.appendChild(box);
  };
  // wait for the map's first idle (main.js marks it), at most 30 s
  const t0 = Date.now();
  const wait = () => (performance.getEntriesByName("first-idle").length || Date.now() - t0 > 30000 ? draw() : setTimeout(wait, 300));
  wait();
}
