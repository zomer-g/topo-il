"""One line of FIT in static/js/roofphoto.js: where the roofs of the models lie in a satellite photo of Esri's.

    python -I pipeline/building_models_map/roof_fit.py <building-models-x.json> [<YYYYMMDD of the photo>] [<out.jpg>]

A roof point x, y, z of a model (metres, z above 0.00) lies in the photo at x, y + o + L * z. Without a date it only
says how many of the file's models lie in which photo. With one it finds the o and L that lay the main roofs of up to 40
models (spread over heights) best on the photo's edges, prints the line for FIT, and draws them: the outline as it
stands in red, moved in yellow. LOOK at the sheet: with low buildings only, L is a guess and any small o is as good; then
keep the L that the few tallest ones show. A small sample on purpose: Esri's tiles are for showing, not for collecting,
so nothing is kept. Needs numpy, scipy and Pillow (not the site's venv).
"""
import collections, io, json, math, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from PIL import Image, ImageDraw
from scipy.optimize import differential_evolution

UA = {"User-Agent": "Mozilla/5.0"}
Z, STEP = 18, .5


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30).read()


def photo(p):
    """The date of the photo at a place, and its outline."""
    x, y, e = *p, .0006
    r = json.loads(get("https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/identify?f=json"
                       f"&geometry={x},{y}&geometryType=esriGeometryPoint&sr=4326&layers=visible:0&tolerance=0"
                       f"&mapExtent={x - e},{y - e},{x + e},{y + e}&imageDisplay=600,600,96&returnGeometry=true"))["results"][0]
    return r["attributes"]["DATE (YYYYMMDD)"], r["geometry"]["rings"]


def inside(p, rings):
    c = False
    for r in rings:
        for (ax, ay), (bx, by) in zip(r, r[-1:] + r[:-1]):
            if (ay > p[1]) != (by > p[1]) and p[0] < (bx - ax) * (p[1] - ay) / (by - ay) + ax:
                c = not c
    return c


def main_roof(m):
    return max((f for f in m["f"] if f["k"] not in ("balcony", "basement")), key=lambda f: f["a"] * max(f["t"], .1))


def crop(m, half, out=500):
    lng, lat = m["at"]
    n = 2 ** Z * 256
    cx, cy = (lng + 180) / 360 * n, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    h = half / (40075016.686 * math.cos(math.radians(lat)) / n)
    x0, x1, y0, y1 = (int(v // 256) for v in (cx - h, cx + h, cy - h, cy + h))
    im = Image.new("RGB", ((x1 - x0 + 1) * 256, (y1 - y0 + 1) * 256))
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            t = get(f"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{Z}/{y}/{x}")
            im.paste(Image.open(io.BytesIO(t)).convert("RGB"), ((x - x0) * 256, (y - y0) * 256))
    k = 2 * h / out
    return im.transform((out, out), Image.AFFINE, (k, 0, cx - h - x0 * 256, 0, k, cy - h - y0 * 256), 3)


def look(m):
    """(model, height, half the crop's side, crop, shifts, how well the outline lies on edges at each)"""
    f = main_roof(m)
    h, ext = max(f["t"], 1), max(abs(v) for p in f["r"][0] for v in p)
    reach = min(8 + h * .72, 60)
    half = ext + 4 + reach
    im = crop(m, half)
    g = np.log1p(np.asarray(im.convert("L"), float))
    gy, gx = np.gradient(g)
    k, c, P, N, ring = im.size[0] / 2 / half, im.size[0] / 2, [], [], f["r"][0]
    for p, q in zip(ring, ring[1:] + ring[:1]):
        d = math.hypot(q[0] - p[0], q[1] - p[1])
        for t in np.arange(.25, d, .5):
            P.append((p[0] + (q[0] - p[0]) * t / d, p[1] + (q[1] - p[1]) * t / d))
            N.append(((q[1] - p[1]) / d, -(q[0] - p[0]) / d))
    P, N = np.array(P), np.array(N)
    R = np.arange(-reach, reach + .01, STEP)
    s = np.zeros((len(R), len(R)))
    for a, dy in enumerate(R):
        for b, dx in enumerate(R):
            x = np.clip((c + (P[:, 0] + dx) * k).astype(int), 0, len(g) - 1)
            y = np.clip((c - (P[:, 1] + dy) * k).astype(int), 0, len(g) - 1)
            s[a, b] = np.minimum(abs(gx[y, x] * N[:, 0] - gy[y, x] * N[:, 1]), .12).mean()
    return m, h, half, im, R, (s - s.mean()) / s.std()


def value(d, p):
    _, h, _, _, R, z = d
    a, b = (p[1] + p[3] * h - R[0]) / STEP, (p[0] + p[2] * h - R[0]) / STEP
    return z[int(round(a)), int(round(b))] if 0 <= a <= len(R) - 1 and 0 <= b <= len(R) - 1 else -1


def main(path, date=None, sheet="roof-fit.jpg"):
    ms, photos, of = json.load(open(path, encoding="utf8"))["m"], [], {}
    for m in ms:
        q = next((q for q in photos if inside(m["at"], q[1])), None)
        if not q:
            q = photo(m["at"])
            photos.append(q)
        of[m["id"]] = q[0]
    print("photos:", dict(collections.Counter(of.values())))
    if not date:
        return
    ms = [m for m in ms if of[m["id"]] == date and int(str(m.get("year") or 0)[:4]) < int(date[:4]) - 4
          and 120 < main_roof(m)["a"] < 6000 and max(abs(v) for p in main_roof(m)["r"][0] for v in p) < 90]
    if len(ms) > 40:
        got, top = [], max(main_roof(m)["t"] for m in ms)
        for t in np.linspace(3, min(top, 110), 40):
            got.append(min((m for m in ms if m not in got), key=lambda m: abs(main_roof(m)["t"] - t)))
        ms = got
    if not ms:
        return print("no fitting models in this photo")
    with ThreadPoolExecutor(4) as ex:
        D = list(ex.map(look, ms))
    r = min((differential_evolution(lambda p: -sum(min(value(d, p), 4) for d in D) + .02 * math.hypot(p[0], p[1]) * len(D),
                                    [(-6, 6), (-6, 6), (-.7, .7), (-.7, .7)], seed=s, popsize=30, maxiter=150, tol=1e-8) for s in range(3)), key=lambda r: r.fun)
    p = [round(float(v), 2) for v in r.x]
    v = [value(d, p) for d in D]
    print(f"{date}: {{ o: [{p[0]}, {p[1]}], L: [{p[2]}, {p[3]}] }},   // {len(D)} models, up to {max(d[1] for d in D):.0f} m; {sum(x > 2 for x in v)} lie well")
    D = sorted(D, key=lambda d: -d[1])[:24]
    W = Image.new("RGB", (2400, 400 * -(-len(D) // 6)))
    for i, (m, h, half, im, *_) in enumerate(D):
        im = im.resize((400, 400))
        g, k = ImageDraw.Draw(im), 200 / half
        for (dx, dy), col in (((0, 0), (255, 40, 40)), ((p[0] + p[2] * h, p[1] + p[3] * h), (255, 230, 0))):
            g.polygon([(200 + (x + dx) * k, 200 - (y + dy) * k) for x, y in main_roof(m)["r"][0]], outline=col)
        g.text((5, 4), f"{m['id']} h={h:.0f}", fill="yellow")
        W.paste(im, (i % 6 * 400, i // 6 * 400))
    W.save(sheet, quality=86)


if __name__ == "__main__":
    main(*sys.argv[1:])
