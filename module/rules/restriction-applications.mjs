// Sword World 2.5 - Curated spell -> applied-restriction table (Phase 5
// enforcement, Task 7 / M06-M07).
//
// WHY A CURATED TABLE
// The Phase 0 catalogue (module/data/spell-mechanics-bindings.json) binds a
// handful of spells to the M06/M07 restriction mechanics, but a binding is
// COVERAGE (the mechanic is mentioned), not an authored payload: the
// EffectService requires a concrete, validated `system.restriction` payload
// (module/effects/restrictions.mjs) and the enforcement hooks (cast, attack/
// feat, movement — Tasks 4-6) enforce only what a stored payload declares.
// This table supplies the payload for the spells whose printed Effect text
// VERIFIABLY restricts the target, mirroring the Phase 1 condition table
// (module/rules/condition-applications.mjs): every row carries its source
// citation, and adding an entry is a review-ledger change (provenance is
// never reinterpreted silently).
//
// VERIFIED ROWS (each quoted from the printed page; physical page = printed
// page in Core Rulebook II):
//
// Bind Operation — Core Rulebook II p. 137:
//   "Bind Operation ... MP 8 ... Tar. 1 Character X ... Range/Area 2(30m)/
//    Target ... Duration 3 minutes (18 r) ... Resistance Temporary ...
//    Sum. Restrict the movement of the target. Eff. The target can only
//    select Limited Move as the move, and all action checks (see CR I,
//    p. 155) are modified by a -2 penalty. A character whose race is
//    runefolk, or construct or magitech monsters, receives a -2 penalty to
//    Willpower for this spell."
//
//   MAPPING RULING (mode "immobile", NOT "limited" + meters): the book prints
//   NO meter budget for this spell, and "Limited Move" is not a meter value —
//   it is the movement type defined in Core Rulebook I p. 125:
//     "Limited Move: Do not change the area you occupy, and stay where you
//      are. All Major and Minor Actions are possible."
//   The same page equates it with not moving at all:
//     "Characters who cannot move do not need to select a movement type and
//      can perform Major and Minor Actions, just as if they had selected
//      Limited Move."
//   A `limited` payload would therefore need an INVENTED meter value (none is
//   printed; the validator requires a finite number > 0) or a falsified 0.
//   `immobile` expresses the printed rule exactly: the target's MOVE action
//   is blocked (mode immobile, module/effects/movement-restrictions.mjs),
//   while casting, attacks and other actions stay legal — matching "all
//   action checks ... -2 penalty" (a modifier, enforced by the M04 rider,
//   not a prohibition). The -2 action-check rider itself is the spell's M04
//   binding (review ledger, CR II p. 137) and rides the same effect as a
//   `changes` entry; the Willpower penalty against runefolk/construct/
//   magitech is a resistance-modification rule, not a stored restriction.
//
// Distraction — Core Rulebook II p. 178:
//   "Distraction ... MP 3 ... Tar. 1 Character X ... Range/Area 1(10m)/
//    Target ... Duration 10 seconds (1 r) ... Resistance Neg. ... Type
//    Psychic. Sum. Stirs the target's mind with chaotic thoughts. Eff. The
//    target's concentration is broken. Furthermore, the target cannot cast
//    spells for the duration (but may take any other action freely)."
//
//   The spellcast facet targets the AFFECTED character: the effect is created
//   on the target (the cast flow's application payload), so the stored
//   payload restricts exactly the character who may not cast.
//
// NOTE ON THE PHASE 0 LEDGER: the plan draft attributed an M07 limited-move
// binding ("wheeled Limited Move +2m") to Bind Operation; that ledger row
// belongs to Grease. Bind Operation's ledger entry carries only the M04
// action-check rider — the curated row here is what supplies its restriction
// payload.
//
// Deliberately absent: every other restriction-carrying M06/M07 binding in
// the Phase 0 ledger (module/data/spell-mechanics-bindings.json) — exactly
// the thirteen M07 `kind: "restriction"` rows, in ledger order, the closed
// candidate checklist for the next curation pass:
//   Sacred Jail, Wire Anchor, Water Binding, Lightning Bind, Shock Bomb,
//   Mind Crush, Mother Cloak, Savage Discord, Panic Run, Slow, Nap,
//   Remote Doll, Anaconda Constrictor.
// Their printed Effect texts still need per-spell verification against the
// sources before a row may be authored; the framework (validator, service,
// enforcement) accepts them the moment a cited row or a GM-authored payload
// exists. Every other M06/M07-catalogued row carries no restriction payload
// and stays out of this table's scope by construction: movement
// modes/speeds/forced movement (flight, levitation, walking, Haste, Slow's
// speed row, Current, Sink, ...), and M06 scope notes (e.g. Confusion's
// ">1-min checks canceled, Targeting suppressed", Grease's wheeled
// limited-move note, Berserk's spellcasting scope — enforced through the
// condition table instead).

import { canonicalSpellName } from "./spell-data.mjs";

/**
 * Restriction-driving spell applications, keyed by the canonical lowercase
 * spell name. Each entry carries the validated-shape restriction payload
 * (facet/mode/moveLimitMeters/note, module/effects/restrictions.mjs
 * vocabularies) and the source citation. The payload rides the ONE persistent
 * effect the cast creates on each affected target (same castId, same
 * duration), so Dispel/Wordbreak remove the restriction together with the
 * spell.
 * @type {Readonly<Record<string, {facet: string, mode?: string,
 *   moveLimitMeters?: number, note?: string, citation: string}>>}
 */
export const SW25_SPELL_RESTRICTION_APPLICATIONS = Object.freeze({
  // "The target can only select Limited Move as the move" — Temporary,
  // 3 minutes (18 rounds). NO meter budget is printed; see the mapping
  // ruling in the header (immobile = the printed stay-in-place rule).
  "bind operation": Object.freeze({
    facet: "move",
    mode: "immobile",
    citation: "Core Rulebook II p. 137"
  }),
  // "the target cannot cast spells for the duration (but may take any other
  // action freely)" — Neg, 10 seconds (1 round).
  distraction: Object.freeze({
    facet: "spellcast",
    citation: "Core Rulebook II p. 178"
  })
});

/**
 * The restriction payload a spell imposes on its target, as a fresh
 * validated-shape copy per call (mutating the copy never corrupts the curated
 * source data), or null when the spell drives none. The citation is
 * provenance metadata, never payload data: only the payload fields are
 * handed out. Action markers (⏩/△) and case are canonicalized away.
 * @param {string} spellName
 * @returns {{facet: string, mode?: string, moveLimitMeters?: number,
 *   note?: string}|null}
 */
export function sw25SpellRestrictionFor(spellName) {
  const key = canonicalSpellName(spellName ?? "").name.trim().toLocaleLowerCase();
  const entry = SW25_SPELL_RESTRICTION_APPLICATIONS[key];
  if (!entry) return null;
  const payload = { facet: entry.facet };
  if (entry.mode !== undefined) payload.mode = entry.mode;
  if (entry.moveLimitMeters !== undefined) payload.moveLimitMeters = entry.moveLimitMeters;
  if (entry.note !== undefined) payload.note = entry.note;
  return payload;
}
