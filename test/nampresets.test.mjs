// NAM Loader 1.5's presets: a preset record decoded as platform/nds32/gp5_params.c writes it, and the keys and record
// ids worked out the same way (values from a C build of key_of / id_base).
import { test } from "node:test";
import assert from "node:assert/strict";
import { paramKey, decodeParamRecord } from "../src/lib/nampresets.js";

test("keys match the platform's key_of()", () => {
  assert.equal(paramKey("Capture"), 29146);
  assert.equal(paramKey("IR"), 25323);
});

test("a preset record: capture, IR and tone", () => {
  const pairs = [["Gate", 10], ["Bass", 14], ["IR", 3], ["Capture", 0], ["Input", -2]];
  const d = new Uint8Array(20 + 4 * pairs.length), v = new DataView(d.buffer);
  v.setUint32(0, 0x31565047, true);                    // "GPV1"
  d.set(new TextEncoder().encode("Crunch"), 5);         // the name
  v.setUint16(18, pairs.length, true);
  pairs.forEach(([n, x], i) => { v.setUint16(20 + 4 * i, paramKey(n), true); v.setInt16(22 + 4 * i, x, true); });
  const m = decodeParamRecord(d);
  assert.equal(m.get(paramKey("IR")), 3);
  assert.equal(m.get(paramKey("Capture")), 0);
  assert.equal(m.get(paramKey("Input")), -2);
  assert.equal(decodeParamRecord(d.subarray(0, 10)), null);
  v.setUint32(0, 0, true);
  assert.equal(decodeParamRecord(d), null);
});

// NAM Loader 1.6: the sound is a preset; Launchpad changes the one playing live and any other in its record
test("1.6: presets read, changed live and in their records, on when given a capture", async () => {
  const { SimPedal, fastTiming } = await import("../src/lib/sim.js");
  const { locate } = await import("../src/lib/device.js");
  const { readNamPresets, setNamPreset, playNamPreset, encodeParamRecord } = await import("../src/lib/nampresets.js");
  fastTiming();
  const p = new SimPedal({ firmware: "nam", identity: true, platform: "1.1.0", namVersion: "1.6.0" });
  const link = await p.open((await locate(p)).name);
  const L = { slots: 30, irs: 12, irBank: true, play: true, presetsFirst: true };
  let pr = await readNamPresets(link, L);
  assert.equal(pr.count, 8); assert.equal(pr.current, 0);
  assert.deepEqual(pr.contents[3], { slot: -1, ir: -1, on: false, v: [0, 12, 12, 12, 24, 24] });   // blank, off, no record yet
  await setNamPreset(link, pr, 3, { ir: 2, v: [30] });                 // not playing: into its record, and on
  pr = await readNamPresets(link, L);
  assert.equal(pr.used[3], true);
  assert.deepEqual(pr.contents[3], { slot: -1, ir: 2, on: true, v: [30, 12, 12, 12, 24, 24] });
  await setNamPreset(link, pr, 0, { slot: 4, name: "Lead" });         // playing: live (saved by the pedal)
  pr = await readNamPresets(link, L);
  assert.equal(pr.contents[0].slot, 4); assert.equal(pr.contents[0].on, true); assert.equal(pr.names[0], "Lead");
  await setNamPreset(link, pr, 3, { on: false });
  assert.equal((await readNamPresets(link, L)).contents[3].on, false);
  assert.equal(await playNamPreset(link, pr, 6), true);                // a blank one: its record first, then played
  pr = await readNamPresets(link, L);
  assert.equal(pr.current, 6); assert.equal(pr.contents[6].on, false);
  // a record saved by 1.5 has no On: it counts as on
  const old = new Map([[paramKey("Capture"), 2], [paramKey("IR"), 0]]);
  assert.equal(decodeParamRecord(encodeParamRecord("Old", old)).get(paramKey("On")), undefined);
});

test("1.6: the bypass sound's own settings are read and set live; their keys don't collide", async () => {
  const { SimPedal, fastTiming } = await import("../src/lib/sim.js");
  const { locate, paramsRead } = await import("../src/lib/device.js");
  const { readNamPresets, setBypassTone, BYPASS_TONE_DEFAULTS } = await import("../src/lib/nampresets.js");
  fastTiming();
  const p = new SimPedal({ firmware: "nam", identity: true, platform: "1.2.0", namVersion: "1.6.0" });
  const link = await p.open((await locate(p)).name);
  const L = { slots: 30, irs: 12, irBank: true, play: true, presetsFirst: true };
  assert.deepEqual((await readNamPresets(link, L)).bypassTone, BYPASS_TONE_DEFAULTS);
  await setBypassTone(link, 4, 36);                     // output +6 dB
  assert.deepEqual(await paramsRead(link, 12, 6), [0, 12, 12, 12, 36, 24]);
  // the store keeps parameters by a 16-bit hash of their names (params.h): all of NAM Loader's must differ
  const names = ["Cab IR", "IR length", "Gate", "Bass", "Mid", "Treble", "IR", "Capture", "Output", "Input", "Bypass sound", "On",
    "Bypass gate", "Bypass bass", "Bypass mid", "Bypass treble", "Bypass output", "Bypass input"];
  assert.equal(new Set(names.map(paramKey)).size, names.length);
});
