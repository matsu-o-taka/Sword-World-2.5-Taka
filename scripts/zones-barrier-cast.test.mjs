// Sword World 2.5 - barrier cast wiring suite (Phase 6 zones/barriers, Task 6
// + the Task 12G final-review notice wiring).
//
// Pins module/zones/barrier-cast-applications.mjs, the name-keyed cast table +
// the caster-anchored dispatch that the createCastEffects branch (spell-cast.mjs)
// consumes for the barrier spells:
//   - SW25_BARRIER_CAST: the verbatim plan table (Ice/Stone/Fire Wall barriers,
//     Blast the Wall, Light) and sw25BarrierCastForSpell (case-insensitive trim;
//     "Blade Barrier" is NOT a barrier cast - CR II p. 132 target-anchored aura).
//   - sw25DispatchBarrierCast for kind "barrier": asks which boundary through the
//     env-injectable dialog (options = the adjacent-zone pairings that include the
//     caster's zone, default = the caster's canonically-first neighbor pairing),
//     creates the owning sw25Effect through the established EffectService apply
//     path (rounds scale + combat anchor; manual minutes fallback out of combat),
//     then calls sw25CreateBarrierWall with the chosen boundary and notices the
//     wall's durability ("Defense 15 / HP 90", CR III p. 125).
//   - Dialog cancelled -> no effect, no wall, one notice.
//   - kind "light" dispatches for real since Task 9 (the caster's zone resolves
//     first: unresolvable -> one notice, nothing created; the deep light
//     behavior is pinned by scripts/zones-light.test.mjs); the kind "blast"
//     row dispatches for real since Task 8 (pinned in depth by
//     scripts/zones-blast.test.mjs - here only the shallow shape).
// Task 12G (final-review I-1): the zone cast notice no longer runs in the
// barrier branch (a barrier cast has no cast target, so that call could only
// resolve permissive — dead weight); the target-bearing cast path of
// createCastEffects carries the advisory wiring instead, pinned behaviorally
// in sections 10-13 through the REAL notice chain.
//
// The suite runs in plain node: the scene/effect/actor are mocks, the zone query
// surface, the boundary dialog, the effect application and the anchor resolution
// arrive through the injectable env, so no Foundry global is ever touched. The
// real sw25CreateBarrierWall runs underneath (the dispatch calls it directly),
// so the wall assertions exercise the Task 5 service for real.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SW25_ZONE_IDS } from "../module/zones/zone-templates.mjs";

const { SW25_BARRIER_CAST, sw25BarrierCastForSpell, sw25DispatchBarrierCast } = await import(
  "../module/zones/barrier-cast-applications.mjs"
);

// ── Mock helpers ─────────────────────────────────────────────────────────────

// A fake scene: records every embedded-document call (the real barrier wall
// service writes through it; the coliseum calibration yields the y=267 line).
function makeScene() {
  const calls = { create: [] };
  let createdCount = 0;
  const scene = {
    id: "scene-cast",
    name: "Cast Test Scene",
    width: 794,
    height: 1123,
    background: { src: "systems/sw25-taka/assets/maps/coliseum-map.webp" },
    walls: [],
    createEmbeddedDocuments: async (embeddedName, payloads) => {
      calls.create.push({ embeddedName, payloads });
      return payloads.map((payload) => {
        const id = `wall-new-${++createdCount}`;
        return { id, uuid: `Scene.scene-cast.Wall.${id}`, ...payload };
      });
    }
  };
  return { scene, calls };
}

// A fake caster actor: the live apply relay returns ids (never documents), so
// the dispatch re-resolves the created effect from the actor's effects - the
// fake apply pushes it there exactly like the real write would.
function makeActor() {
  return { id: "actor-caster", uuid: "Actor.actor-caster", name: "Caster", effects: [] };
}

// A fake `applyEffect` env seam: records the application payload, creates the
// fake sw25Effect (dotted-path `update` like a document) and resolves with the
// relay's real result shape ({ ok, code, effectId, effectUuid } - no document).
function makeApplyEffect(actor) {
  const calls = [];
  const fake = async ({ actor: target, application }) => {
    calls.push({ actor: target, application });
    const id = `effect-${calls.length}`;
    // The persisted system carries the applied fields (the real write
    // normalizes them); `linked` starts at the model initial null until the
    // wall service's update materializes the array.
    const system = structuredClone(application);
    system.linked = system.linked ?? null;
    const effect = { id, uuid: `Actor.actor-caster.ActiveEffect.${id}`, type: "sw25Effect", system };
    effect.update = async (data) => {
      for (const [key, value] of Object.entries(data)) {
        const parts = key.split(".");
        let targetObj = effect;
        for (const part of parts.slice(0, -1)) {
          if (targetObj[part] === null || targetObj[part] === undefined) targetObj[part] = {};
          targetObj = targetObj[part];
        }
        targetObj[parts[parts.length - 1]] = value;
      }
      return effect;
    };
    target.effects.push(effect);
    return { ok: true, code: "applied", effectId: id, effectUuid: effect.uuid };
  };
  return { fake, calls };
}

// A fake zone query surface (the game.sw25.zones shape): the caster's token
// resolves to the given zone; adjacency is the real Task 1 zone graph.
function makeZones(casterZone) {
  const calls = { zoneOfToken: [], zonesAdjacent: [] };
  return {
    calls,
    zones: {
      zoneOfToken: (token, env) => {
        calls.zoneOfToken.push({ token, env });
        return casterZone;
      },
      zonesAdjacent: (a, b) => {
        calls.zonesAdjacent.push([a, b]);
        return Math.abs(SW25_ZONE_IDS.indexOf(a) - SW25_ZONE_IDS.indexOf(b)) === 1;
      }
    }
  };
}

// GM-side env with recorded notices, the injectable dialog/dialog seam, the
// anchor resolver and the effect-application seam.
function makeEnv({ casterZone = null, anchor = null, boundaryChoice = null, actor = null } = {}) {
  const notices = [];
  const zonesSurface = makeZones(casterZone);
  const boundaryCalls = [];
  const selectBoundary = async (request) => {
    boundaryCalls.push(request);
    if (boundaryChoice === null) return request.options[request.defaultIndex];
    return boundaryChoice;
  };
  const applyEffect = actor ? makeApplyEffect(actor) : makeApplyEffect(makeActor());
  const env = {
    notice: (message) => notices.push(message),
    zones: zonesSurface.zones,
    selectBoundary,
    applyEffect: applyEffect.fake,
    resolveAnchor: () => anchor
  };
  return { env, notices, zonesCalls: zonesSurface.calls, boundaryCalls, applyCalls: applyEffect.calls };
}

// The Ice Wall entry, resolved through the table like the cast branch does.
const iceWallEntry = () => sw25BarrierCastForSpell("Ice Wall");

// ── 1. The table + the case-insensitive trim lookup ──────────────────────────

{
  // The verbatim plan table (Task 6 Interfaces): barrier rows for the three
  // wall spells, the pre-declared blast/light rows for Tasks 8/9.
  assert.deepEqual(SW25_BARRIER_CAST, {
    "Ice Wall": { kind: "barrier", spell: "ice-wall", durationRounds: 18 },
    "Stone Wall": { kind: "barrier", spell: "stone-wall", durationRounds: 18 },
    "Fire Wall": { kind: "barrier", spell: "fire-wall", durationRounds: 18, crossing: true },
    "Blast the Wall": { kind: "blast" },
    "Light": { kind: "light", durationHours: 3 }
  });

  // Exact names resolve to the table's own entries.
  assert.equal(sw25BarrierCastForSpell("Ice Wall"), SW25_BARRIER_CAST["Ice Wall"]);
  assert.equal(sw25BarrierCastForSpell("Stone Wall"), SW25_BARRIER_CAST["Stone Wall"]);
  assert.equal(sw25BarrierCastForSpell("Fire Wall"), SW25_BARRIER_CAST["Fire Wall"]);
  assert.equal(sw25BarrierCastForSpell("Blast the Wall"), SW25_BARRIER_CAST["Blast the Wall"]);
  assert.equal(sw25BarrierCastForSpell("Light"), SW25_BARRIER_CAST["Light"]);

  // Case/trim variants resolve to the same entries.
  assert.equal(sw25BarrierCastForSpell(" ice wall "), SW25_BARRIER_CAST["Ice Wall"]);
  assert.equal(sw25BarrierCastForSpell("STONE WALL"), SW25_BARRIER_CAST["Stone Wall"]);
  assert.equal(sw25BarrierCastForSpell("Fire Wall".toLowerCase()), SW25_BARRIER_CAST["Fire Wall"]);

  // "Blade Barrier" is NOT a barrier cast (spec correction: target-anchored
  // damage aura, Phase 4/5 machinery), nor is any unknown spell or blank name.
  assert.equal(sw25BarrierCastForSpell("Blade Barrier"), null);
  assert.equal(sw25BarrierCastForSpell("Wall of Iron"), null);
  assert.equal(sw25BarrierCastForSpell(""), null);
  assert.equal(sw25BarrierCastForSpell(undefined), null);
  console.log("1. Table pinned verbatim; exact/case/trim names resolve; Blade Barrier and unknown names -> null");
}

// ── 2. Ice Wall dispatch: dialog args, effect application, wall, notice ──────

{
  const { scene, calls } = makeScene();
  const actor = makeActor();
  const anchor = { regime: "casterTurn", edge: "begin", combatantId: "cmbt-caster", state: "resolved" };
  const { env, notices, boundaryCalls, applyCalls } = makeEnv({
    casterZone: "frontline",
    anchor,
    actor
  });

  const result = await sw25DispatchBarrierCast(iceWallEntry(), {
    actor,
    scene,
    casterToken: { id: "token-caster", name: "Caster" },
    successValue: 12,
    successValueSource: "check"
  }, env);

  // The dialog was asked ONCE with both adjacent-zone options of the caster's
  // zone (frontline pairs with both rearguards), each pair in canonical zone
  // order, defaulting to the caster's canonically-first neighbor pairing
  // (enemy-rearguard ↔ frontline - the spec's "opposite adjacent zone").
  assert.equal(boundaryCalls.length, 1);
  assert.deepEqual(boundaryCalls[0], {
    spellLabel: "Ice Wall",
    scene,
    options: [["enemy-rearguard", "frontline"], ["frontline", "allied-rearguard"]],
    defaultIndex: 0
  });

  // The owning effect went through the established application seam exactly
  // once, with the resolved boundary as the only ask and the cast SV the flow
  // transmitted (DEC-6: never inferred).
  assert.equal(applyCalls.length, 1);
  assert.equal(applyCalls[0].actor, actor);
  assert.deepEqual(applyCalls[0].application, {
    family: "Ice Wall",
    rank: 0,
    cast: { successValue: 12 },
    successValueSource: "check",
    casterUUID: "Actor.actor-caster",
    isMagical: true,
    durationScale: "rounds",
    initialDuration: 18,
    remainingDuration: 18,
    durationAnchor: anchor
  });

  // The created effect is an 18-round combat effect (ticks only in combat per
  // the duration engine) and the real Task 5 wall service linked the created
  // wall's FULL UUID into its system.linked.walls.
  const effect = actor.effects[0];
  assert.ok(effect, "the owning effect was created on the caster");
  assert.deepEqual(effect.system.durationScale, "rounds");
  assert.deepEqual([effect.system.initialDuration, effect.system.remainingDuration], [18, 18]);
  assert.ok(Array.isArray(effect.system.linked.walls), "system.linked.walls is an array");
  assert.equal(effect.system.linked.walls.length, 1);

  // sw25CreateBarrierWall ran once, with the chosen (default) boundary: one
  // Wall create call on the coliseum centerline with the barrier flag.
  assert.equal(calls.create.length, 1);
  assert.equal(calls.create[0].embeddedName, "Wall");
  assert.deepEqual(calls.create[0].payloads[0].c, [0, 267, 794, 267]);
  assert.deepEqual(calls.create[0].payloads[0].flags["sw25-taka"].barrier, {
    spell: "ice-wall",
    effectId: effect.id,
    boundary: ["enemy-rearguard", "frontline"],
    defense: 15,
    hp: 90
  });

  // Exactly one completion notice, surfacing the wall's durability (spec goal).
  assert.equal(notices.length, 1);
  assert.ok(notices[0].includes("Defense 15 / HP 90"), `the completion notice surfaces durability: ${notices[0]}`);
  assert.equal(result.ok, true);
  assert.equal(result.kind, "barrier");
  assert.equal(result.effectId, effect.id);
  console.log("2. Ice Wall: dialog asked with the two adjacent-zone pairings (default = caster's zone pairing), 18-round effect applied through the established path, wall raised once, durability noticed");
}

// ── 3. Dialog cancelled -> no effect, no wall, one notice ────────────────────

{
  const { scene, calls } = makeScene();
  const actor = makeActor();
  const { env, notices, applyCalls } = makeEnv({ casterZone: "frontline", anchor: null, boundaryChoice: false, actor });
  // boundaryChoice false -> the fake returns false (a dismissed dialog shape).

  const result = await sw25DispatchBarrierCast(iceWallEntry(), {
    actor,
    scene,
    casterToken: { id: "token-caster", name: "Caster" },
    successValue: 10,
    successValueSource: "check"
  }, env);

  assert.equal(applyCalls.length, 0, "no owning effect is created");
  assert.equal(actor.effects.length, 0, "the caster carries no effect");
  assert.equal(calls.create.length, 0, "no wall is created");
  assert.equal(notices.length, 1, "exactly one notice");
  assert.equal(result.ok, false);
  assert.equal(result.kind, "barrier");
  console.log("3. Dialog cancelled: no effect, no wall, one notice");
}

// ── 4. Rearguard caster: one option, default pairing with the frontline ──────

{
  const { scene, calls } = makeScene();
  const actor = makeActor();
  const { env, boundaryCalls } = makeEnv({ casterZone: "allied-rearguard", anchor: null, actor });

  const result = await sw25DispatchBarrierCast(
    sw25BarrierCastForSpell("Stone Wall"),
    { actor, scene, casterToken: { id: "token-caster" }, successValue: 8, successValueSource: "none" },
    env
  );

  // A rearguard touches only the frontline: one option, chosen by default,
  // normalized to canonical zone order (frontline before allied-rearguard).
  assert.equal(boundaryCalls.length, 1);
  assert.deepEqual(boundaryCalls[0].options, [["frontline", "allied-rearguard"]]);
  assert.equal(boundaryCalls[0].defaultIndex, 0);
  assert.deepEqual(calls.create[0].payloads[0].flags["sw25-taka"].barrier.boundary, ["frontline", "allied-rearguard"]);
  assert.deepEqual(calls.create[0].payloads[0].flags["sw25-taka"].barrier.spell, "stone-wall");
  assert.equal(result.ok, true);
  console.log("4. Rearguard caster: single frontline option (canonical order), stone wall raised");
}

// ── 5. Out of combat (no anchor): manual minutes fallback, still effect+wall ─

{
  const { scene, calls } = makeScene();
  const actor = makeActor();
  const { env, applyCalls, notices } = makeEnv({ casterZone: "enemy-rearguard", anchor: null, actor });

  const result = await sw25DispatchBarrierCast(iceWallEntry(), {
    actor,
    scene,
    casterToken: { id: "token-caster" },
    successValue: 14,
    successValueSource: "check"
  }, env);

  // No combat anchor -> no counted rounds (D4): the effect keeps the authored
  // 18 rounds as their manual equivalent (3 minutes) on the time counter - no
  // ticking clock (the GM removes it manually; the combat-entry window asks
  // about it on next combat). No anchor field on a manual scale.
  assert.equal(applyCalls.length, 1);
  const application = applyCalls[0].application;
  assert.equal(application.durationScale, "minutes");
  assert.deepEqual([application.initialDuration, application.remainingDuration], [3, 3]);
  assert.equal(application.durationAnchor, undefined);
  // The wall machinery is unaffected by the scale: effect + wall + notice.
  const effect = actor.effects[0];
  assert.ok(effect, "the owning effect exists out of combat too");
  assert.deepEqual(effect.system.durationScale, "minutes");
  assert.equal(calls.create.length, 1);
  assert.ok(Array.isArray(effect.system.linked.walls));
  assert.equal(notices.length, 1);
  assert.equal(result.ok, true);
  console.log("5. Out-of-combat cast: manual 3-minute encoding (18 rounds), effect + wall still created");
}

// ── 6. Unresolvable caster zone -> one notice, nothing else ──────────────────

{
  const { scene, calls } = makeScene();
  const actor = makeActor();
  const { env, notices, boundaryCalls, applyCalls } = makeEnv({ casterZone: null, anchor: null, actor });

  const result = await sw25DispatchBarrierCast(iceWallEntry(), {
    actor,
    scene,
    casterToken: { id: "token-caster" },
    successValue: 10,
    successValueSource: "check"
  }, env);

  // No zone (no token resolution / uncalibrated scene): no boundary can be
  // suggested - one notice, no dialog, no effect, no wall.
  assert.equal(notices.length, 1);
  assert.equal(boundaryCalls.length, 0, "the boundary dialog never opens");
  assert.equal(applyCalls.length, 0, "no effect is applied");
  assert.equal(calls.create.length, 0, "no wall is created");
  assert.equal(result.ok, false);
  assert.equal(result.reason, "no-caster-zone");
  console.log("6. Unresolvable caster zone: one notice, no dialog, no effect, no wall");
}

// ── 7. light dispatches since Task 9 (shallow: unresolvable zone) and the ────
//    blast row dispatches (T8).

{
  const { scene, calls } = makeScene();
  const actor = makeActor();
  const { env, notices, boundaryCalls, applyCalls } = makeEnv({ casterZone: "frontline", anchor: null, actor });

  // Light (kind "light"): dispatches for real since Task 9. The bare mock
  // token carries no resolvable center (and this suite's zone surface has no
  // zoneOfPoint), so the caster's zone cannot be resolved: one notice, and
  // NOTHING is created - not even the owning effect (the deep light behavior
  // - 3 lit areas, union region, ambient light, manual 3-hour expiry - is
  // pinned by scripts/zones-light.test.mjs).
  const light = await sw25DispatchBarrierCast(
    sw25BarrierCastForSpell("Light"),
    { actor, scene, casterToken: { id: "token-caster" }, successValue: 10, successValueSource: "check" },
    env
  );
  assert.equal(light.ok, false);
  assert.equal(light.kind, "light");
  assert.equal(light.reason, "no-caster-zone");

  // Blast the Wall (kind "blast"): dispatches for real since Task 8. The bare
  // mock token carries no resolvable center, so nothing qualifies and the wall
  // service notices exactly once (the deep blast behavior - selection, link
  // cleaning, enumeration - is pinned by scripts/zones-blast.test.mjs).
  const blast = await sw25DispatchBarrierCast(
    sw25BarrierCastForSpell("Blast the Wall"),
    { actor, scene, casterToken: { id: "token-caster" }, successValue: 10, successValueSource: "check" },
    env
  );
  assert.equal(blast.ok, true);
  assert.equal(blast.kind, "blast");
  assert.deepEqual(blast.destroyed, []);
  assert.equal(notices.length, 2, "one notice per dispatch: the light's unresolvable-caster-zone + the blast's unresolvable-point");
  assert.equal(boundaryCalls.length, 0);
  assert.equal(applyCalls.length, 0, "neither dispatch applied an effect on this bare mock");
  assert.equal(calls.create.length, 0);
  console.log("7. light dispatches (unresolvable zone -> one notice, nothing created); the blast row dispatches (no point on the mock token -> one notice, no writes)");
}

// ── 8. Caller bugs and headless defaults ─────────────────────────────────────

{
  // An unknown kind is a caller bug (table-owned entries only): rejection.
  await assert.rejects(
    () => sw25DispatchBarrierCast({ kind: "summon" }, {}, {}),
    /summon/
  );

  // No env at all in plain node: the defaults are headless-safe (no game, no
  // ui, no DialogV2) - the dispatch notices through the no-op default and
  // resolves without throwing.
  const { scene } = makeScene();
  const headless = await sw25DispatchBarrierCast(iceWallEntry(), {
    actor: makeActor(),
    scene,
    casterToken: { id: "token-caster" },
    successValue: 10,
    successValueSource: "check"
  });
  assert.equal(headless.ok, false);
  assert.equal(headless.reason, "no-caster-zone");
  console.log("8. Unknown kind -> rejection naming it; no env in plain node -> headless no-op resolution");
}

// ── 9. Phase 6 (Task 12G, final-review I-1): the notice wiring site ──────────
//
// The barrier branch of createCastEffects no longer calls sw25ZoneCastNotice.
// A barrier cast has NO cast target (wall spells target a point/area, CR II
// pp. 166/169/172), so the Task 10 exemplar call could only ever resolve
// permissive (targetToken: null) and stay silent — dead weight the final
// review called out (I-1: the notice machinery shipped unreachable in
// production). The advisory wiring lives in the TARGET-BEARING path instead
// (pinned behaviorally by the sections below). Source pin, the
// restrictions-cast.test.mjs convention: the placement is a call-site
// decision no mock can observe.

{
  const castSource = readFileSync(new URL("../module/rules/spell-cast.mjs", import.meta.url), "utf8");
  const branchStart = castSource.indexOf("const barrierCast = sw25BarrierCastForSpell");
  const guard = castSource.indexOf("if (!hasCastPersistentComponent(spell)) return;", branchStart);
  assert.ok(branchStart >= 0 && guard > branchStart, "the barrier branch of createCastEffects exists");
  const branch = castSource.slice(branchStart, guard);
  assert.ok(
    !branch.includes("sw25ZoneCastNotice"),
    "the barrier branch never calls the zone cast notice — its targetToken: null call could only ever resolve permissive and stay silent (dead weight, I-1)"
  );
  console.log("9. the barrier branch of createCastEffects no longer calls the zone cast notice (the target-bearing path owns the wiring)");
}

// ── 10-13. Phase 6 (Task 12G): the advisory wiring, behaviorally ─────────────
//
// The Task 12G I-1 fix: sw25ZoneCastNotice is wired into the TARGET-BEARING
// cast path of createCastEffects — after the persistent-component + SV
// guards, before any application, once per DISTINCT resolved target. The
// notices are observed through the REAL chain (sw25ZoneCastNotice ->
// sw25ReportRestrictionBlock) with the Phase 5 default env: the toast lands
// in the ui.notifications.warn recorder, the whisper card in the
// ChatMessage.create recorder (the spell-cast-timed-riders stub set lets the
// whole cast flow run headless; the coliseum calibration yields the zone
// centers).

// The stubs go in BEFORE the spell-cast import (its suite convention: the
// mock environment exists before any module of the graph loads).
const noticeToasts = [];
const noticeChats = [];
globalThis.ui = {
  notifications: {
    warn: (message) => noticeToasts.push(String(message)),
    info() {},
    error() {}
  }
};
globalThis.ChatMessage = {
  getSpeaker: ({ actor } = {}) => ({ actor }),
  async create(data) { noticeChats.push(data); return { id: `msg-${noticeChats.length}`, ...data }; }
};
globalThis.Hooks = { on() {} };
globalThis.foundry = {
  applications: { api: { DialogV2: class MockDialogV2 { static async wait() { return null; } } } },
  data: { ActiveEffectTypeDataModel: class ActiveEffectTypeDataModelStub {} },
  utils: {
    escapeHTML: (value) => String(value ?? ""),
    randomID: () => `r${Math.random().toString(36).slice(2, 12)}`
  }
};
const wiringSpells = new Map();
globalThis.fromUuid = async (uuid) => wiringSpells.get(uuid) ?? wiringActors.find((actor) => actor.uuid === uuid) ?? null;
const wiringActors = [];
globalThis.game = {
  get user() { return { isGM: true, id: "gm-user", get targets() { return []; } }; },
  actors: wiringActors,
  items: { get: (uuid) => wiringSpells.get(uuid) ?? null },
  users: { get activeGM() { return { id: "gm-user" }; } },
  socket: { async emit() {}, on() {} },
  // Every registered actor is a combatant of the active encounter, so the
  // timed probes resolve their D4 caster-turn anchors IN combat (the
  // realistic cast) and the suite output stays free of the out-of-combat
  // fallback warnings.
  get combat() {
    return {
      id: "combat-wiring",
      round: 1,
      combatants: wiringActors.map((actor) => ({ id: `cmbt-${actor.id}`, actorUuid: actor.uuid, tokenId: `tkn-${actor.id}`, actor }))
    };
  },
  combats: { get: () => null }
};

const { createCastEffects, registerSw25SpellEffectChanges } = await import("../module/rules/spell-cast.mjs");

// A probe spell: a registry entry (the timed-riders convention) gates the
// persistent path so the cast reaches the advisory wiring. `range.areas` is
// the established structured reach (parseSpellRange); `area` the established
// propagation (parseSpellPropagation).
const wiringSpellFor = (id, name, extra = {}) => {
  const spell = { type: "spell", id, name, system: { className: "Sorcerer", duration: "10 seconds (1 round)", ...extra } };
  spell.uuid = `Actor.${id}.Item.${id}`;
  wiringSpells.set(spell.uuid, spell);
  return spell;
};
for (const probe of ["Zone Probe", "Zone Probe Shot", "Zone Probe Self", "Zone Probe Twin", "Zone Probe Pair"]) {
  registerSw25SpellEffectChanges(probe, [{ key: "combat.evasion", type: "add", value: -2 }]);
}

class NoticeCastActor {
  constructor(id, name) {
    this.id = id;
    this.uuid = `Actor.${id}`;
    this.name = name;
    this.type = "character";
    this.isOwner = true;
    this.effects = [];
    this.flags = {};
    this.system = { type: "character" };
    this.mockTokens = [];
  }
  // The v14 Actor#getActiveTokens(linked, document) shape: the cast flow and
  // the notice resolve every actor to its active token (document form).
  getActiveTokens() { return this.mockTokens; }
  async createEmbeddedDocuments(type, dataArray) {
    const created = [];
    for (const data of dataArray) {
      const effect = { ...data, id: `ef-${created.length}-${this.id}` };
      effect.delete = async () => {
        this.effects = this.effects.filter((e) => e !== effect);
        return effect;
      };
      this.effects.push(effect);
      created.push(effect);
    }
    return created;
  }
  async deleteEmbeddedDocuments(type, ids) {
    const removed = this.effects.filter((e) => ids.includes(e.id));
    this.effects = this.effects.filter((e) => !removed.includes(e));
    return removed;
  }
  async update(changes) { Object.assign(this, changes); return this; }
}

// The calibrated coliseum scene (1:1, the zones-notices suite's band centers)
// plus a token of an actor standing in one zone of it.
const WIRING_ZONE_CENTERS = {
  "enemy-rearguard": { x: 397, y: 133 },
  frontline: { x: 397, y: 557 },
  "allied-rearguard": { x: 397, y: 985 }
};
const wiringScene = (walls = []) => ({
  id: "scene-notice-wiring",
  name: "Notice Wiring Scene",
  width: 794,
  height: 1123,
  background: { src: "systems/sw25-taka/assets/maps/coliseum-map.webp" },
  walls
});
const wiringWall = (boundary) => ({
  id: `wall-${boundary.join("-")}`,
  flags: { "sw25-taka": { barrier: { spell: "ice-wall", effectId: "ef-wall", boundary, defense: 15, hp: 90 } } },
  move: 20,
  sight: 0,
  sound: 0,
  light: 0
});
const wiringToken = (zone, actor, scene) => ({
  id: `token-${actor.id}`,
  name: actor.name,
  actor,
  center: { ...WIRING_ZONE_CENTERS[zone] },
  scene
});

// ── 10. Target-bearing cast: ONE range advisory for the resolved target ──────

{
  const scene = wiringScene();
  const caster = new NoticeCastActor("wiring-caster", "Lola");
  const target = new NoticeCastActor("wiring-target", "Goblin");
  wiringActors.push(caster, target);
  caster.mockTokens = [wiringToken("allied-rearguard", caster, scene)];
  target.mockTokens = [wiringToken("enemy-rearguard", target, scene)];
  const spell = wiringSpellFor("zone-probe", "Zone Probe", { range: { areas: 1, distance: 10 } });

  const result = await createCastEffects({
    spell,
    caster,
    targetResults: [{ target, resisted: false }],
    successValue: 12,
    successValueSource: "check"
  });

  // The advisory READ the target's zone (allied-rearguard -> enemy-rearguard
  // is 2 areas; the spell reaches 1): the notice was invoked WITH the resolved
  // target token — a null target (the old barrier-branch shape) could only
  // ever resolve permissive and stay silent.
  assert.equal(noticeToasts.length, 1, "exactly one range advisory toast for the target-bearing cast");
  assert.ok(noticeToasts[0].includes("Range"), `the advisory is the range one: ${noticeToasts[0]}`);
  assert.ok(noticeToasts[0].includes("2 areas"), "the advisory names the zone distance (the target's zone resolved)");
  assert.ok(noticeToasts[0].includes("Zone Probe"), "the advisory names the spell");
  assert.equal(noticeChats.length, 1, "the whisper card rode the same advisory");
  assert.ok(noticeChats[0].content.includes("Lola"), "the card names the caster");
  // NEVER A BLOCK: the advisory triggered and the cast STILL applied its
  // persistent component — the flow never gated on the advisory decisions.
  assert.equal(result, undefined, "the timed cast returns undefined exactly as before");
  assert.equal(target.effects.length, 1, "the persistent component was applied despite the triggering advisory");
  console.log("10. target-bearing cast (reach 1 across the frontline): one Range advisory naming the spell; the effect still applied (advisory, never a block)");
}

// ── 11. Shot spell across a standing barrier: the line-of-fire advisory ──────

{
  const scene = wiringScene([wiringWall(["enemy-rearguard", "frontline"])]);
  const caster = new NoticeCastActor("lof-caster", "Bomber");
  const target = new NoticeCastActor("lof-target", "Shooter");
  wiringActors.push(caster, target);
  caster.mockTokens = [wiringToken("frontline", caster, scene)];
  target.mockTokens = [wiringToken("enemy-rearguard", target, scene)];
  const spell = wiringSpellFor("zone-probe-shot", "Zone Probe Shot", { range: { areas: 2, distance: 20 }, area: "shot" });

  noticeToasts.length = 0;
  noticeChats.length = 0;
  await createCastEffects({
    spell,
    caster,
    targetResults: [{ target, resisted: false }],
    successValue: 12,
    successValueSource: "check"
  });

  assert.equal(noticeToasts.length, 1, "exactly one line-of-fire advisory (the spec's headline goal: a Shot spell across a barrier)");
  assert.ok(noticeToasts[0].includes("Line of fire"), `the advisory is the line-of-fire one: ${noticeToasts[0]}`);
  assert.ok(noticeToasts[0].includes("Ice Wall"), "it names the standing barrier");
  assert.ok(
    noticeChats[0].content.includes("Frontline") && noticeChats[0].content.includes("Enemy Rearguard"),
    "the card names both zones — the TARGET token resolved its zone"
  );
  assert.equal(target.effects.length, 1, "the Shot spell's persistent component still applied");
  console.log("11. Shot spell across a standing barrier: one Line-of-fire advisory naming Ice Wall + both zones; effect applied");
}

// ── 12. Self-targeted cast: naturally silent ─────────────────────────────────

{
  const scene = wiringScene([wiringWall(["enemy-rearguard", "frontline"])]);
  const caster = new NoticeCastActor("self-caster", "Solo");
  wiringActors.push(caster);
  caster.mockTokens = [wiringToken("allied-rearguard", caster, scene)];
  const spell = wiringSpellFor("zone-probe-self", "Zone Probe Self", { range: { areas: 1, distance: 10 } });

  noticeToasts.length = 0;
  noticeChats.length = 0;
  await createCastEffects({
    spell,
    caster,
    // A no-selection self-buff resolves onto the CASTER (castSpellTargetList).
    targetResults: [{ target: caster, resisted: false }],
    successValue: 12,
    successValueSource: "check"
  });

  assert.equal(noticeToasts.length, 0, "a self-targeted cast is naturally silent (same zone, range 0)");
  assert.equal(noticeChats.length, 0, "no whisper either");
  assert.equal(caster.effects.length, 1, "the self-buff applied");
  console.log("12. self-targeted cast resolves onto the caster: naturally silent, effect applied");
}

// ── 13. Dedup by the established targetKey convention ────────────────────────

{
  const scene = wiringScene();
  const caster = new NoticeCastActor("twin-caster", "Twin");
  const target = new NoticeCastActor("twin-target", "Dup");
  wiringActors.push(caster, target);
  caster.mockTokens = [wiringToken("allied-rearguard", caster, scene)];
  target.mockTokens = [wiringToken("enemy-rearguard", target, scene)];
  const spell = wiringSpellFor("zone-probe-twin", "Zone Probe Twin", { range: { areas: 1, distance: 10 } });

  noticeToasts.length = 0;
  noticeChats.length = 0;
  await createCastEffects({
    spell,
    caster,
    targetResults: [{ target, resisted: false }, { target, resisted: true }],
    successValue: 12,
    successValueSource: "check"
  });
  assert.equal(noticeToasts.length, 1, "the same target twice in one cast advises exactly once (targetKey dedup)");

  // Distinct targets advise once EACH (a reach-0 probe exceeds both
  // distances, and the differing distances give the two advisories distinct
  // reasons, so both are observable past the Phase 5 identical-notice
  // throttle).
  const scene2 = wiringScene();
  const caster2 = new NoticeCastActor("pair-caster", "Pair");
  const nearTarget = new NoticeCastActor("pair-near", "Near");
  const farTarget = new NoticeCastActor("pair-far", "Far");
  wiringActors.push(caster2, nearTarget, farTarget);
  caster2.mockTokens = [wiringToken("allied-rearguard", caster2, scene2)];
  nearTarget.mockTokens = [wiringToken("frontline", nearTarget, scene2)];
  farTarget.mockTokens = [wiringToken("enemy-rearguard", farTarget, scene2)];
  const spell2 = wiringSpellFor("zone-probe-pair", "Zone Probe Pair", { range: { areas: 0, distance: 0 } });

  noticeToasts.length = 0;
  noticeChats.length = 0;
  await createCastEffects({
    spell: spell2,
    caster: caster2,
    targetResults: [{ target: nearTarget, resisted: false }, { target: farTarget, resisted: false }],
    successValue: 12,
    successValueSource: "check"
  });
  assert.equal(noticeToasts.length, 2, "one advisory per DISTINCT target");
  assert.ok(noticeToasts.some(m => m.includes("1 area")), "the near target's distance was advised");
  assert.ok(noticeToasts.some(m => m.includes("2 areas")), "the far target's distance was advised");
  console.log("13. dedup by the targetKey convention: same target twice -> one advisory; distinct targets -> one each");
}

console.log("zones-barrier-cast.test.mjs: OK - barrier cast wiring (table + lookups, boundary dialog, effect application, wall link, cancellation, out-of-combat fallback, light + blast dispatches, headless defaults, Task 12G notice wiring site + target-bearing advisory pins) assertions passed.");
