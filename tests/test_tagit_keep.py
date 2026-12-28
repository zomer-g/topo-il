"""python -m unittest tests.test_tagit_keep : a restart takes the TAG-IT layers from storage and asks TAG-IT only for changes; no network."""
import json, time, unittest, urllib.parse
from unittest import mock

from server import keep, places, tagit


def doc(i, town="חיפה"):
    return {"id": i, "meta": {"case_number": str(i), "document_date": "2026-01-01"},
            "ai": {"אזכורי_מיקום": [{"יישוב": town, "הקשר": "הדירה"}]}}


class Keep(unittest.TestCase):
    def setUp(self):
        self.store, self.calls, self.changed, self.fail = {}, [], [], None
        for p in (mock.patch.object(keep, "save", lambda n, o: self.store.__setitem__(n, json.dumps(o))),
                  mock.patch.object(keep, "load", lambda n: json.loads(self.store[n]) if n in self.store else None),
                  mock.patch.object(tagit, "_get_q", self.ask),
                  mock.patch.object(tagit, "_place", lambda it: (35.0, 32.8, "t", "חיפה")),
                  mock.patch.object(tagit, "_mention", lambda m: (35.0, 32.8, "t", m["יישוב"])),
                  mock.patch.dict(places._status, {"state": "ready"}),
                  mock.patch.dict("os.environ", {"TAGIT_API_KEY": "test"}),
                  mock.patch.object(tagit.time, "sleep", lambda s: None)):
            p.start()
            self.addCleanup(p.stop)
        self.restart()
        self.addCleanup(self.restart)

    def restart(self):
        tagit._sc.clear()
        tagit._tob.update(t=0.0, v=None, err=None)
        tagit._known["ids"] = None

    def ask(self, path, timeout=60, tries=3):
        q = dict(urllib.parse.parse_qsl(path.split("?", 1)[1]))
        self.calls.append(q)
        if self.fail:
            raise self.fail
        if "updated_since" in q:
            return {"items": self.changed, "next_updated_since": "2026-12-25T12:00:00"}
        return {"items": [doc(int(q["scope"]) * 1000 + n) for n in range(3)], "total": 3}

    def start(self):
        """What _warm_loop does in a new process, up to its first sleep."""
        self.calls.clear()
        tagit._restore()
        return tagit._warm_pass()

    def age(self, name, seconds):
        d = json.loads(self.store["tagit-layer-" + name])
        d["t"] -= seconds
        self.store["tagit-layer-" + name] = json.dumps(d)

    def test_restart_asks_tagit_for_nothing(self):
        self.start()
        self.assertGreater(len(self.calls), 50)
        before = {s: c["v"]["features"] for s, c in tagit._sc.items()}
        for _ in range(3):
            self.restart()
            wait = self.start()
            self.assertEqual(self.calls, [])
            self.assertTrue(tagit.RETRY <= wait <= tagit.TOB_TTL)
        self.assertEqual({s: c["v"]["features"] for s, c in tagit._sc.items()}, before)
        self.assertEqual(len(tagit._tob["v"]["features"]), 3)

    def test_after_six_hours_only_the_changes(self):
        self.start()
        for s in tagit.SCOPES:
            self.age(s, tagit.TOB_TTL + 60)
        self.restart()
        gone = doc(4001)
        gone["ai"] = {}
        self.changed = [gone, doc(4777)]
        self.start()
        self.assertEqual(len(self.calls), len(tagit.SCOPES))
        self.assertTrue(all("updated_since" in q for q in self.calls))
        self.assertEqual(set(tagit._sc["defamation"]["docs"]), {4000, 4002, 4777})
        self.restart()       # and the changes were kept too
        self.start()
        self.assertEqual(set(tagit._sc["defamation"]["docs"]), {4000, 4002, 4777})

    def full_scan_of(self, slug):
        self.restart()
        self.start()
        self.assertEqual({q["scope"] for q in self.calls}, {str(tagit.SCOPES[slug][0])})
        self.assertFalse(any("updated_since" in q for q in self.calls))

    def test_kept_too_long_or_asked_otherwise_is_a_full_scan(self):
        self.start()
        self.age("foi", tagit.KEEP_MAX + 60)
        self.full_scan_of("foi")
        d = json.loads(self.store["tagit-layer-hcj"])
        d["sig"][2] = d["sig"][2][:-1]
        self.store["tagit-layer-hcj"] = json.dumps(d)
        self.full_scan_of("hcj")

    def test_damaged_state_is_a_full_scan(self):
        self.start()
        d = json.loads(self.store["tagit-layer-class"])
        d["docs"] = [{"no": "id"}]
        self.store["tagit-layer-class"] = json.dumps(d)
        self.full_scan_of("class")

    def test_partial_is_retried_after_ten_minutes_not_on_every_restart(self):
        self.start()
        d = json.loads(self.store["tagit-layer-sentences"])
        d["partial"] = 1
        self.store["tagit-layer-sentences"] = json.dumps(d)
        self.restart()
        self.assertEqual(self.start(), tagit.RETRY)
        self.assertEqual(self.calls, [])
        self.assertEqual(tagit._sc["sentences"]["v"]["meta"]["partial"], 1)
        self.age("sentences", tagit.RETRY + 60)
        self.full_scan_of("sentences")
        self.assertEqual(tagit._sc["sentences"]["partial"], 0)

    def test_tagit_down_keeps_the_layers(self):
        self.start()
        for s in tagit.SCOPES:
            self.age(s, tagit.TOB_TTL + 60)
        self.restart()
        self.fail = OSError("down")
        self.assertEqual(self.start(), tagit.RETRY)
        self.assertEqual(len(tagit._sc["foi"]["v"]["features"]), 3)

    def test_no_storage_builds_as_before(self):
        with mock.patch.object(keep, "load", lambda n: None):
            self.start()
            self.restart()
            self.start()
        self.assertGreater(len(self.calls), 50)
        self.assertEqual(set(tagit._sc), set(tagit.SCOPES))


if __name__ == "__main__":
    unittest.main()
