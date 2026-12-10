# Freeze rider as a real active effect — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Freeze's −4-to-all-Skill-Checks rider (CR III p. 166) is applied as real `changes` on the same persistent `sw25Effect` the cast creates (same `castId`/duration), via an exportable `registerSw25SpellEffectChanges` registry, and surfaces as a locked "Effects" row in the shared temporary-modifier dialog of every parts-building roll flow — players and monsters alike.

**Architecture:** Four layers, each independently testable headless: (1) catalog — new `skill.all` destination in `EFFECT_TARGETS` (version 1→2); (2) producer — `registerSw25SpellEffectChanges` registry in `spell-cast.mjs` mirroring `INSTANT_X_IMMEDIATE_HANDLERS`, feeding `changes` into the existing `applyInstantXPersistentEffect` → `applySw25InstantXEffect` → EffectService path (no new writer, DEC-36 holds); (3) dialog plumbing — `locked` flag through `roll-modifiers.mjs` + dialog + template, plus the shared `effectModifierParts(actor, keys)` injection helper; (4) consumers — every parts-building roll flow seeds the locked row from the prepared ledger via `sw25EffectModifier` (DEC-28), and the sheet's skill `mod` matches the roll.

**Tech Stack:** Plain ES modules (`.mjs`), Foundry VTT v14 APIs only, ApplicationV1 dialog (existing pattern), Handlebars templates validated by `npm run check`, Node test scripts in `scripts/*.test.mjs` (run with `node scripts/<file>.test.mjs`).

**Spec:** `modules/sw25-taka/docs/superpowers/specs/2026-11-27-freeze-rider-active-effect-design.md` (approved 2026-11-27, builder-check corrections incorporated).

## Global Constraints

- Foundry v14 only (`system.json` minimum/verified 14); consult `foundry-api-docs/official-v14/` before API work. No new dependencies.
- DEC-36: EffectService is the sole writer of `sw25Effect` — the producer only fills `application.changes`. DEC-28: consumers read the prepared ledger (`sw25EffectModifier`/`sw25EffectLedger`), never raw effects. DEC-6/DEC-8: SV provenance and one `castId` per cast unchanged.
- TDD: every task writes the failing test first, watches it fail, implements, watches it pass. `npm run check` + all affected suites green after each task.
- No commits, pushes, releases or deploys without explicit authorization (steps below say "run checks", never "commit").
- Do not touch `module/importer/sw25-importer.mjs` or `scripts/class-feature-import.test.mjs` (parallel session's files). No pack/compendium/importer/`system.json` changes.
- Rules verified against `D:\Foundry Assets\Sword-World-Sources\` with citations: Freeze = Core Rulebook III p. 166 (Power 40 + Magic Power Water/Ice, Crit ⑩, Half, −4 all Skill Checks 10 s / 1 round); Spellcasting check plain 2d6 = CR I p. 159.
- PowerShell-only commands; scratch files only under `temp/`, `reports/`, or the project.
- Live validation only at the end, via FoundryPortable world `kkk` + CDP (`temp/sw25-cdp/`), with the deploy dir synced temporarily and restored byte-for-byte (hash-verified) afterwards, Foundry stopped at the end.

## Review Focus

1. **Locked rows can never be dropped by the roller** — a player toggling/removing an active effect row would silently negate Freeze. Pinned by dialog tests in Task 3 (toggle ignored, remove button absent, submit force-enabled).
2. **`skill.all` must aggregate, not collide** — exact-entry precedence over the `skill.` prefix in `resolveSw25EffectTargetKey`; a definition literally named "all" would shadow it. Pinned in Task 1 tests.
3. **Registry lookup must use the canonical key** — ⏩/△ markers stripped via `canonicalSpellKey`; a marker-variant Freeze cast must still find the entry. Pinned in Task 2 tests.
4. **Resisted (Half) targets must get no effect and no rider** — `createCastEffects` skips `result.resisted`; pinned in Task 2.
5. **Zero-value locked rows stay visible but total-neutral** — `enabledModifiersTotal` skips value-0 parts; the row must still render and submit. Pinned in Tasks 1/3.

---

### Task 1: Catalog — `skill.all` destination in `EFFECT_TARGETS`

**Files:**
- Modify: `module/effects/targets.mjs` (add `"skill.all"` exact entry: `ledger: "skills.all"`, group `"skills"`, phase `"roll"`, treatment `accumulate`; bump `EFFECT_TARGETS_VERSION` 1→2)
- Test: `scripts/effects-targets.test.mjs` (update L61 version assertion and L85 group allowlist to include `"skills"`; add cases: `resolveSw25EffectTargetKey("skill.all")` resolves to the exact entry, not the parameterized family; `skill.not-a-skill` still unknown), plus ledger accumulation case in the effective-values suite (an effect change `{key:"skill.all", value:-4}` lands in `system.sw25EffectMods.skills.all` after preparation; `sw25EffectModifier(actor, "skill.all")` returns −4)

**Interfaces:**
- Produces: `EFFECT_TARGETS["skill.all"]`, `EFFECT_TARGETS_VERSION = 2`, `resolveSw25EffectTargetKey("skill.all") → { ok: true, target: { ledger: "skills.all", group: "skills", ... } }`
- Consumers: Task 2 (registry payload), Task 4 (`effectModifierParts`, skill rolls), effective-values preparation

- [ ] **Step 1: Write failing tests** — version===2, group allowlist includes "skills", `skill.all` exact resolution, ledger accumulation −4 in `skills.all`
- [ ] **Step 2: Run `node scripts/effects-targets.test.mjs` (and the effective-values suite) — expect FAIL**
- [ ] **Step 3: Implement** the catalog entry + version bump in `targets.mjs`
- [ ] **Step 4: Run both suites — expect PASS; run `npm run check` — exit 0**

### Task 2: Producer registry — `registerSw25SpellEffectChanges` + Freeze default entry

**Files:**
- Modify: `module/rules/spell-cast.mjs` — new `SPELL_EFFECT_CHANGES` Map + `registerSw25SpellEffectChanges(spellName, changes)` (returns unregister callback), mirroring `INSTANT_X_IMMEDIATE_HANDLERS`/`registerSw25InstantXImmediateHandler` (L1148-1197); default entry `freeze → [{ key: "skill.all", type: "add", value: -4 }]`; in `applyInstantXPersistentEffect` replace `changes: []` (L1105) with `changes: lookup(canonicalSpellKey(spell.name)) ?? []` (deep-copied per target)
- Test: `scripts/spell-cast.test.mjs` (new cases: Freeze cast → persistent effect `system.changes` contains the `skill.all` −4 entry; resisted target → no effect at all; unregistered spell (e.g. Chilling Breath) → `changes` still `[]`, keeping existing L1385/L1399 assertions green; marker-variant name lookup via `canonicalSpellKey`); extend `scripts/effects-instant-x.test.mjs` pass-through case for a registered spell

**Interfaces:**
- Produces: `registerSw25SpellEffectChanges(spellName: string, changes: Array<{key,type,value}>) → () => void`; internal `spellEffectChangesFor(spellName) → changes[]`
- Consumes: `canonicalSpellKey`, `applyInstantXPersistentEffect` context (`spell` resolved from `spellUuid`)

- [ ] **Step 1: Write failing tests** in the two suites above
- [ ] **Step 2: Run both — expect FAIL (registry undefined / changes empty)**
- [ ] **Step 3: Implement** the registry + lookup at L1105
- [ ] **Step 4: Run both suites + `npm run check` — expect PASS / exit 0**

### Task 3: Locked rows — `locked` flag plumbing + `effectModifierParts` helper

**Files:**
- Modify: `module/rules/roll-modifiers.mjs` (`normalizeModifier` passthrough `locked: modifier.locked === true`; new export `effectModifierParts(actor, keys)` → one row `{ label: "Effects", value: Σ sw25EffectModifier(actor, key), enabled: true, temporary: false, locked: true }`; import `sw25EffectModifier` from `../effects/effective-values.mjs` — no cycle)
- Modify: `module/apps/roll-modifiers-dialog.mjs` (constructor passthrough L24-33; toggle handler L82-87 ignores locked; submit L133-138 forces locked rows in as `enabled: true` and carries `locked`)
- Modify: `templates/apps/roll-modifiers-dialog.hbs` (new `{{#if part.locked}}` branch before the temporary branch: `<input type="checkbox" checked disabled>`, static value span, no remove button; add a `sw25-modifier-locked` class hook)
- Test: new `scripts/roll-modifiers.test.mjs` cases (or extend existing suite if one exists): `normalizeModifier` preserves `locked`; `effectModifierParts(mockActorWithLedger, ["skill.all","skill.climb-agility"])` returns one locked row with the summed value; dialog-level: locked row cannot be toggled off, has no remove control, is submitted enabled even at value 0

**Interfaces:**
- Produces: `effectModifierParts(actor, keys: string[]) → [{ label: "Effects", value: number, enabled: true, temporary: false, locked: true }]`; modifier part shape gains optional `locked?: boolean`
- Consumes: `sw25EffectModifier` (Task 1 catalog)

- [ ] **Step 1: Write failing tests**
- [ ] **Step 2: Run — expect FAIL**
- [ ] **Step 3: Implement** helper + dialog + template changes
- [ ] **Step 4: Run suite + `npm run check` (template validation) — expect PASS / exit 0**

### Task 4: Skill-check consumers — sheet display + `roll-skill` parts path + resistance + initiative

**Rule basis (verified 2026-11-27 against sources):** CR I pp. 116-117 "List of Skill Checks" includes Accuracy (p. 102), Evasion (p. 104), Initiative (p. 104), Spellcasting (p. 106), Monster Knowledge (p. 106), Death/Fortitude (p. 110), Willpower (p. 110) — `SW2.5 SRD/sources/book-i/tables/page-116-table*.tsv`, `page-117-table*.tsv`; CR I p. 100 maps resistance contests to Willpower/Fortitude Checks; CR I p. 114; CR I p. 118 ("During combat, you will perform various Skill Checks such as Accuracy, Evasion, and Spellcasting Checks"). So `skill.all` is added by **every** check consumer, not only ordinary skills.

**Files:**
- Modify: `module/actor/actor-sheet.mjs` — `buildSkillEntry` (~L630): `mod` gains `sw25EffectLedger(this.actor).skills` sum (`skills.all` + `skills[def.key]`); `_onRollSkill` (~L1060): read the skill key from the row (ensure `data-skill-key` is present on the roll button in `templates/actor/character-sheet.hbs` L68-76), build `parts = [...baseParts, ...effectModifierParts(this.actor, ["skill.all", `skill.${key}`])]`, `promptModifiers = event.shiftKey ? openRollModifiersDialog : (cfg) => cfg.parts` (mirror `_onRollAttack` L1488-1492), roll via `assembleRollFormula("2d6", enabledModifiersTotal(parts))` instead of string interpolation
- Modify: `module/combat/monster-knowledge.mjs` — append `...effectModifierParts(actor, ["skill.all", "skill.monster-knowledge-intelligence"])` to the shared seed (L1085-1089)
- Modify: `module/rules/spell-cast.mjs` — `characterWillpower`/`characterFortitude` (L265-285) add `sw25EffectModifier(target, "skill.all")` alongside `resistance.*`; monster active resistance modifier (L563-564) adds `sw25EffectModifier(target, "skill.all")` to the `2d6 + modifier` roll
- Modify: `module/combat/side-initiative.mjs` — `characterInitiativeModifier` (L53-68) adds `sw25EffectModifier(actor, "skill.all")` to the returned modifier (native tracker dice stay `2d6 + modifier`)
- Test: extend actor-sheet-related suite if one exists, else new `scripts/skill-rolls.test.mjs`: buildSkillEntry mod includes ledger sum; `_onRollSkill` parts contain one locked Effects row; monster-knowledge seed contains the locked row (check `scripts/monster-knowledge-roll.test.mjs` label assertions still pass); spell-cast suite: characterWillpower/Fortitude and monster active resistance include `skills.all`; side-initiative suite (if any): modifier includes `skills.all`

**Interfaces:**
- Consumes: `effectModifierParts` (Task 3), `sw25EffectLedger`, skill definitions (`SKILL_DEFINITION_MAP`)

- [ ] **Step 1: Write failing tests**
- [ ] **Step 2: Run — expect FAIL**
- [ ] **Step 3: Implement** sheet + handler + template + monster-knowledge seed
- [ ] **Step 4: Run suites + `npm run check` — expect PASS / exit 0**

### Task 5: Combat/spellcasting consumers — locked Effects rows everywhere parts are built

**Files:**
- Modify: `module/rules/spell-cast.mjs` — `spellcastingMagicPowerParts` L245: "Effects" row becomes `effectModifierParts(actor, ["skill.all", "combat.magicPower"])[0]` (locked)
- Modify: `module/actor/actor-sheet.mjs` — `accuracyParts` L1479-1485: "Effects" row migrates to locked via the helper with keys `["skill.all", "combat.accuracy"]` (stays in the sheet so `attack-resolution.test.mjs:266` keeps passing)
- Modify: `module/combat/attack-resolution.mjs` — defender dialog seed (L511-512): append locked row for the target via `effectModifierParts(targetActor, ["skill.all", "combat.evasion"])`; `monsterWeaponAttackFlow` (L485-547): fold `sw25EffectModifier(monsterActor, "skill.all") + sw25EffectModifier(monsterActor, "combat.accuracy")` into active mode (`assembleRollFormula("2d6", attackBase + effectMod)`) and passive mode (`fixedValue(...) + effectMod`)
- Test: extend `scripts/attack-resolution.test.mjs`, `scripts/monster-combat-resolution.test.mjs`: monster attack with a ledger mock folds `skills.all + combat.accuracy` in both modes; defender dialog seed contains the locked evasion row; spell-cast suite: `spellcastingMagicPowerParts` returns a locked Effects row summing `skill.all + combat.magicPower`; `scripts/spell-cast-connection.test.mjs` if it asserts the parts shape

**Interfaces:**
- Consumes: `effectModifierParts`, `sw25EffectModifier` (Tasks 1, 3)

- [ ] **Step 1: Write failing tests**
- [ ] **Step 2: Run affected suites — expect FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run all affected suites + `npm run check` — expect PASS / exit 0**

### Task 6: Full headless validation

- [ ] **Step 1:** Run the whole test set (`node scripts/<each>.test.mjs` for all suites, or the project's aggregate if one exists) — all PASS
- [ ] **Step 2:** Run `npm run check` in `modules/sw25-taka` — exit code 0
- [ ] **Step 3:** Record results in the task ledger (`temp/sw25-sdd/2026-11-27-freeze-rider/progress.md`); **no commit** (awaiting authorization)

### Task 7: Live validation in FoundryPortable (world `kkk`) + evidence report

- [ ] **Step 1:** Temporarily sync `modules/sw25-taka` (excl. `.git`) to `D:\Foundry Assets\FoundryPortable\Data\systems\sw25-taka\`, backing up the current deploy dir first (hash manifest before/after restore)
- [ ] **Step 2:** Launch FoundryPortable (`--remote-debugging-port=9222 --world=kkk`), wait for 200 on `http://127.0.0.1:30000/game`, login via CDP (`temp/sw25-cdp/cdp-run.mjs` + `login.js`)
- [ ] **Step 3:** Scenarios (CDP scripts under `temp/sw25-cdp/`): (a) cast Freeze on a character target in combat → persistent `sw25Effect` exists with `changes: [{key:"skill.all", value:-4}]`, `castId` matches the cast, duration rounds:1; (b) same on a monster token; (c) Half-resisted target → no effect; (d) on the frozen target, each check flow shows the locked −4: skill roll dialog (Shift+click, checkbox disabled, total includes it) + sheet `mod`, attack roll dialog (`skill.all + combat.accuracy`), evasion dialog, spellcasting dialog (`skill.all + combat.magicPower`), resistance roll (character Willpower/Fortitude and monster active resistance), initiative modifier; (e) Dispel Magic on the target → effect removed via EffectService → ledger recomputes to 0 everywhere; (f) monster attack flow folds `skills.all + combat.accuracy` from the monster ledger in both active and passive modes
- [ ] **Step 4:** Write `reports/freeze-rider-active-effect-report.md` with per-scenario evidence (plain fields only — never serialize Foundry documents over CDP)
- [ ] **Step 5:** Restore deploy dir byte-for-byte (verify hashes), stop Foundry

---

## Self-review (run by the author, 2026-11-27)

1. **Spec coverage:** registry+Freeze (Task 2), same-effect/same-castId (Task 2, existing `createCastEffects`), `skill.all`+version (Task 1), locked dialog rows (Task 3), all parts flows incl. conjuro (Tasks 4-5), players+monsters (Tasks 4-5, prepareData pipeline is actor-type-agnostic), sheet display (Task 4), out-of-scope items documented. ✔
2. **Step scan:** each step is one action with a checkable result; no "TBD"; signatures named in Interfaces blocks. ✔
3. **Type consistency:** `effectModifierParts(actor, keys)` defined in Task 3 and consumed identically in Tasks 4-5; `registerSw25SpellEffectChanges` defined in Task 2; `locked?: boolean` on the part shape. ✔
4. **Review Focus:** each of the five lines maps to a task's tests (dialog tests Task 3; exact-entry precedence Task 1; canonical key + resisted target Task 2; zero-value locked row Tasks 1/3). ✔
5. **Proportion:** plan is decision-dense, not a code transcript; bodies appear only where the spec pins values (Freeze entry −4/`skill.all`). ✔
