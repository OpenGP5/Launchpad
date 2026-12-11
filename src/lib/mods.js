// Mods of Valeton's stock firmware. A mod is a list of byte patches against ONE exact stock version; Launchpad
// never ships Valeton's firmware or a patched copy of it. The user supplies their own stock image (from Valeton),
// Launchpad checks it is that exact version, checks every byte a patch expects, patches the sections on this
// computer and flashes only the sections the mod changes. Version strings stay stock (the pedal checks them).
//
// Mods come built in (MODS) or as files anyone can share (.gp5mod, JSON):
//   { "format": "gp5-mod", "version": 1, "id": "short-name", "title": "...", "summary": "...", "author": "...",
//     "base": "1.0.6",
//     "patches": [ { "section": "app" | "presets" | "dsp", "offset": 1234 | "0x4d2", "before": "hex", "after": "hex",
//                    "note": "what this changes" } ] }
//
// Patchable: the control processor's app (0x62) and presets (0x65), and the DSP's program (0x63). All three are
// always recoverable: Foot+PARA lives in the control processor's factory loader, and the DSP's update mode in its
// factory resident (DSP flash 0x0-0x4000), neither of which any update writes. The start-up code is off limits:
// the app's vector table and loader magic (first 0x100 bytes), the DSP program's header and vector table (first
// 0x400 bytes).
import { inspect, storedCrc, checkApp, checkDsp, SECTIONS } from "./gp5flash.js";
import { ADDRESS as READ_AT, CODE as READ_CODE, FREE_FIX } from "./valetonpatch-code.js";

// Valeton's sections, by version: CRC as stored in the container, and length.
export const STOCK = {
  "1.0.6": { 0x63: [0x3688, 49992], 0x67: [0x27A5, 348200], 0x66: [0x2010, 274404], 0x62: [0x985C, 1237352], 0x65: [0xC73C, 184320] },
};
const PATCHABLE = { app: 0x62, presets: 0x65, dsp: 0x63 };
const BOOT_PATH = { 0x62: 0x100, 0x63: 0x400, 0x65: 0 };
const MAX_DSP = 0x10000;                              // the DSP program's room (DSP flash 0x4000-0x14000)
// Thumb-2 BL at DSP address `at` to `to`, as hex bytes
export function thumbBl(at, to) {
  const off = to - (at + 4), s = (off >> 24) & 1, j1 = (1 - ((off >> 23) & 1)) ^ s, j2 = (1 - ((off >> 22) & 1)) ^ s;
  const hi = 0xF000 | (s << 10) | ((off >> 12) & 0x3FF), lo = 0xD000 | (j1 << 13) | (j2 << 11) | ((off >> 1) & 0x7FF);
  return [hi & 0xFF, hi >> 8, lo & 0xFF, lo >> 8].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const le32hex = (v) => [0, 8, 16, 24].map((s) => ((v >>> s) & 0xFF).toString(16).padStart(2, "0")).join("");
export const MOD_FORMAT = "gp5-mod";

export const MODS = [
  {
    id: "usb-no-passthrough",
    title: "USB audio interface, no direct monitoring",
    summary: "The outputs play only the audio coming back over USB, not the guitar. USB recording doesn't change " +
      "(channels 1/2: dry guitar, 3/4: the preset). With no audio coming back, the outputs are silent. Undo the mod to use " +
      "the pedal on its own.",
    base: "1.0.6",
    // "research": being worked out, can't be installed; "untested": installable, not yet confirmed on a pedal;
    // "ready": confirmed on a pedal
    status: "ready",                                  // tried on a pedal, 2026-11-15
    // The DSP's audio routine (runs from RAM at 0x2000108C / 0x200010B6, copied from section 0x63 at start-up) adds
    // the USB return into the processed signal before the outputs: vmla.f32 s0, s1, s2 (out += usb * gain), once per
    // channel. vmul.f32 s0, s1, s2 makes it out = usb * gain. Only in normal mode; re-amp mode is unchanged.
    patches: [
      { section: 0x63, offset: 0xB8A4, before: "00ee810a", after: "20ee810a", note: "left output: USB return only (vmla -> vmul)" },
      { section: 0x63, offset: 0xB8CE, before: "00ee810a", after: "20ee810a", note: "right output: USB return only (vmla -> vmul)" },
    ],
  },
  {
    id: "snaptone-read",
    title: "Back up SnapTones and user IRs",
    summary: "Lets Launchpad read your SnapTones and user IRs back from the pedal, so a backup on Valeton's firmware " +
      "holds them too. It adds one small reader to the DSP program, and fixes a bug in Valeton's firmware that can " +
      "overwrite a SnapTone or IR when something is loaded into a slot that was deleted before.",
    base: "1.0.6",
    status: "ready",                                  // on the pedal: reader 2026-12-09/10, store fix 2026-12-11
    // V1.0.6's DSP handler for 0x7004 (the read that USB 12 25 asks for) is an empty `bx lr`. OpenGP5's own handler
    // (tools/valeton-read/read_store.c) goes after the DSP program, and the 0x7004 table entry points at it.
    extend: [{ section: 0x63, at: READ_AT - 0x4000, bytes: READ_CODE, note: "the SnapTone and user IR reader and the store fix (OpenGP5's own code)" }],
    patches: [
      { section: 0x63, offset: 0x8E2C - 0x4000, before: le32hex(0x54AD), after: le32hex(READ_AT | 1), note: "DSP command 0x7004 runs the reader" },
      // Valeton's store write (0x6FEC) frees a deleted slot's old sector again (valetonstore.js); at 0x717E, where it
      // takes the old entry's sector (ldrh.w r5, [sp, #2]), it calls OpenGP5's fix instead (read_store.c)
      { section: 0x63, offset: 0x717E - 0x4000, before: "bdf80250", after: thumbBl(0x717E, FREE_FIX), note: "a deleted SnapTone or IR's old storage isn't freed twice" },
    ],
  },
];

export class ModError extends Error {}
const hexBytes = (s, what) => {
  if (typeof s !== "string" || !/^([0-9a-fA-F]{2})+$/.test(s.replace(/\s+/g, ""))) throw new ModError(`${what} isn't hex bytes.`);
  return Uint8Array.from(s.replace(/\s+/g, "").match(/../g).map((b) => parseInt(b, 16)));
};

// Read and check a .gp5mod file: the mod in the same shape as the built-in ones (status "file"). Throws ModError.
export function readModFile(bytes) {
  let o;
  try { o = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new ModError("This isn't a GP-5 mod file."); }
  if (!o || o.format !== MOD_FORMAT) throw new ModError("This isn't a GP-5 mod file.");
  if (o.version !== 1) throw new ModError("This mod file was made for a newer Launchpad.");
  const text = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max) : "");
  const mod = { id: text(o.id, 40) || "mod", title: text(o.title, 80) || "Unnamed mod", summary: text(o.summary, 400), author: text(o.author, 80),
                base: text(o.base, 12), status: "file", patches: [] };
  if (!STOCK[mod.base]) throw new ModError(`This mod is for Valeton's firmware V${mod.base || "?"}, which Launchpad doesn't know.`);
  if (!Array.isArray(o.patches) || !o.patches.length) throw new ModError("This mod changes nothing.");
  if (o.patches.length > 4096) throw new ModError("This mod has too many changes.");
  for (const [i, p] of o.patches.entries()) {
    const what = `Change ${i + 1}`;
    if (!p || typeof p !== "object") throw new ModError(`${what} is damaged.`);
    const section = PATCHABLE[p.section];
    if (!section) throw new ModError(`${what} is for the "${p.section}" part; mods can only change the app, the presets or the DSP program.`);
    const offset = typeof p.offset === "string" ? Number(p.offset) : p.offset;
    if (!Number.isInteger(offset) || offset < 0) throw new ModError(`${what} has no proper position.`);
    const before = hexBytes(p.before, `${what}: "before"`), after = hexBytes(p.after, `${what}: "after"`);
    if (before.length !== after.length) throw new ModError(`${what} changes the length of the firmware; mods may only replace bytes.`);
    mod.patches.push({ section, offset, before, after, note: text(p.note, 200) });
  }
  return mod;
}

// A mod file for a mod (for sharing / the tests).
export function modFile(mod) {
  const name = Object.fromEntries(Object.entries(PATCHABLE).map(([k, v]) => [v, k]));
  const hx = (b) => Array.from(b, (v) => v.toString(16).padStart(2, "0")).join("");
  return new TextEncoder().encode(JSON.stringify({ format: MOD_FORMAT, version: 1, id: mod.id, title: mod.title, summary: mod.summary, author: mod.author || "",
    base: mod.base, patches: mod.patches.map((p) => ({ section: name[p.section], offset: "0x" + p.offset.toString(16), before: hx(asBytes(p.before)), after: hx(asBytes(p.after)), note: p.note || "" })) }, null, 1) + "\n");
}
const asBytes = (v) => (v instanceof Uint8Array ? v : hexBytes(v, "patch"));

// Which Valeton version an image is, or null (some section isn't Valeton's).
export function stockVersion(imageBytes) {
  let sections;
  try { sections = inspect(imageBytes).sections; } catch { return null; }
  for (const [v, want] of Object.entries(STOCK)) {
    if (sections.length === Object.keys(want).length && sections.every(([t, d]) => want[t] && want[t][0] === storedCrc(d) && want[t][1] === d.length)) return v;
  }
  return null;
}

// Check a stock image for a mod and build the sections to flash: [[type, data]] plus a readable plan.
// Throws ModError with a plain reason; nothing is changed unless every check passes.
export function buildMod(imageBytes, mod) {
  if (mod.status === "research" || !(mod.make || mod.patches.length)) throw new ModError(`"${mod.title}" isn't ready to install yet.`);
  let sections;
  try { sections = inspect(imageBytes).sections; } catch { throw new ModError("That file isn't a GP-5 firmware image."); }
  const want = STOCK[mod.base];
  if (!want) throw new ModError(`Launchpad doesn't know Valeton's firmware V${mod.base}.`);
  if (stockVersion(imageBytes) !== mod.base) throw new ModError(`That isn't Valeton's original firmware V${mod.base} (the mod is made for exactly that version, unchanged).`);
  const out = new Map(sections.filter(([t]) => t in PATCHABLE_TYPES).map(([t, d]) => [t, Uint8Array.from(d)]));
  // built-in mods may add code right after a section's end (mod files can only replace bytes)
  for (const x of mod.extend || []) {
    const d = out.get(x.section);
    if (!d || x.at !== d.length || (x.section === SECTIONS.dsp && d.length + x.bytes.length > MAX_DSP)) throw new ModError(`"${mod.title}" doesn't fit the image.`);
    const grown = new Uint8Array(d.length + x.bytes.length); grown.set(d); grown.set(x.bytes, d.length);
    out.set(x.section, grown);
  }
  let patches = mod.patches;
  if (mod.make) {
    try { patches = mod.make(out.get(SECTIONS.app)); } catch (e) { throw new ModError(`"${mod.title}" couldn't be made from that file: ${e.message}.`); }
  }
  const plan = [];
  for (const [i, p] of patches.entries()) {
    const d = out.get(p.section), before = asBytes(p.before), after = asBytes(p.after);
    if (!d || before.length !== after.length || p.offset + before.length > d.length) throw new ModError(`Change ${i + 1} doesn't fit the image.`);
    if (p.offset < BOOT_PATH[p.section]) throw new ModError(`Change ${i + 1} touches start-up code, which mods must leave alone.`);
    for (let k = 0; k < before.length; k++) if (d[p.offset + k] !== before[k]) throw new ModError(`The image doesn't contain what change ${i + 1} expects. Nothing was changed.`);
    plan.push({ section: p.section, offset: p.offset, length: before.length, note: p.note || "" });
  }
  // patches may not overlap (a later one would check bytes an earlier one already changed)
  const spans = plan.map((p) => [p.section, p.offset, p.offset + p.length]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (let i = 1; i < spans.length; i++) if (spans[i][0] === spans[i - 1][0] && spans[i][1] < spans[i - 1][2]) throw new ModError("Two of the mod's changes overlap.");
  for (const p of patches) out.get(p.section).set(asBytes(p.after), p.offset);
  const errs = [...(patches.some((p) => p.section === SECTIONS.app) ? checkApp(out.get(SECTIONS.app)) : []),
                ...(patches.some((p) => p.section === SECTIONS.dsp) ? checkDsp(out.get(SECTIONS.dsp)) : [])];
  if (errs.length) throw new ModError("The modded firmware wouldn't start: " + errs.join("; "));
  const touched = new Set([...patches.map((p) => p.section), ...(mod.extend || []).map((x) => x.section)]);
  // sections: only what the mod changes (for a pedal already on Valeton's firmware); all: the whole image with
  // the mod in it (for a pedal running anything else: its DSP needs Valeton's sections back too)
  return { sections: [...out].filter(([t]) => touched.has(t)), all: sections.map(([t, d]) => [t, out.get(t) ?? d]),
           plan: [...(mod.extend || []).map((x) => ({ section: x.section, offset: x.at, length: x.bytes.length, note: x.note || "" })), ...plan],
           bytes: plan.reduce((n, p) => n + p.length, 0) + (mod.extend || []).reduce((n, x) => n + x.bytes.length, 0) };
}
const PATCHABLE_TYPES = Object.fromEntries(Object.values(PATCHABLE).map((t) => [t, true]));

// Undo: Valeton's own sections from the user's original image. On a pedal running (modded) Valeton firmware
// only the patchable ones (app, presets, DSP program); otherwise the whole image.
export function stockSections(imageBytes, onStock) {
  const v = stockVersion(imageBytes);
  if (!v) throw new ModError("That isn't one of Valeton's original firmware files.");
  const all = inspect(imageBytes).sections;
  return onStock ? all.filter(([t]) => t in PATCHABLE_TYPES) : all;
}
