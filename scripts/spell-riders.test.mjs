// Sword World 2.5 - M04 numeric-modifier riders suite (Phase 2).
//
// T1 (data layer): the 33 legacy SPELL_EFFECT_CHANGES spells carry
// rule-validated M04 bindings whose structured `changes`/`choices` params are
// EXACTLY the source-verified registry riders (fixture generated from the live
// registry before the data replacement). Only rule-validated bindings drive
// behavior; heuristic prose params never do.
//
// T2 (rider layer, added below): the binding-first resolution keeps the
// registry API contract and the cast-flow gate working after the hardcoded
// entries are replaced.

import assert from "node:assert/strict";
import fs from "node:fs";

globalThis.foundry = {
  data: {
    ActiveEffectTypeDataModel: class {},
    fields: {
      NumberField: class { constructor(options = {}) { this.options = options; } },
      StringField: class { constructor(options = {}) { this.options = options; } },
      BooleanField: class { constructor(options = {}) { this.options = options; } },
      DocumentUUIDField: class { constructor(options = {}) { this.options = options; } },
      SchemaField: class { constructor(fields, options = {}) { this.fields = fields; this.options = options; } },
      ArrayField: class { constructor(element, options = {}) { this.element = element; this.options = options; } },
      ObjectField: class { constructor(options = {}) { this.options = options; } },
      AnyField: class { constructor(options = {}) { this.options = options; } }
    }
  },
  utils: { escapeHTML: v => String(v), randomID: () => "rider-test-id", deepClone: v => structuredClone(v) }
};
globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
globalThis.game = { user: { id: "gm", isGM: true, isOwner: true } };
globalThis.Hooks = { on() {} };
globalThis.CONST = { DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 } };

const LEGACY_KEYS = [
  "freeze", "dark mist", "cold rain", "chilling breath", "holy light ii", "holy tree",
  "mind bomb", "noisy disturbance", "hallucinogenic spores", "shock bomb", "berserk", "petrovenom",
  "abyss corridor", "pigeon form", "atrophy", "anaconda constrictor", "bad halation", "bad steam",
  "bind operation", "binding thorn", "blood mist", "daemon's scream", "desultory", "enticing aroma",
  "entrapment", "fanaticism", "goof adventurer", "lightning bind", "mental boost", "paralyze",
  "signal bullet", "suppressing gaze", "surrounding attackers"
];

// Phase 9 review (2026-12-23): two M18-detect spells were corrected and their
// numeric check bonuses promoted onto their M04 rows (the Phase 2 riders
// shape): Appraisal +4 Appraise (CR I p. 239; CBB p. 135) and Daemons Sense
// +2 Listen / +2 Sense Danger (Monstrous Lore p. 40). They are reviewed,
// structured M04 rows like the legacy 33, not "nothing else drives" leftovers.
const PHASE9_REVIEWED_RIDERS = {
  "appraisal": [{ key: "skill.appraisal-intelligence", type: "add", value: 4 }],
  "daemon's sense": [
    { key: "skill.listen-intelligence", type: "add", value: 2 },
    { key: "skill.sense-danger-intelligence", type: "add", value: 2 }
  ]
};
const REVIEWED_M04_KEYS = new Set([...LEGACY_KEYS, ...Object.keys(PHASE9_REVIEWED_RIDERS)]);

const bindingsData = JSON.parse(fs.readFileSync(new URL("../module/data/spell-mechanics-bindings.json", import.meta.url), "utf8"));
const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/spell-rider-bindings.json", import.meta.url), "utf8"));
const bindingsBySpell = new Map((bindingsData.spells ?? []).map(spell => [spell.key, spell]));

// ── T1: data layer — reviewed structured M04 bindings for the legacy set ────
console.log("=== M04 riders: reviewed structured bindings (legacy 33) ===");
// Ruling (ledger, 2026-12-08): 7 legacy spells carry DUPLICATE heuristic M04
// rows from the Phase 0 keyword pass (cold rain, holy light ii, berserk,
// mental boost, bad halation, daemon's scream, anaconda constrictor). They are
// left in place: removing map rows would shift ledger indices and reset the
// review state of the spell's OTHER mechanics. The contract pinned here is
// therefore: EXACTLY ONE rule-validated structured M04 per legacy spell, and
// the heuristic duplicates stay auto/unstructured (inert).
for (const key of LEGACY_KEYS) {
  const spell = bindingsBySpell.get(key);
  assert.ok(spell, `${key}: the bindings table carries the spell`);
  const m04 = (spell.mechanics ?? []).filter(m => m.id === "M04");
  assert.ok(m04.length >= 1, `${key}: at least one M04 binding`);
  const driving = m04.filter(b => b.reviewState === "rule-validated");
  assert.equal(driving.length, 1, `${key}: exactly ONE rule-validated (driving) M04 binding`);
  const binding = driving[0];
  assert.ok(binding.ruleCitation && binding.ruleCitation.length > 0, `${key}: rule-validated carries a citation`);
  assert.equal(binding.provisional, false, `${key}: not provisional`);
  const expected = fixture.spells[key];
  assert.ok(expected, `${key}: the fixture carries the registry riders`);
  if (expected.choices) {
    assert.deepEqual(binding.params.choices, expected.choices, `${key}: binding choices equal the registry choices`);
  } else {
    assert.deepEqual(binding.params.changes, expected.changes, `${key}: binding changes equal the registry changes`);
  }
  for (const other of m04) {
    if (other === binding) continue;
    assert.equal(other.reviewState, "auto", `${key}: heuristic duplicate M04 rows stay auto (inert)`);
    assert.equal(Array.isArray(other.params?.changes) || Array.isArray(other.params?.choices), false,
      `${key}: heuristic duplicate M04 rows never carry structured riders`);
  }
}
console.log("=== M04 riders: heuristic params never drive behavior (non-legacy set) ===");
{
  // A binding without the structured review params drives nothing, whatever
  // its review state: the 7 rule-validated-but-unstructured M04 bindings
  // (Bless, Cornucopia, Field Protection II, Lunar Attack, Water Hammer,
  // ⏩Auto Guard, ⏩Mana Convergence) and every auto/reviewed prose binding.
  const structured = REVIEWED_M04_KEYS;
  let ruleValidatedUnstructured = 0;
  for (const spell of bindingsData.spells ?? []) {
    for (const binding of spell.mechanics ?? []) {
      if (binding.id !== "M04") continue;
      const hasStructure = Array.isArray(binding.params?.changes) || Array.isArray(binding.params?.choices);
      if (binding.reviewState === "rule-validated" && !hasStructure) ruleValidatedUnstructured++;
      if (binding.reviewState !== "rule-validated") {
        assert.equal(hasStructure, false, `${spell.key}: a non-rule-validated M04 binding never carries structured riders`);
      }
      if (!structured.has(spell.key)) {
        assert.equal(hasStructure, false, `${spell.key}: outside the legacy set nothing drives riders yet`);
      }
    }
  }
  assert.equal(ruleValidatedUnstructured, 7, "exactly the 7 known unstructured rule-validated M04 bindings stay inert");
}

// ── T2: rider layer — binding-first resolution, registry API preserved ──────
console.log("=== M04 riders: binding layer resolution ===");
const riders = await import("../module/rules/spell-riders.mjs");
const cast = await import("../module/rules/spell-cast.mjs");

// The 33 legacy spells resolve their registry riders from the BINDING layer
// alone: nothing in this process ever called registerSw25SpellEffectChanges.
for (const key of LEGACY_KEYS) {
  const expected = fixture.spells[key];
  const resolved = riders.sw25SpellRiders(key);
  if (expected.choices) {
    assert.deepEqual(resolved.choices, expected.choices, `${key}: layer choices equal the fixture`);
    assert.deepEqual(resolved.changes, [], `${key}: a choices entry exposes no direct changes`);
  } else {
    assert.deepEqual(resolved.changes, expected.changes, `${key}: layer changes equal the fixture`);
    assert.equal(resolved.choices, null, `${key}: a changes entry exposes no choices`);
  }
  assert.equal(riders.sw25SpellRiders(key).source, "binding", `${key}: resolved from the binding layer`);
}

console.log("=== M04 riders: nothing else drives riders ===");
{
  // rule-validated but UNSTRUCTURED (Field Protection II) and unknown names
  // resolve to no riders; the invariant holds for the whole table.
  const inert = riders.sw25SpellRiders("Field Protection II");
  assert.deepEqual(inert, { changes: [], choices: null, source: "none" });
  assert.deepEqual(riders.sw25SpellRiders("Not A Spell"), { changes: [], choices: null, source: "none" });
  for (const spell of bindingsData.spells ?? []) {
    if (REVIEWED_M04_KEYS.has(spell.key)) continue;
    const resolved = riders.sw25SpellRiders(spell.key);
    assert.equal(resolved.source, "none", `${spell.key}: outside the reviewed set nothing drives riders`);
  }
}

console.log("=== M04 riders: Phase 9 reviewed rows (appraisal, daemon's sense) ===");
for (const [key, expectedChanges] of Object.entries(PHASE9_REVIEWED_RIDERS)) {
  const spell = bindingsBySpell.get(key);
  assert.ok(spell, `${key}: the bindings table carries the spell`);
  const driving = (spell.mechanics ?? []).filter(m => m.id === "M04" && m.reviewState === "rule-validated");
  assert.equal(driving.length, 1, `${key}: exactly ONE rule-validated (driving) M04 binding`);
  assert.ok(driving[0].ruleCitation && driving[0].ruleCitation.length > 0, `${key}: rule-validated carries a citation`);
  assert.deepEqual(driving[0].params.changes, expectedChanges, `${key}: binding changes equal the reviewed rider`);
  const resolved = riders.sw25SpellRiders(key);
  assert.deepEqual(resolved.changes, expectedChanges, `${key}: layer changes equal the reviewed rider`);
  assert.equal(resolved.choices, null, `${key}: a changes entry exposes no choices`);
  assert.equal(resolved.source, "binding", `${key}: resolved from the binding layer`);
}

console.log("=== M04 riders: registry API contract preserved (binding-first) ===");
{
  // The public registry API keeps its contract, now served by the bindings.
  assert.deepEqual(cast.spellEffectChangesFor("freeze"), fixture.spells.freeze.changes,
    "spellEffectChangesFor('freeze') returns the binding riders without any runtime registration");
  assert.deepEqual(cast.spellEffectChoicesFor("paralyze"), fixture.spells.paralyze.choices,
    "spellEffectChoicesFor('paralyze') returns the binding choices");
  assert.deepEqual(cast.spellEffectChangesFor("field protection ii"), [],
    "rule-validated but unstructured bindings keep producing no changes");

  // Runtime registration remains the fallback/override path (compatibility).
  const custom = [{ key: "skill.all", type: "add", value: -9 }];
  const unregister = cast.registerSw25SpellEffectChanges("freeze", custom);
  assert.deepEqual(cast.spellEffectChangesFor("freeze"), custom, "a runtime registration overrides the binding");
  unregister();
  assert.deepEqual(cast.spellEffectChangesFor("freeze"), fixture.spells.freeze.changes,
    "unregistering falls back to the binding riders (registry entries were replaced)");
}

console.log("=== M04 riders: the persistent-component gate reads the binding layer ===");
{
  const { hasCastPersistentComponent } = cast;
  const spell = (name, duration) => ({ uuid: `Item.${name}`, name, system: { duration, resistance: "" } });
  assert.equal(hasCastPersistentComponent(spell("Dark Mist", "3 minutes (18 r)")), true,
    "a timed spell with binding riders creates its persistent component");
  assert.equal(hasCastPersistentComponent(spell("Abyss Corridor", "10 minutes (60 rounds)")), true,
    "a duration-only binding (changes: []) still creates the reminder marker");
  assert.equal(hasCastPersistentComponent(spell("Plain Buff", "3 minutes (18 r)")), false,
    "a timed spell with no riders and no binding keeps creating nothing");
  assert.equal(hasCastPersistentComponent(spell("Field Protection II", "3 minutes (18 r)")), false,
    "rule-validated but unstructured bindings do not open the gate");
}

console.log("spell-riders: all checks passed.");
