// T6.2 production Wordbreak integration tests.

import assert from "node:assert/strict";

const uuidDocuments = new Map();

globalThis.foundry = {
  data: { ActiveEffectTypeDataModel: class {} },
  utils: {
    escapeHTML: value => String(value).replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[char])),
    fromUuidSync: uuid => uuidDocuments.get(uuid) ?? null
  }
};
globalThis.game = {
  user: { isGM: true, targets: new Set() },
  actors: [],
  items: new Map()
};
globalThis.canvas = {
  scene: { grid: { distance: 5 } },
  grid: {},
  tokens: { placeables: [] }
};
globalThis.ChatMessage = { create: async data => { chat.push(data); return data; }, getSpeaker: ({ actor }) => ({ actor: actor?.uuid }) };

const { SW25_EFFECT_SUBTYPE } = await import("../module/effects/effect-model.mjs");
const { activateWordbreak, resolveWordbreakTarget } = await import("../module/rules/wordbreak.mjs");

const chat = [];
const cancelCalls = [];
const actor = (id, name = id) => ({ uuid: `Actor.${id}`, id, name, system: { abilityBases: { mind: 12 }, abilityAdjustments: { e: {} }, combat: {} }, effects: [] });
const caster = actor("caster", "Caster");
const target = actor("target", "Target");
const casterToken = { actor: caster, center: { x: 0, y: 0 } };
const targetToken = { actor: target, center: { x: 100, y: 0 } };
canvas.tokens.placeables = [casterToken, targetToken];
game.actors = [caster, target];
game.user.targets = new Set([targetToken]);
const magicClass = { type: "class", name: "Sorcerer", system: { level: 5 } };

function effect(id, system = {}, extra = {}) {
  return {
    type: SW25_EFFECT_SUBTYPE,
    id,
    name: system.family || id,
    system: {
      family: system.family || id,
      successValue: 10,
      successValueSource: "check",
      isMagical: false,
      durationScale: "rounds",
      initialDuration: 2,
      ...system
    },
    ...extra
  };
}

function reset() {
  target.effects = [];
  chat.length = 0;
  cancelCalls.length = 0;
  game.items.clear();
  uuidDocuments.clear();
}

function dialogs({ selected = "effect-0", successValue = 12, automaticSuccess = false, automaticFailure = false, recover = undefined } = {}) {
  return {
    declareEffect: async ({ candidates }) => {
      assert.ok(candidates.every(candidate => !candidate.effect.system.gmOnly), "gmOnly never reaches declaration");
      return { selection: selected === null ? null : { actorUuid: candidates[Number(selected.slice(7))].target.uuid, effectId: candidates[Number(selected.slice(7))].effect.id } };
    },
    rollCheck: async () => ({ successValue, automaticSuccess, automaticFailure }),
    ...(recover === undefined ? {} : { recoverSuccessValue: async () => recover })
  };
}

const operation = async (action, payload) => {
  if (action === "cancel") {
    cancelCalls.push(payload);
    const owner = game.actors.find(candidate => candidate.uuid === payload.actorUuid);
    const index = owner?.effects.findIndex(item => item.id === payload.effectId) ?? -1;
    if (!owner || index < 0) return { ok: false, code: "no-effect" };
    const cancels = payload.automaticSuccess === true || Number(payload.attemptSuccessValue) > 10;
    if (!cancels) return { ok: true, code: "resisted", reason: "the effect was not cancelled." };
    owner.effects.splice(index, 1);
    return { ok: true, code: "cancelled", reason: "the effect is cancelled.", removedCount: 1, failedCount: 0 };
  }
  return { ok: false, code: "invalid-operation" };
};
const noChat = async () => {};

assert.equal(resolveWordbreakTarget({ targets: [targetToken] }).ok, true);
assert.equal(resolveWordbreakTarget({ targets: [] }).code, "no-target");
assert.equal(resolveWordbreakTarget({ targets: [targetToken, targetToken] }).ok, true, "duplicate token references collapse");
const other = actor("other", "Other");
const otherToken = { actor: other, center: { x: 0, y: 0 } };
assert.equal(resolveWordbreakTarget({ targets: [targetToken, otherToken] }).code, "multiple-targets", "one declared target only");
// Range is NOT validated: tokens at any distance are accepted.
targetToken.center = { x: 100000, y: 100000 };
assert.equal(resolveWordbreakTarget({ targets: [targetToken] }).ok, true, "distance does not gate Wordbreak");
targetToken.center = { x: 100, y: 0 };

// Activation uses the feat entry point's complete declaration → check → revalidation flow.
reset();
target.effects.push(effect("eligible"));
let declarationBeforeRoll = false;
const flowDialogs = {
  declareEffect: async ({ candidates }) => {
    declarationBeforeRoll = true;
    return { selection: { actorUuid: candidates[0].target.uuid, effectId: candidates[0].effect.id } };
  },
  rollCheck: async () => {
    assert.equal(declarationBeforeRoll, true);
    return { successValue: 12 };
  }
};
let result = await activateWordbreak({ actor: caster, targets: [targetToken], castingClass: magicClass, dialogs: flowDialogs, effectOperation: operation, sendChat: noChat });
assert.equal(result.code, "cancelled");
assert.equal(target.effects.length, 0);
const call = cancelCalls.at(-1);
assert.equal(call.mechanism, "wordbreak");
assert.equal(call.attemptSuccessValue, 12);
assert.equal(call.casterUuid, caster.uuid);
assert.equal(call.effectId, "eligible");

// Eligibility restrictions and boundary: one round is not >10 seconds.
for (const [label, system] of [
  ["curse", { effectType: "Curse", initialDuration: 3 }],
  ["permanent", { durationScale: "permanent" }],
  ["instant", { durationScale: "rounds", initialDuration: 1 }],
  ["physical", { effectType: "grabbed", initialDuration: 3 }],
  ["one-round", { durationScale: "rounds", initialDuration: 1 }]
]) {
  reset();
  target.effects.push(effect(label, system));
  result = await activateWordbreak({ actor: caster, targets: [targetToken], castingClass: magicClass, dialogs: dialogs(), effectOperation: operation, sendChat: noChat });
  assert.equal(result.code, "no-eligible-effect", `${label} is excluded`);
  assert.equal(target.effects.length, 1);
}

// Instant/X is eligible and Resistance: Can't is irrelevant.
reset();
const instantItem = { name: "Instant Ward", system: { duration: "Instant/1 round" } };
uuidDocuments.set("Item.instant", instantItem);
target.effects.push(effect("instant-x", { durationScale: "rounds", initialDuration: 1, resistance: "cant" }, { origin: "Item.instant" }));
result = await activateWordbreak({ actor: caster, targets: [targetToken], castingClass: magicClass, dialogs: dialogs({ successValue: 11 }), effectOperation: operation, sendChat: noChat });
assert.equal(result.code, "cancelled", "Instant/X is eligible even at the one-round boundary");

// Production casts persist the owned spell's full embedded Item UUID as origin.
reset();
const embeddedOrigin = "Actor.caster.Item.instant-embedded";
uuidDocuments.set(embeddedOrigin, { name: "Embedded Instant Ward", system: { duration: "Instant/1 round" } });
target.effects.push(effect("embedded-instant-x", { durationScale: "rounds", initialDuration: 1 }, { origin: embeddedOrigin }));
result = await activateWordbreak({ actor: caster, targets: [targetToken], castingClass: magicClass, dialogs: dialogs({ successValue: 11 }), effectOperation: operation, sendChat: noChat });
assert.equal(result.code, "cancelled", "an embedded Item UUID resolves to its Instant/X origin");

// Strict comparison, active automatic success, passive automatic provenance.
reset();
target.effects.push(effect("strict", { successValue: 12 }));
result = await activateWordbreak({ actor: caster, targets: [targetToken], castingClass: magicClass, dialogs: dialogs({ successValue: 12 }), effectOperation: operation, sendChat: noChat });
assert.equal(result.code, "resisted", "equality retains");
assert.equal(target.effects.length, 1);
result = await activateWordbreak({ actor: caster, targets: [targetToken], castingClass: magicClass, dialogs: dialogs({ successValue: 12, automaticSuccess: true }), effectOperation: operation, sendChat: noChat });
assert.equal(result.code, "cancelled", "active automatic success cancels");

reset();
target.effects.push(effect("automatic-failure", { successValue: 1 }));
result = await activateWordbreak({ actor: caster, targets: [targetToken], castingClass: magicClass, dialogs: dialogs({ successValue: 2, automaticFailure: true }), effectOperation: operation, sendChat: noChat });
assert.equal(result.code, "automatic-failure");
assert.equal(target.effects.length, 1, "automatic failure removes nothing even against a lower SV");

reset();
target.effects.push(effect("passive-auto", { successValue: 17, successValueSource: "automatic" }));
result = await activateWordbreak({ actor: caster, targets: [targetToken], castingClass: magicClass, dialogs: dialogs({ successValue: 17 }), effectOperation: operation, sendChat: noChat });
assert.equal(result.code, "resisted", "passive automatic-success SV remains comparable");
result = await activateWordbreak({ actor: caster, targets: [targetToken], castingClass: magicClass, dialogs: dialogs({ successValue: 18 }), effectOperation: operation, sendChat: noChat });
assert.equal(result.code, "cancelled");

// gmOnly filtering, stale selections and missing-value recovery.
reset();
target.effects.push(effect("visible", { successValue: 2 }), effect("secret", { successValue: 1, gmOnly: true }));
game.user.isGM = false;
result = await activateWordbreak({ actor: caster, targets: [targetToken], castingClass: magicClass, dialogs: dialogs({ successValue: 12, selected: "effect-0" }), effectOperation: operation, sendChat: noChat });
assert.equal(result.code, "cancelled");
game.user.isGM = true;
reset();
target.effects.push(effect("stale", { successValue: 2 }));
const staleDialogs = {
  declareEffect: async ({ candidates }) => {
    target.effects = [];
    return { selection: { actorUuid: candidates[0].target.uuid, effectId: candidates[0].effect.id } };
  },
  rollCheck: async () => ({ successValue: 12 })
};
result = await activateWordbreak({ actor: caster, targets: [targetToken], castingClass: magicClass, dialogs: staleDialogs, effectOperation: operation, sendChat: noChat });
assert.equal(result.code, "stale-selection");

// An UNRECORDED SV is recovered GM-side (CR I p. 167): the request goes
// straight to the relay with NO transported value, and the ack decides.
reset();
target.effects.push(effect("unknown", { successValue: 0, successValueSource: null }));
result = await activateWordbreak({ actor: caster, targets: [targetToken], castingClass: magicClass, dialogs: dialogs({ successValue: 12 }), effectOperation: operation, sendChat: noChat });
assert.equal(result.code, "cancelled", "an unrecorded SV is recovered GM-side; the ack decides");
assert.equal(target.effects.length, 0);
assert.equal("recoveredSuccessValue" in cancelCalls.at(-1), false, "no Success Value is transported by the requester");

// The GM rejects with missing-success-value: the card reports that the GM
// must determine the value and nothing was removed.
reset();
target.effects.push(effect("unrecorded2", { successValue: 0, successValueSource: null }));
let gmRejectionResults = null;
const gmRejection = async (action, payload) => {
  cancelCalls.push(payload);
  return { ok: false, code: "missing-success-value", error: "no value was provided." };
};
result = await activateWordbreak({ actor: caster, targets: [targetToken], castingClass: magicClass, dialogs: dialogs({ successValue: 12 }), effectOperation: gmRejection, sendChat: async (_actor, results) => { gmRejectionResults = results; } });
assert.equal(cancelCalls.length, 1, "the unrecorded-SV attempt reaches the relay");
assert.equal(result.code, "missing-success-value");
assert.equal(target.effects.length, 1);
assert.match(gmRejectionResults[0].summary, /GM must determine/i);

// Regression guard (E5-1): a recorded SV compared locally as resisted never
// contacts the relay; an ack `resisted` overrides a local cancel.
reset();
target.effects.push(effect("strict2", { successValue: 12 }));
const beforeResistedCalls = cancelCalls.length;
result = await activateWordbreak({ actor: caster, targets: [targetToken], castingClass: magicClass, dialogs: dialogs({ successValue: 12 }), effectOperation: operation, sendChat: noChat });
assert.equal(result.code, "resisted");
assert.equal(target.effects.length, 1);
assert.equal(cancelCalls.length, beforeResistedCalls, "a local resist avoids the round trip");
reset();
target.effects.push(effect("stale-resist", { successValue: 2 }));
const resistedAck = async (action, payload) => {
  cancelCalls.push(payload);
  return { ok: true, code: "resisted", reason: "the effect was not cancelled." };
};
result = await activateWordbreak({ actor: caster, targets: [targetToken], castingClass: magicClass, dialogs: dialogs({ successValue: 12 }), effectOperation: resistedAck, sendChat: noChat });
assert.equal(result.code, "resisted", "the ack is the authoritative outcome");
assert.equal(target.effects.length, 1);

// Always-cast principle (2026-12-07): without a target the activation still
// happens — the check is rolled and the card posts Magic Power + SV with NO
// verdict lines, no declaration and no cancellation request.
reset();
let noTargetRolls = 0;
const noTargetDialogs = {
  rollCheck: async () => { noTargetRolls += 1; return { successValue: 9 }; }
};
const noTargetCards = [];
result = await activateWordbreak({ actor: caster, targets: [], castingClass: magicClass, dialogs: noTargetDialogs, effectOperation: operation, sendChat: async (_actor, results, mp, sv) => { noTargetCards.push({ results, mp, sv }); } });
assert.equal(result.ok, true, "the activation is not blocked by a missing target");
assert.equal(result.code, "no-target");
assert.equal(noTargetRolls, 1, "the check is rolled without a target");
assert.equal(cancelCalls.length, 0, "no cancellation is requested without a target");
assert.deepEqual(noTargetCards[0].results, [], "the card carries no verdict lines");
assert.equal(noTargetCards[0].sv, 9);
assert.equal(typeof noTargetCards[0].mp, "number");

// Area identity: /Space groups same cast; /All and /Z remain individual.
reset();
const second = actor("second", "Second");
const secondToken = { actor: second, center: { x: 100, y: 0 } };
game.actors.push(second);
second.effects = [effect("space-2", { castId: "cast-space", effectScope: "space", successValue: 2 })];
target.effects = [effect("space-1", { castId: "cast-space", effectScope: "space", successValue: 2 })];
game.user.targets = new Set([targetToken]);
result = await activateWordbreak({ actor: caster, targets: [targetToken], castingClass: magicClass, dialogs: dialogs({ successValue: 12 }), effectOperation: operation, sendChat: noChat });
assert.equal(result.code, "cancelled");
assert.equal(cancelCalls.at(-1).effectId, "space-1", "one request over the declared effect");

// /All and /Z are per-character, even when their castId matches.
reset();
second.effects = [effect("all-other", { castId: "cast-individual", effectScope: "all", successValue: 2 })];
target.effects = [effect("all-declared", { castId: "cast-individual", effectScope: "all", successValue: 2 })];
result = await activateWordbreak({ actor: caster, targets: [targetToken], castingClass: magicClass, dialogs: dialogs({ successValue: 12 }), effectOperation: operation, sendChat: noChat });
assert.equal(result.code, "cancelled");
assert.equal(target.effects.length, 0);
assert.equal(second.effects.length, 1);
second.effects = [effect("limited-other", { castId: "cast-individual", effectScope: "limited", successValue: 2 })];
target.effects = [effect("limited-declared", { castId: "cast-individual", effectScope: "limited", successValue: 2 })];
result = await activateWordbreak({ actor: caster, targets: [targetToken], castingClass: magicClass, dialogs: dialogs({ successValue: 12 }), effectOperation: operation, sendChat: noChat });
assert.equal(result.code, "cancelled");
assert.equal(second.effects.length, 1);

// The production chat path receives explicit success/failure feedback.
reset();
target.effects.push(effect("chat-resisted", { successValue: 20 }));
const feedback = [];
result = await activateWordbreak({
  actor: caster,
  targets: [targetToken],
  castingClass: magicClass,
  dialogs: dialogs({ successValue: 12 }),
  effectOperation: operation,
  sendChat: async (_actor, results) => feedback.push(results[0].summary)
});
assert.equal(result.code, "resisted");
assert.ok(feedback[0].includes("does not exceed"), "resistance feedback is sent to chat");

// ── Unlinked target token: the Wordbreak target canonicalizes to the base
// Actor (spec 2026-11-27-unlinked-token-effects-design.md) ──────────────────

{
  const unlinkedBase = actor("unlinked-base", "Unlinked Base");
  game.actors.push(unlinkedBase);
  const synthetic = {
    id: "unlinked-base", name: "Unlinked Base", type: "character", isToken: true,
    uuid: "Scene.scene1.Token.tok-ul.Actor.unlinked-base",
    token: { id: "tok-ul", actorId: "unlinked-base", actorLink: false },
    system: unlinkedBase.system, effects: []
  };
  const unlinkedToken = { actor: synthetic, center: { x: 0, y: 0 } };
  const resolved = resolveWordbreakTarget({ targets: [unlinkedToken] });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.entries[0].actor, unlinkedBase, "the declared target is the BASE actor, not the synthetic view");
  assert.equal(resolved.entries[0].actor.uuid, "Actor.unlinked-base");
  console.log("  unlinked target token → base actor in the Wordbreak declaration");
}

console.log("wordbreak.test.mjs: all T6.2 production-flow assertions passed.");
