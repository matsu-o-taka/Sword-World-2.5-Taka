# M20c — Balance Weapon design

## Intent

Implement Balance Weapon through the existing M20 `sw25Effect` equipment-enchantment path. Balance Weapon applies the printed `[Dull Weapon]` treatment to one target and `[Enchant Weapon]` to a second, distinct target, with linked resistance: if the `[Dull Weapon]` target becomes ineffective through its Willpower resistance check, `[Enchant Weapon]` is also ineffective. Each target receives only its own reviewed payload; no weapon Item is mutated.

## Printed rules verified

| Rule | Printed effect | Source |
|---|---|---|
| Balance Weapon | MP2, Target `1+1 Characters`, Range `2(30m)`, Duration 3 minutes (18 rounds), Resistance Neg. Applies `[Dull Weapon]` to one target and `[Enchant Weapon]` to another target. If `[Dull Weapon]` is ineffective due to the target's Willpower check, `[Enchant Weapon]` is also ineffective. | Magus Arts p. 96 |
| Dull Weapon | Reduces the target's melee and ranged physical damage by 4; does not make the weapon magical or add an element. | CR I p. 219 |
| Enchant Weapon | The target's melee and ranged attacks count as magical-weapon attacks and deal +1 physical damage; adds no element. | CR I p. 225 |

The printed Balance Weapon text names `[Dull Weapon]`; the wiki's `[Blunt Weapon]` wording is not the source reading. Dull Weapon and Enchant Weapon M20 rows are already rule-validated; Balance Weapon M20 is promoted by this increment. Its automatic M01/M04 rows remain `auto` and inert so the paired payload cannot be applied twice.

## Approaches considered

1. **Selected: a paired M20 binding plus a pre-cost two-target declaration.** Keep the existing single-payload vocabulary for each target and add binding-only pair metadata. The cast flow declares which selected target receives Dull Weapon before MP is spent, resolves the Dull target's resistance first, gates the Enchant target on that result, and passes a per-target payload into the existing `sw25Effect` application path.
2. Apply the same payload to every selected target. Rejected: the printed spell gives different effects to the two targets and the M20 validator is deliberately closed to single-treatment payloads.
3. Add a name-specific Balance Weapon branch outside the binding/ledger workflow. Rejected: it bypasses binding review and duplicates the M20 engine.

## Behavior contract

### Binding and payloads

- Balance Weapon M20 is `rule-validated`, non-provisional, with citation starting `Magus Arts p. 96`. Its params are exactly:
  `{ pair: { dull: { scope: "weapon", magicalWeapon: false, physicalDamageBonus: -4 }, enchant: { scope: "weapon", magicalWeapon: true, physicalDamageBonus: 1 } } }`.
- The `pair` metadata is binding-only. The existing single-payload accessor returns `null` for Balance Weapon; a new pair accessor returns the two normalized payloads or `null`. Neither payload nor any binding metadata is persisted outside the normal `equipmentEnchantment` field.
- On the Dull target the effect persists only the Dull payload; on the Enchant target it persists only the Enchant payload. The spell's normal printed duration, family, casting class, cast id, and effect lifecycle are unchanged. The M01/M04 rows remain inert.

### Target declaration and cancellation

- Balance Weapon requires exactly two distinct selected target Actors. Missing, single, duplicate-actor, or extra targets block the cast before any MP is spent, roll is made, dialog opens, or card is posted.
- With exactly two distinct targets, a pre-cost declaration through the existing `declareEquipmentEnchantment` dialog seam identifies which target receives Dull Weapon; the other target receives Enchant Weapon. The default `DialogV2` dialog lists both targets and defaults to the first selected target for Dull Weapon.
- Cancelling the declaration or returning a selection that is not one of the two candidate target UUIDs cancels the cast with no MP spent, no check roll, no effects, and no cast card.
- The declared role assignment is preserved through cost validation and target resolution; the declaration order is `[dullTarget, enchantTarget]`.

### Linked resistance and effects

- Both targets use the spell's printed Resistance Neg resolution against the cast's shared SV. The Dull target is resolved first.
- If the Dull target's resistance is successful (or it is otherwise ineffective) due to its Willpower check, the Enchant target receives no separate resistance roll and no effect; the cast card reports the Enchant result as also ineffective because Dull Weapon was ineffective.
- If the Dull target is affected, the Enchant target resolves its own Neg resistance. If the Enchant target resists, only the Dull target receives its effect; the Enchant target's failure never cancels the Dull effect.
- If both targets are affected, each receives exactly its own payload. Resisted or gated targets receive nothing. Same-family recasting and EffectService removal follow the existing duration/stacking/removal behavior.

### Non-goals

- Activating Balance Weapon's M01/M04 auto rows or either nested spell's auto rows.
- Other M20 spells, armour enchantments, generic effect configurator changes beyond the already-supported single payloads, item mutation, native ActiveEffects, external dependencies, commits, release, or deployment.

## Constraints

- Keep changes in `modules/sw25-taka/` plus the authorized workspace review ledger/report paths.
- Promote only the source-reviewed Balance Weapon M20 ledger row; regenerate with `external-scripts/generate-spell-mechanics-catalog.mjs` then `external-scripts/snapshot-spell-mechanics-integrity.mjs`; never hand-edit generated bindings/catalog/fixture.
- Follow RED→GREEN tests for each behavior. Run focused suites and `npm run check` before completion.
- Interactive Foundry validation, if performed, uses temporary fixtures and restores the original installation. No commit, push, release, or deployment without separate authorization.
