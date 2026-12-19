// Summon Fairy exemplar service (Phase 7, correction-plan Task 7).
//
// Rule anchors (Core Rulebook II p. 161, Summon Fairy):
//   - Cost MP6 (+ a 5-point mako stone, kept manual by rule decision).
//   - Target Touch; Duration 30 seconds / 3 rounds.
//   - Calls and uses a level-3 fairy (creature/monster level 3).
//   - The summoned fairies are limited to the type currently selected by the
//     caster (the pick dialog is that per-cast selection).
//   - While the summons are in play the caster may not cast Fairy Magic.
//
// Source independence: the exemplar carries RULE facts and constant names
// only. Creature content is discovered at runtime from ANY compatible local
// Foundry Actor compendium through the shared resolver
// (module/content/local-compendia.mjs). No package, collection id, pack name
// or fixed compendium UUID is required or recorded. A compatible document's
// classification is read from the real document data (`type === "monster"`,
// creature level 3, `system.monsterType` fairy/fairies - singular/plural and
// case/whitespace tolerant, exact token match so pack labels or creature
// names can never stand in for a classification).
//
// Pure, env-injectable module: all Foundry globals are optional and used only
// lazily as fallbacks when called outside a headless test.

import { canonicalSpellName } from "../rules/spell-data.mjs";
import { resolveSw25CasterAnchor } from "../rules/spell-effects.mjs";
import {
  applySw25Effect,
  removeSw25Effect,
  sw25WriteSw25EffectLinked
} from "../effects/effect-service.mjs";
import {
  registerSw25EntityOperationHandler,
  requestSw25EntityOperation
} from "./entity-relay.mjs";
import {
  SW25_ACTOR_SEARCH_INDEX_FIELDS,
  sw25FindLocalActorCandidates,
  sw25ResolveLocalDocument
} from "../content/local-compendia.mjs";

/** Exemplar rule facts (never a pack address). Frozen. */
export const SW25_SUMMON_FAIRY = Object.freeze({
  spellName: "Summon Fairy",
  creatureLevel: 3,
  durationRounds: 3,
  forbiddenSpellTag: "fairy-magic",
  restrictionNote: "Summon Fairy — the caster may not cast any Fairy Magic (CR II p. 161)"
});

/** Combatant flag carrying the summon's Side Initiative side (Task 8). */
export const SW25_SUMMON_SIDE_FLAG = "summonSide";

/** Combatant flag carrying the owning summon effect's id (Task 8 cleanup). */
export const SW25_SUMMON_EFFECT_FLAG = "summonEffectId";

/** Normalized creature classifications accepted for this exemplar (exact token match). */
export const SW25_SUMMON_FAIRY_CLASSIFICATIONS = Object.freeze(["fairy", "fairies"]);

/** Normalized classification key (trimmed, case-folded, internal spaces collapsed). */
function normalizedClassification(value) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Strictly normalizes the creature level. Numeric values and numeric strings
 * are accepted only when finite integers; missing/malformed values never match.
 * @param {unknown} value
 * @returns {number|null}
 */
function normalizedCreatureLevel(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) && Number.isInteger(value) ? value : null;
  }
  if (typeof value === "string") {
    const text = value.trim();
    if (text === "") return null;
    // Reject partial parses ("3abc"), exponents or blanks; integers only.
    if (!/^[+-]?\d+$/.test(text)) return null;
    const parsed = Number(text);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Whether a document entry is a compatible level-3 fairy monster:
 *   - document Actor type is `monster` (never character/npc/fellow);
 *   - creature level equals 3;
 *   - `system.monsterType` is Fairy/Fairies (trimmed, case-folded exact token).
 * Pack names/labels/creature names are never consulted.
 * @param {unknown} entry
 * @returns {boolean}
 */
export function sw25IsSummonFairyCreature(entry) {
  if (!entry || typeof entry !== "object") return false;
  try {
    if (entry.type !== "monster") return false;
    const system = entry.system;
    if (!system || typeof system !== "object") return false;
    const level = normalizedCreatureLevel(system.level);
    if (level !== SW25_SUMMON_FAIRY.creatureLevel) return false;
    return SW25_SUMMON_FAIRY_CLASSIFICATIONS.includes(normalizedClassification(system.monsterType));
  } catch {
    return false;
  }
}

/**
 * Whether a spell name identifies Summon Fairy (canonical name compare; leading
 * authoring markers, surrounding whitespace and case are tolerated).
 * @param {unknown} name
 * @returns {boolean}
 */
export function sw25SummonFairyCastForSpell(name) {
  if (typeof name !== "string") return false;
  const canonical = canonicalSpellName(name).name.trim().toLowerCase();
  return canonical === SW25_SUMMON_FAIRY.spellName.toLowerCase();
}

/**
 * Discovers compatible level-3 fairy Actors in every accessible local
 * compendium through the shared resolver. Priority is per document (preferred
 * package first when present, deterministic ordering otherwise). Missing packs
 * or content degrade to an empty array without throwing.
 * @param {object} [env] { packs?, user?, modules?, fromUuid?, diagnostics? }
 * @returns {Promise<Array<object>>} resolver candidate descriptors
 */
export async function sw25SummonFairyCandidates(env = {}) {
  return sw25FindLocalActorCandidates({
    accept: entry => sw25IsSummonFairyCreature(entry),
    env: env ?? {},
    indexFields: SW25_ACTOR_SEARCH_INDEX_FIELDS
  });
}

function warn(env, message) {
  if (typeof env?.notice === "function") {
    try {
      env.notice(message);
      return;
    } catch {
      // fall through to the default notice channel
    }
  }
  const ui = globalThis.ui;
  if (typeof ui?.notifications?.warn === "function") {
    try {
      ui.notifications.warn(message);
      return;
    } catch {
      // fall through to console
    }
  }
  console.warn(message);
}

function htmlEscape(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function readSelectedFairy(event, button) {
  const form = button?.form ?? event?.target?.form ?? null;
  const elements = form?.elements ?? null;
  let field = null;
  try {
    field = elements?.fairy ?? (typeof elements?.namedItem === "function" ? elements.namedItem("fairy") : null);
  } catch {
    field = null;
  }
  let value = field?.value;
  if (typeof value !== "string" && typeof form?.querySelector === "function") {
    try {
      value = form.querySelector('input[name="fairy"]:checked')?.value;
    } catch {
      // headless/malformed DOM
    }
  }
  return typeof value === "string" ? value : null;
}

/**
 * Presents the cast-time pick dialog listing all compatible level-3 fairy
 * candidates. Returns the chosen candidate UUID, or null on cancel/dismissal
 * or when DialogV2 is unavailable (a notice is posted; never a silent
 * first-pick and never a fabricated compendium path).
 * @param {{spell: object, candidates: Array<{uuid: string, name: string}>}} request
 * @param {object} [env] { dialog?, notice? }
 * @returns {Promise<string|null>}
 */
export async function sw25SelectFairyDialog({ spell, candidates } = {}, env = {}) {
  const list = Array.isArray(candidates) ? candidates.filter(c => c && typeof c.uuid === "string") : [];
  const Dialog = env?.dialog ?? globalThis.foundry?.applications?.api?.DialogV2 ?? null;
  if (typeof Dialog?.wait !== "function") {
    warn(env, "Summon Fairy: no dialog is available to choose the level-3 fairy; prepare the sum manually or enable the picker.");
    return null;
  }

  const rows = list.map((candidate, index) => `
    <label class="sw25-summon-fairy-option">
      <input type="radio" name="fairy" value="${index}"${index === 0 ? " checked" : ""}>
      <span>${htmlEscape(candidate.name)}</span>
    </label>`).join("");
  const title = typeof spell?.name === "string" && spell.name.trim() !== ""
    ? `${spell.name} — choose the level-3 fairy`
    : "Summon Fairy — choose the level-3 fairy";

  let answer;
  try {
    answer = await Dialog.wait({
      window: { title },
      modal: true,
      rejectClose: false,
      content: `<form class="sw25-summon-fairy-pick"><p>Choose which compatible level-3 fairy monster to summon:</p>${rows}</form>`,
      buttons: [
        {
          action: "summon",
          label: "Summon Fairy",
          default: true,
          callback: (event, button) => readSelectedFairy(event, button)
        },
        {
          action: "cancel",
          label: "Cancel",
          callback: () => null
        }
      ]
    });
  } catch {
    // A dismissed/rejected close is a cancellation, never a cast error.
    return null;
  }

  if (typeof answer !== "string" || !/^\d+$/.test(answer)) return null;
  const index = Number(answer);
  if (!Number.isInteger(index) || index < 0 || index >= list.length) return null;
  return list[index].uuid;
}

/**
 * Pre-cost Summon Fairy declaration. Non-Summon-Fairy spells return `{}`.
 * For Summon Fairy it discovers compatible local content and opens the pick
 * dialog BEFORE any MP deduction:
 *   - no compatible candidate -> one informative notice + `{ cancelled: true }`;
 *   - dialog cancelled / unavailable / stale selection -> `{ cancelled: true }`;
 *   - valid choice -> `{ sourceUuid, name }` (a transient local reference used
 *     only to import an independent world Actor).
 * @param {{spell: object, dialogs?: object, env?: object}} request
 * @returns {Promise<{cancelled?: true, sourceUuid?: string, name?: string}>}
 */
export async function sw25DeclareSummonFairy({ spell, dialogs = {}, env = {} } = {}) {
  if (!sw25SummonFairyCastForSpell(spell?.name)) return {};
  const scope = env ?? {};
  const candidates = await sw25SummonFairyCandidates(scope);
  if (candidates.length === 0) {
    warn(
      scope,
      "Summon Fairy: no compatible level-3 fairy monster is available in any local compendium; the cast is cancelled before spending MP."
    );
    return { cancelled: true };
  }

  let selected;
  const picker = typeof dialogs?.selectFairy === "function" ? dialogs.selectFairy : sw25SelectFairyDialog;
  try {
    selected = await picker({ spell, candidates }, scope);
  } catch {
    warn(scope, "Summon Fairy: the fairy pick was dismissed; the cast is cancelled before spending MP.");
    return { cancelled: true };
  }
  if (selected === null || selected === undefined) return { cancelled: true };

  const candidate = candidates.find(c => c && c.uuid === selected);
  if (!candidate) {
    warn(scope, "Summon Fairy: the chosen fairy is no longer available in its local compendium; the cast is cancelled before spending MP.");
    return { cancelled: true };
  }
  return { sourceUuid: candidate.uuid, name: candidate.name };
}

function cloneData(data) {
  try {
    return structuredClone(data);
  } catch {
    try {
      return JSON.parse(JSON.stringify(data));
    } catch {
      return { ...data };
    }
  }
}

function defaultCreateActor(data) {
  const ActorClass = globalThis.Actor ?? globalThis.foundry?.documents?.Actor ?? null;
  if (typeof ActorClass?.create !== "function") return null;
  return ActorClass.create(data);
}

function tokenCenter(casterToken, scene) {
  const center = casterToken?.center;
  if (center && Number.isFinite(Number(center.x)) && Number.isFinite(Number(center.y))) {
    return { x: Number(center.x), y: Number(center.y) };
  }
  const x = Number(casterToken?.x);
  const y = Number(casterToken?.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const gridSize = Number(scene?.grid?.size) > 0 ? Number(scene.grid.size) : 100;
  const width = Number.isFinite(Number(casterToken?.width)) ? Number(casterToken.width) : 1;
  const height = Number.isFinite(Number(casterToken?.height)) ? Number(casterToken.height) : 1;
  return { x: x + (width * gridSize) / 2, y: y + (height * gridSize) / 2 };
}

async function rollbackActor(actor) {
  try {
    if (actor && typeof actor.delete === "function") await actor.delete();
  } catch {
    // Best-effort rollback; never masks the primary failure.
  }
}

/**
 * Imports one chosen local Actor into the world as an independent Actor and
 * places its linked Token at the caster token's center.
 *   - resolves the source UUID through the shared tolerant resolver;
 *   - strips compendium-only `_id`/`folder`, keeps the statblock name and
 *     `sourceUrl`, records `flags.core.sourceId` provenance (no pack id);
 *   - grants OWNER (3) to the caster user while preserving existing ownership
 *     entries;
 *   - linked Token with `actorLink: true`;
 *   - rolls the Actor back when scene/token creation fails (never leaves a
 *     partial summon) and informs on any failure.
 * @param {{sourceUuid: string, casterUserId?: string|null,
 *   scene?: object|null, casterToken?: object|null}} request
 * @param {object} [env] { fromUuid?, createActor?, createToken?, notice?, diagnostics? }
 * @returns {Promise<{actor: object, token: object}|null>}
 */
export async function sw25CreateSummonedFairy({ sourceUuid, casterUserId = null, scene = null, casterToken = null } = {}, env = {}) {
  const scope = env ?? {};
  const source = await sw25ResolveLocalDocument({ uuid: sourceUuid, documentName: "Actor", env: scope });
  if (!source) {
    warn(scope, "Summon Fairy: the selected fairy is no longer available in its local compendium; nothing was summoned.");
    return null;
  }

  let raw;
  try {
    raw = typeof source.toObject === "function" ? source.toObject() : { ...source };
    if (!raw || typeof raw !== "object") throw new Error("empty source data");
  } catch {
    warn(scope, "Summon Fairy: the selected fairy could not be read; nothing was summoned.");
    return null;
  }
  const data = cloneData(raw);
  delete data._id;
  delete data.folder;
  const flags = data.flags && typeof data.flags === "object" ? data.flags : {};
  const coreFlags = flags.core && typeof flags.core === "object" ? flags.core : {};
  data.flags = { ...flags, core: { ...coreFlags, sourceId: sourceUuid } };

  const creator = typeof scope.createActor === "function" ? scope.createActor : defaultCreateActor;
  let actor;
  try {
    actor = await creator(data);
  } catch {
    actor = null;
  }
  if (!actor) {
    warn(scope, "Summon Fairy: the fairy Actor could not be created in this world; nothing was summoned.");
    return null;
  }

  if (casterUserId) {
    try {
      const ownerLevel = globalThis.CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;
      const nextOwnership = { ...(actor.ownership ?? {}), [casterUserId]: ownerLevel };
      if (typeof actor.update !== "function") throw new Error("Actor cannot update ownership");
      await actor.update({ ownership: nextOwnership });
    } catch {
      await rollbackActor(actor);
      warn(scope, "Summon Fairy: the fairy ownership could not be assigned to the caster; the summon was rolled back.");
      return null;
    }
  }

  if (!scene || !casterToken) {
    await rollbackActor(actor);
    warn(scope, "Summon Fairy: the caster's token is not on a scene; the summon was rolled back.");
    return null;
  }
  const center = tokenCenter(casterToken, scene);
  if (!center) {
    await rollbackActor(actor);
    warn(scope, "Summon Fairy: the caster token position could not be determined; the summon was rolled back.");
    return null;
  }

  const payload = [{ actorId: actor.id, name: actor.name, x: center.x, y: center.y, actorLink: true }];
  const tokenCreator = typeof scope.createToken === "function"
    ? scope.createToken
    : (targetScene, docs) => targetScene.createEmbeddedDocuments("Token", docs);
  let createdTokens;
  try {
    createdTokens = await tokenCreator(scene, payload);
  } catch {
    createdTokens = [];
  }
  const token = Array.isArray(createdTokens) ? createdTokens[0] : createdTokens?.contents?.[0] ?? null;
  if (!token) {
    await rollbackActor(actor);
    warn(scope, "Summon Fairy: the fairy Token could not be placed on the scene; the summon was rolled back.");
    return null;
  }
  return { actor, token };
}

/**
 * EffectService application payload for the summoned fairy's owning effect.
 * The stored restriction uses the corrected Phase 7 tag contract:
 * `{ facet: "spellcast", spellTag: "fairy-magic", note }` with NO `mode`.
 * Duration: counted rounds with the caster's combat anchor; out of combat the
 * manual seconds identity (3 rounds x 10 s = 30 s) with no invented counters
 * and no anchor.
 * @param {{spell?: object|null, caster?: object|null, successValue?: number,
 *   successValueSource?: string|null, anchor?: object|null, castId?: string|null}} request
 * @returns {object}
 */
export function sw25SummonFairyApplication({
  spell = null,
  caster = null,
  successValue,
  successValueSource = null,
  anchor = null,
  castId = null
} = {}) {
  const hasAnchor = anchor !== null && anchor !== undefined;
  const rounds = SW25_SUMMON_FAIRY.durationRounds;
  const application = {
    family: SW25_SUMMON_FAIRY.spellName,
    rank: 0,
    cast: { successValue },
    successValueSource,
    castId,
    casterUUID: caster?.uuid ?? null,
    isMagical: true,
    origin: spell?.uuid ?? null,
    restriction: {
      facet: "spellcast",
      spellTag: SW25_SUMMON_FAIRY.forbiddenSpellTag,
      note: SW25_SUMMON_FAIRY.restrictionNote
    }
  };
  if (hasAnchor) {
    application.durationScale = "rounds";
    application.initialDuration = rounds;
    application.remainingDuration = rounds;
    application.durationAnchor = anchor;
  } else {
    application.durationScale = "other";
    application.initialDuration = null;
    application.remainingDuration = null;
    application.sourceDuration = { unit: "seconds", amount: rounds * 10 };
  }
  return application;
}

// �� GM execution + cast dispatch (Phase 7 Task 7) ���������������������������

async function rollbackSummon(created) {
  if (!created) return;
  try {
    if (created.token && typeof created.token.delete === "function") await created.token.delete();
  } catch {
    // Best-effort rollback; never masks the primary failure.
  }
  await rollbackActor(created.actor);
}

/**
 * The GM-side executor for a declared Summon Fairy (the relay's
 * "summon-fairy" handler): resolves the caster + caster token + scene,
 * imports the summon through the Task 5 service, applies the owning effect
 * through the EffectService (the DEC-36 authorized write), finds the created
 * effect document, links the created Token + Actor UUIDs through the
 * service-owned linked write and rolls EVERYTHING back on any failure.
 * Out-of-combat casts carry no anchor: the effect uses the manual seconds
 * identity (3 rounds x 10 s), exactly like every other generic-flow effect.
 *
 * @param {{casterUuid: string, casterTokenUuid: string|null, sourceUuid: string,
 *   spellUuid?: string|null, successValue: number, successValueSource?: string|null,
 *   castId?: string|null}} request
 * @param {{requesterId?: string|null, notify?: boolean}} [options]
 * @param {object} [env] { fromUuid?, createSummonedFairy?, applyEffect?,
 *   removeEffect?, writeLinked?, anchor?, notice? }
 * @returns {Promise<{ok: boolean, code?: string, effectId?: string,
 *   effectUuid?: string|null, actorId?: string, actorUuid?: string|null,
 *   tokenId?: string, tokenUuid?: string|null, error?: string}>}
 */
export async function sw25ExecuteSummonFairy(request, { requesterId = null, notify = false } = {}, env = {}) {
  const scope = env ?? {};
  const fromUuid = typeof scope.fromUuid === "function"
    ? scope.fromUuid
    : (typeof foundry !== "undefined" ? foundry?.utils?.fromUuid ?? null : null);
  const resolve = async uuid => {
    if (typeof fromUuid !== "function") return null;
    try {
      return await fromUuid(uuid);
    } catch {
      return null;
    }
  };

  const caster = request?.casterUuid ? await resolve(request.casterUuid) : null;
  const casterToken = request?.casterTokenUuid ? await resolve(request.casterTokenUuid) : null;
  const scene = casterToken?.parent ?? casterToken?.scene ?? null;
  if (!caster || !casterToken || !scene) {
    warn(scope, "Summon Fairy needs the caster's token on the active scene.");
    return { ok: false, code: "no-context" };
  }

  // The requesting PLAYER becomes the summon Actor's OWNER (the GM does not
  // need a grant - the GM owns everything already).
  const requesterIsPlayer = Boolean(requesterId)
    && globalThis.game?.users?.get?.(requesterId)?.isGM !== true;
  const casterUserId = requesterIsPlayer ? requesterId : null;

  const createSummonedFairy = typeof scope.createSummonedFairy === "function"
    ? scope.createSummonedFairy
    : sw25CreateSummonedFairy;
  const created = await createSummonedFairy(
    { sourceUuid: request.sourceUuid, casterUserId, scene, casterToken },
    scope
  );
  if (!created || !created.actor || !created.token) {
    return { ok: false, code: "create-failed" };
  }

  // Casting-spell provenance is best-effort: a stale spell UUID never
  // prevents the summon from being applied (origin falls back to null).
  const spell = request.spellUuid ? await resolve(request.spellUuid) : null;
  const anchor = scope.anchor !== undefined
    ? scope.anchor
    : resolveSw25CasterAnchor(caster.uuid);
  const application = sw25SummonFairyApplication({
    spell,
    caster,
    successValue: request.successValue,
    successValueSource: request.successValueSource ?? null,
    anchor,
    castId: request.castId ?? null
  });

  const applyEffect = typeof scope.applyEffect === "function" ? scope.applyEffect : applySw25Effect;
  let applied;
  try {
    applied = await applyEffect(caster, application);
  } catch (error) {
    applied = { ok: false, code: "apply-failed", error: String(error?.message ?? error) };
  }
  if (!applied?.ok) {
    await rollbackSummon(created);
    warn(scope, `Summon Fairy: the summon effect could not be applied (${applied?.code ?? "apply-failed"}); the summon was rolled back.`);
    return { ok: false, code: applied?.code ?? "apply-failed" };
  }

  const effect = [...(caster.effects ?? [])].find(entry =>
    entry?.id === applied.effectId && entry?.type === "sw25Effect") ?? null;
  if (!effect) {
    const removeEffect = typeof scope.removeEffect === "function" ? scope.removeEffect : removeSw25Effect;
    try {
      await removeEffect(caster, applied.effectId);
    } catch {
      // Best-effort: the effect document already vanished from the caster.
    }
    await rollbackSummon(created);
    warn(scope, "Summon Fairy: the applied effect could not be found on the caster; the summon was rolled back.");
    return { ok: false, code: "effect-missing" };
  }

  const writeLinked = typeof scope.writeLinked === "function" ? scope.writeLinked : sw25WriteSw25EffectLinked;
  await writeLinked(effect, current => ({
    ...(current ?? {}),
    walls: Array.isArray(current?.walls) ? current.walls : [],
    regions: Array.isArray(current?.regions) ? current.regions : [],
    tokens: [...(Array.isArray(current?.tokens) ? current.tokens : []), created.token.uuid],
    actors: [...(Array.isArray(current?.actors) ? current.actors : []), created.actor.uuid]
  }));

  // Side Initiative join (Task 8): the summon fights on the caster's side.
  // A combatant failure never rolls back the summon - warn only (the summon
  // itself is already in place; the side join is bookkeeping).
  try {
    await sw25CreateSummonCombatant(
      { actor: created.actor, token: created.token, caster, scene, effectId: effect.id },
      scope
    );
  } catch (error) {
    warn(scope, `Summon Fairy: the summon could not join the caster's side (${error?.message ?? error}).`);
  }

  return {
    ok: true,
    effectId: applied.effectId,
    effectUuid: effect.uuid ?? null,
    actorId: created.actor.id,
    actorUuid: created.actor.uuid ?? null,
    tokenId: created.token.id,
    tokenUuid: created.token.uuid ?? null
  };
}

// Module-load registration: the relay's "summon-fairy" operation executes
// through this service (idempotent - the registry is a Map assignment).
registerSw25EntityOperationHandler("summon-fairy", sw25ExecuteSummonFairy);

/**
 * The Side Initiative side a summon belongs to: the CASTER's side (a
 * character caster -> "players", anything else -> "monsters"; CR II p. 161
 * "the summoned fairy acts on the caster's command" - automated as side
 * membership, human decision 2026-12-19).
 * @param {object|null} caster
 * @returns {"players"|"monsters"}
 */
export function sw25SummonSideForCaster(caster) {
  return caster?.type === "character" ? "players" : "monsters";
}

/**
 * Join the summon to the caster's side: one Combatant embedded in the active
 * combat, flagged with the summon side (read by `sw25CombatantSide`) and the
 * owning effect id (read by the Task 8 combatant cleanup). Initiative numbers
 * are irrelevant; the monster fixed-initiative hook keeps its own condition.
 * Tolerant: no combat, a failed or empty creation resolve null with one
 * notice - never a throw, never a summon rollback (the summon itself is
 * already in place; the side join is advisory bookkeeping).
 *
 * @param {{actor: object, token: object, caster: object|null, scene?: object|null,
 *   effectId: string}} request
 * @param {object} [env] { combat?, createCombatant?, notice? }
 * @returns {Promise<object|null>} The created Combatant, or null.
 */
export async function sw25CreateSummonCombatant({ actor, token, caster, scene = null, effectId } = {}, env = {}) {
  const combat = env?.combat ?? globalThis.game?.combat ?? null;
  if (!combat || typeof combat.createEmbeddedDocuments !== "function") return null;
  const payload = [{
    actorId: actor?.id ?? null,
    tokenId: token?.id ?? null,
    sceneId: scene?.id ?? token?.parent?.id ?? null,
    flags: {
      "sw25-taka": {
        [SW25_SUMMON_SIDE_FLAG]: sw25SummonSideForCaster(caster),
        [SW25_SUMMON_EFFECT_FLAG]: effectId ?? null
      }
    }
  }];
  const create = typeof env?.createCombatant === "function"
    ? (target, docs) => env.createCombatant(target, docs)
    : (target, docs) => target.createEmbeddedDocuments("Combatant", docs);
  try {
    const created = await create(combat, payload);
    const combatant = Array.isArray(created) ? created[0] : created?.contents?.[0] ?? null;
    if (combatant) return combatant;
  } catch (error) {
    warn(env, `Summon Fairy: the summon could not join the caster's side (${error?.message ?? error}).`);
    return null;
  }
  warn(env, "Summon Fairy: the summon could not join the caster's side (no combatant was created).");
  return null;
}

/**
 * The cast-flow entry (Task 9 wiring): requires the pre-cost declaration,
 * builds the relay request from the casting context and transports it (GM
 * clients execute locally; players need the connected GM). One notice on a
 * failed transport, then the relay result verbatim - never a throw for data
 * conditions, never a partial local fallback.
 *
 * @param {{actor: object, spell: object|null, scene?: object|null,
 *   casterToken?: object|null, successValue: number,
 *   successValueSource?: string|null, castId?: string|null,
 *   summonDeclaration?: {sourceUuid: string, name?: string}|null}} context
 * @param {object} [env] { applySummon?, notice? }
 * @returns {Promise<{ok: boolean, code?: string, ...}>}
 */
export async function sw25DispatchSummonFairy(context, env = {}) {
  const scope = env ?? {};
  const declaration = context?.summonDeclaration;
  if (!declaration || typeof declaration.sourceUuid !== "string" || declaration.sourceUuid === "") {
    warn(scope, "Summon Fairy: no fairy was declared for this cast; the summon was not created.");
    return { ok: false, code: "no-declaration" };
  }
  const request = {
    casterUuid: context.actor?.uuid ?? null,
    casterTokenUuid: context.casterToken?.uuid ?? null,
    sourceUuid: declaration.sourceUuid,
    spellUuid: context.spell?.uuid ?? null,
    successValue: context.successValue,
    successValueSource: context.successValueSource ?? null,
    castId: context.castId ?? null
  };
  const transport = typeof scope.applySummon === "function"
    ? scope.applySummon
    : (requestPayload, options) => requestSw25EntityOperation("summon-fairy", requestPayload, options);
  let result;
  try {
    result = await transport(request, { notify: false });
  } catch (error) {
    result = { ok: false, code: "relay-failed", error: String(error?.message ?? error) };
  }
  if (!result?.ok) {
    const reason = result?.code === "no-gm"
      ? "No GM is connected; the summon could not be created."
      : `Summon Fairy: the summon could not be created (${result?.code ?? "unknown"}).`;
    warn(scope, reason);
  }
  return result ?? { ok: false, code: "relay-failed" };
}
