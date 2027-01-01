"""Bridges: which are raised over the ground, and which must stay a line on it (server/bridges.py)."""
import unittest

from server import bridges

LAT = 32.0
M = 1 / (111320 * 0.848)          # one metre east, in degrees, at 32 north


def way(i, x0, x1, start="yes", end="yes", **tags):
    pts = [[35 + (x0 + (x1 - x0) * k / 4) * M, LAT] for k in range(5)]
    tags = {"highway": "trunk", **tags}
    return {"geometry": {"type": "LineString", "coordinates": pts}, "properties": {"osm_id": i, "open_start": start, "open_end": end, **tags}}


def valley(lon, lat):
    """100 m at the west end, 104 at 400 m, a valley 40 m deep between."""
    x = (lon - 35) / M
    return 100 + x / 100 - (40 if 60 < x < 340 else 0)


class Bridges(unittest.TestCase):
    def test_straight_between_its_ends(self):
        b, = bridges.build([way(1, 0, 400, bridge_name_he="גשר", ref="89", lanes="2")], valley)[0]
        self.assertTrue(b["ok"])
        self.assertEqual((b["c"], b["ramp"], b["n"], b["r"], b["w"]), ("trunk", 0, "גשר", "89", 9.0))
        mid = b["p"][len(b["p"]) // 2]
        self.assertAlmostEqual(mid[2], 102, delta=.3)
        self.assertAlmostEqual(mid[2] - mid[3], 40, delta=.3)
        self.assertTrue(all(p[2] >= p[3] for p in b["p"]))

    def test_a_bridge_in_two_pieces_is_one(self):
        """The second piece alone is low; it goes on from the first, so both are raised, at one height where they meet."""
        a, b = sorted(bridges.build([way(1, 0, 300, end="no"), way(2, 300, 400, start="no")], valley)[0], key=lambda t: t["id"])
        self.assertTrue(a["ok"] and b["ok"])
        self.assertEqual(a["p"][-1], b["p"][0])

    def test_no_road_of_a_single_point_is_left(self):
        """Four of them stopped the whole map from drawing (2027-01-01)."""
        one = {"c": "minor", "p": [[35.0, 32.0, 101.0, 100.0]]}
        two = {"c": "minor", "p": [[35.1, 32.0, 100.0, 100.0], [35.101, 32.0, 100.0, 100.0]]}
        side = [one, two]
        bridges._down([], side)
        self.assertEqual(side, [two])

    def test_a_raised_road_that_ends_in_the_air_comes_down(self):
        line = lambda x0, n, h: {"p": [[x0 + k * .0002, 32.0, h, 100] for k in range(n)]}
        lone, joined, deck = line(35.0, 16, 106), line(35.1, 8, 106), {"ok": True, **line(35.1 + 7 * .0002, 5, 106)}
        joined["p"][0][2] = 100
        deck["p"][0][0] = joined["p"][-1][0]
        bridges._down([deck], [lone, joined])
        self.assertEqual([lone["p"][0][2], lone["p"][-1][2]], [100, 100])
        self.assertEqual(lone["p"][8][2], 106)      # 150 m from either end: as it was
        self.assertEqual(joined["p"][-1][2], 106)

    def test_a_short_last_piece_comes_down_with_the_one_before_it(self):
        piece = lambda x0, x1, h: {"p": [[35 + x0 * M, 32.0, h, 100], [35 + x1 * M, 32.0, h, 100]]}
        deck, far, last = {"ok": True, **piece(0, 100, 104)}, piece(100, 190, 104), piece(190, 200, 104)
        bridges._down([deck], side := [far, last])
        self.assertEqual(len(side), 2)
        self.assertEqual(last["p"][1][2], 100)
        self.assertAlmostEqual(last["p"][0][2], 100.5, delta=.3)            # not four metres down in ten
        self.assertEqual(far["p"][1][2], last["p"][0][2])

    def test_no_cliff_where_the_road_past_a_bridge_is_not_known(self):
        piece = lambda x0, x1, h: {"p": [[35 + x0 * M, 32.0, h, 100], [35 + x1 * M, 32.0, h, 100]]}
        bridges._down([{"ok": True, **piece(0, 100, 106)}], side := [piece(100, 110, 106)])
        self.assertEqual(side, [])

    def test_stays_on_the_ground(self):
        no = lambda f, g=valley: self.assertTrue(all(not b["ok"] and len(b["p"][0]) == 2 for b in bridges.build(f, g)[0]))
        no([way(1, 0, 400)], lambda x, y: 50.0)                         # an overpass on flat ground: nobody knows its height
        no([way(1, 0, 400, end="no")], valley)                          # an end that comes down to nothing we know
        no([way(1, 0, 400)], lambda x, y: float("nan"))                 # outside our heights
        no([way(1, 0, 400, end="no"), way(2, 400, 420, start="no")], lambda x, y: valley(x, y) + (90 if x > 35 + 410 * M else 0))   # a cliff, no road

    def test_only_roads_and_railways_the_base_map_draws(self):
        out = bridges.build([way(1, 0, 400, highway="footway"), way(2, 0, 400, highway="service"),
                             way(3, 500, 900, highway=None, railway="light_rail"), way(4, 1000, 1400, highway="motorway_link")], valley)[0]
        self.assertEqual(sorted((b["c"], b["ramp"]) for b in out), [("motorway", 1), ("transit", 0)])

    def test_a_row_that_comes_twice_is_one(self):
        self.assertEqual(len(bridges.build([way(1, 0, 400), way(1, 0, 400)], valley)[0]), 1)


class OnModels(unittest.TestCase):
    """A bridge that has a model of its own permit is laid on that model (the Chords Bridge, Guy, 2027-01-01)."""
    AXIS = [(35 + x * M, LAT, 110.0) for x in range(0, 201, 20)]                       # 200 m to the east, level
    MODEL = {"id": "m-1", "tik": "77/1.00", "at": [35 + 100 * M, LAT], "zero": 100,
             "f": [{"k": "upper", "b": 8, "t": 10.3, "r": [[[-100, -6], [100, -6], [100, 6], [-100, 6]]]}]}

    class Plans:
        def axis(self, plan):
            return OnModels.AXIS if plan == "77/1" else None

    @staticmethod
    def track(y, **more):
        return {"c": "transit", "w": 5, "p": [[35 + x * M, LAT + y / 110574, 109.8, 100.0] for x in range(0, 201, 25)], **more}

    def test_two_tracks_lie_on_the_model(self):
        got = bridges.on_models([self.track(1, id=1, pl="77/1"), self.track(-5, id=2, pl="77/1")], [self.MODEL], self.Plans())
        for b, side, end in zip(got, (3, -3), (1, -5)):
            self.assertEqual(b["md"], "m-1")
            y = [(q[1] - LAT) * 110574 for q in b["p"]]
            mid = min(range(len(y)), key=lambda i: abs(b["p"][i][0] - 35 - 100 * M))
            self.assertAlmostEqual(y[mid], side, delta=.2)                              # 6 m apart, the same to each side of the axis
            self.assertAlmostEqual(y[0], end, delta=.2)                                 # and back on the line of the base map at the ends
            self.assertAlmostEqual(b["p"][mid][2], 110, delta=.05)
            self.assertAlmostEqual(b["p"][mid][2] + b["mo"], 110.3, delta=.1)           # the surface of the model

    def test_only_the_model_of_the_same_permit(self):
        b = [self.track(1, id=1, pl="88/2")]
        self.assertEqual(bridges.on_models(b, [self.MODEL], self.Plans()), b)
        b = [self.track(1, id=1)]
        self.assertEqual(bridges.on_models(b, [self.MODEL], self.Plans()), b)

    def test_what_is_far_over_the_model_is_not_on_it(self):
        b = self.track(1, id=1, pl="77/1")
        high = {**self.MODEL, "f": [{**self.MODEL["f"][0], "t": 4}]}
        self.assertNotIn("md", bridges.on_models([b], [high], self.Plans())[0])


if __name__ == "__main__":
    unittest.main()
