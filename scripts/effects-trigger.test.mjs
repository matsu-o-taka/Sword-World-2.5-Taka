// Sword World 2.5 - Trigger/response engine suite (Phase 4, M14/M15).
//
// Plan: docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md,
// Phase 4. This suite grows with the phase; its sections mirror the phase
// tasks:
//   1. Vocabulary (T1) - module/effects/trigger-engine.mjs: the closed
//      event/kind vocabularies plus their lossless canonicalization helpers.
//      This module is the drift anchor imported by the repair layer,
//      EffectService, the schema documentation and (later) the consumers.
//   2. Data layer (T1) - the additive optional `system.trigger` field of the
//      sw25Effect subtype: repair normalizer (DEC-41: lossless fixes are
//      auto-fixed, ambiguous data is KEPT and reported) and the EffectService
//      apply-path contract (rejection at the source, canonical persisted
//      shape). The schema field itself is exercised through the normalizer;
//      the relay whitelist transport lives in effects-relay.test.mjs, which
//      owns the relay harness.
//   3+. Engine behavior (T2/T3) and cast integration (T4) are appended as the
//      phase progresses.
//
// Event vocabulary (ledger ruling 1): `damageTaken` and `attackTargeted` are
// the plan's damage-time events; `turnEnd` covers the verified over-time
// texts that key on the TARGET's turn end (Blade Barrier CR II p. 132,
// Raging Earth CR I p. 227) alongside the plan's `roundEnd`.
//
// Provenance discipline (plan Global Constraints): only `rule-validated`
// bindings may drive behavior. This suite never asserts any catalog binding
// review state; the curated cast integration (T4) proves each promoted spell
// separately against its PDF citation.

import assert from "node:assert/strict";

// ── Global mock (before any import of the effect module graph) ──────────────
// Foundry data stubs mirror effects-condition-lifecycle.test.mjs; the
// game/ui/Hooks surfaces mirror effects-unified-duration.test.mjs (the
// service write path needs the preCreate hook emulation and notifications).

globalThis.foundry = {
  data: {
    ActiveEffectTypeDataModel: class ActiveEffectTypeDataModelStub {},
    fields: {
      NumberField: class { constructor(options = {}) { this.options = options; } },
      StringField: class { constructor(options = {}) { this.options = options; } },
      BooleanField: class { constructor(options = {}) { this.options = options; } },
      DocumentUUIDField: class { constructor(options = {}) { this.options = options; } },
      SchemaField: class {
        constructor(fields, options = {}) { this.fields = fields; this.options = options; }
      },
      ArrayField: class {
        constructor(element, options = {}) { this.element = element; this.options = options; }
      },
      ObjectField: class { constructor(options = {}) { this.options = options; } },
      AnyField: class { constructor(options = {}) { this.options = options; } }
    }
  },
  utils: { escapeHtml: value => String(value), randomID: () => "trigger-test-id" }
};

const registeredHooks = new Map();
const notifications = [];
const mockActors = [];

globalThis.game = {
  user: { isGM: false, id: "player-1" },
  users: {
    get() { return null; },
    filter() { return []; },
    get activeGM() { return null; }
  },
  socket: { async emit() {}, on() {} },
  actors: { get contents() { return [...mockActors]; } }
};

async function fireWriteHook(name, ...args) {
  let blocked = false;
  for (const listener of registeredHooks.get(name) ?? []) {
    const result = await listener(...args);
    if (result === false) blocked = true;
  }
  return blocked;
}

globalThis.Hooks = {
  on(name, fn) {
    const list = registeredHooks.get(name) ?? [];
    list.push(fn);
    registeredHooks.set(name, list);
  }
};

globalThis.ui = {
  notifications: {
    warn(message) { notifications.push({ kind: "warn", message }); },
    info(message) { notifications.push({ kind: "info", message }); },
    error(message) { notifications.push({ kind: "error", message }); }
  }
};

// ── Mock effect / actor documents (mirrors effects-unified-duration.test.mjs) ──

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

class MockEffect {
  constructor(data) {
    this.id = data.id ?? `ef-${nextMockId++}`;
    this.uuid = `ActiveEffect.${this.id}`;
    this.type = data.type ?? null;
    this.name = data.name ?? null;
    this.img = data.img ?? null;
    this.origin = data.origin ?? null;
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
    const owner = mockActors.find(actor => actor.effects.includes(this));
    if (owner) owner.effects = owner.effects.filter(effect => effect !== this);
    return this;
  }
}

class MockActor {
  constructor(id, name, type = "character") {
    this.id = id;
    this.uuid = `Actor.${id}`;
    this.name = name;
    this.type = type;
    this.effects = [];
    this.createCalls = [];
    mockActors.push(this);
  }
  async createEmbeddedDocuments(type, dataArray) {
    const created = [];
    for (const data of dataArray) {
      const effect = new MockEffect({ ...data, id: `ef-${nextMockId++}` });
      const blocked = await fireWriteHook("preCreateActiveEffect", effect, structuredClone(data), {}, game.user.id ?? null);
      if (blocked) { created.push(null); continue; }
      this.effects.push(effect);
      this.createCalls.push({ type, count: 1 });
      created.push(effect);
    }
    return created;
  }
  async deleteEmbeddedDocuments(type, ids) {
    const removed = [];
    for (const id of ids) {
      const effect = this.effects.find(candidate => candidate.id === id);
      if (effect) removed.push(effect);
    }
    this.effects = this.effects.filter(effect => !removed.includes(effect));
    removed.forEach(effect => { effect.deleted = true; });
    return removed;
  }
}

function setGm() {
  game.user.isGM = true;
  game.user.id = "gm-user";
}

// ── Module imports (after the environment mock) ─────────────────────────────

const service = await import("../module/effects/effect-service.mjs");
const { normalizeSw25EffectSystem } = await import("../module/effects/effect-repair.mjs");
const {
  SW25_TRIGGER_EVENTS,
  SW25_TRIGGER_KINDS,
  SW25_TRIGGER_KEYS,
  normalizeSw25TriggerEvent,
  normalizeSw25TriggerKind,
  canonicalSw25TriggerDamageType
} = await import("../module/effects/trigger-engine.mjs");

const codes = result => result.issues.map(issue => `${issue.severity}:${issue.code}`);

// A canonical v1 system payload without a trigger (mirrors the effects-schema
// suite's VALID payload).
const BASE = {
  schemaVersion: 1,
  family: "protection",
  rank: 2,
  successValue: 12,
  initialDuration: 18,
  remainingDuration: 17,
  casterUUID: "Actor.abcd1234efgh5678",
  effectType: "buff",
  isMagical: false,
  changes: [{ key: "system.hp.max", type: "add", value: 5, phase: "initial", priority: 1 }]
};

// The canonical nine-key persisted shape. Key order matches the canonical
// write order (the normalizer compares JSON strings to derive `changed`).
const CANONICAL_TRIGGER = {
  event: "damageTaken",
  kind: "reduce",
  amount: 3,
  damageTypes: ["physical"],
  sourceTypes: ["barbarous", "undead"],
  excludedEffectTypes: null,
  uses: 2,
  skipIfNoActions: null,
  castingClassId: null
};

// ── 1. Vocabulary (T1) ──────────────────────────────────────────────────────

console.log("=== Trigger engine: closed event/kind vocabularies ===");

{
  // Ledger ruling 1: the shipped vocabulary. `attackTargeted` is declared
  // only (no consumer, no rule-validated spell drives it in Phase 4).
  assert.deepEqual(SW25_TRIGGER_EVENTS, ["damageTaken", "attackTargeted", "roundEnd", "turnEnd"]);
  assert.equal(new Set(SW25_TRIGGER_EVENTS).size, 4);
  assert.deepEqual(SW25_TRIGGER_KINDS, ["reduce", "immunity", "absorb", "reflect", "heal", "damage"]);
  assert.equal(new Set(SW25_TRIGGER_KINDS).size, 6);
  assert.deepEqual(SW25_TRIGGER_KEYS, [
    "event", "kind", "amount", "damageTypes", "sourceTypes", "excludedEffectTypes", "uses",
    "skipIfNoActions", "castingClassId"
  ]);

  // Lossless canonicalization: trim + case-insensitive lookup, never guessing.
  assert.equal(normalizeSw25TriggerEvent(" damageTaken "), "damageTaken");
  assert.equal(normalizeSw25TriggerEvent("damagetaken"), "damageTaken");
  assert.equal(normalizeSw25TriggerEvent("DAMAGETAKEN"), "damageTaken");
  assert.equal(normalizeSw25TriggerEvent("turnend"), "turnEnd");
  assert.equal(normalizeSw25TriggerEvent("ROUNDEND"), "roundEnd");
  assert.equal(normalizeSw25TriggerEvent("attacktargeted"), "attackTargeted");
  assert.equal(normalizeSw25TriggerEvent("phaseShift"), null);
  assert.equal(normalizeSw25TriggerEvent(""), null);
  assert.equal(normalizeSw25TriggerEvent("   "), null);
  assert.equal(normalizeSw25TriggerEvent(null), null);
  assert.equal(normalizeSw25TriggerEvent(undefined), null);
  assert.equal(normalizeSw25TriggerEvent(5), null);

  assert.equal(normalizeSw25TriggerKind(" Reduce "), "reduce");
  assert.equal(normalizeSw25TriggerKind("IMMUNITY"), "immunity");
  assert.equal(normalizeSw25TriggerKind("absorb"), "absorb");
  assert.equal(normalizeSw25TriggerKind("Reflect"), "reflect");
  assert.equal(normalizeSw25TriggerKind("heal"), "heal");
  assert.equal(normalizeSw25TriggerKind("Damage"), "damage");
  assert.equal(normalizeSw25TriggerKind("absorbDamage"), null);
  assert.equal(normalizeSw25TriggerKind(""), null);
  assert.equal(normalizeSw25TriggerKind(null), null);
  assert.equal(normalizeSw25TriggerKind(undefined), null);
  assert.equal(normalizeSw25TriggerKind(7), null);

  // Damage-type matchers: the stable element ids plus the two damage
  // categories; element spellings/aliases canonicalize losslessly
  // ("Fire"/"Water/Ice" arrive that way in authored item data).
  assert.equal(canonicalSw25TriggerDamageType("physical"), "physical");
  assert.equal(canonicalSw25TriggerDamageType("Physical"), "physical");
  assert.equal(canonicalSw25TriggerDamageType("MAGICAL"), "magical");
  assert.equal(canonicalSw25TriggerDamageType("fire"), "fire");
  assert.equal(canonicalSw25TriggerDamageType("Fire"), "fire");
  assert.equal(canonicalSw25TriggerDamageType("Water/Ice"), "water-ice");
  assert.equal(canonicalSw25TriggerDamageType("psychic"), "psychic");
  assert.equal(canonicalSw25TriggerDamageType("any"), "any", "the match-all sentinel is a declared id");
  assert.equal(canonicalSw25TriggerDamageType("radiant"), null, "undeclared ids never canonicalize");
  assert.equal(canonicalSw25TriggerDamageType(""), null);
  assert.equal(canonicalSw25TriggerDamageType(null), null);
  assert.equal(canonicalSw25TriggerDamageType(3), null);
  console.log("  vocabularies + canonicalization helpers hold");
}

// ── 2. Repair normalizer (T1) ───────────────────────────────────────────────

console.log("=== Trigger engine: system.trigger repair normalization ===");

{
  // A canonical trigger round-trips untouched: no change, no issues.
  const raw = { ...BASE, trigger: structuredClone(CANONICAL_TRIGGER) };
  const result = normalizeSw25EffectSystem(structuredClone(raw));
  assert.equal(result.changed, false);
  assert.deepEqual(codes(result), []);
  assert.deepEqual(result.data, raw);

  // Absent stays absent (the schema initial `null` applies on load); an
  // explicit null is legitimate and stays null (the service writes it for
  // trigger-less effects).
  const absent = normalizeSw25EffectSystem(structuredClone(BASE));
  assert.equal(absent.changed, false);
  assert.deepEqual(codes(absent), []);
  assert.ok(!("trigger" in absent.data));
  const nulled = normalizeSw25EffectSystem({ ...BASE, trigger: null });
  assert.equal(nulled.changed, false);
  assert.deepEqual(codes(nulled), []);
  assert.equal(nulled.data.trigger, null);
}

{
  // Lossless canonicalization is auto-fixed: trims, numeric-string amount,
  // event/kind vocabulary case, castingClassId trim.
  const result = normalizeSw25EffectSystem({
    ...BASE,
    trigger: { event: " damagetaken ", kind: " Reduce ", amount: "3", castingClassId: " class-abc " }
  });
  assert.deepEqual(codes(result), [
    "auto-fixed:event-trimmed",
    "auto-fixed:kind-trimmed",
    "auto-fixed:castingClassId-trimmed",
    "auto-fixed:amount-type-corrected",
    "auto-fixed:trigger-event-normalized",
    "auto-fixed:trigger-kind-normalized"
  ]);
  assert.deepEqual(result.data.trigger, {
    event: "damageTaken",
    kind: "reduce",
    amount: 3,
    damageTypes: null,
    sourceTypes: null,
    excludedEffectTypes: null,
    uses: null,
    skipIfNoActions: null,
    castingClassId: "class-abc"
  });
}

{
  // Unknown vocabulary ids are KEPT and reported, never mapped (DEC-41).
  const unknownEvent = normalizeSw25EffectSystem({
    ...BASE, trigger: { event: "phaseShift", kind: "reduce" }
  });
  assert.deepEqual(codes(unknownEvent), ["review:trigger-event-unknown"]);
  assert.equal(unknownEvent.data.trigger.event, "phaseShift");
  const unknownKind = normalizeSw25EffectSystem({
    ...BASE, trigger: { event: "damageTaken", kind: "absorbDamage" }
  });
  assert.deepEqual(codes(unknownKind), ["review:trigger-kind-unknown"]);
  assert.equal(unknownKind.data.trigger.kind, "absorbDamage");

  // Structural incompleteness is KEPT and reported; the canonical shape is
  // still written so the review surface stays deterministic.
  const missingEvent = normalizeSw25EffectSystem({
    ...BASE, trigger: { kind: "reduce", amount: 3 }
  });
  assert.deepEqual(codes(missingEvent), ["review:trigger-missing-event"]);
  assert.deepEqual(missingEvent.data.trigger, {
    event: null, kind: "reduce", amount: 3,
    damageTypes: null, sourceTypes: null, excludedEffectTypes: null, uses: null,
    skipIfNoActions: null, castingClassId: null
  });
  const missingKind = normalizeSw25EffectSystem({
    ...BASE, trigger: { event: "turnEnd" }
  });
  assert.deepEqual(codes(missingKind), ["review:trigger-missing-kind"]);
}

{
  // Matcher lists: element spellings canonicalize (auto-fixed), categories
  // lowercase, unknown ids are KEPT and reported.
  const canonical = normalizeSw25EffectSystem({
    ...BASE,
    trigger: { event: "damageTaken", kind: "immunity", damageTypes: ["Fire", "Physical", "Magical"] }
  });
  assert.deepEqual(codes(canonical), ["auto-fixed:trigger-damageTypes-normalized"]);
  assert.deepEqual(canonical.data.trigger.damageTypes, ["fire", "physical", "magical"]);

  const unknown = normalizeSw25EffectSystem({
    ...BASE,
    trigger: { event: "damageTaken", kind: "immunity", damageTypes: ["radiant"] }
  });
  assert.deepEqual(codes(unknown), ["review:trigger-damageTypes-unknown"]);
  assert.deepEqual(unknown.data.trigger.damageTypes, ["radiant"]);

  // Non-array matchers are KEPT and reported.
  const nonArray = normalizeSw25EffectSystem({
    ...BASE,
    trigger: { event: "damageTaken", kind: "immunity", damageTypes: "fire" }
  });
  assert.deepEqual(codes(nonArray), ["review:trigger-damageTypes-unsupported-type"]);
  assert.equal(nonArray.data.trigger.damageTypes, "fire");

  // Invalid entries are KEPT and reported (never silently dropped, DEC-41).
  const invalidEntries = normalizeSw25EffectSystem({
    ...BASE,
    trigger: { event: "damageTaken", kind: "reduce", sourceTypes: ["barbarous", 42] }
  });
  assert.deepEqual(codes(invalidEntries), ["review:trigger-sourceTypes-invalid-entry"]);
  assert.deepEqual(invalidEntries.data.trigger.sourceTypes, ["barbarous", 42]);

  // Entry trims are lossless auto-fixes (the same normalized code as the
  // damage-type spellings: one aggregate code per matcher list).
  const trimmed = normalizeSw25EffectSystem({
    ...BASE,
    trigger: { event: "damageTaken", kind: "reduce", sourceTypes: [" undead "] }
  });
  assert.deepEqual(codes(trimmed), ["auto-fixed:trigger-sourceTypes-normalized"]);
  assert.deepEqual(trimmed.data.trigger.sourceTypes, ["undead"]);

  // An empty matcher list carries no data: normalized to null (lossless).
  const emptied = normalizeSw25EffectSystem({
    ...BASE,
    trigger: { event: "damageTaken", kind: "reduce", damageTypes: [] }
  });
  assert.deepEqual(codes(emptied), ["auto-fixed:trigger-damageTypes-empty-null"]);
  assert.equal(emptied.data.trigger.damageTypes, null);
}

{
  // amount/uses: numeric strings correct (auto-fixed); negative amounts,
  // fractional uses and exhausted (0) uses are KEPT and reported.
  const negative = normalizeSw25EffectSystem({
    ...BASE, trigger: { event: "damageTaken", kind: "reduce", amount: -3 }
  });
  assert.deepEqual(codes(negative), ["review:amount-out-of-range"]);
  const fractionalUses = normalizeSw25EffectSystem({
    ...BASE, trigger: { event: "damageTaken", kind: "absorb", uses: 1.5 }
  });
  assert.deepEqual(codes(fractionalUses), ["review:uses-not-integer"]);
  const zeroUses = normalizeSw25EffectSystem({
    ...BASE, trigger: { event: "damageTaken", kind: "absorb", uses: 0 }
  });
  assert.deepEqual(codes(zeroUses), ["review:uses-out-of-range"]);
  const stringUses = normalizeSw25EffectSystem({
    ...BASE, trigger: { event: "damageTaken", kind: "absorb", uses: "2" }
  });
  assert.deepEqual(codes(stringUses), ["auto-fixed:uses-type-corrected"]);
  assert.equal(stringUses.data.trigger.uses, 2);

  // skipIfNoActions must be a boolean (or null); anything else is KEPT.
  const badFlag = normalizeSw25EffectSystem({
    ...BASE, trigger: { event: "turnEnd", kind: "heal", skipIfNoActions: "yes" }
  });
  assert.deepEqual(codes(badFlag), ["review:trigger-skipIfNoActions-unsupported-type"]);

  // Non-object triggers are KEPT and reported.
  const nonObject = normalizeSw25EffectSystem({ ...BASE, trigger: "reduce" });
  assert.deepEqual(codes(nonObject), ["review:trigger-unsupported-type"]);
  assert.equal(nonObject.data.trigger, "reduce");

  // An all-null/empty trigger carries no data: normalized to null.
  const empty = normalizeSw25EffectSystem({ ...BASE, trigger: {} });
  assert.deepEqual(codes(empty), ["auto-fixed:trigger-empty-null"]);
  assert.equal(empty.data.trigger, null);
  const allNull = normalizeSw25EffectSystem({
    ...BASE, trigger: { event: null, kind: null, amount: null }
  });
  assert.deepEqual(codes(allNull), ["auto-fixed:trigger-empty-null"]);
  assert.equal(allNull.data.trigger, null);

  // Foreign keys inside the trigger object are KEPT in place and reported
  // (the schema drops them on the next document write).
  const foreign = normalizeSw25EffectSystem({
    ...BASE, trigger: { event: "damageTaken", kind: "reduce", bonus: 5 }
  });
  assert.deepEqual(codes(foreign), ["review:trigger-foreign-keys"]);
  assert.deepEqual(foreign.data.trigger, { event: "damageTaken", kind: "reduce", bonus: 5 });

  // Idempotency: normalizing already-normalized data changes nothing.
  const once = normalizeSw25EffectSystem({ ...BASE, trigger: structuredClone(CANONICAL_TRIGGER) });
  const twice = normalizeSw25EffectSystem(structuredClone(once.data));
  assert.equal(twice.changed, false);
  assert.deepEqual(codes(twice), []);
}

// ── 3. EffectService apply path (T1) ────────────────────────────────────────

console.log("=== Trigger engine: EffectService transport + rejections ===");

{
  setGm();
  const hero = new MockActor("trigger-hero", "Trigger Hero");

  // Positive transport: the application persists the canonical nine-key
  // shape (absent optional keys normalize to null, never undefined).
  const applied = await service.applySw25Effect(hero, {
    family: "Sacred Shield",
    rank: 1,
    cast: { successValue: 10 },
    trigger: {
      event: "damageTaken", kind: "reduce", amount: 3,
      damageTypes: ["physical"], sourceTypes: ["barbarous", "undead"]
    },
    changes: []
  });
  assert.equal(applied.ok, true, `apply with a trigger should succeed: ${applied.error ?? ""}`);
  const created = hero.effects[0];
  assert.ok(created, "the triggered effect was created");
  assert.deepEqual(created.system.trigger, {
    event: "damageTaken", kind: "reduce", amount: 3,
    damageTypes: ["physical"], sourceTypes: ["barbarous", "undead"],
    excludedEffectTypes: null, uses: null, skipIfNoActions: null, castingClassId: null
  });

  // Event/kind spellings canonicalize at the source like they do in repair.
  const canon = await service.applySw25Effect(hero, {
    family: "Canon Probe",
    rank: 1,
    cast: { successValue: 5 },
    trigger: { event: "damagetaken", kind: "Reduce", amount: 2 },
    changes: []
  });
  assert.equal(canon.ok, true, `canonicalizing apply should succeed: ${canon.error ?? ""}`);
  const canonEffect = hero.effects[1];
  assert.equal(canonEffect.system.trigger.event, "damageTaken");
  assert.equal(canonEffect.system.trigger.kind, "reduce");

  // Rejection contract: an invalid trigger is a caller bug and rejects
  // BEFORE any write (no effect document is created).
  const writesBefore = hero.effects.length;
  const rejections = [
    [{}, "invalid-trigger"],
    [{ event: "damageTaken" }, "invalid-trigger"],
    [{ kind: "reduce" }, "invalid-trigger"],
    [{ event: "bogus", kind: "reduce" }, "unknown-trigger-event"],
    [{ event: "damageTaken", kind: "bogus" }, "unknown-trigger-kind"],
    [{ event: "damageTaken", kind: "reduce", amount: -1 }, "invalid-trigger-amount"],
    [{ event: "damageTaken", kind: "reduce", amount: "3" }, "invalid-trigger-amount"],
    [{ event: "damageTaken", kind: "absorb", uses: 0 }, "invalid-trigger-uses"],
    [{ event: "damageTaken", kind: "absorb", uses: 1.5 }, "invalid-trigger-uses"],
    [{ event: "damageTaken", kind: "immunity", damageTypes: "fire" }, "invalid-trigger-matchers"],
    [{ event: "damageTaken", kind: "immunity", damageTypes: ["", "fire"] }, "invalid-trigger-matchers"],
    [{ event: "damageTaken", kind: "immunity", damageTypes: ["radiant"] }, "unknown-trigger-damage-type"],
    [{ event: "damageTaken", kind: "reduce", sourceTypes: "barbarous" }, "invalid-trigger-matchers"],
    [{ event: "damageTaken", kind: "reduce", sourceTypes: [42] }, "invalid-trigger-matchers"],
    [{ event: "turnEnd", kind: "heal", skipIfNoActions: "yes" }, "invalid-trigger"],
    [{ event: "turnEnd", kind: "heal", castingClassId: 5 }, "invalid-trigger"],
    // Review fix R5: an event×kind pair no consumer executes is rejected, not
    // persisted as a permanently inert payload (damage-time kinds answer
    // damageTaken; heal/damage run on the round/turn anchors;
    // attackTargeted has no implemented consumer yet).
    [{ event: "turnEnd", kind: "reduce" }, "incompatible-trigger-kind"],
    [{ event: "damageTaken", kind: "heal" }, "incompatible-trigger-kind"],
    [{ event: "attackTargeted", kind: "heal" }, "incompatible-trigger-kind"],
    ["reduce", "invalid-trigger"]
  ];
  for (const [trigger, code] of rejections) {
    const rejected = await service.applySw25Effect(hero, {
      family: "Reject Probe", rank: 1, cast: { successValue: 3 }, trigger, changes: []
    });
    assert.equal(rejected.ok, false, `${code}: expected a rejection, got ${JSON.stringify(rejected)}`);
    assert.equal(rejected.code, code, `${code}: rejection code`);
  }
  assert.equal(hero.effects.length, writesBefore, "rejected trigger applications never write");
  console.log("  transport + 20 rejections hold");
}

// ── 3b. EffectService refresh: triggerUses patch (T2) ───────────────────────

console.log("=== Trigger engine: EffectService refresh triggerUses patch ===");

{
  setGm();
  const actor = new MockActor("refresh-hero", "Refresh Hero");
  const effect = new MockEffect({
    id: "ef-trig-refresh",
    type: "sw25Effect",
    name: "Uses Probe",
    system: {
      schemaVersion: 1, family: "Uses Probe", rank: 1, successValue: 0,
      successValueSource: null, timeExtensionImmune: false, castId: null,
      effectScope: null, initialDuration: null, remainingDuration: null,
      casterUUID: null, effectType: null, isMagical: true, resistance: null,
      familyPolicy: null, damageType: null, durationScale: null,
      durationAnchor: null, sourceDuration: null,
      trigger: {
        event: "damageTaken", kind: "reduce", amount: 3,
        damageTypes: null, sourceTypes: null, uses: 3,
        skipIfNoActions: null, castingClassId: null
      },
      gmOnly: false, rules: [], condition: null, changes: []
    }
  });
  actor.effects.push(effect);

  // Positive patch: the remaining counter is written in place.
  const refreshed = await service.refreshSw25Effect(actor, "ef-trig-refresh", { triggerUses: 2 });
  assert.equal(refreshed.ok, true, `triggerUses refresh should succeed: ${refreshed.error ?? ""}`);
  assert.equal(effect.system.trigger.uses, 2);

  // Null clears the counter back to unlimited.
  const cleared = await service.refreshSw25Effect(actor, "ef-trig-refresh", { triggerUses: null });
  assert.equal(cleared.ok, true, `null triggerUses should clear the counter: ${cleared.error ?? ""}`);
  assert.equal(effect.system.trigger.uses, null);

  // Rejections: fractional, zero and negative counters never persist
  // (reaching 0 is the engine's REMOVAL path, not a persisted zero).
  for (const bad of [1.5, 0, -1, "2"]) {
    const rejected = await service.refreshSw25Effect(actor, "ef-trig-refresh", { triggerUses: bad });
    assert.equal(rejected.ok, false, `triggerUses ${JSON.stringify(bad)} must be rejected`);
    assert.equal(rejected.code, "invalid-trigger-uses");
  }
  console.log("  triggerUses refresh patch holds");
}

// ── 4. Damage-time trigger responses (T2) ───────────────────────────────────
// Extends the environment for the damage-application module graph
// (foundry.utils escapeHTML/deepClone + ChatMessage + fromUuid) and exercises
// the REAL applyDamage entry point: reactive-defense triggers evaluate AFTER
// Defense on the damage actually taken (ledger ruling 2), absorb recovers MP
// equal to the final damage taken and reflect returns it to the source
// (ruling 4). Reflected instances carry the fromTrigger guard and re-fire
// nothing.

foundry.utils.escapeHTML = foundry.utils.escapeHtml;
foundry.utils.deepClone = value => structuredClone(value);
const chatMessages = [];
globalThis.ChatMessage = { create: async message => chatMessages.push(message) };
const triggerSourceDocs = new Map();
globalThis.fromUuid = async uuid => triggerSourceDocs.get(uuid) ?? null;

const { applyDamage } = await import("../module/combat/damage-application.mjs");

function triggerSystem(trigger, { name = "Trigger Probe", casterUUID = null } = {}) {
  return {
    schemaVersion: 1, family: name, rank: 1, successValue: 0,
    successValueSource: null, timeExtensionImmune: false, castId: null,
    effectScope: null, initialDuration: null, remainingDuration: null,
    casterUUID, effectType: null, isMagical: true, resistance: null,
    familyPolicy: null, damageType: null, durationScale: null,
    durationAnchor: null, sourceDuration: null, trigger,
    gmOnly: false, rules: [], condition: null, changes: []
  };
}

function triggerEffect(id, trigger, { name = "Trigger Probe", disabled = false, origin = null, casterUUID = null } = {}) {
  // MockEffect (not a plain literal): the engine's uses/refresh/remove path
  // goes through the REAL EffectService writes, which need update()/delete().
  const effect = new MockEffect({ id, type: "sw25Effect", name, origin, system: triggerSystem(trigger, { name, casterUUID }) });
  effect.disabled = disabled;
  return effect;
}

let nextTriggerActorId = 1;

function triggerMonster({ defense = 0, hp = 20, max = hp, mp = 0, effects = [], monsterType = null, name = "Trigger Target" } = {}) {
  // A distinct actor id: the duration engine deduplicates the encounter's
  // participant actors by `actor.id ?? actor.uuid`.
  const actorId = `trigger-actor-${nextTriggerActorId++}`;
  const actor = {
    id: actorId,
    uuid: `Actor.${actorId}`,
    name,
    type: "monster",
    effects,
    flags: {},
    getFlag(scope, key) { return this.flags?.[key]; },
    async setFlag(scope, key, value) { this.flags ??= {}; this.flags[key] = value; return this; },
    async unsetFlag(scope, key) { if (this.flags) delete this.flags[key]; return this; },
    system: {
      monsterType,
      combatStyles: [{ id: "body", sectionLabel: "Body", defense, hp: { value: hp, max }, mp: { value: mp, max: 20 } }]
    },
    async update(update) {
      if (update["system.combatStyles"] !== undefined) this.system.combatStyles = update["system.combatStyles"];
      if (update["system.hp.value"] !== undefined) this.system.hp = { ...(this.system.hp ?? {}), value: update["system.hp.value"] };
    }
  };
  mockActors.push(actor);
  return actor;
}

function triggerSourceActor({ monsterType = "Barbarous", hp = 15, effects = [], name = "Trigger Source" } = {}) {
  const actor = {
    name,
    type: "monster",
    effects,
    system: {
      monsterType,
      combatStyles: [{ id: "body", sectionLabel: "Body", defense: 0, hp: { value: hp, max: hp }, mp: { value: 5, max: 5 } }]
    },
    async update(update) {
      if (update["system.combatStyles"] !== undefined) this.system.combatStyles = update["system.combatStyles"];
    }
  };
  mockActors.push(actor);
  return actor;
}

const SACRED_SHIELD_TRIGGER = {
  event: "damageTaken", kind: "reduce", amount: 3,
  damageTypes: ["physical"], sourceTypes: ["barbarous", "undead"],
  uses: null, skipIfNoActions: null, castingClassId: null
};

const sourceBarbarous = triggerSourceActor({ name: "Barbarous Raider" });
triggerSourceDocs.set("Item.barbarous-club", { uuid: "Item.barbarous-club", name: "Club", actor: sourceBarbarous });
const sourceBeast = triggerSourceActor({ monsterType: "Beast", name: "Wild Beast" });
triggerSourceDocs.set("Actor.wild-beast", sourceBeast);

{
  // A matching physical hit from a Barbarous source is reduced by 3
  // (†Sacred Shield, CR I p. 234); the unlimited trigger is not consumed.
  setGm();
  const shield = triggerEffect("ef-shield-1", structuredClone(SACRED_SHIELD_TRIGGER), { name: "Sacred Shield I" });
  const target = triggerMonster({ defense: 0, hp: 20, effects: [shield] });
  const result = await applyDamage({ actor: target, total: 10, damageType: "physical", sourceUuid: "Item.barbarous-club" });
  assert.equal(result.applied, 7, "the reduce fired after Defense on the damage taken");
  assert.equal(target.system.combatStyles[0].hp.value, 13);
  assert.ok(target.effects.includes(shield), "an unlimited trigger is never consumed");
  assert.equal(result.triggers.length, 1);
  assert.equal(result.triggers[0].effectName, "Sacred Shield I");
  assert.equal(result.triggers[0].kind, "reduce");
  assert.equal(result.triggers[0].usesLeft, null);
  assert.equal(result.triggers[0].removed, false);
}

{
  // Without a transported source identity a sourceTypes matcher never
  // matches (conservative, like the damage-vulnerability context).
  setGm();
  const shield = triggerEffect("ef-shield-2", structuredClone(SACRED_SHIELD_TRIGGER), { name: "Sacred Shield I" });
  const target = triggerMonster({ defense: 0, hp: 20, effects: [shield] });
  const result = await applyDamage({ actor: target, total: 10, damageType: "physical" });
  assert.equal(result.applied, 10);
  assert.deepEqual(result.triggers, []);
}

{
  // A non-matching source type and a non-matching damage category never fire.
  setGm();
  const shield = triggerEffect("ef-shield-3", structuredClone(SACRED_SHIELD_TRIGGER), { name: "Sacred Shield I" });
  const target = triggerMonster({ defense: 0, hp: 20, effects: [shield] });
  const beast = await applyDamage({ actor: target, total: 10, damageType: "physical", sourceUuid: "Actor.wild-beast" });
  assert.equal(beast.applied, 10, "Beast is not Barbarous/Undead");
  const magical = await applyDamage({ actor: target, total: 10, damageType: "magical", sourceUuid: "Item.barbarous-club" });
  assert.equal(magical.applied, 10, "the shield matches physical damage only");
}

{
  setGm();
  const resistant = triggerEffect("ef-resistance-filter", {
    event: "damageTaken", kind: "reduce", amount: 1, damageTypes: ["magical"],
    sourceTypes: [], excludedEffectTypes: ["poison", "disease", "curse", "psychic"],
    uses: null, skipIfNoActions: null, castingClassId: null
  }, { name: "Resistant Clothes" });
  const target = triggerMonster({ defense: 0, hp: 100, effects: [resistant] });
  const eligible = await applyDamage({
    actor: target, total: 5, damageType: "magical", spellEffectType: "magical"
  });
  assert.equal(eligible.applied, 4, "eligible spell damage is reduced by 1");
  for (const effectType of ["poison", "disease", "curse", "psychic", null, "unverified"]) {
    const result = await applyDamage({
      actor: target, total: 5, damageType: "magical", spellEffectType: effectType
    });
    assert.equal(result.applied, 5,
      `${String(effectType)} / missing effectType does not match Resistant Clothes`);
  }
  const physical = await applyDamage({
    actor: target, total: 5, damageType: "physical", spellEffectType: "magical"
  });
  assert.equal(physical.applied, 5, "physical damage is never reduced by the spell-damage clause");
}

{
  // Limited uses: every firing decrements the counter in place; reaching 0
  // removes the effect (Blink precedent, CR II p. 131).
  setGm();
  const shield = triggerEffect("ef-shield-4", { ...structuredClone(SACRED_SHIELD_TRIGGER), uses: 2 }, { name: "Sacred Shield I" });
  const target = triggerMonster({ defense: 0, hp: 30, effects: [shield] });
  const first = await applyDamage({ actor: target, total: 10, damageType: "physical", sourceUuid: "Item.barbarous-club" });
  assert.equal(first.applied, 7);
  assert.equal(first.triggers[0].usesLeft, 1);
  assert.equal(shield.system.trigger.uses, 1, "the uses counter was decremented in place");
  assert.ok(target.effects.includes(shield));
  const second = await applyDamage({ actor: target, total: 10, damageType: "physical", sourceUuid: "Item.barbarous-club" });
  assert.equal(second.applied, 7);
  assert.equal(second.triggers[0].removed, true, "the last use removes the effect");
  assert.ok(!target.effects.includes(shield), "the exhausted trigger effect was removed");
  const third = await applyDamage({ actor: target, total: 10, damageType: "physical", sourceUuid: "Item.barbarous-club" });
  assert.equal(third.applied, 10, "the removed shield no longer fires");
}

{
  // Immunity by element (canonicalized spelling): psychic damage is negated,
  // fire damage is not.
  setGm();
  const ward = triggerEffect("ef-ward", {
    event: "damageTaken", kind: "immunity", amount: null,
    damageTypes: ["psychic"], sourceTypes: null,
    uses: null, skipIfNoActions: null, castingClassId: null
  }, { name: "Psychic Ward" });
  const target = triggerMonster({ defense: 0, hp: 20, effects: [ward] });
  const psychic = await applyDamage({ actor: target, total: 10, damageType: "magical", element: "Psychic", sourceUuid: "Item.barbarous-club" });
  assert.equal(psychic.applied, 0, "the matched element is negated");
  assert.equal(target.system.combatStyles[0].hp.value, 20);
  const fire = await applyDamage({ actor: target, total: 10, damageType: "magical", element: "Fire", sourceUuid: "Item.barbarous-club" });
  assert.equal(fire.applied, 10, "an unmatched element fires nothing");
}

{
  // Authored element spellings canonicalize: "Water/Ice" matches water-ice.
  setGm();
  const ward = triggerEffect("ef-ward-ice", {
    event: "damageTaken", kind: "reduce", amount: 4,
    damageTypes: ["water-ice"], sourceTypes: null,
    uses: null, skipIfNoActions: null, castingClassId: null
  }, { name: "Ice Ward" });
  const target = triggerMonster({ defense: 0, hp: 20, effects: [ward] });
  const result = await applyDamage({ actor: target, total: 10, damageType: "magical", element: "Water/Ice", sourceUuid: "Item.barbarous-club" });
  assert.equal(result.applied, 6);
}

{
  // Absorb: the target recovers MP equal to the FINAL damage taken and the
  // effect disappears once activated (Absorb Magic, CR II p. 132).
  setGm();
  const absorb = triggerEffect("ef-absorb", {
    event: "damageTaken", kind: "absorb", amount: null,
    damageTypes: null, sourceTypes: null, excludedEffectTypes: null,
    uses: 1, skipIfNoActions: null, castingClassId: null
  }, { name: "Absorb Magic" });
  const target = triggerMonster({ defense: 0, hp: 20, mp: 0, effects: [absorb] });
  const result = await applyDamage({ actor: target, total: 5, damageType: "magical", sourceUuid: "Item.barbarous-club" });
  assert.equal(result.applied, 5);
  assert.equal(target.system.combatStyles[0].hp.value, 15);
  assert.equal(target.system.combatStyles[0].mp.value, 5, "MP recovered equals the damage taken");
  assert.ok(!target.effects.includes(absorb), "Absorb Magic disappears once activated");
}

{
  // Reflect (null amount): the received amount returns to the source as
  // magical damage; the source's own reflect trigger does NOT chain
  // (fromTrigger guard, ruling 4).
  setGm();
  const sourceMirrorTrigger = {
    event: "damageTaken", kind: "reflect", amount: null,
    damageTypes: null, sourceTypes: null,
    uses: null, skipIfNoActions: null, castingClassId: null
  };
  const sourceWithMirror = triggerSourceActor({ hp: 15, name: "Mirrored Raider", effects: [triggerEffect("ef-source-mirror", sourceMirrorTrigger, { name: "Source Mirror" })] });
  triggerSourceDocs.set("Item.mirror-wand", { uuid: "Item.mirror-wand", name: "Wand", actor: sourceWithMirror });
  const mirror = triggerEffect("ef-mirror", {
    event: "damageTaken", kind: "reflect", amount: null,
    damageTypes: null, sourceTypes: null,
    uses: null, skipIfNoActions: null, castingClassId: null
  }, { name: "Damage Mirror" });
  const target = triggerMonster({ defense: 0, hp: 20, effects: [mirror] });
  const result = await applyDamage({ actor: target, total: 5, damageType: "physical", sourceUuid: "Item.mirror-wand" });
  assert.equal(result.applied, 5);
  assert.equal(target.system.combatStyles[0].hp.value, 15);
  assert.equal(sourceWithMirror.system.combatStyles[0].hp.value, 10, "the source took the reflected 5 as magical damage");
  assert.equal(sourceWithMirror.system.combatStyles[0].hp.value, 10, "the source's reflect trigger never chained (fromTrigger guard)");
}

{
  // Reflect with a flat amount returns exactly that amount.
  setGm();
  const mirror = triggerEffect("ef-mirror-2", {
    event: "damageTaken", kind: "reflect", amount: 2,
    damageTypes: null, sourceTypes: null,
    uses: null, skipIfNoActions: null, castingClassId: null
  }, { name: "Spiked Aura" });
  const target = triggerMonster({ defense: 0, hp: 20, effects: [mirror] });
  const before = sourceBarbarous.system.combatStyles[0].hp.value;
  const result = await applyDamage({ actor: target, total: 9, damageType: "physical", sourceUuid: "Item.barbarous-club" });
  assert.equal(result.applied, 9);
  assert.equal(sourceBarbarous.system.combatStyles[0].hp.value, before - 2, "the flat reflect amount hit the source");
}

{
  // fromTrigger guard (direct): a reflected instance re-fires no triggers
  // and consumes no uses.
  setGm();
  const shield = triggerEffect("ef-shield-guard", { ...structuredClone(SACRED_SHIELD_TRIGGER), uses: 1 }, { name: "Sacred Shield I" });
  const target = triggerMonster({ defense: 0, hp: 20, effects: [shield] });
  const result = await applyDamage({ actor: target, total: 10, damageType: "physical", sourceUuid: "Item.barbarous-club", fromTrigger: true });
  assert.equal(result.applied, 10, "a reflected instance re-fires no triggers");
  assert.deepEqual(result.triggers, []);
  assert.ok(target.effects.includes(shield), "no use was consumed");
}

{
  // Timed events (turnEnd/roundEnd) are NOT damage-time triggers.
  setGm();
  const timed = triggerEffect("ef-timed", {
    event: "turnEnd", kind: "reduce", amount: 3,
    damageTypes: null, sourceTypes: null,
    uses: null, skipIfNoActions: null, castingClassId: null
  }, { name: "Timed Probe" });
  const target = triggerMonster({ defense: 0, hp: 20, effects: [timed] });
  const result = await applyDamage({ actor: target, total: 10, damageType: "physical", sourceUuid: "Item.barbarous-club" });
  assert.equal(result.applied, 10);
  assert.ok(target.effects.includes(timed));
}

{
  // Disabled effects never fire.
  setGm();
  const shield = triggerEffect("ef-shield-off", structuredClone(SACRED_SHIELD_TRIGGER), { name: "Sleeping Shield", disabled: true });
  const target = triggerMonster({ defense: 0, hp: 20, effects: [shield] });
  const result = await applyDamage({ actor: target, total: 10, damageType: "physical", sourceUuid: "Item.barbarous-club" });
  assert.equal(result.applied, 10);
}

{
  // Combined responses on one hit: the reduce fires BEFORE the HP write and
  // absorb recovers the FINAL damage taken; both effects are consumed.
  setGm();
  const shield = triggerEffect("ef-combo-shield", { ...structuredClone(SACRED_SHIELD_TRIGGER), damageTypes: null, sourceTypes: null, uses: 1 }, { name: "Sacred Shield I" });
  const absorb = triggerEffect("ef-combo-absorb", {
    event: "damageTaken", kind: "absorb", amount: null,
    damageTypes: null, sourceTypes: null,
    uses: 1, skipIfNoActions: null, castingClassId: null
  }, { name: "Absorb Magic" });
  const target = triggerMonster({ defense: 0, hp: 20, mp: 0, effects: [shield, absorb] });
  const result = await applyDamage({ actor: target, total: 10, damageType: "physical", sourceUuid: "Item.barbarous-club" });
  assert.equal(result.applied, 7, "the reduce fired before the HP write");
  assert.equal(target.system.combatStyles[0].hp.value, 13);
  assert.equal(target.system.combatStyles[0].mp.value, 7, "absorb recovered the FINAL damage taken");
  assert.equal(result.triggers.length, 2);
  assert.ok(!target.effects.includes(shield) && !target.effects.includes(absorb), "both single-use effects were consumed");
  const lastContent = chatMessages.at(-1)?.content ?? "";
  assert.ok(lastContent.includes("Triggers:"), "the damage card reports the fired triggers");
  assert.ok(lastContent.includes("Sacred Shield I") && lastContent.includes("Absorb Magic"));
}

// ── 5. Timed triggers in the duration engine (T3) ───────────────────────────
// The duration engine owns the timed events: a `turnEnd` trigger fires at the
// TURN-END edge of the combatant carrying the effect (ruling 1: the verified
// over-time texts key on the target's turn), a `roundEnd` trigger sweeps
// every participant at the round transition, and `turn-begin`/round-end clear
// the acted flag (ruling 7). Blade Barrier's rolled damage (ruling 6)
// resolves the ORIGIN spell's Power table at fire time (2d6 → table) plus the
// caster's Magic Power for the trigger's casting class.

const { processSw25DurationEvent } = await import("../module/effects/duration-engine.mjs");
const { prepareSw25EffectiveValues } = await import("../module/effects/effective-values.mjs");

// Injectable 2d6 for the Power-table firing (ruling 6): the engine rolls at
// fire time, never at cast time.
let mockedRollTotal = 7;
const rollFormulas = [];
globalThis.Roll = class MockRoll {
  constructor(formula) { this.formula = formula; rollFormulas.push(formula); }
  async evaluate() { this.total = mockedRollTotal; return this; }
};

function triggerCombatant(id, actor) {
  return { id, name: actor.name, actor, tokenId: null, token: null };
}

function triggerCombat(combatants) {
  const combat = { round: 1, combatants };
  combat.combatants.get = cid => combatants.find(candidate => candidate.id === cid) ?? null;
  return combat;
}

function triggerCaster({ name = "Blade Caster", classId = "class-conj", level = 3, mind = 12 } = {}) {
  return {
    id: "caster-1",
    uuid: "Actor.caster-1",
    name,
    type: "character",
    effects: [],
    items: [{ id: classId, type: "class", name: "Conjurer", system: { level } }],
    system: { abilityBases: { mind } }
  };
}

const RAGING_EARTH_TRIGGER = {
  event: "turnEnd", kind: "heal", amount: 3,
  damageTypes: null, sourceTypes: null, uses: null, skipIfNoActions: null, castingClassId: null
};

{
  // 5.1 — turnEnd heal fires at the carrier's turn end (Raging Earth,
  // CR I p. 227: "regenerates 3 points ... at the end of its turn");
  // unlimited uses are never consumed; the card reports the trigger.
  setGm();
  const effect = triggerEffect("ef-raging", structuredClone(RAGING_EARTH_TRIGGER), { name: "Raging Earth" });
  const actor = triggerMonster({ defense: 0, hp: 15, max: 20, effects: [effect], name: "Raging Target" });
  const combat = triggerCombat([triggerCombatant("c1", actor)]);
  const summary = await processSw25DurationEvent(combat, { kind: "turn-end", combatantId: "c1", round: 1 });
  assert.equal(summary.ok, true);
  assert.equal(actor.system.combatStyles[0].hp.value, 18);
  assert.equal(summary.triggers.length, 1);
  assert.equal(summary.triggers[0].effectName, "Raging Earth");
  assert.equal(summary.triggers[0].kind, "heal");
  assert.equal(summary.triggers[0].usesLeft, null);
  assert.equal(summary.triggers[0].removed, false);
  assert.ok(actor.effects.includes(effect), "an unlimited timed trigger is never consumed");
  assert.ok(chatMessages.at(-1)?.content.includes("Raging Earth"), "the timed trigger is reported on chat");
}

{
  // 5.2 — turnEnd flat damage hits the carrier directly: no Defense and no
  // vulnerability stage (the trigger IS the rule); HP may pass 0 like any HP
  // damage (CR I p. 386).
  setGm();
  const effect = triggerEffect("ef-timed-dmg", {
    event: "turnEnd", kind: "damage", amount: 4,
    damageTypes: null, sourceTypes: null, uses: null, skipIfNoActions: null, castingClassId: null
  }, { name: "Timed Damage" });
  const actor = triggerMonster({ defense: 0, hp: 3, max: 20, effects: [effect] });
  const combat = triggerCombat([triggerCombatant("c1", actor)]);
  const summary = await processSw25DurationEvent(combat, { kind: "turn-end", combatantId: "c1", round: 1 });
  assert.equal(actor.system.combatStyles[0].hp.value, -1, "trigger damage applies directly and may pass 0");
  assert.equal(summary.triggers[0].kind, "damage");
}

{
  // 5.3 — skipIfNoActions (Blade Barrier, CR II p. 132): without the acted
  // flag the trigger neither fires nor consumes a use; with the flag it fires
  // and the flag is consumed (read + clear, ruling 7).
  setGm();
  const skipper = triggerEffect("ef-skip", {
    event: "turnEnd", kind: "damage", amount: 4,
    damageTypes: null, sourceTypes: null, uses: 2, skipIfNoActions: true, castingClassId: null
  }, { name: "Blade Barrier" });
  const actor = triggerMonster({ defense: 0, hp: 20, max: 20, effects: [skipper] });
  const combat = triggerCombat([triggerCombatant("c1", actor)]);
  const idle = await processSw25DurationEvent(combat, { kind: "turn-end", combatantId: "c1", round: 1 });
  assert.equal(idle.triggers.length, 0, "no action this turn: the trigger skips");
  assert.equal(skipper.system.trigger.uses, 2, "a skipped trigger consumes no use");
  await actor.setFlag("sw25-taka", "sw25ActedThisTurn", true);
  const acted = await processSw25DurationEvent(combat, { kind: "turn-end", combatantId: "c1", round: 2 });
  assert.equal(acted.triggers.length, 1);
  assert.equal(skipper.system.trigger.uses, 1);
  assert.notEqual(actor.getFlag("sw25-taka", "sw25ActedThisTurn"), true, "the acted flag is consumed (read + clear)");
}

{
  // 5.4 — TWO skipIfNoActions triggers read the SAME acted state: the first
  // read+clear must not starve the second one.
  setGm();
  const first = triggerEffect("ef-skip-a", {
    event: "turnEnd", kind: "damage", amount: 2,
    damageTypes: null, sourceTypes: null, uses: null, skipIfNoActions: true, castingClassId: null
  }, { name: "Barrier A" });
  const second = triggerEffect("ef-skip-b", {
    event: "turnEnd", kind: "damage", amount: 2,
    damageTypes: null, sourceTypes: null, uses: null, skipIfNoActions: true, castingClassId: null
  }, { name: "Barrier B" });
  const actor = triggerMonster({ defense: 0, hp: 20, max: 20, effects: [first, second] });
  await actor.setFlag("sw25-taka", "sw25ActedThisTurn", true);
  const combat = triggerCombat([triggerCombatant("c1", actor)]);
  const summary = await processSw25DurationEvent(combat, { kind: "turn-end", combatantId: "c1", round: 1 });
  assert.equal(summary.triggers.length, 2, "both skip triggers saw the same acted state");
  assert.equal(actor.system.combatStyles[0].hp.value, 16);
}

{
  // 5.5 — roundEnd sweep: every participant's roundEnd trigger fires once at
  // the round transition, and the acted flags are cleared afterwards
  // (ruling 7).
  setGm();
  const healA = triggerEffect("ef-round-a", {
    event: "roundEnd", kind: "heal", amount: 2,
    damageTypes: null, sourceTypes: null, uses: null, skipIfNoActions: null, castingClassId: null
  }, { name: "Round Regen A" });
  const dmgB = triggerEffect("ef-round-b", {
    event: "roundEnd", kind: "damage", amount: 1,
    damageTypes: null, sourceTypes: null, uses: null, skipIfNoActions: null, castingClassId: null
  }, { name: "Round Burn B" });
  const actorA = triggerMonster({ defense: 0, hp: 10, max: 20, effects: [healA], name: "Round Actor A" });
  const actorB = triggerMonster({ defense: 0, hp: 10, max: 20, effects: [dmgB], name: "Round Actor B" });
  await actorB.setFlag("sw25-taka", "sw25ActedThisTurn", true);
  const combat = triggerCombat([triggerCombatant("ca", actorA), triggerCombatant("cb", actorB)]);
  const summary = await processSw25DurationEvent(combat, { kind: "round-end", round: 2 });
  assert.equal(summary.triggers.length, 2);
  assert.equal(actorA.system.combatStyles[0].hp.value, 12);
  assert.equal(actorB.system.combatStyles[0].hp.value, 9);
  assert.notEqual(actorB.getFlag("sw25-taka", "sw25ActedThisTurn"), true, "the acted flags clear after the round transition");
}

{
  // 5.6 — turn-begin clears the acted flag (ruling 7) and fires nothing.
  setGm();
  const actor = triggerMonster({ defense: 0, hp: 20, max: 20, effects: [] });
  await actor.setFlag("sw25-taka", "sw25ActedThisTurn", true);
  const combat = triggerCombat([triggerCombatant("c1", actor)]);
  const summary = await processSw25DurationEvent(combat, { kind: "turn-begin", combatantId: "c1", round: 1 });
  assert.equal(summary.triggers.length, 0);
  assert.notEqual(actor.getFlag("sw25-taka", "sw25ActedThisTurn"), true);
}

{
  // 5.7 — uses exhaustion on a timed trigger removes the effect (ruling 5);
  // a removed trigger no longer fires.
  setGm();
  const effect = triggerEffect("ef-timed-uses", {
    event: "turnEnd", kind: "heal", amount: 5,
    damageTypes: null, sourceTypes: null, uses: 1, skipIfNoActions: null, castingClassId: null
  }, { name: "Last Regen" });
  const actor = triggerMonster({ defense: 0, hp: 10, max: 20, effects: [effect] });
  const combat = triggerCombat([triggerCombatant("c1", actor)]);
  const first = await processSw25DurationEvent(combat, { kind: "turn-end", combatantId: "c1", round: 1 });
  assert.equal(first.triggers[0].removed, true);
  assert.ok(!actor.effects.includes(effect));
  assert.equal(actor.system.combatStyles[0].hp.value, 15);
  const second = await processSw25DurationEvent(combat, { kind: "turn-end", combatantId: "c1", round: 2 });
  assert.equal(second.triggers.length, 0);
  assert.equal(actor.system.combatStyles[0].hp.value, 15);
}

{
  // 5.8 — Blade Barrier's rolled damage (ruling 6): amount null resolves the
  // ORIGIN spell's Power table at fire time (2d6 → table cell) plus the
  // caster's Magic Power for the trigger's casting class (class level +
  // Intelligence bonus).
  setGm();
  triggerSourceDocs.set("Item.blade-barrier", { uuid: "Item.blade-barrier", name: "Blade Barrier", system: { powerTable: { "7": 5 } } });
  const caster = triggerCaster({ classId: "class-conj", level: 3, mind: 12 });
  triggerSourceDocs.set("Actor.caster-1", caster);
  const effect = triggerEffect("ef-blade", {
    event: "turnEnd", kind: "damage", amount: null,
    damageTypes: null, sourceTypes: null, uses: null, skipIfNoActions: null, castingClassId: "class-conj"
  }, { name: "Blade Barrier", origin: "Item.blade-barrier", casterUUID: "Actor.caster-1" });
  const actor = triggerMonster({ defense: 0, hp: 20, max: 20, effects: [effect] });
  const combat = triggerCombat([triggerCombatant("c1", actor)]);
  const summary = await processSw25DurationEvent(combat, { kind: "turn-end", combatantId: "c1", round: 1 });
  assert.deepEqual(rollFormulas, ["2d6"]);
  assert.equal(actor.system.combatStyles[0].hp.value, 10, "table(7 → 5) + Magic Power(level 3 + Int 2) = 10");
  assert.equal(summary.triggers[0].kind, "damage");
}

{
  // 5.9 — duration and trigger coexist on one effect: the rounds counter
  // discounts AND the roundEnd trigger fires in the SAME round transition
  // (the trigger pass runs after the duration pass, so an effect expiring on
  // this very event would no longer fire).
  setGm();
  const effect = triggerEffect("ef-both", {
    event: "roundEnd", kind: "heal", amount: 2,
    damageTypes: null, sourceTypes: null, uses: null, skipIfNoActions: null, castingClassId: null
  }, { name: "Dual Effect" });
  effect.system.durationScale = "rounds";
  effect.system.remainingDuration = 3;
  effect.system.initialDuration = 3;
  effect.system.durationAnchor = { regime: "roundEnd", edge: null, combatantId: null, tokenId: null, state: "resolved" };
  const actor = triggerMonster({ defense: 0, hp: 10, max: 20, effects: [effect] });
  const combat = triggerCombat([triggerCombatant("c1", actor)]);
  const summary = await processSw25DurationEvent(combat, { kind: "round-end", round: 2 });
  assert.equal(summary.discounted.length, 1, "the duration counter discounted");
  assert.equal(effect.system.remainingDuration, 2);
  assert.equal(summary.triggers.length, 1, "the timed trigger also fired");
  assert.equal(actor.system.combatStyles[0].hp.value, 12);
}

{
  // 5.10 — timed damage is the SPELL's damage (review fix R2, ruling 6): it
  // rides the REAL applyDamage pipeline, so the trigger's damageTypes drive
  // the vulnerability stage (Blade Barrier's printed Type: Slashing, CR II
  // p. 132 — a direct HP write would make the Type column meaningless) while
  // Defense keeps the pipeline's own semantics (magical damage is not reduced
  // by a monster section's Defense).
  setGm();
  const weakness = new MockEffect({
    id: "ef-slash-weak",
    type: "sw25Effect",
    name: "Slashing Weakness",
    system: {
      ...triggerSystem(null),
      rules: [{ key: "damageVulnerability", value: 3, category: "any", element: "slashing" }]
    }
  });
  weakness.disabled = false;
  const effect = triggerEffect("ef-typed-dmg", {
    event: "turnEnd", kind: "damage", amount: 4,
    damageTypes: ["slashing"], sourceTypes: null, uses: null, skipIfNoActions: null, castingClassId: null
  }, { name: "Typed Barrier" });
  const actor = triggerMonster({ defense: 2, hp: 20, max: 20, effects: [weakness, effect] });
  const combat = triggerCombat([triggerCombatant("c1", actor)]);
  chatMessages.length = 0;
  const summary = await processSw25DurationEvent(combat, { kind: "turn-end", combatantId: "c1", round: 1 });
  assert.equal(
    actor.system.combatStyles[0].hp.value, 13,
    "4 damage + 3 slashing vulnerability through the REAL pipeline (monster Defense exempt for magical)"
  );
  assert.equal(summary.triggers[0].detail, "Damage: 7", "the report carries the POST-pipeline applied amount");
  assert.ok(
    chatMessages.some(message => String(message.content ?? "").includes("Damage Applied")),
    "the pipeline's damage card is rendered for the timed damage"
  );
}

{
  // 5.11 — the timed heal clamps to the EFFECTIVE maximum (review fix R3):
  // a resource.hpMax modifier lowers the ceiling exactly like the
  // applySpellHealing precedent the section header cites.
  setGm();
  const ceiling = new MockEffect({
    id: "ef-hpmax",
    type: "sw25Effect",
    name: "HP Drain",
    system: {
      ...triggerSystem(null),
      changes: [{ key: "resource.hpMax", type: "add", value: -5 }]
    }
  });
  ceiling.disabled = false;
  const effect = triggerEffect("ef-raging-char", structuredClone(RAGING_EARTH_TRIGGER), { name: "Raging Earth" });
  const character = {
    id: "trigger-heal-char",
    uuid: "Actor.trigger-heal-char",
    name: "Heal Target",
    type: "character",
    effects: [ceiling, effect],
    flags: {},
    getFlag(scope, key) { return this.flags?.[key]; },
    async setFlag(scope, key, value) { this.flags ??= {}; this.flags[key] = value; return this; },
    async unsetFlag(scope, key) { if (this.flags) delete this.flags[key]; return this; },
    system: { hp: { value: 13, max: 20 } },
    async update(update) {
      if (update["system.hp.value"] !== undefined) this.system.hp = { ...this.system.hp, value: update["system.hp.value"] };
    }
  };
  mockActors.push(character);
  prepareSw25EffectiveValues(character); // the production contract: the ledger is prepared
  const combat = triggerCombat([triggerCombatant("c1", character)]);
  const summary = await processSw25DurationEvent(combat, { kind: "turn-end", combatantId: "c1", round: 1 });
  assert.equal(summary.triggers[0].kind, "heal");
  assert.equal(
    character.system.hp.value, 15,
    "the heal clamps at the effective maximum (20 - 5), not the raw stored max"
  );
}

// ── 6. Spell trigger bindings — the cast integration (T4) ────────────────────
// The cast flow reads the spell's rule-validated trigger binding through
// sw25SpellTrigger (spell-riders.mjs) and rides the payload on the persistent
// component. Only rule-validated bindings with STRUCTURED trigger params drive
// anything (the standing constraint); castingClassId stays null in the binding
// — it is cast-time data the cast flow fills in.

const { sw25SpellTrigger } = await import("../module/rules/spell-riders.mjs");

{
  // 6.1 — †Sacred Shield (CR I p. 234): "-3 physical damage from attacks by
  // Barbarous and Undead characters" — a damage-time reduce keyed on BOTH the
  // damage category and the source creature types.
  const trigger = sw25SpellTrigger("†Sacred Shield");
  assert.deepEqual(trigger, {
    event: "damageTaken", kind: "reduce", amount: 3,
    damageTypes: ["physical"], sourceTypes: ["barbarous", "undead"],
    excludedEffectTypes: null, uses: null, skipIfNoActions: null, castingClassId: null
  });
}

{
  // 6.2 — Raging Earth (CR I p. 227): "regenerates 3 points of damage at the
  // end of its turn" — a timed heal keyed on the target's turn end.
  const trigger = sw25SpellTrigger("Raging Earth");
  assert.deepEqual(trigger, {
    event: "turnEnd", kind: "heal", amount: 3,
    damageTypes: null, sourceTypes: null, excludedEffectTypes: null,
    uses: null, skipIfNoActions: null, castingClassId: null
  });
}

{
  // 6.3 — Blade Barrier (CR II p. 132): "At the end of the target's turn,
  // deals Power 0 + Magic Power damage ... if the target does not perform any
  // Major Action or Minor Action on its turn, it does not suffer this
  // damage" — a ROLLED timed amount (null → the origin spell's Power table at
  // fire time), gated on the acted marker, of slashing damage.
  const trigger = sw25SpellTrigger("Blade Barrier");
  assert.deepEqual(trigger, {
    event: "turnEnd", kind: "damage", amount: null,
    damageTypes: ["slashing"], sourceTypes: null, excludedEffectTypes: null,
    uses: null, skipIfNoActions: true, castingClassId: null
  });
}

{
  // 6.4 — only rule-validated structured bindings drive behavior: an M04-only
  // spell and an auto-state M15 row (Raging Earth II) stay inert, as does a
  // missing name.
  assert.equal(sw25SpellTrigger("Fire Weapon"), null);
  assert.equal(sw25SpellTrigger("Raging Earth II"), null);
  assert.equal(sw25SpellTrigger(null), null);
}

{
  // 6.5 — fresh payloads: mutating a returned trigger never corrupts the
  // underlying binding.
  const first = sw25SpellTrigger("Raging Earth");
  first.amount = 999;
  first.sourceTypes = ["hacked"];
  assert.equal(sw25SpellTrigger("Raging Earth").amount, 3);
  assert.equal(sw25SpellTrigger("Raging Earth").sourceTypes, null);
}

// ── 7. Acted-flag helpers resolve the BASE actor (review fix R7) ────────────
// The cast/attack flows mark the synthetic token-actor view (unlinked tokens,
// spec 2026-11-27) while the timed consumer reads the marker off the resolved
// base Actor — the set/clear/read helpers must therefore resolve the base
// Actor themselves, or unlinked tokens would carry a marker nobody reads.

{
  const { readSw25ActedThisTurn, setSw25ActedThisTurn, clearSw25ActedThisTurn } =
    await import("../module/effects/trigger-runtime.mjs");
  setGm();
  const base = {
    id: "acted-base",
    name: "Acted Base",
    flags: { "sw25-taka:sw25ActedThisTurn": true },
    getFlag(scope, key) { return this.flags?.[`${scope}:${key}`]; },
    async setFlag(scope, key, value) { this.flags[`${scope}:${key}`] = value; return this; },
    async unsetFlag(scope, key) { delete this.flags[`${scope}:${key}`]; return this; }
  };
  const tokenActor = {
    isToken: true,
    id: "acted-base",
    token: { actorId: "acted-base" },
    flags: {},
    tokenWrites: 0,
    getFlag(scope, key) { return this.flags?.[`${scope}:${key}`]; },
    async setFlag(scope, key, value) { this.tokenWrites++; this.flags[`${scope}:${key}`] = value; return this; },
    async unsetFlag(scope, key) { this.tokenWrites++; delete this.flags[`${scope}:${key}`]; return this; }
  };
  const previousActorsGet = game.actors.get;
  game.actors.get = id => (id === "acted-base" ? base : null);
  try {
    assert.equal(readSw25ActedThisTurn(tokenActor), true, "read resolves the base actor's marker");
    await clearSw25ActedThisTurn(tokenActor);
    assert.equal("sw25-taka:sw25ActedThisTurn" in base.flags, false, "clear removes the BASE actor's marker");
    await setSw25ActedThisTurn(tokenActor);
    assert.equal(base.getFlag("sw25-taka", "sw25ActedThisTurn"), true, "set writes the BASE actor's marker");
    assert.equal(tokenActor.tokenWrites, 0, "the synthetic view is never written");
  } finally {
    if (previousActorsGet === undefined) delete game.actors.get; else game.actors.get = previousActorsGet;
  }
  console.log("  acted-flag helpers resolve the base actor (set/clear/read)");
}

console.log("effects-trigger.test.mjs: all trigger data-layer + cast-integration assertions passed.");
