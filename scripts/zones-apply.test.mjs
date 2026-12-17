// Sword World 2.5 - region application suite (Phase 6 zones, Task 2).
//
// Pins module/zones/zone-apply.mjs, the scene-document layer that turns the
// pure zone math (Task 1: zone-templates + zone-service) into native v14
// Region documents on a scene:
//   - sw25ApplyZoneTemplate(scene, env) resolves the template from the
//     scene's CURRENT background basename (sw25ZoneTemplateFor), computes the
//     three partition rects (sw25ZoneRects) and replaces every region flagged
//     flags["sw25-taka"].zone with three rectangle regions named after
//     SW25_ZONE_LABELS; the flag payload records { id, template } (the
//     resolved table key, or null for the fallback).
//   - Replace semantics: flagged regions are deleted FIRST, then the three
//     new regions are created in one scene.createEmbeddedDocuments call;
//     unflagged regions (drawings etc.) are never touched.
//   - Unknown OR stale background (the map was swapped after a previous
//     apply) -> fallback partition + a notice mentioning the fallback; the
//     rects are never resolved from stale flags against the wrong map.
//   - Only a GM may apply (env.isGM, default: a lazy game.user.isGM read):
//     a non-GM call notices and rejects without touching any document.
//
// The suite runs in plain node: the scene is a mock recording its
// createEmbeddedDocuments/deleteEmbeddedDocuments calls, and all Foundry
// access in the module stays behind the injectable env or lazy references,
// so no Foundry global is ever touched here.

import assert from "node:assert/strict";

const { SW25_ZONE_LABELS } = await import("../module/zones/zone-templates.mjs");
const { sw25ZoneRects } = await import("../module/zones/zone-service.mjs");
const { sw25ApplyZoneTemplate } = await import("../module/zones/zone-apply.mjs");

// ── Mock helpers ─────────────────────────────────────────────────────────────

// A fake scene: records every embedded-document call with a sequence number
// (so the delete-before-create order is observable) and carries an array of
// fake region docs as its regions collection.
function makeScene({ src, width = 794, height = 1123, regions = [] } = {}) {
  const calls = { create: [], remove: [], seq: 0 };
  let createdCount = 0;
  const scene = {
    name: "Zone Test Scene",
    width,
    height,
    background: { src },
    regions,
    createEmbeddedDocuments: async (embeddedName, payloads) => {
      calls.create.push({ seq: ++calls.seq, embeddedName, payloads });
      return payloads.map((payload) => ({ id: `region-new-${++createdCount}`, ...payload }));
    },
    deleteEmbeddedDocuments: async (embeddedName, ids) => {
      calls.remove.push({ seq: ++calls.seq, embeddedName, ids });
      return [];
    }
  };
  return { scene, calls };
}

// GM env with recorded notices (throttleKey is caller-scoped passthrough).
function makeEnv({ isGM = true } = {}) {
  const notices = [];
  return {
    env: { isGM, notice: (message) => notices.push(message), throttleKey: "zones-test" },
    notices
  };
}

// A fake region document: zone-flagged docs carry the system's zone flag,
// drawing-style docs carry only foreign flags.
function regionDoc(id, { zoneId, template } = {}) {
  return {
    id,
    name: zoneId ? `Zone ${id}` : `Drawing ${id}`,
    flags: zoneId
      ? { "sw25-taka": { zone: { id: zoneId, template } } }
      : { core: { drawing: true } }
  };
}

// Expected create payloads for a rect set (flag template key passed through).
// The v14 region schema is `shapes` (an array of BaseShapeData) - the Task 12
// F1 live finding: the singular `shape` key yields a geometry-less region.
const toPayloads = (rects, templateKey) =>
  rects.map((zone) => ({
    name: SW25_ZONE_LABELS[zone.id],
    shapes: [{ type: "rectangle", x: zone.x, y: zone.y, width: zone.width, height: zone.height }],
    flags: { "sw25-taka": { zone: { id: zone.id, template: templateKey } } }
  }));

// ── 1. Coliseum background -> the exact Task-1 payloads ──────────────────────

{
  const { scene, calls } = makeScene({ src: "systems/sw25-taka/assets/maps/coliseum-map.webp" });
  const { env, notices } = makeEnv();
  const result = await sw25ApplyZoneTemplate(scene, env);

  // One createEmbeddedDocuments("Region", payloads) call carrying the three
  // coliseum bands (Task 1's pinned rect numbers: edges 0/267/848).
  assert.equal(calls.create.length, 1);
  assert.equal(calls.remove.length, 0);
  assert.equal(calls.create[0].embeddedName, "Region");
  assert.deepEqual(calls.create[0].payloads, [
    {
      name: "Enemy Rearguard",
      shapes: [{ type: "rectangle", x: 0, y: 0, width: 794, height: 267 }],
      flags: { "sw25-taka": { zone: { id: "enemy-rearguard", template: "coliseum-map.webp" } } }
    },
    {
      name: "Frontline",
      shapes: [{ type: "rectangle", x: 0, y: 267, width: 794, height: 581 }],
      flags: { "sw25-taka": { zone: { id: "frontline", template: "coliseum-map.webp" } } }
    },
    {
      name: "Allied Rearguard",
      shapes: [{ type: "rectangle", x: 0, y: 848, width: 794, height: 275 }],
      flags: { "sw25-taka": { zone: { id: "allied-rearguard", template: "coliseum-map.webp" } } }
    }
  ]);
  assert.deepEqual(result, {
    created: ["region-new-1", "region-new-2", "region-new-3"],
    removed: [],
    fallback: false
  });
  // A calibrated apply is silent: only the fallback path notices.
  assert.equal(notices.length, 0);
  console.log("1. Coliseum background -> one Region create call with the exact Task-1 rect numbers, names and zone flags");
}

// ── 2. Replace semantics (flagged regions deleted first, drawings kept) ──────

{
  const regions = [
    regionDoc("zone-old-1", { zoneId: "enemy-rearguard", template: "coliseum-map.webp" }),
    regionDoc("zone-old-2", { zoneId: "frontline", template: "coliseum-map.webp" }),
    regionDoc("drawing-1")
  ];
  const { scene, calls } = makeScene({ src: "systems/sw25-taka/assets/maps/coliseum-map.webp", regions });
  const { env } = makeEnv();
  const result = await sw25ApplyZoneTemplate(scene, env);

  // Exactly the flagged ids go to the delete call - the unflagged drawing
  // region is never named - and the delete happens BEFORE the create.
  assert.equal(calls.remove.length, 1);
  assert.equal(calls.remove[0].embeddedName, "Region");
  assert.deepEqual(calls.remove[0].ids, ["zone-old-1", "zone-old-2"]);
  assert.equal(calls.create.length, 1);
  assert.equal(calls.create[0].payloads.length, 3);
  assert.ok(calls.remove[0].seq < calls.create[0].seq, "flagged regions must be deleted before the new ones are created");
  assert.deepEqual(result.removed, ["zone-old-1", "zone-old-2"]);
  assert.equal(result.created.length, 3);
  assert.equal(result.fallback, false);
  console.log("2. Replace semantics: exactly the flagged region ids deleted first, then the three new regions created");
}

// ── 3. Unknown background -> fallback partition + fallback notice ────────────

{
  const { scene, calls } = makeScene({
    src: "systems/sw25-taka/assets/maps/foreign-dungeon.png",
    width: 1709,
    height: 1200
  });
  const { env, notices } = makeEnv();
  const result = await sw25ApplyZoneTemplate(scene, env);

  assert.equal(result.fallback, true);
  assert.equal(calls.remove.length, 0);
  const expected = toPayloads(sw25ZoneRects(null, { width: 1709, height: 1200 }).zones, null);
  assert.deepEqual(calls.create[0].payloads, expected);
  assert.ok(
    notices.some((message) => /fallback/i.test(message)),
    `a notice mentioning the fallback was expected, got: ${JSON.stringify(notices)}`
  );
  console.log("3. Unknown background -> fallback equal thirds created (flag template: null) + a notice mentioning the fallback");
}

// ── 4. Non-GM call -> rejection with notice, no document calls ───────────────

{
  const { scene, calls } = makeScene({ src: "systems/sw25-taka/assets/maps/coliseum-map.webp" });
  const { env, notices } = makeEnv({ isGM: false });
  await assert.rejects(() => sw25ApplyZoneTemplate(scene, env), /GM/);
  assert.equal(calls.create.length, 0);
  assert.equal(calls.remove.length, 0);
  assert.equal(notices.length, 1);
  console.log("4. isGM: false -> rejection with a notice, createEmbeddedDocuments/deleteEmbeddedDocuments never called");
}

// ── 5. Stale background (swapped after a previous apply) -> fallback ─────────

{
  // Regions applied earlier against the coliseum; the background was then
  // swapped to a foreign map. Same scene dims as the coliseum, so the ONLY
  // way to produce coliseum numbers would be wrongly trusting the stale
  // flags - the fallback thirds prove the rects come from the CURRENT
  // background (which resolves to nothing).
  const regions = [
    regionDoc("stale-1", { zoneId: "enemy-rearguard", template: "coliseum-map.webp" }),
    regionDoc("stale-2", { zoneId: "frontline", template: "coliseum-map.webp" })
  ];
  const { scene, calls } = makeScene({
    src: "systems/sw25-taka/assets/maps/old-ruins-map.webp",
    regions
  });
  const { env, notices } = makeEnv();
  const result = await sw25ApplyZoneTemplate(scene, env);

  assert.equal(result.fallback, true);
  assert.deepEqual(result.removed, ["stale-1", "stale-2"]);
  const expected = toPayloads(sw25ZoneRects(null, { width: 794, height: 1123 }).zones, null);
  assert.deepEqual(calls.create[0].payloads, expected);
  assert.ok(notices.some((message) => /fallback/i.test(message)));
  console.log("5. Stale background -> stale flagged regions removed, fallback thirds created, never the wrong map's rects");
}

// ── 6. Defaults in plain node (no env) -> lazy isGM, no Foundry touch ────────

{
  const { scene, calls } = makeScene({ src: "systems/sw25-taka/assets/maps/coliseum-map.webp" });
  // No env at all: the lazy isGM default must resolve to false outside
  // Foundry (globalThis.game is undefined) and reject without throwing a
  // ReferenceError or touching a document.
  await assert.rejects(() => sw25ApplyZoneTemplate(scene), /GM/);
  assert.equal(calls.create.length, 0);
  assert.equal(calls.remove.length, 0);
  console.log("6. No env in plain node -> the lazy isGM default resolves false: rejection without touching Foundry");
}

// ── 7. The default notice (no env) is the lazy ui warn (Task 12F F3) ─────────

{
  // The bare macro API (game.sw25.zones.applyTemplate) is exposed env-less:
  // its DEFAULT notice must warn through globalThis.ui.notifications.warn
  // (the established lazy pattern, cf. the DEC-36 guard's own notice) and
  // stay silent headless (no ui global).
  const warns = [];
  globalThis.game = { user: { isGM: true } };
  globalThis.ui = { notifications: { warn: (message) => warns.push(message) } };
  try {
    const { scene, calls } = makeScene({
      src: "systems/sw25-taka/assets/maps/foreign-dungeon.png",
      width: 1709,
      height: 1200
    });
    const result = await sw25ApplyZoneTemplate(scene);
    assert.equal(result.fallback, true);
    assert.equal(calls.create.length, 1);
    assert.equal(warns.length, 1, "the default notice warned through the lazy ui global");
    assert.ok(/fallback/i.test(warns[0]), `the fallback notice reached ui.notifications.warn: ${warns[0]}`);
  } finally {
    delete globalThis.game;
    delete globalThis.ui;
  }

  // Headless (no ui global at all): the same env-less call stays a silent
  // no-op notice - it resolves without a ReferenceError (the GM gate rides a
  // bare game global; ui stays undefined).
  globalThis.game = { user: { isGM: true } };
  try {
    const bare = makeScene({
      src: "systems/sw25-taka/assets/maps/foreign-dungeon.png",
      width: 1709,
      height: 1200
    });
    const bareResult = await sw25ApplyZoneTemplate(bare.scene);
    assert.equal(bareResult.fallback, true);
    assert.equal(bare.calls.create.length, 1);
  } finally {
    delete globalThis.game;
  }
  console.log("7. No env -> the default notice warns through the lazy ui global; headless (no ui) stays a silent no-op");
}

console.log("zones-apply.test.mjs: OK - region application (coliseum payloads, replace semantics, unknown/stale fallback, GM gate, injectable defaults) assertions passed.");
