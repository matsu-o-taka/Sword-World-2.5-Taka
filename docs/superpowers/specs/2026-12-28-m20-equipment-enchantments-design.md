# M20 — Equipment enchantments

## Goal and scope

Deliver the first group of M20 enchantments through the system's own `sw25Effect` engine. A cast changes how qualifying attacks are resolved for its duration; it does not rewrite an equipped Item. Review all 16 M20 catalogue rows against the printed entries before promoting any binding. Record rows that belong to another mechanic or need their own rules, as well as any genuine equipment enchantment missed by the audit.

The first implementation targets repeatable enchantments with a verified attack scope, weapon treatment, element, and damage adjustment. Include armour or individually targeted equipment in this delivery only if the review identifies a spell that fits the same mechanism without inventing scope or rules. Armour-specific defence, equipment creation, one-use triggers, and unrelated narrative effects are separate cases. For example, Create Golem creates a golem (CR II p. 134); Sacred Shield reduces incoming physical damage based on the attacker’s creature type (CR I p. 234), not on the armour worn.

## Approaches

- **Approved: structured enchantments in `sw25Effect`, resolved at attack time.** Reuse EffectService for validation, duration, stacking, cancellation, and relay. Read the actual attack and its weapon when applying the rules. This preserves existing equipment records and supports spells whose target is the character.
- **Automate every M20 variant in one delivery.** This would cover more entries immediately, but the audit mixes equipment treatment with creation and unrelated behaviours. Each distinct mechanic would still need its own rules, lifecycle, and tests.

## Verified starting examples

| Spell | Scope and mechanical change | Source |
|---|---|---|
| Enchant Weapon | The target's weapons become magical and gain +1 physical damage; no element added. | CR I p. 225 |
| Fire Weapon | Melee and ranged attacks treat the weapon as fire-type magical and add +2 physical damage. | CR I p. 227 |
| Icicle Weapon | Melee and ranged attacks treat the weapon as water/ice-type magical and add +3 physical damage. | CR II p. 136 |
| Heat Weapon | Only the caster's melee attacks receive fire-type magical weapon treatment and +2 physical damage. | CR II p. 151 |
| Sonic Weapon | Wind-type magical treatment; +2 physical damage and critical threshold −1 (minimum 8), or +4 damage instead for fixed-value characters. Promote only when both supported attack paths can honour the entry. | CR III p. 140 |
| Sacred Weapon | Target-dependent: +1 Accuracy, +2 physical damage and magical-weapon treatment against Barbarous or Undead. Defer conditional treatment until both Accuracy and damage can share the same target context. | CR I p. 234 |

## Effect and combat contract

- Introduce an optional, validated enchantment payload in `sw25Effect`. Keep existing effects readable and give effects without an enchantment their current behaviour. Store only structured rules from reviewed bindings and explicit GM declarations; do not infer mechanics from effect names or prose. Reuse existing numeric consumers only where they preserve the exact attack scope and cannot count the same bonus twice.
- Let a character-targeted spell follow the attacks named in its entry, including when a qualifying weapon is changed. Require an embedded Item identity only for a spell that targets that specific piece of equipment. Where the existing attack data cannot establish scope unambiguously, do not silently broaden the rule. Preserve the existing no-target cast convention.
- Keep magical-weapon treatment, attack element and physical/magical damage classification distinct. For the verified examples above, the damage remains physical. Carry the resolved attack context through existing chat and damage-application paths so element-sensitive rules can use it without re-resolving an old attack against newer effects. Display the applied treatment and source in the combat breakdown.
- Use the existing same-spell duration policy (CR I p. 172). Different spell names with the same element can accumulate, as can different non-elemental enchantments. A different temporary element requires acceptance or rejection of the replacement; rejection keeps the previous effect. A permanent weapon element can be enhanced by the same element but cannot be overridden by a different one (CR I pp. 172–173). Validate the choice in EffectService before changing effect state. Resolve permanent typing from the weapon used; do not store a temporary replacement on its Item. If the printed rules leave partially overlapping attack scopes ambiguous, record the case for adjudication before automating it.
- The inspector shows the effect's attack scope, element and treatment. The GM configurator uses the same validated payload and offers only supported fields. Expiring, removing or replacing an effect uses the existing engine lifecycle.

## Acceptance

- Classify all 16 candidate rows with document and printed page; promote only verified, structured bindings and synchronize the review ledger and fixture.
- Cover character and relevant monster/fixed-value paths, melee versus ranged scope, element compatibility and replacement, unchanged weapon data, resistance outcomes, expiry, GM authoring, and attacks without a target. Preserve existing non-enchanted damage behaviour.
- Use RED→GREEN tests and `npm run check`. Validate in the `kkk` test world with the system files in place **before** starting Foundry; verify that damage stays physical and that effect removal eliminates the bonus. Stop Foundry and restore test data afterward.
