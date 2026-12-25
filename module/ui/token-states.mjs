// Sword World 2.5 - token quick-assign affordance for the canonical
// concealment states (Phase 9, Task 6 / M16).
//
// MECHANISM RULING (2026-12-22 live API probe, running v14 build, world kkk —
// recorded in the SDD ledger): v14 has NO token context-menu extension point
// for canvas tokens (`getContextMenuEntries`: zero occurrences in the loaded
// bundles), so the plan's fallback governs:
//
//   1. REGISTRATION — the five canonical states (module/effects/
//      concealment.mjs) join `CONFIG.statusEffects` as HUD-enabled entries
//      (`{ id, name, img, hud, order }`), which is exactly what
//      `TokenHUD._getStatusEffectChoices` renders as the right-click palette.
//
//   2. INTERCEPTION — the palette's click handler calls
//      `actor.toggleStatusEffect(statusId, { active, overlay })`
//      (TokenHUD.#onToggleEffect → Actor#toggleStatusEffect; verified in the
//      running build). That method is wrapped ONCE: catalog ids route through
//      the two GM-authoritative service operations
//      (applySw25ConcealmentState / removeSw25ConcealmentState — direct on a
//      GM client, relay-backed otherwise); every other id falls through to
//      the native toggle untouched.
//
// Why interception is mandatory: the native `Actor#toggleStatusEffect`
// creates bare status effects via `ActiveEffect.fromStatusEffect` and deletes
// existing ones with a direct embedded-document delete — it can neither
// stamp the state's `system.concealment` payload nor respect the DEC-36 write
// guard. The palette's ACTIVE visual comes from the native document-level
// `statuses` set (verified: `BaseActiveEffect.defineSchema()` carries it; the
// sw25Effect type model does not need to), which the service operation stamps
// at creation — so toggling off removes and toggling on applies with no
// separate "remove" entry.
//
// DEC-36: this module NEVER writes documents itself — no embedded-document
// creation, no document deletion of any kind; every write goes through the
// EffectService operations.
//
// Headless-safe: no Foundry global is read at import time; registration is
// explicit (`registerSw25TokenConcealmentStates`, called from sw25.mjs).

import {
  SW25_CONCEALMENT_STATES,
  SW25_CONCEALMENT_STATE_ICONS,
  findSw25ConcealmentStateEffect,
  sw25ConcealmentStateApplication
} from "../effects/concealment.mjs";
import { applySw25ConcealmentState, removeSw25ConcealmentState } from "../effects/effect-service.mjs";
import { requestSw25EffectOperation } from "../effects/effect-relay.mjs";

/** Palette order start: after every core status effect entry. */
const STATE_ORDER_BASE = 100;

let registered = false;

/**
 * Register the canonical states as TokenHUD palette entries and intercept the
 * toggle. Idempotent: calling it again adds no entries and no second wrapper.
 */
export function registerSw25TokenConcealmentStates() {
  if (registered) return;
  const statusEffects = globalThis.CONFIG?.statusEffects;
  if (statusEffects && typeof statusEffects === "object") {
    SW25_CONCEALMENT_STATES.forEach((state, index) => {
      // Never replace a foreign entry with the same id: the catalog ids are
      // system-owned, but a collision means a configuration error to surface,
      // not to overwrite.
      if (!statusEffects[state.id]) {
        statusEffects[state.id] = {
          id: state.id,
          name: state.label,
          img: SW25_CONCEALMENT_STATE_ICONS[state.id] ?? state.label,
          hud: true,
          order: STATE_ORDER_BASE + index
        };
      }
    });
  }
  const ActorClass = globalThis.foundry?.documents?.Actor;
  if (ActorClass?.prototype && typeof ActorClass.prototype.toggleStatusEffect === "function") {
    const original = ActorClass.prototype.toggleStatusEffect;
    ActorClass.prototype.toggleStatusEffect = async function (statusId, options = {}) {
      const state = SW25_CONCEALMENT_STATES.find(entry => entry.id === statusId);
      if (!state) return original.call(this, statusId, options);
      return toggleSw25ConcealmentState(this, state, options);
    };
  }
  registered = true;
}

/**
 * Toggle one canonical state with the native contract: `true` = state is
 * (now) active, `false` = removed, `undefined` = no change (or a failed
 * write, reported through a warning notification — never thrown).
 * @param {Actor} actor - The token's actor.
 * @param {{id: string}} state - The catalog state.
 * @param {{active?: boolean}} [options] - Native toggle options (`active`
 *   false forces a removal; undefined follows the native presence toggle).
 * @returns {Promise<boolean|undefined>}
 */
async function toggleSw25ConcealmentState(actor, state, options) {
  // Native toggle semantics: an explicit `active` decides; an undefined one
  // toggles on presence (the HUD always passes an explicit boolean, computed
  // from the palette entry's active class).
  const explicitActive = options?.active;
  const present = findSw25ConcealmentStateEffect(actor, state.id);
  const wantsActive = explicitActive === undefined ? !present : explicitActive !== false;
  if (present && wantsActive) return true; // native "no changes" contract
  if (!present && !wantsActive) return undefined;
  const result = wantsActive
    ? await requestConcealmentStateOperation("apply", actor, state)
    : await requestConcealmentStateOperation("remove", actor, state);
  if (!result?.ok) {
    ui?.notifications?.warn?.(`The concealment state was not ${wantsActive ? "applied" : "removed"} (${result?.code ?? "unknown error"}).`);
    return undefined;
  }
  return wantsActive;
}

/**
 * Route one state operation through the right authority: direct service call
 * on a GM client, relay-backed request otherwise (the GM-side service stays
 * the sole writer — DEC-36).
 * @param {"apply"|"remove"} operation - Requested operation.
 * @param {Actor} actor - The token's actor.
 * @param {{id: string}} state - The catalog state.
 * @returns {Promise<{ok: boolean, code?: string, error?: string, effectId?: string}>}
 */
function requestConcealmentStateOperation(operation, actor, state) {
  if (game?.user?.isGM === true) {
    return operation === "apply"
      ? applySw25ConcealmentState(actor, state.id)
      : removeSw25ConcealmentState(actor, state.id);
  }
  if (operation === "remove") {
    const present = findSw25ConcealmentStateEffect(actor, state.id);
    if (!present) return Promise.resolve({ ok: false, code: "not-present" });
    return requestSw25EffectOperation("remove", { actorUuid: actor.uuid, effectId: present.id });
  }
  const prepared = sw25ConcealmentStateApplication(state.id);
  if (!prepared.ok) return Promise.resolve(prepared);
  return requestSw25EffectOperation("apply", { actorUuid: actor.uuid, ...prepared.application });
}
