"""python -m unittest tests.test_feedback"""
import io
import unittest
import urllib.error
from unittest import mock

from server import feedback

SAMPLE = [
    {"id": 3, "received_on": "2026-12-20", "product": "omap", "topic": "שכבת הקרקע",
     "summary": "שיטת המיון הרשמית היא טקסונומיה", "verdict": "correct", "status": "done",
     "response": "הוספנו שכבת טקסונומיה", "link": "https://omap.org.il/help#soil",
     "updated_at": "2026-12-22", "reporter_name": "דנה לוי"},
    {"id": 2, "received_on": "2026-12-18", "product": "both", "topic": "קישור שבור",
     "summary": "קישור לא נפתח", "verdict": "partly", "status": "in_progress"},
    {"id": 1, "received_on": "2026-12-19", "product": "over", "topic": "רק לגרסאות לעם",
     "summary": "לא אמור להופיע", "verdict": "open", "status": "received", "reporter_name": "ישראל ישראלי"},
]


class Feedback(unittest.TestCase):
    def test_only_omap_and_both(self):
        recs = feedback.clean(SAMPLE)
        self.assertEqual([r["id"] for r in recs], ["3", "2"])
        html = feedback.body(recs, None)
        self.assertNotIn("רק לגרסאות לעם", html)
        self.assertNotIn("ישראל ישראלי", html)

    def test_named_only_when_asked(self):
        named, anon = feedback.clean(SAMPLE)
        self.assertIn("דנה לוי", feedback.card(named))
        self.assertNotIn(feedback.ANON, feedback.card(named))
        a = feedback.card(anon)
        self.assertIn(feedback.ANON, a)
        # no name of any record leaks into an anonymous card
        self.assertNotIn("דנה לוי", a)
        self.assertNotIn("ישראל ישראלי", a)

    def test_labels_and_escaping(self):
        rec = feedback.clean([{"product": "omap", "topic": "<script>x</script>", "verdict": "unclear_docs",
                               "status": "declined", "link": "javascript:alert(1)"}])[0]
        c = feedback.card(rec)
        self.assertNotIn("<script>", c)
        self.assertIn("אי-הבנה בגלל תיעוד לא ברור", c)
        self.assertIn("לא יטופל", c)
        self.assertNotIn("javascript:", c)

    def test_empty_and_error(self):
        self.assertIn("עדיין אין כאן פידבק", feedback.body([], None))
        self.assertIn("לא היה אפשר לטעון", feedback.body(None, "boom"))
        self.assertIn('href="/about#contact"', feedback.body([], None))

    def test_404_is_empty(self):
        err = urllib.error.HTTPError(feedback.URL, 404, "Not Found", {}, io.BytesIO(b""))
        with mock.patch("urllib.request.urlopen", side_effect=err):
            self.assertEqual(feedback._fetch(), [])

    def test_render_with_cache(self):
        feedback._cache.update(t=0.0, items=None, err=None, busy=False)
        with mock.patch.object(feedback, "_fetch", return_value=feedback.clean(SAMPLE)) as f, \
                mock.patch.object(feedback, "local", return_value=[]):
            page = feedback.render("<main><!-- items --></main>")
            feedback.render("<!-- items -->")
            self.assertEqual(f.call_count, 1)  # the second visit is served from the cache
        self.assertIn("2 רשומות", page)
        self.assertIn("פונה שביקש לא להיות מזוהה", page)


    def test_local_records_anonymous(self):
        mine = feedback.local()
        for r in mine:
            self.assertTrue(r["id"].startswith("omap-"))
            self.assertNotIn("reporter_name", r)
            self.assertIn(feedback.ANON, feedback.card(r))

    def test_merge_with_over(self):
        mine = [{"id": "omap-1", "received_on": "2026-12-20", "topic": "שכבת הקרקע", "product": "omap"},
                {"id": "omap-2", "received_on": "2026-12-21", "topic": "אחר", "product": "omap"}]
        out = feedback.merge(feedback.clean(SAMPLE), mine)
        # OVER's record of the same day and topic wins; ours of another topic stays, newest first
        self.assertEqual([r["id"] for r in out], ["omap-2", "3", "2"])
        feedback._cache.update(t=0.0, items=None, err=None, busy=False)
        with mock.patch.object(feedback, "_fetch", side_effect=OSError("down")), \
                mock.patch.object(feedback, "local", return_value=mine):
            page = feedback.render("<!-- items -->")
        self.assertIn("2 רשומות", page)  # OVER down: our own records still show


if __name__ == "__main__":
    unittest.main()
