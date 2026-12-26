"""Every model's roofs drawn on Esri's photo, in contact sheets, to see by eye which buildings are not there in it.

    python pipeline/building_models_map/roof_sheet.py <building-models-x.json> <out folder> <east> <north> [<id> ...]

For the communities attacked on 7 October: the photo there is from early 2025. East and north are the photo's shift in
metres (AREA in static/js/roofphoto.js). With ids only those models, a new batch for instance. A model with bare ground
under its roof goes into GONE in roofphoto.js. Look, then delete the sheets: Esri's photo is not kept. Not with -I (it
imports roof_fit.py beside it).
"""
import json, sys
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageDraw
from roof_fit import crop


def draw(m, e, n, size=330):
    fs = [f for f in m["f"] if f["k"] not in ("balcony", "basement")]
    half = max(abs(v) for f in fs for p in f["r"][0] for v in p) + 9
    im, k = crop(m, half, size), size / 2 / half
    g = ImageDraw.Draw(im)
    for f in fs:
        g.polygon([(size / 2 + (x + e) * k, size / 2 - (y + n) * k) for x, y in f["r"][0]], outline=(255, 240, 0))
    g.text((4, 2), m["id"].split("-", 1)[1], fill="white", stroke_width=2, stroke_fill="black")
    return im


def main(path, out, e, n, *ids):
    ms = [m for m in json.load(open(path, encoding="utf8"))["m"] if not ids or m["id"] in ids]
    with ThreadPoolExecutor(4) as ex:
        T = list(ex.map(lambda m: draw(m, float(e), float(n)), ms))
    for p in range(0, len(T), 28):
        W = Image.new("RGB", (7 * 330, 4 * 330))
        for i, t in enumerate(T[p:p + 28]):
            W.paste(t, (i % 7 * 330, i // 7 * 330))
        W.save(f"{out}/roofs-{p // 28 + 1}.jpg", quality=86)
    print(len(T), "models")


if __name__ == "__main__":
    main(*sys.argv[1:])
