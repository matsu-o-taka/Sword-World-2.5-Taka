# Immortal Image — manual-healing flow (T5.7 P1) — Design

**Date:** 2026-11-25 · **Status:** approved by user
**Source of truth:** `reports/instant-x-immediate-effect-coverage-audit.md` §5 P1; *Abyss Breaker* p. 24 (verified verbatim during the audit).
**Scope:** Immortal Image only. No compendium data changes, no other spells, no commit/push/deploy.

## Intent and why

The audit established that Immortal Image ("Heals the targets for Power 40 + Magic Power HP… +4 to Fortitude, Willpower, and Death Checks for the next 10 seconds (1 round)… Undead, Constructs, and Magitech characters may be healed as well", Abyss Breaker p. 24) is the only Instant/X spell whose existing generic path is actively wrong: the cast card renders a **damage** card/button for a healing spell. This change replaces that behavior with a manual-healing flow following the two established precedents.

## Verified facts the design rests on

- Pack data (read-only scan): `hasPowerTable: true`, `critical: 0`, `resistance: null`, `powerTable: {3:4, 4:5, 5:6, 6:7, 7:9, 8:10, 9:11, 10:11, 11:12, 12:13}` — matches the printed row. No data changes needed.
- `postCastCard` (spell-cast.mjs L1475) renders the damage block only when `spell.system.hasPowerTable`; the healing block must suppress it.
- Resistance `null` (N/A) → all targets "affected"; no-target cast falls back to the **caster** (spell-cast.mjs L1746) → immediate components always resolve.
- Precedents: `recovery-items.mjs` (healing card shape, fumble → "nothing recovered", apply clamped to effective max), `damage-application.mjs` (button-carried target, selection dialog, GM socket relay, monster section HP + dialog).
- Shared machinery: `resolvePowerTableResult` (power-table.mjs), `resolveCriticalDamageChain` (critical-damage.mjs), `isCriticalFailure`/`naturalDiceTotal`/`isPowerTableCritical` (critical-failure.mjs), `spellDamageMagicPower` (spell-damage.mjs), `sw25EffectiveResourceMaximum` (effective-values.mjs).

## Approaches considered

1. **New `module/rules/spell-healing.mjs` mirroring the precedents** — chosen: keeps `spell-damage.mjs` damage-only; one self-contained module wires its own chat actions (the `recovery-items` pattern).
2. Extend `spell-damage.mjs` with a healing roller — rejected: muddies a damage-named file; the apply/relay side would still need a new home.
3. Reuse `recovery-items.mjs`'s apply flow — rejected: it resolves the receiver from the user's assigned character/selection, not from the cast's target, and has no GM relay.

## Decided design

- **`module/rules/spell-healing.mjs` (new)**
  - `rollSpellPowerTableHealing({ actor, spell, castingClass, successValue = null, targetActorUuid = null })`: same chain as `rollSpellPowerTableDamage` (2d6 → `isCriticalFailure` → fumble card "No HP is recovered"; else table value + Magic Power; `critical: 0` never continues). Posts an "Immortal Image Healing"-style card with a **Roll-step breakdown** and an **Apply Healing** button (no Half — resistance N/A) carrying `data-amount`, `data-actor-id` (target uuid), `data-caster-id`, `data-item-id`.
  - `applySpellHealing({ actor, amount })`: character → `system.hp.value` clamped to `sw25EffectiveResourceMaximum(actor, "hp")`; monster → combat-style section HP with the same section-selection dialog as damage; fellow/NPC (no HP data) → notice, nothing written; result chat card.
  - Target transport mirrors `requestDamage`: button-carried target uuid → else target-selection dialog → GM socket relay (`action: "apply-spell-healing"`) when the target is not owned.
  - `initializeSpellHealing()`: `renderChatMessageHTML` wiring for `roll-spell-healing` / `apply-spell-healing` + socket listener.
- **`module/rules/spell-cast.mjs`**
  - Handler: `["immortal image", ({ target }) => ({ kind: "manual-healing", targetUuid: target.uuid, targetName: target.name })]` in `INSTANT_X_IMMEDIATE_HANDLERS`.
  - `postCastCard`: `healingComponents` filter; when present, render target-specific **Roll Healing** buttons (`roll-spell-healing` with the same attribute contract as the damage button, including the authentic cast SV per DEC-6) and **skip the damage block**; note sentence: healing is rolled/applied from this card; the +4 Fortitude/Willpower/Death Checks (1 round) rider is tracked manually.
- **`sw25.mjs`**: import + `Hooks.once("ready", initializeSpellHealing)` (pattern of L197–200).

## Non-goals / anti-goals

- No automation for the +4 rider (persistent-changes workstream) or the enhancement branches (Power 70 / MP7-50 m) — manual by audit boundary.
- No creature-type gates (N/A resistance makes them moot for this spell).
- The damage path, EffectService, duration engine, and other spells are untouched.
- Anti-goal: automatic healing at cast time — the roll and application remain explicit player actions (the established immediate-layer contract: transient UI instructions).

## What's left to the builder

- Exact card CSS classes (reuse the existing `sw25-chat-card` / damage-card classes where sensible).
- Headless test mock setup following `scripts/spell-cast.test.mjs` patterns.
- Live CDP validation script placement in `temp/`.

## Validation plan

1. New/extended headless tests pass: `instant-x-immediate.test.mjs`, `spell-cast.test.mjs`, new `scripts/spell-healing.test.mjs`.
2. `npm run check` exit 0.
3. Live Foundry v14 pass (Portable, world `kkk`): cast Immortal Image, click Roll Healing, Apply, verify target HP increase on both GM and player-visible state; verify no damage button appears.
4. Record everything in `reports/instant-x-immortal-image-resolution-report.md`.
