"""Writes tests/fixtures/bridge-elements.geojson: an invented bridge, for tests only. Its plan is named "בדיקה", which the
server drops from whatever OVER answers. It lies on the real bridges of road 16 at Motza, so that the card can be tried in a
local map: BRIDGE_ELEMENTS_FILE=tests/fixtures/bridge-elements.geojson. Every number in it is made up.

  python tests/fixtures/make_bridge_elements.py <bridges json> <way>
"""
import json, math, sys, os
sys.path.insert(0, os.getcwd())
from server.bridgefull import Axis, TEST

b = next(b for b in json.load(open(sys.argv[1], encoding="utf8"))["t"] if b["id"] == int(sys.argv[2]))
o, out = b["p"][0][:2], []
ax = Axis([], o)
d = 0
for i, p in enumerate(b["p"]):
    d += math.dist(ax.xy(b["p"][i - 1]), ax.xy(p)) if i else 0
    ax.line.append((d, ax.xy(p)))
L = d


def row(role, line, road, kind, el, s, v, at, side=0, how="read", sheet="חתך לאורך 1", note=""):
    out.append({"type": "Feature", "properties": {"plan": TEST, "plan_name": "נתונים מומצאים לבדיקה", "approved": "", "url": "", "sheet": sheet, "bridge": "גשר לדוגמה", "osm_way": str(b["id"]), "role": role, "line": line,
                "road": road, "kind": kind, "element": el, "station": round(s, 2), "side": side, "value": v, "how": how, "note": note}, "geometry": {"type": "Point", "coordinates": at}})


top = lambda s: 600 + .02 * s
for i in range(int(L // 20) + 2):
    s = min(L, i * 20)
    at = ax.ll(*ax.point(s))
    row("deck", "A", "כביש עליון", "road", "surface", s, round(top(s), 2), at)
    row("deck", "A", "כביש עליון", "road", "depth", s, round(2.4 - .8 * math.sin(math.pi * min(1, s / L)), 2), at, how="calculated", sheet="חתך אופייני 3", note="הפרש בין הכביש לתחתית בחתך")
for s in range(0, int(L) + 60, 50):
    s = min(L, s)
    at = ax.ll(*ax.point(s))
    for el, v in (("fall_left", 2), ("fall_right", -2), ("edge_left", 6), ("edge_right", 6)):
        row("deck", "A", "כביש עליון", "road", el, s, v, at, sheet="חתך אופייני 3")
for s in (0, L):
    row("deck", "A", "כביש עליון", "road", "abutment", s, None, ax.ll(*ax.point(s)), sheet="תנוחה 2")
for s in (L * .2, L * .5, L * .8):
    row("deck", "A", "כביש עליון", "road", "pier", s, None, ax.ll(*ax.point(s)), sheet="תנוחה 2")


def under(line, road, kind, where, h, grade, full, clear=None):
    for j in range(5):
        t = j * 20
        at = ax.ll(*ax.point(where, t - 40))
        row("under", line, road, kind, "surface", t, round(h + grade * (t - 40), 2), at, sheet="חתך לאורך " + line)
        if full:
            for el, v in (("fall_left", -2), ("fall_right", -2), ("edge_left", 5), ("edge_right", 5)):
                row("under", line, road, kind, el, t, v, at, sheet="חתך אופייני 4")
    if clear:
        row("under", line, road, kind, "clearance", 40, clear, ax.ll(*ax.point(where)), sheet="חתך לאורך " + line, note="גבריט מינימלי")


under("B", "כביש תחתון", "road", L * .35, top(L * .35) - 7.4, .01, True, 5.2)
under("C", "מסילה", "rail", L * .65, top(L * .65) - 9.6, 0, False)
row("under", "D", "דרך שירות", "road", "surface", 0, None, ax.ll(*ax.point(L * .9)), how="missing", sheet="")
seen = {}
for f in out:
    p = f["properties"]
    seen[p["line"], p["element"], p["station"], p["side"]] = f
with open("tests/fixtures/bridge-elements.geojson", "w", encoding="utf8", newline="\n") as f:
    f.write('{"type":"FeatureCollection","features":[\n' + ",\n".join(json.dumps(x, ensure_ascii=False, separators=(",", ":")) for x in seen.values()) + "\n]}\n")
print(len(seen), round(L))
