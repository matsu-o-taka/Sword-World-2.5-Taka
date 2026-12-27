// Sword World 2.5 - Mako stone rules (Phase 11a, M25).
//
// Printed rules (CR I p. 158, verified against the PDF): a mako stone stores
// MP that anyone holding it can use when casting a spell. The holder declares
// how much MP to draw; the stone never supplies more than it currently
// stores; at most ONE stone can be used per cast; the stone's MP cannot be
// used to mitigate damage or gain an extra action. [Summon Fairy] (CR II
// pp. 161-162) and [Fairy Lord] (CR III p. 162) add a fixed sacrifice: the
// first R MP of the stone are consumed as the offering (NOT a spell cost),
// only the remainder can pay the spell, and the stone shatters after the
// casting regardless of what is left.
//
// Pure helpers only: no Foundry imports. Documents are passed in so tests can
// stub them; writes go through the passed document objects.

/**
 * All mako stone Items of the actor, regardless of their stored MP.
 * The option dialog applies its own usability filters.
 * @param {object} actor Actor-like object exposing `items` (Iterable).
 * @returns {object[]} Every Item whose type is "makoStone".
 */
export function sw25MakoStonesOf(actor) {
  return [...(actor?.items ?? [])].filter(item => item.type === "makoStone");
}

/**
 * Whether the actor holds at least one mako stone that still holds MP.
 * Used by the early-cast gating so a stoneless cast fails before the dialog.
 * @param {object} actor Actor-like object exposing `items` (Iterable).
 * @returns {boolean}
 */
export function hasUsableMakoStone(actor) {
  return sw25MakoStonesOf(actor).some(item => (Number(item.system?.mp?.value) || 0) > 0);
}

/**
 * [Summon Fairy] / [Fairy Lord] payment split. The first `requirement` MP are
 * the sacrifice; the stone contributes up to `min(stored - requirement, cost)`
 * towards the spell's MP cost; the caster pays the rest from their own MP.
 * The caller validates `stored >= requirement` before using this.
 * @param {object} args
 * @param {number} args.stored MP currently stored in the stone.
 * @param {number} args.cost The spell's effective MP cost.
 * @param {number} args.requirement Sacrifice MP (5 for Summon Fairy, 10 for
 *   Fairy Lord).
 * @returns {{sacrifice: number, contribution: number, casterMp: number}}
 */
export function sw25SummonFairyMakoPayment({ stored, cost, requirement }) {
  const safeStored = Math.max(0, Number(stored) || 0);
  const safeCost = Math.max(0, Number(cost) || 0);
  const safeRequirement = Math.max(0, Number(requirement) || 0);
  const contribution = Math.max(0, Math.min(safeStored - safeRequirement, safeCost));
  return { sacrifice: safeRequirement, contribution, casterMp: safeCost - contribution };
}

/**
 * General mako payment for any non-family spell: the caster declares how much
 * MP the stone supplies, clamped by the stone's store and the spell's cost.
 * @param {object} args
 * @param {number} args.stored MP currently stored in the stone.
 * @param {number} args.cost The spell's effective MP cost.
 * @param {number|string} args.declared The declared draw (junk/negative → 0).
 * @returns {{sacrifice: number, contribution: number, casterMp: number}}
 */
export function sw25GeneralMakoPayment({ stored, cost, declared }) {
  const safeStored = Math.max(0, Number(stored) || 0);
  const safeCost = Math.max(0, Number(cost) || 0);
  const contribution = Math.max(0, Math.min(Number(declared) || 0, safeStored, safeCost));
  return { sacrifice: 0, contribution, casterMp: safeCost - contribution };
}

/**
 * Draw MP from a stone. Writes the new value; the stone shatters (Item
 * deleted) when its MP reach 0, or immediately when `alwaysConsume` is set
 * (Summon Fairy family sacrifice).
 * @param {object} stone Mako stone Item-like document (update/delete stubs).
 * @param {number} drawn MP to draw (clamped to the current store).
 * @param {object} [options]
 * @param {boolean} [options.alwaysConsume=false] Delete the stone after the
 *   draw even when MP remain.
 * @returns {Promise<{deleted: boolean, remaining: number}>}
 */
export async function sw25SpendMakoStone(stone, drawn, { alwaysConsume = false } = {}) {
  const stored = Math.max(0, Number(stone?.system?.mp?.value) || 0);
  const next = Math.max(0, stored - (Math.max(0, Number(drawn) || 0)));
  await stone.update({ "system.mp.value": next });
  if (next <= 0 || alwaysConsume) {
    await stone.delete();
    return { deleted: true, remaining: next };
  }
  return { deleted: false, remaining: next };
}
