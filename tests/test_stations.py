"""Underground stations from OVER's rows (server/stations.py)."""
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

    def test_bad_rows_are_left_out(self):
        bad = [row("room", "x", (1, 1), (2, 2)), row("vault", "x", (1, None), (2, 2)), row("vault", "x", (1, 1), (float("nan"), 2)), row("vault", "x", (1, 1), (2, 2), how="guess"),
               {"properties": {}, "geometry": None}]
        self.assertEqual(len(stations.build(ROWS + bad)[0][0]["parts"]), 3)
        self.assertEqual(stations.build([ROWS[2], *bad])[0], [])             # no platform: no station
        self.assertEqual(stations.build([row("platform", "p", (1, 1), (2, 2), url="javascript:x")])[1]["1"]["u"], "")


if __name__ == "__main__":
    unittest.main()
