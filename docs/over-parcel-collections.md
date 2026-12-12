# OVER collections keyed by gush/helka: survey and options (2026-12-12)

Guy asked: besides the map layers, OVER (over.org.il) holds collections that carry a gush/helka (some tagged so in the SQL). What is there now, and how could topo-il show it? This is research only: no feature code, nothing changed in OVER.

Sources: the "SQL גרסאות לעם" connector (`information_schema`, `pg_indexes`, `run_sql`), the "גרסאות לעם" connector (`search_datasets` with `content_fields`), the OVER repo (`C:\Users\zomer\CLAUDE CODE\Ckan versions`, branch `claude/field-flags-nightly`, 2026-12-12) and live calls to `www.over.org.il`.

## 1. The "tag": `has_parcel`

It is not a tag in OVER's tag list. It is a per-dataset field flag, `tracked_datasets.field_flags.has_parcel` (JSONB), computed nightly by `app/services/field_flags.py` from column names, and offered as the `parcel` chip in /data and as `content_fields: ["parcel"]` in the MCP `search_datasets` (and `geometry` the same way, `has_geometry`).

- Match: `גוש|חלקה|חלקות|gush|parcel|helka|chelka` anywhere in a column name, or `block`/`plot` as a word (`blocknumber`, `Data.Block`). `lot` is left out on purpose (it is the plan lot, מגרש).
- Exclusions: אבו גוש, גוש עציון, גוש חלב, גוש יער, היערני, מחלקת, המחלקה, forest.
- `tracked_datasets` is not readable from the SQL console, so the flag is read through `search_datasets` (or the /data console); the SQL below repeats the same rule on `information_schema` so it can be run on its own.

On 2026-12-12: **87 datasets have `parcel`**. 71 of them also have geometry (GovMap layers, municipal GIS): those are already map layers in "שכבות מ-OVER" and can be left there. The new material is the **16 tagged datasets without geometry**, plus one untagged one the SQL rule finds (below).

## 2. The non-geometric tables with gush/helka

Rows are on 2026-12-12. "Parcels" is the number of distinct numeric gush-helka pairs; "matched" is how many of them are a parcel in today's parcel layer (`over_re_parcels.gp_key`, 1,097,775 parcels). The match is the honest measure of how much reaches the map.

| Collection (OVER table) | Source, versions | Rows | Keys and format | Parcels / matched | Dates | What a row is |
|---|---|---|---|---|---|---|
| Ownership type per property (`append_tabu_asset_c3432698`) | MoJ Land Registry via data.gov.il, 1 version | 2,874,019 | `גוש`, `חלקה`, `תת חלקה` text integers; `גוש` can be an 8-digit "גוש שומה" (`10031015`) | not run (seq scan over 2.9 M rows times out at 20 s) | none | `סוג בעלות`: פרטית / מדינה / רשות מקומית / מעורב / אחר, per sub-parcel |
| Real-estate deals (`append_taxes_nadlan_full_f41fb496_fd06f5ae`) | Tax Authority scraper, 5 | 3,217,067 | `gush`, `chelka`, `sub_chelka`, btree on (gush, chelka) | (already in use) | `deal_date` DD/MM/YYYY | One deal. topo-il already shows it (parcel card, price map) |
| Jerusalem licensing files (`append_ykpubdata_all_665e9000_76f0e069`) | Jerusalem municipality scraper, 78 (sampled often) | 123,681 | `גוש`, `מחלקה` (from helka), `עד חלקה` (to helka) | 23,366 / 14,100 (60%) | `תאריך סטטוס`, `תאריך דגימה` | A building or licensing file: status, request type, use, link. Has `בעלי עניין` |
| RMI tender parcels (`append_michrazim_parcels_79a4995c_9fc5bcdc`) and its register copy (`append_michrazim_register_33ed4e63_b252fc31_8302b80d`) | RMI scraper, 24 | 83,405 / 80,348 | `גוש`, `חלקה`, btree on both; key to lots (`מזהה מכרז`, `מזהה מתחם`) | about 3/4 (OVER's note: a quarter were marketed before parcellation) | through the tender table | One gush-helka of a tender lot. Already a cube in OVER (`rmi_tender_lots`) |
| Decisive appraisal data (`append_samay_dataset_14d0263a`) | MoJ via data.gov.il, 2 | 50,129 | `block`, `plot` text | 24,439 / 20,199 (83%) | `decision_date`, `publicity_date` | One decisive appraisal (betterment levy, compensation): type, committee, appraiser, link to PDF |
| Decisive appraisal decisions (`idx.decisive_appraisal_decisions_6d7c9291_d12674fa`) | gov.il collector scraper, 1 | 30,854 | `Data.Block`, `Data.Plot` | 19,387 / 16,303 (84%) | `Data.DecisionDate` ISO | Same register as above, from the gov.il collector, with the attachment |
| Green buildings 5281 (`append_greenbuildings_4da69da6`) | Ministry of Environmental Protection via data.gov.il, 1 | 7,893 | `gush`, `helka` (also `X`, `Y`) | 4,203 / 3,646 (87%) | certificate dates | One building designation: standard, stars, energy rating, units |
| Road safety elements (`append_urban_road_safety_elements_8d45141e_86b983c3`) | Ministry of Transport (חצב), 6 | 6,224 | `GUSH`, `HELKA`, `HELKA_DIS` | 673 / 673 | `CHANGE_D`, `YEARMONTH` | A traffic-calming element. Its own KMZ/geojson exists, so it is better drawn from that |
| Agricultural burning permits (`append_rishayon_srifat_gazam_80620126_7cfee2aa`, English copy `_c84d51d8`) | MoAG via data.gov.il, 1 | 5,696 | three pairs: `גוש ראשון`/`חלקה ראשונה`, `שני`, `שלישי` | 3,097 / 1,954 (63%, first pair only) | validity from / to | One permit: settlement, crop, burning hours |
| RMI appeals board decisions (`idx.decisions_appeals_board_47ed2634_1ec3cd8b`) | gov.il collector scraper, 1 | 2,251 | `Data.Gush`, `Data.FromHelka` | 996 / 790 (79%) | `Data.EndDate` | A decision with its PDF. The GovMap copy (`govmap_242721...`) has points |
| Endowments register (`append_hekdeshot_2c675076_fa63c259`) | MoJ Corporations Authority, 3 | 2,034 | `גוש`, `חלקה`, `תת חלקה` | 1,642 / 1,047 (64%) | none | A property of a public endowment (הקדש): name, file, registry note |
| Land Registry verdicts (`idx.tabu_search_verdict_2c31ede5_9628311a`) | gov.il collector scraper | 1,772 | `Data.Block`, `Data.Plot` ("0" when none) | 677 / 625 | `Data.PsakDinDate` | A Land Registry supervisor's ruling. Holds party names (`Prosecuters`, `Defendants`). **Not flagged** in the facet (its dataset is missing from the 87) |
| Urban intersections (`append_urban_intersections_2ca1c2ea_8a569e30`) | MoT (חצב), 6 | 1,517 | `GUSH`, `HELKA` | 140 / 140 | `YEARMONTH` | An intersection; better from its own geojson |
| Bus terminals, existing (`append_bus_terminal_fcl_fc02bb98_15e4d0e2`) | MoT (חצב), 7 | 598 | `BLOCK`, `PARCEL` (often blank) | 135 / 128 | `D_UPDATE` | A terminal; has `X`, `Y` and its own SHP |
| Bus terminals, planned (`append_bus_terminal_strat_d069cee5`) | MoT (חצב), 1 | 686 | `gush_helka` as a list `(100001:40),(100641:82)`, sometimes free text | not parsed | none | A planned terminal |
| Cadastre update notice (`append_kadaster_e0a1e70e`) | MAPI via data.gov.il, 1 | 353 | `גוש`, `תת גוש` (gush level only) | gush level | `שנת תצר` | A gush whose cadastre changed (תצ"ר number, status) |
| Expropriation appeals committee (`idx.stockpile_expropriation_appeals_committee_ebc8d1f2_290a09e2`) | gov.il collector scraper, 1 | 107 | `Data.Gush`, `Data.FromHelka` | 79 / 51 | `Data.EndDate` | A decision with its PDF |

Not real: `append_payment_04582ace` (Interior Ministry payments) is flagged only because of `שם מחלקה` (department). The exclusion list in `field_flags.py` could add `שם מחלקה`.

Formats seen, which any join has to handle:
- Integers as text, sometimes `"6319.0"` after a re-scrape (OVER's `nadlan_sources._forms` already matches both).
- Blank as `""` or `" "`, and `"0"` for "none" (verdicts, hekdeshot, burning permits).
- A helka range (`מחלקה` .. `עד חלקה`, `FromHelka`) or several pairs in one row (burning permits, planned terminals).
- 8-digit "גוש שומה" numbers in the ownership table; and in Jerusalem a large share of numbers that are not in today's parcel layer (60% match). Fiscal blocks (`גושים פיסקליים ומווקעות`, already in OVER as GovMap layers 181 and 188) are the likely reason and could map some of them.
- No sub-gush anywhere except the cadastre notice: the join key is gush-helka (`over_re_parcels.gp_key`, with `gp_ambiguous` for the rare pair that exists under two sub-gushes).

Indexes: only the deals and the RMI tender tables have a (gush, helka) index. Every other table is a sequential scan per lookup, harmless for the small ones and too slow for the ownership table (2.9 M rows).

### Other keys that place rows on a map

- Settlement: 333 datasets have `locality`, 150 `authority` (`content_fields`). OVER resolves names to codes (`over_settlement_code()`, `over_authority_code()`), so these become settlement choropleths (CBS settlement points are in `static/data/settlements.json`). That is a separate, larger project; not proposed here.
- Address: OVER's `over_address_parcel(city, street, house)` turns an address into a parcel. Several collections (Jerusalem files, green buildings) have addresses as well, which could raise their match rate.
- Coordinates in text columns: green buildings and bus terminals carry `X`/`Y` (ITM). These could be drawn as points directly, but the gush/helka join is simpler and uniform.
- CBS stat area: used by OVER only for crime; no collection here is keyed by it.

### A survey that picks up new tables by itself

The facet: `search_datasets(content_fields=["parcel"])`, then keep those without `geometry`. The same rule straight on the database, which also catches tables whose dataset was not flagged:

```sql
with c as (select table_schema s, table_name t, column_name col
           from information_schema.columns
           where table_schema in ('public','idx') and table_name not like 'over\_%'),
p as (select s, t, string_agg(col, ' | ') cols from c
      where (col ~* 'גוש|חלקה|חלקות|gush|helka|chelka|parcel'
             or lower(col) ~ '(^|[^a-z])(block|plot)(s|_?(num|no|number|id))?($|[^a-z])')
        and col !~* 'אבו גוש|גוש עציון|גוש חלב|גוש יער|היערני|מחלקת|המחלקה|forest|^שם מחלקה$|שטח חלקה'
      group by 1, 2),
g as (select distinct s, t from c where col ~* '^geom$|geometry|_wkt$|^lat$|^lon$')
select p.s, p.t, p.cols,
       (select reltuples::bigint from pg_class k join pg_namespace n on n.oid = k.relnamespace
        where n.nspname = p.s and k.relname = p.t) est_rows
from p left join g using (s, t) where g.t is null order by 1, 2
```

Note `^מחלקה$` is not excluded: in the Jerusalem files it is "from helka".

## 3. How a row can reach the map

What exists today:

- Parcel polygons: `parcelcard.lookup(g, h)` / OVER `/api/nadlan/card?gush=&helka=` (polygon, addresses, deals, crime), `/api/nadlan/parcel/{g}/{h}?geometry=true`, and `over_re_parcels` (centroid, settlement). The card was slow cold (27 s on one call on 2026-12-12; warm calls are about 1 s).
- Gush bounds: `static/data/gush-index.json` (18,287 gushim, bbox), enough for a gush-level summary without OVER.
- Tiles: `/api/tables/{t}/tiles/{z}/{x}/{y}.mvt` (`app/api/geo_layers.py`) serves only tables with a PostGIS `geom`. A non-geometric table cannot be drawn through it.
- **Cubes** (`app/services/nadlan_layers.py`, live): `/api/nadlan/layers` lists 33 "information cubes" for one parcel (31 spatial, 1 stat area, 1 gush/helka), `/api/nadlan/parcel/{g}/{h}/layers` gives each one's `hits`, `/api/nadlan/parcel/{g}/{h}/layer/{id}` its rows. Three grains: `spatial` (a GovMap layer around the parcel), `stat_area` (crime) and `gush_helka`. The `gush_helka` grain is exactly this join, but it has one hand-written cube, the RMI tenders (`rmi_tender_lots`). The list with hit counts took 1.7 to 7.4 s on 2026-12-12 (it probes every spatial layer). The cube code is not hardcoded to tables (it finds them by the dataset id suffix), so adding a generic `gush_helka` cube type fits it.

What OVER would need for a generic join (none of it exists yet):

1. **A crosswalk built nightly**, after `field_flags.recompute`: for every table with `has_parcel` and no geometry, a column mapping (which column is gush, helka, helka-to, extra pairs; found by the same regex, with a small override list for the odd ones such as the planned terminals' list and the burning permits' three pairs), written into one table such as `over_re_parcel_refs(gp_key text, dataset_id uuid, n int, last_date date)` with a btree on `gp_key`. About 3.2 M rows for the ownership table plus under 200,000 for all the others. This avoids indexing every source table and makes a new tagged table appear without code.
2. **A per-parcel endpoint**: either generic cubes (`grain: gush_helka`, one per tagged dataset, `hits` from the crosswalk) or one call `/api/nadlan/parcel/{g}/{h}/collections` → `[{dataset_id, title, org, n, last_date}]`, then rows through the existing `source_rows` pattern (paged, captions from `over_column_aliases`, `row_url` to the console).
3. **For a map layer**: an MVT endpoint that joins the crosswalk to parcel polygons, such as `/api/nadlan/collections/{dataset}/tiles/{z}/{x}/{y}.mvt` (min zoom 14, a category column when the collection has one, e.g. ownership type), and a gush-level summary for lower zooms (counts per gush, drawn on gush polygons or the gush index).

## 4. Product options in topo-il

Ranked by value for the effort.

### A. "What else is known about this parcel" in the parcel card (recommended first)

In `static/js/parcelcard.js`, a section under the parcel: one line per collection with hits ("החלטות שמאי מכריע: 3", "תיקי רישוי בירושלים: 12", "סוג בעלות: פרטית"), each opening its rows (date, title, link to the PDF or the file, link to OVER). The explore point card (`placefacts.js`) could show only a count line ("עוד 4 מאגרים על החלקה"), since it must stay light.

- OVER: the crosswalk and one endpoint (items 1 and 2 above). Roughly 1 to 2 days, mostly the column-mapping rules and tests. Or, cheaper, generic `gush_helka` cubes on the existing cube code without the crosswalk, plus (gush, helka) expression indexes on the large tables; new tables would then need an index each.
- topo-il: about a day (fetch on card open, list, rows table, analytics `tool_action`, about page privacy line: the parcel numbers go to OVER, which already happens for the card).
- Load on OVER: one indexed lookup per card opened (only on "כל פרטי החלקה", not per click). Negligible. The existing `/layers` call with all spatial probes is too slow for every click; the collection call should be separate from it.
- New tagged tables appear with no change on either side.

### B. Map layers per collection (choropleth of parcels)

In "שכבות מ-OVER" (`overlayers.js`), a group "מאגרים לפי גוש וחלקה" whose entries come from OVER's list, with the same 5-layer cap, legend and click card. Best candidates: ownership type (national, 5 classes, a strong map), Jerusalem licensing files by status, decisive appraisals by year, green buildings by stars, endowment properties, RMI tender parcels.

- OVER: the crosswalk plus the MVT endpoint (item 3), with the existing tile protections (semaphore, LRU, Cache-Control, min zoom). 2 to 3 days. The ownership layer alone is worth a precomputed table of parcel polygon + class.
- topo-il: about a day if the tiles carry the same `f` layer and a `legend` in a geo-info-like answer (then `overlayers.js` treats them like any OVER layer); auto-pickup works as for `ORGS` (Jerusalem GIS) via a catalogue flag such as `kind: "parcel_join"`.
- Load: tiles from z14 only, cached a day; similar to today's OVER layers.

### C. Gush-level summary without OVER changes (quick, limited)

topo-il could build a static file, like `gush-index.json`, of counts per gush per collection from one SQL run (`pipeline/`), and colour gushim by it. No OVER change and no load, but it goes stale and only shows "how many", never the rows. Useful as a demo, not as the product.

### D. Search by collection fields

Find a parcel by a file number, an endowment name or an appraisal title. Low demand, needs a text index per collection in OVER; not recommended now. Gush/helka search itself is already there (`parcelsearch.js`).

### Cautions

- Personal data: the Land Registry verdicts carry party names and the Jerusalem files `בעלי עניין`. They are public in the source, but a map makes them easy to browse by place. Show those columns only in the row view (never on the map or in search), or leave them out; decide per collection.
- Licences: most are data.gov.il (credit, no endorsement) or gov.il collectors. Embeds: leave this out of `/embed` until each source's terms are checked, as with OVER layers.
- Historic numbers: a gush/helka "as it was" (tenders before parcellation, older decisions) may not be on today's map; the card should say how many rows of a collection could not be placed rather than hide them.

## 5. Recommendation

1. Option A, built on a crosswalk in OVER. It is where the data is strongest (rows with dates, decisions and PDFs) and costs OVER almost nothing at run time.
2. Option B for ownership type first, then the others, once the crosswalk exists.
3. Small OVER fixes worth doing anyway: add `שם מחלקה` to the exclusions, and see why the Land Registry verdicts dataset (`9628311a`) is not flagged.

## 6. Status (2026-12-12, later)

- The request to OVER, with the exact endpoints and field names, is `docs/over-request-2026-12-12-parcel-collections.md` (Hebrew, a prompt for an OVER session).
- topo-il side done against that contract and tested with a local stub: option A (`static/js/parcelrefs.js`, the "עוד על החלקה" section of the parcel card) and the client side of option B (the `ORGS` tag "לפי גוש וחלקה" in `overlayers.js`, which needs no other code once OVER lists `parcelref_*` tables). Both stay invisible until OVER answers.
- Land Registry verdicts as a map layer (Guy, 2026-12-12): of 1,772 rulings, 780 carry gush and helka (625 parcels on today's map, 2018 on), 3 a gush only, 989 none (mostly 2001 to 2018; 98 of them have a full address). Follow-up to OVER: `docs/over-request-2026-12-12-verdicts-layer.md` (include the unflagged dataset, gush-only rows on the gush polygon, address rows through `over_address_parcel`, a low `mz` with centroids below z14, `cls` = ruling type, the latest ruling's PDF in the tile, never the party names). topo-il needs no change for it.

## 7. What OVER built (PRs #108 to #110, 2026-12-12) and the client as it is now

- No `/collections` routes: each `has_parcel` dataset is a cube `reg_<8 hex>` in the existing parcel cubes (`/api/nadlan/parcel/{g}/{h}/layers` with `hits`, `/layer/reg_<8>` with up to 25 rows of `{key, label, value, url?}` fields, gush-only rows marked by a first field `_match`). GovMap datasets with geometry are included, so the gush maps hit every parcel of the gush; the client drops them (see CLAUDE.md). Party names are sent as they are (Guy's decision).
- Live test on 6638/372 (Tel Aviv): 12 register cubes with hits, 9 shown (decisive appraisals twice, green buildings three times, the verdict 05/0060/2025, contaminated land twice); dropped: גושים shape (no rows), שכבת גושים and תת"ג (gush-only GovMap maps). `/layers` took 3.6 to 33 s, one cube 0.6 to 5.8 s, the card itself about 25 s cold.
- Recommended to OVER: the reg-only route it offered (register hits without the spatial probes). Map layers per register and the verdicts layer are still to come.
