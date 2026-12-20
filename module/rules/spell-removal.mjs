// Sword World 2.5 - M13 type-removal spell helpers (Phase 8 exemplars).
//
// PURE data readers: which spells may remove effects BY TYPE, derived ONLY
// from PROMOTED (rule-validated) M13 bindings of the spell-mechanics
// catalogue. Exemplars verified against the sources:
//   - Cure Poison (CR I p. 233): "Dispels a Poison-type spell or effect on
//     the target. This requires a contested check." (scope: one)
//   - Calm (CR II p. 178): "Removes all psychic-type effects from the target.
//     Contested checks are needed for each such effect." (scope: all)
// The threshold variant (no roll) is the Antidote precedent (CR I p. 294:
// "Removes all effects of poison type with a success value of 15 or less").
//
// Project discipline: an `auto` M13 binding NEVER drives behavior — only
// `rule-validated` rows do (the remaining ~38 M13 spells stay inert until
// promoted in the review ledger). Curse types are stripped everywhere:
// only [Remove Curse] removes Curse effects (CR I p. 174).
//
// The declare/resolve cast flow arrives in a later task of the plan; this
// module ships the binding reader and the relay authorization helper.

import { SW25_SPELL_EFFECT_TYPES, bindingsForSpell } from "./spell-mechanics-catalog.mjs";

// Test seam (established pattern: barrier-crossing/movement-restrictions env
// seams). Null in production: the lookup always reads the shipped bindings.
let removalBindingSourceForTests = null;

/**
 * Override the binding lookup source for tests. Passing a non-function (or
 * nothing) clears the seam. Production code never calls this.
 * @param {((item: object) => object|null)|null} [source]
 * @returns {void}
 */
export function __setSw25RemovalBindingSourceForTests(source) {
  removalBindingSourceForTests = typeof source === "function" ? source : null;
}

/** Restore the real bindings lookup (tests). @returns {void} */
export function __resetSw25RemovalBindingSourceForTests() {
  removalBindingSourceForTests = null;
}

function normalizeType(value) {
  return String(value ?? "").trim().toLowerCase();
}

/**
 * Normalize a binding's `effectTypes` param into the closed vocabulary:
 * a comma-separated string (or array) of type names, lowercased, intersected
 * with `SW25_SPELL_EFFECT_TYPES`, minus `curse` (CR I p. 174).
 * @param {string| string[]|null} raw
 * @returns {string[]}
 */
function toTypeList(raw) {
  const parts = Array.isArray(raw) ? raw : String(raw ?? "").split(",");
  const seen = new Set();
  for (const part of parts) {
    const type = normalizeType(part);
    if (type && type !== "curse" && SW25_SPELL_EFFECT_TYPES.includes(type)) seen.add(type);
  }
  return [...seen];
}

function lookupBinding(item) {
  if (typeof removalBindingSourceForTests === "function") return removalBindingSourceForTests(item);
  return bindingsForSpell(item?.name ?? "");
}

/**
 * The removal contract of a spell Item, derived ONLY from its first
 * rule-validated M13 binding. Returns null for every other state: no
 * binding, an `auto` row (inert by discipline), a foreign mechanic family,
 * missing/unstructured params, or types that leave nothing removable after
 * the Curse exclusion.
 *
 * @param {object} item - Spell Item document.
 * @returns {null | {effectTypes: string[], contested: boolean,
 *   scope: "one"|"all", threshold: number|null, citation: string}}
 */
export function sw25SpellRemovalBinding(item) {
  const entry = lookupBinding(item);
  if (!entry || !Array.isArray(entry.mechanics)) return null;
  const row = entry.mechanics.find(mechanic => mechanic?.id === "M13" && mechanic?.reviewState === "rule-validated");
  if (!row) return null;
  const params = row.params ?? {};
  const effectTypes = toTypeList(params.effectTypes);
  if (effectTypes.length === 0) return null;
  if (typeof params.contested !== "boolean") return null;
  const scope = params.scope === "all" ? "all" : "one";
  const thresholdRaw = Number(params.threshold);
  const threshold = Number.isInteger(thresholdRaw) && thresholdRaw >= 0 ? thresholdRaw : null;
  return {
    effectTypes,
    contested: params.contested,
    scope,
    threshold,
    citation: String(row.ruleCitation ?? "")
  };
}

/**
 * Whether the caster holds an item whose promoted removal binding covers ALL
 * the requested types (the relay's `missing-mechanism-item` check for the
 * removal mechanism). An empty request authorizes nothing.
 *
 * @param {object|null} caster - Casting Actor (its `items` collection).
 * @param {string[]|null} removalTypes - Requested removable types.
 * @returns {boolean}
 */
export function sw25CasterHoldsRemovalSpell(caster, removalTypes) {
  const requested = (Array.isArray(removalTypes) ? removalTypes : [])
    .map(normalizeType)
    .filter(type => type !== "");
  if (requested.length === 0) return false;
  return [...(caster?.items ?? [])].some(item => {
    const binding = sw25SpellRemovalBinding(item);
    if (!binding) return false;
    return requested.every(type => binding.effectTypes.includes(type));
  });
}
