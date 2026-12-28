// Sword World 2.5 — curated M23 action-economy information bindings.
//
// The reviewed rows publish information and provide the normal persistent
// effect lifecycle only. They do NOT create action trackers, roll triggers or
// automatically grant/consume an extra action.

import { bindingsForSpell } from "./spell-mechanics-catalog.mjs";

let bindingSourceForTests = null;

/**
 * Read the reviewed M23 action-economy binding for one spell.
 * @param {object|string} spell Spell Item or its authored name.
 * @returns {{action: string, duration?: {seconds:number, rounds:number},
 *   cardLines: string[], ruleCitation: string}|null}
 */
export function sw25SpellActionEconomyBinding(spell) {
  const entry = typeof bindingSourceForTests === "function"
    ? bindingSourceForTests(spell)
    : bindingsForSpell(typeof spell === "string" ? spell : spell?.name);
  if (!entry || !Array.isArray(entry.mechanics)) return null;
  const row = entry.mechanics.find(mechanic =>
    mechanic?.id === "M23"
    && mechanic?.reviewState === "rule-validated"
    && mechanic?.provisional !== true
  );
  if (!row || !row.params || typeof row.params !== "object" || Array.isArray(row.params)) return null;
  const action = typeof row.params.action === "string" ? row.params.action.trim() : "";
  const cardLines = Array.isArray(row.params.cardLines)
    ? row.params.cardLines.filter(line => typeof line === "string" && line.trim() !== "")
    : [];
  if (!action || cardLines.length === 0) return null;
  return {
    action,
    ...(row.params.duration && typeof row.params.duration === "object"
      ? { duration: { ...row.params.duration } }
      : {}),
    cardLines: [...cardLines],
    ruleCitation: typeof row.ruleCitation === "string" ? row.ruleCitation : ""
  };
}

/**
 * The reviewed informational lines for one M23 spell.
 * @param {object|string} spell Spell Item or its authored name.
 * @returns {string[]}
 */
export function sw25ActionEconomyLines(spell) {
  return sw25SpellActionEconomyBinding(spell)?.cardLines ?? [];
}

/**
 * Translate the printed `{seconds, rounds}` duration into the standard cast
 * duration override. Combat uses the authored rounds; without a caster anchor
 * the EffectService keeps the source seconds on the ordinary manual scale.
 * @param {object|string} spell Spell Item or its authored name.
 * @returns {{durationScale:"rounds", initialDuration:number,
 *   remainingDuration:number, sourceDuration:{unit:"seconds",amount:number}}|null}
 */
export function sw25ActionEconomyDurationOverride(spell) {
  const duration = sw25SpellActionEconomyBinding(spell)?.duration;
  const seconds = Number(duration?.seconds);
  const rounds = Number(duration?.rounds);
  if (!Number.isInteger(seconds) || seconds <= 0 || !Number.isInteger(rounds) || rounds <= 0) return null;
  return {
    durationScale: "rounds",
    initialDuration: rounds,
    remainingDuration: rounds,
    sourceDuration: { unit: "seconds", amount: seconds }
  };
}

/** Test seam matching the binding-source pattern of the M25/M26 readers. */
export function __setSw25ActionEconomyBindingSourceForTests(source) {
  bindingSourceForTests = typeof source === "function" ? source : null;
}
