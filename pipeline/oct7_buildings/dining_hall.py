"""Be'eri dining hall: a model of the outer volume.

    python pipeline/oct7_buildings/dining_hall.py static/data/building-models-negev.json <ground m above sea level>

Outline: the buildings layer of the Western Negev planning committee's map (mg1.gis-net.co.il/NegevMaaraviGis),
read off the screen at 1:500 (map centre and scale from the map itself), good to about half a metre.
Heights: measured on the 1980 sections by the architect, Shimshon Heller, as printed in Michael Jacobson's blog
(michaelarch.wordpress.com, 24.3.2026). The figures on them are too small to read, so the scale comes from the
outline: 17.2 px a metre along section A, and section B gives 44 m for a hall that is 44.3 m on the map.
Left out on purpose: the inside, the partial basement, doors.
"""
import json
import math
import sys

URL = ("https://michaelarch.wordpress.com/2026/03/24/%D7%A1%D7%99%D7%91%D7%95%D7%91-%D7%91%D7%97%D"
       "7%93%D7%A8-%D7%94%D7%90%D7%95%D7%9B%D7%9C-%D7%91%D7%A7%D7%99%D7%91%D7%95%D7%A5-%D7%91%D7%90%D7%A8%D7%99-%D7%95%D7%9E%D7%95%D7%96%D7%9E%D7%A0%D7%99%D7%9D/")
GIS = "https://mg1.gis-net.co.il/NegevMaaraviGis/"
PX, CX, CY = 5.764, 732, 401.7                       # screen pixels a metre, the map centre on the screen
LNG, LAT = 34.49246686802581, 31.424245093759772     # the map centre, ITM 151761.07 592696.16
TURN = math.radians(-0.375)                          # ITM north against true north here
HALL = [(491, 365), (613, 248), (672, 261), (722, 321), (716, 344), (571, 489), (569, 489), (491, 408)]
SERVICE = [(716, 344), (722, 321), (754, 317), (784, 340), (784, 364), (900, 365), (900, 415), (896, 527),
           (780, 523), (726, 553), (598, 553), (571, 533), (569, 489), (571, 489)]
ANNEX = [(900, 365), (920, 365), (919, 345), (974, 346), (974, 415), (900, 415)]
ROOF, LOW, ANNEX_H, DUCT, WALL = 6.3, 4.2, 4.0, 7.2, 0.4   # ANNEX_H is a guess: the annex is not on the sections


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
    a, b = m((571, 489)), m((716, 344))              # the raised air duct on the hall's inner edge
    at = lambda q: [round(a[i] + (b[i] - a[i]) * q, 2) for i in (0, 1)]
    f.append(floor("roof", ROOF, DUCT, strip(at(.9), at(.1), 2.6)))
    built = round(area(hall) + area(service) + area(annex))
    md = {"at": [round(LNG, 7), round(LAT, 7)], "f": f, "id": "neg-beeri-dining-hall", "name": "חדר האוכל, קיבוץ בארי",
          "tik": "", "url": GIS, "year": 1983, "zero": round(ground, 1), "zest": True, "place": "gis", "place_m": 1,
          "area": [built, None], "floors": 1, "below": 0, "tag": "מעטפת חיצונית לפי מתאר, לא לפי תוכנית היתר",
          "vol": {"asof": "לפי צילום אוויר מ-2022",
                  "outline": ["שכבת המבנים, הוועדה המקומית נגב מערבי", GIS],
                  "heights": ["חתכי האדריכל שמשון הלר, 1980, בסקירה של מיכאל יעקובסון", URL]},
          "more": "הגבהים נמדדו מחתכי התכנון, ולא מהמבנה עצמו, וייתכנו סטיות של כמה עשרות סנטימטרים. "
                  "גובה האגף המזרחי הקטן ומידות תעלת האוויר שעל הגג משוערים. פנים המבנה לא מוצג."}
    json.dump({"city": "הנגב המערבי", "archive": "הוועדה המקומית לתכנון ובנייה נגב מערבי", "m": [md]}, open(out, "w", encoding="utf-8", newline="\n"), ensure_ascii=False, separators=(",", ":"))
    print(built, "m2,", len(f), "parts")


main(sys.argv[1], float(sys.argv[2]))
