// Sword World 2.5 - branch-dependent 2d table rider application (Phase 10, M21).
//
// The canonical tables and their validator live in spell-tables.mjs (pure,
// headless). This module is the APPLICATION side: at roll time, for each
// affected target, it rolls 2d, resolves the branch, validates every rider
// piece (an invalid piece is warned and dropped, never silently applied and
// never a whole-effect abort), posts the branch card and applies the branch
// payload through the EXISTING persistent-effect path
// (applyInstantXPersistentEffect in spell-cast.mjs: changes M04, conditions
// M05, restriction M06, branch durationOverride, branch flags).
//
// The module imports spell-cast.mjs while spell-cast.mjs imports this module
// (function-level ESM cycle: both sides are function declarations, neither is
// dereferenced at module evaluation — precedent: spell-cast <-> zones).
//
// The 2d roll is a plain determination, NOT a check: there is NO fumble
// branch — double 1s are total 2, the first printed branch (precedent:
// rollNaturalPower in spell-damage.mjs). The shipped damage-table fizzle
// behavior is untouched.

import { resolveSw25TableBranch, spellRiderTable, sw25TableBranchDuration } from "./spell-tables.mjs";
import { resolveSw25EffectTargetKey } from "../effects/targets.mjs";
import { isSw25ConditionId, SW25_CONDITION_LABELS } from "../effects/conditions.mjs";
import { validateSw25RestrictionPayload } from "../effects/restrictions.mjs";
import { signedValue } from "./roll-modifiers.mjs";
import { applyInstantXPersistentEffect } from "./spell-cast.mjs";

const FLAG_SCOPE = "sw25-taka";

const escape = value => foundry.utils.escapeHTML(String(value ?? "")).replace(/\n/g, "<br>");

// Presentation labels for the restriction facets on the branch card.
const RESTRICTION_FACET_LABELS = Object.freeze({
  spellcast: "Spellcast",
  attack: "Attack",
  act: "Act",
  move: "Move",
  longCheck: "Long Check",
  feat: "Feat"
});

/**
 * Validate every rider piece of one branch effect INDEPENDENTLY: an invalid
 * piece (unknown change destination key, condition outside the close
 * vocabulary, invalid restriction payload) is warned about and dropped while
 * the remaining pieces still apply — never silently applied, never a
 * whole-effect abort.
 * @param {object} effect - Branch effect payload.
 * @param {string} spellName - For the warning text.
 * @param {string} branchLabel - "min-max" for the warning text.
 * @returns {{changes: object[], conditions: string[], restrictions: object[]}}
 */
export function validatedRiderPieces(effect, spellName, branchLabel) {
  const changes = [];
  for (const change of Array.isArray(effect?.changes) ? effect.changes : []) {
    if (!change || typeof change !== "object" || !resolveSw25EffectTargetKey(change.key).ok) {
      console.warn(`sw25-taka: "${spellName}" 2d table branch ${branchLabel} carries an invalid change destination "${change?.key ?? ""}"; that piece is dropped.`);
      continue;
    }
    changes.push({ ...change });
  }
  const conditions = [];
  for (const condition of Array.isArray(effect?.conditions) ? effect.conditions : []) {
    if (!isSw25ConditionId(condition)) {
      console.warn(`sw25-taka: "${spellName}" 2d table branch ${branchLabel} carries an unknown condition "${String(condition)}"; that piece is dropped.`);
      continue;
    }
    conditions.push(condition);
  }
  const restrictions = [];
  for (const restriction of Array.isArray(effect?.restrictions) ? effect.restrictions : []) {
    const validation = validateSw25RestrictionPayload(restriction);
    if (!validation.ok) {
      console.warn(`sw25-taka: "${spellName}" 2d table branch ${branchLabel} carries an invalid restriction payload (${validation.code}); that piece is dropped.`);
      continue;
    }
    restrictions.push(validation.payload);
  }
  return { changes, conditions, restrictions };
}

/**
 * The durationOverride for one branch effect: rounds for the combat anchor
 * and the branch's printed seconds for the out-of-combat manual fallback.
 * @param {object} effect - Branch effect payload.
 * @returns {object|undefined}
 */
export function tableBranchDurationOverride(effect) {
  const duration = sw25TableBranchDuration(effect);
  if (!duration) return undefined;
  return {
    durationScale: "rounds",
    initialDuration: duration.rounds,
    remainingDuration: duration.rounds,
    sourceDuration: { unit: "seconds", amount: duration.seconds }
  };
}

const appliedPiecesList = (pieces, manual) => {
  if (manual) return "No automatic effect (GM adjudicates).";
  const parts = [];
  for (const change of pieces.changes) {
    const target = resolveSw25EffectTargetKey(change.key).target;
    const label = target?.label ?? change.key;
    parts.push(`${label} ${signedValue(change.value)}`);
  }
  for (const condition of pieces.conditions) {
    parts.push(`Condition: ${SW25_CONDITION_LABELS[condition] ?? condition}`);
  }
  for (const restriction of pieces.restrictions) {
    parts.push(`Restriction: ${RESTRICTION_FACET_LABELS[restriction.facet] ?? restriction.facet}`);
  }
  return parts.length ? `Applied: ${parts.join(", ")}.` : "No automatic effect (GM adjudicates).";
};

const branchCardHtml = ({ spell, target, total, branch, pieces, note, manual }) => {
  const text = typeof branch.effect?.text === "string" ? branch.effect.text : "";
  const noteHtml = note ? `<p class="sw25-table-note"><em>${escape(note)}</em></p>` : "";
  return `<div class="sw25-chat-card sw25-spell-table-card">`
    + `<h3>${escape(spell?.name ?? "")} — 2d table</h3>`
    + `<p class="sw25-table-target"><strong>${escape(target?.name ?? "")}</strong></p>`
    + `<p class="sw25-table-roll">Rolled ${total} → ${branch.min}–${branch.max}</p>`
    + `<p class="sw25-table-text">${escape(text)}</p>`
    + `<p class="sw25-table-applied">${escape(appliedPiecesList(pieces, manual))}</p>`
    + noteHtml
    + `</div>`;
};

/**
 * Roll 2d for one affected target of a rider-table spell, resolve the branch,
 * post the branch card and apply the branch payload through the persistent-
 * effect path.
 *
 * - ONE 2d roll per call (per target): a table determination is not a check
 *   (no fumble branch; double 1s are total 2 → first branch).
 * - `manual: true` (or a branch with no valid pieces): ZERO apply calls; the
 *   card still publishes the printed text + note.
 * - restrictions: ONE apply call per restriction facet (Insanity 10–12 = two
 *   effects: attack then spellcast); the FIRST call carries the branch
 *   changes + conditions, later calls carry neither. Every call carries the
 *   branch flags (`flags["sw25-taka"].sw25TableBranch`) and the branch
 *   durationOverride.
 * @param {object} input
 * @param {object} input.spell - Spell Item document.
 * @param {object} input.caster - Casting actor.
 * @param {object} input.target - One affected target Actor.
 * @param {object} input.context - { spellUuid, casterUuid, successValue,
 *   successValueSource, castId, castingClassId, damageType? }.
 * @returns {Promise<{roll: number, branch: object, calls: number}|null>}
 */
export async function applySw25SpellTableRiders({ spell, caster, target, context = {} } = {}) {
  if (!spell || !target) return null;
  const table = spellRiderTable(spell);
  if (!table) return null;
  const roll = new Roll("2d6");
  await roll.evaluate();
  const total = Number(roll.total);
  const branch = resolveSw25TableBranch(table, total);
  if (!branch || !branch.effect || typeof branch.effect !== "object") {
    console.warn(`sw25-taka: "${spell?.name ?? "?"}" 2d table roll ${total} resolved no branch; nothing applied.`);
    return null;
  }
  const applied = await applySw25TableBranch({ spell, caster, target, context, total, branch });
  return { roll: total, branch, calls: applied.calls };
}

/**
 * Apply ONE already-resolved branch to one target: validate every piece
 * independently (defense in depth — stored tables are validated when read,
 * but an invalid piece is warned and dropped, never silently applied and
 * never a whole-effect abort), apply the branch payload through the
 * persistent-effect path and post the branch card.
 * @param {object} input
 * @param {object} input.spell - Spell Item document.
 * @param {object} input.caster - Casting actor.
 * @param {object} input.target - Affected target Actor.
 * @param {object} input.context - Cast context (see applySw25SpellTableRiders).
 * @param {number} input.total - The rolled 2d total.
 * @param {object} input.branch - The resolved branch (`{min, max, effect}`).
 * @returns {Promise<{calls: number}>}
 */
export async function applySw25TableBranch({ spell, caster, target, context = {}, total, branch } = {}) {
  const effect = branch?.effect && typeof branch.effect === "object" ? branch.effect : {};
  const manual = effect.manual === true;
  const branchLabel = `${branch.min}-${branch.max}`;
  const pieces = manual
    ? { changes: [], conditions: [], restrictions: [] }
    : validatedRiderPieces(effect, spell?.name ?? "?", branchLabel);
  const note = typeof effect.note === "string" && effect.note.trim() !== "" ? effect.note.trim() : null;
  const text = typeof effect.text === "string" ? effect.text : "";
  const branchFlags = {
    [FLAG_SCOPE]: {
      sw25TableBranch: { roll: total, min: branch.min, max: branch.max, text, note }
    }
  };
  const durationOverride = tableBranchDurationOverride(effect);

  let calls = 0;
  const hasAutomaticPieces = pieces.changes.length > 0 || pieces.conditions.length > 0 || pieces.restrictions.length > 0;
  if (!manual && hasAutomaticPieces) {
    const facets = pieces.restrictions.length > 0 ? pieces.restrictions : [null];
    for (let index = 0; index < facets.length; index += 1) {
      const first = index === 0;
      const restriction = facets[index];
      await applyInstantXPersistentEffect(target, {
        spellUuid: context.spellUuid,
        casterUuid: context.casterUuid,
        successValue: context.successValue,
        successValueSource: context.successValueSource ?? null,
        castId: context.castId,
        castingClassId: context.castingClassId ?? null,
        ...(context.damageType !== undefined ? { damageType: context.damageType } : {}),
        changes: first ? pieces.changes : [],
        conditions: first ? pieces.conditions : [],
        ...(restriction ? { restriction: { ...restriction, ...(note ? { note } : {}) } } : {}),
        flags: branchFlags,
        ...(durationOverride ? { durationOverride } : {})
      });
      calls += 1;
    }
  }

  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: caster }),
    content: branchCardHtml({ spell, target, total, branch, pieces, note, manual })
  });
  return { calls };
}
