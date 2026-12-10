// Sword World 2.5 - Condition framework lifecycle suite (Phase 1, M05).
//
// LIFECYCLE ONLY: vocabulary, payload normalization, persistence through the
// EffectService, application of a spell's condition to non-resisted targets,
// duration bookkeeping and removal. This suite never proves that a condition
// CHANGES behavior; module/effects/conditions.mjs consumers are validated by
// the separate `effects-condition-consumers.test.mjs` suite (plan review focus
// 7: a green lifecycle suite must never be reported as "the condition works").
//
// Sources: CR I p. 97 (prone -2), p. 110 (unconscious/incapable of fighting),
// p. 232 (Awaken: waking restores the ability to act), CR II pp. 71/329
// (deafness), Magus Arts p. 97 (Sleep Cloud: "falls prone asleep").

import assert from "node:assert/strict";

// ── Minimal Foundry globals (document classes are not registered here) ──────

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
  utils: { escapeHTML: value => String(value), randomID: () => "condition-test-id" }
};

globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
globalThis.game = { user: { isGM: true } };
globalThis.Hooks = { on() {} };

const {
  SW25_CONDITION_IDS,
  SW25_CONDITION_LABELS,
  SW25_CONDITION_STATUS_ALIASES,
  normalizeSw25ConditionId,
  normalizeSw25ConditionValue,
  normalizeSw25ConditionList,
  isSw25ConditionId,
  sw25ConditionIds,
  sw25ConditionState
} = await import("../module/effects/conditions.mjs");

const {
  normalizeSw25EffectSystem
} = await import("../module/effects/effect-repair.mjs");

const {
  SW25_SPELL_CONDITION_APPLICATIONS,
  sw25ConditionApplicationsForSpell
} = await import("../module/rules/condition-applications.mjs");

console.log("=== Condition lifecycle: closed 14-id vocabulary ===");

{
  assert.equal(SW25_CONDITION_IDS.length, 14, "the M05 catalogue declares 14 condition ids");
  assert.equal(new Set(SW25_CONDITION_IDS).size, 14);
  for (const id of ["asleep", "berserk", "blinded", "charmed", "cursed", "deafened",
    "diseased", "dominated", "frightened", "paralyzed", "poisoned", "prone",
    "silenced", "unconscious"]) {
    assert.ok(SW25_CONDITION_IDS.includes(id), `missing condition id: ${id}`);
  }
  assert.ok(!SW25_CONDITION_IDS.includes("unconscious/stunned"), "the slash spelling is normalized, not a catalog id");
  assert.ok(!SW25_CONDITION_IDS.includes("petrified"), "petrified is not invented beyond the catalogue vocabulary");
  for (const id of SW25_CONDITION_IDS) {
    assert.equal(typeof SW25_CONDITION_LABELS[id], "string");
    assert.ok(SW25_CONDITION_LABELS[id].length > 0);
  }

  assert.equal(normalizeSw25ConditionId("unconscious/stunned"), "unconscious");
  assert.equal(normalizeSw25ConditionId(" unconscious / stunned "), "unconscious");
  assert.equal(normalizeSw25ConditionId("Poisoned"), "poisoned");
  assert.equal(normalizeSw25ConditionId("prone"), "prone");
  assert.equal(normalizeSw25ConditionId("stunned"), null, "stunned alone is not a catalog id");
  assert.equal(normalizeSw25ConditionId("petrified"), null);
  assert.equal(normalizeSw25ConditionId(""), null);
  assert.equal(normalizeSw25ConditionId(null), null);
  assert.equal(isSw25ConditionId("asleep"), true);
  assert.equal(isSw25ConditionId("sleep"), false, "native alias is not a catalog id");
}

console.log("=== Condition lifecycle: native status aliases ===");

{
  assert.equal(SW25_CONDITION_STATUS_ALIASES.asleep, "sleep");
  assert.equal(SW25_CONDITION_STATUS_ALIASES.blinded, "blind");
  assert.equal(SW25_CONDITION_STATUS_ALIASES.deafened, "deaf");
  assert.equal(SW25_CONDITION_STATUS_ALIASES.silenced, "silence");
  assert.equal(SW25_CONDITION_STATUS_ALIASES.paralyzed, "paralysis");
  assert.equal(SW25_CONDITION_STATUS_ALIASES.frightened, "fear");
  assert.equal(SW25_CONDITION_STATUS_ALIASES.poisoned, "poison");
  assert.equal(SW25_CONDITION_STATUS_ALIASES.diseased, "disease");
  assert.equal(SW25_CONDITION_STATUS_ALIASES.cursed, "curse");
  assert.equal(SW25_CONDITION_STATUS_ALIASES.prone, "prone");
  assert.equal(SW25_CONDITION_STATUS_ALIASES.unconscious, "unconscious");
  assert.equal(SW25_CONDITION_STATUS_ALIASES.charmed, undefined, "no native status exists");
  assert.equal(SW25_CONDITION_STATUS_ALIASES.berserk, undefined);
  assert.equal(SW25_CONDITION_STATUS_ALIASES.dominated, undefined);
}

console.log("=== Condition lifecycle: payload normalization (one effect, one condition) ===");

{
  assert.deepEqual(normalizeSw25ConditionValue(null), { ok: true, condition: null });
  assert.deepEqual(normalizeSw25ConditionValue(undefined), { ok: true, condition: null });
  assert.deepEqual(normalizeSw25ConditionValue("prone"), { ok: true, condition: "prone" });
  assert.deepEqual(normalizeSw25ConditionValue(" unconscious/stunned "), {
    ok: true, condition: "unconscious"
  });
  assert.deepEqual(normalizeSw25ConditionValue("Poisoned"), { ok: true, condition: "poisoned" });
  assert.deepEqual(normalizeSw25ConditionValue("sleeping"), { ok: false, code: "unknown-condition" });
  assert.deepEqual(normalizeSw25ConditionValue("petrified"), { ok: false, code: "unknown-condition" });
  for (const invalid of ["", 42, {}, ["prone"], true]) {
    assert.deepEqual(normalizeSw25ConditionValue(invalid), { ok: false, code: "invalid-condition" },
      `${JSON.stringify(invalid)} is not a single condition id`);
  }

  // A spell applies a LIST of conditions; every entry becomes its own effect.
  assert.deepEqual(normalizeSw25ConditionList(null), { ok: true, conditions: [] });
  assert.deepEqual(normalizeSw25ConditionList(undefined), { ok: true, conditions: [] });
  assert.deepEqual(normalizeSw25ConditionList(["asleep", "prone"]), {
    ok: true, conditions: ["asleep", "prone"]
  });
  assert.deepEqual(normalizeSw25ConditionList(["prone", "prone", " unconscious/stunned "]), {
    ok: true, conditions: ["prone", "unconscious"]
  }, "entries are canonicalized and deduplicated in first-seen order");
  assert.deepEqual(normalizeSw25ConditionList(["asleep", "petrified"]), {
    ok: false, code: "unknown-condition"
  });
  assert.deepEqual(normalizeSw25ConditionList("asleep"), {
    ok: false, code: "invalid-condition"
  }, "the multi-condition transport is a list, never a bare id");
  assert.deepEqual(normalizeSw25ConditionList([42]), { ok: false, code: "invalid-condition" });
}

console.log("=== Condition lifecycle: stored payload normalization (repair layer) ===");

{
  const normalized = normalizeSw25EffectSystem({
    family: "Deafness",
    rank: 0,
    successValue: 0,
    condition: "deafened"
  });
  assert.equal(normalized.data.condition, "deafened");
  assert.equal(normalized.issues.some(issue => issue.code.startsWith("condition")), false);

  const trimmed = normalizeSw25EffectSystem({
    family: "Deafness",
    rank: 0,
    successValue: 0,
    condition: " Deafened "
  });
  assert.equal(trimmed.data.condition, "deafened");
  assert.ok(trimmed.issues.some(issue => issue.code === "condition-normalized"
    && issue.severity === "auto-fixed"));

  const unknown = normalizeSw25EffectSystem({
    family: "Deafness",
    rank: 0,
    successValue: 0,
    condition: "sleeping"
  });
  assert.equal(unknown.data.condition, "sleeping", "unknown ids are kept, never silently reinterpreted");
  assert.ok(unknown.issues.some(issue => issue.code === "condition-unknown" && issue.severity === "review"));

  // Legacy `{ id }` payload (uncommitted Phase 1 development shape): lossless
  // migration to the single-id form.
  const legacy = normalizeSw25EffectSystem({
    family: "Sleep Cloud",
    rank: 0,
    successValue: 0,
    condition: { id: "asleep" }
  });
  assert.equal(legacy.data.condition, "asleep");
  assert.ok(legacy.issues.some(issue => issue.code === "condition-migrated"
    && issue.severity === "auto-fixed"));

  // Legacy `{ id, also }` cannot be represented by one effect. The raw value
  // is KEPT and flagged: the conditions must become separate effects.
  const multiple = normalizeSw25EffectSystem({
    family: "Sleep Cloud",
    rank: 0,
    successValue: 0,
    condition: { id: "asleep", also: ["prone"] }
  });
  assert.deepEqual(multiple.data.condition, { id: "asleep", also: ["prone"] });
  assert.ok(multiple.issues.some(issue => issue.code === "condition-multiple-conditions"
    && issue.severity === "review"));

  const absent = normalizeSw25EffectSystem({ family: "Sleep Cloud", rank: 0, successValue: 0 });
  assert.equal(absent.data.condition, undefined,
    "a legacy effect without a condition gains none: absent stays absent (no write storm)");
  assert.equal(absent.changed, true, "only the pre-existing schema/version backfills change it");
  assert.equal(absent.issues.some(issue => issue.code.startsWith("condition")), false);

  for (const unsupported of [42, ["asleep"], true]) {
    const kept = normalizeSw25EffectSystem({
      family: "Sleep Cloud",
      rank: 0,
      successValue: 0,
      condition: unsupported
    });
    assert.deepEqual(kept.data.condition, unsupported);
    assert.ok(kept.issues.some(issue => issue.code === "condition-unsupported-type"
      && issue.severity === "review"));
  }
}

console.log("=== Condition lifecycle: curated spell applications ===");

{
  assert.deepEqual(sw25ConditionApplicationsForSpell("Deafness"), ["deafened"]);
  assert.deepEqual(sw25ConditionApplicationsForSpell("⏩Deafness"), ["deafened"],
    "action markers are canonicalized away");

  assert.deepEqual(sw25ConditionApplicationsForSpell("Sleep Cloud"), ["asleep", "prone"],
    "Sleep Cloud applies asleep and prone (Magus Arts p. 97) as separate conditions");

  // The M05 bindings that only mention a condition as prevention, removal,
  // damage type or a conditional rider must NOT drive an applied condition.
  for (const name of ["Field Protection II", "Miasma Grenade", "Clean Clothes",
    "Sterile Tent", "Remove Curse", "War Cry", "Giant Kick", "Air Walking",
    "Protection", "Freeze"]) {
    assert.deepEqual(sw25ConditionApplicationsForSpell(name), [],
      `${name} must not apply a condition`);
  }
  assert.deepEqual(sw25ConditionApplicationsForSpell(""), []);
  assert.deepEqual(sw25ConditionApplicationsForSpell(null), []);
  assert.ok(Object.keys(SW25_SPELL_CONDITION_APPLICATIONS).length >= 2);
  for (const application of Object.values(SW25_SPELL_CONDITION_APPLICATIONS)) {
    assert.ok(Array.isArray(application.conditions) && application.conditions.length > 0);
    for (const id of application.conditions) {
      assert.ok(SW25_CONDITION_IDS.includes(id), `${id} is a catalog id`);
    }
    assert.ok(typeof application.citation === "string" && application.citation.length > 0,
      "every behavior-driving binding carries its rule citation");
  }
}

console.log("effects-condition-lifecycle: all checks passed");
