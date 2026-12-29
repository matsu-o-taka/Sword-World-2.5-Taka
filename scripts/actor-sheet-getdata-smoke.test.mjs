// getData smoke: execute the REAL SW25ActorSheet.getData() in Node against a
// minimal fake actor. Regression from 0.23.2: getData referenced
// characterResourceMaximum without importing it, so every character sheet
// render threw "characterResourceMaximum is not defined" and no sheet opened.
// Text-based suites (ui-integration) never execute this path; this one does.

import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const makeAbsorb = () => {
  const store = new Map();
  const fn = function () {};
  const proxy = new Proxy(fn, {
    get(t, k) {
      if (k === "then") return undefined;
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === Symbol.iterator) return undefined;
      if (store.has(k)) return store.get(k);
      return proxy;
    },
    set(t, k, v) { store.set(k, v); return true; },
    construct() { return makeAbsorb(); },
    apply() { return makeAbsorb(); },
    has() { return true; },
  });
  return proxy;
};
for (const g of ["foundry", "Hooks", "CONFIG", "game", "ui", "canvas", "document", "window", "location", "localStorage", "sessionStorage"]) {
  if (!(g in globalThis)) globalThis[g] = makeAbsorb();
}

const { SW25ActorSheet } = await import(
  pathToFileURL(path.join(root, "module", "actor", "actor-sheet.mjs")).href
);
assert.equal(typeof SW25ActorSheet, "function", "SW25ActorSheet exported");

const collection = () => {
  const arr = [];
  arr.get = () => undefined; // Foundry Collection-like lookup
  return arr;
};

const fakeActor = {
  id: "smokeActor01",
  name: "Smoke Test",
  type: "character",
  isOwner: false,
  system: {
    hp: { value: 22, max: 22 },
    mp: { value: 30, max: 30 },
    soulscars: 0,
    abilityBases: { skill: 12, body: 5, mind: 9 },
    abilityAdjustments: {},
    combat: {},
    classResources: {},
  },
  items: collection(),
  effects: collection(),
  getFlag: () => undefined,
  setFlag: async () => undefined,
  update: async () => undefined,
  updateEmbeddedDocuments: async () => undefined,
  createEmbeddedDocuments: async () => undefined,
};

const sheet = Object.create(SW25ActorSheet.prototype);
sheet.actor = fakeActor;
sheet.object = fakeActor;
sheet.options = {};

const context = await sheet.getData({});

// The exact fields whose computation crashed in 0.23.2 (actor-sheet.mjs
// lines 516-517: characterResourceMaximum without import):
assert.equal(context.calculated.hpMaxBase, 22, "hpMaxBase comes from characterResourceMaximum(baseActor, 'hp')");
assert.equal(context.calculated.mpMaxBase, 30, "mpMaxBase comes from characterResourceMaximum(baseActor, 'mp')");
assert.ok(context.effectDisplay, "effectDisplay map present");
assert.equal(context.effectDisplay.hpMax.value, 22, "no effects -> effective HP max == base");
assert.equal(context.effectDisplay.hpMax.changed, false, "no effects -> HP max not flagged as changed");
assert.equal(context.effectDisplay.mpMax.value, 30, "no effects -> effective MP max == base");
assert.ok(context.effectDisplay.abilityDexterity, "ability displays present");

fakeActor.effects.push({
  type: "sw25Effect",
  name: "Daemon's Arm",
  system: {
    equipmentEnchantment: {
      scope: "weapon", magicalWeapon: true, element: "energy",
      physicalDamageBonus: 2, defenseBonus: 2
    }
  }
});
const enchantedContext = await sheet.getData({});
assert.equal(enchantedContext.calculated.equipmentDefenseBonus, 2, "Daemon's Arm Defense rider is included once");
assert.equal(enchantedContext.calculated.defense, 2, "the displayed character Defense includes the active rider");

console.log("actor-sheet-getdata-smoke.test.mjs: OK (real getData executed; hpMaxBase=22, mpMaxBase=30)");
