// Sword World 2.5 - inverse linked-entity lifecycle hooks (Phase 7 Task 11).

import assert from "node:assert/strict";

const {
  SW25_LINKED_DOCUMENT_TYPES,
  sw25LinkedOwnersOf,
  sw25HandleLinkedDocumentPreDelete,
  sw25RegisterEntityLifecycleHooks
} = await import("../module/entities/entity-lifecycle-hooks.mjs");

const effect = {
  id: "effect-1",
  uuid: "Actor.caster.ActiveEffect.effect-1",
  type: "sw25Effect",
  name: "Summon Fairy",
  disabled: false,
  system: {
    linked: {
      walls: ["Scene.scene.Wall.keep"],
      regions: [],
      tokens: ["Scene.scene.Token.summon"],
      actors: ["Actor.summon"]
    }
  }
};
const actor = {
  id: "caster",
  uuid: "Actor.caster",
  name: "Caster",
  effects: [effect],
  ownership: { "player-1": 3 }
};

assert.deepEqual(SW25_LINKED_DOCUMENT_TYPES, ["Actor", "Token", "Wall", "Region"]);
assert.deepEqual(sw25LinkedOwnersOf("Scene.scene.Token.summon", { actors: [actor] }), [
  { actor, effect, key: "tokens" }
]);
assert.deepEqual(sw25LinkedOwnersOf("missing", { actors: [actor] }), []);

{
  const removed = [];
  const notices = [];
  await sw25HandleLinkedDocumentPreDelete(
    { uuid: "Scene.scene.Token.summon", name: "Summoned Fairy" },
    {
      actors: [actor],
      isGM: true,
      removeEffect: async (...args) => removed.push(args),
      postNotice: async data => notices.push(data)
    }
  );
  assert.deepEqual(removed, [[actor, effect.id]]);
  assert.equal(notices.length, 1);
  assert.match(notices[0].message, /Summon|Token|Fairy/i);
}

{
  const writes = [];
  const removed = [];
  await sw25HandleLinkedDocumentPreDelete(
    { uuid: "Scene.scene.Wall.keep", name: "Ice Wall" },
    {
      actors: [actor],
      isGM: true,
      removeEffect: async (...args) => removed.push(args),
      writeLinked: async (...args) => {
        const [ownerEffect, mutator] = args;
        writes.push(mutator(ownerEffect.system.linked));
      },
      postNotice: async () => {}
    }
  );
  assert.deepEqual(removed, []);
  assert.deepEqual(writes, [{
    walls: [],
    regions: [],
    tokens: ["Scene.scene.Token.summon"],
    actors: ["Actor.summon"]
  }]);
}

{
  const requests = [];
  await sw25HandleLinkedDocumentPreDelete(
    { uuid: "Actor.summon" },
    {
      actors: [actor],
      isGM: false,
      requestRemove: async (...args) => requests.push(args),
      postNotice: async () => {}
    }
  );
  assert.deepEqual(requests, [["remove", { actorUuid: actor.uuid, effectId: effect.id }, { notify: false }]]);
}

{
  const hooks = [];
  const fakeHooks = { on: (name, handler) => hooks.push({ name, handler }) };
  sw25RegisterEntityLifecycleHooks({ hooks: fakeHooks });
  sw25RegisterEntityLifecycleHooks({ hooks: fakeHooks });
  assert.deepEqual(hooks.map(entry => entry.name), [
    "preDeleteActor", "preDeleteToken", "preDeleteWall", "preDeleteRegion"
  ]);
}

console.log("entities-lifecycle-hooks.test.mjs: OK");
