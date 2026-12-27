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
