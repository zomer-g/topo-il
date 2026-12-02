// Frame-time bench for the load-lag research (docs/perf-research.md).
// Not loaded by the app. In the console: const b = await import("/static/js/perfbench.js"); await b.variant();
performance.setResourceTimingBufferSize(20000);

const LEGS = [
  { center: [35.30, 31.80], zoom: 12.5, bearing: 20, pitch: 75 },
  { center: [35.40, 32.00], zoom: 11.5, bearing: 80, pitch: 78 },
  { center: [35.20, 31.75], zoom: 13, bearing: -30, pitch: 70 },
];
const START = { center: [35.2, 31.77], zoom: 12, bearing: -20, pitch: 75 };

export async function bench({ legs = LEGS, profile = false } = {}) {
  const m = window.__map;
  const ft = []; let last = performance.now(), run = true;
  const lt = []; const po = new PerformanceObserver((l) => lt.push(...l.getEntries())); po.observe({ type: "longtask" });
  const resBefore = performance.getEntriesByType("resource").length;
  const f = () => { const t = performance.now(); ft.push(t - last); last = t; if (run) requestAnimationFrame(f); };
  requestAnimationFrame(f);
  let prof = null;
  if (profile && window.Profiler) prof = new Profiler({ sampleInterval: 5, maxBufferSize: 200000 });
  const t0 = performance.now();
  for (const l of legs) await new Promise((r) => { m.easeTo({ ...l, duration: 4000 }); m.once("moveend", r); });
  const tMove = performance.now() - t0;
  await new Promise((r) => { if (m.areTilesLoaded()) r(); else m.once("idle", r); setTimeout(r, 30000); });
  const tIdle = performance.now() - t0;
  run = false; po.disconnect();
  const res = performance.getEntriesByType("resource").slice(resBefore);
  const req = {};
  for (const e of res) {
    const k = e.name.includes("/dem/") ? "dem" : e.name.includes("arcgis") ? "sat" : e.name.includes("openfreemap") ? "ofm" : "other";
    req[k] = (req[k] || 0) + 1;
  }
  const s = ft.slice(1).sort((a, b) => a - b);
  const q = (p) => Math.round(s[Math.floor(p * (s.length - 1))]);
  const out = {
    frames: s.length, fps: Math.round(s.length / (tIdle / 1000)), p50: q(0.5), p95: q(0.95), p99: q(0.99), max: Math.round(s.at(-1)),
    over50: s.filter((x) => x > 50).length, over100: s.filter((x) => x > 100).length,
    longTasks: lt.length, longMs: Math.round(lt.reduce((a, e) => a + e.duration, 0)),
    tMove: Math.round(tMove), tIdle: Math.round(tIdle), req,
  };
  if (prof) out.profile = summarize(await prof.stop());
  return out;
}

export async function variant(fn, opts) {
  const m = window.__map;
  await new Promise((r) => { m.jumpTo(START); fn && fn(m); m.once("idle", r); setTimeout(r, 30000); });
  return bench(opts);
}

// self time per function, top 25
function summarize(trace) {
  const self = new Map(), total = new Map();
  const name = (fi) => { const f = trace.frames[fi]; return `${f.name || "(anon)"} ${(f.resourceId != null ? trace.resources[f.resourceId] : "").split("/").pop()}:${f.line}`; };
  let n = 0;
  for (const smp of trace.samples) {
    n++;
    if (smp.stackId == null) { self.set("(idle)", (self.get("(idle)") || 0) + 1); continue; }
    let st = trace.stacks[smp.stackId];
    self.set(name(st.frameId), (self.get(name(st.frameId)) || 0) + 1);
    const seen = new Set();
    while (st) { const k = name(st.frameId); if (!seen.has(k)) { seen.add(k); total.set(k, (total.get(k) || 0) + 1); } st = st.parentId != null ? trace.stacks[st.parentId] : null; }
  }
  const top = (mp) => [...mp].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${Math.round(100 * v / n)}% ${k}`);
  return { samples: n, self: top(self), total: top(total) };
}
