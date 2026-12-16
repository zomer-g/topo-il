# Welfare frames and the "רווחה" profile

## The data
OVER table `append_welfare_frames_7820e576`, from data.gov.il `ministry_of_social_affairs/welfare-frames`
("מסגרות הרווחה שבפיקוח משרד הרווחה והביטחון החברתי").

- 9,247 rows, one per frame, all `Status_des` = פעילה, all first seen 2026-11-05: a single snapshot, no history yet
  (OVER will stack later versions with `first_seen` / `last_seen`).
- Columns: id, name, type (`Type_Descr`, 50 types), department (`Head_Department`, 17), sub-classification
  (`Second_Classific`, mostly "לא משויך"), ownership, operating organisation (mostly none; WIZO, NAAMAT, the
  community centres company, home-care firms), local authority, region, `Actual_Capacity` (often 0 or missing),
  gender (mostly unknown: 308 male, 247 female), ages (filled for about 160 rows), religion, education stream,
  start date, city, address, phone, fax, ITM `GisX` / `GisY`. `Target_Population_Descr` is empty everywhere.
- `Maneger_Name` holds the manager's (first) name: never read by the pipeline.
- Geometry: 8,791 with a point, all inside Israel. 456 without an address or point, among them the 18 hostels
  of "נשים ונערות", whose addresses the ministry left out on purpose. 303 points are shared by 3 or more frames
  with different addresses (2,396 frames): the town's welfare office or a council seat, not the frame. In
  regional councils the city field is often the council seat (Shilo's daycare filed under פסגות).

## Version 1 (2026-12-16 morning, retired the same day)
Six no-code plugins: five audiences and a per-settlement coverage layer. Guy: it does not work. He wants one
layer with every frame, clusters when zoomed out, real filters, and no bare numbers on the map (the coverage
circles showed counts nobody could read).

## Version 2: one layer with filters (`static/js/welfare.js`, key `wf`)
- **One toggle** "מסגרות רווחה" (`#ly-wf`) in the layers group "עיר, בנייה ונדל"ן", settings in `#ly-wf-opts`
  under it. Never in an embed, like the other `gov.il` layers.
- **Data**: `static/data/welfare-frames.json` from `pipeline/22_welfare_frames.py`: every frame with an
  address and a point, as compact rows with lookup lists (types, ownership, operators), plus a per-settlement
  table (population, frames, places, frames without a published address). Fetched once, on first use.
- **Map**: one clustered GeoJSON source. Clusters up to z11 are a teal circle with "<n>" and "מסגרות" under it.
  Single frames are coloured by audience (five colours), sized by capacity; approximate points (a town-level
  stand-in shared by many frames) are faded and spread a few metres apart; names from z15.
- **Filters**, applied in the browser by rebuilding the source's data (8,800 points, instant), so clusters
  count only what passes:
  - audience: five chips with their colour and count (they are also the legend);
  - frame type: a list with counts for the chosen audiences;
  - ownership; operating organisation; "מיועדת ל" (boys and men / girls and women, few frames say);
  - a name search ("ויצו", "מעון יום ...").
  - A line says what is shown: "מוצגות X מסגרות, Y מקומות, מתוך Z", and "ניקוי הסינון".
- **Card** (explore click, `#wf-card`): type, audience, address, settlement, capacity, gender, ages, religion,
  stream, ownership, operator, since, phone, frame id, an "approximate place" note, and the settlement's line
  in words: "בהרצליה 82 מסגרות רווחה, 2,345 מקומות, 21 לכל 1,000 תושבים; עוד 3 פורסמו בלי כתובת". This
  replaces the coverage layer. Frames that share the clicked point (one building often holds several, a town
  stand-in dozens) are listed under the card, and a click on one opens its card.
- **Link**: `wf=on:1`, or `a:<audience codes joined by .>`, `t:<type>`, `o:<ownership>`, `org:<operator>`,
  `g:m|f`, `q:<text>`. Old links `pl=on:welfare-*` turn the layer on with those audiences.
- **Profile**: `ly-wf` first; the quick sets rewrite `wf` too (added to the keys sets rewrite).

## Proposals that need more code (not built)
1. **Nearest frames to a point.** In the point card, "מסגרות רווחה קרובות": the 5 nearest frames that pass the
   filter, with walking distance (snapline route, as measure does).
2. **Settlement comparison.** A settlement's rate compared with the national rate and with settlements of the
   same socio-economic cluster (OVER `govmap_121` אשכולות רשויות מקומיות).
3. **Changes over time.** Once OVER holds a second version, mark frames opened or closed since the last version
   and filter by it.
4. **Frames in the search box.** Type a frame's name in the main search and jump to it.
5. **Ages.** Only about 160 frames give ages; an age filter waits for better data.
