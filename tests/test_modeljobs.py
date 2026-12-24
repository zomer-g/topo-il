"""python -m unittest tests.test_modeljobs : the queue for the modelling worker, from Guy's press to a draft; no network, no money."""
import os, time, unittest
from unittest import mock

from server import modelgen as mg, modeljobs as mj, modelreq as mr
from tests.test_modelgen import FOOT, JPG, answer
from tests.test_modelreq import Base, Client, req

KEY = "k" * 32
DOC = [{"url": "https://jerarchivews.jerusalem.muni.il/api/items/E11F0FA0-9C6F-454A-A257-9905080A37C5", "name": "הרמוניקה", "date": "1/2/2016", "fmt": "dwfx"}]
SHEET = {"key": "a_p0", "w_cm": 250, "h_cm": 90, "jpg": JPG}


class Jobs(Base):
    def setUp(self):
        super().setUp()
        os.environ.update(MODEL_WORKER_KEY=KEY, XAUTH_DEV_EMAIL="boss@example.com")
        os.environ.pop("XHOSTD_HOSTNAME", None)
        mg._pub.clear()
        mg._pub_at = 0
        self.id = mr.create("secret-person", "1", req(note="הערה פרטית"))[0]["id"]
        mr.decide(self.id, {"st": "approved"})

    def read(self):
        mj.ask(self.id, {"tik": "2016/223", "foot": FOOT, "ground": 779})
        j = mj.claim({})["job"]
        mj.pictures(self.id, {"lease": j["lease"], "sheets": [SHEET], "doc": DOC})
        return j

    def model(self):
        self.read()
        mj.mark(self.id, {"marks": {"a_p0": [[0, 0, .6, 1]]}, "scale": 100})
        return mj.claim({})["job"]

    def test_way_to_a_draft(self):
        first = self.read()
        self.assertEqual((first["step"], first["tik"]), ("read", "2016/0223.00"))
        self.assertNotIn("ask", first)
        self.assertIsNone(mj.claim({})["job"])                       # waits for Guy
        self.assertEqual(mj.view(self.id)["st"], "mark")
        self.refused(400, mj.mark, self.id, {"marks": {"zz": [[0, 0, 1, 1]]}, "scale": 100})
        self.refused(400, mj.mark, self.id, {"marks": {}, "scale": 100})
        self.refused(400, mj.mark, self.id, {"marks": {"a_p0": [[.6, 0, .5, 1]]}, "scale": 100})
        mj.mark(self.id, {"marks": {"a_p0": [[0, 0, .6, 1]]}, "scale": 100})
        j = mj.claim({})["job"]
        self.assertEqual((j["step"], j["marks"], j["doc"]), ("model", {"a_p0": [[0, 0, .6, 1]]}, DOC))
        self.assertEqual(j["ask"]["model"], mg.MODEL)
        self.assertNotIn("secret-person", str(j)); self.assertNotIn("פרטית", str(j))
        L = {"lease": j["lease"]}
        self.refused(409, mj.reserve, self.id, {"lease": "x", "usd": .1})
        row = mj.reserve(self.id, {**L, "usd": .2})["row"]
        self.assertAlmostEqual(mg.budget()["spent"]["day"], .2)
        mj.settle(self.id, {**L, "row": row, "usd": .07})
        self.assertAlmostEqual(mg.budget()["spent"]["day"], .07)
        self.assertEqual(mj.result(self.id, {**L, "answer": answer(), "crops": [{"name": "p1", "m": [25, 25]}]}), {"ok": True})
        v = mg.view(self.id)
        self.assertEqual((v["st"], v["usd"], v["tik"]), ("ready", .07, "2016/0223.00"))
        self.assertGreater(v["iou"], .9)
        self.assertEqual(mj.view(self.id)["st"], "none")
        self.assertEqual(mj.sheets(self.id), {"sheets": []})
        self.assertTrue(mg.publish(self.id, {"tik": v["tik"]})["id"])

    def test_caps_and_bad_answers(self):
        j = self.model(); L = {"lease": j["lease"]}
        mj.reserve(self.id, {**L, "usd": .3})
        self.assertIn("התקרה", str(self.refused(429, mj.reserve, self.id, {**L, "usd": .3})))
        self.refused(400, mj.reserve, self.id, {**L, "usd": 5})
        self.refused(400, mj.settle, self.id, {**L, "row": 1, "usd": 0})
        self.refused(400, mj.result, self.id, {**L, "answer": answer(), "crops": []})
        self.assertFalse(mj.result(self.id, {**L, "answer": {"floors": []}, "crops": [{"name": "p1", "m": [25, 25]}]})["ok"])
        self.assertEqual((mj.view(self.id)["st"], mg.view(self.id)["st"]), ("failed", "none"))
        mj.mark(self.id, {"marks": {"a_p0": [[0, 0, .5, 1]]}, "scale": 50})             # marked again without reading again
        self.assertEqual(mj.claim({})["job"]["scale"], 50)

    def test_silent_worker(self):
        mj.ask(self.id, {"tik": "2016/223", "foot": None, "ground": 779})
        for n in range(mj.TRIES):
            self.assertEqual(mj.waiting()["waiting"], 1)
            old = mj.claim({})["job"]
            self.assertEqual(mj.waiting()["waiting"], 0)
            j = mj._job(self.id); mj._save(dict(j, beat=time.time() - mj.LEASE - 1))
        self.assertEqual(mj.view(self.id)["st"], "failed")
        self.refused(409, mj.beat, self.id, {"lease": old["lease"]})
        j = self.model()                                              # a paid step is not done again by itself
        mj.reserve(self.id, {"lease": j["lease"], "usd": .1})
        mj._save(dict(mj._job(self.id), beat=0))
        self.assertEqual(mj.waiting()["waiting"], 0)
        self.assertEqual(mj.view(self.id)["st"], "failed")
        self.assertAlmostEqual(mg.budget()["spent"]["day"], .1)

    def test_goes_with_the_request(self):
        self.read()
        mr.cancel("secret-person", self.id)
        self.assertEqual((mj._job(self.id), mj.sheets(self.id)), (None, {"sheets": []}))
        self.refused(404, mj.ask, self.id, {"tik": "2016/223", "ground": 1})

    def test_what_the_worker_may_send(self):
        mj.ask(self.id, {"tik": "2016/223", "foot": FOOT, "ground": 779})
        L = {"lease": mj.claim({})["job"]["lease"]}
        for bad in ({"sheets": []}, {"sheets": [dict(SHEET, key="../x")]}, {"sheets": [dict(SHEET, jpg="PHN2Zz4=")]}, {"doc": []}, {"doc": [dict(DOC[0], url="https://evil.example/x")]}):
            self.refused(400, mj.pictures, self.id, {**L, "sheets": [SHEET], "doc": DOC, **bad})
        self.refused(400, mj.reserve, self.id, {**L, "usd": .1})      # reading costs nothing
        self.assertEqual(mj.view(self.id)["st"], "busy")

    def test_doors(self):
        import app
        c, H = Client(app.app), {"Authorization": "Bearer " + KEY}
        W = "/api/models/worker/"
        self.assertEqual(c.get(W + "waiting", headers=H).json(), {"waiting": 0})
        for h in ({}, {"Authorization": "Bearer " + "x" * 32}, {"Authorization": KEY}):
            self.assertEqual(c.get(W + "waiting", headers=h).status_code, 401)
            self.assertEqual(c.post(W + "claim", json={}, headers=h).status_code, 401)
            self.assertEqual(c.post(W + self.id + "/result", json={}, headers=h).status_code, 401)
        self.assertEqual(c.post(W + self.id + "/zap", json={}, headers=H).status_code, 404)
        self.assertEqual(c.post(f"/api/admin/models/{self.id}/worker", json={"tik": "2016/223", "foot": FOOT, "ground": 779}).json()["st"], "wait")
        self.assertEqual(c.post(W + "claim", json={}, headers=H).json()["job"]["id"], self.id)
        self.assertEqual(c.get(f"/api/admin/models/{self.id}/work").json()["job"]["st"], "busy")
        for k in ("", "short"):                                        # no key on the server: nothing opens, not even with an empty one
            os.environ["MODEL_WORKER_KEY"] = k
            self.assertEqual(c.get(W + "waiting", headers={"Authorization": "Bearer " + k}).status_code, 401)
            self.assertEqual(c.post(f"/api/admin/models/{self.id}/worker", json={"tik": "2016/223", "ground": 1}).status_code, 503)
        os.environ["XAUTH_DEV_EMAIL"] = "guest@example.com"
        for u in ("worker", "marks", "worker-stop"):
            self.assertEqual(c.post(f"/api/admin/models/{self.id}/{u}", json={}).status_code, 403)
        self.assertEqual(c.get(f"/api/admin/models/{self.id}/sheets").status_code, 403)


if __name__ == "__main__":
    unittest.main()
