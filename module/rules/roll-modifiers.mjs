// Sword World 2.5 - Common temporary roll modifier infrastructure
//
// Provides the shared building blocks used by any roll flow that needs
// temporary (per-roll) modifiers:
//   - data helpers to normalise and total modifier lists
//   - roll formula assembly with signed constants
//   - a reusable confirmation dialog (apps/roll-modifiers-dialog.mjs)
//
// Temporary modifiers are transient: they are never written to Actor data
// and never create persistent effects. They appear individually in the
// breakdown of the result and can coexist with the system's own permanent
// modifiers and with Weak Point modifiers.
//
// A third row kind exists alongside permanent and temporary rows: LOCKED
// rows (`locked: true`) carry the roller's prepared effect ledger (DEC-28)
// for the keys the flow rolls with. They are always applied, visible, and can
// never be toggled off, edited or removed in the dialog — an active effect on
// the roller is not the player's to drop for one roll.

import { sw25ActiveEffectSources, sw25EffectModifier } from "../effects/effective-values.mjs";
import {
  SW25_CONDITION_ACTION_PENALTIES,
  SW25_CONDITION_LABELS,
  sw25ConditionActionCheckPenalty,
  sw25ConditionIds
} from "../effects/conditions.mjs";

const FORMULA_MODIFIER_PATTERN = /\s*([+-]\s*\d+(?:\.\d+)?)\s*$/;

// The dialog dialog class is kept out of this module so pure helpers stay
// importable in headless environments (tests, macros). The dialog module
// registers itself on load, mirroring the sheet-registration pattern of
// sw25.mjs. UI entry points import both modules; tests import only helpers.
let dialogConstructor = null;

export function registerRollModifiersDialog(constructor) {
  if (typeof constructor !== "function") return;
  dialogConstructor = constructor;
}

// Current dialog constructor: the class previously passed (successfully) to
// registerRollModifiersDialog, or null when no UI entry point has loaded the
// dialog module yet. Lets the system entry point fail fast at initialization
// and lets integration tests verify the production registration itself.
export function getRegisteredRollModifiersDialog() {
  return dialogConstructor;
}

// Normalise a single modifier object. Missing labels get a numbered default;
// values are coerced to finite numbers; enabled defaults to true; locked
// defaults to false.
export function normalizeModifier(modifier = {}, index = 0) {
  const value = Number(modifier.value ?? 0);
  return {
    label: String(modifier.label ?? `Modifier ${index + 1}`),
    value: Number.isFinite(value) ? value : 0,
    enabled: modifier.enabled !== false,
    temporary: modifier.temporary === true,
    locked: modifier.locked === true,
    sources: Array.isArray(modifier.sources) ? modifier.sources : []
  };
}

/**
 * Build the locked "Effects" row for a roll flow: the sum of the prepared
 * effect-ledger entries for the given catalog keys (e.g.
 * `["skill.all", "combat.accuracy"]`). The row is always enabled and locked:
 * active effects on the roller always apply to the roll. `sources` carries the
 * per-effect attribution (read-only view of the same active effects) so chat
 * cards and the dialog can name them: `Effects: -4 (Freeze)`.
 * @param {object} actor - Actor document (or stub) with a prepared ledger.
 * @param {string[]} keys - EFFECT_TARGETS catalog keys this flow rolls with.
 * @returns {Array<{label: string, value: number, enabled: boolean, temporary: boolean, locked: boolean, sources: Array<{effectId: string|null, name: string, value: number}>}>}
 */
export function effectModifierParts(actor, keys = []) {
  const list = Array.isArray(keys) ? keys : [keys];
  const value = list.reduce((sum, key) => sum + sw25EffectModifier(actor, key), 0);
  const parts = [{ label: "Effects", value, enabled: true, temporary: false, locked: true, sources: sw25ActiveEffectSources(actor, list) }];
  // Condition penalties on Action Checks (CR I p. 97: prone -2). Only the
  // flows that call this helper are Action Checks; Resistance and Death
  // Checks read their modifiers directly and never receive this row.
  const conditionPenalty = sw25ConditionActionCheckPenalty(actor);
  if (conditionPenalty !== 0) {
    const sources = sw25ConditionIds(actor)
      .filter(id => (SW25_CONDITION_ACTION_PENALTIES[id] ?? 0) !== 0)
      .map(id => ({
        effectId: null,
        name: SW25_CONDITION_LABELS[id] ?? id,
        value: SW25_CONDITION_ACTION_PENALTIES[id]
      }));
    parts.push({
      label: "Condition",
      value: conditionPenalty,
      enabled: true,
      temporary: false,
      locked: true,
      sources
    });
  }
  return parts;
}

/**
 * Render the per-effect sources of a row as a compact signed list:
 * `"Freeze -4, Bless +2"`. Beyond `cap` entries the rest collapse into a
 * count (`"..., +2 más"`) so a crowded row never floods the card.
 * @param {Array<{name: string, value: number}>} sources
 * @param {number} [cap=3]
 * @returns {string} Empty string when there are no sources.
 */
export function formatSw25EffectSources(sources, cap = 3) {
  const list = Array.isArray(sources) ? sources : [];
  if (!list.length) return "";
  const shown = list.slice(0, Math.max(0, cap)).map(source => `${source?.name ?? "Effect"} ${signedValue(source?.value)}`);
  const remaining = list.length - shown.length;
  if (remaining > 0) shown.push(`+${remaining} más`);
  return shown.join(", ");
}

/**
 * Inline suffix for a breakdown row: `" (Freeze)"` when the row has exactly one
 * source (its value already IS the row value — repeating it would be redundant),
 * `" (Freeze -4, Bless +2)"` when several sources stack, `""` when none.
 * `esc` is the caller's HTML escaper (applied to the formatted text).
 * @param {Array} sources
 * @param {(value: string) => string} esc
 * @returns {string}
 */
export function sw25EffectSourcesSuffix(sources, esc) {
  const list = Array.isArray(sources) ? sources : [];
  if (!list.length) return "";
  const text = list.length === 1 ? String(list[0]?.name ?? "Effect") : formatSw25EffectSources(list);
  return ` (${esc(text)})`;
}

/**
 * Parts that should appear in a chat card detail: everything except locked
 * rows with value 0 and no sources (an "Effects: 0" line with no active effect
 * is pure noise; the row still exists for the dialog and the total, which is
 * unaffected because locked zero rows are total-neutral).
 * @param {Array} parts
 * @returns {Array}
 */
export function visibleBreakdownParts(parts = []) {
  return (Array.isArray(parts) ? parts : []).filter(part =>
    !(part?.locked === true && Number(part?.value ?? 0) === 0 && !(Array.isArray(part?.sources) && part.sources.length > 0)));
}

/**
 * Render the collapsible breakdown list of a chat card: one `<li>` per visible
 * part as `label: ±N`, with the attributed sources in parentheses for rows that
 * carry them (`Effects: -4 (Freeze)`).
 * @param {Array} parts
 * @param {(value: string) => string} esc - HTML escaper from the caller.
 * @returns {string} Joined `<li>` rows.
 */
export function breakdownRowsHtml(parts, esc) {
  return visibleBreakdownParts(parts)
    .map(part => `<li>${esc(String(part.label ?? ""))}: ${esc(signedValue(part.value))}${sw25EffectSourcesSuffix(part.sources, esc)}</li>`)
    .join("");
}

// Extract the numeric constant appended to a foundry-style formula such as
// "2d6 + 5" or "2d6 - 3"; returns 0 when there is none.
export function formulaConstant(formula) {
  const match = String(formula ?? "").match(FORMULA_MODIFIER_PATTERN);
  return match ? Number(match[1].replace(/\s+/g, "")) : 0;
}

// Sum of every enabled modifier in the list, excluding zero-value modifiers
// (permanent modifiers like the fixed sheet bonus are always applied, even at 0).
// Locked rows always count (an active effect is never optional).
export function enabledModifiersTotal(modifiers = []) {
  return modifiers.reduce((sum, modifier) =>
    modifier?.enabled === false && modifier?.locked !== true ? sum : modifier?.value !== 0
      ? sum + Number(modifier?.value ?? 0)
      : sum, 0);
}

// Sign-aware integer constant for chat display: "+3", "-2", "0".
export function signedValue(value) {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number)) return "0";
  if (number === 0) return "0";
  return `${number > 0 ? "+" : "-"}${Math.abs(number)}`;
}

// Assemble the roll formula for a dice term plus a signed total modifier.
// "2d6" ->
//   total 7   -> "2d6 + 7"
//   total -3  -> "2d6 - 3"
//   total 0   -> "2d6"
export function assembleRollFormula(diceFormula, total) {
  const number = Number(total ?? 0);
  if (!Number.isFinite(number) || number === 0) return String(diceFormula);
  return `${diceFormula} ${number > 0 ? "+" : "-"} ${Math.abs(number)}`;
}

/**
 * Show the shared temporary-modifier confirmation dialog.
 *
 * @param {object} config
 * @param {string} [config.title]      Dialog title.
 * @param {string} [config.diceFormula] Dice term shown in the dialog ("2d6").
 * @param {string} [config.submitLabel] Confirm button label.
 * @param {Array}  [config.parts]      Pre-seeded modifiers (permanent and/or
 *                                     temporary rows). Each entry:
 *                                     { label, value, enabled, temporary }.
 *                                     Rows flagged `temporary` are editable
 *                                     and removable; other rows can only be
 *                                     toggled; rows flagged `locked` (active
 *                                     effects on the roller) are always
 *                                     submitted enabled and can never be
 *                                     toggled, edited or removed.
 * @returns {Promise<Array|null>} The enabled modifiers
 *   [{ label, value, enabled: true, temporary, locked }] on confirm, or null
 *   when the user closes or cancels the dialog (the roll is then aborted and
 *   no actor data is touched).
 */
export async function openRollModifiersDialog(config = {}) {
  if (!dialogConstructor) {
    throw new Error("The temporary modifier dialog has not been registered.");
  }
  return dialogConstructor.open(config);
}
