// Sword World 2.5 - Fire Wall crossing suite (Phase 6 zones/barriers, Task 7).
//
// Pins module/zones/barrier-crossing.mjs, the preMoveToken crossing detector
// that must register BEFORE the Phase 5 movement gate (Hooks.call stops at the
// first listener returning false, so a Phase 5 rejection must not swallow the
// crossing) and NEVER blocks (CR II p. 172: Fire Wall never prevents passage;
// the handler is synchronous and always returns undefined):
//   - sw25BarrierCrossingLegs: the movement legs (origin + waypoints, the
//     waypoints EXCLUDING the origin - the verified v14 shape).
//   - sw25SegmentsCross: leg vs wall-segment intersection with the documented
//     convention: endpoint touching and collinear overlap COUNT as crossing
//     (a leg that starts, ends or lies along the wall has entered the fire);
//     near-misses are near-misses; degenerate zero-length geometry crosses
//     only when the point lies on the other segment.
//   - sw25HandleBarrierCrossing: one prompt per barrier per movement (de-dupe
//     key sceneId:tokenId:x0,y0->x1,y1:wallId with a TTL via the injected
//     clock - it survives the Phase 5 clamp re-issue re-entering with
//     identical geometry), then the detached async chain: DialogV2 to the
//     controlling user (cancelled = failure path) -> Willpower check via the
//     actor's existing roll flow -> applyDamage with damageType "magical",
//     element "fire", factor 0.5 on success / 1 on failure with the
//     "remains in the previous area" notice (CR II p. 172).
//
// The suite runs in plain node: every Foundry read stays behind the injectable
// env (the zone-apply/barrier-walls pattern), the clock is manual, and the
// detached follow-ups are flushed with a fixed run of microtask ticks (the
// restrictions-movement suite pattern).

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const { sw25BarrierCrossingLegs, sw25SegmentsCross, sw25HandleBarrierCrossing, __resetSw25BarrierCrossingDeDupeForTests } = await import(
  "../module/zones/barrier-crossing.mjs"
);

// ── Mock helpers ─────────────────────────────────────────────────────────────

// Every detached follow-up resolves synchronously (the env fakes below), so a
// fixed run of microtask ticks deterministically flushes the dialog -> check ->
// damage chain (no timers: now() is injected).
const flushFollowUps = async () => {
  for (let i = 0; i < 64; i++) await Promise.resolve();
};

// Manual clock: sections advance it explicitly (the TTL is observable).
let clockMs = 1_000_000;

// A fire-wall barrier wall (the Task 5 flag payload; the segment is the v14
// wall.c = [x0, y0, x1, y1] in scene px).
function makeFireWall({ id = "wall-fire", c = [100, 0, 100, 200], effectId = "effect-fire" } = {}) {
  return {
    id,
    uuid: `Scene.scene-crossing.Wall.${id}`,
    c,
    flags: { "sw25-taka": { barrier: { spell: "fire-wall", effectId, boundary: ["frontline", "enemy-rearguard"], defense: 15, hp: 90 } } }
  };
}

// A non-fire barrier wall (ice) - the detector must filter to fire walls only.
function makeIceWall(id = "wall-ice") {
  return {
    id,
    uuid: `Scene.scene-crossing.Wall.${id}`,
    c: [100, 0, 100, 200],
    flags: { "sw25-taka": { barrier: { spell: "ice-wall", effectId: "effect-ice", boundary: ["frontline", "enemy-rearguard"], defense: 15, hp: 90 } } }
  };
}

function makeScene(walls = []) {
  return { id: "scene-crossing", name: "Crossing Test Scene", walls };
}

function makeActor(id = "actor-hero") {
  return { id, name: "Hero", type: "character" };
}

// Fake TokenDocument: the handler's surface is { id, actor, x, y, parent }.
function makeToken({ scene, actor = makeActor(), x = 50, y = 100, id = "token-hero" } = {}) {
  return { id, actor, x, y, parent: scene };
}

// The REAL v14 TokenPreMovementOperation shape (verified: origin + passed /
// pending waypoint sections, the waypoints EXCLUDING the origin).
function realMove({ origin = { x: 50, y: 100 }, passed = [], pending = [], destination = null } = {}) {
  return { origin, destination, passed: { waypoints: passed }, pending: { waypoints: pending } };
}

// Recording env: the dialog answer, the Willpower outcome and the forced flag
// are section parameters; the damage total is a fixed deterministic number.
function makeEnv({ answer = true, willpower = true, forced = false } = {}) {
  const calls = { prompts: [], checks: [], damage: [], notices: [] };
  const env = {
    crossingPrompt: async request => {
      calls.prompts.push(request);
      return answer;
    },
    willpowerCheck: async actor => {
      calls.checks.push(actor?.id ?? null);
      return willpower;
    },
    crossingDamage: async ({ wall } = {}) => 24,
    applyDamage: async input => {
      calls.damage.push(input);
      return { applied: input.total };
    },
    notice: message => {
      calls.notices.push(message);
    },
    isForced: () => forced,
    now: () => clockMs
  };
  return { env, calls };
}

// ── 1. Legs: origin + waypoints (excluding the origin) ───────────────────────

{
  const legs = sw25BarrierCrossingLegs({ x: 0, y: 0 }, [{ x: 10, y: 10 }, { x: 20, y: 0 }]);
  assert.deepEqual(legs, [[[0, 0], [10, 10]], [[10, 10], [20, 0]]]);

  // No waypoints: no movement, no legs.
  assert.deepEqual(sw25BarrierCrossingLegs({ x: 5, y: 5 }, []), []);

  // Non-finite points are dropped (the Phase 5 read-path tolerance); the
  // remaining points still form the legs around them.
  const filtered = sw25BarrierCrossingLegs({ x: 0, y: 0 }, [{ x: 10, y: Number.NaN }, { x: 20, y: 0 }]);
  assert.deepEqual(filtered, [[[0, 0], [20, 0]]]);
  console.log("1. sw25BarrierCrossingLegs - consecutive legs, empty path, non-finite points dropped");
}

// ── 2. Segment intersection (the documented convention) ──────────────────────

{
  const wall = [[100, 0], [100, 200]];
  // Straight-on: a horizontal leg through the wall.
  assert.equal(sw25SegmentsCross([[50, 100], [150, 100]], wall), true);
  // Diagonal leg through the wall.
  assert.equal(sw25SegmentsCross([[50, 50], [150, 150]], wall), true);
  // Parallel leg never meets the wall.
  assert.equal(sw25SegmentsCross([[50, 0], [50, 200]], wall), false);
  // Perpendicular direction but outside the wall's span.
  assert.equal(sw25SegmentsCross([[50, 300], [150, 300]], wall), false);
  // Collinear overlap: a leg lying ALONG the wall has entered the fire.
  assert.equal(sw25SegmentsCross([[100, 50], [100, 150]], wall), true);
  // Endpoint touch: a leg ENDING exactly on the wall stands in the fire.
  assert.equal(sw25SegmentsCross([[50, 100], [100, 100]], wall), true);
  // Disjoint segments.
  assert.equal(sw25SegmentsCross([[0, 0], [10, 10]], [[50, 0], [50, 200]]), false);
  console.log("2. sw25SegmentsCross - straight/diagonal/collinear/touching cross, parallel and misses do not");
}

// ── 3. Voluntary crossing, successful check ──────────────────────────────────

{
  clockMs = 1_100_000;
  __resetSw25BarrierCrossingDeDupeForTests();
  const wall = makeFireWall();
  const scene = makeScene([wall]);
  const actor = makeActor();
  const token = makeToken({ scene, actor });
  const movement = realMove({ origin: { x: 50, y: 100 }, passed: [{ x: 150, y: 100 }] });
  const { env, calls } = makeEnv({ answer: true, willpower: true });

  // The handler is synchronous and ALWAYS returns undefined (never blocks).
  assert.equal(sw25HandleBarrierCrossing(token, movement, env), undefined);
  // Nothing ran synchronously: the prompt/damage chain is detached.
  assert.equal(calls.prompts.length, 0);
  assert.equal(calls.damage.length, 0);

  await flushFollowUps();
  assert.equal(calls.prompts.length, 1);
  assert.equal(calls.prompts[0].actor, actor);
  assert.equal(calls.prompts[0].wall, wall);
  assert.equal(calls.checks.length, 1);
  assert.deepEqual(calls.damage, [
    { actor, total: 24, damageType: "magical", element: "fire", factor: 0.5 }
  ]);
  assert.equal(calls.notices.length, 0);
  console.log("3. Straight-on crossing, success -> undefined synchronously, one prompt, magical fire damage at factor 0.5");
}

// ── 4. Failed check: full damage + "remains in the previous area" notice ─────

{
  clockMs = 1_200_000;
  __resetSw25BarrierCrossingDeDupeForTests();
  const scene = makeScene([makeFireWall()]);
  const actor = makeActor();
  const token = makeToken({ scene, actor });
  const movement = realMove({ origin: { x: 50, y: 100 }, passed: [{ x: 150, y: 100 }] });
  const { env, calls } = makeEnv({ answer: true, willpower: false });

  assert.equal(sw25HandleBarrierCrossing(token, movement, env), undefined);
  await flushFollowUps();
  assert.equal(calls.checks.length, 1);
  assert.deepEqual(calls.damage, [
    { actor, total: 24, damageType: "magical", element: "fire", factor: 1 }
  ]);
  assert.equal(calls.notices.length, 1);
  assert.match(calls.notices[0], /remains in the previous area/);
  console.log("4. Failed Willpower check -> factor 1 + the remains-in-the-previous-area notice");
}

// ── 5. Cancelled dialog = the failure path ───────────────────────────────────

{
  clockMs = 1_300_000;
  __resetSw25BarrierCrossingDeDupeForTests();
  const scene = makeScene([makeFireWall()]);
  const actor = makeActor();
  const token = makeToken({ scene, actor });
  const movement = realMove({ origin: { x: 50, y: 100 }, passed: [{ x: 150, y: 100 }] });
  const { env, calls } = makeEnv({ answer: null, willpower: true });

  assert.equal(sw25HandleBarrierCrossing(token, movement, env), undefined);
  await flushFollowUps();
  // The prompt ran, the check never did: a cancelled dialog is the failure path.
  assert.equal(calls.prompts.length, 1);
  assert.equal(calls.checks.length, 0);
  assert.deepEqual(calls.damage, [
    { actor, total: 24, damageType: "magical", element: "fire", factor: 1 }
  ]);
  assert.equal(calls.notices.length, 1);
  assert.match(calls.notices[0], /remains in the previous area/);
  console.log("5. Cancelled dialog -> no check, factor 1 + the remains-in-the-previous-area notice");
}

// ── 6. Multi-waypoint path crossing the same wall twice -> ONE prompt ────────

{
  clockMs = 1_400_000;
  __resetSw25BarrierCrossingDeDupeForTests();
  const scene = makeScene([makeFireWall()]);
  const actor = makeActor();
  const token = makeToken({ scene, actor });
  // Origin left of the wall, over to the right, back to the left: two legs
  // cross the same wall within ONE movement.
  const movement = realMove({
    origin: { x: 50, y: 100 },
    passed: [{ x: 150, y: 100 }, { x: 50, y: 150 }]
  });
  const { env, calls } = makeEnv({ answer: true, willpower: true });

  assert.equal(sw25HandleBarrierCrossing(token, movement, env), undefined);
  await flushFollowUps();
  assert.equal(calls.prompts.length, 1);
  assert.equal(calls.checks.length, 1);
  assert.equal(calls.damage.length, 1);
  console.log("6. Multi-waypoint path crossing the same wall twice -> exactly one prompt, one damage");
}

// ── 7. Re-entry with identical geometry (the clamp re-issue) -> still ONE ────

{
  clockMs = 1_500_000;
  __resetSw25BarrierCrossingDeDupeForTests();
  const scene = makeScene([makeFireWall()]);
  const actor = makeActor();
  const token = makeToken({ scene, actor });
  const movement = realMove({ origin: { x: 50, y: 100 }, passed: [{ x: 150, y: 100 }] });
  const { env, calls } = makeEnv({ answer: true, willpower: true });

  assert.equal(sw25HandleBarrierCrossing(token, movement, env), undefined);
  await flushFollowUps();
  assert.equal(calls.damage.length, 1);

  // The Phase 5 clamp/override re-issues the update: the hook re-enters with
  // the identical geometry - the same de-dupe key, no second prompt.
  assert.equal(sw25HandleBarrierCrossing(token, movement, env), undefined);
  await flushFollowUps();
  assert.equal(calls.prompts.length, 1);
  assert.equal(calls.damage.length, 1);
  console.log("7. Re-entry with identical geometry (simulated re-issue) -> still one prompt");
}

// ── 8. Different destination -> a new key -> a second prompt ─────────────────

{
  clockMs = 1_600_000;
  __resetSw25BarrierCrossingDeDupeForTests();
  const scene = makeScene([makeFireWall()]);
  const actor = makeActor();
  const token = makeToken({ scene, actor });
  const first = realMove({ origin: { x: 50, y: 100 }, passed: [{ x: 150, y: 100 }] });
  const { env, calls } = makeEnv({ answer: true, willpower: true });

  assert.equal(sw25HandleBarrierCrossing(token, first, env), undefined);
  await flushFollowUps();
  assert.equal(calls.damage.length, 1);

  // A different destination (e.g. the Phase 5 clamp truncated the path to a
  // new endpoint past the wall): a new de-dupe key -> the prompt fires again.
  const second = realMove({ origin: { x: 50, y: 100 }, passed: [{ x: 150, y: 100 }, { x: 150, y: 180 }] });
  assert.equal(sw25HandleBarrierCrossing(token, second, env), undefined);
  await flushFollowUps();
  assert.equal(calls.prompts.length, 2);
  assert.equal(calls.damage.length, 2);
  console.log("8. Different destination -> new de-dupe key -> second prompt");
}

// ── 9. TTL via the injected clock: identical geometry prompts again later ────

{
  clockMs = 1_700_000;
  __resetSw25BarrierCrossingDeDupeForTests();
  const scene = makeScene([makeFireWall()]);
  const actor = makeActor();
  const token = makeToken({ scene, actor });
  const movement = realMove({ origin: { x: 50, y: 100 }, passed: [{ x: 150, y: 100 }] });
  const { env, calls } = makeEnv({ answer: true, willpower: true });

  assert.equal(sw25HandleBarrierCrossing(token, movement, env), undefined);
  await flushFollowUps();
  assert.equal(calls.damage.length, 1);

  // Still inside the TTL: the re-entry stays de-duped.
  clockMs += 1000;
  assert.equal(sw25HandleBarrierCrossing(token, movement, env), undefined);
  await flushFollowUps();
  assert.equal(calls.damage.length, 1);

  // Past the TTL: the same geometry is a fresh crossing (the character walked
  // back and crossed again from the same squares) and prompts once more.
  clockMs += 60_000;
  assert.equal(sw25HandleBarrierCrossing(token, movement, env), undefined);
  await flushFollowUps();
  assert.equal(calls.prompts.length, 2);
  assert.equal(calls.damage.length, 2);
  console.log("9. TTL expiry via the injected clock -> the same geometry prompts again");
}

// ── 10. Forced movement: no block, no dialog, damage per the same check ──────

{
  clockMs = 1_800_000;
  __resetSw25BarrierCrossingDeDupeForTests();
  const scene = makeScene([makeFireWall()]);
  const actor = makeActor();
  const token = makeToken({ scene, actor });
  const movement = realMove({ origin: { x: 50, y: 100 }, passed: [{ x: 150, y: 100 }] });
  const { env, calls } = makeEnv({ willpower: true, forced: true });

  // Forced passage still resolves the check and the damage - and the passage
  // happens regardless (CR II p. 172), so no dialog and no "remains" claim.
  assert.equal(sw25HandleBarrierCrossing(token, movement, env), undefined);
  await flushFollowUps();
  assert.equal(calls.prompts.length, 0);
  assert.equal(calls.checks.length, 1);
  assert.deepEqual(calls.damage, [
    { actor, total: 24, damageType: "magical", element: "fire", factor: 0.5 }
  ]);
  assert.equal(calls.notices.length, 0);

  // A forced FAILED check: full damage, and the notice states the forced rule
  // without claiming the character remains in the previous area.
  clockMs += 60_000;
  const failed = makeEnv({ willpower: false, forced: true });
  assert.equal(sw25HandleBarrierCrossing(token, movement, failed.env), undefined);
  await flushFollowUps();
  assert.equal(failed.calls.checks.length, 1);
  assert.deepEqual(failed.calls.damage, [
    { actor, total: 24, damageType: "magical", element: "fire", factor: 1 }
  ]);
  assert.ok(failed.calls.notices.length >= 1);
  assert.doesNotMatch(failed.calls.notices.join(" "), /remains in the previous area/);
  console.log("10. Forced movement -> no dialog, damage per the same check, no remains claim");
}

// ── 11. Non-crossing movement and non-fire barriers never prompt ─────────────

{
  clockMs = 1_900_000;
  __resetSw25BarrierCrossingDeDupeForTests();
  const actor = makeActor();
  const parallelScene = makeScene([makeFireWall()]);
  const parallelToken = makeToken({ scene: parallelScene, actor });
  // A parallel path (a vertical leg at x=50, parallel to the wall at x=100)
  // crosses nothing.
  const parallelMove = realMove({ origin: { x: 50, y: 20 }, passed: [{ x: 50, y: 180 }] });
  const parallel = makeEnv();
  assert.equal(sw25HandleBarrierCrossing(parallelToken, parallelMove, parallel.env), undefined);
  await flushFollowUps();
  assert.equal(parallel.calls.prompts.length, 0);
  assert.equal(parallel.calls.damage.length, 0);

  // An ICE wall on the same line: the detector filters to fire walls only.
  const iceScene = makeScene([makeIceWall()]);
  const iceToken = makeToken({ scene: iceScene, actor });
  const iceMove = realMove({ origin: { x: 50, y: 100 }, passed: [{ x: 150, y: 100 }] });
  const ice = makeEnv();
  assert.equal(sw25HandleBarrierCrossing(iceToken, iceMove, ice.env), undefined);
  await flushFollowUps();
  assert.equal(ice.calls.prompts.length, 0);
  assert.equal(ice.calls.damage.length, 0);

  // A token without an actor: nothing to prompt for, nothing to damage.
  const emptyScene = makeScene([makeFireWall()]);
  const noActorToken = makeToken({ scene: emptyScene, actor: null });
  const noActor = makeEnv();
  assert.equal(sw25HandleBarrierCrossing(noActorToken, iceMove, noActor.env), undefined);
  await flushFollowUps();
  assert.equal(noActor.calls.prompts.length, 0);
  assert.equal(noActor.calls.damage.length, 0);
  console.log("11. Parallel path, ice wall, actor-less token -> no prompt, no damage");
}

// ── 12. Defaults in plain node are headless-safe ─────────────────────────────

{
  clockMs = 2_000_000;
  __resetSw25BarrierCrossingDeDupeForTests();
  const scene = makeScene([makeFireWall()]);
  const actor = makeActor();
  const token = makeToken({ scene, actor });
  const movement = realMove({ origin: { x: 50, y: 100 }, passed: [{ x: 150, y: 100 }] });

  // No env at all: every default is a lazy headless-safe read (no DialogV2 in
  // plain node resolves the prompt null -> the failure path; the notice and
  // damage defaults no-op without the live globals). The call stays
  // synchronous-undefined and never throws.
  assert.equal(sw25HandleBarrierCrossing(token, movement), undefined);
  await flushFollowUps();

  // No scene resolvable (no parent, no canvas): nothing to scan.
  const orphan = makeToken({ scene: null });
  assert.equal(sw25HandleBarrierCrossing(orphan, movement), undefined);
  await flushFollowUps();
  console.log("12. Defaults in plain node -> headless-safe, synchronous undefined, no throw");
}

// ── 13. Production wiring: the crossing detector registers BEFORE the gate ───

{
  const source = await readFile(new URL("../sw25.mjs", import.meta.url), "utf8");
  assert.ok(source.includes("sw25RegisterBarrierCrossing"), "sw25.mjs imports and calls sw25RegisterBarrierCrossing");
  const crossingCall = source.indexOf("sw25RegisterBarrierCrossing();");
  const gateCall = source.indexOf("registerSw25MovementRestrictions();");
  assert.ok(crossingCall !== -1, "sw25.mjs calls sw25RegisterBarrierCrossing() at init");
  assert.ok(gateCall !== -1, "sw25.mjs calls registerSw25MovementRestrictions() at init");
  assert.ok(
    crossingCall < gateCall,
    "the crossing detector must register immediately BEFORE the Phase 5 gate (Hooks.call stops at the first listener returning false)"
  );
  console.log("13. sw25.mjs registers the crossing detector immediately before registerSw25MovementRestrictions()");
}

console.log("zones-barrier-crossing.test.mjs: OK - Fire Wall crossing (legs, segment convention, de-dupe + TTL, Willpower prompt, damage factors, forced movement, headless defaults, registration order) assertions passed.");
