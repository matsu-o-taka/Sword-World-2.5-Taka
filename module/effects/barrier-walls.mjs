// Sword World 2.5 - barrier wall service (Phase 6 zones/barriers, Task 5).
//
// The scene-document layer over the shared boundary segments (Task 1:
// zone-templates.mjs + zone-service.mjs): create the Stone/Ice/Fire Wall
// boundary as ONE native v14 Wall document on the centerline two adjacent
// zones share, and link it into the owning sw25Effect's system.linked.walls
// (Task 4's contract: FULL document UUIDs), so the cleanup on effect removal
// (sw25DeleteLinkedDocuments, Task 8) finds and deletes it.
//
// Per-spell edge senses (CR II: Stone Wall p. 166, Ice Wall p. 169, Fire Wall
// p. 172): Stone Wall blocks everything (20/20/20/20); Ice Wall blocks
// movement only and stays transparent (move 20, senses 0); Fire Wall never
// blocks movement but blocks line of fire (move 0, senses 20). The barrier
// flag also carries the barrier stats (CR III p. 125: defense 15, hp 90).
//
// The 0/20 numbers below ARE the v14 enum values, stored as plain data so
// this module never reads CONST at import time and runs headless (pinned by
// scripts/zones-barrier-walls.test.mjs): 20 = CONST.WALL_MOVEMENT_TYPES.NORMAL
// = CONST.EDGE_SENSE_TYPES.NORMAL, 0 = the matching NONE. Walls are edges -
// there is no WALL_SENSE_TYPES in v14; sight/sound/light use EDGE_SENSE_TYPES.
//
// Foundry access stays injectable so the module runs headless (the
// zone-apply.mjs env pattern, pinned by the test suite): every document call
// goes through the scene/effect arguments, notices through env.notice
// (default no-op).

import { sw25ZoneTemplateFor } from "../zones/zone-templates.mjs";
import { sw25BoundarySegment } from "../zones/zone-service.mjs";

const FLAG_SCOPE = "sw25-taka";

/**
 * Per-spell edge senses for the three barrier walls, keyed by the spell id the
 * cast flows use (Task 6). Values are the v14 enum numbers as data (see the
 * header comment): move from CONST.WALL_MOVEMENT_TYPES, sight/sound/light from
 * CONST.EDGE_SENSE_TYPES (0 = NONE = no sensing, 20 = NORMAL = blocked).
 *
 * CR II: Stone Wall p. 166, Ice Wall p. 169 (blocks movement only),
 * Fire Wall p. 172 (never blocks movement, blocks line of fire).
 *
 * @type {Object<string, {move: number, sight: number, sound: number, light: number}>}
 */
export const SW25_BARRIER_SPELLS = {
  "stone-wall": { move: 20, sight: 20, sound: 20, light: 20 },
  "ice-wall": { move: 20, sight: 0, sound: 0, light: 0 },
  "fire-wall": { move: 0, sight: 20, sound: 20, light: 20 }
};

/**
 * Create the barrier wall for one spell between two zones of the scene's zone
 * template: resolve the template from the scene's CURRENT background basename,
 * compute the shared boundary segment (sw25BoundarySegment), create ONE v14
 * Wall document flagged flags["sw25-taka"].barrier and push its FULL UUID into
 * effect.system.linked.walls (created when absent - the field defaults to
 * null; the Task 4 model contract).
 *
 * When the two zones share no boundary - not adjacent, unknown ids, or the
 * scene's background has no calibrated template (no wall is ever built on the
 * fallback thirds) - nothing is created, the effect is untouched, a notice
 * goes through env.notice and the call resolves null.
 *
 * @param {{width?: number, height?: number, background?: {src?: string}}} scene
 *   The Foundry scene (or any mock exposing background.src + dims +
 *   createEmbeddedDocuments).
 * @param {object} options The barrier parameters.
 * @param {string} options.spell A key of SW25_BARRIER_SPELLS.
 * @param {[string, string]} options.boundary The two zone ids
 *   (as in the created flag payload, in call order).
 * @param {string} options.effectId The owning sw25Effect's id (flag payload).
 * @param {{system?: {linked?: {walls?: string[]} | null},
 *   update: (data: object) => Promise<unknown>}} options.effect The owning
 *   effect document (or a mock exposing system.linked + update).
 * @param {{notice?: (message: string) => void}} [env] Injectable environment;
 *   `notice` receives the user-facing notices (default: no-op).
 * @returns {Promise<object|null>} The created wall document, or null when no
 *   boundary segment exists.
 * @throws {Error} When `spell` is not a key of SW25_BARRIER_SPELLS (caller
 *   bug - a wall would otherwise be created with undefined senses).
 */
export async function sw25CreateBarrierWall(scene, { spell, boundary, effectId, effect } = {}, env = {}) {
  const notice = typeof env.notice === "function" ? env.notice : () => {};
  const senses = SW25_BARRIER_SPELLS[spell];
  if (!senses) {
    throw new Error(
      `sw25CreateBarrierWall: unknown barrier spell ${JSON.stringify(spell)} - expected one of: ${Object.keys(SW25_BARRIER_SPELLS).join(", ")}.`
    );
  }

  const template = sw25ZoneTemplateFor(scene?.background?.src);
  const [zoneA, zoneB] = Array.isArray(boundary) ? boundary : [];
  const segment = sw25BoundarySegment(template, zoneA, zoneB, { width: scene?.width, height: scene?.height });
  if (!segment) {
    notice(
      `Sword World 2.5 barriers: ${zoneA} and ${zoneB} share no zone boundary on this scene - no barrier wall was created.`
    );
    return null;
  }

  const created = await scene.createEmbeddedDocuments("Wall", [
    {
      c: segment,
      move: senses.move,
      sight: senses.sight,
      sound: senses.sound,
      light: senses.light,
      // Barrier stats (CR III p. 125): defense 15, hp 90.
      flags: { [FLAG_SCOPE]: { barrier: { spell, effectId, boundary, defense: 15, hp: 90 } } }
    }
  ]);
  const wall = (Array.isArray(created) ? created : [])[0] ?? null;
  if (!wall) return null;

  // Link the wall into the owning effect (Task 4: FULL document UUIDs in
  // system.linked.walls, null for effects without linked documents - the
  // whole linked object is replaced so a null initial resolves to the array).
  const linked = effect?.system?.linked ?? null;
  const walls = Array.isArray(linked?.walls) ? [...linked.walls] : [];
  walls.push(wall.uuid);
  await effect.update({ "system.linked": { ...linked, walls } });
  return wall;
}

/**
 * Every wall on the scene carrying flags["sw25-taka"].barrier (the walls this
 * system created as spell barriers). The scene's walls collection is any
 * Iterable (the v14 WorldCollection or an array).
 *
 * @param {{walls?: Iterable<object>}|null} scene The Foundry scene (or mock).
 * @returns {object[]} The barrier walls, in scene order.
 */
export function sw25BarrierWallsInScene(scene) {
  return [...(scene?.walls ?? [])].filter((wall) => wall?.flags?.[FLAG_SCOPE]?.barrier);
}
