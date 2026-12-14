// Typing a knob's value: the nearest step to what was typed, for every kind of knob text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTyped, numberOf } from "../src/lib/typein.js";
import { ITEMS, valueText } from "../src/lib/dcformat.js";

const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));

test("numbers in knob texts, in base units", () => {
  assert.equal(numberOf("−12 dB"), -12);
  assert.equal(numberOf("+3 dB"), 3);
  assert.equal(numberOf("118MS"), 118);
  assert.equal(numberOf("1.2S"), 1200);
  assert.equal(numberOf("LP 8.9K"), 8900);
  assert.equal(numberOf("Off"), null);
});

test("NAM Loader's gate: dB or Off, nearest step, out of range clamps", () => {
  const t = range(62, (v) => (v === 0 ? "Off" : `−${91 - v} dB`));
  assert.equal(parseTyped("off", t), 0);
  assert.equal(parseTyped("-60", t), 31);
  assert.equal(parseTyped("−60 dB", t), 31);
  assert.equal(parseTyped("-200", t), 1);             // the lowest dB step
  assert.equal(parseTyped("0", t), 61);               // the highest
  assert.equal(parseTyped("loud", t), null);
});

test("EQ in half dB", () => {
  const t = range(25, (v) => { const d = v - 12; return d === 0 ? "0 dB" : `${d > 0 ? "+" : "−"}${Math.abs(d)} dB`; });
  assert.equal(parseTyped("3", t), 15);
  assert.equal(parseTyped("+3dB", t), 15);
  assert.equal(parseTyped("-2.4", t), 10);
});

test("every Dreamcatcher knob takes its own shown value back", () => {
  const v = new Array(64).fill(0);
  for (const it of ITEMS) {
    if (it.choices && it.n === 2) continue;
    const t = range(it.n, (i) => valueText(it.key, it.lo + i, v));
    for (let i = 0; i < it.n; i++) {
      const got = parseTyped(t[i], t);
      assert.equal(t[got], t[i], `${it.key}: "${t[i]}" came back as "${t[got]}"`);
    }
  }
});

test("a setting only the pedal can word: found in few questions", async () => {
  const { findTyped } = await import("../src/lib/typein.js");
  let asked = 0;
  const rate = (i) => { asked++; return Promise.resolve(`${((50 + i) / 100).toFixed(2)} Hz`); };          // Tremolo's Rate
  const at = async (s) => 50 + await findTyped(s, 1451, rate);
  assert.equal(await at("8"), 800); assert.ok(asked < 20, `${asked} questions`);
  assert.equal(await at("2.5 Hz"), 250); assert.equal(await at("0.1"), 50); assert.equal(await at("99"), 1500); assert.equal(await at("5,00"), 500);
  assert.equal(await findTyped("fast", 1451, rate), null);
  const down = (i) => Promise.resolve(i === 0 ? "Off" : `${2000 - i} ms`);                                 // runs down, "Off" first
  assert.equal(await findTyped("off", 1000, down), 0); assert.equal(await findTyped("1.5s", 1000, down), 500);
  assert.equal(await findTyped("1/8", 3, (i) => Promise.resolve(["1/4", "1/8", "1/16"][i])), 1);           // few: all asked
});
