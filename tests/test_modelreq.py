"""python -m unittest tests.test_modelreq : who may do what with requests for building models, no network."""
import asyncio, json as js, os, shutil, tempfile, time, types, unittest
from unittest import mock

from server import modelreq as mr

AT = [35.2122, 31.77417 + .002]         # near a modelled building, not on it
MODELLED = mr.modelled
P = {"addr": "רמב\"ן 47", "g": 30025, "h": 14}


def req(k=0, **kw):
    return {"at": [AT[0] + k * .001, AT[1]], "kind": "flats", **kw}


class Client:
    """Just enough of an HTTP client for the ASGI app (Starlette's own needs a package we do not have)."""
    def __init__(self, app):
        self.app = app

    def request(self, method, url, json=None, content=None, headers=None):
        path, _, query = url.partition("?")
        h = {"host": "localhost", **{k.lower(): v for k, v in (headers or {}).items()}}
        if json is not None:
            content = js.dumps(json)
            h.setdefault("content-type", "application/json")
        out, sent = {"body": b""}, [False]

        async def receive():
            if sent[0]:
                await asyncio.sleep(3600)
            sent[0] = True
            return {"type": "http.request", "body": (content or "").encode(), "more_body": False}

        async def send(m):
            if m["type"] == "http.response.start":
                out.update(status=m["status"], headers={k.decode().lower(): v.decode() for k, v in m["headers"]})
            else:
                out["body"] += m.get("body", b"")
        scope = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": method, "scheme": "http", "path": path, "raw_path": path.encode(),
                 "query_string": query.encode(), "root_path": "", "headers": [(k.encode(), v.encode()) for k, v in h.items()], "client": ("127.0.0.1", 1), "server": ("localhost", 80)}
        asyncio.run(self.app(scope, receive, send))
        text = out["body"].decode()
        return types.SimpleNamespace(status_code=out["status"], headers=out["headers"], text=text, json=lambda: js.loads(text))

    def get(self, u, **k): return self.request("GET", u, **k)
    def post(self, u, **k): return self.request("POST", u, **k)


class Base(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.env = mock.patch.dict(os.environ, {"MODELREQ_DIR": self.dir, "ASK_ADMINS": "boss@example.com"})
        self.env.start()
        os.environ.pop("S3_BUCKET", None)
        self.place = mock.patch.object(mr, "place", return_value=P)
        self.place.start()
        self.free = mock.patch.object(mr, "modelled", return_value=None)      # models are added near these points all the time
        self.free.start()
        mr._items.clear(), mr._tags.clear(), mr._hits.clear()
        mr._read_at = 0

    def tearDown(self):
        self.free.stop(), self.place.stop(), self.env.stop()
        shutil.rmtree(self.dir)

    def refused(self, code, fn, *a):
        with self.assertRaises(mr.Refused) as c:
            fn(*a)
        self.assertEqual(c.exception.code, code, str(c.exception))
        return c.exception


class Rules(Base):
    def test_create_keep_and_reload(self):
        r, joined = mr.create("a@x.com", "1", req(tik="2016/0223", note="שלום"))
        self.assertFalse(joined)
        mr._items.clear(), mr._tags.clear()          # a new process
        mr._read_at = 0
        self.assertEqual([x["id"] for x in mr.mine("a@x.com")], [r["id"]])
        self.assertEqual(mr.mine("b@x.com"), [])

    def test_bad_input(self):
        for d in ({}, None, req(kind="castle"), req(tik="12"), req(tik="2016/1/../x"), req(note="x" * 301), req(note="054-123 4567"),
                  req(note="a@b.co"), {"at": ["nan", 31.7], "kind": "flats"}, {"at": [34.30, 32.20], "kind": "flats"}, {"at": 5, "kind": "flats"}):
            self.refused(400, mr.create, "a@x.com", "1", d)
        self.assertEqual([f for f in os.listdir(self.dir) if f != "gen"], [])

    def test_outside_the_country(self):
        for at in ([35.2050, 31.7050], [35.26, 32.22], [34.45, 31.50], [34.30, 32.20], [35.93, 31.95], [float("nan"), 32]):       # Bethlehem, Nablus, Gaza, the sea, Amman
            self.refused(400, mr.create, "a@x.com", "1", {"at": at, "kind": "flats"})

    def test_no_parcel(self):
        """Parts of the centre have no registered parcel; the request is taken all the same."""
        with mock.patch.object(mr, "place", return_value=None):
            r, _ = mr.create("a@x.com", "1", {"at": [35.2150, 31.7760], "kind": "flats"})
        self.assertEqual((r["addr"], r["g"], r["h"]), ("", None, None))
        self.place.stop()                                                              # the real lookup, with OVER down
        try:
            with mock.patch.object(mr.urllib.request, "urlopen", side_effect=OSError):
                self.assertIsNone(mr.place([35.2150, 31.7760]))
        finally:
            self.place.start()
        for at in ([35.2190, 31.7850], [35.2400, 31.8210], [35.1900, 31.7330], [35.2210, 31.7790]):
            self.assertEqual(mr.in_city(at)["id"], "jerusalem")

    def test_cities(self):
        from server import modelgen, modeljobs
        for at, city, good, bad in (([34.7805, 32.0800], "telaviv", "0008-016", "2016/x"), ([34.9896, 32.7940], "haifa", "991360", "99"), ([34.7913, 31.2518], "beersheva", "1010030", "abc"), ([34.8035, 32.0840], "ramatgan", "25011001", "7a"), ([34.7988, 32.0802], "givatayim", "8032", "7a")):
            self.assertIn(mr.in_city(at)["name"], str(self.refused(400, mr.create, "a@x.com", "1", {"at": at, "kind": "flats", "tik": bad})))
            with mock.patch.object(mr, "modelled", return_value=None):
                r, _ = mr.create("a@x.com", "1", {"at": at, "kind": "flats", "tik": good})
            self.assertEqual((mr.one(r["id"])["city"], mr.one(r["id"])["tik"]), (city, good))
            mr.decide(r["id"], {"st": "approved"})                      # without the worker, whose plan files are kept, only Jerusalem
            with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "x"}):
                os.environ.pop("OVER_MODELS_KEY", None)                 # set on a machine that runs the worker
                self.assertIn("ירושלים", str(self.refused(400, modelgen.start, r["id"], {})))
            self.assertIn("ירושלים", str(self.refused(400, modelgen.here, mr.one(r["id"]))))
        for at in ([34.8340, 32.0880], [35.0380, 32.7670], [34.60, 31.80], [float("nan"), 32]):      # Bnei Brak, Nesher, nowhere
            self.assertIsNone(mr.in_city(at))
        self.assertEqual(mr.city_of({}), "jerusalem")

    def test_everywhere_else(self):
        """Any place in the country: the request says where, and nothing takes it for a city we know."""
        from server import modelgen, modeljobs
        for at, auth, town, plan, system in (
                ([34.8560, 32.3290], "נתניה", "", "נתניה", "bartech"), ([34.4914, 31.4249], "אשכול", "בארי", "נגב מערבי", "bartech"),
                ([35.2190, 31.7390], "מטה יהודה", "רמת רחל", "מטה יהודה", "bartech"), ([35.1650, 31.8000], "מבשרת ציון", "", "הראל", "bartech"),
                ([34.7913, 31.8940], "רחובות", "", "רחובות", "complot"), ([35.1800, 32.1050], "אריאל", "", "אריאל", "complot"),
                ([34.9300, 30.9900], "ירוחם", "", "ירוחם", "unknown"), ([35.5900, 32.8000], "", "אזור הכנרת", "", "unknown")):
            r, _ = mr.create("a@x.com", "1", {"at": at, "kind": "flats", "tik": "12/34"}, free=True)
            k = mr.one(r["id"])
            self.assertEqual((k["city"], k["auth"], k["town"], k["plan"]), ("other", auth, town, plan))
            self.assertEqual(r["place"], town or auth)
            self.assertEqual(next(x for x in mr.everything()["items"] if x["id"] == r["id"])["arch"]["system"], system)
            mr.decide(r["id"], {"st": "approved"})
            for fn, a in ((modelgen.here, (k,)), (modeljobs.ask, (r["id"], {})), (modeljobs.tik, ("12/34", "other")), (modelgen._where, ({"id": "x", "city": "other", "tik": "1"},))):
                self.refused(400, fn, *a)
        self.refused(400, mr.create, "a@x.com", "1", {"at": [34.8560, 32.3290], "kind": "flats", "tik": "אב12"})

    def test_older_requests(self):
        """Kept as they were: without a city is Jerusalem, and the place comes from the point."""
        old = {"id": "a" * 16, "t": int(time.time()), "email": "a@x.com", "at": AT, "kind": "flats", "tik": "2016/0223", "note": "", "addr": "", "g": None, "h": None, "st": "new", "also": []}
        with open(os.path.join(self.dir, old["id"] + ".json"), "w", encoding="utf-8") as f:
            js.dump(old, f)
        i = mr.everything()["items"][0]
        self.assertEqual((mr.city_of(i), i["auth"], i["arch"]["system"], mr.mine("a@x.com")[0]["place"]), ("jerusalem", "ירושלים", "own", "ירושלים"))
        self.assertNotIn("auth", mr.one(old["id"]))

    def test_cells(self):
        """The browser's rough cells never hide the button where the server would take the request."""
        from server import country
        with open(os.path.join(mr.BASE, "static", "data", "country-cells.json"), encoding="utf-8") as f:
            c = js.load(f)
        has = lambda x, y: any(a <= x < a + n for r in [c["rows"][y - c["y0"]]] for a, n in zip(r[::2], r[1::2]))
        towns = country._geo()[2]
        self.assertGreater(len(towns), 1200)
        for n, x, y, _ in towns:
            self.assertTrue(has(x // 1000, y // 1000), n)

    def test_archives(self):
        """Every authority has a committee in the table, and every row is whole."""
        from server import country
        rows = country._archives()
        for name, kind, plan in country._geo()[0]:
            self.assertTrue(not kind or plan in rows, name)
        for n, r in rows.items():
            self.assertIn(r["system"], country.SYSTEMS, n)
            self.assertTrue(r["system"] == "unknown" or r["how"] in ("seen", "assumed"), n)
            self.assertTrue(r.get("url", "https://").startswith("https://") and (r.get("how") != "seen" or r.get("url")), n)

    @mock.patch.object(mr, "modelled", MODELLED)                 # the real one
    def test_already_modelled(self):
        for m in (x for x in mr.models() if not x.get("city")):          # requests are for Jerusalem only
            r = next(f for f in m["f"] if f["k"] != "balcony")["r"][0]          # inside a part: the middle of a group of pavilions may stand between them
            at = [m["at"][0] + (min(p[0] for p in r) + max(p[0] for p in r)) / 2 / 94630, m["at"][1] + (min(p[1] for p in r) + max(p[1] for p in r)) / 2 / 110900]
            self.assertIn(self.refused(409, mr.create, "a@x.com", "1", {"at": at, "kind": "flats"}).extra["model"], {x["id"] for x in mr.models()})      # a wing may stand on its neighbour's podium

    def test_join_and_privacy(self):
        a, _ = mr.create("a@x.com", "1", req(note="סוד"))
        near = {"at": [AT[0] + .0001, AT[1]], "kind": "house"}
        b, joined = mr.create("b@x.com", "2", near)
        self.assertTrue(joined)
        self.assertEqual((b["id"], b["n"]), (a["id"], 2))
        self.assertNotIn("סוד", str(b))
        self.assertNotIn("a@x.com", str(mr.mine("b@x.com")))
        self.refused(409, mr.create, "b@x.com", "2", near)
        mr.cancel("a@x.com", a["id"])                # the one who asked leaves, the other stays
        self.assertEqual(mr.mine("a@x.com"), [])
        self.assertEqual(len(mr.mine("b@x.com")), 1)
        self.assertNotIn("סוד", str(mr.everything()["items"]))
        self.refused(404, mr.cancel, "c@x.com", a["id"])
        mr.cancel("b@x.com", a["id"])
        self.assertEqual([f for f in os.listdir(self.dir) if f != "gen"], [])

    def test_quotas(self):
        for k in range(mr.PER_DAY):
            mr.create("a@x.com", "1", req(k))
        self.refused(429, mr.create, "a@x.com", "1", req(12))
        with mock.patch.object(mr.time, "time", return_value=mr.time.time() + mr.DAY + 60):      # a day later there is room again
            mr.create("a@x.com", "2", req(12))
        for k in range(19):          # with the eleven above, thirty in the hour
            mr._rate("ip:1")
        self.refused(429, mr.create, "z@x.com", "1", req(13))
        with mock.patch.object(mr, "MAX_OPEN", 3):
            self.refused(429, mr.create, "n@x.com", "9", req(14))

    def test_failed_save_is_not_a_success(self):
        with mock.patch.object(mr, "open", side_effect=OSError, create=True):
            with self.assertRaises(mr.Unavailable):
                mr.create("a@x.com", "1", req())
        self.assertEqual(mr.mine("a@x.com"), [])

    def test_decide_and_expiry(self):
        a, _ = mr.create("a@x.com", "1", req())
        self.refused(400, mr.decide, a["id"], {"st": "done"})
        self.refused(400, mr.decide, a["id"], {"st": "done", "model": "nope"})
        self.refused(400, mr.decide, a["id"], {"st": "other"})
        self.refused(404, mr.decide, "../x", {"st": "new"})
        mr.decide(a["id"], {"st": "approved"})
        self.assertEqual(mr.mine("a@x.com")[0]["st"], "approved")
        mr.decide(a["id"], {"st": "done", "model": mr.models()[0]["id"]})
        with mock.patch.object(mr.time, "time", return_value=time.time() + 89 * mr.DAY):
            mr.sync()
        self.assertEqual(len(os.listdir(self.dir)), 1)
        with mock.patch.object(mr.time, "time", return_value=time.time() + 91 * mr.DAY):
            mr.sync()
        self.assertEqual([f for f in os.listdir(self.dir) if f != "gen"], [])


class Api(Base):
    def setUp(self):
        super().setUp()
        import app
        self.c = Client(app.app)
        self.who = None
        self.u = mock.patch.object(app.xauth, "user", side_effect=lambda r: self.who and {"email": self.who})
        self.u.start()
        os.environ["MODELREQ_SIGNIN"] = "1"

    def tearDown(self):
        self.u.stop()
        super().tearDown()

    def test_gates(self):
        c = self.c
        for m, u in (("GET", "/api/models/requests"), ("POST", "/api/models/requests"), ("GET", "/api/admin/models"), ("POST", "/api/admin/models/x"), ("POST", "/api/admin/models/x/delete"), ("POST", "/api/models/requests/x/cancel")):
            self.assertEqual(c.request(m, u, **({"json": {}} if m == "POST" else {})).status_code, 401, u)
        self.assertEqual(c.get("/admin/models").headers["location"], "/admin#models")
        self.assertIn("/xhost-auth/login", c.get("/admin").headers["location"])
        self.who = "a@x.com"
        self.assertEqual(c.get("/admin").status_code, 403)
        for m, u in (("GET", "/api/admin/models"), ("POST", "/api/admin/models/x"), ("POST", "/api/admin/models/x/delete")):
            self.assertEqual(c.request(m, u, **({"json": {}} if m == "POST" else {})).status_code, 403, u)
        self.assertEqual(c.post("/api/models/requests", json=req(), headers={"Origin": "https://evil.example"}).status_code, 403)
        self.assertEqual(c.post("/api/models/requests", content="{}", headers={"Content-Type": "text/plain"}).status_code, 415)
        self.assertEqual(c.post("/api/models/requests", content="[", headers={"Content-Type": "application/json"}).status_code, 400)

    def test_flow(self):
        c, self.who = self.c, "a@x.com"
        r = c.post("/api/models/requests", json=req(note="<b>x</b>"))
        self.assertEqual(r.status_code, 200, r.text)
        i = r.json()["item"]["id"]
        self.who = "boss@example.com"
        self.assertEqual(c.get("/admin").status_code, 200)
        self.assertEqual(c.get("/api/admin/models").json()["items"][0]["email"], "a@x.com")
        self.assertEqual(c.post("/api/admin/models/" + i, json={"st": "rejected", "msg": "לא עכשיו"}).status_code, 200)
        self.who = "a@x.com"
        self.assertEqual(c.get("/api/models/requests").json()["items"][0]["msg"], "לא עכשיו")
        self.assertEqual(c.post(f"/api/models/requests/{i}/cancel", json={}).json(), {"ok": True})

    def test_admin_has_no_quota(self):
        del os.environ["MODELREQ_SIGNIN"]
        c, me = self.c, {"Cookie": "omap_mr=" + "a" * 32}
        ask = lambda k, h=me: c.post("/api/models/requests", json=req(k), headers=h)
        with mock.patch.multiple(mr, PER_DAY=2, IP_DAY=4, MAX_OPEN=6):
            self.assertEqual([ask(k).status_code for k in range(3)], [200, 200, 429])
            hint = {"Cookie": me["Cookie"] + "; omap_mradm=1"}                      # the hint alone lifts nothing
            self.assertTrue(ask(3, hint).json()["signin"])
            self.assertIn("/xhost-auth/login", c.get("/models/request?at=35.215,31.776", headers=hint).headers["location"])
            self.who = "a@x.com"
            self.assertEqual(ask(3).status_code, 429)
            self.who = "boss@example.com"
            self.assertEqual([ask(k).status_code for k in range(3, 14)], [200] * 11)
            self.assertIn("mr=1", c.get("/models/request?at=35.215,31.776", headers=hint).headers["location"])

    def test_open_to_all(self):
        del os.environ["MODELREQ_SIGNIN"]
        c = self.c
        self.assertEqual(c.get("/api/models/requests").json(), {"items": [], "email": None})
        r = c.post("/api/models/requests", json=req())
        self.assertEqual(r.status_code, 200, r.text)
        k = r.headers["set-cookie"]
        self.assertIn("httponly", k.lower())
        i, me = r.json()["item"]["id"], {"Cookie": k.split(";")[0]}
        self.assertNotIn(k.split(";")[0].split("=")[1], open(os.path.join(self.dir, i + ".json"), encoding="utf-8").read())
        self.assertEqual(len(c.get("/api/models/requests", headers=me).json()["items"]), 1)
        self.assertEqual(c.get("/api/models/requests", headers={"Cookie": "omap_mr=" + "x" * 32}).json()["items"], [])
        for h in ({}, {"Cookie": "omap_mr=" + "x" * 32}, {"Cookie": "omap_mr=short"}):
            self.assertEqual(c.post(f"/api/models/requests/{i}/cancel", json={}, headers=h).status_code, 404)
        self.assertEqual(c.get("/api/admin/models").status_code, 401)        # the admin side stays closed
        for n in range(1, 10):                                               # new cookies do not lift the address's limit
            self.assertEqual(c.post("/api/models/requests", json=req(n)).status_code, 200)
        self.assertEqual(c.post("/api/models/requests", json=req(21)).status_code, 429)
        self.assertEqual(c.post(f"/api/models/requests/{i}/cancel", json={}, headers=me).status_code, 200)
        self.assertTrue(c.get("/models/request?at=35.212200,31.774170").headers["location"].startswith("/?explore="))

    def test_way_back(self):
        u = "/models/request?at=35.212200,31.774170"
        self.assertIn("/xhost-auth/login", self.c.get(u).headers["location"])
        self.who = "a@x.com"
        self.assertEqual(self.c.get(u).headers["location"], "/?explore=p:31.774170,35.212200&mr=1#map=18/31.774170/35.212200")
        self.assertEqual(self.c.get("/models/request?at=//evil.example").headers["location"], "/")


if __name__ == "__main__":
    unittest.main()
