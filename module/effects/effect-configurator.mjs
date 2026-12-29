// Sword World 2.5 - UI-independent helpers for the Effects configurator.
//
// The application owns presentation and DOM state. This module only adapts
// Generic Effect and Damage Vulnerability form values to the existing
// configured-effect builder and resolves the Actor selection used by direct
// application. No documents are created here and no separate validation or
// effect lifecycle is introduced.

import {
  buildSw25ConfiguredEffect,
  SW25_CONFIGURED_EFFECT_DURATION_SCALES
} from "./configured-effect.mjs";
import {
  DAMAGE_VULNERABILITY_RULE_KEY
} from "./damage-vulnerability.mjs";
import {
  SW25_CURSE_EFFECT_TYPE,
  SW25_WORDBREAK_PHYSICAL_STATE_TYPES
} from "./effect-cancellation.mjs";
import { SW25_TRIGGER_EVENTS, SW25_TRIGGER_KINDS, sw25TriggerEventKindAllowed } from "./trigger-engine.mjs";
import { sw25ActorFromToken } from "../rules/actor-identity.mjs";
import { EFFECT_TARGETS } from "./targets.mjs";
import { SKILL_DEFINITIONS } from "../rules/skill-definitions.mjs";
import { SW25_CONCEALMENT_STATES } from "./concealment.mjs";

/** Initial Damage Vulnerability form values (session-only, not a setting). */
export const SW25_DAMAGE_VULNERABILITY_DEFAULTS = Object.freeze({
  name: "Damage Vulnerability",
  description: "",
  additionalDamage: "2",
  category: "any",
  element: "any",
  source: ""
});

/**
 * Initial Generic Effect form values (session-only, not a setting).
 *
 * `magical` is the strict boolean classification: "magical" (true) or
 * "nonmagical" (false). New effects default to non-magical/unconfirmed.
 * The creator prepares persistent (X) effects only. Manual scales are
 * GM-managed; `rounds` uses a positive counter and the existing direct
 * roundEnd expiry flow. Instant and Instant/X immediate components belong to
 * action-specific casting flows and are not generic persistent descriptors.
 */
export const SW25_GENERIC_EFFECT_DEFAULTS = Object.freeze({
  name: "New Effect",
  description: "",
  magical: "nonmagical",
  successValue: "0",
  effectType: "",
  durationScale: "",
  durationValue: "1",
  conditionId: "",
  // Phase 4 (M14/M15): the optional trigger response. The event/kind selects
  // are the closed trigger-engine vocabularies; the rest are blank-when-unused
  // form texts and a checkbox state.
  triggerEvent: "",
  triggerKind: "",
  triggerAmount: "",
  triggerDamageTypes: "",
  triggerSourceTypes: "",
  triggerUses: "",
  triggerSkipIfNoActions: false,
  // Phase 9 (Task 8): the optional canonical concealment state (closed
  // catalog select; blank = no concealment).
  concealmentStateId: "",
  // M20 (2026-12-28): the optional equipment enchantment fields (blank =
  // no enchantment; the enabled gate reveals the optional special pair).
  enchantmentScope: "",
  enchantmentElement: "",
  enchantmentBonus: "",
  enchantmentMagicalWeapon: true,
  enchantmentDefenseBonus: "",
  enchantmentSpecial: false,
  enchantmentCritical: "",
  enchantmentFixed: ""
});

/** Magical-classification choices (maps to the boolean `isMagical` field). */
export const SW25_GENERIC_MAGICAL_OPTIONS = Object.freeze([
  { id: "nonmagical", label: "Non-magical" },
  { id: "magical", label: "Magical" }
]);

/** Effect Type classifications with an implemented cancellation role. */
export const SW25_GENERIC_EFFECT_TYPE_OPTIONS = Object.freeze([
  { id: "", label: "Unclassified" },
  { id: SW25_CURSE_EFFECT_TYPE, label: "Curse" },
  ...[...SW25_WORDBREAK_PHYSICAL_STATE_TYPES].map(id => ({
    id,
    label: id[0].toUpperCase() + id.slice(1)
  }))
]);

/** Persistent duration choices exposed by the generic creator. */
export const SW25_GENERIC_DURATION_OPTIONS = Object.freeze([
  { id: "", label: "None (no duration recorded)" },
  ...SW25_CONFIGURED_EFFECT_DURATION_SCALES.map(id => ({
    id,
    label: id === "rounds" ? "Rounds (round-end expiry)" : id[0].toUpperCase() + id.slice(1)
  }))
]);

/** Trigger event choices (Phase 4, M14/M15) from the closed vocabulary. */
const SW25_TRIGGER_EVENT_LABELS = Object.freeze({
  damageTaken: "Damage taken",
  attackTargeted: "Attack targeted",
  roundEnd: "Round end",
  turnEnd: "Turn end"
});
export const SW25_GENERIC_TRIGGER_EVENT_OPTIONS = Object.freeze([
  { id: "", label: "No trigger" },
  ...SW25_TRIGGER_EVENTS.map(id => ({ id, label: SW25_TRIGGER_EVENT_LABELS[id] ?? id }))
]);

/** Trigger response choices (Phase 4, M14/M15) from the closed vocabulary. */
const SW25_TRIGGER_KIND_LABELS = Object.freeze({
  reduce: "Reduce damage",
  immunity: "Grant immunity",
  absorb: "Absorb into MP",
  reflect: "Reflect damage",
  heal: "Heal",
  damage: "Deal damage"
});
export const SW25_GENERIC_TRIGGER_KIND_OPTIONS = Object.freeze([
  { id: "", label: "No response" },
  ...SW25_TRIGGER_KINDS.map(id => ({ id, label: SW25_TRIGGER_KIND_LABELS[id] ?? id }))
]);

/**
 * Trigger response choices filtered by the SELECTED event (review fix R5):
 * an event×kind pair no consumer executes is rejected at validation time, so
 * the form never offers one. "No response" is always available; with no event
 * selected only "No response" is offered (an event-less kind is rejected).
 * @param {*} event - The selected trigger event ("" when none).
 * @returns {Array<{id: string, label: string}>} The filtered option list.
 */
export function sw25GenericTriggerKindOptionsFor(event) {
  return SW25_GENERIC_TRIGGER_KIND_OPTIONS.filter(option => option.id === ""
    || sw25TriggerEventKindAllowed(event, option.id));
}

/**
 * Map a magical form value to the strict boolean `isMagical` field.
 * Missing values and the retired "unspecified" choice normalize to false for
 * backward compatibility; arbitrary malformed values are never treated as
 * magical.
 * @param {*} value - Form value.
 * @returns {{ok: true, isMagical: boolean}|{ok: false, code: string, error: string}}
 */
function magicalClassification(value) {
  if (value === true || value === "magical" || value === "true") return { ok: true, isMagical: true };
  if (value === false || value === "nonmagical" || value === "non-magical" || value === "false"
    || value === undefined || value === null || value === "" || value === "unspecified") {
    return { ok: true, isMagical: false };
  }
  return {
    ok: false,
    code: "invalid-magical",
    error: "Magical classification must be Magical or Non-magical."
  };
}

/**
 * Grouped destination options for the numeric-modifier editor (Phase 12
 * catch-up, M04 shape): ONLY the ARITHMETIC entries of the targets catalog,
 * grouped by their catalog group, plus the parameterized skill-check family
 * (`skill.all` + one entry per shared skill definition). Reserved
 * destinations (`special.*`, `condition.*`) are deliberately absent: a
 * change toward them is diagnosed and never applied (targets.mjs), so
 * offering them would author inert effects.
 * @returns {Array<{group: string, options: Array<{id: string, label: string}>}>}
 */
export function sw25GenericModifierTargetOptions() {
  const groups = new Map();
  for (const entry of Object.values(EFFECT_TARGETS)) {
    if (entry.nature !== "arithmetic") continue;
    if (entry.key === "skill.all" || entry.key.startsWith("skill.")) continue;
    const group = groups.get(entry.group) ?? { group: entry.group, options: [] };
    group.options.push({ id: entry.key, label: entry.label });
    groups.set(entry.group, group);
  }
  const skillGroup = groups.get("skills") ?? { group: "skills", options: [] };
  skillGroup.options.push({ id: "skill.all", label: EFFECT_TARGETS["skill.all"].label });
  for (const definition of SKILL_DEFINITIONS) {
    skillGroup.options.push({ id: `skill.${definition.key}`, label: definition.name ?? definition.key });
  }
  groups.set("skills", skillGroup);
  return [...groups.values()];
}

/**
 * The Concealment select options (Phase 9, Task 8): EXACTLY the canonical
 * catalog states — no free-form type composition, the same closed catalog
 * the quick-assign flow offers.
 * @returns {Array<{id: string, label: string}>}
 */
export function sw25GenericConcealmentStateOptions() {
  return SW25_CONCEALMENT_STATES.map(state => ({ id: state.id, label: state.label }));
}

/**
 * Adapt the raw Generic trigger form values (Phase 4, M14/M15) to the
 * candidate payload the configured-effect builder validates. FormData
 * supplies strings: only integer text converts to a number, comma-separated
 * matcher text splits into trimmed tokens (blanks are KEPT so validation can
 * reject them), and every other value passes through unchanged so validation
 * rejects it without guessing (the standing no-coercion rule). An all-blank
 * form yields no trigger at all.
 * @param {object} values - Raw Generic Effect configurator values.
 * @returns {object|null} Candidate trigger payload, or null when unused.
 */
function genericTriggerInput(values) {
  const event = typeof values.triggerEvent === "string" ? values.triggerEvent.trim() : "";
  const kind = typeof values.triggerKind === "string" ? values.triggerKind.trim() : "";
  const amountText = typeof values.triggerAmount === "string" ? values.triggerAmount.trim() : "";
  const damageText = typeof values.triggerDamageTypes === "string" ? values.triggerDamageTypes.trim() : "";
  const sourceText = typeof values.triggerSourceTypes === "string" ? values.triggerSourceTypes.trim() : "";
  const usesText = typeof values.triggerUses === "string" ? values.triggerUses.trim() : "";
  const skip = values.triggerSkipIfNoActions;
  const skipDeclared = skip !== undefined && skip !== null && skip !== false && skip !== "";
  if (event === "" && kind === "" && amountText === "" && damageText === ""
    && sourceText === "" && usesText === "" && !skipDeclared) {
    return null;
  }
  const integerOrRaw = text => (/^\d+$/.test(text) ? Number(text) : text);
  const tokenList = text => text.split(",").map(token => token.trim());
  return {
    event: event === "" ? undefined : event,
    kind: kind === "" ? undefined : kind,
    amount: amountText === "" ? null : integerOrRaw(amountText),
    damageTypes: damageText === "" ? undefined : tokenList(damageText),
    sourceTypes: sourceText === "" ? undefined : tokenList(sourceText),
    uses: usesText === "" ? null : integerOrRaw(usesText),
    skipIfNoActions: skipDeclared ? skip : undefined
  };
}

/**
 * Collect the numeric-modifier rows from the configurator form (Phase 12
 * catch-up, M04 shape). The rows are UNCONTROLLED DOM: the application reads
 * the parallel `FormData.getAll` arrays and maps them here. A row where BOTH
 * the target and the value are blank is skipped; every other row is kept
 * VERBATIM (a target with an invalid value reaches the builder and is
 * rejected loudly — never silently dropped). The results feed
 * `buildSw25GenericEffectConfiguration({ modifierRows })`.
 * @param {Array<string>} targets - Parallel `modifierTarget` values.
 * @param {Array<string>} values - Parallel `modifierValue` values.
 * @returns {Array<{key: string, value: string}>}
 */
export function sw25CollectModifierRows(targets, values) {
  const rows = [];
  const count = Math.max(Array.isArray(targets) ? targets.length : 0, Array.isArray(values) ? values.length : 0);
  for (let index = 0; index < count; index++) {
    const key = String(targets?.[index] ?? "").trim();
    const value = String(values?.[index] ?? "");
    if (key === "" && value.trim() === "") continue;
    rows.push({ key, value });
  }
  return rows;
}

/**
 * Adapt the raw Generic numeric-modifier rows (Phase 12 catch-up, M04 shape)
 * to the candidate payload the configured-effect builder validates.
 * FormData supplies strings: only strict integer text converts to a number
 * (signed allowed); everything else passes through unchanged so validation
 * rejects it without guessing (the standing no-coercion rule). No rows →
 * undefined, and the built payload keeps its historical shape.
 * @param {object} values - Raw Generic Effect configurator values.
 * @returns {Array<object>|undefined} Candidate `changes` payload.
 */
function genericModifierRowsInput(values) {
  const rows = values.modifierRows;
  if (!Array.isArray(rows) || rows.length === 0) return undefined;
  return rows.map(row => ({
    key: typeof row?.key === "string" ? row.key.trim() : row?.key,
    type: "add",
    value: typeof row?.value === "string" && /^[+-]?\d+$/.test(row.value.trim())
      ? Number(row.value.trim())
      : row?.value
  }));
}

/**
 * Adapt the raw Concealment select value (Phase 9, Task 8) to the candidate
 * payload the configured-effect builder validates. The select offers only
 * catalog ids, and the collected payload resolves its blocks FROM the chosen
 * state's catalog entry — the form never supplies a blocks payload (the
 * closed vocabulary is enforced again at collection, defense in depth; the
 * descriptor is the last gate before the service's write validation). Blank
 * means "no concealment" (undefined — the historical shape). An unknown id
 * (never offered, forged anyway) cannot resolve: it passes through as the
 * raw stateId so validation rejects it loudly, never a silent drop.
 * @param {object} values - Raw Generic Effect configurator values.
 * @returns {object|undefined} Candidate `concealment` payload.
 */
function genericConcealmentInput(values) {
  const raw = values.concealmentStateId;
  const stateId = typeof raw === "string" ? raw.trim() : raw;
  if (stateId === undefined || stateId === null || stateId === "") return undefined;
  const state = SW25_CONCEALMENT_STATES.find(entry => entry.id === stateId);
  return state
    ? { stateId: state.id, blocks: [...state.blocks] }
    : { stateId };
}

/**
 * Adapt the raw equipment-enchantment fields (M20) to the candidate payload
 * the configured-effect builder validates. The form supplies only the
 * SUPPORTED vocabulary (scope select, element select, integer text fields);
 * every value passes through unchanged so validation rejects a forged input
 * loudly — never silently corrected (the standing no-coercion rule). All
 * fields blank means "no enchantment" (undefined — the historical shape).
 * The magical-weapon treatment is always true: it is the only supported M20
 * treatment this editor authors.
 * @param {object} values - Raw Generic Effect configurator values.
 * @returns {object|undefined} Candidate `equipmentEnchantment` payload.
 */
function genericEquipmentEnchantmentInput(values) {
  const scope = typeof values.enchantmentScope === "string" ? values.enchantmentScope.trim() : values.enchantmentScope;
  const element = typeof values.enchantmentElement === "string" ? values.enchantmentElement.trim() : values.enchantmentElement;
  const bonusText = typeof values.enchantmentBonus === "string" ? values.enchantmentBonus.trim() : values.enchantmentBonus;
  const defenseText = typeof values.enchantmentDefenseBonus === "string" ? values.enchantmentDefenseBonus.trim() : values.enchantmentDefenseBonus;
  const criticalText = typeof values.enchantmentCritical === "string" ? values.enchantmentCritical.trim() : values.enchantmentCritical;
  const fixedText = typeof values.enchantmentFixed === "string" ? values.enchantmentFixed.trim() : values.enchantmentFixed;
  const blank = value => value === undefined || value === null || value === "";
  if (blank(scope) && blank(element) && blank(bonusText) && blank(defenseText)
    && blank(criticalText) && blank(fixedText)) {
    return undefined;
  }
  // Only strict (signed) integer text converts to a number; everything else
  // passes through so validation rejects it without guessing.
  const integerOrRaw = text => (/^[+-]?\d+$/.test(text) ? Number(text) : text);
  // The optional critical/fixed pair enters the payload ONLY when the GM
  // enabled the gate (the checkbox): stray text left in the hidden inputs
  // never leaks into the stored payload.
  const specialEnabled = values.enchantmentSpecial === true || values.enchantmentSpecial === "on";
  const specialDamage = specialEnabled && (!blank(criticalText) || !blank(fixedText));
  const rawMagicalWeapon = values.enchantmentMagicalWeapon;
  const magicalWeapon = rawMagicalWeapon === undefined || rawMagicalWeapon === null || rawMagicalWeapon === ""
    ? true
    : rawMagicalWeapon === true || rawMagicalWeapon === "true" || rawMagicalWeapon === "magical"
      ? true
      : rawMagicalWeapon === false || rawMagicalWeapon === "false" || rawMagicalWeapon === "nonmagical"
        ? false
        : rawMagicalWeapon;
  return {
    scope: blank(scope) ? undefined : scope,
    magicalWeapon,
    ...(blank(element) ? {} : { element }),
    physicalDamageBonus: blank(bonusText) ? undefined : integerOrRaw(bonusText),
    ...(blank(defenseText) ? {} : { defenseBonus: integerOrRaw(defenseText) }),
    ...(specialDamage ? {
      criticalReduction: blank(criticalText) ? undefined : integerOrRaw(criticalText),
      fixedPhysicalDamageBonus: blank(fixedText) ? undefined : integerOrRaw(fixedText)
    } : {})
  };
}

/**
 * Adapt raw Generic Effect configurator values to a validated configured
 * effect with NO mechanical rules.
 *
 * A generic effect is a normal `sw25Effect` with no mechanical rules. Its
 * presentation, fixed Success Value, cancellation classification and
 * supported persistent duration are ordinary configured-effect data. It has
 * no native origin: the Effects window is not a content document.
 *
 * @param {object} input - Raw Generic Effect configurator values.
 * @returns {{ok: true, configured: object}|{ok: false, code: string, error: string}}
 */
export function buildSw25GenericEffectConfiguration(input) {
  const values = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const classification = magicalClassification(values.magical ?? values.isMagical);
  if (!classification.ok) return classification;
  const rawEffectType = values.effectType === undefined || values.effectType === null ? "" : values.effectType;
  const effectType = typeof rawEffectType === "string" ? rawEffectType.trim() : rawEffectType;
  if (typeof effectType !== "string"
    || !SW25_GENERIC_EFFECT_TYPE_OPTIONS.some(option => option.id === effectType)) {
    return {
      ok: false,
      code: "invalid-effect-type",
      error: "Effect Type must be Unclassified or an implemented cancellation classification."
    };
  }

  const rawSuccessValue = values.successValue;
  const successText = typeof rawSuccessValue === "string" ? rawSuccessValue.trim() : null;
  const successValue = successText !== null && /^\d+$/.test(successText)
    ? Number(successText)
    : rawSuccessValue;
  const durationScale = values.durationScale === undefined || values.durationScale === null
    || values.durationScale === "" ? null : values.durationScale;
  const rawDurationValue = values.durationValue;
  const durationText = typeof rawDurationValue === "string" ? rawDurationValue.trim() : null;
  const durationValue = durationText !== null && /^\d+$/.test(durationText)
    ? Number(durationText)
    : rawDurationValue;

  // Phase 1 (M05): the condition editor supplies ONE condition per effect
  // (ONE EFFECT = ONE CONDITION). Blank means "no condition".
  const rawConditionId = values.conditionId === undefined || values.conditionId === null
    ? "" : values.conditionId;
  const conditionId = typeof rawConditionId === "string" ? rawConditionId.trim() : rawConditionId;
  const condition = conditionId === "" ? null : conditionId;

  return buildSw25ConfiguredEffect({
    id: values.id,
    name: values.name,
    description: values.description,
    origin: null,
    isMagical: classification.isMagical,
    effectType,
    successValue,
    // The GM explicitly supplies a fixed value; provenance is never inferred
    // from its number. This makes it authoritative for cancellation tests.
    successValueSource: "fixed",
    durationScale,
    // A hidden round input from an earlier form state is irrelevant when the
    // selected scale is manual or absent.
    initialDuration: durationScale === "rounds" ? durationValue : null,
    condition,
    // Phase 4 (M14/M15): the optional trigger response; null when unused.
    trigger: genericTriggerInput(values),
    // Phase 9 (Task 8): the optional canonical concealment state; undefined
    // (absent) when the select is blank — the historical shape.
    concealment: genericConcealmentInput(values),
    // M20 (2026-12-28): the optional equipment enchantment; undefined (absent)
    // when every field is blank — the historical shape.
    equipmentEnchantment: genericEquipmentEnchantmentInput(values),
    // Phase 12 catch-up (M04): the authored numeric modifiers; undefined
    // (absent) when the form has no rows.
    changes: genericModifierRowsInput(values),
    // Phase 12 (M26): registry-validated temporary grants authored once on a
    // Generic Effect descriptor; omitted when the editor has no selections.
    temporaryGrants: values.temporaryGrants,
    rules: []
  });
}

/**
 * Adapt raw form values to a validated configured effect.
 *
 * FormData supplies strings. Only a string consisting entirely of an integer
 * is converted to a number before the existing rule normalizer sees it; every
 * other value is passed through unchanged so validation can reject it without
 * guessing or silently correcting the input. An exactly blank source is the
 * explicit Any Source choice; other blank-like strings remain invalid.
 *
 * Manual entries deliberately have no native origin UUID. The Effects window
 * is not a content document, and the damage-source filter is not effect
 * provenance. The caller supplies `id` to keep one identity across previews.
 *
 * @param {object} input - Raw Damage Vulnerability configurator values.
 * @returns {{ok: true, configured: object}|{ok: false, code: string, error: string}}
 */
export function buildSw25DamageVulnerabilityConfiguration(input) {
  const values = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const rawDamage = values.additionalDamage;
  const integerText = typeof rawDamage === "string" ? rawDamage.trim() : null;
  const additionalDamage = integerText !== null && /^[+-]?\d+$/.test(integerText)
    ? Number(integerText)
    : rawDamage;
  const source = values.source === undefined || values.source === null || values.source === ""
    ? null
    : values.source;

  return buildSw25ConfiguredEffect({
    id: values.id,
    name: values.name,
    description: values.description,
    origin: null,
    rules: [{
      key: DAMAGE_VULNERABILITY_RULE_KEY,
      value: additionalDamage,
      category: values.category,
      element: values.element,
      source
    }]
  });
}

/**
 * Resolve exactly one Actor from the currently controlled tokens.
 * Multiple controlled tokens for the same Actor are unambiguous because the
 * configured effect is applied to the Actor, not to an individual token.
 *
 * @param {Iterable<object>|null|undefined} controlled - Controlled Token docs.
 * @returns {{ok: true, actor: object}|{ok: false, code: string, error: string}}
 */
export function resolveSw25ControlledActor(controlled) {
  const actors = new Map();
  for (const token of controlled ?? []) {
    // Unlinked controlled tokens resolve to their base Actor (Actor.<id>).
    const actor = sw25ActorFromToken(token);
    if (actor?.uuid) actors.set(actor.uuid, actor);
  }
  if (actors.size === 1) return { ok: true, actor: [...actors.values()][0] };
  if (actors.size > 1) {
    return {
      ok: false,
      code: "ambiguous-selection",
      error: "Multiple Actors are selected. Select exactly one Actor token before applying the effect."
    };
  }
  return {
    ok: false,
    code: "no-selection",
    error: "Select exactly one Actor token before applying the effect."
  };
}
