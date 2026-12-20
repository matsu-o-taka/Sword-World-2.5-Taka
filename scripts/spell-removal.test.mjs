// Phase 8 (M13): the removal binding reader + caster-holds helper (headless).
//
// `module/rules/spell-removal.mjs` is PURE: it reads the shipped spell
// mechanics bindings (import-safe without Foundry) and exposes the seam
// `__setSw25RemovalBindingSourceForTests` so suites can inject fixture
// bindings before the data pass promotes the real rows (established pattern:
// barrier-crossing / movement-restrictions env seams).

import assert from "node:assert/strict";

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

console.log("spell-removal.test.mjs: binding reader + caster-holds assertions passed.");
