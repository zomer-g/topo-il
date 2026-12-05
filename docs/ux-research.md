# topo-il: UX research and a proposed control layout

Research and proposal only, no code changed. Written 2026-12-05 against `main` at 272f972.
Mockups: [`docs/ux-mockups/proposal.html`](ux-mockups/proposal.html) (open in a browser; before/after on desktop and phone, the unified layers sheet, the panel rule). Screenshots of today's UI: `docs/ux-mockups/shots/` (the map tiles did not render in the preview pane, so they show layout only).
Scope: layout and flow. Jank and load lag are in `docs/perf-audit.md` (another session) and are not repeated here. `docs/ux-spec.md` (the UI language: buttons, words, notices, panel structure) stays valid; this document is about *where things live*, one level above it.

---

## 1. Inventory of the current UI

Sources: `static/index.html`, `static/js/main.js` (`POPS`, `popShow`, `popWatch`, `setMode`, `sheetOpen`/`sheetClose`/`sheetMin`), `export3d.js`, `tracks.js`, and the app run locally (desktop pane 800x600, and 375x812 phone emulation).

### 1.1 Always on screen

| Element | Desktop | Phone (375x812) | Opens / closes | Need |
|---|---|---|---|---|
| Header `#top`: brand, "מדריך", "אודות", search `#q` | Top right, one row | Same row; brand, ? and i become 3 round buttons, leaving ~190 px for search | Always visible | Search: often. Help/about: rare |
| `#tools` group 1 "תצוגת המפה": `btn-base`, `btn-layers`, `btn-3d`, `btn-north`, `btn-locate` | Left column, top | Left column, 40 px buttons | Always | Base/layers: often. 3D, north: sometimes. Locate: phone often |
| `#tools` group 2 "כלים": `btn-cam`, `btn-files`, `btn-share`, `btn-export` | Second block below | Below group 1; 9 buttons in one column (~700 px tall at 40 px each) and wraps into a 2nd column when the sheet is up | Always | Share: sometimes. Files: rare. Camera readout, 3D export: rare, expert |
| Mode bar `#modes` (10 modes) | 2-column grid *under the tool column*, left | Bottom bar, horizontal scroll; in RTL the last three (בניינים, מדידה, טיסה) are off screen at the left edge | Always | Explore: always. Others: per task |
| Scale, readout, credits, toast | Corners | Scale moves top right | Automatic | Passive |

### 1.2 Floating panels next to the tool column (`.pop`)

| Panel | Contents | Opened by | Closed by | Covers |
|---|---|---|---|---|
| `#basemap` "מפת רקע" | 6 bases; Sentinel year/quarter slider, **time-lapse player settings**; height exaggeration; **mouse rotate style** | `btn-base` | ×, same button, any map mousedown, `btn-layers` | ~220x280 desktop; full width on phone |
| `#layers` "שכבות מידע" | 6 built-in toggles (incl. roads/labels, which acts on the base), 6 satellite layers + opacity, OVER search (at the bottom, below the fold on both screens) | `btn-layers` | as above | Full height desktop; whole phone screen minus tool column |
| `#cam` "נקודת הצפייה" | Bearing, pitch, altitude, AGL, coordinates | `btn-cam` (toggle) | ×; hides itself while another pop is open | Small |
| `#trk-pop` (tracks.js) | Imported route files, open file | `btn-files` | ×; closes itself on phone after a file opens | Medium |
| `#exp-pop` (export3d.js) | Draw area, DXF/OBJ/STL | `btn-export` | ×, or base/layers/files buttons | Medium; takes map clicks while drawing |

One-at-a-time is enforced in three places: `POPS` in main.js (base, layers), export3d.js (listens to three other buttons), tracks.js. `popWatch` folds the phone sheet when a pop opens.

### 1.3 The mode sheet `#sheet` and its sections

| Mode (`m=`) | What it does | Map click means | Results go to |
|---|---|---|---|
| explore (default) | Point height, slope, aspect; OVER/weather popups | Pick a point (sheet opens only then) | Sheet card; OVER card is a MapLibre popup on desktop, `#ov-card` on phone |
| ride | Bike route A to B | Set A, then B | Sheet route cards; profile dock; "חתך שטח" |
| sight | Viewshed / line of sight / peaks (3 sub-tools in a segment) | Observer / two points | Map overlay; panorama dock |
| dominance | TPI or visibility index over the view | (none) | Map colour |
| drainage | Streams, basins, catchment | Catchment point | Map; stats in sheet |
| sun | Shadows at date/time | (none) | Map overlay |
| realestate | Price per sqm choropleth | Pick an area | Info line in sheet |
| buildings | Roof heights, parcel card | Parcel card | `#pc-card` inside the sheet |
| measure | Distance / area along air, road or line | Add points | Sheet stats; "חתך שטח" |
| flight | Camera path, player, recording | Add points | `#fly-bar` dock; full screen while flying |

Sheet behaviour: desktop is a right-side panel; phone is a bottom sheet with min/half/full and a drag handle; tapping the active mode folds it; × closes it (mode stays active).

### 1.4 Docks, players and cards

`#profile` (ride, tracks, section), `#pano` (peaks), `#fly-bar` (flight), all `.dock` at the bottom; `#tl-bar` (Sentinel time-lapse, its own floating window, opened from inside the base map panel); `#s2-note` (fallback notice with a button); `#ov-card` (phone OVER feature card); `#pc-card` (parcel card, inside the buildings section).

### 1.5 Feature reach (how many taps from a fresh load)

| Feature | Path | Taps | Discoverable? |
|---|---|---|---|
| Satellite time-lapse | מפת רקע, "לוויין לאורך זמן", "▶ הנפשה" | 3 | Poor: hidden inside a base map choice; its name doesn't say "animation" |
| Terrain section along any line | מדידה, draw, "סיום", "חתך שטח" | 4+ | Poor: no entry of its own |
| Peaks panorama | תצפית, "פסגות", click | 3 | Fair: third tab of a mode |
| Flight on phone | scroll the mode bar to the left, טיסה | 2 + scroll | Poor: off screen |
| Parcel card | בניינים, click | 2 | Fair, but only in buildings mode; explore click on the same building shows height only |
| OVER layers (1,400) | שכבות מידע, scroll to the bottom, search | 3 + scroll | Poor on phone: below the fold |
| 3D export | `btn-export` | 1 | Good, but at top level for a rare task |

---

## 2. Pain points

1. **Too many top-level controls.** Desktop: 9 tool buttons + 10 mode buttons + 2 header links = 21 targets before any panel opens. Phone: 9 in a 700 px column + 7 visible of 10 modes. Google Maps, Gaia and onX all show fewer than 10 on first load.
2. **Mixed concepts in one place.**
   - `#tools` mixes *map controls* (3D, north, locate), *panel openers* (base, layers, files) and *one-off actions* (share, export, camera readout).
   - The mode bar mixes *analysis tools that take clicks* (ride, sight, measure, flight, drainage), *analyses over the view* (dominance, sun) and *data themes that are really layers with a click card* (realestate, buildings). "בניינים בתלת-ממד" is also a layer toggle, so buildings exist twice.
   - The base map panel holds a *player* (time-lapse) and a *preference* (mouse style). The layers panel holds a switch that changes the *base* ("כבישים, שמות וגבולות").
   - Sentinel lives in two places: the yearly mosaic is a base map, the recent mosaic is a layer.
3. **Three zones on desktop.** Tool column and mode grid on the left, mode sheet on the right, pops in between. The eye has to cross the map to go from "what am I doing" (mode grid, left) to "its settings" (sheet, right).
4. **Hidden or deep features:** time-lapse, section, the last three modes on a phone, OVER search below the fold, peaks behind a tab, parcel card only in one mode.
5. **Phone space.** The 9-button column takes ~12% of the width for its whole height. The layers pop covers the map entirely, so the user cannot see the layer they just turned on until they close it. The header spends half its width on brand/help/about.
6. **Panel rules live in three files** (`POPS`, export3d.js, tracks.js) plus special cases (`#cam` steps aside, `#tl-bar`, `#s2-note`, `#ov-card`). Each new panel needs another special case; z-order and overlap are tuned per pair.
7. **Two kinds of feature card.** A click shows a sheet card (explore point), a MapLibre popup (OVER, desktop), `#ov-card` (OVER, phone), or `#pc-card` (buildings mode). The user cannot predict where an answer will appear.
8. **RTL.** Mostly right: the sheet sits on the start side (right), map controls at the end (left). Two slips: the desktop mode grid reads as a second tool column on the *end* side, far from its panel; the phone mode bar's overflow is on the left (end), where RTL readers look last, so the hidden modes go unnoticed.

---

## 3. What comparable apps do

Facts gathered from public docs (links). Where a site could not be read, that is said.

| App | Base vs layers | Tools / modes | Phone | Results |
|---|---|---|---|---|
| Google Earth web | Basemap button at bottom left, separate from data layers; a searchable data layer library (Oct 2025) and a command palette (Oct 2026) ([release notes](https://developers.google.com/maps/documentation/earth/release-notes), [quickstart](https://developers.google.com/maps/documentation/earth/quickstart)) | Measure is a top button; draw, then Done ([measure](https://developers.google.com/maps/documentation/earth/measure-distances)) | Results on a card you pull up | Right-side inspector: length, area, elevation stats, and an elevation profile (Apr 2026) |
| CalTopo | Right sidebar "Map Layers": base dropdown, relief slider, overlays as checkboxes; Jan 2026 redesign adds thumbnails and a "Layer Catalog" where an eye toggle picks which layers appear in the working list ([blog](https://blog.caltopo.com/2026/01/07/updated-feature-improved-map-layers-ui-and-the-new-layer-catalog/), [map tour](https://training.caltopo.com/all_users/getting-started/map-tour)) | Left sidebar with an "+Add" menu; Measure button on the map; viewshed is an *overlay* with a draggable target ([overlays](https://training.caltopo.com/all_users/overlays/overlay-desc)) | One top icon row: menu, measure, objects, search, layers | Finished line opens a profile dialog that expands to terrain stats ([measure](https://training.caltopo.com/all_users/tools/measure)) |
| Gaia GPS | Basemap vs overlay split; each active layer has its own opacity; saved layer sets "Map Packs" ([help, via search snippets](https://help.gaiagps.com/hc/en-us/articles/4405007039511-Maps-101-Basemap-vs-overlay)) | (not verified) | (not verified) | (not verified) |
| onX | Layers in themed folders ("Roads, Trails & Rec") with legends ([support](https://support.onxmaps.com/hc/en-us/sections/4408666762125)); basemap topo vs aerial ([blog](https://www.onxmaps.com/backcountry/blog/basemap-redesign)) | One "Map Tools" menu: route, area, waypoint, measure ([help](https://onxbackcountry.zendesk.com/hc/en-us/articles/360052210091)) | (not verified) | Saved to "My Content" |
| Felt | Basemap button at top right; layers in a left Legend panel ([basemaps](https://help.felt.com/layers/basemaps.md)) | Top toolbar groups tools; a right Detail panel opens on selection ([tour](https://help.felt.com/getting-started/tour-the-interface)) | (not verified) | Detail panel |
| ArcGIS Map Viewer | Left "Contents" toolbar: Layers, Legend, Basemap, Add, Save, Share, Print | Right "Settings" toolbar, changes with the selected layer; Measure, Directions, Time at its bottom; both collapse ([docs](https://doc.esri.com/en/arcgis-enterprise/12.1/create/get-started-with-mv.html)) | n/a | Panels |
| Amudanan | 6 base maps in one list, overlays in a separate "Layers" list, grid choice ([site](https://amudanan.co.il)) | Point picking, add route, print | (not verified) | n/a |
| Israel Hiking Map | Angular Material on MapLibre ([GitHub](https://github.com/IsraelHikingMap/Site)) | (UI not readable without running the SPA) | Native apps | (not verified) |
| Platform guidance | | | Bottom nav: at most 5 destinations ([Material](https://m1.material.io/components/bottom-navigation.html)); iOS tab bar shows 4 + "More" ([HIG](https://developer.apple.com/design/human-interface-guidelines/tab-bars)); sheets with detents and a grabber, map usable behind a non-modal sheet ([HIG sheets](https://developer.apple.com/design/human-interface-guidelines/sheets), [Compose](https://developer.android.com/develop/ui/compose/components/bottom-sheets)) | |

**What we borrow:**
- **Working list plus catalog** (CalTopo Layer Catalog, Google Earth library, Gaia "Add Map Layers"): the layers sheet shows "active now" first, then a searchable catalog that includes OVER.
- **Per-layer opacity on the active chip** (Gaia, CalTopo).
- **One tools menu** (onX "Map Tools", ArcGIS Settings toolbar bottom group) instead of a permanent bar of 10 modes.
- **One side rail with one panel** (ArcGIS Contents toolbar, Felt Legend/Detail): a narrow icon rail on the start side; its panel opens next to it.
- **Results in an inspector or a pull-up card** (Google Earth, Felt): one place for every feature card.
- **Analysis that behaves like a layer** (CalTopo viewshed and slope are overlays): dominance and real estate are colour layers more than tools.
- **At most 5 bottom destinations** on phones (Material, HIG).

---

## 4. Proposed information architecture

### 4.1 Five groups

| Group | Hebrew label | Contains | Today |
|---|---|---|---|
| A. Map controls | (icons only) | Zoom +/- (desktop), north/compass, 3D, my location | Part of `#tools` |
| B. Explore | חקירה | The default. Map click gives *one* card: point (height, slope, aspect), plus whatever is under it: OVER feature, weather station, building/parcel, real-estate area. Actions on the card: "תצפית מכאן", "מסלול מכאן/לכאן", "חתך מכאן" | explore + `#ov-card` + `#pc-card` + popups |
| C. Layers | שכבות | One sheet: search; "פעילות עכשיו" chips with opacity; base thumbnails (incl. "לוויין לפי שנה", "צילום 2015"); roads/labels switch; height exaggeration; themed folders: שטח ותבליט, לוויין עכשיו, עיר ונדל"ן (price map, 3D buildings), מזג אוויר ותנועה, OVER, הקבצים שלי | `#basemap` + `#layers` + `#trk-pop` |
| D. Tools | כלים | A launcher grid: recents first, then דרכים ותנועה (רכיבה, מדידה, חתך שטח, טיסה), ניתוח שטח (תצפית, פסגות, שליטה, ניקוז, אור וצל), זמן (לוויין לאורך זמן), ייצוא (מודל תלת-ממדי) | `#modes` + `btn-export` + time-lapse |
| E. Share and more | שיתוף | Share link, download DEM, help, about, settings (mouse style), camera readout | `btn-share`, `btn-cam`, header links, mouse style |

Real estate and buildings move from "modes" to **layers with a click card** (folder "עיר ונדל"ן"): their settings (level, metric, kind, years) show under the layer when it is on, the way satellite layers already expand their options (`.sat-opts`), and their card shows in explore. This removes two modes and the duplicate "buildings" entry.

### 4.2 Where each sits

**Desktop (> 760 px)**
- Header top right: brand, search (wider), one "?" menu (help, about).
- **Start-side rail** (right edge, under the header): 5 icons, top to bottom: חקירה, שכבות, כלים, (active tool when one is on), שיתוף. Each opens its panel in the one panel slot beside the rail, where `#sheet` is today. Clicking the open one collapses the panel (ArcGIS behaviour).
- **Map controls** at the end side (left), top: + / − / north / 3D / locate. Nothing else on that side.
- **Results tray** at the bottom between the controls and the panel: section, profile, panorama, flight player, time-lapse player (one at a time).
- **Active tool chip** at the top of the map: "ניקוז פעיל · חזרה · ✕". It brings the tool's panel back after a visit to layers, or ends the tool.

**Phone (≤ 760 px)**
- Header: search full width, ☰ at the start for help/about/settings.
- **Bottom navigation, 5 items:** חקירה, שכבות, כלים, הקבצים שלי, שיתוף. When a tool is active its icon and name replace "כלים" in the bar (tap: its sheet; long-press or the chip ✕: leave it).
- **One bottom sheet** with the current min/half/full heights for all five, so the map stays usable behind it (HIG non-modal sheet). The layers sheet at half height leaves the top half of the map visible, so a toggle shows its effect at once (today the pop covers it).
- **Map controls** (north, 3D, locate) as a short column at the end side just above the sheet, which follows `--sheet-h` as the tool column does today.
- Feature cards open the sheet at a low "peek" height (title line plus one row), and pull up for the full card. `#ov-card` and the popup go away.

### 4.3 What opens and closes what (the panel rule)

| Layer of UI | Slot | Rule |
|---|---|---|
| Panel (explore, layers, tools, active tool, files, share) | One: desktop side panel / phone sheet | **Strictly one at a time.** Opening one replaces the current. The active tool keeps running on the map while another panel is shown, and the chip / nav item brings it back. Map drag folds the phone sheet to min (as today) but never closes a tool. |
| Results tray (section, profile, panorama, flight player, time-lapse player) | One, at the bottom | **One at a time, may sit beside the panel.** A new result replaces the old one. While flying or playing, the panel folds (as today for flight). |
| Feature card | Inside the explore panel | A click in explore switches the panel to explore and shows the card. In a tool, a click belongs to the tool (as today, `map.on("click")` routing). |
| Notices (toast, `#s2-note`, zoom hints) | Top centre, under the search | One at a time (already the rule in `ux-spec.md` §5); `#s2-note` and `#tl-hint` become the same notice type with an action button. |
| Drawing (export area, drainage polygon, measure) | n/a | Takes map clicks only while its panel is the open one; switching panel pauses drawing. |

The rule in one sentence: *one choice panel, one result tray, one notice; tools keep running behind them.* This replaces `POPS`, the export3d.js and tracks.js listeners and the `#cam` special case with one `panel.open(id)` in main.js.

### 4.4 Wireframes

Full before/after drawings: [`docs/ux-mockups/proposal.html`](ux-mockups/proposal.html). ASCII versions:

```
DESKTOP TODAY                                   DESKTOP PROPOSED
+--------------------------------------------+  +--------------------------------------------+
|[base]                 [search][about][help] |  |[+]                [? ][search........][brand]|
|[lyr ] [pop panel]                [brand]    |  |[-]  ( ניקוז פעיל · חזרה · x )               |
|[3D  ] [  base or  ]          +-----------+  |  |[N]                        +-----------+ [o] |
|[N   ] [  layers   ]          | mode      |  |  |[3D]                       | panel:    | [=] |
|[loc ] [           ]          | sheet     |  |  |[loc]                      | explore / | [#] |
|                              | (#sheet)  |  |  |                           | layers /  | [*] |
|[cam ]                        |           |  |  |                           | tools /   | [^] |
|[file]                        +-----------+  |  |                           | tool      |     |
|[shr ]                                       |  |                           |           |rail |
|[exp ]                                       |  |                           |           |     |
|[10 modes in a 2x5 grid]                     |  | [ results tray: section / player ]      |     |
| [ profile / pano / fly-bar dock ]           |  +--------------------------------------------+
+--------------------------------------------+   map controls only on the left; one rail + one
 3 zones, 21 targets                              panel on the right; 5 rail icons + 5 controls

PHONE TODAY                PHONE PROPOSED (tools open)   PHONE PROPOSED (feature card)
+-----------------+        +-----------------+           +-----------------+
|[^][?][i][search]|        |[search........][=]|          |[search........][=]|
|[b]              |        |                 |           |   (pin)         |
|[l]              |        |                 |           |                 |
|[3D]             |        |            [N]  |           |            [N]  |
|[N]              |        |            [3D] |           |            [3D] |
|[o]              |        |+---------------+|           |            [o]  |
|[c]              |        || כלים  (recent) ||           |+---------------+|
|[f]              |        || רכיבה מדידה ... ||           || 812 מ' · מעיין ||
|[s]              |        || תצפית ניקוז ...||           || (pull up)      ||
|[e]              |        |+---------------+|           |+---------------+|
|[חק רכ תצ ... >> |        |[חקר|שכב|כלים|שלי|שתף]|      |[חקר|שכב|כלים|שלי|שתף]|
+-----------------+        +-----------------+           +-----------------+
 9-button column;           5 fixed destinations           one card, in the sheet
 3 modes off screen
```

---

## 5. Migration plan, ranked by impact versus effort

Each phase ships on its own. Effort: S = under a day, M = a few days, L = a week or more.

### Phase 1: quick wins (high impact, S each)
*Status 2026-12-05: built, not committed. Phone bar pins explore, ride, sight and measure; the shortcuts are labelled "חתך שטח" and "לאורך זמן"; the active-layer chips have × but no opacity yet; help, about and the mouse setting share one header menu on desktop too.*
1. **Phone mode bar without hidden modes.** Show 4 modes plus "עוד" that opens a grid of all 10 in the sheet (or a 2-row bar). Fixes the off-screen flight/measure/buildings now. *(S)*
2. **Time-lapse and section get their own entries.** A "לוויין לאורך זמן" button in the mode list that sets `b=s2` and opens `#tl-bar`; a "חתך שטח" entry that starts measure with "סיום" leading straight to the section. No new modules. *(S)*
3. **Layers panel order.** Search box at the top that filters all checkboxes and runs the OVER search; a "פעילות עכשיו" chip row on top. *(S to M)*
4. **Move mouse style** out of "מפת רקע" into a settings spot (☰ / help menu). Move "כבישים, שמות וגבולות" into "מפת רקע" next to the bases, since it acts on the base. *(S)*
5. **Phone header:** fold "מדריך" and "אודות" into one ? menu, giving the search ~80 px more. *(S)*

### Phase 2: one panel rule and the tools launcher (high impact, M)
*Status 2026-12-05: built. `showPane` in main.js; nav items חקירה, שכבות, כלים, קבצים, שיתוף (rail on computers, bottom bar on phones); the tools list with recents replaces the mode bar; chip `#tool-chip` on computers only (on phones the nav item names the tool). 13 old links (every mode, `fly=`, `tl`, `sec`, `explore`, `v=0`) checked to restore. Landscape phone not checked.*
6. `panel.open(id)` in main.js replaces `POPS`, the export3d.js and tracks.js listeners and the `#cam` special case. `.pop` panels render inside the sheet slot. *(M)*
7. **Tools launcher** replaces `#modes`: grid with recents (localStorage, per viewer, not in the link). Desktop rail with 5 icons on the start side; phone bottom nav with 5. Map controls alone on the end side. *(M)*
8. **Active tool chip** with "חזרה" and ✕. *(S once 6 is done)*

### Phase 3: cards and layers (medium impact, M to L)
*Status 2026-12-05: built. OVER and weather popups render into the explore panel (small edits in overlayers.js and weather.js); real estate and building heights are layers driven from main.js (`LAYER_MODS`), realestate.js and buildings.js unchanged; base choices have drawn swatches, not real thumbnails (the preview pane could not render maps to capture them). Old `m=realestate` / `m=buildings` links checked.*
9. **One feature card in explore:** OVER popup, `#ov-card`, weather popup and the point card merge into the explore panel (desktop) / peek sheet (phone). *(M)*
10. **Real estate and buildings become layers** under "עיר ונדל"ן", their settings expand under the toggle, and their cards show in explore. *(L: realestate.js and buildings.js lose their `activate/deactivate` mode lifecycle and gain a layer lifecycle)*
11. **Base thumbnails** in the layers sheet. *(S, needs 9 small images)*

### Phase 4: polish (lower impact)
*Status 2026-12-05: built. Saved layer sets in the layers panel ("שמירה כצירוף"; applying one reloads with the set's link keys), a one-time note beside "כלים" on a first visit, and the search box matching tools, layers and base maps as you type, with Ctrl+K.*
12. "Map packs": save the active layer set to a named preset (Gaia). 13. A first-visit hint pointing at "כלים". 14. Command palette on desktop (Google Earth, Ctrl+K) that searches places, layers and tools in the one search box.

### Keeping old share links working (`state.js`)
- No URL key is removed or renamed. `m`, `b`, `y`, `l`, `x`, `t`, `cam`, `v` and every module key (`ride`, `sight`, `drainage`, `measure`, `flight`, `sat`, `ov`, `trk`, `tl`, `sec`, `explore`) keep their meaning; the launcher is only a new way to call `setMode`.
- Phase 2 does not touch the link at all: panels other than the mode's are not saved today and still are not.
- Phase 3 step 10 is the only change to state: `realestate` and `buildings` register with `{ mode: false }` (saved while their layer is on). `state.js` maps old links: `m=realestate` becomes `m=explore` plus the real-estate layer on with its `realestate=` values; `m=buildings` becomes `m=explore` plus buildings on and `buildings=p:<gush>-<helka>` reopening the card. New links write `realestate=on:1;...` / `buildings=on:1;...`. Same approach as the existing `b=satc` and `?fly=` conversions.
- `cam=1` keeps opening the camera readout (now inside "שיתוף ועוד").
- Test: a list of saved links from each phase (one per mode, plus sat/ov/trk/tl) opened before and after, comparing `state.getState()` output.

---

## 6. Top recommendations

1. **One panel slot, one rule** (`panel.open`): ends the overlap fights and the per-panel special cases.
2. **Replace the 10-mode bar with a "כלים" launcher**, and on phones a 5-item bottom nav (חקירה, שכבות, כלים, הקבצים שלי, שיתוף). Fix the off-screen modes first (Phase 1.1).
3. **Merge "מפת רקע" and "שכבות מידע" into one "שכבות" sheet** with search on top, active-layer chips with opacity, base thumbnails and themed folders (OVER and imported files included).
4. **Give time-lapse and terrain section their own entries**; they are among the best features and today take 3 to 4 taps to find.
5. **One feature card in explore** for everything a click can hit (point, OVER, station, parcel, price area), and move real estate and buildings from modes to layers.
