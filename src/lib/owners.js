// Firmware ids (four letters) that own settings and files on the pedal, and what to call them.
import { fourcc, idName } from "./gp5store.js";
export const OWNERS = { AMPB: "NAM Loader", DRMC: "Dreamcatcher", TUNR: "Strobe tuner", MODP: "Granular delay (old)" };

/* OpenGP5 1.x: a firmware built with params.h keeps its settings under record ids from its manifest id (the platform's
 * gp5_params.c: FNV-1a of the id, the low byte the record: 0xFF the current sound, 0.. its presets), and the platform
 * marks the storage's owner with record "GP5O" (its id as text). Read as four letters, those came out as noise. */
export const CLAIM_ID = 0x4F355047;                    // "GP5O"
export const FW_TITLES = { tremolo: "Tremolo", tape: "Tape", convolver: "Convolver", passthrough: "Passthrough",
  dreamcatcher: "Dreamcatcher", nam: "NAM Loader", tuner: "Strobe tuner" };
export const FILE_FIRMWARE = {};                       // a file owner id (four letters) that belongs to an OpenGP5 1.x firmware: its id
const fnvBase = (s) => { let h = 2166136261; for (const c of new TextEncoder().encode(s)) { h ^= c; h = Math.imul(h, 16777619) >>> 0; } return (h & 0xFFFFFF00) >>> 0; };
/** a settings record's firmware id (one of names), or null */
export function paramOwner(id, names) { for (const n of names) if (n && ((id & 0xFFFFFF00) >>> 0) === fnvBase(n)) return n; return null; }
export const fwTitle = (name) => FW_TITLES[name] || name;
export const ownerTitle = (id) => OWNERS[typeof id === "string" ? id : idName(id)] || `Firmware “${typeof id === "string" ? id : idName(id)}”`;
export { fourcc, idName };
