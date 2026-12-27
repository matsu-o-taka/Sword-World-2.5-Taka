// Sword World 2.5 - Mako stone tests (Phase 11a, M25)
// Task 2: static schema assertions for the new `makoStone` Item type.
// Task 3 extends this suite with the payment math (CR I p. 158 rules).

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("..", import.meta.url).href;
const read = rel => readFile(new URL(rel, root), "utf8");

const systemJson = JSON.parse(await read("system.json"));
const templateJson = JSON.parse(await read("template.json"));

console.log("=== Task 2: makoStone manifest schema ===");

// system.json declares the new Item document type with only the description
// HTML field, exactly like the other simple item types.
assert.deepEqual(
  systemJson.documentTypes.Item.makoStone,
  { htmlFields: ["description"] },
  "system.json declares the makoStone Item document type with htmlFields [description]"
);

// template.json: the type list gains makoStone after equipment, and the
// template itself carries exactly the four documented leaf fields.
const itemTypes = templateJson.Item.types;
assert.ok(Array.isArray(itemTypes), "template.json Item.types is an array");
assert.equal(itemTypes.indexOf("makoStone"), itemTypes.indexOf("equipment") + 1,
  "template.json Item.types places makoStone right after equipment");
assert.deepEqual(
  templateJson.Item.makoStone,
  { mp: { value: 0, max: 0 }, description: "", sourceUrl: "" },
  "template.json Item.makoStone has exactly mp.value / mp.max / description / sourceUrl"
);

// The equipment template must remain untouched: mako stones are a separate
// type, no gear leakage, no quantity in the mako path.
assert.ok(templateJson.Item.equipment, "equipment template still present");
assert.ok("quantity" in templateJson.Item.equipment, "equipment keeps quantity");
assert.ok("consumable" in templateJson.Item.equipment, "equipment keeps consumable");
assert.ok(!("mp" in templateJson.Item.equipment), "equipment gains no mp field");

console.log("mako-stones.test.mjs: OK - makoStone schema assertions passed");

// ---------------------------------------------------------------------------
// Task 3: payment math (CR I p. 158: the caster declares how much MP the
// stone supplies; never more than it stores; one stone per cast; no damage
// mitigation; no extra action from mere possession).
// ---------------------------------------------------------------------------

console.log("=== Task 3: mako payment math ===");

const helpers = await import("../module/rules/mako-stones.mjs");

// Summon Fairy family: the first `requirement` MP are a sacrifice (not cost);
// contribution = min(stored - requirement, cost); the caster pays the rest.
const familyCases = [
  { stored: 5, cost: 6, requirement: 5, want: { sacrifice: 5, contribution: 0, casterMp: 6 } },
  { stored: 6, cost: 6, requirement: 5, want: { sacrifice: 5, contribution: 1, casterMp: 5 } },
  { stored: 8, cost: 6, requirement: 5, want: { sacrifice: 5, contribution: 3, casterMp: 3 } },
  { stored: 11, cost: 6, requirement: 5, want: { sacrifice: 5, contribution: 6, casterMp: 0 } }
];
for (const c of familyCases) {
  const got = helpers.sw25SummonFairyMakoPayment({ stored: c.stored, cost: c.cost, requirement: c.requirement });
  assert.deepEqual(got, c.want,
    `family payment stored=${c.stored} cost=${c.cost} R=${c.requirement}`);
}

// Fairy Lord requirement 10: cost 8, stored 12 → contribution 2, caster 6.
assert.deepEqual(
  helpers.sw25SummonFairyMakoPayment({ stored: 12, cost: 8, requirement: 10 }),
  { sacrifice: 10, contribution: 2, casterMp: 6 },
  "family payment honours the Fairy Lord requirement 10"
);

// General use: the declared amount drives it, clamped by both the stone's
// store and the spell's cost; no sacrifice.
const generalCases = [
  { stored: 5, cost: 6, declared: 5, want: { sacrifice: 0, contribution: 5, casterMp: 1 } },
  { stored: 3, cost: 6, declared: 99, want: { sacrifice: 0, contribution: 3, casterMp: 3 } },
  { stored: 9, cost: 2, declared: 99, want: { sacrifice: 0, contribution: 2, casterMp: 0 } },
  { stored: 6, cost: 6, declared: 0, want: { sacrifice: 0, contribution: 0, casterMp: 6 } },
  { stored: 6, cost: 6, declared: -4, want: { sacrifice: 0, contribution: 0, casterMp: 6 } },
  { stored: 6, cost: 6, declared: "junk", want: { sacrifice: 0, contribution: 0, casterMp: 6 } }
];
for (const c of generalCases) {
  const got = helpers.sw25GeneralMakoPayment({ stored: c.stored, cost: c.cost, declared: c.declared });
  assert.deepEqual(got, c.want,
    `general payment stored=${c.stored} cost=${c.cost} declared=${JSON.stringify(c.declared)}`);
}

// Stone inventory access.
const stones = [
  { type: "makoStone", name: "Stone A", system: { mp: { value: 4, max: 4 } } },
  { type: "makoStone", name: "Stone B", system: { mp: { value: 0, max: 6 } } },
  { type: "equipment", name: "Potion", system: { quantity: 1 } }
];
const actor = { items: stones };
assert.deepEqual(
  helpers.sw25MakoStonesOf(actor).map(s => s.name), ["Stone A", "Stone B"],
  "sw25MakoStonesOf returns only makoStone items"
);
assert.equal(helpers.hasUsableMakoStone(actor), true,
  "hasUsableMakoStone: true when a stone holds MP");
assert.equal(
  helpers.hasUsableMakoStone({ items: [stones[1], stones[2]] }), false,
  "hasUsableMakoStone: false when every stone is drained (or none exists)"
);
assert.equal(helpers.hasUsableMakoStone({ items: [] }), false,
  "hasUsableMakoStone: false with no items");

// Spending: stub documents record updates/deletes.
function makeStone(stored) {
  const stone = {
    system: { mp: { value: stored, max: stored } },
    updates: [], deleted: false,
    async update(data) { this.updates.push(data); this.system.mp.value = data["system.mp.value"]; },
    async delete() { this.deleted = true; }
  };
  return stone;
}

// Partial use keeps the remainder; nothing is deleted.
{
  const stone = makeStone(8);
  const result = await helpers.sw25SpendMakoStone(stone, 3);
  assert.deepEqual(result, { deleted: false, remaining: 5 }, "partial spend keeps the remainder");
  assert.deepEqual(stone.updates, [{ "system.mp.value": 5 }], "partial spend writes the new value");
  assert.equal(stone.deleted, false, "partial spend does not delete");
}

// Reaching 0 deletes the stone (it shatters).
{
  const stone = makeStone(3);
  const result = await helpers.sw25SpendMakoStone(stone, 3);
  assert.deepEqual(result, { deleted: true, remaining: 0 }, "draining to 0 shatters the stone");
  assert.equal(stone.deleted, true, "drained stone is deleted");
}

// alwaysConsume deletes even with remainder left (Summon Fairy sacrifice).
{
  const stone = makeStone(6);
  const result = await helpers.sw25SpendMakoStone(stone, 2, { alwaysConsume: true });
  assert.deepEqual(result, { deleted: true, remaining: 4 }, "alwaysConsume deletes the stone");
  assert.equal(stone.deleted, true, "alwaysConsume deletes regardless of remainder");
  assert.deepEqual(stone.updates, [{ "system.mp.value": 4 }], "alwaysConsume still writes the drawn value");
}

console.log("mako-stones.test.mjs: OK - payment math assertions passed");
