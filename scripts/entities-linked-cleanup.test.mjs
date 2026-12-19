// Sword World 2.5 - `system.linked` tokens/actors growth + 4-key cleanup
// (Phase 7 Task 1).
//
// Grows the Phase 6 `system.linked = { walls, regions }` contract additively
// to `{ walls, regions, tokens, actors }` (schema stays v1 per DEC-41) and
// extends `sw25DeleteLinkedDocuments` + `removeSw25Effect` to clean up the
// summon's world Actor + scene Token when the owning effect is removed.
// Full document UUIDs only (`Scene.x.Token.y`, `Actor.z`); the cleanup is the
// same tolerant resolve-then-delete report (`deleted`/`missing`, never
// thrown); cleanup of one effect reads ONLY that effect's `system.linked`
// (two independent summons never delete each other's documents).
//
// Harness mirrors scripts/zones-linked-cleanup.test.mjs (the Phase 6 suite
// for the same service surface).

import assert from "node:assert/strict";

// �� Minimal field mocks (record options; expose documented semantics) �������

class MockField {
  constructor(options = {}) {
    this.options = options;
  }
}

class NumberField extends MockField {}
class StringField extends MockField {}
class BooleanField extends MockField {}
class DocumentUUIDField extends MockField {}
class AnyField extends MockField {}

class SchemaField extends MockField {
  constructor(fields, options = {}) {
    super(options);
    this.fields = fields;
  }
}

class ArrayField extends MockField {
  constructor(element, options = {}) {
    super(options);
    this.element = element;
  }
}

class ObjectField extends MockField {}

class MockActiveEffectTypeDataModel {
  static defineSchema() {
    const fields = globalThis.foundry.data.fields;
    return {
      changes: new ArrayField(new SchemaField({
        key: new StringField({ required: true }),
        type: new StringField({
          required: true, blank: false, initial: "add",
          validate: MockActiveEffectTypeDataModel.#validateType
        }),
        value: new AnyField({ required: true, nullable: true, serializable: true, initial: "" }),
        phase: new StringField({ required: true, blank: false, initial: "initial" }),
        priority: new NumberField()
      }))
    };
  }

  static #validateType(type) {
    if (type.length < 3) throw new Error("must be at least three characters long");
    if (!/^custom\.-?\d+$/.test(type) && !type.split(".").every(s => /^[a-z0-9]+$/i.test(s))) {
      throw new Error("A change type must be dot-delimited alpha-numeric substrings or \"custom.{number}\"");
    }
    return true;
  }
}

// Service-side headless mock state (zones-linked-cleanup wiring).
const registeredHooks = new Map();
const linkedDocuments = new Map();
const deletedLinkedUuids = [];
let fromUuidSyncCalls = 0;

async function fireWriteHook(name, ...args) {
  let blocked = false;
  for (const listener of registeredHooks.get(name) ?? []) {
    if (await listener(...args) === false) blocked = true;
  }
  return blocked;
}

globalThis.foundry = {
  data: {
    fields: { NumberField, StringField, BooleanField, DocumentUUIDField, AnyField, SchemaField, ArrayField, ObjectField },
    ActiveEffectTypeDataModel: MockActiveEffectTypeDataModel
  },
  utils: {
    fromUuidSync(uuid) {
      fromUuidSyncCalls += 1;
      return linkedDocuments.get(uuid) ?? null;
    }
  }
};
globalThis.game = { user: { id: "gm-user", isGM: true } };
globalThis.Hooks = {
  on(name, listener) {
    const listeners = registeredHooks.get(name) ?? [];
    listeners.push(listener);
    registeredHooks.set(name, listeners);
  }
};
globalThis.ui = {
  notifications: {
    info() {}, warn() {}, error() {}
  }
};

const { SW25EffectModel, SW25_EFFECT_SCHEMA_VERSION } = await import("../module/effects/effect-model.mjs");

const {
  sw25DeleteLinkedDocuments,
  removeSw25Effect,
  initializeEffectService,
  sw25WriteSw25EffectLinked,
  isSw25EffectServiceWriteActive
} = await import("../module/effects/effect-service.mjs");

const repair = await import("../module/effects/effect-repair.mjs");
const { normalizeSw25EffectSystem } = repair;

function cleanField(field, value) {
  if (value === undefined) value = field.options.initial;
  if (value === undefined) {
    return field.options.required ? { ok: false, error: "required" } : { ok: true, value: undefined };
  }
  if (value === null) {
    return field.options.nullable
      ? { ok: true, value: null }
      : { ok: false, error: "not nullable" };
  }
  if (field instanceof StringField && field.options.blank === false && value === "") {
    return { ok: false, error: "blank" };
  }
  return { ok: true, value };
}

// �� 1. Model: `linked` grew tokens + actors (schema stays v1) ���������������

{
  assert.equal(SW25_EFFECT_SCHEMA_VERSION, 1, "the additive growth never bumps the schema version");
  const schema = SW25EffectModel.defineSchema();
  const linked = schema.linked;
  assert.ok(linked instanceof SchemaField, "linked is a SchemaField");
  assert.equal(linked.options.required, false);
  assert.equal(linked.options.nullable, true);
  assert.equal(linked.options.initial, null);

  for (const key of ["walls", "regions", "tokens", "actors"]) {
    const sub = linked.fields?.[key];
    assert.ok(sub instanceof ArrayField, `linked.${key} is an ArrayField of StringFields`);
    assert.ok(sub.element instanceof StringField, `linked.${key} elements are StringFields`);
    assert.equal(sub.options.required, false, `linked.${key} is optional`);
    assert.equal(sub.options.nullable, true, `linked.${key} is nullable`);
    assert.equal(sub.options.initial, null, `linked.${key} defaults to null`);
    assert.equal(cleanField(sub, "Actor.abc").value, "Actor.abc",
      `linked.${key} accepts a full document UUID string`);
  }

  // The full Phase 7 payload (four keys, mixed scene/world documents)
  // validates and passes through; an omitted linked still reads as null.
  const payload = {
    walls: ["Scene.s.Wall.w"],
    regions: [],
    tokens: ["Scene.s.Token.t"],
    actors: ["Actor.a"]
  };
  const cleaned = cleanField(schema.linked, payload);
  assert.equal(cleaned.ok, true, `the four-key payload validates: ${JSON.stringify(cleaned)}`);
  assert.deepEqual(cleaned.value, payload, "the linked payload passes through normalized");
  assert.equal(cleanField(schema.linked, undefined).value, null, "omitted linked normalizes to null");
  console.log("  model: linked declares walls/regions/tokens/actors, schema stays v1, omitted -> null");
}

// �� 2. Repair-layer sync: the grown payload is schema v1 data ���������������

{
  const result = normalizeSw25EffectSystem({
    schemaVersion: 1,
    family: "Summon Fairy",
    isMagical: true,
    linked: { walls: [], regions: [], tokens: ["Scene.s.Token.t"], actors: ["Actor.a"] }
  });
  assert.equal(result.issues.some(issue => issue.code === "unknown-fields"), false,
    `linked with tokens/actors must not be flagged foreign: ${JSON.stringify(result.issues)}`);
  assert.deepEqual(result.data.linked, { walls: [], regions: [], tokens: ["Scene.s.Token.t"], actors: ["Actor.a"] },
    "the four-key payload passes through normalization untouched");
  console.log("  repair: tokens/actors linked payloads are known schema v1 data");
}

// �� 3. sw25DeleteLinkedDocuments: cleanup over the four keys ���������������

/** Fake scene/world document recording its delete calls. */
function makeLinkedDocument(uuid) {
  return {
    uuid,
    deleteCalls: 0,
    async delete() {
      this.deleteCalls += 1;
      deletedLinkedUuids.push(uuid);
      return this;
    }
  };
}

{
  const wall = makeLinkedDocument("Scene.s.Wall.w");
  const region = makeLinkedDocument("Scene.s.Region.r");
  const token = makeLinkedDocument("Scene.s.Token.t");
  const actor = makeLinkedDocument("Actor.a");
  const resolved = new Map([
    [wall.uuid, wall], [region.uuid, region], [token.uuid, token], [actor.uuid, actor]
  ]);
  const env = { fromUuid: uuid => resolved.get(uuid) ?? null };
  const effect = {
    system: {
      linked: {
        walls: [wall.uuid],
        regions: [region.uuid],
        tokens: [token.uuid, "Scene.s.Token.gone"],
        actors: [actor.uuid]
      }
    }
  };
  const result = await sw25DeleteLinkedDocuments(effect, env);
  assert.deepEqual(result, {
    deleted: [wall.uuid, region.uuid, token.uuid, actor.uuid],
    missing: ["Scene.s.Token.gone"]
  });
  for (const doc of [wall, region, token, actor]) {
    assert.equal(doc.deleteCalls, 1, `${doc.uuid} deleted exactly once`);
  }
  console.log("  cleanup: one document per key deleted, the unresolvable token reported");
}

{
  const noLinked = await sw25DeleteLinkedDocuments({ system: {} }, {
    fromUuid: () => { throw new Error("the resolver must not be consulted without linked data"); }
  });
  assert.deepEqual(noLinked, { deleted: [], missing: [] });
  const nullLinked = await sw25DeleteLinkedDocuments({ system: { linked: null } }, {
    fromUuid: () => { throw new Error("the resolver must not be consulted for null linked data"); }
  });
  assert.deepEqual(nullLinked, { deleted: [], missing: [] });
  const emptyLists = await sw25DeleteLinkedDocuments(
    { system: { linked: { walls: [], regions: [], tokens: [], actors: [] } } },
    { fromUuid: () => { throw new Error("the resolver must not be consulted for empty lists"); } }
  );
  assert.deepEqual(emptyLists, { deleted: [], missing: [] });
  console.log("  no-op: absent / null / empty linked data never touches the resolver");
}

{
  const volatileToken = {
    uuid: "Scene.s.Token.volatile",
    deleteCalls: 0,
    async delete() { this.deleteCalls += 1; throw new Error("document gone"); }
  };
  const result = await sw25DeleteLinkedDocuments(
    { system: { linked: { walls: [], regions: [], tokens: [volatileToken.uuid], actors: [] } } },
    { fromUuid: () => volatileToken }
  );
  assert.deepEqual(result, { deleted: [], missing: [volatileToken.uuid] });
  assert.equal(volatileToken.deleteCalls, 1, "the delete was attempted exactly once");
  console.log("  resilience: a rejecting token delete lands in missing, never throws");
}

// �� 4. removeSw25Effect integration: removal deletes the summon's token+actor
//
// Real EffectService + real DEC-36 write guard; the default resolver
// (foundry.utils.fromUuidSync) is used, exactly like in production.

class MockLinkedEffect {
  constructor(owner, id, system = {}) {
    this.id = id;
    this.uuid = `${owner.uuid}.ActiveEffect.${id}`;
    this.type = "sw25Effect";
    this.name = system.family ?? id;
    this.disabled = false;
    this.system = {
      family: id,
      rank: 0,
      successValue: 10,
      successValueSource: "fixed",
      isMagical: false,
      durationScale: "minutes",
      initialDuration: null,
      remainingDuration: null,
      effectType: null,
      castId: null,
      effectScope: null,
      gmOnly: false,
      ...system
    };
    this.deleteCalls = 0;
  }

  async delete() {
    this.deleteCalls += 1;
    const blocked = await fireWriteHook("preDeleteActiveEffect", this, {}, game.user.id);
    if (blocked) return undefined;
    const owner = mockActors.find(actor => actor.effects.includes(this));
    if (owner) owner.effects = owner.effects.filter(effect => effect !== this);
    return this;
  }
}

class MockActor {
  constructor(id) {
    this.id = id;
    this.uuid = `Actor.${id}`;
    this.name = id;
    this.type = "character";
    this.effects = [];
  }
}

const mockActors = [];

{
  initializeEffectService();
  const actor = new MockActor("summoner");
  mockActors.push(actor);

  const token = makeLinkedDocument("Scene.s.Token.summon");
  const summonActor = makeLinkedDocument("Actor.summon");
  linkedDocuments.set(token.uuid, token);
  linkedDocuments.set(summonActor.uuid, summonActor);

  const effect = new MockLinkedEffect(actor, "summon-effect", {
    family: "Summon Fairy",
    linked: { walls: [], regions: [], tokens: [token.uuid], actors: [summonActor.uuid] }
  });
  actor.effects.push(effect);

  const result = await removeSw25Effect(actor, "summon-effect");
  assert.equal(result.ok, true, `the removal succeeds: ${JSON.stringify(result)}`);
  assert.equal(result.code, "removed");
  assert.equal(effect.deleteCalls, 1, "the effect document itself was deleted through the service");
  assert.equal(actor.effects.length, 0, "the effect is gone from the actor");
  assert.equal(token.deleteCalls, 1, "the summon token is deleted with its owner");
  assert.equal(summonActor.deleteCalls, 1, "the summon Actor is deleted with its owner");
  assert.equal(fromUuidSyncCalls, 2, "exactly the two linked UUIDs were resolved");
  console.log("  integration: removing a summon effect deletes its token + world Actor");
}

// �� 5. Independence: cleanup reads ONLY the removed effect's linked lists ���

{
  const actor = mockActors[0];
  const tokenA = makeLinkedDocument("Scene.s.Token.summon-a");
  const actorA = makeLinkedDocument("Actor.summon-a");
  const tokenB = makeLinkedDocument("Scene.s.Token.summon-b");
  const actorB = makeLinkedDocument("Actor.summon-b");
  for (const doc of [tokenA, actorA, tokenB, actorB]) linkedDocuments.set(doc.uuid, doc);

  const effectA = new MockLinkedEffect(actor, "summon-a", {
    family: "Summon Fairy",
    linked: { walls: [], regions: [], tokens: [tokenA.uuid], actors: [actorA.uuid] }
  });
  const effectB = new MockLinkedEffect(actor, "summon-b", {
    family: "Summon Fairy",
    linked: { walls: [], regions: [], tokens: [tokenB.uuid], actors: [actorB.uuid] }
  });
  actor.effects.push(effectA, effectB);

  const result = await removeSw25Effect(actor, "summon-a");
  assert.equal(result.ok, true, `removal A succeeds: ${JSON.stringify(result)}`);
  assert.equal(tokenA.deleteCalls, 1, "A's token is deleted");
  assert.equal(actorA.deleteCalls, 1, "A's Actor is deleted");
  assert.equal(tokenB.deleteCalls, 0, "B's token is untouched");
  assert.equal(actorB.deleteCalls, 0, "B's Actor is untouched");
  assert.ok(actor.effects.includes(effectB), "B's effect survives A's cleanup");
  console.log("  independence: removing effect A deletes only A's token + Actor");
}

console.log("entities-linked-cleanup.test.mjs: OK - four-key linked schema, cleanup and removal independence assertions passed.");
