<h1 align="center">OpenGP5 Launchpad</h1>

<p align="center"><b>Desktop app for the Valeton GP-5: flashing, captures and IRs, presets, and backups.</b></p>

<p align="center">
  <a href="https://github.com/OpenGP5/Launchpad/releases/latest"><img alt="Version 0.6.1" src="https://img.shields.io/badge/version-0.6.1-3cc0c1?style=flat-square"></a>
  <img alt="macOS, Windows and Linux" src="https://img.shields.io/badge/runs%20on-macOS%20%7C%20Windows%20%7C%20Linux-5b6b7b?style=flat-square">
  <a href="LICENSE"><img alt="Licence: MIT" src="https://img.shields.io/badge/licence-MIT-3ee8b5?style=flat-square"></a>
</p>

<p align="center">
  <a href="https://opengp5.github.io/docs/launchpad/"><b>User guide</b></a> ·
  <a href="https://github.com/OpenGP5/Launchpad/releases/latest"><b>Download</b></a> ·
  <a href="https://github.com/OpenGP5/Launchpad/issues">Report a problem</a>
</p>

---

Launchpad connects to the pedal over USB. It works with Valeton's firmware V1.0.6 and with firmwares built on
[OpenGP5](https://github.com/OpenGP5/OpenGP5). The pages shown depend on the firmware on the pedal.

<p align="center"><img src="docs/tones-nam-dark.webp" alt="The Tones page with NAM Loader: the presets, and the capture, IR, levels, gate and EQ of one preset" width="820"></p>

| Page | Function | Works with |
|---|---|---|
| **Home** | Shows the firmware and data on the pedal | All firmwares |
| **Flash** | Installs a firmware: bundled, from [OpenGP5's catalog](https://github.com/OpenGP5/OpenGP5/blob/main/catalog/README.md), from a file, or Valeton's. Images are checked before flashing | All firmwares, and a pedal in update mode |
| **Tones** | Loads NAM captures and cab IRs. Edits presets: capture, IR, levels, gate and EQ | [NAM Loader](https://github.com/OpenGP5/NAM-Loader) |
| **Presets** | Edits, names, reorders, exports and imports presets: Dreamcatcher's 8 or Valeton's 100 | [Dreamcatcher](https://github.com/OpenGP5/Dreamcatcher), Valeton's firmware V1.0.6 |
| **Live** | Changes the firmware's settings while it plays | OpenGP5 1.0 and later |
| **Backups** | Saves the firmware's data on the pedal to a file and restores it | All firmwares |
| **Mods** | Applies and removes small changes to Valeton's firmware | Valeton's firmware V1.0.6 |
| **Developer** | Shows the pedal's log and the load of each processor | OpenGP5 0.7 and later |
| **Settings** | Theme, the update check, recovery steps | |

> [!NOTE]
> A failed flash can require recovery. Read [Before you flash](https://opengp5.github.io/docs/get-started/safety/) first.

<table>
  <tr>
    <td width="50%"><img src="docs/presets-dreamcatcher-light.webp" alt="Dreamcatcher's Presets page in the light theme"></td>
    <td width="50%"><img src="docs/flash-dark.webp" alt="The Flash page: bundled firmwares, Valeton's firmware, the catalog and a local file"></td>
  </tr>
  <tr>
    <td align="center">Presets page, Dreamcatcher (light theme)</td>
    <td align="center">Flash page</td>
  </tr>
</table>

## Download

Download from [Releases](https://github.com/OpenGP5/Launchpad/releases/latest):

| System | File |
|---|---|
| macOS, Apple silicon | `OpenGP5 Launchpad-…-arm64.dmg` |
| macOS, Intel | `OpenGP5 Launchpad-….dmg` |
| Windows | `OpenGP5 Launchpad Setup … x64.exe` (installer), `OpenGP5 Launchpad Windows portable … x64.exe` (no installation), or `…-win.zip` (x64) / `…-arm64-win.zip` (ARM64) |
| Linux | `.AppImage` or `.deb`: `x86_64` / `amd64` for most PCs, `arm64` for ARM |

Launchpad is not signed. The system shows a warning the first time it opens:

- **macOS:** right-click the app, choose **Open**, then **Open** again. If macOS says the app is damaged, run this
  once in Terminal:
  ```bash
  xattr -cr "/Applications/OpenGP5 Launchpad.app"
  ```
- **Windows:** on "Windows protected your PC", click **More info**, then **Run anyway**.
- **Linux:** make the AppImage executable (`chmod +x`), or install the `.deb`.

Launchpad checks for a new version when it starts and shows a banner with a download link. The check can be turned off in
Settings.

## Valeton's firmware

Launchpad does not include Valeton's firmware. It downloads V1.0.6 from Valeton's website when it is needed for flashing,
preset names or a mod. It checks the file and keeps a copy on the computer.

## Build from source

Requires Node.js 20 or later, and a C compiler for the tests.

```bash
git clone --recursive https://github.com/OpenGP5/Launchpad.git
cd Launchpad
npm install
npm start                       # starts the app
npm test                        # runs the tests on a simulated pedal
npm run dist:mac                # or dist:win, dist:linux; packages go to dist/
npm run dist:release            # builds and checks all packages, into dist/release with checksums
```

`LAUNCHPAD_SIM=dreamcatcher npm start` starts the app with a simulated pedal. Other values: `nam`, `tuner`, `stock` and
`loader`.

## Source files

Communication with the pedal runs in the page as browser JavaScript over Web MIDI. OpenGP5's web flasher uses the same
code.

| File | Contents |
|---|---|
| `main.js`, `services.js`, `preload.js` | The window; MIDI permission, file dialogs, the update check, bundled files; the bridge between them |
| `valeton.cjs` | Downloading Valeton's firmware |
| `updatefile.cjs` | Selects the release file for the update button |
| `src/lib/` | Flashing and USB-MIDI (`gp5flash.js`, `webmidi.js`), NAM captures (`gp5nam.js`, `namfiles.js`), the platform's settings and files (`gp5store.js`, `gp5files.js`, tested against OpenGP5's C), backups, mods, Valeton's preset protocol and a simulated pedal |
| `src/views/` | One module for each page |
| `src/styles.css` | Styles, with color and size tokens for the light and dark themes |
| `src/firmware/` | The bundled firmwares and `manifest.json` |
| `opengp5/` | OpenGP5, a git submodule: the originals of the pedal code in `src/lib` that Launchpad shares with the web flasher and the phone remote (`npm run sync` copies them), and the platform code the tests compile |

## Licence

MIT (`LICENSE`). Fonts: Atkinson Hyperlegible Next and Mono, and Rajdhani Bold (SIL Open Font License, `src/fonts/`).
Pixel fonts: petabyt's 5x7 font (MIT, notice in `src/views/pixelfont.js`) and Tamzen 8x15 bold (Tamzen licence, notice
in `src/views/tamzen.js`). Icons: Tabler (MIT).

Not affiliated with or endorsed by Valeton. "Valeton" and "GP-5" are Valeton's trademarks.
