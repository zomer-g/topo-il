# The view from the ground: walls, being inside a building, the compass

Developer notes for `static/js/walk.js`, `walkmath.js` and `glass.js` (change of 2026-12-31).

## Why it behaved badly near and inside buildings

- The distance from a wall was kept only in the walking direction. Walking along a wall brought the eye as near as 5 cm, and the camera's near plane (0.4 m) cut the wall open.
- Inside a building the eye was moved to just outside the wall looked at. In attached buildings that put it inside the neighbour (grey all round), and a small turn could jump it across the building.
- A viewer standing lower than the ground at the building's middle passed through its drawn walls; balconies and basements at eye level were not walls at all.
- A base-map building hidden under one of our models could still stop the walker.

## Now

- `walkmath.glide`: the walker has a body of 0.6 m that is pushed off every wall and slides along it, and takes narrow passages with 0.4 or 0.25 m when there is a way on.
- `walkmath.nearFor`: the near plane is 0.08 to 0.4 m by the free room round the eye.
- `readAround`: walls are taken at the height the building is really drawn at, with a model's balconies and basements (`bldmodels.extras`), without map buildings hidden under a model (`replaced`).
- The eye stays where the viewer stands. The building they are in (`S.in`, with a margin so it does not flip at the threshold) is drawn by `glass.js` (layer `x-walk-in`): a depth pass, one light tint (0.3) and its edges (0.55), faded over 260 ms. A model is left out of `x-bm-3d` meanwhile (`bldmodels.seeThrough`); a base-map building needs nothing hidden, since fill-extrusion does not draw walls from behind.
- `hideCovered` + `bldmodels.covers`: base-map parts standing inside a model whose `tw` is null (many Tel Aviv towers) are hidden while the view is from the ground.
- `release()` gives everything back.
- Compass: the map's north button, only while the view is from the ground. Key `C`, or "הצגת המצפן" in the panel; localStorage `topo-walk-compass` (1 / 0). On by default on computers, off on phones, where the button was never shown in this view.

Tests: `node tests/walk.mjs`.

## Known, not handled

- Walls stop someone coming from outside, so a building is entered from the point card, a link or a floor, not on foot.
- Outdoor stairs of the models are not climbed.
- The aerial photo on the ground is blurred from close up.

## Paragraph for CLAUDE.md (not added; waits for Guy)

> Ground view near and inside buildings (`docs/ground-view.md`): the walker has a 0.6 m body (`walkmath.glide`), the near plane follows the free room (`nearFor`), the building the viewer is in is drawn see-through by `glass.js` (`x-walk-in`), and the north button can be hidden there with `C` (localStorage `topo-walk-compass`).
