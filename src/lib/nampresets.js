// NAM Loader 1.5's presets: the platform's (OpenGP5 1.0 presets, 7E 17 in lib/params.js), 8 of them, each the capture,
// its IR and its tone. What a preset holds is read from its record in the pedal's settings store (platform/nds32/
// gp5_params.c: id = FNV-1a of the firmware's id with the low byte cleared, | n; the parameters as (key, value) pairs,
// the key a 16-bit hash of the parameter's name).
import { readStore, paramsRead, paramSet, storeSave } from "./device.js";
import { latest } from "./gp5store.js";
import { readPresets, loadPreset } from "./params.js";

const REC_MAGIC = 0x31565047;                          // "GPV1"
export const NAM_BYPASS = 10;                          // the BYPASS parameter: 0 the guitar, 1 muted (params.h)

function fnv(s) {
  let h = 2166136261;
  for (const c of new TextEncoder().encode(s)) { h ^= c; h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
export const paramKey = (name) => { const h = fnv(name); return (h ^ (h >>> 16)) & 0xFFFF; };
export const recordId = (fwId, n) => (((fnv(fwId) & 0xFFFFFF00) | n) >>> 0);

/** a parameter record's values: Map(key -> value), or null */
export function decodeParamRecord(d) {
  if (!d || d.length < 20) return null;
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  if (v.getUint32(0, true) !== REC_MAGIC) return null;
  const n = v.getUint16(18, true), out = new Map();
  for (let i = 0; i < n && 24 + 4 * i <= d.length; i++) out.set(v.getUint16(20 + 4 * i, true), v.getInt16(22 + 4 * i, true));
  return out;
}

// NAM Loader 1.6: a preset's parameters, by the names in its params.h (the record's keys), with their defaults; and
// the ids for setting them live (the preset playing). v: the tone knobs' order (namtone.js TONE_KNOBS).
export const PRESET_PARAMS = [["Gate", 2, 0], ["Bass", 3, 12], ["Mid", 4, 12], ["Treble", 5, 12], ["IR", 6, 0], ["Capture", 7, 0],
                       ["Output", 8, 24], ["Input", 9, 24], ["On", 11, 0]];
const TONE_NAMES = ["Gate", "Bass", "Mid", "Treble", "Output", "Input"];
export const NAM_ON = 11;
// NAM Loader 1.6: the bypass sound's own gate, bass, mid, treble, output and input (the tone knobs' order), ids 12..17
export const NAM_BYPASS_TONE = 12;
export const BYPASS_TONE_DEFAULTS = [0, 12, 12, 12, 24, 24];

/** { count, current, dirty, used, names, contents: [{ slot (-1 none; before 1.6 the built-in capture), ir (-1 none),
 *  on, v: [gate, bass, mid, treble, output, input] } | null], bypassMuted }, or null before 1.5. 1.6: every preset has
 *  contents (a blank one, off, when it has no record yet); a record saved before 1.6 has no On: it counts as on. */
export async function readNamPresets(link, { presetsFirst = false } = {}) {
  const p = await readPresets(link);
  if (!p) return null;
  const recs = latest(await readStore(link)), get = (m, name, d) => m.get(paramKey(name)) ?? d;
  p.contents = p.names.map((_, n) => {
    const m = p.used[n] ? decodeParamRecord(recs.get(recordId("nam", n))?.data) : null;
    if (!m && !presetsFirst) return null;
    const r = m || new Map();
    return { slot: get(r, "Capture", 0) - 1, ir: get(r, "IR", 0) - 1, on: m ? get(r, "On", 1) !== 0 : false,
             v: TONE_NAMES.map((k) => get(r, k, PRESET_PARAMS.find((x) => x[0] === k)[2])) };
  });
  const b = await paramsRead(link, NAM_BYPASS, 1).catch(() => null);
  p.bypassMuted = b?.length ? b[0] === 1 : false;
  const t = presetsFirst ? await paramsRead(link, NAM_BYPASS_TONE, 6).catch(() => null) : null;
  p.bypassTone = t?.length === 6 ? t : null;               // (a NAM Loader without them: null)
  return p;
}

export const setBypassMuted = (link, muted) => paramSet(link, NAM_BYPASS, muted ? 1 : 0);
/** the bypass sound's setting i (0 gate .. 5 input, as the tone knobs) to v; the pedal saves it */
export const setBypassTone = (link, i, v) => paramSet(link, NAM_BYPASS_TONE + i, v);

// a preset record (platform/nds32/gp5_params.c): [magic][preset i8][name 13][pair count u16][key u16, value i16]...
export function encodeParamRecord(name, values) {
  const d = new Uint8Array(20 + 4 * values.size), v = new DataView(d.buffer);
  v.setUint32(0, REC_MAGIC, true);
  d.set(new TextEncoder().encode(String(name || "").replace(/[^\x20-\x7E]/g, "?").slice(0, 12)), 5);
  v.setUint16(18, values.size, true);
  let i = 0;
  for (const [k, x] of values) { v.setUint16(20 + 4 * i, k, true); v.setInt16(22 + 4 * i, x, true); i++; }
  return d;
}

/** NAM Loader 1.6: change preset n. patch: { slot?: -1 none | 0..29, ir?: -1 | 0..11, on?: bool, v?: [6], name? }.
 *  The preset playing changes live (the pedal saves it 2 s later); any other in its record (the pedal re-reads it).
 *  Choosing a capture or an IR turns a preset on, as on the pedal. */
export async function setNamPreset(link, presets, n, patch) {
  const p = { ...patch };
  if ((p.slot !== undefined && p.slot >= 0) || (p.ir !== undefined && p.ir >= 0)) p.on = p.on ?? true;
  const want = new Map();
  if (p.v) TONE_NAMES.forEach((k, i) => { if (p.v[i] !== undefined) want.set(k, p.v[i]); });
  if (p.slot !== undefined) want.set("Capture", p.slot + 1);
  if (p.ir !== undefined) want.set("IR", p.ir + 1);
  if (p.on !== undefined) want.set("On", p.on ? 1 : 0);
  if (n === presets.current) {
    for (const [k, x] of want) await paramSet(link, PRESET_PARAMS.find((q) => q[0] === k)[1], x);
    if (p.name !== undefined) { const { renamePreset } = await import("./params.js"); await renamePreset(link, n, p.name); }
    return true;
  }
  const img = await readStore(link), id = recordId("nam", n), old = decodeParamRecord(latest(img).get(id)?.data);
  const vals = new Map(PRESET_PARAMS.map(([k, , d]) => [paramKey(k), d]));
  if (old) { for (const [k, x] of old) vals.set(k, x); if (!old.has(paramKey("On"))) vals.set(paramKey("On"), 1); }
  for (const [k, x] of want) vals.set(paramKey(k), x);
  await storeSave(link, id, encodeParamRecord(p.name !== undefined ? p.name : presets.names[n], vals), img);
  return true;
}

/** NAM Loader 1.6: play preset n (a blank one gets its record first, as on the pedal) */
export async function playNamPreset(link, presets, n) {
  if (!presets.used[n]) await setNamPreset(link, presets, n, {});
  return loadPreset(link, n);
}
