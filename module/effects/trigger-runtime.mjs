// Sword World 2.5 - Trigger/response engine: shared matching and consumption.
//
// Phase 4 (M14/M15) runtime half of module/effects/trigger-engine.mjs (which
// owns the closed vocabularies and stays pure). This module carries the pieces
// BOTH consumers share:
//   - the damage-time consumer in module/combat/damage-application.mjs
//     (reduce/immunity/absorb/reflect — it needs the MP helpers, the damage
//     chat card and the recursive reflect application, so it lives there),
//   - the timed consumer in module/effects/duration-engine.mjs (T3:
//     heal/damage at the roundEnd/turnEnd edges).
//
// Collector semantics mirror evaluateSw25IncomingDamage (damage-vulnerability
// .mjs): only the system's own `sw25Effect` subtype, disabled effects never
// fire, the same effect document is never processed twice, and the persisted
// trigger payload must carry the EXACT canonical event id (the repair layer
// and EffectService canonicalize on write; a legacy non-canonical spelling
// stays inert until repaired — never guessed at fire time).
//
// Uses consumption (ledger ruling 5, 2026-12-11): every firing decrements the
// `uses` counter through the EffectService refresh patch (`triggerUses`);
// reaching 0 REMOVES the effect (Blink precedent, CR II p. 131: "this spell
// is automatically canceled") instead of persisting a zero counter. The
// writes are GM-authoritative (EffectService, DEC-36); on a non-GM client the
// response still fires but the counter write degrades (reported through the
// service result).
//
// Module-graph note (review M6, 2026-12-11): the trigger module graph is
// ACYCLIC. trigger-engine stays pure; this module imports only pure/rules
// modules (damage-elements, spell-riders, actor-identity, trigger-engine);
// the two consumers import it one-way, and duration-engine → damage-application
// (timed damage rides the real pipeline, review fix R2) adds no reverse edge —
// damage-application's module graph contains no duration-engine import.

import { SW25_DAMAGE_ELEMENT_ANY } from "../rules/damage-elements.mjs";
import { SW25_SPELL_EFFECT_TYPES } from "../rules/spell-mechanics-catalog.mjs";
import { sw25CreatureTypeMatches } from "../rules/spell-riders.mjs";
import { resolveSw25BaseActor } from "../rules/actor-identity.mjs";
import { refreshSw25Effect, removeSw25Effect } from "./effect-service.mjs";

/**
 * Collect the actor's effects whose trigger payload keys on `event`, in
 * collection order. Mirrors the vulnerability evaluation guards: the system's
 * own subtype only, disabled effects never fire, the same effect document is
 * never processed twice, and only the exact canonical event id matches.
 * @param {Iterable<object>|null|undefined} effects - The actor's effects collection.
 * @param {string} event - Canonical trigger event id (module/effects/trigger-engine.mjs).
 * @returns {Array<{effect: object, trigger: object}>}
 */
export function collectSw25TriggerEffects(effects, event) {
  const collected = [];
  const seen = new Set();
  for (const effect of effects ?? []) {
    if (!effect || effect.type !== "sw25Effect" || effect.disabled === true) continue;
    if (seen.has(effect)) continue;
    seen.add(effect);
    if (effect.id != null) {
      if (seen.has(effect.id)) continue;
      seen.add(effect.id);
    }
    const trigger = effect.system?.trigger;
    if (!trigger || typeof trigger !== "object" || Array.isArray(trigger)) continue;
    if (trigger.event !== event) continue;
    collected.push({ effect, trigger });
  }
  return collected;
}

/**
 * Whether a trigger's `damageTypes` matcher matches the incoming damage
 * context (from buildSw25DamageContext). null/empty matches any damage; a
 * token matches when it is the "any" sentinel, the incoming category
 * ("physical"/"magical", the authored damage classification — elements never
 * rewrite it), or the incoming canonical element id. ANY matching token
 * fires; an unknown token never matches (the repair layer keeps it flagged
 * for GM review).
 * @param {string[]|null} damageTypes - The trigger's matcher list.
 * @param {{category: string, elementId: string|null}} damage - Damage context.
 * @returns {boolean}
 */
export function sw25TriggerDamageTypesMatch(damageTypes, damage) {
  if (!Array.isArray(damageTypes) || damageTypes.length === 0) return true;
  if (!damage) return false;
  return damageTypes.some(token => {
    if (token === SW25_DAMAGE_ELEMENT_ANY) return true;
    if (token === "physical") return damage.category === "physical";
    if (token === "magical") return damage.category === "magical";
    return typeof token === "string" && token !== "" && token === damage.elementId;
  });
}

/**
 * Whether a trigger's `sourceTypes` matcher matches the damage source's
 * creature type (its free-text `system.monsterType`, resolved from the
 * transported source UUID by the consumer). null/empty matches any source;
 * a present matcher against an unknown source type NEVER matches
 * (conservative, like the vulnerability source rule). The comparison reuses
 * the creature-type matching of the spell riders (case-insensitive token
 * composition, plurals match their singular).
 * @param {string[]|null} sourceTypes - The trigger's matcher list.
 * @param {string|null} sourceMonsterType - The source's `system.monsterType`.
 * @returns {boolean}
 */
export function sw25TriggerSourceTypesMatch(sourceTypes, sourceMonsterType) {
  if (!Array.isArray(sourceTypes) || sourceTypes.length === 0) return true;
  return sw25CreatureTypeMatches(sourceMonsterType, sourceTypes);
}

/**
 * An effect-type exclusion is meaningful only when the incoming spell
 * identified a recognized type. Missing or unknown type data cannot establish
 * eligibility and therefore does not match.
 */
export function sw25TriggerExcludedEffectTypesMatch(excludedEffectTypes, spellEffectType) {
  if (!Array.isArray(excludedEffectTypes) || excludedEffectTypes.length === 0) return true;
  if (typeof spellEffectType !== "string") return false;
  const type = spellEffectType.trim().toLowerCase();
  return SW25_SPELL_EFFECT_TYPES.includes(type) && !excludedEffectTypes.includes(type);
}

/**
 * Consume one firing of a trigger (ledger ruling 5): decrement the `uses`
 * counter in place through the EffectService refresh patch, or remove the
 * effect when the last use is spent (Blink precedent, CR II p. 131).
 * Unlimited counters (null) consume nothing.
 * @param {object} actor - Owning actor (GM authority required for the write).
 * @param {object} effect - The fired effect document.
 * @param {object} trigger - The fired trigger payload.
 * @returns {Promise<{usesLeft: number|null, removed: boolean, ok: boolean}>}
 */
export async function consumeSw25TriggerUse(actor, effect, trigger) {
  const uses = trigger?.uses;
  if (uses === null || uses === undefined) {
    return { usesLeft: null, removed: false, ok: true };
  }
  const nextUses = Number(uses) - 1;
  if (nextUses > 0) {
    const refreshed = await refreshSw25Effect(actor, effect.id, { triggerUses: nextUses });
    return { usesLeft: nextUses, removed: false, ok: refreshed.ok === true };
  }
  const removed = await removeSw25Effect(actor, effect.id);
  return { usesLeft: 0, removed: removed.ok === true, ok: removed.ok === true };
}

// ── The acted-this-turn flag (ledger ruling 7) ──────────────────────────────
//
// `skipIfNoActions` (Blade Barrier, CR II p. 132: "if the target does not
// perform any Major Action or Minor Action on its turn, it does not suffer
// this damage") reads the actor's "acted this turn" marker at the turn-end
// edge. The marker is set by the cast/attack flows (T4) whenever the actor
// performs a Major or Minor Action, cleared at the SAME combatant's
// turn-begin edge and after the round transition, and read + cleared by the
// turn-end consumer (the duration engine, T3).

/** Flag scope of the acted marker (the system's own scope). */
export const SW25_ACTED_FLAG_SCOPE = "sw25-taka";

/** Flag key of the acted marker. */
export const SW25_ACTED_FLAG_KEY = "sw25ActedThisTurn";

/**
 * Whether the actor performed a Major or Minor Action during the turn being
 * closed (ruling 7). A synthetic token-actor view (unlinked tokens) resolves
 * to its persistent base Actor, the same document the write paths mark
 * (review fix R7).
 * @param {object|null} actor - Actor document (or stub with the flag API).
 * @returns {boolean}
 */
export function readSw25ActedThisTurn(actor) {
  return resolveSw25BaseActor(actor)?.getFlag?.(SW25_ACTED_FLAG_SCOPE, SW25_ACTED_FLAG_KEY) === true;
}

/**
 * Mark that the actor performed a Major or Minor Action during its turn
 * (cast/attack flows, T4). Foundry flag API (v14). The marker lands on the
 * persistent base Actor: the sheet passes the synthetic token-actor view for
 * unlinked tokens, while the timed consumer reads the base (review fix R7).
 * @param {object|null} actor
 * @returns {Promise<void>}
 */
export async function setSw25ActedThisTurn(actor) {
  const base = resolveSw25BaseActor(actor);
  if (!base?.setFlag) return;
  await base.setFlag(SW25_ACTED_FLAG_SCOPE, SW25_ACTED_FLAG_KEY, true);
}

/**
 * Clear the acted marker: the turn-begin edge of the same combatant, the
 * force-end of a never-begun turn (review fix R4) and the round transition
 * clear it; the turn-end consumer reads + clears it. Resolves the base Actor
 * like set/read (review fix R7).
 * @param {object|null} actor
 * @returns {Promise<void>}
 */
export async function clearSw25ActedThisTurn(actor) {
  const base = resolveSw25BaseActor(actor);
  if (!base?.unsetFlag) return;
  await base.unsetFlag(SW25_ACTED_FLAG_SCOPE, SW25_ACTED_FLAG_KEY);
}
