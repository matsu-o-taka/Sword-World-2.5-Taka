# M22 Revive Family Closure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close M22 as a source-audited mechanic family by turning the six printed-rule-verified spells (Awaken, Dark Soul, Resurrection, Quick Resurrection, Reincarnation, Revenant Curse) into guided, choice-preserving casts, adding a persistent manual death state, automating the approved post-revival resource/effect handling and Soulscar resolution, and removing the six false-positive bindings without adding automatic Actor transformations, editorial content, timestamp tracking, or unnecessary duration/state subsystems.

**Architecture:** Use reviewed M22 bindings as the only source of M22 behavior, with structured parameters in the catalogue rather than name heuristics. Persist death as an explicit `system.dead` Actor field separate from HP-derived unconsciousness and the native `DEFEATED` status; Death Check failure sets it, the sheet can set/revert it manually, and successful revivals clear it. Keep pure rule calculations (`spell-revival.mjs`) separate from Foundry-facing dialog orchestration (`revival-flow.mjs`, ApplicationV2 dialogs), authorized actor writes (`revival-writer.mjs`), and effect persistence. Represent Dark Soul and Revenant Curse as ordinary `sw25Effect` documents with an optional, strictly validated `system.revival` payload written through EffectService; they use normal effect duration behavior and carry mechanical information only. Dark Soul uses the normal `Character X` target-selection flow and resolves every selected target individually (eligibility, resistance, HP rule, and effect). Revenant Curse's five temporary Soulscars live on its effect payload, separate from persistent `system.soulscars`. Remove Curse uses the existing effect-removal candidate/declaration infrastructure and EffectService to remove eligible Curse-type effects generally, not only markers carrying the M22 payload; Dispel Magic, Wordbreak, and ordinary M13 removal keep rejecting Curse. Quick Resurrection automatically clears the target's `sw25Effect` documents through EffectService after a successful revival, while preserving MP and setting HP to 1; only the Revenant threshold remains a manual exception. Actor conversion, controlled turns, memory, child creation, and narrative consequences remain manual. Soulscar resolution is one shared function used by Resurrection and Quick Resurrection, with automatic `system.soulscars` update and an explicit manual Revenant boundary.

**Tech Stack:** Foundry VTT v14, ES modules, ApplicationV2 `DialogV2`, `sw25Effect`/EffectService/effect relay, Node 24 `node:assert/strict`, PowerShell, local Sword World 2.5 source PDFs, and CDP in test world `kkk` if live validation is performed.

**Spec:** `reports/sw25-taka/2027-01-01-m22-revive-family-review.md` plus the revised M22 decisions recorded in this plan.

## Global Constraints

- Only `rule-validated` M22 rows drive runtime behavior. `auto`, `reviewed`, provisional, heuristic, or false-positive rows remain inert.
- Remove the six false positives from the M22 map/catalogue: Rescue from Shallow Abyss, Count of Death, Burning Soul, Life Insurance, Avoid Healing, and Call God. Preserve their other reviewed bindings; do not reassign them to another family in this plan.
- Add persistent `system.dead` (default `false`) to character and monster Actor data. It is distinct from HP ≤ 0, condition `unconscious`, and native `DEFEATED`; it must be settable/revertable manually from the sheet. Do not add death timestamps, pre-death snapshots, a clock, or automatic death-clearing on ordinary healing.
- On a successful, non-resisted Resurrection below the Revenant threshold, restore full HP and MP and clear `system.dead`. Do not make resource restoration a manual GM follow-up.
- On a successful, non-resisted Quick Resurrection below the Revenant threshold, preserve existing MP, set HP to 1 (characters and all sections of a multi-section monster), clear `system.dead`, and automatically remove the target's current `sw25Effect` documents through EffectService. Do not add redundant MP verification or a manual cleanup-by-default dialog.
- When the shared Soulscar result reaches or exceeds 5, keep the Revenant exception: update only the Soulscar counter, do not apply the ordinary revival writes (HP/MP/dead/effect cleanup), warn about the manual transformation, and do not transform the Actor.
- Never treat closing, dismissing, cancelling, or not answering a dialog as consent. Cancellation or rejection before MP payment consumes no MP, action, spell effect, or chat card.
- Dark Soul uses the normal `Character X` multi-target selection flow, with no M22-specific selector or extra target-count restrictions. It applies eligibility checks, resistance, the HP rule, and effect creation individually to each selected target; a dead/ineligible target is skipped without blocking other valid targets. It must not add end-of-turn buttons, extra dialogs, effects-tab actions, or duration-engine exceptions; controlled turns are resolved at the table.
- Revenant Curse is represented by a normal-duration effect carrying its mechanical information and five temporary Soulscars in the effect payload. It must not introduce a stage/state machine, transition actions, a duration-engine exception, or writes to persistent `system.soulscars`. Transformation consequences are resolved manually.
- Awaken uses the Success Value already produced by its cast; it must not make a second Spellcasting roll or any extra contest roll. It compares that cast value against modeled sleep-effect Success Values.
- Do not auto-convert to Revenant at 5 Soulscars. Only update the persistent Soulscar counter and emit the manual-conversion warning.
- All persistent effects use the existing `sw25Effect` subtype and EffectService. Native Foundry statuses are not written as condition storage. Do not bypass `removeSw25Effect` or the EffectService write guard.
- Curse effects remain excluded from Dispel Magic, Wordbreak, and generic M13 removal. `[Remove Curse]` reuses the existing effect-removal candidate/declaration infrastructure and EffectService to remove eligible Curse-type effects generally, including but not limited to the M22 Revenant Curse effect. Do not gate eligibility on the M22 `revival` payload, make Curse removable by the other mechanisms, or automate item-curse particulars or consequences of other curses.
- Do not expose or automate Soulscar manifestation names/descriptions/consequences, printed spell prose, or other editorial content. Cards/effects carry mechanical facts and citations only.
- Preserve existing Actor/Item data and legacy documents. New persisted fields (`system.dead`, optional `system.revival`) must be absent-safe and default cleanly on legacy data.
- Use the review-ledger generator and integrity snapshot. Never hand-edit `module/data/spell-mechanics-{catalog,bindings}.json` or `scripts/fixtures/spell-mechanics-integrity.json`.
- Keep changes confined to `modules/sw25-taka` plus source/report inputs under `reports/sw25-taka/`. No external module, compendium, or release/deployment changes.
- No commits, pushes, releases, or deployments without separate authorization.
- Use RED→GREEN tests per behavior, focused suites, and `npm run check`.
- Reports live under `D:\Foundry Assets\reports\sw25-taka\`, never inside the module.

## Adopted Decisions for the Report's Open Points

These replace the earlier plan decisions where they differ.

1. **Persistent death state:** `system.dead` is a boolean on character and monster data. A failed Death Check sets it to `true`; success leaves it unchanged/false; automatic success restores HP 1 and leaves it `false`. An already-dead actor cannot roll another Death Check. Healing HP above 0 does not clear it. The sheet exposes a manual dead toggle. No timestamps or snapshots are stored.
2. **Resurrection aftermath:** after a successful, non-resisted Resurrection that does not reach 5 Soulscars, set character HP and MP to their effective maxima, set monster section HP to each section's maximum, and clear `system.dead`. Do not automatically remove effects (the entry specifies no effect cleanup). Show the Soulscar result and memory-loss reminder. At 5+ apply only the shared Soulscar update and the manual Revenant warning.
3. **Quick Resurrection aftermath:** preserve the current MP value unchanged (do not read/request/verify a pre-death MP value), set character HP to 1 or every monster section HP to 1, clear `system.dead`, and remove all current target `sw25Effect` documents through EffectService/relay. No pre-death snapshot or effect-selection dialog. At 5+ apply only the shared Soulscar update, skip HP/dead/effect writes, and warn for manual Revenant.
4. **Dead-PC consent:** require an explicit `Accept` or `Reject` decision before MP/time completion. `Accept` and `Reject` are the only decisions; close/cancel/no answer is not acceptance. Rejection or cancellation consumes nothing. Standard cast/resistance flow still runs after acceptance. If the owner is remote/unavailable, the active GM may make a clearly labeled decision on the player's behalf; without a decision the cast aborts.
5. **Death/time facts:** no death timestamps or clock. The pre-cost cast dialog collects days/hours since death, organ/head-spine integrity where required, and 1-hour cast completion where required. The persistent dead state replaces a redundant corpse-confirmation checkbox.
6. **Quick Resurrection types:** validate through M22, not an M02 healing gate. Undead, Construct, Magitech, Fairy, and Daemon are always blocked. Non-PC subjects use the printed permitted list; an Actor without `system.monsterType` or with an unknown type requires an explicit GM classification, never an implicit Humanoid assumption. Multi-section targets need no extra confirmation because the rule sets all sections to 1.
7. **Revenant conversion:** always manual. Cards/effects warn about the Revenant boundary and CR I p. 416 consequences (max HP, priority attack on the caster, Regeneration 3, final destruction at HP ≤ 0, and permanent non-resurrection where applicable). No Actor creation, rename, stat rewrite, or token change.
8. **Dark Soul:** use the normal `Character X` target selection and resistance flow, supporting multiple targets with no M22-specific selector or extra target-count restriction and no M22-specific dialog. Resolve each selected target independently: a dead/ineligible target is skipped for that target only; each non-resisted eligible target with HP strictly below 0 becomes 1 (HP exactly 0 stays 0), and each receives an ordinary temporary `sw25Effect` with a `revival` payload and mechanical information. Use normal duration/expiry behavior; add no special end-of-turn action, condition (`dominated`/`charmed`), forced turn, token move, or duration-engine exception. The card notes per-target results and the table-controlled turn/wake boundary.
9. **Awaken:** confirm a modeled state or GM override before cost when no sleeping/stunned/unconscious state is modeled. The cast's already-rolled Success Value is the only caster value compared against modeled sleep effects' recorded Success Values; it must strictly exceed every applicable recorded sleep Success Value (ties do not wake). If a modeled `asleep` effect has no recorded Success Value, do not invent one or roll again: keep that effect and report the unresolved sleep on the card. On success, HP at 0 or below becomes 1; remove only modeled `asleep`/`unconscious` `sw25Effect` documents through EffectService/relay; preserve `prone` and native statuses; mark dead targets ineligible. No turn/action flag is set.
10. **Reincarnation:** require `system.dead === true`, corpse age under 24 hours, completed 1-hour cast, and GM confirmation that the target was not already resurrected before reincarnation and not previously affected by Reincarnation. Use the actual cast Success Value for the recovery-age table. Keep printed Neg resistance. Add no Soulscars, no persistent previous-life marker, no child Actor, no resource/dead-state changes, and no memory automation. Show the recovery age and 7-day narrative reminder.
11. **Revenant Curse:** require a living target (`system.dead !== true`), normal Neg resistance, and create a standard 1-day-duration `sw25Effect` on non-resisted success. The effect carries `{ kind: "revenant-curse", casterUuid, temporarySoulscars: 5 }`, is marked as a Curse, and stores mechanical information only. The temporary 5 are not added to `system.soulscars`. Normal duration expiry may remove the effect; no duration-engine exception or transition action is added. Transformation, permanent status, orders, and reversal of a manually changed sheet are manual GM work.
12. **`[Remove Curse]`:** promote a dedicated M13 route for Remove Curse only, with general Curse-effect scope. Reuse the existing effect-removal candidate/declaration infrastructure to find and select any eligible `sw25Effect` classified as Curse on the target (not only effects with `revival.kind === "revenant-curse"`), then remove the selected effect through EffectService after the normal spell check and printed Neg resistance. Do not handle item-curse particulars or automate consequences specific to other curses. For a Revenant Curse effect, its temporary 5 disappear with the effect while pre-existing `system.soulscars` remain unchanged and no write to `system.soulscars` occurs. If no eligible Curse effect exists, block before cost; if several exist, use the existing single-effect declaration pattern. Dispel/Wordbreak/generic removal continue to reject Curse.
13. **Normalization:** add structured `corpse` target and `Touch`/`Caster` range normalization, correct the Awaken review-corpus text to “at 0 or below”, and make the 1-hour cast time a blocking confirmation precheck rather than a timer. Runtime compendium Item text is not rewritten by this plan.
14. **M22 metadata:** replace the generic M22 catalogue description/params/references with structured per-binding params and the verified family citations; generator inputs stay authoritative.

## Review Focus

1. A failed Death Check persists `system.dead === true`; unconsciousness/HP ≤ 0/native `DEFEATED` remain separate. The sheet can manually set and revert the state; healing above 0 HP does not clear it; an already-dead actor cannot roll another Death Check.
2. A closed consent dialog, a rejected dead PC, or a cancelled pre-cast dialog must never reach MP deduction, the Spellcasting check, effect creation, death/resource writes, or a consequence card.
3. Soulscar arithmetic must be `2d6 + current Soulscars + max(0, days − 3)` plus `+10` for Quick Resurrection, with thresholds ≤16/+1, 17–18/+2, 19–20/+3, 21+/+4, Runefolk exempt, and the exact new total persisted. No manifestation text is added.
4. Resurrection below 5 sets full HP and MP and clears dead; Quick below 5 preserves MP exactly, sets HP 1 for all relevant sections, and cleans all target `sw25Effect` documents through EffectService. At 5+ both update Soulscars only and leave the manual Revenant boundary.
5. Dark Soul accepts the normal `Character X` multi-target list without a special selector or extra M22 target restriction, and applies eligibility, resistance, HP 1 only for HP < 0 (HP 0 untouched), and the normal temporary effect independently per target. It has no special end-of-turn button, dialog, condition, turn automation, or duration-engine exception.
6. Revenant Curse is a normal-duration Curse effect carrying temporary 5 Soulscars separate from `system.soulscars`; there is no stage machine or transition action. `[Remove Curse]` uses the general Curse-effect removal infrastructure/EffectService (not a payload-specific check), removes an eligible Curse effect selected in the normal way, and must not affect Dispel/Wordbreak/generic-removal Curse exclusions.
7. Awaken uses the existing cast Success Value (no second roll), fails closed on insufficient/missing sleep Success Values, wakes HP 0/negative only on success, removes only modeled sleep/unconscious effects, and preserves `prone`/native statuses.
8. Reincarnation rejects non-dead or ≥24-hour cases before cost, floors the memory-age table correctly, leaves dead/resources/effects/Actor unchanged, and adds no Soulscars.
9. False-positive M22 spells and malformed/unreviewed M22 bindings must remain completely inert while their other genuine bindings keep working.

---

## File Ownership and Task Order

- Source/review inputs and generated outputs: `reports/sw25-taka/2026-11-28-spell-mechanics-map.json`, `reports/sw25-taka/2026-11-28-spell-mechanics-review-ledger.json`, `reports/sw25-taka/2026-11-28-spell-mechanics-audit.md`, generated `module/data/spell-mechanics-{catalog,bindings}.json`, and `scripts/fixtures/spell-mechanics-integrity.json`.
- Parser/normalization: `module/rules/spell-data.mjs`, `module/zones/zone-notices.mjs`, `scripts/spell-data.test.mjs`, and `scripts/spell-mechanics-catalog.test.mjs`.
- Death state: `template.json`, new `module/rules/death-state.mjs`, `module/rules/death-check.mjs`, `module/actor/actor-sheet.mjs`, `module/actor/monster-sheet.mjs`, templates for character/monster HP/dead display, new `scripts/death-state.test.mjs`, and `scripts/spell-revival.test.mjs`.
- Effect payload/service: new `module/effects/revival-marker.mjs`; modify `module/effects/effect-model.mjs`, `effect-repair.mjs`, `effect-service.mjs`, `effect-relay.mjs`; tests in `scripts/effects-schema.test.mjs`, `scripts/effects-effect-model.test.mjs`, `scripts/effects-relay.test.mjs`, and `scripts/spell-revival.test.mjs`. Do not modify `effects-tab`, `effects-tab-ui`, or `duration-engine` for M22.
- Rules/flow/UI: new `module/rules/spell-revival.mjs`, `module/rules/revival-flow.mjs`, `module/rules/revival-writer.mjs`, and `module/apps/revival-dialogs.mjs`; modify `module/rules/spell-cast.mjs`, `module/rules/spell-removal.mjs` (general Remove Curse candidate/declaration/resolution support), `module/rules/resources.mjs`, and `sw25.mjs` (writer relay initialization only).
- Focused test files: new `scripts/spell-revival.test.mjs` and `scripts/death-state.test.mjs` (both added to `package.json` `check`), plus modifications to `scripts/spell-cast.test.mjs`, `scripts/spell-removal.test.mjs`, `scripts/effect-cancellation.test.mjs`, `scripts/effect-cancellation-service.test.mjs`, `scripts/spell-mechanics-catalog.test.mjs`, and the effect suites named above.
- Closure docs: new `reports/sw25-taka/2027-01-01-m22-family-closure.md`; modify `reports/sw25-taka/2027-01-01-m22-revive-family-review.md` status/outcome notes and `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md`.

### Task 1: Fix M22 Source Dispositions, Structured Metadata, and Spell Parsers

**Files:**
- Modify: `reports/sw25-taka/2026-11-28-spell-mechanics-map.json`, `reports/sw25-taka/2026-11-28-spell-mechanics-audit.md`, `reports/sw25-taka/2026-11-28-spell-mechanics-review-ledger.json`
- Modify: `module/rules/spell-data.mjs`, `module/zones/zone-notices.mjs`, `package.json` (add new suites to `check`)
- Modify tests: `scripts/spell-mechanics-catalog.test.mjs`, `scripts/spell-data.test.mjs`
- Create: `scripts/spell-revival.test.mjs`, `scripts/death-state.test.mjs` (initial catalogue/parser assertions)
- Generate after review: `module/data/spell-mechanics-catalog.json`, `module/data/spell-mechanics-bindings.json`, `scripts/fixtures/spell-mechanics-integrity.json`

**Interfaces:**
- Consumes: verified review decisions in `reports/sw25-taka/2027-01-01-m22-revive-family-review.md` and the six printed entries.
- Produces: exactly six M22 bindings, each `rule-validated` with structured params; the six false positives have no M22 binding; `parseSpellTarget("1 Corpse") === "corpse"`; `parseSpellRange("Touch")` returns `{ kind: "touch" }` and `parseSpellRange("Caster")` returns `{ kind: "caster" }`; numeric ranges keep `{ areas, distance }`; the generator and integrity fixture reflect the change.

- [ ] **Step 1: Add failing catalogue and parser tests.** Assert M22 has exactly six bindings (Awaken, Dark Soul, Resurrection, Quick Resurrection, Reincarnation, Revenant Curse), all `rule-validated`; no false-positive spell has an M22 binding; M22's generated params include structured keys rather than only `kind`; and the six structured profiles match the printed target/HP/MP/Soulscar/cast-time rules. Assert `parseSpellTarget("1 Corpse") === "corpse"`, `"a corpse"` maps to `"corpse"`, `parseSpellRange("Touch")` returns `{ kind: "touch" }`, `parseSpellRange("Caster")` returns `{ kind: "caster" }`, numeric ranges still return `{ areas, distance }`, and zone-notice reach logic ignores non-numeric range sentinels. Update the existing seven-label target assertion to eight labels.
- [ ] **Step 2: Run focused tests.** Run `node scripts/spell-data.test.mjs`, `node scripts/spell-mechanics-catalog.test.mjs`, and `node scripts/spell-revival.test.mjs`. Expected: parser and catalogue assertions fail before the source/generator update.
- [ ] **Step 3: Record M22 source metadata in the generator inputs.**
  - In the map, remove only the trailing M22 entries from the six false-positive spell records, preserving their genuine M02/M03/M04/M08/M09 bindings. Update the M22 catalogue entry's name/params/spell list/spellCount to the six valid spells and the structured parameter vocabulary.
  - Use structured M22 params with this closed vocabulary: `kind`, `hpRule`, `mpRule`, `clearsDead`, `clearsEffects`, `soulscarRoll`, `soulscarBonus`, `requiresDead`, `castTimeMinutes`, `corpseMaxAgeHours`, `consentMode`, `targetState`, `excludedTypes`, `permittedTypes`, `memoryRecovery`, `temporarySoulscars`. Populate:
    - Awaken: `kind: "awaken"`, `hpRule: "at-or-below-zero-to-one"`, `mpRule: "unchanged"`, `clearsDead: false`, `clearsEffects: "sleep-unconscious"`, `soulscarRoll: false`, `soulscarBonus: 0`, `requiresDead: false`, `castTimeMinutes: 0`, `corpseMaxAgeHours: null`, `consentMode: "none"`, `targetState: "unconscious"`, empty type lists, `memoryRecovery: false`, `temporarySoulscars: 0`.
    - Dark Soul: `kind: "dark-soul"`, `hpRule: "below-zero-to-one"`, `mpRule: "unchanged"`, `clearsDead: false`, `clearsEffects: false`, `soulscarRoll: false`, `soulscarBonus: 0`, `requiresDead: false`, `castTimeMinutes: 0`, `corpseMaxAgeHours: null`, `consentMode: "none"`, `targetState: "unconscious"`, empty type lists, `memoryRecovery: false`, `temporarySoulscars: 0`.
    - Resurrection: `kind: "resurrection"`, `hpRule: "full"`, `mpRule: "full"`, `clearsDead: true`, `clearsEffects: false`, `soulscarRoll: true`, `soulscarBonus: 0`, `requiresDead: true`, `castTimeMinutes: 60`, `corpseMaxAgeHours: null`, `consentMode: "dead-player-or-gm"`, `targetState: "corpse"`, empty type lists, `memoryRecovery: true`, `temporarySoulscars: 0`.
    - Quick Resurrection: `kind: "quick-resurrection"`, `hpRule: "one-all-sections"`, `mpRule: "unchanged"`, `clearsDead: true`, `clearsEffects: "all-sw25-effects"`, `soulscarRoll: true`, `soulscarBonus: 10`, `requiresDead: true`, `castTimeMinutes: 0`, `corpseMaxAgeHours: null`, `consentMode: "player-or-gm"`, `targetState: "corpse"`, `excludedTypes: ["undead", "construct", "magitech", "fairy", "daemon"]`, `permittedTypes: ["humanoid", "barbarous", "animal", "plant", "mythical beast"]`, `memoryRecovery: false`, `temporarySoulscars: 0`.
    - Reincarnation: `kind: "reincarnation"`, `hpRule: "none"`, `mpRule: "unchanged"`, `clearsDead: false`, `clearsEffects: false`, `soulscarRoll: false`, `soulscarBonus: 0`, `requiresDead: true`, `castTimeMinutes: 60`, `corpseMaxAgeHours: 24`, `consentMode: "none"`, `targetState: "corpse"`, empty type lists, `memoryRecovery: true`, `temporarySoulscars: 0`.
    - Revenant Curse: `kind: "revenant-curse"`, `hpRule: "none"`, `mpRule: "unchanged"`, `clearsDead: false`, `clearsEffects: false`, `soulscarRoll: false`, `soulscarBonus: 0`, `requiresDead: false`, `castTimeMinutes: 0`, `corpseMaxAgeHours: null`, `consentMode: "none"`, `targetState: "living"`, empty type lists, `memoryRecovery: false`, `temporarySoulscars: 5`.
  - Correct the map's Awaken `text` from “below 0” to “at 0 or below”, and note the correction is to the review corpus only.
  - Update the audit report's M22 mechanic-table row (the generator's `ruleRefs` source) with CR I pp. 102, 110, 184–186, 232; CR II p. 135; CR III pp. 143–144, 147; and Monstrous Lore pp. 42, 133. Update the review-ledger M22 rows with the same citations, notes, and `rule-validated` state; keep genuine other-family rows unchanged. Keep cards/effects limited to mechanical statements and citations.
- [ ] **Step 4: Implement the parser changes.** Add `corpse` to `SPELL_TARGET_LABELS` and `parseSpellTarget`. Extend `parseSpellRange` to return `{ kind: "caster" }` and `{ kind: "touch" }` without changing numeric shape; ensure `module/zones/zone-notices.mjs` treats any range without numeric `areas` as no automatic reach restriction. Update JSDoc and any affected callers.
- [ ] **Step 5: Regenerate and verify.** Run `node external-scripts/generate-spell-mechanics-catalog.mjs`, then `node external-scripts/snapshot-spell-mechanics-integrity.mjs`, then the focused tests. Expected: all pass, M22 has 6 bindings, false positives have none, and unrelated bindings/counts are retained.

### Task 2: Add the Persistent Manual Death State and Wire Death Check/Sheet Controls

**Files:**
- Create: `module/rules/death-state.mjs`
- Modify: `template.json`, `module/rules/death-check.mjs`, `module/actor/actor-sheet.mjs`, `module/actor/monster-sheet.mjs`, `templates/actor/character-sheet.hbs`, `templates/actor/monster-sheet.hbs`
- Modify tests: `scripts/death-state.test.mjs`, `scripts/spell-cast.test.mjs` (death-check assertions if already there)

**Interfaces:**
- Consumes: existing Death Check flow and sheet HP panels.
- Produces: `isSw25Dead(actor)`, `deadStatePatch(dead)`, and `setSw25Dead(actor, dead)`; character/monster `system.dead` defaults to `false`; failed Death Check persists `true`; sheet actions `[data-action="toggle-dead"]` set/revert it manually.

- [ ] **Step 1: Add failing death-state tests.** Assert character and monster templates include `dead: false`; legacy actors without the field read as not dead; `setSw25Dead(actor, true/false)` writes `system.dead` with a boolean; manual set/revert survives unrelated HP updates; a failed `rollDeathCheck` writes `system.dead: true`; success and automatic success do not set dead (automatic restores HP 1 and keeps dead false); an actor already marked dead refuses a new Death Check without rolling; ordinary HP healing above 0 leaves `system.dead` unchanged; `syncSw25DefeatedStatus` remains HP/section-driven and is not replaced by the dead flag.
- [ ] **Step 2: Run focused tests.** Run `node scripts/death-state.test.mjs`. Expected: RED for missing field/helpers and unwired Death Check/sheet behavior.
- [ ] **Step 3: Implement the pure state helpers and Death Check integration.** Add `dead: false` to the character and monster Actor templates. Implement `module/rules/death-state.mjs` with `isSw25Dead` (absent/null false), `deadStatePatch`, and `setSw25Dead` (validates actor and boolean; uses `actor.update`). In `rollDeathCheck`, refuse when `isSw25Dead(actor)` is true; on outcome `failure`, persist `system.dead: true`; do not clear it on ordinary successes, and keep it false on automatic success.
- [ ] **Step 4: Add manual sheet controls.** Render the dead state in the character/monster HP area and add an action button/checkbox with `data-action="toggle-dead"`. Wire the handler in `actor-sheet.mjs` and `monster-sheet.mjs` to call `setSw25Dead(actor, !isSw25Dead(actor))`. Do not route this through native status effects or `sw25Effect`; do not auto-clear it on HP changes.
- [ ] **Step 5: Rerun the focused tests.** Expected: all persistence, manual toggle, Death Check, and separation tests pass with existing HP/defeated behavior unchanged.

### Task 3: Add the Simplified `system.revival` Effect Payload

**Files:**
- Create: `module/effects/revival-marker.mjs`
- Modify: `module/effects/effect-model.mjs`, `module/effects/effect-repair.mjs`, `module/effects/effect-service.mjs`, `module/effects/effect-relay.mjs`
- Modify tests: `scripts/effects-schema.test.mjs`, `scripts/effects-effect-model.test.mjs`, `scripts/effects-relay.test.mjs`, `scripts/spell-revival.test.mjs`

**Interfaces:**
- Consumes: the existing optional-payload pattern used by `trigger`, `restriction`, `concealment`, and `equipmentEnchantment`.
- Produces: an optional `system.revival` payload normalized by `normalizeSw25RevivalMarker` and read by `readSw25RevivalMarker`; only `{ kind: "dark-soul", casterUuid }` and `{ kind: "revenant-curse", casterUuid, temporarySoulscars: 5 }` are valid; apply via EffectService and relay allowlist; no stage transitions, refresh extensions, duration-engine changes, or UI actions.

- [ ] **Step 1: Add failing effect-payload tests.** Assert legacy effects without `revival` stay valid and normalize to `null`; valid Dark Soul and Revenant Curse payloads round-trip; Revenant Curse requires `temporarySoulscars === 5`; unknown keys, non-string/blank `casterUuid`, unknown kinds, wrong/no temporary Soulscar count, or malformed values are rejected by EffectService with no write; `readSw25RevivalMarker`/kind predicates identify both markers; the relay forwards `revival` on apply while preserving GM-authoritative handling for non-GM requesters; no refresh transition operation exists for `revival`.
- [ ] **Step 2: Run focused effect tests.** Run `node scripts/effects-schema.test.mjs`, `node scripts/effects-effect-model.test.mjs`, and `node scripts/effects-relay.test.mjs`. Expected: RED for the missing field/validation.
- [ ] **Step 3: Implement `module/effects/revival-marker.mjs`.** Export the closed kinds, exact allowed-key validation, `normalizeSw25RevivalMarker`, `readSw25RevivalMarker(effect)`, `isDarkSoulRevivalMarker(effect)`, and `isRevenantCurseRevivalMarker(effect)`. Keep all validation pure and side-effect free. Do not implement stages, transitions, or stage-advance helpers.
- [ ] **Step 4: Extend the effect model, service, and relay allowlist.** Add optional `revival` to the `sw25Effect` schema/normalizer/repair as `null` when absent. Validate the apply payload before any write and persist the normalized echo. Add `"revival"` to the relay's application allowlist. Do not add a new effect operation, refresh field, or direct document write.
- [ ] **Step 5: Rerun the effect suites.** Expected: all payload validation, legacy compatibility, and relay authorization tests pass with existing effect payload behavior unchanged.

### Task 4: Implement Pure M22 Rule Calculations

**Files:**
- Create: `module/rules/spell-revival.mjs`
- Modify: `scripts/spell-revival.test.mjs`

**Interfaces:**
- Consumes: the reviewed M22 bindings from Task 1, `isSw25Dead`, existing pure helpers (`sw25CreatureTypeMatches`, resource accessors, condition readers, `effectRecordedSuccessValue`).
- Produces: pure, Foundry-mockable functions used by all later tasks; no document writes, dialogs, or rolls in this module.

- [ ] **Step 1: Add failing pure-rule tests.** Cover:
  - `sw25RevivalProfile(spell)` returns the six validated profiles, returns `null` for `auto`/missing/unknown/malformed M22 bindings, and returns `null` for false-positive/removed rows.
  - `revivalWritePlan(profile, actor)` yields full HP/MP + clear-dead for Resurrection; HP 1 on character/all monster sections + preserved MP + clear-dead + full effect cleanup for Quick; no writes for Reincarnation/Revenant Curse; Awaken HP only at ≤0; Dark Soul HP only at <0.
  - `soulscarModifierParts({ daysSinceDeath, quickResurrection })` yields `max(0, days − 3)` plus `+10` only for Quick, including days 0–3 and negative inputs clamped to 0.
  - `resolveSoulscarGain({ diceTotal, currentSoulscars, daysSinceDeath, quickResurrection, runefolk })` computes `total = diceTotal + currentSoulscars + max(0, days − 3) + (quickResurrection ? 10 : 0)`, applies thresholds at totals ≤16/17–18/19–20/21+, persists `current + gained` as `newTotal`, returns `exempt: true` with no roll for Runefolk, and sets the manual-Revenant warning/exception flag at `newTotal >= 5`.
  - `reincarnationMemoryAge(successValue)` returns `null` (never naturally) for ≤25, 30 for 26–27, 20 for 28–29, 10 for 30–31, and 5 for 32+.
  - `quickResurrectionEligibility({ actor, confirmedType })` blocks all five excluded types, accepts explicit permitted types when no `monsterType` exists, and never silently treats an unknown/blank type as Humanoid.
  - `isRunefolkActor(actor)` detects the owned `race` Item normalized as Runefolk and returns false-safe/unknown when absent or ambiguous, requiring dialog confirmation later.
  - `awakenRecognizedState(actor)` reports modeled `asleep`/`unconscious`, HP ≤ 0, and native status aliases, while preserving `prone` as separate state; dead actors are excluded.
  - `resolveAwakenSleepContest({ castSuccessValue, sleepEffects })` compares the existing cast value with recorded sleep-effect Success Values only (strictly greater passes; ties fail), returns unresolved effects with no recorded Success Value, and never rolls or reads a caster skill.
  - `quickResurrectionCleanupEffectIds(actor)` returns all current target `sw25Effect` ids for authorized EffectService cleanup, without consulting stage/time data.
- [ ] **Step 2: Run the focused test.** Run `node scripts/spell-revival.test.mjs`. Expected: RED for the missing pure module/functions.
- [ ] **Step 3: Implement the pure module.** Keep the profile reader strict and closed: only a `rule-validated` M22 row with a recognized `kind` and valid param shapes produces a profile. Implement the calculations/predicates above only; keep all writes, rolling, effects, and UI out of this file. Export focused helpers so later tasks do not duplicate formulas or editorial text.
- [ ] **Step 4: Rerun the focused test.** Expected: all pure-rule assertions pass.

### Task 5: Add Pre-Cast M22 Inputs, Dead-State Validation, and Explicit Consent Before Cost

**Files:**
- Create: `module/rules/revival-flow.mjs`, `module/rules/revival-writer.mjs`, `module/apps/revival-dialogs.mjs`
- Modify: `module/rules/spell-cast.mjs`, `sw25.mjs` (writer relay initialization)
- Modify tests: `scripts/spell-revival.test.mjs`, `scripts/spell-cast.test.mjs`

**Interfaces:**
- Consumes: Task 4 profiles/predicates and the existing cast target flow (`declareSingleTarget`, `castTargetsFromTokens`, `dialogs`, pre-cost hooks).
- Produces: `declareRevivalCastStep({ caster, spell, targets, dialogs })`, `revivalInputs`, and `applyRevivalActorWrite(actor, patch)` (owner/GM direct or narrow GM relay); cancellation/rejection before MP with zero side effects.

- [ ] **Step 1: Add failing preflight tests.** Assert non-M22 casts are unaffected. For M22 casts assert:
  - Resurrection requires `system.dead === true`, days since death, organ/head-spine integrity confirmation, completed 1-hour cast confirmation, and explicit dead-PC decision.
  - Quick Resurrection requires `system.dead === true`, days since death, explicit player/GM decision, and valid type (or explicit GM type classification). It does not request MP values, MP checks, corpse confirmation beyond `system.dead`, or multi-section confirmation.
  - Reincarnation requires `system.dead === true`, hours since death <24, completed 1-hour cast confirmation, no prior resurrection, and no prior Reincarnation.
  - Awaken requires a modeled sleeping/stunned/unconscious state or an explicit GM override (dead targets blocked). Dark Soul accepts the normal `Character X` target list without an exactly-one-target requirement, opens no M22-specific dialog or input, and defers any per-target eligibility skip/resolution to that target's post-cast handling. Revenant Curse only validates a living (`!system.dead`) target and opens no M22-specific dialog or input.
  - Ordinary HP ≤ 0/unconsciousness without `system.dead` does not satisfy corpse targets or the Dead state, and a manually toggled dead state is respected.
  - A dialog result of `null`, close, cancel, timeout, or `Reject` returns `{ cancelled: true }` with no MP, no action flag, no roll, no effect, no death/resource write, and no chat card. `Accept` proceeds to the existing targets/check flow.
- [ ] **Step 2: Run focused tests.** Run `node scripts/spell-revival.test.mjs` and `node scripts/spell-cast.test.mjs`. Expected: RED for missing preflight integration.
- [ ] **Step 3: Implement ApplicationV2 dialogs.** In `module/apps/revival-dialogs.mjs`, implement the local dialogs with `foundry.applications.api.DialogV2` after checking the official v14 docs: Resurrection facts/consent, Quick facts/type/decision, Reincarnation facts/prior-life confirmations, and Awaken's only-if-unmodeled state override. Do not add a Dark Soul or Revenant Curse dialog. Buttons must be unambiguous and closing must yield `null`/`cancelled`, never acceptance. Keep the service/rule functions independent of ApplicationV2.
- [ ] **Step 4: Implement preflight orchestration and the authorized writer.** In `module/rules/revival-flow.mjs`, implement `declareRevivalCastStep`. Validate the selected target(s), read `sw25RevivalProfile`, validate dead/living facts and profile predicates, obtain consent where required through an injectable seam (default local DialogV2; for a remote owner use a narrow owner-request/ack helper or a clearly labeled active-GM decision, with no response = not accepted), and return structured `revivalInputs` without mutating documents. Dark Soul passes the normal target list through unchanged: do not validate a single target, count limits, or a special selector. Revenant Curse validates the living target normally. Scope consent/overrides so the GM cannot silently bypass unconditional type exclusions. In `module/rules/revival-writer.mjs`, implement `applyRevivalActorWrite(actor, patch)` for HP/MP/dead/Soulscar writes: owner/GM performs `actor.update`, otherwise request the active GM through the existing socket request/ack pattern; no timestamps or snapshots. Initialize its handler from `sw25.mjs`.
- [ ] **Step 5: Integrate before cost.** In `castSpellAsMajor`, after the resolved target list is available and before cost options/MP settlement, call `declareRevivalCastStep` only when an M22 profile exists. On cancellation/rejection return `{ cast: false, cancelled: true, mpSpent: 0 }`; carry `revivalInputs` forward on the result/local flow. Preserve the full normal multi-target list for `Character X` spells; do not replace or filter it through a M22-specific selector. Do not alter non-Major flows. Add a guard against the same spell entering the M22 path twice.
- [ ] **Step 6: Rerun focused tests.** Expected: all preflight/cancellation/consent/type tests pass and existing cast-cost/target tests remain green.

### Task 6: Implement Shared Soulscar Resolution and Resurrection/Quick Resurrection Outcomes

**Files:**
- Modify: `module/rules/revival-flow.mjs`, `module/rules/spell-cast.mjs`, `module/rules/resources.mjs`
- Modify tests: `scripts/spell-revival.test.mjs`, `scripts/spell-cast.test.mjs`, and the existing monster HP/write suite if needed

**Interfaces:**
- Consumes: Task 3 payloads, Task 4 calculations, Task 5 `revivalInputs`/writer, resolved `targetResults` after the cast check and resistance, and an injectable roll/effect-removal seam for tests.
- Produces: shared `resolveSoulscarForTarget` and `resolveRevivalConsequences`; automatic Soulscar roll/update; automatic Resurrection full resources/dead clear; automatic Quick HP 1, preserved MP, dead clear, and EffectService cleanup; manual-only boundary at 5+.

- [ ] **Step 1: Add failing outcome tests.** Assert:
  - A resisted target, failed cast, cancelled cast, or rejected dead PC triggers no Soulscar roll, no HP/MP/dead change, no effect cleanup, and no outcome card.
  - Resurrection on a successful, non-resisted target below 5 rolls `2d6 + current + max(0, days − 3)`, updates `system.soulscars`, and posts a card showing dice, modifiers, total, gained, new total, and CR I p. 186. It sets character HP/MP to effective maxima (monster section HP to maxima), clears `system.dead`, leaves effects untouched, and does not add manifestation text. Runefolk performs no roll and gains none, with the last-year memory reminder. Reaching/exceeding 5 updates Soulscars only, skips HP/MP/dead writes, and warns for manual Revenant.
  - Quick Resurrection uses the same resolution with +10. Below 5 it writes HP 1 (character or every section), clears `system.dead`, does not write/check MP at all, and removes every target `sw25Effect` through the authorized EffectService/relay path. At 5+ it updates Soulscars only, skips HP/dead/cleanup, leaves Actor transformation manual, and warns about Revenant max HP/priority attack/Regeneration 3/final destruction. It does not import Resurrection's memory-loss clause.
  - Runefolk Quick Resurrection still restores HP 1/clears dead under the normal path but takes no Soulscar roll.
- [ ] **Step 2: Run focused tests.** Run `node scripts/spell-revival.test.mjs` and `node scripts/spell-cast.test.mjs`. Expected: RED for missing Soulscar/outcome logic.
- [ ] **Step 3: Implement shared Soulscar resolution.** Add one roll/update helper used by both spells: roll 2d6 through the existing `Roll` abstraction, compute modifiers from Task 4, update only canonical `system.soulscars` through `applyRevivalActorWrite`, and return a complete outcome record. Do not write a total when the actor cannot persist it; report that in the card instead.
- [ ] **Step 4: Implement the resurrection writes.** Use shared helpers for character effective HP/MP maxima and monster section HP. For Resurrection below 5, write full HP/MP and `system.dead: false` in one authorized update where possible; do not clean effects. For Quick below 5, write HP 1/`system.dead: false` without touching MP, then remove all current target `sw25Effect` ids through EffectService/relay (GM-authorized), recording removal failures on the card. Skip the whole ordinary write/cleanup set at 5+.
- [ ] **Step 5: Integrate consequences and the outcome card.** Extend the post-cast consequence call with `revivalInputs` and the resolved cast success context. Only run M22 consequences after a successful cast and only for non-resisted targets. Post a dedicated escaped HTML card for the outcome; include Runefolk/Revenant/manual-aftermath reminders and no editorial/manifestation content.
- [ ] **Step 6: Rerun focused tests.** Expected: all Soulscar thresholds, Runefolk, Resurrection full restore/dead clear, Quick HP 1/all-sections/MP preservation/cleanup/5+ boundary, and authorization tests pass with existing cast flows unchanged.

### Task 7: Implement Awaken's Guided Outcome Using the Existing Cast Success Value

**Files:**
- Modify: `module/rules/revival-flow.mjs`, `module/rules/spell-cast.mjs`, `module/apps/revival-dialogs.mjs`
- Modify tests: `scripts/spell-revival.test.mjs`, `scripts/spell-cast.test.mjs`

**Interfaces:**
- Consumes: Task 4 Awaken inputs/predicates/contest helper, existing cast `successValue`, modeled condition state, and EffectService removal.
- Produces: successful-awakening handling (HP ≤ 0 → 1, modeled condition removal, sleep contest against recorded effect Success Values, card facts) with no second roll and no dead-state clear.

- [ ] **Step 1: Add failing Awaken tests.** Assert:
  - Dead targets are blocked; if the target is awake and lacks a confirmed state, the cast is blocked before cost. A declared override permits the cast but is recorded on the card.
  - The consequence uses the cast's existing Success Value and performs no additional `Roll`/Spellcasting check. A recorded sleep effect is beaten only when `castSuccessValue > sleepSuccessValue`; a tie or lower value keeps the sleep effect and causes no HP change. A sleep effect with no recorded Success Value is not guessed: it stays in place and the card reports unresolved/manual resolution.
  - On non-resisted success, HP 0 and negative HP become 1; HP > 0 is unchanged. If a required sleep contest fails/unresolved, no HP change and no condition removal occur.
  - On success, only modeled `asleep`/`unconscious` `sw25Effect` documents are removed through EffectService/relay; `prone` remains; native statuses are not written; the card states HP, removed/kept effects, contest value comparison, immediate-action reminder, and prone reminder. No turn/action flag is set and `system.dead` is not changed.
- [ ] **Step 2: Run focused tests.** Run `node scripts/spell-revival.test.mjs` and `node scripts/spell-cast.test.mjs`. Expected: RED.
- [ ] **Step 3: Implement the Awaken consequence flow.** Add the outcome handler to `revival-flow.mjs`. Read the existing cast Success Value; use the Task 4 contest helper against modeled sleep effects' recorded Success Values; never roll again. Use the authorized actor writer for HP and EffectService removal for modeled conditions. Keep the state-override dialog only for unmodeled preconditions; the contest/result itself needs no extra dialog.
- [ ] **Step 4: Integrate and rerun tests.** Call the Awaken handler from the shared post-cast consequence step, pass the actual cast Success Value through, and assert the card keeps “can act immediately” as an advisory. Expected: all Awaken tests pass and other M22 outcomes remain unchanged.

### Task 8: Implement Dark Soul's HP Rule and Temporary Effect

**Files:**
- Modify: `module/rules/revival-flow.mjs`, `module/rules/spell-cast.mjs` (context/payload transport), `module/effects/effect-model.mjs`/service integration as needed
- Modify tests: `scripts/spell-revival.test.mjs`, `scripts/spell-cast.test.mjs`, `scripts/effects-schema.test.mjs`

**Interfaces:**
- Consumes: Task 3 payload model, Task 4 HP predicate/plan, and the normal multi-target cast/resistance/effect/duration path.
- Produces: a normal temporary `sw25Effect` with `revival.kind === "dark-soul"` and mechanical information for each eligible non-resisted target; HP strictly below 0 → 1 per target; no M22-specific selector, target-count restriction, dialog, action, condition, turn automation, or duration exception.

- [ ] **Step 1: Add failing Dark Soul tests.** Assert:
  - Dark Soul accepts the normal `Character X` multi-target list without a M22-specific selector or single-target validation. There is no M22-specific preflight dialog/input, effects-tab action, end-of-turn action, or chat action for Dark Soul.
  - Each selected target is resolved independently: a dead/ineligible target is skipped for that target only without blocking other valid targets; resistance Neg uses the existing per-target flow and a resisted target gets no marker and no HP change.
  - On non-resisted success for each target, HP < 0 becomes 1, HP 0 stays 0, HP > 0 stays unchanged, `system.dead` remains false, and no `dominated`/`charmed` or other condition is applied.
  - A cast with several valid targets creates one normal temporary effect per non-resisted target using the standard spell effect path and normal duration; each effect carries `{ kind: "dark-soul", casterUuid }` plus mechanical info and remains subject to normal duration processing (no new engine exception or special removal handler).
  - The card reports per-target results and states the table-controlled turn reminders (target acts immediately; caster declares the action using the target's abilities; endangering the target is forbidden; target wakes at end of its turn) without forcing a turn, token move, action, or condition.
- [ ] **Step 2: Run focused tests.** Run `node scripts/spell-revival.test.mjs` and `node scripts/spell-cast.test.mjs`. Expected: RED.
- [ ] **Step 3: Apply the per-target HP rule and create the effects.** In the shared post-cast consequence flow, handle Dark Soul per successful non-resisted target: write HP 1 when strictly below 0 through `applyRevivalActorWrite` for that target; pass the validated `revival` payload/mechanical info into the normal cast-effect context so the standard persistent effect path creates the target's effect with normal duration. Reuse the normal target list and per-target resistance results; do not add a selector or filter targets before the standard flow. Do not alter `effects-tab`, `effects-tab-ui`, or `duration-engine`.
- [ ] **Step 4: Rerun focused suites.** Run `node scripts/spell-revival.test.mjs`, `node scripts/spell-cast.test.mjs`, and `node scripts/effects-duration-engine.test.mjs` (existing normal-duration behavior only). Expected: all single- and multi-target Dark Soul and unchanged generic effect/duration tests pass.

### Task 9: Implement Reincarnation's Success-Value Outcome Card

**Files:**
- Modify: `module/rules/revival-flow.mjs`, `module/rules/spell-cast.mjs`, `module/apps/revival-dialogs.mjs` (preflight prior-life confirmations)
- Modify tests: `scripts/spell-revival.test.mjs`, `scripts/spell-cast.test.mjs`

**Interfaces:**
- Consumes: Task 4 memory-age/pure predicates and Task 5 Reincarnation inputs.
- Produces: rejection of invalid dead/age/prior-state cases before cost, normal Neg resistance, and a success card showing the recovery age with no Actor/resource/dead-state/effect changes and no Soulscars.

- [ ] **Step 1: Add failing Reincarnation tests.** Assert preflight blocks `system.dead !== true`, 24 hours or more, missing 1-hour completion, confirmed prior resurrection, and confirmed prior Reincarnation. A resisted target gets no outcome card/effect. On success, Success Values 25/26/27/28/30/32 produce never/30/30/20/10/5 respectively. No Soulscar roll or counter update occurs; no persistent marker is created; dead state, HP/MP, effects, and Actor remain unchanged; no child Actor is created or modified; the card includes the 7-day narrative reminder and manual ability/level/Combat-Feat/memory boundary.
- [ ] **Step 2: Run focused tests.** Expected: RED.
- [ ] **Step 3: Implement the outcome handler.** Add the Reincarnation branch to `revival-flow.mjs`: use the actual cast Success Value already produced by the cast flow (never fabricate or roll one), resolve the memory age, and post the escaped outcome card after successful non-resisted resolution. Keep the “cannot repeat Reincarnation / other spells may still revive” reading explicit in the card.
- [ ] **Step 4: Integrate and rerun tests.** Run `node scripts/spell-revival.test.mjs` and `node scripts/spell-cast.test.mjs`. Expected: all Reincarnation cases pass and other M22 branches remain unchanged.

### Task 10: Implement Revenant Curse as a Normal-Duration Effect and General `[Remove Curse]` Support

**Files:**
- Modify: `reports/sw25-taka/2026-11-28-spell-mechanics-map.json`, `reports/sw25-taka/2026-11-28-spell-mechanics-review-ledger.json` (Remove Curse M13 promotion and Revenant Curse M05 inert note)
- Regenerate: catalogue/bindings/integrity fixture
- Modify: `module/rules/spell-removal.mjs` (general Curse binding, declaration, and authorized resolution path), `module/rules/revival-flow.mjs`, `module/rules/spell-cast.mjs`
- Modify tests: `scripts/spell-revival.test.mjs`, `scripts/spell-cast.test.mjs`, `scripts/spell-removal.test.mjs`, `scripts/effect-cancellation.test.mjs`, `scripts/effect-cancellation-service.test.mjs`

**Interfaces:**
- Consumes: Task 3 effect payload, Task 5 cast hooks/writer, and EffectService/GM relay.
- Produces: a normal 1-day Curse effect carrying `{ kind: "revenant-curse", casterUuid, temporarySoulscars: 5 }` and mechanical info; no state machine/transition actions/duration-engine guard; general `[Remove Curse]` support for eligible Curse-type `sw25Effect` documents through EffectService, not gated by the M22 payload. Dispel Magic, Wordbreak, and other M13 bindings continue to reject Curse.

- [ ] **Step 1: Add failing tests.** Assert:
  - Revenant Curse requires a living (`!system.dead`) target; a resisted cast creates no effect; a non-resisted cast creates a normal 1-day-duration Curse effect with the declared payload; temporary 5 are not written to `system.soulscars`; the duration engine has no Revenant-Curse-specific exception and no effect action/transition handler exists.
  - No stage/state machine, `Death within duration` action, `One day elapsed` action, permanent endpoint, or automatic Actor/stats/token/condition change exists. Transformation, permanence, orders, and sheet reversion are explicitly manual.
  - Remove Curse's M13 row is promoted with the explicit `removeCurse: true` parameter. `sw25SpellRemovalBinding` exposes general Curse scope only for this reviewed Remove Curse binding; all other M13 bindings still strip/reject Curse, and Dispel/Wordbreak remain unable to remove it.
  - Remove Curse can declare an eligible Curse-type `sw25Effect` whether or not it carries `system.revival`; test both an M22 Revenant Curse marker and a separate ordinary Curse effect. Do not create test requirements for item curses or automate other curses' narrative consequences.
  - A declared Curse is resolved through the normal cast check and printed Neg resistance; on successful casting (target fails resistance), the selected effect is removed through EffectService/relay. For Revenant Curse, its temporary 5 disappear with the effect and pre-existing `system.soulscars` remain unchanged. A missing eligible Curse effect blocks before cost, and closing/cancelling declaration spends no MP.
- [ ] **Step 2: Run focused tests.** Run `node scripts/spell-revival.test.mjs`, `node scripts/spell-cast.test.mjs`, `node scripts/spell-removal.test.mjs`, `node scripts/effect-cancellation.test.mjs`, and `node scripts/effect-cancellation-service.test.mjs`. Expected: RED.
- [ ] **Step 3: Promote the general Remove Curse binding.** In the map/ledger, promote the M13 row for Remove Curse with `{ effectTypes: ["curse"], contested: false, scope: "one", removeCurse: true }` and CR I pp. 174/236 citations. Keep `removeCurse: true` as the explicit authorization discriminator; do not make `curse` available to any other M13 row or the generic removal path. Leave Revenant Curse's auto M05 `cursed` row inert and explicitly record that it drives no condition application. Run the generator and snapshot.
- [ ] **Step 4: Extend the existing spell-removal infrastructure.** In `module/rules/spell-removal.mjs`, preserve `sw25SpellRemovalBinding`'s current Curse exclusion for all ordinary M13 bindings. For the one promoted Remove Curse binding, return a distinct `removeCurse: true` contract and enumerate eligible Curse-type `sw25Effect` candidates with the existing visibility and pre-roll declaration patterns, without requiring the M22 revival payload. Resolve the selected target/effect after the normal cast check and printed Neg resistance, then remove it through an authorized EffectService/relay `remove` operation; do not relax `effectCancellationEligibility`, `isCurseEffect`, Dispel Magic, Wordbreak, or ordinary M13 cancellation. If no eligible Curse exists, block before cost; if multiple exist, use the existing single-effect declaration pattern. Add no item-curse handling or narrative automation for other curses.
- [ ] **Step 5: Keep Revenant Curse on the standard effect path.** Create the Revenant Curse effect for non-resisted targets with its normal 1-day duration, `effectType: "curse"`, validated `revival` payload (`temporarySoulscars: 5`), and mechanical info. Do not add effects-tab/chat actions, duration-engine guards, transition handling, or Remove Curse logic conditioned on that payload.
- [ ] **Step 6: Rerun all focused suites.** Expected: Revenant Curse effect creation/temporary-Soulscar separation, general Curse declaration/removal, EffectService authorization, generic Dispel/Wordbreak/M13 Curse exclusion, and cast cancellation tests pass.

### Task 11: End-to-End Integration, Verification, and M22 Closure Records

**Files:**
- Modify: `module/rules/spell-cast.mjs` for final shared integration if any task left a local seam
- Confirm: `package.json` lists `scripts/spell-revival.test.mjs` and `scripts/death-state.test.mjs` in `check` (added in Task 1)
- Create: `reports/sw25-taka/2027-01-01-m22-family-closure.md`
- Modify: `reports/sw25-taka/2027-01-01-m22-revive-family-review.md`, `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md`
- Test: new and modified suites, then `npm run check`

**Interfaces:**
- Consumes: all previous tasks and the reviewed catalogue artifacts.
- Produces: evidence that all six M22 spells are guided and tested, the persistent dead state and automatic resource/effect outcomes work, six false positives are inert/removed, generated artifacts are synchronized, and the closure report/master plan state automated versus manual boundaries.

- [ ] **Step 1: Add final integration assertions.** Exercise each of the six valid spells through the major cast flow with mock globals/dialogs, including a failed Death Check + manual dead toggle, a rejected/cancelled dead PC, Resurrection full HP/MP + dead clear, Quick MP preservation/HP 1/dead clear/EffectService cleanup at the 5-Soulscar threshold, Dark Soul with several selected Characters and mixed eligibility/resistance/HP results, Awaken using the existing cast Success Value against a sleep Success Value, Reincarnation at 24 hours, and Remove Curse against both an active Revenant Curse effect and an ordinary Curse-type `sw25Effect` without the M22 payload. Assert false-positive spells cast without any M22 profile, effect payload, death write, Soulscar roll, or M22 outcome card. Assert no automatic `Actor.create`, transformation, native status condition write, second Spellcasting/contest roll, end-of-turn/transition action, item-curse handling, or generic Dispel/Wordbreak/M13 Curse removal occurs.
- [ ] **Step 2: Run focused suites and `npm run check`.** Run at least `node scripts/death-state.test.mjs`, `node scripts/spell-revival.test.mjs`, `node scripts/spell-data.test.mjs`, `node scripts/spell-mechanics-catalog.test.mjs`, `node scripts/spell-cast.test.mjs`, `node scripts/effects-schema.test.mjs`, `node scripts/effects-effect-model.test.mjs`, `node scripts/effects-relay.test.mjs`, `node scripts/effects-duration-engine.test.mjs`, `node scripts/spell-removal.test.mjs`, `node scripts/effect-cancellation.test.mjs`, `node scripts/effect-cancellation-service.test.mjs`, and then `npm run check`. Expected: all exit 0.
- [ ] **Step 3: Perform live Foundry validation if the test environment is available.** Using the standard hidden test world `kkk` launch/CDP flow, create temporary test Actors/Items only, verify a failed Death Check marks persistent dead, the manual sheet toggle, Resurrection HP/MP/dead result, Quick MP preservation/HP 1/effect cleanup, the Soulscar update and 5-warning, Dark Soul across multiple selected Characters with independent outcomes and no special selector, Awaken's existing-SV contest, and Remove Curse against both Revenant Curse and an ordinary Curse effect. Delete only test-created data through authorized APIs, stop Foundry, and do not deploy or alter external modules. If live validation is not possible, record that unit/integration coverage is the evidence and identify the remaining UI risk.
- [ ] **Step 4: Write the closure report.** In `reports/sw25-taka/2027-01-01-m22-family-closure.md`, record delivered automation, manual/GM boundaries, the six excluded false positives, exact printed citations, the adopted decisions/assumptions for ambiguous clauses, tests run, and any live-validation limits. Do not claim printed rules that were not verified and do not reproduce editorial content.
- [ ] **Step 5: Update the review report and master plan.** Mark M22's implementation status in `reports/sw25-taka/2027-01-01-m22-revive-family-review.md` and update the M22 line/revision log in `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md` with what shipped and what remains intentionally manual. Verify generated files match the ledger and no report was created inside the module.
