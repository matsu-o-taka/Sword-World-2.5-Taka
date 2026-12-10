// Sword World 2.5 - actor-identity test suite.
//
// Exercises module/rules/actor-identity.mjs: the shared canonicalization of
// token-scoped synthetic Actors (unlinked tokens, actorLink:false) to their
// persistent base world Actor. The sw25Effect system keeps every effect on the
// base Actor (spec 2026-11-27-unlinked-token-effects-design.md).

import assert from "node:assert/strict";

// Foundry globals reproduced here are only the pieces the helper touches.
const goblinBase = {
  id: "gob", name: "Goblin", type: "monster", isToken: false,
  uuid: "Actor.gob"
};
const heroBase = {
  id: "hero", name: "Hero", type: "character", isToken: false,
  uuid: "Actor.hero"
};
globalThis.game = {
  user: { isGM: true },
  actors: new Map([[goblinBase.id, goblinBase], [heroBase.id, heroBase]])
};

const {
  SW25_TOKEN_ACTOR_UUID_PATTERN,
  resolveSw25BaseActor,
  sw25ActorFromToken,
  sw25ActorUuid
} = await import("../module/rules/actor-identity.mjs");

// ---------------------------------------------------------------------------
// 1. UUID pattern
// ---------------------------------------------------------------------------

console.log("=== TOKEN_ACTOR_UUID_PATTERN ===");
assert.equal(SW25_TOKEN_ACTOR_UUID_PATTERN.exec("Scene.f47Nmljj5QniN1tK.Token.6uCcxpvesV3wuBYK.Actor.QRrZZBNDs6m7sd2A")?.[1], "QRrZZBNDs6m7sd2A");
assert.equal(SW25_TOKEN_ACTOR_UUID_PATTERN.test("Actor.QRrZZBNDs6m7sd2A"), false, "world actor uuids are not token-scoped");
assert.equal(SW25_TOKEN_ACTOR_UUID_PATTERN.test("Compendium.pack.items.Item.x"), false);

// ---------------------------------------------------------------------------
// 2. resolveSw25BaseActor
// ---------------------------------------------------------------------------

console.log("=== resolveSw25BaseActor ===");
assert.equal(resolveSw25BaseActor(goblinBase), goblinBase, "world actor passes through");
assert.equal(resolveSw25BaseActor(null), null);
assert.equal(resolveSw25BaseActor(undefined), null);

const syntheticGoblin = {
  id: "gob", name: "Goblin", type: "monster", isToken: true,
  uuid: "Scene.f47Nmljj5QniN1tK.Token.6uCcxpvesV3wuBYK.Actor.gob",
  token: { id: "6uCcxpvesV3wuBYK", actorId: "gob", actorLink: false }
};
assert.equal(resolveSw25BaseActor(syntheticGoblin), goblinBase, "synthetic actor resolves to its base world actor");

const linkedView = { id: "hero", isToken: false, uuid: "Actor.hero", token: { actorId: "hero", actorLink: true } };
assert.equal(resolveSw25BaseActor(linkedView), linkedView, "linked token view is already the base document");

const orphanSynthetic = {
  id: "ghost", isToken: true, uuid: "Scene.s.Token.t.Actor.ghost",
  token: { actorId: "ghost", actorLink: false }
};
assert.equal(resolveSw25BaseActor(orphanSynthetic), orphanSynthetic, "missing base actor: keep the synthetic view (documented fallback)");

const noTokenRef = { id: "solo", isToken: true, uuid: "Scene.s.Token.t.Actor.solo" };
assert.equal(resolveSw25BaseActor(noTokenRef), noTokenRef, "no token reference and no base: passthrough");

// game.actors missing entirely (headless contexts) must not crash.
const savedGame = globalThis.game;
globalThis.game = { user: { isGM: true } };
assert.equal(resolveSw25BaseActor(syntheticGoblin), syntheticGoblin, "no game.actors collection: passthrough");
// Plain-Array collections (test harnesses) are supported too.
globalThis.game = { user: { isGM: true }, actors: [goblinBase, heroBase] };
assert.equal(resolveSw25BaseActor(syntheticGoblin), goblinBase, "array game.actors collection resolves the base actor");
globalThis.game = savedGame;

// ---------------------------------------------------------------------------
// 3. sw25ActorFromToken (placeable and document forms)
// ---------------------------------------------------------------------------

console.log("=== sw25ActorFromToken ===");
const unlinkedPlaceable = { id: "tok1", name: "Goblin", actor: syntheticGoblin };
assert.equal(sw25ActorFromToken(unlinkedPlaceable), goblinBase, "unlinked placeable token -> base actor");

const linkedPlaceable = { id: "tok2", name: "Hero", actor: heroBase };
assert.equal(sw25ActorFromToken(linkedPlaceable), heroBase, "linked placeable token -> its actor");

const tokenDocument = { id: "tok1", actorLink: false, actorId: "gob", actor: syntheticGoblin };
assert.equal(sw25ActorFromToken(tokenDocument), goblinBase, "TokenDocument form works too");

const docOnly = { document: { actorLink: false, actorId: "hero", actor: { id: "hero", isToken: true, uuid: "Scene.s.Token.t.Actor.hero", token: { actorId: "hero", actorLink: false } } } };
assert.equal(sw25ActorFromToken(docOnly), heroBase, "falls back to token.document.actor");

assert.equal(sw25ActorFromToken(null), null);
assert.equal(sw25ActorFromToken({}), null);

// ---------------------------------------------------------------------------
// 4. sw25ActorUuid
// ---------------------------------------------------------------------------

console.log("=== sw25ActorUuid ===");
assert.equal(sw25ActorUuid(syntheticGoblin), "Actor.gob", "synthetic -> base uuid (relay contract Actor.<id>)");
assert.equal(sw25ActorUuid(goblinBase), "Actor.gob");
assert.equal(sw25ActorUuid(null), null);

console.log("actor-identity.test.mjs: all assertions passed.");
