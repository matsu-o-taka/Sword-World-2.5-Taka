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
// Task 8 (Blast the Wall, CR II p. 156) completes the scene-document layer:
// sw25BlastBarriers destroys the flagged barrier walls standing in the blast
// point's zone and cleans the surviving owning effects' system.linked.walls.
// The spell's reach test is ZONE MEMBERSHIP, not radius math - a magic wall
// is at most 50 cm thick (CR II p. 156) - so a wall qualifies when the blast
// point's zone is one of the two zones in its boundary flag.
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

import { sw25ZoneTemplateFor, SW25_ZONE_LABELS } from "../zones/zone-templates.mjs";
import { sw25BoundarySegment } from "../zones/zone-service.mjs";
import { SW25_EFFECT_SUBTYPE } from "./effect-model.mjs";
import { sw25WriteSw25EffectLinked } from "./effect-service.mjs";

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
 * @param {{notice?: (message: string) => void,
 *   linkedWrite?: (effect: object, mutator: (currentLinked: object|null) =>
 *     object|undefined) => Promise<unknown>}} [env] Injectable environment;
 *   `notice` receives the user-facing notices (default: no-op) and
 *   `linkedWrite` is the DEC-36 service-owned write path for system.linked
 *   (default: the EffectService `sw25WriteSw25EffectLinked` API - the headless
 *   suites inject a fake here).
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
  // whole linked object is replaced so a null initial resolves to the array)
  // through the DEC-36 SERVICE-OWNED write path (Task 12F): a direct
  // effect.update is cancelled by the write guard outside the service window.
  // The mutator receives the current linked (null = the model initial) and
  // returns the whole next object - the walls array created when absent.
  const linkedWrite = typeof env.linkedWrite === "function" ? env.linkedWrite : sw25WriteSw25EffectLinked;
  await linkedWrite(effect, (currentLinked) => {
    const walls = Array.isArray(currentLinked?.walls) ? [...currentLinked.walls] : [];
    walls.push(wall.uuid);
    return { ...(currentLinked ?? {}), walls };
  });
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

// ── Blast the Wall (Task 8) ──────────────────────────────────────────────────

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
 * module stays headless.
 * @param {{zones?: object}} [env] Injectable environment.
 * @returns {object|null} The query surface, or null when unavailable.
 */
function blastZonesSurfaceOf(env = {}) {
  if (env?.zones) return env.zones;
  if (typeof game === "undefined") return null;
  return game?.sw25?.zones ?? null;
}

/**
 * The effect document owning one barrier wall: the barrier flag's effectId
 * scanned across the game's actors (base actors + unlinked token actors, the
 * barrier-crossing wallCasterActor resolution) with the established
 * actor.effects lookup (the effect-service findSw25Effect scan: system
 * subtype + id). Null when nothing resolves - the stale link is tolerated.
 * @param {unknown} effectId The barrier flag's effectId.
 * @returns {object|null} The owning effect document, or null.
 */
function defaultFindEffect(effectId) {
  if (typeof effectId !== "string" || effectId === "") return null;
  const baseActors = typeof game === "undefined" ? [] : [...(game?.actors ?? [])];
  const tokenActors = typeof canvas === "undefined"
    ? []
    : [...(canvas?.tokens?.placeables ?? [])].map((token) => token?.actor).filter(Boolean);
  for (const actor of [...baseActors, ...tokenActors]) {
    const effect = [...(actor?.effects ?? [])]
      .find((candidate) => candidate?.type === SW25_EFFECT_SUBTYPE && candidate?.id === effectId);
    if (effect) return effect;
  }
  return null;
}

/**
 * Blast the Wall (CR II p. 156): destroy the scene's barrier walls standing
 * in the blast point's zone and clean the surviving owning effects. The
 * spell's reach test is ZONE MEMBERSHIP, not radius math - a magic wall is at
 * most 50 cm thick (CR II p. 156) - so a flagged barrier wall qualifies when
 * the blast point's zone, resolved through the zone query surface against the
 * scene's CURRENT calibrated template, is one of the two zones in the wall's
 * boundary flag.
 *
 * The qualifying walls are deleted in one scene-level
 * deleteEmbeddedDocuments call (the zone-apply pattern), then each wall's
 * effectId is re-read (the established actor.effects lookup) and the
 * destroyed wall's FULL UUID is removed from system.linked.walls - the whole
 * linked object replaced, the Task 5 d1 convention. A missing effect is a
 * tolerated stale link: skipped, never thrown.
 *
 * Exactly ONE notice goes through env.notice per call: the destroyed walls
 * enumerated (spell + boundary label each), or why none were (unresolvable
 * zone, no barrier wall in the blast's zone).
 *
 * @param {{width?: number, height?: number, background?: {src?: string},
 *   walls?: Iterable<object>, deleteEmbeddedDocuments?: (embeddedName:
 *   string, ids: string[]) => Promise<unknown>}} scene The Foundry scene (or
 *   any mock exposing background.src + dims + walls + deleteEmbeddedDocuments).
 * @param {object} options The blast parameters.
 * @param {{x?: number, y?: number}|null} options.point The blast point in
 *   scene px (the caster's position for the cast-flow consumption).
 * @param {{notice?: (message: string) => void, zones?: object,
 *   findEffect?: (effectId: string) => object|null|Promise<object|null>}} [options.env]
 *   Injectable environment: `notice` receives the user-facing notices
 *   (default: ui.notifications.warn, headless no-op), `zones` is the
 *   game.sw25.zones-shaped query surface (default: a lazy read),
 *   `findEffect` resolves a barrier flag's effectId (default: the game actors
 *   scan), and `linkedWrite` is the DEC-36 service-owned write path for
 *   system.linked (default: the EffectService `sw25WriteSw25EffectLinked`
 *   API - the headless suites inject a fake here).
 * @returns {Promise<{destroyed: string[], noticeSent: boolean}>} The destroyed
 *   walls' FULL document UUIDs (the linked.walls identity) and whether a
 *   notice was posted (yes on every current path - the field keeps the
 *   contract honest for silent future paths).
 * @throws {Error} When the scene-level delete fails (a failed write, like the
 *   create path - never a tolerated data condition).
 */
export async function sw25BlastBarriers(scene, { point, env } = {}) {
  const envBag = env ?? {};
  const notice = typeof envBag.notice === "function" ? envBag.notice : defaultNotice;
  const destroyed = [];

  // (1) The blast point's zone - the reach test. The zone query surface
  // resolves the point against the scene's CURRENT calibrated template; null
  // (no surface, uncalibrated background, point outside the partition or not
  // resolvable at all) destroys nothing and notices once.
  const zones = blastZonesSurfaceOf(envBag);
  const x = Number(point?.x);
  const y = Number(point?.y);
  const zone = zones && typeof zones.zoneOfPoint === "function" && Number.isFinite(x) && Number.isFinite(y)
    ? zones.zoneOfPoint(scene, x, y, { notice })
    : null;
  if (!zone) {
    notice("Sword World 2.5 barriers: Blast the Wall — the blast point's zone could not be resolved on this scene; no barrier wall was destroyed.");
    return { destroyed, noticeSent: true };
  }

  // (2) The qualifying walls: barrier-flagged walls whose boundary flag lists
  // the blast point's zone as one of its two zones (the wall service's own
  // flag payload). Malformed boundaries never qualify; unflagged walls are
  // never touched.
  const targets = sw25BarrierWallsInScene(scene).filter((wall) => {
    const boundary = wall?.flags?.[FLAG_SCOPE]?.barrier?.boundary;
    return Array.isArray(boundary) && boundary.includes(zone);
  });
  if (targets.length === 0) {
    notice(`Sword World 2.5 barriers: Blast the Wall — no barrier wall stood in the blast's zone (${SW25_ZONE_LABELS[zone] ?? zone}).`);
    return { destroyed, noticeSent: true };
  }

  // (3) Delete them all in one scene-level call (the zone-apply pattern); the
  // report carries the FULL UUIDs (the linked.walls identity).
  await scene.deleteEmbeddedDocuments("Wall", targets.map((wall) => wall.id));
  for (const wall of targets) destroyed.push(wall.uuid);

  // (4) Clean the surviving effects: each destroyed wall's effectId re-read
  // through the established lookup, the destroyed UUID removed from
  // system.linked.walls through the DEC-36 SERVICE-OWNED write path (Task
  // 12F - a direct effect.update would be cancelled by the write guard).
  // Missing effects and UUIDs the effect never listed are tolerated stale
  // links - the mutator returns undefined (no write), never a throw.
  const findEffect = typeof envBag.findEffect === "function" ? envBag.findEffect : defaultFindEffect;
  const linkedWrite = typeof envBag.linkedWrite === "function" ? envBag.linkedWrite : sw25WriteSw25EffectLinked;
  for (const wall of targets) {
    const effectId = wall?.flags?.[FLAG_SCOPE]?.barrier?.effectId;
    const effect = await findEffect(effectId);
    if (!effect) continue;
    await linkedWrite(effect, (currentLinked) => {
      const walls = Array.isArray(currentLinked?.walls) ? currentLinked.walls : [];
      const filtered = walls.filter((uuid) => uuid !== wall.uuid);
      if (filtered.length === walls.length) return undefined; // stale link: nothing to write
      return { ...(currentLinked ?? {}), walls: filtered };
    });
  }

  // (5) One notice enumerating every destroyed wall (spell + boundary label).
  const described = targets.map((wall) => {
    const barrier = wall?.flags?.[FLAG_SCOPE]?.barrier;
    const boundary = Array.isArray(barrier?.boundary)
      ? barrier.boundary.map((id) => SW25_ZONE_LABELS[id] ?? id).join(" ↔ ")
      : "unknown boundary";
    return `${barrier?.spell ?? "barrier"} (${boundary})`;
  });
  notice(`Sword World 2.5 barriers: Blast the Wall — destroyed ${described.join(", ")}.`);
  return { destroyed, noticeSent: true };
}
