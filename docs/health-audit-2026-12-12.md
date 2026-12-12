# Health audit, 2026-12-12

A check of the live site, the server and the repos after a day of many features from many
sessions (rail and search layout, OVER pick speedups and cellular tags, place facts, aircraft
now with history, the takeoff/landing simulator, the IMS rain radar). Read only: nothing was
deployed, pushed or changed on prod.

## Fine

- **Sync.** Local `main` = `xhostd/main` = `8865109`, and prod runs that exact sha
  (`get_project`, `current_sha`). The JS prod serves under `/v/c1fd9ff855/` matches
  `git show HEAD:` byte for byte (main, aircraft, airsim, radar checked). `git diff --stat
  origin/main xhostd/main` is empty: GitHub has the same tree.
- **The ID document.** `docs/mot-application/` is untracked and in no commit of any branch
  (`git log --all -- docs/mot-application` is empty), so it is on neither remote.
- **Health.** Container #128 started 10:25 UTC, 0 restarts, 0 OOM kills, CPU 12% of the
  limit, 0 5xx in 24 h. Routing graph ready in 17 s, places index in 7 s. Four deploys today
  (09:40, 10:11, 10:18, 10:25 UTC).
- **Background jobs** (status endpoints):
  - aircraft: 15 adsb.lol calls in 19 min while watched, 0 errors, 27 of 41 tokens left.
  - radar: 2 list calls and 22 frame calls since start, 0 errors.
  - IMS: 77 stations. Netatmo: 37 stations from 100 calls per pass, every 20 min.
- **No call to an outside service per browser request.** Aircraft and radar are one shared
  server copy. Weather is the server's pass. OVER, Planetary Computer and GIBS go from the
  browser through the throttled protocols.
- **Aircraft storage** is tiny: about 2.2 KB gzipped per snapshot. That is about 0.5 MB a day
  from the recorder alone, at most about 1.1 MB a day with viewers (about 0.4 GB a year).
  Object storage holds 4.8 GB in all.
- **First load** (desktop, Haifa view):
  - 128 requests, 2.39 MB transferred (1.7 MB of it DEM WebP tiles).
  - 56 JS files: 605 KB transferred, 1.9 MB decoded. MapLibre alone is 270 KB / 1.0 MB.
  - DOMContentLoaded 3.7 s, JS heap 92 MB.
  - `procedures.json` (43 KB, not 5 MB) loads only when the simulator opens. The chart
    WebPs load only when the chart opens. The weather API is called only while its layer is on.
- **Smoke test.** All 15 tools-list entries were opened and clicked on the map with no console
  error or uncaught exception: ride, measure, section, flight, sim, air, sight, dominance,
  drainage, sun, real estate, buildings, time-lapse, 3D export, camera.
  - Aircraft: 49 aircraft, a poll every ~12 s, replay loads the hour files.
  - Simulator: ILS 12 loads, 3D layer present.
  - Radar: the newest frame, 10 min old, plus player and legend.
  - Place facts in Haifa: settlement, gush/helka and stat area, OVER answered in 0.33 s.
  - OVER pick "אתרי סלולר": geo-info in 0.49 s, MVT tiles in about 0.22 s each.
- **Embed** `/embed?m=air&rr=on:1&b=sat`: drops all three keys. No Esri, no GA, no
  adsb/radar data calls; only the two modules load. Its hosts are omap.org.il and openfreemap.
- **Phone** (375x812): the scale bar sits at the bottom left on the credits' line. The bottom
  nav and the search row are fine.
- **Hidden tabs.** Aircraft stops polling and drawing; radar skips its list timer.

## Broken or heavy (most important first)

1. **Memory peak 8.35 GB of the 8.59 GB limit** (`get_health`, last hour, which includes the
   10:25 deploy). The service uses `rollout: overlap`, so during a deploy two containers hold
   the routing graph (~700 MB), the places index and the /tmp copies of both (`/tmp` may count
   against memory) at once. There was no OOM, but the margin is about 3%. The per-container
   figure after a deploy is not exposed; this should be measured (for example a
   `/api/debug/rss` reading `resource.getrusage`) before more in-memory features are added.
2. **The AIP chart pages are live on prod.** `/static/aip/llbg-iac-08rnp.webp` answers 200,
   and the simulator's "chart page" button shows them. CLAUDE.md says the rights to show
   them are not cleared and Guy checks before any deploy. Guy needs to confirm this was
   cleared. If not, hide the chart button and keep the WebPs out of `static/`.
3. **Each process start refills the outside-service budgets.**
   - Aircraft: the token bucket starts full (`BURST`, 41) on every start. A deploy-heavy day
     with viewers can spend roughly 400 + 41 per deploy, plus the overlap minutes when both
     containers poll. Today that is up to about 560 against adsb.lol's ~500 a day.
   - Netatmo: every start runs a full pass at once (100 calls). With today's three deploys in
     15 minutes, the hour from 10:11 holds about 5 passes = ~500 calls, the hourly limit.
     One cell already got a 503 at 10:20.
   - Fix for both: keep the last pass time and the token count in storage (as the refresh
     token already is), and skip or shorten the first pass when the last one is recent.
4. **Slow tail.** p50 100 ms but p95 2.5 s, p99 26 s; 6.4% of 32,514 requests in 24 h over
   1 s. The logs carry no timings, so the slow leg is not known (likely tile Range reads
   from storage on a cold path, or large downloads). Adding the duration to the access log,
   or a timing middleware for /dem, /ortho and /trails, would show it.
5. **DEM tiles over the sea answer 404**, so every view of the coast logs red console errors
   (7 on a Haifa first load) and adds to the 4xx count (7,478 4xx in 24 h, 23%; most are
   probably aborted tile requests, which the platform also counts). Answering 204 for
   tiles outside the archive, as /trails does, would quiet it.
6. **Small ones:**
   - Aircraft "זמן אחר" opens one hour back (11:35 Israel time today), before the first
     recording (12:12), so the first thing it shows is "אין הקלטה". It should open on the
     newest recorded time when the hour is empty.
   - `/robots.txt` answers 404 (22 a day, crawlers). `/.well-known/assetlinks.json` too
     (37 a day, harmless).
   - `airsim.js`, `aircraft.js` and `radar.js` are imported by main.js on every load
     (17 + 12 + about 6 KB gzipped). That is cheap, but they could be dynamic imports like
     the data they fetch.
   - The weather layer refreshes every 5 min even in a hidden tab. It only reads our own
     cached endpoint, so this is harmless.

## Repo housekeeping (report only, nothing deleted)

- 28 worktrees under `.claude/worktrees/`. Most are on branches already merged into main,
  for example `ims-rain-radar-6c80b7`, `mobile-ux-fix`, `flight-*`, `measure`, `ux-unify`.
- Not merged: `claude/bold-gould-e0db82`, `claude/flight-bugs-5b5f1e`, `over-ideas`,
  `over-layers`, `pensive-merkle`, `popup-cleanup`, `public-audit`, `moag-proto-github`,
  `public-snapshot`, and the remote `origin/claude/beautiful-mccarthy-c5d4y4`.
  Merged ones can go with `git worktree remove` + `git branch -d`.
- Untracked files in the main folder:
  - Two demo videos (164 MB and 67 MB, `docs/demo-video/tools/*.mp4`).
  - `docs/mot-application/`: email, form, PDF with an ID number.
  - Three notes: `neighbourhood-labels.md`, `over-request-2026-12-07.md`,
    `rest-layers-options.md`.
  - None is ignored, so one `git add -A` would commit the ID form. Adding
    `docs/mot-application/` and the mp4s to `.git/info/exclude` (local, not pushed) closes
    that; it was not done here.

## Proposed fixes

1. Measure per-container memory, and consider `rollout` other than overlap or a smaller
   footprint (mmap the graph npz, keep the places SQLite on disk, not in /tmp if that is RAM).
2. Guy: confirm the AIP chart rights, or hide the chart pages.
3. Persist the aircraft tokens and the Netatmo last-pass time in storage; skip the start pass
   when recent.
4. Log request durations; then chase the p99.
5. 204 for out-of-archive DEM and ortho tiles.
6. Replay opens on the newest recording; add `robots.txt`.
7. Exclude `docs/mot-application/` and the demo mp4s locally; prune merged worktrees.
