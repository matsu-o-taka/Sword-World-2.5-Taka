import { resolveSw25BaseActor } from "./actor-identity.mjs";
import { isSw25DamageElementId, normalizeSw25DamageElement } from "./damage-elements.mjs";
import { SW25_EFFECT_SUBTYPE } from "../effects/effect-model.mjs";
import { normalizeSw25EquipmentEnchantment } from "../effects/equipment-enchantment-payload.mjs";
import { bindingsForSpell } from "./spell-mechanics-catalog.mjs";
import { sw25CreatureTypeMatches } from "./spell-riders.mjs";

function activeEnchantments(actor) {
  const entries = [];
  for (const effect of resolveSw25BaseActor(actor)?.effects ?? []) {
    if (effect.type !== SW25_EFFECT_SUBTYPE || effect.disabled === true || effect.active === false) continue;
    const enchantment = normalizeSw25EquipmentEnchantment(effect.system?.equipmentEnchantment);
    if (enchantment) entries.push({ enchantment, name: effect.name ?? effect.system.family });
  }
  return entries;
}

/**
 * CR I pp. 172–173: a permanent element excludes an incompatible temporary
 * effect in full. Different spells of the same type add their bonuses.
 */
export function resolveSw25EquipmentEnchantment({ actor, attackKind, permanentElement, fixedValue = false, combatStyleId = null, targetActor = null } = {}) {
  const normalized = normalizeSw25DamageElement(permanentElement);
  const permanent = isSw25DamageElementId(normalized) ? normalized : null;
  const result = {
    magicalWeapon: false, element: permanent, physicalDamageBonus: 0, accuracyBonus: 0,
    accuracySources: [], criticalReduction: 0, defenseBonus: 0, sources: []
  };
  if (attackKind !== "melee" && attackKind !== "ranged") return result;
  for (const { enchantment, name } of activeEnchantments(actor)) {
    if (enchantment.scope === "melee" && attackKind !== "melee") continue;
    if (enchantment.combatStyleId
      && (typeof combatStyleId !== "string" || enchantment.combatStyleId !== combatStyleId)) continue;
    if (enchantment.element && result.element && enchantment.element !== result.element) continue;
    const conditionalMagicMatches = sw25CreatureTypeMatches(
      targetActor?.system?.monsterType, enchantment.conditionalMagicalWeaponTypes
    );
    const conditionalBonusMatches = sw25CreatureTypeMatches(
      targetActor?.system?.monsterType, enchantment.conditionalBonus?.types
    );
    if (enchantment.magicalWeapon || conditionalMagicMatches) {
      result.magicalWeapon = true;
      result.element ??= enchantment.element ?? null;
    }
    result.physicalDamageBonus += fixedValue
      ? enchantment.fixedPhysicalDamageBonus ?? enchantment.physicalDamageBonus
      : enchantment.physicalDamageBonus;
    if (conditionalBonusMatches) {
      result.accuracyBonus += enchantment.conditionalBonus.accuracy;
      result.physicalDamageBonus += enchantment.conditionalBonus.physicalDamage;
      if (enchantment.conditionalBonus.accuracy !== 0) {
        result.accuracySources.push({ name, value: enchantment.conditionalBonus.accuracy });
      }
    }
    if (!fixedValue) result.criticalReduction += enchantment.criticalReduction ?? 0;
    result.defenseBonus += enchantment.defenseBonus ?? 0;
    if (!enchantment.conditionalMagicalWeaponTypes && !enchantment.conditionalBonus
      || enchantment.magicalWeapon || conditionalMagicMatches || conditionalBonusMatches
      || enchantment.physicalDamageBonus !== 0 || enchantment.defenseBonus) result.sources.push(name);
  }
  return result;
}

/**
 * Defense rider from active equipment enchantments, scoped to a concrete
 * monster combat row when the cast declared one. Unscoped effects apply to
 * the whole Actor (the character case and explicit GM-authored effects).
 */
export function sw25EquipmentDefenseBonus(actor, combatStyleId = null) {
  return activeEnchantments(actor).reduce((total, { enchantment }) => {
    if (!enchantment.defenseBonus) return total;
    if (enchantment.combatStyleId
      && (typeof combatStyleId !== "string" || enchantment.combatStyleId !== combatStyleId)) return total;
    return total + enchantment.defenseBonus;
  }, 0);
}

/**
 * Only ask when an enchantment needs an attack kind that the current roll
 * cannot establish. Dismissal leaves the normal damage roll available.
 */
export async function declareSw25EnchantedAttackKind(actor, knownKind) {
  if (knownKind === "melee" || knownKind === "ranged") return knownKind;
  if (!activeEnchantments(actor).length) return null;
  const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
  if (typeof DialogV2?.wait !== "function") return null;
  const answer = await DialogV2.wait({
    window: { title: "Weapon enchantments — attack type" },
    content: "<p>Choose the type of this attack to apply matching weapon enchantments.</p>",
    rejectClose: false,
    buttons: [
      { action: "melee", label: "Melee" },
      { action: "ranged", label: "Ranged" },
      { action: "none", label: "Other / no enchantment" }
    ]
  });
  return answer === "melee" || answer === "ranged" ? answer : null;
}

/**
 * The rule-validated M20 equipment-enchantment payload of a spell, or null.
 *
 * Only bindings promoted to `rule-validated` in the review ledger qualify
 * (an "auto"/"reviewed" binding never activates behavior). The returned
 * payload is the normalized echo of the binding's curated params — a fresh
 * plain object, so embedding it into an application payload cannot mutate
 * the frozen catalogue. The rule citation stays curated provenance and is
 * never payload data.
 * @param {object|string} spell - Spell item or authored spell name
 *   (canonicalized exactly like the cast flow, leading ⏩/△ stripped).
 * @returns {object|null} `{ scope, magicalWeapon, element?, physicalDamageBonus,
 *   criticalReduction?, fixedPhysicalDamageBonus? }`, or null.
 */
export function sw25SpellEquipmentEnchantment(spell) {
  const name = typeof spell === "string" ? spell : spell?.name;
  const mechanics = bindingsForSpell(name)?.mechanics;
  const binding = Array.isArray(mechanics) ? mechanics.find(row => row?.id === "M20") : null;
  if (!binding || binding.reviewState !== "rule-validated") return null;
  const { elementOptions: _elementOptions, ...payload } = binding.params ?? {};
  return normalizeSw25EquipmentEnchantment(payload) ?? null;
}

/**
 * Cast-time declaration metadata for a reviewed M20 binding. Metadata is
 * binding-only: it is never part of the persisted equipment payload.
 */
export function sw25SpellEquipmentEnchantmentChoices(spell) {
  const name = typeof spell === "string" ? spell : spell?.name;
  const mechanics = bindingsForSpell(name)?.mechanics;
  const binding = Array.isArray(mechanics) ? mechanics.find(row => row?.id === "M20") : null;
  if (!binding || binding.reviewState !== "rule-validated") return null;
  const options = binding.params?.elementOptions;
  return Array.isArray(options) && options.length > 0
    ? [...options]
    : null;
}

/**
 * Return the caster's selectable monster combat sections using their stable
 * stored row IDs. Rows without IDs receive the same deterministic fallback
 * IDs used by the monster-sheet section-choice helper.
 */
export function sw25EquipmentEnchantmentSections(actor) {
  const rows = actor?.system?.combatStyles;
  if (!Array.isArray(rows)) return [];
  const used = new Set();
  return rows.map((row, index) => {
    const raw = typeof row?.id === "string" && row.id.trim() ? row.id.trim() : `cs-${index + 1}`;
    let id = raw;
    let suffix = 2;
    while (used.has(id)) id = `${raw}-${suffix++}`;
    used.add(id);
    const name = String(row?.section || row?.sectionLabel || row?.style || `Section ${index + 1}`).trim();
    return { id, name };
  });
}
