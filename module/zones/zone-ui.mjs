// Sword World 2.5 - GM zone tool (Phase 6 zones, Task 3).
//
// The UI/API layer over the zone math (Task 1: zone-templates + zone-service)
// and the region application (Task 2: zone-apply):
//   - sw25RegisterZoneApi() installs the `game.sw25.zones` namespace macro
//     and spell machinery consume: { applyTemplate, zoneOfPoint, zoneOfToken,
//     tokensInZone, zonesAdjacent, zoneRange }. The Task 1/2 services are
//     exposed by identity; the three scene-level queries are built here on
//     top of them.
//   - sw25RenderApplyDialog(scene, env) previews the three partition
//     rectangles (template or fallback) in a DialogV2 wait dialog and applies
//     on confirm through sw25ApplyZoneTemplate with the caller's env
//     forwarded (the GM gate and notices stay in Task 2).
//   - sw25ZoneContextMenuEntry(scene) is the v14 ContextMenuEntry for the
//     scene directory ({ label, icon, visible, onClick }), GM-gated through
//     `visible`; sw25.mjs pushes it on the getSceneContextOptions hook
//     (v14 SceneDirectory: hookName `get${documentName}ContextOptions`,
//     fired as (application, menuItems)).
//
// Query semantics (spec design §1 + plan Review Focus): lookups re-validate
// the template basename against scene.background.src; an unknown or stale
// basename resolves NO zone (null/empty - membership is never guessed against
// the wrong map) and posts one THROTTLED notice per scene. The equal-thirds
// fallback exists only for the apply tool (an explicit GM action, Task 2),
// never for implicit queries.
//
// UI-framework policy (AGENTS.md): the dialog is DialogV2
// (foundry.applications.api.DialogV2.wait, the project's established shape).
// Foundry access stays injectable or lazy so the module runs headless (pinned
// by scripts/zones-ui.test.mjs): the dialog class arrives as env.dialog
// (default: a lazy foundry.applications.api.DialogV2 read INSIDE the call),
// notices through env.notice (default: ui.notifications.warn), and the GM
// gate reads globalThis.game?.user?.isGM only at click/registration time.

import { sw25ApplyZoneTemplate } from "./zone-apply.mjs";
import { SW25_ZONE_LABELS, sw25ZoneTemplateFor } from "./zone-templates.mjs";
import { sw25ZoneOfPoint as sw25ZoneOfPointRects, sw25ZoneRange, sw25ZoneRects, sw25ZonesAdjacent } from "./zone-service.mjs";

// Query-notice throttle (the Phase 5 restriction-notice pattern): one notice
// per scene per window. Queries fire implicitly (macros, later spell
// machinery), so the throttle keeps an uncalibrated scene from spamming; the
// map is keyed by scene id, bounded by the world's scene count - no pruning.
const SW25_ZONE_NOTICE_THROTTLE_MS = 5000;
const sw25ZoneNoticeLog = new Map();

/**
 * Warn toast, default env field. Headless-safe: without the Foundry `ui`
 * global this is a no-op (the Node suite always injects notice instead).
 *
 * @param {string} message The user-facing notice.
 */
function defaultNotice(message) {
  if (typeof ui === "undefined") return;
  ui?.notifications?.warn?.(message);
}

/**
 * HTML-escape interpolated text for dialog content, mirroring the
 * restriction-notices/mk-relay convention (foundry.utils.escapeHTML when
 * live, the same replacement map otherwise).
 *
 * @param {unknown} value The text to escape.
 * @returns {string} The escaped text.
 */
function escapeHtml(value) {
  const text = String(value ?? "");
  if (typeof foundry !== "undefined" && typeof foundry?.utils?.escapeHTML === "function") {
    return foundry.utils.escapeHTML(text);
  }
  return text.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

/**
 * Post the uncalibrated-scene notice at most once per throttle window per
 * scene. A scene without an id still throttles (keyed by its name, or the
 * shared fallback key) so repeated lookups stay silent.
 *
 * @param {{id?: string, name?: string}|null} scene The queried scene.
 * @param {{notice?: (message: string) => void}} [env] Injectable environment.
 */
function noticeUncalibrated(scene, env = {}) {
  const notice = typeof env.notice === "function" ? env.notice : defaultNotice;
  const key = `uncalibrated:${scene?.id ?? scene?.name ?? "scene"}`;
  const now = Date.now();
  const last = sw25ZoneNoticeLog.get(key) ?? -Infinity;
  if (now - last < SW25_ZONE_NOTICE_THROTTLE_MS) return;
  sw25ZoneNoticeLog.set(key, now);
  notice(
    "Sword World 2.5 zones: this scene's background has no calibrated zone template - zone lookups return no area."
  );
}

/**
 * The partition rect set for a scene whose background has a CALIBRATED
 * template, null otherwise. Queries never resolve against the fallback
 * (spec design §1) - only the apply tool does.
 *
 * @param {{width?: number, height?: number, background?: {src?: string}}|null} scene
 *   The Foundry scene (or any mock exposing background.src + dims).
 * @returns {{zones: Array<{id: string, x: number, y: number, width: number, height: number}>, fallback: boolean}|null}
 *   The rect set, or null when the background has no calibrated template.
 */
function sw25ZonedRects(scene) {
  const template = sw25ZoneTemplateFor(scene?.background?.src);
  if (!template) return null;
  return sw25ZoneRects(template, { width: scene?.width, height: scene?.height });
}

/**
 * The scene-px center of a token. The v14 TokenDocument resolves it through
 * getCenterPoint(); the canvas placeable exposes `center` directly.
 *
 * @param {object|null} token A TokenDocument (or canvas placeable).
 * @returns {{x: number, y: number}|null} The center in scene px, or null.
 */
function tokenCenterOf(token) {
  if (typeof token?.getCenterPoint === "function") {
    const point = token.getCenterPoint();
    return point ? { x: point.x, y: point.y } : null;
  }
  const center = token?.center;
  return center ? { x: center.x, y: center.y } : null;
}

/**
 * The scene a token belongs to. Both the TokenDocument (`.scene`, v14
 * client getter over `.parent`) and the canvas placeable (`.scene`) expose
 * it; `.parent` covers documents in mocked environments.
 *
 * @param {object|null} token A TokenDocument (or canvas placeable).
 * @returns {object|null} The owning scene, or null.
 */
function tokenSceneOf(token) {
  return token?.scene ?? token?.parent ?? null;
}

/**
 * Which Simplified-Combat zone contains a scene point. Points resolve only
 * against a CALIBRATED template: an unknown or stale background returns null
 * with one throttled notice per scene (never the fallback thirds, never the
 * wrong map's zones).
 *
 * @param {{id?: string, name?: string, width?: number, height?: number,
 *   background?: {src?: string}}|null} scene The Foundry scene.
 * @param {number} x Point x in scene px.
 * @param {number} y Point y in scene px.
 * @param {{notice?: (message: string) => void}} [env] Injectable environment
 *   (the uncalibrated-scene notice goes through `notice`).
 * @returns {string|null} The zone id, or null (missing scene, uncalibrated
 *   background, or a point outside the partition).
 */
function sw25ZoneOfPoint(scene, x, y, env = {}) {
  if (!scene) return null;
  const rects = sw25ZonedRects(scene);
  if (!rects) {
    noticeUncalibrated(scene, env);
    return null;
  }
  return sw25ZoneOfPointRects(rects, x, y);
}

/**
 * Which zone a token stands in: its scene's template + its document center
 * (the same scene-px point the canvas and the movement path use).
 *
 * @param {object|null} token A TokenDocument (or canvas placeable) exposing
 *   getCenterPoint()/`center` and its scene.
 * @param {{notice?: (message: string) => void}} [env] Injectable environment.
 * @returns {string|null} The zone id, or null (no token, no resolvable
 *   center, uncalibrated scene, or a center outside the partition).
 */
function sw25ZoneOfToken(token, env = {}) {
  if (!token) return null;
  const center = tokenCenterOf(token);
  if (!center) return null;
  return sw25ZoneOfPoint(tokenSceneOf(token), center.x, center.y, env);
}

/**
 * Every token on the scene whose center falls in the given zone. Empty (with
 * the throttled uncalibrated notice) when the scene has no calibrated
 * template; tokens without a resolvable center are skipped.
 *
 * @param {{id?: string, name?: string, width?: number, height?: number,
 *   background?: {src?: string}, tokens?: Iterable<object>}|null} scene The
 *   Foundry scene.
 * @param {string} zoneId A zone id from SW25_ZONE_IDS.
 * @param {{notice?: (message: string) => void}} [env] Injectable environment.
 * @returns {object[]} The matching token documents (scene order).
 */
function sw25TokensInZone(scene, zoneId, env = {}) {
  if (!scene) return [];
  const rects = sw25ZonedRects(scene);
  if (!rects) {
    noticeUncalibrated(scene, env);
    return [];
  }
  return [...(scene.tokens ?? [])].filter((token) => {
    const center = tokenCenterOf(token);
    return center ? sw25ZoneOfPointRects(rects, center.x, center.y) === zoneId : false;
  });
}

/**
 * Install the `game.sw25.zones` namespace. Called once from sw25.mjs init
 * (after `game.sw25 = { importer, mkRegistry }`, which this preserves).
 *
 * @param {object} [game] The Foundry game surface (default: a lazy
 *   `globalThis.game` read); tests inject a fake.
 */
export function sw25RegisterZoneApi(game = globalThis.game) {
  if (!game) return;
  game.sw25 = game.sw25 ?? {};
  game.sw25.zones = {
    applyTemplate: sw25ApplyZoneTemplate,
    zoneOfPoint: sw25ZoneOfPoint,
    zoneOfToken: sw25ZoneOfToken,
    tokensInZone: sw25TokensInZone,
    zonesAdjacent: sw25ZonesAdjacent,
    zoneRange: sw25ZoneRange
  };
}

/**
 * Build the DialogV2.wait configuration for the apply dialog: the window
 * title names the scene, the content lists the three partition rectangles
 * (with the resolved template name, or the fallback warning) and the apply
 * button routes through sw25ApplyZoneTemplate with the caller's env.
 *
 * @param {{name?: string, background?: {src?: string}}|null} scene The scene.
 * @param {{zones: Array<{id: string, x: number, y: number, width: number, height: number}>, fallback: boolean}} preview
 *   The rect set to preview (template or fallback).
 * @param {string|null} templateKey The resolved template basename, or null.
 * @returns {string} The dialog content HTML.
 */
function applyDialogContent(scene, preview, templateKey) {
  const resolution = preview.fallback
    ? "This scene's background has no calibrated zone template - the <strong>fallback partition</strong> (three equal bands) will be applied."
    : `Zones resolve from the calibrated template <strong>${escapeHtml(templateKey)}</strong>.`;
  const rows = preview.zones
    .map((zone) => {
      // Display-only rounding: the apply itself uses the exact rect numbers.
      const x = Math.round(zone.x);
      const y = Math.round(zone.y);
      const w = Math.round(zone.width);
      const h = Math.round(zone.height);
      return `<li><strong>${escapeHtml(SW25_ZONE_LABELS[zone.id])}</strong> — x ${x}, y ${y}, ${w} × ${h} px</li>`;
    })
    .join("");
  return `<p>Applies the three Simplified-Combat zone regions to <strong>${escapeHtml(scene?.name ?? "the scene")}</strong>, replacing any SW25 zone regions previously applied to it.</p><p class="notes">${resolution}</p><ul>${rows}</ul>`;
}

/**
 * Render the GM apply dialog for a scene: a modal DialogV2 wait dialog that
 * previews the three partition rectangles (the calibrated template's, or the
 * equal-thirds fallback when the background is unknown) and applies them on
 * confirm. The dialog CLASS is env-injectable (env.dialog) so tests never
 * touch Foundry; without one the call resolves null (headless-safe).
 *
 * @param {{name?: string, width?: number, height?: number,
 *   background?: {src?: string}}|null} scene The Foundry scene.
 * @param {{dialog?: {wait?: (options: object) => Promise<unknown>},
 *   isGM?: boolean, notice?: (message: string) => void, throttleKey?: string}} [env]
 *   Injectable environment; every field except `dialog` is forwarded to
 *   sw25ApplyZoneTemplate (its Task 2 contract: isGM gate, notice sink,
 *   throttleKey passthrough). `notice` defaults to ui.notifications.warn so
 *   the fallback notice always reaches the GM (an apply is an explicit
 *   action - its notice is never throttled away).
 * @returns {Promise<unknown|null>} The DialogV2.wait result (the apply
 *   button's callback result, or null when dismissed/rejected close), or
 *   null when no DialogV2-compatible dialog class is available.
 */
export async function sw25RenderApplyDialog(scene, env = {}) {
  const Dialog = env.dialog
    ?? (typeof foundry === "undefined" ? null : foundry?.applications?.api?.DialogV2);
  if (typeof Dialog?.wait !== "function") return null;

  const applyEnv = { ...env, notice: typeof env.notice === "function" ? env.notice : defaultNotice };
  const template = sw25ZoneTemplateFor(scene?.background?.src);
  const templateKey = template ? String(scene?.background?.src ?? "").split("/").pop().toLowerCase() : null;
  const preview = sw25ZoneRects(template, { width: scene?.width, height: scene?.height });

  return Dialog.wait({
    window: { title: `Apply SW25 zones — ${scene?.name ?? "Scene"}` },
    modal: true,
    content: applyDialogContent(scene, preview, templateKey),
    buttons: [
      {
        action: "apply",
        label: "Apply Zones",
        icon: "fa-solid fa-stamp",
        default: true,
        callback: () => sw25ApplyZoneTemplate(scene, applyEnv)
      },
      { action: "cancel", label: "Cancel", icon: "fa-solid fa-xmark" }
    ]
  });
}

/**
 * The v14 ContextMenuEntry adding "Apply SW25 zones" to the scene directory.
 * Rendered only for GMs (the entry's `visible` gate). The `scene` argument
 * pins the target for direct callers/tests; the sw25.mjs wiring registers
 * the entry without one and resolves the scene from the clicked directory
 * entry (`li.dataset.entryId`) at click time - the v14 hook
 * (getSceneContextOptions) fires before any entry is right-clicked.
 *
 * @param {{id?: string}|null} [scene] The scene the entry applies to.
 * @returns {{label: string, icon: string, visible: () => boolean,
 *   onClick: (event: unknown, target: HTMLElement) => Promise<unknown>|undefined}}
 *   The ContextMenuEntry (foundry.ContextMenuEntry shape).
 */
export function sw25ZoneContextMenuEntry(scene = null) {
  return {
    label: "Apply SW25 zones",
    icon: "fa-solid fa-vector-square",
    visible: () => globalThis.game?.user?.isGM === true,
    onClick: (event, target) => {
      const targetScene = scene ?? globalThis.game?.scenes?.get(target?.dataset?.entryId);
      if (!targetScene) return;
      return sw25RenderApplyDialog(targetScene).catch((error) => {
        console.warn("Sword World 2.5 | The zone apply dialog failed.", error);
      });
    }
  };
}
