# Sword World 2.5: Taka Edition

> **Disclaimer:** Sword World 2.5: Taka Edition is an unofficial, independently maintained community fork of Daedalus's Sword World 2.5 Foundry system. It is not an official product of Group SNE or KADOKAWA, nor is it affiliated with or endorsed by either organization.

This is a fork of [Sword-World-2.5-Foundry](https://github.com/DaedaIus/Sword-World-2.5-Foundry) by **Daedalus**, adding patches and new features on top of the original system.

A note from me: I am not a programmer. I am building and maintaining this fork as a hobby, with the help of AI, purely as a fan of Sword World 2.5. I test everything as I go hoping it works, but expect rough edges.

![Foundry VTT version](https://img.shields.io/badge/Foundry-V14%2B-orange) ![System](https://img.shields.io/badge/System-sw25--taka%200.27.0%2B-blue)

## Features at a glance

- **Character sheets** — four actor types (`character`, `monster`, `npc`, `fellow`) and nine item types (race, class, feat, ability, weapon, armour, skill, spell, equipment), each with its own sheet.
- **Weapons and attacks** — attack rolls with a temporary modifier dialog (class level, Dexterity, Accuracy Mod, weapon accuracy), power-table damage, critical hits with accumulated power, and per-defense damage application.
- **Monster actors** — wiki import preserving multi-section statistics with per-section combat styles and Unique Skill assignments, active/passive evasion (real 2d6 vs fixed value), and validated imports.
- **Side Initiative & monster turns** — Side Initiative combat: characters roll `2d6 + modifier` (from their sheet or the native combat tracker), monsters act on their fixed Initiative value without dice, and the Side Turn window tracks each side's turns with per-monster progress during the monster phase.
- **Target selection** — when attacking a multi-section monster the player picks the targeted section; that choice decides which evasion answers the accuracy contest and which combat style row takes the damage.
- **Monster Knowledge** — per-class rolls (Sage, Rider, Dark Hunter, plus Druid/Daemonologist spells) reveal Statistics, Classification and Weak Points; knowledge is shared per species and discoveries are shared between players via whispered Bestiary links.
- **Bestiary copies** — every discovery creates an independent Bestiary copy Actor readable by all players (OBSERVER), leaving the original monster untouched.
- **Skill checks** — reorganized catalogue with per-check class lists and automatic highest-level selection.
- **Spell drag & drop** — spells dropped on a character go straight to the viewed class page or open a wizard-type picker.
- **Standard combat maps** — Combat A, Combat B and Coliseum scenes auto-created in a Simplified Combat Battlefields folder.

## v0.27.0 - Summon Fairy, Escape & entity lifecycle (Phase 7)

- **Summon Fairy** — discovers compatible local level-3 fairy Actors, lets the caster choose one, imports it as an owned linked Token, applies the three-round summon effect, joins the caster's initiative side, and rolls back safely on failure.
- **Escape** — declares targets before paying MP, resolves resistance and teleports successful targets to the scene's GM-managed temple point with v14-safe TokenDocument updates.
- **Entity lifecycle** — linked summon Actors and Tokens are cleaned when the effect ends; deleting a linked summon document voids the owning effect and cleans the remaining representation.
- **Authority and resilience** — GM-authoritative entity relay, ownership preservation, linked-document bookkeeping, cancellation-safe cast flow, and tolerant cleanup paths.
- **Automated and live coverage** — new Summon Fairy, Escape, relay, side-initiative and lifecycle suites; verified live in Foundry world `kkk`, including creation, cleanup and inverse token-deletion lifecycle.

## v0.26.0 - Local compendia resolver & Summon Fairy exemplar (Phase 7 foundation)

- **Content independence** - the system no longer references any external content package anywhere in data, runtime code, tests or docs: spell-mechanics bindings regenerate as schema v2 keyed by canonical name + `sourceUrl` (zero compendium UUIDs), and a permanent static guard test (`no-external-compendium-dependency`) fails the build if a rigid external package/pack/UUID reference reappears (227 files scanned). The system still ships no packs.
- **Local compendia resolver** - new shared `module/content/local-compendia.mjs`: discovers documents in ANY compatible local Foundry compendium, permission/visibility aware, with `getIndex` field requests, per-pack fallback to `getDocuments`, official `pack.getUuid` UUIDs, tolerant handling of malformed packs and informative diagnostics. An optional preferred content package is ordered first per document only when installed, enabled and accessible - never required.
- **Summon Fairy exemplar service (CR II p. 161)** - `module/entities/summon-fairy.mjs`: discovers level-3 fairy monster Actors by real document data (`type: "monster"`, creature level 3, normalized `system.monsterType` fairy/fairies - never by pack name or label), presents a DialogV2 pick listing every candidate, and imports the chosen statblock as an independent world Actor + linked Token at the caster's position, granting `OWNER` to the caster's user; any failure rolls the created Actor back. No compatible local content -> one informative notice and the cast cancels before spending MP. The full cast flow (GM executor, relay, combat side) lands with the remaining Phase 7 tasks.
- **School-filtered restrictions (`spellTag`)** - optional additive `spellTag` on `system.restriction` payloads (kebab-case slug, write-path validated, schema stays v1): a tagged `spellcast` payload blocks only casts whose class-derived school matches (`schoolTagForClassName`/`spellSchoolTag` over the `CLASS_SCHOOLS` mapping), while untagged payloads keep blocking all spellcasting. `prepareSpellCast` passes the attempted spell's school tag through the restriction gate.
- **Automated coverage** - 5 new suites (`content-local-compendia` with priority/absence/split/duplicates/missing scenarios A-E, `entities-summon-fairy-service`, `entities-restriction-tag`, `entities-spell-tag-gate`, `no-external-compendium-dependency`); full `npm run check` EXIT 0 (100 steps). Verified live in Foundry (world `kkk`): resolver scenarios preferred-present (7 fairies, all preferred-first) / absent / disabled / no-packs all degrade with diagnostics and never throw, real-document classification accepts level-3 `monsterType: "Fairy"` and rejects level 2 and substring names, and the tag gate + application payload behave as specified. Distribution hygiene: dev-only LevelDB exploration scripts and the historical weakness research (712-monster extraction) left the distributed zip.

## v0.25.0 - 3-area zones and barrier walls (Phase 6)

- **Zone engine** — Simplified-Combat positioning (CR I pp. 118-119/125-126): each calibrated battle map partitions into Enemy Rearguard / Frontline / Allied Rearguard with pure, Foundry-free zone math (half-open membership, per-axis conversion, adjacency/range graph per CR I p. 128). Native v14 Regions carry the zones with flags; a GM tool (scene context menu) applies/clears a map's template with a boundary preview, and `game.sw25.zones` exposes the query API (`zoneOfToken`, `tokensInZone`, `zoneRange`, `zonesAdjacent`).
- **Barrier walls** — Stone/Ice/Fire Wall are real v14 Walls raised on a zone boundary through the cast flow's DialogV2 boundary choice (CR II pp. 166/169/172), each with its per-spell senses and flags (`{ spell, boundary, defense, hp }`); Ice Wall additionally freezes its surface (CR II p. 169). The casting sw25Effect's new `system.linked` field tracks the documents it created, and `removeSw25Effect` (the DEC-36 choke point) cleans them up on effect removal — a removed effect takes its wall along. Linked bookkeeping writes route through a dedicated service-owned API inside the module's authorized write window; direct writes stay rejected.
- **Fire Wall crossing** — walking or being pushed across a standing Fire Wall triggers a Willpower check against the wall's SV; a failed check applies the fire damage (CR II p. 172). The detector is advisory-by-design: it never blocks the movement, in line with the system's "notices, never blocks" scope for movement.
- **Blast the Wall** — the destruction spell resolves its blast against the nearest barrier wall: on success the wall document is deleted and the surviving effects' `system.linked` lists are cleaned through the whole-object mutator convention (CR II p. 172; stale links tolerated, never guessed).
- **Light** — the Light spell creates 2-3 lit zones from the caster's position (reach 2, CR I p. 219) plus an optional AmbientLight; the environment effect tracks its regions in `system.linked` for the same cleanup path.
- **Zone cast notices** — target-bearing casts emit soft range + line-of-fire advisories at resolution: the target's zone distance vs the spell's reach (exemplar table for the wall spells + Light, else the spell's own range), and standing barrier walls straddling the caster→target pair for Shot/Line spells (walls block line of fire, CR II p. 182; Area: Breakthrough is the caster's own movement — CR III p. 114 — so it is not a line-of-fire case). Advisory only, never a block: the cast proceeds whatever the advisory said. GM setting `Enforce zone notices` (Game Rules, default ON).
- **Automated coverage** — 10 new suites (`zones-zone-service`, `zones-apply`, `zones-ui`, `zones-barrier-walls`, `zones-barrier-cast`, `zones-barrier-crossing`, `zones-blast`, `zones-light`, `zones-notices`, `zones-linked-cleanup`); full `npm run check` passes. Verified live in Foundry (world kkk): 12 zone/barrier scenarios (9 PASS + 2 partial + 1 sub-item FAIL that drove the 12F fix wave), 5/5 re-verified after the fixes (region shapes geometry, linked-walls tracking, wall cleanup on effect removal, blast cleanup, bare-API fallback notice), and 4/4 for the 12G notice wiring (line-of-fire and range advisories fire with the cast proceeding, clean and self-targeted casts stay silent). Reports: `reports/sw25-taka/2026-12-14-phase6-zones.md`.

## v0.24.0 - Action and movement restriction enforcement (Phase 5)

- **Mechanical enforcement of M06/M07 restrictions** — the "restrictions stay GM-adjudicated" descoping from v0.23.2 is superseded: restricting conditions and curated spell restrictions now block the actions they name, always with a visible notice (warn toast + chat whisper, throttled to one per 5 s per actor+facet+action+reason), and the GM keeps a one-click override ("Proceed anyway (GM)?") that logs a public chat note. The system never auto-passes a restricted actor's turn and never blocks turn controls — side initiative is untouched.
- **Restriction payloads on effects** — new optional `system.restriction` (`{ facet, mode, moveLimitMeters?, note? }`) with a closed facet vocabulary (`spellcast`, `attack`, `act`, `move`, `longCheck`, `feat`), a write-path validator (fail-loudly on authored invalid payloads), read-path tolerance (malformed stored payloads are skipped + repair-reported, never enforced), and transport through the effect apply/relay pipeline. Curated spell applications ship: **Bind Operation** (movement blocked — CR II p. 137 + CR I p. 125) and **Distraction** (cannot cast) as persistent components riding the cast's `sw25Effect`.
- **Cast restrictions** — `prepareSpellCast` returns a restricted shape that names the facet and reason; all three entry points (Major, Minor, Combat Preparation, including the item-sheet path) report + offer the GM override and never reach MP, roll or dialog on a declined override. Berserk blocks casting (`cannotCastSpells`, CR I p. 149).
- **Attack and feat restrictions** — both weapon-attack flows and `executeFeatAction` consult `sw25CombatActionBlock` (attack/act/feat facets) before any Accuracy parsing, defense dialog or roll; asleep blocks attacks and feats, berserk leaves them free.
- **Movement restrictions** — a `preMoveToken` gate (verified against the shipped v14 client source, called synchronously): `immobile` hard-blocks every movement; `limited` clamps the path to the `moveLimitMeters` budget converted through the scene grid (boundary inclusive; ungridded scenes allow rather than guess). GM attempts route to the override dialog; non-GM over-budget moves are clamped to the budget with a notice. Unrestricted actors' movement is untouched.
- **Prone now penalizes the monster's own Accuracy** — the monster attack assembly consumes the shared `effectModifierParts` builder, so a prone attacker's −2 "Condition" row (CR I p. 97) applies in active mode *and* folds into the fixed total (DEC-28: the modifier is not a die). Condition-free monsters roll exactly as before.
- **GM setting** — `Enforce action restrictions` in the Game Rules submenu (default ON); OFF nulls every facet so no layer can fire, ON restores enforcement live.
- **Automated coverage** — 8 new suites (`restrictions-schema`, `restrictions-service`, `restriction-notices`, `restrictions-cast`, `restrictions-actions`, `restrictions-movement`, `restriction-applications`, `restrictions-monster-accuracy`, ~86 test files in `scripts/`); full `npm run check` passes. Verified live in Foundry (world kkk): asleep blocked cast + movement with notices and a GM override (declined = no MP spent; confirmed = token moves + public note), a hand-authored 2 m bind clamped a 6 m move to exactly 2 m, berserk blocked casting while leaving attacks free, a prone Drake Baron's attack card showed `Total +17, Condition: -2 (Prone)` (was +19), and the setting kill-switch held. Report: `reports/sw25-taka/2026-12-12-phase5-enforcement.md`.

## v0.23.2 - Effect visibility and effective stats on the sheet

- **Effects tab states what each effect modifies** — every persistent effect now shows a mechanical summary under its name, derived from the stored `system.changes` / `system.condition` / `system.rules` (no schema change): resolved target labels with signed values (`Defense +2 · Accuracy -1`), reserved special destinations (`Damage Matrix (special)`), the condition label, rule elements, and an action-consequence chip for restricting conditions (`Cannot act and move`). Unknown targets keep their raw key and are never invented; an effect with no mechanics says so.
- **Effective values in green/red across the sheet** — every number an active effect can alter now displays its effective value in green (positive) or red (negative) with the true base in the tooltip (`Base 16 (+2)`): ability scores and bonuses, skill mods, Monster Knowledge, Initiative, Fortitude, Willpower, Defense, Magical Defense, Evasion, Accuracy, Extra Damage, Magic Power (Combat Data and class tabs), HP/MP maxima, Normal/Full Move, class-tab casting value and Dark Hunter Mental Power. The old `+N`/`-N` badges are removed.
- **True base values** — the `calculated.*Base` fields were derived from the already-effective ability bonuses, hiding ability-score effects from the delta; they are now derived from ability scores without the effect ledger, so the displayed modifier is complete and never double-counted.
- **Effective HP/MP maxima include ability modifiers** — Vitality raises the effective HP maximum and Spirit the effective MP maximum (CR I p. 81), alongside the `resource.hpMax`/`resource.mpMax` ledger entries; the persistent-decrease clamp uses the same sum, so dropping a level with a Vitality effect active no longer destroys legitimate points. Persisted `system.hp.max`/`system.mp.max` stay the base (DEC-28).
- **Restrictions stay GM-adjudicated** — condition consequences are exposed as text only; no cast/attack/movement path enforces them (M06/M07 enforcement deliberately descoped). The GM numeric-modifier editor is deferred to the Phase 12 configurator catch-up.
- **Automated coverage** — new `effective-display` and `effects-visibility` suites (85 test files in `scripts/`), updated `class-tab-headers`, `resource-maxima` and `ui-integration` assertions; `npm run check` passes. Verified live in Foundry (world kkk): +2 Dexterity / +1 Defense / asleep effect showed `25` green with `Base 23 (+2)`, the Effects row summary and chip, stored ability data untouched, and the sheet restored after removal; +2 Vitality / +3 Spirit moved HP max 22→24 and MP max 30→33 with the base intact.

## v0.23.1 - Unified class-tab resource headers

- **All class tabs share the Conjurer header skeleton** - styled resource panel(s) left + dashed class-art placeholder right, driven by a new `buildClassTabHeader()` descriptor (`module/actor/class-tab-header.mjs`): layouts `two-panels` (wizard tabs, pixel-identical to before), `one-panel`, `wide` (Alchemist material cards), `art-only` (Heritor/Rider).
- **Panel kind per class** - casting + MP (wizards), MP only (Enhancer, still bound to the shared MP pool via `data-resource-value="mp"`), computed value (Dark Hunter Mental Power), single stepper (Tactician Edge), three steppers (Bard Rhythm, Geomancer Qi with All/Reset), card grid (Alchemist).
- **Plain circular -/+ handles** in `[label][input] - +` order on a fixed-track grid (`1fr 58px 24px 24px`), so variable-length labels (Bard rhythms, Geomancer Qi) no longer misalign the inputs and buttons across rows; steps clamp at 0 (Edge/Rhythm/Qi minimum 0 by rule).
- **Presentation only** - no data-model or rule-dynamics changes; the new `class-tab-headers` test suite is wired into `npm run check`, and the headers were verified live in Foundry (world kkk): all class tabs render the unified header, +/- steps are exact and clamp at 0, the Conjurer tab is unchanged.

## v0.23.0 - Trigger/response engine: reactive defense and over-time effects

- **`system.trigger` on active effects** — a canonical 8-key payload (`event`, `kind`, `amount`, `damageTypes`, `sourceTypes`, `uses`, `skipIfNoActions`, `castingClassId`) validated at write time against closed vocabularies. Invalid or unfirable payloads are rejected, never persisted: an event×kind pair with no executing consumer (for example `turnEnd` + `reduce`) is refused with `incompatible-trigger-kind`, and the Generic effect configurator only offers the kind choices its selected event can execute.
- **Damage-time responses (M14)** — effects like †Sacred Shield and Magic Reflection answer `damageTaken` inside the real damage pipeline, between Defense and the HP write: reduce (−3 damage), immunity, absorb and reflect. The response rides the damage card ("Triggers: †Sacred Shield (reduce — -3 damage)"), respects the printed damage types and source types (physical from barbarous/undead for †Sacred Shield, CR I p. 234), and a fired response never re-enters the pipeline (no trigger chains).
- **Over-time effects (M15)** — `roundEnd`/`turnEnd` kinds: timed healing (Raging Earth, CR I p. 227) clamps characters to their effective maximum, and timed damage (Blade Barrier, CR II p. 132) is the spell's own damage — it rides the real pipeline so its printed "Type: Slashing" drives the vulnerability stage, rolling the origin spell's Power table plus the caster's Magic Power each turn (`castingClassId` is filled in by the cast flow).
- **Turn-scoped actuation** — effects with `skipIfNoActions` only fire when their carrier performed a Major or Minor Action during the turn being closed. The acted marker lives on the persistent actor (unlinked tokens resolve to it), is cleared on turn begin and force-ended never-begun turns (no stale markers from before the turn), and the round transition sweeps it.
- **Uses counting** — a trigger with `uses` decrements on every firing through the EffectService; reaching 0 removes the effect (Blink precedent, CR II p. 131).
- **Curated bindings only** — †Sacred Shield, Raging Earth and Blade Barrier drive behaviour from the reviewed catalogue; the other 45 M14/M15 bindings stay inert until individually promoted, and Quest's over-time params are recorded pending review (CR II p. 131).
- **Trigger editor in the Generic effect configurator** — event/kind/amount/damage types/source types/uses/skip-if-no-actions fields with rule-anchored hints, service-parity validation and event-filtered kind options.
- **Automated coverage** — the new `effects-trigger` suite (data layer, damage-time responses, timed dispatch, cast integration, configurator parity) plus end-to-end cast and side-turn cases; **82 test suites** and `npm run check` pass, and the engine was smoke-tested live in Foundry (casts, damage-time reduce with Defense interaction, turn-end healing, rolled Blade Barrier damage through the real pipeline card).

## v0.22.0 - Spell mechanics catalogue, spell riders and effect cancellation flows

- **Spell mechanics catalogue (Phases 0-3b)** — spells resolve their mechanics from a reviewed catalogue and binding dataset instead of ad-hoc matches: conditions, timed numeric riders, roll penalties, resource flows (MP damage/healing, healing water, HP transfer with the Undead inversion and excluded creature types) and per-spell Instant/X behaviour. The catalogue is the single source reviewed against the rulebooks, with each row citing its source.
- **Resistance: Temporary** — the 17 Temporary spells now resolve like Neg, and a successful resistance keeps the spell effective for 10 seconds (1 round) instead of negating it. The clamp applies per target without touching the spell's base duration or the other targets of the same cast; recasts cannot merge it back to a longer duration, and the effect records the Metamagic/Time immunity for the future metamagic rules. Ties resist; natural double 1/6 remain automatic failures/successes.
- **Spell riders as real active effects** — Freeze's −4 to all Skill Checks and the other reviewed roll-penalty riders are attached as real effect changes to the same effect document as the cast (same cast id and duration), removed together by Dispel/Wordbreak, and shown in the temporary-modifier dialog as locked, source-attributed rows.
- **Dispel Magic and Wordbreak cast flow** — Dispel Magic routes from casting to the cancellation flow, and Wordbreak can target effects on actors the player does not own: the GM validates and executes the cancellation through the authoritative relay. Both are always-cast — the MP is spent and the roll is reported even when there is no valid effect to cancel.
- **Effect lifecycle on unlinked tokens** — the effect system behaves identically on linked and unlinked tokens (synthetic actors): application, stacking, duration, cancellation and visual overrides all reach the correct world actor, without requiring tokens to be linked.
- **Token visual overrides** — an effect can swap the active token's image and restore the original when the effect ends, as a purely visual change (no attribute or prototype-token writes).
- **Chat-card effect attribution** — rolls modified by active effects show one row naming each source (for example `Effects: −4 (Freeze)`) instead of an aggregate modifier with no explanation.
- **Healing corrections** — healing cards use the shared damage-card layout (big value, hint, expandable breakdown), overhealing never reduces current HP, Immortal Image uses its manual-healing flow instead of a damage button, and healing target selection covers the single-target case.
- **Actor identity** — token-scoped actors canonicalize to their world actor for the effect system, so unlinked-token effects, resources and chat attribution stay consistent.
- **Assets** — removed the obsolete character-sheet backgrounds, refreshed the two combat maps and added a token.
- **Automated coverage** — around twenty new suites (catalogue, riders, conditions, cancellation relay, unlinked tokens, roll modifiers, healing, actor identity and more); the full battery and `npm run check` pass.

## v0.21.0 - Unified non-combat duration, combat round transitions and canonical spell identity

- **Unified non-combat duration counter** — effects now share one editable time counter: a natural amount and unit (minutes, hours or days) in the effect inspector. Values are stored as whole minutes, unit changes preserve the equivalent duration without silent rounding, and the display uses natural compound wording such as "1 hour and 30 minutes" or "1 day and 1 hour". GM and the owning player can edit it.
- **Combat start confirmation** — when combat begins, every participant effect with a non-combat duration opens one confirmation window asking whether it is still active. Confirmed effects under 10 minutes convert to counted combat rounds; expired ones are removed; dismissed ones stay untouched. Effects whose duration was authored in seconds (for example Instant/X persistent components) join the same window and convert to their exact equivalent rounds (10 seconds = 1 round), never rounded when the result is fractional.
- **Combat end conversion** — remaining combat rounds return to the non-combat counter as whole minutes derived from the actual remaining rounds; fewer than six rounds expire the effect and turn-based effects end with the encounter.
- **Canonical spell identity in the importer** — imported spells always store their canonical name: the leading ⏩/△ action markers become the Minor Action / Combat Preparation booleans, while †/‡ remain part of the name. Refreshing a legacy markered spell renames it to its canonical name, duplicate detection compares canonical names in both single and bulk imports, and the spell-drop duplicate check follows the same rule. If several documents collapse to the same canonical spell in one class, the system reports the conflict and preserves every document instead of merging or deleting anything.
- **Special spell matching** — regeneration and Exhaustive Sucking matching now runs on the canonical spell name, so legacy markered spellings keep working without being renamed by loading or matching.
- **Automated coverage** — a new importer-identity suite plus expanded unified-duration, combat-purge, schema, Instant/X and drag-and-drop checks; the full battery (67 suites) and `npm run check` pass.

## v0.20.0 - Spell data and rules, Power Tables, recovery and combat improvements

- **Structured spell data** — imported spells now store their rank, resistance, target, range, area, duration, damage type and casting modalities as dedicated fields. Spellcasting uses this data rather than inferring rules from display text; unrecognized source values are reported instead of assigned invented meanings. Spell resistance can use Fortitude where specified, and spellcasting shares the temporary-modifier dialog.
- **Combat Preparation rule option** — GMs can enable strict enforcement from Configure Settings → Sword World 2.5 → Game Rules, restricting Combat Preparation casting to spells marked △.
- **Shared Power Table and critical-damage resolution** — weapons, spells and recovery items use common Power Table lookup and critical-chain logic, with a catalog-backed table selector and dedicated critical-damage controls. Existing automatic critical behavior and each item's critical threshold remain in effect.
- **Recovery items** — Power Table recovery rolls now show the result and offer explicit HP/MP application, respecting resource maxima.
- **Unified HP/MP values** — character gauges, recovery and resource handling share normalization and update helpers, including compatibility with legacy array-shaped MP values.
- **Attacks without a selected target** — weapon attacks can be rolled without selecting a target; the card shows the numeric result without labeling it a hit or miss and still offers Roll Damage. When a valid target and defense exist, the opposed result and target context are retained. Attack-card detail controls are isolated per card.
- **Spell damage context** — damage and application cards retain the target from their originating spell card when present, without capturing an unrelated target when no target was selected.
- **Minor Action presentation** — added a dedicated quickspell icon and refreshed spell/item controls for the structured spell workflow.
- **Automated coverage** — expanded checks for structured spell imports/casting, Power Tables, critical damage, recovery, resource handling, targetless attacks and explicit damage-application context.

## v0.19.2 - Wizard class pages: Casting + MP header redesign, spell button order, escuadras in Light theme

- **Wizard class pages: Casting + MP header** — the top of the nine Wizard class pages (Abyss Gazer, Artificer, Bibliomancer, Conjurer, Daemonologist, Druid, Fairy Tamer, Priest, Sorcerer) now shows a three-column header: **Casting** panel (title, Magic Power button and formula), **Mana Points** panel (reusing the exact same inputs, storage and mechanisms as Combat Data — edits in one view reflect in the other), and a reserved **class art** space (604 px) ready for a future class icon or illustration. Casting and MP panels have identical dimensions and visual presence. `Spells` remains full-width unchanged; non-Wizard classes are untouched.
- **Spell button order** — cast buttons on class spell rows now follow a fixed order: **Combat Preparation (△)**, **Minor Action (⏩)**, **Cast**, **Favourite (★)**, **Delete**. Buttons that do not exist for a given spell are simply absent without affecting alignment of the others. Applies to all Wizard classes by default.
- **Class pages full-width** — `.class-feature-page` now uses a single `1fr` column so the spells and class-feature sections occupy the full sheet width on all classes.
- **Action column width** — the class-feature Actions column was widened to 180 px so cast/favourite/delete buttons no longer compress when spells have extra modality buttons (⏩ / △).
- **Armour name edit + note** — armour names remain clickable (`data-action="edit-item"`, opens the item sheet like weapons) and the note (`<small>`) stays immediately after the name without truncation.
- **Escuadras doradas en Light theme** — all `.paper-panel` boxes in the Light theme now carry the same four gold corner brackets (top-left, top-right, bottom-left, bottom-right) as Light Red, with the gold march beneath the header.

## v0.19.1 - Monster import, character sheet visuals, portrait gauges, Combat Data redesign and Instant/X effects

- **Monster import entry point relocated** — the Import button was removed from the monster sheet and a new GM-only **"Import Monster"** action was added to the Actors directory. It opens the existing wiki import interface and creates a **brand-new monster Actor** from the imported data (no need to select a destination actor); the new monster appears in the Actors directory automatically.
- **Species fallback** — when the wiki does not provide a Species field, `species` defaults to the creature's own name, mirroring the previous import-into-actor behavior.
- **Character sheet visual overhaul** — reorganized sheet panels and styling across character, NPC and Fellow sheets (`templates/actor/character-sheet.hbs`, `templates/actor/npc-sheet.hbs`, `templates/actor/fellow-sheet.hbs`, `styles/sw25.css`).
- **Portrait gauges** — new `module/actor/portrait-gauges.mjs` (779 lines) rendering HP/MP gauges around the actor portrait, with dedicated tests (`scripts/portrait-gauges.test.mjs`).
- **Resource maxima** — new `module/actor/resource-maxima.mjs` (257 lines) computing derived resource maximums from actor data, with dedicated tests (`scripts/resource-maxima.test.mjs`).
- **Effect values & tab** — improvements to `module/effects/effective-values.mjs` and `module/effects/effects-tab.mjs` for effect value resolution and tab presentation.
- **Resources & recovery** — updates to `module/rules/resources.mjs` and `module/rules/recovery-items.mjs` for resource tracking and recovery-item logic.
- **Combat maps** — Combat A and Combat B maps replaced with higher-resolution `.webp` versions; old `.png` adventurer sheet background removed in favor of `.webp`.

- **Combat Data redesign** — the Combat Data page was reorganized into full-width rows: **Spells & Magic** spans the full page width with favourite spells grouped by magic school (Truespeech · Sorcerer, Spiritualism · Conjurer, Fairy Magic · Fairy Tamer), subheadings per level (no longer repeated on every spell row) and three columns filled top-to-bottom before scrolling; **Combat Feats** moved to the bottom as a full-width panel with Name / Prerequisite / Description (the feat's summary) / Use columns, themed red delete buttons placed together with the post and edit actions, and a description column fed by each feat's summary.
- **HP/MP twin panels** — the old heart and MP crystal indicators were replaced with twin rectangular panels (HP crimson, MP blue) with gold corner brackets and a gold march that now also apply to the Light theme; editable current/max values with effect badges, formulas under each resource and a compact round icon-only Death Check button.
- **Unified check buttons** — Monster Knowledge, Initiative, Fortitude, Willpower and Evasion now share one parchment-and-gold style (light gold top border echoing the panel march, soft parchment gradient, hover and pressed states); Magic Power and Cast keep their distinct gold gradient.
- **Instant/X effect application (T5.7)** — new `module/effects/instant-x.mjs`: the immediate component of an Instant/X spell resolves exactly once during casting (via the damage-application chat flow: `requestDamage` → `applyInstantXPersistentEffect` → EffectService, with the GM relay when the caster is not the GM), while the persistent component is a `sw25Effect` ActiveEffect carrying only `durationScale`/`durationAnchor` (DEC-49). Major actions preserve the casting Success Value as `cast.successValue`; minor actions keep 0; rounds/turns durations anchor to the caster's turn and manual scales (minutes/other) never receive invented anchors.
- **Combat-end purge of rounds/turns effects (T5.5)** — deleting a Combat document removes every `sw25Effect` with durationScale `rounds` or `turns` from all actors; minutes/hours/days/permanent scales, legacy effects and other subtypes survive. The purge is GM-authority and idempotent.
- **Concealed Main Section management** — actor duplication and library import now generate an independent concealed Main Section selection, manual re-randomization updates the existing effect in place without duplicating it, and non-GM users cannot re-randomize (gmOnly protection preserved).
- **New automated tests** — `concealed-section-management.test.mjs`, `effects-combat-purge.test.mjs`, `effects-instant-x.test.mjs` and `effects-instant-x-application.test.mjs`, plus extended `effects-schema.test.mjs`; `npm run check` runs the extended suite list.

## v0.19.0 - GM-only Effects presentation, Concealed Main Section plaintext storage, monster sheet Effects section

- **gmOnly presentation model for system effects** — new boolean `system.gmOnly` field on `SW25EffectModel` (default `false`). `prepareSw25EffectRows`/`prepareSw25EffectsTab` hide `gmOnly` effects from players; the GM sees and can inspect them (Concealed Main Section included). Documents still replicate — this hides presentation only, not replicated data.
- **Concealed Main Section: plaintext storage** — the chosen section id is stored unencrypted (`{ sectionId }`) in the effect flags, created with `system.gmOnly: true` through EffectService (sole write path, GM authority). The encryption module (`concealed-section-secret.mjs`) was removed; a verified backup is preserved under `external-scripts/`. Legacy encrypted records report an explicit `record-invalid` state until the rule is re-saved.
- **Monster sheet Effects section** — new stacked Effects panel between Combat Statistics and Unique Skills, reusing the character sheet's markup, helpers and styling (`effects-panel`, `prepareSw25EffectsTab`, shared inspect/repair wiring). The concealed selection shows a readable badge for the GM (`Currently: <section>`); players never see it.
- **Repair Data button placement** — anchored inside the monster Effects section header (far right, same line as title) instead of the Foundry application header; behavior unchanged, character sheet untouched.

## v0.18.2 - Side Initiative tracker integration, monster fixed initiative and turn tracking

- **Native combat tracker follows Side Initiative rules** — the tracker's own dice buttons (per-combatant, **Roll All**, **Roll NPC**) now route through the Side Initiative system: characters roll `2d6 + modifier` exactly like the sheet button (chat message "Initiative Check", critical failure tracking, total applied to every combatant of the actor), while monsters receive their fixed `Initiative` value without any dice. This also fixes the regression where the native tracker assigned initiative **0** to everyone. Verified live against Foundry v14.
- **Monster fixed initiative (no dice)** — when a monster joins an encounter (or is added mid-combat) it is automatically assigned its fixed `system.initiative` value instead of rolling: zero is a valid value, previously assigned initiatives are respected, and the assignment is idempotent. Non-GM clients never write. The native initiative formula is now an inert `"0"` so no un-intercepted path can ever roll random dice for monsters.
- **Side Turn window: monster progress list** — during the monster phase the window shows a per-monster list with done/pending state and a `done / total` counter; the GM can mark individual monsters as acted ("Mark Acted"), and the phase completes automatically when every monster has acted. Players and monsters trackers reset on round advance.
- **New sheet logo** — character, NPC and Fellow sheets use a new star-field logo (`stars.webp`) in the header.
- **Updated Coliseum battlemap** — the standard Coliseum combat map was replaced with a higher-resolution version.
- **New automated tests** — `tracker-initiative.test.mjs` (native tracker actions under Side rules) and `monster-initiative.test.mjs` (fixed assignment, activation sync, individual monster tracking); `npm run check` now runs 24 suites.

## v0.18.1 - Taka Edition identity migration

- **Fork identity** — system ID changed from `sword-world-25` to `sw25-taka`, title "Sword World 2.5: Taka Edition", package renamed `sw25-taka-foundry`, and all asset/template paths, socket channels and internal `SYSTEM_ID`/`FLAG_SCOPE` constants updated. Backward-compatible dual reads keep old settings and flags readable, and the `game.sw25` global API is preserved for external compatibility. The README gained a disclaimer about the unofficial community fork status.
- **Fixes** — TargetSelectionDialog no longer registers duplicate listeners (registration now happens only in `_onRender`); test mocks and namespaces updated to the new ID.

## v0.18.0 - Monster Knowledge Manager, Bestiary copies and target selection

- **Monster Knowledge Manager** — new GM settings-menu application (`MKRegistryManagerApp`) to manage Weak Point discoveries: session and campaign records with a **single active register** (defaults to a session; the toggle only activates records and is disabled on the active row), per-species removal (any knowledge level, deletes the Bestiary copy and keeps the original monster), record reset/deletion with re-pointing of the active pointer, manual **Add Monster** (creates the copy and reveals it to players) and Bestiary copy reconciliation. GM-manual entries are attributed as "GM" instead of a raw user id.
- **Authoritative registry persistence** — discoveries live in the versioned `mkRegistry` world setting (integrity checks and auto-repair, newest-wins pointer: exactly one active record at any time), written only through the GM service. Player discoveries travel to the GM through a validated socket relay and the requester is acknowledged before anything is written.
- **Reveal whisper, once for the table** — a Monster Knowledge roll posts a single whisper per monster to **every** connected active player with a clickable link to the Bestiary copy; a roll that crosses both the Reputation and Weak Point thresholds sends exactly one notice for the highest level reached.
- **Target selection for multi-section monsters** — attack flows now prompt which section of a multi-section monster is targeted; the selection determines the Evasion used in the accuracy contest and the combat style row that receives the damage.
- **Damage card redesign** — collapsible roll breakdowns with signed values, and damage application targeting a specific combat style row of the defending monster.
- **Migrated chat hooks** — healing and regeneration chat buttons moved to the native `renderChatMessageHTML` hook, removing jQuery-only assumptions.
- **Character sheet cleanup** — the situational extra damage field is now labeled "Damage Bonus (Circumstantial Damage)" on attacks.
- **Species identity centralized** — species normalization lives in `module/knowledge/mk-identity.mjs`, consumed by combat, knowledge and importer code (`system.json` also declares `socket: true` for cross-client operations).

## v0.17.2 - Monster Knowledge: per-class results and class selector tick

- **Monster Knowledge card improvements** — the single chat message now shows a large centered main result (the class achieving the highest applicable effect), below it the outcome verdict, and underneath every evaluated class with its individual calculated result (dice + class level + Intelligence modifier). No lower results are discarded because another class achieved a superior effect.
- **Per-class resolution** — every eligible native Monster Knowledge class (Sage, Rider, Dark Hunter) is evaluated from the single shared roll, plus Druid or Daemonologist when manually selected through their spells. Effects (statistics, classification, Weak Point) are resolved independently per class, crediting which class achieved each effect.
- **Automatic class tick** — the Monster Knowledge Class selector gains an "Automatic" tick (on by default). When ticked the best currently valid class is used and recalculated immediately whenever class levels change; picking a class in the dropdown unticks it and pins that manual choice until ticked again.
- **Manual class visibility** — manually selecting a restricted class (e.g. Dark Hunter) against an ineligible target publishes the card showing that class's result as the main result with a restriction warning, instead of refusing in silence.
- **Fixed monster sheet opening** — monster sheets failed to open after assigning a `species` because the `weaknessRegistry` game setting was never registered, causing `speciesWeaknessKnown()` to throw during sheet rendering. The setting is now registered at init.

## v0.17.1 - Character Sheet UI Improvements

Reorganized character sheet panels to improve usability and make better use of available space.

- Moved Work Skills and Racial Abilities to Adventurer Data.
- Removed their duplicate panels from Combat Data.
- Expanded Weapons to full width in Combat Data.
- Improved panel layout and spacing across both tabs.

## v0.17.0 - Monster active/passive evasion, weapon modifiers and damage resolution

- **Monster active/passive evasion** — each monster has a per-actor `Active Combat Rolls` toggle on its sheet header. When enabled, Accuracy and Evasion resolve with real `2d6 + base` rolls; when disabled they use the fixed parenthesized value (base + 7). New monsters default to fixed rolls.
- **Weapon attack modifiers** — the character attack opens a temporary modifier dialog (class level, Dexterity, Accuracy Mod, weapon accuracy). Each weapon has a per-weapon `Mods?` tick that opens or skips the dialog on every attack.
- **Damage, critical hits and defense** — hitting a monster posts a "Roll Damage" button. Damage cards show total damage and `Apply Damage` reduces monster HP subtracting Defense. Critical hits (e.g. crit 10 on a 12) open a "Roll Damage Again" card carrying accumulated power to the next roll.
- **Monster Knowledge and Weak Points** — Monster Knowledge shares weakness discoveries between monsters of the same species; a discovered "Accuracy" Weak Point grants the attacker a permanent accuracy bonus on attacks against that monster.
- **Foundry V14 compatibility** — chat-hook HTML is normalized with `$(html)` before querying elements, fixing `html.find is not a function` on buttons rendered in chat ("Roll Damage", "Apply Damage", etc.).

## v0.16.3 - Species logic for Monster Knowledge and standard combat maps

- **Species logic for Monster Knowledge** — new `system.species` field on monsters, used by Monster Knowledge to share weakness discoveries between monsters of the same species. The species name is shown on the monster sheet header and defaults to the monster's own name when not explicitly set (for newly created or compendium-imported monsters). Weakness knowledge is shared per species; statistics revelation remains per-actor.
- **Standard combat maps** — Combat A, Combat B and Coliseum scenes created in a "Simplified Combat Battlefields" folder on first world setup; all maps normalized to `.webp` format with short side ≈1200 px (Combat A: 1200×1688, Combat B: 1709×1200, Coliseum: 794×1123 at grid 50). Existing scenes are not moved.- **Map normalization** — all standard combat maps use `.webp` format; Combat A (1200×1688) and Combat B (1709×1200) resized with short side ≈1200 px preserving aspect ratio; Coliseum keeps 794×1123 with grid 50.

## v0.16.2 - Monster section identity and parser fixes

- **Section Source Data panel removed** — the internal debug panel that exposed raw section source data on the monster sheet has been removed; section identities, combat styles and Unique Skill associations are preserved.
- **Duplicate-named sections** — monsters whose wiki declares multiple sections with the same name (Amphisbaena two "Head", Dragon Corpse two "Wing", Dullahan two "Horse") now get distinct section IDs so each section keeps its own combat styles and Unique Skill assignments.
- **Parser fixes** — `&#32;` spacer cells no longer misalign combat statistics (Spinel Hood); stats-only modifier rows are skipped; `Sections:`/`Main Section:` footer lines after the combat table no longer break parsing; nested style annotations such as `Play (Fingers (1-5))` and `Legs (Body) x 1-4` parse correctly.
- **Corrected compendium data** — Casting Hand (sections "Fingers (1-5)" + "Wrist", style "Play", stats per wiki, Unique Skills scoped per wiki headings), Amphisbaena (two independent Head sections), Dragon Corpse (Body + two Wing sections), Dullahan (two Horse sections, pseudo-skills removed), Plain Centipede (pseudo-skill "Body" removed), Spinel Hood (combat statistics fixed to wiki values).

## v0.16.1 - Monster unique skills by section

- **Unique Skills per monster section** — on multi-section monsters, each Unique Skill can now be assigned to a specific combat section or to "All Sections". Skills are displayed grouped by section on the monster sheet, with a section heading per group.
- **Section assignment picker** — the GM can change a skill's section assignment from the sheet. If a skill was previously assigned to a section that no longer exists, it is flagged for reassignment and shows a warning until assigned to a current section or All Sections.
- **Single-section monsters** — Unique Skills are not sectioned and apply to all sections, keeping the existing behavior unchanged.

## v0.16.0 - Skill checks, spell drops and combat class selectors

- **Skill Checks** — the ordinary skill check catalogue was reorganized and its class selection centralized: each check offers only its associated classes, picks the highest-level one automatically, and keeps manual selections while they remain valid.
- **New skill checks** — additional skills incorporated, with some resolution times adjusted to the rulebooks.
- **Spell drag & drop** — dropping a spell onto a character now either sends it straight to the class page being viewed or opens a picker restricted to wizard-type classes; spells are never lost if the character has no eligible class.
- **Defensive Combat Stats** — the Defense Class selector lists only warrior-type classes and selects one automatically; Marksman can also be used for Evasion once the Archer's Grace combat feat is learned.
- **Initiative** — the manual Scout/Tactician level field was replaced by an "Initiative Class" picker offering only the character's Scout and Tactician classes, defaulting to the highest level.

### Monster Actors

- **Multi-section monsters** — imported profiles retain each section's individual statistics and preserve the Main Section as named, all, none, special, or unspecified.
- **Special source values** — notations such as `-`, `※` and `※+20` are preserved as written rather than automatically treated as zero.
- **Validated imports** — monster profiles and their section statistics are checked before an Actor is updated, so incomplete section data is not silently imported.
- **Skill references** — unique-skill descriptions retain their original wording and Markdown link references.
- **Combat Statistics compatibility** — existing monster records with combined Style/Section text remain readable, while the sheet presents these as separate fields and preserves each combat statistic.

## v0.15.2 - Monster combat statistics and sections

- **Monster Combat Statistics** — Fighting Styles from the monster compendium are displayed with separate editable Style and Section fields, alongside their Accuracy, Damage, Evasion, Defense, HP and MP.
- **Main Section selection** — multi-section monsters can mark exactly one Combat Statistics row as the Main Section; a single row remains implicitly selected, and existing combined Style/Section records remain readable.
- **Section-aware imports** — imported profiles retain per-section statistics, source notations and Main Section designations, with validation before updating an Actor.

## v0.15.1 - Deprecation and chat hooks fixes

- **Actor/Item sheet classes** — `ActorSheet` and `ItemSheet` globals replaced with `foundry.appv1.sheets.ActorSheet` and `foundry.appv1.sheets.ItemSheet` in `actor-sheet.mjs`, `monster-sheet.mjs`, `npc-sheet.mjs`, `fellow-sheet.mjs` and `item-sheet.mjs` to remove Foundry V14 deprecation warnings.
- **Chat message HTML hook** — `renderChatMessageHTML` now wraps `html` in `$(html)` before calling `.find()`, fixing `html.find is not a function` errors when buttons like "Roll Damage" or "Add Natural Power" are rendered in chat.

## v0.15.0 - Features carried over from Daedalus v0.15.3

- **Adventurer sheet theme** — character, NPC and Fellow sheets can switch between the classic "Paper" look and a dark "Adventurer" theme via a selector on the sheet. The choice is stored per actor.
- **Standard combat maps** — two ready-made combat scenes ("Combat A" and "Combat B", matching the combat maps in Core Rulebook Vol. 1) using a 1 m gridless background, created automatically for new worlds and repairable from the System Settings. (Updated in this release: Combat A now uses a new, higher-resolution battlemap.)
- **Item transfer between actors** — Items can be dragged from one actor to another (via the Actor Directory or sheet header), and class/exp changes follow the target actor. Race items still run their dedicated import.
- **Bulk spell importer** — open a class's spell tab and click "Import SW2.5 Spells" to import the full spell list of every class on the character from the wiki, with a concurrent pre-fetch pool for speed. A single `spell:` URL also imports as one spell.
- **Import SW2.5 Item** — a button in the Item Directory imports a single item from a wiki page ID or URL.
- **"Abyss Gaer" → "Abyss Gazer"** — the old misspelling in imported wiki text is corrected automatically, and legacy flagged imports get updated names/classes.
- Three truncated legacy stub files that the base imports referenced but that never existed upstream were removed; nothing else was dropped from Daedalus v0.15.3 except the Portrait/Token toggle (compatibility issues).

## v0.14.24

- **Race Item Drop** - The first patch allows dropping race Items onto sheets. On a **character sheet** a dropped race Item runs the full race import (languages, racial abilities, ability corrections, and background). On the **Fellow sheet** the race Item's name is simply copied into the Race field.

- **New Actor Types**:

- **NPC** — a descriptive, non-combat actor for scene characters. Its sheet includes identity, portrait, appearance, personality, goals, and notes.
- **Fellow** — a separate actor format with profile details and the four-row Fellow Action Table. The roll button opens a dropdown to order one of the table's actions, rolls 1d6, and resolves the order per Core Rulebook I: if the rolled row matches the ordered one the Fellow performs it (action, dialogue, value, and effect are posted to chat, and any MP cost is deducted), otherwise the order is not followed and the action is cancelled without spending MP. Rolling also refuses the action outright when the Fellow does not have enough MP.

The Fellow action roller does not resolve attacks, spell effects, or combat turns automatically; the GM and party adjudicate the action using its listed value and effect.

## Installation

In Foundry VTT, open Game Systems → Install System and paste this Manifest URL:

https://raw.githubusercontent.com/matsu-o-taka/Sword-World-2.5-Taka/main/system.json

---

O-Taka
