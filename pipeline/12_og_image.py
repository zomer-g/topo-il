"""Link preview image (Open Graph) for omap.org.il: static/og.jpg, 1200x630.

Shaded relief of the Judean hills down to the Dead Sea, drawn from our own DEM
tiles (Terrarium WebP in the PMTiles archive), with the brand panel on the right.

    python pipeline/12_og_image.py C:/Users/zomer/Downloads/israel-dem-v3.pmtiles
    python pipeline/12_og_image.py <pmtiles> --pages     # static/og/<path>.jpg for the
                                                         # profile landing pages (server/landing.py)
    python pipeline/12_og_image.py <pmtiles> --pages welfare   # only the pages named

Needs Pillow, numpy, pmtiles and the Rubik TTF (Windows fonts folder by default,
or RUBIK_DIR). Pillow here has no raqm, so Hebrew lines are written reversed.
"""
import json
import io, math, os, sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from pmtiles.reader import MmapSource, Reader

W, H = 1200, 630
Z = 10
CENTER = (35.50, 31.68)          # lon, lat: Judean hills and the Dead Sea shore in the open left part
SCALE = 1.0                      # output pixels per tile pixel at Z
FONT_DIR = os.environ.get("RUBIK_DIR", "C:/Windows/Fonts")
BRAND = (4, 78, 102)             # #044E66
OUT = os.path.join(os.path.dirname(__file__), "..", "static", "og.jpg")
LINES = ["מפה טופוגרפית תלת-ממדית", "של ישראל, בדפדפן ובטלפון"]
FIELD = None                     # a landing page's audience line under the name
URL = "omap.org.il"

# Landing pages: path -> (centre lon, lat; audience line; two lines). Hebrew only in
# the lines (they are reversed for Pillow), centres where the page's area reads well (the map shows about
# 0.4 degrees west of the centre; the panel covers the east).
PAGES = {
    "oct7database": ((34.85, 31.42), "מאגר 7 באוקטובר", ["סיור באתרים של הימים הראשונים", "וציר זמן של כל המלחמה"]),   # a short address, app.py SHORT
    "ride":   ((35.30, 31.78), "לרוכבי אופניים", ["מסלולים עם מעט עליות,", "פרופיל גובה וקובצי מסלול"]),
    "trees":  ((35.24, 32.70), "לעצים ויער", ["עצי מורשת, שמורות יער", "וצמחייה מהלוויין"]),
    "farm":   ((35.52, 32.58), "לחקלאים", ["חלקות, גידולים ומצבם מהלוויין,", "קרקעות, ניקוז ושיפוע"]),
    "water":  ((35.45, 31.45), "למים וניקוז", ["נחלים, אגני היקוות", "ופשטי הצפה בכל נקודה"]),
    "hike":   ((35.62, 32.98), "למטיילים", ["מדידת מסלולים, עלייה וירידה,", "פסגות ותצפית"]),
    "plan":   ((35.30, 32.90), "לתכנון ונדל\"ן", ["מחירי דיור, גובה בניינים,", "כרטיס חלקה, אור וצל"]),
    "teach":  ((35.05, 31.30), "לחינוך", ["בתי ספר וגני ילדים, טיסות,", "חתכים וסרטונים לכיתה"]),
    "earth":  ((35.00, 30.62), "לגיאוגרפיה", ["השבר, מכתשים והעתקים,", "משקעים, צחיחות וקרקעות"]),
    "nature": ((35.85, 32.98), "לטבע וסביבה", ["שמורות, שטחים פתוחים", "ושינויים בנוף מהלוויין"]),
    "fly":    ((35.15, 32.00), "לתעופה", ["מטוסים עכשיו, המראה ונחיתה,", "והגבלות טיסה בתלת-ממד"]),
    "law":    ((35.25, 31.78), "למשפטנים", ["פסקי דין ושומות לפי גוש וחלקה,", "בתי משפט ותחומי שיפוט"]),
    "welfare": ((35.05, 32.05), "לרווחה", ["מסגרות הרווחה בכל יישוב,", "לפי קהל יעד וקיבולת"]),
    "environment": ((35.25, 32.80), "לאיכות הסביבה", ["איכות האוויר עכשיו, זיהום,", "פסולת, נחלים, קרינה וחום"]),
    "ironswords": ((34.75, 31.40), "מלחמת חרבות ברזל", ["מאגר 7 באוקטובר: סיור באתרים", "וציר זמן של המלחמה"]),
    "crime": ((35.20, 32.00), "פשיעה ואכיפה", ["תיקי המשטרה לפי יישוב ושכונה,", "ציר זמן מ-2010 והשוואה בין שנים"]),
    "building": ((35.20, 32.02), "לתכנון ובנייה", ["מודלים של בניינים מתוכניות היתר,", "התחדשות עירונית, שימור וצל"]),
    "jerusalem": ((35.42, 31.78), "לירושלים", ["מודלים תלת-ממדיים של בניינים,", "תיקי בנייה ושכבות העירייה"]),
    "transit": ((35.20, 32.00), "תחבורה ציבורית", ["הרכבת הקלה בירושלים ובגוש דן:", "מה פועל, מה בהקמה ומה מתוכנן"]),
    "analysis": ((35.18, 31.95), "ניתוח נתונים", ["מסגרות רווחה, בתי ספר ופסקי דין", "לפי יישוב, אזור שמציירים או קובץ"]),
}
CHART = {"analysis"}             # pages that get a small bar chart card on the open map side


def chart(img):
    """A white card with a bar chart and a few points, on the map side: the analysis page's look."""
    img = img.convert("RGBA")
    over = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(over)
    x0, y0, x1, y1 = 70, 150, 520, 480
    d.rounded_rectangle([x0 + 6, y0 + 8, x1 + 6, y1 + 8], radius=22, fill=(0, 0, 0, 70))
    d.rounded_rectangle([x0, y0, x1, y1], radius=22, fill=(255, 255, 255, 240))
    vals = [0.92, 0.74, 0.61, 0.5, 0.38, 0.27]
    bh, gap, top = 32, 16, y0 + 40
    for i, v in enumerate(vals):
        y = top + i * (bh + gap)
        w = int((x1 - x0 - 150) * v)
        d.rounded_rectangle([x1 - 40 - w, y, x1 - 40, y + bh], radius=6, fill=BRAND + (255,))
        d.rounded_rectangle([x0 + 34, y + 10, x0 + 34 + 60 - i * 6, y + bh - 10], radius=4, fill=(205, 214, 220, 255))
    img = Image.alpha_composite(img, over)
    d = ImageDraw.Draw(img)
    for (x, y, r) in [(140, 545, 14), (215, 520, 9), (300, 560, 11), (390, 530, 7), (450, 95, 12), (330, 80, 8)]:
        d.ellipse([x - r - 3, y - r - 3, x + r + 3, y + r + 3], fill="white")
        d.ellipse([x - r, y - r, x + r, y + r], fill=(199, 106, 120))
    return img.convert("RGB")


def towers(img):
    """The planning and building page: our models of the Tel Aviv towers, drawn from their floors, on a drawing sheet's grid."""
    root = os.path.join(os.path.dirname(__file__), "..")
    path = [p for p in (os.path.join(root, d, "building-models-telaviv.json") for d in ("server/private", "static/data")) if os.path.exists(p)][0]
    with open(path, encoding="utf-8") as f:
        models = json.load(f)["m"]
    lon0, lat0, turn, S = 34.7892, 32.0722, math.radians(35), 2                 # S: drawn twice as large, then reduced
    k, up, cx, cy = 0.44 * S, 0.8 * S, 300 * S, 400 * S

    def at(x, y, z):
        a, b = x * math.cos(turn) - y * math.sin(turn), x * math.sin(turn) + y * math.cos(turn)
        return cx + a * k, cy - b * k * 0.5 - z * up

    big = Image.new("RGB", (W * S, H * S), (238, 242, 243))
    d = ImageDraw.Draw(big)
    for g in range(-3000, 3001, 100):
        for line in (((g, -3000), (g, 3000)), ((-3000, g), (3000, g))):
            d.line([at(*line[0], 0), at(*line[1], 0)], fill=(208, 220, 224), width=S)
    near = []
    for m in models:
        ox, oy = (m["at"][0] - lon0) * 111320 * math.cos(math.radians(lat0)), (m["at"][1] - lat0) * 110900
        if at(ox, oy, 0)[0] < 520 * S and abs(oy) < 2500:                            # clear of the words
            near.append((ox * math.sin(turn) + oy * math.cos(turn), ox, oy, m))
    for _, ox, oy, m in sorted(near, key=lambda n: -n[0]):                        # the far ones first
        for fl in sorted(m["f"], key=lambda q: q["b"]):
            ring = [(ox + x, oy + y) for x, y in fl["r"][0]]
            b, t = max(0, fl["b"]), fl["t"]
            if t <= 0:
                continue
            walls = []
            for (x0, y0), (x1, y1) in zip(ring, ring[1:] + ring[:1]):
                depth = (x0 + x1) * math.sin(turn) + (y0 + y1) * math.cos(turn)
                face = math.atan2((y1 - y0) * math.cos(turn) + (x1 - x0) * math.sin(turn), (x1 - x0) * math.cos(turn) - (y1 - y0) * math.sin(turn))
                walls.append((depth, 0.62 + 0.3 * abs(math.cos(face)), (x0, y0), (x1, y1)))
            for _, light, p, q in sorted(walls, key=lambda w: -w[0]):
                d.polygon([at(*p, b), at(*q, b), at(*q, t), at(*p, t)], fill=tuple(int(v * light) for v in (92, 172, 196)))
            d.polygon([at(x, y, t) for x, y in ring], fill=(226, 240, 244), outline=(4, 78, 102))
    return big.resize((W, H), Image.LANCZOS)


def rails(img):
    """The public transport page: the light rail of Gush Dan from our own layer, drawn as the map draws it."""
    with open(os.path.join(os.path.dirname(__file__), "..", "static", "data", "light-rail.json"), encoding="utf-8") as f:
        data = json.load(f)
    S, lon0, lat0, k = 2, 34.816, 32.06, 3700                                  # S: drawn twice as large, then reduced
    at = lambda p: ((300 + (p[0] - lon0) * k * math.cos(math.radians(lat0))) * S, (H / 2 - (p[1] - lat0) * k) * S)
    big = Image.blend(img, Image.new("RGB", img.size, (238, 242, 243)), 0.9).resize((W * S, H * S))
    d = ImageDraw.Draw(big)
    colour = {n["id"]: n["col"] for n in data["lines"]}
    edges = [(e, list(e["l"])[0]) for e in data["edges"] if e["c"] == "t"]
    for e, line in edges:
        d.line([at(p) for p in e["g"]], fill=(29, 43, 54), width=(17 if e["u"] else 13) * S, joint="curve")
    for e, line in edges:
        pts, run = [at(p) for p in e["g"]], data["parts"][e["l"][line]]["s"] == "r"
        d.line(pts, fill=colour[line] if run else "white", width=10 * S, joint="curve")
        if not run:                                                             # dashes, 16 on and 9 off
            left, on = 16 * S, True
            for a, b in zip(pts, pts[1:]):
                n, done = math.dist(a, b), 0
                while done < n:
                    step = min(left, n - done)
                    if on:
                        d.line([tuple(a[i] + (b[i] - a[i]) * t / n for i in (0, 1)) for t in (done, done + step)], fill=colour[line], width=10 * S)
                    done, left = done + step, left - step
                    if left <= 0:
                        on, left = not on, (9 if on else 16) * S
        if e["u"]:
            d.line(pts, fill="white", width=4 * S, joint="curve")
    for s in data["stations"]:
        if s["c"] == "t":
            (x, y), r = at(s["p"]), 6 * S
            run = any(data["parts"][p]["s"] == "r" for p in s["l"].values())
            d.ellipse([x - r, y - r, x + r, y + r], fill="white" if run else (255, 184, 77), outline=(29, 43, 54), width=3 * S)
    return big.resize((W, H), Image.LANCZOS)


def tile_xy(lon, lat, z):
    n = 2 ** z
    x = (lon + 180) / 360 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    return x, y


def mosaic(path):
    with open(path, "rb") as f:
        r = Reader(MmapSource(f))
        cx, cy = tile_xy(*CENTER, Z)
        ts = 512
        half_w, half_h = W / 2 / ts / SCALE, H / 2 / ts / SCALE
        x0, x1 = math.floor(cx - half_w) - 1, math.floor(cx + half_w) + 1
        y0, y1 = math.floor(cy - half_h) - 1, math.floor(cy + half_h) + 1
        big = np.zeros(((y1 - y0 + 1) * ts, (x1 - x0 + 1) * ts, 3), np.uint8)
        big[..., 2] = 1                            # missing tiles count as no-data
        for ty in range(y0, y1 + 1):
            for tx in range(x0, x1 + 1):
                data = r.get(Z, tx, ty)
                if not data:
                    continue
                im = np.asarray(Image.open(io.BytesIO(data)).convert("RGB"))
                big[(ty - y0) * ts:(ty - y0 + 1) * ts, (tx - x0) * ts:(tx - x0 + 1) * ts] = im
    px, py = (cx - x0) * ts, (cy - y0) * ts
    a = big[int(py - H / 2):int(py - H / 2) + H, int(px - W / 2):int(px - W / 2) + W].astype(np.float64)
    h = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    water = a[..., 2] == 1                         # v3 no-data mark (sea, lakes, outside the survey)
    if water.any():                                # fill no-data from the nearest land, so no false cliffs
        from scipy.ndimage import distance_transform_edt
        idx = distance_transform_edt(water, return_distances=False, return_indices=True)
        h = h[tuple(idx)]
    return h, water


def shade(h, water):
    lat = math.radians(CENTER[1])
    cell = 40075016.7 * math.cos(lat) / (2 ** Z * 512) / SCALE
    gy, gx = np.gradient(h, cell)
    slope = np.arctan(1.6 * np.hypot(gx, gy))
    aspect = np.arctan2(-gx, gy)
    az, alt = math.radians(315), math.radians(42)
    hs = np.sin(alt) * np.cos(slope) + np.cos(alt) * np.sin(slope) * np.cos(az - aspect)
    hs = np.clip(hs, 0, 1)
    # hypsometric tint: low desert sand to hill green-grey to pale tops
    stops = [(-430, (196, 178, 140)), (-200, (214, 196, 156)), (0, (226, 214, 178)),
             (300, (205, 208, 170)), (600, (180, 192, 160)), (850, (214, 214, 200)), (1100, (240, 238, 232))]
    hv = np.clip(h, stops[0][0], stops[-1][0])
    col = np.zeros(h.shape + (3,))
    for c in range(3):
        col[..., c] = np.interp(hv, [s[0] for s in stops], [s[1][c] for s in stops])
    img = col * (0.25 + 0.85 * hs[..., None])
    img[water] = (120, 176, 196)
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))


def rtl(s):
    # visual order for Pillow: the line reversed, but runs of digits and Latin read left to right
    import re
    return re.sub(r"[0-9A-Za-z.,:/-]*[0-9A-Za-z]", lambda m: m.group(0)[::-1], s[::-1])


def panel(img):
    img = img.convert("RGBA")
    over = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(over)
    pw = 560
    for i in range(pw + 160):                       # fade from clear to brand teal at the right
        a = min(1, max(0, (i - 0) / 220))
        d.line([(W - pw - 160 + i, 0), (W - pw - 160 + i, H)], fill=BRAND + (int(235 * a),))
    img = Image.alpha_composite(img, over)
    d = ImageDraw.Draw(img)
    bold = ImageFont.truetype(os.path.join(FONT_DIR, "Rubik-Bold.ttf"), 112)
    reg = ImageFont.truetype(os.path.join(FONT_DIR, "Rubik-Regular.ttf"), 38)
    small = ImageFont.truetype(os.path.join(FONT_DIR, "Rubik-Regular.ttf"), 32)
    right = W - 64
    t = rtl("מפה לעם")
    tw = d.textlength(t, font=bold)
    top, ly = (150, 305) if not FIELD else (128, 345)
    d.text((right - tw, top), t, font=bold, fill="white")
    if FIELD:
        fb = ImageFont.truetype(os.path.join(FONT_DIR, "Rubik-Bold.ttf"), 60)
        f = rtl(FIELD)
        d.text((right - d.textlength(f, font=fb), 256), f, font=fb, fill=(156, 217, 234))
    for i, line in enumerate(LINES):
        s = rtl(line)
        d.text((right - d.textlength(s, font=reg), ly + i * 54), s, font=reg, fill=(214, 238, 245))
    url = URL
    d.text((right - d.textlength(url, font=small), 480), url, font=small, fill=(156, 217, 234))
    # the logo glyph: mountain with a snow cap
    k, oy = (4.2, 64) if not FIELD else (3.2, 34)
    ox = right - 24 * k
    P = lambda pts: [(ox + x * k, oy + y * k) for x, y in pts]
    d.rounded_rectangle([ox, oy, ox + 24 * k, oy + 24 * k], radius=5 * k, fill=(6, 91, 118), outline=(156, 217, 234), width=3)
    d.polygon(P([(3, 19), (9.5, 7.5), (13.1, 13.8), (15.8, 10.2), (21, 19)]), fill="white")
    d.polygon(P([(8.2, 9.8), (9.5, 7.5), (10.8, 9.8), (9.5, 10.7)]), fill=(156, 217, 234))
    return img.convert("RGB")


def build(src, out, extra=None):
    h, water = mosaic(src)
    img = shade(h, water).filter(ImageFilter.UnsharpMask(radius=1.2, percent=60))
    if extra:
        img = extra(img)
    panel(img).save(out, quality=84, optimize=True, progressive=True)
    print(out, os.path.getsize(out), "bytes")


def main():
    global CENTER, FIELD, LINES, URL
    if "--pages" not in sys.argv[2:]:
        return build(sys.argv[1], OUT)
    folder = os.path.join(os.path.dirname(OUT), "og")
    os.makedirs(folder, exist_ok=True)
    only = [a for a in sys.argv[2:] if a != "--pages"]
    for path, (CENTER, FIELD, LINES) in PAGES.items():
        if only and path not in only:
            continue
        URL = "omap.org.il/" + path
        build(sys.argv[1], os.path.join(folder, path + ".jpg"), chart if path in CHART else towers if path == "building" else rails if path == "transit" else None)


if __name__ == "__main__":
    main()
