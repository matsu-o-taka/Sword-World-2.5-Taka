# Phase 5 enforcement — action & movement restrictions (M06/M07) + Phase 1 consumer catch-up

Date: 2026-12-12 (rev. 2 after builder check)
Status: draft for approval
Roadmap: `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md` (Phase 5 enforcement items + Phase 1 per-condition consumer map)

## Intent and why

The spell-mechanics roadmap shipped visibility for restrictions (0.23.2): the
Effects tab states what each effect modifies and every restricted condition
shows its action consequence as text. But the buttons are still honest-to-goodness
open: an unconscious or petrified character can still press "cast", a prone
monster's own accuracy roll misses its −2, and berserk does not stop spell
buttons. This phase completes the Phase 5 "enforcement" items so the system
itself says no at the real paths — always with a visible, system-branded
explanation (screen toast + chat message), never a silent failure that could
be mistaken for a Foundry error. It also closes the Phase 1 pending consumer
rows that do not depend on later phases and refreshes the per-condition
consumer map.

## Goals

- A single source of truth for "what may this actor not do right now, and
  why", derived from active condition effects and effect restriction payloads.
- Hard blocks on: casting (all modalities), weapon attacks (character and
  monster flows) and feat actions, and token movement when immobile; distance
  clamp for limited-movement effects.
- Berserk blocks casting other spells through the cast choke point.
- Prone −2 applied on every check/roll the system computes — including the
  monster active-mode Accuracy roll, the one flow that bypasses the shared
  modifier builder today.
- Curated, cited cast wiring so the M06/M07 spells that impose restrictions
  actually produce structured `system.restriction` payloads (Bind Operation's
  missing M07 binding included), mirroring how Phase 1 wired conditions.
- Every block produces a UI notification AND a chat message naming the actor,
  what they attempted, and which condition/effect forbids it; GM overrides are
  logged to chat as well.
- One global setting to switch enforcement off (returns to today's
  GM-adjudicated behaviour).

## Non-goals

- No enforcement of narrative/behavioural conditions (charmed, frightened,
  dominated, cursed behaviour) — GM adjudicates.
- No turn-control enforcement: a restricted combatant's turn still *begins*
  (side-initiative `handleAction` stays untouched) because the duration
  engine's turn anchors depend on turn edges. The system never auto-passes a
  restricted actor's turn and never blocks turn controls: players (and the GM
  for their monsters) keep full control of passing or ending the turn exactly
  as today; enforcement only touches cast, attack, feat actions and movement.
- No movement-mode engine (flight, levitation, wall-walk) and no speed
  enforcement beyond Phase 2's display computation.
- No poison/disease removal consumers (Phase 8), no perception consumers
  (Phase 9), no configurator payload editor (Phase 12 catch-up per the master
  plan).
- No server-authoritative anti-cheat. Enforcement hooks run on the initiating
  client; the goal is table-grade enforcement of normal play.
- No GM numeric-modifier editor (Phase 12).

## Anti-goals (failure modes to avoid)

- A block that shows nothing: any enforcement action without a visible notice
  is a bug.
- A block message that reads like a Foundry error: notices carry the system
  identity and name the condition/effect.
- Blocking the GM out of staging without an explicit one-click override.
- Blocking actions that are still legal (a prone character acts and casts;
  limited-move allows up to the payload distance).
- A malformed stored payload breaking hot paths (movement must never brick).

## Constraints

- Foundry VTT v14 APIs only; the movement hook is `preMoveToken`
  (`hookEvents.preMoveToken`, v14.370): fires on the initiating client before
  the update workflow concludes; **waypoints are final (readable, not
  writable)**; returning `false` rejects the movement; only `autoRotate` and
  `showRuler` are writable.
- Existing actors/items stay valid: the only data addition is the optional
  `system.restriction` payload on `sw25Effect` (additive optional-field
  pattern already used by `effect-model.mjs`) plus the berserk row in the
  condition restriction table.
- Message language follows the existing system strings (English).
- TDD as usual: RED before implementation; `npm run check` EXIT 0; live CDP
  verification in world `kkk`.

## Approaches considered

1. **Central restriction service + hooks at the real paths (chosen).**
   One module owns the query ("what may this actor not do, and why"); the
   cast choke point, the attack/feat flows and the movement hook consume it.
   Pros: single source of truth, node-testable like the other services,
   exactly the query API the Phase 1 consumer map requires. Cons: one more
   module and several integrations to wire.
2. **Inline checks at each entry point.** Duplicated rules in several places,
   no shared query API, weaker tests. Rejected.
3. **Model restrictions as numeric-ledger entries.** Restrictions are
   boolean/behavioural; bending the numeric ledger's persisted shape out of
   purpose. Rejected.

## Design (chosen approach, detail)

### 1. Restriction service (`module/effects/restrictions.mjs`)

`sw25ActorRestrictions(actor)` returns, per facet, the active restriction with
human reason and source effect id, or `null`:

- `spellcast` — forbidden to cast (condition vocabulary:
  unconscious/asleep/paralyzed via `SW25_CONDITION_RESTRICTIONS`, effect
  payloads with `spellcast`, or the berserk condition's `cannotCastSpells`).
- `attack` / `act` — forbidden combat actions (cannotAct sources).
- `move` — `immobile` (hard block) or `limited` with the allowed distance.
- `longCheck` / `feat` — reserved facets in the payload schema, consumed only
  where a real path exists this phase (feat actions dispatch).

Sources merge to the most restrictive; every entry carries reason text
(condition label or effect name) and the source effect id.

**Read-path tolerance (write-path strictness):** unknown/invalid stored
payloads never throw in the hot paths. On read, a malformed source is skipped
and surfaced through the same GM-visible repair-report convention the
condition layer uses. "Fail loudly" applies to authoring/validation only
(write path, same convention as the condition value normalizer).

### 2. Authoring: curated cast wiring (no editor this phase)

Like Phase 1's condition work: the M06/M07 spells that impose restrictions
get curated, cited cast wiring that produces effects with structured
`system.restriction` payloads. Bind Operation gains its missing M07
limited-move binding. *(Superseded 2026-12-13: the shipped, accepted curated
row is `move` `immobile` — CR II p. 137 + CR I p. 125; no meter budget is
printed, so a `limited` binding was never authored. See
`module/rules/restriction-applications.mjs`.)* Free-text `scope`/`kind` in
the existing M06/M07 bindings is superseded by the structured payload where
a spell is wired.
The effect-configurator payload editor remains Phase 12 (master plan L225);
hand-authored GM effects are valid and validated on write.

**Units:** payloads store the source unit, meters (what the books print).
Conversion meters → grid units happens at enforcement time from the scene's
grid distance settings; the payload is never stored in squares.

### 3. Attack/action enforcement — corrected entry points

Verified against the code: `handleAction` (side-initiative.mjs) dispatches
turn-control only and is **not** an enforcement point (see Non-goals). The
enforcement points are the client-local flows:

- `characterWeaponAttackFlow` and `monsterWeaponAttackFlow`
  (`attack-resolution.mjs`) — blocked before any roll when `attack`/`act`
  applies; monsters are equally restricted.
- `executeFeatAction` (`feat-actions.mjs`) — feat dispatch validates the
  `feat` facet.

### 4. Token movement enforcement (`preMoveToken`)

A `preMoveToken` hook intercepts movement initiated by any client. Waypoints
are readable but final, so the hook decides and, when needed, re-issues:

- **Immobile** → return `false` (movement rejected) and post the notice pair.
  If the acting user is a GM, first offer the one-click override dialog
  ("Move anyway (GM)"); confirming re-issues the original movement unchanged
  and posts a public override note to chat.
- **Limited move** → measure the cumulative polyline length of the readable
  waypoints in grid units against the payload budget (meters converted per
  scene grid). Within budget → allow. Exceeded → return `false` and re-issue
  the truncated movement (same origin, truncated at the allowed distance,
  snapped to the grid) plus a notice explaining the clamp. Multi-waypoint
  drags share one cumulative budget; whether the re-issue animates along the
  truncated path is a builder call.
- Selection, rotation, measurement and non-movement updates are untouched.

### 5. Notices (every block, no exceptions)

Each enforcement event posts:

1. a `ui.notifications.warn` toast to the acting user, and
2. a chat message in the existing system chat-card style — whispered to the
   acting user and the GM — naming the actor, the attempted action, and the
   forbidding condition/effect. GM overrides are always a public chat note.

**Throttling:** identical notices (same actor + facet + reason) are emitted at
most once per 5 seconds; the block itself always applies. This keeps a held
arrow key from spamming chat without ever hiding the fact a block happened.

### 6. GM override — one shared mechanism, all three paths

The one-click override is a shared helper used by cast, attack/feat and
movement enforcement. It is offered **only when the acting user is a GM**;
player attempts are always hard-blocked with the notice pair (the GM sees the
whisper and can act). Overrides are logged publicly to chat. (User-confirmed
for movement; extended uniformly to cast/attack per the GM-adjudication
philosophy — flagged as a call for review.)

### 7. Phase 1 consumer catch-up — corrected state

- **prone −2**: already shipped through `effectModifierParts`
  (roll-modifiers.mjs): applied to skill checks, character attacks, defender
  Evasion, Magic Power and Monster Knowledge, covered by
  `effects-condition-consumers.test.mjs`. The master plan table row
  ("modifier: no") is stale and gets corrected. Remaining gap this phase: the
  monster active-mode Accuracy roll uses the numeric ledger only and bypasses
  the Condition row — extend it there.
- **berserk**: added to the condition restriction table as
  `cannotCastSpells`, consumed by the cast choke point. The +6 physical damage
  rider binds through the existing M04 damage target if the vocabulary has a
  fitting key; if it does not, it stays manual with a note in the consumer
  map (decided at build time, recorded in the report).
- **Consumer map**: the per-condition table in the master plan is updated:
  asleep/unconscious/paralyzed → enforced (cast, act, move); prone → applied,
  monster-Accuracy gap closed; berserk → cast blocked; the rest unchanged with
  their scheduled phases.

### 8. Setting

Single boolean setting "enforce action & movement restrictions", default ON.
OFF short-circuits the service to "no restrictions" (the 0.23.2 status quo).
There is deliberately no second visibility setting (notice behaviour is fixed
as §5).

## Tests

- Unit: service merge/priority/reason per source; payload validation (write)
  and read-path tolerance + repair report; meters→grid conversion.
- Cast: each restriction source blocks each of the three modalities + item
  sheet path via `prepareSpellCast`, reason present, no MP spent; berserk
  blocks spell casts; GM override path (dialog) only for GM users.
- Attacks/feats: character and monster attack flows and feat dispatch blocked
  before any roll.
- Movement: polyline distance/cumulative budget/truncation math as pure
  functions; hook behaviour verified live via CDP (drag a petrified token →
  cancelled + notice; GM override; limited-move clamp re-issue).
- Prone: monster active-mode Accuracy now includes the −2.
- Consumer suite rows updated; `npm run check` EXIT 0; live CDP script in
  world `kkk` for one representative spell per restriction kind (Sleep →
  cannot act/move, Bind Operation → limited move, Berserk → cannot cast,
  prone −2).

## Left to the builder

- Exact copy of notices and the GM override dialog (English, following
  existing string tone).
- Grid-distance details (diagonal rule) — follow the scene's grid rules;
  document the choice.
- Whether the truncated re-issue animates (builder call).
- Multi-token drags: evaluate per token; cancelling on the first restricted
  token cancels the whole drag is acceptable.
- Where the +6 berserk damage lands (see §7).
