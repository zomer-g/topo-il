# Ideas from Regol Live for the analysis workspace

Research only, 2026-12-18. Looked at https://live.regol.org/ (Regol Live 0.2.0, commit 5aaebcc0) and https://regol.org/ in a browser, without signing in or downloading files. One example query was run in London (cafés over 100 m from every bus stop: 80 results, 10.9 s, 39 HTTP range reads, 5.4 MiB). Compared against `server/analysis.py`, `static/js/anabuilder.js`, `static/js/analysis.js`, section 9 of `docs/analysis-workspace-research.md` and OVER's analysis contract (its "not yet" list names `nearest`, `grid` and distances in metres).

## 1. What Regol Live is

A single-page "spatial query explorer" over OpenStreetMap. There is no server engine: the Regol engine (pure Rust, Apache-2.0, `github.com/regol-gis/regol`) runs in the browser as WebAssembly and reads only the parts of a GeoDesk GOL 2.0 file it needs, by HTTP range requests (the public planet file from OpenPlanetData, served as compressed GOB tiles). The browser builds the query indexes itself. The same engine is a CLI and a Rust crate.

### Its tools

| Tool | Question it answers | Data | Interaction |
|---|---|---|---|
| Query box, GOQL | "Which features with these tags are in view?" | OSM planet (ODbL), current viewport only | Type a selector such as `na[amenity=cafe][name]`, press Run |
| Named sets and pipes | Multi-step questions: "cafés within 100 m of a bus stop", "cafés over 100 m from every bus stop" | Same | `$stops = n[highway=bus_stop]`, `$near = $cafes | within_distance($stops, 100)`, `$far = $cafes | except($near)`, `show($far)` |
| Spatial predicates | Relation between a set and a reference: intersects, within, covered_by, contains, touches, overlaps, crosses, within_distance(m), disjoint | Same | As pipe filters against an earlier set or against `$geometry` |
| Tag filters | Data quality and selection: present / missing tag (`[!name]`), any of a list, not in list, numeric `> <`, starts / ends / contains (`Park*`), whole-value regex with `(?i)` | Same | Brackets in the selector, or `where [...]` on an earlier set |
| Membership | "Stops of bus routes" | OSM relations | `members_of($routes, "stop")`, role optional |
| Map geometry `$geometry` | "What is inside / near this shape I care about?" | User input | Draw a point, line or polygon, paste GeoJSON, or "Use as reference geometry" on any result |
| Query builder | Same language without typing | Same | Dialog: sets, each with a selector or earlier set, "Add filter" (predicate dropdown + reference set), "Show this set", "Show attached map geometry", "Apply and run" |
| Example queries | Teaching by example | Same | A dropdown of 11 GOQL and 9 Overpass examples (counts, "buildings with ten or more levels", "isolated groups of five wind turbines" with a `foreach` loop) that fill the box |
| Overpass QL mode | Run familiar Overpass queries on the same engine | Same | Toggle GOQL / Overpass QL; marked experimental; supports `out count`, `around`, `area`, set algebra, `foreach` |
| Query steps | "Why did I get this many?" | Engine stats | A table per named set: candidates, matches, retained for reuse (115 / 181 / 101 / 80 in the run above) |
| Range timings | Performance transparency | Engine stats | Storage reads, engine time, HTTP time, longest GET, peak concurrency |
| Results list and card | Inspect one feature | Same | List with name and OSM id; click opens a card with every tag and "Use as reference geometry"; result highlighted on the map |
| Export | Take the result elsewhere | Result | GeoJSON, KML, CSV with WKT geometry, SVG map, standalone HTML map |
| Download this area | Offline or repeat queries | GOB tiles cached in the browser | Button shows size ("16.21 MiB GOB"); a first live run asks "may transfer many megabytes: download this area first?" |
| Update on pan | Live re-run while moving | Cached area only | Checkbox, works only inside the downloaded area |
| Dataset picker | Other extracts | Planet, Monaco, or "Custom GOL URL" | Dropdown in the header |

### What works well

- The pipe of named sets reads like a sentence, and `except` turns "near" into "far" with no new operator. Coverage-gap questions ("which X has no Y within 300 m") are one line.
- Any result can become the reference shape for the next question. Exploring is a chain of clicks, not a form.
- The steps table shows how many features each step kept. It makes a surprising result explainable.
- An honest cost warning before a heavy run, with the size in MiB.
- Exports include a ready HTML map and an SVG, not only data files.

### What works badly

- No link: the query, the area and the view are not in the URL (only `localStorage` intro flag), so nothing can be shared. We already do better here.
- Viewport only: no named region, no "whole country"; results depend on zoom.
- Slow on a cold cache (11 s for a few London streets) and heavy on bandwidth; a phone on mobile data would suffer.
- No aggregation beyond `out count`: no group by, sums, ratios, charts or per-area tables. It finds features; it does not summarise them.
- Raw OSM tag syntax; the builder still expects GOQL selectors, so it is not for non-experts.
- English only, no RTL.

## 2. Gap list: what they do that we don't

1. **Distance relations between sets.** We have `within` (bbox or polygon) and OVER's `join_within` (point in polygon). We have no "within N metres of any feature of set B", no distance to the nearest, and no "farther than N metres from all of B".
2. **Set difference and semi-joins.** Our `join` always keeps every row. We cannot say "towns with no frame of type X" or "only rows that matched".
3. **Reference shapes beyond a polygon.** We have the map view, a drawn polygon and polygons from a file. We lack a point with a radius, a line with a corridor width, pasting GeoJSON, and "use this result (or this map feature) as the area".
4. **Per-step counts.** Our page shows the steps as raw JSON. Regol shows rows in and out per step.
5. **Several result sets on one map.** Regol can `show($a, $b)`. We show one table and one point layer.
6. **Richer filter tests.** Missing values we have (`empty`); we lack starts / ends with and a case-insensitive pattern.
7. **Exports for non-GIS people.** We have CSV and GeoJSON. We lack KML (Google Earth, Google My Maps), a standalone HTML map file and a map image for reports.
8. **Re-run on pan.** Our "only the area in the map" runs once; moving the map needs a new run.
9. **A cost warning** before a run that will be slow or heavy on OVER.
10. **OSM features as an analysis source.** Our engine knows welfare, settlements, schools, verdicts and OVER tables; OSM shops, shelters, playgrounds, drinking water, benches, bus stops and the like are not queryable (they exist only as base-map labels and in the places index).
11. **An example gallery that teaches spatial patterns.** Our ready recipes are finished analyses, not small patterns to copy.

Things we have that Regol does not, and should keep in mind: sign-in and quotas, a shareable link for every analysis, group / aggregate / ratio / sort, charts, joins to population, the OVER catalogue of about 1,500 layers, an MCP server, and the DEM.

## 3. Proposals, ranked

Effort: S (a day or less), M (a few days), L (a week or more, or needs another party). Every proposal lives behind the SSO gate like the rest of `/analysis`, and keeps the existing source rules: `over:` IAA survey and KKL tables are refused, nothing from Tel Aviv GIS, every source's credit flows into `credits`.

### 1. A proximity step: "near" and "far" (builder step "קרבה")

- **What:** a new step `near {from, distance_m, as, mode}` with three modes:
  - `count`: how many features of `from` lie within the distance of each row (new number field);
  - `nearest`: distance in metres to the nearest one (and its name field, optional);
  - `filter`: keep rows that have at least one (`has`) or none (`none`) within the distance. `none` is Regol's `within_distance` + `except` in one step, the coverage-gap question.
- **Examples:** schools farther than 400 m from any bus stop; elderly welfare frames with no public shelter within 150 m; settlements over 15 km from the nearest court; number of OSM pharmacies within 1 km of each welfare frame.
- **Data:** our four sources (points) and OVER point layers (bus stops, shelters, courts, clinics). Have it.
- **Engine:** locally, a grid hash over the `from` points (30,000 x 30,000 is fine in Python within the 5 s limit); for OVER sources, OVER's engine needs a `near` step (its contract lists `nearest` and metre distances as "not yet", so ask for it there, with the same JSON). Until OVER has it, a recipe with `near` and OVER sources runs locally under the 30,000-row cap.
- **Builder / MCP:** a button "קרבה למקור אחר" with source, metres and mode; `fieldsAt` adds the new field. MCP `run_analysis` gets it for free.
- **Effort:** M locally, plus an OVER PR. **Fit:** good.

### 2. More reference shapes, and "use this as the area"

- **What:** extend `within` with `circle {lng, lat, r_m}` and `corridor {line, w_m}`, and add three ways to set the area on the page:
  - click the map in "point and radius" mode (radius chips 300 m / 1 km / 5 km);
  - draw a line with a width ("along this road / trail / planned rail line");
  - "use as area" on a result row, or on a polygon feature clicked in the embedded map (a municipality, a statistical area, a planning area from an OVER layer: its polygon becomes the area).
  - Paste GeoJSON (the file option already exists; pasting is the same code).
- **Link:** `a=c:lng,lat,r` and `a=l:...;w:` next to today's polygon form.
- **Data:** nothing new; feature geometry for "use as area" comes from the OVER tile already drawn (the SDK click event carries the host's features; for OVER layers it needs the polygon from the tile, simplified, up to the 60-point link limit or kept out of the link like file counts).
- **Effort:** S for circle and corridor in the engine and the link, M with the click-a-feature path. **Fit:** good.

### 3. A readable step funnel instead of raw JSON

- **What:** under the result, one line per step in Hebrew ("סינון: קהל = קשישים", "קיבוץ לפי יישוב", "קרבה: ללא תחנה בטווח 400 מ'") with rows in and rows out (Regol's candidates / matches), and a warning mark when a step dropped everything or a join matched under half of the rows.
- **Why first-tier:** it is what makes stage 4 (a free question turned into a recipe) safe: a person can see what the model's recipe did at each step before trusting it. It also explains join misses (town names that did not fold).
- **Data:** the engine already loops over steps; return `[{op, in, out, matched?}]` in the response. OVER's engine would need to return the same counts (ask in the same PR as `near`).
- **Effort:** S locally, S on OVER's side. **Fit:** good.

### 4. Set difference: keep matched / keep unmatched on `join` and `join_within`

- **What:** an option `keep: all | matched | unmatched` on `join` and `join_within` (semi-join and anti-join). Builder: a select under the join step, "הכול / רק מה שנמצא לו זוג / רק מה שלא נמצא לו זוג".
- **Examples:** settlements with no welfare frame for children; statistical areas with no shelter (join_within from areas to shelters, inverted); parcels with a decisive appraisal but no verdict.
- **Data:** have it. **Effort:** S locally, S in OVER. **Fit:** good. Together with proposal 1 this covers nearly everything Regol's `except` is used for, without a multi-set language.

### 5. Terrain enrichment (our own strength; Regol has nothing like it)

- **What:** a step `terrain {fields: [elev, slope, aspect]}` that adds the ground height, slope and facing at each point, and for polygon areas the min / max / mean height. Then the usual filter and group steps apply.
- **Examples:** welfare frames for the elderly on slopes over 10%; schools below 5 m above sea level near the coast; "how high are the settlements of each regional council" (group by council, median height).
- **Data:** the DEM v3 tiles (Terrarium WebP, z13, no-data mark) in our storage; the server can read the PMTiles by range and decode with Pillow, with a small LRU of tiles. Full rights (MAPI), so also fine in exports.
- **Effort:** M. **Fit:** good; credit "המרכז למיפוי ישראל" added to `credits`.

### 6. Exports for non-GIS readers: KML, an HTML map file, a map image

- **What:** next to CSV and GeoJSON: "KML" (opens in Google Earth and My Maps, Hebrew names, one placemark per row with its fields), "מפה כקובץ" (a single HTML file with the points, a simple OSM or no base map, the table and the credits, for sending to someone without an account), and "תמונה" (PNG of the current map and legend for a report). All built in the browser from the result shown, like today's downloads.
- **Data:** have it. **Effort:** S for KML, M for the HTML file and the image (the map is an iframe; the image needs the SDK to return a canvas snapshot). **Fit:** the files carry the credits line; results from licence-limited sources are already blocked earlier. Count `file_export` in GA only if GA is ever added to the page (today it has none).

### 7. Live re-run on pan, with a guard

- **What:** a checkbox "עדכון כשמזיזים את המפה" when "only the area in the map" is on: re-run 800 ms after `move` ends, skip if the bounds moved under 10%, and pause with a note when the quota (30 a minute) is close.
- **Data:** none. **Effort:** S. **Fit:** good; keep it off by default for OVER-engine recipes (2 runs at once site-wide there).

### 8. A cost note before heavy runs

- **What:** before running a recipe on an OVER layer over the local 30,000-row path or a big join, show "השכבה גדולה (כ-N שורות), הריצה עלולה לקחת כחצי דקה" with Run / Cancel, as Regol does with megabytes. Row estimates are in the catalogue already.
- **Effort:** S. **Fit:** protects OVER's shared limits.

### 9. Several sets on the map

- **What:** let a builder recipe end in up to three outputs ("show also the stops that were used"), each a colour on the map with its own legend line and table tab. Regol's `show($a, $b)`.
- **Engine:** steps get `as: <set name>` and a later `source` may read an earlier set; the response holds several tables. **Effort:** M to L, touches the link format and the MCP. **Fit:** fine; lower value than 1 to 4.

### 10. OSM features as a source

- **What:** a source `osm` with a fixed list of useful kinds (pharmacy, clinic, shelter, playground, bench, drinking water, bus stop, school, place of worship, parking, toilets, viewpoint), each a point with name and a few tags, from a monthly pipeline extract of Israel (Overpass export or the Geofabrik PBF, as for the places index and the marked trails).
- **Alternative:** host an Israel GOL file in our storage and run the Regol engine (Apache-2.0) in the browser, as the "browser (D)" place in section 9.3. Powerful (any tag, any predicate), but it duplicates our engine, needs WASM in the page, and its results would not be visible to the MCP.
- **Data:** OSM, ODbL 1.0: credit "© OpenStreetMap contributors"; downloads of the derived table are a derivative database under share-alike, so the CSV / GeoJSON export should say ODbL. **Effort:** M for the extract source, L for the in-browser engine. **Fit:** good with the licence note.

### 11. Text filter tests

- **What:** add `starts`, `ends` and case-insensitive `contains` (already folds Hebrew) to `OPS`, and in the builder. Regol's regex is not needed and would be a timeout risk.
- **Effort:** S. **Fit:** good.

### 12. Pattern examples for the builder and for stage 4

- **What:** a short gallery of small patterns in plain Hebrew ("כמה X בכל Y", "X בלי Y בטווח", "X לכל 1,000 תושבים", "רק בתוך האזור") that open in the builder with real sources filled. The same list is the few-shot set for stage 4's question-to-recipe step and for the MCP tool descriptions.
- **Effort:** S. **Fit:** good.

Not proposed: an Overpass-compatible text language (too expert for our users, and the builder plus MCP already cover it); OSM relation membership queries (niche; marked trails and GTFS would be the cases); range-timing readouts (developer detail; a one-line "ms" is enough).

## 4. Top 5

1. **Proximity step "קרבה"** (count within, nearest distance, has / none within): the biggest missing question type; local now, OVER PR for large layers.
2. **Reference shapes and "use as area"** (point and radius, corridor along a line, a clicked polygon or result as the area).
3. **Readable step funnel** with rows in and out per step: needed before stage 4 so people can check a generated recipe.
4. **Keep matched / unmatched on joins** (set difference): "X with no Y" in one option.
5. **Terrain enrichment step** (height, slope, aspect from our DEM): a question no other tool, Regol included, answers on Israeli data.

Proposals 1, 3 and 4 also need a matching change in OVER's `POST /api/analysis/run` (one PR: `near`, `keep`, per-step counts) so they work on any layer size.
