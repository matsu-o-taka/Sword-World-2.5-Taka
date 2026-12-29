# Sacred Weapon + Vice Weapon — design

## Intent

Implement the mutually exclusive Divine weapon spells Sacred Weapon and Vice Weapon through the existing M20 `sw25Effect` equipment-enchantment path. The purpose is to make each spell's magical-weapon treatment and creature-type-conditioned attack bonuses work in the existing attack and damage flows, without adding duplicate M01/M04 modifiers or mutating weapon Items.

## Printed rules verified

| Spell | Rule represented | Source |
|---|---|---|
| Sacred Weapon | The target's melee and ranged attacks against Barbarous and Undead targets gain +1 Accuracy and +2 physical damage; those attacks count as magical-weapon attacks. | Core Rulebook I p. 234; Magus Arts p. 105 |
| Vice Weapon | The target's melee and ranged attacks are magical-weapon attacks; attacks against Undead and Humanoid targets gain +1 Accuracy and +2 physical damage. | Magus Arts p. 105 |
| Non-overlap | Sacred Weapon and Vice Weapon do not overlap; the target chooses whether to accept the newly cast spell or keep the existing spell. | Magus Arts p. 102 |

These are reviewed from the local source PDFs. The spell mechanics map currently has Sacred Weapon's M20 row unpromoted and has no M20 row for Vice Weapon. Their automatic M01/M04 rows are not approved behavior.

## Approaches considered

1. **Sacred Weapon alone.** Smallest first patch, but leaves the printed non-overlap with Vice Weapon unenforced and risks building data that must be redesigned when Vice Weapon is added.
2. **Selected: implement Sacred Weapon and Vice Weapon as a paired M20 slice.** Promote structured M20 bindings for both and model their shared non-overlap in the existing stacking lifecycle. This is the smallest source-faithful deliverable that handles their interaction.
3. **Generalize all creature-type weapon riders first.** More reusable, but expands scope to unrelated spells and does not improve the correctness of this paired feature enough to justify delaying it.

## Goals

- Add reviewed, structured M20 bindings for both spells; add the missing Vice Weapon M20 candidate to the source map and review ledger and regenerate generated data through the approved workflow.
- Carry their attack treatment in the existing validated equipment-enchantment payload.
- Apply +1 Accuracy and +2 physical damage only to attacks against each spell's printed target types.
- Treat Sacred Weapon attacks as magical only against its listed types; treat Vice Weapon melee and ranged attacks as magical as stated in its entry, while keeping their damage classification physical.
- Enforce their printed mutual non-overlap through `weaponEnchant` stacking: the target can accept the new effect and replace the old one, or reject it and retain the old effect.
- Preserve the current cast/resistance, effect duration, relay, removal, and attack/damage-card lifecycle.

## Non-goals

- Activating either spell's M01 or M04 automatic rows. M20 owns the implemented Accuracy and physical-damage bonuses so they cannot be applied twice.
- Sacred Aura's extension of Sacred spells to Daemons.
- Other weapon spells, armor/shield effects, or general weapon Item transformation.
- Changes to the standalone generic effect authoring vocabulary unless the existing validator requires a compatible, explicitly reviewed field; no generic authoring may silently invent target types.
- Item mutation, native ActiveEffects, dependencies, release, deployment, commit, or push.

## Behavior contract

### Structured binding and payload

- Bind each spell only after the printed M20 rule is source-reviewed and represented as closed structured fields.
- The payload must distinguish (a) unconditional magical treatment, (b) type-conditional magical treatment, and (c) conditional accuracy/physical-damage bonuses. It must remain valid under the existing strict M20 validator and EffectService lifecycle.
- Type IDs use the existing canonical creature-type matching path over `system.monsterType`, not ad hoc display-name matching. Blank/unknown target types do not match.
- Sacred Weapon's target-type set is Barbarous + Undead. Its magical treatment and +1 Accuracy/+2 physical damage apply only against those types.
- Vice Weapon's magical treatment applies to its melee/ranged weapon attacks; its +1 Accuracy/+2 physical damage apply only against Undead + Humanoid types.
- Both effects keep physical damage classification. Magical-weapon treatment is transported separately from damage nature, as with M20b.

### Attack and damage resolution

- Accuracy resolution consumes the active weapon-enchantment rider with the actual target Actor's type. The bonus is added once and attributed to the originating effect.
- Weapon damage resolution consumes the same target-type condition and adds +2 physical damage only for a matching target. It must preserve the current permanent-element compatibility and stacking behavior.
- Apply conditional Accuracy and damage in both character and monster attack flows, including passive/fixed Accuracy and fixed-value monster damage when the target is known. A monster/fixed-value damage roll may use an explicitly supplied `targetActorUuid`; it must not infer the target from ambient token selection.
- The character attack's Roll Damage button carries the UUID of the target selected for that original attack. Later target-selection changes do not retarget the button. When no target UUID is known, preserve the existing manual Roll Damage flow but apply no conditional bonuses.
- With no target UUID, Vice Weapon still marks melee/ranged weapon damage as magical-weapon damage; Sacred Weapon does not, because its treatment is type-conditional. Damage remains classified as physical in both cases.
- A damage card carries the selected damage nature and magical-weapon treatment needed when that card is applied; damage application must not reinterpret a previously rendered card from current attacker effects.
- Melee and ranged attacks qualify. Other or unknown attack kinds do not receive these riders.

### Mutual non-overlap

- Sacred Weapon and Vice Weapon are mutually exclusive on one target even though their elements may be absent and their creature-type lists differ.
- Casting either spell while the other is active uses the established stacking decision flow. Accepting replaces the conflicting effect as a whole; rejecting leaves the previous effect intact and creates no new one.
- Same-spell recasts retain existing `weaponEnchant` replacement and duration semantics.
- Other weapon enchantments continue to follow their existing stacking rules; the new pair conflict must not make unrelated, non-elemental enchantments replace each other.

### Cast lifecycle

- Both spells preserve their printed target, Optional resistance, MP cost, and duration from the canonical spell item. An all-resisted cast creates no effect.
- A target that rejects the stacking replacement keeps the old effect; an accepted replacement persists only the new spell's M20 payload.
- Effect removal ends the weapon behavior without changing Items.

## Constraints

- Promote only source-reviewed rows. Do not activate heuristic M01/M04 rows or copy their values into a second active path.
- Use `external-scripts/generate-spell-mechanics-catalog.mjs` followed by `external-scripts/snapshot-spell-mechanics-integrity.mjs`.
- Use TDD and run focused attack, damage, stacking, cast, schema/relay/catalogue tests plus `npm run check`.
- Interactive Foundry tests use temporary fixtures and restore them. No commit, release, push, or deployment without separate authorization.

## Open implementation decisions

- The builder may choose the smallest compatible payload field names, but the persisted shape must explicitly encode the conditional type set and must not infer the condition from spell names.
- Tests and implementation must use the existing type matcher and identify the target at both Accuracy and damage resolution. If the current chat-card transport cannot preserve that context safely, stop and revise this design rather than silently making the conditional bonus unconditional.
