# Live public transport straight from the Ministry of Transport

Research only, 2026-12-12. Question: can topo-il take live buses, Israel Railways and light rail positions from the Ministry of Transport (MOT) directly, instead of from Hasadna's Open Bus Stride API (`docs/live-data-ideas.md`, item 1)?

## Short answer

Yes, and it is better data than Stride gives us, but only through a server with a **fixed outbound IP** that MOT whitelists. xhostd documents no fixed outbound IP, so the direct route means a small relay machine with a static IP (a few dollars a month) or asking xhostd for one. The application is a one-page form emailed to `ptsupport@mot.gov.il`; its terms only disclaim liability and do not restrict public display.

Recommendation: start the MOT application now (it costs nothing and approval is said to be slow), build the layer on Stride meanwhile behind a server proxy (`/api/transit/now`), and switch the server's source to MOT once a key and a whitelisted relay exist. The browser side does not change.

**Status: parked (Guy, 2026-12-12).** This is kept as a documented option for a future feature. Nothing is being done now: no application sent, no static IP arranged, no transit layer, and no pulling from Stride or any other source. If it is picked up again: choose the static IP (xhostd if it has one, else a small relay; Cloudflare's fixed egress IPs are an Enterprise-only add-on), then send the form. A filled draft of the form and the cover email sits in `docs/mot-application/` on Guy's machine only (never committed: it holds his ID number); the IP, phones and signature are still blank.

## 1. MOT SIRI real-time service

Sources read: the gov.il page "מידע בזמן אמת – ממשק למפתחים" (`https://www.gov.il/he/pages/real_time_information_siri`, updated 13.05.2025; it answers 403 to scripts, read through Chrome), its two attachments (the request form and `ICD_SM_28_32.pdf`, both downloadable with a browser User-Agent), the 2017 FAQ, and Hasadna's `open-bus-siri-requester` source.

**What MOT offers.** Only SIRI-SM (Stop Monitoring). There is no separate SIRI-VM service for developers. SM 2.8 has three "snapshot" filters that cover the whole country in one request (ICD sections 7.13 to 7.18):

| Request | What comes back | MOT regenerates it every | GTFS-RT analogue |
|---|---|---|---|
| `MonitoringRef=AllActiveTripsFilter&StopVisitDetailLevel=normal` | every vehicle on an active trip: trip, vehicle, position, bearing, operator; no predictions | 15 s | VehiclePositions |
| `MonitoringRef=AllActiveTripsFilter&StopVisitDetailLevel=calls` | the same plus predicted arrival at every remaining stop, plus velocity | 30 s | TripUpdates |
| `MonitoringRef=AllPlannedTripsFilter&StopVisitDetailLevel=calls` | trips not yet started, departing within 4 h | 60 s | TripUpdates (future) |

- Request format: SIRI-Lite, HTTP GET, `<base>/2.8/json?Key=<key>&MonitoringRef=AllActiveTripsFilter&StopVisitDetailLevel=normal`. Snapshots are JSON only. JSON was added in May 2025, and the old "3 trips per line" cap was removed then.
- The base address and key are sent by email after approval. Hasadna's code uses `https://moran.mot.gov.il/Channels/HTTPChannel/SmQuery/2.8/json` with a fallback `https://moran-t.mot.gov.il/...`. The old SOAP address in the 2017 FAQ (`siri.motrealtime.co.il:8081`) is version 2.7, which MOT has retired.
- **Rate limit:** a snapshot may be asked for at most once every 15 seconds (ICD 7.18.2). No daily cap is stated. Per-stop and per-line queries exist too, without a stated limit; we would not need them.
- **Coverage:** all operators "including Israel Railways", but the page says vehicle location is given "except for Israel Railways" and that the Jerusalem light rail is not included. The Tel Aviv Red Line (operator 22, תבל) is in. Stride showed about 57 trains a minute with positions on a weekday, so train positions do arrive in practice; treat train positions as best effort and confirm with MOT.
- **Access control:** a username (key) plus a whitelisted static IP. The form has a required field "מספר IP סטטי" and a tick box "I asked my provider for a static IP". Changing the IP later needs an email to support quoting the key (FAQ). From this machine both `moran.mot.gov.il` (34.165.60.250, Google Cloud Tel Aviv) and `moran-t` time out at TCP connect, so the filter is at the network level: nothing answers until the IP is on the list.
- **Hasadna does exactly this:** its requester polls `AllActiveTripsFilter&StopVisitDetailLevel=normal` once every 60 s through an SSH SOCKS tunnel to a proxy server "which is authorized to access MOT servers" (`OPEN_BUS_SSH_TUNNEL_SERVER_IP`).

**Terms of use** (the form's "תנאי שימוש", the whole of it): thanks for using the information; MOT is not liable for any damage or expense from using it or what is published from it; MOT tries to keep it accurate but is not responsible for errors, omissions or staleness. Nothing restricts public display, redistribution, embeds or commercial use, and no credit is demanded. The form asks for "מהות הדרישה (פירוט מטרת השימוש במידע)", so the purpose we state is on record: say plainly that it is shown on a free public map and in embeds on other sites.

**How long approval takes.** No official figure. The curlbus README says review "can take very long time"; nothing newer was found. Expect weeks, and a follow-up email or a call to the NPTA.

## 2. GTFS-Realtime

None found. `gtfs.mot.gov.il/gtfsfiles/` lists only static files (below); `/gtfsfiles/gtfs-rt` is 404; data.gov.il has no GTFS or SIRI dataset (the MOT organisation there has smart-card validations and service centres only); the MOT pages describe three layers: static GTFS, "special messages" and SIRI-SM. ICD 7.15.5 itself says the active-trips snapshot "resembles the 'vehicle positions' at the GTFS-Realtime, but at a different format", which is MOT's answer to the question. If we ever need GTFS-RT we would convert the snapshot ourselves.

## 3. Static GTFS

`https://gtfs.mot.gov.il/gtfsfiles/` (directory listing open to scripts; the site root is 403):

| File | Size | Updated |
|---|---|---|
| `israel-public-transportation.zip` | 146.5 MB (880 MB unpacked) | daily, 2026-12-11 19:33 |
| `Gtfs_10_days.zip` | 311 MB | the "future" GTFS, for testing only, "do not show to the public" |
| `TripIdToDate.zip` | 5.8 MB | daily; maps SIRI `DatedVehicleJourneyRef` to GTFS trips |
| `ClusterToLine.zip`, `Tariff.zip`, `RouteNetworksByDate_10_Days.zip`, zones, Rav-Kav charging | small | various |

**Licence.** The GTFS page's terms: by downloading you accept terms that MOT may change without notice; MOT is not liable for damage or errors. No restriction on use or redistribution and no named licence. Support: `gtfs-support@avivamcg.com`. The page says to keep using `israel-public-transportation.zip` for anything shown to the public until further notice.

**Contents (2026-12-11 file).** 36 agencies, 7,746 routes (6,636 bus, 1,075 rail `route_type 2`, 13 light rail `0`: Jerusalem כפיר 7, Tel Aviv תבל 6; 4 cable car, 14 demand-responsive), 35,397 stops. Only 1,390 routes carry `route_color`; rail and light rail carry none, so we would set our own colours (Red Line red, and so on).

**What we would use and how big it gets** (measured with a script over the real file: one most-used shape per route, Douglas-Peucker 10 m, 5 decimals, JSON, gzip 9):

| Derived file | Rows | gzipped |
|---|---|---|
| Route catalogue (id, agency, number, long name, type, colour) | 7,746 | 139 KB |
| Stops (code, name, lat, lon) | 35,397 | 576 KB |
| Rail + light rail line shapes | 96 shapes, 14,600 points | 59 KB |
| All route shapes | 6,642 shapes, 907,000 points | 4.3 MB |

So: rail and light rail lines can sit in one static file of about 60 KB that loads with the layer. Bus shapes and stops are too big to load whole: either cut them into vector tiles (PMTiles, as with the marked trails) or fetch the one line's shape on click from a small server endpoint. The route catalogue (139 KB) is only needed for the click card and can also be served per route. Rebuild nightly or weekly in `pipeline/`.

## 4. Hosting fit

- xhostd (checked with `get_project`, `list_exposed_ports` and the full docs at `docs.xhostd.com/llms-full.txt`): the docs never mention a static or dedicated outbound IP. The only IP feature is `allow_cidrs` on inbound raw-TCP port forwarding. topo-il has no exposed port. So MOT cannot whitelist our server as it stands.
- Options, cheapest effort first:
  1. **Ask xhostd** (`submit_platform_feedback`, Guy's call) whether a fixed egress IP exists or can be added. Free if yes; also the cleanest.
  2. **A tiny relay with a static IP**, which is what Hasadna does: a small VM (Hetzner, DigitalOcean, Oracle Cloud free tier, or a GCP `me-west1` e2-micro with a reserved IP, near MOT's own servers) that either runs an SSH SOCKS tunnel our server connects through, or simply polls MOT every 15 to 30 s and pushes the snapshot to our storage or answers our server. About 4 to 6 USD a month (Oracle free tier: zero), one more machine to patch and watch.
  3. **Ask MOT for an exception** (key without IP, or an IP range). Unlikely; the form makes the static IP mandatory.
  4. **Guy's own fixed IP** (home or office line with a static IP from the ISP). Works, but ties a public service to one internet line.
- Load: one request every 15 to 30 s from one machine, whatever our traffic. Our server keeps the last two snapshots and serves a compact array (ETag, short cache) to every visitor, as `/api/aircraft` does.

## 5. MOT direct against Hasadna Stride

| | MOT SIRI-SM direct | Hasadna Stride |
|---|---|---|
| Freshness | snapshot regenerated every 15 s; we may poll every 15 s | Hasadna polls MOT every 60 s, then its ETL; newest position 74 s old when checked today (Saturday 12:15, 1,476 positions in 6 min, no trains) and 1 to 2 min on a weekday earlier |
| Motion on the map | smooth (15 s steps) | jumps a minute at a time, needs dead reckoning |
| Extra data | stop predictions (calls mode), velocity, `DistanceFromStop` | position, bearing, velocity, plus history and GTFS matching (`siri_ride__gtfs_ride_id`) |
| Reliability | MOT's own service; we depend on our relay too | a volunteer service on a small budget; a public API anyone can load |
| Legal clarity | signed form, terms only disclaim liability; purpose on record | MIT code, no data licence or terms for the data |
| Access | key + whitelisted static IP; approval of unknown length | none; CORS \*, 15,000 items per request |
| Cost | relay VM 0 to 6 USD a month, or nothing if xhostd has a fixed IP | free |
| Effort | form, relay setup, a SIRI JSON parser (S to M) | already explored; M for the layer |
| Embeds | fine by the terms as written | ask Hasadna first |

Stride stays useful for history (a replay of a past morning) and as a fallback when our relay or MOT is down.

## Steps for Guy to apply

1. Decide where the requests will come from and get its static IPv4 first (the form needs it): ask xhostd, or set up the relay VM and reserve its IP.
2. Download the form "טופס בקשה לרישום לממשק SM" from `https://www.gov.il/he/pages/real_time_information_siri` (attachment `real_time_information_receipt_form.pdf`) and fill in: name in Hebrew, organisation name and number (Guy as a private person, or the organisation behind מפה לעם if there is one), email, phone, mobile, the static IP, tick the static IP line.
3. Purpose ("מהות הדרישה"), suggested text: "הצגת מיקומי כלי התחבורה הציבורית בזמן אמת על גבי מפה טופוגרפית ציבורית וחינמית של ישראל, 'מפה לעם' (https://omap.org.il), כולל בהטמעה באתרים אחרים. השרת שלנו ישאל את מסנן AllActiveTripsFilter לכל היותר פעם ב-15 שניות ויגיש עותק אחד לכל המשתמשים, כך שהעומס על שרתי המשרד קבוע ואינו תלוי במספר המבקרים. ללא שימוש מסחרי."
4. Sign (ID number and signature) and email it to `ptsupport@mot.gov.il`. In the email body ask three things: whether train positions are included in the snapshots, whether showing the data in embeds on other sites is fine, and how long approval usually takes.
5. On approval MOT emails the base address and the key. Keep the key as an xhostd secret (`MOT_SIRI_KEY`) or on the relay only, never in the browser or the repo.
6. If the IP ever changes, email `ptsupport@mot.gov.il` with the key and the new IP.

## Build outline once approved

- Relay or server polls `AllActiveTripsFilter&StopVisitDetailLevel=normal` every 15 s (30 s is plenty), with back-off on errors, and Stride as fallback.
- `/api/transit/now`: compact rows `[lng, lat, bearing, operator, line, vehicle, trip, time]`, ETag, `Cache-Control: max-age=10`.
- Static files from `pipeline/`: rail and light rail shapes (about 60 KB), route catalogue and stops per route on demand; bus shapes as PMTiles only if wanted.
- About page: credit "משרד התחבורה, הרשות הארצית לתחבורה ציבורית" and a sources line; no privacy change (nothing about the visitor is sent).
- `embedrules.js`: can allow the layer, since the MOT terms do not forbid it (confirm in the email first).
