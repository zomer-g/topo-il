"""Tunnels: which get an estimated height, and which must not (server/tunnels.py)."""
import unittest

from server import tunnels

LAT = 32.0
M = 1 / (111320 * 0.848)          # one metre east, in degrees, at 32 north


def way(i, x0, x1, start="yes", end="yes", **tags):
    n = 6
    pts = [[35 + (x0 + (x1 - x0) * k / n) * M, LAT] for k in range(n + 1)]
    return {"geometry": {"type": "LineString", "coordinates": pts},
            "properties": {"osm_id": i, "highway": "trunk", "open_start": start, "open_end": end, **tags}}


def hill(lon, lat):
    """100 m at the west portal, 110 at 1,000 m, a mountain between."""
    x = (lon - 35) / M
    return 100 + x / 100 + (80 if 60 < x < 940 else 0)


class Tunnels(unittest.TestCase):
    def test_straight_between_the_portals(self):
        t = tunnels.build([way(1, 0, 1000, name="מנהרה", ref="23")], hill)[0]
        self.assertTrue(t["ok"])
        self.assertEqual((t["n"], t["r"], t["o"]), ("מנהרה", "23", [True, True]))
        self.assertAlmostEqual(t["p"][0][2], 100, delta=.2)
        self.assertAlmostEqual(t["p"][-1][2], 110, delta=.2)
        mid = t["p"][len(t["p"]) // 2]
        self.assertAlmostEqual(mid[2], 105, delta=1)
        self.assertGreater(mid[3] - mid[2], 70)
        self.assertTrue(all(p[2] <= p[3] for p in t["p"]))

    def test_two_ways_make_one_line(self):
        a, b = tunnels.build([way(1, 0, 400, end="no"), way(2, 400, 1000, start="no")], hill)
        self.assertTrue(a["ok"] and b["ok"])
        self.assertAlmostEqual(a["p"][-1][2], 104, delta=.5)
        self.assertEqual(a["o"], [True, False])

    def test_no_height_where_the_estimate_fails(self):
        no = lambda f, g=hill: self.assertFalse(tunnels.build(f, g)[0]["ok"])
        no([way(1, 0, 1000, end="no")])                                        # an end under the ground
        no([way(1, 0, 1000)], lambda lon, lat: 100 - (30 if 300 < (lon - 35) / M < 700 else 0))   # above a valley
        no([way(1, 0, 500)], lambda lon, lat: 100 + (lon - 35) / M * .2)      # a grade of 20%
        no([way(1, 0, 1000)], lambda lon, lat: float("nan"))
        self.assertEqual(len(tunnels.build([way(1, 0, 1000, end="no")], hill)[0]["p"][0]), 2)   # and none is sent

    def test_a_railway_needs_both_portals(self):
        rail = {"highway": None, "railway": "rail"}
        a, b = tunnels.build([way(1, 0, 400, end="no", **rail), way(2, 400, 1000, start="no", **rail)], hill)
        self.assertFalse(a["ok"] or b["ok"])
        self.assertTrue(tunnels.build([way(1, 0, 1000, **rail)], hill)[0]["ok"])

    def test_left_out(self):
        self.assertEqual(tunnels.build([way(1, 0, 1000, highway="footway")], hill), [])

    def test_a_portal_goes_up_to_the_track_that_enters_it(self):
        a = {"id": 1, "o": [True, True], "ok": True, "p": [[35.0, 31.0, 100.0, 100.0], [35.005, 31.0, 105.0, 150.0], [35.01, 31.0, 110.0, 110.0]]}
        b = {"id": 2, "o": [True, False], "ok": False, "p": [[35.0, 31.1], [35.01, 31.1]], "h": [200.0, None]}
        raised = [[[34.99, 31.0, 104.0, 90.0], [35.0, 31.0, 106.0, 100.0]], [[35.01, 31.0, 108.0, 110.0], [35.02, 31.0, 109.0, 100.0]], [[35.0, 31.1, 203.0, 200.0], [34.9, 31.1, 203.0, 200.0]]]
        x, y = tunnels.tied([a, b], raised)
        self.assertEqual([q[2] for q in x["p"]], [106.0, 108.0, 110.0])     # its other end, where the track comes lower, stays
        self.assertEqual(y["h"], [203.0, None])
        self.assertEqual([a["p"][0][2], b["h"]], [100.0, [200.0, None]])    # what is kept does not change
        self.assertEqual(tunnels.tied([a], [])[0], a)

    def test_a_short_one_is_a_line_without_a_height(self):
        """The page draws it as dashes in place of the base map's: left out, the road would have a gap."""
        t, = tunnels.build([way(2, 0, 30)], hill)
        self.assertFalse(t["ok"])
        self.assertEqual({len(p) for p in t["p"]}, {2})
        self.assertEqual(len(t["h"]), 2)                                       # the ground at its mouths
        self.assertIsNone(tunnels.build([way(1, 0, 1000, end="no")], hill)[0]["h"][1])
        self.assertTrue(t["m"])


if __name__ == "__main__":
    unittest.main()
