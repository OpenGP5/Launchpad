// Which of a release's files the update button downloads for this computer. The portable Windows version is only for
// people who already run it: everyone else on Windows gets the installer.
exports.updateFile = function updateFile(names, { platform, arch, portable = false }) {
  const arm = arch === "arm64", find = (ok) => names.find(ok) ?? null;
  if (platform === "darwin") return find((n) => /\.dmg$/i.test(n) && /arm64/i.test(n) === arm);
  if (platform === "win32") return find((n) => /\.exe$/i.test(n) && (portable ? /portable/i.test(n) : /setup/i.test(n)));
  if (platform === "linux") return find((n) => /\.AppImage$/i.test(n) && /arm64/i.test(n) === arm);
  return null;
};
