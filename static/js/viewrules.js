// The limits of "הורדת מה שמוצג" and what may be copied (docs/download-view.md); viewexport.js does the work.
// Rights: a file is a copy, so what may be shown is not always downloadable. When in doubt a layer stays out.

// ---------- limits, from the measurements in docs/download-view.md ----------
export const MAX_KM2 = 1000;                            // for everything
export const CONTOUR_KM2 = { 5: 120, 10: 120, 20: 500 }; // by the interval the map draws; coarser ones up to MAX_KM2
export const CELL = { 5: 8, 10: 8, 20: 16 };            // metres between the points the lines are drawn from (8: the height model's own)
export const MODELS = { km2: 30 }, MAX_MODELS = 700;
export const MOAG_KM2 = { ag: 60 }, MOAG_REST = 500;
export const TILE_KM2 = 40, MAX_TILES = 24;             // layers OVER has only as tiles
export const PRICE_KM2 = { hood: 1000, stat: 1000, gush: 300, parcel: 20 };   // home prices, by the level shown
export const HEIGHTS = { km2: 12, minz: 15 };
export const TRAILS = { km2: 200, minz: 8 }, BIKE = { km2: 100, minz: 11 }, BUILDINGS = { km2: 25, minz: 14 };

// ---------- what may be copied ----------
export const PICTURE = "תמונה ולא נתונים, ולכן אין מה לחתוך ממנה.";
export const ASK = "עוד לא ברור שמותר להעתיק את הנתונים, ולכן הם רק מוצגים.";
export const NO_TAGIT = "מגיע ממאגר מסחרי (TAG-IT), ולכן רק מוצג.";
export const NO_PRIVATE = "שכבה של גוף שאינו ציבורי, ולכן רק מוצגת.";
export const UNSTATED = "לא פורסם רישיון ברור לנתונים. חובה לציין את המקור.";
export const NO_KKL = "קק\"ל לא פרסמה רישיון להעתקת השכבות שלה.";
export const NO_NOTAM = "הודעות לטייסים מתחלפות משעה לשעה, ועותק שלהן מטעה.";
const KKL_RE = /קק["'״׳]{1,2}ל|קרן קיי?מת/;
export const ODBL = "ODbL 1.0: חובה לציין את המקור, ומסד נתונים שנגזר מהקובץ מתפרסם באותו רישיון. https://opendatacommons.org/licenses/odbl/1-0/";
export const OSM = "תורמי OpenStreetMap, https://www.openstreetmap.org/copyright";
export const GOV = "מקור רשמי. חובה לציין את המקור.";
export const PLUGIN_LIC = { "gov.il": GOV, "ODbL-1.0": ODBL, "public-domain": "נחלת הכלל", "CC0-1.0": "CC0 1.0, נחלת הכלל", "CC-BY-4.0": "CC BY 4.0: חובה לציין את המקור. https://creativecommons.org/licenses/by/4.0/" };
export const NOT_IN = {
  "l-hillshade": "תמונה של התבליט. את הגבהים עצמם אפשר להוריד בכלי \"מודל תלת-ממדי\" (GeoTIFF).",
  "ly-rr": PICTURE, "ly-air": "מיקומי מטוסים בזמן אמת אינם להעתקה.",
  "ly-o7": "מאגר של מתנדבים, באישור לתצוגה בלבד.",
};
// owners of layers in OVER that are not public bodies (Guy, 2026-12-31: not to be downloaded)
export const NOT_PUBLIC = /החברה להגנת הטבע|תמיר|גיידסטאר|שקיפות בינלאומית|דש"א|אוניברסיט/;
/** One OVER layer, { table, info: its geo-info }: { no: why not } or { licence }. Guy, 2026-12-31: municipal layers, layers with
 *  no owner or licence named, home deals and cellular coverage may be downloaded. */
export function overPolicy(o) {
  const d = o.info, who = [d.title, d.owner, d.credit].join(" ");
  if (KKL_RE.test(who)) return { no: NO_KKL };
  if (/^append_iaa_survey/.test(o.table) || /רשות העתיקות/.test(who)) return { no: "רשות העתיקות שומרת את זכויות ההעתקה." };
  if (NOT_PUBLIC.test([d.owner, d.credit].join(" "))) return { no: NO_PRIVATE };
  if (/aeroinfo_notams/.test(o.table)) return { no: NO_NOTAM };
  if (d.lic === "odbl") return { licence: ODBL };
  return { licence: d.lic || !d.owner ? UNSTATED : GOV };
}
/** One plugin of the site by its manifest: { no } or { licence }. */
export function pluginPolicy(p) {
  if (/^tagit-/.test(p.id)) return { no: NO_TAGIT };
  if (p.id === "golan-water") return { licence: "באישור רשות הטבע והגנים. חובה לציין את המקור." };
  return PLUGIN_LIC[p.license] ? { licence: PLUGIN_LIC[p.license] } : { no: ASK };
}
