// Sword World 2.5 - movement restriction enforcement suite (Phase 5
// enforcement, Task 6).
//
// Wires the MOVE path of module/effects/restrictions.mjs (Task 2 query
// service) + module/effects/restriction-notices.mjs (Task 3 notices) into the
// Foundry v14 `preMoveToken` gate (module/effects/movement-restrictions.mjs):
//   - `immobile` (asleep/unconscious/paralyzed through the condition table, or
//     a stored move payload) hard-blocks every movement; a GM may override and
//     the ORIGINAL destination is re-issued with the `sw25RestrictionReissue`
//     guard option (which always passes the gate — no infinite hook loop).
//   - `limited` converts `moveLimitMeters` to pixels through the scene grid
//     and allows paths within budget (boundary inclusive); over budget a
//     non-GM is clamped to the truncated endpoint, a GM may override to the
//     full destination.
//
// VERIFIED Foundry v14 movement semantics (shipped client source
// FoundryPortable/App/resources/app/public/scripts/foundry.mjs — TokenDocument
// movement preparation ~L63525-63847 and Hooks.call ~L26825): the hook is
// called SYNCHRONOUSLY (an async handler returns a truthy Promise and could
// never reject), the movement operation carries `origin` (the token's current
// position) plus `passed.waypoints` / `pending.waypoints` that do NOT include
// the origin, and is sealed/frozen except `autoRotate`/`showRuler`. The gate is
// therefore a SYNCHRONOUS decision (return false) with the async notice +
// override + re-issue work running as a detached follow-up; these tests flush
// microtasks to observe it. The handler also accepts a flat
// `movement.waypoints` fallback shape for direct calls (the simplified shape
// the task brief's cases are written against).
//
// Scope: the pure movement math (meters→px, polyline length, boundary-
// inclusive truncation) and the handler decisions. No cast/attack/feat
// enforcement (Tasks 4-5) and no notice internals (Task 3 suite) belong here.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const { sw25MetersToPx, sw25PathLengthPx, sw25TruncatePathPx } = await import("../module/effects/movement-math.mjs");
const {
  sw25PreMoveTokenHandler,
  registerSw25MovementRestrictions,
  __setSw25MovementNoticeEnvForTests,
  __resetSw25MovementNoticeEnvForTests
} = await import("../module/effects/movement-restrictions.mjs");

// ── Mock helpers ─────────────────────────────────────────────────────────────

// The test env replaces the live Foundry reads the handler cannot take per
// call (Foundry fixes the preMoveToken signature). All fakes resolve
// synchronously, so a fixed run of microtask ticks deterministically flushes
// every detached follow-up (no timers are involved: now() is injected).
const flushFollowUps = async () => {
  for (let i = 0; i < 64; i++) await Promise.resolve();
};

// Monotonic injected clock (the notices module throttles identical notices
// within a 5000 ms window; unique actor ids already avoid collisions, the
// advancing clock makes that independent of the throttle log's state).
let clockMs = 1_000_000;

function makeEnv({ isGM = false, confirmed = false, grid } = {}) {
  const calls = { notify: [], chat: [], dialogs: [] };
  const env = {
    notify: message => { calls.notify.push(message); },
    createChatMessage: async data => {
      calls.chat.push(data);
      return { id: `msg-${calls.chat.length}`, ...data };
    },
    isGM: () => isGM,
    dialogConfirm: async options => {
      calls.dialogs.push(options);
      return confirmed;
    },
    now: () => (clockMs += 1000),
    userId: "acting-user",
    users: [{ id: "gm-user", isGM: true, active: true }],
    grid: grid ?? (() => ({ distance: 5, sizePx: 100 }))
  };
  return { env, calls };
}

let nextStubId = 1;
const uniq = prefix => `${prefix}-${nextStubId++}`;

// Asleep actor: the condition table's full cannot-act bundle includes
// move {mode: "immobile"} (the restrictions-service.test.mjs stub shape).
function asleepActor() {
  const id = uniq("actor");
  return {
    id,
    name: `Sleeper ${id}`,
    effects: [{ id: uniq("ef"), name: "Sleep Cloud", system: { condition: "asleep" } }]
  };
}

// Limited-move payload actor (4 m default — the brief's example budget).
function limitedActor(moveLimitMeters = 4) {
  const id = uniq("actor");
  return {
    id,
    name: `Bound ${id}`,
    effects: [{
      id: uniq("ef"),
      name: "Bind Operation",
      system: { restriction: { facet: "move", mode: "limited", moveLimitMeters } }
    }]
  };
}

// Berserk actor: spellcast-only restriction, NO move facet.
function berserkActor() {
  const id = uniq("actor");
  return {
    id,
    name: `Berserker ${id}`,
    effects: [{ id: uniq("ef"), name: "Berserk", system: { condition: "berserk" } }]
  };
}

// Fake TokenDocument: the handler's surface is { actor, x, y, update }.
function tokenDoc(actor, { x = 0, y = 0 } = {}) {
  const updates = [];
  const doc = {
    actor,
    x,
    y,
    update: async (data, options) => {
      updates.push({ data, options });
      return { ok: true };
    }
  };
  doc.updates = updates;
  return doc;
}

// The simplified movement shape the task brief's cases are written against.
const flatMove = waypoints => ({ waypoints });

// The REAL v14 TokenPreMovementOperation shape (verified: origin + passed /
// pending waypoint sections + destination, no flat waypoint list).
function realMove({ origin = { x: 0, y: 0 }, passed = [], pending = [], destination = null } = {}) {
  return {
    origin,
    destination,
    passed: { waypoints: passed },
    pending: { waypoints: pending }
  };
}

// ── 1-5. Pure movement math ──────────────────────────────────────────────────

{
  // 1. Meters → pixels through the scene grid: 4 m at 5 m per 100 px square.
  assert.equal(sw25MetersToPx(4, 5, 100), 80, "sw25MetersToPx(4, 5, 100) is 80 px");

  // 2. Straight path length.
  assert.equal(sw25PathLengthPx([{ x: 0, y: 0 }, { x: 100, y: 0 }]), 100, "straight path length");

  // 3. Two-segment polyline (3-4-5 first segment): 50 + 50 = 100.
  const bent = [{ x: 0, y: 0 }, { x: 30, y: 40 }, { x: 30, y: 90 }];
  assert.equal(sw25PathLengthPx(bent), 100, "two-segment polyline length");

  // 4. Boundary inclusive: a path of exactly maxPx is NOT truncated.
  const boundary = sw25TruncatePathPx(bent, 100);
  assert.equal(boundary.truncated, false, "an exactly-fitting path is not truncated");
  assert.deepEqual(boundary.points, bent, "an exactly-fitting path keeps its points unchanged");

  // 5. Over budget, single segment: endpoint at the exact remaining fraction.
  assert.deepEqual(
    sw25TruncatePathPx([{ x: 0, y: 0 }, { x: 100, y: 0 }], 25),
    { points: [{ x: 0, y: 0 }, { x: 25, y: 0 }], truncated: true },
    "single-segment truncation stops at the exact fraction"
  );

  // Extra 5a. Over budget across two segments: fully-affordable waypoints are
  // kept, the endpoint sits at the remaining fraction of the next segment.
  assert.deepEqual(
    sw25TruncatePathPx(bent, 60),
    { points: [{ x: 0, y: 0 }, { x: 30, y: 40 }, { x: 30, y: 50 }], truncated: true },
    "multi-segment truncation keeps affordable waypoints and fractions the last one"
  );

  // Extra 5b. Degenerate inputs never throw: a single-point path and a
  // non-finite budget (the handler never produces one, the math tolerates it).
  assert.deepEqual(sw25TruncatePathPx([{ x: 7, y: 9 }], 25), { points: [{ x: 7, y: 9 }], truncated: false });
  assert.equal(sw25PathLengthPx([]), 0);

  console.log("1-5. movement math: meters→px, polyline length, boundary-inclusive truncation");
}

// ── 6. Immobile, non-GM: rejected, no update, block notice once ──────────────

{
  const { env, calls } = makeEnv({ isGM: false });
  __setSw25MovementNoticeEnvForTests(env);
  const token = tokenDoc(asleepActor(), { x: 0, y: 0 });

  const result = sw25PreMoveTokenHandler(token, flatMove([{ x: 100, y: 0 }]), {});
  assert.equal(result, false, "the immobile movement is rejected");
  await flushFollowUps();

  assert.equal(token.updates.length, 0, "a non-GM immobile move is never re-issued");
  assert.equal(calls.chat.length, 1, "exactly one block chat card");
  assert.ok(calls.chat[0].content.includes("cannot move"), "the card names the blocked action");
  assert.ok(calls.chat[0].whisper.includes("acting-user"), "the card is whispered to the acting user");
  assert.equal(calls.notify.length, 1, "exactly one warn toast");
  assert.equal(calls.dialogs.length, 0, "a non-GM is never asked to override");
  __resetSw25MovementNoticeEnvForTests();
  console.log("6. immobile non-GM: rejected, no update, one block notice, no override dialog");
}

// ── 7. Immobile, GM + override confirmed: re-issue ORIGINAL destination ──────

{
  const { env, calls } = makeEnv({ isGM: true, confirmed: true });
  __setSw25MovementNoticeEnvForTests(env);
  const token = tokenDoc(asleepActor(), { x: 0, y: 0 });

  const result = sw25PreMoveTokenHandler(token, flatMove([{ x: 100, y: 0 }]), {});
  assert.equal(result, false, "the hook still rejects the original workflow");
  await flushFollowUps();

  assert.equal(token.updates.length, 1, "the confirmed override re-issues exactly once");
  assert.deepEqual(token.updates[0].data, { x: 100, y: 0 }, "the ORIGINAL last waypoint is re-issued");
  assert.deepEqual(token.updates[0].options, { sw25RestrictionReissue: true }, "the re-issue carries the guard option");
  assert.equal(calls.dialogs.length, 1, "the GM was asked once");
  assert.equal(calls.chat.length, 2, "block whisper + public override note");
  assert.equal(calls.chat[1].whisper, undefined, "the override note is PUBLIC (never whispered)");
  assert.ok(calls.chat[1].content.includes("GM override"), "the override note is the public GM note");
  __resetSw25MovementNoticeEnvForTests();
  console.log("7. immobile GM + confirmed override: rejected, re-issue of the original destination with the guard option, public note");
}

// ── 8. Immobile, GM + override rejected: rejected, no update ─────────────────

{
  const { env, calls } = makeEnv({ isGM: true, confirmed: false });
  __setSw25MovementNoticeEnvForTests(env);
  const token = tokenDoc(asleepActor(), { x: 0, y: 0 });

  assert.equal(sw25PreMoveTokenHandler(token, flatMove([{ x: 100, y: 0 }]), {}), false);
  await flushFollowUps();

  assert.equal(token.updates.length, 0, "a rejected override never re-issues");
  assert.equal(calls.chat.length, 1, "only the block notice (no override note)");
  assert.equal(calls.dialogs.length, 1, "the GM was asked");
  __resetSw25MovementNoticeEnvForTests();
  console.log("8. immobile GM + rejected override: rejected, no update, no override note");
}

// ── 9. Limited within budget: allowed, silent ────────────────────────────────

{
  const { env, calls } = makeEnv({});
  __setSw25MovementNoticeEnvForTests(env);
  const token = tokenDoc(limitedActor(4), { x: 0, y: 0 }); // budget 4 m = 80 px

  const result = sw25PreMoveTokenHandler(token, flatMove([{ x: 80, y: 0 }]), {});
  assert.equal(result, undefined, "a path of exactly the budget is allowed (boundary inclusive)");
  await flushFollowUps();

  assert.equal(token.updates.length, 0, "an allowed movement is never re-issued");
  assert.equal(calls.chat.length, 0, "no notice within budget");
  assert.equal(calls.notify.length, 0, "no toast within budget");
  __resetSw25MovementNoticeEnvForTests();
  console.log("9. limited within budget (boundary inclusive): allowed, no update, no notices");
}

// ── 10. Limited over budget, non-GM: clamp re-issue + clamp notice ───────────

{
  const { env, calls } = makeEnv({ isGM: false });
  __setSw25MovementNoticeEnvForTests(env);
  const token = tokenDoc(limitedActor(4), { x: 0, y: 0 }); // budget 80 px

  const result = sw25PreMoveTokenHandler(token, flatMove([{ x: 100, y: 0 }]), {});
  assert.equal(result, false, "the over-budget movement is rejected");
  await flushFollowUps();

  assert.equal(token.updates.length, 1, "the clamp re-issues exactly once");
  assert.deepEqual(token.updates[0].data, { x: 80, y: 0 }, "the truncated endpoint is re-issued");
  assert.deepEqual(token.updates[0].options, { sw25RestrictionReissue: true }, "the clamp re-issue carries the guard option");
  assert.equal(calls.chat.length, 1, "one clamp notice");
  assert.ok(calls.chat[0].content.includes("move (clamped to 4 m)"), "the clamp notice names the clamped action");
  assert.equal(calls.dialogs.length, 0, "a non-GM is never asked to override");
  __resetSw25MovementNoticeEnvForTests();
  console.log("10. limited over budget non-GM: rejected, truncated endpoint re-issued with the guard option, clamp notice");
}

// ── 10b. Clamp notice survives a rejected re-issue update (final-review M2) ──
//
// Anti-goal: "a block that shows nothing". If the clamp's re-issue update
// throws, the detached follow-up logs the error — the clamp notice must have
// been posted BEFORE the update, so the block stays visible on that path too.

{
  const { env, calls } = makeEnv({ isGM: false });
  __setSw25MovementNoticeEnvForTests(env);
  const token = tokenDoc(limitedActor(4), { x: 0, y: 0 }); // budget 80 px
  token.update = async () => { throw new Error("update rejected"); };

  const result = sw25PreMoveTokenHandler(token, flatMove([{ x: 100, y: 0 }]), {});
  assert.equal(result, false, "the over-budget movement is still rejected");
  await flushFollowUps();

  assert.equal(calls.chat.length, 1, "the clamp notice posts even when the re-issue update rejects");
  assert.ok(calls.chat[0].content.includes("move (clamped to 4 m)"), "the notice names the clamped action");
  assert.equal(calls.notify.length, 1, "the warn toast fires too");
  __resetSw25MovementNoticeEnvForTests();
  console.log("10b. clamp notice durability: the notice posts even when the re-issue update rejects");
}

// ── 11. Guard option: always allowed, no service call, no notices ────────────

{
  // The service reads its setting through game.settings.get; counting those
  // reads observes whether the service was consulted at all.
  const reads = [];
  globalThis.game = {
    settings: {
      get: function (namespace, key) {
        reads.push({ thisArg: this, namespace, key });
        return true;
      }
    }
  };
  const { env, calls } = makeEnv({ isGM: false });
  __setSw25MovementNoticeEnvForTests(env);
  const token = tokenDoc(asleepActor(), { x: 0, y: 0 });

  // Control: without the guard the service runs (one settings read) and blocks.
  assert.equal(sw25PreMoveTokenHandler(token, flatMove([{ x: 10, y: 0 }]), {}), false, "control: immobile blocks");
  assert.equal(reads.length, 1, "control: the service (and its setting read) ran");
  await flushFollowUps();

  // Guarded: allowed immediately — even for an immobile actor.
  const guarded = sw25PreMoveTokenHandler(token, flatMove([{ x: 10, y: 0 }]), { sw25RestrictionReissue: true });
  assert.equal(guarded, undefined, "the guard option allows the re-issued update");
  assert.equal(reads.length, 1, "the guard option skips the service entirely");
  assert.equal(token.updates.length, 0, "the guarded call re-issues nothing of its own");
  assert.equal(calls.chat.length, 1, "no notice from the guarded call");
  assert.equal(calls.notify.length, 1, "no toast from the guarded call");
  __resetSw25MovementNoticeEnvForTests();
  delete globalThis.game;
  console.log("11. sw25RestrictionReissue guard: allowed immediately, no service call, no notices (immobile actor)");
}

// ── 12. No actor / no move facet: allowed ────────────────────────────────────

{
  const { env, calls } = makeEnv({});
  __setSw25MovementNoticeEnvForTests(env);

  const unassigned = tokenDoc(null, { x: 0, y: 0 });
  assert.equal(sw25PreMoveTokenHandler(unassigned, flatMove([{ x: 100, y: 0 }]), {}), undefined, "no actor → allow");
  assert.equal(unassigned.updates.length, 0);

  const berserk = tokenDoc(berserkActor(), { x: 0, y: 0 });
  assert.equal(sw25PreMoveTokenHandler(berserk, flatMove([{ x: 100, y: 0 }]), {}), undefined, "no move facet → allow");
  assert.equal(berserk.updates.length, 0);
  await flushFollowUps();

  assert.equal(calls.chat.length, 0, "no notices for unrestricted movers");
  assert.equal(calls.notify.length, 0, "no toasts for unrestricted movers");
  __resetSw25MovementNoticeEnvForTests();
  console.log("12. no actor / no move facet (berserk fights and moves): allowed, silent");
}

// ── 13. Setting OFF (bound-style stub): immobile actor allowed ───────────────

{
  const reads = [];
  globalThis.game = {
    settings: {
      get: function (namespace, key) {
        reads.push({ thisArg: this, namespace, key });
        return key === "enforceActionRestrictions" ? false : undefined;
      }
    }
  };
  const { env, calls } = makeEnv({});
  __setSw25MovementNoticeEnvForTests(env);
  const token = tokenDoc(asleepActor(), { x: 0, y: 0 });

  const result = sw25PreMoveTokenHandler(token, flatMove([{ x: 100, y: 0 }]), {});
  assert.equal(result, undefined, "with enforcement OFF the immobile actor moves freely");
  await flushFollowUps();

  assert.equal(token.updates.length, 0);
  assert.equal(calls.chat.length, 0, "no notices with the setting off");
  assert.equal(calls.notify.length, 0, "no toasts with the setting off");
  assert.equal(reads.length, 1, "the gate read the setting once and short-circuited");
  assert.strictEqual(reads[0].thisArg, globalThis.game.settings,
    "game.settings.get must be called as a method of game.settings, never detached");
  __resetSw25MovementNoticeEnvForTests();
  delete globalThis.game;
  console.log("13. enforceActionRestrictions OFF (bound settings stub): immobile actor allowed, no notices");
}

// ── 14-16. The REAL v14 operation shape (origin + passed/pending + destination)

{
  // 14. Limited over budget across passed+pending waypoints: the path is
  //     origin (0,0) → (0,60) → (80,60) = 140 px against an 80 px budget;
  //     the clamp endpoint sits 20 px into the pending segment.
  const { env, calls } = makeEnv({ isGM: false });
  __setSw25MovementNoticeEnvForTests(env);
  const token = tokenDoc(limitedActor(4), { x: 0, y: 0 });
  const move = realMove({
    origin: { x: 0, y: 0 },
    passed: [{ x: 0, y: 60 }],
    pending: [{ x: 80, y: 60 }],
    destination: { x: 80, y: 60 }
  });

  assert.equal(sw25PreMoveTokenHandler(token, move, {}), false, "the real-shape over-budget move is rejected");
  await flushFollowUps();
  assert.deepEqual(token.updates[0].data, { x: 20, y: 60 }, "the clamp uses origin + passed + pending waypoints");
  __resetSw25MovementNoticeEnvForTests();
  console.log("14. real v14 shape: passed+pending waypoints measured from the origin, clamp endpoint re-issued");

  // 15. Real shape within budget: origin (0,0) → (0,60) = 60 px ≤ 80 px.
  const quiet = makeEnv({});
  __setSw25MovementNoticeEnvForTests(quiet.env);
  const freeToken = tokenDoc(limitedActor(4), { x: 0, y: 0 });
  assert.equal(
    sw25PreMoveTokenHandler(freeToken, realMove({ passed: [{ x: 0, y: 60 }] }), {}),
    undefined,
    "the real-shape within-budget move is allowed"
  );
  await flushFollowUps();
  assert.equal(freeToken.updates.length, 0);
  assert.equal(quiet.calls.chat.length, 0);
  __resetSw25MovementNoticeEnvForTests();
  console.log("15. real v14 shape: within-budget move allowed silently");

  // 16. Real-shape immobile move with a confirmed GM override: the re-issue
  //     uses the operation's `destination` field.
  const gm = makeEnv({ isGM: true, confirmed: true });
  __setSw25MovementNoticeEnvForTests(gm.env);
  const gmToken = tokenDoc(asleepActor(), { x: 0, y: 0 });
  assert.equal(
    sw25PreMoveTokenHandler(
      gmToken,
      realMove({ passed: [{ x: 100, y: 0 }], destination: { x: 100, y: 0 } }),
      {}
    ),
    false
  );
  await flushFollowUps();
  assert.deepEqual(gmToken.updates[0].data, { x: 100, y: 0 }, "the override re-issues movement.destination");
  assert.deepEqual(gmToken.updates[0].options, { sw25RestrictionReissue: true });
  __resetSw25MovementNoticeEnvForTests();
  console.log("16. real v14 shape: immobile GM override re-issues movement.destination with the guard option");
}

// ── 17. Grid fallback: cannot measure → limited allows, immobile still blocks

{
  const throwingGrid = () => { throw new Error("no canvas in this environment"); };

  // 17a. Limited + unreadable grid: the budget cannot be measured → allow.
  const limited = makeEnv({ grid: throwingGrid });
  __setSw25MovementNoticeEnvForTests(limited.env);
  const limitedToken = tokenDoc(limitedActor(4), { x: 0, y: 0 });
  assert.equal(
    sw25PreMoveTokenHandler(limitedToken, flatMove([{ x: 1000, y: 0 }]), {}),
    undefined,
    "an unmeasurable budget allows the limited move (documented degrade)"
  );
  await flushFollowUps();
  assert.equal(limitedToken.updates.length, 0);
  assert.equal(limited.calls.chat.length, 0, "no notice on the measurement fallback");
  __resetSw25MovementNoticeEnvForTests();

  // 17b. Limited + degenerate grid numbers (0 distance → infinite budget) → allow.
  const zeroGrid = makeEnv({ grid: () => ({ distance: 0, sizePx: 100 }) });
  __setSw25MovementNoticeEnvForTests(zeroGrid.env);
  const zeroToken = tokenDoc(limitedActor(4), { x: 0, y: 0 });
  assert.equal(sw25PreMoveTokenHandler(zeroToken, flatMove([{ x: 1000, y: 0 }]), {}), undefined);
  __resetSw25MovementNoticeEnvForTests();

  // 17c. Immobile + unreadable grid: the hard block needs no measurement.
  const immobile = makeEnv({ isGM: false, grid: throwingGrid });
  __setSw25MovementNoticeEnvForTests(immobile.env);
  const immobileToken = tokenDoc(asleepActor(), { x: 0, y: 0 });
  assert.equal(
    sw25PreMoveTokenHandler(immobileToken, flatMove([{ x: 100, y: 0 }]), {}),
    false,
    "the immobile hard block does not depend on the grid"
  );
  await flushFollowUps();
  assert.equal(immobileToken.updates.length, 0);
  assert.equal(immobile.calls.chat.length, 1, "the immobile block notice still posts");
  __resetSw25MovementNoticeEnvForTests();
  console.log("17. grid fallback: unmeasurable budget allows limited moves, immobile still hard-blocks");
}

// ── 18. Registration: once, on preMoveToken, with the exported handler ──────

{
  const registrations = [];
  globalThis.Hooks = { on: (name, fn) => registrations.push({ name, fn }) };
  registerSw25MovementRestrictions();
  registerSw25MovementRestrictions();
  assert.equal(registrations.length, 1, "registration is idempotent");
  assert.equal(registrations[0].name, "preMoveToken", "the gate listens on preMoveToken");
  assert.strictEqual(registrations[0].fn, sw25PreMoveTokenHandler, "the exported handler is the registered one");
  delete globalThis.Hooks;
  console.log("18. registerSw25MovementRestrictions: idempotent, preMoveToken, exported handler");
}

// ── 19. movement-math.mjs stays pure (no Foundry globals) ────────────────────

{
  const root = new URL("..", import.meta.url).href;
  const source = await readFile(new URL("module/effects/movement-math.mjs", root), "utf8");
  const stripped = source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/([^:"'`\w])\/\/[^\n]*/g, "$1");
  for (const name of ["game", "canvas", "Hooks", "foundry", "ui", "ChatMessage", "window", "document"]) {
    assert.ok(!new RegExp(`\\b${name}\\b`).test(stripped), `movement-math.mjs stays free of the Foundry global ${name}`);
  }
  console.log("19. movement-math.mjs is pure: no Foundry globals outside comments");
}

// ── 20. Entry-point wiring (source scan, the ui-integration convention) ──────

{
  const root = new URL("..", import.meta.url).href;
  const sw25 = await readFile(new URL("sw25.mjs", root), "utf8");
  assert.ok(
    sw25.includes('from "./module/effects/movement-restrictions.mjs"'),
    "sw25.mjs imports the movement restriction registration"
  );
  const initIndex = sw25.indexOf('Hooks.once("init"');
  const readyIndex = sw25.indexOf('Hooks.once("ready"');
  assert.ok(initIndex >= 0 && readyIndex > initIndex, "sw25.mjs has an init hook before the ready hooks");
  const initSection = sw25.slice(initIndex, readyIndex);
  assert.ok(
    initSection.includes("registerSw25MovementRestrictions()"),
    "registerSw25MovementRestrictions is called during init, near the other registrations"
  );
  console.log("20. sw25.mjs wiring scan: movement gate registered once during init");
}

console.log("restrictions-movement.test.mjs: OK — movement restriction enforcement (pure math, immobile block + GM override, limited clamp, guard option, setting gate, grid fallback, registration + wiring) assertions passed.");
