# Spell roll-penalty riders beyond Freeze — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every spell in the project's audited spell corpus whose persistent part penalizes rolls carries those penalties as real `changes` on the same `sw25Effect` the cast creates - visible in chat cards via the existing effect-attribution row (`Effects: -2 (Dark Mist)`).

> **Correction note (2026-12-19):** historical implemented plan. The spell corpus/compendium named in the original audit was the extraction source for that audit, not a runtime or test requirement; any compatible local spell compendium discovered at runtime (or a local embedded spell fixture) serves as the content source, and `sw25-taka` ships no packs.

**Architecture:** Extend the T5.7 rider registry (`SPELL_EFFECT_CHANGES` in `module/rules/spell-cast.mjs`) with 32 source-cited entries (plain `changes` or `{ choices }`), generate the "all action checks" union from `SKILL_DEFINITIONS` (CR I p. 114), extend the persistent-effect route to timed non-Instant/X spells **gated on the registry**, and resolve cast-time choices once per cast through the established `DEFAULT_DIALOGS` + injectable `dialogs` pattern (`DialogV2.wait` radio form by default).

**Tech Stack:** Vanilla ES modules (`module/**/*.mjs`), Node 24 test scripts (`node:assert/strict`, custom `globalThis.foundry` mock per existing test files), no dependencies, Foundry VTT v14 APIs only (`foundry.applications.api.DialogV2.wait` per `foundry-api-docs/official-v14`).

**Spec:** `modules/sw25-taka/docs/superpowers/specs/2026-11-27-spell-roll-penalty-riders-design.md` (approved by the user 2026-11-27; scope answers: 8 pure riders + Shock Bomb, action-check union, Petrovenom via cast-time choice, Berserk with bonuses, non-Instant/X route extended registry-gated).

## Global Constraints

- TDD: every task writes the failing test first, runs it red, implements, runs it green (`node scripts/<file>.test.mjs`; the real check is `$LASTEXITCODE` = 0).
- At the end: every `modules/sw25-taka/scripts/*.test.mjs` EXIT=0 and `npm run check` EXIT=0 (run in `modules/sw25-taka`).
- NO commits, pushes, deploys or releases without explicit authorization. Do not touch `module/importer/sw25-importer.mjs` or `scripts/class-feature-import.test.mjs` (parallel session).
- PowerShell-only shell commands (no Unix utilities). Scratch files only under `temp/`, `reports/`, `C:\Users\bayus\AppData\Local\Temp\opencode`, or project subfolders — never loose in `D:\Foundry Assets\`.
- Do not modify compendium data, `scripts/check.mjs`, or `system.json`/`module.json` compatibility fields.
- Rules must be cited to the original PDFs (document + printed page) in code comments; see the spec's entry table.
- Do not assert tests were run unless they were.

## Review Focus

1. **A timed non-Instant/X spell without a registry entry must still create nothing** (no mass markers for every timed buff) → Task 2 test "unregistered non-IX → no apply emission".
2. **A resisted target must never receive the rider** → Task 2/3 tests (resisted-only cast → zero emissions).
3. **A cancelled/missing choice must not silently apply a wrong alternative** (Petrovenom Dex-vs-Agi) → Task 3 tests: cancel → warn + zero emissions; no DialogV2 → warn + zero emissions.
4. **`actionCheckChanges` must exclude `resistance.*` and `skill.all`** (CR I p. 114: Action Checks exclude Death/Fortitude/Willpower) → Task 1 test.
5. **Every registered change key must resolve `known-target`** — an unknown key is rejected at apply time and the rider would be silently lost → Task 1 full-table resolution test; Task 5 live check that the emitted effect actually carries its `changes`.

---

### Task 1: Rider registry — entries table, `actionCheckChanges`, choices API

**Files:**
- Modify: `modules/sw25-taka/module/rules/spell-cast.mjs` (registry section ~L1219-1269): add `import { SKILL_DEFINITIONS } from "./skill-definitions.mjs"`; add `actionCheckChanges(value)`; replace the `SPELL_EFFECT_CHANGES` literal with the full 32-entry table from the spec (canonical keys, citation comments); extend `registerSw25SpellEffectChanges` to accept an array OR `{ choices: [...] }`; add and export `spellEffectChoicesFor(spellName)`; export `spellEffectChangesFor` (currently private) so tests can read the registry.
- Create: `modules/sw25-taka/scripts/spell-effect-changes-registry.test.mjs`.

**Interfaces:**
- Consumes: `SKILL_DEFINITIONS` from `module/rules/skill-definitions.mjs` (no imports → no cycle); `resolveSw25EffectTargetKey` from `module/effects/targets.mjs` (test only).
- Produces: `actionCheckChanges(value) -> Array<{key, type:"add", value}>` = `["combat.accuracy","combat.evasion","combat.initiative","combat.magicPower"]` + `skill.${def.key}` for every `SKILL_DEFINITIONS` entry. `spellEffectChangesFor(spellName) -> Array` (exported, fresh copy, `[]` for choices entries/unknown). `spellEffectChoicesFor(spellName) -> Array<Array<change>>|null` (exported, fresh copies). `registerSw25SpellEffectChanges(name, changesOrChoices) -> unregister()`.

- [ ] **Step 1: Write the failing test** `scripts/spell-effect-changes-registry.test.mjs` (mock preamble copied from `scripts/spell-cast.test.mjs`: `globalThis.foundry = { utils: { escapeHTML: v => String(v ?? "") }, ... }` before importing the module; modules only touch `foundry` at call time). Assertions:
  - `spellEffectChangesFor("⏩Freeze")` deep-equals `[{ key: "skill.all", type: "add", value: -4 }]` (marker stripped).
  - Full expected table (all 32 canonical names from the spec) asserted via the exported readers — plain entries deep-equal their `changes`; `petrovenom`/`paralyze` via `spellEffectChoicesFor`; `spellEffectChoicesFor("freeze") === null`; `spellEffectChangesFor("petrovenom")` deep-equals `[]`.
  - Every change key of every entry (including inside choices and inside `actionCheckChanges` output) satisfies `resolveSw25EffectTargetKey(key).ok === true && code === "known-target"`.
  - `actionCheckChanges(-4)`: length `4 + SKILL_DEFINITIONS.length`; contains the 4 combat keys and every `skill.${def.key}`; contains NO `skill.all` and NO key starting with `resistance.`; all entries `{ type: "add", value: -4 }`.
  - Validation: `registerSw25SpellEffectChanges("", [])`, `("x", "nope")`, `("x", { choices: "nope" })`, `("x", { choices: [[]] })`, `("x", [{ key: "", value: 1 }])` all throw `TypeError`; `("Probe", { choices: [[{ key: "combat.evasion", value: -2 }]] })` works and unregister restores the previous value.
  - Returned arrays are fresh copies (mutating them does not change the registry).
- [ ] **Step 2: Run red** — `node scripts/spell-effect-changes-registry.test.mjs` in `modules/sw25-taka`; expect failure (`spellEffectChoicesFor is not a function` / `actionCheckChanges is not a function`).
- [ ] **Step 3: Implement** in `spell-cast.mjs` registry section (exact entries/citations from the spec table).
- [ ] **Step 4: Run green** — new file EXIT=0, plus `node scripts/spell-cast.test.mjs` EXIT=0 (register API is exercised there at ~L1641).
- [ ] **Step 5: `npm run check`** EXIT=0. Update the progress ledger (Task 4 file).

### Task 2: Route extension — persistent component for timed non-Instant/X spells (registry-gated)

**Files:**
- Modify: `modules/sw25-taka/module/rules/spell-effects.mjs` — add exported `getPersistentSpellData(spell)`: same mapping body as the current `getInstantXSpellData` but gated on `getSpellDurationData(spell).persistent === null → null` (immediate irrelevant); make `getInstantXSpellData` delegate (`if (data.immediate !== true) return null; return getPersistentSpellData(spell);`) so its behavior/exports are unchanged.
- Modify: `modules/sw25-taka/module/rules/spell-cast.mjs` — import `getSpellDurationData` from `./spell-data.mjs` and `getPersistentSpellData` from `./spell-effects.mjs`; add exported `hasCastPersistentComponent(spell)` = `isInstantXSpell(spell) || (getSpellDurationData(spell).persistent !== null && (spellEffectChangesFor(spell?.name).length > 0 || spellEffectChoicesFor(spell?.name) !== null))`; `createCastEffects`: gate `if (!hasCastPersistentComponent(spell)) return;` and keep the return contract (`return isInstantXSpell(spell) ? immediateComponents : undefined;`); `applyInstantXPersistentEffect`: gate on `hasCastPersistentComponent`, scale data via `getPersistentSpellData(spell)`, and accept `context.changes` (array) which overrides `spellEffectChangesFor(...)` (copy each entry).
- Create: `modules/sw25-taka/scripts/spell-cast-timed-riders.test.mjs` — mock preamble + actor/spell helpers copied from `scripts/spell-cast.test.mjs` (MockRoll/rollQueue, `game` mock with items/actors/combat anchor, `fromUuid`, effect-relay emission capture, DialogV2 mock with `dialogV2Calls`/`dialogV2Answers`).

**Interfaces:**
- Consumes: Task 1 exports (`spellEffectChangesFor`, `spellEffectChoicesFor`, `registerSw25SpellEffectChanges`).
- Produces: `getPersistentSpellData(spell)` (spell-effects.mjs), `hasCastPersistentComponent(spell)` (spell-cast.mjs), `createCastEffects({ spell, caster, targetResults, successValue, successValueSource, dialogs })` (dialogs added in Task 3; Task 2 adds the param as `{}` default), `applyInstantXPersistentEffect(actor, context)` with optional `context.changes`.

- [ ] **Step 1: Write the failing test** — cases:
  - `getPersistentSpellData`: `"Instant/10 seconds (1 round)"` → `{durationScale:"rounds", initialDuration:1, remainingDuration:1, outOfCombat:{...seconds...}}`; `"10 seconds (1 round)"` → rounds 1 (non-IX, no immediate); `"3 minutes (18 rounds)"` → rounds 18 with `outOfCombat` minutes fallback (sourceUnit minutes); `"1 Hour"` → `{durationScale:"hours", initialDuration:null, ...}`; `"Permanent"` → permanent; `"Various"` → other; `"Instant"` → null.
  - `hasCastPersistentComponent`: Instant/X spell → true; non-IX timed spell registered via probe (`registerSw25SpellEffectChanges("Timed Probe", [{key:"combat.evasion",type:"add",value:-2}])` with duration `"10 seconds (1 round)"`) → true; non-IX timed spell unregistered → false; bare `"Instant"` → false.
  - `createCastEffects` with the registered probe spell (duration `"10 seconds (1 round)"`), one non-resisted target, combat anchor present → exactly one apply emission whose `changes` deep-equal `[{key:"combat.evasion",type:"add",value:-2}]` (a fresh copy), `durationScale:"rounds"`, `initialDuration:1`, shared `castId` across two targets (two emissions, same castId), `family` from the spell name.
  - Unregistered non-IX timed spell → returns `undefined`, zero emissions.
  - Non-IX `"3 minutes (18 rounds)"` cast WITHOUT combat anchor → apply emitted with `durationScale:"minutes"`, `initialDuration:3` (out-of-combat fallback, same as Instant/X).
  - Non-IX `"1 Hour"` without anchor → emitted with `durationScale:"hours"` (no anchor needed).
  - Resisted target only → zero emissions; `createCastEffects` returns `undefined` for the non-IX probe (return-contract pin).
  - Instant/X behavior unchanged: existing `scripts/spell-cast.test.mjs` and `scripts/effects-instant-x*.test.mjs` stay green (run in Step 4).
- [ ] **Step 2: Run red** — expect `getPersistentSpellData is not a function` / `hasCastPersistentComponent is not a function`.
- [ ] **Step 3: Implement** per Files/Interfaces above.
- [ ] **Step 4: Run green** — new file EXIT=0; `node scripts/spell-cast.test.mjs`, `node scripts/effects-instant-x.test.mjs`, `node scripts/effects-instant-x-application.test.mjs` EXIT=0.
- [ ] **Step 5: `npm run check`** EXIT=0; update progress ledger.

### Task 3: Cast-time choice for `choices` entries (Petrovenom, Paralyze)

**Files:**
- Modify: `modules/sw25-taka/module/rules/spell-cast.mjs` — import `resolveSw25EffectTargetKey` from `../effects/targets.mjs` (no cycle: targets imports only skill-definitions); add `defaultSelectEffectChoice({ spell, alternatives })` mirroring `defaultSelectSingleTarget` (L482-505): `DialogV2.wait` modal radio form, one radio per alternative labeled `"<target label> <signed value>"` joined with ", " (label via `resolveSw25EffectTargetKey(c.key)?.target?.label ?? c.key`, value via the already-imported `signedValue`), `name="choice"`, buttons `choose` (callback reads `button.form.elements.choice.value`) / `cancel`; dismissed/invalid → `null`; no `DialogV2.wait` → `ui.notifications.warn(...)` + `null`. Add `selectEffectChoice: defaultSelectEffectChoice` to `DEFAULT_DIALOGS`. `createCastEffects({ ..., dialogs = {} })`: compute `eligible = targetResults.filter(r => r.target && !r.resisted)`; if `spellEffectChoicesFor(spell?.name)` is non-null AND `eligible.length > 0`, resolve ONCE via `dialogs.selectEffectChoice || DEFAULT_DIALOGS.selectEffectChoice`; `null` → `console.warn` + skip the persistent loop; otherwise pass `changes: chosen` in every `applyInstantXPersistentEffect` call. Both call sites pass `dialogs`: L1794 (`createCastEffects({ spell, caster: actor, targetResults, successValue, successValueSource: ..., dialogs })`) and L1891 (add `dialogs`).
- Tests: extend `scripts/spell-cast-timed-riders.test.mjs`.

**Interfaces:**
- Consumes: Task 1 `spellEffectChoicesFor`; Task 2 `context.changes`; existing `DEFAULT_DIALOGS`/`dialogs` pattern (L468-471, L521).
- Produces: `DEFAULT_DIALOGS.selectEffectChoice`; `createCastEffects` and both cast flows accept and forward `dialogs`.

- [ ] **Step 1: Write the failing test** — cases (probe spell named `"Petrovenom Probe"` registered with `{ choices: [[{key:"ability.dexterity",type:"add",value:-6}], [{key:"ability.agility",type:"add",value:-6}]] }`, duration `"Instant/3 minutes (18 rounds)"`):
  - injected `dialogs.selectEffectChoice` returning `alternatives[1]` → called exactly once for a 3-target cast; every non-resisted target's emission carries `changes` deep-equal `[{key:"ability.agility",type:"add",value:-6}]`; resisted target gets nothing.
  - injected returning `null` → zero emissions + a console/ui warning recorded.
  - no injection → `dialogV2Calls.length` +1; `content` includes `type="radio"`, `name="choice"`, and both labels (`Dexterity -6`, `Agility -6`); mock answer `"1"` → emissions carry the agility changes; mock answer `null` (dismissed) → zero emissions.
  - no `DialogV2` (`foundry.applications.api.DialogV2 = undefined`) → warn + zero emissions (restore in `finally`).
  - all targets resisted → the choice dialog is NOT opened (`dialogV2Calls` unchanged) and zero emissions.
  - real-name entry: spell named `"Petrovenom"` (Instant/X duration) with injected chooser picking index 0 → `changes` `[ability.dexterity -6]`; and `createCastEffects` returns `[]` (not `undefined`) for Instant/X — return-contract pin.
- [ ] **Step 2: Run red** — `selectEffectChoice` undefined / no dialog emitted.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run green** — extended file EXIT=0; `node scripts/spell-cast.test.mjs` EXIT=0 (the 24c default-radio pattern must keep passing).
- [ ] **Step 5: `npm run check`** EXIT=0; update progress ledger.

### Task 4: Full sweep, static check, docs

- [ ] Run every `modules/sw25-taka/scripts/*.test.mjs` (PowerShell loop; each `$LASTEXITCODE` must be 0; count them) and `npm run check` in `modules/sw25-taka` → EXIT=0.
- [ ] Create `temp/sw25-sdd/2026-11-28-spell-roll-penalty-riders/progress.md` ledger and mark Tasks 1-4 done with evidence (test counts, check exit).
- [ ] Create report skeleton `reports/sw25-taka/spell-roll-penalty-riders-report.md` (fill in Task 5): spec/plan links, changed files, entry table reference, test evidence, live-validation section.

### Task 5: Live CDP validation in world `kkk` + report

- [ ] Deploy dance: SHA-256 manifest of `D:\Foundry Assets\FoundryPortable\Data\systems\sw25-taka` → move aside to `sw25-taka.bak-riders` → copy `modules/sw25-taka` (exclude `.git`) → launch `D:\Foundry Assets\FoundryPortable\App\Foundry Virtual Tabletop.exe` with `-WorkingDirectory` = App folder, args `--remote-debugging-port=9222 --world=kkk` → wait for 200 on `http://127.0.0.1:30000/game` → `node temp/sw25-cdp/cdp-run.mjs login.js` → `state.js` (GM, ready).
- [ ] CDP scripts under `temp/sw25-cdp/` (`riders-*.js`):
  - a) Add a `Dark Mist` spell item to Lola (clone from a compatible local spell compendium discovered at runtime, or create from a local embedded spell fixture - never require a fixed content package), cast as Major vs the goblin token with passive resistance → assert a `sw25Effect` on the goblin with `changes [{key:"combat.evasion",type:"add",value:-2}]`, family `dark mist`; assert `effectModifierParts(goblin, ["skill.all","combat.evasion"])` shows the locked `-2` with source name; if feasible, run an attack flow and read the card's `Effects: -2 (Dark Mist)` row.
  - b) Choice: add a `Petrovenom` item, cast, handle the default DialogV2 (`dialog.application.dialog`: click radio index 1, click the Cast/choose button) → assert the effect carries `[ability.agility -6]`.
  - c) Timed non-IX: add an `Entrapment` item (`3 minutes (18 rounds)`), cast out of combat → assert effect with `durationScale "minutes"`, `changes [{combat.evasion -2}]`.
  - d) Cleanup: `removeSw25Effect` on every test effect, `ChatMessage.deleteDocuments` for created messages, delete the added spell items; verify no `sw25Effect` remains.
- [ ] Stop Foundry; restore the deploy dir from the backup; verify every manifest row (hash match, count). Report `bad=0`.
- [ ] Fill in `reports/sw25-taka/spell-roll-penalty-riders-report.md` with evidence; mark Task 5 done in the progress ledger. No commits.
