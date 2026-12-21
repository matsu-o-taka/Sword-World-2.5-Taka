// Sword World 2.5 - cancellation service tests (E5-1).
//
// Exercises module/effects/effect-cancellation-service.mjs headlessly. The
// service is the GM-authoritative orchestration used by the relay's `cancel`
// operation: it revalidates eligibility, repeats the strict Success Value
// comparison and only then removes through EffectService.
//
// Scope:
//   - Eligibility is recalculated from the persisted effect (never trusted).
//   - Strict comparison, ties, automatic success and unrecorded SV.
//   - Precedence: a recorded SV always wins over a recovered value.
//   - `automaticSuccess` is mandatory and boolean at the service boundary.
//   - /Space groups by castId; /All and /Z stay individual.
//   - A failed removal propagates the real code and counts; a partial /Space
//     removal reports both removed and failed representations.

import assert from "node:assert/strict";

const { SW25_EFFECT_SUBTYPE } = await import("../module/effects/effect-model.mjs");

const uuidDocuments = new Map();
const items = new Map([
  ["Item.instant", { name: "Instant Ward", system: { duration: "Instant/1 round" } }]
]);

globalThis.foundry = {
  data: { ActiveEffectTypeDataModel: class {} },
  utils: {
    escapeHTML: value => String(value ?? ""),
    fromUuidSync: uuid => uuidDocuments.get(uuid) ?? null
  }
};
globalThis.game = {
  user: { isGM: true },
  actors: [],
  items
};
globalThis.canvas = { tokens: { placeables: [] } };

// Imported after the globals exist: the service reads `game` at call time and
// its transitive imports must see the same minimal Foundry environment.
const { cancelSw25Effect } = await import("../module/effects/effect-cancellation-service.mjs");

let sequence = 0;

function actorWith(effects, id = `actor-${++sequence}`) {
  return {
    id,
    uuid: `Actor.${id}`,
    name: id,
    effects: [...effects]
  };
}

function effect(id, system = {}, extra = {}) {
  return {
    type: SW25_EFFECT_SUBTYPE,
    id,
    name: system.family ?? id,
    origin: extra.origin ?? null,
    system: {
      family: id,
      durationScale: "minutes",
      successValue: 10,
      successValueSource: "check",
      isMagical: false,
      initialDuration: null,
      remainingDuration: null,
      effectType: null,
      castId: null,
      effectScope: null,
      gmOnly: false,
      ...system
    }
  };
}

const okRemove = async (_owner, effectId) => ({ ok: true, code: "removed", effectId });

function cancel(actor, effectId, attempt, extra = {}) {
  const { remove = okRemove, includeGmOnly = false, recoverSuccessValue, ...payload } = extra;
  return cancelSw25Effect(actor, {
    effectId,
    mechanism: "wordbreak",
    attemptSuccessValue: attempt,
    automaticSuccess: false,
    ...payload
  }, { remove, includeGmOnly, ...(recoverSuccessValue ? { recoverSuccessValue } : {}) });
}

// ── Eligibility is recalculated ────────────────────────────────────────────
{
  const permanent = actorWith([effect("perm", { durationScale: "permanent", successValue: 1 })]);
  assert.equal((await cancel(permanent, "perm", 99)).code, "not-eligible");
}

// ── Strict comparison and ties ─────────────────────────────────────────────
const minutes = actorWith([effect("m")]);
assert.equal((await cancel(minutes, "m", 10)).code, "resisted");   // SV 10 vs 10
assert.equal((await cancel(minutes, "m", 11)).code, "cancelled");

// ── Precedence: the recorded SV wins and the recovered one is ignored ──────
const persisted10 = actorWith([effect("p10", { successValue: 10, successValueSource: "check" })]);
assert.equal((await cancel(persisted10, "p10", 5, { recoveredSuccessValue: 1 })).code, "resisted");
assert.equal((await cancel(persisted10, "p10", 5, { recoveredSuccessValue: 1 })).effectSuccessValue, 10);

// ── Automatic success cancels without a recorded SV ────────────────────────
const unrecorded = actorWith([effect("u", { successValueSource: null })]);
assert.equal((await cancel(unrecorded, "u", 0, { automaticSuccess: true })).code, "cancelled");

// ── Unrecorded SV without GM recovery is a hard error (headless default) ───
assert.equal((await cancel(unrecorded, "u", 12)).code, "missing-success-value");

// ── A transported recoveredSuccessValue no longer exists: it is ignored ────
assert.equal((await cancel(unrecorded, "u", 12, { recoveredSuccessValue: 13 })).code, "missing-success-value");

// ── GM-side recovery: the injected dialog determines the passive SV ────────
{
  const recoveryCalls = [];
  const recover = async ({ actor: owner, effect: targetEffect, mechanism }) => {
    recoveryCalls.push({ actorUuid: owner?.uuid ?? null, effectId: targetEffect?.id ?? null, mechanism });
    return 12;
  };
  const recovered = await cancel(unrecorded, "u", 13, { recoverSuccessValue: recover });
  assert.equal(recovered.code, "cancelled");
  assert.equal(recovered.effectSuccessValue, 12);
  assert.deepEqual(recoveryCalls, [{ actorUuid: unrecorded.uuid, effectId: "u", mechanism: "wordbreak" }]);
}
assert.equal((await cancel(unrecorded, "u", 11, { recoverSuccessValue: async () => 12 })).code, "resisted");
assert.equal((await cancel(unrecorded, "u", 12, { recoverSuccessValue: async () => null })).code, "missing-success-value");
assert.equal((await cancel(unrecorded, "u", 12, { recoverSuccessValue: async () => -1 })).code, "missing-success-value");

// ── A recorded SV wins: the recovery dialog is never consulted ─────────────
{
  let called = false;
  const recorded = await cancel(minutes, "m", 11, { recoverSuccessValue: async () => { called = true; return 0; } });
  assert.equal(recorded.code, "cancelled");
  assert.equal(recorded.effectSuccessValue, 10);
  assert.equal(called, false);
}

// ── Automatic success cancels without consulting recovery ──────────────────
{
  let called = false;
  const auto = await cancel(unrecorded, "u", 0, { automaticSuccess: true, recoverSuccessValue: async () => { called = true; return 0; } });
  assert.equal(auto.code, "cancelled");
  assert.equal(called, false);
}

// ── The production GM recovery dialog: a blank input is not SV 0 ───────────
{
  const previousApplications = foundry.applications;
  foundry.applications = { api: { DialogV2: { wait: async ({ buttons }) => {
    const submit = buttons.find(button => button.action === "submit");
    return submit.callback(null, { form: { elements: { successValue: { value: "" } } } });
  } } } };
  try {
    const blank = await cancel(unrecorded, "u", 12);
    assert.equal(blank.code, "missing-success-value", "blank recovery input is not coerced to SV 0");
  } finally {
    if (previousApplications === undefined) delete foundry.applications;
    else foundry.applications = previousApplications;
  }
}

// ── automaticSuccess is mandatory and boolean ──────────────────────────────
assert.equal((await cancel(minutes, "m", 11, { automaticSuccess: undefined })).code, "invalid-request");
assert.equal((await cancel(minutes, "m", 11, { automaticSuccess: "true" })).code, "invalid-request");

// ── gmOnly excluded by default, included with includeGmOnly ────────────────
const gmOnly = actorWith([effect("secret", { gmOnly: true })]);
assert.equal((await cancel(gmOnly, "secret", 99)).code, "not-eligible");
assert.equal((await cancel(gmOnly, "secret", 99, { includeGmOnly: true })).code, "cancelled");

// ── Instant/X is eligible through its origin ───────────────────────────────
const instantX = actorWith([
  effect("instant", { durationScale: "rounds", initialDuration: 1 }, { origin: "Item.instant" })
]);
assert.equal((await cancel(instantX, "instant", 11)).code, "cancelled");

// ── /Space groups by castId; /All and /Z stay individual ──────────────────
const spaceDeclared = actorWith([
  effect("space-a", { castId: "cast-x", effectScope: "space", successValue: 1 })
]);
const spaceOther = actorWith([
  effect("space-b", { castId: "cast-x", effectScope: "space", successValue: 1 })
]);
game.actors = [spaceDeclared, spaceOther];
const spaceCalls = [];
const spaceResult = await cancel(spaceDeclared, "space-a", 11, {
  remove: async (_owner, effectId) => { spaceCalls.push(effectId); return { ok: true, code: "removed", effectId }; }
});
assert.deepEqual(spaceCalls.sort(), ["space-a", "space-b"]);
assert.equal(spaceResult.removedCount, 2);

// ── A failed removal propagates the real code and counts ───────────────────
assert.deepEqual(await cancel(minutes, "m", 11, { remove: async () => ({ ok: false, code: "write-failed", error: "x" }) }),
  { ok: false, code: "write-failed", error: "x", removedCount: 0, failedCount: 1 });

// ── Partial /Space removal: one representation removed, one fails ─────────
const calls = [];
const partial = await cancel(spaceDeclared, "space-a", 11, {
  remove: async (_owner, effectId) => {
    calls.push(effectId);
    return effectId === "space-a"
      ? { ok: true, code: "removed", effectId }
      : { ok: false, code: "write-failed", error: "second representation blocked" };
  }
});
assert.deepEqual(calls.sort(), ["space-a", "space-b"], "every representation is attempted");
assert.deepEqual(partial, { ok: false, code: "write-failed", error: "second representation blocked", removedCount: 1, failedCount: 1 });

// ── Invalid requests are rejected without writing ─────────────────────────
for (const attempt of [-1, 1.5, "12"]) {
  const invalid = await cancel(minutes, "m", attempt);
  assert.equal(invalid.code, "invalid-request", `attemptSuccessValue ${JSON.stringify(attempt)} is rejected`);
}
assert.equal((await cancel(minutes, "m", 11, { mechanism: "hex" })).code, "invalid-mechanism");
assert.equal((await cancel(minutes, "does-not-exist", 11)).code, "no-effect");

// ── No GM authority ────────────────────────────────────────────────────────
game.user.isGM = false;
assert.equal((await cancel(minutes, "m", 11)).code, "not-gm");
game.user.isGM = true;

// ── Phase 8: the removal mechanism (M13) through the GM service ────────────
//
// The service revalidates removal eligibility from the persisted effect and
// only then compares/removes (same orchestration as dispel/wordbreak). A
// threshold removal (CR I p. 294 precedent) cancels without depending on the
// attempt SV: the printed rule removes effects "with a success value of 15 or
// less" — no check is made.

{
  const removed = [];
  const poison = actorWith([effect("p", { effectType: "poison" })]);
  const result = await cancelSw25Effect(poison, {
    effectId: "p", mechanism: "removal", removalTypes: ["poison"],
    attemptSuccessValue: 11, automaticSuccess: false
  }, { remove: async (_owner, effectId) => { removed.push(effectId); return { ok: true, code: "removed", effectId }; } });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.code, "cancelled");
  assert.equal(result.effectSuccessValue, 10);
  assert.deepEqual(removed, ["p"], "the eligible, beaten poison effect is removed");
}
{
  const tie = actorWith([effect("p", { effectType: "poison" })]);
  const result = await cancelSw25Effect(tie, {
    effectId: "p", mechanism: "removal", removalTypes: ["poison"],
    attemptSuccessValue: 10, automaticSuccess: false
  }, { remove: okRemove });
  assert.equal(result.code, "resisted", "a tie never cancels (CR I p. 99)");
}
{
  const auto = actorWith([effect("p", { effectType: "poison" })]);
  const result = await cancelSw25Effect(auto, {
    effectId: "p", mechanism: "removal", removalTypes: ["poison"],
    attemptSuccessValue: 0, automaticSuccess: true
  }, { remove: okRemove });
  assert.equal(result.code, "cancelled", "an automatic success cancels regardless of SV (CR I p. 166)");
}
for (const removalTypes of [undefined, [], "poison", ["acid"]]) {
  const actor = actorWith([effect("p", { effectType: "poison" })]);
  const result = await cancelSw25Effect(actor, {
    effectId: "p", mechanism: "removal", removalTypes,
    attemptSuccessValue: 11, automaticSuccess: false
  }, { remove: okRemove });
  assert.equal(result.code, "invalid-request", `removalTypes ${JSON.stringify(removalTypes) ?? "undefined"} is rejected`);
}
{
  const wrongType = actorWith([effect("p", { effectType: "psychic" })]);
  const result = await cancelSw25Effect(wrongType, {
    effectId: "p", mechanism: "removal", removalTypes: ["poison"],
    attemptSuccessValue: 11, automaticSuccess: false
  }, { remove: okRemove });
  assert.equal(result.code, "not-eligible");
}
{
  const threshold = actorWith([effect("p", { effectType: "poison", successValue: 15 })]);
  const result = await cancelSw25Effect(threshold, {
    effectId: "p", mechanism: "removal", removalTypes: ["poison"], maxSuccessValue: 15,
    attemptSuccessValue: 0, automaticSuccess: false
  }, { remove: okRemove });
  assert.equal(result.code, "cancelled", "a threshold removal cancels without depending on the attempt SV");
}
{
  const above = actorWith([effect("p", { effectType: "poison", successValue: 16 })]);
  const result = await cancelSw25Effect(above, {
    effectId: "p", mechanism: "removal", removalTypes: ["poison"], maxSuccessValue: 15,
    attemptSuccessValue: 11, automaticSuccess: false
  }, { remove: okRemove });
  assert.equal(result.code, "not-eligible", "an SV above the threshold is not threshold-removable");
}
{
  const badThreshold = actorWith([effect("p", { effectType: "poison" })]);
  const result = await cancelSw25Effect(badThreshold, {
    effectId: "p", mechanism: "removal", removalTypes: ["poison"], maxSuccessValue: -1,
    attemptSuccessValue: 11, automaticSuccess: false
  }, { remove: okRemove });
  assert.equal(result.code, "invalid-request", "a negative threshold is rejected");
}

console.log("effect-cancellation-service.test.mjs: all cancellation service assertions passed.");
