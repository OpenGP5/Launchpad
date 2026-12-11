// Files (platform 0.4): written by Launchpad's JavaScript on a simulated pedal, read back by the platform's own C
// (test/c/files_ref.c compiled here): same files, same lengths, intact; replacing, deleting, running out of room.
import { test } from "node:test";
import { PLATFORM_NDS32 } from "./platform-dir.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SimPedal } from "../src/lib/sim.js";
import { locate } from "../src/lib/device.js";
import { writeFile, deleteFile, listFiles, readFile, TOTAL_SECTORS } from "../src/lib/gp5files.js";
import { fourcc } from "../src/lib/gp5store.js";

const bin = join(mkdtempSync(join(tmpdir(), "lp-")), "files_ref");
execFileSync("cc", ["-std=c99", "-O1", "-w", "-I" + PLATFORM_NDS32,
  fileURLToPath(new URL("./c/files_ref.c", import.meta.url)), "-o", bin]);
const cList = (flash, owners) => execFileSync(bin, owners.map(String), { input: flash.subarray(0x13F000, 0x18A000) }).toString().trim().split("\n").filter(Boolean).sort();
const bytes = (n, seed) => { const d = new Uint8Array(n); for (let i = 0; i < n; i++) { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; d[i] = seed >>> 24; } return d; };

test("files written in JS read back in the platform's C", async () => {
  const p = new SimPedal({ firmware: "nam" });
  const link = await p.open((await locate(p)).name);
  const A = fourcc("AMPB"), D = fourcc("DRMC");
  for (let i = 1; i <= 12; i++) await writeFile(link, A, `tone-${String(i).padStart(2, "0")}`, bytes(4448, i));
  await writeFile(link, D, "loop", bytes(20000, 99));
  await writeFile(link, A, "tone-03", bytes(4448, 333));                     // replace
  await deleteFile(link, A, "tone-07");
  const js = (await listFiles(link)).files.map((f) => `${f.owner} ${f.name} ${f.len} 1`).sort();
  assert.deepEqual(cList(p.flash, [A, D]), js);
  assert.equal(js.length, 12);
  const t3 = (await listFiles(link)).files.find((f) => f.name === "tone-03");
  assert.deepEqual(await readFile(link, t3), bytes(4448, 333));
  // full: a file too big for the space left is refused, nothing changes
  const before = cList(p.flash, [A, D]);
  await assert.rejects(writeFile(link, D, "huge", bytes(TOTAL_SECTORS * 4096, 5)), /Not enough room/);
  assert.deepEqual(cList(p.flash, [A, D]), before);
});

test("a half-written file is never seen (header last)", async () => {
  const p = new SimPedal({ firmware: "nam" });
  const link = await p.open((await locate(p)).name);
  const A = fourcc("AMPB");
  await writeFile(link, A, "tone-01", bytes(4448, 1));
  // cut the power after the data but before the header: simulate by refusing the header write
  const send = link.send.bind(link);
  let writes = 0;
  link.send = async (raw) => { const m = (await import("../src/lib/gp5flash.js")).parseSysex(raw); if (m.payload[1] === 0x08 && ++writes > 80) throw new Error("power cut"); return send(raw); };
  await assert.rejects(writeFile(link, A, "tone-02", bytes(4448, 2)));
  link.send = send;
  assert.deepEqual(cList(p.flash, [A]), [`${A} tone-01 4448 1`]);
});

test("NAM tones: old slots move into files, then live there", async () => {
  const { readToneFiles, putToneFile, moveTonesToFiles, emptyToneFile } = await import("../src/lib/namfiles.js");
  const { putCapture, blobInfo } = await import("../src/lib/gp5nam.js");
  const p = new SimPedal({ firmware: "nam" });
  const link = await p.open((await locate(p)).name);
  const blob = (seed, name) => {                     // a well-formed capture file of 4448 bytes
    const b = bytes(4448, seed); b.set([0x41, 0x32, 0x52, 0x31]); new DataView(b.buffer).setUint32(4, 4448, true);
    b.fill(0, 44, 68); b.set(new TextEncoder().encode(name), 44);
    new DataView(b.buffer).setUint32(8, (crc32(b.subarray(12))) >>> 0, true); return b;
  };
  const { crc32 } = await import("../src/lib/gp5nam.js");
  const tones = [blob(1, "One"), blob(2, "Two"), blob(3, "Three")];
  for (const [i, b] of [[0, tones[0]], [1, tones[1]], [4, tones[2]]]) await putCapture(link, i, b);   // the old way
  let t = await readToneFiles(link);
  assert.deepEqual(t.legacy, [0, 1, 4]);
  assert.equal(await moveTonesToFiles(link), 3);
  t = await readToneFiles(link);
  assert.deepEqual(t.legacy, []);
  assert.deepEqual(t.bank.map((s) => s && s.name), ["One", "Two", null, null, "Three", null, null, null, null, null, null, null]);
  assert.ok(p.flash.subarray(0x162000, 0x170000).every((v) => v === 0xFF), "old area cleared");
  assert.equal(await putToneFile(link, 2, blob(9, "Nine")), true);           // and now the new way
  await emptyToneFile(link, 0);
  t = await readToneFiles(link);
  assert.deepEqual(t.bank.map((s) => s && s.name).slice(0, 5), [null, "Two", "Nine", null, "Three"]);
  assert.deepEqual(cList(p.flash, [fourcc("AMPB")]), ["1112558913 tone-02 4448 1", "1112558913 tone-03 4448 1", "1112558913 tone-05 4448 1"]);
});

test("start-up claim (platform C): same firmware keeps, no mark keeps, another firmware wipes", () => {
  const b = join(mkdtempSync(join(tmpdir(), "lp-")), "claim");
  execFileSync("cc", ["-std=c99", "-O1", "-w", "-I" + PLATFORM_NDS32,
    fileURLToPath(new URL("./c/claim_ref.c", import.meta.url)), "-o", b]);
  assert.equal(execFileSync(b).toString().trim(), "OK");
});

test("NAM Loader 1.3: 30 captures and 12 IRs fit (any order), and replacing one works with the storage full", async () => {
  const p = new SimPedal({ firmware: "nam" });
  const link = await p.open((await locate(p)).name);
  const A = fourcc("AMPB"), two = (i) => String(i).padStart(2, "0");
  // the worst order for packing: IRs (one sector) between captures (two), some removed and put back
  for (let i = 1; i <= 30; i++) {
    await writeFile(link, A, `tone-${two(i)}`, bytes(4448, i));
    if (i <= 12) await writeFile(link, A, `cab-${two(i)}`, bytes(2096, 100 + i));
    if (i === 15) { await deleteFile(link, A, "cab-03"); await deleteFile(link, A, "tone-04"); await deleteFile(link, A, "cab-08"); }
  }
  await writeFile(link, A, "cab-03", bytes(2096, 203)); await writeFile(link, A, "tone-04", bytes(4448, 204)); await writeFile(link, A, "cab-08", bytes(2096, 208));
  let dir = await listFiles(link);
  assert.equal(dir.files.length, 42); assert.equal(dir.freeSectors, 1);
  // full: replacing a capture (the old copy goes first) and an IR
  await writeFile(link, A, "tone-17", bytes(4448, 317));
  await writeFile(link, A, "cab-05", bytes(2096, 305));
  dir = await listFiles(link);
  assert.equal(dir.files.length, 42); assert.equal(dir.freeSectors, 1);
  assert.deepEqual(await readFile(link, dir.files.find((f) => f.name === "tone-17")), bytes(4448, 317));
  assert.deepEqual(await readFile(link, dir.files.find((f) => f.name === "cab-05")), bytes(2096, 305));
  assert.deepEqual(await readFile(link, dir.files.find((f) => f.name === "tone-04")), bytes(4448, 204));
  assert.equal(cList(p.flash, [A]).length, 42);                              // and the platform's C sees all of them
  await assert.rejects(writeFile(link, A, "tone-31", bytes(4448, 31)), /Not enough room/);
});

test("NAM Loader 1.3: each tone's IR in the settings record (as nds32/firmware.c)", async () => {
  const { parseToneRecord, makeToneRecord, toneIrs, namLayout } = await import("../src/lib/namfiles.js");
  assert.deepEqual(namLayout({ kind: "nam", version: "1.3.0" }), { slots: 30, irs: 12, irBank: true, play: false, presetsFirst: false });
  assert.equal(namLayout({ kind: "nam", version: "1.3.1" }).play, true);
  assert.deepEqual(namLayout({ kind: "nam", version: "1.2.1" }), { slots: 12, irs: 12, irBank: false, play: false, presetsFirst: false });
  assert.equal(namLayout({ kind: "nam", version: "1.5.0" }).presetsFirst, false);
  assert.equal(namLayout({ kind: "nam", version: "1.6.0" }).presetsFirst, true);
  // 1.2's record: 13 x 8 bytes, the built-in capture's last; read as 1.3 reads it
  const old = new Uint8Array(104), dv = new DataView(old.buffer);
  dv.setUint32(0, 0xAAAA, true); old.set([5, 13, 12, 11], 4); dv.setUint32(96, 0xBBBB, true); old.set([1, 2, 3, 4], 100);
  const e = parseToneRecord(old);
  assert.equal(e.length, 31); assert.equal(e[0].crc, 0xAAAA); assert.deepEqual(e[0].v, [5, 13, 12, 11, 24, 24]); assert.equal(e[0].ir, 0);
  assert.equal(e[30].crc, 0xBBBB); assert.deepEqual(e[30].v, [1, 2, 3, 4, 24, 24]);   // levels at 0 dB (before 1.4)
  const rec = makeToneRecord(e);
  assert.equal(rec.length, 31 * 12); assert.deepEqual(parseToneRecord(rec), e);
  // 1.4: the output and input levels in the spare bytes (int8 steps from 0 dB); a 1.3 record (zeros) reads as 0 dB
  e[5] = { crc: 0xC0DE, v: [3, 14, 12, 10, 30, 18], ir: 4 };
  const r14 = makeToneRecord(e), d14 = new DataView(r14.buffer);
  assert.equal(d14.getInt8(5 * 12 + 9), 6); assert.equal(d14.getInt8(5 * 12 + 10), -6);
  assert.deepEqual(parseToneRecord(r14)[5].v, [3, 14, 12, 10, 30, 18]);
  // what plays: a choice, else the IR of the same number (slots 1..12), none when it's gone
  const bank = Array(30).fill(null), cabs = Array(12).fill(null);
  bank[0] = { crc: 0xAAAA }; bank[1] = { crc: 2 }; bank[2] = { crc: 3 }; bank[20] = { crc: 21 };
  cabs[1] = {}; cabs[4] = {};
  e[2] = { crc: 3, v: [0, 12, 12, 12, 24, 24], ir: 2 + 4 };   // slot 3 chose IR 5
  e[20] = { crc: 21, v: [0, 12, 12, 12], ir: 1 };     // slot 21 chose none
  assert.deepEqual(toneIrs(e, bank, cabs).slice(0, 4), [-1, 1, 4, -1]);
  assert.equal(toneIrs(e, bank, cabs)[20], -1);
  e[2].crc = 99;                                       // another capture in slot 3 now: the default (IR 3: empty)
  assert.equal(toneIrs(e, bank, cabs)[2], -1);
});
