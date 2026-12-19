// Sword World 2.5 - optional restriction `spellTag` payload + query filtering
// suite (Phase 7 Task 2, corrected to the class-derived school-slug contract).
//
// Exercises the additive `spellTag` field on the `system.restriction` payload
// (module/effects/restrictions.mjs + module/effects/effect-model.mjs):
//   - WRITE path: absent -> not echoed; present must be a trimmed, lowercase
//     kebab-case slug (`^[a-z0-9]+(?:-[a-z0-9]+)*$`); malformed values fail
//     with the existing closed error code `invalid-restriction`; the `mode`
//     and `moveLimitMeters` rules and frozen vocabularies are unchanged.
//   - Model: `spellTag` nullable optional StringField inside `restriction`
//     (schema stays v1; null initial = absent).
//   - READ path: a tagged payload is eligible only when the requested
//     `spellTag` is a non-blank string strictly equal to the stored tag; an
//     untagged payload stays always eligible (legacy behavior); malformed
//     stored tags are skipped and surfaced through the repair report; stored
//     schema nulls read as absent (existing read-path tolerance).
//   - No `mode` is ever required for a tagged `spellcast` payload.

import assert from "node:assert/strict";

// �� Minimal schema field stubs (same convention as restrictions-schema) ��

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
const { validateSw25RestrictionPayload, sw25ActorRestrictions, sw25RestrictionRepairReport } = restrictions;
const { SW25EffectModel } = await import("../module/effects/effect-model.mjs");

function useGameSettings(get) {
  globalThis.game = { settings: { get } };
}
function clearGame() {
  delete globalThis.game;
}

let nextEffectId = 1;
function effect(data = {}) {
  const stub = {
    id: data.id ?? `ef-${nextEffectId++}`,
    name: data.name ?? "Test Effect",
    system: data.system ?? {}
  };
  if (data.disabled !== undefined) stub.disabled = data.disabled;
  return stub;
}

// �� 1. Validator: optional normalized spellTag ������������������������������
{
  assert.deepEqual(
    validateSw25RestrictionPayload({ facet: "spellcast", spellTag: "Fairy-Magic ", note: "x" }),
    { ok: true, payload: { facet: "spellcast", spellTag: "fairy-magic", note: "x" } }
  );
  assert.deepEqual(
    validateSw25RestrictionPayload({ facet: "spellcast", spellTag: "  fairy-magic  " }),
    { ok: true, payload: { facet: "spellcast", spellTag: "fairy-magic" } }
  );
  // Absent -> not echoed.
  const untagged = validateSw25RestrictionPayload({ facet: "spellcast", note: "all spells" });
  assert.deepEqual(untagged, { ok: true, payload: { facet: "spellcast", note: "all spells" } });
  assert.equal("spellTag" in untagged.payload, false);

  // Tagged payloads combine with the existing closed rules (no mode required).
  assert.deepEqual(
    validateSw25RestrictionPayload({ facet: "move", mode: "limited", moveLimitMeters: 5, spellTag: "fairy-magic" }),
    { ok: true, payload: { facet: "move", mode: "limited", moveLimitMeters: 5, spellTag: "fairy-magic" } }
  );
  assert.deepEqual(
    validateSw25RestrictionPayload({ facet: "spellcast", mode: "immobile" }),
    { ok: false, code: "invalid-mode" }
  );

  for (const spellTag of [42, "", "   ", "bad tag!", "Bad_Tag", "-fairy", "fairy-", null, {}]) {
    assert.deepEqual(
      validateSw25RestrictionPayload({ facet: "spellcast", spellTag }),
      { ok: false, code: "invalid-restriction" },
      `malformed spellTag ${JSON.stringify(spellTag)} must fail with invalid-restriction`
    );
  }
}

// �� 2. Model: additive spellTag field inside restriction (schema v1) ��������
{
  const schema = SW25EffectModel.defineSchema();
  const restriction = schema.restriction;
  assert.ok(restriction instanceof MockSchemaField);
  const spellTag = restriction.fields.spellTag;
  assert.ok(spellTag instanceof MockField, "restriction must declare spellTag");
  assert.equal(spellTag.options.required, false);
  assert.equal(spellTag.options.nullable, true);
  assert.equal(spellTag.options.blank, false);
  assert.equal(spellTag.options.initial, null);
}

// �� 3. Query: tagged payload matches only the requested school tag ����������
{
  clearGame();
  const actor = {
    id: "actor-tagged",
    effects: [effect({
      id: "ef-summon",
      name: "Summon Fairy",
      system: { restriction: { facet: "spellcast", spellTag: "fairy-magic", note: "no fairy magic" } }
    })]
  };

  const matching = sw25ActorRestrictions(actor, { spellTag: "fairy-magic" });
  assert.deepEqual(matching.spellcast, {
    facet: "spellcast", reason: "Summon Fairy", sourceId: "ef-summon"
  });
  assert.equal("spellTag" in matching.spellcast, false, "result entry stays the established shape");

  assert.equal(sw25ActorRestrictions(actor, { spellTag: "divine-magic" }).spellcast, null);
  assert.equal(sw25ActorRestrictions(actor).spellcast, null, "no tag -> tagged payload ineligible");
  assert.equal(sw25ActorRestrictions(actor, { spellTag: "" }).spellcast, null);
  assert.equal(sw25ActorRestrictions(actor, { spellTag: null }).spellcast, null);

  // Tagged payload with an unrelated facet stays scoped to its facet.
  const actRestricted = {
    id: "actor-untagged",
    effects: [effect({
      id: "ef-untagged",
      name: "Stasis",
      system: { restriction: { facet: "spellcast" } }
    })]
  };
  assert.equal(sw25ActorRestrictions(actRestricted, { spellTag: "fairy-magic" }).spellcast?.sourceId, "ef-untagged");
  assert.equal(sw25ActorRestrictions(actRestricted).spellcast?.sourceId, "ef-untagged");
  assert.equal(sw25ActorRestrictions(actRestricted, { spellTag: "divine-magic" }).act, null);
}

// �� 4. Malformed stored tags: skipped + repair report ����������������������
{
  clearGame();
  const actor = {
    id: "actor-bad-tag",
    effects: [effect({
      id: "ef-bad-tag",
      name: "Broken Tag",
      system: { restriction: { facet: "spellcast", spellTag: 42 } }
    })]
  };
  assert.equal(sw25ActorRestrictions(actor, { spellTag: "fairy-magic" }).spellcast, null);
  assert.equal(sw25ActorRestrictions(actor).spellcast, null);
  const report = sw25RestrictionRepairReport(actor);
  assert.equal(report.length, 1);
  assert.equal(report[0].sourceId, "ef-bad-tag");
  assert.ok(report[0].problem.includes("invalid-restriction"));
}

// �� 5. Setting OFF: nothing is enforced or reported ������������������������
{
  useGameSettings(function (namespace, key) {
    assert.equal(this, globalThis.game.settings);
    return key === "enforceActionRestrictions" ? false : true;
  });
  const actor = {
    id: "actor-off",
    effects: [effect({
      id: "ef-off",
      name: "Summon Fairy",
      system: { restriction: { facet: "spellcast", spellTag: "fairy-magic" } }
    })]
  };
  assert.equal(sw25ActorRestrictions(actor, { spellTag: "fairy-magic" }).spellcast, null);
  assert.deepEqual(sw25RestrictionRepairReport(actor), []);
  clearGame();
}

// �� 6. Schema-null tolerance: stored null spellTag reads as absent ����������
{
  clearGame();
  const actor = {
    id: "actor-null-tag",
    effects: [effect({
      id: "ef-null-tag",
      name: "Legacy Untagged",
      system: {
        restriction: {
          facet: "spellcast", mode: null, moveLimitMeters: null, note: null, spellTag: null
        }
      }
    })]
  };
  const result = sw25ActorRestrictions(actor, { spellTag: "fairy-magic" });
  assert.deepEqual(result.spellcast, {
    facet: "spellcast", reason: "Legacy Untagged", sourceId: "ef-null-tag"
  });
  assert.deepEqual(sw25RestrictionRepairReport(actor), []);
}

console.log("entities-restriction-tag.test.mjs: OK - optional spellTag validation, schema, query filtering and repair assertions passed.");
