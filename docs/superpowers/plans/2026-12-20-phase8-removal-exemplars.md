# Phase 8 exemplars (type-removal: Cure Poison + Calm) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable the first two M13 type-removal spells (Cure Poison, Calm) through a third GM-authoritative cancellation mechanism (`removal`) with type-filtered eligibility, per-effect contested checks and an engine-level threshold variant.

**Architecture:** The existing cancellation stack (pure rules in `effect-cancellation.mjs`, GM service `cancelSw25Effect`, relay `cancel` operation) gains a `removal` mechanism whose eligibility is the persisted effect's `effectType` against a per-request type list (Curse excluded; optional SV threshold). A new `module/rules/spell-removal.mjs` reads PROMOTED M13 bindings (rule-validated only), declares the affected effects before the roll (one for Cure Poison, all for Calm) and resolves per-effect contests through the relay. `spell-cast.mjs` dispatches Major casts of binding-enabled spells into this flow.

**Tech Stack:** Foundry VTT v14, ES modules, Node headless test scripts, PowerShell, PyMuPDF (source verification already done; citations frozen in this plan and the spec).

**Spec:** `docs/superpowers/specs/2026-12-20-phase8-removal-exemplars-design.md`

## Global Constraints

- Citations (verified 2026-12-20 against the source PDFs): Cure Poison CR I p. 233 ("Dispels a Poison-type spell or effect… contested check"); Calm CR II p. 178 ("Removes all psychic-type effects… contested checks… for each such effect"); Antidote threshold precedent CR I p. 294 (SV ≤ 15, no roll); contested ties survive CR I p. 99; automatic success (natural double 6, +5 SV) cancels CR I pp. 91/166; Curse only via Remove Curse CR I p. 174; unrecorded SV re-determined by the GM CR I p. 167.
- Only `rule-validated` (or `reviewed`) M13 bindings drive behavior; `auto` stays inert (project discipline).
- TDD per task: failing test first (`node scripts/<file>.test.mjs`, `$LASTEXITCODE` = 0 check), then implement, then green.
- No commits/pushes/deploys without explicit authorization. PowerShell-only shell; scratch files only under `temp/`, `reports/sw25-taka/`, or `C:\Users\bayus\AppData\Local\Temp\opencode`.
- Do not modify compendium data, `scripts/check.mjs`, or manifest compatibility fields.
- Removal spells never heal already-dealt damage (Cure Poison text) — nothing in the flow applies healing.
- Live validation only in world `kkk`; helper scripts in `temp/sw25-cdp/`; stop Foundry when done unless told otherwise.

## Review Focus

- **Curse never removable by type-removal** even if a binding's types include it — expect `not-eligible`. Test: Task 1 (engine) + Task 3 (flow line).
- **Tie survives the contest** (passive side wins, CR I p. 99) — a remover SV equal to the recorded SV must NOT cancel. Test: Task 1 + Task 3.
- **Unrecorded SV + threshold is never assumed ≤ threshold** — ineligible with a GM-determination reason, never silently removed. Test: Task 1.
- **Stale declaration** — an effect removed or demoted between dialog and roll must never be compared or removed; the line reports it. Test: Task 3.
- **`auto` binding drift** — an M13 binding left in `auto` must enable nothing (flow returns no binding; relay item check fails). Test: Task 3 (demoted fixture).
- **Scope-all partial failure** — with Calm, one effect's relay rejection must not stop the remaining contests; every declared effect gets a line. Test: Task 3.

---

### Task 1: `removal` cancellation mechanism (engine + service + relay)

**Files:**
- Create: `module/rules/spell-removal.mjs` (binding reader + caster-holds helper ONLY in this task)
- Modify: `module/effects/effect-cancellation.mjs`, `module/effects/effect-cancellation-service.mjs`, `module/effects/effect-relay.mjs`
- Test: `scripts/effect-cancellation.test.mjs`, `scripts/effect-cancellation-service.test.mjs`, `scripts/effects-relay.test.mjs`

**Interfaces:**
- Consumes: `SW25_SPELL_EFFECT_TYPES` (spell-mechanics-catalog.mjs), `effectRecordedSuccessValue`, `bindingsForSpell` (spell-mechanics-catalog.mjs).
- Produces:
  - `SW25_CANCELLATION_MECHANISMS = ["dispel", "wordbreak", "removal"]` (frozen, order stable).
  - `effectCancellationEligibility(system, mechanism, { instantX = false, removalTypes = null, maxSuccessValue = null } = {})` → for `"removal"`: eligible iff `system.effectType` is a non-empty string whose lowercase form ∈ `removalTypes` (lowercased) AND ≠ `"curse"`; with `maxSuccessValue` (integer ≥ 0) additionally the RECORDED SV (`effectRecordedSuccessValue`) must be a number ≤ threshold — unrecorded or exceeding → ineligible with a reason naming CR I p. 294 / CR I p. 167. Unknown mechanism keeps the existing `Unknown cancellation mechanism` rejection.
  - `sw25SpellRemovalBinding(item)` → `null | { effectTypes: string[], contested: boolean, scope: "one"|"all", threshold: number|null, citation: string }` — resolves via `bindingsForSpell(item.name)` (canonicalized), mechanic `M13`, `reviewState === "rule-validated"` ONLY, structured `params` (`effectTypes` normalized to a lowercase string array ∩ SW25_SPELL_EFFECT_TYPES minus `"curse"`; `contested` boolean; optional `scope` default `"one"`; optional `threshold` integer). Returns null for anything else (auto, missing params, foreign mechanic).
  - `sw25CasterHoldsRemovalSpell(caster, removalTypes)` → boolean: any caster item whose `sw25SpellRemovalBinding` effectTypes cover ALL requested types.
  - `cancelSw25Effect` payload: `removalTypes?: string[]` (required non-empty when `mechanism === "removal"`, every entry ∈ `SW25_SPELL_EFFECT_TYPES` after lowercase normalization, else `invalid-request`), `maxSuccessValue?: number|null` (integer ≥ 0). Eligibility recalculation passes `{ removalTypes, maxSuccessValue }` for the removal mechanism (dispel/wordbreak calls unchanged).
  - Relay cancel whitelist: + `"removalTypes"`, `"maxSuccessValue"`; `authorizeCancellationRequest`: for `"removal"`, the caster-item check becomes `sw25CasterHoldsRemovalSpell(caster, request.removalTypes)`; dispel/wordbreak unchanged.
  - Ack codes unchanged: `cancelled | resisted | missing-success-value | not-eligible | no-effect | invalid-mechanism | missing-mechanism-item | …`.

- [ ] **Step 1: Write failing tests** (append to the three suites; reuse their fixtures):
  - `effect-cancellation.test.mjs`: `SW25_CANCELLATION_MECHANISMS` deep-equals the 3-value array; `effectCancellationEligibility({ effectType: "Poison", isMagical: false }, "removal", { removalTypes: ["poison"] }).eligible === true` (magic flag irrelevant); `effectType: "curse"` → ineligible with the CR I p. 174 reason; `effectType: "psychic"` vs `removalTypes: ["poison"]` → ineligible; missing/blank `effectType` → ineligible; `maxSuccessValue: 15` + recorded SV 15 → eligible, SV 16 → ineligible (reason cites p. 294), unrecorded (`successValueSource: null`) → ineligible (reason cites p. 167); `removalTypes` containing an unknown type string is normalized and simply never matches.
  - `effect-cancellation-service.test.mjs`: `cancelSw25Effect(actor, { effectId, mechanism: "removal", removalTypes: ["poison"], attemptSuccessValue: 11, automaticSuccess: false })` on a poison effect (recorded SV 10) → `{ ok: true, code: "cancelled" }` (removed via the injected `remove`); SV 10 vs attempt 10 → `resisted` (tie survives); `automaticSuccess: true` → cancelled regardless; `removalTypes` missing/empty/non-array/unknown-entry → `invalid-request`; poison effect vs `mechanism: "removal", removalTypes: ["psychic"]` → `not-eligible`; `maxSuccessValue: 15` + recorded SV 15 → cancelled with NO `attemptSuccessValue` comparison dependence (attempt 0 still cancels); threshold + SV 16 → `not-eligible`; existing dispel/wordbreak tests unchanged and green.
  - `effects-relay.test.mjs`: cancel sanitize forwards `removalTypes`/`maxSuccessValue` and strips unknown fields; authorize: caster WITHOUT any promoted removal item → `missing-mechanism-item`; caster holding an item named "Cure Poison" (fixture with `system.sourceUrl` set so `bindingsForSpell` resolves — reuse the suite's fixture style; if the suite cannot import the real bindings JSON it injects a fake catalog via the module seam used by its other cases) → authorized for `removalTypes: ["poison"]`, rejected for `["psychic"]`.
  - New `scripts/spell-removal.test.mjs` (suite skeleton): `sw25SpellRemovalBinding` returns null for `auto` state, foreign mechanic, missing params; returns the structured shape for a rule-validated fixture (monkey-patch the binding map via the module's exported lookup seam or fixture spell name present in the real bindings after Task 2 — for Task 1 inject through the existing test pattern for binding-driven modules, e.g. the `spell-riders` fixture approach).

- [ ] **Step 2: Run** the four suites → FAIL with the new-case assertions.

- [ ] **Step 3: Implement** per the Interfaces block. Notes:
  - `effect-cancellation.mjs`: extend the options object; the `"removal"` branch composes reasons in the established style (cite CR I p. 174 for curse, p. 294 for threshold, p. 167 for unrecorded-with-threshold). Keep the function pure (no Foundry globals).
  - `spell-removal.mjs`: pure module; imports only from `spell-mechanics-catalog.mjs`; `sw25SpellRemovalBinding` normalizes `params.effectTypes` (string → split on `/,/`), coerces `scope` (`"all"` else `"one"`), `threshold` (finite integer ≥ 0 else null).
  - Service: payload validation block + pass-through at the `collectCancellationCandidates` call for the removal mechanism; no behavior change for dispel/wordbreak.
  - Relay: whitelist array + the authorize branch (import the two helpers from `../rules/spell-removal.mjs` — effects→rules imports already exist, e.g. effect-cancellation-service.mjs imports from ../rules/).

- [ ] **Step 4: Run** the four suites → PASS. Also `node scripts/effects-generic.test.mjs` and `node scripts/wordbreak.test.mjs` → PASS (no dispel/wordbreak regression).

### Task 2: Promote the exemplar M13 bindings (data pass with citations)

**Files:**
- Modify: `reports/sw25-taka/2026-11-28-spell-mechanics-map.json` (M13 rows for `cure poison` and `calm`; extend the M13 mechanic's `paramKeys` with `"scope"` if the generator validates params ⊆ paramKeys — the human `params` already document "scope (one/all)")
- Regenerate: `module/data/spell-mechanics-catalog.json`, `module/data/spell-mechanics-bindings.json` via `external-scripts/generate-spell-mechanics-catalog.mjs` (follow the script's exact CLI)
- Modify: `reports/sw25-taka/2026-11-28-spell-mechanics-review-ledger.json` (mark the two rows promoted, reviewer, date 2026-12-20, ruleCitation)
- Test: `scripts/spell-mechanics-catalog.test.mjs` (pinned counts, if asserted)

**Interfaces:**
- Produces: `cure poison` M13 → `{ reviewState: "rule-validated", params: { "contested": true, "effectTypes": "poison", "scope": "one" }, ruleCitation: "CR I p. 233" }`; `calm` M13 → `{ reviewState: "rule-validated", params: { "contested": true, "effectTypes": "psychic", "scope": "all" }, ruleCitation: "CR II p. 178" }`. Expected new totals: rule-validated 172 → 174, auto 965 → 963 (adjust the test's pinned numbers only if it asserts them).

- [ ] **Step 1:** Read the map's existing promoted rows (e.g. `cremation` M01, `cure mortality` M02) and replicate their exact row shape for the two M13 rows (reviewState, params, note, ruleCitation fields as the generator expects).
- [ ] **Step 2:** Run the generator; verify `module/data/spell-mechanics-bindings.json` now carries the two promoted rows (grep the JSON) and `spell-mechanics-catalog.test.mjs` still passes — update its pinned counts if it asserts exact totals (from 172/965 to 174/963).
- [ ] **Step 3:** Update the review ledger rows (state transition is the only way reviewState changes — history only, never read at runtime).
- [ ] **Step 4:** Run `node scripts/spell-mechanics-catalog.test.mjs` → PASS; `node -e "..."` probe printing the two bindings → shows rule-validated + structured params.

### Task 3: Cast flow — declare + resolve for the two exemplars

**Files:**
- Modify: `module/rules/spell-removal.mjs` (add declare + resolve)
- Modify: `module/rules/spell-cast.mjs` (Major-flow dispatch beside the dispel branches: declare before the MP cost ~L2240; resolution replaces `resolveCastTargets` ~L2287; guard in `castSpellWithoutCheck` ~L2430)
- Test: `scripts/spell-removal.test.mjs`, `scripts/spell-cast.test.mjs`

**Interfaces:**
- Consumes: Task 1 engine/service/relay contract; `requestSw25EffectOperation`; the dispel resolution's result-line shape (`cancellationStatusLine` fields) for card compatibility.
- Produces:
  - `sw25DeclareRemoval({ actor, spell, targets, dialogs = {} })` → `{ cancelled: boolean, declarations: Array<{ actorUuid, effectId }> }`. Collects per targeted owner the effects whose persisted `system.effectType` is eligible per `sw25SpellRemovalBinding(spell)` (reuse `collectCancellationCandidates(actor, "removal", undefined, { includeGmOnly: game.user.isGM, removalTypes, maxSuccessValue: threshold })` filtered to eligible, mirroring the dispel collector's owner/visibility handling). Scope `"one"`: `dialogs.declareEffect || defaultDeclareRemoval` (DialogV2, single pick, "Do not remove any" → no declarations; cancel → `cancelled: true`) → declarations = [selection]. Scope `"all"`: NO dialog; declarations = every eligible effect.
  - `sw25ResolveRemoval({ targets, successValue, automaticSuccess = false, declared = null, caster = null, spell, dialogs = {} })` → array of result lines (same field shape as the dispel lines). Revalidation first: a declaration whose effect is no longer eligible (removed/demoted/stale) yields a "no longer a valid target" line and is never compared. Per remaining declared effect, in order: recorded SV + NOT automaticSuccess + local `resolveCancellationAttempt` resists → resisted line WITHOUT relay (round-trip avoidance, dispel precedent); otherwise relay `requestSw25EffectOperation("cancel", { actorUuid, effectId, casterUuid, mechanism: "removal", removalTypes: binding.effectTypes, maxSuccessValue: binding.threshold, attemptSuccessValue: Number(successValue), automaticSuccess })` → ack mapping identical to the dispel resolver (cancelled / resisted / missing-success-value text / rejection text). One effect's rejection never stops the loop. Threshold-binding effects (future) resolve through the same relay path; the service decides without a comparison.
  - `spell-cast.mjs` Major flow: `const removalBinding = sw25SpellRemovalBinding(spell)`; when non-null, declare via `sw25DeclareRemoval` BEFORE the MP cost (cancelled → `{ cast: false, cancelled: true, mpSpent: 0 }`); at resolution, removal spells take `sw25ResolveRemoval` INSTEAD of `resolveCastTargets` (the branch order: removal check BEFORE the `isDispelMagicSpell` check — the two never overlap). `castSpellWithoutCheck`: a removal-binding spell is refused with a warn ("must be cast as a Major Action") and `{ cast: false, mpSpent: 0 }` (no ⏩/△ markers exist; the item-sheet path funnels to Major).
  - Result lines carry `cancellation: true` and per-effect cancelled/resisted so `postCastCard` and `createCastEffects` treat them exactly like dispel lines (no persistent component: Instant spells, no registry entry).

- [ ] **Step 1: Write failing tests** in `scripts/spell-removal.test.mjs`:
  - Binding gate: a spell whose M13 binding is `auto` → `sw25SpellRemovalBinding` null → declare returns `{ cancelled: false, declarations: [] }` and resolve returns `[]` (no relay call) — drift safety.
  - Scope one (Cure Poison fixture): declaration dialog lists ONLY poison-type eligible effects (curse/psychic effects excluded from the candidate list); selection → declarations [1]; "Do not remove any" → empty; dialog cancel → `cancelled: true`.
  - Scope all (Calm fixture): NO dialog; declarations = all eligible psychic effects across the targeted owners.
  - Resolve: recorded SV 10, attempt 11 → relay called once with `mechanism: "removal"`, `removalTypes: ["poison"]`, ack cancelled → line `cancelled: true`, effect removed via the stubbed operation; attempt 10 (tie) → local resist, NO relay call; ack `resisted` → line resisted, effect stays; ack `missing-success-value` → the CR I p. 167 text; ack rejection `not-eligible` → rejection text line.
  - Stale declaration: effect removed from the actor between declare and resolve → "no longer a valid target" line, no relay call for it.
  - Scope-all partial failure: two psychic effects, the relay rejects the first and cancels the second → two lines (first rejection text, second cancelled), loop continued.
  - In `scripts/spell-cast.test.mjs` (mirror the dispel case fixtures): a Major cast of a Cure Poison fixture declares before cost (MP deducted only after declaration), resolves per-effect through the relay, and the card carries the per-effect lines; a Minor/prep path attempt is refused with `mpSpent: 0`.
- [ ] **Step 2: Run** `node scripts/spell-removal.test.mjs` and `node scripts/spell-cast.test.mjs` → FAIL.
- [ ] **Step 3: Implement** per the Interfaces block (declare/resolve in `spell-removal.mjs`; the two wiring points + the without-check guard in `spell-cast.mjs`; keep `declareDispelCancellation`/`resolveDispelCancellation` untouched).
- [ ] **Step 4: Run** `node scripts/spell-removal.test.mjs`, `node scripts/spell-cast.test.mjs`, `node scripts/spell-cast-connection.test.mjs`, `node scripts/effect-cancellation.test.mjs`, `node scripts/effect-cancellation-service.test.mjs`, `node scripts/effects-relay.test.mjs` → PASS.

### Task 4: Full check + docs

**Files:**
- Modify: `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md` (Phase 8 rows: exemplar-first completion note; CORRECT the Calm citation "p. 231" → "CR II p. 178"; revision-log one-liner)
- Modify: `package.json` (`check` chain: insert `spell-removal.test.mjs` after `effect-cancellation-service.test.mjs`)

- [ ] **Step 1:** `npm run check` → EXIT 0 (all suites, including the new one).
- [ ] **Step 2:** Apply the doc edits (exemplar-first scope recorded; citation corrected; remaining ~38 M13 spells explicitly deferred to later data passes).

### Task 5: Live CDP validation (world `kkk`)

**Files:**
- Create: `temp/sw25-cdp/p8-live-*.js` scenario scripts (helpers `cdp-run.mjs`, `login.js`)
- Create: `D:\Foundry Assets\reports\sw25-taka\2026-12-20-phase8-removal-exemplars.md`

- [ ] **Step 1:** Deploy the working tree to `FoundryPortable\Data\systems\sw25-taka\` (robocopy /MIR /XD .git), launch Foundry (`--world=kkk`, CDP 9222), `/game` 200, GM login.
- [ ] **Step 2:** Scenarios (probe effects applied via `applySw25Effect`, cleaned via `removeSw25Effect`; the recovery-dialog scenario answered through the REAL dialog with a hard timeout, never left open):
  (a) Cure Poison flow on a poison effect (recorded SV 5, attempt 6) → cancelled, effect removed;
  (b) tie (SV 7 vs attempt 7) → resisted, effect stays;
  (c) a curse effect is NOT offered by the declaration and never removed;
  (d) Calm with two psychic effects → both contested; one cancelled, one rejected → two lines, loop continued;
  (e) unrecorded SV → the GM recovery dialog appears, GM's value decides;
  (f) an `auto`-state probe (fixture spell name) drives nothing.
- [ ] **Step 3:** Restore the world (no residual effects, dialogs closed), stop Foundry, write the report with citations (CR I pp. 99/166-167/174/233/294, CR II p. 178) and evidence paths.

---

## Plan revision log

- 2026-12-20 — Initial plan from the approved spec (exemplar-first: `removal` mechanism, threshold engine variant, Cure Poison + Calm bindings promoted with citations, Major-flow dispatch, live validation).
