// Sword World 2.5 - Light area environment (Phase 6 zones/barriers, Task 9).
//
// The M11 exemplar of an AREA ENVIRONMENT: the Light spell (CR I p. 219,
// "Target: X area (10 m radius) / Duration: 3 hours") lights the caster's
// zone plus its adjacent zones - two to three areas (CR I p. 219) - by
// creating ONE flagged native v14 rectangle Region covering the UNION
// rectangle of those zones, plus an optional native AmbientLight at the
// casting point.
//
// The flag payload flags["sw25-taka"].environment = { kind: "light", areas,
// effectId } marks the region as this system's light environment (the payload
// shape later environment kinds will follow). BOTH created document UUIDs
// (region + light) are pushed into the owning sw25Effect's
// system.linked.regions (the Task 4 linked-documents contract - the light
// UUID rides the regions list, the linked array for non-wall scene
// documents), so the cleanup on effect removal (sw25DeleteLinkedDocuments)
// deletes region and light with the effect. EXPIRY IS GM-MANAGED: the 3
// hours are a MANUAL duration scale the duration engine never ticks - the
// effect ends when the GM removes it.
//
// Light radius (CR I p. 219: a 10 m radius): when the scene carries a usable
// grid (scene.grid.size and scene.grid.distance both positive - the v14
// SceneGrid shape), the radius is derived from it: 10 units of the scene's
// distance measure = 10 / grid.distance grid squares of grid.size px each
// (for the system's metric maps this is exactly the spell's 10 m). The
// system's default battle maps are GRIDLESS, so the fallback derives the
// radius from the lit area itself: HALF THE UNION RECT'S LARGER EXTENT, so
// the visible light covers the flagged zones. Dim/bright split: bright is
// half the radius (the fully lit core), dim the full radius.
//
// Foundry access stays injectable so the module runs headless (the
// zone-apply/barrier-walls env pattern, pinned by scripts/zones-light.test.mjs):
// the zone lookup delegates to the game.sw25.zones query surface
// (env.zones ?? a lazy global read) exactly like the Task 8 blast
// (barrier-walls.mjs), notices go through env.notice (default: a headless
// no-op), and every document call goes through the scene/effect arguments -
// no Foundry global is touched at import time.

import { sw25ZoneRects, sw25ZonesAdjacent } from "./zone-service.mjs";
import { SW25_ZONE_IDS, sw25ZoneTemplateFor } from "./zone-templates.mjs";
import { sw25WriteSw25EffectLinked } from "../effects/effect-service.mjs";

const FLAG_SCOPE = "sw25-taka";

/**
 * Warn toast, default env field. Headless-safe: without the Foundry `ui`
 * global this is a no-op (the Node suite always injects notice instead).
 * @param {string} message The user-facing notice.
 */
function defaultNotice(message) {
  if (typeof ui === "undefined") return;
  ui?.notifications?.warn?.(message);
}

/**
 * The zones query surface (the game.sw25.zones namespace installed by
 * zone-ui.mjs). Env-injectable; the default is a lazy global read so the
 * module stays headless. (Duplicated from barrier-walls.mjs's
 * blastZonesSurfaceOf per the Task 8 precedent: importing that module here
 * would drag the wall service into the light's import chain for one helper.)
 * @param {{zones?: object}} [env] Injectable environment.
 * @returns {object|null} The query surface, or null when unavailable.
 */
function lightZonesSurfaceOf(env = {}) {
  if (env?.zones) return env.zones;
  if (typeof game === "undefined") return null;
  return game?.sw25?.zones ?? null;
}

/**
 * The typed "nothing was created" result.
 * @returns {{region: null, light: null, areas: string[]}} The empty result.
 */
function emptyResult() {
  return { region: null, light: null, areas: [] };
}

/**
 * The union rectangle of the given zone ids' rects, in scene px (top-left
 * x/y). Null when any area has no rect in the set (a zone id the template
 * does not partition - never built on).
 * @param {Array<{id: string, x: number, y: number, width: number, height: number}>} zoneRects
 *   A rect set as produced by sw25ZoneRects.
 * @param {string[]} areas The zone ids to cover.
 * @returns {{x: number, y: number, width: number, height: number}|null} The
 *   union rect, or null.
 */
function unionRectOf(zoneRects, areas) {
  const picked = [];
  for (const id of areas) {
    const rect = zoneRects.find((zone) => zone.id === id);
    if (!rect) return null;
    picked.push(rect);
  }
  const minX = Math.min(...picked.map((zone) => zone.x));
  const minY = Math.min(...picked.map((zone) => zone.y));
  const maxX = Math.max(...picked.map((zone) => zone.x + zone.width));
  const maxY = Math.max(...picked.map((zone) => zone.y + zone.height));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * The scene-px light radius (the derivation is documented in the header):
 * from the scene grid when it is usable (10 / grid.distance grid squares of
 * grid.size px), otherwise half the union rect's larger extent (the gridless
 * default maps).
 * @param {{grid?: {size?: number, distance?: number}}|null} scene The scene.
 * @param {{width: number, height: number}} union The lit union rect.
 * @returns {number} The radius in scene px.
 */
function lightRadiusPx(scene, union) {
  const gridSize = Number(scene?.grid?.size);
  const gridDistance = Number(scene?.grid?.distance);
  if (Number.isFinite(gridSize) && gridSize > 0 && Number.isFinite(gridDistance) && gridDistance > 0) {
    return (10 / gridDistance) * gridSize;
  }
  return Math.max(union.width, union.height) / 2;
}

/**
 * Apply the Light spell as an area environment on a scene (CR I p. 219): one
 * flagged rectangle Region covering the target zone plus its adjacent zones
 * (the union rect computed from the scene's CALIBRATED template), plus - when
 * `withLight` - one native AmbientLight at the casting point. Both created
 * UUIDs are pushed into the owning effect's system.linked.regions (the
 * whole-object update convention, Task 5 d1), so removing the effect removes
 * the environment with it.
 *
 * The target zone is resolved through the zones query surface against the
 * scene's CURRENT calibrated template (the Task 8 blast delegation shape); an
 * uncalibrated scene never resolves against the fallback thirds. Nothing
 * resolvable (null zone, unknown background, a point outside the partition)
 * creates NOTHING, notices exactly once through env.notice and resolves the
 * typed empty result - never a throw.
 *
 * @param {{width?: number, height?: number, background?: {src?: string},
 *   grid?: {size?: number, distance?: number}}} scene The Foundry scene (or
 *   any mock exposing background.src + dims + createEmbeddedDocuments).
 * @param {object} options The environment parameters.
 * @param {{x?: number, y?: number}|null} options.point The casting point in
 *   scene px (the caster's position for the cast-flow consumption).
 * @param {string} options.effectId The owning sw25Effect's id (flag payload).
 * @param {{system?: {linked?: {regions?: string[]} | null},
 *   update: (data: object) => Promise<unknown>}} options.effect The owning
 *   effect document (or a mock exposing system.linked + update).
 * @param {boolean} [options.withLight=true] Whether to also create the native
 *   AmbientLight at the point (the spec's cast-dialog checkbox keeps this
 *   exposed for the GM polish task).
 * @param {{notice?: (message: string) => void, zones?: object,
 *   linkedWrite?: (effect: object, mutator: (currentLinked: object|null) =>
 *     object|undefined) => Promise<unknown>}} [options.env]
 *   Injectable environment: `notice` receives the user-facing notices
 *   (default: ui.notifications.warn, headless no-op), `zones` is the
 *   game.sw25.zones-shaped query surface (default: a lazy read) and
 *   `linkedWrite` is the DEC-36 service-owned write path for system.linked
 *   (default: the EffectService `sw25WriteSw25EffectLinked` API - the headless
 *   suites inject a fake here).
 * @returns {Promise<{region: object|null, light: object|null, areas: string[]}>}
 *   The created region and light documents (null on the no-op paths and when
 *   `withLight` is false) and the lit zone ids in the fixed vocabulary order.
 */
export async function sw25ApplyLightEnvironment(scene, { point, effectId, effect, withLight = true, env } = {}) {
  const envBag = env ?? {};
  const notice = typeof envBag.notice === "function" ? envBag.notice : defaultNotice;

  // (1) The target zone: the zone of the point, resolved through the zone
  // query surface - the Task 8 blast delegation shape (the surface validates
  // the calibrated template and owns the throttled uncalibrated notice).
  const zones = lightZonesSurfaceOf(envBag);
  const x = Number(point?.x);
  const y = Number(point?.y);
  const zone = zones && typeof zones.zoneOfPoint === "function" && Number.isFinite(x) && Number.isFinite(y)
    ? zones.zoneOfPoint(scene, x, y, { notice })
    : null;

  // (2) The union rect - computed ONLY from a calibrated template (queries
  // never resolve against the fallback thirds, the zone-ui convention).
  const template = sw25ZoneTemplateFor(scene?.background?.src);
  const rects = template ? sw25ZoneRects(template, { width: scene?.width, height: scene?.height }) : null;
  const areas = zone ? SW25_ZONE_IDS.filter((id) => id === zone || sw25ZonesAdjacent(zone, id)) : [];
  const union = rects && zone ? unionRectOf(rects.zones, areas) : null;
  if (!zone || !union) {
    notice("Sword World 2.5 zones: Light — the target point's zone could not be resolved on this scene; no light was created.");
    return emptyResult();
  }

  // (3) ONE region covering the union rect (the v14 `shapes` array schema -
  // ONE rectangle BaseShapeData in scene px, top-left x/y; the live-verified
  // Task 12F F1 fix: the singular `shape` key this draft used is not the v14
  // region schema and yields a geometry-less `shapes: []` region).
  const createdRegions = await scene.createEmbeddedDocuments("Region", [
    {
      name: "Light (SW25)",
      shapes: [{ type: "rectangle", x: union.x, y: union.y, width: union.width, height: union.height }],
      flags: { [FLAG_SCOPE]: { environment: { kind: "light", areas, effectId } } }
    }
  ]);
  const region = (Array.isArray(createdRegions) ? createdRegions : [])[0] ?? null;
  if (!region) return emptyResult();

  // (4) The optional native AmbientLight at the casting point: CR I p. 219's
  // 10 m radius (see lightRadiusPx), bright half the radius, dim the full
  // radius.
  let light = null;
  if (withLight) {
    const radius = lightRadiusPx(scene, union);
    const createdLights = await scene.createEmbeddedDocuments("AmbientLight", [
      {
        x,
        y,
        config: { dim: radius, bright: radius / 2 }
      }
    ]);
    light = (Array.isArray(createdLights) ? createdLights : [])[0] ?? null;
  }

  // (5) Link BOTH UUIDs into the owning effect through the DEC-36
  // SERVICE-OWNED write path (Task 12F - a direct effect.update would be
  // cancelled by the write guard; the whole linked object replaced, the
  // Task 5 d1 convention; created when absent - the field defaults to null).
  // The light UUID rides system.linked.regions (the linked array for non-wall
  // scene documents) so the removal cleanup deletes it with the effect.
  const linkedWrite = typeof envBag.linkedWrite === "function" ? envBag.linkedWrite : sw25WriteSw25EffectLinked;
  await linkedWrite(effect, (currentLinked) => {
    const regions = Array.isArray(currentLinked?.regions) ? [...currentLinked.regions] : [];
    regions.push(region.uuid);
    if (light) regions.push(light.uuid);
    return { ...(currentLinked ?? {}), regions };
  });

  return { region, light, areas };
}
