// NAM Loader 1.5's presets: the platform's (OpenGP5 1.0 presets, 7E 17 in lib/params.js), 8 of them, each the capture,
// its IR and its tone. What a preset holds is read from its record in the pedal's settings store (platform/nds32/
// gp5_params.c: id = FNV-1a of the firmware's id with the low byte cleared, | n; the parameters as (key, value) pairs,
// the key a 16-bit hash of the parameter's name).
import { readStore, paramsRead, paramSet } from "./device.js";
import { latest } from "./gp5store.js";
import { readPresets } from "./params.js";

const REC_MAGIC = 0x31565047;                          // "GPV1"
export const NAM_BYPASS = 10;                          // the BYPASS parameter: 0 the guitar, 1 muted (params.h)

function fnv(s) {
  let h = 2166136261;
  for (const c of new TextEncoder().encode(s)) { h ^= c; h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
export const paramKey = (name) => { const h = fnv(name); return (h ^ (h >>> 16)) & 0xFFFF; };
const recordId = (fwId, n) => (((fnv(fwId) & 0xFFFFFF00) | n) >>> 0);

/** a parameter record's values: Map(key -> value), or null */
export function decodeParamRecord(d) {
  if (!d || d.length < 20) return null;
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  if (v.getUint32(0, true) !== REC_MAGIC) return null;
  const n = v.getUint16(18, true), out = new Map();
  for (let i = 0; i < n && 24 + 4 * i <= d.length; i++) out.set(v.getUint16(20 + 4 * i, true), v.getInt16(22 + 4 * i, true));
  return out;
}

/** { count, current, dirty, used, names, contents: [{ slot (-1 built-in), ir (-1 none) } | null] }, or null before 1.5 */
export async function readNamPresets(link) {
  const p = await readPresets(link);
  if (!p) return null;
  const recs = latest(await readStore(link)), kSlot = paramKey("Capture"), kIr = paramKey("IR");
  p.contents = p.names.map((_, n) => {
    const m = p.used[n] ? decodeParamRecord(recs.get(recordId("nam", n))?.data) : null;
    return m ? { slot: (m.get(kSlot) ?? 0) - 1, ir: (m.get(kIr) ?? 0) - 1 } : null;
  });
  const b = await paramsRead(link, NAM_BYPASS, 1).catch(() => null);
  p.bypassMuted = b?.length ? b[0] === 1 : false;
  return p;
}

export const setBypassMuted = (link, muted) => paramSet(link, NAM_BYPASS, muted ? 1 : 0);
