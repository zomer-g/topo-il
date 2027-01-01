"""Railways under construction, from OVER's table to the map's list (server/rails.py)."""
import math
import unittest

from server import rails


def way(i, pts=((35, 32), (35.1, 32)), **tags):
    return {"geometry": {"type": "LineString", "coordinates": [list(p) for p in pts]}, "properties": {"osm_id": i, **tags}}


class Rails(unittest.TestCase):
    def test_kind_name_and_date(self):
        t = rails.build([way(1, construction="rail", name="Line 431", name_he="מסילת 431", opening_date="2027", bridge="yes", tunnel="no")])[0]
        self.assertEqual((t["k"], t["n"], t["d"], t["b"]), ("rail", "מסילת 431", "2027", 1))
        self.assertNotIn("t", t)
        self.assertEqual(t["p"], [[35, 32], [35.1, 32]])

    def test_the_kind_may_stand_in_another_tag_or_in_none(self):
        a, b, c = rails.build([way(1, planned="light_rail", tunnel="yes"), way(2), way(3, construction="yes", railway_construction="subway")])
        self.assertEqual((a["k"], a["t"], b["k"], c["k"]), ("light", 1, "", "light"))

    def test_what_is_no_line_is_left_out(self):
        self.assertEqual(rails.build([way(1, pts=((35, 32),)), {"properties": {"osm_id": 2}, "geometry": None}]), [])

    def test_a_track_comes_down_from_a_bridge_of_a_plan(self):
        M, L = 1 / (111320 * math.cos(math.radians(32))), lambda x, y=0: [round(35 + x * M, 7), round(32 + y / 110574, 7)]
        deck = {"rail": True, "line": [L(x) for x in range(0, 301, 10)], "up": [109.0] * 31, "gr": [100.0] * 31}
        tracks = rails.build([way(1, pts=(L(-100, 2), L(350, 2)), construction="rail"), way(2, pts=(L(1500, 2), L(350, 2)), construction="rail"),
                              way(3, pts=(L(350, 2), L(350, 400)), construction="rail"), way(4, pts=(L(0, 900), L(300, 900)), construction="rail")])
        out, up = rails.join(tracks, [deck], lambda lon, lat: 100.0)
        east = next(s for s in up if s["a"] == deck["line"][-1])
        self.assertAlmostEqual(east["p"][0][2], 109, delta=.1)                  # from the bridge's height
        self.assertAlmostEqual(east["p"][-1][2], 100, delta=.1)                 # to the ground, 9 m at 3%
        self.assertAlmostEqual((east["p"][-1][0] - 35) / M, 600, delta=12)      # on along way 2, which goes straight on, and not way 3
        h = [p[2] for p in east["p"]]
        self.assertEqual(h, sorted(h, reverse=True))
        one = [t for t in out if t["id"] == 1]
        self.assertEqual([bool(t.get("o")) for t in one], [True])               # the west slope, the bridge and the east slope
        two = sorted(((t["p"][0][0] - 35) / M, bool(t.get("o"))) for t in out if t["id"] == 2)
        self.assertEqual([o for _, o in two], [True, False])
        self.assertEqual([t.get("o") for t in out if t["id"] in (3, 4)][-1], None)

    def test_a_bridge_on_the_ground_needs_no_slope(self):
        deck = {"rail": True, "line": [[35, 32], [35.001, 32], [35.002, 32]], "up": [100.5] * 3, "gr": [100.0] * 3}
        self.assertEqual(rails.join(rails.build([way(1, construction="rail")]), [deck], lambda *p: 100.0)[1], [])


if __name__ == "__main__":
    unittest.main()
