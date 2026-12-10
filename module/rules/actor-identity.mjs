// Sword World 2.5 - Actor identity canonicalization for token-scoped views.
//
// Foundry v14: a TokenDocument with actorLink:false has a SYNTHETIC (ephemeral)
// Actor as token.actor (actor.isToken === true, uuid
// "Scene.<scene>.Token.<token>.Actor.<actorId>", built from the token's
// ActorDelta). The sw25Effect system keeps every system effect on the persistent
// base world Actor (Actor.<id>): the EffectService relay contract, the DEC-36
// write guard, the prepared ledger and the duration engine all operate on world
// actors. These helpers canonicalize every token->actor boundary so unlinked
// tokens work without requiring actorLink (spec
// docs/superpowers/specs/2026-11-27-unlinked-token-effects-design.md).
//
// Foundry-native per-token delta data (HP bars, statuses, Concealed Main
// Section, recovery items) intentionally keeps using the token actor and never
// goes through these helpers.

/** Matches the uuid of a token-scoped synthetic Actor; captures the base actor id. */
export const SW25_TOKEN_ACTOR_UUID_PATTERN = /^Scene\.[^.]+\.Token\.[^.]+\.Actor\.([^.]+)$/;

/** Look up the base Actor in `game.actors` (Collection or plain Array). */
function baseActorById(baseId) {
  const collection = game?.actors;
  if (!collection || baseId == null) return null;
  if (typeof collection.get === "function") return collection.get(baseId) ?? null;
  if (Array.isArray(collection)) {
    return collection.find(entry => entry?.id === baseId || entry?.uuid === `Actor.${baseId}`) ?? null;
  }
  return null;
}

/**
 * Resolve a possibly synthetic Actor to its persistent base world Actor.
 *
 * Non-token actors (world documents, linked-token views) pass through unchanged.
 * A synthetic actor (actor.isToken) resolves to the base Actor in `game.actors`
 * (by `token.actorId`, falling back to the actor's own id) when it exists; when
 * it does not (e.g. the base is not in the collection), the input is returned
 * unchanged so callers keep working with the synthetic view (documented
 * fallback, same as the Monster Knowledge resolver).
 *
 * @param {object|null} actor - Any Actor-like document (world or synthetic).
 * @returns {object|null} The base Actor document, or the input.
 */
export function resolveSw25BaseActor(actor) {
  if (!actor || actor.isToken !== true) return actor ?? null;
  const base = baseActorById(actor.token?.actorId ?? actor.id);
  return base ?? actor;
}

/**
 * Resolve a Token (placeable or TokenDocument) to the base Actor the sw25
 * rules and effect system must work with.
 *
 * @param {object|null} token - Token placeable (`token.actor`) or TokenDocument
 *   (`token.document.actor`, or `token.actor` directly).
 * @returns {object|null} The canonical (base) Actor, or null.
 */
export function sw25ActorFromToken(token) {
  return resolveSw25BaseActor(token?.actor ?? token?.document?.actor ?? null);
}

/**
 * The uuid to transport for an actor in effect operations: always the base
 * Actor's "Actor.<id>" when the actor is a synthetic token view.
 *
 * @param {object|null} actor - Any Actor-like document.
 * @returns {string|null} The canonical uuid, or null.
 */
export function sw25ActorUuid(actor) {
  return resolveSw25BaseActor(actor)?.uuid ?? null;
}
