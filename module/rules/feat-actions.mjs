// Sword World 2.5 - executable Combat Feat dispatch (T6.3).
//
// Identification is separate (rules/feat-action-registry.mjs). This module maps
// a registered action id to its executor. Executors delegate to the existing
// production implementations; they never reimplement feat rules here.
//
// The sheet calls `executeFeatAction({ item, actor, targets })` from the feat
// row's contextual button. Unknown feats never reach this module (they render
// no button), and an unregistered id returns a typed refusal instead of
// guessing.
//
// Phase 5 enforcement: the dispatch is preceded by the action-restriction
// guard (sw25CombatActionBlock, module/effects/restrictions.mjs) — an active
// `attack`/`act` restriction blocks the attempt (report + GM override) before
// any executor runs. Passive feat computation is never gated.

import { featActionId } from "./feat-action-registry.mjs";
import { activateWordbreak } from "./wordbreak.mjs";
import { resolveSw25BaseActor } from "./actor-identity.mjs";
import { sw25CombatActionBlock } from "../effects/restrictions.mjs";
import { sw25MaybeOverrideForGM, sw25ReportRestrictionBlock } from "../effects/restriction-notices.mjs";

/**
 * Production executors, keyed by action id.
 *
 * Each executor receives the contextual payload (actor, selected targets, …)
 * and returns the implementation's own result. Wordbreak delegates entirely to
 * `activateWordbreak` (T6.2): no cancellation logic is duplicated here.
 *
 * @type {Readonly<Record<string, (context: object) => Promise<object>>>}
 */
export const SW25_FEAT_ACTION_EXECUTORS = Object.freeze({
  wordbreak: context => activateWordbreak(context)
});

/**
 * Execute a feat's registered mechanical action.
 *
 * @param {object} input
 * @param {object} [input.item] - The feat Item (used to resolve the action id).
 * @param {string} [input.actionId] - Explicit action id (overrides the Item).
 * @param {object} [input.actor] - Owning Actor (a synthetic token view is
 *   canonicalized to its BASE Actor before the guard and the executor run).
 * @param {Iterable<object>} [input.targets] - Selected canvas targets.
 * @param {object} [options]
 * @param {Record<string, Function>} [options.executors] - Executor map (tests).
 * @returns {Promise<object>} The executor result, or a typed refusal:
 *   `unsupported-feat-action` for an unregistered id, or `action-restricted`
 *   when an active restriction blocks the actor and no GM override was
 *   confirmed (the block was already reported; the service entry travels as
 *   `restriction`).
 */
export async function executeFeatAction({ item, actionId, ...context } = {}, { executors = SW25_FEAT_ACTION_EXECUTORS } = {}) {
  // Actor canonicalization (the attack flows' pattern, attack-resolution.mjs):
  // a sheet opened from an unlinked token passes a SYNTHETIC actor view, and a
  // synthetic view never owns ledger/effect reads. resolveSw25BaseActor once
  // at the top — the guard, the report and the executor context all act on
  // the BASE Actor the effect system owns. World actors pass through
  // unchanged; an unresolvable base keeps the synthetic view (the documented
  // fallback of actor-identity.mjs).
  const actor = resolveSw25BaseActor(context.actor);
  context.actor = actor;

  // Phase 5 enforcement (spec §6): the restriction guard runs FIRST — before
  // the action-id resolution and the dispatch. Only the ACTIVE dispatch is
  // gated here (passive feat computation never reaches this module). The
  // facet mapping (`attack` and the broad `act` both block; berserk fights
  // fine) lives in the service, the setting gate inside the query. A block
  // is reported (toast + whisper) and a GM is offered the one-click
  // override: a confirmed override falls through and dispatches normally
  // (the helper posts its own public note), anything else is refused. No
  // bypass flag exists here — the guard sits once and nothing downstream
  // re-checks.
  const restriction = sw25CombatActionBlock(actor, "feat");
  if (restriction) {
    const action = `perform feat ${item?.name ?? "feat"}`;
    await sw25ReportRestrictionBlock({ actor, facet: restriction.facet, reason: restriction.reason, action });
    const override = await sw25MaybeOverrideForGM({ actor, facet: restriction.facet, reason: restriction.reason, action });
    if (!override) return { ok: false, code: "action-restricted", restriction };
  }

  const resolved = actionId ?? featActionId(item);
  const executor = resolved ? executors[resolved] : null;
  if (typeof executor !== "function") {
    return { ok: false, code: "unsupported-feat-action", actionId: resolved ?? null };
  }
  return executor(context);
}
