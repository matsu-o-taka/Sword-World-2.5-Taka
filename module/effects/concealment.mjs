// Sword World 2.5 - Concealment vocabulary, canonical states and normalizer
// (Phase 9, M16 concealment).
//
// CLOSED VOCABULARY: exactly `fiveSenses | magical | mechanical`. "Sight" is
// part of the five senses and is NEVER a fourth type (user ruling 2026-12-22).
// Forged/unknown values are flagged by the normalizer so repair can surface
// them and EffectService can reject them — never silently accepted or coerced.
//
// CANONICAL STATES: the rules-defined concealment states derived from the
// Phase 9 Task 1 review of the M16 bindings (rule-validated rows carrying
// `params.concealment = { blocks, stateId }`; the exact mirror is pinned by
// scripts/effects-concealment.test.mjs). Every surface (token quick-assign,
// generic-effect configurator) reads this single catalog — no surface authors
// new blocked-type compositions.
//
// Headless: no Foundry global is read at import time.

/** The closed blocked-perception vocabulary (canonical order). */
export const SW25_CONCEALMENT_TYPES = Object.freeze(["fiveSenses", "magical", "mechanical"]);

/** Human-readable labels for the vocabulary types. */
export const SW25_CONCEALMENT_TYPE_LABELS = Object.freeze({
  fiveSenses: "Five Senses",
  magical: "Magical",
  mechanical: "Mechanical"
});

/** Lowercase type labels used in game-language phrases. */
const PHRASE_TYPE_LABELS = Object.freeze({
  fiveSenses: "five senses",
  magical: "magical",
  mechanical: "mechanical"
});

const defineState = (id, label, blocks, sourceUrl) => Object.freeze({
  id,
  label,
  blocks: Object.freeze([...blocks]),
  sourceUrl
});

/**
 * Canonical concealment states from the Task 1 review (5 rules-defined
 * states). `blocks` are the exact reviewed blocked-type sets; `sourceUrl` is
 * the reviewed spell's source URL. Frozen: consumers must copy before
 * persisting.
 */
export const SW25_CONCEALMENT_STATES = Object.freeze([
  defineState("conceal-self", "Conceal Self", ["fiveSenses", "magical", "mechanical"], "https://sw25.wikidot.com/spell:conceal-self"),
  defineState("prism-effect", "Prism Effect", ["mechanical"], "https://sw25.wikidot.com/spell:prism-effect"),
  defineState("sneak", "Sneak", ["magical", "mechanical"], "https://sw25.wikidot.com/spell:sneak"),
  defineState("invisibility", "Invisibility", ["fiveSenses", "mechanical"], "https://sw25.wikidot.com/fspell:invisibility"),
  defineState("masking", "Masking", ["fiveSenses", "magical", "mechanical"], "https://sw25.wikidot.com/fspell:masking")
]);

/**
 * Normalize a raw concealment value (`system.concealment` or an EffectService
 * application payload) through the closed vocabulary.
 *
 * Return shapes:
 *   - `null` — absent/empty (no blocked types); a valid "no concealment".
 *   - `{ blocks: string[] }` — valid, deduped, in canonical vocabulary order.
 *   - `{ blocks: string[], unknown: any[] }` — flagged: at least one entry is
 *     not a string of the closed vocabulary. `blocks` keep only the known
 *     types; repair keeps the raw value and raises a review issue,
 *     EffectService rejects the payload.
 *   - `{ blocks: [], invalid: true }` — flagged: malformed shape (non-object,
 *     array, or `blocks` not an array).
 *
 * @param {*} raw - Raw concealment value.
 * @returns {{blocks: string[], unknown?: any[], invalid?: true}|null}
 */
export function normalizeSw25ConcealmentValue(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return { blocks: [], invalid: true };
  if (!Object.hasOwn(raw, "blocks")) return null;
  const list = raw.blocks;
  if (!Array.isArray(list)) return { blocks: [], invalid: true };
  const known = new Set();
  const unknown = [];
  for (const entry of list) {
    if (typeof entry === "string" && SW25_CONCEALMENT_TYPES.includes(entry)) {
      known.add(entry);
    } else {
      unknown.push(entry);
    }
  }
  const blocks = SW25_CONCEALMENT_TYPES.filter(type => known.has(type));
  if (unknown.length > 0) return { blocks, unknown };
  if (blocks.length === 0) return null;
  return { blocks };
}

/**
 * Game-language phrase for a set of blocked perception types:
 * `"blocks magical and mechanical perception"`, `"blocks five senses,
 * magical and mechanical perception"`, etc. Unknown/empty sets return null
 * (never invented).
 * @param {string[]|null|undefined} blocks
 * @returns {string|null}
 */
export function describeSw25Concealment(blocks) {
  if (!Array.isArray(blocks)) return null;
  const present = SW25_CONCEALMENT_TYPES.filter(type => blocks.includes(type));
  if (present.length === 0) return null;
  const labels = present.map(type => PHRASE_TYPE_LABELS[type]);
  const list = labels.length === 1
    ? labels[0]
    : labels.length === 2
      ? `${labels[0]} and ${labels[1]}`
      : `${labels[0]}, ${labels[1]} and ${labels[2]}`;
  return `blocks ${list} perception`;
}
