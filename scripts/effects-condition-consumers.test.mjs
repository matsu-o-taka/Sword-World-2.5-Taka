// Sword World 2.5 - Condition framework CONSUMERS suite (Phase 1, M05).
//
// This suite proves that a condition CHANGES behaviour; it is deliberately
// separate from `effects-condition-lifecycle.test.mjs` (plan review focus 7:
// a green lifecycle/persistence suite must never be reported as "the
// condition works").
//
// Covered consumers:
//   - condition state reading from `system.condition` (ONE id per effect),
//     disabled effects excluded, native-status aliases read-direction only;
//   - cannot-act / immobile queries for the Phase 5 restriction framework;
//   - prone -2 on Action Checks (CR I p. 97) through effectModifierParts, and
//     its absence on resistance/death checks (they never use that helper);
//   - `condition.*` destination keys validated against the closed vocabulary;
//   - EffectService persistence/rejection of the payload (single condition and
//     the cast's condition LIST), with ONE stacking decision per cast;
//   - cast integration: Deafness (3 minutes, no Instant/ part) creates one
//     effect and Sleep Cloud (Instant/30 seconds) creates ONE EFFECT PER
//     CONDITION (asleep + prone) for non-resisted targets only.

import assert from "node:assert/strict";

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
  utils: { escapeHTML: value => String(value), randomID: () => "condition-test-id", deepClone: value => structuredClone(value) }
};

globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
globalThis.game = { user: { id: "gm", isGM: true, isOwner: true } };
globalThis.Hooks = { on() {} };
globalThis.CONST = { DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 } };

const {
  SW25_CONDITION_IDS,
  sw25ConditionIds,
  sw25ConditionState,
  sw25ConditionActionCheckPenalty,
  sw25ConditionCannotAct,
  sw25ConditionImmobile
} = await import("../module/effects/conditions.mjs");

const {
  effectModifierParts
} = await import("../module/rules/roll-modifiers.mjs");

const {
  resolveSw25EffectTargetKey,
  EFFECT_TARGETS
} = await import("../module/effects/targets.mjs");

const {
  applySw25Effect,
  registerSw25StackingResolver
} = await import("../module/effects/effect-service.mjs");
const { resolveSw25Stacking } = await import("../module/effects/stacking-resolver.mjs");

const {
  hasCastPersistentComponent,
  createCastEffects,
  applyInstantXPersistentEffect
} = await import("../module/rules/spell-cast.mjs");

const makeActor = ({ conditions = [], disabled = null, statuses = [] } = {}) => {
  const effects = conditions.map((condition, index) => ({
    id: `effect-${index}`,
    disabled: Array.isArray(disabled) ? disabled.includes(index) : false,
    system: { condition }
  }));
  return { uuid: "Actor.subject", name: "Subject", effects, statuses: new Set(statuses) };
};

console.log("=== Condition consumers: state from the sw25Effect payload ===");

{
  const actor = makeActor({
    conditions: ["asleep", "prone", "deafened"]
  });
  assert.deepEqual(sw25ConditionIds(actor), ["prone", "asleep", "deafened"],
    "each effect carries one condition; the state is the union in catalog order");
  assert.deepEqual(sw25ConditionState(actor).ids, ["prone", "asleep", "deafened"]);
  assert.equal(sw25ConditionState(actor).has("asleep"), true);
  assert.equal(sw25ConditionState(actor).has("asleep/stunned"), false);
  assert.equal(sw25ConditionActionCheckPenalty(actor), -2);
  assert.equal(sw25ConditionCannotAct(actor), true, "asleep cannot act");
  assert.equal(sw25ConditionImmobile(actor), true);

  // Disabled effects do not impose their condition.
  const disabled = makeActor({ conditions: ["prone"], disabled: [0] });
  assert.deepEqual(sw25ConditionIds(disabled), []);
  assert.equal(sw25ConditionActionCheckPenalty(disabled), 0);

  // Several prone effects never stack the same penalty: the penalty is per
  // distinct condition, not per effect.
  const stacked = makeActor({ conditions: ["prone", "prone", "prone"] });
  assert.deepEqual(sw25ConditionIds(stacked), ["prone"]);
  assert.equal(sw25ConditionActionCheckPenalty(stacked), -2);

  // Unknown stored ids are ignored by readers, never reinterpreted; the
  // legacy multi-condition object shape is not an active condition either (the
  // repair layer flags it for splitting).
  const unknown = makeActor({ conditions: ["sleeping"] });
  assert.deepEqual(sw25ConditionIds(unknown), []);
  const legacy = makeActor({ conditions: [{ id: "asleep", also: ["prone"] }] });
  assert.deepEqual(sw25ConditionIds(legacy), []);
}

console.log("=== Condition consumers: native status aliases (read direction) ===");

{
  assert.deepEqual(sw25ConditionIds(makeActor({ statuses: ["sleep"] })), ["asleep"]);
  assert.deepEqual(sw25ConditionIds(makeActor({ statuses: ["prone"] })), ["prone"]);
  assert.deepEqual(sw25ConditionIds(makeActor({ statuses: ["paralysis"] })), ["paralyzed"]);
  assert.deepEqual(sw25ConditionIds(makeActor({ statuses: ["blind"] })), ["blinded"]);
  assert.deepEqual(sw25ConditionIds(makeActor({ statuses: ["deaf"] })), ["deafened"]);
  assert.deepEqual(sw25ConditionIds(makeActor({ statuses: ["stun"] })), ["unconscious"],
    "native stun reads as the normalized unconscious id");
  assert.deepEqual(sw25ConditionIds(makeActor({ statuses: ["fear"] })), ["frightened"]);
  assert.deepEqual(sw25ConditionIds(makeActor({ statuses: ["poison"] })), ["poisoned"]);
  assert.deepEqual(sw25ConditionIds(makeActor({ statuses: ["disease"] })), ["diseased"]);
  assert.deepEqual(sw25ConditionIds(makeActor({ statuses: ["curse"] })), ["cursed"]);
  assert.deepEqual(sw25ConditionIds(makeActor({ statuses: ["dead", "fly", "invisible"] })), [],
    "unrelated native statuses are not conditions");

  // Cannot-act / immobile cover only physically incapable states.
  assert.equal(sw25ConditionCannotAct(makeActor({ conditions: ["unconscious"] })), true);
  assert.equal(sw25ConditionCannotAct(makeActor({ conditions: ["paralyzed"] })), true);
  assert.equal(sw25ConditionCannotAct(makeActor({ conditions: ["dominated"] })), false);
  assert.equal(sw25ConditionCannotAct(makeActor({ conditions: ["charmed"] })), false);
  assert.equal(sw25ConditionImmobile(makeActor({ conditions: ["prone"] })), false);
  assert.equal(sw25ConditionImmobile(makeActor({ conditions: ["paralyzed"] })), true);
}

console.log("=== Condition consumers: prone -2 on Action Checks ===");

{
  const prone = makeActor({ conditions: ["prone"] });
  const parts = effectModifierParts(prone, ["skill.all", "combat.accuracy"]);
  const conditionRow = parts.find(part => part.label === "Condition");
  assert.ok(conditionRow, "a Condition row is added to Action Check flows");
  assert.equal(conditionRow.value, -2);
  assert.equal(conditionRow.locked, true);
  assert.deepEqual(conditionRow.sources, [{ effectId: null, name: "Prone", value: -2 }]);

  const healthy = effectModifierParts(makeActor(), ["skill.all"]);
  assert.equal(healthy.some(part => part.label === "Condition"), false,
    "no Condition row without a penalizing condition");

  // Resistance / Death Checks read their modifiers directly, not through
  // effectModifierParts; the helper's penalty must therefore never leak into
  // those roll flows. Verified structurally on the consumers.
  const { readFile } = await import("node:fs/promises");
  const [deathCheck, spellCast] = await Promise.all([
    readFile(new URL("../module/rules/death-check.mjs", import.meta.url), "utf8"),
    readFile(new URL("../module/rules/spell-cast.mjs", import.meta.url), "utf8")
  ]);
  assert.doesNotMatch(deathCheck, /effectModifierParts|sw25ConditionActionCheckPenalty/,
    "Death Checks never receive the prone Action Check penalty");
  assert.match(spellCast, /effectModifierParts\(/,
    "Spellcasting (an Action Check) does use the shared Action Check helper");
}

console.log("=== Condition consumers: condition.* destination keys ===");

{
  for (const id of SW25_CONDITION_IDS) {
    const entry = EFFECT_TARGETS[`condition.${id}`];
    assert.ok(entry, `missing condition destination: ${id}`);
    assert.equal(entry.group, "special");
    assert.equal(entry.nature, "special");
    assert.equal(entry.treatment, "reserved");
    const resolved = resolveSw25EffectTargetKey(`condition.${id}`);
    assert.equal(resolved.ok, true);
    assert.equal(resolved.code, "reserved-target");
    assert.equal(resolved.target, entry);
  }
  assert.equal(resolveSw25EffectTargetKey("condition.petrified").code, "unknown-target",
    "the condition prefix is validated against the closed vocabulary");
  assert.equal(resolveSw25EffectTargetKey("condition.sleeping").ok, false);
  assert.equal(resolveSw25EffectTargetKey("special.damageMatrix").code, "reserved-target",
    "other reserved families keep their behaviour");
}

console.log("=== Condition consumers: EffectService persistence and rejection ===");

const created = [];
let nextEffectNumber = 0;
const makeTarget = () => {
  const actor = {
    uuid: "Actor.target",
    name: "Target",
    effects: [],
    created: [],
    deleted: [],
    async createEmbeddedDocuments(type, documents) {
      assert.equal(type, "ActiveEffect");
      const createdDocuments = documents.map(document => {
        const id = `created-${++nextEffectNumber}`;
        return {
          ...document,
          id,
          uuid: `Actor.target.ActiveEffect.${id}`
        };
      });
      actor.created.push(...createdDocuments);
      created.push(...createdDocuments);
      actor.effects.push(...createdDocuments.map(document => ({
        id: document.id,
        type: "sw25Effect",
        system: document.system
      })));
      return createdDocuments;
    },
    async deleteEmbeddedDocuments(type, ids) {
      assert.equal(type, "ActiveEffect");
      actor.deleted.push(...ids);
      actor.effects = actor.effects.filter(effect => !ids.includes(effect.id));
      return ids;
    }
  };
  return actor;
};

{
  // One cast -> one stacking decision -> one effect per condition.
  const stored = await applySw25Effect(makeTarget(), {
    family: "Sleep Cloud",
    rank: 0,
    cast: { successValue: 0 },
    successValueSource: "none",
    conditions: ["asleep", "prone"],
    durationScale: "rounds",
    initialDuration: 3,
    durationAnchor: { regime: "roundEnd" }
  });
  assert.equal(stored.ok, true, JSON.stringify(stored));
  assert.equal(created.length, 2, "Sleep Cloud creates one effect per condition");
  assert.deepEqual(created.map(effect => effect.system.condition), ["asleep", "prone"]);
  for (const effect of created) {
    assert.equal(effect.system.durationScale, "rounds");
    assert.equal(effect.system.initialDuration, 3);
    assert.equal(effect.system.remainingDuration, 3);
  }
  assert.equal(stored.effectId, created[0].id);
  assert.deepEqual(stored.effectIds, created.map(effect => effect.id));

  // The single-condition payload keeps working for manual/configured effects.
  const single = await applySw25Effect(makeTarget(), {
    family: "Deafness",
    rank: 0,
    cast: { successValue: 0 },
    condition: "deafened"
  });
  assert.equal(single.ok, true, JSON.stringify(single));
  assert.equal(created.at(-1).system.condition, "deafened");

  const countBefore = created.length;
  const rejected = await applySw25Effect(makeTarget(), {
    family: "Sleep Cloud",
    cast: { successValue: 0 },
    condition: "petrified"
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, "unknown-condition");

  const rejectedList = await applySw25Effect(makeTarget(), {
    family: "Sleep Cloud",
    cast: { successValue: 0 },
    conditions: ["asleep", "petrified"]
  });
  assert.equal(rejectedList.ok, false);
  assert.equal(rejectedList.code, "unknown-condition");

  const ambiguous = await applySw25Effect(makeTarget(), {
    family: "Sleep Cloud",
    cast: { successValue: 0 },
    condition: "asleep",
    conditions: ["asleep", "prone"]
  });
  assert.equal(ambiguous.ok, false, "condition and conditions are mutually exclusive");
  assert.equal(ambiguous.code, "invalid-application");
  assert.equal(created.length, countBefore, "a rejected condition writes nothing");
}

{
  // Recasting the same spell replaces the WHOLE previous application (both
  // condition effects) through a single stacking decision.
  registerSw25StackingResolver(resolveSw25Stacking);
  const target = makeTarget();
  const previous = {
    id: "old-sleep",
    type: "sw25Effect",
    system: {
      family: "Sleep Cloud",
      rank: 0,
      durationScale: "rounds",
      initialDuration: 3,
      remainingDuration: 3
    }
  };
  target.effects.push(previous);
  const replaced = await applySw25Effect(target, {
    family: "Sleep Cloud",
    rank: 0,
    cast: { successValue: 0 },
    conditions: ["asleep", "prone"],
    durationScale: "rounds",
    initialDuration: 3,
    durationAnchor: { regime: "roundEnd" },
    acceptReplace: true
  });
  assert.equal(replaced.ok, true, JSON.stringify(replaced));
  assert.deepEqual(replaced.replacedIds, ["old-sleep"]);
  assert.deepEqual(target.deleted, ["old-sleep"], "the previous cast is removed as one plan");
  assert.deepEqual(target.created.map(document => document.system.condition), ["asleep", "prone"]);
  registerSw25StackingResolver(null);
}

console.log("=== Condition consumers: cast integration (curated spells only) ===");

{
  const spells = new Map([
    ["Item.deafness", { uuid: "Item.deafness", name: "Deafness", system: { duration: "3 minutes (18 r)", resistance: "Neg" } }],
    ["Item.sleep-cloud", { uuid: "Item.sleep-cloud", name: "Sleep Cloud", system: { duration: "Instant/30 seconds (3 rounds)", resistance: "Neg" } }],
    ["Item.plain-buff", { uuid: "Item.plain-buff", name: "Plain Buff", system: { duration: "3 minutes (18 r)", resistance: "" } }]
  ]);
  globalThis.game = {
    ...globalThis.game,
    items: { get: uuid => spells.get(uuid) ?? null }
  };
  const actors = new Map();
  globalThis.fromUuid = async uuid => actors.get(uuid) ?? spells.get(uuid) ?? null;

  assert.equal(hasCastPersistentComponent(spells.get("Item.deafness")), true,
    "Deafness creates a persistent condition effect despite having no Instant/ part");
  assert.equal(hasCastPersistentComponent(spells.get("Item.sleep-cloud")), true);
  assert.equal(hasCastPersistentComponent(spells.get("Item.plain-buff")), false,
    "a timed spell with no rider/condition registration keeps creating nothing");

  const deafnessTarget = makeTarget();
  deafnessTarget.uuid = "Actor.deaf";
  actors.set("Actor.deaf", deafnessTarget);
  await applyInstantXPersistentEffect(deafnessTarget, {
    spellUuid: "Item.deafness",
    casterUuid: "Actor.caster",
    successValue: 0,
    successValueSource: "none"
  });
  assert.equal(deafnessTarget.created.length, 1, "Deafness creates one effect");
  assert.equal(deafnessTarget.created[0].system.condition, "deafened");

  const sleepTarget = makeTarget();
  sleepTarget.uuid = "Actor.sleep";
  actors.set("Actor.sleep", sleepTarget);
  await applyInstantXPersistentEffect(sleepTarget, {
    spellUuid: "Item.sleep-cloud",
    casterUuid: "Actor.caster",
    successValue: 0,
    successValueSource: "none"
  });
  assert.equal(sleepTarget.created.length, 2, "Sleep Cloud creates one effect per condition");
  assert.deepEqual(sleepTarget.created.map(effect => effect.system.condition), ["asleep", "prone"],
    "asleep and prone are separate effect records (one state each)");

  const buffTarget = makeTarget();
  buffTarget.uuid = "Actor.buff";
  actors.set("Actor.buff", buffTarget);
  await applyInstantXPersistentEffect(buffTarget, {
    spellUuid: "Item.plain-buff",
    casterUuid: "Actor.caster",
    successValue: 0,
    successValueSource: "none"
  });
  assert.equal(buffTarget.created.length, 0, "an unregistered timed spell creates nothing");

  // Cast integration honours resistance: only targets that failed (or chose
  // to accept) receive the condition effects (CR II p. 329 / Magus Arts p. 97).
  const resisted = makeTarget();
  resisted.uuid = "Actor.resisted";
  const eligible = makeTarget();
  eligible.uuid = "Actor.eligible";
  actors.set("Actor.resisted", resisted);
  actors.set("Actor.eligible", eligible);
  await createCastEffects({
    spell: spells.get("Item.sleep-cloud"),
    caster: { uuid: "Actor.caster", name: "Caster" },
    targetResults: [
      { target: resisted, resisted: true },
      { target: eligible, resisted: false }
    ],
    successValue: 0,
    successValueSource: "none"
  });
  assert.equal(resisted.created.length, 0, "a resisted target receives no condition effect");
  assert.equal(eligible.created.length, 2, "the non-resisted target receives both conditions");
  assert.deepEqual(eligible.created.map(effect => effect.system.condition), ["asleep", "prone"]);
  const castIds = new Set(eligible.created.map(effect => effect.system.castId));
  assert.equal(castIds.size, 1, "both effects belong to the same casting identity");
  assert.equal([...castIds][0] !== null, true, "the casting identity is recorded");
}

console.log("effects-condition-consumers: all checks passed");
