# Plugin format (what the checker enforces)

One JSON object. Unknown keys at any level are rejected. Texts are plain (no `<`, no em dash).

## Top level

| key | public | personal | rule |
|---|---|---|---|
| `id` | required | required | `^[a-z0-9][a-z0-9-]{2,39}$`; public: equals the file name without `.json` |
| `name` | required | required | text, up to 60 |
| `description` | required | optional | text, up to 400 |
| `tags` | optional | optional | up to 12 texts of up to 30 |
| `author` | required | optional | `{"name": text up to 80, "url": https}` |
| `source` | required | optional | `{"name": text up to 120, "url": https}` |
| `license` | required | optional | one of the list below |
| `license_url` | required | with `license` | https |
| `credit` | required | optional (defaults to `name`) | text, up to 120; shown on the map |
| `embed` | optional | ignored (always off) | boolean; honoured only for licences marked "embed" |
| `updated` | optional | optional | `YYYY-MM` or `YYYY-MM-DD` |
| `group` | optional | optional | the layers pane subject: one of terrain, hike, live, city, agri, water, sat, law, sci (default sci; personal plugins always sit in "השכבות שלי") |
| `profiles` | optional | optional | subset of ride, tree, agri, hydro, hike, plan, edu, geo, eco, avi, law, welfare, env, war, jlm, crime, arch, transit |
| `data` | required | required | see below |
| `layers` | required (raster: optional) | same | 1 to 6 MapLibre layers |
| `legend` | optional | optional | up to 20 rows |
| `card` | optional | optional | vector and geojson only |

Licences (embed allowed?): `public-domain` (yes), `CC0-1.0` (yes), `CC-BY-4.0` (yes),
`CC-BY-SA-4.0` (yes), `ODbL-1.0` (yes), `data.gov.il` (yes), `gov.il` (no), `CC-BY-NC-4.0` (no),
`CC-BY-NC-SA-4.0` (no), `permission` (no).

## data

| key | for | rule |
|---|---|---|
| `type` | all | `raster`, `vector` or `geojson` |
| `url` | all | https, up to 500 chars (personal: 2000, and `http://localhost`, `127.0.0.1`, `[::1]` allowed). Tiles: `{z}`, `{x}`, `{y}` or WMS `{bbox-epsg-3857}`. GeoJSON: an https URL, or (public only) `data/<name>.geojson` for a file in `plugins/data/`, up to 3 MB |
| `minzoom`, `maxzoom` | all | numbers 0 to 22 (tile zoom range of the source) |
| `bounds` | all | `[west, south, east, north]` in degrees |
| `tile_size` | raster | 256 (default) or 512 |
| `source_layer` | vector | required: the layer name inside the MVT tiles |
| `credentials` | personal only | `true` sends the viewer's cookies to that server |

Public URLs may not contain `key=`, `apikey=`, `api_key=`, `token=`, `access_token=`,
`secret=`, `sig=`, `signature=` (case-insensitive, after `?` or `&`).

## layers

Each layer: only `type`, `paint`, `layout`, `filter`, `minzoom`, `maxzoom` (no `id`, no
`source`, no `source-layer`: the site adds them).

- `type`: `fill`, `line`, `circle`, `symbol`, `fill-extrusion`, `heatmap` for vector and
  geojson; `raster` only, and only it, for raster sources.
- `paint` / `layout` keys must start with the layer's own type (`circle-radius` on a circle),
  or be `visibility`. Symbol layers may use `text-*` and `symbol-placement`,
  `symbol-spacing`, `symbol-sort-key`, `symbol-z-order`, `symbol-avoid-edges`; never
  `icon-*` or `text-font` (the site sets its own font). No key containing `image` or `pattern`.
- Each value's JSON up to 4000 characters. `filter` must be an expression array.
- Values follow the MapLibre style spec (https://maplibre.org/maplibre-style-spec/). The
  checker does not validate them; MapLibre does when the layer loads, and a rejected layer
  makes the plugin fail with MapLibre's message (the lab shows it).
- Non-symbol layers are drawn under the base map's labels; symbol layers on top.

## legend

Rows `{"color": "#rgb" | "#rrggbb" | "#rrggbbaa" | "rgb(...)" | "rgba(...)", "label": text up
to 60, "kind": "fill" | "line" | "circle"}` (kind defaults to fill). Named colours like `red`
are rejected here (they are fine inside `paint`).

## card (click in explore mode)

```json
{"title": "<property>", "fallback": "text up to 60",
 "fields": [{"field": "<property>", "label": "text up to 40", "unit": "up to 12",
             "values": {"<value>": "text up to 60"}, "format": "date"}],
 "link": {"template": "https://example.org/item/{<property>}", "label": "text up to 40"}}
```

- Property names: `^[\w:.\-]{1,60}$`, so English letters, digits and `_ : . -` only. The
  browser's checker does not accept Hebrew letters or spaces in a property name: rename such
  properties in the data (or, for a service you cannot change, leave them out of the card).
- `fields`: up to 20; `values`: up to 60 entries (keys are compared as text, so `"1"` matches 1).
- `format`: `date` / `datetime` (Israel time, from epoch milliseconds or ISO text),
  `round0`, `round1`, `round2`.
- `link.template`: https, `{name}` placeholders must be property names.
- Without `card`, a click shows nothing for the plugin.
