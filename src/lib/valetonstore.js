// Valeton's SnapTones and user IRs: where Valeton's firmware V1.0.6 keeps them, how Launchpad reads them, and the
// messages that put them back (docs: build/valeton-store/NOTES.md, platform docs "Valeton's DSP firmware").
//
// They live in the DSP's own flash, in a store Valeton's DSP firmware keeps at 0x157000 (0x78 sectors of 4 KB):
//   sectors 0..2   the index: a 16-byte header (u16 0x5Axx), then 0x48-byte entries:
//                  [0x5A = in use, 0x00 = replaced][slot code][data sector u16][4 bytes][name 16][kind 16][8 x f32]
//                  slot code < 0x14: user IR n (model 0x0A100000 + n); 0x14.. : SnapTone n - 0x14 (0x0F000000 + n)
//   sector k       an entry's data: a SnapTone's 0xA88 bytes (they start "VTSI"), a user IR's 0x800
// OpenGP5 firmwares never write there, so they survive installing one; Valeton's full update clears them (its models
// section ends at 0x157000; tested 2026-12-07: all user SnapTones gone after flashing V1.0.6). Valeton's firmware
// can't send them back (its read command does nothing), so Launchpad reads them while OpenGP5 1.2 or later runs (its
// DSP answers 0x7F09 "which sectors hold data" and 0x7F08 "these bytes", read only), and puts them back on Valeton's
// firmware with Valeton's own upload commands, 11 25 (SnapTone) and 11 21 (user IR), as Valeton Suite does.
import { cmd } from "./device.js";
import { listBank, request, NoAnswer, StockError } from "./stockpresets.js";

export const STORE = 0x157000, STORE_SECTORS = 0x78, INDEX_SECTORS = 3, SECTOR = 0x1000, ENTRY = 0x48;
export const KINDS = {
  snaptone: { length: 0xA88, upload: 0x25, base: 0x0F000000, slots: 80, title: "SnapTone" },
  ir: { length: 0x800, upload: 0x21, base: 0x0A100000, slots: 20, title: "User IR" },
};
const READ = 88;                       // bytes per 0x7F08 (the control processor passes on 100)

const text = (b) => new TextDecoder("latin1").decode(b).split("\0")[0].replace(/[^\x20-\x7E]/g, "");
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const le32 = (v) => [v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF];

/** The slot an index entry's slot code stands for: { type, slot, modelId } or null. */
export function slotOf(code) {
  if (code < 0x14) return { type: "ir", slot: code, modelId: (KINDS.ir.base + code) >>> 0 };
  const n = code - 0x14;
  return n < KINDS.snaptone.slots ? { type: "snaptone", slot: n, modelId: (KINDS.snaptone.base + n) >>> 0 } : null;
}

/** The index sectors (INDEX_SECTORS x 4 KB, from STORE) -> the entries in use:
 *  [{ type, slot, modelId, name, kind, sector, entry (0x48 bytes) }], by type and slot. */
export function parseIndex(index) {
  // Copy-on-write: a live page's sector says 0x5AFA and its page number (byte 11); a change copies the page to a free
  // sector and marks the old copy 0x5AF8. Only live pages count, a later sector winning (Valeton's start-up scan, DSP
  // 0x6ECE). Old copies can still hold entries whose sectors Valeton has since reused (seen 2026-12-10).
  const live = [];
  for (let s = 0; s < INDEX_SECTORS; s++) {
    const blk = index.subarray(s * SECTOR, (s + 1) * SECTOR);
    if (blk.length === SECTOR && u16(blk, 0) === 0x5AFA && blk[11] < INDEX_SECTORS) live[blk[11]] = blk;
  }
  const best = new Map();
  for (const blk of live) {
    if (!blk) continue;
    for (let o = 0x10; o + ENTRY <= SECTOR; o += ENTRY) {
      const e = blk.subarray(o, o + ENTRY);
      if (e[0] !== 0x5A) continue;
      const at = slotOf(e[1]), sector = u16(e, 2);
      if (!at || sector < INDEX_SECTORS || sector >= STORE_SECTORS) continue;
      const key = `${at.type}:${at.slot}`;
      if (!best.has(key)) best.set(key, { ...at, name: text(e.subarray(8, 24)), kind: text(e.subarray(24, 40)), sector, entry: Uint8Array.from(e) });
    }
  }
  return [...best.values()].sort((a, b) => (a.type === b.type ? a.slot - b.slot : a.type === "snaptone" ? -1 : 1));
}

/** Is this an entry's data as Valeton stores it? (A SnapTone starts "VTSI" and says its own length.) */
export function dataLooksRight(type, data) {
  if (!data || data.length !== KINDS[type].length) return false;
  if (type !== "snaptone") return !data.every((v) => v === 0xFF);
  return text(data.subarray(0, 4)) === "VTSI" && (data[4] | (data[5] << 8) | (data[6] << 16) | (data[7] << 24)) === KINDS.snaptone.length;
}

/** The message that puts one back on Valeton's firmware: 11 25 / 11 21, then [u32 0][model id u32][name 16]
 *  [kind 16][8 x f32] (the index entry's own fields) and the data. */
export function uploadMessage(item) {
  const k = KINDS[item.type], msg = new Uint8Array(2 + ENTRY + k.length);
  msg[0] = 0x11; msg[1] = k.upload;
  msg.set(le32(item.modelId), 2 + 4);
  msg.set(item.entry.subarray(8, ENTRY), 2 + 8);                 // name, kind, parameters as Valeton stored them
  msg.set(item.data, 2 + ENTRY);
  return msg;
}

// A user IR as Valeton's own app makes one (checked 2026-12-10: three IRs it loaded, read back with the mod, against
// their .wav files): mono at 44.1 kHz, the first 512 samples (11.6 ms), each a 32-bit integer with 1.0 = 2^23, the
// level unchanged (a fitted gain of 1.0000 and 0.9999); the name cut to 10 characters, kind "User IR", parameters 0.
export const IR_RATE = 44100, IR_TAPS = KINDS.ir.length / 4, IR_NAME = 10;

/** A user IR for slot `slot` (0..19) from mono samples at IR_RATE: an item for uploadMessage(). */
// Valeton's firmware V1.0.6 loses track of a storage spot when something is loaded into a slot that was deleted
// before: deleting leaves the old entry with its sector, and the next upload into that slot frees that sector again,
// even when another SnapTone or IR has been put there since. The next upload then overwrites that one (DSP 0x6CA8
// deletes, 0x6FEC writes; seen on the pedal 2026-12-10). A restart counts the sectors again from the live entries.
// The "snaptone-read" mod fixes it (mods.js, read_store.c). Restore still skips what's already there and reads
// everything back afterwards; without the mod the user restarts the pedal after loading.

/** Same SnapTone / IR: the same data, name, kind and parameters (the sector it sits in doesn't matter). */
export function sameItem(a, b) {
  const eq = (x, y) => x.length === y.length && x.every((v, k) => v === y[k]);
  return !!a && !!b && a.type === b.type && a.slot === b.slot && eq(a.data, b.data) && eq(a.entry.subarray(8), b.entry.subarray(8));
}
/** After loading: the first item that isn't as it should be, or null. before: what the pedal had, loaded: what was
 *  sent (both [{ type, slot, entry, data }]), after: what it has now. */
export function damagedItem(before, loaded, after) {
  const key = (x) => `${x.type}:${x.slot}`, want = new Map((before || []).map((x) => [key(x), x]));
  for (const x of loaded) want.set(key(x), x);
  const now = new Map((after || []).map((x) => [key(x), x]));
  for (const [k, x] of want) if (!sameItem(x, now.get(k))) return x;
  return null;
}

export function makeValetonIr(samples, name, slot) {
  const data = new Uint8Array(KINDS.ir.length), dv = new DataView(data.buffer);
  for (let i = 0; i < IR_TAPS; i++) {
    const v = i < samples.length ? Math.max(-1, Math.min(1 - 2 ** -23, samples[i])) : 0;
    dv.setInt32(4 * i, Math.round(v * 2 ** 23), true);
  }
  const clean = String(name).replace(/[^\x20-\x7E]/g, "").slice(0, IR_NAME), entry = new Uint8Array(ENTRY);
  entry.set([0x5A, slot]);
  entry.set(new TextEncoder().encode(clean), 8);
  entry.set(new TextEncoder().encode("User IR"), 24);
  return { type: "ir", slot, modelId: (KINDS.ir.base + slot) >>> 0, name: clean, kind: "User IR", entry, data };
}

// ------------------------------------------------------------------ reading (a pedal running OpenGP5 1.2 or later)

/** One payload to the DSP through the platform's bridge (7E 03 stage, 7E 04 send): its reply, or null. */
async function dsp(link, payload) {
  let pl = await cmd(link, [0x7E, 0x03, 0, 0, ...payload]);
  if (!pl || pl.length < 3 || pl[2] !== 1) return null;
  pl = await cmd(link, [0x7E, 0x04, payload.length, 0, 30], 2000);
  if (!pl || pl.length < 4 || pl[2] !== 1) return null;
  return pl.subarray(4, 4 + pl[3]);
}
const req = (c, a, n) => [c & 0xFF, c >> 8, 12, 0, ...le32(a), ...le32(n)];

/** Bytes of the DSP's flash; null if the DSP doesn't answer (a platform before 1.2). */
export async function dspFlashRead(link, addr, length, progress = () => {}) {
  const out = new Uint8Array(length);
  for (let o = 0; o < length; o += READ) {
    const n = Math.min(READ, length - o);
    let r = null;
    for (let tries = 0; tries < 3 && !r; tries++) {
      r = await dsp(link, req(0x7F08, addr + o, n));
      if (r && r.length !== 4 + n) { if (o === 0) return null; r = null; }
    }
    if (!r) { if (o === 0) return null; throw new Error("The pedal stopped answering while reading Valeton's SnapTones."); }
    out.set(r.subarray(4), o);
    progress(o + n, length);
  }
  return out;
}

/** Valeton's SnapTones and user IRs on the pedal: [{ type, slot, modelId, name, kind, entry, data }], [] if there are
 *  none, or null if the firmware can't read them (OpenGP5 before 1.2). progress(fraction) */
export async function readValetonItems(link, progress = () => {}) {
  const map = await dsp(link, req(0x7F09, STORE, INDEX_SECTORS));
  if (!map || map.length !== 4 + INDEX_SECTORS) return null;
  if (![...map.subarray(4)].some(Boolean)) return [];
  const index = await dspFlashRead(link, STORE, INDEX_SECTORS * SECTOR, (d, t) => progress(0.4 * d / t));
  if (!index) return null;
  const entries = parseIndex(index), out = [];
  for (let k = 0; k < entries.length; k++) {
    const e = entries[k];
    const data = await dspFlashRead(link, STORE + e.sector * SECTOR, KINDS[e.type].length,
      (d, t) => progress(0.4 + 0.6 * (k + d / t) / entries.length));
    if (dataLooksRight(e.type, data)) out.push({ ...e, data });
  }
  progress(1);
  return out;
}

// ------------------------------------------------------------------ reading on Valeton's firmware (the mod)

// With the "snaptone-read" mod (mods.js) Valeton's own read works: 12 25 <slot u32> -> [12 25][0x48-byte header from
// the control side's list][0xA88 data bytes]. Asking 0x80 + n gives user IR n: its 0x800 bytes, then its own index
// entry (the header is slot 0's then), then 0xFF. Without the mod the pedal doesn't answer.
export const IR_ASK = 0x80, READ_REPLY = 2 + ENTRY + KINDS.snaptone.length;

// After a read went unanswered: true once the pedal answers (its list of SnapTones) again, within about 40 s.
async function answersAgain(link, wait = 40000) {
  for (const end = Date.now() + wait; Date.now() < end;) {
    try { await request(link, [0x12, 0x24], 1500); return true; } catch (e) { if (!(e instanceof NoAnswer)) throw e; }
  }
  return false;
}

/** Valeton's SnapTones and user IRs from a pedal running Valeton's V1.0.6 with the mod: [{ type, slot, modelId, name,
 *  kind, entry, data }] ([] when there are none), or null if the pedal doesn't answer (the mod isn't installed).
 *  Throws if one arrives damaged. progress(fraction) */
export async function readStockItems(link, progress = () => {}) {
  const want = [];
  for (const type of ["snaptone", "ir"]) for (const s of await listBank(link, type)) if (s.used) want.push({ type, s });
  const out = [];
  for (const [k, { type, s }] of want.entries()) {
    const ask = [0x12, 0x25, ...le32(type === "ir" ? IR_ASK + s.i : s.i)];
    const once = async () => {
      try { return await request(link, ask, 6000); }
      catch (e) {
        if (!(e instanceof NoAnswer)) throw e;
        // Seen twice on the pedal with the mod installed: reads went unanswered for a while, though the pedal still
        // answered everything else; later the same reads worked, every byte as backed up (2026-12-09 right after a
        // restore, from the fourth SnapTone on; 2026-12-10 from the first, after many reads, a preset change and a
        // restart, no other app connected; it cleared once a SnapTone preset was played). Cause not found. So wait
        // until the pedal answers again and ask once more. Without the mod the pedal never answers: nothing to back up.
        if (!(await answersAgain(link))) throw new StockError("The pedal stopped answering during the backup. Restart it and try again.");
        try { return await request(link, ask, 6000); }
        catch (e2) {
          if (!(e2 instanceof NoAnswer)) throw e2;
          if (k === 0) return null;
          throw new StockError(`${KINDS[type].title} ${s.i + 1} didn't come. Restart the pedal and try again.`);
        }
      }
    };
    // Each one twice, until two reads in a row agree: with a second program asking the pedal for SnapTones at the
    // same time, a reply can carry the previous read's data, which looks like a good SnapTone (2026-12-10: 43 of 165;
    // 0 of 165 alone). A stale reply never matches the read after it.
    const looksRight = (x) => x.length === READ_REPLY && dataLooksRight(type, x.slice(2 + ENTRY, 2 + ENTRY + KINDS[type].length));
    let r = await once();
    if (r === null) return null;
    for (let tries = 0; ; tries++) {
      const again = await once();
      if (again === null) return null;
      const same = again.length === r.length && again.every((v, i) => v === r[i]);
      if (same && looksRight(again)) break;
      if (tries === 3) throw new StockError(same ? `${KINDS[type].title} ${s.i + 1} arrived damaged.`
        : `${KINDS[type].title} ${s.i + 1} came back different each time. Close other apps that use the pedal and try again.`);
      r = again;
    }
    if (r.length !== READ_REPLY) throw new StockError(`${KINDS[type].title} ${s.i + 1} arrived incomplete.`);
    const len = KINDS[type].length, data = r.slice(2 + ENTRY, 2 + ENTRY + len);
    // the entry in the store's index layout, as a backup keeps it. A user IR's comes from the store. For a SnapTone the
    // control side's header holds the name and kind, but leftover memory after each one's end and made-up numbers in
    // the 8 parameters (seen on the pedal 2026-12-09); the store keeps zeros there, so the entry is built that way
    let entry;
    if (type === "snaptone") {
      const h = r.subarray(2, 2 + ENTRY), field = (o) => { const f = h.slice(o, o + 16), z = f.indexOf(0); if (z >= 0) f.fill(0, z); return f; };
      entry = new Uint8Array(ENTRY);
      entry.set([0x5A, s.i + 0x14]); entry.set(field(8), 8); entry.set(field(24), 24);
    } else entry = r.slice(2 + ENTRY + len, 2 + ENTRY + len + ENTRY);
    if (type === "ir" && (entry[0] !== 0x5A || entry[1] !== s.i)) throw new StockError(`User IR ${s.i + 1} came back without its name and settings.`);
    if (!dataLooksRight(type, data)) throw new StockError(`${KINDS[type].title} ${s.i + 1} arrived damaged.`);
    out.push({ type, slot: s.i, modelId: (KINDS[type].base + s.i) >>> 0, name: text(entry.subarray(8, 24)), kind: text(entry.subarray(24, 40)), entry, data });
    progress((k + 1) / want.length);
  }
  progress(1);
  return out;
}

export const itemLabel = (it) => `${KINDS[it.type].title} ${it.slot + 1}: ${it.name || "(no name)"}`;

/** A store as Valeton's firmware lays it out, from [{ type, slot, name, data }] (for the simulator and the tests):
 *  { index: INDEX_SECTORS x 4 KB, sectors: Map(sector -> data) }. Sector 0: page 0 (live, empty); sector 1: page 1
 *  (live, 0x5AFA) with the entries; sector 2: an old copy of page 1 (0x5AF8). */
export function buildStore(items) {
  const index = new Uint8Array(INDEX_SECTORS * SECTOR).fill(0xFF), sectors = new Map();
  for (let s = 0; s < INDEX_SECTORS; s++) index.set([s === 2 ? 0xF8 : 0xFA, 0x5A, 0xFF, 0xFF, 0, 0x10, 0x78, 0, 0, 0x10, 3, s ? 1 : 0, 0x64, 0x48, 0, 0], s * SECTOR);
  items.forEach((it, k) => {
    const code = it.type === "ir" ? it.slot : it.slot + 0x14, o = SECTOR + 0x10 + (code % 56) * ENTRY, sector = INDEX_SECTORS + k;
    const e = new Uint8Array(ENTRY);
    e.set([0x5A, code, sector & 0xFF, sector >> 8]);
    e.set(new TextEncoder().encode(it.name.slice(0, 15)), 8);
    e.set(new TextEncoder().encode(it.type === "ir" ? "User IR" : "Tone Catch"), 24);
    index.set(e, o);
    sectors.set(sector, it.data);
  });
  return { index, sectors };
}

/** A SnapTone's data as Valeton stores it ("VTSI", its length, then the model), filled from `seed`. */
export function fakeSnapTone(seed) {
  const d = new Uint8Array(KINDS.snaptone.length);
  d.set([0x56, 0x54, 0x53, 0x49, ...le32(KINDS.snaptone.length)]);
  for (let i = 16; i < d.length; i++) d[i] = (i * 31 + seed * 7) & 0xFF;
  return d;
}
