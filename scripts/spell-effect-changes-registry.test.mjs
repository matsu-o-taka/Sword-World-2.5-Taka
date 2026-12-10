// Sword World 2.5 - spell roll-penalty rider registry tests.
//
// Plan 2026-11-28-spell-roll-penalty-riders, Task 1: the SPELL_EFFECT_CHANGES
// registry in rules/spell-cast.mjs — the full source-cited entry table (every
// citation verified against the original PDFs), the "all action checks" union
// generator (CR I p. 114: Action Checks = every Skill Check except
// Death/Fortitude/Willpower), the { choices } form (Petrovenom, Paralyze), and
// the register/unregister API. Registry keys are canonical: a leading ⏩/△
// marker run is stripped before lookup.

import assert from "node:assert/strict";

// ── Global Foundry environment mock (before any module import) ─────────────

class MockRoll {
  constructor(formula) { this.formula = formula; this.dice = []; }
  async evaluate() { this._total = 0; this._diceTotal = 0; this.dice = [{ results: [] }]; return this; }
  get total() { return this._total; }
  get diceTotal() { return this._diceTotal; }
  async toMessage() {}
}
globalThis.Roll = MockRoll;
globalThis.ChatMessage = {
  getSpeaker: ({ actor } = {}) => ({ actor }),
  async create(data) { return { id: "msg-1", ...data }; }
};
globalThis.fromUuid = async () => null;
globalThis.Hooks = { on() {} };
globalThis.ui = { notifications: { warn() {}, info() {}, error() {} } };
globalThis.foundry = {
  applications: { api: { DialogV2: class MockDialogV2 { static async wait() { return null; } } } },
  data: { ActiveEffectTypeDataModel: class ActiveEffectTypeDataModelStub {} },
  utils: {
    escapeHTML: value => String(value ?? ""),
    randomID: () => `r${Math.random().toString(36).slice(2, 12)}`
  }
};
globalThis.game = {
  user: { isGM: true, id: "gm-user", targets: [] },
  actors: [],
  items: { get: () => null },
  users: { activeGM: { id: "gm-user" } },
  socket: { async emit() {}, on() {} },
  combat: null,
  combats: { get: () => null }
};

import { SKILL_DEFINITIONS } from "../module/rules/skill-definitions.mjs";
import { resolveSw25EffectTargetKey } from "../module/effects/targets.mjs";
import {
  actionCheckChanges,
  registerSw25SpellEffectChanges,
  spellEffectChangesFor,
  spellEffectChoicesFor
} from "../module/rules/spell-cast.mjs";

// ── Expectations ────────────────────────────────────────────────────────────

const C = (key, value) => ({ key, type: "add", value });

// CR I p. 114: an Action Check is every Skill Check except Death, Fortitude
// and Willpower. The union is the four combat roll keys plus every defined
// skill check — never the `skill.all` wildcard (which includes resistances).
const ACTION_CHECK_COMBAT_KEYS = ["combat.accuracy", "combat.evasion", "combat.initiative", "combat.magicPower"];
const actionUnion = value => [
  ...ACTION_CHECK_COMBAT_KEYS.map(key => C(key, value)),
  ...SKILL_DEFINITIONS.map(def => C(`skill.${def.key}`, value))
];

// [canonical key, { changes } | { choices }] — citations verified in the
// original Sword World 2.5 PDFs (see the design spec's entry table).
const EXPECTED = [
  // ── Instant/X riders ──────────────────────────────────────────────────────
  ["freeze",                { changes: [C("skill.all", -4)] }],                                    // CR III p. 166
  ["dark mist",             { changes: [C("combat.evasion", -2)] }],                               // CR I p. 225
  ["cold rain",             { changes: [C("combat.evasion", -1)] }],                               // CR I p. 241
  ["chilling breath",       { changes: [C("combat.accuracy", -2), C("combat.evasion", -2)] }],     // Monstrous Lore p. 24
  ["holy light ii",         { changes: [C("resistance.willpower", -2)] }],                        // CR III p. 144
  ["holy tree",             { changes: [C("combat.evasion", -4)] }],                               // CR III p. 153
  ["mind bomb",             { changes: [C("combat.magicPower", -4), C("skill.performance-spirit", -4)] }],   // CR II p. 160
  ["noisy disturbance",     { changes: [C("combat.magicPower", -4), C("skill.performance-spirit", -4)] }],   // Monstrous Lore p. 24
  ["hallucinogenic spores", { changes: actionUnion(-4) }],                                          // Monstrous Lore p. 25 (CR I p. 114)
  ["shock bomb",            { changes: [C("ability.agility", -12)] }],                            // CR I p. 244
  ["berserk",               { changes: [C("combat.accuracy", 3), C("resistance.fortitude", 3), C("resistance.willpower", 3), C("combat.evasion", -3)] }], // CR II p. 326
  ["petrovenom",            { choices: [[C("ability.dexterity", -6)], [C("ability.agility", -6)]] }],           // Monstrous Lore p. 22
  // ── Timed (non-Instant/X) riders — they also gate the persistent route ────
  ["atrophy",               { changes: [C("combat.initiative", -2)] }],                           // Abyss Breaker p. 175 / Monstrous Lore p. 43
  ["anaconda constrictor",  { changes: [C("combat.accuracy", -2), C("combat.evasion", -2)] }],     // Monstrous Lore p. 21
  ["bad halation",          { changes: [C("combat.evasion", -1), C("resistance.willpower", -1)] }], // Abyss Breaker p. 21
  ["bad steam",             { changes: [C("combat.accuracy", -1), C("combat.evasion", -1)] }],     // Monstrous Lore p. 20
  ["bind operation",        { changes: actionUnion(-2) }],                                         // CR II p. 137 (CR I p. 114)
  ["binding thorn",         { changes: [C("combat.accuracy", -1), C("combat.evasion", -1)] }],     // CR II p. 152
  ["blood mist",            { changes: [C("combat.accuracy", -2), C("combat.evasion", -2)] }],     // Monstrous Lore p. 41
  ["daemon's scream",       { changes: [C("resistance.fortitude", -2), C("resistance.willpower", -2)] }],    // Monstrous Lore p. 42
  ["desultory",             { changes: [C("combat.magicPower", -4)] }],                            // CR III p. 136
  ["enticing aroma",        { changes: [C("skill.all", -2)] }],                                    // Magus Arts p. 116
  ["entrapment",            { changes: [C("combat.evasion", -2)] }],                               // CR II p. 165
  ["fanaticism",            { changes: [C("combat.accuracy", 2), C("combat.evasion", -2)] }],      // CR I p. 226
  ["goof adventurer",       { changes: [C("skill.search-intelligence", -2), C("skill.disable-dexterity", -2), C("skill.spot-traps-intelligence", -2)] }], // Magus Arts p. 123
  ["lightning bind",        { changes: actionUnion(-2) }],                                         // CR III p. 136
  ["mental boost",          { changes: [C("resistance.fortitude", -2), C("resistance.willpower", 2)] }],     // Abyss Breaker p. 20
  ["paralyze",              { choices: [[C("combat.accuracy", -2)], [C("combat.evasion", -2)]] }], // CR I p. 221
  ["signal bullet",         { changes: actionUnion(-2) }],                                         // Magus Arts p. 127
  ["suppressing gaze",      { changes: actionUnion(-2) }],                                         // Monstrous Lore p. 26
  ["surrounding attackers", { changes: [C("combat.evasion", -1)] }],                               // Monstrous Lore p. 20
];

let count = 0;
const record = label => { count += 1; console.log(`ok ${count} - ${label}`); };

// ── 1. Canonical keys: leading ⏩/△ markers are stripped ────────────────────

assert.deepEqual(spellEffectChangesFor("⏩Freeze"), [C("skill.all", -4)], "⏩Freeze resolves the canonical \"freeze\" entry");
record("marker spell names resolve the canonical registry key (⏩Freeze)");

assert.deepEqual(spellEffectChangesFor("△Atrophy"), [C("combat.initiative", -2)], "△Atrophy resolves \"atrophy\"");
assert.deepEqual(spellEffectChangesFor("⏩Signal Bullet"), actionUnion(-2), "⏩Signal Bullet resolves \"signal bullet\"");
record("△/⏩-marked timed spells resolve their canonical entries");

// ── 2. The full entry table ─────────────────────────────────────────────────

for (const [key, expected] of EXPECTED) {
  if (expected.changes) {
    assert.deepEqual(spellEffectChangesFor(key), expected.changes, `changes of "${key}"`);
    assert.equal(spellEffectChoicesFor(key), null, `"${key}" has no choices`);
  } else {
    assert.deepEqual(spellEffectChoicesFor(key), expected.choices, `choices of "${key}"`);
    assert.deepEqual(spellEffectChangesFor(key), [], `a choices entry reads as no plain changes ("${key}")`);
  }
}
record(`all ${EXPECTED.length} registry entries match the source-cited table`);

// ── 3. Documented exclusions stay unregistered ──────────────────────────────

// †Banish (CR I p. 231), ‡Fear (CR II p. 323) and Insanity (CR II p. 180) roll
// on the 2d6 table: branch-dependent penalty AND duration, not a static rider.
// Smoke Bomb removes vision penalties (false positive of the text scan).
for (const excluded of ["†Banish", "‡Fear", "Insanity", "Smoke Bomb", "No Such Spell"]) {
  assert.deepEqual(spellEffectChangesFor(excluded), [], `"${excluded}" has no plain changes`);
  assert.equal(spellEffectChoicesFor(excluded), null, `"${excluded}" has no choices`);
}
record("table-rolled and false-positive spells stay unregistered");

// ── 4. Every registered key resolves to a known effect target ───────────────

for (const [, expected] of EXPECTED) {
  const alternatives = expected.choices ?? [expected.changes];
  for (const changes of alternatives) {
    for (const change of changes) {
      const resolved = resolveSw25EffectTargetKey(change.key);
      assert.ok(resolved.ok === true && resolved.code === "known-target",
        `"${change.key}" must resolve as a known target (got ${resolved.code})`);
    }
  }
}
for (const change of actionUnion(-4)) {
  assert.ok(resolveSw25EffectTargetKey(change.key).code === "known-target", `action-union key "${change.key}" is known`);
}
record("every registered change key resolves as a known effect target");

// ── 5. actionCheckChanges: the CR I p. 114 action-check union ───────────────

{
  const union = actionCheckChanges(-4);
  assert.deepEqual(union, actionUnion(-4), "actionCheckChanges(-4) = 4 combat keys + every skill.<key>");
  assert.equal(union.length, ACTION_CHECK_COMBAT_KEYS.length + SKILL_DEFINITIONS.length);
  assert.ok(union.every(change => change.type === "add" && change.value === -4));
  assert.ok(!union.some(change => change.key === "skill.all"), "the action-check union never uses the skill.all wildcard");
  assert.ok(!union.some(change => change.key.startsWith("resistance.")), "the action-check union excludes Fortitude/Willpower (CR I p. 114)");
  const bonus = actionCheckChanges(2);
  assert.ok(bonus.every(change => change.value === 2), "the same union carries bonuses");
  record("actionCheckChanges generates the CR I p. 114 union (no skill.all, no resistance.*)");
}

// ── 6. Returned arrays are fresh copies ─────────────────────────────────────

{
  const first = spellEffectChangesFor("dark mist");
  first.push(C("skill.all", -99));
  first[0].value = 99;
  assert.deepEqual(spellEffectChangesFor("dark mist"), [C("combat.evasion", -2)], "plain changes are copied per call");

  const choices = spellEffectChoicesFor("petrovenom");
  choices[0][0].value = 99;
  choices.push([C("skill.all", 1)]);
  assert.deepEqual(spellEffectChoicesFor("petrovenom"), [[C("ability.dexterity", -6)], [C("ability.agility", -6)]], "choices are deep-copied per call");
  record("registry readers return fresh copies (mutating them cannot corrupt the registry)");
}

// ── 7. Registration validation ──────────────────────────────────────────────

assert.throws(() => registerSw25SpellEffectChanges("", []), TypeError);
assert.throws(() => registerSw25SpellEffectChanges("x", "not-an-array"), TypeError);
assert.throws(() => registerSw25SpellEffectChanges("x", { choices: "nope" }), TypeError);
assert.throws(() => registerSw25SpellEffectChanges("x", { choices: [] }), TypeError);
assert.throws(() => registerSw25SpellEffectChanges("x", { choices: [[]] }), TypeError);
assert.throws(() => registerSw25SpellEffectChanges("x", [{ key: "", value: 1 }]), TypeError);
assert.throws(() => registerSw25SpellEffectChanges("x", [{ key: "combat.evasion" }]), TypeError);
record("invalid registrations (both forms) throw TypeError");

// ── 8. Register/unregister is reversible and restores the previous entry ─────

{
  const unregister = registerSw25SpellEffectChanges("Probe Spell", { choices: [[C("combat.evasion", -2)]] });
  assert.deepEqual(spellEffectChoicesFor("Probe Spell"), [[C("combat.evasion", -2)]]);
  assert.deepEqual(spellEffectChangesFor("Probe Spell"), []);
  unregister();
  assert.equal(spellEffectChoicesFor("Probe Spell"), null, "unregister removes the choices entry");

  const override = [C("skill.all", -1)];
  const unregisterFreeze = registerSw25SpellEffectChanges("Freeze", override);
  assert.deepEqual(spellEffectChangesFor("Freeze"), override, "an override replaces the built-in entry");
  unregisterFreeze();
  assert.deepEqual(spellEffectChangesFor("Freeze"), [C("skill.all", -4)], "unregister restores the built-in entry");
  record("register/unregister works for both forms and restores previous entries");
}

console.log(`\n${count} checks passed — spell-effect-changes registry`);
