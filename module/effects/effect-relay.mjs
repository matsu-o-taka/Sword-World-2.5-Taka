// Sword World 2.5 - Effect GM relay (T2.2).
//
// Carrier between any client requesting a persistent effect operation and the
// connected GM: only the designated GM client executes the write, through the
// EffectService (module/effects/effect-service.mjs). Player clients never
// write system effects directly (DEC-36); this module only transports the
// REQUEST and the RESULT between clients over the shared system socket.
//
// Transport follows the system's established socket pattern (I1/I2: the MK
// relay in module/knowledge/mk-relay.mjs): one shared channel,
// `game.socket.emit/on` with a discriminated `action` field. Two actions:
//   effect-request   player -> GM   (operation + payload + requestId + gid)
//   effect-ack       GM -> player   (processing outcome for the requestId)
//
// Contract of the entry point `requestSw25EffectOperation(operation, request)`:
//   { ok: true,  status: "applied"|"removed"|"toggled"|"refreshed"|"updated"
//     |"cancelled"|"resisted",
//     code, effectId?|effectUuid?|disabled?|updated?|reason?|removedCount?
//     |failedCount?|effectSuccessValue?|... }
//   { ok: false, code: "no-gm"|"gm-offline"|"invalid-operation"|"invalid-request"
//     |"invalid-sender"|"not-owner"|"actor-not-found"|"caster-not-found"
//     |"missing-mechanism-item"|"target-not-visible"|"not-eligible"|<service code>, error }
// The GM-side handler answers with the same vocabulary the EffectService
// produces ({ok, code, ...}), so failures are never silent.
//
// Cancellation (`cancel`, E5-1) is the ONE operation that does not require
// OWNER over the TARGET actor: Wordbreak normally cancels an effect on an
// enemy the player does not own. The GM replaces that check with a
// rules-scoped authorization — OWNER of the CASTER, the mechanism's
// feat/spell on that caster, and at least OBSERVER on the target — and then
// revalidates eligibility and the strict Success Value comparison itself
// before writing. It is deliberately not part of `SW25_EFFECT_OPERATIONS`:
// it orchestrates rules plus a write, it is not a CRUD document operation.
//
// Guarantees implemented here (same skeleton as the MK relay, I2):
//   - GM authority: the GM handler is the only place that executes the
//     operation, and it executes it THROUGH the EffectService (which keeps
//     its own `not-gm` gate as defense in depth).
//   - No GM connected: no request is created, no local fallback write, and
//     the player receives an explicit `no-gm` immediately.
//   - Duplicate protection: the `requestId` is memoized by the GM (a repeated
//     delivery re-emits the stored ack instead of executing the write again).
//   - Targeting: the payload carries `gid` (the designated GM's user id);
//     only that GM client processes it, so a manipulated payload cannot
//     broadcast to every GM client.
//   - Real confirmation: the requester's promise settles when the ack of the
//     DESIGNATED GM arrives (sender id === the stored `gid`; other GM clients
//     cannot settle the request), or when the targeted GM disappears, through
//     the `updateUser`/`deleteUser` hooks. No timeout stands in for the ack.
//   - Sender validation: the claimed `requesterId` must match the socket
//     sender, and the sender must be an active, non-GM user.
//   - No queues, no automatic retries, no local fallback writes.
//
// GM clients: `requestSw25EffectOperation` called on a GM client executes the
// operation locally through the EffectService (same result contract). This is
// the documented difference from the MK relay's `gm-local` rejection: the
// service's GM-manual surface (T2.4) uses the same entry point, and the GM
// holds direct authority — there is nothing to transport.

import {
  SW25_EFFECT_OPERATIONS,
  applySw25Effect,
  removeSw25Effect,
  toggleSw25Effect,
  refreshSw25Effect,
  setSw25EffectTimeDuration,
  recoverSw25VampiricDamage
} from "./effect-service.mjs";
import { SW25_TOKEN_ACTOR_UUID_PATTERN, resolveSw25BaseActor } from "../rules/actor-identity.mjs";
import {
  SW25_CANCELLATION_MECHANISMS,
  isDispelMagicSpell,
  isWordbreakFeat
} from "./effect-cancellation.mjs";
import { cancelSw25Effect } from "./effect-cancellation-service.mjs";
import { sw25CasterHoldsRemovalSpell } from "../rules/spell-removal.mjs";

const SYSTEM_ID = "sw25-taka";

/**
 * Relay-only cancellation operation (E5-1). It is intentionally NOT part of
 * `SW25_EFFECT_OPERATIONS`: cancellation is a rules orchestration (eligibility
 * + comparison + write), not a CRUD document operation. It is the only
 * operation whose authorization is based on the CASTER actor, not on OWNER
 * permission over the target (see `authorizeCancellationRequest`).
 */
const CANCELLATION_OPERATION = "cancel";

/** Operations the relay accepts (service CRUD operations + cancellation). */
const RELAY_OPERATIONS = [...SW25_EFFECT_OPERATIONS, "recover-damage", CANCELLATION_OPERATION];

/** The shared system socket channel (I1: same channel as every system relay). */
export const EFFECT_RELAY_SOCKET = "system.sw25-taka";

/** Requester -> GM action name. */
export const EFFECT_RELAY_REQUEST_ACTION = "effect-request";

/** GM -> requester action name. */
export const EFFECT_RELAY_ACK_ACTION = "effect-ack";

// ── Request id generation (local; no MK dependency) ────────────────────────

/**
 * Generate a collision-resistant relay request id.
 * @param {string} [prefix] - Id prefix.
 * @returns {string} e.g. "efr-<random>".
 */
export function generateEffectRequestId(prefix = "efr") {
  const random = typeof foundry?.utils?.randomID === "function"
    ? foundry.utils.randomID(16)
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${random}`;
}

// ── Client-side pending request state ──────────────────────────────────────

// requestId -> { gid, resolve } awaiting the GM ack (requester clients).
const pendingEffectRequests = new Map();

// GM client: requestId -> ack payload. Memoizes each processed request so a
// repeated delivery answers with the stored result instead of executing the
// write twice.
const processedEffectRequests = new Map();

/**
 * Snapshot of the requester-side pending relay requests (diagnosis).
 * @returns {Array<{requestId: string, gid: string|null, operation: string}>}
 */
export function listPendingEffectRequests() {
  return [...pendingEffectRequests.entries()].map(([requestId, entry]) => ({
    requestId,
    gid: entry.gid ?? null,
    operation: entry.operation ?? null
  }));
}

/**
 * Count of pending requester-side relay requests (diagnosis helper).
 * @returns {number}
 */
export function pendingEffectRequestCount() {
  return pendingEffectRequests.size;
}

// ── Access helpers ─────────────────────────────────────────────────────────

function currentUserId() {
  return game?.user?.id ?? game?.user?._id ?? null;
}

function isGmClient() {
  return game?.user?.isGM === true;
}

/**
 * Whether a GM is connected. On the GM client this is trivially true; on a
 * requester client it defers to `game.users.activeGM` (official accessor:
 * "Get one User who is an active Gamemaster… or null if no active GM").
 * @returns {{available: boolean, gid: string|null}}
 */
function connectedGm() {
  if (isGmClient()) return { available: true, gid: currentUserId() };
  const gm = game?.users?.activeGM ?? null;
  if (!gm || gm.active === false) return { available: false, gid: null };
  return { available: true, gid: gm.id ?? gm._id ?? null };
}

function notify(kind, message) {
  if (!ui?.notifications) return;
  if (typeof ui.notifications[kind] === "function") ui.notifications[kind](message);
}

/** Document OWNER level (official CONST value, with a headless fallback). */
const EFFECT_OWNER_LEVEL = typeof CONST !== "undefined"
  && CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER !== undefined
  ? CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER
  : 3;

/**
 * Whether a requesting player holds OWNER permission over the target actor.
 *
 * The GM evaluates this for the SOCKET SENDER — never for the claimed
 * `requesterId` — using the official v14 Document#testUserPermission API. The
 * ownership map is the fallback for plain stubs: `default` applies when the
 * user has no explicit entry. A missing actor or user is never authorized.
 * @param {object|null} actor - The resolved target actor (base actor).
 * @param {object|null} user - The socket sender's User document.
 * @returns {boolean}
 */
function requesterOwnsEffectActor(actor, user) {
  if (!actor || !user) return false;
  if (typeof actor.testUserPermission === "function") {
    try {
      return actor.testUserPermission(user, "OWNER") === true;
    } catch { /* fall through to the ownership map */ }
  }
  const ownership = actor.ownership;
  if (!ownership || typeof ownership !== "object") return false;
  const userId = user.id ?? user._id ?? null;
  const explicit = userId !== null ? ownership[userId] : undefined;
  const level = explicit ?? ownership.default ?? 0;
  return Number(level) >= EFFECT_OWNER_LEVEL;
}

// ── Payload validation / shaping ───────────────────────────────────────────

/**
 * Operation-specific field whitelist. The GM handler validates the resolved
 * actor and delegates semantic validation to the service itself; the
 * whitelist keeps unrelated or hostile fields out of the transport.
 * @type {Map<string, string[]>}
 */
const OPERATION_FIELDS = new Map([
  // No `name`: the document name is always the canonical name derived from
  // family + rank (DEC-16/49) and the payload cannot override it.
  // T5.3: `durationScale`/`durationAnchor` join the whitelist so a relayed
  // application keeps its duration fields; without them the transport would
  // silently downgrade an anchored application to a legacy one and bypass
  // the D4 anchor validation.
  ["apply", ["actorUuid", "family", "rank", "cast", "changes", "initialDuration",
    "remainingDuration", "img", "effectType", "origin", "casterUUID", "duration",
    "familyPolicy", "damageType", "durationScale", "durationAnchor", "acceptReplace",
    // Configured-effect drag-and-drop uses this same relay for players. Keep
    // its validated rules, presentation visibility and provenance metadata;
    // EffectService remains the sole semantic validator and document writer.
    "rules", "gmOnly", "flags",
    // Phase 1 (M05): the applied-condition payload travels with the
    // application (single id or the cast's condition list); EffectService
    // still validates the closed vocabulary. ONE EFFECT = ONE CONDITION:
    // `conditions` produces one effect document per condition.
    "condition", "conditions",
    // Cancellation eligibility (DEC-7/§55): the stored magical flag and the
    // emitting effect's resistance notation. This is NOT the resistance
    // outcome: `resisted` below remains the ONLY resolution result that
    // crosses the transport, and the service still never interprets rolls.
    "isMagical", "resistance",
    // T6.1/DEC-7: Success Value provenance and casting identity/scope. A
    // relayed application must keep them, otherwise the transport would
    // silently downgrade it to an unrecorded, ungrouped effect.
    "successValueSource", "castId", "effectScope",
    // Phase 3 corrections: the authored out-of-combat seconds identity rides
    // the application exactly like durationScale/durationAnchor — without it
    // the transport silently downgraded every seconds-fallback application to
    // "no authored identity" and the combat-entry conversion could never see
    // it (exposed by the Phase 3b out-of-combat Temporary clamp, 2026-12-10).
    "sourceDuration",
    // Phase 4 (M14/M15): the trigger/response payload rides the application
    // like the other system fields; EffectService validates the closed
    // event/kind vocabularies at the source. Without it the transport would
    // silently downgrade every reactive/over-time effect to an inert one.
    "trigger",
    // Phase 5 (M06/M07): the restriction payload rides the application like
    // the trigger; EffectService validates the closed facet/mode vocabularies
    // at the source. Without it the transport would silently downgrade every
    // curated restriction spell (Bind Operation, Distraction) to an effect
    // that restricts nothing.
    "restriction",
    // Phase 9 (M16): the concealment payload ({ blocks } over the closed
    // blocked-perception vocabulary) rides the application like the other
    // system fields; EffectService validates the vocabulary at the source.
    // Without it the transport would silently downgrade every concealment
    // spell (Invisibility, Sneak, Masking...) to an effect that blocks nothing.
    "concealment", "equipmentEnchantment", "cleanClothesItemUuid",
    // Phase 9 Task 6 (M16 quick-assign): the native document-level statuses
    // set rides the relayed state application — without it the transport
    // would silently strip the HUD palette's active-state integration from
    // every player-relayed state application.
    "statuses",
    // Resistance boundary (DEC-R): the cast flow resolves every resistance;
    // only the boolean outcome crosses to the effect engine, which never
    // interprets resistance types, difficulties or rolls (the field is
    // accepted for transport and ignored by the service).
    "resisted",
    // Phase 11a (M26): temporary-grant requests ([{ grantId, choice?,
    // targetActorUuid? }]) ride the application; EffectService remains the
    // sole validator (registry + choice validation at the source) and the
    // only writer of the granted feat Items.
    "temporaryGrants"]],
  ["remove", ["actorUuid", "effectId"]],
  ["toggle", ["actorUuid", "effectId", "active"]],
  ["refresh", ["actorUuid", "effectId", "cast", "successValue", "remainingDuration"]],
  // Phase 3: the owning user edits the unified NON-COMBAT time counter
  // (amount + unit) through the GM. Unit conversion and validation belong to
  // the service; the transport carries only the requested unit and amount.
  ["set-duration", ["actorUuid", "effectId", "unit", "amount"]],
  ["recover-damage", ["actorUuid", "effectId", "applicationId", "amount"]],
  // E5-1: cancellation. The GM revalidates eligibility and the comparison
  // from the persisted effect; only these fields are transported. An
  // unrecorded Success Value is recovered by the GM at authorization time
  // (CR I p. 167) — no SV value ever travels from the requester. Phase 8
  // (M13): the removal mechanism carries its type list and optional no-roll
  // threshold (CR I p. 294 precedent); the service validates both.
  ["cancel", ["actorUuid", "effectId", "casterUuid", "mechanism",
    "attemptSuccessValue", "automaticSuccess", "removalTypes", "maxSuccessValue"]]
]);

/**
 * Whitenlist and shallow-clone one operation request for transport.
 * @param {string} operation - Operation name.
 * @param {object} request - Caller request payload.
 * @returns {object|null} A sanitized request, or null when unusable.
 */
function sanitizeEffectRequest(operation, request) {
  const fields = OPERATION_FIELDS.get(operation);
  if (!fields || !request || typeof request !== "object" || Array.isArray(request)) return null;
  const sanitized = {};
  for (const field of fields) {
    if (request[field] !== undefined) sanitized[field] = request[field];
  }
  // The actor reference is mandatory for every operation; the GM resolves it
  // from the UUID (never trusting a bare actor id over the socket).
  if (typeof sanitized.actorUuid !== "string" || sanitized.actorUuid === "") return null;
  return sanitized;
}

function relayRequestPayload(requestId, gid, operation, request) {
  const requesterId = currentUserId();
  return {
    scope: SYSTEM_ID,
    action: EFFECT_RELAY_REQUEST_ACTION,
    requestId,
    gid,
    requesterId,
    operation,
    request
  };
}

// ── Requester side ─────────────────────────────────────────────────────────

/**
 * Request a persistent effect operation through the connected GM. The promise
 * settles ONLY on a real GM ack (or on the targeted GM's disappearance):
 * never by timeout, never through a local fallback write.
 *
 * Rejects fast with `no-gm` when no GM is connected — no pending request, no
 * local write, no deferred work.
 *
 * On a GM client the operation executes locally through the EffectService
 * (the GM holds direct authority; see the module header comment).
 *
 * @param {string} operation - "apply" | "remove" | "toggle" | "refresh" |
 *   "set-duration" | "cancel".
 * @param {object} request - Operation payload (see the service contract).
 * @param {object} [options]
 * @param {boolean} [options.notify] - Notify the requester of the outcome.
 * @returns {Promise<{ok: boolean, status?: string, code?: string,
 *   effectId?: string, effectUuid?: string, disabled?: boolean,
 *   successValue?: number, updated?: object, error?: string}>}
 */
export async function requestSw25EffectOperation(operation, request, { notify: notifyEnabled = true } = {}) {
  if (!RELAY_OPERATIONS.includes(operation)) {
    return { ok: false, code: "invalid-operation", error: `Unknown effect operation "${String(operation)}" (approved: ${RELAY_OPERATIONS.join(", ")}).` };
  }
  const sanitized = sanitizeEffectRequest(operation, request);
  if (!sanitized) {
    return { ok: false, code: "invalid-request", error: `The ${operation} request carries unusable fields (a resolved actor UUID is mandatory).` };
  }

  // GM clients execute locally: direct authority, same result contract.
  if (isGmClient()) {
    return executeEffectOperationLocally(operation, sanitized, { notify: notifyEnabled });
  }

  // No active GM: explicit immediate rejection — no pending request, no
  // local write, no timing retry (DEC-36; MK relay design decision).
  const { available, gid } = connectedGm();
  if (!available) {
    if (notifyEnabled) {
      notify("warn", "Effect changes require a connected Game Master. The operation was not executed.");
    }
    return { ok: false, code: "no-gm", error: "Effect changes require a connected Game Master." };
  }

  const requestId = generateEffectRequestId();
  const payload = relayRequestPayload(requestId, gid, operation, sanitized);

  let resolvePending;
  const promise = new Promise(resolve => { resolvePending = resolve; });
  pendingEffectRequests.set(requestId, { gid, resolve: resolvePending, operation });

  try {
    await game.socket.emit(EFFECT_RELAY_SOCKET, payload);
  } catch (error) {
    pendingEffectRequests.delete(requestId);
    if (notifyEnabled) notify("error", `Effect request failed: ${String(error?.message ?? error)}`);
    return { ok: false, code: "relay-failed", error: String(error?.message ?? error) };
  }

  const conclusion = await promise;
  if (notifyEnabled) notifyEffectOutcome(conclusion);
  return conclusion;
}

/**
 * Execute an effect operation directly through the EffectService (the GM's
 * local path; shared by the local shortcut and the GM handler).
 * @param {string} operation - Operation name.
 * @param {object} request - Sanitized operation payload.
 * @param {object} [options] - { notify }
 * @returns {Promise<{ok: boolean, status?: string, code?: string, ...}>}
 */
async function executeEffectOperationLocally(operation, request, { notify: notifyEnabled = true, actor: resolvedActor = null, includeGmOnly = isGmClient() } = {}) {
  const actor = resolvedActor ?? await resolveEffectActor(request.actorUuid);
  if (!actor) {
    const result = { ok: false, code: "actor-not-found", error: "The actor referenced by the effect request could not be resolved." };
    if (notifyEnabled) notify("error", `Effect request failed (${result.code}).`);
    return result;
  }
  const { actorUuid, ...payload } = request;
  let result;
  if (operation === CANCELLATION_OPERATION) {
    result = await cancelSw25Effect(actor, payload, { notify: notifyEnabled, includeGmOnly });
    if (result.ok) return { status: result.code, ...result };
    return result;
  }
  if (operation === "apply") {
    const decide = payload.equipmentEnchantment && isGmClient()
      ? async choice => {
        const { decideSw25StackingChoice } = await import("./stacking-choice-dialog.mjs");
        return decideSw25StackingChoice({ ...choice, targetName: actor.name });
      }
      : undefined;
    result = await applySw25Effect(actor, payload, { notify: notifyEnabled, decide });
  }
  else if (operation === "remove") result = await removeSw25Effect(actor, payload.effectId, { notify: notifyEnabled });
  else if (operation === "toggle") result = await toggleSw25Effect(actor, payload.effectId, { active: payload.active ?? null, notify: notifyEnabled });
  else if (operation === "refresh") result = await refreshSw25Effect(actor, payload.effectId, { cast: payload.cast, successValue: payload.successValue, remainingDuration: payload.remainingDuration }, { notify: notifyEnabled });
  else if (operation === "recover-damage") result = await recoverSw25VampiricDamage(actor, payload);
  else result = await setSw25EffectTimeDuration(actor, payload.effectId, { unit: payload.unit, amount: payload.amount }, { notify: notifyEnabled });
  if (result.ok) {
    const status = operation === "apply" ? "applied"
      : operation === "remove" ? "removed"
      : operation === "toggle" ? "toggled"
      : operation === "refresh" ? "refreshed" : "updated";
    return { ok: true, status, ...result };
  }
  return result;
}

/**
 * Resolve the target actor from a UUID on the GM side. The GM never trusts a
 * bare actor id carried over the socket: the UUID is re-resolved here (same
 * integrity rule as the MK relay re-deriving the species).
 * The relay contract is "Actor.<id>"; a token-scoped synthetic uuid
 * (Scene.x.Token.y.Actor.z, unlinked tokens) is canonicalized to the base
 * Actor so sw25Effects never land on an ephemeral token view (spec
 * 2026-11-27-unlinked-token-effects-design.md).
 * @param {string} actorUuid - Actor document UUID ("Actor.<id>").
 * @returns {Promise<object|null>} The actor document, or null.
 */
async function resolveEffectActor(actorUuid) {
  let actor = null;
  if (typeof fromUuid === "function") {
    try { actor = await fromUuid(actorUuid); } catch { actor = null; }
  }
  if (!actor && game?.actors?.get) {
    actor = game.actors.get(String(actorUuid).replace(/^Actor\./, "")) ?? null;
  }
  // Defense in depth: synthetic token-actor uuids resolve to the base Actor.
  const tokenScoped = typeof actorUuid === "string" ? SW25_TOKEN_ACTOR_UUID_PATTERN.exec(actorUuid) : null;
  if (tokenScoped) {
    const base = game?.actors?.get?.(tokenScoped[1])
      ?? (Array.isArray(game?.actors) ? game.actors.find(entry => entry?.id === tokenScoped[1]) ?? null : null);
    if (base) actor = base;
  }
  return resolveSw25BaseActor(actor) ?? null;
}

/**
 * Resolve a pending request because its targeted GM is gone. Event-driven
 * lifecycle (no timers): the GM's disappearance arrives through the
 * `updateUser`/`deleteUser` document hooks and settles the promise with an
 * explicit failure. Nothing is queued for later.
 * @param {string} code - Failure code for the requester ("gm-offline").
 * @param {string|null} [gid] - Restrict expiry to a specific GM id (or all).
 * @returns {number} How many pending requests were settled.
 */
export function expirePendingEffectRequests(code = "gm-offline", gid = null) {
  let settled = 0;
  for (const [requestId, entry] of [...pendingEffectRequests.entries()]) {
    if (gid !== null && entry.gid !== null && entry.gid !== gid) continue;
    pendingEffectRequests.delete(requestId);
    entry.resolve({ ok: false, code, error: "The Game Master left before the effect operation could be executed." });
    settled += 1;
  }
  return settled;
}

// ── GM side ────────────────────────────────────────────────────────────────

async function emitAck(ack) {
  try {
    await game.socket.emit(EFFECT_RELAY_SOCKET, ack);
  } catch (error) {
    console.error("[SW25 Effect Relay] could not emit ack", error);
  }
}

async function rejectEffectRequest(requestId, requesterId, ack) {
  processedEffectRequests.set(requestId, ack);
  notify("warn", `Effect request rejected (${ack.code}).`);
  await emitAck(ack);
}

/**
 * Authorize a `cancel` request (E5-1).
 *
 * Cancellation is the ONLY relay operation that does not require OWNER over
 * the target actor: the player normally cancels an effect on an enemy. The GM
 * replaces that check with a rules-scoped authorization:
 *   1. Known mechanism.
 *   2. A well-formed attempt: non-negative integer SV, mandatory boolean
 *      `automaticSuccess`.
 *   3. The caster actor resolves and is OWNED by the socket sender.
 *   4. The caster holds the mechanism's feat/spell.
 *   5. The sender can at least OBSERVE the target.
 * Only then does the GM revalidate eligibility and compare the SV itself. No
 * write happens on any rejection.
 *
 * @param {object} request - Sanitized cancel payload.
 * @param {object} sender - Socket sender User document.
 * @param {object} targetActor - Resolved target actor.
 * @returns {Promise<{ok: boolean, code?: string, error?: string}>}
 */
async function authorizeCancellationRequest(request, sender, targetActor) {
  if (!SW25_CANCELLATION_MECHANISMS.includes(request.mechanism)) {
    return { ok: false, code: "invalid-mechanism", error: `Unknown cancellation mechanism "${String(request.mechanism)}".` };
  }
  if (!Number.isInteger(request.attemptSuccessValue) || request.attemptSuccessValue < 0) {
    return { ok: false, code: "invalid-request", error: "attemptSuccessValue must be a non-negative integer." };
  }
  if (typeof request.automaticSuccess !== "boolean") {
    return { ok: false, code: "invalid-request", error: "automaticSuccess is required and must be a boolean." };
  }
  const caster = await resolveEffectActor(request.casterUuid);
  if (!caster) return { ok: false, code: "caster-not-found", error: "The Wordbreak caster could not be resolved." };
  if (!requesterOwnsEffectActor(caster, sender)) {
    return { ok: false, code: "not-owner", error: "The requesting user does not own the casting actor." };
  }
  const hasItem = [...(caster.items ?? [])].some(item => request.mechanism === "wordbreak"
    ? isWordbreakFeat(item)
    : request.mechanism === "removal"
      ? sw25CasterHoldsRemovalSpell(caster, request.removalTypes)
      : isDispelMagicSpell(item));
  if (!hasItem) {
    return { ok: false, code: "missing-mechanism-item", error: "The casting actor does not have the required feat or spell." };
  }
  if (!targetActor?.testUserPermission?.(sender, "OBSERVER")) {
    return { ok: false, code: "target-not-visible", error: "The requesting user cannot observe the target actor." };
  }
  return { ok: true };
}

/**
 * Validate and execute one requester operation with GM authority.
 *
 * Validations (in order): intended GM, requestId present, sender is an
 * active connected player (claimed requester === socket sender), operation
 * known, request shape. Only then does the handler execute the operation
 * through the EffectService.
 *
 * @param {object} payload - The relay request.
 * @param {string|null} senderId - Socket sender user id.
 * @returns {Promise<void>}
 */
async function processEffectRequest(payload, senderId) {
  if (typeof payload?.requestId !== "string" || !payload.requestId) {
    notify("warn", "Invalid effect relay request: missing requestId.");
    return;
  }
  const requestId = payload.requestId;

  // Only the designated GM processes the request (same targeting as the MK
  // relay): other GM clients ignore it.
  const requestedGid = typeof payload.gid === "string" && payload.gid ? payload.gid : null;
  if (!requestedGid || requestedGid !== currentUserId()) return;

  // Duplicate protection: reserve the slot immediately so an interleaved
  // duplicate cannot start a second processing cycle; the first cycle will
  // ack the requester.
  const cached = processedEffectRequests.get(requestId);
  if (cached) {
    await emitAck(cached);
    return;
  }
  if (processedEffectRequests.has(requestId)) return;
  processedEffectRequests.set(requestId, null);

  const makeAck = ack => ({ scope: SYSTEM_ID, ...ack, requestId, gid: requestedGid });
  const sender = senderId ? (game?.users?.get?.(senderId) ?? null) : null;
  const requesterId = (typeof payload.requesterId === "string" && payload.requesterId)
    ? payload.requesterId
    : senderId;
  if (!sender || sender.active === false || sender.isGM) {
    await rejectEffectRequest(requestId, requesterId, makeAck({
      action: EFFECT_RELAY_ACK_ACTION,
      requestedBy: requesterId,
      status: "rejected",
      code: "invalid-sender",
      error: "The sender is unknown, inactive, or not a player client."
    }));
    return;
  }
  if (requesterId && senderId && requesterId !== senderId) {
    await rejectEffectRequest(requestId, requesterId, makeAck({
      action: EFFECT_RELAY_ACK_ACTION,
      requestedBy: requesterId,
      status: "rejected",
      code: "invalid-sender",
      error: "The claimed requester does not match the socket sender."
    }));
    return;
  }

  const operation = payload.operation;
  if (!RELAY_OPERATIONS.includes(operation)) {
    await rejectEffectRequest(requestId, requesterId, makeAck({
      action: EFFECT_RELAY_ACK_ACTION,
      requestedBy: requesterId,
      status: "rejected",
      code: "invalid-operation",
      error: `Unknown effect operation "${String(operation)}".`
    }));
    return;
  }
  const request = sanitizeEffectRequest(operation, payload.request);
  if (!request) {
    await rejectEffectRequest(requestId, requesterId, makeAck({
      action: EFFECT_RELAY_ACK_ACTION,
      requestedBy: requesterId,
      status: "rejected",
      code: "invalid-request",
      error: `The ${operation} request carries unusable fields.`
    }));
    return;
  }

  // Ownership authorization (E3-R/D1): the GM resolves the target actor from
  // the UUID (token-scoped UUIDs canonicalize to the base Actor) and checks
  // that the SOCKET SENDER owns it. This is server-side authority: the client
  // checks in configured-effect.mjs/the inspector are only affordances and
  // are never trusted. A rejection performs no write and no local fallback.
  const actor = await resolveEffectActor(request.actorUuid);
  if (!actor) {
    await rejectEffectRequest(requestId, requesterId, makeAck({
      action: EFFECT_RELAY_ACK_ACTION,
      requestedBy: requesterId,
      status: "rejected",
      code: "actor-not-found",
      error: "The actor referenced by the effect request could not be resolved."
    }));
    return;
  }
  if (operation === CANCELLATION_OPERATION) {
    // E5-1: cancel is authorized through the CASTER, not the target owner.
    const authorization = await authorizeCancellationRequest(request, sender, actor);
    if (!authorization.ok) {
      await rejectEffectRequest(requestId, requesterId, makeAck({
        action: EFFECT_RELAY_ACK_ACTION,
        requestedBy: requesterId,
        status: "rejected",
        ...authorization
      }));
      return;
    }
  } else if (!requesterOwnsEffectActor(actor, sender)) {
    await rejectEffectRequest(requestId, requesterId, makeAck({
      action: EFFECT_RELAY_ACK_ACTION,
      requestedBy: requesterId,
      status: "rejected",
      code: "not-owner",
      error: "The requesting user does not own the target actor."
    }));
    return;
  }

  try {
    const result = await executeEffectOperationLocally(operation, request, {
      notify: false,
      actor,
      // A player never receives gmOnly effects, whichever operation it is.
      includeGmOnly: false
    });
    const ack = result.ok
      ? makeAck({
        action: EFFECT_RELAY_ACK_ACTION,
        requestedBy: requesterId,
        status: result.status,
        code: result.code,
        effectId: result.effectId ?? null,
        effectUuid: result.effectUuid ?? null,
        disabled: typeof result.disabled === "boolean" ? result.disabled : null,
        successValue: typeof result.successValue === "number" ? result.successValue : null,
        updated: result.updated ?? null,
        // Bloque 4: the ids the replacement deleted (apply only).
        replacedIds: Array.isArray(result.replacedIds) ? result.replacedIds : null,
        // E5-1: authoritative cancellation result (also null for other ops).
        reason: typeof result.reason === "string" ? result.reason : null,
        removedCount: Number.isInteger(result.removedCount) ? result.removedCount : null,
        failedCount: Number.isInteger(result.failedCount) ? result.failedCount : null,
        effectSuccessValue: typeof result.effectSuccessValue === "number" ? result.effectSuccessValue : null,
        duplicate: result.duplicate === true,
        recovered: Number.isSafeInteger(result.recovered) ? result.recovered : null
      })
      : makeAck({
        action: EFFECT_RELAY_ACK_ACTION,
        requestedBy: requesterId,
        status: "error",
        code: result.code,
        error: result.error,
        // Bloque 4: a pending stacking decision travels back so the requester
        // can decide and re-apply (no embedded dialog in the transport).
        choice: result.code === "choice-required" ? (result.choice ?? null) : null
      });
    processedEffectRequests.set(requestId, ack);
    if (result.ok) {
      notify("info", `Effect ${result.status} for ${requesterId}.`);
    } else {
      notify("warn", `Effect request failed for ${requesterId}: ${result.code}.`);
    }
    await emitAck(ack);
  } catch (error) {
    const ack = makeAck({
      action: EFFECT_RELAY_ACK_ACTION,
      requestedBy: requesterId,
      status: "error",
      code: "relay-failed",
      error: String(error?.message ?? error)
    });
    processedEffectRequests.set(requestId, ack);
    notify("error", `Effect relay processing failed: ${ack.error}`);
    await emitAck(ack);
  }
}

/**
 * Ack arrived at the requester: settle the pending promise. Three validations
 * must hold — the socket sender is a GM, that GM is EXACTLY the designated
 * one for this request (sender id === the `gid` stored with the requestId),
 * and the request is still pending with that id. An ack from any other GM
 * client (valid GM user or not) cannot settle or falsify the request, and an
 * ack for an unknown/settled requestId changes no state.
 * @param {object} ack - The GM ack payload.
 * @param {string|null} senderId - Socket sender id.
 */
function handleEffectAck(ack, senderId) {
  const sender = senderId ? (game?.users?.get?.(senderId) ?? null) : null;
  if (ack?.action !== EFFECT_RELAY_ACK_ACTION || !sender || sender.isGM !== true) {
    console.warn("[SW25 Effect Relay] ignoring unauthenticated or malformed ack");
    return;
  }
  const pending = pendingEffectRequests.get(ack?.requestId);
  if (!pending) return; // unknown or already-settled requestId: no state change
  // Only the DESIGNATED GM for this request may settle it: the sender must
  // match the stored gid, and a carried gid field (if any) must agree.
  const ackGid = typeof ack?.gid === "string" && ack.gid ? ack.gid : senderId;
  if (ackGid !== senderId || pending.gid !== ackGid) {
    console.warn("[SW25 Effect Relay] ignoring ack from a GM other than the designated one");
    return;
  }
  pendingEffectRequests.delete(ack.requestId);
  pending.resolve(normalizeAck(ack));
}

/**
 * Normalize an ack payload into the requester's result contract.
 * @param {object} ack - Raw GM ack.
 * @returns {{ok: boolean, status?: string, code?: string, error?: string, ...}}
 */
function normalizeAck(ack) {
  if (ack?.status === "applied" || ack?.status === "removed" || ack?.status === "toggled"
    || ack?.status === "refreshed" || ack?.status === "updated"
    || ack?.status === "cancelled" || ack?.status === "resisted") {
    return {
      ok: true,
      status: ack.status,
      code: typeof ack.code === "string" ? ack.code : ack.status,
      effectId: typeof ack.effectId === "string" ? ack.effectId : null,
      effectUuid: typeof ack.effectUuid === "string" ? ack.effectUuid : null,
      disabled: typeof ack.disabled === "boolean" ? ack.disabled : null,
      successValue: typeof ack.successValue === "number" ? ack.successValue : null,
      updated: ack.updated ?? null,
      replacedIds: Array.isArray(ack.replacedIds) ? ack.replacedIds : null,
      // E5-1 cancellation result: the client treats these as authoritative.
      reason: typeof ack.reason === "string" ? ack.reason : null,
      removedCount: Number.isInteger(ack.removedCount) ? ack.removedCount : null,
      failedCount: Number.isInteger(ack.failedCount) ? ack.failedCount : null,
      effectSuccessValue: typeof ack.effectSuccessValue === "number" ? ack.effectSuccessValue : null,
      duplicate: ack.duplicate === true,
      recovered: Number.isSafeInteger(ack.recovered) ? ack.recovered : null
    };
  }
  return {
    ok: false,
    code: typeof ack?.code === "string" ? ack.code : "relay-failed",
    error: typeof ack?.error === "string" ? ack.error : "The effect request could not be processed.",
    choice: ack?.choice ?? null
  };
}

function notifyEffectOutcome(conclusion) {
  if (conclusion.ok) {
    notify("info", `Effect operation confirmed (${conclusion.status}).`);
    return;
  }
  if (conclusion.code === "no-gm") {
    notify("warn", "Effect changes require a connected Game Master. The operation was not executed.");
    return;
  }
  notify("error", `Effect request failed (${conclusion.code}): ${conclusion.error}`);
}

/**
 * Single socket entry: dispatches both directions.
 * @param {object} payload - Socket payload.
 * @param {string|null} senderId - Socket sender id.
 */
async function relaySocketHandler(payload, senderId) {
  if (!payload || typeof payload !== "object" || payload.scope !== SYSTEM_ID) return;
  if (payload.action === EFFECT_RELAY_REQUEST_ACTION) {
    await processEffectRequest(payload, senderId);
    return;
  }
  if (payload.action === EFFECT_RELAY_ACK_ACTION) {
    handleEffectAck(payload, senderId);
  }
}

/**
 * Register the relay on this client. Runs on EVERY client: requesters need
 * the ack listener to settle their requests; only GM clients process
 * requests. Wired from sw25.mjs (`Hooks.once("ready", initializeEffectRelay)`)
 * and directly callable in tests.
 * @returns {void}
 */
export function initializeEffectRelay() {
  if (typeof game?.socket?.on === "function") {
    game.socket.on(EFFECT_RELAY_SOCKET, relaySocketHandler);
    console.log("[SW25 Effect Relay] socket listener registered");
  }
  // Event-driven lifecycle: a targeted GM disappearing settles its pending
  // requests with an explicit failure (no queues, no timed retries).
  if (typeof Hooks !== "undefined" && Hooks && typeof Hooks.on === "function") {
    Hooks.on("updateUser", user => {
      if (user?.isGM && user?.active === false) {
        expirePendingEffectRequests("gm-offline", user.id ?? user._id ?? null);
      }
    });
    Hooks.on("deleteUser", user => {
      if (user?.isGM) expirePendingEffectRequests("gm-offline", user.id ?? user._id ?? null);
    });
  }
}
