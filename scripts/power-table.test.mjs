import assert from "node:assert/strict";
import { resolvePowerTableResult } from "../module/rules/power-table.mjs";
import { resolveSpecialSpellDamage, specialDamageBands, rollSpellPowerTableDamage } from "../module/rules/spell-damage.mjs";

const table = Object.fromEntries(
  Array.from({ length:10 }, (_, index) => [String(index + 3), (index + 3) * 2])
);
const customItem = { type: "spell", system: { powerTable: table } };
assert.equal(Object.hasOwn(customItem.system, "power"), false, "custom tables work without `system.power`");

for (let naturalTotal = 3; naturalTotal <= 12; naturalTotal++) {
  assert.deepEqual(
    resolvePowerTableResult(customItem, naturalTotal),
    { lookup:naturalTotal, result:naturalTotal * 2 },
    `natural total ${naturalTotal} resolves from the item's local table`
  );
}
assert.deepEqual(resolvePowerTableResult(customItem, 2), { lookup:3, result:6 }, "the legacy lower clamp remains");
assert.deepEqual(resolvePowerTableResult(customItem, 13), { lookup:12, result:24 }, "the legacy upper clamp remains");
assert.deepEqual(resolvePowerTableResult({ system: { powerTable: {} } }, 8), { lookup:8, result:0 }, "a missing row defaults to zero");
assert.ok(Number.isNaN(resolvePowerTableResult({ system: { powerTable: { "8":"-" } } }, 8).result), "unsupported nonnumeric entries retain Number() behavior");

const bands = [{ min:2, max:6, bonus:4, damageType:"physical", text:"Special damage band." }];
const specialSpell = { system: { specialDamageBands:bands, powerTable:{ "4":999 } } };
assert.equal(specialDamageBands(specialSpell), bands, "specialDamageBands remains an independent representation");
assert.deepEqual(resolveSpecialSpellDamage(bands, 4, 7), { band:bands[0], bonus:4, total:11 });

// ---------------------------------------------------------------------------
// Fist of God mode overrides (Phase 11a, M25 — CR II p. 141): a declared mode
// rolls on the mode's own Power Table row with the mode's critical value.
// The override is cast-scoped data: the spell Item is never written.
// ---------------------------------------------------------------------------

console.log("=== Fist of God mode overrides ===");

// Foundry seams (same shape as natural-results.test.mjs): the override path
// lives in the async damage roll.
let rollQueue = [];
const chatCreations = [];
class OverrideMockRoll {
  constructor(formula) { this.formula = formula; this.dice = []; }
  async evaluate() {
    const script = rollQueue.shift();
    assert.ok(script, `No scripted roll for "${this.formula}"`);
    this.dice = [{ results: script.map(value => ({ result: value, active: true })) }];
    this._total = script.reduce((sum, value) => sum + value, 0);
    return this;
  }
  get total() { return this._total; }
  async toMessage(message) { OverrideMockRoll.messages.push(message); }
}
OverrideMockRoll.messages = [];
globalThis.Roll = OverrideMockRoll;
globalThis.ChatMessage = {
  getSpeaker({ actor } = {}) { return { actor }; },
  async create(data) { chatCreations.push(data); return { id: `create-${chatCreations.length}` }; }
};
globalThis.foundry = {
  utils: {
    escapeHTML(value) {
      return String(value ?? "")
        .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
    },
    randomID() { return `r${Math.random().toString(36).slice(2, 12)}`; }
  }
};
globalThis.game = { combat: null };

const overrideActor = {
  id: "hero", name: "Hero", type: "character", uuid: "Actor.hero",
  system: { abilityBases: { mind: 6 }, abilityAdjustments: {} },
  updates: [], async update(data) { this.updates.push(data); },
  sheet: { render() {} }, getFlag() { return undefined; }, isToken: false
};
const overrideClass = { id: "cls-1", name: "Sorcerer", system: { level: 3 } };
// The spell's OWN table is empty and its own critical value (13) sits outside
// the 1..12 window, so it can never fire: every table value below comes from
// the override, and Magic Power stays the plain 4 (class 3 + Int 1).
const fogSpell = { id: "spl-fog", name: "Fist of God", type: "spell", uuid: "Item.spl-fog", system: { powerTable: {}, critical: 13 } };
const fogSnapshot = JSON.parse(JSON.stringify(fogSpell));

// (a) The three mode rows resolve their PRINTED values for representative
//     dice totals (CR III Power Table rows 20/30/40; each roll below its
//     mode's critical so no chain starts).
rollQueue = [[3, 4]]; // natural 7
const minorRow = await rollSpellPowerTableDamage({ actor: overrideActor, spell: fogSpell, castingClass: overrideClass, powerOverride: 20, mode: "minor" });
assert.equal(minorRow.tableValue, 5, "Power 20 row: natural 7 -> 5 (the spell's own empty table is ignored)");
assert.equal(minorRow.total, 9, "total = overridden table 5 + Magic Power 4");
rollQueue = [[3, 5]]; // natural 8
const majorRow = await rollSpellPowerTableDamage({ actor: overrideActor, spell: fogSpell, castingClass: overrideClass, powerOverride: 30, mode: "major" });
assert.equal(majorRow.tableValue, 8, "Power 30 row: natural 8 -> 8");
rollQueue = [[4, 6]]; // natural 10
const ancientRow = await rollSpellPowerTableDamage({ actor: overrideActor, spell: fogSpell, castingClass: overrideClass, powerOverride: 40, mode: "ancient" });
assert.equal(ancientRow.tableValue, 11, "Power 40 row: natural 10 -> 11");

// (b) criticalOverride extends the internal critical rule: natural 12 beats
//     the mode's critical 9 even though the spell's own value never could.
rollQueue = [[6, 6], [2, 3]];
const critRow = await rollSpellPowerTableDamage({ actor: overrideActor, spell: fogSpell, castingClass: overrideClass, powerOverride: 20, criticalOverride: 9, mode: "minor" });
assert.equal(critRow.critical, true, "the mode's critical 9 fires on natural 12");
assert.equal(critRow.chain.length, 2, "the critical continuation follows the internal rule");
assert.equal(critRow.total, 17, "table 10 + continuation 3 + Magic Power 4");
const overrideCard = chatCreations[chatCreations.length - 1].content;
assert.ok(overrideCard.includes("minor"), "the card names the declared mode");
assert.ok(overrideCard.includes("Power 20"), "the card shows the overridden Power row");
assert.ok(overrideCard.includes("Critical 9"), "the card shows the overridden critical value");

// (c) Control: without criticalOverride the spell's own (inert) value
//     governs — the same roll does NOT continue.
rollQueue = [[6, 6]];
const noCrit = await rollSpellPowerTableDamage({ actor: overrideActor, spell: fogSpell, castingClass: overrideClass, powerOverride: 20 });
assert.equal(noCrit.critical, false, "without the override the spell's own critical 13 never fires");
assert.equal(noCrit.chain.length, 1, "no continuation without a critical override");
assert.equal(noCrit.tableValue, 10, "the Power override still governs the table lookup");

// (d) No override at all -> today's behavior: the empty local table
//     resolves zero.
rollQueue = [[3, 4]];
const plainRow = await rollSpellPowerTableDamage({ actor: overrideActor, spell: fogSpell, castingClass: overrideClass });
assert.equal(plainRow.tableValue, 0, "no override -> the spell's own (empty) table, unchanged behavior");

// (e) The spell Item is NEVER written: deep-equal before/after.
assert.deepEqual(fogSpell, fogSnapshot, "the spell Item was never mutated by the override path");

console.log("Shared Power Table lookup tests passed.");
