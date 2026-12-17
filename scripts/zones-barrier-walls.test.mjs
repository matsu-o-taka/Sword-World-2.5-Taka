// Sword World 2.5 - barrier wall suite (Phase 6 zones/barriers, Task 5).
//
// Pins module/effects/barrier-walls.mjs, the scene-document layer that turns
// the shared boundary segments (Task 1: sw25BoundarySegment) into native v14
// Wall documents linked to their owning sw25Effect:
//   - SW25_BARRIER_SPELLS: the per-spell edge senses (CR II: Stone Wall p. 166,
//     Ice Wall p. 169, Fire Wall p. 172) as plain data - the numbers 0/20 ARE
//     the v14 enum values, so the module never reads CONST at import time.
//   - sw25CreateBarrierWall resolves the scene's template from
//     scene.background.src, computes the boundary segment, creates ONE wall
//     with flags["sw25-taka"].barrier = { spell, effectId, boundary,
//     defense: 15, hp: 90 } (CR III p. 125) and pushes the wall's FULL UUID
//     into effect.system.linked.walls (Task 4's contract) via effect.update.
//   - Non-adjacent zones (or an uncalibrated scene, where no template resolves)
//     -> null, NO create call, a notice through env.notice (default no-op).
//   - sw25BarrierWallsInScene filters scene.walls to the barrier-flagged walls.
//
// The suite runs in plain node: the scene is a mock recording its
// createEmbeddedDocuments calls, the effect is a fake applying one-level
// dotted-path updates (like a document would), and every environment read
// stays behind the injectable env, so no Foundry global is ever touched.

import assert from "node:assert/strict";

const { SW25_BARRIER_SPELLS, sw25CreateBarrierWall, sw25BarrierWallsInScene } = await import(
  "../module/effects/barrier-walls.mjs"
);
const { isSw25EffectServiceWriteActive } = await import("../module/effects/effect-service.mjs");

// ── Mock helpers ─────────────────────────────────────────────────────────────

// A fake scene: records every embedded-document call and carries an array of
// fake wall docs as its walls collection (spreadable, like the v14 collection).
function makeScene({ src, width = 794, height = 1123, walls = [] } = {}) {
  const calls = { create: [] };
  let createdCount = 0;
  const scene = {
    id: "scene-barrier",
    name: "Barrier Test Scene",
    width,
    height,
    background: { src },
    walls,
    createEmbeddedDocuments: async (embeddedName, payloads) => {
      calls.create.push({ embeddedName, payloads });
      return payloads.map((payload) => {
        const id = `wall-new-${++createdCount}`;
        return { id, uuid: `Scene.scene-barrier.Wall.${id}`, ...payload };
      });
    }
  };
  return { scene, calls };
}

// A fake sw25Effect: `linked` defaults to the model's null; `update` records
// its data and applies one-level dotted keys the way a document would (so the
// "linked array is created when absent" behavior is observable). It also
// records whether each update ran inside the EffectService write window
// (isSw25EffectServiceWriteActive) - the Task 12F service-owned write path.
function makeEffect() {
  const calls = { update: [], inServiceWindow: [] };
  const effect = { id: "effect-barrier", type: "sw25Effect", system: { linked: null } };
  effect.update = async (data) => {
    calls.inServiceWindow.push(isSw25EffectServiceWriteActive());
    calls.update.push(data);
    for (const [key, value] of Object.entries(data)) {
      const parts = key.split(".");
      let target = effect;
      for (const part of parts.slice(0, -1)) {
        if (target[part] === null || target[part] === undefined) target[part] = {};
        target = target[part];
      }
      target[parts[parts.length - 1]] = value;
    }
    return effect;
  };
  return { effect, calls };
}

// GM-side env with recorded notices.
function makeEnv() {
  const notices = [];
  return { env: { notice: (message) => notices.push(message) }, notices };
}

// ── 1. Ice wall on the coliseum enemy↔frontline boundary ─────────────────────

{
  const { scene, calls } = makeScene({ src: "systems/sw25-taka/assets/maps/coliseum-map.webp" });
  const { effect, calls: effectCalls } = makeEffect();
  const { env, notices } = makeEnv();
  const wall = await sw25CreateBarrierWall(
    scene,
    { spell: "ice-wall", boundary: ["enemy-rearguard", "frontline"], effectId: "effect-ice", effect },
    env
  );

  // One createEmbeddedDocuments("Wall", ...) call with the exact pinned payload:
  // the coliseum boundary centerline (edges 0/267/848), Ice Wall senses
  // (CR II p. 169 - blocks movement only) and the barrier flag.
  assert.equal(calls.create.length, 1);
  assert.equal(calls.create[0].embeddedName, "Wall");
  assert.deepEqual(calls.create[0].payloads, [
    {
      c: [0, 267, 794, 267],
      move: 20,
      sight: 0,
      sound: 0,
      light: 0,
      flags: {
        "sw25-taka": {
          barrier: {
            spell: "ice-wall",
            effectId: "effect-ice",
            boundary: ["enemy-rearguard", "frontline"],
            defense: 15,
            hp: 90
          }
        }
      }
    }
  ]);
  assert.ok(wall, "the created wall document is returned");
  assert.equal(wall.uuid, "Scene.scene-barrier.Wall.wall-new-1");
  // The effect's linked.walls was null (model initial) and now holds the wall's
  // FULL document UUID, pushed through exactly one effect.update call.
  assert.equal(effectCalls.update.length, 1);
  assert.deepEqual(effect.system.linked.walls, ["Scene.scene-barrier.Wall.wall-new-1"]);
  // A successful create is silent.
  assert.equal(notices.length, 0);
  console.log("1. Ice wall on coliseum enemy↔frontline: one create call with the pinned payload, UUID linked into system.linked.walls");
}

// ── 2. SW25_BARRIER_SPELLS table + Stone/Fire senses ─────────────────────────

{
  // The per-spell sense table itself (CR II pp. 166/169/172) as pinned data.
  assert.deepEqual(SW25_BARRIER_SPELLS, {
    "stone-wall": { move: 20, sight: 20, sound: 20, light: 20 },
    "ice-wall": { move: 20, sight: 0, sound: 0, light: 0 },
    "fire-wall": { move: 0, sight: 20, sound: 20, light: 20 }
  });

  // Stone Wall blocks everything: all four senses 20 (CR II p. 166).
  const stone = makeScene({ src: "systems/sw25-taka/assets/maps/coliseum-map.webp" });
  const stoneEffect = makeEffect();
  const stoneWall = await sw25CreateBarrierWall(
    stone.scene,
    { spell: "stone-wall", boundary: ["frontline", "allied-rearguard"], effectId: "effect-stone", effect: stoneEffect.effect },
    makeEnv().env
  );
  assert.deepEqual(stone.calls.create[0].payloads[0].c, [0, 848, 794, 848]);
  assert.equal(stone.calls.create[0].payloads[0].move, 20);
  assert.equal(stone.calls.create[0].payloads[0].sight, 20);
  assert.equal(stone.calls.create[0].payloads[0].sound, 20);
  assert.equal(stone.calls.create[0].payloads[0].light, 20);

  // Fire Wall never blocks movement but blocks the senses (CR II p. 172).
  const fire = makeScene({ src: "systems/sw25-taka/assets/maps/coliseum-map.webp" });
  const fireEffect = makeEffect();
  await sw25CreateBarrierWall(
    fire.scene,
    { spell: "fire-wall", boundary: ["enemy-rearguard", "frontline"], effectId: "effect-fire", effect: fireEffect.effect },
    makeEnv().env
  );
  assert.equal(fire.calls.create[0].payloads[0].move, 0);
  assert.equal(fire.calls.create[0].payloads[0].sight, 20);
  assert.equal(fire.calls.create[0].payloads[0].sound, 20);
  assert.equal(fire.calls.create[0].payloads[0].light, 20);
  assert.ok(stoneWall, "the stone wall document is returned");
  console.log("2. Stone wall senses all 20 (CR II p. 166), fire wall move 0 + senses 20 (CR II p. 172), table pinned");
}

// ── 3. Non-adjacent boundary -> null, no create, no link, a notice ───────────

{
  const { scene, calls } = makeScene({ src: "systems/sw25-taka/assets/maps/coliseum-map.webp" });
  const { effect, calls: effectCalls } = makeEffect();
  const { env, notices } = makeEnv();
  const wall = await sw25CreateBarrierWall(
    scene,
    { spell: "ice-wall", boundary: ["enemy-rearguard", "allied-rearguard"], effectId: "effect-ice", effect },
    env
  );

  assert.equal(wall, null);
  assert.equal(calls.create.length, 0, "no wall is created for non-adjacent zones");
  assert.equal(effectCalls.update.length, 0, "the effect's linked.walls is never touched");
  assert.equal(effect.system.linked, null);
  assert.equal(notices.length, 1);
  console.log("3. Non-adjacent boundary (enemy-rearguard ↔ allied-rearguard): null, no create call, notice emitted");
}

// ── 4. sw25BarrierWallsInScene filters scene.walls to the flagged ones ───────

{
  const barrierA = { id: "wall-a", flags: { "sw25-taka": { barrier: { spell: "ice-wall" } } } };
  const barrierB = { id: "wall-b", flags: { "sw25-taka": { barrier: { spell: "fire-wall" } } } };
  const plainWall = { id: "wall-plain", flags: {} };
  const foreignFlag = { id: "wall-foreign", flags: { other: { barrier: true } } };
  const scene = { walls: [barrierA, plainWall, foreignFlag, barrierB] };

  assert.deepEqual(sw25BarrierWallsInScene(scene), [barrierA, barrierB]);
  // The v14 walls collection is an Iterable, not an array - a Set must work too.
  const collectionScene = { walls: new Set([plainWall, barrierA]) };
  assert.deepEqual(sw25BarrierWallsInScene(collectionScene), [barrierA]);
  console.log("4. sw25BarrierWallsInScene: mixed walls collection filtered to the barrier-flagged walls (array + iterable)");
}

// ── 5. Unknown spell -> rejection, no document touched ───────────────────────

{
  const { scene, calls } = makeScene({ src: "systems/sw25-taka/assets/maps/coliseum-map.webp" });
  const { effect, calls: effectCalls } = makeEffect();
  const { env } = makeEnv();

  await assert.rejects(
    () => sw25CreateBarrierWall(scene, { spell: "wall-of-ice", boundary: ["enemy-rearguard", "frontline"], effectId: "e", effect }, env),
    /wall-of-ice/
  );
  assert.equal(calls.create.length, 0);
  assert.equal(effectCalls.update.length, 0);
  console.log("5. Unknown spell id -> rejection naming the spell, no create call, no effect update");
}

// ── 6. Defaults in plain node (no env) + uncalibrated scene -> null ──────────

{
  // No env at all: the notice default is a no-op, the non-adjacent path still
  // resolves null without throwing a ReferenceError or touching Foundry.
  const noEnv = makeScene({ src: "systems/sw25-taka/assets/maps/coliseum-map.webp" });
  const noEnvEffect = makeEffect();
  const wall = await sw25CreateBarrierWall(
    noEnv.scene,
    { spell: "ice-wall", boundary: ["enemy-rearguard", "allied-rearguard"], effectId: "e", effect: noEnvEffect.effect }
  );
  assert.equal(wall, null);
  assert.equal(noEnv.calls.create.length, 0);

  // An uncalibrated scene resolves no template, so no boundary segment exists:
  // no barrier wall is ever created against the fallback thirds.
  const uncalibrated = makeScene({ src: "systems/sw25-taka/assets/maps/foreign-dungeon.png", width: 1709, height: 1200 });
  const { env, notices } = makeEnv();
  const wall2 = await sw25CreateBarrierWall(
    uncalibrated.scene,
    { spell: "ice-wall", boundary: ["enemy-rearguard", "frontline"], effectId: "e", effect: makeEffect().effect },
    env
  );
  assert.equal(wall2, null);
  assert.equal(uncalibrated.calls.create.length, 0);
  assert.equal(notices.length, 1);
  console.log("6. No env in plain node -> headless no-op notice; uncalibrated scene -> null + notice, never a fallback wall");
}

// ── 7. The linked write is a service-owned DEC-36 write (Task 12F) ───────────

{
  // Default seam identity: with no env.linkedWrite, the system.linked write
  // runs through the EffectService authorization window (sw25WriteSw25EffectLinked)
  // — a direct write outside it is cancelled live by the DEC-36 write guard
  // (the Task 12 F2 live finding).
  const { scene, calls } = makeScene({ src: "systems/sw25-taka/assets/maps/coliseum-map.webp" });
  const { effect, calls: effectCalls } = makeEffect();
  const wall = await sw25CreateBarrierWall(
    scene,
    { spell: "ice-wall", boundary: ["enemy-rearguard", "frontline"], effectId: "effect-ice", effect },
    makeEnv().env
  );
  assert.ok(wall, "the wall was created");
  assert.equal(calls.create.length, 1);
  assert.equal(effectCalls.update.length, 1);
  assert.deepEqual(effectCalls.inServiceWindow, [true],
    "the linked write ran inside the EffectService window (default seam = the service API)");
  assert.deepEqual(effect.system.linked.walls, [wall.uuid]);
  console.log("7. Default linked write is the service-owned DEC-36 path (window open during the write, closed after)");
}

{
  // The env.linkedWrite seam: a fake proves the create path routes its whole
  // linked write through it, with the mutator's computed value.
  const { scene, calls } = makeScene({ src: "systems/sw25-taka/assets/maps/coliseum-map.webp" });
  const { effect } = makeEffect();
  const routed = [];
  const wall = await sw25CreateBarrierWall(
    scene,
    { spell: "ice-wall", boundary: ["enemy-rearguard", "frontline"], effectId: "effect-ice", effect },
    {
      linkedWrite: async (effectDoc, mutator) => {
        const next = mutator(effectDoc.system?.linked ?? null);
        routed.push(next);
        if (next !== undefined) effectDoc.system.linked = next;
        return { linked: next ?? null, updated: next !== undefined };
      }
    }
  );
  assert.ok(wall, "the wall was created");
  assert.deepEqual(routed, [{ walls: [wall.uuid] }], "the next linked value flowed through the injected seam");
  assert.deepEqual(effect.system.linked.walls, [wall.uuid]);
  console.log("8. env.linkedWrite seam: the create routes its linked write through the injected seam with the mutator's value");
}

console.log("zones-barrier-walls.test.mjs: OK - barrier walls (ice/stone/fire senses, flag payload, effect link, non-adjacent notice, scene filter, injectable defaults) assertions passed.");
