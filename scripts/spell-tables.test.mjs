// Sword World 2.5 - generic 2d spell-table engine tests (Phase 10, M21).
//
// Exercises module/rules/spell-tables.mjs headless (no Foundry globals):
// the table validator, the branch resolver, the spellTable accessor with its
// stored → legacy → canonical precedence, the rider-table predicates, the
// branch duration helper, and the static canonical-table check that pins the
// EXACT printed values (Monstrous Lore pp. 20-27; CR I p. 231 / CR II p. 323;
// CR II p. 180) copied verbatim into the module.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const tables = await import("../module/rules/spell-tables.mjs");
const { specialDamageBands, resolveSpecialSpellDamage } = await import("../module/rules/spell-damage.mjs");
const {
  SW25_SPELL_TABLES,
  validateSw25Table,
  resolveSw25TableBranch,
  spellTable,
  spellRiderTable,
  sw25SpellHasRiderTable,
  sw25TableBranchDuration,
  validateSw25RiderEffect
} = tables;

const record = label => console.log(`  ${label}`);

// A valid damage-shaped table spanning 2-12.
const validTable = () => ({
  roll: "2d",
  branches: [
    { min: 2, max: 6, effect: { kind: "damage", bonus: 1, damageType: "physical", text: "one" } },
    { min: 7, max: 9, effect: { kind: "damage", bonus: 2, damageType: "physical", text: "two" } },
    { min: 10, max: 12, effect: { kind: "damage", bonus: 3, damageType: "physical", text: "three" } }
  ]
});

const riderBranch = (overrides = {}) => ({
  min: 2, max: 12,
  effect: {
    kind: "rider",
    changes: [{ key: "combat.accuracy", type: "add", value: -1 }],
    duration: { rounds: 3, seconds: 30 },
    text: "printed",
    ...overrides
  }
});

// 1. validateSw25Table
{
  assert.deepEqual(validateSw25Table(validTable()), { ok: true });
  const reject = (table, code) => {
    const result = validateSw25Table(table);
    assert.equal(result.ok, false, `expected ${code}`);
    assert.equal(result.code, code, `expected code ${code}, got ${result.code ?? "none"}: ${result.error ?? ""}`);
  };
  reject(null, "not-an-object");
  reject("nope", "not-an-object");
  reject({ roll: "3d", branches: validTable().branches }, "bad-roll");
  reject({ roll: "2d", branches: [] }, "empty-branches");
  reject({ roll: "2d", branches: [{ min: 2, max: 5, effect: validTable().branches[0].effect }, { min: 7, max: 12, effect: validTable().branches[1].effect }] }, "coverage");
  reject({ roll: "2d", branches: [{ min: 2, max: 7, effect: validTable().branches[0].effect }, { min: 7, max: 12, effect: validTable().branches[1].effect }] }, "overlap");
  reject({ roll: "2d", branches: [{ min: 7, max: 6, effect: validTable().branches[0].effect }, { min: 2, max: 6, effect: validTable().branches[0].effect }, { min: 10, max: 12, effect: validTable().branches[2].effect }] }, "bad-bounds");
  reject({ roll: "2d", branches: [{ min: 1, max: 6, effect: validTable().branches[0].effect }, { min: 7, max: 12, effect: validTable().branches[1].effect }] }, "bad-bounds");
  reject({ roll: "2d", branches: [{ min: 2, max: 6, effect: validTable().branches[0].effect }, { min: 7, max: 13, effect: validTable().branches[1].effect }] }, "bad-bounds");
  reject({ roll: "2d", branches: [{ min: 2, max: 6, effect: { kind: "explode" } }, { min: 7, max: 12, effect: validTable().branches[1].effect }] }, "bad-effect");
  reject({ roll: "2d", branches: [{ min: 2, max: 6, effect: null }, { min: 7, max: 12, effect: validTable().branches[1].effect }] }, "bad-effect");
  const coverage = validateSw25Table({ roll: "2d", branches: [{ min: 2, max: 5, effect: validTable().branches[0].effect }, { min: 7, max: 12, effect: validTable().branches[1].effect }] });
  assert.match(coverage.error, /\b6\b/, "the coverage error names the first missing total");
  // A rider branch with no pieces and no manual flag is rejected.
  reject({ roll: "2d", branches: [{ min: 2, max: 6, effect: { kind: "rider", text: "empty" } }, { min: 7, max: 12, effect: validTable().branches[1].effect }] }, "bad-rider");
  // A rider with a non-integer duration is rejected.
  reject({ roll: "2d", branches: [riderBranch({ duration: { rounds: 2.5, seconds: 25 } }), { min: 7, max: 12, effect: validTable().branches[1].effect }] }, "bad-rider");
  // A rider with an unknown change key / unknown condition / bad restriction is rejected.
  reject({ roll: "2d", branches: [riderBranch({ changes: [{ key: "combat.nonsense", type: "add", value: 1 }] }), { min: 7, max: 12, effect: validTable().branches[1].effect }] }, "bad-rider");
  reject({ roll: "2d", branches: [riderBranch({ conditions: ["flabbergasted"], changes: [] }), { min: 7, max: 12, effect: validTable().branches[1].effect }] }, "bad-rider");
  reject({ roll: "2d", branches: [riderBranch({ restrictions: [{ facet: "teleport" }], changes: [] }), { min: 7, max: 12, effect: validTable().branches[1].effect }] }, "bad-rider");
  // A manual rider branch (no pieces) is valid — alone on its table.
  assert.deepEqual(validateSw25Table({ roll: "2d", branches: [riderBranch({ manual: true, changes: [], duration: undefined, min: 2, max: 12 })] }), { ok: true });
  record("validateSw25Table: shapes, bounds, coverage/overlap naming the first missing total, effects, riders");
}

// 2. resolveSw25TableBranch
{
  const table = validTable();
  for (const [total, expected] of [[2, 0], [6, 0], [7, 1], [9, 1], [10, 2], [12, 2]]) {
    assert.equal(resolveSw25TableBranch(table, total), table.branches[expected], `total ${total} hits branch ${expected}`);
  }
  assert.equal(resolveSw25TableBranch(table, 1), null, "below every branch");
  assert.equal(resolveSw25TableBranch(table, 13), null, "above every branch");
  assert.equal(resolveSw25TableBranch(table, "7"), table.branches[1], "numeric strings resolve");
  assert.equal(resolveSw25TableBranch(table, NaN), null, "non-numeric resolves nothing");
  // First match wins on a (malformed) overlapping input: no validation here.
  const overlapping = { roll: "2d", branches: [{ min: 2, max: 9, effect: { kind: "damage", bonus: 1, damageType: "physical", text: "wide" } }, { min: 5, max: 12, effect: { kind: "damage", bonus: 2, damageType: "physical", text: "later" } }] };
  assert.equal(resolveSw25TableBranch(overlapping, 6), overlapping.branches[0], "first match wins");
  record("resolveSw25TableBranch: inclusive bounds, first match, null outside, no validation");
}

// 3. spellTable precedence: stored table → stored legacy bands → canonical.
{
  const stored = validTable();
  const storedSpell = { name: "Whatever", system: { table: stored } };
  assert.equal(spellTable(storedSpell), stored, "a valid stored table wins verbatim");

  // An INVALID stored table warns and falls through to the canonical match.
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  const brokenSpell = { name: "Wolf's Bite", system: { table: { roll: "2d", branches: [{ min: 2, max: 3, effect: { kind: "damage", bonus: 0, damageType: "physical", text: "gap" } }] } } };
  const fellThrough = spellTable(brokenSpell);
  console.warn = originalWarn;
  assert.equal(fellThrough, SW25_SPELL_TABLES["wolf's bite"], "invalid stored table falls through to canonical");
  assert.ok(warnings.some(w => w.includes("table")), "the fall-through warns");

  // Stored legacy bands convert to a damage table.
  const bands = [{ min: 2, max: 6, bonus: 5, damageType: "physical", text: "legacy" }];
  const legacy = spellTable({ name: "Unlisted Spell", system: { specialDamageBands: bands } });
  assert.equal(legacy.roll, "2d");
  assert.equal(legacy.branches.length, 1);
  assert.deepEqual(legacy.branches[0].effect, { kind: "damage", bonus: 5, damageType: "physical", text: "legacy" });

  // Canonical matched by name, by alias and by sourceUrl slug.
  assert.equal(spellTable({ name: "Wolf's Bite", system: {} }), SW25_SPELL_TABLES["wolf's bite"]);
  assert.equal(spellTable({ name: "Wolfs Bite", system: {} }), SW25_SPELL_TABLES["wolf's bite"], "alias without apostrophe");
  assert.equal(spellTable({ name: "Bohr Rush", system: {} }), SW25_SPELL_TABLES["boar rush"], "printed-spelling alias");
  assert.equal(spellTable({ system: { sourceUrl: "https://sw25.wikidot.com/spell:wolfs-bite" } }), SW25_SPELL_TABLES["wolf's bite"]);
  assert.equal(spellTable({ system: { sourceUrl: "https://sw25.wikidot.com/spell:bohr-rush" } }), SW25_SPELL_TABLES["boar rush"]);
  assert.equal(spellTable({ name: "†Banish", system: {} }), SW25_SPELL_TABLES["†banish"], "markered canonical name");
  assert.equal(spellTable({ system: { sourceUrl: "https://sw25.wikidot.com/fspell:insanity" } }), SW25_SPELL_TABLES["insanity"], "fspell slug");
  assert.equal(spellTable({ name: "Fire Bolt", system: {} }), null, "no table, no match");
  record("spellTable: stored wins, invalid stored warns + falls through, legacy bands convert, canonical by name/alias/slug");
}

// 4. rider predicates
{
  for (const key of ["insanity", "†banish", "‡fear"]) {
    assert.ok(sw25SpellHasRiderTable({ name: key === "insanity" ? "Insanity" : key }), `${key} is a rider spell`);
    assert.equal(spellRiderTable({ name: key === "insanity" ? "Insanity" : key }), SW25_SPELL_TABLES[key]);
  }
  for (const key of ["wolf's bite", "thorn bash", "kong smash", "boar rush", "marsavra smash", "lunar attack", "double stomp"]) {
    assert.equal(sw25SpellHasRiderTable({ name: key }), false, `${key} is damage-only`);
  }
  assert.equal(sw25SpellHasRiderTable({ name: "Fire Bolt" }), false);
  // A stored rider table on any spell also counts.
  assert.equal(sw25SpellHasRiderTable({ name: "Custom", system: { table: { roll: "2d", branches: [riderBranch()] } } }), true);
  record("sw25SpellHasRiderTable / spellRiderTable: 3 canonical rider spells, 7 damage spells, none without tables");
}

// 5. sw25TableBranchDuration
{
  assert.deepEqual(sw25TableBranchDuration({ kind: "rider", duration: { rounds: 3, seconds: 30 } }), { rounds: 3, seconds: 30 });
  assert.deepEqual(sw25TableBranchDuration({ kind: "rider", duration: { rounds: 18, seconds: 180 } }), { rounds: 18, seconds: 180 });
  assert.equal(sw25TableBranchDuration({ kind: "rider", duration: { rounds: 0, seconds: 0 } }), null, "zero rounds");
  assert.equal(sw25TableBranchDuration({ kind: "rider", duration: { rounds: 2.5, seconds: 25 } }), null, "fractional rounds");
  assert.equal(sw25TableBranchDuration({ kind: "rider" }), null, "missing duration");
  assert.equal(sw25TableBranchDuration(null), null);
  record("sw25TableBranchDuration: round-trips authored rounds/seconds, null otherwise");
}

// 6. Static canonical check: every table validates; printed values pinned.
{
  for (const [key, table] of Object.entries(SW25_SPELL_TABLES)) {
    const result = validateSw25Table(table);
    assert.deepEqual(result, { ok: true }, `canonical table ${key} validates: ${result.error ?? ""}`);
    assert.equal(table.roll, "2d");
    assert.ok(typeof table.citation === "string" && table.citation.includes("p."), `${key} carries its printed citation`);
  }

  // The 7 damage tables: EXACT printed bonuses (the migration regression).
  const printed = {
    "wolf's bite": [0, 3, 6],
    "thorn bash": [4, 7, 13],
    "kong smash": [12, 15, 18],
    "boar rush": [13, 16, 19],
    "marsavra smash": [18, 21, 24],
    "lunar attack": [18, 21, 36],
    "double stomp": [24, 27, 30]
  };
  for (const [key, bonuses] of Object.entries(printed)) {
    const branches = SW25_SPELL_TABLES[key].branches;
    assert.equal(branches.length, 3);
    assert.deepEqual(branches.map(b => b.min), [2, 7, 10], `${key} bounds`);
    assert.deepEqual(branches.map(b => b.max), [6, 9, 12]);
    branches.forEach((b, i) => {
      assert.equal(b.effect.kind, "damage");
      assert.equal(b.effect.bonus, bonuses[i], `${key} branch ${i + 1} printed bonus`);
      assert.equal(b.effect.damageType, "physical");
      assert.match(b.effect.text, /^(\d+ \+ Magic Power points of physical damage\.|Magic Power points as physical damage\.)$/, `${key} printed band text`);
    });
  }
  assert.match(SW25_SPELL_TABLES["double stomp"].branches[0].effect.text, /^24 \+ Magic Power/, "Double Stomp keeps its printed 24/27/30");

  // Insanity (CR II p. 180): the three approved branch payloads.
  {
    const t = SW25_SPELL_TABLES["insanity"];
    assert.match(t.citation, /CR II p\. 180/);
    const [berserk, dull, majorless] = t.branches;
    assert.deepEqual(berserk.effect.changes, [
      { key: "combat.accuracy", type: "add", value: 2 },
      { key: "combat.evasion", type: "add", value: -2 }
    ]);
    assert.deepEqual(berserk.effect.conditions, ["berserk"]);
    assert.deepEqual(berserk.effect.duration, { rounds: 3, seconds: 30 });
    assert.ok(berserk.effect.note.includes("Low"), "the intellect-Low clause travels in the note");
    assert.deepEqual(dull.effect.changes, [{ key: "ability.intelligence", type: "add", value: -12 }]);
    assert.deepEqual(dull.effect.duration, { rounds: 18, seconds: 180 });
    assert.ok(dull.effect.note.includes("minimum of 1"), "the min-1 clause travels in the note");
    assert.deepEqual(majorless.effect.restrictions, [{ facet: "attack" }, { facet: "spellcast" }]);
    assert.deepEqual(majorless.effect.duration, { rounds: 3, seconds: 30 });
    assert.ok(majorless.effect.note.includes("Minor Actions"), "the allowed-actions clause travels in the note");
  }

  // †Banish / ‡Fear (shared printed table): same three branch kinds.
  {
    const banish = SW25_SPELL_TABLES["†banish"];
    const fear = SW25_SPELL_TABLES["‡fear"];
    for (const [key, t, cite] of [["†banish", banish, /CR I p\. 231/], ["‡fear", fear, /CR II p\. 323/]]) {
      assert.match(t.citation, cite, `${key} citation`);
      const [berserk, fearBranch, manual] = t.branches;
      assert.deepEqual(berserk.effect.changes, [
        { key: "combat.accuracy", type: "add", value: 2 },
        { key: "combat.evasion", type: "add", value: -2 }
      ]);
      assert.deepEqual(berserk.effect.conditions, ["berserk"]);
      assert.deepEqual(berserk.effect.duration, { rounds: 3, seconds: 30 });
      assert.deepEqual(fearBranch.effect.changes, [
        { key: "combat.accuracy", type: "add", value: -1 },
        { key: "combat.evasion", type: "add", value: -1 },
        { key: "combat.spellcasting", type: "add", value: -1 }
      ]);
      assert.deepEqual(fearBranch.effect.duration, { rounds: 18, seconds: 180 });
      assert.equal(manual.effect.manual, true, `${key} 10-12 is the manual branch`);
      assert.equal(manual.effect.changes, undefined);
      assert.equal(manual.effect.conditions, undefined);
      assert.equal(manual.effect.restrictions, undefined);
      assert.ok(manual.effect.text.includes("flee"), `${key} manual branch keeps its printed text`);
      // The shared manual branch's validator still accepts it.
      assert.deepEqual(validateSw25RiderEffect(manual.effect), { ok: true });
    }
  }
  record("canonical tables: validate, exact printed bonuses, exact approved rider payloads with citations");
}

// 7. Migration (Task 3): specialDamageBands is a view over the table engine.
{
  const viewOf = table => table.branches.map(b => ({ min: b.min, max: b.max, bonus: b.effect.bonus, damageType: b.effect.damageType, text: b.effect.text }));
  const damageKeys = ["wolf's bite", "thorn bash", "kong smash", "boar rush", "marsavra smash", "lunar attack", "double stomp"];
  for (const key of damageKeys) {
    const byName = spellTable({ name: key });
    assert.deepEqual(specialDamageBands({ name: key }), viewOf(byName), `${key} by name`);
  }
  assert.deepEqual(
    specialDamageBands({ system: { sourceUrl: "https://sw25.wikidot.com/spell:wolfs-bite" } }),
    viewOf(SW25_SPELL_TABLES["wolf's bite"]),
    "wolf's bite by slug"
  );
  assert.deepEqual(
    specialDamageBands({ system: { sourceUrl: "https://sw25.wikidot.com/spell:bohr-rush" } }),
    viewOf(SW25_SPELL_TABLES["boar rush"]),
    "boar rush by its printed bohr-rush slug"
  );

  // A stored TABLE returns its damage view through specialDamageBands.
  const storedTable = validTable();
  assert.deepEqual(
    specialDamageBands({ name: "Unlisted", system: { table: storedTable } }),
    viewOf(storedTable),
    "stored table's damage view"
  );

  // BOTH stored bands and a stored table: the stored table wins.
  const legacyBands = [{ min: 2, max: 12, bonus: 99, damageType: "physical", text: "legacy" }];
  assert.deepEqual(
    specialDamageBands({ name: "Unlisted", system: { table: storedTable, specialDamageBands: legacyBands } }),
    viewOf(storedTable),
    "a stored table outranks stored bands"
  );

  // Identity: stored bands without a table come back BY REFERENCE.
  const storedBands = [{ min: 2, max: 6, bonus: 4, damageType: "physical", text: "Special damage band." }];
  const bandsSpell = { system: { specialDamageBands: storedBands } };
  assert.equal(specialDamageBands(bandsSpell), storedBands, "stored bands remain the stored array reference");

  // Rider tables carry NO damage bands: the damage-branch view is empty, so
  // rider spells never enter the special-damage path (no Magic Power
  // prerequisite, no Power Table damage roll).
  for (const key of ["insanity", "\u2020banish", "\u2021fear"]) {
    assert.notEqual(spellTable({ name: key }), null, `${key} resolves its rider table`);
    assert.deepEqual(specialDamageBands({ name: key }), [], `${key} has no damage bands`);
  }
  const riderTable = {
    roll: "2d",
    branches: [
      validTable().branches[0],
      { min: 7, max: 9, effect: riderBranch().effect },
      validTable().branches[2]
    ]
  };
  assert.deepEqual(
    specialDamageBands({ name: "Unlisted", system: { table: riderTable } }),
    [viewOf(validTable())[0], viewOf(validTable())[2]],
    "a stored mixed table keeps only its damage branches"
  );

  // resolveSpecialSpellDamage keeps its shape, resolving through the engine.
  const wolfBands = specialDamageBands({ name: "Wolf's Bite" });
  assert.deepEqual(resolveSpecialSpellDamage(wolfBands, 8, 5), { band: wolfBands[1], bonus: 3, total: 8 }, "printed 7-9 band: 3 + Magic Power 5");
  assert.deepEqual(resolveSpecialSpellDamage(wolfBands, 2, 0), { band: wolfBands[0], bonus: 0, total: 0 });
  assert.deepEqual(resolveSpecialSpellDamage(wolfBands, 12, 1), { band: wolfBands[2], bonus: 6, total: 7 });
  assert.equal(resolveSpecialSpellDamage(wolfBands, 13, 5), null, "outside 2-12");
  record("specialDamageBands: canonical/slug/stored-table views, both-case precedence, by-reference bands, resolver shape");
}

console.log("spell-tables.test.mjs: all table-engine assertions passed.");
