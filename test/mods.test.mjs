// The mod patcher: mod files, and building a modded firmware from Valeton's own image. Uses the local stock file
// if there is one (never committed); the patch here is a test-only text change, never flashed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readModFile, modFile, buildMod, stockVersion, stockSections, MODS } from "../src/lib/mods.js";
import { inspect } from "../src/lib/gp5flash.js";
import { ADDRESS as READ_AT, CODE as READ_CODE, FREE_FIX } from "../src/lib/valetonpatch-code.js";

const IMG = fileURLToPath(new URL("../../../firmware/GP-5_USB_V1.0.6_20250626.bin", import.meta.url));
const have = existsSync(IMG), image = have ? new Uint8Array(readFileSync(IMG)) : null;
const enc = (o) => new TextEncoder().encode(JSON.stringify(o));
const base = { format: "gp5-mod", version: 1, id: "t", title: "Test", base: "1.0.6" };
// "GP-5 Audio" in the app (the change the 2026-11-06 hardware test made), here only as test data
const TEXT = { section: "app", offset: "0x102aec", before: "47502d3520417564696f", after: "54657374696e67203132", note: "test" };

test("mod files: read, write, refuse what isn't allowed", () => {
  const m = readModFile(enc({ ...base, patches: [TEXT] }));
  assert.equal(m.patches[0].offset, 0x102AEC);
  assert.deepEqual(readModFile(modFile(m)).patches[0].after, m.patches[0].after);
  const bad = (patches, re, extra = {}) => assert.throws(() => readModFile(enc({ ...base, ...extra, patches })), re);
  bad([TEXT], /doesn't know/, { base: "9.9" });
  bad([], /changes nothing/);
  bad([{ ...TEXT, section: "models" }], /only change the app, the presets or the DSP/);
  bad([{ ...TEXT, after: "00" }], /length/);
  bad([{ ...TEXT, before: "zz" }], /hex/);
  assert.throws(() => readModFile(enc({ ...base, version: 2, patches: [TEXT] })), /newer/);
  assert.throws(() => readModFile(new TextEncoder().encode("hello")), /isn't a GP-5 mod/);
});

test("the SnapTone reader mod: OpenGP5's handler after the DSP program, the 0x7004 entry pointing at it", { skip: !have && "no local stock firmware" }, () => {
  const mod = MODS.find((m) => m.id === "snaptone-read");
  const built = buildMod(image, mod);
  assert.deepEqual(built.sections.map(([t]) => t), [0x63]);
  const orig = inspect(image).sections.find(([t]) => t === 0x63)[1], dsp = built.sections[0][1];
  assert.equal(dsp.length, orig.length + READ_CODE.length);
  assert.equal(READ_AT, 0x4000 + orig.length, "built for the end of V1.0.6's DSP program");
  const diffs = []; for (let i = 0; i < orig.length; i++) if (orig[i] !== dsp[i]) diffs.push(i);
  // the table entry (0x54AD -> 0x10349) and the call to the store fix at 0x717E (in place of ldrh.w r5, [sp, #2])
  assert.deepEqual(diffs, [0x317E, 0x317F, 0x3180, 0x3181, 0x4E2C, 0x4E2D, 0x4E2E]);
  assert.deepEqual([...orig.subarray(0x317E, 0x3182)], [0xBD, 0xF8, 0x02, 0x50]);
  const hi = dsp[0x317E] | (dsp[0x317F] << 8), lo = dsp[0x3180] | (dsp[0x3181] << 8);   // decode the BL
  assert.equal(hi >> 11, 0x1E); assert.equal(lo >> 14, 0x3); assert.equal((lo >> 12) & 1, 1);
  const S = (hi >> 10) & 1, I1 = 1 - (((lo >> 13) & 1) ^ S), I2 = 1 - (((lo >> 11) & 1) ^ S);
  let off = (S << 24) | (I1 << 23) | (I2 << 22) | ((hi & 0x3FF) << 12) | ((lo & 0x7FF) << 1); if (S) off -= 1 << 25;
  assert.equal(0x717E + 4 + off, FREE_FIX);
  assert.ok(FREE_FIX > READ_AT && FREE_FIX < READ_AT + READ_CODE.length && !(FREE_FIX & 1));
  assert.equal(new DataView(dsp.buffer).getUint32(0x4E2C, true), READ_AT | 1);
  assert.deepEqual(dsp.subarray(orig.length), READ_CODE);
  // what the handler calls is what it expects: Valeton's frame and status senders, the empty 0x7004 handler
  assert.deepEqual([...orig.subarray(0x7B44 - 0x4000, 0x7B44 - 0x4000 + 4)], [0x70, 0xB5, 0xAD, 0xF5]);
  assert.deepEqual([...orig.subarray(0x7B84 - 0x4000, 0x7B84 - 0x4000 + 4)], [0x38, 0xB5, 0x04, 0x46]);
  assert.deepEqual([...orig.subarray(0x54AC - 0x4000, 0x54AC - 0x4000 + 2)], [0x70, 0x47]);
  assert.equal(built.all.find(([t]) => t === 0x63)[1].length, dsp.length);
});

test("the USB-audio mod: two bytes of the DSP program, only there", { skip: !have && "no local stock firmware" }, () => {
  const mod = MODS.find((m) => m.id === "usb-no-passthrough");
  const built = buildMod(image, mod);
  assert.deepEqual(built.sections.map(([t]) => t), [0x63]);
  const orig = inspect(image).sections.find(([t]) => t === 0x63)[1], dsp = built.sections[0][1];
  const diffs = []; for (let i = 0; i < orig.length; i++) if (orig[i] !== dsp[i]) diffs.push(i);
  assert.deepEqual(diffs, [0xB8A4, 0xB8CE]);
  assert.ok(diffs.every((i) => orig[i] === 0x00 && dsp[i] === 0x20));
  // the DSP program's header / vector table is off limits
  assert.throws(() => buildMod(image, readModFile(enc({ ...base, patches: [{ section: "dsp", offset: 0x10, before: Buffer.from(orig.subarray(0x10, 0x12)).toString("hex"), after: "0000" }] }))), /start-up/);
  assert.deepEqual(stockSections(image, true).map(([t]) => t).sort((a, b) => a - b), [0x62, 0x63, 0x65]);
});

test("built-in mods in research can't be installed", () => {
  for (const m of MODS.filter((x) => x.status === "research")) assert.throws(() => buildMod(new Uint8Array(10), m), /isn't ready/);
});

test("building a mod from Valeton's image", { skip: !have && "no local stock firmware" }, () => {
  assert.equal(stockVersion(image), "1.0.6");
  const m = readModFile(enc({ ...base, patches: [TEXT] }));
  const built = buildMod(image, m);
  assert.deepEqual(built.sections.map(([t]) => t), [0x62]);
  assert.equal(built.all.length, 5);
  const app = built.sections[0][1];
  assert.equal(new TextDecoder().decode(app.subarray(0x102AEC, 0x102AF6)), "Testing 12");
  const orig = inspect(image).sections.find(([t]) => t === 0x62)[1];
  let diff = 0; for (let i = 0; i < orig.length; i++) if (orig[i] !== app[i]) diff++;
  assert.equal(diff, 10);
  assert.equal(new TextDecoder().decode(orig.subarray(0x102AEC, 0x102AF6)), "GP-5 Audio");     // the user's file is untouched
  assert.equal(built.all.find(([t]) => t === 0x62)[1], app);
  // checks
  assert.throws(() => buildMod(image, readModFile(enc({ ...base, patches: [{ ...TEXT, before: "00".repeat(10) }] }))), /doesn't contain/);
  assert.throws(() => buildMod(image, readModFile(enc({ ...base, patches: [{ ...TEXT, offset: 8, before: Buffer.from(orig.subarray(8, 10)).toString("hex"), after: "0000" }] }))), /start-up/);
  assert.throws(() => buildMod(image, readModFile(enc({ ...base, patches: [TEXT, { ...TEXT, offset: "0x102aed", before: "502d", after: "0000" }] }))), /overlap/);
  assert.throws(() => buildMod(new Uint8Array(100), m), /isn't a GP-5 firmware/);
  // a modded image isn't "Valeton's original": no mod on a mod, and no undo from it
  const modded = image.slice(), off = findSection(image, 0x62) + 0x102AEC;
  modded.set(new TextEncoder().encode("Testing 12"), off);
  assert.equal(stockVersion(modded), null);
  assert.deepEqual(stockSections(image, true).map(([t]) => t).sort((a, b) => a - b), [0x62, 0x63, 0x65]);
  assert.equal(stockSections(image, false).length, 5);
});

// where a section's data starts in the container (for making a modified copy in memory)
function findSection(img, type) {
  const count = img[0x22], baseOff = 0x38 + 16 * count;
  for (let i = 0; i < count; i++) {
    const o = 0x38 + 16 * i;
    if (img[o + 3] === type) return baseOff + (img[o + 8] | (img[o + 9] << 8) | (img[o + 10] << 16) | (img[o + 11] << 24));
  }
  throw new Error("no section");
}
