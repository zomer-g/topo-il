"""python -m unittest tests.test_modelgen : from cut-outs to a model on the map with a made-up language model; no network, no money."""
import base64, io, json, os, time, unittest, urllib.error
from unittest import mock

from server import modelgen as mg, modelreq as mr
from tests.test_modelreq import MODELLED, Base, Client, req

JPG = base64.b64encode(b"\xff\xd8\xff" + b"0" * 50).decode()
FOOT = [[-10, -6], [10, -6], [10, 2], [2, 2], [2, 6], [-10, 6]]           # an L: 208 m2
L = [[100, 580], [900, 580], [900, 260], [580, 260], [580, 100], [100, 100]]       # the same L on a 25 m sheet (y down)


def floor(level, kind="upper", outline=L, **k):
    return {"image": "p1", "name": "", "kind": kind, "level_m": level, "outline": outline, "balconies": [], "anchor": None, "width_m": None, "depth_m": None, **k}


def answer(**k):
    return {"floors": [floor(3.2), floor(0, "ground")], "roof": {"type": "flat", "level_m": 6.4}, "ground_level_m": -.5, "absolute_zero_m": 780.4, "top_level_m": 7.2, "problems": ["<b>x"], **k}


def reply(d, i=5000, o=2000):
    return io.BytesIO(json.dumps({"steps": [{"type": "thought"}, {"content": [{"type": "text", "text": d if isinstance(d, str) else json.dumps(d)}]}],
                                  "usage": {"total_input_tokens": i, "total_output_tokens": o, "total_thought_tokens": 0}}).encode())


class Build(Base):
    def setUp(self):
        super().setUp()
        os.environ.pop("OVER_MODELS_KEY", None)
        os.environ["GEMINI_API_KEY"] = "secret-key"
        os.environ["XAUTH_DEV_EMAIL"] = "boss@example.com"
        os.environ.pop("XHOSTD_HOSTNAME", None)
        mg._running.clear(), mg._pub.clear()
        mg._pub_at = 0
        self.id = mr.create("a", "1", req())[0]["id"]
        mr.decide(self.id, {"st": "approved"})

    def go(self, what=None, **kw):
        body = {"crops": [{"m": [25, 25], "jpg": JPG}], "foot": FOOT, "ground": 779, "scale": 100, **kw}
        with mock.patch.object(mg.urllib.request, "urlopen", **({"side_effect": what} if isinstance(what, Exception) else {"return_value": reply(answer() if what is None else what)})) as u:
            mg.start(self.id, body)
            for _ in range(400):
                if self.id not in mg._running:
                    break
                time.sleep(.02)
        return mg.view(self.id), u

    def test_way_to_the_map(self):
        v, u = self.go()
        self.assertEqual(v["st"], "ready", v)
        sent = u.call_args[0][0]
        self.assertTrue(sent.full_url.startswith("https://generativelanguage.googleapis.com/"))
        self.assertNotIn(b"secret-key", sent.data)
        self.assertFalse(json.loads(sent.data)["store"])
        self.assertGreater(v["iou"], .9)
        self.assertFalse(v["twice"])
        m = v["model"]
        self.assertEqual([(f["k"], f["b"], f["t"]) for f in m["f"]], [("ground", 0, 3.2), ("upper", 3.2, 7.2)])
        self.assertEqual((m["zero"], m.get("zest"), m["floors"]), (780.4, None, 2))
        self.assertAlmostEqual(v["usd"], .0225)
        self.assertAlmostEqual(mg.budget()["spent"]["day"], .0225)
        a = mg.adjust(self.id, {"dx": 2, "dy": 0, "rot": 0, "dz": 1})["model"]
        self.assertGreater(a["at"][0], m["at"][0])
        self.assertEqual(a["zero"], 781.4)
        self.refused(400, mg.publish, self.id, {"tik": ""})
        self.assertEqual(len(mg.published(0)), 0)
        mid = mg.publish(self.id, {"tik": "2016/223"})["id"]
        self.assertEqual(mg.published(0)[0]["tik"], "2016/0223.00")
        self.assertEqual(mr.one(self.id)["model"], mid)
        with mock.patch.object(mr, "models", return_value=[m for m in mr.models() if m["id"] == mid]):       # it is on the map, and found at its place
            self.assertEqual(MODELLED(mr.one(self.id)["at"])["id"], mid)
        mr.remove(self.id)
        self.assertEqual(mg.view(self.id), {"st": "none"})               # the draft goes with the request, the model stays
        self.assertEqual(len(mg.published(0)), 1)
        mg.unpublish(mid)
        self.assertEqual(mg.published(0), [])

    def test_money(self):
        self.go(TimeoutError())                                           # may have been charged: stays at the highest price
        s = mg.budget()["spent"]["day"]
        self.assertGreater(s, .12)
        self.go(urllib.error.HTTPError("u", 400, "", {}, io.BytesIO(b"{}")))      # refused at the door: free
        self.assertAlmostEqual(mg.budget()["spent"]["day"], s)
        self.go(TimeoutError()), self.go(TimeoutError())
        v, u = self.go()
        self.assertFalse(u.called)
        self.assertIn("התקרה", v["err"])
        real = mg._put
        with mock.patch.object(mg, "CAP", {"building": 9, "day": 9, "month": 9}), \
             mock.patch.object(mg, "_put", side_effect=lambda k, d: (_ for _ in ()).throw(mr.Unavailable()) if k == mg.LEDGER else real(k, d)):
            v, u = self.go()                                              # no ledger, no call
        self.assertFalse(u.called)
        self.assertEqual(v["st"], "failed")

    def test_bad_answers(self):
        for bad in ("no json", answer(floors=[]), answer(floors=[floor(0, image="zz")]), answer(floors=[floor(0, outline=[[0, 0], [2000, 0], [5, 5], [0, 5]])]), {"floors": 1}):
            with mock.patch.object(mg, "CAP", {"building": 9, "day": 9, "month": 9}):
                self.assertEqual(self.go(bad)[0]["st"], "failed", bad)
        v, _ = self.go(answer(absolute_zero_m=16.2))                      # not a height above sea level in Jerusalem
        self.assertEqual((v["model"]["zero"], v["model"]["zest"]), (779.5, 1))
        v, _ = self.go("no json")                                         # a second try that fails keeps the first draft
        self.assertEqual(v["st"], "ready")
        self.assertIn("הטיוטה הקודמת", v["err"])

    def test_input(self):
        ok = {"crops": [{"m": [25, 25], "jpg": JPG}], "foot": FOOT, "ground": 779, "scale": 100}
        for bad in ({"crops": []}, {"crops": [{"m": [25, 25], "jpg": "AAAA"}]}, {"crops": [{"m": [25], "jpg": JPG}]}, {"foot": [[1, 2]]}, {"ground": None}, {"ground": float("nan")}, {"foot": [["a", 1]] * 4}):
            self.refused(400, mg.start, self.id, {**ok, **bad})
        mr.decide(self.id, {"st": "new"})
        self.refused(400, mg.start, self.id, ok)
        self.assertEqual(mg.budget()["spent"]["day"], 0)

    def test_doors(self):
        import app
        c = Client(app.app)
        self.assertEqual(c.get(f"/api/admin/models/{self.id}/work").json()["st"], "none")
        self.assertEqual(c.get("/api/admin/models/nope/work").status_code, 404)
        self.assertEqual(len(c.get("/api/building-models").json()["m"]), len(mr.models()))
        for who in ("guest@example.com", ""):
            os.environ["XAUTH_DEV_EMAIL"] = who
            code = 403 if who else 401
            for u in (f"/api/admin/models/{self.id}/work", "/api/admin/model-budget"):
                self.assertEqual(c.get(u).status_code, code)
            for u in (f"/api/admin/models/{self.id}/build", f"/api/admin/models/{self.id}/adjust", f"/api/admin/models/{self.id}/publish", "/api/admin/model-remove/x"):
                self.assertEqual(c.post(u, json={}).status_code, code)
        os.environ["XAUTH_DEV_EMAIL"] = "boss@example.com"
        self.assertEqual(c.post(f"/api/admin/models/{self.id}/build", json={}, headers={"Origin": "https://evil.example"}).status_code, 403)
        self.assertEqual(c.post(f"/api/admin/models/{self.id}/zap", json={}).status_code, 404)


if __name__ == "__main__":
    unittest.main()
