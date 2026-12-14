// After the builds: put everything a release needs into dist/release, with SHA256SUMS. Fails if any file is missing
// (0.6.0 went out without the portable Windows version).
//   node scripts/release-files.mjs            copy and check
import { copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

export const releaseFiles = (v) => [
  `OpenGP5 Launchpad-${v}-arm64.dmg`, `OpenGP5 Launchpad-${v}.dmg`, `OpenGP5 Launchpad-${v}-arm64-mac.zip`, `OpenGP5 Launchpad-${v}-mac.zip`,
  `OpenGP5 Launchpad Setup ${v} x64.exe`, `OpenGP5 Launchpad Windows portable ${v} x64.exe`, `OpenGP5 Launchpad-${v}-win.zip`, `OpenGP5 Launchpad-${v}-arm64-win.zip`,
  `OpenGP5 Launchpad-${v}-x86_64.AppImage`, `OpenGP5 Launchpad-${v}-arm64.AppImage`, `opengp5-launchpad_${v}_amd64.deb`, `opengp5-launchpad_${v}_arm64.deb`,
];
const sha = (f) => new Promise((ok, no) => { const h = createHash("sha256"); createReadStream(f).on("data", (d) => h.update(d)).on("end", () => ok(h.digest("hex"))).on("error", no); });

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = releaseFiles(JSON.parse(readFileSync("package.json", "utf8")).version);
  const missing = files.filter((f) => !existsSync(`dist/${f}`));
  if (missing.length) { console.error(`missing from dist/:\n  ${missing.join("\n  ")}`); process.exit(1); }
  rmSync("dist/release", { recursive: true, force: true }); mkdirSync("dist/release");
  const sums = [];
  for (const f of files) { copyFileSync(`dist/${f}`, `dist/release/${f}`); sums.push(`${await sha(`dist/release/${f}`)}  ${f.replaceAll(" ", ".")}`); }   // (GitHub turns spaces into dots)
  writeFileSync("dist/release/SHA256SUMS", sums.sort((a, b) => (a.slice(66) < b.slice(66) ? -1 : 1)).join("\n") + "\n");
  console.log(`${files.length} files and SHA256SUMS in dist/release`);
}
