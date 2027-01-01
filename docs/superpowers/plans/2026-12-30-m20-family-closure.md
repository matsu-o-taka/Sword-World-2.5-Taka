# M20 Mechanic Family Closure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close M20 as a source-audited mechanic family by completing its in-scope Clean Clothes, Vampiric Weapon, and Resistant Clothes behavior, verifying Sacred Shield's existing M14 path, and recording out-of-scope reclassifications accurately.

**Architecture:** Keep reviewed spell bindings as the source for cast behavior and extend the closed `sw25Effect` equipment payload only for M20 effects that need it. Reuse M04 resistance and M14 damage-response paths where their context is sufficient; correct missing source/target context instead of adding parallel consumers. Keep permanent `armour.system.metallic` data separate from temporary spell effects and update legacy armour Items from their source folder classification.

**Tech Stack:** Foundry VTT v14, ES modules, Node 24 `node:assert/strict`, PowerShell, local Sword World source PDFs, and CDP in test world `kkk`.

**Spec:** `docs/superpowers/specs/2026-12-30-m20-completion-design.md`

## Global Constraints

- Use only printed-rule-verified structured bindings to automate spells; heuristic bindings remain inert.
- Use `sw25Effect` and EffectService for persistent state; never use native ActiveEffects or bypass the `removeSw25Effect` write guard.
- Preserve existing Actor/Item schemas and compendium compatibility; additions are optional and strictly validated.
- Spell casts do not mutate equipped Items. Clean Clothes is tied only to the exact cloth/garment selected at cast time.
- Vampiric Weapon recovery can happen on every eligible damage application during the effect; the effect is not consumed, and the same damage application cannot recover HP twice.
- `armour.system.metallic` is boolean: `true` means metallic; `false` or absent means nonmetallic. Import from the original wiki category and update existing armour Items using folder/category classification.
- Do not add a permanent equipment property unless this plan's concrete mechanic needs it and printed rules justify it.
- No external content dependency, compatibility bump, commit, push, release, or permanent deployment without separate authorization.
- Use RED→GREEN tests per behavior, focused suites, and `npm run check`.
- For live Foundry validation, use temporary fixtures, remove only test-created world data, stop Foundry, and restore the original installed system.
- Reports live under `D:\Foundry Assets\reports\sw25-taka\`, outside the module.

## Review Focus

1. A Clean Clothes benefit must not transfer from the cast-on garment to another garment, and its resistance bonuses must not apply to checks unrelated to poison/disease.
2. Vampiric Weapon recovery must use the final qualifying physical damage actually inflicted, not rolled damage, and repeated application of the same damage card must not duplicate recovery.
3. Resistant Clothes must not grant Defense for metallic armour or for a target without equipped armour; absent `metallic` is intentionally treated as nonmetallic.
4. Resistant Clothes' damage reduction must exclude poison, disease, curse, and psychic spell effects and must not affect physical or non-spell damage.
5. Sacred Shield's source-type reduction must work for all actual attack emitters; an absent or unresolved attacker identity must not match Barbarous/Undead.

---

## File Ownership and Task Order

- `reports/sw25-taka/2026-11-28-spell-mechanics-review-ledger.json`, `2026-11-28-spell-mechanics-map.json`, `2026-11-28-spell-mechanics-review-ledger.json`, and `2026-11-28-m20-binding-review.md`: source-backed review state and family dispositions.
- `external-scripts/generate-spell-mechanics-catalog.mjs`, generated `module/data/spell-mechanics-{catalog,bindings}.json`, and `scripts/fixtures/spell-mechanics-integrity.json`: synchronization workflow; do not hand-edit generated outputs.
- `module/rules/equipment-enchantments.mjs`, `module/effects/equipment-enchantment-payload.mjs`, `module/rules/spell-cast.mjs`, and EffectService files: reviewed M20 payload, cast, persistence, and validation.
- `module/combat/damage-application.mjs`, `module/rules/weapon-roll.mjs`, and relevant actor attack emitters: transported damage/source identity and damage-dealt recovery.
- `module/effects/effective-values.mjs`, `module/actor/actor-sheet.mjs`, and/or the existing Defense calculation owner: conditional resistance and Defense changes; preserve the current prepared modifier architecture.
- `template.json`, `module/importer/sw25-importer.mjs`, armour sheet template, and a focused armour-import test: permanent metallic field, import mapping, and existing-item update path.
- Focused test files: `scripts/spell-mechanics-catalog.test.mjs`, `scripts/spell-cast.test.mjs`, `scripts/effects-schema.test.mjs`, `scripts/effects-trigger.test.mjs`, `scripts/damage-application.test.mjs`, `scripts/weapon-damage.test.mjs`, plus new `scripts/armour-import.test.mjs` if no existing focused importer test is suitable.

### Task 1: Finish M20 Source Audit and Record Family Dispositions

**Files:**
- Modify: `reports/sw25-taka/2026-11-28-spell-mechanics-review-ledger.json`
- Modify: `reports/sw25-taka/2026-11-28-m20-binding-review.md`
- Modify: `reports/sw25-taka/2026-11-28-spell-mechanics-map.json` only if a verified missing spell record is needed
- Generate after source review: `module/data/spell-mechanics-{catalog,bindings}.json` and `scripts/fixtures/spell-mechanics-integrity.json`
- Test: `scripts/spell-mechanics-catalog.test.mjs` (assert audited M20 outcomes after the final synchronization in Task 6)

**Interfaces:**
- Consumes: the canonical 656-spell corpus, generated M20 rows, local printed source PDFs, and design's family decisions.
- Produces: a source-backed disposition for every pending M20 row, including actual family, citation, review state, and implementation status (`implemented`, `partial`, `blocked`, `pending`, or manual); no out-of-scope family behavior is activated by this task.

- [x] **Step 1: Inventory every current M20 binding and all candidate rows** (including M20 rows with duplicate spell names, missing exact-name entries, and any newly discovered equipment enchantments). Record the baseline spell/row counts and current review states in the binding review report.
- [x] **Step 2: Verify every pending candidate against the relevant local PDF entry**. Record document and printed page, target, timing/duration, resistance, exact effect, and correct family. Do not rely on wikidot summaries or mechanic-name heuristics as rule evidence.
- [x] **Step 3: Add failing assertions** that Create Weapon is M10/M17 and not active M20; the existing `⏩Pile Shooter` record retains canonical key `pile shooter` and is reclassified M10/M17 with its one-use attack noted, without a duplicate corpus row; Create Golem remains M10/M27 and its stale M20 row is not rule-validated; Delude Enchantment is classified under the reviewed information/analysis family and not activated as M20; no `auto`/`reviewed` row drives a runtime M20 payload.
- [x] **Step 4: Run the catalogue test** with `node scripts/spell-mechanics-catalog.test.mjs`. Expected: FAIL on missing/incorrect audit assertions before changing generated outputs.
- [x] **Step 5: Record reviewed dispositions in the review ledger and binding review report**. Demote false M20 promotions (including Create Golem's empty M20 row); preserve existing valid M10/M17/M18/M14 bindings. Pile Shooter already exists under its action marker, so reclassify that record without adding a duplicate or implementing its behavior.
- [x] **Step 6: Run the generator and snapshot workflow** (`node external-scripts/generate-spell-mechanics-catalog.mjs`, then `node external-scripts/snapshot-spell-mechanics-integrity.mjs`) so later tasks consume the reviewed classification. Run the catalogue test again. Expected: audit assertions pass and generated outputs match the review ledger; Task 6 regenerates after later binding additions.

### Task 2: Correct Clean Clothes and Verify Sacred Shield's M14 Coverage

**Files:**
- Modify: `module/rules/spell-riders.mjs`, `module/rules/spell-cast.mjs`, `module/rules/equipment-enchantments.mjs`, `module/rules/weapon-roll.mjs`, `module/combat/damage-application.mjs`, and the smallest existing equipment-target/EffectService surface needed for exact garment association
- Modify: `scripts/spell-cast.test.mjs`, `scripts/effects-trigger.test.mjs`, and `scripts/damage-application.test.mjs`
- Modify: review-ledger rows for Clean Clothes only if the existing dispositions are not already corrected by Task 1

**Interfaces:**
- Consumes: Task 1 printed-rule dispositions and existing reviewed M04/M14 binding readers.
- Produces: Clean Clothes' resistance behavior tied to one exact Item identity and the existing Sacred Shield M14 reducer receiving a reliable attacking Actor identity from each supported attack emitter.

- [x] **Step 1: Add failing Clean Clothes tests** asserting (a) the binding does not apply `poisoned`/`diseased` conditions; (b) both Fortitude and Willpower gain +1 only against poison/disease checks; (c) non-poison/disease checks gain no bonus; (d) a different garment cannot inherit the benefit; and (e) cleaning/repair remains manual.
- [x] **Step 2: Add failing Sacred Shield tests** asserting a monster attack transports the attacking Actor UUID and reduces qualifying physical damage by 3 for Barbarous/Undead sources, while Humanoid, unknown, and missing source identities do not match. Assert existing trigger logic applies the reduction once and no M20 duplicate is present.
- [x] **Step 3: Run focused tests** (`node scripts/spell-cast.test.mjs`, `node scripts/effects-trigger.test.mjs`, and `node scripts/damage-application.test.mjs`). Expected: RED on the newly added conditions.
- [x] **Step 4: Implement Clean Clothes through the existing M04 and cast/effect paths**. After selecting the character target and before MP expenditure or effect creation, present a picker of that Actor's owned `equipment` and `armour` Items; the caster explicitly chooses the exact cloth/garment. Cancel leaves MP, effects, and chat unchanged. Persist the chosen Item UUID in an optional, strictly validated effect field; determine poison/disease applicability from the existing check context. Never auto-select by equipped state or Item name, grant the bonus to another Item, or use the generic weapon-enchantment payload. If no Item qualifies/is available, return a clear non-application result.
- [x] **Step 5: Fix Sacred Shield source transport at the emitter boundary**. For monster weapon damage, attach `actor.uuid` to the frozen damage context; preserve embedded weapon Item UUID handling and existing missing-source conservative behavior. Do not change the reviewed M14 binding or add a new reduction consumer.
- [x] **Step 6: Rerun the three focused suites**. Expected: all Clean Clothes and Sacred Shield assertions pass with existing unrelated M04/M14 behavior unchanged.

### Task 3: Implement Vampiric Weapon Recovery per Eligible Damage Application

**Files:**
- Modify: `module/effects/equipment-enchantment-payload.mjs`, `module/effects/effect-model.mjs`, `module/effects/effect-repair.mjs`, `module/effects/effect-service.mjs`, `module/effects/effect-relay.mjs`
- Modify: `module/rules/equipment-enchantments.mjs`, `module/rules/spell-cast.mjs`, `module/rules/weapon-roll.mjs`, and `module/combat/damage-application.mjs`
- Modify: `scripts/effects-schema.test.mjs`, `scripts/effects-relay.test.mjs`, `scripts/spell-cast.test.mjs`, `scripts/weapon-damage.test.mjs`, and `scripts/damage-application.test.mjs`

**Interfaces:**
- Consumes: Task 2 validated cast and damage contexts.
- Produces: a reviewed Vampiric Weapon payload (`scope: "melee"`, `magicalWeapon: true`, `element: "curse"`, physical damage nature, and a recovery-on-eligible-damage capability); damage application input carries stable application identity and source/attacker identity; recovery is idempotent for that application and does not consume the effect.

- [x] **Step 1: Add failing payload and cast tests** for the exact structured Vampiric Weapon binding, MP4/18-round duration, Optional resistance, curse element, magical-weapon treatment, melee-only scope, physical damage nature, and absence of payload for unverified bindings.
- [x] **Step 2: Add failing recovery tests** for qualifying physical damage dealt to another character; reject magical damage, zero final damage, damage to a non-character, damage without the Vampiric Weapon context, and attacks outside melee scope. Assert recovery uses the final amount actually removed after Defense and existing damage-time reductions and clamps to effective HP maximum.
- [x] **Step 3: Add a duplicate-application test**. Apply the same stable damage-card/application identity twice and assert HP recovery occurs once; apply a distinct eligible identity and assert recovery occurs again while the effect remains active.
- [x] **Step 4: Run the focused tests** (`node scripts/effects-schema.test.mjs`, `node scripts/effects-relay.test.mjs`, `node scripts/spell-cast.test.mjs`, `node scripts/weapon-damage.test.mjs`, and `node scripts/damage-application.test.mjs`). Expected: RED on the missing binding, payload field, and recovery path.
- [x] **Step 5: Extend the closed payload validator and EffectService lifecycle** for the approved recovery capability and idempotency state. Reject unknown keys and malformed application identities. Write any durable deduplication state only through EffectService; do not add a finite rules-use counter, remove the effect, or mutate it outside the service.
- [x] **Step 6: Transport the rolled attack context** (attacker Actor, target character, physical nature, curse element, and stable damage-card/application identity) with the damage request. Recovery must use the frozen card context rather than re-reading current enchantments after the roll.
- [x] **Step 7: Rerun focused suites**. Expected: all positive/negative, deduplication, lifecycle, relay, and legacy-card tests pass; existing weapon enchantment damage behavior remains unchanged.

### Task 4: Add Metallic Armour Data, Import Mapping, and Existing-Item Update

**Files:**
- Modify: `template.json`, `module/importer/sw25-importer.mjs`, and `templates/item/item-sheet.hbs`
- Create or modify: `scripts/armour-import.test.mjs`
- Create: a targeted live-world update helper under `temp/sw25-cdp/` only if existing folders cannot be safely updated through the importer/service path

**Interfaces:**
- Consumes: the wiki source URL category and existing armour folder/category names.
- Produces: optional boolean `armour.system.metallic` and an Item-sheet checkbox labelled **Metallic**; source category `items:metal-armor` maps to `true`, `items:nonmetallic-armor` maps to `false`; existing armour Items are changed only at this property based on their verified folder classification.

- [x] **Step 1: Add failing importer/UI tests** for both wiki source categories, all fallback rank tables under each category, shields, unknown categories, existing imported documents, and the armour Item-sheet checkbox. Assert metal category sets `metallic: true`, nonmetallic sets `false`, shield/unknown classification is not inferred as armour material, the checkbox writes `system.metallic`, and absent legacy data remains valid.
- [x] **Step 2: Add a failing existing-folder update test** using representative B/A/S/SS metal and nonmetal folder names. Assert only world armour Items in recognized folders receive the corresponding boolean and unrelated system fields, `sourceUrl`, equipped state, embedded Items, and non-armour Items remain unchanged.
- [x] **Step 3: Run `node scripts/armour-import.test.mjs`**. Expected: RED because the field and category mapping do not exist.
- [x] **Step 4: Add `metallic` to the armour template, the checkbox labelled `Metallic` in `templates/item/item-sheet.hbs`, and importer mapping**. Derive it from the original source URL category and carry the value through all fallback-table imports without deriving material from display names.
- [x] **Step 5: Add the narrow existing-item update path** using the existing world-folder classification as the source of truth. Restrict writes to `type === "armour"` and the single `system.metallic` property; do not rename, move, recreate, or otherwise rewrite existing Items. Embedded Items and world Items outside recognized folders remain untouched.
- [x] **Step 6: Rerun the importer suite and `npm run check`**. Expected: tests pass and old armour documents without `metallic` remain valid and are treated as nonmetallic.

### Task 5: Implement Resistant Clothes Using Existing Defense and M14 Consumers

**Files:**
- Modify: `module/effects/equipment-enchantment-payload.mjs`, `module/effects/effect-model.mjs`, `module/effects/effect-repair.mjs`, `module/effects/effect-service.mjs`, `module/effects/effect-relay.mjs`
- Modify: `module/rules/equipment-enchantments.mjs`, the existing Defense calculation owner, `module/combat/damage-application.mjs`, and `module/rules/spell-cast.mjs`
- Modify: `scripts/effects-schema.test.mjs`, `scripts/effects-trigger.test.mjs`, `scripts/spell-cast.test.mjs`, `scripts/damage-application.test.mjs`, and `scripts/attack-resolution.test.mjs`

**Interfaces:**
- Consumes: Task 4's `armour.system.metallic` field and the existing M14 damageTaken matching pipeline.
- Produces: a reviewed Resistant Clothes binding and a target-scoped `sw25Effect` that provides Defense +1 only while eligible nonmetallic armour is equipped, plus 1 less damage from eligible spell damage; Defense-reduction immunity remains GM adjudication/manual behavior.

- [x] **Step 1: Add failing binding and Defense tests** for MP/duration/resistance and structured parameters; equipped nonmetallic armour receives +1 Defense; metallic armour, no equipped armour, shields, and unrelated actors receive no bonus; an absent `metallic` value is treated as nonmetallic as approved.
- [x] **Step 2: Add failing damage-reduction tests** asserting eligible spell damage is reduced by 1, while poison/disease/curse/psychic spell effects, physical damage, non-spell damage, and missing or unknown spell effect-type context are not reduced.
- [x] **Step 3: Add a Defense-reduction scope test** documenting that the spell's immunity clause is not generalized to all reducers and does not introduce an unverified automatic immunity set; keep the GM-adjudicated rule visible in the binding and report.
- [x] **Step 4: Run focused tests** (`node scripts/effects-schema.test.mjs`, `node scripts/effects-trigger.test.mjs`, `node scripts/spell-cast.test.mjs`, `node scripts/damage-application.test.mjs`, and `node scripts/attack-resolution.test.mjs`). New binding/armor/type-filter tests were observed failing before the relevant implementation.
- [x] **Step 5: Implement the optional, strictly validated Resistant Clothes payload** and use the existing Defense preparation/resolution path. The armor predicate inspects currently equipped armour Items and grants +1 only when at least one eligible item has `system.metallic !== true`.
- [x] **Step 6: Extend the existing M14 damage matching context** with the originating spell effect type required for exclusions. Apply the −1 only to eligible spell damage and only once in the existing damage pipeline; no parallel defensive subsystem was introduced.
- [x] **Step 7: Rerun focused suites and `npm run check`**. Positive/negative Resistant Clothes cases pass and the pre-existing M14 trigger suite remains green.

### Task 6: Synchronize Catalogue, Ledger, and M20 Closure Evidence

**Files:**
- Modify: `reports/sw25-taka/2026-11-28-spell-mechanics-map.json`, `reports/sw25-taka/2026-11-28-spell-mechanics-review-ledger.json`, `reports/sw25-taka/2026-11-28-m20-binding-review.md`
- Generate (do not hand-edit): `module/data/spell-mechanics-catalog.json`, `module/data/spell-mechanics-bindings.json`, `scripts/fixtures/spell-mechanics-integrity.json`
- Modify: `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md`
- Create: `reports/sw25-taka/2026-12-30-m20-family-closure.md`
- Test: `scripts/spell-mechanics-catalog.test.mjs` and all focused suites listed above

**Interfaces:**
- Consumes: completed source audit and behavior from Tasks 1–5.
- Produces: generated catalogue artifacts and integrity fixture synchronized from reviewed source data; a closure report that distinguishes implemented, partial/manual, blocked, and out-of-scope family work.

- [x] **Step 1: Add final catalogue assertions** for Clean Clothes' exact-item and conditional resistance data, Sacred Shield's unchanged M14 binding, Vampiric Weapon's repeatable recovery payload, Resistant Clothes' structured armor/damage data, and all reclassified/out-of-scope rows. Assert no heuristic binding drives behavior.
- [x] **Step 2: Run `node scripts/spell-mechanics-catalog.test.mjs`**. It first failed on the intentionally stale Resistant Clothes fixture status.
- [x] **Step 3: Run `node external-scripts/generate-spell-mechanics-catalog.mjs` from the workspace root**, then `node external-scripts/snapshot-spell-mechanics-integrity.mjs`. Output: 29 mechanics, 656 spells, 1,278 bindings; unrelated ledger rows and provenance were retained.
- [x] **Step 4: Rerun catalogue and focused behavior tests**, plus `npm run check`. All exited 0.
- [x] **Step 5: Live Foundry validation was not needed**; unit/integration coverage exercises the relevant cast, relay, damage and Defense paths without a Foundry-specific API risk.
- [x] **Step 6: Not applicable** because no live Foundry validation or deployment was run.
- [x] **Step 7: Update the master catalogue plan and closure report** with delivered M20 scope and separate pending work for Create Weapon, Pile Shooter, Create Golem, Delude Enchantment, plus the Defense-reduction GM-adjudication boundary.
- [x] **Step 8: Run the complete validation set**: `npm run check`, focused Task 2–5 suites (also included in the project check chain), `node scripts/no-external-compendium-dependency.test.mjs`, and `git diff --check`. All exited 0; no commit, push, release, or permanent deploy was performed.

## Execution Notes

- Work remains on branch `2026-12-30-m20-completion`; preserve the existing uncommitted M20c changes.
- Keep each task reviewable and run its RED/GREEN cycle before starting the next dependent task.
- If inspection during implementation shows a candidate's printed rule differs from the current design summary, stop automation for that row, verify the local source page, and update the design/report before proceeding.
- The armour folder update may touch existing world Item documents only through the targeted `system.metallic` property. Produce a preview/count of recognized folders and affected armour Items before executing any live update.
- Do not mark Create Weapon, Pile Shooter, Create Golem, or Delude Enchantment fully implemented as part of this plan merely because their catalogue family classification is corrected.
