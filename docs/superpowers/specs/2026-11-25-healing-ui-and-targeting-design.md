# Healing UI and Targeting Corrections — Design (short)

**Date:** 2026-11-25
**Origin:** follow-ups from the Immortal Image resolution review (styling minor 7, overhealing minor 4, and the single-target gap the reviewer flagged as review-focus area 7).
**Status:** approved approach (dialog) — pending design approval.

## Intent and why

Three corrections from the final review of T5.7 P1:

1. **Healing card styling** — the Immortal Image healing card and the "X Recovers" result cards use legacy plain-paragraph markup, while attack/spell cards share a finished `.sw25-damage-card` visual language (label / big value / hint / expandable breakdown, toggle wired globally in `sw25.mjs` L459 via `[data-target]`).
2. **Overhealing** — applying healing to an actor whose current HP exceeds its effective maximum *reduces* its HP and reports a negative amount (`Math.min(maximum, current + amount)` in both `applySpellHealing` and `applyRecovery`).
3. **Single-target targeting** — `castSpellTargetList` ignores `spell.system.target`: every selected token becomes a target, so a "1 Character" spell cast with several tokens selected applies to all of them, and a `Self` spell applies to the selection instead of the caster.

## Goals

1. Both the healing roll card and both "X Recovers" result cards (`spell-healing.mjs` **and** `recovery-items.mjs`) adopt the `.sw25-damage-card` markup: `.sw25-damage-stat.sw25-damage-result` with `sw25-damage-result-label/value/hint` and an expandable `sw25-damage-stat-detail` breakdown (Power Table, Magic Power, Casting SV record, final total — recovery: resource, recovered amount, `next/max` or section). CSS is **reused, not duplicated**: no new stylesheet block; `sw25-spell-healing` remains a marker class (same precedent as `sw25-spell-damage`, which also carries no rules). The cast card's `.sw25-spell-healing-action` / `.sw25-spell-healing-note` get completed rules beside `.sw25-spell-damage-action` (`styles/sw25.css` ~L2801). `.sw25-apply-healing` stays as the counterpart of `.sw25-apply-damage` (neither has a direct rule).
2. Both healing appliers clamp with `next = Math.max(current, Math.min(maximum, current + amount))`: HP is never reduced, `recovered` is never negative, and the card reports the real change (0 when already at/above the effective maximum). The monster branch is already additive and stays untouched.
3. `castSpellTargetList` consults `spell.system.target`:
   - Single-creature labels (`character`, `character-x`, `entire-character`, `object`, `touch`) with **more than one** selected token open the registered `TargetSelectionDialog` (radio, exactly-one convention from `attack-resolution.mjs`) listing the selected tokens; **cancel aborts the cast before the MP cost**. Without a registered dialog (headless), the fallback is the first selected target + a warning, so the exactly-one invariant never depends on the UI.
   - `target: "caster"` always resolves to `[actor]`, ignoring any selection.
   - Exactly one target flows on: resistance resolution, effects, healing buttons — unchanged.
   - Targets are resolved **before** `deductCastMP` (Dispel's existing declaration-before-cost convention); a cancelled pick returns `{ cast:false, cancelled:true, mpSpent:0 }`.
   - Untouched: `target: "spell"` (Dispel multi-owner scan), area targets (`{type:"area",…}`), Double Stomp and Regeneration special paths, the resistance engine, area `selection`/`maxTargets` enforcement.

## Non-goals / anti-goals

- No fellow/NPC token pre-filtering; no Roll-Damage-fallback hardening (explicitly out of scope).
- No area-selection rule changes, no i18n, no compendium/data changes.
- No commits, pushes or deploys; the parallel session's files (`module/importer/sw25-importer.mjs`, `scripts/class-feature-import.test.mjs`) are preserved untouched.

## Approaches considered

- **Targeting:** (A) pick dialog — **picked**: explicit, reuses the established exactly-one convention, cancels before cost, UI-independent invariant via the no-UI fallback; (B) silent first-selected — rejected: silently discards the player's other selections; (C) abort with warning — rejected: most friction for a rare mistake.
- **Styling:** (A) reuse `.sw25-damage-card` classes — **picked**: identical visuals for free, no duplicated rules; (B) a new `.sw25-healing-card` CSS block — rejected: ~70 duplicated rules that would drift.
- **Overhealing:** (A) fix both `applySpellHealing` and `applyRecovery` — **picked**: same defect, same "healing never reduces" principle, and the recovery card is in scope 1 anyway; (B) spell-healing only — rejected: leaves the identical defect one screen away.

## Constraints

- Foundry v14 APIs only; rules layer stays UI-independent (dialog reached through the `target-selection.mjs` registry; a `dialogs.selectSingleTarget` injection point mirrors `askOptional`/`declareEffect` for tests).
- Existing Actor/Item data untouched; no schema changes.

## Test plan (each RED→GREEN)

- `scripts/spell-healing.test.mjs`: new card markup asserts (damage-card structure, breakdown items, final healing); overheal case (55/44 + 12 → stays 55, card reports 0); fumble card unchanged behaviour.
- `scripts/recovery-items.test.mjs`: overheal case (HP and MP resource) + new card markup asserts.
- `scripts/spell-cast.test.mjs`: fixtures of cases 8, 9, 10b, 10c and 11 (`venomMark`, `frostWave`, `fortitudeWave`, `charm`) become legitimate multi-target spells (`target: { type:"area", …, selection:"all" }` with matching metadata) so their per-target resistance coverage survives; NEW cases: clamp dialog resolves one of two selected (one `targetResults` entry), cancel → cancelled + MP intact, no-UI fallback (first target + warn), `Self` override (enemy selected → effect lands on the caster only).
- `scripts/spell-cast-connection.test.mjs`: source assertions for the clamp wiring, if the file's convention requires it.
- `npm run check` (the parallel session's suite may transiently fail mid-TDD — documented, not ours; our suites also run individually).

## Live validation (Foundry v14, world `kkk`)

Same discipline as T5.7 Task 6: back up + temporarily sync the changed files into FoundryPortable, then: cast Immortal Image with two tokens targeted → pick dialog appears → pick one → new healing card renders (damage-card structure, expandable) → Apply → new recovery card; overheal case (actor HP above effective max → Apply → HP unchanged, "0 HP"); Self-spell with an enemy token targeted → effect on the caster only. Then restore the deployment byte-verified (`git hash-object`) and stop Foundry.

## Left to the builder

Exact detail-id scheme, exact hint/label wording, fixture metadata strings, CSS rule placement/order next to L2801, and which existing asserts need re-basing onto the new markup.
