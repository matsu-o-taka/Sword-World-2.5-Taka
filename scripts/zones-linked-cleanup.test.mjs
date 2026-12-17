// Sword World 2.5 - `system.linked` schema field + linked-document cleanup
// (Phase 6 zones/barriers, Task 4).
//
// Pins the additive `system.linked` field on the sw25Effect data model
// (nullable SchemaField { walls, regions } of full document UUIDs, schema
// stays v1 per DEC-41) and the cleanup mechanism that deletes the scene
// documents an effect OWNS when the effect is removed:
//   - sw25DeleteLinkedDocuments(effect, env): resolves each stored UUID with
//     the env-injectable `fromUuid` (default `foundry.utils.fromUuidSync`,
//     official v14 API), deletes every resolved document and reports BOTH
//     arrays (deleted / missing) — nothing is skipped silently and an
//     already-deleted document never throws.
//   - removeSw25Effect calls the cleanup AFTER the effect deletion succeeded
//     (the DEC-36 single authorized delete choke point; manual GM removal,
//     the combat-end purge and duration expiry all flow through it).
//
// The model section mirrors scripts/effects-effect-model.test.mjs (schema
// structure + documented v14 field-option semantics); the service section
// mirrors scripts/wordbreak-effect-service.test.mjs (headless Actor/ActiveEffect
// mocks around the REAL EffectService write path).

import assert from "node:assert/strict";

// ── Minimal field mocks (record options; expose documented semantics) ───────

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

// Mirrors the real ActiveEffectTypeDataModel.defineSchema (verified in the
// installed v14 client source: common/data/active-effect.mjs).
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

  /** Mirrors the real #validateType contract for change type strings. */
  static #validateType(type) {
    if (type.length < 3) throw new Error("must be at least three characters long");
    if (!/^custom\.-?\d+$/.test(type) && !type.split(".").every(s => /^[a-z0-9]+$/i.test(s))) {
      throw new Error("A change type must be dot-delimited alpha-numeric substrings or \"custom.{number}\"");
    }
    return true;
  }
}

// Service-side headless mock state (wordbreak wiring; only the pieces the
// removal path touches: GM gate, write-guard hooks, notifications, resolver).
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

// ── Import under test (after the global mock is in place) ───────────────────

const {
  SW25EffectModel,
  SW25_EFFECT_SCHEMA_VERSION
} = await import("../module/effects/effect-model.mjs");

const {
  sw25DeleteLinkedDocuments,
  removeSw25Effect,
  initializeEffectService,
  sw25WriteSw25EffectLinked,
  isSw25EffectServiceWriteActive
} = await import("../module/effects/effect-service.mjs");

const repair = await import("../module/effects/effect-repair.mjs");
const { normalizeSw25EffectSystem } = repair;

/**
 * Apply the documented v14 field-option semantics for the option subset used
 * by this schema: initial, nullable, required, min, blank. Returns
 * { ok, value } or { ok: false, error }.
 */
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

// ── 1. Model: the additive `linked` SchemaField (schema stays v1) ───────────

{
  // DEC-41: the additive field must NOT bump the schema version.
  assert.equal(SW25_EFFECT_SCHEMA_VERSION, 1);
  assert.equal(SW25EffectModel.defineSchema().schemaVersion.options.initial, 1);
}

{
  const schema = SW25EffectModel.defineSchema();
  const linked = schema.linked;
  assert.ok(linked instanceof SchemaField, "linked is a SchemaField");
  assert.equal(linked.options.required, false, "linked is optional (ordinary effects have none)");
  assert.equal(linked.options.nullable, true, "linked is nullable");
  assert.equal(linked.options.initial, null, "omitted linked normalizes to null");

  for (const key of ["walls", "regions"]) {
    const sub = linked.fields?.[key];
    assert.ok(sub instanceof ArrayField, `linked.${key} is an ArrayField of StringFields`);
    assert.ok(sub.element instanceof StringField, `linked.${key} elements are StringFields`);
    assert.equal(sub.options.required, false, `linked.${key} is optional`);
    assert.equal(sub.options.nullable, true, `linked.${key} is nullable`);
    assert.equal(sub.options.initial, null, `linked.${key} defaults to null`);
    assert.equal(cleanField(sub, "Scene.x.Wall.abc").value, "Scene.x.Wall.abc",
      `linked.${key} accepts a full document UUID string`);
  }
}

{
  // The brief payload validates and normalizes: walls carry full document
  // UUIDs (never bare ids), regions may be an empty list.
  const schema = SW25EffectModel.defineSchema();
  const payload = { walls: ["Scene.x.Wall.abc"], regions: [] };
  const cleaned = cleanField(schema.linked, payload);
  assert.equal(cleaned.ok, true);
  assert.deepEqual(cleaned.value, payload, "the linked payload passes through normalized");
}

// ── 2. Repair-layer sync: `linked` is schema v1 data, never foreign ─────────

{
  // A payload carrying system.linked must not be flagged as foreign data
  // (review:unknown-fields) by the repair layer: the SCHEMA_V1_KEYS set stays
  // in sync with the model (the restriction-field precedent, Phase 5 T1).
  const result = normalizeSw25EffectSystem({
    schemaVersion: 1,
    family: "Blade Barrier",
    isMagical: false,
    linked: { walls: ["Scene.x.Wall.abc"], regions: [] }
  });
  assert.equal(result.issues.some(issue => issue.code === "unknown-fields"), false,
    `linked must be a known schema v1 key: ${JSON.stringify(result.issues)}`);
  assert.deepEqual(result.data.linked, { walls: ["Scene.x.Wall.abc"], regions: [] },
    "the linked payload is kept intact by normalization");
}

// ── 3. sw25DeleteLinkedDocuments: env-injected resolver, exact report ───────

/** Fake scene document recording its delete calls. */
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
  // Fake resolver: two of the three UUIDs resolve; one is missing (already
  // deleted by hand). The two hits are deleted EXACTLY once each and both
  // arrays are reported — nothing skipped silently, nothing thrown.
  const wallA = makeLinkedDocument("Scene.abc.Wall.wall-a");
  const wallB = makeLinkedDocument("Scene.abc.Wall.wall-b");
  const resolved = new Map([
    ["Scene.abc.Wall.wall-a", wallA],
    ["Scene.abc.Wall.wall-b", wallB]
  ]);
  const env = { fromUuid: uuid => resolved.get(uuid) ?? null };
  const effect = {
    system: { linked: { walls: ["Scene.abc.Wall.wall-a", "Scene.abc.Wall.wall-b"], regions: ["Scene.abc.Region.region-missing"] } }
  };
  const result = await sw25DeleteLinkedDocuments(effect, env);
  assert.deepEqual(result, {
    deleted: ["Scene.abc.Wall.wall-a", "Scene.abc.Wall.wall-b"],
    missing: ["Scene.abc.Region.region-missing"]
  });
  assert.equal(wallA.deleteCalls, 1, "wall-a is deleted exactly once");
  assert.equal(wallB.deleteCalls, 1, "wall-b is deleted exactly once");
  assert.deepEqual(deletedLinkedUuids, ["Scene.abc.Wall.wall-a", "Scene.abc.Wall.wall-b"],
    "exactly the two resolved documents were deleted");
  console.log("  cleanup: 2 resolved walls deleted, the missing region reported, nothing thrown");
}

{
  // No linked field at all: strict no-op with empty arrays and NO resolver
  // traffic.
  const noLinked = await sw25DeleteLinkedDocuments({ system: {} }, {
    fromUuid: () => { throw new Error("the resolver must not be consulted without linked data"); }
  });
  assert.deepEqual(noLinked, { deleted: [], missing: [] });
  const nullLinked = await sw25DeleteLinkedDocuments({ system: { linked: null } }, {
    fromUuid: () => { throw new Error("the resolver must not be consulted for null linked data"); }
  });
  assert.deepEqual(nullLinked, { deleted: [], missing: [] });
  const emptyLists = await sw25DeleteLinkedDocuments(
    { system: { linked: { walls: [], regions: [] } } },
    { fromUuid: () => { throw new Error("the resolver must not be consulted for empty lists"); } }
  );
  assert.deepEqual(emptyLists, { deleted: [], missing: [] });
  console.log("  no-op: absent / null / empty linked data never touches the resolver");
}

{
  // A document whose delete() rejects (e.g. lost a race with a manual delete)
  // is reported as missing — the cleanup never throws past its contract.
  const volatileWall = {
    uuid: "Scene.abc.Wall.volatile",
    deleteCalls: 0,
    async delete() { this.deleteCalls += 1; throw new Error("document gone"); }
  };
  const env = { fromUuid: () => volatileWall };
  const result = await sw25DeleteLinkedDocuments(
    { system: { linked: { walls: ["Scene.abc.Wall.volatile"], regions: [] } } },
    env
  );
  assert.deepEqual(result, { deleted: [], missing: ["Scene.abc.Wall.volatile"] });
  assert.equal(volatileWall.deleteCalls, 1, "the delete was attempted exactly once");
  console.log("  resilience: a rejecting delete lands in missing, never throws");
}

// ── 4. removeSw25Effect integration: removal triggers the cleanup ───────────
//
// Real EffectService + real DEC-36 write guard (registered through
// initializeEffectService); headless Actor/ActiveEffect doubles. The default
// resolver (foundry.utils.fromUuidSync) is used, exactly like in production.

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
  const actor = new MockActor("barrier-target");
  mockActors.push(actor);

  const wallA = makeLinkedDocument("Scene.abc.Wall.barrier-a");
  const wallB = makeLinkedDocument("Scene.abc.Wall.barrier-b");
  linkedDocuments.set(wallA.uuid, wallA);
  linkedDocuments.set(wallB.uuid, wallB);

  const effect = new MockLinkedEffect(actor, "barrier-effect", {
    family: "Blade Barrier",
    linked: { walls: [wallA.uuid, wallB.uuid], regions: [] }
  });
  actor.effects.push(effect);

  const result = await removeSw25Effect(actor, "barrier-effect");
  assert.equal(result.ok, true, `the removal succeeds: ${JSON.stringify(result)}`);
  assert.equal(result.code, "removed");
  assert.equal(effect.deleteCalls, 1, "the effect document itself was deleted through the service");
  assert.equal(actor.effects.length, 0, "the effect is gone from the actor");
  assert.equal(wallA.deleteCalls, 1, "linked wall A is deleted with its owner");
  assert.equal(wallB.deleteCalls, 1, "linked wall B is deleted with its owner");
  assert.deepEqual(deletedLinkedUuids.slice(-2), [wallA.uuid, wallB.uuid],
    "the cleanup ran through the default fromUuidSync resolver");
  assert.equal(fromUuidSyncCalls, 2, "exactly the two linked UUIDs were resolved");
  console.log("  integration: removing an effect with linked walls deletes the walls through the default resolver");
}

{
  // Effects WITHOUT linked data: the removal stays a strict no-op for the
  // resolver (no behavior change for ordinary effects).
  const actor = mockActors[0];
  const before = fromUuidSyncCalls;
  const effect = new MockLinkedEffect(actor, "plain-effect", { family: "Protection" });
  actor.effects.push(effect);
  const result = await removeSw25Effect(actor, "plain-effect");
  assert.equal(result.ok, true);
  assert.equal(result.code, "removed");
  assert.equal(actor.effects.length, 0);
  assert.equal(fromUuidSyncCalls, before, "no resolver traffic without linked data");
  console.log("  integration: removing an effect without linked data performs no cleanup");
}

{
  // Task 12G (M-1): the cleanup result is no longer discarded by
  // removeSw25Effect — a failed wall cleanup (a linked UUID that no longer
  // resolves: already deleted by hand, the benign missing case) warns,
  // naming the effect and the missing UUIDs; a FULL success stays silent.
  const actor = new MockActor("warn-caster");
  mockActors.push(actor);
  const liveWall = makeLinkedDocument("Scene.abc.Wall.warn-live");
  const goneWall = "Scene.abc.Wall.warn-gone"; // deliberately never resolvable
  linkedDocuments.set(liveWall.uuid, liveWall);

  const recordedWarns = [];
  const originalWarn = console.warn;
  console.warn = (...parts) => recordedWarns.push(parts.map(String).join(" "));
  try {
    const effect = new MockLinkedEffect(actor, "warn-effect", {
      family: "Blade Barrier",
      linked: { walls: [liveWall.uuid, goneWall], regions: [] }
    });
    actor.effects.push(effect);

    const result = await removeSw25Effect(actor, "warn-effect");
    assert.equal(result.ok, true, "the removal itself still succeeds");
    assert.equal(result.code, "removed");
    assert.equal(liveWall.deleteCalls, 1, "the surviving linked wall is still deleted");
    assert.equal(recordedWarns.length, 1, `exactly one warning for the missing linked document: ${JSON.stringify(recordedWarns)}`);
    assert.ok(recordedWarns[0].includes("Blade Barrier"), `the warning names the effect: ${recordedWarns[0]}`);
    assert.ok(recordedWarns[0].includes(goneWall), "the warning names the missing UUID");
    assert.ok(!recordedWarns[0].includes(liveWall.uuid), "the deleted UUID is not reported as missing");
  } finally {
    console.warn = originalWarn;
  }

  // Full success stays silent: a cleanup whose every UUID resolves emits
  // no warning at all.
  const cleanWall = makeLinkedDocument("Scene.abc.Wall.warn-clean");
  linkedDocuments.set(cleanWall.uuid, cleanWall);
  const silentWarns = [];
  console.warn = (...parts) => silentWarns.push(parts.map(String).join(" "));
  try {
    const cleanEffect = new MockLinkedEffect(actor, "clean-effect", {
      family: "Protection",
      linked: { walls: [cleanWall.uuid], regions: [] }
    });
    actor.effects.push(cleanEffect);

    const cleanResult = await removeSw25Effect(actor, "clean-effect");
    assert.equal(cleanResult.ok, true);
    assert.equal(cleanWall.deleteCalls, 1, "the linked wall was deleted");
    assert.equal(silentWarns.length, 0, `a full success stays silent: ${JSON.stringify(silentWarns)}`);
  } finally {
    console.warn = originalWarn;
  }
  console.log("  Task 12G (M-1): a missing linked document warns (effect + UUID named); a full success stays silent");
}

// ── 5. sw25WriteSw25EffectLinked: the service-owned linked write path (12F) ──
//
// Task 12F (F2 live finding): the Phase 6 services' `system.linked`
// bookkeeping writes are service-owned writes through the same module-private
// authorization window as apply/remove/toggle/refresh (DEC-36) — any DIRECT
// effect.update of an sw25Effect outside the window is cancelled live by the
// write guard.

/** Fake sw25Effect recording its update calls (dotted-path apply like a doc). */
function makeLinkedWriteEffect(currentLinked) {
  const calls = { update: [], inServiceWindow: [] };
  const effect = {
    id: "linked-write-effect",
    type: "sw25Effect",
    system: { linked: currentLinked ?? null }
  };
  effect.update = async (data) => {
    calls.inServiceWindow.push(isSw25EffectServiceWriteActive());
    calls.update.push(data);
    for (const [key, value] of Object.entries(data)) {
      const parts = key.split(".");
      let target = effect;
      for (const part of parts.slice(0, -1)) {
        if (target[part] === null || target[part] === undefined) target[part] = {};
        target = target[part];
      }
      target[parts[parts.length - 1]] = value;
    }
    return effect;
  };
  return { effect, calls };
}

{
  // The default path: the mutator receives the CURRENT system.linked (null =
  // the model initial), the write carries exactly { "system.linked": next },
  // and the service window is open during the awaited write, closed after.
  const { effect, calls } = makeLinkedWriteEffect(null);
  const received = [];
  const result = await sw25WriteSw25EffectLinked(effect, (currentLinked) => {
    received.push(currentLinked);
    const walls = Array.isArray(currentLinked?.walls) ? [...currentLinked.walls] : [];
    walls.push("Scene.abc.Wall.pushed");
    return { ...(currentLinked ?? {}), walls };
  });
  assert.deepEqual(received, [null], "the mutator receives the current linked (null = the model initial)");
  assert.deepEqual(result, { linked: { walls: ["Scene.abc.Wall.pushed"] }, updated: true });
  assert.deepEqual(calls.update, [{ "system.linked": { walls: ["Scene.abc.Wall.pushed"] } }]);
  assert.deepEqual(calls.inServiceWindow, [true], "the write ran inside the EffectService authorization window");
  assert.equal(isSw25EffectServiceWriteActive(), false, "the window closed when the write settled");
  assert.deepEqual(effect.system.linked.walls, ["Scene.abc.Wall.pushed"]);
  console.log("  linked write: mutator computes next from the current (null initial), one service-owned { system.linked } write inside the window");
}

{
  // The whole-object replacement convention (Task 5 d1): sibling lists ride
  // along — only the mutator's next value is written, wholesale.
  const { effect, calls } = makeLinkedWriteEffect({ walls: ["Scene.abc.Wall.kept"], regions: ["Scene.abc.Region.kept"] });
  const result = await sw25WriteSw25EffectLinked(effect, (currentLinked) => ({
    ...currentLinked,
    walls: [...currentLinked.walls, "Scene.abc.Wall.another"]
  }));
  assert.deepEqual(result, {
    linked: { walls: ["Scene.abc.Wall.kept", "Scene.abc.Wall.another"], regions: ["Scene.abc.Region.kept"] },
    updated: true
  });
  assert.deepEqual(calls.update[0]["system.linked"].regions, ["Scene.abc.Region.kept"]);
  console.log("  whole-object convention: the mutator's next value replaces system.linked wholesale, sibling lists preserved");
}

{
  // Returning undefined = nothing to write (the blast stale-link tolerance):
  // no update call, the current linked reported, updated false.
  const { effect, calls } = makeLinkedWriteEffect({ walls: ["Scene.abc.Wall.other"], regions: [] });
  const result = await sw25WriteSw25EffectLinked(effect, (currentLinked) => {
    const filtered = currentLinked.walls.filter((uuid) => uuid !== "Scene.abc.Wall.gone");
    return filtered.length === currentLinked.walls.length ? undefined : { ...currentLinked, walls: filtered };
  });
  assert.deepEqual(result, { linked: { walls: ["Scene.abc.Wall.other"], regions: [] }, updated: false });
  assert.equal(calls.update.length, 0, "no write when the mutator returns undefined");
  console.log("  no-change: a mutator returning undefined writes nothing and reports the current linked");
}

{
  // A non-sw25Effect document is never written (no throw, no mutator call).
  const foreign = {
    id: "foreign",
    type: "condition",
    system: { linked: { walls: [] } },
    update: async () => { throw new Error("a non-sw25Effect document must never be written"); }
  };
  let mutatorCalled = false;
  const result = await sw25WriteSw25EffectLinked(foreign, () => { mutatorCalled = true; return {}; });
  assert.deepEqual(result, { linked: null, updated: false });
  assert.equal(mutatorCalled, false, "the mutator is not consulted for non-sw25Effect documents");
  console.log("  guard: a non-sw25Effect document returns { linked: null, updated: false } without writing");
}

{
  // A throwing mutator is the caller's bug (throw-before-mutation taxonomy):
  // it propagates, nothing is written, and the window still closes (finally).
  const { effect, calls } = makeLinkedWriteEffect(null);
  await assert.rejects(
    () => sw25WriteSw25EffectLinked(effect, () => { throw new Error("caller bug"); }),
    /caller bug/
  );
  assert.equal(calls.update.length, 0, "no write happened before the mutator failure");
  assert.equal(isSw25EffectServiceWriteActive(), false, "the window closes even on a mutator failure");
  console.log("  throw-before-mutation: a mutator failure propagates, writes nothing, window closed");
}

{
  // The env.write seam (the established env pattern): the injected executor
  // replaces effect.update and runs INSIDE the service window.
  const bareEffect = {
    id: "seam-effect",
    type: "sw25Effect",
    system: { linked: null },
    update: async () => { throw new Error("effect.update must not run when env.write is injected"); }
  };
  const written = [];
  const result = await sw25WriteSw25EffectLinked(
    bareEffect,
    () => ({ walls: ["Scene.abc.Wall.via-seam"] }),
    { write: async (data) => { written.push({ data, inWindow: isSw25EffectServiceWriteActive() }); } }
  );
  assert.deepEqual(written, [{ data: { "system.linked": { walls: ["Scene.abc.Wall.via-seam"] } }, inWindow: true }]);
  assert.equal(result.updated, true);
  console.log("  env.write seam: the injected executor runs inside the service window instead of effect.update");
}

console.log("zones-linked-cleanup.test.mjs: all linked-schema + cleanup assertions passed.");
