// Sword World 2.5 - movement restriction enforcement (Phase 5 enforcement,
// Task 6).
//
// The `preMoveToken` gate for restricted actors, consuming the Task 2 query
// service (sw25ActorRestrictions → the `move` facet) and the Task 3 notice
// layer: an `immobile` move facet (condition table or stored payload)
// hard-blocks EVERY movement of the token's actor; a `limited` facet clamps
// the attempted path to the actor's `moveLimitMeters` budget converted through
// the scene grid. The mechanism is REJECT + RE-ISSUE (spec
// docs/superpowers/specs/2026-12-12-phase5-restrictions-enforcement-design.md):
// the original update workflow is stopped, and a confirmed GM override (or the
// non-GM clamp) re-issues a direct
// `tokenDoc.update({x, y}, {sw25RestrictionReissue: true})` — the guard option
// ALWAYS passes this gate, so the re-issue can never loop.
//
// VERIFIED Foundry v14 hook semantics (shipped client source
// FoundryPortable/App/resources/app/public/scripts/foundry.mjs; documented in
// task-6-report.md):
//   - The movement workflow calls `Hooks.call("preMoveToken", tokenDoc, move,
//     options)` SYNCHRONOUSLY (TokenDocument movement preparation ~L63816;
//     Hooks.call ~L26825 stops only when a listener returns `false`
//     synchronously). An ASYNC handler returns a truthy Promise and could
//     never reject — so this gate is a SYNCHRONOUS decision, and the async
//     notice + GM-override + re-issue work runs as a DETACHED follow-up
//     (error-logged, never an unhandled rejection). The observable contract
//     is unchanged: the movement is stopped first, the re-issue happens after.
//   - `movement` (TokenPreMovementOperation) is Object.seal + deepFreeze
//     except `autoRotate`/`showRuler`: waypoints are readable, NOT writable.
//     It carries `origin` — the token's CURRENT position (`tokenDoc.x/y`,
//     i.e. `_source.x/y` pre-commit) — and the waypoints WITHOUT the origin,
//     split into `passed.waypoints` (up to `destination`) and
//     `pending.waypoints` (planned continuations). There is NO flat
//     `movement.waypoints`; the handler reads the real shape first and
//     accepts a flat `movement.waypoints` fallback for direct calls (the
//     simplified shape the task brief's cases are written against).
//   - Returning `false` makes the workflow delete the movement fields from the
//     update and stop; a plain `tokenDoc.update({x, y})` IS a movement update
//     (waypoints are inferred from the changed position), so the re-issued
//     update re-enters this hook and passes through the guard option above.
//
// Setting gate: `enforceActionRestrictions` is read INSIDE the query service —
// with the setting OFF every facet is null and this gate never fires.
//
// Grid fallback (the brief's documented degrade): a grid that cannot be read
// (no canvas, or distance/size not finite positive numbers) means the pixel
// budget cannot be measured — `limited` then ALLOWS the movement (never blocks
// on missing measurement data) while `immobile` still hard-blocks (it needs no
// measurement).
//
// snap: the env's optional `snap(point)` defaults to IDENTITY and is not
// applied by this gate. v14's own movement workflow already snaps and
// constrains the re-issued update's waypoints (`#inferMovementWaypoints` +
// constrainMovementPath), so pre-snapping here would double-apply; snapping
// the clamp endpoint could also push it past the exact budget boundary. The
// hook stays in the env for a future builder decision (e.g. wiring
// canvas.grid.snapPosition if tables want grid-aligned clamps, at the cost of
// boundary exactness).
//
// Test hook: Foundry fixes the hook signature, so the handler cannot take an
// env per call the way the Task 3 helpers do. Node tests install a full
// env bag through __setSw25MovementNoticeEnvForTests / __reset...; without an
// override the same env contracts as Task 3 are built lazily from the live
// Foundry globals (notify/createChatMessage/isGM/dialogConfirm/now — mirrored
// here with the identical headless-safe fallbacks — plus grid/snap).

import { sw25ActorRestrictions } from "./restrictions.mjs";
import { sw25MaybeOverrideForGM, sw25ReportRestrictionBlock } from "./restriction-notices.mjs";
import { sw25MetersToPx, sw25PathLengthPx, sw25TruncatePathPx } from "./movement-math.mjs";

// Registration guard: the gate is armed exactly once (sw25.mjs init).
let sw25MovementRestrictionsRegistered = false;

// Module-level env override for tests (null = build the live default env).
let sw25MovementNoticeEnvForTests = null;

// ── Default env (the same contracts as Task 3's env, mirrored) ───────────────

// Warn toast, default env field. Headless-safe: without the Foundry `ui`
// global this is a no-op (Node tests always inject notify).
function defaultNotify(message) {
  if (typeof ui === "undefined") return;
  ui?.notifications?.warn?.(message);
}

// Chat post, default env field. Returns the created Message document, or null
// when ChatMessage is unavailable (headless).
function defaultCreateChatMessage(data) {
  if (typeof ChatMessage === "undefined" || typeof ChatMessage?.create !== "function") return null;
  return ChatMessage.create(data);
}

// GM check, default env field. Fail-safe: without a live `game.user` this
// reports NOT a GM, so an override can never be granted by accident.
function defaultIsGM() {
  if (typeof game === "undefined") return false;
  return game?.user?.isGM === true;
}

// DialogV2.confirm wrapper, default env field (the project's established
// confirm shape). Without DialogV2 (headless) the question resolves rejected.
async function defaultDialogConfirm(options) {
  const DialogV2 = typeof foundry === "undefined" ? null : foundry?.applications?.api?.DialogV2;
  if (typeof DialogV2?.confirm !== "function") return false;
  return (await DialogV2.confirm(options)) === true;
}

function defaultNow() {
  return Date.now();
}

// Grid read, default env field: the scene grid's meters-per-square and
// pixels-per-square. Missing canvas/reads yield NaN (the caller treats every
// non-finite as "cannot measure").
function defaultGrid() {
  const grid = typeof canvas === "undefined" ? null : canvas?.grid;
  return {
    distance: Number(grid?.distance),
    sizePx: Number(grid?.size)
  };
}

/**
 * The env bag for one enforcement event: the test override when installed,
 * with every field defaulted to the live Foundry read. Notice fields keep the
 * Task 3 contracts; grid/snap are movement-specific.
 * @returns {object} The effective env.
 */
function effectiveMovementEnv() {
  const override = sw25MovementNoticeEnvForTests ?? {};
  return {
    notify: override.notify ?? defaultNotify,
    createChatMessage: override.createChatMessage ?? defaultCreateChatMessage,
    isGM: override.isGM ?? defaultIsGM,
    dialogConfirm: override.dialogConfirm ?? defaultDialogConfirm,
    now: override.now ?? defaultNow,
    ...(override.userId !== undefined ? { userId: override.userId } : {}),
    ...(override.users !== undefined ? { users: override.users } : {}),
    grid: override.grid ?? defaultGrid,
    snap: override.snap ?? (point => point)
  };
}

// Run the detached follow-up for an already-rejected movement. The hook call
// is synchronous and has returned `false` by the time this runs; a failure in
// the notice/override/re-issue chain is logged, never an unhandled rejection.
function dispatchSw25MovementFollowUp(work) {
  Promise.resolve()
    .then(work)
    .catch(error => console.error("[SW25 Movement Restrictions] enforcement follow-up failed", error));
}

// ── Movement operation readers (the verified v14 shape) ──────────────────────

/**
 * A safe `{x, y}` copy of a point, or null when the coordinates are not finite
 * numbers (read-path tolerance — malformed shapes never throw).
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
 * The movement waypoints EXCLUDING the origin, in path order. The real v14
 * operation splits them into `passed.waypoints` (up to the destination) and
 * `pending.waypoints` (planned continuations); a flat `movement.waypoints`
 * array is accepted as a fallback for direct calls (the simplified shape the
 * task brief's cases are written against). Non-finite waypoints are dropped.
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

/**
 * The pixel budget for a limited move, or NaN when it cannot be measured (grid
 * read failure, degenerate grid numbers, or a non-numeric payload limit — the
 * validator guarantees a finite positive limit, the read path defends anyway).
 * @param {object} move The `move` facet entry (mode "limited").
 * @param {object} env The effective env (grid()).
 * @returns {number} The budget in pixels, or NaN = cannot measure.
 */
function movementBudgetPx(move, env) {
  let grid = null;
  try {
    grid = env.grid?.();
  } catch {
    return NaN;
  }
  const distance = Number(grid?.distance);
  const sizePx = Number(grid?.sizePx);
  if (!Number.isFinite(distance) || distance <= 0 || !Number.isFinite(sizePx) || sizePx <= 0) return NaN;
  const budget = sw25MetersToPx(Number(move?.moveLimitMeters), distance, sizePx);
  return Number.isFinite(budget) && budget > 0 ? budget : NaN;
}

// ── Detached follow-ups (run AFTER the hook has returned false) ──────────────

/**
 * Immobile follow-up: report the block, offer the GM-only override, and on a
 * confirmed override re-issue the ORIGINAL destination with the guard option
 * (a fresh movement update that passes the gate).
 * @returns {Promise<void>}
 */
async function immobileFollowUp(tokenDoc, actor, move, destination, env) {
  await sw25ReportRestrictionBlock({ actor, facet: move.facet, reason: move.reason, action: "move" }, env);
  const override = await sw25MaybeOverrideForGM({ actor, facet: move.facet, reason: move.reason, action: "move" }, env);
  if (override && destination) {
    await tokenDoc.update({ x: destination.x, y: destination.y }, { sw25RestrictionReissue: true });
  }
}

/**
 * Limited follow-up for an over-budget movement. A GM is reported to and
 * offered the override (confirmed → the ORIGINAL destination is re-issued);
 * anyone else is CLAMPED: the clamp notice posts BEFORE the truncated
 * endpoint is re-issued with the guard option, so a rejected update can never
 * silence the block (the notice is the visible half of the clamp).
 * @returns {Promise<void>}
 */
async function limitedFollowUp(tokenDoc, actor, move, destination, clampedEnd, env) {
  if (env.isGM?.() === true) {
    await sw25ReportRestrictionBlock({ actor, facet: move.facet, reason: move.reason, action: "move" }, env);
    const override = await sw25MaybeOverrideForGM({ actor, facet: move.facet, reason: move.reason, action: "move" }, env);
    if (override && destination) {
      await tokenDoc.update({ x: destination.x, y: destination.y }, { sw25RestrictionReissue: true });
    }
    return;
  }
  // The clamp report precedes the re-issue update: the clamp itself was
  // already decided by the gate, and if the update throws the detached catch
  // logs it while the block stays visible (anti-goal: "a block that shows
  // nothing").
  const meters = Number(move?.moveLimitMeters);
  const action = Number.isFinite(meters) ? `move (clamped to ${meters} m)` : "move (clamped)";
  await sw25ReportRestrictionBlock({ actor, facet: move.facet, reason: move.reason, action }, env);
  if (clampedEnd) {
    await tokenDoc.update({ x: clampedEnd.x, y: clampedEnd.y }, { sw25RestrictionReissue: true });
  }
}

// ── The gate ─────────────────────────────────────────────────────────────────

/**
 * The `preMoveToken` handler: the synchronous movement gate. Returns `false`
 * to reject the movement (the workflow deletes the movement fields and stops);
 * the async notice + override + re-issue work runs detached. Everything the
 * gate needs (restrictions, path, budget) is decided synchronously from the
 * verified v14 operation shape.
 *
 * @param {object} tokenDoc - The moving TokenDocument (`actor`, `x`, `y`,
 *   `update`).
 * @param {object} movement - The TokenPreMovementOperation (real v14 shape,
 *   or the simplified flat-waypoint shape for direct calls).
 * @param {object} operation - The update operation; `sw25RestrictionReissue:
 *   true` ALWAYS allows (the re-issued update's guard — no infinite loop).
 * @returns {boolean|void} `false` rejects the movement; anything else allows.
 */
export function sw25PreMoveTokenHandler(tokenDoc, movement, operation) {
  // 1. The re-issued update (GM override / clamp) always passes: without this
  //    guard the re-issue would re-enter this gate forever.
  if (operation?.sw25RestrictionReissue === true) return undefined;

  // 2. No actor, or no active move restriction → allow. The setting gate lives
  //    inside the query service: OFF ⇒ every facet null ⇒ allow.
  const actor = tokenDoc?.actor;
  if (!actor) return undefined;
  const move = sw25ActorRestrictions(actor).move;
  if (!move) return undefined;

  // The attempted path: the origin (the token's current position — the real
  // operation's `origin`, else the document's own x/y) followed by the
  // waypoints, which never include the origin (verified v14 shape).
  const origin = numericPoint(movement?.origin) ?? numericPoint({ x: tokenDoc?.x, y: tokenDoc?.y });
  const waypoints = movementWaypoints(movement);
  const path = origin ? [origin, ...waypoints] : waypoints;
  // The ORIGINAL destination: the operation's `destination`, else the last
  // path point, else the origin (a "move" to where we already are).
  const destination = numericPoint(movement?.destination) ?? path[path.length - 1] ?? origin;

  // 3. immobile: the hard block needs no measurement — reject unconditionally.
  //    The follow-up reports the block and offers the GM override.
  if (move.mode === "immobile") {
    const env = effectiveMovementEnv();
    dispatchSw25MovementFollowUp(() => immobileFollowUp(tokenDoc, actor, move, destination, env));
    return false;
  }

  // 4. limited: convert the meters budget through the scene grid. A budget
  //    that cannot be measured (grid fallback, documented above) allows the
  //    movement; a path within the budget (boundary inclusive) allows it too.
  const env = effectiveMovementEnv();
  const budget = movementBudgetPx(move, env);
  if (!Number.isFinite(budget)) return undefined;
  if (sw25PathLengthPx(path) <= budget) return undefined;

  // Over budget: reject now; the follow-up clamps (non-GM) or offers the
  // override (GM).
  const clamp = sw25TruncatePathPx(path, budget);
  const clampedEnd = clamp.points[clamp.points.length - 1] ?? destination;
  dispatchSw25MovementFollowUp(() => limitedFollowUp(tokenDoc, actor, move, destination, clampedEnd, env));
  return false;
}

// ── Registration and test hooks ──────────────────────────────────────────────

/**
 * Register the movement gate on the `preMoveToken` hook, exactly once
 * (idempotent). Called from sw25.mjs during init, before any scene
 * interaction; the handler reads everything lazily, so registration time
 * carries no world-data dependency.
 * @returns {void}
 */
export function registerSw25MovementRestrictions() {
  if (sw25MovementRestrictionsRegistered) return;
  sw25MovementRestrictionsRegistered = true;
  Hooks.on("preMoveToken", sw25PreMoveTokenHandler);
}

/**
 * Install the module-level env override for tests (the Foundry hook signature
 * is fixed, so the handler cannot take an env per call). Pass an object with
 * any of the Task 3 notice contracts (notify, createChatMessage, isGM,
 * dialogConfirm, now, userId, users) plus grid()/snap; omitted fields fall
 * back to the live defaults.
 * @param {object|null} env - The env bag, or null to clear.
 * @returns {void}
 */
export function __setSw25MovementNoticeEnvForTests(env) {
  sw25MovementNoticeEnvForTests = env ?? null;
}

/**
 * Remove the module-level env override installed for tests.
 * @returns {void}
 */
export function __resetSw25MovementNoticeEnvForTests() {
  sw25MovementNoticeEnvForTests = null;
}
