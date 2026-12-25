# Phase 9 — Perception, mind, form Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Standing directive (2026-12-20, permanent):** inline execution only — no subagents. TDD: every test watched RED before GREEN. No commits beyond the plan's own, no push/release/deploy without explicit authorization.

**Goal:** Land Phase 9 of the spell-mechanics catalogue: concealment as rules-defined states with token/sheet application affordances (M16), per-binding chat reveal for detect/identify spells (M18), mind spells that cast and verify success through the existing flow with marker effects and NO answer automation (M19), and M17 limited to numeric deltas that map to implemented M04 destinations.

**Architecture:** Per-spell review first (Phase 0 ledger discipline), then a concealment engine built on the established effect stack (`system.concealment` additive field → repair → EffectService apply/relay transport → describe/summary → cast flow → configurator), canonical states applied through a new GM-authoritative service operation surfaced in token affordances, and the three remaining families as information mechanics with marker effects only where their texts define persistent ones. Exemplar spells per family, like Phase 8.

**Tech Stack:** Foundry VTT v14 (ApplicationV1 sheets + ApplicationV2 dialogs), vanilla ES modules, Node test scripts, Handlebars.

**Spec:** `docs/superpowers/specs/2026-12-22-phase9-perception-mind-form-design.md`

## Global Constraints

- Concealment blocked-perception vocabulary is EXACTLY `fiveSenses | magical | mechanical` — never a fourth type; "sight" maps to `fiveSenses` (user ruling).
- No invented checks: a check exists only where the spell's/action's own text states one (user directive).
- Concealment never gates targeting; no opposed-check automation.
- Schema changes are additive; `schemaVersion` stays 1 (pattern: `condition`, `timeExtensionImmune`).
- Every sw25Effect write goes through EffectService (DEC-36); relay whitelist must transport new fields — with a direct relay transport test (Phase 3b lesson).
- Bindings drive behavior only at `rule-validated`; `auto`/`reviewed` stay inert (spell-riders predicate).
- Generator regeneration is idempotent; review state survives it (M10 pattern).
- Configurator grows in-phase (Phase 12 rule): the Concealment section (catalog select) lands with M16.
- The inspector is game-info-only (2026-12-21 redesign); concealment renders in the summary, never as an internal dump.
- PowerShell-only environment; CDP helpers in `temp/sw25-cdp/`; live validation in world `kkk`; Foundry stopped after.
- Master plan updates (Phase 9 row + revision log) land with the final task.

## Review Focus

- **Forged/unknown `blocks` values** (e.g. `"sight"`, `"x-ray"`) must be rejected by the service and flagged by repair — never silently accepted or coerced. → Task 3 repair test + Task 4 service rejection test.
- **Relay transport drop** (Phase 3b bug class: whitelist omission silently strips fields on real casts). → Task 4 direct relay transport test asserting `system.concealment` survives the GM handler.
- **Excluded/resisted targets must not receive the concealment effect** (Phase 3 `!result.excluded` filter class). → Task 5 cast-flow contrast test.
- **HUD/context-menu removal of a service-owned state** must route through the service (DEC-36), never a raw delete. → Task 6 source-scan + live validation.
- **Mind spells must not automate the table, and instantaneous ones leave no
  trace**: a successful Mindread cast creates NO effect document (the exchange
  is the GM's, at the table) while Mind Link's active state is visible as a
  marker for its reviewed duration — no answer dialog, no chat Q&A anywhere.
  → Task 10 contract tests.

---

### Task 1: M16–M19 ledger review + canonical concealment state catalog

**Files:**
- Modify: `reports/sw25-taka/2026-11-28-spell-mechanics-review-ledger.json` (100 rows)
- Modify: `external-scripts/generate-spell-mechanics-catalog.mjs` (only if overlay needs a new param key)
- Modify: `module/data/spell-mechanics-bindings.json`, `module/data/spell-mechanics-catalog.json` (regenerated)
- Test: `scripts/spell-mechanics-catalog.test.mjs`

**Interfaces:**
- Consumes: existing generator overlay (reviewState/params per `spellKey::mechanicIndex::mechanicId`).
- Produces: reviewed M16–M19 bindings with structured params; the canonical concealment state catalog as review data — each state `{ stateId, label, blocks: string[], sourceUrl, pageCitation }` on its source binding's params (`concealment: { blocks, stateId }`, `requiredCheck` where a text demands one); counts printed by the test. M17 numbers promoted as structured `changes` where the text gives them.

- [ ] **Step 1: Write the failing invariants** — extend the catalog test: (a) every M16 binding carries `params.concealment.blocks` ⊆ the three types with at least one entry; (b) every M16 binding that defines a state carries `stateId` + a page citation; (c) every M16–M19 binding is either promoted (`reviewed`/`rule-validated` with citation) or carries an explicit correction note stating what the spell's text actually says — no silent `auto` remains; (d) M17 bindings with textual numbers carry structured `changes` (same shape as M04 rows).
- [ ] **Step 2: Run** `node scripts/spell-mechanics-catalog.test.mjs` — expect FAIL (current M16 params are empty, many bindings `auto`).
- [ ] **Step 3: Review the 100 bindings** per family (M16 8, M18 38, M19 14, M17 40). Quality gate: each association is contrasted against the spell's FULL printed text and its actual effect — never keyword matching. For every binding: read the complete spell entry, confirm the mechanic is what the spell really does, and record the verdict with a page citation (printed page = PDF page). An association the source does not back is corrected in the ledger (demoted with a note stating what the text actually says) and is NEVER mechanized. Promote `reviewState` and record structured params strictly from the texts: M16 `concealment: { blocks, stateId }` + `requiredCheck` where a text demands one; M18 the reveal subject/scope per spell; M19 `requiredCheck` where stated; M17 structured `changes` only for numbers the text gives. Derive the canonical state catalog: one entry per distinct rules-defined concealment state (expect subset candidates: *Conceal Self* CR I p. 224, *Prism Effect*, *Sneak*, *Invisibility*, *Masking*, *Hidden Stranger*, *Chaff Grenade*, *See-Through* — final set is what the texts support, nothing invented).
- [ ] **Step 4: Regenerate** the catalog/bindings via the generator; confirm idempotence (second run, zero diff).
- [ ] **Step 5: Run the catalog test** — expect PASS; record printed counts (`auto/reviewed/rule-validated` and the new M16–M19 breakdown) in the ledger notes.
- [ ] **Step 6: Commit** — `data: review M16-M19 bindings, concealment state catalog (Phase 9 task 1)`.

### Task 2: Concealment vocabulary + states module + describe integration

**Files:**
- Create: `module/effects/concealment.mjs`
- Modify: `module/effects/effects-tab.mjs` (mechanics summary + describe)
- Test: `scripts/effects-concealment.test.mjs` (new; register in `package.json` check chain)

**Interfaces:**
- Produces: `SW25_CONCEALMENT_TYPES` (frozen `["fiveSenses","magical","mechanical"]`), `SW25_CONCEALMENT_TYPE_LABELS` (Five Senses / Magical / Mechanical), `SW25_CONCEALMENT_STATES` (frozen array of `{ id, label, blocks, sourceUrl }` from Task 1's catalog), `normalizeSw25ConcealmentValue(raw)` → `{ blocks: string[] } | null` (order-stable, deduped, closed-vocabulary; null for absent/empty), and `describeSw25Concealment(blocks)` → `"blocks magical and mechanical perception"` style game phrase; `buildSw25EffectInspection` output gains `concealmentLabel` (string|null) and `mechanics.summary` gains the same phrase, so the inspector and Effects tab show it with zero template changes.

- [ ] **Step 1: Write the failing tests** — closed vocabulary (no fourth type; `"sight"` rejected by the normalizer); label mapping; normalizer (dedupe + order stability `["mechanical","fiveSenses"]` → canonical order; empty → null; unknown entry → null-and-flagged shape for repair); states catalog mirrors Task 1 data (ids unique, blocks ⊆ types, sourceUrl present); describe phrases for 1/2/3-type sets; `buildSw25EffectInspection` on a stub with `system.concealment` yields `concealmentLabel` and the summary clause.
- [ ] **Step 2: Run** the new test — expect FAIL (module not found).
- [ ] **Step 3: Implement** `module/effects/concealment.mjs` + the two integration points in `effects-tab.mjs` (read `system.concealment`, normalize, append the phrase to the mechanics summary and expose `concealmentLabel`).
- [ ] **Step 4: Run** — expect PASS; run `node scripts/effects-visibility.test.mjs` and `node scripts/effects-configurator.test.mjs` (summary-text consumers) — expect PASS.
- [ ] **Step 5: Register** the suite in `package.json` check chain and run `npm --prefix . run check` — expect EXIT 0.
- [ ] **Step 6: Commit** — `feat: concealment vocabulary, states catalog and describe integration`.

### Task 3: Schema field + repair normalizer

**Files:**
- Modify: `module/effects/effect-model.mjs` (additive `concealment` schema field group)
- Modify: `module/effects/effect-repair.mjs`
- Test: `scripts/effects-effect-model.test.mjs`, `scripts/effects-repair*.test.mjs` (existing repair suite — reuse its file name)

**Interfaces:**
- Consumes: `normalizeSw25ConcealmentValue` (Task 2).
- Produces: `system.concealment = { blocks: ["fiveSenses", ...] }` (nullable object field, initial null, schema stays v1); repair normalizes `blocks` through the shared normalizer — absent/empty → null (auto-fixed), unknown entry → `SEVERITY_REVIEW` issue `concealment-unknown-type` with the value kept, non-array/malformed → `SEVERITY_REVIEW` `concealment-invalid-shape`, value kept.

- [ ] **Step 1: Write the failing tests** — schema inventory pin gains the field group (existing pattern, `timeExtensionImmune` precedent); repair: absent → unchanged; `blocks: ["magical"]` → unchanged, no issues; `blocks: []` → null auto-fixed; `blocks: ["sight"]` → kept + review issue; `blocks: "magical"` (non-array) → kept + review issue; unknown extra keys inside `concealment` → kept + review issue.
- [ ] **Step 2: Run both suites** — expect FAIL.
- [ ] **Step 3: Implement** the schema field (copy the `timeExtensionImmune` additive pattern) and the repair block (mirror the `condition-multiple-conditions` four-path shape).
- [ ] **Step 4: Run both suites** — expect PASS; `npm --prefix . run check` EXIT 0.
- [ ] **Step 5: Commit** — `feat: system.concealment additive schema + repair normalization`.

### Task 4: EffectService apply transport + relay whitelist

**Files:**
- Modify: `module/effects/effect-service.mjs` (apply payload: accept + store `concealment`)
- Modify: `module/effects/effect-relay.mjs` (`OPERATION_FIELDS` apply whitelist gains `concealment`)
- Test: `scripts/effects-configurator.test.mjs` or the existing service/relay transport suite (use the file that pins `applySw25Effect` payload handling — cite it in the ledger)

**Interfaces:**
- Consumes: `normalizeSw25ConcealmentValue` (Task 2).
- Produces: `applySw25Effect(actor, application)` accepts `application.concealment = { blocks: [...] }` (validated through the normalizer; invalid → `{ ok: false, code: "invalid-concealment" }`, never partial); stores `system.concealment` on the created effect; relay `apply` operation transports the field.

- [ ] **Step 1: Write the failing tests** — service: valid blocks stored verbatim on the created effect; `blocks: ["sight"]` → rejected with `invalid-concealment`, no effect created; absent → effect has `concealment: null`. Relay: a GM-handler-level test that pushes an apply payload with `concealment` through the relay's field filter and asserts the field reaches the service handler (direct transport test, Phase 3b pattern).
- [ ] **Step 2: Run** — expect FAIL (field dropped/rejected).
- [ ] **Step 3: Implement** the payload clause + whitelist entry.
- [ ] **Step 4: Run** — expect PASS; full `npm --prefix . run check` EXIT 0.
- [ ] **Step 5: Commit** — `feat: concealment rides EffectService apply and the relay`.

### Task 5: Cast flow — concealment onto created effects + cast-card requirement line

**Files:**
- Modify: `module/rules/spell-cast.mjs` (`createCastEffects` payload + `postCastCard` info line)
- Test: `scripts/spell-cast-timed-riders.test.mjs` (or the suite pinning `createCastEffects` — cite in ledger)

**Interfaces:**
- Consumes: Task 4 transport; Task 1 reviewed bindings (M16 rows with `concealment` params).
- Produces: a reviewed M16 spell's cast creates its effect carrying `system.concealment` (excluded/resisted targets excluded by the existing filters); `postCastCard` renders one game-info line `Concealment: blocks X and Y perception` when the created effect carries it.

- [ ] **Step 1: Write the failing tests** — a stubbed reviewed M16 spell (the Task 1 exemplar binding, e.g. Sneak's `blocks`) creates the effect with the stored blocks; an excluded target creates none; a resisted target creates none; the card text contains the requirement line; a spell without concealment shows no line.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** the payload clause in `createCastEffects` (ride `application.concealment` from the binding) + the card line in `postCastCard` (reuse the existing info-line pattern).
- [ ] **Step 4: Run** — expect PASS; targeted regressions (spell-cast suites) EXIT 0; full check EXIT 0.
- [ ] **Step 5: Commit** — `feat: concealment spells carry flags and announce requirements on the cast card`.

### Task 6: Canonical-state service operations + token quick-assign affordance

**Files:**
- Modify: `module/effects/concealment.mjs` (state helpers)
- Modify: `module/effects/effect-service.mjs` (new GM-authoritative operation)
- Create: `module/ui/token-states.mjs` (affordance wiring)
- Modify: entry point registration (`sw25.mjs`)
- Test: `scripts/effects-concealment.test.mjs` (extend)

**Interfaces:**
- Consumes: `SW25_CONCEALMENT_STATES` (Task 2), EffectService write-window patterns.
- Produces: `applySw25ConcealmentState(actor, stateId, { durationScale = null, durationValue = null } = {})` → `{ ok, effectId?, code? }` (GM-authoritative; applies ONLY states that exist in `SW25_CONCEALMENT_STATES` — a `stateId` outside the catalog is rejected with `unknown-state`; this surface never creates a new state, the duration of application is its only free choice; family/stateId naming, no SV, chosen duration or permanent; idempotent per actor+state: re-apply updates nothing and reports `already-present`); `removeSw25ConcealmentState(actor, stateId)` → service-backed removal. Affordance: token-level menu/palette entries listing `SW25_CONCEALMENT_STATES` + remove entry, calling the operations (relay-backed when the caller is not the GM).

- [ ] **Step 1: Live API probe** (verification, no test): launch Foundry (standard procedure), CDP script `p9-api-probe.js` into `temp/sw25-cdp/`: enumerate `Object.getOwnPropertyNames(Token.prototype)` + `TokenDocument.prototype` for menu/status hooks and report which of `getContextMenuEntries` / HUD palette override points exist in the running v14 build; record the outcome in the ledger. Mechanism ruling: token context-menu entries if the probe confirms the extension point; else TokenHUD palette via `CONFIG.statusEffects` + interception; record which.
- [ ] **Step 2: Write the failing tests** — service: apply creates the state effect with the catalog's blocks + `stateId` flag; unknown stateId → `{ ok: false, code: "unknown-state" }`; non-GM → `not-gm`; idempotent re-apply → `already-present`, effect count unchanged; remove via the remove operation deletes exactly that effect; source-scan: the affordance module never calls `createEmbeddedDocuments`/`.delete()` on effects directly (DEC-36) and routes through the two operations.
- [ ] **Step 3: Run** — expect FAIL.
- [ ] **Step 4: Implement** the two service operations + the affordance module per the probe's ruling.
- [ ] **Step 5: Run** — expect PASS; full check EXIT 0.
- [ ] **Step 6: Commit** — `feat: canonical concealment states apply/remove service + token quick-assign`.

### Task 7: Skill-roll activation where the rules demand it

**Files:**
- Modify: `module/rules/spell-cast.mjs` (or the cast-eligibility layer the binding params reach — cite the exact function in the ledger)
- Test: the suite from Task 5 (extend)

**Interfaces:**
- Consumes: Task 1 bindings with `requiredCheck: { skill: "concealment-dexterity", ... }` (only where a text states it); existing skill-check machinery (`skill-definitions.mjs` key + the sheet roll pattern, `2d6 + modifier` with automatic success/failure detection).
- Produces: a reviewed spell whose text demands the check resolves it during the cast (roll → success applies the concealment effect; failure applies none, outcome reported in the target summary); spells without `requiredCheck` are untouched.

- [ ] **Step 1: Write the failing tests** — a stubbed binding with `requiredCheck` produces a check step in the cast flow (deterministic stubbed roll); success → effect with concealment; failure → no effect + summary line; a binding without `requiredCheck` never rolls.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** the gated check step reusing the existing check roll helper (cite it in the ledger).
- [ ] **Step 4: Run** — expect PASS; full check EXIT 0.
- [ ] **Step 5: Commit** — `feat: rules-stated Concealment checks gate concealment application`.

### Task 8: Configurator Concealment section (Phase 12 in-phase rule)

**Files:**
- Modify: `templates/apps/effects.hbs`, `module/effects/effect-configurator.mjs`, `module/effects/configured-effect.mjs`, `module/ui/effects.mjs`
- Test: `scripts/effects-configurator.test.mjs` (extend the M04 modifier-rows block pattern)

**Interfaces:**
- Consumes: `SW25_CONCEALMENT_STATES` (Task 2); the `sw25CollectModifierRows` submit-collection pattern (M04).
- Produces: a "Concealment" section in the Generic Effect creator offering exactly the canonical catalog states as a select — no free-form type composition (same closed catalog as the quick-assign flow); collected at submit into `configuredEffectApplication.concealment = { blocks }` with `blocks` resolved from the chosen state's catalog entry; round-trips the drag payload like `changes` (M04); the closed vocabulary is enforced again at collection (defense in depth — the service stays the final gate).

- [ ] **Step 1: Write the failing tests** — source-scan + descriptor: the section renders state options from the catalog and nothing else; the collected payload's `blocks` equal the chosen state's catalog entry; a payload whose blocks diverge from any catalog entry is rejected loudly (no silent drop); the configured payload carries `concealment` into `configuredEffectApplication`; round-trip through the drag payload preserves it.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** the section (mirror the Numeric modifiers structure).
- [ ] **Step 4: Run** — expect PASS; full check EXIT 0.
- [ ] **Step 5: Commit** — `feat: GM configurator authors concealment states (Phase 12 in-phase)`.

### Task 9: M18 — per-binding reveal publication

**Files:**
- Create: `module/rules/spell-reveal.mjs`
- Modify: `module/rules/spell-cast.mjs` (`postCastCard` integration point)
- Test: `scripts/spell-reveal.test.mjs` (new; register in check chain)

**Interfaces:**
- Consumes: Task 1 reviewed M18 bindings — each carries `reveal` params stating WHAT its text says the spell reveals, about WHICH subject, and any mechanical riders (M04 check bonuses where the text gives numbers, e.g. Appraisal +4); `prepareSw25EffectRows` output (existing) for effect listings.
- Produces: `buildSw25RevealLines(targetActor, revealParams)` → `string[]` game-information lines assembled strictly per the reviewed params — an effects-revealing spell lists the target's active persistent effects with their game labels (name, duration label, Success Value where the rules give it); other reveal subjects publish their own subject per the text; zero findings → one explicit "nothing to reveal" line. The cast card of a reviewed M18 spell renders the reveal lines as a clearly labelled game-information section. Resistance/stat-block interactions need no new code — they are the existing cast machinery's outcomes; checks exist only where a text states one, never invented.

- [ ] **Step 1: Write the failing tests** — an effects-revealing binding lists only ACTIVE persistent effects with game labels; zero effects → the explicit line; gmOnly effects hidden exactly as the Effects tab hides them from players; a reviewed exemplar's card contains the labelled reveal section; a spell whose text reveals a different subject (exemplar from the review) publishes that subject; non-M18 spells show nothing.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** builder + card integration.
- [ ] **Step 4: Run** — expect PASS; full check EXIT 0.
- [ ] **Step 5: Commit** — `feat: detect/identify spells publish their text-defined reveal (M18)`.

### Task 10: M19 — cast-through verification + marker effects (no Q&A automation)

**Files:**
- Modify: `module/rules/spell-cast.mjs` (only if a reviewed M19 binding's marker needs a payload clause — cite it in the ledger; expected: the existing persistent-effect path already covers markers)
- Test: the suite from Task 5 (extend; cite the file in the ledger)

**Interfaces:**
- Consumes: Task 1 reviewed M19 bindings — each promotes its persistent marker (family, duration, anchor per its text) through the standard binding params; the existing resistance/SV machinery (`resolveTargetResistance`).
- Produces: reviewed M19 exemplars cast through the EXISTING flow, with the marker split per their texts: a duration spell (Mind Link — verified "1 hour", shared senses + two-way messages) creates exactly one marker effect on success so the active link is visible in the Effects tab/inspector; an instantaneous spell (Mindread — one question immediately after casting) creates NO effect document at all, the cast just completes. Resistance resolves with the current SV machinery in both cases (resisted → no marker). NO question dialog, NO answer transport, NO chat Q&A — the question-and-answer exchange belongs to the GM at the table. If the review finds the existing machinery already covers a binding, it stays code-free (recorded in the ledger).

- [ ] **Step 1: Write the failing tests** — two stubbed reviewed bindings: (1) Mind Link: cast with success → exactly one marker effect (family/duration from the review) presented on the card; resisted target → no marker. (2) Mindread: cast with success → NO effect document created, the cast completes and the card reports the outcome; resisted → same, nothing created. Neither binding renders any interactive step (no dialog, no prompt awaited); non-M19 spells untouched.
- [ ] **Step 2: Run** — record the outcome: FAIL means a payload clause is needed (implement in Step 3); PASS means the existing machinery already covers the binding and the suite stands as a regression pin (record that in the ledger; go to Step 4).
- [ ] **Step 3: Implement** whatever the tests demand (expected: none, or a small payload clause).
- [ ] **Step 4: Run** — expect PASS; full check EXIT 0.
- [ ] **Step 5: Commit** — `feat: mind spells cast through the existing flow with marker effects (M19)`.

### Task 11: M17 — mechanical-delta exemplars via the riders layer

**Files:**
- Modify: `reports/sw25-taka/2026-11-28-spell-mechanics-review-ledger.json` (M17 rows with structured `changes`)
- Modify: `module/data/spell-mechanics-bindings.json` + catalog (regenerate)
- Test: `scripts/spell-riders.test.mjs` (extend with the promoted rows)

**Interfaces:**
- Consumes: Phase 2 riders layer (`sw25SpellRiders` predicate: rule-validated + structured params); Task 1's promoted M17 `changes`.
- Scope (from the review, user directive 2026-12-22): ONLY the reviewed M17 bindings whose texts state numeric modifiers that map to already-implemented M04 `changes` destinations — skill-check modifiers (e.g. Disguise, Perception penalties/bonuses), combat attributes, movement speed. A transformation whose text gives no numbers stays narrative-only in the ledger and is NEVER mechanized; no new `changes` destinations, no transformation engine, no marker beyond what M04 already provides.
- Produces: the in-scope M17 spells flow through the EXISTING numeric-modifier machinery — no new engine; regression pins for the exemplars the review actually validated (expected shape: one skill-check-delta spell and one attribute/movement spell; the final pick is Task 1's outcome, nothing forced).

- [ ] **Step 1: Write the failing tests** — the exemplar bindings resolve through `sw25SpellRiders` with their exact `changes` (same deep-equal oracle pattern as Phase 2); a narrative-only M17 binding stays inert; no M17 binding references a `changes` destination outside the M04 catalog (closed-destination pin).
- [ ] **Step 2: Run** — expect FAIL (rows not promoted).
- [ ] **Step 3: Promote** the reviewed rows (already reviewed in Task 1; this task finalizes params + regenerates).
- [ ] **Step 4: Run** — expect PASS; full check EXIT 0.
- [ ] **Step 5: Commit** — `feat: M17 numeric deltas through the riders layer`.

### Task 12: Full validation + live CDP + docs

**Files:**
- Create: `temp/sw25-cdp/p9v-*.js` scenarios
- Create: `reports/sw25-taka/2026-12-22-phase9-live.md`
- Modify: `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md` (Phase 9 row + revision log entry)

- [ ] **Step 1: Full chain** — `npm --prefix . run check` EXIT 0; all `scripts/*.test.mjs` EXIT 0.
- [ ] **Step 2: Deploy + launch** (standard procedure), GM session.
- [ ] **Step 3: Live scenarios** (`p9v-*.js`, self-contained, probes created via the configurator/`applySw25Effect`, removed via the service): (a) cast an M16 exemplar → effect carries flags + card line + inspector summary; (b) token quick-assign applies/removes a canonical state (probe-verified affordance); (c) skill-roll spell applies on success, not on failure; (d) M18 reveal card on a target with and without effects; (e) Mind Link cast applies its marker on success and nothing on resistance, Mindread creates no effect and shows no dialog; (f) an in-scope M17 exemplar applies its numeric delta; (g) cleanup to baseline; record PASS/FAIL per scenario.
- [ ] **Step 4: Fix anything live found** (RED→GREEN, full check) — the M04/inspector precedent: live findings are fixed with tests, not patched silently.
- [ ] **Step 5: Stop Foundry; write the report** (scenario table, findings, state).
- [ ] **Step 6: Master plan** — Phase 9 row + revision log entry; commit `docs: Phase 9 delivered in the catalogue plan`.

## Self-review notes

- Spec coverage: concealment states (T2-T6), skill activation (T7), configurator (T8), M18 (T9), M19 (T10), M17 (T11), review (T1), validation (T12) — all spec sections have tasks.
- Type consistency: `SW25_CONCEALMENT_STATES` shape used by T2/T6/T8 identically; `concealment: { blocks }` payload shape identical across T3/T4/T5/T8.
- Review Focus pins: forged types → T3/T4; relay drop → T4; excluded targets → T5; DEC-36 affordance → T6; no-Q&A automation → T10.
- Closed-catalog consistency: the same `SW25_CONCEALMENT_STATES` catalog gates quick-assign (T6) and the configurator (T8); neither surface authors new state compositions.
- Review quality gate: T1's per-binding contrast (full text, never keyword matching) is the precondition for every mechanizing task (T5, T7, T9, T10, T11); corrected/demoted associations are never mechanized.
