// Sword World 2.5 - GM zone tool suite (Phase 6 zones, Task 3).
//
// Pins module/zones/zone-ui.mjs, the UI/API layer over the zone math (Task 1)
// and region application (Task 2):
//   - sw25RegisterZoneApi() installs game.sw25.zones with EXACTLY the six
//     functions { applyTemplate, zoneOfPoint, zoneOfToken, tokensInZone,
//     zonesAdjacent, zoneRange } - applyTemplate/zonesAdjacent/zoneRange are
//     the Task 1/2 services by identity; the three scene-level queries are
//     built here (template resolved from scene.background.src).
//   - Query semantics on a scene whose background has no calibrated template
//     (unknown or stale basename): every query returns null/empty and one
//     THROTTLED notice is posted per scene (never silent, never spammy;
//     spec design §1) - membership is never resolved against the wrong map.
//   - sw25RenderApplyDialog(scene, env) previews the three partition rects
//     (template or fallback) in a DialogV2 wait dialog and applies on
//     confirm through sw25ApplyZoneTemplate with the caller's env forwarded.
//     The dialog class is env-injectable (env.dialog); without one the call
//     resolves null (headless-safe, the project's established pattern).
//   - sw25ZoneContextMenuEntry(scene) is the v14 ContextMenuEntry
//     ({ label, icon, visible, onClick }) for the scene directory, GM-gated
//     through visible.
//
// The suite runs in plain node: the dialog is a fake class capturing the
// DialogV2.wait options, the scene is a mock recording its document calls,
// and every Foundry read stays behind injectable env fields or lazy global
// reads - no Foundry global is touched and no DOM is asserted.

import assert from "node:assert/strict";

const {
  sw25ZoneContextMenuEntry,
  sw25RenderApplyDialog,
  sw25RegisterZoneApi
} = await import("../module/zones/zone-ui.mjs");
const { sw25ApplyZoneTemplate } = await import("../module/zones/zone-apply.mjs");
const { sw25ZonesAdjacent, sw25ZoneRange } = await import("../module/zones/zone-service.mjs");

// ── Mock helpers ─────────────────────────────────────────────────────────────

// A fake scene: background.src + dims drive the template resolution; tokens
// are TokenDocument-like mocks (getCenterPoint -> scene-px center).
function makeScene({ id, name = "Zone UI Scene", src, width = 794, height = 1123, tokens = [] } = {}) {
  const calls = { create: [], remove: [] };
  let createdCount = 0;
  const scene = {
    id,
    name,
    width,
    height,
    background: { src },
    tokens,
    regions: [],
    createEmbeddedDocuments: async (embeddedName, payloads) => {
      calls.create.push({ embeddedName, payloads });
      return payloads.map((payload) => ({ id: `region-new-${++createdCount}`, ...payload }));
    },
    deleteEmbeddedDocuments: async (embeddedName, ids) => {
      calls.remove.push({ embeddedName, ids });
      return [];
    }
  };
  return { scene, calls };
}

// A TokenDocument-like mock: scene-px center via the v14 document API.
function makeToken(name, x, y) {
  return { name, getCenterPoint: () => ({ x, y }) };
}

// Env with recorded notices (the one field name every zone-ui path consumes).
function makeEnv({ isGM = true, dialog } = {}) {
  const notices = [];
  return { env: { isGM, notice: (message) => notices.push(message), dialog }, notices };
}

// Fake DialogV2-compatible class: records the wait config, returns a marker.
function makeFakeDialog() {
  const captured = [];
  class FakeDialog {
    static async wait(options) {
      captured.push(options);
      return "apply";
    }
  }
  return { FakeDialog, captured };
}

const COLISEUM_SRC = "systems/sw25-taka/assets/maps/coliseum-map.webp";

// ── 1. Module exports the three surface functions ────────────────────────────

{
  assert.equal(typeof sw25ZoneContextMenuEntry, "function", "sw25ZoneContextMenuEntry must be exported");
  assert.equal(typeof sw25RenderApplyDialog, "function", "sw25RenderApplyDialog must be exported");
  assert.equal(typeof sw25RegisterZoneApi, "function", "sw25RegisterZoneApi must be exported");
  console.log("1. zone-ui.mjs exports sw25ZoneContextMenuEntry, sw25RenderApplyDialog and sw25RegisterZoneApi");
}

// ── 2. sw25RegisterZoneApi installs exactly the six API functions ─────────────

{
  const fakeGame = { sw25: { importer: "existing" } };
  sw25RegisterZoneApi(fakeGame);
  const zones = fakeGame.sw25.zones;
  assert.deepEqual(
    Object.keys(zones).sort(),
    ["applyTemplate", "tokensInZone", "zoneOfPoint", "zoneOfToken", "zoneRange", "zonesAdjacent"],
    "game.sw25.zones must expose exactly the six API functions"
  );
  for (const key of Object.keys(zones)) assert.equal(typeof zones[key], "function", `${key} must be a function`);
  // The Task 1/2 services are exposed by identity - no wrappers to drift.
  assert.equal(zones.applyTemplate, sw25ApplyZoneTemplate, "applyTemplate must be sw25ApplyZoneTemplate itself");
  assert.equal(zones.zonesAdjacent, sw25ZonesAdjacent, "zonesAdjacent must be sw25ZonesAdjacent itself");
  assert.equal(zones.zoneRange, sw25ZoneRange, "zoneRange must be sw25ZoneRange itself");
  // Existing game.sw25 members survive (init assigns importer/mkRegistry first).
  assert.equal(fakeGame.sw25.importer, "existing", "sw25RegisterZoneApi must not clobber existing game.sw25 members");
  console.log("2. sw25RegisterZoneApi: exactly the six functions on fakeGame.sw25.zones, services by identity, existing members preserved");
}

// ── 3. sw25RegisterZoneApi headless default (no game) is a safe no-op ─────────

{
  assert.doesNotThrow(() => sw25RegisterZoneApi(), "no-argument call outside Foundry must not throw");
  console.log("3. sw25RegisterZoneApi with no game global (plain node) -> safe no-op, no throw");
}

// ── 4. zoneOfPoint: calibrated membership, half-open boundary, unknown map ────

{
  const { scene } = makeScene({ id: "scene-coliseum", src: COLISEUM_SRC });
  const { notices } = makeEnv();
  const fakeGame = { sw25: {} };
  sw25RegisterZoneApi(fakeGame);

  assert.equal(fakeGame.sw25.zones.zoneOfPoint(scene, 400, 100), "enemy-rearguard");
  assert.equal(fakeGame.sw25.zones.zoneOfPoint(scene, 400, 500), "frontline");
  assert.equal(fakeGame.sw25.zones.zoneOfPoint(scene, 400, 1000), "allied-rearguard");
  // Half-open boundaries (Task 1 semantics preserved through the query layer).
  assert.equal(fakeGame.sw25.zones.zoneOfPoint(scene, 400, 267), "frontline");
  assert.equal(fakeGame.sw25.zones.zoneOfPoint(scene, 400, 848), "allied-rearguard");
  assert.equal(notices.length, 0, "a calibrated lookup never notices");
  console.log("4. zoneOfPoint on the calibrated coliseum: the three bands resolve, half-open boundaries hold, silent");
}

// ── 5. zoneOfPoint on an unknown background: null + one throttled notice ──────

{
  const fakeGame = { sw25: {} };
  sw25RegisterZoneApi(fakeGame);
  const { scene } = makeScene({ id: "scene-unknown-a", src: "maps/foreign-dungeon.png" });
  const { env, notices } = makeEnv();
  const zoneOfPoint = fakeGame.sw25.zones.zoneOfPoint;

  assert.equal(zoneOfPoint(scene, 400, 500, env), null, "an uncalibrated scene resolves no zone");
  assert.equal(zoneOfPoint(scene, 10, 10, env), null);
  assert.equal(notices.length, 1, `one throttled notice for repeated lookups on one scene, got ${notices.length}`);
  assert.match(notices[0], /calibrated zone template/);
  // A DIFFERENT scene gets its own notice window (keyed per scene).
  const other = makeScene({ id: "scene-unknown-b", src: "maps/another-foreign.png" }).scene;
  assert.equal(zoneOfPoint(other, 400, 500, env), null);
  assert.equal(notices.length, 2, "a second uncalibrated scene notices again (per-scene throttle key)");
  // No scene object at all: a silent null (a caller bug, not a map problem).
  assert.equal(zoneOfPoint(null, 1, 2, env), null);
  assert.equal(notices.length, 2, "a missing scene never produces the uncalibrated-scene notice");
  console.log("5. zoneOfPoint on unknown backgrounds: null + one throttled notice per scene, missing scene stays silent");
}

// ── 6. zoneOfToken reads the token's scene + document center ──────────────────

{
  const fakeGame = { sw25: {} };
  sw25RegisterZoneApi(fakeGame);
  const { scene } = makeScene({ id: "scene-token-zone", src: COLISEUM_SRC });
  const { env, notices } = makeEnv();
  const zoneOfToken = fakeGame.sw25.zones.zoneOfToken;

  assert.equal(zoneOfToken({ getCenterPoint: () => ({ x: 400, y: 100 }), scene }, env), "enemy-rearguard");
  assert.equal(zoneOfToken({ getCenterPoint: () => ({ x: 400, y: 1000 }), scene }, env), "allied-rearguard");
  assert.equal(notices.length, 0);
  // Unknown background -> null + the throttled notice (never wrong-map zones).
  const foreign = makeScene({ id: "scene-token-foreign", src: "maps/foreign-dungeon.png" }).scene;
  assert.equal(zoneOfToken({ getCenterPoint: () => ({ x: 400, y: 1000 }), scene: foreign }, env), null);
  assert.equal(notices.length, 1);
  // A token without a resolvable center stays a silent null.
  assert.equal(zoneOfToken({ scene }, env), null);
  assert.equal(notices.length, 1);
  assert.equal(zoneOfToken(null, env), null);
  console.log("6. zoneOfToken: document center + token scene resolve the band; unknown background -> null + notice");
}

// ── 7. tokensInZone filters the scene's tokens through zoneOfPoint ────────────

{
  const fakeGame = { sw25: {} };
  sw25RegisterZoneApi(fakeGame);
  const tokensInZone = fakeGame.sw25.zones.tokensInZone;
  const tokens = [
    makeToken("Lola", 400, 1000),     // allied rearguard
    makeToken("Goblin A", 400, 100),  // enemy rearguard
    makeToken("Goblin B", 400, 500),  // frontline
    makeToken("Goblin C", 400, 200)   // enemy rearguard (past the 267 boundary)
  ];
  const { scene } = makeScene({ id: "scene-tokens", src: COLISEUM_SRC, tokens });
  const { env, notices } = makeEnv();

  const inEnemy = tokensInZone(scene, "enemy-rearguard", env).map((token) => token.name);
  assert.deepEqual(inEnemy, ["Goblin A", "Goblin C"]);
  assert.equal(tokensInZone(scene, "frontline", env).length, 1);
  assert.equal(tokensInZone(scene, "allied-rearguard", env).length, 1);
  assert.equal(notices.length, 0, "a calibrated filter never notices");
  // Unknown background: empty + the throttled notice (one per scene).
  const foreign = makeScene({ id: "scene-tokens-foreign", src: "maps/foreign-dungeon.png", tokens }).scene;
  assert.deepEqual(tokensInZone(foreign, "frontline", env), []);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /calibrated zone template/);
  console.log("7. tokensInZone: only the tokens whose centers fall in the band; unknown background -> [] + notice");
}

// ── 8. zonesAdjacent / zoneRange are the Task 1 graph, passthrough ────────────

{
  const fakeGame = { sw25: {} };
  sw25RegisterZoneApi(fakeGame);
  const zones = fakeGame.sw25.zones;
  assert.equal(zones.zonesAdjacent("frontline", "enemy-rearguard"), true);
  assert.equal(zones.zonesAdjacent("enemy-rearguard", "allied-rearguard"), false);
  assert.equal(zones.zoneRange("enemy-rearguard", "allied-rearguard"), 2);
  assert.equal(zones.zoneRange("frontline", "allied-rearguard"), 1);
  assert.equal(zones.zoneRange("nonsense", "frontline"), null);
  console.log("8. zonesAdjacent/zoneRange through the namespace: the Task 1 adjacency/range graph");
}

// ── 9. Context-menu entry shape + GM gate (headless visible = false) ──────────

{
  const { scene } = makeScene({ id: "scene-context", src: COLISEUM_SRC });
  const entry = sw25ZoneContextMenuEntry(scene);
  assert.equal(entry.label, "Apply SW25 zones");
  assert.equal(typeof entry.icon, "string");
  assert.equal(typeof entry.visible, "function", "the GM gate rides the entry's visible condition");
  assert.equal(typeof entry.onClick, "function");
  // Headless (no game global): the gate resolves to NOT a GM - fail-safe.
  assert.equal(entry.visible(), false);
  // onClick without a live DialogV2 resolves without touching anything.
  await assert.doesNotReject(() => entry.onClick(null, null));
  console.log("9. sw25ZoneContextMenuEntry: v14 entry shape, 'Apply SW25 zones' label, fail-safe GM gate, headless-safe onClick");
}

// ── 10. Apply dialog: preview of the three rects, apply on confirm ────────────

{
  const { FakeDialog, captured } = makeFakeDialog();
  const { scene, calls } = makeScene({ id: "scene-dialog", name: "Coliseum", src: COLISEUM_SRC });
  const { env, notices } = makeEnv({ dialog: FakeDialog });
  const answer = await sw25RenderApplyDialog(scene, env);

  assert.equal(answer, "apply", "the dialog resolves to the injected wait() result");
  assert.equal(captured.length, 1);
  const options = captured[0];
  assert.ok(options.window.title.includes("Coliseum"), "the window title names the scene");
  for (const label of ["Enemy Rearguard", "Frontline", "Allied Rearguard"]) {
    assert.ok(options.content.includes(label), `the preview must list the ${label} rect`);
  }
  assert.ok(options.content.includes("coliseum-map.webp"), "the preview names the resolved template");
  assert.doesNotMatch(options.content, /fallback/i, "a calibrated preview never mentions the fallback");
  const applyButton = options.buttons.find((button) => button.action === "apply");
  assert.ok(applyButton, "an apply button exists");
  assert.ok(options.buttons.some((button) => button.action === "cancel"), "a cancel button exists");
  // Confirm routes through sw25ApplyZoneTemplate with the caller's env.
  const result = await applyButton.callback();
  assert.deepEqual(result.created.length, 3);
  assert.equal(result.fallback, false);
  assert.equal(calls.create.length, 1);
  assert.equal(calls.create[0].embeddedName, "Region");
  assert.equal(calls.create[0].payloads.length, 3);
  assert.equal(notices.length, 0, "a calibrated apply is silent");
  console.log("10. Apply dialog (calibrated): previews the three rects + template name, confirm applies 3 regions via the injected env");
}

// ── 11. Apply dialog: unknown background previews the fallback ────────────────

{
  const { FakeDialog, captured } = makeFakeDialog();
  const { scene, calls } = makeScene({
    id: "scene-dialog-fallback",
    src: "maps/foreign-dungeon.png",
    width: 1709,
    height: 1200
  });
  const { env, notices } = makeEnv({ dialog: FakeDialog });
  await sw25RenderApplyDialog(scene, env);

  const options = captured[0];
  assert.match(options.content, /fallback/i, "an uncalibrated preview tells the GM the fallback partition will be applied");
  const result = await options.buttons.find((button) => button.action === "apply").callback();
  assert.equal(result.fallback, true);
  assert.equal(calls.create[0].payloads.length, 3);
  assert.equal(notices.length, 1, "the fallback apply notice reaches the injected notice");
  assert.match(notices[0], /fallback/i);
  console.log("11. Apply dialog (unknown background): fallback preview + notice on apply, three regions still created");
}

// ── 12. Apply dialog: env forwarding keeps the GM gate intact ─────────────────

{
  const { FakeDialog, captured } = makeFakeDialog();
  const { scene, calls } = makeScene({ id: "scene-dialog-nongm", src: COLISEUM_SRC });
  const { env, notices } = makeEnv({ isGM: false, dialog: FakeDialog });
  await sw25RenderApplyDialog(scene, env);
  await assert.rejects(
    () => captured[0].buttons.find((button) => button.action === "apply").callback(),
    /GM/,
    "a non-GM apply is rejected by the Task 2 gate through the forwarded env"
  );
  assert.equal(calls.create.length, 0);
  assert.equal(calls.remove.length, 0);
  assert.equal(notices.length, 1);
  console.log("12. Apply dialog with isGM: false -> the confirm rejects with a notice, no document calls");
}

// ── 13. Apply dialog headless default (no env.dialog, no Foundry) -> null ─────

{
  const { scene } = makeScene({ id: "scene-dialog-headless", src: COLISEUM_SRC });
  assert.equal(await sw25RenderApplyDialog(scene), null, "without an injectable dialog the call resolves null");
  console.log("13. sw25RenderApplyDialog without env.dialog in plain node -> null, no Foundry global touched");
}

console.log("zones-ui.test.mjs: OK - GM zone tool (six-function game.sw25.zones namespace, template-gated queries with throttled notices, DialogV2 apply preview/confirm, GM-gated context entry) assertions passed.");
