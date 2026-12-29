import { resolveSw25BaseActor } from "./actor-identity.mjs";
import { isSw25DamageElementId, normalizeSw25DamageElement } from "./damage-elements.mjs";
import { SW25_EFFECT_SUBTYPE } from "../effects/effect-model.mjs";
import { normalizeSw25EquipmentEnchantment } from "../effects/equipment-enchantment-payload.mjs";
import { bindingsForSpell } from "./spell-mechanics-catalog.mjs";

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
export function resolveSw25EquipmentEnchantment({ actor, attackKind, permanentElement, fixedValue = false } = {}) {
  const normalized = normalizeSw25DamageElement(permanentElement);
  const permanent = isSw25DamageElementId(normalized) ? normalized : null;
  const result = { magicalWeapon: false, element: permanent, physicalDamageBonus: 0, criticalReduction: 0, sources: [] };
  if (attackKind !== "melee" && attackKind !== "ranged") return result;
  for (const { enchantment, name } of activeEnchantments(actor)) {
    if (enchantment.scope === "melee" && attackKind !== "melee") continue;
    if (enchantment.element && result.element && enchantment.element !== result.element) continue;
    result.magicalWeapon = true;
    result.element ??= enchantment.element ?? null;
    result.physicalDamageBonus += fixedValue
      ? enchantment.fixedPhysicalDamageBonus ?? enchantment.physicalDamageBonus
      : enchantment.physicalDamageBonus;
    if (!fixedValue) result.criticalReduction += enchantment.criticalReduction ?? 0;
    result.sources.push(name);
  }
  return result;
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
  return normalizeSw25EquipmentEnchantment(binding.params) ?? null;
}
