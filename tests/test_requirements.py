"""Every outside library the server imports, also inside a function, is in requirements.txt: the server has nothing else
(Pillow was missing there on 2026-12-31 while every local run had it)."""
import ast, pathlib, re, sys, unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
NAMES = {"PIL": "pillow"}
WITH = {"botocore": "boto3"}         # comes with it


class Requirements(unittest.TestCase):
    def test_all_named(self):
        have = {re.split(r"[=<>\[ ]", l)[0].lower() for l in (ROOT / "requirements.txt").read_text(encoding="utf8").splitlines() if l.strip()}
        for f in [ROOT / "app.py", *(ROOT / "server").glob("*.py")]:
            for n in ast.walk(ast.parse(f.read_text(encoding="utf8"))):
                mods = [a.name for a in n.names] if isinstance(n, ast.Import) else [n.module] if isinstance(n, ast.ImportFrom) and not n.level else []
                for m in {m.split(".")[0] for m in mods} - set(sys.stdlib_module_names) - {"server", "app"}:
                    self.assertIn(NAMES.get(m, WITH.get(m, m)).lower(), have, f"{f.name} imports {m}")


if __name__ == "__main__":
    unittest.main()
