// Sword World 2.5 - Entity GM relay (Phase 7 Task 6).
//
// Carrier between any client requesting an ENTITY operation (summon creation:
// world Actor + Token + effect writes) and the connected GM: only the
// designated GM client executes the operation, through the registered
// handler. Player clients never write world documents for the system (DEC-36
// spirit); this module only transports the REQUEST and the RESULT between
// clients over the shared system socket.
//
// Transport follows the system's established socket pattern (the effect relay
// in module/effects/effect-relay.mjs, the MK relay in module/knowledge/
// mk-relay.mjs): one shared channel, `game.socket.emit/on` with a
// discriminated `action` field. Two actions:
//   entity-request   player -> GM   (operation + payload + requestId + gid)
//   entity-ack       GM -> player   (processing outcome for the requestId)
//
// Contract of the entry point `requestSw25EntityOperation(operation, request)`:
//   { ok: true, ...handler result }
//   { ok: false, code: "no-gm"|"invalid-request"|"handler-failed", error? }
// The GM-side handler answers with its own vocabulary ({ok, code, ...}), so
// failures are never silent.
//
// Guarantees implemented here:
//   - GM authority: the registered handler runs only on the designated GM
//     client (or locally when the caller IS the GM).
//   - No GM connected: no request is created, no local fallback write, and
//     the player receives an explicit `no-gm` immediately.
//   - Targeting: the payload carries `gid` (the designated GM's user id);
//     only that GM client processes it, so a manipulated payload cannot
//     broadcast to every GM client.
//   - Real confirmation: the requester's promise settles ONLY on the ack of
//     its own requestId (routed by `requesterId === currentUserId()`); no
//     timeout stands in for the ack.
//   - Sanitized transport: only the operation's whitelisted fields travel;
//     the mandatory `casterUuid` anchors every request.
//   - No queues, no automatic retries, no local fallback writes.

const SYSTEM_ID = "sw25-taka";

/** The shared system socket channel (same channel as every system relay). */
export const ENTITY_RELAY_SOCKET = "system.sw25-taka";

/** Requester -> GM action name. */
export const ENTITY_RELAY_REQUEST_ACTION = "entity-request";

/** GM -> requester action name. */
export const ENTITY_RELAY_ACK_ACTION = "entity-ack";

/**
 * Operation table: operation name -> the whitelisted transport fields. The
 * `summon-fairy` handler is registered by module/entities/summon-fairy.mjs
 * (Task 7) through `registerSw25EntityOperationHandler`.
 * @type {ReadonlyMap<string, string[]>}
 */
export const ENTITY_RELAY_OPERATIONS = new Map([
  ["summon-fairy", ["casterUuid", "casterTokenUuid", "sourceUuid", "spellUuid",
    "successValue", "successValueSource", "castId"]]
]);

// �� Handler registry �������������������������������������������������������

const entityOperationHandlers = new Map();

/**
 * Register the GM-side executor for one entity operation (idempotent by
 * assignment; the last registration wins).
 * @param {string} operation - An ENTITY_RELAY_OPERATIONS key.
 * @param {(request: object, meta: {requesterId: string|null, notify: boolean}) =>
 *   Promise<{ok: boolean, ...}>|{ok: boolean, ...}} handler
 */
export function registerSw25EntityOperationHandler(operation, handler) {
  if (typeof operation !== "string" || operation === "" || typeof handler !== "function") return;
  entityOperationHandlers.set(operation, handler);
}

/**
 * The registered executor for one entity operation, or null.
 * @param {string} operation
 * @returns {Function|null}
 */
export function getSw25EntityOperationHandler(operation) {
  return entityOperationHandlers.get(operation) ?? null;
}

// �� Sanitizing �������������������������������������������������������������

/**
 * Whitenlist and shallow-clone one entity request for transport.
 * @param {string} operation - Operation name.
 * @param {object} request - Caller request payload.
 * @returns {object|null} A sanitized request, or null when unusable.
 */
function sanitizeEntityRequest(operation, request) {
  const fields = ENTITY_RELAY_OPERATIONS.get(operation);
  if (!fields || !request || typeof request !== "object" || Array.isArray(request)) return null;
  const sanitized = {};
  for (const field of fields) {
    if (request[field] !== undefined) sanitized[field] = request[field];
  }
  // The caster anchor is mandatory: without it no entity operation has a
  // scene/caster context to execute against.
  if (typeof sanitized.casterUuid !== "string" || sanitized.casterUuid.trim() === "") return null;
  return sanitized;
}

// �� Request ids, access helpers, pending state �����������������������������

function generateEntityRequestId() {
  const random = typeof foundry !== "undefined" && typeof foundry?.utils?.randomID === "function"
    ? foundry.utils.randomID(16)
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `ent-${random}`;
}

function currentUserId() {
  return game?.user?.id ?? game?.user?._id ?? null;
}

function isGmClient() {
  return game?.user?.isGM === true;
}

function notify(kind, message) {
  if (!ui?.notifications) return;
  if (typeof ui.notifications[kind] === "function") ui.notifications[kind](message);
}

/**
 * The active GM client for a requester: the official `game.users.activeGM`
 * accessor when present, else the first `isGM && active` entry.
 * @returns {{available: boolean, gid: string|null}}
 */
function connectedGm() {
  if (isGmClient()) return { available: true, gid: currentUserId() };
  const accessor = game?.users?.activeGM ?? null;
  if (accessor && accessor.active !== false) {
    return { available: true, gid: accessor.id ?? accessor._id ?? null };
  }
  const users = game?.users;
  const list = Array.isArray(users)
    ? users
    : (typeof users?.contents === "object" && users.contents !== null ? users.contents : []);
  for (const user of list) {
    if (user?.isGM === true && user?.active !== false) {
      return { available: true, gid: user.id ?? user._id ?? null };
    }
  }
  return { available: false, gid: null };
}

// requestId -> { gid, resolve } awaiting the GM ack (requester clients).
const pendingEntityRequests = new Map();

/**
 * Snapshot of the requester-side pending entity requests (diagnosis).
 * @returns {Array<{requestId: string, gid: string|null, operation: string}>}
 */
export function listPendingEntityRequests() {
  return [...pendingEntityRequests.entries()].map(([requestId, entry]) => ({
    requestId,
    gid: entry.gid ?? null,
    operation: entry.operation ?? null
  }));
}

// �� Requester side ���������������������������������������������������������

/**
 * Request an entity operation through the connected GM. The promise settles
 * ONLY on the matching GM ack: never by timeout, never through a local
 * fallback write. Rejects fast with `no-gm` when no GM is connected - no
 * pending request, no local write, no deferred work.
 *
 * On a GM client the handler executes locally (the GM holds direct
 * authority; nothing to transport).
 *
 * @param {string} operation - An ENTITY_RELAY_OPERATIONS key.
 * @param {object} request - Operation payload (whitelisted fields only).
 * @param {object} [options] { notify?: boolean }
 * @returns {Promise<{ok: boolean, code?: string, ...}>}
 */
export async function requestSw25EntityOperation(operation, request, { notify: notifyEnabled = false } = {}) {
  const handler = getSw25EntityOperationHandler(operation);
  if (!ENTITY_RELAY_OPERATIONS.has(operation) || !handler) {
    return { ok: false, code: "invalid-request", error: `Unknown entity operation "${String(operation)}".` };
  }
  const sanitized = sanitizeEntityRequest(operation, request);
  if (!sanitized) {
    return { ok: false, code: "invalid-request", error: `The ${operation} request carries unusable fields (a non-blank casterUuid is mandatory).` };
  }

  // GM clients execute locally: direct authority, same result contract.
  if (isGmClient()) {
    try {
      return await handler(sanitized, { requesterId: currentUserId(), notify: notifyEnabled });
    } catch (error) {
      return { ok: false, code: "handler-failed", error: String(error?.message ?? error) };
    }
  }

  // No active GM: explicit immediate rejection - no pending request, no
  // local write, no timing retry.
  const { available, gid } = connectedGm();
  if (!available || !gid) {
    if (notifyEnabled) {
      notify("warn", "Entity operations require a connected Game Master. The operation was not executed.");
    }
    return { ok: false, code: "no-gm", error: "Entity operations require a connected Game Master." };
  }

  const requestId = generateEntityRequestId();
  let resolvePending;
  const promise = new Promise(resolve => { resolvePending = resolve; });
  pendingEntityRequests.set(requestId, { gid, resolve: resolvePending, operation });

  try {
    await game.socket.emit(ENTITY_RELAY_SOCKET, {
      scope: SYSTEM_ID,
      action: ENTITY_RELAY_REQUEST_ACTION,
      requestId,
      gid,
      requesterId: currentUserId(),
      operation,
      request: sanitized
    });
  } catch (error) {
    pendingEntityRequests.delete(requestId);
    if (notifyEnabled) notify("error", `Entity request failed: ${String(error?.message ?? error)}`);
    return { ok: false, code: "relay-failed", error: String(error?.message ?? error) };
  }

  return promise;
}

// �� GM side ����������������������������������������������������������������

async function emitAck(ack) {
  try {
    await game.socket.emit(ENTITY_RELAY_SOCKET, ack);
  } catch (error) {
    console.error("[SW25 Entity Relay] could not emit ack", error);
  }
}

/**
 * Execute one entity request with GM authority and ack the requester.
 * @param {object} payload - The relay request (validated by the caller).
 */
async function processEntityRequest(payload, senderId) {
  const requesterId = (typeof payload.requesterId === "string" && payload.requesterId)
    ? payload.requesterId
    : senderId;
  const request = sanitizeEntityRequest(payload.operation, payload.request);
  let result;
  const handler = request ? getSw25EntityOperationHandler(payload.operation) : null;
  if (!request || !handler) {
    result = { ok: false, code: "invalid-request", error: `The ${String(payload.operation)} request carries unusable fields.` };
  } else {
    try {
      result = await handler(request, { requesterId, notify: false });
      if (!result || typeof result !== "object") {
        result = { ok: false, code: "handler-failed", error: "The entity handler returned no result." };
      }
    } catch (error) {
      result = { ok: false, code: "handler-failed", error: String(error?.message ?? error) };
    }
  }
  await emitAck({
    scope: SYSTEM_ID,
    action: ENTITY_RELAY_ACK_ACTION,
    requestId: payload.requestId,
    requesterId,
    gid: payload.gid,
    ...result
  });
}

/**
 * The shared-socket listener: route requests to the designated GM and acks
 * to the waiting requester. Everything else is ignored.
 * @param {object} payload - The socket message.
 * @param {string|null} [senderId] - The socket sender's user id.
 * @returns {Promise<void>}
 */
async function handleEntitySocketMessage(payload, senderId) {
  if (!payload || typeof payload !== "object" || payload.scope !== SYSTEM_ID) return;
  if (payload.action === ENTITY_RELAY_REQUEST_ACTION) {
    // Only the designated GM processes the request: other GM clients and
    // player clients ignore it.
    const requestedGid = typeof payload.gid === "string" && payload.gid ? payload.gid : null;
    if (!isGmClient() || !requestedGid || requestedGid !== currentUserId()) return;
    if (typeof payload.requestId !== "string" || payload.requestId === "") return;
    await processEntityRequest(payload, senderId ?? null);
    return;
  }
  if (payload.action === ENTITY_RELAY_ACK_ACTION) {
    // The requester consumes its own acks by requestId.
    if (payload.requesterId !== undefined && payload.requesterId !== currentUserId()) return;
    const entry = pendingEntityRequests.get(payload.requestId);
    if (!entry) return;
    pendingEntityRequests.delete(payload.requestId);
    const { resolve } = entry;
    const { scope: _scope, action: _action, requestId: _requestId, requesterId: _requesterId, ...result } = payload;
    resolve(result);
  }
}

let entityRelayInitialized = false;

/**
 * Register the shared-socket listener (once; idempotent). Called from
 * sw25.mjs on ready beside the effect relay.
 * @returns {void}
 */
export function initializeEntityRelay() {
  if (entityRelayInitialized) return;
  entityRelayInitialized = true;
  game?.socket?.on?.(ENTITY_RELAY_SOCKET, (payload, senderId) => {
    void handleEntitySocketMessage(payload, senderId).catch(error => {
      console.error("[SW25 Entity Relay] listener failure", error);
    });
  });
}
