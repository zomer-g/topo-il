# Aircraft registry and photos: open sources

2026-12-19. Research for the aircraft layer (`static/js/aircraft.js`, `server/aircraft.py`): which open database can give an aircraft's registration, type, type name, operator or owner and year from its ICAO 24-bit hex address, and where a photo can come from, for a public non-commercial site. Every finding below was read from the source's own page, licence file or a live call on this date, not from memory.

## What we already have

adsb.lol's `/v2/point` records already carry `r` (registration) and `t` (ICAO type code). In a live call over Israel (250 nm, 60 aircraft) all 60 had `r` and `t`, and none had `desc`, `ownOp` or `year` (one had `dbFlags`). `server/aircraft.py` already keeps `r` and `t` in its compact rows. So a registry adds: the type's full name (`desc`), the operator or owner, the build year, the military flag, and the airline name from the callsign prefix.

adsb.lol has no static lookup: `/v2/hex/<hex>` and `/v2/reg/<reg>` answer only aircraft flying now (both empty for an El Al 737 on the ground), and `api.adsb.lol/openapi.json` answered 503 at the time. Its open data page says the data is ODbL 1.0: "use it freely, just keep it open". It names no aircraft database of its own; its `r`/`t` come from the readsb database, which is tar1090-db (below).

## 1. tar1090-db (wiedehopf), the database readsb and adsb.lol use

- Where: `https://github.com/wiedehopf/tar1090-db/raw/refs/heads/csv/aircraft.csv.gz` (branch `csv`; branches are `csv`, `master`, `test`). Served by GitHub with `Access-Control-Allow-Origin: *`.
- Size and cadence: 8.9 MB gzipped, 34 MB plain, 650,006 rows. The `csv` branch commit is replaced with each update (last 2026-12-14); the README gives the update steps but no schedule. In practice it follows the weekly Mictronics export.
- Format: `;`-separated, no header: `icao;reg;type;flags;desc;year;ownOp;`. Flags are a bit string: first military, second "interesting", third PIA (FAA privacy programme, the row is blanked), fourth LADD. Example: `738050;4X-EHA;B739;00;BOEING 737-900;;;`.
- Coverage: 334k rows with a year, 429k with an owner or operator, 437k with a type name. Israeli block (738000 to 73FFFF): 655 rows, 503 registrations starting `4X-`. Year and owner come almost only from the FAA (US aircraft); Israeli rows rarely have them.
- Where it comes from (read in `update.sh` and `toJson.py`): the Mictronics export (`indexedDB_old.zip`), merged with ADS-B Exchange's `basic-ac-db.json.gz`, which gives `ownop`, `year`, the military and LADD flags, and fills `r`/`t` only where Mictronics has none.
- Licence: the repo has no LICENSE file and no licence statement (GitHub reports none). So the file's terms are those of its two sources:
  - Mictronics: ODC Attribution (below), fine with credit.
  - ADS-B Exchange `basic-ac-db`: no licence published. Its sample data page offers the files "for testing and evaluation" and ends "All Rights Reserved". ADS-B Exchange is owned by JETNET, a commercial data seller, and its commercial page asks any company use to take a licence. Treat the `year` and `ownOp` columns as unlicensed for re-publishing.
- Code: we would use only the data file, none of its scripts (tar1090 itself is GPL; readsb-protobuf is GPL v3). Reading a CSV needs no code of theirs.
- Privacy: `ownOp` is the registered owner, often a private person in the US (FAA names). PIA rows are already blanked.

## 2. Mictronics aircraft database (the clean core of tar1090-db)

- Where: `https://github.com/Mictronics/aircraft-database` (the site mictronics.de answered 403 to scripts). Files: `indexedDB_old.zip` (4.4 MB, used by tar1090-db), `indexedDB.zip` (5.4 MB), `aircraft_db.zip` (dump1090 format), `icao24plus.zip`, `icao_aircraft_types.zip`.
- Cadence: the README says "File update once per week"; commits weekly (2026-11-22, 11-29, 12-06, 12-13).
- Content of `indexedDB_old.zip`: `aircrafts.json` (26.7 MB plain, 457,530 aircraft, `{hex: {r, t, f, d}}`: registration, type code, flags (military, interesting), type name such as "Boeing 737-958"), `types.json` (type code to class like `L2J` and wake category), `operators.json` (3-letter ICAO airline code to name, country, radio callsign: `ELY` gives "El Al Israel Airlines", Israel, "ELAL"). No owner and no year. 558 aircraft in the Israeli block.
- Licence: the README says exports are "made available under the Open Data Commons Attribution License"; the LICENSE file in the repo and in each zip is ODC-By 1.0. Attribution only, **not share-alike**: we may copy it to our storage, transform it and serve it from our server, with credit "Mictronics aircraft database (ODC-By)". It may also go into our ODbL aircraft archive without trouble, since ODC-By sets no conditions on the licence of a derived database.
- Note: the readsb-protobuf repo's `webapp/src/db/README` says operator data is based on FAA JO7340.2 (a US government document, public domain) and type data on ICAO Doc 8643.
- CORS: GitHub raw sends `*`, but the files are far too big for a browser; sync them on the server.

## 3. OpenSky Network aircraft database

- Where: the public bucket `https://s3.opensky-network.org/data-samples/metadata/` (the datasets page is a bucket browser). The complete monthly dumps are `aircraft-database-complete-YYYY-MM.csv`; the newest is **2025-08** (108 MB, uploaded 2025-08-22), so it is no longer kept up monthly. `aircraftDatabase.csv` (94 MB, last 2024-11) is marked incomplete by the bucket README.
- Fields: 32 columns including icao24, registration, typecode, manufacturerName, model, operator, operatorIcao, owner, built, serialNumber, country, categoryDescription.
- Licence: OpenSky's Terms of Use and Data License Agreement covers "all data sets made available to You". The grant is "solely for the purpose of non-profit research and non-profit education", and "Operational use of the REST API in any live product" needs a written licence. Publications must cite their paper. A public map's live aircraft card is not research or education in their sense, so this needs written permission. Not recommended.
- The bucket README also calls the database crowdsourced "as is" without guarantees.

## 4. hexdb.io

- API: `GET https://hexdb.io/api/v1/aircraft/<hex>` answers `ModeS, Registration, Manufacturer, ICAOTypeCode, Type, RegisteredOwners, OperatorFlagCode` (for 738050: 4X-EHA, Boeing, B739, "737NG 958ER/W", EL AL, ELY). v2 adds registration search, photo redirects, routes by callsign, airports.
- CORS: none. A cross-origin request with `Origin: https://omap.org.il` (GET and OPTIONS) got no `Access-Control-Allow-Origin`, so browsers cannot call it; only a server can. `Cache-Control: public, max-age=14400`.
- Terms (`/terms`): free without a key only for projects that are not public-facing, defined as "anything people other than you and your household can use or see". Any public app, even free, needs the Standard plan at $29 a year; Commercial ($69) if it charges users. "You may not resell, sublicense or republish the data as a dataset or a competing API." Keys only from a server. Limits per IP: 70 uncached requests in 10 s (then 429 for 10 s), over 420 a minute blocks the IP for 24 h. Asks to cache answers, data changes at most daily.
- Data sources credited: PlaneBase / PlanePlotter, Jim Mason, Steve Hibberd, the FAA registry, Transport Canada (Open Government Licence Canada), Airport-Data. No overall licence.
- Verdict: usable only with a paid key, from our server, cached; no bulk copy. Not needed if we sync Mictronics.

## 5. planespotters.net photo API

- API: `https://api.planespotters.net/pub/photos/hex/<hex>` and `/pub/photos/reg/<reg>`, free, no key, one photo (the newest by date taken). Answer: `photos[{id, thumbnail{src, size}, thumbnail_large{src, size}, link, photographer}]`. For 738050: a 200x112 thumbnail, a 498x280 large one on `t.plnspttrs.net`, a link to the photo page and the photographer's name.
- CORS: yes, `Access-Control-Allow-Origin: *`. A browser must call it from a page that sends an Origin or Referer; "sandboxed iframes ( Origin: null )" are rejected. A server must send a descriptive User-Agent with a contact URL or email (our plain curl got 403 "Server User-Agent strings must include a contact URL or email").
- Terms (Photo API Terms of Use, quoted only in part):
  - Credit and link: the photographer's name must be shown as text next to the image, and the thumbnail must link to the photo's page using the `link` URL from the answer, as a plain anchor without `rel="nofollow"`.
  - Caching: "API JSON responses may be cached for up to 24 hours." Images must be fetched straight from the returned URLs by the browser that shows them; writing them to storage, re-hosting or proxying is not allowed, and all URLs must be used unchanged.
  - A backend may call the API and pass the results to our own site, as long as the URLs reach the viewer unchanged. Offering the data to others (an API, feed, export) is prohibited. No use for training AI models. Reasonable volume; access can be revoked.
- Embeds: the terms reject `Origin: null`, which is what our WordPress-sandboxed `/embed` would send; the aircraft layer is not in embeds anyway.
- Verdict: the best photo source. Clear, written terms that fit a non-commercial map; CORS; credit and link rules that are easy to meet.

## 6. airport-data.com

- API: `https://airport-data.com/api/ac_thumb.json?m=<hex>&n=<count>` (also `r=<reg>`), answers `{status, count, data[{image, link, photographer}]}`; thumbnails 200 px wide, landscape only. For 738050 it gave two photos. The `www.` host redirects to the bare one.
- CORS: no `Access-Control-Allow-Origin` header seen; `Cache-Control: no-store`. A 429 code exists for "Rate limit exceeded", with no numbers given.
- Terms: the API doc page states no credit, caching or use rules and ends "© 2004-2026 Airport-Data.com. All rights reserved." The site's Terms of Service page says nothing about photos, the API or hotlinking. The API does return the photographer and a link, which implies credit is expected.
- Verdict: works, and adsbdb.com uses it, but with no written licence for showing photos it is a weaker choice than planespotters. A fallback at most.

## 7. Others

- **adsbdb.com** (`https://api.adsbdb.com/v0/aircraft/<hex or reg>`): answers type, ICAO type, manufacturer, registration, owner, owner country, operator code and airport-data photo URLs; `Access-Control-Allow-Origin: *`. Its server code is MIT. The aircraft data is credited to PlaneBase, with no licence stated; its route data "may not be copied, published, or incorporated into other databases" without David Taylor's permission. No rate limits are documented. Handy for testing, not a licensed source to sync.
- **ADS-B Exchange `basic-ac-db.json.gz`** (`https://downloads.adsbexchange.com/downloads/basic-ac-db.json.gz`, 15.7 MB gzipped, rebuilt daily, JSON lines with `icao, reg, icaotype, year, manufacturer, model, ownop, faa_pia, faa_ladd, short_type, mil`): no licence published, "All Rights Reserved" on the data pages, owned by a commercial seller. Do not sync.
- **FAA Releasable Aircraft Database**: the full US register (N-numbers, owner, year, make and model), refreshed daily at 23:30 US Central time, comma-separated text in a zip. US government data, public domain in the US. The FAA page says owners can ask that names and addresses be withheld (49 U.S.C. 44114(b)). Only US aircraft, so of little use over Israel. The registry's download host answered 503 at the time.
- **Israeli register** (CAAI, פנקס רישום כלי הטיס): not open data. gov.il offers a paid lookup per aircraft with the registrar's consent; police aircraft are not public. No file on data.gov.il was found.
- **OpenAirframes** (`github.com/PlaneQuery/OpenAirframes`, MIT code): daily releases of the FAA register and a per-day table of hexes seen on adsb.lol with tar1090-db registration data, plus community submissions. Its adsb.lol table inherits tar1090-db's mixed licence; the community file has no data licence stated.
- **airframes.io data** (`github.com/airframesio/data`): non-commercial use allowed, but "Republishing the data and representing it as your own is prohibited", and no standard licence. Not needed.
- **JetPhotos**: no public photo API or reuse terms found (it belongs to Flightradar24). Not usable.

## Summary table

| Source | Fields | Licence | Sync to our storage | Browser CORS | Size, cadence |
|---|---|---|---|---|---|
| Mictronics | reg, type, type name, mil flag; operators by ICAO code | ODC-By 1.0 (attribution, no share-alike) | yes, with credit | GitHub raw `*` (too big) | 4.4 MB zip, weekly |
| tar1090-db | Mictronics + year, owner, LADD/PIA | none stated; year and owner from ADS-B Exchange, unlicensed | only the Mictronics part | GitHub raw `*` | 8.9 MB gz, about weekly |
| OpenSky | 32 columns incl. owner, built | research and education only | no (written permission needed) | n/a | 108 MB, stopped 2025-08 |
| hexdb.io | reg, type, owner, operator, photos | own terms, paid key for public sites | no (no republishing) | none | API only |
| adsbdb.com | reg, type, owner, photos | none for data | no | `*` | API only |
| ADS-B Exchange basic-ac-db | reg, type, year, owner, flags | none, all rights reserved | no | n/a | 15.7 MB gz, daily |
| FAA register | US aircraft, owner, year | US public domain | yes | n/a | daily |
| planespotters photos | one photo, link, photographer | own terms: credit, link, no re-hosting, JSON cache 24 h | JSON only, never images | `*` (needs Origin) | API |
| airport-data photos | photos, link, photographer | none written, all rights reserved | no | none | API |

## Recommendation

### Database: sync Mictronics, not tar1090-db as is

Sync the Mictronics export straight from its GitHub repo. It gives everything the card needs over Israel (registration, type code, full type name, military flag) under ODC-By, which allows copying, storing and serving with credit, and which may also sit inside our ODbL aircraft archive. Add the airline name from `operators.json` by the callsign's first three letters (ELY gives El Al). Leave out tar1090-db's `year` and `ownOp`: they come from ADS-B Exchange without a licence, they are nearly all US aircraft, and the owner is often a private person. If a year or owner is wanted later for US aircraft, take it from the FAA file (public domain) and skip owners who are individuals.

Credit in the card and on the about page: "פרטי כלי הטיס: Mictronics aircraft database (ODC-By)", next to the adsb.lol credit.

Pipeline sketch, `pipeline/24_aircraft_db.py` (run weekly or monthly, like the other data files; upload through `/upload/*`, which would need a new folder such as `aircraft/` for `.sqlite`, and a `UPLOAD_ALLOW` entry):

```python
# python -I pipeline/24_aircraft_db.py <out.sqlite> [--zip indexedDB_old.zip]
import io, json, sqlite3, sys, urllib.request, zipfile
URL = "https://github.com/Mictronics/aircraft-database/raw/refs/heads/main/indexedDB_old.zip"
raw = urllib.request.urlopen(urllib.request.Request(URL, headers={"User-Agent": "omap-aircraft-db (+https://omap.org.il/about)"})).read()
z = zipfile.ZipFile(io.BytesIO(raw))
ac = json.loads(z.read("aircrafts.json")); ops = json.loads(z.read("operators.json"))
db = sqlite3.connect(sys.argv[1])
db.executescript("""
create table d(i integer primary key, v text);                       -- type names, once each
create table a(h integer primary key, r text, t text, f integer, d integer) without rowid;
create table o(c text primary key, n text, k text, s text) without rowid;  -- airline code, name, country, callsign
""")
names = {}
for hx, v in ac.items():
    try: h = int(hx, 16)
    except ValueError: continue
    d = v.get("d") or None
    if d and d not in names: names[d] = len(names) + 1
    f = v.get("f") or ""
    db.execute("insert or replace into a values(?,?,?,?,?)",
               (h, v.get("r") or None, v.get("t") or None, int(f, 2) if f.strip("01") == "" and f else 0, names.get(d)))
db.executemany("insert into d values(?,?)", [(i, s) for s, i in names.items()])
db.executemany("insert into o values(?,?,?,?)", [(c, x.get("n"), x.get("c"), x.get("r")) for c, x in ops.items()])
db.execute("create table meta(k text primary key, v text)")
db.execute("insert into meta values('source', 'Mictronics aircraft database, ODC-By 1.0')")
db.commit(); db.execute("vacuum"); db.close()
```

Measured on today's export: 457,530 aircraft and 27,958 distinct type names give an **11.7 MB** SQLite file (4.6 MB gzipped). The same layout from tar1090-db with owners and years was 32 MB, so the trimmed source is also the small one.

Lookup on the server, low on memory:

- Download the file to /tmp at startup in the background thread, like the places index (`places.py`), and open it read-only (`file:...?mode=ro`, `check_same_thread=False`, `PRAGMA cache_size=-2000`, about 2 MB of page cache). Primary key on the integer hex with `WITHOUT ROWID`, so a lookup is one B-tree descent: 1,000 lookups took 0.3 s in a test, about 0.3 ms each. Nothing is held in Python memory beyond the connection. If /tmp counts against the memory limit (see `/api/status/mem`), 11.7 MB is the whole cost; a dict of the same rows would be well over 150 MB.
- Route `GET /api/aircraft/info/<hex>` answering `{r, t, d, mil, op}` (op from the callsign the client sends, or from our snapshot), `Cache-Control: public, max-age=86400`. Or, cheaper still, add `d` and the military flag to the compact rows in `/api/aircraft` itself, since there are only about 50 aircraft at a time: one lookup per new hex per snapshot, kept in a small LRU.
- The history files may carry the type name too; the archive stays ODbL with the Mictronics credit added.

### Photo: planespotters.net, called from the browser

Show one photo in the aircraft card from `https://api.planespotters.net/pub/photos/hex/<hex>` (fall back to `/reg/<reg>` when the hex gives nothing), called by the browser on a click, not for every aircraft. Our page sends a real Origin, so the CORS check passes; no server proxy, no key, no User-Agent work.

What the card must do to meet the terms:

- Show `thumbnail_large.src` (or `thumbnail.src` on phones) exactly as returned, loaded by the viewer's browser; never through our server, never stored in IndexedDB or our storage, never rewritten.
- Wrap the image in a plain `<a href="<link>" target="_blank" rel="noopener">` (no `nofollow`), using `link` unchanged.
- Show the photographer as text next to the image, for example "צילום: Demo Borstell, planespotters.net".
- Cache the JSON answer in memory for at most 24 hours (per hex), and show nothing when `photos` is empty.
- Keep it out of embeds (the layer already is) and out of any export or API of ours. The about page privacy line should say that opening an aircraft's card asks planespotters.net for its photo from the viewer's browser (it sees the viewer's IP and our page as the referrer).

airport-data.com is the only other photo API with hex lookup, but it states no licence, sends no CORS headers and says all rights reserved, so leave it out unless planespotters stops answering.

## What was built, and how it keeps to the terms (2026-12-19)

Read again on this date: the LICENSE file inside `indexedDB_old.zip` (ODC-By 1.0, sections 4.2 to 4.4) and planespotters' "Photo API Terms of Use" on https://www.planespotters.net/photo/api (read in a browser; the page refuses scripts).

Mictronics aircraft database, ODC-By 1.0:

- `pipeline/24_aircraft_db.py` builds `aircraft-db.sqlite` (457,530 aircraft, 27,956 type names, 6,287 airlines, 12 MB) with a `meta` table naming the source, the licence and the credit. Storage `aircraft/<ACDB_NAME>`; `server/acdb.py` opens it read-only from /tmp.
- 4.3 (a Produced Work shown in public needs a notice): the card shows "מכיל מידע מ-Mictronics aircraft database, הזמין ברישיון ODC Attribution License", with links to the database and to the licence text, whenever it shows a detail from it; the help page's sources list says the same.
- 4.2 (publicly conveying the database or a derived one): `/api/aircraft/info/<hex>` answers one aircraft at a time, but someone could walk it to copy much of the database, so every answer carries `src` (name, address, licence name and licence address), and the SQLite file names the licence in `meta`. Nothing in our answers adds restrictions (4.4).
- Not used: tar1090-db's `ownOp` and `year` (from ADS-B Exchange, all rights reserved), OpenSky, hexdb.io.

Planespotters.net photos:

- The viewer's browser calls `api.planespotters.net/pub/photos/hex/<hex>` (then `/reg/<reg>`) only when an aircraft is picked, from our page, so the Origin header is set; never from our server, never in an embed (the aircraft layer is not in embeds).
- The photographer is named in text right under the photo ("צילום: <name>, Planespotters.net"), and the photo is a plain `<a href="<link>" target="_blank" rel="noopener">` (no nofollow) to the `link` URL, unchanged, `utm_source=api` included.
- The image loads from the `thumbnail_large` (else `thumbnail`) URL as returned, in the viewer's browser; it is not cropped, proxied, stored or passed on. Only answers whose addresses are planespotters' own https hosts are shown.
- The JSON answer is kept in memory only, for at most 24 hours, 200 aircraft.
- No use for AI training or datasets; the photos are not part of any export or API of ours.
- The about page privacy section says the browser asks Planespotters for the picked aircraft's photo.
