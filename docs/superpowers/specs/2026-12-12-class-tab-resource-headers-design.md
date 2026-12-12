# Design: unified class-tab header with resource panel + class art (2026-12-12)

## Intent and why

Dedicated class tabs of **Other-type** classes (Alchemist, Bard, Dark Hunter,
Enhancer, Geomancer, Heritor, Rider, Tactician) look unfinished next to the
wizard tabs (Conjurer reference): their resource info boxes are full-width
rows stacked above the feature lists, with no header grid, no class-art
placeholder, no formula footer, and inconsistent widgets (Tactician's Edge is
an editable input + button; Dark Hunter's Mental Power is a bare static value).

Goal: every class tab gets the **same header skeleton as the wizard tab** — a
fixed grid row with one or two styled resource panels on the left and the
class-art placeholder filling the rest on the right — with per-class resource
content. Verified against the reference screenshots (`style-references/`,
pixel-measured): Conjurer header ≈ 144 px tall, grid `197px + 197px + ~605px`
(gap 12 px): Spellcasting panel with dark h2 bar `rgb(64,48,32)` + gold
"Magic Power" button `rgb(160,128,48)` 118×25 + italic 9 px formula footer with
`border-top`; MP panel with blue gradient head `#2c4a78→#5b7fa6` + gold bottom
border, twin inputs 56+44 px with `/` and 22 px blue value + formula footer;
art placeholder with dashed border. The Other-class tabs currently render only
a ~25-40 px full-width resource strip (dark chip + input + mini button, no h2
bar, no footer formula, no art) above the feature boxes, leaving large empty
paper areas — that is the visual gap being closed.

Rule grounding for the Enhancer MP panel: Enhancer techniques cost **3 MP from
the shared character pool** (Core Rulebook II p. 98, "MP Cost — Techniques
consume MP when used… a Technique costs 3 MP"; same text in Magus Arts printed
p. 159). Enhancer is Other-type and does **not** raise MP max ("since it is not
Wizard-Type Class, it doesn't increase MP", CR II p. 97; MP max = Spirit + 3 ×
Wizard-type levels, CR I p. 81) — which matches the code exactly
(`characterMPMaximum`, `module/rules/resources.mjs` L45). So the Enhancer tab
shows the shared MP panel with its usual formula footer, no formula change.

Resource dynamics preserved per rules (citations verified against the original
PDFs — see "Rule grounding" below): Edge is dynamic (gained and spent by
stratagems/maneuvers), bard rhythms are dynamic per type (gained by spellsongs,
spent by finales), Qi is dynamic (All/Reset), material cards are spent by
evocations. The redesign changes none of this — only how each panel is framed
inside the unified header.

## Goals

- Every class tab (wizard or Other) renders a header row: resource panel(s) +
  `class-art-placeholder`. Wizard tabs keep their current look (Spellcasting +
  MP + art).
- Per-class resource panels, all styled like `class-casting-summary` (title
  bar, body, formula footer at the bottom):
  - **Dark Hunter** — "Mental Power" panel: big value (level + Spirit modifier)
    + footer "Dark Hunter Level X + Spirit Modifier". (Static value; no input.)
  - **Tactician** — "Edge" panel: editable current value with plain circular
    `+`/`−` handles (clamped at 0) + footer. No labeled "+ Edge" button.
  - **Bard** — "Rhythm" panel: three values (Uplifting/Calming/Enchanting),
    each with `+`/`−` handles (min 0; no max, CR II p. 106) + footer.
  - **Geomancer** — "Qi" panel: three values (Heavenly/Earthly/Spirit), each
    with `+`/`−` handles (min 0); the bulk All/Reset buttons stay + footer.
  - **Alchemist** — "Material Cards" panel: 5 colors × 4 ranks input grid +
    footer. (Wide panel; art placeholder narrower or below.)
  - **Enhancer** — "Mana Points" panel: **byte-identical markup to the wizard MP
  panel** — same `data-resource-value="mp"` binding (the one that keeps it in
  sync with the MP crystal/values in Combat Data and everywhere else on the
  sheet), same effect badge, same footer "Level + Int modifier · per Wizard
  class" (unchanged formula — MP max is wizard-only by rule) + art. No
  Spellcasting panel.
  - **Heritor / Rider** (no own resource) — header with **art placeholder only**,
    per user decision, for visual uniformity across class tabs.
- **Widget rule (user decision): any resource value the rules move up AND down
  gets plain circular `+`/`−` handles clamped at 0 — no labeled mini-buttons
  like "+ Edge". Computed values (Mental Power) stay static; the alchemist card
  grid stays numeric inputs (already bidirectional by typing); the shared MP
  panel keeps its twin inputs bound to `data-resource-value="mp"`.
- Existing actions keep working unchanged (`increase-edge`, `increase-rhythm`,
  `increase-all-qi`, `reset-qi`, `roll-class-magic-power`); the `+`/`−`
  handles reuse the same write paths generalized to a signed delta
  (`data-delta="+1"/"-1"`), clamped at 0 — a presentation-level convenience,
  not a rule change (automatic gain/spend flows are untouched).

## Non-goals

- **Presentation only — no rule dynamics change.** The unification is visual
  (header grid, panel styling, art placeholder, formula footers). Each
  resource keeps its own widgets and its rule-driven behavior exactly as
  today: Edge stays a dynamic current value (gained/spent by stratagems and
  maneuvers per the rules), bard rhythms keep their per-type increment/spend
  flow, Qi keeps All/Reset, alchemist cards keep their spend flow, Mental
  Power stays a computed check value. Rule citations for each resource's
  gain/max/spend dynamics are recorded in the "Rule grounding" section below.
- No data-model changes (`classResources` schema untouched; Mental Power stays
  computed, not stored).
- No behavior changes to resource actions, MP/HP formulas, or cast flows.
- Warrior classes and Ranger/Sage/Scout keep having no tab (unchanged).
- Monster/NPC/Fellow sheets untouched.

## Constraints

- `npm run check` must pass: Handlebars templates must respect the
  `{{lookup ...}}` convention validated by `scripts/check.mjs` (existing
  direct `{{../system.classResources...}}` paths are fine; no numeric property
  access).
- `scripts/ui-integration.test.mjs` (and any suite asserting class-tab markup)
  must be updated and pass; all 82 suites + `npm run check` green at the end.
- No commits/push/release/deploy without explicit authorization.
- Live verification in Foundry Portable (world `kkk`) after implementation:
  render tabs of a character with several Other classes, screenshot, and have a
  vision-capable subagent compare against `style-references/conjurer.png`.

## Approaches

- **A (chosen)** — unified header row on all class tabs (resource panel(s) +
  art placeholder in one grid), generalizing `.class-wizard-header`.
  Matches the Conjurer reference exactly; one skeleton for every class.
- **B (rejected)** — keep resource boxes as full-width rows above the feature
  list but restyle them as titled panels. Less invasive, but does not match
  the reference layout (no grid, no art) and leaves tabs visually unbalanced.
- **C (rejected)** — move resources to Combat Data only. User wants them in the
  class tab.

## What's left to the builder

1. `module/actor/actor-sheet.mjs` — replace the per-class boolean flags with a
   `tab.header` descriptor built in the classTabs loop: `panels` array (each
   `{ kind, title, ... }` — kinds: `casting`, `mp`, `value` (dark hunter),
   `stepper` (tactician edge), `three-steppers` (bard/geomancer), `cards`
   (alchemist)) plus `art: true`. Wizard = `[casting, mp] + art`; Enhancer =
   `[mp] + art`; Heritor/Rider = `[] + art`.
2. `templates/actor/character-sheet.hbs` L329-334 — replace the five
   `{{#if classTab.isX}}` blocks and the wizard header with one
   `{{#if classTab.header}}` header block rendering `{{#each classTab.header.panels}}`
   by `panel.kind` + the art placeholder. Keep the exact wizard markup shape
   for kinds `casting`/`mp` so the Conjurer tab is pixel-identical.
3. `styles/sw25.css` — generalize `.class-wizard-header` to
   `.class-page-header` (grid `197px 197px 1fr`, or flexible columns when only
   one panel / art-only), add `.class-resource-panel` styles mirroring
   `.class-casting-summary` (h2 bar, panel-body, formula footer), and panel
   variants for the resource kinds. Remove/retire `.class-resource-summary` and
   `.alchemist-card-summary` full-width row styles once the template stops
   using them.
4. Tests — update/extend `scripts/ui-integration.test.mjs` (or the sheet
   context suite) to assert the header descriptor per class kind and the
   template wiring; run the full battery + `npm run check`.
5. Live check — deploy to FoundryPortable, open a character sheet with
   Tactician/Dark Hunter/Enhancer/etc. tabs in world `kkk`, screenshot each
   tab, vision-subagent comparison vs `conjurer.png`, then stop Foundry.

## Open questions resolved

- Resource-less Other tabs (Heritor, Rider): art-only header — **user approved**.
- Enhancer MP panel: yes, shared MP, byte-identical MP markup with the same
  `data-resource-value="mp"` binding (stays in sync with the MP crystal/values
  elsewhere on the sheet), formula unchanged — **rule-verified**
  (CR II p. 98 / MA p. 159; CR II pp. 97/99; CR I p. 81) and code matches.
- Presentation-only unification: each resource keeps its own rule-driven
  dynamics (Edge dynamic, rhythms, Qi, cards, computed Mental Power) —
  **user constraint, citations below**.
- Widget convention: up/down resources use plain circular `+`/`−` handles
  (min 0) instead of labeled buttons — **user decision**.

## Rule grounding (resource dynamics — verified against original sources)

The redesign changes none of these; it only frames each panel in the unified
header. Citations: SRD = `SW2.5 SRD/sources/` (authoritative transcription of
CR I-III, printed page = PDF page); expansions cited from the original PDFs.

- **Bard Rhythm** — CR II pp. 100-102 (class) + detailed rules CR II p. 106 /
  Magus Arts pp. 164-165 ("Managing Rhythm"): three independent rhythms
  (Uplifting ⮭ / Calming ⮯ / Enchanting ♡), all start at 0 (minimum, never
  negative, **no maximum**); generated by Spellsongs (Base Rhythm, plus Extra
  Rhythm when the Performance check SV ≥ Flourish Value); attrition −1 to all
  three at the start of the Bard's turn if no Spellsong is playing (waived if
  a Finale was used the previous turn); a Finale immediately spends its Rhythm
  Cost. → dynamic per-type counters, min 0, no max → `+`/`−` handles.
- **Alchemist Material Cards** — CR III pp. 107-113: a **consumable inventory**,
  not a per-day pool — purchased at the Institute of Magitechnology (B 20G /
  A 200G / S 2,000G / SS 20,000G, p. 112) or crafted as Crude Cards from loot
  (10 min + Alchemy Kit, loot destroyed, rank from loot sale price, pp.
  112-113); five colors × four ranks (B/A/S/SS) stored in the kit (100+);
  Evocations burn the listed color+count of cards (rank sets effect strength,
  multi-target multiplies, lowest rank wins when mixing, cards lost even on a
  failed check, pp. 108-110, 190). → the 5×4 numeric input grid is the
  resource (directly editable both ways).
- **Enhancer techniques** — CR II p. 98 (and Magus Arts p. 159): "Techniques
  consume MP when used… a Technique costs 3 MP" from the **shared** character
  MP pool; Enhancer is Other-type and does not raise MP max (CR II pp. 97/99;
  MP max = Spirit + 3 × Wizard-type levels, CR I p. 81). → shared MP panel,
  formula unchanged; code already matches (`characterMPMaximum`).
- **Tactician Edge** — Magus Arts pp. 29-32 (class header p. 29): combat-only
  pool — 0 at combat start and end, 0 when the Tactician is incapacitated, **no
  numeric cap**; gained via "Edge Accumulation +X" lines on Stratagems and
  Maneuvers (max once per round each, only when the effect hits ≥1 target, not
  shared between Tacticians); spent as "Edge Cost" to use higher-rank
  Stratagems and self-targeting Maneuvers (cannot declare a use whose cost
  exceeds current Edge). → dynamic up/down counter, min 0 → `+`/`−` handles.
- **Geomancer Qi** — Magus Arts pp. 18-20: three types (Heavenly/Earthly/
  Spirit Qi), +1 of each per 10 s (round) while the Geograph is deployed (+1 of
  each immediately if deployed in combat), **min 0**, max = the deployed
  Geograph item's own cap (not a level formula), all Qi lost on retraction,
  spent per-Aspect (one Aspect per turn, Minor Action). → three up/down
  counters, min 0 → `+`/`−` handles + All/Reset bulk buttons.
- **Dark Hunter Mental Power** — Abyss Breaker p. 28: "Mental Power = Dark
  Hunter class level + Spirit Modifier" — a **computed check value** (Standard
  Value for Essence Weaving checks, analogous to Magic Power), NOT a stored
  pool; the actual resource Essence Weavings spend is **HP** (fixed / 1d /
  2d(X) per the check roll, Abyss Breaker p. 29). → static value + formula
  footer, no handles, no stored data (matches the current code).

Observation (NOT changed, out of scope): both the SRD and the original PDF
list the five Material Card colors as red/green/**black**/white/gold (CR III
pp. 111-112), while the system's `classResources.alchemist.cards` uses
red/green/**blue**/white/gold. Flagged for a separate decision; this design
touches only presentation.
