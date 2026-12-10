# Dispel Magic cast flow + Wordbreak alignment — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rewire the existing Dispel Magic cast resolution through the E5-1 GM-authoritative relay `cancel` operation, move SV recovery to a GM-side dialog shared with Wordbreak, and make both castable without a target (roll + card without verdict, cost always deducted).

**Architecture:** The cast flows (`castSpellAsMajor`/`castSpellInCombatPreparation`) already declare the dispel effect before cost (T6.2). The resolution step (`resolveDispelCancellation`) currently compares SVs and requests `remove` on the caster's client — it switches to the Wordbreak pattern (E5-1): local comparison only as a resisted shortcut, final verdict from the relay `cancel` ack, removal only by the GM service. `cancelSw25Effect` gains an injectable GM-side `recoverSuccessValue`; the `recoveredSuccessValue` payload field disappears everywhere.

**Tech Stack:** Foundry VTT v14 (ApplicationV1 sheets, DialogV2), ES modules, Node test scripts (`scripts/*.test.mjs`), PowerShell.

**Spec:** `docs/superpowers/specs/2026-12-06-dispel-magic-cast-flow-design.md`

## Global Constraints

- NO commits, pushes, deploys or releases without explicit authorization (all work stays uncommitted).
- TDD per task: failing test first (`node scripts/<file>.test.mjs`, real check `$LASTEXITCODE` = 0), then implement, then green.
- Rules cited to original PDFs (CR I pp. 166-167, 174, 220) in code comments.
- Unknown/unsupported targets are rejected, never silently applied; the GM ack is the only authoritative outcome.
- PowerShell-only shell; scratch files only under `temp/`, `reports/sw25-taka/`, or `C:\Users\bayus\AppData\Local\Temp\opencode`.
- Do not modify compendium data, `scripts/check.mjs`, or manifest compatibility fields.
- Live validation only in world `kkk`; helper scripts in `temp/sw25-cdp/` (CDP port 9222); stop Foundry when done unless told otherwise.

## Review Focus

- **GM as caster:** the relay executes locally for GM clients (`effect-relay.mjs:316`) — the GM-side recovery dialog must also open when the GM casts Dispel/Wordbreak themselves. Test: Task 1 (service-level dialog default) + Task 5 (live).
- **Stale declaration:** a declared effect removed/changed between dialog and roll must never compare or remove. Test: Task 3 keeps the revalidation line; Task 5 (live, ack `not-eligible`/`no-effect`).
- **Automatic success skips recovery:** double 6 must cancel without any SV dialog even when the effect has no recorded SV. Test: Task 1 (`recoverSuccessValue` not called when `automaticSuccess` is true).
- **No-target card shows no verdict:** only Magic Power/Spellcasting + SV, zero result lines, for both Dispel and Wordbreak. Tests: Task 2 + Task 3.
- **`/Space` group note:** `removedCount > 1` in the ack must surface the "one effect for the whole area" note without client-side group logic. Test: Task 3.

---

### Task 1: GM-side SV recovery in `cancelSw25Effect`; drop `recoveredSuccessValue`

**Files:**
- Modify: `module/effects/effect-cancellation-service.mjs` (validation lines 90-93; reDetermined lines 111-116; JSDoc 60-72)
- Modify: `module/effects/effect-relay.mjs:248-249` (sanitize whitelist), `:482-485` (authorize validation)
- Test: `scripts/effect-cancellation-service.test.mjs`, `scripts/wordbreak-effect-service.test.mjs`

**Interfaces:**
- Produces: `cancelSw25Effect(actor, payload, { notify, includeGmOnly, remove, recoverSuccessValue })` — new option `recoverSuccessValue: async ({ actor, effect, mechanism }) => number|null` (default: GM DialogV2 dialog; `null` when unavailable/cancelled/invalid). Payload no longer accepts `recoveredSuccessValue`. Ack codes unchanged: `cancelled` | `resisted` | `missing-success-value` | `not-eligible` | `no-effect`.

- [ ] **Step 1: Write failing tests** in `effect-cancellation-service.test.mjs` (reuse the file's existing fixture helpers for an eligible effect with `successValueSource` absent):
  - unrecorded SV + `recoverSuccessValue` resolving `12` + attempt SV 13 → `{ ok: true, status: "cancelled" }`, `effectSuccessValue: 12`;
  - same + recover resolves `null` → `{ ok: false, code: "missing-success-value" }`, no removal;
  - same + recover resolves `-1` → `missing-success-value`;
  - unrecorded SV, no `recoverSuccessValue` option, no `foundry` global (headless) → `missing-success-value` (default dialog returns `null`);
  - `automaticSuccess: true` + unrecorded SV → `cancelled` and the injected spy asserts `recoverSuccessValue` was NOT called;
  - `recoveredSuccessValue` present in payload → ignored (never influences the outcome; assert outcome identical with and without it).
  Update existing tests that pass `recoveredSuccessValue` (wordbreak-effect-service too) to inject `recoverSuccessValue` instead.

- [ ] **Step 2: Run** `node scripts/effect-cancellation-service.test.mjs` → FAIL (option not implemented). `node scripts/wordbreak-effect-service.test.mjs` → FAIL where it still transports the field.

- [ ] **Step 3: Implement** in `effect-cancellation-service.mjs`: delete the `recoveredSuccessValue` validation + `reDetermined` computation; add `defaultRecoverCancellationSuccessValue({ actor, effect, mechanism })` (DialogV2.wait, modal, title `"<Wordbreak|Dispel Magic> — Success Value not recorded"`, neutral body: *"The original Success Value of <name> on <target> was not recorded. Determine it again (CR I p. 167) and enter the result. Without a value, nothing is removed."* — NO "assumed to be 0" phrase; integer ≥ 0 submit, cancel/blank → null) and the `recoverSuccessValue` option wired at the `needsSuccessValue` branch. Update the JSDoc. In `effect-relay.mjs`: remove the field from the cancel sanitize whitelist and from `authorizeCancellationRequest`.

- [ ] **Step 4: Run** both test files → PASS. Also `node scripts/effect-cancellation.test.mjs` → PASS (pure rules untouched).

### Task 2: Wordbreak — no-target castable; player-side recovery removed

**Files:**
- Modify: `module/rules/wordbreak.mjs` (`defaultRecoverSuccessValue` lines 109-130 deleted; `activateWordbreak` no-target branch after line 175; recover block ~lines 224-241; payload line ~258)
- Test: `scripts/wordbreak.test.mjs`, `scripts/feat-actions.test.mjs`

**Interfaces:**
- Consumes: Task 1 service contract (no `recoveredSuccessValue`; GM recovers).
- Produces: `activateWordbreak({ actor, targets, castingClass, dialogs, effectOperation, sendChat })` — unchanged signature. New outcome: `{ ok: true, code: "no-target", results: [], successValue, magicPower }` when no token is targeted: the check IS rolled (default `defaultRoll`/`dialogs.rollCheck`), the card posts Magic Power + SV with ZERO result lines, no declaration, no `cancel` request. Wordbreak has no MP cost (verified: no deduction exists) — nothing to deduct.

- [ ] **Step 1: Write failing tests** in `wordbreak.test.mjs`:
  - `targets: []` → `rollCheck` spy called once; `sendChat` card content contains the Magic Power and SV and contains NO `<p><strong>` result-line paragraphs (assert `results.length === 0`); return `code: "no-target"`, `ok: true`; `effectOperation` never called;
  - declared effect with unrecorded SV + attempt beaten → `effectOperation("cancel", …)` called WITHOUT `recoveredSuccessValue`; ack `missing-success-value` → result line text mentions the GM must determine it and nothing was removed; no local dialog opened (no `DialogV2` reachable in headless anyway — assert no crash);
  - recorded SV + local compare resists → NO `effectOperation` call (E5-1 shortcut preserved); recorded SV + local cancels + ack `resisted` → final line `resisted` (ack authoritative).

- [ ] **Step 2: Run** `node scripts/wordbreak.test.mjs` → FAIL.

- [ ] **Step 3: Implement** in `wordbreak.mjs`: (a) no-target branch after `resolveWordbreakTarget` fails with `no-target`: roll (`dialogs.rollCheck` or `defaultRoll`), compute `successValue` as today, `sendChat(actor, [], magicPower, successValue)`, return the outcome above; (b) delete `defaultRecoverSuccessValue` and the recover block — when `effectRecordedSuccessValue(...) === null` and not automatic success, skip the local comparison and go straight to `effectOperation("cancel", …)` without the field; map the ack codes to result lines (reuse the existing mapping; add `missing-success-value` text: *"its original Success Value is not recorded; the GM must determine it (CR I p. 167). Nothing was removed."*).

- [ ] **Step 4: Run** `node scripts/wordbreak.test.mjs` + `node scripts/feat-actions.test.mjs` → PASS (update any `no-target` expectation that asserted `ok: false` without a roll).

### Task 3: Dispel resolution through the relay `cancel` ack

**Files:**
- Modify: `module/rules/spell-cast.mjs` — `resolveDispelCancellation` (880-1008), delete `defaultRecoverCancellationSuccessValue` (794-813) and `removeCancellationMembers` (844-853); prune now-unused imports/helpers (`cancellationRemovalOwners`, `collectCancellationRemovalGroup`, `isSharedSpaceEffect`, `resolveCancellationAttempt` if orphaned); call sites `:2016` and `:2126` gain `caster: actor`
- Test: `scripts/spell-cast.test.mjs` (existing dispel cast tests live here — grep `ispel`)

**Interfaces:**
- Consumes: Task 1 service contract; `requestSw25EffectOperation("cancel", { actorUuid, effectId, casterUuid, mechanism: "dispel", attemptSuccessValue, automaticSuccess })` (no `recoveredSuccessValue`).
- Produces: `resolveDispelCancellation({ targets, successValue, automaticSuccess, declared, caster, dialogs })` → same result-line shape (`cancellationStatusLine`). Behavior: `targets` empty → returns `[]` (no line at all — no-target cast shows cast + roll only). With targets: caster-view context lines (empty owners, ineligible, untargeted-eligible) as today; the declared effect resolves via the Wordbreak pattern: recorded SV → local `resolveCancellationAttempt`, report `resisted` without relay if it resists, otherwise send relay `cancel` and let the ack decide (`cancelled` + `removedCount > 1` → `/Space` note; `resisted`; `missing-success-value`; rejection codes → "no longer a valid target / rejected by the GM: <error>").

- [ ] **Step 1: Write failing tests** in `spell-cast.test.mjs` (inject `dialogs` + stub the effect operation — follow the file's existing dispel fixtures):
  - `targets: []` → result array is empty; the old "no effect owner was targeted" line is gone;
  - declared + recorded SV + local resists → no relay call, line `resisted` with `effectSuccessValue`;
  - declared + recorded SV + local cancels + relay ack `{ ok: true, status: "cancelled", removedCount: 3 }` → line `cancelled` with the `/Space` note mentioning 3 representations; relay payload asserts mechanism/casterUuid/no `recoveredSuccessValue`;
  - unrecorded SV → relay called WITHOUT any local dialog; ack `missing-success-value` → nothing-removed line;
  - ack rejection `not-eligible` → "no longer a valid target" style line, nothing removed;
  - prep-path parity: `castSpellInCombatPreparation` dispel branch produces the same relay payload (SV 0, source `none`).

- [ ] **Step 2: Run** `node scripts/spell-cast.test.mjs` → FAIL.

- [ ] **Step 3: Implement** the rewrite in `spell-cast.mjs` per the Produces contract; add `caster: actor` to both call sites; delete the dead helpers; keep `declareDispelCancellation` untouched.

- [ ] **Step 4: Run** `node scripts/spell-cast.test.mjs`, `node scripts/effect-cancellation.test.mjs`, `node scripts/effects-generic.test.mjs`, `node scripts/spell-cast-timed-riders.test.mjs` → PASS.

### Task 4: Full check + docs

**Files:**
- Modify: `docs/superpowers/specs/2026-12-06-dispel-magic-cast-flow-design.md` (mark implemented, date), `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md` (revision log one-liner: always-cast principle implemented for Dispel + Wordbreak), `D:\Foundry Assets\reports\sw25-taka\2026-12-01-pending-live-validations-registry.md` (add this task's live validation entry)

- [ ] **Step 1:** `npm run check` → EXIT 0; run every `node scripts/*.test.mjs` → all EXIT 0.
- [ ] **Step 2:** Apply doc edits above (no commit).

### Task 5: Live CDP validation (world `kkk`, two clients)

**Files:**
- Create: `temp/sw25-cdp/dispel-*.js` scenario scripts (helpers `cdp-run.mjs`, `login.js`)
- Create: `D:\Foundry Assets\reports\sw25-taka\2026-12-07-dispel-wordbreak-cast-flow.md`

- [ ] **Step 1:** Launch Foundry (`--world=kkk`, CDP 9222), wait for `/game` 200, log in GM + player per `AGENTS.md`.
- [ ] **Step 2:** Scenarios: (a) player casts Dispel Magic with a token targeted carrying a `sw25Effect` with recorded SV lower than the roll → ack `cancelled`, effect gone; (b) higher recorded SV → `resisted`, effect stays; (c) cast with NO target → MP deducted, card shows roll without verdict, no effects touched; (d) Wordbreak `no-target` → check rolled, card without verdict lines; (e) effect with unrecorded SV → GM client receives the recovery dialog, entered value decides; (f) GM casts Dispel himself → same flow locally. Capture evidence JSONs in `temp/sw25-cdp/`.
- [ ] **Step 3:** Restore world state (remove test effects, reset MP/chat baseline awareness); stop Foundry; write the report with citations (CR I pp. 166-167, 220) and evidence paths.

---

## Plan revision log

- 2026-12-07 — Initial plan from the approved spec (relay-based dispel resolution, GM-side SV recovery, no-target castable for Dispel + Wordbreak).
