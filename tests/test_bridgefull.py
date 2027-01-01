"""python -m unittest tests.test_bridgefull : a bridge with its elements and the clear height under it, no network."""
import gzip, json, math, os, unittest, urllib.error
from unittest import mock

from server import bridgefull as bf

O = (35.0, 32.0)
KX = 111320 * math.cos(math.radians(O[1]))
ll = lambda x, y: [O[0] + x / KX, O[1] + y / 110574]


def row(role, line, el, s, v, xy, side=0, how="read", **kw):
    return {"properties": {"plan": "1", "plan_name": "p", "url": "https://mavat.iplan.gov.il/x", "sheet": "חתך", "bridge": "b", "osm_way": "7", "role": role, "line": line, "road": line, "kind": "road", "element": el,
                           "station": s, "side": side, "value": v, "how": how, "note": "", **kw}, "geometry": {"coordinates": ll(*xy)}}


def deck(falls=(2, -2), edges=(6, 6), depth=2.0, gap=20):
    """A bridge eastward, 100 m: 110 m above the sea, rising 1%; its left side is the north."""
    out = [row("deck", "A", "surface", s, 110 + s * .01, (s, 0)) for s in range(0, 101, gap)]
    out += [row("deck", "A", "depth", s, depth, (s, 0)) for s in range(0, 101, gap)]
    for s in (0, 50, 100):
        out += [row("deck", "A", e, s, v, (s, 0)) for e, v in (("fall_left", falls and falls[0]), ("fall_right", falls and falls[1]), ("edge_left", edges and edges[0]), ("edge_right", edges and edges[1])) if v]
    return out


def under(x=50, h=100, falls=(-2, -2), edges=(5, 5), line="B", **kw):
    """A road northward under it at x, its station 40 under the bridge's axis."""
    out = [row("under", line, "surface", t, h, (x, t - 40), **kw) for t in range(0, 81, 20)]
    for t in (0, 40, 80):
        out += [row("under", line, e, t, v, (x, t - 40), **kw) for e, v in (("fall_left", falls and falls[0]), ("fall_right", falls and falls[1]), ("edge_left", edges and edges[0]), ("edge_right", edges and edges[1])) if v]
    return out


class Full(unittest.TestCase):
    def one(self, rows):
        b, = bf.build(rows)
        return b

    def test_clearance(self):
        b = self.one(deck() + under() + [row("under", "B", "clearance", 40, 5.2, (50, 0))])
        self.assertEqual((b["ways"], len(b["line"]), b["up"][0], b["up"][-1], b["un"][50]), ([7], 101, 110, 111, 108.5))
        c, = b["cross"]
        self.assertEqual(c["miss"], [])
        at = {i: clear for i, clear, *_ in c["at"]}
        self.assertEqual((min(at), max(at)), (45, 55))                          # as wide as the road below
        # the deck's south edge is 12 cm lower. In the road's middle there is less room than at its side, where it falls 10 cm
        self.assertAlmostEqual(at[50], 110.5 - 2 - .12 - 100, delta=.011)
        self.assertAlmostEqual(at[45], 110.45 - 2 - .12 - 99.9, delta=.011)
        want = min((110 + s * .01 - 2 - .12 - (100 - .02 * abs(s - 50)), s) for s in range(45, 56))
        self.assertEqual(c["min"], want[1])
        self.assertEqual([w["v"] for w in c["written"]], [5.2])

    def test_rays(self):
        """Against the same surfaces compared point by point, for a skew road."""
        k = math.sin(math.radians(30)), math.cos(math.radians(30))
        low = [row("under", "B", "surface", t, 100 + t * .03, (50 + (t - 40) * k[0], (t - 40) * k[1])) for t in range(0, 81, 20)]
        low += [row("under", "B", e, t, v, (50 + (t - 40) * k[0], (t - 40) * k[1])) for t in (0, 40, 80) for e, v in (("fall_left", 2), ("fall_right", -2), ("edge_left", 5), ("edge_right", 3))]
        c, = self.one(deck() + low)["cross"]
        best = 1e9
        for i in range(-400, 401):
            for j in range(-60, 61):
                x, y = 50 + i * .05, j * .1
                t, w = 40 + (x - 50) * k[0] + y * k[1], (x - 50) * k[1] - y * k[0]
                if -5 <= w <= 3:
                    best = min(best, 110 + x * .01 + .02 * y - 2 - (100 + t * .03 + (2 if w < 0 else -2) / 100 * abs(w)))
        self.assertAlmostEqual(min(a[1] for a in c["at"]), best, delta=.03)

    def test_what_is_missing_stays_missing(self):
        # no depth of the deck: no underside and no clear height, whatever else is known
        c, = (b := self.one([r for r in deck() if r["properties"]["element"] != "depth"] + under()))["cross"]
        self.assertEqual((c["at"], c["miss"], set(b["un"])), ([], ["underside"], {None}))
        self.assertNotIn("min", c)
        # no crossfall: the axis alone, and it is said
        c, = self.one(deck(falls=None) + under())["cross"]
        self.assertEqual(c["miss"], ["deck_fall"])
        self.assertAlmostEqual(min(a[1] for a in c["at"]), 8.45, delta=.06)
        c, = self.one(deck() + under(edges=None, falls=None))["cross"]
        self.assertEqual((c["miss"], len(c["at"]) <= 2), (["low_fall", "low_edges"], True))
        # readings too far apart are not joined, and nothing goes on past the last one
        b = self.one(deck(gap=50) + under(30))
        self.assertEqual((b["up"][25], b["cross"][0]["at"]), (None, []))
        # a depth read at one place only is a depth there
        one = [r for r in deck() if r["properties"]["element"] != "depth"] + [row("deck", "A", "depth", 20, 2, (20, 0))]
        self.assertEqual([i for i, v in enumerate(self.one(one + under())["un"]) if v is not None], [20])
        self.assertEqual([o["how"] for o in b["of"] if o["e"] == "pier"], ["missing"])

    def test_underside_read_across(self):
        rows = [r for r in deck() if r["properties"]["element"] != "depth"] + [row("deck", "A", "underside", s, v, (s, -w), side=w) for s in range(0, 101, 20) for w, v in ((-6, 108), (0, 107), (6, 108))]
        c, = self.one(rows + under())["cross"]
        self.assertAlmostEqual(c["at"][5][1], 7, delta=.01)                      # a box girder: its middle is the lowest

    def test_each_crossing_by_itself(self):
        b = self.one(deck() + under(80, line="C", h=103) + under(20, line="B"))
        self.assertEqual([c["road"] for c in b["cross"]], ["B", "C"])
        self.assertLess(b["cross"][1]["at"][0][1], b["cross"][0]["at"][0][1])

    def test_ends_and_piers(self):
        b = self.one(deck() + [row("deck", "A", "abutment", s, None, (s, 0)) for s in (10, 90)] + [row("deck", "A", "pier", s, None, (s, 0)) for s in (5, 30, 70)])
        self.assertEqual((len(b["line"]), b["piers"], b["cross"]), (81, [20, 60], []))

    def test_a_railway_bridge_over_ground(self):
        """The ground along the bridge is no crossing of its own: it comes last, and is marked. The deck's edges and abutments go to the page."""
        rows = deck() + [row("deck", "A", "abutment", 0, None, (0, 0))] + under(line="B")
        ground = [row("under", "G", "surface", s, 90, (s, 0), kind="ground") for s in range(0, 101, 20)]
        for r in rows:
            r["properties"]["kind"] = "rail"
        b = self.one(rows + ground)
        self.assertEqual(([c["ground"] for c in b["cross"]], len(b["cross"][1]["at"]), b["rail"], b["ends"], b["edge"][50]), ([False, True], 101, True, [0], (6, 6)))

    def test_levels_for_the_reckoning(self):
        """Only roads, and only what was read along the road itself: not a railway's, the ground's, or a road's read along the bridge above."""
        across = [row("under", "C", "surface", s, 95, (s, 0)) for s in range(41, 56, 2)]
        rows = deck() + under() + across + [row("under", "G", "surface", s, 90, (s, 0), kind="ground") for s in range(0, 101, 20)]
        with mock.patch.object(bf.DAILY, "fetch", lambda: rows):
            self.assertEqual({r["properties"]["axis"] for r in bf.levels()}, {"b/A", "b/B"})
        for r in rows[:len(deck())]:
            r["properties"]["kind"] = "rail"
        with mock.patch.object(bf.DAILY, "fetch", lambda: rows):
            self.assertEqual({r["properties"]["axis"] for r in bf.levels()}, {"b/B"})

    def test_bad_rows(self):
        good = deck() + under()
        bad = [{}, row("x", "A", "surface", 1, 1, (0, 0)), row("deck", "A", "clearance", 1, 1, (0, 0)), row("deck", "A", "surface", 1, None, (1, 0)), row("deck", "A", "surface", 1, 5, (1, 0), how="guess"),
               row("deck", "A", "surface", 1, 5, (1, 0), how="missing"), row("deck", "A", "surface", float("nan"), 5, (1, 0))]
        self.assertEqual(bf.build(good + bad), bf.build(good))

    def test_the_test_bridge_never_reaches_the_site(self):
        with open("tests/fixtures/bridge-elements.geojson", encoding="utf8") as f:
            d = json.load(f)["features"]
        self.assertEqual({f["properties"]["plan"] for f in d}, {bf.TEST})
        self.assertEqual(bf.build(d), [])
        b, = bf.build(d, test=True)
        self.assertEqual([(c["road"], bool(c["at"]), c["miss"]) for c in b["cross"]], [("כביש תחתון", True, []), ("מסילה", True, ["low_fall", "low_edges"]), ("דרך שירות", False, ["low_surface", "low_fall", "low_edges"])])

    def test_no_table_yet(self):
        e = bf.Elements("x", "t", "k", None, "NO_SUCH_ENV")
        with mock.patch("urllib.request.urlopen", side_effect=urllib.error.HTTPError("u", 404, "", {}, None)), mock.patch("server.keep.save"):
            e.refresh(None)
        self.assertEqual(json.loads(gzip.decompress(e.body()))["t"], [])
        with mock.patch("urllib.request.urlopen", side_effect=urllib.error.HTTPError("u", 503, "", {}, None)), self.assertRaises(urllib.error.HTTPError):
            e.refresh(None)


if __name__ == "__main__":
    unittest.main()
