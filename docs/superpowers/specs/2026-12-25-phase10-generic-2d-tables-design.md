# Phase 10 — Generic 2d table effects: design (M21, 12 spells)

**Date:** 2026-12-25
**Master plan:** `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md`, Phase 10 (M21, 12 bindings; dep: Phase 0).
**Status:** approved in conversation 2026-12-25 (approach A + the seven fidelity defaults below).

## Intent and why

Phase 10 of the spell-mechanics catalogue generalizes the one bespoke mechanic
the system already ships — the seven hardcoded nature-spirit damage bands in
`module/rules/spell-damage.mjs` — into a parameterized 2d-table mechanic, and
uses it to automate the three branch-dependent rider spells whose outcomes are
literally a rolled table (Insanity, †Banish, ‡Fear).

The phase exists because 2d tables are a *mechanic family* in Sword World 2.5,
not a per-spell quirk (M21 binds 12 spells; CR II p. 146 caps every Power
Table result at 12, and CR I p. 231 / CR II pp. 180, 323 print complete
2–12 tables). Today the system hardcodes seven band arrays and has NO path for
a rolled table to produce effects: the rider spells (Banish/Fear/Insanity) can
cast but their printed branch outcomes (berserk with modifiers, Intelligence
reduction, no-Major-Actions) never reach the effect engine.

Standing UX philosophy applies unchanged: **the system informs and structures;
players and the GM decide.** No check is invented; the ONLY roll this phase
adds is the one the printed texts state ("roll 2d and consult the table").

## The 12 bindings (recon verified against the printed sources)

- **7 nature-spirit damage tables** (Monstrous Lore; bands 2–6 / 7–9 / 10–12,
  damage = printed bonus + Magic Power, `damageType: physical`): Wolf's Bite
  (ML p. 20, 0/3/6), Thorn Bash (ML p. 21, 4/7/13), Kong Smash, Boar Rush,
  Marsavra Smash, Lunar Attack, Double Stomp (printed pages verified per entry
  in Task 1; Double Stomp rolls 2d **per target** and requires exactly two
  targets — the existing `doubleStompTargets` flow).
- **3 branch-dependent rider tables**: †Banish (CR I p. 231) and ‡Fear
  (CR II p. 323) share the Banish/Fear Table — area spell, up to 5 targets,
  ONE 2d per target that fails its Neg resistance: 2–4 berserk (+2 Accuracy,
  −2 Evasion, 3 rounds, no reason-actions, no spells), 5–9 fear (−1 Accuracy,
  Evasion and Spellcasting checks, 18 rounds), 10–12 flee or cower (conditional,
  manual). Insanity (CR II p. 180 — printed page verified; the CR II index
  entry says 179, the printed entry page is 180) is single-target: 2–4 berserk
  (as above, plus "intellect treated as Low"), 5–9 Intelligence −12 (min 1,
  18 rounds; fixed-value characters: GM-adjudicated −2 to Intelligence-based
  values), 10–12 no Major Actions for 3 rounds (may move, take Minor Actions,
  declare an active combat feat).
- **2 documented manual exclusions**: Manapoly (Magus Arts p. 132 — a TIMED
  2d roll at the end of each of the caster's turns: 4–12 drains 2 fixed MP
  from everyone in area except the caster and stores it in the magisphere,
  2–3 destroys the magisphere and cancels the spell; an accumulator model the
  system does not have) and ⏩Critical Preparation (Magus Arts p. 123 — a
  tally of every actor's 2d rolls for one round, then Power 80 + Magic Power
  to the highest roller(s); a cross-actor tally mechanic, not a table).
  Neither is automated; their exclusions are recorded in the review ledger and
  binding notes with citations.

## Goals

- **One generic table shape** on the Spell Item: `system.table = { roll: "2d",
  branches: [{ min, max, effect }] }` (approved approach A). Branch `effect`
  is a typed payload: `kind: "damage"` (printed `bonus`, `damageType`, `text`)
  or `kind: "rider"` (structured M04 `changes`, M05 `conditions`, M06
  `restrictions`, branch `duration`, printed `text`, optional GM `note`).
- **One pure resolver**: `resolveSw25TableBranch(table, diceTotal)` — integer
  inclusive bounds, first match, `null` outside every branch — plus a
  validator (integer bounds 2–12, `min <= max`, full 2–12 coverage, no
  overlaps; unknown `effect.kind` rejected). The spell-damage flow consumes it.
- **Migration of the 7 bands**: the hardcoded constants are deleted; the
  canonical tables (with citations) live in a data module; `spellTable(spell)`
  resolves `system.table` → legacy `system.specialDamageBands` (converted) →
  canonical table by canonical identity, preserving the established
  stored-data-wins fallback discipline. Import/normalization continues to
  parse the printed band rows into the legacy field and derive `table` from
  it; regression tests pin that each of the 7 spells produces exactly the
  same resolve results through the new path.
- **Rider branches bind at roll time** (approved): for each target that FAILED
  its resistance, the flow rolls 2d, resolves the branch, posts the branch
  card (printed text + applied pieces) and applies the branch payload through
  the EXISTING effect paths — `changes` (M04), `conditions` (M05),
  `restriction` (M06) riding persistent effect(s) created with the branch's
  authored duration through the same duration-engine transport and anchor
  regime (D4) the cast flow already uses. Branch effects are never registered
  in the static per-spell registries (condition-applications,
  restriction-applications, SPELL_EFFECT_CHANGES) — the exclusion is
  documented on the bindings. The table roll resolves its printed branch even
  on double 1s (total 2 → first branch): a table determination is not a check
  (precedent: `rollNaturalPower` resolves its table with no fumble branch);
  the shipped damage-table fizzle behavior is NOT touched.
- **M04 destination `combat.spellcasting`** (approved default 1): a new
  arithmetic target consumed by the Spellcasting check composition
  (`spellcastingMagicPowerParts`, locked Effects row semantics like
  `skill.all`) and by NOTHING else — it never enters damage Magic Power. It
  appears in the configurator's numeric-modifier select automatically via the
  targets catalog (Phase 12 in-phase rule satisfied: Phase 10 introduces no
  new effect-payload family — `changes`, `conditions` and `restriction`
  already exist).
- **Fidelity defaults (approved 2026-12-25)**:
  1. Banish/Fear 5–9: `combat.accuracy -1`, `combat.evasion -1`,
     `combat.spellcasting -1`, 18 rounds.
  2. Banish/Fear 10–12: chat card branch text only, no automatic effect
     (flee-or-cower is the table's own conditional); the GM applies anything.
  3. Banish/Fear 2–4 and Insanity 2–4: `combat.accuracy +2`,
     `combat.evasion -2`, condition `berserk` (whose condition table already
     blocks casting), 3 rounds; "no rational actions / intellect Low" clauses
     travel in the effect description/note.
  4. Insanity 5–9: `ability.intelligence -12`, 18 rounds, note "minimum 1;
     fixed-value characters: GM adjudicates −2 to Intelligence-based values".
  5. Insanity 10–12: TWO persistent effects, 3 rounds — restriction `attack`
     and restriction `spellcast` (the Major-Action activities the system can
     enforce; feats/Minor/movement stay legal) — each carrying the printed
     "no Major Actions (may move, take Minor Actions, declare an active
     combat feat)" note.
  6. Manapoly and ⏩Critical Preparation: manual, documented exclusions.
  7. No restriction editor in the configurator this phase (see Phase 12 note).
- **Review discipline (Task 1)**: the 12 M21 bindings are re-reviewed against
  the full printed entries; the 7 nature tables and Insanity are promoted with
  printed-page citations; Manapoly/Critical Preparation exclusions recorded;
  the heuristic M04/M05/M06 bindings of the 3 rider spells get correction
  notes ("branch-dependent rider — resolved per-branch at roll time, M21";
  pattern of the Phase 9 "association not supported" corrections) and never
  drive behavior. Catalog integrity fixture regenerated with the bindings.

## Non-goals

- No generalized always-cast rollout (stays Phase 12), no new checks, no
  fumble semantics changes to the shipped damage tables, no Power Table
  changes (M21 is NOT the Power Table; the CR II p. 146 cap is context).
- No automation for Manapoly/Critical Preparation, no magisphere/accumulator
  model, no cross-actor roll tallying.
- No `act`-facet vocabulary extension, no new restriction facets, no changes
  to the condition or concealment vocabularies.
- No restriction editor in the configurator (pending Phase 12 catch-up; this
  phase adds no new payload family).
- No double-1 fumble for rider table rolls (documented; printed branches own
  the 2–12 space).

## Anti-goals (failure even if it works)

- A table branch that applies an effect the printed text does not state, or a
  branch payload whose numbers differ from the printed page.
- Static per-spell registry rows for branch-dependent riders (the whole point
  of "branch-dependent" is that the payload depends on the rolled branch).
- A rider effect applied to a target that RESISTED (resisted targets never
  receive components — cross-phase invariant).
- A rider application that bypasses EffectService/relay (DEC-36) or invents
  its own delete path.
- Silently breaking the 7 shipped nature-spirit damage rolls (migration
  regression must prove byte-identical resolve results).

## Constraints

- Additive schema only, schema stays v1 (DEC-41 pattern: `condition`,
  `concealment`): `table` joins `specialDamageBands` on the Spell Item;
  legacy documents without it normalize to "no table".
- Every effect write goes through EffectService (`applySw25Effect` /
  `requestSw25EffectOperation("apply")`); deletions only via
  `removeSw25Effect`. The relay must transport whatever new fields the branch
  application carries (direct transport test, Phase 3b lesson).
- Phase 0 review ledger: per-binding promotion with PDF-verified citations
  (printed page = PDF page) before a table drives behavior; `auto` stays
  inert. Bindings edits require the frozen integrity fixture update.
- Catalog discipline: no compendium package identifiers or foreign UUIDs in
  runtime data; spell identity stays key/name/sourceUrl.
- PowerShell-only; CDP helpers in `temp/sw25-cdp/` (live scripts named
  `p10v-*.js`); reports in `reports/sw25-taka/` (never inside the module);
  no commits/pushes/releases/deploys beyond the plan's own without explicit
  authorization; Foundry stopped after live validation unless asked.
- `npm run check` EXIT 0 before any commit lands.

## Approaches considered

1. **Table shape location** — (A, chosen) one generic `system.table` on the
   Spell Item with typed branches; (B) damage-only `system.table` plus a
   separate curated rider module; (C) keep `specialDamageBands` and only add a
   rider lookup (rejected: fails the plan's mandate to generalize and
   migrate). A/B were presented to the user; A was approved 2026-12-25 because
   a single resolver and shape covers all 10 automated tables and keeps the
   rider payloads next to the branches that print them, while canonical
   definitions with citations stay in a reviewed data module (never parsed
   prose, never free-form).
2. **Where canonical tables live** — module data with citations and resolved
   at runtime by identity fallback (chosen, mirrors the shipped bands
   fallback) vs parsed from item descriptions (rejected: prose parsing is the
   provenance anti-pattern) vs edited into compendium items (rejected:
   compendium data is never modified).
3. **Rider roll timing** — during `dispatchSpellConsequences` after resistance
   (chosen: the cast card and effects already exist, `targetResults` carries
   resisted/excluded flags) vs a chat-button flow (rejected: adds a manual
   step the printed text does not have — the roll IS the spell's resolution).
4. **Fumble on the branch roll** — resolve the printed branch even on double
   1s (chosen; Natural Power precedent, the table owns 2–12) vs the
   damage-table fizzle precedent (rejected here: the printed branch text
   explicitly assigns an outcome to a total of 2).
5. **Insanity 10–12 restriction modeling** — two effects (`attack` +
   `spellcast`, chosen) vs one `act` payload (rejected: `act` also blocks
   feats, which the text explicitly allows) vs marker-only (rejected: the
   system CAN enforce the two printed-adjacent activities through existing
   facets with GM override).

## Deliverables (exemplar-first increments)

1. **Table engine + migration** (exemplar: Wolf's Bite): schema/validator/
   resolver, canonical 7 damage tables with citations, `spellTable`,
   legacy conversion, template/normalizer/importer wiring, `combat.spellcasting`
   destination, damage flow on the new path, migration regression.
2. **Rider exemplars**: Insanity (single target, all three branch kinds —
   changes, condition+note, two restrictions), then †Banish/‡Fear (area,
   per-target rolls, shared table).
3. **Documentation surfaces**: cast card announces the 2d table and each
   branch result (printed text + applied pieces); effect inspector renders the
   branch note; review ledger + binding notes record every citation and the
   two manual exclusions.
4. **Tests**: table engine (bounds, lookup, validator, kind dispatch),
   migration regression for the 7 bands, damage flow on the new path,
   `combat.spellcasting` consumption + configurator select presence, rider
   application (resistance gating, per-target rolls, durations/anchors,
   payload shapes, no static registry rows), catalog fixture integrity,
   `npm run check` EXIT 0.
5. **Live validation** in world `kkk` via `temp/sw25-cdp/p10v-*.js`: cast
   Insanity, †Banish/‡Fear and one nature damage spell (+ Double Stomp pair)
   against the test actors; verify branch cards, effect payloads, durations
   and removal; cleanup via `removeSw25Effect`; report in
   `reports/sw25-taka/`; master plan row + revision log updated.

## What is left to the builder

- Exact module/file layout for the table data (one module vs data+rules split)
  and the rider-application function signatures — pinned in the plan.
- How the branch duration override reaches the existing persist helper
  (context field vs local scaleData computation) — pinned at implementation,
  reusing the anchor helpers verbatim.
- The precise correction-note wording on the rider spells' heuristic M04/M05/
  M06 bindings and the fixture regeneration mechanics.
- Whether `specialDamageBands(spell)` stays as a compatibility accessor (kept
  if any consumer/test relies on its shape) or every consumer moves to
  `spellTable` — decided by reading the call sites, never by breaking them.
