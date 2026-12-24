// Drainage analysis: fill depressions, resolve flats, D8 flow directions and
// flow accumulation over a DEM mosaic; then the stream network, basins,
// divides and the catchment above a clicked point.
// Loaded into analysis.worker.js with importScripts, so it shares that
// worker's tile mosaic, projection helpers and handler table.
"use strict";
(() => {
  // D8 neighbours: E, SE, S, SW, W, NW, N, NE (y grows southwards)
  const DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1];
  const DL = [1, Math.SQRT2, 1, Math.SQRT2, 1, Math.SQRT2, 1, Math.SQRT2];
  const OUT = 8, NONE = 255;      // flows off the grid / not assigned yet
  let S = null;                   // the last computed grid
  const FIX_CELL = 300;           // m: in larger cells the canals and reservoirs are left out
  // metres from a cell to the one its water goes to (a neighbour, or farther by canal crossing or in a reservoir)
  function stepM(i, d, W, rowM) {
    const y = (i / W) | 0, dx = Math.abs(d % W - i % W), dy = Math.abs(((d / W) | 0) - y);
    return (dx <= 1 && dy <= 1 ? (dx && dy ? Math.SQRT2 : 1) : Math.hypot(dx, dy)) * rowM[y];
  }

  // binary min-heap of cell indices keyed by elevation
  function heap(cap) {
    const k = new Float32Array(cap), v = new Int32Array(cap);
    let n = 0;
    return {
      size: () => n,
      push(i, z) {
        let j = n++;
        while (j > 0) { const p = (j - 1) >> 1; if (k[p] <= z) break; k[j] = k[p]; v[j] = v[p]; j = p; }
        k[j] = z; v[j] = i;
      },
      pop() {
        const top = v[0], z = k[--n], i = v[n];
        let j = 0;
        for (;;) {
          let c = 2 * j + 1;
          if (c >= n) break;
          if (c + 1 < n && k[c + 1] < k[c]) c++;
          if (k[c] >= z) break;
          k[j] = k[c]; v[j] = v[c]; j = c;
        }
        k[j] = z; v[j] = i;
        return top;
      },
    };
  }

  // breadth-first distance (1 at the seeds) over cells that pass `ok`
  function bfs(seeds, dist, W, H, ok) {
    let cur = seeds, d = 1, max = 0;
    for (const c of cur) dist[c] = 1;
    while (cur.length) {
      max = d;
      const nxt = [];
      for (const c of cur) {
        const cx = c % W, cy = (c - cx) / W;
        for (let k = 0; k < 8; k++) {
          const nx = cx + DX[k], ny = cy + DY[k];
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const ni = ny * W + nx;
          if (!dist[ni] && ok(ni, c)) { dist[ni] = d + 1; nxt.push(ni); }
        }
      }
      cur = nxt; d++;
    }
    return max;
  }

  // ---------- canals and reservoirs (the Golan) ----------
  // The surface alone is wrong where canals carry water from one basin to another and
  // reservoirs stop it. FIX holds plugins/data/golan-water.geojson (pipeline/33_golan_water.py):
  // canals to follow (u "route", points in the order of the flow, some continued by a schematic
  // link), four chutes that cross over the Keshet canal ("cross") and reservoirs where the flow
  // ends. The rules are those of the Nature and Parks Authority's guide to the layers.
  let FIX = null;
  handlers.drainageFix = ({ features }) => {
    const pick = (k) => features.filter((f) => f.properties.k === k);
    const next = new Map(pick("l").map((f) => [f.properties.from_id, f.geometry.coordinates]));
    const line = (f) => ({ id: f.properties.id, pts: f.geometry.coordinates });
    FIX = {
      routes: pick("c").filter((f) => f.properties.u === "route").map((f) => ({ ...line(f), to: f.properties.to_id, pts: f.geometry.coordinates.concat(next.get(f.properties.id) || []) })),
      cross: pick("c").filter((f) => f.properties.u === "cross").map(line),
      sinks: pick("r").filter((f) => f.properties.st).map((f) => ({ id: f.properties.id, rings: f.geometry.coordinates })),
    };
    const all = [...FIX.routes.flatMap((c) => c.pts), ...FIX.sinks.flatMap((r) => r.rings[0])];
    FIX.bbox = [Math.min(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[0])), Math.max(...all.map((p) => p[1]))];
  };
  const inRings = (rings, x, y) => {
    let r = false;
    for (const R of rings) for (let i = 0, j = R.length - 1; i < R.length; j = i++)
      if ((R[i][1] > y) !== (R[j][1] > y) && x < (R[j][0] - R[i][0]) * (y - R[i][1]) / (R[j][1] - R[i][1]) + R[i][0]) r = !r;
    return r;
  };
  // the cells under a line, each sharing a side with the next: over a diagonal step water would
  // slip across the canal. A path that comes back to a cell drops the loop between.
  function cellPath(pts) {
    const c = [], at = new Map();
    const push = (x, y) => {
      const k = x + "," + y;
      if (at.has(k)) { for (const q of c.splice(at.get(k) + 1)) at.delete(q[0] + "," + q[1]); return; }
      at.set(k, c.length); c.push([x, y]);
    };
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 20));
      for (let k = 0; k <= n; k++) {
        const x = Math.floor(ax + (bx - ax) * k / n), y = Math.floor(ay + (by - ay) * k / n), l = c[c.length - 1];
        if (l && l[0] !== x && l[1] !== y) push(x, l[1]);
        push(x, y);
      }
    }
    return c;
  }
  // cells in topological order, and their number: fewer than the valid cells means a loop
  function topo(down, valid, order) {
    const N = down.length, indeg = new Int32Array(N);
    for (let i = 0; i < N; i++) if (down[i] >= 0) indeg[down[i]]++;
    let h = 0, t = 0;
    for (let i = 0; i < N; i++) if (valid[i] && !indeg[i]) order[t++] = i;
    while (h < t) { const d = down[order[h++]]; if (d >= 0 && --indeg[d] === 0) order[t++] = d; }
    return t;
  }
  // Changes `down` in place; returns the reservoirs as [{ id, cell, rings (grid pixels) }],
  // or null when the area has none of it. crossings: also carry the chutes over the canal.
  // direct: send the end of a canal straight to its reservoir. In cells of 100 m and more the
  // ground between the two is lost, and the water would turn back to the canal in a loop.
  // A canal that leads to another canal then ends at the first cell they share.
  function engineer({ W, H, z, x0, y0, valid, rowA, rowM, nValid }, down, { crossings, direct }) {
    const px = (pts) => pts.map(([a, b]) => { const p = lngLatToPx(a, b, z); return [p[0] - x0, p[1] - y0]; });
    const cell = (x, y) => x >= 0 && y >= 0 && x < W && y < H && valid[y * W + x] ? y * W + x : -1;
    const sinks = [], jobs = [];
    for (const r of FIX.sinks) {
      const rings = r.rings.map(px), xs = rings[0].map((p) => p[0]), ys = rings[0].map((p) => p[1]), cs = [];
      for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(H - 1, Math.max(...ys)); y++)
        for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= Math.min(W - 1, Math.max(...xs)); x++)
          if (valid[y * W + x] && inRings(rings, x + 0.5, y + 0.5)) cs.push([x, y]);
      if (!cs.length && direct && FIX.routes.some((c) => c.to === r.id)) {   // smaller than a cell
        const q = [Math.floor((Math.min(...xs) + Math.max(...xs)) / 2), Math.floor((Math.min(...ys) + Math.max(...ys)) / 2)];
        if (cell(...q) >= 0) cs.push(q);
      }
      if (!cs.length) continue;
      const mx = cs.reduce((s, q) => s + q[0], 0) / cs.length, my = cs.reduce((s, q) => s + q[1], 0) / cs.length;
      let o = cs[0], bd = Infinity;
      for (const q of cs) { const d = (q[0] - mx) ** 2 + (q[1] - my) ** 2; if (d < bd) { bd = d; o = q; } }
      sinks.push({ id: r.id, cell: o[1] * W + o[0], rings });
      jobs.push(cs.map((q) => q[1] * W + q[0]));
    }
    const stop = (dn) => jobs.forEach((cs, n) => { for (const c of cs) dn[c] = sinks[n].cell; dn[sinks[n].cell] = -1; });
    let base = null;       // the area draining to every cell without the canals, to find where the chutes meet the canal
    if (crossings) {
      const dn = down.slice(), order = new Int32Array(nValid);
      stop(dn);
      const n = topo(dn, valid, order);
      base = new Float32Array(W * H);
      for (let q = 0; q < n; q++) { const i = order[q]; base[i] += rowA[(i / W) | 0]; if (dn[i] >= 0) base[dn[i]] += base[i]; }
    }
    const paths = new Map(FIX.routes.map((c) => [c.id, cellPath(px(c.pts))]));
    let used = 0;
    for (const c of FIX.routes) {
      let cp = paths.get(c.id);
      const into = direct && (paths.get(c.to) || (FIX.cross.some((q) => q.id === c.to) && paths.get("C0")));
      if (into) {     // it ends where it meets the canal it leads to (Keshet, for one that would cross it)
        const on = new Set(into.map(String)), k = cp.findIndex((q) => on.has(String(q)));
        if (k >= 0) cp = cp.slice(0, k + 1);
      }
      let on = false;
      // the last cell keeps its own direction; a next cell outside the area is a way out
      for (let i = 0; i < cp.length - 1; i++) {
        const a = cell(...cp[i]);
        if (a >= 0) { down[a] = cell(...cp[i + 1]); on = true; }
      }
      if (on) used++;
      const end = cell(...cp[cp.length - 1]), t = direct && sinks.find((q) => q.id === c.to);
      if (t && end >= 0) down[end] = t.cell;
    }
    stop(down);
    if (crossings) {
      const keshet = new Set((paths.get("C0") || []).map((q) => cell(...q)).filter((i) => i >= 0));
      for (const c of FIX.cross) {
        const p = px(c.pts), a = p[0], b = p[p.length - 1], mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        let from = -1;
        if (c.id === "C8") {   // the canal C7 brings the water to this one
          const cp = (paths.get("C7") || []).map((q) => cell(...q));
          for (const i of cp) if (i >= 0 && !keshet.has(i)) from = i;
        } else {
          const y = Math.floor(my);
          if (y < 0 || y >= H) continue;
          const r = 160 / rowM[y], R = Math.ceil(r);
          for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
            const X = Math.floor(mx) + dx, Y = y + dy, i = cell(X, Y);
            if (i < 0 || Math.hypot(X + 0.5 - mx, Y + 0.5 - my) > r || keshet.has(i) || !keshet.has(down[i])) continue;
            if (from < 0 || base[i] > base[from]) from = i;
          }
        }
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (from < 0 || !len) continue;
        let to = -1;           // the lower end, or the first cell past the canal in the same direction
        for (let k = 0; k < 40; k++) {
          to = cell(Math.floor(b[0] + (b[0] - a[0]) / len * k * 0.5), Math.floor(b[1] + (b[1] - a[1]) / len * k * 0.5));
          if (to < 0 || !keshet.has(to)) break;
        }
        if (to >= 0 && to !== from && !keshet.has(to)) down[from] = to;
      }
    }
    return used || sinks.length ? { sinks, canals: used } : null;
  }

  // keepS: compute a grid without making it the current one (for the whole catchment)
  async function compute({ bounds, polygon, water, maxPx = 1100, keepS = false, fix = false }, progress) {
    const t0 = Date.now();
    const [w, s, e, n] = bounds;
    let z = MAXZ, a, b;
    for (;; z--) {
      a = lngLatToPx(w, n, z); b = lngLatToPx(e, s, z);
      if (z <= 6 || Math.max(b[0] - a[0], b[1] - a[1]) <= maxPx) break;
    }
    progress(0.03);
    const g = await mosaic(z, a[0], a[1], b[0], b[1]);
    progress(0.3);
    const { W, H } = g, N = W * H, raw = g.data;
    // The DEM marks every lake as no-data (blue byte 1), reservoirs too, which would
    // end the river there (the Sorek at the Beit Zayit dam). Holes inside the area
    // smaller than 3 km2 are filled at the height of their lowest rim cell, so the
    // flow crosses them, as it crosses the small lakes of the base map. The sea,
    // the edge of the survey and big lakes stay no-data.
    {
      const cellKm2 = metersPerPx(pxToLngLat(0, g.y0 + H / 2, z)[1], z) ** 2 / 1e6, maxCells = 3 / cellKm2;
      const seen = new Uint8Array(N), st = new Int32Array(N), comp = [];
      for (let i0 = 0; i0 < N; i0++) {
        if (seen[i0] || !Number.isNaN(raw[i0])) continue;
        let n = 0, sp = 0, edge = false, rim = Infinity;
        comp.length = 0;
        st[sp++] = i0; seen[i0] = 1;
        while (sp) {
          const c = st[--sp], cx = c % W, cy = (c - cx) / W;
          comp.push(c); n++;
          if (cx === 0 || cy === 0 || cx === W - 1 || cy === H - 1) edge = true;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = cx + dx, ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            const ni = ny * W + nx;
            if (!Number.isNaN(raw[ni])) { if (raw[ni] < rim) rim = raw[ni]; continue; }
            if (!seen[ni]) { seen[ni] = 1; st[sp++] = ni; }
          }
        }
        if (!edge && n <= maxCells && rim < Infinity) for (const c of comp) raw[c] = rim;
      }
    }
    // sea and large lakes from the basemap are no-data: the coarser DEM
    // tiles carry invented heights over water, and water is where flow ends
    if (water && water.length) {
      const c = new OffscreenCanvas(W, H), ctx = c.getContext("2d");
      for (const rings of water) {
        ctx.beginPath();
        for (const ring of rings) ring.forEach(([lng, lat], i) => {
          const p = lngLatToPx(lng, lat, z);
          i ? ctx.lineTo(p[0] - g.x0, p[1] - g.y0) : ctx.moveTo(p[0] - g.x0, p[1] - g.y0);
        });
        ctx.fill("evenodd");
      }
      const m = ctx.getImageData(0, 0, W, H).data;
      for (let i = 0; i < N; i++) if (m[i * 4 + 3] >= 128) raw[i] = NaN;
    }
    const dem = new Float32Array(raw);
    if (polygon) {
      const c = new OffscreenCanvas(W, H), ctx = c.getContext("2d");
      ctx.beginPath();
      polygon.forEach(([lng, lat], i) => {
        const p = lngLatToPx(lng, lat, z);
        i ? ctx.lineTo(p[0] - g.x0, p[1] - g.y0) : ctx.moveTo(p[0] - g.x0, p[1] - g.y0);
      });
      ctx.closePath(); ctx.fill();
      const m = ctx.getImageData(0, 0, W, H).data;
      for (let i = 0; i < N; i++) if (m[i * 4 + 3] < 128) dem[i] = NaN;
    }
    const valid = new Uint8Array(N);
    let nValid = 0;
    for (let i = 0; i < N; i++) if (!Number.isNaN(dem[i])) { valid[i] = 1; nValid++; }
    if (nValid < 64) throw new Error("אין נתוני גובה באזור");
    const rowM = new Float32Array(H), rowA = new Float32Array(H);
    for (let y = 0; y < H; y++) { rowM[y] = metersPerPx(pxToLngLat(0, g.y0 + y + 0.5, z)[1], z); rowA[y] = rowM[y] ** 2; }

    // 1. fill depressions: priority flood from the edges, with a FIFO queue
    //    for the cells inside pits (Barnes, Lehman & Mulla 2014)
    const F = new Float32Array(dem), closed = new Uint8Array(N), hp = heap(N), pit = new Int32Array(N);
    let ph = 0, pt = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!valid[i]) continue;
      let edge = x === 0 || y === 0 || x === W - 1 || y === H - 1;
      for (let k = 0; !edge && k < 8; k++) if (!valid[i + DY[k] * W + DX[k]]) edge = true;
      if (edge) { hp.push(i, F[i]); closed[i] = 1; }
    }
    while (hp.size() || ph < pt) {
      const c = ph < pt ? pit[ph++] : hp.pop();
      const cz = F[c], cx = c % W, cy = (c - cx) / W;
      for (let k = 0; k < 8; k++) {
        const nx = cx + DX[k], ny = cy + DY[k];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx;
        if (closed[ni] || !valid[ni]) continue;
        closed[ni] = 1;
        if (F[ni] <= cz) { F[ni] = cz; pit[pt++] = ni; } else hp.push(ni, F[ni]);
      }
    }
    progress(0.45);

    // 2. D8: steepest descent; cells on the edge with no lower neighbour flow out
    const dir = new Uint8Array(N).fill(NONE);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!valid[i]) continue;
      const z0 = F[i];
      let best = 0, bk = NONE, edge = false;
      for (let k = 0; k < 8; k++) {
        const nx = x + DX[k], ny = y + DY[k];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) { edge = true; continue; }
        const ni = ny * W + nx;
        if (!valid[ni]) { edge = true; continue; }
        const d = (z0 - F[ni]) / DL[k];
        if (d > best) { best = d; bk = k; }
      }
      dir[i] = bk !== NONE ? bk : edge ? OUT : NONE;
    }

    // 3. flats (common here: the DEM is a TIN of 5 m contours, so valley floors
    //    and filled pits are level). Barnes, Lehman & Mulla 2014: on each flat,
    //    a gradient towards its outlets plus a gradient away from the higher
    //    ground around it, so flow runs down the middle of the flat.
    const low = [], high = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!valid[i]) continue;
      const flat = dir[i] === NONE;
      for (let k = 0; k < 8; k++) {
        const nx = x + DX[k], ny = y + DY[k];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx;
        if (!valid[ni]) continue;
        if (!flat && dir[ni] === NONE && F[ni] === F[i]) { low.push(i); break; }
        if (flat && F[ni] > F[i]) { high.push(i); break; }
      }
    }
    const label = new Int32Array(N);
    let nl = 0;
    for (const c0 of low) {
      if (label[c0]) continue;
      label[c0] = ++nl;
      const st = [c0], zc = F[c0];
      while (st.length) {
        const c = st.pop(), cx = c % W, cy = (c - cx) / W;
        for (let k = 0; k < 8; k++) {
          const nx = cx + DX[k], ny = cy + DY[k];
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const ni = ny * W + nx;
          if (valid[ni] && !label[ni] && F[ni] === zc) { label[ni] = nl; st.push(ni); }
        }
      }
    }
    const inFlat = (ni, c) => label[ni] === label[c] && dir[ni] === NONE;
    const away = new Int32Array(N), towards = new Int32Array(N), flatH = new Int32Array(nl + 1);
    // away-from-higher, per flat (each flat's own maximum distance)
    {
      const seeds = high.filter((i) => label[i]);
      bfs(seeds, away, W, H, inFlat);
      for (let i = 0; i < N; i++) if (away[i] > flatH[label[i]]) flatH[label[i]] = away[i];
    }
    bfs(low, towards, W, H, inFlat);
    const M = (i) => 2 * towards[i] + (away[i] ? flatH[label[i]] - away[i] : 0);
    let nFlat = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!valid[i] || dir[i] !== NONE) continue;
      nFlat++;
      if (!label[i]) { dir[i] = OUT; continue; }
      const mi = M(i);
      let best = 0, bk = NONE;
      for (let k = 0; k < 8; k++) {
        const nx = x + DX[k], ny = y + DY[k];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx;
        if (label[ni] !== label[i]) continue;
        const d = (mi - M(ni)) / DL[k];
        if (d > best) { best = d; bk = k; }
      }
      dir[i] = bk !== NONE ? bk : OUT;
    }
    progress(0.7);

    // where every cell's water goes: the neighbour it drains to, -1 out of the area. Canals
    // and reservoirs change it, and may send water to a cell that is not a neighbour.
    const down = new Int32Array(N).fill(-1);
    for (let i = 0; i < N; i++) if (valid[i] && dir[i] < 8) down[i] = i + DY[dir[i]] * W + DX[dir[i]];
    const order = new Int32Array(nValid);
    let qt = -1, eng = null;
    if (fix && FIX && rowM[H >> 1] <= FIX_CELL && w < FIX.bbox[2] && e > FIX.bbox[0] && s < FIX.bbox[3] && n > FIX.bbox[1]) {
      const plain = down.slice(), grid = { W, H, z, x0: g.x0, y0: g.y0, valid, rowA, rowM, nValid };
      for (const how of [{ crossings: true }, {}, { direct: true }]) {
        eng = engineer(grid, down, how);
        qt = topo(down, valid, order);
        if (qt === nValid) break;
        down.set(plain); eng = null; qt = -1;     // a loop: again without the crossings, then with direct ends, then without any of it
      }
    }
    if (qt < 0) qt = topo(down, valid, order);

    // 4. accumulation and longest upstream flow path, in topological order
    const acc = new Float32Array(N), L = new Float32Array(N);
    for (let i = 0; i < N; i++) if (valid[i]) acc[i] = rowA[(i / W) | 0];
    for (let q = 0; q < qt; q++) {
      const i = order[q], d = down[i];
      if (d < 0) continue;
      acc[d] += acc[i];
      const l = L[i] + stepM(i, d, W, rowM);
      if (l > L[d]) L[d] = l;
    }
    // cells that send their water past their neighbours, by the cell it goes to
    const far = new Map();
    if (eng) for (let i = 0; i < N; i++) {
      const d = down[i];
      if (d < 0 || (Math.abs(d % W - i % W) <= 1 && Math.abs(((d / W) | 0) - ((i / W) | 0)) <= 1)) continue;
      if (far.has(d)) far.get(d).push(i); else far.set(d, [i]);
    }
    // final outlet of every cell (to tell main divides from minor ones)
    const root = new Int32Array(N);
    for (let q = qt - 1; q >= 0; q--) { const i = order[q], d = down[i]; root[i] = d >= 0 ? root[d] : i; }
    progress(0.85);

    let area = 0;
    for (let i = 0; i < N; i++) if (valid[i]) area += rowA[(i / W) | 0];
    const st = { z, x0: g.x0, y0: g.y0, W, H, raw, dem, valid, down, far, sinks: eng ? eng.sinks : [], acc, L, order: order.subarray(0, qt), root, rowM, polygon: !!polygon };
    if (!keepS) S = st;
    const tl = pxToLngLat(g.x0, g.y0, z), br = pxToLngLat(g.x0 + W, g.y0 + H, z);
    return { W, H, z, cellM: rowM[H >> 1], areaKm2: area / 1e6, flatFrac: nFlat / nValid, ms: Date.now() - t0,
             fix: eng && { canals: eng.canals, sinks: eng.sinks.length },
             bbox: [tl[0], br[1], br[0], tl[1]], ...(keepS ? { st } : {}) };
  }

  // ---------- geometry helpers ----------
  const toLL = (px, py) => { const p = pxToLngLat(S.x0 + px, S.y0 + py, S.z); return [+p[0].toFixed(6), +p[1].toFixed(6)]; };
  // drop points on straight runs, then round the D8 staircase with Chaikin
  function smooth(pts, iters = 2) {
    if (pts.length < 3) return pts;
    const closed = pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1];
    let p = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      const a = p[p.length - 1], b = pts[i], c = pts[i + 1];
      if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) !== 0) p.push(b);
    }
    p.push(pts[pts.length - 1]);
    for (let it = 0; it < iters; it++) {
      if (p.length < 3) break;
      const q = closed ? [] : [p[0]];
      for (let i = 0; i < p.length - 1; i++) {
        const a = p[i], b = p[i + 1];
        q.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
      }
      if (closed) q.push(q[0]); else q.push(p[p.length - 1]);
      p = q;
    }
    return p;
  }
  // chain unit cell edges (pairs of lattice vertex ids) into polylines
  function chain(E, VW) {
    const m = E.length / 2, adj = new Map(), used = new Uint8Array(m), lines = [];
    for (let e = 0; e < m; e++) for (const v of [E[2 * e], E[2 * e + 1]]) {
      let l = adj.get(v); if (!l) adj.set(v, (l = [])); l.push(e);
    }
    const walk = (v, e) => {
      const line = [v];
      for (;;) {
        used[e] = 1;
        const w = E[2 * e] === v ? E[2 * e + 1] : E[2 * e];
        line.push(w);
        const es = adj.get(w);
        if (es.length !== 2) break;
        const nx = es[0] === e ? es[1] : es[0];
        if (used[nx]) break;
        v = w; e = nx;
      }
      return line;
    };
    for (const [v, es] of adj) if (es.length !== 2) for (const e of es) if (!used[e]) lines.push(walk(v, e));
    for (let e = 0; e < m; e++) if (!used[e]) lines.push(walk(E[2 * e], e));
    return lines.map((l) => l.map((v) => [v % VW, Math.floor(v / VW)]));
  }
  const lineFeat = (pts, props, iters) => ({ type: "Feature", properties: props,
    geometry: { type: "LineString", coordinates: smooth(pts, iters).map((p) => toLL(p[0], p[1])) } });
  const sig = (v) => +v.toPrecision(3);
  async function png(img) {
    const c = new OffscreenCanvas(img.width, img.height);
    c.getContext("2d").putImageData(img, 0, 0);
    return c.convertToBlob({ type: "image/png" });
  }
  const corners = (x0, y0, x1, y1) => {
    const tl = pxToLngLat(S.x0 + x0, S.y0 + y0, S.z), br = pxToLngLat(S.x0 + x1, S.y0 + y1, S.z);
    return [[tl[0], tl[1]], [br[0], tl[1]], [br[0], br[1]], [tl[0], br[1]]];
  };

  // ---------- streams, basins and divides for the given thresholds ----------
  // hierarchy colours: one hue per main system, darker downstream, lighter
  // at each rank upstream; siblings of a rank differ slightly
  const HUES = [210, 25, 130, 350, 275, 45, 175, 320];
  const LIGHT = [0, 30, 45, 58, 69, 78];
  function hsl(h, s, l) {
    s /= 100; l /= 100;
    const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
    return [f(0), f(8), f(4)];
  }
  const hex = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
  const jitter = (id) => ((Math.imul(id, 2654435761) >>> 0) % 3) - 1;
  const PALETTE = [[78, 121, 167], [242, 142, 43], [89, 161, 79], [225, 87, 89], [176, 122, 161], [237, 201, 72], [118, 183, 178], [156, 117, 95]];
  async function network({ streamKm2, basinKm2, hier = false, level = 2 }) {
    if (!S) throw new Error("אין חישוב");
    const { W, H, valid, down, acc, order, root } = S, N = W * H;
    const thr = streamKm2 * 1e6, Tb = Math.max(thr, basinKm2 * 1e6);
    const cx = (i) => i % W + 0.5, cy = (i) => Math.floor(i / W) + 0.5;

    // Basin hierarchy (Hack / Gravelius order). Every system leaving the area
    // is rank 1. Going upstream, the main stem follows the inflow with the
    // largest drainage area and keeps its rank; any other tributary draining
    // at least Tb starts a branch one rank down; smaller inflows are direct
    // drainage of the stem they join. Systems smaller than Tb get rank 0.
    const bestUp = new Int32Array(N).fill(-1);
    for (const i of order) {
      const d = down[i];
      if (d < 0) continue;
      if (bestUp[d] < 0 || acc[i] > acc[bestUp[d]]) bestUp[d] = i;
    }
    const rank = new Uint8Array(N), br = new Int32Array(N), brArea = [0], perRank = new Array(12).fill(0);
    const stem = new Uint8Array(N);   // on the main stem of its branch (not a small inflow)
    for (let q = order.length - 1; q >= 0; q--) {
      const i = order[q], d = down[i];
      if (d < 0) {
        if (acc[i] >= Tb) { rank[i] = 1; br[i] = brArea.push(acc[i]) - 1; perRank[1]++; stem[i] = 1; }
        continue;
      }
      if (!rank[d]) continue;
      if (bestUp[d] !== i && acc[i] >= Tb && rank[d] < 250) {
        rank[i] = rank[d] + 1; br[i] = brArea.push(acc[i]) - 1; stem[i] = 1;
        if (rank[i] < perRank.length) perRank[rank[i]]++;
      } else { rank[i] = rank[d]; br[i] = br[d]; stem[i] = stem[d] && bestUp[d] === i; }
    }
    S.rank = rank;

    // streams: Strahler order, then one line per link (source or junction to the next junction)
    const ord = new Uint8Array(N), cnt = new Int32Array(N), up = new Int32Array(N);
    for (const i of order) if (acc[i] >= thr && down[i] >= 0) up[down[i]]++;
    let maxOrd = 0;
    for (const i of order) {
      if (acc[i] < thr) continue;
      const o = ord[i] === 0 ? 1 : cnt[i] >= 2 ? ord[i] + 1 : ord[i];
      ord[i] = o;
      if (o > maxOrd) maxOrd = o;
      const d = down[i];
      if (d >= 0) {
        if (o > ord[d]) { ord[d] = o; cnt[d] = 1; } else if (o === ord[d]) cnt[d]++;
      }
    }
    const streams = [], streamStart = [];
    let streamLen = 0;
    for (const i of order) {
      if (acc[i] < thr || up[i] === 1) continue;
      const pts = [[cx(i), cy(i)]];
      let c = i;
      for (;;) {
        const d = down[c];
        if (d < 0) break;
        streamLen += stepM(c, d, W, S.rowM);
        pts.push([cx(d), cy(d)]);
        if (up[d] !== 1) break;
        c = d;
      }
      if (pts.length > 1) { streams.push(lineFeat(pts, { o: ord[i], h: stem[i] ? rank[i] : 0, a: sig(acc[c] / 1e6) }, 2)); streamStart.push(i); }
    }

    // basin labels, a "dim" flag (direct drainage of a higher-rank stem, shown
    // fainter) and divide edges, each with its rank (1 = between main systems)
    const lab = new Int32Array(N), dim = new Uint8Array(N), VW = W + 1;
    let key = lab, depth = null, labs = null;   // colour key: the basin, or in the hierarchy its main system
    const Ebyrank = [];
    const edge = (lv, a, b) => (Ebyrank[lv] || (Ebyrank[lv] = [])).push(a, b);
    let nb = 0;
    if (hier) {
      // lab_j: the rank-j branch whose catchment holds the cell, 0 when the
      // cell drains straight into a stem of a higher rank
      labs = [];
      for (let j = 1; j <= level; j++) {
        const l = new Int32Array(N);
        for (let q = order.length - 1; q >= 0; q--) {
          const i = order[q], r = rank[i];
          if (r < j) continue;
          l[i] = r === j ? br[i] : l[down[i]];
        }
        labs.push(l);
      }
      depth = new Uint8Array(N);
      for (let i = 0; i < N; i++) {
        for (let j = level; j >= 1; j--) if (labs[j - 1][i]) { lab[i] = labs[j - 1][i]; depth[i] = j; break; }
      }
      key = labs[0];
      const lvOf = (i, j) => { for (let v = 0; v < level; v++) if (labs[v][i] !== labs[v][j]) return v + 1; return 0; };
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (!rank[i]) continue;
        if (x < W - 1 && rank[i + 1]) { const v = lvOf(i, i + 1); if (v) edge(v, y * VW + x + 1, (y + 1) * VW + x + 1); }
        if (y < H - 1 && rank[i + W]) { const v = lvOf(i, i + W); if (v) edge(v, (y + 1) * VW + x, (y + 1) * VW + x + 1); }
      }
      nb = perRank.slice(1, level + 1).reduce((a, b) => a + b, 0);
    } else {
      // by size: the catchment of every link of the network at the basin threshold
      const upB = new Int32Array(N);
      for (const i of order) if (acc[i] >= Tb && down[i] >= 0) upB[down[i]]++;
      for (const i of order) {
        if (acc[i] < Tb) continue;
        if (!lab[i]) lab[i] = ++nb;
        const d = down[i];
        if (d >= 0 && upB[d] === 1) lab[d] = lab[i];
      }
      for (let q = order.length - 1; q >= 0; q--) {
        const i = order[q];
        if (acc[i] >= Tb) continue;
        lab[i] = down[i] >= 0 ? lab[down[i]] : 0;
      }
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x, a = lab[i];
        if (!a) continue;
        if (x < W - 1 && lab[i + 1] && lab[i + 1] !== a) edge(root[i] !== root[i + 1] ? 1 : 3, y * VW + x + 1, (y + 1) * VW + x + 1);
        if (y < H - 1 && lab[i + W] && lab[i + W] !== a) edge(root[i] !== root[i + W] ? 1 : 3, (y + 1) * VW + x, (y + 1) * VW + x + 1);
      }
    }
    // neighbouring basins get different colours (greedy)
    const nbr = new Map();
    const link = (a, b) => {
      if (!a || !b || a === b) return;
      (nbr.get(a) || nbr.set(a, new Set()).get(a)).add(b);
      (nbr.get(b) || nbr.set(b, new Set()).get(b)).add(a);
    };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (x < W - 1) link(key[i], key[i + 1]);
      if (y < H - 1) link(key[i], key[i + W]);
    }
    const col = new Map();
    const nCol = hier ? HUES.length : PALETTE.length;
    // largest systems pick first, so the main ones get the first hues
    const keys = [...nbr.keys()];
    if (hier) keys.sort((a, c) => brArea[c] - brArea[a]); else keys.sort((a, c) => a - c);
    for (const b of keys) {
      const taken = new Set([...nbr.get(b)].map((x) => col.get(x)));
      let c = 1;
      while (taken.has(c) && c < nCol) c++;
      col.set(b, c);
    }
    const img = new ImageData(W, H), p = img.data;
    const shade = new Map();   // hierarchy colour per basin label
    for (let i = 0; i < N; i++) {
      if (!lab[i]) continue;
      let rgb;
      if (hier) {
        rgb = shade.get(lab[i]);
        if (!rgb) {
          const jt = depth[i] > 1 ? jitter(lab[i]) : 0;
          rgb = hsl(HUES[(col.get(key[i]) || 1) - 1] + jt * 9, 58, LIGHT[depth[i]] + jt * 4);
          shade.set(lab[i], rgb);
        }
      } else rgb = PALETTE[(col.get(lab[i]) || 1) - 1];
      const j = i * 4;
      p[j] = rgb[0]; p[j + 1] = rgb[1]; p[j + 2] = rgb[2]; p[j + 3] = dim[i] ? 110 : 255;
    }
    // streams take their system's hue: stems dark by rank, small inflows paler
    if (hier) streams.forEach((f, n) => {
      const i = streamStart[n], sys = key[i];
      if (!sys) return;
      const hue = HUES[(col.get(sys) || 1) - 1], h = f.properties.h;
      f.properties.c = hex(h ? hsl(hue, 70, 18 + 7 * (h - 1)) : hsl(hue, 45, 40));
    });
    const divides = [];
    Ebyrank.forEach((E, lv) => { if (E) for (const l of chain(E, VW)) divides.push(lineFeat(l, { lv }, 2)); });
    return {
      streams: { type: "FeatureCollection", features: streams },
      divides: { type: "FeatureCollection", features: divides },
      basins: await png(img), coordinates: corners(0, 0, W, H),
      nBasins: nb, perRank: perRank.slice(1, 7), maxOrder: maxOrd, streamKm: streamLen / 1000,
    };
  }

  // ---------- the catchment above a point ----------
  // the catchment above a point, on the current grid or on grid T. Synchronous up to
  // the PNG, so a grid swapped in for T is back before anything else can run.
  async function catchment(args, T) {
    const S0 = S;
    if (T) S = T;
    let r;
    try { r = catchSync(args); } finally { S = S0; }
    if (r.outside) return r;
    r.fill = await png(r.img);
    delete r.img;
    return r;
  }
  // minAcc: snap to the nearest cell draining at least this many m2 (the same channel
  // traced on a finer grid), instead of the nearest stream
  // nearM: within this distance the largest channel wins (a click on a river takes the
  // river, not a gully beside it); past it, the nearest stream up to snapM
  function catchSync({ lng, lat, streamKm2, snapM = 80, nearM = 0, minAcc = 0 }) {
    if (!S) throw new Error("אין חישוב");
    const { W, H, valid, down, far, sinks, acc, L, dem, raw, rowM } = S;
    const p = lngLatToPx(lng, lat, S.z);
    let x = Math.floor(p[0] - S.x0), y = Math.floor(p[1] - S.y0);
    if (x < 0 || y < 0 || x >= W || y >= H || !valid[y * W + x]) return { outside: true };
    // a click is rarely right on the channel: snap to the nearest stream cell
    const r = Math.min(60, Math.max(2, Math.round(snapM / rowM[y]))), thr = minAcc || streamKm2 * 1e6;
    const rn = Math.round(nearM / rowM[y]);
    let o = y * W + x, bestD = Infinity, bestA = -1, oN = -1, accN = -1;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 > r * r) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const j = ny * W + nx;
      if (!valid[j] || acc[j] < thr) continue;
      if (d2 < bestD || (d2 === bestD && acc[j] > bestA)) { bestD = d2; bestA = acc[j]; o = j; }
      if (d2 <= rn * rn && acc[j] > accN) { accN = acc[j]; oN = j; }
    }
    if (oN >= 0) o = oN;
    // a click in a reservoir: all that drains into it
    const res = sinks.find((q) => inRings(q.rings, p[0] - S.x0, p[1] - S.y0));
    if (res) o = res.cell;
    x = o % W; y = (o - x) / W;
    // upstream cells: those whose flow leads to o
    const mask = new Uint8Array(W * H), st = [o];
    mask[o] = 1;
    let bx0 = x, bx1 = x, by0 = y, by1 = y, maxE = -Infinity, cells = 0, truncated = false;
    while (st.length) {
      const c = st.pop(), cx = c % W, cy = (c - cx) / W;
      cells++;
      if (cx < bx0) bx0 = cx; if (cx > bx1) bx1 = cx; if (cy < by0) by0 = cy; if (cy > by1) by1 = cy;
      if (dem[c] > maxE) maxE = dem[c];
      for (let k = 0; k < 8; k++) {
        const nx = cx + DX[k], ny = cy + DY[k];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) { if (c !== o) truncated = true; continue; }
        const ni = ny * W + nx;
        if (!valid[ni]) { if (c !== o && !Number.isNaN(raw[ni])) truncated = true; continue; }
        if (!mask[ni] && down[ni] === c) { mask[ni] = 1; st.push(ni); }
      }
      for (const ni of far.get(c) || []) if (!mask[ni]) { mask[ni] = 1; st.push(ni); }
    }
    // the longest flow path, followed upstream from the outlet
    const path = [[x + 0.5, y + 0.5]];
    let c = o;
    for (;;) {
      const cx = c % W, cy = (c - cx) / W;
      let best = -1, bn = -1;
      for (let k = 0; k < 8; k++) {
        const nx = cx + DX[k], ny = cy + DY[k];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx;
        if (!valid[ni] || down[ni] !== c) continue;
        const l = L[ni] + stepM(ni, c, W, rowM);
        if (l > best) { best = l; bn = ni; }
      }
      for (const ni of far.get(c) || []) { const l = L[ni] + stepM(ni, c, W, rowM); if (l > best) { best = l; bn = ni; } }
      if (bn < 0) break;
      c = bn;
      path.push([c % W + 0.5, Math.floor(c / W) + 0.5]);
    }
    path.reverse();
    // outline and fill
    const E = [], VW = W + 1;
    const isIn = (xx, yy) => xx >= 0 && yy >= 0 && xx < W && yy < H && mask[yy * W + xx];
    for (let yy = by0; yy <= by1; yy++) for (let xx = bx0; xx <= bx1; xx++) {
      if (!mask[yy * W + xx]) continue;
      if (!isIn(xx + 1, yy)) E.push(yy * VW + xx + 1, (yy + 1) * VW + xx + 1);
      if (!isIn(xx - 1, yy)) E.push(yy * VW + xx, (yy + 1) * VW + xx);
      if (!isIn(xx, yy + 1)) E.push((yy + 1) * VW + xx, (yy + 1) * VW + xx + 1);
      if (!isIn(xx, yy - 1)) E.push(yy * VW + xx, yy * VW + xx + 1);
    }
    const CW = bx1 - bx0 + 1, CH = by1 - by0 + 1, img = new ImageData(CW, CH), px = img.data;
    for (let yy = 0; yy < CH; yy++) for (let xx = 0; xx < CW; xx++) {
      if (!mask[(yy + by0) * W + xx + bx0]) continue;
      const j = (yy * CW + xx) * 4;
      px[j] = 230; px[j + 1] = 81; px[j + 2] = 0; px[j + 3] = 255;
    }
    const src = path[0], srcE = dem[Math.floor(src[1]) * W + Math.floor(src[0])];
    const tl = pxToLngLat(S.x0 + bx0, S.y0 + by0, S.z), br = pxToLngLat(S.x0 + bx1 + 1, S.y0 + by1 + 1, S.z);
    return {
      outlet: toLL(x + 0.5, y + 0.5), rank: S.rank ? S.rank[o] : 0, areaKm2: acc[o] / 1e6, cells, res: res ? res.id : null, longestM: L[o], outletE: dem[o], maxE,
      reliefM: maxE - dem[o], pathSlope: L[o] > 0 ? (srcE - dem[o]) / L[o] : 0, truncated,
      bbox: [tl[0], br[1], br[0], tl[1]],
      outline: { type: "FeatureCollection", features: chain(E, VW).map((l) => lineFeat(l, {}, 2)) },
      path: { type: "FeatureCollection", features: path.length > 1 ? [lineFeat(path, {}, 2)] : [] },
      img, coordinates: corners(bx0, by0, bx1 + 1, by1 + 1),
    };
  }

  handlers.drainage = (args, id) => compute(args, (f) => postMessage({ id, progress: f }));
  handlers.drainageNet = (args) => network(args);
  handlers.drainageCatch = (args) => catchment(args);

  // ---------- the whole catchment, past the computed area ----------
  // The grid of the area in view stays as it is (the diagram of streams and basins);
  // the catchment is traced again on temporary grids around it, each about 2.6 times
  // wider (coarser cells), until it no longer reaches their edge.
  const GROW_MAX = 6, GROW_DEG = 1.6;
  const grow = ([w, s, e, n]) => { const dw = (e - w) * 0.8 + 0.02, dh = (n - s) * 0.8 + 0.02; return [w - dw, s - dh, e + dw, n + dh]; };
  async function whole({ lng, lat, minAcc, bbox, water, fix }, progress) {
    let b = grow(bbox), r = null;
    for (let k = 0; k < GROW_MAX; k++) {
      const g = await compute({ bounds: b, water, maxPx: 1400, keepS: true, fix }, (f) => progress(Math.min(0.99, (k + f) / 3)));
      const rr = await catchment({ lng, lat, snapM: 300, minAcc: minAcc * 0.8 }, g.st);
      if (rr.outside) break;
      r = rr; r.cellM = g.cellM;
      if (!r.truncated) break;
      const [w, s, e, n] = r.bbox;
      if (Math.max(e - w, n - s) > GROW_DEG) break;
      b = grow(r.bbox);
    }
    return r;
  }
  handlers.drainageWhole = (args, id) => whole(args, (f) => postMessage({ id, progress: f }));
})();
