// Sword World 2.5 - Blast the Wall suite (Phase 6 zones/barriers, Task 8).
//
// Pins module/effects/barrier-walls.mjs's sw25BlastBarriers (the barrier
// destruction service) and its kind "blast" consumption in
// module/zones/barrier-cast-applications.mjs:
//   - SELECTION (the ruled reading, CR II p. 156): a flagged barrier wall
//     qualifies when the blast point's ZONE is one of the two zones in the
//     wall's boundary flag - magic walls are at most 50 cm thick, so there is
//     no radius math; zone membership IS the reach test. A wall whose boundary
//     zones exclude the point's zone survives.
//   - Unflagged walls are never touched.
//   - The surviving effect's system.linked.walls no longer lists a destroyed
//     wall's UUID (whole-object effect.update, the Task 5 d1 convention); a
//     missing effect is a tolerated stale link, never a throw.
//   - ONE notice per call: the destroyed walls enumerated (or why none were).
//   - Uncalibrated scene (null zone) -> nothing destroyed, one notice.
//   - Dispatch: kind "blast" calls the service with the caster token's scene
//     and center point, forwarding the env; the kind "light" stub is Task 9's.
//
// The suite runs in plain node: the scene/walls/effects are mocks (every wall
// carries the uuid the link contract requires - Task 5 d2), the zone query
// surface and the effect lookup arrive through the injectable env, so no
// Foundry global is ever touched.

import assert from "node:assert/strict";

const { sw25BlastBarriers } = await import("../module/effects/barrier-walls.mjs");
const { isSw25EffectServiceWriteActive } = await import("../module/effects/effect-service.mjs");
const { sw25BarrierCastForSpell, sw25DispatchBarrierCast } = await import(
  "../module/zones/barrier-cast-applications.mjs"
);

// ── Mock helpers ─────────────────────────────────────────────────────────────

// A fake scene: records every deleteEmbeddedDocuments call and carries an
// array of fake wall docs as its walls collection (spreadable, like the v14
// collection). The coliseum calibration is the default background.
function makeScene({ src = "systems/sw25-taka/assets/maps/coliseum-map.webp", width = 794, height = 1123, walls = [] } = {}) {
  const calls = { delete: [] };
  const scene = {
    id: "scene-blast",
    name: "Blast Test Scene",
    width,
    height,
    background: { src },
    walls,
    deleteEmbeddedDocuments: async (embeddedName, ids) => {
      calls.delete.push({ embeddedName, ids });
      return ids;
    }
  };
  return { scene, calls };
}

// A fake barrier wall: the barrier flag payload exactly as Task 5 stores it,
// plus the FULL document UUID the link contract requires (Task 5 d2).
function makeWall({ id, spell = "ice-wall", effectId, boundary, flagged = true }) {
  return {
    id,
    uuid: `Scene.scene-blast.Wall.${id}`,
    flags: flagged
      ? { "sw25-taka": { barrier: { spell, effectId, boundary, defense: 15, hp: 90 } } }
      : {}
  };
}

// A fake surviving sw25Effect: system.linked carries the Task 4 shape
// ({ walls, regions }, FULL document UUIDs); `update` records its data and
// applies one-level dotted keys the way a document would. It also records
// whether each update ran inside the EffectService write window
// (isSw25EffectServiceWriteActive) - the Task 12F service-owned write path.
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

// Env with recorded notices, the zone surface and an effect registry (the
// findEffect seam; ids absent from the registry are the missing-effect case).
function makeEnv({ zone = "frontline", effects = new Map() } = {}) {
  const notices = [];
  const { calls, zones } = makeZones(zone);
  const notice = (message) => notices.push(message);
  const env = {
    notice,
    zones,
    findEffect: (effectId) => effects.get(effectId) ?? null
  };
  return { env, notices, zonesCalls: calls, notice };
}

// ── 1. Frontline blast: the boundary containing the zone dies, an excluded ───
//    boundary's wall survives; unflagged walls are never touched.

{
  const wallA = makeWall({ id: "wall-a", spell: "ice-wall", effectId: "effect-a", boundary: ["enemy-rearguard", "frontline"] });
  const wallExcluded = makeWall({ id: "wall-excluded", spell: "ice-wall", effectId: "effect-x", boundary: ["enemy-rearguard", "allied-rearguard"] });
  const plainWall = { id: "wall-plain", uuid: "Scene.scene-blast.Wall.wall-plain", flags: {} };
  const { scene, calls } = makeScene({ walls: [wallA, wallExcluded, plainWall] });
  const { env, notices } = makeEnv({ zone: "frontline" });

  const { destroyed, noticeSent } = await sw25BlastBarriers(scene, { point: { x: 397, y: 550 }, env });

  // Only the wall whose boundary flag lists the blast point's zone qualified:
  // one scene-level delete call with exactly that wall's id.
  assert.equal(calls.delete.length, 1);
  assert.equal(calls.delete[0].embeddedName, "Wall");
  assert.deepEqual(calls.delete[0].ids, ["wall-a"]);
  // The report carries the destroyed walls' FULL UUIDs (the link contract's
  // identity); the excluded-boundary wall and the unflagged wall survive.
  assert.deepEqual(destroyed, ["Scene.scene-blast.Wall.wall-a"]);
  assert.equal(noticeSent, true);
  assert.equal(notices.length, 1);
  console.log("1. Frontline blast: boundary containing the zone destroyed (one Wall delete call), excluded-boundary and unflagged walls untouched");
}

// ── 2. No barrier wall in the blast's zone: nothing deleted, one notice ──────

{
  const plainWall = { id: "wall-plain", uuid: "Scene.scene-blast.Wall.wall-plain", flags: {} };
  const foreignFlag = { id: "wall-foreign", uuid: "Scene.scene-blast.Wall.wall-foreign", flags: { other: { barrier: true } } };
  const { scene, calls } = makeScene({ walls: [plainWall, foreignFlag] });
  const { env, notices } = makeEnv({ zone: "frontline" });

  const { destroyed, noticeSent } = await sw25BlastBarriers(scene, { point: { x: 397, y: 550 }, env });

  assert.deepEqual(destroyed, []);
  assert.equal(calls.delete.length, 0, "no delete call without a qualifying barrier wall");
  assert.equal(noticeSent, true);
  assert.equal(notices.length, 1, "one notice says why nothing was destroyed");
  console.log("2. Unflagged/foreign walls only: nothing deleted, one notice");
}

// ── 3. Effect link cleaned (whole-object update); missing effect tolerated ───

{
  const wallA = makeWall({ id: "wall-a", spell: "ice-wall", effectId: "effect-a", boundary: ["enemy-rearguard", "frontline"] });
  const wallB = makeWall({ id: "wall-b", spell: "stone-wall", effectId: "effect-gone", boundary: ["enemy-rearguard", "frontline"] });
  const wallC = makeWall({ id: "wall-c", spell: "fire-wall", effectId: "effect-c", boundary: ["enemy-rearguard", "frontline"] });
  const { scene, calls } = makeScene({ walls: [wallA, wallB, wallC] });
  const { effect: effectA, calls: effectACalls } = makeEffect("effect-a",
    ["Scene.scene-blast.Wall.wall-a", "Scene.scene-blast.Wall.wall-other"], ["Scene.scene-blast.Region.r1"]);
  const { effect: effectC, calls: effectCCalls } = makeEffect("effect-c", ["Scene.scene-blast.Wall.wall-somewhere-else"]);
  const { env, notices } = makeEnv({ zone: "frontline", effects: new Map([["effect-a", effectA], ["effect-c", effectC]]) });

  const { destroyed } = await sw25BlastBarriers(scene, { point: { x: 397, y: 550 }, env });

  assert.deepEqual(destroyed, ["Scene.scene-blast.Wall.wall-a", "Scene.scene-blast.Wall.wall-b", "Scene.scene-blast.Wall.wall-c"]);
  // The surviving effect no longer lists the destroyed UUID; the other links
  // (walls AND regions) are preserved through ONE whole-object update - the
  // Task 5 d1 convention (the whole system.linked object is replaced).
  assert.deepEqual(effectA.system.linked.walls, ["Scene.scene-blast.Wall.wall-other"]);
  assert.deepEqual(effectA.system.linked.regions, ["Scene.scene-blast.Region.r1"]);
  assert.equal(effectACalls.update.length, 1);
  assert.deepEqual(effectACalls.update[0], {
    "system.linked": { walls: ["Scene.scene-blast.Wall.wall-other"], regions: ["Scene.scene-blast.Region.r1"] }
  });
  // The missing effect (effect-gone) is a tolerated stale link: no throw, and
  // an effect whose linked.walls never listed the destroyed UUID is not
  // written at all (effect-c keeps its one foreign wall, zero updates).
  assert.deepEqual(effectC.system.linked.walls, ["Scene.scene-blast.Wall.wall-somewhere-else"]);
  assert.equal(effectCCalls.update.length, 0);
  assert.equal(notices.length, 1);
  console.log("3. Effect link cleaned via one whole-object system.linked update (regions preserved); missing effect and unlisted UUID tolerated without writes");
}

// ── 4. The notice enumerates every destroyed wall ────────────────────────────

{
  const wallA = makeWall({ id: "wall-a", spell: "ice-wall", effectId: "effect-a", boundary: ["enemy-rearguard", "frontline"] });
  const wallB = makeWall({ id: "wall-b", spell: "stone-wall", effectId: "effect-b", boundary: ["frontline", "allied-rearguard"] });
  const { scene } = makeScene({ walls: [wallA, wallB] });
  const { env, notices } = makeEnv({ zone: "frontline" });

  await sw25BlastBarriers(scene, { point: { x: 397, y: 550 }, env });

  // A frontline blast reaches BOTH adjacent boundaries (zone membership is the
  // reach test), and the single notice lists each destroyed wall.
  assert.equal(notices.length, 1);
  assert.ok(notices[0].includes("ice-wall (Enemy Rearguard ↔ Frontline)"), `wall A enumerated: ${notices[0]}`);
  assert.ok(notices[0].includes("stone-wall (Frontline ↔ Allied Rearguard)"), `wall B enumerated: ${notices[0]}`);
  console.log("4. One notice enumerating both destroyed walls (both adjacent boundaries of the blast's zone)");
}

// ── 5. Uncalibrated scene: null zone -> nothing destroyed, one notice ────────

{
  const wallA = makeWall({ id: "wall-a", spell: "ice-wall", effectId: "effect-a", boundary: ["enemy-rearguard", "frontline"] });
  const { scene, calls } = makeScene({ src: "systems/sw25-taka/assets/maps/foreign-dungeon.png", width: 1709, height: 1200, walls: [wallA] });
  const { env, notices, zonesCalls } = makeEnv({ zone: null });

  const { destroyed, noticeSent } = await sw25BlastBarriers(scene, { point: { x: 800, y: 600 }, env });

  // The zone query was consulted with the scene and the point; its null answer
  // (uncalibrated background) destroys nothing and notices exactly once.
  assert.equal(zonesCalls.zoneOfPoint.length, 1);
  assert.equal(zonesCalls.zoneOfPoint[0].scene, scene);
  assert.deepEqual([zonesCalls.zoneOfPoint[0].x, zonesCalls.zoneOfPoint[0].y], [800, 600]);
  assert.deepEqual(destroyed, []);
  assert.equal(calls.delete.length, 0);
  assert.equal(noticeSent, true);
  assert.equal(notices.length, 1);
  console.log("5. Uncalibrated scene (null zone): nothing destroyed, no delete call, one notice");
}

// ── 6. Defaults in plain node: headless-safe without env fields ──────────────

{
  // (a) No env at all: no zone surface resolves (no game global), so nothing
  // qualifies, the default notice is a no-op, and the call still resolves.
  const wallA = makeWall({ id: "wall-a", spell: "ice-wall", effectId: "effect-a", boundary: ["enemy-rearguard", "frontline"] });
  const bareScene = makeScene({ walls: [wallA] });
  const bare = await sw25BlastBarriers(bareScene.scene, { point: { x: 397, y: 550 } });
  assert.deepEqual(bare, { destroyed: [], noticeSent: true });
  assert.equal(bareScene.calls.delete.length, 0);

  // (b) env with ONLY the zone surface (no notice, no findEffect): the wall
  // qualifies and is deleted; the default effect scan finds no game actors and
  // tolerates the missing effect; the default notice is a no-op.
  const { scene, calls } = makeScene({ walls: [makeWall({ id: "wall-a", spell: "ice-wall", effectId: "effect-a", boundary: ["enemy-rearguard", "frontline"] })] });
  const { zones } = makeZones("frontline");
  const result = await sw25BlastBarriers(scene, { point: { x: 397, y: 550 }, env: { zones } });
  assert.deepEqual(result.destroyed, ["Scene.scene-blast.Wall.wall-a"]);
  assert.equal(calls.delete.length, 1);
  console.log("6. No env -> headless no-op resolution; zones-only env -> delete runs, default effect scan tolerates the missing effect");
}

// ── 7. Dispatch consumption: kind "blast" calls the service with the ─────────
//    caster's scene/point and the forwarded env.

{
  const wallA = makeWall({ id: "wall-a", spell: "ice-wall", effectId: "effect-a", boundary: ["enemy-rearguard", "frontline"] });
  const { scene, calls } = makeScene({ walls: [wallA] });
  const { effect: effectA, calls: effectACalls } = makeEffect("effect-a", ["Scene.scene-blast.Wall.wall-a"]);
  const { env, notices, zonesCalls, notice } = makeEnv({ zone: "frontline", effects: new Map([["effect-a", effectA]]) });

  // A canvas-placeable-shaped token: its scene arrives as `parent` (the
  // mocked TokenDocument shape) and its position as `center`.
  const casterToken = { id: "token-caster", parent: scene, center: { x: 397, y: 550 } };

  const result = await sw25DispatchBarrierCast(
    sw25BarrierCastForSpell("Blast the Wall"),
    { actor: null, scene: null, casterToken, successValue: 10, successValueSource: "check" },
    env
  );

  // The blast point is the caster's position: the zone query received the
  // token's OWN scene and the token center, with the env's notice forwarded.
  assert.equal(zonesCalls.zoneOfPoint.length, 1);
  assert.equal(zonesCalls.zoneOfPoint[0].scene, scene);
  assert.deepEqual([zonesCalls.zoneOfPoint[0].x, zonesCalls.zoneOfPoint[0].y], [397, 550]);
  assert.equal(zonesCalls.zoneOfPoint[0].env.notice, notice);

  // The real sw25BlastBarriers ran underneath: the wall was deleted and the
  // surviving effect's link cleaned.
  assert.deepEqual(calls.delete[0]?.ids, ["wall-a"]);
  assert.deepEqual(effectA.system.linked.walls, []);

  // The dispatch result reports the outcome (consistent dispatch shape).
  assert.equal(result.ok, true);
  assert.equal(result.kind, "blast");
  assert.deepEqual(result.destroyed, ["Scene.scene-blast.Wall.wall-a"]);
  assert.equal(result.noticeSent, true);
  assert.equal(effectACalls.update.length, 1);
  assert.equal(notices.length, 1);
  console.log("7. Dispatch kind 'blast': token parent scene + center point, env forwarded, real service ran (delete + link clean), outcome reported");
}

// ── 8. Dispatch fallbacks: the context scene when the token has no scene ─────
//    back-reference, and an unresolvable point notices without querying.

{
  // (a) A token with a center but no scene/parent back-reference: the context
  // scene is the blast scene - the destruction proves the scene flowed through.
  const wallA = makeWall({ id: "wall-a", spell: "ice-wall", effectId: "effect-a", boundary: ["enemy-rearguard", "frontline"] });
  const { scene, calls } = makeScene({ walls: [wallA] });
  const { effect: effectA, calls: effectACalls } = makeEffect("effect-a", ["Scene.scene-blast.Wall.wall-a"]);
  const { env, notices, zonesCalls } = makeEnv({ zone: "frontline", effects: new Map([["effect-a", effectA]]) });
  const casterToken = { id: "token-caster", center: { x: 397, y: 550 } };

  const result = await sw25DispatchBarrierCast(
    sw25BarrierCastForSpell("Blast the Wall"),
    { actor: null, scene, casterToken, successValue: 10, successValueSource: "check" },
    env
  );

  assert.equal(zonesCalls.zoneOfPoint.length, 1);
  assert.equal(zonesCalls.zoneOfPoint[0].scene, scene, "the context scene is the fallback");
  assert.deepEqual([zonesCalls.zoneOfPoint[0].x, zonesCalls.zoneOfPoint[0].y], [397, 550]);
  assert.deepEqual(result.destroyed, ["Scene.scene-blast.Wall.wall-a"]);
  assert.deepEqual(calls.delete[0]?.ids, ["wall-a"]);
  assert.deepEqual(effectA.system.linked.walls, []);
  assert.equal(effectACalls.update.length, 1);
  assert.equal(result.ok, true);
  assert.equal(result.kind, "blast");
  assert.equal(notices.length, 1);

  // (b) A token without a resolvable center: no zone query at all (the point
  // never resolves), one notice, nothing destroyed.
  const bareScene = makeScene({ walls: [makeWall({ id: "wall-a", spell: "ice-wall", effectId: "effect-a", boundary: ["enemy-rearguard", "frontline"] })] });
  const bareEnv = makeEnv({ zone: "frontline" });
  const bare = await sw25DispatchBarrierCast(
    sw25BarrierCastForSpell("Blast the Wall"),
    { actor: null, scene: bareScene.scene, casterToken: { id: "token-caster" }, successValue: 10, successValueSource: "check" },
    bareEnv.env
  );
  assert.equal(bareEnv.zonesCalls.zoneOfPoint.length, 0, "an unresolvable point never reaches the zone query");
  assert.deepEqual(bare.destroyed, []);
  assert.equal(bareScene.calls.delete.length, 0);
  assert.equal(bareEnv.notices.length, 1, "the unresolvable point notices exactly once");
  assert.equal(bare.ok, true);
  assert.equal(bare.kind, "blast");
  console.log("8. Dispatch fallbacks: context scene without a token scene (destruction proves the flow); unresolvable point -> no query, one notice");
}

// ── 9. The linked cleanup is a service-owned DEC-36 write (Task 12F) ─────────

{
  // Default seam identity: the surviving effect's linked write runs inside the
  // EffectService authorization window (a direct write is cancelled live by
  // the DEC-36 write guard - the Task 12 F2 live finding).
  const wallA = makeWall({ id: "wall-a", spell: "ice-wall", effectId: "effect-a", boundary: ["enemy-rearguard", "frontline"] });
  const { scene } = makeScene({ walls: [wallA] });
  const { effect: effectA, calls: effectACalls } = makeEffect("effect-a", ["Scene.scene-blast.Wall.wall-a"]);
  const { env } = makeEnv({ zone: "frontline", effects: new Map([["effect-a", effectA]]) });

  const { destroyed } = await sw25BlastBarriers(scene, { point: { x: 397, y: 550 }, env });

  assert.deepEqual(destroyed, ["Scene.scene-blast.Wall.wall-a"]);
  assert.equal(effectACalls.update.length, 1);
  assert.deepEqual(effectACalls.inServiceWindow, [true],
    "the linked cleanup ran inside the EffectService window (default seam = the service API)");
  assert.deepEqual(effectA.system.linked.walls, []);
  console.log("9. Default linked cleanup is the service-owned DEC-36 path (window open during the write, closed after)");
}

{
  // The env.linkedWrite seam: the filter mutator's value flows through the
  // injected seam (the destroyed UUID filtered out of the surviving effect's
  // whole linked object).
  const wallA = makeWall({ id: "wall-a", spell: "ice-wall", effectId: "effect-a", boundary: ["enemy-rearguard", "frontline"] });
  const { scene } = makeScene({ walls: [wallA] });
  const { effect: effectA } = makeEffect("effect-a", ["Scene.scene-blast.Wall.wall-a", "Scene.scene-blast.Wall.kept"]);
  const routed = [];
  const { env } = makeEnv({ zone: "frontline", effects: new Map([["effect-a", effectA]]) });
  env.linkedWrite = async (effectDoc, mutator) => {
    const next = mutator(effectDoc.system?.linked ?? null);
    routed.push(next);
    if (next !== undefined) effectDoc.system.linked = next;
    return { linked: next ?? null, updated: next !== undefined };
  };

  await sw25BlastBarriers(scene, { point: { x: 397, y: 550 }, env });

  // The whole-object convention (Task 5 d1): the sibling regions list rides
  // along in the mutator's next value.
  assert.deepEqual(routed, [{ walls: ["Scene.scene-blast.Wall.kept"], regions: [] }],
    "the filtered next linked value flowed through the injected seam");
  assert.deepEqual(effectA.system.linked.walls, ["Scene.scene-blast.Wall.kept"]);
  console.log("10. env.linkedWrite seam: the cleanup routes through the injected seam with the filtered value");
}

console.log("zones-blast.test.mjs: OK - Blast the Wall (zone-membership selection, unflagged walls untouched, link cleaning, missing-effect tolerance, notice enumeration, uncalibrated scene, headless defaults, dispatch consumption) assertions passed.");
