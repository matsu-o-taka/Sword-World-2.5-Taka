// Immortal Image (Abyss Breaker p. 24) — manual healing.
//
// The spell heals "Power 40 + Magic Power" HP: roll 2d6 on the spell's own
// Power Table (the printed Power 40 row), add the caster's Magic Power and
// apply the result to the cast target. The +4 to Fortitude, Willpower and
// Death Checks for 1 round, the Power 70 enhancement and the MP7 / 2 (50m)
// enhancement are NOT automated (tracked manually; see the resolution
// report).
//
// Rolling and applying healing remain explicit player actions: the immediate
// layer never applies anything at cast time. The application transport mirrors
// the damage flow (button-carried target, selection fallback, GM relay) so the
// two actions behave identically at the table.
import { numericCombatValue } from "../combat/damage-application.mjs";
import { resolvePowerTableResult } from "./power-table.mjs";
import { resolveCriticalDamageChain } from "./critical-damage.mjs";
import { characterResourceValue, updateCharacterResourceValue } from "./resources.mjs";
import { sw25EffectiveResourceMaximum } from "../effects/effective-values.mjs";
import { resolveSw25BaseActor, sw25ActorFromToken } from "./actor-identity.mjs";
import { automaticFailureButton, criticalFailureHTML, isCriticalFailure, isPowerTableCritical, naturalDiceTotal } from "./critical-failure.mjs";
import { spellDamageMagicPower } from "./spell-damage.mjs";

const SOCKET = "system.sw25-taka";
const escape = value => foundry.utils.escapeHTML(String(value ?? ""));

function sectionLabel(style, index = 0) {
  return style?.sectionLabel || style?.style || `Section ${index + 1}`;
}

/**
 * Apply button for an already-rolled healing total. The target UUID travels
 * on the button (the cast card knows the cast target); without one,
 * `requestHealing` asks the user to select a recipient.
 * @param {number} total - Healing total in HP.
 * @param {string|null} [actorUuid] - Target Actor UUID.
 * @returns {string} Button HTML.
 */
export function healingApplicationButton(total, actorUuid = null) {
  const actorUuidAttr = actorUuid ? ` data-actor-id="${escape(actorUuid)}"` : "";
  return `<button type="button" class="sw25-apply-healing" data-sw25-chat-action="apply-spell-healing" data-healing="${Number(total) || 0}"${actorUuidAttr}><i class="fas fa-heart"></i> Apply Healing</button>`;
}

import { sw25CreatureTypeMatches, sw25SpellHealingBehavior, sw25TransferHealingMath } from "./spell-riders.mjs";
import { damageApplicationButton } from "../combat/damage-application.mjs";

// Unique per-card breakdown id: the summary's data-target must point at one
// detail element in the shared chat DOM (spell-damage.mjs precedent).
const spellHealingCardId = () => `spell-healing-card-${foundry.utils.randomID()}`;

/**
 * Roll the spell's Power Table healing and post the result card. Shares the
 * damage machinery: natural 2d6 → fumble check → table lookup → Magic Power.
 * A natural double 1 recovers nothing (the established Power Table fumble
 * convention, recovery-items.mjs). Crit Value 0 never continues the chain.
 *
 * Phase 3 (M02): when the spell's reviewed M02 binding carries
 * `undeadInversion` and the target is Undead, the SAME Power + Magic Power
 * total is dealt as magic damage instead (Cure Mortality, CR III p. 146:
 * "This damage cannot be critical") — the roll never continues its critical
 * chain and the card offers a damage application button, not a healing one.
 * @param {object} input
 * @param {Actor} input.actor - Caster.
 * @param {Item} input.spell - Spell with `system.powerTable`.
 * @param {Item} input.castingClass - Casting class (Magic Power).
 * @param {number|null} [input.successValue] - Authentic cast SV, record only.
 * @param {string|null} [input.targetActorUuid] - Cast target.
 * @returns {Promise<{total:number, inverted?:boolean}|null>} The applied
 *   total, or null on fumble.
 */
export async function rollSpellPowerTableHealing({ actor, spell, castingClass, successValue = null, targetActorUuid = null }) {
  // Phase 3: the undead inversion is decided BEFORE the roll so the critical
  // chain can be suppressed for the inverted form (CR III p. 146).
  const targetActor = targetActorUuid ? await fromUuid(targetActorUuid).catch(() => null) : null;
  const behavior = sw25SpellHealingBehavior(spell?.name);
  const undeadInversion = behavior?.undeadInversion === true
    && targetActor?.type === "monster"
    && sw25CreatureTypeMatches(targetActor?.system?.monsterType, ["undead"]);
  const magicPower = spellDamageMagicPower(actor, castingClass);
  const chain = await resolveCriticalDamageChain({
    rollDamage: () => new Roll("2d6").evaluate(),
    resolveRoll: roll => {
      const diceTotal = naturalDiceTotal(roll);
      if (isCriticalFailure(roll)) return { automaticFailure:true, diceTotal };
      const { result:tableValue } = resolvePowerTableResult(spell, diceTotal);
      return { diceTotal, tableValue, critical: undeadInversion ? false : isPowerTableCritical(roll, spell.system.critical) };
    }
  });
  const speaker = ChatMessage.getSpeaker({ actor });
  if (chain.automaticFailure) {
    const roll = chain.rolls.at(-1).roll;
    await roll.toMessage({
      speaker,
      flavor: `<div class="sw25-chat-card sw25-damage-card sw25-spell-healing"><h3>${escape(spell.name)} Healing</h3>${criticalFailureHTML()}<p class="sw25-damage-failure-note">No HP is recovered.</p>${automaticFailureButton(actor)}</div>`
    });
    return null;
  }
  const total = Math.max(0, chain.accumulated + magicPower);
  const rollSteps = chain.rolls.map((entry, index) =>
    `<div class="sw25-damage-roll-step"><span class="sw25-damage-roll-kind">${index === 0 ? "Power Table" : `Critical roll ${index}`}</span><span class="sw25-damage-roll">${entry.diceTotal}</span><span class="sw25-damage-arrow">→</span><span class="sw25-damage-table-value">${entry.tableValue}</span>${entry.critical ? '<span class="sw25-damage-roll-critical">critical → continued</span>' : ""}</div>`
  ).join("");
  if (undeadInversion) {
    // CR III p. 146: the same total is DEALT as damage; the inversion damage
    // cannot be critical, so no application half-step and no crit chain.
    const detailId = spellHealingCardId();
    const totalId = `${detailId}-total`;
    const chainRows = chain.rolls.map((entry, index) =>
      `<li><span class="sw25-damage-breakdown-roll">${index === 0 ? "Initial roll" : `Critical continuation ${index}`}: ${entry.diceTotal} → ${entry.tableValue}</span><span class="sw25-damage-breakdown-running">Accumulated table damage: ${chain.rolls.slice(0, index + 1).reduce((sum, rollEntry) => sum + Number(rollEntry.tableValue ?? 0), 0)}</span></li>`
    ).join("");
    const svRow = successValue === null ? "" : `<li><strong>Casting SV:</strong> ${Number(successValue)}</li>`;
    const targetRow = targetActor ? `<li class="sw25-spell-healing-target"><strong>Target:</strong> ${escape(targetActor.name)}</li>` : "";
    await chain.rolls.at(-1).roll.toMessage({
      speaker,
      flavor: `<div class="sw25-chat-card sw25-damage-card sw25-spell-healing"><h3>${escape(spell.name)} — undead inversion (CR III p. 146)</h3><div class="sw25-damage-roll-sequence">${rollSteps}</div><div class="sw25-damage-stat sw25-damage-result" data-target="${totalId}"><div class="sw25-damage-stat-summary sw25-damage-result-summary" role="button" tabindex="0"><span class="sw25-damage-result-label">Damage (undead inversion)</span><span class="sw25-damage-result-value">${total}</span><span class="sw25-damage-result-hint">breakdown</span></div><div class="sw25-damage-stat-detail" id="${totalId}" style="display:none;"><ul class="sw25-roll-breakdown">${chainRows}<li><strong>Magic Power:</strong> +${magicPower}</li>${svRow}${targetRow}<li class="sw25-damage-breakdown-final"><strong>Final damage:</strong> ${total} — cannot be critical</li></ul></div></div><div class="sw25-damage-actions">${damageApplicationButton(total, "magical", false, null, targetActorUuid)}</div></div>`
    });
    return { total, inverted: true };
  }
  const chainRows = chain.rolls.map((entry, index) =>
    `<li><span class="sw25-damage-breakdown-roll">${index === 0 ? "Initial roll" : `Critical continuation ${index}`}: ${entry.diceTotal} → ${entry.tableValue}</span><span class="sw25-damage-breakdown-running">Accumulated table recovery: ${chain.rolls.slice(0, index + 1).reduce((sum, rollEntry) => sum + Number(rollEntry.tableValue ?? 0), 0)}</span></li>`
  ).join("");
  const detailId = spellHealingCardId();
  const totalId = `${detailId}-total`;
  const svRow = successValue === null ? "" : `<li><strong>Casting SV:</strong> ${Number(successValue)}</li>`;
  const targetRow = targetActor ? `<li class="sw25-spell-healing-target"><strong>Target:</strong> ${escape(targetActor.name)}</li>` : "";
  await chain.rolls.at(-1).roll.toMessage({
    speaker,
    flavor: `<div class="sw25-chat-card sw25-damage-card sw25-spell-healing"><h3>${escape(spell.name)} Healing</h3><div class="sw25-damage-roll-sequence">${rollSteps}</div><div class="sw25-damage-stat sw25-damage-result" data-target="${totalId}"><div class="sw25-damage-stat-summary sw25-damage-result-summary" role="button" tabindex="0"><span class="sw25-damage-result-label">Healing</span><span class="sw25-damage-result-value">${total}</span><span class="sw25-damage-result-hint">breakdown</span></div><div class="sw25-damage-stat-detail" id="${totalId}" style="display:none;"><ul class="sw25-roll-breakdown">${chainRows}<li><strong>Magic Power:</strong> +${magicPower}</li>${svRow}${targetRow}<li class="sw25-damage-breakdown-final"><strong>Final healing:</strong> ${total} HP</li></ul></div></div><div class="sw25-damage-actions">${healingApplicationButton(total, targetActorUuid)}</div></div>`
  });
  return { total };
}

/**
 * Apply a healing total to an Actor. Characters are clamped to the effective
 * HP maximum (recovery-items precedent); monster combat-style sections receive
 * the full amount, mirroring damage's no-bound section handling.
 * @param {object} input
 * @param {Actor} input.actor
 * @param {number} input.amount
 * @param {string|null} [input.combatStyleId]
 * @returns {Promise<{recovered:number, next?:number, maximum?:number}>}
 */
export async function applySpellHealing({ actor: rawActor, amount, combatStyleId = null }) {
  // The effective HP maximum reads the effect ledger from the base Actor.
  const actor = resolveSw25BaseActor(rawActor);
  const healing = Math.max(0, Math.ceil(Number(amount) || 0));
  if (actor.type === "character") {
    const current = characterResourceValue(actor, "hp");
    const maximum = Math.max(0, sw25EffectiveResourceMaximum(actor, "hp"));
    // Overhealing never reduces HP: when the current value already exceeds
    // the effective maximum, healing recovers nothing instead of clamping
    // the actor down to the maximum.
    const next = maximum > 0 ? Math.max(current, Math.min(maximum, current + healing)) : current + healing;
    const recovered = next - current;
    await updateCharacterResourceValue(actor, "hp", next);
    const resultId = spellHealingCardId();
    await ChatMessage.create({
      content: `<div class="sw25-chat-card sw25-damage-card sw25-spell-healing-result"><h3>${escape(actor.name)} Recovers</h3><div class="sw25-damage-stat sw25-damage-result" data-target="${resultId}-total"><div class="sw25-damage-stat-summary sw25-damage-result-summary" role="button" tabindex="0"><span class="sw25-damage-result-label">Recovered</span><span class="sw25-damage-result-value">${recovered} HP</span><span class="sw25-damage-result-hint">breakdown</span></div><div class="sw25-damage-stat-detail" id="${resultId}-total" style="display:none;"><ul class="sw25-roll-breakdown"><li><strong>Applied healing:</strong> ${healing}</li><li><strong>Effective maximum:</strong> ${maximum > 0 ? maximum : "—"}</li><li><strong>HP after:</strong> ${next}${maximum > 0 ? `/${maximum}` : ""}</li><li class="sw25-damage-breakdown-final"><strong>Recovered:</strong> ${recovered} HP</li></ul></div></div></div>`
    });
    return { recovered, next, maximum };
  }
  if (actor.type === "monster") {
    const styles = foundry.utils.deepClone(Array.isArray(actor.system.combatStyles) ? actor.system.combatStyles : []);
    const index = combatStyleId ? styles.findIndex(style => style.id === combatStyleId) : 0;
    if (index === -1 || !styles[index]) throw new Error(`${actor.name} has no combat-statistics row to receive healing.`);
    const current = numericCombatValue(styles[index].hp?.value);
    if (current === null) throw new Error(`${actor.name} — ${sectionLabel(styles[index], index)} has non-numeric HP "${styles[index].hp?.value ?? ""}"; healing was not applied.`);
    styles[index].hp.value = current + healing;
    await actor.update({ "system.combatStyles": styles });
    const monsterResultId = spellHealingCardId();
    await ChatMessage.create({
      content: `<div class="sw25-chat-card sw25-damage-card sw25-spell-healing-result"><h3>${escape(actor.name)} Recovers</h3><div class="sw25-damage-stat sw25-damage-result" data-target="${monsterResultId}-total"><div class="sw25-damage-stat-summary sw25-damage-result-summary" role="button" tabindex="0"><span class="sw25-damage-result-label">Recovered</span><span class="sw25-damage-result-value">${healing} HP</span><span class="sw25-damage-result-hint">breakdown</span></div><div class="sw25-damage-stat-detail" id="${monsterResultId}-total" style="display:none;"><ul class="sw25-roll-breakdown"><li><strong>Applied healing:</strong> ${healing}</li><li><strong>Section:</strong> ${escape(sectionLabel(styles[index], index))}</li><li class="sw25-damage-breakdown-final"><strong>Recovered:</strong> ${healing} HP</li></ul></div></div></div>`
    });
    return { recovered:healing };
  }
  throw new Error(`${actor.name} has no HP to recover.`);
}

async function requestHealing(button) {
  let actor = null;
  const targetUuid = button.dataset.actorId ?? null;
  if (targetUuid) {
    actor = game.actors.get(targetUuid) ?? (await fromUuid(targetUuid)) ?? null;
  }
  if (!actor) {
    const candidates = [...(canvas?.tokens?.placeables ?? [])]
      .map(token => ({ token, actor: sw25ActorFromToken(token) }))
      .filter(entry => entry.actor);
    if (!candidates.length) return ui.notifications.warn("No valid healing targets are available.");
    // Base Actor uuids only: unlinked tokens never appear as synthetic uuids.
    const options = candidates.map(({ token, actor }) =>
      `<label class="checkbox"><input type="checkbox" name="target" value="${escape(actor.uuid)}"> ${escape(token.name)}</label>`
    ).join("");
    const selectedUuids = await new Promise(resolve => new Dialog({
      title:"Select Healing Target",
      content:`<form><div class="form-group"><label>Select one or more targets</label><div class="form-fields">${options}</div></div></form>`,
      buttons:{
        apply:{ label:"Apply Healing", callback:html => resolve(html.find('[name="target"]:checked').map((_, input) => input.value).get()) },
        cancel:{ label:"Cancel", callback:() => resolve([]) }
      },
      default:"apply",
      close:() => resolve([])
    }).render(true));
    if (!selectedUuids?.length) return;
    const payloadBase = { action:"apply-spell-healing", amount:Number(button.dataset.healing ?? 0) };
    for (const uuid of selectedUuids) {
      const selectedActor = await fromUuid(uuid);
      if (selectedActor) await applyHealingToSelectedActor(selectedActor, payloadBase);
    }
    return;
  }
  if (!actor) return ui.notifications.warn("The selected healing target could not be found.");
  await applyHealingToSelectedActor(actor, {
    action:"apply-spell-healing",
    actorUuid:actor.uuid,
    amount:Number(button.dataset.healing ?? 0)
  });
}

async function applyHealingToSelectedActor(actor, payload) {
  if (actor.type !== "character" && actor.type !== "monster") {
    ui.notifications.info(`${actor.name} has no HP to recover.`);
    return;
  }
  if (actor.type === "monster" && !payload.combatStyleId && (actor.system.combatStyles?.length ?? 0) > 1) {
    const styles = actor.system.combatStyles;
    const options = styles.map((style, index) =>
      `<option value="${escape(style.id)}">${escape(sectionLabel(style, index))}</option>`
    ).join("");
    const styleId = await new Promise(resolve => new Dialog({
      title:`Select Healing Section — ${escape(actor.name)}`,
      content:`<form><div class="form-group"><label>Section</label><select name="combatStyle">${options}</select></div></form>`,
      buttons:{
        apply:{ label:"Continue", callback:html => resolve(html.find('[name="combatStyle"]').val()) },
        cancel:{ label:"Cancel", callback:() => resolve(null) }
      },
      default:"apply",
      close:() => resolve(null)
    }).render(true));
    if (!styleId) return;
    payload.combatStyleId = styleId;
  }
  payload.actorUuid = actor.uuid;
  if (actor.isOwner) {
    try {
      await applySpellHealing({ actor, amount:payload.amount, combatStyleId:payload.combatStyleId ?? null });
    } catch (error) { return ui.notifications.error(error.message || "Could not apply healing."); }
    return;
  }
  if (!game.users.activeGM) return ui.notifications.error("An active GM is required to apply healing to that target.");
  game.socket.emit(SOCKET, payload);
  ui.notifications.info(`Healing sent to the GM for ${actor.name}.`);
}

/**
 * Wire the Apply Healing chat action and the GM relay. The roll action itself
 * is wired by the entry point, beside `roll-spell-damage`.
 */
/**
 * Transfer HP (https://sw25.wikidot.com/spell:transfer-hp — the entry is not
 * in the project rulebooks): the caster pays 1-30 HP DIRECTLY (a resource
 * expenditure, not damage — no Defense and no damage-vulnerability stage) and
 * each target receives its equal-down share of the doubled total. The math
 * and the range come from the spell's reviewed M02 binding (`transfer`
 * params); a spell whose binding does not drive a transfer is rejected.
 * Targets heal through `applySpellHealing` (overheal guard / section rules).
 * @param {object} input
 * @param {Actor} input.actor - The caster (pays the HP).
 * @param {string} input.spellName
 * @param {number|string} input.amount - HP the caster pays.
 * @param {Actor[]} input.targets
 * @param {string|null} [input.combatStyleId] - Monster caster's paying section.
 * @returns {Promise<{paid:number, total:number, perTarget:number[]}>}
 */
export async function applyTransferHealing({ actor: rawActor, spellName, amount, targets, combatStyleId = null }) {
  const actor = resolveSw25BaseActor(rawActor);
  const behavior = sw25SpellHealingBehavior(spellName);
  if (!behavior?.transfer) {
    throw new Error(`${spellName ?? "This spell"} does not drive a transfer: its M02 binding is missing, not rule-validated, or unstructured.`);
  }
  const targetList = (targets ?? []).filter(Boolean);
  const math = sw25TransferHealingMath(behavior.transfer, amount, targetList.length);
  if (!math) {
    throw new Error(`${actor.name} cannot transfer ${amount} HP: the amount must be between ${behavior.transfer.min} and ${behavior.transfer.max} HP with at least one target.`);
  }
  if (actor.type === "character") {
    const current = characterResourceValue(actor, "hp");
    if (current < math.paid) throw new Error(`${actor.name} has only ${current} HP; it cannot transfer ${math.paid} HP.`);
    await updateCharacterResourceValue(actor, "hp", current - math.paid);
  } else if (actor.type === "monster") {
    const styles = foundry.utils.deepClone(Array.isArray(actor.system.combatStyles) ? actor.system.combatStyles : []);
    const index = combatStyleId ? styles.findIndex(style => style.id === combatStyleId) : 0;
    if (index === -1 || !styles[index]) throw new Error(`${actor.name} has no combat-statistics row to pay the transfer from.`);
    const current = numericCombatValue(styles[index].hp?.value);
    if (current === null) throw new Error(`${actor.name} — ${sectionLabel(styles[index], index)} has non-numeric HP "${styles[index].hp?.value ?? ""}"; the transfer was not applied.`);
    if (current < math.paid) throw new Error(`${actor.name} — ${sectionLabel(styles[index], index)} has only ${current} HP; it cannot transfer ${math.paid} HP.`);
    styles[index].hp.value = current - math.paid;
    await actor.update({ "system.combatStyles": styles });
  } else {
    throw new Error(`${actor.name} cannot pay HP.`);
  }
  for (const [index, target] of targetList.entries()) {
    await applySpellHealing({ actor: target, amount: math.perTarget[index] });
  }
  await ChatMessage.create({
    content: `<div class="sw25-chat-card sw25-damage-card sw25-spell-healing-result"><h3>${escape(spellName)}</h3><p><strong>${escape(actor.name)} pays:</strong> ${math.paid} HP</p>${targetList.map((target, index) => `<p><strong>${escape(target.name)} receives:</strong> ${math.perTarget[index]} HP</p>`).join("")}<p class="sw25-spell-healing-note"><em>The doubled total (${math.total}) was split equally, rounded down; the split remainder is lost.</em></p></div>`
  });
  return { paid: math.paid, total: math.total, perTarget: math.perTarget };
}

/**
 * Cast-card button for the transfer flow: carries the caster, EVERY eligible
 * target (the split is computed across all of them), and the binding range
 * for the amount dialog.
 * @param {Actor|null} caster
 * @param {string[]} targetUuids
 * @param {number} [min]
 * @param {number} [max]
 * @param {string} [spellName]
 * @returns {string} Button HTML.
 */
export function transferHpButton(caster, targetUuids = [], min = 1, max = 30, spellName = "Transfer HP") {
  const targets = (targetUuids ?? []).filter(uuid => typeof uuid === "string" && uuid !== "");
  return `<button type="button" class="sw25-transfer-hp" data-sw25-chat-action="transfer-hp" data-caster-id="${escape(caster?.uuid ?? "")}" data-target-ids="${escape(targets.join(","))}" data-min="${Number(min) || 1}" data-max="${Number(max) || 30}" data-spell-name="${escape(spellName)}"><i class="fas fa-right-left"></i> Transfer HP</button>`;
}

async function requestTransferHp(button) {
  const casterUuid = button.dataset.casterId ?? "";
  const caster = game.actors.get(casterUuid) ?? (await fromUuid(casterUuid)) ?? null;
  if (!caster) return ui.notifications.warn("The transfer caster could not be found.");
  const targetUuids = String(button.dataset.targetIds ?? "").split(",").map(uuid => uuid.trim()).filter(Boolean);
  const targets = [];
  for (const uuid of targetUuids) {
    const target = await fromUuid(uuid);
    if (target) targets.push(target);
  }
  if (!targets.length) return ui.notifications.warn("No transfer targets are available.");
  // The payment mutates the caster; a client that owns neither the caster nor
  // the targets cannot apply the transfer (GM relay is a documented boundary).
  if (!caster.isOwner && !game.user.isGM) {
    return ui.notifications.error(`An active GM is required to pay ${caster.name}'s transfer.`);
  }
  const min = Number(button.dataset.min) || 1;
  const max = Number(button.dataset.max) || 30;
  const amount = await new Promise(resolve => new Dialog({
    title: `Transfer HP — ${caster.name}`,
    content: `<form><div class="form-group"><label>HP to transfer (${min}-${max}); the target(s) receive twice as much, split equally rounded down</label><input type="number" name="amount" min="${min}" max="${max}" value="${min}" step="1"></div></form>`,
    buttons: {
      transfer: { label: "Transfer", callback: html => resolve(Number(html.find('[name="amount"]').val())) },
      cancel: { label: "Cancel", callback: () => resolve(null) }
    },
    default: "transfer",
    close: () => resolve(null)
  }).render(true));
  if (amount === null || Number.isNaN(amount)) return;
  try {
    await applyTransferHealing({ actor: caster, spellName: button.dataset.spellName ?? "Transfer HP", amount, targets });
  } catch (error) { ui.notifications.error(error.message || "Could not apply the transfer."); }
}

export function initializeSpellHealing() {
  Hooks.on("renderChatMessageHTML", (_message, html) => {
    html.querySelectorAll("[data-sw25-chat-action='apply-spell-healing']").forEach(button => {
      button.addEventListener("click", event => {
        event.preventDefault();
        return requestHealing(event.currentTarget);
      });
    });
    html.querySelectorAll("[data-sw25-chat-action='transfer-hp']").forEach(button => {
      button.addEventListener("click", event => {
        event.preventDefault();
        return requestTransferHp(event.currentTarget);
      });
    });
  });
  game.socket.on(SOCKET, async payload => {
    if (payload?.action !== "apply-spell-healing" || !game.user.isGM) return;
    const actor = await fromUuid(payload.actorUuid);
    if (!actor) return ui.notifications.warn("The healing target could not be found.");
    try {
      await applySpellHealing({ actor, amount:payload.amount, combatStyleId:payload.combatStyleId ?? null });
    } catch (error) { ui.notifications.error(error.message || "Could not apply healing."); }
  });
}
