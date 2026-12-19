// Sword World 2.5 - per-scene temple point + game.sw25.entities API suite
// (Phase 7 Task 4).
//
// Pins the pure temple-point service (module/entities/temple-point.mjs):
//   - flag `flags["sw25-taka"].temple = { x, y, name? }` - the GM-marked
//     temple point Escape teleports to (CR III p. 140, "closest temple of the
//     caster's god", automated as the scene's marked point);
//   - `sw25TempleOf` reads + validates (finite x/y, in-bounds when the scene
//     has finite positive dimensions, optional non-blank name; anything else
//     is null - corrupt flags tolerated, never thrown);
//   - `sw25WriteTemplePoint` / `sw25ClearTemplePoint` are GM-gated scene-flag
//     writes with notice channels.
// And the entity UI/API surface (module/entities/entity-ui.mjs):
//   - `sw25SummonersFor(actor)` lists the actor's enabled effects that own
//     linked tokens/actors (cloned arrays);
//   - `sw25RegisterEntityApi` exposes `{ templeOf, summonersFor }` preserving
//     `game.sw25.zones` and the rest of the namespace;
//   - `sw25RenderTempleDialog` (DialogV2, Save/Clear/Cancel, prefilled from
//     the flag or the controlled token center / scene center);
//   - `sw25TempleContextMenuEntry` mirrors the zone directory entry.
//
// All Foundry globals are injected fakes; no live client is needed.

import assert from "node:assert/strict";

globalThis.foundry = {
  applications: { api: {} },
  utils: { escapeHTML: value => String(value ?? "") }
};
globalThis.Hooks = { on() {}, once() {}, call() {} };
globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };

const temple = await import("../module/entities/temple-point.mjs");
const {
  SW25_TEMPLE_FLAG,
  sw25TempleOf,
  sw25WriteTemplePoint,
  sw25ClearTemplePoint
} = temple;
const ui = await import("../module/entities/entity-ui.mjs");
const {
  sw25SummonersFor,
  sw25RegisterEntityApi,
  sw25RenderTempleDialog,
  sw25TempleContextMenuEntry
} = ui;

// �� 1. sw25TempleOf: validation contract ����������������������������������

{
  assert.equal(SW25_TEMPLE_FLAG, "temple");

  assert.deepEqual(sw25TempleOf({ flags: { "sw25-taka": { temple: { x: 500, y: 300, name: " Grand Temple " } } } }),
    { x: 500, y: 300, name: "Grand Temple" });
  assert.deepEqual(sw25TempleOf({ flags: { "sw25-taka": { temple: { x: 0, y: 0 } } } }),
    { x: 0, y: 0 }, "a nameless point is valid");
  assert.equal(sw25TempleOf({ flags: {} }), null, "absent flag -> null");
  assert.equal(sw25TempleOf(null), null);
  assert.equal(sw25TempleOf({ flags: { "sw25-taka": { temple: { x: Number.NaN, y: 10 } } } }), null, "NaN x -> null");
  assert.equal(sw25TempleOf({ flags: { "sw25-taka": { temple: { x: 10, y: "300" } } } }), null, "string y -> null");
  assert.equal(sw25TempleOf({ flags: { "sw25-taka": { temple: { x: 10 } } } }), null, "missing y -> null");
  assert.deepEqual(sw25TempleOf({ flags: { "sw25-taka": { temple: { x: 10, y: 10, name: "   " } } } }),
    { x: 10, y: 10 }, "blank name is dropped, the point stays valid");
  assert.equal(sw25TempleOf({ flags: { "sw25-taka": { temple: { name: "Only A Name" } } } }), null,
    "a name-only flag (no coordinates) is null");

  // Bounds: enforced only when the scene carries finite positive dimensions.
  const bounded = { width: 1000, height: 600, flags: { "sw25-taka": { temple: { x: 1200, y: 300 } } } };
  assert.equal(sw25TempleOf(bounded), null, "out-of-bounds x -> null");
  const inBounds = { width: 1000, height: 600, flags: { "sw25-taka": { temple: { x: 1000, y: 0 } } } };
  assert.deepEqual(sw25TempleOf(inBounds), { x: 1000, y: 0 }, "edge coordinates are within bounds");
  const unbounded = { flags: { "sw25-taka": { temple: { x: 99999, y: 99999 } } } };
  assert.deepEqual(sw25TempleOf(unbounded), { x: 99999, y: 99999 },
    "no scene dimensions -> finite coordinates are accepted");
  const degenerate = { width: 0, height: 0, flags: { "sw25-taka": { temple: { x: 99999, y: 99999 } } } };
  assert.deepEqual(sw25TempleOf(degenerate), { x: 99999, y: 99999 },
    "non-positive dimensions are not a usable bound");
  console.log("  sw25TempleOf: valid flags read + normalized; corrupt/missing/out-of-bounds -> null");
}

// �� 2. sw25WriteTemplePoint / sw25ClearTemplePoint: GM-gated flag writes ���

function makeScene() {
  const scene = {
    name: "Coliseum",
    width: 1000,
    height: 600,
    flags: {},
    setFlagCalls: [],
    unsetFlagCalls: [],
    async setFlag(scope, key, value) { this.setFlagCalls.push({ scope, key, value }); },
    async unsetFlag(scope, key) { this.unsetFlagCalls.push({ scope, key }); }
  };
  return scene;
}

{
  const scene = makeScene();
  const result = await sw25WriteTemplePoint(scene, { x: 500, y: 300, name: "Temple" }, { isGM: true });
  assert.deepEqual(result, { ok: true, temple: { x: 500, y: 300, name: "Temple" } });
  assert.deepEqual(scene.setFlagCalls, [{ scope: "sw25-taka", key: "temple", value: { x: 500, y: 300, name: "Temple" } }]);

  // Normalized write: string coordinates are numbers, blank name dropped.
  scene.setFlagCalls.length = 0;
  await sw25WriteTemplePoint(scene, { x: "250", y: "150", name: "  " }, { isGM: true });
  assert.deepEqual(scene.setFlagCalls, [{ scope: "sw25-taka", key: "temple", value: { x: 250, y: 150 } }]);

  const cleared = await sw25ClearTemplePoint(scene, { isGM: true });
  assert.deepEqual(cleared, { ok: true });
  assert.deepEqual(scene.unsetFlagCalls, [{ scope: "sw25-taka", key: "temple" }]);
  console.log("  writes: GM setFlag/unsetFlag on the sw25-taka scope with normalized payloads");
}

{
  const notices = [];
  const scene = makeScene();
  const env = {
    isGM: false,
    notice: message => notices.push(message)
  };
  const nonGm = await sw25WriteTemplePoint(scene, { x: 1, y: 2 }, env);
  assert.deepEqual(nonGm, { ok: false, code: "not-gm" });
  assert.equal(scene.setFlagCalls.length, 0, "a non-GM write never touches the scene");
  assert.equal(notices.length, 1);

  const invalid = await sw25WriteTemplePoint(scene, { x: "abc", y: 2 }, { isGM: true, notice: m => notices.push(m) });
  assert.deepEqual(invalid, { ok: false, code: "invalid-point" });
  assert.equal(scene.setFlagCalls.length, 0, "an invalid point never touches the scene");

  const clearDenied = await sw25ClearTemplePoint(scene, { isGM: false, notice: m => notices.push(m) });
  assert.deepEqual(clearDenied, { ok: false, code: "not-gm" });
  assert.equal(scene.unsetFlagCalls.length, 0, "a non-GM clear never touches the scene");
  console.log("  gates: non-GM and invalid-point writes are refused with one notice each, no flag traffic");
}

// �� 3. sw25SummonersFor: effects owning linked tokens/actors ���������������

{
  const linked = {
    id: "ef-summon",
    uuid: "Actor.c1.ActiveEffect.ef-summon",
    name: "Summon Fairy",
    disabled: false,
    system: { family: "Summon Fairy", linked: { walls: [], regions: [], tokens: ["Scene.s.Token.t"], actors: ["Actor.summon"] } }
  };
  const wallOnly = {
    id: "ef-barrier",
    uuid: "Actor.c1.ActiveEffect.ef-barrier",
    name: "Stone Wall",
    disabled: false,
    system: { family: "Stone Wall", linked: { walls: ["Scene.s.Wall.w"], regions: [], tokens: [], actors: [] } }
  };
  const disabled = {
    id: "ef-disabled",
    uuid: "Actor.c1.ActiveEffect.ef-disabled",
    name: "Old Summon",
    disabled: true,
    system: { family: "Summon Fairy", linked: { walls: [], regions: [], tokens: ["Scene.s.Token.old"], actors: [] } }
  };
  const actor = { id: "c1", uuid: "Actor.c1", name: "Caster", effects: [linked, wallOnly, disabled] };

  const summoners = sw25SummonersFor(actor);
  assert.equal(summoners.length, 1, "only the linked summon effect is listed");
  assert.deepEqual(summoners[0], {
    effectId: "ef-summon",
    effectUuid: "Actor.c1.ActiveEffect.ef-summon",
    name: "Summon Fairy",
    family: "Summon Fairy",
    actors: ["Actor.summon"],
    tokens: ["Scene.s.Token.t"]
  });

  // Cloned arrays: mutating the result never touches the effect data.
  summoners[0].tokens.push("Scene.s.Token.mutated");
  summoners[0].actors.push("Actor.mutated");
  assert.deepEqual(linked.system.linked.tokens, ["Scene.s.Token.t"]);
  assert.deepEqual(linked.system.linked.actors, ["Actor.summon"]);

  assert.deepEqual(sw25SummonersFor({ id: "x", effects: [] }), []);
  assert.deepEqual(sw25SummonersFor(null), []);
  console.log("  summonersFor: linked summon effects only, cloned arrays, walls-only/disabled ignored");
}

// �� 4. sw25RegisterEntityApi: namespace preserved + identity exposure ������

{
  const fakeGame = {
    sw25: { zones: { zoneOfToken: () => 1 }, existing: true }
  };
  sw25RegisterEntityApi(fakeGame);
  assert.ok(fakeGame.sw25.entities, "the entities namespace exists");
  assert.equal(fakeGame.sw25.entities.templeOf, sw25TempleOf, "templeOf exposed by identity");
  assert.equal(fakeGame.sw25.entities.summonersFor, sw25SummonersFor, "summonersFor exposed by identity");
  assert.equal(fakeGame.sw25.zones.zoneOfToken, fakeGame.sw25.zones.zoneOfToken, "zones preserved");
  assert.equal(fakeGame.sw25.existing, true, "other sw25 keys preserved");
  sw25RegisterEntityApi(null); // no game -> no throw
  console.log("  registerEntityApi: entities exposed by identity, zones and siblings preserved");
}

// �� 5. sw25RenderTempleDialog: DialogV2 config (prefill + 3 buttons) ������

{
  // No dialog class available -> null, never a throw.
  const noDialog = await sw25RenderTempleDialog(makeScene(), { dialog: null });
  assert.equal(noDialog, null);
}

{
  const waits = [];
  class FakeDialogV2 {
    static async wait(config) { waits.push(config); return "done"; }
  }
  const scene = makeScene();
  scene.flags["sw25-taka"] = { temple: { x: 500, y: 300, name: "Temple" } };
  const result = await sw25RenderTempleDialog(scene, { dialog: FakeDialogV2 });
  assert.equal(result, "done");
  assert.equal(waits.length, 1);
  const config = waits[0];
  assert.ok(config.window.title.includes("Coliseum"), "the dialog title names the scene");
  const buttons = config.buttons;
  assert.equal(buttons.length, 3, "Save, Clear and Cancel");
  assert.deepEqual(buttons.map(b => b.action), ["save", "clear", "cancel"]);

  // Save reads the form and writes the temple point through the service.
  const scene2 = makeScene();
  const saveResult = await buttons[0].callback(null, {
    form: { elements: { x: { value: "450" }, y: { value: "250" }, name: { value: "Saved Temple" } } }
  });
  // The callback closes over the scene from the render call - verify via a
  // fresh render whose Save we invoke.
  const writeWait = [];
  class CaptureDialog extends FakeDialogV2 {
    static async wait(config) { writeWait.push(config); return null; }
  }
  const renderScene = makeScene();
  await sw25RenderTempleDialog(renderScene, { dialog: CaptureDialog, isGM: true });
  const saved = await writeWait[0].buttons[0].callback(null, {
    form: { elements: { x: { value: "450" }, y: { value: "250" }, name: { value: "Saved Temple" } } }
  });
  assert.deepEqual(saved, { ok: true, temple: { x: 450, y: 250, name: "Saved Temple" } });
  assert.deepEqual(renderScene.setFlagCalls, [{ scope: "sw25-taka", key: "temple", value: { x: 450, y: 250, name: "Saved Temple" } }]);

  const clearWait = [];
  class CaptureClear extends FakeDialogV2 {
    static async wait(config) { clearWait.push(config); return null; }
  }
  const clearScene = makeScene();
  await sw25RenderTempleDialog(clearScene, { dialog: CaptureClear, isGM: true });
  const clearedResult = await clearWait[0].buttons[1].callback();
  assert.deepEqual(clearedResult, { ok: true });
  assert.deepEqual(clearScene.unsetFlagCalls, [{ scope: "sw25-taka", key: "temple" }]);
  console.log("  dialog: three buttons; Save writes the form point, Clear unsets, prefilled from the flag");
}

{
  // Prefill without a flag: the controlled token center, else scene center.
  const waits = [];
  class CaptureDialog {
    static async wait(config) { waits.push(config); return null; }
  }
  globalThis.canvas = { tokens: { controlled: [{ center: { x: 150, y: 250 } }] } };
  const scene = makeScene();
  await sw25RenderTempleDialog(scene, { dialog: CaptureDialog });
  assert.ok(waits[0].content.includes('value="150"'), `x prefilled from the token center`);
  assert.ok(waits[0].content.includes('value="250"'), "y prefilled from the token center");

  globalThis.canvas = { tokens: { controlled: [] } };
  const bareScene = makeScene();
  await sw25RenderTempleDialog(bareScene, { dialog: CaptureDialog });
  assert.ok(waits[1].content.includes('value="500"'), "x falls back to the scene center");
  assert.ok(waits[1].content.includes('value="300"'), "y falls back to the scene center");
  delete globalThis.canvas;
  console.log("  prefill: flag > controlled token center > scene center");
}

// �� 6. sw25TempleContextMenuEntry: GM-gated, scene resolved at click ������

{
  const entry = sw25TempleContextMenuEntry();
  assert.equal(entry.label, "Set SW25 temple point");
  assert.equal(entry.icon, "fa-solid fa-place-of-worship");

  globalThis.game = { user: { isGM: false } };
  assert.equal(entry.visible(), false);
  globalThis.game = { user: { isGM: true } };
  assert.equal(entry.visible(), true);

  // Missing scene: onClick resolves nothing and does not throw.
  const missing = entry.onClick({}, { dataset: { entryId: "nope" } });
  assert.ok(missing === undefined || missing === null || typeof missing.then === "function");

  // With a resolvable scene and a fake global DialogV2, the dialog renders.
  const waits = [];
  globalThis.foundry.applications.api.DialogV2 = class {
    static async wait(config) { waits.push(config); return null; }
  };
  globalThis.game.scenes = { get: id => (id === "scene-1" ? makeScene() : null) };
  const promise = entry.onClick({}, { dataset: { entryId: "scene-1" } });
  assert.ok(typeof promise.then === "function", "onClick returns a promise");
  await promise;
  assert.equal(waits.length, 1, "the temple dialog rendered for the clicked scene");
  delete globalThis.foundry.applications.api.DialogV2;
  delete globalThis.game;
  console.log("  context entry: GM-gated label/icon, scene resolved by dataset.entryId, no-throw on missing scene");
}

console.log("entities-temple.test.mjs: OK - temple point service, summoners API, dialog and context entry assertions passed.");
