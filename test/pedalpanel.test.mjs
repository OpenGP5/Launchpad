// The pedal panel during a flash: always the update-mode screen, whatever the pedal reported before the flash.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pedalPanel } from "../src/views/pedal.js";
import { MODE_STOCK, MODE_OPEN } from "../src/lib/device.js";

const panel = (state) => pedalPanel({ state: { view: "flash", ...state }, esc: String });
const nam = { kind: "nam", title: "NAM Loader", version: "1.7.0" };

test("during a flash the panel shows update mode, from Valeton's firmware, an OpenGP5 firmware or no pedal", () => {
  for (const pedal of [{ mode: MODE_STOCK, name: "GP-5" }, { mode: MODE_OPEN, name: "GP-5", firmware: nam }, null]) {
    const h = panel({ flashing: true, pedal });
    assert.ok(h.includes("When updating"), "update-mode screen");
    assert.ok(!h.includes("lp-scr-"), "no Valeton preset screen");
    assert.match(h, /<dt>Running<\/dt><dd[^>]*>Update mode</);
  }
});

test("outside a flash the panel shows what the pedal runs", () => {
  const h = panel({ flashing: false, pedal: { mode: MODE_STOCK, name: "GP-5" } });
  assert.ok(h.includes("lp-scr-") && !h.includes("When updating"));
});
