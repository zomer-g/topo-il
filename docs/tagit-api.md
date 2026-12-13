# TAG-IT documents on the map: API research and design

Research of 2026-12-12 for connecting TAG-IT (tag-it.biz) legal and government documents to "מפה לעם" by place. No code was changed.

Sources: the site's own API page (`https://tag-it.biz/static/index.html?tab=api`, labelled "בטא"), read-only calls through the TAG-IT MCP connector (the same data as REST), unauthenticated probes of the REST API with curl, and the Z-G site code that already reads TAG-IT (`C:\Users\zomer\CLAUDE CODE\Z-G`, `scripts/rulings-mirror-sync.ts`, `src/lib/rulings-mirror`).

## 1. The API

### Two doors to the same data
- **REST**: base `https://tag-it.biz/api/public/rulings` (general, every scope) and `https://tag-it.biz/api/public/gov-decisions` (government decisions only: amendment graph, tracked-change versions). Server is uvicorn (FastAPI).
- **MCP**: `https://tag-it.biz/mcp` (general, tools `list_scopes`, `search_syntax`, `warm`, `get_scope_schema`, `search_documents`, `get_document`, plus decision tools) and a separate MCP for government decisions. Invitation only (Google account on an invite list). Fine for research with Claude, not for a website.

### Auth
- Every REST call needs a key, in the header `X-API-Key` or the query parameter `api_key`. No anonymous access: without a key every route, `/scopes` and `/warm` included, answers `401 {"detail":"Invalid or missing API key"}`.
- Keys are issued by hand: the page says to write to Guy's own Z-G address. Guy is the issuer, so he can mint a key for topo-il himself. It goes into an xhostd secret (suggested name `TAGIT_API_KEY`), never into the browser, the repo or a link. Z-G keeps its key in `RULINGS_API_KEY` (or `CLASS_ACTION_API_KEY`) with `TAGIT_API_URL` for the base.
- Use the header, not `api_key=` in the query, so the key never lands in access logs.

### Endpoints (general API)
| Route | What |
|---|---|
| `GET /scopes` | every scope with `id`, `name`, `description`, `doc_count`, `dated_doc_count`, `has_dates`, `date_min`, `date_max`, `updated_at` |
| `GET /schema?scope=<id>` | field catalogue of a scope: keys `meta.*` (fast indexed columns), `ai.*` (fields the AI extraction fills), `sql.*` (extra analysis), with `type`, `label`, sometimes `enum_values_sample` |
| `GET /documents?scope=<id>` | search and list. `filter` (JSON tree), `text_query`, `text_query_mode`, `snippet_fragments`, `snippet_chars`, `sort`, `fields`, `date_from`, `date_to`, `page`, `size` (up to 100) |
| `GET /search-syntax` | machine-readable text query contract |
| `GET /warm?scope=` | pays the cold start; returns `elapsed_ms` |
| `GET /documents/{id}/file` | the original file, when there is one |
| `GET /documents/{id}/text` | the extracted text |

Government decisions API adds `/decisions`, `/decisions/{uid}` (uid like `37-2980`), `/derived`, `/amendments?direction=in|out`, `/versions`, `/versions/latest`, `/versions/{index}`.

### Filters, sorting, paging
- Filter leaf `{"field": "<key>", "op": "<cmp>", "value": v}`; groups `{"op": "and|or", "clauses": [...]}`, `{"op": "not", "clause": {...}}`. Comparators `eq ne gt ge lt le contains starts_with in is_null not_null`.
- `sort` any schema key, `-` for descending, `relevance` with a text query.
- Paging by `page` / `size` (<= 100). `total` is exact unless `timed_out: true` (then null); `total_mode=skip` skips the count and is much faster for phrase queries.

### Full-text search
- PostgreSQL `websearch_to_tsquery` with the `simple` dictionary: no stemming, exact Hebrew tokens. Spaces are AND, `"..."` a phrase, `-word` excludes, `OR` binds looser than AND, parentheses do not group, a literal `AND` is searched as the word "and". Bad syntax never fails unless `text_query_mode=strict`; it returns `text_query_warnings`.
- Each hit has `snippet` (matches in `«...»`), `snippet_text` and `highlights` `[{start, length}]`. Snippets cover the first 48,000 characters; later hits come back with `snippet_beyond_window: true`.
- No prefix letters: "בגוש" does not match "גוש". Searching place names needs the bare form plus the common one-letter prefixes as separate OR terms.

### CORS, caching, limits, terms
- **CORS: the browser cannot call it from omap.org.il.** A preflight from `Origin: https://omap.org.il` answers `400 Disallowed CORS origin`; GET answers carry `Access-Control-Allow-Credentials: true` but no `Access-Control-Allow-Origin` for us, and `X-API-Key` is not among the allowed request headers. Even if it were allowed, the key would be public. So it has to go through our FastAPI server (proxy or build step).
- **Caching**: the 401 answers carry no `Cache-Control`; I could not see headers on authenticated answers without a key. Assume none and cache on our side.
- **Rate limits**: none stated on the page; no `X-RateLimit-*` or `Retry-After` seen. The service is slow when cold: several of my MCP calls timed out (a `not_null` filter on scope 1, 54k documents; a filter over scope 4; even `warm` once). Z-G learned the same: its notes say a full walk of scope 1 is 557 pages, 293 MB of JSON, so it moved the sync out of the web process into a scheduled job. Plan for 10 to 30 s answers and timeouts on big scopes.
- **Terms and licence**: the page states none, and there is no robots.txt or OpenAPI document (`/openapi.json`, `/docs`, `/robots.txt` all 404). The page says the data is processed and must be checked against the source link on each card. The documents themselves keep their sources' terms: gov.il (decisions, guidelines, the arnona fund notices), the State Comptroller library, the Knesset, court decisions (public, but with privacy rules on names). The AI fields (summaries, tags) are TAG-IT's own work, made with DeepSeek (`_model_used` in each document).
- **Links**: `source_url` points at the publisher and needs no sign-in; `link` (`tag-it.biz/static/index.html?open=<id>`) needs a TAG-IT sign-in. Some scopes have `source_url: null` (class actions from Net HaMishpat, scope 12; some BAGATZ rulings), so a public card for them has nothing public to link to except `/documents/{id}/file` through our proxy, which would republish the file: ask Guy first.

## 2. The data

### Scopes on 2026-12-12 (`list_scopes`)
| id | name | docs | dates | last update |
|---|---|---|---|---|
| 1 | גזר דין בהליך פלילי | 54,100 | 1979 to 2029 (bad dates exist) | 2026-12-12 |
| 2 | ערעור פלילי | 8 | | 2026-05 |
| 4 | פסק דין לפי חוק איסור לשון הרע | 13,955 | | 2026-12-12 |
| 6 | פסקי דין בחופש מידע | 11,417 | | 2026-12-12 |
| 8 | מעצרים | 24 | | 2026-05 |
| 9 | בג"ץ - פסקי דין | 2,423 | 2002 to 2026 | 2026-12-11 |
| 10 | גזרי דין קטינים | 2 | | 2026-04 |
| 11 | הנחיות | 3,203 | | 2026-06 |
| 12 | תובענות ייצוגיות | 14,894 | 2020 to 2026 | 2026-12-12 |
| 13 | דוחות מבקר המדינה | 9,052 | 1949 to 2026 | 2026-08 |
| 14 | מסמכי ממ"מ (הכנסת) | 6,543 | | 2026-12-10 |
| 15 | פרוטוקולי ועדות הכנסת | 22,013 | | 2026-07 |
| 16 | החלטות הממשלה | 26,234 | 1993 to 2026 | 2026-11-15 |
| 17 | קרן הארנונה | 260 | no dates | 2026-08 |
| 18 | הסדרים מותנים | 34,814 | | 2026-09 |
| 20 | תכנון ובנייה (תו"ב) | 0 | | not yet filled |

Date ranges include impossible dates (2029, 2046, 2076, 1900): filter or clamp them.

There is **no scope for the Land Registry inspectors' verdicts** (פסקי דין של המפקחים על רישום מקרקעין), nor for decisive appraisals or appeals. So today TAG-IT does not duplicate our `tabu-verdicts` plugin or the OVER registers in the parcel card. Scope 20 (planning and building offences in local courts, "תו"ב / תו"ח") is new and empty; it is the scope most likely to carry addresses and gush/helka once filled, and the one that fits the law profile best.

### Fields
- `meta.*` is one shared set for all scopes (id, filename, upload_date, document_date, document_title, court_name, case_number, case_name, scope_id, topics, judges, court_instance, `court_city`, offences, punishment fields, drug fields...). The only place-like meta field is `meta.court_city` (the court's city, not the place the case is about).
- `ai.*` varies per scope. **The place fields already exist in the schema** of every scope I read (12, 17, 16 and others): `ai.גוש`, `ai.חלקה`, `ai.תת_חלקה`, `ai.יישוב`, `ai.רחוב`, `ai.מספר_בית`, `ai.אזכורי_מיקום` (string list). They are typed strings (gush/helka not numbers).
- **They are empty today.** `not_null` on `ai.גוש` gives 0 in scopes 9, 12 and 17; `ai.אזכורי_מיקום` gives 0 in 12; document 252311 (a government decision that lists gush 7149 in its text) has all of them `null`. This is the catalogue Guy says is coming: the slots are there, the extraction has not run.
- Scope 17 (arnona fund) already has `ai.רשות_מקומית` on all 260 documents (for example "תמר", "תל שבע"), copied from the gov.il collector's `Data.municipalname`. That places each notice on a local authority polygon today.
- Some documents carry `ai.csv_שדות_גולמיים` (the raw OVER/gov.il fields, for example `UrlName`, `Data.municipalname`, `attachment_url`) and `ai.מקור_מטא_דאטה` ("over.org.il / מידע לעם"): part of TAG-IT is imported from OVER, so the same gov.il collection may exist in both. Match on `source_url` / `UrlName` to tell.

### Place in the text today
Full text finds places even while the fields are empty:
- Scope 16, government decisions: `גוש` 179 documents, `גוש חלקה` 37. The newest are urban renewal / war rehabilitation declarations with a table "יישוב / שם המתחם / שכונה / גוש/חלקה / הרחוב ומספרי הבניינים", for example decision 4449 (2026-09-06, Bat Yam, "גוש 7149 חלקות בשלמות 82 עד 83", "העצמאות 56, 58"), 4404 (Haifa, "גוש 10842, חלק מחלקה"), 4325 (Bnei Brak, "גוש 6190, חלקות בשלמות 735, 736"). These parse well.
- Scope 13, Comptroller: `גוש חלקה` 190 documents, but the hits are deep in long reports (`snippet_beyond_window`); not useful for points.
- Scope 12 and 9: a handful, mostly false hits ("אבו גוש", "חברת גוש חלקה"). Free text alone will mislead; we need TAG-IT's structured fields or a strict parser (`parcelsearch.parse` rules) plus a check that the gush exists in `static/data/gush-index.json`.

Example answer (trimmed), `search_documents` scope 16, `text_query: "גוש חלקה"`:
```json
{"total": 37, "items": [{"id": 252311,
  "source_url": "https://www.gov.il/he/pages/dec4449-2026",
  "meta": {"document_date": "2026-09-06",
    "document_title": "הכרזה על אזורי שיקום והתחדשות – בת ים - מתחם ירושלים א' ומתחם ירושלים ב'"},
  "snippet_text": "...יישוב\nשם המתחם\nשכונה\nגוש/חלקה\n...בת ים\nירושלים א'\nניצנה\nגוש 7149\nחלקות בשלמות 82 עד83",
  "highlights": [{"start": 82, "length": 3}]}]}
```
Example, scope 17, first item: `{"id": 247924, "ai": {"רשות_מקומית": "תמר", "כותרת_המסמך": "תמר", "מקור_הנחיה": "קרן הארנונה (משרד הפנים; the source has a long dash here)"}, "source_url": "https://www.gov.il/BlobFolder/.../foundationcouncil2025-tamar/...pdf"}`.

## 3. Design for the map

### Principle: our server in the middle, never the browser
The key must stay secret and CORS refuses us, so every TAG-IT read goes through `server/` (a small `server/tagit.py`, like `server/radar.py` or `server/aircraft.py`): one shared `httpx` client with the `X-API-Key` header from `TAGIT_API_KEY`, a timeout of about 30 s, a back-off on errors, and answers kept in memory or in storage (`server/keep.py`). Nothing a visitor types (a search text) is logged, as with `/api/places`.

### A. Map layer of placed documents (static build, like tabu-verdicts)
Fits TAG-IT best: TAG-IT has no bbox or geo query, the corpora change daily at most, and big scopes are slow. So:
- `pipeline/21_tagit_places.py`: for each chosen scope, page through `/documents` with `filter` `{"op":"or","clauses":[ai.גוש not_null, ai.רחוב not_null, ai.יישוב not_null]}`, `fields` limited to id, date, title, case name, court, the place fields, `source_url`, size 100, `total_mode=skip`. Place each document the way `pipeline/20_tabu_verdicts.py` does: gush/helka on OVER's `over_re_parcels`, else the address via `over_address_parcel`, else the gush middle from `gush-index.json`, else the settlement (CBS `settlements.json`) as a last resort, marked as approximate.
- Output one GeoJSON per scope (or one with a `scope` property) for a plugin `plugins/tagit-<scope>.json`. A plugin keeps the "no code" rule: card with title, date, court, summary (`ai.תקציר`), and the `source_url` as the https `link`. Licence: `gov.il` for gov.il scopes; court rulings need a licence entry of their own (none of the fixed list fits): ask Guy.
- Size: plugins may hold up to 3 MB in `plugins/data/`. Thousands of points fit; scope 1 (54k sentencing documents) would not, and should not be a map layer anyway (privacy, see questions).
- Cost: one run is a few hundred API calls, minutes, done on Guy's machine; nothing at runtime. Freshness monthly, like tabu-verdicts. If the layer grows past 3 MB, serve it from storage through our server (a `/tagit/<scope>.geojson` with a day's cache) instead of git.
- Arnona fund (scope 17) can be built **now**: 260 notices on their authority, drawn as the authority polygon or its centre, card with the year and the PDF.
- Government decisions with gush lists (scope 16) can be built **now** from the text with a strict parser, as an experiment: about 37 to 179 documents, each possibly many parcels (draw the gush or the parcels as polygons rather than one point).

A live bbox query is not possible (no geo filter), and a server proxy that pages a whole scope per map move would be slow and load TAG-IT for nothing. A live mode makes sense only if TAG-IT adds a bbox or a "has place" index.

### B. Parcel card section ("עוד על החלקה")
Two ways, best first:
1. **From the static build**: the server keeps an index `gush-helka -> [doc ids, title, date, scope, source_url]` built by the same pipeline, and serves `GET /api/tagit/parcel/{g}/{h}` (a few KB, a day's cache). `parcelrefs.js` adds one group per scope next to OVER's registers ("החלטות ממשלה", "תו"ב"), closed, with counts, rows opening on click like a register. Instant and costs TAG-IT nothing.
2. **Live by filter**, once the fields are filled: the server calls `/documents?scope=<s>&filter={"op":"and","clauses":[{"field":"ai.גוש","op":"eq","value":"6638"},{"field":"ai.חלקה","op":"eq","value":"12"}]}` for each placed scope in parallel, caches the answer per parcel for a day (cache 0-hit answers too). Gush is a string field: send it as text, and expect TAG-IT to store "6638" without "גוש" (check when the catalogue lands). Slow scopes and cold starts mean the section must render last and quietly drop on timeout, as `parcelrefs` does with a 404.

Also show gush-only matches (`ai.גוש` equal, `ai.חלקה` null) as OVER does with `_match`, under a separate line "באותו גוש".

### C. Search by text
TAG-IT's full text works well and could feed the main search box on Enter (as Nominatim and OVER's feature search do): `POST /api/tagit/search {q}` on our server, which runs `/documents` with `text_query` over the placed scopes, `total_mode=skip`, size 10, and returns only documents we can place (joined to the static index). Unplaced hits are of no use on a map. Respect the search privacy rules: POST, nothing logged, not sent before Enter. Cost: one to three TAG-IT calls per Enter, each possibly seconds; acceptable on Enter only, never while typing. Remember the simple dictionary: no prefixes, no stemming.

### Overlaps and duplicates
- Inspectors' verdicts: not in TAG-IT today, so no overlap. If TAG-IT adds them (likely through OVER, the same gov.il collector), dedupe on the gov.il item id: our plugin keeps the case and the document link, TAG-IT keeps `ai.מזהה_פריט_במקור` / `csv_שדות_גולמיים.UrlName` and `source_url`. Match on the document URL (normalised) or the case number, and show it once, preferring the OVER/gov.il version on the map and adding TAG-IT's summary in the card if wanted.
- OVER registers in the parcel card: TAG-IT documents imported from OVER (`מקור_מטא_דאטה` "over.org.il") may repeat an OVER register row. Drop a TAG-IT row whose `source_url` equals a `url` already in the OVER section, like `parcelrefs` already does for a register shown in the layer card.
- Government decisions: there is also a separate government decisions connector and OVER table; the map should use one source. TAG-IT's is the richer one (amendments, versions).

## 4. Summary

**Can build now**
- The server side: `TAGIT_API_KEY` secret, `server/tagit.py` client with timeouts and back-off.
- Arnona fund notices (scope 17, 260) on local authorities, as a plugin or a static layer.
- A text-parsed experiment of government decisions with gush/helka tables (scope 16, about 40 to 180 documents), with a strict parser checked against the gush index.
- Text search on Enter through our server, limited to what we can place (small value until more is placed).

**Waits for TAG-IT's address / gush catalogue**
- Real placement of court documents (planning and building scope 20, class actions, BAGATZ) by `ai.גוש` / `ai.חלקה` / `ai.רחוב` / `ai.מספר_בית` / `ai.יישוב`.
- The parcel card section by gush/helka, live or from the build.
- A useful map layer of rulings by place.

**Asked of TAG-IT (Guy owns both sides)**
- Fill the place fields, with gush and helka as plain digits, and say which scopes get them first (scope 20 first would suit the law profile).
- A cheap "place index" route: `GET /places?scope=` returning only id, place fields and `source_url` for documents that have a place, or `updated_since=` for incremental pulls, so a monthly build does not page whole scopes.
- Optional: a bbox or gush filter route, and `Cache-Control` on answers.
- State terms of use for the API answers and the AI fields.

**Open questions for Guy**
1. Which scopes may appear on a public map? Criminal sentences (1), arrests (8), conditional arrangements (18) and minors (10) name private people; placing them by address is far more sensitive than listing them. I suggest only gov.il scopes, planning and building (20) and class actions, never criminal scopes.
2. Will you issue a TAG-IT key for topo-il (secret `TAGIT_API_KEY` on xhostd), and does it need its own quota?
3. Licence wording for court documents in a plugin (none of the current list fits), and whether the AI summaries may be shown with credit "TAG-IT".
4. For documents with no public `source_url` (class actions), may the card link to TAG-IT's sign-in page, or should they stay off the map?
5. Static monthly build (recommended) or a live server proxy for the parcel card once the fields exist?
6. When is the address / gush catalogue expected, and will it cover old documents or only new ones?

**Guy's answers (2026-12-13)**
1. Show every scope. Personal details in these documents are not a reason to leave them out (the same decision as for the parcel card registers and the inspectors' verdicts layer).
2. No licence line is needed: credit and link to the source of each document.
3. A document with no public source is not shown (class actions without `source_url` stay off the map).
4. The address / gush catalogue is expected on 2026-12-13.
Still open: the key for topo-il (question 2 above), whether the AI summaries may be shown, and static build or live proxy (the static monthly build stays the plan).

## Location mentions, tried on 2026-12-13 (via the TAG-IT MCP)
- Scope 20 (תו"ב, 81 documents): `ai.אזכורי_מיקום` not_null gives 7. `sql.מיקום_הנכס.יישוב` not_null gives 30, and `eq` "ירושלים" works (5). `sql.מיקום_הנכס.גוש` not_null gives 1 (6579/403, Raanana, from the order to register at the Land Registry).
- The `sql.מיקום_הנכס` object has town, neighbourhood or village, street, house number, gush/helka, a quote, and its source (`מקור`: `טקסט_מפורש`, `שם_הוועדה`, `צו_רישום_במקרקעין`). `שם_הוועדה` means the place was only inferred from the committee's name, so it is weaker.
- The items have the type `כתובת` or `גוש_חלקה`. Gush and helka sometimes appear only in `ai.אזכורי_מיקום`, with the town missing, and the `sql` object fills the town in.
- Scope 1 (criminal sentences) with an upload date of 2026-12-12 or later: 9 documents with mentions. They are mostly a town, the place where the person was caught staying illegally.
- Blocker: `source_url` is null on all 81 documents of scope 20 and on every scope 1 document checked; only `link` (TAG-IT page, sign-in needed) is filled. Under Guy's rule (no document without a public source), none of them can be shown yet.
