// Sword World 2.5 - Double Stomp damage-roll target resolution tests
//
// The cast flow (rules/spell-cast.mjs dispatchSpellConsequences) hands
// rollDoubleStompDamage the RESOLVED TARGET ACTORS of targetResults
// (canonicalized through sw25ActorFromToken in castTargetsFromTokens).
// The per-target 2d damage roll must therefore accept Actor-shaped inputs
// and still resolve the base actor for its card heading - a target that
// resolves to null silently drops the damage card (heading degenerated to
// "Double Stomp — Target" on critical failures), found in the Phase 10
// live validation. Token-shaped inputs keep working through the same
// canonicalization path.

import assert from "node:assert/strict";
import { rollDoubleStompDamage } from "../module/rules/spell-damage.mjs";

// ---------------------------------------------------------------------------
// Foundry mocks (same harness shape as natural-results.test.mjs)
// ---------------------------------------------------------------------------

let rollQueue = [];
const chatCreations = [];

class MockRoll {
  constructor(formula) {
    this.formula = formula;
    this.dice = [];
  }

  async evaluate() {
    const script = rollQueue.shift();
    assert.ok(script, `No scripted roll for "${this.formula}"`);
    this.dice = [{ results: script.map(value => ({ result: value, active: true })) }];
    this._total = script.reduce((sum, value) => sum + value, 0);
    return this;
  }

  get total() { return this._total; }

  async toMessage(message) { MockRoll.messages.push(message); }
}
MockRoll.messages = [];

globalThis.Roll = MockRoll;
globalThis.ChatMessage = {
  getSpeaker({ actor } = {}) { return { actor }; },
  async create(data) {
    chatCreations.push(data);
    return { id: `create-${chatCreations.length}` };
  }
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
globalThis.game = { combat: null, actors: { get: () => null } };
globalThis.ui = { notifications: { warn() {} } };

const spell = {
  id: "spl-ds",
  name: "Double Stomp",
  type: "spell",
  uuid: "Item.spl-ds",
  system: {
    specialDamageBands: [
      { min: 2, max: 6, bonus: 24, damageType: "physical", text: "24 + Magic Power points of physical damage." },
      { min: 7, max: 9, bonus: 27, damageType: "physical", text: "27 + Magic Power points of physical damage." },
      { min: 10, max: 12, bonus: 30, damageType: "physical", text: "30 + Magic Power points of physical damage." }
    ]
  }
};
const actor = {
  name: "Nion",
  getFlag(namespace, key) {
    return key === "lastMagicPowerRoll" ? { total: 13, classId: "sage-1", criticalFailure: false } : undefined;
  }
};
const castingClass = { id: "sage-1", name: "Sage" };

const headingsOf = () => MockRoll.messages.map(message => {
  const match = /<h3>([^<]+)<\/h3>/.exec(message.flavor ?? "");
  return match ? match[1] : null;
});

// ---------------------------------------------------------------------------
// 1. Cast flow targets (Actors): damage cards name the target
// ---------------------------------------------------------------------------

console.log("=== Damage cards name Actor-shaped targets ===");
rollQueue = [[2, 3], [6, 1]];
MockRoll.messages.length = 0;
const ok = await rollDoubleStompDamage({ actor, spell, castingClass, targets: [{ name: "Goblin" }, { name: "Lola" }] });
assert.equal(ok, true, "the damage roll reports success");
assert.equal(MockRoll.messages.length, 2, "one damage card per target");
assert.deepEqual(headingsOf(), ["Double Stomp — Goblin", "Double Stomp — Lola"]);
assert.match(MockRoll.messages[0].flavor, /Damage-table roll:<\/strong> 5 \(2–6\)/, "band bounds are inclusive");
assert.match(MockRoll.messages[0].flavor, /Previous Magic Power roll:<\/strong> 13/);
assert.match(MockRoll.messages[0].flavor, /Table bonus:<\/strong> \+24/);
assert.match(MockRoll.messages[0].flavor, /Total: 37 physical damage/, "previous roll + table bonus");
assert.match(MockRoll.messages[0].flavor, /Select Goblin before applying this result\./);
assert.match(MockRoll.messages[1].flavor, /Damage-table roll:<\/strong> 7 \(7–9\)/);
assert.match(MockRoll.messages[1].flavor, /Total: 40 physical damage/);

// ---------------------------------------------------------------------------
// 2. Critical failure (double 1): the card still names the target
// ---------------------------------------------------------------------------

console.log("=== Critical-failure card names Actor-shaped targets ===");
rollQueue = [[1, 1], [4, 5]];
MockRoll.messages.length = 0;
await rollDoubleStompDamage({ actor, spell, castingClass, targets: [{ name: "Goblin" }, { name: "Lola" }] });
assert.equal(MockRoll.messages.length, 2, "critical-failure card plus the other target's damage card");
assert.equal(headingsOf()[0], "Double Stomp — Goblin", "the fumble card keeps the target's name");
assert.match(MockRoll.messages[0].flavor, /No damage is dealt to this target\./);
assert.equal(headingsOf()[1], "Double Stomp — Lola");

// ---------------------------------------------------------------------------
// 3. Token-shaped inputs keep resolving through the token path
// ---------------------------------------------------------------------------

console.log("=== Token-shaped targets still resolve ===");
rollQueue = [[3, 4]];
MockRoll.messages.length = 0;
await rollDoubleStompDamage({ actor, spell, castingClass, targets: [{ actor: { name: "Curry" } }] });
assert.equal(MockRoll.messages.length, 1, "one damage card for the token's actor");
assert.equal(headingsOf()[0], "Double Stomp — Curry");

console.log("double-stomp-damage: all assertions passed");
