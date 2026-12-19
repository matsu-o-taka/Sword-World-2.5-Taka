// Sword World 2.5 - Escape teleport wiring (Phase 7 Task 10).

import assert from "node:assert/strict";

globalThis.Hooks = { on() {}, once() {}, call() {} };
globalThis.ui = { notifications: { warn() {}, info() {}, error() {} } };
globalThis.game = { user: { isGM: true }, settings: { get() { return false; } }, combat: null, combats: [] };
globalThis.foundry = { utils: { randomID: () => "escape-id", escapeHTML: value => String(value ?? "") } };
globalThis.ChatMessage = { getSpeaker: () => ({}), async create() {} };

const { sw25EscapeCastForSpell, sw25EscapePreCastAdvisory, sw25DispatchEscapeCast } =
  await import("../module/entities/escape-teleport.mjs");
const { createCastEffects } = await import("../module/rules/spell-cast.mjs");

assert.equal(sw25EscapeCastForSpell("Escape"), true);
assert.equal(sw25EscapeCastForSpell(" escape "), true);
assert.equal(sw25EscapeCastForSpell("Escape II"), false);
assert.equal(sw25EscapeCastForSpell("Summon Fairy"), false);

{
  const notices = [];
  const result = await sw25EscapePreCastAdvisory({
    actor: {},
    spell: { name: "Escape" },
    scene: { id: "scene-1" }
  }, {
    templeOf: () => ({ x: 500, y: 300 }),
    notice: message => notices.push(message)
  });
  assert.deepEqual(result, { temple: { x: 500, y: 300 }, notified: false });
  assert.equal(notices.length, 0);
}

{
  const notices = [];
  const result = await sw25EscapePreCastAdvisory({
    actor: {},
    spell: { name: "Escape" },
    scene: { id: "scene-1" }
  }, {
    templeOf: () => null,
    notice: message => notices.push(message)
  });
  assert.equal(result.temple, null);
  assert.equal(result.notified, true);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /temple/i);
}

{
  const updates = [];
  const notices = [];
  const narrations = [];
  const token = {
    id: "token-1",
    uuid: "Scene.scene-1.Token.token-1",
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    parent: { id: "scene-1", grid: { size: 100 } },
    async update(data, options) {
      updates.push({ data, options });
    }
  };
  const target = {
    id: "actor-1",
    uuid: "Actor.actor-1",
    name: "Target",
    getActiveTokens: () => [token]
  };
  const result = await sw25DispatchEscapeCast({
    actor: {},
    spell: { name: "Escape" },
    targetResults: [{ target, resisted: false, excluded: false }],
    scene: token.parent
  }, {
    templeOf: () => ({ x: 500, y: 300, name: "Temple" }),
    notice: message => notices.push(message),
    postNarration: async message => narrations.push(message)
  });
  assert.equal(result.moved.length, 1);
  assert.deepEqual(updates, [{ data: { x: 450, y: 250 }, options: { animate: false } }]);
  assert.equal(notices.length, 0);
  assert.equal(narrations.length, 1);
}

{
  const updates = [];
  const target = {
    id: "actor-2",
    name: "Large Target",
    getActiveTokens: () => [{
      id: "token-2",
      width: 2,
      height: 2,
      parent: { id: "scene-1", grid: { size: 100 } },
      async update(data) { updates.push(data); }
    }]
  };
  await sw25DispatchEscapeCast({
    spell: { name: "Escape" },
    targetResults: [{ target }]
  }, { templeOf: () => ({ x: 500, y: 300 }), postNarration: async () => {} });
  assert.deepEqual(updates, [{ x: 400, y: 200 }]);
}

{
  const updates = [];
  const target = {
    id: "actor-3",
    name: "Resistant",
    getActiveTokens: () => [{
      id: "token-3",
      parent: { id: "scene-1", grid: { size: 100 } },
      async update(data) { updates.push(data); }
    }]
  };
  const result = await sw25DispatchEscapeCast({
    spell: { name: "Escape" },
    targetResults: [{ target, resisted: true }]
  }, { templeOf: () => ({ x: 500, y: 300 }), postNarration: async () => {} });
  assert.equal(result.moved.length, 0);
  assert.equal(updates.length, 0);
}

{
  const updates = [];
  const target = {
    id: "actor-document-token",
    name: "Document Target",
    getActiveTokens: () => [{
      document: {
        uuid: "Scene.scene-1.Token.document-token",
        width: 1,
        height: 1,
        parent: { id: "scene-1", grid: { size: 100 } },
        async update(data, options) { updates.push({ data, options }); }
      },
      async update() { throw new Error("placeable update must not be used"); }
    }]
  };
  await sw25DispatchEscapeCast({
    spell: { name: "Escape" },
    targetResults: [{ target }]
  }, { templeOf: () => ({ x: 500, y: 300 }), postNarration: async () => {} });
  assert.deepEqual(updates, [{ data: { x: 450, y: 250 }, options: { animate: false } }]);
}

{
  const updates = [];
  const target = {
    id: "actor-narration-failure",
    name: "Narration Failure",
    getActiveTokens: () => [{
      parent: { id: "scene-1", grid: { size: 100 } },
      width: 1,
      height: 1,
      async update(data) { updates.push(data); }
    }]
  };
  const result = await sw25DispatchEscapeCast({
    spell: { name: "Escape" },
    targetResults: [{ target }]
  }, {
    templeOf: () => ({ x: 500, y: 300 }),
    postNarration: async () => { throw new Error("chat unavailable"); }
  });
  assert.equal(result.moved.length, 1);
  assert.equal(result.skipped.length, 0);
  assert.deepEqual(updates, [{ x: 450, y: 250 }]);
}

{
  const calls = [];
  const casterToken = { uuid: "Scene.scene-1.Token.caster", parent: { id: "scene-1" } };
  const caster = { uuid: "Actor.caster", getActiveTokens: () => [casterToken] };
  const targetToken = {
    uuid: "Scene.scene-1.Token.target",
    parent: { id: "scene-1", grid: { size: 100 } },
    width: 1,
    height: 1,
    async update(data, options) { calls.push({ data, options }); }
  };
  const target = { id: "target", name: "Target", getActiveTokens: () => [targetToken] };
  await createCastEffects({
    spell: { name: "Escape", uuid: "Actor.caster.Item.escape" },
    caster,
    targetResults: [{ target }],
    successValue: 0,
    entityEnv: {
      templeOf: () => ({ x: 500, y: 300 }),
      postNarration: async () => {}
    }
  });
  assert.deepEqual(calls, [{ data: { x: 450, y: 250 }, options: { animate: false } }]);
}

console.log("entities-escape-teleport.test.mjs: OK");
