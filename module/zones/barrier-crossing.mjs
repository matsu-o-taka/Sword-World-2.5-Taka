// Sword World 2.5 - Fire Wall crossing detector (Phase 6 zones/barriers, T7).
//
// The `preMoveToken` listener that watches movement paths cross the scene's
// Fire Wall barrier walls (Task 5's flagged walls) and resolves the passage
// consequences. RULE BASIS (verified 2026-12-16 against the source PDFs, CR II
// p. 172, "Fire Wall"): the wall blocks line of sight completely but does NOT
// prevent the passage of creatures, objects, and spells. A character passing
// through makes a Willpower check: failure = the character cannot pass and
// ends its movement at the previous area (the notice asks the GM to move the
// token back or accept the end position) and suffers full "Power 20 + Magic
// Power" fire magic damage; success = the character passes through after
// half damage. A character FORCED through the wall also makes the check, but
// success or failure only decides whether the damage is halved - the passage
// happens regardless.
//
// THE CRITICAL ORDERING: sw25.mjs must call sw25RegisterBarrierCrossing()
// immediately BEFORE registerSw25MovementRestrictions() (Phase 5). Hooks.call
// stops at the first listener returning `false`, so if the Phase 5 gate
// registered first, its rejection (immobile block, clamp) would swallow this
// detector for the very movements that cross a wall. This handler is
// SYNCHRONOUS and ALWAYS returns undefined: Fire Wall never blocks movement
// (the rules limit, the code never hard-blocks), so it can never reject, and
// the dialog + Willpower check + damage chain runs as a DETACHED follow-up
// (error-logged, never an unhandled rejection) - the same shape as the Phase 5
// gate's follow-ups. Its de-dupe key tolerates the Phase 5 clamp/override
// re-issue re-entering the hook with identical geometry (same key -> skip),
// while a different destination (e.g. a truncated path) is a fresh crossing.
//
// The movement payload is read exactly like the Phase 5 gate (the verified v14
// TokenPreMovementOperation shape: `origin` is the token's CURRENT position,
// the waypoints EXCLUDE the origin and split into passed/pending sections; a
// flat `movement.waypoints` fallback keeps direct calls simple). The readers
// live here because movement-restrictions.mjs keeps them private and this
// task's file list must not touch that module.
//
// Env pattern (zone-apply/barrier-walls/movement-restrictions): every Foundry
// read stays behind the injectable env - the prompt dialog, the Willpower roll
// flow, the damage-total computation and the damage application are all
// env-injectable so plain-node tests never touch a Foundry global; every
// default is a lazy, headless-safe read.

import { sw25BarrierWallsInScene } from "../effects/barrier-walls.mjs";
import { applyDamage } from "../combat/damage-application.mjs";
import { characterWillpower } from "../rules/spell-cast.mjs";
import { spellDamageMagicPower } from "../rules/spell-damage.mjs";
import { resolvePowerTableResult } from "../rules/power-table.mjs";
import { bindingsForSpell } from "../rules/spell-mechanics-catalog.mjs";
import { powerTableFor } from "../rules/power-table-catalog.mjs";
import { criticalFailureHTML, isCriticalFailure, isNaturalDouble, naturalDiceTotal } from "../rules/critical-failure.mjs";

const FLAG_SCOPE = "sw25-taka";

// The barrier spell id the wall service stores in the flag payload
// (SW25_BARRIER_SPELLS key); the binding lookups key on the spell's name.
const FIRE_WALL_SPELL = "fire-wall";
const FIRE_WALL_SPELL_NAME = "Fire Wall";

// De-dupe TTL. Precedent: the restriction-notices throttle window (5000 ms) -
// long enough to cover the Phase 5 clamp/override re-issue re-entering the
// hook, short enough that the same origin/destination geometry crossed again
// later (the character walked back and crossed once more) prompts again.
const SW25_BARRIER_CROSSING_TTL_MS = 5000;

// Registration guard: the listener is armed exactly once (sw25.mjs init).
let sw25BarrierCrossingRegistered = false;

// Module-level env override for tests (null = build the live default env).
let sw25BarrierCrossingEnvForTests = null;

// De-dupe store: de-dupe key -> the clock value it was recorded at. Pruned
// against the TTL on every read.
const sw25BarrierCrossingSeenKeys = new Map();

// ── Movement readers (the verified v14 shape, mirrored from Phase 5) ─────────

/**
 * A safe `{x, y}` copy of a point, or null when the coordinates are not finite
 * numbers (read-path tolerance - malformed shapes never throw).
 * @param {object} point
 * @returns {{x: number, y: number}|null}
 */
function numericPoint(point) {
  if (!point) return null;
  const x = Number(point.x);
  const y = Number(point.y);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/**
 * The movement waypoints EXCLUDING the origin, in path order: the real v14
 * operation splits them into `passed.waypoints` and `pending.waypoints`; a
 * flat `movement.waypoints` array is accepted as a fallback for direct calls.
 * Non-finite waypoints are dropped (the Phase 5 tolerance).
 * @param {object} movement The TokenPreMovementOperation (or simplified stub).
 * @returns {Array<{x: number, y: number}>}
 */
function movementWaypoints(movement) {
  const passed = movement?.passed?.waypoints;
  const pending = movement?.pending?.waypoints;
  if (Array.isArray(passed) || Array.isArray(pending)) {
    return [
      ...(Array.isArray(passed) ? passed : []),
      ...(Array.isArray(pending) ? pending : [])
    ].map(numericPoint).filter(Boolean);
  }
  const flat = movement?.waypoints;
  return Array.isArray(flat) ? flat.map(numericPoint).filter(Boolean) : [];
}

// ── Geometry ─────────────────────────────────────────────────────────────────

/**
 * The movement legs: consecutive point pairs through the path
 * (origin, waypoint, waypoint, ...). The waypoints EXCLUDE the origin (the
 * verified v14 shape). Inputs may be `{x, y}` points or `[x, y]` tuples;
 * non-finite points are dropped and the remaining points still form the legs.
 * @param {{x: number, y: number}|number[]} origin The movement origin.
 * @param {Array<{x: number, y: number}|number[]>} waypoints The path points.
 * @returns {number[][][]} Legs as `[[x0, y0], [x1, y1]][]`.
 */
export function sw25BarrierCrossingLegs(origin, waypoints) {
  const asTuple = (point) => Array.isArray(point) ? point : [point?.x, point?.y];
  const points = [origin, ...(Array.isArray(waypoints) ? waypoints : [])]
    .map(point => {
      const [x, y] = asTuple(point).map(Number);
      return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
    })
    .filter(Boolean);
  const legs = [];
  for (let index = 0; index + 1 < points.length; index++) {
    legs.push([points[index], points[index + 1]]);
  }
  return legs;
}

// The orientation sign of the triple p->q->r: +1 counterclockwise, -1
// clockwise, 0 collinear. Pure integer-style arithmetic on exact numbers - no
// epsilon tolerance, so the convention below stays deterministic.
const orient = (p, q, r) =>
  Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));

// Whether the collinear point r lies within the p-q bounding box (inclusive).
const withinBox = (p, q, r) =>
  Math.min(p[0], q[0]) <= r[0] && r[0] <= Math.max(p[0], q[0])
  && Math.min(p[1], q[1]) <= r[1] && r[1] <= Math.max(p[1], q[1]);

/**
 * Whether two segments intersect. CONVENTION (documented, deterministic):
 * intersection is INCLUSIVE - a proper crossing, an endpoint touching the
 * other segment, and a collinear overlap all count, because a movement leg
 * that starts, ends, or lies along a Fire Wall has entered the fire; a leg
 * that merely passes NEAR the wall is a near-miss and never counts. Degenerate
 * zero-length geometry (a leg or wall collapsed to a point) crosses when the
 * point lies on the other segment. Non-finite coordinates deterministically
 * resolve false (NaN comparisons fail).
 * @param {number[]} a First point of the first segment `[x, y]`.
 * @param {number[]} b Second point of the first segment.
 * @param {number[]} c First point of the second segment.
 * @param {number[]} d Second point of the second segment.
 * @returns {boolean}
 */
export function sw25SegmentsCross([a, b], [c, d]) {
  const d1 = orient(c, d, a);
  const d2 = orient(c, d, b);
  const d3 = orient(a, b, c);
  const d4 = orient(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  if (d1 === 0 && withinBox(c, d, a)) return true;
  if (d2 === 0 && withinBox(c, d, b)) return true;
  if (d3 === 0 && withinBox(a, b, c)) return true;
  if (d4 === 0 && withinBox(a, b, d)) return true;
  return false;
}

/**
 * The wall's segment as a `[x0, y0], [x1, y1]` point pair, or null when the
 * wall carries no finite 4-number segment (malformed walls are skipped, never
 * thrown on).
 * @param {object} wall A v14 Wall document (or mock) with `c = [x0, y0, x1, y1]`.
 * @returns {[number[], number[]]|null}
 */
function wallSegment(wall) {
  const c = Array.isArray(wall?.c) ? wall.c : [];
  const [x0, y0, x1, y1] = c.map(Number);
  return [x0, y0, x1, y1].every(Number.isFinite) ? [[x0, y0], [x1, y1]] : null;
}

// ── De-dupe store (TTL via the injected clock) ───────────────────────────────

function pruneBarrierCrossingKeys(nowMs) {
  for (const [key, at] of sw25BarrierCrossingSeenKeys) {
    if (nowMs - at >= SW25_BARRIER_CROSSING_TTL_MS) sw25BarrierCrossingSeenKeys.delete(key);
  }
}

function sw25BarrierCrossingSeen(key, nowMs) {
  pruneBarrierCrossingKeys(nowMs);
  return sw25BarrierCrossingSeenKeys.has(key);
}

function sw25BarrierCrossingRemember(key, nowMs) {
  sw25BarrierCrossingSeenKeys.set(key, nowMs);
}

/**
 * The injected clock read, defended: a missing or throwing clock resolves 0 so
 * the handler's synchronous contract can never break on env failures.
 * @param {object} env The effective env.
 * @returns {number}
 */
function safeNow(env) {
  try {
    const value = Number(env.now?.());
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

// ── Default env fields (the lazy, headless-safe reads) ───────────────────────

/**
 * Warn toast, default env field. Headless-safe: without the Foundry `ui`
 * global this is a no-op (Node tests always inject notice).
 * @param {string} message The user-facing notice.
 */
function defaultNotice(message) {
  if (typeof ui === "undefined") return;
  ui?.notifications?.warn?.(message);
}

// Escape helper for the prompt content (only executed on live dialog paths).
const escape = value => foundry.utils.escapeHTML(String(value ?? ""));

/**
 * The default crossing prompt (DialogV2.wait to the CONTROLLING user - the
 * hook fires on the client that issued the movement update). Returns true only
 * when the user rolls the Willpower check; Cancel, dismissal, and any dialog
 * failure resolve null/false = the failure path (the brief: a cancelled dialog
 * counts as failure). The content states the forced-movement rule per the spec
 * (the hook cannot distinguish forced from voluntary movement).
 * @param {{actor: object, wall: object}} request The crossing request.
 * @param {{dialog?: {wait?: (options: object) => Promise<unknown>}}} env
 *   Injectable environment (env.dialog overrides the DialogV2 class).
 * @returns {Promise<boolean>} True = attempt the passage (roll the check).
 */
async function defaultCrossingPrompt(request, env = {}) {
  const Dialog = env.dialog ?? (typeof foundry === "undefined" ? null : foundry?.applications?.api?.DialogV2);
  if (typeof Dialog?.wait !== "function") return false;
  const actorName = escape(request?.actor?.name);
  try {
    const answer = await Dialog.wait({
      window: { title: `${FIRE_WALL_SPELL_NAME} — ${request?.actor?.name ?? "Character"}` },
      modal: true,
      content: `<p><strong>${actorName}</strong> crosses a <strong>${FIRE_WALL_SPELL_NAME}</strong> (CR II p. 172). Passage requires a Willpower check.</p><p><strong>Failure:</strong> the character remains in the previous area and takes full Power 20 + Magic Power fire damage. <strong>Success:</strong> half damage and the passage continues.</p><p class="notes">A character forced through the wall makes the same check: the passage happens regardless, and the result only decides whether the damage is halved.</p>`,
      buttons: [
        { action: "roll", label: "Roll Willpower (attempt passage)", default: true, callback: () => true },
        { action: "cancel", label: "Cancel (remain in the previous area)", icon: "fa-solid fa-xmark" }
      ]
    });
    return answer === true;
  } catch {
    // A dismissed/rejected close is a cancellation (DialogV2 close paths), not
    // an error to propagate into the movement workflow.
    return false;
  }
}

/**
 * The Willpower modifier through the actor's EXISTING roll flows: characters
   use the spell flow's established Willpower (highest class level + Spirit
 * bonus + the resistance.willpower and skill.all ledger entries); monsters and
 * other types use the monster sheet's read of the X(Y) resistance stat
 * ("3 (10)" -> 3).
 * @param {object} actor The crossing actor.
 * @returns {number}
 */
function willpowerModifier(actor) {
  if (actor?.type === "character") return characterWillpower(actor);
  const raw = String(actor?.system?.willpower ?? "").trim();
  const parsed = Number(raw.match(/-?\d+/)?.[0]);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * The default Willpower check - the system's existing 2d6 roll flow (the same
 * shape the spell resistance flow and both sheets use): `2d6 + modifier`,
 * posted to chat with the actor as speaker and the established automatic
 * failure decoration. OUTCOME: natural double 1 is the automatic failure and
 * natural double 6 the automatic success (the system's established natural
 * rules); the remaining totals resolve against the target value. CR II p. 172
 * sets no difficulty (the GM sets target values, CR I p. 357), so the default
 * target value is 10 - the rules' own standard target value (CR I: "a
 * successful search check against a target value of 10") - overridable through
 * env.willpowerTargetValue. Headless-safe: without the live roll globals the
 * check resolves failed (the defaultDialogConfirm pattern).
 * @param {object} actor The crossing actor.
 * @param {object} env The effective env.
 * @returns {Promise<boolean>} True = the check succeeded (half damage).
 */
async function defaultWillpowerCheck(actor, env = {}) {
  if (typeof Roll === "undefined" || typeof ChatMessage === "undefined") return false;
  const modifier = willpowerModifier(actor);
  const roll = await new Roll(`2d6 + ${modifier}`).evaluate();
  const criticalFailure = isCriticalFailure(roll);
  await roll.toMessage({
    speaker: ChatMessage.getSpeaker({ actor }),
    flavor: `${escape(actor?.name)} — Willpower Check (Fire Wall passage, 2d6 + ${modifier})${criticalFailure ? criticalFailureHTML() : ""}`
  });
  if (criticalFailure) return false;
  if (isNaturalDouble(roll, 6)) return true;
  const target = Number(env.willpowerTargetValue ?? 10);
  return Number(roll.total) >= (Number.isFinite(target) ? target : 10);
}

/**
 * The wall's owning effect's caster: the barrier flag's effectId resolved
 * across the linked actors (base actors + unlinked token actors), returning the
 * effect's parent actor. Null when nothing resolves - the damage default then
 * contributes no Magic Power (never invent one for the wrong actor).
 * @param {object} wall The Fire Wall document.
 * @returns {object|null} The caster actor, or null.
 */
function wallCasterActor(wall) {
  const effectId = wall?.flags?.[FLAG_SCOPE]?.barrier?.effectId;
  if (!effectId) return null;
  const baseActors = typeof game === "undefined" ? [] : [...(game?.actors ?? [])];
  const tokenActors = typeof canvas === "undefined"
    ? []
    : [...(canvas?.tokens?.placeables ?? [])].map(token => token?.actor).filter(Boolean);
  for (const candidate of [...baseActors, ...tokenActors]) {
    const effect = candidate?.effects?.get?.(effectId);
    if (effect) return effect.parent ?? candidate;
  }
  return null;
}

/**
 * The caster's casting class: the class the caster's Magic Power roll flow
 * stored (system.combat.magicClassId), else the highest-level class item (the
 * same basis the sheet and characterWillpower use). Null for casters without
 * class items (monsters).
 * @param {object} caster The wall's caster.
 * @returns {object|null} The class Item, or null.
 */
function castingClassOf(caster) {
  const classes = [...(caster?.items ?? [])].filter(item => item?.type === "class");
  if (!classes.length) return null;
  const magicClassId = caster.system?.combat?.magicClassId;
  const stored = magicClassId ? classes.find(item => item?.id === magicClassId) : null;
  if (stored) return stored;
  return classes.reduce((highest, item) =>
    Number(item?.system?.level ?? 0) > Number(highest?.system?.level ?? 0) ? item : highest, classes[0]);
}

/**
 * The wall caster's effective Magic Power (DEC-28 shared source), 0 when the
 * caster cannot be resolved.
 * @param {object|null} caster The wall's caster.
 * @returns {number}
 */
function casterMagicPower(caster) {
  if (!caster) return 0;
  const power = Number(spellDamageMagicPower(caster, castingClassOf(caster)));
  return Number.isFinite(power) ? power : 0;
}

/**
 * The Fire Wall spell Item on the wall's caster (falling back to the crossing
 * actor's own copy), matched by the spell's name like the cast flows do.
 * @param {object} wall The Fire Wall document.
 * @param {object|null} actor The crossing actor (fallback owner).
 * @returns {object|null} The spell Item, or null.
 */
function fireWallSpellItem(wall, actor) {
  const owner = wallCasterActor(wall) ?? actor ?? null;
  if (!owner?.items) return null;
  const name = FIRE_WALL_SPELL_NAME.toLocaleLowerCase();
  return [...owner.items].find(item =>
    item?.type === "spell" && String(item?.name ?? "").trim().toLocaleLowerCase() === name) ?? null;
}

/**
 * The reviewed M01 binding's Power table (`module/data/spell-mechanics-bindings.json`,
 * key "fire wall": `{ power: 20, powerTable: true }`) through the standard CR III
 * catalog. Null when the binding carries no Power-table entry.
 * @returns {Record<string, number>|null}
 */
function bindingPowerTable() {
  const binding = bindingsForSpell(FIRE_WALL_SPELL_NAME);
  const m01 = Array.isArray(binding?.mechanics) ? binding.mechanics.find(m => m?.id === "M01") : null;
  const params = m01?.params;
  if (!params || params.powerTable !== true) return null;
  const power = Number(params.power);
  return Number.isInteger(power) ? powerTableFor(power) : null;
}

/**
 * The default crossing damage: the "Power 20 + Magic Power" fire magic damage
 * of CR II p. 172, computed exactly like the spell damage flow resolves a
 * Power-table entry - one 2d6 roll through the table lookup (resolvePowerTableResult)
 * plus the caster's effective Magic Power (spellDamageMagicPower). The wall's
 * OWN spell Item is preferred (its system.powerTable), else the reviewed M01
 * binding's Power 20 through the standard catalog. The passage damage is a
 * single Power-table roll - not a cast damage roll - so no critical chain runs
 * and no Success Value is preserved (there is none). Headless-safe: without
 * the Roll global no roll can exist and the total resolves 0.
 * @param {{wall: object, actor: object}} request The crossing request.
 * @returns {Promise<number>} The damage total.
 */
async function defaultCrossingDamage(request = {}) {
  if (typeof Roll === "undefined") return 0;
  const roll = await new Roll("2d6").evaluate();
  const natural = naturalDiceTotal(roll);
  const item = fireWallSpellItem(request?.wall, request?.actor);
  const table = item?.system?.powerTable ?? bindingPowerTable();
  const tableValue = resolvePowerTableResult(table ? { system: { powerTable: table } } : null, natural).result;
  return tableValue + casterMagicPower(wallCasterActor(request?.wall));
}

/**
 * The default damage application: the established damage pipeline. Headless
 * defaults no-op (the defaultCreateChatMessage pattern) - the live pipeline
 * needs the Foundry globals.
 * @param {object} input The applyDamage payload.
 * @returns {Promise<object|null>} The pipeline result, or null headless.
 */
async function defaultApplyDamage(input) {
  if (typeof ChatMessage === "undefined" || typeof foundry === "undefined") return null;
  return applyDamage(input);
}

// ── The detached chain (runs AFTER the hook has returned undefined) ──────────

/**
 * Run the detached prompt/check/damage work for one crossed wall. The hook
 * call is synchronous and has returned undefined by the time this runs; a
 * failure is logged, never an unhandled rejection (the Phase 5 pattern).
 * @param {() => Promise<void>} work The follow-up work.
 */
function dispatchSw25BarrierCrossingFollowUp(work) {
  Promise.resolve()
    .then(work)
    .catch(error => console.error("[SW25 Barrier Crossing] follow-up failed", error));
}

/**
 * Apply one crossing's damage and post the rules notice. Notice BEFORE the
 * write (the Phase 5 precedent): a damage failure must never silence the GM
 * instruction. A FAILED check notices the consequence; a SUCCESSFUL one needs
 * no notice (the damage card shows the halved application).
 * @param {object} input The crossing context.
 * @returns {Promise<void>}
 */
async function applyCrossingDamage({ actor, wall, env, passed, forced }) {
  const requested = Number(await env.crossingDamage({ wall, actor, env }, env));
  const total = Number.isFinite(requested) ? requested : 0;
  if (!passed && !forced) {
    env.notice(`Sword World 2.5 barriers: ${actor?.name ?? "The character"} failed the ${FIRE_WALL_SPELL_NAME} passage check (CR II p. 172) and remains in the previous area — the character takes full Power 20 + Magic Power fire damage.`);
  }
  if (!passed && forced) {
    env.notice(`Sword World 2.5 barriers: ${actor?.name ?? "The character"} is forced through a ${FIRE_WALL_SPELL_NAME} (CR II p. 172) — the passage happens regardless; the failed Willpower check means full Power 20 + Magic Power fire damage.`);
  }
  await env.applyDamage({ actor, total, damageType: "magical", element: "fire", factor: passed ? 0.5 : 1 });
}

/**
 * The detached follow-up for one crossed Fire Wall: the prompt (voluntary
 * movement) -> the Willpower check -> the damage. Forced movement skips the
 * prompt (the passage happens regardless, CR II p. 172) and resolves the
 * damage per the same check. A cancelled/failed prompt is the failure path.
 * @param {{token: object, actor: object, wall: object, movement: object,
 *   env: object}} context The crossing context.
 * @returns {Promise<void>}
 */
async function crossingFollowUp({ token, actor, wall, movement, env }) {
  const forced = typeof env.isForced === "function" ? (await env.isForced(token, movement)) === true : false;
  if (!forced) {
    let answer = false;
    try {
      answer = (await env.crossingPrompt({ actor, wall, forced }, env)) === true;
    } catch {
      // A throwing prompt resolves the failure path (the cancelled-dialog
      // semantics), not an error to propagate.
      answer = false;
    }
    if (!answer) {
      await applyCrossingDamage({ actor, wall, env, passed: false, forced: false });
      return;
    }
  }
  const passed = (await env.willpowerCheck(actor, env)) === true;
  await applyCrossingDamage({ actor, wall, env, passed, forced });
}

// ── The detector ─────────────────────────────────────────────────────────────

/**
 * The effective env: the explicit call env, overlaid on the module-level test
 * override, overlaid on the live defaults (every field headless-safe).
 * @param {object} explicit The explicit env (direct callers).
 * @returns {object} The effective env.
 */
function effectiveCrossingEnv(explicit = {}) {
  const override = sw25BarrierCrossingEnvForTests ?? {};
  return {
    notice: explicit.notice ?? override.notice ?? defaultNotice,
    crossingPrompt: explicit.crossingPrompt ?? override.crossingPrompt ?? defaultCrossingPrompt,
    willpowerCheck: explicit.willpowerCheck ?? override.willpowerCheck ?? defaultWillpowerCheck,
    crossingDamage: explicit.crossingDamage ?? override.crossingDamage ?? defaultCrossingDamage,
    applyDamage: explicit.applyDamage ?? override.applyDamage ?? defaultApplyDamage,
    isForced: explicit.isForced ?? override.isForced ?? (() => false),
    now: explicit.now ?? override.now ?? (() => Date.now()),
    willpowerTargetValue: explicit.willpowerTargetValue ?? override.willpowerTargetValue ?? 10,
    scene: explicit.scene ?? override.scene ?? null,
    dialog: explicit.dialog ?? override.dialog ?? null
  };
}

/**
 * The Fire Wall crossing detector for one movement. For every fire wall on the
 * scene whose segment any movement leg crosses: the de-dupe key
 * `sceneId:tokenId:x0,y0->x1,y1:wallId` (the movement's origin -> destination
 * geometry + the wall, so one prompt per barrier per movement that survives
 * the Phase 5 clamp re-issue re-entering with identical geometry; a different
 * destination is a fresh key), then the detached async chain (prompt -> check
 * -> damage). SYNCHRONOUS and ALWAYS undefined - Fire Wall never blocks
 * movement (CR II p. 172), so this can never reject and never swallow a later
 * listener's decision.
 *
 * @param {object} token The moving TokenDocument (`id`, `actor`, `x`, `y`,
 *   `parent` - the scene).
 * @param {object} movement The TokenPreMovementOperation (real v14 shape, or
 *   the simplified flat-waypoint shape for direct calls).
 * @param {object} [env] Injectable environment (see effectiveCrossingEnv).
 * @returns {undefined} Always undefined (the synchronous contract).
 */
export function sw25HandleBarrierCrossing(token, movement, env = {}) {
  const envBag = effectiveCrossingEnv(env);

  // The scene: the explicit env scene, else the token's parent (the hook's
  // TokenDocument), else the canvas scene.
  const scene = envBag.scene ?? token?.parent ?? (typeof canvas === "undefined" ? null : canvas?.scene ?? null);
  if (!scene) return undefined;

  // Fire walls only: the Task 5 barrier walls filtered to the Fire Wall spell
  // (Stone/Ice Walls have their own consequences; ice blocks movement through
  // the v14 wall itself, and neither prompts a passage check).
  const fireWalls = sw25BarrierWallsInScene(scene)
    .filter(wall => wall?.flags?.[FLAG_SCOPE]?.barrier?.spell === FIRE_WALL_SPELL);
  if (!fireWalls.length) return undefined;

  // The movement legs: the origin (the token's current position - the real
  // operation's `origin`, else the document's own x/y) plus the waypoints,
  // which never include the origin (verified v14 shape).
  const origin = numericPoint(movement?.origin) ?? numericPoint({ x: token?.x, y: token?.y });
  if (!origin) return undefined;
  const waypoints = movementWaypoints(movement);
  const legs = sw25BarrierCrossingLegs(origin, waypoints);
  if (!legs.length) return undefined;

  // The actor anchors the whole detached chain (prompt, check, damage);
  // without one there is nothing to prompt for.
  const actor = token?.actor ?? null;
  if (!actor) return undefined;

  const destination = waypoints[waypoints.length - 1] ?? origin;
  const geometry = `${origin.x},${origin.y}->${destination.x},${destination.y}`;
  const nowMs = safeNow(envBag);
  for (const wall of fireWalls) {
    const segment = wallSegment(wall);
    if (!segment) continue;
    if (!legs.some(leg => sw25SegmentsCross(leg, segment))) continue;
    const key = `${scene?.id ?? ""}:${token?.id ?? ""}:${geometry}:${wall?.id ?? ""}`;
    // One prompt per barrier per movement: an already-seen key (the Phase 5
    // clamp re-issue re-enters with identical geometry) is skipped.
    if (sw25BarrierCrossingSeen(key, nowMs)) continue;
    sw25BarrierCrossingRemember(key, nowMs);
    dispatchSw25BarrierCrossingFollowUp(() => crossingFollowUp({ token, actor, wall, movement, env: envBag }));
  }
  return undefined;
}

// ── Registration and test hooks ──────────────────────────────────────────────

/**
 * The registered `preMoveToken` listener. SYNCHRONOUS, ALWAYS undefined: Fire
 * Wall never blocks movement (CR II p. 172). Registered BEFORE the Phase 5
 * movement gate (see the header): Hooks.call stops at the first listener
 * returning `false`, and this listener never does.
 * @param {object} token The moving TokenDocument.
 * @param {object} movement The TokenPreMovementOperation.
 * @returns {undefined} Always undefined.
 */
function sw25PreMoveTokenCrossingHandler(token, movement) {
  sw25HandleBarrierCrossing(token, movement, sw25BarrierCrossingEnvForTests ?? {});
  return undefined;
}

/**
 * Register the crossing detector on the `preMoveToken` hook, exactly once
 * (idempotent). Called from sw25.mjs during init, IMMEDIATELY BEFORE
 * registerSw25MovementRestrictions() - the ordering requirement in the header
 * comment. The handler reads everything lazily, so registration time carries
 * no world-data dependency.
 * @returns {void}
 */
export function sw25RegisterBarrierCrossing() {
  if (sw25BarrierCrossingRegistered) return;
  sw25BarrierCrossingRegistered = true;
  Hooks.on("preMoveToken", sw25PreMoveTokenCrossingHandler);
}

/**
 * Install the module-level env override for tests (the Foundry hook signature
 * is fixed, so the registered handler cannot take an env per call). Pass an
 * object with any of the env fields (crossingPrompt, willpowerCheck,
 * crossingDamage, applyDamage, notice, isForced, now, willpowerTargetValue,
 * scene, dialog); omitted fields fall back to the live defaults.
 * @param {object|null} env - The env bag, or null to clear.
 * @returns {void}
 */
export function __setSw25BarrierCrossingEnvForTests(env) {
  sw25BarrierCrossingEnvForTests = env ?? null;
}

/**
 * Remove the module-level env override installed for tests.
 * @returns {void}
 */
export function __resetSw25BarrierCrossingEnvForTests() {
  sw25BarrierCrossingEnvForTests = null;
}

/**
 * Clear the de-dupe store (tests start each section from a fresh map).
 * @returns {void}
 */
export function __resetSw25BarrierCrossingDeDupeForTests() {
  sw25BarrierCrossingSeenKeys.clear();
}
