# Floating and popping UI: a map

Every element that can appear over the map, what makes it appear, and whether the viewer asked
for it. Written 2026-12-08 after Guy's complaint that panels pop up uninvited and irrelevant.

Rule: a panel, card or notice appears only because of something the viewer just did, or because
the link they opened carries it (a tool, a point, a layer that needs consent). Nothing appears on
its own on a clean visit.

Tested in the local preview with these links, desktop (1280x800) and phone (375x812): `/`,
`?m=ride`, `?explore=p:...`, `?p=hike`, `?p=ride`, `?l=chdw`, `?b=s2` at z15, `?b=m15` outside the
sheets, `?realestate=on:1`, `?buildings=on:1`, `?tl=...` (years, quarters, `pl:1`), `?cam=1`,
`?sat=on:s2`, `?mt=on:1`, `?m=flight`, `?m=drainage`, `?m=measure&measure=...`, `?sec=...`,
`?moag=on:ht`, `?pl=on:osm-springs`, `?ext=u:...`, `?trk=...`.

## The panel slot (`#sheet`, `showPane` in main.js)

| Pane | Opens when | Asked? | Notes |
|---|---|---|---|
| `mode`, explore | a map click in explore, a search pick of a place (`goTo`), the nav item "חקירה", a link with `explore=p:` | yes / link | Starts closed; `showPane("mode")` closes it while explore has no point. Phones: a click opens it at `.peek`. |
| `mode`, a tool | picking a tool (list, search, card), a link with `m=` | yes / link | Phones, from a link: now opens folded (`.min`, title only) so the shared map shows first (was half height). Desktop: the side panel opens, as the link shows that tool. |
| `tools` | nav "כלים", `#sheet-tools`, `#tl-run-x` | yes | |
| `layers` | nav "שכבות", "שכבות" shortcuts in the tools list (re, bld), search "openLayers" for a layer already on, `btn-base` / `btn-layers` clicked by a module | yes | Toggling a layer from a link never opens it (checked for every layer key above). |
| `files` (`#trk-pop`) | nav "קבצים", a dropped file (`tracks.open` on desktop) | yes | A `trk=` link draws the lines without opening the pane. |
| `export` (`#exp-pop`) | the tools list "מודל תלת-ממדי" | yes | |

Changed:
- Leaving a tool with the chip's × (`#chip-x`) used to bring back the explore card of an old point
  (the explore pane reopened because `ptLL` was still set). It now closes the panel; the point's
  marker stays on the map and its card comes back on "חקירה" or a new click.
- A link's tool (`m=`) no longer goes into the viewer's recent tools (`topo-recent-tools`): only a
  tool the viewer picked does.

## Floating elements

| Element | Trigger | Asked? | Screens | Verdict |
|---|---|---|---|---|
| `#tools-hint` "כל הכלים כאן: ..." | first visit with no query, once (localStorage `topo-tools-hint`) | no | all, clean link | **Removed** (HTML, CSS, JS, the key). |
| `#tool-chip` | a tool runs and its panel is not in view (another pane, or the panel closed) | follows the viewer's own action | all | Keep: it is the way back to a running tool. |
| `#s2-note` | base `s2` past z14.5, or `m15` with the centre outside the 2015 sheets | state, not asked | all | Keep: says why the base looks wrong, has × (remembered for the visit) and a way out. |
| `#tl-hint` (inside `#tl-bar`) | time-lapse window open at a zoom where frames look the same | follows "הנפשה" | all | Keep: only inside the window the viewer opened. |
| `#tl-bar` | "הנפשה", or a `tl=...;pl:1` link | yes / link | all | Keep. |
| `#cam` | "נקודת הצפייה", `cam=1` in a link, or the viewer's own last choice (localStorage `topo-cam`) | yes / link / remembered | all | Keep: remembers what the viewer chose. |
| `#menu` | `#btn-help` | yes | all | Closes on an outside press or Escape. |
| `#sr` search results | focus and typing in the search box | yes | all | |
| Docks: `#profile`, `#pano`, `#fly-bar`, section | the tool's own buttons, or a link with that tool's state | yes / link | all | Phones fold the panel when a dock opens (`sheetMin`). |
| `#trk-drop` | dragging a file over the window | yes | desktop | |
| embed code `<dialog>` | the share notice's "קוד להטמעה באתר", menu `#menu-embed` | yes | all | |

## Cards (all inside the explore panel)

`#pt-card`, `#wx-card`, `#ov-card`, `#pl-card`, `#moag-card`, `#mt-card`, `#re-info`, `#bld-info`,
`#pc-card`: each appears only after a map click in explore that hits its layer (or a
`buildings=p:` link reopening a parcel). "ניקוי" hides them all. None opens on a layer toggle.

## Notices (`notify` / `toast` in util.js, `#toast`)

One at a time, top centre; info 3.2 s, error 6 s, loading until replaced.

Answer an action the viewer just took (kept): copy confirmations, "הקישור הועתק" (with the embed
code button and `state.addShareNote`), downloads and recordings, file open results, snap and route
messages in flight and measure, compass follow, OVER layer added or capped, layer found by search,
time-lapse "כיביתי את ..." on play, computation failures.

Fire without a click (checked):
- `plugins.js` link consent: "בקישור יש שכבה מאתר אחר ... לטעון אותה?" on an `ext=` link. Kept:
  nothing loads without it, and it waits for the viewer.
- `profiles.js` "המפה הותאמה ל..." after a `?p=` link from a landing page. Kept: it answers the
  landing page's "open" button and fades after 3.2 s. Its text names the menu "מדריך", which
  should follow the menu's new name.
- `overlayers.js` "חלק משכבות OVER בקישור לא נטענו" and `satlayers.js` / `timelapse.js` service
  errors: kept, they say that a link or a running layer did not load.
- `tracks.js` "הקובץ מחוץ לתחום מודל הגבהים": only after opening a file.

No notice fires on a clean visit.
