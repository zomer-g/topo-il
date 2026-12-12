# Recipes

## Getting a URL

**Test CORS first.** `curl -sI -H "Origin: https://omap.org.il" "<url>" | grep -i access-control`
(some servers answer only GET: use `curl -s -D - -o /dev/null ...`). No
`Access-Control-Allow-Origin` means a browser cannot read it.

### ArcGIS REST (FeatureServer / MapServer layer)
Many ministries and municipalities (ArcGIS Online `services*.arcgis.com`, GovMap-like portals).
- GeoJSON straight from a layer:
  `https://<host>/arcgis/rest/services/<name>/FeatureServer/<n>/query?where=1%3D1&outFields=*&outSR=4326&f=geojson`
  Check `maxRecordCount` on the layer page (`.../FeatureServer/<n>?f=json`): one request returns
  at most that many features. If the layer is bigger, narrow `outFields` and `where`, or
  download all pages once into a file (`resultOffset`, `resultRecordCount`) and keep it in
  `plugins/data/` (up to 3 MB) or host it elsewhere.
- As pictures (MapServer with export): raster with
  `https://<host>/arcgis/rest/services/<name>/MapServer/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&f=image&layers=show:<n>`
- Field names, aliases and coded-value domains are on the layer page: use them for the card
  labels and `values`.

### WMS
raster with
`https://<host>/wms?service=WMS&request=GetMap&version=1.1.1&layers=<layer>&styles=&format=image/png&transparent=true&srs=EPSG:3857&bbox={bbox-epsg-3857}&width=256&height=256`
Get the layer names from `?service=WMS&request=GetCapabilities`.

### XYZ / WMTS tiles
raster with the `{z}/{x}/{y}` template. For WMTS GoogleMapsCompatible the order is often
`{z}/{y}/{x}` (see `examples/nasa-night-lights.json`). Set `maxzoom` to the deepest level the
server has, so the map over-zooms instead of asking for missing tiles.

### data.gov.il / CKAN
A dataset resource that is GeoJSON can be used by its download URL if it sends CORS headers
(check). Shapefile or CSV resources must be converted to GeoJSON first (below). Licence value:
`data.gov.il`, `license_url` https://data.gov.il/terms (or what the dataset page says).

### OpenStreetMap
Never query Overpass from a public plugin (it is not built for that load). Export once with
Overpass (`[out:json]` ... `out center tags;`), convert to GeoJSON with only the tags you need,
save in `plugins/data/<name>.geojson`. Licence `ODbL-1.0`, `license_url`
https://www.openstreetmap.org/copyright, credit "© תורמי OpenStreetMap". Card link template
`https://www.openstreetmap.org/{osm}` with an `osm` property like `node/123`.

### A file the user has
- CSV / Excel with coordinates: read with pandas, build Point features, keep only useful
  columns, round coordinates to 6 decimals.
- Coordinates in ITM (EPSG:2039, numbers like 200000 / 600000): reproject to EPSG:4326 with
  pyproj (`Transformer.from_crs(2039, 4326, always_xy=True)`).
- Shapefile / GeoPackage / KML: geopandas `read_file(...).to_crs(4326).to_file(out, driver="GeoJSON")`.
- Make it small: drop empty and internal columns, simplify geometry
  (`gdf.geometry.simplify(0.00002)`, about 2 m), round coordinates. Over 3 MB, host it on the
  user's own site (with CORS) or serve vector tiles.
- Property names used in the card must be English letters, digits and `_ : . -`: rename
  Hebrew or spaced column names (the Hebrew goes in the card `label`).

## Styling patterns

Colour by category:
```json
"circle-color": ["match", ["get", "kind"], "spring", "#1f78c8", "well", "#6a3d9a", "#888888"]
```
Colour by number (bins):
```json
"fill-color": ["step", ["get", "pop"], "#fee5d9", 1000, "#fcae91", 10000, "#fb6a4a", 100000, "#cb181d"]
```
Size grows with zoom:
```json
"circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 2, 14, 7]
```
Polygons: a `fill` with `fill-opacity` 0.3 to 0.5 plus a `line` for the outline reads well
over the terrain. Lines: `line-width` by zoom, `"line-cap": "round"`, `"line-join": "round"` in layout.
Labels (symbol, from zoom 12 or so):
```json
{"type": "symbol", "minzoom": 12, "layout": {"text-field": ["get", "name"], "text-size": 12, "text-offset": [0, 1.1], "text-anchor": "top"},
 "paint": {"text-color": "#1b3a57", "text-halo-color": "#ffffff", "text-halo-width": 1.5}}
```
Keep legend colours identical to the paint colours (hex), one row per class.

## Quick checks before handing over
- `python scripts/check_plugin.py <id>.json` says `ok`.
- Every property used in `get`, `card.title`, `card.fields`, `card.link` exists in a sample feature.
- The URL answers with CORS, quickly, and the data is in WGS84.
- The licence is stated on the source's page; the credit names the publisher.
