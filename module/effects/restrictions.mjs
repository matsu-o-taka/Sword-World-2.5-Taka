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
// fails here with a closed error code. Read-path tolerance (unknown/invalid
// stored payloads never throw in the hot paths and are surfaced through the
// GM-visible repair report) is the restriction service's concern and arrives
// with the enforcement tasks.
//
// This file is deliberately minimal: facets + validator only. The query
// service (sw25ActorRestrictions) and the enforcement hooks are the following
// tasks of the same phase and grow here sequentially.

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
 * @type {string[]}
 */
const SW25_RESTRICTION_MOVE_MODES = ["immobile", "limited"];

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
 *   - `note` optional string, echoed when it carries text after trimming.
 *
 * Error codes (closed set):
 *   - "invalid-restriction": the value is not a plain payload object.
 *   - "unknown-facet":       facet missing, not a string or not approved.
 *   - "invalid-mode":        mode missing/unknown on "move", mode present on
 *                            another facet, or a limit present outside the
 *                            limited move combination.
 *   - "invalid-limit":       the limited budget is missing or not a finite
 *                            number > 0.
 *
 * @param {unknown} value The authored payload (plain object expected).
 * @returns {{ok: true, payload: {facet: string, mode?: string,
 *   moveLimitMeters?: number, note?: string}} | {ok: false, code: string}}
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
  const note = trimmedText(value.note);
  if (note !== "") payload.note = note;
  return { ok: true, payload };
}
