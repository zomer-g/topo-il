// The building models as files: where each came from, and all of them (or one city's) in one GeoJSON file, written
// in the browser from the whole set. Used by the layer's settings on the map (bldmodels.js) and by the guide (help.html).
export const HOME = "ירושלים";
const SLUG = { tlv: "tel-aviv", hfa: "haifa", b7: "beer-sheva", neg: "western-negev", hof: "hof-ashkelon" };
// the file's page in the municipality's public archive: every model must show where it came from
export const source = (md) => md.url || `https://ykpubdata.jerusalem.muni.il/#/Details?TikNum=${md.tik}&SystemCode=26400046&Page=ArchivInfo`;
// vol: an outer volume from an outline (the Western Negev and Hof Ashkelon), which has no plan of its own
export const sourceText = (md) => md.vol ? `מתאר: ${md.vol.outline.join(", ")}. גבהים: ${md.vol.heights.join(", ")}` : `${md.city ? md.archive + ", תיק" : md.url ? "מינהל התכנון, תוכנית" : "ארכיון תיקי הבניין של עיריית ירושלים, תיק"} ${md.tik || "טיוטה"} (${source(md)})`;
/** The cities of these models, Jerusalem first. */
export const citiesOf = (ms) => [...new Set(ms.map((m) => m.city || HOME))].sort((a, b) => (b === HOME) - (a === HOME) || a.localeCompare(b, "he"));

export function hand(data, type, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export function fillCities(select, ms) {
  const was = select.value, n = (c) => ms.filter((m) => (m.city || HOME) === c).length;
  select.replaceChildren(new Option(`כל הערים (${ms.length})`, ""), ...citiesOf(ms).map((c) => new Option(`${c} (${n(c)})`, c)));
  select.value = was;
}
/** The button downloads what the list shows; `failed` tells the reader when it did not work. */
export function wire(button, select, failed) {
  button.onclick = async () => {
    const text = button.textContent, city = select.value;
    button.disabled = true; button.textContent = "מכין את הקובץ...";
    try {
      const [E, r] = await Promise.all([import("./bldexport.js"), fetch("/api/building-models")]);
      if (!r.ok) throw new Error("models " + r.status);
      const ms = (await r.json()).m.filter((m) => !city || (m.city || HOME) === city);
      hand(E.geojsonAll(ms, sourceText), "application/geo+json", `omap-building-models${city ? "-" + (SLUG[ms[0].id.split("-")[0]] || "jerusalem") : ""}.geojson`);
    } catch { failed(); }
    button.disabled = false; button.textContent = text;
  };
}
/** On the guide: the cities are read once the reader is near the button. */
export function page(button, select, note) {
  wire(button, select, () => { note.textContent = "ההורדה לא הצליחה. נסו שוב."; });
  button.addEventListener("click", () => { note.textContent = ""; });
  new IntersectionObserver((es, o) => {
    if (!es.some((e) => e.isIntersecting)) return;
    o.disconnect();
    fetch("/api/building-models").then((r) => (r.ok ? r.json() : Promise.reject())).then((d) => fillCities(select, d.m)).catch(() => {});
  }, { rootMargin: "600px" }).observe(button);
}
