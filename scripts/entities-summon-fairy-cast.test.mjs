// Sword World 2.5 - Summon Fairy cast wiring (Phase 7 Task 9).

import assert from "node:assert/strict";

globalThis.Hooks = { on() {}, once() {}, call() {} };
globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
globalThis.canvas = { tokens: { placeables: [] } };
globalThis.game = {
  user: { id: "gm-user", isGM: true },
  actors: [],
  users: { get() { return null; }, activeGM: null },
  settings: { get() { return false; } },
  socket: { on() {}, async emit() {} },
  combats: [],
  combat: null
};
globalThis.foundry = {
  applications: { api: { DialogV2: class {} } },
  utils: { escapeHTML: value => String(value ?? ""), randomID: () => "cast-id" }
};
globalThis.ChatMessage = { getSpeaker: () => ({}), async create() {} };
globalThis.Roll = class {
  constructor() { this.dice = [{ results: [{ result: 3 }, { result: 4 }] }]; }
  async evaluate() { this._total = 7; this._diceTotal = 7; return this; }
  get total() { return this._total; }
  get diceTotal() { return this._diceTotal; }
  async toMessage() {}
};

const { castSpellAsMajor, createCastEffects } = await import("../module/rules/spell-cast.mjs");

const spell = {
  name: "Summon Fairy",
  uuid: "Actor.caster.Item.summon-fairy",
  system: {
    className: "Fairy Tamer",
    target: "caster",
    duration: "30 seconds (3 rounds)",
    resistance: null,
    mpCost: 6
  }
};
const casterToken = { uuid: "Scene.scene.Token.caster", parent: { id: "scene-1" } };
const caster = {
  uuid: "Actor.caster",
  getActiveTokens: () => [casterToken]
};

{
  const calls = [];
  const result = await createCastEffects({
    spell,
    caster,
    targetResults: [],
    successValue: 9,
    successValueSource: "check",
    dialogs: {},
    entityEnv: {
      applySummon: async request => {
        calls.push(request);
        return { ok: true };
      }
    },
    summonDeclaration: { sourceUuid: "Compendium.local.Actor.fairy" }
  });
  assert.equal(result, undefined);
  assert.equal(calls.length, 1, "Summon Fairy dispatches exactly once");
  assert.deepEqual(calls[0], {
    casterUuid: "Actor.caster",
    casterTokenUuid: "Scene.scene.Token.caster",
    sourceUuid: "Compendium.local.Actor.fairy",
    spellUuid: spell.uuid,
    successValue: 9,
    successValueSource: "check",
    castId: "cast-cast-id"
  });
}

{
  const calls = [];
  const casterForCancel = {
    uuid: "Actor.cancel-caster",
    name: "Cancel Caster",
    type: "character",
    system: { mp: { value: 20, max: 20 }, combat: {} },
    items: {
      get: () => ({ id: "class-1", type: "class", name: "Fairy Tamer", system: { level: 1 } }),
      [Symbol.iterator]: function* () {
        yield { id: "class-1", type: "class", name: "Fairy Tamer", system: { level: 1 } };
      }
    },
    effects: [],
    getFlag: () => null,
    setFlag: async () => {},
    getActiveTokens: () => [],
    async update(data) { this.system.mp.value = data["system.mp.value"]; }
  };
  const cancelResult = await castSpellAsMajor({
    actor: casterForCancel,
    spell,
    applyCost: false,
    dialogs: {
      selectFairy: async () => null,
      entityEnv: { applySummon: async request => calls.push(request) }
    }
  });
  assert.deepEqual(cancelResult, { cast: false, cancelled: true, mpSpent: 0 });
  assert.equal(casterForCancel.system.mp.value, 20);
  assert.equal(calls.length, 0);
}

{
  const calls = [];
  const stone = {
    id: "stone-1",
    type: "makoStone",
    name: "Test Stone",
    system: { mp: { value: 8, max: 8 } },
    async update(data) { this.system.mp.value = data["system.mp.value"]; },
    async delete() { this.deleted = true; }
  };
  const casterForCast = {
    uuid: "Actor.cast-caster",
    name: "Casting Caster",
    type: "character",
    system: { mp: { value: 20, max: 20 }, combat: {} },
    items: {
      get: () => ({ id: "class-1", type: "class", name: "Fairy Tamer", system: { level: 1 } }),
      [Symbol.iterator]: function* () {
        yield { id: "class-1", type: "class", name: "Fairy Tamer", system: { level: 1 } };
        yield stone;
      }
    },
    effects: [],
    getFlag: () => null,
    setFlag: async () => {},
    getActiveTokens: () => [],
    async update(data) {
      if (Object.prototype.hasOwnProperty.call(data, "system.mp.value")) {
        this.system.mp.value = data["system.mp.value"];
      }
    }
  };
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
  const castResult = await castSpellAsMajor({
    actor: casterForCast,
    spell,
    applyCost: true,
    dialogs: {
      selectFairy: async ({ candidates }) => candidates[0].uuid,
      // Phase 11a (M25): the summoning's mako sacrifice is declared through
      // the pre-cost option seam (stone 8 → sacrifice 5, contributes 3).
      declareCastOptions: async () => ({ castOptions: { stoneId: "stone-1" } }),
      entityEnv: {
        packs: [fairyPack],
        applySummon: async request => {
          calls.push({ request, mpAtDispatch: casterForCast.system.mp.value });
          return { ok: true };
        }
      }
    }
  });
  assert.equal(castResult.cast, true);
  assert.equal(casterForCast.system.mp.value, 17, "the caster pays cost minus the stone contribution");
  assert.equal(stone.deleted, true, "the sacrifice always consumes the stone");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].request.sourceUuid, "Compendium.arbitrary.fairies.fairy-1");
  assert.equal(calls[0].mpAtDispatch, 17, "Summon Fairy dispatch runs after MP deduction");
}

console.log("entities-summon-fairy-cast.test.mjs: OK");
