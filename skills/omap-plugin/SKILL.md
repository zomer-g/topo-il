---
name: omap-plugin
description: Build a data plugin for מפה לעם (omap.org.il, the 3D topographic map of Israel): one JSON file that adds a layer of someone's data (GeoJSON, XYZ or WMS image tiles, or vector tiles) with styling, a legend, a click card, credit and licence. Use when someone wants to add, show or put their data, a layer, a dataset, a map service or a GIS layer on מפה לעם / omap / "המפה לעם", or asks to write, fix or check a plugin (תוסף) for it, public or personal (התוספים שלי).
---

# Building a plugin for מפה לעם

A plugin is **one JSON file, never code**. It tells the map where the data is, how to draw it,
what a click shows, and whose data it is. The map builds the rest: a toggle in the layers
panel under "תוספים", a legend, search, the share link, and (if the licence allows) embeds.

Two kinds:
- **Public plugin**: offered to everyone by a Pull Request to `plugins/<id>.json` in
  https://github.com/zomer-g/topo-il. Strict rules (licence, credit, https, no keys).
- **Personal plugin** ("התוספים שלי"): kept only in the user's own browser, never sent to the
  site. Relaxed rules: keys or tokens in the URL, `http://localhost`, sign-in cookies.

Talk to the user in their language (usually Hebrew). Every text the map shows (`name`,
`description`, `credit`, legend labels, card labels and values) is plain Hebrew text: no HTML,
and never the em dash character (the checker rejects it).

## Files in this skill

- `reference/format.md`: every field, limits, and what the checker enforces. Read it before writing.
- `reference/recipes.md`: how to get a usable URL from common sources (ArcGIS REST, WMS,
  data.gov.il, OSM / Overpass, a CSV or Excel sheet, a Shapefile), and styling patterns.
- `reference/README-he.md`: the site's own Hebrew guide (plugins/README.md), for quoting to the user.
- `examples/*.json`: the live plugins (GeoJSON in the repo, live GeoJSON API, raster tiles).
- `scripts/check_plugin.py`: the server's own checker (`plugin_rules.py` is a copy of it).
- `scripts/check_plugin.mjs`: the browser's checker, the only one that knows `--personal`.

## Workflow

1. **Understand the data.** Ask what it is, who publishes it, where it lives (a link to a
   dataset page, a map service, a file), and whether it is for everyone or just for them.
   If they only have a file (CSV, Excel, Shapefile, KML), the result is a GeoJSON file plus
   the manifest (see recipes).

2. **Pick the data type.**
   - Points, lines or areas up to a few MB: `geojson`. Public plugins may keep a file of up
     to 3 MB in `plugins/data/<name>.geojson`, served by the site.
   - Lots of features served by a tile server (`.pbf` / MVT): `vector`, needs `source_layer`.
   - Pictures (aerial photo, scanned map, heat map), or a WMS service: `raster`. No click card.

3. **Check the source works from a browser.** The viewer's browser fetches the URL directly,
   so the server must allow cross-origin requests. Test it:
   `curl -sI -H "Origin: https://omap.org.il" "<url>"` and look for
   `Access-Control-Allow-Origin: *` (or the omap origin). No CORS header means the layer will
   fail in the browser: suggest a file in `plugins/data/`, another endpoint of the same
   publisher, or asking the publisher. Also fetch a sample and confirm GeoJSON coordinates are
   WGS84 longitude, latitude (Israel is about 34 to 36 east, 29 to 33.5 north; ITM numbers
   like 180000, 650000 mean it needs reprojecting, e.g. `outSR=4326` on ArcGIS).
   Look at the real property names and values: the card and the styling use them.

4. **Licence (public plugins).** Find the licence on the dataset page. Allowed values:
   `public-domain`, `CC0-1.0`, `CC-BY-4.0`, `CC-BY-SA-4.0`, `ODbL-1.0`, `data.gov.il`,
   `CC-BY-NC-4.0`, `CC-BY-NC-SA-4.0`, `permission` (written permission from the owner).
   Never guess a licence: if it is unclear, say so and suggest `permission` after asking the
   owner, or a personal plugin. `embed: true` only works for licences that allow commercial
   reuse (not NC, not `permission`).

5. **Write the manifest** from the closest example. Keep it small and readable:
   - `id`: 3 to 40 of a-z, 0-9 and `-`; the file name is `<id>.json`.
   - Style with MapLibre expressions (`match`, `step`, `interpolate`) on real property
     names; add a `legend` row for every colour the style uses.
   - Property names in the card must be English letters, digits and `_ : . -` (no Hebrew,
     no spaces): when you build the GeoJSON yourself, name the columns that way.
   - Set `minzoom` so a heavy source is not hit at country scale.
   - A `card` with `title`, `fallback`, the useful `fields` (Hebrew labels, `unit`,
     `values` to translate codes, `format` for dates and rounding), and a `link` if each
     feature has a page.
   - `tags`: Hebrew words people would search for. `profiles` if it suits a field
     (ride, tree, agri, hydro, hike, plan, edu, geo, eco).

6. **Check it** (fix and re-run until `ok`):
   - Public: `python scripts/check_plugin.py <id>.json` (put a local GeoJSON in `data/` next
     to the manifest), and `node scripts/check_plugin.mjs <id>.json` if node is there.
   - Personal: `node scripts/check_plugin.mjs --personal <id>.json`.
   The checker does not run MapLibre: also check by eye that every paint and layout value is
   valid for its layer type, and that expressions name fields that exist.

7. **Hand it over** with the next step:
   - Try it: open https://omap.org.il/plugins#lab, paste the JSON, press "בדיקה" and then
     "פתיחה במפה". It shows only in their browser, named "(בבדיקה)".
   - Public: on GitHub open https://github.com/zomer-g/topo-il/tree/main/plugins, "Add file",
     "Upload files", add `<id>.json` (and the GeoJSON in `plugins/data`), "Create a new
     branch", "Propose changes", "Create pull request", and say in the description where the
     data comes from and its licence. The site owner reviews and merges.
   - Personal: in the lab tick "תוסף פרטי" and press "שמירה בתוספים שלי", or under
     https://omap.org.il/plugins#mine load the file or its URL.

## Rules that reject a plugin (public)

- Unknown keys anywhere, or a layer property of another layer's type (`line-color` on a
  circle layer). Layers carry no `id` and no `source`.
- Any URL that is not https, or that has `key=`, `apikey=`, `api_key=`, `token=`,
  `access_token=`, `secret=`, `sig=` or `signature=`.
- Tile templates without `{z}`, `{x}`, `{y}` (or `{bbox-epsg-3857}` for WMS).
- Symbol layers with icons or `text-font`; any `*-image` or `*-pattern` property.
- More than 6 layers, 20 legend rows, 20 card fields, 12 tags; a manifest over 64 KB.
- A `card` on a raster plugin.

## What not to do

- Do not put personal data about private people in a public plugin.
- Do not point a public plugin at a small server that will not take public load; say so.
- Do not put a key or token in a public plugin, even if the service "needs" it. Suggest a
  personal plugin instead (the key then stays in the user's browser).
- Do not write JavaScript or HTML: the format has no place for it, and the site ignores it.
