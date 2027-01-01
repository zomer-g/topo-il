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


    def test_a_raised_track_ends_where_its_line_meets_the_ground(self):
        a, b = [35.0, LAT, 101.0, 100.0], [35.0 + 20 * M, LAT, 101.0, 101.0]
        u, v = q._until(a, b, -2)                                           # it falls two metres in twenty: after 6.7 it is down
        self.assertEqual(u, a)
        self.assertAlmostEqual((v[0] - 35) / M, 20 / 3, delta=.2)
        self.assertEqual(v[2], v[3])
        self.assertEqual(q._until(a, b, 0), (a, b))                         # it just comes to the ground there
        v, u = q._until(b, a, 2)                                            # the same the other way round
        self.assertEqual((u, v[2]), (a, v[3]))

    def test_a_tunnels_plan_does_not_pull_down_the_bridge_over_it(self):
        row = lambda s, h: {"properties": {"plan": "p", "axis": "a", "station": s, "height": h}, "geometry": {"coordinates": [35 + s * M, LAT]}}
        build = lambda h: bridges.build([deck()], lambda x, y: VALLEY((x - 35) / M), Roads(road(2, -400, 0), road(3, 200, 600)), q.Plans([row(0, h), row(100, h), row(200, h)]))[0][0]
        self.assertNotIn("pl", build(30))
        self.assertEqual(build(104).get("pl"), "p")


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


class Interchanges(unittest.TestCase):
    """On flat ground the DEM sees no bridge: what it passes over tells that it stands."""
    flat = staticmethod(lambda x: 100)
    ends = road(2, -500, 0), road(3, 200, 700)

    def test_over_a_road(self):
        b, side = run(self.flat, *self.ends, road(5, 100, 100.1, "motorway", -200, 200))
        self.assertTrue(b["ok"])
        self.assertTrue(6 < max(p[2] - p[3] for p in b["p"]) < 9)
        self.assertLess(steepest(b["p"]), .09)
        self.assertEqual(len(side), 2)                      # and the road climbs to it on both sides, from the ground
        for s in side:
            self.assertLess(min(p[2] - p[3] for p in s["p"]), .3)

    def test_over_a_stream_or_a_track_it_stays_a_line(self):
        self.assertFalse(run(self.flat, *self.ends)[0]["ok"])
        self.assertFalse(run(self.flat, *self.ends, road(5, 100, 100.1, "track", -200, 200))[0]["ok"])

    def test_one_bridge_over_another(self):
        top = road(9, 90, 90.1, y0=-100, y1=100)
        top["properties"] = {"osm_id": 9, "highway": "trunk", "layer": "2", "open_start": "yes", "open_end": "yes"}
        r = Roads(*self.ends, road(5, 60, 60.1, "motorway", -300, 300), road(6, 90, 90.1, y0=-600, y1=-100), road(7, 90, 90.1, y0=100, y1=600))
        t = {x["id"]: x for x in bridges.build([deck(layer="1"), top], lambda x, y: 100, r)[0]}
        top_of = lambda i: max(p[2] for p in t[i]["p"])
        self.assertGreater(top_of(9) - top_of(1), 5)

    def test_the_points_left_out_lie_on_the_line(self):
        p = [[35 + k * 20 * M, LAT, 100 + k, 100.0] for k in range(6)] + [[35 + (100 + k * 20) * M, LAT, 105.0, 100.0] for k in range(1, 6)]
        self.assertEqual([(q[2], round((q[0] - 35) / M)) for q in bridges._thin(p)], [(100, 0), (105, 100), (105.0, 200)])


class Joins(unittest.TestCase):
    """Guy, 31.12.2026: beside a bridge one carriageway stood on a wall and the other lay on the ground."""

    def test_a_road_that_came_down_does_not_rise_again(self):
        """Our ground is a metre or three off along a road, so a smooth line leaves it again and again."""
        over = [5, 5, 4, 2.6, 1, .3, 1.8, 2.8, 2.4, .2, 1.5]         # every 20 m from the bridge's end
        X = [(35 + 20 * k * M, LAT) for k in range(len(over))]
        g = q.np.full(len(over), 50.0)
        segs = [("b", [0, 1]), ("r", list(range(1, len(over))))]
        h = q._landed(g + over, g, segs, {"b": {"b": True}, "r": {"b": False}}, {"b"}, {}, X) - g
        self.assertLess(max(abs(h[:4] - over[:4])), .01)
        self.assertTrue(all(x < .01 for x in h[8:]), h)
        self.assertLess(max(h[5:]), 1.5)

    def test_two_carriageways_stand_level(self):
        """The ground under the second is 4 m lower: noise too, both carry one road."""
        one, two = deck(), deck()
        two["geometry"] = {"type": "LineString", "coordinates": [[x, y + 12 * N] for x, y in reversed(one["geometry"]["coordinates"])]}
        two["properties"] = {**one["properties"], "osm_id": 9}
        g = lambda x, y: VALLEY((x - 35) / M) - (4 if y > LAT + 6 * N else 0)
        b, _ = bridges.build([one, two], g, Roads(road(2, -400, 0), road(3, 200, 600), road(4, 0, -400, y0=12, y1=12), road(5, 600, 200, y0=12, y1=12)))
        mid = [min(t["p"], key=lambda p: abs((p[0] - 35) / M - 100))[2] for t in b]
        self.assertLess(abs(mid[0] - mid[1]), 2.5)


class FromPlans(unittest.TestCase):
    """Where an approved plan gives the heights they are kept, and a road that crosses the axis is left alone."""
    ends = road(2, -500, 0), road(3, 200, 700), road(5, 100, 100.1, "motorway", -200, 200)

    @staticmethod
    def level(x, h, **more):
        return {"geometry": {"type": "Point", "coordinates": [35 + x * M, LAT + 5 * N]}, "properties": {"plan": "1-1", "axis": "7", "station": x + 500, "height": h, "plan_name": "x", "url": "https://mavat.iplan.gov.il/", **more}}

    def test_the_bridge_stands_as_planned(self):
        design = lambda x: 109 - abs(x - 100) * .03
        p = q.Plans([self.level(x, design(x)) for x in range(-100, 301, 20)])
        b, side = bridges.build([deck()], lambda x, y: 100, Roads(*self.ends), p)
        self.assertEqual(b[0]["pl"], "1-1")
        self.assertTrue(all(abs(z[2] - design((z[0] - 35) / M)) < .4 for z in b[0]["p"]))
        self.assertEqual({s["c"] for s in side}, {"trunk"})
        for s in side:                                      # past the plan it comes down to the ground
            self.assertLess(min(z[2] - z[3] for z in s["p"]), .3)

    def test_a_plan_that_tells_one_place_sets_it_there(self):
        """A height read where a bridge passes a railway: kept, though lower than the room we would leave over the track."""
        roads = Roads(*self.ends, road(6, 100, 100.1, "rail", -200, 200))
        without, _ = bridges.build([deck()], lambda x, y: 100, roads)
        p = q.Plans([self.level(x, 105.5) for x in (80, 120)])
        b, _ = bridges.build([deck()], lambda x, y: 100, roads, p)
        top = lambda d: min(d["p"], key=lambda z: abs((z[0] - 35) / M - 100))[2]
        self.assertGreater(top(without[0]), 106.5)
        self.assertLess(abs(top(b[0]) - 105.5), .5)
        self.assertEqual((b[0]["pl"], b[0].get("part")), ("1-1", 1))

    def test_a_plan_elsewhere_or_a_bad_row_changes_nothing(self):
        far = q.Plans([self.level(x + 9000, 150) for x in (0, 20, 40)] + [self.level(0, None), {"properties": {}}, self.level(20, 1, plan="2", url="javascript:x")])
        self.assertEqual(far.names["2"]["u"], "")
        got, _ = bridges.build([deck()], lambda x, y: 100, Roads(*self.ends), far)
        self.assertEqual(got, bridges.build([deck()], lambda x, y: 100, Roads(*self.ends))[0])


class Squares(unittest.TestCase):
    def test_a_full_square_is_asked_again_in_quarters(self):
        r, asked = bridges.Roads(), []
        r.rails = {}

        def ask(table, where, one):
            asked.append(where["bbox"])
            x0, _, x1, _ = map(float, where["bbox"].split(","))
            return None if x1 - x0 > .05 else [road(1, 0, 50)]
        r._ask = ask
        self.assertEqual(set(r.near(35, LAT - .001, 35.001, LAT + .001)), {1})
        n = len(asked)
        self.assertEqual(set(r.near(35, LAT - .001, 35.001, LAT + .001)), {1})
        self.assertEqual(len(asked), n)                     # held, and the full one is not asked again


if __name__ == "__main__":
    unittest.main()
