// Sword World 2.5 - M04 numeric-modifier rider bindings (Phase 2).
//
// The reviewed Phase 0 table is the DATA SOURCE for numeric-modifier riders:
// an M04 binding drives behavior only when it is `rule-validated` AND carries
// the structured review params `changes` (a plain array, possibly EMPTY for
// the duration-only reminder anchors) or `choices` (mutually exclusive
// alternatives). Heuristic prose params (the Phase 0 keyword pass) never
// drive anything, and neither do `auto`/`reviewed` bindings — the standing
// "only rule-validated bindings may drive generated behavior" rule.
//
// The legacy `SPELL_EFFECT_CHANGES` registry in rules/spell-cast.mjs was
// REPLACED by this layer (Phase 2, plan line 69): its 33 source-verified
// entries were transitioned into rule-validated structured bindings (see
// scripts/fixtures/spell-rider-bindings.json, the exact oracle), and the
// registry API remains as the thin compatibility layer with binding-first
// resolution and runtime-registration fallback.

import { bindingsForSpell } from "./spell-mechanics-catalog.mjs";
import {
  normalizeSw25TriggerEvent, normalizeSw25TriggerKind, normalizeSw25ExcludedSpellEffectTypes
} from "../effects/trigger-engine.mjs";

/** Whether a value is a valid changes array of { key, value } entries. */
function isValidChanges(changes) {
  return Array.isArray(changes) && changes.every(change =>
    change && typeof change === "object" && !Array.isArray(change) &&
    typeof change.key === "string" && change.key.trim() !== "" &&
    change.value !== undefined
  );
}

/** Whether a value is a valid { choices: [non-empty changes arrays] } entry. */
function isValidChoices(choices) {
  return Array.isArray(choices) && choices.length > 0 &&
    choices.every(alternative => Array.isArray(alternative) && alternative.length > 0 && isValidChanges(alternative));
}

/**
 * The FIRST M04 binding of the spell that is allowed to drive riders:
 * `reviewState === "rule-validated"` with structured `changes`/`choices`
 * params. Legacy spells carry exactly one such binding (duplicate heuristic
 * rows stay `auto`/unstructured and are skipped); reviewed-but-unstructured
 * bindings (e.g. Field Protection II) never qualify.
 * @param {object|null} binding - the spell's binding entry from the catalogue.
 * @returns {{changes: Array<object>, choices: Array<Array<object>>|null}}
 */
function drivingM04Binding(binding) {
  for (const mechanic of binding?.mechanics ?? []) {
    if (mechanic?.id !== "M04") continue;
    if (mechanic.reviewState !== "rule-validated") continue;
    if (mechanic.provisional === true) continue;
    const params = mechanic.params ?? {};
    if (Array.isArray(params.changes) && isValidChanges(params.changes)) {
      return { changes: params.changes, choices: null };
    }
    if (isValidChoices(params.choices)) {
      return { changes: [], choices: params.choices };
    }
    // rule-validated but unstructured (heuristic prose params): inert until
    // the review transition records the structured riders.
  }
  return null;
}

/**
 * The FIRST M17 binding of the spell that is allowed to drive riders
 * (Phase 9, Task 11): `reviewState === "rule-validated"`, not provisional,
 * with structured `changes` params — a transformation whose reviewed text
 * states numeric modifiers that map onto already-implemented M04 change
 * destinations (skill checks, combat attributes). A narrative-only M17
 * binding (no numbers in its text) never qualifies: it stays inert, never
 * mechanized. M17 carries no `choices` alternatives (the reviewed table has
 * none); the destination catalog itself is pinned closed by the test suite —
 * no M17 delta may reference a destination outside the M04 catalog.
 * @param {object|null} binding - the spell's binding entry from the catalogue.
 * @returns {{changes: Array<object>}|null}
 */
function drivingM17Binding(binding) {
  for (const mechanic of binding?.mechanics ?? []) {
    if (mechanic?.id !== "M17") continue;
    if (mechanic.reviewState !== "rule-validated") continue;
    if (mechanic.provisional === true) continue;
    const params = mechanic.params ?? {};
    if (Array.isArray(params.changes) && isValidChanges(params.changes)) {
      return { changes: params.changes };
    }
    // rule-validated but narrative-only (no structured changes): a
    // transformation without numbers is never mechanized.
  }
  return null;
}

// ── Generic reviewed-binding behavior layer (Phase 3, M01/M02) ──────────────
//
// The same standing rule as the M04 riders: only `rule-validated` bindings
// with STRUCTURED params drive behavior; heuristic prose params and
// auto/reviewed bindings are inert. The M02 behavior keys define structure
// per key (a prose `bonusVsType`-style string can never qualify).

/** M02 keys whose presence (with a valid shape) may drive healing behavior. */
const M02_BEHAVIOR_KEYS = ["undeadInversion", "excludedTypes", "allowedTypes", "transfer", "mode"];

/** Whether the M02 params carry at least one well-shaped behavior key. */
function isValidM02BehaviorParams(params) {
  if (!params || typeof params !== "object" || Array.isArray(params)) return false;
  if (params.undeadInversion !== undefined && typeof params.undeadInversion !== "boolean") return false;
  for (const key of ["excludedTypes", "allowedTypes"]) {
    if (params[key] !== undefined &&
        !(Array.isArray(params[key]) && params[key].every(type => typeof type === "string" && type.trim() !== ""))) {
      return false;
    }
  }
  if (params.transfer !== undefined) {
    const transfer = params.transfer;
    if (!transfer || typeof transfer !== "object" || Array.isArray(transfer) ||
        !Number.isFinite(Number(transfer.min)) || !Number.isFinite(Number(transfer.max)) ||
        !Number.isFinite(Number(transfer.multiplier))) {
      return false;
    }
  }
  if (params.mode !== undefined && params.mode !== "manual" && params.mode !== "cast") return false;
  return M02_BEHAVIOR_KEYS.some(key => params[key] !== undefined);
}

/**
 * The FIRST M02 binding of the spell that is allowed to drive healing
 * behavior: `reviewState === "rule-validated"`, not provisional, with at
 * least one well-shaped behavior key. Heuristic prose rows (always `auto`)
 * and reviewed-but-unstructured bindings never qualify.
 * @param {string} spellName
 * @returns {object|null} A FRESH DEEP COPY of the driving params, or null.
 */
function drivingM02Binding(spellName) {
  const binding = bindingsForSpell(spellName);
  for (const mechanic of binding?.mechanics ?? []) {
    if (mechanic?.id !== "M02") continue;
    if (mechanic.reviewState !== "rule-validated") continue;
    if (mechanic.provisional === true) continue;
    const params = mechanic.params ?? {};
    if (isValidM02BehaviorParams(params)) return structuredClone(params);
  }
  return null;
}

/** Normalized free-text comparison key (monster-knowledge `nameKey` shape). */
const typeKey = value => String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Whether a monster's free-text `system.monsterType` matches one of the
 * binding's creature types. Matching is normalized-substring so the printed
 * classification spellings compose: "Constructs/Magitech" matches both
 * "construct" and "magitech"; plurals ("Daemons") match their singular.
 * Blank/unknown monsterType NEVER matches (Phase 3 decision 3: no
 * restriction without an express indication).
 * @param {string|null} monsterType - The actor's `system.monsterType`.
 * @param {string[]} types - Normalized creature-type list from a binding.
 * @returns {boolean}
 */
export function sw25CreatureTypeMatches(monsterType, types) {
  const value = typeKey(monsterType);
  if (!value || !Array.isArray(types)) return false;
  return types.some(type => {
    const key = typeKey(type);
    return key !== "" && value.includes(key);
  });
}

/**
 * The creature-type gate of the spell's reviewed M02 binding:
 * `excludedTypes` are unaffected by the spell; `allowedTypes` is the express
 * allowance that pokes holes into an exclusion (Earth Heal II pattern).
 * Both default to empty arrays; null when the binding drives no gate.
 * @param {string} spellName
 * @returns {{excludedTypes: string[], allowedTypes: string[]}|null}
 */
export function sw25SpellCreatureGate(spellName) {
  const params = drivingM02Binding(spellName);
  if (!params) return null;
  const excludedTypes = Array.isArray(params.excludedTypes) ? [...params.excludedTypes] : [];
  const allowedTypes = Array.isArray(params.allowedTypes) ? [...params.allowedTypes] : [];
  if (!excludedTypes.length && !allowedTypes.length) return null;
  return { excludedTypes, allowedTypes };
}

/**
 * Whether the target is excluded from the spell's effect: its monsterType
 * matches `excludedTypes` AND does not match `allowedTypes` (the express
 * allowance wins). Actors without a monsterType (characters, NPCs, fellows —
 * Humanoid by definition) are never excluded.
 * @param {object|null} target - Target Actor document or stub.
 * @param {{excludedTypes: string[], allowedTypes: string[]}|null} gate
 * @returns {boolean}
 */
export function sw25TargetIsExcluded(target, gate) {
  if (!gate || !gate.excludedTypes.length) return false;
  const monsterType = target?.system?.monsterType;
  if (!typeKey(monsterType)) return false;
  if (sw25CreatureTypeMatches(monsterType, gate.allowedTypes)) return false;
  return sw25CreatureTypeMatches(monsterType, gate.excludedTypes);
}

/**
 * The healing-behavior params of the spell's reviewed M02 binding (fresh
 * deep copy): `undeadInversion`, `excludedTypes`/`allowedTypes`, `transfer`
 * and `mode`. Null when nothing drives.
 * @param {string} spellName
 * @returns {object|null}
 */
export function sw25SpellHealingBehavior(spellName) {
  return drivingM02Binding(spellName);
}

// ── Trigger/response bindings (Phase 4, M14/M15) ─────────────────────────────
//
// The same standing rule as the M04/M02 layers: only `rule-validated`
// bindings with STRUCTURED trigger params drive behavior; heuristic prose
// rows (always `auto`) and reviewed-but-unstructured rows are inert until the
// review transition records the payload. The structured shape is the closed
// `system.trigger` payload of module/effects/trigger-engine.mjs (the drift
// anchor): event + kind from the closed vocabularies, plus the optional
// amount/matchers/uses/skipIfNoActions fields. `castingClassId` is null in
// every binding — it is CAST-TIME data (which class cast the spell) that the
// cast flow fills in (createCastEffects), because the Power-table resolution
// of a rolled `damage` response needs it.

/** Whether the params carry a well-shaped structured trigger payload. */
function isValidTriggerParams(params) {
  if (!params || typeof params !== "object" || Array.isArray(params)) return false;
  if (!normalizeSw25TriggerEvent(params.event) || !normalizeSw25TriggerKind(params.kind)) return false;
  if (params.amount !== undefined && params.amount !== null &&
    (typeof params.amount !== "number" || !Number.isFinite(params.amount) || params.amount < 0)) return false;
  for (const key of ["damageTypes", "sourceTypes"]) {
    const list = params[key];
    if (list !== undefined && list !== null &&
      !(Array.isArray(list) && list.every(entry => typeof entry === "string" && entry.trim() !== ""))) return false;
  }
  if (params.excludedEffectTypes !== undefined && params.excludedEffectTypes !== null
    && normalizeSw25ExcludedSpellEffectTypes(params.excludedEffectTypes) === undefined) return false;
  if (params.uses !== undefined && params.uses !== null &&
    (typeof params.uses !== "number" || !Number.isInteger(params.uses) || params.uses < 1)) return false;
  if (params.skipIfNoActions !== undefined && params.skipIfNoActions !== null && typeof params.skipIfNoActions !== "boolean") return false;
  if (params.castingClassId !== undefined && params.castingClassId !== null && typeof params.castingClassId !== "string") return false;
  return true;
}

/**
 * The FIRST M14/M15 binding of the spell that is allowed to drive a trigger
 * response: `reviewState === "rule-validated"`, not provisional, with
 * well-shaped structured trigger params. The canonical event/kind spellings
 * and the closed 8-key payload shape are produced HERE so no consumer ever
 * sees a non-canonical payload.
 * @param {string} spellName
 * @returns {object|null} A FRESH canonical trigger payload, or null.
 */
function drivingTriggerBinding(spellName) {
  const binding = bindingsForSpell(spellName);
  for (const mechanic of binding?.mechanics ?? []) {
    if (mechanic?.id !== "M14" && mechanic?.id !== "M15") continue;
    if (mechanic.reviewState !== "rule-validated") continue;
    if (mechanic.provisional === true) continue;
    const params = mechanic.params ?? {};
    if (!isValidTriggerParams(params)) continue;
    return {
      event: normalizeSw25TriggerEvent(params.event),
      kind: normalizeSw25TriggerKind(params.kind),
      amount: params.amount ?? null,
      damageTypes: Array.isArray(params.damageTypes) ? [...params.damageTypes] : null,
      sourceTypes: Array.isArray(params.sourceTypes) ? [...params.sourceTypes] : null,
      excludedEffectTypes: Array.isArray(params.excludedEffectTypes)
        ? normalizeSw25ExcludedSpellEffectTypes(params.excludedEffectTypes) : null,
      uses: params.uses ?? null,
      skipIfNoActions: params.skipIfNoActions ?? null,
      castingClassId: typeof params.castingClassId === "string" && params.castingClassId.trim() !== "" ? params.castingClassId : null
    };
  }
  return null;
}

/**
 * The spell's rule-validated trigger payload (Phase 4, M14/M15): the
 * damage-time kinds (reduce/immunity/absorb/reflect) execute in the damage
 * pipeline, the timed kinds (heal/damage) in the duration engine — both key
 * on the persistent effect's `system.trigger`, which the cast flow builds
 * from this payload.
 * @param {string} spellName
 * @returns {object|null} A FRESH canonical trigger payload, or null.
 */
export function sw25SpellTrigger(spellName) {
  return drivingTriggerBinding(spellName);
}

/** Whether the M01 params carry a well-shaped `bonusVsType` rider. */
function isValidBonusVsTypeParams(params) {
  if (!params || typeof params !== "object" || Array.isArray(params)) return false;
  const bonus = params.bonusVsType;
  if (!bonus || typeof bonus !== "object" || Array.isArray(bonus)) return false;
  if (!Array.isArray(bonus.types) || !bonus.types.length || !bonus.types.every(type => typeof type === "string" && type.trim() !== "")) return false;
  return Number.isFinite(Number(bonus.value));
}

/**
 * The damage type bonus of the spell's reviewed M01 binding: `bonusVsType`
 * adds `value` damage against targets of the listed creature types (Cremation
 * pattern, CR II p. 136: "+5 ... even if the target succeeds in resisting").
 * Only `rule-validated`, non-provisional, STRUCTURED params drive; heuristic
 * prose rows (always `auto`) never qualify. Null when nothing drives.
 * @param {string} spellName
 * @returns {{types: string[], value: number, onResist: boolean}|null} A FRESH copy.
 */
export function sw25SpellDamageTypeBonus(spellName) {
  const binding = bindingsForSpell(spellName);
  for (const mechanic of binding?.mechanics ?? []) {
    if (mechanic?.id !== "M01") continue;
    if (mechanic.reviewState !== "rule-validated") continue;
    if (mechanic.provisional === true) continue;
    const params = mechanic.params ?? {};
    if (!isValidBonusVsTypeParams(params)) continue;
    const bonus = params.bonusVsType;
    return { types: [...bonus.types], value: Number(bonus.value), onResist: bonus.onResist !== false };
  }
  return null;
}

/**
 * Transfer HP math from the binding's structured `transfer` shape
 * (sw25.wikidot.com/spell:transfer-hp — the entry is not in the project
 * rulebooks): the caster pays `amount` HP and the doubled total is divided
 * equally across the targets, ROUNDED DOWN ("divided equally between them
 * (rounded down)") — the split remainder is lost.
 * @param {{min: number, max: number, multiplier: number, split: string}|null} transfer
 * @param {number|string} amount - HP the caster chooses to pay.
 * @param {number} targetCount
 * @returns {{paid: number, total: number, perTarget: number[]}|null} Null on
 *   invalid input (out-of-range amount, non-numeric, no targets, no shape).
 */
export function sw25TransferHealingMath(transfer, amount, targetCount) {
  if (!transfer || typeof transfer !== "object" || Array.isArray(transfer)) return null;
  const min = Number(transfer.min);
  const max = Number(transfer.max);
  const multiplier = Number(transfer.multiplier);
  if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(multiplier)) return null;
  const chosen = Number(amount);
  if (!Number.isFinite(chosen) || chosen < min || chosen > max) return null;
  const count = Number(targetCount);
  if (!Number.isInteger(count) || count < 1) return null;
  const paid = Math.ceil(chosen);
  const total = paid * multiplier;
  const perTarget = Array.from({ length: count }, () => Math.floor(total / count));
  return { paid, total, perTarget };
}

/**
 * The numeric-modifier riders a spell's REVIEWED bindings drive: the M04
 * numeric-modifier bindings first, then the M17 transformation deltas (Phase 9,
 * Task 11) whose reviewed text states numeric modifiers over the SAME M04
 * change destinations — the existing numeric-modifier machinery, no new
 * engine.
 * @param {string} spellName
 * @returns {{changes: Array<{key: string, type?: string, value}>, choices: Array<Array<object>>|null, source: "binding"|"none"}}
 *   `changes` is a fresh copy (never the stored array); `choices` is null for
 *   plain changes entries and a fresh deep copy for choices entries; `source`
 *   is "none" when nothing drives riders for the spell.
 */
export function sw25SpellRiders(spellName) {
  const binding = bindingsForSpell(spellName);
  const driving = drivingM04Binding(binding);
  if (!driving) {
    // Phase 9 (Task 11): a driving M17 transformation delta rides the SAME
    // riders shape (changes only — M17 carries no choices alternatives).
    const transformation = drivingM17Binding(binding);
    if (!transformation) return { changes: [], choices: null, source: "none" };
    return { changes: transformation.changes.map(change => ({ ...change })), choices: null, source: "binding" };
  }
  if (driving.choices) {
    return { changes: [], choices: driving.choices.map(alternative => alternative.map(change => ({ ...change }))), source: "binding" };
  }
  return { changes: driving.changes.map(change => ({ ...change })), choices: null, source: "binding" };
}

/**
 * Clean Clothes' resistance bonus is scoped to the exact selected Actor Item
 * and to poison/disease effects. It deliberately does not require `equipped`:
 * the printed rule also allows the cloth to touch skin. The selected Item
 * must still be owned by this Actor when the check is made.
 *
 * @param {object} actor Target Actor.
 * @param {"fortitude"|"willpower"} resistanceKey Check characteristic.
 * @param {string|null} effectType Originating spell's normalized effect type.
 * @returns {number} The applicable modifier (0 or +1).
 */
export function sw25CleanClothesResistanceBonus(actor, resistanceKey, effectType) {
  const binding = bindingsForSpell("Clean Clothes");
  const m04 = binding?.mechanics?.find(row => row?.id === "M04");
  const m20 = binding?.mechanics?.find(row => row?.id === "M20");
  if (m04?.reviewState !== "rule-validated" || m20?.reviewState !== "rule-validated"
    || m04.provisional === true || m20.provisional === true) return 0;
  const types = m04.params?.effectTypes;
  const resistances = m04.params?.resistances;
  if (!Array.isArray(types) || !types.includes(effectType)
    || !["fortitude", "willpower"].includes(resistanceKey)) return 0;
  const bonusText = resistances?.[resistanceKey === "fortitude" ? "Fortitude" : "Willpower"]?.[0];
  if (bonusText !== "+1") return 0;
  const items = actor?.items instanceof Map
    ? [...actor.items.values()]
    : Array.isArray(actor?.items)
      ? actor.items
      : Array.isArray(actor?.items?.contents) ? actor.items.contents : [];
  const itemUuids = new Set(items
    .filter(item => item && ["equipment", "armour"].includes(item.type) && typeof item.uuid === "string")
    .map(item => item.uuid));
  const effects = actor?.effects instanceof Map
    ? [...actor.effects.values()]
    : Array.isArray(actor?.effects)
      ? actor.effects
      : Array.isArray(actor?.effects?.contents) ? actor.effects.contents : [];
  return effects.some(effect =>
    effect?.type === "sw25Effect" && effect.disabled !== true && effect.active !== false
    && effect.system?.family === "Clean Clothes"
    && typeof effect.system?.cleanClothesItemUuid === "string"
    && itemUuids.has(effect.system.cleanClothesItemUuid)
  ) ? 1 : 0;
}

/**
 * Whether a reviewed binding opens the persistent-component gate: structured
 * M04 `changes`/`choices` (INCLUDING the empty duration-only reminder form) or
 * a driving M17 transformation delta (Phase 9, Task 11). This is the
 * binding-layer clause of `hasCastPersistentComponent`.
 * @param {string} spellName
 * @returns {boolean}
 */
export function sw25HasSpellRiders(spellName) {
  const binding = bindingsForSpell(spellName);
  return drivingM04Binding(binding) !== null || drivingM17Binding(binding) !== null;
}

// ── Concealment bindings (Phase 9, M16) ─────────────────────────────────────
//
// The same standing rule as the M04/M02/M14 layers: only `rule-validated`
// bindings with STRUCTURED concealment params drive behavior; heuristic prose
// rows (always `auto`) and unstructured rows stay inert. The structured shape
// is `{ concealment: { blocks, stateId } }` and it MUST match the canonical
// state of the same id in module/effects/concealment.mjs (the drift anchor:
// no consumer ever sees a composition the closed catalog does not define).

import { SW25_CONCEALMENT_STATES, normalizeSw25ConcealmentValue } from "../effects/concealment.mjs";

/**
 * The FIRST M16 binding of the spell that is allowed to drive concealment:
 * `reviewState === "rule-validated"`, not provisional, with a well-shaped
 * `{ stateId, blocks }` payload whose blocks equal the canonical catalog
 * state's blocks.
 * @param {string} spellName
 * @returns {{stateId: string, blocks: string[]}|null} A FRESH copy, or null.
 */
function drivingM16Binding(spellName) {
  const params = drivingM16BindingParams(spellName);
  if (!params) return null;
  const state = SW25_CONCEALMENT_STATES.find(entry => entry.id === params.concealment.stateId);
  return { stateId: state.id, blocks: [...state.blocks] };
}

/**
 * The params object of the FIRST driving M16 binding (same gates as
 * `drivingM16Binding`: rule-validated, not provisional, canonical concealment
 * payload over the closed catalog). Null when no binding drives.
 * @param {string} spellName
 * @returns {object|null}
 */
function drivingM16BindingParams(spellName) {
  const binding = bindingsForSpell(spellName);
  for (const mechanic of binding?.mechanics ?? []) {
    if (mechanic?.id !== "M16") continue;
    if (mechanic.reviewState !== "rule-validated") continue;
    if (mechanic.provisional === true) continue;
    const params = mechanic.params ?? {};
    const concealment = params.concealment;
    if (!concealment || typeof concealment !== "object" || Array.isArray(concealment)) continue;
    const normalized = normalizeSw25ConcealmentValue(concealment);
    if (!normalized || normalized.invalid === true || (normalized.unknown?.length > 0)) continue;
    const state = SW25_CONCEALMENT_STATES.find(entry => entry.id === concealment.stateId);
    if (!state) continue;
    const canonical = normalized.blocks.length === state.blocks.length
      && normalized.blocks.every((type, index) => type === state.blocks[index]);
    if (!canonical) continue;
    return params;
  }
  return null;
}

/**
 * The spell's reviewed concealment payload (Phase 9, M16): the blocked
 * perception types the cast's persistent effect carries on
 * `system.concealment`. Only rule-validated bindings whose payload equals the
 * canonical catalog state drive; null when the spell drives none.
 * @param {string} spellName
 * @returns {{stateId: string, blocks: string[]}|null}
 */
export function sw25SpellConcealment(spellName) {
  return drivingM16Binding(spellName);
}

// ── Skill-check activation (Phase 9, Task 7) ────────────────────────────────
//
// A binding whose TEXT demands a skill check to activate the spell carries
// `requiredCheck: { skill, difficulty }` on the SAME driving M16 binding.
// The Phase 9 directives bound the machinery: a check is never invented (no
// binding states one today — Task 1 review), and a success threshold is never
// fabricated — a spec without a rules-given numeric `difficulty` is inert.
// The automatic success/failure detection (natural double 6 / double 1,
// CR I pp. 116-118) rides on top in the cast flow.

import { SKILL_DEFINITION_MAP } from "./skill-definitions.mjs";

/**
 * Validate and normalize a `requiredCheck` spec. The skill must be a real
 * key of the central skill catalog (module/rules/skill-definitions.mjs) and
 * the difficulty a finite number — the threshold the rules text states.
 * @param {unknown} value
 * @returns {{skill: string, difficulty: number}|null} A FRESH spec, or null.
 */
export function normalizeSw25RequiredCheck(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const skill = typeof value.skill === "string" ? value.skill.trim() : "";
  if (skill === "" || !SKILL_DEFINITION_MAP.has(skill)) return null;
  const difficulty = Number(value.difficulty);
  if (!Number.isFinite(difficulty)) return null;
  return { skill, difficulty };
}

/**
 * The spell's rules-stated activation check (Phase 9, Task 7), read from the
 * driving M16 binding's `requiredCheck` params. Null when the binding states
 * none (the ordinary case — no check is ever fabricated).
 * @param {string} spellName
 * @returns {{skill: string, difficulty: number}|null}
 */
export function sw25SpellActivationCheck(spellName) {
  const params = drivingM16BindingParams(spellName);
  if (!params) return null;
  return normalizeSw25RequiredCheck(params.requiredCheck);
}

// ── Mind/communication markers (Phase 9, Task 10, M19) ──────────────────────
//
// The reviewed M19 rows carry the structured marker params (`kind`,
// `persistentMarker`, `markerAnchor`). A binding with `persistentMarker: true`
// promotes its persistent marker through the STANDARD persistent-effect path
// (the cast's sw25Effect — same family/castId/duration); a row without a
// marker (Mindread — one question immediately after casting) drives nothing:
// no effect document, no question dialog, no answer transport.

/**
 * The spell's reviewed mind marker (Phase 9, Task 10): the FIRST driving M19
 * binding — rule-validated, not provisional, `persistentMarker === true` with
 * a known markerAnchor. Null when the spell carries no marker.
 * @param {string} spellName
 * @returns {{kind: string, markerAnchor: "caster"|"target"|"area"}|null}
 */
export function sw25SpellMindMarker(spellName) {
  const binding = bindingsForSpell(spellName);
  for (const mechanic of binding?.mechanics ?? []) {
    if (mechanic?.id !== "M19") continue;
    if (mechanic.reviewState !== "rule-validated") continue;
    if (mechanic.provisional === true) continue;
    const params = mechanic.params ?? {};
    if (params.persistentMarker !== true) continue;
    const anchor = params.markerAnchor;
    if (anchor !== "caster" && anchor !== "target" && anchor !== "area") continue;
    return {
      kind: typeof params.kind === "string" ? params.kind : "",
      markerAnchor: anchor
    };
  }
  return null;
}
