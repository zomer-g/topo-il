# Brand: "מפה לעם" (was "טופו ישראל")

Guy's request (2026-12-06): rename the site to "מפה לעם", give it a domain, and give it the colours of his
site "גרסאות לעם" (OVER, https://www.over.org.il, repo `C:\Users\zomer\CLAUDE CODE\Ckan versions`).
The internal project name stays `topo-il` (xhostd project, git repos, localStorage keys, link keys).

## 1. The brand reference: "גרסאות לעם"

Confirmed as OVER: its `<title>` is "מאגרי מידע ממשלתיים במעקב, גרסאות לעם", the manifest name is
"גרסאות לעם", and the live CSS (`/assets/index-*.css`, read 2026-12-06) has the same tokens as
`frontend/src/index.css` in the repo. The comment there calls it the "לעם family canonical palette"
(shared with Ocoi and Ocal), so "מפה לעם" joins that family.

### Palette (light)

| Token | OVER name | Hex | Use |
|---|---|---|---|
| brand / chrome | `--primary-800`, `--chrome-bg` | `#044E66` | header bar, theme-color, logo tile |
| accent (key brand) | `--primary-700`, `--fill-brand` | `#065B76` | buttons, links, active items, focus ring |
| brand deep | `--primary-900`, `--chrome-bg-deep` | `#003647` | footer |
| brand light | `--primary-50` | `#E8F5F9` | hover and selected tints, info boxes |
| brand ramp | `--primary-100..600` | `#CCEBF3 #9CD9EA #68C4DE #38AED0 #1094B8 #0A7A9A` | charts, decoration (`#9CD9EA` = snow on the logo) |
| page background | `--bg` | `#F6F6F6` | page behind cards (about, help) |
| surface | `--surface` | `#FFFFFF` | cards, panels |
| surface 2 | `--surface-2` | `#F1F5F9` | inset boxes, segmented controls, table heads |
| text | `--text` | `#111827` | body text |
| muted text | `--text-muted` | `#464F5E` | hints, secondary text |
| border | `--border` | `#E5E7EB` | lines and dividers |
| success / warning / danger | `--success --warning --danger` | `#0F5A2A #833909 #992C2C` | OVER's status colours (topo-il keeps its own, see below) |

Shape and type: radius 8 px for buttons and cards (topo-il keeps its 10 to 14 px, which suits floating map
panels), 3 px focus ring, font **Rubik** (Heebo as fallback), weights 300 to 700.

### Dark variant (OVER only, for reference)

`--bg #0B1519`, `--surface #122229`, `--surface-2 #182F38`, `--text #EAF2F4`, `--text-muted #A9BEC6`,
`--border #2A424C`, chrome `#0E2833` / `#113543` / deep `#081C24`; the brand ramp inverts, so the accent
becomes `#8FD5EA` with ink `#05222C` on it. topo-il has no dark theme; if one is added, use these.

### Logo

OVER's favicon is a stack of pages in plain blue (`#2563eb`), not in its own palette, and its header has
the name in white on `#044E66`. "מפה לעם" follows the header: the name in white on a `#044E66` tile, with
the existing mountain glyph in white and a `#9CD9EA` snow cap. Same glyph in the favicon and app icons.

## 2. How the palette maps onto topo-il

All in `static/css/app.css` `:root` unless noted. Map content (contours, hillshade, route colours, pins,
legends, layer ramps, chart lines, the A/B dots) is unchanged.

| topo-il variable / spot | Before | After |
|---|---|---|
| `--accent` (buttons, active nav item, active tool, chips, sliders, checkboxes, focus) | `#1f7a4d` green | `#065B76` |
| `--accent-2` (hover, tool chip, tips) | `#e8f3ed` | `#E8F5F9` |
| `--fg` | `#1d2420` | `#111827` |
| `--muted` | `#5f6b64` | `#464F5E` |
| `--line` | `#e3e7e4` | `#E5E7EB` |
| `--soft`, and the old hard-coded `#f1f4f2` (segmented controls, tool tiles, cards) | greenish greys | `#F1F5F9` (`--surface-2`) |
| new `--brand`, `--brand-deep` | | `#044E66`, `#003647` |
| `.brand` (logo chip, top start corner) | white chip, green glyph | `#044E66` chip, white name and glyph |
| focus ring | 2 px | 3 px `--accent` (WCAG 2.4.13) |
| links in panel text (`.fine a`, `.panel-foot a`) | browser blue | `--accent` |
| toast, dial ticks, grip, progress track, input borders | greenish greys | neutral slate greys |
| file drop overlay | green wash | `rgba(6,91,118,.18)` |
| about / help pages | green header, `#f6f4ef` page | `#044E66` header, `#F6F6F6` page, same tokens |
| `theme-color`, manifest | `#1f7a4d`, `#f6f4ef` | `#044E66`, `#F6F6F6` |
| font | system UI | Rubik, self-hosted (`static/css/fonts.css`, `static/fonts/`, 45 KB for Hebrew and Latin), so no request to Google and the privacy text stays true |

Kept on purpose: `--danger`, `--ok-*`, `--warn-*` (they already pass AA and carry meaning on the map
panels); the green start dot and red end dot (they match the pins on the map).

### Contrast (WCAG 2.1, computed)

| Pair | Ratio | AA |
|---|---|---|
| white on `#065B76` (buttons, active nav) | 7.59 | pass (AAA) |
| white on `#044E66` (logo chip, page header) | 9.18 | pass (AAA) |
| `#065B76` on white (links, ghost buttons) | 7.59 | pass (AAA) |
| `#065B76` on `#E8F5F9` (ghost button hover) | 6.82 | pass |
| `#111827` on `#E8F5F9` (hover rows, tool chip) | 15.93 | pass |
| `#464F5E` on white / on `#F1F5F9` | 8.27 / 7.55 | pass (AAA) |
| `#065B76` focus ring on white / `#F1F5F9` | 7.59 / 6.93 | pass (3:1 needed) |
| white on `#111827` (toast) | 17.74 | pass |

The old green accent gave white text only about 5.4:1, so this is also a small accessibility gain.

RTL: nothing in the layout changed; the nav rail stays on the start (right) side on computers and the
bottom bar on phones. Rubik has full Hebrew coverage. Checked in the preview at 1280x800 and 375x812.

## 3. Domain options

Checked 2026-12-06 with whois (ISOC-IL for .il, Verisign for .com/.net, PIR for .org) and DNS. ISOC-IL's
whois started answering empty after about ten queries (rate limit), so the .il results below come from the
first answers plus DNS (NXDOMAIN): confirm on the registrar's search page before buying. Prices are
typical yearly prices in USD from price comparison sites; Israeli registrars (LiveDNS, Box, Domain The Net,
etc.) charge roughly the same in shekels. Do not buy anything here: purchases are Guy's.

| # | Domain | Available? | Approx. price / year | Registrar | Notes |
|---|---|---|---|---|---|
| 1 | **mapalaam.org.il** | free (whois "no data", NXDOMAIN) | ~$27-55 | any ISOC-IL accredited registrar (LiveDNS, Box, Domain The Net) | Recommended. `.org.il` says public, non-commercial, like the site. One word, easy to type. |
| 2 | mapa-laam.org.il | free | ~$27-55 | same | Hyphen reads better ("mapa la-am") but is harder to say out loud. Good second, can redirect to #1. |
| 3 | mapalaam.co.il | free | ~$25-30 | same | Commercial-looking suffix for a non-commercial site. |
| 4 | mapalaam.il | free per DNS (NXDOMAIN); whois was rate-limited | ~$30-60 | same | Short, but `.il` second level is newer and less familiar to Israeli users. |
| 5 | mapalaam.com | free | ~$10.5 | Cloudflare Registrar (at cost), Porkbun | Cheap insurance against squatting; redirect to #1. |
| 6 | mapalaam.org | free | ~$10-11 | Cloudflare Registrar, Porkbun | Same, international audience. |
| 7 | mapa-laam.com | free | ~$10.5 | Cloudflare, Porkbun | Only if #2 is chosen. |
| 8 | mapalaam.net | free | ~$11-12 | Cloudflare, Porkbun | Low value. |
| 9 | maps.org.il | free (as of the first whois pass) | ~$27-55 | ISOC-IL registrar | Generic and valuable, but not the brand name. |
| 10 | mapa.org.il | **taken** (since 2007, parked at LiveDNS) | | | Not available. |
| 11 | laam.org.il | free | ~$27-55 | ISOC-IL registrar | A family domain for all the "לעם" sites (`mapa.laam.org.il`, `versions.laam.org.il`...). A bigger decision than this site. |
| 12 | **mapa.over.org.il** (or `map.over.org.il`) | Guy already owns over.org.il (Cloudflare DNS) | free | none | The "parallel to the version site" option: a subdomain of the OVER domain. Costs nothing and ties the two sites together, but the name "מפה לעם" does not appear in it. |

About the parallel name: OVER's domain is the English brand "OVER", not a transliteration of "גרסאות לעם",
so a strict parallel would be an English short brand. A subdomain of over.org.il (#12) is the closest
parallel and could serve as a free extra address that redirects to the main one.

**Recommendation at the time:** `mapalaam.org.il`, plus `mapalaam.com` as a redirect.

**Chosen (Guy, 2026-12-06): `omap.org.il`** ("O" as in OVER, so it sits next to over.org.il, octopus.org.il,
ocoi.org.il). Registered at InterSpace (internic.co.il) on 2026-12-06, valid to 2027-12-06.

## 4. The domain on xhostd (done 2026-12-06)

Set up like Guy's other domains: registrar InterSpace, DNS on Cloudflare (account zomerg, Free plan),
records "DNS only" as xhostd asks.

| Where | What |
|---|---|
| Internic portal, "DNS שינוי" | nameservers `naya.ns.cloudflare.com`, `zod.ns.cloudflare.com` (were `ns1/ns2.sitesdepot.com`) |
| Cloudflare zone `omap.org.il` | `CNAME omap.org.il -> cname.xhostd.app` (DNS only, flattened at the apex) |
| | `CNAME www.omap.org.il -> cname.xhostd.app` (DNS only) |
| | `TXT _xhost.omap.org.il` and `TXT _xhost.www.omap.org.il`: xhostd verification tokens |
| xhostd | `add_custom_domain(project="topo-il", environment="prod", domain=...)` for `omap.org.il` and `www.omap.org.il` |

Then `add_custom_domain(..., verify=True)` for each, once the .il registry publishes the delegation
(ISOC updates its zone periodically; Cloudflare says up to 24 hours). HTTPS is issued at verification.
Keep the routing records grey-cloud: proxying them makes verify fail with `dns_proxied`.
`XHOSTD_DOMAINS` changes at the next deploy; topo-il does not check the Host header, so the domain
works without a deploy. The old address `topo-il-zomerg.xhostd.app` keeps working.

## 5. Rename checklist

Done on branch `claude/bold-gould-e0db82`:

- [x] `static/index.html`: `<title>`, logo text, `theme-color`, `apple-mobile-web-app-title`, Open Graph
  `og:site_name` / `og:title` / `og:description` / `og:locale` (new; there were none)
- [x] `static/about.html`: title, description, heading, first paragraph ("מפה לעם (לשעבר טופו ישראל)" so
  people and search engines connect the two names)
- [x] `static/help.html`: title, description, the KML paragraph
- [x] `static/manifest.webmanifest`: name, short_name, description (new), colours
- [x] Video credits drawn on recordings: `flight.js`, `timelapse.js` ("מפה לעם · ...")
- [x] KML/GPX writers: KML title and description (`flightfiles.js`), GPX `creator="mapa-laam"`
  (`flightfiles.js`, `ride.js`, `tracks.js`)
- [x] Download file names: `mapa-laam-flight.*`, `mapa-laam-route.gpx`, `mapa-laam-section.png/.csv`,
  `mapa-laam-sentinel-*`, `mapa-laam_<crs>_...` (3D export), STL header (`meshexport.js`); the 3D export
  header now names `location.origin` instead of the hard-coded xhostd address
- [x] Icons: `favicon.svg`, `favicon.ico`, `icon-32/192/512.png`, `apple-touch-icon.png` redrawn in `#044E66`
- [x] `README.md` title, `CLAUDE.md` note

Kept unchanged on purpose (old links, files and settings keep working):

- Link keys and the whole URL format (`state.js`), localStorage keys (`topo-recent-tools`,
  `topo-layer-sets`, `topo-tools-hint`, `mouse-style`, ...)
- KML `ExtendedData` name `topo-il-flight` and the GPX namespace
  `https://topo-il-zomerg.xhostd.app/ns/flight/1` (`flightfiles.js`): they identify the data on re-open,
  and a namespace URI is a name, not an address that must resolve
- xhostd project, git repos, storage paths, `pipeline/` User-Agent strings, code comments

Done on 2026-12-06 (domain verified, both certificates ready):

- [x] Redirect: `canonical_host` middleware in `app.py` answers 301 to `https://omap.org.il<path>?<query>`
  when the Host (or X-Forwarded-Host) is in `REDIRECT_HOSTS` (default `topo-il-zomerg.xhostd.app`,
  `www.omap.org.il`), for GET/HEAD of the page routes only (`/`, `/about`, `/help`). `/api`, `/dem`,
  `/ortho`, `/tiles`, `/download`, `/upload`, `/static`, `/v` stay served on every host. Browsers keep the
  `#map=` fragment across a redirect, so shared links keep their camera. `CANONICAL_HOST` overrides the target.
- [x] Link preview: `<link rel="canonical">`, `og:url`, `og:type`, `og:image` (`/static/og.jpg`, 1200x630,
  about 125 KB, well under WhatsApp's ~300 KB limit), `og:image:alt` and `twitter:card` on the three pages.
  The image is built by `pipeline/12_og_image.py` from the v3 DEM tiles (Judean hills and the Dead Sea,
  hillshade with a hypsometric tint, brand panel in Rubik). WhatsApp caches a preview per URL, so a link
  shared before the change can keep its old (empty) preview for a while.
- [x] Google Analytics 4: account Z-G, property "מפה לעם", measurement ID `G-TRY95KSB35`, loaded by
  `static/js/analytics.js` (see below). Privacy policy on the about page updated to match.

Still to do:

- [ ] `pipeline/upload_tiles.py` default `TOPO_BASE` can move to the new domain (the old one keeps working)
- [ ] Netatmo app name "topo-il weather stations" (cosmetic, at dev.netatmo.com)
- [ ] GitHub repo description (the repo name `topo-il` can stay)
- [ ] Optional: "אתר אחות של גרסאות לעם" line on the about page, and a link back from OVER

### Analytics

`static/js/analytics.js` (index, about, help; not main.js) loads gtag only off localhost, and not at all
when the browser sends Do Not Track or Global Privacy Control, or after the about page opt-out button
(localStorage `topo-no-ga`, which also clears the `_ga` cookies). It sends `page_location` as origin plus
path only, without the query and `#map=` hash, and `page_referrer` without its query, so no places,
routes or files from a link reach Google. Google signals and ad personalisation are off. Stream settings:
page views on page load only (history-based off, since the link is rewritten with `replaceState` all the
time), site search off, form interactions off, scrolls and outbound clicks on. Custom events by click
delegation: `nav_open` (`item` = data-nav), `share`, `tool_open` (`tool` = data-mode or data-act),
`file_download` (`file_name`, the DEM download). To see them as dimensions, register `item`, `tool` and
`file_name` as event-scoped custom dimensions in GA (Admin, Custom definitions).

SEO: the site has had a short life under the xhostd address, so there is little ranking to lose. A
permanent (301) redirect passes what there is; keep it for at least a year. OVER's own API answers CORS
with `*`, so the OVER layers, prices and building data keep working from the new domain without changes.
