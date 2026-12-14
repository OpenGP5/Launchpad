// Every lib/ function a page calls is imported there. A missing import only shows when the page runs that line: 0.6.0's
// Live page stopped at its first knob that way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const src = new URL("../src/", import.meta.url);
const read = (dir) => readdirSync(new URL(dir, src)).filter((f) => f.endsWith(".js")).map((f) => [dir + f, readFileSync(new URL(dir + f, src), "utf8")]);

test("pages import every lib function they call", () => {
  const names = new Set(read("lib/").flatMap(([, s]) => [...s.matchAll(/^export (?:async )?(?:function\*?|const) (\w+)/gm)].map((m) => m[1])));
  const missing = [];
  for (const [file, text] of read("views/")) {
    const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "");
    for (const n of names) {
      const called = new RegExp(`(?<![.\\w$"'\`-])${n}\\(`).test(code);
      const known = new RegExp(`import[^;]*\\b${n}\\b|\\b(?:const|let|function) (?:\\{[^}]*|[^;=]*)?\\b${n}\\b|[(,{]\\s*${n}\\s*(?:[,)}=]|\\()`).test(code);
      if (called && !known) missing.push(`${file}: ${n}`);
    }
  }
  assert.deepEqual(missing, []);
});
