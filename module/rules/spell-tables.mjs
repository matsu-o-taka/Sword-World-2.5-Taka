// Sword World 2.5 - generic 2d spell-table engine (Phase 10, M21).
//
// ONE generic table shape on the Spell Item (approved approach A,
// 2026-12-25): `system.table = { roll: "2d", branches: [{ min, max, effect }] }`
// whose branch `effect` is a typed payload — `kind: "damage"` (the printed
// bonus + Magic Power bands) or `kind: "rider"` (structured M04 `changes`,
// M05 `conditions`, M06 `restrictions`, the branch `duration`, the printed
// `text` and an optional GM `note`).
//
// The CANONICAL tables below are authored data with printed citations — they
// are never parsed out of the spell prose (the provenance discipline: only
// rule-validated bindings drive behavior, and the review ledger records each
// promotion). CR II p. 146 fixes the Power Table range at 2-12 (max 12), so
// every table here spans exactly 2-12.
//
// Two M21 spells are DOCUMENTED MANUAL EXCLUSIONS (never tables): Manapoly
// (Magus Arts p. 132 — a timed 2d roll at the end of each of the caster's
// turns draining/storing MP in the magisphere, an accumulator the system does
// not have) and ⏩Critical Preparation (Magus Arts p. 123 — a cross-actor
// tally of 2d rolls for one round). Their review-ledger rows carry the
// exclusion notes; the GM resolves both.
//
// This module stays importable headless (plain node:assert test suites): it
// imports only pure rule modules. The rider APPLICATION lives in
// spell-table-riders.mjs (which may import the cast flow); nothing here does.

import { canonicalSpellName } from "./spell-data.mjs";
import { resolveSw25EffectTargetKey } from "../effects/targets.mjs";
import { isSw25ConditionId } from "../effects/conditions.mjs";
import { validateSw25RestrictionPayload } from "../effects/restrictions.mjs";

// ─── Canonical tables (authored data with printed citations) ───────────────

// The seven nature-spirit damage tables (Monstrous Lore, printed pages
// verified per entry in the Phase 10 review): three bands each, physical
// damage = printed bonus + Magic Power. These replace the hardcoded
// spell-damage.mjs constants verbatim (same bands, same texts — including
// Wolf's Bite's scrape branch, whose printed text omits the 0 bonus).
const damageBranches = (low, mid, high, lowText) => [
  { min: 2, max: 6, effect: { kind: "damage", bonus: low, damageType: "physical", text: lowText ?? `${low} + Magic Power points of physical damage.` } },
  { min: 7, max: 9, effect: { kind: "damage", bonus: mid, damageType: "physical", text: `${mid} + Magic Power points of physical damage.` } },
  { min: 10, max: 12, effect: { kind: "damage", bonus: high, damageType: "physical", text: `${high} + Magic Power points of physical damage.` } }
];

// The shared Banish/Fear printed table (†Banish CR I p. 231; ‡Fear CR II
// p. 323 — the printed entries are the same table): ONE 2d per affected
// target. 2-4 berserk (modifiers + condition, 3 rounds), 5-9 fear penalties
// (18 rounds), 10-12 flee-or-cower — the table's own conditional outcome, so
// the branch carries ONLY the printed text (approved default 2): no automatic
// effect is invented; the GM applies anything.
const BANISH_FEAR_BRANCHES = [
  {
    min: 2, max: 4,
    effect: {
      kind: "rider",
      changes: [
        { key: "combat.accuracy", type: "add", value: 2 },
        { key: "combat.evasion", type: "add", value: -2 }
      ],
      conditions: ["berserk"],
      duration: { rounds: 3, seconds: 30 },
      text: "The target panics and goes berserk. For 30 seconds (3 rounds), it receives a +2 bonus for Accuracy and a -2 penalty for Evasion.",
      note: "If the target has an intelligence score, it cannot use any actions that require reason or cast any spells (printed clause; the berserk condition already blocks casting)."
    }
  },
  {
    min: 5, max: 9,
    effect: {
      kind: "rider",
      changes: [
        { key: "combat.accuracy", type: "add", value: -1 },
        { key: "combat.evasion", type: "add", value: -1 },
        { key: "combat.spellcasting", type: "add", value: -1 }
      ],
      duration: { rounds: 18, seconds: 180 },
      text: "The target is consumed by fear, slowing its movements. For 3 minutes (18 rounds), it receives a -1 penalty on all Accuracy, Evasion, and Spellcasting checks."
    }
  },
  {
    min: 10, max: 12,
    effect: {
      kind: "rider",
      manual: true,
      text: "The target flees (or, in the case of the skirmish, uses a retreat action). If it cannot flee, it cowers in fear, cannot take any actions for ten seconds (1 round), and automatically fails all action checks (see p. 114). After that round, it can act normally again."
    }
  }
];

export const SW25_SPELL_TABLES = Object.freeze({
  "wolf's bite": { roll: "2d", citation: "Monstrous Lore p. 20 (spell entry)", aliases: ["wolfs bite"], branches: damageBranches(0, 3, 6, "Magic Power points as physical damage.") },
  "thorn bash": { roll: "2d", citation: "Monstrous Lore p. 21 (spell entry)", branches: damageBranches(4, 7, 13) },
  "kong smash": { roll: "2d", citation: "Monstrous Lore p. 23 (spell entry)", branches: damageBranches(12, 15, 18) },
  "boar rush": { roll: "2d", citation: "Monstrous Lore p. 24 (spell entry)", aliases: ["bohr rush"], branches: damageBranches(13, 16, 19) },
  "marsavra smash": { roll: "2d", citation: "Monstrous Lore p. 24 (spell entry)", branches: damageBranches(18, 21, 24) },
  "lunar attack": { roll: "2d", citation: "Monstrous Lore p. 26 (spell entry)", branches: damageBranches(18, 21, 36) },
  "double stomp": { roll: "2d", citation: "Monstrous Lore p. 27 (spell entry)", branches: damageBranches(24, 27, 30) },
  "insanity": {
    roll: "2d",
    citation: "CR II p. 180 (spell entry)",
    branches: [
      {
        min: 2, max: 4,
        effect: {
          kind: "rider",
          changes: [
            { key: "combat.accuracy", type: "add", value: 2 },
            { key: "combat.evasion", type: "add", value: -2 }
          ],
          conditions: ["berserk"],
          duration: { rounds: 3, seconds: 30 },
          text: "The target goes berserk, gaining a +2 bonus on Accuracy checks and a -2 penalty on Evasion checks for 30 seconds (3 rounds).",
          note: "Cannot perform rational actions; even an 'Average' or 'High' intellect is treated as 'Low'; cannot cast spells at all (printed clause; the berserk condition already blocks casting)."
        }
      },
      {
        min: 5, max: 9,
        effect: {
          kind: "rider",
          changes: [{ key: "ability.intelligence", type: "add", value: -12 }],
          duration: { rounds: 18, seconds: 180 },
          text: "For 3 minutes (18 rounds), the target's Intelligence score is reduced by -12 points.",
          note: "The Intelligence score can only be reduced to a minimum of 1. Fixed-value characters: the GM reduces Intelligence-based values (such as Magic Power) by -2 (printed clause)."
        }
      },
      {
        min: 10, max: 12,
        effect: {
          kind: "rider",
          restrictions: [{ facet: "attack" }, { facet: "spellcast" }],
          duration: { rounds: 3, seconds: 30 },
          text: "For 30 seconds (3 rounds), the target may not take any Major Actions.",
          note: "They may move, take Minor Actions, or declare an active combat feat (printed clause)."
        }
      }
    ]
  },
  "†banish": { roll: "2d", citation: "CR I p. 231 (spell entry)", aliases: ["banish"], branches: BANISH_FEAR_BRANCHES },
  "‡fear": { roll: "2d", citation: "CR II p. 323 (spell entry)", aliases: ["fear"], branches: BANISH_FEAR_BRANCHES }
});

// ─── Validator ──────────────────────────────────────────────────────────────

const TABLE_MIN = 2;
const TABLE_MAX = 12;

/**
 * Validate ONE rider effect payload: at least one structural piece (M04
 * `changes` with resolvable destination keys, M05 `conditions` from the
 * closed vocabulary, M06 `restrictions` via the restriction validator), or
 * the explicit `manual: true` flag. A present `duration` must be
 * `{ rounds: positive integer, seconds: positive number }`.
 * @param {unknown} effect - Branch effect payload.
 * @returns {{ok: true} | {ok: false, code: string, error: string}}
 */
export function validateSw25RiderEffect(effect) {
  if (typeof effect !== "object" || effect === null || Array.isArray(effect)) {
    return { ok: false, code: "bad-rider", error: "the rider effect is not an object" };
  }
  const duration = effect.duration;
  if (duration !== undefined && duration !== null) {
    if (typeof duration !== "object"
      || !Number.isInteger(duration.rounds) || duration.rounds <= 0
      || !Number.isFinite(duration.seconds) || duration.seconds <= 0) {
      return { ok: false, code: "bad-rider", error: "the rider duration must be { rounds: positive integer, seconds: positive number }" };
    }
  }
  const changes = Array.isArray(effect.changes) ? effect.changes : [];
  for (const change of changes) {
    if (!change || typeof change !== "object" || !resolveSw25EffectTargetKey(change.key).ok) {
      return { ok: false, code: "bad-rider", error: `the rider change key "${change?.key ?? ""}" is not a declared EFFECT_TARGETS destination` };
    }
  }
  const conditions = Array.isArray(effect.conditions) ? effect.conditions : [];
  for (const condition of conditions) {
    if (!isSw25ConditionId(condition)) {
      return { ok: false, code: "bad-rider", error: `the rider condition "${String(condition)}" is outside the condition vocabulary` };
    }
  }
  const restrictions = Array.isArray(effect.restrictions) ? effect.restrictions : [];
  for (const restriction of restrictions) {
    const result = validateSw25RestrictionPayload(restriction);
    if (!result.ok) {
      return { ok: false, code: "bad-rider", error: `the rider restriction payload is invalid (${result.code})` };
    }
  }
  const hasPieces = changes.length > 0 || conditions.length > 0 || restrictions.length > 0;
  if (!hasPieces && effect.manual !== true) {
    return { ok: false, code: "bad-rider", error: "a rider effect carries none of changes/conditions/restrictions and is not marked manual" };
  }
  return { ok: true };
}

const validateBranchEffect = effect => {
  if (typeof effect !== "object" || effect === null) {
    return { ok: false, code: "bad-effect", error: "every branch carries an effect object" };
  }
  if (effect.kind === "damage") {
    if (!Number.isFinite(Number(effect.bonus)) || typeof effect.text !== "string" || effect.text.trim() === "") {
      return { ok: false, code: "bad-effect", error: "a damage effect carries a finite bonus and a printed text" };
    }
    return { ok: true };
  }
  if (effect.kind === "rider") {
    const result = validateSw25RiderEffect(effect);
    return result.ok ? result : { ok: false, code: "bad-rider", error: result.error };
  }
  return { ok: false, code: "bad-effect", error: `unknown effect.kind "${String(effect.kind)}"` };
};

/**
 * Validate a whole table: `roll: "2d"`, non-empty branches, integer bounds
 * inside 2-12 with min <= max, no overlaps, full 2-12 coverage (the CR II
 * p. 146 Power Table range), and well-formed branch effects.
 * @param {unknown} table - Candidate table.
 * @returns {{ok: true} | {ok: false, code: string, error: string}}
 */
export function validateSw25Table(table) {
  if (typeof table !== "object" || table === null || Array.isArray(table)) {
    return { ok: false, code: "not-an-object", error: "the table is not an object" };
  }
  if (table.roll !== "2d") {
    return { ok: false, code: "bad-roll", error: `the table roll must be "2d", got "${String(table.roll)}"` };
  }
  if (!Array.isArray(table.branches) || table.branches.length === 0) {
    return { ok: false, code: "empty-branches", error: "the table carries a non-empty branches array" };
  }
  const branches = [];
  for (const branch of table.branches) {
    if (typeof branch !== "object" || branch === null) {
      return { ok: false, code: "bad-bounds", error: "every branch is an object with integer min/max bounds" };
    }
    const { min, max } = branch;
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < TABLE_MIN || max > TABLE_MAX || min > max) {
      return { ok: false, code: "bad-bounds", error: `branch bounds must be integers with 2 <= min <= max <= 12, got ${min}-${max}` };
    }
    const effect = validateBranchEffect(branch.effect);
    if (!effect.ok) return effect;
    branches.push({ min, max });
  }
  const sorted = [...branches].sort((a, b) => a.min - b.min || a.max - b.max);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].min <= sorted[i - 1].max) {
      return { ok: false, code: "overlap", error: `branches ${sorted[i - 1].min}-${sorted[i - 1].max} and ${sorted[i].min}-${sorted[i].max} overlap` };
    }
  }
  let expected = TABLE_MIN;
  for (const branch of sorted) {
    if (branch.min > expected) {
      return { ok: false, code: "coverage", error: `the table does not cover the ${TABLE_MIN}-${TABLE_MAX} range: total ${expected} has no branch` };
    }
    expected = Math.max(expected, branch.max + 1);
  }
  if (expected <= TABLE_MAX) {
    return { ok: false, code: "coverage", error: `the table does not cover the ${TABLE_MIN}-${TABLE_MAX} range: total ${expected} has no branch` };
  }
  return { ok: true };
}

// ─── Resolver ───────────────────────────────────────────────────────────────

/**
 * Resolve ONE rolled total against a table: integer totals only, inclusive
 * bounds, first matching branch wins, `null` outside every branch. NO
 * validation runs here (the callers validate stored tables) and NO fumble
 * branch exists: a table determination is not a check — double 1s are total
 * 2, the first printed branch (precedent: rollNaturalPower; the shipped
 * damage-table fizzle behavior of the cast flow is untouched).
 * @param {object} table - Any table-shaped object.
 * @param {number|string} diceTotal - The rolled 2d total.
 * @returns {object|null} The matching branch, or null.
 */
export function resolveSw25TableBranch(table, diceTotal) {
  const total = Number(diceTotal);
  if (!Number.isInteger(total)) return null;
  for (const branch of Array.isArray(table?.branches) ? table.branches : []) {
    if (total >= Number(branch?.min) && total <= Number(branch?.max)) return branch;
  }
  return null;
}

// ─── Accessor: stored → legacy → canonical ──────────────────────────────────

const normalizedIdentity = value => String(value ?? "")
  .trim()
  .toLowerCase()
  .replace(/[’‘]/g, "'");

const slugFor = name => normalizedIdentity(name).replace(/'/g, "").replace(/\s+/g, "-");

// Legacy stored bands (the importer's output, Phase 0-9 shape) become a
// damage table under the generic shape.
const legacyBandsToTable = bands => ({
  roll: "2d",
  citation: null,
  branches: bands.map(band => ({
    min: Number(band?.min),
    max: Number(band?.max),
    effect: {
      kind: "damage",
      bonus: Number(band?.bonus) || 0,
      damageType: band?.damageType ?? "physical",
      text: String(band?.text ?? "")
    }
  }))
});

const canonicalTableFor = spell => {
  const name = canonicalSpellName(spell?.name ?? "").name.trim().toLowerCase();
  const source = String(spell?.system?.sourceUrl ?? "").toLowerCase();
  for (const [key, table] of Object.entries(SW25_SPELL_TABLES)) {
    const candidates = [key, ...(table.aliases ?? [])];
    if (candidates.includes(name)) return table;
    for (const candidate of candidates) {
      const slug = slugFor(candidate);
      if (slug && (source.includes(`spell:${slug}`) || source.includes(`fspell:${slug}`))) return table;
    }
  }
  return null;
};

/**
 * The table of one spell WITH its source layer, under the stored-data-wins
 * fallback discipline:
 *   1. a stored `system.table` (validated — an invalid one warns and falls
 *      through instead of being honored),
 *   2. a stored `system.specialDamageBands` array (the legacy importer field,
 *      converted to the damage-table view),
 *   3. the canonical table matched by canonical name, alias, or sourceUrl
 *      slug (mirroring the previous bands fallback).
 * @param {object} spell - Spell-like document or stub.
 * @returns {{table: object, source: "stored"|"bands"|"canonical"}|null}
 */
export function spellTableWithSource(spell) {
  const stored = spell?.system?.table;
  if (stored !== undefined && stored !== null) {
    const result = validateSw25Table(stored);
    if (result.ok) return { table: stored, source: "stored" };
    console.warn(`sw25-taka: spell "${spell?.name ?? "?"}" carries an invalid system.table (${result.code}: ${result.error}); the stored table is ignored.`);
  }
  const bands = spell?.system?.specialDamageBands;
  if (Array.isArray(bands) && bands.length > 0) return { table: legacyBandsToTable(bands), source: "bands" };
  const canonical = canonicalTableFor(spell);
  return canonical ? { table: canonical, source: "canonical" } : null;
}

/**
 * The table of one spell (source-discarded view of `spellTableWithSource`).
 * @param {object} spell - Spell-like document or stub.
 * @returns {object|null} The table, or null when the spell has none.
 */
export function spellTable(spell) {
  return spellTableWithSource(spell)?.table ?? null;
}

/**
 * The rider view of a spell's table: the table only when at least one branch
 * carries a rider effect (the cast-flow predicate's data).
 * @param {object} spell - Spell-like document or stub.
 * @returns {object|null}
 */
export function spellRiderTable(spell) {
  const table = spellTable(spell);
  return table && Array.isArray(table.branches) && table.branches.some(branch => branch?.effect?.kind === "rider")
    ? table
    : null;
}

/**
 * Whether a spell's resolved table carries rider branches (the cast-flow
 * gate for the per-target 2d rider roll).
 * @param {object} spell - Spell-like document or stub.
 * @returns {boolean}
 */
export function sw25SpellHasRiderTable(spell) {
  return spellRiderTable(spell) !== null;
}

/**
 * The authored combat duration of one rider effect: rounds for the combat
 * anchor and seconds for the out-of-combat manual fallback.
 * @param {object} effect - Branch effect payload.
 * @returns {{rounds: number, seconds: number}|null}
 */
export function sw25TableBranchDuration(effect) {
  const duration = effect?.duration;
  if (!duration || typeof duration !== "object") return null;
  const { rounds, seconds } = duration;
  if (!Number.isInteger(rounds) || rounds <= 0 || !Number.isFinite(seconds) || seconds <= 0) return null;
  return { rounds, seconds };
}
