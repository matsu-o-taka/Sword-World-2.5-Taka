# Design: effect visibility and effective stats on the character sheet (2026-12-12)

## Intent and why

The current priority is **not** mechanically enforcing spell restrictions. The
GM adjudicates "you cannot cast / you cannot move" at the table. What is
missing is:

1. **The Effects tab does not say what an effect does.** A row shows name, SV,
   duration, anchor, source and state, but not the mechanical content. The only
   place the stored `system.changes` appear is the inspector dialog, as raw
   catalog keys.
2. **A number modified by an effect does not announce itself on the sheet.**
   Ability scores already include the effect modifier (e.g. Dexterity 16 shows
   18) but the number keeps its normal color and gets a small badge next to it.
   The user's requirement: the displayed number itself must change color —
   green for a positive effect, red for a negative one — with the base value
   available on hover, and **the stored value must never be rewritten**.
   This must hold for *any* number on the character sheet that effects can
   modify, not for a hand-picked subset.

This phase therefore closes the **visibility** half of the spell-mechanics
roadmap (Phase 5/M06-M07) and completes the effective-values presentation
(DEC-28/DEC-29), while explicitly **descoping mechanical enforcement**.

## Scope

### In scope

- **Effects tab**: every row shows a human-readable mechanical summary derived
  from the effect's real data (`system.changes`, `system.condition`,
  `system.rules`), plus the inspector gets the same labels. No new persisted
  field, no schema migration.
- **Effective-value presentation**: a single convention for every displayed
  number that an effect can modify — effective value, green/red, base value in
  the tooltip. Applies to ability scores, ability bonuses, skill check mods,
  Monster Knowledge, Initiative, Fortitude, Willpower, Defense, Magical
  Defense, Evasion, Accuracy, Extra Damage, Magic Power, HP max, MP max,
  Normal/Full Move, and the class-tab Magic Power.
- **Coverage gaps**: make sure the numbers listed above are actually fed by the
  prepared ledger (e.g. class-tab Magic Power currently reads the effective
  ability bonus but has no change indicator; HP/MP max show the base value).
- **Restriction text (presentation only)**: when an effect carries a condition,
  the summary also states its action consequence ("Cannot act", "Immobile")
  using the Phase 1 condition vocabulary. Nothing is blocked mechanically.

### Out of scope (explicit decisions)

- **No enforcement** in `prepareSpellCast`, `handleAction`, attacks or
  movement. `sw25ConditionCannotAct` / `sw25ConditionImmobile` stay available
  for future use but are not wired into blocking paths in this phase.
- **No new `restriction` data model.** Restrictions are not persisted per
  effect; the GM adjudicates them. (If a future phase needs them, they belong
  in the existing `system.rules` registry as a new rule element.)
- **No GM numeric-modifier editor** in this phase. Authoring stat changes by
  hand lands with the Phase 12 configurator catch-up (needed for feats, not for
  today's spell effects). Approved 2026-12-12.
- **No movement engine**, no forced relocation, no `combat.movementSpeed`
  consumer. Movement numbers reflect ability-score effects only (as today).
- **No changes to stored values**: the sheet remains a pure read of
  `system` + prepared ledger.

## Current state (verified in code)

- `sw25EffectLedger(actor)` returns `actor.system.sw25EffectMods`
  (`module/effects/effective-values.mjs`), prepared by the Actor preparation
  patch. Its zero structure covers abilities, resistances, combat
  (accuracy, evasion, defense, magicalDefense, initiative, magicPower,
  additionalDamage) and resources (hpMax, mpMax). `skills` grows on demand.
  Declared targets outside that zero list (`movementSpeed`,
  `criticalThreshold`, `attackRange`) accumulate through the generic
  `addToLedgerPath` but have no consumer.
- `actor-sheet.mjs` already merges the ledger into the calculated values and
  builds `effectBadges` (DEC-29) from effective − base (L495-520). Ability
  scores already include the ledger via `score()` (L253-258).
- Skill check mods already include `skill.all` + the skill's own ledger entry
  (`mod` vs `baseMod`, L630-644) but render with no change indication.
- The Effects tab row is built by `describeSw25Effect` /
  `prepareSw25EffectRows` (`module/effects/effects-tab.mjs`); it already maps
  `system.changes` into `{key,type,value,phase,priority}` (L457-465) and
  exposes `condition` / `conditionLabel` (L452-455), but
  `templates/actor/character-sheet.hbs` (L298-316) does not render either.
- The inspector (`templates/apps/effect-inspector.hbs`, L40-58) shows a raw
  changes table.
- `EFFECT_TARGETS` (`module/effects/targets.mjs`) already carries a `label` for
  every arithmetic destination and a reserved treatment for special/condition
  destinations.
- Condition vocabulary and helpers live in `module/effects/conditions.mjs`.

## Design

### D1 — Effects tab mechanical summary (read-only, derived)

Add a pure formatter in `module/effects/effects-tab.mjs`:

```
describeSw25EffectEffects({changes, condition, rules, resolveTarget})
  -> { parts: [{key,label,value,type,kind,reserved}], summary: "Defense +2 · Accuracy −1", consequence: "Cannot act" | null }
```

Rules:

- Each arithmetic `change` resolves through `EFFECT_TARGETS` to its `label`;
  the signed value is formatted (`+2`, `−1`); `subtract` is shown as a negative
  number. Unknown keys show the raw key (never dropped, never invented).
- Reserved targets (`special.*`, `condition.*`) are labelled and marked
  `reserved`, never rendered as an applied arithmetic value.
- `system.condition` adds its label to the summary and, when the vocabulary
  says so, a consequence (`Cannot act` for unconscious/asleep/paralyzed/
  petrified, `Immobile` likewise) — **display only**.
- `system.rules` entries resolve through `SW25_RULE_ELEMENTS` to their `label`
  (Damage Vulnerability today).
- No changes/condition/rules → `summary: "No mechanical changes"`.

Presentation:

- Character sheet Effects tab: a second line under the effect name
  (`<span class="effect-summary">`) with `summary` and, when present, a
  `.effect-consequence` chip with `consequence`. Rows stay one visual block;
  no new column that would crowd the table.
- Inspector: the existing changes table gets the resolved label as a new first
  column; condition and consequence get their own rows.

No writes, no new schema field, no migration.

### D2 — Effective-value convention on the sheet

Add a pure helper `module/actor/effective-display.mjs`:

```
sw25EffectiveDisplay(base, modifier)
  -> { value: base + modifier, base, modifier, changed, cls: "up"|"down"|"", title: "Base 16 (+2)" }
```

`modifier` is the effect contribution for that displayed number (effective −
base). `changed` is true only when `modifier !== 0`. The helper is
presentation-only and never touches the actor.

In context preparation, extend the current `effectBadges` into a uniform
`effectDisplay` map (keeping `effectBadges` as an alias so nothing breaks) with
one entry per displayed number. For lists (skills, abilities) attach the entry
to the row object.

Template/CSS rule:

- The **value element** gets `class="sw25-effective sw25-effective--up|down"`
  and `title="{{entry.title}}"` when `entry.changed`; otherwise no class and no
  title.
- CSS (new, scoped): green `#1e6b34` for `--up`, red `#a1281c` for `--down`;
  a `strong`/`input`/`button` inherits the color; the existing badge colors are
  aligned to the same green/red.
- The redundant `+2` badge is **removed** where the value itself is now colored
  (the tooltip carries the delta). Approved 2026-12-12.
- Read-only inputs (HP max, MP max, movement) color their text; the stored /
  bound value is unchanged.

Numbers covered (each reads effective − base):

| Displayed number | Source of effective value | Base |
|---|---|---|
| 6 ability scores | `score()` (already includes ledger) | score − ledger ability |
| 6 ability bonuses | `bonuses` (floor of effective score) | `floor(base score / 6)` |
| Skill check mods | `mod` | `baseMod` |
| Monster Knowledge | `calculated.monsterKnowledge` | same without `skill.all` |
| Initiative | `calculated.initiative` | `initiativeBase` |
| Fortitude / Willpower | `calculated.*` | `*Base` |
| Defense / Magical Defense | `calculated.*` | `*Base` |
| Evasion | `calculated.evasion` | `evasionBase` |
| Accuracy | `calculated.accuracy` | `accuracyBase` |
| Extra Damage | `calculated.extraDamage` | `extraDamageBase` |
| Magic Power | `calculated.magicPower` | `magicPowerBase` |
| HP max / MP max | `hpMaxEffective` / `mpMaxEffective` | `hpMax` / `mpMax` |
| Normal / Full Move | `normalMove` / `fullMove` | derived from base agility |
| Class-tab Magic Power | subclass value | class level + base Int bonus |

HP max / MP max change from showing the base to showing the effective value in
the read-only field (the persisted base is untouched; consumers already use
`sw25EffectiveResourceMaximum`). This is the only visible-value change beyond
color.

### D3 — Restriction visibility (no enforcement)

Conditions already carry their consequence in `conditions.mjs`. The Effects tab
summary surfaces it as text (D1). Nothing calls the cannot-act/immobile
helpers from casting, attack or movement paths. The Phase 5 ledger will record
this as an explicit descoping decision, not an omission.

### D4 — Presentation-only guarantee

- All new code is pure: formatters take plain data and return plain objects.
- The sheet continues to render from `system` + prepared ledger; no render path
  writes to the actor (existing invariant).
- Tests assert the helpers are pure and that no `update`/`create` call exists in
  the presentation modules.

## Files expected to change

- `module/actor/effective-display.mjs` (new, pure helpers)
- `module/effects/effects-tab.mjs` (summary formatter + row fields)
- `module/actor/actor-sheet.mjs` (build `effectDisplay`, class-tab magic power
  base/effective, skill/ability row entries)
- `templates/actor/character-sheet.hbs` (effects summary line; effective-value
  classes on every covered number)
- `templates/apps/effect-inspector.hbs` (resolved labels, condition rows)
- `styles/sw25.css` (green/red effective-value colors, summary line)
- `scripts/effects-visibility.test.mjs` (new)
- `scripts/effective-display.test.mjs` (new)
- `package.json` (`check` registers the two suites)
- `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md`
  (Phase 5 status/descoping annotation)
- `reports/sw25-taka/` report + `temp/sw25-cdp/` ledger (evidence)

## Tests (TDD; RED before implementation)

1. `effective-display.test.mjs` — positive/negative/zero classification, base
   preserved, title format, non-finite input safe.
2. `effects-visibility.test.mjs` — summary from arithmetic changes (labels +
   signed values), unknown key kept verbatim, reserved target marked, condition
   label + consequence, empty effect → "No mechanical changes", rule element
   label, purity (no writes).
3. Template assertions — `effect-summary` rendered, effective classes present
   on the covered values, no numeric Handlebars access.
4. Full `npm run check` exit 0.
5. Live CDP in world `kkk`: create a scratch effect (+2 Dexterity, +1 Defense,
   condition `asleep`) on a test actor; verify the sheet shows 18 green and
   Defense colored, tooltip shows base, the Effects row shows the summary and
   "Cannot act", and `actor.system.abilityBases`/`abilityAdjustments` are
   unchanged. Remove the scratch effect and confirm the display returns to
   normal.

## Risks and mitigations

- **Color-only information** is inaccessible to color-blind users → the
  tooltip always states the base value and delta; the sign is textual in the
  tooltip. (Optional underline could be added later; not in this phase.)
- **Badge removal** could be perceived as a regression → decision below; if
  kept, the badge stays but changes to the same green/red palette.
- **Ability bonus floor** can hide a small modifier (16→18 changes the bonus
  2→3, but 16→17 does not): the score is always colored; the bonus is colored
  only when its own effective−base differs, never faked.
- **Class-tab Magic Power** uses the ability bonus, so a +1 Int effect may not
  move it; it is colored only when the displayed value actually changed.

## Rule grounding

- CR I p. 81 / p. 100 (ability scores, modifiers), CR I p. 83 (movement =
  Agility score), CR I pp. 134-138 (spell effect values), CR I p. 167
  (resistance/cancellation context), Core Rulebook II pp. 97-106 (Enhancer/
  Bard examples already implemented).
- DEC-28 (modifiers never overwrite the stored base), DEC-29 (presentation of
  effect modifiers), DEC-37/DEC-44 (central stacking, no invented rules),
  DEC-41 (schema versioning — no schema change here).

## Decisions (approved 2026-12-12)

1. **Badges removed**: the redundant `+2`/`−1` badges are deleted wherever the
   value itself is colored; the tooltip keeps the base and the delta.
2. **GM numeric editor deferred** to the Phase 12 configurator catch-up.
3. **Palette**: green `#1e6b34` for positive, red `#a1281c` for negative.
