// Sword World 2.5 - monster Accuracy Condition-row suite (Phase 5
// enforcement, Task 8).
//
// Closes the last Phase 5 code gap (spec §7): the monster weapon-attack flow
// assembled its Accuracy modifier from raw `sw25EffectModifier` sums, which
// carry the effect ledger but BYPASS the shared `effectModifierParts`
// builder — so a PRONE monster's own attack missed its −2 "Condition" row
// (CR I p. 97) that the character path has paid since 0.23.2. This suite pins:
//   1. a prone monster's active Accuracy folds the −2 (roll formula + total)
//      and the card shows the "Condition: -2 (Prone)" row on the Accuracy side;
//   2. the same fold applies in fixed mode (the modifier is not a die, per the
//      DEC-28 ruling that already folds the ledger into fixed totals);
//   3. a monster WITHOUT conditions assembles exactly as before the change
//      (no extra rows, same totals — regression);
//   4. the ledger (skill.all, e.g. Freeze CR III p. 166) and the Condition row
//      coexist and stack, Effects row first;
//   5. prone never RESTRICTS the attack (the Task 5 guard ignores prone — the
//      −2 modifier is the only consequence).
//
// Regression: attack-resolution.test.mjs + monster-combat-resolution.test.mjs.

import assert from "node:assert/strict";

// ── Foundry environment mock (before any module import; the
//    attack-resolution.test.mjs conventions) ─────────────────────────────────

let rollQueue = [];
const rollFormulas = [];
const cards = []; // { via: "roll" | "create", html }
const notifications = [];

class MockRoll {
  constructor(formula) {
    this.formula = formula;
    rollFormulas.push(formula);
    this.dice = [];
    this._total = 0;
  }

  async evaluate() {
    const script = rollQueue.shift();
    assert.ok(script, `No scripted roll for "${this.formula}"`);
    // Accept both shapes: a flat dice list ([4,3]) or the house convention
    // ([[4,3]]) — one entry per dice term.
    const terms = Array.isArray(script?.[0]) ? script : [script];
    this.dice = terms.map(results => ({
      results: results.map(value => ({ result: value, active: true }))
    }));
    let modifier = 0;
    if (/\+/.test(this.formula)) modifier = Number(this.formula.match(/\+\s*(-?\d+)/)?.[1] ?? 0);
    else if (/\s-\s/.test(this.formula)) modifier = -Number(this.formula.match(/-\s*(\d+)/)?.[1] ?? 0);
    this._total = terms.flat().reduce((a, b) => a + b, 0) + modifier;
    return this;
  }

  get total() { return this._total; }

  async toMessage({ speaker, flavor } = {}) {
    cards.push({ via: "roll", speaker, html: flavor });
    return { id: `msg-${cards.length}` };
  }
}

globalThis.Roll = MockRoll;
globalThis.ChatMessage = {
  getSpeaker({ actor } = {}) { return { actor }; },
  async create(data) { cards.push({ via: "create", html: data.content }); return { id: `msg-${cards.length}` }; }
};
globalThis.foundry = {
  utils: {
    escapeHTML(value) {
      return String(value ?? "")
        .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
    },
    mergeObject: (a, b) => ({ ...a, ...b }),
    randomID() { return `r${Math.random().toString(36).slice(2, 12)}`; }
  }
};
const worldSettings = new Map();
globalThis.game = {
  settings: {
    get(scope, key) { return worldSettings.get(`${scope}.${key}`); },
    set(scope, key, value) { worldSettings.set(`${scope}.${key}`, structuredClone(value)); }
  },
  user: { isGM: true },
  actors: []
};
globalThis.ui = {
  notifications: {
    warn: message => notifications.push(["warn", message]),
    info: message => notifications.push(["info", message]),
    error: message => notifications.push(["error", message])
  }
};
globalThis.canvas = { tokens: { controlled: [] } };

const queueRolls = (...results) => { rollQueue = [...results]; };
const lastCard = () => cards[cards.length - 1]?.html ?? "";
const resetWorld = () => {
  rollQueue = [];
  rollFormulas.length = 0;
  cards.length = 0;
  notifications.length = 0;
  worldSettings.clear();
  game.actors = [];
};

// ── Import after mocks ─────────────────────────────────────────────────────

const { monsterWeaponAttackFlow } = await import("../module/combat/attack-resolution.mjs");
const { sw25CombatActionBlock } = await import("../module/effects/restrictions.mjs");

// ── Fixtures ───────────────────────────────────────────────────────────────

// Attack style with base Accuracy 3 / fixed 10 ("3 (10)").
const attackStyle = { style: "Claw", accuracy: "3 (10)", evasion: "2 (9)", isMainSection: true };

let nextEffectId = 1;

const proneEffect = () => ({
  id: `ef-prone-${nextEffectId++}`,
  name: "Prone",
  type: "sw25Effect",
  system: { condition: "prone" }
});

const freezeEffect = () => ({
  id: `ef-freeze-${nextEffectId++}`,
  name: "Freeze",
  type: "sw25Effect",
  system: { changes: [{ key: "skill.all", type: "add", value: -4 }] }
});

const monsterActor = ({ activeCombatRolls = true, effects = [], effectMods = null } = {}) => {
  const system = {
    species: "Goblin",
    activeCombatRolls,
    combatStyles: [attackStyle]
  };
  if (effectMods) system.sw25EffectMods = effectMods;
  return {
    id: `monster-${nextEffectId++}`,
    uuid: `Actor.monster-${nextEffectId++}`,
    name: "Goblin",
    type: "monster",
    system,
    effects: [...effects],
    flags: {},
    getFlag(scope, key) { return this.flags[`${scope}:${key}`]; },
    async setFlag(scope, key, value) { this.flags[`${scope}:${key}`] = value; return this; },
    async unsetFlag(scope, key) { delete this.flags[`${scope}:${key}`]; return this; }
  };
};

// Healthy character defender (evasion parts: level 3 + agility 3 + situational
// 1 + armour 2 = 9), the attack-resolution.test.mjs shape.
const characterActor = () => {
  const items = [
    { id: "cls-def", name: "Fighter", type: "class", system: { level: 3 } },
    { id: "arm-0", name: "Leather Armour", type: "armour", system: { evasion: 2, equipped: true } }
  ];
  const itemsMap = new Map(items.map(item => [item.id, item]));
  const itemsArray = [...items];
  return {
    id: "hero",
    name: "Hero",
    type: "character",
    system: {
      combat: { defenseClassId: "cls-def", situationalEvasion: 1, accuracyMod: 0 },
      abilityBases: { skill: 18 },
      abilityAdjustments: {}
    },
    items: {
      get: id => itemsMap.get(id) ?? null,
      filter: fn => itemsArray.filter(fn)
    },
    updates: [],
    async update(data) { this.updates.push(data); },
    flags: {},
    getFlag(scope, key) { return this.flags[`${scope}:${key}`]; },
    async setFlag(scope, key, value) { this.flags[`${scope}:${key}`] = value; return this; },
    async unsetFlag(scope, key) { delete this.flags[`${scope}:${key}`]; return this; },
    isToken: false
  };
};

// Accept the seeded defense dialog unchanged (the character's own Evasion
// rows; the monster's Accuracy side never prompts).
const acceptDefenseSeed = async config => config.parts;

// ── 1. Prone monster, ACTIVE Accuracy: the −2 Condition row joins the roll ──

console.log("=== Prone monster, active Accuracy: Condition row on the roll and the card ===");
{
  resetWorld();
  const prone = monsterActor({ activeCombatRolls: true, effects: [proneEffect()] });
  const defender = characterActor();
  // Attack roll [4,3] = 7; with base 3 and the prone −2 the modifier is +1,
  // so the total is 8 (pre-change it would have been 2d6 + 3 = 10).
  queueRolls([4, 3], [2, 2]); // attack roll, then defender evasion roll
  const flow = await monsterWeaponAttackFlow({
    monsterActor: prone,
    style: attackStyle,
    targetActor: defender,
    promptModifiers: acceptDefenseSeed
  });
  assert.equal(flow.status, "resolved", "the prone monster's attack resolves");
  assert.equal(rollFormulas[0], "2d6 + 1", "the attack roll formula folds the −2 (base 3, prone −2)");
  assert.equal(flow.attackNatural, 7, "natural dice stay pure (7)");
  assert.equal(flow.attackTotal, 8, "2d6(7) + base(3) + prone(-2) = 8");

  const card = lastCard();
  assert.ok(card.includes("Condition: -2 (Prone)"), "the card shows the Condition row with its source");
  assert.ok(card.includes("Base Accuracy: +3"), "the base row keeps its format");
  assert.ok(card.indexOf("Condition: -2 (Prone)") < card.indexOf("sw25-attack-vs"),
    "the Condition row sits on the Accuracy side, before the vs separator");
  assert.ok(!card.includes("Effects:"), "a monster with no effects shows no Effects row (zero locked rows are omitted)");
  console.log("  ✓ PASS (active mode)");
}

// ── 2. Prone monster, FIXED Accuracy: the −2 folds into the fixed total ─────

console.log("=== Prone monster, fixed Accuracy: the −2 folds into the fixed total ===");
{
  resetWorld();
  const prone = monsterActor({ activeCombatRolls: false, effects: [proneEffect()] });
  const defender = characterActor();
  queueRolls([4, 4]); // defender evasion roll only — fixed mode rolls no attack dice
  const flow = await monsterWeaponAttackFlow({
    monsterActor: prone,
    style: attackStyle,
    targetActor: defender,
    promptModifiers: acceptDefenseSeed
  });
  assert.equal(flow.status, "resolved");
  assert.equal(flow.attackRoll, null, "fixed mode still rolls no attack dice");
  assert.equal(flow.attackTotal, 8, "fixed 10 + prone(-2) = 8 (the modifier is not a die — DEC-28 folding)");
  assert.ok(lastCard().includes("Condition: -2 (Prone)"), "the fixed-mode card shows the Condition row too");
  console.log("  ✓ PASS (fixed mode)");
}

// ── 3. Regression: a monster WITHOUT conditions assembles exactly as before ─

console.log("=== No conditions: assembly identical to the pre-change behaviour ===");
{
  resetWorld();
  const healthy = monsterActor({ activeCombatRolls: true });
  const defender = characterActor();
  queueRolls([4, 3], [2, 2]);
  const flow = await monsterWeaponAttackFlow({
    monsterActor: healthy,
    style: attackStyle,
    targetActor: defender,
    promptModifiers: acceptDefenseSeed
  });
  assert.equal(flow.status, "resolved");
  assert.equal(rollFormulas[0], "2d6 + 3", "no conditions -> the formula keeps the bare base modifier");
  assert.equal(flow.attackNatural, 7);
  assert.equal(flow.attackTotal, 10, "2d6(7) + base(3) = 10, same total as before the change");
  const card = lastCard();
  assert.ok(card.includes("Base Accuracy: +3"), "the base row is unchanged");
  assert.ok(!card.includes("Condition:"), "no Condition row without conditions");
  assert.ok(!card.includes("Effects:"), "no Effects row without effects");
  console.log("  ✓ PASS (active mode)");
}
{
  resetWorld();
  const healthy = monsterActor({ activeCombatRolls: false });
  const defender = characterActor();
  queueRolls([4, 4]);
  const flow = await monsterWeaponAttackFlow({
    monsterActor: healthy,
    style: attackStyle,
    targetActor: defender,
    promptModifiers: acceptDefenseSeed
  });
  assert.equal(flow.status, "resolved");
  assert.equal(flow.attackTotal, 10, "fixed 10 unchanged without conditions");
  assert.ok(!lastCard().includes("Condition:"), "fixed mode shows no Condition row without conditions");
  console.log("  ✓ PASS (fixed mode)");
}

// ── 4. Ledger and Condition row coexist (Freeze + prone) ────────────────────

console.log("=== Freeze ledger and prone Condition row stack, Effects row first ===");
{
  resetWorld();
  const frozen = monsterActor({
    activeCombatRolls: true,
    effects: [proneEffect(), freezeEffect()],
    effectMods: { skills: { all: -4 }, combat: {} }
  });
  const defender = characterActor();
  // Attack roll [4,3] = 7; modifier = base 3 + skill.all(-4) + prone(-2) = -3.
  queueRolls([4, 3], [2, 2]);
  const flow = await monsterWeaponAttackFlow({
    monsterActor: frozen,
    style: attackStyle,
    targetActor: defender,
    promptModifiers: acceptDefenseSeed
  });
  assert.equal(flow.status, "resolved");
  assert.equal(rollFormulas[0], "2d6 - 3", "the roll folds ledger and Condition together (3 - 4 - 2)");
  assert.equal(flow.attackTotal, 4, "2d6(7) - 3 = 4");
  const card = lastCard();
  assert.ok(card.includes("Effects: -4 (Freeze)"), "the ledger row keeps its attribution");
  assert.ok(card.includes("Condition: -2 (Prone)"), "the Condition row joins it");
  assert.ok(card.indexOf("Effects: -4 (Freeze)") < card.indexOf("Condition: -2 (Prone)"),
    "the Effects row precedes the Condition row (effectModifierParts order)");
  console.log("  ✓ PASS (active mode)");
}

// ── 5. Prone is NOT restriction-blocked (Task 5 guard pin) ──────────────────

console.log("=== Prone never restricts the monster's attack (modifier is the only consequence) ===");
{
  resetWorld();
  const prone = monsterActor({ activeCombatRolls: true, effects: [proneEffect()] });
  assert.equal(sw25CombatActionBlock(prone, "attack"), null,
    "the Task 5 decision helper returns null for a prone attacker");
  const defender = characterActor();
  queueRolls([4, 3], [2, 2]);
  const flow = await monsterWeaponAttackFlow({
    monsterActor: prone,
    style: attackStyle,
    targetActor: defender,
    promptModifiers: acceptDefenseSeed
  });
  assert.equal(flow.status, "resolved", "the flow resolves — never 'restricted'");
  assert.equal(notifications.length, 0, "no restriction toast was raised");
  console.log("  ✓ PASS (service + flow)");
}

console.log("restrictions-monster-accuracy.test.mjs: OK — prone monster Accuracy carries the shared Condition row (active + fixed), condition-free assembly unchanged, prone never restricts.");
