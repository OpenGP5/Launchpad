// Tones for NAM Loader 1.3 and later. Left: one list, every slot, NAM captures or IRs (a toggle swaps them); the list
// scrolls inside its card, which fills the window's height. Right, the same height: adding at the top (into the empty
// slot picked, or the first free one), then the details of the one picked: play it on the pedal (1.3.1), rename,
// replace, remove, its IR, and its gate and EQ (folded at the bottom). Settings of the capture playing go live
// (parameters); of any other, into the firmware's settings record (namfiles.js setToneEntry). Drop a .nam or a .wav
// anywhere on the page to add it. Earlier NAM Loaders keep the older page (tones.js). NAM Loader 1.5 adds a third tab,
// Presets: the 8 presets the foot switch steps through (capture, IR and tone each), and what bypass sounds like.
// NAM Loader 1.6 (layout.presetsFirst): the sound is a preset, so Presets comes first and holds everything: on or off,
// the capture (or none), the IR (or none), the knobs; the NAM and IR tabs are only the files, each row also a place
// to drop a file onto (a full one is replaced).
import { convertNam, NotA2 } from "../lib/gp5nam.js";
import { putToneFile, emptyToneFile, putCabFile, removeCabFile, shrinkCabs, relevelCabs, setToneEntry, toneEntry, playSlot, renameCapture,
         renameCab, NAM_P, IRS } from "../lib/namfiles.js";
import { decodeIr, makeCabFile, CAB_TAPS, CAB_RATE } from "../lib/cabir.js";
import { paramSet, paramsRead } from "../lib/device.js";
import { TONE_KNOBS, TONE_ORDER, toneShown, readLevels } from "./namtone.js";
import { TONE_DEFAULT } from "../lib/namfiles.js";
import { loadPreset, savePreset, renamePreset } from "../lib/params.js";
import { readNamPresets, setBypassMuted, setBypassTone, setNamPreset, playNamPreset } from "../lib/nampresets.js";
import { cmd } from "../lib/device.js";
import { typeIn } from "../lib/typein.js";

const two = (i) => String(i + 1).padStart(2, "0");
const ms = (n) => `${Math.round((n / CAB_RATE) * 1000)} ms`;
const stem = (f) => f.replace(/\.nam$/i, "").replace(/_+/g, " ").replace(/\s+/g, " ").trim().slice(0, 24);
const irStem = (f) => f.replace(/\.(wav|wave)$/i, "").replace(/_+/g, " ").replace(/\s+/g, " ").trim().slice(0, 31);
const db = (v) => `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v).toFixed(1)} dB`;
const PREFS = { calibrate: "nam-calibrate", level: "nam-level" };
function pref(k) { try { return localStorage.getItem(PREFS[k]) !== "off"; } catch { return true; } }
function setPref(k, on) { try { localStorage.setItem(PREFS[k], on ? "on" : "off"); } catch { /* this session only */ } }
const opts = () => ({ calibrate: pref("calibrate"), level: pref("level") });
function levels(c) {                                   // what the two switches did to this capture
  const o = opts(), a = [];
  if (o.calibrate) a.push(c.calibrated ? `input ${db(c.gainDb)}` : "input unchanged (no recording level in the file)");
  if (o.level) a.push(`normalized ${db(c.levelDb)}`);
  return a.join(" · ");
}

// tab: "caps" | "irs" | "pre" (the toggle); preSel: the preset picked; sel / irSel: the slot picked (filled or empty); cap / ir: a file to add;
// mode: null | "rename"; vals: the knobs of the capture shown; live: the pedal's last answer
const B = { tab: null, sel: null, irSel: null, preSel: null, cap: null, capErr: null, ir: null, irErr: null, mode: null, result: null,
            addResult: null, progress: null, converting: false, vals: null, valsFor: null, live: null, timer: null, ctx: null,
            drag: -1, sending: false, queue: new Map(), local: [0, 0, 0, 0, 0, 0], levels: null, saveTimer: null, convOpen: false, eqOpen: false,
            out: new Map(), outRun: false, lastLive: 0, byp: null, bypLocal: [0, 0, 0, 0, 0, 0], bypQ: new Map(), bypSending: false };

const firstFree = (list) => list.findIndex((s) => !s);
function pick(nam) {                                   // keep the picks valid
  const bank = nam.bank, cabs = nam.cabs || [];
  if (B.sel === null || B.sel >= bank.length) {
    const playing = bank.findIndex((s) => s && s.crc === nam.playing);
    B.sel = playing >= 0 ? playing : Math.max(0, bank.findIndex(Boolean));
  }
  if (B.irSel === null || B.irSel >= IRS) B.irSel = Math.max(0, cabs.findIndex(Boolean));
}
const addTarget = (list, sel) => (!list[sel] ? sel : firstFree(list));   // the empty slot picked, else the first free

export function renderBank(ctx) {
  const { state, icon } = ctx, nam = state.nam, bank = nam.bank, cabs = nam.cabs || [];
  pick(nam);
  const used = bank.filter(Boolean).length, irsUsed = cabs.filter(Boolean).length;
  const head = ctx.banner("w-nam", "wave-sine", "Tones", "", {
    chips: [`${used} of ${bank.length} captures`, `${irsUsed} of ${IRS} IRs`, ...(nam.free !== undefined ? [`${nam.free * 4} KB free`] : [])],
  });
  const legacy = nam.legacy?.length ? `<div class="note warn" style="margin-bottom:var(--gap)">${icon("info-circle", 16)}<span>${nam.legacy.length} capture${nam.legacy.length === 1 ? " is" : "s are"} in the old storage. Send ${nam.legacy.length === 1 ? "it" : "them"} again to keep ${nam.legacy.length === 1 ? "it" : "them"}.</span></div>` : "";
  const pf = !!(nam.layout?.presetsFirst && nam.presets);
  if (B.tab === null) B.tab = pf ? "pre" : "caps";
  if (B.tab === "pre" && !nam.presets) B.tab = "caps";
  if (pf) B.levels = true;
  const caps = B.tab === "caps", pre = B.tab === "pre", pr = nam.presets;
  const sw = (id, label, n, max) => `<button type="button" role="tab" aria-selected="${B.tab === id}" aria-controls="tb-list" tabindex="${B.tab === id ? 0 : -1}"
      data-tab="${id}">${label} <span class="tb-count">${n}/${max}</span></button>`;
  return head + legacy + `<div class="tb-grid w-nam" id="tb-panel">
    <section class="card tb-left">
      <div class="tb-toggle" role="tablist" aria-label="Show">${pf ? sw("pre", "Presets", pr.contents.filter((c) => c?.on).length, pr.count) : ""}${sw("caps", "NAM", used, bank.length)}${sw("irs", "IR", irsUsed, IRS)}${pr && !pf ? sw("pre", "Presets", pr.used.filter(Boolean).length, pr.count) : ""}</div>
      ${pre ? (pf ? presetsList16(ctx) : presetsList(ctx)) : caps ? capsList(ctx) : irsList(ctx)}
    </section>
    <div class="tb-right">
      ${pre && pf ? `<section class="card tb-detail" aria-live="polite" style="flex:none">${presetDetail16(ctx)}</section>
      <section class="card" style="flex:none">${footCard(ctx)}</section>`
      : pf ? `<section class="card tb-detail" aria-live="polite" style="flex:none">${caps ? capDetail16(ctx) : irDetail16(ctx)}</section>
      <section class="card tb-addcard">${caps ? addCap(ctx) : addIr(ctx)}</section>`
      : `<section class="card tb-addcard" ${pre ? 'style="flex:none"' : ""}>${pre ? footCard(ctx) : caps ? addCap(ctx) : addIr(ctx)}</section>
      <section class="card tb-detail" aria-live="polite" ${pre ? 'style="flex:1 1 auto"' : ""}>${pre ? presetDetail(ctx) : caps ? (pf ? capDetail16(ctx) : capDetail(ctx)) : pf ? irDetail16(ctx) : irDetail(ctx)}</section>`}
    </div>
    <div class="tb-dropcover" hidden>${icon("upload", 28)}<span>Drop to add</span></div></div>`;
}

// ---------------------------------------------------------------- the list (every slot)

function capsList(ctx) {
  const { state, esc, icon } = ctx, nam = state.nam, bank = nam.bank, cabs = nam.cabs || [];
  const rows = bank.map((s, i) => {
    const sel = B.sel === i, playing = s && s.crc === nam.playing;
    if (!s) return `<div class="item pick tb-empty ${sel ? "sel" : ""}" role="option" aria-selected="${sel}" tabindex="${sel ? 0 : -1}" data-slot="${i}"
        aria-label="Slot ${two(i)}: empty"><span class="n">${two(i)}</span><span class="main"><span class="name empty">empty</span></span></div>`;
    const pf = nam.layout?.presetsFirst && nam.presets;
    const ir = pf ? -1 : nam.irs?.[i] ?? -1, irName = ir >= 0 ? (cabs[ir]?.name || `IR ${two(ir)}`) : "";
    const users = pf ? usersOf(nam, "slot", i) : "";
    const label = `Slot ${two(i)}: ${s.name || "no name"}${ir >= 0 ? `, plays ${irName}` : ""}${users ? `, in ${users}` : ""}${playing ? ", playing" : ""}`;
    return `<div class="item pick tall ${sel ? "sel" : ""}" role="option" aria-selected="${sel}" tabindex="${sel ? 0 : -1}" data-slot="${i}"
        title="${esc(s.name)}" aria-label="${esc(label)}"><span class="n">${two(i)}</span>
      <span class="main"><span class="name">${esc(s.name || "(no name)")}</span>${ir >= 0 ? `<span class="sub tb-ir">${icon("device-speaker", 12)} ${esc(irName)}</span>` : ""}${users ? `<span class="sub">in ${esc(users)}</span>` : ""}</span>
      ${playing ? `<span class="pill world" title="Playing on the pedal">${icon("player-play", 12)} playing</span>` : ""}</div>`;
  }).join("");
  return `<div class="list tb-scroll" id="tb-list" role="listbox" aria-label="NAM captures on the pedal">${rows}</div>`;
}

function irsList(ctx) {
  const { state, esc } = ctx, nam = state.nam, cabs = nam.cabs || [], irs = nam.irs || [];
  const old = cabs.filter((c) => c?.format === 1).length;
  const rows = cabs.map((c, k) => {
    const sel = B.irSel === k;
    if (!c) return `<div class="item pick tb-empty ${sel ? "sel" : ""}" role="option" aria-selected="${sel}" tabindex="${sel ? 0 : -1}" data-ir="${k}"
        aria-label="IR ${two(k)}: empty"><span class="n">${two(k)}</span><span class="main"><span class="name empty">empty</span></span></div>`;
    const pf = nam.layout?.presetsFirst && nam.presets;
    const u = pf ? 0 : irs.filter((x) => x === k).length, users = pf ? usersOf(nam, "ir", k) : "";
    return `<div class="item pick tall ${sel ? "sel" : ""}" role="option" aria-selected="${sel}" tabindex="${sel ? 0 : -1}" data-ir="${k}" title="${esc(c.name || "")}"
      aria-label="${esc(`IR ${two(k)}: ${c.name || "no name"}${u ? `, played by ${u} capture${u === 1 ? "" : "s"}` : ""}${users ? `, in ${users}` : ""}`)}">
      <span class="n">${two(k)}</span><span class="main"><span class="name">${esc(c.name || "(no name)")}</span>
      ${u ? `<span class="sub">${u} capture${u === 1 ? "" : "s"}</span>` : ""}${users ? `<span class="sub">in ${esc(users)}</span>` : ""}</span>
      ${c.format === 1 ? '<span class="pill" title="The older format, twice the size">old</span>' : ""}</div>`;
  }).join("");
  return `${old ? `<div class="note warn tb-oldnote"><span style="flex:1">${old} IR${old === 1 ? " uses" : "s use"} the older format, twice the size.</span>
      <button class="btn small" data-act="shrink" ${state.busy ? "disabled" : ""}>Shrink</button></div>` : ""}
    <div class="list tb-scroll" id="tb-list" role="listbox" aria-label="IRs on the pedal">${rows}</div>
    ${cabs.some(Boolean) ? `<div class="row tb-relevel"><span class="faint" style="flex:1;font-size:12.5px">IRs sent with Launchpad 0.3 or earlier play about 9 dB quieter.</span>
      <button class="btn small ghost" data-act="relevel" ${state.busy ? "disabled" : ""}>Match IR loudness</button></div>` : ""}`;
}

// the presets (NAM Loader 1.5): what each holds, from its record
function presetWhat(nam, c) {
  if (!c) return { cap: "", ir: "" };
  const s = c.slot < 0 ? { name: "built-in capture" } : nam.bank[c.slot];
  return { cap: s ? s.name || `slot ${two(c.slot)}` : `slot ${two(c.slot)} (empty now)`,
           ir: c.ir < 0 ? "no IR" : nam.cabs?.[c.ir]?.name || `IR ${two(c.ir)}` };
}
function presetsList(ctx) {
  const { state, esc, icon } = ctx, nam = state.nam, pr = nam.presets;
  if (B.preSel === null || B.preSel >= pr.count) B.preSel = pr.current >= 0 ? pr.current : 0;
  const rows = pr.used.map((u, n) => {
    const sel = B.preSel === n, cur = n === pr.current;
    if (!u) return `<div class="item pick tb-empty ${sel ? "sel" : ""}" role="option" aria-selected="${sel}" tabindex="${sel ? 0 : -1}" data-pre="${n}"
        aria-label="Preset ${n + 1}: empty"><span class="n">P${n + 1}</span><span class="main"><span class="name empty">empty</span></span></div>`;
    const w = presetWhat(nam, pr.contents?.[n]), name = pr.names[n] || w.cap || `P${n + 1}`;
    return `<div class="item pick tall ${sel ? "sel" : ""}" role="option" aria-selected="${sel}" tabindex="${sel ? 0 : -1}" data-pre="${n}"
        aria-label="${esc(`Preset ${n + 1}: ${name}, ${w.cap}, ${w.ir}${cur ? ", loaded" : ""}`)}"><span class="n">P${n + 1}</span>
      <span class="main"><span class="name">${esc(name)}${cur && pr.dirty ? " *" : ""}</span><span class="sub tb-ir">${icon("wave-sine", 12)} ${esc(w.cap)} · ${esc(w.ir)}</span></span>
      ${cur ? `<span class="pill world" title="Loaded on the pedal">${icon("player-play", 12)} loaded</span>` : ""}</div>`;
  }).join("");
  return `<div class="list tb-scroll" id="tb-list" role="listbox" aria-label="Presets on the pedal">${rows}</div>
    <p class="faint" style="font-size:12.5px;margin:10px 2px 0">A tap of the foot switch loads the next preset; empty ones are skipped.</p>`;
}
function footCard(ctx) {
  const { state, icon } = ctx, m = !!state.nam.presets.bypassMuted, busy = !!state.busy;
  const opt = (v, label) => `<button type="button" role="radio" aria-checked="${m === v}" tabindex="${m === v ? 0 : -1}" data-bypass="${v ? 1 : 0}" ${busy ? "disabled" : ""}>${label}</button>`;
  return `<div class="card-head" style="margin-bottom:12px"><h2>${icon("volume-off", 18)} Bypass</h2></div>
    <div class="stack" style="gap:12px">
      <div class="row between" style="flex-wrap:nowrap;gap:12px"><b style="font-weight:600">While bypassed</b>
        <div class="seg" role="radiogroup" aria-label="While bypassed" style="--fc:var(--nam-strong);flex-wrap:nowrap">${opt(false, "Guitar")}${opt(true, "Muted")}</div></div>
      ${pfOn(ctx) ? `<p class="muted" style="font-size:13px;margin:0">On the pedal, turn PARA while the tuner shows: right for the guitar (THRU), left for MUTE.</p>` : ""}
      ${!m && state.nam.presets.bypassTone ? `<div style="--fc:var(--nam-strong)">${knobRow(B.byp || (B.byp = state.nam.presets.bypassTone.slice()), TONE_ORDER, "bk", "Bypass ")}</div>` : ""}</div>`;
}
function presetDetail(ctx) {
  const { state, icon } = ctx, nam = state.nam, pr = nam.presets, n = B.preSel, busy = !!state.busy;
  const save = `<button class="btn small${pr.used[n] ? "" : " primary"}" data-act="psave" ${busy ? "disabled" : ""}>${icon("device-floppy", 15)} Save the pedal's sound here</button>`;
  if (!pr.used[n]) return `<div class="tb-head"><span class="tb-slot">P${n + 1}</span><p class="muted" style="margin:3px 0 0">Empty. Set up a sound on the pedal (capture, IR, gate and EQ), then save it here.</p></div>
    <div class="row tb-actions">${save}</div>${result(ctx, B.result)}`;
  const w = presetWhat(nam, pr.contents?.[n]), cur = n === pr.current;
  return `${titleRow(ctx, `P${n + 1}`, pr.names[n], "prename", 12)}
    <p class="faint tb-meta">${ctx.esc(w.cap)} · ${ctx.esc(w.ir)}, with its own gate, EQ and levels</p>
    <div class="row tb-actions">
      ${cur && !pr.dirty ? `<span class="pill world btn-size">${icon("player-play", 15)} Loaded</span>`
                         : `<button class="btn small soft" data-act="pload" ${busy ? "disabled" : ""}>${icon("player-play", 15)} ${cur ? "Load again" : "Load on the pedal"}</button>`}
      ${save}
      <button class="btn small" data-act="rename" ${busy || B.mode ? "disabled" : ""}>${icon("pencil", 15)} Rename</button></div>
    ${cur && pr.dirty ? `<p class="faint" style="font-size:12.5px;margin:0">Changed on the pedal since it was loaded: save to keep the changes.</p>` : ""}
    ${result(ctx, B.result)}`;
}

// NAM Loader 1.6: every preset, on or off, and what it holds
const usersOf = (nam, key, i) => nam.presets.contents.map((c, n) => (c && c[key] === i ? `P${n + 1}` : null)).filter(Boolean).join(", ");
function presetWhat16(nam, c) {
  const s = c.slot >= 0 ? nam.bank[c.slot] : null, k = c.ir >= 0 ? nam.cabs?.[c.ir] : null;
  return { cap: c.slot < 0 ? "no capture" : s ? s.name || `slot ${two(c.slot)}` : `slot ${two(c.slot)} (empty now)`,
           ir: c.ir < 0 ? "no IR" : k ? k.name || `IR ${two(c.ir)}` : `IR ${two(c.ir)} (empty now)`,
           blank: c.slot < 0 && c.ir < 0 };
}
function presetsList16(ctx) {
  const { state, esc, icon } = ctx, nam = state.nam, pr = nam.presets;
  if (B.preSel === null || B.preSel >= pr.count) B.preSel = pr.current >= 0 ? pr.current : 0;
  const rows = pr.contents.map((c, n) => {
    const sel = B.preSel === n, cur = n === pr.current, w = presetWhat16(nam, c), name = pr.names[n] || `Preset ${n + 1}`;   // (the pedal's default name too)
    const sub = `${w.cap} · ${w.ir}`;
    return `<div class="item pick tall ${sel ? "sel" : ""} ${c.on ? "" : "tb-off"}" role="option" aria-selected="${sel}" tabindex="${sel ? 0 : -1}" data-pre="${n}"
        aria-label="${esc(`Preset ${n + 1}${pr.names[n] ? `: ${name}` : ""}, ${w.cap}, ${w.ir}, ${c.on ? "on" : "off"}${cur ? ", playing" : ""}`)}"><span class="n">P${n + 1}</span>
      <span class="main"><span class="name">${esc(name)}</span>${w.blank ? "" : `<span class="sub tb-ir">${esc(sub)}</span>`}</span>
      ${c.on ? "" : `<span class="pill" title="Disabled: the foot switch skips it">off</span>`}
      ${cur ? `<span class="pill world" title="Playing on the pedal">${icon("player-play", 12)} playing</span>` : ""}</div>`;
  }).join("");
  return `<div class="list tb-scroll" id="tb-list" role="listbox" aria-label="Presets on the pedal">${rows}</div>`;
}
function presetDetail16(ctx) {
  const { state, esc, icon } = ctx, nam = state.nam, pr = nam.presets, n = B.preSel, busy = !!state.busy, c = pr.contents[n];
  const cur = n === pr.current, w = presetWhat16(nam, c), cabs = nam.cabs || [];
  const lock = busy && !B.outRun;                       // its own changes queue up: no need to wait for them
  const capOpts = [`<option value="-1" ${c.slot < 0 ? "selected" : ""}>None</option>`,
    ...nam.bank.map((s, i) => (s || i === c.slot ? `<option value="${i}" ${i === c.slot ? "selected" : ""}>${two(i)}  ${esc(s ? s.name || "(no name)" : "empty now")}</option>` : ""))].join("");
  const irOpts = [`<option value="-1" ${c.ir < 0 ? "selected" : ""}>None</option>`,
    ...cabs.map((k, i) => (k || i === c.ir ? `<option value="${i}" ${i === c.ir ? "selected" : ""}>${two(i)}  ${esc(k ? k.name || "(no name)" : "empty now")}</option>` : ""))].join("");
  return `${titleRow(ctx, `P${n + 1}`, pr.names[n] || (B.mode === "rename" ? "" : `Preset ${n + 1}`), "prename", 12)}
    <div class="row tb-actions">
      ${cur ? `<span class="pill world btn-size">${icon("player-play", 15)} Playing</span>`
            : `<button class="btn small soft" data-act="pplay" ${busy ? "disabled" : ""}>${icon("player-play", 15)} Play on the pedal</button>`}
      <button class="btn small" data-act="rename" ${busy || B.mode ? "disabled" : ""}>${icon("pencil", 15)} Rename</button></div>
    ${result(ctx, B.result)}
    <label class="row between" style="flex-wrap:nowrap;gap:12px" title="The foot switch skips disabled presets"><b style="font-weight:600">Enable preset</b>
      <input type="checkbox" class="switch" role="switch" data-pon ${c.on ? "checked" : ""} ${lock ? "disabled" : ""}></label>
    <label class="tb-irrow"><span>${icon("wave-sine", 16)} Capture</span><select id="tb-pcap" ${lock ? "disabled" : ""}>${capOpts}</select></label>
    <label class="tb-irrow"><span>${icon("device-speaker", 16)} IR</span><select id="tb-pir" ${lock ? "disabled" : ""}>${irOpts}</select></label>
    ${knobs(ctx)}`;
}
function capDetail16(ctx) {
  const { state, icon } = ctx, nam = state.nam, pr = nam.presets, i = B.sel, s = nam.bank[i], busy = !!state.busy;
  if (!s) return `<div class="tb-head"><span class="tb-slot">${two(i)}</span><p class="muted" style="margin:3px 0 0">Empty</p></div>`;
  const cur = pr.current, inCur = cur >= 0 && pr.contents[cur].slot === i;
  const who = pr.contents.map((c, n) => (c.slot === i ? n : -1)).filter((n) => n >= 0);
  return `${titleRow(ctx, two(i), s.name, "rename", 24)}
    <div class="row tb-actions">
      ${inCur ? `<span class="pill world btn-size">${icon("player-play", 15)} In P${cur + 1}, playing</span>`
              : `<button class="btn small soft" data-act="usecap" ${busy ? "disabled" : ""}>${icon("player-play", 15)} Use in P${cur + 1}</button>`}
      <button class="btn small" data-act="rename" ${busy || B.mode ? "disabled" : ""}>${icon("pencil", 15)} Rename</button>
      <button class="btn small" data-act="replace" ${busy ? "disabled" : ""}>${icon("replace", 15)} Replace</button>
      <button class="btn small ghost danger" data-act="remove" ${busy ? "disabled" : ""}>${icon("trash", 15)} Remove</button></div>
    ${result(ctx, B.result)}
    <div class="tb-irrow"><span>${icon("list", 16)} In presets</span>
      ${who.length ? `<div class="row" style="gap:6px">${who.map((n) => `<button class="btn small" data-gopre="${n}">P${n + 1}</button>`).join("")}</div>` : `<span class="muted">none</span>`}</div>`;
}
function irDetail16(ctx) {
  const { state, icon } = ctx, nam = state.nam, pr = nam.presets, k = B.irSel, c = (nam.cabs || [])[k], busy = !!state.busy;
  if (!c) return `<div class="tb-head"><span class="tb-slot">${two(k)}</span><p class="muted" style="margin:3px 0 0">Empty</p></div>`;
  const cur = pr.current, inCur = cur >= 0 && pr.contents[cur].ir === k;
  const who = pr.contents.map((x, n) => (x.ir === k ? n : -1)).filter((n) => n >= 0);
  return `${titleRow(ctx, two(k), c.name, "irrename", 31)}
    <p class="faint tb-meta">${ms(c.taps)}${c.format === 1 ? " · older format" : ""}</p>
    <div class="row tb-actions">
      ${inCur ? `<span class="pill world btn-size">${icon("player-play", 15)} In P${cur + 1}, playing</span>`
              : `<button class="btn small soft" data-act="useir" ${busy ? "disabled" : ""}>${icon("player-play", 15)} Use in P${cur + 1}</button>`}
      <button class="btn small" data-act="rename" ${busy || B.mode ? "disabled" : ""}>${icon("pencil", 15)} Rename</button>
      <button class="btn small" data-act="replace" ${busy ? "disabled" : ""}>${icon("replace", 15)} Replace</button>
      <button class="btn small ghost danger" data-act="irremove" ${busy ? "disabled" : ""}>${icon("trash", 15)} Remove</button></div>
    ${result(ctx, B.result)}
    <div class="tb-irrow"><span>${icon("list", 16)} In presets</span>
      ${who.length ? `<div class="row" style="gap:6px">${who.map((n) => `<button class="btn small" data-gopre="${n}">P${n + 1}</button>`).join("")}</div>` : `<span class="muted">none</span>`}</div>`;
}

// ---------------------------------------------------------------- adding (top right)

function dropZone(ctx, id, file, what, label) {
  const { esc, icon } = ctx;
  return `<div class="drop" id="${id}">${icon("file-music", 26)}<div style="flex:1;min-width:0">${file
      ? `<b class="tb-file">${esc(file)}</b><span style="color:var(--good);font-size:13px">${what}</span>`
      : label}</div><button class="btn small" data-pickfile="${id}">${file ? "Another" : "Choose file"}</button></div>`;
}
function result(ctx, r) {
  const { esc, icon } = ctx;
  return r ? `<div class="note ${r.ok ? "good" : "bad"}">${icon(r.ok ? "circle-check" : "alert-triangle", 16)}<span>${esc(r.text)}</span></div>` : "";
}

function addCap(ctx) {
  const { state, esc, icon } = ctx, bank = state.nam.bank, to = addTarget(bank, B.sel), c = B.cap;
  if (to < 0) return `<h2>Add a capture</h2><p class="muted" style="margin:8px 0 0">All ${bank.length} slots are full. Remove one to make room.</p>`;
  const conv = [pref("calibrate") ? "calibrated" : null, pref("level") ? "normalized" : null].filter(Boolean).join(", ") || "as recorded";
  return `<div class="card-head" style="margin-bottom:12px"><h2>${icon("upload", 18)} Add a capture</h2><span class="faint mono">slot ${two(to)}</span></div>
    <div class="stack" style="gap:12px">
    ${dropZone(ctx, "namdrop", B.converting ? null : c?.file, c ? `Ready${levels(c) ? ` · ${esc(levels(c))}` : ""}` : "",
               B.converting ? "Converting…" : "Drop a .nam file here or onto a slot")}
    ${B.capErr ? `<div class="note bad">${icon("alert-triangle", 16)}<span>${esc(B.capErr)}</span></div>` : ""}
    ${c ? `<label class="field">Name on the pedal<input type="text" id="capname" maxlength="24" value="${esc(c.name)}" spellcheck="false"></label>` : ""}
    <details class="tb-fold" data-fold="conv" ${B.convOpen ? "open" : ""}><summary>Conversion <span class="faint">${conv}</span></summary>
      <div class="stack" style="gap:10px;margin-top:10px">
        <label class="row between" style="flex-wrap:nowrap;gap:12px"><span style="min-width:0"><b style="font-weight:600">Calibrate</b><span class="faint" style="display:block;font-size:12.5px">Matches the pedal's input to the level the capture was recorded at, so it reacts to your playing like the original gear. Only for files that include their recording level.</span></span>
          <input type="checkbox" class="switch" role="switch" data-pref="calibrate" ${pref("calibrate") ? "checked" : ""}></label>
        <label class="row between" style="flex-wrap:nowrap;gap:12px"><span style="min-width:0"><b style="font-weight:600">Normalize</b><span class="faint" style="display:block;font-size:12.5px">Sets every capture to the same volume. Off: each one is as loud as the gear it captured.</span></span>
          <input type="checkbox" class="switch" role="switch" data-pref="level" ${pref("level") ? "checked" : ""}></label></div></details>
    <div class="row" style="justify-content:flex-end"><button class="btn primary" data-act="sendcap" data-to="${to}" ${c && !state.busy ? "" : "disabled"}>${icon("upload", 16)} Send to slot ${two(to)}</button></div>
    ${B.progress !== null ? `<progress max="1" value="${B.progress}"></progress>` : ""}
    ${result(ctx, B.addResult)}</div>`;
}

function addIr(ctx) {
  const { state, esc, icon } = ctx, cabs = state.nam.cabs || [], to = addTarget(cabs, B.irSel);
  if (to < 0) return `<h2>Add an IR</h2><p class="muted" style="margin:8px 0 0">All ${IRS} IR slots are full. Remove one to make room.</p>`;
  return `<div class="card-head" style="margin-bottom:12px"><h2>${icon("upload", 18)} Add an IR</h2><span class="faint mono">IR ${two(to)}</span></div>
    <div class="stack" style="gap:12px">
    ${dropZone(ctx, "irdrop", B.ir?.file, B.ir ? `Ready · ${ms(Math.min(CAB_TAPS, B.ir.samples.length))} used` : "", "Drop a .wav IR here or onto a slot")}
    ${B.irErr ? `<div class="note bad">${icon("alert-triangle", 16)}<span>${esc(B.irErr)}</span></div>` : ""}
    ${B.ir ? `<label class="field">Name<input type="text" id="irname" maxlength="31" value="${esc(B.ir.name)}" spellcheck="false"></label>` : ""}
    <div class="row" style="justify-content:flex-end"><button class="btn primary" data-act="sendir" data-to="${to}" ${B.ir && !state.busy ? "" : "disabled"}>${icon("upload", 16)} Send to IR ${two(to)}</button></div>
    ${result(ctx, B.addResult)}</div>`;
}

// ---------------------------------------------------------------- details (below)

function knobs(ctx) { return knobRow(B.vals || TONE_DEFAULT, toneShown(B.levels), "tk", ""); }
// a row of tone knobs: vals in TONE_KNOBS' order; attr: data-tk (the preset's) or data-bk (the bypass sound's)
function knobRow(v, shown, attr, label) {
  const R = 21, C = 2 * Math.PI * R, arc = (f) => `${(C * 0.75 * f).toFixed(2)} ${C.toFixed(2)}`;
  return `<div class="dck-row tb-knobs" style="grid-template-columns:repeat(${shown.length === 6 ? 3 : 4},minmax(0,1fr))">${shown.map((i) => {
    const k = TONE_KNOBS[i], f = v[i] / k.max;
    return `<div class="dck" data-${attr}="${i}"><div class="dck-knob" role="slider" tabindex="0" aria-label="${label}${k.name}" aria-valuemin="0"
        aria-valuemax="${k.max}" aria-valuenow="${v[i]}" aria-valuetext="${k.spoken(v[i])}" title="Drag or scroll to turn. Double-click to reset."><svg viewBox="0 0 56 56" aria-hidden="true">
        <circle class="dck-track" cx="28" cy="28" r="${R}" stroke-dasharray="${arc(1)}" transform="rotate(135 28 28)"/>
        <circle class="dck-val" cx="28" cy="28" r="${R}" stroke-dasharray="${arc(f)}" transform="rotate(135 28 28)"/>
        <circle class="dck-cap" cx="28" cy="28" r="14"/>
        <line class="dck-ptr" x1="28" y1="28" x2="28" y2="17" transform="rotate(${(-135 + 270 * f).toFixed(1)} 28 28)"/></svg></div>
      <span class="dck-value" data-v>${k.text(v[i])}</span><span class="dck-name">${k.name}</span></div>`;
  }).join("")}</div>`;
}

function titleRow(ctx, badge, name, form, max) {
  const { esc, state } = ctx;
  const title = B.mode === "rename"
    ? `<form class="row tb-rename" data-form="${form}" style="flex-wrap:nowrap"><input type="text" id="tb-newname" maxlength="${max}" value="${esc(name)}" spellcheck="false" aria-label="New name"
        ><button class="btn small primary" type="submit" ${state.busy ? "disabled" : ""}>Save</button><button class="btn small ghost" type="button" data-act="cancel">Cancel</button></form>`
    : `<h2 class="tb-title" title="${esc(name)}">${esc(name || "(no name)")}</h2>`;
  return `<div class="tb-head"><span class="tb-slot">${badge}</span><div style="min-width:0;flex:1">${title}</div></div>`;
}

function capDetail(ctx) {
  const { state, esc, icon } = ctx, nam = state.nam, bank = nam.bank, cabs = nam.cabs || [], i = B.sel, s = bank[i];
  if (!s) return `<div class="tb-head"><span class="tb-slot">${two(i)}</span><p class="muted" style="margin:3px 0 0">Empty slot.</p></div>`;
  const playing = s.crc === nam.playing, busy = !!state.busy, ir = nam.irs?.[i] ?? -1;
  const opts = [`<option value="-1" ${ir < 0 ? "selected" : ""}>None</option>`, ...cabs.map((c, k) => c
    ? `<option value="${k}" ${k === ir ? "selected" : ""}>${two(k)}  ${esc(c.name || "(no name)")}</option>` : "")].join("");
  return `${titleRow(ctx, two(i), s.name, "rename", 24)}
    <div class="row tb-actions">
      ${playing ? `<span class="pill world btn-size">${icon("player-play", 15)} Playing</span>`
                : nam.layout?.play ? `<button class="btn small soft" data-act="play" ${busy ? "disabled" : ""}>${icon("player-play", 15)} Play on the pedal</button>` : ""}
      <button class="btn small" data-act="rename" ${busy || B.mode ? "disabled" : ""}>${icon("pencil", 15)} Rename</button>
      <button class="btn small" data-act="replace" ${busy ? "disabled" : ""}>${icon("replace", 15)} Replace</button>
      <button class="btn small ghost danger" data-act="remove" ${busy ? "disabled" : ""}>${icon("trash", 15)} Remove</button></div>
    ${result(ctx, B.result)}
    <label class="tb-irrow"><span>${icon("device-speaker", 16)} IR</span>
      <select id="tb-irpick" ${busy || !cabs.some(Boolean) ? "disabled" : ""}>${cabs.some(Boolean) ? opts : `<option>No IRs on the pedal</option>`}</select></label>
    <details class="tb-fold tb-eq" data-fold="eq" ${B.eqOpen ? "open" : ""}><summary>${icon("adjustments-horizontal", 16)} ${B.levels ? "Levels, gate and EQ" : "Gate and EQ"} <span class="faint">${eqSummary()}</span></summary>
      ${knobs(ctx)}</details>`;
}
function eqSummary() {
  const v = B.vals || TONE_DEFAULT, shown = toneShown(B.levels).filter((i) => v[i] !== TONE_KNOBS[i].def);
  return shown.length ? shown.map((i) => `${TONE_KNOBS[i].name.toLowerCase()} ${TONE_KNOBS[i].text(v[i])}`).join(", ") : "off";
}

function irDetail(ctx) {
  const { state, esc, icon } = ctx, nam = state.nam, cabs = nam.cabs || [], busy = !!state.busy, k = B.irSel, c = cabs[k];
  if (!c) return `<div class="tb-head"><span class="tb-slot">${two(k)}</span><p class="muted" style="margin:3px 0 0">Empty slot.</p></div>`;
  const who = nam.bank.map((s, i) => (s && nam.irs?.[i] === k ? i : -1)).filter((i) => i >= 0);
  return `${titleRow(ctx, two(k), c.name, "irrename", 31)}
    <p class="faint tb-meta">${ms(c.taps)}${c.format === 1 ? " · older format" : ""}</p>
    <div class="row tb-actions">
      <button class="btn small" data-act="rename" ${busy || B.mode ? "disabled" : ""}>${icon("pencil", 15)} Rename</button>
      <button class="btn small" data-act="replace" ${busy ? "disabled" : ""}>${icon("replace", 15)} Replace</button>
      <button class="btn small ghost danger" data-act="irremove" ${busy ? "disabled" : ""}>${icon("trash", 15)} Remove</button></div>
    ${result(ctx, B.result)}
    <div class="tb-irrow"><span>${icon("wave-sine", 16)} Played by</span>
      ${who.length ? `<div class="row" style="gap:6px">${who.map((i) => `<button class="btn small" data-gocap="${i}">${two(i)} ${esc(nam.bank[i].name)}</button>`).join("")}</div>`
                   : `<span class="muted">no captures</span>`}</div>`;
}

// ---------------------------------------------------------------- behaviour

async function takeCap(ctx, name, text, keepName) {
  B.cap = null; B.capErr = null; B.addResult = null; B.converting = true; ctx.render();
  await new Promise((r) => setTimeout(r, 30));
  try {
    const shown = keepName ?? stem(name), { blob, gainDb, levelDb, calibrated } = convertNam(text, shown, opts());
    B.cap = { file: name, text, name: shown, bytes: blob.length, gainDb, levelDb, calibrated };
  } catch (e) { B.capErr = e instanceof NotA2 ? e.message : `Couldn't convert it: ${e.message}`; }
  B.converting = false; ctx.render();
}
async function takeIr(ctx, name, bytes) {
  B.ir = null; B.irErr = null; B.addResult = null; ctx.render();
  try { const { samples, seconds } = await decodeIr(bytes); makeCabFile(samples, "check"); B.ir = { file: name, name: irStem(name), samples, seconds }; }
  catch (e) { B.irErr = e.message; }
  ctx.render();
}
async function dropFile(ctx, f) {                     // a file dropped anywhere: a capture or an IR, by its kind
  if (/\.nam$/i.test(f.name)) { B.tab = "caps"; B.mode = null; return takeCap(ctx, f.name, await f.text()); }
  if (/\.(wav|wave)$/i.test(f.name)) { B.tab = "irs"; B.mode = null; return takeIr(ctx, f.name, new Uint8Array(await f.arrayBuffer())); }
  ctx.toast("Drop a .nam capture or a .wav impulse response");
}

// the knobs: the capture playing changes live; another one's settings go into the record after a pause
function shownCapture(ctx) {
  const nam = ctx.state.nam, i = typeof B.sel === "number" ? B.sel : -1, s = i >= 0 ? nam.bank[i] : null;
  return s ? { i, s, playing: s.crc === nam.playing } : null;
}
const pfOn = (ctx) => !!(ctx.state.nam?.layout?.presetsFirst && ctx.state.nam?.presets);
function loadVals(ctx) {
  if (pfOn(ctx)) {                                    // 1.6: the knobs are the preset picked's
    const pr = ctx.state.nam.presets, n = B.preSel ?? (pr.current >= 0 ? pr.current : 0), key = `p${n}`;
    if (B.valsFor === key && B.vals) return;
    B.valsFor = key;
    B.vals = (n === pr.current && B.live ? B.live.v : pr.contents[n].v).slice();
    return;
  }
  const c = shownCapture(ctx);
  if (!c) { B.vals = null; B.valsFor = null; return; }
  const key = `${c.i}:${c.s.crc}`;
  if (B.valsFor === key && B.vals) return;
  B.valsFor = key;
  B.vals = c.playing && B.live ? B.live.v.slice() : toneEntry(ctx.state.nam.entries, c.i, c.s.crc).v;
}
function refreshKnobs(root) {
  const R = 21, C = 2 * Math.PI * R, arc = (f) => `${(C * 0.75 * f).toFixed(2)} ${C.toFixed(2)}`;
  root.querySelectorAll("[data-tk], [data-bk]").forEach((box) => {
    const bk = box.dataset.bk !== undefined, vals = bk ? B.byp : B.vals;
    if (!vals) return;
    const i = +(bk ? box.dataset.bk : box.dataset.tk), k = TONE_KNOBS[i], v = vals[i], f = v / k.max, knob = box.querySelector(".dck-knob");
    box.querySelector(".dck-val").setAttribute("stroke-dasharray", arc(f));
    box.querySelector(".dck-ptr").setAttribute("transform", `rotate(${(-135 + 270 * f).toFixed(1)} 28 28)`);
    box.querySelector("[data-v]").textContent = k.text(v);
    knob.setAttribute("aria-valuenow", v); knob.setAttribute("aria-valuetext", k.spoken(v));
  });
  const sum = root.querySelector('[data-fold="eq"] summary .faint'); if (sum) sum.textContent = eqSummary();
}
async function flushLive(ctx) {
  B.sending = true;
  try {
    while (B.queue.size) {
      const [i, v] = B.queue.entries().next().value;
      B.queue.delete(i);
      await ctx.linkQuiet((link) => paramSet(link, TONE_KNOBS[i].id, v));
    }
  } catch (e) { B.result = { ok: false, text: `Couldn't reach the pedal: ${e.message}` }; ctx.render(); }
  finally { B.sending = false; }
}
function setKnobTone(ctx, root, i, x) {
  if (pfOn(ctx)) return setKnob16(ctx, root, i, x);
  const c = shownCapture(ctx), k = TONE_KNOBS[i];
  if (!c || !B.vals) return;
  x = Math.max(0, Math.min(k.max, Math.round(x)));
  if (x === B.vals[i]) return;
  B.vals[i] = x; B.local[i] = Date.now();
  refreshKnobs(root);
  if (c.playing) { B.queue.set(i, x); if (!B.sending) flushLive(ctx); return; }
  clearTimeout(B.saveTimer);
  const v = B.vals.slice(), at = c.i, crc = c.s.crc;
  B.saveTimer = setTimeout(async () => {                // a pause after the last turn: one write to the record
    try { const entries = await ctx.linkQuiet((link) => setToneEntry(link, at, crc, { v })); ctx.state.nam.entries = entries; }
    catch (e) { B.result = { ok: false, text: `Couldn't save it on the pedal: ${e.message}` }; ctx.render(); }
  }, 600);
}
// NAM Loader 1.6: a change to a preset shows at once and goes to the pedal in the background, in order; changes made
// while one is on its way are merged into the next send. The pedal saves the preset playing 2 s after its last change:
// a write to another preset's record waits for that, so the two never write the store at once.
function send16(ctx, n, patch) {
  const pr = ctx.state.nam.presets, c = pr.contents[n];
  if ((patch.slot ?? -1) >= 0 || (patch.ir ?? -1) >= 0) patch = { on: true, ...patch };
  if (patch.slot !== undefined) c.slot = patch.slot;
  if (patch.ir !== undefined) c.ir = patch.ir;
  if (patch.on !== undefined) c.on = patch.on;
  if (patch.v) c.v = patch.v.slice();
  B.out.set(n, { ...(B.out.get(n) || {}), ...patch });
  if (n === pr.current) B.lastLive = Date.now();
  B.result = null;
  if (!B.outRun) runOut(ctx); else ctx.render();
}
async function runOut(ctx) {
  B.outRun = true;
  const nam = ctx.state.nam;
  try {
    while (B.out.size) {
      const [n] = B.out.keys(), pr = nam.presets;
      if (n !== pr.current) {
        const wait = 2600 - (Date.now() - B.lastLive);
        if (wait > 0) { ctx.state.waiting = `Saving P${n + 1}`; ctx.render(); await new Promise((r) => setTimeout(r, wait)); }
      }
      const patch = B.out.get(n); B.out.delete(n);
      await ctx.withLink(`Saving P${n + 1} on the pedal`, (l) => setNamPreset(l, pr, n, patch));
      pr.used[n] = true;
    }
  } catch (e) {
    B.out.clear(); B.result = { ok: false, text: `Not saved on the pedal: ${e.message}` };
    const p = await ctx.linkQuiet((l) => readNamPresets(l, nam.layout)).catch(() => null);   // show what the pedal has
    if (p) nam.presets = p;
  } finally { B.outRun = false; ctx.state.waiting = null; ctx.render(); }
}
function setKnob16(ctx, root, i, x) {
  const pr = ctx.state.nam.presets, n = B.preSel, k = TONE_KNOBS[i];
  if (!B.vals || n === null) return;
  x = Math.max(0, Math.min(k.max, Math.round(x)));
  if (x === B.vals[i]) return;
  B.vals[i] = x; B.local[i] = Date.now(); pr.contents[n].v[i] = x;
  refreshKnobs(root);
  if (n === pr.current) { B.queue.set(i, x); if (!B.sending) flushLive(ctx); return; }
  clearTimeout(B.saveTimer);
  const v = B.vals.slice();
  B.saveTimer = setTimeout(() => send16(ctx, n, { v }), 600);   // a pause after the last turn: one write to its record
}
// NAM Loader 1.6: the bypass sound's knobs, live (the pedal saves them)
function setBypKnob(ctx, root, i, x) {
  if (!B.byp) return;
  const k = TONE_KNOBS[i];
  x = Math.max(0, Math.min(k.max, Math.round(x)));
  if (x === B.byp[i]) return;
  B.byp[i] = x; B.bypLocal[i] = Date.now();
  refreshKnobs(root);
  B.bypQ.set(i, x);
  if (!B.bypSending) flushByp(ctx);
}
async function flushByp(ctx) {
  B.bypSending = true;
  try {
    while (B.bypQ.size) {
      const [i, v] = B.bypQ.entries().next().value;
      B.bypQ.delete(i);
      await ctx.linkQuiet((link) => setBypassTone(link, i, v));
    }
  } catch (e) { B.result = { ok: false, text: `Couldn't reach the pedal: ${e.message}` }; ctx.render(); }
  finally { B.bypSending = false; }
}
function wireKnob(ctx, root, box) {
  const bk = box.dataset.bk !== undefined, i = +(bk ? box.dataset.bk : box.dataset.tk), k = TONE_KNOBS[i], knob = box.querySelector(".dck-knob");
  const V = () => (bk ? B.byp : B.vals), setKnob = (c, r, j, x) => (bk ? setBypKnob(c, r, j, x) : setKnobTone(c, r, j, x));
  let y0 = 0, x0 = 0, pid = null;
  knob.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !V()) return;
    e.preventDefault(); knob.focus();
    try { knob.setPointerCapture(e.pointerId); } catch { /* without capture */ }
    pid = e.pointerId; B.drag = i; y0 = e.clientY; x0 = V()[i]; knob.classList.add("turning");
  });
  knob.addEventListener("pointermove", (e) => { if (B.drag === i && e.pointerId === pid) setKnob(ctx, root, i, x0 + ((y0 - e.clientY) * (e.shiftKey ? 0.25 : 1) / 200) * k.max); });
  const up = (e) => { if (e.pointerId !== pid) return; try { knob.releasePointerCapture(e.pointerId); } catch { /* */ } pid = null; B.drag = -1; knob.classList.remove("turning"); };
  knob.addEventListener("pointerup", up); knob.addEventListener("pointercancel", up);
  knob.addEventListener("wheel", (e) => { if (!V()) return; e.preventDefault(); setKnob(ctx, root, i, V()[i] + (e.deltaY < 0 ? 1 : -1)); }, { passive: false });
  knob.addEventListener("keydown", (e) => {
    if (!V()) return;
    const x = V()[i], to = { ArrowUp: x + 1, ArrowRight: x + 1, ArrowDown: x - 1, ArrowLeft: x - 1, PageUp: x + 6, PageDown: x - 6, Home: 0, End: k.max }[e.key];
    if (to === undefined) return;
    e.preventDefault(); setKnob(ctx, root, i, to);
  });
  knob.addEventListener("dblclick", () => setKnob(ctx, root, i, k.def));
  typeIn(box, { label: (bk ? "Bypass " : "") + k.name, texts: () => Array.from({ length: k.max + 1 }, (_, x) => k.text(x)),
    current: () => V()?.[i] ?? 0, set: (x) => setKnob(ctx, root, i, x), enabled: () => !!V() });
}

// what the pedal plays, and its gate / EQ / IR, every 1.5 s while this page shows (changes made on the pedal show up)
async function poll16(ctx) {
  const nam = ctx.state.nam, pr = nam.presets, now = Date.now();
  const got = await ctx.linkQuiet(async (link) => ({ head: await cmd(link, [0x7E, 0x17, 0], 400), a: await paramsRead(link, 2, 16) })).catch(() => null);
  if (!got?.head || got.head.length < 14 || !got.a || got.a.length < 10) return;
  const cur = got.head[4] === 0xFF ? -1 : got.head[4], used = got.head[6];
  if (cur !== pr.current || used !== pr.used.reduce((m, u, n) => (u ? m | (1 << n) : m), 0)) {   // another preset (the foot switch)
    const p = await ctx.linkQuiet((link) => readNamPresets(link, nam.layout)).catch(() => null);
    if (p) { nam.presets = p; B.valsFor = null; B.live = null; ctx.render(); }
    return;
  }
  if (got.a.length >= 16 && B.byp) {                    // the bypass sound's (ids 12..17), unless turned here just now
    let moved = false;
    got.a.slice(10, 16).forEach((v, i) => { if (now - B.bypLocal[i] >= 1500 && B.byp[i] !== v) { B.byp[i] = v; moved = true; } });
    if (moved) { const r = document.querySelector("#tb-panel"); if (r) refreshKnobs(r); }
  }
  if (cur < 0) return;
  const a = got.a, c = pr.contents[cur];
  B.live = { v: [a[0], a[1], a[2], a[3], a[6], a[7]], ir: a[4] - 1, slot: a[5] - 1, on: a[9] !== 0 };
  let again = c.slot !== B.live.slot || c.ir !== B.live.ir || c.on !== B.live.on;
  c.slot = B.live.slot; c.ir = B.live.ir; c.on = B.live.on;
  B.live.v.forEach((v, i) => { if (now - B.local[i] >= 1500) c.v[i] = v; });
  const crc = c.slot >= 0 ? nam.bank[c.slot]?.crc || 0 : 0;
  if (crc !== nam.playing) { nam.playing = crc; again = true; }
  if (B.preSel === cur && B.vals && B.valsFor === `p${cur}`) B.live.v.forEach((v, i) => { if (now - B.local[i] >= 1500) B.vals[i] = v; });
  const root = document.querySelector("#tb-panel");
  if (again && B.mode === null) ctx.render(); else if (root) refreshKnobs(root);
}
async function poll() {
  const ctx = B.ctx;
  if (!ctx || ctx.state.busy || B.sending || B.queue.size || B.bypSending || B.bypQ.size || B.drag >= 0 || !ctx.state.nam?.layout?.irBank) return;
  if (pfOn(ctx)) return poll16(ctx);
  const got = await ctx.linkQuiet(async (link) => {
    const a = await paramsRead(link, NAM_P.GATE, 6);
    if (!a || a.length < 5 || B.levels === false) return a;
    const lv = await readLevels(link);
    return a.length === 6 && lv ? [...a, ...lv] : a;
  }).catch(() => null);
  if (!got || got.length < 5) return;
  if (B.levels === null && got.length >= 6) { B.levels = got.length === 8; B.valsFor = null; }
  const nam = ctx.state.nam, now = Date.now();
  const slot = got.length >= 6 ? got[5] - 1 : null;
  B.live = { v: [...got.slice(0, 4), got[6] ?? 24, got[7] ?? 24], ir: got[4] - 1, slot };
  let again = false;
  if (slot !== null) {
    const crc = slot >= 0 ? nam.bank[slot]?.crc : null;
    if (crc && crc !== nam.playing) { nam.playing = crc; again = true; }
  }
  const c = shownCapture(ctx);
  if (c?.playing) {
    if (nam.irs && nam.irs[c.i] !== B.live.ir) { nam.irs[c.i] = B.live.ir; again = true; }
    if (B.vals && B.valsFor === `${c.i}:${c.s.crc}`) B.live.v.forEach((v, i) => { if (now - B.local[i] >= 1500) B.vals[i] = v; });
    else { B.valsFor = null; again = true; }
  }
  const root = document.querySelector("#tb-panel");
  if (again) ctx.render(); else if (root) refreshKnobs(root);
}

// Replace: pick a file, then confirm; it goes into the same slot (a new capture starts with its own settings)
async function replaceCap(ctx) {
  const i = B.sel, old = ctx.state.nam.bank[i];
  const f = await ctx.openFile("Choose the new capture", [{ name: "NAM capture", extensions: ["nam"] }]);
  if (!f) return;
  let c;
  try { c = convertNam(new TextDecoder().decode(f.bytes), stem(f.name), opts()); }
  catch (e) { B.result = { ok: false, text: e instanceof NotA2 ? e.message : `Couldn't convert it: ${e.message}` }; ctx.render(); return; }
  const pf = pfOn(ctx);
  if (!(await ctx.confirm(`Replace “${old.name}” with “${c.name}”?`, pf ? `Presets with slot ${two(i)} play the new one.` : "Its IR, gate and EQ go back to none, off and flat.", "Replace"))) return;
  try {
    const ok = await ctx.withLink("Replacing a capture", async (link) => { const r = await putToneFile(link, i, c.blob, () => {}, { wait: !pf }); await ctx.loadNam(link); return r; });
    B.valsFor = null; B.result = ok ? null : { ok: false, text: "Written, but the pedal hasn't confirmed it's playing." };
    ctx.toast(`Slot ${two(i)} is now “${c.name}”`);
  } catch (e) { B.result = { ok: false, text: e.message }; }
  ctx.render();
}
async function replaceIr(ctx) {
  const k = B.irSel, old = ctx.state.nam.cabs[k];
  const f = await ctx.openFile("Choose the new impulse response", [{ name: "Impulse response", extensions: ["wav", "wave"] }]);
  if (!f) return;
  let file, name = irStem(f.name);
  try { file = makeCabFile((await decodeIr(f.bytes)).samples, name); }
  catch (e) { B.result = { ok: false, text: e.message }; ctx.render(); return; }
  if (!(await ctx.confirm(`Replace “${old.name}” with “${name}”?`, pfOn(ctx) ? "Presets that use it play the new one." : "Captures that play it will play the new one.", "Replace"))) return;
  try { await ctx.withLink("Replacing an IR", async (link) => { await putCabFile(link, k, file); await ctx.loadNam(link); }); B.result = null; ctx.toast(`IR ${two(k)} is now “${name}”`); }
  catch (e) { B.result = { ok: false, text: e.message }; }
  ctx.render();
}

// a file dropped onto slot i of the captures (isCap) or the IRs: converted and sent there; a full slot is replaced
async function dropOnSlot(ctx, isCap, i, f) {
  const nam = ctx.state.nam, pf = pfOn(ctx);
  if (isCap !== /\.nam$/i.test(f.name) || (!isCap && !/\.(wav|wave)$/i.test(f.name))) { ctx.toast(isCap ? "Drop a .nam capture onto a capture slot" : "Drop a .wav impulse response onto an IR slot"); return; }
  B.tab = isCap ? "caps" : "irs"; B.mode = null; B.result = null;
  if (isCap) B.sel = i; else B.irSel = i;
  ctx.render();
  try {
    if (isCap) {
      const c = convertNam(await f.text(), stem(f.name), opts()), old = nam.bank[i];
      if (old && !(await ctx.confirm(`Replace “${old.name}” with “${c.name}”?`, pf ? `Presets with slot ${two(i)} play the new one.` : "Its IR, gate and EQ go back to none, off and flat.", "Replace"))) return;
      B.progress = 0; ctx.render();
      await ctx.withLink("Sending a capture", async (link) => {
        await putToneFile(link, i, c.blob, (x) => { B.progress = x; const p = document.querySelector("#tb-panel progress"); if (p) p.value = x; }, { wait: !pf });
        await ctx.loadNam(link);
      });
      B.valsFor = null; ctx.toast(`Slot ${two(i)} is now “${c.name}”`);
    } else {
      const name = irStem(f.name), file = makeCabFile((await decodeIr(new Uint8Array(await f.arrayBuffer()))).samples, name), old = (nam.cabs || [])[i];
      if (old && !(await ctx.confirm(`Replace “${old.name}” with “${name}”?`, pf ? "Presets that use it play the new one." : "Captures that play it will play the new one.", "Replace"))) return;
      await ctx.withLink("Sending an IR", async (link) => { await putCabFile(link, i, file); await ctx.loadNam(link); });
      ctx.toast(`IR ${two(i)} is now “${name}”`);
    }
  } catch (e) { B.result = { ok: false, text: e instanceof NotA2 ? e.message : e.message }; }
  B.progress = null; ctx.render();
}

// The two columns fill the window's height (the list scrolls inside); again when the window is resized
function fit(root) {
  const g = root.querySelector("#tb-panel");
  if (!g) return;
  const main = g.closest("main") || document.scrollingElement, mr = main.getBoundingClientRect(), pad = parseFloat(getComputedStyle(main).paddingBottom) || 0;
  const h = Math.max(420, Math.floor(mr.bottom - pad - (g.getBoundingClientRect().top + main.scrollTop - mr.top) - mr.top));
  g.style.height = `${h}px`;
  if (!fit.on) { fit.on = true; window.addEventListener("resize", () => { const r = document.querySelector("#tb-panel"); if (r) fit(r.parentElement); }); }
}

export function mountBank(root, ctx) {
  B.ctx = ctx;
  const nam = ctx.state.nam;
  loadVals(ctx);
  if (B.vals) refreshKnobs(root);
  const $ = (s) => root.querySelector(s);
  const go = (fn) => { fn(); ctx.render(); };
  // tabs (arrow keys move between them)
  root.querySelectorAll("[data-tab]").forEach((t) => {
    t.onclick = () => go(() => { if (B.tab !== t.dataset.tab) { B.tab = t.dataset.tab; B.mode = null; B.result = null; } });
    t.onkeydown = (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const tabs = nam.presets ? (pfOn(ctx) ? ["pre", "caps", "irs"] : ["caps", "irs", "pre"]) : ["caps", "irs"], k = tabs.indexOf(B.tab);
      B.tab = tabs[(k + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length]; B.mode = null; ctx.render(); document.querySelector(`[data-tab="${B.tab}"]`)?.focus();
    };
  });
  // lists: click or Enter picks; arrows, Home, End move (one Tab stop)
  const wireList = (attr, choose) => root.querySelectorAll(`[${attr}]`).forEach((r) => {
    r.onclick = () => choose(r.getAttribute(attr));
    r.onkeydown = (e) => {
      const all = [...root.querySelectorAll(`[${attr}]`)], i = all.indexOf(r);
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(r.getAttribute(attr)); return; }
      const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      const n = all[Math.max(0, Math.min(all.length - 1, to))];
      r.tabIndex = -1; n.tabIndex = 0; n.focus(); choose(n.getAttribute(attr), true);
    };
  });
  const focusSel = (attr, v) => document.querySelector(`[${attr}="${v}"]`)?.focus();
  wireList("data-slot", (v, kb) => { if (+v !== B.sel) { B.sel = +v; B.mode = null; B.result = null; B.valsFor = null; } ctx.render(); if (kb) focusSel("data-slot", v); });
  wireList("data-pre", (v, kb) => { if (+v !== B.preSel) { B.preSel = +v; B.mode = null; B.result = null; } ctx.render(); if (kb) focusSel("data-pre", v); });
  wireList("data-ir", (v, kb) => { if (+v !== B.irSel) { B.irSel = +v; B.mode = null; B.result = null; } ctx.render(); if (kb) focusSel("data-ir", v); });
  root.querySelectorAll("[data-gocap]").forEach((b) => b.onclick = () => go(() => { B.tab = "caps"; B.sel = +b.dataset.gocap; B.mode = null; B.result = null; B.valsFor = null; }));
  root.querySelectorAll("[data-gopre]").forEach((b) => b.onclick = () => go(() => { B.tab = "pre"; B.preSel = +b.dataset.gopre; B.mode = null; B.result = null; B.valsFor = null; }));
  // a file dropped onto a slot goes into that slot (a full one: replaced, after asking)
  const rowDrop = (attr, isCap) => root.querySelectorAll(`[${attr}]`).forEach((r) => {
    r.ondragover = (e) => { if (![...(e.dataTransfer?.types || [])].includes("Files")) return; e.preventDefault(); e.stopPropagation(); r.classList.add("tb-dropon"); };
    r.ondragleave = () => r.classList.remove("tb-dropon");
    r.ondrop = (e) => {
      e.preventDefault(); e.stopPropagation(); r.classList.remove("tb-dropon");
      const cover = root.querySelector(".tb-dropcover"); if (cover) cover.hidden = true;
      const f = e.dataTransfer.files[0]; if (f) dropOnSlot(ctx, isCap, +r.getAttribute(attr), f);
    };
  });
  rowDrop("data-slot", true); rowDrop("data-ir", false);

  // drop anywhere on the page
  const panel = $("#tb-panel"), cover = $(".tb-dropcover");
  if (panel) {
    let depth = 0;
    panel.ondragenter = (e) => { if (![...(e.dataTransfer?.types || [])].includes("Files")) return; depth++; cover.hidden = false; };
    panel.ondragleave = () => { if (--depth <= 0) { depth = 0; cover.hidden = true; } };
    panel.ondragover = (e) => e.preventDefault();
    panel.ondrop = (e) => { e.preventDefault(); depth = 0; cover.hidden = true; const f = e.dataTransfer.files[0]; if (f) dropFile(ctx, f); };
  }
  root.querySelectorAll("[data-pickfile]").forEach((b) => b.onclick = async () => {
    const cap = b.dataset.pickfile === "namdrop";
    const f = await ctx.openFile(cap ? "Choose a NAM capture" : "Choose a cab impulse response",
      [cap ? { name: "NAM capture", extensions: ["nam"] } : { name: "Impulse response", extensions: ["wav", "wave"] }]);
    if (!f) return;
    if (cap) takeCap(ctx, f.name, new TextDecoder().decode(f.bytes)); else takeIr(ctx, f.name, f.bytes);
  });
  root.querySelectorAll("[data-fold]").forEach((d) => d.ontoggle = () => { if (d.dataset.fold === "conv") B.convOpen = d.open; else B.eqOpen = d.open; });
  fit(root);
  root.querySelectorAll("[data-pref]").forEach((c) => c.onchange = () => {
    setPref(c.dataset.pref, c.checked);
    if (B.cap) takeCap(ctx, B.cap.file, B.cap.text, B.cap.name); else ctx.render();
  });
  const capname = $("#capname"); if (capname) capname.oninput = () => { B.cap.name = capname.value; };
  const irname = $("#irname"); if (irname) irname.oninput = () => { B.ir.name = irname.value; };

  const act = (name, fn) => root.querySelectorAll(`[data-act="${name}"]`).forEach((b) => b.onclick = (e) => fn(b, e));
  act("cancel", () => go(() => { B.mode = null; B.cap = null; B.ir = null; B.capErr = null; B.irErr = null; }));
  act("rename", () => { B.mode = "rename"; B.result = null; ctx.render(); const n = document.querySelector("#tb-newname"); n?.focus(); n?.select(); });
  act("replace", () => (B.tab === "caps" ? replaceCap(ctx) : replaceIr(ctx)));
  const rn = $("#tb-newname");
  if (rn) rn.onkeydown = (e) => { if (e.key === "Escape") { e.preventDefault(); B.mode = null; ctx.render(); } };

  // presets (1.5)
  const presetRun = async (label, fn, done) => {
    try {
      const ok = await ctx.withLink(label, async (link) => { const r = await fn(link); await ctx.loadNam(link); return r; });
      if (ok === false) B.result = { ok: false, text: "The pedal didn't take it." }; else { B.result = null; ctx.toast(done); }
    } catch (e) { B.result = { ok: false, text: e.message }; }
    ctx.render();
  };
  // NAM Loader 1.6: a preset's on / off, capture, IR, name; a capture or an IR into the preset playing
  act("pplay", () => presetRun("Playing a preset", (l) => playNamPreset(l, nam.presets, B.preSel), `P${B.preSel + 1} is playing`));
  const pon = root.querySelector("[data-pon]");
  if (pon) pon.onchange = () => send16(ctx, B.preSel, { on: pon.checked });
  const pcap = $("#tb-pcap");
  if (pcap) pcap.onchange = () => send16(ctx, B.preSel, { slot: +pcap.value });
  const pir = $("#tb-pir");
  if (pir) pir.onchange = () => send16(ctx, B.preSel, { ir: +pir.value });
  act("usecap", () => send16(ctx, nam.presets.current, { slot: B.sel }));
  act("useir", () => send16(ctx, nam.presets.current, { ir: B.irSel }));
  act("pload", () => presetRun("Loading a preset", (l) => loadPreset(l, B.preSel), `Loaded P${B.preSel + 1}`));
  act("psave", async () => {
    const n = B.preSel, pr = nam.presets;
    if (pr.used[n] && n !== pr.current && !(await ctx.confirm(`Save into P${n + 1}?`, `P${n + 1} holds a sound; it's replaced by the pedal's current one.`, "Save"))) return;
    presetRun("Saving a preset", (l) => savePreset(l, n), `Saved into P${n + 1}`);
  });
  const preForm = root.querySelector('[data-form="prename"]');
  if (preForm) preForm.onsubmit = (e) => {
    e.preventDefault();
    const n = B.preSel, name = rn.value.trim();
    B.mode = null;
    if (name === nam.presets.names[n]) { ctx.render(); return; }
    presetRun("Renaming a preset", (l) => (pfOn(ctx) ? setNamPreset(l, nam.presets, n, { name }) : renamePreset(l, n, name)), name ? `P${n + 1} is now “${name}”` : `P${n + 1} has no name`);
  };
  root.querySelectorAll("[data-bypass]").forEach((b) => b.onclick = () => {
    const muted = b.dataset.bypass === "1";
    if (muted === !!nam.presets.bypassMuted) return;
    if (!pfOn(ctx)) { presetRun("Setting bypass", (l) => setBypassMuted(l, muted), muted ? "Bypass is muted" : "Bypass plays your guitar"); return; }
    nam.presets.bypassMuted = muted; ctx.render();     // 1.6: shown at once, sent in the background (one parameter)
    ctx.withLink("Setting bypass", (l) => setBypassMuted(l, muted)).catch((e) => {
      nam.presets.bypassMuted = !muted; B.result = { ok: false, text: `Not saved on the pedal: ${e.message}` }; ctx.render();
    });
  });

  // captures
  act("play", async () => {
    const i = B.sel, s = nam.bank[i];
    try {
      const ok = await ctx.withLink("Playing it on the pedal", async (link) => { const r = await playSlot(link, i, s.crc); await ctx.loadNam(link); return r; });
      B.valsFor = null;
      if (!ok) B.result = { ok: false, text: "The pedal took it but hasn't confirmed it plays." };
    } catch (e) { B.result = { ok: false, text: e.message }; }
    ctx.render();
  });
  const renameForm = root.querySelector('[data-form="rename"]');
  if (renameForm) renameForm.onsubmit = async (e) => {
    e.preventDefault();
    const i = B.sel, name = rn.value.trim(), s = nam.bank[i];
    if (!name || name === s.name) { B.mode = null; ctx.render(); return; }
    try {
      await ctx.withLink("Renaming a capture", async (link) => { await renameCapture(link, i, name, { presetsFirst: pfOn(ctx) }); await ctx.loadNam(link); });
      B.mode = null; B.valsFor = null; ctx.toast(`Slot ${two(i)} is now “${name}”`);
    } catch (e2) { B.result = { ok: false, text: e2.message }; }
    ctx.render();
  };
  act("sendcap", async (b) => {
    const to = +b.dataset.to;
    B.addResult = null; B.progress = 0; ctx.render();
    try {
      const c = convertNam(B.cap.text, B.cap.name.trim() || stem(B.cap.file), opts());
      const ok = await ctx.withLink("Sending a capture", async (link) => {
        const r = await putToneFile(link, to, c.blob, (f) => { B.progress = f; const p = document.querySelector("#tb-panel progress"); if (p) p.value = f; }, { wait: !pfOn(ctx) });
        await ctx.loadNam(link); return r;
      });
      B.cap = null; B.mode = null; B.sel = to; B.valsFor = null; B.result = null;
      B.addResult = { ok, text: pfOn(ctx) ? `“${c.name}” is in slot ${two(to)}. Choose it for a preset to play it.`
                                          : ok ? `“${c.name}” is in slot ${two(to)} and playing.` : `Written to slot ${two(to)}, but the pedal hasn't confirmed it's playing.` };
    } catch (e) { B.addResult = { ok: false, text: e.message }; }
    B.progress = null; ctx.render();
  });
  act("remove", async () => {
    const i = B.sel, s = nam.bank[i];
    const who = pfOn(ctx) ? usersOf(nam, "slot", i) : "";
    if (!(await ctx.confirm(`Remove “${s.name}”?`, `Slot ${two(i)} becomes empty.${who ? ` ${who} play${who.includes(",") ? "" : "s"} your guitar straight through until a capture is in it again.` : ""} A backup keeps a copy if you made one.`, "Remove", true))) return;
    try { await ctx.withLink("Removing a capture", async (link) => { await emptyToneFile(link, i); await ctx.loadNam(link); }); B.sel = null; B.result = null; ctx.toast(`Slot ${two(i)} is empty`); }
    catch (e) { B.result = { ok: false, text: e.message }; }
    ctx.render();
  });
  const irpick = $("#tb-irpick");
  if (irpick) irpick.onchange = async () => {
    const c = shownCapture(ctx), k = +irpick.value;
    if (!c) return;
    try {
      await ctx.withLink("Choosing a cab IR", async (link) => {
        if (c.playing) await paramSet(link, NAM_P.IR, k + 1); else await setToneEntry(link, c.i, c.s.crc, { ir: k });
        await ctx.loadNam(link);
      });
      ctx.toast(k < 0 ? `Slot ${two(c.i)} plays without an IR` : `Slot ${two(c.i)} plays “${nam.cabs[k]?.name || `IR ${two(k)}`}”`);
    } catch (e) { B.result = { ok: false, text: e.message }; ctx.render(); }
  };
  root.querySelectorAll("[data-tk], [data-bk]").forEach((box) => wireKnob(ctx, root, box));

  // IRs
  act("sendir", async (b) => {
    const k = +b.dataset.to;
    B.addResult = null; ctx.render();
    try {
      const name = B.ir.name.trim() || irStem(B.ir.file), file = makeCabFile(B.ir.samples, name);
      await ctx.withLink("Sending an IR", async (link) => { await putCabFile(link, k, file); await ctx.loadNam(link); });
      B.ir = null; B.mode = null; B.irSel = k; B.result = null;
      B.addResult = { ok: true, text: `“${name}” is IR ${two(k)}.` };
    } catch (e) { B.addResult = { ok: false, text: e.message }; }
    ctx.render();
  });
  const irForm = root.querySelector('[data-form="irrename"]');
  if (irForm) irForm.onsubmit = async (e) => {
    e.preventDefault();
    const k = B.irSel, name = rn.value.trim();
    if (!name || name === nam.cabs[k].name) { B.mode = null; ctx.render(); return; }
    try { await ctx.withLink("Renaming a cab IR", async (link) => { await renameCab(link, k, name); await ctx.loadNam(link); }); B.mode = null; ctx.toast(`IR ${two(k)} is now “${name}”`); }
    catch (e2) { B.result = { ok: false, text: e2.message }; }
    ctx.render();
  };
  act("irremove", async () => {
    const k = B.irSel, c = nam.cabs[k], n = pfOn(ctx) ? 0 : nam.irs?.filter((x) => x === k).length || 0, who = pfOn(ctx) ? usersOf(nam, "ir", k) : "";
    if (!(await ctx.confirm(`Remove “${c.name}”?`, `IR ${two(k)} becomes empty.${n ? ` The ${n} capture${n === 1 ? "" : "s"} playing it ${n === 1 ? "plays" : "play"} without an IR.` : ""}${who ? ` ${who} play${who.includes(",") ? "" : "s"} without an IR until one is in it again.` : ""}`, "Remove", true))) return;
    try { await ctx.withLink("Removing a cab IR", async (link) => { await removeCabFile(link, k); await ctx.loadNam(link); }); B.irSel = null; B.result = null; ctx.toast(`IR ${two(k)} is empty`); }
    catch (e) { B.result = { ok: false, text: e.message }; }
    ctx.render();
  });
  act("relevel", async () => {
    try {
      const r = await ctx.withLink("Matching IR loudness", async (link) => { const m = await relevelCabs(link); await ctx.loadNam(link); return m; });
      ctx.toast(r.changed ? `${r.changed} IR${r.changed === 1 ? "" : "s"} matched${r.same ? `, ${r.same} already matched` : ""}` : "All IRs already match");
    } catch (e) { B.result = { ok: false, text: e.message }; }
    ctx.render();
  });
  act("shrink", async () => {
    try { const n = await ctx.withLink("Making IRs smaller", async (link) => { const m = await shrinkCabs(link); await ctx.loadNam(link); return m; }); ctx.toast(`${n} IR${n === 1 ? "" : "s"} made smaller`); }
    catch (e) { B.result = { ok: false, text: e.message }; }
    ctx.render();
  });

  if (!B.timer) B.timer = setInterval(() => {
    if (!document.querySelector("#tb-panel")) { clearInterval(B.timer); B.timer = null; return; }
    poll();
  }, 1500);
}

/** another pedal or firmware: start over */
export function resetBank() { Object.assign(B, { tab: null, preSel: null, sel: null, irSel: null, cap: null, ir: null, mode: null, result: null, vals: null, valsFor: null, live: null, levels: null, byp: null }); B.queue.clear(); B.bypQ.clear(); }
