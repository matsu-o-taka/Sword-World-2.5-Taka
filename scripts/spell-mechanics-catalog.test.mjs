// Integrity suite for the spell-mechanics catalogue (plan:
// docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md).
//
// SELF-CONTAINED / PORTABLE: this suite reads only a repo-internal frozen
// fixture (scripts/fixtures/spell-mechanics-integrity.json). It never reads
// workspace reports/ledgers outside the repo, never touches Foundry, and never
// requires any content module or compendium pack.
//
// INTEGRITY/CONSISTENCY ONLY — by design this suite must NEVER report an
// "auto" binding as mechanically verified. It asserts structure and
// consistency between the generated artifacts:
//   module/data/spell-mechanics-catalog.json
//   module/data/spell-mechanics-bindings.json
// and the archived integrity fixture + lookup helpers in
// module/rules/spell-mechanics-catalog.mjs:
//   - spell identity is key/name/sourceUrl (never a compendium UUID),
//   - bindings preserve the frozen key/name/sourceUrl/mechanics/params/reviewState,
//   - bindings carry no `uuid` property,
//   - metadata provenance strings are neutral (no package identifier).
//
// Historical review reports/ledgers remain under reports/sw25-taka/ as
// history only; they are not a build/test dependency.
//
// The run PRINTS the counts per reviewState so a green run can never be
// misread as rule validation (e.g. "auto: N / reviewed: 0 / rule-validated: 0").

import assert from "node:assert/strict";
import catalogJson from "../module/data/spell-mechanics-catalog.json" with { type: "json" };
import bindingsJson from "../module/data/spell-mechanics-bindings.json" with { type: "json" };
import integrityFixture from "./fixtures/spell-mechanics-integrity.json" with { type: "json" };
import { canonicalSpellName } from "../module/rules/spell-data.mjs";
import { sw25SpellEquipmentEnchantment } from "../module/rules/equipment-enchantments.mjs";
import {
  SPELL_MECHANICS_CATALOG,
  MECHANIC_BY_ID,
  REVIEW_STATES,
  PROVISIONAL_MECHANICS,
  SW25_SPELL_EFFECT_TYPES,
  SPELL_MECHANIC_BINDINGS,
  SPELL_MECHANICS_CATALOG_VERSION,
  mechanicById,
  bindingsForSpell,
  bindingsForSourceUrl,
  isProvisionalMechanic,
  bindingCounts
} from "../module/rules/spell-mechanics-catalog.mjs";

// Same canonicalization as spell-cast.mjs's canonicalSpellKey.
const canonicalKey = name => canonicalSpellName(name ?? "").name.trim().toLocaleLowerCase();

// M20 weapon-enchantment baseline: every activated row is sourced, structured,
// non-provisional, and keeps cast-only choices out of the stored payload.
const equipmentEnchantments = [
  ["Enchant Weapon", "weapon", undefined, 1, "CR I p. 225"],
  ["Fire Weapon", "weapon", "fire", 2, "CR I p. 227"],
  ["Icicle Weapon", "weapon", "water-ice", 3, "CR II p. 136"],
  ["Heat Weapon", "melee", "fire", 2, "CR II p. 151"]
];
const sonic = bindingsForSpell("Sonic Weapon")?.mechanics.find(row => row.id === "M20");
assert.deepEqual(sonic?.params, {
  scope: "weapon", magicalWeapon: true, element: "wind", physicalDamageBonus: 2,
  criticalReduction: 1, fixedPhysicalDamageBonus: 4
});
assert.equal(sonic.reviewState, "rule-validated");
for (const [name, scope, element, physicalDamageBonus, citation] of equipmentEnchantments) {
  const enchantment = bindingsForSpell(name)?.mechanics.find(row => row.id === "M20");
  assert.deepEqual(enchantment?.params, {
    scope, magicalWeapon: true, ...(element ? { element } : {}), physicalDamageBonus
  }, `${name} has a structured M20 treatment`);
  assert.equal(enchantment.reviewState, "rule-validated");
  assert.equal(enchantment.provisional, false);
  assert.ok(enchantment.ruleCitation.startsWith(citation));
}
const m20bEnchantments = [
  ["Effect Weapon", { scope: "weapon", magicalWeapon: true, physicalDamageBonus: 1,
    elementOptions: ["fire", "water-ice", "earth", "wind", "lightning"] }, "CR I p. 244"],
  ["⏩Poisonous Attacker", { scope: "weapon", magicalWeapon: true, element: "poison", physicalDamageBonus: 5 }, "Monstrous Lore p. 25"],
  ["Dull Weapon", { scope: "weapon", magicalWeapon: false, physicalDamageBonus: -4 }, "CR I p. 219"],
  ["Daemon's Arm", { scope: "weapon", magicalWeapon: true, element: "energy", physicalDamageBonus: 2, defenseBonus: 2 }, "Monstrous Lore p. 40"]
];
for (const [name, params, citation] of m20bEnchantments) {
  const enchantment = bindingsForSpell(name)?.mechanics.find(row => row.id === "M20");
  assert.deepEqual(enchantment?.params, params, `${name} has exact reviewed M20 params`);
  assert.equal(enchantment.reviewState, "rule-validated", `${name} is ledger-promoted`);
  assert.equal(enchantment.provisional, false, `${name} is not provisional`);
  assert.ok(enchantment.ruleCitation.startsWith(citation), `${name} carries its printed citation`);
}
const sacredViceEnchantments = [
  ["†Sacred Weapon", {
    scope: "weapon", magicalWeapon: false, physicalDamageBonus: 0,
    conditionalMagicalWeaponTypes: ["barbarous", "undead"],
    conditionalBonus: { types: ["barbarous", "undead"], accuracy: 1, physicalDamage: 2 }
  }, "CR I p. 234"],
  ["‡Vice Weapon", {
    scope: "weapon", magicalWeapon: true, physicalDamageBonus: 0,
    conditionalBonus: { types: ["undead", "humanoid"], accuracy: 1, physicalDamage: 2 }
  }, "Magus Arts p. 105"]
];
for (const [name, params, citation] of sacredViceEnchantments) {
  const rows = bindingsForSpell(name)?.mechanics ?? [];
  const enchantment = rows.find(row => row.id === "M20");
  assert.deepEqual(enchantment?.params, params, `${name} has exact target-aware M20 params`);
  assert.equal(enchantment?.reviewState, "rule-validated", `${name} M20 is ledger-promoted`);
  assert.equal(enchantment?.provisional, false, `${name} M20 is not provisional`);
  assert.ok(enchantment?.ruleCitation.startsWith(citation), `${name} has its reviewed source citation`);
}
for (const name of ["†Sacred Weapon", "‡Vice Weapon"]) {
  const rows = bindingsForSpell(name)?.mechanics ?? [];
  assert.equal(rows.find(row => row.id === "M01")?.reviewState, "auto", `${name} M01 remains inert`);
  assert.equal(rows.find(row => row.id === "M04")?.reviewState, "auto", `${name} M04 remains inert`);
}
const balanceWeaponRows = bindingsForSpell("Balance Weapon")?.mechanics ?? [];
const balanceWeaponM20 = balanceWeaponRows.find(row => row.id === "M20");
assert.deepEqual(balanceWeaponM20?.params, {
  pair: {
    dull: { scope: "weapon", magicalWeapon: false, physicalDamageBonus: -4 },
    enchant: { scope: "weapon", magicalWeapon: true, physicalDamageBonus: 1 }
  }
}, "Balance Weapon has exact paired M20 params");
assert.equal(balanceWeaponM20?.reviewState, "rule-validated", "Balance Weapon M20 is ledger-promoted");
assert.equal(balanceWeaponM20?.provisional, false, "Balance Weapon M20 is not provisional");
assert.ok(balanceWeaponM20?.ruleCitation?.startsWith("Magus Arts p. 96"), "Balance Weapon has its reviewed source citation");
assert.equal(balanceWeaponRows.find(row => row.id === "M01")?.reviewState, "auto", "Balance Weapon M01 remains inert");
assert.equal(balanceWeaponRows.find(row => row.id === "M04")?.reviewState, "auto", "Balance Weapon M04 remains inert");
assert.equal(bindingsForSpell("Create Golem")?.mechanics.some(row => row.id === "M20"), false,
  "Create Golem is classified outside M20");
// ── M20 family closure: source-backed reclassification and inert boundaries ──
const createWeaponRows = bindingsForSpell("Create Weapon")?.mechanics ?? [];
assert.equal(createWeaponRows.some(row => row.id === "M20"), false,
  "Create Weapon is not active as a weapon-enchantment mechanic");
const createWeaponCreation = createWeaponRows.find(row => row.id === "M10");
assert.deepEqual(createWeaponCreation?.params, {
  creationClass: "A", object: "weapon selected from non-magical A-Rank-or-lower list", grantTo: "caster"
}, "Create Weapon is classified as temporary Item creation for the caster");
assert.equal(createWeaponCreation?.reviewState, "rule-validated",
  "Create Weapon's printed M10 classification is verified; lifecycle remains separate");
assert.equal(createWeaponRows.find(row => row.id === "M17")?.reviewState, "rule-validated",
  "Create Weapon retains its reviewed transformation classification");

const pileShooter = bindingsForSpell("⏩Pile Shooter");
assert.ok(pileShooter, "the action-marked Pile Shooter record resolves by canonical identity");
assert.equal(pileShooter.key, "pile shooter");
assert.equal(bindingsJson.spells.filter(spell => spell.key === "pile shooter").length, 1,
  "Pile Shooter has one canonical corpus record, not a duplicate");
const pileShooterRows = pileShooter.mechanics;
assert.equal(pileShooterRows.some(row => row.id === "M20"), false,
  "Pile Shooter is not active as a reusable weapon enchantment");
assert.deepEqual(pileShooterRows.find(row => row.id === "M10")?.params, {
  creationClass: "A", grantTo: "caster", object: "weapon: Pile Shooter (Power 50, point-blank shots)"
}, "Pile Shooter is classified as a caster-owned temporary Item");
assert.equal(pileShooterRows.find(row => row.id === "M10")?.reviewState, "rule-validated");
assert.equal(pileShooterRows.find(row => row.id === "M17")?.reviewState, "rule-validated",
  "Pile Shooter's creation and transformation families are reviewed independently of the unimplemented one-use attack");
assert.deepEqual(pileShooterRows.find(row => row.id === "M01")?.params, {
  nature: "physical", attribute: null, power: 50, powerTable: true,
  critical: 10, criticalModifier: 0, resistance: "optional", bands: false
}, "Pile Shooter's audited attack is physical Power 50, not magical damage");
assert.equal(pileShooterRows.find(row => row.id === "M01")?.reviewState, "reviewed",
  "Pile Shooter's one-use attack classification stays non-automated in this phase");

const createGolemRows = bindingsForSpell("Create Golem")?.mechanics ?? [];
assert.equal(createGolemRows.some(row => row.id === "M20"), false,
  "Create Golem is classified outside M20");
assert.equal(createGolemRows.find(row => row.id === "M10")?.reviewState, "rule-validated",
  "Create Golem keeps its existing M10 creature-creation binding");
assert.deepEqual(createGolemRows.find(row => row.id === "M27")?.params,
  { operation: "command-created-golem" },
  "Create Golem's separate creature-command classification is recorded");
assert.equal(createGolemRows.find(row => row.id === "M27")?.reviewState, "reviewed",
  "the M27 command layer remains manual/pending");

const deludeRows = bindingsForSpell("Delude Enchantment")?.mechanics ?? [];
assert.equal(deludeRows.some(row => row.id === "M20"), false,
  "Delude Enchantment is not active as equipment enchantment");
assert.equal(deludeRows.some(row => row.id === "M13"), false,
  "Delude Enchantment is not classified as dispelling/removing an effect");
assert.deepEqual(deludeRows.find(row => row.id === "M18")?.params, {
  kind: "concealment", contested: true, opposedBy: "Analyze Enchantment"
});
assert.equal(deludeRows.find(row => row.id === "M18")?.reviewState, "reviewed",
  "Delude Enchantment's information-concealment classification is recorded without implementing its contest");

const cleanClothesRows = bindingsForSpell("Clean Clothes")?.mechanics ?? [];
assert.equal(cleanClothesRows.some(row => row.id === "M05"), false,
  "Clean Clothes does not apply poisoned or diseased conditions");
assert.deepEqual(cleanClothesRows.find(row => row.id === "M04")?.params, {
  resistances: { Fortitude: ["+1"], Willpower: ["+1"] },
  effectTypes: ["poison", "disease"],
  family: "resistances"
}, "Clean Clothes resistance data is conditional on poison/disease effects");
assert.equal(cleanClothesRows.find(row => row.id === "M04")?.reviewState, "rule-validated",
  "Clean Clothes' conditional resistance binding is validated after its M04 consumer ships");
assert.equal(cleanClothesRows.find(row => row.id === "M20")?.reviewState, "rule-validated",
  "Clean Clothes' exact-Item family binding is validated after its cast-time picker ships");
assert.equal(sw25SpellEquipmentEnchantment("Clean Clothes"), null,
  "Clean Clothes is not routed through the generic weapon-enchantment payload");
const sacredShieldRows = bindingsForSpell("†Sacred Shield")?.mechanics ?? [];
assert.equal(sacredShieldRows.some(row => row.id === "M20"), false,
  "Sacred Shield stays on its existing M14 damage-response path");
assert.equal(sacredShieldRows.find(row => row.id === "M14")?.reviewState, "rule-validated",
  "Sacred Shield retains its source-validated M14 reducer");
const resistantClothesRows = bindingsForSpell("Resistant Clothes")?.mechanics ?? [];
assert.equal(resistantClothesRows.find(row => row.id === "M04")?.reviewState, "reviewed",
  "Resistant Clothes' prose-only M04 row is documented but does not independently drive behavior");
assert.equal(resistantClothesRows.find(row => row.id === "M14")?.reviewState, "rule-validated",
  "Resistant Clothes' eligible spell-damage reduction is validated on the existing M14 consumer");
assert.equal(resistantClothesRows.find(row => row.id === "M20")?.reviewState, "rule-validated");
assert.deepEqual(sw25SpellEquipmentEnchantment("Resistant Clothes"), {
  scope: "armour", requiresEquipped: true, metallic: false,
  defenseBonus: 1, eligibleSpellDamageReduction: 1
}, "Resistant Clothes activates through the armor-aware equipment payload");
assert.equal(bindingsForSpell("Vampiric Weapon")?.mechanics.find(row => row.id === "M20")?.reviewState, "rule-validated",
  "Vampiric Weapon is promoted only after the recovery consumer and idempotency path ship");
assert.deepEqual(sw25SpellEquipmentEnchantment("Vampiric Weapon"), {
  scope: "melee", magicalWeapon: true, element: "curse", physicalDamageBonus: 0,
  physicalDamageNature: "physical", recoverHpFromDamageDealt: true
}, "Vampiric Weapon's verified damage-recovery capability activates as an M20 payload");
const poisonousRows = bindingsForSpell("⏩Poisonous Attacker")?.mechanics ?? [];
assert.equal(poisonousRows.find(row => row.id === "M04")?.reviewState, "auto", "Poisonous Attacker M04 stays inert");
assert.equal(poisonousRows.find(row => row.id === "M05")?.reviewState, "auto", "Poisonous Attacker M05 stays inert");

// ── 0. Schema/provenance hygiene (no external package/UUID coupling) ────────
assert.equal(SPELL_MECHANICS_CATALOG_VERSION, 2, "catalogue schema version is 2 (neutral identity/provenance)");
assert.equal(catalogJson.version, 2, "catalog JSON version is 2");
assert.equal(bindingsJson.version, 2, "bindings JSON version is 2 (no compendium UUID fields)");
for (const [label, source] of [["catalog", catalogJson.source], ["bindings", bindingsJson.source]]) {
  assert.equal(source, integrityFixture.provenanceSource, `${label} provenance source matches the neutral repo fixture`);
}
for (const spell of bindingsJson.spells) {
  assert.equal(Object.hasOwn(spell, "uuid"), false, `${spell.key}: binding carries no uuid property`);
}

// ── 1. Catalogue integrity vs the frozen repo fixture ───────────────────────
assert.equal(SPELL_MECHANICS_CATALOG.length, 29, "catalogue holds exactly the 29 mechanics");
assert.deepEqual(
  SPELL_MECHANICS_CATALOG.map(m => m.id),
  Array.from({ length: 29 }, (_, i) => `M${String(i + 1).padStart(2, "0")}`),
  "mechanic ids are exactly M01..M29 in order"
);
assert.equal(new Set(SPELL_MECHANICS_CATALOG.map(m => m.id)).size, 29, "mechanic ids unique");
assert.equal(integrityFixture.catalog.mechanics.length, 29, "fixture holds 29 mechanics");
for (let i = 0; i < SPELL_MECHANICS_CATALOG.length; i++) {
  const mech = SPELL_MECHANICS_CATALOG[i];
  const expected = integrityFixture.catalog.mechanics[i];
  assert.equal(mech.id, expected.id, `mechanic #${i} id matches fixture order`);
  assert.equal(mech.name, expected.name, `${mech.id} name matches fixture`);
  assert.deepEqual(mech.params, expected.params, `${mech.id} params text matches fixture`);
  assert.deepEqual(mech.paramKeys, expected.paramKeys, `${mech.id} paramKeys match fixture`);
  assert.deepEqual(mech.ruleRefs, expected.ruleRefs, `${mech.id} ruleRefs match fixture`);
  assert.equal(mech.spellCount, expected.spellCount, `${mech.id} spellCount matches fixture`);
  assert.ok(typeof mech.name === "string" && mech.name.length > 0, `${mech.id} has a name`);
  assert.ok(Array.isArray(mech.params) && mech.params.length > 0, `${mech.id} declares human-readable params`);
  assert.ok(Array.isArray(mech.paramKeys), `${mech.id} declares structured paramKeys`);
  assert.ok(Array.isArray(mech.ruleRefs) && mech.ruleRefs.length > 0, `${mech.id} carries rule references`);
  assert.ok(mech.ruleRefs.every(ref => typeof ref === "string" && ref.length > 0), `${mech.id} rule refs non-empty`);
}
assert.equal(MECHANIC_BY_ID.size, 29);
assert.equal(mechanicById("M01")?.id, "M01");
assert.equal(mechanicById("M99"), null);
assert.equal(mechanicById(undefined), null);

// ── 2. Binding integrity vs the frozen repo fixture ─────────────────────────
const bindings = bindingsJson.spells;
assert.equal(bindings.length, 656, "all 656 project spell entries are bound");
assert.equal(integrityFixture.spells.length, 656, "fixture holds 656 spell entries");
assert.equal(new Set(bindings.map(s => s.key)).size, 656, "canonical keys unique across all 656 spells (marker stripping injective)");

let totalBindings = 0;
const observedParamKeys = new Map(SPELL_MECHANICS_CATALOG.map(m => [m.id, new Set()]));
for (let i = 0; i < bindings.length; i++) {
  const spell = bindings[i];
  const expected = integrityFixture.spells[i];
  assert.equal(spell.key, expected.key, `#${i}: binding key matches fixture`);
  assert.equal(spell.key, canonicalKey(spell.name), `${spell.name}: stored key is the canonical key`);
  assert.equal(spell.name, expected.name, `${spell.key}: name matches fixture`);
  assert.equal(spell.sourceUrl, expected.sourceUrl, `${spell.key}: sourceUrl matches fixture`);
  assert.equal(spell.note ?? null, expected.note ?? null, `${spell.key}: spell-level note matches fixture`);
  assert.equal(Object.hasOwn(spell, "uuid"), false, `${spell.key}: no uuid property`);
  assert.equal(spell.mechanics.length, expected.mechanics.length, `${spell.key}: same number of mechanics as fixture`);
  for (let j = 0; j < spell.mechanics.length; j++) {
    const binding = spell.mechanics[j];
    const expectedMech = expected.mechanics[j];
    totalBindings += 1;
    assert.equal(binding.id, expectedMech.id, `${spell.key}: mechanic id/order matches fixture`);
    assert.deepEqual(binding.params, expectedMech.params, `${spell.key}/${binding.id}: params match fixture verbatim`);
    assert.equal(binding.reviewState, expectedMech.reviewState, `${spell.key}/${binding.id}: reviewState matches fixture`);
    assert.equal(binding.provisional, expectedMech.provisional, `${spell.key}/${binding.id}: provisional flag matches fixture`);
    assert.equal(binding.ruleCitation ?? null, expectedMech.ruleCitation ?? null, `${spell.key}/${binding.id}: ruleCitation matches fixture`);
    assert.equal(binding.note ?? null, expectedMech.note ?? null, `${spell.key}/${binding.id}: note matches fixture`);
    const mech = MECHANIC_BY_ID.get(binding.id);
    assert.ok(mech, `${spell.key}: mechanic id ${binding.id} exists in the catalogue`);
    for (const paramKey of Object.keys(binding.params ?? {})) {
      assert.ok(mech.paramKeys.includes(paramKey), `${spell.key}/${binding.id}: binding param "${paramKey}" is declared in the catalogue`);
      observedParamKeys.get(binding.id).add(paramKey);
    }
    assert.ok(REVIEW_STATES.includes(binding.reviewState), `${spell.key}/${binding.id}: reviewState is a known value`);
    if (binding.ruleCitation) assert.notEqual(binding.reviewState, "auto", "a ruleCitation requires a promoted reviewState");
    if (binding.reviewState === "rule-validated") {
      assert.ok(binding.ruleCitation && binding.ruleCitation.length > 0, "rule-validated requires a non-empty rule citation");
      assert.equal(binding.provisional, false, "a rule-validated binding is no longer provisional");
    }
    if (binding.provisional) {
      assert.notEqual(binding.reviewState, "rule-validated", "provisional bindings are never rule-validated");
      assert.ok(PROVISIONAL_MECHANICS.includes(binding.id), `provisional binding ${binding.id} is a provisional family`);
    }
  }
}
for (const mech of SPELL_MECHANICS_CATALOG) {
  const observed = observedParamKeys.get(mech.id);
  assert.deepEqual([...mech.paramKeys].sort(), [...observed].sort(), `${mech.id}: paramKeys are exactly the observed binding keys (no dead, no undeclared)`);
}

// Provisional families: M10 (107) and M29 (70), nothing else.
assert.deepEqual([...PROVISIONAL_MECHANICS].sort(), ["M10", "M29"]);
assert.equal(isProvisionalMechanic("M10"), true);
assert.equal(isProvisionalMechanic("M29"), true);
assert.equal(isProvisionalMechanic("M01"), false);
for (const mechId of PROVISIONAL_MECHANICS) {
  const count = bindings.reduce((n, s) => n + s.mechanics.filter(m => m.id === mechId && m.provisional).length, 0);
  const expected = mechId === "M10" ? 107 : 70;
  assert.ok(count <= expected, `${mechId} provisional count ${count} never exceeds the heuristic total ${expected} (review only promotes)`);
}

// ── 3. Lookup helpers (same canonicalization as the cast flow) ──────────────
assert.equal(SPELL_MECHANIC_BINDINGS.size, 656);
const minorSpell = bindings.find(s => s.name.startsWith("⏩"));
assert.ok(minorSpell, "the bindings have at least one ⏩ minor-action spell");
assert.equal(bindingsForSpell(minorSpell.name), bindingsForSpell(canonicalSpellName(minorSpell.name).name), "⏩-prefixed and stripped names resolve to the same entry");
assert.equal(bindingsForSpell("no such spell at all"), null);
const sample = bindings[0];
assert.equal(bindingsForSpell(sample.name)?.key, sample.key);
assert.equal(bindingsForSourceUrl(sample.sourceUrl)?.key, sample.key);
assert.equal(bindingsForSourceUrl("https://example.invalid/nope"), null);
assert.equal(bindingsForSourceUrl(null), null);

// ── 4. Effect-type vocabulary (closed) ──────────────────────────────────────
assert.deepEqual([...SW25_SPELL_EFFECT_TYPES], ["poison", "disease", "curse", "psychic", "petrification", "magical", "physical"]);
assert.equal(new Set(SW25_SPELL_EFFECT_TYPES).size, SW25_SPELL_EFFECT_TYPES.length, "effect-type vocabulary has no duplicates");
assert.ok(SW25_SPELL_EFFECT_TYPES.includes("curse"), "curse matches the existing SW25_CURSE_EFFECT_TYPE value (effect-cancellation.mjs)");
assert.ok(SW25_SPELL_EFFECT_TYPES.every(t => /^[a-z]+$/.test(t)), "effect types are lowercase closed ids");
assert.deepEqual([...REVIEW_STATES], ["auto", "reviewed", "rule-validated"]);

// ── 4b. Phase 8 exemplars: the two promoted M13 removal bindings ────────────
// Only PROMOTED (rule-validated) bindings may drive removal behavior; these
// two are the approved Phase 8 exemplars (spec
// docs/superpowers/specs/2026-12-20-phase8-removal-exemplars-design.md):
//   - Cure Poison (CR I p. 233): poison, contested, scope one.
//   - Calm (CR II p. 178): psychic, contested, scope all.
{
  const removalExemplars = [
    ["cure poison", { contested: true, effectTypes: "poison", scope: "one" }, "CR I p. 233"],
    ["calm", { contested: true, effectTypes: "psychic", scope: "all" }, "CR II p. 178"]
  ];
  for (const [key, params, citation] of removalExemplars) {
    const spell = bindings.find(entry => entry.key === key);
    assert.ok(spell, `${key}: the binding exists`);
    const promoted = spell.mechanics.filter(row => row.id === "M13" && row.reviewState === "rule-validated");
    assert.equal(promoted.length, 1, `${key}: exactly ONE rule-validated M13 row drives behavior`);
    assert.deepEqual(promoted[0].params, params, `${key}: structured removal params`);
    assert.equal(promoted[0].ruleCitation, citation, `${key}: source citation`);
    assert.equal(promoted[0].provisional, false, `${key}: M13 is not provisional`);
  }
  console.log("  Phase 8 exemplars: Cure Poison + Calm M13 bindings are rule-validated with structured params");
}

// ▶ 4c. Phase 9 invariants (M16–M19 review pass, plan 2026-12-22) ▶▶▶▶▶▶▶▶▶▶▶
// The Phase 9 review (docs/superpowers/plans/2026-12-22-phase9-perception-mind-form.md,
// Task 1) requires, per binding, a FULL-TEXT verdict — never keyword matching:
//   (a) every M16 binding carries structured concealment params
//       (concealment.blocks ⊆ the closed three-type vocabulary — sight is part
//       of the five senses, never a fourth type);
//   (b) an M16 binding that defines a canonical state (stateId) cites its page;
//   (c) every M16–M19 binding is either promoted (reviewed/rule-validated with
//       a rule citation) or carries an explicit correction note stating what
//       the spell's text actually says — no silent auto remains;
//   (d) a rule-validated M17 binding declares its numbers (structured
//       changes/choices, same shape the riders layer consumes) or a
//       narrative-only note — transformation prose is never mechanized.
{
  const CONCEALMENT_TYPES = ["fiveSenses", "magical", "mechanical"];
  const familyRows = mechId => bindings.flatMap(s => s.mechanics.filter(m => m.id === mechId).map(m => ({ spell: s.key, m })));
  const rows = Object.fromEntries(["M16", "M17", "M18", "M19"].map(id => [id, familyRows(id)]));
  const hasNote = m => typeof m.note === "string" && m.note.trim().length > 0;

  for (const { spell, m } of rows.M16) {
    // Review ruling (Phase 9 task 1): an M16 association the full text does
    // not support is corrected with "M16 association not supported: ..." and
    // is never mechanized (e.g. Chaff Grenade, Hidden Stranger, See-Through).
    const corrected = typeof m.note === "string" && m.note.startsWith("M16 association not supported:");
    if (corrected) {
      assert.notEqual(m.reviewState, "rule-validated", `${spell}/M16: corrected association must not be rule-validated`);
      continue;
    }
    const blocks = m.params?.concealment?.blocks;
    assert.ok(Array.isArray(blocks) && blocks.length > 0, `${spell}/M16: concealment.blocks is a non-empty array`);
    assert.ok(blocks.every(b => CONCEALMENT_TYPES.includes(b)), `${spell}/M16: blocks stay in the closed vocabulary (sight maps to fiveSenses)`);
    assert.equal(new Set(blocks).size, blocks.length, `${spell}/M16: blocks carry no duplicates`);
  }
  for (const { spell, m } of rows.M16) {
    if (m.params?.concealment?.stateId) {
      assert.ok(m.ruleCitation && m.ruleCitation.length > 0, `${spell}/M16: stateId "${m.params.concealment.stateId}" requires a page citation`);
    }
  }
  for (const mechId of ["M16", "M17", "M18", "M19"]) {
    for (const { spell, m } of rows[mechId]) {
      const promoted = (m.reviewState === "reviewed" || m.reviewState === "rule-validated") && m.ruleCitation;
      assert.ok(promoted || hasNote(m), `${spell}/${mechId}: promoted with citation or explicit correction note (no silent auto)`);
    }
  }
  for (const { spell, m } of rows.M17) {
    if (m.reviewState !== "rule-validated") continue;
    const structured = Array.isArray(m.params?.changes) || Array.isArray(m.params?.choices);
    const narrativeOnly = hasNote(m) && /narrative/i.test(m.note);
    assert.ok(structured || narrativeOnly, `${spell}/M17: rule-validated carries structured changes/choices or a narrative-only note`);
  }
  const rvCount = mechId => rows[mechId].filter(r => r.m.reviewState === "rule-validated").length;
  console.log(`  Phase 9 review: M16 ${rows.M16.length} rows (rule-validated ${rvCount("M16")}), M17 ${rows.M17.length} (${rvCount("M17")}), M18 ${rows.M18.length} (${rvCount("M18")}), M19 ${rows.M19.length} (${rvCount("M19")})`);
}

// ── 5. Counts printed — a green run must never read as rule validation ──────
const counts = bindingCounts();
const provisionalByMechanic = {};
for (const spell of bindings) for (const m of spell.mechanics) if (m.provisional) provisionalByMechanic[m.id] = (provisionalByMechanic[m.id] ?? 0) + 1;
console.log(`spell-mechanics bindings: ${counts.total} across ${counts.spells} spells (auto: ${counts.auto}, reviewed: ${counts.reviewed}, rule-validated: ${counts.ruleValidated}); provisional: ${counts.provisional} ${JSON.stringify(provisionalByMechanic)}`);
assert.equal(counts.total, totalBindings);
assert.equal(counts.spells, 656);
assert.equal(counts.auto + counts.reviewed + counts.ruleValidated, counts.total, "every binding has exactly one reviewState");
assert.ok(counts.provisional <= 177, "provisional count only shrinks as reviews promote bindings");
assert.equal(counts.provisional, bindings.reduce((n, s) => n + s.mechanics.filter(m => m.provisional).length, 0), "counts match the bindings");

console.log("PASS: spell-mechanics catalogue integrity (self-contained fixture; integrity only, not rule validation)");
