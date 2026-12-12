// Sword World 2.5 - Condition framework (Phase 1, M05).
//
// One closed vocabulary of 14 condition ids taken from the M05 catalogue
// (module/data/spell-mechanics-catalog.json, "Conditions / status effects").
// The vocabulary is CLOSED: a stored condition id outside it is never
// reinterpreted, never mapped onto a "close enough" condition and never
// silently dropped (DEC-41). Callers that read condition state get catalog
// ids only; callers that validate a payload get an explicit failure code.
//
// Representation:
//   - ONE EFFECT = ONE CONDITION. An applied condition lives in the
//     `system.condition` string of a `sw25Effect`. A spell that applies more
//     than one condition (e.g. Sleep Cloud applies `asleep` + `prone`, Magus
//     Arts p. 97) creates ONE EFFECT PER CONDITION, each with its own
//     document, duration and cancellation record. They still share the cast
//     identity (`castId`) and receive a single stacking decision for the cast.
//   - The native Foundry statuses remain an independent representation owned
//     by the token HUD. Reading condition state COUNTS a native status as its
//     SW condition when the alias below exists; the system never writes a
//     native status when it applies a condition effect (the sw25Effect stays
//     the single mechanical record). See the Phase 1 ledger ruling.
//
// Mechanical consumers (Phase 1):
//   - Prone gives -2 to Action Checks (CR I p. 97). `effectModifierParts`
//     (module/rules/roll-modifiers.mjs) adds the penalty as its own
//     "Condition" row for the flows that use Action Checks. Resistance
//     (Fortitude/Willpower) and Death Checks do NOT receive it.
//   - "Cannot act" restrictions are EXPOSED here for the restriction
//     framework (Phase 5), which owns casting/attack/movement enforcement.
//
// This module is pure and importable headless: it never imports Foundry
// document classes.

/**
 * The closed M05 condition vocabulary (14 ids). Order is stable and is also
 * the deterministic order used by `sw25ConditionIds`.
 * @type {ReadonlyArray<string>}
 */
export const SW25_CONDITION_IDS = Object.freeze([
  "poisoned",
  "diseased",
  "cursed",
  "prone",
  "unconscious",
  "dominated",
  "frightened",
  "blinded",
  "asleep",
  "berserk",
  "charmed",
  "deafened",
  "paralyzed",
  "silenced"
]);

/**
 * Presentation labels of the condition vocabulary.
 * @type {Readonly<Record<string, string>>}
 */
export const SW25_CONDITION_LABELS = Object.freeze({
  poisoned: "Poisoned",
  diseased: "Diseased",
  cursed: "Cursed",
  prone: "Prone",
  unconscious: "Unconscious",
  dominated: "Dominated",
  frightened: "Frightened",
  blinded: "Blinded",
  asleep: "Asleep",
  berserk: "Berserk",
  charmed: "Charmed",
  deafened: "Deafened",
  paralyzed: "Paralyzed",
  silenced: "Silenced"
});

/**
 * The native Foundry status that represents each SW condition, when one
 * exists. Aliases are READ-DIRECTION only: a native `prone`/`sleep`/
 * `paralysis` counts as the SW condition; applying a condition effect does
 * NOT toggle a native status. Conditions without a native counterpart
 * (`charmed`, `berserk`, `dominated`) have no entry.
 * @type {Readonly<Record<string, string>>}
 */
export const SW25_CONDITION_STATUS_ALIASES = Object.freeze({
  prone: "prone",
  poisoned: "poison",
  diseased: "disease",
  cursed: "curse",
  unconscious: "unconscious",
  frightened: "fear",
  blinded: "blind",
  asleep: "sleep",
  deafened: "deaf",
  paralyzed: "paralysis",
  silenced: "silence"
});

/**
 * Additional native statuses that also read as an existing condition. Native
 * `stun` is the M05 `unconscious/stunned` spelling, normalized onto the
 * single `unconscious` id; it is an extra alias, not a condition of its own.
 * @type {Readonly<Record<string, ReadonlyArray<string>>>}
 */
export const SW25_CONDITION_EXTRA_STATUS_ALIASES = Object.freeze({
  unconscious: Object.freeze(["stun"])
});

/**
 * Cannot-act, immobility and cast-blocking restrictions derived from a
 * condition. The restriction FRAMEWORK (casting, attacks, movement) belongs
 * to Phase 5; this table is the query interface its service
 * (module/effects/restrictions.mjs `sw25ActorRestrictions`) consumes. Only
 * physically incapable states are listed under `cannotAct`/`immobile`:
 * `dominated` and `charmed` characters still act (under another's direction),
 * and `prone` only penalizes Action Checks. `berserk` fights normally but
 * cannot cast spells (Phase 5 design spec,
 * docs/superpowers/specs/2026-12-12-phase5-restrictions-enforcement-design.md).
 * @type {Readonly<Record<string, {cannotAct?: boolean, immobile?: boolean,
 *   cannotCastSpells?: boolean}>>}
 */
export const SW25_CONDITION_RESTRICTIONS = Object.freeze({
  unconscious: Object.freeze({ cannotAct: true, immobile: true }),
  asleep: Object.freeze({ cannotAct: true, immobile: true }),
  paralyzed: Object.freeze({ cannotAct: true, immobile: true }),
  berserk: Object.freeze({ cannotCastSpells: true })
});

/**
 * Action Check penalty of each condition (CR I p. 97: prone -2). Only the
 * penalty actually printed by the rules is encoded; nothing is inferred.
 * @type {Readonly<Record<string, number>>}
 */
export const SW25_CONDITION_ACTION_PENALTIES = Object.freeze({
  prone: -2
});

const CONDITION_ID_SET = new Set(SW25_CONDITION_IDS);

/**
 * Normalize an authored/stored spelling to a catalog id.
 *
 * Lossless spellings only: case, surrounding whitespace and the M05
 * `unconscious/stunned` spelling are normalized. Anything else is unknown
 * (`null`) — in particular `stunned` alone and `petrified` are NOT ids of
 * this vocabulary.
 * @param {*} value
 * @returns {string|null}
 */
export function normalizeSw25ConditionId(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase().replace(/\s*\/\s*/g, "/").replace(/\s+/g, " ");
  if (normalized === "unconscious/stunned") return "unconscious";
  return CONDITION_ID_SET.has(normalized) ? normalized : null;
}

/**
 * Whether a value is exactly a catalog condition id (no normalization).
 * @param {*} value
 * @returns {boolean}
 */
export function isSw25ConditionId(value) {
  return typeof value === "string" && CONDITION_ID_SET.has(value);
}

/**
 * Validate and canonicalize ONE `system.condition` value (one effect holds
 * one condition). `null`/`undefined` means "no condition" and is valid.
 * Case, surrounding whitespace and the M05 `unconscious/stunned` spelling are
 * normalized losslessly; anything outside the vocabulary is an explicit
 * failure code, never mapped onto a "close enough" condition.
 *
 * @param {*} value
 * @returns {{ok: true, condition: string|null}
 *   |{ok: false, code: "invalid-condition"|"unknown-condition"}}
 */
export function normalizeSw25ConditionValue(value) {
  if (value === undefined || value === null) return { ok: true, condition: null };
  if (typeof value !== "string" || value.trim() === "") {
    return { ok: false, code: "invalid-condition" };
  }
  const id = normalizeSw25ConditionId(value);
  if (!id) return { ok: false, code: "unknown-condition" };
  return { ok: true, condition: id };
}

/**
 * Validate and canonicalize the LIST of conditions applied by one cast. Each
 * entry becomes its own effect; entries are canonicalized and deduplicated in
 * first-seen order (the curated spell order is preserved). `null`/`undefined`
 * means "no condition" (empty list).
 *
 * @param {*} value
 * @returns {{ok: true, conditions: string[]}
 *   |{ok: false, code: "invalid-condition"|"unknown-condition"}}
 */
export function normalizeSw25ConditionList(value) {
  if (value === undefined || value === null) return { ok: true, conditions: [] };
  if (!Array.isArray(value)) return { ok: false, code: "invalid-condition" };
  const conditions = [];
  const seen = new Set();
  for (const entry of value) {
    const normalized = normalizeSw25ConditionValue(entry);
    if (!normalized.ok) return normalized;
    if (normalized.condition && !seen.has(normalized.condition)) {
      seen.add(normalized.condition);
      conditions.push(normalized.condition);
    }
  }
  return { ok: true, conditions };
}

/**
 * Whether an Actor currently carries a native Foundry status.
 * @param {object} actor
 * @param {string} status
 * @returns {boolean}
 */
function hasNativeStatus(actor, status) {
  const statuses = actor?.statuses;
  if (!statuses) return false;
  if (typeof statuses.has === "function") return statuses.has(status);
  return Object.prototype.hasOwnProperty.call(statuses, status) && statuses[status] === true;
}

/**
 * Active condition ids of an Actor, read from both representations:
 *   - every enabled `sw25Effect` whose `system.condition` is a catalog id (one
 *     condition per effect);
 *   - native token statuses whose alias maps onto a catalog id.
 * Unknown stored ids are ignored by READ consumers (the repair layer reports
 * them for GM review); they are never mapped to another condition.
 * @param {object} actor
 * @returns {string[]} Catalog ids in catalog order, deduplicated.
 */
export function sw25ConditionIds(actor) {
  const active = new Set();

  const effects = actor?.effects;
  if (effects) {
    for (const effect of effects) {
      if (effect?.disabled === true) continue;
      const id = normalizeSw25ConditionId(effect?.system?.condition);
      if (id) active.add(id);
    }
  }

  for (const [conditionId, status] of Object.entries(SW25_CONDITION_STATUS_ALIASES)) {
    if (hasNativeStatus(actor, status)) active.add(conditionId);
  }
  for (const [conditionId, statuses] of Object.entries(SW25_CONDITION_EXTRA_STATUS_ALIASES)) {
    if (statuses.some(status => hasNativeStatus(actor, status))) active.add(conditionId);
  }

  return SW25_CONDITION_IDS.filter(id => active.has(id));
}

/**
 * Condition state of an Actor, shaped for consumers (roll flows and the
 * Phase 5 restriction framework).
 * @param {object} actor
 * @returns {{ids: string[], has: (id: string) => boolean,
 *   cannotAct: boolean, immobile: boolean, actionCheckPenalty: number}}
 */
export function sw25ConditionState(actor) {
  const ids = sw25ConditionIds(actor);
  const active = new Set(ids);
  let cannotAct = false;
  let immobile = false;
  let actionCheckPenalty = 0;
  for (const id of ids) {
    const restriction = SW25_CONDITION_RESTRICTIONS[id];
    if (restriction?.cannotAct) cannotAct = true;
    if (restriction?.immobile) immobile = true;
    actionCheckPenalty += SW25_CONDITION_ACTION_PENALTIES[id] ?? 0;
  }
  return {
    ids,
    has: id => active.has(normalizeSw25ConditionId(id)),
    cannotAct,
    immobile,
    actionCheckPenalty
  };
}

/**
 * Action Check penalty of the Actor's active conditions (CR I p. 97:
 * prone -2). A single prone state never stacks with itself: the penalty is
 * the flat sum over DISTINCT conditions, not over effects.
 * @param {object} actor
 * @returns {number} 0 or a negative penalty.
 */
export function sw25ConditionActionCheckPenalty(actor) {
  return sw25ConditionState(actor).actionCheckPenalty;
}

/**
 * Whether the Actor cannot take actions (unconscious, asleep, paralyzed).
 * Exposure only: enforcement belongs to the Phase 5 restriction framework.
 * @param {object} actor
 * @returns {boolean}
 */
export function sw25ConditionCannotAct(actor) {
  return sw25ConditionState(actor).cannotAct;
}

/**
 * Whether the Actor cannot move (unconscious, asleep, paralyzed).
 * Exposure only: enforcement belongs to the Phase 5 restriction framework.
 * @param {object} actor
 * @returns {boolean}
 */
export function sw25ConditionImmobile(actor) {
  return sw25ConditionState(actor).immobile;
}

/**
 * Presentation options for the condition editor (one per catalog id).
 * @returns {Array<{id: string, label: string}>}
 */
export function listSw25ConditionOptions() {
  return SW25_CONDITION_IDS.map(id => ({ id, label: SW25_CONDITION_LABELS[id] }));
}
