// Sword World 2.5 - zone application to a scene (Phase 6 zones, Task 2).
//
// The scene-document layer over the pure zone math (Task 1:
// zone-templates.mjs + zone-service.mjs): resolve the template from the
// scene's background basename, convert it to the three partition rectangles
// and replace every region the system applied earlier (any region carrying
// flags["sw25-taka"].zone) with three native v14 rectangle Region documents.
//
// Replace semantics (plan): flagged regions are deleted FIRST
// (scene.deleteEmbeddedDocuments("Region", ids)), then the three new regions
// are created in one scene.createEmbeddedDocuments("Region", payloads) call -
// a failed create leaves zero zones behind instead of doubling them.
// Unflagged regions (drawings etc.) are never touched.
//
// Resolution always uses the scene's CURRENT background: an unknown or stale
// basename (the map was swapped after a previous apply) falls back to
// sw25ZoneRects's equal-thirds partition and the GM is noticed - membership
// is never resolved against the wrong map (plan Review Focus).
//
// Foundry access stays injectable so the module runs headless (pinned by
// scripts/zones-apply.test.mjs): every document call goes through the scene
// argument, every environment read through `env`
// ({ isGM, notice(msg), throttleKey }); the only global fallback is a lazy
// `globalThis.game?.user?.isGM` read. `throttleKey` is caller-scoped: this
// module notices synchronously through `env.notice` and leaves throttling to
// the caller's notice infrastructure (Task 3).

import { SW25_ZONE_LABELS, SW25_ZONE_TEMPLATES, sw25ZoneTemplateFor } from "./zone-templates.mjs";
import { sw25ZoneRects } from "./zone-service.mjs";

const FLAG_SCOPE = "sw25-taka";

/**
 * Warn toast, default env field. Headless-safe: without the Foundry `ui`
 * global this is a no-op (the Node suite always injects notice instead) -
 * the established lazy pattern, cf. the DEC-36 write guard's own notice in
 * effect-service.mjs.
 * @param {string} message The user-facing notice.
 */
function defaultNotice(message) {
  if (globalThis.ui?.notifications?.warn) {
    globalThis.ui.notifications.warn(message);
  }
}

/**
 * The template table key a resolved template object came from (the basename
 * the calibration is stored under, e.g. "coliseum-map.webp"), via identity
 * lookup against SW25_ZONE_TEMPLATES - the matching rule itself stays in
 * zone-templates.mjs.
 *
 * @param {object} template A template object from sw25ZoneTemplateFor.
 * @returns {string|null} The table key, or null when not in the table.
 */
function templateKeyOf(template) {
  return Object.keys(SW25_ZONE_TEMPLATES).find((key) => SW25_ZONE_TEMPLATES[key] === template) ?? null;
}

/**
 * Build one createEmbeddedDocuments payload for a zone rectangle: the v14
 * `shapes` array schema (ONE rectangle BaseShapeData in scene px, top-left
 * x/y - the live-verified v14 region schema; the singular `shape` key the
 * drafts used yields a geometry-less region, Task 12F F1), the zone's display
 * name, and the system flag recording which zone id and which template key
 * produced it (null template = the fallback partition).
 *
 * @param {{id: string, x: number, y: number, width: number, height: number}} zone
 *   A zone rect as produced by sw25ZoneRects.
 * @param {string|null} templateKey The resolved template table key, or null.
 * @returns {object} The Region document creation payload.
 */
function zoneRegionPayload(zone, templateKey) {
  return {
    name: SW25_ZONE_LABELS[zone.id],
    shapes: [{ type: "rectangle", x: zone.x, y: zone.y, width: zone.width, height: zone.height }],
    flags: { [FLAG_SCOPE]: { zone: { id: zone.id, template: templateKey } } }
  };
}

/**
 * Apply the scene's zone template as three native v14 rectangle Region
 * documents, replacing any regions the system applied earlier.
 *
 * The template comes from the scene's CURRENT background (basename match
 * through sw25ZoneTemplateFor); an unknown or stale basename falls back to
 * the equal-thirds partition and the GM is noticed. Every scene region
 * carrying flags["sw25-taka"].zone is deleted first, then the three new
 * regions are created in one call; unflagged regions are never touched.
 *
 * @param {{width?: number, height?: number, background?: {src?: string},
 *   regions?: Iterable<object>}} scene The Foundry scene (or any mock
 *   exposing the same surface: background.src, width/height, regions,
 *   createEmbeddedDocuments, deleteEmbeddedDocuments).
 * @param {{isGM?: boolean, notice?: (message: string) => void, throttleKey?: string}} [env]
 *   Injectable environment with synchronous-injectable defaults: `isGM`
 *   gates the call (default: a lazy `game.user.isGM` read), `notice`
 *   receives the user-facing notices (default: a lazy
 *   `ui.notifications.warn`, headless no-op - the bare macro API
 *   `game.sw25.zones.applyTemplate` is exposed env-less and still notices,
 *   Task 12F F3), `throttleKey` is caller-scoped passthrough for the
 *   caller's notice infrastructure (this module does not consume it).
 * @returns {Promise<{created: string[], removed: string[], fallback: boolean}>}
 *   The created region ids, the deleted (stale) region ids, and whether the
 *   fallback partition was applied.
 * @throws {Error} When the caller is not the GM (after a notice).
 */
export async function sw25ApplyZoneTemplate(scene, env = {}) {
  const isGM = env.isGM ?? globalThis.game?.user?.isGM ?? false;
  const notice = typeof env.notice === "function" ? env.notice : defaultNotice;

  if (!isGM) {
    notice("Sword World 2.5 zones: only the GM may apply the zone template to a scene.");
    throw new Error("sw25ApplyZoneTemplate: only the GM may apply zone regions to a scene.");
  }

  const template = sw25ZoneTemplateFor(scene?.background?.src);
  const templateKey = template ? templateKeyOf(template) : null;
  const { zones, fallback } = sw25ZoneRects(template, { width: scene?.width, height: scene?.height });

  const staleIds = [...(scene?.regions ?? [])]
    .filter((region) => region?.flags?.[FLAG_SCOPE]?.zone)
    .map((region) => region.id);

  let removed = [];
  if (staleIds.length > 0) {
    await scene.deleteEmbeddedDocuments("Region", staleIds);
    removed = staleIds;
  }

  const payloads = zones.map((zone) => zoneRegionPayload(zone, templateKey));
  const createdDocs = await scene.createEmbeddedDocuments("Region", payloads);
  const created = (Array.isArray(createdDocs) ? createdDocs : []).map((doc) => doc.id);

  if (fallback) {
    notice(
      "Sword World 2.5 zones: this scene's background has no calibrated zone template - applied the fallback partition (three equal bands)."
    );
  }

  return { created, removed, fallback };
}
