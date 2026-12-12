// Check a plugin manifest with the browser's rules (pluginrules.js, a copy of the site's
// static/js/pluginrules.js taken when the skill was downloaded).
//   node scripts/check_plugin.mjs my-plugin.json            public plugin
//   node scripts/check_plugin.mjs --personal my-plugin.json  personal plugin ("התוספים שלי")
// The Python checker (check_plugin.py) is the one the server runs; for a public plugin run both.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { check } from "./pluginrules.js";

const args = process.argv.slice(2);
const personal = args.includes("--personal");
const files = args.filter((a) => a !== "--personal");
if (!files.length) { console.log("usage: node check_plugin.mjs [--personal] file.json ..."); process.exit(2); }
let bad = 0;
for (const f of files) {
  try {
    const m = JSON.parse(readFileSync(f, "utf8"));
    const p = check(m, { personal });
    if (!personal && f.endsWith(".json") && basename(f, ".json") !== m.id) throw new Error(`id ${m.id} must match the file name`);
    console.log(`ok   ${basename(f)}: ${p.name} (${p.data.type}${personal ? ", personal" : ", " + p.license}${p.embed ? ", embed" : ""})`);
  } catch (e) {
    bad++;
    console.log(`BAD  ${basename(f)}: ${e.message}`);
  }
}
process.exit(bad ? 1 : 0);
