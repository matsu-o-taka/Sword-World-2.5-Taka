# Sacred Weapon + Vice Weapon Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement Sacred Weapon and Vice Weapon as mutually exclusive M20 effects with target-type-aware magical treatment, +1 Accuracy, and +2 physical damage.

**Architecture:** Add reviewed M20 data to the existing generated spell catalogue, validate a closed structured rider payload, then resolve it using the actual target Actor at both attack and damage roll time in character and monster/fixed-value flows. Reuse the `weaponEnchant` EffectService stacking and choice lifecycle, preserving the existing physical damage classification and transporting resolved damage context on the card.

**Tech Stack:** JavaScript ES modules, Node.js test scripts, Foundry VTT v14, generated JSON catalogue and review-ledger pipeline.

**Spec:** `docs/superpowers/specs/2026-12-29-sacred-vice-weapons-design.md`

## Global Constraints

- Implement only source-reviewed Sacred Weapon and Vice Weapon behavior; do not activate either spell's automatic M01/M04 rows.
- Use `external-scripts/generate-spell-mechanics-catalog.mjs` followed by `external-scripts/snapshot-spell-mechanics-integrity.mjs`.
- Use `sw25Effect` and EffectService; never mutate weapon Items or create native ActiveEffects.
- Preserve existing cast, resistance, duration, relay, stacking, removal, and damage-card lifecycle.
- Do not add dependencies, modify external modules, commit, release, push, or deploy.
- For any Foundry API functionality, consult the local official v14 docs first; use temporary test fixtures and clean them up.

## Review Focus

- A target Actor with blank or unrelated `system.monsterType` gets no Sacred Weapon conditional benefit; pin this in the equipment-enchantment resolver test.
- Ranged attacks receive the same printed conditional bonuses as melee attacks, while unknown attack kinds receive none; pin both in attack and damage tests.
- A monster attacker with an active M20 effect uses its own enchantment for conditional Accuracy; active and passive/fixed Accuracy add +1 only against matching target types; pin this in `attack-resolution.test.mjs`.
- Sacred Weapon magical treatment is conditional, while Vice Weapon magical treatment is unconditional; pin this in payload resolver and damage-card context tests.
- Same-family recasts still substitute, but Sacred Weapon ↔ Vice Weapon requires the target's accept/reject decision; pin both directions and ensure unrelated non-elemental enchantments still accumulate in stacking tests.
- Character Roll Damage uses the UUID frozen on the originating attack card even if current token selection changes; with no stored UUID, preserve manual rolling but suppress conditional bonuses. Pin both in attack/weapon-roll tests.
- Fixed-value monster damage uses target-resolved conditional bonuses when passed a known UUID; without a target, preserve manual damage rolling and Vice Weapon's unconditional magical treatment. Pin this in `monster-damage.test.mjs`.
- Damage cards retain the target-resolved magical-weapon flag and physical damage category after the attacker effect changes; pin this in damage-card transport/application tests.

---

### Task 1: Promote the two reviewed M20 bindings

**Files:**
- Modify: `reports/sw25-taka/2026-11-28-spell-mechanics-map.json`
- Modify: `reports/sw25-taka/2026-11-28-spell-mechanics-review-ledger.json` (via generator overlay after reviewed rows are edited)
- Modify: generated `module/data/spell-mechanics-catalog.json` and `module/data/spell-mechanics-bindings.json`
- Modify: `scripts/fixtures/spell-mechanics-integrity.json` (via snapshot script)
- Test: `scripts/spell-mechanics-catalog.test.mjs`

**Interfaces:**
- Produced Sacred Weapon M20 params: `{ scope: "weapon", magicalWeapon: false, physicalDamageBonus: 0, conditionalMagicalWeaponTypes: ["barbarous", "undead"], conditionalBonus: { types: ["barbarous", "undead"], accuracy: 1, physicalDamage: 2 } }`.
- Produced Vice Weapon M20 params: `{ scope: "weapon", magicalWeapon: true, physicalDamageBonus: 0, conditionalBonus: { types: ["undead", "humanoid"], accuracy: 1, physicalDamage: 2 } }`.
- Each row must be `rule-validated`, non-provisional, and cite the source references in the approved design. Keep the existing source-map spell names/markers and let `canonicalSpellName` provide identity normalization; it strips ⏩/△ only and preserves †/‡.

- [x] **Step 1: Add failing exact-binding assertions** in `spell-mechanics-catalog.test.mjs` for both payload shapes, validation state, citations, and inert M01/M04 rows.
- [x] **Step 2: Run** `node scripts/spell-mechanics-catalog.test.mjs`; confirm the new assertions fail before data changes.
- [x] **Step 3: Add or correct each spell's M20 row** in the audit map, including a new Vice Weapon row; preserve the existing heuristic M01/M04 rows as `auto`.
- [x] **Step 4: Promote the matching ledger rows** with reviewer/date/citation and concise notes that M20 owns the implemented conditional bonuses so automatic rows stay inert.
- [x] **Step 5: Run the generator, then the integrity snapshot** from the workspace root in that order.
- [x] **Step 6: Run** `node scripts/spell-mechanics-catalog.test.mjs`; confirm the exact structured data and frozen fixture pass.

### Task 2: Extend and test the strict enchantment payload

**Files:**
- Modify: `module/effects/equipment-enchantment-payload.mjs`
- Modify: `module/rules/equipment-enchantments.mjs`
- Test: `scripts/effects-schema.test.mjs`
- Test: `scripts/effects-relay.test.mjs`
- Test: `scripts/weapon-damage.test.mjs`

**Interfaces:**
- Extend `normalizeSw25EquipmentEnchantment(value)` with optional closed fields `conditionalMagicalWeaponTypes: string[]` and `conditionalBonus: { types: string[], accuracy: integer, physicalDamage: integer }`.
- Extend `resolveSw25EquipmentEnchantment({ actor, attackKind, permanentElement, fixedValue, combatStyleId, targetActor })` to return existing totals plus `accuracyBonus` and source-attributed conditional rider details; it must use `sw25CreatureTypeMatches(targetActor?.system?.monsterType, types)`.
- Missing/unknown target type never qualifies a conditional rider. Malformed arrays, blank types, extra keys, or non-integer bonus values are rejected by normalization.

- [x] **Step 1: Add failing normalization tests** for the two valid payloads, malformed/unknown keys, empty or non-string type lists, invalid integer values, and clone-safe round trips.
- [x] **Step 2: Run** `node scripts/effects-schema.test.mjs` and `node scripts/effects-relay.test.mjs`; confirm failures cover the new fields.
- [x] **Step 3: Implement only the closed optional fields** in the normalizer, retaining compatibility with all existing M20 payloads.
- [x] **Step 4: Add failing resolver tests** for matching Barbarous/Undead/Humanoid, nonmatching and blank types, melee/ranged, other attack kind, and conditional versus unconditional magical treatment.
- [x] **Step 5: Implement target-aware resolution** in `equipment-enchantments.mjs`, importing and using the existing canonical creature-type matcher.
- [x] **Step 6: Run** `node scripts/effects-schema.test.mjs`, `node scripts/effects-relay.test.mjs`, and the focused equipment-enchantment assertions in `node scripts/weapon-damage.test.mjs`.

### Task 3: Apply conditional Accuracy in the character attack flow

**Files:**
- Modify: `module/combat/attack-resolution.mjs`
- Test: `scripts/attack-resolution.test.mjs`
- Test: `scripts/weapon-damage.test.mjs` (only if shared resolver behavior needs coverage)

**Interfaces:**
- `characterWeaponAttackFlow` already receives `targetMonster`; pass that resolved Actor into `resolveSw25EquipmentEnchantment`.
- Add the returned `accuracyBonus` as one temporary modifier part, attributed to the contributing effect names, before `promptModifiers` receives the parts. Do not change permanent accuracy input or apply the M04 spell row.
- Determine attack kind from an explicit flow argument or the weapon's known attack-kind field. When absent, reuse `declareSw25EnchantedAttackKind` so an active enchantment can ask the existing melee/ranged/other question; dismissal or unavailable DialogV2 means no conditional bonus.
- `monsterWeaponAttackFlow` already receives and resolves `targetActor`, and its attacker is `monsterActor`; resolve that monster's active enchantment against the target for Accuracy. Add the rider to the attack breakdown and fixed total so active and passive modes agree. The current defender Evasion dialog remains unchanged.
- Determine monster attack kind from an explicit flow argument or `style.attackKind`; when absent, reuse `declareSw25EnchantedAttackKind`. Pass the attacking section's stable ID to preserve any existing section-scoped enchantment.

- [x] **Step 1: Add failing character attack-flow tests** for Sacred Weapon vs Barbarous/Undead and nonmatching targets, Vice Weapon vs Undead/Humanoid and nonmatching targets, and ranged attacks; assert the modifier dialog receives exactly one +1 part only when applicable.
- [x] **Step 2: Add failing monster attack-flow tests** in active and passive/fixed Accuracy modes for a matching target type (+1 once), a nonmatching/blank target type (no bonus), and an unknown attack kind (no conditional bonus).
- [x] **Step 3: Add tests** showing a blank monster type and unsupported attack kind receive no conditional Accuracy in the character flow.
- [x] **Step 4: Run** `node scripts/attack-resolution.test.mjs`; confirm the rider assertions fail.
- [x] **Step 5: Implement target-aware Accuracy resolution** in both attack flows; retain user control over other roll modifiers and preserve fixed/passive mode semantics.
- [x] **Step 6: Run** `node scripts/attack-resolution.test.mjs` and `node scripts/monster-combat-resolution.test.mjs`.

### Task 4: Resolve conditional damage and freeze card context

**Files:**
- Modify: `module/rules/weapon-roll.mjs`
- Modify: `module/combat/damage-application.mjs` only if a transport field is required beyond the existing `magicalWeapon` card context
- Test: `scripts/weapon-damage.test.mjs`
- Test: `scripts/effects-targets.test.mjs`

**Interfaces:**
- Extend `rollWeaponDamage` to resolve the target Actor from its existing `targetActorUuid` before resolving the enchantment; pass that Actor and attack kind to `resolveSw25EquipmentEnchantment`. The attack card already writes `targetMonster.uuid` to `data-target-id`, and `sw25.mjs` passes that button attribute to `rollWeaponDamage`; do not consult current token selection during damage-roll resolution.
- Extend `rollMonsterWeaponDamage({ actor, style, attackKind, targetActorUuid = null })` to resolve a target only from the optional UUID and pass it to the same resolver. The current monster-sheet action remains targetless unless an explicit original target UUID is supplied; do not infer a target from ambient selection.
- Add conditional `physicalDamage` to the current damage total exactly once, and include conditional rider source attribution in the existing enchantment note/breakdown.
- For Sacred Weapon, set `magicalWeapon: true` in the emitted damage context only when target type matches; for Vice Weapon it is true for every supported melee/ranged attack. Keep `data-damage-type="physical"` in all cases.
- The applied-damage card must carry the resolved context at card creation; later effect removal/replacement must not change the card's classification.

- [x] **Step 1: Add failing `rollWeaponDamage` tests** for matched and unmatched damage totals (+2 only on match), melee/ranged parity, and unconditional Vice Weapon magic treatment versus conditional Sacred Weapon treatment.
- [x] **Step 2: Add target-free/manual-flow tests** proving no `targetActorUuid` suppresses conditional bonuses but preserves Vice Weapon magical treatment and emits a physical damage card; verify a passed explicit UUID wins over any later ambient selection.
- [x] **Step 3: Add attack-card target-freeze tests** asserting `characterWeaponAttackFlow` stores the original target UUID in Roll Damage markup and stores an empty UUID for a targetless attack, independent of later target-selection changes.
- [x] **Step 4: Add failing `rollMonsterWeaponDamage` tests** for fixed-value damage with a matching/nonmatching explicit target UUID, and without a UUID (no conditional bonus; Vice Weapon treatment still present).
- [x] **Step 5: Add tests** asserting the button is still Physical and carries the correct `data-magical-weapon` flag, and that later attacker-effect mutation does not alter already-rendered card attributes.
- [x] **Step 6: Run** `node scripts/weapon-damage.test.mjs`, `node scripts/monster-damage.test.mjs`, `node scripts/attack-resolution.test.mjs`, and `node scripts/effects-targets.test.mjs`; confirm the new behavior assertions fail before implementation.
- [x] **Step 7: Implement optional target resolution and one-time bonus application** in both weapon damage functions; for character attacks consume only the UUID frozen in the Roll Damage button. Reuse existing card transport and do not change incoming damage classification.
- [x] **Step 8: Run** `node scripts/weapon-damage.test.mjs`, `node scripts/monster-damage.test.mjs`, `node scripts/attack-resolution.test.mjs`, `node scripts/effects-targets.test.mjs`, and `node scripts/damage-application.test.mjs`.

### Task 5: Enforce mutual non-overlap and verify the whole cast lifecycle

**Files:**
- Modify: `module/effects/stacking-resolver.mjs`
- Test: `scripts/effects-stacking.test.mjs`
- Test: `scripts/effects-relay.test.mjs`
- Test: `scripts/spell-cast.test.mjs`
- Modify: `reports/sw25-taka/2026-12-29-sacred-vice-weapons-live.md` (create after live verification)

**Interfaces:**
- In `weaponEnchantPolicy`, recognize only the explicit Sacred Weapon / Vice Weapon pair as a cross-family conflict. Return `choice-required` with `replaceIds` for the counterpart and code `sacred-vice-weapon-exclusive`.
- Same-family replacement and all unrelated non-elemental accumulation remain unchanged. The service's existing decision provider handles accept/reject; do not add another dialog or direct document writes.
- Cast persistence continues to use `sw25SpellEquipmentEnchantment`; both effects are actor-targeted, and canonical Item cost/duration/resistance remain the source of truth.

- [x] **Step 1: Add failing stacking tests** in both directions for accept-replacement choice, plus regressions for same-spell replacement and unrelated non-elemental accumulation.
- [x] **Step 2: Run** `node scripts/effects-stacking.test.mjs`; confirm only the paired behavior fails.
- [x] **Step 3: Implement the narrow cross-family conflict** in `weaponEnchantPolicy`, leaving the existing element compatibility branches intact.
- [x] **Step 4: Add failing EffectService relay/cast tests** proving accept replaces only the counterpart, reject preserves the old effect and writes no new effect, and all-resisted cast writes no effect.
- [x] **Step 5: Run** `node scripts/effects-relay.test.mjs` and `node scripts/spell-cast.test.mjs`; implement only any missing flow plumbing revealed by these tests.
- [x] **Step 6: Run focused suites**: catalogue, schema, relay, stacking, cast, attack-resolution, weapon-damage, effects-targets, and damage-application tests.
- [x] **Step 7: If the focused suite passes, run** `npm run check` and `git diff --check`.
- [x] **Step 8 (completed via temporary test install): Foundry v14 integration** was exercised in FoundryPortable with the workspace build. The original installed system was restored afterward and all 332 backed-up files were SHA-256 verified.
- [x] **Step 9: Re-run** `git diff --check`; leave all changes uncommitted and undeployed.
