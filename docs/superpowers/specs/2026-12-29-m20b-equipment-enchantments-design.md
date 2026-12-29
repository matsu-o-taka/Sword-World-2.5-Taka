# M20b — Weapon enchantment extensions

## Intent and scope

Continue M20 through the existing `sw25Effect` equipment-enchantment path. Add verified support for Effect Weapon, Poisonous Attacker, Dull Weapon, and Daemon's Arm, including their required cast-time choice, damage treatment, attack scope, and Defense rider. Preserve the existing duration, stacking, cancellation, relay, and effect-removal lifecycle; never mutate an equipped Item.

The printed entries are verified against:

| Spell | Printed rule | Source |
|---|---|---|
| Effect Weapon | Melee and ranged attacks use a magical weapon and gain +1 physical damage; the caster must choose fire, water/ice, earth, wind, or lightning when casting. | CR I p. 244 |
| Poisonous Attacker | Melee and ranged attacks use a poison-type magical weapon and gain +5 physical damage. | Monstrous Lore p. 25 |
| Dull Weapon | Melee and ranged attacks deal 4 less physical damage; it does not make the weapon magical or add an element. | CR I p. 219 |
| Daemon's Arm | Melee and ranged attacks use an energy-type magical weapon, gain +2 physical damage, and the wielder gains +2 Defense. If the caster has multiple sections, one section may be chosen. | Monstrous Lore p. 40 |

General same-name duration and elemental replacement rules remain those already implemented from CR I pp. 172–173. Daemon's Arm's section-selection clause applies when its caster has multiple sections; do not infer a section from another combat row.

## Approaches

- **Selected: extend the existing structured `sw25Effect` path.** Extend its validated payload/resolver, route Effect Weapon's mandatory choice through a pre-cost cast declaration, and carry Daemon's Arm's Defense rider in that same effect. Resolve the rider at the existing incoming-Defense boundary, with an explicit monster-section identity where the printed rule allows section selection. This reuses the established lifecycle without treating section-specific Defense as an actor-wide modifier.
- Mutate the equipped weapon Item. Rejected because the existing design deliberately keeps temporary spell effects on `sw25Effect`; mutation would outlive or diverge from the effect lifecycle.
- Add each spell as an independent name-based special case. Rejected because it bypasses structured binding review, duplicates combat logic, and makes the GM configurator and inspector disagree with cast behavior.

## Payload and behavior contract

- Keep one normalized equipment-enchantment payload. It must support a signed integral physical damage adjustment, optional element, and optional magical-weapon treatment. Dull Weapon is explicitly non-magical and has no element; it still applies its −4 adjustment to qualifying attacks.
- Effect Weapon's binding records its required closed set of five elements. The caster chooses exactly one before MP is spent and before any roll. Canceling the choice cancels the cast without payment. The selected value is validated against that binding and persisted as the normal singular `element` payload.
- Poisonous Attacker uses `element: "poison"` and +5. Its existing M04 automatic +5 and M05 condition rows remain unpromoted; neither is added to the effect, avoiding double damage or an unsupported extra condition.
- Daemon's Arm uses `element: "energy"`, +2 physical damage, and a +2 Defense rider in the same `sw25Effect`. Its numeric damage is owned only by the enchantment payload; do not also add an M04 damage change. Defense must affect the character's incoming physical-damage reduction, or only the selected monster combat section when the caster has multiple sections. Add a validated cast-time section identity to the effect for that monster case; never silently apply it to every section or guess the first section. A one-section monster needs no choice and the effect is scoped to its sole section.
- GM Generic Effect authoring and the effect inspector must support the expanded payload and show the Defense rider. Generic actor-wide Defense authoring must not invent a monster section. Invalid fields and unsupported combinations fail closed.
- No element or magical-weapon treatment changes damage classification: all four weapon damage adjustments remain physical. Existing enchantments, stale damage cards, targetless cast conventions, and legacy effects without the optional payload retain their current behavior.

## Goals and non-goals

**Goals**
- Promote only these four M20 rows with structured, source-cited bindings; add Dull Weapon to the source map and ledger as a new M20 candidate before running the approved generator and integrity snapshot workflow.
- Carry choices and riders through normal cast and EffectService paths and expose them in GM authoring/inspection.
- Verify melee/ranged scope, negative damage adjustment, element choice/replacement, Defense application, section scoping, persistence, and removal.

**Non-goals**
- Sacred Weapon, Vampiric Weapon, Balance Weapon, other M20 rows, armor enchantments, item transformations, item flags, or any M22/M24 work.
- Promoting Poisonous Attacker's M04/M05 rows or adding any effect beyond the printed M20 rules above.
- Native ActiveEffects, Item mutation, external content dependencies, compatibility changes, commits, release, or deployment.

## Constraints

- Keep changes in `modules/sw25-taka/` plus the authorized workspace review ledger/report paths.
- Use only the printed sources and citations listed above; review-ledger promotion is the only activation path. Regenerate catalog/bindings with `external-scripts/generate-spell-mechanics-catalog.mjs`, then regenerate `scripts/fixtures/spell-mechanics-integrity.json` with `external-scripts/snapshot-spell-mechanics-integrity.mjs`.
- Extend the GM Generic Effect configurator in this phase because it exposes new payload behavior.
- Follow RED→GREEN tests for each behavior. `npm run check` and focused tests must pass before completion. Do not commit, publish, release, or deploy without separate authorization.
