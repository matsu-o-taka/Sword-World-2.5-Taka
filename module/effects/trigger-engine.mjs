// Sword World 2.5 - Trigger/response engine: vocabularies and canonicalization.
//
// Phase 4 (M14/M15) of the spell-mechanics catalogue plan. This module is the
// drift anchor for the `system.trigger` payload of the `sw25Effect` subtype:
// the closed event/kind vocabularies and their lossless canonicalization
// helpers live HERE and are imported by the schema documentation
// (effect-model.mjs), the repair layer (effect-repair.mjs), EffectService
// (effect-service.mjs) and the consumers. The module stays PURE (no Foundry
// surfaces, no combat imports) so every layer above can depend on it without
// cycles.
//
// Event vocabulary (ledger ruling 1, 2026-12-11):
//   - `damageTaken`: the target took damage (evaluated at the damage-time
//     stage of the application pipeline, after Defense — ledger ruling 2).
//   - `attackTargeted`: DECLARED ONLY in Phase 4. No consumer exists and no
//     rule-validated spell drives it (the Big Defender family is `auto`,
//     wikidot-sourced); the vocabulary carries it so a later promotion does
//     not need a schema migration.
//   - `roundEnd`: the combat round ends (the duration engine's round-end
//     dispatch, side-initiative.mjs).
//   - `turnEnd`: the TARGET's turn ends (DEC-51 per-combatant turn edges).
//     The verified over-time texts key on the target's turn, not the round:
//     Blade Barrier "at the end of the target's turn" (CR II p. 132) and
//     Raging Earth "regenerates 3 points ... at the end of its turn"
//     (CR I p. 227).
//
// Kind vocabulary (the consumer that executes the response):
//   - `reduce`: the matched damage the target TAKES is reduced by `amount`
//     (†Sacred Shield, CR I p. 234: "-3 physical damage from attacks by
//     Barbarous and Undead").
//   - `immunity`: matched damage is reduced to 0.
//   - `absorb`: on taking matched damage the target recovers MP equal to the
//     damage taken (`amount` unused); the effect is removed once it fires
//     (Absorb Magic, CR II p. 132: "recover MP equal to the damage received.
//     This effect disappears once activated").
//   - `reflect`: on taking matched damage the target deals `amount` magical
//     damage back to the damage source; `amount: null` reflects the received
//     amount. Reflected instances never re-fire triggers (ledger ruling 4).
//   - `heal`: at the timed event the target heals `amount` (Raging Earth,
//     CR I p. 227).
//   - `damage`: at the timed event the target takes `amount` damage;
//     `amount: null` resolves the ORIGIN spell's Power-table roll at fire
//     time (Blade Barrier, CR II p. 132 — the table columns are 2d6 dice
//     totals, so the per-turn amount is ROLLED, not static).
//
// Field semantics:
//   - `damageTypes`: matcher list of stable damage-element ids
//     (module/rules/damage-elements.mjs), the two categories
//     "physical"/"magical", or the "any" sentinel. null = any damage.
//   - `sourceTypes`: matcher list of free creature-type tokens (e.g.
//     "barbarous", "undead"), matched case-insensitively against the damage
//     source. null = any source. No closed vocabulary exists for creature
//     types in the system data, so none is imposed here.
//   - `uses`: remaining firings; null = unlimited during the effect's
//     duration. Every firing decrements it; reaching 0 removes the effect
//     (Blink precedent, CR II p. 131: "this spell is automatically canceled").
//   - `skipIfNoActions`: turnEnd only (Blade Barrier, CR II p. 132: "if the
//     target does not perform any Major Action or Minor Action on its turn,
//     it does not suffer this damage").
//   - `castingClassId`: the casting class item id captured at cast time, for
//     the Power-table resolution of rolled `damage` responses.

import { SW25_DAMAGE_ELEMENT_ANY, normalizeSw25DamageElement, isSw25DamageElementId } from "../rules/damage-elements.mjs";
import { SW25_SPELL_EFFECT_TYPES } from "../rules/spell-mechanics-catalog.mjs";

/** Closed trigger event vocabulary (see the module header). */
export const SW25_TRIGGER_EVENTS = Object.freeze([
  "damageTaken",
  "attackTargeted",
  "roundEnd",
  "turnEnd"
]);

/** Closed trigger kind vocabulary (the response consumers; see the header). */
export const SW25_TRIGGER_KINDS = Object.freeze([
  "reduce",
  "immunity",
  "absorb",
  "reflect",
  "heal",
  "damage"
]);

/** The approved `system.trigger` key set (canonical persisted shape). */
export const SW25_TRIGGER_KEYS = Object.freeze([
  "event",
  "kind",
  "amount",
  "damageTypes",
  "sourceTypes",
  "excludedEffectTypes",
  "uses",
  "skipIfNoActions",
  "castingClassId"
]);

/**
 * Event×kind compatibility matrix (review fix R5, 2026-12-11): an approved
 * payload must pair its event with a kind a consumer actually executes — a
 * pair without a consumer would persist as permanently inert data.
 *   - damageTaken → the four damage-time kinds (the application pipeline's
 *     reactive-defense stage, ledger ruling 2).
 *   - roundEnd / turnEnd → heal/damage (the duration engine's timed pass, T3).
 *   - attackTargeted → DECLARED ONLY: no consumer exists yet, so no kind is
 *     writable until its promotion lands (the event stays in the vocabulary
 *     so that later promotion needs no schema migration).
 */
export const SW25_TRIGGER_EVENT_KINDS = Object.freeze({
  damageTaken: Object.freeze(["reduce", "immunity", "absorb", "reflect"]),
  attackTargeted: Object.freeze([]),
  roundEnd: Object.freeze(["heal", "damage"]),
  turnEnd: Object.freeze(["heal", "damage"])
});

/**
 * Whether the event×kind pair has an executing consumer (see the matrix).
 * @param {*} event - Raw or canonical event spelling.
 * @param {*} kind - Raw or canonical kind spelling.
 * @returns {boolean}
 */
export function sw25TriggerEventKindAllowed(event, kind) {
  const allowed = SW25_TRIGGER_EVENT_KINDS[normalizeSw25TriggerEvent(event)];
  return Array.isArray(allowed) && allowed.includes(normalizeSw25TriggerKind(kind));
}

const EVENT_BY_KEY = new Map(SW25_TRIGGER_EVENTS.map(id => [id.toLowerCase(), id]));
const KIND_BY_KEY = new Map(SW25_TRIGGER_KINDS.map(id => [id.toLowerCase(), id]));

/**
 * Losslessly canonicalize a trigger event spelling: trim + case-insensitive
 * lookup against the closed vocabulary.
 * @param {*} value - Raw stored/payload value.
 * @returns {string|null} The exact vocabulary id, or null when the value is
 *   blank/unsupported or outside the vocabulary (never guessed).
 */
export function normalizeSw25TriggerEvent(value) {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  if (key === "") return null;
  return EVENT_BY_KEY.get(key) ?? null;
}

/**
 * Losslessly canonicalize a trigger kind spelling (see
 * {@link normalizeSw25TriggerEvent}).
 * @param {*} value - Raw stored/payload value.
 * @returns {string|null} The exact vocabulary id, or null.
 */
export function normalizeSw25TriggerKind(value) {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  if (key === "") return null;
  return KIND_BY_KEY.get(key) ?? null;
}

/**
 * Canonicalize one `damageTypes` matcher token: the physical/magical damage
 * categories (case-insensitive), the stable element ids with their authored
 * spellings/aliases ("Water/Ice", "Bludg.", ...), or the "any" match-all
 * sentinel.
 * @param {*} value - Raw matcher token.
 * @returns {string|null} The canonical id, or null when the token is blank,
 *   unsupported or outside the vocabulary (never guessed).
 */
export function canonicalSw25TriggerDamageType(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const lowered = trimmed.toLowerCase();
  if (lowered === "physical" || lowered === "magical") return lowered;
  if (lowered === SW25_DAMAGE_ELEMENT_ANY) return SW25_DAMAGE_ELEMENT_ANY;
  const element = normalizeSw25DamageElement(trimmed);
  if (element !== null && isSw25DamageElementId(element)) return element;
  return null;
}

/** Canonicalize a non-empty exclusion list of spell effect types. */
export function normalizeSw25ExcludedSpellEffectTypes(value) {
  if (!Array.isArray(value) || value.length === 0) return null;
  const result = [];
  for (const entry of value) {
    if (typeof entry !== "string") return undefined;
    const type = entry.trim().toLowerCase();
    if (!SW25_SPELL_EFFECT_TYPES.includes(type)) return undefined;
    if (!result.includes(type)) result.push(type);
  }
  return result.length ? result : null;
}
