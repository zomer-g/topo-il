# KKL open-data layers (`static/js/kkl.js`, link key `kkl`)

Checked 2026-12-17. Source: KKL's open GIS site, "אתר המידע הפתוח של ממ"ג קק"ל",
https://open-data-kkl.hub.arcgis.com (ArcGIS Hub site item `b306009242ef4c64b3fd43e3bdd6777a`,
org `utNNrmXb4IZOLXXs`, org key `kkl`, catalogue group `907b1cbd36d447359a907f38cd08374b`).

## Terms as found

There is no terms-of-use page and no licence. What the site says:

- Hub home page: KKL, "as a body acting for the public", invites the public to browse and use the
  layers, maps, apps and data (the page's own words begin "קק"ל מזמינה אתכם לעיין ולהשתמש").
- Hub site item, licence field: only a contact address for the GIS team (markk@kkl.org.il).
- Each dataset's licence field (most items) is the same disclaimer: KKL updates the information from
  time to time, it is not authoritative for registration, professional or any other purpose, and KKL
  bears no responsibility for its use. Two items add "בלמ"ס" (unclassified). Several items have an
  empty licence field. No item names an attribution text, a licence (CC or data.gov.il), commercial
  use, embedding, redistribution or caching.
- The hub's menu has "בקשה לקבלת שכבות שאינן באתר הפתוח" (a form to ask for layers not on the site).

What we take from that, conservatively:

| Question | Answer from the site | What we do |
| --- | --- | --- |
| Display | Invited ("לעיין ולהשתמש") | Shown as layers |
| Attribution | Not specified | Credit "קק"ל, אתר המידע הפתוח של ממ"ג קק"ל" with a link, on the map source and in every card |
| Disclaimer | On every item | Repeated in every card, in the layers panel sources and the help page |
| Commercial use | Not stated | Not relevant (the site is non-commercial for good) |
| Embedding in other sites | Not stated | Never in `/embed`: rows hidden, key not registered, `kkl` dropped by `embedrules.trim` and named in the embed dialog |
| Redistribution / copying | Not stated | Not copied: read live from KKL's servers, nothing stored on ours |
| Caching | Not stated | Only the browser's own in-memory cell cache for the visit |

If Guy wants embeds or a copy (for search, or a faster load), ask the GIS team at the address above
for a written licence first.

## Services

All public, no key. ArcGIS Online hosted feature services at
`https://services2.arcgis.com/utNNrmXb4IZOLXXs/arcgis/rest/services/` (CORS `*`), and three items on
KKL's own ArcGIS Server `https://kklrgm.kkl.org.il/kklags/rest/services/` (CORS echoes the asking
origin with credentials; it sets tracking cookies, so we fetch with `credentials: "omit"`). Both answer
`f=geojson`. No vector tile services. maxRecordCount 1000 to 2000; paging works.

| id | Layer | Service | Geometry | Count | Cell zoom / min zoom | Group | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| yr | יערות בניהול קק"ל | yaar_VIEW_OD/0 (oid FID) | polygon | 274 | 8 / 7 | agri | also in OVER as govmap_239037 (GovMap copy); the tree profile now uses ours |
| st | עומדי יער: תצורת צומח | SeMY_Stands__TTTSIBURI/0 | polygon | 15,117 | 13 / 13 | agri | coloured by ForestVegForm (coded); about 500 KB a z12 cell, so z13 |
| em | יחידות ממשק אקולוגי | Yehidot_Mimshak/0 | polygon | 516 | 9 / 9 | agri | centre and north only (31.5 to 32.9 N); coloured by primary designation; many coded fields |
| ap | תכנית אסטרטגית ליער: מכלולים | KKLASTRPLAN/4 | polygon | 149 | 8 / 7 | agri | outline only |
| fs | שטחי שריפות ביערות | FireScarsPublicView/0 | polygon | 8,163 | 10 / 9 | agri | coloured by fire year; 160 dated before 1990 (one 1900, a placeholder) shown grey |
| ft | מגדלי תצפית אש | kklrgm allLayersForAgol_b/FeatureServer/37 | point | 32 | 6 / 6 | agri | KKL's own server |
| gz | משבצות מרעה | GrazingAllocationPublicView/0 (oid OBJECTID_1) | polygon | 1,492 | 9 / 9 | agri | coloured by contract type |
| hk | הכשרות קרקע חקלאיות | KKLHachsharotKarkaOpenDataView/0 | polygon | 3,050 | 9 / 9 | agri | |
| wr | מאגרי מים של קק"ל | WaterReservoirsOpenDataView/0 | polygon | 210 | 9 / 8 | water | coloured by type; Date is ISO text |
| wp | בריכות חורף | Winter_Pools/0 | polygon | 103 | 9 / 9 | water | Hebrew field names; pool, flood zone, catchment |
| bk | תכנית אב לשבילי אופניים | TochnitAv/FeatureServer/9 (oid OBJECTID_1) | line | 1,036 | 9 / 8 | hike | dashed when STATUS is מתוכנן (789 of 1,036) |
| lk | מצפורי נוף | LookoutPoints/0 (oid FID) | point | 58 shown | 6 / 6 | hike | `display=1` only |
| bw | אתרי צפרות ביערות | Bird_watching_OD/15 | point | 11 | 6 / 6 | hike | name only |
| rs | מחקרים בתמיכת קק"ל | מחקרים_בתמיכת_קקל_-_עותק_לאתר_הפתוח/4 | point | 290 | 6 / 6 | sci | researchers' names not requested |

Coded values are named from each layer's own domains (its `?f=json`, read once when the layer is
first turned on).

## Left out, and why

- **קבוצות מינים ויחידות צומח 2024** (KKL_Forest_Area_Cover_Types_2024_view): 14 multipolygons that
  cover every forest; a single z10 cell is about 37 MB and 50 s even thinned. Would need tiles.
  The stands layer (st) gives the same picture.
- **תוכניות מפורטות: קווים כחולים, ייעודי קרקע** (kklrgm mapak/PlanDataMaps MapServer 0 and 1):
  land use in forest plans is already offered through OVER (govmap_239089) in the tree profile.
- **גבולות האזורים** (Ezorim): region manager's name and phone. **גושים יערניים** (Gushim): the
  forester's name and phone. **תחומי אחריות פקחים**: inspectors' names and mobile numbers. The
  region, block and district names already show in the forest and stand cards.
- **גבולות המרחבים** (3 polygons), **שטחי שכבת הניהול** (duplicates the forest layer),
  **מקרקעי ייעור** (10 regional polygons), **משרדי קק"ל** (18 offices): little use on this map.
- **שכבת מוקדי שריפה**: the same fires as points, with the mapper's name.
- **מרכזי הוקרה**: on a `dev` service of KKL's server, not meant as a stable public source.
- **דיווחי משקעים במרחב דרום**: 44 report sites with no readings in the layer, and the service is
  editable (Create, Update), which we never touch.
- The StoryMap, the research dashboard and the LYRX symbology items are not layers.

## Overlap with what we had

- OVER `govmap_239037_7571e130_ad4f3ef3` (יער בניהול קק"ל, a GovMap copy): replaced by `kkl-yr` in the
  tree profile. OVER `govmap_218876` (KKL sites and campgrounds) is not on the hub and stays in hike.
- MoAG forest reserves (`moag-fr`) are the declared reserves under the Forest Ordinance, a different
  thing from the forests KKL manages; both stay.

## Where they are

- Layers panel: groups agri (yr, st, em, ap, fs, ft, gz, hk), water (wr, wp), hike (bk, lk, bw),
  sci (rs). Each group has a status line `kkl-zoom-<group>`.
- Profiles: tree (yr first, st, fs, em, ap, ft; start view adds `kkl=on:yr`), hike (lk, yr, bw),
  ride (bk), agri (gz, hk), hydro (wr, wp), eco (em, wp, bw, rs), env (fs). Landing page /trees has a
  feature link to stands and fires.
- Click card `#kkl-card` in the explore panel, with the disclaimer.
- Link: `kkl=on:yr.fs`.
