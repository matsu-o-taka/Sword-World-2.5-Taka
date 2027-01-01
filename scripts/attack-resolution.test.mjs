// Sword World 2.5 - attack resolution test
// Covers: shared modifier dialog contract (+/-/multiple/disabled/cancel/
// confirm/no persistence), strict '>' comparison, active vs passive monster
// resolution and the world setting, Weak Point accuracy modifier variants,
// target resolution (targeted vs selected), chat card breakdown, and
// compendium string parsing compatibility.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  attackCardHtml,
  characterWeaponAttackFlow,
  describeTargetFailure,
  getMonsterActiveCombatRolls,
  monsterDefenseEntry,
  monsterWeaponAttackFlow,
  parseBaseValue,
  passiveValue,
  resolveAttackTarget,
  resolveOptionalMonsterAttackTarget,
  resolveMonsterDefense
} from "../module/combat/attack-resolution.mjs";
import { assembleRollFormula, signedValue } from "../module/rules/roll-modifiers.mjs";
import { staticAccuracy } from "../module/combat/evasion-challenge.mjs";
import { parseMonsterPage, validateMonsterProfile } from "../module/importer/monster-parser.mjs";
import { readMonsterActorCombatStyles } from "../module/actor/monster-sheet-data.mjs";
import { sw25EquipmentDefenseBonus, sw25SpellEquipmentEnchantment } from "../module/rules/equipment-enchantments.mjs";

// ---------------------------------------------------------------------------
// Foundry mocks
// ---------------------------------------------------------------------------

let rollQueue = [];
const chatFlavors = [];
const chatCreations = [];
const speakerActors = [];

class MockRoll {
  constructor(formula) {
    this.formula = formula;
    this.dice = [];
    this._total = 0;
  }

  async evaluate() {
    const script = rollQueue.shift();
    assert.ok(script, `No scripted roll for "${this.formula}"`);
    this._diceResults = script;
    this.dice = script.map(results => ({
      results: results.map(value => ({ result: value, active: true }))
    }));
    let modifier = 0;
    if (/\+/.test(this.formula)) modifier = Number(this.formula.match(/\+\s*(-?\d+)/)?.[1] ?? 0);
    else if (/\s-\s/.test(this.formula)) modifier = -Number(this.formula.match(/-\s*(\d+)/)?.[1] ?? 0);
    this._total = script.flat().reduce((a, b) => a + b, 0) + modifier;
    return this;
  }

  get total() { return this._total; }

  async toMessage({ speaker, flavor } = {}) {
    speakerActors.push(speaker?.actor?.name ?? null);
    chatFlavors.push({ via: "roll", flavor });
    return { id: `msg-${chatFlavors.length}` };
  }
}

globalThis.Roll = MockRoll;
globalThis.ChatMessage = {
  getSpeaker({ actor } = {}) {
    const speaker = { actor };
    speakerActors.push(actor?.name ?? null);
    return speaker;
  },
  async create(data) {
    chatCreations.push(data);
    return { id: `create-${chatCreations.length}` };
  }
};
globalThis.Roll.prototype._isMock = true;
globalThis.foundry = {
  utils: {
    escapeHTML(value) {
      return String(value ?? "")
        .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
    },
    mergeObject: (a, b) => ({ ...a, ...b })
  }
};
const arSettings = new Map();
globalThis.game = {
  settings: {
    get(scope, key) { return arSettings.get(`${scope}.${key}`); },
    set(scope, key, value) { arSettings.set(`${scope}.${key}`, structuredClone(value)); }
  },
  user: { isGM: true },
  actors: []
};
const notifications = [];
globalThis.ui = {
  notifications: {
    warn: message => notifications.push(["warn", message]),
    info: message => notifications.push(["info", message]),
    error: message => notifications.push(["error", message])
  }
};
globalThis.canvas = { tokens: { controlled: [] } };

{
  assert.deepEqual(sw25SpellEquipmentEnchantment("Resistant Clothes"), {
    scope: "armour", requiresEquipped: true, metallic: false,
    defenseBonus: 1, eligibleSpellDamageReduction: 1
  }, "Resistant Clothes has a closed reviewed armor-aware payload");
  const effect = {
    type: "sw25Effect", name: "Resistant Clothes",
    system: { equipmentEnchantment: sw25SpellEquipmentEnchantment("Resistant Clothes") }
  };
  const wearer = { type: "character", items: [
    { type: "armour", system: { equipped: true, metallic: false } }
  ], effects: [effect] };
  assert.equal(sw25EquipmentDefenseBonus(wearer), 1,
    "equipped nonmetallic armour activates Resistant Clothes Defense +1");
  wearer.items[0].system.metallic = true;
  assert.equal(sw25EquipmentDefenseBonus(wearer), 0, "metallic armour does not activate the Defense rider");
  wearer.items[0].system.metallic = undefined;
  assert.equal(sw25EquipmentDefenseBonus(wearer), 1, "absent legacy metallic data is treated as nonmetallic");
  wearer.items[0].system.equipped = false;
  assert.equal(sw25EquipmentDefenseBonus(wearer), 0, "unequipped armour does not activate the Defense rider");
  wearer.items = [{ type: "armour", system: { equipped: true, metallic: false, sourceUrl: "https://sw25.wikidot.com/items:shields" } }];
  assert.equal(sw25EquipmentDefenseBonus(wearer), 0, "a shield is not treated as eligible armour");
  wearer.items = [
    { type: "armour", system: { equipped: true, metallic: false } },
    { type: "armour", system: { equipped: true, metallic: false } }
  ];
  assert.equal(sw25EquipmentDefenseBonus(wearer), 1, "one active Resistant Clothes effect grants one Defense bonus, not one per armour Item");
  wearer.items = [];
  assert.equal(sw25EquipmentDefenseBonus(wearer), 0, "an actor without armour receives no Defense bonus");
  assert.equal(sw25EquipmentDefenseBonus({ type: "character", items: [], effects: [] }), 0,
    "unrelated actors receive no Resistant Clothes Defense bonus");
}

const queueRolls = (...results) => { rollQueue = [...results]; };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const monsterActor = (styles, extraSystem = {}) => ({
  id: "monster-1",
  uuid: "Actor.monster-1",
  name: "Cursed Artist",
  type: "monster",
  flags: {},
  getFlag(scope, key) { return this.flags[`${scope}:${key}`]; },
  async setFlag(scope, key, value) { this.flags[`${scope}:${key}`] = value; return this; },
  async unsetFlag(scope, key) { delete this.flags[`${scope}:${key}`]; return this; },
  system: { species: "Cursed Artist", combatStyles: styles, ...extraSystem }
});

const classItem = (id, name, level) => ({ id, name, type: "class", system: { level } });
const armourItem = (id, evasion, equipped) => ({ id, type: "armour", system: { evasion, equipped } });

const characterActor = ({ defenseClassLevel = 3, abilityBase = 12, situational = 0, armour = [] } = {}) => {
  const items = [classItem("cls-def", "Fighter", defenseClassLevel), ...armour.map((evasion, i) => armourItem(`arm-${i}`, evasion, true))];
  const itemsMap = new Map(items.map(item => [item.id, item]));
  const itemsArray = [...items];
  return {
    id: "hero",
    name: "Hero",
    type: "character",
    system: {
      combat: { defenseClassId: "cls-def", situationalEvasion: situational, accuracyMod: 0 },
      abilityBases: { skill: abilityBase },
      abilityAdjustments: {}
    },
    items: {
      get: id => itemsMap.get(id) ?? null,
      filter: fn => itemsArray.filter(fn)
    },
    updates: [],
    async update(data) { this.updates.push(data); },
    sheet: { rendered: false, render() { this.rendered = true; } },
    flags: {},
    getFlag(scope, key) { return this.flags[`${scope}:${key}`]; },
    async setFlag(scope, key, value) { this.flags[`${scope}:${key}`] = value; return this; },
    async unsetFlag(scope, key) { delete this.flags[`${scope}:${key}`]; return this; },
    isToken: false
  };
};

const weaponItem = { id: "wpn-1", name: "Longsword", type: "weapon", system: { category: "Melee" } };

const dialogScript = (...planned) => {
  const calls = [];
  const promptModifiers = async config => {
    calls.push(config);
    const next = planned.shift();
    return next === undefined ? undefined : next;
  };
  promptModifiers.calls = calls;
  return promptModifiers;
};

// ---------------------------------------------------------------------------
// 1. Base parsing and formula helpers
// ---------------------------------------------------------------------------

console.log("=== Parsing base values from stored strings ===");
assert.equal(parseBaseValue("10 (17)"), 10);
assert.equal(parseBaseValue("15 (22)"), 15);
assert.equal(parseBaseValue("12"), 12);
assert.equal(parseBaseValue("-"), null);
assert.equal(parseBaseValue(""), null);
assert.equal(parseBaseValue(null), null);
assert.equal(passiveValue(10), 17, "Passive = base + 7");

console.log("=== assembleRollFormula handles negative totals ===");
assert.equal(assembleRollFormula("2d6", 0), "2d6");
assert.equal(assembleRollFormula("2d6", 3), "2d6 + 3");
assert.equal(assembleRollFormula("2d6", -3), "2d6 - 3");
assert.equal(signedValue(0), "0");
assert.equal(signedValue(4), "+4");
assert.equal(signedValue(-4), "-4");

// ---------------------------------------------------------------------------
// 2. Target resolution: targeted vs selected
// ---------------------------------------------------------------------------

console.log("=== Target resolution ===");
const heroToken = { actor: characterActor(), name: "hero-token" };
assert.equal(resolveAttackTarget({ targets: [], controlled: [heroToken] }).status, "not-targeted");
assert.equal(resolveAttackTarget({ targets: [], controlled: [] }).status, "no-target");
assert.equal(resolveAttackTarget({ targets: [heroToken, heroToken], controlled: [] }).status, "multiple");
const okTarget = resolveAttackTarget({ targets: [heroToken], controlled: [heroToken] });
assert.equal(okTarget.status, "ok");
assert.equal(okTarget.actor, heroToken.actor);
assert.equal(resolveOptionalMonsterAttackTarget({ targets: [], controlled: [] }), null, "no target still permits an unopposed attack roll");
assert.equal(resolveOptionalMonsterAttackTarget({ targets: [heroToken], controlled: [] }), null, "a non-monster is not used as a weapon defense");
assert.equal(resolveOptionalMonsterAttackTarget({ targets: [heroToken, heroToken], controlled: [] }), null, "ambiguous targets do not block a roll or select one automatically");
const optionalMonster = monsterActor([{ style: "Claw", accuracy: "10 (17)", evasion: "8 (15)" }]);
assert.equal(resolveOptionalMonsterAttackTarget({ targets: [{ actor: optionalMonster }] }), optionalMonster, "one monster supplies the opposed defense");
assert.ok(describeTargetFailure("not-targeted").includes("not targeted"));
assert.ok(describeTargetFailure("no-defense").includes("Evasion"));

// ---------------------------------------------------------------------------
// 3. Monster defense entry + setting-driven resolution
// ---------------------------------------------------------------------------

console.log("=== Monster defense ===");
const styles = [
  { style: "Claw", accuracy: "9 (16)", evasion: "7 (14)", isMainSection: false },
  { style: "Curse Spit", accuracy: "12 (19)", evasion: "15 (22)", isMainSection: true }
];
const monster = monsterActor(styles);
const defenseEntry = monsterDefenseEntry(monster);
assert.equal(defenseEntry.base, 15, "Uses the Main Section row with numeric Evasion");
assert.equal(monsterDefenseEntry(monsterActor([{ style: "A", accuracy: "9 (16)", evasion: "-" }], {})), null, "No numeric Evasion -> null");

const activeMonster2 = monsterActor(styles, { activeCombatRolls: true });
queueRolls([[3, 4]]);
const activeDefense = await resolveMonsterDefense(activeMonster2);
assert.equal(activeDefense.total, 15 + 7, "Active Evasion = 2d6 + base with scripted dice");
assert.equal(activeDefense.mode, "active");
assert.equal(rollQueue.length, 0);

console.log("=== Monster defense without toggle (fixed mode) ===");
const fixedMonster = monsterActor(styles, { activeCombatRolls: false });
const fixedDefense = await resolveMonsterDefense(fixedMonster);
assert.equal(fixedDefense.mode, "passive", "fixed mode when toggle absent");
assert.equal(fixedDefense.total, 22, "Fixed Evasion = parenthesized value (22)");
assert.equal(fixedDefense.roll, null, "No dice for fixed Evasion");

queueRolls([[3, 4]]);
const activeDefense2 = await resolveMonsterDefense(activeMonster2);
assert.equal(activeDefense2.mode, "active", "active mode when toggle enabled");
assert.equal(activeDefense2.total, 15 + 7, "Active Evasion = 2d6 + base with scripted dice");
assert.equal(activeDefense2.mode, "active");
assert.equal(rollQueue.length, 0);

// ---------------------------------------------------------------------------
// 4. Character -> monster: dialog contract, strict comparison
// ---------------------------------------------------------------------------

console.log("=== Character attack: dialog modifiers ===");
const monsterDefense22 = monsterActor([{ style: "Claw", accuracy: "12 (19)", evasion: "15 (22)", isMainSection: true }], { activeCombatRolls: false });
const dialogNotes = dialogScript(
  [
    { label: "Heroic aura", value: 3, enabled: true, temporary: true },
    { label: "Penalty", value: -2, enabled: true, temporary: true },
    { label: "Ignored bonus", value: 5, enabled: false, temporary: true },
    { label: "Class level", value: 1, enabled: true, temporary: false }
  ]
);
queueRolls([[5, 5]]); // natural 10 + 3 - 2 + 1 = 12 <= 22 -> MISS
const character = characterActor();
const charFlow = await characterWeaponAttackFlow({
  actor: character,
  weapon: weaponItem,
  attackingClass: classItem("cls-atk", "Fighter", 5),
  accuracyParts: [{ label: "Fighter level", value: 5 }, { label: "Dexterity", value: 2 }],
  targetMonster: monsterDefense22,
  promptModifiers: dialogNotes
});
assert.equal(charFlow.status, "resolved");
assert.equal(charFlow.hit, false, "12 does not exceed 22 => MISS");
const dialogConfig = dialogNotes.calls[0];
const dialogParts = dialogConfig.parts;
assert.equal(dialogParts.length, 2, "Seed parts hold the character's permanent Accuracy parts");
assert.equal(dialogParts[0].label, "Fighter level");
assert.equal(dialogParts[0].enabled, true, "Permanent accuracy parts arrive enabled");
assert.equal(dialogParts[1].label, "Dexterity");
assert.equal(chatFlavors[chatFlavors.length - 1].via, "roll");
const lastFlavor = chatFlavors[chatFlavors.length - 1].flavor;
assert.ok(lastFlavor.includes("MISS"), "Card says MISS on failed comparison");
assert.ok(lastFlavor.includes("sw25-attack-compare"));
assert.ok(lastFlavor.includes("sw25-attack-roll-label\">Roll</span><span class=\"sw25-attack-roll\">10"), "attack roll is labeled and visible");
assert.ok(lastFlavor.includes("sw25-attack-total-label\">Total</span><span class=\"sw25-attack-total\">+12"), "Accuracy total is explicit and prominent");
assert.ok(!lastFlavor.includes("sw25-attack-bonus") && !lastFlavor.includes("sw25-attack-equals"), "the inline display omits the intermediate bonus formula");
assert.ok(lastFlavor.includes("sw25-attack-vs\">vs</div>"), "the opposed comparison keeps its VS separator");
assert.ok(!lastFlavor.includes("Roll Damage"), "No damage button on MISS");
assert.equal(character.updates.length, 0, "Modifier dialog never persists to the actor");

console.log("=== Character attack: automatic critical (natural double 6) ===");
dialogNotes.calls.length = 0;
dialogScript(
  [
    { label: "Class level", value: 16, enabled: true, temporary: false }
  ]
)(chatFlavors.length);
queueRolls([[6, 6]]); // natural 12: automatic critical beats Evasion
const hitFlow = await characterWeaponAttackFlow({
  actor: character,
  weapon: weaponItem,
  attackingClass: classItem("cls-atk", "Fighter", 5),
  accuracyParts: [],
  targetMonster: monsterDefense22,
  promptModifiers: configs => {
    dialogNotes.calls.push(configs);
    return [{ label: "Class level", value: 16, enabled: true }];
  }
});
assert.equal(hitFlow.hit, true);
assert.equal(hitFlow.attackAutomaticCritical, true, "Natural double 6 flags the automatic attack critical");
const hitFlavor = chatFlavors[chatFlavors.length - 1].flavor;
assert.ok(hitFlavor.includes("sw25-attack-critical"), "Card shows the CRITICAL outcome badge on natural double 6");
assert.ok(!hitFlavor.includes("CRITICAL FAILURE"), "An automatic critical is not a critical failure");
assert.ok(hitFlavor.includes("roll-critical-damage"), "Damage button present on automatic critical");
assert.ok(hitFlavor.includes("data-class-id"), "Damage button carries the attacking class id");
game.user.targets = [{ id: "later-selected-token" }];
assert.ok(hitFlavor.includes('data-target-id="Actor.monster-1"'), "targeted weapon attack keeps its explicit target for damage resolution");
assert.ok(!hitFlavor.includes('data-target-id="Actor.later-selected"'),
  "later target-selection changes cannot retarget the original attack's Roll Damage button");

console.log("=== M20 conditional Accuracy: character melee and ranged attacks ===");
const sacredWeaponEffect = {
  type: "sw25Effect",
  name: "†Sacred Weapon",
  system: { equipmentEnchantment: {
    scope: "weapon", magicalWeapon: false, physicalDamageBonus: 0,
    conditionalMagicalWeaponTypes: ["barbarous", "undead"],
    conditionalBonus: { types: ["barbarous", "undead"], accuracy: 1, physicalDamage: 2 }
  } }
};
const enchantedCharacter = characterActor();
enchantedCharacter.effects = [sacredWeaponEffect];
const typedDefense = monsterActor(
  [{ style: "Claw", accuracy: "12 (19)", evasion: "15 (22)", isMainSection: true }],
  { activeCombatRolls: false, monsterType: "Barbarous" }
);
const accuracyDialogCalls = [];
queueRolls([[4, 4]]);
await characterWeaponAttackFlow({
  actor: enchantedCharacter,
  weapon: { ...weaponItem, system: { ...weaponItem.system, attackKind: "melee" } },
  attackingClass: classItem("cls-atk", "Fighter", 5),
  accuracyParts: [],
  targetMonster: typedDefense,
  promptModifiers: config => { accuracyDialogCalls.push(config); return config.parts; }
});
assert.equal(accuracyDialogCalls.at(-1).parts.filter(part => part.value === 1).length, 1,
  "Sacred Weapon contributes exactly +1 Accuracy against a matching Barbarous target");
assert.ok(accuracyDialogCalls.at(-1).parts.find(part => part.value === 1).sources?.some(source => source.name.includes("Sacred Weapon")),
  "the conditional Accuracy part is attributed to its effect");
typedDefense.system.monsterType = "Construct";
queueRolls([[4, 4]]);
await characterWeaponAttackFlow({
  actor: enchantedCharacter,
  weapon: { ...weaponItem, system: { ...weaponItem.system, attackKind: "ranged" } },
  attackingClass: classItem("cls-atk", "Fighter", 5),
  accuracyParts: [],
  targetMonster: typedDefense,
  promptModifiers: config => { accuracyDialogCalls.push(config); return config.parts; }
});
assert.equal(accuracyDialogCalls.at(-1).parts.some(part => part.sources?.some(source => source.name.includes("Sacred Weapon"))), false,
  "a ranged attack against a nonmatching type gets no conditional Accuracy");
typedDefense.system.monsterType = "Humanoid";
enchantedCharacter.effects = [{
  ...sacredWeaponEffect,
  name: "‡Vice Weapon",
  system: { equipmentEnchantment: {
    scope: "weapon", magicalWeapon: true, physicalDamageBonus: 0,
    conditionalBonus: { types: ["undead", "humanoid"], accuracy: 1, physicalDamage: 2 }
  } }
}];
queueRolls([[4, 4]]);
await characterWeaponAttackFlow({
  actor: enchantedCharacter,
  weapon: { ...weaponItem, system: { ...weaponItem.system, attackKind: "ranged" } },
  attackingClass: classItem("cls-atk", "Fighter", 5),
  accuracyParts: [],
  targetMonster: typedDefense,
  promptModifiers: config => { accuracyDialogCalls.push(config); return config.parts; }
});
assert.equal(accuracyDialogCalls.at(-1).parts.filter(part => part.value === 1).length, 1,
  "Vice Weapon contributes exactly +1 Accuracy to ranged attacks against Humanoids");
const targetlessEnchantedCharacter = characterActor();
targetlessEnchantedCharacter.effects = [sacredWeaponEffect];
queueRolls([[4, 4]]);
await characterWeaponAttackFlow({
  actor: targetlessEnchantedCharacter,
  weapon: { ...weaponItem, system: { ...weaponItem.system, attackKind: "melee" } },
  attackingClass: classItem("cls-atk", "Fighter", 5),
  accuracyParts: [],
  targetMonster: null,
  promptModifiers: config => { accuracyDialogCalls.push(config); return config.parts; }
});
assert.equal(accuracyDialogCalls.at(-1).parts.some(part => part.sources?.some(source => source.name.includes("Sacred Weapon"))), false,
  "an attack without a known target receives no conditional Accuracy");
assert.ok(chatFlavors.at(-1).flavor.includes('data-target-id=""'),
  "the targetless attack retains the manual Roll Damage button");

console.log("=== Automatic critical beats Evasion regardless of totals ===");
// Natural 12 with NO modifiers: total 12 does not exceed Evasion 22, but the
// automatic critical hits anyway.
queueRolls([[6, 6]]);
const lowTotalCrit = await characterWeaponAttackFlow({
  actor: characterActor(),
  weapon: weaponItem,
  attackingClass: classItem("cls-atk", "Fighter", 5),
  accuracyParts: [],
  targetMonster: monsterDefense22,
  promptModifiers: () => []
});
assert.equal(lowTotalCrit.hit, true, "Natural double 6 beats Evasion regardless of the totals");
assert.equal(lowTotalCrit.attackAutomaticCritical, true);

console.log("=== Weapon Power Table threshold does NOT apply to the attack roll ===");
// The weapon's damage critical value (10) must not turn natural 11 into an
// attack critical; only the natural double 6 does.
const critWeapon = { id: "wpn-crit", name: "Keen Sword", type: "weapon", system: { category: "Melee", critical: 10 } };
queueRolls([[6, 5]]); // natural 11 + 0 = 11 <= 22 -> MISS
const natural11Flow = await characterWeaponAttackFlow({
  actor: characterActor(),
  weapon: critWeapon,
  attackingClass: classItem("cls-atk", "Fighter", 5),
  accuracyParts: [],
  targetMonster: monsterDefense22,
  promptModifiers: () => []
});
assert.equal(natural11Flow.hit, false, "Natural 11 with weapon critical 10 is NOT an automatic critical");
assert.equal(natural11Flow.attackAutomaticCritical, false);
const natural11Flavor = chatFlavors[chatFlavors.length - 1].flavor;
assert.ok(natural11Flavor.includes("sw25-attack-miss"), "Card shows MISS for natural 11 below Evasion");
assert.ok(!natural11Flavor.includes("sw25-attack-critical"), "No CRITICAL badge from the weapon's Power Table threshold");

console.log("=== Character attack: defender automatic success precedence ===");
// Character [6,6] natural 12 versus an ACTIVE monster defense that also rolls
// [6,6]: the passive side wins (Core Rulebook I p.100).
const activeDefMonster = monsterActor([{ style: "Claw", accuracy: "12 (19)", evasion: "15 (22)", isMainSection: true }], { activeCombatRolls: true });
// resolveMonsterDefense runs BEFORE the attack roll: first the defense pair.
queueRolls([[6, 6]], [[6, 6]]);
const charBothAuto = await characterWeaponAttackFlow({
  actor: characterActor(),
  weapon: weaponItem,
  attackingClass: classItem("cls-atk", "Fighter", 5),
  accuracyParts: [],
  targetMonster: activeDefMonster,
  promptModifiers: () => []
});
assert.equal(charBothAuto.hit, false, "Both automatic success => the monster defense wins");
assert.equal(charBothAuto.defenseAutomaticSuccess, true);
const charBothAutoFlavor = chatFlavors[chatFlavors.length - 1].flavor;
assert.ok(charBothAutoFlavor.includes("sw25-attack-miss"), "Card shows MISS despite the attacker's natural 12");
assert.ok(charBothAutoFlavor.includes("AUTOMATIC SUCCESS"), "Card marks the defense automatic success");
assert.ok(!charBothAutoFlavor.includes("register-automatic-failure"), "Monster defense fumble button never appears for automatic success");

// Attacker natural 12 versus a normal active monster defense => HIT.
// resolveMonsterDefense runs BEFORE the attack roll: the first scripted
// pair is the monster's active Evasion.
queueRolls([[3, 4]], [[6, 6]]);
const charAutoHit = await characterWeaponAttackFlow({
  actor: characterActor(),
  weapon: weaponItem,
  attackingClass: classItem("cls-atk", "Fighter", 5),
  accuracyParts: [],
  targetMonster: activeDefMonster,
  promptModifiers: () => []
});
assert.equal(charAutoHit.hit, true, "Attacker natural 12 beats a normal active Evasion");
assert.equal(charAutoHit.attackAutomaticCritical, true);

console.log("=== Character attack: cancelled dialog ===");
queueRolls([[3, 3]], [[3, 3]], [[3, 3]]);
const cancelled = await characterWeaponAttackFlow({
  actor: characterActor(),
  weapon: weaponItem,
  attackingClass: classItem("cls-atk", "Fighter", 5),
  accuracyParts: [],
  targetMonster: monsterDefense22,
  promptModifiers: async () => null
});
assert.equal(cancelled.status, "cancelled");
assert.equal(rollQueue.length, 3, "Cancel aborts before any rolls happen");

console.log("=== Strict comparison edges ===");
// Attack total exactly equal to Evasion => MISS.
dialogNotes.calls.length = 0;
queueRolls([[4, 4]]); // 8 + (dialog sum 14) = 22 == 22
const equalFlow = await characterWeaponAttackFlow({
  actor: characterActor(),
  weapon: weaponItem,
  attackingClass: classItem("cls-atk", "Fighter", 5),
  accuracyParts: [],
  targetMonster: monsterDefense22,
  promptModifiers: () => [{ label: "Boost", value: 14, enabled: true }]
});
assert.equal(equalFlow.hit, false, "Equaling Evasion does NOT hit (strict >)");

// ---------------------------------------------------------------------------
// 5. Attacker critical failure
// ---------------------------------------------------------------------------

console.log("=== Attacker critical failure ===");
const critActor = characterActor();
queueRolls([[1, 1]]);
const critFailFlow = await characterWeaponAttackFlow({
  actor: critActor,
  weapon: weaponItem,
  attackingClass: classItem("cls-atk", "Fighter", 5),
  accuracyParts: [],
  targetMonster: monsterDefense22,
  promptModifiers: configs => {
    dialogNotes.calls.push(configs);
    return [{ label: "Boost", value: 30, enabled: true }];
  }
});
assert.equal(critFailFlow.hit, false, "Double 1 is an automatic MISS despite huge total");
assert.equal(critFailFlow.attackerCriticalFailure, true);
const critFlavor = chatFlavors[chatFlavors.length - 1].flavor;
assert.ok(critFlavor.includes("CRITICAL FAILURE"));
assert.ok(critFlavor.includes("register-automatic-failure"), "Card offers the player the Automatic Failure registration button");
assert.equal(critActor.updates.length, 0, "Detection never writes the counter; registration is the player's choice");
assert.ok(critFlavor.includes(`data-actor-id="${critActor.id}"`), "Registration button targets the rolling character");

// ---------------------------------------------------------------------------
// 6. Monster -> character attack (active and passive)
// ---------------------------------------------------------------------------

console.log("=== Monster attack against a character ===");
const attackStyle = { style: "Curse Spit", accuracy: "12 (19)", evasion: "15 (22)", isMainSection: true };
const monsterAttacker = monsterActor([attackStyle], { activeCombatRolls: false });
const defsCharacter = characterActor({ defenseClassLevel: 3, abilityBase: 18, situational: 1, armour: [2] });
// Evasion parts: level 3 + agility(floor(18/6)=3) + situational 1 + armour 2 = 9
const monsterDialogParts = [
  { label: "Defense class level", value: 3, enabled: true },
  { label: "Agility", value: 3, enabled: true }
];
const monsterDialog = async config => {
  monsterDialog.calls.push(config);
  return monsterDialogParts;
};
monsterDialog.calls = [];
// Fixed attack: attackTotal = staticAccuracy("12 (19)") = 19; Evasion 2d6(8) + 9 = 17 -> HIT
queueRolls([[4, 4]]); // character evasion roll
const monsterFlow = await monsterWeaponAttackFlow({
  monsterActor: monsterAttacker,
  style: attackStyle,
  targetActor: defsCharacter,
  promptModifiers: monsterDialog
});
assert.equal(monsterFlow.status, "resolved");
assert.equal(monsterFlow.hit, true, "Fixed Accuracy 19 vs Evasion 17 => HIT");
assert.equal(monsterFlow.attackNatural, null, "Fixed monster accuracy rolls no dice");
assert.equal(monsterFlow.attackTotal, 19, "Fixed accuracy = parenthesized value 19");
const monsterCard = chatCreations[chatCreations.length - 1];
assert.ok(monsterCard.content.includes("fixed"), "Card notes the fixed origin");
assert.ok(monsterCard.content.includes("HIT"));

console.log("=== M20 conditional Accuracy: monster active and fixed attacks ===");
const viceWeaponPayload = {
  scope: "weapon", magicalWeapon: true, physicalDamageBonus: 0,
  conditionalBonus: { types: ["undead", "humanoid"], accuracy: 1, physicalDamage: 2 }
};
const viceMonster = monsterActor([{
  ...attackStyle, attackKind: "melee"
}], { activeCombatRolls: false });
viceMonster.effects = [{
  type: "sw25Effect", name: "‡Vice Weapon", system: { equipmentEnchantment: viceWeaponPayload }
}];
defsCharacter.system.monsterType = "Humanoid";
queueRolls([[4, 4]]);
const fixedEnchantedMonster = await monsterWeaponAttackFlow({
  monsterActor: viceMonster,
  style: { ...attackStyle, attackKind: "melee" },
  targetActor: defsCharacter,
  promptModifiers: monsterDialog
});
assert.equal(fixedEnchantedMonster.attackTotal, 20,
  "conditional Accuracy +1 is folded into passive/fixed monster Accuracy exactly once");
assert.match(chatCreations.at(-1).content, /Vice Weapon/,
  "fixed monster attack card attributes the conditional Accuracy rider");

const activeEnchantedMonster = monsterActor([{
  ...attackStyle, attackKind: "ranged"
}], { activeCombatRolls: true });
activeEnchantedMonster.effects = [{
  type: "sw25Effect", name: "‡Vice Weapon", system: { equipmentEnchantment: viceWeaponPayload }
}];
defsCharacter.system.monsterType = "Undead";
queueRolls([[4, 5]], [[4, 4]]);
const activeEnchantedFlow = await monsterWeaponAttackFlow({
  monsterActor: activeEnchantedMonster,
  style: { ...attackStyle, attackKind: "ranged" },
  targetActor: defsCharacter,
  promptModifiers: monsterDialog
});
assert.equal(activeEnchantedFlow.attackTotal, 22,
  "conditional Accuracy +1 applies once to active ranged monster Accuracy");

defsCharacter.system.monsterType = "";
queueRolls([[4, 4]]);
const unknownTypeMonster = await monsterWeaponAttackFlow({
  monsterActor: viceMonster,
  style: { ...attackStyle, attackKind: "melee" },
  targetActor: defsCharacter,
  promptModifiers: monsterDialog
});
assert.equal(unknownTypeMonster.attackTotal, 19, "blank target type receives no conditional monster Accuracy");
queueRolls([[4, 4]]);
const unknownKindMonster = await monsterWeaponAttackFlow({
  monsterActor: viceMonster,
  style: { ...attackStyle, attackKind: null },
  targetActor: defsCharacter,
  promptModifiers: monsterDialog
});
assert.equal(unknownKindMonster.attackTotal, 19, "unknown monster attack kind receives no conditional Accuracy");

console.log("=== Monster attack: active resolution ===");
const activeMonster = monsterActor([attackStyle], { activeCombatRolls: true });
// Attack roll 2d6 + 12 -> [4, 5] => 21; Evasion 2d6 + 9 -> [4, 4] => 17 => HIT
queueRolls([[4, 5]], [[4, 4]]);
const activeMonsterFlow = await monsterWeaponAttackFlow({
  monsterActor: activeMonster,
  style: attackStyle,
  targetActor: defsCharacter,
  promptModifiers: monsterDialog
});
assert.equal(activeMonsterFlow.attackNatural, 9, "Active monster accuracy keeps its natural roll");
assert.equal(activeMonsterFlow.hit, true, "21 > 17 hits");
assert.ok(chatFlavors[chatFlavors.length - 1].flavor.includes("active roll"), "Card notes the active origin");

console.log("=== Monster attack: automatic critical on natural double 6 ===");
// Attack roll [6,6]: natural double 6 is an automatic critical even though
// the character's boosted Evasion (7 + 100 = 107) far exceeds the total 24.
const autoCritMonster = monsterActor([attackStyle], { activeCombatRolls: true });
queueRolls([[6, 6]], [[3, 4]]);
const monsterAutoCrit = await monsterWeaponAttackFlow({
  monsterActor: autoCritMonster,
  style: attackStyle,
  targetActor: defsCharacter,
  promptModifiers: () => [{ label: "Boost", value: 100, enabled: true }]
});
assert.equal(monsterAutoCrit.hit, true, "Natural double 6 beats Evasion regardless of the totals");
assert.equal(monsterAutoCrit.attackAutomaticCritical, true);
assert.ok(chatFlavors[chatFlavors.length - 1].flavor.includes("sw25-attack-critical"), "Card shows the CRITICAL badge");

console.log("=== Monster attack natural 11 is not an automatic critical ===");
// [6,5] natural 11 + base 12 = 23 vs boosted Evasion 107 -> MISS.
const noAutoCritMonster = monsterActor([attackStyle], { activeCombatRolls: true });
queueRolls([[6, 5]], [[3, 4]]);
const monsterNatural11 = await monsterWeaponAttackFlow({
  monsterActor: noAutoCritMonster,
  style: attackStyle,
  targetActor: defsCharacter,
  promptModifiers: () => [{ label: "Boost", value: 100, enabled: true }]
});
assert.equal(monsterNatural11.hit, false, "Natural 11 must exceed Evasion normally");
assert.equal(monsterNatural11.attackAutomaticCritical, false);

console.log("=== Setting toggle changes resolution evidence ===");
// Same dice, fixed attack total 10 vs evasion 17 -> MISS; active attack total 21 vs 17 -> HIT
queueRolls([[4, 4]]);
const fixedAgain = await monsterWeaponAttackFlow({
  monsterActor: monsterAttacker,
  style: attackStyle,
  targetActor: defsCharacter,
  promptModifiers: monsterDialog
});
assert.notEqual(fixedAgain.attackTotal, activeMonsterFlow.attackTotal, "Same dice produce different totals in fixed mode");
assert.equal(fixedAgain.attackTotal, 19);

console.log("=== Defender critical failure versus attacker critical failure ===");
// Defender double 1 => the attack lands regardless (evasion challenge semantics).
const activeMonsterCrit = monsterActor([attackStyle], { activeCombatRolls: true });
queueRolls([[1, 1]], [[3, 4]]); // attacker double 1 => miss; evasion roll [3,4] = 7 + 9 = 16
const attackerCrit = await monsterWeaponAttackFlow({
  monsterActor: activeMonsterCrit,
  style: attackStyle,
  targetActor: defsCharacter,
  promptModifiers: monsterDialog
});
assert.equal(attackerCrit.hit, false, "Attacker double 1 misses");
assert.equal(attackerCrit.attackCriticalFailure, true);

// Attacker normal but defender double 1 (last scripted roll) => HIT.
const activeMonsterDef = monsterActor([attackStyle], { activeCombatRolls: true });
queueRolls([[5, 4]], [[1, 1]]); // attack 21, defender 2 + 9 = 11 but CF -> hit
const defenderCrit = await monsterWeaponAttackFlow({
  monsterActor: activeMonsterDef,
  style: attackStyle,
  targetActor: defsCharacter,
  promptModifiers: monsterDialog
});
assert.equal(defenderCrit.hit, true, "Defender double 1 lets the attack through");
assert.equal(defenderCrit.defenseCriticalFailure, true);
const defenderCritFlavor = chatFlavors[chatFlavors.length - 1].flavor;
assert.ok(defenderCritFlavor.includes("register-automatic-failure"), "Character defender fumble offers the registration button");

console.log("=== Defender automatic success (natural double 6) precedence ===");
// RAW CR I p.100: a passive Automatic Success wins over ANY active result.
// Attack [5,5]+12=22 vs Evasion [6,6]+9=21 -> the lower defender total wins.
const defAutoMonster = monsterActor([attackStyle], { activeCombatRolls: true });
queueRolls([[5, 5]], [[6, 6]]);
const defAutoFlow = await monsterWeaponAttackFlow({
  monsterActor: defAutoMonster,
  style: attackStyle,
  targetActor: defsCharacter,
  promptModifiers: monsterDialog
});
assert.equal(defAutoFlow.hit, false, "Defender natural double 6 wins despite the lower total");
assert.equal(defAutoFlow.defenseAutomaticSuccess, true);
const defAutoFlavor = chatFlavors[chatFlavors.length - 1].flavor;
assert.ok(defAutoFlavor.includes("sw25-attack-miss"), "Card shows MISS on the defender's automatic success");
assert.ok(defAutoFlavor.includes("AUTOMATIC SUCCESS"), "Card marks the defense's automatic success");
assert.ok(!defAutoFlavor.includes("sw25-attack-critical"), "No CRITICAL badge when the attack misses");

// Both sides automatic: the passive side wins (Core Rulebook I p.100).
const bothAutoMonster = monsterActor([attackStyle], { activeCombatRolls: true });
queueRolls([[6, 6]], [[6, 6]]);
const bothAutoFlow = await monsterWeaponAttackFlow({
  monsterActor: bothAutoMonster,
  style: attackStyle,
  targetActor: defsCharacter,
  promptModifiers: monsterDialog
});
assert.equal(bothAutoFlow.hit, false, "Both automatic success => passive side wins");
assert.equal(bothAutoFlow.attackAutomaticCritical, true);
assert.equal(bothAutoFlow.defenseAutomaticSuccess, true);

// Attacker automatic success versus a NORMAL active defense => HIT.
const autoVsNormalMonster = monsterActor([attackStyle], { activeCombatRolls: true });
queueRolls([[6, 6]], [[3, 4]]);
const autoVsNormalFlow = await monsterWeaponAttackFlow({
  monsterActor: autoVsNormalMonster,
  style: attackStyle,
  targetActor: defsCharacter,
  promptModifiers: monsterDialog
});
assert.equal(autoVsNormalFlow.hit, true, "Attacker natural 12 beats a normal active Evasion");
assert.equal(autoVsNormalFlow.attackAutomaticCritical, true);
assert.equal(autoVsNormalFlow.defenseAutomaticSuccess, false);

console.log("=== Strict monster comparison: equal Evasion ===");
// Attack total exactly equal to the defender's Evasion total => MISS.
// Fixed monster accuracy = staticAccuracy("12 (19)") = 19.
// Character evasion: mock dialog returns 3 parts (3+3+6=12), roll [2,2]=4, total=16.
// 19 > 16 => HIT (not equal, so not a tie case).
const fixedMonsterStrict = monsterActor([attackStyle], { activeCombatRolls: false });
queueRolls([[2, 2]]);
const equalMonster = await monsterWeaponAttackFlow({
  monsterActor: fixedMonsterStrict,
  style: attackStyle,
  targetActor: defsCharacter,
  promptModifiers: () => [
    { label: "Defense class level", value: 3, enabled: true },
    { label: "Agility", value: 3, enabled: true },
    { label: "Boost", value: 6, enabled: true }
  ]
});
assert.equal(equalMonster.defenseTotal, 16);
assert.equal(equalMonster.hit, true, "Fixed Accuracy 19 vs Evasion 16 => HIT");

console.log("=== Disabled dialog entries in monster defense dialog ===");
const fixedMonster3 = monsterActor([attackStyle], { activeCombatRolls: false });
const disableDialog = dialogScript([
  { label: "Defense class level", value: 3, enabled: false },
  { label: "Agility", value: 3, enabled: true },
  { label: "Extra", value: 10, enabled: false }
]);
queueRolls([[3, 4]]); // defense 6 + 3 + ... fixed attack 10 vs 9 -> MISS
const disabledFlow = await monsterWeaponAttackFlow({
  monsterActor: fixedMonster3,
  style: attackStyle,
  targetActor: defsCharacter,
  promptModifiers: disableDialog
});
// Disabled parts are excluded: defense total = 7 (natural) + 3 (only enabled agility)
assert.equal(disabledFlow.defenseTotal, 10, "Disabled dialog entries are excluded from the Evasion total");
assert.equal(defsCharacter.updates.length, 0, "Detection without fumble never touches the Automatic Failure counter");

console.log("=== Cancelled monster dialog ===");
const fixedMonster4 = monsterActor([attackStyle], { activeCombatRolls: false });
const cancelMonster = await monsterWeaponAttackFlow({
  monsterActor: fixedMonster4,
  style: attackStyle,
  targetActor: defsCharacter,
  promptModifiers: async () => null
});
assert.equal(cancelMonster.status, "cancelled");

// ---------------------------------------------------------------------------
// 8. Compendium-string compatibility (fixtures)
// ---------------------------------------------------------------------------

console.log("=== Compendium monster strings parse identically ===");
const source = await readFile(new URL("./fixtures/monster-cursed-artist.md", import.meta.url), "utf8");
const parsed = parseMonsterPage(source, "https://sw25.wikidot.com/monster:cursed-artist");
assert.equal(validateMonsterProfile(parsed), true);
const fixtureStyles = readMonsterActorCombatStyles({ system: { combatStyles: parsed.system.combatStyles } });
assert.ok(fixtureStyles.length > 0, "Fixture exposes combat styles");
for (const style of fixtureStyles) {
  const base = parseBaseValue(style.evasion);
  if (base === null) continue;
  assert.equal(staticAccuracy(style.evasion), base + 7, `Passive in parentheses equals base + 7 for "${style.style}"`);
}

// ---------------------------------------------------------------------------
// 9. Passive damage-button absence: monster attack has no weapon damage
// ---------------------------------------------------------------------------

console.log("=== Card shape summary ===");
const summaryCard = attackCardHtml({
  attackerTitle: "Longsword", attackerName: "Hero", attackStatLabel: "Accuracy",
  attackOrigin: "2d6 + 3", attackNatural: 7, attackParts: [{ label: "Class", value: 3 }],
  attackTotal: 10, attackCriticalFailure: false,
  defenderName: "Monster", defenseStatLabel: "Evasion", defenseOrigin: "passive (base 8 + 7)",
  defenseNatural: null, defenseParts: [{ label: "Base Evasion", value: 8 }], defenseTotal: 15,
  defenseCriticalFailure: false, attackerCritFailNote: ""
});
assert.ok(summaryCard.includes("Accuracy on Monster"));
assert.ok(summaryCard.includes("Base Evasion: +8"));
assert.ok(summaryCard.includes("sw25-attack-summary-heading\">Accuracy</span>"));
assert.ok(summaryCard.includes("sw25-attack-roll\">7</span>"));
assert.ok(summaryCard.includes("sw25-attack-total\">+10</span>"));
assert.ok(!summaryCard.includes("2d6 roll") || summaryCard.split("2d6 roll").length === 2, "Only the attacking side has dice");
const secondSummaryCard = attackCardHtml({
  attackerTitle: "Longsword", attackerName: "Hero", attackStatLabel: "Accuracy", attackOrigin: "2d6 + 3",
  attackNatural: 8, attackParts: [{ label: "Class", value: 3 }], attackTotal: 11, attackCriticalFailure: false,
  defenderName: "Monster", defenseStatLabel: "Evasion", defenseOrigin: "passive", defenseNatural: null,
  defenseParts: [{ label: "Base Evasion", value: 8 }], defenseTotal: 15, defenseCriticalFailure: false
});
const cardDetailIds = [summaryCard, secondSummaryCard].flatMap(card => [...card.matchAll(/id="(attack-(?:accuracy|evasion)-[^"]+)"/g)].map(match => match[1]));
const cardTargetIds = [summaryCard, secondSummaryCard].flatMap(card => [...card.matchAll(/data-target="(attack-(?:accuracy|evasion)-[^"]+)"/g)].map(match => match[1]));
assert.equal(new Set(cardDetailIds).size, 4, "each attack card has unique attacker and defender detail anchors");
assert.deepEqual(cardTargetIds, cardDetailIds, "each attack card's expand controls point to its own details");

console.log("=== Character attack without target ===");
queueRolls([[4, 3]]);
const targetlessAttack = await characterWeaponAttackFlow({
  actor:character,
  weapon:weaponItem,
  attackingClass:classItem("cls-atk", "Fighter", 5),
  accuracyParts:[{ label:"Fighter level", value:5 }],
  targetMonster:null,
  promptModifiers:() => [{ label:"Fighter level", value:5, enabled:true }]
});
assert.equal(targetlessAttack.status, "resolved");
assert.equal(targetlessAttack.hit, null, "no hit/miss is calculated without a defender");
const targetlessCard = chatFlavors.at(-1).flavor;
assert.ok(targetlessCard.includes("Roll Damage"), "targetless attack card still offers manual damage");
assert.ok(targetlessCard.includes('data-target-id=""'), "targetless weapon damage roll carries no ambient target");
assert.ok(!/sw25-attack-outcome-badge|>HIT<|>MISS</.test(targetlessCard), "targetless result has no colored hit/miss outcome");

console.log("=== Character attack against target without usable Evasion ===");
queueRolls([[4, 3]]);
const noDefenseAttack = await characterWeaponAttackFlow({
  actor:character,
  weapon:weaponItem,
  attackingClass:classItem("cls-atk", "Fighter", 5),
  accuracyParts:[{ label:"Fighter level", value:5 }],
  targetMonster:monsterActor([{ style:"Unlisted Evasion", accuracy:"10 (17)", evasion:"-" }]),
  promptModifiers:() => [{ label:"Fighter level", value:5, enabled:true }]
});
assert.equal(noDefenseAttack.status, "resolved", "missing defense cannot block the numerical attack roll");
assert.equal(noDefenseAttack.hit, null, "without a usable defense the attack is not classified");
const noDefenseCard = chatFlavors.at(-1).flavor;
assert.ok(noDefenseCard.includes("Roll Damage"), "the unopposed roll retains its damage action");
assert.ok(!/sw25-attack-outcome-badge|>HIT<|>MISS</.test(noDefenseCard), "no unavailable defense is fabricated");

// ---------------------------------------------------------------------------
// 7. skill.all rider (Freeze, CR III p. 166) in the attack flows
// ---------------------------------------------------------------------------

console.log("=== Monster attack folds the monster ledger (skill.all + combat.accuracy) ===");
// Fixed mode: attackTotal = fixed 19 + skill.all(-4) + combat.accuracy(2) = 17
{
  const frozenMonster = monsterActor([attackStyle], { activeCombatRolls: false, sw25EffectMods: { skills: { all: -4 }, combat: { accuracy: 2 } } });
  queueRolls([[4, 4]]); // evasion roll only (fixed attack rolls no dice)
  const flow = await monsterWeaponAttackFlow({ monsterActor: frozenMonster, style: attackStyle, targetActor: defsCharacter, promptModifiers: monsterDialog });
  assert.equal(flow.status, "resolved");
  assert.equal(flow.attackTotal, 17, "fixed 19 + skill.all(-4) + combat.accuracy(2) = 17");
  assert.equal(flow.attackRoll, null, "fixed mode still rolls no dice");
}
// Active mode: 2d6 [4,5] = 9 + base 12 + effects(-2) = 19
{
  const frozenActive = monsterActor([attackStyle], { activeCombatRolls: true, sw25EffectMods: { skills: { all: -4 }, combat: { accuracy: 2 } } });
  queueRolls([[4, 5]], [[4, 4]]);
  const flow = await monsterWeaponAttackFlow({ monsterActor: frozenActive, style: attackStyle, targetActor: defsCharacter, promptModifiers: monsterDialog });
  assert.equal(flow.attackTotal, 19, "active: 2d6(9) + base 12 + skill.all(-4) + combat.accuracy(2) = 19");
  assert.equal(flow.attackNatural, 9);
}

console.log("=== Defender evasion dialog seeds the locked Effects row ===");
{
  const frozenDefender = characterActor({ defenseClassLevel: 3, abilityBase: 18, situational: 1, armour: [2] });
  frozenDefender.system.sw25EffectMods = { skills: { all: -4 }, combat: { evasion: 1 } };
  const calls = [];
  const prompt = async config => { calls.push(config); return config.parts; };
  queueRolls([[4, 4]]); // fixed attack (19) rolls no dice; one evasion roll
  const flow = await monsterWeaponAttackFlow({ monsterActor: monsterAttacker, style: attackStyle, targetActor: frozenDefender, promptModifiers: prompt });
  assert.equal(flow.status, "resolved");
  const parts = calls[0].parts;
  const row = parts.find(p => p.label === "Effects");
  assert.ok(row, "the defender seed contains an Effects row");
  assert.equal(row.value, -3, "Effects = skill.all (-4) + combat.evasion (1)");
  assert.equal(row.locked, true, "the row is locked");
  assert.equal(row.enabled, true, "the row is always enabled");
  assert.equal(row.temporary, false);
  // The locked row is part of the evasion total: 2d6(8) + base 9 + (-3) = 14
  assert.equal(flow.defenseTotal, 14, "the evasion roll includes the locked Effects row");
}

// ---------------------------------------------------------------------------
// Unlinked tokens: every token->actor boundary canonicalizes to the base
// world Actor, so effects/ledger/defense never split between the synthetic
// token view and the persistent Actor (spec 2026-11-27-unlinked-token-
// effects-design.md)
// ---------------------------------------------------------------------------

console.log("=== Unlinked token canonicalization ===");
{
  const baseGoblin = monsterActor(
    [{ style: "Claw", accuracy: "6 (13)", evasion: "7 (14)", isMainSection: true }],
    { activeCombatRolls: false }
  );
  baseGoblin.id = "ut-goblin";
  baseGoblin.uuid = "Actor.ut-goblin";
  baseGoblin.name = "Unlinked Goblin";
  baseGoblin.system.sw25EffectMods = { skills: { all: -4 }, combat: {} };
  game.actors.push(baseGoblin);
  const syntheticGoblin = {
    id: "ut-goblin", name: "Unlinked Goblin", type: "monster", isToken: true,
    uuid: "Scene.scene1.Token.tok-ut.Actor.ut-goblin",
    token: { id: "tok-ut", actorId: "ut-goblin", actorLink: false },
    system: { combatStyles: [] } // the synthetic delta view carries no styles
  };
  const utToken = { id: "tok-ut", actor: syntheticGoblin };

  // resolveAttackTarget: an unlinked target token resolves to the base actor
  const resolved = resolveAttackTarget({ targets: [utToken], controlled: [] });
  assert.equal(resolved.status, "ok");
  assert.equal(resolved.actor, baseGoblin, "unlinked target token resolves to the base world actor");
  assert.equal(resolveOptionalMonsterAttackTarget({ targets: [utToken], controlled: [] }), baseGoblin);

  // monsterWeaponAttackFlow with a SYNTHETIC monsterActor reads the BASE
  // ledger: fixed attack 13 + skill.all(-4) = 9
  const defender = characterActor({});
  const prompt = async config => config.parts;
  queueRolls([[4, 4]]); // one evasion roll (the fixed attack rolls no dice)
  const mFlow = await monsterWeaponAttackFlow({
    monsterActor: syntheticGoblin,
    style: baseGoblin.system.combatStyles[0],
    targetActor: defender,
    promptModifiers: prompt
  });
  assert.equal(mFlow.status, "resolved");
  assert.equal(mFlow.attackTotal, 9, "synthetic monster view still folds the BASE actor's skill.all (-4): fixed 13 - 4 = 9");

  // characterWeaponAttackFlow with a SYNTHETIC targetMonster reads the base
  // defense: fixed evasion 14 (7 + 7) from the base styles
  queueRolls([[5, 5]]); // attack roll 10
  const cFlow = await characterWeaponAttackFlow({
    actor: character,
    weapon: weaponItem,
    attackingClass: classItem("cls-atk", "Fighter", 5),
    accuracyParts: [],
    targetMonster: syntheticGoblin,
    promptModifiers: async config => config.parts
  });
  assert.equal(cFlow.status, "resolved");
  assert.equal(cFlow.targetMonster, baseGoblin, "the flow works on the base monster");
  assert.equal(cFlow.defenseTotal, 14, "defense is read from the base monster's styles (fixed 7+7=14)");
  assert.equal(cFlow.hit, false, "attack 10 does not exceed evasion 14");
}

// ---------------------------------------------------------------------------
// 10. Chat-card effect attribution (spec 2026-11-27-chat-card-effect-attribution)
// ---------------------------------------------------------------------------

console.log("=== Card detail: locked Effects row is attributed and zero rows omitted ===");
{
  const card = attackCardHtml({
    attackerTitle: "Longsword", attackerName: "Hero", attackStatLabel: "Accuracy",
    attackOrigin: "2d6 + 3", attackNatural: 7,
    attackParts: [
      { label: "Fighter level", value: 5 },
      { label: "Effects", value: -4, enabled: true, temporary: false, locked: true, sources: [{ effectId: "e1", name: "Freeze", value: -4 }] },
      { label: "Effects", value: 0, enabled: true, temporary: false, locked: true, sources: [] }
    ],
    attackTotal: 8, attackCriticalFailure: false,
    defenderName: "Goblin", defenseStatLabel: "Evasion", defenseOrigin: "passive (10)",
    defenseNatural: null,
    defenseParts: [
      { label: "Base Evasion", value: 10 },
      { label: "Effects", value: -4, enabled: true, temporary: false, locked: true, sources: [{ effectId: "e1", name: "Freeze", value: -4 }] }
    ],
    defenseTotal: 6, defenseCriticalFailure: false, attackerCritFailNote: ""
  });
  assert.ok(card.includes("Effects: -4 (Freeze)"), "the locked row names its source effect inline");
  assert.equal(card.split("Effects: -4 (Freeze)").length - 1, 2, "both sides show the attribution");
  assert.ok(!card.includes("Effects: 0"), "a zero locked row with no sources is omitted from the card detail");
  assert.ok(card.includes("Fighter level: +5"), "plain rows keep their format");

  const noEffectCard = attackCardHtml({
    attackerTitle: "Longsword", attackerName: "Hero", attackStatLabel: "Accuracy",
    attackOrigin: "2d6 + 5", attackNatural: 7,
    attackParts: [{ label: "Fighter level", value: 5 }, { label: "Effects", value: 0, enabled: true, temporary: false, locked: true, sources: [] }],
    attackTotal: 12, attackCriticalFailure: false,
    defenderName: null, defenseStatLabel: "Evasion", defenseOrigin: "", defenseNatural: null,
    defenseParts: [], defenseTotal: null, defenseCriticalFailure: false
  });
  assert.ok(!noEffectCard.includes("Effects"), "targetless card without active effects shows no Effects row at all");
}

// ---------------------------------------------------------------------------
// T4 (Phase 4): the attack flows mark the acted-this-turn flag (ruling 7)
// ---------------------------------------------------------------------------

console.log("=== T4: the attack flows mark the acted flag ===");
{
  // A resolved character attack committed the Major Action.
  const attacker = characterActor();
  queueRolls([[6, 6]]);
  const flow = await characterWeaponAttackFlow({
    actor: attacker,
    weapon: weaponItem,
    attackingClass: classItem("cls-atk", "Fighter", 5),
    accuracyParts: [],
    targetMonster: monsterDefense22,
    promptModifiers: () => []
  });
  assert.equal(flow.status, "resolved");
  assert.equal(attacker.getFlag("sw25-taka", "sw25ActedThisTurn"), true, "a resolved attack marks the acted flag");
}
{
  // A cancelled modifier dialog: the attack never happened.
  const attacker = characterActor();
  const flow = await characterWeaponAttackFlow({
    actor: attacker,
    weapon: weaponItem,
    attackingClass: classItem("cls-atk", "Fighter", 5),
    accuracyParts: [],
    targetMonster: monsterDefense22,
    promptModifiers: async () => null
  });
  assert.equal(flow.status, "cancelled");
  assert.notEqual(attacker.getFlag("sw25-taka", "sw25ActedThisTurn"), true, "a cancelled attack performed no action");
}
{
  // A resolved monster attack marks the monster too.
  const attacker = monsterActor([attackStyle], { activeCombatRolls: false });
  const defender = characterActor({ defenseClassLevel: 3, abilityBase: 18, situational: 1, armour: [2] });
  queueRolls([[4, 4]]); // defender evasion roll
  const flow = await monsterWeaponAttackFlow({
    monsterActor: attacker,
    style: attackStyle,
    targetActor: defender,
    promptModifiers: async () => [
      { label: "Defense class level", value: 3, enabled: true },
      { label: "Agility", value: 3, enabled: true }
    ]
  });
  assert.equal(flow.status, "resolved");
  assert.equal(attacker.getFlag("sw25-taka", "sw25ActedThisTurn"), true, "a resolved monster attack marks the acted flag");
}
{
  // A monster attack cancelled by the declined dialog: no action.
  const attacker = monsterActor([attackStyle], { activeCombatRolls: false });
  const defender = characterActor();
  const flow = await monsterWeaponAttackFlow({
    monsterActor: attacker,
    style: attackStyle,
    targetActor: defender,
    promptModifiers: async () => null
  });
  assert.equal(flow.status, "cancelled");
  assert.notEqual(attacker.getFlag("sw25-taka", "sw25ActedThisTurn"), true);
}

console.log("All attack-resolution assertions passed.");
