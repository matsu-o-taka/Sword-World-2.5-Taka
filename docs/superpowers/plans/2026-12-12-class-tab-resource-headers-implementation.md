# Class-tab unified resource headers — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every dedicated class tab on the character sheet (wizard and Other-type alike) renders the same header skeleton as the Conjurer reference — a fixed grid row of styled resource panel(s) with formula footer(s) plus a dashed class-art placeholder — while each resource keeps its own rule-driven widgets (computed Mental Power stays static; up/down resources get plain circular `+`/`−` handles clamped at 0; the Enhancer tab shows the byte-identical shared MP panel).

**Architecture:** A pure, unit-testable helper `module/actor/class-tab-header.mjs` builds a `header` descriptor (`{ layout, art, panels[] }`) per class tab; `actor-sheet.mjs` calls it in the existing `classTabs` loop; `character-sheet.hbs` renders one header block from `{{#each classTab.header.panels}}` (kind-dispatched), keeping the wizard `casting`/`mp` markup byte-identical; `styles/sw25.css` generalizes `.class-wizard-header` into `.class-page-header` with layout modifiers; resource +/- handles reuse the existing write paths via one generalized `adjust-class-resource` handler (signed delta, clamped at 0).

**Tech Stack:** Foundry VTT v14, ApplicationV1 `SW25ActorSheet`, Handlebars `.hbs` templates (no `{{x.0}}` numeric access — enforced by `scripts/check.mjs`), plain CSS in `styles/sw25.css`, Node assert-based test scripts in `scripts/*.test.mjs` wired into `npm run check`.

**Spec:** `modules/sw25-taka/docs/superpowers/specs/2026-12-12-class-tab-resource-headers-design.md` (approved 2026-12-12). Rule citations live in that spec (CR II pp. 97-102/106, CR III pp. 107-113, Magus Arts pp. 18-20/29-32/159/164-165, Abyss Breaker pp. 28-29, CR I p. 81).

## Global Constraints

- **No commits, pushes, releases, or deploys to GitHub without explicit user authorization.** Tasks end with verification + report only. (Deploying a *test copy* into `FoundryPortable\Data\systems\sw25-taka\` for live verification is allowed; it is not a release.)
- `npm run check` must exit 0 at the end (it runs `scripts/check.mjs` + every listed `scripts/*.test.mjs`); each new/changed suite must be individually green (`node scripts/<file>.test.mjs`, check `$LASTEXITCODE`).
- Handlebars templates: no numeric property access (`{{x.0}}` is rejected by `scripts/check.mjs`); use `{{#each}}`/`{{#if (eq ...)}}` and plain string/boolean fields from the context helper.
- Presentation only: no data-model changes (`template.json` `classResources` untouched), no behavior changes to resource actions, MP/HP formulas, or cast flows. Rule dynamics stay as-is (Edge/Rhythm/Qi min 0, Bard rhythms uncapped, Mental Power computed, cards are a consumable grid, MP is the shared pool bound via `data-resource-value="mp"`).
- Wizard tabs (Conjurer etc.) must remain **pixel-identical**: the `casting` and `mp` panel markup in the template is moved, not restyled.
- PowerShell only; temp scripts in `D:\Foundry Assets\temp\sw25-cdp\` or `C:\Users\bayus\AppData\Local\Temp\opencode`; reports in `D:\Foundry Assets\reports\sw25-taka\` (never inside `modules/sw25-taka/reports/`).
- Live verification: FoundryPortable world `kkk`, CDP port 9222 via `node temp\sw25-cdp\cdp-run.mjs <script.js>`; login at `/join` as Gamemaster; never serialize Foundry documents from `Runtime.evaluate`.

## Review Focus

1. **Unknown/other classes (Heritor, Rider, future classes)** must still get the art-only header (`layout: "art-only"`, `panels: []`) — test pins this in Task 1.
2. **Legacy actors with missing `classResources` sub-objects** must render 0s, not crash — Task 1 tests defaults from `undefined`.
3. **Delta clamp at 0** for Edge/Rhythm/Qi (rules: minimum 0, Abyss Breaker p. 28 analog / Magus Arts pp. 19, 29-31, CR II p. 106) — Task 3 test pins `Math.max(0, ...)` in the `adjust-class-resource` handler and `min: 0` in panels.
4. **Enhancer MP panel must carry `data-resource-value="mp"`** and read `../calculated.mpCurrent` / `../calculated.mpMax` / `../effectBadges.mpMax` so it stays in sync with the Combat Data MP crystal — Task 2 test pins these exact attributes inside the `mp` panel block.
5. **No dead references**: after the template switch, no `classTab.isTactician|isDarkHunter|isBard|isGeomancer|isAlchemist`, `class-resource-summary`, `alchemist-card-summary`, `class-wizard-header`, `increase-edge`, or `increase-rhythm` may remain in templates/module source (except deliberate keeps listed in Task 3); Task 5 runs the full `npm run check` which includes `check.mjs`'s template lint.

---

### Task 1: Pure header-descriptor module + unit tests (RED → GREEN)

**Files:**
- Create: `module/actor/class-tab-header.mjs`
- Create: `scripts/class-tab-headers.test.mjs`
- Modify: `package.json` (append `&& node scripts/class-tab-headers.test.mjs` to the `check` script)

**Interfaces:**
- Produces: `export function buildClassTabHeader({ nameKey, classType, classLevel, bonuses, classResources, classId })` returning:
  ```js
  { layout: "two-panels" | "one-panel" | "wide" | "art-only", art: true, panels: Panel[] }
  ```
  Panel shapes (all panels also carry `title`):
  - `{ kind: "casting", title: "Spellcasting", classId, rollValue, formula: "Class Level N + Intelligence Modifier" }` — `rollValue = classLevel + bonuses.intelligence`
  - `{ kind: "mp", title: "Mana Points" }` (template reads `../calculated`/`../effectBadges`)
  - `{ kind: "value", title: "Mental Power", value, formula: "Dark Hunter Level N + Spirit Modifier" }` — `value = classLevel + bonuses.spirit`
  - `{ kind: "stepper", title: "Edge", label: "Current Edge", path: "system.classResources.tactician.edge", value, min: 0 }`
  - `{ kind: "three-steppers", title: "Rhythm"|"Qi", items: [{ label, path, value, min: 0 }], bulk?: [{ action, icon, label }] }`
  - `{ kind: "cards", title: "Material Cards", rows: [{ label, cells: [{ rankLabel, path, value }] }] }`
  - Mapping: `classType === "wizard"` → panels `[casting, mp]`, layout `"two-panels"`; `nameKey` `"enhancer"` → `[mp]`, `"one-panel"`; `"dark hunter"` → `[value]`, one-panel; `"tactician"` → `[stepper]`, one-panel; `"bard"` → `[three-steppers Rhythm]`, one-panel; `"geomancer"` → `[three-steppers Qi]` with `bulk: [{action:"increase-all-qi",icon:"fa-plus",label:"All"},{action:"reset-qi",icon:"fa-rotate-left",label:"Reset"}]`, one-panel; `"alchemist"` → `[cards]` (colors red/green/blue/white/gold × ranks b/a/s/ss — the existing in-code set; the black-vs-blue question is out of scope), layout `"wide"`; any other Other-type class → `panels: []`, layout `"art-only"`.
  - All `value`s default to `Number(classResources?.… ?? 0)`; missing sub-objects must not throw.
- Consumes: nothing (pure function; no Foundry imports).

- [ ] **Step 1: Write the failing test** in `scripts/class-tab-headers.test.mjs` (node `assert/strict`, `import { buildClassTabHeader } from "../module/actor/class-tab-header.mjs"`): one test per mapping branch — wizard → two-panels `[casting, mp]` with `rollValue = level + int` and casting `formula` containing the level; enhancer → `[mp]` one-panel; dark hunter → `[value]` with `value = level + spirit` and formula containing "Spirit Modifier"; tactician → `[stepper]` with `path: "system.classResources.tactician.edge"`, `min: 0`; bard → three items with the three rhythm paths; geomancer → three qi paths + both bulk actions; alchemist → `wide` + 5 rows × 4 cells with paths like `system.classResources.alchemist.cards.red.b`; heritor/rider/unknown → `[]` + `art-only`; legacy-missing-resources → all values 0, no throw.
- [ ] **Step 2: Run** `node scripts/class-tab-headers.test.mjs` → expected FAIL (`buildClassTabHeader` not defined / module missing), `$LASTEXITCODE` non-zero.
- [ ] **Step 3: Implement** `buildClassTabHeader` in `module/actor/class-tab-header.mjs` per the interface above.
- [ ] **Step 4: Run** `node scripts/class-tab-headers.test.mjs` → PASS, `$LASTEXITCODE` 0.
- [ ] **Step 5: Add the suite to `package.json` `check`** and run `node scripts/check.mjs` → EXIT 0. **Do not commit** (awaiting authorization); report status.

### Task 2: Template — unified header block in `character-sheet.hbs`

**Files:**
- Modify: `templates/actor/character-sheet.hbs` (replace L329-334)
- Modify: `scripts/class-tab-headers.test.mjs` (add a "template" section reading the .hbs as text)

**Interfaces:**
- Consumes: `classTab.header` from Task 3 (Task 2 and 3 land together in the working tree; tests are text-based so order is safe). Wizard `casting`/`mp` inner markup must stay **byte-identical** to the current L329 strings (copy them verbatim into the new `{{#if (eq panel.kind "casting")}}` / `"mp"` branches, adjusting only the surrounding `{{#if classTab.isWizard}}` → panel loop).

- [ ] **Step 1: Write failing template assertions** in `scripts/class-tab-headers.test.mjs`: template contains `<div class="class-page-header class-page-header--{{classTab.header.layout}}">`; contains `{{#each classTab.header.panels as |panel|}}`; contains `data-action="adjust-class-resource"` with `data-delta="-1"` and `data-delta="1"` (circular `.resource-step` handles); the `mp` branch contains `data-resource-value="mp"`, `{{../calculated.mpCurrent}}`, `{{../calculated.mpMax}}`, `{{#with ../effectBadges.mpMax`; contains `<div class="class-art-placeholder"><span>Class art</span></div>` rendered unconditionally inside the header; does NOT contain `classTab.isTactician`, `classTab.isDarkHunter`, `classTab.isBard`, `classTab.isGeomancer`, `classTab.isAlchemist`, `class-resource-summary`, `alchemist-card-summary`, `class-wizard-header`, `increase-edge`, `increase-rhythm`; the casting branch still contains `data-action="roll-class-magic-power"` and `class="magic-power-roll"` and `class="casting-formula"`.
- [ ] **Step 2: Run** the suite → FAIL.
- [ ] **Step 3: Implement** the header block in `character-sheet.hbs` L329-334: one `<div class="class-page-header class-page-header--{{classTab.header.layout}}">` with `{{#each classTab.header.panels}}` dispatching on `panel.kind` (`casting`, `mp`, `value`, `stepper`, `three-steppers`, `cards`), then the art placeholder. `stepper`/`three-steppers` items render label + `<input type="number" name="{{item.path}}" value="{{item.value}}" min="0">` flanked by `<button type="button" class="resource-step" data-action="adjust-class-resource" data-path="{{item.path}}" data-delta="-1">−</button>` … `data-delta="1">+</button>`; geomancer bulk buttons keep `data-action="increase-all-qi"`/`reset-qi`; `value` panel renders `<strong class="class-resource-value">{{panel.value}}</strong>` + `<span class="panel-formula-inline">{{panel.formula}}</span>`; `cards` renders the existing `.material-card-*` grid from `panel.rows`. Keep `{{#each classTab.sections}}` below untouched.
- [ ] **Step 4: Run** the suite + `node scripts/check.mjs` → PASS / EXIT 0 (check.mjs validates the no-numeric-access rule on the new markup).
- [ ] **Step 5: No commit.** Report status.

### Task 3: Wire descriptor + handlers in `module/actor/actor-sheet.mjs`

**Files:**
- Modify: `module/actor/actor-sheet.mjs` (import + classTabs loop L520-545; action handlers L787-818)
- Modify: `scripts/class-tab-headers.test.mjs` (source assertions on actor-sheet.mjs)

**Interfaces:**
- Consumes: `buildClassTabHeader` from Task 1. Produces: `tab.header` on each classTab; `tab.isWizard`, `tab.classId`, `tab.classLevel`, `tab.magicPower` stay (used by `wizardClassTabs` at L546 and template L207 Combat Data magic-power list — keep those working).

- [ ] **Step 1: Failing source assertions**: actor-sheet.mjs imports `buildClassTabHeader` from `./class-tab-header.mjs`; the classTabs loop sets `tab.header = buildClassTabHeader({ nameKey, classType: type, classLevel: tab.classLevel, bonuses, classResources: system.classResources, classId: tab.classId })`; no longer sets `isGeomancer|isAlchemist|isBard|isDarkHunter|isTactician` or `materialCardRows`; handler `[data-action='adjust-class-resource']` exists reading `dataset.path`/`dataset.delta` and clamping with `Math.max(0, current + delta)`; handlers `increase-edge` and `increase-rhythm` are gone; `increase-all-qi` and `reset-qi` remain.
- [ ] **Step 2: Run** suite → FAIL.
- [ ] **Step 3: Implement**: import the helper; in the loop replace the flag block (L527-544) with the single `tab.header = …` call (keep L523-526, L532's `mentalPower` only if still referenced — the template no longer uses it, so it may be dropped; `tab.magicPower` stays for the casting panel and L207 list); replace the `increase-edge`/`increase-rhythm` handlers with one `adjust-class-resource` handler (`const delta = Number(dataset.delta || 0); const current = Number(getProperty(this.actor.system, path) ?? 0)` — use the same dotted-path read style already used elsewhere in the file — `await this.actor.update({ [path]: Math.max(0, current + delta) })`); keep `increase-all-qi`/`reset-qi` unchanged.
- [ ] **Step 4: Run** the suite + `node scripts/check.mjs` → PASS / EXIT 0.
- [ ] **Step 5: No commit.** Report status.

### Task 4: CSS — `.class-page-header` + resource panels in `styles/sw25.css`

**Files:**
- Modify: `styles/sw25.css` (replace `.class-wizard-header` L576 and `.class-resource-summary`/`.alchemist-card-summary` L602-613 blocks)
- Modify: `scripts/class-tab-headers.test.mjs` (css source assertions)

**Interfaces:**
- Consumes: the class names emitted by Task 2 (`class-page-header`, `--two-panels|--one-panel|--wide|--art-only`, `class-resource-panel`, `resource-step`, `panel-formula`, `material-card-*`).

- [ ] **Step 1: Failing css assertions**: stylesheet contains `.class-page-header { display:grid; gap:12px; align-items:stretch; margin-bottom:12px; }` with `--two-panels { grid-template-columns:197px 197px 1fr; }` (the old wizard proportions), `--one-panel { grid-template-columns:260px 1fr; }`, `--wide { grid-template-columns:1fr; }`, `--art-only { grid-template-columns:1fr; }`; contains `.class-resource-panel` mirroring `.class-casting-summary` (flex column; h2 bar `background: rgba(100,95,85,.12); border-bottom: 2px solid #4b4742;`; `.panel-formula` footer = old `.casting-formula` style: `margin-top:auto; font-size:9px; font-style:italic; color:#6f6455; border-top:1px solid #e5dcc6; padding-top:5px;`); `.resource-step` circular 24px like the old `.resource-increment`; `.class-art-placeholder` unchanged; old `.class-wizard-header`, `.class-resource-summary`, `.alchemist-card-summary`, `.resource-mini-button` rules removed (no template references remain).
- [ ] **Step 2: Run** suite → FAIL.
- [ ] **Step 3: Implement** the CSS per above. Keep `.class-casting-summary`/`.casting-formula`/`.panel-mp`/`.class-art-placeholder`/`.material-card-*` rules so the wizard tab stays pixel-identical; the new resource panels reuse the same look via `.class-resource-panel`.
- [ ] **Step 4: Run** the suite + `node scripts/check.mjs` → PASS / EXIT 0.
- [ ] **Step 5: No commit.** Report status.

### Task 5: Full battery green

- [ ] **Step 1: Run** `npm run check` in `modules\sw25-taka` (PowerShell) → every suite prints its success lines and `$LASTEXITCODE` is 0; count the suites (previous baseline: 82).
- [ ] **Step 2: Run each new/changed assertion file individually** (`node scripts/class-tab-headers.test.mjs`) → EXIT 0.
- [ ] **Step 3: No commit.** Report the green run.

### Task 6: Live verification in FoundryPortable (world `kkk`) + report

**Files:**
- Deploy: copy `modules\sw25-taka\` (excluding `.git`) over `D:\Foundry Assets\FoundryPortable\Data\systems\sw25-taka\` (real copy, no junctions)
- Create: CDP scripts in `D:\Foundry Assets\temp\sw25-cdp\` (e.g. `cth-*.js`); screenshots to `temp\sw25-cdp\`
- Create: `D:\Foundry Assets\reports\sw25-taka\2026-12-12-class-tab-resource-headers.md` and ledger `D:\Foundry Assets\temp\sw25-cdp\2026-12-12-class-tab-headers-ledger.md`

- [ ] **Step 1:** Relaunch Foundry (`Start-Process … -WorkingDirectory "…\App" -ArgumentList @('--remote-debugging-port=9222','--world=kkk')`), wait ~28 s, `Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:30000/game"` → 200.
- [ ] **Step 2:** CDP login (Gamemaster), then via `node temp\sw25-cdp\cdp-run.mjs`: list actors; open Lola (`whiSSPNozcfCcxJP`) and any actor with Dark Hunter/Rider (Nion `A1hV9L4Qhv9Aryib`); if no actor has Enhancer/Bard/Geomancer/Alchemist/Heritor classes, create a **scratch character actor**, add one class item per name (`Item.create({ type: "class", name, system: { classType: "other", level: 2 } }, { parent: actor })`), render its sheet, click each `class-*` tab, and assert in-page: each tab panel has `.class-page-header`, the right `.class-resource-panel` kind, `.class-art-placeholder` present, and for the Enhancer tab the MP input has `data-resource-value="mp"`; click a `+`/`−` handle on Tactician Edge and assert `system.classResources.tactician.edge` changes +1/−1 clamped at 0 (read via a plain `{ edge: actor.system.classResources.tactician.edge }` — never serialize the actor). Screenshot each tab.
- [ ] **Step 3:** Delete the scratch actor (cleanup), stop Foundry unless the user asks to keep it running.
- [ ] **Step 4:** Dispatch a **vision-capable** subagent (`model: "gateway/nvidia/nemotron-3.5-super-vl-120b-a12b"`) to compare the screenshots against `D:\Foundry Assets\style-references\conjurer.png` and list any remaining visual gaps.
- [ ] **Step 5:** Write the report (`reports/sw25-taka/2026-12-12-class-tab-resource-headers.md`: what changed, files, tests run with exit codes, live-verification results incl. vision comparison, screenshots list, open item black-vs-blue cards) and the ledger. **No commit, no release.**
