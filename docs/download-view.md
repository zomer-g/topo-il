# Download of what the map shows: limits, rights, measurements

Guy, 2026-12-30: instead of whole layers, download the layers on the map, only for the area on the screen; 2D only, so that the area is a rectangle; a limit against load.

## Limits (`static/js/viewrules.js`)

| Layer | Limit | Measured (local server, one computer, 2026-12-30) |
|---|---|---|
| Everything | 1,000 km² | |
| Contours, 5 and 10 m | 120 km² | 25 km² at 5 m: 0.34 s, 4.0 MB. 100 km² at 10 m: 1.1 s, 7.8 MB; steep desert 1.7 s, 10.7 MB |
| Contours, 20 m | 500 km² | 400 km²: 1.9 s, 8.9 MB |
| Building models | 30 km² and 700 models | 664 models in 27 km² of Jerusalem: 3.2 s, 22 MB, page memory 92 MB; up to 35 requests of 20 models |
| OSM buildings | 25 km², zoom 14 | 13 km² of Tel Aviv: 0.6 s, 10,339 buildings, 2.8 MB |
| Marked trails | 200 km² | z14 tiles, 4 at a time |
| Bike paths | 100 km², zoom 11 | 98 km²: 0.4 s, 165 KB |
| OVER layers | 1,000 km², 5,000 features in one request | 0.3 to 2.1 s, up to 482 KB on the wire. OVER allows 30 such requests a minute; we make one per layer. More than 5,000 (dense land use reaches it at 5 x 4 km): no file, "zoom in" |
| OVER layers that exist only as tiles (`parcelref_*`) | 40 km², 24 tiles | 0.3 s a tile; 1,771 parcels in 5.7 km²: under 2.6 s |
| Home prices | neighbourhoods and statistical areas 1,000 km², blocks 300, parcels 20 | the map's own tiles: 11,768 parcels in 11 km² of Tel Aviv, 0.2 s once read, 4.9 MB; one parcel tile from OVER up to 2.8 s |
| Building heights | 12 km², zoom 15 | 11 km² of Tel Aviv: 1.2 s with the floors read, 8,165 buildings, 3.7 MB; 2.9 km² not read before: 5 s |
| Ministry of Agriculture, plots | 60 km² | 60 km²: 5.2 s; 500 km²: 12.7 s and cut off at 2,000 |
| Ministry of Agriculture, the rest | 500 km², 3 pages | 1.5 to 6.2 s |

19 layers at once over Jerusalem (8.7 km²): 4.2 s, 900 KB zip. Highest page memory seen: 238 MB (contours).

Layers the browser already holds whole (plugins, airspace, welfare, police, air quality, weather, own files) cost no request.

## In

Contours, building models (whole, with source and remark of each), marked trails, bike paths and OSM buildings (ODbL, said in the file), Ministry of Agriculture, airspace rows except NOTAM (with the "not for navigation" note), welfare frames, police cases, air quality, weather from the official stations, plugins under gov.il / ODbL / public domain / CC0 / CC BY, OVER layers of public bodies, the viewer's own files (in the browser).

## Out, for good

Relief, photos, satellite, radar (pictures); KKL (no licence); Antiquities Authority survey (rights kept); Netatmo; live aircraft; NOTAM (goes stale); October 7 database (approved for showing only); private, test and from-address plugins; photos on roofs and walls; anything behind sign-in.

## Guy's decisions, 2026-12-31

In: municipal layers of Jerusalem and layers whose licence is unknown; GovMap layers with no owner named; Golan canals and reservoirs; home prices and deals; building heights; cellular coverage. Where no clear licence was published the file says so (`UNSTATED`).

Out: everything that comes from TAG-IT (a commercial database), and the 11 OVER layers of bodies that are not public (Society for the Protection of Nature, Tamir, GuideStar, Transparency International, Deshe, the Hebrew University). A new plugin under `permission` stays out until he says otherwise.

## Not exact

- Contours are redrawn from the 10 m height model at the interval the map shows, so they are not the Survey's own lines.
- Building heights are an estimate from the number of floors, by the rule of the map's own layer; 1,946 of 8,165 in central Tel Aviv have no known height, and the file leaves them empty.
- Layers read from tiles are rounded to about half a metre; parts of one feature are joined again.
