// Sword World 2.5 - Summon Fairy GM executor suite (Phase 7 Task 7).
//
// Pins the GM-side execution of a declared summon:
//   - `sw25ExecuteSummonFairy(request, options, env)` (registered as the
//     relay's "summon-fairy" handler): resolves caster + token + scene,
//     imports the summon (Task 5 service), applies the effect through the
//     EffectService, finds the created effect document, writes the linked
//     token/actor UUIDs through the service-owned API and rolls EVERYTHING
//     back on any failure (apply rejection, effect missing) - never a partial
//     summon, never an unhandled throw for data conditions;
//   - `sw25DispatchSummonFairy(context, env)`: the cast-flow entry - requires
//     the pre-cost declaration, builds the relay request, posts one notice on
//     failure (`no-gm` named) and returns the relay result.
//
// All seams are injected; Foundry globals are only stubbed where the
// executor's requester-authorization read requires them (game.users).

import assert from "node:assert/strict";

globalThis.game = {
  user: { id: "gm-user", isGM: true },
  users: { get: id => (id === "gm-user" ? { id: "gm-user", isGM: true } : (id === "player-1" ? { id: "player-1", isGM: false } : null)) }
};
globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
globalThis.Hooks = { on() {}, once() {}, call() {} };

const relay = await import("../module/entities/entity-relay.mjs");
const { registerSw25EntityOperationHandler, getSw25EntityOperationHandler } = relay;
const service = await import("../module/entities/summon-fairy.mjs");
const {
  sw25ExecuteSummonFairy,
  sw25DispatchSummonFairy
} = service;

// �� Fixtures: recorded-call env builder ������������������������������������

function makeCaster() {
  return {
    id: "c1",
    uuid: "Actor.c1",
    name: "Caster",
    type: "character",
    effects: [],
    ownership: { default: 1 }
  };
}

function makeTokenDocument() {
  return {
    id: "token-1",
    uuid: "Scene.s.Token.token-1",
    name: "Caster",
    parent: { id: "scene-1" },
    deleteCalls: 0,
    async delete() { this.deleteCalls += 1; }
  };
}

let summonFixtureIndex = 0;

function makeSummonActor() {
  const n = ++summonFixtureIndex;
  return {
    id: `summon-${n}`,
    uuid: `Actor.summon-${n}`,
    name: "Ainsel",
    deleteCalls: 0,
    async delete() { this.deleteCalls += 1; }
  };
}

function makeSummonToken() {
  const n = ++summonFixtureIndex;
  return {
    id: `summon-token-${n}`,
    uuid: `Scene.s.Token.summon-token-${n}`,
    deleteCalls: 0,
    async delete() { this.deleteCalls += 1; }
  };
}

/**
 * Build an env with recorded seams. Overrides replace individual seams.
 */
function makeEnv({ caster, tokenDoc, spellDoc, created, applied, effectStub, overrides = {} } = {}) {
  const calls = {
    fromUuid: [],
    createSummonedFairy: [],
    applyEffect: [],
    writeLinked: [],
    removeEffect: [],
    notices: []
  };
  const env = {
    fromUuid: async uuid => {
      calls.fromUuid.push(uuid);
      if (uuid === "Actor.c1") return caster ?? makeCaster();
      if (uuid === "Scene.s.Token.token-1") return tokenDoc ?? makeTokenDocument();
      if (uuid === "Actor.c1.Item.spell-1") return spellDoc ?? { uuid: "Actor.c1.Item.spell-1", name: "Summon Fairy" };
      return null;
    },
    createSummonedFairy: async request => {
      calls.createSummonedFairy.push(request);
      const resolved = created === undefined ? { actor: makeSummonActor(), token: makeSummonToken() } : created;
      calls.created = resolved;
      return resolved;
    },
    applyEffect: async (actor, application) => {
      calls.applyEffect.push({ actor, application });
      if (applied !== undefined) return applied;
      const effect = effectStub ?? {
        id: "ef-summon",
        uuid: "Actor.c1.ActiveEffect.ef-summon",
        type: "sw25Effect",
        name: "Summon Fairy",
        system: {}
      };
      actor.effects.push(effect);
      return { ok: true, code: "applied", effectId: effect.id, effectUuid: effect.uuid };
    },
    writeLinked: async (effect, mutator) => {
      calls.writeLinked.push({ effect, mutator });
      effect.system.linked = mutator(effect.system.linked ?? null);
      return effect.system.linked;
    },
    removeEffect: async (actor, effectId) => {
      calls.removeEffect.push({ actor, effectId });
      return { ok: true };
    },
    notice: message => calls.notices.push(message),
    ...overrides
  };
  return { env, calls };
}

const baseRequest = {
  casterUuid: "Actor.c1",
  casterTokenUuid: "Scene.s.Token.token-1",
  sourceUuid: "Compendium.local.fairies.Actor.f1",
  spellUuid: "Actor.c1.Item.spell-1",
  successValue: 12,
  successValueSource: "fixed",
  castId: "cast-1"
};

// �� 1. Happy path (GM requester): create + apply + linked write + result ��

{
  const { env, calls } = makeEnv();
  const result = await sw25ExecuteSummonFairy(baseRequest, { requesterId: "gm-user" }, env);
  assert.equal(result.ok, true, `the execution succeeds: ${JSON.stringify(result)}`);
  assert.equal(result.effectId, "ef-summon");
  assert.equal(result.effectUuid, "Actor.c1.ActiveEffect.ef-summon");
  assert.equal(result.actorId, calls.created.actor.id);
  assert.equal(result.actorUuid, calls.created.actor.uuid);
  assert.equal(result.tokenId, calls.created.token.id);
  assert.equal(result.tokenUuid, calls.created.token.uuid);

  // Resolutions: caster + token + spell, in that order of use.
  assert.deepEqual(calls.fromUuid, ["Actor.c1", "Scene.s.Token.token-1", "Actor.c1.Item.spell-1"]);

  // The summon was created for the GM requester (no caster user override).
  assert.deepEqual(calls.createSummonedFairy[0], {
    sourceUuid: baseRequest.sourceUuid,
    casterUserId: null,
    scene: calls.createSummonedFairy[0].scene,
    casterToken: calls.createSummonedFairy[0].casterToken
  });
  assert.equal(calls.createSummonedFairy[0].scene.id, "scene-1", "the scene is the token's parent");
  assert.equal(calls.createSummonedFairy[0].casterToken.uuid, "Scene.s.Token.token-1");

  // The effect application is the Task 5 payload shape.
  assert.equal(calls.applyEffect.length, 1);
  const { actor: appliedActor, application } = calls.applyEffect[0];
  assert.equal(appliedActor.uuid, "Actor.c1");
  assert.equal(application.family, "Summon Fairy");
  assert.equal(application.rank, 0);
  assert.equal(application.origin, "Actor.c1.Item.spell-1");
  assert.equal(application.casterUUID, "Actor.c1");
  assert.equal(application.isMagical, true);
  assert.deepEqual(application.cast, { successValue: 12 });
  assert.equal(application.successValueSource, "fixed");
  assert.equal(application.castId, "cast-1");
  assert.equal("mode" in application.restriction, false);
  assert.deepEqual(application.restriction, {
    facet: "spellcast",
    spellTag: "fairy-magic",
    note: "Summon Fairy — the caster may not cast any Fairy Magic (CR II p. 161)"
  });
  // Out of combat (no game.combat): the manual seconds identity, no anchor.
  assert.equal(application.durationScale, "other");
  assert.deepEqual(application.sourceDuration, { unit: "seconds", amount: 30 });

  // The linked write added ONLY the created token + actor.
  assert.equal(calls.writeLinked.length, 1);
  const written = calls.writeLinked[0];
  assert.equal(written.effect.id, "ef-summon");
  assert.deepEqual(written.effect.system.linked, {
    walls: [],
    regions: [],
    tokens: [calls.created.token.uuid],
    actors: [calls.created.actor.uuid]
  });
  assert.equal(calls.notices.length, 0, "the happy path is silent");
  console.log("  executor: create -> apply -> linked write -> result with ids; GM requester owns nothing extra");
}

// �� 2. Player requester: the caster user gets OWNER on the summon ���������

{
  const { env, calls } = makeEnv();
  const result = await sw25ExecuteSummonFairy(baseRequest, { requesterId: "player-1" }, env);
  assert.equal(result.ok, true);
  assert.equal(calls.createSummonedFairy[0].casterUserId, "player-1",
    "a player requester's user id is granted on the summon Actor");
}

{
  const { env, calls } = makeEnv();
  await sw25ExecuteSummonFairy(baseRequest, { requesterId: null }, env);
  assert.equal(calls.createSummonedFairy[0].casterUserId, null, "a null requester grants no user");
  console.log("  requester authority: player -> casterUserId, GM/null -> none");
}

// �� 3. Apply rejection: token + actor rolled back, nothing linked ����������

{
  const created = { actor: makeSummonActor(), token: makeSummonToken() };
  const { env, calls } = makeEnv({ created, applied: { ok: false, code: "invalid-restriction" } });
  const result = await sw25ExecuteSummonFairy(baseRequest, { requesterId: "gm-user" }, env);
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid-restriction");
  assert.equal(created.token.deleteCalls, 1, "the created token was rolled back");
  assert.equal(created.actor.deleteCalls, 1, "the created Actor was rolled back");
  assert.equal(calls.writeLinked.length, 0, "no linked write after a failed apply");
  assert.equal(calls.notices.length, 1, "one notice for the failure");
  console.log("  rollback: apply rejection deletes token then actor, reports the service code");
}

// �� 4. Missing context: no create, no apply, no-context code ���������������

for (const [label, mutate] of [
  ["missing caster", req => ({ ...req, casterUuid: "Actor.gone" })],
  ["missing token", req => ({ ...req, casterTokenUuid: "Scene.s.Token.gone" })]
]) {
  const { env, calls } = makeEnv();
  const result = await sw25ExecuteSummonFairy(mutate(baseRequest), { requesterId: "gm-user" }, env);
  assert.equal(result.ok, false, label);
  assert.equal(result.code, "no-context");
  assert.equal(calls.createSummonedFairy.length, 0, `${label}: nothing created`);
  assert.equal(calls.applyEffect.length, 0, `${label}: nothing applied`);
  assert.equal(calls.notices.length, 1, `${label}: one notice`);
  assert.ok(calls.notices[0].includes("Summon Fairy"));
}

{
  // A caster whose token resolves but has no parent scene.
  const orphanToken = { ...makeTokenDocument(), parent: null, scene: null };
  const { env, calls } = makeEnv({ tokenDoc: orphanToken });
  const result = await sw25ExecuteSummonFairy(baseRequest, { requesterId: "gm-user" }, env);
  assert.equal(result.ok, false);
  assert.equal(result.code, "no-context");
  assert.equal(calls.createSummonedFairy.length, 0);
  console.log("  no-context: missing caster/token/scene -> notice + no-context, no writes");
}

// �� 5. Effect missing after apply: rollback + best-effort remove �����������

{
  const created = { actor: makeSummonActor(), token: makeSummonToken() };
  const { env, calls } = makeEnv({ created, applied: { ok: true, code: "applied", effectId: "ef-vanished" } });
  const result = await sw25ExecuteSummonFairy(baseRequest, { requesterId: "gm-user" }, env);
  assert.equal(result.ok, false);
  assert.equal(result.code, "effect-missing");
  assert.equal(created.token.deleteCalls, 1);
  assert.equal(created.actor.deleteCalls, 1);
  assert.equal(calls.removeEffect.length, 1, "the best-effort remove was attempted");
  assert.equal(calls.writeLinked.length, 0);
  console.log("  effect-missing: rollback + best-effort remove, no linked write");
}

// �� 6. Anchor: the env anchor wins; the default is the caster's combatant ��

{
  const anchor = { regime: "casterTurn", edge: "begin", combatantId: "cb-1" };
  const { env, calls } = makeEnv({ overrides: { anchor } });
  await sw25ExecuteSummonFairy(baseRequest, { requesterId: "gm-user" }, env);
  assert.equal(calls.applyEffect[0].application.durationScale, "rounds");
  assert.deepEqual(calls.applyEffect[0].application.durationAnchor, anchor);
  assert.equal(calls.applyEffect[0].application.initialDuration, 3);
  assert.equal(calls.applyEffect[0].application.remainingDuration, 3);
  console.log("  anchor: env-provided combat anchor -> rounds/3/3 duration encoding");
}

// �� 7. sw25DispatchSummonFairy: declaration -> relay request -> notices ���

{
  const context = {
    actor: { uuid: "Actor.c1", name: "Caster" },
    spell: { uuid: "Actor.c1.Item.spell-1" },
    scene: { id: "scene-1" },
    casterToken: { uuid: "Scene.s.Token.token-1" },
    successValue: 12,
    successValueSource: "fixed",
    castId: "cast-1",
    summonDeclaration: { sourceUuid: "Compendium.local.fairies.Actor.f1", name: "Ainsel" }
  };

  const dispatches = [];
  const { env, calls } = makeEnv({ overrides: {
    applySummon: async request => {
      dispatches.push(request);
      return { ok: true, effectId: "ef-1", actorId: "a1", tokenId: "t1" };
    }
  } });
  const result = await sw25DispatchSummonFairy(context, env);
  assert.equal(result.ok, true);
  assert.equal(dispatches.length, 1);
  assert.deepEqual(dispatches[0], {
    casterUuid: "Actor.c1",
    casterTokenUuid: "Scene.s.Token.token-1",
    sourceUuid: "Compendium.local.fairies.Actor.f1",
    spellUuid: "Actor.c1.Item.spell-1",
    successValue: 12,
    successValueSource: "fixed",
    castId: "cast-1"
  });
  assert.equal(calls.notices.length, 0);
}

{
  const context = {
    actor: { uuid: "Actor.c1" },
    spell: null,
    casterToken: { uuid: "Scene.s.Token.token-1" },
    successValue: 5,
    summonDeclaration: { sourceUuid: "Actor.source", name: "Ainsel" }
  };
  const { env, calls } = makeEnv({ overrides: {
    applySummon: async () => ({ ok: false, code: "no-gm" })
  } });
  const result = await sw25DispatchSummonFairy(context, env);
  assert.equal(result.ok, false);
  assert.equal(result.code, "no-gm");
  assert.equal(calls.notices.length, 1);
  assert.ok(/GM/i.test(calls.notices[0]), "the no-gm notice names the Game Master");
}

{
  const { env, calls } = makeEnv({});
  const result = await sw25DispatchSummonFairy({
    actor: { uuid: "Actor.c1" }, spell: null, casterToken: null,
    successValue: 5, summonDeclaration: null
  }, env);
  assert.equal(result.ok, false);
  assert.equal(result.code, "no-declaration");
  assert.equal(calls.notices.length, 1);
  console.log("  dispatch: request built from the declaration; no-gm notice; missing declaration refused");
}

// �� 8. Handler registration: the executor IS the relay's summon handler ���

{
  registerSw25EntityOperationHandler("summon-fairy", sw25ExecuteSummonFairy);
  const registered = getSw25EntityOperationHandler("summon-fairy");
  assert.equal(registered, sw25ExecuteSummonFairy, "the module exposes the executor as the handler");
  console.log("  registration: relay handler resolves to sw25ExecuteSummonFairy");
}

// �� 9. Recast independence: each execution links only its own documents ���

{
  const caster = makeCaster();
  const effectA = { id: "ef-a", uuid: "Actor.c1.ActiveEffect.ef-a", type: "sw25Effect", name: "Summon Fairy", system: {} };
  const effectB = { id: "ef-b", uuid: "Actor.c1.ActiveEffect.ef-b", type: "sw25Effect", name: "Summon Fairy", system: {} };
  let applyCount = 0;
  const createdA = { actor: makeSummonActor(), token: makeSummonToken() };
  const createdB = { actor: makeSummonActor(), token: makeSummonToken() };
  const linkedStates = [];
  const { env } = makeEnv({
    caster,
    overrides: {
      fromUuid: async uuid => {
        if (uuid === "Actor.c1") return caster;
        if (uuid === "Scene.s.Token.token-1") return makeTokenDocument();
        return { uuid: "Actor.c1.Item.spell-1", name: "Summon Fairy" };
      },
      createSummonedFairy: async () => (applyCount === 0 ? createdA : createdB),
      applyEffect: async (actor, application) => {
        applyCount += 1;
        const effect = applyCount === 1 ? effectA : effectB;
        actor.effects.push(effect);
        return { ok: true, code: "applied", effectId: effect.id, effectUuid: effect.uuid };
      },
      writeLinked: async (effect, mutator) => {
        effect.system.linked = mutator(effect.system.linked ?? null);
        linkedStates.push({ effectId: effect.id, linked: effect.system.linked });
        return effect.system.linked;
      }
    }
  });

  const first = await sw25ExecuteSummonFairy(baseRequest, { requesterId: "gm-user" }, env);
  const second = await sw25ExecuteSummonFairy({ ...baseRequest, castId: "cast-2" }, { requesterId: "gm-user" }, env);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(first.effectId, "ef-a");
  assert.equal(second.effectId, "ef-b");
  assert.deepEqual(linkedStates[0], {
    effectId: "ef-a",
    linked: { walls: [], regions: [], tokens: [createdA.token.uuid], actors: [createdA.actor.uuid] }
  });
  assert.deepEqual(linkedStates[1], {
    effectId: "ef-b",
    linked: { walls: [], regions: [], tokens: [createdB.token.uuid], actors: [createdB.actor.uuid] }
  });
  assert.equal(linkedStates[1].linked.tokens.includes(createdA.token.uuid), false,
    "the second effect never inherits the first's links");
  console.log("  recast: two executions -> two effects, each linked only to its own token + actor");
}

console.log("entities-summon-fairy-effects.test.mjs: OK - GM executor, dispatch, rollback and linked-write assertions passed.");
