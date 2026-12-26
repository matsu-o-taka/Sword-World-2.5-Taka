# Phase 10 — Generic 2d table effects (M21) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Standing directive (2026-12-20, permanent):** inline execution only — no subagents. TDD: every test watched RED before GREEN. No commits beyond the plan's own, no push/release/deploy without explicit authorization.

**Goal:** Land Phase 10 of the spell-mechanics catalogue: one generic 2d-table mechanic (`system.table`) that migrates the 7 hardcoded nature-spirit damage bands and automates the 3 branch-dependent rider spells (Insanity, †Banish, ‡Fear) — per-target 2d rolls at cast time applying M04/M05/M06 payloads through the existing effect stack — with Manapoly and ⏩Critical Preparation documented as manual exclusions.

**Architecture:** Pure table engine (`module/rules/spell-tables.mjs`: canonical tables with citations, validator, resolver, stored→legacy→canonical accessor) consumed by the spell-damage flow via the existing `specialDamageBands` compat contract. Rider orchestration (`module/rules/spell-table-riders.mjs`) called from `createCastEffects`'s eligible-target loop in place of the standard Instant/X marker application; branch payloads ride `applyInstantXPersistentEffect` (changes/conditions/restriction, branch `durationOverride`, branch note via `flags`), so EffectService, relay transport, stacking and Dispel/Wordbreak keep working unchanged.

**Tech Stack:** Foundry VTT v14 (ApplicationV1 sheets untouched), ES modules, `node:assert/strict` test scripts, PowerShell.

**Spec:** `docs/superpowers/specs/2026-12-25-phase10-generic-2d-tables-design.md` (approved 2026-12-25: approach A + fidelity defaults 1–7).

## Global Constraints

- Additive schema only, schema stays v1 (DEC-41). `system.table` joins the Spell Item; legacy documents without it normalize to "no table".
- Every effect write through EffectService (`requestSw25EffectOperation("apply")`); deletions only via `removeSw25Effect` (DEC-36). `flags` is already on the relay `apply` whitelist — no relay change is expected; if a new transport field turns out necessary, add it WITH a direct relay transport test (Phase 3b lesson).
- Phase 0 review ledger discipline: per-binding promotion with printed-page citations (printed page = PDF page) before a table drives behavior; binding edits require regenerating `scripts/fixtures/spell-mechanics-integrity.json` (positional `spells` mirror of the bindings; keep `note`/`provenanceSource`/`catalog` verbatim).
- No compendium package identifiers or foreign UUIDs in runtime data (FORBIDDEN_OUTPUT guard).
- Verified printed values (Task 1/Task 2 copy them verbatim): Wolf's Bite ML p. 20 (0/3/6), Thorn Bash ML p. 21 (4/7/13), Kong Smash ML p. 23 (12/15/18), Boar Rush ML p. 24 (13/16/19), Marsavra Smash ML p. 24 (18/21/24), Lunar Attack ML p. 26 (18/21/36), Double Stomp ML p. 27 (24/27/30, "Roll 2d for each target"); Banish CR I p. 231 + Fear CR II p. 323 (shared table: 2–4 berserk +2 Acc/−2 Eva 3 rounds, 5–9 −1 Acc/Eva/Spellcasting 18 rounds, 10–12 flee-or-cower manual); Insanity CR II p. 180 (2–4 berserk 3 rounds, 5–9 Intelligence −12 min 1 18 rounds, 10–12 no Major Actions 3 rounds); Manapoly Magus Arts p. 132; Critical Preparation Magus Arts p. 123.
- PowerShell-only; `git -C "D:\Foundry Assets\modules\sw25-taka" ...`; `npm --prefix 'D:\Foundry Assets\modules\sw25-taka' run check` EXIT 0 before every commit; live scripts `temp/sw25-cdp/p10v-*.js`; reports in `reports/sw25-taka/` (never inside the module); Foundry stopped after live validation unless asked.
- Verified environment facts (recon 2026-12-25): `isInstantXSpell("Instant/Various")` → true; `getPersistentSpellData` → `{ durationScale: "other", initialDuration: null, remainingDuration: null, outOfCombat: null }`; `getInstantXSpellIdentity` → `{ family: "Insanity", rank: 0 }`. So rider spells pass today's gates and create an inert marker — the fix is a loop branch, NOT a gate change.
- `applyInstantXPersistentEffect`'s `durationOverride` else-branch hardcodes `sourceDuration: { unit: "seconds", amount: 10 }` (Phase 3b); extend it to honor `context.durationOverride.sourceDuration` when provided (backward compatible: Phase 3b callers pass none).

## Review Focus

1. **Resisted/excluded target receiving a branch** — the cast flow filters `eligible` before the loop; a rider roll for a resisted target would violate the cross-phase invariant. Pinned: wiring test in Task 6 (resisted target → no rider call, no effect).
2. **Legacy bands round-trip losing data or identity** — `specialDamageBands` returns the STORED array by reference (existing contract `assert.equal(specialDamageBands(specialSpell), bands)`). Pinned: kept-green power-table test + new identity test in Task 3.
3. **A malformed stored table silently mis-resolving** (gap, overlap, non-integer bounds) — `spellTable` validates stored tables, warns and falls through instead of honoring garbage. Pinned: Task 2 validator + fallthrough tests.
4. **`combat.spellcasting` leaking into damage Magic Power** — it enters ONLY `spellcastingMagicPowerParts` (the check SV), never `spellDamageMagicPower`. Pinned: Task 4 test asserts both directions.
5. **Out-of-combat rider effect fabricating a 10-second identity** — the branch's own `sourceDuration` seconds (30/180) must survive the manual fallback. Pinned: Task 6 duration tests + kept-green `spell-cast-temporary.test.mjs`.

---

### Task 1: Review the 12 M21 bindings (data foundation)

**Files:**
- Modify: `module/data/spell-mechanics-bindings.json`
- Modify (regenerate): `scripts/fixtures/spell-mechanics-integrity.json`
- Test: `scripts/spell-mechanics-catalog.test.mjs` (existing suite, no edit expected)

**Interfaces:**
- Consumes: printed citations listed in Global Constraints.
- Produces: `rule-validated` M21 bindings for the 8 automated spells; `reviewed` Manapoly exclusion; correction notes on the 3 rider spells' heuristic M04/M05/M06 entries. Later tasks rely on nothing from this task except provenance discipline.

- [ ] **Step 1 (RED): edit the 12 M21 bindings exactly as follows**, then run `node scripts/spell-mechanics-catalog.test.mjs` and watch it FAIL (fixture mismatch):
  - 7 nature spells + `insanity`: M21 `reviewState: "rule-validated"`, `ruleCitation: "<source> p. <page> (spell entry)"` (citations from Global Constraints), `note: "Full text verified <cite>: the printed 2d table is automated via system.table branches (Phase 10)."`
  - `manapoly`: M21 `reviewState: "reviewed"`, `ruleCitation: "Magus Arts p. 132 (spell entry)"`, `note: "Full text verified Magus Arts p. 132: the 2d roll recurs at the end of each of the caster's turns (4-12 drains 2 fixed MP in area except the caster and stores it in the magisphere; 2-3 destroys it and cancels the spell). MANUAL EXCLUSION (Phase 10): a timed MP-drain accumulator needs no static table; the GM resolves it."`
  - `critical preparation`: append to the existing M21 note: `" | MANUAL EXCLUSION (Phase 10): the effect is a cross-actor tally of 2d rolls for one round (Magus Arts p. 123), not a static table; the GM resolves it."`
  - `†banish`, `‡fear`, `insanity`: every heuristic M04/M05/M06 entry of these three spells gets `note` prefixed: `"Branch-dependent rider (M21): the printed effect is a 2d table (<cite>); this static payload is not supported — the branch effects are resolved per-branch at roll time (Phase 10)."` (keep the existing params untouched; these entries stay `auto` and inert).
- [ ] **Step 2 (GREEN): regenerate the fixture** — one node inline script: read the fixture, replace `fixture.spells` positionally with the bindings' spell entries mapped to the fixture's mechanic shape (`{ key, name, sourceUrl, note, mechanics: [{ id, params, reviewState, provisional, ruleCitation, note }] }`), write back preserving `note`, `provenanceSource`, `catalog`. Run the catalog test → PASS.
- [ ] **Step 3: run the full integrity suite** `node scripts/spell-mechanics-catalog.test.mjs` → EXIT 0.
- [ ] **Step 4: commit**

```powershell
git -C "D:\Foundry Assets\modules\sw25-taka" add module/data/spell-mechanics-bindings.json scripts/fixtures/spell-mechanics-integrity.json
git -C "D:\Foundry Assets\modules\sw25-taka" commit -m "data: review M21 bindings, branch-rider exclusions (Phase 10 task 1)"
```

### Task 2: Table engine — `module/rules/spell-tables.mjs`

**Files:**
- Create: `module/rules/spell-tables.mjs`
- Test: `scripts/spell-tables.test.mjs`

**Interfaces:**
- Consumes: `canonicalSpellName` from `./spell-data.mjs`; `resolveSw25EffectTargetKey` from `../effects/targets.mjs`; `isSw25ConditionId` from `../effects/conditions.mjs`; `validateSw25RestrictionPayload` from `../effects/restrictions.mjs`.
- Produces (Tasks 3/5/6 depend on these exact names):
  - `SW25_SPELL_TABLES` — `Readonly<Record<string, table>>` keyed by canonical lowercase spell name, each `{ roll: "2d", citation, aliases?: string[], branches: [{ min, max, effect }] }`.
  - `validateSw25Table(table)` → `{ ok: true } | { ok: false, code, error }`. Codes: `"not-an-object"`, `"bad-roll"`, `"empty-branches"`, `"bad-bounds"` (non-integer or outside 2–12 or min>max), `"overlap"`, `"coverage"` (first-missing total reported), `"bad-effect"` (no effect object / unknown `effect.kind`), `"bad-rider"` (rider effect with none of changes/conditions/restrictions/manual; non-integer duration; invalid change/condition/restriction payload — delegates to the three imported validators).
  - `resolveSw25TableBranch(table, diceTotal)` → branch or `null` (integer total, first match, inclusive bounds, no validation).
  - `spellTable(spell)` → table or `null`. Precedence: stored `spell.system.table` (must `validateSw25Table`; invalid → `console.warn` + fall through) → stored `spell.system.specialDamageBands` (length>0, converted via the internal `legacyBandsToTable`) → canonical entry matched by canonical name OR `aliases` OR sourceUrl slug (`spell:<kebab-name>` substring, mirroring today's bands fallback) → `null`.
  - `spellRiderTable(spell)` → `spellTable(spell)` when it has ≥1 `effect.kind === "rider"` branch, else `null`.
  - `sw25SpellHasRiderTable(spell)` → boolean (the cast-flow predicate).
  - `sw25TableBranchDuration(effect)` → `{ rounds, seconds } | null` from `effect.duration`.
  - `validateSw25RiderEffect(effect)` → same result shape as `validateSw25Table` (used by Task 6 at apply time and by the canonical-table static test here).

- [ ] **Step 1 (RED): write `scripts/spell-tables.test.mjs`** (plain node:assert, no Foundry globals needed — the module must stay importable without them):
  1. `validateSw25Table`: accepts a well-formed 2–12 table; rejects gap, overlap, `min>max`, bounds 1/13, unknown kind, rider with no pieces; error message names the first missing total for `coverage`.
  2. `resolveSw25TableBranch`: inclusive bounds (2, 6, 9, 12 hit), `null` for 1 and 13 and non-numeric, first match wins on a synthetic overlapping input.
  3. `spellTable` precedence: stored valid table wins; stored INVALID table warns and falls through to canonical; stored legacy bands convert to a damage table (`kind: "damage"`, bonus/damageType/text preserved); canonical matched by name, by alias (`"wolfs bite"`, `"bohr rush"`), and by sourceUrl slug.
  4. `sw25SpellHasRiderTable`/`spellRiderTable`: true for the 3 canonical rider spells, false for the 7 damage spells and for a spell without a table.
  5. `sw25TableBranchDuration`: `{ rounds: 3, seconds: 30 }` round-trips; missing/zero rounds → null.
  6. **Static canonical check**: every `SW25_SPELL_TABLES` entry passes `validateSw25Table`; the 7 damage tables assert EXACT printed bonuses and `damageType: "physical"` (the migration regression — copy the Global Constraints numbers verbatim into the assertions); the 3 rider tables assert the exact approved payloads: Insanity 2–4 = `combat.accuracy +2`, `combat.evasion -2`, conditions `["berserk"]`, 3 rounds/30 s; 5–9 = `ability.intelligence -12`, 18 rounds/180 s; 10–12 = restrictions `attack` + `spellcast`, 3 rounds/30 s; Banish/Fear 5–9 = `combat.accuracy -1`, `combat.evasion -1`, `combat.spellcasting -1`, 18 rounds/180 s; Banish/Fear 10–12 = `manual: true`, no pieces.
- [ ] **Step 2: run it → FAIL** (`Cannot find module .../spell-tables.mjs`).
- [ ] **Step 3: implement `module/rules/spell-tables.mjs`** with the canonical tables (citations in each entry's `citation` field; texts copied from the printed entries — for damage branches reuse the shipped band texts verbatim: e.g. Wolf's Bite first branch `"Magic Power points as physical damage."`). Module header documents: why canonical tables are authored data with citations (never parsed prose), the CR II p. 146 max-12 context, the two manual exclusions.
- [ ] **Step 4: run it → PASS.**
- [ ] **Step 5: commit**

```powershell
git -C "D:\Foundry Assets\modules\sw25-taka" add module/rules/spell-tables.mjs scripts/spell-tables.test.mjs
git -C "D:\Foundry Assets\modules\sw25-taka" commit -m "feat: generic 2d-table engine with canonical spell tables (M21)"
```

### Task 3: Migration — the spell-damage flow consumes `system.table`

**Files:**
- Modify: `module/rules/spell-damage.mjs` (delete the 7 hardcoded band constants)
- Test: `scripts/spell-tables.test.mjs` (extend), existing `scripts/power-table.test.mjs` + `scripts/spell-data.test.mjs` + `scripts/spell-cast.test.mjs` stay green

**Interfaces:**
- Consumes: `spellTable` (Task 2).
- Produces: `specialDamageBands(spell)` keeps its EXACT signature and contract: stored `system.specialDamageBands` returned BY REFERENCE first; otherwise the damage-branch view of `spellTable(spell)` (`[{ min, max, bonus, damageType, text }]`, `[]` when none). `resolveSpecialSpellDamage(bands, diceTotal, magicPowerResult)` resolves the lookup through `resolveSw25TableBranch({ roll: "2d", branches: bands }, diceTotal)` and keeps its return shape `{ band, bonus, total }`.

- [ ] **Step 1 (RED): extend `scripts/spell-tables.test.mjs`** with: for each of the 7 spells, `specialDamageBands({ name })` and `specialDamageBands({ system: { sourceUrl: "https://sw25.wikidot.com/spell:<slug>" } })` return the printed bands (slug tests must cover `spell:wolfs-bite` and `spell:bohr-rush`); a spell with a stored TABLE returns its damage view through `specialDamageBands`; a spell with BOTH stored bands and a stored table resolves from the stored table.
- [ ] **Step 2: run → FAIL** (canonical fallback currently comes from the constants — the stored-table case fails because `spellTable` is not consulted).
- [ ] **Step 3: rewrite `specialDamageBands`** in `module/rules/spell-damage.mjs` per the Produces contract, DELETE the 7 constants, and make `resolveSpecialSpellDamage` delegate its lookup to `resolveSw25TableBranch`. No other function in the file changes (`isDoubleStomp`, `rollSpecialSpellDamage`, `rollDoubleStompDamage` keep working through the accessor).
- [ ] **Step 4: run the regression set** — `node scripts/spell-tables.test.mjs`, `node scripts/power-table.test.mjs`, `node scripts/spell-data.test.mjs`, `node scripts/spell-cast.test.mjs` → all PASS (the power-table identity assertion is the reference-preservation pin).
- [ ] **Step 5: commit**

```powershell
git -C "D:\Foundry Assets\modules\sw25-taka" add module/rules/spell-damage.mjs scripts/spell-tables.test.mjs
git -C "D:\Foundry Assets\modules\sw25-taka" commit -m "feat: spell-damage bands migrate onto the generic system.table path"
```

### Task 4: `combat.spellcasting` destination (approved default 1)

**Files:**
- Modify: `module/effects/targets.mjs` (one catalog entry)
- Modify: `module/rules/spell-cast.mjs` (`spellcastingMagicPowerParts` — add the key to the existing `effectModifierParts(actor, ["skill.all", "combat.magicPower"])` array)
- Test: `scripts/effects-targets.test.mjs` (extend), `scripts/effects-configurator.test.mjs` (extend), `scripts/spell-cast.test.mjs` (extend)

**Interfaces:**
- Consumes: nothing new.
- Produces: catalog entry `"combat.spellcasting": { key: "combat.spellcasting", group: "combat", nature: "arithmetic", label: "Spellcasting", phase: "roll", ledger: "combat.spellcasting", treatment: "accumulate" }` (the ledger group accumulates dynamically — `addToLedgerPath` creates `combat.spellcasting` — verified recon; NO effective-values change).

- [ ] **Step 1 (RED): write the tests**:
  1. `effects-targets.test.mjs`: the entry is declared with `nature: "arithmetic"`; `resolveSw25EffectTargetKey("combat.spellcasting")` resolves; a fake actor with an effect carrying `{ key: "combat.spellcasting", type: "add", value: -1 }` accumulates it (prepareSw25EffectiveValues + sw25EffectModifier pattern used by that suite); unknown keys still reject (existing behavior untouched).
  2. `effects-configurator.test.mjs`: `sw25GenericModifierTargetOptions()` includes `combat.spellcasting` in the combat group.
  3. `spell-cast.test.mjs`: `spellcastingMagicPowerParts(actor, castingClass)` includes a row for the `combat.spellcasting` ledger value (assert via an actor stub with a prepared ledger); `spellDamageMagicPower` on the same stub is UNCHANGED by a `combat.spellcasting` entry (Review Focus 4).
- [ ] **Step 2: run → FAIL** (entry missing).
- [ ] **Step 3: implement** the catalog entry + the one-line composition change.
- [ ] **Step 4: run the three suites → PASS.**
- [ ] **Step 5: commit**

```powershell
git -C "D:\Foundry Assets\modules\sw25-taka" add module/effects/targets.mjs module/rules/spell-cast.mjs scripts/effects-targets.test.mjs scripts/effects-configurator.test.mjs scripts/spell-cast.test.mjs
git -C "D:\Foundry Assets\modules\sw25-taka" commit -m "feat: combat.spellcasting modifier destination for the Spellcasting check"
```

### Task 5: Schema + normalization — `system.table` on the Spell Item

**Files:**
- Modify: `template.json` (spell template gains `"table": { "roll": "", "branches": [] }` next to `specialDamageBands`)
- Modify: `module/rules/spell-data.mjs` (`normalizeSpellData` whitelists `table`; import `validateSw25Table` from `./spell-tables.mjs` — function-level ESM cycle with `canonicalSpellName`, same pattern the codebase already ships)
- Test: `scripts/spell-normalization.test.mjs` (extend)

**Interfaces:**
- Produces: `normalizeSpellData` keeps a valid stored table verbatim, replaces an invalid one with the empty `{ roll: "", branches: [] }` (plus one `console.warn` naming the spell), and defaults absent to the empty shape. Existing documents without the field stay valid (additive field, DEC-41).

- [ ] **Step 1 (RED): extend `scripts/spell-normalization.test.mjs`**: a system with a valid `table` survives normalization byte-identical; an invalid `table` (overlapping branches) normalizes to the empty shape; an absent `table` normalizes to the empty shape; `template.json`'s spell template contains the empty-shape `table` field (parse the JSON in the test).
- [ ] **Step 2: run → FAIL.**
- [ ] **Step 3: implement** the template field + the normalizer whitelist.
- [ ] **Step 4: run `node scripts/spell-normalization.test.mjs` and `node scripts/sw25-importer-identity.test.mjs` → PASS** (the importer keeps writing `specialDamageBands`; it is NOT changed — the accessor converts).
- [ ] **Step 5: commit**

```powershell
git -C "D:\Foundry Assets\modules\sw25-taka" add template.json module/rules/spell-data.mjs scripts/spell-normalization.test.mjs
git -C "D:\Foundry Assets\modules\sw25-taka" commit -m "feat: system.table additive spell schema with normalization"
```

### Task 6: Rider application — branches resolve and apply at roll time

**Files:**
- Create: `module/rules/spell-table-riders.mjs`
- Modify: `module/rules/spell-cast.mjs` (three small edits, below)
- Test: `scripts/spell-table-riders.test.mjs` (new; mirror the Foundry mock harness of `scripts/spell-cast.test.mjs` — MockRoll + `rollQueue`, ChatMessage capture, the service/relay interception that suite already uses)

**Interfaces:**
- Consumes: `spellRiderTable`, `resolveSw25TableBranch`, `validateSw25RiderEffect`, `sw25TableBranchDuration` (Task 2); `applyInstantXPersistentEffect` from `./spell-cast.mjs` (function-level ESM cycle — precedent: `spell-cast` ↔ `zones/barrier-crossing`; both sides are function declarations, no top-level evaluation).
- Produces:
  - `applySw25SpellTableRiders({ spell, caster, target, context })` — `context: { spellUuid, casterUuid, successValue, successValueSource, castId, castingClassId }`. Rolls `new Roll("2d6")`, resolves the branch (NO fumble branch: a table determination is not a check — double 1 = total 2 = first branch; precedent `rollNaturalPower`), validates the rider effect (invalid piece → `console.warn` + that piece dropped, remaining pieces still apply — never silently applied, never a whole-effect abort), posts the branch card, and calls `applyInstantXPersistentEffect(target, call)` ONCE per restriction facet (0 calls for `manual: true`; the FIRST call carries `changes` + `conditions`; every call carries the branch `flags` and the `durationOverride`).
  - Branch card (ChatMessage, `sw25-chat-card` classes, `foundry.utils.escapeHTML` everywhere): spell name + "2d table", target name, `rolled <total> → <min>–<max>`, the printed `text`, the applied pieces list (signed modifiers, condition labels, restriction labels), the `note` when present.
  - `durationOverride` per call: `{ durationScale: "rounds", initialDuration: rounds, remainingDuration: rounds, sourceDuration: { unit: "seconds", amount: seconds } }` when `sw25TableBranchDuration(effect)` is non-null, else absent.
  - Branch flags per call: `flags: { "sw25-taka": { sw25TableBranch: { roll: total, min, max, text, note } } }` (the `flags` relay field already transports it; EffectService persists it verbatim).
- `spell-cast.mjs` edits:
  1. In `createCastEffects`, hoist `const riderTableSpell = sw25SpellHasRiderTable(spell);` before the eligible loop; inside the loop: `if (riderTableSpell) { await applySw25SpellTableRiders({ spell, caster, target: result.target, context: { spellUuid: spell.uuid, casterUuid: caster.uuid, successValue, successValueSource, castId, castingClassId: castingClass?.id ?? null } }); continue; }` — the standard marker application never runs for rider spells (today it creates an inert "other"-scale marker: recon-verified).
  2. In `applyInstantXPersistentEffect`, the `durationOverride` manual fallback honors `context.durationOverride.sourceDuration ?? { unit: "seconds", amount: 10 }` (backward compatible), and `context.flags` merges with `tokenVisualOverrideFlagsFor` under `flags[FLAG_SCOPE]` (token override keys win).
  3. In `postCastCard`, when `sw25SpellHasRiderTable(spell)`, push one info line: `Roll 2d for each affected target and consult the table.`

- [ ] **Step 1: pin the harness** — read `scripts/spell-cast.test.mjs`'s mock section (Roll queue, ChatMessage capture, how EffectService applies are intercepted) and reuse its helpers verbatim in the new test file.
- [ ] **Step 2 (RED): write `scripts/spell-table-riders.test.mjs`**:
  1. Insanity, scripted roll 2 (double 1): branch 2–4 applies — first apply call carries `changes` `combat.accuracy +2` / `combat.evasion -2` and `conditions ["berserk"]`, `durationOverride` rounds 3 + `sourceDuration` 30 s, shared `castId`, branch flags present; NO fumble card, NO "no damage" message.
  2. Scripted roll 7: `ability.intelligence -12`, 18 rounds / 180 s.
  3. Scripted roll 11: TWO apply calls — restrictions `attack` then `spellcast`, both 3 rounds, neither carries changes/conditions.
  4. †Banish with two eligible targets: two independent scripted rolls resolve two different branches; each card names its target.
  5. Manual branch (Banish/Fear 10–12): zero apply calls, card carries the flee/cower text.
  6. A test-injected table with an unknown change key: warn, that piece dropped, the other pieces still apply.
  7. Wiring: `createCastEffects` for a rider spell with `targetResults = [eligible, resisted, excluded]` calls the rider path EXACTLY once (for the eligible target) and the standard `applyInstantXPersistentEffect` path never runs (assert via the captured service operations: only the rider calls appear).
  8. `postCastCard` renders the table note for a rider spell and not for others.
- [ ] **Step 3: run → FAIL.**
- [ ] **Step 4: implement** `module/rules/spell-table-riders.mjs` + the three `spell-cast.mjs` edits.
- [ ] **Step 5: run the regression set** — `node scripts/spell-table-riders.test.mjs`, `node scripts/spell-tables.test.mjs`, `node scripts/spell-cast.test.mjs`, `node scripts/spell-cast-temporary.test.mjs` (sourceDuration change), `node scripts/effects-instant-x.test.mjs`, `node scripts/effects-instant-x-application.test.mjs`, `node scripts/spell-cast-timed-riders.test.mjs` → all PASS.
- [ ] **Step 6: commit**

```powershell
git -C "D:\Foundry Assets\modules\sw25-taka" add module/rules/spell-table-riders.mjs module/rules/spell-cast.mjs scripts/spell-table-riders.test.mjs
git -C "D:\Foundry Assets\modules\sw25-taka" commit -m "feat: branch-dependent 2d tables resolve and apply at roll time (M21)"
```

### Task 7: Branch note in the effect inspector (game-info surface)

**Files:**
- Modify: `module/effects/effects-tab.mjs` — `describeSw25Effect` (line ~520; the inspection data builder consumed by `buildSw25EffectInspection` → `Sw25EffectInspector`) gains a read-only presentation field `tableBranch`
- Modify: `templates/apps/effect-inspector.hbs` (renders `effect.changesSummary` at line 9; the branch line goes below the summary)
- Test: `scripts/effects-schema.test.mjs` (existing suite covers `describeSw25Effect` — extend there)

**Interfaces:**
- Consumes: `flags["sw25-taka"].sw25TableBranch` (Task 6 shape `{ roll, min, max, text, note }`); read via the effect document's `flags` (presentation only, never written here).
- Produces: inspection data gains `tableBranch: { roll, min, max, text, note } | null` (absent/invalid flag → `null`; nothing invented), and the inspector template renders the branch `text` (and `note` when present) in the existing summary style — game information only, never a data dump (2026-12-21 redesign constraint).

- [ ] **Step 1 (RED): extend `scripts/effects-schema.test.mjs`** — an effect stub carrying `flags["sw25-taka"].sw25TableBranch` yields inspection data with the `tableBranch` field intact; an effect without the flag yields `tableBranch: null` and every existing field unchanged.
- [ ] **Step 2: run → FAIL.** **Step 3: implement** the presentation field + the template line. **Step 4: run the suite → PASS** (`node scripts/effects-schema.test.mjs`).
- [ ] **Step 5: commit**

```powershell
git -C "D:\Foundry Assets\modules\sw25-taka" add module/effects/effects-tab.mjs templates/apps/effect-inspector.hbs scripts/effects-schema.test.mjs
git -C "D:\Foundry Assets\modules\sw25-taka" commit -m "feat: effect inspector shows the rolled 2d-table branch"
```

### Task 8: Full check + docs

- [ ] **Step 1:** `npm --prefix 'D:\Foundry Assets\modules\sw25-taka' run check` → EXIT 0; run the FULL test sweep (`node scripts/*.test.mjs` loop or the project's sweep command) → all EXIT 0.
- [ ] **Step 2: commit (nothing staged = no commit; fix anything red first).**

### Task 9: Live CDP validation in world `kkk`

**Files:**
- Create: `temp/sw25-cdp/p10v-0-login.js`, `p10v-1-damage-table.js`, `p10v-2-insanity.js`, `p10v-3-banish-fear.js`, `p10v-4-double-stomp.js`, `p10v-9-cleanup.js`

- [ ] **Step 1: environment** — Foundry Portable already running (or relaunch per AGENTS.md), `/game` 200, deploy the working tree: `robocopy "D:\Foundry Assets\modules\sw25-taka" "D:\Foundry Assets\FoundryPortable\Data\systems\sw25-taka" /MIR /XD .git .superpowers node_modules` (exit codes 0/1 OK), reload the CDP page, log in if at `/join`.
- [ ] **Step 2: scenario scripts** (read-only probes wrapped in try/catch `{ok, error}`; NEVER serialize Foundry documents):
  1. **Damage table (migration)**: ensure a caster actor owns Wolf's Bite (create the spell Item if absent with correct system fields), target Goblin, cast via `[data-action="cast-spell"]`, resolve dialogs, verify the damage card shows the band text and the bonus matches the printed table for the rolled total; remove any created effects via `removeSw25Effect`.
  2. **Insanity**: cast at Lola; read the branch card; verify the created effects match the ROLLED branch by reading `flags["sw25-taka"].sw25TableBranch` from the created effects (roll is live — assert mechanism, not a specific branch): changes/conditions/restrictions counts per the approved mapping, durations 3 rounds/18 rounds; verify the inspector shows the branch text; recast once to verify stacking replacement; remove via `removeSw25Effect`.
  3. **†Banish + ‡Fear**: cast each at Goblin (resistance dialog handling per AGENTS.md); same mechanism assertions (area → one roll per failing target); remove.
  4. **Double Stomp**: two targets, per-target cards; remove.
  5. **Cleanup**: baseline restored (Lola 0 test effects, Goblin only `P5 Prone`), synthetic spell items removed if created.
- [ ] **Step 3: report** — `D:\Foundry Assets\reports\sw25-taka\2026-12-25-phase10-live.md` (scenario table, PASS/FAIL, findings), never inside the module.
- [ ] **Step 4: stop Foundry** unless the user asks to keep it.

### Task 10: Master plan update + docs commit

- [ ] **Step 1:** mark the Phase 10 row `[x]` in `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md` with a one-line shipped summary (2026-12-25) and add the revision-log entry (mirroring the Phase 9 entry style).
- [ ] **Step 2: commit**

```powershell
git -C "D:\Foundry Assets\modules\sw25-taka" add docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md
git -C "D:\Foundry Assets\modules\sw25-taka" commit -m "docs: Phase 10 delivered in the catalogue plan"
```

Integration (merge, release, deploy) stays behind explicit user authorization, as in every phase.
