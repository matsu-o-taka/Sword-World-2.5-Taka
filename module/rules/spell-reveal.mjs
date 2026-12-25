// Sword World 2.5 - M18 per-binding reveal publication (Phase 9, Task 9).
//
// A reviewed M18 binding's `reveal` params are the REVIEWED GAME TEXT of what
// the spell reveals. The same standing rule as every binding layer: only
// `rule-validated`, non-provisional rows drive; heuristic prose rows and
// unreviewed spells never publish anything.
//
// Subjects: most M18 texts reveal a subject the table cannot compute (a
// direction, a class level, a coin count) — those publish their reviewed text
// verbatim as the card's game information. Exactly ONE reviewed subject is
// computable: a spell whose text reveals "the name, remaining duration and
// Magic Power of any spells affecting the target" lists the target's ACTIVE
// persistent effects through the EXISTING Effects-tab row machinery
// (`prepareSw25EffectRows`), so the listing, its labels and its visibility
// rules are the tab's own — never a second, drifting implementation.
//
// Nothing here invents findings: no detection rolls, no opposed checks, no
// hidden information fabricated beyond what the reviewed text states. Zero
// findings are reported honestly with one explicit line.
//
// Headless-safe: no Foundry global is read at import time.

import { bindingsForSpell } from "./spell-mechanics-catalog.mjs";
import { canonicalSpellName } from "./spell-data.mjs";
import { prepareSw25EffectRows } from "../effects/effects-tab.mjs";

/**
 * The reviewed M18 spells whose text reveals the TARGET'S ACTIVE SPELL
 * EFFECTS — the one computable subject. Keyed by explicit spell identity
 * (spell descriptions are source text, not executable rules data); every
 * other driving binding publishes its reviewed text.
 */
const REVEAL_EFFECTS_SUBJECT_SPELLS = new Map([
  // CR II p. 129 (restated Magus Arts p. 81): "the name, remaining duration
  // and Magic Power of any spells affecting the target".
  ["analyze enchantment", true]
]);

/**
 * The spell's reviewed reveal publication (Phase 9, Task 9): the FIRST
 * driving M18 binding — `reviewState === "rule-validated"`, not provisional,
 * with a non-blank `reveal` text — plus its subject, decided by the explicit
 * reviewed-subject registry. Null when the spell publishes nothing.
 * @param {string} spellName
 * @returns {{subject: "effects"|"text", text: string}|null}
 */
export function sw25SpellReveal(spellName) {
  const binding = bindingsForSpell(spellName);
  for (const mechanic of binding?.mechanics ?? []) {
    if (mechanic?.id !== "M18") continue;
    if (mechanic.reviewState !== "rule-validated") continue;
    if (mechanic.provisional === true) continue;
    const text = mechanic.params?.reveal;
    if (typeof text !== "string" || text.trim() === "") continue;
    const key = canonicalSpellName(spellName ?? "").name.trim().toLocaleLowerCase();
    return {
      subject: REVEAL_EFFECTS_SUBJECT_SPELLS.has(key) ? "effects" : "text",
      text: text.trim()
    };
  }
  return null;
}

/**
 * The game-information lines one revealed target publishes (pure).
 *
 * The effects subject lists the target's ACTIVE persistent effects through
 * `prepareSw25EffectRows` — the Effects tab's own rows, its game labels
 * (display name, unit-aware duration label) and its visibility rules: gmOnly
 * effects are hidden exactly as the tab hides them from players (the viewing
 * user's GM state decides `includeGmOnly`). Only ACTIVE rows are listed — a
 * suppressed effect is not on the target. Each row's Success Value is shown
 * where the rules give it (the row carries a numeric one). Zero findings
 * produce the one explicit "nothing to reveal" line — never silence.
 *
 * The text subject publishes the reviewed text verbatim (one line); it has
 * no computed findings, so the zero-findings line never applies to it.
 *
 * @param {Actor|object|null} targetActor - The revealed target.
 * @param {{subject: string, text: string}|null} revealParams - sw25SpellReveal output.
 * @returns {string[]} The lines (empty when there is nothing to publish).
 */
export function buildSw25RevealLines(targetActor, revealParams) {
  if (!revealParams || typeof revealParams !== "object") return [];
  if (revealParams.subject === "text") {
    return typeof revealParams.text === "string" && revealParams.text.trim() !== ""
      ? [revealParams.text.trim()]
      : [];
  }
  if (revealParams.subject !== "effects") return [];
  const includeGmOnly = globalThis.game?.user?.isGM === true;
  // A real Actor's `effects` is a Foundry Collection (iterable, not an array;
  // live finding 2026-12-25): convert any iterable holder so the row
  // machinery sees the documents — a plain array keeps working unchanged.
  const holder = targetActor?.effects;
  const effectList = Array.isArray(holder)
    ? holder
    : Array.from(holder ?? []);
  const { rows } = prepareSw25EffectRows(effectList, null, { includeGmOnly });
  const lines = [];
  for (const row of rows) {
    if (row.active !== true) continue;
    const name = typeof row.displayName === "string" && row.displayName.trim() !== ""
      ? row.displayName
      : String(row.name ?? "");
    if (name === "") continue;
    const durationLabel = typeof row.durationLabel === "string" && row.durationLabel !== ""
      ? row.durationLabel
      : "—";
    const successLabel = typeof row.successValue === "number"
      ? `, Success Value ${row.successValue}`
      : "";
    lines.push(`${name} — ${durationLabel}${successLabel}`);
  }
  return lines.length > 0 ? lines : ["Nothing to reveal."];
}
