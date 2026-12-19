# Analysis workspace: UX audit and plan (2026-12-19)

What this is: a fresh look at `/analysis` as a first-time user would see it, on a computer and on a phone, with a plan to fix and improve it. Research only: no code was changed.

How it was looked at: the local preview signed in as `tester@example.com` (`XAUTH_DEV_EMAIL`), without `OVER_API_KEY` and without `DEEPSEEK_API_KEY`, so OVER layers ran on our local engine and the free question card was hidden. The free question was reviewed from the code (`static/js/analysis.js`, `server/ask.py`) only. Screenshots are in the shared notes folder, `analysis-ux-shots/` (01 to 11), next to this session's notes.

Tried: every ready recipe, the three area choices (whole country, map view, drawn polygon), the builder with a source, a nearness step and a group step, an OVER layer (GovMap shelters, 20,044 rows) with the waiting panel, the table and chart tabs, row clicks, the map key, the file count (a three-polygon GeoJSON), and the phone layout at 375 x 812.

## 1. Problems found, by severity

Severity: **S1** broken or gives a wrong picture; **S2** a first-time user gets stuck or misled; **S3** friction, inconsistency, too technical; **S4** polish.

### S1: broken or misleading

1. **Picking an OVER layer in the ready recipe "שכבה מגרסאות לעם: ספירה וסיכום" fails with an English JavaScript error.** The page shows "Cannot read properties of undefined (reading 'toLocaleString')" and does not run (shot 06).
   - Where: `static/js/analysis.js` `ovFields`, line 242, calls `num(d.placed)`. Since stage 2b `overtab.describe` (`server/overtab.py`) returns `rows` but no `placed`, so `num(undefined)` throws.
   - Why it matters: the one ready recipe for OVER's 1,500 layers breaks on every pick, also on prod (same code path, key or not). The fields list is still filled, so pressing "הרצה" by hand works, but nobody would guess that.

2. **The map shows only the first 2,000 rows in table order, so it can paint a false picture.** With the shelters layer (20,044 rows, no grouping) every point drawn sat in the north around Haifa (shot 08). The key says "(מוצגות 2,000 הראשונות)" only in small print, and the table header says "מוצגות 2,000 מתוך 20,044".
   - Where: `server/analysis.py` `MAX_OUT` (2,000 rows out), `drawMap` in `analysis.js` (`slice(0, 2000)`).
   - Why it matters: a map is read as "this is where things are". A cut by row order is a geographic bias, not a sample. The same applies to the builder's plain list (schools: 2,000 of 5,749).

3. **"מה יש באזור" draws a subset of its points with no key.** In a drawn area the table counted 1,259 frames + 1,296 schools + 82 verdicts (2,637), but the map got 1,282 points, in three colours that nothing explains (shot 04). `drawKey` returns early for `styled` results.
   - Where: `analysis.js` `drawKey` (`last.styled`), `server/analysis.py` `area_profile`.
   - Why it matters: the user cannot tell blue from brown from pink, or that most items are missing.

4. **A free-text town gives zero rows with no hint.** "מסגרות רווחה לפי סוג" with town "תל אביב" answers 0 rows; "תל אביב-יפו" answers 31. Same for "פסקי דין של המפקחים לפי שנה" and any typed town.
   - Where: recipe params of type `text` (`RECIPES` in `server/analysis.py`, `drawParams` in `analysis.js`).
   - Why it matters: an empty table reads as "there is nothing there", which is false.

5. **Stale text in the builder's nearness step.** Choosing an OVER area layer says "המרחק נמדד למרכז של כל אחד", but since 2026-12-18 area rows are measured from their edge (`_area_dist`).
   - Where: `static/js/anabuilder.js` line 380.
   - Why it matters: it tells the user the result means something it does not.

### S2: a first-time user gets stuck or misled

6. **The page has no clear starting point or order.** One long column: free question, then one dropdown mixing 8 ready recipes with "ניתוח משלכם", then the result, then "ספירה בתוך שכבה מקובץ", the admin card and the MCP card. Three ways to start (ask, pick, build) plus a fourth (file) hidden below the result. Nothing says what the data sources are before picking.
   - Where: `static/analysis.html`, `analysis.js` `init`.
   - Why it matters: people who arrive from a shared link or the menu do not know what the page can do, and the file count and MCP are found only by scrolling past a 184-row table.

7. **The recipe dropdown hides what each recipe is.** Titles only, in one `<select>`; the description shows after picking, and picking runs at once. Recipe names are long and similar ("פסקי דין של המפקחים לפי שנה" and "...על רישום מקרקעין, לפי יישוב").
   - Why it matters: choosing is trial and error, and each try costs a run.

8. **The builder's defaults lead to meaningless results.**
   - "קיבוץ וספירה" after a source of schools groups by "שם בית הספר" (each name is about one row), and after a nearness step it drops the nearness count, since group keeps only its own fields. The result was a map of "מספר" from 1 to 15 with no meaning (shot 05).
   - Where: `anabuilder.js` `newStep("group")` picks the first text field; there is also a dead duplicate line (line 140).
   - Why it matters: the builder is where people learn; a wrong default teaches the wrong thing.

9. **Builder steps do not read as sentences.** A nearness step shows "קרבה [כמה יש בטווח] מתוך [מסגרות רווחה...] בטווח [500 מ'] מתוכם רק לפי [(כולם)] וסכום של [(בלי)]". The words around the fields do not form a sentence, the source name is cut, and "(ועוד שדה: לא)" in group is hard to parse. Steps have no visible number and no short summary of what they produce.
   - Where: `anabuilder.js` `stepHtml`.

10. **"מה שמוצג במפה" does not follow the map.** The view is read once, at run time. After panning or zooming nothing says the result is for the old view, and the user must find "הרצה".
    - Where: `analysis.js` `run` (`map.getView()` only there).

11. **Long silent waits.** On first load and on recipe change the map pane is a blank grey box for 5 to 10 s while the embed loads, and the run waits for it, with no status (shots 03, 10). With the OVER recipe the field read took about 15 s with only "קורא את השכבה..." that was soon overwritten.
    - Where: `init` awaits `startMap()` before `run()`; `ovFields` status.

12. **The file count puts its result far from its controls and mixes with the recipe above.** The result appears in the result card above, while the status stays in the file card below, so the user must scroll up to see it. The recipe card still shows the previous recipe (shelters), the link stays on that recipe, and the status says "נספרו 3,715 נקודות ב-3 אזורים" when only 873 were inside the areas (3,715 is the bbox) (shot 09).
    - Where: `analysis.js` `countFile`, `status(...)` text.

13. **On phones the result starts more than a screen and a half below.** The map takes 40% of the height and the controls scroll under it in a 400 px window; the result card starts at 771 px of a 8,239 px scroll. After a run nothing scrolls to it (shots 10, 11).
    - Where: `analysis.css` phone block, `run`/`show` in `analysis.js`.

### S3: friction, inconsistency, too technical

14. **The embedded map carries the public map's own UI.** "כלים ושכבות" (the embed reader menu), the "מפה לעם ↗" brand and the 3D / roads / north buttons all show in the analysis map. The reader menu lets the user switch tools inside an analysis map, which does nothing useful here.
    - Where: `startMap` in `analysis.js`; the SDK `create` has no way to pass the embed link's `ui=0`.

15. **Technical words in the user's face.** "184 שורות, 265 אלפיות שנייה", the raw table id "govmap_417_bbd1243d_ece1cf3b" in the layer select until fields load, a field called "objectId" offered for grouping and sum, the waiting panel explaining which engine runs where ("גרסאות לעם לא מריץ את הניתוח הזה כרגע, ולכן השרת שלנו מעתיק..."), "השלבים של הניתוח" as raw JSON, and OVER titles shown as they come, with the long dash character between name and publisher (U+2014, which the site never uses).

16. **The "הרצה" and "מפה" buttons confuse.** Almost every change already runs by itself (400 ms in the builder, on change elsewhere), so "הרצה" looks needed when it is not, except after moving the map. "מפה" next to it hides the map, and on phones is replaced by the bar under the map.

17. **Row click flies to zoom 12 with no highlight on the map and no way back.** The point is not ringed, the rest of the result leaves the view, and there is no "show all" button (shot 02). The chart's bars do nothing on click.
    - Where: `mark` in `analysis.js`, `drawChart`.

18. **Map clutter.** 2,000 points with sizes and a label on each (`label: "_l"`) overlap into unreadable text at country zoom (shots 05, 08). The drawing outline uses the same pink as the verdicts' points, so it is hard to see while drawing.

19. **Result buttons wrap badly at mid widths.** "העתקת קישור", "שמירה", "CSV" on one row and "GeoJSON" alone below, at a 560 px panel (shot 01). Downloads and sharing have equal weight with no grouping.

20. **Copy link falls back to `window.prompt()`**, which the main map replaced with a notify field (mobile phase A). Saved analyses are listed inside the recipe card, under the run button, where they are easy to miss.

21. **The map key covers the map's south on computers and a third of the map on phones** (shots 01, 11), and cannot be folded.

22. **Inconsistent controls.** The OVER search field in the ready recipe is a small unstyled box on computers (`input[type=search]` has no desktop style), while selects are 38 px; the builder's own OVER searches are styled differently again.

### S4: polish

23. The label "ניתוח מוכן" stays above the dropdown when "ניתוח משלכם" is chosen. "מה יש באזור" on the whole country is titled "באזור". The wait clock shows "עברו 0:00." before anything has passed. The chart has no axis or unit line beyond the value's name. The steps `<ol>` numbers are hidden by the padding.

### What works well (keep it)

- Runs are fast once data is in (46 to 360 ms for built-in sources).
- The waiting panel for OVER copies (bar per layer, estimate, cancel) is clear about time.
- Colour ramps, the key's low and high, sizing by count, area outlines for towns.
- The sticky first column and tap sizes on phones; the split bar on computers.
- Everything is in the link; downloads are made in the browser; the file never leaves the browser.

## 2. Plan

Sizes: **XS** under an hour, **S** half a day, **M** one to two days, **L** three to five days.

### Phase 0: fix what is broken (done 2026-12-19, Guy's go-ahead)

Done on branch `claude/analysis-ux-fix0`: 0.1 (`placed` read only when present), 0.2 (the text now says the other layer's lines and areas count by their middle, and the rows' own areas are measured from their edge; the old text was half right, since only the row side moved to edges), 0.3 (server side: top rows when sorted, else spread evenly; table header and key say so), 0.4 (all points up to 8,000, each source's share spread evenly, a key row per source), 0.5 (`town_match`: loose match or a Hebrew error with the nearest names; no `<datalist>` yet), 0.6 (the count inside the areas). The rows the spread leaves out are still not in CSV; that stays with Guy's open question 2.

| # | Change | Files | Size |
|---|---|---|---|
| 0.1 | `ovFields`: read `placed` only when present (`d.placed != null`), say "N שורות" otherwise; or put `placed` back in `describe`. Also catch errors in `paramsChanged` with a Hebrew message, never `e.message` of a TypeError. | `static/js/analysis.js`, optionally `server/overtab.py` | XS |
| 0.2 | Fix the nearness text: area layers are measured from their edge, lines from their middle. | `static/js/anabuilder.js` | XS |
| 0.3 | Map cap: when rows are cut, draw a spread sample (every k-th row, or the top by the value when there is one) instead of the first 2,000, and say so in the key in plain words ("במפה 2,000 מתוך 20,044, נבחרו באקראי מכל הארץ"). Better: let the server return up to 2,000 table rows but a separate map set of up to 10,000 thinned points. | `server/analysis.py` (`present` or the run output), `static/js/analysis.js` `drawMap`, `drawKey` | S (sample in browser) / M (server map set) |
| 0.4 | Key for styled results ("מה יש באזור"): one row per source with its colour and how many are drawn. | `analysis.js` `drawKey`, `server/analysis.py` `area_profile` (send the colours) | XS |
| 0.5 | Town parameters: a `<datalist>` of town names from the source (or `settlements`), folded matching on the server (the `_tkey` loose key already exists), and when 0 rows come back say "לא נמצא יישוב בשם הזה" with the nearest names. | `server/analysis.py` (`town` filter through `_tkey`), `analysis.js` `drawParams` | S |
| 0.6 | File count status: count only what fell inside ("873 מסגרות בתוך 3 האזורים"), scroll to the result, and mark in the recipe card that the result shown is from the file. | `analysis.js` `countFile` | XS |

### Phase 1: quick fixes for clarity (done 2026-12-19, Guy's "תמשיך על פי תוכנית")

Done on branch `claude/analysis-ux-phase1`, taking the conservative answer wherever an open question touched it:
- 1.1: the status line says "N שורות." with the town note, no time. Naming the rows by their column ("184 יישובים") is left for 2.x, since plural nouns of OVER fields are not known.
- 1.2: a run no longer waits for the map; "המפה נטענת..." in the pane, the result drawn once the map is ready. "מה שמוצג במפה" alone waits for it (it needs the view).
- 1.3: a button "הרצה מחדש לאזור הזה" on the map after a move by the viewer, only in view mode and not for a file count. No rerun by itself (open question 4, conservative default). Moves the page makes (fit, a row click) are ignored for 5 s.
- 1.4: a row or chart bar click rings the mark (layer `sel`, SDK style `ring`), flies to zoom 11 for a point or fits an area (max zoom 13), and shows "כל התוצאות".
- 1.5: labels only from zoom 9.5 when there are over 60 marks (SDK style `labelMinzoom`); the drawn area outline is near black (#111827).
- 1.6: SDK option `chrome: false` (opt-in, open question 5): hides the "כלים ושכבות" button and the brand. The iframe address carries `bare=1`, so they never flash before hello; embed.js drops the key. Other embeds are unchanged. Documented in `docs/embed-sdk.md`.
- 1.7: id-like OVER columns (objectid, fid, oid) dropped; the layer select says "טוען את שם השכבה..." until the name is known; long dashes in OVER titles become ", " on the server (`overtab.title`); the waiting panel has one plain line, the why folded under "למה צריך לחכות?".
- 1.8: the result toolbar is copy link and save, then a "הורדה" menu (CSV, GeoJSON); copy link falls back to a field in the page, not `prompt()`; saved analyses are a card "הניתוחים שלי" at the top.
- 1.9: the key folds by its title "מקרא", folded at first on phones.
- 1.10: on phones a run from the button scrolls to the result, and a pill "לתוצאה ↓" shows while the result is below the panel's view (instead of a sticky bar).
- 1.11: the label above the recipe list follows the choice ("ניתוח מוכן" / "ניתוח משלכם"); search fields styled like the others; step numbers in the builder; the wait clock only after 3 s. The duplicate `newStep` line went in phase 0.
- Sampling stays as phase 0 left it (open question 2).

| # | Change | Files | Size |
|---|---|---|---|
| 1.1 | Status in plain words: "184 יישובים" (the name column's label), time only for admins or in a tooltip. | `analysis.js` `run` | XS |
| 1.2 | While the map loads: run without waiting for it (draw once it is ready), and show "המפה נטענת..." in the pane. | `analysis.js` `init`, `startMap`, `analysis.css` | S |
| 1.3 | "מה שמוצג במפה": after the map moves, a button on the map "הרצה מחדש לאזור הזה" (or re-run by itself after 800 ms of rest). Needs the SDK `move` event, which exists. | `analysis.js` | S |
| 1.4 | Row click: ring the chosen mark (a small `sel` layer through `addGeoJSON`), fly no closer than needed (fit with padding, or zoom 11 for points), and a "כל התוצאות" button on the map that fits the result again. Chart bars click like rows. | `analysis.js` `mark`, `drawChart` | S |
| 1.5 | Labels on the map only from a zoom where they fit, or only for the top 30 by value; drawing outline in a colour no source uses (black with white halo). | `analysis.js` `drawMap`, `drawArea`; maybe the SDK `addGeoJSON` options (`docs/embed-sdk.md`) | S |
| 1.6 | Hide the embed's own UI in the analysis map: an SDK option `ui: 0` (passed as the embed's `ui=v:0`) and `brand: false`. | `static/sdk/omap-embed.js`, `static/js/embed.js` / `embedmenu.js`, `docs/embed-sdk.md`, `analysis.js` | S |
| 1.7 | Plain wording: hide `objectId` and other id-like fields (`SKIP_COL`), never show a raw table id (show "טוען את שם השכבה..."), replace the long dash (U+2014) in OVER titles with ", ", the waiting panel's "why" folded under "למה צריך לחכות?" with one plain line on top ("קוראים את השכבה מגרסאות לעם פעם אחת. אחר כך היא שמורה 6 שעות."). | `analysis.js` `waitDraw`, `ovSearch`, `anabuilder.js`, `server/overtab.py` (`SKIP_COL`, title clean) | S |
| 1.8 | Result toolbar: "שיתוף" (copy link, save) and "הורדה ▾" (CSV, GeoJSON) as two groups; copy link uses an inline field instead of `prompt()`; saved analyses move to a "הניתוחים שלי" strip at the top of the page. | `analysis.html`, `analysis.js`, `analysis.css` | S |
| 1.9 | Map key folds to its title by a tap, starts folded on phones, sits in the corner that the result leaves empty. | `analysis.js` `drawKey`, `analysis.css` | XS |
| 1.10 | Phones: after a run, scroll the result card into view (only when the run came from a user action, not from the link); a sticky mini bar with the result title and "לראש" button. | `analysis.js`, `analysis.css` | S |
| 1.11 | Small fixes: the label above the dropdown follows the choice; `input[type=search]` styled on computers like the other fields; remove the duplicate line in `newStep`; show step numbers; "עברו" only after 3 s. | `analysis.js`, `anabuilder.js`, `analysis.css` | XS |

### Phase 2: deeper changes to the flow

Partly done 2026-12-19 on branch `claude/analysis-ux-phase2`, shaped by Guy's answer to question 1 (four audiences, see section 3):
- 2.1 done, with a town view added: `/analysis` with no `r=` opens a start screen. Under the free question and "הניתוחים שלי" come "מה רוצים לדעת?" (one line), "שאלות מעניינות" (eight cards with striking questions for the curious public; each is a link to a ready recipe or to a built recipe in `q`), "היישוב שלכם" (for authority and public-body staff: a town box with the settlements' names as suggestions and chips of big towns, opening the new recipe `town_profile`), "ניתוחים מוכנים" by subject (place, welfare, education, land and law, any OVER layer) with a tag of what each shows, and "בונים לבד" (the builder, counting in an OVER layer, counting inside your file) for journalists and researchers. A recipe shows the crumb "כל הניתוחים ‹ <title>". Cards and links open without a reload, and back and forward work (`openQuery`, `history.pushState`). On phones the map is hidden while the start screen shows. `RECIPES` gained no `group` or `icon`: the groups live in analysis.js (`READY`).
- `town_profile` (new): one town's welfare frames, schools (by their authority) and verdicts, places and pupils, per 1,000 residents next to the national rate, its points on the map with a key per source, a sentence on top, and links to the same town's ready recipes ("עוד על <town>"). The town is matched loosely (`town_match` on the settlements), so "קריית גת" and "תל אביב" work.
- 2.2 partly: the engine reports the rows left after each step (`counts`, local engine only, so not for recipes run at OVER: question 7 stays open), shown in the builder under the source and each step, and the steps box lists the steps as numbered Hebrew sentences with their counts (`anabuilder.sentences`, the JSON folded under it). The builder's controls are not rewritten as sentences, and the defaults are unchanged.
- 2.4 partly, page side only (a parallel session owns `server/ask.py`): the answer is a card with the question, the title, the explanation, "מה נבנה" as sentences, the OVER layers it uses, and "לשנות את השלבים" / "שאלה אחרת"; the questions of this page stay as chips "שאלות קודמות" that reopen a recipe without asking again (in the page only, question 6 conservative); four example questions as chips that fill the box and never send it (question 8: my own examples, not the benchmark's). The waiting text says what happens, with the seconds. Server-side stages are left for the session that owns `ask.py`.
- 2.5 done: a sentence above the table: how many rows, the highest, the lowest and the median of the value column (only the highest when the rows were cut by a sort), the total for counts, the peak year for a time chart, and a sentence per source for the town and area views.
- 2.7, conservative (question 5 open): the MCP card and the admin card are folded together in one `<details>` at the bottom ("עוד: חיבור ל-Claude..."), not moved to other pages.
- Not done yet: 2.3 (one layer picker) and 2.6 (phone tabs).

**2.1 A clear start screen (M).** Replace the single dropdown with a start view in three parts, all visible at once:
- "שאלו בשפה חופשית" (the free question, when on), one line.
- "ניתוחים מוכנים": cards, each with title, one-line description, the source names and a small icon of what it shows (table, map, time). Grouped by subject (welfare, education, land, any OVER layer, your own file). A click opens the recipe and runs it.
- "בונים לבד": a button into the builder, and "ספירה בתוך קובץ שלכם" as a card here, not a separate card at the bottom.
Once a recipe is open, the start view folds into a breadcrumb "ניתוחים ‹ <title>" with a way back. Files: `analysis.html`, `analysis.js` (`init`, `drawParams`), `analysis.css`, `server/analysis.py` (`RECIPES` gets `group` and `icon`). The catalogue already has `about`.

**2.2 The builder as sentences (M).** Each step a readable sentence with fields in it, numbered, with a one-line summary of what it leaves ("נשארו 5,749 בתי ספר" / "שורה לכל רשות, 255 שורות") from the run's own counts per step (the engine can return a count after each step cheaply). Examples:
- "לכל בית ספר, כמה [מסגרות רווחה] יש עד [500 מ'] ממנו"
- "רק שורות ש[זרם] [שווה ל] [ממלכתי]"
- "שורה אחת לכל [רשות], עם [מספר] ו[סכום] של [תלמידים]"
Better defaults: group by a town / authority / area field when there is one (the `/יישוב|רשות|עיר|שכונ|אזור/` test is already used in join), and after a nearness step add the sum (or average) of its count to the group by itself. Files: `static/js/anabuilder.js`, `server/analysis.py` (per-step counts in the run output), `analysis.js`, `analysis.css`.

**2.3 One layer picker everywhere (S to M).** Four separate OVER searches (ready recipe, builder source, nearness, "שיוך לשטח") each built differently, as a search box plus a select. Make one picker component: a search box with a live list under it (title, publisher, row count, geometry type icon, too big greyed with why), keyboard navigation, the last 5 layers used on top. Files: a new `static/js/anapick.js`, `analysis.js`, `anabuilder.js`.

**2.4 Free question as a conversation step, not a separate box (M).** Today the answer replaces the builder, shows title and explanation in one line, and the old recipe is lost. Proposal:
- Show progress as stages ("מחפש שכבות", "בודק מתכון", "מריץ") from the job's status rather than seconds only (`server/ask.py` can report the round it is in).
- Show the answer as a card above the result: the question, the explanation, and "מה נבנה" as the step sentences of 2.2, with "לשנות" (open in builder) and "שאלה אחרת".
- Keep the last few questions of this session in the page (not stored on the server, as today), so a person can go back.
- Example questions as chips under the box, taken from `server/ask_bench.py` cases that pass.
Files: `analysis.js` `askQ`, `server/ask.py` (job stage), `analysis.html`, `analysis.css`.

**2.5 Result explained in words (S to M).** Above the table, one plain sentence of what the result is and its top finding, built from the recipe: "ב-184 יישובים מעל 5,000 תושבים יש בממוצע 1.2 מסגרות רווחה לכל 1,000 תושבים. הכי הרבה: קרית ארבע (3.23)." Uses `out.show.value` and the rows; no AI needed. Files: `analysis.js`, maybe a helper in `server/analysis.py` `present`.

**2.6 Phone layout (M).** On phones, tabs at the top of the work area: "הגדרות", "תוצאה", "מפה", with the map full height in its tab, instead of a fixed 40% map over a long scroll. A run moves to "תוצאה"; a row's "במפה" moves to "מפה" on that row. Keeps the landscape side-by-side as it is. Files: `analysis.html`, `analysis.css`, `analysis.js` (the typing and map-bar code would shrink).

**2.7 Move rare things out of the main column (S).** The admin card (caps and the benchmark) to its own page `/analysis/admin`; the MCP card to a small "חיבור ל-Claude" item in the header menu or a footer link, opening a panel. Files: `analysis.html`, `analysis.js`, `app.py` (route, same sign-in), `static/css/analysis.css`.

### Phase 3: later, if use grows

- **3.1 Compare two areas or two years (L):** the same recipe for two areas side by side; needs `area_profile` per area and a two-column result.
- **3.2 Help in the page (S):** a short "איך זה עובד" with three examples and what each step means, linked from the builder's step buttons (the `ABOUT` texts exist but sit in `title` tooltips only, which phones never show).
- **3.3 Analytics without GA (S):** count, in memory like the embed stats, which recipes run, which steps are added and removed, and how often a run returns 0 rows or an error, so the next round of fixes is guided by use. Nothing per person.
- **3.4 Accessibility pass (S):** the table rows are clickable `tr`s without keyboard access; the chart is an SVG with only a label; the tabs lack arrow-key handling.

### Suggested order

Phase 0 at once (about a day in all). Then 1.1 to 1.4 and 1.6, which most change the first impression. Then 2.1 and 2.2 together, since the start screen and the readable builder are the core of "a first-time user can use this". 2.6 after them, so the phone layout is designed around the new parts.

## 3. Open questions for Guy

1. **Who is the page for first?** Journalists and researchers who know what they want (then the builder and OVER layers lead), or the public coming from a shared link (then ready recipes and plain sentences lead)? This decides the start screen order in 2.1. **Answered (Guy, 2026-12-19):** "גם עיתונאים, גם חוקרים, גם עובדי רשויות וגופים ציבוריים וגם סתם אנשים שמתעניינים באנקדוטות דאטה". So the start screen serves all four: question cards for the curious, the builder and the free question for journalists and researchers, the town view for authority and public-body staff.
2. **Map cap:** is it fine for the map to show a spread sample of a big result (with the key saying so), or should the server send more points to the map than to the table (more memory and bandwidth per run)?
3. **"מה שמוצג במפה":** re-run by itself after the map stops moving, or only offer a button? By itself is smoother but spends runs (30 a minute per person).
4. **The embedded map's own menu and brand:** hide them in the analysis map? That needs a small SDK option, which other sites would also get.
5. **Admin and MCP cards:** fine to move them out of the main column (own admin page, MCP in a header menu)?
6. **Free question history:** keep the last questions only in the page (lost on reload, as today), or in localStorage on this browser (never sent)?
7. **Per-step counts in the builder** need the engine to report row counts after each step, also from OVER's engine (`/api/analysis/run`). Is it worth asking OVER for that in its contract?
8. **Example questions:** may the free question box show fixed examples from the benchmark, as chips?
