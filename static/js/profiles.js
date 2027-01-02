// Profiles (docs/user-profiles.md): a viewer may say what they use the map for (cycling,
// trees, farming...), and the site then puts that profile's tools and layers first. A
// profile only changes order and defaults, never hides anything: every tool stays in its
// group and every layer in its panel and in search.
//
// The choice is a per-browser preference, localStorage "topo-profile", never part of the
// live link, so a shared link opens the same for everyone. "?p=<id>" in a link picks a
// profile once (the inline script in the head of index.html reads it, stores it and drops
// it from the address); the same script opens a clean link (no query, no #map= camera) on
// the profile's own base map, layers and start views, from window.TOPO_PROFILE_START.
//
// What a profile changes:
//   - the tools list: a group "בשבילכם" after the recents (copies of the same buttons)
//   - the layers panel: "השכבות שלכם" under "פעילות עכשיו", switches that mirror the panel's
//     own toggles, plus OVER tables by id (added only when ticked)
//   - search: within a group, the profile's tools, layers and OVER tables come first
//   - a clean link: base map, layers, start view (head of index.html)
// Analytics (analytics.js) hears "topo:profile" ({ profile, prev, via }).

import { $, toastOk } from "./util.js";
import * as overlayers from "./overlayers.js";
import { drawSets } from "./layerpanel.js";

const KEY = "topo-profile";

// page: its landing page (server/landing.py), linked from the menu chips.
// tools: data-mode or data-act of the tools list; layers: an input id in the layers panel
// (or [id, short name]), or ["ov:<table>", short name]. Start views and link defaults live in index.html.
export const PROFILES = {
  ride: {
    page: "/ride",
    name: "רכיבה",
    tools: ["ride", "measure", "section", "flight"],
    layers: ["ly-mt", "l-bike", "l-hillshade", "l-contours",
      ["ov:append_jerusalem_gis_layer_f72d8312_b1ca486c", "שבילי אופניים קיימים, ירושלים"],
      ["ov:append_jerusalem_gis_layer_12c20b3d_df3c581e", "רשת שבילי אופניים מתוכננת, ירושלים"],
      ["ov:govmap_234590_a11c3e28_87e7af83", "שבילי אופניים, אשקלון"],
      ["ov:govmap_393_2ad08371_02e13321", "השכרת אופניים"],
      ["ov:govmap_243555_d6b0b679_7b7178ca", "שטחי אש"], "kkl-bk"],
  },
  tree: {
    page: "/trees",
    name: "עצים ויער",
    tools: ["timelapse", "sun", "measure", "section"],
    layers: ["kkl-yr", "moag-ht", "moag-fr", "kkl-st", "kkl-fs", "kkl-em", "kkl-ap", "kkl-ft",
      ["ov:govmap_239089_231e076c_d61e50a2", "ייעודי קרקע בתוכניות היער"],
      ["sat-s2", "Sentinel-2 עדכני"], ["sat-wc", "כיסוי קרקע WorldCover"],
      ["ov:append_yeela_licences_3f45bb81_0f9066a9", "רישיונות כריתה והעתקה (יעלה)"],
      ["ov:append_jerusalem_gis_layer_bbea6f01_53c283d1", "עצים מיוחדים, ירושלים"],
      ["ov:govmap_226230_1d67c83b_019644f4", "אזורי פקידי היערות"],
      "moag-fb"],
  },
  agri: {
    page: "/farm",
    name: "חקלאות",
    tools: ["measure", "drainage", "sun", "timelapse"],
    layers: ["moag-ag", ["sat-s2", "Sentinel-2 עדכני: מצב הצמחייה"], "moag-tx",
      ["ov:govmap_234055_83286f47_de4fbfe0", "השקיה בקולחין"],
      ["ov:govmap_218398_f64a0606_84c59c3d", "כרמים"],
      ["ov:govmap_227583_b020636f_58dd2d8e", "שטח הצפה (משרד החקלאות)"],
      ["ov:append_agromet_stations_8a8aad9b_e795ec6f", "תחנות מטאורולוגיות חקלאיות"],
      "sat-s1", "kkl-gz", "kkl-hk"],
  },
  hydro: {
    page: "/water",
    name: "מים וניקוז",
    tools: ["drainage", "section", "measure", "sight"],
    layers: ["moag-sb", "moag-dw",
      ["ov:govmap_231693_b8f47397_61bbd8de", "נחלים: פשט הצפה"],
      ["ov:govmap_231694_90c92565_ad6a63ed", "נחלים: שטח הצפה"],
      ["ov:govmap_228168_adf3b7b0_02438e4e", "מעיינות"],
      ["ov:govmap_227909_6c9d91fc_8cc57da1", "איכות המים בנחלים"],
      ["ov:govmap_227366_426b62d1_334e6872", "גבולות רשויות הניקוז"],
      ["ov:govmap_228288_301da1fd_a8f5472b", "מפלס מי תהום"],
      ["ov:append_agromet_stations_8a8aad9b_e795ec6f", "תחנות מטאורולוגיות חקלאיות"], "kkl-wr", "kkl-wp"],
  },
  hike: {
    page: "/hike",
    name: "טיולים",
    tools: ["measure", "sight", "section", "flight"],
    layers: ["ly-mt", "l-hillshade", "l-contours",
      ["ov:govmap_408_f8090359_efb64b1d", "שביל ישראל"],
      ["ov:govmap_228168_adf3b7b0_02438e4e", "מעיינות"],
      ["ov:govmap_243555_d6b0b679_7b7178ca", "שטחי אש"],
      ["ov:govmap_218876_a98354d2_211eaa4f", "חניונים ואתרים של קק\"ל"],
      ["ov:govmap_233570_fbd8a635_ea151b2d", "חניוני לילה"],
      ["ov:govmap_235798_f59d9ecb_05fae5af", "שמורות טבע וגנים לאומיים"],
      ["ov:append_iaa_survey_sites_d5ab2ea2_e152fa4f", "אתרי הסקר הארכיאולוגי"],
      "kkl-lk", "kkl-yr", "kkl-bw", "moag-ht"],
  },
  plan: {
    page: "/plan",
    name: "תכנון ונדל\"ן",
    tools: ["re", "bld", "sun", "sight", "measure"],
    layers: ["ly-re", "ly-bld", "l-buildings",
      ["ov:append_mavat_landuse_eb1a4cf3_92bc707f", "ייעודי קרקע לפי תכנית"],
      ["ov:govmap_238500_829613d4_ccac8d05", "שומות מכריעות"],
      ["ov:append_michrazim_lots_254cd9a6_22ec18eb", "מכרזי רמ\"י: מגרשים, זוכים ומחירים"],
      ["ov:govmap_359_3e18eb71_05381f7f", "תוכניות לשיווק (רמ\"י)"],
      ["ov:govmap_340_b57b12b9_6693e391", "מלאי תכנוני למגורים"],
      ["ov:govmap_200557_5bfef373_e6a63e87", "מחיר מפוקח ודירה בהנחה"],
      ["ov:govmap_50_0be13b07_e6a8ce08", "תוכניות בהכנה"],
      ["ov:govmap_242719_95a20aae_2abf506a", "החלטות ועדת השגות על שומות רמ\"י"],
      ["ov:append_gis_urban_renewal_fbc765da_a225ac29", "מתחמי התחדשות עירונית"],
      ["ov:append_gis_urban_renewal_fbc765da_c7587560", "תוכניות התחדשות עירונית"],
      ["ov:govmap_17_ff5573d4_1264a87f", "בתי ספר"],
      ["ov:govmap_18_5e512807_af3fceaf", "גני ילדים"],
      ["ov:govmap_227260_99ef66dd_21998e35", "רעש מטוסים"],
      ["ov:govmap_246737_2abb23b9_ca51b60f", "אתרי עתיקות מוכרזים"]],
    sets: [
      { name: "שומות והשגות", q: "b=streets&ov=i:govmap_238500_829613d4_ccac8d05.govmap_242719_95a20aae_2abf506a.govmap_242721_e1ed53fd_256b7b0b", title: "שומות מכריעות (היטל השבחה ופיצויים), החלטות ועדת ההשגות על שומות רמ\"י והחלטות בהשגה ראשונה, כל אחת בחלקה שלה" },
      { name: "מכרזי רמ\"י", q: "b=streets&ov=i:append_michrazim_lots_254cd9a6_22ec18eb.govmap_359_3e18eb71_05381f7f", title: "המגרשים במכרזי רשות מקרקעי ישראל עם הזוכה, סכום הזכייה, מחיר השומה ומספר ההצעות, והתוכניות שרמ\"י משווקת" },
      { name: "דיור חדש בתכנון", q: "b=streets&ov=i:govmap_340_b57b12b9_6693e391.govmap_200557_5bfef373_e6a63e87.govmap_50_0be13b07_e6a8ce08", title: "מלאי תכנוני למגורים, מתחמי מחיר מפוקח ודירה בהנחה, ותוכניות בהכנה" },
      { name: "התחדשות עירונית", q: "b=streets&ov=i:append_gis_urban_renewal_fbc765da_a225ac29.append_gis_urban_renewal_fbc765da_c7587560", title: "מתחמי התחדשות עירונית מוכרזים ותוכניות המתאר של ההתחדשות העירונית (משרד הבינוי והשיכון)" },
    ],
  },
  edu: {
    page: "/teach",
    name: "חינוך",
    tools: ["flight", "measure", "section", "timelapse", "export"],
    layers: [["pl-shkifut-schools", "בתי ספר: שקיפות בחינוך"],
      ["ov:govmap_17_ff5573d4_1264a87f", "בתי ספר"],
      ["ov:govmap_18_5e512807_af3fceaf", "גני ילדים"],
      ["ov:govmap_457_ceb67bdc_a0823e94", "בתי ספר שדה"],
      ["ov:govmap_235382_385463fa_8fd12ffa", "מוסדות להשכלה גבוהה"],
      ["ov:govmap_30_495a999f_52e1ff06", "בתי ספר של המינהל לחינוך התיישבותי"],
      ["ov:govmap_244250_6b05264f_7cc1242c", "רמת השכלה לפי אזור"]],
  },
  geo: {
    page: "/earth",
    name: "גיאוגרפיה",
    tools: ["flight", "section", "timelapse", "export"],
    layers: ["l-hillshade", "l-contours",
      ["ov:govmap_233418_ad54a03c_33cffa01", "העתקים פעילים"],
      ["ov:govmap_234663_ef6b1cc5_1e794d17", "כמות משקעים שנתית"],
      ["ov:govmap_235080_af2213a7_840fd4c4", "קווי הצחיחות"],
      ["ov:append_agromet_stations_8a8aad9b_e795ec6f", "תחנות מטאורולוגיות חקלאיות"],
      ["sat-wc", "כיסוי קרקע WorldCover"], "moag-tx", "sat-lst",
      ["ov:append_iaa_survey_sites_d5ab2ea2_e152fa4f", "אתרי הסקר הארכיאולוגי"],
      ["ov:append_iaa_survey_maps_252cbd13_cc91eebf", "גיליונות מפת הסקר הארכיאולוגי"]],
  },
  eco: {
    page: "/nature",
    name: "טבע",
    tools: ["timelapse", "dominance", "sight", "measure"],
    layers: [["ov:govmap_235798_f59d9ecb_05fae5af", "שמורות טבע וגנים לאומיים"],
      ["ov:govmap_303_ef3f775f_a6318480", "רגישות שטחים פתוחים"],
      ["ov:govmap_289_8937b17b_5a53aae1", "טבע עירוני: ממצאים"],
      ["ov:govmap_216478_298b844f_6aaa2164", "שמורות וגנים מוצעים"],
      ["sat-wc", "כיסוי קרקע WorldCover"], ["sat-s2", "Sentinel-2 עדכני"], "moag-fr",
      ["ov:govmap_212874_eca548c3_6a939402", "ממצאים בסקרי טבע"], "kkl-em", "kkl-wp", "kkl-bw", "kkl-rs"],
  },
  avi: {
    page: "/fly",
    name: "תעופה",
    tools: ["flt", "sim", "flight", "sight", "section"],
    layers: ["ly-air", "avn-ra", "avn-cz", "avn-rt", "avn-fd", "avn-dr", "avn-na", "avn-nt", "avn-lm",
      ["ov:govmap_227260_99ef66dd_21998e35", "רעש מטוסים"],
      ["ov:govmap_301_6b519171_91b518f8", "חשיפה לרעש משדות תעופה"],
      ["ov:govmap_243692_5d5ee4ad_3b0aa95e", "שדות תעופה (תמ\"א 35)"],
      ["ov:append_airstrip_44ad8cdc", "מנחתים"],
      ["ov:govmap_453_2cbe327a_9de810e1", "נתיבי טיסה אזרחיים"],
      ["ov:govmap_167_d6a11d75_de1dc64b", "מגבלות תעופה לשמירת טבע"],
      "ly-rr"],
    sets: [
      { name: "רחפנים: כל ההגבלות", q: "b=streets&avn=on:ra.cz.dr.na", title: "האזורים שפורסמו לכטב\"ם, ויחד איתם אזורים אסורים, אזורי פיקוח ושמורות טבע. לא לניווט ולא לתכנון טיסה" },
      { name: "טיסה פרטית", q: "b=streets&avn=on:ra.cz.fd.rt", title: "אזורים אסורים ומוגבלים, אזורי פיקוח, נתיבי CVFR, שדות ומנחתים. לא לניווט ולא לתכנון טיסה" },
      { name: "מעל שמורות טבע", q: "b=terrain&avn=on:na", title: "הגבלות הטיסה בשמורות טבע, בגנים לאומיים ובאתרי קינון. לא לניווט ולא לתכנון טיסה" },
    ],
  },
  law: {
    page: "/law",
    name: "משפט",
    tools: ["rulings", "crime", "measure", "section", "sight"],
    // the plugin's toggle appears once plugins.js has loaded it (extendLayers redraws)
    layers: [["pl-tabu-verdicts", "פסקי דין של המפקחים על רישום מקרקעין"],
      ["pl-tagit-tob", "פסקי דין בעבירות תכנון ובנייה"],
      ["pl-tagit-sentences", "גזרי דין פליליים"],
      ["pl-tagit-appeals", "ערעורים פליליים"],
      ["pl-tagit-defamation", "פסקי דין בלשון הרע"],
      ["pl-tagit-foi", "פסקי דין בחופש מידע"],
      ["pl-tagit-arrests", "החלטות מעצר"],
      ["pl-tagit-hcj", "פסקי דין של בג\"ץ"],
      ["pl-tagit-class", "תובענות ייצוגיות"],
      ["pl-tagit-conditional", "הסדרים מותנים"],
      ["ov:govmap_238500_829613d4_ccac8d05", "שומות מכריעות"],
      ["ov:govmap_242719_95a20aae_2abf506a", "החלטות ועדת השגות על שומות רמ\"י"],
      ["ov:govmap_242721_e1ed53fd_256b7b0b", "החלטות בהשגה ראשונה (רמ\"י)"],
      ["ov:govmap_242720_701ca357_3b0a30ea", "החלטות ועדת השגות לפיצוי הפקעה"],
      ["ov:govmap_230790_a8083dee_ccdc7201", "מחוזות הרשות השופטת"],
      ["ov:govmap_230702_9636e468_b42da659", "תחומי שיפוט, בית המשפט לענייני משפחה"],
      ["ov:govmap_215_a1837a6d_30cd114d", "בתי המשפט"],
      ["ov:govmap_29_239efc6d_9ddc3c4f", "בתי דין רבניים"],
      ["ov:govmap_171_93f9480d_335fb6c1", "משרד המשפטים: יחידות ולשכות"],
      ["ov:govmap_125_eddf0e6e_53d1b1e3", "רשויות מקומיות (שטחי שיפוט)"],
      ["ov:govmap_202_4df04ad3_e9dbbf16", "מרחבי תכנון"],
      ["ov:govmap_24_62c3f626_b10742b8", "אזורי תחנות משטרה"],
      ["ov:govmap_190_8debf97a_74e86305", "צווי הפקעה (יו\"ש)"],
      ["ov:govmap_236003_6df16b55_7fbfc2bf", "שטחי A ו-B"]],
    // one press shows a whole group (up to OVER's 5 layers at once); see setsDraw
    sets: [
      { name: "פסקי דין של המפקחים", q: "b=streets&pl=on:tabu-verdicts", title: "פסקי הדין וההחלטות של המפקחים על רישום מקרקעין, כל אחד בחלקה שבה עסק" },
      { name: "פסקי דין בתכנון ובנייה", q: "b=streets&pl=on:tagit-tob", title: "גזרי דין והכרעות דין של בתי המשפט לעניינים מקומיים בעבירות תכנון ובנייה, כל אחד במקום הנכס כפי שהוא כתוב בהחלטה" },
      { name: "פסיקה לפי מקום (TAG-IT)", q: "b=streets&pl=on:tagit-sentences.tagit-appeals.tagit-defamation.tagit-foi.tagit-arrests.tagit-hcj.tagit-class.tagit-conditional", title: "גזרי דין, ערעורים, לשון הרע, חופש מידע, מעצרים, בג\"ץ, תובענות ייצוגיות והסדרים מותנים, כל מסמך במקומות שהוא מזכיר. לא כל מקום הוא מקום התיק" },
      { name: "שומות מכריעות", q: "b=streets&ov=i:govmap_238500_829613d4_ccac8d05", title: "שומות מכריעות (היטל השבחה ופיצויים), כל שומה בחלקה שלה" },
      { name: "השגות על שומות רמ\"י", q: "b=streets&ov=i:govmap_242719_95a20aae_2abf506a.govmap_242721_e1ed53fd_256b7b0b.govmap_242720_701ca357_3b0a30ea", title: "החלטות בהשגה ראשונה, החלטות ועדת ההשגות על שומות רשות מקרקעי ישראל, והחלטות ועדת ההשגות לפיצוי הפקעה" },
      { name: "בתי משפט ותחומי שיפוט", q: "b=streets&ov=i:govmap_215_a1837a6d_30cd114d.govmap_230790_a8083dee_ccdc7201.govmap_230702_9636e468_b42da659.govmap_29_239efc6d_9ddc3c4f.govmap_171_93f9480d_335fb6c1", title: "בתי המשפט, מחוזות הרשות השופטת, תחומי בתי המשפט לענייני משפחה, בתי הדין הרבניים ויחידות משרד המשפטים" },
      { name: "רשויות, תכנון ומשטרה", q: "b=streets&ov=i:govmap_125_eddf0e6e_53d1b1e3.govmap_202_4df04ad3_e9dbbf16.govmap_24_62c3f626_b10742b8.govmap_168_0c0bc394_a838cf10.govmap_236003_6df16b55_7fbfc2bf", title: "שטחי השיפוט של הרשויות המקומיות, מרחבי התכנון, אזורי תחנות המשטרה ושטחי A ו-B" },
    ],
  },
  welfare: {
    page: "/welfare",
    name: "רווחה",
    // the parcel card has the socio-economic cluster and crime of the stat area; measure for walking distances
    tools: ["bld", "measure", "re"],
    // one layer with every frame and its own filters (welfare.js); the sets below pick audiences
    layers: [["ly-wf", "מסגרות רווחה"],
      ["ov:append_cbs_pub_file_afb48290_5fa5cab4", "מדד חברתי-כלכלי לאזור סטטיסטי (2021)"],
      ["ov:govmap_199_4ad762a8_07768fbe", "שכונות בפריפריה החברתית"],
      ["ov:govmap_439_44493e6c_fd5f7490", "מחוזות הרווחה"],
      ["ov:govmap_110_0bffab37_514c6d38", "סניפי ביטוח לאומי"],
      ["ov:govmap_111_4dae74fc_79d566ad", "ועדות סיעוד"],
      ["ov:govmap_101_adf4d128_44073750", "מרפאות בריאות הנפש"],
      ["ov:govmap_218626_b6dfa1ae_389d4e98", "לשכות שירות התעסוקה"],
      ["ov:append_climate_risks_layer_084db05d_2ed35d0b", "פגיעות לעומס חום: אוכלוסייה מבוגרת"],
      ["ov:govmap_18_5e512807_af3fceaf", "גני ילדים"],
      ["pl-shkifut-schools", "בתי ספר: שקיפות בחינוך"],
      ["ov:append_bus_stops_61bf506b", "תחנות תחבורה ציבורית"],
      "ly-re"],
    sets: [
      { name: "כל מסגרות הרווחה", q: "b=streets&wf=on:1", title: "כל המסגרות שבפיקוח משרד הרווחה בשכבה אחת, עם סינון לפי קהל יעד, סוג, בעלות וארגון" },
      { name: "ילדים ומשפחות", q: "b=streets&wf=a:k.f&pl=on:shkifut-schools&ov=i:govmap_18_5e512807_af3fceaf", title: "מסגרות הרווחה לילדים ולמשפחות, בתי הספר וגני הילדים" },
      { name: "נוער בסיכון", q: "b=streets&wf=a:y&ov=i:govmap_199_4ad762a8_07768fbe.append_cbs_pub_file_afb48290_5fa5cab4", title: "מסגרות לנוער ולצעירים בסיכון, השכונות בפריפריה החברתית והמדד החברתי-כלכלי" },
      { name: "אזרחים ותיקים", q: "b=streets&wf=a:e&ov=i:govmap_111_4dae74fc_79d566ad.append_climate_risks_layer_084db05d_2ed35d0b.append_bus_stops_61bf506b", title: "מסגרות לאזרחים ותיקים, ועדות הסיעוד, פגיעות האוכלוסייה המבוגרת לעומס חום, ותחנות התחבורה הציבורית" },
      { name: "מוגבלויות ותעסוקה", q: "b=streets&wf=a:d&ov=i:govmap_218626_b6dfa1ae_389d4e98.govmap_110_0bffab37_514c6d38.govmap_101_adf4d128_44073750", title: "מסגרות לאנשים עם מוגבלות, לשכות שירות התעסוקה, סניפי ביטוח לאומי ומרפאות בריאות הנפש" },
      { name: "מדד חברתי-כלכלי", q: "b=streets&wf=on:1&ov=i:append_cbs_pub_file_afb48290_5fa5cab4", title: "כל מסגרות הרווחה על רקע המדד החברתי-כלכלי של הלמ\"ס לאזורים סטטיסטיים" },
      { name: "דיור: בעלות ושכירות", q: "b=streets&pl=on:cbs-own-2022.cbs-rent-2022", title: "אחוז משקי הבית בדירה בבעלות (אדום) ובשכירות (כחול) לפי אזור סטטיסטי, מפקד 2022 של הלמ\"ס. אפשר לכבות אחת מהן כדי לראות את השנייה לבד" },
    ],
  },
  env: {
    page: "/environment",
    name: "איכות סביבה",
    // time-lapse shows quarries, landfills and building over the years; measure for distances to a source
    tools: ["measure", "timelapse", "section"],
    layers: [["ly-aq", "איכות אוויר עכשיו"],
      ["ov:govmap_239769_6d4ecf1a_48a7c786", "מפל\"ס: פליטות מפעלים לסביבה (2025)"],
      ["ov:append_digumi_arubut_d99c8003", "זיהום אוויר מארובות (דיגומים)"],
      ["ov:govmap_282_0a6de12a_86357bef", "פליטות תחמוצות חנקן מכבישים"],
      ["sat-ai", "אירוסולים מהלוויין"],
      ["ov:govmap_251076_581d30c1_0e8a612a", "קרקעות מזוהמות"],
      ["ov:govmap_210792_54304519_4055a6d4", "מערומים ואתרי פסולת"],
      ["ov:govmap_230865_f405490b_ce2a9ee8", "אתרי טיפול וסילוק פסולת"],
      ["ov:govmap_220946_6e973cc6_e097df4b", "חציבה וכרייה פעילה"],
      ["ov:govmap_288_429214b3_ef68e16e", "אסבסט בקרקעות הגליל המערבי"],
      ["ov:govmap_227909_6c9d91fc_8cc57da1", "איכות המים בנחלים"],
      ["ov:govmap_274_861d6a66_214ba8b4", "מקורות זיהום נחלים"],
      ["ov:govmap_218356_9da45fad_c6a042cb", "מדד חוף נקי"],
      ["ov:govmap_233969_c7f06af6_dbd91d3f", "אנטנות סלולריות פעילות"],
      ["ov:govmap_287_1225646d_8034ebb9", "סקר ראדון"],
      ["ov:govmap_301_6b519171_91b518f8", "חשיפה לרעש משדות תעופה"],
      ["ov:append_climate_risks_layer_16eb4d35_8a368bc4", "עומס חום באזור סטטיסטי"], "kkl-fs"],
    sets: [
      { name: "אוויר", q: "b=streets&aq=on:1&ov=i:govmap_239769_6d4ecf1a_48a7c786.append_digumi_arubut_d99c8003.govmap_282_0a6de12a_86357bef", title: "איכות האוויר עכשיו בתחנות הניטור, המפעלים במרשם הפליטות לסביבה, דיגומי ארובות ופליטות תחמוצות חנקן מכבישים" },
      { name: "קרקע ופסולת", q: "b=sat&ov=i:govmap_251076_581d30c1_0e8a612a.govmap_210792_54304519_4055a6d4.govmap_230865_f405490b_ce2a9ee8.govmap_220946_6e973cc6_e097df4b.govmap_288_429214b3_ef68e16e", title: "קרקעות מזוהמות, מערומים ואתרי פסולת, אתרי טיפול וסילוק פסולת, חציבה וכרייה פעילה, ואסבסט בקרקעות הגליל המערבי" },
      { name: "נחלים וחופים", q: "b=streets&ov=i:govmap_227909_6c9d91fc_8cc57da1.govmap_274_861d6a66_214ba8b4.govmap_218356_9da45fad_c6a042cb", title: "איכות המים בנחלים, מקורות הזיהום שלהם, ומדד חוף נקי" },
      { name: "קרינה ורעש", q: "b=streets&ov=i:govmap_233969_c7f06af6_dbd91d3f.govmap_287_1225646d_8034ebb9.govmap_301_6b519171_91b518f8", title: "אנטנות סלולריות פעילות, סקר הראדון, והחשיפה לרעש משדות התעופה" },
      { name: "עומס חום", q: "b=streets&ov=i:append_climate_risks_layer_16eb4d35_8a368bc4.append_climate_risks_layer_084db05d_2ed35d0b.append_climate_risks_layer_a6a7f307_d27917bc", title: "עומס החום הממוצע בכל אזור סטטיסטי, ופגיעות המבוגרים והילדים הקטנים לעומס חום" },
    ],
  },
  war: {
    page: "/ironswords",
    name: "חרבות ברזל",
    // the October 7 database (unofficial, shown with its owners' approval): tool and layer
    // the IDF debriefs by community (official), a tool of its own, never beside the database
    tools: ["oct7", "idf"],
    // a ready view pressed while looking elsewhere goes to the Gaza envelope (index.html has the box)
    area: window.TOPO_PROFILE_START?.war.box,
    layers: [["ly-o7", "מאגר 7 באוקטובר"], ["ly-bm", "מודלים לפי תוכניות היתר"]],
    sets: [
      { name: "המאגר על צילום אוויר", q: "b=sat&o7l=on:1&bm=on:1", title: "המקומות שבהם נרצחו, נפלו או נחטפו אנשים מאז 7 באוקטובר 2023, על צילום אוויר, עם מודלים של מבנים. מקור לא רשמי: oct7database.com, באישור המאגר" },
    ],
  },
  crime: {
    page: "/crime",
    name: "פשיעה ואכיפה",
    // Israel Police cases (crime.js: tool and layer), police and prison layers through OVER, TAG-IT rulings
    org: "פשיעה ואכיפה", orgAll: "כל שכבות האכיפה",
    tools: ["crime", "rulings", "bld", "measure"],
    layers: [["ly-cr", "תיקי משטרה"],
      ["ov:govmap_168_0c0bc394_a838cf10", "תחנות ונקודות משטרה"],
      ["ov:govmap_24_62c3f626_b10742b8", "אזורי תחנות משטרה"],
      ["ov:govmap_200550_04b24106_4300aed4", "מרחבי משטרה"],
      ["ov:govmap_458_4597e4c0_5d88a3ec", "מחוזות משטרה"],
      ["ov:append_police_receptions_99a2b126", "יחידות משטרה שמקבלות קהל"],
      ["ov:govmap_191_a0246bf9_2ae2dcb8", "מעצרים ועצורים לפי תחנה"],
      ["ov:govmap_200719_595bbcaf_d3e3f7aa", "מתקני כליאה ומעצר"],
      ["ov:govmap_364_631345fb_bc867f43", "מצלמות אכיפה"],
      ["ov:govmap_227452_eb8b3726_b968186c", "תאונות דרכים"],
      ["ov:append_accid_taz_1037def1_4bca30f8", "תאונות דרכים לפי אזורי תנועה"],
      ["pl-tagit-sentences", "גזרי דין פליליים"],
      ["pl-tagit-arrests", "החלטות מעצר"],
      ["pl-tagit-appeals", "ערעורים פליליים"],
      ["pl-tagit-conditional", "הסדרים מותנים"],
      ["ov:append_cbs_pub_file_afb48290_5fa5cab4", "מדד חברתי-כלכלי, 2021"],
      ["ov:govmap_215_a1837a6d_30cd114d", "בתי המשפט"]],
    sets: [
      { name: "כל התיקים לפי יישוב", q: "b=streets&cr=on:1", title: "תיקים שנפתחו לכל 1,000 תושבים בשנה המלאה האחרונה, בכל יישוב ומועצה. תיקים שנפתחו, לא מדד לפשיעה." },
      { name: "עבירות רכוש", q: "b=streets&cr=g:3", title: "תיקים בעבירות כלפי הרכוש לכל 1,000 תושבים. תיקים שנפתחו, לא מדד לפשיעה." },
      { name: "אלימות (נגד גוף)", q: "b=streets&cr=g:1", title: "תיקים בעבירות נגד גוף לכל 1,000 תושבים. תיקים שנפתחו, לא מדד לפשיעה." },
      { name: "בתוך הערים", q: "b=streets&cr=l:a", title: "תיקים לכל 1,000 תושבים בכל אזור סטטיסטי, ביישובים שהמשטרה מפרסמת בהם אזורים. תיקים שנפתחו, לא מדד לפשיעה." },
      { name: "היערכות המשטרה", q: "b=streets&ov=i:govmap_168_0c0bc394_a838cf10.govmap_24_62c3f626_b10742b8.govmap_200550_04b24106_4300aed4.append_police_receptions_99a2b126", title: "תחנות ונקודות משטרה, אזורי התחנות והמרחבים, ויחידות שמקבלות קהל" },
      { name: "מעצרים וכליאה", q: "b=streets&ov=i:govmap_191_a0246bf9_2ae2dcb8.govmap_200719_595bbcaf_d3e3f7aa", title: "מעצרים ועצורים לפי תחנה, ומתקני הכליאה של שירות בתי הסוהר" },
      { name: "אכיפה בדרכים", q: "b=streets&ov=i:govmap_364_631345fb_bc867f43.govmap_227452_eb8b3726_b968186c", title: "מצלמות האכיפה האלקטרוניות ותאונות הדרכים. התאונות נראות מקרוב" },
      { name: "גזרי דין והחלטות מעצר", q: "b=streets&pl=on:tagit-sentences.tagit-arrests.tagit-appeals.tagit-conditional", title: "גזרי דין, החלטות מעצר, ערעורים פליליים והסדרים מותנים, כל מסמך במקומות שהוא מזכיר. לא כל מקום הוא מקום התיק" },
      { name: "מדד חברתי-כלכלי", q: "b=streets&ov=i:append_cbs_pub_file_afb48290_5fa5cab4", title: "המדד החברתי-כלכלי של הלמ\"ס לפי אזור סטטיסטי, לקריאה לצד תיקי המשטרה. ששני דברים נמצאים באותו מקום לא אומר שאחד גורם לשני" },
    ],
  },
  arch: {
    page: "/building",
    name: "תכנון ובנייה",                        // was "אדריכלות" at /architecture until 2026-12-30; the id stays, viewers have it stored
    // buildings: the models from permit plans first, then heritage, renewal, green building and plans. A ready view with
    // area and home is of one city: pressed while looking elsewhere, it goes there; with home alone it always goes
    tools: ["bm", "sun", "sight", "filelayer", "export", "section", "measure", "bld"],
    layers: [["ly-bm", "מודלים לפי תוכניות היתר"], "ly-bld", "l-buildings",
      ["ov:govmap_442_7e4323a2_2c6b3fe1", "אתרי מורשת לאומית"],
      ["ov:govmap_233568_cb42176a_641cbfb5", "אתרי מורשת עולמית"],
      ["ov:govmap_248355_c37dbc80_5c04f467", "מכלולי שימור (תמ\"א 35)"],
      ["ov:append_jerusalem_gis_layer_4e14a822_4bd1732f", "רשימת השימור, ירושלים"],
      ["ov:append_jerusalem_gis_layer_f0d44222_bccf516a", "מתחמים לשימור, ירושלים"],
      ["ov:govmap_211891_ee0fe07e_8b88b2e8", "מבנים לשימור, באר שבע"],
      ["ov:govmap_237392_28d22b89_ce016236", "תיקי תיעוד, באר שבע"],
      ["ov:govmap_249567_03a215f8_2bdce5bb", "אתרים לשימור, אשקלון"],
      ["ov:append_gis_urban_renewal_fbc765da_a225ac29", "מתחמי התחדשות עירונית"],
      ["ov:append_gis_urban_renewal_fbc765da_c7587560", "תוכניות התחדשות עירונית"],
      ["ov:append_greenbuildings_4da69da6", "מבנים ירוקים"],
      ["ov:govmap_268_a385d740_d3965af2", "בנייה ירוקה בתוכניות בניין עיר"],
      ["ov:append_mavat_landuse_eb1a4cf3_92bc707f", "ייעודי קרקע לפי תוכנית"], "avn-lm",
      ["ov:parcelref_76f0e069", "תיקי רישוי ובנייה, ירושלים"]],
    sets: [
      { name: "מגדלי תל אביב ורמת גן", q: "b=streets&bm=on:1", area: [34.77, 32.05, 34.82, 32.10], home: "15.4/32.0735/34.7905/-20/62", title: "מודלים של המגדלים לפי תוכניות ההיתר, עם תצלום על הגגות ועל הקירות. מודל לפי התוכנית, לא לפי מה שנבנה" },
      { name: "מבני ציבור בירושלים", q: "b=streets&bm=on:1", area: [35.18, 31.76, 35.24, 31.79], home: "15.6/31.7768/35.2035/-20/55", title: "קריית הממשלה, מוזיאון ישראל, גבעת רם ומבנים נוספים, קומה אחרי קומה, לפי תוכניות ההיתר" },
      { name: "גובה בניינים", q: "b=streets&buildings=on:1", title: "מספר הקומות והגובה של כל בניין, וכרטיס חלקה בלחיצה" },
      { name: "אתרי מורשת", q: "b=terrain&ov=i:govmap_442_7e4323a2_2c6b3fe1.govmap_233568_cb42176a_641cbfb5.govmap_248355_c37dbc80_5c04f467", home: "7.8/31.75/35/0/0", title: "אתרי המורשת הלאומית, אתרי מורשת עולמית ומכלולי השימור של תמ\"א 35, בכל הארץ" },
      { name: "שימור בירושלים", q: "b=streets&ov=i:append_jerusalem_gis_layer_f0d44222_bccf516a.append_jerusalem_gis_layer_4e14a822_4bd1732f", area: [35.15, 31.73, 35.26, 31.82], home: "14.5/31.7815/35.2185/0/0", title: "רשימת השימור העירונית ומתחמי השימור" },
      { name: "שימור בבאר שבע", q: "b=streets&ov=i:govmap_211891_ee0fe07e_8b88b2e8.govmap_237392_28d22b89_ce016236", area: [34.76, 31.22, 34.83, 31.28], home: "15/31.2405/34.788/0/0", title: "מבנים לשימור לפי דרגת השימור, ותיקי התיעוד" },
      { name: "התחדשות עירונית", q: "b=streets&ov=i:append_gis_urban_renewal_fbc765da_a225ac29.append_gis_urban_renewal_fbc765da_c7587560", title: "מתחמי ההתחדשות העירונית המוכרזים ותוכניות ההתחדשות (משרד הבינוי והשיכון)" },
      { name: "בנייה ירוקה", q: "b=streets&ov=i:append_greenbuildings_4da69da6.govmap_268_a385d740_d3965af2", title: "מבנים שנבדקו לפי התקן לבנייה ירוקה, ותוכניות בניין עיר עם הוראות לבנייה ירוקה" },
      { name: "מגבלות סביב שדות תעופה", q: "b=streets&avn=on:lm", area: [34.76, 31.92, 34.97, 32.22], home: "10.4/32.05/34.87/0/0", title: "מישורי גובה לבנייה ואזורי רעש סביב שדה התעופה הרצליה, וקווי מגבלת גובה, ציפורים ורעש סביב נתב\"ג. לא תשובה לשאלה אם מותר לבנות" },
    ],
  },
  jlm: {
    page: "/jerusalem",
    name: "ירושלים",
    // a city, not a field: models from permit drawings, the municipality's GIS server and its
    // licensing archive, all through OVER. org: the ready views end with a button that lists all
    // of that source's layers; area/home: a ready view pressed outside the city flies to it
    org: "GIS ירושלים", orgAll: "כל שכבות העירייה",
    area: [35.08, 31.70, 35.27, 31.89],
    home: "12.6/31.778/35.215/0/0",
    tools: ["bm", "bld", "sun", "sight", "measure", "re"],
    layers: [["ly-bm", "מודלים לפי תוכניות היתר"], "ly-bld",
      ["ov:parcelref_76f0e069", "תיקי רישוי ובנייה (ארכיון ההנדסה)"],
      ["ov:append_jerusalem_gis_layer_7ae3aeb0_1f30b0d2", "גבולות תב\"ע"],
      ["ov:append_jerusalem_gis_layer_4fb079c7_ba3d236e", "ייעודי קרקע"],
      ["ov:append_jerusalem_gis_layer_ba684067_6aa74816", "תוכנית מתאר 2000"],
      ["ov:append_jerusalem_gis_layer_561eeda6_b661b377", "פינוי בינוי"],
      ["ov:append_jerusalem_gis_layer_d04cecf8_9183d90f", "תמ\"א 38"],
      ["ov:append_jerusalem_gis_layer_1674cace_0a29cb04", "התחדשות עירונית: תוכניות בהתהוות"],
      ["ov:append_jerusalem_gis_layer_ffa46af3_9d71e512", "התחדשות עירונית: תוכניות מאושרות"],
      ["ov:append_jerusalem_gis_layer_d76f8e6b_7c2b9d8b", "היתרי חפירה בתוקף"],
      ["ov:append_jerusalem_gis_layer_f256ad7c_e6b4d91d", "פרויקטים של חברת מוריה"],
      ["ov:append_jerusalem_gis_layer_4e14a822_4bd1732f", "רשימת השימור העירונית"],
      ["ov:append_jerusalem_gis_layer_f0d44222_bccf516a", "מתחמים לשימור"],
      ["ov:append_jerusalem_gis_layer_3a18ba54_032abbdb", "העיר ההיסטורית"],
      ["ov:append_jerusalem_gis_layer_f369c078_046611ef", "מונומנטים"],
      ["ov:append_jerusalem_gis_layer_1c04523c_75958996", "רכבת קלה: קווים קיימים"],
      ["ov:append_jerusalem_gis_layer_f9812e17_14ceb59c", "רכבת קלה: הרשת העתידית"],
      ["ov:append_jerusalem_gis_layer_4dfd1349_e8e33e3e", "רכבת קלה: תחנות קיימות"],
      ["ov:append_jerusalem_gis_layer_f72d8312_b1ca486c", "שבילי אופניים קיימים"],
      ["ov:append_jerusalem_gis_layer_97df55bc_0345ee24", "שכונות"],
      ["ov:append_jerusalem_gis_layer_fbdbb180_96ada017", "מבני ציבור"],
      ["ov:append_jerusalem_gis_layer_a19ce678_0785bffb", "מרכזי ספורט ופנאי"],
      ["ov:append_jerusalem_gis_layer_a48d33d3_24257e46", "גינות קהילתיות"],
      ["ov:append_jerusalem_gis_layer_e83210e1_8b9641b1", "מקלטים ציבוריים"],
      ["ov:append_jerusalem_gis_layer_bbea6f01_53c283d1", "עצים מיוחדים"],
      ["ov:append_jerusalem_gis_layer_c43586e9_181641ed", "אתרי טבע עירוני"],
      ["ov:append_jerusalem_gis_layer_c6005202_1a5cd605", "גבול העיר"]],
    sets: [
      { name: "מודלים תלת-ממדיים", q: "b=streets&bm=on:1", title: "מודלים של בניינים בירושלים, קומה אחרי קומה, לפי תוכניות ההיתר. מודל לפי התוכנית, לא לפי מה שנבנה" },
      { name: "תיקי רישוי ובנייה", q: "b=streets&ov=i:parcelref_76f0e069", title: "ארכיון ההנדסה של העירייה: כל חלקה לפי מספר הרשומות. לחיצה על חלקה מציגה את התיקים שלה, עם קישור לכל תיק" },
      { name: "תכנון", q: "b=streets&ov=i:append_jerusalem_gis_layer_ba684067_6aa74816.append_jerusalem_gis_layer_7ae3aeb0_1f30b0d2", title: "תוכנית מתאר 2000 וגבולות התב\"ע" },
      { name: "התחדשות עירונית", q: "b=streets&ov=i:append_jerusalem_gis_layer_561eeda6_b661b377.append_jerusalem_gis_layer_d04cecf8_9183d90f.append_jerusalem_gis_layer_1674cace_0a29cb04.append_jerusalem_gis_layer_ffa46af3_9d71e512", title: "פינוי בינוי, תמ\"א 38, ותוכניות התחדשות בהתהוות ומאושרות" },
      { name: "עבודות ופרויקטים", q: "b=streets&ov=i:append_jerusalem_gis_layer_d76f8e6b_7c2b9d8b.append_jerusalem_gis_layer_f256ad7c_e6b4d91d", title: "היתרי חפירה בתוקף ופרויקטים בהתהוות של חברת מוריה" },
      { name: "שימור ומורשת", q: "b=streets&ov=i:append_jerusalem_gis_layer_3a18ba54_032abbdb.append_jerusalem_gis_layer_f0d44222_bccf516a.append_jerusalem_gis_layer_89f9c493_21b48a1e.append_jerusalem_gis_layer_f369c078_046611ef.append_jerusalem_gis_layer_4e14a822_4bd1732f", title: "העיר ההיסטורית, מתחמים לשימור, חומת העיר העתיקה, מונומנטים ורשימת השימור העירונית" },
      { name: "רכבת קלה ואופניים", q: "b=streets&ov=i:append_jerusalem_gis_layer_f9812e17_14ceb59c.append_jerusalem_gis_layer_1c04523c_75958996.append_jerusalem_gis_layer_4dfd1349_e8e33e3e.append_jerusalem_gis_layer_faa041d8_f292af8e.append_jerusalem_gis_layer_f72d8312_b1ca486c", title: "קווי הרכבת הקלה והתחנות, הקיימים והעתידיים, ושבילי האופניים הקיימים" },
      { name: "חיי השכונה", q: "b=streets&ov=i:append_jerusalem_gis_layer_fbdbb180_96ada017.append_jerusalem_gis_layer_a19ce678_0785bffb.append_jerusalem_gis_layer_a48d33d3_24257e46.append_jerusalem_gis_layer_e83210e1_8b9641b1", title: "מבני ציבור, מרכזי ספורט ופנאי, גינות קהילתיות ומקלטים ציבוריים" },
    ],
  },
  transit: {
    page: "/transit",
    name: "תחבורה ציבורית",
    // the light rail layer (lightrail.js) first; the trains, the metro, buses and lanes come from OVER
    tools: ["measure", "section", "filelayer", "export"],
    layers: [["ly-lrt", "הרכבת הקלה"],
      ["ov:govmap_240756_11323df1_2054dc70", "תחנות רכבת ישראל"],
      ["ov:govmap_240752_bad7af62_5cd291bd", "מסילות רכבת ישראל לפי סטטוס"],
      ["ov:append_metro_line_90b23bd7", "מטרו גוש דן: קווים"],
      ["ov:govmap_151_d44b503b_534dbc75", "מטרו גוש דן: תחנות"],
      ["ov:append_bus_stops_61bf506b", "תחנות אוטובוס ותחבורה ציבורית"],
      ["ov:govmap_217789_f4f7c657_042d29e9", "תחנות מטרונית, חיפה"],
      ["ov:append_jerusalem_gis_layer_a213a37d_9e2d44ee", "קווי אוטובוס, ירושלים"],
      ["ov:append_nataz_kayam_7062fbba_6ac297cb", "נתיבי העדפה קיימים"],
      ["ov:append_nataz_strategic_217b7f20", "נתיבי העדפה עתידיים"],
      ["ov:govmap_236712_b1aad78e_c727a2a5", "נתיבים מהירים"],
      ["ov:append_park_n_ride_8c523ea7_ff708245", "חניוני חנה וסע"],
      ["ov:append_bus_terminal_fcl_fc02bb98_15e4d0e2", "מסופי אוטובוסים קיימים"],
      ["ov:append_bus_terminal_strat_0a1db186", "מסופי אוטובוסים מתוכננים"],
      ["ov:append_rail_strategic_4649e56c_ca778607", "רכבת, תוכנית אסטרטגית: מסילות"],
      ["ov:append_rail_strat_station_1ec26577_d92803f7", "רכבת, תוכנית אסטרטגית: תחנות"],
      ["ov:append_rail_flow_2040_8ba18eb9_4163d21d", "רכבת: תחזית נוסעים ל-2040"],
      ["ov:append_levelseparation_1ffb3f54_58612e24", "הפרדות מפלסיות ברכבת"]],
    sets: [
      { name: "הרכבת הקלה בירושלים", q: "b=streets&lrt=c:j", area: [35.08, 31.70, 35.27, 31.89], home: "12/31.785/35.21/0/0", title: "כל הקווים בירושלים: מה פועל, מה בהקמה ומה מתוכנן" },
      { name: "הרכבת הקלה בגוש דן", q: "b=streets&lrt=c:t", area: [34.70, 31.95, 34.95, 32.20], home: "11.6/32.06/34.81/0/0", title: "הקו האדום, הקו הירוק והקו הסגול" },
      { name: "מה כבר פועל", q: "b=streets&lrt=s:r", title: "רק הקווים שנוסעים בהם היום" },
      { name: "מתחת לקרקע", q: "b=streets&lrt=g:u", title: "רק המנהרות והתחנות התת-קרקעיות של הרכבת הקלה" },
      { name: "מטרו גוש דן", q: "b=streets&lrt=c:t&ov=i:append_metro_line_90b23bd7.govmap_151_d44b503b_534dbc75;k:0-1f3a5f_1-1f3a5f", area: [34.70, 31.85, 34.95, 32.25], home: "10.6/32.06/34.84/0/0", title: "קווי המטרו המתוכננים M1, M2 ו-M3 ותחנותיהם, יחד עם הרכבת הקלה" },
      { name: "רכבת ישראל", q: "b=streets&ov=i:govmap_240752_bad7af62_5cd291bd.govmap_240756_11323df1_2054dc70", home: "8/31.95/34.95/0/0", title: "המסילות ותחנות הנוסעים בכל הארץ. לחיצה על מסילה מציגה את הסטטוס שלה" },
      { name: "אוטובוסים ומסופים", q: "b=streets&ov=i:append_bus_stops_61bf506b.append_bus_terminal_fcl_fc02bb98_15e4d0e2.append_nataz_kayam_7062fbba_6ac297cb;k:0-5b7083", title: "תחנות, מסופים ונתיבי העדפה קיימים. התחנות מופיעות מזום 10" },
      { name: "חנה וסע", q: "b=streets&lrt=on:1&ov=i:append_park_n_ride_8c523ea7_ff708245.govmap_240756_11323df1_2054dc70", title: "חניוני חנה וסע ליד הרכבת והרכבת הקלה" },
      { name: "מסילות לאורך השנים", q: "b=terrain&ov=i:govmap_239840_b892940c_8a9e3b56.govmap_239841_31fcf0c5_71d9ddb6.govmap_239842_f874830c_985ef2cc.govmap_239843_82b804f2_be12b4fc", home: "8/31.95/34.95/0/0", title: "מסילות מ-1920 עד 2005 בארבע תקופות, כל תקופה בצבע שלה (אטלס ישראל)" },
      { name: "תוכנית אסטרטגית לרכבת", q: "b=streets&ov=i:append_rail_strategic_4649e56c_ca778607.append_rail_strat_station_1ec26577_d92803f7", home: "8/31.95/34.95/0/0", title: "המסילות והתחנות בתוכנית האסטרטגית של משרד התחבורה" },
    ],
  },
};

let cur = "";
let ctx = {};

export function get() { return cur; }
// search.js: does the current profile put this item first? (a tool "t:ride", a layer
// input id, or an OVER table id)
export function prefers(id) {
  const p = PROFILES[cur];
  if (!p || !id) return false;
  if (id.startsWith("t:")) return p.tools.includes(id.slice(2));
  return p.layers.some((l) => [].concat(l)[0] === id || [].concat(l)[0] === "ov:" + id);
}

export function set(id, via) {
  id = PROFILES[id] ? id : "";
  const prev = cur;
  if (id === prev) return;
  cur = id;
  try { if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY); } catch {}
  draw();
  document.dispatchEvent(new CustomEvent("topo:profile", { detail: { profile: id, prev, via } }));
}

// ---------- the menu: "התאמה אישית" ----------
function menuDraw() {
  let box = $("prof-menu");
  if (!box) {
    box = document.createElement("div");
    box.id = "prof-menu";
    box.className = "menu-set";
    box.innerHTML = '<h3>התאמה אישית</h3><p class="fine">הכלים והשכבות של התחום שלכם יופיעו ראשונים. שום דבר לא מוסתר. <span aria-hidden="true">↗</span> פותח דף קצר על התחום.</p><div class="chips" id="prof-chips" role="group" aria-label="התאמה אישית"></div>';
    const mouse = $("menu").querySelector(".menu-set");
    $("menu").insertBefore(box, mouse);
  }
  const chips = $("prof-chips");
  chips.innerHTML = "";
  for (const [id, p] of [["", { name: "בלי התאמה" }], ...Object.entries(PROFILES)]) {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.profile = id || "none";
    b.textContent = p.name;
    b.setAttribute("aria-pressed", String(id === cur));
    b.classList.toggle("on", id === cur);
    b.onclick = () => {
      if (id === cur) return;
      set(id, "menu");
      ctx.closeMenu && ctx.closeMenu();
      if (id) toastOk(`הותאם ל${p.name}. הכלים שלכם בראש "כלים", והשכבות בראש "שכבות".`);
      else toastOk("ההתאמה בוטלה. הסדר חזר לרגיל.");
    };
    if (!p.page) { chips.appendChild(b); continue; }
    // the chip and a small link to the field's landing page, side by side
    const item = document.createElement("span");
    item.className = "prof-item";
    const a = document.createElement("a");
    a.className = "prof-page";
    a.href = p.page;
    a.dataset.page = id;
    a.textContent = "↗";
    a.title = `על התחום: ${p.name}`;
    a.setAttribute("aria-label", `דף על התחום ${p.name}`);
    item.append(b, a);
    chips.appendChild(item);
  }
}

// a heading with the profile's name and a way to change it (opens the menu)
function head(text) {
  const h = document.createElement("h3");
  h.className = "sub prof-h";
  h.innerHTML = `<span></span> <button type="button" class="linkbtn prof-change">שינוי</button>`;
  h.firstChild.textContent = text;
  h.querySelector("button").onclick = () => ctx.openMenu && ctx.openMenu();
  return h;
}

// ---------- the tools list: "בשבילכם" ----------
function toolsDraw() {
  let box = $("tl-prof-box");
  if (!box) {
    box = document.createElement("div");
    box.id = "tl-prof-box";
    $("tl-recent-box").after(box);
  }
  box.innerHTML = "";
  const p = PROFILES[cur];
  box.hidden = !p;
  if (!p) return;
  box.appendChild(head(`בשבילכם: ${p.name}`));
  const grid = document.createElement("div");
  grid.className = "tl-grid";
  grid.id = "tl-prof";
  for (const k of p.tools) {
    const src = document.querySelector(`#sheet [data-pane="tools"] .tl-grid:not(#tl-recent):not(#tl-prof) :is([data-mode="${k}"], [data-act="${k}"])`);
    if (src) grid.appendChild(src.cloneNode(true));
  }
  box.appendChild(grid);
  ctx.wireTools && ctx.wireTools(grid);
}

// ---------- the layers panel: "השכבות שלכם" ----------
const ovRow = (t) => document.querySelector(`#ov-on .ov-row[data-table="${t}"] input`);
// plugins.js: plugins that name a profile join its layers ([profile, [input id, short name]])
export function extendLayers(pairs) {
  for (const [prof, entry] of pairs) {
    const p = PROFILES[prof];
    if (p && !p.layers.some((l) => [].concat(l)[0] === entry[0])) p.layers.push(entry);
  }
  if (PROFILES[cur]) layersDraw();
}

const labelOf = (inp) => {
  const lab = inp.closest("label");
  const t = (inp.dataset.name || (lab ? lab.textContent : inp.id)).replace(/\s+/g, " ").trim();
  return t.replace(/\s*\([^)]*\)\s*$/, "").replace(/:.*/, "").trim();
};
function layersSync() {
  // an OVER row unticked in the panel stays listed (hidden): the profile's row follows its tick
  for (const inp of document.querySelectorAll("#layers .prof-ov input[data-ov]")) { const o = ovRow(inp.dataset.ov); inp.checked = !!(o && o.checked); }
}
// the subject group (static/index.html, .ly-grp) a profile's OVER layers join
const OV_GROUP = { ride: "hike", hike: "hike", tree: "agri", agri: "agri", hydro: "water", plan: "city", edu: "city",
  geo: "sci", eco: "sci", avi: "live", law: "law", welfare: "city", env: "sci", war: "war", jlm: "city", arch: "city", crime: "law", transit: "city" };
// a toggle moves with what follows it up to the next toggle (its option block, notes)
const unit = (lab) => {
  const u = [lab];
  for (let n = lab.nextElementSibling; n && !n.matches("label.chk"); n = n.nextElementSibling) u.push(n);
  return u;
};
// the panel's own order, so a profile change (or none) puts everything back first
function panelReset() {
  const groups = [...document.querySelectorAll("#layers .ly-grp")];
  groups.forEach((g, i) => { if (g.dataset.ord == null) g.dataset.ord = i; });
  for (const g of groups) {
    const labs = [...g.querySelectorAll(":scope > label.chk")];
    labs.forEach((l, i) => { if (l.dataset.ord == null) l.dataset.ord = i; });
    const first = g.querySelector(":scope > summary");
    let at = first;
    for (const l of labs.filter((x) => !x.classList.contains("prof-ov")).sort((x, y) => x.dataset.ord - y.dataset.ord)) {
      const u = unit(l);
      at.after(...u);
      at = u[u.length - 1];
    }
    if (g.classList.contains("prof-g")) { g.open = false; g.classList.remove("prof-g", "all-star"); }
  }
  const sorted = groups.slice().sort((x, y) => x.dataset.ord - y.dataset.ord);
  const before = document.getElementById("ly-src");
  for (const g of sorted) before.before(g);
  for (const el of document.querySelectorAll("#layers .prof-ov")) el.remove();
  for (const el of document.querySelectorAll("#layers label.prof-star")) el.classList.remove("prof-star");
}
function layersDraw() {
  const box = $("ly-prof-sets");
  box.innerHTML = "";
  panelReset();
  const p = PROFILES[cur];
  if (!p) { drawSets(); return; }
  // the profile's layers: starred and first in their own subject group; its groups open and on top,
  // in the order of its list; its OVER layers as rows in the group that fits the field.
  // Nothing is copied, so every layer is in one place (docs/layers-panel-ux.md)
  const order = [];
  const firstOf = new Map();
  for (const l of p.layers) {
    const [key, short] = [].concat(l);
    let lab = null, g = null;
    if (key.startsWith("ov:")) {
      g = $("lg-" + (OV_GROUP[cur] || "sci"));
      lab = ovLabel(key.slice(3), short);
    } else {
      const inp = $(key);
      lab = inp && inp.closest(".ly-grp > label.chk");
      g = lab && lab.closest(".ly-grp");
    }
    if (!lab || !g) continue;
    lab.classList.add("prof-star");
    if (!order.includes(g)) order.push(g);
    const u = lab.isConnected ? unit(lab) : [lab];
    const at = firstOf.get(g) || g.querySelector(":scope > summary");
    at.after(...u);
    firstOf.set(g, u[u.length - 1]);
  }
  const top = document.querySelector("#layers .ly-grp");
  for (const g of order) {
    top.before(g); g.open = true; g.classList.add("prof-g");
    // a group that is all the profile's: the ★ on its title says so, not on every row
    g.classList.toggle("all-star", [...g.querySelectorAll(":scope > label.chk")].every((l) => l.classList.contains("prof-star")));
  }
  // the field's ready views, first in the one "תצוגות מוכנות" row (the viewer's own follow)
  const start = (window.TOPO_PROFILE_START || {})[cur];
  if (start && start.q) box.appendChild(setChip(`ברירת המחדל של ${p.name}`,
    "מחליף את מפת הרקע והשכבות בתצוגה הזאת בברירות המחדל של התחום (המפה נטענת מחדש, המקום נשמר)", start.q, "prof-def"));
  for (const s of p.sets || []) box.appendChild(setChip(s.name, s.title || "", s.q, "", s));
  if (p.org) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip prof-set";
    b.textContent = p.orgAll;
    b.title = `חיפוש בכל השכבות של ${p.org}`;
    b.onclick = () => document.dispatchEvent(new CustomEvent("topo:search-open", { detail: { scope: "org:" + p.org } }));
    box.appendChild(b);
  }
  drawSets();
  layersSync();
  $("layers").dispatchEvent(new Event("change", { bubbles: true }));   // group counts (layerpanel.js)
}
// an OVER table of the profile, as a row of its subject group (loaded only when ticked)
function ovLabel(t, short) {
  const lab = document.createElement("label");
  lab.className = "chk prof-ov";
  lab.title = "שכבה ממשלתית או עירונית (דרך גרסאות לעם). נטענת רק כשמסמנים אותה";
  const inp = document.createElement("input");
  inp.type = "checkbox";
  inp.id = "pov-" + t;
  inp.dataset.ov = t;
  inp.dataset.name = short;
  const span = document.createElement("span");
  span.textContent = short;
  inp.onchange = async (e) => {
    e.stopPropagation();   // not a panel toggle: the OVER row it opens is
    const o = ovRow(t);
    if (o) { if (o.checked !== inp.checked) { o.checked = inp.checked; o.dispatchEvent(new Event("change", { bubbles: true })); } }
    else if (inp.checked) { try { await overlayers.add(t, { fit: false }); } catch { /* overlayers says why */ } }
    layersSync();
  };
  lab.append(inp, " ", span, Object.assign(document.createElement("small"), { className: "prof-src", textContent: "OVER" }));
  return lab;
}
// a ready view of the field: one press shows its base map and layers in place of the view's own
// (the map reloads, the place stays)
function setChip(name, title, q, cls, place) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "chip prof-set" + (cls ? " " + cls : "");
  b.textContent = name;
  b.title = title;
  b.onclick = () => applyStart(q, place);
  return b;
}
// the keys a profile's start sets (the same as a saved layer set, layerpanel.js SET_KEYS)
const LOOK_KEYS = ["b", "y", "l", "v", "x", "sat", "moag", "kkl", "avn", "mt", "tun", "und", "brg", "ov", "pl", "realestate", "buildings", "wf", "aq", "o7l", "bm", "cr", "lrt"];
function applyStart(q, place) {
  const u = new URL(location.href);
  for (const k of LOOK_KEYS) u.searchParams.delete(k);
  for (const [k, v] of new URLSearchParams(q)) u.searchParams.set(k, v);
  // a city's view (the profile's, or this ready view's own) pressed while looking elsewhere goes to the city
  const { area, home } = place && place.home ? place : PROFILES[cur] || {}, at = /[#&]map=[\d.]+\/(-?[\d.]+)\/(-?[\d.]+)/.exec(u.hash);
  if (home && !area) u.hash = "map=" + home;      // a view of the whole country
  else if (area && !(at && +at[2] > area[0] && +at[2] < area[2] && +at[1] > area[1] && +at[1] < area[3])) u.hash = "map=" + (home || window.TOPO_BOX_VIEW(area));
  location.replace(u.toString());
}

function draw() {
  document.body.dataset.profile = cur || "";
  menuDraw();
  toolsDraw();
  layersDraw();
}

export function init(c) {
  ctx = c || {};
  try { cur = localStorage.getItem(KEY) || ""; } catch { cur = ""; }
  if (!PROFILES[cur]) cur = "";
  draw();
  // follow the panel's own toggles and OVER rows (modules restore them without events too)
  $("layers").addEventListener("change", (e) => { if (!e.target.closest(".prof-ov")) layersSync(); });
  new MutationObserver(layersSync).observe($("ov-on"), { childList: true, subtree: true });
  new MutationObserver(() => { if (!$("layers").hidden) layersSync(); }).observe($("layers"), { attributes: true, attributeFilter: ["hidden"] });
  // a link with ?p= picked the profile (the head of index.html stored it): say so once
  const l = window.TOPO_PROFILE_LINK;
  if (l) {
    window.TOPO_PROFILE_LINK = null;
    if (l.p !== l.prev) {
      document.dispatchEvent(new CustomEvent("topo:profile", { detail: { profile: l.p, prev: l.prev, via: "link" } }));
      // phones show the field's tools instead (main.js profShow); computers keep the notice
      if (l.p && matchMedia("(max-width: 760px)").matches && ctx.arrived) ctx.arrived(l.p);
      else if (l.p) toastOk(`המפה הותאמה ל${PROFILES[l.p].name}. אפשר לשנות בתפריט "עזרה והגדרות".`);
    }
  }
}
