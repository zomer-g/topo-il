// Where the outline of a building lies best on the edges of a photo (roofphoto.js and wallphoto.js, through roofphoto.worker.js).
/** D: the photo's pixels (RGBA, W x H). P: points along the outline, four numbers each: the pixel x, y and the direction across
 *  the outline. kx, ky: pixels in a metre. The outline is tried at every half metre up to 6 m each way, and the slope of the
 *  brightness across it says how well it lies. Returns { d: the best move up to `reach` metres, sure: how far it stands out
 *  of the others, in standard deviations }. */
export function fit({ D, W, H, P, kx, ky, reach }) {
  const G = new Float32Array(W * H);
  for (let i = 0; i < G.length; i++) G[i] = Math.log1p(.299 * D[i * 4] + .587 * D[i * 4 + 1] + .114 * D[i * 4 + 2]);
  const step = Math.ceil(P.length / 4 / 700) * 4, S = [], N = 6 / .5;
  for (let a = -N; a <= N; a++) for (let b = -N; b <= N; b++) {
    const dx = b * .5 * kx, dy = -a * .5 * ky;
    let s = 0, n = 0;
    for (let i = 0; i < P.length; i += step) {
      const x = Math.floor(P[i] + dx), y = Math.floor(P[i + 1] + dy);
      n++;
      if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) continue;
      const j = y * W + x;
      s += Math.min(.12, Math.abs(((G[j + 1] - G[j - 1]) * P[i + 2] + (G[j + W] - G[j - W]) * P[i + 3]) / 2));
    }
    S.push([b * .5, a * .5, s / (n || 1)]);
  }
  const mean = S.reduce((a, s) => a + s[2], 0) / S.length, dev = Math.sqrt(S.reduce((a, s) => a + (s[2] - mean) ** 2, 0) / S.length) || 1;
  let best = [0, 0], top = -Infinity, sure = 0;
  for (const [x, y, v] of S) {
    const z = (v - mean) / dev, e = Math.hypot(x, y);
    if (e <= reach && z - e * e / 18 > top) { top = z - e * e / 18; best = [x, y]; sure = z; }
  }
  return { d: sure > 2 ? best : [0, 0], sure };
}
