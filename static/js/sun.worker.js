// Cast shadows from the terrain for a given sun position.
// Loaded into analysis.worker.js with importScripts, so it shares that
// worker's tile mosaic, projection helpers and handler table.
//
// The heights of the area (plus a margin, since a ridge outside the view can
// shade a valley inside it) are read once per area and kept, so a time-lapse
// only reruns the sweep below for each sun position.
//
// The sweep: parallel lines across the grid in the direction the light
// travels. Along each line we carry the height of the "shadow surface", the
// lowest height still lit: at every step it drops by step * tan(sun altitude),
// and any ground that rises above it lifts it to that ground. Ground below the
// surface is in a cast shadow. One pass over the grid, whatever the sun angle.
"use strict";

let sunGrid = null;   // { key, g, z, mpp, ox0, oy0, OW, OH }

async function sunArea(bounds, maxPx) {
  const key = bounds.map((v) => v.toFixed(6)).join(",") + "|" + maxPx;
  if (sunGrid && sunGrid.key === key) return sunGrid;
  const [w, s, e, n] = bounds;
  const lat = (s + n) / 2;
  let z = MAXZ;
  for (; z > 7; z--) {
    const a = lngLatToPx(w, n, z), b = lngLatToPx(e, s, z);
    if (Math.max(b[0] - a[0], b[1] - a[1]) <= maxPx) break;
  }
  const mpp = metersPerPx(lat, z);
  const a = lngLatToPx(w, n, z), b = lngLatToPx(e, s, z);
  // margin: a third of the view, at least 3 km and at most 600 px
  const pad = Math.min(600, Math.max(Math.ceil(3000 / mpp), Math.ceil(Math.max(b[0] - a[0], b[1] - a[1]) / 3)));
  const g = await mosaic(z, a[0] - pad, a[1] - pad, b[0] + pad, b[1] + pad);
  const ox0 = Math.floor(a[0]) - g.x0, oy0 = Math.floor(a[1]) - g.y0;
  const OW = Math.min(g.W - ox0, Math.ceil(b[0] - a[0])), OH = Math.min(g.H - oy0, Math.ceil(b[1] - a[1]));
  sunGrid = { key, g, z, mpp, ox0, oy0, OW, OH };
  return sunGrid;
}

function castShadows(G, az, alt) {
  const { W, H, data } = G.g;
  const out = new Uint8Array(W * H);
  const r = Math.PI / 180;
  // direction the light travels, in grid pixels (x east, y south)
  let dx = -Math.sin(az * r), dy = Math.cos(az * r);
  const major = Math.max(Math.abs(dx), Math.abs(dy));
  dx /= major; dy /= major;
  const drop = Math.hypot(dx, dy) * G.mpp * Math.tan(alt * r);   // metres per step
  const alongX = Math.abs(dx) >= Math.abs(dy);
  // steps along the major axis; lines start at every integer offset on the minor axis
  const N = alongX ? W : H, M = alongX ? H : W;
  const s = alongX ? dy : dx, sgn = (alongX ? dx : dy) > 0 ? 1 : -1;
  const reach = Math.ceil(Math.abs(s) * (N - 1));
  const c0 = s > 0 ? -reach : 0, c1 = s > 0 ? M - 1 : M - 1 + reach;
  for (let c = c0; c <= c1; c++) {
    let S = -Infinity;
    for (let k = 0; k < N; k++) {
      S -= drop;
      const m = Math.round(c + s * k);
      if (m < 0 || m >= M) continue;
      const q = sgn > 0 ? k : N - 1 - k;
      const i = alongX ? m * W + q : q * W + m;
      const h = data[i];
      if (h !== h) continue;            // no data: casts nothing, gets nothing
      if (h < S - 0.5) out[i] = 1;
      else S = h;
    }
  }
  return out;
}

async function sunShadow({ bounds, maxPx = 1400, az, alt }) {
  const G = await sunArea(bounds, maxPx);
  const { g, z, mpp, ox0, oy0, OW, OH } = G;
  const { W, data } = g;
  const cast = castShadows(G, az, alt);
  const r = Math.PI / 180;
  // sun vector (east, north, up) for the slopes turned away from it
  const se = Math.sin(az * r) * Math.cos(alt * r), sn = Math.cos(az * r) * Math.cos(alt * r), su = Math.sin(alt * r);
  const img = new ImageData(OW, OH), p = img.data;
  let nShade = 0, nAll = 0;
  for (let y = 0; y < OH; y++) {
    const gy = y + oy0;
    for (let x = 0; x < OW; x++) {
      const gx = x + ox0, i = gy * W + gx;
      const h = data[i];
      if (h !== h) continue;
      nAll++;
      let shade = cast[i] === 1;
      if (!shade && gx > 0 && gy > 0 && gx < W - 1 && gy < g.H - 1) {
        const dzE = (data[i + 1] - data[i - 1]) / (2 * mpp), dzN = (data[i - W] - data[i + W]) / (2 * mpp);
        if (-dzE * se - dzN * sn + su <= 0) shade = true;   // slope faces away from the sun
      }
      if (!shade) continue;
      nShade++;
      const j = (y * OW + x) * 4;
      p[j] = 22; p[j + 1] = 26; p[j + 2] = 62; p[j + 3] = 150;
    }
  }
  const tl = pxToLngLat(g.x0 + ox0, g.y0 + oy0, z), br = pxToLngLat(g.x0 + ox0 + OW, g.y0 + oy0 + OH, z);
  const canvas = new OffscreenCanvas(OW, OH);
  canvas.getContext("2d").putImageData(img, 0, 0);
  return {
    blob: await canvas.convertToBlob({ type: "image/png" }),
    coordinates: [[tl[0], tl[1]], [br[0], tl[1]], [br[0], br[1]], [tl[0], br[1]]],
    cellM: mpp, zoom: z, shadeFrac: nAll ? nShade / nAll : 0,
  };
}

handlers.sunShadow = (args) => sunShadow(args);
