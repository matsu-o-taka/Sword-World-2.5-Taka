# Phase 8 exemplars — type-removal spells (Cure Poison, Calm) + threshold variant

Date: 2026-12-20
Status: approved by the human partner (2026-12-20; approach "exemplar-first" picked in conversation; the automatic-success reading was confirmed: a natural double 6 grants +5 SV and cancels per CR I pp. 91/166)

## Intent

Deliver the first vertical of Phase 8 (M13 type-removal): two exemplar spells
that remove effects **by type** with per-effect contested checks, through the
existing GM-authoritative cancellation service. The ~38 remaining M13 spells
arrive with later data passes.

## Verified rules (sources, printed page = PDF page)

- **Cure Poison — CR I p. 233:** MP3, 1 Character, Touch, Instant, Resistance
  Optional. "Dispels a Poison-type spell or effect on the target. This requires
  a contested check. This spell cannot heal the damage that has already been
  dealt." → scope: ONE poison-type effect, declared before the check; contested.
- **Calm — CR II p. 178** (corrects the master plan's "p. 231" citation): MP2,
  1 Character, 1(10m)/Target, Instant, Resistance Neg. "Removes all
  psychic-type effects from the target. Contested checks are needed for each
  such effect." → scope: ALL psychic-type effects, contested **per effect**.
- **Antidote — CR I p. 294 (potion, threshold precedent):** "Removes all
  effects of poison type with a success value of 15 or less." → threshold
  variant: an effect whose RECORDED SV ≤ threshold is removed WITHOUT a roll.
  The potion-use item flow is deferred; the engine supports the threshold param
  with tests only.
- **Contested checks (CR I p. 98/99):** the passive side wins ties → a tie does
  NOT cancel; the remover must EXCEED the effect's recorded SV.
- **Automatic success (CR I pp. 91/166):** a natural double 6 grants +5 SV and
  cancels without comparison — already implemented as `automaticSuccess` in
  `resolveCancellationAttempt`.
- **Curse exclusion (CR I p. 174):** only [Remove Curse] removes Curse-type
  effects; type-removal spells never target them.

## Goals

1. Third cancellation mechanism **`removal`** beside `dispel`/`wordbreak`:
   eligibility = the persisted effect's `effectType` ∈ the spell's declared
   types (Curse excluded); comparison reuses the strict SV engine (exceeds
   cancels, tie survives, automatic success cancels).
2. Threshold variant as a per-request param (`maxSuccessValue`): a recorded SV
   at or below the threshold cancels without a roll. Engine + tests only.
3. Bindings promoted with citations: `cure poison` (poison, contested, scope
   one — CR I p. 233), `calm` (psychic, contested, scope all — CR II p. 178).
   Promoted bindings are the ONLY behavior drivers (project discipline).
4. Cast-flow dispatch for the two exemplars through the existing pipeline:
   pre-roll declaration of the affected effects (one for Cure Poison; all for
   Calm), one Spellcasting check, per-effect contested comparison through the
   relay `cancel` operation (GM-authoritative ack decides), per-effect result
   lines on the cast card.
5. Headless suites (eligibility/type filter, per-effect contest, threshold,
   cast flow) registered in `npm run check`.
6. Master-plan citation correction (Calm → CR II p. 178) and revision-log note.

## Non-goals

- No removal flow for the other ~38 M13 spells (later data passes).
- No item/potion use flow (Antidote stays a threshold-param precedent).
- No change to `dispel`/`wordbreak` eligibility or behavior.
- No new dependency, compendium requirement, or data migration.
- Removal spells never heal already-dealt damage (Cure Poison text).

## Constraints

- Reuse `resolveCancellationAttempt`, `cancelSw25Effect`, `removeSw25Effect`
  and the relay; `cancelSw25Effect` keeps its not-gm gate and revalidates
  eligibility from the persisted effect.
- Only rule-validated/reviewed bindings drive behavior; `auto` stays inert.
- Effects with an UNRECORDED SV keep the CR I p. 167 rule: determined again by
  the GM at cancellation time (existing recovery dialog), never assumed 0.
- Foundry-dependent dialogs/chat stay behind injectable seams (headless tests).
- PowerShell-only shell; TDD per task; no commits without authorization.
