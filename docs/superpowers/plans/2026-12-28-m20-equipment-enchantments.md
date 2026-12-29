# M20 Equipment Enchantments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans, inline, per the project's standing execution choice. Work through the checkboxes in order.

**Goal:** Deliver the first group of M20 enchantments, with verified spell bindings, visible combat breakdowns and the normal `sw25Effect` lifecycle.

**Architecture:** EffectService owns the enchantment payload, its validation and replacement. Combat resolves applicable active effects against the actual attack and carries the resulting element and weapon treatment separately from the damage classification. The spell application and GM configurator share the same validated representation.

**Tech Stack:** Foundry VTT v14, ES modules, Node 24 `node:assert/strict`, PowerShell and CDP in test world `kkk`.

**Spec:** `docs/superpowers/specs/2026-12-28-m20-equipment-enchantments-design.md`.

## Global Constraints

- Start implementation on a feature branch; preserve any existing workspace changes. Commit task paths only if authorized; merge, push, release and production deployment require separate authorization.
- Additive `sw25Effect` schema only; no native effect implementation, Item mutations, compendium writes, compatibility bumps, external content dependency, or edits to `scripts/check.mjs`.
- Use only verified structured bindings to automate spells. Cite printed pages. If the printed rules leave partially overlapping attack scopes ambiguous, record the case for adjudication before automating it.
- Character-targeted effects follow qualifying attacks on that character. An embedded Item identity is only appropriate for a spell that actually targets a specific piece. Do not invent armour, creation, or one-use rules.
- Preserve the no-target cast convention, existing damage handling and permissions. Existing effects with no payload must keep their behaviour. Follow the shared Foundry v14 documentation for any UI/API changes.
- RED→GREEN per behavioural task; `npm run check` before any authorized commit. Reports live under `reports/sw25-taka/` outside the repository. Use a cold start with the local test files in place before live validation.

## Review Focus

1. A permanently fire-typed weapon ignores an ice enchantment, including its bonus; switching to an ordinary weapon lets the character effect apply there (Tasks 3 and 4).
2. Declined, cancelled, or stale replacement leaves the original effect and its duration intact (Task 3).
3. Melee-only Heat Weapon never leaks into ranged or unclassified attacks; monster sections do not inherit another section’s classification (Task 4).
4. An already rolled Fire Weapon damage card still applies physical, fire-type damage after the effect expires (Task 4).
5. Unknown keys or unsupported scopes in GM forms, drag payloads and player relay requests never alter existing effects (Tasks 2, 3 and 6).

## File ownership and task order

- `module/rules/equipment-enchantments.mjs`: reviewed bindings, combat resolution and attack-context contracts.
- `module/effects/equipment-enchantment-payload.mjs`: shared strict validation; `effect-model.mjs`, `effect-repair.mjs`, `effect-service.mjs` and `effect-relay.mjs` own persistence and authorization.
- `module/rules/weapon-roll.mjs`, `module/actor/monster-sheet.mjs`, and `module/combat/damage-application.mjs`: consume the resolved context through normal combat entry points.
- `module/rules/spell-cast.mjs`: cast application; `module/effects/configured-effect.mjs`, `module/effects/effect-configurator.mjs`, `module/ui/effects.mjs`, and the Effects templates: GM authoring and inspection.

### Task 1: Audit and prepare structured bindings

**Files:** `module/data/spell-mechanics-bindings.json`, `module/data/spell-mechanics-catalog.json`, `scripts/fixtures/spell-mechanics-integrity.json`, `scripts/spell-mechanics-catalog.test.mjs`, and workspace reports `reports/sw25-taka/2026-11-28-spell-mechanics-review-ledger.json` and `reports/sw25-taka/2026-12-28-m20-binding-review.md`.

**Produces:** M20 params `{ scope: "weapon"|"melee", magicalWeapon: true, element?: string, physicalDamageBonus: integer, criticalReduction?: integer, fixedPhysicalDamageBonus?: integer }`. `weapon` means a qualifying melee or ranged attack. The optional critical and fixed-value fields travel together for Sonic Weapon.

- [ ] Record printed entry and disposition for every one of the 16 audit rows. Check spell name, actual target, attack scope, duration and stacking against CR I pp. 172–173; list any additional equipment spells found separately. Do not promote Create Golem or add Sacred Shield as an armour modifier.
- [ ] Add failing catalogue assertions for the intended first set: Enchant Weapon → `weapon`, no element, +1; Fire Weapon → `weapon`, `fire`, +2; Icicle Weapon → `weapon`, `water-ice`, +3; Heat Weapon → `melee`, `fire`, +2. Assert source citations match the spec and unstructured entries never qualify. Prepare Sonic Weapon’s verified data (`weapon`, `wind`, +2, reduction 1, fixed +4) but do not promote it until Task 5 proves both paths. Record Sacred Weapon’s conditional Accuracy/damage as deferred.
- [ ] Run `node scripts/spell-mechanics-catalog.test.mjs` and observe missing structured bindings (RED).
- [ ] Add verified rows, declare the matching catalogue params, and synchronize the integrity fixture and external review ledger through the established catalogue workflow. Preserve unrelated rows and their provenance.
- [ ] Rerun the catalogue suite and `npm run check` (GREEN). If authorized, commit only the repository data and test paths.

### Task 2: Validate and persist the payload

**Files:** new `module/effects/equipment-enchantment-payload.mjs`; modify `module/effects/effect-model.mjs`, `effect-repair.mjs`, `effect-service.mjs` and `effect-relay.mjs`; tests `scripts/effects-schema.test.mjs`, `scripts/effects-relay.test.mjs`.

**Consumes:** Task 1 params. **Produces:** `normalizeSw25EquipmentEnchantment(value)` → canonical payload or `null` for absent; reject invalid supplied values. `applySw25Effect(actor, { …, equipmentEnchantment }, options)` persists `system.equipmentEnchantment`. Use existing canonical damage element vocabulary; map the binding's element spelling at the boundary once.

- [ ] Test absent and round-trip payloads, relay forwarding, and rejecting unknown keys, invalid elements, unsupported scopes, non-integral bonuses and unpaired critical/fixed fields before a write. Stored invalid payloads must be reported for review and skipped at runtime. Reject critical/fixed authoring until its combat consumers are enabled.
- [ ] Run `node scripts/effects-schema.test.mjs` and `node scripts/effects-relay.test.mjs` (RED for missing field/transport).
- [ ] Implement the shared validator and optional schema field, distinguish invalid existing data from empty data in repair, and enforce validation in EffectService after relay hydration. Match the repository's existing result/error conventions.
- [ ] Run both focused suites, existing effect-model suite `node scripts/effects-effect-model.test.mjs`, and `npm run check` (GREEN); commit scoped paths if authorized.

### Task 3: Apply the enchantment stacking rules in EffectService

**Files:** `module/effects/stacking-resolver.mjs`, `module/effects/stacking-choice-dialog.mjs`, `module/effects/effect-service.mjs`; `scripts/effects-stacking.test.mjs`.

**Consumes:** `system.equipmentEnchantment`. **Produces:** existing EffectService apply result with the normal decision and replace paths; no separate write API.

- [ ] Add stacking cases for same-spell refresh; distinct spells with the same element coexisting; elemental plus non-elemental effects coexisting; different elements requiring accept/reject; accepted replacement of all conflicting effects in the same scope; declined and cancelled choices preserving effect IDs and durations. Revalidate conflicts after an awaited decision: if the effect set changed, fail the stale decision without removing any newly added effect. A failed replacement write must preserve the prior effects.
- [ ] Run `node scripts/effects-stacking.test.mjs` (RED). Use actual normalized application payloads in the tests.
- [ ] Reuse the same-spell path and the existing prompt and GM-authoritative replacement flow. Offer replacement only where attack scopes can be adjudicated by the approved rules; for unresolved partial overlaps keep the prior effects and surface a clear manual-adjudication result. Do not resolve permanent weapon typing at cast time from a guessed equipped Item.
- [ ] Run the stacking, duration and relay suites and `npm run check` (GREEN); commit scoped paths if authorized.

### Task 4: Resolve and transport weapon enchantments during combat

**Files:** new `module/rules/equipment-enchantments.mjs`; `module/rules/weapon-roll.mjs`, `module/actor/monster-sheet.mjs`, `module/combat/damage-application.mjs`; tests `scripts/weapon-damage.test.mjs`, `scripts/monster-damage.test.mjs`, `scripts/damage-application.test.mjs`.

**Consumes:** validated active payloads from Task 2 and stacking from Task 3. **Produces:** `resolveSw25EquipmentEnchantment({ actor, attackKind, permanentElement, fixedValue })` → `{ magicalWeapon, element, physicalDamageBonus, criticalReduction, sources }`; `attackKind` is `"melee"|"ranged"|null`. Read actual weapon/section data at the calling boundary. Extend the existing damage-card context with optional `magicalWeapon` while leaving `damageType` separate.

- [ ] Add deterministic entry-point assertions: Fire Weapon raises a physical total by 2 and carries `fire` and magical-weapon treatment through the button/application request; Heat Weapon applies to melee only; permanent fire suppresses Icicle Weapon’s element **and** +3, but the same effect works after switching to an ordinary weapon. Test frozen chat context by expiring Fire Weapon before applying the already-rendered card. Verify old cards without treatment behave as before, and missing/unknown attack kind or section data does not silently qualify scoped attacks.
- [ ] Test the fixed-value resolver contract with a wind fixture: base +4, no critical adjustment for fixed-value; Power Table base +2 and threshold reduction 1 otherwise. Test a threshold of 8 stays 8, including continuations, without allowing an ineligible threshold to start critting.
- [ ] Run the focused suites (RED). Implement the shared pure resolver, using the engine’s existing active/disabled/expired effect semantics, and add the bonus once outside the critical chain. Use existing structured attack data where reliable; if needed expose a validated per-attack declaration rather than guessing from the attack name. Do not apply a critical modifier to a non-Power Table attack. Preserve existing base context and include source names in the breakdown.
- [ ] Forward optional treatment and element through button, local application, and GM relay without consulting the attacker’s current effects on application. Run `node scripts/weapon-damage.test.mjs`, `node scripts/monster-damage.test.mjs`, `node scripts/damage-application.test.mjs`, and `npm run check` (GREEN); commit scoped paths if authorized.

### Task 5: Connect reviewed spells to the persistent cast flow

**Files:** `module/rules/equipment-enchantments.mjs`, `module/rules/spell-cast.mjs`, `scripts/spell-cast.test.mjs`; Task 1 data paths only if Sonic Weapon is promoted.

**Produces:** `sw25SpellEquipmentEnchantment(spell)` → validated payload or `null`; persistent casts forward the result to EffectService.

- [ ] Test that a real Fire Weapon binding persists a `fire` payload only on an affected target, with unchanged printed duration. Test optional reject, no-target cast/payment/card, Heat Weapon’s caster-only scope, and absence for unstructured or unrelated spells. Assert an independent numeric rider never pays the same damage bonus twice.
- [ ] Run `node scripts/spell-cast.test.mjs` (RED), then wire the reviewed structured binding into `createCastEffects` / `applyInstantXPersistentEffect` and the existing effect-service routes. If Task 4 has proved both production paths, promote Sonic Weapon and assert both paths use its actual binding; otherwise record the blocking case instead of activating a partial spell.
- [ ] Rerun the cast and catalogue suites and `npm run check` (GREEN); commit scoped paths if authorized.

### Task 6: Expose the payload in the GM configurator and inspector

**Files:** `module/effects/configured-effect.mjs`, `effect-configurator.mjs`, `effects-tab.mjs`, `module/ui/effects.mjs`, `templates/apps/effects.hbs`, `templates/apps/effect-inspector.hbs`; tests `scripts/effects-configurator.test.mjs`, `scripts/effects-schema.test.mjs`.

- [ ] Test creating and round-tripping a generic Fire Weapon-equivalent payload from valid form data; forged scope/element/keys reject at normalization. Assert an empty form preserves the historical payload shape and the inspector exposes scope, treatment, element and bonus for a saved effect.
- [ ] Run both suites (RED); wire the optional fields into the existing generic form and inspector with the same Task 2 validator. Limit the UI to supported scopes and treatment; show critical/fixed options only if enabled.
- [ ] Rerun both suites and `npm run check` (GREEN); commit scoped paths if authorized.

### Task 7: Validate in Foundry and update the catalogue plan

**Files:** workspace `temp/sw25-cdp/m20-*.js`, `reports/sw25-taka/2026-12-28-m20-live.md`; repository `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md`.

- [ ] Run `npm run check`, the focused suites above, and `node scripts/no-external-compendium-dependency.test.mjs`. Expect exit 0.
- [ ] Copy the test build while Foundry is stopped, then cold-start world `kkk`. Verify the loaded system and use only temporary fixtures. Run real Fire Weapon cast and damage apply: +2 physical/fire, no Item mutation, no bonus after removal. Verify a refused elemental replacement preserves the previous effect; confirm an accepted replacement removes it. Exercise GM authoring and inspector, and a fixed-value attack if Sonic Weapon is promoted.
- [ ] Restore fixtures and stop Foundry. Record evidence and any unverified paths; mark only the M20 subset actually completed in the master catalogue and leave separate cases open. Run `git diff --check` and commit the docs only if authorized.
