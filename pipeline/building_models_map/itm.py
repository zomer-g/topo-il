"""ITM (or old Israeli grid) to WGS84 through the site's own static/js/crs.js, so the shift is the same as on the map."""
import os, subprocess, tempfile
JS = os.environ.get("CRS_JS", os.path.expanduser("~/CLAUDE CODE/topo-il/.claude/worktrees/bm96/static/js/crs.js"))
def to_wgs(e, n):
    if n < 200000: e, n = e + 50000, n + 500000
    d = tempfile.mkdtemp(); open(d + "/crs.mjs", "w", encoding="utf-8").write(open(JS, encoding="utf-8").read())
    open(d + "/r.mjs", "w").write(f"import {{CRS}} from './crs.mjs';console.log(CRS.itm.inv({e},{n}).join(' '))")
    return [float(v) for v in subprocess.check_output(["node", d + "/r.mjs"], text=True).split()]
