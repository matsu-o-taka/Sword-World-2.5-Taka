import assert from "node:assert/strict";
import { sw25EffectiveDisplay, sw25BaseAbilityScores, sw25AbilityBonuses } from "../module/actor/effective-display.mjs";

const up = sw25EffectiveDisplay(16, 18);
assert.equal(up.value, 18);
assert.equal(up.base, 16);
assert.equal(up.modifier, 2);
assert.equal(up.changed, true);
assert.equal(up.cls, "sw25-effective sw25-effective--up");
assert.equal(up.title, "Base 16 (+2)");

const down = sw25EffectiveDisplay(16, 14);
assert.equal(down.cls, "sw25-effective sw25-effective--down");
assert.equal(down.title, "Base 16 (-2)");

const same = sw25EffectiveDisplay(16, 16);
assert.equal(same.changed, false);
assert.equal(same.cls, "");
assert.equal(same.title, "");

const broken = sw25EffectiveDisplay(undefined, Number.NaN);
assert.equal(broken.value, 0);
assert.equal(broken.changed, false);

assert.deepEqual(
  sw25BaseAbilityScores({ dexterity: 18 }, { dexterity: 2 }),
  { dexterity: 16, agility: 0, strength: 0, vitality: 0, intelligence: 0, spirit: 0 }
);
assert.equal(sw25AbilityBonuses({ dexterity: 18 }).dexterity, 3);
assert.equal(sw25AbilityBonuses({ dexterity: 17 }).dexterity, 2);
console.log("effective-display.test.mjs: OK");
