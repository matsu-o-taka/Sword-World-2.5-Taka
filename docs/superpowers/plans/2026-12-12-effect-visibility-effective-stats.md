# Effect Visibility and Effective Stats Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every persistent effect state what it modifies in the Effects tab, and render every character-sheet number an effect changes as the effective value in green (positive) or red (negative), with the base value in the tooltip and no change to stored data.

**Architecture:** Add one pure presentation helper for effective values and one pure formatter for effect summaries. Wire them into the existing `actor-sheet` context preparation, the Effects-tab row builder, the character-sheet template, and the inspector. Fix the "base" calculations so they exclude all effect contributions (including ability modifiers that flow through ability bonuses). Extend effective HP/MP maxima to include ability modifiers. No schema changes and no mechanical restriction enforcement.

**Tech Stack:** Foundry VTT v14, vanilla ES modules (`.mjs`), Handlebars `.hbs`, plain CSS, Node 24 test scripts run from PowerShell.

**Spec:** `docs/superpowers/specs/2026-12-12-effect-visibility-effective-stats-design.md`

## Global Constraints

- Presentation only: never write to an Actor/Item document from a render path; stored values stay intact (DEC-28).
- No schema change: use the existing `system.changes`, `system.condition` and `system.rules`; schema stays v1 (DEC-41).
- No mechanical enforcement: do not call `sw25ConditionCannotAct`/`sw25ConditionImmobile` from casting, attack or movement paths.
- Palette: green `#1e6b34` for positive, red `#a1281c` for negative.
- Remove the old `+2`/`-1` badges wherever the value itself is now colored.
- Tests are plain Node scripts importing from `../module/...mjs`; register every new suite in `package.json` `"check"`.
- Handlebars must not use numeric property access (`{{x.0}}`); `scripts/check.mjs` rejects it.
- Windows/PowerShell only; no Unix utilities. Run `npm run check` from `D:\Foundry Assets\modules\sw25-taka`.
- Do not commit, push or release without explicit user authorization. This plan uses `git commit` steps; if the user has not authorized commits, stop after each task's tests and ask.

## Review Focus

- **Zero-valued change** (`value: 0`): must display `0`, never `—`; Handlebars treats `0` as falsy.
- **Ability modifier that does not move the bonus** (e.g. 16→17): the score is colored, the bonus is not; never fake a bonus change.
- **Malformed change** (missing key, non-numeric value, unknown target): summary keeps the raw key, no crash, no invented value.
- **Effect with no mechanics** (no changes, no condition, no rules): row says "No mechanical changes", not blank.
- **Condition without a restriction** (`prone`): summary shows the condition label but no consequence chip.

---

### Task 1: Pure effective-display helpers

**Files:**
- Create: `module/actor/effective-display.mjs`
- Test: `scripts/effective-display.test.mjs`
- Modify: `package.json` (add the suite to `"check"`)

**Interfaces:**
- Consumes: nothing (pure, no Foundry imports).
- Produces:
  - `SW25_ABILITY_KEYS` — `["dexterity","agility","strength","vitality","intelligence","spirit"]`.
  - `sw25EffectiveDisplay(base, effective) -> { value: number, base: number, modifier: number, changed: boolean, cls: string, title: string }`.
  - `sw25BaseAbilityScores(abilities, modifiers) -> Record<ability, number>`.
  - `sw25AbilityBonuses(scores) -> Record<ability, number>` (`Math.floor(score / 6)`).

- [ ] **Step 1: Write the failing test**

```js
import assert from "node:assert/strict";
import { sw25EffectiveDisplay, sw25BaseAbilityScores, sw25AbilityBonuses } from "../module/actor/effective-display.mjs";

const up = sw25EffectiveDisplay(16, 18);
assert.equal(up.value, 18);
assert.equal(up.base, 16);
assert.equal(up.modifier, 2);
assert.equal(up.changed, true);
assert.equal(up.cls, "sw25-effective sw25-effective--up");
assert.equal(up.title, "Base 16 (+2)");

const down = sw25EffectiveDisplay(16, 14);
assert.equal(down.cls, "sw25-effective sw25-effective--down");
assert.equal(down.title, "Base 16 (-2)");

const same = sw25EffectiveDisplay(16, 16);
assert.equal(same.changed, false);
assert.equal(same.cls, "");
assert.equal(same.title, "");

const broken = sw25EffectiveDisplay(undefined, Number.NaN);
assert.equal(broken.value, 0);
assert.equal(broken.changed, false);

assert.deepEqual(
  sw25BaseAbilityScores({ dexterity: 18 }, { dexterity: 2 }),
  { dexterity: 16, agility: 0, strength: 0, vitality: 0, intelligence: 0, spirit: 0 }
);
assert.equal(sw25AbilityBonuses({ dexterity: 18 }).dexterity, 3);
assert.equal(sw25AbilityBonuses({ dexterity: 17 }).dexterity, 2);
console.log("effective-display.test.mjs: OK");
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node scripts/effective-display.test.mjs`
Expected: FAIL — `Cannot find module .../effective-display.mjs`.

- [ ] **Step 3: Implement the helpers**

Create `module/actor/effective-display.mjs`. `sw25EffectiveDisplay` coerces both arguments with `Number`, falls back to `0` for non-finite input, computes `modifier = effective - base`, and formats `title` as `` `Base ${base} (${modifier > 0 ? "+" : ""}${modifier})` `` when `changed`. `sw25BaseAbilityScores` returns every key, subtracting `Number(modifiers[key] ?? 0)`. `sw25AbilityBonuses` returns `Math.floor(Number(scores[key] ?? 0) / 6)` for every key.

- [ ] **Step 4: Register the suite and run it**

Add `&& node scripts/effective-display.test.mjs` to the end of `package.json` `"check"` (before the closing quote). Run `node scripts/effective-display.test.mjs`.
Expected: `effective-display.test.mjs: OK`.

- [ ] **Step 5: Commit**

```bash
cd "D:/Foundry Assets/modules/sw25-taka"
git add module/actor/effective-display.mjs scripts/effective-display.test.mjs package.json
git commit -m "feat: add effective-display presentation helpers"
```

---

### Task 2: Mechanical summary for effects

**Files:**
- Modify: `module/effects/effects-tab.mjs` (imports at top; `describeSw25Effect` ~L421-546; `prepareSw25EffectRows` ~L568-614)
- Test: `scripts/effects-visibility.test.mjs`
- Modify: `package.json`

**Interfaces:**
- Consumes: `EFFECT_TARGETS` from `./targets.mjs`; `SW25_CONDITION_LABELS`, `SW25_CONDITION_RESTRICTIONS` from `./conditions.mjs`; `SW25_RULE_ELEMENTS` from `./rule-elements.mjs`.
- Produces:
  - `describeSw25Mechanics({ changes, condition, rules }) -> { parts: Array<object>, summary: string, consequence: string|null }`.
  - `describeSw25Effect(...)` gains `changesSummary: string`, `consequence: string|null`, and each `changes[]` entry gains `label: string|null`, `signedValue: string|null`, `reserved: boolean`.
  - `prepareSw25EffectRows` rows gain `changesSummary`, `consequence`, `changes`.

- [ ] **Step 1: Write the failing test**

```js
import assert from "node:assert/strict";
import { describeSw25Mechanics, describeSw25Effect } from "../module/effects/effects-tab.mjs";

const mech = describeSw25Mechanics({
  changes: [
    { key: "combat.defense", type: "add", value: 2 },
    { key: "combat.accuracy", type: "subtract", value: 1 },
    { key: "special.damageMatrix", type: "add", value: 3 },
    { key: "not.a.target", type: "add", value: 1 }
  ],
  condition: "asleep",
  rules: [{ key: "damageVulnerability" }]
});
assert.equal(
  mech.summary,
  "Defense +2 · Accuracy -1 · Damage Matrix (special) · not.a.target +1 · Condition: Asleep · Damage Vulnerability"
);
assert.deepEqual(mech.consequence, "Cannot act and move");
assert.equal(mech.parts.find(p => p.key === "special.damageMatrix").reserved, true);

const empty = describeSw25Mechanics({});
assert.equal(empty.summary, "No mechanical changes");
assert.equal(empty.consequence, null);

const zero = describeSw25Mechanics({ changes: [{ key: "combat.defense", type: "add", value: 0 }] });
assert.equal(zero.summary, "Defense 0");

const malformed = describeSw25Mechanics({ changes: [{ key: "combat.defense", type: "add", value: "abc" }] });
assert.equal(malformed.summary, "Defense");

const prone = describeSw25Mechanics({ condition: "prone" });
assert.equal(prone.summary, "Condition: Prone");
assert.equal(prone.consequence, null);

const stub = {
  id: "e1",
  name: "Protection II",
  system: {
    family: "Protection", rank: 2, successValue: 0, schemaVersion: 1,
    changes: [{ key: "combat.defense", type: "add", value: 2 }],
    condition: "asleep", rules: [], durationAnchor: null
  }
};
const described = describeSw25Effect(stub);
assert.equal(described.changesSummary, "Defense +2 · Condition: Asleep");
assert.equal(described.consequence, "Cannot act and move");
assert.equal(described.changes[0].label, "Defense");
assert.equal(described.changes[0].signedValue, "+2");
assert.equal(described.changes[0].reserved, false);
console.log("effects-visibility.test.mjs: OK");
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node scripts/effects-visibility.test.mjs`
Expected: FAIL — `describeSw25Mechanics` is not exported.

- [ ] **Step 3: Implement `describeSw25Mechanics` and integrate**

In `module/effects/effects-tab.mjs`:

- Import `EFFECT_TARGETS`, `SW25_CONDITION_LABELS`, `SW25_CONDITION_RESTRICTIONS`, `SW25_RULE_ELEMENTS`.
- Add the exported pure function. Per arithmetic change: resolve `EFFECT_TARGETS[change.key]`; if absent, label is the raw key and `kind: "unknown"`; if `target.treatment === "reserved"`, label is `` `${target.label} (special)` `` and `reserved: true`; otherwise label is `target.label` and `signedValue` is `+N`/`-N`/`0` using `type === "subtract" ? -1 : 1`. Condition part: label `SW25_CONDITION_LABELS[id] ?? id`, `kind: "condition"`. Rule part: `SW25_RULE_ELEMENTS[key]?.label ?? key`, `kind: "rule"`. `summary` joins labels (arithmetic labels include the signed value; condition part is `Condition: <label>`) with `" · "`, or `"No mechanical changes"`. `consequence` comes from `SW25_CONDITION_RESTRICTIONS[condition]`: both flags → `"Cannot act and move"`, `cannotAct` → `"Cannot act"`, `immobile` → `"Immobile"`, none/absent → `null`.
- In `describeSw25Effect`, replace the inline `changes` mapping with a call to `describeSw25Mechanics({ changes: system.changes, condition: system.condition, rules: system.rules })`; keep the existing `{key,type,value,phase,priority}` fields and add `label`, `signedValue`, `reserved` from the matching part. Return `changesSummary: mechanics.summary` and `consequence: mechanics.consequence`.
- In `prepareSw25EffectRows`, add `changesSummary`, `consequence` and `changes` to each row.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node scripts/effects-visibility.test.mjs`
Expected: `effects-visibility.test.mjs: OK`.

- [ ] **Step 5: Register the suite and run it**

Add `&& node scripts/effects-visibility.test.mjs` to `package.json` `"check"`.
Run: `node scripts/effects-visibility.test.mjs`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
cd "D:/Foundry Assets/modules/sw25-taka"
git add module/effects/effects-tab.mjs scripts/effects-visibility.test.mjs package.json
git commit -m "feat: describe effect mechanics in the Effects tab data"
```

---

### Task 3: True base values and `effectDisplay` in the sheet context

**Files:**
- Modify: `module/actor/actor-sheet.mjs` — imports; `bonuses`/`calculated` init ~L325-346; bases ~L442-493; badges block ~L495-520; tab loop ~L521-540; `officialAbilities` ~L547-561; skill entries ~L615-645; magic-power display ~L527 and roll handler ~L1161-1175
- Modify: `module/actor/class-tab-header.mjs` — `buildClassTabHeader` args and casting/value panels
- Test: extend `scripts/effective-display.test.mjs` (base/floor cases already covered) and `scripts/class-tab-headers.test.mjs`

**Interfaces:**
- Consumes: `sw25EffectiveDisplay`, `sw25BaseAbilityScores`, `sw25AbilityBonuses` from Task 1; `sw25EffectiveResourceMaximum` (already imported).
- Produces: `context.effectDisplay` with one entry per displayed number; `context.calculated.baseAbilities` / `baseBonuses` / `monsterKnowledgeBase` / `normalMoveBase` / `fullMoveBase`; `officialAbilities[].abilities[].scoreDisplay` / `bonusDisplay`; skill rows `effectDisplay`; class tabs `magicPowerBase` / `magicPowerDisplay`; header panels `rollDisplay` / `valueDisplay`.

- [ ] **Step 1: Add the failing test for the builder**

In `scripts/class-tab-headers.test.mjs`, after the existing wizard header assertions, add:

```js
const wizardWithEffects = buildClassTabHeader({
  nameKey: "conjurer", classType: "wizard", classLevel: 3,
  bonuses: { intelligence: 3, spirit: 1 },
  baseBonuses: { intelligence: 2, spirit: 1 }
});
assert.equal(wizardWithEffects.panels[0].rollValue, 6);
assert.equal(wizardWithEffects.panels[0].rollValueBase, 5);
assert.equal(wizardWithEffects.panels[0].rollDisplay.value, 6);
assert.equal(wizardWithEffects.panels[0].rollDisplay.cls, "sw25-effective sw25-effective--up");

const dhWithEffects = buildClassTabHeader({
  nameKey: "dark hunter", classType: "other", classLevel: 4,
  bonuses: { intelligence: 0, spirit: 4 },
  baseBonuses: { intelligence: 0, spirit: 3 }
});
assert.equal(dhWithEffects.panels[0].valueDisplay.value, 8);
assert.equal(dhWithEffects.panels[0].valueDisplay.cls, "sw25-effective sw25-effective--up");
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node scripts/class-tab-headers.test.mjs`
Expected: FAIL — `rollValueBase` is undefined.

- [ ] **Step 3: Update `buildClassTabHeader`**

Import `sw25EffectiveDisplay` from `./effective-display.mjs`. Add optional `baseBonuses` (default `bonuses`) to the args. For the wizard casting panel set `rollValue = level + num(bonuses?.intelligence)`, `rollValueBase = level + num(baseBonuses?.intelligence)`, `rollDisplay = sw25EffectiveDisplay(rollValueBase, rollValue)`. For the Dark Hunter value panel do the same with `value`/`valueBase`/`valueDisplay`. No other panel changes.

- [ ] **Step 4: Run it to verify it passes**

Run: `node scripts/class-tab-headers.test.mjs`
Expected: PASS.

- [ ] **Step 5: Compute and expose the base values**

In `module/actor/actor-sheet.mjs`, import the Task 1 helpers. Immediately after `bonuses` (~L333) add `baseAbilities = sw25BaseAbilityScores(abilities, effectLedger.abilities)` and `baseBonuses = sw25AbilityBonuses(baseAbilities)`; expose both on `context.calculated`. Set `normalMoveBase = baseAbilities.agility` and `fullMoveBase = baseAbilities.agility * 3` in the `calculated` object. In every derived base, replace `bonuses.<key>` with `baseBonuses.<key>`: `initiativeBase` (agility), `fortitudeBase` (vitality), `willpowerBase` (spirit), `evasionBase` (agility), `accuracyBase` (dexterity), `extraDamageBase` (strength), `magicPowerBase` (intelligence). Effective formulas stay unchanged. Add `context.calculated.monsterKnowledgeBase` using `baseBonuses.intelligence` in the same expression that builds `monsterKnowledge`.

- [ ] **Step 6: Build `context.effectDisplay`**

Replace the `context.effectBadges` block with `context.effectDisplay = { ... }` built with `sw25EffectiveDisplay(base, effective)` for: `fortitude`, `willpower`, `defense`, `magicalDefense`, `evasion`, `accuracy`, `extraDamage`, `magicPower`, `initiative`, `hpMax`, `mpMax`, `normalMove`, `fullMove`, `monsterKnowledge`, and the six ability bonuses (`abilityDexterity` … `abilitySpirit`, base `baseBonuses`, effective `bonuses`). Replace `hpMaxEffective`/`mpMaxEffective` with `sw25EffectiveResourceMaximum(this.actor, "hp"/"mp")`. Remove the now-unused `effectBadge` helper.

- [ ] **Step 7: Attach displays to abilities, skills and class tabs**

In `officialAbilities`, add `scoreDisplay: sw25EffectiveDisplay(scoreBase, score)` and `bonusDisplay: sw25EffectiveDisplay(baseBonuses[ability], bonuses[ability])` to each ability row (derive the ability name from `letterAbility[ability.key]`). In `buildSkillEntry`, change `baseMod` to use `baseBonuses[def.ability]` and add `effectDisplay: sw25EffectiveDisplay(baseMod, mod)`. In the class-tab loop, set `tab.magicPowerBase = tab.classLevel + baseBonuses.intelligence`, `tab.magicPower = tab.magicPowerBase + Number(effectLedger.combat?.magicPower ?? 0) + skillAllEffect`, and `tab.magicPowerDisplay = sw25EffectiveDisplay(tab.magicPowerBase, tab.magicPower)`. Pass `baseBonuses` to `buildClassTabHeader`. Keep the magic-power roll handler (~L1161) math unchanged.

- [ ] **Step 8: Run the full targeted tests**

Run: `node scripts/effective-display.test.mjs && node scripts/class-tab-headers.test.mjs`
Expected: both print OK.

- [ ] **Step 9: Commit**

```bash
cd "D:/Foundry Assets/modules/sw25-taka"
git add module/actor/actor-sheet.mjs module/actor/class-tab-header.mjs scripts/class-tab-headers.test.mjs
git commit -m "feat: compute true base values and effective-display entries for the sheet"
```

---

### Task 4: Render the effective values and effect summaries

**Files:**
- Modify: `templates/actor/character-sheet.hbs` — skill headers ~L67-76; abilities ~L133-148; Monster Knowledge ~L171; Initiative ~L173; Movement ~L175; HP ~L183-185; MP ~L195-197; combat data MP panel ~L332; Defense/Fort/Will ~L203; Accuracy/Extra Damage ~L250; wizard Magic Power ~L210; class-tab casting/value panels ~L331/L333; Effects rows ~L298-316
- Modify: `templates/apps/effect-inspector.hbs` — add the Effect section and label/signed columns
- Modify: `styles/sw25.css` — effective-value colors, summary line, consequence chip; remove the badge rules
- Modify: `scripts/class-tab-headers.test.mjs` (replace the badge assertion)

**Interfaces:**
- Consumes: `context.effectDisplay`, `ability.scoreDisplay` / `bonusDisplay`, `skill.effectDisplay`, `tab.magicPowerDisplay`, `panel.rollDisplay` / `valueDisplay`, `row.changesSummary` / `row.consequence`, `effect.changesSummary` / `consequence` / `changes[].label` / `signedValue`.
- Produces: rendered UI only.

- [ ] **Step 1: Update the failing template assertion**

In `scripts/class-tab-headers.test.mjs`, replace the line asserting the old badge with:

```js
assert.ok(characterSheet.includes("panel.rollDisplay.cls"), "casting panel uses the effective display");
assert.ok(!characterSheet.includes("sw25-mod-badge"), "old effect badges are gone from the sheet");
assert.ok(characterSheet.includes("row.changesSummary"), "Effects rows show the mechanical summary");
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node scripts/class-tab-headers.test.mjs`
Expected: FAIL — `row.changesSummary` is not in the template yet.

- [ ] **Step 3: Update the character-sheet template**

Use the precomputed `cls`/`title` strings directly. Concretely:

- Skills group headers: `<small class="{{effectDisplay.abilityDexterity.cls}}" title="{{effectDisplay.abilityDexterity.title}}">Ability Score Bonus {{calculated.bonuses.dexterity}}</small>` (one per ability).
- Skill mod button: wrap the number in `<span class="{{skill.effectDisplay.cls}}" title="{{skill.effectDisplay.title}}">{{skill.mod}}</span>`.
- Ability score: `<strong class="{{ability.scoreDisplay.cls}}" title="{{ability.scoreDisplay.title}}">{{ability.scoreDisplay.value}}</strong>`; bonus orb the same with `bonusDisplay`.
- Monster Knowledge / Initiative / Defense / Magical Defense / Fortitude / Willpower / Accuracy / Extra Damage: apply `class="{{effectDisplay.<key>.cls}}" title="{{effectDisplay.<key>.title}}"` to the `<strong>` and keep the existing effective value expression.
- Movement: `<input ... value="{{effectDisplay.normalMove.value}}" class="{{effectDisplay.normalMove.cls}}" title="{{effectDisplay.normalMove.title}}">` and the same for `fullMove`.
- HP: `<input class="twin-max <class>" title="<title>" value="{{calculated.hpMaxEffective}}" ...>`; delete the now-empty `twin-badges` div. MP: same with `mpMaxEffective`, both in Combat Data and in the class-tab MP panel (~L332).
- Wizard Magic Power (~L210): `<strong class="{{wizardTab.magicPowerDisplay.cls}}" title="{{wizardTab.magicPowerDisplay.title}}">{{wizardTab.magicPowerDisplay.value}}</strong>`.
- Class-tab casting panel (~L331): `<strong class="{{panel.rollDisplay.cls}}" title="{{panel.rollDisplay.title}}">{{panel.rollDisplay.value}}</strong>`; value panel (~L333): `class="class-resource-value {{panel.valueDisplay.cls}}"` and the same title/`value`.
- Effects row (~L300-304): make `effect-name-cell` a two-row grid. Keep the icon and wrap the name + review flag in `<span class="effect-name-line">…</span>`; add `<span class="effect-summary">{{row.changesSummary}}{{#if row.consequence}}<span class="effect-consequence">{{row.consequence}}</span>{{/if}}</span>`. Apply the same `.effect-name-line` wrapper to the native-status row (~L288-291) so its name and badge stay on one line.

- [ ] **Step 4: Update the inspector**

Before the "Changes" section add:

```hbs
<section class="sw25-effect-inspector-section">
  <h3>Effect</h3>
  <p class="sw25-effect-inspector-summary">{{effect.changesSummary}}</p>
  {{#if effect.consequence}}<p class="sw25-effect-inspector-consequence">{{effect.consequence}}</p>{{/if}}
</section>
```

In the changes table add a `Target` column rendering `{{change.label}}` and render `{{change.signedValue}}` instead of `{{change.value}}` (so `0` displays).

- [ ] **Step 5: Update the CSS**

Replace the `.sw25-mod-badge` block (~L3855-3868) with `.sw25-effective--up { color: #1e6b34; }` and `.sw25-effective--down { color: #a1281c; }`. Add:

```css
.effects-panel .effect-name-cell {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  grid-template-rows: auto auto;
  column-gap: 8px;
  row-gap: 2px;
  align-items: center;
}
.effects-panel .effect-name-cell .effect-icon { grid-column: 1; grid-row: 1 / span 2; align-self: start; }
.effects-panel .effect-name-line { grid-column: 2; display: flex; align-items: center; gap: 6px; min-width: 0; }
.effects-panel .effect-summary { grid-column: 2; font-size: 10px; color: #5a4d3c; overflow-wrap: anywhere; }
.effects-panel .effect-consequence {
  display: inline-block; margin-left: 6px; padding: 0 5px; border-radius: 3px;
  font-size: 9px; font-weight: bold; text-transform: uppercase;
  color: #f2ece1; background: #6b3a2a;
}
```

Add `.sw25-effect-inspector-summary` / `.sw25-effect-inspector-consequence` styling near the inspector rules.

- [ ] **Step 6: Run the template tests and the full check**

Run: `node scripts/class-tab-headers.test.mjs && node scripts/effects-visibility.test.mjs && npm run check`
Expected: EXIT 0; `npm run check` prints `Validated … : 85 modules` (or the current module count) and no Handlebars numeric-access errors.

- [ ] **Step 7: Commit**

```bash
cd "D:/Foundry Assets/modules/sw25-taka"
git add templates/actor/character-sheet.hbs templates/apps/effect-inspector.hbs styles/sw25.css scripts/class-tab-headers.test.mjs
git commit -m "feat: render effective stats and effect summaries on the sheet"
```

---

### Task 5: Effective HP/MP maxima include ability modifiers

**Files:**
- Modify: `module/effects/effective-values.mjs` (`sw25EffectiveResourceMaximum` ~L119-124; prepared maxima ~L199-212)
- Test: `scripts/resource-maxima.test.mjs`

**Interfaces:**
- Consumes: the prepared `ledger.abilities`.
- Produces: `system.hp.maxEffective` / `system.mp.maxEffective` = stored/formula base + ability modifier (Vitality for HP, Spirit for MP) + `resource.*Max` ledger entry; `sw25EffectiveResourceMaximum` returns the prepared `maxEffective` when present and computes the same sum otherwise.

- [ ] **Step 1: Write the failing test**

In `scripts/resource-maxima.test.mjs`, after the prepared-maxima block, add:

```js
const vitalityBoost = stubActor({
  system: { hp: { max: 13, value: 6 }, mp: { max: 17, value: 9 } },
  effects: [abilityEffect("ability.vitality", 2), abilityEffect("ability.spirit", 3)]
});
prepareSw25EffectiveValues(vitalityBoost);
assert.equal(vitalityBoost.system.hp.maxEffective, 15, "HP max includes the Vitality effect");
assert.equal(vitalityBoost.system.mp.maxEffective, 20, "MP max includes the Spirit effect");
assert.equal(sw25EffectiveResourceMaximum(vitalityBoost, "hp"), 15, "accessor reads the prepared maximum");
```

If `abilityEffect` does not exist in that file, add it beside `hpEffect`:

```js
function abilityEffect(key, value) {
  return { type: "sw25Effect", disabled: false, system: { changes: [{ key, type: "add", value }] } };
}
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node scripts/resource-maxima.test.mjs`
Expected: FAIL — HP maxEffective is 13, expected 15.

- [ ] **Step 3: Implement**

In `prepareSw25EffectiveValues`, map `hp → "vitality"` and `mp → "spirit"`, and set `holder.maxEffective = Math.max(0, base + Number(ledger.abilities?.[abilityKey] ?? 0) + Number(ledger.resources?.[key] ?? 0))`.

In `sw25EffectiveResourceMaximum`, return `Math.max(0, holder.maxEffective)` when it is a finite number; otherwise fall back to `characterResourceMaximum(actor, resource) + ability modifier + resource modifier` using the same ledger accessor (do not double-count).

- [ ] **Step 4: Run the test to verify it passes**

Run: `node scripts/resource-maxima.test.mjs`
Expected: PASS.

- [ ] **Step 5: Run the full check**

Run: `npm run check`
Expected: EXIT 0.

- [ ] **Step 6: Commit**

```bash
cd "D:/Foundry Assets/modules/sw25-taka"
git add module/effects/effective-values.mjs scripts/resource-maxima.test.mjs
git commit -m "fix: include ability modifiers in effective HP/MP maxima"
```

---

### Task 6: Live verification, documentation and ledger

**Files:**
- Create: `temp/sw25-cdp/effect-visibility-check.js` (CDP script; run with `node temp/sw25-cdp/cdp-run.mjs effect-visibility-check.js`)
- Create: `reports/sw25-taka/2026-12-12-effect-visibility.md`
- Create: `temp/sw25-cdp/2026-12-12-effect-visibility-ledger.md`
- Modify: `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md` (Phase 5 section: record the visibility delivery and the explicit descoping of enforcement)

**Interfaces:**
- Consumes: the running Foundry client (world `kkk`) and the deployed system.
- Produces: evidence and documentation.

- [ ] **Step 1: Deploy the dev tree and launch Foundry**

Copy `modules/sw25-taka` (excluding `.git`) to `FoundryPortable\Data\systems\sw25-taka`, then launch:

```powershell
Get-Process "Foundry Virtual Tabletop" -ErrorAction SilentlyContinue | Stop-Process -Force
Remove-Item "D:\Foundry Assets\FoundryPortable\Config\options.json.lock" -ErrorAction SilentlyContinue
Start-Process "D:\Foundry Assets\FoundryPortable\App\Foundry Virtual Tabletop.exe" -WorkingDirectory "D:\Foundry Assets\FoundryPortable\App" -ArgumentList @('--remote-debugging-port=9222','--world=kkk') -PassThru
```

Wait ~28 s and confirm `Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:30000/game"` returns 200.

- [ ] **Step 2: Create the scratch effect and assert the display**

Log in as Gamemaster (`temp/sw25-cdp/login.js`), then in the CDP script: on Lola (`whiSSPNozcfCcxJP`), call `applySw25Effect` with a scratch family `Plan Check`, `changes: [{ key: "ability.dexterity", type: "add", value: 2 }, { key: "combat.defense", type: "add", value: 1 }]`, `condition: "asleep"`, a manual duration. Open the character sheet, read:
- the Dexterity score text and its computed color (via `getComputedStyle`) — expect the effective score and `rgb(30, 107, 52)`;
- the Defense value color — same green;
- `actor.system.abilityBases`/`abilityAdjustments` unchanged;
- the Effects row `.effect-summary` text contains `Dexterity +2`, `Defense +1`, `Condition: Asleep` and the `.effect-consequence` contains `Cannot act and move`.

Take a screenshot and save it under `temp/sw25-cdp/`.

- [ ] **Step 3: Remove the scratch effect and verify restoration**

Call `removeSw25Effect(actor, effectId)`, re-render, and assert the score and Defense return to their base values with no `sw25-effective` class. Stop Foundry.

- [ ] **Step 4: Write the report and ledger**

`reports/sw25-taka/2026-12-12-effect-visibility.md`: what shipped, the files changed, test results (each suite + `npm run check` exit code), the live checks with their observed values, the explicit descoping of M06/M07 enforcement, and the known limit that a small ability modifier may not move a derived bonus (score colored, bonus only when it changes).

`temp/sw25-cdp/2026-12-12-effect-visibility-ledger.md`: rulings (badges removed, editor deferred, palette, HP/MP ability-modifier inclusion), commands run, and the CDP screenshots.

- [ ] **Step 5: Annotate the master plan**

In the Phase 5 section of `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md`, add a status note: visibility delivered (Effects summary + effective values + effective HP/MP maxima); mechanical enforcement of M06/M07 deliberately descoped because the GM adjudicates restrictions; GM numeric editor deferred to the Phase 12 configurator catch-up.

- [ ] **Step 6: Final check and commit**

Run `npm run check` (EXIT 0) and `git status --short`. Commit the documentation only (do not commit `temp/` or `reports/` if the repo ignores them):

```bash
cd "D:/Foundry Assets/modules/sw25-taka"
git add docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md
git commit -m "docs: record phase 5 visibility delivery and enforcement descoping"
```

---

## Self-Review Notes

- Spec coverage: Effects summary (Task 2/4), effective colors on all listed numbers (Task 3/4), effective HP/MP max (Task 5), restriction text (Task 2/4), presentation-only guarantee (Tasks 2/3/5), tests/verification/docs (Tasks 1-6).
- Types/names consistent across tasks: `sw25EffectiveDisplay`, `sw25BaseAbilityScores`, `sw25AbilityBonuses`, `describeSw25Mechanics`, `changesSummary`, `consequence`, `effectDisplay`, `scoreDisplay`/`bonusDisplay`, `magicPowerDisplay`, `rollDisplay`/`valueDisplay`.
- Deferred by decision: GM numeric editor, movement modes, mechanical enforcement.
