// Sword World 2.5 - zone math service (Phase 6 zones, Task 1).
//
// Pure geometry over the zone templates (module/zones/zone-templates.mjs):
// template fractions -> scene pixels, the total-partition rectangles, point
// membership, the adjacency/range graph, and the shared boundary segments the
// barrier walls (Task 5) are built on.
//
// NO Foundry globals: every input arrives as an argument (a template, a scene
// {width, height}, a rect set), so the functions run headless and stay
// unit-testable without stubs (pinned by scripts/zones-zone-service.test.mjs).
// Document concerns - reading scene.background.src, creating Region/Wall
// documents - belong to the application modules (Tasks 2+), not here.
//
// Semantics pinned by the plan (Global Constraints + Review Focus):
// - Boundaries convert PER AXIS: axis "y" -> fraction * scene.height, axis
//   "x" -> fraction * scene.width (scene dims, not image dims).
// - Membership intervals are HALF-OPEN per axis: [start, end) - a point
//   exactly on a boundary belongs to the zone below/right of it (the later
//   zone in the template's zones order), never null. The scene's far edges
//   (x = width / y = height) resolve to null like any point outside the
//   partition; consumers look up token centers, which sit strictly inside.
// - Fallback (unknown template): three equal bands along the scene's LONG
//   axis in canonical zone order - produced ONLY when a caller explicitly
//   passes a null template (the apply tool, an explicit GM action). Implicit
//   queries never resolve against it: the query layer (zone-ui.mjs) returns
//   null/empty for an uncalibrated scene and posts one throttled notice
//   instead - membership is never guessed against the wrong map.

import { SW25_ZONE_IDS } from "./zone-templates.mjs";

/**
 * Convert a template's boundary fractions into scene pixels along its axis.
 * Pure arithmetic; non-finite scene sizes propagate to the caller (house
 * convention: propagate NaN rather than guess).
 *
 * @param {{axis: "x"|"y", boundaries: number[]}|null} template A zone template.
 * @param {{width: number, height: number}|null} scene The scene pixel size.
 * @returns {number[]} Boundary positions in scene px along the template axis
 *   (empty when the template or scene is missing).
 */
export function sw25ZoneBoundariesPx(template, scene) {
  if (!template || !scene) return [];
  const size = template.axis === "x" ? scene.width : scene.height;
  return template.boundaries.map((fraction) => fraction * size);
}

/**
 * Build the total-partition zone rectangles for a scene, in scene px.
 *
 * With a template, the bands run along the template's axis between its
 * boundaries (zone i spans [boundary i-1, boundary i], outer edges at 0 and
 * the scene size). With no template (unknown/stale background), the fallback
 * is three equal bands along the scene's LONG axis in canonical zone order,
 * edges computed as size * i / 3 so the partition closes exactly on the far
 * edge. Rects are returned with the flag telling the two cases apart, so the
 * apply tool (Task 2) can notice the GM about a fallback.
 *
 * @param {{axis: "x"|"y", zones: string[], boundaries: number[]}|null} templateOrNull
 *   The zone template for the scene's background, or null for the fallback.
 * @param {{width: number, height: number}|null} scene The scene pixel size.
 * @returns {{zones: Array<{id: string, x: number, y: number, width: number, height: number}>, fallback: boolean}}
 *   The partition rectangles and whether they are the equal-thirds fallback.
 */
export function sw25ZoneRects(templateOrNull, scene) {
  if (!scene) return { zones: [], fallback: false };

  if (!templateOrNull) {
    const alongX = scene.width >= scene.height;
    const size = alongX ? scene.width : scene.height;
    const zones = SW25_ZONE_IDS.map((id, i) => {
      const start = (size * i) / 3;
      const end = (size * (i + 1)) / 3;
      return alongX
        ? { id, x: start, y: 0, width: end - start, height: scene.height }
        : { id, x: 0, y: start, width: scene.width, height: end - start };
    });
    return { zones, fallback: true };
  }

  const alongX = templateOrNull.axis === "x";
  const edges = [0, ...sw25ZoneBoundariesPx(templateOrNull, scene), alongX ? scene.width : scene.height];
  const zones = templateOrNull.zones.map((id, i) => {
    const start = edges[i];
    const end = edges[i + 1];
    return alongX
      ? { id, x: start, y: 0, width: end - start, height: scene.height }
      : { id, x: 0, y: start, width: scene.width, height: end - start };
  });
  return { zones, fallback: false };
}

/**
 * Which zone rectangle contains a point. Membership is half-open per axis:
 * [start, end) - a point exactly on an interior boundary belongs to the zone
 * below/right of it (the later band); points outside every rectangle (scene
 * far edges, foreign coordinates) return null.
 *
 * @param {{zones: Array<{id: string, x: number, y: number, width: number, height: number}>}|null} rects
 *   A rect set as produced by sw25ZoneRects.
 * @param {number} x Point x in scene px.
 * @param {number} y Point y in scene px.
 * @returns {string|null} The containing zone id, or null outside the partition.
 */
export function sw25ZoneOfPoint(rects, x, y) {
  const zones = Array.isArray(rects?.zones) ? rects.zones : [];
  for (const zone of zones) {
    if (x >= zone.x && x < zone.x + zone.width && y >= zone.y && y < zone.y + zone.height) {
      return zone.id;
    }
  }
  return null;
}

/**
 * Whether two zones share a boundary on the Simplified-Combat graph: the
 * frontline touches each rearguard, the rearguards never touch each other and
 * no zone touches itself. Unknown ids are not adjacent (false).
 *
 * T1 m2 adjacency duality: this is the GLOBAL adjacency vocabulary (indices
 * in the canonical SW25_ZONE_IDS order); the template-order derivation is
 * `sw25BoundarySegment` below (indices in a template's own `zones` order) —
 * see the SW25_ZONE_IDS note in zone-templates.mjs for why they agree.
 *
 * @param {string} a A zone id from SW25_ZONE_IDS.
 * @param {string} b Another zone id.
 * @returns {boolean}
 */
export function sw25ZonesAdjacent(a, b) {
  const indexA = SW25_ZONE_IDS.indexOf(a);
  const indexB = SW25_ZONE_IDS.indexOf(b);
  if (indexA < 0 || indexB < 0) return false;
  return Math.abs(indexA - indexB) === 1;
}

/**
 * Zone distance for range checks (CR I p. 128): 0 same area, 1 adjacent, 2
 * across the frontline. Null when either id is outside the zone vocabulary
 * (queries on an unzoned scene resolve to null upstream).
 *
 * @param {string} a A zone id from SW25_ZONE_IDS.
 * @param {string} b Another zone id.
 * @returns {0|1|2|null}
 */
export function sw25ZoneRange(a, b) {
  const indexA = SW25_ZONE_IDS.indexOf(a);
  const indexB = SW25_ZONE_IDS.indexOf(b);
  if (indexA < 0 || indexB < 0) return null;
  return Math.abs(indexA - indexB);
}

/**
 * The scene-px segment along the centerline shared by two adjacent zones of a
 * template - the line a barrier wall (Task 5) is created on. The segment
 * spans the full perpendicular extent of the scene. Null when the two zones
 * are not adjacent in the template (non-neighboring bands, same zone, or
 * unknown ids), or the template/scene is missing.
 *
 * T1 m2 adjacency duality: this derives adjacency from the TEMPLATE's own
 * `zones` order; the global graph is `sw25ZonesAdjacent` above — the two
 * agree because every template order is the canonical order, possibly
 * reversed (see the SW25_ZONE_IDS note in zone-templates.mjs).
 *
 * @param {{axis: "x"|"y", zones: string[], boundaries: number[]}|null} template A zone template.
 * @param {string} zoneA First zone id.
 * @param {string} zoneB Second zone id.
 * @param {{width: number, height: number}|null} scene The scene pixel size.
 * @returns {number[]|null} [x0, y0, x1, y1] in scene px, or null.
 */
export function sw25BoundarySegment(template, zoneA, zoneB, scene) {
  if (!template || !scene || !Array.isArray(template.zones)) return null;
  const indexA = template.zones.indexOf(zoneA);
  const indexB = template.zones.indexOf(zoneB);
  if (indexA < 0 || indexB < 0 || Math.abs(indexA - indexB) !== 1) return null;
  const shared = sw25ZoneBoundariesPx(template, scene)[Math.min(indexA, indexB)];
  return template.axis === "x"
    ? [shared, 0, shared, scene.height]
    : [0, shared, scene.width, shared];
}
