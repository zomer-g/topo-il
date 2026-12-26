"""The IDF debriefs' data (static/data/idf): every step and mark whole, inside the community, nothing left out."""
import json
import os
import re
import unittest

ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "static")


def read(name):
    with open(os.path.join(ROOT, *name.split("/")), encoding="utf-8") as f:
        return f.read()


class Idf(unittest.TestCase):
    def setUp(self):
        self.index = json.loads(read("data/idf/index.json"))
        self.all = {c["id"]: json.loads(read(f"data/idf/{c['id']}.json")) for c in self.index}

    def test_steps(self):
        for d in self.all.values():
            ids = [s["id"] for s in d["steps"]]
            self.assertEqual(len(ids), len(set(ids)))
            for s in d["steps"]:
                self.assertTrue(s["h"] and s["x"] and s["when"] and s["pl"], s["id"])
                self.assertIn(s["tk"], "xrd")
                self.assertTrue(s["day"] and s["map"], s["id"])
                self.assertIn(s["ph"], range(len(d["phases"]) + 1))
                self.assertTrue(s.get("area") is None or s["area"] in d["areas"])
                self.assertTrue("at" in s or s.get("df"), s["id"] + ": no source")

    def test_one_order(self):
        """The clock never goes back, the phases come in their order, and a merged step's old id is not reused."""
        for d in self.all.values():
            t = [s["t"] for s in d["steps"]]
            self.assertEqual(t, sorted(set(t)))
            ph = [s["ph"] or len(d["phases"]) + 1 for s in d["steps"]]
            self.assertEqual(ph, sorted(ph))
            self.assertEqual(set(ph) - {len(d["phases"]) + 1}, set(range(1, len(d["phases"]) + 1)))
            ids = {s["id"] for s in d["steps"]}
            for s in d["steps"]:
                self.assertFalse(ids & set(s.get("old", [])))

    def test_old_links(self):
        """Every step id ever published still opens a step."""
        d = self.all["beeri"]
        known = {s["id"] for s in d["steps"]} | {o for s in d["steps"] for o in s.get("old", [])}
        for i in ("breach", "squad", "first-force", "second-wave", "helicopter", "forces", "division99", "tanks", "evacuation",
                  "fighting", "night", "clearing", "end"):
            self.assertIn(i, known)
        also = next(s for s in d["steps"] if "fighting" in s.get("old", []))["also"]
        self.assertEqual((also["when"], also["at"]), ("16:15 עד 22:00", 63))   # nothing of it was dropped

    def test_places(self):
        def pts(v):
            if isinstance(v, list) and len(v) == 2 and all(isinstance(x, float) for x in v):
                yield v
            elif isinstance(v, (list, dict)):
                for x in v.values() if isinstance(v, dict) else v:
                    yield from pts(x)
        for c in self.index:
            for lng, lat in pts(self.all[c["id"]]):
                self.assertLess(abs(lng - c["at"][0]), .015)
                self.assertLess(abs(lat - c["at"][1]), .015)

    def test_beeri(self):
        d = self.all["beeri"]
        self.assertEqual([len(d["events"][k]) for k in "ktb"], [42, 8, 7])
        self.assertEqual(d["events"]["house"]["n"], "הבית של פסי")
        self.assertEqual((len(d["team"]), len(d["chief"]), len(d["phases"])), (6, 11, 6))
        self.assertEqual([len(x[1]) for x in d["forces"]], [2, 3, 19])

    def test_text(self):
        for f in ("data/idf/beeri.json", "js/idf.js"):
            self.assertIsNone(re.search("[\u2013\u2014]", read(f)), f)

    def test_never_embedded(self):
        keep = re.search(r"const KEEP = \[(.*?)\]", read("js/embedrules.js")).group(1)
        modes = re.search(r"const MODES = \{(.*?)\}", read("js/embedrules.js")).group(1)
        self.assertNotIn("idf", keep + modes)


if __name__ == "__main__":
    unittest.main()
