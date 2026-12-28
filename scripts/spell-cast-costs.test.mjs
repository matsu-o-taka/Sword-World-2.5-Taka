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

// Embedded Item registry: `foundry.utils.fromUuidSync`/`fromUuid` resolve
// created grant Items through it (the Task 7 lifecycle reads them on removal).
const linkedDocuments = new Map();

// Fake feat-pack document registry: `sw25ResolveLocalDocument` falls back to
// `foundry.utils.fromUuid` when the apply runs without an env (local GM), so
// the pack's documents must resolve through the same seam (the pack INDEX
// search only finds candidates; the document fetch is a separate step).
const featDocDocuments = new Map();

function applyFlattened(target, changes) {
  for (const [path, value] of Object.entries(changes)) {
    const parts = path.split(".");
    let cursor = target;
    for (let i = 0; i < parts.length - 1; i++) {
      cursor[parts[i]] ??= {};
      cursor = cursor[parts[i]];
    }
    cursor[parts[parts.length - 1]] = value;
  }
}

class MockEffect {
  constructor(data) {
    Object.assign(this, data);
    this.id = data.id ?? `ef-${nextMockId++}`;
    this.system = data.system ?? {};
    this.flags = structuredClone(data.flags ?? {});
    this.owner = data.owner ?? null;
    this.uuid = `${this.owner?.uuid ?? "Actor.mock"}.ActiveEffect.${this.id}`;
    this.updates = [];
    this.deleted = false;
  }
  async update(changes) {
    this.updates.push(structuredClone(changes));
    applyFlattened(this, changes);
    return this;
  }
  async delete() {
    this.deleted = true;
    if (this.owner) this.owner.effects = this.owner.effects.filter(effect => effect !== this);
    return this;
  }
}

class MockItem {
  constructor(data, owner) {
    this.id = data._id ?? `it-${nextMockId++}`;
    this.owner = owner ?? null;
    this.uuid = `${this.owner?.uuid ?? "Actor.mock"}.Item.${this.id}`;
    this.name = data.name ?? "";
    this.type = data.type ?? null;
    this.img = data.img ?? null;
    this.system = structuredClone(data.system ?? {});
    this.flags = structuredClone(data.flags ?? {});
    this.deleted = false;
  }
  async delete() {
    this.deleted = true;
    linkedDocuments.delete(this.uuid);
    if (this.owner) this.owner.items = this.owner.items.filter(item => item !== this);
    return this;
  }
  toObject() {
    return structuredClone({ _id: this.id, name: this.name, type: this.type, img: this.img, system: this.system, flags: this.flags });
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
      if (type === "Item") {
        const item = new MockItem({ ...data }, this);
        this.items.push(item);
        linkedDocuments.set(item.uuid, item);
        created.push(item);
        continue;
      }
      const effect = new MockEffect({ ...data, id: `ef-${nextMockId++}`, owner: this });
      this.effects.push(effect);
      created.push(effect);
    }
    return created;
  }
  async deleteEmbeddedDocuments(type, ids) {
    if (type === "Item") {
      const removed = this.items.filter(item => ids.includes(item.id));
      for (const item of removed) {
        item.deleted = true;
        linkedDocuments.delete(item.uuid);
      }
      this.items = this.items.filter(item => !ids.includes(item.id));
      return removed;
    }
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
    if (Array.isArray(data?.["system.combatStyles"])) {
      this.system.combatStyles = structuredClone(data["system.combatStyles"]);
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
let gameIsGM = true;
const socketEmissions = [];
const socketHandlers = new Map();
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
// DialogV2.wait per the official v14 docs: it resolves to the button
// callback's return value, to the button's action id when the button has no
// callback, or to null when the dialog is dismissed. The mock records every
// configuration and plays a scripted queue (a function receives the
// configuration and returns the resolved value).
class MockDialogV2 {
  static waits = [];
  static scripted = [];
  static reset() {
    this.waits.length = 0;
    this.scripted.length = 0;
  }
  static async wait(config) {
    this.waits.push(config);
    const next = this.scripted.shift();
    if (next === undefined) return "confirm";
    return typeof next === "function" ? next(config) : next;
  }
}

globalThis.foundry = {
  applications: {
    api: {
      DialogV2: MockDialogV2
    }
  },
  data: { ActiveEffectTypeDataModel: class ActiveEffectTypeDataModelStub {} },
  utils: {
    escapeHTML: value => String(value ?? ""),
    randomID() { return `r${Math.random().toString(36).slice(2, 12)}`; },
    deepClone: value => structuredClone(value),
    fromUuidSync: uuid => linkedDocuments.get(uuid) ?? featDocDocuments.get(uuid) ?? null,
    fromUuid: async uuid => linkedDocuments.get(uuid) ?? featDocDocuments.get(uuid) ?? null
  }
};
globalThis.game = {
  get user() {
    return { get isGM() { return gameIsGM; }, id: gameIsGM ? "gm-user" : "player-user", get targets() { return gameTargets; } };
  },
  actors: actorsCollection,
  items: { get: uuid => spellCollection.get(uuid) ?? null },
  // Fake compendium packs (Phase 11a M26: the feat pack under test). Replaced
  // per scenario; empty means "no accessible source".
  packs: [],
  get targets() { return gameTargets; },
  users: { get activeGM() { return { id: "gm-user" }; } },
  socket: {
    async emit(_channel, payload) { socketEmissions.push(payload); },
    on(channel, handler) {
      const list = socketHandlers.get(channel) ?? [];
      list.push(handler);
      socketHandlers.set(channel, list);
    }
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

// Fist of God (CR II p. 141): mode table drives the cost (8/10/12) and the
// damage roll rides the mode's own Power Table row (hasPowerTable: true —
// the card offers the damage button).
const fistOfGod = SPELL("fist-of-god", "Fist of God", {
  mpCost: 8,
  hasPowerTable: false,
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

const avoidFairy = SPELL("avoid-fairy", "Avoid Fairy", {
  mpCost: 0,
  metadata: "Target: 1 character\nDuration: 1 minute (6 rounds)\nResistance: Can't",
  target: "character",
  duration: "1 minute (6 rounds)",
  resistance: "cant"
});
const multipleActor = SPELL("multiple-actor", "Multiple Actor/Crash Bear", {
  mpCost: 0,
  metadata: "Target: 1 character\nDuration: 1 minute (6 rounds)\nResistance: Can't",
  target: "character",
  duration: "1 minute (6 rounds)",
  resistance: "cant"
});
const fastPain = SPELL("fast-pain", "⏩Fast Pain", {
  mpCost: 2,
  metadata: "Target: 1 character\nDuration: Instant\nResistance: Can't",
  target: "character",
  duration: "Instant",
  resistance: "cant"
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
    combatStyles: [{ id: "s1", style: "Weapon", hp: { value: 20 }, mp: { value: 0 } }],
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

// ── Phase 11a (M26) fixtures ───────────────────────────────────────────────

// Fake feat pack (same shape as scripts/effects-linked-items.test.mjs): the
// slug in `system.sourceUrl` is what the grant resolver matches first.
function makeFeatPack(entries, { label = "Fake Feats" } = {}) {
  const docs = new Map();
  const pack = {
    collection: "arbitrary.feats",
    documentName: "Item",
    metadata: { id: "arbitrary.feats", packageName: "arbitrary", label },
    visible: true,
    testUserPermission: () => true,
    async getIndex() { return entries; },
    async getDocuments() { return entries; },
    getUuid(id) { return `Compendium.arbitrary.feats.Item.${id}`; }
  };
  for (const entry of entries) {
    docs.set(pack.getUuid(entry._id), {
      documentName: "Item",
      type: entry.type,
      name: entry.name,
      system: structuredClone(entry.system ?? {}),
      toObject() {
        return structuredClone({ _id: entry._id, name: entry.name, type: entry.type, system: entry.system ?? {} });
      }
    });
    featDocDocuments.set(pack.getUuid(entry._id), docs.get(pack.getUuid(entry._id)));
  }
  return { pack, docs };
}

const featPack = makeFeatPack([
  { _id: "f-dodge", name: "Dodge", type: "feat", system: { sourceUrl: "https://example.test/feat:dodge" } },
  { _id: "f-wpa", name: "Weapon Proficiency A/**", type: "feat", system: { sourceUrl: "https://example.test/feat:weapon-proficiency-a" } },
  { _id: "f-aimed", name: "Aimed Attack I", type: "feat", system: { sourceUrl: "https://example.test/feat:aimed-attack-i" } },
  { _id: "f-power", name: "Power Strike I", type: "feat", system: { sourceUrl: "https://example.test/feat:power-strike-i" } },
  { _id: "f-lethal", name: "Lethal Strike I", type: "feat", system: { sourceUrl: "https://example.test/feat:lethal-strike-i" } },
  { _id: "f-targeting", name: "Targeting", type: "feat", system: { sourceUrl: "https://example.test/feat:targeting" } },
  { _id: "f-mpsave", name: "MP Save/**", type: "feat", system: { sourceUrl: "https://example.test/feat:mp-save" } }
]);

// The five M26 spells (bindings: CR I p. 223 / CR II p. 131 / ML p. 21 /
// CR II p. 144 / MA p. 96). The ⏩ markers are part of the authored names the
// binding keys are built from.
const weaponMastery = SPELL("weapon-mastery", "Weapon Mastery", {
  mpCost: 5,
  metadata: "Target: 1 character\nDuration: 3 minutes (18 rounds)\nResistance: Optional",
  target: "character",
  duration: "3 minutes (18 rounds)",
  resistance: "optional"
});
const magicianSpell = SPELL("magician-spell", "Magician", {
  mpCost: 6,
  metadata: "Target: 1 character\nDuration: 3 minutes (18 rounds)\nResistance: Optional",
  target: "character",
  duration: "3 minutes (18 rounds)",
  resistance: "optional"
});
const sharpAttacker = SPELL("sharp-attacker", "⏩Sharp Attacker", {
  mpCost: 2,
  metadata: "Target: 1 character\nDuration: 10 seconds (1 round)\nResistance: Can't",
  target: "character",
  duration: "10 seconds (1 round)",
  resistance: "cant"
});
const graceOfLumiere = SPELL("grace-of-lumiere", "Grace of Lumiere", {
  mpCost: 10,
  metadata: "Target: 1 Entire Character\nDuration: 1 Hour\nResistance: Neg",
  target: "entire-character",
  duration: "1 Hour",
  resistance: "neg"
});
const lockOn = SPELL("lock-on", "⏩Lock On", {
  mpCost: 3,
  metadata: "Target: 1 Entire Character\nDuration: 3 minutes (18 rounds)\nResistance: Can't",
  target: "entire-character",
  duration: "3 minutes (18 rounds)",
  resistance: "cant"
});

// Form double for the default option dialog: DialogV2.wait resolves to the
// confirm button callback's return value (the form element, v14 contract);
// the dialog reads the checked radio through form.querySelector(name).value.
function grantForm(optionIndex, { prerequisite = true } = {}) {
  return {
    querySelector(selector) {
      // The dialog queries with attribute-selector syntax; accept both.
      const name = String(selector ?? "").match(/\[name="([^"]+)"\]/)?.[1] ?? selector;
      if (name === "sw25-cost-grant") return optionIndex >= 0 ? { value: String(optionIndex) } : null;
      if (name === "sw25-prerequisite-ok") return { checked: prerequisite };
      return null;
    }
  };
}

// Index of the grant radio whose visible label matches (the options are
// rendered as `<input ... value="N"> Label`).
function grantOptionIndex(content, label) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = String(content ?? "").match(new RegExp(`name="sw25-cost-grant" value="(\\d+)"[^>]*>\\s*${escaped}`));
  return match ? Number(match[1]) : -1;
}

// ── Module imports (after the environment mock) ────────────────────────────

const service = await import("../module/effects/effect-service.mjs");
const spellCastModule = await import("../module/rules/spell-cast.mjs");
const costOptionsModule = await import("../module/rules/spell-cost-options.mjs");
const temporaryGrantsModule = await import("../module/rules/temporary-grants.mjs");

const { registerSw25StackingResolver, initializeEffectService, removeSw25Effect } = service;
const { castSpellAsMajor, prepareSpellCast } = spellCastModule;
const { sw25BuildCastOptionDialog, sw25SpellHasCostOptions, initializeSpellCostFlows } = costOptionsModule;
const { sw25GraceOptionsForTarget } = temporaryGrantsModule;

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
  // Phase 11a (M25): the damage button transports the declared mode's Power
  // Table row, critical value and id (CR II p. 141 — the roll consults CR
  // III's row 40 instead of the spell's own table; the Item is never written).
  const modeCard = lastCard();
  assert.ok(modeCard.includes('data-power-override="40"'), `the button transports the mode's Power row\n${modeCard}`);
  assert.ok(modeCard.includes('data-critical-override="11"'), "the button transports the mode's critical value");
  assert.ok(modeCard.includes('data-mode="ancient"'), "the button names the declared mode");

  // Control: a plain power-table spell (no mode binding) renders the button
  // WITHOUT any override attributes.
  const plainTableSpell = SPELL("plain-table", "Energy Bolt", {
    mpCost: 3,
    hasPowerTable: true,
    metadata: "Target: 1 enemy\nDuration: Instant\nResistance: Half",
    target: "character",
    duration: "Instant",
    resistance: "half"
  });
  rollQueue.push([2, 3]);
  await castSpellAsMajor({ actor: caster, spell: plainTableSpell });
  const plainCard = lastCard();
  assert.ok(plainCard.includes("roll-spell-damage"), "the plain spell still offers its damage button");
  assert.ok(!plainCard.includes("data-power-override"), "no Power override without a declared mode");
  assert.ok(!plainCard.includes("data-mode="), "no mode attribute without a declared mode");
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

console.log("=== 9. Weapon Mastery: grant choice dialog + compendium-backed grant ===");
{
  MockDialogV2.reset();
  game.packs = [featPack.pack];
  const caster = makeCaster("c9", 20);
  const target = monsterOf("m9", "Mastery Target", "1 (10)");
  // A permanent Dodge feat (slug match): the dialog must exclude it.
  target.items.push({ type: "feat", id: "f-dodge-perm", name: "Dodge", system: { sourceUrl: "https://example.test/feat:dodge" } });
  gameTargets = [{ actor: target, name: target.name }];
  const askOptional = async () => false;

  // (a) The default dialog offers only the resolvable, unpossessed options.
  MockDialogV2.scripted.push(config => grantForm(grantOptionIndex(config.content, "Weapon Proficiency A/Swords")));
  const dialogResult = await sw25BuildCastOptionDialog({ actor: caster, spell: weaponMastery, castingClass: null, targets: [target], dialogs: {} });
  const masteryDialog = MockDialogV2.waits.at(-1);
  assert.ok(masteryDialog, "the default dialog opened for the M26 grant spell");
  assert.match(masteryDialog.content, /Weapon Proficiency A\/Swords/, "the wildcard expands per choice");
  assert.match(masteryDialog.content, /Aimed Attack I/);
  assert.doesNotMatch(masteryDialog.content, />Dodge</, "the possessed Dodge is excluded");
  assert.doesNotMatch(masteryDialog.content, /Dual Wielding/, "the unresolvable Dual Wielding is excluded");
  assert.deepEqual(dialogResult.castOptions.grant, { grantId: "weapon-proficiency-a", choice: "Swords" },
    "the wildcard selection yields { grantId, choice }");

  // (b) The full cast creates the renamed Item and links it on the effect.
  rollQueue.push([2, 3]);
  MockDialogV2.scripted.push(config => grantForm(grantOptionIndex(config.content, "Weapon Proficiency A/Swords")));
  const result = await castSpellAsMajor({ actor: caster, spell: weaponMastery, dialogs: { askOptional } });
  assert.equal(result.cast, true, "the cast completes");
  assert.equal(result.mpSpent, 5, "the printed cost is paid");
  const item = target.items.find(entry => entry.type === "feat" && entry.name === "Weapon Proficiency A/Swords");
  assert.ok(item, "the granted Item carries the renamed instance name");
  assert.equal(item.flags["sw25-taka"].temporaryGrant.grantId, "weapon-proficiency-a");
  assert.equal(item.flags["sw25-taka"].temporaryGrant.choice, "Swords");
  assert.equal(item.flags["sw25-taka"].temporaryGrant.spellName, "Weapon Mastery");
  const effect = target.effects.find(entry => entry.system?.family === "Weapon Mastery");
  assert.ok(effect, "the Weapon Mastery effect was created on the target");
  assert.deepEqual(effect.system.linked.items, [item.uuid], "the effect's linked.items carries the grant");
  assert.equal(effect.flags["sw25-taka"]?.grantedAbility, undefined, "a grant-list spell carries no ability flag");
  assert.match(lastCard(), /is granted Weapon Proficiency A\/Swords for the effect's duration/);
  gameTargets = [];
  game.packs = [];
}

console.log("=== 10. Magician: the prerequisite confirmation gates the grant ===");
{
  MockDialogV2.reset();
  game.packs = [featPack.pack];
  const caster = makeCaster("c10", 20);
  const target = monsterOf("m10", "Magician Target", "1 (10)");
  gameTargets = [{ actor: target, name: target.name }];
  const askOptional = async () => false;

  // (a) The default dialog carries the printed prerequisite confirmation.
  MockDialogV2.scripted.push(config => grantForm(grantOptionIndex(config.content, "Targeting")));
  const dialogResult = await sw25BuildCastOptionDialog({ actor: caster, spell: magicianSpell, castingClass: null, targets: [target], dialogs: {} });
  const magicianDialog = MockDialogV2.waits.at(-1);
  assert.ok(magicianDialog, "the default dialog opened for Magician");
  assert.match(magicianDialog.content, /satisfy the prerequisites for learning the feat/, "the printed prerequisite appears verbatim");
  assert.match(magicianDialog.content, /name="sw25-prerequisite-ok"/, "the confirmation is a checkbox step");
  assert.deepEqual(dialogResult.castOptions.grant, { grantId: "targeting" });
  assert.equal(dialogResult.castOptions.grantPrerequisiteConfirmed, true, "the confirmation travels in the cast options");

  // (b) Declining (no confirmation) blocks the cast with 0 MP.
  const cardsBefore = cardCount();
  const declined = await castSpellAsMajor({
    actor: caster,
    spell: magicianSpell,
    dialogs: {
      askOptional,
      declareCastOptions: async () => ({ castOptions: { grant: { grantId: "targeting" } } })
    }
  });
  assert.equal(declined.cast, false, "the unconfirmed cast is blocked");
  assert.equal(declined.mpSpent, 0, "no MP were paid");
  assert.equal(caster.system.mp.value, 20, "the caster MP are untouched");
  assert.equal(cardCount(), cardsBefore, "no card was posted");
  assert.ok(
    uiMessages.some(message => /prerequisite/i.test(message.message)),
    "the block names the unconfirmed prerequisite"
  );

  // (c) The confirmed cast grants the feat.
  rollQueue.push([2, 3]);
  const confirmed = await castSpellAsMajor({
    actor: caster,
    spell: magicianSpell,
    dialogs: {
      askOptional,
      declareCastOptions: async () => ({ castOptions: { grant: { grantId: "targeting" }, grantPrerequisiteConfirmed: true } })
    }
  });
  assert.equal(confirmed.cast, true, "the confirmed cast completes");
  assert.equal(confirmed.mpSpent, 6, "the printed cost is paid");
  const item = target.items.find(entry => entry.type === "feat" && entry.name === "Targeting");
  assert.ok(item, "the granted Targeting Item exists");
  assert.equal(item.flags["sw25-taka"].temporaryGrant.spellName, "Magician");
  assert.match(lastCard(), /is granted Targeting for the effect's duration/);
  gameTargets = [];
  game.packs = [];
}

console.log("=== 11. Unresolvable grant: pre-cost block naming the feat, nothing created ===");
{
  MockDialogV2.reset();
  game.packs = [];
  const cardsBefore = cardCount();
  const caster = makeCaster("c11", 20);
  const target = monsterOf("m11", "Blocked Target", "1 (10)");
  gameTargets = [{ actor: target, name: target.name }];
  const result = await castSpellAsMajor({ actor: caster, spell: weaponMastery, dialogs: { askOptional: async () => false } });
  assert.equal(result.cast, false, "the cast is blocked before any cost");
  assert.equal(result.mpSpent, 0, "nothing was spent");
  assert.equal(caster.system.mp.value, 20, "the caster MP are untouched");
  assert.equal(cardCount(), cardsBefore, "no card was posted");
  assert.equal(target.effects.length, 0, "no effect was created");
  assert.equal(target.items.filter(item => item.type === "feat").length, 0, "no Item was created");
  assert.equal(rollQueue.length, 0, "no roll consumed the queue");
  assert.ok(
    uiMessages.some(message =>
      /Weapon Mastery cannot be cast: Dodge could not be resolved from any accessible source \(or is already possessed\)\./.test(message.message)),
    "the block names the first feat of the binding"
  );
  gameTargets = [];
}

console.log("=== 12. Grace of Lumiere: grace choice dialog + ability effect, no Items ===");
{
  MockDialogV2.reset();
  game.packs = [featPack.pack];
  const caster = makeCaster("c12", 20);
  const target = monsterOf("m12", "Grace Target", "1 (10)");
  target.items.push({ type: "race", id: "race-dwarf", name: "Dwarf", system: {} });
  gameTargets = [{ actor: target, name: target.name }];

  // (a) The race exclusion leaves three graces.
  const open = sw25GraceOptionsForTarget(target);
  assert.equal(open.length, 3, "the Dwarf starts with three open graces");
  assert.ok(!open.includes("Body Of Flame"), "the Dwarf's Flame Body spelling is excluded");

  // (b) The default dialog offers exactly the open graces.
  MockDialogV2.scripted.push(config => grantForm(grantOptionIndex(config.content, "Wings Of The Wind")));
  const dialogResult = await sw25BuildCastOptionDialog({ actor: caster, spell: graceOfLumiere, castingClass: null, targets: [target], dialogs: {} });
  const graceDialog = MockDialogV2.waits.at(-1);
  assert.ok(graceDialog, "the default dialog opened for Grace of Lumiere");
  assert.match(graceDialog.content, /Wings Of The Wind/);
  assert.doesNotMatch(graceDialog.content, /Body Of Flame/, "the race-owned grace is not offered");
  assert.deepEqual(dialogResult.castOptions.grant, { grantId: "grace-of-lumiere", choice: "Wings Of The Wind" });

  // (c) The cast applies ONE grace effect; no Item anywhere.
  const featItemsBefore = target.items.filter(item => item.type === "feat").length;
  rollQueue.push([2, 3]);
  MockDialogV2.scripted.push(config => grantForm(grantOptionIndex(config.content, "Wings Of The Wind")));
  const result = await castSpellAsMajor({ actor: caster, spell: graceOfLumiere });
  assert.equal(result.cast, true, "the cast completes");
  assert.equal(result.mpSpent, 10, "the printed cost is paid");
  const effect = target.effects.find(entry => entry.system?.family === "Wings Of The Wind");
  assert.ok(effect, "the effect is named after the chosen grace");
  assert.equal(effect.system.durationScale, "hours", "the printed 1 Hour duration rides the effect");
  assert.deepEqual(effect.flags["sw25-taka"].grantedAbility, {
    kind: "grace-of-lumiere",
    choice: "Wings Of The Wind",
    spellName: "Grace of Lumiere",
    citation: "CR II p. 144",
    durationSeconds: 3600,
    levelNote: "equivalent to 1st level regardless of target level"
  }, "the grantedAbility flag carries the grace metadata");
  assert.equal(effect.system.linked ?? null, null, "no linked.items for a grace effect");
  assert.equal(target.items.filter(item => item.type === "feat").length, featItemsBefore, "no feat Item was created");
  assert.match(lastCard(), /Wings Of The Wind grace for 1 hour/);

  // (d) The carried grace joins the exclusions for the next cast.
  const afterCast = sw25GraceOptionsForTarget(target);
  assert.equal(afterCast.length, 2, "the carried grace is excluded next time");
  gameTargets = [];
  game.packs = [];
}

console.log("=== 13. Sharp Attacker: one effect carries the grant AND the Pack Leader ability ===");
{
  MockDialogV2.reset();
  game.packs = [featPack.pack];
  const caster = makeCaster("c13", 20);
  const target = monsterOf("m13", "Sharp Target", "1 (10)");
  gameTargets = [{ actor: target, name: target.name }];
  rollQueue.push([2, 3]);
  const result = await castSpellAsMajor({
    actor: caster,
    spell: sharpAttacker,
    dialogs: { declareCastOptions: async () => ({ castOptions: { grant: { grantId: "aimed-attack-i" } } }) }
  });
  assert.equal(result.cast, true, "the cast completes");
  assert.equal(result.mpSpent, 2, "the printed cost is paid");
  const effect = target.effects.find(entry => entry.system?.family === "Sharp Attacker");
  assert.ok(effect, "the Sharp Attacker effect was created");
  assert.deepEqual(effect.flags["sw25-taka"].grantedAbility, {
    kind: "pack-leader-aimed-attack",
    spellName: "⏩Sharp Attacker",
    citation: "ML p. 21"
  }, "the Pack Leader ability rides the effect flags");
  const item = target.items.find(entry => entry.type === "feat" && entry.name === "Aimed Attack I");
  assert.ok(item, "the Aimed Attack I feat Item was created by the SAME application");
  assert.equal(item.flags["sw25-taka"].temporaryGrant.effectId, effect.id, "the Item is owned by the effect");
  assert.deepEqual(effect.system.linked.items, [item.uuid], "the effect links its grant");
  assert.match(lastCard(), /is granted Aimed Attack I for the effect's duration/);
  assert.match(lastCard(), /Pack Leader \[Aimed Attack\]/);
  // Task 7 lifecycle: removing the effect removes the granted Item.
  await removeSw25Effect(target, effect.id);
  assert.equal(target.effects.includes(effect), false, "the effect is gone");
  assert.equal(target.items.includes(item), false, "the granted Item died with the effect");
  gameTargets = [];
  game.packs = [];
}

console.log("=== 14. Lock On: informational effect only — no grant, no Item, no dialog ===");
{
  MockDialogV2.reset();
  game.packs = [];
  const caster = makeCaster("c14", 20);
  const target = monsterOf("m14", "Lock Target", "1 (10)");
  gameTargets = [{ actor: target, name: target.name }];
  assert.equal(sw25SpellHasCostOptions(lockOn, caster), false, "Lock On opens no grant dialog");
  rollQueue.push([2, 3]);
  const result = await castSpellAsMajor({ actor: caster, spell: lockOn });
  assert.equal(result.cast, true, "the cast completes without an option dialog");
  assert.equal(result.mpSpent, 3, "the printed cost is paid");
  const effect = target.effects.find(entry => entry.system?.family === "Lock On");
  assert.ok(effect, "the persistent informational effect was created");
  assert.deepEqual(effect.flags["sw25-taka"].grantedAbility, {
    kind: "lock-on-targeting",
    spellName: "⏩Lock On",
    citation: "MA p. 96"
  }, "the targeting information rides the effect flags");
  assert.equal(effect.system.linked ?? null, null, "no linked.items");
  assert.equal(target.items.filter(item => item.type === "feat").length, 0, "no feat Item was created");
  assert.equal(effect.system.durationScale, "minutes", "the printed 3-minute duration rides the manual fallback");
  assert.match(lastCard(), /no stray shot/);
  gameTargets = [];
}

console.log("=== 15. Transfer Mana: credit extra MP only to targets that fail to resist ===");
{
  const caster = makeCaster("c15", 20);
  const affected = monsterOf("m15a", "Affected MP Target", "1 (10)");
  const resisted = monsterOf("m15r", "Resisted MP Target", "1 (20)");
  gameTargets = [{ actor: affected, name: affected.name }];
  rollQueue.push([2, 3]);
  const granted = await castSpellAsMajor({
    actor: caster,
    spell: transferMana,
    dialogs: { declareCastOptions: async () => ({ castOptions: { extra: 5 } }) }
  });
  assert.equal(granted.cast, true);
  assert.equal(granted.targetResults[0].resisted, false, "the first target fails to resist");
  assert.equal(affected.system.combatStyles[0].mp.value, 5, "the failed-resist target recovers the declared 5 MP");

  gameTargets = [{ actor: resisted, name: resisted.name }];
  rollQueue.push([2, 3]);
  const blocked = await castSpellAsMajor({
    actor: caster,
    spell: transferMana,
    dialogs: { declareCastOptions: async () => ({ castOptions: { extra: 5 } }) }
  });
  assert.equal(blocked.targetResults[0].resisted, true, "the second target resists");
  assert.equal(resisted.system.combatStyles[0].mp.value, 0, "a resisted target receives no MP credit");
  gameTargets = [];
}

console.log("=== 16. Transfer Mana: remote target uses the GM socket relay ===");
{
  initializeSpellCostFlows();
  const caster = makeCaster("c16", 20);
  const target = monsterOf("m16", "Remote MP Target", "1 (10)");
  target.isOwner = false;
  gameTargets = [{ actor: target, name: target.name }];
  gameIsGM = false;
  rollQueue.push([2, 3]);
  const result = await castSpellAsMajor({
    actor: caster,
    spell: transferMana,
    dialogs: { declareCastOptions: async () => ({ castOptions: { extra: 5 } }) }
  });
  assert.equal(result.cast, true);
  const payload = socketEmissions.at(-1);
  assert.equal(payload?.action, "apply-transfer-mana-credit", "the non-owner emits the GM credit action");
  assert.equal(payload?.actorUuid, target.uuid);
  assert.equal(payload?.amount, 5);
  assert.equal(target.system.combatStyles[0].mp.value, 0, "the non-owner does not write the target directly");

  gameIsGM = true;
  const handlers = socketHandlers.get("system.sw25-taka") ?? [];
  assert.ok(handlers.length > 0, "the cost-flow GM socket handler was registered");
  await handlers.at(-1)(payload, "player-user");
  assert.equal(target.system.combatStyles[0].mp.value, 5, "the GM handler applies the MP credit");
  gameTargets = [];
}

console.log("=== 17. Avoid Fairy: target level is required before cost ===");
{
  const caster = makeCaster("c17", 20);
  const noLevel = new MockActor("m17a", "Unlevelled Target", {
    type: "character", mp: { value: 0, max: 20 }, abilityBases: { mind: 6 }, abilityAdjustments: {}
  });
  actorsCollection.push(noLevel);
  gameTargets = [{ actor: noLevel, name: noLevel.name }];
  const cardsBefore = cardCount();
  const blocked = await castSpellAsMajor({ actor: caster, spell: avoidFairy });
  assert.equal(blocked.cast, false);
  assert.equal(blocked.mpSpent, 0);
  assert.equal(caster.system.mp.value, 20, "missing target level blocks before payment");
  assert.equal(cardCount(), cardsBefore, "the blocked cast posts no card");
  assert.ok(uiMessages.some(message => /level/i.test(message.message)), "the warning names the missing level");

  const levelled = new MockActor("m17b", "Level Three Target", {
    type: "character", level: 3, mp: { value: 0, max: 20 }, abilityBases: { mind: 6 }, abilityAdjustments: {}
  });
  actorsCollection.push(levelled);
  gameTargets = [{ actor: levelled, name: levelled.name }];
  rollQueue.push([2, 3]);
  const cast = await castSpellAsMajor({ actor: caster, spell: avoidFairy });
  assert.equal(cast.cast, true);
  assert.equal(cast.mpSpent, 3, "level 3 sets the cost to 3 MP");
  gameTargets = [];
}

console.log("=== 18. Multiple Actor: level cost and signed MP Save adjustment ===");
{
  const casts = [
    { adjustment: 0, expected: 12 },
    { adjustment: 3, expected: 9 },
    { adjustment: -2, expected: 14 },
    { adjustment: 99, expected: 0 }
  ];
  for (const [index, scenario] of casts.entries()) {
    const caster = makeCaster(`c18-${index}`, 20);
    const target = new MockActor(`m18-${index}`, "Level Two Target", {
      type: "character", level: 2, mp: { value: 0, max: 20 }, abilityBases: { mind: 6 }, abilityAdjustments: {}
    });
    actorsCollection.push(target);
    gameTargets = [{ actor: target, name: target.name }];
    rollQueue.push([2, 3]);
    const result = await castSpellAsMajor({
      actor: caster,
      spell: multipleActor,
      dialogs: { declareCastOptions: async () => ({ castOptions: { mpSaveAdjustment: scenario.adjustment } }) }
    });
    assert.equal(result.cast, true, `adjustment ${scenario.adjustment} cast completes`);
    assert.equal(result.mpSpent, scenario.expected, `level 2 + signed adjustment ${scenario.adjustment}`);
  }
  gameTargets = [];
}

console.log("=== 19. Fast Pain: reject Metamagic/Targets and state the per-round limit ===");
{
  const caster = makeCaster("c19", 20);
  rollQueue.push([2, 3]);
  const result = await castSpellAsMajor({
    actor: caster,
    spell: fastPain,
    promptModifiers: async ({ parts }) => [...parts,
      { label: "Metamagic/Targets", value: 5, enabled: true, temporary: true }
    ]
  });
  assert.equal(result.cast, true, "Fast Pain proceeds without the prohibited modifier");
  assert.equal(result.mpSpent, 2, "Fast Pain retains its printed 2 MP cost");
  assert.equal(result.check.successValue, 12, "the prohibited +5 is removed from the effective Magic Power");
  assert.ok(
    uiMessages.some(message => /Fast Pain.*Metamagic\/Targets.*printed prohibition/i.test(message.message)),
    `the printed prohibition is reported: ${JSON.stringify(uiMessages.slice(-5))}`
  );
  assert.match(lastCard(), /once per round per target/i, "the table-level limit appears on the card");
}

console.log("=== 20. Natural Power: only the caster-paid mako remainder is tracked as spent ===");
{
  const caster = makeCaster("c20", 20);
  caster.items.push(CLASS("cls-nature", "Nature", 5));
  await caster.setFlag("sw25-taka", "naturalPower", { added: 10, spent: 0, combatId: "", round: 0 });
  const natureSpell = SPELL("nature-ray", "Nature Ray", {
    className: "Nature",
    mpCost: 6,
    target: "caster",
    duration: "Instant",
    resistance: "cant"
  });
  const stone = makeStone("st20", "Stone Four", 4, caster);
  rollQueue.push([2, 3]);
  const result = await castSpellAsMajor({
    actor: caster,
    spell: natureSpell,
    dialogs: {
      declareCastOptions: async () => ({ castOptions: { mako: { stoneId: stone.id, amount: 4 } } })
    }
  });
  assert.equal(result.cast, true);
  assert.equal(result.mpSpent, 6, "the total spell cost remains 6");
  assert.equal(caster.system.mp.value, 18, "the caster pays only the remaining 2 MP");
  assert.equal(caster.getFlag("sw25-taka", "naturalPower").spent, 2,
    "Natural Power's spent ledger tracks the caster-paid remainder, not mako's 4");
}

console.log("spell-cast-costs.test.mjs: OK - cast flow wiring assertions passed");
