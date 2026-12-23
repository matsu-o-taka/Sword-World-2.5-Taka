// Phase 9 Task 2 — concealment vocabulary, canonical states catalog and
// describe/inspection integration.
//
// The closed blocked-perception vocabulary is EXACTLY fiveSenses | magical |
// mechanical ("sight" is part of the five senses, never a fourth type — user
// ruling 2026-12-22). The canonical states are the rules-defined states
// derived from the Task 1 review (M16 rule-validated bindings); every surface
// (quick-assign, configurator) reads this single catalog.

import assert from "node:assert/strict";
import fs from "node:fs";
import {
  SW25_CONCEALMENT_TYPES,
  SW25_CONCEALMENT_TYPE_LABELS,
  SW25_CONCEALMENT_STATES,
  normalizeSw25ConcealmentValue,
  describeSw25Concealment
} from "../module/effects/concealment.mjs";
import { describeSw25Mechanics, buildSw25EffectInspection } from "../module/effects/effects-tab.mjs";

// ── 1. Closed vocabulary ─────────────────────────────────────────────────────
assert.deepEqual([...SW25_CONCEALMENT_TYPES], ["fiveSenses", "magical", "mechanical"]);
assert.equal(Object.isFrozen(SW25_CONCEALMENT_TYPES), true, "the vocabulary is frozen");
assert.equal(SW25_CONCEALMENT_TYPES.includes("sight"), false, "sight is never a fourth type");
assert.deepEqual({ ...SW25_CONCEALMENT_TYPE_LABELS }, {
  fiveSenses: "Five Senses",
  magical: "Magical",
  mechanical: "Mechanical"
});
assert.equal(Object.isFrozen(SW25_CONCEALMENT_TYPE_LABELS), true, "the label map is frozen");

// ── 2. Canonical states catalog mirrors the Task 1 reviewed M16 bindings ────
{
  const bindingsData = JSON.parse(fs.readFileSync(new URL("../module/data/spell-mechanics-bindings.json", import.meta.url), "utf8"));
  const reviewedStates = new Map();
  for (const spell of bindingsData.spells ?? []) {
    for (const binding of spell.mechanics ?? []) {
      if (binding.id !== "M16" || binding.reviewState !== "rule-validated") continue;
      const concealment = binding.params?.concealment;
      if (!concealment?.stateId) continue;
      assert.equal(reviewedStates.has(concealment.stateId), false, `${spell.key}: stateId "${concealment.stateId}" is unique in the review`);
      reviewedStates.set(concealment.stateId, { blocks: concealment.blocks, sourceUrl: spell.sourceUrl });
    }
  }
  assert.deepEqual([...reviewedStates.keys()].sort(), ["conceal-self", "invisibility", "masking", "prism-effect", "sneak"],
    "the Task 1 review yields exactly the 5 rules-defined concealment states");
  assert.equal(SW25_CONCEALMENT_STATES.length, reviewedStates.size, "catalog mirrors every reviewed state");
  assert.equal(Object.isFrozen(SW25_CONCEALMENT_STATES), true, "the states catalog is frozen");
  const seen = new Set();
  for (const state of SW25_CONCEALMENT_STATES) {
    assert.equal(Object.isFrozen(state), true, `${state.id}: catalog entry is frozen`);
    assert.equal(seen.has(state.id), false, `${state.id}: catalog ids are unique`);
    seen.add(state.id);
    assert.ok(typeof state.label === "string" && state.label.trim() !== "", `${state.id}: carries a game label`);
    assert.ok(Array.isArray(state.blocks) && state.blocks.length > 0, `${state.id}: carries blocked perception types`);
    assert.ok(state.blocks.every(type => SW25_CONCEALMENT_TYPES.includes(type)), `${state.id}: blocks stay in the closed vocabulary`);
    assert.equal(new Set(state.blocks).size, state.blocks.length, `${state.id}: no duplicate blocked types`);
    const review = reviewedStates.get(state.id);
    assert.ok(review, `${state.id}: exists in the Task 1 review`);
    assert.deepEqual(state.blocks, review.blocks, `${state.id}: blocks equal the reviewed binding params`);
    assert.equal(state.sourceUrl, review.sourceUrl, `${state.id}: sourceUrl equals the reviewed spell's sourceUrl`);
    assert.ok(typeof state.sourceUrl === "string" && state.sourceUrl.length > 0, `${state.id}: sourceUrl present`);
  }
  assert.deepEqual([...seen].sort(), [...reviewedStates.keys()].sort(), "catalog ids equal the reviewed stateIds");
  const labels = Object.fromEntries(SW25_CONCEALMENT_STATES.map(state => [state.id, state.label]));
  assert.deepEqual(labels, {
    "conceal-self": "Conceal Self",
    "prism-effect": "Prism Effect",
    "sneak": "Sneak",
    "invisibility": "Invisibility",
    "masking": "Masking"
  });
}

// ── 3. Normalizer: closed vocabulary, order-stable, deduped ──────────────────
assert.equal(normalizeSw25ConcealmentValue(null), null);
assert.equal(normalizeSw25ConcealmentValue(undefined), null);
assert.equal(normalizeSw25ConcealmentValue({}), null);
assert.equal(normalizeSw25ConcealmentValue({ blocks: [] }), null, "empty blocks normalize to null (absent)");
assert.deepEqual(normalizeSw25ConcealmentValue({ blocks: ["mechanical", "fiveSenses", "mechanical"] }), {
  blocks: ["fiveSenses", "mechanical"]
}, "deduped and order-stable in the closed vocabulary order");
assert.deepEqual(normalizeSw25ConcealmentValue({ blocks: ["mechanical", "magical", "fiveSenses"] }), {
  blocks: ["fiveSenses", "magical", "mechanical"]
});
assert.deepEqual(normalizeSw25ConcealmentValue({ blocks: ["x-ray", "magical"] }), {
  blocks: ["magical"],
  unknown: ["x-ray"]
}, "unknown entries are flagged (never silently accepted) while known entries stay normalized");

// Unknown entry → flagged shape for repair (never null = absent, never valid).
const sightOnly = normalizeSw25ConcealmentValue({ blocks: ["sight"] });
assert.ok(sightOnly && typeof sightOnly === "object", "'sight' is not accepted as a type");
assert.deepEqual(sightOnly.blocks, [], "no known blocked type survives");
assert.deepEqual(sightOnly.unknown, ["sight"], "the offending raw entry is reported for repair");
assert.deepEqual(normalizeSw25ConcealmentValue({ blocks: ["magical", "Sight", 42] }), {
  blocks: ["magical"],
  unknown: ["Sight", 42]
}, "non-canonical spellings and non-strings are flagged verbatim");

// Malformed shapes → flagged for repair.
for (const raw of [{ blocks: "magical" }, { blocks: 7 }, ["magical"], "magical"]) {
  const flagged = normalizeSw25ConcealmentValue(raw);
  assert.ok(flagged && flagged.invalid === true, `malformed value ${JSON.stringify(raw)} is flagged`);
  assert.deepEqual(flagged.blocks, [], "malformed values never produce normalized blocks");
}

// ── 4. Game-language phrases ─────────────────────────────────────────────────
assert.equal(describeSw25Concealment(["mechanical"]), "blocks mechanical perception");
assert.equal(describeSw25Concealment(["magical"]), "blocks magical perception");
assert.equal(describeSw25Concealment(["fiveSenses"]), "blocks five senses perception");
assert.equal(describeSw25Concealment(["magical", "mechanical"]), "blocks magical and mechanical perception");
assert.equal(describeSw25Concealment(["fiveSenses", "mechanical"]), "blocks five senses and mechanical perception");
assert.equal(describeSw25Concealment(["fiveSenses", "magical", "mechanical"]),
  "blocks five senses, magical and mechanical perception");
assert.equal(describeSw25Concealment(["mechanical", "fiveSenses"]), "blocks five senses and mechanical perception",
  "phrase is order-stable");
assert.equal(describeSw25Concealment([]), null);
assert.equal(describeSw25Concealment(null), null);
assert.equal(describeSw25Concealment(["sight"]), null, "unknown types never reach a game phrase");

// ── 5. Mechanics summary + inspection integration ────────────────────────────
const mech = describeSw25Mechanics({
  changes: [{ key: "combat.defense", type: "add", value: 2 }],
  concealment: { blocks: ["magical"] }
});
assert.equal(mech.summary, "Defense +2 · Concealment: blocks magical perception");

const plainMech = describeSw25Mechanics({ changes: [], concealment: null });
assert.equal(plainMech.summary, "No mechanical changes");

const concealStub = {
  id: "e-c",
  name: "Prism Effect",
  system: {
    family: "Prism Effect", rank: 0, successValue: 0, schemaVersion: 1,
    changes: [], rules: [], condition: null,
    concealment: { blocks: ["mechanical", "fiveSenses"] }
  }
};
const inspected = buildSw25EffectInspection(concealStub);
assert.equal(inspected.concealmentLabel, "blocks five senses and mechanical perception",
  "inspection exposes the game phrase");
assert.equal(inspected.changesSummary, "Concealment: blocks five senses and mechanical perception",
  "the mechanics summary shows the same phrase (zero template changes)");

const plainStub = {
  id: "e-p",
  name: "Plain",
  system: { family: "Plain", rank: 0, successValue: 0, schemaVersion: 1, changes: [], rules: [], condition: null }
};
const plainInspected = buildSw25EffectInspection(plainStub);
assert.equal(plainInspected.concealmentLabel, null);
assert.equal(plainInspected.changesSummary, "No mechanical changes");

const forgedStub = {
  id: "e-f",
  name: "Forged",
  system: {
    family: "Forged", rank: 0, successValue: 0, schemaVersion: 1,
    changes: [], rules: [], condition: null, concealment: { blocks: ["sight"] }
  }
};
const forgedInspected = buildSw25EffectInspection(forgedStub);
assert.equal(forgedInspected.concealmentLabel, null, "forged types never produce a game phrase");
assert.equal(forgedInspected.changesSummary, "No mechanical changes");

console.log("effects-concealment.test.mjs: OK (closed vocabulary, 5-state catalog, normalizer, describe)");
