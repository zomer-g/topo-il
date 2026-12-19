# Flight tracking tool ("מעקב טיסות"): search fix and UX rework

2026-12-19. Tool: map mode `flt` in `static/js/aircraft.js`, panel `section[data-panel=flt]` in `static/index.html`.

## The search bug

Guy searched "4X-HSI" in past mode at 13:15 on 19.12 and got "0 מתאימים". The aircraft (hex 739584)
had flown that day 09:12 to 09:56 and 11:22 to 11:40 Israel time (the brief gave these in UTC, 07:12
and 09:22). The search only looked at the aircraft in the data the browser had loaded: in past mode
the three hour files around the time shown, in live mode the last snapshot. Anything outside those
hours could never be found.

Fix: a server route, `GET /api/aircraft/find?q=&t0=&t1=` (`server/aircraft.py` `find`), that searches
every recorded hour in the range (default the last 7 days, at most 9).

- Each hour gets a small index, one line per aircraft: hex, callsigns, registration, type, first and
  last time seen. About 150 lines of 40 bytes an hour, so 9 days are about 1 MB in memory.
- Past hours never change, so their index is written to storage once (`aircraft/idx/v1/YYYYMMDDHH.txt`).
  After a restart the search reads those small files, not the hour files. The current hour's index
  is updated by `_record` with every snapshot.
- A background thread indexes the last 8 days 20 s after start. A search that finds hours not
  indexed yet builds them for up to 6 s, then answers with `partial` (the count left), and the page
  asks again.
- Match: callsign or registration containing the text (dashes and spaces ignored), or an ICAO
  address starting with it (4 characters and more). A registration is also looked up in the
  Mictronics registry (`acdb.hex_of_reg`, a 50 ms scan), so an aircraft recorded without its
  registration is still found by it. Missing registration or type are filled from the registry.
- Answer per aircraft: hex, callsigns, registration, type, `spans` (each stretch it was seen, split at
  gaps over 20 minutes), `last`. Newest first, up to 40.

Checked on the copied recordings: "4X-HSI", "4XHSI", "HSI" and "739584" all find it in 20 to 300 ms,
with its 7 appearances over 18 and 19.12.

## UX findings (first-time user, computer and phone)

Screenshots before and after are in the session notes (`flights-ux-shots/`).

1. **Search is buried.** It sat under the whole replay block. On a phone it was below the fold: the
   panel opened on the long hint, the mode switch and the time controls. But search is the main way in.
2. **Too much text.** A three-line hint at the top, a two-line note under the search box, a status
   line about the recording rate, and a hint under the appearances. They say the same things.
3. **Two time controls for one value.** A `datetime-local` field (shown by the browser in US format,
   "12/19/2026 01:15 PM", on an English system) and a "שעה ביום" slider, then a third line that
   repeats the time. The slider runs right to left in the RTL page, so later is to the left.
4. **Player row.** "10 דק' אחורה" / "10 דק' קדימה" wrapped onto two lines around the play button, and
   the speed chips "פי 1 ... פי 300" did not say what they mean.
5. **After a pick nothing obvious happens** when the aircraft is not in the air at the time shown:
   the card says "not found at this time", and the day's appearances are further down.
6. **Empty states** blamed "שלוש השעות סביב הזמן המוצג", a detail of how the page loads data.
7. **The day's path** was good on the map (dashed, start and end marks), but the appearances were
   only in the card, below the photo and the registry details.
8. **The list of aircraft in view** said "היום שלו ›" on every row, which reads oddly in live mode.

## Plan (implemented)

- Order of the panel: title and one short line, then the search box with its results right under it,
  then the picked aircraft's card, then the time (now / another time with its player), then the
  list of aircraft in view, then "על ההקלטות".
- Search results come from the server: every aircraft recorded in the last 7 days (in past mode: the
  7 days up to the end of the day shown). Each row: callsign, registration and type, and when it was
  seen ("באוויר עכשיו", "היום 09:12 עד 09:56", "אתמול ...", "17.12 ..."). Local matches show at once
  while the server answers. A note when nothing matches names the range searched.
- A pick:
  - In the air now (live): the live card, and the map fits its day's path.
  - Not in the air now: switches to "זמן אחר" at its latest appearance, and says so plainly in the
    card ("לא באוויר עכשיו. מוצג מההופעה האחרונה שלו: היום 11:22"), with "חזרה לעכשיו".
  - Past mode: the replay moves to the appearance nearest the time shown (another day if needed).
  - The map fits the day's path once it arrives.
- The day's appearances come first in the card, right under the name, with the day's path and
  follow switches beside them; then the flight details, the photo and the registry.
- Time: one row with a date field (`type=date`, no AM/PM) and the time of day as a clickable value
  (typed exactly through numedit), one slider left to right with hour marks 00, 06, 12, 18, 24, and
  a player row left to right: "−10 דק'", play, "+10 דק'", then speed chips named by what they do
  ("זמן אמת", "פי 10", "דקה בשנייה", "5 דק' בשנייה").
- Text: the hint is one line; the long notes moved into "על ההקלטות"; the status line is short.
- Links: `flt=` keys unchanged (s, f, fo, w, p, x); old `air=` links with w, p, x, f or fo still open
  the tool.
