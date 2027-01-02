"""Underground stations from OVER's rows (server/stations.py)."""
import json
import unittest

from server import stations

RING = [[35.0, 31.0001], [35.0, 31.0], [35.01, 31.0], [35.01, 31.0001], [35.0, 31.0001]]


def row(kind, part, f, c, **kw):
    return {"geometry": {"type": "Polygon", "coordinates": [RING]},
            "properties": {"station": "תחנה", "plan": "1", "plan_name": "תוכנית", "approved": "2020-01-01", "url": "https://mavat.iplan.gov.il/x", "sheet": "חתך", "part": part, "name": part,
                           "kind": kind, "seq": 1, "floor_a": f[0], "floor_b": f[1], "top_a": c[0], "top_b": c[1], "how": "read", "note": "", **kw}}


ROWS = [row("platform", "platform", (700, 701), (701, 702)), row("block", "entrance", (760, 760), (780, 780)), row("vault", "hall", (705, 705), (712, 712))]


class Stations(unittest.TestCase):
    def test_depth_and_plans(self):
        (s,), plans = stations.build(ROWS)
        self.assertEqual((s["street"], s["platform"], s["rail"]), (780, 701.5, 700.5))
        self.assertAlmostEqual(s["L"], 954, delta=2)
        self.assertEqual([len(x["p"]) for x in s["parts"]], [4, 4, 4])      # the closing corner is dropped
        self.assertEqual(plans["1"]["u"], "https://mavat.iplan.gov.il/x")

    def test_a_planned_station(self):
        ring = [[35.0, 31.0], [35.001, 31.0], [35.0, 31.001], [35.0, 31.0]]
        door = row("floor", "entrance-site", (770, 770), (770, 770), status="planned")
        door["geometry"]["coordinates"] = [ring]
        (s,), _ = stations.build([row("platform", "platform-north", (700, 701), (701, 702), status="planned"), door])
        self.assertTrue(s["planned"])
        self.assertEqual((s["street"], len(s["parts"]), len(s["parts"][0]["p"])), (770, 2, 3))
        self.assertFalse(stations.build(ROWS)[0][0]["planned"])

    def test_street_openings(self):
        doors = [row("opening", "opening", (775, 775), (776, 776)), row("lift", "lifts", (705, 705), (778, 778)), row("stairs", "stairs", (775, 705), (775, 705)), row("block", "entrance-site", (790, 790), (791, 791))]
        (s,), _ = stations.build(ROWS + doors)
        self.assertEqual(s["street"], 775)                                   # the street is where one goes down, not a roof
        self.assertNotIn("entrance-site", [x["k"] for x in s["parts"]])      # no mark of "somewhere here" beside the real ones

    def test_the_red_line_entrances(self):
        rows = json.loads(stations.DOORS.read_text(encoding="utf8"))["features"]
        for n in {f["properties"]["station"] for f in rows}:
            mine = [f["properties"] for f in rows if f["properties"]["station"] == n]
            doors = [p for p in mine if p["kind"] == "opening"]
            self.assertEqual(len(doors), 2 if "ארלוזורוב" in n else 3, n)
            self.assertTrue(any(p["kind"] == "lift" for p in mine), n)
            self.assertTrue(all(p["how"] == "assumed" and p["note"] for p in mine))
            for p in mine:
                if p["kind"] in ("escalator", "stairs"):                     # from the street to the hall
                    self.assertIn(p["floor_a"], [d["floor_a"] for d in doors])

    def test_the_line_east_of_tel_aviv(self):
        whole = {"תחנת אהרונוביץ'", "תחנת גשר אם המושבות"}
        self.assertEqual({f["properties"]["station"] for f in stations.added([])}, whole)      # entrances alone are no station
        here = [row("platform", "platform-north", (2.5, 2.5), (2.8, 2.8), station="תחנת ביאליק"), row("floor", "entrance-site", (17, 17), (17, 17), station="תחנת ביאליק")]
        by = {s["n"]: s for s in stations.build(here + stations.added(here))[0]}
        self.assertEqual(set(by), whole | {"תחנת ביאליק"})
        self.assertEqual(sum(x["t"] == "opening" for x in by["תחנת ביאליק"]["parts"]), 3)
        for n in whole:
            s = by[n]
            hall = next(x for x in s["parts"] if x["k"] == "hall")
            ends = lambda k: [{x["f"][0], x["f"][1]} for x in s["parts"] if x["t"] == k]
            for k in ("stairs", "escalator"):                                  # two sets: to the hall from the street, and from it down
                self.assertTrue(all(hall["f"][0] in e for e in ends(k)), n)
                self.assertTrue(any(max(e) > hall["f"][0] for e in ends(k)) and any(min(e) < hall["f"][0] for e in ends(k)), n)
            for x in s["parts"]:                                                # no lift goes through the hall
                if x["t"] == "lift":
                    self.assertTrue(x["f"][0] == hall["f"][0] or x["c"][0] < hall["c"][0], n)
            self.assertTrue(8 < s["street"] - s["platform"] < 20 and s["L"] in range(78, 83), n)
            self.assertTrue(all(x["how"] == "assumed" and x["note"] for x in s["parts"]))

    def test_bad_rows_are_left_out(self):
        bad = [row("room", "x", (1, 1), (2, 2)), row("vault", "x", (1, None), (2, 2)), row("vault", "x", (1, 1), (float("nan"), 2)), row("vault", "x", (1, 1), (2, 2), how="guess"),
               {"properties": {}, "geometry": None}]
        self.assertEqual(len(stations.build(ROWS + bad)[0][0]["parts"]), 3)
        self.assertEqual(stations.build([ROWS[2], *bad])[0], [])             # no platform: no station
        self.assertEqual(stations.build([row("platform", "p", (1, 1), (2, 2), url="javascript:x")])[1]["1"]["u"], "")


if __name__ == "__main__":
    unittest.main()
