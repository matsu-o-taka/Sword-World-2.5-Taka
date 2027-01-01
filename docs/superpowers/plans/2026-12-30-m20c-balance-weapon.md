# M20c Balance Weapon Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Work through the checkboxes in order.

**Goal:** Implement Balance Weapon as a paired M20 weapon-enchantment cast with two distinct targets, linked resistance, and per-target persisted payloads.

**Architecture:** Add binding-only paired M20 metadata and accessors in `equipment-enchantments.mjs`. Extend the pre-cost enchantment declaration to assign Dull/Enchant roles from two distinct selected targets, resolve the Dull resistance first with linked gating, and pass target-specific payloads to `createCastEffects`. Reuse the existing `sw25Effect` lifecycle and single-payload validator unchanged.

**Tech Stack:** Foundry VTT v14, ES modules, Node 24 `node:assert/strict`, PowerShell; optional CDP in test world `kkk`.

**Spec:** `docs/superpowers/specs/2026-12-30-m20c-balance-weapon-design.md`.

## Global Constraints

- Only promote Balance Weapon's M20 row; leave M01/M04 and nested spells' unapproved rows inert.
- Use the ledger generator and integrity snapshot; never hand-edit generated catalog/bindings/fixture outputs.
- Use the `sw25Effect` engine, not native ActiveEffects; never mutate equipped Items.
- Use RED→GREEN tests per behavior; run focused suites and `npm run check`.
- No commit, push, release, or deployment without separate authorization. Reports belong in `reports/sw25-taka/`.

## Review Focus

1. **Wrong or duplicate target selection:** missing, single, duplicate-actor, or extra targets block before MP, roll, dialog, or card. Test in Task 3.
2. **Cancelled or invalid role declaration:** no MP is spent, no check roll occurs, no card/effects are created. Test in Task 3.
3. **Dull target resists:** Enchant Weapon is also ineffective and no separate Enchant resistance roll is consumed; the card reports the linked failure. Test in Task 4.
4. **Dull affected and Enchant resists:** only the Dull effect is created; Enchant failure never cancels Dull. Test in Task 4.
5. **Binding metadata leak:** `pair` never becomes a persisted payload, and identical family/duration lifecycle still works on each target. Test in Task 2 and Task 4.

## Tasks

### Task 1: Promote the Balance Weapon M20 binding

**Files:** `reports/sw25-taka/2026-11-28-spell-mechanics-review-ledger.json`, `module/data/spell-mechanics-catalog.json`, `module/data/spell-mechanics-bindings.json`, `scripts/fixtures/spell-mechanics-integrity.json`, `scripts/spell-mechanics-catalog.test.mjs`.

**Interfaces:** Balance Weapon M20 params are exactly `{ pair: { dull: { scope:"weapon", magicalWeapon:false, physicalDamageBonus:-4 }, enchant: { scope:"weapon", magicalWeapon:true, physicalDamageBonus:1 } } }`.

- [x] Add failing catalogue assertions for Balance Weapon's exact paired params, `rule-validated` state, non-provisional flag, `Magus Arts p. 96` citation, and inert M01/M04 rows.
- [x] Run `node scripts/spell-mechanics-catalog.test.mjs`; confirm RED.
- [x] Update the Balance Weapon M20 row in the review ledger (printable citation `Magus Arts p. 96; Dull Weapon CR I p. 219; Enchant Weapon CR I p. 225`).
- [x] Run `node external-scripts/generate-spell-mechanics-catalog.mjs`, then `node external-scripts/snapshot-spell-mechanics-integrity.mjs`.
- [x] Run `node scripts/spell-mechanics-catalog.test.mjs`; confirm GREEN.

### Task 2: Expose paired binding accessors

**Files:** `module/rules/equipment-enchantments.mjs`, `module/rules/spell-cast.mjs`, `scripts/spell-cast.test.mjs`.

**Consumes:** Task 1 binding shape.
**Produces:** `sw25SpellEquipmentEnchantmentPair(spell)` returns `{ dull, enchant }` normalized payloads or `null`; `sw25SpellEquipmentEnchantment(spell)` returns `null` for a paired binding; `hasCastPersistentComponent` recognizes either accessor.

- [x] Add failing tests asserting the pair accessor returns the two normalized payloads for Balance Weapon, returns `null` for non-paired spells, the single accessor returns `null` for Balance Weapon, and M01/M04 remain inert in the binding.
- [x] Run `node scripts/spell-cast.test.mjs`; confirm expected RED.
- [x] Implement strict paired-binding validation and accessor; keep `pair` out of single payloads; update the persistent-component gate.
- [x] Run `node scripts/spell-cast.test.mjs`; confirm GREEN for the new assertions.

### Task 3: Declare the two targets before cost

**Files:** `module/rules/spell-cast.mjs`, `scripts/spell-cast.test.mjs`.

**Consumes:** Task 2 pair accessor.
**Produces:** `prepareSpellCast` blocks paired casts without exactly two distinct selected target Actors; `declareEquipmentEnchantmentStep({ actor, spell, targets, dialogs })` returns `{ paired: { targets:[dullTarget,enchantTarget], payloadByTargetUuid:{...} } }` after `declare({ actor, spell, pair, targets })` selects `{ dullTargetUuid }`; default `DialogV2` lists both targets for the Dull choice.

- [x] Add failing tests for one/three/duplicate targets blocking before MP, dialog cancellation without MP/roll/card, invalid `dullTargetUuid` cancellation, deliberate Dull/Enchant assignment, and default DialogV2 target selection reading the form field.
- [x] Run `node scripts/spell-cast.test.mjs`; confirm expected RED.
- [x] Implement distinct-target validation, paired declaration, and the default dialog field; thread `targets` into the declaration step in both cast flows and use the declared order as the cast target list.
- [x] Run `node scripts/spell-cast.test.mjs`; confirm GREEN for declaration/cancellation cases.

### Task 4: Linked resistance and per-target payload persistence

**Files:** `module/rules/spell-cast.mjs`, `scripts/spell-cast.test.mjs`.

**Consumes:** Task 3 declared pair and order.
**Produces:** Paired casts resolve the Dull target first; Dull resistance/exclusion gates the Enchant target without an Enchant resistance roll; Enchant resistance only affects itself; `createCastEffects` accepts `equipmentEnchantmentsByTarget` and gives each eligible target its own payload.

- [x] Add failing tests for Dull resists (both ineffective, Enchant target consumes no roll, card reports link), Dull affected + Enchant resists (only Dull effect), both affected (each target persists its own exact payload with physical `changes: []`), same-family recast with the real weaponEnchant resolver, and EffectService removal.
- [x] Run `node scripts/spell-cast.test.mjs`; confirm expected RED.
- [x] Implement the linked per-target resistance resolver and per-target payload lookup in `createCastEffects`; pass the payload map from both flows.
- [x] Run `node scripts/spell-cast.test.mjs`; confirm GREEN.

### Task 5: Verify, document, and reconcile

**Files:** `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md`, `reports/sw25-taka/2026-12-30-m20c-balance-weapon.md`.

- [x] Run `node scripts/spell-mechanics-catalog.test.mjs`, `node scripts/spell-cast.test.mjs`, focused M20 suites, `npm run check`, and `git diff --check`; require exit 0.
- [x] Record changed files, tests run, and verification evidence in the report.
- [x] Update the master plan's M20 delivered/open list and revision log only for Balance Weapon.
- [x] Confirm no Item mutation, M01/M04 activation, generated-output hand edit, commit, push, release, or deployment.
