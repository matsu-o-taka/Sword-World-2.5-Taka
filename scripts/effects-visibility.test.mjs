import assert from "node:assert/strict";
import { describeSw25Mechanics, describeSw25Effect } from "../module/effects/effects-tab.mjs";

const mech = describeSw25Mechanics({
  changes: [
    { key: "combat.defense", type: "add", value: 2 },
    { key: "combat.accuracy", type: "subtract", value: 1 },
    { key: "special.damageMatrix", type: "add", value: 3 },
    { key: "not.a.target", type: "add", value: 1 }
  ],
  condition: "asleep",
  rules: [{ key: "damageVulnerability" }]
});
assert.equal(
  mech.summary,
  "Defense +2 · Accuracy -1 · Damage Matrix (special) · not.a.target +1 · Condition: Asleep · Damage Vulnerability"
);
assert.deepEqual(mech.consequence, "Cannot act and move");
assert.equal(mech.parts.find(p => p.key === "special.damageMatrix").reserved, true);

const empty = describeSw25Mechanics({});
assert.equal(empty.summary, "No mechanical changes");
assert.equal(empty.consequence, null);

const zero = describeSw25Mechanics({ changes: [{ key: "combat.defense", type: "add", value: 0 }] });
assert.equal(zero.summary, "Defense 0");

const malformed = describeSw25Mechanics({ changes: [{ key: "combat.defense", type: "add", value: "abc" }] });
assert.equal(malformed.summary, "Defense");

const prone = describeSw25Mechanics({ condition: "prone" });
assert.equal(prone.summary, "Condition: Prone");
assert.equal(prone.consequence, null);

const stub = {
  id: "e1",
  name: "Protection II",
  system: {
    family: "Protection", rank: 2, successValue: 0, schemaVersion: 1,
    changes: [{ key: "combat.defense", type: "add", value: 2 }],
    condition: "asleep", rules: [], durationAnchor: null
  }
};
const described = describeSw25Effect(stub);
assert.equal(described.changesSummary, "Defense +2 · Condition: Asleep");
assert.equal(described.consequence, "Cannot act and move");
assert.equal(described.changes[0].label, "Defense");
assert.equal(described.changes[0].signedValue, "+2");
assert.equal(described.changes[0].reserved, false);

// Anchor expiry in GAME language (2026-12-21 inspector redesign): the phrase
// never leaks raw regime/edge/state vocabulary or combatant/token IDs — the
// GM is not a Foundry technician, and the same label feeds the Effects tab.
const anchored = (durationAnchor) => describeSw25Effect({
  id: "e2", name: "Anchored", system: {
    family: "A", rank: 0, schemaVersion: 1, changes: [], rules: [], durationAnchor
  }
}).anchorLabel;
assert.equal(anchored({ regime: "roundEnd", state: "resolved" }), "end of round");
assert.equal(anchored({ regime: "roundEnd", state: "deferred" }), "end of round (awaits combat)");
assert.equal(
  anchored({ regime: "targetTurn", edge: "begin", combatantId: "cmbt-1", tokenId: "tkn-9", state: "resolved" }),
  "start of the target's turn",
  "combatant/token IDs never leak into the game phrase"
);
assert.equal(anchored({ regime: "casterTurn" }), "start of the caster's turn", "missing edge normalizes to begin");
assert.equal(anchored({ regime: "casterTurn", edge: "end" }), "end of the caster's turn");
assert.equal(anchored({ regime: "mystery" }), "mystery", "unknown regimes stay verbatim, never invented");
assert.equal(anchored({ regime: "toString" }), "toString", "prototype keys of the phrase map are NOT turn regimes");
assert.equal(anchored({ regime: "constructor" }), "constructor", "prototype keys of the phrase map are NOT turn regimes");
assert.equal(anchored(null), null);
console.log("effects-visibility.test.mjs: OK");
