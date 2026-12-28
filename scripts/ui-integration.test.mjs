// Sword World 2.5 - UI integration test
// Verifies the sheet templates and listener bindings for the character combat
// UI adjustments:
//   - the character attack button in the Roll column initiates the normal
//     attack flow (no independent damage button),
//   - the residual Accuracy attack button is removed; Accuracy is a
//     non-interactive display,
//   - Extra Damage is displayed beside Accuracy, non-interactive,
//   - Additional Damage remains editable,
//   - monster Accuracy/Damage controls have distinct icons, descriptive
//     tooltips, and a GM gate on the attack path,
//   - attack failures surface through describeTargetFailure,
//   - new monster actors get the activeCombatRolls default from template.json.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("..", import.meta.url).href;
const read = rel => readFile(new URL(rel, root), "utf8");

const characterSheet = await read("templates/actor/character-sheet.hbs");
const monsterSheet = await read("templates/actor/monster-sheet.hbs");
const actorSheet = await read("module/actor/actor-sheet.mjs");
const monsterModule = await read("module/actor/monster-sheet.mjs");
const template = await read("template.json");
const effectsTemplate = await read("templates/apps/effects.hbs");

function indexOfBetween(text, needle, label) {
  const index = text.indexOf(needle);
  assert.ok(index >= 0, `${label} contains "${needle}"`);
  return index;
}

function controlText(text, needle, label) {
  const index = text.indexOf(needle);
  assert.ok(index >= 0, `${label} contains "${needle}"`);
  const start = text.lastIndexOf("<button", index);
  const end = text.indexOf("</button>", index);
  assert.ok(start >= 0 && end > start, `${label} extracts the full button for ${needle}`);
  return text.slice(start, end + "</button>".length);
}

// The independent weapon damage button must NOT be in the Roll column.
assert.ok(
  !characterSheet.includes('data-action="roll-weapon-damage"'),
  "Independent weapon damage button removed from Roll column"
);

console.log("=== Accuracy is non-interactive; Extra Damage beside it ===");

// The residual Accuracy attack button must be removed.
assert.ok(
  !characterSheet.includes('data-action="roll-check" data-check="accuracy"'),
  "Residual Accuracy attack button removed from offense-selector"
);

// Accuracy must appear as non-interactive text.
assert.match(
  characterSheet,
  /Accuracy\s+<strong class="[^"]*"[^>]*>\{\{calculated\.accuracy\}\}<\/strong>/,
  "Accuracy displayed as non-interactive text"
);

// Extra Damage must appear beside Accuracy.
assert.match(
  characterSheet,
  /Extra Damage\s+<strong class="[^"]*"[^>]*>\{\{calculated\.extraDamage\}\}<\/strong>/,
  "Extra Damage displayed beside Accuracy"
);

// Additional Damage must remain editable.
assert.match(
  characterSheet,
  /name="system\.combat\.additionalDamage"/,
  "Additional Damage remains an editable input"
);

console.log("=== actor-sheet: no independent damage handler ===");

// The independent roll-weapon-damage listener binding must be removed.
assert.ok(
  !actorSheet.includes("_onRollWeaponDamage.bind"),
  "roll-weapon-damage handler bind removed from actor-sheet"
);
// The _onRollWeaponDamage method must be removed.
assert.ok(
  !actorSheet.includes("async _onRollWeaponDamage"),
  "_onRollWeaponDamage method removed from actor-sheet"
);

console.log("=== Temporary grant presentation is read-only and spell-labelled ===");
assert.match(actorSheet, /temporaryGrantSpell\s*=/,
  "actor sheet derives a temporary-grant spell label from feat flags");
assert.match(characterSheet, /Temporary\s*·\s*\{\{item\.temporaryGrantSpell\}\}/,
  "character feat rows display the Temporary · <SpellName> badge");
assert.ok(effectsTemplate.includes("Temporary Grants"),
  "the Generic Effect creator exposes its authored Temporary Grants section");
assert.ok(effectsTemplate.includes("genericTemporaryGrantIds"),
  "the creator uses explicit multi-selectable grant controls");

console.log("=== Monster sheet accuracy and damage controls ===");

{
  const accuracyTag = controlText(monsterSheet, 'data-action="roll-monster-accuracy"', "monster-sheet.hbs");
  assert.match(accuracyTag, /fa-crosshairs/, "Monster Accuracy uses the attack (crosshairs) glyph");
  assert.doesNotMatch(accuracyTag, /fa-dice-d6/, "Monster Accuracy button is not the damage glyph");
  assert.match(accuracyTag, /title=/, "Monster Accuracy button has a tooltip");
  assert.match(accuracyTag, /Evasion/i, "Accuracy tooltip explains the targeted Evasion exchange");
  assert.match(accuracyTag, /GM only/, "Accuracy tooltip advertises the GM gating");
  assert.match(accuracyTag, /targeted/i, "Accuracy tooltip explains the targeted flow");
}
{
  const damageTag = controlText(monsterSheet, 'data-action="roll-monster-damage"', "monster-sheet.hbs");
  assert.match(damageTag, /fa-dice-d6/, "Monster Damage keeps its dice glyph");
  assert.match(damageTag, /Roll damage \(independent of attack\)/, "Damage tooltip marks it as a plain damage roll");
}

{
  const accuracyHandler = monsterModule.slice(
    monsterModule.indexOf("[data-action='roll-monster-accuracy']"),
    monsterModule.indexOf("[data-action='roll-monster-resistance']")
  );
  const gmGate = accuracyHandler.indexOf("if (!game.user.isGM) return;");
  assert.ok(gmGate >= 0, "Accuracy handler is GM-gated");
  assert.ok(
    gmGate < accuracyHandler.indexOf("readMonsterActorCombatStyles(this.actor)"),
    "GM gate runs before any roll or flow code"
  );
  assert.match(accuracyHandler, /monsterWeaponAttackFlow\(/, "Accuracy handler runs the monster attack flow");
  assert.match(accuracyHandler, /describeTargetFailure\("not-character"\)/, "Character-only target failure is explained");
  assert.match(accuracyHandler, /describeTargetFailure\("no-defense"\)/, "Missing Evasion failure is explained");
  assert.match(accuracyHandler, /describeTargetFailure\("multiple"\)/, "Multiple targets failure is explained");
  assert.match(accuracyHandler, /status === "cancelled"/, "The old modal-cancel behaviours still return silently");
}

console.log("=== Sheet data plumbing ===");

assert.match(
  await readFile(new URL("../module/combat/attack-resolution.mjs", import.meta.url), "utf8"),
  /activeCombatRolls/,
  "attack resolution honours the per-monster activeCombatRolls field"
);
assert.match(monsterModule, /getMonsterActiveCombatRolls\(/, "monster-sheet respects the toggle for manual rolls");
assert.match(
  monsterModule,
  /wireSw25EffectsTabHandlers\(this, html\)/,
  "monster-sheet wires the SHARED Effects-section listeners (no duplicated handlers)"
);
assert.match(
  monsterModule,
  /prepareSw25EffectsTab\(this\.actor, context\.isGM === true\)/,
  "monster-sheet prepares the effects context with the viewer's GM state"
);
assert.match(
  monsterModule,
  /attachSw25ConcealedSelectionLabel\(/,
  "monster-sheet attaches the concealed selection label (GM-only)"
);
assert.match(
  await readFile(new URL("../module/actor/effects-tab-ui.mjs", import.meta.url), "utf8"),
  /gmOnly === true && game\.user\.isGM !== true/,
  "the shared Effects wiring keeps the gmOnly inspector guard"
);
assert.match(
  monsterSheet,
  /name="system\.activeCombatRolls"/,
  "Monster sheet keeps the toggle control bound to the data path"
);

console.log("=== template.json defaults ===");

{
  const monsterBlockStart = template.indexOf('"monster": {', template.indexOf('"Actor"'));
  assert.ok(monsterBlockStart > 0, "template.json has an Actor monster data model");
  const monsterBlock = template.slice(monsterBlockStart, template.indexOf('"Item"', monsterBlockStart));
  assert.match(
    monsterBlock,
    /"activeCombatRolls":\s*false/,
    "New monster actors default to fixed combat rolls"
  );
}

console.log("=== Extra Damage calculation formula ===");

// Extra Damage = Offensive Class Level + Strength Modifier + Additional Damage
assert.ok(
  actorSheet.includes("calculated.extraDamage") &&
  actorSheet.includes("offenseClassLevel") &&
  actorSheet.includes("bonuses.strength") &&
  actorSheet.includes("system.combat?.additionalDamage"),
  "Extra Damage formula: offenseClassLevel + strength bonus + additionalDamage"
);

// The offenseClassLevel comes from the common class assignment resolution
// (saved selection while valid, else the highest-level eligible warrior
// class), consistent with every other class selector in the system.
assert.match(
  actorSheet,
  /offenseResolved\s*=\s*resolveClassAssignment\(/,
  "Offense class selection uses the common class-assignment resolver"
);
assert.match(
  actorSheet,
  /offenseClassLevel\s*=\s*offenseResolved\.level/,
  "Offense class level is the resolved warrior class level"
);

console.log("=== Skill checks: skill.all locked row + ledger-aware sheet display ===");

// Every roll-skill button carries the skill key and the ledger-free base mod,
// so the roll handler can re-add the effect ledger as a locked row without
// double counting the displayed mod.
{
  const buttons = characterSheet.match(/data-action="roll-skill"[^>]*>/g) ?? [];
  assert.equal(buttons.length, 10, `all ten roll-skill buttons present (found ${buttons.length})`);
  for (const button of buttons) {
    assert.ok(button.includes('data-skill-key="{{skill.key}}"'), `roll-skill button carries data-skill-key: ${button}`);
    assert.ok(button.includes('data-base-mod="{{skill.baseMod}}"'), `roll-skill button carries data-base-mod: ${button}`);
  }
}

// _onRollSkill builds parts = base part + the locked Effects row
// (skill.all + the skill's own key) and rolls through the shared assembler.
assert.ok(
  actorSheet.includes('...effectModifierParts(resolveSw25BaseActor(this.actor), ["skill.all", `skill.${skillKey}`])'),
  "_onRollSkill seeds the locked Effects row with skill.all + the skill's own key"
);
assert.ok(
  actorSheet.includes('assembleRollFormula("2d6", enabledModifiersTotal(enabled))'),
  "_onRollSkill rolls via assembleRollFormula + enabledModifiersTotal (locked rows always count)"
);

// The skill-check chat card carries the same collapsible breakdown as the
// attack card (sw25.mjs toggles [data-target]): the enabled parts — including
// the locked Effects row attributed by effect name — plus the origin formula.
assert.ok(
  actorSheet.includes("breakdownRowsHtml(enabled,"),
  "the skill-check chat card renders its parts via the shared breakdownRowsHtml (attributed locked row)"
);
assert.ok(
  /data-target="\$\{skillDetailId\}"/.test(actorSheet) && actorSheet.includes('id="${skillDetailId}"'),
  "the skill-check card uses the collapsible data-target/detail pattern"
);
assert.ok(
  actorSheet.includes('<ul class="sw25-roll-breakdown">'),
  "the skill-check breakdown uses the shared sw25-roll-breakdown list"
);

// The sheet reads the skills.all ledger entry once and the displayed skill mod
// includes it (skills.all + the skill's own entry), so display matches the roll.
assert.ok(
  actorSheet.includes("const skillAllEffect = Number(effectLedger.skills?.all ?? 0);"),
  "the sheet reads the skills.all ledger entry once"
);
assert.ok(
  actorSheet.includes("const effectMod = skillAllEffect + Number(skillsLedger[def.key] ?? 0);") &&
  actorSheet.includes("mod: baseMod + effectMod,"),
  "buildSkillEntry displays mod = base + skills.all + the skill's own ledger entry"
);

// The character attack's Effects row migrates to the locked helper with
// skill.all + combat.accuracy (Accuracy is a Skill Check, CR I pp. 102/116).
assert.ok(
  actorSheet.includes('...effectModifierParts(resolveSw25BaseActor(this.actor), ["skill.all", "combat.accuracy"])'),
  "accuracyParts seeds the locked Effects row with skill.all + combat.accuracy"
);

// The attack-resolution module seeds the defender dialog with the locked
// evasion row and folds the monster ledger into monster attacks.
{
  const attackResolution = await read("module/combat/attack-resolution.mjs");
  assert.ok(
    attackResolution.includes('...effectModifierParts(targetActor, ["skill.all", "combat.evasion"])'),
    "defender evasion dialog seed appends the locked row (skill.all + combat.evasion)"
  );
  assert.ok(
    attackResolution.includes('effectModifierParts(monsterActor, ["skill.all", "combat.accuracy"])'),
    "monsterWeaponAttackFlow folds skill.all + combat.accuracy from the monster ledger (shared effectModifierParts builder, which also carries the prone Condition row)"
  );
  assert.ok(
    !attackResolution.includes("sw25EffectModifier(monsterActor"),
      "the raw sw25EffectModifier sums are gone - the assembly goes through the shared builder only"
  );
}

// ---------------------------------------------------------------------------
// Phase 11a (M25): mako stone inventory integration.
// One Item = one physical stone (no quantity anywhere in the mako path).
// ---------------------------------------------------------------------------

console.log("=== makoStone inventory integration ===");

const itemSheetModule = await read("module/item/item-sheet.mjs");
const itemSheetTemplate = await read("templates/item/item-sheet.hbs");

// getData exposes the mako flag for the template branch.
assert.ok(
  itemSheetModule.includes('context.isMakoStone = this.item.type === "makoStone"'),
  "item-sheet getData sets isMakoStone"
);

// The item sheet template gets a dedicated mako branch editing mp.value /
// mp.max and the description, mirroring the isFeat branch style.
assert.ok(itemSheetTemplate.includes("{{#if isMakoStone}}"),
  "item-sheet template has an isMakoStone branch");
assert.match(
  itemSheetTemplate,
  /\{\{#if isMakoStone\}\}[\s\S]*?name="system\.mp\.value"[\s\S]*?\{\{\/if\}\}/,
  "isMakoStone branch edits system.mp.value"
);
assert.match(
  itemSheetTemplate,
  /\{\{#if isMakoStone\}\}[\s\S]*?name="system\.mp\.max"[\s\S]*?\{\{\/if\}\}/,
  "isMakoStone branch edits system.mp.max"
);

// Actor sheet: consumables includes the mako stones; the inventory lists do not.
assert.match(
  actorSheet,
  /context\.consumables = \[[\s\S]*?\[\.\.\.context\.equipment, \.\.\.context\.weapons\]\.filter\(item => item\.system\.consumable\)[\s\S]*?item\.type === "makoStone"[\s\S]*?\];/,
  "consumables concat gains the makoStone filter"
);
assert.match(
  actorSheet,
  /\[\.\.\.this\.actor\.items\]\.filter\(item => item\.type === "makoStone"\)/,
  "consumables include all makoStone items of the actor"
);

// The Add Inventory dialog offers the makoStone type and creates the stone
// with mp.value = mp.max = the entered MP (no quantity on the mako path).
assert.match(
  actorSheet,
  /<option value="makoStone">Mako Stone<\/option>/,
  "Add Inventory dialog offers the Mako Stone type"
);
assert.match(
  actorSheet,
  /type === "makoStone"/,
  "Add Inventory callback branches on the makoStone type"
);
assert.match(
  actorSheet,
  /mp:\s*\{\s*value:\s*mp,\s*max:\s*mp\s*\}/,
  "Add Inventory creates the stone with mp.value = mp.max = entered MP"
);

// Character sheet: mako stones render stored MP instead of the disabled
// quantity input on the Consumables row. Handlebars uses the lookup-safe
// pattern (validated by scripts/check.mjs), so assert the compiled-safe
// helper usage rather than a dotted subproperty.
assert.match(
  characterSheet,
  /\{\{#if \(eq item\.type "makoStone"\)\}\}[\s\S]*?MP \{\{item\.system\.mp\.value\}\} \/ \{\{item\.system\.mp\.max\}\}[\s\S]*?\{\{else\}\}[\s\S]*?\{\{\/if\}\}/,
  "Consumables row renders MP x/y for mako stones and the quantity input otherwise"
);

console.log("ui-integration: all checks passed");
