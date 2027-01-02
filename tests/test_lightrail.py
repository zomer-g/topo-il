"""The light rail data file and the public transport profile: python -m unittest tests.test_lightrail"""
import json, math, os, re, unittest

ROOT = os.path.join(os.path.dirname(__file__), "..")
read = lambda *p: open(os.path.join(ROOT, *p), encoding="utf-8").read()
D = json.loads(read("static", "data", "light-rail.json"))
m = lambda a, b: math.hypot((a[0] - b[0]) * 94500, (a[1] - b[1]) * 110900)


def away(p, g):
    """Metres from a point to a line"""
    best = 9e9
    for a, b in zip(g, g[1:]):
        ax, ay, bx, by = (a[0] - p[0]) * 94500, (a[1] - p[1]) * 110900, (b[0] - p[0]) * 94500, (b[1] - p[1]) * 110900
        l = (bx - ax) ** 2 + (by - ay) ** 2
        t = max(0, min(1, -(ax * (bx - ax) + ay * (by - ay)) / l)) if l else 0
        best = min(best, math.hypot(ax + t * (bx - ax), ay + t * (by - ay)))
    return best


class Data(unittest.TestCase):
    def test_every_part_has_a_dated_source(self):
        for p in D["parts"]:
            self.assertIn(p["s"], "rbp")
            self.assertTrue(p["src"] and p["a"] and p["b"])
            for k in p["src"]:
                text, url, day = D["sources"][k]
                self.assertTrue(text and url.startswith("https://"))
                self.assertRegex(day, r"^\d{4}-\d\d-\d\d$")
            if p["s"] == "r":
                self.assertIn("gtfs", p["src"], "a line runs only if the timetable says so")
                self.assertEqual(p["y"], "")

    def test_lines_and_edges(self):
        ids = {l["id"]: l for l in D["lines"]}
        self.assertEqual({i for e in D["edges"] for i in e["l"]}, set(ids))
        for l in D["lines"]:
            self.assertRegex(l["col"], r"^#[0-9a-f]{6}$")
        for e in D["edges"]:
            self.assertIn(e["u"], (0, 1, 2))
            for line, part in e["l"].items():
                self.assertEqual((ids[line]["c"], D["parts"][part]["l"]), (e["c"], line))

    def test_lengths(self):
        km = {}
        for e in D["edges"]:
            n = sum(m(a, b) for a, b in zip(e["g"], e["g"][1:])) / 1000
            for line, part in e["l"].items():
                k = line + D["parts"][part]["s"]
                km[k] = km.get(k, 0) + n
        for k, want in {"Rr": 24, "L1r": 21, "L3r": 9.6, "L4r": 10.4, "Gb": 38, "Pb": 27}.items():
            self.assertAlmostEqual(km[k], want, delta=want * 0.05, msg=k)

    def test_stations_lie_on_their_lines(self):
        n = {}
        for s in D["stations"]:
            self.assertTrue(set(s["u"]) <= set(s["l"]))
            for line, part in s["l"].items():
                near = min(away(s["p"], e["g"]) for e in D["edges"] if line in e["l"] and e["c"] == s["c"])
                self.assertLess(near, 135, (s["n"], line))
                k = line + D["parts"][part]["s"]
                n[k] = n.get(k, 0) + 1
        self.assertEqual({k: v for k, v in n.items() if k[-1] == "r"}, {"L1r": 35, "L3r": 18, "L4r": 22, "Rr": 34})

    def test_text(self):
        self.assertNotIn("\u2014", json.dumps(D, ensure_ascii=False))
        self.assertNotIn('""', "".join(s["n"] for s in D["stations"]))


class Profile(unittest.TestCase):
    def test_known_everywhere(self):
        ids = set(re.findall(r"^  (\w+): \{\r?\n    page:", read("static", "js", "profiles.js"), re.M))
        self.assertIn("transit", ids)
        for name, text in (("pluginrules", read("static", "js", "pluginrules.js")), ("plugins", read("server", "plugins.py"))):
            got = set(re.findall(r'"(\w+)"', re.search(r"PROFILES = (?:new Set\()?[\[{](.*?)[\]}]", text)[1]))
            self.assertEqual(got, ids, name)
        start = read("static", "index.html").split("TOPO_PROFILE_START = {")[1].split("};")[0]
        self.assertEqual(set(re.findall(r"^    (\w+): \{", start, re.M)), ids)

    def test_page(self):
        from server import landing
        self.assertEqual(landing.PAGES["transit"]["id"], "transit")
        self.assertIn('href="/?p=transit', landing.render("transit").replace("&amp;", "&"))
        self.assertTrue(os.path.exists(os.path.join(ROOT, "static", "og", "transit.jpg")))
        for page in ("about", "help"):
            self.assertIn('href="/transit"', read("static", page + ".html"))


if __name__ == "__main__":
    unittest.main()
