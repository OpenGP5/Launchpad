// Valeton's SnapTones and user IRs (src/lib/valetonstore.js): reading them from the DSP's flash on a pedal running
// OpenGP5 1.2, the backup part, and putting them back on Valeton's firmware with its own upload messages.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as V from "../src/lib/valetonstore.js";
import * as S from "../src/lib/stockpresets.js";
import { SimPedal, fastTiming } from "../src/lib/sim.js";
import { MODE_STOCK } from "../src/lib/gp5flash.js";
import { storeSave, identify } from "../src/lib/device.js";
import { makeBackup, parseBackup, serialize, restorable } from "../src/lib/backup.js";

fastTiming();
const ir = new Uint8Array(V.KINDS.ir.length).map((_, i) => (i * 13 + 1) & 0xFF);
const ITEMS = [{ type: "snaptone", slot: 50, name: "Plexi Crunch", data: V.fakeSnapTone(1) },
  { type: "snaptone", slot: 79, name: "Lead Stack", data: V.fakeSnapTone(2) }, { type: "ir", slot: 3, name: "V30 4x12", data: ir }];

test("the index: entries in use in the live pages only; an old copy's entries and non-index sectors are skipped", () => {
  const { index } = V.buildStore(ITEMS);
  let es = V.parseIndex(index);
  assert.deepEqual(es.map((e) => [e.type, e.slot, e.name, e.modelId.toString(16)]),
    [["snaptone", 50, "Plexi Crunch", "f000032"], ["snaptone", 79, "Lead Stack", "f00004f"], ["ir", 3, "V30 4x12", "a100003"]]);
  // the old copy (sector 2, 0x5AF8) still says slot 50 is somewhere else, and has a slot the live page dropped:
  // both ignored (on the pedal 2026-12-10 such an old entry pointed at a sector Valeton had reused for an IR)
  const old = Uint8Array.from(index);
  old.set([0x5A, 0x14 + 50, 40, 0], 2 * 4096 + 16); old.set([0x5A, 0x14 + 7, 41, 0], 2 * 4096 + 16 + 0x48);
  assert.deepEqual(V.parseIndex(old).map((e) => [e.slot, e.sector]), es.map((e) => [e.slot, e.sector]));
  // Valeton's update clearing them (2026-12-07): a new live copy of page 1 with no entries, the old one marked 0x5AF8
  const cleared = Uint8Array.from(index); cleared.copyWithin(2 * 4096, 4096, 2 * 4096);
  cleared.fill(0xFF, 2 * 4096 + 16, 3 * 4096); cleared[4096] = 0xF8;
  assert.equal(V.parseIndex(cleared).length, 0);
  const noIndex = Uint8Array.from(index); noIndex[4096 + 1] = 0x00;   // header no longer 0x5Axx
  assert.equal(V.parseIndex(noIndex).length, 0);
  assert.equal(V.slotOf(0x13).type, "ir");
  assert.equal(V.slotOf(0x14 + 80), null);
});

test("the upload message has Valeton's layout: 11 25 / 11 21, model id, name, then the data", () => {
  const { index } = V.buildStore(ITEMS), [st, , i] = V.parseIndex(index);
  const m = V.uploadMessage({ ...st, data: ITEMS[0].data });
  assert.equal(m.length, 2 + 0xAD0);
  assert.deepEqual([...m.subarray(0, 2)], [0x11, 0x25]);
  assert.equal(new DataView(m.buffer).getUint32(6, true), 0x0F000032);
  assert.equal(new TextDecoder().decode(m.subarray(10, 22)), "Plexi Crunch");
  assert.deepEqual(m.subarray(0x4A), ITEMS[0].data);
  assert.equal(V.uploadMessage({ ...i, data: ir }).length, 2 + 0x848);
  assert.equal(V.dataLooksRight("snaptone", ir.subarray(0, 0xA88)), false);
});

test("a backup on OpenGP5 1.2 holds Valeton's SnapTones and IRs; they restore onto Valeton's firmware only", async () => {
  const p = new SimPedal({ firmware: "nam", identity: true, platform: "1.2.0", namVersion: "1.6.0" });
  p.valeton = V.buildStore(ITEMS);
  const link = await p.open((await p.names())[0]);
  const b = await makeBackup(link, { mode: "open firmware", firmware: { kind: "nam", title: "NAM Loader", platform: "1.2.0" } }, "test");
  const part = b.parts.find((x) => x.kind === "valeton-snaptones");
  assert.deepEqual(part.items.map((t) => [t.type, t.slot, t.name]), [["snaptone", 51, "Plexi Crunch"], ["snaptone", 80, "Lead Stack"], ["ir", 4, "V30 4x12"]]);
  const { backup, problems } = await parseBackup(serialize(b));
  assert.deepEqual(problems, []);
  assert.deepEqual(restorable(backup, "stock").items.map((it) => it.label), ["SnapTone 51: Plexi Crunch", "SnapTone 80: Lead Stack", "User IR 4: V30 4x12"]);
  assert.ok(!restorable(backup, "nam").items.some((it) => it.kind === "valeton-snaptone"));
  // a damaged item is marked, not restored
  const bad = JSON.parse(new TextDecoder().decode(serialize(b)));
  bad.parts.find((x) => x.kind === "valeton-snaptones").items[1].data = bad.parts.find((x) => x.kind === "valeton-snaptones").items[0].data;
  const r = await parseBackup(new TextEncoder().encode(JSON.stringify(bad)));
  assert.deepEqual(r.problems, ["SnapTone 80: damaged"]);
  // an OpenGP5 1.1 pedal doesn't answer: the backup goes without them
  const old = new SimPedal({ firmware: "nam", identity: true, platform: "1.1.0", namVersion: "1.5.0" });
  old.valeton = V.buildStore(ITEMS);
  const b2 = await makeBackup(await old.open((await old.names())[0]), { mode: "open firmware", firmware: { kind: "nam", title: "NAM Loader", platform: "1.1.0" } }, "test");
  assert.equal(b2.parts.some((x) => x.kind === "valeton-snaptones"), false);
});

test("restore on Valeton's firmware: each one through its own slot's model id, checked in the list after", async () => {
  const sim = new SimPedal({ mode: MODE_STOCK, stock: {} }), link = await sim.open((await sim.names())[0]);
  const { index } = V.buildStore(ITEMS), es = V.parseIndex(index);
  for (const [k, e] of es.entries()) assert.equal(await S.uploadSlot(link, e.type, e.slot, V.uploadMessage({ ...e, data: ITEMS[k].data })), true);
  const snaps = await S.listBank(link, "snaptone"), irs = await S.listBank(link, "ir");
  assert.equal(snaps[50].name, "Plexi Crunch"); assert.equal(snaps[79].name, "Lead Stack"); assert.equal(irs[3].name, "V30 4x12");
  assert.deepEqual(sim.stock.uploads.map((u) => u.i), [50, 79, 3]);
  assert.deepEqual(sim.stock.uploads[0].data, ITEMS[0].data);
  // a message for another slot than the one asked is refused before anything is sent
  await assert.rejects(S.uploadSlot(link, "snaptone", 51, V.uploadMessage({ ...es[0], data: ITEMS[0].data })), /Nothing was written/);
  await assert.rejects(S.command(link, V.uploadMessage({ ...es[0], data: ITEMS[0].data })), /doesn't send/);   // only through uploadSlot
  assert.equal(sim.stock.uploads.length, 3);
});

test("a NAM Loader 1.6 backup holds its presets (the 1.0 parameter records) as well as its files", async () => {
  const p = new SimPedal({ firmware: "nam", identity: true, platform: "1.2.0", namVersion: "1.6.0" });
  const link = await p.open((await p.names())[0]);
  const preset = new Uint8Array(56).map((_, i) => i + 1);
  await storeSave(link, 0x2E120001, preset);
  const fw = await identify(link);
  assert.ok(fw.meta, "the sim says what it is");
  const b = await makeBackup(link, { mode: "open firmware", firmware: fw }, "test");
  const part = b.parts.find((x) => x.kind === "records");
  assert.ok(part && part.records.some((r) => r.id === 0x2E120001), "the preset record is in the backup");
  const { backup, problems } = await parseBackup(serialize(b));
  assert.deepEqual(problems, []);
  const items = restorable(backup, "nam").items;
  assert.ok(items.some((it) => it.kind === "records"), "and it can be restored on NAM Loader");
});

test("an upload sent while the pedal is still writing the last one is lost: uploadSlot sends it again", async () => {
  const sim = new SimPedal({ mode: MODE_STOCK, stock: {} }), link = await sim.open((await sim.names())[0]);
  sim.stock.uploadBusy = 600;                          // longer than uploadSlot's first look at the list
  const { index } = V.buildStore(ITEMS), es = V.parseIndex(index);
  for (const k of [0, 1]) assert.equal(await S.uploadSlot(link, es[k].type, es[k].slot, V.uploadMessage({ ...es[k], data: ITEMS[k].data })), true);
  assert.deepEqual(sim.stock.lostUploads, [79]);
  const snaps = await S.listBank(link, "snaptone");
  assert.ok(snaps[50].used && snaps[79].used && snaps[79].name === "Lead Stack");
  assert.equal(snaps.filter((x) => x.used).length, 2 + sim.stock.banks[0x24].filter((x, i) => x && i !== 50 && i !== 79).length);
});

test("on Valeton's firmware with the read mod: a backup holds the SnapTones and user IRs, and they go back unchanged", async () => {
  const sim = new SimPedal({ mode: MODE_STOCK, stock: { readMod: true } }), link = await sim.open((await sim.names())[0]);
  const items = await V.readStockItems(link);
  const used = (b) => sim.stock.banks[b].filter(Boolean).length;
  assert.equal(items.length, used(0x24) + used(0x20));
  for (const it of items) {
    const want = sim.stock.item(it.type === "snaptone" ? 0x25 : 0x21, it.slot);
    assert.deepEqual(it.data, want.data, V.itemLabel(it));
    assert.equal(it.name, sim.stock.banks[it.type === "snaptone" ? 0x24 : 0x20][it.slot]);
  }
  const b = await makeBackup(link, { mode: "stock firmware" }, "test");
  const part = b.parts.find((x) => x.kind === "valeton-snaptones");
  assert.equal(part.items.length, items.length);
  assert.ok(b.parts.some((x) => x.kind === "valeton-presets"));
  const { backup, problems } = await parseBackup(serialize(b));
  assert.deepEqual(problems, []);
  // onto another pedal on Valeton's firmware: each through its own slot, the same bytes and names arrive
  const other = new SimPedal({ mode: MODE_STOCK, stock: {} }), l2 = await other.open((await other.names())[0]);
  for (const k of [0x24, 0x20]) other.stock.banks[k].fill(null);
  const back = restorable(backup, "stock").items.filter((it) => it.kind === "valeton-snaptone");
  assert.equal(back.length, items.length);
  for (const it of items) assert.equal(await S.uploadSlot(l2, it.type, it.slot, V.uploadMessage(it)), true);
  for (const it of items) assert.deepEqual(other.stock.stored.get(`${it.type === "snaptone" ? 0x25 : 0x21}:${it.slot}`).data, it.data);
});

test("with the read mod: a read that goes unanswered while the pedal is busy is asked again once it answers", async () => {
  const sim = new SimPedal({ mode: MODE_STOCK, stock: { readMod: true } }), link = await sim.open((await sim.names())[0]);
  const used = sim.stock.banks[0x24].map((x, i) => x && i).filter((i) => i !== false && i !== null);
  assert.ok(used.length >= 2);
  sim.stock.readStall = new Set([used[0], used[1]]); sim.stock.stallMs = 1500;   // the first one too: not "no mod"
  const items = await V.readStockItems(link);
  assert.equal(sim.stock.readStall.size, 0);
  for (const i of [used[0], used[1]]) assert.deepEqual(items.find((x) => x.type === "snaptone" && x.slot === i).data, sim.stock.item(0x25, i).data);
});

test("with the read mod: a reply carrying the previous read's data never ends up in the backup", async () => {
  const sim = new SimPedal({ mode: MODE_STOCK, stock: { readMod: true } }), link = await sim.open((await sim.names())[0]);
  await V.readStockItems(link);                        // so the pedal has a previous read
  sim.stock.staleReads = 3;
  const items = await V.readStockItems(link);
  assert.equal(sim.stock.staleReads, 0);
  for (const it of items) assert.deepEqual(it.data, sim.stock.item(it.type === "snaptone" ? 0x25 : 0x21, it.slot).data, V.itemLabel(it));
});

test("a user IR as Valeton's app makes one: 512 samples at 1.0 = 2^23, the name cut to 10; it goes up and reads back", async () => {
  const samples = Float64Array.from({ length: 2000 }, (_, i) => (i === 3 ? 0.97 : i < 600 ? Math.sin(i / 7) * Math.exp(-i / 90) * 0.5 : 0));
  samples[10] = 1.5; samples[11] = -1.5;                       // clipped, as a fixed-point sample must be
  const it = V.makeValetonIr(samples, "V30 UR 4FB 4x12 i5 1.00in", 4), dv = new DataView(it.data.buffer);
  assert.equal(it.data.length, 0x800);
  assert.equal(dv.getInt32(3 * 4, true), Math.round(0.97 * 2 ** 23));
  assert.equal(dv.getInt32(10 * 4, true), 2 ** 23 - 1); assert.equal(dv.getInt32(11 * 4, true), -(2 ** 23));
  assert.equal(it.name, "V30 UR 4FB"); assert.equal(it.modelId, 0x0A100004);
  assert.ok(V.dataLooksRight("ir", it.data));
  const short = V.makeValetonIr([0.5, 0.25], "x", 0);            // shorter than 512: the rest silent
  assert.equal(new DataView(short.data.buffer).getInt32(4, true), 2 ** 21); assert.equal(short.data.subarray(8).every((v) => v === 0), true);
  const sim = new SimPedal({ mode: MODE_STOCK, stock: { readMod: true } }), link = await sim.open((await sim.names())[0]);
  sim.stock.banks[0x20].fill(null);
  assert.equal(await S.uploadSlot(link, "ir", 4, V.uploadMessage(it)), true);
  const back = (await V.readStockItems(link)).find((x) => x.type === "ir" && x.slot === 4);
  assert.deepEqual(back.data, it.data); assert.equal(back.name, "V30 UR 4FB");
});

test("on Valeton's firmware without the mod: the backup goes without them and says why", async () => {
  const sim = new SimPedal({ mode: MODE_STOCK, stock: {} }), link = await sim.open((await sim.names())[0]);
  assert.equal(await V.readStockItems(link), null);
  const b = await makeBackup(link, { mode: "stock firmware" }, "test");
  assert.equal(b.parts.some((x) => x.kind === "valeton-snaptones"), false);
  assert.equal(b.snaptones, "needs the mod");
});

test("Valeton's global settings: in the backup, put back with 11 11 / 11 15 and read back; the language only named", async () => {
  const sim = new SimPedal({ mode: MODE_STOCK, stock: {} }), link = await sim.open((await sim.names())[0]);
  sim.stock.globals.set(0x0301, 3).set(0x0303, 1).set(0x0401, -4).set(0x0402, 20).set(0x0405, 6).set(0x0201, 1);
  sim.stock.fs[0] = 2;
  const b = await makeBackup(link, { mode: "stock firmware" }, "test");
  const part = b.parts.find((x) => x.kind === "valeton-settings");
  assert.deepEqual(part.values, { "0x0301": 3, "0x0303": 1, "0x0401": -4, "0x0402": 20, "0x0405": 6, "0x0203": 100, "0x0407.0": 2 });
  assert.equal(part.language, 1);
  const { backup, problems } = await parseBackup(serialize(b));
  assert.deepEqual(problems, []);
  const it = restorable(backup, "stock").items.find((x) => x.kind === "valeton-settings");
  assert.ok(it && !it.bad);
  // onto a pedal with the factory settings: everything but the language arrives
  const other = new SimPedal({ mode: MODE_STOCK, stock: {} }), l2 = await other.open((await other.names())[0]);
  const r = await S.writeSettings(l2, it.part);
  assert.equal(r.changed, 6);
  assert.equal(r.language, "Chinese");
  assert.deepEqual((await S.readSettings(l2)).values, part.values);
  assert.equal(other.stock.globals.get(0x0201), 0);
  assert.equal((await S.writeSettings(l2, it.part)).changed, 0, "nothing written when it's already so");
  // a hand-edited value out of range: the part is damaged, and writeSettings refuses it
  const bad = JSON.parse(new TextDecoder().decode(serialize(b)));
  bad.parts.find((x) => x.kind === "valeton-settings").values["0x0301"] = 99;
  const p2 = await parseBackup(new TextEncoder().encode(JSON.stringify(bad)));
  assert.deepEqual(p2.problems, ["Valeton settings: damaged"]);
  await assert.rejects(S.writeSettings(l2, { values: { ...part.values, "0x0301": 99 }, language: 0 }), /aren't ones Launchpad can write/);
});

test("restore check: the same item in another sector counts as the same; an overwritten one is found", () => {
  const it = (type, slot, fill, sector = 9, name = "Amp") => {
    const entry = new Uint8Array(0x48); entry.set([0x5A, slot, sector]); entry.set(new TextEncoder().encode(name), 8);
    return { type, slot, entry, data: new Uint8Array(type === "ir" ? 0x800 : 0xA88).fill(fill) };
  };
  assert.ok(V.sameItem(it("ir", 1, 3, 12), it("ir", 1, 3, 15)));            // moved to another sector: the same
  assert.ok(!V.sameItem(it("ir", 1, 3), it("ir", 1, 4)));                   // other data
  assert.ok(!V.sameItem(it("ir", 1, 3), it("ir", 1, 3, 9, "Cab")));         // other name
  assert.ok(!V.sameItem(it("ir", 1, 3), it("snaptone", 1, 3)));
  assert.ok(!V.sameItem(it("ir", 1, 3), undefined));
  // the pedal on 2026-12-10: SnapTone 51 not loaded, but overwritten by IR 2's data while the IRs went back
  const before = [it("snaptone", 50, 7), it("snaptone", 51, 8)], loaded = [it("ir", 0, 1), it("ir", 1, 2)];
  assert.equal(V.damagedItem(before, loaded, [...before, ...loaded]), null);
  const after = [{ ...before[0], data: new Uint8Array(0xA88).fill(2) }, before[1], ...loaded];
  assert.equal(V.damagedItem(before, loaded, after).slot, 50);
  assert.equal(V.damagedItem(before, loaded, [...before, loaded[0]]).slot, 1);   // a loaded one missing
  assert.equal(V.damagedItem(null, loaded, loaded), null);                       // without the mod: what was loaded only
});
