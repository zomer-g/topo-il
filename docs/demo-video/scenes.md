# Demo video: scenes and how to re-shoot

Outputs (not in git, see `.gitignore`): `topo-il-demo.mp4` (1920x1080, 30 fps, 4:13, 21 features) and
`topo-il-demo-9x16.mp4` (1080x1920, the same cut over a blurred fill, captions above).
No music and no sound. Each feature opens with a 2.2 s title card (number, plain-language title, one line) over its blurred first frame, then plays with a caption chip.

## How it was shot

- `tools/scenes.py` drives prod (https://topo-il-zomerg.xhostd.app) in headless Chrome
  (Playwright, `channel="chrome"`, GPU via ANGLE D3D11, `--disable-quic`).
- Frames are taken in virtual time (`tools/vt.py`): `performance.now` and
  `requestAnimationFrame` are frozen and stepped 1/30 s per frame, then each frame is a
  CDP screenshot. So motion is smooth at 30 fps however slow the GPU is. Waiting for a
  computation (drainage, dominance, real estate tiles) is skipped, not filmed.
- A fake cursor with a yellow click ripple is injected (`CURSOR_JS` in `tools/common.py`).
- `tools/cards.py` renders the Hebrew captions and the opening and closing cards as HTML in
  Chrome (proper RTL), `tools/cut.py` speeds up some scenes and cuts both versions with
  ffmpeg (the `imageio-ffmpeg` wheel: `pip install --user imageio-ffmpeg`).

Re-shoot: copy `tools/` to a scratch folder, then

```
python scenes.py              # all scenes, or: python scenes.py ride drainage
python strip.py frames/ride 6 # contact sheet to check a scene
python cards.py
python cut.py
```

## Scenes (in order)

| # | Scene | Start link | What happens | Caption |
|---|---|---|---|---|
| 1 | intro | `?b=sat&x=2#map=11.6/31.30/35.42/-25/74` | slow orbit over the Dead Sea and Masada | ישראל בתלת-ממד |
| 2 | layers | `#map=13.6/32.787/34.99/-20/62` | layers panel: satellite, OSM, terrain; hillshade off/on, bike roads, buildings; zoom into Haifa | מפות בסיס ושכבות |
| 3 | explore | `?b=sat#map=12.6/32.815/35.52/-70/62` | hover over Arbel and the Sea of Galilee (height readout), click: point card | חקירה |
| 4 | section | `?b=sat#map=10.4/31.74/35.36/80/40` | "חתך שטח לאורך קו", line Jerusalem to the Dead Sea, sweep along the chart | חתך שטח |
| 5 | ride | `?m=ride&l=chk#map=12.3/31.775/35.17/0/40` | click A (Jerusalem centre) and B (31.765,35.105), routes and profile, GPX download | רכיבה |
| 6 | viewshed | `?m=sight&b=sat#map=10.8/32.64/35.15/0/20` | radius 20 km, observer at Muhraqa (32.6695,35.0865), tilt and turn | שדה ראייה |
| 7 | los | `?m=sight#map=11.5/32.66/35.43/0/50` | line of sight Mount Tabor to Givat HaMoreh, verdict and profile | קו ראייה |
| 8 | peaks | `?m=sight&b=sat#map=10.8/32.82/35.55/0/30` | peaks from above Arbel (32.8188,35.4985), panorama, drag to turn | פסגות ופנורמה |
| 9 | dominance | `?m=dominance#map=11.3/31.78/35.15/0/40` | relative height, then the visibility method, tilt | שליטה |
| 10 | drainage | `?m=drainage#map=11.6/31.40/35.33/0/40` | "חישוב לאזור המוצג", then catchment of 31.385,35.37, tilt | ניקוז |
| 11 | realestate | `?m=realestate#map=12.2/32.075/34.80/0/0` | neighbourhoods, click an area, change metric, blocks (gush), zoom to parcels, click a parcel | נדל"ן |
| 12 | flight | `?m=flight&b=sat#map=11.4/32.70/35.40/0/30` | five clicks over Tabor, "טיסה", cockpit view | טיסה |
| 13 | flightfile | `?m=flight&b=sat#map=10.6/32.69/35.40/0/30` | open `docs/samples/flight-tabor-tour.kml`, hover KML/GPX export, fly, start and stop video recording | טיסה מקובץ |
| 14 | files | `#map=11.0/31.78/35.12/0/40` | route files panel, `docs/samples/sataf-hike.gpx`, profile | קובצי מסלול |
| 15 | export | `?b=sat#map=11.6/30.60/34.85/-30/50` | export button, polygon around Makhtesh Ramon, OBJ, download | ייצוא מודל תלת-ממדי |
| 16 | share | `?m=ride&b=sat&ride=a:31.7683,35.2137;b:31.765,35.105#map=11.9/31.77/35.16/-20/50` | share button ("הקישור הועתק"), then the copied link opened fresh | קישור שיתוף |
| 17 | camera | `?b=sat&x=1.5#map=12.5/32.74/35.03/0/60` | camera panel on, orbit (bearing, pitch, height update live) | מיקום המצלמה |

All links are relative to https://topo-il-zomerg.xhostd.app/. Scenes 2 to 17 start from the
link and then act in the UI; the link alone does not reproduce the clicks.

The copied share link in scene 16 was
`?m=ride&b=sat&ride=a:31.7683,35.2137;b:31.765,35.105;r:1#map=11.9/31.77/35.16/-20/50`.

New in the December 2026 cut (scenes.py):

| Scene | Start link | What happens | Title |
|---|---|---|---|
| weather | `?b=terrain#map=9.7/31.76/35.17/0/35` | layers panel, weather stations on, tilt over Jerusalem, click Jerusalem Centre and Maale Adummim | טמפרטורה ולחות עכשיו |
| sun | `?m=sun&b=sat#map=11.8/31.33/35.33/-20/60` | date 21 June, "מהלך היום" over Masada | אור וצל לפי השמש |
| buildings | `?m=buildings&b=terrain#map=15.6/32.808/34.99/-30/55` | Haifa (floors sample area), orbit, click a building | גובה בניינים |
| flightsnap | `?m=flight&b=sat#map=11.2/31.40/35.36/0/30` | "צמוד לתוואי", roads only, three anchors on Route 90 (Ein Gedi to the south), point 2 dial left, point 3 dial right, fly | טיסה לאורך כביש או נחל |

Order in cut.py: intro, layers, explore, weather, section, ride, viewshed, los, peaks, dominance, drainage, sun, realestate, buildings, flight, flightsnap, flightfile, files, export, share, camera. Titles are in `CAPS` in cards.py.

## Known weak spots

- Mount Tabor's own viewshed looks poor (6% visible from the summit plateau), so the scene
  uses Muhraqa on the Carmel instead.
- The explore click lands a little off Arbel's cliff (126 m, on the slope): `map.project`
  on tilted terrain is not exact.
- The phone cut is the desktop UI scaled into a 9:16 frame, not a recording of the phone layout.
- The flight video recorder is shown being started and stopped; its output file is not shown.

## December 2026 cut: "מפה לעם" (`scenes2.py`, `cards2.py`, `cut2.py`)

Outputs `mapa-laam-demo.mp4` (1920x1080, 3:13, 20 features) and `mapa-laam-demo-9x16.mp4`. Brand colours
(`#044E66` caption chip, `#065B76` pills), Rubik font, address omap.org.il on the opening and closing cards.
No per-feature title cards any more (they took about 50 s); each scene opens with its caption chip instead.
`scenes2.py` reuses the link-driven scenes of `scenes.py` and rewrites the ones that used the old floating
buttons for the nav bar (`#modes [data-nav=...]`, tools list `section[data-pane=tools]`, closing with
`#tools-close` / `#basemap-close`). It sets `topo-tools-hint` in localStorage so the first-visit tip stays away.

Order: intro, ui (nav, tools list, search "עין עבדת": Enter, then the first MAPI result), bases (photo, OSM,
2015 photo, terrain over Tel Aviv), timelapse (Harish, 2016 on), satlayers (Sentinel-2 NDVI over the Jezreel
valley), explore, weather, section, measure (road legs in Jerusalem), ride, viewshed, peaks, drainage, sun,
realestate (layer on, click opens the parcel card), buildings, over (OVER "מעיינות" over the Jerusalem hills),
flightsnap, export (STL), share.

```
python scenes2.py            # or names
python cards2.py
python cut2.py
```
