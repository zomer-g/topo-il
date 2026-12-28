// The building models as files: where each came from, and all of them (or one city's) in one GeoJSON file, written
// in the browser from the whole set. Used by the layer's settings on the map (bldmodels.js) and by the guide (help.html).
export const HOME = "ירושלים";
const SLUG = { tlv: "tel-aviv", hfa: "haifa", b7: "beer-sheva", rg: "ramat-gan", gv: "givatayim", neg: "western-negev", hof: "hof-ashkelon",
  "neg-beeri": "beeri", "neg-nir-oz": "nir-oz", "neg-kfar-aza": "kfar-aza", "hof-netiv-haasara": "netiv-haasara", "hof-zikim": "zikim" };
// The settlements inside a planning committee's area, by the start of the model's id: the lists show them, not the committee
const TOWNS = { "neg-beeri": "בארי", "neg-nir-oz": "ניר עוז", "neg-kfar-aza": "כפר עזה", "hof-netiv-haasara": "נתיב העשרה", "hof-zikim": "זיקים" };
// il-<town>-<file>: a town without a file of its own (server/modelreq.py, "more")
const slugOf = (md) => SLUG[townKey(md)] || SLUG[md.id.split("-")[0]] || (/^il-([a-z-]+)-[\d-]+$/.exec(md.id) || [])[1] || "jerusalem";
const townKey = (md) => Object.keys(TOWNS).find((k) => md.id.startsWith(k + "-"));
/** Where a model stands, as the lists name it: a city or a settlement. */
export const townOf = (md) => TOWNS[townKey(md)] || md.city || HOME;
// the file's page in the municipality's public archive: every model must show where it came from
export const source = (md) => md.url || `https://ykpubdata.jerusalem.muni.il/#/Details?TikNum=${md.tik}&SystemCode=26400046&Page=ArchivInfo`;
/** From a statutory plan of the Planning Administration (mavat), in any city, and not from a building file of the municipality. */
export const fromPlan = (md) => /^https:\/\/mavat\.iplan\.gov\.il\//.test(md.url || "");
// vol: an outer volume from an outline (the Western Negev and Hof Ashkelon), which has no plan of its own
/** Built without any building plan: the outline is from a map or a photo and the height is an estimate. Said first in the card and in every download. */
export const noPlan = (md) => !!md.vol && !md.tik;
export const sourceText = (md) => md.vol ? `${noPlan(md) ? "המודל אינו לפי תוכנית בנייה, והגובה משוער. " : ""}מתאר: ${md.vol.outline.join(", ")}. גבהים: ${md.vol.heights.join(", ")}` : `${fromPlan(md) ? "מינהל התכנון, תוכנית" : md.city ? md.archive + ", תיק" : "ארכיון תיקי הבניין של עיריית ירושלים, תיק"} ${md.tik || "טיוטה"} (${source(md)})`;
/** The cities and settlements of these models, Jerusalem first. */
export const citiesOf = (ms) => [...new Set(ms.map(townOf))].sort((a, b) => (b === HOME) - (a === HOME) || a.localeCompare(b, "he"));

export function hand(data, type, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export function fillCities(select, ms) {
  const was = select.value, n = (c) => ms.filter((m) => townOf(m) === c).length;
  select.replaceChildren(new Option(`כל המקומות (${ms.length})`, ""), ...citiesOf(ms).map((c) => new Option(`${c} (${n(c)})`, c)));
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
      const ms = (await r.json()).m.filter((m) => !city || townOf(m) === city);
      hand(E.geojsonAll(ms, sourceText), "application/geo+json", `omap-building-models${city ? "-" + slugOf(ms[0]) : ""}.geojson`);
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
