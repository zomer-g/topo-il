# Modelling a bridge or an interchange in full, from its plan

Guy, 2027-01-01: every bridge modelled from a plan from now on is modelled with all its elements, and its card lets one move along the route and see the clear height at each place. Nothing is done again backwards: bridges whose plan gave only the heights of the road (`over_road_plan_levels`) keep them, and say "אין לנו נתונים על המרווח" with the order button.

## What is read

From the long sections, typical sections, the general arrangement and the structure sheets, for the bridge and for every road or railway that passes under it:

| element | where | value |
|---|---|---|
| `surface` | bridge and below | level on the axis, metres above sea level (a railway: top of the rail) |
| `underside` | bridge | level of the underside. Read at several places across the deck when the sheet gives them (`side`, metres from the axis, right is plus) |
| `depth` | bridge | from the road to the underside. Along the bridge, never one number for all of it unless the sheet shows a constant depth: then a row at each end and every 25 m, `calculated`, with the note |
| `fall_left`, `fall_right` | bridge and below | crossfall in %, from the axis outwards, minus goes down. Left and right as one goes up the stations |
| `edge_left`, `edge_right` | bridge and below | metres from the axis to the edge of the deck, or of the carriageway |
| `pier`, `abutment` | bridge | their stations, no value |
| `clearance` | below | a clear height that the plan writes, as written |

Rules:

- Every row names its sheet and says `read`, `calculated` (the note says from what) or `missing` (looked for and not there, no value).
- What is missing stays missing. The room of 6.7 m and 7.7 m that our estimate asks for (`bridgeheights.py`) and the thickness of the drawn deck are never used here.
- Stations of `surface`, `underside` and `depth` at most 25 m apart, since a road's line is a curve and only a straight line is drawn between readings. Crossfalls and edges at most 60 m. Farther apart there is no value between them.
- A point on the axis needs its place: the rows' coordinates are the plan's axis moved to WGS84, and must lie on the road in the aerial photo. Only what the photo shows built.
- Give the line below some 30 m past both edges of the deck.

## Where it goes

Rows are added to `data/roads/bridge_elements.geojson` in the OVER repo (one feature a row; `app/services/bridge_elements.py` checks them and makes the table `over_bridge_plan_elements`; while the file is empty there is no table). `osm_way` holds the OSM ways of the bridge, joined by `;`.

`server/bridgefull.py` here reads the table once a day and serves `/api/bridges/elements`. The road surfaces also go into the heights of the map's bridges (`levels()`), at the next weekly reckoning; do not add the same road to `over_road_plan_levels` too.

## How the clear height is worked out

- Every half metre along the line below and across its carriageway, the underside of the deck above that very point minus the surface there. At each place along the bridge (about a metre) the smallest across the lanes is kept, so the crossfalls of both decide.
- Without crossfalls or edges only the axis is compared, and the card says "על הציר" and what is missing.
- Shown rounded down to 0.1 m. A clear height written in the plan is shown as written, and named when it is smaller than ours.
- The card calls it "מרווח מתוכנן" and warns that it is not for planning the passage of a tall vehicle. Keep both.
- Real piers take the place of the illustrative ones in the picture. The drawn thickness of the deck is still an illustration.

## Trying it

An invented bridge, `tests/fixtures/bridge-elements.geojson` (plan "בדיקה", from `make_bridge_elements.py`), is read only when `BRIDGE_ELEMENTS_FILE` points at it. Rows of a plan of that name are dropped from what OVER answers. Tests: `python -m unittest tests.test_bridgefull`.

Not done: the same walk along a road that itself passes under a bridge.
