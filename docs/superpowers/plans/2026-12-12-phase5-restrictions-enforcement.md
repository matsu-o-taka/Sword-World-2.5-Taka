# Phase 5 Enforcement — Action & Movement Restrictions (M06/M07) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mechanically enforce M06/M07 restrictions (cast, attack/feat, token movement) from active condition effects and structured `system.restriction` payloads, always with visible system-branded notices, plus the Phase 1 consumer catch-up (prone monster-Accuracy gap, berserk cast block).

**Architecture:** One query module (`restrictions.mjs`) owns "what may this actor not do, and why", merging the condition vocabulary, effect payloads and the berserk row. Consumers: `prepareSpellCast` (cast choke point), the two weapon-attack flows + `executeFeatAction`, and a `preMoveToken` hook with reject + re-issue for clamping. A shared notices/override helper (toast + chat whisper + 5 s throttle; GM-only one-click override) serves all paths.

**Tech Stack:** Foundry VTT v14 APIs (`preMoveToken` — waypoints readable/final, `false` rejects; `DialogV2`; `ui.notifications`; `ChatMessage`), plain Node test scripts in `scripts/*.test.mjs` (no framework), ES modules.

**Spec:** `docs/superpowers/specs/2026-12-12-phase5-restrictions-enforcement-design.md` (rev. 2 — read it; this plan argues from it)

## Global Constraints

- Foundry v14 APIs only; consult `foundry-api-docs/official-v14/` before any Document/hook API. `preMoveToken` v14.370: fires on the initiating client; waypoints final (readable, NOT writable); return `false` rejects; only `autoRotate`/`showRuler` writable.
- Additive data only: optional `system.restriction` on `sw25Effect` following the additive optional-field pattern of `module/effects/effect-model.mjs`; berserk row added to `SW25_CONDITION_RESTRICTIONS`. No migration; existing documents stay valid.
- Payloads store METERS (source unit). Meters → grid conversion happens at enforcement time from `canvas.grid.distance` / `canvas.grid.size`.
- Read-path tolerance: a malformed stored payload never throws in hot paths — skip that source + GM-visible repair report (condition read convention, `conditions.mjs` L225). "Fail loudly" is write-path only.
- Message language: English, matching existing system strings.
- TDD: every task writes the failing test first and watches it fail. Suites are plain Node scripts (`scripts/<name>.test.mjs`, `assert/strict`, final `console.log("<name>.test.mjs: OK ...")`), registered in `package.json` `scripts.check`.
- No commits/push/deploy to FoundryPortable beyond what each task states. Final live verification in world `kkk` via CDP helper `D:\Foundry Assets\temp\sw25-cdp\cdp-run.mjs`.
- Windows/PowerShell; no Unix utilities; never write temp artifacts outside `temp/` or `C:\Users\bayus\AppData\Local\Temp\opencode`.

## Review Focus

1. **Malformed stored payload must not brick anything** — one bad `system.restriction` must not kill casting, attacks, or ALL token movement. Pinned by: Task 2 test `tolerates malformed stored payloads (skip + repair report)`.
2. **Berserk blocks casting but NOT attacking** — a berserk actor swings fine. Pinned by: Task 2 test `berserk yields spellcast facet only (attack/act remain null)`.
3. **Prone must never block** — prone actor still casts, attacks and moves; only −2 applies. Pinned by: Task 5 test `prone does not block cast` and Task 6 test `prone does not block attacks`.
4. **Limited move at exactly the budget is allowed** — clamping only on exceed. Pinned by: Task 7 test `path within budget is untouched (boundary inclusive)`.
5. **Overrides are never offered to players** — non-GM attempts get hard block + notice only. Pinned by: Task 4 test `override helper refuses non-GM users without dialog`, and CDP check in Task 8.

---

### Task 1: Restriction payload schema + write-path validator

**Files:**
- Modify: `module/effects/effect-model.mjs` (additive optional `system.restriction` field declaration, same pattern as existing optional fields)
- Create: `module/effects/restrictions.mjs` (starts with facets + validator only)
- Test: `scripts/restrictions-schema.test.mjs`

**Interfaces:**
- Consumes: nothing (first task).
- Produces: `SW25_RESTRICTION_FACETS` (`Object.freeze(["spellcast","attack","act","move","longCheck","feat"])`); `validateSw25RestrictionPayload(value)` → `{ok:true, payload:{facet, mode?, moveLimitMeters?, note?}} | {ok:false, code:"invalid-restriction"|"unknown-facet"|"invalid-mode"|"invalid-limit"}`. Payload shape: `facet` required ∈ facets; `mode` required iff facet `"move"` ∈ {"immobile","limited"}; `moveLimitMeters` required > 0 iff mode `"limited"`, forbidden otherwise; `note` optional string.

- [ ] **Step 1: Write failing test** — `scripts/restrictions-schema.test.mjs` asserting: valid spellcast payload `{facet:"spellcast"}` → ok; valid limited `{facet:"move",mode:"limited",moveLimitMeters:4}` → ok, payload echo; immobile `{facet:"move",mode:"immobile"}` → ok; unknown facet `"teleport"` → `{ok:false,code:"unknown-facet"}`; `mode:"limited"` without `moveLimitMeters` → `"invalid-limit"`; negative limit → `"invalid-limit"`; `moveLimitMeters` on facet `"attack"` → `"invalid-mode"`; non-object (`"x"`, `null`) → `"invalid-restriction"`.
- [ ] **Step 2: Run** `node scripts/restrictions-schema.test.mjs` → FAIL (module not found).
- [ ] **Step 3: Implement** validator in `module/effects/restrictions.mjs`; declare the optional field in `effect-model.mjs` following its existing additive optional-field comment/declaration pattern (no schema code — this project stores sw25Effect system as validated payload fields, see `effect-model.mjs` comments DEC-41/DEC-49).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git add module/effects/effect-model.mjs module/effects/restrictions.mjs scripts/restrictions-schema.test.mjs package.json` (register suite in `scripts.check` now) ; message: `Phase 5 enforcement T1: restriction payload schema + write-path validator`.

### Task 2: Restriction service (query API, berserk row, setting, read tolerance)

**Files:**
- Modify: `module/effects/conditions.mjs` (add berserk to `SW25_CONDITION_RESTRICTIONS`: `berserk: Object.freeze({ cannotCastSpells: true })`)
- Modify: `module/ui/game-rules.mjs` (register boolean setting `enforceActionRestrictions`, default `true`, in the system's settings group)
- Modify: `module/effects/restrictions.mjs` (service)
- Test: `scripts/restrictions-service.test.mjs`

**Interfaces:**
- Consumes: `validateSw25RestrictionPayload` (Task 1); `sw25ConditionState(actor)` / `SW25_CONDITION_RESTRICTIONS` / `SW25_CONDITION_LABELS` from `conditions.mjs`; `sw25EffectLedger`-style effect iteration — read `actor.effects` as Map or Array exactly like `effective-values.mjs` L181-183 does.
- Produces: `sw25ActorRestrictions(actor)` → object with keys `spellcast, attack, act, move, longCheck, feat`, each `null` or `{facet, reason, sourceId, mode?, moveLimitMeters?}`. Merge rule: condition vocabulary and effect payloads both contribute; most-restrictive wins per facet (`immobile` beats `limited`); condition-derived reason = `${condition label} (condition)`; payload-derived reason = effect name. `cannotAct` → fills `act` and `attack`; `immobile` → `move` `{mode:"immobile"}`; `cannotCastSpells` → `spellcast`. `sw25RestrictionRepairReport(actor)` → array of `{sourceId, problem}` for skipped malformed payloads. Setting OFF (`enforceActionRestrictions === false`) → every facet `null`, report empty. All pure Node-safe (no Foundry globals except `game.settings.get`, guarded `typeof game !== "undefined"` fallback to enabled for tests).

- [ ] **Step 1: Write failing test** — fake actor `{effects:[...]}` (array form) covering: asleep condition → `spellcast/act/attack` set + `move {mode:"immobile"}`; effect payload `{facet:"move",mode:"limited",moveLimitMeters:4}` on an awake actor → `move {mode:"limited",moveLimitMeters:4}`; effect name as reason; berserk condition → `spellcast` set, `attack`/`act` **null**; malformed payload skipped + appears in repair report; setting forced off (stub `game.settings.get`) → all null; unconscious beats a limited-move payload → `move` immobile.
- [ ] **Step 2: Run** → FAIL (functions missing).
- [ ] **Step 3: Implement** in `restrictions.mjs` + berserk row + setting registration.
- [ ] **Step 4: Run** → PASS. Also run `node scripts/effects-condition-lifecycle.test.mjs` (berserk row must not break the curated condition table assertions — if that suite pins the exact table contents, update its expected set in the same step, keeping its style).
- [ ] **Step 5: Commit** — `Phase 5 enforcement T2: restriction service, berserk cannotCastSpells, setting, read tolerance`.

### Task 3: Notices + GM override helper

**Files:**
- Create: `module/effects/restriction-notices.mjs`
- Test: `scripts/restriction-notices.test.mjs`

**Interfaces:**
- Consumes: service entries (Task 2 shape). Foundry globals (`ui.notifications`, `ChatMessage`, `foundry.applications.api.DialogV2`, `game.user.isGM`) accessed lazily and injectable for tests: every function accepts an optional `env` argument `{ notify, createChatMessage, isGM, dialogConfirm, now }` defaulting to the real Foundry objects — this is how Node tests exercise the logic without stubbing globals.
- Produces: `sw25ReportRestrictionBlock({actor, facet, reason, action}, env?)` → posts `env.notify(reason-text)` + `env.createChatMessage({content, whisper:[acting user id, ...gmUserIds]})`; content names actor, attempted `action`, and `reason`; throttle: identical `(actor.id, facet, action, reason)` emits at most once per 5000 ms (first one always emits). `sw25MaybeOverrideForGM({actor, facet, reason, action}, env?)` → `Promise<boolean>`: non-GM → `false` without dialog; GM → `env.dialogConfirm(...)`; `true` posts a PUBLIC chat note "GM override: <actor> <action> despite <reason>".

- [ ] **Step 1: Write failing test** — first call emits toast + one whisper chat message containing actor name + action + reason; repeat within 5000 ms emits nothing (inject `now`); after 5001 ms emits again; non-GM `sw25MaybeOverrideForGM` resolves `false` and never calls `dialogConfirm`; GM + confirmed → resolves `true` + public chat note; GM + rejected → `false`, no note.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** (DialogV2 confirm follows the project's existing DialogV2 usage; chat message uses the system's existing chat-card conventions).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `Phase 5 enforcement T3: restriction notices (toast+chat, 5s throttle) and GM override helper`.

### Task 4: Cast enforcement (prepareSpellCast + three entry points + berserk)

**Files:**
- Modify: `module/rules/spell-cast.mjs` (`prepareSpellCast` ~L1657; blocked branches of `castSpellAsMajor` ~L2019-2023, `castSpellAsMinor` ~L2156, `castSpellInCombatPreparation` ~L2172)
- Test: `scripts/restrictions-cast.test.mjs`

**Interfaces:**
- Consumes: `sw25ActorRestrictions`, `sw25ReportRestrictionBlock`, `sw25MaybeOverrideForGM` (Tasks 2-3).
- Produces: `prepareSpellCast({actor, spell})` result gains optional `restriction` (the service's `spellcast` entry) when blocked by restriction, after its existing MP/class/target checks. Entry points: on restriction-blocked, call the report helper; if user is GM, `await sw25MaybeOverrideForGM` — override ⇒ continue the cast as if not blocked (log already posted); otherwise return.

- [ ] **Step 1: Write failing test** (Node, calling the exported `prepareSpellCast` directly with fake actors, mirroring existing spell-cast tests' fake-actor style): asleep actor + any spell → `{blocked:true, reason contains "asleep", restriction.facet==="spellcast"}`; berserk actor + spell → blocked with spellcast facet; **prone actor → NOT blocked** (existing behaviour intact); paralyzed actor → blocked; override plumbing is entry-point-level → assert via source scan like `ui-integration.test.mjs` does (each of the three entry-point blocked branches references `sw25MaybeOverrideForGM` and `sw25ReportRestrictionBlock`).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** in `prepareSpellCast` (query + attach `restriction` to the blocked result) and the three blocked branches (report + GM override await).
- [ ] **Step 4: Run** → PASS, plus `node scripts/spell-cast.test.mjs` (no regression).
- [ ] **Step 5: Commit** — `Phase 5 enforcement T4: cast restrictions at prepareSpellCast + entry points, berserk`.

### Task 5: Attack & feat enforcement

**Files:**
- Modify: `module/combat/attack-resolution.mjs` (top of `characterWeaponAttackFlow` and `monsterWeaponAttackFlow`)
- Modify: `module/rules/feat-actions.mjs` (top of `executeFeatAction`)
- Test: `scripts/restrictions-actions.test.mjs`

**Interfaces:**
- Consumes: service + notices/override (Tasks 2-3).
- Produces: pure decision helper exported from `restrictions.mjs`: `sw25CombatActionBlock(actor, kind)` with `kind ∈ {"attack","feat"}` → block entry or `null` (maps `attack`→attack facet; `act` also blocks both kinds). The three flows call it first, report + GM-override on block, and return early with the reason.

- [ ] **Step 1: Write failing test** — asleep actor → `sw25CombatActionBlock(actor,"attack")` non-null with reason; **prone → null**; berserk → null for attacks; paralyzed → non-null for both kinds; source scan: both attack flows and `executeFeatAction` reference the helper and the report/override helpers.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** helper + wiring in the three flows.
- [ ] **Step 4: Run** → PASS + `node scripts/attack-resolution.test.mjs`, `node scripts/feat-actions.test.mjs`.
- [ ] **Step 5: Commit** — `Phase 5 enforcement T5: attack and feat action restrictions`.

### Task 6: Movement math (pure) + `preMoveToken` hook

**Files:**
- Create: `module/effects/movement-math.mjs`
- Create: `module/effects/movement-restrictions.mjs`
- Modify: `sw25.mjs` (register the hook during init: `registerSw25MovementRestrictions()`)
- Test: `scripts/restrictions-movement.test.mjs`

**Interfaces:**
- Consumes: service (`move` facet), notices/override (Task 3).
- Produces (pure, Node-testable):
  - `sw25MetersToPx(meters, gridDistance, gridSizePx)` → `meters / gridDistance * gridSizePx`
  - `sw25PathLengthPx(waypoints)` → polyline length in px (waypoints: `[{x,y}, ...]`)
  - `sw25TruncatePathPx(waypoints, maxPx)` → `{points, truncated}` — boundary inclusive: length ≤ maxPx returns input, `truncated:false`
- Hook: `registerSw25MovementRestrictions()` registers `Hooks.on("preMoveToken", handler)`; `handler(tokenDoc, movement, operation)` also exported for direct tests. Logic:
  - Guard: `operation?.sw25RestrictionReissue === true` → allow (return).
  - Query actor = `tokenDoc.actor`; no `move` restriction → allow.
  - `immobile`: return `false`; if GM user → `await sw25MaybeOverrideForGM({action:"move"})`; confirmed → re-issue original destination (last waypoint) via `tokenDoc.update({x, y}, {sw25RestrictionReissue:true})`; then report override note (inside override helper). Non-GM → `sw25ReportRestrictionBlock({action:"move"})`.
  - `limited`: budget = `sw25MetersToPx(moveLimitMeters, canvas.grid.distance, canvas.grid.size)`; path = origin + `movement.waypoints`; if `sw25PathLengthPx(path) <= budget` → allow. Else → return `false`; GM: override dialog → re-issue ORIGINAL last waypoint (guard option); non-GM: re-issue truncated endpoint from `sw25TruncatePathPx` (direct `update({x,y}, {sw25RestrictionReissue:true})`) + report "movement clamped to X m".
  - Non-movement updates and selection/rotation untouched (only x/y-changing movement operations are inspected).

- [ ] **Step 1: Write failing test** — math: meters→px; straight path length; 2-segment polyline length; boundary (exactly budget → not truncated); over-budget → truncated to budget along first segment then next; handler (fake tokenDoc `{actor, update: recorded}`, `movement:{waypoints}`, fake env injected via exported setter `__setSw25NoticeEnvForTests(env)` same injection pattern as Task 3): immobile non-GM → returns false, update NOT called, notice emitted; immobile GM + confirmed → false returned, update called with original last waypoint + guard option; limited within budget → undefined (allowed), no update; limited over budget non-GM → false, update called with truncated point + clamp notice; guard option in operation → allowed without checks.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** both modules + hook registration in `sw25.mjs`.
- [ ] **Step 4: Run** → PASS + `node scripts/module-load-smoke.test.mjs` (new modules import clean).
- [ ] **Step 5: Commit** — `Phase 5 enforcement T6: preMoveToken movement restrictions (immobile block, limited clamp, GM override)`.

### Task 7: Curated restriction applications (M06/M07 cast wiring)

**Files:**
- Create: `module/rules/restriction-applications.mjs` (mirrors `module/rules/condition-applications.mjs` structure and citation style)
- Modify: the cast flow where condition applications are consumed (the same point applies the new restriction payloads to the created effect's `system.restriction`)
- Test: `scripts/restrictions-applications.test.mjs`

**Interfaces:**
- Consumes: `validateSw25RestrictionPayload` (Task 1); the curated condition applications table (read its consumer call site first — where `SW25_SPELL_CONDITION_APPLICATIONS` is consumed during cast, apply the parallel restriction table there).
- Produces: `SW25_SPELL_RESTRICTION_APPLICATIONS` — frozen table keyed by spell name (same keying as the condition table), each row `{ facet, mode?, moveLimitMeters?, citation }` with `citation` naming book + page. Minimum rows (verify each against `Sword-World-Sources/` PDFs before writing; extend if the Phase 0 ledger shows more non-condition M06/M07 spells): Bind Operation → `{facet:"move", mode:"limited", moveLimitMeters:<per CR II text>, citation:"CR II ..."}`; Distraction → `{facet:"spellcast", citation:"CR ..."}`. Spells whose restriction is already a condition (Sleep→asleep, Paralyze→paralyzed, Stun→unconscious/stunned) are NOT rows here (condition vocabulary already enforces them). Cast flow: when creating the spell's effect, if a row matches, attach `system.restriction` (validated on write).

- [ ] **Step 1: Write failing test** — every row passes `validateSw25RestrictionPayload` and carries a non-empty `citation`; Bind Operation row has facet `move`/`limited` with positive meters; source scan: the cast-flow consumption point references `SW25_SPELL_RESTRICTION_APPLICATIONS` and writes `system.restriction` onto the created effect; cast-integration test following the condition applications' existing integration test pattern (cast the spell → created effect carries the payload) mirroring `effects-condition-consumers.test.mjs` cast-integration style.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** table + cast wiring. **Verify every citation against the actual PDF page before adding the row** (workspace rule: no rule from memory).
- [ ] **Step 4: Run** → PASS + `node scripts/spell-cast.test.mjs`, `node scripts/effects-condition-consumers.test.mjs`.
- [ ] **Step 5: Commit** — `Phase 5 enforcement T7: curated spell restriction applications (Bind Operation limited move, Distraction spellcast)`.

### Task 8: Prone monster-Accuracy gap + master plan consumer map + full verification

**Files:**
- Modify: `module/combat/attack-resolution.mjs` (monster active-mode Accuracy roll: add the shared modifier parts that include the Condition row, same call the character path uses)
- Modify: `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md` (Phase 5 items checked with status note; Phase 1 consumer table rows updated: asleep/unconscious/paralyzed → enforced; prone → applied, monster-Accuracy gap closed; berserk → cast blocked)
- Modify: `package.json` (final suite registrations)
- Test: `scripts/restrictions-monster-accuracy.test.mjs` + final full run

**Interfaces:**
- Consumes: `effectModifierParts` (already exported by `roll-modifiers.mjs`, already includes prone −2 as a "Condition" row for character paths).
- Produces: monster active-mode Accuracy assembly includes the Condition row; no behaviour change when no conditions are active.

- [ ] **Step 1: Write failing test** — monster actor with prone condition: assembled active-Accuracy parts contain the −2 Condition row; monster without conditions: parts identical to today (regression).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the modifier-parts call in the monster Accuracy assembly.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Update master plan** (Phase 5 status note: enforcement shipped, keep the visibility note; consumer table rows per spec §7; tick the completed Phase 5 checkboxes).
- [ ] **Step 6: Full check** — `npm run check` → EXIT 0 (all suites incl. the new ones from Tasks 1-8).
- [ ] **Step 7: Live CDP verification in world `kkk`** (scripts in `D:\Foundry Assets\temp\sw25-cdp\`, report in `reports/sw25-taka/2026-12-12-phase5-enforcement.md`): redeploy system to `FoundryPortable\Data\systems\sw25-taka` (robocopy, exclude `.git`), restart Foundry (`--world=kkk`, CDP 9222, verify `/game` 200), then: cast Sleep on a token → sheet cannot cast (toast + chat whisper), token drag cancelled with chat notice; GM override dialog appears for GM drag and re-issues on confirm with public note; cast Bind Operation → drag beyond the payload limit clamps to the allowed distance with notice; berserk actor (inject condition effect via `applySw25Effect`) → attack allowed, cast blocked; prone monster attack shows the −2 row. Restore all injected effects (`removeSw25Effect`).
- [ ] **Step 8: Commit** — `Phase 5 enforcement T8: monster accuracy condition row, consumer map refresh, live verification`.
