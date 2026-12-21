# Phase 12 catch-up — GM numeric-modifier editor (M04 shape)

Date: 2026-12-21
Status: approved by the human partner (2026-12-21; approach picked in conversation: extend the existing Generic Effect configurator — no standalone creator)

## Intent

Deliver the documented Phase 12 catch-up item: the GM numeric-modifier editor
in the Effects configurator. Today the only sources of modifier effects are
the 33-spell cast registry and hand-authored raw writes (blocked by DEC-36);
the Generic Effect creator cannot produce a `system.changes` modifier. A GM
should be able to author an effect carrying numeric modifiers (Defense +2,
Accuracy −1, skill.all +1, …) through the supported write path.

## Goals

1. A "Numeric modifiers" section in the Generic Effect form: dynamic rows of
   `[destination select][signed integer value]` with add/remove; at least one
   row makes the effect carry `changes`.
2. Destinations offered: ONLY the ARITHMETIC entries of `EFFECT_TARGETS`
   (targets.mjs v4 — abilities, resistances, combat, resources) grouped by
   their catalog groups, plus `skill.all` and the `skill.<definitionKey>`
   family from the shared skill definitions. Reserved destinations
   (`special.*`, `condition.*`) are NOT offered: a change toward them is
   diagnosed and never applied (targets.mjs), so offering them would author
   inert effects.
3. Builder: `buildSw25GenericEffectConfiguration` accepts `modifierRows`
   (validated: known arithmetic destination + integer ≥ −999 ≤ 999… exact
   bound: any signed integer; non-integer or unknown → explicit per-row
   error, nothing built), mapping them to
   `changes: [{ key, type: "add", value }]` in the configured payload. No
   rows → the payload keeps today's shape (no `changes` field).
4. EffectService remains the sole writer; the builder output flows through
   the existing `applySw25ConfiguredEffect` path (GM authority).
5. Free integration: the effects inspector (v0.23.2) already renders
   `system.changes` as signed target labels; durations, stacking, Dispel
   Magic/Wordbreak and the Phase 8 removal flows operate on the same
   document unchanged.
6. Tests: headless helper suites (row validation, mapping, reserved/unknown
   rejection, empty-shape preservation) + UI suite (render, add/remove rows,
   submit produces the applied payload) registered in `npm run check`.

## Non-goals

- No editing of EXISTING effects' changes (creation only; inspection/repair
  stays as shipped).
- No `special.*`/`condition.*` authoring (reserved treatments land with
  their dedicated blocks).
- No change to the M04 binding-driven riders (spell-riders remain
  binding-first; this editor is a GM manual surface, clearly distinct).
- No change to Damage Vulnerability or the trigger editor beyond shared form
  plumbing.

## Constraints

- Reuse `EFFECT_TARGETS`/`resolveSw25EffectTargetKey` (targets.mjs) as the
  only destination authority; never a parallel list.
- Reuse `buildSw25ConfiguredEffect` + `applySw25ConfiguredEffect`
  (configured-effect.mjs) — no second validation or lifecycle.
- UI-independent logic stays in `effect-configurator.mjs`; `ui/effects.mjs`
  (EffectsApp, HandlebarsApplicationV2) owns presentation only.
- Headless-safe: helpers never require Foundry globals (established seam
  pattern); TDD; no commits without authorization; PowerShell-only shell.
