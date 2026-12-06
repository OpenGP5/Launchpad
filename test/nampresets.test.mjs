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
