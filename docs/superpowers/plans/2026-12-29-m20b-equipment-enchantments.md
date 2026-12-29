# M20b Equipment Enchantments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Work through the checkboxes in order.

**Goal:** Add verified cast, combat, and GM-authoring support for Effect Weapon, Poisonous Attacker, Dull Weapon, and Daemon's Arm using the existing `sw25Effect` lifecycle.

**Architecture:** Extend the shared equipment-enchantment payload and resolver. Effect Weapon choices and Daemon's Arm section selection are declared before payment and carried in the same effect; Defense is resolved for the recipient or selected monster section. Keep damage physical and do not mutate Items.

**Tech Stack:** Foundry VTT v14, ES modules, Node 24 `node:assert/strict`, PowerShell and CDP in test world `kkk`.

**Spec:** `docs/superpowers/specs/2026-12-29-m20b-equipment-enchantments-design.md`.

## Global Constraints

- Add Dull Weapon to the source map and review ledger; promote only printed, structured rules and use the generator/snapshot sequence.
- Poisonous Attacker's M04/M05 rows remain unpromoted; do not duplicate +5 or add an unverified condition.
- Use the `sw25Effect` engine, not native ActiveEffects; do not mutate equipped Items.
- Extend the GM Generic Effect configurator in this phase.
- Use RED→GREEN tests per behavior; run focused suites and `npm run check`.
- No commit, release, or deployment without separate authorization. Reports belong in `reports/sw25-taka/`.

## Review Focus

1. **Effect Weapon choice is missing, invalid, or canceled:** no MP is spent and no effect is created; a valid choice persists only one of the five printed elements. Test in Tasks 4 and 7.
2. **Dull Weapon has a negative adjustment but no magical treatment:** melee/ranged damage decreases by 4 and remains physical, non-magical, and elementless. Test in Task 5.
3. **Poisonous Attacker +5 is duplicated by M04:** the M20 payload adds +5 exactly once and no generic M04 +5 change is attached. Test in Tasks 1, 4, and 5.
4. **Daemon's Arm defense leaks across monster sections:** only the explicitly selected section receives +2 Defense; no arbitrary first-section fallback occurs. Test in Tasks 4 and 5.
5. **Old effects or frozen damage cards are reinterpreted:** existing payload-less effects keep behavior, and already-rendered cards carry the treatment/section data needed without rereading current attacker effects. Test in Task 5.

## File ownership and task order

- `reports/sw25-taka/2026-11-28-spell-mechanics-map.json` and `2026-11-28-spell-mechanics-review-ledger.json` are source/review inputs; the generator writes module catalog and bindings; the snapshot script writes the integrity fixture.
- `module/effects/equipment-enchantment-payload.mjs` owns strict payload normalization. `effect-model.mjs`, `effect-repair.mjs`, `effect-service.mjs`, `effect-relay.mjs`, and stacking code preserve it through the existing lifecycle.
- `module/rules/equipment-enchantments.mjs` owns binding access, combat resolution, selected section matching, and Defense rider lookup. `spell-cast.mjs` declares cast-time choices and persists selected values.
- `weapon-roll.mjs`, `damage-application.mjs`, and `actor-sheet.mjs` consume the effect for attacks, incoming Defense, and displayed Defense. `monster-sheet.mjs` passes the concrete combat-style identity.
- The Generic Effect UI/configurator and inspector expose only validated M20 fields.

### Task 1: Promote the four source-reviewed bindings

**Files:** `reports/sw25-taka/2026-11-28-spell-mechanics-map.json`, `reports/sw25-taka/2026-11-28-spell-mechanics-review-ledger.json`, `module/data/spell-mechanics-bindings.json`, `module/data/spell-mechanics-catalog.json`, `scripts/fixtures/spell-mechanics-integrity.json`, `scripts/spell-mechanics-catalog.test.mjs`.

**Interfaces:** M20 binding params are:
- Effect Weapon: `{ scope:"weapon", magicalWeapon:true, physicalDamageBonus:1, elementOptions:["fire","water-ice","earth","wind","lightning"] }`.
- Poisonous Attacker: `{ scope:"weapon", magicalWeapon:true, element:"poison", physicalDamageBonus:5 }`.
- Dull Weapon: `{ scope:"weapon", magicalWeapon:false, physicalDamageBonus:-4 }`.
- Daemon's Arm: `{ scope:"weapon", magicalWeapon:true, element:"energy", physicalDamageBonus:2, defenseBonus:2 }`.

- [ ] Add failing catalogue assertions for all four exact parameter shapes, citations, `rule-validated` state and non-provisional status; assert Poisonous Attacker M04/M05 remain `auto`, and Dull Weapon is included in M20.
- [ ] Run `node scripts/spell-mechanics-catalog.test.mjs`; confirm RED for the missing Dull Weapon row and structured M20 params.
- [ ] Add Dull Weapon to the map's M20 candidate list and add reviewed rows/citations for all four to the external ledger. Do not edit generated binding/catalog/fixture by hand.
- [ ] Run `node external-scripts/generate-spell-mechanics-catalog.mjs`, then `node external-scripts/snapshot-spell-mechanics-integrity.mjs`.
- [ ] Run the catalogue suite and `npm run check`; confirm GREEN and that M04/M05 rows remain unpromoted.

### Task 2: Expand the strict payload schema

**Files:** `module/effects/equipment-enchantment-payload.mjs`, `module/effects/effect-model.mjs`, `module/effects/effect-repair.mjs`, `module/effects/effect-service.mjs`, `module/effects/effect-relay.mjs`, `scripts/effects-schema.test.mjs`, `scripts/effects-relay.test.mjs`.

**Consumes:** Task 1's four M20 binding shapes.
**Produces:** `normalizeSw25EquipmentEnchantment(value)` accepts the existing payloads plus `magicalWeapon:false`, signed integral `physicalDamageBonus`, optional `defenseBonus` (integer), and optional `combatStyleId` (non-empty string). `elementOptions` is binding metadata, never persisted payload. Unknown keys and invalid combinations return `undefined`; absent remains `null`.

- [ ] Add failing schema and relay tests for a non-magical −4 payload, optional +2 Defense and selected section ID, rejecting malformed IDs, wrong element, unknown fields, and malformed combinations.
- [ ] Run `node scripts/effects-schema.test.mjs` and `node scripts/effects-relay.test.mjs`; confirm expected RED.
- [ ] Implement the expanded closed payload vocabulary and preserve strict validation through schema, repair, EffectService and relay.
- [ ] Rerun both suites and `node scripts/effects-effect-model.test.mjs`; confirm GREEN.

### Task 3: Preserve stacking and resolve weapon/Defense effects

**Files:** `module/effects/stacking-resolver.mjs`, `module/rules/equipment-enchantments.mjs`, `scripts/effects-stacking.test.mjs`, `scripts/weapon-damage.test.mjs`, `scripts/monster-damage.test.mjs`.

**Consumes:** Task 2's normalized payload.
**Produces:** `resolveSw25EquipmentEnchantment({ actor, attackKind, permanentElement, fixedValue=false, combatStyleId=null })` returns the existing result plus `defenseBonus` and source names; add `sw25EquipmentDefenseBonus(actor, combatStyleId=null)` for a target's incoming-Defense calculation. A scoped section payload matches only that exact style ID; an unscoped payload applies to the whole character.

- [ ] Add failing stacking tests proving same-family Dull Weapon substitutes, non-elemental Dull Weapon accumulates with elemental enchantments, and different elemental enchantments retain existing replacement rules.
- [ ] Add failing resolver tests for Effect/Poison/Daemon weapon payloads, Dull Weapon's −4 with `magicalWeapon:false`, permanent-element compatibility, disabled effects, and exact section matching for Defense.
- [ ] Run the focused stacking/weapon/monster suites and confirm expected RED.
- [ ] Implement the smallest resolver and stacking changes while preserving existing behavior and treating an unknown attack kind or unmatched section conservatively.
- [ ] Rerun the three focused suites; confirm GREEN.

### Task 4: Add pre-cost cast declarations and persistence

**Files:** `module/rules/spell-cast.mjs`, `module/rules/equipment-enchantments.mjs`, `scripts/spell-cast.test.mjs`.

**Consumes:** Task 1 bindings and Task 3's payload/resolver contract.
**Produces:** Binding-driven choice helpers that return allowed element choices or the valid combat sections for Daemon's Arm; cast context passes the selected normalized payload and section identity through all supported cast modalities.

- [ ] Add failing tests that Effect Weapon accepts each allowed element, rejects an invalid selection, and cancellation returns before MP payment/effect creation.
- [ ] Add failing Daemon's Arm tests for one-section automatic scope, multiple-section pre-cost selection, cancellation without MP cost, and persistence of the selected section ID.
- [ ] Run `node scripts/spell-cast.test.mjs`; confirm expected RED.
- [ ] Consult the local Foundry v14 `DialogV2` API docs before adding or extending the choice dialog. Implement declarations through the cast's existing injectable dialog seams, before cost settlement.
- [ ] Pass the selected payload into persistent effect creation without attaching M04 duplicate damage changes; preserve normal printed durations and target resistance behavior.
- [ ] Rerun cast and catalogue suites; confirm GREEN.

### Task 5: Apply and display damage and Defense

**Files:** `module/rules/weapon-roll.mjs`, `module/actor/monster-sheet.mjs`, `module/combat/damage-application.mjs`, `module/actor/actor-sheet.mjs`, `scripts/weapon-damage.test.mjs`, `scripts/monster-damage.test.mjs`, `scripts/damage-application.test.mjs`, `scripts/monster-sheet-data.test.mjs`.

**Consumes:** Task 3's resolver and Task 4's persisted choices.
**Produces:** Weapon and monster damage cards continue to carry physical classification plus optional element/magical-weapon treatment. Incoming damage applies Daemon's Arm Defense to the character or selected monster section and never to other sections.

- [ ] Add failing entry-point tests for Effect Weapon's chosen element and +1, Poisonous Attacker's poison and +5 exactly once, Dull Weapon's −4 without magical treatment, and Daemon's Arm energy/+2 plus Defense +2.
- [ ] Add failing tests for monster section-specific Defense, character Defense display, no item mutation, and frozen damage cards remaining self-contained if the effect is removed before application.
- [ ] Run the focused suites and confirm expected RED.
- [ ] Implement combat and Defense consumption using captured attack/section context; do not reread attacker effects when applying an already-rendered card.
- [ ] Rerun the weapon, monster, damage-application, and sheet-data suites; confirm GREEN.

### Task 6: Extend GM Generic Effect authoring and inspection

**Files:** `module/effects/configured-effect.mjs`, `module/effects/effect-configurator.mjs`, `module/effects/effects-tab.mjs`, `module/ui/effects.mjs`, `templates/apps/effects.hbs`, `templates/apps/effect-inspector.hbs`, `scripts/effects-configurator.test.mjs`, `scripts/effects-schema.test.mjs`.

**Consumes:** Task 2's validator and Task 3's effect contract.
**Produces:** Generic Effect authoring can create a valid non-magical negative adjustment and a Defense rider; the inspector describes scope, treatment, element, physical adjustment, Defense, and any selected section.

- [ ] Add failing tests for valid Dull Weapon and Daemon's Arm authoring/round-trip, invalid elements and section IDs, and unchanged empty-form shape.
- [ ] Run configurator/schema suites and confirm expected RED.
- [ ] Implement form serialization and inspection through the same payload validator; keep binding-only `elementOptions` out of generic persisted payloads.
- [ ] Rerun both suites and `npm run check`; confirm GREEN.

### Task 7: Validate end-to-end and document M20b

**Files:** `reports/sw25-taka/2026-12-29-m20b-binding-review.md`, `reports/sw25-taka/2026-12-29-m20b-live.md`, workspace `temp/sw25-cdp/m20b-*.js`, `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md`.

- [ ] Run all focused tests, `node scripts/no-external-compendium-dependency.test.mjs`, `npm run check`, and `git diff --check`; require exit 0.
- [ ] Cold-start the test world only with the user-approved local test build in place. Verify each spell's real cast, treatment, physical damage classification, effect lifecycle, Defense rider and section isolation; use temporary fixtures only and restore them afterward.
- [ ] Record printed-page review and live evidence under workspace reports; update the master plan only for M20b behavior actually verified. Leave Foundry stopped unless the user asks otherwise.
- [ ] Confirm no external dependencies, Item mutations, unrelated changes, commits, release, or deployment.
