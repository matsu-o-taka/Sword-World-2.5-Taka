// Sword World 2.5 - zone cast notices (Phase 6 zones/barriers, Task 10).
//
// Soft, setting-gated range + line-of-fire advisories at cast resolution
// (spec docs/superpowers/specs/2026-12-14-phase6-regions-design.md §4). THE
// USER'S SCOPE LIMIT, MADE CODE: notices only, NEVER a block — the function
// returns advisory data and announces through the Phase 5 notice helper; the
// calling cast flow is never gated on the result (the cast always proceeds).
//
// Decisions (pure, always returned, even with the notices OFF):
//   - rangeOk — the caster zone → target zone distance (sw25ZoneRange: 0 same
//     area, 1 adjacent, 2 across the frontline — CR I pp. 118-119/125-126, the
//     three areas are the whole positioning system) vs the spell's zone reach:
//     rangeOk ⟺ range <= reach (CR I p. 128, "Range and Distance": spells with
//     "Range: 1" or higher MAY target characters in ADJACENT areas, and
//     "Range: 2" may target the Enemy Rearguard from the Allied Rearguard — so
//     a reach-1 cast across an adjacent boundary is legal; only range 2
//     exceeds reach 1).
//     Reach comes from the exemplar reach table (SW25_ZONE_CAST_REACH: the
//     barrier-table spells + Light reach 2) or, for any other spell, its own
//     structured range field (system.range.areas — the established
//     parseSpellRange "N areas of D metres" notation). No resolvable reach →
//     permissive: general spell coverage arrives with the data pass (spec §4
//     "exemplar wiring only").
//   - lineOfFireBlocked — Shot/Line spells only (system.area === "shot"|"line",
//     the established parseSpellPropagation field a spell item carries): a
//     STANDING barrier wall (flags["sw25-taka"].barrier, via
//     sw25BarrierWallsInScene) on the cast scene blocks when its boundary
//     STRADDLES the caster→target zone pair in canonical SW25_ZONE_IDS order.
//     THE EXACT RULE (the plan's "ruled simpler test"): a wall whose boundary
//     zones [a, b] sit at adjacent indices ia < ib separates caster u from
//     target v iff min(index u, index v) <= ia and max(index u, index v) >= ib
//     — the wall stands on an interior boundary of the caster→target path, so
//     the line of fire would have to cross it (walls block line of fire:
//     CR II p. 182). This subsumes the "boundary lists both zones" reading
//     (both zones ARE the boundary pair) and covers an across-board caster
//     behind a nearer wall. A malformed boundary flag never qualifies; a zone
//     never separates from itself.
//     Task 12G h4 ruling (kept Shot/Line-only): the "breakthrough" propagation
//     (貫通) gets NO line-of-fire check — CR III p. 114 defines Area:
//     Breakthrough as the CASTER pushing forward in a straight line (the
//     caster's own movement, not a projected propagation the wall's line of
//     fire could block), and the CR II wall texts name exactly what cannot
//     pass through — creatures, objects, "Area: Shot" and "Area: Line" spells
//     (pp. 166/169), Fire Wall passage being Willpower-gated movement
//     (p. 172) — with no exception granting any propagation a wall crossing.
//
// Emission: through sw25ReportRestrictionBlock (the Phase 5 notice helper —
// warn toast to the acting user + chat card whispered to them and the GMs,
// throttled there); the env is forwarded so tests inject every leg. With the
// `enforceZoneNotices` setting OFF (Game Rules, default ON — registered in
// sw25.mjs beside enforceActionRestrictions) no notice is emitted and the
// decisions are still returned. An advisory that triggers reads the setting
// lazily; a clean cast never touches it.
//
// Zone resolution is the Task 1 template math used directly (template lookup
// from scene.background.src + partition rects + point membership), SILENT on
// an uncalibrated scene: the throttled "no calibrated zone template" notice
// belongs to the query layer (zone-ui.mjs); an advisory on an unzoned scene
// would nag every cast, so an unzoned scene resolves permissive with no
// notice (membership is never guessed against the wrong map — the zone-ui
// convention). Both tokens resolve against the CASTER's scene (the cast
// happens on one scene; the same scene the createCastEffects branch hands the
// barrier dispatch).
//
// UI-framework independence (AGENTS.md): every Foundry access is lazy or
// env-injectable, so the module runs headless and never touches a Foundry
// global at import time (the zone-apply/zone-ui env pattern, pinned by
// scripts/zones-notices.test.mjs).

import { sw25ReportRestrictionBlock } from "../effects/restriction-notices.mjs";
import { sw25BarrierWallsInScene } from "../effects/barrier-walls.mjs";
import { SW25_BARRIER_CAST } from "./barrier-cast-applications.mjs";
import { SW25_ZONE_IDS, SW25_ZONE_LABELS, sw25ZoneTemplateFor } from "./zone-templates.mjs";
import { sw25ZoneOfPoint, sw25ZoneRange, sw25ZoneRects } from "./zone-service.mjs";

const FLAG_SCOPE = "sw25-taka";

// ── Exemplar reach table (spec §4: "exemplar wiring only (walls + Light);
// general spell coverage arrives with the data pass") ────────────────────────

/**
 * The exemplar zone reach, in areas, for the spells this phase wires:
 * the barrier-table casts (Stone/Ice/Fire Wall) and Light reach 2 — across
 * the frontline (CR I pp. 118-119/125-126 and the p. 128 range rule; the
 * walls' authored range is 2(30m), CR II pp. 166/169/172; Light CR I p. 219).
 * DATA, frozen: the data pass extends this table; other
 * spells fall back to their own structured range (system.range.areas) and
 * spells with neither resolve permissive (no reach, no range advisory).
 *
 * @type {Readonly<Record<string, number>>}
 */
export const SW25_ZONE_CAST_REACH = Object.freeze({
  "Stone Wall": 2,
  "Ice Wall": 2,
  "Fire Wall": 2,
  "Light": 2
});

// ── Setting gate ─────────────────────────────────────────────────────────────

/**
 * Whether zone cast notices are enabled by the GM setting (Game Rules →
 * Enforce Zone Notices, default true — registered in sw25.mjs beside
 * enforceActionRestrictions, mirroring the Phase 5 gate's read pattern).
 * When `game` is undefined (headless Node runs without the stub) the
 * fallback is ENABLED, so the pure decisions stay queryable in tests. Any
 * read value other than an explicit `false` counts as enabled.
 * @returns {boolean}
 */
export function sw25ZoneNoticesSettingEnabled() {
  if (typeof game === "undefined") return true;
  const settings = game?.settings;
  if (!settings || typeof settings.get !== "function") return true;
  // Call get as a METHOD of game.settings: ClientSettings.get asserts `this`
  // via a private method, so a detached reference would throw TypeError on
  // every live read (the sw25ActionRestrictionsEnabled note).
  return settings.get(FLAG_SCOPE, "enforceZoneNotices") !== false;
}

// ── Shared helpers (mirrored from zone-ui.mjs: its private readers are not
// exported and this task's file list must not touch that module) ─────────────

/**
 * The scene-px center of a token. The v14 TokenDocument resolves it through
 * getCenterPoint(); the canvas placeable exposes `center` directly.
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
 * Which calibrated zone of `scene` contains the token's center. SILENT on an
 * uncalibrated scene (null — see the module header: the uncalibrated-scene
 * notice belongs to the query layer, an advisory never nags per cast).
 * @param {{width?: number, height?: number, background?: {src?: string}}|null} scene
 * @param {object|null} token A TokenDocument (or mock exposing `center`).
 * @returns {string|null} The zone id, or null.
 */
function zoneOfTokenOnScene(scene, token) {
  const center = tokenCenterOf(token);
  if (!center) return null;
  const template = sw25ZoneTemplateFor(scene?.background?.src);
  if (!template) return null;
  const rects = sw25ZoneRects(template, { width: scene?.width, height: scene?.height });
  return sw25ZoneOfPoint(rects, center.x, center.y);
}

/**
 * The spell's zone reach: the exemplar table first (case-insensitive trim on
 * the authored name, the sw25BarrierCastForSpell convention), else the spell's
 * own structured range (system.range.areas, the parseSpellRange areas count),
 * else null (no resolvable reach → permissive).
 * @param {object|null} spell The spell Item document (or a mock).
 * @returns {number|null} The reach in areas, or null.
 */
function spellReachOf(spell) {
  const key = String(spell?.name ?? "").trim().toLocaleLowerCase();
  if (key) {
    for (const [name, reach] of Object.entries(SW25_ZONE_CAST_REACH)) {
      if (name.toLocaleLowerCase() === key) return reach;
    }
  }
  const areas = spell?.system?.range?.areas;
  return typeof areas === "number" && Number.isInteger(areas) && areas >= 0 ? areas : null;
}

/**
 * Whether the spell declares a Shot/Line area — the established propagation
 * field (parseSpellPropagation): "shot" (projectile in a straight line) or
 * "line" (beam/strip). Only these spells get the line-of-fire check (spec §4).
 * @param {object|null} spell The spell Item document (or a mock).
 * @returns {boolean}
 */
function isShotOrLineSpell(spell) {
  const area = spell?.system?.area;
  return area === "shot" || area === "line";
}

/**
 * The standing barrier wall separating the caster zone from the target zone
 * on the cast scene, or null. The exact rule is documented in the module
 * header: a wall qualifies when its adjacent boundary pair straddles the
 * caster→target pair in canonical SW25_ZONE_IDS order. Malformed flags
 * (wrong shape, unknown zone ids, a non-adjacent pair — walls only ever
 * stand on adjacent boundaries) never qualify.
 * @param {{walls?: Iterable<object>}|null} scene The cast scene (or mock).
 * @param {string} casterZone The caster's zone id.
 * @param {string} targetZone The target's zone id.
 * @returns {object|null} The blocking barrier wall, or null.
 */
function lineOfFireWall(scene, casterZone, targetZone) {
  const casterIndex = SW25_ZONE_IDS.indexOf(casterZone);
  const targetIndex = SW25_ZONE_IDS.indexOf(targetZone);
  if (casterIndex < 0 || targetIndex < 0 || casterIndex === targetIndex) return null;
  const pathLow = Math.min(casterIndex, targetIndex);
  const pathHigh = Math.max(casterIndex, targetIndex);
  for (const wall of sw25BarrierWallsInScene(scene)) {
    const boundary = wall?.flags?.[FLAG_SCOPE]?.barrier?.boundary;
    if (!Array.isArray(boundary) || boundary.length !== 2) continue;
    const indexA = SW25_ZONE_IDS.indexOf(boundary[0]);
    const indexB = SW25_ZONE_IDS.indexOf(boundary[1]);
    if (indexA < 0 || indexB < 0 || Math.abs(indexA - indexB) !== 1) continue;
    const wallLow = Math.min(indexA, indexB);
    const wallHigh = Math.max(indexA, indexB);
    if (pathLow <= wallLow && pathHigh >= wallHigh) return wall;
  }
  return null;
}

/**
 * The display label of a barrier wall's spell: the SW25_BARRIER_CAST table
 * key whose entry carries the flag's spell id (single source of truth — no
 * duplicated label data), falling back to the raw id for an unknown spell.
 * @param {object|null} wall A barrier-flagged wall.
 * @returns {string} e.g. "Ice Wall".
 */
function wallSpellLabelOf(wall) {
  const spellId = wall?.flags?.[FLAG_SCOPE]?.barrier?.spell;
  if (typeof spellId !== "string" || spellId === "") return "a standing barrier";
  const label = Object.keys(SW25_BARRIER_CAST).find((key) => SW25_BARRIER_CAST[key]?.spell === spellId);
  return label ?? spellId;
}

/**
 * A zone's display name (SW25_ZONE_LABELS), falling back to the raw id.
 * @param {string} zoneId A zone id.
 * @returns {string}
 */
function zoneLabel(zoneId) {
  return SW25_ZONE_LABELS[zoneId] ?? zoneId;
}

// ── The decision + emission ──────────────────────────────────────────────────

/**
 * The zone cast notice for one cast resolution: pure range + line-of-fire
 * decisions against the scene's zones, announced through the Phase 5 notice
 * helper when the setting allows. ADVISORY ONLY — the return value is plain
 * data ({ rangeOk, lineOfFireBlocked }); it is never a block, carries no
 * block-shaped field, and the calling cast flow must never gate on it.
 *
 * Decisions:
 *   - `rangeOk` false when the spell's zone reach (exemplar table, else
 *     system.range.areas) is less than the caster→target zone distance
 *     (sw25ZoneRange — CR I p. 128: Range 1+ may target characters in
 *     ADJACENT areas; Range 2 may target across the frontline, so only a
 *     target across exceeds reach 1).
 *   - `lineOfFireBlocked` true when the spell declares Area Shot/Line
 *     (system.area) and a standing barrier wall's boundary straddles the
 *     caster→target zone pair (walls block line of fire: CR II p. 182).
 *
 * Permissive by default on missing data — never a guess: no target token
 * (barrier casts have none — wall spells target a point/area), no resolvable
 * center, an uncalibrated scene (silent — the uncalibrated notice belongs to
 * the query layer), or no resolvable reach all resolve permissive without a
 * notice.
 *
 * Emission (only when an advisory triggered): one sw25ReportRestrictionBlock
 * per triggered advisory — facet "zone-range" or "zone-line-of-fire", action
 * "cast <spell>", the reason naming what was found. The enforceZoneNotices
 * setting (env-injectable getter, default sw25ZoneNoticesSettingEnabled) is
 * read lazily at that point only; with it OFF the decisions are still
 * returned and nothing is emitted.
 *
 * @param {object} [input] The cast resolution data.
 * @param {object|null} [input.spell] The cast spell Item (name + system.range
 *   + system.area are the consumed fields; mocks suffice).
 * @param {object|null} [input.casterToken] The caster's token (TokenDocument,
 *   canvas placeable, or a mock exposing `center` + `scene`/`parent` + the
 *   caster's `actor` for the notice).
 * @param {object|null} [input.targetToken] The cast's target token, if the
 *   spell has one (barrier casts have none).
 * @param {object} [input.env] Injectable environment:
 *   - `enforceZoneNotices()`: the setting getter (default:
 *     sw25ZoneNoticesSettingEnabled — the game.settings read).
 *   - every sw25ReportRestrictionBlock field is forwarded: notify,
 *     createChatMessage, now, userId, users (its documented contract).
 * @returns {Promise<{rangeOk: boolean, lineOfFireBlocked: boolean}>} The
 *   advisory decisions, always — never a block.
 */
export async function sw25ZoneCastNotice({ spell, casterToken, targetToken, env } = {}) {
  const envBag = env ?? {};
  // The cast happens on ONE scene: the caster token's own (the zone-ui
  // tokenSceneOf convention, the createCastEffects branch's scene resolution).
  // Both tokens resolve against it.
  const scene = casterToken?.scene ?? casterToken?.parent ?? null;
  const casterZone = zoneOfTokenOnScene(scene, casterToken);
  const targetZone = zoneOfTokenOnScene(scene, targetToken);

  // (1) Range: the zone distance vs the spell's reach — rangeOk ⟺
  // range <= reach (CR I p. 128: Range 1+ targets adjacent areas, Range 2
  // targets across; pp. 118-119/125-126 define the three areas). Missing
  // reach or unresolvable zones → permissive.
  const reach = spellReachOf(spell);
  const range = casterZone && targetZone ? sw25ZoneRange(casterZone, targetZone) : null;
  const rangeOk = reach === null || range === null ? true : range <= reach;

  // (2) Line of fire (Shot/Line spells only, CR II p. 182): the standing
  // barrier wall whose boundary straddles the caster→target pair, or null.
  const lofWall = isShotOrLineSpell(spell) && casterZone && targetZone
    ? lineOfFireWall(scene, casterZone, targetZone)
    : null;
  const lineOfFireBlocked = lofWall !== null;

  const decisions = { rangeOk, lineOfFireBlocked };

  // (3) Emission — setting-gated, read lazily only when an advisory actually
  // triggered (a clean cast never touches the setting). NEVER a block: the
  // decisions above are returned unchanged and nothing here gates the cast.
  if (rangeOk && !lineOfFireBlocked) return decisions;
  const enabled = typeof envBag.enforceZoneNotices === "function"
    ? envBag.enforceZoneNotices() === true
    : sw25ZoneNoticesSettingEnabled();
  if (!enabled) return decisions;

  const spellLabel = String(spell?.name ?? "").trim() || "the spell";
  const actor = casterToken?.actor ?? null;
  if (!rangeOk) {
    await sw25ReportRestrictionBlock(
      {
        actor,
        facet: "zone-range",
        reason:
          `Range — the target stands ${range} ${range === 1 ? "area" : "areas"} away, ` +
          `${spellLabel} reaches ${reach} ${reach === 1 ? "area" : "areas"} ` +
          `(zone advisory — nothing is blocked)`,
        action: `cast ${spellLabel}`
      },
      envBag
    );
  }
  if (lineOfFireBlocked) {
    await sw25ReportRestrictionBlock(
      {
        actor,
        facet: "zone-line-of-fire",
        reason:
          `Line of fire — ${wallSpellLabelOf(lofWall)} stands between ` +
          `${zoneLabel(casterZone)} and ${zoneLabel(targetZone)} ` +
          `(zone advisory — nothing is blocked)`,
        action: `cast ${spellLabel}`
      },
      envBag
    );
  }
  return decisions;
}
