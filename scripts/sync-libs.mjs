// The pedal code Launchpad shares with the web flasher and the phone remote. The originals are in OpenGP5 (the opengp5
// submodule); the packaged app needs its own copies, in src/lib:
//   npm run sync                            copy them again, after the submodule moved
//   node scripts/sync-libs.mjs --check      fails when a copy is out of date (run by the tests)
// To change one of these files: change it in OpenGP5 first, then move the submodule here and run npm run sync.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
const from = new URL("../opengp5/", import.meta.url), lib = new URL("../src/lib/", import.meta.url);
const files = {
  "gp5flash.js": "docs/flasher/gp5flash.js", "webmidi.js": "docs/flasher/webmidi.js", "catalog.js": "docs/flasher/catalog.js",
  "fakepedal.js": "docs/flasher/test/fakepedal.mjs",
  ...Object.fromEntries(["device", "params", "fwmeta", "gp5store", "dcformat", "icons", "gp5nam"].map((n) => [`${n}.js`, `docs/remote/lib/${n}.js`])),
};
const check = process.argv.includes("--check");
let stale = 0;
for (const [name, src] of Object.entries(files)) {
  const want = `// Copied from OpenGP5's ${src} by scripts/sync-libs.mjs: change it there.\n`
    + readFileSync(new URL(src, from), "utf8").replace('"../gp5flash.js"', '"./gp5flash.js"');
  const out = new URL(name, lib);
  if (!check) writeFileSync(out, want);
  else if (!existsSync(out) || readFileSync(out, "utf8") !== want) { console.error(`out of date: src/lib/${name}`); stale++; }
}
if (stale) process.exit(1);
if (!check) console.log(`copied ${Object.keys(files).length} files into src/lib`);
