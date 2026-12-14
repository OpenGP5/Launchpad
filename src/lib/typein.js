// Typing a value instead of turning a knob. Every knob shows its value as the pedal does ("−12 dB", "118MS", "LP 8.9K",
// "Off"); parseTyped() finds the step whose text is nearest to what was typed, so one rule works for every knob
// without a parser per setting: "-12", "−12 dB", "1.2s", "8.9k", "8900", "off". Out of range: the nearest end.
// typeIn() wires it: double-click the value under a knob, or press Enter on the knob, to type one.

let seq = 0;
const UNIT = { ms: 1, s: 1000, k: 1000, khz: 1000, hz: 1 };

/** a text's number in base units ("1.2S" -> 1200, "8.9K" -> 8900, "−6 dB" -> -6), or null */
export function numberOf(text) {
  const t = String(text).toLowerCase().replace(/−/g, "-").replace(/,/g, ".");
  const m = t.match(/([+-]?)\s*(\d+(?:\.\d+)?|\.\d+)\s*(khz|ms|hz|s|k)?/);
  if (!m) return null;
  const v = parseFloat(m[2]) * (m[1] === "-" ? -1 : 1);
  return v * (UNIT[m[3]] ?? 1);
}
const words = (text) => String(text).toLowerCase().replace(/−/g, "-").replace(/[^a-z]+/g, " ").trim()
  .split(" ").filter((w) => w && !(w in UNIT) && w !== "db" && w !== "bpm" && w !== "st");

/** index (0..texts.length-1) of the step nearest to what was typed, or null if nothing matches */
export function parseTyped(input, texts) {
  const s = String(input).trim();
  if (!s) return null;
  const low = s.toLowerCase();
  const exact = texts.findIndex((t) => String(t).toLowerCase() === low);
  if (exact >= 0) return exact;
  const n = numberOf(s), w = words(s);
  if (n === null) {                                    // a word: "off", "always", "clean"
    const hit = texts.findIndex((t) => String(t).toLowerCase().startsWith(low));
    return hit >= 0 ? hit : null;
  }
  let best = null, bestD = Infinity;
  texts.forEach((t, i) => {
    const v = numberOf(t);
    if (v === null) return;
    if (w.length && !w.every((x) => words(t).includes(x))) return;   // "lp 5k" only among the LP steps
    const d = Math.abs(v - n);
    if (d < bestD) { bestD = d; best = i; }
  });
  return best;
}

/**
 * The same for a setting whose texts only the pedal knows: textAt(i) asks for one step's text. Few steps: all of them.
 * Many (a rate in 1,451 steps): the texts run up or down, so halving the range finds the nearest in a dozen questions.
 */
export async function findTyped(input, count, textAt) {
  if (count <= 48) { const all = []; for (let i = 0; i < count; i++) all.push(await textAt(i)); return parseTyped(input, all); }
  let lo = 0, hi = count - 1;
  const first = await textAt(lo), last = await textAt(hi), n = numberOf(input);
  if (n === null) { const i = parseTyped(input, [first, last]); return i === null ? null : i ? hi : lo; }   // "off" at an end
  const num = async (i) => numberOf(await textAt(i));
  if (numberOf(first) === null) lo++;
  if (numberOf(last) === null) hi--;
  let a = await num(lo), b = await num(hi);
  if (a === null || b === null) return null;
  const up = b >= a;
  if (up ? n <= a : n >= a) return lo;
  if (up ? n >= b : n <= b) return hi;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1, v = await num(mid);
    if (v === null) return null;
    if (up ? v <= n : v >= n) { lo = mid; a = v; } else { hi = mid; b = v; }
  }
  return Math.abs(b - n) < Math.abs(a - n) ? hi : lo;
}

/**
 * Lets a knob take a typed value. box: the knob's .dck (with [data-v] and .dck-knob); label: the setting's name;
 * texts(): every step's text, lowest first; current(): the step shown now (0-based); set(i): go to step i.
 * find(input): when the texts aren't all known here, the step for what was typed (a promise: findTyped).
 */
export function typeIn(box, { label, texts, current, set, find = null, enabled = () => true }) {
  const knob = box.querySelector(".dck-knob"), shown = box.querySelector("[data-v]");
  if (!knob || !shown) return;
  shown.classList.add("typeable");
  shown.title = "Double-click to type a value";
  knob.setAttribute("aria-keyshortcuts", "Enter");
  const tip = knob.getAttribute("title") || "";
  if (!tip.includes("Enter")) knob.setAttribute("title", `${tip} Double-click the value or press Enter to type one.`.trim());
  const open = () => {
    if (!enabled() || box.querySelector(".dck-type")) return;
    const all = texts(), input = document.createElement("input");
    input.type = "text"; input.className = "dck-type"; input.value = all[current()] ?? "";
    input.setAttribute("aria-label", `${label}: type a value`);
    input.setAttribute("autocomplete", "off"); input.spellcheck = false;
    const lo = all[0], hi = all[all.length - 1], hint = document.createElement("span");
    hint.className = "dck-hint"; hint.id = `typein-${++seq}`; hint.setAttribute("aria-live", "polite");
    hint.textContent = `${lo} to ${hi}`;
    input.setAttribute("aria-describedby", hint.id);
    shown.hidden = true; shown.after(input, hint); input.focus(); input.select();
    let done = false, looking = false;
    const close = (back) => { if (done) return; done = true; input.remove(); hint.remove(); shown.hidden = false; if (back) knob.focus(); };
    const commit = async (back) => {
      if (done || looking) return;
      let i;
      if (find) {
        looking = true; input.readOnly = true;
        i = await Promise.resolve(find(input.value.trim())).catch(() => null);
        looking = false; input.readOnly = false;
        if (!input.isConnected) return;                 // the page moved on meanwhile
        if (document.activeElement !== input) back = false;
      } else i = parseTyped(input.value, all);
      if (i === null) {
        if (!back) return close(false);               // left the field: nothing to set
        input.setAttribute("aria-invalid", "true"); hint.textContent = `Not a value. ${lo} to ${hi}`;
        input.classList.add("bad"); hint.classList.add("bad"); input.select(); return;
      }
      close(back); set(i);
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); commit(true); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
    });
    input.addEventListener("input", () => { input.classList.remove("bad"); hint.classList.remove("bad"); input.removeAttribute("aria-invalid"); hint.textContent = `${lo} to ${hi}`; });
    input.addEventListener("blur", () => commit(false));
  };
  shown.addEventListener("dblclick", open);
  knob.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.repeat) { e.preventDefault(); open(); } });
}
