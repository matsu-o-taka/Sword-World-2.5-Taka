// Sword World 2.5 - pre-cost options cast-flow wiring tests (Phase 11a, M25).
//
// Exercises the COMPLETE cast operation with the pre-cost option seam:
//   - the early MP block only fires when the cast offers NO cost options
//     (a mako stone or a promoted M25 binding opens the dialog instead),
//   - declareCastOptions runs after the summon-fairy declaration and before
//     the escape advisory; cancelling it aborts the cast with zero side
//     effects,
//   - sw25ValidateCastCost blocks with a specific reason before ANY payment,
//   - sw25SettleCastCost pays the stone first and the caster second, and the
//     cast card reports the split (mako + caster MP),
//   - the Nature's Reprisal variant drives the resistance type,
//   - the Fist of God mode drives the paid cost,
//   - the Transfer Mana extra drives the paid cost,
//   - the Summon Fairy family (exact name AND II-VII) runs the mako step;
//     only the exact name routes the fairy declaration.
//
// Harness: the same mock environment as scripts/spell-cast.test.mjs.

import assert from "node:assert/strict";

// ── Global Foundry environment mock (before any module import) ─────────────

let rollQueue = [];
const chatCreations = [];
const rollMessages = [];
const registeredHooks = new Map();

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

MockRoll.messages = rollMessages;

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
    const removed = [];
    for (const id of ids) {
      const index = this.effects.findIndex(effect => effect.id === id);
      if (index >= 0) removed.push(...this.effects.splice(index, 1));
    }
    return removed;
  }
  async update(data) {
    if (Object.prototype.hasOwnProperty.call(data ?? {}, "system.mp.value")) {
      this.system.mp.value = data["system.mp.value"];
    }
    return this;
  }
  getActiveTokens() { return []; }
}

function setMockPath(path, value) {
  let node = globalThis;
  for (const part of path.slice(0, -1)) node = node[part] ?? (node[part] = {});
  node[path.at(-1)] = value;
}

const actorsCollection = [];
const spellCollection = new Map();
let gameTargets = [];
let combatState = null;
const socketEmissions = [];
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
globalThis.Hooks = {
  on(name, fn) {
    const list = registeredHooks.get(name) ?? [];
    list.push(fn);
    registeredHooks.set(name, list);
  }
};
globalThis.ui = {
  notifications: {
    warn(message) { uiMessages.push({ kind: "warn", message }); },
    info() {},
    error() {}
  }
};
globalThis.foundry = {
  applications: { api: { DialogV2: class MockDialogV2 { static async wait() { return "confirm"; } } } },
  data: { ActiveEffectTypeDataModel: class ActiveEffectTypeDataModelStub {} },
  utils: {
    escapeHTML: value => String(value ?? ""),
    randomID() { return `r${Math.random().toString(36).slice(2, 12)}`; }
  }
};
globalThis.game = {
  get user() {
    return { get isGM() { return true; }, id: "gm-user", get targets() { return gameTargets; } };
  },
  actors: actorsCollection,
  items: { get: uuid => spellCollection.get(uuid) ?? null },
  get targets() { return gameTargets; },
  users: { get activeGM() { return { id: "gm-user" }; } },
  socket: {
    async emit(_channel, payload) { socketEmissions.push(payload); },
    on() {}
  },
  get combat() { return combatState; },
  combats: { get: () => null }
};
globalThis.canvas = { tokens: { placeables: [] } };

// ── Fixtures ───────────────────────────────────────────────────────────────

const CLASS = (id, name, level) => ({ type: "class", id, name, system: { level, category: "B", classType: "Wizard" } });

const SPELL = (id, name, system) => {
  const spell = { type: "spell", id, name, system: { className: "Sorcerer", specialDamageBands: [], ...system } };
  spell.uuid = `Actor.caster.Item.${id}`;
  spellCollection.set(spell.uuid, spell);
  return spell;
};

// Caster: Sorcerer 5, Mind 12 (bonus 2) → Magic Power 7; scripted 2d6 [1,1]
// → SV 9 (below a monster's passive Willpower 10, above nothing else).
const makeCaster = (id, mp) => {
  const actor = new MockActor(id, `Caster ${id}`, {
    type: "character",
    abilityBases: { mind: 12 },
    abilityAdjustments: {},
    mp: { value: mp, max: 20 },
    hp: { value: 20, max: 20 },
    combat: {},
    items: [CLASS("cls-sorcerer", "Sorcerer", 5)]
  });
  actorsCollection.push(actor);
  return actor;
};

const makeStone = (id, name, stored, owner) => {
  const stone = {
    type: "makoStone",
    id,
    name,
    system: { mp: { value: stored, max: stored } },
    updates: [],
    deleted: false,
    async update(data) {
      this.updates.push(data);
      this.system.mp.value = data["system.mp.value"];
    },
    async delete() { this.deleted = true; }
  };
  if (owner) owner.items.push(stone);
  return stone;
};

// Plain Major-Action self spell, no power table, no persistence.
const plainSpell = SPELL("plain-spell", "Phase Veil", {
  mpCost: 5,
  metadata: "Target: Self\nDuration: Instant\nResistance: Can't",
  target: "caster",
  duration: "Instant",
  resistance: "cant"
});

// Fist of God (CR II p. 141): mode table drives the cost (8/10/12).
const fistOfGod = SPELL("fist-of-god", "Fist of God", {
  mpCost: 8,
  metadata: "Target: 1 enemy\nDuration: Instant\nResistance: Half",
  target: "character",
  duration: "Instant",
  resistance: "half"
});

// Nature's Reprisal (ML p. 26): 14 MP → Neg (default), 21 MP → Temporary.
const naturesReprisal = SPELL("natures-reprisal", "Nature's Reprisal", {
  mpCost: 14,
  metadata: "Target: 1 character\nDuration: Instant\nResistance: Neg",
  target: "character",
  duration: "Instant",
  resistance: "neg"
});

// Transfer Mana (CR I p. 235): cost 1 + declared amount (0-20).
const transferMana = SPELL("transfer-mana", "Transfer Mana", {
  mpCost: 1,
  metadata: "Target: 1 character\nDuration: Instant\nResistance: Neg",
  target: "character",
  duration: "Instant",
  resistance: "neg"
});

// Summon Fairy family.
const summonFairy = SPELL("summon-fairy", "Summon Fairy", {
  mpCost: 6,
  target: "caster",
  duration: "Instant",
  resistance: "cant"
});
const summonFairyII = SPELL("summon-fairy-ii", "Summon Fairy II", {
  mpCost: 6,
  target: "caster",
  duration: "Instant",
  resistance: "cant"
});

const monsterOf = (id, name, willpower) => {
  const monster = new MockActor(id, name, {
    type: "monster",
    willpower,
    combatStyles: [{ id: "s1", style: "Weapon", hp: { value: 20 } }],
    mp: { value: 0 },
    hp: { value: 20 }
  });
  actorsCollection.push(monster);
  return monster;
};

const lastCard = () => chatCreations.at(-1)?.content ?? "";
const cardCount = () => chatCreations.length;

const fairyPack = {
  collection: "arbitrary.fairies",
  documentName: "Actor",
  metadata: { id: "arbitrary.fairies", packageName: "arbitrary", label: "Fairies" },
  visible: true,
  testUserPermission: () => true,
  async getIndex() {
    return [{ _id: "fairy-1", name: "Tiny Fairy", type: "monster", system: { level: 3, monsterType: "fairy" } }];
  },
  getUuid: id => `Compendium.arbitrary.fairies.${id}`
};

// ── Module imports (after the environment mock) ────────────────────────────

const service = await import("../module/effects/effect-service.mjs");
const spellCastModule = await import("../module/rules/spell-cast.mjs");

const { registerSw25StackingResolver, initializeEffectService } = service;
const { castSpellAsMajor, prepareSpellCast } = spellCastModule;

registerSw25StackingResolver(() => ({ outcome: "accumulate" }));
initializeEffectService();

console.log("=== 1. Plain spell, 0 MP, no stones: early block preserved ===");
{
  const cardsBefore = cardCount();
  const caster = makeCaster("c1", 0);
  const result = await castSpellAsMajor({ actor: caster, spell: plainSpell });
  assert.equal(result.cast, false, "the cast is blocked");
  assert.equal(result.cancelled, undefined, "the block is not a cancellation");
  assert.equal(caster.system.mp.value, 0, "no MP were written");
  assert.equal(cardCount(), cardsBefore, "no card was posted");
  assert.ok(
    uiMessages.some(message => /does not have enough MP/.test(message.message)),
    "the early block names the MP shortfall"
  );
}

console.log("=== 2. Plain spell, 0 MP, one stone: dialog opens, stone pays ===");
{
  const caster = makeCaster("c2", 0);
  const stone = makeStone("st2", "Stone Two", 5, caster);
  let asked = false;
  rollQueue.push([2, 3]);
  const result = await castSpellAsMajor({
    actor: caster,
    spell: plainSpell,
    dialogs: {
      declareCastOptions: async () => {
        asked = true;
        return { castOptions: { mako: { stoneId: "st2", amount: 5 } } };
      }
    }
  });
  assert.equal(asked, true, "the pre-cost option step ran");
  assert.equal(result.cast, true, "the cast completes");
  assert.equal(result.mpSpent, 5, "the total spend equals the spell cost");
  assert.equal(caster.system.mp.value, 0, "the caster pays 0 MP");
  assert.equal(stone.deleted, true, "the drained stone shatters");
  assert.equal(stone.system.mp.value, 0, "the stone reached 0");
  assert.match(lastCard(), /draws 5 MP from Stone Two/, "the card reports the split");
}

console.log("=== 3. Cancel at declareCastOptions: zero side effects ===");
{
  const cardsBefore = cardCount();
  const caster = makeCaster("c3", 0);
  const stone = makeStone("st3", "Stone Three", 5, caster);
  const result = await castSpellAsMajor({
    actor: caster,
    spell: plainSpell,
    dialogs: { declareCastOptions: async () => null }
  });
  assert.deepEqual(
    { cast: result.cast, cancelled: result.cancelled, mpSpent: result.mpSpent },
    { cast: false, cancelled: true, mpSpent: 0 },
    "the cancellation contract holds"
  );
  assert.equal(stone.system.mp.value, 5, "the stone is untouched");
  assert.equal(stone.updates.length, 0, "the stone was never written");
  assert.equal(caster.system.mp.value, 0, "no MP were written");
  assert.equal(cardCount(), cardsBefore, "no card was posted");
  assert.equal(rollQueue.length, 0, "no roll consumed the queue");
  assert.equal(caster.flags["sw25-taka:actedThisTurn"] ?? null, null, "no acted flag");
}

console.log("=== 4. Validate failure after the dialog: specific warn, no payment ===");
{
  const cardsBefore = cardCount();
  const caster = makeCaster("c4", 0);
  const stone = makeStone("st4", "Stone Four", 2, caster);
  const result = await castSpellAsMajor({
    actor: caster,
    spell: plainSpell,
    dialogs: {
      declareCastOptions: async () => ({ castOptions: { mako: { stoneId: "st4", amount: 5 } } })
    }
  });
  assert.equal(result.cast, false, "the cast is blocked");
  assert.equal(result.mpSpent, 0, "nothing was spent");
  assert.equal(caster.system.mp.value, 0, "the caster MP are untouched");
  assert.equal(stone.updates.length, 0, "the stone was never written");
  assert.equal(stone.deleted, false, "the stone still exists");
  assert.equal(cardCount(), cardsBefore, "no card was posted");
  assert.ok(
    uiMessages.some(message => /needs 5, has 0; mako stone covers 2/.test(message.message)),
    "the block names the exact shortfall"
  );
}

console.log("=== 5. Fist of God, mode ancient: 12 MP paid ===");
{
  const caster = makeCaster("c5", 20);
  rollQueue.push([2, 3]);
  const result = await castSpellAsMajor({
    actor: caster,
    spell: fistOfGod,
    dialogs: {
      declareCastOptions: async () => ({ castOptions: { mode: "ancient" } })
    }
  });
  assert.equal(result.cast, true, "the cast completes");
  assert.equal(result.mpSpent, 12, "the ancient mode costs 12 MP");
  assert.equal(caster.system.mp.value, 8, "the caster paid from their own MP");
}

console.log("=== 6. Nature's Reprisal variant drives the resistance type ===");
{
  const caster = makeCaster("c6", 40);
  const monster = monsterOf("m6", "Reprisal Target", "1 (10)");
  gameTargets = [{ actor: monster, name: monster.name }];
  // Temporary variant: a successful resistance still applies for 1 round.
  // [1,2] → natural 3 + Magic Power 7 = SV 10 vs the monster's passive
  // Willpower 10: a strict tie loses, so the target resists (no automatic
  // failure — [1,1] would fizzle before the resistance phase).
  rollQueue.push([1, 2]);
  const temporaryResult = await castSpellAsMajor({
    actor: caster,
    spell: naturesReprisal,
    dialogs: {
      declareCastOptions: async () => ({ castOptions: { variant: "temporary" } })
    }
  });
  assert.equal(temporaryResult.cast, true, "the temporary cast completes");
  assert.equal(temporaryResult.mpSpent, 21, "the temporary variant costs 21 MP");
  assert.match(lastCard(), /resisted \(Temporary\)/, "the target resolved against Temporary");
  assert.equal(caster.system.mp.value, 19, "21 of 40 MP were paid");
  // Neg variant (the printed default): the same roll resolves as plain Neg.
  rollQueue.push([1, 2]);
  const negResult = await castSpellAsMajor({
    actor: caster,
    spell: naturesReprisal,
    dialogs: {
      declareCastOptions: async () => ({ castOptions: { variant: "neg" } })
    }
  });
  assert.equal(negResult.cast, true, "the neg cast completes");
  assert.equal(negResult.mpSpent, 14, "the neg variant costs 14 MP");
  const negCard = lastCard();
  assert.match(negCard, /resisted/, "the target resolved against Neg");
  assert.ok(!negCard.includes("(Temporary)"), "the neg variant never claims Temporary");
  gameTargets = [];
}

console.log("=== 7. Transfer Mana extra 5: 6 MP paid ===");
{
  const caster = makeCaster("c7", 20);
  rollQueue.push([2, 3]);
  const result = await castSpellAsMajor({
    actor: caster,
    spell: transferMana,
    dialogs: {
      declareCastOptions: async () => ({ castOptions: { extra: 5 } })
    }
  });
  assert.equal(result.cast, true, "the cast completes");
  assert.equal(result.mpSpent, 6, "the extra drives the cost (1 + 5)");
  assert.equal(caster.system.mp.value, 14, "the caster paid 6 MP");
}

console.log("=== 8. Summon Fairy family: mako step for both; fairy declaration only for the exact name ===");
{
  // Summon Fairy II: the mako option step runs; NO fairy declaration.
  const askedSpells = [];
  const casterII = makeCaster("c8ii", 20);
  const stoneII = makeStone("st8ii", "Stone Eight", 6, casterII);
  let selectFairyCalled = false;
  rollQueue.push([2, 3]);
  const resultII = await castSpellAsMajor({
    actor: casterII,
    spell: summonFairyII,
    dialogs: {
      selectFairy: async () => { selectFairyCalled = true; return null; },
      entityEnv: { packs: [fairyPack] },
      declareCastOptions: async ({ spell: askedSpell }) => {
        askedSpells.push(askedSpell.name);
        return { castOptions: { stoneId: "st8ii" } };
      }
    }
  });
  assert.equal(resultII.cast, true, "Summon Fairy II completes through the mako path");
  assert.equal(resultII.mpSpent, 6, "the family cost equals the spell's mpCost");
  assert.equal(askedSpells.includes("Summon Fairy II"), true, "the mako option step ran for Summon Fairy II");
  assert.equal(selectFairyCalled, false, "Summon Fairy II never declares a fairy");
  assert.equal(stoneII.deleted, true, "the family always consumes the stone");
  assert.equal(casterII.system.mp.value, 15, "the caster paid 5 (sacrifice 5, contribution 1)");

  // Exact Summon Fairy: the fairy declaration routes AND the mako step runs.
  askedSpells.length = 0;
  const casterExact = makeCaster("c8exact", 20);
  makeStone("st8exact", "Stone Exact", 6, casterExact);
  const applySummonCalls = [];
  rollQueue.push([2, 3]);
  const resultExact = await castSpellAsMajor({
    actor: casterExact,
    spell: summonFairy,
    dialogs: {
      selectFairy: async ({ candidates }) => candidates[0].uuid,
      entityEnv: {
        packs: [fairyPack],
        applySummon: async request => { applySummonCalls.push(request); return { ok: true }; }
      },
      declareCastOptions: async ({ spell: askedSpell }) => {
        askedSpells.push(askedSpell.name);
        return { castOptions: { stoneId: "st8exact" } };
      }
    }
  });
  assert.equal(resultExact.cast, true, "Summon Fairy completes with the fairy + mako chain");
  assert.equal(resultExact.mpSpent, 6, "the exact family cost equals the spell's mpCost");
  assert.equal(askedSpells.includes("Summon Fairy"), true, "the mako option step ran for Summon Fairy");
  assert.equal(applySummonCalls.length, 1, "the fairy declaration dispatched exactly once");
}

console.log("spell-cast-costs.test.mjs: OK - cast flow wiring assertions passed");
