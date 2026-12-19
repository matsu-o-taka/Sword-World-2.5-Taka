// Sword World 2.5 - action & movement restriction payload (Phase 5
// enforcement, M06/M07).
//
// The optional `system.restriction` payload of a `sw25Effect` declares one
// activity the affected actor is restricted from while the effect is active
// (docs/superpowers/specs/2026-12-12-phase5-restrictions-enforcement-design.md).
// The field structure lives in module/effects/effect-model.mjs (additive
// optional field, schema stays v1 per DEC-41); THIS module owns the closed
// vocabularies and the semantic WRITE-path validator, following the same
// split the trigger payload uses (schema guarantees shape; the owning module
// guarantees semantics at the EffectService write path).
//
// "Fail loudly" is a WRITE-path contract only: authoring invalid payloads
// fails here with a closed error code. Read-path tolerance is the query
// service's contract below: a malformed stored payload never throws in
// `sw25ActorRestrictions` — that source is skipped and surfaced through
// `sw25RestrictionRepairReport`, following the condition layer's read
// convention (module/effects/conditions.mjs, sw25ConditionIds: unknown data
// is reported for GM review, never reinterpreted, never silently dropped).
//
// The query service grows here on top of the vocabularies; the enforcement
// hooks (cast, attack/feat, movement) are the following tasks of the same
// phase and consume the service's per-facet entries.

/**
 * Approved restriction facets: the activity the payload restricts.
 *   - `spellcast`:  forbidden to cast spells.
 *   - `attack`:     forbidden weapon attacks.
 *   - `act`:        forbidden combat actions (the broad "cannot act" case).
 *   - `move`:       movement restricted (`mode` selects immobile / limited).
 *   - `longCheck` / `feat`: reserved facets of the payload vocabulary,
 *                   consumed only where a real enforcement path exists.
 * The list is frozen: the facet vocabulary is closed and never extended
 * silently.
 * @type {string[]}
 */
export const SW25_RESTRICTION_FACETS = Object.freeze([
  "spellcast", "attack", "act", "move", "longCheck", "feat"
]);

/**
 * Approved movement modes for the `move` facet (module-private: the mode
 * vocabulary only exists inside move payloads).
 *   - `immobile`: hard block — the actor cannot move at all.
 *   - `limited`:  movement allowed up to `moveLimitMeters` per move.
 * Frozen like the facet vocabulary: a closed vocabulary never mutates.
 * @type {ReadonlyArray<string>}
 */
const SW25_RESTRICTION_MOVE_MODES = Object.freeze(["immobile", "limited"]);

/**
 * Severity of a `move` restriction entry, most restrictive last compared:
 * `immobile` (hard block) beats `limited` (budget). A mode outside the
 * vocabulary cannot occur (the validator rejects it) and sorts lowest.
 * @type {Readonly<Record<string, number>>}
 */
const SW25_MOVE_SEVERITY = Object.freeze({ immobile: 2, limited: 1 });

// ── Condition sources (Phase 1 vocabulary) ───────────────────────────────────

import {
  SW25_CONDITION_LABELS,
  SW25_CONDITION_RESTRICTIONS,
  normalizeSw25ConditionId,
  sw25ConditionState
} from "./conditions.mjs";

/**
 * Trim a value that must be a string; non-strings yield "" (the caller
 * decides whether that means "invalid" or "absent").
 * @param {unknown} value
 * @returns {string}
 */
const trimmedText = value => (typeof value === "string" ? value.trim() : "");

/**
 * Validate an authored `system.restriction` payload (WRITE path). The echo is
 * the normalized payload a write path may persist: only approved keys, only
 * validated values, whitespace trimmed. The input object is never mutated.
 *
 * Shape rules:
 *   - `facet` required, one of SW25_RESTRICTION_FACETS.
 *   - `mode` required iff `facet` is "move": "immobile" or "limited".
 *   - `moveLimitMeters` required (finite number > 0) iff `mode` is "limited";
 *     forbidden in every other combination (it is a MOVEMENT budget).
 *   - `spellTag` optional kebab-case school slug (trimmed, lowercase, matched
 *     against `^[a-z0-9]+(?:-[a-z0-9]+)*$`); absent -> not echoed. The tag
 *     scopes a payload to casts whose class-derived school matches; it never
 *     introduces a `mode` outside `move`.
 *   - `note` optional string, echoed when it carries text after trimming.
 *
 * Error codes (closed set):
 *   - "invalid-restriction": the value is not an object with payload
 *                            properties, or `spellTag` is malformed.
 *   - "unknown-facet":       facet missing, not a string or not approved.
 *   - "invalid-mode":        mode missing/unknown on "move", mode present on
 *                            another facet, or a limit present outside the
 *                            limited move combination.
 *   - "invalid-limit":       the limited budget is missing or not a finite
 *                            number > 0.
 *
 * @param {unknown} value The authored payload (object with payload
 *   properties expected; the prototype is not checked).
 * @returns {{ok: true, payload: {facet: string, mode?: string,
 *   moveLimitMeters?: number, spellTag?: string, note?: string}} |
 *   {ok: false, code: string}}
 */
export function validateSw25RestrictionPayload(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, code: "invalid-restriction" };
  }

  const facet = trimmedText(value.facet);
  if (!SW25_RESTRICTION_FACETS.includes(facet)) {
    return { ok: false, code: "unknown-facet" };
  }

  const mode = trimmedText(value.mode);
  if (facet === "move") {
    if (!SW25_RESTRICTION_MOVE_MODES.includes(mode)) {
      return { ok: false, code: "invalid-mode" };
    }
  } else if (mode !== "") {
    // `mode` exists only inside move payloads.
    return { ok: false, code: "invalid-mode" };
  }

  // The limit is part of the payload iff the mode is "limited"; any other
  // presence (including null) is a mode/pairing violation.
  const hasLimit = value.moveLimitMeters !== undefined;
  if (mode === "limited") {
    const limit = value.moveLimitMeters;
    if (typeof limit !== "number" || !Number.isFinite(limit) || limit <= 0) {
      return { ok: false, code: "invalid-limit" };
    }
  } else if (hasLimit) {
    return { ok: false, code: "invalid-mode" };
  }

  const payload = { facet };
  if (mode !== "") payload.mode = mode;
  if (mode === "limited") payload.moveLimitMeters = value.moveLimitMeters;

  // Optional school tag: present values are normalized slugs; absent values
  // are never echoed. `null` is present and therefore malformed on the write
  // path (the read path strips schema-initial nulls before validating).
  if (value.spellTag !== undefined) {
    if (typeof value.spellTag !== "string") {
      return { ok: false, code: "invalid-restriction" };
    }
    const spellTag = value.spellTag.trim().toLowerCase();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(spellTag)) {
      return { ok: false, code: "invalid-restriction" };
    }
    payload.spellTag = spellTag;
  }

  const note = trimmedText(value.note);
  if (note !== "") payload.note = note;
  return { ok: true, payload };
}

// ── Query service (READ path) ────────────────────────────────────────────────
//
// `sw25ActorRestrictions(actor)` answers "what may this actor not do right
// now, and why". It merges two source families into one entry per facet:
//   (a) active conditions, evaluated through sw25ConditionState +
//       SW25_CONDITION_RESTRICTIONS — `cannotAct` fills `spellcast`, `act`
//       AND `attack` (whoever cannot act cannot cast or attack either),
//       `immobile` fills `move {mode:"immobile"}`, and the berserk row's
//       `cannotCastSpells` fills `spellcast` only;
//   (b) each enabled effect's stored `system.restriction` payload, validated
//       with the WRITE-path validator above (an invalid stored payload is
//       SKIPPED — read-path tolerance — and reported through
//       `sw25RestrictionRepairReport`).
//
// Merge rule per facet: the most restrictive source wins (`immobile` beats
// `limited`); at equal severity the FIRST source wins. Conditions are
// evaluated first, in catalog order; payloads follow in effect order. Every
// entry carries a human reason (condition label + " (condition)", or the
// effect's name) and the `sourceId` of the effect the winning source came
// from (null when the condition is known only through a native token
// status). The service is pure: it never mutates the actor, and each call
// returns fresh objects.

/**
 * The actor's effects in iteration order, tolerating every container shape
 * Foundry uses — Map, Array, or Collection with `contents` (same convention
 * as `prepareSw25EffectiveValues`, module/effects/effective-values.mjs).
 * @param {object} actor
 * @returns {Array<object>}
 */
function actorEffectList(actor) {
  const effects = actor?.effects;
  if (effects instanceof Map) return [...effects.values()];
  if (Array.isArray(effects)) return effects;
  if (Array.isArray(effects?.contents)) return effects.contents;
  return [];
}

/**
 * Human reason for a payload-derived entry: the effect's name, falling back
 * to its id (and finally a fixed text) so the notice stays meaningful for
 * unnamed stored effects.
 * @param {object} effect
 * @returns {string}
 */
function effectReason(effect) {
  const name = typeof effect?.name === "string" ? effect.name.trim() : "";
  if (name !== "") return name;
  return effect?.id != null ? `Effect ${effect.id}` : "Unnamed effect";
}

/**
 * The id of the first enabled effect carrying the given condition, for
 * attributing a condition-derived entry to its source document. Conditions
 * known only through a native token status have no effect: null.
 * @param {object} actor
 * @param {string} conditionId
 * @returns {string|null}
 */
function conditionSourceEffectId(actor, conditionId) {
  for (const effect of actorEffectList(actor)) {
    if (!effect || effect.disabled === true) continue;
    if (normalizeSw25ConditionId(effect?.system?.condition) === conditionId) {
      return effect.id ?? null;
    }
  }
  return null;
}

/**
 * Condition-derived candidates, in catalog order (sw25ConditionState returns
 * ids in catalog order; that order decides "first source wins" between
 * conditions of equal severity).
 * @param {object} actor
 * @returns {Array<object>}
 */
function conditionRestrictionCandidates(actor) {
  const candidates = [];
  // Normalize the container to an array before handing the actor to
  // sw25ConditionState: the service owns the container tolerance (Map /
  // Collection `contents`), while the condition reader iterates `effects`
  // directly. Native token statuses pass through untouched.
  const state = sw25ConditionState({ statuses: actor?.statuses, effects: actorEffectList(actor) });
  for (const id of state.ids) {
    const restriction = SW25_CONDITION_RESTRICTIONS[id];
    if (!restriction) continue;
    const reason = `${SW25_CONDITION_LABELS[id] ?? id} (condition)`;
    const sourceId = conditionSourceEffectId(actor, id);
    if (restriction.cannotAct) {
      candidates.push({ facet: "spellcast", reason, sourceId });
      candidates.push({ facet: "act", reason, sourceId });
      candidates.push({ facet: "attack", reason, sourceId });
    }
    if (restriction.immobile) {
      candidates.push({ facet: "move", mode: "immobile", reason, sourceId });
    }
    if (restriction.cannotCastSpells) {
      candidates.push({ facet: "spellcast", reason, sourceId });
    }
  }
  return candidates;
}

/**
 * Foundry v14.370 materializes every missing SchemaField subfield with its
 * declared initial when the document model is built (SchemaField._cleanType
 * cleans each contained field; DataField.clean fills `undefined` with the
 * field's initial — `null` here): a payload stored as the validator's two-key
 * echo (e.g. `{ facet, mode }`) reads back as `{ facet, mode, moveLimitMeters:
 * null, note: null }`. On the READ path those nulls are ABSENT data (the
 * schema initial), never authored values — the write path keeps rejecting
 * authored nulls (fail loudly at write, tolerant at read). Stripping them
 * before validation lets a stored echo revalidate exactly as it was authored,
 * while genuine violations (a numeric limit on the immobile mode, an unknown
 * facet, a limited mode without a usable budget) keep failing.
 * @param {unknown} stored
 * @returns {unknown}
 */
function readStoredRestrictionPayload(stored) {
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) return stored;
  const read = {};
  for (const [key, value] of Object.entries(stored)) {
    if (value === null) continue;
    read[key] = value;
  }
  return read;
}

/**
 * Payload-derived candidates plus the repair report entries for skipped
 * malformed payloads. Absent (`undefined`/`null`) payloads are the ordinary
 * "no restriction" case and are skipped silently; a present but invalid
 * payload never throws and never restricts. A payload carrying a valid
 * `spellTag` is eligible only when `options.spellTag` is a non-blank string
 * strictly equal to it; untagged payloads stay always eligible.
 * @param {object} actor
 * @param {{spellTag?: string|null}} [options]
 * @returns {{candidates: Array<object>, problems: Array<{sourceId: string|null,
 *   problem: string}>}}
 */
function payloadRestrictionSources(actor, options = {}) {
  const candidates = [];
  const problems = [];
  // No sw25Effect subtype filter - deliberate, matches the sw25ConditionIds convention; native effects carry no system.restriction.
  for (const effect of actorEffectList(actor)) {
    if (!effect || effect.disabled === true) continue;
    const stored = effect?.system?.restriction;
    if (stored === undefined || stored === null) continue;
    const validation = validateSw25RestrictionPayload(readStoredRestrictionPayload(stored));
    if (!validation.ok) {
      problems.push({
        sourceId: effect?.id ?? null,
        problem: `Malformed restriction payload (${validation.code})`
      });
      continue;
    }
    const payload = validation.payload;
    if (payload.spellTag !== undefined) {
      const requested = options?.spellTag;
      if (typeof requested !== "string" || requested.trim() === "" || requested !== payload.spellTag) {
        continue;
      }
    }
    candidates.push({
      facet: payload.facet,
      reason: effectReason(effect),
      sourceId: effect?.id ?? null,
      ...(payload.mode !== undefined ? { mode: payload.mode } : {}),
      ...(payload.moveLimitMeters !== undefined ? { moveLimitMeters: payload.moveLimitMeters } : {})
    });
  }
  return { candidates, problems };
}

/**
 * Whether action-restriction enforcement is enabled by the GM setting
 * (Game Rules submenu → Enforce Action Restrictions, default true). When
 * `game` is undefined (headless Node runs without the stub) the fallback is
 * ENABLED, so the pure service is queryable in tests. Any read value other
 * than an explicit `false` counts as enabled (the default).
 * @returns {boolean}
 */
export function sw25ActionRestrictionsEnabled() {
  if (typeof game === "undefined") return true;
  const settings = game?.settings;
  if (!settings || typeof settings.get !== "function") return true;
  // Call get as a METHOD of game.settings: ClientSettings.get asserts `this`
  // via a private method, so a detached reference would throw TypeError on
  // every live read.
  return settings.get("sw25-taka", "enforceActionRestrictions") !== false;
}

/**
 * Query what the actor may not do right now, and why.
 *
 * @param {object} actor - Actor document or plain stub exposing `effects`
 *   (array, Map, or Collection with `contents`).
 * @param {{spellTag?: string|null}} [options] - Optional school tag filter:
 *   tagged stored payloads are eligible only for an equal tag; untagged
 *   payloads and conditions remain always eligible.
 * @returns {Record<string, null | {facet: string, reason: string,
 *   sourceId: string|null, mode?: string, moveLimitMeters?: number}>}
 *   One key per approved facet (SW25_RESTRICTION_FACETS): the active
 *   restriction, or null when the facet is unrestricted. With the
 *   `enforceActionRestrictions` setting OFF every facet is null.
 */
export function sw25ActorRestrictions(actor, options = {}) {
  const result = {};
  for (const facet of SW25_RESTRICTION_FACETS) result[facet] = null;
  if (!sw25ActionRestrictionsEnabled()) return result;

  const { candidates: payloadCandidates } = payloadRestrictionSources(actor, options);
  const candidates = [...conditionRestrictionCandidates(actor), ...payloadCandidates];
  for (const candidate of candidates) {
    const facet = candidate.facet;
    if (!SW25_RESTRICTION_FACETS.includes(facet)) continue;
    const incumbent = result[facet];
    if (facet === "move") {
      const severity = mode => SW25_MOVE_SEVERITY[mode] ?? 0;
      if (!incumbent || severity(candidate.mode) > severity(incumbent.mode)) {
        result[facet] = candidate;
      }
    } else if (!incumbent) {
      result[facet] = candidate;
    }
  }
  return result;
}

/**
 * Repair report for the actor's stored restriction payloads: one entry per
 * enabled effect whose `system.restriction` is present but malformed (the
 * source was skipped by `sw25ActorRestrictions`). Empty when every stored
 * payload is valid — and when the setting is OFF (nothing is enforced, so
 * nothing is reported). GM-visible, following the condition layer's read
 * convention: report for review, never reinterpret.
 *
 * @param {object} actor
 * @returns {Array<{sourceId: string|null, problem: string}>}
 */
export function sw25RestrictionRepairReport(actor) {
  if (!sw25ActionRestrictionsEnabled()) return [];
  return payloadRestrictionSources(actor).problems;
}

// ── Attack & feat decision helper (Phase 5 enforcement, Task 5) ──────────────

/**
 * The single blocking entry for an ATTACK or FEAT attempt, or null when the
 * action may proceed. Thin decision layer over `sw25ActorRestrictions` for
 * the weapon-attack flows and the feat dispatch (Task 5): the mapping is
 *   - facet `attack` blocks BOTH kinds (a forbidden weapon attack is also a
 *     forbidden combat action);
 *   - facet `act` ALSO blocks both kinds (the broad cannotAct case — whoever
 *     cannot act cannot attack or perform feats);
 *   - facet `feat` blocks the FEAT dispatch ONLY (spec §1/§3: an authored
 *     "cannot perform feats" payload is consumed where a real path exists
 *     this phase — the executeFeatAction guard; fix r1);
 *   - facet `spellcast` blocks NEITHER (berserk fights fine — casting is the
 *     cast hook's concern, Task 4);
 *   - `move` / `longCheck` payloads never block here (prone blocks nothing
 *     at all: the condition table gives it no restriction entry).
 * The `enforceActionRestrictions` gate lives inside the query service: with
 * the setting OFF every facet is null, so nothing is ever blocked.
 *
 * When several blocking facets are active at once, the entry reported is the
 * FIRST in the kind's order above — the more general reason wins, matching
 * the condition-first evaluation of the query service (an asleep actor with
 * an additional feat payload reports "Asleep (condition)").
 *
 * An unknown `kind` resolves null (read-path tolerance — a wrong kind never
 * blocks a live table; the two call sites pass the closed literals).
 *
 * @param {object} actor - Actor document or plain stub exposing `effects`.
 * @param {string} kind - The attempted action kind: "attack" or "feat".
 * @returns {null | {facet: string, reason: string, sourceId: string|null,
 *   mode?: string, moveLimitMeters?: number}} The blocking service entry —
 *   for "attack": the `attack` facet, else the broader `act`; for "feat":
 *   `attack`, else `act`, else the `feat` facet — or null. Pure: never
 *   mutates the actor; each call returns fresh objects.
 */
export function sw25CombatActionBlock(actor, kind) {
  if (kind !== "attack" && kind !== "feat") return null;
  const restrictions = sw25ActorRestrictions(actor);
  if (kind === "attack") return restrictions.attack ?? restrictions.act ?? null;
  return restrictions.attack ?? restrictions.act ?? restrictions.feat ?? null;
}
