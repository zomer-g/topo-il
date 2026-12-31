// Drawing of a terrain cross-section: axes, true or exaggerated vertical
// scale, slope colouring and a hover readout. Pure canvas code, used both for
// the on-screen panel and for the PNG export.
import { GRADE_COLORS, gradeColor } from "./profile.js";

const nf = (v) => (Math.round(v) || 0).toLocaleString("he-IL");

export function niceStep(x) {
  const p = 10 ** Math.floor(Math.log10(x || 1)), f = x / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}

// Scales for a chart w x h. ve is "auto" (fill the box) or a vertical
// exaggeration (1 = true scale). With a fixed ve the chart may not use the
// whole width: a steep short line at true scale is narrower than the box.
export function layout(w, h, d, ve, compact) {
  const L = compact ? 44 : 54, R = 10, T = 10, B = compact ? 32 : 36;
  const pw = Math.max(10, w - L - R), ph = Math.max(10, h - T - B);
  const D = d.dist[d.dist.length - 1] || 1;
  let { min, max } = d.stats;
  if (d.tun) for (const v of [...d.tun.h, ...d.tun.cross.map((c) => c.ele)]) if (v < min) min = v;
  const relief = Math.max(max - min, 2);
  let lo, hi, sx, sy;
  if (ve === "auto") {
    const pad = Math.max(3, relief * 0.12);
    lo = min - pad; hi = max + pad;
    sx = pw / D; sy = ph / (hi - lo);
  } else {
    const need = relief * 1.2;
    sx = pw / D; sy = sx * ve;
    if (need * sy > ph) { sy = ph / need; sx = sy / ve; }
    const span = ph / sy, mid = (min + max) / 2;
    lo = mid - span / 2; hi = mid + span / 2;
  }
  const x0 = w - R;                       // the start of the line is on the right
  const X = (m) => x0 - m * sx;
  const Y = (e) => T + (hi - e) * sy;
  return { L, R, T, B, pw, ph, sx, sy, lo, hi, D, X, Y, x0, x1: x0 - D * sx, bottom: T + ph, veEff: sy / sx };
}

export function drawSection(g, w, h, d, { ve = "auto", compact = false, hover = -1 } = {}) {
  const k = layout(w, h, d, ve, compact);
  const { L, R, T, X, Y, lo, hi, D, bottom, x0, x1 } = k;
  const { dist, ele, grade } = d;
  const n = dist.length;
  const fs = compact ? 10.5 : 11.5;
  g.save();
  g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
  // plot background
  g.fillStyle = "#f6f9fb"; g.fillRect(x1, T, x0 - x1, bottom - T);

  // height grid and labels
  g.font = fs + "px system-ui, sans-serif"; g.lineWidth = 1;
  const stepE = niceStep((hi - lo) / Math.max(2, Math.floor((bottom - T) / 34)));
  g.textBaseline = "middle"; g.textAlign = "right";
  for (let e = Math.ceil(lo / stepE) * stepE; e <= hi + 1e-6; e += stepE) {
    const y = Y(e);
    g.strokeStyle = e === 0 ? "#9fb7c9" : "#e4e9e6";
    g.beginPath(); g.moveTo(x1, y); g.lineTo(x0, y); g.stroke();
    g.fillStyle = "#5f6b64"; g.fillText(nf(e), L - 5, y);
  }
  // distance ticks
  const km = D >= 1500;
  const stepD = niceStep(D / Math.max(2, Math.floor((x0 - x1) / (compact ? 58 : 76))));
  g.textBaseline = "top"; g.textAlign = "center";
  for (let m = 0; m <= D + 1e-6; m += stepD) {
    const x = X(m);
    g.strokeStyle = "#eef1ef"; g.beginPath(); g.moveTo(x, T); g.lineTo(x, bottom); g.stroke();
    g.strokeStyle = "#8a958e"; g.beginPath(); g.moveTo(x, bottom); g.lineTo(x, bottom + 4); g.stroke();
    g.fillStyle = "#5f6b64";
    g.fillText(km ? (m / 1000).toLocaleString("he-IL", { maximumFractionDigits: 2 }) : nf(m), x, bottom + 5);
  }
  // axis titles
  g.direction = "rtl"; g.fillStyle = "#7b867f"; g.font = (fs - 0.5) + "px system-ui, sans-serif";
  g.textAlign = "center"; g.textBaseline = "bottom";
  g.fillText(km ? 'מרחק (ק"מ)' : "מרחק (מ')", (x0 + x1) / 2, h - 1);
  g.save(); g.translate(compact ? 9 : 11, (T + bottom) / 2); g.rotate(-Math.PI / 2);
  g.textBaseline = "middle"; g.fillText("גובה (מ')", 0, 0); g.restore();
  g.direction = "ltr";

  // terrain, filled in runs of the same slope colour. On a long line one pixel
  // holds many samples, so the colour uses the grade over about 5 px.
  const W = Math.max(15, 2.5 / k.sx);
  let cg = grade;
  if (W > 16) {
    cg = new Float64Array(n);
    let j0 = 0, j1 = 0;
    for (let q = 0; q < n; q++) {
      while (dist[q] - dist[j0] > W) j0++;
      while (j1 < n - 1 && dist[j1] - dist[q] < W) j1++;
      const dd = dist[j1] - dist[j0];
      cg[q] = dd > 2 && !Number.isNaN(ele[j0]) && !Number.isNaN(ele[j1]) ? (ele[j1] - ele[j0]) / dd * 100 : 0;
    }
  }
  g.save();
  g.beginPath(); g.rect(x1, T, x0 - x1, bottom - T); g.clip();
  // the ground body in a neutral earth tone
  const earth = g.createLinearGradient(0, T, 0, bottom);
  earth.addColorStop(0, "#d8ccb3"); earth.addColorStop(1, "#f1ece1");
  g.fillStyle = earth;
  for (let a = 0; a < n; a++) {
    if (Number.isNaN(ele[a])) continue;
    let b = a;
    while (b < n - 1 && !Number.isNaN(ele[b + 1])) b++;
    g.beginPath(); g.moveTo(X(dist[a]), bottom);
    for (let q = a; q <= b; q++) g.lineTo(X(dist[q]), Y(ele[q]));
    g.lineTo(X(dist[b]), bottom); g.closePath(); g.fill();
    a = b;
  }
  // the surface as a band in slope colours
  g.lineWidth = compact ? 4 : 5; g.lineJoin = "round"; g.lineCap = "butt";
  let i = 0;
  while (i < n - 1) {
    if (Number.isNaN(ele[i]) || Number.isNaN(ele[i + 1])) { i++; continue; }
    const col = gradeColor(cg[i + 1]);
    let j = i + 1;
    while (j < n - 1 && !Number.isNaN(ele[j + 1]) && gradeColor(cg[j + 1]) === col) j++;
    g.strokeStyle = col;
    g.beginPath(); g.moveTo(X(dist[i]), Y(ele[i]));
    for (let q = i + 1; q <= j; q++) g.lineTo(X(dist[q]), Y(ele[q]));
    g.stroke();
    i = j;
  }
  g.strokeStyle = "rgba(29,36,32,.85)"; g.lineWidth = 0.9;
  g.beginPath();
  let pen = false;
  for (let q = 0; q < n; q++) {
    if (Number.isNaN(ele[q])) { pen = false; continue; }
    pen ? g.lineTo(X(dist[q]), Y(ele[q])) : g.moveTo(X(dist[q]), Y(ele[q]));
    pen = true;
  }
  g.stroke();
  g.restore();
  if (d.tun) drawTunnel(g, d, X, Y, bottom, x0, x1, T);
  // plot frame
  g.strokeStyle = "#c9d1cc"; g.lineWidth = 1;
  g.strokeRect(x1 + 0.5, T + 0.5, x0 - x1 - 1, bottom - T - 1);

  // highest and lowest points
  const { iMin, iMax } = d.stats;
  g.font = "600 " + fs + "px system-ui, sans-serif"; g.textAlign = "center";
  for (const [q, up] of [[iMax, true], [iMin, false]]) {
    if (q < 0) continue;
    const x = X(dist[q]), y = Y(ele[q]);
    g.fillStyle = up ? "#7a0f3d" : "#1f4fa8";
    g.beginPath();
    if (up) { g.moveTo(x, y - 3); g.lineTo(x - 4.5, y - 10); g.lineTo(x + 4.5, y - 10); }
    else { g.moveTo(x, y + 3); g.lineTo(x - 4.5, y + 10); g.lineTo(x + 4.5, y + 10); }
    g.fill();
    const tx = Math.min(x0 - 18, Math.max(x1 + 18, x));
    g.textBaseline = up ? "bottom" : "top";
    const ty = up ? Math.max(T + 12, y - 11) : Math.min(bottom - 2, y + 11);
    halo(g, nf(ele[q]), tx, ty);
  }

  // hover
  if (hover >= 0 && hover < n && !Number.isNaN(ele[hover])) {
    const x = X(dist[hover]), y = Y(ele[hover]);
    g.strokeStyle = "rgba(29,36,32,.75)"; g.lineWidth = 1;
    g.beginPath(); g.moveTo(x, T); g.lineTo(x, bottom); g.stroke();
    g.fillStyle = "#fff"; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill();
    g.strokeStyle = "#1d2420"; g.lineWidth = 2.5; g.beginPath(); g.arc(x, y, 4, 0, 7); g.stroke();
    const gr = grade[hover];
    const lines = [
      (dist[hover] >= 1000 ? (dist[hover] / 1000).toLocaleString("he-IL", { maximumFractionDigits: 2 }) + ' ק"מ' : nf(dist[hover]) + " מ'"),
      "גובה " + nf(ele[hover]) + " מ'",
      "שיפוע " + (gr > 0 ? "+" : "") + gr.toFixed(1) + "%",
    ];
    g.font = fs + 0.5 + "px system-ui, sans-serif"; g.direction = "rtl";
    const bw = Math.max(...lines.map((s) => g.measureText(s).width)) + 14, lh = fs + 5, bh = lines.length * lh + 8;
    let bx = x - bw - 10;                 // box to the left of the cursor, or right if no room
    if (bx < x1 + 2) bx = x + 10;
    if (bx + bw > x0 - 2) bx = Math.max(x1 + 2, x0 - bw - 2);
    const by = T + 4;
    g.fillStyle = "rgba(255,255,255,.94)"; g.strokeStyle = "#c9d1cc"; g.lineWidth = 1;
    roundRect(g, bx, by, bw, bh, 6); g.fill(); g.stroke();
    g.fillStyle = "#1d2420"; g.textAlign = "right"; g.textBaseline = "top";
    lines.forEach((s, q) => g.fillText(s, bx + bw - 7, by + 5 + q * lh));
    g.direction = "ltr";
  }
  g.restore();
  return k;
}

function halo(g, txt, x, y) {
  g.save();
  g.lineWidth = 3; g.strokeStyle = "rgba(255,255,255,.9)"; g.strokeText(txt, x, y);
  g.fillText(txt, x, y);
  g.restore();
}
function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

// Slope colour key, laid out right to left from x (right edge).
export function drawLegend(g, xRight, y, fs = 12) {
  g.save();
  g.font = fs + "px system-ui, sans-serif"; g.direction = "rtl"; g.textBaseline = "middle"; g.textAlign = "right";
  g.fillStyle = "#5f6b64";
  const label = "שיפוע בכיוון הקו:";
  g.fillText(label, xRight, y);
  let x = xRight - g.measureText(label).width - 10;
  g.direction = "ltr"; g.textAlign = "left";
  const names = GRADE_COLORS.map(([t], i) => {
    const nx = GRADE_COLORS[i + 1];
    if (t === -Infinity) return "< " + nx[0] + "%";
    if (!nx) return "> " + t + "%";
    return t + " עד " + nx[0] + "%";
  });
  GRADE_COLORS.forEach(([, col], i) => {
    const txt = names[i], tw = g.measureText(txt).width;
    g.fillStyle = col; g.fillRect(x - 12, y - 6, 12, 12);
    g.fillStyle = "#5f6b64"; g.direction = "rtl"; g.textAlign = "right";
    g.fillText(txt, x - 16, y);
    x -= 16 + tw + 14;
  });
  g.restore();
}

// (tunnels.js) the tunnel under the ground line, dashed since its height is an estimate
function drawTunnel(g, d, X, Y, bottom, x0, x1, T) {
  const { h, cross, names } = d.tun, { dist } = d;
  g.save(); g.beginPath(); g.rect(x1, T, x0 - x1, bottom - T); g.clip();
  for (const [w, col, dash] of [[6, "rgba(255,255,255,.85)", []], [3, "#a8551f", [9, 5]]]) {
    g.lineWidth = w; g.strokeStyle = col; g.setLineDash(dash); g.beginPath();
    for (let i = 0, on = false; i < h.length; i++) { if (Number.isNaN(h[i])) { on = false; continue; } g[on ? "lineTo" : "moveTo"](X(dist[i]), Y(h[i])); on = true; }
    g.stroke();
  }
  g.setLineDash([]); g.font = "600 11.5px system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "top"; g.fillStyle = "#7a3c14"; g.direction = "rtl";
  const on = [...h.keys()].filter((i) => !Number.isNaN(h[i])), m = on[on.length >> 1];
  if (m != null) halo(g, (names[0] || "מנהרה") + " (גובה משוער)", X(dist[m]), Y(h[m]) + 7);
  for (const c of cross) {
    const x = X(dist[c.i]), y = Y(c.ele);
    g.fillStyle = "#fff"; g.strokeStyle = "#a8551f"; g.lineWidth = 2.5; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); g.stroke();
    g.fillStyle = "#7a3c14"; const s = c.n + " (משוער)", w = g.measureText(s).width / 2 + 4; halo(g, s, Math.min(x0 - w, Math.max(x1 + w, x)), y + 8);
  }
  g.restore();
}
