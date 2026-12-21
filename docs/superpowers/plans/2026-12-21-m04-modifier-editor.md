# Phase 12 catch-up — GM numeric-modifier editor (M04) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Generic Effect creator can author `system.changes` numeric modifiers (M04 shape) through the supported write path, with a dynamic destination+value row editor in the Effects configurator.

**Architecture:** Three layers, each validated independently: (1) the configured-effect descriptor accepts and round-trips a `changes` array (the drag/drop path re-normalizes through `buildSw25ConfiguredEffect`, so the field must be first-class there, not bolted on); (2) `configuredEffectApplication` transports `changes` into the `applySw25Effect` payload; (3) the Generic configurator maps validated `modifierRows` → `changes`, and the EffectsApp form edits rows as uncontrolled DOM read at submit (add/remove via event delegation, no app re-render).

**Tech Stack:** Foundry VTT v14 (HandlebarsApplicationV2, `templates/apps/effects.hbs`), ES modules, Node headless tests, PowerShell.

**Spec:** `docs/superpowers/specs/2026-12-21-m04-modifier-editor-design.md`

## Global Constraints

- Destination authority is ONLY `module/effects/targets.mjs` (`EFFECT_TARGETS`, `resolveSw25EffectTargetKey`): offer the ARITHMETIC entries grouped by catalog group + `skill.all` + the `skill.<definitionKey>` family (from `module/rules/skill-definitions.mjs`); NEVER offer `special.*`/`condition.*` (reserved: diagnosed, never applied).
- EffectService remains the sole writer; the descriptor rejects early, the service re-validates at the write path (established trigger precedent).
- No coercive fixing: form values convert ONLY strict integer text (`/^[+-]?\d+$/`); everything else passes through for validation to reject (the configurator's standing no-coercion rule).
- No changes to Damage Vulnerability, the trigger editor's semantics, or the M04 binding-driven riders (spell-riders stays binding-first).
- TDD per task (RED watched first); headless suites stay Foundry-free; `npm run check` green at the end; PowerShell-only shell, absolute paths (`git -C "D:\Foundry Assets\modules\sw25-taka" …`); no commits/pushes/deploys without authorization.

## Review Focus

- **Round-trip integrity:** a changes-bearing generic effect rendered as a draggable entry must survive `readSw25ConfiguredEffectDragData` → `normalizeSw25ConfiguredEffect` with its changes intact. Test: Task 1.
- **Reserved/unknown destinations never reach `changes`:** the UI select must not offer them AND the builder must reject a forged row (defense in depth, the UI is not trusted). Test: Task 1.
- **Empty-shape preservation:** a generic effect WITHOUT modifier rows builds exactly today's payload (no `changes` key) — no schema drift for existing effects. Test: Task 1.
- **Service write-path authority:** the applied effect's `system.changes` passes EffectService's own validation (key/type/value); a malformed row that slipped past the descriptor is rejected at the write, never persisted. Test: Task 2 (via the service-level mock pattern of effects-relay.test.mjs if needed) or covered by the existing service suite + Task 1's early rejection.
- **Inspector display:** an authored effect's rows render as signed target labels in the effects tab summary (v0.23.2 machinery — verify with one assertion, not new code). Test: Task 2.

---

### Task 1: Descriptor + builder — `changes` as a first-class configured field

**Files:**
- Modify: `module/effects/configured-effect.mjs` (`buildSw25ConfiguredEffect` accepts + validates `changes`; `configuredEffectApplication` transports them)
- Modify: `module/effects/effect-configurator.mjs` (`genericModifierRowsInput(values)` adapter in the exact style of `genericTriggerInput`; `buildSw25GenericEffectConfiguration` maps rows → `changes`; new export `sw25GenericModifierTargetOptions()` producing the grouped select options)
- Test: `scripts/effects-configurator.test.mjs`

**Interfaces:**
- Consumes: `EFFECT_TARGETS`, `resolveSw25EffectTargetKey` (targets.mjs); skill definitions (skill-definitions.mjs) for the `skill.*` options.
- Produces:
  - `buildSw25ConfiguredEffect({ …, changes })` — `changes`: optional array; each entry `{ key, type: "add", value }` with `key` resolving to a KNOWN ARITHMETIC target (`resolveSw25EffectTargetKey(key).ok && nature === "arithmetic"`), `type` exactly `"add"`, `value` an integer. Invalid → `{ ok: false, code: "invalid-changes", error }` naming the offending row. Absent/empty → no `changes` on the descriptor (today's shape byte-for-byte).
  - `configuredEffectApplication(configured)` — adds `changes: configured.changes ?? []`… exact value: `...(Array.isArray(configured.changes) && configured.changes.length ? { changes: configured.changes } : {})` so empty stays absent.
  - `sw25GenericModifierTargetOptions()` → `Array<{ group: string, options: Array<{ id, label }> }>` (grouped, label = catalog label; skills group contains `skill.all` + one entry per skill definition key, label = the definition's label).
  - `buildSw25GenericEffectConfiguration` accepts `modifierRows: Array<{ key, value }>` (raw form values: strings convert only via strict integer text), validating through the descriptor; returns the same `{ ok, configured }` contract with `configured.changes` set.

- [ ] **Step 1: Write failing tests** in `scripts/effects-configurator.test.mjs` (mirror its existing groups):
  - round-trip: a generic configuration with `modifierRows` → `configured.changes` deep-equals `[{ key: "combat.defense", type: "add", value: 2 }, { key: "skill.all", type: "add", value: 1 }]`; render → `readSw25ConfiguredEffectDragData` → `normalizeSw25ConfiguredEffect` keeps the same changes;
  - reserved/unknown rejection: row key `special.damageMatrix` → `{ ok: false, code: "invalid-changes" }`; row key `condition.petrified` → rejected; row key `combat.nonexistent` → rejected; row value `"2.5"` (non-integer text) → rejected; row `type` not `"add"` → rejected;
  - empty preservation: the current no-rows fixture output has NO `changes` key anywhere in the built payload (assert `!("changes" in application)` for the existing generic fixture);
  - `sw25GenericModifierTargetOptions()`: contains the grouped arithmetic entries (`combat.defense` labeled "Defense"), `skill.all`, at least one `skill.<definitionKey>`; contains NO `special.*` and NO `condition.*` ids.
- [ ] **Step 2: Run** `node scripts/effects-configurator.test.mjs` → FAIL (expected assertions).
- [ ] **Step 3: Implement** per Interfaces (descriptor validation in `buildSw25ConfiguredEffect` alongside the trigger/rules validation; transport in `configuredEffectApplication`; the rows adapter + options in `effect-configurator.mjs`).
- [ ] **Step 4: Run** `node scripts/effects-configurator.test.mjs` → PASS; also `node scripts/effects-generic.test.mjs` and `node scripts/ui-integration.test.mjs` → PASS (no regression).

### Task 2: EffectsApp UI — the Numeric modifiers section

**Files:**
- Modify: `module/ui/effects.mjs` (Generic form: state defaults + `_onRender` delegation for add/remove + submit reading the rows)
- Modify: `templates/apps/effects.hbs` (the Generic tab section: rows container + add button)
- Test: `scripts/ui-integration.test.mjs` (or the suite that renders EffectsApp — follow its existing harness), `scripts/production-dialog-registration.test.mjs` (only if it pins the form structure)

**Interfaces:**
- Consumes: Task 1's `sw25GenericModifierTargetOptions()` + `buildSw25GenericEffectConfiguration({ …, modifierRows })`.
- Produces (DOM contract, uncontrolled rows):
  - container `data-sw25-modifier-rows` inside the Generic tab; one row `data-sw25-modifier-row` = `<select name="modifierTarget">` (grouped options) + `<input name="modifierValue" placeholder="+2 / -1">` + remove button `data-action="remove-modifier-row"`;
  - add button `data-action="add-modifier-row"` (appends a row via DOM, max 8 rows);
  - submit collects `modifierRows` from the DOM (blank target AND blank value rows are skipped; a row with target but invalid value submits the raw text so the builder rejects it loudly).
- [ ] **Step 1: Write failing tests** (in the suite that already renders/registers EffectsApp): render → the rows container exists with NO rows and the options grouped per Task 1 (no `special.*`); add action appends a row; remove deletes it; filling one row + submit produces a `buildSw25GenericEffectConfiguration` input carrying `modifierRows` and the applied payload's `system.changes` equal to the authored row (via the suite's established apply/registration mock); an invalid-value row surfaces the builder rejection through the app's existing error surface.
- [ ] **Step 2: Run** that suite → FAIL.
- [ ] **Step 3: Implement** the template + app wiring (presentation only; all validation already lives in Task 1's builder).
- [ ] **Step 4: Run** the suite + `node scripts/production-dialog-registration.test.mjs` + `node scripts/effects-configurator.test.mjs` → PASS.
- [ ] **Step 5: Inspector display assertion** — in the effects-visibility/effects-display suite (whichever holds the v0.23.2 summary tests), add one case: an effect with `system.changes` authored via the builder renders its signed labels (`Defense +2`) — reusing the existing renderer, new code only if the case exposes a gap.

### Task 3: Full check + docs

**Files:**
- Modify: `package.json` (only if a NEW suite file was created — prefer extending existing suites; no change otherwise)
- Modify: `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md` (Phase 12 row: catch-up delivered 2026-12-21; revision-log entry)

- [ ] **Step 1:** `npm run check` → EXIT 0.
- [ ] **Step 2:** Apply the doc edits.
- [ ] **Step 3:** Commit on the feature branch.

---

## Plan revision log

- 2026-12-21 — Initial plan from the approved spec (descriptor-first changes support, grouped arithmetic destination select, uncontrolled DOM rows, no reserved authoring).
