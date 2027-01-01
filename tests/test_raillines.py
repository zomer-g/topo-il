"""A railway with a long tunnel as one line (server/raillines.py), and the tunnels told by it (server/tunnels.py)."""
import unittest

from server import raillines, tunnels
from server.bridgeheights import Plans, dist, roads_of

LAT, M = 31.8, 1 / (111320 * 0.8499)


def way(i, x0, x1, **tags):
    n = max(1, round(abs(x1 - x0) / 100))
    return {"geometry": {"type": "LineString", "coordinates": [[35 + (x0 + (x1 - x0) * k / n) * M, LAT] for k in range(n + 1)]}, "properties": {"osm_id": i, "railway": "rail", "tag_value": "rail", **tags}}


TRACK = [way(1, 0, 2000), way(2, 2000, 4000, tunnel="yes"), way(3, 4000, 6000)]
OPEN = {"open_start": "yes", "open_end": "yes"}


def ground(lon, lat):
    """The track's own line climbs 1%; the ground is 8 m off at the first mouth, and a hill stands over the tunnel."""
    x = (lon - 35) / M
    return 100 + x / 100 + (80 if 2040 < x < 3960 else 0) + (8 if 1960 < x <= 2040 else 0)


class RailLines(unittest.TestCase):
    def setUp(self):
        self.rails = roads_of(TRACK)
        self.assertTrue(self.rails[2]["tunnel"])

    def test_one_line_lets_go_of_a_bad_mouth(self):
        f = raillines.fit(self.rails, ground)
        for a, b in ((s[1], s[2]) for s in f.segs):
            if dist(a[:2], b[:2]) > 5:
                self.assertLess(abs(b[2] - a[2]) / dist(a[:2], b[:2]), .031)
        at = lambda x: f.at((35 + (x - 50) * M, LAT), (35 + x * M, LAT), (35 + (x + 50) * M, LAT))[0]
        self.assertAlmostEqual(at(2000), 120, delta=3)
        self.assertAlmostEqual(at(3000), 130, delta=3)

    def test_nothing_without_a_long_tunnel(self):
        self.assertEqual(raillines.fit(roads_of([TRACK[0]]), ground).segs, [])

    def test_a_tunnel_to_a_station_goes_down_to_the_plans_height(self):
        plans = Plans([{"properties": {"plan": "p", "plan_name": "n", "url": "https://x", "axis": "a", "station": s, "height": 150}, "geometry": {"coordinates": [35 + s * M, LAT]}} for s in (3700, 3800, 3900, 4000)])
        ground = lambda lon, lat: globals()["ground"](lon, lat) + (80 if (lon - 35) / M >= 3960 else 0)      # a station under the hill
        line = raillines.fit(roads_of(TRACK[:2]), ground, plans)
        row = way(2, 2000, 4000, **{**OPEN, "open_end": "no"})
        self.assertFalse(tunnels.build([row], ground)[0]["ok"])
        t, = tunnels.build([row], ground, line, plans)
        self.assertTrue(t["ok"])
        self.assertEqual((t["l"], t["pl"], t["o"]), (1, "p", [True, False]))
        self.assertAlmostEqual(t["p"][-1][2], 150, delta=.3)
        self.assertEqual(t["p"][0][2], t["p"][0][3])                        # its mouth is at our ground
        self.assertTrue(all(abs(b[2] - a[2]) / dist(a[:2], b[:2]) < .045 for a, b in zip(t["p"], t["p"][1:])))

    def test_a_dead_end_no_plan_tells_has_no_height(self):
        row = way(2, 2000, 4000, **{**OPEN, "open_end": "no"})
        self.assertFalse(tunnels.build([row], ground, raillines.fit(self.rails, ground), Plans())[0]["ok"])


if __name__ == "__main__":
    unittest.main()
