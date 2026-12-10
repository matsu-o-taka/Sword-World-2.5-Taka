# Design — sw25Effect system must work with unlinked tokens (2026-11-27)

## Intent / why

A world may contain tokens with `actorLink: false`. In Foundry v14 such a token's
`token.actor` is an **ephemeral synthetic Actor** (`actor.isToken === true`, uuid
`Scene.<scene>.Token.<token>.Actor.<actorId>`, built from the token's ActorDelta —
see `foundry-api-docs/official-v14/classes/foundry.documents.TokenDocument.html`).
The sw25Effect system must behave identically whether the targeted token is linked
or not; requiring the GM to link tokens is not acceptable (user directive,
2026-11-27, after live validation of the Freeze rider where the effect landed on
the synthetic actor, the world actor's ledger stayed `null`, and a recast was
refused with `same-family-recast` on the synthetic).

## Root cause

Every token→actor boundary in the rules/effect layer resolves `token.actor`
directly, and sheets opened from a token use the synthetic `this.actor`. The whole
sw25Effect stack (EffectService relay contract `Actor.<id>`, DEC-36 write guard,
`prepareSw25EffectiveValues` ledger on world actors, duration engine via
`combatant.actor`, effect inspector over `game.actors`) is built around persistent
world Actors. Result: effects, ledger, stacking, removal and combat consumers all
disagree about *who* carries the effect when a token is unlinked.

## Decision (invariant)

**Every `sw25Effect` lives on the persistent base world Actor (`Actor.<id>`).
Synthetic token actors are never owners of sw25Effects.** All token→actor
boundaries in the sw25 rules/effect layer canonicalize to the base Actor. This
matches the two existing private canonicalizers (`counterActor` in
`rules/critical-failure.mjs`, `resolveBaseActorDocument` in
`combat/monster-knowledge.mjs`), which are refactored to delegate to the shared
helper.

Out of scope (intentionally unchanged): Foundry-native per-token delta data — HP
bars, Concealed Main Section randomization, recovery items on controlled tokens.
Those operate on the token actor by design and never touch sw25Effects.

## Approach

One shared helper module, applied at every boundary (no per-site ad-hoc logic):

`module/rules/actor-identity.mjs` exports:

- `SW25_TOKEN_ACTOR_UUID_PATTERN` (`/^Scene\.[^.]+\.Token\.[^.]+\.Actor\.([^.]+)$/`)
- `resolveSw25BaseActor(actor)` — if `actor?.isToken === true`, return
  `game.actors.get(actor.token?.actorId ?? actor.id)` when present, else the input
  (documented fallback: keep working with the synthetic view when the base Actor
  is not in the collection). Non-token actors are returned unchanged.
- `sw25ActorFromToken(token)` — resolves `token?.actor ?? token?.document?.actor`
  (placeable or document) and canonicalizes it.
- `sw25ActorUuid(actor)` — uuid of `resolveSw25BaseActor(actor)`.

### Application points

Writes / target resolution (effect must land on the base actor):
- `rules/spell-cast.mjs` `castTargetsFromTokens()` → `sw25ActorFromToken(token)`
  (fixes resistance targets, `createCastEffects`, Dispel owners — all flow from it).
- Cast flow entries (`castSpellAsMajor`, `castSpellAsMinor`/`castSpellWithoutCheck`,
  preparation variant): canonicalize the caster `actor` at entry so `casterUuid`
  is `Actor.<id>` and `resolveSw25CasterAnchor` matches the combatant.
- `effects/configured-effect.mjs` L499 and `effects/effect-configurator.mjs` L209.
- `rules/wordbreak.mjs` L26-28, L148 (removal must hit the base actor).
- `combat/damage-application.mjs` L205-208 and `rules/spell-healing.mjs` L149-152:
  target pickers carry `sw25ActorUuid(token)`; the resolving consumer canonicalizes too.
- `rules/spell-damage.mjs` L275.

Reads / combat consumers (ledger must be read from the base actor):
- `combat/attack-resolution.mjs` `resolveAttackTarget()` L97 → canonicalized actor;
  `characterWeaponAttackFlow` / `monsterWeaponAttackFlow` canonicalize their
  `actor` / `monsterActor` / `targetActor` at entry (covers sheets passing a
  synthetic `this.actor` or `targetToken.actor`).
- `combat/evasion-challenge.mjs` L55.
- `combat/monster-knowledge.mjs` L858-863, L908, L915 (`targetMonster`).
- `actor/actor-sheet.mjs`: where sw25 state is read from `this.actor`
  (`skillAllEffect`, effects tab, roll handlers), use `resolveSw25BaseActor(this.actor)`.
- `actor/monster-sheet.mjs` L586 (covered by the flow entry canonicalization).

Engine / service (defense in depth):
- `effects/duration-engine.mjs` `participantActors()` — canonicalize
  `combatant.actor` so effects on base actors are processed even when the
  combatant's token is unlinked (dedupe key stays the base actor id).
- `effects/effect-relay.mjs` `resolveEffectActor()` — a `Scene.x.Token.y.Actor.z`
  uuid resolves to the base Actor; the `Actor.<id>` contract is unchanged.
- `effects/effects-tab.mjs` `prepareSw25EffectsTab(actor, isGM)` — canonicalize
  the display actor so a sheet opened from an unlinked token still shows the
  base actor's sw25Effects.

Refactors:
- `rules/critical-failure.mjs` `counterActor` → delegates to `resolveSw25BaseActor`.
- `combat/monster-knowledge.mjs` `resolveBaseActorDocument` → delegates to
  `resolveSw25BaseActor` (keeps its logging).

## Non-goals / anti-goals

- Do NOT write sw25Effects onto synthetic ActorDeltas (that would split state and
  break the relay/guard contract).
- Do NOT change Foundry-native token delta behavior (HP, statuses, concealed section).
- Do NOT require or auto-set `actorLink` on tokens.
- No changes to compendium data or document schemas.

## Verification

- New unit suite `scripts/actor-identity.test.mjs` (helper: linked/unlinked/synthetic
  uuid/fallback) plus boundary assertions in the existing suites (attack-resolution,
  spell-cast, wordbreak, effects-duration-engine, effect relay) — TDD red→green.
- Full sweep: all `scripts/*.test.mjs` EXIT=0 and `npm run check` EXIT=0.
- Live CDP validation in world `kkk` with the **unlinked** goblin token (deploy-dir
  sync dance as in Task 7, hash-verified restore): Freeze cast at the unlinked
  token → sw25Effect on the WORLD goblin actor, world ledger `skills.all = -4`,
  monster attack flow folds −4, recast replaces without synthetic `same-family-recast`,
  `removeSw25Effect` on the world actor clears it. Evidence report appended to
  `reports/`.
