# IAA Archaeological Survey of Israel in מפה לעם (research, 2026-12-17)

OVER source `iaa_survey` (https://www.over.org.il/sources/iaa_survey), 4 tables first seen 2026-12-17, checked monthly by OVER. Research only: nothing in the app was changed.

## 1. The source

- **What:** the Archaeological Survey of Israel (הסקר הארכיאולוגי של ישראל), run since 1964 (first by the Association for the Archaeological Survey of Israel, now the IAA's survey branch). Survey maps of 10 x 10 km squares, each a book or an online publication with geographic and archaeological introductions, a description of every site, finds, bibliography, period maps. Since 2007 survey.iaa.org.il is the IAA's publication platform, both for the classic map survey and for development surveys (סקרי פיתוח, done for permits ahead of building).
- **Site:** https://survey.iaa.org.il/ (AngularJS 1.6 + Google Maps, ASP.NET JSON services under `aspxService/Service.aspx/<Method>`, GET with JSON content type; English at `index_Eng.html` with `ServiceEng.aspx`). Publisher: Israel Antiquities Authority (רשות העתיקות).
- **Terms:** no licence anywhere. The site footer says "Website, texts and photos © Israel Antiquities Authority"; the "declaration" link (`declareheb.aspx`) is a 404. The IAA's Dead Sea Scrolls site has explicit terms: all rights reserved, no reproduction without written permission. Nothing on data.gov.il (a CKAN search for עתיקות returns 0 datasets). So the status is like KKL's: public to view, no reuse grant.
  - Facts (that a site exists at a place, its name, its period) are not copyrightable as such, but the descriptions, bibliographies and introductions are authored texts (named authors per map) and the IAA claims them.
  - Showing it live through OVER with credit and a link back is the same footing as the other gov.il and KKL layers we show. **Embedding:** no, until the IAA grants a licence (same rule as KKL and the gov.il plugins: no licence that allows reuse, so not in `/embed`; OVER layers are not in embeds anyway).
  - Sensitivity: exact coordinates of unexcavated sites can help looters. The IAA itself publishes them openly (dots on Google Maps with descriptions), and GovMap shows the declared sites, so we would not reveal more than the IAA does. Still worth one line to the IAA when asking for a licence.
  - **Credit:** "רשות העתיקות, הסקר הארכיאולוגי של ישראל (דרך גרסאות לעם)", linking survey.iaa.org.il.
- **Ask the IAA** (survey branch, רע"ן סקרים) for written permission to show and embed, ideally CC BY for the site points and names.

## 2. The four OVER tables

None carries a source legend or renderer in geo-info (`labels` is `{}` too, since the column names are already Hebrew). Every table has `first_seen`.

| table | title | geom | rows | mz | fields |
|---|---|---|---|---|---|
| `append_iaa_survey_sites_d5ab2ea2_e152fa4f` | רשות העתיקות - הסקר הארכיאולוגי: אתרים | POINT | 23,260 | 10 | מזהה אתר, מספר מפה, שם מפה, מזהה מפה, מספר אתר במפה, שם אתר, תיאור, ממצאים, ביבליוגרפיה, lat, lon |
| `append_iaa_survey_maps_252cbd13_cc91eebf` | רשות העתיקות - הסקר הארכיאולוגי: גיליונות המפה | POLYGON | 331 | 5 | מספר מפה, שם הגיליון, פורסמה באתר, מזהה מפה, שם המפה, מחברים, ISBN, צבע במפת האתר |
| `append_iaa_survey_dev_a9959e85_bc050523` | רשות העתיקות - סקרי פיתוח | POLYGON | 159 | 5 | מזהה סקר, מספר סקר, שם הסקר, מספר היתר, שנת ההיתר (2000-2016), מחברים |
| `append_iaa_survey_remains_f351e7b5_4803acff` | רשות העתיקות - סקרי פיתוח: שרידים | POINT | 3,131 | 8 | מזהה שריד, מזהה סקר, מספר היתר, סוג צורה, תיאור, lat, lon |

Samples:
- Site 8909, map 83 "בית סירא", site 15 "ח'רבת אבן עוד": description starts with a structured head "סוג האתר: חורבה | יחידת-נוף: הדום ההר | טופוגראפיה: שלוחה מתונה | שטח: 2 דונאם | מרחק למקור-מים קבוע: 5.5 ק"מ" and then free text ("37 חרסים מן התקופה הביזאנטית"); finds "חרסים."; bibliography "סקרים קודמים: גופנא ופורת...".
- Sheet: map 83 "בית סירא - סקר ארכאולוגי בארץ בנימין", authors, ISBN 965-406-007-8, colour Lime.
- Development survey 165 "זנוח-S-6/2008", permit S-6/2008, 2008, author.
- Remain 46302 (survey 156, permit A-4916/2006): "נקודה מרכזית של פזורת חרסים אינטנסיבית. מעט חרסים מתקופת הברזל (10)".

Findings from SQL (SQL גרסאות לעם connector):
- **Sites:** ids unique. Findings filled in 13,284, bibliography in 4,681. Descriptions average 362 characters, the longest 89,489 (a whole intro pasted into a site). **No period field and no type field**: the "סוג האתר:" head exists in only about 770 rows (חורבה 184, מבנה 64, ...); periods are only in the free text ("תקופ" in 5,431). 6,804 sites have an empty map id and map name (probably the Golan / Arava / older publications), so map name cannot be the only label.
- **Sheets:** 331 rows but 170 distinct map ids: 169 published maps (one row each, colour DarkMagenta 109 or Lime 57, a few others) plus 161 grid squares with no id and no name, coloured White 59, Orange 47, Gray 21, Red 17, Blue 8, Yellow 5... These colours are the source map's status legend (published as a book / published online / in preparation / not surveyed and so on); the site itself does not label them in the HTML we read, so their meaning has to be read off the IAA map or asked. Overlapping duplicates: some squares appear twice.
- **Remains:** "סוג צורה" is נקודה 2,335, קו 392, פוליגון 404, and the tiles carry those shapes (geo-info says POINT only because it reads the first row): lines and polygons draw as such.
- **Links per feature:** none of the four tables carries a URL. The source's routes are known: a map `https://survey.iaa.org.il/#/MapSurvey/<מזהה מפה>` (checked: opens the map with its introduction and site list), a development survey `#/DEV/<מזהה סקר>/DEVintro`. A single site `#/MapSurvey/<map>/site/<n>` falls back to the map page (tried with the site number and the site id), so per-site deep links are not available; link to the map.
- Related GovMap layers OVER already has (IAA as owner): `govmap_246737_2abb23b9_ca51b60f` "אתרי עתיקות" (54,183 declared antiquity sites, polygons, with gazette numbers and `site_url` https://id.iaa.org.il/...), and the older `govmap_182_...` (30,255). These are the legally **declared** sites (אתרי עתיקות מוכרזים), not the survey, and are the ones that matter for planning and building.

## 3. What the source has that OVER has not taken (yet)

From the site's script (`Scripts/MyScript/surveyScript.js`) and pages:
- **Periods** (`GetPeriods`, a thesaurus from הפרהיסטורית through the Ottoman period), **finds** (`Getfoundings`, e.g. אבוס, אבן גולל), **surveyors** (`GetSokrim`). The site searches sites by these, so a site-to-period / site-to-find relation exists on the server (`GetSearchedSites`). This is the most valuable missing piece: period per site, for a period filter and colour.
- **Per-site detail** (`GetSiteRemains`, site `thes`, images in the descriptions) and **map introductions** (`GetMapIntro`: the long texts, period maps, illustrations).
- **Development survey sites** (`GetDevSites`, `GetDevSite`, `GetDevDesc`, `getSiteInDevRemainThes`): sites inside development surveys, apart from remains.
- **Remains as lines and polygons** (`GetDevPolygons`, see above).
- **Golan survey** (`#/Golan`, 16 maps, 9 published, 7 in preparation) and **Arava survey** (`#/Arava`, Rothenberg, site lists by period and by map, a conversion table) as their own sections.
- **The Israel grid** (`aspxService/GetIsraelGrid.aspx`) behind the sheets.
- **English** versions of everything (`ServiceEng.aspx`).

So the design should expect: a period list per site (multi-valued), maybe a finds list, more point and polygon layers under the same title prefix "רשות העתיקות - ".

## 4. How it looks in our app today (local preview, port 8771)

- Search finds them: "סקר ארכיאולוגי" lists sites and sheets; "רשות העתיקות" lists all four plus GovMap's. A bare "עתיקות" shows only the GovMap layers in its first four (the survey ones sit under "עוד 7"). They show as "אתר ממשלתי", with no source tag.
- `?ov=i:<sheets>.<sites>` near Beit Sira (z11.5): sites are plain blue dots, sheets a red outline with a strong pink fill that tints the whole map (each square is a big polygon, the duplicated squares add up). Sites appear only from z10.
- Explore click: one card with both tables. Shown raw: ids (מזהה אתר, מזהה מפה), lat and lon, "צבע במפת האתר: Lime", the description cut short with "ערכים ארוכים מקוצרים". No link to the IAA page. The map credit line says only "גרסאות לעם (OVER)".
- Development surveys and remains near Jerusalem draw (a red square at Ramat Shlomo, points, short lines and a polygon on Mount Scopus and the Mount of Olives).

## 5. Options

### A. An `ORGS` tag in `overlayers.js` (recommended first step)
```js
{ tag: "סקר ארכיאולוגי", name: "הסקר הארכיאולוגי של ישראל, רשות העתיקות",
  credit: "רשות העתיקות, הסקר הארכיאולוגי של ישראל",
  test: (l) => /^append_iaa_survey_/.test(l.id || ""),
  prefix: /^רשות העתיקות\s*[‐-―-]\s*(הסקר הארכיאולוגי:\s*)?/ }
```
plus, in the same entry, a `legend` for the sheets (uv on `צבע במפת האתר`, its own colours with a light fill, labels once the IAA's meaning is known) and SKIP of `lat`, `lon`, `מזהה *`, `first_seen` in the card if ORGS can carry that (today it cannot; small addition).
- Cost: about an hour with the legend; new layers under the same prefix are picked up by themselves.
- Gains: a search chip, clean titles, the right credit.
- Does not give: a period filter or a readable description head. Not in embeds (OVER layers never are).

### B. A dedicated module (`static/js/iaa.js`, like kkl.js / welfare.js)
Sites clustered (like welfare), coloured by period once OVER has periods, a filter by period and by site type (parsed from "סוג האתר:"), a card with name, the structured head as rows, description folded, finds, bibliography, "לדף המפה ברשות העתיקות ↗" (`#/MapSurvey/<map id>`), the survey sheet outline on demand, development surveys with permit and year and their remains. Link key `iaa=`.
- Cost: 1.5 to 3 days, depending on whether periods arrive from OVER. Data read from OVER tiles live (no copy), so no licence question beyond showing.
- Depends on: OVER adding the period relation, map id on every site (6,804 are empty), a URL column.
- Risk: building a filter on periods parsed from free text is fragile; wait for the source's thesaurus.

### C. A profile ("מורשת וארכיאולוגיה", landing page e.g. `/heritage`), or rows in existing ones
- Content today: the survey sites and sheets, development surveys and remains, GovMap's declared antiquity sites (246737, with links to id.iaa.org.il), heritage trees (moag `ht`), marked trails, MAPI place names, the 2015 photo and the hillshade (good for tells and terraces), KKL lookout points; tools section, measure, viewshed. Quick sets: "סקר ארכיאולוגי", "אתרים מוכרזים", "מורשת וטבע".
- Cost: half a day for the profile and sets on top of A; a landing page with its preview image adds about half a day.
- Alternatively, without a new profile: add the survey sites to hike (`OV_GROUP` hike) and geo, and the declared sites to plan and law (building near a declared site needs IAA approval). An hour.

### Recommendation
Do **A now** (tag, credit, sheet legend), add the survey sites to the **hike and geo** profiles and the declared sites to **plan**. Ask OVER for: periods and finds per site, URLs per row, map ids for the 6,804 orphan sites, and the Golan / Arava sections. Then decide on **B plus a heritage profile (C)** once periods exist, since a period filter is what would make the layer more than dots. Ask the IAA for a licence before any embed.

### Open questions for Guy
1. The meaning of the sheet colours (DarkMagenta, Lime, White, Orange, Gray, Red, Blue, Yellow): read them off the IAA map or ask the IAA.
2. Should exact site points be shown at every zoom, or held to z10 as now (the IAA shows them openly)?
3. Is a heritage profile wanted, or is a tag plus the hike / geo / plan profiles enough?
4. Ask the IAA for a licence (and embed)?

## 6. Done (2026-12-17, Guy asked for the tag)

- `ORGS` entry "סקר ארכיאולוגי" in `static/js/overlayers.js`: credit "רשות העתיקות, הסקר הארכיאולוגי של ישראל" (on the map's credit line), prefix "רשות העתיקות - " dropped, sheets coloured by "פורסמה באתר" (published survey map purple, the other squares grey dashed). Two new optional ORGS fields, used only by this entry so far: `hide` (a regex of fields left out of the card: ids, lat, lon, first_seen, the source's colour name) and `links(props)` (links under each feature in the card: the survey map `#/MapSurvey/<map id>` for sites and sheets, the development survey `#/DEV/<survey id>/DEVintro` for development surveys and remains; checked, DEV 158 opens "אוגוסטה ויקטוריה", permit A-4915/2006, the remain's permit).
- Profiles (`static/js/profiles.js`): hike gets the survey sites, geo the sites and the sheets, plan GovMap's declared antiquity sites (`govmap_246737_2abb23b9_ca51b60f`).
- Checked in the local preview: the tag chip in search, the card without ids and with the link, the legend, the credit line, the hike profile row.
- Not committed or deployed.
