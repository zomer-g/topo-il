# Welfare frames and the "רווחה" profile (2026-12-16)

## The data
OVER table `append_welfare_frames_7820e576`, from data.gov.il `ministry_of_social_affairs/welfare-frames`
("מסגרות הרווחה שבפיקוח משרד הרווחה והביטחון החברתי").

- 9,247 rows, one per frame, all `Status_des` = פעילה, all first seen 2026-11-05: a single snapshot, no history yet
  (OVER will stack later versions with `first_seen` / `last_seen`).
- Columns: id, name, type (`Type_Descr`, 50 types), department (`Head_Department`, 17), sub-classification
  (`Second_Classific`, mostly "לא משויך"), ownership, operating organisation (mostly none; WIZO, NAAMAT, the
  community centres company, home-care firms), local authority, region, `Actual_Capacity` (often 0 or missing),
  gender (mostly unknown), ages (filled for about 160 rows), religion, education stream, start date, city,
  address, phone, fax, ITM `GisX` / `GisY`. `Target_Population_Descr` is empty everywhere.
- `Maneger_Name` holds the manager's (first) name: never read by the pipeline.
- Geometry: 8,791 with a point, all inside Israel. 456 without an address or point, among them the 18 hostels
  of "נשים ונערות", whose addresses the ministry left out on purpose. 303 points are shared by 3 or more frames
  with different addresses (2,396 frames): the town's welfare office or a council seat, not the frame. In
  regional councils the city field is often the council seat (Shilo's daycare filed under פסגות).

## What was built
Six plugins (pipeline `pipeline/22_welfare_frames.py`, files in `plugins/data/`): five audiences (children and
youth, youth at risk, senior citizens, disabilities, family / women / addiction / probation / absorption), each
clustered to z11, coloured by type or department, sized by capacity, approximate points faded and spread;
and a per-settlement coverage layer (frames and places per audience, places per 1,000 residents). Profile
`welfare` with six quick sets and the landing page `/welfare`.

## Proposals that need code (not built)
1. **Filter chips inside a plugin.** A plugin field (say `filters: [{field, label, values}]`) drawn as chips
   under the toggle, setting a layer filter and the cluster source filter. Would let one welfare layer be
   narrowed by frame type, gender or ownership instead of five layers.
2. **Nearest frames to a point.** In the point card, "מסגרות רווחה קרובות": the 5 nearest frames of each
   switched-on welfare layer with walking distance (snapline route, as measure does). Needs a small module.
3. **Settlement card in explore.** A click inside a settlement (not on its circle) shows its coverage row,
   compared with the national rate and with settlements of the same socio-economic cluster. Needs the CBS
   cluster per settlement (OVER has `govmap_121` אשכולות רשויות מקומיות) and a module.
4. **Changes over time.** Once OVER holds a second version, a pipeline pass can mark frames opened or closed
   since the last version ("נפתחה" / "נסגרה") and the card can show it. No code in the browser, only the pipeline.
5. **Search by frame name or type.** Plugin features are not in the search box; adding plugin GeoJSON names to
   search (opt-in per plugin) would let a family type "מעון יום" or a frame's name.
