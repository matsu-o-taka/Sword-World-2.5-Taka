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
 * Core icon paths (all verified to exist in the running Foundry v14 client)
 * for the quick-assign palette entries. Keyed by state id; the map is frozen
 * and carries exactly one entry per catalog state.
 * @type {Readonly<Record<string, string>>}
 */
export const SW25_CONCEALMENT_STATE_ICONS = Object.freeze({
  "conceal-self": "icons/svg/blind.svg",
  "prism-effect": "icons/svg/light.svg",
  sneak: "icons/svg/pawprint.svg",
  invisibility: "icons/svg/invisible.svg",
  masking: "icons/svg/eye.svg"
});

/** Flag scope/key storing the state identity on the applied effect. */
export const SW25_CONCEALMENT_STATE_FLAG = Object.freeze({
  scope: "sw25-taka",
  key: "concealmentState"
});

/**
 * The actor's applied effect for one canonical state, found by its stateId
 * flag. This is the ONLY identity lookup: the native statuses set drives
 * presentation (palette/icons), the flag drives the service semantics.
 * @param {Actor} actor - Owning actor.
 * @param {string} stateId - Catalog state id.
 * @returns {object|null} The applied state effect, or null.
 */
export function findSw25ConcealmentStateEffect(actor, stateId) {
  if (!actor || typeof stateId !== "string" || stateId === "") return null;
  for (const effect of actor.effects ?? []) {
    if (effect?.getFlag?.(SW25_CONCEALMENT_STATE_FLAG.scope, SW25_CONCEALMENT_STATE_FLAG.key) === stateId) {
      return effect;
    }
  }
  return null;
}

/**
 * The EffectService application payload for one canonical state (Phase 9
 * Task 6). The single payload shape both call paths use — the GM's direct
 * service call and the relayed player request — so no surface ever composes
 * `blocks` by hand: the payload echoes the catalog entry (family = state
 * label = stacking identity, rank 0, no SV, the catalog icon, the stateId
 * flag and the native statuses set).
 *
 * Duration: `durationScale: null` (with `durationValue: null`) means
 * permanent; `"rounds"` with a positive integer `durationValue` is the only
 * counted choice this surface offers (DEC-23 counters; the AFFECTED actor's
 * combat anchor is resolved by the service, which knows the live combat).
 * Any other scale is rejected (`invalid-duration`) — authored time units stay
 * a post-hoc `set-duration` concern.
 *
 * @param {string} stateId - Catalog state id.
 * @param {{durationScale?: string|null, durationValue?: number|null}} [options]
 * @returns {{ok: true, application: object}|{ok: false, code: string, error: string}}
 */
export function sw25ConcealmentStateApplication(stateId, { durationScale = null, durationValue = null } = {}) {
  const state = SW25_CONCEALMENT_STATES.find(entry => entry.id === stateId);
  if (!state) {
    return { ok: false, code: "unknown-state", error: "Only the canonical concealment states can be applied (a stateId outside the catalog is rejected; this surface never creates a new state)." };
  }
  let durationFields = {};
  if (durationScale !== null && durationScale !== undefined) {
    if (durationScale !== "rounds" || !Number.isInteger(durationValue) || durationValue < 1) {
      return { ok: false, code: "invalid-duration", error: "The quick-assign surface offers permanent (no duration) or counted rounds ({ durationScale: \"rounds\", durationValue: positive integer }); authored time units are a post-hoc set-duration concern." };
    }
    durationFields = { durationScale: "rounds", initialDuration: durationValue, remainingDuration: durationValue };
  } else if (durationValue !== null && durationValue !== undefined) {
    return { ok: false, code: "invalid-duration", error: "durationValue without durationScale \"rounds\" is not a duration this surface offers (permanent applications carry neither)." };
  }
  return {
    ok: true,
    application: {
      family: state.label,
      rank: 0,
      // No casting happened: the configured-effect precedent (DEC-6/DEC-50)
      // — no-check SV 0, provenance "none".
      cast: { successValue: 0 },
      successValueSource: "none",
      img: SW25_CONCEALMENT_STATE_ICONS[state.id],
      concealment: { blocks: [...state.blocks] },
      flags: { [SW25_CONCEALMENT_STATE_FLAG.scope]: { [SW25_CONCEALMENT_STATE_FLAG.key]: state.id } },
      statuses: [state.id],
      ...durationFields
    }
  };
}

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
