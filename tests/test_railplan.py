"""Planned railway tunnels from OVER's rows (server/railplan.py)."""
import math
import unittest

from server import railplan


def row(**kw):
    line = kw.pop("line", [[35.2, 31.78], [35.21, 31.78]])
    return {"geometry": {"type": "LineString", "coordinates": line},
            "properties": {"plan": "1", "plan_name": "תוכנית", "approved": "2024-08-14", "url": "https://mavat.iplan.gov.il/x", "track": "1", "name": "מסילה 1", "kind": "passenger",
                           "status": "planned", "note": "", "heights": "700 701.5", "width": 8, **kw}}


class RailPlan(unittest.TestCase):
    def test_a_track(self):
        (t, s), plans = railplan.build([row(), row(track="2", kind="storage")], lambda x, y: 760.0)
        self.assertEqual((t["k"], s["k"], t["ok"]), ("plan", "store", True))
        self.assertEqual(t["p"], [[35.2, 31.78, 700, 760], [35.21, 31.78, 701.5, 760]])
        self.assertAlmostEqual(t["L"], 946, delta=2)
        self.assertEqual(plans["1"]["at"], "2024-08-14")

    def test_light_rail(self):
        (g, r), _ = railplan.build([row(kind="light", name="הקו הירוק, המסילה המערבית"), row(kind="light", status="built", track="2", name="הקו האדום, תחנת אלנבי עד קרליבך")], lambda x, y: 760.0)
        self.assertEqual((g["k"], g["n"], r["k"], r["n"]), ("lplan", "מנהרת הקו הירוק", "lrt", "מנהרת הקו האדום"))

    def test_bad_rows_are_left_out(self):
        bad = [row(status="built"), row(heights="700"), row(heights="700 x"), row(heights="700 nan"), row(heights=None), row(width=0), row(line=[[35.2, 31.78]]), {"properties": {}, "geometry": None}]
        self.assertEqual(railplan.build(bad, lambda x, y: 760.0), ([], {}))
        self.assertEqual(railplan.build([row()], lambda x, y: math.nan)[0], [])
        self.assertEqual(railplan.build([row(url="javascript:x")], lambda x, y: 760.0)[1]["1"]["u"], "")


if __name__ == "__main__":
    unittest.main()
