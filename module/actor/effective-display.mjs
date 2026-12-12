// Sword World 2.5 - Effective-value presentation helpers.
//
// Pure, Framework-free helpers used by the character sheet to present the
// numbers an active effect modifies (DEC-28/DEC-29). They never read or write
// a document: the caller passes the base and the effective values it already
// prepared, and receives the display strings the templates render.
//
// Presentation convention (approved 2026-12-12):
//   - the displayed number is the EFFECTIVE value;
//   - green means a positive effect modifier, red a negative one;
//   - unchanged numbers carry no class and no tooltip.

/** Ability keys shared by the sheet, the ledger and the effect targets. */
export const SW25_ABILITY_KEYS = Object.freeze([
  "dexterity", "agility", "strength", "vitality", "intelligence", "spirit"
]);

/**
 * Presentation of one displayed number that effects can modify.
 *
 * @param {*} base - Value without any effect contribution.
 * @param {*} effective - Value including the prepared effect ledger.
 * @returns {{value: number, base: number, modifier: number, changed: boolean,
 *   cls: string, title: string}}
 */
export function sw25EffectiveDisplay(base, effective) {
  const rawBase = Number(base);
  const baseValue = Number.isFinite(rawBase) ? rawBase : 0;
  const rawEffective = Number(effective);
  const effectiveValue = Number.isFinite(rawEffective) ? rawEffective : baseValue;
  const modifier = effectiveValue - baseValue;
  const changed = modifier !== 0;
  return {
    value: effectiveValue,
    base: baseValue,
    modifier,
    changed,
    cls: changed ? `sw25-effective sw25-effective--${modifier > 0 ? "up" : "down"}` : "",
    title: changed ? `Base ${baseValue} (${modifier > 0 ? "+" : ""}${modifier})` : ""
  };
}

/**
 * Ability scores without the effect ledger (base + growth/correction/temporary
 * are already folded into `abilities` by the caller).
 *
 * @param {object} abilities - Effective ability scores.
 * @param {object} [modifiers] - Prepared `ledger.abilities`.
 * @returns {Record<string, number>}
 */
export function sw25BaseAbilityScores(abilities, modifiers = {}) {
  const out = {};
  for (const key of SW25_ABILITY_KEYS) {
    out[key] = Number(abilities?.[key] ?? 0) - Number(modifiers?.[key] ?? 0);
  }
  return out;
}

/**
 * Ability score bonus: floor(score / 6) (CR I p. 81).
 *
 * @param {object} scores - Ability scores.
 * @returns {Record<string, number>}
 */
export function sw25AbilityBonuses(scores) {
  const out = {};
  for (const key of SW25_ABILITY_KEYS) {
    out[key] = Math.floor(Number(scores?.[key] ?? 0) / 6);
  }
  return out;
}
