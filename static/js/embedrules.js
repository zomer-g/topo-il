// What another site's iframe may show (/embed; docs/plugins-embed-research.md, CLAUDE.md
// "Embedding"). Used by embed.js, which trims the link before the map reads it, and by
// embedcode.js, which tells the sharer what their embed will leave out.
//   - bases: terrain, streets, osm, m15 (MAPI photo, never with the Esri photo under it),
//     s2 for 2016 only (CC BY; 2017 on are NC); never Esri ("sat"), never time-lapse;
//   - layers: contours, hillshade, buildings, OSM bike paths, weather (IMS stations only,
//     never Netatmo), marked trails, tunnels, bridges, NASA GIBS (lst, sst); not OVER, MoAG, real estate,
//     buildings card, Planetary Computer or DLR layers;
//   - plugins (pl): only those whose licence allows it (plugins.js filters, the dialog names the rest);
//     never a layer from an outside address (ext);
//   - tools: explore, viewshed (sight), flight, measure, section; not the bike router.

const BASES = { terrain: 1, streets: 1, osm: 1, m15: 1, s2: 1 };
const MODES = { explore: 1, sight: 1, flight: 1, measure: 1 };
const SAT = { lst: 1, sst: 1 };
const KEEP = ["m", "b", "y", "l", "v", "x", "t", "cam", "explore", "sight", "flight", "measure", "sec", "mt", "tun", "und", "brg", "sat", "trk", "pl", "ui"];

// names for the note in the embed dialog
const TOOL = { ride: "מסלול רכיבה", dominance: "שולט ונשלט", drainage: "ניקוז", sun: "אור וצל", idf: "תחקירי צה\"ל לפי יישובים" };
const KEY = { lrt: "הרכבת הקלה", ov: "שכבות מ-OVER", moag: "שכבות משרד החקלאות", kkl: 'שכבות קק"ל', avn: "שכבות תעופה", realestate: "מחירי דיור",
  buildings: "גובה בניינים וכרטיס חלקה", bm: "מודלים לפי תוכניות היתר", tl: "לוויין לאורך זמן", ext: "שכבה מכתובת חיצונית", walk: "המבט מהקרקע (המפה תיפתח מעל אותו מקום)" };
const BASE = { sat: "צילום האוויר של Esri", s2: "הלוויין השנתי (רק 2016 מותר)" };

/** The link's query trimmed for an embed: { qs, dropped: [Hebrew names], base } */
export function trim(search) {
  const u = new URLSearchParams(search), out = new URLSearchParams(), dropped = [];
  for (const k of KEEP) if (u.has(k)) out.set(k, u.get(k));
  for (const k of u.keys()) if (!KEEP.includes(k) && KEY[k] && !dropped.includes(KEY[k])) dropped.push(KEY[k]);
  const m = out.get("m");
  if (m && !MODES[m]) { out.delete("m"); dropped.push("הכלי " + (TOOL[m] || m)); }
  // a mode's own key stays only while that mode is the one opened
  for (const k of ["sight", "flight", "measure"]) if (out.get("m") !== k) out.delete(k);
  // buildings as obstacles (OVER's floors) stay out of an embed: the terrain-only result shows
  if (out.has("sight")) {
    const p = out.get("sight").split(";"), q = p.filter((x) => !x.startsWith("bl:"));
    if (q.length < p.length) { dropped.push("הבניינים בחישוב התצפית"); out.set("sight", q.join(";")); }
  }
  const b = out.get("b");
  let base = null;
  if (b && (!BASES[b] || (b === "s2" && out.get("y") !== "2016"))) {
    dropped.push(BASE[b] || "מפת הרקע");
    base = "terrain";
    out.delete("b");
    out.delete("y");
  }
  if (out.get("b") !== "s2") out.delete("y");
  if (out.has("l")) {
    const l = out.get("l");
    if (l.includes("w")) dropped.push("תחנות Netatmo (רק תחנות השירות המטאורולוגי יוצגו)");
    out.set("l", l.replace(/[^chdkw-]/g, "") || "-");
  }
  if (out.has("sat")) {
    let lost = false;
    const parts = out.get("sat").split(";").map((p) => {
      if (!p.startsWith("on:")) return p;
      const ids = p.slice(3).split(".");
      const ok = ids.filter((id) => SAT[id]);
      lost = ok.length < ids.length;
      return "on:" + ok.join(".");
    });
    if (lost) dropped.push("שכבות לוויין של Sentinel ו-DLR");
    if (parts.includes("on:")) out.delete("sat"); else out.set("sat", parts.join(";"));
  }
  // keep the link's own readable form (state.js writes : , ; and . as they are)
  const qs = out.toString().replace(/%3A/gi, ":").replace(/%2C/gi, ",").replace(/%3B/gi, ";");
  return { qs, dropped, base };
}
