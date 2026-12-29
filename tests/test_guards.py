"""Body ceiling, analysis places, kept books, page headers.
python -m unittest tests.test_guards"""
import asyncio, json, os, time, unittest
from unittest import mock

from server import analysis, ask, bodycap, keep, mcp, terms, xauth


def client():
    import app
    from tests.test_modelreq import Client
    return Client(app.app)


def call(path, chunks, headers=(), app=None):
    """The answer's status, and how many bytes the app was given."""
    seen, out, parts = [0], [], list(chunks)

    async def reader(scope, receive, send):
        from starlette.exceptions import HTTPException
        code = 200
        try:
            while True:
                m = await receive()
                seen[0] += len(m["body"])
                if not m.get("more_body"):
                    break
        except HTTPException as e:
            code = e.status_code
        await send({"type": "http.response.start", "status": code, "headers": []})

    async def receive():
        b = parts.pop(0)
        return {"type": "http.request", "body": b, "more_body": bool(parts)}

    async def send(m):
        out.append(m)
    asyncio.run(bodycap.Middleware(reader)({"type": "http", "path": path, "headers": list(headers), "method": "POST"}, receive, send))
    return out[0]["status"], seen[0]


class Body(unittest.TestCase):
    def test_declared(self):
        self.assertEqual(call("/mcp/oauth/register", [b"x"], [(b"content-length", b"150000000")]), (413, 0))
        self.assertEqual(call("/x", [b"x"], [(b"content-length", b"-1")])[0], 413)

    def test_streamed_without_length(self):
        code, seen = call("/api/plugins/check", [b"x" * 65536] * 100)
        self.assertEqual(code, 413)
        self.assertLessEqual(seen, bodycap.MOST)

    def test_ordinary(self):
        self.assertEqual(call("/api/analysis/run", [b"x" * 100_000] * 2), (200, 200_000))
        self.assertEqual(call("/upload/a.tif/part", [b"x" * 1_000_000] * 3)[0], 200)
        self.assertEqual(call("/api/admin/models/ab/build", [b"x" * 1_000_000] * 3)[0], 200)


class Places(unittest.TestCase):
    def test_waits_off_threads_and_refuses(self):
        async def run():
            order = []

            async def one(i):
                try:
                    async with analysis.slot("a@x"):
                        order.append("in")
                        await asyncio.sleep(0.3)
                    return "ok"
                except analysis.RecipeError:
                    return "refused"
            t = time.monotonic()
            r = await asyncio.gather(*(one(i) for i in range(10)))
            self.assertEqual((r.count("ok"), r.count("refused")), (3, 7))        # one running, two waiting
            self.assertGreater(time.monotonic() - t, 0.85)                       # one after the other
        asyncio.run(run())
        self.assertFalse(analysis._running or analysis._waiting)

    def test_server_ceiling_and_background(self):
        async def run():
            async with analysis.slot("a"), analysis.slot("b"), analysis.slot("c"):
                with mock.patch.object(analysis, "WAIT_S", 0.2):
                    with self.assertRaises(analysis.RecipeError):
                        async with analysis.slot("d"):
                            pass
        asyncio.run(run())
        with analysis.background():
            self.assertEqual(len(analysis._running), 1)
        self.assertFalse(analysis._running or analysis._waiting)

    def test_released_on_error(self):
        async def run():
            async with analysis.slot("a"):
                raise ValueError
        with self.assertRaises(ValueError):
            asyncio.run(run())
        self.assertFalse(analysis._running)

    def test_mcp_run_calls(self):
        m = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "run_analysis"}}
        self.assertTrue(mcp.is_run(m))
        for x in (dict(m, params={"name": "list_sources"}), dict(m, params=[1]), dict(m, method="ping")):
            self.assertFalse(mcp.is_run(x))


class Store:
    """Stands in for storage: down, or holding one body."""
    def __init__(self, body=None, code=None):
        self.body, self.code, self.saved = body, code, []

    def get_object(self, **k):
        if self.code:
            e = Exception(self.code)
            e.response = {"Error": {"Code": self.code}}
            raise e
        import io
        return {"Body": io.BytesIO(json.dumps(self.body).encode())}

    def put_object(self, **k):
        self.saved.append(k)


class Books(unittest.TestCase):
    def setUp(self):
        keep._got.clear(), keep._down.clear()
        self.old = ask._book, mcp._state, terms._book
        ask._book = mcp._state = terms._book = None

    def tearDown(self):
        ask._book, mcp._state, terms._book = self.old
        keep._got.clear(), keep._down.clear()

    def on(self, st):
        return mock.patch.multiple(keep, s3=lambda: st, bucket=lambda: "b"), mock.patch.dict(os.environ, {"S3_BUCKET": "b"})

    def test_down_never_empties_the_book(self):
        st = Store(code="SlowDown")
        a, b = self.on(st)
        with a, b:
            for f in (lambda: ask.account("a@x.co"), lambda: ask._charge("a@x.co", 0.1), mcp._load,
                      lambda: terms.agreed("a@x.co"), lambda: terms.record("a@x.co")):
                with self.assertRaises(keep.Unavailable):
                    f()
            self.assertEqual(st.saved, [])
            st.code, st.body = None, {"u": {"a@x.co": {"s": 0.5}}}               # storage is back
            keep._down.clear()
            self.assertEqual(ask.account("a@x.co")["spent"], 0.5)

    def test_nothing_kept_yet(self):
        a, b = self.on(Store(code="NoSuchKey"))
        with a, b:
            self.assertEqual(ask.account("a@x.co")["spent"], 0)

    def test_warm_keeps_trying(self):
        st = Store(code="SlowDown")
        a, b = self.on(st)
        with a, b, mock.patch.object(keep, "DOWN_S", 0.1):
            keep.warm(("ask",))
            time.sleep(0.15)
            st.code, st.body = None, {"u": {}}
            time.sleep(0.3)
            self.assertEqual(keep._got["ask"], {"u": {}})


class Email(unittest.TestCase):
    def test_email_verified(self):
        import base64
        enc = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).rstrip(b"=").decode()
        base = {"iss": xauth.ISS, "aud": "h", "exp": time.time() + 60, "email": "a@x.co"}
        with mock.patch.object(xauth, "rsa_sha256_ok", return_value=True), mock.patch.object(xauth, "allowed_hosts", return_value={"h"}):
            see = lambda **k: xauth.verify(".".join([enc({"alg": "RS256", "kid": "k"}), enc({**base, **k}), "AA"]), "h", keys={"k": (1, 1)})
            self.assertTrue(see() and see(email_verified=True))
            for bad in (False, "false", None, 0):
                self.assertIsNone(see(email_verified=bad))


class Pages(unittest.TestCase):
    def test_a_page_keeps_its_own_csp(self):
        c, uri = client(), "https://example.com/cb"
        cid = c.post("/mcp/oauth/register", json={"redirect_uris": [uri], "client_name": "x"}).json()["client_id"]
        with mock.patch.object(xauth, "user", return_value={"email": "a@x.co", "name": None}):
            r = c.get(f"/mcp/oauth/authorize?client_id={cid}&redirect_uri={uri}&response_type=code&code_challenge_method=S256&code_challenge={'a' * 43}")
        self.assertEqual(r.status_code, 200)
        self.assertIn("default-src 'none'", r.headers["content-security-policy"])
        self.assertEqual(c.get("/help").headers["content-security-policy"], "frame-ancestors 'self'")
        self.assertEqual(c.get("/embed").headers["content-security-policy"], "frame-ancestors *")


class Closed(unittest.TestCase):
    def test_no_route_list(self):
        c = client()
        for p in ("/docs", "/redoc", "/openapi.json"):
            self.assertNotEqual(c.get(p).status_code, 200)

    def test_uploads_need_the_operator(self):
        c = client()
        with mock.patch.dict(os.environ, {"OPS_TOKEN": ""}):
            self.assertEqual(c.post("/upload/a.tif/start").json()["detail"], "operators only")
        with mock.patch.dict(os.environ, {"OPS_TOKEN": "t"}):
            self.assertEqual(c.post("/upload/a.tif/start").json()["detail"], "operators only")
            self.assertEqual(c.post("/upload/a.tif/start", headers={"X-Ops-Token": "t"}).json()["detail"], "not allowed")


if __name__ == "__main__":
    unittest.main()
