# Live data ideas for מפה לעם

Research only, 2026-12-12. No code changed. Endpoints were tried with curl from an Israeli IP, sending `Origin: https://omap.org.il` to check CORS. Terms pages were read where they loaded; where they did not, the text says "unverified". Flights (adsb.lol) are covered in another session and left out.

Legend:
- **CORS \***: the browser can call it directly.
- **Proxy**: our FastAPI server fetches it and caches it for everyone. That is also the right shape for any volunteer or rate-limited service, even one with CORS \*.
- **Embed**: whether it may go into `/embed`. That needs a licence that allows commercial reuse (CC BY, public domain, open government) or explicit permission.
- **Effort**: S is a plugin or a day; M is a module plus a proxy, a few days; L is a week or more.

## Ranked list

| # | Idea | Source | Access | Licence | Embed | Effort |
|---|---|---|---|---|---|---|
| 1 | Buses, trains and the Tel Aviv light rail moving on the map | Hasadna Open Bus Stride (MOT SIRI) | CORS \*, no key; proxy anyway | No data licence stated; ask Hasadna | After asking | M |
| 2 | Lightning every 5 min, satellite cloud and dust every 10 min | EUMETSAT EUMETView WMS (Meteosat-12 FCI and LI) | CORS \*, no key | CC BY 4.0 (Core data) | Yes | S |
| 3 | Rain radar | IMS radar frames | Proxy (no CORS) | Unverified, like our IMS stations | No | M |
| 4 | Active fires | NASA FIRMS | Free MAP_KEY, server side | NASA open data, credit | Yes | S-M |
| 5 | Sea temperature and wave height | Copernicus Marine WMTS | CORS \*, no login | Free for any purpose, credit | Yes | S |
| 6 | Earthquakes from the Israeli network, plus EMSC | GSI FDSN; EMSC SeismicPortal | GSI proxy; EMSC CORS \* | GSI unverified; EMSC CC BY 4.0 | EMSC yes | S |
| 7 | Tel Aviv: car park status, Metrofun bike stations, road works | Tel Aviv municipal ArcGIS (`gisn.tel-aviv.gov.il`) | CORS echoed; 1 h cache header | Unverified | Unknown | S |
| 8 | Shared e-scooters and e-bikes | GBFS: Bird Israel, Dott Tel Aviv | Bird Israel and Dott CORS ok | Bird licence link dead; Dott none stated | Unknown | S |
| 9 | Animated wind field | Open-Meteo grid, cached hourly | Proxy, no key | CC BY 4.0 data, non-commercial free tier | Grey | L |
| 10 | Kinneret and Dead Sea level | data.gov.il datastore | CORS \* | Open government, credit | Yes | S |
| 11 | IMS warnings and sea forecast | IMS RSS and XML | Proxy | Unverified | No | S-M |
| 12 | Road congestion estimated from bus speeds | Derived from #1 | Our own computation | As #1 | As #1 | L |

The sections below cover each idea, then the sources that are closed or not worth it.

---

## 1. Public transport live positions (buses, trains, light rail)

**What it shows.** Every bus, train and Tel Aviv Red Line tram, positioned about once a minute, with bearing, speed, line number and operator. On a weekday morning one minute holds about 11,400 positions. Israel Railways is in it as operator 2, with about 57 trains a minute. The Tel Aviv light rail is operator 22, "תבל", with about 29 trams. The Jerusalem light rail (operator 21) did not appear.

**Source.** Hasadna Open Bus Stride, `https://open-bus-stride-api.hasadna.org.il/siri_vehicle_locations/list?recorded_at_time_from=...&recorded_at_time_to=...&limit=...`. It returns JSON with lat, lon, bearing, velocity, line ref, operator ref and journey ref.

**Freshness.** SIRI snapshots arrive once a minute, and the ETL finished about 1 to 2 minutes behind real time. A one-minute window came back in 0.1 to 2.7 s.

**Auth and limits.** No key. CORS \* (checked). A request may return at most 15,000 items ("due to abuse"). No other limits are documented.

Two traps when querying:
- Always filter by time. Without a time filter, `order_by=desc` returned a row dated 2038.
- Do not filter by `siri_snapshot_ids`: that query timed out.

**Licence.** The code is MIT. Neither the repo, the usage guide nor STRIDE.md states a data licence or terms. The underlying data is the Ministry of Transport's. Before going public, and before any embed, ask Hasadna (Slack `#open-bus`), and credit "הסדנא לידע ציבורי, Open Bus; משרד התחבורה".

**Why not the ministry directly.** MOT SIRI needs a username plus a whitelisted static IP, review "can take very long time" (curlbus README), and the xhostd egress IP is probably not fixed. MOT publishes no GTFS-Realtime feed. Static GTFS (`gtfs.mot.gov.il/gtfsfiles/`, 146 MB, daily) is public and gives stops, line shapes and route colours.

**How it would look.**
- A layer "תחבורה ציבורית עכשיו" with small arrow icons turned to the bearing: trains in a distinct colour, light rail in red, buses grey.
- Positions are interpolated between minutes so they glide instead of jumping.
- Line numbers show from z13.
- In explore, a click shows the line, operator, speed, the time of the last position and the next stops from static GTFS.
- In 3D, trains crossing the Jerusalem hills or the Haifa bay would look striking.
- A filter for trains only, light rail or buses.

**Server.** `/api/transit/now` fetches one window a minute, keeps the last two snapshots, and serves a compact array to everyone (ETag, 30 s cache). That is a single request a minute to Hasadna whatever our traffic.

**Effort.** M. Static GTFS for stop names and line shapes adds another M if wanted. Stride also keeps history, so a later step could replay a past moment ("the morning rush of 10 Dec").

## 2. EUMETSAT: lightning, satellite clouds, dust

**What it shows.**
- `mtg_fd:li_afa`: the MTG Lightning Imager accumulated flash area, every 5 minutes. The latest frame was 15 minutes old when checked.
- `mtg_fd:rgb_geocolour` and `mtg_fd:rgb_truecolour`: Meteosat-12 FCI, every 10 minutes.
- `msg_fes:rgb_dust`, airmass, convection and fog RGBs: dust storms over the Negev show very clearly.
- `mtg_fd:frp`: fire radiative power.

**Source.** `https://view.eumetsat.int/geoserver/ows`, WMS 1.3.0 with a `time` dimension. CORS \* (checked). No key. The capabilities list `Fees` and `AccessConstraints` as none.

**Licence.** The EUMETSAT Data Policy (amended Nov 2025), Article 5, says Core Data and Products are free and unrestricted under CC BY 4.0. Derived products of SEVIRI, FCI and LI, and image products, appear to be Core. Only Level 1 data younger than 1 hour may be charged for. The table came out of the PDF jumbled, so confirm it once before shipping. Credit "© EUMETSAT".

**How it would look.**
- Satellite: a semi-transparent cloud layer over the 3D terrain, under the hillshade like `sat`, with a short loop of the last 2 hours (reuse the time-lapse player).
- Lightning: coloured cells, plus a "ברקים בשעה האחרונה" legend.
- This replaces RainViewer and Blitzortung, which are both closed to us (see the end).

**Effort.** S. It is a WMS raster plugin, or a few entries in `satlayers.js` with a time parameter and a frame list from GetCapabilities. A plugin cannot loop frames; the satlayers route can.

## 3. IMS rain radar

**Built** (2026-12-12): layer "מכ"ם גשם", see `CLAUDE.md` (IMS rain radar) for the bounds and how it works.

**What it shows.** The real Israeli radar every 5 minutes: 23 frames, as 940x940 paletted PNGs with a mm/h scale.

**Source.**
- `https://ims.gov.il/he/radar_satellite/1` is JSON listing the frames, the colour bar and a satellite list.
- Images are at `/sites/default/files/ims_data/map_images/IMSRadar4GIS/IMSRadar4GIS_<yyyymmddHHMM>_0.png`.
- No CORS, so it needs the proxy.
- The geographic bounds are not in the JSON. They live in IMS's own map code and still need to be read before anything can be drawn.

**Licence.** No IMS terms page was found (`/he/termsOfUse` is 404). This is the same standing as our current `imslasthour.xml` use: fine on the main site with credit, not in embeds.

**How it would look.** A MapLibre `image` source draped on the terrain, with a play bar for the last 2 hours (the time-lapse UI again). The colour bar goes in the legend. In explore, a click reads mm/h from the palette.

**Effort.** M: the proxy and frame cache, the bounds, and the player.

## 4. NASA FIRMS active fires

**What it shows.** Thermal anomalies from VIIRS (SNPP, NOAA-20, NOAA-21) and MODIS. NRT arrives within about 3 hours, RT within 60 minutes. That means wildfires, field burning, and also flares and hot industry.

**Source.** `https://firms.modaps.eosdis.nasa.gov/api/area/csv/<MAP_KEY>/<SOURCE>/<w,s,e,n>/<days>`.
- A free MAP_KEY is required (`DEMO_KEY` is refused). Guy has to register for it.
- 5,000 transactions per 10 minutes.
- A WMS also exists.

**Licence.** NASA open data with credit. Embeddable.

**How it would look.** Dots coloured by age (last 6 h, 24 h, 3 days) and sized by FRP, with a click card showing the satellite, the time and the confidence. In 3D a fire on the Carmel or in the Jerusalem hills is easy to read against the relief. EUMETSAT `frp` (#2) can be an every-10-minutes companion.

**Server.** `/api/fires` fetches the Israel box every 15 minutes and serves GeoJSON. The key stays on the server.

**Effort.** S-M.

## 5. Copernicus Marine: sea surface temperature and waves

**What it shows.** Mediterranean analysis and forecast at 4.2 km, hourly:
- `thetao`, temperature;
- `VHM0`, significant wave height;
- currents are available too.

**Source.** `https://wmts.marine.copernicus.eu/teroWmts`. CORS \*, no login (a GetTile was checked).

Layer ids carry a version suffix (it changed from 202511 to 202611). The server should read GetCapabilities now and then, but it is 85 MB, so cache only the layer names.

**Licence.** Free and royalty-free "for any purpose". Credit "E.U. Copernicus Marine Service Information" plus the product DOI. Embeddable.

**How it would look.** A colour field on the sea only: our v3 tiles already mark water. There is a time slider for the 10-day forecast, and the explore click shows the temperature and wave height off the coast. It fits the "hydro" and "geo" profiles.

**What it does not cover.** The real buoys (IOLR ISRAMAR: Hadera, Haifa, Ashkelon, with hourly JSON) are "all rights reserved" without written permission. See "Ask first".

**Effort.** S: a raster plugin or a `satlayers` entry, plus the server lookup of the current layer id.

## 6. Earthquakes: GSI and EMSC

**GSI (the Israel Seismic Network).**
- An FDSN event service exists at `https://seis.gsi.gov.il/fdsnws/event/1/query?...`, version 1.3.0, answering QuakeML. `format=text` timed out.
- It includes explosions, so filter by `eventtype`.
- CORS is limited to its own origin, so it needs the proxy.
- `eq.gsi.gov.il` also has CSV lists of the latest 30 events and of felt events.
- Licence unverified, so main site only until asked.

**EMSC SeismicPortal.**
- FDSN at `https://www.seismicportal.eu/fdsnws/event/1/query?format=json` returns GeoJSON. CORS \* (checked).
- A websocket at `wss://www.seismicportal.eu/standing_order/websocket` pushes new events.
- CC BY 4.0, so embeddable.

**How it would look.** Extend the `usgs-quakes` look:
- the last 7 days highlighted with a pulse on events under an hour old;
- small local events (M1 to M3), which USGS misses, from GSI;
- a felt flag;
- a notice when a felt quake happens while the map is open.

**Effort.** S for an EMSC plugin. S-M for the GSI proxy (QuakeML to GeoJSON).

## 7. Tel Aviv municipal live layers

**Source.** `https://gisn.tel-aviv.gov.il/arcgis/rest/services/IView2/MapServer/<id>/query?...&f=json`.
- CORS echoes the origin.
- The answer carries `cache-control: max-age=3600`, so add a cache-busting parameter or proxy it.

**Layers checked.**

| Layer | What it holds |
|---|---|
| 970 | Ahuzot Hof car parks: 94 lots, `status_chenyon` פנוי / מעט / מלא / סגור, timestamp minutes old, capacity and tariffs |
| 835 | Metrofun (ex Tel-O-Fun) stations: 1,012 stations with free bikes, free e-bikes and free docks, minutes old |
| 852, 853 | Road works, daily |
| 892 | "עומסי תנועה ווייז": the city's Waze for Cities feed. Do not use it; it is Waze data under partner terms |

**Licence.** No terms were found for gisn. Check the Tel Aviv open-data licence, or ask the municipality's GIS department.

**How it would look.** Car parks as P icons coloured green, orange or red by status. Bike stations as small donuts of bikes against free docks. All in a group "תל אביב עכשיו". It is our `moag.js` ArcGIS cell reader again, or simply a GeoJSON plugin per layer since the counts are small.

**Effort.** S. No other city publishes live parking that we found.

## 8. Shared scooters and bikes (GBFS)

MobilityData's `systems.csv` lists four Israeli systems:

| System | Feed | Vehicles | CORS |
|---|---|---|---|
| Bird Israel | `https://mds.bird.co/gbfs/v2/public/israel/gbfs.json` | 3,253 | Ok |
| Bird Tel Aviv | `https://mds.bird.co/gbfs/v2/public/tel-aviv/gbfs.json` | 1,666 | None |
| Dott Tel Aviv | `https://gbfs.api.ridedott.com/public/v2/tel-aviv/gbfs.json` | 2,510 | \* |
| Lime Tel Aviv | `https://data.lime.bike/api/partners/v2/gbfs/tel_aviv/gbfs.json` | 5,184 | None |

**Licence.**
- Lime is out: its terms allow display only where local law requires it, or for internal non-commercial use.
- Bird's `license_url` points at a 2018 PDF that is now 404.
- Dott states nothing.

Both Bird and Dott publish GBFS precisely so that apps can show the vehicles, but write to them before going public.

**How it would look.** A heat map at low zoom and single vehicle dots (by operator, battery level) from z15. Mostly a curiosity on a topographic map; useful together with the ride profile.

**Effort.** S, via a proxy that merges the feeds.

## 9. Animated wind

**Source.** Open-Meteo forecast API: CORS \*, no key, CC BY 4.0 data. The limits are 10,000 calls a day and 600 a minute per IP. The free tier is for non-commercial sites with no ads or subscriptions, which we are. One call takes many coordinates.

**Server.** Hourly, fetch a grid (about 0.1° over Israel, roughly 50x80 points), encode u/v into one small PNG, and serve it to everyone. That is about 24 to 100 calls a day. GFS from NOAA NOMADS (public domain) is the fallback, but at 0.25° and as GRIB2.

**How it would look.** Flowing particles over the terrain, windy.com style but over our 3D relief, so wind funnelling down the Arava and the sea breeze climbing the Carmel can be seen. Speed colour, and a forecast slider for the next 48 hours.

**Embeds.** Grey: Open-Meteo's free tier is non-commercial, so its data inside an embed on a commercial site is not clearly covered.

**Effort.** L (the WebGL particle layer).

## 10. Kinneret and Dead Sea levels

**Source.** `https://data.gov.il/api/3/action/datastore_search?resource_id=2de7b543-e13d-4e7e-b4c8-56071bc4d3c8&sort=Survey_Date desc`. CORS \*. Daily, from the Water Authority. The latest value was -213.65 m on 2026-12-10. A twin dataset exists for the Dead Sea. Open government licence, so embeddable.

**How it would look.**
- A label on each lake with today's level and the change in a month.
- A click card with a chart since 1966 and the red lines.
- With our DEM, a "what if" water plane at a chosen level, drawn on the 3D terrain. This is the striking part, and it reuses the flood-fill we would need anyway.

**Effort.** S for the label and card, M for the water plane.

## 11. IMS warnings and forecasts

**Source.**
- `/sites/default/files/ims_data/rss/alert/rssAlert_general_country_he.xml`: warnings by region as text, ttl 15 min (a dust warning was live today).
- `isr_cities.xml`: city forecasts.
- `isr_sea.xml`: sea state forecast.

No CORS, so they need the proxy. Licence as #3.

**How it would look.** Warning regions shaded with the warning text in a notice. A small forecast line in the explore point card for the nearest city.

**Effort.** S-M. The regions need a polygon file we would draw ourselves.

## 12. Congestion from bus speeds (our own derived traffic layer)

No open live traffic feed exists for Israel (see below). But #1 gives about 11,000 bus positions a minute with speed. Matching consecutive positions to road segments, and comparing the current speed with the usual speed for that hour (learned over a few weeks), gives an honest "slower than usual" colour on every road that buses use. That covers most urban arteries and intercity highways. It would be our own derived data, credited to Open Bus and MOT, and free of Waze or TomTom terms.

**Effort.** L. It needs a stored speed baseline per segment (a few weeks of Stride history, which Stride itself keeps) and map matching against our snapline roads. It is a project of its own, but the only open route to the "traffic load" layer Guy asked about.

---

## Ask first (good data, closed terms)

- **IOLR ISRAMAR buoys** (Hadera, Haifa, Ashkelon, Dor, Dead Sea). Live hourly JSON, for example `isramar.ocean.org.il/isramar2009/station/data/Hadera_Hs_Per.json`. The terms say no use without written permission. A short letter could open real wave heights along the coast.
- **Blitzortung.** Allows non-commercial, freely accessible projects under CC BY-SA 4.0, but only from a separate server, only for a project "different from existing projects", and raw data only for participants. LightningMaps forbids iframing. EUMETSAT LI (#2) makes this unnecessary.
- **WAQI / aqicn.** Carries the Environment Ministry's air stations. Non-profits must email first; no caching or redistribution; no embeds.
- **Environment Ministry air monitoring.** The old Envista API at `api.svivaaqm.net` answers 410 Gone, `air.sviva.gov.il` timed out, and data.gov.il has only the station list. Air quality really needs a request to the ministry, possibly together with OVER.
- **Noga (the grid operator).** Has an API portal (`apim-portal.noga-iso.co.il`, key by subscription). Whether it has solar or demand by region is unverified.
- **Home Front Command alerts** (`oref.org.il/.../Alerts.json`). Note only. It is undocumented, said to be geo-blocked outside Israel (so an xhostd proxy abroad may be refused), and life-safety liability makes a map layer a bad idea. Not recommended.

## Closed or not worth it

- **Road traffic.**
  - Waze for Cities is for government agencies and road operators, and partners agree not to republish.
  - Netivei Israel and Ayalon have no open feed.
  - data.gov.il has static counts only.
  - TomTom Traffic tiles: 200k free requests a month, key visible in the browser. A busy public site would exceed that, and use over a non-TomTom basemap was not verified.
  - HERE: 30k a month.
  - Mapbox traffic: tied to Mapbox services.
  - #12 is the open alternative.
- **Israel Railways' own API.** Unofficial, and needs the subscription key their website uses; no terms. Trains come through #1 instead.
- **MOT SIRI direct.** Needs a static IP whitelist (see #1).
- **aisstream.io (ship AIS).** Its docs say it shuts down on 2026-12-31; new keys are disabled and browser connections are not allowed. No other free AIS feed is known.
- **RainViewer.** Since 2026-01-01: zoom 7 at most, one colour scheme, nowcast and satellite dropped, and "personal and educational use only". IMS radar (#3) is better.
- **NASA GIBS for live clouds.** No Meteosat layer, and IMERG rain was about 6 hours behind. EUMETSAT (#2) covers it.
- **sensor.community.** Only 7 sensors at 4 places in Israel.
- **OpenAQ.** Key needed; Israeli coverage not checked without a key.
- **EV chargers.** Open Charge Map (key, CC BY 4.0) and data.gov.il / GovMap layer 405 give locations only. No Israeli operator publishes live availability. Not live, so out of scope here; a static layer is possible.
- **Water Authority stream gauges.** About 100 real-time stations, but no public feed was found.
- **Beaches, flags, jellyfish, noise.** Only static datasets, news items or PDF reports.

## Cross-cutting notes

- **Load protection.** Every live source goes through one server fetch shared by all visitors, at the source's own update rate, with the overlayers.js style back-off on 429/5xx. Hasadna, IMS and GSI are public services run on small budgets.
- **Time.** Live layers need a "last updated" time in the panel and on the chip, and a grey state when the data is stale (for example over 10 minutes for buses, over 30 minutes for lightning).
- **Link state.** Each layer can join the `l` layers or the `sat` key. Time-looped layers might store `t` (minutes back) so a shared link shows the same moment while the frames still exist.
- **Privacy.** None of these sources involve the visitor's data. Any server proxy logs nothing beyond what xhostd already logs. The about page needs a credits line per source, and a privacy line only if a request ever carries the visitor's position.
- **Embed whitelist.** Candidates for `embedrules.js`: EUMETSAT, Copernicus Marine, FIRMS, EMSC, the Kinneret level, and Open Bus once Hasadna agrees.
