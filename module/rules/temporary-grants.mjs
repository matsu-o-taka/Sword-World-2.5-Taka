// Sword World 2.5 - temporary grant registry and compendium resolution (Phase 11a, M26).
//
// A temporary grant is a feat an M26 spell/effect lends to a target for the
// effect's duration (Weapon Mastery CR I p. 223; Magician CR II p. 131; Sharp
// Attacker ML p. 21). This module owns:
//   - the registry reader (module/data/temporary-grant-registry.json, slugs only),
//   - the M26 binding reader (rule-validated rows only, same discipline as the
//     M25 cost reader in spell-cost-options.mjs),
//   - resolution of the printed feat Item from the accessible local compendia
//     through the shared resolver (module/content/local-compendia.mjs) — never
//     a hardcoded pack, package or UUID,
//   - possession checks (permanent or temporary flagged Items) and the
//     available-options list used by the cast dialog (Tasks 7/8/12),
//   - the Grace of Lumiere helpers (CR II p. 144): race mapping + active-effect
//     exclusions (decision 14).
//
// Wildcards: "Weapon Proficiency A/<category>" (12 weapon categories) and
// "MP Save/<class>" (Wizard-type classes). The compendium names those Items
// with a "/**" suffix; the granted instance is renamed with the chosen
// specialization by sw25GrantInstanceName (Tasks 7/8).

import GRANT_REGISTRY_JSON from "../data/temporary-grant-registry.json" with { type: "json" };
import { bindingsForSpell } from "./spell-mechanics-catalog.mjs";
import { sw25SearchLocalCompendia, sw25ResolveLocalDocument } from "../content/local-compendia.mjs";

// ── Registry ───────────────────────────────────────────────────────────────

const GRANT_REGISTRY = GRANT_REGISTRY_JSON;

const GRANT_BY_ID = new Map();
for (const grant of Array.isArray(GRANT_REGISTRY?.grants) ? GRANT_REGISTRY.grants : []) {
  if (!grant || typeof grant.grantId !== "string") continue;
  if (!GRANT_BY_ID.has(grant.grantId)) GRANT_BY_ID.set(grant.grantId, grant);
}

/**
 * The parsed temporary-grant registry (module/data/temporary-grant-registry.json).
 * @returns {object} Registry document ({ version, grants }).
 */
export function sw25TemporaryGrantRegistry() {
  return GRANT_REGISTRY;
}

/** Read-only registry choices for the Generic Effect configurator. */
export function sw25TemporaryGrantOptions() {
  return (Array.isArray(GRANT_REGISTRY?.grants) ? GRANT_REGISTRY.grants : [])
    .map(grant => ({
      grantId: grant.grantId,
      label: grant.printedName,
      wildcard: hasWildcard(grant),
      choices: Array.isArray(grant.choices) ? [...grant.choices] : []
    }));
}

/**
 * Registry row for a grant id. Provenance rows (Targeting, Aimed Attack I)
 * share their id across lists: the first row is returned.
 * @param {string} grantId
 * @returns {object|null}
 */
export function sw25TemporaryGrantById(grantId) {
  const key = String(grantId ?? "").trim();
  if (!key) return null;
  return GRANT_BY_ID.get(key) ?? null;
}

// ── M26 binding reader ─────────────────────────────────────────────────────

/**
 * The M26 grant contract of a spell Item, derived ONLY from its first
 * rule-validated M26 binding (an `auto` row is inert by discipline).
 * @param {object} spell Spell Item document.
 * @returns {object|null} The binding params, or null.
 */
export function sw25SpellGrantBinding(spell) {
  const entry = bindingsForSpell(spell?.name ?? "");
  if (!entry || !Array.isArray(entry.mechanics)) return null;
  const row = entry.mechanics.find(mechanic => mechanic?.id === "M26" && mechanic?.reviewState === "rule-validated");
  if (!row) return null;
  return row.params ?? {};
}

// ── Names ──────────────────────────────────────────────────────────────────

/**
 * Normalize a feat/choice name for comparisons: trimmed, case-folded, spaces
 * collapsed.
 * @param {unknown} name
 * @returns {string}
 */
export function sw25NormalizeGrantName(name) {
  return String(name ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function hasWildcard(grant) {
  return Boolean(grant?.specialization && grant.specialization !== "none");
}

function canonicalGrantChoice(grant, choice) {
  const raw = String(choice ?? "").trim();
  if (!raw) return null;
  const choices = Array.isArray(grant?.choices) ? grant.choices : [];
  const normalized = sw25NormalizeGrantName(raw);
  return choices.find(entry => sw25NormalizeGrantName(entry) === normalized) ?? null;
}

/**
 * The instance name of a granted feat: wildcards carry the specialization
 * ("Weapon Proficiency A/Swords"), plain grants keep the printed name.
 * @param {object} grant Registry row.
 * @param {string} [choice] Specialization choice (wildcards only).
 * @returns {string}
 */
export function sw25GrantInstanceName(grant, choice) {
  if (!grant) return "";
  const printed = String(grant.printedName ?? "");
  if (!hasWildcard(grant)) return printed;
  const canonical = canonicalGrantChoice(grant, choice) ?? String(choice ?? "").trim();
  return canonical ? `${printed}/${canonical}` : printed;
}

function urlSlug(url) {
  const text = String(url ?? "").trim().toLowerCase();
  if (!text) return "";
  const withoutQuery = text.replace(/[?#].*$/, "").replace(/\/+$/, "");
  const tail = withoutQuery.split("/").pop() ?? "";
  const colon = tail.lastIndexOf(":");
  return (colon >= 0 ? tail.slice(colon + 1) : tail).trim();
}

// ── Resolution ─────────────────────────────────────────────────────────────

/**
 * Resolve a registry grant (and wildcard choice) to the printed feat Item from
 * the accessible local compendia. The slug match on the Item's sourceUrl wins;
 * the normalized-item-name fallback covers compendia whose slug differs.
 * @param {{grantId: string, choice?: string, env?: object}} [request]
 * @returns {Promise<{ok: true, itemData: object, packLabel: string}|{ok: false, code: string, error: string}>}
 */
export async function sw25ResolveTemporaryGrant({ grantId, choice, env } = {}) {
  const grant = sw25TemporaryGrantById(grantId);
  if (!grant) {
    return { ok: false, code: "unknown-grant", error: `Unknown temporary grant "${String(grantId ?? "")}".` };
  }
  if (hasWildcard(grant)) {
    if (choice === null || choice === undefined || String(choice).trim() === "") {
      return { ok: false, code: "missing-choice", error: `${grant.printedName} requires a specialization choice.` };
    }
    if (!canonicalGrantChoice(grant, choice)) {
      return { ok: false, code: "bad-choice", error: `"${String(choice)}" is not a valid choice for ${grant.printedName}.` };
    }
  }

  const scope = env ?? {};
  const normalizedSlug = sw25NormalizeGrantName(grant.sourceSlug);
  const expectedName = sw25NormalizeGrantName(grant.printedName);
  const candidates = await sw25SearchLocalCompendia({
    documentName: "Item",
    indexFields: ["type", "system.sourceUrl"],
    accept: entry => entry?.type === "feat" && (
      (urlSlug(entry.system?.sourceUrl) !== "" && urlSlug(entry.system?.sourceUrl) === normalizedSlug) ||
      sw25NormalizeGrantName(entry.name) === expectedName
    ),
    env: scope
  });

  const notFound = {
    ok: false,
    code: "not-found",
    error: `${grant.printedName} could not be resolved from any accessible local compendium.`
  };
  const candidate = candidates[0];
  if (!candidate) return notFound;
  const doc = await sw25ResolveLocalDocument({ uuid: candidate.uuid, documentName: "Item", env: scope });
  if (!doc || typeof doc.toObject !== "function") return notFound;
  return {
    ok: true,
    itemData: doc.toObject(),
    packLabel: candidate.label ?? candidate.collection ?? ""
  };
}

// ── Declaration validation (sync, registry-only; Task 8) ───────────────────

/**
 * Validate a grant DECLARATION (the dialog's `{ grantId, choice }` pick)
 * against the registry alone — no compendium access, safe for the
 * synchronous cost validator. Wildcards require a choice and it must be one
 * of the registry's choices (canonicalized to the printed spelling).
 * @param {{grantId: string, choice?: string}} [declaration]
 * @returns {{ok: true, grant: object, choice: string|undefined}
 *   |{ok: false, code: "unknown-grant"|"missing-choice"|"bad-choice", error: string}}
 */
export function sw25ValidateGrantDeclaration({ grantId, choice } = {}) {
  const grant = sw25TemporaryGrantById(grantId);
  if (!grant) {
    return { ok: false, code: "unknown-grant", error: `Unknown temporary grant "${String(grantId ?? "")}".` };
  }
  if (hasWildcard(grant)) {
    if (choice === null || choice === undefined || String(choice).trim() === "") {
      return { ok: false, code: "missing-choice", error: `${grant.printedName} requires a specialization choice.` };
    }
    const canonical = canonicalGrantChoice(grant, choice);
    if (!canonical) {
      return { ok: false, code: "bad-choice", error: `"${String(choice)}" is not a valid choice for ${grant.printedName}.` };
    }
    return { ok: true, grant, choice: canonical };
  }
  return { ok: true, grant, choice: undefined };
}

// ── Printed prerequisite note (CR II p. 131, decision: never parsed) ───────

/** The Magician spell's printed prerequisite sentence (CR II p. 131). */
export const SW25_MAGICIAN_PREREQUISITE_NOTE
  = "The target must satisfy the prerequisites for learning the feat.";

/**
 * The printed prerequisite confirmation text of an M26 grant spell: returned
 * verbatim when the binding demands the confirmation (Magician,
 * `prerequisiteNote: true`), null otherwise. The text is curated provenance —
 * it is never parsed into conditions.
 * @param {object} spell Spell Item document.
 * @returns {string|null}
 */
export function sw25M26PrerequisiteNote(spell) {
  const binding = sw25SpellGrantBinding(spell);
  return binding?.prerequisiteNote === true ? SW25_MAGICIAN_PREREQUISITE_NOTE : null;
}

// ── Possession / available options ─────────────────────────────────────────
function itemList(target) {
  const items = target?.items;
  if (!items) return [];
  if (Array.isArray(items)) return items;
  try {
    if (Array.isArray(items.contents)) return items.contents;
    if (typeof items.values === "function") return [...items.values()];
    if (typeof items[Symbol.iterator] === "function") return [...items];
  } catch {
    // malformed collection: treated as empty
  }
  return [];
}

function effectList(target) {
  const effects = target?.effects;
  if (!effects) return [];
  if (Array.isArray(effects)) return effects;
  try {
    if (Array.isArray(effects.contents)) return effects.contents;
    if (typeof effects.values === "function") return [...effects.values()];
    if (typeof effects[Symbol.iterator] === "function") return [...effects];
  } catch {
    // malformed collection: treated as empty
  }
  return [];
}

/**
 * Whether the target already possesses the grant: any `feat` Item (permanent,
 * or temporary via flags["sw25-taka"].temporaryGrant) matching the sourceSlug
 * (or, for temporary Items, the temporaryGrant.grantId) AND — for wildcard
 * grants — the instance name for the chosen specialization.
 * @param {object} target Actor (or actor-like view).
 * @param {object} grant Registry row.
 * @param {string} [choice] Specialization choice (wildcards only).
 * @returns {boolean}
 */
export function sw25TargetPossessesGrant(target, grant, choice) {
  if (!grant) return false;
  const wildcard = hasWildcard(grant);
  const expectedName = wildcard ? sw25NormalizeGrantName(sw25GrantInstanceName(grant, choice)) : "";
  const normalizedSlug = sw25NormalizeGrantName(grant.sourceSlug);
  const normalizedGrantId = sw25NormalizeGrantName(grant.grantId);
  for (const item of itemList(target)) {
    if (item?.type !== "feat") continue;
    const temporary = item.flags?.["sw25-taka"]?.temporaryGrant;
    const slugMatches = urlSlug(item.system?.sourceUrl) !== "" && urlSlug(item.system?.sourceUrl) === normalizedSlug;
    const flagMatches = Boolean(temporary) && sw25NormalizeGrantName(temporary.grantId) === normalizedGrantId;
    if (!slugMatches && !flagMatches) continue;
    if (wildcard && sw25NormalizeGrantName(item.name) !== expectedName) continue;
    return true;
  }
  return false;
}

/**
 * The grant options a spell's M26 binding can still offer this target: every
 * grantId of the binding, expanded per choice for wildcards, minus possessed
 * options and minus grants unresolvable from any accessible source.
 * @param {{target: object, spell: object, env?: object}} [request]
 * @returns {Promise<Array<{grant: object, choice?: string, resolvable: true}>>}
 */
export async function sw25AvailableGrantOptions({ target, spell, env } = {}) {
  const binding = sw25SpellGrantBinding(spell);
  const grantIds = Array.isArray(binding?.grantIds) ? binding.grantIds : [];
  const options = [];
  for (const grantId of grantIds) {
    const grant = sw25TemporaryGrantById(grantId);
    if (!grant) continue;
    if (!hasWildcard(grant)) {
      if (sw25TargetPossessesGrant(target, grant)) continue;
      const resolved = await sw25ResolveTemporaryGrant({ grantId, env });
      if (resolved.ok) options.push({ grant, resolvable: true });
      continue;
    }
    for (const choice of Array.isArray(grant.choices) ? grant.choices : []) {
      if (sw25TargetPossessesGrant(target, grant, choice)) continue;
      const resolved = await sw25ResolveTemporaryGrant({ grantId, choice, env });
      if (resolved.ok) options.push({ grant, choice, resolvable: true });
    }
  }
  return options;
}

// ── Grace of Lumiere helpers (CR II p. 144, decision 14) ───────────────────

/**
 * The grace each race already owns (CR II p. 144). The Dwarf race prints the
 * grace as "Flame Body" while the spell prints "Body Of Flame": both spellings
 * map to the same choice.
 */
export const SW25_GRACE_RACE_MAP = Object.freeze({
  human: "Change Fate",
  elf: "Gentle Water",
  dwarf: ["Flame Body", "Body Of Flame"],
  lildraken: "Wings of the Wind"
});

/** The four printed Grace of Lumiere choices (CR II p. 144). */
export const SW25_GRACE_OPTIONS = Object.freeze(["Change Fate", "Gentle Water", "Body Of Flame", "Wings Of The Wind"]);

const GRACE_ALIASES = new Map([
  ["flame body", "body of flame"]
]);

function canonicalGraceName(value) {
  const normalized = sw25NormalizeGrantName(value);
  return GRACE_ALIASES.get(normalized) ?? normalized;
}

function raceNameOf(target) {
  for (const item of itemList(target)) {
    if (item?.type !== "race") continue;
    const normalized = sw25NormalizeGrantName(item.name);
    if (normalized) return normalized;
  }
  return null;
}

/**
 * The Grace of Lumiere choices still open to the target: the four printed
 * choices minus the race-owned one (race Item name, alias-aware) minus the
 * choices already carried by active effects' flags["sw25-taka"].grantedAbility
 * with kind "grace-of-lumiere".
 * @param {object} target Actor (or actor-like view).
 * @returns {string[]}
 */
export function sw25GraceOptionsForTarget(target) {
  const excluded = new Set();
  const raceName = raceNameOf(target);
  if (raceName && Object.prototype.hasOwnProperty.call(SW25_GRACE_RACE_MAP, raceName)) {
    const mapped = SW25_GRACE_RACE_MAP[raceName];
    for (const value of Array.isArray(mapped) ? mapped : [mapped]) {
      excluded.add(canonicalGraceName(value));
    }
  }
  for (const effect of effectList(target)) {
    const ability = effect?.flags?.["sw25-taka"]?.grantedAbility;
    if (!ability || ability.kind !== "grace-of-lumiere") continue;
    if (typeof ability.choice === "string" && ability.choice.trim().length > 0) {
      excluded.add(canonicalGraceName(ability.choice));
    }
  }
  return SW25_GRACE_OPTIONS.filter(option => !excluded.has(canonicalGraceName(option)));
}
