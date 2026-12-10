# Atribución de efectos activos en tarjetas de chat — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use executing-plans (native, inline
> in this session, as the previous tasks of this project were executed) to work
> task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every roll chat card shows active sw25Effect contributions attributed by
name in ONE compact locked row (`Effects: -4 (Freeze)`), omits the row when no
effect is active, and stops folding effect modifiers silently into damage cards.

**Architecture:** a new pure helper `sw25ActiveEffectSources(actor, keys)` in
`effective-values.mjs` (same change semantics as the ledger) feeds `sources` on the
locked row built by `effectModifierParts`; a shared formatter/render helper in
`roll-modifiers.mjs` prints `Label: ±N (Source ±N, ...)`; card builders, the damage
cards and the modifiers dialog consume it.

**Tech Stack:** Foundry VTT v14, plain ES modules, node:assert test scripts in
`scripts/*.test.mjs`, PowerShell-only shell.

**Spec:** `docs/superpowers/specs/2026-11-27-chat-card-effect-attribution-design.md`
(approach A approved in conversation 2026-11-27).

## Global Constraints

- Foundry v14 only; no new dependencies; no data/catalog changes; the prepared
  ledger (DEC-28) stays the single mechanical authority — attribution is a
  READ-ONLY view over the same active effects.
- TDD: failing test first, then minimal implementation, per task (RED→GREEN).
- Final gate: every `scripts/*.test.mjs` EXIT=0 and `npm run check` EXIT=0.
- **No commits, pushes or deploys** without explicit user authorization.
- PowerShell-only commands; scratch files only under `temp/`, `reports/` or project
  subfolders.
- Do not touch the parallel session's `module/importer/sw25-importer.mjs` and
  `scripts/class-feature-import.test.mjs`.

## Review Focus

1. Effect with changes on SEVERAL of the roll's keys → one source entry with the
   summed value (not duplicated). → Task 1 test.
2. Net-zero effect (Bless +2 / Freeze -2 on the same key) → excluded from sources;
   a 0-value locked row with no sources is omitted from card details. → Tasks 1–3.
3. Disabled effects and non-sw25Effect types → never attributed. → Task 1.
4. Unknown/reserved change keys → never attributed (same as ledger). → Task 1.
5. Sources must survive the modifiers dialog round-trip (`_enabledParts` → card).
   → Tasks 2–4.

---

### Task 1: Attribution helper in the effects layer

**Files:**
- Modify: `module/effects/effective-values.mjs`
- Create: `scripts/effective-values-attribution.test.mjs`

**Interfaces:**
- Produces: `export function sw25ActiveEffectSources(actor, keys = [])` →
  `Array<{ effectId: string|null, name: string, value: number }>` — per ACTIVE
  `sw25Effect`, the signed sum of its `changes` whose catalog key resolves
  (`resolveSw25EffectTargetKey`, `code === "known-target"`) to a ledger path that
  belongs to the requested `keys`. add/subtract + finite values only (shared
  `sw25ChangeAmount` extracted from `applySw25EffectChange`); disabled effects,
  duplicate documents, non-sw25Effect types, unknown/reserved keys and net-zero
  effects are skipped. Stub actors without `effects` → `[]`.

- [ ] Step 1: write failing tests in `scripts/effective-values-attribution.test.mjs`
  (stub actors with `effects` arrays + `system`): one effect `Freeze` with
  `changes:[{key:"skill.all",type:"add",value:-4}]` and keys `["skill.all","combat.accuracy"]`
  → `[{ effectId, name:"Freeze", value:-4 }]`; two effects on the same key sum into
  two entries; one effect with two matching changes sums into ONE entry;
  `subtract` negates; disabled effect skipped; non-sw25Effect skipped; unknown key
  skipped; reserved `special.*` key skipped; net-zero effect excluded;
  `subtract` of 4 → -4; actor without effects → `[]`; requested key unknown → `[]`.
- [ ] Step 2: run `node scripts/effective-values-attribution.test.mjs` → FAIL (export missing).
- [ ] Step 3: implement in `effective-values.mjs`: extract `sw25ChangeAmount(change)`
  from `applySw25EffectChange` (same rules), add `sw25ActiveEffectSources` using the
  same effects-iteration pattern as `prepareSw25EffectiveValues` plus a seen-set.
- [ ] Step 4: run the test → PASS; run `node scripts/effects-targets.test.mjs` and any
  effective-values-adjacent suites → still PASS.
- [ ] Step 5: no commit (not authorized).

### Task 2: Locked row carries `sources`; shared format/render helpers

**Files:**
- Modify: `module/rules/roll-modifiers.mjs`
- Modify: `scripts/roll-modifiers.test.mjs`

**Interfaces:**
- Consumes: `sw25ActiveEffectSources` from Task 1.
- Produces:
  - `effectModifierParts(actor, keys)` row gains `sources: sw25ActiveEffectSources(actor, keys)`
    (label/value/enabled/temporary/locked unchanged).
  - `normalizeModifier` passes `sources` through (array, else `[]`).
  - `export function formatSw25EffectSources(sources, cap = 3)` → `"Freeze -4, Bless +2"`
    (signed values; beyond cap: `"..., +N más"` with the remaining count).
  - `export function sw25EffectSourcesSuffix(sources, esc)` → `" (Freeze -4)"` or `""`.
  - `export function visibleBreakdownParts(parts)` → parts minus locked rows with
    value 0 and no sources.
  - `export function breakdownRowsHtml(parts, esc)` → filtered
    `<li>label: ±N (sources)</li>` joined.

- [ ] Step 1: failing tests in `roll-modifiers.test.mjs`: row has `sources` with the
  stub effect; `normalizeModifier({label,value,sources:[...]})` keeps them;
  `formatSw25EffectSources` signs and caps at 3; `visibleBreakdownParts` drops
  `{locked:true, value:0, sources:[]}` but keeps value≠0 and keeps net-0-with-sources;
  `breakdownRowsHtml` renders `Effects: -4 (Freeze)` and omits the empty locked row.
- [ ] Step 2: run → FAIL. Step 3: implement. Step 4: run → PASS + full
  `roll-modifiers.test.mjs` green.

### Task 3: Attack and spell-cast cards render the attributed row

**Files:**
- Modify: `module/combat/attack-resolution.mjs` (`attackCardHtml`: the three
  `...parts.map(part => '<li>...')` spots at ~L252/L301/L316)
- Modify: `module/rules/spell-cast.mjs` (`spellCheckBlock` ~L1508-1513)
- Modify: `scripts/attack-resolution.test.mjs`, `scripts/spell-cast.test.mjs`

**Interfaces:** consumes `breakdownRowsHtml` / `sw25EffectSourcesSuffix` from Task 2.
Local `esc`/`escape` stays at the call site (passed into the helper).

- [ ] Step 1: failing tests: `attackCardHtml` with a defense part
  `{label:"Effects", value:-4, locked:true, sources:[{name:"Freeze", value:-4}]}`
  → detail HTML contains `Effects: -4 (Freeze)`; a locked `{value:0, sources:[]}`
  part → row absent; `spellCheckBlock` magicPowerParts with sources →
  `Effects: -4 (Freeze)` present. Update any existing assertions that expected the
  now-omitted `Effects: 0` rows.
- [ ] Step 2: run → FAIL. Step 3: implement (map over `breakdownRowsHtml(parts, esc)`;
  spellCheckBlock keeps its `partValue` for non-locked parts and appends the suffix
  for locked ones). Step 4: run both suites → PASS.

### Task 4: Modifiers dialog shows and propagates sources

**Files:**
- Modify: `module/apps/roll-modifiers-dialog.mjs` (constructor: compute
  `sourcesText` per part via `formatSw25EffectSources`; `_enabledParts`: include
  `sources`)
- Modify: `templates/apps/roll-modifiers-dialog.hbs` (locked row: add
  `{{#if part.sourcesText}}<span class="sw25-modifier-sources">{{part.sourcesText}}</span>{{/if}}`)
- Modify: `scripts/roll-modifiers.test.mjs` (dialog branch)

- [ ] Step 1: failing test: dialog constructed with a locked part carrying sources →
  `getData().parts[0].sourcesText === "Freeze -4"`; template source contains
  `sw25-modifier-sources`; `_enabledParts()` result keeps `sources`.
- [ ] Step 2: run → FAIL. Step 3: implement. Step 4: run → PASS; `npm run check`
  (template validation) still EXIT=0.

### Task 5: Damage cards attribute the effect part

**Files:**
- Modify: `module/rules/weapon-roll.mjs` (~L52-54, L78)
- Modify: `module/rules/spell-damage.mjs` (~L156-160, L227)
- Modify: `scripts/weapon-damage.test.mjs`, `scripts/effects-targets.test.mjs`

**Interfaces:** consumes `sw25ActiveEffectSources` + `sw25EffectSourcesSuffix`.

- Weapon damage: `situationalDamage` splits into base
  `Number(actor.system.combat?.additionalDamage ?? 0)` and effect part
  `sw25EffectModifier(actor, "combat.additionalDamage")`; detail rows become
  `Additional damage: base` + (when effect ≠ 0 or sources exist) an
  `Effects: ±N (sources)` row; `Extra Damage`/`Final damage` unchanged (sum of
  components — no double count).
- Spell damage: `Magic Power` row shows class level + Intelligence bonus only;
  add `Effects: ±N (sources)` row for `["combat.magicPower"]` when non-zero.
- [ ] Step 1: failing tests: weapon damage with ledger `combat.additionalDamage: 3`
  from an effect named "Boost" → detail contains `Effects: +3 (Boost)` and
  `Additional damage: +2` (base only), `Final damage` still 19 in the existing
  effects-targets scenario (update that suite's expectations to the split rows).
  Spell damage card with `combat.magicPower` effect → `Effects: +N (name)` row.
- [ ] Step 2: run → FAIL. Step 3: implement. Step 4: run suites → PASS.

### Task 6: Skill-check card gains the collapsible breakdown

**Files:**
- Modify: `module/actor/actor-sheet.mjs` (`roll-skill` handler ~L1076-1104)
- Modify: `scripts/ui-integration.test.mjs`

- [ ] Step 1: failing source-wiring test: `actor-sheet.mjs` `roll-skill` builds a
  chat card with a `data-target` collapsible `.sw25-roll-breakdown` containing the
  enabled parts (incl. attributed Effects row) via `breakdownRowsHtml`.
- [ ] Step 2: run → FAIL. Step 3: implement — flavor becomes
  `<div class="sw25-chat-card"><h3>…Check</h3><div class="sw25-attack-stat" data-target="ID"><p role="button" tabindex="0">Total N (breakdown)</p><div id="ID" style="display:none;"><ul class="sw25-roll-breakdown">ROWS</ul></div></div>…</div>`
  (the existing `sw25.mjs` `[data-target]` click handler toggles it).
  Step 4: run `ui-integration.test.mjs` → PASS.

### Task 7: Style for the sources suffix + full validation

**Files:**
- Modify: `styles/sw25.css` (`.sw25-modifier-sources` small muted suffix; ensure
  `.sw25-roll-breakdown li` wraps gracefully)
- Ledger: `temp/sw25-sdd/2026-11-27-chat-card-attribution/progress.md`

- [ ] Step 1: add CSS. Step 2: full sweep — every `scripts/*.test.mjs` EXIT=0 —
  and `npm run check` EXIT=0. Step 3: record progress + evidence in the ledger.
  Step 4: optional live CDP capture in world `kkk` (deploy dance + restore) of an
  attack card with Freeze active showing `Effects: -4 (Freeze)`; report in
  `reports/chat-card-effect-attribution-report.md`.
- [ ] No commit (not authorized).
