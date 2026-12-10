// Phase 3 (M01/M02/M03) — resource-flow primitives: the MP path alongside the
// HP path. Plan 2026-11-28-spell-mechanics-catalogue-implementation Phase 3.
//
// Rule basis (PDF-verified 2026-12-09, printed page = PDF page):
// - CR I p. 158: "A character's MP can be reduced to zero, but not lower." —
//   MP damage CLAMPS AT ZERO (unlike HP damage, which may go below zero for
//   the death rules), for characters and monster combat-style sections alike.
// - Monster sections carry per-section `mp {value, max}` (monster-parser.mjs
//   column 7 of the printed combat table).
// - MP healing mirrors the HP application rules: characters clamp to the
//   effective maximum with the overheal guard (current above maximum recovers
//   nothing and is never clamped down), monster sections receive the full
//   amount.
import assert from "node:assert/strict";

const chatCreations = [];
class MockRoll { constructor(formula) { this.formula = formula; this.dice = []; } async evaluate() { return this; } get total() { return 0; } async toMessage() {} }
globalThis.Roll = MockRoll;
globalThis.ChatMessage = {
  getSpeaker: ({ actor } = {}) => ({ actor }),
  async create(data) { chatCreations.push(data); return { id: `create-${chatCreations.length}` }; }
};
globalThis.foundry = {
  utils: {
    escapeHTML: value => String(value ?? ""),
    deepClone: value => structuredClone(value)
  }
};
globalThis.game = { actors: [], users: { activeGM: null }, user: { id: "test" } };
globalThis.canvas = { tokens: { placeables: [] } };
globalThis.ui = { notifications: { warn: () => {}, info: () => {}, error: () => {} } };

const { applyDamage, applyMpDamage, applyMpHealing } = await import("../module/combat/damage-application.mjs");

let count = 0;
const record = label => { count += 1; console.log(`ok ${count} - ${label}`); };

// ── Stub actors ─────────────────────────────────────────────────────────────

const character = (mp, max) => {
  const updates = [];
  return {
    name: "Test Mage", type: "character",
    system: { mp: { value: mp, max } },
    updates,
    update: async data => { updates.push(data); const key = Object.keys(data)[0]; const [, , prop] = key.split("."); actorSet(actor, prop, data[key]); return data; }
  };
};
// The stub mutates its own system so subsequent reads observe the write —
// `updateCharacterResourceValue` persists through Actor#update, and production
// reads always see the persisted value.
const actorSet = (actor, prop, value) => { actor.system.mp[prop] = value; };
let actor = null;

const monster = (sections) => {
  const updates = [];
  const self = {
    name: "Test Beast", type: "monster",
    system: { combatStyles: sections },
    updates,
    update: async data => { updates.push(data); self.system.combatStyles = foundry.utils.deepClone(data["system.combatStyles"]); return data; }
  };
  return self;
};
const section = (id, label, mpValue, mpMax = mpValue) => ({
  id, style: label, sectionLabel: label, hp: { value: 20, max: 20 }, mp: { value: mpValue, max: mpMax }
});

// ── applyMpDamage: characters ───────────────────────────────────────────────

console.log("=== applyMpDamage: character (CR I p. 158 clamp) ===");
{
  chatCreations.length = 0;
  actor = character(10, 20);
  const result = await applyMpDamage({ actor, total: 4 });
  assert.equal(result.applied, 4, "the full amount applies while MP stays above zero");
  assert.equal(result.next, 6, "MP after damage");
  assert.equal(actor.system.mp.value, 6, "the character's persisted MP is updated");
  assert.equal(chatCreations.length, 1, "one application card");
  assert.ok(chatCreations[0].content.includes("MP Damage Applied"), "the card names the MP damage");
  record("character MP damage reduces system.mp.value and reports the card");

  chatCreations.length = 0;
  actor = character(3, 20);
  const clamped = await applyMpDamage({ actor, total: 10 });
  assert.equal(clamped.next, 0, "CR I p. 158: MP is reduced to zero, but not lower");
  assert.equal(clamped.applied, 3, "only the available MP is lost (the overflow is not tracked)");
  assert.equal(actor.system.mp.value, 0);
  record("character MP damage clamps at zero (never below, unlike HP)");
}

// ── applyMpDamage: monster sections ─────────────────────────────────────────

console.log("=== applyMpDamage: monster sections ===");
{
  chatCreations.length = 0;
  const beast = monster([section("cs-1", "Bite", 8), section("cs-2", "Claw", 5)]);
  const result = await applyMpDamage({ actor: beast, total: 6, combatStyleId: "cs-2" });
  assert.equal(result.applied, 5, "the section clamps at zero: only its available MP is lost");
  assert.equal(result.next, 0, "section MP after damage");
  assert.equal(beast.system.combatStyles[1].mp.value, 0, "the targeted section is updated");
  assert.equal(beast.system.combatStyles[0].mp.value, 8, "the other section is untouched");
  assert.equal(chatCreations.length, 1);
  assert.ok(chatCreations[0].content.includes("Claw"), "the card names the damaged section");
  record("monster section MP damage targets the named section and clamps at zero");

  const first = monster([section("cs-1", "Bite", 8), section("cs-2", "Claw", 5)]);
  await applyMpDamage({ actor: first, total: 2 });
  assert.equal(first.system.combatStyles[0].mp.value, 6, "without a combatStyleId the first section receives the damage");
  record("monster MP damage without a section targets the first section");

  await assert.rejects(
    () => applyMpDamage({ actor: monster([section("cs-1", "Bite", 8)]), total: "abc" }),
    /invalid.*total|MP/i,
    "a non-numeric total is rejected"
  );
  const textSection = monster([{ id: "cs-1", style: "Bite", sectionLabel: "Bite", hp: { value: 20, max: 20 }, mp: { value: "—", max: "—" } }]);
  await assert.rejects(() => applyMpDamage({ actor: textSection, total: 3 }), /non-numeric MP/, "a non-numeric section MP is rejected like the HP path");
  record("invalid MP totals and non-numeric section MP are rejected");
}

// ── applyMpHealing: characters ──────────────────────────────────────────────

console.log("=== applyMpHealing: characters (overheal guard) ===");
{
  chatCreations.length = 0;
  actor = character(5, 20);
  const healed = await applyMpHealing({ actor, amount: 6 });
  assert.deepEqual(healed, { recovered: 6, next: 11, maximum: 20 }, "MP healing returns the application breakdown");
  assert.equal(actor.system.mp.value, 11);
  record("character MP healing recovers up to the effective maximum");

  chatCreations.length = 0;
  actor = character(18, 20);
  const partial = await applyMpHealing({ actor, amount: 6 });
  assert.equal(partial.recovered, 2, "healing clamps at the effective maximum");
  assert.equal(partial.next, 20);
  record("character MP healing clamps at the effective maximum");

  chatCreations.length = 0;
  actor = character(22, 20);
  const overhealed = await applyMpHealing({ actor, amount: 6 });
  assert.equal(overhealed.recovered, 0, "a current value above the maximum recovers nothing");
  assert.equal(overhealed.next, 22, "the overheal guard never clamps the current value down");
  assert.equal(actor.system.mp.value, 22);
  record("the overheal guard: MP above maximum recovers nothing and is conserved");
}

// ── applyMpHealing: monster sections ────────────────────────────────────────

console.log("=== applyMpHealing: monster sections ===");
{
  chatCreations.length = 0;
  const beast = monster([section("cs-1", "Bite", 8), section("cs-2", "Claw", 5, 9)]);
  const result = await applyMpHealing({ actor: beast, amount: 7, combatStyleId: "cs-2" });
  assert.equal(result.recovered, 7, "monster sections receive the full amount (HP-section precedent)");
  assert.equal(beast.system.combatStyles[1].mp.value, 12, "the targeted section is healed");
  assert.equal(beast.system.combatStyles[0].mp.value, 8, "the other section is untouched");
  record("monster section MP healing adds the full amount to the named section");
}

console.log("=== M02/M01 review transition (T2): the named spells carry structured params ===");
{
  // Stubs for the catalogue module, then the production lookup.
  globalThis.foundry.data ??= {
    ActiveEffectTypeDataModel: class {},
    fields: {
      NumberField: class {}, StringField: class {}, BooleanField: class {},
      DocumentUUIDField: class {}, SchemaField: class {}, ArrayField: class {},
      ObjectField: class {}, AnyField: class {}
    }
  };
  const { bindingsForSpell } = await import("../module/rules/spell-mechanics-catalog.mjs");

  const m02 = key => (bindingsForSpell(key)?.mechanics ?? []).filter(m => m.id === "M02");
  const m01 = key => (bindingsForSpell(key)?.mechanics ?? []).filter(m => m.id === "M01");

  // Cure Mortality (CR III p. 146): undead inversion, no critical; and the
  // full text also excludes Constructs and Magitechs ("No effect on
  // Constructs and Magitechs"); Resistance Neg — the inversion damage has
  // no resistance half-step.
  {
    const rows = m02("cure mortality");
    const driving = rows.find(m => m.reviewState === "rule-validated");
    assert.ok(driving, "cure mortality has a rule-validated M02 binding");
    assert.equal(driving.params.power, 70, "power 70 travels with the binding");
    assert.equal(driving.params.undeadInversion, true, "the undead inversion flag is structured");
    assert.deepEqual(driving.params.excludedTypes, ["construct", "magitech"],
      "Constructs and Magitechs are unaffected (CR III p. 146)");
    assert.ok(String(driving.ruleCitation).includes("p. 146"), "the citation names CR III p. 146");
  }

  // Healing Water (CR II p. 176): light fairy magic exclusion + manual mode.
  {
    const driving = m02("healing water").find(m => m.reviewState === "rule-validated");
    assert.ok(driving, "healing water has a rule-validated M02 binding");
    assert.deepEqual(driving.params.excludedTypes, ["construct", "magitech", "undead"],
      "light fairy magic excludes Constructs, Magitech, and Undead");
    assert.equal(driving.params.mode, "manual", "the healing happens via the drink action, not at cast");
  }

  // Transfer HP (wiki source; not in the project rulebooks).
  {
    const driving = m02("transfer hp").find(m => m.reviewState === "rule-validated");
    assert.ok(driving, "transfer hp has a rule-validated M02 binding");
    assert.deepEqual(driving.params.transfer, { min: 1, max: 30, multiplier: 2, split: "equal-down" },
      "transfer 1-30 HP, x2 to the target, split equally rounded down");
    assert.equal(driving.params.mode, undefined,
      "the heuristic prose mode key does not survive in the rule-validated row (review I-1)");
  }

  // Earth Heal II (CR III p. 139): express allowance.
  {
    const driving = m02("earth heal ii").find(m => m.reviewState === "rule-validated");
    assert.ok(driving, "earth heal ii has a rule-validated M02 binding");
    assert.deepEqual(driving.params.allowedTypes, ["undead", "magitech", "construct"],
      "Undead, Magitechs and Constructs CAN be healed by this spell");
    assert.equal(driving.params.power, 30);
  }

  // Cremation (CR II p. 136): +5 vs Undead/Magitech/Construct even on resist.
  {
    const rows = m01("cremation");
    const driving = rows.find(m => m.reviewState === "rule-validated" && m.params?.bonusVsType);
    assert.ok(driving, "cremation has a rule-validated M01 binding with bonusVsType");
    assert.deepEqual(driving.params.bonusVsType, { types: ["undead", "magitech", "construct"], value: 5, onResist: true },
      "+5 vs Undead/Magitech/Construct, applies even on a successful resistance");
    assert.equal(driving.params.power, 20, "power 20 travels with the binding");
    const duplicates = rows.filter(m => m.reviewState !== "rule-validated");
    assert.ok(duplicates.length >= 1, "the heuristic prose bonusVsType duplicate row stays non-driving");
    for (const dup of duplicates) {
      assert.equal(dup.reviewState, "auto", "duplicate heuristic rows stay auto (Phase 2 contract)");
    }
  }

  record("the 5 named M01/M02 bindings carry structured reviewed params (cited)");
}

console.log("=== M02 creature gate + healing behavior helpers (T3a) ===");
{
  const riders = await import("../module/rules/spell-riders.mjs");

  // The creature gate reads the driving M02 binding's structured lists.
  {
    const gate = riders.sw25SpellCreatureGate("Healing Water");
    assert.ok(gate, "healing water exposes a creature gate");
    assert.deepEqual(gate.excludedTypes, ["construct", "magitech", "undead"], "light fairy magic exclusion");
    assert.deepEqual(gate.allowedTypes, [], "no express allowance on healing water");
  }
  {
    const gate = riders.sw25SpellCreatureGate("Earth Heal II");
    assert.ok(gate, "earth heal ii exposes a creature gate");
    assert.deepEqual(gate.excludedTypes, [], "no exclusion on earth heal ii");
    assert.deepEqual(gate.allowedTypes, ["undead", "magitech", "construct"], "the express allowance travels");
  }
  assert.equal(riders.sw25SpellCreatureGate("Basic Healing"), null, "an auto M02 binding drives no gate");
  assert.equal(riders.sw25SpellCreatureGate("Not A Spell"), null, "an unknown spell drives no gate");

  // The matcher normalizes the free-text monsterType (plurals, slash-joined
  // classifications like "Constructs/Magitech", stray whitespace).
  assert.equal(riders.sw25CreatureTypeMatches("Constructs/Magitech", ["construct"]), true, "slash-joined classification matches");
  assert.equal(riders.sw25CreatureTypeMatches("Undead", ["magitech", "undead"]), true, "plain value matches");
  assert.equal(riders.sw25CreatureTypeMatches("Daemons", ["undead"]), false, "a different classification does not match");
  assert.equal(riders.sw25CreatureTypeMatches("", ["undead"]), false, "blank monsterType never matches (decision 3)");
  assert.equal(riders.sw25CreatureTypeMatches(null, ["undead"]), false, "a non-monster actor never matches");

  // The healing behavior carries the driving M02 params (fresh copies).
  {
    const behavior = riders.sw25SpellHealingBehavior("Cure Mortality");
    assert.ok(behavior, "cure mortality exposes healing behavior");
    assert.equal(behavior.undeadInversion, true, "the inversion flag drives");
  }
  {
    const behavior = riders.sw25SpellHealingBehavior("Transfer HP");
    assert.ok(behavior, "transfer hp exposes healing behavior");
    assert.deepEqual(behavior.transfer, { min: 1, max: 30, multiplier: 2, split: "equal-down" });
  }
  {
    const behavior = riders.sw25SpellHealingBehavior("Healing Water");
    assert.ok(behavior, "healing water exposes healing behavior");
    assert.equal(behavior.mode, "manual", "mode manual travels for the consumers");
    assert.deepEqual(behavior.excludedTypes, ["construct", "magitech", "undead"]);
  }
  assert.equal(riders.sw25SpellHealingBehavior("Basic Healing"), null, "an auto M02 binding drives no behavior");

  // Fresh copies: mutating the returned objects cannot corrupt the bindings.
  {
    const gate = riders.sw25SpellCreatureGate("Healing Water");
    gate.excludedTypes.push("humanoid");
    assert.deepEqual(riders.sw25SpellCreatureGate("Healing Water").excludedTypes,
      ["construct", "magitech", "undead"], "the gate returns fresh arrays");
  }

  record("creature gate, type matcher and healing behavior helpers drive from reviewed M02 bindings only");
}

console.log("=== M02 cast-time exclusion gate (T3b) ===");
{
  const cast = await import("../module/rules/spell-cast.mjs");
  const caster = { name: "Healer", type: "character", uuid: "Actor.caster", system: {}, items: [], effects: [] };
  const undead = { name: "Zombie", type: "monster", uuid: "Actor.zombie", system: { monsterType: "Undead" } };
  const golem = { name: "Golem", type: "monster", uuid: "Actor.golem", system: { monsterType: "Constructs/Magitech" } };
  const human = { name: "Adventurer", type: "character", uuid: "Actor.human", system: {} };
  const healingWater = { name: "Healing Water", uuid: "Item.healing-water", type: "spell", system: {} };

  const results = await cast.resolveCastTargets({
    caster, spell: healingWater, resistanceType: "none", successValue: 0, targets: [undead, golem, human]
  });
  assert.equal(results.length, 3, "every target receives an outcome");
  assert.equal(results[0].excluded, true, "the Undead target is excluded (light fairy magic)");
  assert.equal(results[0].resisted, false, "excluded is its own outcome, not a resistance success");
  assert.ok(results[0].summary.includes("unaffected"), "the summary reports the exclusion");
  assert.equal(results[1].excluded, true, "Constructs/Magitech is excluded (normalized matching)");
  assert.equal(results[2].excluded !== true, true, "a character (no monsterType) is never excluded");
  assert.equal(results[2].resisted, false, "the non-excluded target resolves normally");
  record("resolveCastTargets excludes creatures of an excluded type with an unaffected summary");
}

console.log("=== M02 transfer math (T4a): pay 1-30 HP, ×2, split equally rounded down ===");
{
  const riders = await import("../module/rules/spell-riders.mjs");
  const math = riders.sw25TransferHealingMath;
  const shape = { min: 1, max: 30, multiplier: 2, split: "equal-down" };
  assert.deepEqual(math(shape, 10, 1), { paid: 10, total: 20, perTarget: [20] }, "single target receives the doubled amount");
  assert.deepEqual(math(shape, 10, 3), { paid: 10, total: 20, perTarget: [6, 6, 6] }, "20 across 3 targets, rounded down");
  assert.deepEqual(math(shape, 1, 3), { paid: 1, total: 2, perTarget: [0, 0, 0] }, "the split remainder is lost, never rounded up");
  assert.equal(math(shape, 0, 1), null, "below the binding minimum is invalid input");
  assert.equal(math(shape, 31, 1), null, "above the binding maximum is invalid input");
  assert.equal(math(shape, "abc", 1), null, "a non-numeric amount is invalid input");
  assert.equal(math(shape, 10, 0), null, "no targets is invalid input");
  assert.equal(math(null, 10, 1), null, "a missing transfer shape computes nothing");
  const behavior = riders.sw25SpellHealingBehavior("Transfer HP");
  assert.deepEqual(math(behavior.transfer, 30, 2), { paid: 30, total: 60, perTarget: [30, 30] },
    "the driving binding's transfer shape computes end-to-end");
  record("transfer math validates the binding range and splits the doubled total equal-down");
}

console.log("=== M01 bonusVsType helper (T4b): only the reviewed structured binding drives ===");
{
  const riders = await import("../module/rules/spell-riders.mjs");
  const bonus = riders.sw25SpellDamageTypeBonus("Cremation");
  assert.deepEqual(bonus, { types: ["undead", "magitech", "construct"], value: 5, onResist: true },
    "Cremation's +5 vs Undead/Magitech/Construct travels with onResist (CR II p. 136)");
  assert.equal(riders.sw25SpellDamageTypeBonus("Basic Healing"), null, "an auto M01 binding drives no bonus");
  assert.equal(riders.sw25SpellDamageTypeBonus("Not A Spell"), null);
  bonus.types.push("humanoid");
  bonus.value = 99;
  assert.deepEqual(riders.sw25SpellDamageTypeBonus("Cremation"),
    { types: ["undead", "magitech", "construct"], value: 5, onResist: true }, "fresh copies on every call");
  record("sw25SpellDamageTypeBonus reads the driving M01 binding with fresh copies");
}

console.log("=== M01 type bonus in applyDamage: post-half, even on resist (T4c) ===");
{
  // Monster sections take magical damage with Defense 0, so the applied
  // amount equals the adjusted raw total (post-half, post-bonus).
  const undeadBeast = monster([section("cs-1", "Bite", 8)]);
  undeadBeast.system.monsterType = "Undead";
  const boosted = await applyDamage({
    actor: undeadBeast, total: 20, damageType: "magical",
    typeBonus: { types: ["undead", "magitech", "construct"], value: 5, onResist: true }
  });
  assert.equal(boosted.applied, 25, "the type bonus is added to the damage (CR II p. 136)");
  assert.ok(chatCreations.at(-1).content.includes("Type Bonus:</strong> +5"), "the card reports the type bonus");
  record("applyDamage adds the type bonus for a matching creature type");

  const plainBeast = monster([section("cs-1", "Bite", 8)]);
  plainBeast.system.monsterType = "Animal";
  const unboosted = await applyDamage({
    actor: plainBeast, total: 20, damageType: "magical",
    typeBonus: { types: ["undead", "magitech", "construct"], value: 5, onResist: true }
  });
  assert.equal(unboosted.applied, 20, "a non-matching creature type receives no bonus");
  assert.ok(!chatCreations.at(-1).content.includes("Type Bonus"), "no type bonus line without a match");
  record("applyDamage skips the type bonus when the monsterType does not match");

  const blankBeast = monster([section("cs-1", "Bite", 8)]);
  const blankResult = await applyDamage({
    actor: blankBeast, total: 20, damageType: "magical",
    typeBonus: { types: ["undead", "magitech", "construct"], value: 5, onResist: true }
  });
  assert.equal(blankResult.applied, 20, "blank monsterType never matches (decision 3)");
  record("applyDamage never boosts a blank monsterType");

  const resisted = monster([section("cs-1", "Bite", 8)]);
  resisted.system.monsterType = "Undead";
  const onResist = await applyDamage({
    actor: resisted, total: 20, damageType: "magical", factor: 0.5,
    typeBonus: { types: ["undead"], value: 5, onResist: true }
  });
  assert.equal(onResist.applied, 15, "on resist (half): 20 → 10, THEN +5 — CR I p. 170 after-halving order");
  record("the type bonus survives a half application when onResist is true");

  const resistedNoBonus = monster([section("cs-1", "Bite", 8)]);
  resistedNoBonus.system.monsterType = "Undead";
  const noBonusOnResist = await applyDamage({
    actor: resistedNoBonus, total: 20, damageType: "magical", factor: 0.5,
    typeBonus: { types: ["undead"], value: 5, onResist: false }
  });
  assert.equal(noBonusOnResist.applied, 10, "onResist false: the half application carries no bonus");
  record("onResist false suppresses the bonus on a half application");
}

console.log("=== type bonus transport: spell item context → button attributes (T4d) ===");
{
  const { incomingDamageContext, damageApplicationButton } = await import("../module/combat/damage-application.mjs");
  const cremation = { type: "spell", name: "Cremation", uuid: "Item.cremation", system: { damageType: { attribute: "Fire" } } };
  const ctx = incomingDamageContext(cremation);
  assert.deepEqual(ctx.typeBonus, { types: ["undead", "magitech", "construct"], value: 5, onResist: true },
    "a spell item's incoming context carries its binding's type bonus");
  const weapon = { type: "weapon", name: "Cremation", uuid: "Item.weapon-crm", system: {} };
  assert.equal(incomingDamageContext(weapon).typeBonus ?? null, null, "non-spell items never pick up spell bindings");

  const html = damageApplicationButton(25, "magical", true, null, null, ctx);
  assert.ok(html.includes('data-bonus-vs-types="undead,magitech,construct"'), "the button carries the types");
  assert.ok(html.includes('data-bonus-vs-value="5"'), "the button carries the value");
  assert.ok(html.includes('data-bonus-vs-on-resist="true"'), "the button carries the onResist flag");
  const plain = damageApplicationButton(10, "magical", true);
  assert.ok(!plain.includes("data-bonus-vs"), "a context without a type bonus renders unchanged");
  record("the binding's bonusVsType rides the damage button data attributes");
}

console.log(`spell-resource-flows: ${count} checks passed.`);
