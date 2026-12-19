// Sword World 2.5 - per-scene temple point (Phase 7 Task 4).
//
// Escape (Core Rulebook III p. 140) teleports the target to the closest
// temple of the caster's god, ignoring any sort of walls. The automation
// models that destination as a GM-marked per-scene temple point stored in the
// scene flag `flags["sw25-taka"].temple` as `{ x, y, name? }` - the token's
// CENTER in scene pixels (the same coordinate convention the Escape dispatch
// converts with the token's half-extents). No temple marked -> the pre-cast
// advisory says so and the relocation is skipped: advisory, never a block.
//
// Pure, env-injectable service: Foundry globals are read lazily as fallbacks
// only; corrupt flags degrade to null and never throw.

/** The scene flag key under the `flags["sw25-taka"]` scope. */
export const SW25_TEMPLE_FLAG = "temple";

/**
 * One notice through the caller's channel, the UI warn channel, or the
 * console - never a throw.
 * @param {object} [env]
 * @param {string} message
 */
function notice(env, message) {
  if (typeof env?.notice === "function") {
    try {
      env.notice(message);
      return;
    } catch {
      // fall through to the default channel
    }
  }
  const ui = globalThis.ui;
  if (typeof ui?.notifications?.warn === "function") {
    try {
      ui.notifications.warn(message);
      return;
    } catch {
      // fall through to the console
    }
  }
  console.warn(message);
}

/**
 * The exact finite number for a coordinate candidate; anything else (strings
 * are NOT coerced here - authoring must be numeric) is null.
 * @param {unknown} value
 * @returns {number|null}
 */
function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Validate and normalize a temple point `{ x, y, name? }`: finite numeric
 * coordinates, optional name trimmed to a non-blank string (a blank name is
 * dropped, not an error). Invalid points return null.
 * @param {unknown} point
 * @returns {{x: number, y: number, name?: string}|null}
 */
export function sw25NormalizeTemplePoint(point) {
  if (!point || typeof point !== "object") return null;
  const x = finiteNumber(point.x);
  const y = finiteNumber(point.y);
  if (x === null || y === null) return null;
  const name = typeof point.name === "string" ? point.name.trim() : "";
  return name !== "" ? { x, y, name } : { x, y };
}

/**
 * The WRITE-path normalization: like the read path, but numeric-string
 * coordinates (what the dialog form hands back) are coerced - an authored
 * `"250"` becomes the stored number 250, so our own writes always read back.
 * Non-numeric strings stay invalid.
 * @param {unknown} point
 * @returns {{x: number, y: number, name?: string}|null}
 */
function coerceTemplePoint(point) {
  if (!point || typeof point !== "object") return null;
  const coerce = value => {
    if (typeof value === "number") return finiteNumber(value);
    if (typeof value === "string") {
      const text = value.trim();
      if (text === "") return null;
      const parsed = Number(text);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  };
  const x = coerce(point.x);
  const y = coerce(point.y);
  if (x === null || y === null) return null;
  const name = typeof point.name === "string" ? point.name.trim() : "";
  return name !== "" ? { x, y, name } : { x, y };
}

/**
 * Read the scene's marked temple point. Valid only when `x`/`y` are finite
 * numbers and - when the scene carries finite positive `width`/`height` -
 * within the scene bounds; `name` is an optional non-blank trimmed string.
 * Absent/corrupt/out-of-bounds flags are null (never thrown, never guessed).
 * @param {{flags?: object, width?: number, height?: number}|null} scene
 * @returns {{x: number, y: number, name?: string}|null}
 */
export function sw25TempleOf(scene) {
  const flag = scene?.flags?.["sw25-taka"]?.[SW25_TEMPLE_FLAG];
  const point = sw25NormalizeTemplePoint(flag);
  if (!point) return null;
  const width = finiteNumber(scene.width);
  const height = finiteNumber(scene.height);
  if (width !== null && width > 0 && (point.x < 0 || point.x > width)) return null;
  if (height !== null && height > 0 && (point.y < 0 || point.y > height)) return null;
  return point;
}

/**
 * Whether the caller may write scene flags: the env override wins, else the
 * Foundry user's isGM (headless/no game -> false).
 * @param {object} [env]
 * @returns {boolean}
 */
function isGmCaller(env) {
  if (env?.isGM !== undefined) return env.isGM === true;
  return globalThis.game?.user?.isGM === true;
}

/**
 * Mark (or move) the scene's temple point. GM-gated: a non-GM caller gets one
 * notice and no write; an invalid point gets one notice and no write.
 * @param {{setFlag?: Function}} scene
 * @param {{x: number, y: number, name?: string}} point
 * @param {object} [env] { isGM?, notice? }
 * @returns {Promise<{ok: boolean, code?: string, temple?: object}>}
 */
export async function sw25WriteTemplePoint(scene, point, env = {}) {
  const normalized = coerceTemplePoint(point);
  if (!normalized) {
    notice(env, "SW25 temple point: the coordinates must be finite numbers; nothing was saved.");
    return { ok: false, code: "invalid-point" };
  }
  if (!isGmCaller(env)) {
    notice(env, "SW25 temple point: only a GM can mark a scene's temple point.");
    return { ok: false, code: "not-gm" };
  }
  if (typeof scene?.setFlag !== "function") {
    notice(env, "SW25 temple point: this scene cannot carry flags; nothing was saved.");
    return { ok: false, code: "invalid-scene" };
  }
  await scene.setFlag("sw25-taka", SW25_TEMPLE_FLAG, normalized);
  return { ok: true, temple: normalized };
}

/**
 * Clear the scene's temple point. GM-gated.
 * @param {{unsetFlag?: Function}} scene
 * @param {object} [env] { isGM?, notice? }
 * @returns {Promise<{ok: boolean, code?: string}>}
 */
export async function sw25ClearTemplePoint(scene, env = {}) {
  if (!isGmCaller(env)) {
    notice(env, "SW25 temple point: only a GM can clear a scene's temple point.");
    return { ok: false, code: "not-gm" };
  }
  if (typeof scene?.unsetFlag !== "function") {
    notice(env, "SW25 temple point: this scene cannot carry flags; nothing was cleared.");
    return { ok: false, code: "invalid-scene" };
  }
  await scene.unsetFlag("sw25-taka", SW25_TEMPLE_FLAG);
  return { ok: true };
}
