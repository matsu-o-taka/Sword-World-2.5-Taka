import { abilityBonus } from "../rules/weapon-damage.mjs";
import { automaticFailureButton, criticalFailureHTML, isCriticalFailure, isNaturalDouble } from "../rules/critical-failure.mjs";
import { sw25ActorFromToken } from "../rules/actor-identity.mjs";

const FLAG_SCOPE = "sw25-taka";
const FLAG_KEY = "evasionChallenge";

export function staticAccuracy(value) {
  const match = String(value ?? "").match(/\(\s*(-?\d+)\s*\)/);
  return match ? Number(match[1]) : null;
}

export function characterEvasionModifier(actor) {
  const defenseClass = actor?.items?.get(actor.system.combat?.defenseClassId);
  const classLevel = Number(defenseClass?.system?.level ?? 0);
  const agility = abilityBonus(actor?.system, "agility");
  const situational = Number(actor?.system?.combat?.situationalEvasion ?? 0);
  let armourItems = [];
  if (actor?.items) {
    if (typeof actor.items.filter === "function") {
      armourItems = actor.items.filter(item => item.type === "armour" && item.system.equipped);
    } else if (Symbol.iterator in Object(actor.items)) {
      armourItems = [...actor.items].filter(item => item.type === "armour" && item.system.equipped);
    }
  }
  const armour = armourItems.reduce((sum, item) => sum + Number(item.system.evasion ?? 0), 0);
  return classLevel + agility + situational + armour;
}

export function characterEvasionParts(actor) {
  const defenseClass = actor?.items?.get(actor.system.combat?.defenseClassId);
  const classLevel = Number(defenseClass?.system?.level ?? 0);
  const agility = abilityBonus(actor?.system, "agility");
  const situational = Number(actor?.system?.combat?.situationalEvasion ?? 0);
  let armourItems = [];
  if (actor?.items) {
    if (typeof actor.items.filter === "function") {
      armourItems = actor.items.filter(item => item.type === "armour" && item.system.equipped);
    } else if (Symbol.iterator in Object(actor.items)) {
      armourItems = [...actor.items].filter(item => item.type === "armour" && item.system.equipped);
    }
  }
  const armour = armourItems.reduce((sum, item) => sum + Number(item.system.evasion ?? 0), 0);
  const parts = [];
  if (classLevel) parts.push({ label: "Defense class level", value: classLevel });
  if (agility) parts.push({ label: "Agility", value: agility });
  if (situational) parts.push({ label: "Situational", value: situational });
  if (armour) parts.push({ label: "Armour", value: armour });
  return parts;
}

export const evasionSucceeded = (total, target) => Number(total) >= Number(target);

function challengeActor() {
  // Unlinked controlled tokens expose a synthetic actor; the Evasion challenge
  // (and its effect ledger) always runs on the persistent base Actor.
  const controlled = [...(canvas?.tokens?.controlled || [])]
    .map(token => sw25ActorFromToken(token))
    .filter(actor => actor?.type === "character" && actor.isOwner);
  if (controlled.length > 1) {
    ui.notifications.warn("Control exactly one character token before rolling Evasion.");
    return null;
  }
  if (controlled.length === 1) return controlled[0];
  const assigned = game.user.character;
  if (assigned?.type === "character" && assigned.isOwner) return assigned;
  ui.notifications.warn("Control one owned character token, or assign a character to your user, before rolling Evasion.");
  return null;
}

export function initializeEvasionChallenges() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    // Foundry v14 passes a raw HTMLElement to this hook: wrap it for jQuery.
    const $html = $(html);
    const challenge = message.getFlag(FLAG_SCOPE, FLAG_KEY);
    if (!challenge) return;
    $html.find("[data-sw25-chat-action='roll-evasion-challenge']").on("click", async event => {
      event.preventDefault();
      const actor = challengeActor();
      if (!actor) return;
      const modifier = characterEvasionModifier(actor);
      const roll = await new Roll(`2d6 + ${modifier}`).evaluate();
      // Detection only: the double 1 never writes the counter; the card
      // offers the registration button so the player decides. A natural
      // double 6 is an Automatic Success: the Evasion succeeds regardless
      // of the target (Core Rulebook I p.100).
      const criticalFailure = isCriticalFailure(roll);
      const automaticSuccess = isNaturalDouble(roll, 6);
      const success = !criticalFailure && (automaticSuccess || evasionSucceeded(roll.total, challenge.target));
      await roll.toMessage({
        speaker:ChatMessage.getSpeaker({ actor }),
        flavor:`<div class="sw25-chat-card sw25-evasion-result"><h3>${foundry.utils.escapeHTML(actor.name)} — Evasion Check</h3><p><strong>Evasion total:</strong> ${Number(roll.total)}</p>${criticalFailure ? criticalFailureHTML() + automaticFailureButton(actor) : ""}${automaticSuccess && !criticalFailure ? '<p class="sw25-automatic-success"><strong>AUTOMATIC SUCCESS</strong></p>' : ""}<p class="${success ? "sw25-evasion-success" : "sw25-evasion-failure"}"><strong>${success ? "EVADED" : "HIT"}</strong></p></div>`
      });
    });
  });
}
