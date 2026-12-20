// Sword World 2.5 - GM-authoritative cancellation service (E5-1).
//
// This module orchestrates ONE cancellation: it revalidates the persisted
// effect's eligibility, repeats the strict Success Value comparison and, only
// if the attempt wins, removes every required representation through
// EffectService (`removeSw25Effect`, the sole write path under DEC-36).
//
// It deliberately knows nothing about the relay: a player's request travels
// through module/effects/effect-relay.mjs, which authenticates the caster and
// then calls this service on the GM client. The service keeps its own `not-gm`
// gate as defense in depth.
//
// Success Value precedence (CR I p. 167): the value RECORDED on the effect is
// the only automatic authority. When it was never recorded, the value is
// determined AGAIN at cancellation time by the GM (this service only ever runs
// on the GM client — player requests arrive through the relay) via the
// injected `recoverSuccessValue` dialog; a cancelling player never proposes
// it, and it can never replace a valid recorded value. With no recovery the
// attempt is rejected with `missing-success-value` — an unrecorded SV is never
// treated as 0.

import {
  SW25_CANCELLATION_MECHANISMS,
  collectCancellationCandidates,
  collectCancellationRemovalGroup,
  isSharedSpaceEffect,
  resolveCancellationAttempt
} from "./effect-cancellation.mjs";
import { removeSw25Effect } from "./effect-service.mjs";
import { effectInstantX } from "../rules/spell-effects.mjs";
import { resolveSw25BaseActor, sw25ActorFromToken } from "../rules/actor-identity.mjs";
import { SW25_SPELL_EFFECT_TYPES } from "../rules/spell-mechanics-catalog.mjs";

/**
 * Every Actor that may hold a representation of the declared effect. Only
 * used for a `/Space` casting, which is ONE effect across all characters —
 * including representations on unlinked token Actors (not members of
 * `game.actors`). Deduplicated by UUID so one document is removed once.
 * @param {object|null} target - Declared target actor.
 * @returns {object[]}
 */
function cancellationRemovalOwners(target) {
  const owners = new Map();
  const candidates = [
    ...(game?.actors ?? []),
    ...(canvas?.tokens?.placeables ?? []).map(token => sw25ActorFromToken(token)),
    resolveSw25BaseActor(target)
  ];
  for (const actor of candidates) {
    if (!actor) continue;
    const key = actor.uuid ?? actor.id ?? actor;
    if (!owners.has(key)) owners.set(key, actor);
  }
  return [...owners.values()];
}

/**
 * Default GM-side recovery of an unrecorded Success Value (CR I p. 167: the
 * value "must be re-rolled" — only the GM knows or adjudicates the original
 * casting's Magic Power and class, so the prompt appears on the GM client and
 * never in the cancelling player's flow). Cancelling, a blank or an invalid
 * answer yields `null`; the value is never silently replaced by 0.
 * @param {object} input
 * @param {object} input.actor - Effect-owning Actor.
 * @param {object} input.effect - The declared effect document.
 * @param {"dispel"|"wordbreak"} input.mechanism - Cancellation mechanism.
 * @returns {Promise<number|null>}
 */
async function defaultRecoverCancellationSuccessValue({ effect, mechanism }) {
  const DialogV2 = foundry?.applications?.api?.DialogV2;
  if (typeof DialogV2?.wait !== "function") return null;
  const escape = value => String(value ?? "");
  const label = mechanism === "dispel" ? "Dispel Magic" : "Wordbreak";
  return DialogV2.wait({
    window: { title: `${label} — Success Value not recorded` },
    modal: true,
    content: `<p>The original Success Value of <strong>${escape(effect?.name ?? "Effect")}</strong> was not recorded. Determine it again (CR I p. 167) and enter the result. Without a value, nothing is removed.</p><p><label>Re-determined Success Value <input type="number" name="successValue" min="0" step="1"></label></p>`,
    buttons: [
      {
        action: "submit",
        label: "Use this Success Value",
        callback: (_event, button) => {
          const raw = button?.form?.elements?.successValue?.value;
          // Number("") is 0, but a blank input means the original SV was not
          // re-determined. Only an explicitly supplied non-negative integer
          // may authorize the comparison.
          if (raw === null || raw === undefined || String(raw).trim() === "") return null;
          const value = Number(raw);
          return Number.isInteger(value) && value >= 0 ? value : null;
        }
      },
      { action: "none", label: "Do not cancel", callback: () => null }
    ]
  });
}

/**
 * Cancel one effect with GM authority.
 *
 * @param {object} actor - Effect-owning Actor.
 * @param {object} payload
 * @param {string} payload.effectId - Declared effect id.
 * @param {"dispel"|"wordbreak"} payload.mechanism - Cancellation mechanism.
 * @param {number} payload.attemptSuccessValue - Canceller's Success Value.
 * @param {boolean} payload.automaticSuccess - Natural double 6 (required).
 * @param {object} [options]
 * @param {boolean} [options.notify] - Notify this client of the outcome.
 * @param {boolean} [options.includeGmOnly] - Include `gmOnly` effects (GM UI).
 * @param {Function} [options.remove] - Removal writer (tests inject a double).
 * @param {Function} [options.recoverSuccessValue] - GM-side recovery of an
 *   unrecorded passive SV, `async ({ actor, effect, mechanism }) => number|null`
 *   (default: the GM DialogV2 dialog; tests inject a double).
 * @returns {Promise<{ok: boolean, code: string, reason?: string, error?: string,
 *   effectId?: string, effectSuccessValue?: number,
 *   removedCount?: number, failedCount?: number}>}
 */
export async function cancelSw25Effect(
  actor,
  payload = {},
  { notify = false, includeGmOnly = false, remove = removeSw25Effect, recoverSuccessValue = defaultRecoverCancellationSuccessValue } = {}
) {
  if (game?.user?.isGM !== true) {
    return { ok: false, code: "not-gm", error: "Cancellation requires GM authority." };
  }
  if (!SW25_CANCELLATION_MECHANISMS.includes(payload.mechanism)) {
    return { ok: false, code: "invalid-mechanism", error: `Unknown cancellation mechanism "${String(payload.mechanism)}".` };
  }
  if (!Number.isInteger(payload.attemptSuccessValue) || payload.attemptSuccessValue < 0) {
    return { ok: false, code: "invalid-request", error: "attemptSuccessValue must be a non-negative integer." };
  }
  if (typeof payload.automaticSuccess !== "boolean") {
    return { ok: false, code: "invalid-request", error: "automaticSuccess is required and must be a boolean." };
  }

  // Phase 8 (M13): a removal request must name the spell's removable types
  // (the closed Phase 0 vocabulary) and may carry a no-roll threshold (CR I
  // p. 294 precedent). Unknown fields never reach the comparison.
  const removalOptions = {};
  if (payload.mechanism === "removal") {
    const requested = Array.isArray(payload.removalTypes)
      ? [...new Set(payload.removalTypes
        .map(type => String(type ?? "").trim().toLowerCase())
        .filter(type => type !== ""))]
      : null;
    if (!requested || requested.length === 0 || requested.some(type => !SW25_SPELL_EFFECT_TYPES.includes(type))) {
      return { ok: false, code: "invalid-request", error: "mechanism \"removal\" requires removalTypes: a non-empty array of approved effect types." };
    }
    removalOptions.removalTypes = requested;
    if (payload.maxSuccessValue !== undefined && payload.maxSuccessValue !== null) {
      if (!Number.isInteger(payload.maxSuccessValue) || payload.maxSuccessValue < 0) {
        return { ok: false, code: "invalid-request", error: "maxSuccessValue must be a non-negative integer." };
      }
      removalOptions.maxSuccessValue = payload.maxSuccessValue;
    }
  }

  const effect = [...(actor?.effects ?? [])].find(candidate => candidate?.id === payload.effectId);
  if (!effect) {
    return { ok: false, code: "no-effect", error: "No effect with that id exists on the actor." };
  }

  const candidate = collectCancellationCandidates(actor, payload.mechanism, effectInstantX, { includeGmOnly, ...removalOptions })
    .find(entry => entry.effect?.id === effect.id);
  if (!candidate) {
    // The effect exists but was excluded from the candidate list: either it is
    // not a system effect or it is `gmOnly` and the caller may not see it.
    return { ok: false, code: "not-eligible", error: "The effect is not eligible for cancellation." };
  }
  if (!candidate.eligibility.eligible) {
    return { ok: false, code: "not-eligible", error: candidate.eligibility.reasons.join(" ") };
  }

  let attempt = resolveCancellationAttempt({
    mechanism: payload.mechanism,
    attemptSuccessValue: payload.attemptSuccessValue,
    system: effect.system,
    automaticSuccess: payload.automaticSuccess,
    instantX: effectInstantX(effect),
    ...removalOptions
  });

  // CR I p. 167 fallback: an unrecorded original SV is determined AGAIN at
  // cancellation time — on the GM client, through the injected recovery. The
  // requester never transports a value, so nobody proposes their own SV.
  if (attempt.needsSuccessValue) {
    const recovered = await recoverSuccessValue({ actor, effect, mechanism: payload.mechanism });
    if (!Number.isInteger(recovered) || recovered < 0) {
      return { ok: false, code: "missing-success-value", error: attempt.reason };
    }
    attempt = resolveCancellationAttempt({
      mechanism: payload.mechanism,
      attemptSuccessValue: payload.attemptSuccessValue,
      system: effect.system,
      automaticSuccess: payload.automaticSuccess,
      instantX: effectInstantX(effect),
      effectSuccessValue: recovered,
      ...removalOptions
    });
  }

  if (!attempt.cancelled) {
    return {
      ok: true,
      code: "resisted",
      reason: attempt.reason,
      effectId: effect.id,
      effectSuccessValue: attempt.effectSuccessValue
    };
  }

  const owners = isSharedSpaceEffect(effect.system) ? cancellationRemovalOwners(actor) : [actor];
  const group = collectCancellationRemovalGroup({ target: actor, effect }, owners);
  const removed = [];
  const failures = [];
  // Attempt EVERY representation: a later failure must not hide an earlier
  // success, and a partial /Space removal is reported, never silenced.
  for (const member of group.members) {
    const result = await remove(member.target, member.effect.id, { notify });
    if (result?.ok === true) removed.push(member);
    else failures.push({ member, result });
  }

  if (failures.length === 0) {
    return {
      ok: true,
      code: "cancelled",
      reason: attempt.reason,
      effectId: effect.id,
      effectSuccessValue: attempt.effectSuccessValue,
      removedCount: removed.length,
      failedCount: 0
    };
  }
  const first = failures[0].result ?? {};
  return {
    ok: false,
    code: typeof first.code === "string" ? first.code : "write-failed",
    error: typeof first.error === "string" ? first.error : "The effect removal failed.",
    removedCount: removed.length,
    failedCount: failures.length
  };
}
