"""Be'eri: the public shelters whose plan is in the committee's archive and whose place is seen on the 2023 photo.

    python pipeline/oct7_buildings/beeri_shelters.py <ground.py> <building-models-negev.json> [<own list.json>]

Adds only its own models to the file (a model of the same id is replaced); beeri.py writes the file anew, so run this after it.
The shelters lie under the ground: a model shows what stands above it, the stair hood, the emergency exit and the top of the
roof slab, which is 0.00. Shape and heights are read from the sections. The site maps in the plans are 3 to 7 m off, so each
one is laid on its hood or exit in the Survey of Israel's 2023 photo. Run from the repository's root; needs node.
"""
import importlib.util
import json
import math
import sys

import nir_oz

NAME = "מקלט, קיבוץ בארי"
SEEN = "המקלט תת-קרקעי, ומוצג רק מה שבולט מעל הקרקע: %s. הצורה והגבהים מהתוכנית, והמיקום לפי תצלום האוויר של המרכז למיפוי ישראל מ-2023. "


def lay(centre, turn, size, parts):
    """Parts drawn in the plan's own frame (origin at its lower left corner), turned about the middle of the shelter"""
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    at = lambda x, y: [centre[0] + (x - size[0] / 2) * c - (y - size[1] / 2) * s, centre[1] + (x - size[0] / 2) * s + (y - size[1] / 2) * c]
    return [(k, lo, hi, [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)]) for k, lo, hi, x0, y0, x1, y1 in parts]


def ramp(x0, x1, y0, y1, lo, hi, n=10):
    """The sloping roof over a stair, from lo at x0 up to hi at x1, in steps"""
    return [("ground", -.2, lo + (hi - lo) * (i + .5) / n, x0 + (x1 - x0) * i / n, y0, x0 + (x1 - x0) * (i + 1) / n, y1) for i in range(n)]


def l59(centre, turn):
    """Type L/59, 1971 and 1973: 7.40 x 7.40, the stair along one side, the emergency exit on another"""
    return lay(centre, turn, (7.4, 7.4), [("ground", -.2, 0, 0, 0, 7.4, 7.4), *ramp(1.77, 5.5, 0, 1.5, 0, 2.5),
               ("ground", -.2, 2.5, 5.5, 0, 7.4, 1.5), ("ground", -.2, 1.2, 0, 4.25, 2.64, 5.9)])


def mp25(centre, turn):
    """Type 25, 1975: 7.50 x 5.00, the entrance room over one end"""
    return lay(centre, turn, (7.5, 5), [("ground", -.2, .54, 0, 3.2, 1.2, 5), *ramp(1.2, 4.1, 3.2, 5, .54, 2.95),
               ("ground", -.2, 2.95, 4.1, 3.2, 7.5, 5), ("ground", -.2, 2.95, 4.1, 1.4, 5.9, 3.2)])


HOOD = "גג המדרגות, יציאת החירום ופני התקרה"
SHELTERS = [
    {"id": "neg-beeri-151528-592418", "file": "720051", "year": 1972, "area": 55, "lift": .1, "f": l59((151527.95, 592418.15), 177), "more": SEEN % HOOD},
    {"id": "neg-beeri-151655-592826", "file": "730063", "year": 1973, "area": 55, "lift": .1, "f": l59((151654.55, 592825.8), 0),
     "more": SEEN % HOOD + "התוכנית היא לשני מקלטים זהים, וזה אחד מהם. "},
    {"id": "neg-beeri-151534-592711", "file": "720047", "year": 1972, "place_m": 4, "area": 55, "lift": .1, "f": l59((151534.25, 592711.3), 0),
     "more": SEEN % HOOD + "רוב המקלט מוסתר בעץ: בתצלום נראית רק יציאת החירום, והמיקום נקבע לפיה ולפי המפה שבתוכנית. "},
    {"id": "neg-beeri-151428-592581", "file": "770167", "year": 1977, "area": 38, "lift": 0, "f": mp25((151427.5, 592581.1), -90),
     "more": SEEN % "מבנה הכניסה וגג המדרגות" + "יציאת החירום שבתוכנית אינה נראית בבירור בתצלום ולכן לא מוצגת. "},
]


def main(ground, data, own=None):
    ready = [b for b in SHELTERS if not b.get("wait")]             # "wait": doubtful
    spec = importlib.util.spec_from_file_location("ground", ground)
    g = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(g)
    nir_oz.BUILDINGS = [{**b, "name": NAME, "era": "oct7", "more": b["more"].strip()} for b in ready]
    mine = [{**m, "place_m": b.get("place_m", 2)} for m, b in zip(nir_oz.models(g), ready)]
    d = json.load(open(data, encoding="utf-8"))
    d["m"] = [m for m in d["m"] if m["id"] not in {b["id"] for b in SHELTERS}] + mine
    dump = lambda x, path: json.dump(x, open(path, "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))
    dump(d, data)
    if own:
        dump({**{k: v for k, v in d.items() if k != "m"}, "m": mine}, own)
    for m in mine:
        print(m["id"], m["tik"], m["at"], "0.00 =", m["zero"], "top", max(f["t"] for f in m["f"]))


main(*sys.argv[1:])
