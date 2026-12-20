# The free question: quality plan (2026-12-19)

Guy's request: look at the free question ("שאלה חופשית") of the analysis workspace as a search over a large body of data, and make it both better and much wider. This note has the findings (with the failures reproduced), the changes made on branch `claude/ask-quality-3631a6` (server side only), and what is left, ranked by expected gain.

How it was looked at: the code (`server/ask.py`, `server/ask_bench.py`, `server/analysis.py`, `server/overtab.py`), OVER's live catalogue (1,921 layers on 2026-12-19) and geo-info, and the engine run locally. There is no DeepSeek key on this machine (the secret is only on xhostd), so no model was called. The model loop was tested with a scripted fake model. The benchmark has to be run by an admin on the site ("הרצת המבחן"). The production logs of the last day hold no benchmark run, so there is no measured "before" number.

## 1. Findings

### F1. Layer search misses most ways people write a subject (reproduced)
`overtab.search` kept a layer only when every query word was a substring of its title, credit or owner. Hebrew forms and English found nothing:

| Query | Before | After (top hit) |
|---|---|---|
| בית מרקחת | 0 | בתי מרקחת, משרד הבריאות (6,844) |
| תחנת אוטובוס | 0 | תחנות אוטובוס, משרד התחבורה (66,325) |
| בית חולים | 0 | בתי חולים |
| שמורת טבע | 0 | שמורות טבע וגנים לאומיים |
| גן ילדים | 1 (רמת גן only) | גני ילדים (11,149, national) |
| pharmacy, schools, bus stops | 0 | the same layers as in Hebrew |
| osm | 0 (the prompt told the model to use osm_* layers) | the 14 OpenStreetMap layers |
| גבולות רשויות | 1 (drainage authorities) | רשויות מקומיות (410) |
| מוסדות חינוך | 13, without the national one first | קואורדינטות מוסדות החינוך (28,312) |

Also: results were ordered by size only, a city's layer looked the same as a national one, the same layer published twice showed twice, and `too_big` was dropped before it reached the model.

### F2. The model compared candidates blind
`search_over_layers` returned id, title, rows and publisher only. To know whether a layer has a town field, a type field or areas, the model had to call `describe_over_layer` per candidate, a round each, out of 7 rounds.

### F3. "Per capita by authority" on a large OVER layer could not be built (reproduced)
The most common real question ("how many X per 1,000 residents in each town") needs: the OVER layer, its town (join_within the authority boundaries when it has no town field), a group, and our population table (`settlements`). The engine refused every form of it:
- With join_within: OVER's engine does not know our `settlements`, so the recipe ran locally, where join_within does not exist: "חיבור מרחבי (שיוך לשטח) רץ בגרסאות לעם ... כרגע הוא לא זמין."
- With the layer's own town field on a layer over 30,000 rows (all three national bus stop layers, "מוסדות ומרפאות" govmap_96 with 63,130, antennas 34,049): "בשכבה 34,417 שורות, והניתוח קורא עד 30,000."

### F4. The prompt gave no method
No worked examples, no guide by question type (count per town, per capita, near, trend, top N, comparison), no names of the layers almost every question needs (the authority boundaries, statistical areas with population), and wrong hints ("osm_health" while search could not find "osm").

### F5. Answers that find nothing were accepted
Only a recipe that raised an error got a fix round. A recipe with a wrong filter value runs and returns 0 rows, and went to the person as it was.

### F6. Weak tools for values
`describe_over_layer` hid OVER's kinds (category or free text, distinct counts), so the model could not tell which fields have a small set of values. `field_values` had no way to look for a value in a field with many values ("too many distinct values; use contains", but no contains).

### F7. One narrow answer, no conversation
The answer was a title and one line of explanation. No assumptions the person could change, no list of the layers used, no alternatives when the choice of layer matters, no question back when the request is unclear, and no way to refine the last analysis ("now only in the north", "per 1,000 children instead").

### F8. Engine gaps that limit questions (not fixed here)
- `join` brings the first matching row, never an aggregate: "schools per kindergarten in each town" (two counts per town) cannot be expressed.
- No year-of-a-date: a trend works only where a layer has a year field.
- near against a layer over 30,000 rows is impossible (all national bus stop layers), since OVER does not run near yet.

### F9. The benchmark tested the easy part
17 cases, 14 on built-in sources, 3 on OVER layers, none on per capita of an OVER layer, trends, top N on OVER, areas of statistical units, or English beyond one case.

## 2. Changes made (ranked by expected gain)

1. **Layer search (`overtab.search`, used by the free question, the builder's layer search and the MCP).** Word-start matching plus a skeleton match: prefixes ו ה ב ל מ ש כ dropped from query words, plural endings, a last ת / ה, a few irregular forms (בית / בתי, גן / גני, תכנית / תוכנית), the title's own article; synonym groups (`SYN`, about 50, Hebrew and English: pharmacy, bus stops, schools, elderly / ותיקים / קשישים, authorities / גבולות שיפוט, osm / OpenStreetMap ...); ids and source names searched too; partial matches (all words but one, for 3+ words) after full ones, marked; full matches ordered national first, then size; duplicates (same title and rows) and "(שכבה N)" / DEMO / CSV copies pushed down; every hit says `scope` (national or one city) and `match`. Fixes F1. Expected: the largest single gain, since a question that does not find its layer cannot be answered at all.
2. **Split run (`analysis._run_split`).** A recipe that starts with join_within or a layer over 30,000 rows and goes on to a join with our own data (population) or near now runs its first part at OVER and the rest here on OVER's answer (up to 2,000 rows, so group first; a clear Hebrew error otherwise). Tested with a mocked OVER answer. Fixes F3 for "per capita by authority" of any layer size. Needs OVER's engine (the key on xhostd), as join_within always did.
3. **Prompt (`ask._system`).** Sections: the engine, where it runs and its limits (OVER vs here, 30,000, 2,000, the split), the data (built-in sources with values, plus "anchor" layers resolved from the catalogue every 6 h with their fields: authority boundaries, Judea and Samaria settlements, statistical areas 2022 with population, socio-economic index, neighbourhoods), a guide by question type, the process (plan, search with several wordings, describe, check values, test up to 3 times), the map hints, the answer format, and **six worked examples** that run (welfare per capita, bus stops per capita by the layer's own town field, shelters per authority by join_within, statistical areas without a kindergarten in 500 m, accidents per year, nearest pharmacy). An example whose layer left the catalogue, or that needs OVER's engine when it is off, is left out. Fixes F4.
4. **Tools.** `search_over_layers` takes up to 3 wordings at once and returns, for the best 6 candidates, geometry and main fields with kinds and distinct counts (OVER's geo-info read in parallel, cached 6 h; about 0.7 s warm), so one round compares candidates (F2). `describe_over_layer` returns kinds (category, text, number, date) and distinct counts, without empty fields. `field_values` takes `contains`. `test_recipe` returns warnings: a column the recipe made that came out empty (a join whose names did not match) or the same in every row, and a note when the result is over 2,000 rows (F6).
5. **Process (`ask._ask`).** A final recipe that runs but returns 0 rows gets the same fix round as one that fails (F5); 9 rounds (was 7), 3 tests (was 2), 6 tool calls at once (was 4), 2,400 output tokens (was 1,800); a thinking model's `reasoning_content` is passed back within the turn, so `ASK_MODEL=deepseek-reasoner` can be tried without code changes.
6. **Richer answer (F7).** `assumptions` (up to 5, Hebrew, each a choice the person may change), `alternatives` (up to 2 other recipes, each run on the server and dropped when it fails or finds nothing), `layers` (the sources used, with title, publisher and rows), `clarify` (a question back, with a best-guess recipe still given). The page ignores them until the UX work shows them (section 4).
7. **Follow-up questions.** `POST /api/analysis/ask` takes `prev: {title, steps}` (checked, up to 8 KB of steps); the model is told the question refines that analysis. Nothing is stored; the page has to send it (section 4).
8. **Progress.** The job answers `stage` and `stage_text` while it runs (מחפשים שכבות, קוראים את השדות, בודקים ערכים, מנסים את המתכון, בודקים את התשובה), for phase 2.4 of `docs/analysis-ux-plan.md`.
9. **Benchmark.** 19 new cases (36 in all), each tagged with a `field` (welfare, education, law, planning, transport, health, environment, other): shelters by authority and per capita, bus stops and pharmacies per capita (one in English), kindergartens by town, statistical areas far from a kindergarten, elementary schools far from a pharmacy, pharmacies within 1 km of elderly frames, accidents by year and top 10 towns, antennas by company, welfare places in Jerusalem by type, top 20 authorities by pupils, class size by stream, verdicts since 2020 and by office, socio-economic cluster by town, statistical areas with many toddlers, and a question about a private person (no recipe). A run also records the assumptions, the number of alternatives and the layers used.

10. **Review round (added after Guy allowed up to double the token cost).** Once the final recipe runs, the model gets what it returns (row count, columns, first 5 rows, warnings) and is asked whether it answers the question (unit, filter values, distance, measure, joins, map hints). It answers `{"ok": true}` or a corrected recipe, which is taken only when it runs and finds rows. Rounds went to 10 and tests to 4. This catches the answers that run but answer something else, which no automatic check can see.
11. **Trial notice and a separate privacy policy (`server/terms.py`).** Before the sign-in, `/analysis` explains that the environment is in a trial stage, that the language model's cost is paid by Guy for now, and that it will be released in full once there is a fitting economic model; a required box approves the analysis privacy policy (`/analysis/privacy`). Details in CLAUDE.md.

## 3. Cost

DeepSeek prices (the `ASK_PRICE_*` defaults): 0.028 / 0.28 / 0.42 US dollars per million tokens (cached input, other input, output). The system prompt grew from about 6,900 to about 16,000 characters with OVER's engine on (14,400 without it), roughly 2,500 to 5,500 tokens. It is the same for every question, so after the first call it is read from DeepSeek's cache at a tenth of the price.

A call with 9,000 input tokens (8,000 cached) and 400 output tokens costs about 0.0025 ₪. A question takes 5 to 10 calls with the review round, so it costs about 0.015 to 0.05 ₪, against 0.01 to 0.03 before: up to about twice as much, within what Guy allowed. The personal cap of 0.5 ₪ covers about 10 to 30 questions (consider raising `ASK_LIMIT_ILS`). One benchmark run of 36 cases costs about 1 to 1.5 ₪ and takes 30 to 50 minutes.

## 4. What to show people (for the page, not changed here)

These are for the UX session (phase 2.4 of `docs/analysis-ux-plan.md`):
- **Stages instead of seconds:** the job's `stage_text`.
- **An answer card above the result:**
  - The question, `explain`, and the steps as sentences.
  - "הנחות" (assumptions) as chips. A click opens that step in the builder, or asks again with the change ("במקום 500 מטר, 1,000").
  - "שכבות שנבחרו" (layers chosen): the `layers` with publisher and rows, and a link to each on the map.
  - `alternatives` as "גם אפשר:" buttons that open that recipe.
  - `clarify` as a short question with a reply box. The reply goes back with `prev`.
- **Follow-up:** a box "לשנות את הניתוח הזה" that sends the question with `prev` (the recipe shown).
- **Example questions by field:** chips grouped by `field` (welfare, education, law, planning, transport, health, environment), taken from benchmark cases that pass (`GET /api/analysis/ask/bench` lists them with their field). This needs Guy's answer to open question 8 of the UX plan. Suggested first chips:
  - welfare: כמה מסגרות לקשישים יש לכל 1,000 תושבים בכל יישוב?
  - education: אילו אזורים סטטיסטיים רחוקים יותר מ-800 מטר מגן הילדים הקרוב?
  - law: באילו יישובים ניתנו הכי הרבה פסקי דין של המפקחים מאז 2020?
  - planning: באילו רשויות יש הכי מעט מקלטים לכל 1,000 תושבים?
  - transport: איך השתנה מספר תאונות הדרכים משנה לשנה?
  - health: אילו בתי ספר יסודיים נמצאים יותר משני קילומטרים מבית המרקחת הקרוב?
  - environment: כמה אנטנות סלולריות פעילות יש לכל חברה?
- **A one-line hint of what can be asked:** "לפי יישוב, לכל 1,000 תושבים, בקרבת, לאורך השנים, 10 הגבוהים".

## 5. Next, ranked by gain

1. **Run the benchmark on the site** (an admin, "הרצת המבחן") before and after this branch is deployed. Add a case for every real question that fails.
2. **A count join in the engine** (`join_count` or `near` by key: the number of rows of another source per town), so two layers can be compared per town ("schools per kindergarten", "frames per school"). Today the most common question that still cannot be built.
3. **Ask OVER for a catalogue index:** per layer, a one-line summary, field names with kinds, and a few sample values, searchable by OVER (Hebrew stemming, its own synonyms). It would replace our in-memory matcher and let the model see sample values without a group query.
4. **near at OVER** (OVER does not list `near` in `/api/analysis/ops` yet): near against layers over 30,000 rows (every national bus stop layer), and no copy of each layer here.
5. **A year-of-a-date step** (or `group` by `year(field)`), for trends on layers with only dates (permits, plans, antennas).
6. **Try `deepseek-reasoner`** (`ASK_MODEL`) on the benchmark: same price per token, more output tokens, often better plans. The loop already passes its reasoning back.
7. **A planner round** (before the search; the review round after the answer is done) only if the benchmark shows wrong layer choices after these changes: one cheap call that returns {unit, measure, layers to look for}, then the tool loop. Not done now, since the prompt's process section asks for the same and a round costs time.
8. **Grow `SYN` from real misses:** log only the fact that a search found nothing (never the words), and review the benchmark's failures.

## 6. Second pass: ten questions asked on prod (2026-12-19, 8913f11)

All ten answered in 3 to 29 s for about 0.12 ₪ in all, and every recipe ran. Six were wrong or weak:

| Question | What went wrong | Fix |
|---|---|---|
| בתי מרקחת לכל 1,000 תושבים בכל רשות | the authorities were joined to CBS settlements by name, so גזר got 400 residents and באר טוביה 1,400 | a built-in source `authorities` (pipeline/25_authorities.py): 284 authorities, each with the settlements inside its boundary summed (גזר 28,520, באר טוביה 24,309), joined by the Interior Ministry code; prompt rule and a worked example |
| מסגרות לאזרחים ותיקים ביחס לאוכלוסייה | נווה איתן (220 residents) on top | a default floor of 2,000 residents for every per-capita ranking, added by the server when missing and listed in the assumptions |
| בתי ספר פחות מ-500 מ' מתחנת דלק | 2,000 rows (the cap), the same school twice | OVER's GovMap mirrors stack every load (schools: 10,754 rows for 5,187 schools; kindergartens 51,468 for 27,111). The local copy now keeps one row per record and per institution code; a test warning on repeated rows; the prompt counts `distinct` by the code. The built-in schools file had 428 schools twice from the same cause: fixed in the pipeline and the file (5,321). Distances were right: 1,193 of 5,321 schools are within 500 m of a station (22%) |
| אתרים ארכיאולוגיים מהתקופה הרומית | "no layer with periods" | the search returns layers we may not copy as `blocked`, so the answer says the IAA survey exists but its licence does not allow analysis, then offers what may be used; search now also finds ארכיאולוגי / עתיקות and קק"ל written קקל |
| גני ילדים רחוקים מ-2 ק"מ ממרפאה | the first row was `SETL_NAME: null` | every result drops the last group's empty key and says so in `note` |
| layer choice | kindergartens once from govmap_18 (stacked), once from append_kindergarten | `PREFER`: one layer per common subject in the prompt |

Eleven benchmark cases cover these questions, 47 cases in all. Each was checked by hand against the wrong answer, which fails, and the right one, which passes. New checks: `join` / `not_join` (which source the population comes from), `floor`, `top_pop` (the first row's population), `no_dup`, `no_null_key` and `says` (words the explanation must contain).

Left for OVER: rebuild the stacked GovMap layers (`force_rebuild`) so their `current` view exists, starting with schools (govmap_17), kindergartens (govmap_18) and shelters (govmap_226453). (This first named the clinics layer govmap_253176 too, by mistake: it has one load of 43,409 rows; the 63,130 rows above are govmap_96, "מוסדות ומרפאות".) Done by OVER the same day, see section 8.

Not covered: the Judea and Samaria councils, which have no boundaries in GovMap 125. Per-capita rankings by authority leave them out, and `settlements` still covers their towns.

## 7. Crime data (2026-12-19)

"איפה יש הכי הרבה גניבות רכב יחסית למספר התושבים, ברמת יישוב" got "OVER has no crime data". OVER does hold it: the Israel Police tables (data.gov.il crime_records_data, 2021 to 2025, about 400,000 rows a year, one row per offence of a case), but they have no geometry, so the geo catalogue our search reads never lists them.

Fix: built-in sources `crime` (year, place, offence type) and `crime_areas` (the latest year by statistical area) from `pipeline/26_crime.py`, keyed by codes (town, authority, statistical area, offence group and type) so recipes can move to an OVER layer later; the layer search returns the source for crime words; the prompt gives the vehicle theft types, the groups, per capita by town and by authority; a worked example; three benchmark cases.

Result, 2025 per 1,000 residents (towns of 2,000 and more): ירוחם 10.8, תל אביב-יפו 10.2, קריית עקרון 7.1, כפר סבא 6.9, בת ים 6.8. In absolute numbers Tel Aviv leads (5,016 cases), then Jerusalem and Petah Tikva.

What we would need from OVER to drop our copy:
1. The tables as joinable layers: a town key (YeshuvKod as the CBS settlement code, and municipalKod for the regional councils' villages, whose CBS council code differs from the Interior Ministry code) and a statistical area key (StatisticAreaKod, the CBS 2011 division; this first said 2022, wrongly), joined to the settlements and statistical area layers with their population.
2. A distinct count in its engine (`distinct` on FictiveIDNumber per group), since a case has several rows.
3. The offence fields: StatisticGroup / StatisticGroupKod and StatisticType / StatisticTypeKod, plus Year (and Quarter).
4. The `current` view in the CSV download, or a last_seen column: our counts come from every load and run about 1% over the current view.

## 8. OVER's answers (2026-12-19) and what changed here

- `distinct` is count(DISTINCT ...) in OVER's engine. The prompt now says to count things, not rows: when a row is a part of a thing (an offence of a case, a past load of a layer), aggregate `distinct` on its id. The benchmark has an `agg` check for it, to be used once OVER serves the police tables (FictiveIDNumber).
- `near` is in OVER's `/api/analysis/ops` (`steps` a list of names, `near: {modes, max_within_m, area_edge: true}` at the top level). Our `remote_steps()` and `near_area_edge()` already read that shape (checked against a stub of OVER's answer), so recipes with near, on area layers too, now run at OVER when their layers are all OVER's. The example "statistical areas without a kindergarten within 500 m" is OVER-only now: here it passes the 15 s limit against 21,872 kindergartens.
- Stacked layers: schools govmap_17 is 4,762 rows (was 10,754) and kindergartens govmap_18 21,872 (was 51,468). Kindergartens now prefer govmap_18 (Ministry of Education, with supervision and sector) to append_kindergarten (11,149). Shelters govmap_226453 keeps its history (86,630 rows, 21,661 in force in `current.govmap_226453_b707be81_75be7c96`); we prefer govmap_417 (one load, 20,044). Clinics govmap_253176 was never stacked (see the correction in section 6). Our local dedupe (`overtab._read`, `_restack`) and the repeat warning stay as a safety net.
- The police statistical areas are CBS 2011 (YISHUV_STAT11, town code x 10,000 + area, no padding): all 1,776 codes of 2025 are in the 2011 layer, only 1,235 in the 2022 one. Labels say 2011; a new built-in `stat_areas` (`static/data/stat-areas-2011.json`, 3,195 areas with their 2019 population and middle point, from OVER's append_cbs_pub_file_3a8a81fc_bff0351f, written by `26_crime.py --areas`) gives per 1,000 residents by area (floor 500, `ask.FLOORS`), and each crime area row is drawn at its area's middle instead of the town's point. The prompt forbids joining crime areas to the 2022 layer.
- Group-level counts: summing types counts a case once per type, 6% (violence) to 35% (security, morality) too many within a group. New built-in sources `crime_groups` and `crime_area_groups` hold distinct cases per offence group and for "כל העבירות" (violence 2025: 58,350 cases, against 62,002 summed types; all offences 284,251).
- Still waiting: the police tables as a source in OVER's engine, with a sample recipe. Then the copy can go, if the source has the town and 2011 area keys, distinct cases and the offence fields (section 7).

## 9. The 2011 to 2022 crosswalk (OVER, 2026-12-21)

- OVER added the CBS crosswalk (`append_cbs_pub_file_9d5efea1_467188e7_74c626c4`, no geometry, 2,943 pairs) and the key `YISHUV_STAT22` on the 2022 areas layer (`append_cbs_pub_file_a74ad779_a13c151c`, 2024 population).
- Here both are built-in sources from `pipeline/28_stat_areas.py`: `stat_area_xwalk` (with `moves`, true for change codes 1, 2, 7, 9) and `stat_areas_2022`. So crime by 2022 area runs locally, on our crime copy, with no key: crime_area_groups, join the crosswalk, filter moves, group by the 2022 code, join stat_areas_2022 (floor 500), ratio.
- Tables without geometry are in our OVER catalogue now (`with_tables=true`); a recipe on one runs only at OVER's engine.
- OVER's sample recipes were checked in OVER's SQL, not through `/api/analysis/run` (it needs the analysis key, which only the server has):
  - A (cases per 1,000 by 2022 area): 1,776 areas and 177,897 cases in 2025; 1,260 areas and 113,014 cases move; 1,259 areas of 2022, 1,145 with 500 residents or more. Top: Tel Aviv 50000551 (502 cases, 1,105 residents, 454 per 1,000), Be'er Sheva 90000624 (395). Every 2011 area with change code 1, 2, 7 or 9 has exactly one crosswalk row, so the filter leaves no doubled key. Our local run gives the same 1,145 rows, with about 1% more cases (we count every load of the police tables).
  - B (2024 population per 2011 area): 1,876 areas of 2011 (our run 1,879; which 2011 area gets a merged 2022 area depends on the first match). 1,243 areas of 2022 (1.37 million residents) are towns with one area, which are not in the crosswalk, so they drop out (an empty group key, `_tidy`); 69 areas of 2011 that were merged get nothing, since one 2022 area gives its population to one of them.
- Benchmark: crime per 1,000 by 2022 area (must join both sources and leave out split areas), 2024 population per 2011 area.

