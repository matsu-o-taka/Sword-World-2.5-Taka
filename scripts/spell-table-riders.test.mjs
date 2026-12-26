// Sword World 2.5 - branch-dependent 2d table rider application tests
// (Phase 10, M21: rules/spell-table-riders.mjs + the spell-cast.mjs wiring).
//
// Uses the MockRoll + rollQueue + ChatMessage capture + real EffectService
// harness of scripts/spell-cast.test.mjs. The 2d table roll is a plain
// `new Roll("2d6")` (no fumble branch: double 1 = total 2 = first branch).
//
// Coverage (plan 2026-12-25-phase10-generic-2d-tables, Task 6):
//   1. Insanity roll 2 (double 1): 2-4 branch (changes + berserk condition,
//      3 rounds / 30 s, shared castId, branch flags, no fumble card).
//   2. Insanity roll 7: ability.intelligence -12, 18 rounds / 180 s.
//   3. Insanity roll 11: TWO restriction effects (attack then spellcast),
//      3 rounds, neither carries changes/conditions.
//   4. Banish with two eligible targets: independent rolls resolve different
//      branches; each card names its target.
//   5. Manual branch (Banish/Fear 10-12): zero effects, card carries the
//      printed flee/cower text.
//   6. Test-injected table with an unknown change key: warn, that piece
//      dropped, the remaining pieces still apply.
//   7. Wiring: createCastEffects for a rider spell calls the rider path once
//      (eligible target only); the standard path never runs.
//   8. postCastCard renders the 2d-table note for a rider spell only.

import assert from "node:assert/strict";

// ── Global Foundry environment mock (before any module import) ──────────────

let rollQueue = [];
const chatCreations = [];
const rollMessages = [];

class MockRoll {
  constructor(formula) {
    this.formula = formula;
    this.dice = [];
  }

  async evaluate() {
    const script = rollQueue.shift();
    assert.ok(script, `No scripted roll for "${this.formula}" (queue empty)`);
    this.dice = [{ results: script.map(value => ({ result: value, active: true })) }];
    const diceSum = script.reduce((sum, value) => sum + value, 0);
    const constants = String(this.formula)
      .replace(/\d*d\d+/gi, " ")
      .match(/[+-]?\d+/g) ?? [];
    this._total = diceSum + constants.reduce((sum, term) => sum + Number(term), 0);
    this._diceTotal = diceSum;
    return this;
  }

  get total() { return this._total; }
  get diceTotal() { return this._diceTotal; }

  async toMessage(message) { rollMessages.push({ formula: this.formula, total: this.total, message }); }
}

let nextMockId = 1;

class MockEffect {
  constructor(data) {
    Object.assign(this, data);
    this.id = data.id ?? `ef-${nextMockId++}`;
    this.system = data.system ?? {};
  }
  async delete() {
    const owner = actorsCollection.find(actor => actor.effects.includes(this));
    if (owner) owner.effects = owner.effects.filter(effect => effect !== this);
    return this;
  }
}

class MockItemCollection extends Array {
  get(id) { return this.find(item => item.id === id) ?? null; }
}

class MockActor {
  constructor(id, name, system = {}) {
    this.id = id;
    this.uuid = `Actor.${id}`;
    this.name = name;
    this.type = system.type ?? "character";
    this.isOwner = true;
    this.items = MockItemCollection.from(system.items ?? []);
    this.effects = [];
    this.flags = {};
    this.system = system;
  }
  getFlag(scope, key) { return this.flags[`${scope}:${key}`]; }
  async setFlag(scope, key, value) { this.flags[`${scope}:${key}`] = value; return this; }
  async unsetFlag(scope, key) { delete this.flags[`${scope}:${key}`]; return this; }
  async createEmbeddedDocuments(type, dataArray) {
    const created = [];
    for (const data of dataArray) {
      const effect = new MockEffect({ ...data, id: `ef-${nextMockId++}` });
      this.effects.push(effect);
      created.push(effect);
    }
    return created;
  }
  async deleteEmbeddedDocuments(type, ids) {
    const removed = this.effects.filter(effect => ids.includes(effect.id));
    this.effects = this.effects.filter(effect => !removed.includes(effect));
    return removed;
  }
  async update(changes) { applyFlattened(this, changes); return this; }
}

function applyFlattened(target, changes) {
  for (const [key, value] of Object.entries(changes)) {
    const path = key.split(".");
    let node = target;
    for (const part of path.slice(0, -1)) node = node[part] ?? (node[part] = {});
    node[path.at(-1)] = value;
  }
}

const actorsCollection = [];
const spellCollection = new Map();
let combatState = null;
const uiMessages = [];

globalThis.Roll = MockRoll;
globalThis.ChatMessage = {
  getSpeaker({ actor } = {}) { return { actor }; },
  async create(data) {
    chatCreations.push(data);
    return { id: `create-${chatCreations.length}` };
  }
};
globalThis.fromUuid = async uuid => spellCollection.get(uuid)
  ?? actorsCollection.find(a => a.uuid === uuid) ?? null;
globalThis.Hooks = { on() {} };
globalThis.ui = {
  notifications: {
    warn(message) { uiMessages.push({ kind: "warn", message: String(message) }); },
    info() {},
    error(message) { uiMessages.push({ kind: "error", message: String(message) }); }
  }
};
globalThis.foundry = {
  applications: { api: { DialogV2: class MockDialogV2 { static async wait() { return null; } } } },
  data: { ActiveEffectTypeDataModel: class ActiveEffectTypeDataModelStub {} },
  utils: {
    escapeHTML: value => String(value ?? ""),
    randomID() { return `r${Math.random().toString(36).slice(2, 12)}`; }
  }
};
globalThis.game = {
  user: { isGM: true, id: "gm-user", targets: [] },
  actors: actorsCollection,
  items: { get: uuid => spellCollection.get(uuid) ?? null },
  targets: [],
  users: { activeGM: { id: "gm-user" } },
  socket: { async emit() {}, on() {} },
  get combat() { return combatState; },
  combats: { get: () => null }
};
globalThis.canvas = { tokens: { placeables: [] } };

// ── Fixtures ────────────────────────────────────────────────────────────────

const CLASS = (id, name, level) => ({ type: "class", id, name, system: { level, category: "B", classType: "Wizard" } });
const SPELL = (id, name, system) => {
  const spell = { type: "spell", id, name, system: { className: "Sorcerer", specialDamageBands: [], ...system } };
  spell.uuid = `Actor.caster.Item.${id}`;
  spellCollection.set(spell.uuid, spell);
  return spell;
};

const caster = new MockActor("caster", "Caster", {
  type: "character",
  abilityBases: { mind: 12 },
  abilityAdjustments: {},
  mp: { value: 20, max: 20 },
  hp: { value: 20, max: 20 },
  combat: {},
  items: [CLASS("cls-sorcerer", "Sorcerer", 5)]
});
actorsCollection.push(caster);

const setCombat = () => {
  combatState = {
    id: "combat-1",
    round: 1,
    combatants: [{ id: "cmbt-caster", actorUuid: caster.uuid, tokenId: "tkn-caster", actor: caster }]
  };
};
const clearCombat = () => { combatState = null; };

const targetOf = (id, name) => {
  const target = new MockActor(id, name, { type: "monster", hp: { value: 20 } });
  actorsCollection.push(target);
  return target;
};

// Insanity (CR II p. 180): Instant/Various, Resistance Neg, canonical table
// resolved by name.
const insanity = SPELL("insanity", "Insanity", {
  mpCost: 9,
  hasPowerTable: false,
  metadata: "Target: 1 Character\nDuration: Instant/Various\nResistance: Neg",
  target: "character",
  duration: "Instant/Various",
  resistance: "neg"
});

// †Banish (CR I p. 231): area/5, Instant/Various, Resistance Neg, shared
// Banish/Fear canonical table (resolved by the alias "banish").
const banish = SPELL("banish", "†Banish", {
  mpCost: 3,
  hasPowerTable: false,
  metadata: "Target: 1 area (3m Radius)/5\nDuration: Instant/Various\nResistance: Neg",
  target: { type: "area", areaCount: 1, radius: 3, selection: "all", maxTargets: null },
  duration: "Instant/Various",
  resistance: "neg"
});

// Non-rider spell for the postCastCard negative case.
const plainMinorSpell = SPELL("plain-minor", "Plain Minor", {
  mpCost: 2,
  hasPowerTable: false,
  metadata: "Target: Self\nDuration: Instant/3 rounds\nResistance: Can't",
  target: "caster",
  duration: "Instant/3 rounds",
  resistance: "cant",
  minorAction: true
});

const record = label => console.log(`  PASS: ${label}`);
const branchCards = () => chatCreations.filter(entry => String(entry.content ?? "").includes("sw25-spell-table-card"));
const lastBranchCard = () => branchCards().at(-1)?.content ?? "";

// ── Module imports (after the environment mock) ─────────────────────────────

const service = await import("../module/effects/effect-service.mjs");
const { registerSw25StackingResolver, initializeEffectService } = service;
registerSw25StackingResolver(() => ({ outcome: "accumulate" }));
initializeEffectService();

const {
  applyInstantXPersistentEffect,
  createCastEffects,
  postCastCard
} = await import("../module/rules/spell-cast.mjs");
const { applySw25SpellTableRiders, applySw25TableBranch } = await import("../module/rules/spell-table-riders.mjs");

const riderContext = (spell, overrides = {}) => ({
  spellUuid: spell.uuid,
  casterUuid: caster.uuid,
  successValue: 12,
  successValueSource: "check",
  castId: "cast-rider-1",
  castingClassId: "cls-sorcerer",
  ...overrides
});

let passed = 0;
const ok = label => { passed += 1; record(label); };

// ── 1. Insanity roll 2 (double 1): the first branch applies ─────────────────

{
  setCombat();
  const target = targetOf("t-ins-2", "Target Insanity 2");
  chatCreations.length = 0;
  rollQueue = [[1, 1]];
  const result = await applySw25SpellTableRiders({
    spell: insanity, caster, target, context: riderContext(insanity)
  });
  assert.equal(rollQueue.length, 0, "one 2d roll was consumed");
  assert.equal(result.roll, 2, "double 1 resolves total 2 (no fumble branch)");
  assert.equal(target.effects.length, 1, "one persistent effect carries changes + the berserk condition");
  const effect = target.effects[0];
  assert.deepEqual(effect.system.changes, [
    { key: "combat.accuracy", type: "add", value: 2 },
    { key: "combat.evasion", type: "add", value: -2 }
  ], "the branch changes ride the effect");
  assert.equal(effect.system.condition, "berserk", "the berserk condition is applied");
  assert.equal(effect.system.durationScale, "rounds");
  assert.equal(effect.system.initialDuration, 3);
  assert.equal(effect.system.remainingDuration, 3);
  assert.deepEqual(effect.system.sourceDuration, { unit: "seconds", amount: 30 }, "the 30 s branch identity travels with the effect");
  assert.equal(effect.system.castId, "cast-rider-1", "the castId is shared");
  assert.deepEqual(effect.flags["sw25-taka"].sw25TableBranch, {
    roll: 2,
    min: 2,
    max: 4,
    text: "The target goes berserk, gaining a +2 bonus on Accuracy checks and a -2 penalty on Evasion checks for 30 seconds (3 rounds).",
    note: "Cannot perform rational actions; even an 'Average' or 'High' intellect is treated as 'Low'; cannot cast spells at all (printed clause; the berserk condition already blocks casting)."
  }, "the branch flags record the rolled branch");
  const card = lastBranchCard();
  assert.ok(card.includes("Insanity"), "the branch card names the spell");
  assert.ok(card.includes("Target Insanity 2"), "the branch card names the target");
  assert.ok(card.includes("2d"), "the branch card is a 2d table card");
  assert.ok(card.includes("Rolled 2 → 2–4"), "the branch card shows rolled total and branch bounds");
  assert.ok(card.includes("+2 bonus on Accuracy"), "the branch card prints the printed text");
  assert.ok(card.includes("Accuracy +2") && card.includes("Evasion -2"), "the applied modifiers are listed");
  assert.ok(card.includes("Berserk"), "the applied condition is listed");
  assert.ok(card.includes("Cannot perform rational actions"), "the branch note is rendered");
  assert.ok(!chatCreations.some(entry => /fumble/i.test(String(entry.content ?? ""))), "no fumble card is posted for a double 1");
  assert.ok(!chatCreations.some(entry => /no damage/i.test(String(entry.content ?? ""))), "no 'no damage' message is posted");
  ok("case 1: Insanity roll 2 (double 1) applies the 2-4 branch (changes + berserk, 3 rounds / 30 s, flags, card)");

  // Out of combat (no caster anchor): the manual fallback keeps the branch's
  // 30 s identity (never the generic 10 s default).
  clearCombat();
  const oocTarget = targetOf("t-ins-2-ooc", "Target Insanity 2 OOC");
  rollQueue = [[1, 1]];
  await applySw25SpellTableRiders({ spell: insanity, caster, target: oocTarget, context: riderContext(insanity) });
  assert.equal(oocTarget.effects.length, 1);
  assert.equal(oocTarget.effects[0].system.durationScale, "other", "no anchor: manual fallback scale");
  assert.equal(oocTarget.effects[0].system.initialDuration, null, "no counters invented out of combat");
  assert.deepEqual(oocTarget.effects[0].system.sourceDuration, { unit: "seconds", amount: 30 },
    "the manual fallback honors the branch's sourceDuration (30 s, not 10 s)");
  ok("case 1b: out-of-combat manual fallback keeps the branch's sourceDuration (30 s)");
}

// ── 2. Insanity roll 7: ability.intelligence -12, 18 rounds / 180 s ─────────

{
  setCombat();
  const target = targetOf("t-ins-7", "Target Insanity 7");
  chatCreations.length = 0;
  rollQueue = [[3, 4]];
  const result = await applySw25SpellTableRiders({ spell: insanity, caster, target, context: riderContext(insanity) });
  assert.equal(result.roll, 7);
  assert.equal(target.effects.length, 1, "one persistent effect");
  const effect = target.effects[0];
  assert.deepEqual(effect.system.changes, [{ key: "ability.intelligence", type: "add", value: -12 }]);
  assert.equal(effect.system.condition ?? null, null, "no condition on the 5-9 branch");
  assert.equal(effect.system.durationScale, "rounds");
  assert.equal(effect.system.initialDuration, 18);
  assert.equal(effect.system.remainingDuration, 18);
  assert.deepEqual(effect.system.sourceDuration, { unit: "seconds", amount: 180 });
  assert.equal(effect.flags["sw25-taka"].sw25TableBranch.min, 5);
  assert.equal(effect.flags["sw25-taka"].sw25TableBranch.max, 9);
  const card = lastBranchCard();
  assert.ok(card.includes("Rolled 7 → 5–9"));
  assert.ok(card.includes("Intelligence -12"));
  assert.ok(card.includes("minimum of 1"), "the printed minimum/GM note is rendered");
  ok("case 2: Insanity roll 7 applies ability.intelligence -12 for 18 rounds / 180 s");
}

// ── 3. Insanity roll 11: TWO restriction effects (attack then spellcast) ────

{
  setCombat();
  const target = targetOf("t-ins-11", "Target Insanity 11");
  chatCreations.length = 0;
  rollQueue = [[5, 6]];
  await applySw25SpellTableRiders({ spell: insanity, caster, target, context: riderContext(insanity) });
  assert.equal(target.effects.length, 2, "one persistent effect per restriction facet");
  const [attackEffect, spellcastEffect] = target.effects;
  assert.deepEqual(attackEffect.system.restriction.facet, "attack", "first call: attack facet");
  assert.deepEqual(spellcastEffect.system.restriction.facet, "spellcast", "second call: spellcast facet");
  for (const effect of target.effects) {
    assert.equal((effect.system.changes ?? []).length, 0, "neither effect carries changes");
    assert.equal(effect.system.condition ?? null, null, "neither effect carries a condition");
    assert.equal(effect.system.durationScale, "rounds");
    assert.equal(effect.system.initialDuration, 3);
    assert.equal(effect.system.remainingDuration, 3);
    assert.deepEqual(effect.system.sourceDuration, { unit: "seconds", amount: 30 });
    assert.equal(effect.flags["sw25-taka"].sw25TableBranch.roll, 11);
    assert.equal(effect.system.castId, "cast-rider-1", "both effects share the castId");
    assert.ok(String(effect.system.restriction.note ?? "").includes("may move, take Minor Actions"), "each restriction carries the printed note");
  }
  const card = lastBranchCard();
  assert.ok(card.includes("Restriction: Attack") && card.includes("Restriction: Spellcast"), "the card lists both restrictions");
  ok("case 3: Insanity roll 11 creates the attack + spellcast restriction effects for 3 rounds");
}

// ── 4. †Banish with two eligible targets: independent per-target rolls ──────

{
  setCombat();
  const targetA = targetOf("t-ban-a", "Banish Target A");
  const targetB = targetOf("t-ban-b", "Banish Target B");
  chatCreations.length = 0;
  rollQueue = [[1, 2], [5, 6]]; // total 3 -> 2-4 branch; total 11 -> 10-12 manual
  await createCastEffects({
    spell: banish,
    caster,
    targetResults: [{ target: targetA, resisted: false }, { target: targetB, resisted: false }],
    successValue: 14,
    successValueSource: "check"
  });
  assert.equal(rollQueue.length, 0, "one independent 2d roll per target");
  assert.equal(targetA.effects.length, 1, "target A landed on the 2-4 branch (changes + berserk)");
  assert.deepEqual(targetA.effects[0].system.changes, [
    { key: "combat.accuracy", type: "add", value: 2 },
    { key: "combat.evasion", type: "add", value: -2 }
  ]);
  assert.equal(targetA.effects[0].system.condition, "berserk");
  assert.equal(targetB.effects.length, 0, "target B landed on the manual 10-12 branch (no automatic effect)");
  const cards = branchCards();
  assert.equal(cards.length, 2, "one branch card per affected target");
  const cardA = cards.find(entry => String(entry.content).includes("Banish Target A"));
  const cardB = cards.find(entry => String(entry.content).includes("Banish Target B"));
  assert.ok(cardA && cardA.content.includes("Rolled 3 → 2–4") && !cardA.content.includes("Banish Target B"), "card A names its target");
  assert.ok(cardB && cardB.content.includes("Rolled 11 → 10–12") && !cardB.content.includes("Banish Target A"), "card B names its target");
  ok("case 4: †Banish two targets roll independently and each card names its target");
}

// ── 5. Manual branch (Banish/Fear 10-12): zero effects, printed text ────────

{
  setCombat();
  const target = targetOf("t-ban-manual", "Banish Manual Target");
  chatCreations.length = 0;
  rollQueue = [[5, 6]]; // total 11
  await applySw25SpellTableRiders({ spell: banish, caster, target, context: riderContext(banish) });
  assert.equal(target.effects.length, 0, "manual branch applies no automatic effect");
  const card = lastBranchCard();
  assert.ok(card.includes("flees"), "the card carries the printed flee text");
  assert.ok(card.includes("cowers in fear"), "the card carries the printed cower text");
  assert.ok(card.includes("Rolled 11 → 10–12"));
  ok("case 5: Banish 10-12 manual branch applies nothing and the card carries the printed text");
}

// ── 6. Test-injected table with an unknown change key ───────────────────────

{
  setCombat();
  // Stored tables are validated when read (an unknown key rejects the whole
  // stored table), so the runtime per-piece defense is exercised by injecting
  // the already-resolved branch into the branch application entry point.
  const injected = SPELL("table-injected", "Table Injected", {
    duration: "Instant/Various",
    resistance: "none"
  });
  const injectedBranch = {
    min: 2, max: 12,
    effect: {
      kind: "rider",
      changes: [
        { key: "not.a.real.key", type: "add", value: -3 },
        { key: "combat.accuracy", type: "add", value: 1 }
      ],
      duration: { rounds: 2, seconds: 20 },
      text: "Injected printed text."
    }
  };
  const target = targetOf("t-injected", "Injected Target");
  chatCreations.length = 0;
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.map(String).join(" "));
  try {
    await applySw25TableBranch({
      spell: injected, caster, target, context: riderContext(injected), total: 5, branch: injectedBranch
    });
  } finally {
    console.warn = originalWarn;
  }
  assert.ok(warnings.some(line => line.includes("not.a.real.key")), "the unknown change key is warned about");
  assert.equal(target.effects.length, 1, "the remaining valid pieces still apply");
  assert.deepEqual(target.effects[0].system.changes, [{ key: "combat.accuracy", type: "add", value: 1 }],
    "the invalid piece is dropped and only the valid change remains");
  assert.equal(target.effects[0].system.initialDuration, 2);
  ok("case 6: an invalid change piece is warned and dropped while the valid pieces still apply");
}

// ── 7. Wiring: createCastEffects calls the rider path once (eligible only) ──

{
  setCombat();
  const eligible = targetOf("t-wire-ok", "Eligible Target");
  const resisted = targetOf("t-wire-res", "Resisted Target");
  const excluded = targetOf("t-wire-exc", "Excluded Target");
  chatCreations.length = 0;
  rollQueue = [[3, 4]]; // total 7 -> 5-9 branch
  await createCastEffects({
    spell: insanity,
    caster,
    targetResults: [
      { target: eligible, resisted: false },
      { target: resisted, resisted: true },
      { target: excluded, resisted: false, excluded: true }
    ],
    successValue: 13,
    successValueSource: "check"
  });
  assert.equal(rollQueue.length, 0, "exactly one 2d roll for the single eligible target");
  assert.equal(eligible.effects.length, 1, "the eligible target receives only the branch effect");
  const effect = eligible.effects[0];
  assert.deepEqual(effect.system.changes, [{ key: "ability.intelligence", type: "add", value: -12 }],
    "the branch payload was applied (not the standard marker path)");
  assert.equal(effect.system.durationScale, "rounds", "the branch duration was applied");
  assert.equal(effect.system.initialDuration, 18);
  assert.ok(effect.flags["sw25-taka"]?.sw25TableBranch, "the branch flags mark the rider path");
  assert.equal(resisted.effects.length, 0, "a resisted target receives nothing");
  assert.equal(excluded.effects.length, 0, "an excluded target receives nothing");
  assert.equal(branchCards().length, 1, "one branch card for the eligible target");
  ok("case 7: createCastEffects routes rider spells through the per-target rider path only (eligible target)");
}

// ── 8. postCastCard renders the 2d-table note for rider spells only ─────────

{
  chatCreations.length = 0;
  const castingClass = CLASS("cls-sorcerer", "Sorcerer", 5);
  await postCastCard({
    actor: caster, spell: insanity, castingClass,
    cost: 9, modality: "major", check: { successValue: 12 },
    targetResults: [{ target: targetOf("t-card-rider", "Card Target"), resisted: false }]
  });
  const riderCard = chatCreations.at(-1)?.content ?? "";
  assert.ok(riderCard.includes("Roll 2d for each affected target and consult the table."),
    "the rider spell cast card announces the 2d table");

  chatCreations.length = 0;
  await postCastCard({
    actor: caster, spell: plainMinorSpell, castingClass,
    cost: 2, modality: "minor", check: null, targetResults: []
  });
  const plainCard = chatCreations.at(-1)?.content ?? "";
  assert.ok(!plainCard.includes("Roll 2d for each affected target and consult the table."),
    "a non-rider spell cast card carries no table note");
  ok("case 8: postCastCard renders the 2d-table note for rider spells and not for others");
}

console.log(`spell-table-riders.test.mjs: ${passed} groups passed.`);
process.exit(0);
