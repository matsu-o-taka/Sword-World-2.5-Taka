# Phase 9 — Perception, mind, form: design (M16 concealment states, M18 reveal, M19 mind, M17 form)

**Date:** 2026-12-22
**Master plan:** `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md`, Phase 9 (M16 8, M17 41, M18 38, M19 14 = 100 bindings; dep: Phases 0-2, all landed).
**Status:** approved in conversation 2026-12-22 (approach A + application flows + user rulings below).

## Intent and why

Phase 9 of the spell-mechanics catalogue. Its four families become real system
mechanics while honoring the project's standing UX philosophy: **the system
informs and structures; players and the GM decide.** Nothing in this phase
invents a check, a gate, or an automatic detection that the rules do not state.

The phase exists because concealment (M16) is a dependency for real play —
spells and effects reference it — and today it does not exist at all: no flag,
no state, no code. The GM's only workaround is a hand-made Generic Effect
marker with no semantics. Phase 9 gives concealment first-class, rules-defined
states with proper application affordances, and delivers the three remaining
families as information mechanics with marker effects only where their texts
define persistent ones.

## Goals

- **M16 concealment as first-class states**: `system.concealment = { blocks: [...] }`
  on sw25Effects, with a closed vocabulary of blocked perception types — exactly
  `fiveSenses | magical | mechanical` (user ruling 2026-12-22: sight is part of
  five senses, never a fourth type; a spell like Chaff Grenade that names only
  sight maps to `fiveSenses` with the nuance recorded in its review note).
- **Canonical states from the manual**: a small catalog of predefined concealment
  states, each derived from an actual rule/spell text with a verified citation
  (its exact combination of blocked types and its source). The GM never authors
  concealment from scratch to use it in play.
- **Application affordances** (user requirement 2026-12-22):
  1. **Token quick-assign (GM)**: contextual application on a token/ficha —
     token HUD status palette (v14-verified: `CONFIG.statusEffects` drives the
     palette; `TokenDocument#toggleStatusEffect` / `hasStatusEffect` exist in
     the local docs mirror) and/or token right-click menu (exact extension point
     pinned at plan time against the local docs + the live client via CDP).
  2. **Skill-roll activation where the rules demand it**: when a spell's or
     action's text requires the Concealment skill (or another named check),
     the flow rolls it with the existing check machinery and applies the state
     on success. No other checks — ever.
  3. **Spell cast**: concealment spells keep working through the normal cast
     flow (target selection as today — concealment NEVER gates targeting),
     carrying their flags onto the created effect.
- **Information surfaces**: the cast card announces the spell's concealment
  requirements when cast; the redesigned game-info inspector shows the state's
  blocked perception types in its Effect summary.
- **Phase 12 in-phase rule**: the Generic Effect configurator gains a
  Concealment section that applies one of the canonical states — the same
  closed catalog as the quick-assign flow; no free-form type composition
  anywhere.
- **M18 detect/identify**: each reviewed detect/identify spell publishes
  exactly what its own text says it reveals, as game information on the cast
  card — the reveal's subject, scope and mechanical tie are per-binding data
  from the Task 1 review (e.g. Analyze Enchantment: the target's active
  effects with name, duration and Magic Power where the rules give them).
  Resistance follows the spell's stat block through the existing machinery;
  no checks unless the spell's own text states one.
- **M19 mind/communication**: the reviewed mind/communication spells cast
  through the existing flow — success and resistance resolve with the current
  SV machinery. Only bindings whose text defines a duration get a persistent
  marker effect (e.g. Mind Link, "1 hour": the active link must be visible in
  the Effects tab/inspector); instantaneous exchanges (Mindread — one question
  immediately after casting) create no effect document, the cast just
  completes. The question-and-answer management (Mindread and kin) belongs to
  the GM at the table: the system adds NO answer, dialog or feedback
  automation.
- **M17 illusion/transformation**: only mechanical deltas that map to
  already-implemented M04 destinations — numeric modifiers the text actually
  states (skill checks such as Disguise or Perception penalties, combat
  attributes including movement speed). Everything else stays narrative and
  is recorded as such in the review ledger.

## Non-goals

- No perception engine, no vision detection, no automatic anything.
- No targeting gating: a concealed creature is targetable exactly like today.
- No opposed-check automation (Concealment vs Perception stays table
  adjudication unless a specific spell's own text automates a check).
- No new condition vocabulary entry: concealment is not one of the 14
  rule-cited conditions; it is its own mechanism (`system.concealment` flags).
- M17 narration stays out of automation.

## Anti-goals (failure even if it works)

- A check or gate that no rule text states (user directive, 2026-12-22).
- Answer/feedback automation for mind spells — Mindread's Q&A is the GM's;
  the system only casts and verifies success (user directive, 2026-12-22).
- A fourth perception type or free-form type compositions that no rule creates
  (user chose approach A: states the manual defines, option (a) menu; the
  configurator uses the same closed catalog).
- A quick-assign flow that bypasses EffectService (DEC-36) or creates
  semantics-less marker effects.

## Constraints

- Additive schema only, schema stays v1 (pattern: `condition`, `timeExtensionImmune`).
- Every write goes through EffectService; the relay whitelist must transport
  new payload fields — with a direct relay transport test (Phase 3b lesson).
- Phase 0 review ledger: per-spell promotion with PDF-verified citations
  (printed page = PDF page) before a binding drives behavior; `auto` bindings
  stay inert (spell-riders predicate).
- Generator idempotence: review state survives regeneration (M10 pattern).
- **Review quality gate**: every M16–M19 association is contrasted against the
  spell's full printed text and its actual effect — never keyword matching;
  an association not backed by the source is corrected in the ledger (demoted
  with a note) and NEVER mechanized (user directive, 2026-12-22).
- PowerShell-only environment; CDP helpers in `temp/sw25-cdp/`; no commits,
  pushes, releases or deploys without explicit authorization; Foundry stopped
  after live validation.
- The inspector is game-info-only (2026-12-21 redesign): concealment renders
  in the summary line, never as an internal data dump.

## Approaches considered

1. **M16 automation depth** — (a) flags + info only; (b) flags consulted by
   targeting; (c) full opposed-check engine. User decision: concealment spells
   select targets normally and the table decides who is affected; the spell
   informs its requirements. Effectively (a) with proper application UX — (b)
   and (c) are rejected as invented automation the rules do not demand.
2. **Quick-assign menu content** — (a) only the canonical manual-defined states
   (chosen); (b) a free blocked-types dialog (rejected: the closed catalog
   governs every surface — quick-assign and configurator alike; no new state
   compositions are authored from any of them).
3. **State mechanism** — a 15th condition vs `system.concealment` flags on
   sw25Effects (chosen: conditions are a closed rule-cited vocabulary with
   restriction semantics that do not fit; the plan already specifies flags).
4. **Native status integration** — registering concealment in
   `CONFIG.statusEffects` gives the existing repository affordance, but a
   native toggle creates a semantics-less base ActiveEffect the tab ignores;
   the toggle must route through the service (mechanism pinned at plan time:
   HUD palette entries, context menu entries, or both).

## Deliverables (exemplar-first increments, like Phase 8)

1. **Review pass** (Phase 0 ledger): all 100 M16-M19 bindings reviewed with
   PDF-verified citations — each association contrasted against the spell's
   full printed text and actual effect, never keyword matching; unbacked
   associations corrected in the ledger and never mechanized. Structured
   params promoted where texts give them (`blocks` sets + `stateId` +
   `requiredCheck` for M16; per-spell reveal subject/scope for M18;
   `requiredCheck` where M19 texts state one; M04 `changes` for M17 numbers);
   the canonical concealment state catalog drafted from the verified texts.
2. **M16 core**: schema + repair + EffectService transport (relay test) +
   describe/summary integration + cast-card requirement line + the canonical
   state catalog + apply/remove service operations + token affordances
   (HUD palette and/or context menu, pinned API) + skill-roll activation where
   rules demand + configurator Concealment section (catalog select).
   Exemplar spells: Prism Effect, Sneak, Conceal Self (and Chaff Grenade if it
   adds a distinct combination).
3. **M18 reveal**: per-binding reveal publication on the cast card for the
   reviewed detect/identify spells — subject, scope and mechanical tie from
   each spell's text (exemplars from the review, e.g. Analyze Enchantment).
4. **M19 mind**: cast-through verification for the reviewed mind/communication
   spells — resistance and marker effects through the existing machinery; the
   question-and-answer management stays at the table (exemplars: Mindread,
   Mind Link).
5. **M17 form**: only the reviewed numeric deltas that map to implemented M04
   destinations, flowing through the existing riders layer (exemplars from the
   review; narrative-only bindings stay documented, not mechanized).

Each increment: TDD (RED watched before GREEN), full `npm run check`, targeted
live CDP validation, report under `reports/sw25-taka/`.

## What is left to the builder

- The exact v14 token-extension API (HUD palette override vs context menu),
  verified against the local docs mirror and the live client.
- The canonical state catalog (ids, labels, icons, blocked-type sets,
  citations) — from increment 1's review.
- Which spells/abilities require a check at all, and which check — per text.
- Per-family test matrices and the final master-plan revision-log entry.
