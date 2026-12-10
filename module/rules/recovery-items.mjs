import { automaticFailureButton, criticalFailureHTML, isCriticalFailure } from "./critical-failure.mjs";
import { resolvePowerTableResult } from "./power-table.mjs";
import { characterResourceValue, updateCharacterResourceValue } from "./resources.mjs";
import { sw25EffectiveResourceMaximum } from "../effects/effective-values.mjs";

const FLAG_SCOPE = "sw25-taka";
const escape = value => foundry.utils.escapeHTML(String(value ?? ""));

export function recoveryResource(item = {}) {
  const text = `${item.name || ""} ${item.system?.notes || ""} ${item.system?.description || ""}`;
  return /(?:restore|recover)[^.!\n]*\bMP\b/i.test(text) ? "mp" : "hp";
}

export function recoveryPowerResult(item = {}, diceTotal = 0) {
  const { lookup, result:tableResult } = resolvePowerTableResult(item, diceTotal);
  const additional = Number(item.system?.additionalDamage ?? 0);
  return { lookup:Number(lookup), tableResult, additional, total:Math.max(0, tableResult + additional) };
}

export function magicHerbSystemPatch(item = {}) {
  const name = String(item.name ?? "").trim().toLowerCase();
  if (item.type !== "equipment" || name !== "magic herb") return null;
  return {
    "system.hasPowerTable":true,
    "system.power":0,
    "system.critical":0,
    "system.additionalDamage":0,
    "system.powerTable":{ "3":0, "4":0, "5":0, "6":1, "7":2, "8":2, "9":3, "10":3, "11":4, "12":4 },
    "system.notes":"Restores Power 0 MP"
  };
}

export function recoveryPowerTableHTML(item, actor) {
  if (item?.type !== "equipment" || !item.system?.hasPowerTable) return "";
  const cells = Array.from({ length:10 }, (_, index) => {
    const roll = index + 3;
    const { result } = resolvePowerTableResult(item, roll);
    return `<span><strong>${roll}</strong><br>${result}</span>`;
  }).join("");
  return `<div class="sw25-recovery-power-table">${cells}</div><button type="button" data-sw25-chat-action="roll-recovery-item" data-actor-id="${escape(actor.id)}" data-item-id="${escape(item.id)}"><i class="fas fa-dice-d6"></i> Roll Recovery</button>`;
}

function resourceMaximum(actor, resource) {
  /* Effective maximum (persisted base + effect modifiers) from the common
     accessor — same source as rest, the gauge wheel and the sheet badges. */
  return sw25EffectiveResourceMaximum(actor, resource);
}

function receivingActor() {
  const assigned = game.user.character;
  if (assigned?.type === "character" && assigned.isOwner) return assigned;
  const selected = [...(canvas?.tokens?.controlled || [])].filter(token => token.actor?.type === "character" && token.actor.isOwner);
  return selected.length === 1 ? selected[0].actor : null;
}

// Unique per-card breakdown id: the summary's data-target must point at one
// detail element in the shared chat DOM (spell-damage.mjs precedent).
const recoveryCardId = () => `recovery-card-${foundry.utils.randomID()}`;

async function applyRecovery(button) {
  const actor = receivingActor();
  if (!actor) return ui.notifications.warn("Assign a character to your user, or select exactly one owned character token.");
  const resource = button.dataset.resource === "mp" ? "mp" : "hp";
  const amount = Math.max(0, Number(button.dataset.amount ?? 0));
  const current = characterResourceValue(actor, resource);
  const maximum = Math.max(0, resourceMaximum(actor, resource));
  // Overhealing never reduces the resource: when the current value already
  // exceeds the effective maximum, recovery grants nothing (spell-healing
  // precedent) instead of clamping the actor down to the maximum.
  const next = maximum > 0 ? Math.max(current, Math.min(maximum, current + amount)) : current + amount;
  const recovered = next - current;
  await updateCharacterResourceValue(actor, resource, next);
  const resultId = recoveryCardId();
  await ChatMessage.create({
    speaker:ChatMessage.getSpeaker({ actor }),
    content:`<div class="sw25-chat-card sw25-damage-card sw25-recovery-result"><h3>${escape(actor.name)} Recovers</h3><div class="sw25-damage-stat sw25-damage-result" data-target="${resultId}-total"><div class="sw25-damage-stat-summary sw25-damage-result-summary" role="button" tabindex="0"><span class="sw25-damage-result-label">Recovered</span><span class="sw25-damage-result-value">${recovered} ${resource.toUpperCase()}</span><span class="sw25-damage-result-hint">breakdown</span></div><div class="sw25-damage-stat-detail" id="${resultId}-total" style="display:none;"><ul class="sw25-roll-breakdown"><li><strong>Applied recovery:</strong> ${amount}</li><li><strong>Effective maximum:</strong> ${maximum > 0 ? maximum : "—"}</li><li><strong>${resource.toUpperCase()} after:</strong> ${next}${maximum > 0 ? `/${maximum}` : ""}</li><li class="sw25-damage-breakdown-final"><strong>Recovered:</strong> ${recovered} ${resource.toUpperCase()}</li></ul></div></div></div>`
  });
}

async function rollRecoveryItem(button) {
  const actor = game.actors.get(button.dataset.actorId);
  const item = actor?.items.get(button.dataset.itemId);
  if (!actor || !item?.system?.hasPowerTable) return ui.notifications.warn("The recovery item could not be found.");
  const roll = await new Roll("2d6").evaluate();
  const criticalFailure = isCriticalFailure(roll);
  if (criticalFailure) {
    await roll.toMessage({
      speaker:ChatMessage.getSpeaker({ actor }),
      flavor:`<div class="sw25-chat-card sw25-damage-card sw25-recovery-result"><h3>${escape(item.name)} Recovery</h3>${criticalFailureHTML()}<p class="sw25-damage-failure-note">No HP or MP is recovered.</p>${automaticFailureButton(actor)}</div>`
    });
    return;
  }
  const resolved = recoveryPowerResult(item, roll.total);
  const resource = recoveryResource(item);
  const rollId = recoveryCardId();
  await roll.toMessage({
    speaker:ChatMessage.getSpeaker({ actor }),
    flavor:`<div class="sw25-chat-card sw25-damage-card sw25-recovery-result"><h3>${escape(item.name)}</h3><div class="sw25-damage-stat sw25-damage-result" data-target="${rollId}-total"><div class="sw25-damage-stat-summary sw25-damage-result-summary" role="button" tabindex="0"><span class="sw25-damage-result-label">Total</span><span class="sw25-damage-result-value">${resolved.total} ${resource.toUpperCase()}</span><span class="sw25-damage-result-hint">breakdown</span></div><div class="sw25-damage-stat-detail" id="${rollId}-total" style="display:none;"><ul class="sw25-roll-breakdown"><li><strong>Power roll:</strong> ${Number(roll.total)} → ${resolved.tableResult}</li>${resolved.additional ? `<li><strong>Additional recovery:</strong> +${resolved.additional}</li>` : ""}<li class="sw25-damage-breakdown-final"><strong>Total: ${resolved.total} ${resource.toUpperCase()}</strong></li></ul></div></div><div class="sw25-damage-actions"><button type="button" data-sw25-chat-action="apply-recovery" data-resource="${resource}" data-amount="${resolved.total}"><i class="fas fa-plus"></i> Add ${resolved.total} ${resource.toUpperCase()}</button></div></div>`
  });
}

export function initializeRecoveryItems() {
  if (game.user.isGM) {
    for (const actor of game.actors) {
      for (const item of actor.items) {
        const patch = magicHerbSystemPatch(item);
        const tableMissing = !item.system?.hasPowerTable || Number(item.system?.powerTable?.["12"] ?? 0) !== 4;
        if (patch && tableMissing) item.update(patch, { render:false });
      }
    }
  }
  Hooks.on("createItem", (item, _options, userId) => {
    if (userId !== game.user.id) return;
    const patch = magicHerbSystemPatch(item);
    if (patch && (!item.system?.hasPowerTable || Number(item.system?.powerTable?.["12"] ?? 0) !== 4)) {
      return item.update(patch);
    }
  });
  Hooks.on("renderChatMessageHTML", (_message, html) => {
    // Foundry v14 passes a raw HTMLElement to this hook: wrap it for jQuery.
    const $html = $(html);
    $html.find("[data-sw25-chat-action='roll-recovery-item']").on("click", event => {
      event.preventDefault();
      return rollRecoveryItem(event.currentTarget);
    });
    $html.find("[data-sw25-chat-action='apply-recovery']").on("click", event => {
      event.preventDefault();
      return applyRecovery(event.currentTarget);
    });
  });
}
