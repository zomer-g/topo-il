# topo-il

3D topographic map of Israel. Owner: Guy Zomer. Talk to him in Hebrew; any Hebrew UI text must be RTL. Never use the em dash character in any text.

## Hosting
- xhostd project `topo-il` (template `app`, Python/FastAPI), prod at https://topo-il-zomerg.xhostd.app
- The xhostd git repo (https://git.xhostd.com/zomerg/topo-il.git) is what deploys. A push or commit deploys nothing: call `deploy(project="topo-il", environment="prod")` afterwards. Deploying to prod needs Guy's approval.
- Tiles live in the environment's object storage under `tiles/<DEM_NAME>` (Terrarium WebP, z5-13, 512 px). `israel-dem.pmtiles` (521 MB) is the original; `israel-dem-v2.pmtiles` (smears fixed, 0.25 m steps, ~194 MB) replaces it once uploaded and the `DEM_NAME` variable points at it. `israel-dem-v3.pmtiles` (`pipeline/07_nodata.py`, built from the original) adds a per-pixel no-data mark: blue byte 1 over sea, lakes and outside the survey, where water lies flat at shore level. v2 has invented heights over water (the sea off Ashdod is 44 m at z10). `analysis.worker.js` reads blue 1 as NaN, which is only safe with the 0.25 m files (v2, v3), not the original. The browser gets plain `/dem/{ver}/{z}/{x}/{y}.webp` tiles cached for a year; `/tiles/{name}` (raw Range) is kept only for old clients. The storage gateway omits ContentLength on HEAD (see `object_size`).
- The DEM for download (about page) is `downloads/israel-dem-10m-itm.tif` in storage, served at `/download/{name}` (Range, attachment). `pipeline/08_geotiff.py` builds it from the v3 tiles on the 10 m ITM grid of `dem_raw_10m.tif` (Float32, NaN no-data, deflate, overviews 1/4, 1/16, 1/64). Rebuild and re-upload it when the tiles change.
- The routing graph lives at `routing/bike-graph.npz` (~179 MB, roughly 700 MB in RAM). The server downloads it to /tmp at startup and loads it in a background thread, so tiles are served before routing is ready.
- Uploads go through `/upload/*` (`python pipeline/upload_tiles.py <file>`; .pmtiles land in tiles/, .npz in routing/, .tif in downloads/) and are accepted only for name:sha256 pairs listed in the `UPLOAD_ALLOW` variable. Update that variable (and redeploy) before uploading a new data file.
- Local run: `.claude/launch.json` (TILES_DIR, DEM_NAME, BIKE_GRAPH_PATH point at files in Downloads), venv in `.venv`.

## Share link / view state (`static/js/state.js`)
- The URL always holds the whole view, kept live with `history.replaceState` (so a reload restores it too). The share button in `#tools` copies it (toast "הקישור הועתק"), or opens `navigator.share` on touch phones.
- Camera: MapLibre's own `#map=` hash. Everything else is in the query: `?m=ride&b=sat&l=chd&x=2&t=0&cam=1&ride=a:31.7683,35.2137;b:31.73,35.15;u:1;r:2`. Top-level keys are main.js's (m mode, b base, l layers c/h/d/k or "-", x exaggeration, t=0 for 3D off, cam=1); only non-defaults are written.
- A module plugs in with `state.register(key, module, { mode })` in main.js. Map modes (`mode: true`) are saved only while active; other modules always. The module exports:
  - `getState()`: a small plain object, or null for nothing to save. Values: numbers, booleans, short strings, points `{lng, lat}` (written as `lat,lng` at 5 decimals) or arrays of points. null/empty values are dropped, so skip defaults.
  - `setState(obj, ctx)`: called once on load, after the map and all modules are ready and after `setMode` (so the mode is already active). Values come back as numbers (booleans as 1/0), strings, points or point arrays (one point comes back as a point: use `list()` from state.js). Re-run what is needed (recompute, re-plan). `ctx.camera` is true when the link had a `#map=` camera, so do not move the camera then.
- The URL is refreshed on clicks, inputs, map moveend and idle. After an async change that none of those cover, call `state.touch()`.
- Modes that compute over "the area in view" store that area itself, since another screen shows a different area: drainage `r` (SW, NE corners) or `pg` (polygon), plus `c` (catchment point) and `ly` (hidden layers); dominance `r` while "auto" is off. Without a `#map=` camera the map fits to that area.
- Flight (`flight`): `h`, `v`, `tilt` are the path's values; points with their own values go in `o` as `<index>h300t30v80` joined by `_` (0-based index). `flight.js` blends them between points with a smoothstep.
- Old flight links (`?fly=lat,lng;...&h=&v=&look=&at=&tilt=&loop=`) are converted in `state.js`.
- Flight route files (`static/js/flightfiles.js`): "פתיחת קובץ" in the flight panel (and drops while in flight mode) loads a file as the flight path, thinned to 50 points, not into the route-files list. Heights above sea level go through `flight.fitHeights` (per-point `h` tuned so the smoothed camera passes the file's altitude). KML `relativeToGround` heights are followed as they are: up to 160 points thinned in 3D, per-point `h`, and the flight key `f=1`, which makes `computeAlt` use ground + h with a straight blend and no smoothing (instead of the running max of the ground). Google Earth tours become per-point h/tilt/v plus one look mode. "הורדת KML" / "הורדת GPX" write the camera path (KML also a `gx:Tour`) and the flight's `getState()` as JSON (KML `ExtendedData` `topo-il-flight`, GPX `<topoil:flight>` extension), so re-opening gives the exact flight.
- Imported route files (`static/js/tracks.js`, key `trk`) put only a thinned copy in the link: the first 4 tracks within ~50 points (`l0..l3`, names `n0..`), and up to 8 waypoints (`w`, names in `wn` joined by `|`). `state.addShareNote()` adds that remark to the "הקישור הועתק" notice.

## UI helpers
- Every slider whose value shows in an `<output id="<slider id>-v">` gets exact typing from `static/js/numedit.js` (click the value). Plain sliders take the number as their value (step lifted until the next drag); log-scale or ladder sliders register `define(id, {set, get, parse, unit})` or `ladder(id, list, unit)` in their own module.
- Base maps: terrain, sat, satc (clean imagery: every vector layer hidden), streets, osm. `buildings.js` adds an invisible `x-bld-src` layer so building tiles still load under satc/osm.
- Imagery (`static/js/imagery.js`, protocol `esri-img://`): Esri tiles are asked with `blankTile=false`; where a level has no photo (a 404 without CORS, seen as a failed fetch) the tile is cut from the level above, up to 3 levels, instead of Esri's grey "Map data not yet available" tile.
- Mouse style (`static/js/mousemode.js`, layers panel "סיבוב והטיה בעכבר", localStorage `mouse-style`, not in the link): "pointer" turns off MapLibre's dragRotate and makes a right drag (or Ctrl + left drag) orbit around the ground point under the pointer, setting the transform directly so moveend fires once.
- Light and shadow borrows the buildings (`buildings.borrow(cb)`) for building shadows: drawn on one canvas overlay `x-sun-bld`, on flat ground at the building base. Link key `b=0` when off.

## Real-estate mode (`static/js/realestate.js`, key `realestate`)
- Areas coloured by the median normalised price per sqm of home deals (Tax Authority register). Data comes straight from OVER in the browser: `GET https://www.over.org.il/api/deals/price-map/{level}/{z}/{x}/{y}.geojson?kind=apt|house|res&years=1..5`. That endpoint lives in the OVER repo (`app/api/price_map.py`, `app/services/price_map_index.py`, branch `claude/price-map` until merged and deployed there). It answers each level at one tile zoom only: hood and stat z12, gush z13, parcel z15. An area crossing tiles comes back whole in each, so the client merges by `properties.id`.
- Feature properties: `id`, `name`, `n` (deals in the period), `med` (median ₪/sqm), `n0` (deals in the period before), `chg` (% change, only when both periods have 5+ deals). Grey below 3 deals.
- For local testing without OVER: `localStorage.setItem("re-api", "<base url>")` points the client at another server.
- Link state: `l` level (default hood), `k` kind (default apt), `y` years (default 3), `v` metric p/c/n (default p), `s` selected area id.

## Buildings mode (`static/js/buildings.js`, key `buildings`, prototype)
- Roof height above sea level = DEM ground (lowest point under the footprint, via the worker's `elevations`) + floors x 3 m + 1.5 m. Footprints are the base map's OSM buildings (`querySourceFeatures("openmaptiles", building)`); no floors: OSM `render_height`, drawn grey.
- Floors per parcel from OVER: `GET /api/buildings/floors/15/{x}/{y}.geojson` (properties `id` gush-parcel, `f`, `y0`, `y1`, `d`; OVER PR #85, not deployed yet). While it answers 404 the client falls back to `static/data/floors-haifa.txt` (central Haifa sample, force-added past the `data/` ignore) plus `/api/tables/append_shape_ff3176b1/features?bbox=` (slow). A click reads `/api/nadlan/parcel/{g}/{h}` (floors, years, dwellings, address) anywhere.
- Findings and open questions: `docs/building-heights.md`. `localStorage.setItem("bld-api", "<base url>")` points it at another OVER.

## Data (not in git)
- Source: MAPI contour lines from over.org.il (dataset 45197489-1ecf-4698-846f-2cbe2c010889), field `height55` (text), 5 m interval, WGS84.
- Working files are in C:\Users\zomer\Downloads: contours.parquet, contours_itm.gpkg (EPSG:2039), dem_raw_10m.tif, dem_raw_gushdan_5m.tif, dem_gushdan_5m.tif, israel-dem*.pmtiles, bike-graph.npz, osm\ (Geofabrik roads shapefile).
- Processed outputs (dem_israel_10m_tin.tif 573 MB, dem_gushdan_5m_tin.tif) were built in a cloud session; rerun `pipeline/` to rebuild them.
- This Windows machine blocks some native Python DLLs (pyosmium failed with an Application Control error); numpy, scipy, Pillow and pyshp work.

## Next steps
1. Gush Dan 5 m DEM is not in the tiles yet (the PMTiles were built from the 10 m TIN only); routing elevations come from the same tiles.
2. DSM with OSM building heights, for viewshed in cities.
3. Routing: via points, and a bike type option (road / MTB) that changes the class factors in `pipeline/10_bike_graph.py`.
4. Zoom jump (fixed): MapLibre's `centerClampedToGround` re-read the ground height under the centre every frame and recomputed zoom after gestures. It is off now, and `settleCenter` in `static/js/main.js` slides the centre to the ground once a move ends, keeping the camera fixed.
