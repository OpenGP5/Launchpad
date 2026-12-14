// The update button's download, for each kind of computer, from a release's real file list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { releaseFiles } from "../scripts/release-files.mjs";
const { updateFile } = createRequire(import.meta.url)("../updatefile.cjs");

const names = releaseFiles("9.8.7").map((f) => f.replaceAll(" ", ".")).sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));   // as GitHub lists them
const pick = (platform, arch, portable) => updateFile(names, { platform, arch, portable });

test("each computer gets its own file", () => {
  assert.equal(pick("darwin", "arm64"), "OpenGP5.Launchpad-9.8.7-arm64.dmg");
  assert.equal(pick("darwin", "x64"), "OpenGP5.Launchpad-9.8.7.dmg");
  assert.equal(pick("linux", "arm64"), "OpenGP5.Launchpad-9.8.7-arm64.AppImage");
  assert.equal(pick("linux", "x64"), "OpenGP5.Launchpad-9.8.7-x86_64.AppImage");
});
test("Windows: the installer, or the portable version for who runs that", () => {
  assert.equal(pick("win32", "x64"), "OpenGP5.Launchpad.Setup.9.8.7.x64.exe");
  assert.equal(pick("win32", "x64", true), "OpenGP5.Launchpad.Windows.portable.9.8.7.x64.exe");
  assert.equal(updateFile(["a.portable.x64.exe"], { platform: "win32", arch: "x64" }), null);
});
test("0.6.0 and earlier take a release's first .exe: that stays the installer", () => {
  assert.equal(names.find((n) => /\.exe$/i.test(n)), "OpenGP5.Launchpad.Setup.9.8.7.x64.exe");
});
