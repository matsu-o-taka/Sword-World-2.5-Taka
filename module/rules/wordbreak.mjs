// Sword World 2.5 - production Wordbreak feat flow (CR I p.264).
//
// This is the feat entry point, not a second cancellation engine. Eligibility,
// comparison, identity grouping and persistence all come from
// effects/effect-cancellation.mjs and EffectService.
//
// Range is NOT enforced here: Wordbreak requires exactly one declared target,
// and the table resolves positioning. Grid distance must not reject a valid
// declaration (user directive; the printed Touch range is advisory).

import {
  collectCancellationCandidates,
  effectRecordedSuccessValue,
  resolveCancellationAttempt
} from "../effects/effect-cancellation.mjs";
import { requestSw25EffectOperation } from "../effects/effect-relay.mjs";
import { effectInstantX } from "./spell-effects.mjs";
import { spellDamageMagicPower } from "./spell-damage.mjs";
import { isCriticalFailure, isNaturalDouble } from "./critical-failure.mjs";
import { sw25ActorFromToken } from "./actor-identity.mjs";
const escape = value => foundry.utils.escapeHTML(String(value ?? "")).replace(/\n/g, "<br>");

export function wordbreakTargetActors(targets = []) {
  // Unlinked tokens resolve to their base Actor: cancellation candidates are
  // always persistent world Actors, never synthetic token views.
  const unique = new Map();
  for (const token of targets ?? []) {
    const actor = sw25ActorFromToken(token);
    if (!actor) continue;
    const key = actor.uuid ?? actor.id;
    if (!unique.has(key)) unique.set(key, { token, actor });
  }
  return [...unique.values()];
}

/**
 * Resolve the Wordbreak target actor from the selected tokens.
 *
 * Wordbreak requires exactly one declared target so the player names the
 * effect to cancel. Distance/range is deliberately NOT validated here: grid
 * measurement must not reject an otherwise valid declaration.
 *
 * @param {{targets?: Iterable<object>}} [input]
 * @returns {{ok: boolean, code: string|null, entries: Array}}
 */
export function resolveWordbreakTarget({ targets } = {}) {
  const targetEntries = wordbreakTargetActors(targets);
  if (targetEntries.length !== 1) {
    return { ok: false, code: targetEntries.length ? "multiple-targets" : "no-target", entries: targetEntries };
  }
  return { ok: true, code: null, entries: targetEntries };
}

/**
 * The class whose Magic Power Wordbreak uses: the Actor's configured magic
 * class when it exists, otherwise the first class identified as a caster.
 * Returns null when the Actor has no caster class; callers must not invent one.
 * @param {Actor} actor
 * @returns {Item|null}
 */
export function resolveWordbreakCastingClass(actor) {
  const explicitId = String(actor?.system?.combat?.magicClassId ?? "").trim();
  const explicit = explicitId && typeof actor?.items?.get === "function" ? actor.items.get(explicitId) : null;
  if (explicit) return explicit;
  const classes = [...(actor?.items ?? [])].filter(item => item?.type === "class");
  return classes.find(item => /wizard/i.test(String(item.system?.classType ?? "")))
    ?? classes.find(item => /sorcerer|conjurer|priest|fairy tamer|druid|daemonologist|abyss gazer|artificer|bibliomancer/i.test(String(item.name ?? "")))
    ?? null;
}

function candidatesFor(target, includeGmOnly = false) {
  return collectCancellationCandidates(
    target,
    "wordbreak",
    effectInstantX,
    { includeGmOnly }
  ).filter(candidate => candidate.eligibility.eligible)
    .map(candidate => ({ ...candidate, target }));
}

async function defaultDeclare({ candidates }) {
  const DialogV2 = foundry?.applications?.api?.DialogV2;
  if (typeof DialogV2?.wait !== "function") return { selection: null };
  const buttons = candidates.map((candidate, index) => ({
    action: `effect-${index}`,
    label: `${escape(candidate.effect.name ?? candidate.effect.system?.family ?? "Effect")}`
  }));
  buttons.push({ action: "none", label: "Do not cancel any effect" });
  const answer = await DialogV2.wait({
    window: { title: "Wordbreak" },
    modal: true,
    content: "<p>Declare the effect to cancel before making the Wordbreak check. Passive Success Values are not shown.</p>",
    buttons
  });
  if (answer === "none") return { selection: null };
  const index = typeof answer === "string" && answer.startsWith("effect-")
    ? Number.parseInt(answer.slice(7), 10) : -1;
  const candidate = candidates[index];
  return candidate
    ? { selection: { actorUuid: candidate.target?.uuid ?? null, effectId: candidate.effect?.id ?? null } }
    : { cancelled: true };
}

async function defaultRoll({ magicPower }) {
  const roll = await new Roll(`2d6 + ${Number(magicPower)}`).evaluate();
  return { roll, automaticSuccess: isNaturalDouble(roll, 6), automaticFailure: isCriticalFailure(roll) };
}

function resultLine(target, effectName, text, fields = {}) {
  return {
    target,
    cancellation: true,
    cancellationMechanism: "wordbreak",
    cancellationEligible: fields.eligible === true,
    countsForOutcome: fields.countsForOutcome === true,
    selected: fields.selected === true,
    cancelled: fields.cancelled === true,
    resisted: fields.resisted === true,
    automaticFailure: fields.automaticFailure === true,
    automaticSuccess: fields.automaticSuccess === true,
    summary: `<strong>${escape(target?.name ?? "Wordbreak")}:</strong> ${escape(effectName)} — ${text}`
  };
}

function chatFeedback(actor, results, magicPower, successValue = null) {
  const content = `<div class="sw25-chat-card wordbreak-card"><h3>Wordbreak</h3><p><strong>Magic Power:</strong> ${escape(magicPower)}${successValue === null ? "" : ` · <strong>SV:</strong> ${escape(successValue)}`}</p>${results.map(result => `<p>${result.summary}</p>`).join("")}</div>`;
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content
  });
}

/**
 * Complete production Wordbreak activation. The caller supplies the actual
 * selected canvas tokens from the character feat workflow.
 */
export async function activateWordbreak({
  actor,
  targets = [],
  castingClass = null,
  dialogs = {},
  effectOperation = requestSw25EffectOperation,
  sendChat = chatFeedback
} = {}) {
  const resolution = resolveWordbreakTarget({ targets });
  if (!resolution.ok && resolution.code === "no-target") {
    // Always-cast principle (2026-12-07, user decision): an activation is
    // never blocked by a missing target. The check is still rolled and
    // reported — Magic Power and Success Value only, NO verdict lines, no
    // declaration and no cancellation request; the GM manages the outcome.
    // Wordbreak has no MP cost to deduct.
    const noTargetCasting = castingClass ?? resolveWordbreakCastingClass(actor);
    const noTargetMagicPower = spellDamageMagicPower(actor, noTargetCasting);
    const noTargetRoll = dialogs.rollCheck
      ? await dialogs.rollCheck({ actor, target: null, magicPower: noTargetMagicPower, candidates: [] })
      : await defaultRoll({ magicPower: noTargetMagicPower });
    const noTargetSuccessValue = Number(noTargetRoll?.successValue
      ?? (Number(noTargetRoll?.roll?.total ?? 0) + (noTargetRoll?.automaticSuccess === true ? 5 : 0)));
    await sendChat(actor, [], noTargetMagicPower, noTargetSuccessValue);
    return { ok: true, code: "no-target", results: [], successValue: noTargetSuccessValue };
  }
  if (!resolution.ok) {
    const results = [resultLine(null, "No valid target", "Wordbreak affects one target at a time.")];
    if (typeof ChatMessage?.create === "function") await sendChat(actor, results, null);
    return { ok: false, code: resolution.code, results };
  }

  const target = resolution.entries[0].actor;
  const includeGmOnly = game?.user?.isGM === true;
  let candidates = candidatesFor(target, includeGmOnly);
  if (!candidates.length) {
    const results = [resultLine(target, "No eligible effect", "no Wordbreak-eligible effect is available on the target.")];
    if (typeof ChatMessage?.create === "function") await sendChat(actor, results, null);
    return { ok: false, code: "no-eligible-effect", results };
  }

  const declare = dialogs.declareEffect || defaultDeclare;
  const declaration = await declare({ candidates, target });
  if (declaration?.cancelled === true) return { ok: false, code: "cancelled", results: [] };
  const selected = declaration?.selection;
  if (!selected) return { ok: false, code: "no-declaration", results: [] };

  const casting = castingClass ?? resolveWordbreakCastingClass(actor);
  const rollResult = dialogs.rollCheck
    ? await dialogs.rollCheck({ actor, target, magicPower: spellDamageMagicPower(actor, casting), candidates })
    : await defaultRoll({ magicPower: spellDamageMagicPower(actor, casting) });
  const magicPower = spellDamageMagicPower(actor, casting);
  const automaticFailure = rollResult?.automaticFailure === true;
  const automaticSuccess = rollResult?.automaticSuccess === true;
  const successValue = Number(rollResult?.successValue ?? (
    Number(rollResult?.roll?.total ?? 0) + (automaticSuccess ? 5 : 0)
  ));
  if (automaticFailure) {
    const results = [resultLine(target, "Declared effect", "the Wordbreak check was an automatic failure; nothing was removed.", { automaticFailure: true, selected: true })];
    await sendChat(actor, results, magicPower, successValue);
    return { ok: true, code: "automatic-failure", results, successValue };
  }

  // Revalidate target, visibility, eligibility and effect identity.
  const currentTargets = game?.user?.targets
    ? [...game.user.targets]
    : targets;
  const freshResolution = resolveWordbreakTarget({ targets: currentTargets });
  const freshTarget = freshResolution.ok ? freshResolution.entries[0].actor : null;
  candidates = freshTarget ? candidatesFor(freshTarget, includeGmOnly) : [];
  const chosen = freshTarget && freshTarget.uuid === selected.actorUuid
    ? candidates.find(candidate => candidate.effect.id === selected.effectId)
    : null;
  if (!chosen) {
    const results = [resultLine(freshTarget ?? target, "Declared effect", "the declared effect is no longer a valid target. Nothing was removed.", { selected: true })];
    await sendChat(actor, results, magicPower, successValue);
    return { ok: true, code: "stale-selection", results, successValue };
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
      mechanism: "wordbreak",
      attemptSuccessValue: successValue,
      system: chosen.effect.system,
      automaticSuccess,
      instantX: effectInstantX(chosen.effect)
    });
    if (!attempt.cancelled) {
      const results = [resultLine(freshTarget, chosen.effect.name, attempt.reason, { eligible: true, selected: true, resisted: true, automaticSuccess })];
      await sendChat(actor, results, magicPower, successValue);
      return { ok: true, code: "resisted", results, successValue };
    }
  }

  // Persist through the relay's `cancel` operation: the GM revalidates the
  // persisted effect, repeats the comparison (recovering an unrecorded SV
  // itself, CR I p. 167) and owns the write. The ack is the authoritative
  // outcome.
  const outcome = await effectOperation("cancel", {
    actorUuid: freshTarget.uuid,
    effectId: chosen.effect.id,
    casterUuid: actor?.uuid ?? null,
    mechanism: "wordbreak",
    attemptSuccessValue: successValue,
    automaticSuccess
  });
  let cancelled = false;
  let removalText = "";
  let outcomeText;
  if (outcome?.ok === true && outcome.code === "cancelled") {
    cancelled = true;
    outcomeText = typeof outcome.reason === "string" && outcome.reason ? outcome.reason : (attempt?.reason ?? "the effect is cancelled.");
  } else if (outcome?.ok === true && outcome.code === "resisted") {
    outcomeText = typeof outcome.reason === "string" && outcome.reason ? outcome.reason : "the effect was not cancelled.";
  } else if (outcome?.ok === false && outcome.code === "missing-success-value") {
    outcomeText = "its original Success Value is not recorded; the GM must determine it (CR I p. 167). Nothing was removed.";
  } else {
    outcomeText = "The cancellation check succeeded, but authoritative effect removal did not complete.";
    removalText = ` Removal failed for ${Number(outcome?.failedCount ?? 1)} representation(s).`;
  }
  const results = [resultLine(
    freshTarget,
    chosen.effect.name,
    `${outcomeText}${removalText}`,
    { eligible: true, selected: true, cancelled, resisted: !cancelled, automaticSuccess }
  )];
  await sendChat(actor, results, magicPower, successValue);
  const code = cancelled ? "cancelled"
    : outcome?.ok === false && outcome.code === "missing-success-value" ? "missing-success-value"
      : "resisted";
  return { ok: true, code, results, successValue };
}
