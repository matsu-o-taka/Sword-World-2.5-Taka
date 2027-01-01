import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SW25Importer } from "../module/importer/sw25-importer.mjs";

let selections = [];
globalThis.Dialog = class {
  constructor(options) {
    this.options = options;
  }
  render() {
    const index = selections.shift() ?? 0;
    const callback = this.options.buttons.next?.callback ?? this.options.buttons.import?.callback;
    callback({ find: () => ({ val: () => index }) });
    return this;
  }
};

const created = [];
const actor = {
  async createEmbeddedDocuments(_type, documents) {
    created.push(...documents);
    return documents;
  },
  sheet: { render() {} }
};

for (const [sourceUrl, expectedMetallic] of [
  ["https://sw25.wikidot.com/items:metal-armor", true],
  ["https://sw25.wikidot.com/items:nonmetallic-armor", false]
]) {
  const tables = SW25Importer.armourFallbackTables(sourceUrl);
  assert.equal(tables.length, 4, "every official armor category has B/A/S/SS fallback tables");
  assert.deepEqual(tables.map(table => table.name.split("-")[0]), ["B", "A", "S", "SS"]);
  for (let index = 0; index < tables.length; index += 1) {
    selections = [index, 0];
    const item = await SW25Importer.chooseArmourTable([], actor, sourceUrl);
    assert.equal(item.system.metallic, expectedMetallic,
      `${tables[index].name} imports with source-category material, not a display-name guess`);
    assert.equal(item.system.sourceUrl, sourceUrl);
  }
}

for (const sourceUrl of [
  "https://sw25.wikidot.com/items:shields",
  "https://sw25.wikidot.com/items:unknown-defense"
]) {
  selections = [0, 0];
  const item = await SW25Importer.chooseArmourTable([
    { name: "Representative Table", items: [{ name: "Shield", minStrength: 1, evasion: 0, defence: 1, magicalDefence: 0, notes: "" }] }
  ], actor, sourceUrl);
  assert.equal(Object.hasOwn(item.system, "metallic"), false,
    `${sourceUrl} must not infer armor material`);
}

{
  const folderNames = [
    ["B-Rank Metal Armor", true], ["A-Rank Metal Armor", true],
    ["S-Rank Metal Armor", true], ["SS-Rank Metal Armor", true],
    ["B-Rank Nonmetallic Armor", false], ["A-Rank Nonmetallic Armor", false],
    ["S-Rank Nonmetallic Armor", false], ["SS-Rank Nonmetallic Armor", false]
  ];
  const updates = [];
  const items = folderNames.map(([name, metallic], index) => {
    const item = {
      id: `world-${index}`, type: "armour", folder: { name },
      system: { defence: index + 2, sourceUrl: `source-${index}`, equipped: index % 2 === 0 },
      async update(changes) {
        updates.push({ id: this.id, changes });
        this.system.metallic = changes["system.metallic"];
      }
    };
    assert.equal(typeof metallic, "boolean");
    return item;
  });
  const shield = {
    id: "shield", type: "armour", folder: { name: "B-Rank Shields" }, system: {},
    async update(changes) { updates.push({ id: this.id, changes }); }
  };
  const unknown = {
    id: "unknown", type: "armour", folder: { name: "Other Gear" }, system: {},
    async update(changes) { updates.push({ id: this.id, changes }); }
  };
  const weapon = {
    id: "weapon", type: "weapon", folder: { name: "B-Rank Metal Armor" }, system: {},
    async update(changes) { updates.push({ id: this.id, changes }); }
  };
  const embedded = {
    id: "embedded", type: "armour", folder: { name: "A-Rank Metal Armor" }, system: {},
    async update(changes) { updates.push({ id: this.id, changes }); }
  };
  const worldItems = new Map([...items, shield, unknown, weapon].map(item => [item.id, item]));
  const result = await SW25Importer.updateExistingArmourMetallic(worldItems);
  assert.equal(result.updated, 8);
  assert.deepEqual(updates.map(entry => entry.changes), folderNames.map(([, metallic]) => ({ "system.metallic": metallic })),
    "existing world items receive only the single metallic property");
  assert.equal(updates.some(entry => [shield.id, unknown.id, weapon.id, embedded.id].includes(entry.id)), false,
    "shields, unknown folders, non-armour Items, and unlisted embedded Items stay untouched");
  for (const [index, item] of items.entries()) {
    assert.equal(item.system.defence, index + 2);
    assert.equal(item.system.sourceUrl, `source-${index}`);
    assert.equal(item.system.equipped, index % 2 === 0);
  }
}

{
  const template = JSON.parse(await readFile(new URL("../template.json", import.meta.url), "utf8"));
  assert.equal(template.Item.types.includes("armour"), true);
  assert.equal(Object.hasOwn(template.Item.armour, "metallic"), false,
    "legacy armour remains valid with the optional field absent; runtime treats absent as nonmetallic");
  const sheet = await readFile(new URL("../templates/item/item-sheet.hbs", import.meta.url), "utf8");
  assert.match(sheet, /name="system\.metallic"[^>]*> Metallic/,
    "the armor sheet exposes the Metallic boolean checkbox");
}

assert.equal(created.length, 10);
console.log("armour-import.test.mjs: category mapping, fallback tables, existing-item update, and UI passed.");
