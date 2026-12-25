"""Be'eri dining hall: a model of the outer volume (docs/oct7-buildings-research.md).

    python pipeline/oct7_buildings/dining_hall.py server/private/building-models-negev.json <ground m above sea level>

Outline: the buildings layer of the Western Negev planning committee's map (mg1.gis-net.co.il/NegevMaaraviGis),
read off the screen at 1:500 (map centre and scale from the map itself), good to about half a metre.
Heights: written on the sections of its own plan in the committee's engineering archive, file 790186 (1979): the hall's
roof edge +5.85, the lower roof +4.00 with a concrete cornice round it up to +5.85, the air duct +6.50. Measured there: the
raised middle of the duct (7.4) and the annex (3.9). Until 25.12.2026 they came from a print in a private blog, too small
to read, and were 0.2 to 0.7 m too high.
Left out on purpose: the inside, the partial basement, doors.
"""
import json
import math
import sys

URL = "https://ngm.bartech-net.co.il/PermitApplicationDetails?Definement_Entity_Type=51&Entity_Type=P&Entity_Number=790186"
GIS = "https://mg1.gis-net.co.il/NegevMaaraviGis/"
PX, CX, CY = 5.764, 732, 401.7                       # screen pixels a metre, the map centre on the screen
LNG, LAT = 34.49246686802581, 31.424245093759772     # the map centre, ITM 151761.07 592696.16
TURN = math.radians(-0.375)                          # ITM north against true north here
HALL = [(491, 365), (613, 248), (672, 261), (722, 321), (716, 344), (571, 489), (569, 489), (491, 408)]
SERVICE = [(716, 344), (722, 321), (754, 317), (784, 340), (784, 364), (900, 365), (900, 415), (896, 527),
           (780, 523), (726, 553), (598, 553), (571, 533), (569, 489), (571, 489)]
ANNEX = [(900, 365), (920, 365), (919, 345), (974, 346), (974, 415), (900, 415)]
ROOF, LOW, ANNEX_H, DUCT, BOX, WALL = 5.85, 4.0, 3.9, 6.5, 7.4, 0.4


def m(p):
    x, y = (p[0] - CX) / PX, (CY - p[1]) / PX
    return [round(x * math.cos(TURN) - y * math.sin(TURN), 2), round(x * math.sin(TURN) + y * math.cos(TURN), 2)]


def area(r):
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(r, r[1:] + r[:1]))) / 2


def floor(k, b, t, r):
    return {"k": k, "b": b, "t": t, "a": round(area(r), 1), "r": [r]}


def strip(a, b, w):
    """a strip of width w along a-b, on its right side (inside, for corners listed clockwise)"""
    d = math.dist(a, b)
    n = [(b[1] - a[1]) / d * w, -(b[0] - a[0]) / d * w]
    return [a, b, [round(b[0] + n[0], 2), round(b[1] + n[1], 2)], [round(a[0] + n[0], 2), round(a[1] + n[1], 2)]]


def main(out, ground):
    hall, service, annex = ([m(p) for p in r] for r in (HALL, SERVICE, ANNEX))
    f = [floor("ground", 0, ROOF, hall), floor("ground", 0, LOW, service), floor("ground", 0, ANNEX_H, annex)]
    for a, b in zip(service[1:-2], service[2:-1]):   # the concrete cornice round the lower roof
        f.append(floor("roof", LOW, ROOF, strip(a, b, WALL)))
    a, b = m((571, 489)), m((716, 344))              # the air duct on the lower roof, along the hall
    at = lambda q: [round(a[i] + (b[i] - a[i]) * q, 2) for i in (0, 1)]
    for lo, hi, t in ((.09, .42, DUCT), (.42, .58, BOX), (.58, .91, DUCT)):
        f.append(floor("roof", LOW, t, strip(at(lo), at(hi), 3.65)))
    built = round(area(hall) + area(service) + area(annex))
    md = {"at": [round(LNG, 7), round(LAT, 7)], "f": f, "id": "neg-beeri-dining-hall", "name": "חדר האוכל, קיבוץ בארי",
          "tik": "790186", "url": URL, "year": 1983, "zero": round(ground, 1), "zest": True, "place": "gis", "place_m": 1,
          "area": [built, None], "floors": 1, "below": 0, "tag": "מודל לפי תוכנית ההגשה, לא לפי מה שנבנה",
          "vol": {"asof": "לפי צילום אוויר מ-2022",
                  "outline": ["שכבת המבנים, הוועדה המקומית נגב מערבי", GIS],
                  "heights": ["חתכי תוכנית ההגשה מ-1979, תיק 790186, הוועדה המקומית נגב מערבי", URL]},
          "more": "הגבהים כתובים בחתכים של תוכנית ההגשה, והמתאר הוא של המבנה כפי שהוא במפת הוועדה. המבנה עצמו לא נמדד. גובה האגף המזרחי הקטן והחלק המוגבה של תעלת האוויר נמדדו מהשרטוט. "
                  "פנים המבנה לא מוצג."}
    json.dump({"city": "הנגב המערבי", "archive": "הוועדה המקומית לתכנון ובנייה נגב מערבי", "m": [md]}, open(out, "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))
    print(built, "m2,", len(f), "parts")


main(sys.argv[1], float(sys.argv[2]))
