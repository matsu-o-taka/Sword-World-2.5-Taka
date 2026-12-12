// Sword World 2.5 - restriction payload schema + write-path validator test
// suite (Phase 5 enforcement, Task 1).
//
// Exercises module/effects/restrictions.mjs in a headless process: the frozen
// facet vocabulary and the semantic WRITE-path validator of the optional
// `system.restriction` payload of the `sw25Effect` subtype
// (docs/superpowers/specs/2026-12-12-phase5-restrictions-enforcement-design.md).
// The validator fails loudly on authoring with closed error codes; read-path
// tolerance is a later task's concern and is not exercised here beyond the
// repair layer recognizing the new field as schema v1 (no false foreign-field
// review).
//
// Scope: facets constant, validator payload shape rules (facet / mode /
// moveLimitMeters / note), the echo normalization, the additive schema
// declaration in effect-model.mjs and its sync with the repair layer's v1 key
// set. No query service, enforcement hook or movement math belongs to this
// suite.

import assert from "node:assert/strict";

// ── Global mock (before any import of the effect module graph) ──────────────

// Minimal field stubs: the validator suite only reads the schema OPTIONS
// (required / nullable / initial) declared by effect-model.mjs, never the
// Foundry coercion machinery.
class MockField {
  constructor(options = {}) { this.options = options; }
}
class MockSchemaField extends MockField {
  constructor(fields, options = {}) { super(options); this.fields = fields; }
}
class MockArrayField extends MockField {
  constructor(element, options = {}) { super(options); this.element = element; }
}

globalThis.foundry = {
  data: {
    ActiveEffectTypeDataModel: class ActiveEffectTypeDataModelStub {
      static defineSchema() { return {}; }
    },
    fields: {
      NumberField: MockField,
      StringField: MockField,
      BooleanField: MockField,
      DocumentUUIDField: MockField,
      SchemaField: MockSchemaField,
      ArrayField: MockArrayField,
      ObjectField: MockField
    }
  }
};

const restrictions = await import("../module/effects/restrictions.mjs");
const { SW25_RESTRICTION_FACETS, validateSw25RestrictionPayload } = restrictions;
const { SW25EffectModel } = await import("../module/effects/effect-model.mjs");
const { normalizeSw25EffectSystem } = await import("../module/effects/effect-repair.mjs");

// ── Facet vocabulary ─────────────────────────────────────────────────────────

{
  // The approved facet list, exact and frozen (closed vocabulary).
  assert.deepEqual(SW25_RESTRICTION_FACETS, ["spellcast", "attack", "act", "move", "longCheck", "feat"]);
  assert.ok(Object.isFrozen(SW25_RESTRICTION_FACETS), "the facet list must be frozen");
}

// ── Validator: approved payloads (exact brief cases) ─────────────────────────

{
  // 1. A plain non-move facet: facet only, nothing else is invented.
  assert.deepEqual(
    validateSw25RestrictionPayload({ facet: "spellcast" }),
    { ok: true, payload: { facet: "spellcast" } }
  );

  // 2. Limited movement: the meter budget is echoed (payloads store METERS,
  //    the source unit; conversion to grid units happens at enforcement time,
  //    never here).
  assert.deepEqual(
    validateSw25RestrictionPayload({ facet: "move", mode: "limited", moveLimitMeters: 4 }),
    { ok: true, payload: { facet: "move", mode: "limited", moveLimitMeters: 4 } }
  );

  // 3. Hard movement block: mode without any limit.
  assert.deepEqual(
    validateSw25RestrictionPayload({ facet: "move", mode: "immobile" }),
    { ok: true, payload: { facet: "move", mode: "immobile" } }
  );

  // Every reserved facet is accepted with the minimal shape.
  for (const facet of ["attack", "act", "longCheck", "feat"]) {
    assert.deepEqual(
      validateSw25RestrictionPayload({ facet }),
      { ok: true, payload: { facet } }
    );
  }
}

// ── Validator: rejections (exact brief cases) ────────────────────────────────

{
  // 4. Unknown facet id.
  assert.deepEqual(
    validateSw25RestrictionPayload({ facet: "teleport" }),
    { ok: false, code: "unknown-facet" }
  );

  // 5. Limited mode without the required meter budget.
  assert.deepEqual(
    validateSw25RestrictionPayload({ facet: "move", mode: "limited" }),
    { ok: false, code: "invalid-limit" }
  );

  // 6. A non-positive meter budget.
  assert.deepEqual(
    validateSw25RestrictionPayload({ facet: "move", mode: "limited", moveLimitMeters: -1 }),
    { ok: false, code: "invalid-limit" }
  );

  // 7. A meter budget on a facet that admits no movement limit.
  assert.deepEqual(
    validateSw25RestrictionPayload({ facet: "attack", moveLimitMeters: 3 }),
    { ok: false, code: "invalid-mode" }
  );

  // 8. The payload itself must be a plain object.
  for (const value of ["x", null, undefined]) {
    assert.deepEqual(
      validateSw25RestrictionPayload(value),
      { ok: false, code: "invalid-restriction" }
    );
  }

  // 9. A move facet without its required mode.
  assert.deepEqual(
    validateSw25RestrictionPayload({ facet: "move" }),
    { ok: false, code: "invalid-mode" }
  );
}

// ── Validator: derived shape rules (same rules, untested edges) ──────────────

{
  // Non-object payloads of every other kind are equally invalid (an array is
  // not a plain payload object; primitives never are).
  for (const value of [[], 42, true, 0]) {
    assert.deepEqual(
      validateSw25RestrictionPayload(value),
      { ok: false, code: "invalid-restriction" }
    );
  }

  // A missing, blank or non-string facet is no facet at all.
  for (const facet of [undefined, "", "   ", 42, null]) {
    assert.deepEqual(
      validateSw25RestrictionPayload({ facet }),
      { ok: false, code: "unknown-facet" }
    );
  }

  // The move mode must be an approved id; anything else (missing, unknown,
  // wrong type) is a mode violation.
  for (const mode of [undefined, "", "frozen", 42, null]) {
    assert.deepEqual(
      validateSw25RestrictionPayload({ facet: "move", mode }),
      { ok: false, code: "invalid-mode" }
    );
  }

  // `mode` is required IFF the facet is "move": a mode on any other facet is
  // forbidden.
  assert.deepEqual(
    validateSw25RestrictionPayload({ facet: "spellcast", mode: "immobile" }),
    { ok: false, code: "invalid-mode" }
  );

  // `moveLimitMeters` is forbidden IFF the mode is not "limited" — including
  // on a move facet with the immobile mode (same pairing rule as case 7).
  assert.deepEqual(
    validateSw25RestrictionPayload({ facet: "move", mode: "immobile", moveLimitMeters: 5 }),
    { ok: false, code: "invalid-mode" }
  );

  // A limited budget must be a finite number > 0: non-numeric types and the
  // non-finite sentinels are limit violations, never coerced.
  for (const limit of ["4", NaN, Infinity, -Infinity, 0, null]) {
    assert.deepEqual(
      validateSw25RestrictionPayload({ facet: "move", mode: "limited", moveLimitMeters: limit }),
      { ok: false, code: "invalid-limit" }
    );
  }
}

// ── Validator: echo normalization and purity ─────────────────────────────────

{
  // Surrounding whitespace is trimmed losslessly (house convention of every
  // persisted string field).
  assert.deepEqual(
    validateSw25RestrictionPayload({ facet: "  move  ", mode: " limited ", moveLimitMeters: 4 }),
    { ok: true, payload: { facet: "move", mode: "limited", moveLimitMeters: 4 } }
  );

  // The optional note is echoed when it carries text (trimmed) and omitted
  // when absent, blank or not a string (the echo contains only validated
  // data; the schema layer enforces the field types at document-write time).
  assert.deepEqual(
    validateSw25RestrictionPayload({ facet: "move", mode: "immobile", note: "  bound by cables  " }),
    { ok: true, payload: { facet: "move", mode: "immobile", note: "bound by cables" } }
  );
  for (const note of [undefined, "", "   ", 42, null]) {
    assert.deepEqual(
      validateSw25RestrictionPayload({ facet: "move", mode: "immobile", note }),
      { ok: true, payload: { facet: "move", mode: "immobile" } }
    );
  }

  // Foreign keys never reach the echo: the validated payload is the persisted
  // one, so unknown data cannot sneak into the document through this path.
  assert.deepEqual(
    validateSw25RestrictionPayload({ facet: "spellcast", bogus: 1, note: "muted" }),
    { ok: true, payload: { facet: "spellcast", note: "muted" } }
  );

  // Purity: the input object is never mutated.
  const input = { facet: " move ", mode: "limited", moveLimitMeters: 4, note: " x " };
  const snapshot = structuredClone(input);
  const result = validateSw25RestrictionPayload(input);
  assert.equal(result.ok, true);
  assert.deepEqual(input, snapshot, "the validator must not mutate its input");
}

// ── Additive schema declaration (effect-model.mjs) ───────────────────────────

{
  // The model declares `restriction` exactly like its other optional payload
  // fields (nullable optional SchemaField with a null initial; absent reads
  // as "no restriction", legacy effects stay valid — additive field, schema
  // stays v1 per DEC-41).
  const schema = SW25EffectModel.defineSchema();
  const restriction = schema.restriction;
  assert.ok(restriction instanceof MockSchemaField, "restriction must be a SchemaField");
  assert.equal(restriction.options.required, false);
  assert.equal(restriction.options.nullable, true);
  assert.equal(restriction.options.initial, null);

  const sub = restriction.fields;
  for (const key of ["facet", "mode", "moveLimitMeters", "note"]) {
    assert.ok(key in sub, `restriction must declare ${key}`);
  }
  assert.equal(sub.facet.options.required, false);
  assert.equal(sub.facet.options.nullable, true);
  assert.equal(sub.mode.options.required, false);
  assert.equal(sub.mode.options.nullable, true);
  assert.equal(sub.moveLimitMeters.options.required, false);
  assert.equal(sub.moveLimitMeters.options.nullable, true);
  assert.equal(sub.moveLimitMeters.options.min, 0, "the meter budget floor is pinned at 0 (the validator demands > 0)");
  assert.equal(sub.note.options.required, false);
  assert.equal(sub.note.options.nullable, true);
}

// ── Repair-layer sync: the new field belongs to schema v1 ────────────────────

{
  // The repair layer must recognize `restriction` as a v1 key: a payload
  // carrying a restriction is NOT flagged as foreign data (unknown-fields),
  // and the value passes through untouched (normalization of the payload is a
  // later task's concern).
  const valid = { schemaVersion: 1, family: "protection", isMagical: false,
    restriction: { facet: "move", mode: "limited", moveLimitMeters: 4 } };
  const result = normalizeSw25EffectSystem(structuredClone(valid));
  assert.equal(result.issues.some(issue => issue.code === "unknown-fields"), false,
    `a restriction payload must not be flagged foreign: ${JSON.stringify(result.issues)}`);
  assert.deepEqual(result.data.restriction, valid.restriction, "the payload passes through untouched");

  // The foreign-field control still works: a truly unknown key is kept and
  // reported.
  const foreign = normalizeSw25EffectSystem({ schemaVersion: 1, family: "protection", isMagical: false, stackKey: "x" });
  assert.ok(foreign.issues.some(issue => issue.code === "unknown-fields"));
}

console.log("restrictions-schema.test.mjs: OK — restriction payload schema + write-path validator assertions passed.");
