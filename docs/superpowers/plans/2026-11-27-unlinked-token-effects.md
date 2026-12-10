# Plan — sw25Effect system with unlinked tokens (2026-11-27)

Spec: `docs/superpowers/specs/2026-11-27-unlinked-token-effects-design.md`
Invariant: every `sw25Effect` lives on the persistent base world Actor; synthetic
token actors (`actor.isToken`, uuid `Scene.x.Token.y.Actor.z`) are never owners.

Conventions: TDD red→green per task; `npm run check` + full `scripts/*.test.mjs`
sweep green after each task; no commits/pushes/deploys without authorization;
PowerShell-only commands; scratch files only under `temp/`, `reports/` or project
subfolders; preserve parallel session's `module/importer/sw25-importer.mjs` and
`scripts/class-feature-import.test.mjs`.

## Tasks

### Task 1 — shared helper `module/rules/actor-identity.mjs` + tests
- NEW `module/rules/actor-identity.mjs`:
  - `SW25_TOKEN_ACTOR_UUID_PATTERN = /^Scene\.[^.]+\.Token\.[^.]+\.Actor\.([^.]+)$/`
  - `resolveSw25BaseActor(actor)`: non-token or missing → input; `actor.isToken === true`
    → `game?.actors?.get?.(actor.token?.actorId ?? actor.id)` if found, else input.
  - `sw25ActorFromToken(token)`: `resolveSw25BaseActor(token?.actor ?? token?.document?.actor ?? null)`.
  - `sw25ActorUuid(actor)`: `resolveSw25BaseActor(actor)?.uuid ?? null`.
- NEW `scripts/actor-identity.test.mjs`: stub `globalThis.game = { actors: new Map([...]) }`;
  cases: world actor passthrough; linked token actor passthrough; synthetic actor
  (`isToken:true`, `token:{actorId:"gob", actorLink:false}`, uuid `Scene.s.Token.t.Actor.gob`)
  → base; synthetic with missing base → falls back to input; token placeable vs
  document; `sw25ActorUuid`; pattern match extraction. RED watched (module missing),
  then GREEN; `npm run check` EXIT=0.

### Task 2 — spell-cast boundaries (targets + caster)
- `castTargetsFromTokens()` → `[...(game?.user?.targets ?? [])].map(t => sw25ActorFromToken(t)).filter(Boolean)`.
- Cast entries canonicalize the caster: `castSpellAsMajor` (L1684),
  `castSpellAsMinor` (L1809), `castSpellInCombatPreparation` (L1825),
  `castSpellWithoutCheck` (L1846): `actor = resolveSw25BaseActor(actor)` at entry
  so `casterUuid` (`actor.uuid`) is `Actor.<id>` and `resolveSw25CasterAnchor` matches.
- Tests (`scripts/spell-cast*.test.mjs` or new `scripts/spell-cast-targets.test.mjs`):
  targeted unlinked token → target list holds the BASE actor; synthetic caster →
  anchor resolution uses base id (mock `game.combat.combatants` with `actorUuid: "Actor.gob"`);
  linked token unchanged. RED → GREEN; sweep + check.

### Task 3 — attack-resolution + combat consumers
- `resolveAttackTarget()` L97 → `sw25ActorFromToken(token)`.
- `characterWeaponAttackFlow` / `monsterWeaponAttackFlow` → canonicalize `actor`,
  `monsterActor`, `targetActor` at entry (`resolveSw25BaseActor`).
- `evasion-challenge.mjs` L55 → canonicalize mapped actors.
- Tests in `scripts/attack-resolution.test.mjs` (+ evasion suite): unlinked token
  target → base actor returned and used for `effectModifierParts` seed; flows with
  synthetic `monsterActor` read the base ledger. RED → GREEN; sweep + check.

### Task 4 — remaining write/read boundaries
- `damage-application.mjs` L205-208: picker value `sw25ActorUuid(token)`; resolving
  consumer canonicalizes (`resolveSw25BaseActor`) after uuid lookup.
- `spell-healing.mjs` L149-152: same picker fix + consumer.
- `spell-damage.mjs` L275: `resolveSw25BaseActor(token.actor)`.
- `wordbreak.mjs` L26-28, L148: canonicalize (`sw25ActorFromToken` / `resolveSw25BaseActor`).
- `configured-effect.mjs` L499, `effect-configurator.mjs` L209: canonicalize.
- `monster-knowledge.mjs` L858-863, L908, L915: canonicalize `targetMonster`;
  `resolveBaseActorDocument` delegates to `resolveSw25BaseActor` (keeps logging).
- `critical-failure.mjs` `counterActor` delegates to `resolveSw25BaseActor`.
- `actor-sheet.mjs`: L242 `sw25EffectLedger(resolveSw25BaseActor(this.actor))`;
  L1086/L1150/L1519 handlers use the canonical actor for `effectModifierParts` /
  `sw25EffectModifier` (compute `const sw25Actor = resolveSw25BaseActor(this.actor)`
  at handler entry; sheet writes still use `this.actor`).
- `effects-tab.mjs` `prepareSw25EffectsTab`: canonicalize display actor.
- Tests per affected suite (wordbreak, monster-knowledge-roll, ui-integration,
  effects-tab suite if present, damage suites). RED → GREEN; sweep + check.

### Task 5 — engine + relay defense in depth
- `duration-engine.mjs` `participantActors()`: canonicalize `combatant.actor` via
  `resolveSw25BaseActor` (dedupe key unchanged: base id).
- `effect-relay.mjs` `resolveEffectActor()`: if uuid matches
  `SW25_TOKEN_ACTOR_UUID_PATTERN`, resolve base id via `game.actors.get(match[1])`
  before falling back to `fromUuid`.
- Tests: `scripts/effects-duration-engine.test.mjs` (unlinked combatant → base
  actor's effects processed), relay test if one exists (else new small suite).
  RED → GREEN; sweep + check.

### Task 6 — full headless validation
- All `scripts/*.test.mjs` EXIT=0; `npm run check` EXIT=0. Record in ledger
  `temp/sw25-sdd/2026-11-27-unlinked-tokens/progress.md`. No commit.

### Task 7 — live CDP validation with the UNLINKED goblin token
- Deploy-dir sync dance as in the Freeze Task 7 (move aside + SHA-256 manifest,
  sync workspace excl `.git`, launch Foundry world `kkk`, login Gamemaster).
- Scenarios (goblin token `6uCcxpvesV3wuBYK` stays `actorLink:false`):
  (a) cast Freeze at the unlinked goblin → sw25Effect on the WORLD actor
      `QRrZZBNDs6m7sd2A`, `system.changes` skill.all −4, world ledger −4,
      synthetic actor has NO sw25Effect;
  (b) recast → no `same-family-recast` block on the synthetic (choice handled on
      base; document behavior), still exactly one effect on base;
  (c) `monsterWeaponAttackFlow` with `monsterActor` = the SYNTHETIC `token.actor`
      → still folds −4 (flow-entry canonicalization), passive 10−4=6 / active `2d6 - 1`;
  (d) character attack flow targeting the unlinked goblin token
      (`resolveAttackTarget` → base) → evasion read from base;
  (e) `removeSw25Effect(worldActor, id)` → gone, ledger 0; direct delete still blocked;
  (f) effects tab context `prepareSw25EffectsTab(syntheticActor, true)` shows the
      Freeze row (display canonicalization);
  (g) caster side: cast from a synthetic caster view (if a character token is
      unlinked) → anchor resolves via base id (assert `durationAnchor.combatantId`
      matches the combatant).
- Evidence report `reports/unlinked-token-effects-report.md`; raw outputs under
  `temp/sw25-cdp/ut-*.out.json`.
- Cleanup: remove test effects/items/combat, restore world state, stop Foundry,
  restore deploy dir byte-for-byte and hash-verify against the manifest, update ledger.
