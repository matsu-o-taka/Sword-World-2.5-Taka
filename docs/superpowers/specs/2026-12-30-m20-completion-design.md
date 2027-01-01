# M20 completion — staged design (scope revised)

## Intent and approved scope

Complete M20 as a **mechanic family**, not as a requirement to implement every
spell that was heuristically or historically classified under M20. First
source-audit and classify the remaining rows; then verify existing M05/M14
coverage; then implement Vampiric Weapon and Resistant Clothes by extending
existing M20 and defensive mechanisms only where the audit proves a gap.
Reclassified spells are recorded with their real mechanic family and
implementation status, but their other-family implementation is outside this
M20 closure.

Existing weapon enchantments remain actor-scoped `sw25Effect` payloads
resolved against the actual attack. Spell casts do not mutate equipped Items.
Clean Clothes is the explicit exception to broad Actor-level equipment
following: its benefit remains attached to the exact cloth/garment selected
when cast.

## Source review and current coverage findings

The following printed text was checked in the local source PDFs. The listed
coverage findings come from the current binding data and consumer code.

| Spell | Printed rule verified | Current binding/consumer coverage |
|---|---|---|
| Clean Clothes | A specific touched cloth/garment is cleaned and repaired. For one day, wearing that enchanted cloth or having it touch skin grants +1 Fortitude and +1 Willpower against poison and disease effects. | **Not implemented.** The current M05 `poisoned` binding is incorrectly marked `rule-validated`; a second `diseased` row is heuristic. The curated M05 application table correctly applies no condition for Clean Clothes. M04 has only an `auto` Fortitude +1 prose row, no Willpower, no poison/disease check context, and no garment identity. M05 condition applications are not the right consumer for resistance bonuses. |
| Sacred Shield | For 18 rounds, the target takes 3 less physical damage from Barbarous and Undead attackers. | **Mostly implemented through M14, not M20.** `†Sacred Shield` already has a rule-validated structured `damageTaken/reduce 3/physical/{barbarous,undead}` binding. `sw25SpellTrigger` reads it; the damage pipeline matches the transported source creature type and applies the reduction. However, character weapon damage carries an embedded weapon Item UUID, while `rollMonsterWeaponDamage` builds context from a plain combat-style object without the monster Actor UUID. That path cannot match `sourceTypes`; it needs the source identity carried before declaring coverage complete. Existing trigger tests pin the exact Sacred Shield payload but do not by themselves prove all real attack entry points provide source identity. |
| Vampiric Weapon | For 18 rounds, the target's melee weapon is treated as a curse-type magical weapon that deals physical damage. If the target deals physical damage to another character with it during the duration, the target can regain HP equal to damage dealt. Recovery may happen on each eligible attack during the duration. | **Not implemented.** The M20 row is auto/empty; an M05 `cursed` condition row is heuristic and does not model a weapon's damage element. The existing M20 payload supports melee scope, magical treatment, and the canonical `curse` element; M14's current trigger runs on damage received, not damage dealt. Per the approved source ruling, detailed Effect text takes precedence over the ambiguous summary's “once”; there is no once-per-casting cap. |
| Resistant Clothes | For 18 rounds, when the target wears nonmetallic armour, Defense is +1; damage from spells other than poison, disease, curse, or psychic is reduced by 1; the armour is immune to Defense-reducing effects, with the GM deciding eligible effects. | **Not implemented.** Existing M04/M05/M14 rows are heuristic and inert. The Defense ledger and damage-time M14 reducer are usable foundations, but current M14 matchers have no spell `effectType` exclusions, and the armour schema/defense calculation has no verified metal/nonmetal discriminator. `armour.system.metallic` is the approved discriminator: `true` means metal; `false` or absent means nonmetal. |
| Create Weapon | Transforms the caster's magisphere into a selected magical melee weapon from the nonmagical A-Rank-or-lower list; it appears in hand, can be passed, cannot cast Magitech while transformed, and lasts six rounds. | Already has a rule-validated **M17 transformation** row with no numeric changes. Its M20 row is heuristic; no M10 creation behavior is implemented for this Item. Classification is M10 + M17, not the weapon-enchantment consumer. |
| Pile Shooter | A medium magisphere transforms into a melee weapon in a free arm; the caster chooses wedge or ball. It performs one attack, and the magisphere is destroyed when it fires. | Present in the corpus as `⏩Pile Shooter` with canonical key `pile shooter`; its current M20 row is heuristic. Reclassify it as M10 + M17 and record the one-use attack/magisphere-destruction behavior as pending in its actual family. No implementation is in scope here. |
| Create Golem | Builds and animates a golem; casting takes one hour, duration one day, with creation and control governed by the golem rules. | Already has a rule-validated structured M10 class-B creation row. Its M20 row is a stale rule-validated empty heuristic promotion and should be demoted/reclassified. Actor creation/control is Phase 7/M10/M27 work, not an M20 enchantment requirement; current Phase 7 actor-creation work remains incomplete. |
| Delude Enchantment | Permanently conceals or disguises some/all of an effect's information against Analyze Enchantment; the outcome is determined by the opposed analysis check. It does not change the enchanted equipment. | M20 and M13/M18 associations are currently heuristic/inert. Classify the concealment/analysis relationship under the information/illusion families with source citations; do not implement it in M20. Analyze Enchantment is already a rule-validated M18 information-reveal entry. |

### Clean Clothes: required handling

- Correct the false M05 condition application association; Clean Clothes does
  not apply a `poisoned` or `diseased` condition. Keep cleaning and repair as
  manual outcomes.
- Review the M04 row against the printed text and structure both +1 resistances
  only if the consumer can check the incoming spell's poison/disease
  `effectType`. Do not make the bonus unconditional for all Fortitude or
  Willpower checks.
- Add the M20 equipment-target association needed to keep the benefit tied to
  the exact enchanted garment/cloth. A cast on one garment must not grant the
  benefit from another equipped garment. Do not model it as the general
  weapon-enchantment payload.
- Preserve the one-day duration and contact/wearing condition from the printed
  entry. If the system cannot reliably establish the selected Item or whether
  it touches the target's skin, keep that part manual rather than broadening
  the effect.

### Sacred Shield: required handling

- Preserve the existing M14 binding and damageTaken reducer; do not add a
  duplicate M20 reduction.
- Carry the attacking monster Actor UUID from the fixed-value monster damage
  entry point into the frozen damage context. Confirm that embedded weapon
  Item UUIDs resolve to their owning Actor for character weapon attacks and
  that missing/unknown source identity conservatively does not match.
- After that targeted source-context fix/test, Sacred Shield needs no new
  defensive subsystem.

## Vampiric Weapon: proposed behavior and source ambiguity

Full Effect text at **CR II p. 328** and the restatement at **Magus Arts p. 122**
say, in substance: when the target makes a melee attack, the weapon is treated
as a curse-type magic weapon that deals physical damage; if the target deals
physical damage with it during the duration, the target can regain HP equal to
the damage dealt. The duration is 3 minutes (18 rounds), resistance Optional,
and cost MP4.

The detailed Effect text contains **no explicit `uses` limit** and does not say
"once per spell" or "once per attack." The summary line on Magus Arts p. 122
does say recovery occurs "once," but does not define its frequency. The
approved ruling is that the detailed Effect text takes precedence: recovery
can occur on each eligible physical-damage application during the duration.
There is no per-casting recovery limit; only technical idempotency prevents a
duplicate recovery from the same damage application.

Implementation shape, subject to the frequency ruling below:

- Extend the structured M20 equipment-enchantment payload with a reviewed
  recovery-on-physical-damage-dealt capability. Keep `scope: "melee"`,
  magical-weapon treatment, `element: "curse"`, and physical damage
  classification separate.
- Carry a stable damage-card/application identity and the attacker Actor
  identity through the damage application request. Resolve recovery from the
  final physical damage actually applied after Defense and other reductions;
  zero actual damage grants no recovery. Clamp HP through the existing
  resource-maximum/recovery contracts.
- Make one damage-card/application identity eligible for recovery at most
  once. A repeated application of the same card may not duplicate recovery.
  Any persistent idempotency state is written through EffectService, not a
  direct document mutation. It is not a rules-based use limit and must not
  consume or expire the enchantment.
- Preserve the rolled damage context and avoid re-reading current enchantments
  after the attack has been rolled.

## Resistant Clothes: proposed extension, not a new subsystem

- Model its target-scoped M20 effect as requiring an equipped **nonmetallic**
  armour Item. It gives Defense +1 only while that requirement is met.
- Reuse the damageTaken reducer for eligible spell damage −1, extending its
  source matcher only enough to read the incoming spell's verified
  `effectType` and exclude poison, disease, curse, and psychic. Physical and
  non-spell damage do not qualify for this clause.
- Reuse the existing Defense-resolution path where possible. Do not apply a
  generic `combat.defense +1` ledger change to characters without eligible
  armour.
- Add the optional boolean `system.metallic` property to armour Items:
  `true` means metallic; `false` or absent means nonmetallic. Resistant
  Clothes checks this property on the equipped armour. There is no unknown
  state, cast-time selector, or GM confirmation.
- The importer sets `metallic` from the original wiki category (`items:metal-armor`
  vs `items:nonmetallic-armor`). Existing armour Items are updated from their
  folder/category classification while changing only this property. Shields
  are not classified as armour by this field.
- The immunity to Defense-reducing effects remains GM-managed until a
  source-backed closed set and a real consumer are established. The rule text
  explicitly reserves eligibility judgment to the GM.

## Reclassification and scope boundary

| Candidate | Correct family disposition | M20 implementation? |
|---|---|---|
| Create Weapon | M10 creation + M17 transformation | No; record M10/M17 coverage and pending lifecycle/attack integration. |
| Pile Shooter | M10 creation + M17 transformation; its one-use attack and magisphere destruction are recorded as pending spell-specific attack/lifecycle behavior | No; preserve its existing canonical corpus entry, reclassify it, and record implementation dependencies/status. |
| Create Golem | M10 creature creation + M27 control | No; preserve M10 binding, demote stale M20 row, record Phase 7/M27 work pending. |
| Delude Enchantment | M18 information concealment/analysis contest; consider M17 only if the printed classification specifically requires illusion/disguise semantics | No; record the source-backed classification and the current Analyze Enchantment status. |
| Sacred Shield | M14 damage-time defense | No new M20 payload; fix/verify source identity coverage. |
| Clean Clothes | M20 exact garment enchantment + conditional M04 resistance modifiers; no applied M05 condition | Yes, only after item-specific and poison/disease gating are reliable. |
| Vampiric Weapon | M20 melee enchantment plus repeatable damage-dealt recovery capability | Yes, with same-application idempotency and no per-casting cap. |
| Resistant Clothes | M20 worn-armour requirement, Defense, and spell-damage protection; M14 damage reduction reuse | Yes, within the defensive extensions described above. |

The implementation plan will reconcile every remaining M20 row and any
additional actual equipment candidates in the source corpus. A row is
promoted only with structured, printed-rule-verified parameters. Reclassification
records whether the other-family behavior is implemented, partial, blocked,
or pending; it does not pull that work into M20.

## Approaches considered

1. **Selected: staged capabilities and shared consumers.** Keep M20
   enchantment data strict; add only verified, narrowly typed M20 fields.
   Reuse M04/M14 consumers for resistance and damage mitigation, fixing
   source-context gaps where they exist. This follows the requested order and
   avoids duplicate subsystems.
2. Expand `equipmentEnchantment` into a general arbitrary effect object.
   Rejected: it mixes equipment treatment, spell resistance, defensive
   conditions, and damage-triggered HP recovery and weakens validation.
3. Implement all rows previously labelled M20 as one M20 engine.
   Rejected: Create Golem, Create Weapon, Pile Shooter, and Delude Enchantment
   have distinct creation/transformation/information mechanics and are
   explicitly outside this family's implementation closure.

## Cross-cutting constraints

- Foundry v14 only; consult local official v14 API docs before using document,
  dialog, or combat APIs.
- Use `sw25Effect` and EffectService for persistent state; never use native
  ActiveEffects for these mechanics and never bypass the `removeSw25Effect`
  write guard.
- Preserve existing Actor/Item schemas and compendium compatibility. Schema
  additions must be optional and strictly validated.
- Permanent equipment properties remain separate from temporary spell
  effects. Add a permanent Item field only when a concrete in-scope mechanic
  requires it, the printed rules justify it, and current data has no adequate
  representation.
- No external content dependency, compatibility bump, commit, push, release,
  or deployment without separate authorization.
- Preserve the established always-cast behavior except where printed target
  or casting prerequisites prevent attempting the spell.
- Preserve the uncommitted M20c work on a feature branch. Use RED→GREEN tests
  per behavior, focused suites, and `npm run check`. Live validation uses
  temporary fixtures and restores the original FoundryPortable system.
- Reports belong in `D:\Foundry Assets\reports\sw25-taka\`, outside the module.

## Completion criteria

M20 is closed when:

1. All remaining M20 rows and discovered actual equipment candidates have
   source-backed family dispositions in the review ledger/report.
2. Clean Clothes' M05 false positive is corrected and its item-specific M20
   coverage is implemented only to the verified boundary.
3. Sacred Shield's already implemented M14 behavior is covered on all relevant
   damage entry points without duplicate reduction.
4. Vampiric Weapon and Resistant Clothes use structured `rule-validated`
   bindings, shared consumers where possible, tests for positive and negative
   paths, and EffectService lifecycle for state.
5. Reclassified spells have coverage status and dependencies recorded; their
   full implementation is not misrepresented as part of M20 closure.
6. Existing weapon behavior remains green in the complete check chain.
7. Any live validation leaves no temporary world data and restores the
   original installed system.

## Functional decisions resolved

- Vampiric Weapon recovery applies on each eligible physical-damage
  application during the active duration; the detailed Effect text takes
  precedence over the ambiguous summary wording. The effect is not consumed.
- Resistant Clothes uses `armour.system.metallic`: `true` is metallic; `false`
  or absent is nonmetallic. The importer derives the value from the original
  wiki category, and existing armour Items are updated from their folder
  classification. No unknown-material state or cast-time GM choice exists.
