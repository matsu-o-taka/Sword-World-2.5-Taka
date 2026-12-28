// Sword World 2.5 - `system.linked.items` + temporary-grant effect lifecycle
// (Phase 11a Task 7, M26).
//
// Covers module/effects/effect-model.mjs, module/effects/effect-service.mjs
// and module/effects/effect-relay.mjs:
//   1. Schema: `linked.items` is an additive optional ArrayField of full
//      document UUIDs (defaults null, schema stays v1); repair keeps the
//      linked payload as known schema v1 data.
//   2. Cleanup: sw25DeleteLinkedDocuments deletes a guarded temporary Item
//      (flags["sw25-taka"].temporaryGrant.effectId === effect.id) and REPORTS
//      every listed-but-preserved Item in `skipped` (permanent / foreign-flag
//      Items are never deleted); missing UUIDs land in `missing`.
//   3. apply with `temporaryGrants`: fake feat pack injected via env; the
//      printed feat resolves through the shared local-compendium resolver;
//      the Item is created on the target with the temporaryGrant flag and the
//      renamed instance name; the new effect links it in system.linked.items;
//      a duplicate apply skips the already-possessed grant and reports it.
//   4. Rollback: an Item write failure (throwing create, or an unresolvable
//      feat) deletes the created effect and leaves no orphan Item.
//   5. Replace path: the replaced effect's guarded Items die with it; a
//      permanent Item linked by a stale UUID survives; the new effect links
//      only its own grant.
//
// Harness mirrors scripts/entities-linked-cleanup.test.mjs (field mocks +
// write-hook guard) and scripts/effects-stacking.test.mjs (MockEffect /
// MockActor embedded-document doubles).

import assert from "node:assert/strict";

// ── Minimal field mocks (record options; expose documented semantics) ──────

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

// ── Service-side headless mock state ────────────────────────────────────────

const registeredHooks = new Map();
const linkedDocuments = new Map();
const notificationLog = [];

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
    info(message) { notificationLog.push({ kind: "info", message }); },
    warn(message) { notificationLog.push({ kind: "warn", message }); },
    error(message) { notificationLog.push({ kind: "error", message }); }
  }
};

let nextMockId = 1;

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

// ── Module imports (after the environment mock) ────────────────────────────

const { SW25EffectModel, SW25_EFFECT_SCHEMA_VERSION } = await import("../module/effects/effect-model.mjs");
const {
  applySw25Effect,
  sw25DeleteLinkedDocuments,
  SW25_LINKED_KEYS,
  initializeEffectService,
  registerSw25StackingResolver
} = await import("../module/effects/effect-service.mjs");
const { normalizeSw25EffectSystem } = await import("../module/effects/effect-repair.mjs");

initializeEffectService();

// ── 1. Schema: linked.items additive field, schema stays v1 ────────────────

console.log("=== 1. Schema: linked.items (additive optional, schema v1) ===");
{
  assert.equal(SW25_EFFECT_SCHEMA_VERSION, 1, "the additive growth never bumps the schema version");
  assert.ok(SW25_LINKED_KEYS.includes("items"), "items is an owned linked key");
  const schema = SW25EffectModel.defineSchema();
  const linked = schema.linked;
  assert.ok(linked instanceof SchemaField, "linked is a SchemaField");
  assert.equal(linked.options.initial, null, "linked defaults to null");
  const items = linked.fields?.items;
  assert.ok(items instanceof ArrayField, "linked.items is an ArrayField");
  assert.ok(items.element instanceof StringField, "linked.items elements are StringFields (full document UUIDs)");
  assert.equal(items.options.required, false, "linked.items is optional");
  assert.equal(items.options.nullable, true, "linked.items is nullable");
  assert.equal(items.options.initial, null, "linked.items defaults to null");
  assert.equal(cleanField(items, "Actor.a.Item.i").value, "Actor.a.Item.i",
    "linked.items accepts a full document UUID string");
  const payload = { walls: [], regions: [], tokens: [], actors: [], items: ["Actor.a.Item.i"] };
  assert.deepEqual(cleanField(linked, payload).value, payload, "the five-key linked payload validates");
  assert.equal(cleanField(linked, undefined).value, null, "omitted linked normalizes to null");

  // Repair layer: linked.items payloads stay known schema v1 data.
  const repaired = normalizeSw25EffectSystem({
    schemaVersion: 1,
    family: "Weapon Mastery",
    isMagical: true,
    linked: { items: ["Actor.a.Item.i"] }
  });
  assert.equal(repaired.issues.some(issue => issue.code === "unknown-fields"), false,
    `linked.items must not be flagged foreign: ${JSON.stringify(repaired.issues)}`);
  assert.deepEqual(repaired.data.linked, { items: ["Actor.a.Item.i"] });
  console.log("  model: linked.items declared (optional/nullable, default null), schema v1, repair-safe");
}

// ── Mock documents ──────────────────────────────────────────────────────────

class MockEffect {
  constructor(data) {
    this.id = data.id ?? `ef-${nextMockId++}`;
    this.owner = data.owner ?? null;
    this.uuid = `${this.owner?.uuid ?? "Actor.mock"}.ActiveEffect.${this.id}`;
    this.type = data.type ?? null;
    this.name = data.name ?? null;
    this.img = data.img ?? null;
    this.origin = data.origin ?? null;
    this.statuses = Array.isArray(data.statuses) ? [...data.statuses] : [];
    this.duration = data.duration ?? null;
    this.flags = structuredClone(data.flags ?? {});
    this.disabled = data.disabled ?? undefined;
    this.system = structuredClone(data.system ?? {});
    this.updates = [];
    this.deleted = false;
  }
  async update(changes) {
    const blocked = await fireWriteHook("preUpdateActiveEffect", this, structuredClone(changes), {}, game.user.id ?? null);
    if (blocked) return null;
    this.updates.push(structuredClone(changes));
    applyFlattened(this, changes);
    return this;
  }
  async delete() {
    const blocked = await fireWriteHook("preDeleteActiveEffect", this, {}, game.user.id ?? null);
    if (blocked) return null;
    this.deleted = true;
    if (this.owner) this.owner.effects = this.owner.effects.filter(effect => effect !== this);
    return this;
  }
}

class MockItem {
  constructor(data) {
    this.id = data.id ?? `it-${nextMockId++}`;
    this.owner = data.owner ?? null;
    this.uuid = `${this.owner?.uuid ?? "Actor.mock"}.Item.${this.id}`;
    this.name = data.name ?? "";
    this.type = data.type ?? null;
    this.system = structuredClone(data.system ?? {});
    this.flags = structuredClone(data.flags ?? {});
    this.deleted = false;
    this.deleteCalls = 0;
  }
  async delete() {
    this.deleteCalls += 1;
    this.deleted = true;
    if (this.owner) this.owner.items = this.owner.items.filter(item => item !== this);
    return this;
  }
}

class MockActor {
  constructor(id, name = id) {
    this.id = id;
    this.uuid = `Actor.${id}`;
    this.name = name;
    this.type = "character";
    this.ownership = { default: 0, "gm-user": 3 };
    this.effects = [];
    this.items = [];
    this.createCalls = [];
    this.deleteCalls = [];
    this.itemCreatePayloads = [];
    this.failItemCreate = false;
  }
  testUserPermission(user, permission) {
    const levels = { INHERIT: -1, NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 };
    const required = typeof permission === "number" ? permission : (levels[permission] ?? 0);
    const userId = user?.id ?? user?._id ?? null;
    const explicit = userId !== null ? this.ownership[userId] : undefined;
    const level = explicit ?? this.ownership.default ?? 0;
    return Number(level) >= required;
  }
  async createEmbeddedDocuments(type, dataArray) {
    const created = [];
    if (type === "Item") {
      for (const data of dataArray) {
        if (this.failItemCreate) throw new Error("item create failed (mock)");
        this.itemCreatePayloads.push(structuredClone(data));
        const item = new MockItem({ ...data, owner: this });
        this.items.push(item);
        linkedDocuments.set(item.uuid, item);
        created.push(item);
      }
      return created;
    }
    for (const data of dataArray) {
      const effect = new MockEffect({ ...data, id: `ef-${nextMockId++}`, owner: this });
      const blocked = await fireWriteHook("preCreateActiveEffect", effect, structuredClone(data), {}, game.user.id ?? null);
      if (blocked) { created.push(null); continue; }
      this.effects.push(effect);
      this.createCalls.push({ type, count: 1 });
      created.push(effect);
    }
    return created;
  }
  async deleteEmbeddedDocuments(type, ids) {
    if (type === "Item") {
      const removed = this.items.filter(item => ids.includes(item.id));
      this.items = this.items.filter(item => !ids.includes(item.id));
      removed.forEach(item => { item.deleted = true; });
      return removed;
    }
    const removed = [];
    for (const id of ids) {
      const effect = this.effects.find(candidate => candidate.id === id);
      if (effect) removed.push(effect);
    }
    this.deleteCalls.push({ type, ids: [...ids] });
    this.effects = this.effects.filter(effect => !removed.includes(effect));
    removed.forEach(effect => { effect.deleted = true; });
    return removed;
  }
}

/** Fake feat pack + document map for env-driven compendium resolution. */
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
        return structuredClone({
          _id: entry._id,
          name: entry.name,
          type: entry.type,
          system: entry.system ?? {}
        });
      }
    });
  }
  return { pack, docs };
}

const FEAT_ENTRIES = [
  { _id: "f-dodge", name: "Dodge", type: "feat", system: { sourceUrl: "https://example.test/feat:dodge", description: "DODGE-DESC" } },
  { _id: "f-wpa", name: "Weapon Proficiency A/**", type: "feat", system: { sourceUrl: "https://example.test/feat:weapon-proficiency-a", description: "WPA-DESC" } },
  { _id: "f-aimed", name: "Aimed Attack I", type: "feat", system: { sourceUrl: "https://example.test/feat:aimed-attack-i", description: "AIMED-DESC" } }
];

// ── 2. sw25DeleteLinkedDocuments: guarded item cleanup ─────────────────────

console.log("=== 2. Cleanup: guarded items die with their owner ===");

function makeLinkedDoc(uuid, flags = {}, { throwOnDelete = false } = {}) {
  return {
    uuid,
    flags,
    deleteCalls: 0,
    deleted: false,
    async delete() {
      this.deleteCalls += 1;
      if (throwOnDelete) throw new Error("item delete failed (mock)");
      this.deleted = true;
      return this;
    }
  };
}

{
  const guarded = makeLinkedDoc("Actor.a.Item.guarded", {
    "sw25-taka": {
      temporaryGrant: { effectId: "ef-owner", spellName: "Weapon Mastery", castId: "cast-1", grantId: "dodge" }
    }
  });
  const permanent = makeLinkedDoc("Actor.a.Item.permanent", {});
  const foreign = makeLinkedDoc("Actor.a.Item.foreign", {
    "sw25-taka": {
      temporaryGrant: { effectId: "ef-other", spellName: "Weapon Mastery", castId: "cast-1", grantId: "dodge" }
    }
  });
  const resolved = new Map([
    [guarded.uuid, guarded],
    [permanent.uuid, permanent],
    [foreign.uuid, foreign]
  ]);
  const env = { fromUuid: uuid => resolved.get(uuid) ?? null };
  const effect = {
    id: "ef-owner",
    system: { linked: { items: [guarded.uuid, permanent.uuid, foreign.uuid, "Actor.a.Item.gone"] } }
  };
  const result = await sw25DeleteLinkedDocuments(effect, env);
  assert.deepEqual(result.deleted, [guarded.uuid], "the guarded Item is deleted");
  assert.deepEqual(result.missing, ["Actor.a.Item.gone"], "an unresolvable UUID lands in missing");
  assert.deepEqual(result.skipped, [permanent.uuid, foreign.uuid],
    "permanent and foreign-flag Items are reported skipped (never silent)");
  assert.equal(guarded.deleteCalls, 1, "guarded Item deleted exactly once");
  assert.equal(guarded.deleted, true);
  assert.equal(permanent.deleteCalls, 0, "the permanent Item is NOT deleted");
  assert.equal(foreign.deleteCalls, 0, "a foreign-owned temporary Item is NOT deleted");
  console.log("  guarded Item deleted; permanent / foreign-flag Items skipped; missing UUID reported");
}

{
  // A failing delete on a guarded Item lands in missing (tolerant, never throws).
  const volatile = makeLinkedDoc("Actor.a.Item.volatile", {
    "sw25-taka": {
      temporaryGrant: { effectId: "ef-volatile", spellName: "Weapon Mastery", castId: "cast-v", grantId: "dodge" }
    }
  }, { throwOnDelete: true });
  const result = await sw25DeleteLinkedDocuments(
    { id: "ef-volatile", system: { linked: { items: [volatile.uuid] } } },
    { fromUuid: () => volatile }
  );
  assert.deepEqual(result, { deleted: [], missing: [volatile.uuid] });
  assert.equal(volatile.deleteCalls, 1, "the delete was attempted exactly once");
  console.log("  resilience: a rejecting guarded Item delete lands in missing, never throws");
}

{
  // Empty items list: the result keeps the historical { deleted, missing } shape.
  const empty = await sw25DeleteLinkedDocuments(
    { id: "ef-plain", system: { linked: { items: [] } } },
    { fromUuid: () => { throw new Error("the resolver must not be consulted for empty items"); } }
  );
  assert.deepEqual(empty, { deleted: [], missing: [] });
  // Effect without an id never deletes a flagged Item (guard requires owner id).
  const orphan = makeLinkedDoc("Actor.a.Item.orphan", {
    "sw25-taka": { temporaryGrant: { effectId: undefined, grantId: "dodge" } }
  });
  const noId = await sw25DeleteLinkedDocuments(
    { system: { linked: { items: [orphan.uuid] } } },
    { fromUuid: () => orphan }
  );
  assert.equal(orphan.deleteCalls, 0, "an effect without id never claims an Item");
  assert.deepEqual(noId.skipped, [orphan.uuid]);
  console.log("  empty items: historical shape kept; effect without id never deletes an Item");
}

// ── 3. apply with temporaryGrants ──────────────────────────────────────────

console.log("=== 3. apply with temporaryGrants (fake feat pack via env) ===");
{
  const caster = new MockActor("grant-caster", "Grant Caster");
  const target = new MockActor("grant-target", "Grant Target");
  const { pack, docs } = makeFeatPack(FEAT_ENTRIES);
  const env = {
    packs: [pack],
    fromUuid: async uuid => (uuid === target.uuid ? target : uuid === caster.uuid ? caster : docs.get(uuid) ?? null)
  };

  const payload = {
    family: "Weapon Mastery",
    rank: 0,
    cast: { successValue: 5 },
    castId: "cast-abc123",
    temporaryGrants: [
      { grantId: "dodge", targetActorUuid: target.uuid },
      { grantId: "weapon-proficiency-a", choice: "Swords" }
    ]
  };
  const result = await applySw25Effect(caster, payload, { env });
  assert.equal(result.ok, true, `apply with grants succeeds: ${JSON.stringify(result)}`);
  assert.ok(result.effectId, "the effect id is reported");
  assert.ok(result.temporaryGrants, "the grant report is present");
  assert.equal(result.temporaryGrants.skipped.length, 0);
  assert.equal(result.temporaryGrants.created.length, 2, "two grants created");
  assert.deepEqual(result.temporaryGrants.created.map(entry => entry.grantId), ["dodge", "weapon-proficiency-a"]);

  // Effect created on the application's actor and linked to the created items.
  const effect = caster.effects.find(candidate => candidate.id === result.effectId);
  assert.ok(effect, "the effect lives on the application's actor");
  const dodgeItem = target.items.find(item => item.flags?.["sw25-taka"]?.temporaryGrant?.grantId === "dodge");
  const wpaItem = caster.items.find(item => item.flags?.["sw25-taka"]?.temporaryGrant?.grantId === "weapon-proficiency-a");
  assert.ok(dodgeItem, "the remote target received its grant Item");
  assert.ok(wpaItem, "the caster received the default-target grant Item");
  assert.equal(dodgeItem.name, "Dodge", "the plain grant keeps its printed name");
  assert.equal(dodgeItem.type, "feat");
  assert.deepEqual(dodgeItem.system, { sourceUrl: "https://example.test/feat:dodge", description: "DODGE-DESC" },
    "the original system data is untouched");
  assert.deepEqual(dodgeItem.flags["sw25-taka"].temporaryGrant, {
    effectId: result.effectId,
    spellName: "Weapon Mastery",
    castId: "cast-abc123",
    grantId: "dodge"
  }, "plain grant flag carries no choice");
  assert.equal(wpaItem.name, "Weapon Proficiency A/Swords", "the wildcard instance is renamed with the choice");
  assert.deepEqual(wpaItem.system, { sourceUrl: "https://example.test/feat:weapon-proficiency-a", description: "WPA-DESC" });
  assert.deepEqual(wpaItem.flags["sw25-taka"].temporaryGrant, {
    effectId: result.effectId,
    spellName: "Weapon Mastery",
    castId: "cast-abc123",
    grantId: "weapon-proficiency-a",
    choice: "Swords"
  }, "wildcard flag carries the canonical choice");
  assert.deepEqual(effect.system.linked.items, [dodgeItem.uuid, wpaItem.uuid],
    "the new effect links the created Item UUIDs in order");
  assert.equal(result.temporaryGrants.created[0].itemUuid, dodgeItem.uuid);
  assert.equal(result.temporaryGrants.created[1].itemUuid, wpaItem.uuid);
  // The compendium _id is never carried into the freshly created Actor Item.
  assert.equal(caster.itemCreatePayloads.every(data => !Object.hasOwn(data, "_id")), true,
    "the created Item data carries no compendium _id");
  console.log("  effect created, Items created with flag + renamed wildcard instance, linked.items written");

  // Second identical apply: the possessed grants are skipped and reported.
  const second = await applySw25Effect(caster, payload, { env });
  assert.equal(second.ok, true, `duplicate apply succeeds: ${JSON.stringify(second)}`);
  assert.equal(second.temporaryGrants.created.length, 0, "no duplicate Items are created");
  assert.equal(second.temporaryGrants.skipped.length, 2, "both grants are reported skipped");
  assert.deepEqual(second.temporaryGrants.skipped.map(entry => entry.grantId), ["dodge", "weapon-proficiency-a"]);
  assert.equal(second.temporaryGrants.skipped.every(entry => entry.reason === "already-possessed"), true);
  assert.deepEqual([target.items.length, caster.items.length], [1, 1], "no Item was duplicated");
  const secondEffect = caster.effects.find(candidate => candidate.id === second.effectId);
  assert.ok(secondEffect, "the second effect was created");
  assert.equal(secondEffect.system.linked?.items ?? null, null,
    "nothing was created for it: no linked items written");
  console.log("  duplicate apply skipped + reported, no duplicate Items");
}

{
  // Validation rejections at the source: nothing written, no effect created.
  const probes = [
    [{ temporaryGrants: "dodge" }, "not an array"],
    [{ temporaryGrants: [{ grantId: "no-such-grant" }] }, "unknown grantId"],
    [{ temporaryGrants: [{ grantId: "weapon-proficiency-a" }] }, "wildcard without choice"],
    [{ temporaryGrants: [{ grantId: "weapon-proficiency-a", choice: "Laser Cannon" }] }, "bad choice"],
    [{ temporaryGrants: [{ grantId: "dodge", targetActorUuid: "   " }] }, "blank targetActorUuid"],
    [{ temporaryGrants: [{ grantId: "dodge", hostile: true }] }, "unknown entry field"]
  ];
  let index = 0;
  for (const [extra, label] of probes) {
    const probe = new MockActor(`invalid-actor-${index++}`);
    const result = await applySw25Effect(probe, {
      family: "Weapon Mastery",
      cast: { successValue: 1 },
      ...extra
    });
    assert.equal(result.ok, false, `${label}: rejected`);
    assert.equal(result.code, "invalid-application", `${label}: code`);
    assert.equal(probe.effects.length, 0, `${label}: no effect written`);
    assert.equal(probe.items.length, 0, `${label}: no Item written`);
  }
  console.log("  malformed / unknown / missing-choice / bad-choice payloads rejected before any write");
}

// ── 4. Apply rollback on Item write failure ────────────────────────────────

console.log("=== 4. Rollback: a failed Item write deletes the created effect ===");
{
  const actor = new MockActor("rollback-actor", "Rollback Actor");
  actor.failItemCreate = true;
  const { pack, docs } = makeFeatPack(FEAT_ENTRIES);
  const env = {
    packs: [pack],
    fromUuid: async uuid => (uuid === actor.uuid ? actor : docs.get(uuid) ?? null)
  };
  const result = await applySw25Effect(actor, {
    family: "Weapon Mastery",
    cast: { successValue: 4 },
    temporaryGrants: [{ grantId: "dodge" }]
  }, { env });
  assert.equal(result.ok, false, "the apply fails when the Item write fails");
  assert.equal(result.code, "temporary-grant-write-failed");
  assert.match(result.error, /Dodge/, "the error names the grant that failed");
  assert.equal(actor.effects.length, 0, "the created effect was rolled back");
  assert.equal(actor.items.length, 0, "no orphan Item exists");
  assert.ok(
    actor.deleteCalls.some(call => call.type === "ActiveEffect" && call.ids.length === 1),
    "the created effect deletion was requested through deleteEmbeddedDocuments"
  );
  console.log("  throwing Item create: created effect deleted, temporary-grant-write-failed, no orphan");
}

{
  // An unresolvable feat fails the same way (no effect without its grant).
  const actor = new MockActor("rollback-unresolved", "Rollback Unresolved");
  const result = await applySw25Effect(actor, {
    family: "Weapon Mastery",
    cast: { successValue: 4 },
    temporaryGrants: [{ grantId: "aimed-attack-i" }]
  }, { env: { packs: [] } });
  assert.equal(result.ok, false);
  assert.equal(result.code, "temporary-grant-write-failed");
  assert.match(result.error, /Aimed Attack I/, "the not-found error names the feat");
  assert.equal(actor.effects.length, 0, "the created effect was rolled back");
  assert.equal(actor.items.length, 0);
  console.log("  unresolvable feat: error names the feat, created effect rolled back");
}

// ── 5. Replace path: guarded cleanup, permanent stale link survives ────────

console.log("=== 5. Replace path: old guarded Items die, permanent stale link survives ===");
{
  const actor = new MockActor("replace-actor", "Replace Actor");
  const { pack, docs } = makeFeatPack(FEAT_ENTRIES);
  const env = {
    packs: [pack],
    fromUuid: async uuid => (uuid === actor.uuid ? actor : docs.get(uuid) ?? null)
  };

  const first = await applySw25Effect(actor, {
    family: "Weapon Mastery",
    cast: { successValue: 3 },
    temporaryGrants: [{ grantId: "dodge" }]
  }, { env });
  assert.equal(first.ok, true, `first apply: ${JSON.stringify(first)}`);
  const oldEffect = actor.effects.find(candidate => candidate.id === first.effectId);
  const oldItem = actor.items.find(item => item.flags?.["sw25-taka"]?.temporaryGrant?.effectId === first.effectId);
  assert.ok(oldEffect && oldItem, "old effect + guarded Item exist");

  // A permanent feat linked by a stale UUID on the old effect.
  const permanent = new MockItem({
    id: "perm-hawk-eye",
    owner: actor,
    name: "Hawk Eye",
    type: "feat",
    system: { sourceUrl: "https://example.test/feat:hawk-eye" }
  });
  actor.items.push(permanent);
  linkedDocuments.set(permanent.uuid, permanent);
  oldEffect.system.linked = {
    ...(oldEffect.system.linked ?? {}),
    items: [...(oldEffect.system.linked?.items ?? []), permanent.uuid]
  };

  registerSw25StackingResolver(({ application, existing }) => (
    application.family === "Weapon Mastery" && existing.length > 0
      ? { outcome: "replace", replaceIds: existing.map(effect => effect.id) }
      : { outcome: "accumulate" }
  ));
  const second = await applySw25Effect(actor, {
    family: "Weapon Mastery",
    cast: { successValue: 6 },
    temporaryGrants: [{ grantId: "aimed-attack-i" }]
  }, { env });
  registerSw25StackingResolver(null);

  assert.equal(second.ok, true, `replace apply: ${JSON.stringify(second)}`);
  assert.ok(second.replacedIds.includes(first.effectId), "the old effect was replaced");
  assert.equal(actor.effects.some(effect => effect.id === first.effectId), false, "old effect removed");
  assert.equal(oldItem.deleted, true, "the replaced effect's guarded Item was deleted");
  assert.equal(actor.items.includes(oldItem), false, "the guarded Item left the actor");
  assert.equal(permanent.deleted, false, "the permanent Item was NOT deleted");
  assert.equal(permanent.deleteCalls, 0, "the permanent Item survived untouched");
  assert.equal(actor.items.includes(permanent), true, "the permanent Item is still on the actor");

  const newEffect = actor.effects.find(candidate => candidate.id === second.effectId);
  assert.ok(newEffect, "the replacing effect exists");
  const newItem = actor.items.find(item => item.flags?.["sw25-taka"]?.temporaryGrant?.effectId === second.effectId);
  assert.ok(newItem, "the replacing effect's grant Item exists");
  assert.equal(newItem.name, "Aimed Attack I");
  assert.deepEqual(newEffect.system.linked.items, [newItem.uuid],
    "the new effect links only its own grant Item");
  assert.equal(actor.items.length, 2, "permanent + new grant, nothing else");
  console.log("  old guarded Item deleted with replaced effect; permanent stale-linked Item survived");
}

console.log("effects-linked-items.test.mjs: OK - linked.items schema, guarded cleanup, grant lifecycle and replace assertions passed.");
