// src/lib's copies of OpenGP5's shared pedal code are the submodule's (scripts/sync-libs.mjs).
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("the shared code is OpenGP5's, unchanged", () => {
  execFileSync(process.execPath, [fileURLToPath(new URL("../scripts/sync-libs.mjs", import.meta.url)), "--check"]);
});
