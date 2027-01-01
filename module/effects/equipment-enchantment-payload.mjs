import { isSw25DamageElementId, normalizeSw25DamageElement } from "../rules/damage-elements.mjs";

const keys = new Set([
  "scope", "magicalWeapon", "element", "physicalDamageBonus",
  "conditionalMagicalWeaponTypes", "conditionalBonus",
  "criticalReduction", "fixedPhysicalDamageBonus", "defenseBonus", "combatStyleId",
  "physicalDamageNature", "recoverHpFromDamageDealt", "requiresEquipped", "metallic",
  "eligibleSpellDamageReduction"
]);

/**
 * Validate the supported M20 payload. Null is absent; undefined is invalid
 * when returned for a supplied value. Keep the approved form as stored data.
 */
export function normalizeSw25EquipmentEnchantment(value) {
  if (value == null) return null;
  if (typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !keys.has(key))) return undefined;
  if (value.scope === "armour") {
    const expected = ["scope", "requiresEquipped", "metallic", "defenseBonus", "eligibleSpellDamageReduction"];
    if (Object.keys(value).length !== expected.length
      || expected.some(key => !Object.hasOwn(value, key))
      || value.requiresEquipped !== true || value.metallic !== false
      || !Number.isSafeInteger(value.defenseBonus) || value.defenseBonus < 1
      || !Number.isSafeInteger(value.eligibleSpellDamageReduction) || value.eligibleSpellDamageReduction < 1) return undefined;
    return {
      scope: "armour", requiresEquipped: true, metallic: false,
      defenseBonus: value.defenseBonus,
      eligibleSpellDamageReduction: value.eligibleSpellDamageReduction
    };
  }
  const {
    scope, magicalWeapon, physicalDamageBonus, criticalReduction, fixedPhysicalDamageBonus,
    defenseBonus, combatStyleId, conditionalMagicalWeaponTypes, conditionalBonus,
    physicalDamageNature, recoverHpFromDamageDealt
  } = value;
  if ((scope !== "weapon" && scope !== "melee") || typeof magicalWeapon !== "boolean"
    || !Number.isSafeInteger(physicalDamageBonus)) return undefined;
  if (Object.hasOwn(value, "requiresEquipped") || Object.hasOwn(value, "metallic")
    || Object.hasOwn(value, "eligibleSpellDamageReduction")) return undefined;
  if (Object.hasOwn(value, "conditionalMagicalWeaponTypes")
    && (!Array.isArray(conditionalMagicalWeaponTypes) || conditionalMagicalWeaponTypes.length === 0
      || !conditionalMagicalWeaponTypes.every(type => typeof type === "string" && type.trim() !== ""))) return undefined;
  if (Object.hasOwn(value, "conditionalBonus")) {
    if (!conditionalBonus || typeof conditionalBonus !== "object" || Array.isArray(conditionalBonus)
      || Object.keys(conditionalBonus).some(key => !["types", "accuracy", "physicalDamage"].includes(key))
      || !Array.isArray(conditionalBonus.types) || conditionalBonus.types.length === 0
      || !conditionalBonus.types.every(type => typeof type === "string" && type.trim() !== "")
      || !Number.isSafeInteger(conditionalBonus.accuracy)
      || !Number.isSafeInteger(conditionalBonus.physicalDamage)) return undefined;
  }
  const element = normalizeSw25DamageElement(value.element);
  if (Object.hasOwn(value, "element") && (!magicalWeapon || typeof value.element !== "string" || !isSw25DamageElementId(element))) return undefined;
  const hasRecovery = Object.hasOwn(value, "recoverHpFromDamageDealt");
  if (Object.hasOwn(value, "physicalDamageNature") && physicalDamageNature !== "physical") return undefined;
  if (hasRecovery && (recoverHpFromDamageDealt !== true || scope !== "melee"
    || !magicalWeapon || element !== "curse" || physicalDamageNature !== "physical")) return undefined;
  if (physicalDamageNature !== undefined && !hasRecovery) return undefined;
  const specialDamage = Object.hasOwn(value, "criticalReduction") || Object.hasOwn(value, "fixedPhysicalDamageBonus");
  if (specialDamage && (!magicalWeapon || !Number.isSafeInteger(criticalReduction) || criticalReduction < 1
    || !Number.isSafeInteger(fixedPhysicalDamageBonus))) return undefined;
  if (!magicalWeapon && specialDamage) return undefined;
  const hasDefenseBonus = Object.hasOwn(value, "defenseBonus");
  if (hasDefenseBonus && (!magicalWeapon || !Number.isSafeInteger(defenseBonus) || defenseBonus < 1)) return undefined;
  if (Object.hasOwn(value, "combatStyleId")
    && (!hasDefenseBonus || typeof combatStyleId !== "string" || combatStyleId.trim() === "")) return undefined;
  return {
    scope, magicalWeapon, ...(element ? { element } : {}), physicalDamageBonus,
    ...(Object.hasOwn(value, "conditionalMagicalWeaponTypes")
      ? { conditionalMagicalWeaponTypes: conditionalMagicalWeaponTypes.map(type => type.trim()) }
      : {}),
    ...(Object.hasOwn(value, "conditionalBonus") ? {
      conditionalBonus: {
        types: conditionalBonus.types.map(type => type.trim()),
        accuracy: conditionalBonus.accuracy,
        physicalDamage: conditionalBonus.physicalDamage
      }
    } : {}),
    ...(hasRecovery ? { physicalDamageNature, recoverHpFromDamageDealt: true } : {}),
    ...(specialDamage ? { criticalReduction, fixedPhysicalDamageBonus } : {}),
    ...(hasDefenseBonus ? { defenseBonus } : {}),
    ...(Object.hasOwn(value, "combatStyleId") ? { combatStyleId: combatStyleId.trim() } : {})
  };
}
