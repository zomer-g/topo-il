// Elevation profile chart on a canvas, with hover that reports the index.
import { $, fmt } from "./util.js";

export const GRADE_COLORS = [
  [-Infinity, "#6aa9d8"], [-3, "#9cc7e4"], [2, "#2e9e4f"], [4, "#9bc53d"], [6, "#f2c12e"], [9, "#ef7d22"], [12, "#d7301f"], [16, "#7a0f3d"],
];
export function gradeColor(g) {
  let c = GRADE_COLORS[0][1];
  for (const [t, col] of GRADE_COLORS) if (g >= t) c = col;
  return c;
}

const panel = $("profile"), canvas = $("profile-canvas"), info = $("profile-info");
let state = null;

// land: the ground, when ele is the surface with buildings on it (their part is drawn darker);
// open: per point, the stretches [from, to] of air inside a building there, or nothing
export function showProfile({ title, dist, ele, land, open, grades, line, blockedIdx, onHover, summary }) {
  state = { dist, ele, land, open, grades, line, blockedIdx, onHover, hover: -1, summary };
  $("profile-title").textContent = title;
  info.textContent = summary || "";
  panel.hidden = false;
  draw();
}
export function hideProfile() { panel.hidden = true; state = null; }
export function setProfileHover(i) { if (state) { state.hover = i; draw(); } }
$("profile-close").onclick = () => { hideProfile(); };

function draw() {
  if (!state) return;
  const dpr = devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const g = canvas.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const { dist, ele, land, open, grades, line } = state;
  const n = dist.length;
  if (n < 2) return;
  const D = dist[n - 1];
  let lo = Infinity, hi = -Infinity;
  for (const e of ele) if (!Number.isNaN(e)) { lo = Math.min(lo, e); hi = Math.max(hi, e); }
  if (line) for (const e of line) { lo = Math.min(lo, e); hi = Math.max(hi, e); }
  const pad = Math.max(5, (hi - lo) * 0.12);
  lo -= pad; hi += pad;
  const L = 44, R = 8, T = 6, B = 18;
  const X = (d) => w - R - (d / D) * (w - L - R);        // right to left: start at the right
  const Y = (e) => T + (1 - (e - lo) / (hi - lo)) * (h - T - B);
  // grid
  g.strokeStyle = "#eef1ef"; g.fillStyle = "#7b867f"; g.font = "11px system-ui"; g.lineWidth = 1;
  const stepE = niceStep((hi - lo) / 4);
  g.textAlign = "left";
  for (let e = Math.ceil(lo / stepE) * stepE; e <= hi; e += stepE) {
    g.beginPath(); g.moveTo(L, Y(e)); g.lineTo(w - R, Y(e)); g.stroke();
    g.fillText(Math.round(e) + "", 2, Y(e) + 4);
  }
  const stepD = niceStep(D / 6);
  g.textAlign = "center";
  for (let d = 0; d <= D; d += stepD) g.fillText(d >= 1000 ? (d / 1000) + "" : Math.round(d) + "", X(d), h - 4);
  // terrain fill, colored per segment by grade
  for (let i = 1; i < n; i++) {
    const e0 = ele[i - 1], e1 = ele[i];
    if (Number.isNaN(e0) || Number.isNaN(e1)) continue;
    g.fillStyle = grades ? gradeColor(grades[i]) : "#b9c7bd";
    g.beginPath();
    g.moveTo(X(dist[i - 1]), h - B); g.lineTo(X(dist[i - 1]), Y(e0)); g.lineTo(X(dist[i]), Y(e1)); g.lineTo(X(dist[i]), h - B);
    g.closePath(); g.fill();
  }
  if (land) {
    g.fillStyle = "#7d8794";
    for (let i = 1; i < n; i++) {
      if (!(ele[i] > land[i])) continue;
      const x = X((dist[i - 1] + dist[i]) / 2), x2 = X(i + 1 < n ? (dist[i] + dist[i + 1]) / 2 : dist[i]);
      g.fillRect(Math.min(x, x2), Y(ele[i]), Math.max(1, Math.abs(x2 - x)), Y(land[i]) - Y(ele[i]));
      if (open && open[i]) {
        g.fillStyle = "#eef3f8";
        for (const [a, b] of open[i]) g.fillRect(Math.min(x, x2), Y(b), Math.max(1, Math.abs(x2 - x)), Y(a) - Y(b));
        g.fillStyle = "#7d8794";
      }
    }
  }
  g.strokeStyle = "#2d3a33"; g.lineWidth = 1.4; g.beginPath();
  ele.forEach((e, i) => (i ? g.lineTo(X(dist[i]), Y(e)) : g.moveTo(X(dist[i]), Y(e))));
  g.stroke();
  if (line) {
    g.setLineDash([5, 4]); g.lineWidth = 1.6;
    g.strokeStyle = state.blockedIdx >= 0 ? "#c0392b" : "#1f7a4d";
    g.beginPath(); g.moveTo(X(dist[0]), Y(line[0])); g.lineTo(X(dist[n - 1]), Y(line[n - 1])); g.stroke();
    g.setLineDash([]);
    if (state.blockedIdx >= 0) {
      const i = state.blockedIdx;
      g.fillStyle = "#c0392b"; g.beginPath(); g.arc(X(dist[i]), Y(ele[i]), 4.5, 0, 7); g.fill();
    }
  }
  if (state.hover >= 0 && state.hover < n) {
    const i = state.hover, x = X(dist[i]);
    g.strokeStyle = "#1d2420"; g.lineWidth = 1; g.beginPath(); g.moveTo(x, T); g.lineTo(x, h - B); g.stroke();
    g.fillStyle = "#1d2420"; g.beginPath(); g.arc(x, Y(ele[i]), 4, 0, 7); g.fill();
    let txt = fmt.km(dist[i]) + " · " + fmt.m(ele[i]);
    if (grades) txt += " · " + (grades[i] > 0 ? "+" : "") + grades[i].toFixed(1) + "%";
    info.textContent = txt;
  } else info.textContent = state.summary || "";
  state.geom = { X, D, L, R, w };
}

function niceStep(x) {
  const p = 10 ** Math.floor(Math.log10(x || 1)), f = x / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}

function indexAt(clientX) {
  if (!state || !state.geom) return -1;
  const r = canvas.getBoundingClientRect(), x = clientX - r.left;
  const { D, L, R, w } = state.geom;
  const d = ((w - R - x) / (w - L - R)) * D;
  const dist = state.dist;
  let a = 0, b = dist.length - 1;
  while (b - a > 1) { const m = (a + b) >> 1; dist[m] < d ? (a = m) : (b = m); }
  return Math.abs(dist[a] - d) < Math.abs(dist[b] - d) ? a : b;
}
canvas.addEventListener("pointermove", (e) => {
  if (!state) return;
  const i = indexAt(e.clientX);
  state.hover = i; draw();
  state.onHover && state.onHover(i);
});
canvas.addEventListener("pointerleave", () => {
  if (!state) return;
  state.hover = -1; draw();
  state.onHover && state.onHover(-1);
});
new ResizeObserver(() => draw()).observe(canvas);
