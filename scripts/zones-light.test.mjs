// Sword World 2.5 - Light area environment suite (Phase 6 zones/barriers, T9).
//
// Pins module/zones/environment-light.mjs's sw25ApplyLightEnvironment (the M11
// area-environment exemplar) and its kind "light" consumption in
// module/zones/barrier-cast-applications.mjs:
//   - AREAS (CR I p. 219, "two to three areas"): the target zone plus its
//     adjacent zones, in the fixed zone vocabulary order - a frontline target
//     lights 3 areas, a rearguard 2 (the rearguards never touch).
//   - ONE flagged rectangle Region covering the UNION rect of those zones
//     (the v14 `shapes` array schema - one rectangle BaseShapeData in scene
//     px, top-left x/y, the Task 2 payload shape; Task 12F F1), named "Light
//     (SW25)", flagged
//     flags["sw25-taka"].environment = { kind: "light", areas, effectId }.
//   - An optional native AmbientLight at the casting point (withLight, default
//     true): CR I p. 219's 10 m radius - derived from the scene grid when it
//     is usable, otherwise (the gridless default maps) half the union rect's
//     larger extent; bright = half the radius, dim = the full radius.
//   - BOTH created UUIDs (region + light) pushed into the owning effect's
//     system.linked.regions (whole-object effect.update, the Task 5 d1
//     convention) so the removal cleanup deletes them with the effect.
//   - Uncalibrated scene (null zone) -> nothing created, one notice; the
//     fallback thirds are never built on.
//   - Dispatch: kind "light" resolves the caster's zone FIRST (nothing is
//     created - not even the owning effect - when it cannot be resolved),
//     applies the owning effect with the MANUAL hours scale
//     ({ hours: 3 } - the duration engine never ticks it; expiry = the GM
//     removes the effect, whose linked cleanup then deletes region + light),
//     then runs the environment for real from the caster's position.
//
// The suite runs in plain node: the scene/effect are mocks (every created doc
// carries the uuid the link contract requires), the zone query surface and the
// effect application arrive through the injectable env, so no Foundry global
// is ever touched.

import assert from "node:assert/strict";

const { sw25ApplyLightEnvironment } = await import("../module/zones/environment-light.mjs");
const { isSw25EffectServiceWriteActive } = await import("../module/effects/effect-service.mjs");
const { sw25BarrierCastForSpell, sw25DispatchBarrierCast } = await import(
  "../module/zones/barrier-cast-applications.mjs"
);

// ── Mock helpers ─────────────────────────────────────────────────────────────

// A fake scene: records every embedded-document call and mints created docs
// with the FULL document UUID per embedded type (the link contract's
// identity). The coliseum calibration is the default background at 1:1 scale
// (boundaries land on exact px: y 267 / y 848).
function makeScene({ src = "systems/sw25-taka/assets/maps/coliseum-map.webp", width = 794, height = 1123, grid = null } = {}) {
  const calls = { create: [] };
  let createdCount = 0;
  const scene = {
    id: "scene-light",
    name: "Light Test Scene",
    width,
    height,
    background: { src },
    ...(grid ? { grid } : {}),
    createEmbeddedDocuments: async (embeddedName, payloads) => {
      calls.create.push({ embeddedName, payloads });
      return payloads.map((payload) => {
        const id = `${embeddedName.toLowerCase()}-new-${++createdCount}`;
        return { id, uuid: `Scene.scene-light.${embeddedName}.${id}`, ...payload };
      });
    }
  };
  return { scene, calls };
}

// A fake sw25Effect: system.linked carries the Task 4 shape ({ walls, regions
// }, FULL document UUIDs); `update` records its data and applies one-level
// dotted keys the way a document would. It also records whether each update
// ran inside the EffectService write window (isSw25EffectServiceWriteActive)
// - the Task 12F service-owned write path.
function makeEffect(id, walls = [], regions = []) {
  const calls = { update: [], inServiceWindow: [] };
  const effect = { id, type: "sw25Effect", system: { linked: { walls: [...walls], regions: [...regions] } } };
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

// A fake zone query surface (the game.sw25.zones shape): zoneOfPoint records
// its call and resolves the configured zone (null = uncalibrated scene).
function makeZones(zone) {
  const calls = { zoneOfPoint: [] };
  return {
    calls,
    zones: {
      zoneOfPoint: (scene, x, y, env) => {
        calls.zoneOfPoint.push({ scene, x, y, env });
        return zone;
      }
    }
  };
}

// Env with recorded notices and the zone surface.
function makeEnv({ zone = "frontline" } = {}) {
  const notices = [];
  const { calls, zones } = makeZones(zone);
  const notice = (message) => notices.push(message);
  return { env: { notice, zones }, notices, zonesCalls: calls, notice };
}

// ── 1. Frontline target: 3 areas, one region over the union (the whole        //    scene), ambient light at the point (withLight defaults true). ──────────

{
  const { scene, calls } = makeScene();
  const { effect, calls: effectCalls } = makeEffect("effect-1");
  const { env, notices } = makeEnv({ zone: "frontline" });

  const result = await sw25ApplyLightEnvironment(scene, { point: { x: 397, y: 557 }, effectId: "effect-1", effect, env });

  // The frontline + both rearguards (3 areas, CR I p. 219), in vocabulary order.
  assert.deepEqual(result.areas, ["enemy-rearguard", "frontline", "allied-rearguard"]);

  // ONE Region create call: the union rect of the three bands is the whole
  // scene (coliseum bands tile it) - the v14 `shapes` array schema (one
  // rectangle BaseShapeData in scene px, top-left x/y; Task 12F F1).
  assert.equal(calls.create.length, 2, "one Region + one AmbientLight create call");
  assert.equal(calls.create[0].embeddedName, "Region");
  assert.equal(calls.create[0].payloads.length, 1);
  assert.deepEqual(calls.create[0].payloads[0].shapes, [{ type: "rectangle", x: 0, y: 0, width: 794, height: 1123 }]);

  // The native AmbientLight at the casting point: gridless scene, so the
  // radius is half the union rect's larger extent (1123 / 2 = 561.5) - bright
  // half the radius, dim the full radius.
  assert.equal(calls.create[1].embeddedName, "AmbientLight");
  assert.deepEqual(calls.create[1].payloads[0], {
    x: 397,
    y: 557,
    config: { dim: 561.5, bright: 280.75 }
  });

  // The result carries the created documents.
  assert.equal(result.region.uuid, "Scene.scene-light.Region.region-new-1");
  assert.equal(result.light.uuid, "Scene.scene-light.AmbientLight.ambientlight-new-2");
  assert.equal(notices.length, 0, "the happy path is silent");
  assert.equal(effectCalls.update.length, 1, "one linked-documents update");
  console.log("1. Frontline target: 3 lit areas, region over the union (whole scene), ambient light at the point (radius = half the larger extent, bright = dim/2)");
}

// ── 2. Rearguard target: 2 areas (enemy rearguard + frontline), 2-band union ─
//    region payload flags + name.

{
  const { scene, calls } = makeScene();
  const { effect } = makeEffect("effect-2");
  const { env, notices } = makeEnv({ zone: "enemy-rearguard" });

  const result = await sw25ApplyLightEnvironment(scene, { point: { x: 397, y: 133 }, effectId: "effect-2", effect, env });

  // A rearguard touches only the frontline (the rearguards never touch each
  // other): 2 areas, vocabulary order.
  assert.deepEqual(result.areas, ["enemy-rearguard", "frontline"]);

  // The union rect of the two bands: y 0 -> 848 (enemy + frontline).
  assert.equal(calls.create[0].embeddedName, "Region");
  assert.equal(calls.create[0].payloads[0].name, "Light (SW25)");
  assert.deepEqual(calls.create[0].payloads[0].shapes, [{ type: "rectangle", x: 0, y: 0, width: 794, height: 848 }]);

  // The environment flag payload (Task 4/M11 shape): kind, areas, owner.
  assert.deepEqual(calls.create[0].payloads[0].flags["sw25-taka"].environment, {
    kind: "light",
    areas: ["enemy-rearguard", "frontline"],
    effectId: "effect-2"
  });
  assert.equal(notices.length, 0);
  console.log("2. Rearguard target: 2 lit areas, 2-band union region named 'Light (SW25)' with the environment flag { kind, areas, effectId }");
}

// ── 3. withLight: false -> no AmbientLight create call; only the region ──────
//    UUID is linked.

{
  const { scene, calls } = makeScene();
  const { effect } = makeEffect("effect-3");
  const { env } = makeEnv({ zone: "frontline" });

  const result = await sw25ApplyLightEnvironment(scene, { point: { x: 397, y: 557 }, effectId: "effect-3", effect, withLight: false, env });

  assert.equal(calls.create.length, 1, "only the Region create call");
  assert.equal(calls.create[0].embeddedName, "Region");
  assert.equal(result.light, null);
  assert.equal(result.region.uuid, "Scene.scene-light.Region.region-new-1");
  // Only the region UUID was pushed (the light never existed).
  assert.deepEqual(effect.system.linked.regions, ["Scene.scene-light.Region.region-new-1"]);
  console.log("3. withLight: false -> no AmbientLight create call, light null, only the region UUID linked");
}

// ── 4. BOTH UUIDs pushed to system.linked.regions via ONE whole-object        //    update; existing walls/regions links preserved (Task 5 d1 convention). ──

{
  const { scene } = makeScene();
  const { effect, calls: effectCalls } = makeEffect("effect-4", ["Scene.scene-light.Wall.wall-kept"], ["Scene.scene-light.Region.r-kept"]);
  const { env } = makeEnv({ zone: "frontline" });

  await sw25ApplyLightEnvironment(scene, { point: { x: 397, y: 557 }, effectId: "effect-4", effect, env });

  assert.equal(effectCalls.update.length, 1);
  assert.deepEqual(effectCalls.update[0], {
    "system.linked": {
      walls: ["Scene.scene-light.Wall.wall-kept"],
      regions: ["Scene.scene-light.Region.r-kept", "Scene.scene-light.Region.region-new-1", "Scene.scene-light.AmbientLight.ambientlight-new-2"]
    }
  });
  console.log("4. Both UUIDs (region + light) pushed to system.linked.regions in one whole-object update; existing walls/regions preserved");
}

// ── 5. Gridded scene: the radius derives from the grid (CR I p. 219's 10 m) ──

{
  // 10 m at 2 m per 100 px square = 5 squares = 500 px: dim 500, bright 250.
  const { scene, calls } = makeScene({ grid: { size: 100, distance: 2, units: "m" } });
  const { effect } = makeEffect("effect-5");
  const { env } = makeEnv({ zone: "frontline" });

  await sw25ApplyLightEnvironment(scene, { point: { x: 397, y: 557 }, effectId: "effect-5", effect, env });

  assert.equal(calls.create[1].embeddedName, "AmbientLight");
  assert.deepEqual(calls.create[1].payloads[0], {
    x: 397,
    y: 557,
    config: { dim: 500, bright: 250 }
  });
  console.log("5. Gridded scene: 10 m radius derived from the grid (10 / distance * size = 500 px), bright = dim/2");
}

// ── 6. Failure paths: null zone / uncalibrated background / headless ─────────

{
  // (a) The zone query resolves null (uncalibrated scene per the surface):
  // nothing created, one notice, typed empty result.
  const { scene, calls } = makeScene();
  const { effect, calls: effectCalls } = makeEffect("effect-6");
  const { env, notices, zonesCalls } = makeEnv({ zone: null });

  const result = await sw25ApplyLightEnvironment(scene, { point: { x: 397, y: 557 }, effectId: "effect-6", effect, env });

  assert.deepEqual(result, { region: null, light: null, areas: [] });
  assert.equal(zonesCalls.zoneOfPoint.length, 1);
  assert.equal(zonesCalls.zoneOfPoint[0].scene, scene);
  assert.deepEqual([zonesCalls.zoneOfPoint[0].x, zonesCalls.zoneOfPoint[0].y], [397, 557]);
  assert.equal(calls.create.length, 0);
  assert.equal(effectCalls.update.length, 0, "the effect is untouched");
  assert.equal(notices.length, 1);

  // (b) A surface that resolves a zone on an UNCALIBRATED background is never
  // trusted into geometry: no region is built on the fallback thirds.
  const foreign = makeScene({ src: "systems/sw25-taka/assets/maps/foreign-dungeon.png", width: 1709, height: 1200 });
  const foreignEffect = makeEffect("effect-6b");
  const foreignEnv = makeEnv({ zone: "frontline" });
  const foreignResult = await sw25ApplyLightEnvironment(foreign.scene, { point: { x: 800, y: 600 }, effectId: "effect-6b", effect: foreignEffect.effect, env: foreignEnv.env });
  assert.deepEqual(foreignResult, { region: null, light: null, areas: [] });
  assert.equal(foreign.calls.create.length, 0);
  assert.equal(foreignEnv.notices.length, 1);

  // (c) No env at all in plain node: the defaults are headless-safe (no game,
  // no ui) - the call resolves the typed empty result without throwing.
  const bare = makeScene();
  const bareEffect = makeEffect("effect-6c");
  const bareResult = await sw25ApplyLightEnvironment(bare.scene, { point: { x: 397, y: 557 }, effectId: "effect-6c", effect: bareEffect.effect });
  assert.deepEqual(bareResult, { region: null, light: null, areas: [] });
  assert.equal(bare.calls.create.length, 0);
  console.log("6. Null zone / uncalibrated background / no env: nothing created, one notice (or silent no-op headless), effect untouched");
}

// ── 7. Dispatch consumption: kind "light" applies the owning effect with the ─
//    manual { hours: 3 } scale, then runs the environment for real.

{
  const { scene, calls } = makeScene();
  const actor = { id: "actor-caster", uuid: "Actor.actor-caster", name: "Caster", effects: [] };
  const applyCalls = [];
  const applyEffect = async ({ actor: target, application }) => {
    applyCalls.push({ actor: target, application });
    const id = `effect-${applyCalls.length}`;
    const system = structuredClone(application);
    system.linked = system.linked ?? null;
    const created = { id, uuid: `Actor.actor-caster.ActiveEffect.${id}`, type: "sw25Effect", system };
    created.update = async (data) => {
      for (const [key, value] of Object.entries(data)) {
        const parts = key.split(".");
        let targetObj = created;
        for (const part of parts.slice(0, -1)) {
          if (targetObj[part] === null || targetObj[part] === undefined) targetObj[part] = {};
          targetObj = targetObj[part];
        }
        targetObj[parts[parts.length - 1]] = value;
      }
      return created;
    };
    target.effects.push(created);
    return { ok: true, code: "applied", effectId: id, effectUuid: created.uuid };
  };
  const { env, notices, zonesCalls, notice } = makeEnv({ zone: "frontline" });
  env.applyEffect = applyEffect;

  // A canvas-placeable-shaped token: its scene arrives as `parent` and its
  // position as `center` (the blast dispatch's mock shape).
  const casterToken = { id: "token-caster", parent: scene, center: { x: 397, y: 557 } };

  const result = await sw25DispatchBarrierCast(
    sw25BarrierCastForSpell("Light"),
    { actor, scene: null, casterToken, successValue: 10, successValueSource: "check" },
    env
  );

  // The owning effect went through the established application seam exactly
  // once. EXPIRY NOTE (the GM-removal path): the authored 3 hours (CR I
  // p. 219) ride the MANUAL hours scale - the duration engine never ticks
  // manual scales, so there are no round counters and no combat anchor; the
  // effect ends when the GM removes it, and the removal's linked cleanup then
  // deletes the region + light.
  assert.equal(applyCalls.length, 1);
  assert.equal(applyCalls[0].actor, actor);
  assert.deepEqual(applyCalls[0].application, {
    family: "Light",
    rank: 0,
    cast: { successValue: 10 },
    successValueSource: "check",
    casterUUID: "Actor.actor-caster",
    isMagical: true,
    durationScale: "hours",
    initialDuration: 3,
    remainingDuration: 3
  });
  assert.equal(applyCalls[0].application.durationAnchor, undefined, "no combat anchor on a manual scale");

  // The real sw25ApplyLightEnvironment ran underneath: region + light created
  // on the token's scene, both UUIDs linked into the owning effect.
  assert.equal(calls.create.length, 2);
  assert.equal(calls.create[0].embeddedName, "Region");
  assert.equal(calls.create[1].embeddedName, "AmbientLight");
  const createdEffect = actor.effects[0];
  assert.ok(createdEffect, "the owning effect was created on the caster");
  assert.deepEqual(createdEffect.system.durationScale, "hours");
  assert.deepEqual([createdEffect.system.initialDuration, createdEffect.system.remainingDuration], [3, 3]);
  assert.deepEqual(createdEffect.system.linked.regions, [
    "Scene.scene-light.Region.region-new-1",
    "Scene.scene-light.AmbientLight.ambientlight-new-2"
  ]);

  // The zone was consulted with the token's own scene and center - first by
  // the dispatch (nothing is created - not even the effect - without a
  // resolvable caster zone), then by the environment's own delegation.
  assert.equal(zonesCalls.zoneOfPoint.length, 2);
  assert.equal(zonesCalls.zoneOfPoint[0].scene, scene);
  assert.deepEqual([zonesCalls.zoneOfPoint[0].x, zonesCalls.zoneOfPoint[0].y], [397, 557]);
  assert.equal(zonesCalls.zoneOfPoint[0].env.notice, notice);

  // The dispatch result reports the outcome; exactly one completion notice.
  assert.equal(result.ok, true);
  assert.equal(result.kind, "light");
  assert.equal(result.effectId, "effect-1");
  assert.equal(result.region.uuid, "Scene.scene-light.Region.region-new-1");
  assert.equal(result.light.uuid, "Scene.scene-light.AmbientLight.ambientlight-new-2");
  assert.deepEqual(result.areas, ["enemy-rearguard", "frontline", "allied-rearguard"]);
  assert.equal(notices.length, 1);
  console.log("7. Dispatch kind 'light': manual { hours: 3 } effect through the established path (no rounds, no anchor), region + light created and linked, one completion notice");
}

// ── 8. Dispatch on an uncalibrated scene: nothing created, one notice ────────

{
  const { scene, calls } = makeScene();
  const actor = { id: "actor-caster", uuid: "Actor.actor-caster", name: "Caster", effects: [] };
  const applyCalls = [];
  const applyEffect = async (request) => {
    applyCalls.push(request);
    return { ok: true, code: "applied", effectId: "effect-x" };
  };
  const { env, notices, zonesCalls } = makeEnv({ zone: null });
  env.applyEffect = applyEffect;

  const casterToken = { id: "token-caster", parent: scene, center: { x: 397, y: 557 } };
  const result = await sw25DispatchBarrierCast(
    sw25BarrierCastForSpell("Light"),
    { actor, scene: null, casterToken, successValue: 10, successValueSource: "check" },
    env
  );

  // The caster's zone could not be resolved: NO owning effect, no region, no
  // light - one notice, a typed failure result.
  assert.equal(zonesCalls.zoneOfPoint.length, 1, "only the dispatch's own zone query ran");
  assert.equal(applyCalls.length, 0, "no owning effect is applied");
  assert.equal(calls.create.length, 0, "no region and no light are created");
  assert.equal(notices.length, 1);
  assert.equal(result.ok, false);
  assert.equal(result.kind, "light");
  assert.equal(result.reason, "no-caster-zone");
  console.log("8. Dispatch uncalibrated scene: nothing created (not even the effect), one notice");
}

// ── 9. The linked write is a service-owned DEC-36 write (Task 12F) ───────────

{
  // Default seam identity: the region+light linked write runs inside the
  // EffectService authorization window (a direct write is cancelled live by
  // the DEC-36 write guard - the Task 12 F2 live finding).
  const { scene } = makeScene();
  const { effect, calls: effectCalls } = makeEffect("effect-9");
  const { env } = makeEnv({ zone: "frontline" });

  const result = await sw25ApplyLightEnvironment(scene, { point: { x: 397, y: 557 }, effectId: "effect-9", effect, env });

  assert.ok(result.region && result.light, "region and light were created");
  assert.equal(effectCalls.update.length, 1);
  assert.deepEqual(effectCalls.inServiceWindow, [true],
    "the linked write ran inside the EffectService window (default seam = the service API)");
  assert.equal(result.region.uuid, "Scene.scene-light.Region.region-new-1");
  assert.equal(result.light.uuid, "Scene.scene-light.AmbientLight.ambientlight-new-2");
  console.log("9. Default linked write is the service-owned DEC-36 path (window open during the write, closed after)");
}

{
  // The env.linkedWrite seam: both created UUIDs flow through the injected
  // seam (region + light pushed into regions by the mutator).
  const { scene } = makeScene();
  const { effect } = makeEffect("effect-10");
  const routed = [];
  const { env } = makeEnv({ zone: "frontline" });
  env.linkedWrite = async (effectDoc, mutator) => {
    const next = mutator(effectDoc.system?.linked ?? null);
    routed.push(next);
    if (next !== undefined) effectDoc.system.linked = next;
    return { linked: next ?? null, updated: next !== undefined };
  };

  const result = await sw25ApplyLightEnvironment(scene, { point: { x: 397, y: 557 }, effectId: "effect-10", effect, env });

  // The whole-object convention (Task 5 d1): the sibling walls list rides
  // along in the mutator's next value.
  assert.deepEqual(routed, [{
    walls: [],
    regions: [
      "Scene.scene-light.Region.region-new-1",
      "Scene.scene-light.AmbientLight.ambientlight-new-2"
    ]
  }], "both UUIDs flowed through the injected seam");
  assert.deepEqual(effect.system.linked.regions, routed[0].regions);
  console.log("10. env.linkedWrite seam: the linked write routes through the injected seam with both UUIDs");
}

console.log("zones-light.test.mjs: OK - Light area environment (3/2 lit areas in vocabulary order, union region with the environment flag, optional grid-derived ambient light, both UUIDs linked, manual 3-hour dispatch expiry, uncalibrated no-ops) assertions passed.");
