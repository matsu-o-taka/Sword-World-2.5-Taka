import { isSw25DamageElementId, normalizeSw25DamageElement } from "../rules/damage-elements.mjs";

const keys = new Set(["scope", "magicalWeapon", "element", "physicalDamageBonus", "criticalReduction", "fixedPhysicalDamageBonus"]);

/**
 * Validate the supported M20 payload. Null is absent; undefined is invalid
 * when returned for a supplied value. Keep the approved form as stored data.
 */
export function normalizeSw25EquipmentEnchantment(value) {
  if (value == null) return null;
  if (typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !keys.has(key))) return undefined;
  const { scope, magicalWeapon, physicalDamageBonus, criticalReduction, fixedPhysicalDamageBonus } = value;
  if ((scope !== "weapon" && scope !== "melee") || magicalWeapon !== true
    || !Number.isSafeInteger(physicalDamageBonus)) return undefined;
  const element = normalizeSw25DamageElement(value.element);
  if (Object.hasOwn(value, "element") && (typeof value.element !== "string" || !isSw25DamageElementId(element))) return undefined;
  const specialDamage = Object.hasOwn(value, "criticalReduction") || Object.hasOwn(value, "fixedPhysicalDamageBonus");
  if (specialDamage && (!Number.isSafeInteger(criticalReduction) || criticalReduction < 1
    || !Number.isSafeInteger(fixedPhysicalDamageBonus))) return undefined;
  return {
    scope, magicalWeapon, ...(element ? { element } : {}), physicalDamageBonus,
    ...(specialDamage ? { criticalReduction, fixedPhysicalDamageBonus } : {})
  };
}
