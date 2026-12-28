// Sword World 2.5 - pre-cost spell options engine (Phase 11a, M25).
//
// ONE seam between the cast flow and every cost-affecting rule: what the
// caster declares BEFORE any MP is deducted. The binding reader mirrors the
// removal reader's discipline (rule-validated, non-provisional rows only) and
// the per-kind resolution turns the promoted M25 params into an exact cost.
//
// Printed anchors (verified against the PDFs):
//   - Mako stones: CR I p. 158 (declared draw, one stone per cast).
//   - Summon Fairy family sacrifice: CR II pp. 161-162 (R = 5),
//     CR III p. 162 (Fairy Lord, R = 10).
//   - Fist of God modes: CR II p. 141 (Minor 8 / Major 10 / Ancient 12).
//   - Transfer Mana: CR I p. 235 (declare 0-20; cost 1 + amount; MP Save
//     cannot reduce this spell).
//   - Nature's Reprisal: ML p. 26 (14 MP → Neg, 21 MP → Temporary).
//   - Avoid/Mitigate Fairy, Multiple Actor/Crash Bear: cost derives from the
//     target's level; [MP Save] applies to the computed base (ML p. 23).
//   - Promise Circle: CR III p. 149 (the target's own MP must be used —
//     mako stones cannot pay it).

import { bindingsForSpell } from "./spell-mechanics-catalog.mjs";
import {
  sw25MakoStonesOf,
  hasUsableMakoStone,
  sw25SummonFairyMakoPayment,
  sw25GeneralMakoPayment,
  sw25SpendMakoStone
} from "./mako-stones.mjs";
import { characterResourceValue } from "./resources.mjs";
import { applyMpHealing } from "../combat/damage-application.mjs";
import {
  sw25SpellGrantBinding,
  sw25AvailableGrantOptions,
  sw25GraceOptionsForTarget,
  sw25GrantInstanceName,
  sw25TemporaryGrantById,
  sw25NormalizeGrantName,
  sw25ValidateGrantDeclaration,
  sw25M26PrerequisiteNote
} from "./temporary-grants.mjs";
// Function-level import: the cast flow (spell-cast.mjs) imports this module in
// turn; ESM resolves the cycle through the hoisted function declarations.
import { deductCastMP } from "./spell-cast.mjs";

const SW25_COST_FLOW_SOCKET = "system.sw25-taka";
let spellCostFlowsInitialized = false;

/**
 * Credit Transfer Mana's declared amount to an actor. Owners write through
 * the shared MP-healing service; non-owners ask the active GM over the system
 * socket, keeping the same document-ownership boundary as spell healing.
 * @param {{actor: object, amount: number}} input
 * @returns {Promise<boolean>}
 */
export async function requestTransferManaCredit({ actor, amount } = {}) {
  const credit = Math.max(0, Math.ceil(Number(amount) || 0));
  if (!actor || !credit) return false;
  if (actor.isOwner) {
    await applyMpHealing({ actor, amount: credit });
    return true;
  }
  if (!game?.users?.activeGM) {
    ui.notifications.error("An active GM is required to credit Transfer Mana to that target.");
    return false;
  }
  await game.socket.emit(SW25_COST_FLOW_SOCKET, {
    action: "apply-transfer-mana-credit",
    actorUuid: actor.uuid,
    amount: credit
  });
  return true;
}

/** Register the GM-only Transfer Mana MP-credit socket handler. */
export function initializeSpellCostFlows() {
  if (spellCostFlowsInitialized) return;
  if (typeof game?.socket?.on !== "function") return;
  spellCostFlowsInitialized = true;
  game.socket.on(SW25_COST_FLOW_SOCKET, async payload => {
    if (payload?.action !== "apply-transfer-mana-credit" || !game.user?.isGM) return;
    const actorUuid = typeof payload.actorUuid === "string" ? payload.actorUuid.trim() : "";
    const amount = Math.max(0, Math.ceil(Number(payload.amount) || 0));
    if (!actorUuid || !amount) return;
    let actor = null;
    try { actor = await fromUuid(actorUuid); } catch { actor = null; }
    if (!actor) return ui.notifications.warn("The Transfer Mana target could not be found.");
    try {
      await applyMpHealing({ actor, amount });
    } catch (error) {
      ui.notifications.error(error?.message || "Could not apply the Transfer Mana credit.");
    }
  });
}

// ── Test seam (precedent: spell-removal.mjs) ───────────────────────────────

let costBindingSourceForTests = null;

export function __setSw25CostBindingSourceForTests(source) {
  costBindingSourceForTests = source;
}

export function __resetSw25CostBindingSourceForTests() {
  costBindingSourceForTests = null;
}

function lookupBinding(item) {
  if (typeof costBindingSourceForTests === "function") return costBindingSourceForTests(item);
  return bindingsForSpell(item?.name ?? "");
}

// ── Readers ────────────────────────────────────────────────────────────────

const canonicalSpellName = spell => String(spell?.name ?? "").trim().toLowerCase();

function storedMp(stone) {
  return Math.max(0, Number(stone?.system?.mp?.value) || 0);
}

function baseMpCost(spell) {
  return Math.max(0, Number(spell?.system?.mpCost) || 0);
}

/**
 * The M25 cost contract of a spell Item, derived ONLY from its first
 * rule-validated M25 binding (an `auto` row is inert by discipline).
 * @param {object} spell Spell Item document.
 * @returns {object|null} The binding params, or null.
 */
export function sw25SpellCostBinding(spell) {
  const entry = lookupBinding(spell);
  if (!entry || !Array.isArray(entry.mechanics)) return null;
  const row = entry.mechanics.find(mechanic => mechanic?.id === "M25" && mechanic?.reviewState === "rule-validated");
  if (!row) return null;
  return row.params ?? {};
}

const FAMILY_REQUIREMENT = new Map([
  ["fairy lord", 10],
  ["summon fairy", 5],
  ["summon fairy ii", 5],
  ["summon fairy iii", 5],
  ["summon fairy iv", 5],
  ["summon fairy v", 5],
  ["summon fairy vi", 5],
  ["summon fairy vii", 5]
]);

/**
 * Whether the spell belongs to the Summon Fairy mako family (exact canonical
 * names only — "Summon Fairies" or "Fairy Wish" are NOT the family). This
 * matcher never routes the fairy-declaration flow (entities/summon-fairy.mjs
 * keeps that); it only keys the mako sacrifice economics.
 * @param {object} spell Spell Item document.
 * @returns {{requirement: number}|null}
 */
export function sw25SummonFairyFamilyForSpell(spell) {
  const requirement = FAMILY_REQUIREMENT.get(canonicalSpellName(spell));
  return requirement ? { requirement } : null;
}

/**
 * Whether the cast needs the pre-cost option dialog: a promoted M25 binding
 * whose kind carries a choice (anything but the bare "fixed" kind), the
 * Summon Fairy family, or a plain costed spell the caster could pay from a
 * mako stone. Promise Circle never qualifies (CR III p. 149). Task 8 extends
 * the provider set with the M26 grant bindings.
 * @param {object} spell Spell Item document.
 * @param {object} actor Casting actor.
 * @returns {boolean}
 */
export function sw25SpellHasCostOptions(spell, actor) {
  if (canonicalSpellName(spell) === "promise circle") return false;
  const params = sw25SpellCostBinding(spell);
  if (params && params.kind !== "fixed") return true;
  if (sw25SummonFairyFamilyForSpell(spell)) return true;
  // Phase 11a (M26): a rule-validated grant/ability binding opens the dialog
  // too — the grant choice (and the Magician prerequisite confirmation) is
  // declared before any cost (Task 8). A representation-only ability (Lock
  // On, MA p. 96) carries no choice and never opens one.
  const grantBinding = sw25SpellGrantBinding(spell);
  if (grantBinding
    && ((Array.isArray(grantBinding.grantIds) && grantBinding.grantIds.length > 0)
      || grantBinding.ability === "grace-of-lumiere")) {
    return true;
  }
  return baseMpCost(spell) > 0 && hasUsableMakoStone(actor);
}

// ── Option dialog ──────────────────────────────────────────────────────────

function fistOfGodPiece(params) {
  if (params?.kind !== "mode-dialog" || !Array.isArray(params.modes) || params.modes.length === 0) return "";
  const options = params.modes.map(mode =>
    `<label><input type="radio" name="sw25-cost-mode" value="${mode.id}" ${mode.default ? "checked" : ""}> ${mode.label ?? mode.id} — ${mode.cost} MP</label>`
  ).join("");
  return `<fieldset><legend>Mode</legend>${options}</fieldset>`;
}

function extraPiece(params) {
  if (params?.kind !== "extra") return "";
  const max = Math.max(0, Number(params.extraMax) || 0);
  return `<fieldset><legend>Amount (0-${max})</legend><input type="number" name="sw25-cost-extra" value="0" min="0" max="${max}" step="1"></fieldset>`;
}

function variantPiece(params) {
  if (params?.kind !== "variant" || !Array.isArray(params.variants) || params.variants.length === 0) return "";
  const options = params.variants.map(variant =>
    `<label><input type="radio" name="sw25-cost-variant" value="${variant.id}" ${variant.default ? "checked" : ""}> ${variant.label ?? variant.id} — ${variant.cost} MP</label>`
  ).join("");
  return `<fieldset><legend>Variant</legend>${options}</fieldset>`;
}

function familyPiece(actor, spell, family) {
  if (!family) return "";
  const cost = baseMpCost(spell);
  const candidates = sw25MakoStonesOf(actor).filter(stone => storedMp(stone) >= family.requirement);
  if (candidates.length === 0) return "";
  const options = candidates.map(stone => {
    const payment = sw25SummonFairyMakoPayment({ stored: storedMp(stone), cost, requirement: family.requirement });
    return `<option value="${stone.id}">${stone.name} (stored ${storedMp(stone)} — sacrifice ${payment.sacrifice}, contributes ${payment.contribution}, you pay ${payment.casterMp})</option>`;
  }).join("");
  return `<fieldset><legend>Mako stone (required: holds at least ${family.requirement} MP)</legend><select name="sw25-family-stone">${options}</select></fieldset>`;
}

function generalPiece(actor, spell, opts) {
  if (baseMpCost(spell) <= 0 || opts?.kind === "fixed") return "";
  const candidates = sw25MakoStonesOf(actor).filter(stone => storedMp(stone) > 0);
  if (candidates.length === 0) return "";
  const options = candidates.map(stone =>
    `<option value="${stone.id}">${stone.name} (stored ${storedMp(stone)})</option>`
  ).join("");
  return `<fieldset><legend>Mako stone (optional)</legend><select name="sw25-general-stone"><option value="">None</option>${options}</select><label>Declared MP <input type="number" name="sw25-general-amount" value="0" min="0" step="1"></label></fieldset>`;
}

function mpSavePiece(params, spell) {
  if (params?.mpSaveOnComputedBase !== true) return "";
  const base = baseMpCost(spell);
  return `<fieldset><legend>MP Save adjustment</legend><input type="number" name="sw25-mp-save" value="0" step="1"><span class="notes">computed base: ${base} (positive reduces it, negative increases it)</span></fieldset>`;
}

// ── Grant-choice piece (Phase 11a, M26, Task 8) ────────────────────────────

const escape = value => foundry.utils.escapeHTML(String(value ?? ""));

/**
 * The grant options an M26 binding can still offer THIS cast: wildcards
 * expanded per choice, possessed/unresolvable options removed (grant
 * bindings), or the target's open graces (Grace of Lumiere). Resolved
 * through the shared local-compendium resolver — never a hardcoded pack.
 * @param {{spell: object, targets: object[], actor: object, env: object}} args
 * @returns {Promise<{binding: object, kind: "grant"|"grace",
 *   options: Array<{grantId: string, choice?: string, label: string}>,
 *   unavailableName: string}|null>} null when the spell has no M26 grant
 *   contract.
 */
async function m26GrantChoices({ spell, targets, actor, env }) {
  const binding = sw25SpellGrantBinding(spell);
  if (!binding) return null;
  const target = Array.isArray(targets) && targets.length > 0 ? targets[0] : actor ?? null;
  if (binding.ability === "grace-of-lumiere") {
    const choices = target ? sw25GraceOptionsForTarget(target) : [];
    return {
      binding,
      kind: "grace",
      options: choices.map(choice => ({ grantId: "grace-of-lumiere", choice, label: choice })),
      unavailableName: Array.isArray(binding.choices) && binding.choices.length > 0 ? binding.choices[0] : "the grace"
    };
  }
  const grantIds = Array.isArray(binding.grantIds) ? binding.grantIds : [];
  if (grantIds.length === 0) return null;
  const available = target ? await sw25AvailableGrantOptions({ target, spell, env }) : [];
  return {
    binding,
    kind: "grant",
    options: available.map(entry => ({
      grantId: entry.grant.grantId,
      ...(entry.choice ? { choice: entry.choice } : {}),
      label: sw25GrantInstanceName(entry.grant, entry.choice)
    })),
    unavailableName: sw25TemporaryGrantById(grantIds[0])?.printedName ?? "the feat"
  };
}

function grantPiece(spell, grantChoices) {
  if (!grantChoices) return { html: "", options: null, prerequisiteRequired: false };
  const binding = grantChoices.binding;
  const prerequisiteRequired = binding.prerequisiteNote === true;
  const radios = grantChoices.options.map((option, index) =>
    `<label><input type="radio" name="sw25-cost-grant" value="${index}"> ${escape(option.label)}</label>`
  ).join("");
  const legend = grantChoices.kind === "grace"
    ? "Grace of Lumiere — choose one grace (CR II p. 144)"
    : `${spell?.name ?? "The spell"} — choose one feat to grant for the effect's duration`;
  const abilityNote = binding.ability === "pack-leader-aimed-attack"
    ? '<p class="notes">The Pack Leader [Aimed Attack] ability rides the same effect (ML p. 21).</p>'
    : "";
  const prerequisite = prerequisiteRequired
    ? `<label class="sw25-prerequisite-confirm"><input type="checkbox" name="sw25-prerequisite-ok"> ${escape(sw25M26PrerequisiteNote(spell))}</label>`
    : "";
  return {
    html: `<fieldset><legend>${escape(legend)}</legend>${radios}${abilityNote}${prerequisite}</fieldset>`,
    options: grantChoices.options,
    prerequisiteRequired
  };
}

/**
 * ONE pre-cost dialog per cast, assembled from the applicable pieces in the
 * fixed priority: mode → extra → variant → family stone → general mako →
 * MP Save adjustment (Task 8 appends the grant choice). The flow's
 * `dialogs.declareCastOptions` override replaces the default DialogV2
 * rendering (tests stub it); a cancelled dialog resolves to null.
 * @param {object} args
 * @param {object} args.actor Casting actor.
 * @param {object} args.spell Spell Item document.
 * @param {object|null} args.castingClass Casting class Item (unused by the
 *   default pieces; forwarded to overrides).
 * @param {object[]} args.targets Resolved target list (forwarded).
 * @param {object} [args.dialogs] Flow dialog overrides.
 * @param {object} [args.env] Consumer environment (Task 8 grant resolution).
 * @returns {Promise<{castOptions: object}|null>} null when cancelled.
 */
export async function sw25BuildCastOptionDialog({ actor, spell, castingClass, targets, dialogs, env } = {}, envArg = {}) {
  const override = dialogs?.declareCastOptions;
  if (typeof override === "function") {
    return override({ actor, spell, castingClass, targets, env: env ?? envArg });
  }
  const params = sw25SpellCostBinding(spell);
  const family = sw25SummonFairyFamilyForSpell(spell);
  // Phase 11a (M26, Task 8): the grant-choice piece is resolved BEFORE the
  // empty-content early return — an M26 spell with NO selectable option
  // reports its unavailability instead of silently skipping the dialog (the
  // validator turns the marker into the exact pre-cost block).
  const grantChoices = await m26GrantChoices({ spell, targets, actor, env: env ?? envArg });
  if (grantChoices && grantChoices.options.length === 0) {
    return { castOptions: { grantUnavailable: grantChoices.unavailableName } };
  }
  const grant = grantPiece(spell, grantChoices);
  const content = [
    fistOfGodPiece(params),
    extraPiece(params),
    variantPiece(params),
    familyPiece(actor, spell, family),
    generalPiece(actor, spell, params),
    mpSavePiece(params, spell),
    grant.html
  ].filter(Boolean).join("");
  // Nothing to ask (e.g. a family spell with no qualifying stone — the
  // validator names the missing requirement): no dialog at all.
  if (!content) return { castOptions: {} };
  const DialogV2 = envArg.DialogV2 ?? env?.DialogV2 ?? foundry?.applications?.api?.DialogV2;
  if (typeof DialogV2?.wait !== "function") return null;
  const answer = await DialogV2.wait({
    window: { title: `${spell.name} — Cast options` },
    modal: true,
    content,
    buttons: [
      // The confirm callback resolves `wait` to the form element (the v14
      // DialogV2ButtonCallback contract: `(event, button, dialog)`; the
      // documented example reads the checked inputs through `button.form`).
      // Without a callback `wait` would resolve to the plain action id and
      // every declared value would be lost.
      { action: "confirm", label: "Confirm", default: true, callback: (_event, button) => button?.form ?? null },
      { action: "cancel", label: "Cancel" }
    ]
  });
  if (answer !== "confirm" && (answer === null || typeof answer !== "object")) return null;
  const form = typeof answer === "object" ? (answer.form ?? answer) : null;
  const value = name => {
    const node = form?.querySelector?.(`[name="${name}"]`);
    return node ? node.value : null;
  };
  // The declared grant: the selected radio index maps back onto the offered
  // { grantId, choice } option. Nothing selected → no declaration (the
  // validator blocks with the exact reason instead of guessing a pick).
  const grantValue = value("sw25-cost-grant");
  let declaredGrant = null;
  if (grant.options && grantValue !== null && /^\d+$/.test(grantValue)) {
    const option = grant.options[Number(grantValue)];
    if (option) declaredGrant = { grantId: option.grantId, ...(option.choice ? { choice: option.choice } : {}) };
  }
  const prerequisiteNode = form?.querySelector?.('[name="sw25-prerequisite-ok"]');
  const prerequisiteConfirmed = prerequisiteNode ? prerequisiteNode.checked === true : false;
  // The printed prerequisite (Magician, CR II p. 131): declining cancels the
  // cast with zero side effects — the confirmation is part of the declaration.
  if (grant.prerequisiteRequired && !prerequisiteConfirmed) return null;
  const familyStone = value("sw25-family-stone");
  const generalStone = value("sw25-general-stone");
  return {
    castOptions: {
      mode: value("sw25-cost-mode") ?? null,
      extra: value("sw25-cost-extra") === null ? null : Number(value("sw25-cost-extra")),
      variant: value("sw25-cost-variant") ?? null,
      stoneId: familyStone || null,
      mako: generalStone ? { stoneId: generalStone, amount: Number(value("sw25-general-amount")) || 0 } : null,
      mpSaveAdjustment: Number(value("sw25-mp-save")) || 0,
      ...(declaredGrant ? { grant: declaredGrant } : {}),
      ...(grant.prerequisiteRequired ? { grantPrerequisiteConfirmed: true } : {})
    }
  };
}

// ── Cost resolution ────────────────────────────────────────────────────────

function targetLevelOf(target) {
  const raw = target?.system?.level;
  if (raw === undefined || raw === null || String(raw).trim() === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? Math.max(0, value) : null;
}

const block = reason => ({ ok: false, reason });

// ── M26 grant-block reasons (Phase 11a, Task 8) ────────────────────────────

const unresolvableGrantReason = (spellLabel, name) =>
  `${spellLabel} cannot be cast: ${name} could not be resolved from any accessible source (or is already possessed).`;

/**
 * Why the cast's M26 grant contract blocks the cast BEFORE any cost (null
 * when it does not). Synchronous and registry-only: the dialog offered only
 * resolvable, unpossessed options and stamps `grantUnavailable` when NOTHING
 * was selectable; the declared pick is re-checked against the registry here.
 * @param {{spell: object, actor: object, targets: object[], castOptions: object}} args
 * @returns {string|null}
 */
function sw25M26GrantBlockReason({ spell, actor, targets, castOptions }) {
  const binding = sw25SpellGrantBinding(spell);
  if (!binding) return null;
  const spellLabel = String(spell?.name ?? "The spell");
  // The printed prerequisite (Magician, CR II p. 131): the confirmation is
  // part of the declaration — never parsed, only confirmed.
  if (binding.prerequisiteNote === true && castOptions?.grantPrerequisiteConfirmed !== true) {
    return `${spellLabel} cannot be cast: the printed prerequisite for learning the granted feat was not confirmed.`;
  }
  if (typeof castOptions?.grantUnavailable === "string" && castOptions.grantUnavailable.trim() !== "") {
    return unresolvableGrantReason(spellLabel, castOptions.grantUnavailable);
  }
  if (binding.ability === "grace-of-lumiere") {
    const target = Array.isArray(targets) && targets.length > 0 ? targets[0] : actor ?? null;
    const choice = typeof castOptions?.grant?.choice === "string" ? castOptions.grant.choice : "";
    if (!choice) return `${spellLabel} cannot be cast: choose one of the graces to bestow.`;
    const open = target ? sw25GraceOptionsForTarget(target) : [];
    if (!open.some(option => sw25NormalizeGrantName(option) === sw25NormalizeGrantName(choice))) {
      return unresolvableGrantReason(spellLabel, choice);
    }
    return null;
  }
  const grantIds = Array.isArray(binding.grantIds) ? binding.grantIds : [];
  if (grantIds.length === 0) return null; // representation-only ability (Lock On)
  const declaredId = typeof castOptions?.grant?.grantId === "string" ? castOptions.grant.grantId : "";
  if (!declaredId) return `${spellLabel} cannot be cast: choose one of the listed feats to grant.`;
  if (!grantIds.includes(declaredId)) {
    return `${spellLabel} cannot be cast: the declared grant is not one of the spell's feats.`;
  }
  const declaration = sw25ValidateGrantDeclaration({ grantId: declaredId, choice: castOptions.grant.choice });
  if (!declaration.ok) {
    return `${spellLabel} cannot be cast: the declared grant is not a valid choice (${declaration.code}).`;
  }
  return null;
}

function notEnoughReason(cost, has, mako) {
  return `does not have enough MP (needs ${cost}, has ${has}; mako stone covers ${mako})`;
}

function findStoneById(actor, stoneId) {
  if (!stoneId) return null;
  return sw25MakoStonesOf(actor).find(stone => stone.id === stoneId) ?? null;
}

/**
 * Resolve the declared mode/variant ids into their binding objects so the
 * downstream consumers (resistance override, damage overrides) read the full
 * choice without re-querying the binding. Unknown ids stay as declared.
 * @param {object} spell Spell Item document.
 * @param {object|null} [castOptions] Declared options.
 * @returns {object} The cast options with mode/variant normalized.
 */
export function sw25NormalizeCastOptions(spell, castOptions) {
  const opts = { ...(castOptions ?? {}) };
  const params = sw25SpellCostBinding(spell);
  if (params?.kind === "mode-dialog" && typeof opts.mode === "string") {
    const mode = (params.modes ?? []).find(entry => entry.id === opts.mode);
    if (mode) opts.mode = mode;
  }
  if (params?.kind === "variant" && typeof opts.variant === "string") {
    const variant = (params.variants ?? []).find(entry => entry.id === opts.variant);
    if (variant) opts.variant = variant;
  }
  return opts;
}

/**
 * Resolve the exact cast cost from the declared options and the spell's
 * promoted M25 binding, then check affordability. NO document is written
 * here — settlement (sw25SettleCastCost) performs the writes.
 * @param {object} args
 * @param {object} args.actor Casting actor.
 * @param {object} args.spell Spell Item document.
 * @param {object|null} [args.castingClass] Casting class Item (unused).
 * @param {object[]} [args.targets] Resolved target list.
 * @param {object} [args.castOptions] Declared options from the dialog.
 * @returns {{ok: true, cost: number, mako: number, casterMp: number,
 *   stoneId: string|null, stoneName: string|null,
 *   sacrifice?: number}|{ok: false, reason: string}}
 */
export function sw25ValidateCastCost({ actor, spell, castingClass, targets = [], castOptions } = {}) {
  const opts = sw25NormalizeCastOptions(spell, castOptions);
  // Phase 11a (M26, Task 8): the grant contract blocks BEFORE any cost —
  // 0 MP, stone untouched, no card.
  const grantBlock = sw25M26GrantBlockReason({ spell, actor, targets, castOptions: opts });
  if (grantBlock) return block(grantBlock);
  const family = sw25SummonFairyFamilyForSpell(spell);
  if (family) {
    const stone = findStoneById(actor, opts.stoneId);
    if (!stone || storedMp(stone) < family.requirement) {
      return block(`requires a mako stone holding at least ${family.requirement} MP`);
    }
    const cost = baseMpCost(spell);
    const payment = sw25SummonFairyMakoPayment({ stored: storedMp(stone), cost, requirement: family.requirement });
    const has = characterResourceValue(actor, "mp");
    if (has + payment.contribution < cost) return block(notEnoughReason(cost, has, payment.contribution));
    return {
      ok: true,
      cost,
      mako: payment.contribution,
      casterMp: payment.casterMp,
      stoneId: stone.id,
      stoneName: stone.name,
      sacrifice: payment.sacrifice
    };
  }

  const params = sw25SpellCostBinding(spell);
  let cost;
  if (params?.kind === "mode-dialog") {
    const mode = (params.modes ?? []).find(entry => entry.id === (opts.mode?.id ?? opts.mode));
    if (!mode) return block("choose a mode");
    cost = Math.max(0, Number(mode.cost) || 0);
  } else if (params?.kind === "extra") {
    const max = Math.max(0, Number(params.extraMax) || 0);
    const extra = Math.max(0, Math.min(Number(opts.extra) || 0, max));
    cost = Math.max(0, Number(params.base) || 0) + extra;
  } else if (params?.kind === "variant") {
    const variant = (params.variants ?? []).find(entry => entry.id === (opts.variant?.id ?? opts.variant));
    if (!variant) return block("choose a variant");
    cost = Math.max(0, Number(variant.cost) || 0);
  } else if (params?.kind === "target-level") {
    const levels = (Array.isArray(targets) ? targets : []).map(targetLevelOf);
    if (levels.length === 0 || levels.some(level => level === null)) return block("target has no usable level");
    cost = params.sumWithTargetsMetamagic ? levels.reduce((sum, level) => sum + level, 0) : levels[0];
  } else if (params?.kind === "base-plus-target-level") {
    const level = targetLevelOf(targets?.[0]);
    if (level === null) return block("target has no usable level");
    const adjustment = Number(opts.mpSaveAdjustment) || 0;
    cost = Math.max(0, (Math.max(0, Number(params.base) || 0)) + level - adjustment);
  } else {
    // "fixed" and binding-less spells charge their own printed base cost.
    cost = baseMpCost(spell);
  }

  // General mako draw (never the family path): declared amount, clamped.
  let mako = 0;
  let stoneId = null;
  let stoneName = null;
  const general = opts.mako;
  if (general?.stoneId) {
    const stone = findStoneById(actor, general.stoneId);
    if (stone && storedMp(stone) > 0) {
      const payment = sw25GeneralMakoPayment({ stored: storedMp(stone), cost, declared: general.amount });
      mako = payment.contribution;
      stoneId = stone.id;
      stoneName = stone.name;
    }
  }
  const has = characterResourceValue(actor, "mp");
  if (has + mako < cost) return block(notEnoughReason(cost, has, mako));
  return { ok: true, cost, mako, casterMp: cost - mako, stoneId, stoneName };
}

// ── Settlement ─────────────────────────────────────────────────────────────

/**
 * Pay a validated cast: the mako stone is spent first (the Summon Fairy
 * family consumes it ENTIRELY — sacrifice + contribution, CR II p. 162), then
 * the caster's own MP are deducted through the shared deductCastMP (which
 * keeps the Natural Power tracker fed with the caster portion only).
 * @param {object} args
 * @param {object} args.actor Casting actor.
 * @param {object} args.spell Spell Item document.
 * @param {object} [args.castOptions] Declared options (kept for signature
 *   symmetry with validate).
 * @param {object} args.settlement The sw25ValidateCastCost result.
 * @param {boolean} [args.applyCost=true] When false, nothing is paid.
 * @returns {Promise<{total: number, mako: number, casterMp: number,
 *   stoneName: string|null}>}
 */
export async function sw25SettleCastCost({ actor, spell, castOptions, settlement, applyCost = true } = {}) {
  const total = Math.max(0, Number(settlement?.cost) || 0);
  const mako = Math.max(0, Number(settlement?.mako) || 0);
  const casterMp = Math.max(0, Number(settlement?.casterMp) || 0);
  const stoneName = settlement?.stoneName ?? null;
  if (!settlement?.ok || !applyCost) {
    return { total, mako, casterMp, stoneName };
  }
  const stone = findStoneById(actor, settlement.stoneId);
  if (stone && (mako > 0 || settlement.sacrifice > 0)) {
    const drawn = mako + Math.max(0, Number(settlement.sacrifice) || 0);
    await sw25SpendMakoStone(stone, drawn, { alwaysConsume: settlement.sacrifice > 0 });
  }
  if (casterMp > 0) {
    await deductCastMP(actor, casterMp, spell);
  }
  return { total, mako, casterMp, stoneName };
}

// ── M26 application context + card line (Phase 11a, Task 8) ────────────────

/**
 * The extra `applySw25Effect` payload fields an M26 binding contributes for
 ONE affected target of this cast (the grant rides the persistent effect):
   - grant-list bindings (Weapon Mastery CR I p. 223, Magician CR II p. 131):
     `temporaryGrants` with the declared `{ grantId, choice }`,
   - Sharp Attacker (ML p. 21): the Pack Leader ability flag PLUS the
     `aimed-attack-i` grant in the same payload (effect removal removes both),
   - Grace of Lumiere (CR II p. 144): the effect is named after the chosen
     grace and carries the grantedAbility flag (no Items, no linked.items),
   - Lock On (MA p. 96): the informational flag only.
 * @param {{spell: object, castOptions: object, target: object}} args
 * @returns {object} Extra payload fields ({}, or flags/identityOverride/temporaryGrants).
 */
export function sw25M26ApplicationContext({ spell, castOptions, target } = {}) {
  const binding = sw25SpellGrantBinding(spell);
  if (!binding) return {};
  const spellName = String(spell?.name ?? "").trim();
  const grant = castOptions?.grant ?? null;
  if (binding.ability === "grace-of-lumiere") {
    if (!grant?.choice) return {};
    return {
      identityOverride: { family: grant.choice, rank: 0 },
      flags: {
        "sw25-taka": {
          grantedAbility: {
            kind: "grace-of-lumiere",
            choice: grant.choice,
            spellName,
            citation: "CR II p. 144",
            durationSeconds: 3600,
            levelNote: "equivalent to 1st level regardless of target level"
          }
        }
      }
    };
  }
  if (binding.ability === "pack-leader-aimed-attack") {
    return {
      flags: {
        "sw25-taka": {
          grantedAbility: { kind: "pack-leader-aimed-attack", spellName, citation: "ML p. 21" }
        }
      },
      temporaryGrants: [{
        grantId: "aimed-attack-i",
        ...(grant?.choice ? { choice: grant.choice } : {}),
        targetActorUuid: target?.uuid ?? null
      }]
    };
  }
  if (binding.ability === "lock-on-targeting") {
    return {
      flags: {
        "sw25-taka": {
          grantedAbility: { kind: "lock-on-targeting", spellName, citation: "MA p. 96" }
        }
      }
    };
  }
  const grantIds = Array.isArray(binding.grantIds) ? binding.grantIds : [];
  if (grantIds.length === 0 || typeof grant?.grantId !== "string" || !grantIds.includes(grant.grantId)) return {};
  return {
    temporaryGrants: [{
      grantId: grant.grantId,
      ...(grant.choice ? { choice: grant.choice } : {}),
      targetActorUuid: target?.uuid ?? null
    }]
  };
}

/**
 * The cast card's grant line for ONE affected target of an M26 spell (the
 * plan's "grants <printedGrantName> for the effect's duration", or the
 * ability's info line). Null for non-M26 spells and undeclared grants.
 * @param {{spell: object, castOptions: object, target: object}} args
 * @returns {string|null}
 */
export function sw25M26CardLine({ spell, castOptions, target } = {}) {
  const binding = sw25SpellGrantBinding(spell);
  if (!binding) return null;
  const targetName = String(target?.name ?? "The target");
  const grant = castOptions?.grant ?? null;
  if (binding.ability === "grace-of-lumiere") {
    if (!grant?.choice) return null;
    return `${targetName} receives the ${grant.choice} grace for 1 hour (equivalent to 1st level regardless of target level).`;
  }
  if (binding.ability === "pack-leader-aimed-attack") {
    return `${targetName} is granted Aimed Attack I for the effect's duration; the Pack Leader [Aimed Attack] ability rides the same effect.`;
  }
  if (binding.ability === "lock-on-targeting") {
    return `${targetName} is marked: while aiming at the target, attacks cause no stray shot — similar to having mastered [Targeting] (stray-shot mechanics stay manual).`;
  }
  const grantIds = Array.isArray(binding.grantIds) ? binding.grantIds : [];
  if (grantIds.length === 0 || typeof grant?.grantId !== "string") return null;
  const row = sw25TemporaryGrantById(grant.grantId);
  if (!row) return null;
  return `${targetName} is granted ${sw25GrantInstanceName(row, grant.choice)} for the effect's duration.`;
}
