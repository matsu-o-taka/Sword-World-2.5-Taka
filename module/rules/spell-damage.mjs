import { damageApplicationButton, incomingDamageContext } from "../combat/damage-application.mjs";
import { abilityBonus } from "./weapon-damage.mjs";
import { resolvePowerTableResult } from "./power-table.mjs";
import { resolveCriticalDamageChain } from "./critical-damage.mjs";
import { characterResourceValue, updateCharacterResourceValue } from "./resources.mjs";
import { sw25ActiveEffectSources, sw25EffectModifier } from "../effects/effective-values.mjs";
import { automaticFailureButton, criticalFailureHTML, isCriticalFailure, isPowerTableCritical, naturalDiceTotal } from "./critical-failure.mjs";
import { signedValue, sw25EffectSourcesSuffix } from "./roll-modifiers.mjs";
import { resolveSw25BaseActor, sw25ActorFromToken } from "./actor-identity.mjs";
import { resolveSw25TableBranch, spellTableWithSource } from "./spell-tables.mjs";
import { powerTableFor } from "./power-table-catalog.mjs";

// The 7 hardcoded nature-spirit band constants were REMOVED in Phase 10:
// the printed tables live in module/rules/spell-tables.mjs (SW25_SPELL_TABLES,
// with printed citations) and `specialDamageBands` below is a compatibility
// view over the generic table engine.

// Damage-branch view of one table: the legacy `{min,max,bonus,damageType,text}`
// shape every spell-damage consumer keeps using. Only `kind: "damage"`
// branches are damage bands: rider branches of the same generic table engine
// (Insanity, †Banish, ‡Fear) never enter the special-damage path.
const tableDamageBands = table => (Array.isArray(table?.branches) ? table.branches : [])
  .filter(branch => branch?.effect?.kind === "damage")
  .map(branch => ({
    min: branch?.min,
    max: branch?.max,
    bonus: branch.effect.bonus,
    damageType: branch?.effect?.damageType,
    text: branch?.effect?.text
  }));

/**
 * The special damage bands of one spell — now a VIEW over the generic 2d
 * table engine (Phase 10, M21), keeping the exact pre-Phase-10 contract:
 *   1. a stored `system.table` wins (its damage-branch view),
 *   2. stored `system.specialDamageBands` are returned BY REFERENCE,
 *   3. the canonical table (spell-tables.mjs, matched by name/alias/slug)
 *      provides the printed bands,
 *   4. `[]` when the spell has none.
 * @param {object} spell - Spell document or stub.
 * @returns {Array<{min:number,max:number,bonus:number,damageType:string,text:string}>}
 */
export function specialDamageBands(spell) {
  const resolved = spellTableWithSource(spell);
  if (!resolved) return [];
  if (resolved.source === "bands") {
    const bands = spell?.system?.specialDamageBands;
    return Array.isArray(bands) ? bands : [];
  }
  return tableDamageBands(resolved.table);
}

export function isDoubleStomp(spell) {
  const source = String(spell?.system?.sourceUrl || "").toLowerCase();
  const name = String(spell?.name || "").trim().toLowerCase();
  return source.includes("spell:double-stomp") || name === "double stomp";
}

export function isNaturalPower(spell) {
  const source = String(spell?.system?.sourceUrl || "").toLowerCase();
  const name = String(spell?.name || "").trim().toLowerCase().replace(/[’]/g, "'");
  return /spell:natural-power(?:-ii)?(?:$|[?#])/.test(source) || name === "natural power" || name === "natural power ii";
}

export function isNatureMagic(spell) {
  const details = [spell?.system?.requirement, spell?.system?.metadata, spell?.system?.className].join(" ");
  return /\bnature\b|\bdruid\b/i.test(details);
}

export function naturalPowerRemainder(state) {
  return Math.max(0, (Number(state?.added) || 0) - (Number(state?.spent) || 0));
}

export async function trackNaturalPowerSpending(actor, amount, spell = null) {
  const spent = Math.max(0, Number(amount) || 0);
  const state = actor.getFlag("sw25-taka", "naturalPower");
  if (!state || !spent || !isNatureMagic(spell)) return;
  await actor.setFlag("sw25-taka", "naturalPower", { ...state, spent:(Number(state.spent) || 0) + spent });
}

export async function addNaturalPowerMP(actor, amount) {
  const gained = Math.max(0, Number(amount) || 0);
  if (!gained) return;
  const state = actor.getFlag("sw25-taka", "naturalPower") ?? { added: 0, spent: 0 };
  const currentMP = characterResourceValue(actor, "mp");
  await updateCharacterResourceValue(actor, "mp", currentMP + gained);
  await actor.setFlag("sw25-taka", "naturalPower", {
    added:(Number(state.added) || 0) + gained,
    spent:Number(state.spent) || 0,
    combatId:game.combat?.id || "",
    round:Number(game.combat?.round || 0)
  });
}

export async function expireNaturalPower(actor) {
  const state = actor?.getFlag("sw25-taka", "naturalPower");
  if (!state) return 0;
  const remainder = naturalPowerRemainder(state);
  if (remainder) {
    const currentMP = characterResourceValue(actor, "mp");
    await updateCharacterResourceValue(actor, "mp", Math.max(0, currentMP - remainder));
  }
  await actor.unsetFlag("sw25-taka", "naturalPower");
  return remainder;
}

export async function rollNaturalPower({ actor, spell }) {
  const roll = await new Roll("2d6").evaluate();
  const diceTotal = Number(roll.total) || 0;
  const { result:tableValue } = resolvePowerTableResult(spell, diceTotal);
  const gained = Math.max(0, tableValue);
  const escape = value => foundry.utils.escapeHTML(String(value || ""));
  await roll.toMessage({
    speaker:ChatMessage.getSpeaker({ actor }),
    flavor:`<div class="sw25-chat-card sw25-natural-power-result"><h3>${escape(spell.name)}</h3><p><strong>Power-table roll:</strong> ${diceTotal} → ${gained} MP</p><p><strong>Unused MP gained from this spell is lost when this character ends their turn.</strong></p><button type="button" data-sw25-chat-action="add-natural-power" data-actor-id="${actor.id}" data-mp="${gained}"><i class="fas fa-plus"></i> Add ${gained} MP</button></div>`
  });
  return gained;
}

export function resolveSpecialSpellDamage(bands, diceTotal, magicPowerResult) {
  // Phase 10: the lookup goes through the shared table-engine resolver
  // (inclusive bounds, first match, null outside 2-12).
  const band = resolveSw25TableBranch({ roll: "2d", branches: bands }, diceTotal);
  if (!band) return null;
  const bonus = Number(band.bonus) || 0;
  return { band, bonus, total:(Number(magicPowerResult) || 0) + bonus };
}

export async function rememberMagicPowerRoll(actor, roll, classId = "") {
  await actor.setFlag("sw25-taka", "lastMagicPowerRoll", {
    total:Number(roll.total) || 0,
    classId:String(classId || ""),
    criticalFailure:isCriticalFailure(roll),
    timestamp:Date.now()
  });
}

// Effective Magic Power for spell EXTRA DAMAGE (DEC-28): casting class level
// + Intelligence bonus + the prepared effect ledger's combat.magicPower
// entry. Shared source so sheets, chat cards and rolls never compute
// different values. `spellDamageMagicPowerParts` additionally splits the base
// (class level + Intelligence bonus) from the effect part so chat cards can
// attribute the effect by name ("Effects: +2 (Channel)") without changing the
// total; `sources` is the read-only per-effect view of the same active effects.
export function spellDamageMagicPowerParts(actor, castingClass) {
  const base = Number(castingClass?.system?.level ?? 0)
    + abilityBonus(actor?.system, "intelligence");
  const effect = sw25EffectModifier(actor, "combat.magicPower");
  return {
    base,
    effect,
    total: base + effect,
    sources: sw25ActiveEffectSources(actor, ["combat.magicPower"])
  };
}

export function spellDamageMagicPower(actor, castingClass) {
  return spellDamageMagicPowerParts(actor, castingClass).total;
}

// Generic Power Table damage roll for spells. It reuses the SAME mechanism
// as weapon damage (rules/weapon-roll.mjs): natural 2d6 -> fumble check ->
// table lookup -> accumulated power-table damage -> the item's own critical
// threshold -> an additional full table roll through the shared
// `roll-critical-damage` chat action. No parallel spell implementation.
//
// DEC-6: the Success Value is the result of the CASTING roll, never the
// damage total. The authentic cast SV arrives ONLY from the caller (the cast
// flow stamps it on the chat card); it is preserved across critical rolls
// and never re-derived here. When the caller has no casting SV (a damage
// roll posted outside a cast), NO SV travels: null is never fabricated.

// Per-card unique suffix for the collapsible detail anchors: chat messages
// accumulate in the log and survive reloads, so a module-local counter would
// eventually reuse an id already present in an older message.
const spellDamageCardId = () => `spell-damage-card-${foundry.utils.randomID()}`;

export async function rollSpellPowerTableDamage({
  actor,
  spell,
  castingClass,
  successValue = null,
  targetActorUuid = null,
  powerOverride = null,
  criticalOverride = null,
  mode = null
}) {
  const hasPowerOverride = powerOverride !== null && powerOverride !== undefined;
  const resolvedPowerTable = hasPowerOverride
    ? powerTableFor(powerOverride, "core-rulebook-iii.power-table")
    : null;
  const tableSpell = hasPowerOverride
    ? { ...spell, system: { ...spell.system, powerTable: resolvedPowerTable ?? {} } }
    : spell;
  const criticalValue = criticalOverride !== null && criticalOverride !== undefined
    ? criticalOverride
    : spell.system.critical;
  const chain = await resolveCriticalDamageChain({
    rollDamage: () => new Roll("2d6").evaluate(),
    resolveRoll: roll => {
      const diceTotal = naturalDiceTotal(roll);
      if (isCriticalFailure(roll)) return { automaticFailure:true, diceTotal };
      const { result:tableValue } = resolvePowerTableResult(tableSpell, diceTotal);
      return { diceTotal, tableValue, critical:isPowerTableCritical(roll, criticalValue) };
    }
  });
  if (chain.automaticFailure) {
    const roll = chain.rolls.at(-1).roll;
    await roll.toMessage({ speaker:ChatMessage.getSpeaker({ actor }), flavor:`<div class="sw25-chat-card sw25-damage-card sw25-spell-damage"><h3>${foundry.utils.escapeHTML(spell.name)} Damage</h3><div class="sw25-damage-outcome"><span class="sw25-spell-outcome-badge sw25-spell-outcome-failure">CRITICAL FAILURE</span></div><p class="sw25-damage-failure-note">Damage is 0. The critical chain ends here.</p>${automaticFailureButton(actor)}</div>` });
    return { criticalFailure:true, total:0 };
  }
  const magicPowerParts = spellDamageMagicPowerParts(actor, castingClass);
  const magicPower = magicPowerParts.total;
  const powerTotal = chain.accumulated;
  const total = powerTotal + magicPower;
  // DEC-6: ONLY an authentic casting SV supplied by the caller is
  // transported. A damage roll posted outside a cast carries no SV — no
  // value is derived from the damage roll or fabricated.
  const providedSuccessValue = Number(successValue);
  const spellSuccessValue = successValue !== null && successValue !== undefined && Number.isFinite(providedSuccessValue)
    ? providedSuccessValue
    : null;
  // Power Table critical (damage-roll rule): the spell's own critical value
  // against the natural roll; never the attack or Spellcasting rule.
  const critical = chain.rolls.some(entry => entry.critical);
  const escape = value => foundry.utils.escapeHTML(String(value ?? ""));
  const modeLabel = typeof mode === "string" && mode.trim() !== ""
    ? ` — ${escape(mode)} mode (Power ${escape(powerOverride)}, Critical ${escape(criticalValue)})`
    : "";
  const chainRows = chain.rolls.map((entry, index) =>
    `<li><span class="sw25-damage-breakdown-roll">${index === 0 ? "Initial roll" : `Critical continuation ${index}`}: ${entry.diceTotal} → ${entry.tableValue}</span><span class="sw25-damage-breakdown-running">Accumulated table damage: ${chain.rolls.slice(0, index + 1).reduce((sum, rollEntry) => sum + Number(rollEntry.tableValue ?? 0), 0)}</span>${entry.critical ? '<span class="sw25-damage-breakdown-critical">Critical — continuation rolled</span>' : ""}</li>`
  ).join("");
  const rollSteps = chain.rolls.map((entry, index) =>
    `<div class="sw25-damage-roll-step"><span class="sw25-damage-roll-kind">${index === 0 ? "Power Table" : `Critical roll ${index}`}</span><span class="sw25-damage-roll">${entry.diceTotal}</span><span class="sw25-damage-arrow">→</span><span class="sw25-damage-table-value">${entry.tableValue}</span>${entry.critical ? '<span class="sw25-damage-roll-critical">critical → continued</span>' : ""}</div>`
  ).join("");
  const detailId = spellDamageCardId();
  const totalId = `${detailId}-total`;
  // DEC-9: the application buttons follow the spell's own damage channel as
  // recorded in system.damageType.nature. Only an EXPLICIT "physical" flips
  // them (Earth Hammer, Shoot Arrow): an absent/null nature keeps the shared
  // Power Table's historical magical default, so every other spell is
  // unchanged. The normalization happens here because
  // damageApplicationButton maps anything non-"magical" to physical.
  const damageNature = String(spell?.system?.damageType?.nature ?? "").trim().toLowerCase() === "physical"
    ? "physical"
    : "magical";
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="sw25-chat-card sw25-damage-card sw25-spell-damage"><h3>${escape(spell.name)} Damage${modeLabel}</h3>${critical ? '<div class="sw25-damage-outcome"><span class="sw25-attack-outcome-badge sw25-attack-critical">CRITICAL DAMAGE</span></div>' : ""}<div class="sw25-damage-roll-sequence">${rollSteps}</div><div class="sw25-damage-stat sw25-damage-result" data-target="${totalId}"><div class="sw25-damage-stat-summary sw25-damage-result-summary" role="button" tabindex="0"><span class="sw25-damage-result-label">Damage</span><span class="sw25-damage-result-value">${total}</span><span class="sw25-damage-result-hint">breakdown</span></div><div class="sw25-damage-stat-detail" id="${totalId}" style="display:none;"><ul class="sw25-roll-breakdown">${chainRows}<li><strong>Accumulated table damage:</strong> ${powerTotal}</li><li><strong>Magic Power:</strong> ${signedValue(magicPowerParts.base)}</li>${(magicPowerParts.effect !== 0 || magicPowerParts.sources.length) ? `<li><strong>Effects:</strong> ${signedValue(magicPowerParts.effect)}${sw25EffectSourcesSuffix(magicPowerParts.sources, escape)}</li>` : ""}<li class="sw25-damage-breakdown-final"><strong>Final damage:</strong> ${total}</li></ul></div></div>${damageApplicationButton(total, damageNature, true, null, targetActorUuid, incomingDamageContext(spell))}</div>`
  });
  return {
    criticalFailure:false, total, spellSuccessValue, critical, chain:chain.rolls, magicPower,
    diceTotal:chain.rolls[0].diceTotal, tableValue:chain.rolls[0].tableValue,
    powerOverride: hasPowerOverride ? Number(powerOverride) : null,
    criticalOverride: criticalOverride !== null && criticalOverride !== undefined ? Number(criticalOverride) : null,
    mode: typeof mode === "string" && mode.trim() !== "" ? mode.trim() : null
  };
}

export async function rollSpecialSpellDamage({ actor, spell, castingClass }) {
  const bands = specialDamageBands(spell);
  if (!bands.length) return false;
  const previous = actor.getFlag("sw25-taka", "lastMagicPowerRoll");
  if (!previous || !Number.isFinite(Number(previous.total))) {
    ui.notifications.warn(`Roll ${castingClass.name} Magic Power before casting ${spell.name}.`);
    return false;
  }
  if (previous.classId && String(previous.classId) !== String(castingClass.id)) {
    ui.notifications.warn(`The previous Magic Power roll was for another class. Roll ${castingClass.name} Magic Power first.`);
    return false;
  }
  if (previous.criticalFailure) return ui.notifications.warn("The previous Magic Power roll was a critical failure.");

  const roll = await new Roll("2d6").evaluate();
  const criticalFailure = isCriticalFailure(roll);
  if (criticalFailure) {
    await roll.toMessage({ speaker:ChatMessage.getSpeaker({ actor }), flavor:`<div class="sw25-chat-card"><h3>${foundry.utils.escapeHTML(spell.name)} Damage</h3>${criticalFailureHTML()}${automaticFailureButton(actor)}<p>No damage is dealt.</p></div>` });
    return false;
  }
  const resolved = resolveSpecialSpellDamage(bands, roll.total, previous.total);
  if (!resolved) return false;
  const type = String(resolved.band.damageType || "physical").toLowerCase() === "magical" ? "magical" : "physical";
  const escape = value => foundry.utils.escapeHTML(String(value || ""));
  const detailId = spellDamageCardId();
  await roll.toMessage({
    speaker:ChatMessage.getSpeaker({ actor }),
    flavor:`<div class="sw25-chat-card sw25-damage-card sw25-spell-damage"><h3>${escape(spell.name)} Damage</h3><div class="sw25-damage-stat" data-target="${detailId}-band"><div class="sw25-damage-stat-summary" role="button" tabindex="0"><span class="sw25-damage-roll">${Number(roll.total)}</span><span class="sw25-damage-arrow">→</span><span class="sw25-damage-total">${resolved.total}</span></div><div class="sw25-damage-stat-detail" id="${detailId}-band" style="display:none;"><ul class="sw25-roll-breakdown"><li><strong>Damage-table roll:</strong> ${Number(roll.total)} (${Number(resolved.band.min)}–${Number(resolved.band.max)})</li><li>${escape(resolved.band.text)}</li><li><strong>Previous Magic Power roll:</strong> ${Number(previous.total)}</li>${resolved.bonus ? `<li><strong>Table bonus:</strong> +${resolved.bonus}</li>` : ""}</ul></div></div><p class="sw25-weapon-total"><strong>Total:</strong> ${resolved.total}</p>${damageApplicationButton(resolved.total, type, true, null, null, incomingDamageContext(spell))}</div>`
  });
  return true;
}

export async function rollDoubleStompDamage({ actor, spell, castingClass, targets }) {
  const bands = specialDamageBands(spell);
  const previous = actor.getFlag("sw25-taka", "lastMagicPowerRoll");
  if (!previous || !Number.isFinite(Number(previous.total)) || (previous.classId && String(previous.classId) !== String(castingClass.id))) {
    ui.notifications.warn(`Roll ${castingClass.name} Magic Power before casting ${spell.name}.`);
    return false;
  }
  if (previous.criticalFailure) return ui.notifications.warn("The previous Magic Power roll was a critical failure.");
  for (const token of targets) {
    // The cast flow (dispatchSpellConsequences) passes the RESOLVED TARGET
    // ACTORS of targetResults, already canonicalized by castTargetsFromTokens;
    // token-shaped inputs (the original contract) resolve through the same
    // token path. Either way the card must name the base actor - a null
    // target silently dropped the damage card and degenerated the
    // critical-failure heading to "Double Stomp — Target".
    const target = sw25ActorFromToken(token) ?? resolveSw25BaseActor(token);
    const roll = await new Roll("2d6").evaluate();
    const criticalFailure = isCriticalFailure(roll);
    if (criticalFailure) {
      await roll.toMessage({ speaker:ChatMessage.getSpeaker({ actor }), flavor:`<div class="sw25-chat-card"><h3>${foundry.utils.escapeHTML(spell.name)} — ${foundry.utils.escapeHTML(target?.name || "Target")}</h3>${criticalFailureHTML()}${automaticFailureButton(actor)}<p>No damage is dealt to this target.</p></div>` });
      continue;
    }
    const resolved = resolveSpecialSpellDamage(bands, roll.total, previous.total);
    if (!target || !resolved) continue;
    const detailId = spellDamageCardId();
    await roll.toMessage({
      speaker:ChatMessage.getSpeaker({ actor }),
      flavor:`<div class="sw25-chat-card sw25-damage-card sw25-spell-damage"><h3>${foundry.utils.escapeHTML(spell.name)} — ${foundry.utils.escapeHTML(target.name)}</h3><div class="sw25-damage-stat" data-target="${detailId}-band"><div class="sw25-damage-stat-summary" role="button" tabindex="0"><span class="sw25-damage-roll">${Number(roll.total)}</span><span class="sw25-damage-arrow">→</span><span class="sw25-damage-total">${resolved.total}</span></div><div class="sw25-damage-stat-detail" id="${detailId}-band" style="display:none;"><ul class="sw25-roll-breakdown"><li><strong>Damage-table roll:</strong> ${Number(roll.total)} (${Number(resolved.band.min)}–${Number(resolved.band.max)})</li><li><strong>Previous Magic Power roll:</strong> ${Number(previous.total)}</li><li><strong>Table bonus:</strong> +${resolved.bonus}</li></ul></div></div><p class="sw25-weapon-total"><strong>Total: ${resolved.total} physical damage</strong></p><p><em>Select ${foundry.utils.escapeHTML(target.name)} before applying this result.</em></p>${damageApplicationButton(resolved.total, "physical", false, null, null, incomingDamageContext(spell))}</div>`
    });
  }
  return true;
}
