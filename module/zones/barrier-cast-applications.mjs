// Sword World 2.5 - barrier cast wiring (Phase 6 zones/barriers, Task 6).
//
// The name-keyed table + the caster-anchored dispatch that turn the barrier
// spell casts into scene machinery. The createCastEffects branch
// (module/rules/spell-cast.mjs — the post-resolution point both the Major
// Action cast and the shared no-check body flow through) looks the cast
// spell's name up here (the Phase 5 name-keyed pattern) and routes barrier
// casts through sw25DispatchBarrierCast BEFORE the target-bound machinery:
// wall spells target a point/area (CR II: Stone Wall p. 166, Ice Wall
// p. 169, Fire Wall p. 172), so the castSpellTargetList results are never
// theirs to consume.
//
// Per kind:
//   - "barrier" (Stone/Ice/Fire Wall): asks WHICH BOUNDARY (which two
//     adjacent zones) through the env-injectable dialog — the options are the
//     adjacent-zone pairings that include the caster's zone (resolved through
//     the game.sw25.zones query surface), the default suggestion pairs the
//     caster's zone with its canonically-first neighbor (the spec's
//     "opposite adjacent zone": the enemy-side rearguard boundary for a
//     frontline caster, the frontline from a rearguard). On confirm the
//     owning sw25Effect is created through the ESTABLISHED EffectService
//     apply path (effect-relay requestSw25EffectOperation — the same path
//     Phase 5's persistent components ride) and sw25CreateBarrierWall (Task 5)
//     raises the wall on the chosen boundary, linking its FULL UUID into
//     effect.system.linked.walls. The completion notice surfaces the wall's
//     durability ("Defense 15 / HP 90", CR III p. 125).
//   - "blast" (Task 8, Blast the Wall — CR II p. 156): the caster's position
//     is the blast point (zone membership is the reach test - a magic wall is
//     at most 50 cm thick) and the dispatch hands the caster token's scene +
//     center to sw25BlastBarriers, which resolves the point's zone through
//     the zone query surface, deletes the qualifying walls, cleans the
//     surviving effects' system.linked.walls and notices the outcome itself.
//   - "light" (Task 9, Light — CR I p. 219, 3 hours): the caster's position
//     is the light's center point; the target zone (through the zone query
//     surface) plus its adjacent zones — two to three areas — are lit by ONE
//     flagged rectangle Region over their union + a native AmbientLight at
//     the caster (sw25ApplyLightEnvironment). The owning sw25Effect rides the
//     SAME established apply path as the barrier kind, with the authored
//     duration on the MANUAL hours scale (the duration engine never ticks it:
//     expiry = the GM removes the effect, whose linked cleanup then deletes
//     the region + light). The zone resolves FIRST — an unresolvable caster
//     zone creates nothing (an owning effect without its environment would be
//     a phantom manual effect the GM would have to remove by hand).
//
// Duration truth (spec): an 18-round barrier effect ticks only in combat. In
// combat the application carries the caster's combat anchor (D4/T5.0-R D5
// casterTurn/begin via resolveSw25CasterAnchor); OUT of combat no anchor can
// be resolved, so the effect keeps the authored rounds as their manual
// equivalent on the time counter (18 rounds = 3 minutes — the same encoding
// the combat-end conversion writes): no ticking clock, the GM removes it
// manually, and the combat-entry window asks about it on the next combat
// (module/effects/combat-duration-prompt.mjs). The wall always gets its
// owning effect either way — a wall without its owning effect would leak
// (the linked cleanup on effect removal would never find it).
//
// UI-framework independence (AGENTS.md): the dialog, the zone query surface,
// the effect application, the anchor resolution and the notices are all
// env-injectable (the zone-apply/zone-ui env pattern, pinned by
// scripts/zones-barrier-cast.test.mjs); every default is a lazy read so the
// module runs headless and never touches a Foundry global at import time.

import { requestSw25EffectOperation } from "../effects/effect-relay.mjs";
import { sw25BlastBarriers, sw25CreateBarrierWall } from "../effects/barrier-walls.mjs";
import { resolveSw25CasterAnchor } from "../rules/spell-effects.mjs";
import { sw25ApplyLightEnvironment } from "./environment-light.mjs";
import { SW25_ZONE_IDS, SW25_ZONE_LABELS } from "./zone-templates.mjs";

/**
 * The barrier-driving casts, keyed by the cast spell's name (case-insensitive
 * trim through sw25BarrierCastForSpell). Barrier rows carry the SW25_BARRIER_SPELLS
 * spell id (Task 5) and the authored combat duration (18 rounds — CR II
 * pp. 166/169/172); Fire Wall carries `crossing: true` for the Task 7 crossing
 * detector. "Blast the Wall" (CR II p. 156) and "Light" (CR I p. 219, 3 hours)
 * pre-declare their kinds for Tasks 8/9.
 *
 * "Blade Barrier" is deliberately ABSENT: it is a target-anchored damage aura
 * ("act or take damage each turn", CR II p. 132 — the Phase 4/5 trigger
 * machinery), not a zone barrier (spec correction).
 *
 * @type {Readonly<Record<string, {kind: string, spell?: string,
 *   durationRounds?: number, crossing?: boolean, durationHours?: number}>>}
 */
export const SW25_BARRIER_CAST = Object.freeze({
  "Ice Wall": Object.freeze({ kind: "barrier", spell: "ice-wall", durationRounds: 18 }),
  "Stone Wall": Object.freeze({ kind: "barrier", spell: "stone-wall", durationRounds: 18 }),
  "Fire Wall": Object.freeze({ kind: "barrier", spell: "fire-wall", durationRounds: 18, crossing: true }),
  "Blast the Wall": Object.freeze({ kind: "blast" }),
  "Light": Object.freeze({ kind: "light", durationHours: 3 })
});

/**
 * The barrier-cast table entry for a cast spell name, as a fresh lookup per
 * call (the frozen table object itself, so entry identity backs the display
 * label), or null when the spell drives no barrier machinery. Comparison is a
 * case-insensitive trim on both sides — action markers are NOT canonicalized
 * away (the table is keyed by the plain authored names, per the plan).
 * @param {string|null} name The cast spell's name.
 * @returns {object|null} The SW25_BARRIER_CAST entry, or null.
 */
export function sw25BarrierCastForSpell(name) {
  const key = String(name ?? "").trim().toLocaleLowerCase();
  if (!key) return null;
  for (const [spellName, entry] of Object.entries(SW25_BARRIER_CAST)) {
    if (spellName.toLocaleLowerCase() === key) return entry;
  }
  return null;
}

/**
 * The display label of a table entry (the table key, e.g. "Ice Wall"), via
 * identity lookup — the same convention zone-apply.mjs uses for template
 * keys. An entry that is not the table's own object falls back to its spell
 * id (direct callers' shape).
 * @param {object} entry A SW25_BARRIER_CAST entry.
 * @returns {string} The display label.
 */
function spellLabelOf(entry) {
  return Object.keys(SW25_BARRIER_CAST).find((key) => SW25_BARRIER_CAST[key] === entry) ?? String(entry?.spell ?? "barrier");
}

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
function zonesSurfaceOf(env = {}) {
  if (env.zones) return env.zones;
  if (typeof game === "undefined") return null;
  return game?.sw25?.zones ?? null;
}

/**
 * The scene-px center of a token (mirrored from zone-ui.mjs: the private
 * reader there is not exported and this task's file list must not touch it).
 * The v14 TokenDocument resolves it through getCenterPoint(); the canvas
 * placeable exposes `center` directly.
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
 * One boundary pair, normalized to CANONICAL zone order (SW25_ZONE_IDS) so
 * every stored boundary reads in battlefield order and the flag payload is
 * deterministic regardless of how the pair was derived.
 * @param {string} zoneA First zone id.
 * @param {string} zoneB Second zone id.
 * @returns {[string, string]} The pair in canonical order.
 */
function canonicalPair(zoneA, zoneB) {
  return SW25_ZONE_IDS.indexOf(zoneA) <= SW25_ZONE_IDS.indexOf(zoneB) ? [zoneA, zoneB] : [zoneB, zoneA];
}

/**
 * The boundary label of one option (the two zone display names), for the
 * dialog buttons and the completion notice.
 * @param {[string, string]} boundary The zone-id pair.
 * @returns {string} e.g. "Enemy Rearguard ↔ Frontline".
 */
function boundaryLabel(boundary) {
  return boundary.map((id) => SW25_ZONE_LABELS[id] ?? id).join(" ↔ ");
}

/**
 * Default boundary dialog (DialogV2.wait per the official v14 docs: it
 * resolves to the chosen button's callback return value, or to null when the
 * dialog is dismissed): one button PER boundary option — the default-flagged
 * one is the suggested boundary — plus Cancel. The dialog CLASS is
 * env-injectable (env.dialog) so tests never touch Foundry; without one the
 * call resolves null (headless-safe), which the dispatch treats as
 * cancellation.
 * @param {{spellLabel: string, scene: object|null,
 *   options: Array<[string, string]>, defaultIndex: number}} request The
 *   choice request (asserted shape of the injected seam).
 * @param {{dialog?: {wait?: (options: object) => Promise<unknown>}}} [env]
 *   Injectable environment.
 * @returns {Promise<Array|null>} The chosen [zoneA, zoneB] pair, or null.
 */
async function defaultSelectBoundary({ spellLabel, scene, options, defaultIndex }, env = {}) {
  const Dialog = env.dialog ?? (typeof foundry === "undefined" ? null : foundry?.applications?.api?.DialogV2);
  if (typeof Dialog?.wait !== "function") return null;
  try {
    return await Dialog.wait({
      window: { title: `${spellLabel} — ${scene?.name ?? "Scene"}` },
      modal: true,
      content: `<p><strong>${spellLabel}</strong> raises a barrier along the boundary between two adjacent areas. Choose which boundary to wall off.</p>`,
      buttons: [
        ...options.map((boundary, index) => ({
          action: `boundary-${index}`,
          label: boundaryLabel(boundary),
          default: index === defaultIndex,
          callback: () => boundary
        })),
        { action: "cancel", label: "Cancel", icon: "fa-solid fa-xmark" }
      ]
    });
  } catch {
    // A dismissed/rejected close is a cancellation (DialogV2 close paths), not
    // an error to propagate into the cast flow.
    return null;
  }
}

/**
 * Default effect application: the ESTABLISHED EffectService path (the effect
 * relay's "apply" operation — GM-local execution or the player→GM socket
 * relay, exactly what Phase 5's persistent components ride). `notify: false`
 * keeps the outcome reporting in THIS dispatch's notices (env.notice) instead
 * of a second toast channel.
 * @param {{actor: object, application: object}} request The application.
 * @returns {Promise<{ok: boolean, code?: string, effectId?: string,
 *   effectUuid?: string, error?: string}>} The relay result shape (ids only —
 *   the created document is re-resolved from the actor's effects).
 */
async function defaultApplyEffect({ actor, application }) {
  return requestSw25EffectOperation("apply", { actorUuid: actor?.uuid, ...application }, { notify: false });
}

/**
 * The owning effect document for an applied application: env seam may return
 * it directly; the live relay resolves ids, so the created effect is
 * re-read from the caster's effects collection (the document the write just
 * persisted there).
 * @param {object|null} actor The caster.
 * @param {{effect?: object, effectId?: string}} applied The apply result.
 * @returns {object|null} The effect document, or null.
 */
function appliedEffectOf(actor, applied) {
  if (applied?.effect) return applied.effect;
  if (!applied?.effectId) return null;
  return [...(actor?.effects ?? [])].find((effect) => effect?.id === applied.effectId) ?? null;
}

/**
 * The application payload for one barrier cast's owning effect (the
 * EffectService `apply` shape). Identity: family = the table's display key
 * (rank 0 — the persisted name is the spell's own name); cancellation
 * eligibility is magical (DEC-7) with the cast SV and its provenance
 * transmitted by the cast flow (DEC-6: never inferred, never fabricated).
 * Duration: counted rounds with the caster's combat anchor in combat;
 * otherwise the manual minutes equivalent (rounds / 6 — 10 s per round, CR I;
 * the same encoding the combat-end conversion writes).
 * @param {object} entry A kind "barrier" table entry.
 * @param {string} spellLabel The display label (the family).
 * @param {{actor: object, successValue: number, successValueSource?: string,
 *   anchor: object|null}} resolved The resolved cast data.
 * @returns {object} The application payload.
 */
function barrierApplication(entry, spellLabel, { actor, successValue, successValueSource, anchor }) {
  const rounds = entry.durationRounds;
  return {
    family: spellLabel,
    rank: 0,
    cast: { successValue },
    ...(successValueSource ? { successValueSource } : {}),
    casterUUID: actor?.uuid ?? null,
    isMagical: true,
    ...(anchor
      ? {
          durationScale: "rounds",
          initialDuration: rounds,
          remainingDuration: rounds,
          durationAnchor: anchor
        }
      : {
          // Out-of-combat fallback: manual minutes (no ticking clock). 18
          // rounds = 3 minutes exactly (6 rounds per minute); the combat-entry
          // window converts confirmed minutes back to counted rounds.
          durationScale: "minutes",
          initialDuration: rounds / 6,
          remainingDuration: rounds / 6
        })
  };
}

/**
 * The application payload for the Light cast's owning effect (the
 * EffectService `apply` shape). Identity: family = the table's display key
 * ("Light", rank 0); cancellation eligibility is magical (DEC-7) with the
 * cast SV and its provenance transmitted by the cast flow (DEC-6).
 *
 * EXPIRY (the GM-removal path): the authored 3 hours (CR I p. 219) ride the
 * MANUAL hours scale — the duration engine never ticks manual scales, so
 * there are no round counters and NO combat anchor (D4: manual scales never
 * require one). The effect ends when the GM removes it, and the removal's
 * linked cleanup (sw25DeleteLinkedDocuments) then deletes the region + light.
 * @param {object} entry A kind "light" table entry (durationHours).
 * @param {string} spellLabel The display label (the family).
 * @param {{actor: object, successValue: number, successValueSource?: string}}
 *   resolved The resolved cast data.
 * @returns {object} The application payload.
 */
function lightApplication(entry, spellLabel, { actor, successValue, successValueSource }) {
  const hours = entry.durationHours;
  return {
    family: spellLabel,
    rank: 0,
    cast: { successValue },
    ...(successValueSource ? { successValueSource } : {}),
    casterUUID: actor?.uuid ?? null,
    isMagical: true,
    // Manual hours scale (CR I p. 219: 3 hours): no ticking clock, no anchor.
    durationScale: "hours",
    initialDuration: hours,
    remainingDuration: hours
  };
}

/**
 * Dispatch one barrier cast (the createCastEffects branch's consumption
 * point). Caster-anchored: the machinery keys on the CASTING spell and the
 * caster's position, never on the cast's target results (wall spells target a
 * point/area per CR II — the target loop is not theirs).
 *
 * kind "barrier" flow: caster zone (through the zones query surface) →
 * boundary dialog → owning sw25Effect (established apply path) →
 * sw25CreateBarrierWall on the chosen boundary → completion notice with the
 * wall's durability. Every failure path notices exactly once and resolves a
 * typed result; nothing throws for data conditions.
 *
 * kind "blast" (Task 8, Blast the Wall): the caster token's scene + center
 * point go straight to sw25BlastBarriers (the blast point is the caster's
 * position - zone membership is the reach test, CR II p. 156); the wall
 * service resolves the zone through the query surface, deletes the
 * qualifying walls, cleans the surviving effects' links and notices the
 * outcome itself, so the dispatch adds no notice of its own. The dispatch
 * itself has no failure path - every data condition (unresolvable zone, no
 * wall in reach) is noticed by the wall service and reported through
 * `destroyed: []` on an ok result.
 *
 * kind "light" (Task 9, Light — CR I p. 219, 3 hours): the caster's position
 * is the light's center point. The caster's zone resolves FIRST through the
 * query surface — when it cannot (uncalibrated scene, unresolvable point)
 * NOTHING is created (not even the owning effect: a manual-scale effect
 * without its environment would be a phantom the GM would have to remove by
 * hand) and one notice is posted. Otherwise the owning sw25Effect is applied
 * through the SAME established apply path as the barrier kind, carrying the
 * authored 3 hours on the MANUAL hours scale (the duration engine never ticks
 * it: expiry = the GM removes the effect, whose linked cleanup then deletes
 * the region + light), and sw25ApplyLightEnvironment raises the flagged
 * region over the lit zones + the ambient light for real. A null environment
 * (unreachable after the zone pre-check, kept for malformed writes) was
 * already noticed by the environment service; the effect remains as the
 * cast's duration marker.
 *
 * @param {object} entry A SW25_BARRIER_CAST table entry.
 * @param {object} context The cast context: `{ actor, scene, casterToken }`
 *   plus the cast data the flow already resolved (`successValue`,
 *   `successValueSource` — the EffectService application requires the
 *   transmitted SV, DEC-6).
 * @param {object} [env] Injectable environment:
 *   - `notice(message)`: user-facing notices (default: ui.notifications.warn,
 *     headless no-op).
 *   - `zones`: the game.sw25.zones-shaped query surface (default: lazy read).
 *   - `selectBoundary(request)`: the boundary dialog seam, resolving the
 *     chosen `[zoneA, zoneB]` pair or null; the request is
 *     `{ spellLabel, scene, options, defaultIndex }` (default: DialogV2.wait
 *     through env.dialog).
 *   - `applyEffect({ actor, application })`: the effect-application seam
 *     (default: the established effect-relay apply operation).
 *   - `resolveAnchor(casterUuid)`: the combat anchor resolver (default:
 *     resolveSw25CasterAnchor).
 *   - `findEffect(effectId)`: the barrier-effect lookup seam for the blast
 *     (default: the wall service's game actors scan).
 *   - `dialog`: the DialogV2-compatible class for the default boundary dialog.
 * @returns {Promise<{ok: boolean, kind: string, effectId?: string|null,
 *   wall?: object|null, reason?: string, destroyed?: string[],
 *   noticeSent?: boolean, region?: object|null, light?: object|null,
 *   areas?: string[]}>} The dispatch result.
 * @throws {Error} When `entry` is not a table-shaped entry (unknown kind —
 *   a caller bug, mirroring sw25CreateBarrierWall's unknown-spell throw).
 */
export async function sw25DispatchBarrierCast(entry, context = {}, env = {}) {
  if (!entry || typeof entry !== "object" || typeof entry.kind !== "string") {
    throw new TypeError("sw25DispatchBarrierCast: a SW25_BARRIER_CAST table entry is required.");
  }
  // Task 9: Light (kind "light") consumes its dispatch kind here. Blast the
  // Wall (kind "blast") dispatches below.
  if (entry.kind === "light") {
    return dispatchLight(entry, context, env);
  }
  if (entry.kind === "blast") {
    return dispatchBlast(context, env);
  }
  if (entry.kind !== "barrier") {
    throw new Error(`sw25DispatchBarrierCast: unknown barrier-cast kind ${JSON.stringify(entry.kind)} - expected one of: barrier, blast, light.`);
  }
  return dispatchBarrier(entry, context, env);
}

/**
 * The kind "blast" flow (see sw25DispatchBarrierCast): the caster token's
 * scene is the wall scene, the caster's position the blast point, and the env
 * is forwarded untouched - the wall service resolves the zone through the same
 * query surface and notices the outcome itself.
 * @param {object} context The cast context.
 * @param {object} env Injectable environment.
 * @returns {Promise<{ok: boolean, kind: string, destroyed: string[],
 *   noticeSent: boolean}>} The dispatch result.
 */
async function dispatchBlast(context, env) {
  const casterToken = context.casterToken ?? null;
  // The blast scene: the caster token's own (the zone-ui tokenSceneOf
  // convention), falling back to the context scene for mocked tokens without
  // a back-reference.
  const scene = casterToken?.scene ?? casterToken?.parent ?? context.scene ?? null;
  // The blast point is the caster's position (the spell's reach test is zone
  // membership, CR II p. 156), read through the same reader the zone query
  // surface uses for token lookups.
  const point = tokenCenterOf(casterToken);
  const result = await sw25BlastBarriers(scene, { point, env });
  return { ok: true, kind: "blast", destroyed: result.destroyed, noticeSent: result.noticeSent };
}

/**
 * The lit-areas list for notices: the zone display names in the stored
 * (vocabulary) order.
 * @param {string[]} areas The lit zone ids.
 * @returns {string} e.g. "Enemy Rearguard, Frontline, Allied Rearguard".
 */
function areaListLabel(areas) {
  return areas.map((id) => SW25_ZONE_LABELS[id] ?? id).join(", ");
}

/**
 * The kind "light" flow (see sw25DispatchBarrierCast): the caster's position
 * is the light's center point, the caster's zone (through the same query
 * surface the blast uses) the target area. The zone resolves FIRST - an
 * unresolvable caster zone creates nothing (one notice). The owning effect
 * rides the established apply path on the MANUAL hours scale (expiry = GM
 * removal), then the environment service raises the region + light for real,
 * forwarding the env untouched (it notices its own no-op paths, like the
 * blast's wall service).
 * @param {object} entry A kind "light" table entry (durationHours).
 * @param {object} context The cast context.
 * @param {object} env Injectable environment.
 * @returns {Promise<{ok: boolean, kind: string, effectId?: string|null,
 *   reason?: string, region?: object|null, light?: object|null,
 *   areas?: string[]}>} The dispatch result.
 */
async function dispatchLight(entry, context, env) {
  const notice = typeof env.notice === "function" ? env.notice : defaultNotice;
  const spellLabel = spellLabelOf(entry);
  const actor = context.actor ?? null;
  const casterToken = context.casterToken ?? null;

  // (1) The light scene + point: the caster token's own scene (the zone-ui
  // tokenSceneOf convention, the blast dispatch fallback) and the caster's
  // position (the spell centers its 10 m radius on the caster, CR I p. 219).
  const scene = casterToken?.scene ?? casterToken?.parent ?? context.scene ?? null;
  const point = tokenCenterOf(casterToken);

  // (2) The target zone through the query surface (the blast delegation
  // shape): uncalibrated scene / unresolvable point -> one notice, NOTHING
  // created (an owning effect without its environment would be a phantom
  // manual-scale effect the GM would have to remove by hand).
  const zones = zonesSurfaceOf(env);
  const targetZone = zones && typeof zones.zoneOfPoint === "function" && point
    ? zones.zoneOfPoint(scene, point.x, point.y, { notice })
    : null;
  if (!targetZone) {
    notice(`Sword World 2.5 barriers: ${spellLabel} — the caster's zone could not be resolved on this scene; no light was created.`);
    return { ok: false, kind: "light", reason: "no-caster-zone" };
  }

  // (3) The cast SV is mandatory application data (DEC-6), exactly like the
  // barrier kind: the flow transmits it; a missing one is never fabricated.
  const successValue = context.successValue;
  if (typeof successValue !== "number" || !Number.isInteger(successValue) || successValue < 0) {
    notice(`Sword World 2.5 barriers: ${spellLabel} — the cast transmitted no usable Success Value; no light was created.`);
    return { ok: false, kind: "light", reason: "no-success-value" };
  }

  // (4) The owning effect through the ESTABLISHED EffectService apply path:
  // the authored 3 hours on the MANUAL hours scale (no ticking clock, no
  // combat anchor - D4; expiry = GM removal).
  const application = lightApplication(entry, spellLabel, { actor, successValue, successValueSource: context.successValueSource });
  const applyEffect = typeof env.applyEffect === "function" ? env.applyEffect : defaultApplyEffect;
  const applied = await applyEffect({ actor, application });
  if (!applied?.ok) {
    notice(`Sword World 2.5 barriers: ${spellLabel} — the owning effect was not applied (${applied?.code ?? "unknown"}); no light was created.`);
    return { ok: false, kind: "light", reason: applied?.code ?? "apply-failed" };
  }
  const effect = appliedEffectOf(actor, applied);
  if (!effect) {
    notice(`Sword World 2.5 barriers: ${spellLabel} — the applied effect could not be resolved; no light was created.`);
    return { ok: false, kind: "light", reason: "effect-not-found" };
  }

  // (5) The area environment: the flagged region over the lit zones + the
  // ambient light (withLight stays a parameter - the spec's cast-dialog
  // checkbox arrives with the GM polish). A null region (unreachable after
  // the pre-check, kept for malformed writes) was already noticed by the
  // environment service; the effect remains as the cast's duration marker.
  const environment = await sw25ApplyLightEnvironment(scene, { point, effectId: effect.id, effect, withLight: true, env });
  if (!environment.region) {
    return { ok: false, kind: "light", effectId: effect.id ?? null, region: null, light: null };
  }
  // The completion notice surfaces the lit areas and the manual duration.
  notice(`Sword World 2.5 barriers: ${spellLabel} — ${areaListLabel(environment.areas)} are lit for ${entry.durationHours} hours (the light ends when the owning effect is removed).`);
  return { ok: true, kind: "light", effectId: effect.id ?? null, region: environment.region, light: environment.light, areas: environment.areas };
}

/**
 * The kind "barrier" flow (see sw25DispatchBarrierCast).
 * @param {object} entry A kind "barrier" table entry.
 * @param {object} context The cast context.
 * @param {object} env Injectable environment.
 * @returns {Promise<{ok: boolean, kind: string, effectId?: string|null,
 *   wall?: object|null, reason?: string}>} The dispatch result.
 */
async function dispatchBarrier(entry, context, env) {
  const notice = typeof env.notice === "function" ? env.notice : defaultNotice;
  const spellLabel = spellLabelOf(entry);
  const actor = context.actor ?? null;
  const scene = context.scene ?? null;
  const casterToken = context.casterToken ?? null;

  // (1) The caster's zone anchors the suggestion; without it (no resolvable
  // token, uncalibrated scene) no boundary can be suggested — notice and stop.
  const zones = zonesSurfaceOf(env);
  const casterZone = zones && casterToken && typeof zones.zoneOfToken === "function"
    ? zones.zoneOfToken(casterToken, { notice })
    : null;
  if (!casterZone) {
    notice(`Sword World 2.5 barriers: ${spellLabel} — the caster's zone could not be resolved on this scene; no barrier was raised.`);
    return { ok: false, kind: "barrier", reason: "no-caster-zone" };
  }

  // (2) The cast SV is mandatory application data (DEC-6): the flow
  // transmits it; a missing one is never fabricated.
  const successValue = context.successValue;
  if (typeof successValue !== "number" || !Number.isInteger(successValue) || successValue < 0) {
    notice(`Sword World 2.5 barriers: ${spellLabel} — the cast transmitted no usable Success Value; no barrier was raised.`);
    return { ok: false, kind: "barrier", reason: "no-success-value" };
  }

  // (3) WHICH BOUNDARY: the adjacent-zone pairings that include the caster's
  // zone, each pair in canonical order; the default suggestion pairs the
  // caster's zone with its canonically-FIRST neighbor (the neighbors list is
  // built in SW25_ZONE_IDS order, so index 0 is exactly that pairing).
  const neighbors = SW25_ZONE_IDS.filter((id) => zones.zonesAdjacent(casterZone, id));
  const options = neighbors.map((neighbor) => canonicalPair(casterZone, neighbor));
  const selectBoundary = typeof env.selectBoundary === "function" ? env.selectBoundary : defaultSelectBoundary;
  let chosen = null;
  try {
    chosen = await selectBoundary({ spellLabel, scene, options, defaultIndex: 0 }, env);
  } catch {
    chosen = null;
  }
  if (!Array.isArray(chosen) || chosen.length !== 2) {
    notice(`Sword World 2.5 barriers: ${spellLabel} — no boundary was chosen; no barrier was raised.`);
    return { ok: false, kind: "barrier", reason: "cancelled" };
  }

  // (4) The owning effect through the ESTABLISHED EffectService apply path:
  // counted rounds with the caster's combat anchor in combat, manual minutes
  // equivalent out of combat (the wall always gets its owner — a wall without
  // its owning effect would never be cleaned up).
  const resolveAnchor = typeof env.resolveAnchor === "function" ? env.resolveAnchor : resolveSw25CasterAnchor;
  const anchor = resolveAnchor(actor?.uuid ?? null) ?? null;
  const application = barrierApplication(entry, spellLabel, { actor, successValue, successValueSource: context.successValueSource, anchor });
  const applyEffect = typeof env.applyEffect === "function" ? env.applyEffect : defaultApplyEffect;
  const applied = await applyEffect({ actor, application });
  if (!applied?.ok) {
    notice(`Sword World 2.5 barriers: ${spellLabel} — the owning effect was not applied (${applied?.code ?? "unknown"}); no barrier was raised.`);
    return { ok: false, kind: "barrier", reason: applied?.code ?? "apply-failed" };
  }
  const effect = appliedEffectOf(actor, applied);
  if (!effect) {
    notice(`Sword World 2.5 barriers: ${spellLabel} — the applied effect could not be resolved; no barrier was raised.`);
    return { ok: false, kind: "barrier", reason: "effect-not-found" };
  }

  // (5) The wall on the chosen boundary, linked into the owning effect
  // (Task 5). A null wall (non-adjacent/uncalibrated — unreachable for the
  // adjacency-derived options, kept for malformed writes) was already noticed
  // by the wall service; the effect remains as the cast's duration marker.
  const wall = await sw25CreateBarrierWall(scene, { spell: entry.spell, boundary: chosen, effectId: effect.id, effect }, env);
  if (!wall) {
    return { ok: false, kind: "barrier", effectId: effect.id ?? null, wall: null };
  }
  // The completion notice surfaces the wall's durability (CR III p. 125:
  // defense 15, hp 90 — the same constants the wall service stores in the
  // barrier flag).
  notice(`Sword World 2.5 barriers: ${spellLabel} raised between ${boundaryLabel(chosen)} — Defense 15 / HP 90.`);
  return { ok: true, kind: "barrier", effectId: effect.id ?? null, wall };
}
