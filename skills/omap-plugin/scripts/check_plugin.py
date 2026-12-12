"""Check a plugin manifest for מפה לעם (omap.org.il) with the site's own rules.

    python scripts/check_plugin.py my-plugin.json [more.json ...]

plugin_rules.py beside this file is a copy of the site's server/plugins.py, taken when the
skill was downloaded. A "data/<name>.geojson" URL is looked up next to the manifest
(the layout of plugins/ in the repository: plugins/<id>.json and plugins/data/<name>.geojson).
For a personal plugin (kept only in the viewer's browser) use check_plugin.mjs --personal.
"""
import json, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import plugin_rules as rules  # noqa: E402

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")


def main(paths):
    if not paths:
        print(__doc__)
        return 2
    bad = 0
    for path in paths:
        name = os.path.basename(path)
        try:
            if os.path.getsize(path) > rules.MAX_FILE:
                raise rules.Bad(f"over {rules.MAX_FILE // 1024} KB")
            with open(path, encoding="utf-8") as fh:
                m = json.load(fh)
            rules.ROOT = os.path.dirname(os.path.abspath(path))
            p = rules.check(m, name[:-5] if name.endswith(".json") else None)
            note = ""
            if m.get("embed") and not p["embed"]:
                note = " (embed asked, but this licence does not allow it: it will be off)"
            print(f"ok   {name}: {p['name']} ({p['data']['type']}, {p['license']}{', embed' if p['embed'] else ''}){note}")
        except (rules.Bad, ValueError, OSError) as e:
            bad += 1
            print(f"BAD  {name}: {e}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
