// Backups: one file (.gp5backup) with everything Launchpad can read from a pedal running OpenGP5 firmware:
// the settings store (every firmware's settings and presets), the data area, the NAM bank and Dreamcatcher's
// presets (lib/backup.js). Restore picks what goes back: single tone slots, Dreamcatcher's presets, or the raw
// areas exactly as they were. Every part is checked (shape, size, checksum) before it can be picked.
import { MODE_OPEN, MODE_STOCK, storeSave, readStore, cmd } from "../lib/device.js";
import { makeBackup, parseBackup, serialize, restorable, KIND_OWNER } from "../lib/backup.js";
import { writeKeep, SLOT_BYTES } from "../lib/gp5nam.js";
import { IDS, encodeDreamcatcher, STORE, SECTOR, STORE_SIZE, parseStore, latest, fourcc } from "../lib/gp5store.js";
import { listFiles, writeFile, deleteFile, TOTAL_SECTORS } from "../lib/gp5files.js";
import { NAM_OWNER, toneName } from "../lib/namfiles.js";
import { ownerTitle, idName, CLAIM_ID, FW_TITLES, FILE_FIRMWARE, paramOwner, fwTitle } from "../lib/owners.js";
import { currentKind } from "../lib/storage.js";
import { readPreset, writePreset, samePreset, uploadSlot, writeSettings } from "../lib/stockpresets.js";
import { uploadMessage, readStockItems, sameItem, damagedItem, KINDS } from "../lib/valetonstore.js";

const KIND_TITLE = { stock: "Valeton firmware", nam: "NAM Loader", dreamcatcher: "Dreamcatcher", tuner: "Strobe tuner", opengp5: "OpenGP5 firmware" };
// does a backup made from firmware `kind` fit the pedal now? (unknown kinds: older backups, allowed)
const fits = (kind, state) => !!kind && kind === currentKind(state.pedal);
// a backup from this computer's list that can go back now (its SnapTones and IRs go onto Valeton's firmware)
const canRestore = (h, state) => fits(h.firmware, state) || (!!h.snaps && currentKind(state.pedal) === "stock");

// the running firmware's id: "nam", "dreamcatcher", "tuner", or an OpenGP5 1.x firmware's own ("fw:tremolo" -> "tremolo")
const runningId = (state) => { const k = state.pedal?.firmware?.kind || ""; return k.startsWith("fw:") ? k.slice(3) : k || null; };
const ui = { progress: null, result: null, restore: null, picks: new Set(), usage: null, usageFor: null };

// What's on the pedal, per firmware: files (sectors) and settings records. Read inside the link lock. run: the running
// firmware's id ("nam", "tremolo", ...). Each entry: { key, title, run (running), files, sectors, settings, records,
// fileOwner (the files' owner id, for deleting them) }.
async function readUsage(link, run) {
  const dir = await listFiles(link), store = await readStore(link), by = new Map(), recs = latest(store);
  const claim = recs.get(CLAIM_ID);
  const mark = claim ? new TextDecoder().decode(claim.data).replace(/\0.*$/s, "") : null;   // the storage's owner, as the platform marked it
  const names = [...new Set([run, mark, ...Object.keys(FW_TITLES)])];
  const get = (key, title, isRun) => { if (!by.has(key)) by.set(key, { key, title, run: isRun, files: [], sectors: 0, settings: 0, records: 0, fileOwner: null }); return by.get(key); };
  const ofName = (n) => get("fw:" + n, fwTitle(n), n === run);
  const FOUR = { AMPB: "nam", DRMC: "dreamcatcher", TUNR: "tuner" };          // the older firmwares' four-letter ids: one entry with their 1.x id
  const ofId = (id) => FOUR[idName(id)] ? ofName(FOUR[idName(id)]) : get("id:" + id, ownerTitle(id), false);
  for (const f of dir.files) {
    const fw = FILE_FIRMWARE[idName(f.owner)];
    const o = fw ? ofName(fw) : ofId(f.owner);
    o.files.push(f.name); o.sectors += f.sectors; o.fileOwner = f.owner;
  }
  for (const [id, r] of recs) {
    if (id === CLAIM_ID) { if (mark) { const o = ofName(mark); o.settings += r.len; } continue; }
    const n = paramOwner(id, names);
    const o = n ? ofName(n) : ofId(id);
    o.settings += r.len; o.records++;
  }
  return { owners: [...by.values()].sort((a, b) => b.run - a.run || b.sectors - a.sectors || b.settings - a.settings), used: dir.used.size, total: TOTAL_SECTORS };
}
const two = (n) => String(n).padStart(2, "0");

function history() { try { return JSON.parse(localStorage.getItem("backups") || "[]"); } catch { return []; } }
function remember(entry) { try { localStorage.setItem("backups", JSON.stringify([entry, ...history()].slice(0, 12))); } catch { /* no storage */ } }

const le32 = (v) => [v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF];


function storageCard(ctx) {
  const { esc, icon, state } = ctx, u = ui.usage;
  if (!(state.pedal?.mode === MODE_OPEN) || !u) return "";
  const pct = Math.round(u.used / u.total * 100);
  return `<section class="card" style="margin-top:var(--gap)"><div class="card-head"><h2>${icon("archive", 18)} What's on the pedal</h2>
      <span class="faint mono">${u.used * 4} of ${u.total * 4} KB of files · ${pct}%</span></div>
    <div style="height:10px;border-radius:6px;background:var(--surface-3);overflow:hidden;margin-bottom:12px"><div style="height:100%;width:${pct}%;background:var(--backup-strong)"></div></div>
    ${u.owners.length ? `<div class="list">${u.owners.map((o) => `<div class="item tall"><span class="main"><span class="name">${esc(o.title)}${o.run ? ' <span class="pill">running</span>' : ""}</span>
        <span class="sub">${o.files.length ? `${o.files.length} file${o.files.length === 1 ? "" : "s"}, ${o.sectors * 4} KB` : "no files"}${o.settings ? ` · settings ${o.settings} bytes` : ""}${o.records > 1 ? ` (the current sound and ${o.records - 1} preset${o.records === 2 ? "" : "s"})` : ""}</span></span>
        ${o.files.length && !o.run && o.fileOwner !== null ? `<button class="btn small ghost danger" data-free="${esc(o.key)}" title="Delete this firmware's files">${icon("trash", 15)} Files</button>` : ""}</div>`).join("")}</div>`
      : '<p class="muted">Nothing stored yet.</p>'}
    </section>`;
}

// Back up the pedal (also used before a firmware change): read, save, remember. true when saved.
export async function backupNow(ctx) {
  const { state } = ctx;
  ui.result = null; ui.progress = { label: "Starting", f: 0 }; ctx.render();
  let saved = null;
  try {
    const b = await ctx.withLink("Backing up", (link) => makeBackup(link, state.pedal, ctx.appVersion, (f, label) => {
      ui.progress = { label, f }; const pr = document.querySelector("progress"); if (pr) { pr.value = f; pr.previousElementSibling.textContent = label; } }));
    const date = new Date().toISOString().slice(0, 10);
    saved = await ctx.saveFile("Save the backup", `GP-5 backup ${date} ${b.pedal.title || ""}.gp5backup`.replace(/\s+\.gp5backup$/, ".gp5backup"),
      [{ name: "Launchpad backup", extensions: ["gp5backup"] }], serialize(b));
    if (saved) {
      const files = b.parts.find((x) => x.kind === "files")?.files || [];
      const tones = (b.parts.find((x) => x.kind === "nam-bank")?.slots.length ?? 0) + files.filter((f) => f.owner === "AMPB" && /^tone-/.test(f.name)).length;
      const other = files.filter((f) => !(f.owner === "AMPB" && /^tone-/.test(f.name))).length, dc = b.parts.find((x) => x.kind === "dreamcatcher-presets");
      const vp = b.parts.find((x) => x.kind === "valeton-presets"), vs = b.parts.find((x) => x.kind === "valeton-snaptones")?.items || [];
      const nst = vs.filter((t) => t.type === "snaptone").length, nir = vs.length - nst;
      const snapText = [nst && `${nst} SnapTone${nst === 1 ? "" : "s"}`, nir && `${nir} user IR${nir === 1 ? "" : "s"}`].filter(Boolean).join(", ");
      const what = vp ? [`${vp.presets.length} Valeton presets`, b.parts.some((x) => x.kind === "valeton-settings") && "settings", snapText].filter(Boolean).join(", ") : [tones && `${tones} tone${tones === 1 ? "" : "s"}`, other && `${other} other file${other === 1 ? "" : "s"}`,
                    dc && `${dc.slots.filter((s) => s.values).length} Dreamcatcher presets`, "settings",
                    nst && `${nst} Valeton SnapTone${nst === 1 ? "" : "s"}`, nir && `${nir} user IR${nir === 1 ? "" : "s"}`].filter(Boolean).join(", ");
      remember({ file: saved.name, path: saved.path, created: b.created, what, firmware: b.pedal.firmware, title: b.pedal.title, snaps: vs.length });
      ui.result = { ok: true, text: `Saved ${saved.name}.` + (b.snaptones === "needs the mod"
        ? " Your SnapTones and user IRs aren't in it: the pedal didn't send them. Valeton's firmware needs the \u201cBack up SnapTones and user IRs\u201d mod for that (Mods). If it's installed, restart the pedal and back up again." : "") };
    }
  } catch (e) { ui.result = { ok: false, text: e.message }; }
  ui.progress = null; ctx.render();
  return !!saved;
}

export default {
  id: "backups", title: "Backups", icon: "archive", world: "w-backup",
  render(ctx) {
    const { state, esc, icon } = ctx, p = state.pedal;
    const canTalk = ((p?.mode === MODE_OPEN && !!p.firmware) || (p?.mode === MODE_STOCK && !!state.stock?.list)) && !!state.link && !state.busy;
    const hist = history(), r = ui.restore, verdict = r ? restorable(r.backup, currentKind(state.pedal)) : null, items = verdict ? verdict.items : [];
    const head = ctx.banner("w-backup", "archive", "Backups", "",
      { actions: `<button class="btn primary" data-act="backup" ${canTalk ? "" : "disabled"}>${icon("download", 16)} Back up now</button>`,
        chips: hist.length ? [`last: ${new Date(hist[0].created).toLocaleDateString()}`] : ["no backups yet"] });
    return head + `<div class="cols stretch wide-first w-backup" style="--n:2">
      <section class="card"><div class="card-head"><h2>${icon("history", 18)} Backups from this computer</h2></div>
        ${p?.mode === MODE_STOCK ? `<p class="faint" style="font-size:12.5px;margin-bottom:10px">Backs up the 100 presets and the settings, and the SnapTones and user IRs when the \u201cBack up SnapTones and user IRs\u201d mod is installed (Mods).</p>` : ""}
        ${ui.progress ? `<div style="margin-bottom:10px"><p class="muted" style="font-size:12.5px;margin-bottom:6px">${esc(ui.progress.label)}</p><progress max="1" value="${ui.progress.f}"></progress></div>` : ""}
        ${ui.result ? `<div class="note ${ui.result.ok ? "good" : "bad"}" style="margin-bottom:10px">${icon(ui.result.ok ? "circle-check" : "alert-triangle", 16)}<span>${esc(ui.result.text)}</span></div>` : ""}
        ${hist.length ? `<div class="list">${hist.map((h, i) => `<div class="item tall"><span class="main"><span class="name wrap" title="${esc(h.file)}">${esc(h.file)}</span>
            <span class="sub">${esc(new Date(h.created).toLocaleString())} · ${esc(h.what)}</span></span>
            ${h.firmware ? `<span class="pill ${fits(h.firmware, state) ? "world" : ""}" title="Made from ${esc(KIND_TITLE[h.firmware] || h.firmware)}">${esc(KIND_TITLE[h.firmware] || h.firmware)}</span>` : ""}
            ${h.path && window.launchpad ? `<button class="btn small" data-hist="${i}" ${canRestore(h, state) && canTalk ? "" : "disabled"}
              title="${canRestore(h, state) ? "Restore" : `Install ${esc(KIND_TITLE[h.firmware] || h.firmware)} to restore this`}">${icon("refresh", 15)} Restore</button>` : ""}</div>`).join("")}</div>`
          : '<p class="muted">None yet.</p>'}
      </section>
      <section class="card"><div class="card-head"><h2>${icon("refresh", 18)} Restore</h2>${r ? `<button class="btn small ghost icon-only" data-act="close" aria-label="Close this backup">${icon("x", 15)}</button>` : ""}</div>
        ${!r ? `<p class="muted">Pick a backup from the list, or open a backup file.</p>
            <div style="margin-top:12px"><button class="btn" data-act="open">${icon("file-import", 16)} Open a file</button></div>`
        : `<div class="stack">
            <div><b>${esc(r.name)}</b><span class="sub faint" style="display:block;font-size:12.5px">${esc(new Date(r.backup.created).toLocaleString())} · ${esc(r.backup.pedal?.title || "OpenGP5")}</span></div>
            ${!verdict.ok || !items.length ? `<div class="note warn">${icon("alert-triangle", 16)}<span>${esc(verdict.why)}</span></div>` : ""}
            ${(() => { const n = r.backup.parts.find((x) => x.kind === "valeton-snaptones")?.items.length || 0;
              return n && currentKind(state.pedal) !== "stock" ? `<p class="faint" style="font-size:12.5px">Valeton SnapTones and IRs (${n}): restore them with Valeton's firmware installed.</p>` : ""; })()}
            ${r.problems.length ? `<div class="note bad">${icon("alert-triangle", 16)}<span>Damaged parts (can't be restored): ${esc(r.problems.join(", "))}</span></div>` : ""}
            ${items.length ? `<div class="list">${items.map((it) => `<label class="item check" style="cursor:${it.bad ? "default" : "pointer"}"><input type="checkbox" data-pick="${it.id}" ${ui.picks.has(it.id) ? "checked" : ""} ${it.bad ? "disabled" : ""}>
              <span class="main"><span class="name" style="font-weight:600;${it.bad ? "color:var(--text-3)" : ""}">${esc(it.label)}</span></span></label>`).join("")}</div>
            <div class="row" style="justify-content:flex-end">
              <button class="btn primary" data-act="restore" ${ui.picks.size && canTalk ? "" : "disabled"}>${icon("refresh", 16)} Restore ${ui.picks.size || ""} part${ui.picks.size === 1 ? "" : "s"}</button></div>` : ""}</div>`}
      </section></div>
      ${storageCard(ctx)}`;
  },
  mount(root, ctx) {
    const { state } = ctx;
    const key = state.pedal?.mode === MODE_OPEN && state.pedal.firmware ? state.pedalSerial : null;
    if (key !== null && ui.usageFor !== key && !state.busy) {        // read once per pedal
      ui.usageFor = key;
      ctx.withLink("Reading storage", async (link) => { ui.usage = await readUsage(link, runningId(state)); }).catch(() => { ui.usageFor = null; });
    }
    root.querySelectorAll("[data-free]").forEach((b) => b.onclick = async () => {
      const o = ui.usage.owners.find((x) => x.key === b.dataset.free), id = o.fileOwner;
      if (!(await ctx.confirm(`Delete ${o.title}'s files?`, `${o.files.length} file${o.files.length === 1 ? "" : "s"} (${o.sectors * 4} KB) are deleted from the pedal. Its settings stay. A backup keeps a copy if you made one.`, "Delete files", true))) return;
      try { await ctx.withLink("Deleting files", async (link) => { for (const n of o.files) await deleteFile(link, id, n); ui.usage = await readUsage(link, runningId(state)); }); ctx.toast("Deleted"); }
      catch (e) { ui.result = { ok: false, text: e.message }; ctx.render(); }
    });
    root.querySelector('[data-act="backup"]').onclick = () => backupNow(ctx);
    const openBackup = async (f) => {
      try {
        const { backup, problems } = await parseBackup(f.bytes);
        ui.restore = { name: f.name, backup, problems };
        ui.picks = new Set(restorable(backup, currentKind(ctx.state.pedal)).items.filter((it) => !it.bad).map((it) => it.id));
      } catch (e) { ui.result = { ok: false, text: e.message }; }
      ctx.render();
    };
    root.querySelectorAll("[data-hist]").forEach((b) => b.onclick = async () => {
      const h = history()[+b.dataset.hist];
      try { await openBackup(await window.launchpad.readBackup(h.path)); }
      catch { ui.result = { ok: false, text: `Couldn't open ${h.file}: it was moved or deleted. Use "Open a file" to find it.` }; ctx.render(); }
    });
    root.querySelector('[data-act="open"]')?.addEventListener("click", async () => {
      const f = await ctx.openFile("Open a backup", [{ name: "Launchpad backup", extensions: ["gp5backup"] }]);
      if (!f) return;
      try {
        const { backup, problems } = await parseBackup(f.bytes);
        ui.restore = { name: f.name, backup, problems };
        ui.picks = new Set(restorable(backup, currentKind(ctx.state.pedal)).items.filter((it) => !it.bad).map((it) => it.id));
      } catch (e) { ui.result = { ok: false, text: e.message }; }
      ctx.render();
    });
    root.querySelector('[data-act="close"]')?.addEventListener("click", () => { ui.restore = null; ui.picks.clear(); ctx.render(); });
    root.querySelectorAll("[data-pick]").forEach((c) => c.onchange = () => { c.checked ? ui.picks.add(c.dataset.pick) : ui.picks.delete(c.dataset.pick); ctx.render(); });
    root.querySelector('[data-act="restore"]')?.addEventListener("click", async () => {
      const backup = ui.restore.backup;
      const items = restorable(backup, currentKind(state.pedal)).items.filter((it) => ui.picks.has(it.id) && !it.bad);
      if (!items.length) return;
      if (!(await ctx.confirm("Restore from this backup?", `${items.length} part${items.length === 1 ? "" : "s"} on the pedal will be replaced by the backup's copy.`, "Restore"))) return;
      ui.result = null; ui.progress = { label: "Restoring", f: 0 }; ctx.render();
      let restart = false;
      try {
        await ctx.withLink("Restoring", async (link) => {
          // checked again now, with the pedal locked: the firmware may have changed since the screen was drawn
          const fw = currentKind(state.pedal), now = restorable(backup, fw);
          if (!now.ok) throw new Error(now.why + " Nothing was written.");
          const allowed = new Set(now.items.map((it) => it.id)), owner = KIND_OWNER[fw] ?? fw;
          let same = 0; ui.language = null; ui.sameItems = 0;
          // SnapTones and IRs: what the pedal has now (with the mod), so the ones already there aren't sent again and
          // the rest can be checked afterwards (valetonstore.js: Valeton's firmware can overwrite one while loading)
          const before = fw === "stock" && items.some((it) => it.kind === "valeton-snaptone") ? await readStockItems(link) : null;
          const loaded = [];
          for (let k = 0; k < items.length; k++) {
            const it = items[k];
            if (!allowed.has(it.id) || it.owner !== owner) throw new Error(`"${it.label}" doesn't belong to ${state.pedal?.firmware?.title}. Stopped.`);
            ui.progress = { label: it.label, f: k / items.length }; const pr = document.querySelector("progress"); if (pr) { pr.value = ui.progress.f; pr.previousElementSibling.textContent = it.label; }
            if (it.kind === "valeton-snaptone") {       // Valeton's own upload (11 25 / 11 21), then its list read back
              const t = it.item, item = { type: t.type, slot: t.slot - 1, modelId: t.modelId, entry: t.entryBytes, data: t.bytes };
              if (before && sameItem(item, before.find((x) => x.type === item.type && x.slot === item.slot))) { ui.sameItems++; continue; }
              if (!(await uploadSlot(link, t.type, t.slot - 1, uploadMessage(item)))) throw new Error(`${it.label}: the pedal didn't confirm it. Stopped.`);
              loaded.push(item);
              continue;
            }
            if (it.kind === "valeton-settings") {       // only the ones that differ, read back; the language can't be set over USB
              ui.language = (await writeSettings(link, it.part)).language;
              continue;
            }
            if (it.kind === "valeton") {                // one flash sector per preset: skip the ones already as backed up
              const n = it.preset.n - 1, want = { ...it.preset.preset };
              if (samePreset(await readPreset(link, n), want)) { same++; continue; }
              await writePreset(link, n, want);
            } else if (it.kind === "file") await writeFile(link, fourcc(owner.startsWith("fw:") ? it.file.owner : owner), it.file.name, it.file.bytes);
            else if (it.kind === "records") {           // a 1.0 firmware's records: the platform tells it to read them again
              for (const r of it.part.records) { const w = await storeSave(link, r.id, r.bytes); if (!w.reloaded) restart = true; }
            }
            else if (it.kind === "nam-slot") {
              if (ctx.filesMode()) await writeFile(link, NAM_OWNER, toneName(it.slot.slot - 1), it.slot.bytes);   // old backup, new storage
              else await writeKeep(link, (it.slot.slot - 1) * SLOT_BYTES, it.slot.bytes);
            } else if (it.kind === "dream") {
              const p = it.part, r = await storeSave(link, IDS.dreamcatcher, encodeDreamcatcher({ last: p.last - 1, slots: p.slots.map((s) => s.values), names: p.slots.map((s) => s.name || "") }, ctx.state.dreamFormat || 1));
              if (!r.reloaded) restart = true;
            } else if (it.kind === "settings") {
              const r = await storeSave(link, fourcc(owner), it.part.bytes);
              if (!r.reloaded) restart = true;
            }
          }
          ui.loadedItems = loaded.length; ui.checked = !!before;
          if (loaded.length && before) {
            const bad = damagedItem(before, loaded, await readStockItems(link));
            if (bad) throw new Error(`${KINDS[bad.type].title} ${bad.slot + 1} isn't as it should be after loading: Valeton's firmware overwrote it. ` +
              "Restart the pedal (unplug, plug back in), then restore again.");
          }
          if (fw === "nam") await ctx.loadNam(link);
          if (fw === "dreamcatcher") await ctx.loadDream(link);
          if (fw === "stock") { await ctx.loadStock(link); return same; }
          ui.usage = await readUsage(link, runningId(ctx.state));
          return same;
        }).then((same) => { ui.same = same; });
        const count = (f) => items.filter(f).length, plural = (n, w) => n && `${n} ${w}${n === 1 ? "" : "s"}`;
        const np = count((it) => it.kind === "valeton"), nt = count((it) => it.item?.type === "snaptone"), ni = count((it) => it.item?.type === "ir");
        ui.result = { ok: true, text: currentKind(state.pedal) === "stock"
          ? `Restored ${[np && plural(np, "preset") + (ui.same ? ` (${ui.same} already as backed up)` : ""), count((it) => it.kind === "valeton-settings") && "the settings",
              plural(nt, "SnapTone"), plural(ni, "user IR")].filter(Boolean).join(", ").replace(/, ([^,]*)$/, " and $1")}.` +
            (ui.sameItems ? ` ${ui.sameItems} of the SnapTones and IRs were already on the pedal as backed up.` : "") +
            (ui.loadedItems && !ui.checked ? " Restart the pedal (unplug, plug back in) before you load anything else onto it, so Valeton's firmware counts its storage again (the \u201cBack up SnapTones and user IRs\u201d mod makes that unnecessary)." : "") +
            (ui.language ? ` The backup's language is ${ui.language}: set it in the pedal's menu (Launchpad can't).` : "")
          : `Restored ${items.length} part${items.length === 1 ? "" : "s"}.${restart ? " Restart the pedal (unplug, plug back in) so the firmware loads its restored settings." : ""}` };
      } catch (e) { ui.result = { ok: false, text: e.message }; }
      ui.progress = null; ctx.render();
    });
  },
};
