VT_JS = r"""
(() => {
  const rn = performance.now.bind(performance);
  const rAF = window.requestAnimationFrame.bind(window), cAF = window.cancelAnimationFrame.bind(window);
  let off = 0, frozen = false, vt = 0, q = new Map(), nid = 1e9;
  performance.now = function () { return frozen ? vt : rn() - off; };
  window.requestAnimationFrame = (cb) => { if (!frozen) return rAF(cb); const id = nid++; q.set(id, cb); return id; };
  window.cancelAnimationFrame = (id) => { if (q.has(id)) q.delete(id); else cAF(id); };
  window.__freeze = () => { vt = performance.now(); frozen = true; };
  window.__step = (dt) => { vt += dt; const cbs = [...q.values()]; q = new Map(); for (const c of cbs) { try { c(vt); } catch (e) { console.error(e); } } return cbs.length; };
  window.__thaw = () => { off = rn() - vt; frozen = false; const cbs = [...q.values()]; q = new Map(); cbs.forEach((c) => rAF(c)); };
})();
"""
