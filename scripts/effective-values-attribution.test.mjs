// Sword World 2.5 - per-effect attribution of active sw25Effects (chat cards).
//
// Exercises sw25ActiveEffectSources(actor, keys) in
// module/effects/effective-values.mjs: a READ-ONLY per-effect view over the same
// active effects the prepared ledger (DEC-28) processes, used so roll chat cards
// can attribute a locked "Effects" row to its sources (e.g. "Effects: -4 (Freeze)").
//
// Semantics MUST mirror the ledger exactly: add/subtract with finite values only,
// known arithmetic catalog keys only (unknown/reserved never apply), disabled
// effects skipped, non-sw25Effect types skipped, each effect counted once, and an
// effect whose net contribution for the requested keys is 0 is excluded.

import assert from "node:assert/strict";

globalThis.foundry = {
  data: {
    ActiveEffectTypeDataModel: class ActiveEffectTypeDataModelStub {}
  },
  utils: { escapeHTML: value => String(value) }
};

const { SW25_EFFECT_SUBTYPE } = await import("../module/effects/effect-model.mjs");
const effectiveValues = await import("../module/effects/effective-values.mjs");
const { sw25ActiveEffectSources } = effectiveValues;

const record = label => console.log(`  ${label}`);

// ── Mock factories (same shape as effects-targets.test.mjs) ─────────────────

let nextEffectId = 1;
const sw25Effect = (changes, options = {}) => ({
  id: options.id ?? `ef-${nextEffectId++}`,
  type: options.type ?? SW25_EFFECT_SUBTYPE,
  name: options.name ?? "Probe Effect",
  disabled: options.disabled ?? false,
  system: { changes, ...(options.system ?? {}) }
});

const makeActor = (effects = []) => ({
  id: "actor-1",
  name: "Probe",
  type: "character",
  effects,
  system: {}
});

// ── Single effect attributed by name ────────────────────────────────────────

{
  const actor = makeActor([
    sw25Effect([{ key: "skill.all", type: "add", value: -4 }], { name: "Freeze" })
  ]);
  const sources = sw25ActiveEffectSources(actor, ["skill.all", "combat.accuracy"]);
  assert.equal(sources.length, 1);
  assert.deepEqual(sources[0], { effectId: sources[0].effectId, name: "Freeze", value: -4 });
  assert.equal(typeof sources[0].effectId, "string");
  record("one active effect -> one source entry { effectId, name, value }");
}

// ── Two effects on the same key: two entries, order preserved ───────────────

{
  const actor = makeActor([
    sw25Effect([{ key: "skill.all", type: "add", value: -4 }], { name: "Freeze" }),
    sw25Effect([{ key: "skill.all", type: "add", value: 2 }], { name: "Bless" })
  ]);
  const sources = sw25ActiveEffectSources(actor, ["skill.all"]);
  assert.deepEqual(sources.map(s => [s.name, s.value]), [["Freeze", -4], ["Bless", 2]]);
  record("two effects on skill.all -> two source entries");
}

// ── One effect with several changes on the requested keys: ONE summed entry ─

{
  const actor = makeActor([
    sw25Effect([
      { key: "skill.all", type: "add", value: -4 },
      { key: "combat.accuracy", type: "add", value: 3 }
    ], { name: "Hybrid" })
  ]);
  const sources = sw25ActiveEffectSources(actor, ["skill.all", "combat.accuracy"]);
  assert.equal(sources.length, 1, "one effect is one source entry, not one per change");
  assert.deepEqual([sources[0].name, sources[0].value], ["Hybrid", -1]);
  record("several matching changes of one effect sum into a single source");
}

// ── Changes on keys OUTSIDE the requested set are ignored ───────────────────

{
  const actor = makeActor([
    sw25Effect([
      { key: "combat.accuracy", type: "add", value: 3 },
      { key: "combat.evasion", type: "add", value: 5 }
    ], { name: "Split" })
  ]);
  const sources = sw25ActiveEffectSources(actor, ["skill.all", "combat.accuracy"]);
  assert.deepEqual(sources.map(s => [s.name, s.value]), [["Split", 3]], "evasion not requested -> not attributed");
  assert.deepEqual(sw25ActiveEffectSources(actor, ["combat.evasion"]), [{ effectId: sources[0].effectId, name: "Split", value: 5 }]);
  record("only the requested catalog keys are attributed");
}

// ── subtract negates; non-finite / unsupported types never attribute ────────

{
  const actor = makeActor([
    sw25Effect([
      { key: "skill.all", type: "subtract", value: 4 },
      { key: "combat.accuracy", type: "multiply", value: 3 },
      { key: "combat.evasion", type: "add", value: "x" }
    ], { name: "Mixed" })
  ]);
  const sources = sw25ActiveEffectSources(actor, ["skill.all", "combat.accuracy", "combat.evasion"]);
  assert.deepEqual(sources.map(s => [s.name, s.value]), [["Mixed", -4]], "subtract -> -4; multiply and non-numeric skipped");
  record("subtract negates; unsupported types/values are never attributed");
}

// ── Disabled effects, foreign subtypes, duplicates, unknown/reserved keys ────

{
  const actor = makeActor([
    sw25Effect([{ key: "skill.all", type: "add", value: -4 }], { name: "Freeze", disabled: true }),
    sw25Effect([{ key: "skill.all", type: "add", value: 9 }], { name: "Base", type: "base" }),
    sw25Effect([{ key: "made.up.key", type: "add", value: 7 }], { name: "Unknown" }),
    sw25Effect([{ key: "special.powerTable", type: "add", value: 5 }], { name: "Reserved" }),
    sw25Effect([{ key: "skill.all", type: "add", value: 2 }], { name: "Bless" })
  ]);
  const sources = sw25ActiveEffectSources(actor, ["skill.all"]);
  assert.deepEqual(sources.map(s => [s.name, s.value]), [["Bless", 2]],
    "disabled / non-sw25Effect / unknown / reserved never attribute");
  record("disabled, foreign subtype, unknown and reserved keys are skipped");
}

// ── Net-zero effect is excluded; stub actors and unknown requested keys ─────

{
  const actor = makeActor([
    sw25Effect([{ key: "skill.all", type: "add", value: 2 }], { name: "Bless" }),
    sw25Effect([{ key: "skill.all", type: "add", value: -2 }], { name: "Weaken" })
  ]);
  // Each effect individually nets non-zero, so both appear...
  assert.equal(sw25ActiveEffectSources(actor, ["skill.all"]).length, 2);
  // ...but a single effect with +2 and -2 on the same key nets 0 -> excluded.
  const netZero = makeActor([
    sw25Effect([
      { key: "skill.all", type: "add", value: 2 },
      { key: "combat.accuracy", type: "add", value: -2 }
    ], { name: "NetZero" })
  ]);
  assert.deepEqual(sw25ActiveEffectSources(netZero, ["skill.all", "combat.accuracy"]), []);
  assert.deepEqual(sw25ActiveEffectSources(makeActor([]), ["skill.all"]), []);
  assert.deepEqual(sw25ActiveEffectSources({ system: {} }, ["skill.all"]), [], "stub without effects -> []");
  assert.deepEqual(sw25ActiveEffectSources(actor, ["made.up.key"]), [], "unknown requested key -> []");
  assert.deepEqual(sw25ActiveEffectSources(actor, "skill.all"), sw25ActiveEffectSources(actor, ["skill.all"]), "a single key string works too");
  record("net-zero effects, empty actors, stubs and unknown requested keys -> []");
}

// ── Map/Collection effects containers and duplicate documents ───────────────

{
  const freeze = sw25Effect([{ key: "skill.all", type: "add", value: -4 }], { name: "Freeze" });
  const asMap = makeActor(new Map([[freeze.id, freeze], [freeze.id, freeze]]));
  const sources = sw25ActiveEffectSources(asMap, ["skill.all"]);
  assert.equal(sources.length, 1, "the same effect document is never counted twice");
  assert.equal(sources[0].value, -4);
  const asContents = makeActor({ contents: [freeze] });
  assert.equal(sw25ActiveEffectSources(asContents, ["skill.all"]).length, 1);
  record("Map / {contents} containers and duplicate documents handled once");
}

console.log("effective-values-attribution.test.mjs: all attribution assertions passed.");
