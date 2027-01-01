"""python -m unittest tests.test_reports : reports of mistakes and orders to model a bridge, no network."""
import gzip, json as js, os, shutil, tempfile, time, unittest
from unittest import mock

from server import bridgefull, bridges, modelreq, reports as rp
from tests.test_modelreq import Client

A, B = modelreq.anon("a" * 32), modelreq.anon("b" * 32)
LINE = [[35.15, 31.78, 610, 600], [35.151, 31.781, 612, 590], [35.152, 31.782, 613, 600]]
DATA = gzip.compress(js.dumps({"ready": True, "t": [{"id": 7, "n": "גשר", "r": "1", "p": LINE, "ok": 1}, {"id": 8, "p": LINE}, {"id": 9, "p": LINE, "pl": "x", "part": 1}]}).encode())


def bad(**kw):
    return {"k": "report", "at": [35.2, 31.77], "what": "road", "note": "השם של הרחוב שגוי", **kw}


def order(way=7, **kw):
    return {"k": "bridge", "way": way, "scope": "one", "plan": "101-0186346", "note": "", **kw}


class Base(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.ps = [mock.patch.dict(os.environ, {"REPORTS_DIR": self.dir, "ASK_ADMINS": "boss@example.com"}), mock.patch.object(bridges, "body", lambda: DATA), mock.patch.object(bridgefull, "has", lambda way: way == 8)]
        for p in self.ps:
            p.start()
        os.environ.pop("S3_BUCKET", None)
        rp._items.clear(), rp._tags.clear(), modelreq._hits.clear()
        rp._read_at = 0

    def tearDown(self):
        for p in self.ps:
            p.stop()
        shutil.rmtree(self.dir)

    def refused(self, code, *a, **k):
        with self.assertRaises(modelreq.Refused) as c:
            rp.create(*a, **k)
        self.assertEqual(c.exception.code, code, str(c.exception))


class Rules(Base):
    def test_report(self):
        r, joined = rp.create(A, "1", bad(view="/?b=sat&l=c#map=12/31/35"))
        self.assertFalse(joined)
        self.assertEqual(r["title"], "כביש, שביל או שם")
        self.assertEqual(rp._items[r["id"]]["view"], "/?b=sat&l=c#map=12/31/35")
        self.assertEqual(rp.mine(B), [])
        self.refused(409, A, "1", bad())
        rp.create(B, "1", bad())                     # another person's words are their own report

    def test_bad_input(self):
        for d in (None, {}, bad(k="x"), bad(what="x"), bad(note=" a "), bad(note="x" * 1001), bad(at=None), bad(at=[float("nan"), 31]), bad(at=[2, 48]),
                  bad(note="כתבו לי a@b.com"), bad(note="טלפון 052-1234567"), bad(note="אני 123456789"), order(scope="x"), order(plan="<b>"), order(plan="1" * 41)):
            self.refused(400, A, "1", d, free=True)
        rp.create(A, "1", bad(note="לפי תוכנית 304-0098590 הגובה 31.774123456 אחר"))
        for v in ("https://evil.example", "//evil.example", "javascript:alert(1)", "/x", "/?a b", '/?"', "/?" + "x" * 2000):
            self.assertEqual(rp._view(v), "")

    def test_order(self):
        r, _ = rp.create(A, "1", order(note="נמוך"))
        self.assertEqual((r["title"], r["at"]), ("גשר", [35.151, 31.781]))
        self.refused(409, A, "1", order())
        r2, joined = rp.create(B, "1", order(scope="all", note="שלי"))
        self.assertTrue(joined)
        self.assertEqual((r2["id"], r2["n"], r2["note"]), (r["id"], 2, "שלי"))
        for way, code in ((8, 409), (5, 404), ("7", 404), (None, 404), (True, 404)):
            self.refused(code, A, "1", order(way), free=True)
        rp.create(A, "1", order(9))                  # its heights are told by a plan, its elements are not
        rp.cancel(A, r["id"])
        o = rp._items[r["id"]]
        self.assertEqual((o["email"], o["scope"], o["note"], o["also"]), (B, "all", "שלי", []))
        with mock.patch.object(bridges, "body", lambda: None):
            self.refused(503, A, "1", order())

    def test_quota(self):
        for i in range(rp.PER_DAY):
            rp.create(A, "1", bad(note=f"טעות מספר {i}"))
        self.refused(429, A, "1", bad(note="ועוד אחת"))
        rp.create(A, "1", bad(note="ועוד אחת"), free=True)

    def test_not_saved_is_an_error(self):
        with mock.patch("builtins.open", side_effect=OSError):
            with self.assertRaises(modelreq.Unavailable):
                rp.create(A, "1", bad())
        self.assertEqual(rp.mine(A), [])

    def test_handled(self):
        r, _ = rp.create(A, "1", bad())
        rp.decide(r["id"], {"st": "done", "msg": "תוקן"})
        self.assertEqual([(x["status"], x["msg"]) for x in rp.mine(A)], [("טופל", "תוקן")])
        rp._put(dict(rp._items[r["id"]], t1=time.time() - 91 * 86400))
        rp.sync()
        self.assertEqual(os.listdir(self.dir), [])


class Routes(Base):
    def test_http(self):
        import app
        c = Client(app.app)
        with mock.patch.object(app.xauth, "user", return_value=None):
            r = c.post("/api/reports", json=bad())
            self.assertEqual(r.status_code, 200, r.text)
            ck = r.headers["set-cookie"]
            self.assertIn("HttpOnly", ck)
            h = {"cookie": ck.split(";")[0]}
            i = r.json()["item"]["id"]
            self.assertNotIn("anon:", r.text)
            self.assertEqual(len(c.get("/api/reports", headers=h).json()["items"]), 1)
            self.assertEqual(c.get("/api/reports").json()["items"], [])
            self.assertEqual(c.post("/api/reports", json=bad(), headers={"origin": "https://evil.example"}).status_code, 403)
            self.assertEqual(c.post(f"/api/reports/{i}/cancel", json={}).status_code, 404)
            for u in ("", "/" + i, f"/{i}/delete"):
                self.assertEqual((c.post if u else c.get)("/api/admin/reports" + u, **({"json": {"st": "done"}} if u else {})).status_code, 401)
        with mock.patch.object(app.xauth, "user", return_value={"email": "x@example.com"}):
            self.assertEqual(c.get("/api/admin/reports").status_code, 403)
        with mock.patch.object(app.xauth, "user", return_value={"email": "boss@example.com"}):
            self.assertEqual(c.get("/api/admin/reports").json()["items"][0]["note"], bad()["note"])
            self.assertEqual(c.post("/api/admin/reports/" + i, json={"st": "approved"}).status_code, 200)
            self.assertEqual(c.post(f"/api/admin/reports/{i}/delete", json={}).status_code, 200)
            self.assertEqual(c.post(f"/api/admin/reports/{i}/delete", json={}).status_code, 404)


if __name__ == "__main__":
    unittest.main()
