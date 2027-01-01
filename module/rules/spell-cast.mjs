// ---------------------------------------------------------------------------
// Centralized spell casting and resolution (Core Rulebook I pp. 159-175).
//
// ONE implementation of casting shared by every sheet and flow. The cast is a
// complete, ordered operation; no step is derived from a later one:
//   1. Validate that the caster can cast the spell and meets its
//      requirements (CR1 pp. 159-160), including the per-spell target
//      conditions (Double Stomp pairs, Regeneration combat targets, the
//      Magic Power roll required by special-damage spells).
//   2. Resolve the targets needed to start the cast.
//   3. Deduct the Mana Points IMMEDIATELY BEFORE the roll. A failed cast
//      never refunds the MP (CR1 p. 159: the cost is paid to attempt the
//      casting).
//   4. Spellcasting check: a plain 2d6 (CR1 p. 159). The roll carries NO
//      modifier; the modifiers enter the Success Value. Optional temporary
//      per-roll modifiers are prompted through the SHARED dialog of
//      rules/roll-modifiers.mjs (never a parallel one) and join the
//      effective Magic Power of the SV.
//   5. Natural result and Spellcasting Value (SV): ordinary SV = natural
//      2d6 + effective Magic Power; natural double 6 = automatic success and
//      +5 SV; natural double 1 = AUTOMATIC FAILURE (the spell fizzles, MP
//      spent). Natural detection uses the shared utilities of
//      rules/critical-failure.mjs and is NEVER derived from a modified total.
//   6. Resistances are resolved INDIVIDUALLY for each target (CR1 p. 168):
//      one shared Spellcasting check, one Willpower or Fortitude check per
//      target according to the spell's structured usesFortitude field. The
//      caster's SV must STRICTLY exceed the target's to take full effect; a
//      tie means the target wins. Resistance TYPES (Can't/None/Optional/
//      Neg/Half/Temporary), their difficulties and their rolls live ONLY
//      here — the effect engine never sees them.
//   7. Spell effects and consequences. Explicitly modeled immediate Instant/X
//      components resolve as part of casting; their transient data never enters
//      an ActiveEffect. The persistent component is created AS A CONSEQUENCE
//      OF THE CAST (never when Apply Damage is pressed) with the AUTHENTIC cast
//      SV (0 for no-check modalities). A resisted target receives neither.
//   8. Damage, when the spell deals it, is resolved through the SHARED Power
//      Table procedure (rules/spell-damage.mjs) and is fully independent of
//      the Spellcasting check: a Power Table fumble is a damage fumble, not
//      a cast failure, and valid cast effects survive it.
//
// Casting modalities are SEPARATE flows, never one merged semantics
// (CR1 pp. 174-175):
//   - Major Action: the full flow above with a Spellcasting check.
//   - Minor Action (⏩): no Spellcasting check, SV 0, castable any number of
//     times per turn, MP per cast. Cast conditions still apply.
//   - Combat Preparation (△): no Spellcasting check, SV 0; spells with the
//     same name can only be cast ONCE per Combat Preparation.
// A ⏩/△ spell may still be cast as a Major Action, which runs the full
// checked flow.
//
// Magic Power is centralized: spellDamageMagicPower (rules/spell-damage.mjs)
// is the single source — casting class level + Intelligence bonus + the
// prepared effect ledger's combat.magicPower. Magic Power (the SV/damage
// modifier) is never confused with Mana Points (the resource).
// ---------------------------------------------------------------------------

import { abilityBonus } from "./weapon-damage.mjs";
import { characterResourceValue, updateCharacterResourceValue } from "./resources.mjs";
import { sw25EffectModifier } from "../effects/effective-values.mjs";
import {
  isDoubleStomp,
  isNaturalPower,
  rollDoubleStompDamage,
  rollNaturalPower,
  rollSpecialSpellDamage,
  specialDamageBands,
  spellDamageMagicPower,
  trackNaturalPowerSpending
} from "./spell-damage.mjs";
import {
  getInstantXSpellData,
  getInstantXSpellIdentity,
  getPersistentSpellData,
  getSpellDuration,
  isExhaustiveSucking,
  isInstantXSpell,
  parseSw25SpellDamageAttribute,
  regenerationSpellData,
  requestRegenerationSpell,
  resolveExhaustiveSucking,
  resolveSw25CasterAnchor
} from "./spell-effects.mjs";
import { requestSw25EffectOperation } from "../effects/effect-relay.mjs";
import { setSw25ActedThisTurn } from "../effects/trigger-runtime.mjs";
import { tokenVisualOverrideFlagsFor } from "../effects/token-visual-override.mjs";
import {
  collectCancellationCandidates,
  effectRecordedSuccessValue,
  isDispelMagicSpell,
  resolveCancellationAttempt
} from "../effects/effect-cancellation.mjs";
import { SW25_EFFECT_SCOPES } from "../effects/effect-model.mjs";
import { resolveSw25EffectTargetKey } from "../effects/targets.mjs";
import { sw25ConditionApplicationsForSpell } from "./condition-applications.mjs";
import { sw25SpellRestrictionFor } from "./restriction-applications.mjs";
import { bindingsForSpell } from "./spell-mechanics-catalog.mjs";
import {
  sw25EquipmentEnchantmentSections,
  sw25SpellEquipmentEnchantment,
  sw25SpellEquipmentEnchantmentChoices,
  sw25SpellEquipmentEnchantmentPair
} from "./equipment-enchantments.mjs";
import { sw25HasSpellRiders, sw25SpellRiders, sw25CleanClothesResistanceBonus, sw25SpellCreatureGate, sw25SpellHealingBehavior, sw25TargetIsExcluded, sw25SpellTrigger, sw25SpellConcealment, sw25SpellActivationCheck, normalizeSw25RequiredCheck, sw25SpellMindMarker } from "./spell-riders.mjs";
import { buildSw25RevealLines, sw25SpellReveal } from "./spell-reveal.mjs";
import { describeSw25Concealment } from "../effects/concealment.mjs";
import { transferHpButton } from "./spell-healing.mjs";
import { canonicalSpellName, getSpellDurationData, getSpellResistance, spellDamageNature as spellDataNature, spellSchoolTag } from "./spell-data.mjs";
import { SKILL_DEFINITIONS, SKILL_DEFINITION_MAP } from "./skill-definitions.mjs";
import { resolveSkillClass } from "./skill-resolution.mjs";
import {
  automaticFailureButton,
  criticalFailureHTML,
  isCriticalFailure,
  isNaturalDouble,
  naturalDiceTotal
} from "./critical-failure.mjs";
import { effectModifierParts, enabledModifiersTotal, normalizeModifier, signedValue, sw25EffectSourcesSuffix, visibleBreakdownParts } from "./roll-modifiers.mjs";
import { resolveMonsterRollMode } from "../combat/attack-resolution.mjs";
import { resolveSw25BaseActor, sw25ActorFromToken } from "./actor-identity.mjs";
import { sw25ActorRestrictions } from "../effects/restrictions.mjs";
import { sw25MaybeOverrideForGM, sw25ReportRestrictionBlock } from "../effects/restriction-notices.mjs";
import { sw25BarrierCastForSpell, sw25DispatchBarrierCast } from "../zones/barrier-cast-applications.mjs";
import { sw25ZoneCastNotice } from "../zones/zone-notices.mjs";
import { sw25DeclareSummonFairy, sw25DispatchSummonFairy, sw25SummonFairyCastForSpell } from "../entities/summon-fairy.mjs";
import { sw25DispatchEscapeCast, sw25EscapeCastForSpell, sw25EscapePreCastAdvisory } from "../entities/escape-teleport.mjs";
import { sw25DeclareRemoval, sw25ResolveRemoval, sw25SpellRemovalBinding } from "./spell-removal.mjs";
import { sw25SpellHasRiderTable } from "./spell-tables.mjs";
import { applySw25SpellTableRiders } from "./spell-table-riders.mjs";
import { sw25BuildCastOptionDialog, sw25NormalizeCastOptions, sw25SpellHasCostOptions, sw25SettleCastCost, sw25ValidateCastCost, sw25M26ApplicationContext, sw25M26CardLine, sw25SpellCostBinding, requestTransferManaCredit } from "./spell-cost-options.mjs";
// Phase 11a (M26): the rule-validated grant/ability bindings (CR I p. 223,
// CR II pp. 131/144, ML p. 21, MA p. 96) own a persistent component. This
// import creates no module cycle: temporary-grants.mjs never imports the cast
// flow.
import { sw25SpellGrantBinding } from "./temporary-grants.mjs";
import {
  sw25ActionEconomyDurationOverride,
  sw25ActionEconomyLines,
  sw25SpellActionEconomyBinding
} from "./spell-action-economy.mjs";

const FLAG_SCOPE = "sw25-taka";

const escape = value => foundry.utils.escapeHTML(String(value ?? "")).replace(/\n/g, "<br>");

const warn = message => { if (typeof ui?.notifications?.warn === "function") ui.notifications.warn(message); };

// ── Resistance field (CR1 pp. 167-169, magic data field ⑦) ─────────────────

// Approved Resistance ids. `temporary` resolves through the Neg machinery
// (CR II p. 128 + CR I pp. 100/168): a SUCCESSFUL resistance clamps the
// effect to 10 seconds (1 round) for that target instead of negating it.
export const RESISTANCE_LABELS = {
  cant: "Can't",
  optional: "Optional",
  none: "None",
  neg: "Neg",
  half: "Half",
  temporary: "Temporary"
};

// The resistance ID lives in the structured `system.resistance` field
// (vocabulary + parsing in rules/spell-data.mjs). Re-exported so the
// existing consumers keep importing it from here.
export { getSpellResistance } from "./spell-data.mjs";

/**
 * Human label for a spell's Resistance, for chat cards. When the spell has
 * no recognized structured resistance, the raw metadata text is shown
 * verbatim (metadata is retained as reference/presentation data; rule
 * logic never reads it) — never silently renamed.
 * @param {object} spell - Spell Item document.
 * @returns {string}
 */
export function spellResistanceLabel(spell) {
  const id = getSpellResistance(spell);
  if (id) return RESISTANCE_LABELS[id];
  const match = String(spell?.system?.metadata || "").match(/^resistance:\s*(.+)$/im);
  return match ? match[1].trim() : "—";
}

// ── Casting modality (CR1 pp. 174-175) ──────────────────────────────────────
//
// Modality capability lives in the structured boolean fields
// `system.minorAction` (⏩) and `system.combatPreparation` (△), populated by
// the importer from the authored name markers. The markers stay in the
// spell names (DEC-1); the RULES read the booleans, never the names.

/** Whether the spell can be cast with a Minor Action (⏩). */
export function isMinorActionSpell(spell) {
  return spell?.system?.minorAction === true;
}

/** Whether the spell can be cast during Combat Preparation (△). */
export function isCombatPreparationSpell(spell) {
  return spell?.system?.combatPreparation === true;
}

/** Whether the current world is in Combat Preparation phase (combat created but not started). */
export function isInCombatPreparationPhase() {
  const combat = game?.combat;
  return !!(combat && !combat.started);
}

/** Whether the strict Combat Preparation rules are enforced by the GM setting. */
export function isStrictCombatPreparationEnabled() {
  return game?.settings?.get("sw25-taka", "enforceStrictCombatPreparationRules") ?? false;
}

// ── Spellcasting check and Success Value (CR1 pp. 159/167-168) ─────────────

/**
 * Pure Success Value computation. The natural result, the effective Magic
 * Power and the final SV are preserved SEPARATELY; the automatic-success
// bonus is a declared input (detected from the natural dice by the caller),
 * never re-derived here from a modified total.
 * @param {{natural: number, magicPower: number, automaticSuccess?: boolean}} parts
 * @returns {{natural: number, magicPower: number, automaticSuccess: boolean, successValue: number}}
 */
export function computeSpellcastingValue({ natural, magicPower, automaticSuccess = false } = {}) {
  const naturalValue = Math.max(0, Number(natural) || 0);
  const power = Math.max(0, Number(magicPower) || 0);
  const success = naturalValue + power + (automaticSuccess === true ? 5 : 0);
  return { natural: naturalValue, magicPower: power, automaticSuccess: automaticSuccess === true, successValue: success };
}

/**
 * Roll the Spellcasting check and compute the cast's Success Value ONCE.
 * The roll is a plain 2d6: modifiers enter the SV, never the dice. The
 * returned context is the single authoritative SV source for the whole
 * resolution — resistances, persistent effects and the damage transport all
 * read it; nothing recomputes or re-derives it later.
 *
 * Natural double 1 = automatic failure (isCriticalFailure, shared natural
 * detection). Natural double 6 = automatic success and +5 SV. Both are
 * detected from the natural dice only.
 *
 * @param {Actor} actor - Casting actor.
 * @param {Item} castingClass - The casting class Item.
 * @param {number|null} [magicPower=null] - Effective Magic Power override.
 *   Null (the default) uses the PERMANENT composition
 *   (spellDamageMagicPower). When the SHARED temporary-modifier dialog ran,
 *   its enabled total IS the effective Magic Power: the dialog already
 *   contains the permanent parts, so they are never added twice.
 * @returns {Promise<{roll: Roll, natural: number, automaticFailure: boolean,
 *   automaticSuccess: boolean, magicPower: number, successValue: number}>}
 */
export async function rollSpellcastingCheck({ actor, castingClass, magicPower = null } = {}) {
  const roll = await new Roll("2d6").evaluate();
  const automaticFailure = isCriticalFailure(roll);
  const automaticSuccess = !automaticFailure && isNaturalDouble(roll, 6);
  // Without a dialog override the PERMANENT composition is the authority;
  // with one, the dialog's enabled total IS the effective Magic Power (the
  // permanent parts were already seeded into it — never added twice).
  const effectiveMagicPower = magicPower === null || magicPower === undefined
    ? spellDamageMagicPower(actor, castingClass)
    : Number(magicPower) || 0;
  const natural = naturalDiceTotal(roll);
  // On automatic failure the SV is meaningless (the spell fizzles); it is
  // reported as 0 and never used for resolution.
  const value = automaticFailure
    ? 0
    : computeSpellcastingValue({ natural, magicPower: effectiveMagicPower, automaticSuccess }).successValue;
  return { roll, natural, automaticFailure, automaticSuccess, magicPower: effectiveMagicPower, successValue: value };
}

/**
 * Permanent Magic Power parts of a caster, seeded into the SHARED temporary
 * modifier dialog (rules/roll-modifiers.mjs). The Spellcasting check is a
 * plain 2d6 (CR1 p. 159): every modifier — permanent or temporary — enters
 * the Success Value through the effective Magic Power, never the dice.
 * The composition mirrors spellDamageMagicPower (rules/spell-damage.mjs):
 * casting class level + Intelligence bonus + a LOCKED "Effects" row holding
 * the prepared effect ledger's skill.all + combat.magicPower entries — the
 * Spellcasting check is a Skill Check (CR I pp. 106/116), so an all-checks
 * rider like Freeze's -4 (CR III p. 166) enters the SV through the Magic
 * Power, and the row can never be toggled off in the dialog.
 * @param {Actor} actor - Casting actor.
 * @param {Item} castingClass - The casting class Item.
 * @returns {Array<{label: string, value: number, enabled: boolean, temporary: boolean, locked?: boolean}>}
 */
export function spellcastingMagicPowerParts(actor, castingClass) {
  return [
    { label: `${castingClass?.name ?? "Class"} level`, value: Number(castingClass?.system?.level ?? 0), enabled: true, temporary: false },
    { label: "Intelligence bonus", value: abilityBonus(actor?.system, "intelligence"), enabled: true, temporary: false },
    // Phase 10 (M21): combat.spellcasting joins the SV composition (the
    // Banish/Fear table penalty destination); it never affects damage Magic
    // Power (spellDamageMagicPower reads combat.magicPower alone).
    ...effectModifierParts(actor, ["skill.all", "combat.magicPower", "combat.spellcasting"])
  ];
}

// Ordinary opposed comparison (CR1 p. 168): the caster's SV must STRICTLY
// exceed the target's; a tie means the target resists.
export function casterValueExceeds(casterSuccessValue, targetSuccessValue) {
  return Number(casterSuccessValue) > Number(targetSuccessValue);
}

// ── Target resistance values ───────────────────────────────────────────────

/**
 * Effective Willpower of a character target: highest class level (the sheet's
 * Adventurer Level basis) + Spirit bonus + the prepared effect ledger's
 * resistance.willpower entry. Willpower is a Skill Check (CR I pp. 110/116),
 * so the ledger's `skill.all` entry (e.g. Freeze's -4, CR III p. 166) joins
 * too. Mirrors the sheet's calculation so sheets and resistance flow never
 * differ.
 * @param {Actor} actor - Character actor.
 * @returns {number}
 */
export function characterWillpower(actor, context = {}) {
  const level = [...(actor?.items || [])]
    .filter(item => item.type === "class")
    .reduce((highest, item) => Math.max(highest, Number(item.system?.level ?? 0)), 0);
  return level + abilityBonus(actor?.system, "spirit")
    + sw25EffectModifier(actor, "resistance.willpower")
    + sw25EffectModifier(actor, "skill.all")
    + sw25CleanClothesResistanceBonus(actor, "willpower", context.effectType);
}

/**
 * Effective Fortitude of a character target: highest class level + Vitality
 * bonus + the prepared effect ledger's resistance.fortitude entry. Fortitude
 * is a Skill Check (CR I pp. 110/116), so the ledger's `skill.all` entry
 * (e.g. Freeze's -4, CR III p. 166) joins too. This mirrors the sheet
 * calculation exactly, as characterWillpower does for Spirit and Willpower.
 * @param {Actor} actor - Character actor.
 * @returns {number}
 */
export function characterFortitude(actor, context = {}) {
  const level = [...(actor?.items || [])]
    .filter(item => item.type === "class")
    .reduce((highest, item) => Math.max(highest, Number(item.system?.level ?? 0)), 0);
  return level + abilityBonus(actor?.system, "vitality")
    + sw25EffectModifier(actor, "resistance.fortitude")
    + sw25EffectModifier(actor, "skill.all")
    + sw25CleanClothesResistanceBonus(actor, "fortitude", context.effectType);
}

/**
 * Parse a monster resistance stat in the X(Y) notation ("3 (10)"):
 * X = the active check modifier (2d6 + X), Y = the passive difficulty.
 * A bare number without parentheses carries only the active modifier.
 * @param {*} value - Raw stat string.
 * @returns {{active: number, passive: number|null}|null}
 */
export function parseMonsterResistance(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const paired = raw.match(/^(-?\d+)\s*\(\s*(-?\d+)\s*\)$/);
  if (paired) return { active: Number(paired[1]), passive: Number(paired[2]) };
  const bare = raw.match(/^(-?\d+)$/);
  return bare ? { active: Number(bare[1]), passive: null } : null;
}

// ── Resistance resolution (pure core) ──────────────────────────────────────

/**
 * Resolve ONE target's resistance. This is the ONLY place where resistance
 * types, difficulties and rolls are interpreted; the effect layer receives
 * the resulting `resisted` boolean plus the consequence flags it needs to
 * apply (`temporaryResisted`, and the Half pair `halfDamage`/`effectsNullified`).
 *
 * Inputs per type (CR1 pp. 167-169):
 *   - cant / none / unknown: no resistance roll exists; never resisted.
 *   - temporary: resolves through the SAME SV-comparison machinery as neg
 *     (CR II p. 128 does not restate the check; the Neg machinery at
 *     CR I pp. 100/168 supplies it — recorded interpretation). A SUCCESSFUL
 *     resistance never negates the spell: the effect still applies, clamped
 *     to 10 seconds (1 round) (CR II p. 128) — the outcome carries
 *     `temporaryResisted: true` while `resisted` stays false. A failed
 *     resistance applies the full duration.
 *   - optional: `decision` is the target's will to resist; a resisting
 *     target AUTOMATICALLY succeeds (the spell does not affect them).
 *   - neg / half: the caster's SV is compared with the target's resistance:
 *     * character: `roll` is the target's Willpower or Fortitude check
 *       (2d6 + the characteristic selected by the spell);
 *       natural double 1 is the resistance's automatic failure (the spell
 *       takes effect), natural double 6 its automatic success (resisted).
 *     * monster passive: `passiveDifficulty` is Y; the caster's SV must
 *       strictly exceed it.
 *     * monster active: `roll` is the monster's 2d6 + X with the same
 *       automatic results as a character's check.
 *   - half: a resisted target takes half damage (rounded up) and its extra
 *     effects are nullified (CR1 p. 170); the flags travel on the outcome.
 *
 * @param {object} input
 * @param {string|null} input.type - Approved resistance id (or null).
 * @param {number} [input.successValue] - The caster's SV (shared for all
 *   targets of one cast).
 * @param {Roll|{dice:Array,total:number}|null} [input.roll] - Target's
 *   resistance roll (neg/half, active mode).
 * @param {number|null} [input.passiveDifficulty] - Monster passive Y.
 * @param {boolean|null} [input.decision] - Optional resistance decision
 *   (true = the target wants to resist).
 * @returns {{type: string|null, resisted: boolean, temporaryResisted: boolean,
 *   automaticFailure: boolean, automaticSuccess: boolean, targetTotal: number|null,
 *   passiveDifficulty: number|null, halfDamage: boolean, effectsNullified: boolean,
 *   resistedReason: string}}
 */
export function resolveTargetResistance({ type, successValue = 0, roll = null, passiveDifficulty = null, decision = null } = {}) {
  const outcome = {
    type: type ?? null,
    resisted: false,
    temporaryResisted: false,
    automaticFailure: false,
    automaticSuccess: false,
    targetTotal: null,
    passiveDifficulty: null,
    halfDamage: false,
    effectsNullified: false,
    resistedReason: ""
  };
  if (type === "optional") {
    // The target's will alone decides: resisting targets automatically
    // succeed (CR1 p. 168).
    outcome.resisted = decision === true;
    outcome.resistedReason = outcome.resisted ? "The target rejected the spell (automatic resistance success)." : "The target accepted the spell.";
    return outcome;
  }
  if (type !== "neg" && type !== "half" && type !== "temporary") {
    // cant / none / unrecognized: no resistance roll exists.
    outcome.resistedReason = type === "none"
      ? "The spell is applied to an object or a point in space; it cannot be resisted."
      : "The spell cannot be resisted.";
    return outcome;
  }
  // neg / half / temporary: Success Value comparison against the target's
  // resistance.
  if (passiveDifficulty !== null && passiveDifficulty !== undefined) {
    const difficulty = Number(passiveDifficulty);
    outcome.passiveDifficulty = difficulty;
    outcome.resisted = !casterValueExceeds(successValue, difficulty);
    outcome.resistedReason = outcome.resisted
      ? `Passive difficulty ${difficulty} is not exceeded by SV ${successValue}.`
      : `SV ${successValue} exceeds the passive difficulty ${difficulty}.`;
    return finalizeOutcome(outcome, type);
  }
  if (!roll) {
    outcome.resistedReason = "No resistance roll was provided; the target resists.";
    outcome.resisted = true;
    return finalizeOutcome(outcome, type);
  }
  const automaticFailure = isCriticalFailure(roll);
  const automaticSuccess = !automaticFailure && isNaturalDouble(roll, 6);
  // The resistance total is the roll's FULL total (natural dice + the
  // character's Willpower/Fortitude or the monster's X modifier); the natural dice
  // alone are read only for the automatic results.
  const targetTotal = Number.isFinite(Number(roll?.total)) ? Number(roll.total) : naturalDiceTotal(roll);
  outcome.automaticFailure = automaticFailure;
  outcome.automaticSuccess = automaticSuccess;
  outcome.targetTotal = targetTotal;
  if (automaticFailure) {
    outcome.resisted = false;
    outcome.resistedReason = "The resistance roll is an automatic failure (natural double 1); the spell takes effect.";
    return finalizeOutcome(outcome, type);
  }
  if (automaticSuccess) {
    outcome.resisted = true;
    outcome.resistedReason = "The resistance roll is an automatic success (natural double 6); the spell does not take effect.";
    return finalizeOutcome(outcome, type);
  }
  outcome.resisted = !casterValueExceeds(successValue, targetTotal);
  outcome.resistedReason = outcome.resisted
    ? `Resistance total ${targetTotal} is not exceeded by SV ${successValue} (ties resist).`
    : `SV ${successValue} exceeds the resistance total ${targetTotal}.`;
  return finalizeOutcome(outcome, type);
}

// Half-specific consequences of a resisted outcome (CR1 p. 170): the damage
// is halved (rounded up at application) and every additional effect is
// nullified. Non-Half spells never carry the flags.
function finalizeHalf(outcome, type) {
  if (type === "half" && outcome.resisted) {
    outcome.halfDamage = true;
    outcome.effectsNullified = true;
  }
  return outcome;
}

// Phase 3b (CR II p. 128): a SUCCESSFUL Temporary resistance does not negate
// the spell — the effect still applies, clamped to 10 seconds (1 round).
// `resisted` keeps its "no effect at all" meaning, so every existing
// `!result.resisted` eligibility filter keeps working and the clamp rides on
// the distinct flag, exactly like the Half flags travel on the outcome
// (CR I p. 170 precedent). The resistedReason is overwritten here for
// temporary: the resistance outcome text ("the spell does not take effect")
// is wrong once the 1-round clamp applies.
function finalizeTemporary(outcome, type) {
  if (type === "temporary" && outcome.resisted) {
    outcome.temporaryResisted = true;
    outcome.resisted = false;
    outcome.resistedReason = "resisted (Temporary): the effect applies for 10 seconds (1 round) (CR II p. 128).";
  }
  return outcome;
}

function finalizeOutcome(outcome, type) {
  finalizeHalf(outcome, type);
  finalizeTemporary(outcome, type);
  return outcome;
}

// ── Target collection and dialogs ──────────────────────────────────────────

function castTargetsFromTokens() {
  // Unlinked tokens expose a synthetic (ephemeral) actor via token.actor; the
  // sw25Effect system always works on the persistent base Actor (spec
  // 2026-11-27-unlinked-token-effects-design.md), so every targeted token is
  // canonicalized here — resistance targets, effect owners and Dispel owners
  // all flow from this list.
  return [...(game?.user?.targets ?? [])].map(token => sw25ActorFromToken(token)).filter(Boolean);
}

// Default Optional dialog (foundry.applications.api.DialogV2): each target
// decides independently, AFTER the Spellcasting check and BEFORE the spell's
// consequences. Closing the dialog is a non-blocking answer: the cast is
// never stalled, and an absent decision means the target accepts (CR1
// p. 168 leaves the will to the target; a silent target is treated as
// accepting rather than as an invented refusal).
async function defaultAskOptional(target, spell) {
  const DialogV2 = foundry?.applications?.api?.DialogV2;
  if (typeof DialogV2?.wait !== "function") return false;
  const answer = await DialogV2.wait({
    window: { title: `${target.name} — Resistance: Optional` },
    modal: true,
    content: `<p>Does <strong>${escape(target.name)}</strong> accept the effect of <strong>${escape(spell.name)}</strong>?</p><p class="notes">Accepting applies the spell. Rejecting means the target resists and automatically succeeds.</p>`,
    buttons: [
      { action: "accept", label: "Accept (affected)", default: true },
      { action: "reject", label: "Reject (resist)" }
    ]
  });
  return answer === "reject";
}

const DEFAULT_DIALOGS = {
  askOptional: defaultAskOptional,
  selectSingleTarget: defaultSelectSingleTarget,
  selectEffectChoice: defaultSelectEffectChoice,
  // Task 7: the rules-stated activation check rolls through the same seam as
  // every other cast-time interaction — the sheet roll pattern (2d6 + the
  // composed skill modifier); tests stub it for deterministic outcomes.
  rollActivationCheck: defaultRollActivationCheck,
  // Phase 11a (M25): the pre-cost option dialog (mako stones, mode tables,
  // extras, variants, MP Save adjustments) through the shared seam.
  declareCastOptions: sw25BuildCastOptionDialog,
  declareEquipmentEnchantment: defaultDeclareEquipmentEnchantment,
  declareCleanClothesGarment: defaultDeclareCleanClothesGarment
};

async function defaultDeclareEquipmentEnchantment({ spell, elementOptions, sections, pair, targets }) {
  const DialogV2 = foundry?.applications?.api?.DialogV2;
  if (typeof DialogV2?.wait !== "function") return null;
  if (pair) {
    const options = (Array.isArray(targets) ? targets : []).map((target, index) => {
      const uuid = target?.uuid ?? target?.id ?? "";
      return `<label class="checkbox"><input type="radio" name="dullTargetUuid" value="${escape(uuid)}"${index === 0 ? " checked" : ""}> ${escape(target?.name ?? uuid)}</label>`;
    }).join("");
    const answer = await DialogV2.wait({
      window: { title: `${spell.name} — Declare enchantment` },
      modal: true,
      rejectClose: false,
      content: `<p>Choose which target receives <strong>Dull Weapon</strong>; the other receives <strong>Enchant Weapon</strong>. If Dull Weapon is ineffective, Enchant Weapon is also ineffective.</p><form><div class="form-group form-fields">${options}</div></form>`,
      buttons: [{
        action: "declare",
        label: "Cast",
        default: true,
        callback: (_event, button) => {
          const form = button.closest("dialog")?.querySelector("form");
          if (!form) return null;
          return { dullTargetUuid: form.elements.dullTargetUuid?.value };
        }
      }, { action: "cancel", label: "Cancel" }]
    });
    return answer && typeof answer === "object" ? answer : null;
  }
  const needsElement = Array.isArray(elementOptions) && elementOptions.length > 0;
  const needsSection = Array.isArray(sections) && sections.length > 1;
  const elementField = needsElement
    ? `<div class="form-group"><label>Element</label><select name="element">${elementOptions
      .map(value => `<option value="${escape(value)}">${escape(value)}</option>`).join("")}</select></div>`
    : "";
  const sectionField = needsSection
    ? `<div class="form-group"><label>Section</label><select name="combatStyleId">${sections
      .map(section => `<option value="${escape(section.id)}">${escape(section.name)}</option>`).join("")}</select></div>`
    : "";
  const answer = await DialogV2.wait({
    window: { title: `${spell.name} — Declare enchantment` },
    modal: true,
    rejectClose: false,
    content: `<p>Declare the required weapon treatment before paying MP.</p><form>${elementField}${sectionField}</form>`,
    buttons: [{
      action: "declare",
      label: "Cast",
      default: true,
      callback: (_event, button) => {
        const form = button.closest("dialog")?.querySelector("form");
        if (!form) return null;
        return {
          ...(needsElement ? { element: form.elements.element?.value } : {}),
          ...(needsSection ? { combatStyleId: form.elements.combatStyleId?.value } : {})
        };
      }
    }, { action: "cancel", label: "Cancel" }]
  });
  return answer && typeof answer === "object" ? answer : null;
}

function castTargetKeyOf(target) {
  return target?.uuid ?? target?.id ?? null;
}

function cleanClothesBinding(spell) {
  const rows = bindingsForSpell(typeof spell === "string" ? spell : spell?.name)?.mechanics ?? [];
  const m20 = rows.find(row => row?.id === "M20");
  return m20?.reviewState === "rule-validated" && m20.provisional !== true
    && m20.params?.scope === "garment" && m20.params?.exactItem === true
    ? m20 : null;
}

async function defaultDeclareCleanClothesGarment({ spell, target, items }) {
  const DialogV2 = foundry?.applications?.api?.DialogV2;
  if (typeof DialogV2?.wait !== "function") return null;
  const options = items.map((item, index) =>
    `<label class="checkbox"><input type="radio" name="itemUuid" value="${escape(item.uuid)}"${index === 0 ? " checked" : ""}> ${escape(item.name ?? item.uuid)} (${escape(item.type)})</label>`
  ).join("");
  const answer = await DialogV2.wait({
    window: { title: `${spell.name} — Choose garment` },
    modal: true,
    rejectClose: false,
    content: `<p>Choose the exact cloth or garment for <strong>${escape(target.name)}</strong>. This effect will not transfer to another Item. Cleaning and repair remain manual.</p><form><div class="form-group form-fields">${options}</div></form>`,
    buttons: [{
      action: "choose",
      label: "Choose garment",
      default: true,
      callback: (_event, button) => {
        const form = button.closest("dialog")?.querySelector("form");
        return form?.elements?.itemUuid?.value ?? null;
      }
    }, { action: "cancel", label: "Cancel" }]
  });
  return typeof answer === "string" ? answer : null;
}

async function declareCleanClothesGarmentStep({ spell, targets = [], dialogs = {} }) {
  if (!cleanClothesBinding(spell)) return { itemUuid: null };
  if (!Array.isArray(targets) || targets.length !== 1 || !targets[0]) {
    const reason = `${spell.name} was not applied: choose one target with an owned cloth or garment Item.`;
    warn(reason);
    return { unavailable: true, reason };
  }
  const target = targets[0];
  const ownedItems = target.items instanceof Map
    ? [...target.items.values()]
    : Array.isArray(target.items)
      ? target.items
      : Array.isArray(target.items?.contents) ? target.items.contents : [];
  const items = ownedItems.filter(item =>
    item && ["equipment", "armour"].includes(item.type)
    && typeof item.uuid === "string" && item.uuid.trim() !== ""
  );
  if (!items.length) {
    const reason = `${spell.name} was not applied: ${target.name} has no owned equipment or armour Item to select.`;
    warn(reason);
    return { unavailable: true, reason };
  }
  const declare = dialogs?.declareCleanClothesGarment ?? defaultDeclareCleanClothesGarment;
  const selectedUuid = await declare({ spell, target, items });
  if (typeof selectedUuid !== "string" || !items.some(item => item.uuid === selectedUuid)) {
    return { cancelled: true };
  }
  return { itemUuid: selectedUuid };
}

async function declareEquipmentEnchantmentStep({ actor, spell, targets = [], dialogs = {} }) {
  const pair = sw25SpellEquipmentEnchantmentPair(spell);
  if (pair) {
    const candidates = (Array.isArray(targets) ? targets : []).filter(Boolean);
    const keys = candidates.map(castTargetKeyOf);
    if (candidates.length !== 2 || keys.some(key => !key) || new Set(keys).size !== 2) {
      warn(`${spell.name} requires exactly two distinct targets.`);
      return { cancelled: true };
    }
    const declare = dialogs?.declareEquipmentEnchantment || DEFAULT_DIALOGS.declareEquipmentEnchantment;
    const selected = await declare({ actor, spell, pair, targets: candidates });
    if (!selected || typeof selected !== "object" || Array.isArray(selected)) return { cancelled: true };
    const dullTargetUuid = selected.dullTargetUuid;
    if (typeof dullTargetUuid !== "string" || !keys.includes(dullTargetUuid)) return { cancelled: true };
    const dullTarget = candidates.find(target => castTargetKeyOf(target) === dullTargetUuid);
    const enchantTarget = candidates.find(target => castTargetKeyOf(target) !== dullTargetUuid);
    if (!dullTarget || !enchantTarget) return { cancelled: true };
    return {
      paired: {
        targets: [dullTarget, enchantTarget],
        payloadByTargetUuid: {
          [dullTargetUuid]: pair.dull,
          [castTargetKeyOf(enchantTarget)]: pair.enchant
        }
      }
    };
  }
  const base = sw25SpellEquipmentEnchantment(spell);
  if (!base) return { payload: null };
  const elementOptions = sw25SpellEquipmentEnchantmentChoices(spell);
  const sections = base.defenseBonus ? sw25EquipmentEnchantmentSections(actor) : [];
  const needsElement = Boolean(elementOptions?.length);
  const needsSection = sections.length > 1;
  if (!needsElement && !needsSection) return { payload: base };
  const declare = dialogs?.declareEquipmentEnchantment || DEFAULT_DIALOGS.declareEquipmentEnchantment;
  const selected = await declare({ actor, spell, elementOptions, sections });
  if (!selected || typeof selected !== "object" || Array.isArray(selected)) return { cancelled: true };
  const element = needsElement ? selected.element : base.element;
  if (needsElement && !elementOptions.includes(element)) return { cancelled: true };
  const combatStyleId = needsSection ? selected.combatStyleId : undefined;
  if (needsSection && !sections.some(section => section.id === combatStyleId)) return { cancelled: true };
  const payload = {
    ...base,
    ...(element ? { element } : {}),
    ...(combatStyleId ? { combatStyleId } : {})
  };
  return { payload };
}

// The plain skill roll: the modifier is composed ONCE by
// rollSw25SpellSkillCheck (ability bonus + class level + the effect ledger)
// and handed here; the dice are plain 2d6 exactly like every sheet roll.
async function defaultRollActivationCheck({ modifier }) {
  return new Roll(`2d6 + ${modifier}`).evaluate();
}

// Target labels that name exactly ONE creature/object (spell-data.mjs
// parseSpellTarget). A selection of several tokens is never silently widened
// to all of them: the caster declares which one is meant.
const SINGLE_CREATURE_TARGETS = new Set(["character", "character-x", "entire-character", "object", "touch"]);

// Default single-target pick (DialogV2.wait per the official v14 docs: it
// resolves to the button's callback return value, or to null when the dialog
// is dismissed; the callback reads the checked radio through
// `button.form.elements.<name>.value`, per the documented example).
async function defaultSelectSingleTarget({ spell, candidates }) {
  const DialogV2 = foundry?.applications?.api?.DialogV2;
  if (typeof DialogV2?.wait !== "function") {
    ui.notifications.warn(`${spell.name} targets one character; the first selected token is used.`);
    return candidates[0];
  }
  const options = candidates.map((actor, index) =>
    `<label class="checkbox"><input type="radio" name="target" value="${index}"${index === 0 ? " checked" : ""}> ${escape(actor.name)}</label>`
  ).join("");
  const chosen = await DialogV2.wait({
    window: { title: `${spell.name} — Choose one target` },
    modal: true,
    content: `<p><strong>${escape(spell.name)}</strong> affects one character, but several tokens are selected. Choose which one it targets.</p><form><div class="form-group form-fields">${options}</div></form>`,
    buttons: [
      { action: "choose", label: "Cast", default: true, callback: (_event, button) => button.form.elements.target.value },
      { action: "cancel", label: "Cancel" }
    ]
  });
  // Dismissed (null), the Cancel button (no callback → its action id
  // "cancel"), or any value that is not a radio index: all mean "no target
  // chosen". Number("") === 0 would otherwise silently pick the first token.
  if (typeof chosen !== "string" || !/^\d+$/.test(chosen)) return null;
  return candidates[Number(chosen)] ?? null;
}

// Default cast-time rider choice (DialogV2.wait per the official v14 docs,
// same pattern as defaultSelectSingleTarget): the caster picks ONE of the
// spell's registered `choices` alternatives (Petrovenom — Monstrous Lore
// p. 22: Dexterity OR Agility; Paralyze — CR I p. 221: Accuracy OR Evasion).
// Dismissing the dialog or an invalid answer means "no choice": the caller
// then skips the persistent component of this cast rather than inventing a
// pick. Number("") === 0 would otherwise silently pick the first
// alternative.
async function defaultSelectEffectChoice({ spell, alternatives }) {
  const DialogV2 = foundry?.applications?.api?.DialogV2;
  if (typeof DialogV2?.wait !== "function") {
    warn(`${spell.name} requires a rider choice, but no dialog is available; its persistent component is skipped.`);
    return null;
  }
  const options = alternatives.map((changes, index) => {
    const label = changes.map(change => {
      const target = resolveSw25EffectTargetKey(change.key)?.target;
      return `${target?.label ?? change.key} ${signedValue(change.value)}`;
    }).join(", ");
    return `<label class="checkbox"><input type="radio" name="choice" value="${index}"${index === 0 ? " checked" : ""}> ${escape(label)}</label>`;
  }).join("");
  const chosen = await DialogV2.wait({
    window: { title: `${spell.name} — Choose the effect` },
    modal: true,
    content: `<p><strong>${escape(spell.name)}</strong> applies one of the following to every affected target. Choose which:</p><form><div class="form-group form-fields">${options}</div></form>`,
    buttons: [
      { action: "choose", label: "Cast", default: true, callback: (_event, button) => button.form.elements.choice.value },
      { action: "cancel", label: "Cancel" }
    ]
  });
  if (typeof chosen !== "string" || !/^\d+$/.test(chosen)) return null;
  return alternatives[Number(chosen)] ?? null;
}

// Pre-cost target declaration for the cast flows. `targets: null` means "no
// opinion, use the existing target resolution"; a cancelled pick aborts the
// cast with no side effects (the declaration precedes the MP cost).
async function declareSingleTarget({ actor, spell, dialogs }) {
  if (isDoubleStomp(spell) || regenerationSpellData(spell)) return { targets: null };
  const target = spell?.system?.target;
  if (target === "caster") return { targets: [actor] };
  if (typeof target !== "string" || !SINGLE_CREATURE_TARGETS.has(target)) return { targets: null };
  const selectedTokens = castTargetsFromTokens();
  if (selectedTokens.length <= 1) return { targets: null };
  // Several tokens may belong to the SAME actor: one actor is one candidate,
  // and it is that one actor the spell affects (no pick needed).
  const selected = [...new Set(selectedTokens)];
  if (selected.length === 1) return { targets: [selected[0]] };
  const selectSingleTarget = dialogs.selectSingleTarget || DEFAULT_DIALOGS.selectSingleTarget;
  const chosen = await selectSingleTarget({ spell, candidates: selected });
  if (!chosen) return { cancelled: true };
  return { targets: [chosen] };
}

async function declareSummonFairyStep({ spell, dialogs = {} } = {}) {
  if (!sw25SummonFairyCastForSpell(spell?.name)) return null;
  return sw25DeclareSummonFairy({
    spell,
    dialogs: { selectFairy: dialogs?.selectFairy },
    env: dialogs?.entityEnv ?? {}
  });
}

// Phase 11a (M25): the pre-cost option step. Only runs when the cast offers
// cost options (a promoted M25 binding, the Summon Fairy family, or a usable
// mako stone); a cancelled option dialog aborts the cast before any payment.
// The dialog contract resolves to `{ castOptions } | null` — this step
// unwraps the declared options for the validate/settle calls.
async function declareCastOptionsStep({ actor, spell, castingClass, targets, dialogs }) {
  if (!sw25SpellHasCostOptions(spell, actor)) return { castOptions: {} };
  const declareCastOptions = dialogs?.declareCastOptions || DEFAULT_DIALOGS.declareCastOptions;
  const result = await declareCastOptions({ actor, spell, castingClass, targets, dialogs, env: dialogs?.entityEnv ?? {} });
  if (!result) return null;
  return sw25NormalizeCastOptions(spell, result.castOptions ?? {});
}

/**
 * Resolve the resistance of EVERY target of one cast. The caster's
 * Spellcasting check is shared; each target is resolved individually and the
 * results are independent (CR1 p. 168).
 * @param {object} input
 * @param {Actor} input.caster - Casting actor.
 * @param {object} input.spell - Spell Item document.
 * @param {string|null} input.resistanceType - Approved resistance id.
 * @param {number} input.successValue - The cast's SV.
 * @param {Actor[]} input.targets - Resolved target actors.
 * @param {object} [input.dialogs] - Optional-resistance dialog overrides (tests).
 *   Monster defense needs no dialog: each monster's activeCombatRolls
 *   configuration is resolved through the shared combat mode resolver.
 * @returns {Promise<Array<{target: Actor, type: string|null, resisted: boolean,
 *   temporaryResisted: boolean, automaticFailure: boolean, automaticSuccess: boolean,
 *   targetTotal: number|null, halfDamage: boolean, effectsNullified: boolean,
 *   summary: string}>>}
 */
export async function resolveCastTargets(args = {}) {
  const targets = Array.isArray(args.targets) ? args.targets : [];
  const pair = sw25SpellEquipmentEnchantmentPair(args.spell);
  if (!pair || targets.length !== 2) return resolveCastTargetsIndividually(args);
  // Balance Weapon (Magus Arts p. 96): the Dull Weapon application resolves
  // first. If that target resists, the Enchant Weapon application is also
  // ineffective and the second target makes no separate resistance roll.
  const [dullTarget, enchantTarget] = targets;
  const [dullResult] = await resolveCastTargetsIndividually({ ...args, targets: [dullTarget] });
  const results = dullResult ? [dullResult] : [];
  if (dullResult?.resisted) {
    results.push(linkedEquipmentEnchantmentFailure(enchantTarget, args.spell));
    return results;
  }
  return [...results, ...await resolveCastTargetsIndividually({ ...args, targets: [enchantTarget] })];
}

function linkedEquipmentEnchantmentFailure(target, spell) {
  return {
    target,
    type: getSpellResistance(spell),
    resisted: true,
    temporaryResisted: false,
    automaticFailure: false,
    automaticSuccess: false,
    targetTotal: null,
    passiveDifficulty: null,
    halfDamage: false,
    effectsNullified: false,
    resistedReason: "[Dull Weapon] was ineffective, so [Enchant Weapon] is also ineffective.",
    statusClass: "sw25-resistance-resisted",
    linkedToDullWeapon: true,
    summary: `<strong>${escape(target.name)}: ineffective!</strong> [Dull Weapon] was ineffective, so [Enchant Weapon] is also ineffective.`
  };
}

async function resolveCastTargetsIndividually({ caster, spell, resistanceType, successValue, targets, dialogs = {} } = {}) {
  const askOptional = dialogs.askOptional || DEFAULT_DIALOGS.askOptional;
  // The structured spell field is the sole source of truth: false or absent
  // preserves the established Willpower default; true selects Fortitude.
  const defenseKey = spell?.system?.usesFortitude === true ? "fortitude" : "willpower";
  const defenseCharacteristic = defenseKey === "fortitude" ? "Fortitude" : "Willpower";
  // Phase 3 (M02): the reviewed binding's creature gate excludes targets of
  // an excluded type from the spell's effect entirely — before any
  // resistance resolution (an excluded creature is unaffected, not
  // "resisted"; CR II p. 176 "has no effect on"). The express allowance
  // (allowedTypes, CR III p. 139) wins over the exclusion.
  const creatureGate = sw25SpellCreatureGate(spell?.name);
  const results = [];
  for (const target of targets) {
    if (!target) continue;
    if (sw25TargetIsExcluded(target, creatureGate)) {
      results.push({
        target,
        excluded: true,
        resisted: false,
        temporaryResisted: false,
        resistedReason: "excluded creature type",
        statusClass: "sw25-resistance-excluded",
        summary: `${escape(target.name)} is unaffected — excluded creature type`
      });
      continue;
    }
    if (resistanceType === "optional") {
      const wantsResist = await askOptional(target, spell);
      const outcome = resolveTargetResistance({ type: resistanceType, decision: wantsResist });
      results.push({ target, ...outcome, summary: optionalSummary(target, outcome) });
      continue;
    }
    if (resistanceType !== "neg" && resistanceType !== "half" && resistanceType !== "temporary") {
      const outcome = resolveTargetResistance({ type: resistanceType, successValue });
      results.push({ target, ...outcome, summary: plainSummary(target, outcome, resistanceType) });
      continue;
    }
    // neg / half / temporary: the target's own resistance. Each monster uses
    // its own activeCombatRolls configuration through the SAME resolver as
    // combat. A missing configuration follows combat's established passive
    // default. (Temporary resolves through the same machinery: a SUCCESSFUL
    // resistance comes back as `temporaryResisted` — the effect still applies
    // for 1 round, CR II p. 128.)
    if (target.type === "monster") {
      const mode = resolveMonsterRollMode(undefined, target);
      const parsed = parseMonsterResistance(target.system?.[defenseKey]);
      if (mode === "passive" && parsed?.passive !== null && parsed?.passive !== undefined) {
        const passiveBonus = sw25CleanClothesResistanceBonus(target, defenseKey, spell?.system?.effectType);
        const outcome = resolveTargetResistance({ type: resistanceType, successValue, passiveDifficulty: parsed.passive + passiveBonus });
        results.push({ target, mode, ...outcome, summary: passiveMonsterSummary(target, outcome, resistanceType, defenseCharacteristic) });
        continue;
      }
      // Existing resistance-data fallback: when no passive Y is available,
      // the active X roll remains the only usable resistance resolution.
      // Resistance is a Skill Check (CR I pp. 100/110/116), so the ledger's
      // `skill.all` entry (e.g. Freeze's -4, CR III p. 166) joins the roll.
      const modifier = (parsed?.active ?? 0) + sw25EffectModifier(target, "skill.all")
        + sw25CleanClothesResistanceBonus(target, defenseKey, spell?.system?.effectType);
      const roll = await new Roll(`2d6 + ${modifier}`).evaluate();
      const outcome = resolveTargetResistance({ type: resistanceType, successValue, roll });
      await roll.toMessage({
        speaker: ChatMessage.getSpeaker({ actor: target }),
        flavor: `${escape(target.name)} — ${defenseCharacteristic} (active resistance, 2d6 + ${modifier})`
      });
      results.push({ target, mode: "active", ...outcome, summary: activeSummary(target, outcome, resistanceType, defenseCharacteristic) });
      continue;
    }
    const resistanceContext = { effectType: spell?.system?.effectType ?? null };
    const modifier = defenseKey === "fortitude"
      ? characterFortitude(target, resistanceContext)
      : characterWillpower(target, resistanceContext);
    const roll = await new Roll(`2d6 + ${modifier}`).evaluate();
    const outcome = resolveTargetResistance({ type: resistanceType, successValue, roll });
    await roll.toMessage({
      speaker: ChatMessage.getSpeaker({ actor: target }),
      flavor: `${escape(target.name)} — ${defenseCharacteristic} (resistance, 2d6 + ${modifier})`
    });
    results.push({ target, mode: "active", ...outcome, summary: activeSummary(target, outcome, resistanceType, defenseCharacteristic) });
  }
  return results;
}

// Concise, target-specific presentation of the ALREADY RESOLVED outcome.
// Active defense displays its actual roll total; passive defense displays
// the fixed difficulty used. The characteristic is supplied by the branch
// that performed the resolution, never inferred from the spell's metadata.
function targetResolutionSummary(target, outcome, resistanceType, defenseCharacteristic = null) {
  const defenseValue = outcome.passiveDifficulty ?? outcome.targetTotal;
  const defense = defenseCharacteristic && defenseValue !== null && defenseValue !== undefined
    ? ` (${escape(defenseCharacteristic)} ${escape(defenseValue)})`
    : "";
  // Phase 3b: THREE outcomes — "affected" (full effect), "resisted" (no
  // effect at all) and "resisted (Temporary)" (the resistance succeeded, yet
  // the spell still applies for 10 seconds / 1 round, CR II p. 128).
  const result = outcome.temporaryResisted ? "resisted (Temporary)" : outcome.resisted ? "resisted" : "affected";
  const consequences = [];
  if (outcome.temporaryResisted) {
    consequences.push("The effect applies for 10 seconds (1 round).");
  }
  if (outcome.halfDamage) {
    consequences.push("The target takes half damage.");
  } else if (!outcome.resisted && resistanceType === "half") {
    consequences.push("The target takes full damage.");
  } else if (outcome.resisted) {
    consequences.push("The spell has no effect.");
  }
  if (outcome.effectsNullified) consequences.push("Additional effects are nullified.");
  if (outcome.automaticSuccess) consequences.push("The resistance was an automatic success (natural double 6).");
  if (outcome.automaticFailure) consequences.push("The resistance was an automatic failure (natural double 1).");
  return `<strong>${escape(target.name)}${defense} ${result}!</strong>${consequences.length ? ` ${consequences.join(" ")}` : ""}`;
}

function optionalSummary(target, outcome) {
  return targetResolutionSummary(target, outcome, "optional");
}

function plainSummary(target, outcome, resistanceType) {
  return targetResolutionSummary(target, outcome, resistanceType);
}

function passiveMonsterSummary(target, outcome, resistanceType, defenseCharacteristic) {
  return targetResolutionSummary(target, outcome, resistanceType, defenseCharacteristic);
}

function activeSummary(target, outcome, resistanceType, defenseCharacteristic) {
  return targetResolutionSummary(target, outcome, resistanceType, defenseCharacteristic);
}

// ── Dispel Magic forced removal (T6.1/T6.2, DEC-7) ─────────────────────────
//
// Dispel Magic's printed target is "1 spell", not a creature: the normal
// target-resistance phase does NOT run (the user-approved reading of the
// printed `Resistance: Neg` — the only opposed check is the Success Value
// comparison of CR I pp. 166-167). The selected tokens identify the effect
// OWNERS; the cast can remove exactly ONE effect in total (CR I p. 167:
// "only one magic or effect can be removed").
//
// T6.1 corrections:
//   - The targeted effect is DECLARED BEFORE the Spellcasting check (CR I
//     p. 167: "The removing side must declare in advance which effect they
//     want to remove"), so the chooser never runs with the attempt's SV
//     already known.
//   - Passive Success Values are NEVER shown before the attempt, and
//     `system.gmOnly` effects are invisible to non-GM users throughout the
//     whole flow (selection AND result card).
//   - The declaration transports only `{actorUuid, effectId}`; the effect is
//     re-validated against the CURRENT documents when the result is
//     processed, so a stale or forged selection removes nothing.

function cancellationEffectName(effect) {
  return effect?.name ?? effect?.system?.family ?? "Effect";
}

/** The declaration of one effect: an opaque reference, never the document. */
function cancellationSelection(candidate) {
  return { actorUuid: candidate?.target?.uuid ?? null, effectId: candidate?.effect?.id ?? null };
}

/**
 * The eligible and ineligible system effects of the selected owners.
 * `gmOnly` effects are filtered out for non-GM users BEFORE any reporting, so
 * neither the declaration list nor the result card can reveal them.
 */
function collectDispelCandidates(owners) {
  const includeGmOnly = game?.user?.isGM === true;
  const eligible = [];
  const ineligible = [];
  const emptyOwners = [];
  for (const target of owners) {
    const candidates = collectCancellationCandidates(target, "dispel", undefined, { includeGmOnly });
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

/**
 * Default declaration dialog. It runs BEFORE the roll and lists only effect
 * names and owners — never a Success Value. Cancelling the dialog aborts the
 * cast before the MP cost; "Do not remove any" casts without a declaration.
 */
async function defaultDeclareCancellationEffect({ candidates }) {
  const DialogV2 = foundry?.applications?.api?.DialogV2;
  if (typeof DialogV2?.wait !== "function") return { selection: null };
  const buttons = candidates.map((candidate, index) => ({
    action: `effect-${index}`,
    label: `${escape(candidate.target?.name ?? "Target")}: ${escape(cancellationEffectName(candidate.effect))}`
  }));
  buttons.push({ action: "none", label: "Do not remove any" });
  const answer = await DialogV2.wait({
    window: { title: "Dispel Magic" },
    modal: true,
    content: "<p>Declare the one effect targeted by <strong>Dispel Magic</strong> BEFORE the Spellcasting check (CR I p. 167). The effects' Success Values are not shown.</p>",
    buttons
  });
  if (answer === "none") return { selection: null };
  const index = typeof answer === "string" && answer.startsWith("effect-")
    ? Number.parseInt(answer.slice("effect-".length), 10)
    : -1;
  if (!Number.isInteger(index) || index < 0 || index >= candidates.length) return { cancelled: true };
  return { selection: cancellationSelection(candidates[index]) };
}

/**
 * Declare the single effect a Dispel Magic cast targets, BEFORE the check.
 * @param {object} input
 * @param {Actor[]} input.targets - Effect owners.
 * @param {object} [input.dialogs] - `declareEffect({ candidates })` override
 *   returning `{selection: {actorUuid, effectId}|null}` or `{cancelled:true}`.
 * @returns {Promise<{cancelled: boolean, selection: object|null}>}
 */
export async function declareDispelCancellation({ targets, dialogs = {} } = {}) {
  const owners = (targets ?? []).filter(Boolean);
  const { eligible } = collectDispelCandidates(owners);
  if (!eligible.length) return { cancelled: false, selection: null };
  const declareEffect = dialogs.declareEffect || defaultDeclareCancellationEffect;
  const answer = await declareEffect({ candidates: eligible });
  if (answer?.cancelled === true) return { cancelled: true, selection: null };
  const selection = answer?.selection ?? null;
  if (!selection || typeof selection.actorUuid !== "string" || typeof selection.effectId !== "string") {
    return { cancelled: false, selection: null };
  }
  return { cancelled: false, selection };
}

function cancellationStatusLine(target, effectName, text, { cancelled = false, pending = false, ineligible = true } = {}) {
  const statusClass = pending
    ? "sw25-resistance-pending"
    : cancelled
      ? "sw25-resistance-affected"
      : "sw25-resistance-resisted";
  return {
    target,
    cancellation: true,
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
    statusClass
  };
}

/**
 * Resolve a Dispel Magic cast against the DECLARED effect of the selected
 * effect owners. Ineligible effects are reported and NEVER compared; the
 * declaration is re-validated against the current documents, and the final
 * verdict is the GM-authoritative relay `cancel` ack (E5-1 architecture): a
 * RECORDED Success Value is compared locally only to avoid a round trip when
 * the attempt already resists, an UNRECORDED one is determined by the GM at
 * authorization time (CR I p. 167 — the requester never transports a value),
 * and only a beaten effect is removed through the EffectService `cancel`
 * operation.
 *
 * A cast with NO selected owner produces NO result lines at all: the cast is
 * resolved and its cost paid, and the card carries no verdict (always-cast
 * principle, 2026-12-07) — the GM manages the outcome.
 *
 * @param {object} input
 * @param {Actor[]} input.targets - Effect owners (selected tokens).
 * @param {number} input.successValue - The cast's Success Value.
 * @param {boolean} [input.automaticSuccess=false] - Natural double 6.
 * @param {{actorUuid: string, effectId: string}|null} [input.declared] - The
 *   effect declared BEFORE the roll; null removes nothing.
 * @param {Actor} [input.caster] - The casting actor (owner of the relay
 *   request; its UUID authorizes the cancellation).
 * @param {object} [input.dialogs] - Reserved for dialog overrides.
 * @returns {Promise<Array<object>>} Presentation results for the cast card.
 */
export async function resolveDispelCancellation({ targets, successValue, automaticSuccess = false, declared = null, caster = null, dialogs = {} } = {}) {
  const owners = (targets ?? []).filter(Boolean);
  // Always-cast principle (2026-12-07): without a selected owner the cast is
  // resolved and its cost paid — the card carries NO cancellation context and
  // NO verdict; the GM manages any outcome.
  if (!owners.length) return [];
  const results = [];

  // Eligibility first: ineligible effects are reported and never compared.
  const { eligible, ineligible, emptyOwners } = collectDispelCandidates(owners);
  for (const target of emptyOwners) {
    results.push(cancellationStatusLine(target, "No effects", "there is no system effect to target.", { pending: true }));
  }
  for (const candidate of ineligible) {
    results.push(cancellationStatusLine(
      candidate.target,
      cancellationEffectName(candidate.effect),
      `cannot be removed (${escape(candidate.eligibility.reasons.join(" "))}).`,
      { pending: true }
    ));
  }
  const reportUntargeted = except => {
    for (const candidate of eligible.filter(entry => entry !== except)) {
      results.push(cancellationStatusLine(candidate.target, cancellationEffectName(candidate.effect), "was not targeted and remains in place.", { pending: true, ineligible: false }));
    }
  };
  if (!eligible.length) return results;

  // CR I p. 167: "only one magic or effect can be removed", and the effect is
  // declared in advance. Without a declaration nothing is compared.
  if (!declared) {
    reportUntargeted(null);
    return results;
  }

  // Re-validate the declaration against the CURRENT documents: an unknown,
  // stale, hidden or ineligible reference is rejected, never trusted.
  const chosen = eligible.find(candidate =>
    candidate.target?.uuid === declared.actorUuid && candidate.effect?.id === declared.effectId);
  if (!chosen) {
    const owner = owners.find(target => target?.uuid === declared.actorUuid) ?? null;
    results.push(cancellationStatusLine(
      owner,
      "Declared effect",
      "the declared effect is no longer a valid target of this cast (it was removed, is not eligible, or is not visible to you). Nothing was removed.",
      { pending: true }
    ));
    reportUntargeted(null);
    return results;
  }

  // Success Value authority (CR I p. 167): a RECORDED SV is compared locally —
  // the local comparison only avoids a round trip when it already resists. An
  // UNRECORDED SV is determined AGAIN by the GM at authorization time: the
  // requester never proposes it, so the request goes straight to the relay
  // without a transported value.
  const recorded = effectRecordedSuccessValue(chosen.effect.system);
  let attempt = null;
  if (automaticSuccess || recorded !== null) {
    attempt = resolveCancellationAttempt({
      mechanism: "dispel",
      attemptSuccessValue: successValue,
      system: chosen.effect.system,
      automaticSuccess
    });
    if (!attempt.cancelled) {
      results.push({
        ...cancellationStatusLine(chosen.target, cancellationEffectName(chosen.effect), escape(attempt.reason), { pending: true, ineligible: false }),
        cancellationEligible: true,
        countsForOutcome: true,
        selected: true,
        cancelled: false,
        resisted: true,
        attemptSuccessValue: Number(successValue),
        effectSuccessValue: attempt.effectSuccessValue,
        automaticSuccess: attempt.automaticSuccess,
        automaticFailure: false
      });
      reportUntargeted(chosen);
      return results;
    }
  }

  // The relay's `cancel` operation is the authoritative resolution: the GM
  // revalidates eligibility, recovers an unrecorded SV itself (CR I p. 167)
  // and owns the removal. The ack decides the card line.
  const outcome = await requestSw25EffectOperation("cancel", {
    actorUuid: chosen.target.uuid,
    effectId: chosen.effect.id,
    casterUuid: caster?.uuid ?? null,
    mechanism: "dispel",
    attemptSuccessValue: Number(successValue),
    automaticSuccess
  });
  let cancelled = false;
  let note = "";
  let text;
  if (outcome?.ok === true && outcome.code === "cancelled") {
    cancelled = true;
    text = typeof outcome.reason === "string" && outcome.reason ? outcome.reason : (attempt?.reason ?? "the effect is cancelled.");
    if (Number(outcome.removedCount ?? 1) > 1) {
      note = ` The /Space spell is one effect for the whole area: its ${Number(outcome.removedCount)} representations were removed (CR I p. 167).`;
    }
  } else if (outcome?.ok === true && outcome.code === "resisted") {
    text = typeof outcome.reason === "string" && outcome.reason ? outcome.reason : "the effect was not cancelled.";
  } else if (outcome?.ok === false && outcome.code === "missing-success-value") {
    text = "its original Success Value is not recorded; the GM must determine it (CR I p. 167). Nothing was removed.";
  } else {
    // A rejected authorization or a failed authoritative removal is reported
    // and never presented as a cancellation.
    text = `The removal failed (${escape(String(outcome?.code ?? "unknown"))}).`;
  }
  results.push({
    ...cancellationStatusLine(
      chosen.target,
      cancellationEffectName(chosen.effect),
      `${text}${note}`,
      { cancelled }
    ),
    cancellationEligible: true,
    countsForOutcome: true,
    selected: true,
    cancelled,
    resisted: !cancelled,
    attemptSuccessValue: Number(successValue),
    effectSuccessValue: outcome?.effectSuccessValue ?? attempt?.effectSuccessValue,
    automaticSuccess: attempt?.automaticSuccess === true,
    automaticFailure: false
  });
  reportUntargeted(chosen);
  return results;
}

// ── Instant/X persistent components at CAST time ───────────────────────────

/**
 * Nature of a spell's damage channel for the DEC-9 damageType. The decision
 * logic lives in rules/spell-data.mjs (`spellDamageNature`); this wrapper
 * supplies the spell's own special-damage bands (including the legacy
 * name/source fallbacks of spell-damage.mjs).
 * @param {object} spell - Spell Item document.
 * @returns {string|null} "physical"|"magical"|null.
 */
export function spellDamageNature(spell) {
  return spellDataNature(specialDamageBands(spell), spell?.system?.hasPowerTable);
}

/**
 * Identity of ONE casting (T6.1/DEC-8): every effect created by this cast
 * shares it, so separate castings of the same spell stay distinguishable even
 * when their family/rank coincide, and a `/Space` cast can be removed as the
 * single area effect it is (CR I p. 167).
 * @returns {string}
 */
function newCastId() {
  const randomId = globalThis.foundry?.utils?.randomID;
  const suffix = typeof randomId === "function"
    ? randomId()
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `cast-${suffix}`;
}

/**
 * Target selection mode of the spell for the forced-removal area rule
 * (CR I pp. 161-162/167): the structured `target.selection` authored by the
 * importer ("space" | "all" | "limited"). Non-area targets and unrecorded
 * selections carry no scope, and their effects stay individual.
 * @param {object} spell - Spell Item document.
 * @returns {string|null}
 */
function spellCastEffectScope(spell) {
  const target = spell?.system?.target;
  if (!target || typeof target !== "object" || Array.isArray(target)) return null;
  return SW25_EFFECT_SCOPES.includes(target.selection) ? target.selection : null;
}

/**
 * Create the persistent component of an Instant/X spell as a consequence of
 * the CAST (never when Apply Damage is pressed). Relocated from the
 * apply-damage path (T5.7-C) so applying later damage can never duplicate
 * the component or re-process the cast.
 *
 * Contracts honored here:
 *   - `cast.successValue` is the AUTHENTIC Success Value of the casting,
 *     transmitted by the cast flow (DEC-6). It is NEVER derived from damage.
 *     SV 0 is the legitimate no-check-modality value; a missing SV is
 *     missing mandatory data and skips the creation.
 *   - `family`/`rank` follow DEC-1/DEC-16 (authored name and version
 *     numeral). `durationScale`/`durationAnchor` follow T5.2/D4 (combat
 *     scales carry a resolved casterTurn anchor; manual scales carry none).
 *   - `origin` is the spell document UUID, `casterUUID` the caster's Actor
 *     UUID, `damageType` the DEC-9 nature when known.
 *   - `resisted` travels as the ONLY resistance information crossing the
 *     EffectService boundary (always false here: a resisted target never
 *     reaches this point). The service stores it as inert metadata; it never
 *     interprets resistance types, difficulties or rolls.
 *
 * If no spell UUID is given, or the spell is not Instant/X, nothing happens.
 * Failures (missing SV, unresolvable anchor, service rejection) are reported
 * clearly and nothing is written.
 *
 * @param {Actor} actor - Target actor receiving the effect.
 * @param {object} [context] - Casting context.
 * @param {string|null} [context.spellUuid] - UUID of the spell Item.
 * @param {string|null} [context.casterUuid] - UUID of the caster Actor.
 * @param {number|undefined} [context.successValue] - Authentic casting SV
 *   (DEC-6); absent means missing mandatory data, 0 is the no-check value.
 * @param {string|null} [context.damageType] - Spell damage channel
 *   ("magical"|"physical"); mapped to the DEC-9 nature.
 * @param {string|null} [context.successValueSource] - SV provenance
 *   (SW25_SUCCESS_VALUE_SOURCES), supplied by the cast flow.
 * @param {string|null} [context.castId] - Identity of THIS casting, shared by
 *   every representation the cast creates (T6.1/DEC-8).
 * @param {Array<{key: string, type?: string, value: *}>} [context.changes] -
 *   Explicit rider changes for THIS application (a resolved cast-time choice,
 *   Task 3); copied, and overrides the registry entry when present.
 * @param {string[]} [context.conditions] - Explicit applied conditions of the
 *   closed M05 vocabulary (Phase 1, M05); when absent the curated
 *   spell -> condition table supplies them. ONE EFFECT = ONE CONDITION: the
 *   EffectService creates one effect document per condition from ONE
 *   application payload (one stacking decision for the cast).
 * @param {object} [context.durationOverride] - Per-target duration clamp
 *   (Phase 3b, CR II p. 128): replaces the spell's own duration data for THIS
 *   application only (`{ durationScale: "rounds", initialDuration: 1,
 *   remainingDuration: 1 }` from createCastEffects). In combat the override
 *   rides the caster anchor; out of combat it keeps the authored 10-second
 *   identity on the manual scale.
 * @param {boolean} [context.timeExtensionImmune] - Metamagic/Time guard
 *   (Phase 3b, CR II p. 128): true when the outcome was `temporaryResisted`,
 *   or for a spell whose own text declares the immunity (CR II p. 148
 *   precedent — populated by Phase 11's curated data). Stored on the effect;
 *   the future metamagic engine (Phase 11, M29) refuses any extension when
 *   set. No metamagic engine exists yet.
 * @returns {Promise<void>}
 */
export async function applyInstantXPersistentEffect(actor, context = {}) {
  const spellUuid = context?.spellUuid ?? null;
  if (!spellUuid) return;
  let spell = null;
  if (typeof game?.items?.get === "function") {
    spell = game.items.get(spellUuid) ?? null;
  }
  if (!spell && typeof fromUuid === "function") {
    try { spell = await fromUuid(spellUuid); } catch { spell = null; }
  }
  if (!spell || !hasCastPersistentComponent(spell)) return;
  const cleanBinding = cleanClothesBinding(spell);
  let cleanClothesItemUuid = null;
  if (cleanBinding) {
    const requestedUuid = context.cleanClothesItemUuid;
    const items = actor?.items instanceof Map
      ? [...actor.items.values()]
      : Array.isArray(actor?.items)
        ? actor.items
        : Array.isArray(actor?.items?.contents) ? actor.items.contents : [];
    const selected = items.find(item =>
      item && ["equipment", "armour"].includes(item.type)
      && typeof requestedUuid === "string" && item.uuid === requestedUuid
    );
    if (!selected) {
      warn(`${spell.name} was not applied: the selected garment is no longer owned by ${actor?.name ?? "the target"}.`);
      return;
    }
    cleanClothesItemUuid = selected.uuid;
  }
  const spellData = getPersistentSpellData(spell);
  if (!spellData) {
    console.warn(`sw25-taka: the persistent component of "${spell.name}" was NOT created: its Duration ("${getSpellDuration(spell)}") has no parseable persistent part.`);
    return;
  }
  // DEC-6: the Success Value is the casting result transmitted by the cast
  // flow, never inferred from anything else. A missing SV is missing
  // mandatory data: the persistent component is not created and no value is
  // fabricated.
  const successValue = context.successValue;
  if (typeof successValue !== "number" || !Number.isInteger(successValue) || successValue < 0) {
    console.warn(`sw25-taka: the persistent component of "${spell.name}" was NOT created: no casting Success Value arrived from the cast flow (missing mandatory data, DEC-6).`);
    return;
  }
  const casterUuid = typeof context.casterUuid === "string" && context.casterUuid.trim() !== "" ? context.casterUuid.trim() : null;
  // Phase 4 (M14/M15): the spell's rule-validated trigger payload, read ONCE
  // per application (null when the spell drives no trigger response).
  const spellTrigger = sw25SpellTrigger(spell?.name);
  // Phase 5 (M06/M07): the spell's curated restriction payload, read ONCE per
  // application (null when the spell drives no restriction). Phase 10 (M21):
  // a branch-dependent rider passes its own restriction payload through the
  // cast context (one call per facet); it wins over the curated table.
  const spellRestriction = context.restriction !== undefined ? context.restriction : sw25SpellRestrictionFor(spell?.name);
  // Phase 9 (M16): the spell's reviewed concealment payload, read ONCE per
  // application (null when the spell drives no concealment).
  const spellConcealment = sw25SpellConcealment(spell?.name);
  // M20 (2026-12-28): the spell's rule-validated equipment-enchantment payload,
  // read ONCE per application (null when the spell carries no promoted M20
  // binding — an "auto"/"reviewed" binding never activates behavior).
  const spellEnchantment = context.equipmentEnchantment !== undefined
    ? context.equipmentEnchantment
    : sw25SpellEquipmentEnchantment(spell);
  // Phase 11a (M26): a grace choice (Grace of Lumiere, CR II p. 144) renames
  // THIS application's identity — the effect is created under the chosen
  // grace's family, not the spell's name. Cast-time data the spell document
  // cannot know; it never rides the relay (family/rank are already payload
  // fields).
  const baseIdentity = getInstantXSpellIdentity(spell);
  const identityOverride = context.identityOverride
    && typeof context.identityOverride === "object"
    && !Array.isArray(context.identityOverride)
    ? context.identityOverride
    : null;
  const identity = identityOverride ? { ...baseIdentity, ...identityOverride } : baseIdentity;
  if (!identity.family) {
    console.warn(`sw25-taka: the persistent component of "${spell.name}" was NOT created: the spell has no usable identity name (DEC-1).`);
    return;
  }
  // T5.2/D4: combat scales (rounds/turns) REQUIRE a resolved anchor. The
  // approved default regime is casterTurn/begin (T5.0-R D5); when the caster
  // is not a combatant of the active encounter, no anchor is fabricated.
  // Phase 2: a minute/second-DERIVED duration then falls back to its manual
  // out-of-combat mapping (pre-combat casts keep working, under GM
  // management); an AUTHORED rounds/turns duration has no fallback and is
  // not created (D4 skip preserved).
  let durationAnchor = null;
  let scaleData = spellData;
  if (context.durationOverride && typeof context.durationOverride === "object") {
    // Phase 3b (CR II p. 128): a temporary-resisted target clamps THIS
    // application to exactly 1 round. A rounds/turns override rides the caster
    // anchor like any counted-rounds duration; out of combat (or any manual
    // override) it keeps its authored 10-second identity on the manual scale
    // (no counters invented, same fallback philosophy as Phase 2). The
    // anchor is resolved only for combat scales so a manual override never
    // carries an anchor. The spell's base duration data is never touched.
    const overrideScale = context.durationOverride.durationScale;
    const overrideAnchor = overrideScale === "rounds" || overrideScale === "turns"
      ? resolveSw25CasterAnchor(casterUuid)
      : null;
    if (overrideAnchor) {
      durationAnchor = overrideAnchor;
      scaleData = context.durationOverride;
    } else {
      // The branch/override's own seconds identity (when present) travels to
      // the manual fallback; the historical 10 s default stays for the
      // temporary-resist clamp and every legacy override without one.
      scaleData = { durationScale: "other", initialDuration: null, remainingDuration: null, sourceDuration: context.durationOverride.sourceDuration ?? { unit: "seconds", amount: 10 } };
    }
  } else if (spellData.durationScale === "rounds" || spellData.durationScale === "turns") {
    durationAnchor = resolveSw25CasterAnchor(casterUuid);
    if (!durationAnchor) {
      if (spellData.outOfCombat) {
        console.warn(`sw25-taka: "${spell.name}" was cast without a combat anchor (D4): its persistent component is created on the manual "${spellData.outOfCombat.durationScale}" scale (GM-managed, out-of-combat fallback).`);
        scaleData = spellData.outOfCombat;
      } else {
        console.warn(`sw25-taka: the persistent component of "${spell.name}" was NOT created: its ${spellData.durationScale}-scale duration requires a combat anchor (D4) and the caster is not a combatant of the active encounter.`);
        return;
      }
    }
  }
  const attribute = parseSw25SpellDamageAttribute(spell);
  const nature = context.damageType === "magical" ? "Magical" : context.damageType === "physical" ? "Physical" : null;
  const application = {
    family: identity.family,
    rank: identity.rank,
    cast: {
      successValue,
      // Phase 3b (CR II p. 128): the Metamagic/Time guard travels in the cast
      // context; the EffectService stores it on the effect (Phase 11, M29
      // reads it — no metamagic engine exists yet).
      ...(context.timeExtensionImmune === true ? { timeExtensionImmune: true } : {})
    },
    // T6.1/DEC-7: the SV provenance is transmitted by the cast flow (an
    // ordinary check, an automatic success whose +5 is already inside the SV,
    // or a no-check modality). It is never inferred from the numeric value.
    successValueSource: typeof context.successValueSource === "string" && context.successValueSource.trim() !== ""
      ? context.successValueSource.trim()
      : null,
    // T6.1/DEC-8: one `castId` per CASTING, shared by every representation of
    // this cast on every target, plus the target selection mode of the spell
    // (`/Space`, `/All`, `/Z`) for the forced-removal area rule.
    castId: typeof context.castId === "string" && context.castId.trim() !== "" ? context.castId.trim() : null,
    effectScope: spellCastEffectScope(spell),
    // T5.7 rider support: spells registered in SPELL_EFFECT_CHANGES carry their
    // mechanical modifiers as real `changes` on THIS SAME persistent effect —
    // same castId, same duration, so Dispel/Wordbreak remove them together.
    // An explicit context.changes (a resolved cast-time choice) wins.
    changes: Array.isArray(context?.changes)
      ? context.changes.map(change => ({ ...change }))
      : spellEffectChangesFor(spell?.name),
    // Phase 4 (M14/M15): a rule-validated trigger binding of the spell rides
    // the SAME persistent effect — same castId, same duration, same family —
    // so Dispel/Wordbreak remove the response together with the spell. The
    // damage-time kinds (reduce/immunity/absorb/reflect) execute in the
    // damage pipeline; the timed kinds (heal/damage) in the duration engine.
    // `castingClassId` is cast-time data the binding cannot know: the
    // resolved casting class of THIS cast feeds the Power-table resolution of
    // a rolled `damage` response (Blade Barrier, CR II p. 132).
    ...(spellTrigger
      ? { trigger: { ...spellTrigger, castingClassId: context.castingClassId ?? spellTrigger.castingClassId ?? null } }
      : {}),
    durationScale: scaleData.durationScale,
    initialDuration: scaleData.initialDuration,
    remainingDuration: scaleData.remainingDuration,
    // Phase 3 corrections: the authored seconds identity of an out-of-combat
    // fallback application travels with the effect (null otherwise). The
    // combat-entry flow reads it; no countdown semantics of its own.
    sourceDuration: scaleData.sourceDuration ?? null,
    durationAnchor,
    effectType: typeof spell.system?.effectType === "string" && spell.system.effectType.trim() !== "" ? spell.system.effectType.trim() : null,
    // Cancellation eligibility (DEC-7/§55): this persistent component comes
    // from a spell, so it is magical. The resistance notation is preserved as
    // source provenance only — it is NOT a cancellation-eligibility condition
    // (T6.1) and NOT the resistance resolution outcome (that remains the
    // `resisted` transport boolean below).
    isMagical: true,
    resistance: getSpellResistance(spell),
    origin: spell.uuid ?? spellUuid,
    casterUUID: casterUuid,
    damageType: nature || attribute ? { nature, ...(attribute ? { attribute } : {}) } : null,
    // Phase 1 (M05): a curated spell applies its conditions through THIS
    // application payload. ONE EFFECT = ONE CONDITION: the EffectService
    // creates one effect document per condition, all sharing this
    // application's identity, durations and cast id, and the stacking
    // decision covers the whole cast (a recast replaces every condition of
    // the previous cast together). `context.conditions` wins for an explicit
    // caller; otherwise the curated table supplies the list. An empty list
    // means the spell only modifies values.
    conditions: Array.isArray(context.conditions)
      ? [...context.conditions]
      : sw25ConditionApplicationsForSpell(spell?.name),
    // Phase 5 (M06/M07): the spell's curated restriction payload rides the
    // SAME persistent effect (Bind Operation's move block, Distraction's
    // spellcast block) — same castId, same duration, so Dispel/Wordbreak
    // remove the restriction together with the spell. The payload is the
    // table's validated-shape echo (the citation stays curated provenance,
    // never payload data); the EffectService re-validates the closed
    // vocabulary at the write, and the enforcement hooks (Tasks 4-6) read
    // the stored payload through the query service.
    restriction: spellRestriction,
    // Phase 9 (M16): the spell's reviewed concealment flags ride the SAME
    // persistent effect — same castId, same duration — so Dispel/Wordbreak
    // remove the concealment together with the spell. The payload is the
    // binding's canonical `{ blocks }` echo over the closed vocabulary; the
    // EffectService re-validates it at the write.
    ...(spellConcealment ? { concealment: { blocks: [...spellConcealment.blocks] } } : {}),
    // M20 (2026-12-28): the spell's rule-validated equipment enchantment rides
    // the SAME persistent effect — same castId, same duration — so Dispel/
    // Wordbreak remove the weapon treatment together with the spell. The
    // payload is the binding's normalized echo (the citation stays curated
    // provenance, never payload data); the EffectService re-validates it at
    // the write, and the damage resolution (Task 4) reads the stored payload.
    ...(spellEnchantment ? { equipmentEnchantment: spellEnchantment } : {}),
    ...(cleanClothesItemUuid ? { cleanClothesItemUuid } : {}),
    // Phase 11a (M26, Task 8): the granted feat Items travel with THIS
    // application payload — Task 7's EffectService grant machinery resolves
    // them from the local compendia, renames, links them on the effect and
    // rolls back on failure. Absent for every non-grant application.
    ...(Array.isArray(context.temporaryGrants) && context.temporaryGrants.length > 0
      ? { temporaryGrants: context.temporaryGrants.map(grant => ({ ...grant })) }
      : {}),
    // EffectService boundary (DEC-R): the ONLY resistance information the
    // effect engine ever receives. The cast flow has already resolved every
    // resistance; a resisted target never gets here. The service accepts the
    // field for transport and ignores it — it never interprets resistance.
    resisted: false
  };
  // Purely visual token override (2026-11-30, e.g. Pigeon Form): the
  // persistent component doubles as the lifecycle anchor of the image swap.
  // The ORIGINAL texture is captured ONCE here, from the actor's active token
  // (or its prototypeToken), and stamped into the effect flags; later
  // re-applications never overwrite it. `flags` is an approved relay field
  // and EffectService persists it verbatim on the document.
  const tokenOverrideFlags = tokenVisualOverrideFlagsFor(actor, spell?.name);
  const contextFlags = context.flags && typeof context.flags === "object" && !Array.isArray(context.flags) ? context.flags : null;
  if (tokenOverrideFlags || contextFlags) {
    // Phase 10 (M21): branch flags (flags["sw25-taka"].sw25TableBranch) travel
    // with the effect; the token override keys still win inside the scope.
    const mergedFlags = {};
    for (const scope of new Set([...Object.keys(contextFlags ?? {}), ...Object.keys(tokenOverrideFlags ?? {})])) {
      mergedFlags[scope] = { ...(contextFlags?.[scope] ?? {}), ...(tokenOverrideFlags?.[scope] ?? {}) };
    }
    application.flags = mergedFlags;
  }
  const result = await requestSw25EffectOperation("apply", { actorUuid: actor.uuid, ...application });
  if (result && result.ok === false) {
    console.warn(`sw25-taka: the persistent component of "${spell.name}" was NOT created (${result.code}): ${result.error}`);
  }
}

// Immediate components are deliberately keyed by explicit spell identity:
// spell descriptions are source text, not executable rules data. These
// handlers are the initial coverage set (spell compendium sourceUrl):
//   Chilling Breath — https://sw25.wikidot.com/spell:chilling-breath
//   Healing Water   — https://sw25.wikidot.com/fspell:healing-water
//   Immortal Image  — Abyss Breaker p. 24 (manual healing flow)
//
// Damage remains a manual Roll Damage action. Healing Water creates the water
// at cast time; drinking it and rolling its healing remain a later action.
// Immortal Image exposes a manual Roll Healing action: the card never applies
// healing at cast time.
const INSTANT_X_IMMEDIATE_HANDLERS = new Map([
  ["chilling breath", ({ target }) => ({
    kind: "manual-damage",
    targetUuid: target.uuid,
    targetName: target.name
  })],
  ["healing water", ({ target }) => ({
    kind: "created-water",
    targetUuid: target.uuid,
    targetName: target.name
  })],
  ["immortal image", ({ target }) => ({
    kind: "manual-healing",
    targetUuid: target.uuid,
    targetName: target.name
  })]
]);

/**
 * Canonical registry/ledger key of a spell name (Phase 2): the leading ⏩/△
 * action-marker run is authoring metadata and is stripped via the shared
 * `canonicalSpellName` before the case folding, so a handler (or a Combat
 * Preparation ledger entry) registered under a markered name resolves for the
 * clean spelling and vice versa.
 * @param {string} spellName - Authored spell name.
 * @returns {string} The canonical comparison key.
 */
function canonicalSpellKey(spellName) {
  return canonicalSpellName(spellName ?? "").name.trim().toLocaleLowerCase();
}

/**
 * Register a spell-specific immediate-component resolver. The spell name is
 * stored under its CANONICAL key: registering "⏩Healing Water" and
 * "Healing Water" target the same entry.
 * @param {string} spellName
 * @param {(context: object) => object|Promise<object>} handler
 * @returns {() => void} unregister callback
 */
export function registerSw25InstantXImmediateHandler(spellName, handler) {
  const key = canonicalSpellKey(spellName);
  if (!key || typeof handler !== "function") throw new TypeError("An Instant/X spell name and immediate handler are required.");
  const previous = INSTANT_X_IMMEDIATE_HANDLERS.get(key);
  INSTANT_X_IMMEDIATE_HANDLERS.set(key, handler);
  return () => {
    if (INSTANT_X_IMMEDIATE_HANDLERS.get(key) !== handler) return;
    if (previous) INSTANT_X_IMMEDIATE_HANDLERS.set(key, previous);
    else INSTANT_X_IMMEDIATE_HANDLERS.delete(key);
  };
}

// Persistent-component `changes` registry (T5.7, extended 2026-11-28): spells
// whose rules attach mechanical modifiers to the persistent part of their
// effect register them here. The entries ride the SAME sw25Effect the cast
// already creates (same castId, same duration) — never a second effect that
// could desync. Keys are canonical exactly like the immediate handlers
// (⏩/△ stripped).
//
// Entry forms:
//   - an ARRAY of changes: a static rider (Freeze — CR III p. 166: -4 on ALL
//     Skill Checks for 10 seconds (1 round); in SW2.5 every check is a Skill
//     Check, CR I pp. 116-118, so the wildcard destination `skill.all` is
//     used);
//   - `{ choices: [changes, ...] }`: mutually exclusive alternatives the
//     caster picks once per cast (Petrovenom: Dexterity OR Agility; Paralyze:
//     Accuracy OR Evasion);
//   - an EMPTY array `[]`: a duration-only REMINDER marker. The persistent
//     component is still created — it identifies the spell (family + origin)
//     and carries its duration so the engine can expire it — but it carries
//     no `changes`, so no attribute is modified (Abyss Corridor: corridor
//     creation, movement and Shallow connection stay GM-managed, Abyss
//     Breaker p. 25).
//
// Citations are the printed pages of the original Sword World 2.5 PDFs.
// Documented exclusions (design spec 2026-11-27-spell-roll-penalty-riders):
// the 2d6-table spells †Banish (CR I p. 231), ‡Fear (CR II p. 323) and
// Insanity (CR II p. 180) — branch-dependent penalty AND duration, not a
// static rider; conditional riders (Mitigate Fairy, ‡Resignation, Spirit
// Domination, Hide in Nature, Imitating Shadow, Wire Anchor, Drive Away,
// Nature's Reprisal, Nap); Banish-skill riders (Evil Contract, Mighty Daemon —
// no Banish skill definition exists); riders that only exist in the text of
// bare-Instant spells (Pessimism, Death Cloud, ...); and scan false positives
// that REMOVE penalties (Smoke Bomb, ...).

// CR I p. 114: an Action Check is every Skill Check except the Death,
// Fortitude and Willpower checks. The union is the four combat roll keys
// plus every defined skill check — never the `skill.all` wildcard (which also
// covers the resistance checks).
const ACTION_CHECK_COMBAT_KEYS = ["combat.accuracy", "combat.evasion", "combat.initiative", "combat.magicPower"];

/**
 * The `changes` for an "N to all action checks" rider (CR I p. 114): one add
 * entry per combat roll key and per defined skill check, with the same value.
 * @param {number} value - Signed modifier (negative for penalties).
 * @returns {Array<{key: string, type: string, value: number}>}
 */
export function actionCheckChanges(value) {
  return [
    ...ACTION_CHECK_COMBAT_KEYS.map(key => ({ key, type: "add", value })),
    ...SKILL_DEFINITIONS.map(definition => ({ key: `skill.${definition.key}`, type: "add", value }))
  ];
}

const SPELL_EFFECT_CHANGES = new Map([
  // ── Phase 2 (2026-12-08): the hardcoded rider data was REPLACED ──────────
  // The 33 source-verified legacy entries now live as rule-validated
  // structured M04 bindings (module/data/spell-mechanics-bindings.json, the
  // exact oracle is scripts/fixtures/spell-rider-bindings.json). This map is
  // the THIN COMPATIBILITY LAYER's registration target: runtime registrations
  // (tests, future overrides) still override the binding-first resolution.
]);

/** Whether a value is a valid changes array of { key, value } entries. */
function isValidSpellEffectChanges(changes) {
  return Array.isArray(changes) && changes.every(change =>
    change && typeof change === "object" && !Array.isArray(change) &&
    typeof change.key === "string" && change.key.trim() !== "" &&
    change.value !== undefined
  );
}

/** Whether a value is a valid { choices: [non-empty changes arrays] } entry. */
function isValidSpellEffectChoices(entry) {
  return entry != null && typeof entry === "object" && !Array.isArray(entry) &&
    Array.isArray(entry.choices) && entry.choices.length > 0 &&
    entry.choices.every(alternative => Array.isArray(alternative) && alternative.length > 0 && isValidSpellEffectChanges(alternative));
}

/**
 * Register the persistent-component `changes` of a spell. The spell name is
 * stored under its CANONICAL key: registering "⏩Freeze" and "Freeze" target
 * the same entry. The value is copied on every application, so a registered
 * entry is never mutated by the effect pipeline.
 * @param {string} spellName
 * @param {Array<{key: string, type?: string, value: *}>|{choices: Array<Array<{key: string, type?: string, value: *}>>}} changesOrChoices
 * @returns {() => void} unregister callback
 */
export function registerSw25SpellEffectChanges(spellName, changesOrChoices) {
  const key = canonicalSpellKey(spellName);
  const valid = isValidSpellEffectChanges(changesOrChoices) || isValidSpellEffectChoices(changesOrChoices);
  if (!key || !valid) throw new TypeError("A spell name and a changes array (or a { choices: [...] } of non-empty changes arrays) are required.");
  const previous = SPELL_EFFECT_CHANGES.get(key);
  SPELL_EFFECT_CHANGES.set(key, changesOrChoices);
  return () => {
    if (SPELL_EFFECT_CHANGES.get(key) !== changesOrChoices) return;
    if (previous) SPELL_EFFECT_CHANGES.set(key, previous);
    else SPELL_EFFECT_CHANGES.delete(key);
  };
}

/**
 * The registered persistent `changes` for a spell (fresh copy per call), or
 * an empty list for unregistered spells, for `choices` entries (whose
 * alternatives are read through `spellEffectChoicesFor`), and for
 * duration-only reminder entries (an explicit empty array).
 * @param {string} spellName
 * @returns {Array<object>}
 */
export function spellEffectChangesFor(spellName) {
  // Phase 2: the reviewed M04 bindings are the DATA source; an explicit
  // runtime registration (the compatibility layer) still overrides them.
  const entry = SPELL_EFFECT_CHANGES.get(canonicalSpellKey(spellName));
  if (Array.isArray(entry)) return entry.map(change => ({ ...change }));
  const riders = sw25SpellRiders(spellName);
  if (riders.source === "binding") return riders.changes;
  return [];
}

/**
 * The registered mutually exclusive `changes` alternatives for a spell (fresh
 * deep copy per call), or null when the spell has no choices entry.
 * @param {string} spellName
 * @returns {Array<Array<object>>|null}
 */
export function spellEffectChoicesFor(spellName) {
  // Phase 2: any reviewed binding with structured `choices` alternatives gets
  // the once-per-cast rider-choice flow automatically; an explicit runtime
  // registration (compatibility layer) still overrides the binding.
  const entry = SPELL_EFFECT_CHANGES.get(canonicalSpellKey(spellName));
  if (entry && Array.isArray(entry.choices)) {
    return entry.choices.map(alternative => alternative.map(change => ({ ...change })));
  }
  const riders = sw25SpellRiders(spellName);
  if (riders.choices) return riders.choices;
  return null;
}

// ── Rules-stated activation checks (Phase 9, Task 7) ────────────────────────
//
// A spell whose text demands a skill check to activate carries the check on
// its binding (`requiredCheck`, validated by normalizeSw25RequiredCheck — a
// real skill key + the rules-given difficulty; a threshold is never
// invented). The runtime registration is the compatibility override path,
// exactly like the M04 changes registry: an explicit registration wins over
// the binding, and no spell rolls a check without one.

const SW25_ACTIVATION_CHECKS = new Map();

/**
 * Register a rules-stated activation check for a spell (canonical key, like
 * every spell registry). The spec is validated at registration — a malformed
 * entry is a code error, never a silent skip.
 * @param {string} spellName
 * @param {{skill: string, difficulty: number}} check
 * @returns {() => void} Unregister callback.
 */
export function registerSw25SpellActivationCheck(spellName, check) {
  const spec = normalizeSw25RequiredCheck(check);
  if (!spec) {
    throw new TypeError("An activation check needs a real skill key and the rules-stated numeric difficulty ({ skill, difficulty }).");
  }
  const key = canonicalSpellKey(spellName);
  if (!key) throw new TypeError("A spell name is required.");
  const previous = SW25_ACTIVATION_CHECKS.get(key);
  SW25_ACTIVATION_CHECKS.set(key, spec);
  return () => {
    if (SW25_ACTIVATION_CHECKS.get(key) !== spec) return;
    if (previous) SW25_ACTIVATION_CHECKS.set(key, previous);
    else SW25_ACTIVATION_CHECKS.delete(key);
  };
}

/**
 * The spell's rules-stated activation check (fresh copy per call): an
 * explicit runtime registration overrides the binding, and null means the
 * spell demands no check (never a fabricated one).
 * @param {string} spellName
 * @returns {{skill: string, difficulty: number}|null}
 */
export function spellActivationCheckFor(spellName) {
  const entry = SW25_ACTIVATION_CHECKS.get(canonicalSpellKey(spellName));
  if (entry) return { ...entry };
  return sw25SpellActivationCheck(spellName);
}

/**
 * Roll one rules-stated skill check with the sheet's composition (the
 * actor-sheet skill-line pattern): ability bonus + resolved class level +
 * the skill.all / skill.<key> effect ledger, rolled as 2d6 + modifier. The
 * automatic detection is the shared one — natural double 1 fails whatever
 * the total, natural double 6 succeeds whatever the difficulty
 * (isCriticalFailure / isNaturalDouble, CR I pp. 116-118).
 * @param {Actor} actor - The rolling actor (the caster).
 * @param {{skill: string, difficulty: number}} check - The stated check.
 * @param {Function} [rollOverride] - Async ({ actor, check, modifier }) =>
 *   Roll-like seam (DEFAULT_DIALOGS.rollActivationCheck by default).
 * @returns {Promise<{skillName: string, difficulty: number, modifier: number,
 *   natural: number, total: number, automaticFailure: boolean,
 *   automaticSuccess: boolean, success: boolean}>}
 */
async function rollSw25SpellSkillCheck(actor, check, rollOverride) {
  const def = SKILL_DEFINITION_MAP.get(check.skill);
  const skillName = def ? (def.displayName ?? def.name) : check.skill;
  let modifier = 0;
  if (def) {
    // The sheet's skill-line composition: the class-based part resolves
    // through the central class assignment (no class selected → zero; the
    // ability modifier alone is never added).
    const resolved = resolveSkillClass({
      classes: [...(actor?.items ?? [])].filter(item => item?.type === "class"),
      def,
      savedValue: actor?.system?.skillClasses?.[def.key],
      workSkills: Array.isArray(actor?.system?.workSkills) ? actor.system.workSkills : [],
      adventurerLevel: Number(actor?.system?.attributes?.adventurerLevel ?? 0)
    });
    const classLevel = resolved?.classId ? Number(resolved.level ?? 0) : 0;
    modifier = abilityBonus(actor?.system, def.ability) + classLevel
      + enabledModifiersTotal(effectModifierParts(actor, ["skill.all", `skill.${check.skill}`]));
  }
  const roll = rollOverride
    ? await rollOverride({ actor, check, modifier })
    : await defaultRollActivationCheck({ actor, check, modifier });
  const natural = naturalDiceTotal(roll);
  const automaticFailure = isCriticalFailure(roll);
  const automaticSuccess = !automaticFailure && isNaturalDouble(roll, 6);
  const total = Number(roll?.total ?? 0);
  return {
    skillName,
    difficulty: check.difficulty,
    modifier,
    natural,
    total,
    automaticFailure,
    automaticSuccess,
    success: !automaticFailure && (automaticSuccess || total >= check.difficulty)
  };
}

/** The card's game-information line for one resolved activation check. */
function sw25ActivationCheckLine(outcome) {
  const comparison = `${outcome.total} vs ${outcome.difficulty}`;
  if (outcome.success) {
    return outcome.automaticSuccess
      ? `${outcome.skillName} check: automatic success (${comparison}).`
      : `${outcome.skillName} check: success (${comparison}).`;
  }
  return outcome.automaticFailure
    ? `${outcome.skillName} check: automatic failure (${comparison}) — the effect was not applied.`
    : `${outcome.skillName} check: failure (${comparison}) — the effect was not applied.`;
}

/**
 * Whether a cast of this spell creates a persistent component at all.
 * Instant/X spells always do; a timed spell WITHOUT an Instant/ part does
 * only when it has a registry entry — a changes array, a choices object,
 * or an EMPTY changes array (a duration-only reminder marker: created, but
 * modifying no attribute). Unregistered timed buffs keep creating no marker
 * (route extension 2026-11-28, gated on the registry so no mass markers
 * appear for every timed spell).
 * @param {object} spell - Spell Item document.
 * @returns {boolean}
 */
export function hasCastPersistentComponent(spell) {
  if (isInstantXSpell(spell)) return true;
  // Phase 11a (M23): reviewed extra-action spells own an informational
  // persistent effect (same duration/lifecycle as any other cast). The
  // additional action remains manual — no tracker or automation is installed.
  if (sw25SpellActionEconomyBinding(spell)) return true;
  if (getSpellDurationData(spell).persistent === null) return false;
  // Phase 11a (M26): a rule-validated grant/ability binding owns a persistent
  // component too — the granted feat Item(s), the grace identity or the
  // ability flag all ride the cast's sw25Effect (Weapon Mastery CR I p. 223,
  // Magician CR II p. 131, Sharp Attacker ML p. 21, Grace of Lumiere
  // CR II p. 144, Lock On MA p. 96). The reviewed auto rows (Troops of Ignis,
  // Piercer) resolve to null and stay code-free.
  if (sw25SpellGrantBinding(spell)) return true;
  // A curated spell that applies conditions (Phase 1, M05) owns persistent
  // condition effects even when it has no Instant/ component and no rider
  // registry entry (e.g. Deafness, 3 minutes). The duration must still be
  // parseable, which the check above guarantees.
  if (sw25ConditionApplicationsForSpell(spell?.name).length > 0) return true;
  // Phase 2: a reviewed M04 binding with structured riders (changes INCLUDING
  // the empty duration-only reminder form, or choices) opens the gate.
  if (sw25HasSpellRiders(spell?.name)) return true;
  // Phase 4 (M14/M15): a rule-validated trigger binding owns a persistent
  // component too — the trigger payload rides the cast's sw25Effect (the
  // damage-time kinds execute in the damage pipeline, the timed kinds in the
  // duration engine; both key on the effect's system.trigger).
  if (sw25SpellTrigger(spell?.name)) return true;
  // Phase 5 (M06/M07): a curated restriction binding owns a persistent
  // component too — the restriction payload rides the cast's sw25Effect (the
  // enforcement hooks of Tasks 4-6 read it from there). Bind Operation (CR II
  // p. 137) and Distraction (CR II p. 178) are the verified entries.
  if (sw25SpellRestrictionFor(spell?.name)) return true;
  // Phase 9 (M16): a reviewed concealment binding owns a persistent component
  // too — the blocked-perception flags ride the cast's sw25Effect
  // (`system.concealment`, read by the inspector/Effects tab). Prism Effect,
  // Sneak, Invisibility, Masking and Conceal Self are the reviewed entries.
  if (sw25SpellConcealment(spell?.name)) return true;
  // Phase 9 (M19): a reviewed mind/communication marker binding owns a
  // persistent component too — the marker rides the cast's sw25Effect (same
  // family/castId/duration, the standard application payload needs NO extra
  // clause) so the active link is visible in the Effects tab/inspector.
  // Mind Link (1 hour) is the verified exemplar; Mindread (no marker) stays
  // code-free — no effect document, no question dialog, no answer transport.
  if (sw25SpellMindMarker(spell?.name)) return true;
  // Phase 10 (M21): a spell whose resolved table carries rider branches owns
  // persistent component(s) too - the branch payload rides the standard
  // sw25Effect application (per target, resolved at roll time).
  if (sw25SpellHasRiderTable(spell)) return true;
  // M20 (2026-12-28): a rule-validated equipment-enchantment binding owns a
  // persistent component too — the weapon treatment rides the cast's sw25Effect
  // for the printed duration (CR I pp. 172-173: the enchantment ends with the
  // spell's duration and is removed by Dispel/Wordbreak together with it).
  // An "auto"/"reviewed" binding never opens the gate.
  if (sw25SpellEquipmentEnchantment(spell) || sw25SpellEquipmentEnchantmentPair(spell)) return true;
  // An explicit registry entry gates the route, including the empty-array
  // reminder form (spellEffectChangesFor alone cannot tell them apart).
  const entry = SPELL_EFFECT_CHANGES.get(canonicalSpellKey(spell?.name));
  return Array.isArray(entry) || spellEffectChoicesFor(spell?.name) !== null;
}

/**
 * Resolve the explicitly modeled immediate component once for each eligible
 * target in this cast. Results are transient UI instructions, never effect
 * application data. A failed handler is not retried: it may have completed
 * part of its work before rejecting, and replay could duplicate that work.
 */
export async function resolveCastImmediateComponents({ spell, targetResults }) {
  if (!isInstantXSpell(spell)) return [];
  const handler = INSTANT_X_IMMEDIATE_HANDLERS.get(canonicalSpellKey(spell?.name));
  if (!handler) {
    console.warn(`sw25-taka: no explicit Instant/X immediate handler is registered for "${spell?.name ?? "unknown spell"}"; its persistent component is still processed.`);
    return [];
  }
  const resolved = [];
  const attemptedTargets = new Set();
  for (const result of targetResults ?? []) {
    const target = result?.target;
    if (!target || result.resisted || result.excluded) continue;
    const targetKey = target.uuid ?? target.id ?? target;
    if (attemptedTargets.has(targetKey)) continue;
    attemptedTargets.add(targetKey);
    try {
      const component = await handler({ spell, target, result });
      if (component) resolved.push({ ...component, target });
    } catch (error) {
      console.error(`sw25-taka: the immediate component of "${spell.name}" failed for "${target.name}"; it will not be retried for this cast.`, error);
    }
  }
  return resolved;
}

/**
 * Resolve the explicit immediate component and create the persistent
 * component for every target that did NOT resist. Immediate data is returned
 * only for the cast card and is never included in the EffectService payload.
 *
 * The persistent component exists for Instant/X spells and — gated on the
 * rider registry — for timed spells without an Instant/ part
 * (`hasCastPersistentComponent`); unregistered timed spells create nothing,
 * exactly as before (route extension 2026-11-28).
 * @param {object} input
 * @param {object} input.spell - Spell Item document.
 * @param {Actor} input.caster - Casting actor.
 * @param {Array} input.targetResults - Outcomes of resolveCastTargets.
 * @param {number} input.successValue - The cast's SV.
 * @param {string|null} [input.successValueSource] - The SV provenance
 *   (SW25_SUCCESS_VALUE_SOURCES): "check"/"automatic" for a checked cast,
 *   "none" for the no-check modalities.
 * @param {object} [input.dialogs] - Dialog overrides (cast-time choices, Task 3).
 * @returns {Promise<Array<object>|undefined>} Transient immediate-component
 *   descriptors for the cast card (Instant/X only); undefined for
 *   non-Instant/X spells or an invalid SV.
 */
export async function createCastEffects({ spell, caster, targetResults, successValue, successValueSource = null, dialogs = {}, castingClass = null, entityEnv = {}, summonDeclaration = null, castOptions = null, equipmentEnchantment = undefined, equipmentEnchantmentsByTarget = null, cleanClothesItemUuid = null }) {
  // The caster's active token (TokenDocument form), resolved ONCE for both
  // consumers (Task 12G hoist — no duplicated drift): the barrier dispatch's
  // zone suggestion below, and the zone cast notice's caster position in the
  // target-bearing path further down. No token on the viewed scene -> the
  // dispatch's no-caster-zone notice and a permissive advisory, never a
  // guessed scene (the zone-ui tokenSceneOf convention).
  const casterToken = caster?.getActiveTokens?.(false, true)?.[0] ?? null;
  // Phase 6 (Task 6): barrier-driving casts (Stone/Ice/Fire Wall, Blast the
  // Wall, Light) route through the caster-anchored zone machinery BEFORE the
  // target-bound flow. Wall spells target a point/area (CR II pp. 166/169/
  // 172), so the resolved cast targets are never theirs to consume — without
  // this early branch, castSpellTargetList would route a no-selection cast of
  // an unresistable wall spell onto the CASTER and the persistent flow below
  // would mis-apply Instant/X machinery on them. The dispatch reports through
  // its own notices (zone resolution, boundary dialog, effect + wall) and the
  // cast card carries no immediate components: `undefined`, exactly the shape
  // every non-Instant/X persistent spell returns (postCastCard's default).
  const barrierCast = sw25BarrierCastForSpell(spell?.name);
  if (barrierCast) {
    // Phase 6 (Task 12G): the zone cast notice does NOT run here. The Task 10
    // exemplar call passed `targetToken: null`, and barrier casts have no cast
    // target at all (wall spells target a point/area, CR II pp. 166/169/172),
    // so it could only ever resolve permissive and stay silent — dead weight.
    // The target-bearing casts below carry the advisory wiring.
    await sw25DispatchBarrierCast(barrierCast, {
      actor: caster ?? null,
      scene: casterToken?.scene ?? casterToken?.parent ?? null,
      casterToken,
      successValue,
      successValueSource
    });
    return undefined;
  }
  if (sw25EscapeCastForSpell(spell?.name)) {
    await noticeEscapeTargets({ spell, casterToken, targetResults });
    await sw25DispatchEscapeCast({
      actor: caster,
      spell,
      targetResults,
      scene: casterToken?.scene ?? casterToken?.parent ?? null,
      casterToken
    }, entityEnv);
    return undefined;
  }
  if (sw25SummonFairyCastForSpell(spell?.name)) {
    await sw25DispatchSummonFairy({
      actor: caster,
      spell,
      scene: casterToken?.scene ?? casterToken?.parent ?? null,
      casterToken,
      successValue,
      successValueSource,
      castId: newCastId(),
      summonDeclaration
    }, entityEnv);
    return undefined;
  }
  if (!hasCastPersistentComponent(spell)) return;
  if (typeof successValue !== "number" || !Number.isInteger(successValue) || successValue < 0) return;
  // Phase 6 (Task 10/12G): the zone cast notice — soft range + line-of-fire
  // advisories at cast resolution, once per DISTINCT resolved target of this
  // cast (the resolveCastImmediateComponents targetKey convention:
  // `uuid ?? id ?? target`). `resolveCastTargets` puts Actor documents in
  // `.target`, so each resolves to its active token the same way the caster
  // does above. A self-targeted cast resolves onto the caster (range 0, same
  // zone, no separate zone pair) and stays naturally silent; unresolvable
  // geometry (no token, uncalibrated scene) resolves permissive without a
  // notice. THE SCOPE LIMIT, MADE CODE: the returned decisions are advisory
  // data ({ rangeOk, lineOfFireBlocked }) and the cast flow below NEVER gates
  // on them — notices only, NEVER a block; the application proceeds whatever
  // the advisory said.
  const noticedTargets = new Set();
  for (const result of targetResults ?? []) {
    const target = result?.target;
    if (!target) continue;
    const targetKey = target.uuid ?? target.id ?? target;
    if (noticedTargets.has(targetKey)) continue;
    noticedTargets.add(targetKey);
    await sw25ZoneCastNotice({
      spell,
      casterToken,
      targetToken: target.getActiveTokens?.(false, true)?.[0] ?? null
    });
  }
  const immediateComponents = await resolveCastImmediateComponents({ spell, targetResults });
  const damageType = spellDamageNature(spell);
  // ONE identity for the whole casting: all the representations created below
  // share it, whatever their receiving Actor (T6.1/DEC-8).
  const castId = newCastId();
  // Phase 3 (M02): an excluded creature type receives neither the immediate
  // components nor the persistent component of this cast.
  const eligible = (targetResults ?? []).filter(result => result.target && !result.resisted && !result.excluded);
  // Cast-time rider choice (Petrovenom, Paralyze): asked ONCE per cast, and
  // only when at least one target did not resist. A cancelled/missing choice
  // skips the persistent component of this cast — never a silent default pick.
  const alternatives = spellEffectChoicesFor(spell?.name);
  let chosenChanges = null;
  if (alternatives && eligible.length > 0) {
    const selectEffectChoice = dialogs.selectEffectChoice || DEFAULT_DIALOGS.selectEffectChoice;
    chosenChanges = await selectEffectChoice({ spell, alternatives });
    if (!chosenChanges) {
      console.warn(`sw25-taka: no rider choice was made for "${spell?.name ?? "unknown spell"}"; its persistent component is not created for this cast.`);
      return isInstantXSpell(spell) ? immediateComponents : undefined;
    }
  }
  // Phase 3b (CR II p. 128): a temporary-resisted target still receives the
  // persistent component, clamped to exactly 1 round (10 s) for THAT target
  // only — the spell's base duration and every other target of the cast are
  // untouched. The damage component of the damage-dealing temporary spells is
  // NOT clamped: the rule limits only the duration.
  // Phase 9 (Task 7): a rules-stated activation check resolves ONCE per cast,
  // here where the application is built. Success applies the effect to every
  // eligible target; failure applies none, and the outcome rides each
  // eligible target's summary for the card. Nothing rolls without a stated
  // check, and an all-resisted/excluded cast never consults it.
  const activationCheck = spellActivationCheckFor(spell?.name);
  if (activationCheck && eligible.length > 0) {
    const rollActivationCheck = dialogs.rollActivationCheck || DEFAULT_DIALOGS.rollActivationCheck;
    const outcome = await rollSw25SpellSkillCheck(caster, activationCheck, rollActivationCheck);
    const outcomeLine = {
      skillName: outcome.skillName,
      difficulty: outcome.difficulty,
      natural: outcome.natural,
      total: outcome.total,
      automaticFailure: outcome.automaticFailure,
      automaticSuccess: outcome.automaticSuccess,
      success: outcome.success
    };
    for (const result of eligible) result.activationCheck = { ...outcomeLine };
    if (!outcome.success) {
      console.warn(`sw25-taka: "${spell.name}" demanded a ${outcome.skillName} check and it failed (${outcome.total} vs ${outcome.difficulty}): the persistent component is not created for this cast.`);
      return isInstantXSpell(spell) ? immediateComponents : undefined;
    }
  }
  // Phase 10 (M21): a spell whose table carries rider branches resolves its
  // branch PER TARGET at roll time (2d roll, branch card, branch payload
  // through the same persistent-effect path); the standard static marker
  // application never runs for it.
  const riderTableSpell = sw25SpellHasRiderTable(spell);
  const actionEconomyBinding = sw25SpellActionEconomyBinding(spell);
  const actionEconomyDuration = actionEconomyBinding
    ? sw25ActionEconomyDurationOverride(spell)
    : null;
  for (const result of eligible) {
    if (riderTableSpell) {
      await applySw25SpellTableRiders({
        spell,
        caster,
        target: result.target,
        context: {
          spellUuid: spell.uuid,
          casterUuid: caster.uuid,
          successValue,
          successValueSource,
          castId,
          castingClassId: castingClass?.id ?? null,
          damageType
        }
      });
      continue;
    }
    // Phase 11a (M26, Task 8): the declared grant/ability context of THIS
    // cast rides each affected target's persistent effect — the granted feat
    // Items (temporaryGrants), the grace identity rename and the ability
    // flags. Empty for every non-M26 spell.
    const m26Context = sw25M26ApplicationContext({ spell, castOptions, target: result.target });
    const actionEconomyFlags = actionEconomyBinding
      ? {
          "sw25-taka": {
            grantedAbility: {
              kind: "action-economy",
              spellName: String(spell?.name ?? ""),
              citation: actionEconomyBinding.ruleCitation
            }
          }
        }
      : null;
    const combinedTakaFlags = {
      ...(m26Context.flags?.["sw25-taka"] ?? {}),
      ...(actionEconomyFlags?.["sw25-taka"] ?? {})
    };
    // Balance Weapon (Magus Arts p. 96): a paired cast assigns one reviewed
    // payload per declared target role instead of broadcasting one payload.
    const enchantmentForTarget = equipmentEnchantmentsByTarget
      ? (equipmentEnchantmentsByTarget[castTargetKeyOf(result.target)] ?? null)
      : equipmentEnchantment;
    await applyInstantXPersistentEffect(result.target, {
      spellUuid: spell.uuid,
      casterUuid: caster.uuid,
      successValue,
      successValueSource,
      castId,
      damageType,
      // Phase 4 (M14/M15): the resolved casting class of THIS cast feeds the
      // trigger payload's castingClassId (the Power-table resolution of a
      // rolled `damage` response). Cast-time data the binding cannot know.
      castingClassId: castingClass?.id ?? null,
      ...(result.temporaryResisted
        ? {
            durationOverride: { durationScale: "rounds", initialDuration: 1, remainingDuration: 1 },
            timeExtensionImmune: true
          }
        : actionEconomyDuration ? { durationOverride: actionEconomyDuration }
        : {}),
      ...(chosenChanges ? { changes: chosenChanges } : {}),
      ...(m26Context.flags || actionEconomyFlags
        ? { flags: { "sw25-taka": combinedTakaFlags } }
        : {}),
      ...(m26Context.identityOverride ? { identityOverride: m26Context.identityOverride } : {}),
      ...(enchantmentForTarget !== undefined ? { equipmentEnchantment: enchantmentForTarget } : {}),
      ...(typeof cleanClothesItemUuid === "string" && cleanClothesItemUuid.trim() !== ""
        ? { cleanClothesItemUuid: cleanClothesItemUuid.trim() } : {}),
      ...(m26Context.temporaryGrants ? { temporaryGrants: m26Context.temporaryGrants } : {})
    });
  }
  return isInstantXSpell(spell) ? immediateComponents : undefined;
}

async function noticeEscapeTargets({ spell, casterToken, targetResults = [] } = {}) {
  const noticedTargets = new Set();
  for (const result of targetResults ?? []) {
    const target = result?.target;
    if (!target) continue;
    const targetKey = target.uuid ?? target.id ?? target;
    if (noticedTargets.has(targetKey)) continue;
    noticedTargets.add(targetKey);
    await sw25ZoneCastNotice({
      spell,
      casterToken,
      targetToken: target.getActiveTokens?.(false, true)?.[0] ?? null
    });
  }
}

// ── Shared cast preparation (validation BEFORE any MP cost) ────────────────

/**
 * Resolve the casting class of a spell: the assigned class Item (by
 * `classId`), a class matching the spell's `className`, or the actor's
 * default magic class.
 * @param {Actor} actor - Casting actor.
 * @param {object} spell - Spell Item document.
 * @returns {Item|null}
 */
export function resolveCastingClass(actor, spell) {
  return actor?.items?.get(spell?.system?.classId)
    || [...(actor?.items || [])].find(item =>
      item.type === "class"
      && item.name.toLowerCase() === String(spell?.system?.className || "").toLowerCase()
    )
    || actor?.items?.get(actor.system?.combat?.magicClassId)
    || null;
}

/**
 * Validate a cast BEFORE any cost is paid (CR1 p. 159: an invalid cast never
 * reaches the Mana Point expenditure). Checks the casting class, the
 * per-spell target conditions and the prerequisite Magic Power roll of
 * special-damage spells — and, as the LAST step after every ordinary check,
 * the Phase 5 action restrictions: an active `spellcast` facet (the
 * cannot-act conditions, berserk's cannotCastSpells, or a stored effect
 * payload) blocks the cast BEFORE any cost, roll, resistance dialog or cast
 * dialog, carrying the query service's entry as `restriction` on the blocked
 * result so the async entry points can report the block and offer the GM
 * override without re-querying. Prone has no spellcast facet, so it never
 * blocks a cast. `bypassRestriction: true` skips ONLY this restriction gate
 * (the re-entry path after a confirmed GM override); every ordinary rule
 * still applies.
 * @param {object} input
 * @param {Actor} input.actor - Casting actor.
 * @param {object} input.spell - Spell Item document.
 * @param {boolean} [input.bypassRestriction=false] - Skip the restriction
 *   gate (entry points' GM-override re-entry; not a player-facing option).
 * @returns {{blocked: false, castingClass: Item, cost: number, doubleStompTargets: Actor[],
 *   regenerationTarget: Actor|null, needsPreviousMagicPower: boolean}}
 *   |{{blocked: true, reason: string}}
 *   |{{blocked: true, reason: string, restriction: {facet: string, reason: string,
 *   sourceId: string|null, mode?: string, moveLimitMeters?: number}}}
 */
export function prepareSpellCast({ actor, spell, bypassRestriction = false } = {}) {
  if (!actor || !spell) return { blocked: true, reason: "No actor or spell was given." };
  const castingClass = resolveCastingClass(actor, spell);
  if (!castingClass) return { blocked: true, reason: `${spell.name} is not assigned to a casting class.` };

  // Per-spell target conditions (validated BEFORE the MP expenditure).
  // Balance Weapon (Magus Arts p. 96): a paired M20 binding needs exactly two
  // distinct target actors (one for [Dull Weapon], one for [Enchant Weapon]).
  // Validated before any dialog, cost or roll.
  if (sw25SpellEquipmentEnchantmentPair(spell)) {
    const selectedTargets = castTargetsFromTokens();
    const distinctTargets = new Set(selectedTargets.map(target => castTargetKeyOf(target)));
    if (selectedTargets.length !== 2 || distinctTargets.size !== 2) {
      return { blocked: true, reason: `Target exactly two distinct characters before casting ${spell.name}.` };
    }
  }
  let doubleStompTargets = [];
  if (isDoubleStomp(spell)) {
    doubleStompTargets = castTargetsFromTokens();
    if (doubleStompTargets.length !== 2) {
      return { blocked: true, reason: "Target exactly two characters before casting Double Stomp." };
    }
  }
  let regenerationTarget = null;
  const regenerationSpell = regenerationSpellData(spell);
  if (regenerationSpell) {
    const selectedTargets = castTargetsFromTokens();
    if (selectedTargets.length !== 1) return { blocked: true, reason: `Target exactly one character before casting ${spell.name}.` };
    regenerationTarget = selectedTargets[0];
    if (regenerationTarget?.type !== "character") return { blocked: true, reason: `${spell.name} requires a character target.` };
    const targetInCombat = [...(game?.combat?.combatants || [])].some(combatant =>
      combatant.actor?.uuid === regenerationTarget.uuid || combatant.actor?.id === regenerationTarget.id);
    if (!targetInCombat) return { blocked: true, reason: `The ${spell.name} target must be in the active combat encounter.` };
    if (!regenerationTarget.isOwner && !game.users.activeGM) return { blocked: true, reason: "An active GM is required to affect that target." };
  }

  const hasSpecialDamage = specialDamageBands(spell).length > 0;
  const exhaustiveSucking = isExhaustiveSucking(spell);
  const needsPreviousMagicPower = hasSpecialDamage || exhaustiveSucking;
  if (needsPreviousMagicPower) {
    const previousMagicPower = actor.getFlag(FLAG_SCOPE, "lastMagicPowerRoll") ?? null;
    if (!previousMagicPower || previousMagicPower.criticalFailure
      || (previousMagicPower.classId && String(previousMagicPower.classId) !== String(castingClass.id))) {
      return { blocked: true, reason: `Roll ${castingClass.name} Magic Power before casting ${spell.name}.` };
    }
  }

  // Phase 11a (M25): the early MP block only fires when the cast offers NO
  // cost options. A mako stone, a promoted M25 cost binding or the Summon
  // Fairy family opens the pre-cost option dialog instead — the exact
  // affordability check runs there (sw25ValidateCastCost), after the
  // declaration and before any payment.
  const cost = Math.max(0, Number(spell.system.mpCost ?? 0));
  const costOptionsPending = sw25SpellHasCostOptions(spell, actor);
  const currentMP = characterResourceValue(actor, "mp");
  if (!costOptionsPending && currentMP < cost) return { blocked: true, reason: `${actor.name} does not have enough MP to cast ${spell.name}.` };

  // Phase 5 enforcement: the restriction gate is the LAST check — an
  // ordinarily invalid cast keeps its specific reason, and a restriction
  // block happens before any cost, roll or dialog (no MP is ever spent on
  // one). The reason text comes from the query service (condition label +
  // " (condition)", or the forbidding effect's name); the entry itself
  // travels on the result for the entry points' notice + GM-override flow.
  // The setting gate lives inside the service: with
  // `enforceActionRestrictions` OFF every facet is null and no cast is ever
  // restriction-blocked.
  if (!bypassRestriction) {
    const spellTag = spellSchoolTag(spell, castingClass);
    const restriction = sw25ActorRestrictions(actor, { spellTag }).spellcast;
    if (restriction) {
      return {
        blocked: true,
        reason: `${actor.name} cannot cast ${spell.name} — blocked by ${restriction.reason}.`,
        restriction
      };
    }
  }

  return {
    blocked: false,
    castingClass,
    cost,
    costOptionsPending,
    doubleStompTargets,
    regenerationTarget,
    needsPreviousMagicPower
  };
}

/**
 * Deduct the Mana Points immediately before the roll (CR1 p. 159). A
 * subsequent automatic failure never refunds them. Nature-magic spending is
 * tracked for the Natural Power ledger as before.
 * @param {Actor} actor - Casting actor.
 * @param {number} cost - MP cost.
 * @param {object} spell - Spell Item document.
 * @returns {Promise<void>}
 */
export async function deductCastMP(actor, cost, spell) {
  const currentMP = characterResourceValue(actor, "mp");
  await updateCharacterResourceValue(actor, "mp", currentMP - Math.max(0, Number(cost) || 0));
  await trackNaturalPowerSpending(actor, cost, spell);
}

// ── Combat Preparation: once per name (CR1 p. 175) ─────────────────────────

/**
 * The ledger records CANONICAL spell names (Phase 2). Entries recorded before
 * the migration hold raw lowercased names that may carry leading ⏩/△
 * markers; those are canonicalized at READ time, so old-format ledgers keep
 * matching without any data migration.
 * @param {Actor} actor - Casting actor.
 * @returns {string[]} Canonical names already recorded for the active combat.
 */
function combatPreparationNames(actor) {
  const combatId = game?.combat?.id ?? "";
  const state = actor.getFlag(FLAG_SCOPE, "combatPreparationCasts") ?? null;
  if (!state || state.combatId !== combatId) return [];
  return [...(state.names || [])].map(name => canonicalSpellKey(name));
}

/**
 * Whether the spell name has already been cast during the current Combat
 * Preparation (CR1 p. 175: spells with the same name can only be cast once).
 * Comparison runs on canonical names: a markered spelling and the clean
 * spelling are the same spell. The ledger is scoped to the active combat;
 * without a combat there is no shared preparation window and nothing is
 * recorded.
 * @param {Actor} actor - Casting actor.
 * @param {object} spell - Spell Item document.
 * @returns {boolean}
 */
export function spellAlreadyCastInCombatPreparation(actor, spell) {
  const combatId = game?.combat?.id ?? "";
  if (!combatId) return false;
  return combatPreparationNames(actor).includes(canonicalSpellKey(spell?.name));
}

async function recordCombatPreparationCast(actor, spell) {
  const combatId = game?.combat?.id ?? "";
  if (!combatId) return;
  const names = combatPreparationNames(actor);
  names.push(canonicalSpellKey(spell?.name));
  await actor.setFlag(FLAG_SCOPE, "combatPreparationCasts", { combatId, names });
}

// ── Chat cards ─────────────────────────────────────────────────────────────

// Per-card unique suffix for the collapsible detail anchors: chat messages
// accumulate in the log, so a fixed id would always resolve to the FIRST
// message carrying it (sw25.mjs toggles details through getElementById).
let spellCardCounter = 0;

function spellCardId() {
  spellCardCounter += 1;
  return `spell-card-${spellCardCounter}`;
}

function spellModalityBadge(modality) {
  if (modality === "minor") return '<span class="sw25-spell-modality"><img src="systems/sw25-taka/assets/quickspell.svg" class="sw25-icon-quickspell" alt="Minor Action"> Minor Action</span>';
  if (modality === "preparation") return '<span class="sw25-spell-modality"><i class="fas fa-flag"></i> Combat Preparation △</span>';
  return '<span class="sw25-spell-modality"><i class="fas fa-bolt"></i> Major Action</span>';
}

// The Spellcasting check block: the principal result (natural + Magic Power
// = SV) stays always visible; the Magic Power composition (permanent parts
// and any temporary modifiers of this cast) collapses into a secondary
// detail, mirroring the attack card's breakdown.
function spellCheckBlock(check, magicPowerParts = [], detailId) {
  const parts = [`natural ${check.natural}`, `Magic Power ${check.magicPower}`];
  if (check.automaticSuccess) parts.push("<strong>+5 (automatic success)</strong>");
  // Permanent parts print as plain numbers (the sheet shows the same
  // composition); temporary modifiers and the locked Effects row keep an
  // explicit sign, and the Effects row names its sources: "Effects: -4 (Freeze)".
  // A zero locked row with no active effect is omitted (noise, not arithmetic).
  const partValue = part => (part.temporary || part.locked) ? escape(signedValue(part.value)) : escape(String(Number(part.value) || 0));
  const detail = magicPowerParts.length ? `
      <div class="sw25-spell-stat-detail" id="${detailId}" style="display:none;">
        <ul class="sw25-roll-breakdown">
          ${visibleBreakdownParts(magicPowerParts).map(part => `<li>${escape(part.label)}: ${partValue(part)}${sw25EffectSourcesSuffix(part.sources, escape)}</li>`).join("")}
        </ul>
      </div>` : "";
  return `
    <div class="sw25-spell-stat" data-target="${detailId}">
      <p class="sw25-spell-stat-summary" role="button" tabindex="0"><strong>Spellcasting check:</strong> ${parts.join(" + ")} — <strong>SV ${check.successValue}</strong></p>
      ${detail}
    </div>`;
}

function rollDamageButton(actor, spell, castingClass, successValue, targetUuid = "", castOptions = null) {
  // The AUTHENTIC cast SV travels to the damage procedure (DEC-6): the Power
  // Table never derives it. "0" is legitimate; the attribute is only absent
  // when there is genuinely no SV (impossible in a resolved cast).
  const mode = canonicalSpellName(spell?.name).name.trim().toLocaleLowerCase() === "fist of god" ? castOptions?.mode : null;
  const modeAttributes = mode
    && Number.isFinite(Number(mode.power))
    && Number.isFinite(Number(mode.critical))
    && typeof mode.id === "string"
    ? ` data-power-override="${Number(mode.power)}" data-critical-override="${Number(mode.critical)}" data-mode="${escape(mode.id)}"`
    : "";
  return `<button type="button" data-sw25-chat-action="roll-spell-damage" data-actor-id="${escape(actor.id)}" data-item-id="${escape(spell.id)}" data-class-id="${escape(castingClass.id)}" data-target-id="${escape(targetUuid)}" data-success-value="${Number(successValue)}"${modeAttributes}><i class="fas fa-dice-d6"></i> Roll Damage</button>`;
}

function rollHealingButton(actor, spell, castingClass, successValue, targetUuid = "") {
  // Mirrors the damage-button transport contract so the healing action can
  // resolve the same actor/item/class/target. The cast SV travels as a record
  // only: healing depends on the Power Table and Magic Power, never the SV.
  return `<button type="button" data-sw25-chat-action="roll-spell-healing" data-actor-id="${escape(actor.id)}" data-item-id="${escape(spell.id)}" data-class-id="${escape(castingClass.id)}" data-target-id="${escape(targetUuid)}" data-success-value="${Number(successValue)}"><i class="fas fa-heart"></i> Roll Healing</button>`;
}

function spellCastMetadata({ actor, spell, castingClass, cost }) {
  // Dispel Magic's printed Resistance is Neg, but no creature resistance roll
  // exists: the only opposed check is the Success Value comparison against the
  // targeted effect (CR I pp. 166-167). The card states that explicitly.
  const resistance = isDispelMagicSpell(spell)
    ? "Neg (target effect SV comparison)"
    : spellResistanceLabel(spell);
  return `<div class="sw25-spell-cast-meta"><span><strong>${escape(castingClass.name)} Magic Power:</strong> ${spellDamageMagicPower(actor, castingClass)}</span><span><strong>MP:</strong> ${cost}</span><span><strong>Resistance:</strong> ${escape(resistance)}</span></div>`;
}

// Phase 11a (M25): the MP note splits when a mako stone paid part of the cost
// — the metadata span above keeps the TOTAL, the note names the draw.
function spellMpNote(actor, cost, costBreakdown, { still = false } = {}) {
  const mako = Math.max(0, Number(costBreakdown?.mako) || 0);
  const stoneName = costBreakdown?.stoneName;
  if (mako <= 0 || !stoneName) {
    return `<p class="sw25-spell-mp-note"><em>${escape(actor.name)} ${still ? "still spends" : "spends"} ${cost} MP.</em></p>`;
  }
  return `<p class="sw25-spell-mp-note"><em>${escape(actor.name)} ${still ? "still spends" : "spends"} ${costBreakdown.casterMp} MP and draws ${mako} MP from ${escape(stoneName)}.</em></p>`;
}

// The badge describes the spell's outcome, never its numeric SV. For multiple
// targets, a fully affected target makes the overall result SUCCESS; if every
// target resists, any Half result makes it RESISTED (partial effect), otherwise
// it is FAILED (no effect). Individual lines retain every target's outcome.
// Cancellation results use the same badge over the lines that were actually
// evaluated (`countsForOutcome`): ineligible/untargeted effects never turn a
// cast into FAILED, and a cast with no eligible effect is NO VALID TARGET.
function spellOutcomeBadge(automaticSuccess, targetResults) {
  let label = "SUCCESS";
  let className = "sw25-spell-outcome-success";
  const evaluated = targetResults.filter(result => result.countsForOutcome !== false);
  if (!evaluated.length && targetResults.length) {
    label = "NO VALID TARGET";
    className = "sw25-spell-outcome-failure";
  } else if (automaticSuccess) {
    label = "AUTOMATIC SUCCESS";
    className = "sw25-spell-outcome-automatic";
  } else if (evaluated.length && evaluated.every(result => result.resisted)) {
    if (evaluated.some(result => result.halfDamage)) {
      label = "RESISTED";
      className = "sw25-spell-outcome-resisted";
    } else {
      label = "FAILED";
      className = "sw25-spell-outcome-failure";
    }
  }
  return `<div class="sw25-spell-outcome"><span class="sw25-spell-outcome-badge ${className}">${label}</span></div>`;
}

async function postAutomaticFailureCard({ actor, spell, castingClass, cost, check, magicPowerParts = [], costBreakdown = null }) {
  const detailId = spellCardId();
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="sw25-chat-card sw25-spell-card sw25-spell-failure"><h3>${escape(spell.name)}</h3>${spellModalityBadge("major")}<div class="sw25-spell-outcome"><span class="sw25-spell-outcome-badge sw25-spell-outcome-failure">FAILED</span></div>${spellCheckBlock(check, magicPowerParts, detailId)}${criticalFailureHTML()}<p class="sw25-spell-failure-note">The spell fizzles; its effects are not produced.</p>${spellCastMetadata({ actor, spell, castingClass, cost })}${spellMpNote(actor, cost, costBreakdown, { still: true })}${automaticFailureButton(actor)}</div>`
  });
}

// The cast card: name and modality, the PRINCIPAL result (outcome badge +
// the Spellcasting check block), per-target resistance outcomes, secondary
// cast data (Magic Power, MP cost, Resistance), and the damage action. The
// spell's metadata/description stay on the item sheet — the card keeps only
// the mechanical result of this cast.
// Exported for the cast-card routing tests (the action block is the contract
// under test; the function stays internal to the cast flow otherwise).
export async function postCastCard({ actor, spell, castingClass, cost, modality, check = null, targetResults = [], magicPowerParts = [], immediateComponents = [], costBreakdown = null, castOptions = null }) {
  const detailId = spellCardId();
  const automaticSuccess = modality === "major" && check?.automaticSuccess === true;
  const successValue = modality === "major" ? Number(check?.successValue ?? 0) : 0;
  // Always-cast principle (2026-12-07): a Dispel cast with NO selected owner
  // resolves with zero result lines and carries NO success/failure verdict —
  // only the cast, the roll and the cost; the GM manages the outcome. Any
  // dispel cast WITH result lines keeps its badge (NO VALID TARGET included).
  const outcomeBadge = isDispelMagicSpell(spell) && !targetResults.length
    ? ""
    : spellOutcomeBadge(automaticSuccess, targetResults);

  const lines = [];
  if (modality === "major") {
    lines.push(spellCheckBlock(check, magicPowerParts, detailId));
  } else if (modality === "minor") {
    lines.push('<p class="sw25-spell-no-check">Minor Action <img src="systems/sw25-taka/assets/quickspell.svg" class="sw25-icon-quickspell" alt="Minor Action">: no Spellcasting check is made — <strong>SV 0</strong>.</p>');
  } else {
    lines.push('<p class="sw25-spell-no-check">Combat Preparation (△): no Spellcasting check is made — <strong>SV 0</strong>.</p>');
  }
  if (targetResults.length) {
    lines.push(`<ul class="sw25-resistance-results">${targetResults.map(result => {
      // Phase 3b: the pending branch is gone (temporary resolves through the
      // Neg machinery). A temporary-resisted target renders with the affected
      // class — the effect DOES apply (clamped to 1 round); the summary text
      // carries the "resisted (Temporary)" distinction.
      const statusClass = result.statusClass ?? (result.resisted
        ? result.halfDamage ? "sw25-resistance-partial" : "sw25-resistance-resisted"
        : "sw25-resistance-affected");
      // Phase 9 (Task 7): a rules-stated activation check reports its outcome
      // in the affected target's summary — labelled game information, with
      // the not-applied consequence stated on a failure.
      const activationNote = result.activationCheck
        ? ` <span class="sw25-spell-activation-check">${escape(sw25ActivationCheckLine(result.activationCheck))}</span>`
        : "";
      return `<li class="sw25-resistance-line ${statusClass}">${result.summary}${activationNote}</li>`;
    }).join("")}</ul>`);
  }
  // Phase 9 (M16): the cast card announces the spell's concealment
  // requirements as game information — exactly when the cast CREATED an effect
  // carrying the flags (at least one affected, non-excluded, non-resisted
  // target). Concealment never gates targeting: this line informs, it does not
  // block.
  const castConcealment = sw25SpellConcealment(spell?.name);
  const concealmentPhrase = describeSw25Concealment(castConcealment?.blocks);
  if (concealmentPhrase
    && (targetResults ?? []).some(result => result?.target && !result.resisted && !result.excluded)) {
    lines.push(`<p class="sw25-spell-concealment-note">Concealment: ${escape(concealmentPhrase)}.</p>`);
  }
  // Phase 9 (M18): a reviewed reveal binding publishes its text-defined
  // subject as labelled game information. The effects subject (Analyze
  // Enchantment) resolves per AFFECTED target through the Effects-tab row
  // machinery — a resisted or excluded target is never listed as revealed;
  // zero findings publish the explicit line. Any other reviewed subject
  // publishes its reviewed text once (spell-level information, no per-target
  // claim). Non-M18 spells render no section at all.
  const spellReveal = sw25SpellReveal(spell?.name);
  if (spellReveal) {
    const sectionEntries = [];
    if (spellReveal.subject === "effects") {
      for (const result of targetResults ?? []) {
        if (!result?.target || result.resisted || result.excluded) continue;
        const targetLines = buildSw25RevealLines(result.target, spellReveal);
        if (!targetLines.length) continue;
        sectionEntries.push(`<li class="sw25-spell-reveal-target">${escape(result.target.name)}<ul class="sw25-spell-reveal-lines">${targetLines.map(line => `<li>${escape(line)}</li>`).join("")}</ul></li>`);
      }
    } else {
      for (const line of buildSw25RevealLines(null, spellReveal)) {
        sectionEntries.push(`<li>${escape(line)}</li>`);
      }
    }
    if (sectionEntries.length) {
      lines.push(`<div class="sw25-spell-reveal-section"><p class="sw25-spell-reveal-title">Revealed:</p><ul class="sw25-spell-reveal-list">${sectionEntries.join("")}</ul></div>`);
    }
  }
  // Phase 10 (M21): a spell whose table carries rider branches resolves a 2d
  // table per affected target at cast time; the cast card announces it.
  if (sw25SpellHasRiderTable(spell)) {
    lines.push('<p class="sw25-spell-table-note">Roll 2d for each affected target and consult the table.</p>');
  }
  if (canonicalSpellName(spell?.name).name.trim().toLocaleLowerCase() === "fast pain") {
    lines.push('<p class="sw25-spell-action-note">Fast Pain can be used once per round per target.</p>');
  }
  for (const line of sw25ActionEconomyLines(spell)) {
    lines.push(`<p class="sw25-spell-action-note">${escape(line)}</p>`);
  }
  // Phase 11a (M26, Task 8): the grant/ability outcome of THIS cast is
  // announced per AFFECTED target — the granted feat (Weapon Mastery/
  // Magician/Sharp Attacker), the bestowed grace (Grace of Lumiere) or the
  // informational ability line (Lock On). A resisted or excluded target
  // received nothing and is never listed.
  for (const result of targetResults ?? []) {
    if (!result?.target || result.resisted || result.excluded) continue;
    const grantLine = sw25M26CardLine({ spell, castOptions, target: result.target });
    if (grantLine) lines.push(`<p class="sw25-spell-grant-note">${escape(grantLine)}</p>`);
  }
  lines.push(spellCastMetadata({ actor, spell, castingClass, cost }));
  lines.push(spellMpNote(actor, cost, costBreakdown));
  if (immediateComponents.some(component => component.kind === "created-water")) {
    lines.push('<p class="sw25-spell-immediate-result">The Healing Water is created now. A character must drink it using a Major Action to receive the listed healing; drinking and healing are not automatic.</p>');
  }
  const healingComponents = immediateComponents.filter(component => component.kind === "manual-healing");
  const damageComponents = immediateComponents.filter(component => component.kind === "manual-damage");
  // Phase 3 review I-2: the M02 healing behavior owns the action block for
  // power-table spells (the roll routes the undead inversion itself), and the
  // generic damage fallback never serves an EXCLUDED target ("no effect on"
  // leaves nothing to roll against — CR II p. 176 / CR III p. 146). Resisted
  // targets keep their damage roll: a resisted half application still rolls,
  // then applies half.
  const healingBehavior = sw25SpellHealingBehavior(spell?.name);
  const healingTargets = (targetResults ?? []).filter(result => result.target && !result.resisted && !result.excluded);
  const damageTargets = (targetResults ?? []).filter(result => result.target && !result.excluded);
  const declaredModeId = typeof castOptions?.mode === "string"
    ? castOptions.mode
    : castOptions?.mode?.id;
  const fistOfGodMode = canonicalSpellName(spell?.name).name.trim().toLocaleLowerCase() === "fist of god"
    ? (sw25SpellCostBinding(spell)?.modes ?? []).find(mode => mode.id === declaredModeId)
    : null;
  const hasModePowerTable = fistOfGodMode
    && Number.isFinite(Number(fistOfGodMode.power))
    && Number.isFinite(Number(fistOfGodMode.critical));
  let actionBlock = "";
  if (healingComponents.length) {
    actionBlock = `<p class="sw25-spell-healing-action">${healingComponents.map(component => `${escape(component.targetName)}: ${rollHealingButton(actor, spell, castingClass, successValue, component.targetUuid)}`).join("<br>")}</p><p class="sw25-spell-healing-note"><em>The +4 to Fortitude, Willpower, and Death Checks for 1 round is tracked manually.</em></p>`;
  } else if (healingBehavior && spell.system.hasPowerTable && !isNaturalPower(spell)) {
    actionBlock = healingTargets.length
      ? `<p class="sw25-spell-healing-action">${healingTargets.map(result => `${escape(result.target.name)}: ${rollHealingButton(actor, spell, castingClass, successValue, result.target.uuid ?? result.target.id ?? "")}`).join("<br>")}</p>`
      : "";
  } else if ((spell.system.hasPowerTable || hasModePowerTable) && !isNaturalPower(spell)) {
    // Legacy convention: a targeted spell's card always offers damage
    // initiation (no targets → empty target-id → selection dialog). The I-2
    // gate only removes the button when EVERY resolved target was excluded.
    actionBlock = (!targetResults.length || damageTargets.length)
      ? `<p class="sw25-spell-damage-action">${damageComponents.length
        ? damageComponents.map(component => `${escape(component.targetName)}: ${rollDamageButton(actor, spell, castingClass, successValue, component.targetUuid, castOptions)}`).join("<br>")
        : rollDamageButton(actor, spell, castingClass, successValue, damageTargets.length === 1 ? damageTargets[0].target?.uuid ?? "" : "", castOptions)}</p>`
      : "";
  } else {
    // Phase 3 (M02 transfer): the binding-driven transfer flow. ONE button
    // carries every eligible target — the paid amount is split across all of
    // them (equal-down), so per-target buttons would break the split.
    const transferBehavior = sw25SpellHealingBehavior(spell?.name);
    if (transferBehavior?.transfer) {
      const eligibleUuids = (targetResults ?? [])
        .filter(result => result.target && !result.resisted && !result.excluded)
        .map(result => result.target.uuid ?? result.target.id)
        .filter(uuid => typeof uuid === "string" && uuid !== "");
      if (eligibleUuids.length) {
        actionBlock = `<p class="sw25-spell-transfer-action">${transferHpButton(actor, eligibleUuids, transferBehavior.transfer.min, transferBehavior.transfer.max, spell.name)}</p><p class="sw25-spell-healing-note"><em>${escape(actor.name)} pays HP from their own total; each target receives twice as much, split equally (rounded down).</em></p>`;
      }
    }
  }
  lines.push(actionBlock);
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="sw25-chat-card sw25-spell-card"><h3>${escape(spell.name)}</h3>${spellModalityBadge(modality)}${outcomeBadge}${lines.join("")}</div>`
  });
}

// ── Post-cast consequences ─────────────────────────────────────────────────

// Damage and spell-specific consequences. The Power Table procedures are
// independent of the Spellcasting check: a table fumble cancels only the
// damage of that roll, never the cast (its effects were already created in
// step 7). Regeneration and Exhaustive Sucking respect a resisted target:
// their dedicated flows receive nothing when the target resisted.
async function dispatchSpellConsequences({ actor, spell, castingClass, targetResults = [], castOptions = null }) {
  const doubleStomp = isDoubleStomp(spell);
  const regenerationSpell = regenerationSpellData(spell);
  if (specialDamageBands(spell).length > 0 && !doubleStomp) {
    await rollSpecialSpellDamage({ actor, spell, castingClass });
  }
  if (doubleStomp) {
    await rollDoubleStompDamage({ actor, spell, castingClass, targets: targetResults.map(result => result.target) });
  }
  if (isNaturalPower(spell)) await rollNaturalPower({ actor, spell });
  const costBinding = sw25SpellCostBinding(spell);
  if (costBinding?.kind === "extra" && costBinding.creditOnFailedResist === true) {
    const extra = Math.max(0, Math.min(
      Number(costBinding.extraMax) || 0,
      Number(castOptions?.extra) || 0
    ));
    if (extra > 0) {
      for (const result of targetResults ?? []) {
        if (!result?.target || result.resisted) continue;
        try {
          await requestTransferManaCredit({ actor: result.target, amount: extra });
        } catch (error) {
          ui.notifications.error(error?.message || `Could not credit Transfer Mana to ${result.target.name}.`);
        }
      }
    }
  }
  if (regenerationSpell) {
    // The regeneration spell validates exactly ONE target in
    // prepareSpellCast; that target is the first resistance outcome.
    const regenerationResult = targetResults[0] || null;
    if (regenerationResult?.resisted) {
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `<div class="sw25-chat-card spell-card"><h3>${escape(spell.name)}</h3><p><strong>${escape(regenerationResult.target.name)}</strong> resisted the spell; the regeneration was not started.</p></div>`
      });
    } else if (regenerationResult?.target) {
      await requestRegenerationSpell({ target: regenerationResult.target, caster: actor, spell });
    }
  }
  if (isExhaustiveSucking(spell)) {
    await resolveExhaustiveSucking({ actor, spell, castingClass });
  }
}

// ── The three casting flows ────────────────────────────────────────────────

/**
 * MAJOR ACTION cast (CR1 p. 174): the complete flow — validation, targets,
 * MP deduction before the roll, Spellcasting check, SV, per-target
 * resistances, effects and (independently) Power Table damage.
 *
 * @param {object} input
 * @param {Actor} input.actor - Casting actor.
 * @param {Item} input.spell - Spell Item document.
 * @param {boolean} [input.applyCost=true] - Deduct the MP (sheets pass their
 *   editability; observers never write the actor).
 * @param {object} [input.dialogs] - Dialog overrides (tests).
 * @param {Function|null} [input.promptModifiers=null] - Optional prompt for
 *   temporary modifiers: the SHARED dialog of rules/roll-modifiers.mjs
 *   (openRollModifiersDialog), injected by the sheets on Shift+click. The
 *   enabled modifiers join the effective Magic Power of this cast's SV —
 *   the roll itself stays a plain 2d6 (CR1 p. 159). Cancellation aborts the
 *   cast BEFORE the MP cost (no side effects). Null skips the prompt.
 * @returns {Promise<{cast: boolean, automaticFailure?: boolean, check?: object,
 *   targetResults?: Array, mpSpent: number}>}
 */
export async function castSpellAsMajor({ actor: rawActor, spell, applyCost = true, dialogs = {}, promptModifiers = null } = {}) {
  // A sheet opened from an unlinked token passes the synthetic actor view;
  // the cast (MP, casterUUID, combat anchor) always runs on the base Actor.
  const actor = resolveSw25BaseActor(rawActor);
  let prepared = prepareSpellCast({ actor, spell });
  // Phase 5 enforcement (spec §6): a restriction block is reported FIRST
  // (toast + whisper), then a GM is offered the one-click override. A
  // confirmed override re-validates with bypassRestriction and continues the
  // cast as if not blocked (the public override note is posted by the
  // helper); anything else returns blocked quietly — the notice already went
  // out, and no MP, roll or dialog was ever reached. The report fires exactly
  // once per enforcement event, before the dialog.
  if (prepared.blocked && prepared.restriction) {
    const action = `cast ${spell.name}`;
    await sw25ReportRestrictionBlock({ actor, facet: prepared.restriction.facet, reason: prepared.restriction.reason, action });
    const override = await sw25MaybeOverrideForGM({ actor, facet: prepared.restriction.facet, reason: prepared.restriction.reason, action });
    if (!override) return { cast: false, mpSpent: 0 };
    prepared = prepareSpellCast({ actor, spell, bypassRestriction: true });
  }
  if (prepared.blocked) { warn(prepared.reason); return { cast: false, mpSpent: 0 }; }

  // Combat Preparation restrictions
  if (isInCombatPreparationPhase() && isStrictCombatPreparationEnabled()) {
    warn(`Major Action casting is not allowed during Combat Preparation when strict rules are enforced. Use the Combat Preparation (△) modality for spells marked △.`);
    return { cast: false, mpSpent: 0 };
  }

  // Optional temporary-modifier prompt: the SHARED dialog of
  // rules/roll-modifiers.mjs, seeded with the caster's permanent Magic Power
  // parts (never a parallel modifier system). It opens BEFORE the MP cost so
  // a cancellation aborts the cast without side effects. The dialog's
  // enabled total IS the effective Magic Power of this cast's SV (the
  // permanent parts are seeded into it, so they are never added twice); the
  // roll itself stays a plain 2d6.
  const permanentMagicPowerParts = spellcastingMagicPowerParts(actor, prepared.castingClass);
  let effectiveMagicPower = null;
  let magicPowerParts = permanentMagicPowerParts;
  if (typeof promptModifiers === "function") {
    const modifiers = await promptModifiers({
      title: `${spell.name} — Spellcasting Modifiers`,
      diceFormula: "2d6",
      hint: "Temporary modifiers apply only to this cast: they join the effective Magic Power of the Success Value (the roll itself stays 2d6). Actor data and the sheet are not changed.",
      submitLabel: "Cast Spell",
      parts: permanentMagicPowerParts
    });
    if (!modifiers) return { cast: false, cancelled: true, mpSpent: 0 };
    let chosen = modifiers.map(normalizeModifier);
    const costBinding = sw25SpellCostBinding(spell);
    if (costBinding?.blockMetamagicTargets === true) {
      const prohibited = chosen.filter(part =>
        String(part.label ?? "").trim().toLocaleLowerCase() === "metamagic/targets"
      );
      if (prohibited.length > 0) {
        chosen = chosen.filter(part =>
          String(part.label ?? "").trim().toLocaleLowerCase() !== "metamagic/targets"
        );
        warn(`${canonicalSpellName(spell.name).name} cannot be used with Metamagic/Targets (printed prohibition; AB p. 22).`);
      }
    }
    effectiveMagicPower = enabledModifiersTotal(chosen);
    // The card's breakdown shows the permanent composition plus only the
    // temporary rows the user added (the permanent ones are already listed).
    magicPowerParts = [...permanentMagicPowerParts, ...chosen.filter(part => part.temporary)];
  }

  // (2b) Dispel Magic declares its target effect BEFORE the MP cost and the
  // roll (CR I p. 167): the choice can never be informed by the attempt's SV,
  // and abandoning the declaration aborts the cast with no side effects.
  let targets = null;
  let dispelDeclaration = null;
  if (isDispelMagicSpell(spell)) {
    targets = castSpellTargetList({ actor, spell, prepared });
    const declaration = await declareDispelCancellation({ targets, dialogs });
    if (declaration.cancelled) return { cast: false, cancelled: true, mpSpent: 0 };
    dispelDeclaration = declaration.selection;
  }

  // (2b-removal) Phase 8 (M13): a promoted type-removal spell (Cure Poison,
  // Calm) declares its affected effects BEFORE the MP cost under the same
  // convention — scope "one" opens the chooser, scope "all" declares every
  // eligible effect without one (CR I p. 233 / CR II p. 178).
  const removalBinding = sw25SpellRemovalBinding(spell);
  let removalDeclarations = null;
  if (removalBinding) {
    targets ??= castSpellTargetList({ actor, spell, prepared });
    const declaration = await sw25DeclareRemoval({ actor, spell, targets, dialogs });
    if (declaration.cancelled) return { cast: false, cancelled: true, mpSpent: 0 };
    removalDeclarations = declaration.declarations;
  }

  // (2c) A single-creature Target declares its ONE target BEFORE the MP cost
  // (the Dispel Magic declaration-before-cost convention): cancelling the
  // pick aborts the cast with no side effects. Self-targeted spells always
  // resolve onto the caster, ignoring any token selection.
  const singleTargetDeclaration = await declareSingleTarget({ actor, spell, dialogs });
  if (singleTargetDeclaration.cancelled) return { cast: false, cancelled: true, mpSpent: 0 };
  const summonDeclaration = await declareSummonFairyStep({ actor, spell, dialogs });
  if (summonDeclaration?.cancelled) return { cast: false, cancelled: true, mpSpent: 0 };
  // Phase 11a (M25/M26): the pre-cost options (mako stone, mode, extra,
  // variant, MP Save adjustment, grant choice) are declared BEFORE any
  // payment — a cancelled dialog or an unaffordable resolution aborts the
  // cast with zero side effects. The RESOLVED target list is hoisted here so
  // the M26 grant dialog sees the real target (its possession/grace
  // exclusions are per-target) and the validator re-checks the SAME list.
  let castTargets = castSpellTargetList({ actor, spell, prepared, declaredTargets: singleTargetDeclaration.targets });
  const enchantmentDeclaration = await declareEquipmentEnchantmentStep({ actor, spell, targets: castTargets, dialogs });
  if (enchantmentDeclaration.cancelled) return { cast: false, cancelled: true, mpSpent: 0 };
  if (enchantmentDeclaration.paired) castTargets = enchantmentDeclaration.paired.targets;
  const cleanClothesDeclaration = await declareCleanClothesGarmentStep({ spell, targets: castTargets, dialogs });
  if (cleanClothesDeclaration.cancelled) return { cast: false, cancelled: true, mpSpent: 0 };
  if (cleanClothesDeclaration.unavailable) return { cast: false, notApplied: true, reason: cleanClothesDeclaration.reason, mpSpent: 0 };
  const castOptions = await declareCastOptionsStep({ actor, spell, castingClass: prepared.castingClass, targets: castTargets, dialogs });
  if (!castOptions) return { cast: false, cancelled: true, mpSpent: 0 };
  const settlement = sw25ValidateCastCost({
    actor,
    spell,
    castingClass: prepared.castingClass,
    targets: castTargets,
    castOptions
  });
  if (!settlement.ok) { warn(settlement.reason); return { cast: false, mpSpent: 0 }; }
  await sw25EscapePreCastAdvisory({ actor, spell }, dialogs?.entityEnv ?? {});

  // (3) MP deduction happens immediately BEFORE the roll; a fizzle below
  // never refunds it. The mako stone (when used) is spent first and the
  // caster pays only the remainder.
  const costBreakdown = await sw25SettleCastCost({ actor, spell, castOptions, settlement, applyCost });

  // Phase 4 (ruling 7): the Major Action is committed here (the MP are
  // already spent — even an automatic failure performed the action). Mark the
  // acted-this-turn flag the turn-end trigger consumer reads + clears
  // (Blade Barrier's skipIfNoActions, CR II p. 132).
  await setSw25ActedThisTurn(actor);

  // (4)+(5) The Spellcasting check and the ONE authoritative SV.
  const check = await rollSpellcastingCheck({ actor, castingClass: prepared.castingClass, magicPower: effectiveMagicPower });

  // Natural double 1: the spell fails outright. No resistances are needed
  // (CR1 p. 168), no effects are created, no damage is rolled. The MP stay
  // spent and the player may voluntarily register the Automatic Failure.
  if (check.automaticFailure) {
    await postAutomaticFailureCard({ actor, spell, castingClass: prepared.castingClass, cost: costBreakdown.total, check, magicPowerParts, costBreakdown });
    return { cast: false, automaticFailure: true, mpSpent: costBreakdown.total, check };
  }

  // (2)+(6) Targets and their individual resistances (one shared check).
  // Dispel Magic is the exception: its target is an effect, not a creature,
  // so the normal resistance phase does not run (the printed Neg is the
  // effect-SV comparison, CR I pp. 166-167). Eligible effects only are
  // compared and removed through EffectService (DEC-7/DEC-8).
  targets = targets ?? castTargets;
  let targetResults;
  if (removalBinding) {
    // Phase 8 (M13): the removal spells' target is an EFFECT OF A TYPE, not a
    // creature — the resistance phase does not run; each declared effect is
    // contested against its stored SV through the authoritative relay.
    targetResults = await sw25ResolveRemoval({
      targets,
      successValue: check.successValue,
      automaticSuccess: check.automaticSuccess,
      declared: removalDeclarations,
      caster: actor,
      spell,
      dialogs
    });
  } else if (isDispelMagicSpell(spell)) {
    targetResults = await resolveDispelCancellation({
      targets,
      successValue: check.successValue,
      automaticSuccess: check.automaticSuccess,
      caster: actor,
      declared: dispelDeclaration,
      dialogs
    });
  } else {
    // Phase 11a (M25): a chosen Nature's Reprisal variant carries its own
    // resistance (Neg 14 MP default / Temporary 21 MP); the printed default
    // governs when no variant was declared.
    const resistanceType = castOptions?.variant?.resistance ?? getSpellResistance(spell);
    targetResults = await resolveCastTargets({
      caster: actor,
      spell,
      resistanceType,
      successValue: check.successValue,
      targets,
      dialogs
    });
  }

  // (7) Spell effects: the Instant/X persistent components are created NOW,
  // with the authentic cast SV, only for targets that did not resist.
  const immediateComponents = await createCastEffects({
    spell,
    caster: actor,
    castingClass: prepared.castingClass,
    targetResults,
    successValue: check.successValue,
    successValueSource: check.automaticSuccess ? "automatic" : "check",
    dialogs,
    entityEnv: dialogs?.entityEnv ?? {},
    summonDeclaration,
    castOptions,
    equipmentEnchantment: enchantmentDeclaration.payload,
    equipmentEnchantmentsByTarget: enchantmentDeclaration.paired?.payloadByTargetUuid ?? null,
    cleanClothesItemUuid: cleanClothesDeclaration.itemUuid
  });

  // (8) The cast card (with the check, the resistance results and the damage
  // button carrying the authentic SV) and the spell's own consequences.
  await postCastCard({ actor, spell, castingClass: prepared.castingClass, cost: costBreakdown.total, modality: "major", check, targetResults, magicPowerParts, immediateComponents, costBreakdown, castOptions });
  await dispatchSpellConsequences({ actor, spell, castingClass: prepared.castingClass, targetResults, castOptions });

  return { cast: true, check, targetResults, mpSpent: costBreakdown.total };
}

/**
 * MINOR ACTION cast (⏩, CR1 p. 174): a SEPARATE flow, never merged with the
 * Major Action. No Spellcasting check is made, the SV is 0, and the spell
 * may be cast as many times as the caster wishes (MP per cast). Cast
 * conditions still apply; resistances are still resolved (with SV 0) and the
 * persistent Instant/X components are created at cast time with SV 0.
 *
 * @param {object} input - Same as castSpellAsMajor.
 * @returns {Promise<{cast: boolean, successValue: number, targetResults?: Array, mpSpent: number}>}
 */
export async function castSpellAsMinor({ actor, spell, applyCost = true, dialogs = {} } = {}) {
  if (!isMinorActionSpell(spell)) {
    warn(`${spell.name} cannot be cast with a Minor Action (no ⏩ marker).`);
    return { cast: false, mpSpent: 0 };
  }
  // Phase 5 enforcement (spec §6): the same guarded pattern as the Major
  // flow, ahead of the shared no-check body. On a confirmed override the body
  // re-validates with bypassRestriction (one report, one dialog per
  // enforcement event); ordinary non-restriction blocks keep warn()ing inside
  // the shared body.
  const baseActor = resolveSw25BaseActor(actor);
  const prepared = prepareSpellCast({ actor: baseActor, spell });
  let bypassRestriction = false;
  if (prepared.blocked && prepared.restriction) {
    const action = `cast ${spell.name}`;
    await sw25ReportRestrictionBlock({ actor: baseActor, facet: prepared.restriction.facet, reason: prepared.restriction.reason, action });
    const override = await sw25MaybeOverrideForGM({ actor: baseActor, facet: prepared.restriction.facet, reason: prepared.restriction.reason, action });
    if (!override) return { cast: false, mpSpent: 0 };
    bypassRestriction = true;
  }
  return castSpellWithoutCheck({ actor, spell, applyCost, dialogs, modality: "minor", bypassRestriction });
}

/**
 * COMBAT PREPARATION cast (△, CR1 p. 175): a SEPARATE flow with its OWN
 * restriction — spells with the same name can only be cast once during
 * Combat Preparation. No Spellcasting check, SV 0.
 *
 * @param {object} input - Same as castSpellAsMajor.
 * @returns {Promise<{cast: boolean, successValue: number, targetResults?: Array, mpSpent: number}>}
 */
export async function castSpellInCombatPreparation({ actor, spell, applyCost = true, dialogs = {} } = {}) {
  if (!isInCombatPreparationPhase()) {
    warn(`Combat Preparation casting is only allowed during Combat Preparation phase.`);
    return { cast: false, mpSpent: 0 };
  }
  if (!isCombatPreparationSpell(spell)) {
    warn(`${spell.name} cannot be cast during Combat Preparation (no △ marker).`);
    return { cast: false, mpSpent: 0 };
  }
  if (spellAlreadyCastInCombatPreparation(actor, spell)) {
    warn(`${spell.name} has already been cast during this Combat Preparation.`);
    return { cast: false, mpSpent: 0 };
  }
  // Phase 5 enforcement (spec §6): the same guarded pattern as the Major and
  // Minor flows, ahead of the shared no-check body (see castSpellAsMinor).
  const baseActor = resolveSw25BaseActor(actor);
  const prepared = prepareSpellCast({ actor: baseActor, spell });
  let bypassRestriction = false;
  if (prepared.blocked && prepared.restriction) {
    const action = `cast ${spell.name}`;
    await sw25ReportRestrictionBlock({ actor: baseActor, facet: prepared.restriction.facet, reason: prepared.restriction.reason, action });
    const override = await sw25MaybeOverrideForGM({ actor: baseActor, facet: prepared.restriction.facet, reason: prepared.restriction.reason, action });
    if (!override) return { cast: false, mpSpent: 0 };
    bypassRestriction = true;
  }
  const result = await castSpellWithoutCheck({ actor, spell, applyCost, dialogs, modality: "preparation", bypassRestriction });
  if (result.cast) await recordCombatPreparationCast(actor, spell);
  return result;
}

// Shared body of the two no-check modalities. They stay separate entry
// points with distinct rules and distinct cards; only the mechanical core
// (validate → pay → SV 0 → resistances → effects → consequences) is shared.
// `bypassRestriction` is the entry points' GM-override re-entry: their guard
// has already reported the block and obtained the override, so the shared
// re-validation must not re-block on the restriction (the notice is posted
// exactly once, upstream).
async function castSpellWithoutCheck({ actor: rawActor, spell, applyCost, dialogs, modality, bypassRestriction = false }) {
  // Same canonicalization as castSpellAsMajor: the base Actor is the caster of
  // record for the Minor (⏩) and Combat Preparation (△) modalities too.
  const actor = resolveSw25BaseActor(rawActor);
  const prepared = prepareSpellCast({ actor, spell, bypassRestriction });
  if (prepared.blocked) { warn(prepared.reason); return { cast: false, mpSpent: 0 }; }
  // Phase 8 (M13): the removal spells have no ⏩/△ markers, but a markered
  // fixture (or a future data pass) must never resolve through the no-check
  // flow — the contested check IS the removal (CR I p. 233).
  if (sw25SpellRemovalBinding(spell)) {
    warn(`${spell.name} must be cast as a Major Action.`);
    return { cast: false, mpSpent: 0 };
  }
  // The single-target declaration precedes the MP cost (declaration-before-
  // cost convention), so a cancelled pick returns mpSpent: 0 — unlike the
  // Dispel declaration below, which postdates this flow's historical cost
  // order and reports the already-spent cost.
  const singleTargetDeclaration = await declareSingleTarget({ actor, spell, dialogs });
  if (singleTargetDeclaration.cancelled) return { cast: false, cancelled: true, mpSpent: 0 };
  const summonDeclaration = await declareSummonFairyStep({ actor, spell, dialogs });
  if (summonDeclaration?.cancelled) return { cast: false, cancelled: true, mpSpent: 0 };
  // Phase 11a (M25/M26): the same pre-cost option seam as the Major flow,
  // with the resolved target list hoisted for the M26 grant dialog and the
  // validator (same list, both consumers).
  let castTargets = castSpellTargetList({ actor, spell, prepared, declaredTargets: singleTargetDeclaration.targets });
  const enchantmentDeclaration = await declareEquipmentEnchantmentStep({ actor, spell, targets: castTargets, dialogs });
  if (enchantmentDeclaration.cancelled) return { cast: false, cancelled: true, mpSpent: 0 };
  if (enchantmentDeclaration.paired) castTargets = enchantmentDeclaration.paired.targets;
  const cleanClothesDeclaration = await declareCleanClothesGarmentStep({ spell, targets: castTargets, dialogs });
  if (cleanClothesDeclaration.cancelled) return { cast: false, cancelled: true, mpSpent: 0 };
  if (cleanClothesDeclaration.unavailable) return { cast: false, notApplied: true, reason: cleanClothesDeclaration.reason, mpSpent: 0 };
  const castOptions = await declareCastOptionsStep({ actor, spell, castingClass: prepared.castingClass, targets: castTargets, dialogs });
  if (!castOptions) return { cast: false, cancelled: true, mpSpent: 0 };
  const settlement = sw25ValidateCastCost({
    actor,
    spell,
    castingClass: prepared.castingClass,
    targets: castTargets,
    castOptions
  });
  if (!settlement.ok) { warn(settlement.reason); return { cast: false, mpSpent: 0 }; }
  await sw25EscapePreCastAdvisory({ actor, spell }, dialogs?.entityEnv ?? {});
  const costBreakdown = await sw25SettleCastCost({ actor, spell, castOptions, settlement, applyCost });
  // Phase 4 (ruling 7): a Minor Action (⏩) IS a turn action — the marker is
  // set too. Combat Preparation (△) happens before the rounds and never
  // marks the flag (the marker is turn-scoped).
  if (modality === "minor") await setSw25ActedThisTurn(actor);
  // No dice are rolled, so no automatic failure can occur (CR1 p. 174).
  const successValue = 0;
  const targets = castTargets;
  // Dispel Magic also declares its single target effect before the attempt
  // is resolved (no check is rolled in these modalities).
  let dispelDeclaration = null;
  if (isDispelMagicSpell(spell)) {
    const declaration = await declareDispelCancellation({ targets, dialogs });
    if (declaration.cancelled) return { cast: false, cancelled: true, mpSpent: costBreakdown.total };
    dispelDeclaration = declaration.selection;
  }
  const targetResults = isDispelMagicSpell(spell)
    ? await resolveDispelCancellation({ targets, successValue, declared: dispelDeclaration, caster: actor, dialogs })
    : await resolveCastTargets({
      caster: actor,
      spell,
      // Phase 11a (M25): the variant's resistance overrides the printed one.
      resistanceType: castOptions?.variant?.resistance ?? getSpellResistance(spell),
      successValue,
      targets,
      dialogs
    });
  const immediateComponents = await createCastEffects({
    spell,
    caster: actor,
    castingClass: prepared.castingClass,
    targetResults,
    successValue,
    successValueSource: "none",
    dialogs,
    entityEnv: dialogs?.entityEnv ?? {},
    summonDeclaration,
    castOptions,
    equipmentEnchantment: enchantmentDeclaration.payload,
    equipmentEnchantmentsByTarget: enchantmentDeclaration.paired?.payloadByTargetUuid ?? null,
    cleanClothesItemUuid: cleanClothesDeclaration.itemUuid
  });
  await postCastCard({ actor, spell, castingClass: prepared.castingClass, cost: costBreakdown.total, modality, check: null, targetResults, immediateComponents, costBreakdown, castOptions });
  await dispatchSpellConsequences({ actor, spell, castingClass: prepared.castingClass, targetResults, castOptions });
  return { cast: true, successValue, targetResults, mpSpent: costBreakdown.total };
}

/**
 * Targets of a cast: the validated special targets when the spell demands
 * them (Double Stomp pairs; the Regeneration character), otherwise the
 * targeted tokens. When no target was selected, the persistent components
 * of a self-cast resolve onto the CASTER for unresistable spells (the
 * classic buff case); resolvable resistances with no target create nothing
 * rather than guessing a receiver.
 * @param {object} input
 * @returns {Actor[]}
 */
function castSpellTargetList({ actor, spell, prepared, declaredTargets = null }) {
  if (isDoubleStomp(spell)) return prepared.doubleStompTargets;
  if (regenerationSpellData(spell)) return [prepared.regenerationTarget];
  // The pre-cost single-target declaration (pick dialog or Self override)
  // replaces the raw token selection whenever it produced a target list.
  if (Array.isArray(declaredTargets)) return declaredTargets;
  const targets = castTargetsFromTokens();
  if (targets.length) return targets;
  const resistanceType = getSpellResistance(spell);
  return resistanceType === "cant" || resistanceType === null ? [actor] : [];
}
