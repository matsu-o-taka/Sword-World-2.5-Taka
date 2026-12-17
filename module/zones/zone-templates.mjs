// Sword World 2.5 - zone templates (Phase 6 zones, Task 1).
//
// Data + lookup for the drawn 3-area delimitations on the system's three
// default battle maps (Simplified Combat's three areas, CR I p. 118: no other
// positioning exists). Pure module: no Foundry globals, no imports - the
// Foundry-facing consumers (Task 2+ regions/walls) read scene.background.src
// and call sw25ZoneTemplateFor themselves.
//
// Calibration (docs/superpowers/specs/2026-12-14-phase6-regions-design.md,
// verified by pixel analysis + vision model + the user; boundaries sit on the
// drawn lines' centerlines):
//   | map                | image px  | boundaries (image px)   | layout            |
//   | coliseum-map.webp  | 794x1123  | y ~ 267 / 848           | horizontal bands  |
//   | combat-a-map.webp  | 850x1200  | y ~ 315 / 884           | horizontal bands  |
//   | combat-b-map.webp  | 1200x845  | x ~ 341 / 856           | vertical columns  |
//
// Templates store the boundaries as EXACT ratio expressions of image px
// (ruling 1: no rounded decimals), so the px round-trip is exact where the
// scene is at 1:1 scale (coliseum) and stable at any scene scale. `axis` is
// the image axis the boundaries are measured along: "y" = horizontal bands
// stacked along y, "x" = vertical columns along x. `zones` lists the zone ids
// in order along that axis - combat-b's columns run allied | frontline | enemy
// left-to-right, so its zone order differs from the band maps. Conversion to
// scene pixels (per axis, with the SCENE dims) lives in
// module/zones/zone-service.mjs.

/**
 * The fixed Simplified-Combat zone vocabulary, in canonical order along the
 * battlefield (enemy rearguard -> frontline -> allied rearguard).
 *
 * Adjacency duality (T1 m2): THIS canonical order is the global adjacency
 * vocabulary (`sw25ZonesAdjacent`, zone-service.mjs); each template's `zones`
 * order derives adjacency by index too (`sw25BoundarySegment`) — the two
 * agree because every template order is the canonical order, possibly
 * reversed.
 *
 * @type {string[]}
 */
export const SW25_ZONE_IDS = ["enemy-rearguard", "frontline", "allied-rearguard"];

/**
 * Display names for the three areas (region naming, notices, dialogs).
 * @type {Object<string, string>}
 */
export const SW25_ZONE_LABELS = {
  "enemy-rearguard": "Enemy Rearguard",
  frontline: "Frontline",
  "allied-rearguard": "Allied Rearguard"
};

/**
 * Per-map zone calibration, keyed by background image basename.
 *
 * @type {Object<string, {axis: "x"|"y", zones: string[], boundaries: number[]}>}
 * @property {string} axis The image axis the boundaries are measured along:
 *   "y" (horizontal bands) or "x" (vertical columns).
 * @property {string[]} zones Zone ids in order along `axis` (|zones| is
 *   boundaries.length + 1; together they tile the scene).
 * @property {number[]} boundaries Exact image-px ratios (drawn line
 *   centerlines), sorted along `axis`.
 */
export const SW25_ZONE_TEMPLATES = {
  "coliseum-map.webp": {
    axis: "y",
    zones: ["enemy-rearguard", "frontline", "allied-rearguard"],
    boundaries: [267 / 1123, 848 / 1123]
  },
  "combat-a-map.webp": {
    axis: "y",
    zones: ["enemy-rearguard", "frontline", "allied-rearguard"],
    boundaries: [315 / 1200, 884 / 1200]
  },
  "combat-b-map.webp": {
    axis: "x",
    zones: ["allied-rearguard", "frontline", "enemy-rearguard"],
    boundaries: [341 / 1200, 856 / 1200]
  }
};

/**
 * Resolve a scene background src to its zone template. The match is on the
 * basename only, case-insensitive. Anything else - a foreign map, a stale
 * basename after the background was swapped - returns null, so callers never
 * resolve membership against the wrong map (plan Review Focus).
 *
 * @param {string|undefined} src The scene background image src (any path form).
 * @returns {object|null} The matching template from SW25_ZONE_TEMPLATES, or null.
 */
export function sw25ZoneTemplateFor(src) {
  if (typeof src !== "string") return null;
  const basename = src.split("/").pop().toLowerCase();
  return Object.hasOwn(SW25_ZONE_TEMPLATES, basename) ? SW25_ZONE_TEMPLATES[basename] : null;
}
