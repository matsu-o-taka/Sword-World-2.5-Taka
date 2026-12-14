// Sword World 2.5 - zone math core suite (Phase 6 zones, Task 1).
//
// Pins the pure zone-math layer the later phases build on:
//   - module/zones/zone-templates.mjs: the Simplified-Combat zone vocabulary
//     (CR I p. 118), the per-map calibration table for the three default
//     battle maps, and the background-basename lookup.
//   - module/zones/zone-service.mjs: fraction -> scene-px conversion, the
//     total-partition rectangles, half-open point membership, the
//     adjacency/range graph and the shared boundary segments the barrier
//     walls (Task 5) are built on.
//
// Calibration facts (docs/superpowers/specs/2026-12-14-phase6-regions-design.md,
// "verified live in world kkk" + pixel analysis + vision model + the user):
//   | map       | image px  | scene px  | boundaries (image px)     |
//   | coliseum  | 794x1123  | 794x1123  | y ~ 267 / 848 (bands)     |
//   | combat-a  | 850x1200  | 1200x1688 | y ~ 315 / 884 (bands)     |
//   | combat-b  | 1200x845  | 1709x1200 | x ~ 341 / 856 (columns)   |
// Templates store EXACT ratio expressions of image px (ruling 1: no rounding)
// and convert per axis (axis "y" -> fraction * scene.height, axis "x" ->
// fraction * scene.width), so coliseum (1:1 scale) round-trips exactly while
// combat-a/b are measured against their scaled scenes.
//
// Membership intervals are half-open per axis: [start, end) - a point exactly
// on a boundary belongs to the zone below/right of it (the later zone in the
// template's zones order; plan Review Focus). Coliseum keeps literal boundary
// pins (267/848 round-trip exactly in float64); combat-b is pinned at the
// COMPUTED boundary value so the convention is tested independently of any
// rounded literal (ruling 3).

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const { SW25_ZONE_IDS, SW25_ZONE_LABELS, SW25_ZONE_TEMPLATES, sw25ZoneTemplateFor } = await import(
  "../module/zones/zone-templates.mjs"
);
const {
  sw25ZoneBoundariesPx,
  sw25ZoneRects,
  sw25ZoneOfPoint,
  sw25ZonesAdjacent,
  sw25ZoneRange,
  sw25BoundarySegment
} = await import("../module/zones/zone-service.mjs");

// ── Fixtures ─────────────────────────────────────────────────────────────────

// Scene px per the spec's verified map-facts table (scene dims, not image dims
// - combat-a and combat-b are played at a non-uniform scale over their art).
const COLISEUM_SCENE = { width: 794, height: 1123 };
const COMBAT_A_SCENE = { width: 1200, height: 1688 };
const COMBAT_B_SCENE = { width: 1709, height: 1200 };

const coliseum = SW25_ZONE_TEMPLATES["coliseum-map.webp"];
const combatA = SW25_ZONE_TEMPLATES["combat-a-map.webp"];
const combatB = SW25_ZONE_TEMPLATES["combat-b-map.webp"];

// Ruling 2: 0.5 px tolerance on the fraction -> px conversions.
function assertCloseTo(actual, expected, label, tolerance = 0.5) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label}: expected |${actual} - ${expected}| <= ${tolerance}`
  );
}

// ── 1. Zone vocabulary (fixed Simplified-Combat areas) ───────────────────────

{
  assert.deepEqual(SW25_ZONE_IDS, ["enemy-rearguard", "frontline", "allied-rearguard"]);
  assert.deepEqual(SW25_ZONE_LABELS, {
    "enemy-rearguard": "Enemy Rearguard",
    frontline: "Frontline",
    "allied-rearguard": "Allied Rearguard"
  });
  console.log("1. SW25_ZONE_IDS / SW25_ZONE_LABELS carry the fixed zone vocabulary");
}

// ── 2. Template table + background-basename lookup ───────────────────────────

{
  assert.deepEqual(Object.keys(SW25_ZONE_TEMPLATES).sort(), [
    "coliseum-map.webp",
    "combat-a-map.webp",
    "combat-b-map.webp"
  ]);
  // Zones in order along the template axis (combat-b's columns run allied |
  // frontline | enemy left-to-right - the enemy rearguard is on the right).
  assert.deepEqual(coliseum, {
    axis: "y",
    zones: ["enemy-rearguard", "frontline", "allied-rearguard"],
    boundaries: [267 / 1123, 848 / 1123]
  });
  assert.deepEqual(combatA, {
    axis: "y",
    zones: ["enemy-rearguard", "frontline", "allied-rearguard"],
    boundaries: [315 / 1200, 884 / 1200]
  });
  assert.deepEqual(combatB, {
    axis: "x",
    zones: ["allied-rearguard", "frontline", "enemy-rearguard"],
    boundaries: [341 / 1200, 856 / 1200]
  });

  // Identity lookups through a full background src.
  assert.equal(
    sw25ZoneTemplateFor("systems/sw25-taka/assets/maps/coliseum-map.webp"),
    coliseum
  );
  assert.equal(sw25ZoneTemplateFor("assets/maps/combat-a-map.webp"), combatA);
  assert.equal(sw25ZoneTemplateFor("maps/combat-b-map.webp"), combatB);
  // Basename match is case-insensitive.
  assert.equal(
    sw25ZoneTemplateFor("SYSTEMS/SW25-TAKA/ASSETS/MAPS/Coliseum-Map.WEBP"),
    coliseum
  );
  // Unknown src and stale basename (any other file) resolve to nothing.
  assert.equal(sw25ZoneTemplateFor("some/other/image.png"), null);
  assert.equal(sw25ZoneTemplateFor("assets/maps/old-ruins-map.webp"), null);
  assert.equal(sw25ZoneTemplateFor(""), null);
  assert.equal(sw25ZoneTemplateFor(undefined), null);
  console.log("2. SW25_ZONE_TEMPLATES keyed by basename; sw25ZoneTemplateFor matches case-insensitively, stale basenames -> null");
}

// ── 3. Boundary conversion per axis (exact ratios x scene size) ──────────────

{
  const coliseumPx = sw25ZoneBoundariesPx(coliseum, COLISEUM_SCENE);
  assert.equal(coliseumPx.length, 2);
  assertCloseTo(coliseumPx[0], 267, "coliseum boundary 1 (267/1123 x height 1123)");
  assertCloseTo(coliseumPx[1], 848, "coliseum boundary 2 (848/1123 x height 1123)");

  // combat-a converts against the scene HEIGHT (1688), not the image height.
  const combatAPx = sw25ZoneBoundariesPx(combatA, COMBAT_A_SCENE);
  assertCloseTo(combatAPx[0], 443.1, "combat-a boundary 1 (315/1200 x height 1688)");
  assertCloseTo(combatAPx[1], 1243.5, "combat-a boundary 2 (884/1200 x height 1688)");

  // combat-b (axis x) converts against the scene WIDTH (1709).
  const combatBPx = sw25ZoneBoundariesPx(combatB, COMBAT_B_SCENE);
  assertCloseTo(combatBPx[0], 485.6, "combat-b boundary 1 (341/1200 x width 1709)");
  assertCloseTo(combatBPx[1], 1219.1, "combat-b boundary 2 (856/1200 x width 1709)");
  console.log("3. sw25ZoneBoundariesPx: axis y -> x scene.height, axis x -> x scene.width (0.5 px)");
}

// ── 4. Coliseum total partition (no gaps, no overlaps) ───────────────────────

{
  const rects = sw25ZoneRects(coliseum, COLISEUM_SCENE);
  assert.equal(rects.fallback, false);
  assert.deepEqual(rects.zones, [
    { id: "enemy-rearguard", x: 0, y: 0, width: 794, height: 267 },
    { id: "frontline", x: 0, y: 267, width: 794, height: 581 },
    { id: "allied-rearguard", x: 0, y: 848, width: 794, height: 275 }
  ]);

  // Membership: pinned scene points + a deterministic sweep over the whole
  // partition (every sampled point resolves to the band its y-coordinate is in).
  assert.equal(sw25ZoneOfPoint(rects, 400, 100), "enemy-rearguard");
  assert.equal(sw25ZoneOfPoint(rects, 400, 500), "frontline");
  assert.equal(sw25ZoneOfPoint(rects, 400, 1000), "allied-rearguard");
  for (let gx = 1; gx < 794; gx += 89) {
    for (let gy = 1; gy < 1123; gy += 97) {
      const expected = gy < 267 ? "enemy-rearguard" : gy < 848 ? "frontline" : "allied-rearguard";
      assert.equal(sw25ZoneOfPoint(rects, gx, gy), expected, `point (${gx}, ${gy})`);
    }
  }
  console.log("4. sw25ZoneRects tiles the coliseum scene exactly; sw25ZoneOfPoint resolves every point");
}

// ── 5. Half-open boundaries (point on a line -> zone below/right) ────────────

{
  const rects = sw25ZoneRects(coliseum, COLISEUM_SCENE);
  // Literal coliseum pins: 267/1123 and 848/1123 round-trip exactly in float64.
  assert.equal(sw25ZoneOfPoint(rects, 400, 267), "frontline");
  assert.equal(sw25ZoneOfPoint(rects, 400, 848), "allied-rearguard");

  // combat-b: pinned at the COMPUTED boundary values (never rounded literals).
  const combatBRects = sw25ZoneRects(combatB, COMBAT_B_SCENE);
  const combatBPx = sw25ZoneBoundariesPx(combatB, COMBAT_B_SCENE);
  for (const y of [0, 600, 1199]) {
    assert.equal(
      sw25ZoneOfPoint(combatBRects, combatBPx[0], y),
      "frontline",
      `combat-b x=${combatBPx[0]}, y=${y} (allied | frontline boundary)`
    );
  }
  assert.equal(sw25ZoneOfPoint(combatBRects, combatBPx[1], 600), "enemy-rearguard");
  console.log("5. Half-open membership: boundary points resolve to the later zone, deterministically");
}

// ── 6. Adjacency + range graph (0 same / 1 adjacent / 2 across) ──────────────

{
  assert.equal(sw25ZoneRange("enemy-rearguard", "enemy-rearguard"), 0);
  assert.equal(sw25ZoneRange("enemy-rearguard", "frontline"), 1);
  assert.equal(sw25ZoneRange("frontline", "enemy-rearguard"), 1);
  assert.equal(sw25ZoneRange("enemy-rearguard", "allied-rearguard"), 2);
  assert.equal(sw25ZoneRange("allied-rearguard", "allied-rearguard"), 0);
  assert.equal(sw25ZoneRange("allied-rearguard", "frontline"), 1);
  assert.equal(sw25ZoneRange("frontline", "nonsense"), null);
  assert.equal(sw25ZoneRange("nonsense", "frontline"), null);
  assert.equal(sw25ZoneRange(undefined, undefined), null);

  // frontline touches each rearguard; the rearguards never touch.
  assert.equal(sw25ZonesAdjacent("enemy-rearguard", "frontline"), true);
  assert.equal(sw25ZonesAdjacent("frontline", "enemy-rearguard"), true);
  assert.equal(sw25ZonesAdjacent("frontline", "allied-rearguard"), true);
  assert.equal(sw25ZonesAdjacent("allied-rearguard", "frontline"), true);
  assert.equal(sw25ZonesAdjacent("enemy-rearguard", "allied-rearguard"), false);
  assert.equal(sw25ZonesAdjacent("allied-rearguard", "enemy-rearguard"), false);
  assert.equal(sw25ZonesAdjacent("frontline", "frontline"), false);
  assert.equal(sw25ZonesAdjacent("frontline", "nonsense"), false);
  console.log("6. sw25ZoneRange 0/1/2/null and sw25ZonesAdjacent (frontline <-> rearguards, rearguards never adjacent)");
}

// ── 7. Fallback partition (unknown background -> equal thirds, long axis) ────

{
  // Landscape scene: three vertical bands of equal width along x.
  const landscape = sw25ZoneRects(null, { width: 1709, height: 1200 });
  assert.equal(landscape.fallback, true);
  assert.equal(landscape.zones.length, 3);
  assert.deepEqual(landscape.zones.map((z) => z.id), SW25_ZONE_IDS);
  const thirdWidth = 1709 / 3;
  for (const [i, zone] of landscape.zones.entries()) {
    assert.equal(zone.y, 0);
    assert.equal(zone.height, 1200);
    assertCloseTo(zone.x, thirdWidth * i, `landscape band ${i} x`);
    assertCloseTo(zone.width, thirdWidth, `landscape band ${i} width`);
  }
  // The partition closes exactly on the scene's far edge (no gap).
  const lastLandscape = landscape.zones[2];
  assert.ok(Math.abs(lastLandscape.x + lastLandscape.width - 1709) <= 1e-9);
  assert.equal(sw25ZoneOfPoint(landscape, 100, 600), "enemy-rearguard");
  assert.equal(sw25ZoneOfPoint(landscape, 850, 600), "frontline");
  assert.equal(sw25ZoneOfPoint(landscape, 1700, 600), "allied-rearguard");

  // Portrait scene: three horizontal bands of equal height along y.
  const portrait = sw25ZoneRects(null, { width: 794, height: 1123 });
  assert.equal(portrait.fallback, true);
  const thirdHeight = 1123 / 3;
  for (const [i, zone] of portrait.zones.entries()) {
    assert.equal(zone.x, 0);
    assert.equal(zone.width, 794);
    assertCloseTo(zone.y, thirdHeight * i, `portrait band ${i} y`);
    assertCloseTo(zone.height, thirdHeight, `portrait band ${i} height`);
  }
  assert.equal(sw25ZoneOfPoint(portrait, 400, 100), "enemy-rearguard");
  assert.equal(sw25ZoneOfPoint(portrait, 400, 500), "frontline");
  assert.equal(sw25ZoneOfPoint(portrait, 400, 1000), "allied-rearguard");
  console.log("7. sw25ZoneRects(null, scene): equal thirds along the long axis, fallback: true, membership resolves");
}

// ── 8. Shared boundary segments (barrier wall geometry) ──────────────────────

{
  // Coliseum (axis y): horizontal centerline segments spanning the full width.
  assert.deepEqual(
    sw25BoundarySegment(coliseum, "enemy-rearguard", "frontline", COLISEUM_SCENE),
    [0, 267, 794, 267]
  );
  assert.deepEqual(
    sw25BoundarySegment(coliseum, "frontline", "allied-rearguard", COLISEUM_SCENE),
    [0, 848, 794, 848]
  );
  // Adjacency is symmetric - argument order does not change the segment.
  assert.deepEqual(
    sw25BoundarySegment(coliseum, "frontline", "enemy-rearguard", COLISEUM_SCENE),
    [0, 267, 794, 267]
  );
  // combat-b (axis x): vertical segment spanning the full height.
  const [x0, y0, x1, y1] = sw25BoundarySegment(combatB, "frontline", "enemy-rearguard", COMBAT_B_SCENE);
  assertCloseTo(x0, 1219.1, "combat-b segment x0 (856/1200 x width 1709)");
  assertCloseTo(x1, 1219.1, "combat-b segment x1");
  assert.equal(y0, 0);
  assert.equal(y1, 1200);
  // Non-adjacent pair, same zone, or unknown zone id -> no shared boundary.
  assert.equal(sw25BoundarySegment(coliseum, "enemy-rearguard", "allied-rearguard", COLISEUM_SCENE), null);
  assert.equal(sw25BoundarySegment(coliseum, "frontline", "frontline", COLISEUM_SCENE), null);
  assert.equal(sw25BoundarySegment(coliseum, "wall-void", "frontline", COLISEUM_SCENE), null);
  console.log("8. sw25BoundarySegment: full-extent centerline per axis, null when not adjacent");
}

// ── 9. Purity: the zone math stays free of Foundry (source scan) ─────────────

{
  const sources = [
    ["zone-templates.mjs", "../module/zones/zone-templates.mjs"],
    ["zone-service.mjs", "../module/zones/zone-service.mjs"]
  ];
  for (const [name, path] of sources) {
    const source = await readFile(new URL(path, import.meta.url), "utf8");
    const stripped = source
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/([^:"'`\w])\/\/[^\n]*/g, "$1");
    for (const name of ["game", "canvas", "Hooks", "foundry", "ui", "ChatMessage", "window", "document"]) {
      assert.ok(!new RegExp(`\\b${name}\\b`).test(stripped), `${name} stays free of the Foundry global ${name}`);
    }
  }
  console.log("9. zone-templates.mjs / zone-service.mjs are pure: no Foundry globals outside comments");
}

console.log("zones-zone-service.test.mjs: OK - zone math core (templates, partition, adjacency/range graph, boundary segments, purity) assertions passed.");
