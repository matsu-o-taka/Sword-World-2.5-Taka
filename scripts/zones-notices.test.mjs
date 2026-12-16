// Sword World 2.5 - zone cast notice suite (Phase 6 zones/barriers, Task 10).
//
// Pins module/zones/zone-notices.mjs, the soft setting-gated range +
// line-of-fire advisories consumed at cast resolution (the createCastEffects
// barrier branch, spell-cast.mjs). THE SCOPE LIMIT, MADE CODE: the function
// returns advisory data and announces through the Phase 5 notice helper
// (sw25ReportRestrictionBlock - warn toast + whispered chat card); it NEVER
// returns a block and the calling cast flow never reads one.
//
// The brief's five cases (verbatim, as regenerated under the controller's
// Option 1 ruling — CR I p. 128: Range 1+ may target characters in ADJACENT
// areas, so only a cast across the frontline exceeds reach 1):
//   1. caster allied-rearguard / target enemy-rearguard (across the frontline,
//      zone range 2), spell reach 1 → rangeOk: false + notice mentioning
//      "Range".
//   2. reach 2 across the board → rangeOk: true.
//   3. standing ice wall between the zones + Area: Shot spell →
//      lineOfFireBlocked: true + notice naming the wall spell.
//   4. enforceZoneNotices OFF → no notice, decisions still returned.
//   5. unzoned scene → { rangeOk: true, lineOfFireBlocked: false }, no notice.
// Plus the barrier-cast shape (no targetToken → permissive, silent), the
// documented line-of-fire rule (boundary straddles the caster→target pair in
// canonical zone order), the default setting getter (game.settings.get with
// the typeof-game fallback) and purity (inputs never mutated, exact result
// shape - no block-shaped field ever).
//
// The suite runs in plain node: scenes/tokens/walls are mocks, the setting
// gate and the notice channel arrive through the injectable env, so no
// Foundry global is ever touched (the restrictions-service suite's
// useGameSettings pattern covers the default getter). The real Phase 5
// sw25ReportRestrictionBlock runs underneath, so the notice assertions
// exercise the established toast + whisper card for real.

import assert from "node:assert/strict";

const notices = await import("../module/zones/zone-notices.mjs");
const { sw25ZoneCastNotice, sw25ZoneNoticesSettingEnabled, SW25_ZONE_CAST_REACH } = notices;
const { SW25_ZONE_IDS } = await import("../module/zones/zone-templates.mjs");

// ── Mock helpers ─────────────────────────────────────────────────────────────

// A fake scene: the 1:1 coliseum calibration (boundaries y = 267 / 848, bands
// enemy-rearguard | frontline | allied-rearguard along y) or an uncalibrated
// background for the unzoned case.
function makeScene({ background = "systems/sw25-taka/assets/maps/coliseum-map.webp", walls = [] } = {}) {
  return {
    id: "scene-notices",
    name: "Notices Test Scene",
    width: 794,
    height: 1123,
    background: { src: background },
    walls
  };
}

// Zone-band centers on the 1:1 coliseum (x mid-scene, y mid-band).
const ZONE_CENTERS = {
  "enemy-rearguard": { x: 397, y: 133 },
  frontline: { x: 397, y: 557 },
  "allied-rearguard": { x: 397, y: 985 }
};

let nextTokenId = 1;
function tokenInZone(zone, { scene = null, name = "Caster" } = {}) {
  const token = {
    id: `token-${nextTokenId}`,
    actor: { id: `actor-${nextTokenId}`, name },
    center: { ...ZONE_CENTERS[zone] }
  };
  nextTokenId++;
  if (scene) token.scene = scene;
  return token;
}

let nextWallId = 1;
function barrierWall({ spell = "ice-wall", boundary = ["enemy-rearguard", "frontline"], effectId = "ef-wall" } = {}) {
  // The Task 5 flag payload shape (defense 15 / hp 90, CR III p. 125).
  return {
    id: `wall-${nextWallId++}`,
    flags: { "sw25-taka": { barrier: { spell, effectId, boundary, defense: 15, hp: 90 } } },
    move: 20,
    sight: 0,
    sound: 0,
    light: 0
  };
}
function plainWall() {
  return { id: `wall-plain-${nextWallId++}`, move: 20, sight: 20 };
}

// A spell mock. `reach` authors the established structured range field
// (parseSpellRange: { areas, distance }); `area` the established propagation
// field (parseSpellPropagation: "shot" | "line" | "target" | null). Reach
// table spells (Stone/Ice/Fire Wall, Light) carry neither - their reach is
// the exemplar table's.
function spell({ name = "Fireball", reach = null, area = null } = {}) {
  return {
    name,
    system: {
      ...(reach === null ? {} : { range: { areas: reach, distance: reach * 10 } }),
      ...(area === null ? {} : { area })
    }
  };
}

// Injectable env: records the toast + chat legs of the real Phase 5 notice
// helper. `setting` installs the enforceZoneNotices getter; omitted = the
// default getter runs (headless fallback: enabled).
function makeEnv({ setting } = {}) {
  const calls = { notify: [], chat: [] };
  const env = {
    notify: (message) => calls.notify.push(message),
    createChatMessage: async (data) => {
      calls.chat.push(data);
      return { id: `msg-${calls.chat.length}` };
    },
    now: () => 1000,
    userId: "user-player",
    users: [{ id: "user-player", isGM: false }, { id: "user-gm", isGM: true }]
  };
  if (setting !== undefined) env.enforceZoneNotices = () => setting;
  return { env, calls };
}

function assertSilent(calls) {
  assert.deepEqual(calls.notify, [], "no toast");
  assert.deepEqual(calls.chat, [], "no chat card");
}

// ── 1. Range advisory: reach 1, allied-rearguard → enemy-rearguard across the
// frontline (zone range 2 > reach 1 — the brief's case 1; CR I p. 128: Range 1
// may target ADJACENT areas, so frontline → enemy-rearguard would be legal) ──

{
  const scene = makeScene();
  const caster = tokenInZone("allied-rearguard", { scene, name: "Lola" });
  const target = tokenInZone("enemy-rearguard", { name: "Goblin" });
  const { env, calls } = makeEnv();

  const result = await sw25ZoneCastNotice({ spell: spell({ name: "Fireball", reach: 1 }), casterToken: caster, targetToken: target, env });

  assert.deepEqual(result, { rangeOk: false, lineOfFireBlocked: false }, "exactly the advisory pair - never a block shape");
  assert.equal(calls.notify.length, 1, "exactly one toast");
  assert.ok(calls.notify[0].includes("Range"), "the toast mentions Range");
  assert.equal(calls.chat.length, 1, "exactly one chat card");
  assert.ok(calls.chat[0].content.includes("Range"), "the card mentions Range");
  assert.ok(calls.chat[0].content.includes("Fireball"), "the card names the spell");
  assert.ok(calls.chat[0].content.includes("Lola"), "the card names the caster");
  assert.ok(calls.chat[0].content.includes("advisory"), "the notice says it is advisory only");
  assert.deepEqual(calls.chat[0].whisper, ["user-player", "user-gm"], "whispered to the acting user + the GMs");
  console.log("1. reach 1 across the frontline (zone range 2) -> rangeOk false + one Range advisory (toast + whisper)");
}

// ── 2. Reach 2 across the board: ok, silent (brief case 2) ──────────────────

{
  const scene = makeScene();
  const caster = tokenInZone("allied-rearguard", { scene });
  const target = tokenInZone("enemy-rearguard");
  const { env, calls } = makeEnv();

  const declared = await sw25ZoneCastNotice({ spell: spell({ reach: 2 }), casterToken: caster, targetToken: target, env });
  assert.deepEqual(declared, { rangeOk: true, lineOfFireBlocked: false }, "a declared 2-area reach covers the across-board distance");
  assertSilent(calls);

  const tabled = await sw25ZoneCastNotice({ spell: spell({ name: "Light" }), casterToken: caster, targetToken: target, env });
  assert.deepEqual(tabled, { rangeOk: true, lineOfFireBlocked: false }, "a reach-table spell (Light = 2) covers the across-board distance");
  assertSilent(calls);

  // The exemplar table data itself: the barrier-table spells + Light = 2.
  assert.deepEqual(SW25_ZONE_CAST_REACH, { "Stone Wall": 2, "Ice Wall": 2, "Fire Wall": 2, Light: 2 });
  assert.equal(Object.isFrozen(SW25_ZONE_CAST_REACH), true, "the reach table is frozen data");
  console.log("2. reach 2 (declared + exemplar table) across the board -> rangeOk true, silent");
}

// ── 3. Line of fire: standing ice wall + Area: Shot (brief case 3) ──────────

{
  const scene = makeScene({ walls: [barrierWall({ spell: "ice-wall", boundary: ["enemy-rearguard", "frontline"] })] });
  const caster = tokenInZone("frontline", { scene });
  const target = tokenInZone("enemy-rearguard");
  const { env, calls } = makeEnv();

  const result = await sw25ZoneCastNotice({ spell: spell({ reach: 2, area: "shot" }), casterToken: caster, targetToken: target, env });

  assert.deepEqual(result, { rangeOk: true, lineOfFireBlocked: true }, "the wall blocks the line of fire, the range is fine");
  assert.equal(calls.notify.length, 1, "exactly one toast (the line-of-fire advisory, not a range one)");
  assert.ok(calls.notify[0].includes("Line of fire"), "the toast is the line-of-fire advisory");
  assert.ok(calls.notify[0].includes("Ice Wall"), "the toast names the wall spell");
  assert.equal(calls.chat.length, 1, "exactly one chat card");
  assert.ok(calls.chat[0].content.includes("Ice Wall"), "the card names the wall spell");
  console.log("3. standing ice wall between the zones + Area: Shot -> lineOfFireBlocked true + notice naming Ice Wall");
}

// ── 3b. The documented line-of-fire rule: straddling boundaries only ────────

{
  // Same side of the wall (frontline -> allied-rearguard): the enemy-side
  // boundary does not separate the pair.
  const sameSideScene = makeScene({ walls: [barrierWall({ spell: "ice-wall", boundary: ["enemy-rearguard", "frontline"] })] });
  const sameSide = await sw25ZoneCastNotice({
    spell: spell({ reach: 2, area: "shot" }),
    casterToken: tokenInZone("frontline", { scene: sameSideScene }),
    targetToken: tokenInZone("allied-rearguard"),
    env: makeEnv().env
  });
  assert.deepEqual(sameSide, { rangeOk: true, lineOfFireBlocked: false }, "a wall on a boundary outside the caster->target path never qualifies");

  // The far boundary of the same path DOES separate an across-board pair.
  const acrossScene = makeScene({ walls: [barrierWall({ spell: "ice-wall", boundary: ["frontline", "allied-rearguard"] })] });
  const across = await sw25ZoneCastNotice({
    spell: spell({ reach: 2, area: "shot" }),
    casterToken: tokenInZone("allied-rearguard", { scene: acrossScene }),
    targetToken: tokenInZone("enemy-rearguard"),
    env: makeEnv().env
  });
  assert.deepEqual(across, { rangeOk: true, lineOfFireBlocked: true }, "any standing wall on an interior boundary of the path blocks");

  // An unflagged wall is never a barrier; a non-Shot/Line spell is never checked.
  const unflagged = await sw25ZoneCastNotice({
    spell: spell({ reach: 2, area: "shot" }),
    casterToken: tokenInZone("frontline", { scene: makeScene({ walls: [plainWall()] }) }),
    targetToken: tokenInZone("enemy-rearguard"),
    env: makeEnv().env
  });
  assert.deepEqual(unflagged, { rangeOk: true, lineOfFireBlocked: false }, "walls without the barrier flag never qualify");

  const targeted = await sw25ZoneCastNotice({
    spell: spell({ reach: 2, area: "target" }),
    casterToken: tokenInZone("frontline", { scene: makeScene({ walls: [barrierWall()] }) }),
    targetToken: tokenInZone("enemy-rearguard"),
    env: makeEnv().env
  });
  assert.deepEqual(targeted, { rangeOk: true, lineOfFireBlocked: false }, "only Shot/Line spells get the line-of-fire check");

  const line = await sw25ZoneCastNotice({
    spell: spell({ reach: 2, area: "line" }),
    casterToken: tokenInZone("frontline", { scene: makeScene({ walls: [barrierWall()] }) }),
    targetToken: tokenInZone("enemy-rearguard"),
    env: makeEnv().env
  });
  assert.deepEqual(line, { rangeOk: true, lineOfFireBlocked: true }, "Area: Line spells get the check too");
  console.log("3b. only a straddling barrier boundary blocks; unflagged walls and non-Shot/Line spells never do");
}

// ── 4. enforceZoneNotices OFF: no notice, decisions still returned (case 4) ─

{
  const scene = makeScene({ walls: [barrierWall()] });
  const caster = tokenInZone("allied-rearguard", { scene });
  const target = tokenInZone("enemy-rearguard");
  const { env, calls } = makeEnv({ setting: false });

  const ranged = await sw25ZoneCastNotice({ spell: spell({ reach: 1 }), casterToken: caster, targetToken: target, env });
  assert.deepEqual(ranged, { rangeOk: false, lineOfFireBlocked: false }, "the range decision stands; a non-Shot spell is never line-of-fire checked");
  assertSilent(calls);

  const shot = await sw25ZoneCastNotice({ spell: spell({ reach: 2, area: "shot" }), casterToken: caster, targetToken: target, env });
  assert.deepEqual(shot, { rangeOk: true, lineOfFireBlocked: true }, "the line-of-fire decision is still returned");
  assertSilent(calls);
  console.log("4. setting OFF -> no notice, both decisions still returned");
}

// ── 5. Unzoned scene: permissive decisions, silent (brief case 5) ───────────

{
  const scene = makeScene({ background: "maps/some-other-map.webp", walls: [barrierWall()] });
  const caster = tokenInZone("frontline", { scene });
  const target = tokenInZone("enemy-rearguard");
  const { env, calls } = makeEnv();

  const result = await sw25ZoneCastNotice({ spell: spell({ reach: 1, area: "shot" }), casterToken: caster, targetToken: target, env });

  assert.deepEqual(result, { rangeOk: true, lineOfFireBlocked: false }, "an uncalibrated scene advises nothing (membership is never guessed)");
  assertSilent(calls);
  console.log("5. unzoned scene -> permissive decisions, no notice");
}

// ── 6. No target token (the barrier-cast shape): permissive, silent ─────────

{
  const scene = makeScene({ walls: [barrierWall()] });
  const caster = tokenInZone("frontline", { scene });
  const { env, calls } = makeEnv();

  const result = await sw25ZoneCastNotice({ spell: spell({ name: "Ice Wall", area: "shot" }), casterToken: caster, targetToken: null, env });

  assert.deepEqual(result, { rangeOk: true, lineOfFireBlocked: false }, "barrier casts have no cast target - the advisory resolves permissive");
  assertSilent(calls);

  const missingTarget = await sw25ZoneCastNotice({ spell: spell({ reach: 1 }), casterToken: caster, targetToken: undefined, env });
  assert.deepEqual(missingTarget, { rangeOk: true, lineOfFireBlocked: false });
  assertSilent(calls);
  console.log("6. targetToken absent (barrier casts) -> permissive, silent");
}

// ── 7. Default setting getter: the established game.settings.read ───────────

{
  // Headless (no game global): the fallback is ENABLED (the default).
  delete globalThis.game;
  assert.equal(sw25ZoneNoticesSettingEnabled(), true, "without a game global the gate defaults to enabled");

  // A bound settings stub exercises the read path itself (the
  // restrictions-service suite's useGameSettings pattern).
  const reads = [];
  globalThis.game = {
    settings: {
      get: (namespace, key) => {
        reads.push({ namespace, key });
        return false;
      }
    }
  };
  assert.equal(sw25ZoneNoticesSettingEnabled(), false, "an explicit false disables the notices");
  assert.deepEqual(reads, [{ namespace: "sw25-taka", key: "enforceZoneNotices" }], "the default getter reads the registered key");

  globalThis.game.settings.get = () => undefined;
  assert.equal(sw25ZoneNoticesSettingEnabled(), true, "anything other than an explicit false counts as enabled");

  // End-to-end through the default getter: OFF suppresses the notice only.
  globalThis.game.settings.get = (namespace, key) => (key === "enforceZoneNotices" ? false : undefined);
  const scene = makeScene();
  const { calls } = makeEnv();
  const result = await sw25ZoneCastNotice({
    spell: spell({ reach: 1 }),
    casterToken: tokenInZone("allied-rearguard", { scene }),
    targetToken: tokenInZone("enemy-rearguard"),
    env: {}
  });
  assert.deepEqual(result, { rangeOk: false, lineOfFireBlocked: false }, "the decision stands");
  assertSilent(calls);

  delete globalThis.game;
  console.log("7. default getter: game.settings.get('sw25-taka', 'enforceZoneNotices') !== false, headless fallback enabled");
}

// ── 8. Purity: inputs never mutated, zones resolve from token centers ───────

{
  const scene = makeScene();
  const caster = tokenInZone("allied-rearguard", { scene, name: "Lola" });
  const target = tokenInZone("enemy-rearguard", { name: "Goblin" });
  const spellMock = spell({ name: "Fireball", reach: 1 });
  const snapshot = structuredClone({ caster, target, spell: spellMock, scene });
  const { env, calls } = makeEnv();

  await sw25ZoneCastNotice({ spell: spellMock, casterToken: caster, targetToken: target, env });

  assert.deepEqual(
    structuredClone({ caster, target, spell: spellMock, scene }),
    snapshot,
    "the spell, the tokens and the scene are never mutated"
  );
  assert.deepEqual(SW25_ZONE_IDS, ["enemy-rearguard", "frontline", "allied-rearguard"], "the zone vocabulary is untouched");
  assert.equal(calls.notify.length, 1, "the advisory emitted exactly once for this pair");
  console.log("8. pure: no input mutation, exact advisory shape, no block field ever");
}

console.log("zones-notices.test.mjs: OK - zone cast notice assertions passed.");
