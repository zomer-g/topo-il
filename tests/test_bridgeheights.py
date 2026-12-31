"""The height of a raised bridge from what is around it (server/bridgeheights.py)."""
import unittest

from server import bridgeheights as q, bridges

LAT = 32.0
M = 1 / (111320 * 0.848048)          # one metre east, in degrees, at 32 north
N = 1 / 110574


def road(i, x0, x1, t="trunk", y0=0, y1=0, **tags):
    pts = [[35 + (x0 + (x1 - x0) * k / 4) * M, LAT + (y0 + (y1 - y0) * k / 4) * N] for k in range(5)]
    return {"geometry": {"type": "LineString", "coordinates": pts}, "properties": {"osm_id": i, "tag_value": t, **tags}}


def deck(x0=0, x1=200, **tags):
    f = road(1, x0, x1)
    f["properties"] = {"osm_id": 1, "highway": "trunk", "open_start": "yes", "open_end": "yes", **tags}
    return f


class Roads:
    def __init__(self, *f):
        self.r = q.roads_of(f)

    def near(self, *box):
        return self.r


def run(ground, *roads):
    b, side = bridges.build([deck()], lambda x, y: ground((x - 35) / M), Roads(*roads))
    return b[0], side


def steepest(p):
    return max(abs(b[2] - a[2]) / q.dist(a, b) for a, b in zip(p, p[1:]))


VALLEY = lambda x: 100 - (20 if 40 < x < 160 else 0)


class Railway(unittest.TestCase):
    def test_a_railway_bridge_goes_on_to_its_tunnels(self):
        """The tracks up to the mouths lift it, though our ground at the deck's own ends is lower."""
        bed = lambda x: 100 if x < -29 or x > 229 else 90 if x < 40 or x > 160 else 60
        rail = lambda i, a, b, **k: road(i, a, b, "rail", **k)
        f = deck(highway=None, railway="rail")
        b, side = bridges.build([f], lambda x, y: bed((x - 35) / M), Roads(
            rail(2, -30, 0), rail(3, 200, 230), rail(4, -900, -30, tunnel="yes"), rail(5, 230, 1100, tunnel="yes")))
        self.assertTrue(b[0]["ok"])
        self.assertGreater(min(q[2] for q in b[0]["p"]), 96)
        self.assertEqual({s["c"] for s in side}, {"rail"})
        self.assertLess(steepest(b[0]["p"]), .036)


class Heights(unittest.TestCase):
    def test_true_ground_stays(self):
        b, side = run(VALLEY, road(2, -400, 0), road(3, 200, 600))
        self.assertAlmostEqual(b["p"][0][2], 100, delta=1)
        self.assertAlmostEqual(b["p"][-1][2], 100, delta=1)

    def test_the_mouth_of_a_tunnel_lifts_the_bridge(self):
        """Road 16 at Motza: the ground at the bridge's end is 20 m under a tunnel mouth 60 m on."""
        g = lambda x: 80 if 40 < x < 160 else 120 if x >= 259 else 100
        b, side = run(g, road(2, -400, 0), road(3, 200, 260), road(4, 260, 900, tunnel="yes"))
        self.assertGreater(b["p"][-1][2], 112)
        self.assertLess(steepest(b["p"]), .085)
        self.assertTrue(any(max(p[2] - p[3] for p in s["p"]) > 10 for s in side))       # the road up to the mouth is raised too

    def test_passes_over_the_road_below(self):
        g = lambda x: 100 - (3.5 if 40 < x < 160 else 0)
        b, _ = run(g, road(2, -400, 0), road(3, 200, 600), road(5, 60, 60.1, "secondary", -200, 200))
        p = min(b["p"], key=lambda p: abs((p[0] - 35) / M - 60))
        self.assertGreater(p[2] - p[3], 6)
        path, _ = run(g, road(2, -400, 0), road(3, 200, 600), road(5, 60, 60.1, "track", -200, 200))
        p = min(path["p"], key=lambda p: abs((p[0] - 35) / M - 60))
        self.assertGreater(p[2] - p[3], 3.4)

    def test_a_raised_road_does_not_end_in_the_air(self):
        """The next bridge on the road, flat by itself, is raised with the first one."""
        g = lambda x: 80 if 40 < x < 160 else 125 if x >= 339 else 100
        low = road(9, 230, 290)
        low["properties"] = {"osm_id": 9, "highway": "trunk", "open_start": "yes", "open_end": "yes"}
        r = Roads(road(2, -400, 0), road(3, 200, 230), road(5, 290, 340), road(4, 340, 900, tunnel="yes"))
        b, _ = bridges.build([deck(), low], lambda x, y: g((x - 35) / M), r)
        b = {t["id"]: t for t in b}
        self.assertTrue(b[9]["ok"])
        self.assertAlmostEqual(b[1]["p"][-1][2], b[9]["p"][0][2], delta=4)
        self.assertFalse(bridges.build([low], lambda x, y: g((x - 35) / M), r)[0][0]["ok"])

    def test_never_under_the_ground(self):
        b, side = run(VALLEY, road(2, -400, 0), road(3, 200, 600))
        self.assertTrue(all(p[2] >= p[3] for s in [b, *side] for p in s["p"]))

    def test_without_roads_the_straight_line_stays(self):
        class Broken:
            def near(self, *box):
                raise OSError("down")
        f = [deck()]
        g = lambda x, y: VALLEY((x - 35) / M)
        self.assertEqual(bridges.build(f, g, Broken())[0], bridges.build(f, g)[0])


if __name__ == "__main__":
    unittest.main()
