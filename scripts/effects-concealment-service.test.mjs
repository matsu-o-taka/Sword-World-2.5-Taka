// Sword World 2.5 - concealment transport through EffectService apply
// (Phase 9 Task 4, M16).
//
// Pins the write-path contract of `application.concealment`:
//   - valid `{ blocks: [...] }` over the closed blocked-perception vocabulary
//     (fiveSenses | magical | mechanical — module/effects/concealment.mjs) is
//     stored on the created effect's `system.concealment`, canonicalized
//     (deduped + vocabulary order) through the shared normalizer;
//   - `blocks: []` (or explicit null) means "no concealment" → null;
//   - anything else — unknown entries such as "sight", non-array blocks,
//     foreign keys, malformed shapes — rejects the application with
//     `invalid-concealment` and writes NOTHING (never partial).
//
// The relay whitelist transport is pinned in effects-relay.test.mjs, which
// owns the relay harness.

import assert from "node:assert/strict";

// ── Global Foundry environment mock (before any module import; mirrors
//    scripts/restrictions-applications.test.mjs) ────────────────────────────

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
  utils: { escapeHTML: value => String(value), randomID: () => "concealment-test-id", deepClone: value => structuredClone(value) }
};

globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
globalThis.game = {
  user: { id: "gm", isGM: true, isOwner: true },
  items: { get: () => null }
};
globalThis.Hooks = { on() {} };
globalThis.CONST = { DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 } };

const { applySw25Effect } = await import("../module/effects/effect-service.mjs");

let nextEffectNumber = 0;
const makeTarget = () => {
  const actor = {
    uuid: "Actor.target",
    name: "Target",
    effects: [],
    created: [],
    async createEmbeddedDocuments(type, documents) {
      assert.equal(type, "ActiveEffect");
      const createdDocuments = documents.map(document => {
        const id = `created-${++nextEffectNumber}`;
        return { ...document, id, uuid: `Actor.target.ActiveEffect.${id}` };
      });
      actor.created.push(...createdDocuments);
      actor.effects.push(...createdDocuments.map(document => ({
        id: document.id,
        type: "sw25Effect",
        system: document.system
      })));
      return createdDocuments;
    },
    async deleteEmbeddedDocuments(type, ids) {
      actor.effects = actor.effects.filter(effect => !ids.includes(effect.id));
      return ids;
    }
  };
  return actor;
};

const baseApplication = overrides => ({
  family: "Sneak",
  rank: 1,
  cast: { successValue: 5 },
  successValueSource: "none",
  ...overrides
});

console.log("=== Concealment transport: EffectService apply stores valid blocks ===");

{
  // Valid canonical payload: stored verbatim on the created effect.
  const actor = makeTarget();
  const result = await applySw25Effect(actor, baseApplication({
    concealment: { blocks: ["magical", "mechanical"] }
  }));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(actor.created.length, 1, "one effect created");
  assert.deepEqual(actor.created[0].system.concealment, { blocks: ["magical", "mechanical"] },
    "valid blocks are stored verbatim on system.concealment");

  // Non-canonical input (order + duplicates): stored canonicalized.
  const canonicalActor = makeTarget();
  const canonicalResult = await applySw25Effect(canonicalActor, baseApplication({
    family: "Masking",
    concealment: { blocks: ["mechanical", "fiveSenses", "mechanical"] }
  }));
  assert.equal(canonicalResult.ok, true, JSON.stringify(canonicalResult));
  assert.deepEqual(canonicalActor.created[0].system.concealment,
    { blocks: ["fiveSenses", "mechanical"] },
    "blocks are deduped and ordered in the closed vocabulary order");
}

console.log("=== Concealment transport: absent / null / empty mean no concealment ===");

{
  const absentActor = makeTarget();
  const absent = await applySw25Effect(absentActor, baseApplication({ family: "Plain" }));
  assert.equal(absent.ok, true, JSON.stringify(absent));
  assert.equal(absentActor.created[0].system.concealment, null,
    "an application without concealment stores the schema initial null");

  const nullActor = makeTarget();
  const withNull = await applySw25Effect(nullActor, baseApplication({
    family: "Plain Null", concealment: null
  }));
  assert.equal(withNull.ok, true, JSON.stringify(withNull));
  assert.equal(nullActor.created[0].system.concealment, null,
    "explicit null concealment means no concealment");

  const emptyActor = makeTarget();
  const withEmpty = await applySw25Effect(emptyActor, baseApplication({
    family: "Plain Empty", concealment: { blocks: [] }
  }));
  assert.equal(withEmpty.ok, true, JSON.stringify(withEmpty));
  assert.equal(emptyActor.created[0].system.concealment, null,
    "an empty blocks list means no concealment (empty ≡ absent)");
}

console.log("=== Concealment transport: invalid payloads reject and write nothing ===");

{
  const actor = makeTarget();
  const cases = [
    { blocks: ["sight"] },
    { blocks: ["magical", "Sight"] },
    { blocks: ["magical", 42] },
    { blocks: "magical" },
    { blocks: null },
    { blocks: ["magical"], stateId: "sneak" },
    {},
    ["magical"],
    "magical",
    7
  ];
  for (const concealment of cases) {
    const result = await applySw25Effect(actor, baseApplication({
      family: "Forged", concealment
    }));
    assert.equal(result.ok, false, `${JSON.stringify(concealment)} must be rejected`);
    assert.equal(result.code, "invalid-concealment",
      `${JSON.stringify(concealment)} rejects with invalid-concealment (got ${result.code})`);
  }
  assert.equal(actor.created.length, 0, "no effect is created for rejected concealment payloads");
  assert.equal(actor.effects.length, 0);
}

console.log("effects-concealment-service.test.mjs: OK (EffectService apply concealment transport)");
