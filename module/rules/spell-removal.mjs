// Sword World 2.5 - M13 type-removal spell helpers (Phase 8 exemplars).
//
// PURE data readers: which spells may remove effects BY TYPE, derived ONLY
// from PROMOTED (rule-validated) M13 bindings of the spell-mechanics
// catalogue. Exemplars verified against the sources:
//   - Cure Poison (CR I p. 233): "Dispels a Poison-type spell or effect on
//     the target. This requires a contested check." (scope: one)
//   - Calm (CR II p. 178): "Removes all psychic-type effects from the target.
//     Contested checks are needed for each such effect." (scope: all)
// The threshold variant (no roll) is the Antidote precedent (CR I p. 294:
// "Removes all effects of poison type with a success value of 15 or less").
//
// Project discipline: an `auto` M13 binding NEVER drives behavior — only
// `rule-validated` rows do (the remaining ~38 M13 spells stay inert until
// promoted in the review ledger). Curse types are stripped everywhere:
// only [Remove Curse] removes Curse effects (CR I p. 174).
//
// The declare/resolve cast flow lives in this module beside the readers: the
// declared effects are contested per effect through the GM-authoritative
// relay `cancel` operation (the ack is the outcome, exactly like Dispel
// Magic / Wordbreak — E5-1).

import { SW25_SPELL_EFFECT_TYPES, bindingsForSpell } from "./spell-mechanics-catalog.mjs";
import {
  collectCancellationCandidates,
  effectRecordedSuccessValue,
  resolveCancellationAttempt
} from "../effects/effect-cancellation.mjs";
import { requestSw25EffectOperation } from "../effects/effect-relay.mjs";

// Test seam (established pattern: barrier-crossing/movement-restrictions env
// seams). Null in production: the lookup always reads the shipped bindings.
let removalBindingSourceForTests = null;

/**
 * Override the binding lookup source for tests. Passing a non-function (or
 * nothing) clears the seam. Production code never calls this.
 * @param {((item: object) => object|null)|null} [source]
 * @returns {void}
 */
export function __setSw25RemovalBindingSourceForTests(source) {
  removalBindingSourceForTests = typeof source === "function" ? source : null;
}

/** Restore the real bindings lookup (tests). @returns {void} */
export function __resetSw25RemovalBindingSourceForTests() {
  removalBindingSourceForTests = null;
}

function normalizeType(value) {
  return String(value ?? "").trim().toLowerCase();
}

/**
 * Normalize a binding's `effectTypes` param into the closed vocabulary:
 * a comma-separated string (or array) of type names, lowercased, intersected
 * with `SW25_SPELL_EFFECT_TYPES`, minus `curse` (CR I p. 174).
 * @param {string| string[]|null} raw
 * @returns {string[]}
 */
function toTypeList(raw) {
  const parts = Array.isArray(raw) ? raw : String(raw ?? "").split(",");
  const seen = new Set();
  for (const part of parts) {
    const type = normalizeType(part);
    if (type && type !== "curse" && SW25_SPELL_EFFECT_TYPES.includes(type)) seen.add(type);
  }
  return [...seen];
}

function lookupBinding(item) {
  if (typeof removalBindingSourceForTests === "function") return removalBindingSourceForTests(item);
  return bindingsForSpell(item?.name ?? "");
}

/**
 * The removal contract of a spell Item, derived ONLY from its first
 * rule-validated M13 binding. Returns null for every other state: no
 * binding, an `auto` row (inert by discipline), a foreign mechanic family,
 * missing/unstructured params, or types that leave nothing removable after
 * the Curse exclusion.
 *
 * @param {object} item - Spell Item document.
 * @returns {null | {effectTypes: string[], contested: boolean,
 *   scope: "one"|"all", threshold: number|null, citation: string}}
 */
export function sw25SpellRemovalBinding(item) {
  const entry = lookupBinding(item);
  if (!entry || !Array.isArray(entry.mechanics)) return null;
  const row = entry.mechanics.find(mechanic => mechanic?.id === "M13" && mechanic?.reviewState === "rule-validated");
  if (!row) return null;
  const params = row.params ?? {};
  const effectTypes = toTypeList(params.effectTypes);
  if (effectTypes.length === 0) return null;
  if (typeof params.contested !== "boolean") return null;
  const scope = params.scope === "all" ? "all" : "one";
  const thresholdRaw = Number(params.threshold);
  const threshold = Number.isInteger(thresholdRaw) && thresholdRaw >= 0 ? thresholdRaw : null;
  return {
    effectTypes,
    contested: params.contested,
    scope,
    threshold,
    citation: String(row.ruleCitation ?? "")
  };
}

/**
 * Whether the caster holds an item whose promoted removal binding covers ALL
 * the requested types (the relay's `missing-mechanism-item` check for the
 * removal mechanism). An empty request authorizes nothing.
 *
 * @param {object|null} caster - Casting Actor (its `items` collection).
 * @param {string[]|null} removalTypes - Requested removable types.
 * @returns {boolean}
 */
export function sw25CasterHoldsRemovalSpell(caster, removalTypes) {
  const requested = (Array.isArray(removalTypes) ? removalTypes : [])
    .map(normalizeType)
    .filter(type => type !== "");
  if (requested.length === 0) return false;
  return [...(caster?.items ?? [])].some(item => {
    const binding = sw25SpellRemovalBinding(item);
    if (!binding) return false;
    return requested.every(type => binding.effectTypes.includes(type));
  });
}

// ── Cast flow: declare before the check, resolve through the relay ─────────

const escape = value => {
  const utils = globalThis.foundry?.utils;
  return typeof utils?.escapeHTML === "function" ? utils.escapeHTML(String(value ?? "")) : String(value ?? "");
};

function removalEffectName(effect) {
  return effect?.name ?? effect?.system?.family ?? "Effect";
}

/** The declaration of one effect: an opaque reference, never the document. */
function removalSelection(candidate) {
  return { actorUuid: candidate?.target?.uuid ?? null, effectId: candidate?.effect?.id ?? null };
}

/**
 * The removal-eligible and ineligible system effects of the selected owners
 * under ONE binding. `gmOnly` effects are hidden from non-GM users before any
 * reporting (the dispel convention).
 * @param {object[]} owners - Effect owners (resolved actors).
 * @param {object} binding - `sw25SpellRemovalBinding` result.
 * @returns {{eligible: object[], ineligible: object[], emptyOwners: object[]}}
 */
function removalCandidatesFor(owners, binding) {
  const includeGmOnly = globalThis.game?.user?.isGM === true;
  const eligible = [];
  const ineligible = [];
  const emptyOwners = [];
  for (const target of owners ?? []) {
    const candidates = collectCancellationCandidates(target, "removal", undefined, {
      includeGmOnly,
      removalTypes: binding.effectTypes,
      maxSuccessValue: binding.threshold
    });
    if (!candidates.length) {
      emptyOwners.push(target);
      continue;
    }
    for (const candidate of candidates) {
      const entry = { target, effect: candidate.effect, eligibility: candidate.eligibility };
      if (candidate.eligibility.eligible) eligible.push(entry);
      else ineligible.push(entry);
    }
  }
  return { eligible, ineligible, emptyOwners };
}

async function defaultDeclareRemoval({ candidates, spell }) {
  const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
  if (typeof DialogV2?.wait !== "function") return { selection: null };
  const buttons = candidates.map((candidate, index) => ({
    action: `effect-${index}`,
    label: `${escape(candidate.target?.name ?? "Target")}: ${escape(removalEffectName(candidate.effect))}`
  }));
  buttons.push({ action: "none", label: "Do not remove any" });
  const answer = await DialogV2.wait({
    window: { title: String(spell?.name ?? "Remove Effect") },
    modal: true,
    content: "<p>Declare the effect(s) to remove BEFORE the Spellcasting check (CR I p. 167). The effects' Success Values are not shown.</p>",
    buttons
  });
  if (answer === "none") return { selection: null };
  const index = typeof answer === "string" && answer.startsWith("effect-")
    ? Number.parseInt(answer.slice("effect-".length), 10)
    : -1;
  if (!Number.isInteger(index) || index < 0 || index >= candidates.length) return { cancelled: true };
  return { selection: removalSelection(candidates[index]) };
}

/**
 * Declare the effect(s) a removal cast targets, BEFORE the check (CR I
 * p. 167). Scope "one" (Cure Poison) opens the single-pick dialog over the
 * type-eligible effects; scope "all" (Calm) declares every eligible effect
 * with no dialog. A spell without a promoted binding declares nothing.
 *
 * @param {object} input
 * @param {object} input.spell - The spell Item document.
 * @param {object[]} [input.targets] - Effect owners (resolved actors).
 * @param {object} [input.dialogs] - `declareEffect({ candidates, binding, spell })`
 *   override returning `{selection: {actorUuid, effectId}|null}` or
 *   `{cancelled: true}`.
 * @returns {Promise<{cancelled: boolean, declarations: Array<{actorUuid: string, effectId: string}>}>}
 */
export async function sw25DeclareRemoval({ actor = null, spell, targets, dialogs = {} } = {}) {
  const binding = sw25SpellRemovalBinding(spell);
  if (!binding) return { cancelled: false, declarations: [] };
  const owners = [...(targets ?? [])].filter(Boolean);
  const { eligible } = removalCandidatesFor(owners, binding);
  if (!eligible.length) return { cancelled: false, declarations: [] };
  if (binding.scope === "all") {
    return { cancelled: false, declarations: eligible.map(removalSelection) };
  }
  const declareEffect = dialogs.declareEffect || defaultDeclareRemoval;
  const answer = await declareEffect({ candidates: eligible, binding, spell, actor });
  if (answer?.cancelled === true) return { cancelled: true, declarations: [] };
  const selection = answer?.selection ?? null;
  if (!selection || typeof selection.actorUuid !== "string" || typeof selection.effectId !== "string") {
    return { cancelled: false, declarations: [] };
  }
  return { cancelled: false, declarations: [selection] };
}

/** Presentation line with the exact dispel card shape (postCastCard-compatible). */
function removalStatusLine(target, effectName, text, { cancelled = false, ineligible = true } = {}) {
  return {
    target,
    cancellation: true,
    cancellationMechanism: "removal",
    cancellationEligible: !ineligible,
    countsForOutcome: false,
    selected: false,
    cancelled,
    resisted: false,
    pending: false,
    automaticFailure: false,
    automaticSuccess: false,
    halfDamage: false,
    effectsNullified: false,
    summary: `<strong>${escape(target?.name ?? "Target")}:</strong> ${escape(effectName)} — ${text}`,
    statusClass: cancelled ? "sw25-resistance-affected" : "sw25-resistance-resisted"
  };
}

function removalVerdictLine(candidate, text, { cancelled }, attempt, successValue) {
  return {
    ...removalStatusLine(candidate.target, removalEffectName(candidate.effect), escape(text), { cancelled, ineligible: false }),
    cancellationEligible: true,
    countsForOutcome: true,
    selected: true,
    cancelled,
    resisted: !cancelled,
    attemptSuccessValue: Number(successValue),
    effectSuccessValue: attempt?.effectSuccessValue ?? null,
    automaticSuccess: attempt?.automaticSuccess === true,
    automaticFailure: false
  };
}

/**
 * Resolve a removal cast against its pre-roll declarations. Every declared
 * effect is revalidated against the CURRENT documents (a stale, hidden or
 * demoted declaration is reported and never compared). A RECORDED SV is
 * compared locally only to avoid a round trip when the attempt already
 * resists (dispel precedent); everything else goes to the GM-authoritative
 * relay `cancel` operation whose ack decides the line. One effect's failure
 * never stops the remaining contests.
 *
 * @param {object} input
 * @param {object} input.spell - The spell Item document.
 * @param {object[]} [input.targets] - Effect owners (resolved actors).
 * @param {number} input.successValue - The cast's Success Value.
 * @param {boolean} [input.automaticSuccess=false] - Natural double 6.
 * @param {Array<{actorUuid: string, effectId: string}>|null} [input.declared]
 *   - The declarations from `sw25DeclareRemoval`.
 * @param {object} [input.caster] - The casting actor (relay authorization).
 * @param {object} [input.dialogs] - Reserved for dialog overrides.
 * @param {Function} [input.effectOperation] - Relay override (tests).
 * @returns {Promise<Array<object>>} Presentation lines for the cast card.
 */
export async function sw25ResolveRemoval({
  spell,
  targets,
  successValue,
  automaticSuccess = false,
  declared = null,
  caster = null,
  dialogs = {},
  effectOperation = requestSw25EffectOperation
} = {}) {
  const binding = sw25SpellRemovalBinding(spell);
  if (!binding) return [];
  const owners = [...(targets ?? [])].filter(Boolean);
  const declarations = Array.isArray(declared) ? declared : [];
  if (!owners.length || declarations.length === 0) return [];
  const results = [];
  const { eligible } = removalCandidatesFor(owners, binding);
  const byKey = new Map(eligible.map(candidate => [`${candidate.target?.uuid ?? ""}|${candidate.effect?.id ?? ""}`, candidate]));

  for (const declaration of declarations) {
    const chosen = byKey.get(`${declaration?.actorUuid ?? ""}|${declaration?.effectId ?? ""}`);
    if (!chosen) {
      const owner = owners.find(target => target?.uuid === declaration?.actorUuid) ?? null;
      results.push(removalStatusLine(owner, "Declared effect",
        "the declared effect is no longer a valid target of this cast (it was removed, is not eligible, or is not visible to you). Nothing was removed."));
      continue;
    }

    // Success Value authority (CR I p. 167): a RECORDED SV is compared
    // locally — the local comparison only avoids a round trip when it
    // already resists. An UNRECORDED SV (or an automatic success) goes
    // straight to the relay: the GM revalidates, recovers the value itself
    // when the mechanism allows it, and owns the write.
    const recorded = effectRecordedSuccessValue(chosen.effect.system);
    let attempt = null;
    if (!automaticSuccess && recorded !== null) {
      attempt = resolveCancellationAttempt({
        mechanism: "removal",
        attemptSuccessValue: Number(successValue),
        system: chosen.effect.system,
        automaticSuccess: false,
        removalTypes: binding.effectTypes,
        maxSuccessValue: binding.threshold
      });
      if (!attempt.cancelled) {
        results.push(removalVerdictLine(chosen, attempt.reason, { cancelled: false }, attempt, successValue));
        continue;
      }
    }

    const outcome = await effectOperation("cancel", {
      actorUuid: chosen.target.uuid,
      effectId: chosen.effect.id,
      casterUuid: caster?.uuid ?? null,
      mechanism: "removal",
      removalTypes: binding.effectTypes,
      ...(binding.threshold !== null ? { maxSuccessValue: binding.threshold } : {}),
      attemptSuccessValue: Number(successValue),
      automaticSuccess
    });
    let cancelled = false;
    let text;
    if (outcome?.ok === true && outcome.code === "cancelled") {
      cancelled = true;
      text = typeof outcome.reason === "string" && outcome.reason ? outcome.reason : (attempt?.reason ?? "the effect is cancelled.");
      if (Number(outcome.removedCount ?? 1) > 1) {
        text += ` The /Space spell is one effect for the whole area: its ${Number(outcome.removedCount)} representations were removed (CR I p. 167).`;
      }
    } else if (outcome?.ok === true && outcome.code === "resisted") {
      text = typeof outcome.reason === "string" && outcome.reason ? outcome.reason : "the effect was not cancelled.";
    } else if (outcome?.ok === false && outcome.code === "missing-success-value") {
      text = "its original Success Value is not recorded; the GM must determine it (CR I p. 167). Nothing was removed.";
    } else {
      text = `The removal failed (${escape(String(outcome?.code ?? "unknown"))}).`;
    }
    results.push(removalVerdictLine(chosen, text, { cancelled }, attempt, successValue));
  }
  return results;
}
