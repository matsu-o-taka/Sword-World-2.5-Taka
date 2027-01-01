// The persistent Instant/X components are created at CAST time by
// rules/spell-cast.mjs (applyInstantXPersistentEffect). Applying damage
// NEVER creates them and can never duplicate them: the apply-damage path
// below only applies the immediate damage.

import { buildSw25DamageContext, evaluateSw25IncomingDamage } from "../effects/damage-vulnerability.mjs";
import { collectSw25TriggerEffects, sw25TriggerDamageTypesMatch, sw25TriggerSourceTypesMatch, sw25TriggerExcludedEffectTypesMatch, consumeSw25TriggerUse } from "../effects/trigger-runtime.mjs";
import { resolveSw25BaseActor, sw25ActorFromToken } from "../rules/actor-identity.mjs";
import { sw25CreatureTypeMatches, sw25SpellDamageTypeBonus } from "../rules/spell-riders.mjs";
import { characterResourceValue, updateCharacterResourceValue } from "../rules/resources.mjs";
import { sw25EffectiveResourceMaximum } from "../effects/effective-values.mjs";
import { sw25EquipmentDefenseBonus } from "../rules/equipment-enchantments.mjs";

const SOCKET = "system.sw25-taka";

const escape = value => foundry.utils.escapeHTML(String(value ?? ""));

// ── Weak point data parsing ───────────────────────────────────────────────

/**
 * Parse the Weak Point free text of a monster (e.g. "Accuracy +1") into the
 * damage-category bonus it grants.
 *
 * Consumer status (F2-T3): this is NOT a Monster Knowledge Registry
 * consumer. It reads the monster Actor's own `system.weakPoint` text; the
 * registry persists discovery EVIDENCE only and never copies that text.
 * It has no production call sites (attack-resolution.mjs imports it without
 * calling it), so the mechanical application of a discovered Weak Point to
 * attack/damage flows remains documented pending work, not a regression.
 * It does not depend on the retired `weaknessRegistry` setting and is kept
 * as a pure parsing helper. No production functionality was removed by F2-T3.
 * @param {*} value - Raw `system.weakPoint` text.
 * @returns {{category: string, bonus: number}|null} Parsed bonus, or null
 *   when the text is empty or unparseable.
 */
export function parseWeaknessData(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const match = raw.match(/^([A-Za-zÀ-ÿ\s]+?)\s*[+-]?\s*(\d+)\s*(?:points?|puntos?)?$/i);
  if (!match) return null;
  const category = match[1].trim();
  const bonus = Number(match[2]);
  if (!category || !Number.isFinite(bonus)) return null;
  return { category, bonus };
}

export function damageApplicationButton(total, damageType = "physical", includeHalf = true, combatStyleId = null, actorUuid = null, damageContext = {}) {
  const type = damageType === "magical" ? "magical" : "physical";
  const label = type === "magical" ? "Magical" : "Physical";
  const combatStyleAttr = combatStyleId ? ` data-combat-style-id="${escape(combatStyleId)}"` : "";
  const actorUuidAttr = actorUuid ? ` data-actor-id="${escape(actorUuid)}"` : "";
  // Incoming-damage context (damage-vulnerability task): the concrete element
  // and the damaging source identity travel WITH the damage instance. They are
  // optional and additive: when the emitter cannot identify them reliably
  // (e.g. a plain weapon attack), the attributes are omitted and a
  // configured vulnerability that requires them simply does not match. The
  // category (physical/magical) is never changed by this context.
  const elementAttr = damageContext.element
    ? ` data-damage-element="${escape(damageContext.element)}"` : "";
  const sourceUuidAttr = damageContext.sourceUuid
    ? ` data-damage-source-uuid="${escape(damageContext.sourceUuid)}"` : "";
  // Phase 3 (M01 bonusVsType): the spell's type bonus travels with the
  // damage instance so the application resolves it against the TARGET's
  // monsterType (the caster's client only knows the binding).
  const bonusTypes = Array.isArray(damageContext.typeBonus?.types) ? damageContext.typeBonus.types.filter(type => typeof type === "string" && type.trim() !== "") : [];
  const bonusValue = Number(damageContext.typeBonus?.value);
  const bonusAttrs = bonusTypes.length && Number.isFinite(bonusValue)
    ? ` data-bonus-vs-types="${escape(bonusTypes.join(","))}" data-bonus-vs-value="${bonusValue}" data-bonus-vs-on-resist="${damageContext.typeBonus.onResist === false ? "false" : "true"}"`
    : "";
  const sourceUrlAttr = damageContext.sourceUrl
    ? ` data-damage-source-url="${escape(damageContext.sourceUrl)}"` : "";
  const spellEffectTypeAttr = typeof damageContext.spellEffectType === "string" && damageContext.spellEffectType
    ? ` data-spell-effect-type="${escape(damageContext.spellEffectType)}"` : "";
  const magicalWeaponAttr = damageContext.magicalWeapon === true ? ' data-magical-weapon="true"' : "";
  const attackerAttr = typeof damageContext.attackerActorUuid === "string" && damageContext.attackerActorUuid
    ? ` data-attacker-actor-uuid="${escape(damageContext.attackerActorUuid)}"` : "";
  const recoveryIds = Array.isArray(damageContext.recoveryEffectIds)
    ? damageContext.recoveryEffectIds.filter(id => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id))
    : [];
  const recoveryAttrs = damageContext.recoverHpFromDamageDealt === true && recoveryIds.length
    ? ` data-recover-hp-from-damage-dealt="true" data-recovery-effect-ids="${escape(recoveryIds.join(","))}"`
    : "";
  const applicationId = globalThis.foundry?.utils?.randomID?.()
    ?? globalThis.crypto?.randomUUID?.().replaceAll("-", "")
    ?? Math.random().toString(36).slice(2);
  const applicationAttr = ` data-damage-application-id="${escape(applicationId)}"`;
  const contextAttrs = `${elementAttr}${magicalWeaponAttr}${sourceUuidAttr}${sourceUrlAttr}${spellEffectTypeAttr}${bonusAttrs}${attackerAttr}${recoveryAttrs}${applicationAttr}`;
  // The casting Success Value does NOT travel on damage buttons: the
  // persistent Instant/X components are created at cast time with the
  // authentic cast SV, so the apply-damage transport has no casting context
  // to carry anymore (the cast SV is transported only on the damage-ROLL
  // buttons that must preserve it across critical rolls).
  return `<div class="sw25-damage-actions"><button type="button" class="sw25-apply-damage" data-sw25-chat-action="apply-damage" data-damage="${Number(total) || 0}" data-damage-type="${type}" data-damage-factor="1"${combatStyleAttr}${actorUuidAttr}${contextAttrs}><i class="fas fa-heart-broken"></i> Apply ${label} Damage</button>${includeHalf ? `<button type="button" class="sw25-apply-damage" data-sw25-chat-action="apply-damage" data-damage="${Number(total) || 0}" data-damage-type="${type}" data-damage-factor="0.5"${combatStyleAttr}${actorUuidAttr}${contextAttrs}><i class="fas fa-divide"></i> Apply Half Damage</button>` : ""}</div>`;
}

function defenseFor(actor, damageType) {
  if (actor.type === "character") {
    const key = damageType === "magical" ? "magicalDefence" : "defence";
    const base = actor.items
      .filter(item => item.type === "armour" && item.system.equipped)
      .reduce((sum, item) => sum + Number(item.system[key] ?? 0), 0);
    return base + (damageType === "magical" ? 0 : sw25EquipmentDefenseBonus(actor));
  }
  if (damageType === "magical") return 0;
  if (actor.type !== "monster") return 0;
  return actor.system.combatStyles?.[0]?.defense;
}

export function numericCombatValue(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || !/^[+-]?\d+(?:\.\d+)?$/.test(value.trim())) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function monsterSectionLabel(style, index = 0) {
  return style?.sectionLabel || style?.style || `Section ${index + 1}`;
}

function monsterCombatStyleId(style, index) {
  return typeof style?.id === "string" && style.id.trim() !== "" ? style.id.trim() : `cs-${index + 1}`;
}

export async function applyDamage({ actor: rawActor, total, damageType, factor = 1, combatStyleId = null, element = null, sourceUuid = null, sourceUrl = null, spellEffectType = null, typeBonus = null, fromTrigger = false, magicalWeapon = false, attackerActorUuid = null, recoverHpFromDamageDealt = false, recoveryEffectIds = [], damageApplicationId = null }) {
  // Damage resolution reads the effect ledger (vulnerability) from the
  // persistent base Actor, even when the damage came from an unlinked token.
  const actor = resolveSw25BaseActor(rawActor);
  if (actor.type === "fellow") throw new Error("Fellows cannot take damage.");
  const damageTotal = numericCombatValue(total);
  if (damageTotal === null) throw new Error(`${actor.name} has an invalid damage total; damage was not applied.`);
  const raw = Math.max(0, Math.ceil(damageTotal * (Number(factor) === 0.5 ? 0.5 : 1)));
  // Incoming-damage rule elements (damage vulnerability). Evaluated ONCE per
  // resolution, after the half/full factor and BEFORE Defense reduction, per
  // Sword World 2.5 (CR I pp. 134-136): damage-increasing effects are applied
  // to the damage total first, then damage-decreasing effects (Defense). The
  // incoming classification (`damageType`) is never rewritten and `total` is
  // never mutated: only a local context is derived from the transported
  // element/source identity. A negative rule value decreases the total at the
  // same stage, which is why the sum is clamped at 0.
  // The damage context is built once and shared with the trigger consumer
  // (Phase 4, T2): the same category/element/source view drives both rule
  // layers (vulnerability bonuses and trigger responses).
  const damageContext = buildSw25DamageContext({ damageType, element, sourceUuid, sourceUrl, magicalWeapon });
  const vulnerability = evaluateSw25IncomingDamage(actor.effects ?? [], damageContext);
  // Phase 3 (M01 bonusVsType): the SPELL's own type bonus rides the damage
  // instance and is added at the SAME stage as the vulnerability bonus —
  // after the half/full factor, before Defense (CR I p. 170: damage-increasing
  // effects are added after halving; CR II p. 136: Cremation's +5 applies
  // "even if the target succeeds in resisting", which the stage order
  // satisfies because a resisted half application IS the factor-0.5 path).
  // A bonus with `onResist: false` is suppressed on that path instead. The
  // match keys on the target's free-text `system.monsterType` (blank never
  // matches — Phase 3 decision 3).
  let typeBonusValue = 0;
  if (typeBonus && Array.isArray(typeBonus.types) && Number.isFinite(Number(typeBonus.value))) {
    const suppressedOnResist = Number(factor) === 0.5 && typeBonus.onResist === false;
    if (!suppressedOnResist && sw25CreatureTypeMatches(actor.system.monsterType, typeBonus.types)) {
      typeBonusValue = Number(typeBonus.value);
    }
  }
  const adjustedRaw = Math.max(0, raw + vulnerability.bonus + typeBonusValue);
  let monsterStyle;
  let currentMonsterHP;
  let defense;
  if (actor.type === "monster") {
    const styles = Array.isArray(actor.system.combatStyles) ? actor.system.combatStyles : [];
    if (combatStyleId) {
      monsterStyle = styles.find((style, index) => monsterCombatStyleId(style, index) === combatStyleId);
      if (!monsterStyle) throw new Error(`${actor.name} has no combat-style row with id "${combatStyleId}"; damage was not applied.`);
    } else {
      monsterStyle = styles[0];
    }
    const resolvedStyleId = monsterStyle
      ? monsterCombatStyleId(monsterStyle, styles.indexOf(monsterStyle))
      : combatStyleId;
    if (!monsterStyle) throw new Error(`${actor.name} has no combat-statistics row to receive damage.`);
    const sectionLabel = monsterSectionLabel(monsterStyle);
    currentMonsterHP = numericCombatValue(monsterStyle.hp?.value);
    if (currentMonsterHP === null) {
      throw new Error(`${actor.name} — ${sectionLabel} has non-numeric HP "${monsterStyle.hp?.value ?? ""}"; damage was not applied.`);
    }
    if (damageType !== "magical") {
      const sourceDefense = numericCombatValue(monsterStyle.defense);
      if (sourceDefense === null) {
        throw new Error(`${actor.name} — ${sectionLabel} has non-numeric Defense "${monsterStyle.defense ?? ""}"; damage was not applied.`);
      }
      defense = sourceDefense + (damageType === "magical" ? 0 : sw25EquipmentDefenseBonus(actor, resolvedStyleId));
    } else {
      defense = 0;
    }
  } else {
    defense = numericCombatValue(defenseFor(actor, damageType));
    if (defense === null) throw new Error(`${actor.name} has invalid Defense; damage was not applied.`);
  }
  defense = Math.max(0, defense);
  let applied = Math.max(0, adjustedRaw - defense);
  // ── Damage-time trigger responses (Phase 4, M14/T2) ──────────────────────
  // Ledger ruling 2: the consumer runs AFTER Defense on the damage actually
  // taken (`applied`) and BEFORE the HP write. reduce/immunity modify the
  // applied amount in place; absorb recovers MP equal to the FINAL damage
  // taken (ruling 3); reflect returns it to the damage source (ruling 4).
  // Reflected instances are applied with `fromTrigger: true` and never
  // re-fire triggers. Timed events (roundEnd/turnEnd) are NOT evaluated here
  // — the duration engine owns them (T3).
  const triggerReports = [];
  if (!fromTrigger) {
    const fired = collectSw25TriggerEffects(actor.effects, "damageTaken");
    // Source identity for `sourceTypes` matching: the creature type of the
    // damage source, resolved ONCE from the transported UUID (an item maps to
    // its owning actor). Without a transported identity no sourceTypes
    // matcher ever matches (conservative, like the vulnerability context).
    const needsSource = fired.some(entry => Array.isArray(entry.trigger.sourceTypes) && entry.trigger.sourceTypes.length > 0);
    let sourceMonsterType = null;
    if (needsSource && damageContext.sourceUuid && typeof fromUuid === "function") {
      const sourceDoc = await fromUuid(damageContext.sourceUuid);
      sourceMonsterType = sourceDoc?.actor?.system?.monsterType ?? sourceDoc?.system?.monsterType ?? null;
    }
    const matched = [];
    for (const entry of fired) {
      if (!sw25TriggerDamageTypesMatch(entry.trigger.damageTypes, damageContext)) continue;
      if (!sw25TriggerSourceTypesMatch(entry.trigger.sourceTypes, sourceMonsterType)) continue;
      if (!sw25TriggerExcludedEffectTypesMatch(entry.trigger.excludedEffectTypes, spellEffectType)) continue;
      matched.push(entry);
    }
    // Pass 1 — reduce/immunity modify the applied amount (after Defense,
    // ruling 2). Reduce clamps at the remaining damage; immunity negates it.
    for (const entry of matched) {
      const kind = entry.trigger.kind;
      if (kind === "reduce") {
        const cut = Math.min(applied, numericCombatValue(entry.trigger.amount) ?? 0);
        applied -= cut;
        entry.detail = `-${cut} damage`;
      } else if (kind === "immunity") {
        applied = 0;
        entry.detail = "damage negated";
      }
    }
    // Pass 2 — absorb/reflect consume the FINAL applied amount (ruling 3:
    // absorb recovers MP equal to the damage received; ruling 4: reflect
    // returns the received amount unless a flat amount is authored).
    for (const entry of matched) {
      const kind = entry.trigger.kind;
      if (kind === "absorb") {
        const recovered = await applyTriggerMpRecovery(actor, applied, combatStyleId);
        entry.detail = `+${recovered} MP`;
      } else if (kind === "reflect") {
        const reflected = numericCombatValue(entry.trigger.amount) ?? applied;
        let sourceActor = null;
        if (damageContext.sourceUuid && typeof fromUuid === "function") {
          const sourceDoc = await fromUuid(damageContext.sourceUuid);
          sourceActor = sourceDoc?.actor ?? (sourceDoc?.type ? sourceDoc : null);
        }
        if (reflected > 0 && sourceActor) {
          await applyDamage({ actor: sourceActor, total: reflected, damageType: "magical", fromTrigger: true });
        }
        entry.detail = `reflected ${reflected}`;
      }
    }
    // Pass 3 — uses consumption (ruling 5): every firing decrements the
    // counter in place; reaching 0 removes the effect (CR II p. 131).
    for (const entry of matched) {
      const consumption = await consumeSw25TriggerUse(actor, entry.effect, entry.trigger);
      triggerReports.push({
        effectId: entry.effect.id ?? null,
        effectName: entry.effect.name ?? "",
        kind: entry.trigger.kind,
        usesLeft: consumption.usesLeft,
        removed: consumption.removed,
        detail: entry.detail ?? ""
      });
    }
  }
  let next;
  if (actor.type === "monster") {
    const styles = foundry.utils.deepClone(Array.isArray(actor.system.combatStyles) ? actor.system.combatStyles : []);
    const styleIndex = combatStyleId
      ? styles.findIndex((style, index) => monsterCombatStyleId(style, index) === combatStyleId)
      : (styles.length ? 0 : -1);
    if (styleIndex === -1) throw new Error(`${actor.name} has no combat-statistics row to receive damage.`);
    // Section HP may go below 0 (Core Rulebook I p. 386/387: a section is
    // destroyed at 0 or fewer HP); the value is preserved without a lower
    // bound, exactly like character HP, so overflow damage is never lost.
    styles[styleIndex].hp.value = numericCombatValue(styles[styleIndex].hp?.value) - applied;
    next = styles[styleIndex].hp.value;
    await actor.update({ "system.combatStyles": styles });
  } else {
    const current = Number(actor.system.hp?.value ?? 0);
    next = current - applied;
    await actor.update({ "system.hp.value": next });
  }
  const typeBonusLine = typeBonusValue !== 0
    ? `<p><strong>Type Bonus:</strong> ${typeBonusValue > 0 ? "+" : ""}${typeBonusValue}${actor.system.monsterType ? ` (vs ${escape(actor.system.monsterType)})` : ""}</p>`
    : "";
  // Fired trigger responses (Phase 4, T2): name, kind, effect and remaining
  // uses, so the reactive defense is visible on the damage card.
  const triggerLine = triggerReports.length
    ? `<p><strong>Triggers:</strong> ${triggerReports.map(report => {
        const parts = [report.kind];
        if (report.detail) parts.push(report.detail);
        if (report.usesLeft !== null) parts.push(report.removed ? "consumed" : `${report.usesLeft} use${report.usesLeft === 1 ? "" : "s"} left`);
        return `${escape(report.effectName)} (${parts.map(part => escape(part)).join(" — ")})`;
      }).join("; ")}</p>`
    : "";
  await ChatMessage.create({
    content: `<div class="sw25-chat-card"><h3>Damage Applied to ${escape(actor.name)}</h3><p><strong>Damage Applied:</strong> ${applied}</p>${typeBonusLine}${vulnerability.applications.length ? `<p><strong>Vulnerability:</strong> ${vulnerability.bonus >= 0 ? `+${vulnerability.bonus}` : vulnerability.bonus} (${vulnerability.applications.map(application => `${escape(application.label)} — ${escape(application.effectName)}`).join(", ")})</p><p><strong>Damage before Defense:</strong> ${adjustedRaw}</p>` : ""}${triggerLine}</div>`
  });
  if (!fromTrigger && actor.type === "character" && damageType === "physical" && applied > 0
    && element === "curse" && magicalWeapon === true
    && recoverHpFromDamageDealt === true && typeof attackerActorUuid === "string"
    && actor.uuid !== attackerActorUuid
    && /^[A-Za-z0-9_-]{1,128}$/.test(String(damageApplicationId ?? ""))) {
    const attacker = typeof fromUuid === "function" ? await fromUuid(attackerActorUuid) : null;
    if (attacker?.type === "character" && Array.isArray(recoveryEffectIds)) {
      for (const effectId of recoveryEffectIds) {
        if (typeof effectId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(effectId)) continue;
        const { requestSw25EffectOperation } = await import("../effects/effect-relay.mjs");
        await requestSw25EffectOperation("recover-damage", {
          actorUuid: attacker.uuid ?? attackerActorUuid,
          effectId,
          applicationId: String(damageApplicationId),
          amount: applied
        });
      }
    }
  }
  return { applied, next, triggers: triggerReports };
}

// ── MP path (Phase 3, M01/M02/M03) ──────────────────────────────────────────
//
// The MP resource runs alongside the HP path. Rule basis (PDF-verified
// 2026-12-09, printed page = PDF page): CR I p. 158 — "A character's MP can
// be reduced to zero, but not lower", so MP damage CLAMPS AT ZERO for
// characters and monster sections alike (HP damage may go below zero for the
// death rules; MP has no such rule). Monster combat-style sections carry
// per-section `mp {value, max}` (monster-parser.mjs, printed combat-table
// column 7). MP healing mirrors the HP application rules: characters clamp
// to the effective maximum with the overheal guard, monster sections receive
// the full amount. MP damage has no Defense and no damage-vulnerability
// stage: CR I pp. 134-136 govern HP damage classification; MP loss is not
// typed damage. (Interpretation, Phase 3 ledger: p. 158 says "a character's
// MP"; the same resource rule is applied to monster sections, which spend MP
// for their own spellcasting.)

function monsterMpSection(actor, combatStyleId) {
  const styles = Array.isArray(actor.system.combatStyles) ? actor.system.combatStyles : [];
  const monsterStyle = combatStyleId ? styles.find(s => s.id === combatStyleId) : styles[0];
  if (!monsterStyle) throw new Error(`${actor.name} has no combat-statistics row to receive MP changes.`);
  const sectionLabel = monsterSectionLabel(monsterStyle);
  const current = numericCombatValue(monsterStyle.mp?.value);
  if (current === null) {
    throw new Error(`${actor.name} — ${sectionLabel} has non-numeric MP "${monsterStyle.mp?.value ?? ""}"; the MP change was not applied.`);
  }
  return { monsterStyle, sectionLabel, current };
}

async function updateMonsterSectionMp(actor, sectionId, next) {
  const styles = foundry.utils.deepClone(Array.isArray(actor.system.combatStyles) ? actor.system.combatStyles : []);
  const styleIndex = styles.findIndex(s => s.id === sectionId);
  if (styleIndex === -1) throw new Error(`${actor.name} has no combat-statistics row to receive MP changes.`);
  styles[styleIndex].mp.value = next;
  await actor.update({ "system.combatStyles": styles });
}

/**
 * MP recovery executed by the damage-time trigger consumer (Phase 4, T2:
 * Absorb Magic, CR II p. 132 — "recover MP equal to the damage received").
 * Mirrors the applyMpHealing resource rules WITHOUT its chat card: the fired
 * trigger is reported on the damage card instead. Characters clamp to the
 * effective maximum with the overheal guard; monster sections receive the
 * full amount (HP-section precedent).
 * @param {object} actor - Resolved base actor.
 * @param {number|string} amount - Recovery amount.
 * @param {string|null} combatStyleId - Monster section selector (defaults to
 *   the first section, like the damage path).
 * @returns {Promise<number>} The MP actually recovered.
 */
async function applyTriggerMpRecovery(actor, amount, combatStyleId) {
  const recovered = Math.max(0, Math.ceil(Number(amount) || 0));
  if (recovered === 0) return 0;
  if (actor.type === "character") {
    const current = characterResourceValue(actor, "mp");
    const maximum = Math.max(0, sw25EffectiveResourceMaximum(actor, "mp"));
    const next = maximum > 0 ? Math.max(current, Math.min(maximum, current + recovered)) : current + recovered;
    await updateCharacterResourceValue(actor, "mp", next);
    return next - current;
  }
  if (actor.type === "monster") {
    const { monsterStyle, current } = monsterMpSection(actor, combatStyleId);
    await updateMonsterSectionMp(actor, monsterStyle.id, current + recovered);
    return recovered;
  }
  return 0;
}

/**
 * Apply MP damage to a character or a monster combat-style section. The
 * result clamps at zero (CR I p. 158); overflow beyond the available MP is
 * not tracked, exactly like the clamp semantics of the printed rule.
 * @param {object} input
 * @param {Actor} input.actor
 * @param {number|string} input.total
 * @param {string|null} [input.combatStyleId] - Monster section selector
 *   (characters ignore it); defaults to the first section.
 * @returns {Promise<{applied:number, next:number, sectionLabel?:string}>}
 */
export async function applyMpDamage({ actor: rawActor, total, combatStyleId = null }) {
  const actor = resolveSw25BaseActor(rawActor);
  const damageTotal = numericCombatValue(total);
  if (damageTotal === null) throw new Error(`${actor.name} has an invalid MP damage total; MP damage was not applied.`);
  const loss = Math.max(0, Math.ceil(damageTotal));
  if (actor.type === "character") {
    const current = characterResourceValue(actor, "mp");
    const next = Math.max(0, current - loss);
    const applied = current - next;
    await updateCharacterResourceValue(actor, "mp", next);
    await ChatMessage.create({
      content: `<div class="sw25-chat-card"><h3>MP Damage Applied to ${escape(actor.name)}</h3><p><strong>MP Damage Applied:</strong> ${applied}</p><p><strong>MP after:</strong> ${next}</p></div>`
    });
    return { applied, next };
  }
  if (actor.type === "monster") {
    const { monsterStyle, sectionLabel, current } = monsterMpSection(actor, combatStyleId);
    const next = Math.max(0, current - loss);
    const applied = current - next;
    await updateMonsterSectionMp(actor, monsterStyle.id, next);
    await ChatMessage.create({
      content: `<div class="sw25-chat-card"><h3>MP Damage Applied to ${escape(actor.name)}</h3><p><strong>MP Damage Applied:</strong> ${applied}</p><p><strong>Section:</strong> ${escape(sectionLabel)}</p><p><strong>MP after:</strong> ${next}</p></div>`
    });
    return { applied, next, sectionLabel };
  }
  throw new Error(`${actor.name} has no MP to damage.`);
}

/**
 * Apply MP healing to a character or a monster combat-style section.
 * Characters clamp to the effective MP maximum with the overheal guard
 * (a current value above the maximum recovers nothing and is conserved);
 * monster sections receive the full amount (HP-section precedent).
 * @param {object} input
 * @param {Actor} input.actor
 * @param {number|string} input.amount
 * @param {string|null} [input.combatStyleId] - Monster section selector
 *   (characters ignore it); defaults to the first section.
 * @returns {Promise<{recovered:number, next?:number, maximum?:number, sectionLabel?:string}>}
 */
export async function applyMpHealing({ actor: rawActor, amount, combatStyleId = null }) {
  const actor = resolveSw25BaseActor(rawActor);
  const healing = Math.max(0, Math.ceil(Number(amount) || 0));
  if (actor.type === "character") {
    const current = characterResourceValue(actor, "mp");
    const maximum = Math.max(0, sw25EffectiveResourceMaximum(actor, "mp"));
    const next = maximum > 0 ? Math.max(current, Math.min(maximum, current + healing)) : current + healing;
    const recovered = next - current;
    await updateCharacterResourceValue(actor, "mp", next);
    await ChatMessage.create({
      content: `<div class="sw25-chat-card sw25-spell-healing-result"><h3>${escape(actor.name)} Recovers</h3><p><strong>Applied healing:</strong> ${healing}</p><p><strong>Effective maximum:</strong> ${maximum > 0 ? maximum : "—"}</p><p><strong>MP after:</strong> ${next}${maximum > 0 ? `/${maximum}` : ""}</p><p><strong>Recovered:</strong> ${recovered} MP</p></div>`
    });
    return { recovered, next, maximum };
  }
  if (actor.type === "monster") {
    const { monsterStyle, sectionLabel, current } = monsterMpSection(actor, combatStyleId);
    const next = current + healing;
    await updateMonsterSectionMp(actor, monsterStyle.id, next);
    await ChatMessage.create({
      content: `<div class="sw25-chat-card sw25-spell-healing-result"><h3>${escape(actor.name)} Recovers</h3><p><strong>Applied healing:</strong> ${healing}</p><p><strong>Section:</strong> ${escape(sectionLabel)}</p><p><strong>Recovered:</strong> ${healing} MP</p></div>`
    });
    return { recovered: healing, sectionLabel };
  }
  throw new Error(`${actor.name} has no MP to recover.`);
}

// The incoming-damage context travels from the emitter's chat button to the
// single damage-application entry point. `null` means "not identified": a
// configured vulnerability that requires an element/source will not match,
// which is the intended conservative behaviour.
function damageContextFromButton(button) {
  // Phase 3 (M01 bonusVsType): the spell's type bonus rides the button and is
  // resolved against the TARGET's monsterType inside applyDamage.
  const bonusTypes = String(button.dataset.bonusVsTypes ?? "").split(",").map(type => type.trim()).filter(Boolean);
  const bonusValue = Number(button.dataset.bonusVsValue);
  const typeBonus = bonusTypes.length && Number.isFinite(bonusValue)
    ? { types: bonusTypes, value: bonusValue, onResist: button.dataset.bonusVsOnResist !== "false" }
    : null;
  return {
    element: button.dataset.damageElement ?? null,
    ...(button.dataset.magicalWeapon === "true" ? { magicalWeapon: true } : {}),
    sourceUuid: button.dataset.damageSourceUuid ?? null,
    sourceUrl: button.dataset.damageSourceUrl ?? null,
    spellEffectType: button.dataset.spellEffectType ?? null,
    attackerActorUuid: button.dataset.attackerActorUuid ?? null,
    recoverHpFromDamageDealt: button.dataset.recoverHpFromDamageDealt === "true",
    recoveryEffectIds: String(button.dataset.recoveryEffectIds ?? "").split(",").filter(Boolean),
    damageApplicationId: button.dataset.damageApplicationId ?? null,
    typeBonus
  };
}

/**
 * Incoming-damage context of a damaging Item (spell, weapon, feat).
 *
 * The element is the item's own stored damage attribute
 * (`system.damageType.attribute`) — the classification model the project
 * already uses — and is never guessed from the item name. Weapons carry no
 * attribute field, so a weapon attack naturally travels without an element if
 * its data does not declare one.
 *
 * The source identity is the item UUID plus the item's preserved
 * `system.sourceUrl` (the stable wiki identity used by the import/refresh
 * workflow). Both are optional: when the emitter cannot identify the source
 * reliably, the attributes are omitted.
 *
 * @param {Item|null} item - Damaging item.
 * @returns {{element: string|null, sourceUuid: string|null, sourceUrl: string|null}}
 */
export function incomingDamageContext(item) {
  const attribute = item?.system?.damageType?.attribute;
  const sourceUrl = item?.system?.sourceUrl;
  return {
    element: typeof attribute === "string" && attribute.trim() !== "" ? attribute.trim() : null,
    sourceUuid: typeof item?.uuid === "string" && item.uuid !== "" ? item.uuid : null,
    sourceUrl: typeof sourceUrl === "string" && sourceUrl.trim() !== "" ? sourceUrl.trim() : null,
    spellEffectType: item?.type === "spell" && typeof item?.system?.effectType === "string"
      ? item.system.effectType.trim() || null
      : null,
    // Phase 3 (M01 bonusVsType): only spell items resolve their reviewed M01
    // binding — a weapon or feat that happens to share a spell's name never
    // picks up its rider.
    typeBonus: item?.type === "spell" ? sw25SpellDamageTypeBonus(item?.name) : null
  };
}

async function requestDamage(button) {
  let actor = null;
  const targetUuid = button.dataset.actorId ?? null;
  if (targetUuid) {
    actor = game.actors.get(targetUuid) ?? (await fromUuid(targetUuid)) ?? null;
  }
  if (!actor) {
    const candidates = [...(canvas?.tokens?.placeables ?? [])]
      .map(token => ({ token, actor: sw25ActorFromToken(token) }))
      .filter(entry => entry.actor && entry.actor.type !== "fellow");
    if (!candidates.length) return ui.notifications.warn("No valid damage targets are available.");
    // The picker transports the BASE Actor uuid (Actor.<id>): unlinked tokens
    // never appear as Scene.x.Token.y.Actor.z here.
    const options = candidates.map(({ token, actor }) =>
      `<label class="checkbox"><input type="checkbox" name="target" value="${escape(actor.uuid)}"> ${escape(token.name)}</label>`
    ).join("");
    const selectedUuids = await new Promise(resolve => new Dialog({
      title:"Select Damage Target",
      content:`<form><div class="form-group"><label>Select one or more targets</label><div class="form-fields">${options}</div></div></form>`,
      buttons:{
        apply:{ label:"Apply Damage", callback:html => resolve(html.find('[name="target"]:checked').map((_, input) => input.value).get()) },
        cancel:{ label:"Cancel", callback:() => resolve([]) }
      },
      default:"apply",
      close:() => resolve([])
    }).render(true));
    if (!selectedUuids?.length) return;
    const payloadBase = {
      action:"apply-damage",
      total:Number(button.dataset.damage ?? 0),
      damageType:button.dataset.damageType === "magical" ? "magical" : "physical",
      factor:Number(button.dataset.damageFactor) === 0.5 ? 0.5 : 1,
      combatStyleId: button.dataset.combatStyleId ?? null,
      ...damageContextFromButton(button)
    };
    for (const uuid of selectedUuids) {
      const selectedActor = await fromUuid(uuid);
      if (selectedActor) await applyDamageToSelectedActor(selectedActor, payloadBase);
    }
    return;
  }
  if (!actor) return ui.notifications.warn("The selected damage target could not be found.");
  if (actor.type === "fellow") return ui.notifications.info("Fellows are immune to damage.");
  const payload = {
    action:"apply-damage",
    actorUuid:actor.uuid,
    total:Number(button.dataset.damage ?? 0),
    damageType:button.dataset.damageType === "magical" ? "magical" : "physical",
    factor:Number(button.dataset.damageFactor) === 0.5 ? 0.5 : 1,
    combatStyleId: button.dataset.combatStyleId ?? null,
    ...damageContextFromButton(button)
  };
  await applyDamageToSelectedActor(actor, payload);
}

async function applyDamageToSelectedActor(actor, payload) {
  if (actor.type === "fellow") return ui.notifications.info("Fellows are immune to damage.");
  if (actor.type === "monster" && !payload.combatStyleId && (actor.system.combatStyles?.length ?? 0) > 1) {
    const styles = actor.system.combatStyles;
    const options = styles.map((style, index) =>
      `<option value="${escape(style.id)}">${escape(monsterSectionLabel(style, index))}</option>`
    ).join("");
    const styleId = await new Promise(resolve => new Dialog({
      title:`Select Damage Section — ${escape(actor.name)}`,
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
      // Immediate damage only: the persistent Instant/X components were
      // already created at CAST time (rules/spell-cast.mjs); applying damage
      // never re-processes the cast nor duplicates anything.
      await applyDamage({ actor, total:payload.total, damageType:payload.damageType, factor:payload.factor, combatStyleId: payload.combatStyleId, element: payload.element ?? null, sourceUuid: payload.sourceUuid ?? null, sourceUrl: payload.sourceUrl ?? null, spellEffectType: payload.spellEffectType ?? null, typeBonus: payload.typeBonus ?? null, magicalWeapon: payload.magicalWeapon === true, attackerActorUuid: payload.attackerActorUuid ?? null, recoverHpFromDamageDealt: payload.recoverHpFromDamageDealt === true, recoveryEffectIds: payload.recoveryEffectIds ?? [], damageApplicationId: payload.damageApplicationId ?? null });
    }
    catch (error) { return ui.notifications.error(error.message || "Could not apply damage."); }
    return;
  }
  if (!game.users.activeGM) return ui.notifications.error("An active GM is required to apply damage to that target.");
  game.socket.emit(SOCKET, payload);
  ui.notifications.info(`Damage sent to the GM for ${actor.name}.`);
}

export function initializeDamageApplication() {
  Hooks.on("renderChatMessageHTML", (_message, html) => {
    html.querySelectorAll("[data-sw25-chat-action='apply-damage']").forEach(button => {
      button.addEventListener("click", event => {
        event.preventDefault();
        return requestDamage(event.currentTarget);
      });
    });
  });
  game.socket.on(SOCKET, async payload => {
    if (payload?.action !== "apply-damage" || !game.user.isGM) return;
    const actor = await fromUuid(payload.actorUuid);
    if (!actor) return ui.notifications.warn("The damage target could not be found.");
    try {
      await applyDamage({ actor, total:payload.total, damageType:payload.damageType, factor:payload.factor, combatStyleId: payload.combatStyleId, element: payload.element ?? null, sourceUuid: payload.sourceUuid ?? null, sourceUrl: payload.sourceUrl ?? null, spellEffectType: payload.spellEffectType ?? null, typeBonus: payload.typeBonus ?? null, magicalWeapon: payload.magicalWeapon === true, attackerActorUuid: payload.attackerActorUuid ?? null, recoverHpFromDamageDealt: payload.recoverHpFromDamageDealt === true, recoveryEffectIds: payload.recoveryEffectIds ?? [], damageApplicationId: payload.damageApplicationId ?? null });
    }
    catch (error) { ui.notifications.error(error.message || "Could not apply damage."); }
  });
}
