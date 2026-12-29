"""python -m unittest tests.test_overtab_search : the search of OVER's layers (server/overtab.py), without the network."""
import unittest
from unittest import mock

from server import overtab

ROWS = [
    {"id": "append_airport_limits_natbag_noise_8a9adc5a_a808c1ac", "title": 'תמ"מ 3/21, נתב"ג: קווי מגבלות רעש', "credit": "מינהל התכנון", "n": 4},
    {"id": "append_airport_limits_natbag_limits_d882b01c_24c1f61a", "title": 'תמ"מ 3/21, נתב"ג: קווי מגבלת גובה ומגבלת ציפורים', "credit": "מינהל התכנון", "n": 2},
    {"id": "append_airport_limits_noise_3a5dd85b_d6cc6ea7", "title": 'תמ"א 15/ב, שדה התעופה הרצליה: אזורי מגבלות רעש (מר"מ)', "credit": "מינהל התכנון", "n": 4},
    {"id": "govmap_1_a_b", "title": "חניונים ואתרי קליטת קהל של קק''ל", "credit": "", "n": 9},
    {"id": "govmap_2_a_b", "title": 'עסקאות נדל"ן', "credit": "רשות המסים", "n": 9},
    {"id": "govmap_4_a_b", "title": "בתי חולים", "credit": "", "n": 9},
    {"id": "govmap_3_a_b", "title": "גני ילדים", "credit": "", "n": 9},
]


class Search(unittest.TestCase):
    def ids(self, q):
        with mock.patch.object(overtab, "catalogue", lambda: ROWS), mock.patch.object(overtab, "remote_ok", lambda: True):
            return {r["id"].split("_")[3] + "_" + r["id"].split("_")[4] if r["id"].startswith("append") else r["id"][:8] for r in overtab.search(q)}

    def test_acronym_before_a_mark(self):
        # the mark after the acronym ("נתב"ג:") hid it, since its last letter was a word of its own
        for q in ('נתב"ג', "נתב״ג", "נתב''ג", "נתב”ג", "נתבג", "נתב ג", 'בנתב"ג', 'שכבות נתב"ג רעש'):
            self.assertLessEqual({"natbag_noise"}, self.ids(q), q)
        self.assertEqual(self.ids('נתב"ג'), {"natbag_noise", "natbag_limits"})
        self.assertEqual(self.ids('נתב"ג רעש'), {"natbag_noise"})

    def test_acronym_does_not_split(self):
        # its last letter alone is not looked for: "ג" of נתב"ג is not in "גני ילדים"
        self.assertEqual(self.ids('מר"מ'), {"noise_3a5dd85b"})
        # nor is it the start of a longer word
        self.assertEqual(self.ids('חו"ל'), set())

    def test_other_acronyms(self):
        for q in ('קק"ל', "קקל", "קק''ל", "קרן קיימת"):
            self.assertEqual(self.ids(q), {"govmap_1"}, q)
        for q in ('נדל"ן', "נדלן", "מחירי דירות"):
            self.assertEqual(self.ids(q), {"govmap_2"}, q)

    def test_marks_beside_words(self):
        self.assertEqual(self.ids("הרצליה"), {"noise_3a5dd85b"})
        self.assertEqual(self.ids("רעש הרצליה"), {"noise_3a5dd85b"})


if __name__ == "__main__":
    unittest.main()
