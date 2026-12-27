"""python -m unittest tests.test_modeljobs : Guy's screen against the queue in OVER, from his press to a published model; no network, no money.
OVER's half has tests of its own (tests/test_building_jobs.py there); here it is a stand-in that answers in its shapes."""
import io, json, os, unittest, urllib.error
from unittest import mock

from server import modelgen as mg, modeljobs as mj, modelreq as mr
from tests.test_modelgen import FOOT, JPG, answer
from tests.test_modelreq import Base, Client, req

MARKS = {"marks": {"a_p0": [[0, 0, .6, 1]]}, "scale": 100}


class Over:
    """OVER's site-side routes, and `fail`: the status it answers everything with, or an exception."""
    def __init__(self):
        self.job, self.models, self.sent, self.fail = None, {}, [], None

    def open(self, r, timeout=None):
        body = json.loads(r.data) if r.data else None
        method, path = r.get_method(), r.full_url.split("/api", 1)[1]
        self.sent.append((method, path, body, dict(r.header_items())))
        if isinstance(self.fail, Exception):
            raise self.fail
        if self.fail:
            raise urllib.error.HTTPError(r.full_url, self.fail, "", {}, io.BytesIO(json.dumps({"detail": "סיבה"}).encode()))
        return io.BytesIO(json.dumps(self.answer(method, path, body)).encode())

    def answer(self, method, path, body):
        if path.startswith("/building-models/"):
            if method == "PUT":
                self.models[body["model"]["id"]] = body
            elif not self.models.pop(path.split("/")[2].split("?")[0], None):
                raise urllib.error.HTTPError(path, 404, "", {}, io.BytesIO(b"{}"))
            return {}
        if path.endswith("/budget"):
            return {"cap": {"building": .5, "day": 2, "month": 15}, "spent": {"building": 0, "day": .07, "month": .07}, "seen": 5}
        if method == "PUT":
            self.job = {"st": "wait", "step": "read", "seen": 5, "err": None, "note": None, "doc": None, "usd": 0, "plans": [], **body}
        elif method == "DELETE":
            self.job = None
        elif path.endswith("/marks"):
            self.job.update(body, st="wait", step="model")
        elif path.endswith("/refuse"):
            self.job.update(st="failed", err=body["err"])
        elif path.endswith("/sheets"):
            return {"sheets": [{"key": "a_p0", "cm": [250, 90], "jpg": JPG}]}
        return self.job or {"st": "none", "seen": 5}


class Jobs(Base):
    def setUp(self):
        super().setUp()
        os.environ.update(OVER_MODELS_KEY="over-secret", XAUTH_DEV_EMAIL="boss@example.com", GEMINI_API_KEY="gem")
        os.environ.pop("XHOSTD_HOSTNAME", None)
        mg._pub.clear()
        mg._pub_at = 0
        self.over = Over()
        self.net = mock.patch.object(mj, "_open_url", self.over.open)
        self.net.start()
        self.id = mr.create("secret-person", "1", req(note="הערה פרטית"))[0]["id"]
        mr.decide(self.id, {"st": "approved"})

    def tearDown(self):
        self.net.stop()
        super().tearDown()

    def answered(self, a=None, plans=("P1",)):
        mj.ask(self.id, {"tik": "2016/223", "foot": FOOT, "ground": 779})
        self.over.job.update(st="mark", doc=[{"name": "הרמוניקה"}])
        mj.mark(self.id, MARKS)
        self.over.job.update(st="answer", answer=answer() if a is None else a, crops=[{"name": "p1", "m": [25, 25]}], usd=.07, plans=list(plans))

    def test_way_to_a_published_model(self):
        v = mj.ask(self.id, {"tik": "2016/223", "foot": FOOT, "ground": 779})
        self.assertEqual((v["st"], v["tik"], v["say"]), ("wait", "2016/0223.00", mj.STEPS["read"]))
        self.assertNotIn("context", v)
        self.answered()
        j = self.over.job
        self.assertEqual((j["city"], j["marks"], j["ask"]["model"], j["context"]["ground"]), ("jerusalem", MARKS["marks"], mg.MODEL, 779))
        self.assertEqual(mj.view(self.id)["st"], "none")                    # the look made the draft, and the job is over
        self.assertIsNone(self.over.job)
        w = mg.view(self.id)
        self.assertEqual((w["st"], w["usd"], w["tik"]), ("ready", .07, "2016/0223.00"))
        self.assertGreater(w["iou"], .9)
        self.assertIn("2016/0223.00", str(self.refused(400, mg.publish, self.id, {"tik": "2017/1"})))
        i = mg.publish(self.id, {"tik": w["tik"]})["id"]
        self.assertEqual(self.over.models[i]["plans"], [{"plan_id": "P1"}])
        self.assertEqual(self.over.models[i]["model"], mg.published(0)[0])
        said = json.dumps([s[:3] for s in self.over.sent], ensure_ascii=False)
        self.assertNotIn("secret-person", said); self.assertNotIn("פרטית", said)
        self.assertTrue(all(s[3]["X-api-key"] == "over-secret" for s in self.over.sent))
        mg.unpublish(i)
        self.assertEqual((self.over.models, mg.published(0)), ({}, []))

    def test_another_city(self):
        """Named, numbered and linked as its own city's: the map draws it as such, and OVER takes it only by its prefix."""
        for at, city, tik, start, page in (([34.9896, 32.7940], "haifa", "20070423", "hfa-r-", "https://haifa.complot.co.il/tikbinyan/#building/20070423"),
                                           ([34.7805, 32.0800], "telaviv", "0008-016", "tlv-r-", "https://handasa.tel-aviv.gov.il/Pages/")):
            self.id = mr.create("p" + city, "1", req(at=at, tik=""))[0]["id"]
            mr.decide(self.id, {"st": "approved"})
            self.refused(400, mj.ask, self.id, {"tik": "2016/x", "foot": FOOT, "ground": 40})
            mj.ask(self.id, {"tik": tik, "foot": FOOT, "ground": 40})
            self.assertEqual((self.over.job["city"], self.over.job["tik"]), (city, tik))
            self.over.job.update(st="mark"); mj.mark(self.id, MARKS)
            self.over.job.update(st="answer", answer=answer(absolute_zero_m=41), crops=[{"name": "p1", "m": [25, 25]}], usd=.07, plans=["P1"])
            mj.view(self.id)
            i = mg.publish(self.id, {"tik": tik})["id"]
            self.assertTrue(i.startswith(start))
            self.assertEqual(self.over.models[i]["city"], city)
            m = next(x for x in mr.models() if x["id"] == i)
            self.assertTrue(m["url"].startswith(page) and m["city"] and m["archive"] and m["year"] is None, m)
            self.assertEqual(next(x for x in mr.everything()["models"] if x["id"] == i).get("own"), 1)
            mg.unpublish(i)
            self.assertIn(f"?city={city}", self.over.sent[-1][1])

    def test_a_city_the_worker_does_not_know(self):
        self.id = mr.create("pg", "1", req(at=[34.7988, 32.0802], tik=""))[0]["id"]
        mr.decide(self.id, {"st": "approved"})
        self.assertIn("עוד לא", str(self.refused(400, mj.ask, self.id, {"tik": "8032", "foot": FOOT, "ground": 30})))

    def test_nothing_is_shown_without_its_plan(self):
        self.answered(plans=())
        mj.view(self.id)
        self.refused(400, mg.publish, self.id, {"tik": "2016/223"})
        self.refused(400, mg.start, self.id, {})                            # nor is a building made from a file that is not kept
        self.answered()
        mj.view(self.id)
        self.over.fail = 422
        self.assertEqual(str(self.refused(400, mg.publish, self.id, {"tik": "2016/223"})), "סיבה")
        self.over.fail = OSError()
        with self.assertRaises(mr.Unavailable):
            mg.publish(self.id, {"tik": "2016/223"})
        self.assertEqual((mg.published(0), mr.one(self.id)["st"]), ([], "approved"))

    def test_an_answer_no_model_can_be_made_of(self):
        self.answered({"floors": []})
        v = mj.view(self.id)
        self.assertEqual((v["st"], self.over.job["st"], mg.view(self.id)["st"]), ("failed", "failed", "none"))
        self.assertTrue(v["doc"])                                           # so the sheets can be marked again

    def test_over_is_down(self):
        for f in (OSError(), 500, 502):
            self.over.fail = f
            self.assertEqual(mj.view(self.id)["st"], "failed")
            with self.assertRaises(mr.Unavailable):
                mj.ask(self.id, {"tik": "2016/223", "foot": None, "ground": 1})
            self.assertIsNone(mg.budget()["spent"])
        self.over.fail = 403
        self.refused(503, mj.ask, self.id, {"tik": "2016/223", "foot": None, "ground": 1})
        mr.cancel("secret-person", self.id)                                 # a person's cancel does not wait for OVER
        self.refused(404, mj.ask, self.id, {"tik": "2016/223", "ground": 1})

    def test_goes_with_the_request(self):
        mj.ask(self.id, {"tik": "2016/223", "foot": None, "ground": 779})
        mr.cancel("secret-person", self.id)
        self.assertIsNone(self.over.job)

    def test_doors(self):
        import app
        c, U = Client(app.app), f"/api/admin/models/{self.id}/"
        self.assertEqual(c.post(U + "worker", json={"tik": "2016/223", "foot": FOOT, "ground": 779}).json()["st"], "wait")
        self.assertEqual(c.get(U + "work").json()["job"]["st"], "wait")
        self.assertEqual(c.get(U + "sheets").json()["sheets"][0]["key"], "a_p0")
        self.assertEqual(c.get("/api/admin/model-budget").json()["spent"]["day"], .07)
        self.assertNotIn("over-secret", c.get(U + "work").text)
        self.assertEqual(c.post(U + "worker-stop", json={}).json()["st"], "none")
        self.assertIn(c.post("/api/models/worker/claim", json={}).status_code, (404, 405))   # the worker does not come here any more
        os.environ["OVER_MODELS_KEY"] = ""                                  # no key on the server: off, and nothing is sent
        n = len(self.over.sent)
        self.assertEqual(c.post(U + "worker", json={"tik": "2016/223", "ground": 1}).status_code, 503)
        self.assertFalse(c.get(U + "work").json()["job"]["on"])
        self.assertEqual(len(self.over.sent), n)
        os.environ["XAUTH_DEV_EMAIL"] = "guest@example.com"
        for u in ("worker", "marks", "worker-stop"):
            self.assertEqual(c.post(U + u, json={}).status_code, 403)
        self.assertEqual(c.get(U + "sheets").status_code, 403)


if __name__ == "__main__":
    unittest.main()
