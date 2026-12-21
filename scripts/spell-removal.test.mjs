// Phase 8 (M13): the removal binding reader + caster-holds helper (headless).
//
// `module/rules/spell-removal.mjs` is PURE: it reads the shipped spell
// mechanics bindings (import-safe without Foundry) and exposes the seam
// `__setSw25RemovalBindingSourceForTests` so suites can inject fixture
// bindings before the data pass promotes the real rows (established pattern:
// barrier-crossing / movement-restrictions env seams).

import assert from "node:assert/strict";

// Minimal Foundry environment: spell-removal.mjs transitively imports the
// effect relay/service chain (same stub pattern as effect-cancellation-service
// and wordbreak-effect-service). The declare/resolve flow reads `game` at
// call time; the GM view keeps gmOnly effects visible.
globalThis.foundry = {
  data: { ActiveEffectTypeDataModel: class {} },
  utils: {
    escapeHTML: value => String(value ?? ""),
    fromUuidSync: () => null
  }
};
globalThis.game = { user: { isGM: true }, actors: [] };

const {
  sw25SpellRemovalBinding,
  sw25CasterHoldsRemovalSpell,
  __setSw25RemovalBindingSourceForTests,
  __resetSw25RemovalBindingSourceForTests
} = await import("../module/rules/spell-removal.mjs");

function row(overrides = {}) {
  return {
    id: "M13",
    reviewState: "rule-validated",
    params: { contested: true, effectTypes: "poison", scope: "one" },
    ruleCitation: "CR I p. 233",
    ...overrides
  };
}

function entry(rows, key = "cure poison") {
  return { key, mechanics: rows };
}

try {
  // Real lookup, no fixture: an unknown spell name resolves nothing.
  assert.equal(sw25SpellRemovalBinding({ name: "Definitely Not A Removal Spell" }), null);
  assert.equal(sw25SpellRemovalBinding(null), null);

  __setSw25RemovalBindingSourceForTests(() => entry([row()]));
  const bound = sw25SpellRemovalBinding({ name: "Cure Poison" });
  assert.deepEqual(bound, {
    effectTypes: ["poison"],
    contested: true,
    scope: "one",
    threshold: null,
    citation: "CR I p. 233"
  });

  // Drift safety: an `auto` M13 row drives nothing.
  __setSw25RemovalBindingSourceForTests(() => entry([row({ reviewState: "auto" })]));
  assert.equal(sw25SpellRemovalBinding({ name: "x" }), null, "an auto M13 row is inert");

  // A foreign mechanic family is not a removal binding.
  __setSw25RemovalBindingSourceForTests(() => entry([row({ id: "M01" })]));
  assert.equal(sw25SpellRemovalBinding({ name: "x" }), null, "a foreign mechanic is inert");

  // Missing structured params are inert (unstructured never drives behavior).
  __setSw25RemovalBindingSourceForTests(() => entry([row({ params: {} })]));
  assert.equal(sw25SpellRemovalBinding({ name: "x" }), null, "params-less M13 is inert");
  __setSw25RemovalBindingSourceForTests(() => entry([row({ params: { contested: true } })]));
  assert.equal(sw25SpellRemovalBinding({ name: "x" }), null, "no effectTypes means nothing removable");

  // Multiple M13 rows: auto rows are ignored and the FIRST rule-validated
  // one wins (the promoted removal-behavior row).
  __setSw25RemovalBindingSourceForTests(() => entry([
    row({ reviewState: "auto", params: {} }),
    row({ params: { contested: true, effectTypes: "poison, psychic", scope: "all" }, ruleCitation: "CR II p. 178" })
  ]));
  const multi = sw25SpellRemovalBinding({ name: "x" });
  assert.deepEqual(multi.effectTypes, ["poison", "psychic"], "comma-separated types normalize to a lowercase list");
  assert.equal(multi.scope, "all");
  assert.equal(multi.citation, "CR II p. 178");

  // Curse-only types leave nothing removable.
  __setSw25RemovalBindingSourceForTests(() => entry([row({ params: { contested: true, effectTypes: "curse" } })]));
  assert.equal(sw25SpellRemovalBinding({ name: "x" }), null, "a curse-only binding removes nothing (CR I p. 174)");

  // Threshold coercion: integer >= 0 kept; anything else null.
  __setSw25RemovalBindingSourceForTests(() => entry([row({ params: { contested: false, effectTypes: "poison", threshold: 15 } })]));
  assert.equal(sw25SpellRemovalBinding({ name: "x" }).threshold, 15);
  __setSw25RemovalBindingSourceForTests(() => entry([row({ params: { contested: false, effectTypes: "poison", threshold: "15" } })]));
  assert.equal(sw25SpellRemovalBinding({ name: "x" }).threshold, 15, "a numeric string threshold coerces");
  __setSw25RemovalBindingSourceForTests(() => entry([row({ params: { contested: false, effectTypes: "poison", threshold: "abc" } })]));
  assert.equal(sw25SpellRemovalBinding({ name: "x" }).threshold, null);
  __setSw25RemovalBindingSourceForTests(() => entry([row({ params: { contested: false, effectTypes: "poison", threshold: -1 } })]));
  assert.equal(sw25SpellRemovalBinding({ name: "x" }).threshold, null);

  // Caster-holds: the caster needs an item whose promoted binding covers ALL
  // requested types.
  const casterItem = { name: "Cure Poison", type: "spell", system: {} };
  __setSw25RemovalBindingSourceForTests(item => item === casterItem ? entry([row()]) : null);
  const caster = { items: [casterItem] };
  assert.equal(sw25CasterHoldsRemovalSpell(caster, ["poison"]), true);
  assert.equal(sw25CasterHoldsRemovalSpell(caster, ["POISON"]), true, "requested types normalize");
  assert.equal(sw25CasterHoldsRemovalSpell(caster, ["psychic"]), false, "an uncovered type authorizes nothing");
  assert.equal(sw25CasterHoldsRemovalSpell(caster, ["poison", "psychic"]), false, "ALL requested types must be covered");
  assert.equal(sw25CasterHoldsRemovalSpell(caster, []), false, "an empty request authorizes nothing");
  assert.equal(sw25CasterHoldsRemovalSpell({ items: [] }, ["poison"]), false);
  assert.equal(sw25CasterHoldsRemovalSpell(null, ["poison"]), false);
} finally {
  __resetSw25RemovalBindingSourceForTests();
}

// ── Cast flow: declare + resolve for the two REAL exemplar bindings ────────
//
// The promoted data (cure poison: poison/scope one — CR I p. 233; calm:
// psychic/scope all — CR II p. 178) drives the flow. The relay operation is
// injected (wordbreak precedent); the REAL bindings are the behavior source.

const { sw25DeclareRemoval, sw25ResolveRemoval } = await import("../module/rules/spell-removal.mjs");

const curePoisonSpell = { name: "Cure Poison", type: "spell", system: {} };
const calmSpell = { name: "Calm", type: "spell", system: {} };
const autoSpell = { name: "Poison Cloud", type: "spell", system: {} }; // M13 still auto

function flowEffect(id, effectType, successValue = 10, extra = {}) {
  return {
    type: "sw25Effect",
    id,
    name: extra.name ?? id,
    system: {
      family: id,
      effectType,
      successValue,
      successValueSource: "check",
      gmOnly: false,
      ...(extra.system ?? {})
    }
  };
}

function flowActor(id, effects) {
  return { id, uuid: `Actor.${id}`, name: id, effects: [...effects] };
}

{
  // Drift safety: an `auto` M13 binding enables NOTHING.
  const target = flowActor("auto-target", [flowEffect("poisoned", "poison")]);
  const declared = await sw25DeclareRemoval({ spell: autoSpell, targets: [target], dialogs: {
    declareEffect: async () => { throw new Error("an auto binding must not open a declaration"); }
  } });
  assert.deepEqual(declared, { cancelled: false, declarations: [] });
  const resolved = await sw25ResolveRemoval({
    spell: autoSpell, targets: [target], successValue: 12,
    declared: [{ actorUuid: target.uuid, effectId: "poisoned" }],
    effectOperation: async () => { throw new Error("an auto binding must not request removal"); }
  });
  assert.deepEqual(resolved, []);
  console.log("  binding gate: an auto M13 spell declares and removes nothing");
}

{
  // Scope one (Cure Poison): only poison-type effects are offered; the curse
  // and the psychic effect never reach the declaration.
  const target = flowActor("poison-target", [
    flowEffect("venom", "poison", 10, { name: "Venom Probe" }),
    flowEffect("hex", "curse", 1, { name: "Curse Probe" }),
    flowEffect("terror", "psychic", 1, { name: "Psychic Probe" })
  ]);
  const offered = [];
  const declared = await sw25DeclareRemoval({
    spell: curePoisonSpell,
    targets: [target],
    dialogs: {
      declareEffect: async ({ candidates }) => {
        offered.push(...candidates.map(candidate => `${candidate.target.name}:${candidate.effect.id}`));
        const chosen = candidates.find(candidate => candidate.effect.id === "venom");
        return { selection: { actorUuid: chosen.target.uuid, effectId: chosen.effect.id } };
      }
    }
  });
  assert.deepEqual(offered, ["poison-target:venom"], "only the poison effect is declaration-eligible");
  assert.deepEqual(declared, { cancelled: false, declarations: [{ actorUuid: target.uuid, effectId: "venom" }] });

  // "Do not remove any" casts on without a declaration; a cancelled dialog
  // aborts before any cost.
  const none = await sw25DeclareRemoval({ spell: curePoisonSpell, targets: [target], dialogs: { declareEffect: async () => ({ selection: null }) } });
  assert.deepEqual(none, { cancelled: false, declarations: [] });
  const cancelled = await sw25DeclareRemoval({ spell: curePoisonSpell, targets: [target], dialogs: { declareEffect: async () => ({ cancelled: true }) } });
  assert.deepEqual(cancelled, { cancelled: true, declarations: [] });
  console.log("  scope one: type-filtered declaration; none/cancel semantics");
}

{
  // Scope all (Calm): NO dialog; every eligible psychic effect is declared.
  let dialogCalls = 0;
  const target = flowActor("psychic-target", [
    flowEffect("fear", "psychic", 8, { name: "Fear Probe" }),
    flowEffect("confusion", "psychic", 12, { name: "Confusion Probe" }),
    flowEffect("venom", "poison", 1, { name: "Venom Probe" })
  ]);
  const declared = await sw25DeclareRemoval({
    spell: calmSpell,
    targets: [target],
    dialogs: { declareEffect: async () => { dialogCalls += 1; return { cancelled: true }; } }
  });
  assert.equal(dialogCalls, 0, "scope all never opens the chooser");
  assert.deepEqual(declared.declarations.map(declaration => declaration.effectId), ["fear", "confusion"]);
  console.log("  scope all: every eligible effect declared without a dialog");
}

{
  // Resolve: recorded SV beaten → relay cancel with the removal contract; the
  // ack decides. The effect is removed through the injected operation.
  const target = flowActor("resolve-target", [flowEffect("venom", "poison", 10, { name: "Venom Probe" })]);
  const operations = [];
  const lines = await sw25ResolveRemoval({
    spell: curePoisonSpell,
    targets: [target],
    successValue: 11,
    declared: [{ actorUuid: target.uuid, effectId: "venom" }],
    caster: { uuid: "Actor.caster" },
    effectOperation: async (operation, payload) => {
      operations.push({ operation, payload });
      target.effects.length = 0;
      return { ok: true, code: "cancelled", reason: "the effect is cancelled.", removedCount: 1, failedCount: 0 };
    }
  });
  assert.equal(operations.length, 1);
  assert.equal(operations[0].operation, "cancel");
  assert.equal(operations[0].payload.mechanism, "removal");
  assert.deepEqual(operations[0].payload.removalTypes, ["poison"]);
  assert.equal(operations[0].payload.attemptSuccessValue, 11);
  assert.equal(operations[0].payload.casterUuid, "Actor.caster");
  assert.equal(lines.length, 1);
  assert.equal(lines[0].cancelled, true);
  assert.equal(lines[0].resisted, false);
  assert.equal(lines[0].cancellation, true);
  console.log("  resolve: beaten recorded SV → relay removal, cancelled line");
}

{
  // Tie: the local comparison resists WITHOUT a relay round trip.
  const target = flowActor("tie-target", [flowEffect("venom", "poison", 10, { name: "Venom Probe" })]);
  let operationCalls = 0;
  const lines = await sw25ResolveRemoval({
    spell: curePoisonSpell,
    targets: [target],
    successValue: 10,
    declared: [{ actorUuid: target.uuid, effectId: "venom" }],
    effectOperation: async () => { operationCalls += 1; return { ok: true, code: "cancelled" }; }
  });
  assert.equal(operationCalls, 0, "a locally resisted attempt never contacts the relay");
  assert.equal(lines.length, 1);
  assert.equal(lines[0].cancelled, false);
  assert.equal(lines[0].resisted, true);
  assert.equal(target.effects.length, 1, "the effect stays");
  console.log("  resolve: tie survives locally without a relay call");
}

{
  // The ack is authoritative: resisted and missing-success-value map to their
  // established texts; a rejection is reported, never presented as success.
  const target = flowActor("ack-target", [
    flowEffect("venom-a", "poison", 2, { name: "Venom A" }),
    flowEffect("venom-b", "poison", 2, { name: "Venom B" }),
    flowEffect("venom-c", "poison", 2, { name: "Venom C" })
  ]);
  const lines = await sw25ResolveRemoval({
    spell: curePoisonSpell,
    targets: [target],
    successValue: 12,
    declared: [
      { actorUuid: target.uuid, effectId: "venom-a" },
      { actorUuid: target.uuid, effectId: "venom-b" },
      { actorUuid: target.uuid, effectId: "venom-c" }
    ],
    effectOperation: async (_operation, payload) => {
      if (payload.effectId === "venom-a") return { ok: true, code: "resisted", reason: "the effect was not cancelled." };
      if (payload.effectId === "venom-b") return { ok: false, code: "missing-success-value", error: "no value." };
      return { ok: false, code: "not-eligible", error: "rejected." };
    }
  });
  assert.equal(lines.length, 3, "every declared effect gets a line; one rejection never stops the loop");
  assert.equal(lines[0].resisted, true);
  assert.match(lines[1].summary, /Success Value is not recorded/);
  assert.match(lines[2].summary, /removal failed/i);
  console.log("  resolve: ack resisted / missing-success-value / rejection mapping");
}

{
  // Stale declaration: the effect vanished between declare and resolve.
  const target = flowActor("stale-target", []);
  let operationCalls = 0;
  const lines = await sw25ResolveRemoval({
    spell: curePoisonSpell,
    targets: [target],
    successValue: 12,
    declared: [{ actorUuid: target.uuid, effectId: "gone" }],
    effectOperation: async () => { operationCalls += 1; return { ok: true, code: "cancelled" }; }
  });
  assert.equal(operationCalls, 0);
  assert.equal(lines.length, 1);
  assert.match(lines[0].summary, /no longer a valid target/);
  console.log("  resolve: a stale declaration is reported and never compared");
}

{
  // Scope-all partial failure (Calm): the first effect is rejected by the GM,
  // the second is cancelled — both lines, loop continued.
  const target = flowActor("calm-target", [
    flowEffect("fear", "psychic", 8, { name: "Fear Probe" }),
    flowEffect("confusion", "psychic", 2, { name: "Confusion Probe" })
  ]);
  const lines = await sw25ResolveRemoval({
    spell: calmSpell,
    targets: [target],
    successValue: 12,
    declared: [
      { actorUuid: target.uuid, effectId: "fear" },
      { actorUuid: target.uuid, effectId: "confusion" }
    ],
    effectOperation: async (_operation, payload) => {
      if (payload.effectId === "fear") return { ok: false, code: "not-eligible", error: "rejected." };
      target.effects = target.effects.filter(effect => effect.id !== "confusion");
      return { ok: true, code: "cancelled", reason: "the effect is cancelled.", removedCount: 1, failedCount: 0 };
    }
  });
  assert.equal(lines.length, 2);
  assert.match(lines[0].summary, /removal failed/i);
  assert.equal(lines[1].cancelled, true);
  console.log("  scope all: partial failure keeps the remaining contests");
}

console.log("spell-removal.test.mjs: binding reader + caster-holds + flow assertions passed.");
