// Sword World 2.5 - Curated spell -> applied-condition table (Phase 1, M05).
//
// WHY A CURATED TABLE AND NOT THE M05 BINDINGS
// The Phase 0 catalogue binds 149 spells to the M05 condition mechanic, but
// reading the cited entries shows that most of those bindings mention a
// condition as PREVENTION, REMOVAL, a damage type or a conditional rider, not
// as an applied condition. Examples verified against the sources:
//   - Field Protection II (CR II p. 141): reduces damage and explicitly does
//     NOT reduce poison/disease/curse damage -> prevention, no `poisoned`.
//   - Miasma Grenade (Abyss Breaker p. 24): instant poison DAMAGE.
//   - Clean Clothes / Sterile Tent (Magus Arts p. 117): hygiene, no condition.
//   - Remove Curse (CR I p. 236): removes a curse, never applies `cursed`.
//   - War Cry (CR II p. 326): +2 damage to Barbarous; the word "frightening"
//     is flavour, no frightened condition.
//   - Giant Kick (CR III p. 163): prone only on a 1d6 roll of 1-3 ->
//     conditional, stays GM-managed (the 2026-11-27 spec excludes it).
//   - Air Walking: the binding cites CR II p. 175, which is Missile
//     Protection; no usable applied condition.
// Only spells that unconditionally apply a condition after a failed
// resistance drive behaviour here. Adding an entry is a review-ledger change
// (provenance is never reinterpreted silently); the bindings file stays
// authoritative for COVERAGE, not for direction.
//
// Giant Kick is deliberately absent: its roll-dependent prone stays manual.
// A future per-spell review may add entries with their own citations.

import { canonicalSpellName } from "./spell-data.mjs";

/**
 * Behaviour-driving spell applications, keyed by the canonical lowercase
 * spell name. Each entry carries the applied conditions and the source
 * citation. Every condition in `conditions` becomes its OWN effect on the
 * target (one state per effect); the list order is the curated application
 * order.
 * @type {Readonly<Record<string, {conditions: ReadonlyArray<string>, citation: string}>>}
 */
export const SW25_SPELL_CONDITION_APPLICATIONS = Object.freeze({
  // "The target is deafened" — Neg, 3 minutes (18 rounds).
  deafness: Object.freeze({
    conditions: Object.freeze(["deafened"]),
    citation: "Core Rulebook II p. 329"
  }),
  // "The target falls prone asleep" — Neg, Instant/30 seconds (3 rounds).
  // Two states, therefore TWO effects (one per condition).
  "sleep cloud": Object.freeze({
    conditions: Object.freeze(["asleep", "prone"]),
    citation: "Magus Arts p. 97"
  })
});

/**
 * The conditions a spell applies, in application order. An empty array means
 * the spell does not apply one. Action markers (⏩/△) and case are
 * canonicalized away.
 * @param {string} spellName
 * @returns {string[]}
 */
export function sw25ConditionApplicationsForSpell(spellName) {
  const key = canonicalSpellName(spellName ?? "").name.trim().toLocaleLowerCase();
  const entry = SW25_SPELL_CONDITION_APPLICATIONS[key];
  return entry ? [...entry.conditions] : [];
}
