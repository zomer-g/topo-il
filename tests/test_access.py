"""python -m unittest tests.test_access : who may see the closed tools and who may change it; no network."""
import io, os, shutil, tempfile, unittest
from unittest import mock

import app
from server import access
from tests.test_modelreq import Client

U = "/api/admin/access/p53"


class Access(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        env = mock.patch.dict(os.environ, {"ACCESS_DIR": self.dir, "ASK_ADMINS": "boss@example.com", "P53_EMAILS": "old@example.com, Two@Example.com"})
        env.start(), self.addCleanup(env.stop), self.addCleanup(shutil.rmtree, self.dir, True)
        os.environ.pop("S3_BUCKET", None)
        self.who = "boss@example.com"
        u = mock.patch.object(app.xauth, "user", side_effect=lambda r: self.who and {"email": self.who})
        u.start(), self.addCleanup(u.stop)
        # the tool's data is not in the public repository: an empty file stands in for it
        legs = os.path.join(tempfile.mkdtemp(), "legs.json")
        self.addCleanup(shutil.rmtree, os.path.dirname(legs), True)
        with open(legs, "w") as f: f.write("{}")
        p = mock.patch.dict(app.P53_FILES, {"legs": legs})
        p.start(), self.addCleanup(p.stop)
        access._seen.clear()
        self.c = Client(app.app)

    def sees(self, who):
        self.who = who
        a, b = self.c.get("/api/p53/legs").status_code, self.c.get("/p53").headers.get("location", "")
        self.who = "boss@example.com"
        self.assertEqual(a == 200, b == "/?m=p53")
        return a == 200

    def test_gates(self):
        for who, code in ((None, 401), ("old@example.com", 403)):
            self.who = who
            self.assertEqual(self.c.get(U).status_code, code)
            self.assertEqual(self.c.post(U, json={"add": "x@example.com"}).status_code, code)
        self.who = "boss@example.com"
        self.assertEqual(self.c.post(U, json={"add": "x@example.com"}, headers={"Origin": "https://evil.example"}).status_code, 403)
        self.assertEqual(self.c.get("/api/admin/access/other").status_code, 404)
        self.assertFalse(self.sees("x@example.com"))
        self.assertFalse(self.sees(None))

    def test_flow(self):
        self.assertTrue(self.sees("old@example.com") and self.sees("two@example.com") and self.sees("boss@example.com"))
        r = self.c.post(U, json={"add": "Dana.Levi@gmail.com, new@example.com\nold@example.com"}).json()
        self.assertEqual((r["added"], len(r["items"])), (2, 4))
        self.assertTrue(self.sees("danalevi@gmail.com") and self.sees("new@example.com"))
        self.assertFalse(self.sees("danalevi@example.com") or self.sees("ne.w@example.com"))
        self.assertEqual(self.c.post(U, json={"remove": "old@example.com"}).status_code, 200)
        self.assertFalse(self.sees("old@example.com"))
        access._seen.clear()                                    # a restart: the old variable does not bring them back
        self.assertFalse(self.sees("old@example.com"))
        self.assertTrue(self.sees("two@example.com") and self.sees("new@example.com"))

    def test_bad_input_changes_nothing(self):
        for b in ({}, [], {"add": 5}, {"add": "nobody"}, {"add": "a@b"}, {"add": "good@example.com, bad@@example.com"}, {"add": "a@x.com", "remove": "old@example.com"}):
            self.assertEqual(self.c.post(U, json=b).status_code, 400, b)
        self.assertEqual(os.listdir(self.dir), [])

    def test_storage_trouble(self):
        with mock.patch.object(access, "_load", side_effect=OSError):
            self.assertFalse(self.sees("old@example.com"))          # nothing read yet: only the admins
            self.assertTrue(self.sees("boss@example.com"))
            self.assertEqual(self.c.get(U).status_code, 503)
            self.assertEqual(self.c.post(U, json={"add": "n@example.com"}).status_code, 503)
        self.assertTrue(self.sees("old@example.com"))
        with mock.patch.object(access.os, "replace", side_effect=OSError):
            self.assertEqual(self.c.post(U, json={"add": "n@example.com"}).status_code, 503)
        self.assertFalse(self.sees("n@example.com"))

    def test_object_storage(self):
        kept = {}

        class S3:
            def list_objects_v2(self, Bucket, Prefix):
                return {"Contents": [{"Key": k} for k in kept if k.startswith(Prefix)]} if kept else {}

            def get_object(self, Bucket, Key):
                if Key not in kept:
                    raise OSError("not there, in words of its own")
                return {"Body": io.BytesIO(kept[Key])}

            def put_object(self, Bucket, Key, Body, ContentType):
                kept[Key] = Body
        with mock.patch.dict(os.environ, {"S3_BUCKET": "b"}), mock.patch("server.tiles.s3", return_value=S3()):
            self.assertEqual([x["email"] for x in access.view("p53")["items"]], ["old@example.com", "two@example.com"])
            self.assertTrue(access.allowed("p53", "old@example.com"))
            access.change("p53", {"remove": "old@example.com"})
            access._seen.clear()
            self.assertEqual([x["email"] for x in access.view("p53")["items"]], ["two@example.com"])
            self.assertEqual(list(kept), ["access/p53.json"])


if __name__ == "__main__":
    unittest.main()
