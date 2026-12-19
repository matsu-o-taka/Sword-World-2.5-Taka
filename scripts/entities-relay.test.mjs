// Sword World 2.5 - entity relay suite (Phase 7 Task 6).
//
// Player->GM transport for entity operations (world Actor/Token creation and
// effect writes need GM authority) over the shared system socket
// `system.sw25-taka` with the established request/ack actions, mirroring
// module/effects/effect-relay.mjs:
//   - operations live in a whitelist table (`summon-fairy` first) whose
//     sanitizer shallow-clones only the whitelisted fields (mandatory
//     non-blank `casterUuid`);
//   - a handler registry maps operation -> executor (registered by
//     summon-fairy.mjs in Task 7);
//   - GM clients execute locally; players need an ACTIVE GM client - none
//     rejects fast with `no-gm` (no pending entry, NO local fallback);
//   - the request is targeted at one GM (`gid`); the promise settles ONLY on
//     the matching `entity-ack`; the GM listener is idempotent.
//
// Harness: globalThis.game stub with a recording socket, per effects-relay.

import assert from "node:assert/strict";

const socketListeners = new Map();
const emitted = [];

globalThis.game = {
  user: { id: "player-1", isGM: false },
  users: {
    activeGM: { id: "gm-1", active: true, isGM: true },
    get: id => (id === "gm-1" ? { id: "gm-1", active: true, isGM: true } : null)
  },
  socket: {
    on(name, listener) {
      const list = socketListeners.get(name) ?? [];
      list.push(listener);
      socketListeners.set(name, list);
    },
    async emit(name, payload) { emitted.push({ name, payload }); }
  }
};
globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
globalThis.Hooks = { on() {}, once() {}, call() {} };

const relay = await import("../module/entities/entity-relay.mjs");
const {
  ENTITY_RELAY_SOCKET,
  ENTITY_RELAY_REQUEST_ACTION,
  ENTITY_RELAY_ACK_ACTION,
  ENTITY_RELAY_OPERATIONS,
  registerSw25EntityOperationHandler,
  getSw25EntityOperationHandler,
  requestSw25EntityOperation,
  initializeEntityRelay,
  listPendingEntityRequests
} = relay;

function socketEmissions() {
  return emitted.filter(e => e.name === ENTITY_RELAY_SOCKET);
}

// The socket listener is registered up front (production registers at ready):
// the acks simulated below must reach the requester-side pending map.
initializeEntityRelay();

async function ackFromGm(payload) {
  for (const listener of socketListeners.get(ENTITY_RELAY_SOCKET) ?? []) {
    await listener(payload, "gm-1");
  }
}

// �� 0. Constants + whitelist table �����������������������������������������

{
  assert.equal(ENTITY_RELAY_SOCKET, "system.sw25-taka");
  assert.equal(ENTITY_RELAY_REQUEST_ACTION, "entity-request");
  assert.equal(ENTITY_RELAY_ACK_ACTION, "entity-ack");
  assert.deepEqual([...ENTITY_RELAY_OPERATIONS.keys()], ["summon-fairy"]);
  assert.deepEqual(ENTITY_RELAY_OPERATIONS.get("summon-fairy"),
    ["casterUuid", "casterTokenUuid", "sourceUuid", "spellUuid", "successValue", "successValueSource", "castId"]);
  console.log("  constants: shared socket, request/ack actions, summon-fairy whitelist");
}

// �� 1. Sanitize: whitelist + mandatory casterUuid ��������������������������

{
  const handler = async () => ({ ok: true, marker: true });
  registerSw25EntityOperationHandler("summon-fairy", handler);
  assert.equal(getSw25EntityOperationHandler("summon-fairy"), handler);

  // GM client path (flip the stub to GM) with extra hostile fields.
  globalThis.game.user = { id: "gm-1", isGM: true };
  const seen = [];
  registerSw25EntityOperationHandler("summon-fairy", async (request, meta) => {
    seen.push({ request, meta });
    return { ok: true, effectId: "ef-1" };
  });
  const result = await requestSw25EntityOperation("summon-fairy", {
    casterUuid: "Actor.c1",
    sourceUuid: "Compendium.x.y.Actor.z",
    evilField: "drop-me",
    successValue: 12
  }, { notify: false });
  assert.deepEqual(result, { ok: true, effectId: "ef-1" }, "the handler result returns as-is");
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].request, {
    casterUuid: "Actor.c1",
    sourceUuid: "Compendium.x.y.Actor.z",
    successValue: 12
  }, "only whitelisted fields reach the handler");
  assert.deepEqual(seen[0].meta, { requesterId: "gm-1", notify: false });
  assert.equal(socketEmissions().length, 0, "the GM local path never emits");

  // Unregistered operation.
  const unknown = await requestSw25EntityOperation("summon-troll", { casterUuid: "Actor.c1" });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, "invalid-request");
  assert.ok(unknown.error.length > 0);

  // Missing casterUuid.
  const missing = await requestSw25EntityOperation("summon-fairy", { sourceUuid: "Actor.x" });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "invalid-request");
  assert.equal(seen.length, 1, "the handler never ran for invalid requests");

  // Handler throwing -> handler-failed, never a throw.
  registerSw25EntityOperationHandler("summon-fairy", async () => { throw new Error("boom"); });
  const failed = await requestSw25EntityOperation("summon-fairy", { casterUuid: "Actor.c1" });
  assert.equal(failed.ok, false);
  assert.equal(failed.code, "handler-failed");
  console.log("  GM local: sanitized request + meta, as-is result, invalid-request and handler-failed paths");
}

// �� 2. Player with an active GM: targeted request + matching ack settles ��

{
  globalThis.game.user = { id: "player-1", isGM: false };
  let handlerRuns = 0;
  registerSw25EntityOperationHandler("summon-fairy", async () => { handlerRuns += 1; return { ok: true }; });

  const pending = requestSw25EntityOperation("summon-fairy", {
    casterUuid: "Actor.c1",
    casterTokenUuid: "Scene.s.Token.t",
    sourceUuid: "Actor.source",
    spellUuid: "Actor.c1.Item.sp",
    successValue: 9,
    successValueSource: "fixed",
    castId: "cast-1",
    hostile: "stripped"
  }, { notify: false });

  // Let the emit microtasks run.
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(handlerRuns, 0, "the player never executes the handler locally");
  const emissions = socketEmissions();
  assert.equal(emissions.length, 1, "exactly one socket emission");
  const payload = emissions[0].payload;
  assert.equal(payload.scope, "sw25-taka");
  assert.equal(payload.action, ENTITY_RELAY_REQUEST_ACTION);
  assert.equal(payload.gid, "gm-1", "the request targets the active GM's id");
  assert.equal(payload.requesterId, "player-1");
  assert.equal(payload.operation, "summon-fairy");
  assert.equal(typeof payload.requestId, "string");
  assert.ok(payload.requestId.length > 0);
  assert.deepEqual(payload.request, {
    casterUuid: "Actor.c1",
    casterTokenUuid: "Scene.s.Token.t",
    sourceUuid: "Actor.source",
    spellUuid: "Actor.c1.Item.sp",
    successValue: 9,
    successValueSource: "fixed",
    castId: "cast-1"
  }, "whitelisted fields only travel");

  // A foreign ack is ignored; the matching ack settles with the GM result.
  await ackFromGm({ scope: "sw25-taka", action: ENTITY_RELAY_ACK_ACTION, requestId: "other-request", requesterId: "player-1", ok: true, code: "wrong" });
  assert.equal(listPendingEntityRequests().length, 1, "a foreign requestId does not settle the promise");
  await ackFromGm({
    scope: "sw25-taka",
    action: ENTITY_RELAY_ACK_ACTION,
    requestId: payload.requestId,
    requesterId: "player-1",
    ok: true,
    effectId: "ef-9"
  });
  const settled = await pending;
  assert.equal(settled.ok, true);
  assert.equal(settled.effectId, "ef-9");
  assert.equal(listPendingEntityRequests().length, 0, "the pending entry is consumed");
  console.log("  player path: one targeted request, whitelisted fields, only the matching ack settles");
}

// �� 3. Player with NO active GM: fast no-gm, no emission, no handler �������

{
  globalThis.game.users = { activeGM: null };
  let handlerRuns = 0;
  registerSw25EntityOperationHandler("summon-fairy", async () => { handlerRuns += 1; return { ok: true }; });
  const before = socketEmissions().length;
  const result = await requestSw25EntityOperation("summon-fairy", { casterUuid: "Actor.c1" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "no-gm");
  assert.equal(socketEmissions().length, before, "no socket emission");
  assert.equal(handlerRuns, 0, "no local fallback");
  assert.equal(listPendingEntityRequests().length, 0, "no pending entry");
  console.log("  no-gm: immediate explicit rejection, nothing emitted, no local write");
}

// �� 4. GM listener: gid targeting, handler execution, ack emission ���������

{
  globalThis.game.user = { id: "gm-1", isGM: true };
  initializeEntityRelay();
  initializeEntityRelay(); // idempotent
  const listeners = socketListeners.get(ENTITY_RELAY_SOCKET) ?? [];
  assert.equal(listeners.length, 1, "initializing twice registers the listener once");

  const seen = [];
  registerSw25EntityOperationHandler("summon-fairy", async (request, meta) => {
    seen.push({ request, meta });
    return { ok: true, actorId: "a1" };
  });

  // Request for THIS gm: handler runs, ack emitted for the requester.
  await ackRequestHelpers(ENTITY_RELAY_SOCKET, {
    scope: "sw25-taka",
    action: ENTITY_RELAY_REQUEST_ACTION,
    requestId: "req-1",
    gid: "gm-1",
    requesterId: "player-2",
    operation: "summon-fairy",
    request: { casterUuid: "Actor.c2", evil: 1 }
  });
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].request, { casterUuid: "Actor.c2" }, "sanitized on the GM side too");
  assert.deepEqual(seen[0].meta, { requesterId: "player-2", notify: false });
  const acks = socketEmissions().filter(e => e.payload.action === ENTITY_RELAY_ACK_ACTION);
  const ack = acks.find(e => e.payload.requestId === "req-1");
  assert.ok(ack, "an ack was emitted for the request");
  assert.equal(ack.payload.requesterId, "player-2");
  assert.equal(ack.payload.ok, true);
  assert.equal(ack.payload.actorId, "a1");

  // Request for ANOTHER gid: ignored entirely.
  const before = socketEmissions().length;
  await ackRequestHelpers(ENTITY_RELAY_SOCKET, {
    scope: "sw25-taka",
    action: ENTITY_RELAY_REQUEST_ACTION,
    requestId: "req-2",
    gid: "gm-other",
    requesterId: "player-2",
    operation: "summon-fairy",
    request: { casterUuid: "Actor.c2" }
  });
  assert.equal(socketEmissions().length, before, "another GM's request is ignored");
  assert.equal(seen.length, 1);

  // Foreign action: ignored.
  await ackRequestHelpers(ENTITY_RELAY_SOCKET, { scope: "sw25-taka", action: "effect-request", requestId: "req-3" });
  assert.equal(seen.length, 1, "foreign actions never reach the entity handler");

  // Handler failing on the GM side acks a handler-failed result.
  registerSw25EntityOperationHandler("summon-fairy", async () => { throw new Error("late boom"); });
  await ackRequestHelpers(ENTITY_RELAY_SOCKET, {
    scope: "sw25-taka",
    action: ENTITY_RELAY_REQUEST_ACTION,
    requestId: "req-4",
    gid: "gm-1",
    requesterId: "player-2",
    operation: "summon-fairy",
    request: { casterUuid: "Actor.c2" }
  });
  const failedAck = socketEmissions().filter(e => e.payload.action === ENTITY_RELAY_ACK_ACTION && e.payload.requestId === "req-4");
  assert.equal(failedAck.length, 1);
  assert.equal(failedAck[0].payload.ok, false);
  assert.equal(failedAck[0].payload.code, "handler-failed");
  assert.equal(failedAck[0].payload.requesterId, "player-2");
  console.log("  GM listener: gid-targeted, sanitized, ack routed by requesterId; foreign traffic ignored");

  async function ackRequestHelpers(socketName, payload) {
    for (const listener of socketListeners.get(socketName) ?? []) {
      await listener(payload, "player-2");
    }
  }
}

console.log("entities-relay.test.mjs: OK - entity relay transport, registry, GM-local and no-gm paths assertions passed.");
