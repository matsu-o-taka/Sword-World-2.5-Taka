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
