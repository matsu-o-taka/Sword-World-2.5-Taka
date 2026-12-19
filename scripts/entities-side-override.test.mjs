// Sword World 2.5 - summon side override + combatant cleanup suite
// (Phase 7 Task 8).
//
// Pins the Side Initiative integration of the summon lifecycle:
//   - `sw25CombatantSide(combatant)` resolves the side from the
//     `flags["sw25-taka"].summonSide` override first, else the actor type
//     (character -> players, monster -> monsters, else null);
//   - `sw25SideCombatants(combat)` filters by side + !defeated; the existing
//     `characterCombatants`/`monsterCombatants` helpers call it (behavior
//     identical for ordinary combatants; a player-side summon monster now
//     counts on the caster's side);
//   - `sw25CreateSummonCombatant` joins the summon to the CASTER's side with
//     the summon flags (side + owning effect id), tolerant, never throwing;
//   - `sw25DeleteLinkedDocuments` removes summon-flagged combatants when an
//     owning summon effect is removed (the single authorized choke point);
//   - the GM executor creates the combatant AFTER the linked write; a
//     combatant failure never rolls back the summon.
//
// Harness: stub combatants + a fake combat collection; no live client.

import assert from "node:assert/strict";

globalThis.game = { user: { id: "gm-user", isGM: true } };
globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
globalThis.Hooks = { on() {}, once() {}, call() {} };

const side = await import("../module/combat/side-initiative.mjs");
const { sw25CombatantSide, sw25SideCombatants } = side;

const relay = await import("../module/entities/entity-relay.mjs");
const { registerSw25EntityOperationHandler, getSw25EntityOperationHandler } = relay;
const service = await import("../module/entities/summon-fairy.mjs");
const {
  SW25_SUMMON_SIDE_FLAG,
  SW25_SUMMON_EFFECT_FLAG,
  sw25SummonSideForCaster,
  sw25CreateSummonCombatant,
  sw25ExecuteSummonFairy
} = service;

const { sw25DeleteLinkedDocuments } = await import("../module/effects/effect-service.mjs");

// �� Fixtures �����������������������������������������������������������������

function combatant({ actorType, defeated = false, override = undefined, id = `cb-${Math.random().toString(36).slice(2, 8)}` } = {}) {
  const combatant = {
    id,
    defeated,
    actor: actorType ? { type: actorType } : null,
    flags: {}
  };
  if (override !== undefined) combatant.flags["sw25-taka"] = { [SW25_SUMMON_SIDE_FLAG]: override };
  return combatant;
}

// �� 1. sw25CombatantSide: override first, actor type fallback ��������������

{
  assert.equal(SW25_SUMMON_SIDE_FLAG, "summonSide");
  assert.equal(SW25_SUMMON_EFFECT_FLAG, "summonEffectId");

  assert.equal(sw25CombatantSide(combatant({ actorType: "monster", override: "players" })), "players",
    "a summon monster overridden to players joins the caster's side");
  assert.equal(sw25CombatantSide(combatant({ actorType: "character", override: "monsters" })), "monsters",
    "a character overridden to monsters joins the monster side");
  assert.equal(sw25CombatantSide(combatant({ actorType: "character" })), "players");
  assert.equal(sw25CombatantSide(combatant({ actorType: "monster" })), "monsters");
  assert.equal(sw25CombatantSide(combatant({ actorType: "npc" })), null);
  assert.equal(sw25CombatantSide(combatant({ actorType: "fellow" })), null);
  assert.equal(sw25CombatantSide(combatant({ actorType: null })), null);
  assert.equal(sw25CombatantSide(combatant({ actorType: "monster", override: "chaos" })), "monsters",
    "an invalid override value falls back to the actor type");
  assert.equal(sw25CombatantSide(null), null);
  console.log("  side resolver: summonSide override wins; character/monster fallback; npc/fellow null");
}

// �� 2. sw25SideCombatants: side + !defeated filtering ����������������������

{
  const character = combatant({ actorType: "character", id: "cb-char" });
  const monster = combatant({ actorType: "monster", id: "cb-monster" });
  const summon = combatant({ actorType: "monster", override: "players", id: "cb-summon" });
  const defeatedSummon = combatant({ actorType: "monster", override: "players", defeated: true, id: "cb-dead" });
  const combat = { combatants: [character, monster, summon, defeatedSummon] };

  const sides = sw25SideCombatants(combat);
  assert.deepEqual(sides.players.map(c => c.id), ["cb-char", "cb-summon"],
    "characterCombatants contains the character + the non-defeated player-side summon");
  assert.deepEqual(sides.monsters.map(c => c.id), ["cb-monster"],
    "monsterCombatants contains the plain monster only");

  assert.deepEqual(sw25SummonSideForCaster({ type: "character" }), "players");
  assert.deepEqual(sw25SummonSideForCaster({ type: "monster" }), "monsters");
  assert.deepEqual(sw25SummonSideForCaster({ type: "npc" }), "monsters", "a non-character caster is monster-side");
  assert.deepEqual(sw25SummonSideForCaster(null), "monsters");
  console.log("  side combatants: players/monsters buckets honor overrides and defeat");
}

// �� 3. sw25CreateSummonCombatant: exact payload, tolerant failure ����������

{
  assert.equal(await sw25CreateSummonCombatant({ actor: { id: "a" }, token: { id: "t" }, caster: { type: "character" }, scene: null }, { combat: null }), null,
    "no active combat -> null");
  assert.equal(await sw25CreateSummonCombatant({ actor: null, token: null, caster: null, scene: null }, {}), null,
    "no combat available (no game.combat) -> null");
}

{
  const created = [{ id: "cb-new" }];
  const calls = [];
  const combat = {
    createEmbeddedDocuments: async (type, payload) => {
      calls.push({ type, payload });
      return created;
    }
  };
  const result = await sw25CreateSummonCombatant(
    { actor: { id: "summon-id" }, token: { id: "token-id" }, caster: { type: "character" }, scene: { id: "scene-id" }, effectId: "ef-summon" },
    { combat }
  );
  assert.equal(result, created[0]);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    type: "Combatant",
    payload: [{
      actorId: "summon-id",
      tokenId: "token-id",
      sceneId: "scene-id",
      flags: { "sw25-taka": { summonSide: "players", summonEffectId: "ef-summon" } }
    }]
  });
}

{
  // A monster caster's summon joins the monsters side.
  const calls = [];
  const combat = {
    createEmbeddedDocuments: async (type, payload) => { calls.push(payload); return [{ id: "cb-m" }]; }
  };
  await sw25CreateSummonCombatant(
    { actor: { id: "a2" }, token: { id: "t2" }, caster: { type: "monster" }, scene: { id: "s2" }, effectId: "ef-2" },
    { combat }
  );
  assert.equal(calls[0][0].flags["sw25-taka"].summonSide, "monsters");
}

{
  const notices = [];
  const combat = {
    createEmbeddedDocuments: async () => { throw new Error("combat locked"); }
  };
  const result = await sw25CreateSummonCombatant(
    { actor: { id: "a3" }, token: { id: "t3" }, caster: { type: "character" }, scene: null, effectId: "ef-3" },
    { combat, notice: message => notices.push(message) }
  );
  assert.equal(result, null, "a create failure resolves null");
  assert.equal(notices.length, 1, "one notice, never a throw");

  const empty = await sw25CreateSummonCombatant(
    { actor: { id: "a4" }, token: { id: "t4" }, caster: { type: "character" }, scene: null, effectId: "ef-4" },
    { combat: { createEmbeddedDocuments: async () => [] } }
  );
  assert.equal(empty, null, "an empty create result resolves null");
  console.log("  createSummonCombatant: exact payload + side; failure/empty -> null with notice");
}

// �� 4. Cleanup: summon-flagged combatants die with the owning effect �������

function makeCombat(id, combatants) {
  const deletes = [];
  return {
    id,
    deletes,
    combatants,
    async deleteEmbeddedDocuments(type, ids) {
      deletes.push({ type, ids });
      return [];
    }
  };
}

{
  const flagged = { id: "cb-flag", flags: { "sw25-taka": { summonEffectId: "ef-summon" } } };
  const unflagged = { id: "cb-plain", flags: {} };
  const otherEffect = { id: "cb-other", flags: { "sw25-taka": { summonEffectId: "ef-other" } } };
  const combatA = makeCombat("combat-a", [flagged, unflagged, otherEffect]);
  const combatB = makeCombat("combat-b", []);
  const effect = {
    id: "ef-summon",
    system: { linked: { walls: [], regions: [], tokens: ["Scene.s.Token.t"], actors: ["Actor.a"] } }
  };

  const result = await sw25DeleteLinkedDocuments(effect, { combats: [combatA, combatB], fromUuid: async () => null });
  assert.deepEqual(result, { deleted: [], missing: ["Scene.s.Token.t", "Actor.a"] },
    "the linked deletes still report their misses");
  assert.deepEqual(combatA.deletes, [{ type: "Combatant", ids: ["cb-flag"] }],
    "only the flagged combatant of THIS effect is deleted");
  assert.deepEqual(combatB.deletes, [], "combats without flagged combatants are untouched");
  assert.ok(otherEffect, "combatants of other effects survive");
}

{
  // No tokens/actors: the combat scan never runs.
  let scanned = false;
  const combat = {
    get combatants() { scanned = true; return []; },
    async deleteEmbeddedDocuments() {}
  };
  const noSummon = await sw25DeleteLinkedDocuments(
    { id: "ef-wall", system: { linked: { walls: [], regions: [], tokens: [], actors: [] } } },
    { combats: [combat], fromUuid: async () => null }
  );
  assert.deepEqual(noSummon, { deleted: [], missing: [] });
  assert.equal(scanned, false, "no combat scan for scene-structure-only effects");

  const noLinked = await sw25DeleteLinkedDocuments(
    { id: "ef-plain", system: {} },
    { combats: [combat], fromUuid: async () => null }
  );
  assert.deepEqual(noLinked, { deleted: [], missing: [] });
  assert.equal(scanned, false, "no combat scan without linked data");
}

{
  // A rejecting combat delete is caught; the return shape never changes.
  const flagged = { id: "cb-x", flags: { "sw25-taka": { summonEffectId: "ef-x" } } };
  const combat = {
    combatants: [flagged],
    async deleteEmbeddedDocuments() { throw new Error("locked"); }
  };
  const result = await sw25DeleteLinkedDocuments(
    { id: "ef-x", system: { linked: { walls: [], regions: [], tokens: ["Scene.s.Token.x"], actors: [] } } },
    { combats: [combat], fromUuid: async () => null }
  );
  assert.deepEqual(result, { deleted: [], missing: ["Scene.s.Token.x"] });
  console.log("  cleanup: flagged combatants removed once; no-scan and rejection paths keep the shape");
}

// �� 5. Executor integration: combatant created after the linked write ������

function makeCaster() {
  return { id: "c1", uuid: "Actor.c1", name: "Caster", type: "character", effects: [] };
}
function makeTokenDocument() {
  return { id: "token-1", uuid: "Scene.s.Token.token-1", name: "Caster", parent: { id: "scene-1" } };
}

{
  const caster = makeCaster();
  const effectStub = { id: "ef-summon", uuid: "Actor.c1.ActiveEffect.ef-summon", type: "sw25Effect", name: "Summon Fairy", system: {} };
  const combatCalls = [];
  const combat = {
    createEmbeddedDocuments: async (type, payload) => { combatCalls.push({ type, payload }); return [{ id: "cb-new" }]; }
  };
  let applyCount = 0;
  const created = { actor: { id: "summon-9", uuid: "Actor.summon-9", deleteCalls: 0, async delete() { this.deleteCalls += 1; } }, token: { id: "st-9", uuid: "Scene.s.Token.st-9", deleteCalls: 0, async delete() { this.deleteCalls += 1; } } };
  const env = {
    fromUuid: async uuid => (uuid === "Actor.c1" ? caster : uuid === "Scene.s.Token.token-1" ? makeTokenDocument() : { uuid: "Actor.c1.Item.spell-1", name: "Summon Fairy" }),
    createSummonedFairy: async () => created,
    applyEffect: async (actor, application) => {
      applyCount += 1;
      actor.effects.push(effectStub);
      return { ok: true, code: "applied", effectId: effectStub.id, effectUuid: effectStub.uuid };
    },
    writeLinked: async (effect, mutator) => { effect.system.linked = mutator(null); return effect.system.linked; },
    anchor: null,
    combat,
    notice: () => {}
  };
  const result = await sw25ExecuteSummonFairy({
    casterUuid: "Actor.c1",
    casterTokenUuid: "Scene.s.Token.token-1",
    sourceUuid: "Actor.source",
    spellUuid: null,
    successValue: 10
  }, { requesterId: "gm-user" }, env);
  assert.equal(result.ok, true);
  assert.equal(combatCalls.length, 1, "exactly one combatant created");
  assert.equal(combatCalls[0].type, "Combatant");
  assert.equal(combatCalls[0].payload[0].actorId, "summon-9");
  assert.equal(combatCalls[0].payload[0].tokenId, "st-9");
  assert.equal(combatCalls[0].payload[0].flags["sw25-taka"].summonSide, "players");
  assert.equal(combatCalls[0].payload[0].flags["sw25-taka"].summonEffectId, "ef-summon");
}

{
  // A combatant creation failure never rolls back the summon.
  const caster = makeCaster();
  const effectStub = { id: "ef-2", uuid: "Actor.c1.ActiveEffect.ef-2", type: "sw25Effect", name: "Summon Fairy", system: {} };
  const created = { actor: { id: "summon-8", uuid: "Actor.summon-8", deleteCalls: 0, async delete() { this.deleteCalls += 1; } }, token: { id: "st-8", uuid: "Scene.s.Token.st-8", deleteCalls: 0, async delete() { this.deleteCalls += 1; } } };
  const notices = [];
  const env = {
    fromUuid: async uuid => (uuid === "Actor.c1" ? caster : uuid === "Scene.s.Token.token-1" ? makeTokenDocument() : null),
    createSummonedFairy: async () => created,
    applyEffect: async actor => { actor.effects.push(effectStub); return { ok: true, code: "applied", effectId: "ef-2", effectUuid: effectStub.uuid }; },
    writeLinked: async (effect, mutator) => { effect.system.linked = mutator(null); },
    anchor: null,
    combat: { createEmbeddedDocuments: async () => { throw new Error("no combat possible"); } },
    notice: message => notices.push(message)
  };
  const result = await sw25ExecuteSummonFairy({
    casterUuid: "Actor.c1",
    casterTokenUuid: "Scene.s.Token.token-1",
    sourceUuid: "Actor.source",
    spellUuid: null,
    successValue: 10
  }, { requesterId: "gm-user" }, env);
  assert.equal(result.ok, true, "the summon survives a combatant failure");
  assert.equal(created.actor.deleteCalls, 0, "the summon Actor was NOT rolled back");
  assert.equal(created.token.deleteCalls, 0, "the summon token was NOT rolled back");
  assert.equal(notices.length, 1, "one notice about the side join failure");
  console.log("  executor: combatant joined with summon flags; a failure warns without rollback");
}

// �� 6. Registration sanity: the handler registry still carries the executor

{
  registerSw25EntityOperationHandler("summon-fairy", sw25ExecuteSummonFairy);
  assert.equal(getSw25EntityOperationHandler("summon-fairy"), sw25ExecuteSummonFairy);
  console.log("  registration: executor stays the summon-fairy relay handler");
}

console.log("entities-side-override.test.mjs: OK - side override, side combatants, combatant create/cleanup and executor integration assertions passed.");
