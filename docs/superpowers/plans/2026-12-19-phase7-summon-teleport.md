# Phase 7 — Teleport & summon with entity lifecycle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the two Phase 7 exemplars end-to-end on a spell-agnostic entity-lifecycle backbone: **Summon Fairy** (M09 — creates an independent world Actor + scene Token owned by the caster, carries a 3-round `sw25Effect` whose stored restriction blocks the caster's Fairy Magic, joins the caster's Side Initiative side) and **Escape** (M08 — relocates the target's token to a GM-marked per-scene temple point, ignoring walls, Resistance Optional through the existing flow), plus the **inverse lifecycle**: deleting any linked document (token, actor, wall, region) unlinks it from the owning effect, voids a summon effect when its token/actor dies, and notices the owner + GMs — never a dangling link, never a crash.

**Architecture:** Grow the Phase 6 `system.linked = { walls, regions }` contract additively to `{ walls, regions, tokens, actors }` (schema stays v1) and extend `sw25DeleteLinkedDocuments` + `removeSw25Effect`. New `module/entities/` layer, all env-injectable and headless-testable:

- `summon-fairy.mjs` — exemplar constants, pack candidate query (level-3 fairies), DialogV2 pick, world-Actor import + ownership grant (`OWNER` for the caster's user), Token placement, effect application payload, GM-side executor, cast dispatch, combatant side registration.
- `entity-relay.mjs` — player→GM transport on the shared `system.sw25-taka` socket (`entity-request`/`entity-ack`), mirroring `module/effects/effect-relay.mjs`: world-actor/token creation and effect writes require GM authority; no local fallback (`no-gm` rejects fast).
- `escape-teleport.mjs` — name-keyed dispatch consumed from `createCastEffects` (before `hasCastPersistentComponent`, exactly like the barrier branch), pre-cast advisory seam (never blocks), direct token update with `animate: false` to the temple flag point, chat narration, per-target zone notice.
- `entity-ui.mjs` + `temple-point.mjs` — scene flag `flags["sw25-taka"].temple = { x, y, name? }`, GM scene-directory context-menu tool (Phase 6 zone-tool pattern, DialogV2), `game.sw25.entities = { templeOf, summonersFor }`.
- `entity-lifecycle-hooks.mjs` — `preDelete*` hooks (per-type registrations in `sw25.mjs` init) scanning `game.actors` for the owning effect: unlink walls/regions with a throttled notice; void the effect when a linked summon token/actor dies (local on GM, `remove` relayed for a player deleting their owned summon Actor; GM offline → accepted limitation, no local write, no throw).

**Tech Stack:** Foundry VTT v14.370 core document APIs (`Actor.create`, `scene.createEmbeddedDocuments("Token", …)`, `TokenDocument#update(data, { animate: false })`, `Combatant` embedded in `Combat`, `DialogV2.wait`, `foundry.utils.fromUuidSync`), plain ES modules, `node:assert/strict` test scripts registered in the `package.json` `check` chain.

**Spec:** `docs/superpowers/specs/2026-12-18-phase7-summon-teleport-design.md` (approved 2026-12-19 — read it FIRST; every decision there is binding, including the accepted limitations: caster-Actor deletion orphan and GM-offline dangling link).

## Global Constraints

- **Foundry v14 only** (`system.json` compatibility stays `minimum: "14"`, `verified: "14"`); consult `foundry-api-docs/official-v14/` before implementing each API; JSDoc + runtime checks, no new dependencies.
- **Rules (verified, cite document+page in comments where stated):** Escape — Core Rulebook III p. 140 (Divine 12, MP3, Target 1 Character, Range 2 (30m), Instant, Resistance Optional; "This spell ignores any sort of walls, barriers, etc."; teleports to the closest temple of the caster's god — automated as the scene's GM-marked temple point). Summon Fairy — Core Rulebook II p. 161 + pp. 161-163 (Fairy Magic 2, MP6 + 5-point mako stone [manual], Touch, Duration 30 seconds (3 rounds), Resistance N/A; 3rd-level fairy obeying as under Obey Command [Magus Arts p. 87, manual]; the caster may not cast Fairy Magic while active). Never reinterpret rules; cite in JSDoc/comments; document uncertainty rather than guess.
- **No data-pass edits:** do NOT edit `module/data/spell-mechanics-bindings.json`, the spell compendiums, or the catalogue. The exemplar driving facts live in `summon-fairy.mjs` constants: `SW25_SUMMON_FAIRY` (spell name, creature level **3**, duration **3 rounds**, forbidden spell family tag `fairy-magic`) and `SW25_SUMMON_FAIRY_CLASSIFICATIONS` (fairy/fairies) — **no fixed pack/package/collection id and no compendium UUID**. Candidates come from the shared local-compendium resolver (`module/content/local-compendia.mjs`) over any compatible local Actor compendium, filtered by real document data (`Actor.type === "monster"`, level 3, normalized `system.monsterType`); the optional preferred package is ordered first per document when present and accessible, never required.
- **Additive schema only** (schema stays v1, DEC-41): `system.linked` gains `tokens` + `actors` (nullable ArrayField(StringField)); `system.restriction` gains optional `spellTag` (StringField). Existing documents stay valid. The `mode` rule and frozen vocabularies in `restrictions.mjs` stay unchanged.
- **No `mode` on the spellcast restriction payload:** `{ facet: "spellcast", spellTag: "fairy-magic", note: "Summon Fairy — the caster may not cast any Fairy Magic (CR II p. 161)" }`.
- **Ownership = `OWNER` for the caster's user id** in the new world Actor's `ownership`, preserving existing entries (`CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER`; pattern `module/combat/monster-knowledge.mjs` L365-387). New world Actor is an independent import (never a live pack reference); its name stays the statblock name (no `[Summon]` prefix).
- **Side Initiative:** summoned Combatant joins the **caster's side** (`character` caster → `"players"`, otherwise `"monsters"`), recorded as flag `flags["sw25-taka"].summonSide` on the Combatant and honored by the `characterCombatants`/`monsterCombatants` helpers (`module/combat/side-initiative.mjs` L88-89). Initiative numbers are irrelevant; the existing monster fixed-initiative hook stays.
- **Notices, never blocks** for advisories (no temple marked, missing tokens, zone notice); Escape still MOVES the target after resolution — that is the spell effect. No block ever from relocation or lifecycle notices.
- **Env-injectable, headless-first:** every new service takes an optional `env` with async default seams resolved lazily (defaults read Foundry globals only when called); tests never need Foundry.
- **TDD per task:** write the failing test(s) first, run them to see RED, implement, see GREEN, then `npm run check` EXIT 0. Append every new test file to `package.json` `scripts.check` in the same task.
- **Write guard (DEC-36):** `sw25Effect` writes go ONLY through EffectService functions (`applySw25Effect`, `removeSw25Effect`, `sw25WriteSw25EffectLinked`, …). Never `effect.update(...)` directly.
- **No commits/pushes/releases without explicit user authorization** (the release task is a gate). Reports live in `D:\Foundry Assets\reports\sw25-taka\`, never inside the module. Helper scripts live in `temp/sw25-cdp/`.
- Existing suites must stay green: `restrictions-*.test.mjs`, `effects-*.test.mjs`, `spell-cast*.test.mjs`, `zones-*.test.mjs`, `side-turn-control.test.mjs`, `tracker-initiative.test.mjs`, `module-import-integrity.test.mjs`, `module-load-smoke.test.mjs`.

## Review Focus — 5 uncovered input classes (each pinned by a test)

1. **Missing world context:** no active scene / caster token off-scene / unmarked temple / target actor without a token on the scene. Expected: one notice, no actor/token/effect created beyond what the cast flow already did, no throw; Escape relocation skipped with chat narration; Summon Fairy handler returns `{ ok: false, code: "no-context" }`. (Task 5, Task 7, Task 10.)
2. **Cancel & empty data:** fairy pick cancelled or dismissed; no compatible local Actor compendium content / no matching level-3 fairy entry. Expected: cancelled declaration aborts BEFORE MP deduction (`{ cast: false, cancelled: true, mpSpent: 0 }`); no candidates → informative notice + cancelled, no MP spent, no actor/token/effect. (Task 5, Task 9.)
3. **Resistance & destination edges:** Escape with Resistance Optional — rejecting target never moves, accepting target moves; multiple targets incl. duplicate target objects move each distinct target once; target already at the temple point → idempotent update, no error; token width/height ≠ 1 → exact top-left center math. (Task 10.)
4. **Lifecycle races & authority boundaries:** token+actor of one summon deleted in sequence → effect voided once, single notice, no recursion; external wall deletion → uuid removed from `linked.walls`, effect survives, notice; linked doc preDeleted during forward cleanup (`removeSw25Effect` → `sw25DeleteLinkedDocuments`) → hook sees no owning effect, no-op; effect apply rejection → created actor/token rolled back; non-GM player deletes their owned summon Actor → `remove` relayed to GM, no local write; no GM connected → relay rejects `no-gm`, caught, no throw; cleanup tolerates already-deleted linked docs (`{ deleted, missing }`). (Task 1, Task 7, Task 11.)
5. **Recast / stacking & independence:** recasting Summon Fairy replaces the prior effect and its cleanup deletes the prior fairy's token+actor, leaving exactly one; two independent cast effects never delete each other's linked documents (cleanup reads only the removed effect's `system.linked`); tagged restriction blocks only matching-school casts while an untagged spellcast payload blocks all; character-caster summon counts in `characterCombatants` (`players`), monster-caster summon in `monsterCombatants` (`monsters`). (Task 2, Task 3, Task 8.)

---

### Task 1: `system.linked` grows `tokens` + `actors`; tolerant cleanup over four keys

**Files:**
- Modify: `module/effects/effect-model.mjs` (the `linked` SchemaField ~L601-610)
- Modify: `module/effects/effect-service.mjs` (`sw25DeleteLinkedDocuments` ~L1335-1367)
- Test: `scripts/entities-linked-cleanup.test.mjs`
- Modify: `package.json` (append `node scripts/entities-linked-cleanup.test.mjs` to `check`)

**Interfaces:**
- Model: `system.linked` nullable SchemaField `{ walls, regions, tokens, actors }`, each `ArrayField(StringField)` with `{ required: false, nullable: true, initial: null }`; schema version stays 1. Full document UUIDs only (`Scene.x.Token.y`, `Actor.z`).
- `sw25DeleteLinkedDocuments(effect, env = {}) -> Promise<{deleted: string[], missing: string[]}>` — iterate keys `["walls", "regions", "tokens", "actors"]`; resolve each UUID via env `fromUuid` (default `foundry.utils.fromUuidSync`); delete each resolved document; collect misses/failures; absent `linked` → no resolver call, empty result. Return shape unchanged.

- [ ] **Step 1: Write the failing test** — mirror `scripts/zones-linked-cleanup.test.mjs` and `scripts/effects-effect-model.test.mjs`: (1) effect data with `linked: { walls: ["Scene.s.Wall.w"], regions: [], tokens: ["Scene.s.Token.t"], actors: ["Actor.a"] }` validates and normalizes, omitted `linked` → null; (2) cleanup over fake resolver: 1 wall + 1 region + 1 token + 1 actor resolved, 1 token UUID unresolvable → `deleted` lists the four deleted UUIDs, `missing` lists the unresolvable one; each resolved doc's `.delete()` called once; (3) `linked` absent → `{ deleted: [], missing: [] }` with the resolver never called; (4) `removeSw25Effect` integration (mirror the existing service test wiring): removing an effect whose `linked` holds a token + actor triggers cleanup deletes; (5) independence: two effects each with their own linked token + actor — cleanup of effect A deletes only A's token/actor, B's linked documents untouched (cleanup reads only the removed effect's `system.linked`).
- [ ] **Step 2: Run test to verify it fails** — `node scripts/entities-linked-cleanup.test.mjs` → FAIL (unknown keys / missing behavior).
- [ ] **Step 3: Implement** the two additive fields and the key loop (a module-level `const SW25_LINKED_KEYS = ["walls", "regions", "tokens", "actors"]` in effect-service.mjs exported for reuse if useful). Update the JSDoc comment block to name all four keys.
- [ ] **Step 4: Run test to verify it passes** — expected PASS; also run `node scripts/zones-linked-cleanup.test.mjs && node scripts/effects-effect-model.test.mjs && node scripts/effects-schema.test.mjs && node scripts/wordbreak-effect-service.test.mjs` — all pass.
- [ ] **Step 5: Commit** — `git add module/effects/effect-model.mjs module/effects/effect-service.mjs scripts/entities-linked-cleanup.test.mjs package.json && git commit -m "feat: sw25Effect linked tokens+actors schema and cleanup over four keys"`

---

### Task 2: Restriction payload `spellTag` (additive, optional, school-filtered)

**Files:**
- Modify: `module/effects/restrictions.mjs` (`validateSw25RestrictionPayload` L103-141; `payloadRestrictionSources` L280-306; `sw25ActorRestrictions` L337-358)
- Modify: `module/effects/effect-model.mjs` (`restriction` SchemaField ~L571-584)
- Test: `scripts/entities-restriction-tag.test.mjs`
- Modify: `package.json` (append `node scripts/entities-restriction-tag.test.mjs`)

**Interfaces:**
- Validator: optional `spellTag`. Absent/undefined → not echoed. Present must be a string; trim + lowercase; must match `/^[a-z0-9]+(?:-[a-z0-9]+)*$/`; malformed (non-string, blank, bad chars) → `{ ok: false, code: "invalid-restriction" }` (reuse the existing closed error-code set). Echo includes `spellTag` only when valid. **`mode` / `moveLimitMeters` rules and vocabularies unchanged.**
- Model: `restriction` SchemaField gains `spellTag: new fields.StringField({ required: false, nullable: true, blank: false, initial: null })`.
- Query: `sw25ActorRestrictions(actor, { spellTag } = {})` — payload candidates carry `spellTag` when present; a tagged payload candidate is ELIGIBLE only when `options.spellTag` is a non-blank string strictly equal to its `spellTag`; an untagged payload candidate is always eligible (existing behavior). Condition candidates always eligible. Matching entry is returned as today (`{ facet, reason, sourceId, ... }` — no need to clone spellTag onto the result; optional `spellTag` passthrough allowed if useful). Malformed stored payload (including malformed tag) is skipped and listed in `sw25RestrictionRepairReport(actor)`. `sw25CombatActionBlock` unchanged.

- [ ] **Step 1: Write the failing test** — (1) validator: `{ facet: "spellcast", spellTag: "Fairy-Magic ", note: "x" }` → ok, payload `{ facet: "spellcast", spellTag: "fairy-magic", note: "x" }` (echo read with null-stripping still revalidates); untagged payload echoes no `spellTag`; `spellTag: 42` / `""` / `"bad tag!"` → `{ ok: false, code: "invalid-restriction" }`; `{ facet: "move", mode: "limited", moveLimitMeters: 5, spellTag: "fairy-magic" }` valid; `{ facet: "spellcast", mode: "immobile" }` still `invalid-mode`; (2) model: an effect data payload with `restriction.spellTag` validates, omitted → null; (3) query, fake actor with one enabled sw25Effect `system.restriction = { facet: "spellcast", spellTag: "fairy-magic" }`: `sw25ActorRestrictions(actor, { spellTag: "fairy-magic" }).spellcast` non-null; `{ spellTag: "divine-magic" }` and no options → null; an untagged restriction blocks with and without options; (4) malformed stored `spellTag: 42` → skipped (null) + `sw25RestrictionRepairReport` entry mentions `invalid-restriction`; (5) setting OFF (injected stub) → all null; (6) schema/repair tolerance: stored payload with `spellTag: null` reads back as absent (existing null-strip behavior).
- [ ] **Step 2: Run test to verify it fails** — expected FAIL.
- [ ] **Step 3: Implement** the additive field/validator/filter; keep `sw25ActorRestrictions(actor)` one-arg calls byte-compatible for untagged payloads.
- [ ] **Step 4: Run test to verify it passes** + `node scripts/restrictions-schema.test.mjs && node scripts/restrictions-service.test.mjs && node scripts/restrictions-cast.test.mjs && node scripts/restrictions-applications.test.mjs && node scripts/effects-effect-model.test.mjs` still pass.
- [ ] **Step 5: Commit** — `git add module/effects/restrictions.mjs module/effects/effect-model.mjs scripts/entities-restriction-tag.test.mjs package.json && git commit -m "feat: optional restriction spellTag — school-filtered spellcast payloads"`

---

### Task 3: Spell school tag helper + cast gate consumes it

**Files:**
- Modify: `module/rules/spell-data.mjs` (export helpers beside `CLASS_SCHOOLS`/`schoolForClassName`)
- Modify: `module/rules/spell-cast.mjs` (`prepareSpellCast` L1750-1819, specifically the restriction gate at L1800-1809)
- Test: `scripts/entities-spell-tag-gate.test.mjs`
- Modify: `package.json` (append `node scripts/entities-spell-tag-gate.test.mjs`)

**Interfaces:**
- `schoolTagForClassName(className) -> string|null` — resolve the school via `schoolForClassName(className)` (CLASS_SCHOOLS L56-66), slug it: lowercase, whitespace runs → `-`, strip anything outside `[a-z0-9-]`, collapse repeats; null when no school. Verified slugs: fairy tamer → `fairy-magic`, priest → `divine-magic`, sorcerer → `truespeech-magic`, conjurer → `spiritualism-magic`, artificer → `magitech`, druid → `nature-magic`, daemonologist → `daemonology`, bard → `spellsongs`, alchemist → `alchemy`, geomancer → `geomancy`.
- `spellSchoolTag(spell, castingClass = null) -> string|null` — `schoolTagForClassName(castingClass?.name)` else `schoolTagForClassName(spell?.system?.className)`.
- `prepareSpellCast`: `const spellTag = spellSchoolTag(spell, castingClass); const restriction = sw25ActorRestrictions(actor, { spellTag }).spellcast;` (blocked result shape and `bypassRestriction` behavior unchanged; `restriction` entry travels as today).

- [ ] **Step 1: Write the failing test** — (1) all ten school slugs above from class names (case/whitespace variants); unknown class → null; `spellSchoolTag` prefers `castingClass.name` then `spell.system.className`; (2) cast gate with fake actor carrying a class item "Fairy Tamer" and one sw25Effect `restriction: { facet: "spellcast", spellTag: "fairy-magic" }`: a Fairy Tamer spell is blocked with `restriction` entry, a Priest spell (`className: "Priest"` + class item "Priest") passes; (3) untagged restriction blocks both; (4) `bypassRestriction: true` skips; (5) setting OFF allows everything. Mirror the stub style of `scripts/restrictions-cast.test.mjs`.
- [ ] **Step 2: Run test to verify it fails** — expected FAIL.
- [ ] **Step 3: Implement** the helpers + gate call.
- [ ] **Step 4: Run test to verify it passes** + `node scripts/restrictions-cast.test.mjs && node scripts/spell-data.test.mjs && node scripts/spell-cast.test.mjs` still pass.
- [ ] **Step 5: Commit** — `git add module/rules/spell-data.mjs module/rules/spell-cast.mjs scripts/entities-spell-tag-gate.test.mjs package.json && git commit -m "feat: spell school tag derivation and school-filtered cast restriction gate"`

---

### Task 4: Temple point flag, GM scene-directory tool, `game.sw25.entities` API

**Files:**
- Create: `module/entities/temple-point.mjs`
- Create: `module/entities/entity-ui.mjs`
- Modify: `sw25.mjs` (init: `sw25RegisterEntityApi()` beside `sw25RegisterZoneApi()`; ready: push `sw25TempleContextMenuEntry()` on the existing `getSceneContextOptions` hook beside the zone entry)
- Test: `scripts/entities-temple.test.mjs`
- Modify: `package.json` (append `node scripts/entities-temple.test.mjs`)

**Interfaces:**
- `temple-point.mjs` (pure service; no Foundry imports at module top):
  - `SW25_TEMPLE_FLAG = "temple"`; flag path `flags["sw25-taka"].temple`.
  - `sw25TempleOf(scene) -> {x: number, y: number, name?: string}|null` — reads `scene?.flags?.["sw25-taka"]?.[SW25_TEMPLE_FLAG]`; valid only when `x`/`y` are finite numbers (and, when `scene.width`/`scene.height` are finite positive numbers, within bounds; `name` optional non-blank trimmed string); anything else → null (revised/corrupt flags tolerated, never thrown).
  - `sw25WriteTemplePoint(scene, point, env = {}) -> Promise<{ok: boolean, code?: string, temple?: object}>` — `point` `{ x, y, name? }` validated with the same rules (invalid → `{ ok: false, code: "invalid-point" }` + notice); GM gate: `env.isGM ?? game?.user?.isGM` false → notice + `{ ok: false, code: "not-gm" }`, no write; write via `scene.setFlag("sw25-taka", SW25_TEMPLE_FLAG, normalized)`.
  - `sw25ClearTemplePoint(scene, env = {})` — GM-gated `scene.unsetFlag("sw25-taka", SW25_TEMPLE_FLAG)`.
- `entity-ui.mjs`:
  - `sw25SummonersFor(actor) -> Array<{effectId, effectUuid, name, family, actors: string[], tokens: string[]}>` — enabled `sw25Effect`s on `actor` whose `system.linked.actors` or `.tokens` is non-empty (iterates effects tolerating Map/Array/Collection like `actorEffectList` in restrictions.mjs; returns cloned arrays).
  - `sw25RegisterEntityApi(game = globalThis.game)` — sets `game.sw25.entities = { templeOf: sw25TempleOf, summonersFor: sw25SummonersFor }` preserving `game.sw25.zones` and the rest.
  - `sw25RenderTempleDialog(scene, env = {}) -> Promise<unknown|null>` — DialogV2 (`env.dialog ?? foundry.applications.api.DialogV2`; no dialog class → null) with numeric `x`/`y` + optional `name` fields prefilled from the existing flag or the controlled token center (or scene center fallback); buttons **Save** (calls `sw25WriteTemplePoint(client-side scene, coord from form, env)`), **Clear** (calls `sw25ClearTemplePoint`), **Cancel**.
  - `sw25TempleContextMenuEntry(scene = null)` — `{ label: "Set SW25 temple point", icon: "fa-solid fa-place-of-worship", visible: () => globalThis.game?.user?.isGM === true, onClick: (event, target) => … }` resolving the scene from `target?.dataset?.entryId` at click time (mirror `sw25ZoneContextMenuEntry` L313-325).
- `sw25.mjs` wiring: import + call in the init block (beside `sw25RegisterZoneApi()`, after `game.sw25 = …`) and append the entry in the ready `getSceneContextOptions` hook.

- [ ] **Step 1: Write the failing test** — (1) `sw25TempleOf`: valid flag → `{ x, y, name }`; absent → null; non-finite x / NaN y / out of scene bounds / blank name-only → null; `scene.width`/`height` absent → accept finite coords; (2) `sw25WriteTemplePoint`: GM write calls `scene.setFlag("sw25-taka", "temple", { x, y, name? })`, normalized; non-GM → no call + notice + `not-gm`; invalid point → no call + notice + `invalid-point`; `sw25ClearTemplePoint` GM-gated `unsetFlag`; (3) `sw25SummonersFor`: returns only linked effects (token-only, actor+token), cloned arrays, ignores unlinked/disabled; (4) `sw25RegisterEntityApi(fakeGame)` preserves `zones` and exposes `templeOf`/`summonersFor` by identity; (5) context menu entry: `visible()` false for non-GM, true for GM; `onClick` resolves scene by `dataset.entryId` (fake DialogV2 class captured via env injection where possible; at minimum assert `onClick` returns a promise and does not throw for missing scene); (6) `sw25RenderTempleDialog` without dialog class → null; with fake `DialogV2.wait` → config has three buttons, prefilled coordinates from flag / controlled token center.
- [ ] **Step 2: Run test to verify it fails** — expected FAIL.
- [ ] **Step 3: Implement** the two modules + `sw25.mjs` wiring.
- [ ] **Step 4: Run test to verify it passes** + `node scripts/zones-ui.test.mjs && node scripts/module-import-integrity.test.mjs && node scripts/module-load-smoke.test.mjs` still pass.
- [ ] **Step 5: Commit** — `git add module/entities/temple-point.mjs module/entities/entity-ui.mjs sw25.mjs scripts/entities-temple.test.mjs package.json && git commit -m "feat: per-scene temple point flag, GM scene tool, game.sw25.entities API"`

---

### Task 5: Summon Fairy exemplar service — constants, candidate query, pick dialog, world-Actor import

**Files:**
- Create: `module/entities/summon-fairy.mjs`
- Test: `scripts/entities-summon-fairy-service.test.mjs`
- Modify: `package.json` (append `node scripts/entities-summon-fairy-service.test.mjs`)

**Interfaces:**
- [ ] Constants: `SW25_SUMMON_FAIRY = Object.freeze({ spellName: "Summon Fairy", creatureLevel: 3, durationRounds: 3, forbiddenSpellTag: "fairy-magic", restrictionNote: "Summon Fairy - the caster may not cast any Fairy Magic (CR II p. 161)" })` - **no fixed package/pack/collection identifier**; `SW25_SUMMON_FAIRY_CLASSIFICATIONS = Object.freeze(["fairy", "fairies"])` (normalized classification tokens).
- `sw25SummonFairyCastForSpell(name) -> boolean` — canonical name compare via `canonicalSpellName` (`"summon fairy"`), case/trim tolerant.
- `sw25IsSummonFairyCreature(entry) -> boolean` — strict document-data predicate: `entry.type === "monster"`; creature level normalizes to integer 3 (finite number or trimmed integer string); `entry.system.monsterType` normalized (trim, case-fold, collapse whitespace) is exactly `fairy` or `fairies`; blank/missing/non-string/fractional/non-monster excluded; pack labels or names are never consulted.
- `sw25SummonFairyCandidates(env = {}) -> Promise<Array<{uuid, name, documentType, collection, label, packageName, entry, source, isPreferred}>>` — delegates to `sw25FindLocalActorCandidates({ accept: sw25IsSummonFairyCreature, env, indexFields: SW25_ACTOR_SEARCH_INDEX_FIELDS })` from `module/content/local-compendia.mjs`: per-document priority (preferred package first when accessible), deterministic order (package/collection/name/uuid), permissions/visibility filtering, `getIndex` → `getDocuments` fallback, UUIDs via `pack.getUuid(id)`. Missing/empty/no compatible content → `[]` with diagnostics; never throws; no fixed pack.
- `sw25SelectFairyDialog({ spell, candidates }, env = {}) -> Promise<string|null>` — DialogV2.wait (radio list with escaped candidate names, first candidate checked, default Summon button whose callback reads `form.elements.fairy.value`, Cancel button; dismissed/cancel/invalid → null); `env.dialog` injectable; no DialogV2 available → one notice + null (never a silent first-pick, never a fabricated compendium path).
- `sw25DeclareSummonFairy({ spell, dialogs = {}, env = {} }) -> Promise<{cancelled?: true, sourceUuid?: string, name?: string}>` — non-Summon-Fairy spell → `{}`; candidates empty → one informative notice pointing to compatible local compendia (no fixed package/pack name) + `{ cancelled: true }`; call `dialogs.selectFairy ?? sw25SelectFairyDialog` with `{ spell, candidates }`; null → `{ cancelled: true }` with no duplicate notice; stale/unknown chosen UUID → notice + `{ cancelled: true }`; valid → `{ sourceUuid, name }`. Runs BEFORE MP deduction (Task 9 wires the call sites).
- `sw25CreateSummonedFairy({ sourceUuid, casterUserId, scene, casterToken }, env = {}) -> Promise<{actor, token}|null>`:
  - Resolve the source Actor through the shared tolerant resolver (`sw25ResolveLocalDocument({ uuid: sourceUuid, documentName: "Actor", env })`, using `env.fromUuid ?? foundry.utils.fromUuid`), missing/non-Actor → notice + null.
  - Build new world data from `source.toObject()`: delete `_id`; delete `folder`; keep the statblock `name` and `system.sourceUrl` untouched; set `flags.core.sourceId = sourceUuid` (transient import provenance; no pack id recorded); create the independent world Actor via `env.createActor ?? Actor.create` (headless no-op → null + notice).
  - Ownership: `nextOwnership = { ...(actor.ownership ?? {}), ...(casterUserId ? { [casterUserId]: OWNER } : {}) }` where `OWNER = CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3`; call `actor.update({ ownership: nextOwnership })` (preserves existing entries). Skip update when `casterUserId` is falsy; failure rolls back the Actor + notice + null.
  - Token placement: needs `scene` and `casterToken`; missing either → roll back (delete created actor via `actor.delete()` tolerant) + notice + null; position = caster token center (`casterToken.center` when present else `x + width*grid/2, y + height*grid/2` in scene px), payload `[{ actorId: actor.id, name: actor.name, x: center.x, y: center.y, actorLink: true }]` via `scene.createEmbeddedDocuments("Token", payload)` (`env.createToken(scene, payload)` seam); returns `{ actor, token: createdTokens[0] }`. If token creation fails/empty → delete actor + notice + null. `actorLink: true` so the Actor's OWNER governs token control.
- `sw25SummonFairyApplication({ spell, caster, successValue, successValueSource = null, anchor = null, castId = null }) -> object` — the EffectService apply payload (used in Task 7): `family: "Summon Fairy"` (from `SW25_SUMMON_FAIRY.spellName`), `rank: 0`, `cast: { successValue }`, `successValueSource`, `castId`, `casterUUID: caster?.uuid ?? null`, `isMagical: true`, `origin: spell?.uuid ?? null`, `restriction: { facet: "spellcast", spellTag: SW25_SUMMON_FAIRY.forbiddenSpellTag, note: SW25_SUMMON_FAIRY.restrictionNote }` (**no `mode`**; the tag is the class-derived school slug contract, not a compendium taxonomy), duration from the exemplar constants with the established generic-flow encoding (`applyInstantXPersistentEffect` L1173-1204): when `anchor` is given → `{ durationScale: "rounds", initialDuration: 3, remainingDuration: 3, durationAnchor: anchor }`; when anchor is null → `{ durationScale: "other", initialDuration: null, remainingDuration: null, sourceDuration: { unit: "seconds", amount: 30 } }` (3 rounds × 10 s; manual out-of-combat fallback, combat-entry conversion reads the seconds identity). Never invents counters.

- [ ] **Step 1: Write the failing test** - (1) constants frozen, exact note text, tags, no fixed pack identifier; `SW25_SUMMON_FAIRY_CLASSIFICATIONS` fairy/fairies; `sw25SummonFairyCastForSpell` variants (`"Summon Fairy"`, `" summon fairy "`, `"⏩Summon Fairy"`, `"Summon Fairy II"`/`"Escape"`/blank/null → false); `sw25IsSummonFairyCreature` strict cases (Fairy/Fairies/case/whitespace and `"3"` accepted; level 2/4/3.5, non-monster, blank/missing/non-string monsterType, `"Fairy Swordsman"`, null → false); (2) candidates over fake packs of arbitrary package/collection names: preferred package per-document first then deterministic order, non-fairy/other-level/non-monster entries excluded, Item packs never queried, no packs/empty/no-content → `[]` with `no-matching-documents`, preferred package absent still works; (3) dialog: fake `DialogV2.wait` returns `"1"` → candidate uuid; `"cancel"`/null/blank/out-of-range/rejection → null; no dialog class → notice + null; HTML-escaped names, first radio checked, Cancel + default Summon buttons, callback reads `form.elements.fairy.value`; (4) declare: empty candidates → notice mentioning level-3 fairy and local compendia + cancelled; cancelled pick → cancelled with no notice; chosen → `{ sourceUuid, name }`; stale uuid → notice + cancelled; non-matching spell → `{}`; (5) create: fake source `toObject()` with `_id`/`folder`/existing ownership/`flags.core.sourceId` → create data without `_id`/`folder`, name and `system.sourceUrl` unchanged, `flags.core.sourceId` set, unrelated flags kept, no pack id; ownership preserves `{ existingUser: 2, default: 0 }` and adds `{ [casterUserId]: 3 }`; token payload exact `{ actorId, name, x, y, actorLink: true }` at caster center (e.g. caster token `x: 100, y: 200, width: 1, height: 1` grid 100 → center `150, 250`); missing casterToken/scene, token creation failure/empty, ownership failure → actor deleted + notice + null; missing source/Actor.create → null + notice; source pack gone after import leaves world actor/token independent; (6) application payload: restriction exactly `{ facet: "spellcast", spellTag: "fairy-magic", note }` with no `mode`; combat branch has `durationScale: "rounds"`, counters 3, anchor passed verbatim; out-of-combat branch has `other`/null/null + `sourceDuration { unit: "seconds", amount: 30 }`, no anchor.
- [ ] **Step 2: Run test to verify it fails** — expected FAIL.
- [ ] **Step 3: Implement** `module/entities/summon-fairy.mjs` up to the application payload (the handler/dispatch/combatant arrive in Tasks 7-8).
- [ ] **Step 4: Run test to verify it passes** — expected PASS.
- [ ] **Step 5: Commit** — `git add module/entities/summon-fairy.mjs scripts/entities-summon-fairy-service.test.mjs package.json && git commit -m "feat: Summon Fairy exemplar service — pack pick, actor/token import, OWNER grant, apply payload"`

---

### Task 6: Entity relay — player→GM transport for entity operations

**Files:**
- Create: `module/entities/entity-relay.mjs`
- Modify: `sw25.mjs` (ready: `initializeEntityRelay()` beside `initializeEffectRelay()`)
- Test: `scripts/entities-relay.test.mjs`
- Modify: `package.json` (append `node scripts/entities-relay.test.mjs`)

**Interfaces:**
- Constants: `ENTITY_RELAY_SOCKET = "system.sw25-taka"` (shared channel), `ENTITY_RELAY_REQUEST_ACTION = "entity-request"`, `ENTITY_RELAY_ACK_ACTION = "entity-ack"`.
- Operation table: `["summon-fairy", ["casterUuid", "casterTokenUuid", "sourceUuid", "spellUuid", "successValue", "successValueSource", "castId"]]` (whitelist + shallow clone via sanitize; mandatory non-blank `casterUuid`).
- Handler registry: `registerSw25EntityOperationHandler(operation, handler)` / `getSw25EntityOperationHandler(operation)` (Map; the `summon-fairy` handler is registered by `summon-fairy.mjs` in Task 7 — mirroring `registerSw25StackingResolver`).
- `requestSw25EntityOperation(operation, request, { notify = false } = {}) -> Promise<{ok: boolean, code?: string, ...}>`:
  - Invalid/no handler/unsanitizable request → `{ ok: false, code: "invalid-request", error }` (no socket emission).
  - GM client (`game.user.isGM === true`): execute locally `handler(sanitized, { requesterId: currentUserId(), notify })` (wrap thrown errors → `{ ok: false, code: "handler-failed" }`).
  - Player client: locate an active GM client (`activeGM` — first `game.users` entry with `isGM && active`); none → reject fast `{ ok: false, code: "no-gm" }` (no pending entry, **no local fallback**); otherwise emit `{ scope: SYSTEM_ID, action: ENTITY_RELAY_REQUEST_ACTION, requestId, gid: gm.id, requesterId, operation, request: sanitized }` on `game.socket` and return a promise settled ONLY by the matching `entity-ack` (from the requestId map).
- GM listener (`initializeEntityRelay()`, once): `game.socket.on(ENTITY_RELAY_SOCKET, (payload, senderId) => …)` — for `action === ENTITY_RELAY_REQUEST_ACTION`: only act when `isGmClient()` and `payload.gid === currentUserId()`; sanitize; execute the registered handler with `{ requesterId: payload.requesterId ?? senderId, notify: false }`; ack back as a socket emission with `action: ENTITY_RELAY_ACK_ACTION, requestId, requesterId, ...result` (also emit to `game.users.get(requesterId)`; the ack is routed by `requesterId === currentUserId()` and `requestId`). For `action === ENTITY_RELAY_ACK_ACTION`: resolve/reject the pending request promise on the requester. Non-matching messages ignored. Idempotent initialization guard.

- [ ] **Step 1: Write the failing test** — mirror `scripts/effects-relay.test.mjs` / `scripts/monster-knowledge-relay.test.mjs` stubbing `globalThis.game` (socket emit/on capture, users with active GM/player, user id): (1) sanitize: extra fields stripped, missing `casterUuid` → invalid-request; (2) GM local: registered handler called with sanitized request + `{ requesterId, notify }`, result returned as-is; unregistered operation → invalid-request; handler throwing → `{ ok: false, code: "handler-failed" }`; (3) player with GM connected: socket emits one request targeted at the GM's id with the whitelisted fields only; no local handler call; simulated `entity-ack` with matching requestId resolves the promise with the GM result; ack for a different requestId ignored; (4) player with no active GM: resolves `{ ok: false, code: "no-gm" }`, no emission, no local handler call, pending map empty; (5) GM listener: request for this gid runs the handler and emits the ack for the requester; request for another gid ignored; foreign action ignored; (6) re-initializing does not double-register the socket listener.
- [ ] **Step 2: Run test to verify it fails** — expected FAIL.
- [ ] **Step 3: Implement** `entity-relay.mjs` + `sw25.mjs` import/ready registration.
- [ ] **Step 4: Run test to verify it passes** + `node scripts/effects-relay.test.mjs && node scripts/module-import-integrity.test.mjs && node scripts/module-load-smoke.test.mjs` still pass.
- [ ] **Step 5: Commit** — `git add module/entities/entity-relay.mjs sw25.mjs scripts/entities-relay.test.mjs package.json && git commit -m "feat: entity relay — GM-authoritative entity operations over the shared system socket"`

---

### Task 7: Summon Fairy GM execution — effect application, linked write, rollback, cast dispatch

**Files:**
- Modify: `module/entities/summon-fairy.mjs` (executor + dispatch + handler registration)
- Test: `scripts/entities-summon-fairy-effects.test.mjs`
- Modify: `package.json` (append `node scripts/entities-summon-fairy-effects.test.mjs`)

**Interfaces:**
- `sw25ExecuteSummonFairy(request, { requesterId = null, notify = false } = {}, env = {}) -> Promise<result>` (registered as the `"summon-fairy"` handler at module load — idempotent):
  1. Resolve `caster = await env.fromUuid(request.casterUuid)` and `casterToken` from `request.casterTokenUuid` (env overrides; default `foundry.utils.fromUuid`). Missing caster/token/scene → notice ("Summon Fairy needs the caster's token on the active scene") + `{ ok: false, code: "no-context" }` (no writes). Scene = `casterToken.parent ?? casterToken.scene` (v14 TokenDocument `parent` is the Scene).
  2. Resolve requester user: `requesterIsPlayer = requesterId && game?.users?.get?.(requesterId)?.isGM !== true`; `casterUserId = requesterIsPlayer ? requesterId : null`.
  3. `created = await sw25CreateSummonedFairy({ sourceUuid: request.sourceUuid, casterUserId, scene, casterToken }, env)`; null → `{ ok: false, code: "create-failed" }`.
  4. Resolve the casting spell for provenance: `spell = request.spellUuid ? await env.fromUuid(request.spellUuid) : null` (failure tolerated → null). Build application `sw25SummonFairyApplication({ spell, caster, successValue, successValueSource, anchor: env.anchor ?? resolveSw25CasterAnchor(caster.uuid), castId })` (application `origin` = `spell?.uuid ?? null`).
  5. Apply on the caster through EffectService: `applied = await env.applyEffect(caster, application)` (default `applySw25Effect`); if `!applied?.ok` → rollback: delete created token then actor (tolerant try/catch) + notice + `{ ok: false, code: applied?.code ?? "apply-failed" }`.
  6. Find the created effect document on `caster.effects` (`id === applied.effectId`, subtype sw25Effect); absent → rollback token+actor (+ best-effort `env.removeEffect(caster, applied.effectId)`) + `{ ok: false, code: "effect-missing" }`.
  7. Linked write through the service: `await env.writeLinked(effect, current => ({ ...(current ?? {}), walls: current?.walls ?? [], regions: current?.regions ?? [], tokens: [...(current?.tokens ?? []), created.token.uuid], actors: [...(current?.actors ?? []), created.actor.uuid] }))` (default `sw25WriteSw25EffectLinked`).
  8. Return `{ ok: true, effectId: applied.effectId, effectUuid: effect.uuid ?? null, actorId: created.actor.id, actorUuid: created.actor.uuid ?? null, tokenId: created.token.id, tokenUuid: created.token.uuid ?? null }`. (Combatant creation joins in Task 8; Task 8 modifies this function after step 7.)
- `sw25DispatchSummonFairy(context, env = {}) -> Promise<result>` — `context = { actor, spell, scene, casterToken, successValue, successValueSource, castId, summonDeclaration }`; requires `summonDeclaration?.sourceUuid`, else notice + `{ ok: false, code: "no-declaration" }`; builds request `{ casterUuid: actor.uuid, casterTokenUuid: casterToken?.uuid ?? null, sourceUuid, spellUuid: spell?.uuid ?? null, successValue, successValueSource, castId }`; calls `env.applySummon ?? requestSw25EntityOperation("summon-fairy", request, { notify: false })`; on `!result.ok` posts one notice naming the failure (`no-gm` → "No GM is connected; the summon could not be created.", others → generic failure) and returns the result. Never throws for data conditions.

- [ ] **Step 1: Write the failing test** — fake env with recorded calls: (1) happy path (GM requester): loader returns caster/casterToken/token-scene/spell; create service fake returns `{actor, token}`; `applyEffect` called once on caster with the `sw25SummonFairyApplication` payload (restriction has no `mode`, `spellTag: "fairy-magic"`, family "Summon Fairy", origin spell uuid, anchor from env); `writeLinked` mutator adds token+actor UUIDs to `linked.tokens`/`linked.actors` preserving walls/regions; result carries ids; (2) player requester: create service receives `casterUserId = requesterId`; GM requester → `casterUserId: null`; (3) apply returns `{ ok: false, code: "invalid-restriction" }` → token.delete + actor.delete called, effect not linked, `{ ok: false, code: "invalid-restriction" }`, notice; (4) missing caster/token/scene → no create/apply calls, `{ ok: false, code: "no-context" }`, notice; (5) effect missing after apply → rollback + `effect-missing`; (6) dispatch: calls `applySummon` once with the request; `{ ok: false, code: "no-gm" }` → one notice mentioning GM, no throw; missing declaration → notice + `no-declaration`; (7) handler registration: `getSw25EntityOperationHandler("summon-fairy")` returns the executor (module import side effect); (8) recast independence: executing twice yields two effects; each effect's `system.linked` lists only its own token/actor UUIDs (the second write does not inherit or overwrite the first's lists); (9) request through `requestSw25EntityOperation` with GM local path executes end-to-end with env-injected fake seams (if the executor reads globals, verify through direct call + registration assertion instead).
- [ ] **Step 2: Run test to verify it fails** — expected FAIL.
- [ ] **Step 3: Implement** the executor, dispatch and handler registration (the relay whitelist already carries `spellUuid` from Task 6).
- [ ] **Step 4: Run test to verify it passes** + `node scripts/entities-relay.test.mjs && node scripts/entities-summon-fairy-service.test.mjs` still pass.
- [ ] **Step 5: Commit** — `git add module/entities/summon-fairy.mjs module/entities/entity-relay.mjs scripts/entities-summon-fairy-effects.test.mjs package.json && git commit -m "feat: Summon Fairy GM executor — effect apply, linked write, rollback, cast dispatch"`

---

### Task 8: Combat side override — summon joins the caster's side; combatant cleanup on effect end

**Files:**
- Modify: `module/combat/side-initiative.mjs` (helpers L88-89; add exported side resolver)
- Modify: `module/entities/summon-fairy.mjs` (combatant registration + call from `sw25ExecuteSummonFairy`)
- Modify: `module/effects/effect-service.mjs` (`sw25DeleteLinkedDocuments`: remove summon-flagged combatants)
- Test: `scripts/entities-side-override.test.mjs`
- Modify: `package.json` (append `node scripts/entities-side-override.test.mjs`)

**Interfaces:**
- `side-initiative.mjs`: export `sw25CombatantSide(combatant) -> "players"|"monsters"|null` — `const override = combatant?.flags?.["sw25-taka"]?.summonSide;` if `override === "players" || override === "monsters"` return it; otherwise `actor?.type === "character"` → `"players"`, `actor?.type === "monster"` → `"monsters"`, else `null`. Update `characterCombatants` / `monsterCombatants` to filter by `sw25CombatantSide(combatant) === "players"` / `"monsters"` AND `!combatant.defeated`. The automatic fixed-initiative `createCombatant` hook (L888-897) condition stays `combatant.actor?.type === "monster"` (unchanged; initiative number irrelevant to side membership).
- `summon-fairy.mjs`:
  - `SW25_SUMMON_SIDE_FLAG = "summonSide"`, `SW25_SUMMON_EFFECT_FLAG = "summonEffectId"`.
  - `sw25SummonSideForCaster(caster) -> "players"|"monsters"` — `caster?.type === "character"` → `"players"`, else `"monsters"`.
  - `sw25CreateSummonCombatant({ actor, token, caster, scene, effectId }, env = {}) -> Promise<object|null>` — `combat = env.combat ?? game?.combat ?? null`; no combat → null; payload `[{ actorId: actor.id, tokenId: token.id, sceneId: scene?.id ?? token.parent?.id ?? null, flags: { "sw25-taka": { [SW25_SUMMON_SIDE_FLAG]: side, [SW25_SUMMON_EFFECT_FLAG]: effectId } } }]`; create via `combat.createEmbeddedDocuments("Combatant", payload)` (`env.createCombatant` seam); returns the created combatant or null (tolerant, notice on failure never throws).
  - `sw25ExecuteSummonFairy` calls it after the linked write (step 7); a combatant failure never rolls back the summon (warn only).
- `effect-service.mjs` `sw25DeleteLinkedDocuments`: after deleting linked docs, if `linked.tokens` or `linked.actors` had entries, scan `env.combats ?? game?.combats` for Combatants with `flags["sw25-taka"].summonEffectId === effect.id` and delete them via `combat.deleteEmbeddedDocuments("Combatant", ids)` (tolerant try/catch; return shape `{ deleted, missing }` stays unchanged). Document in the JSDoc that this is the summon-lifecycle cleanup riding the single authorized delete choke point.

- [ ] **Step 1: Write the failing test** — (1) `sw25CombatantSide`: monster-actor combatant with `flags["sw25-taka"].summonSide = "players"` → `"players"`; a character-actor combatant overridden to `"monsters"` → `"monsters"`; no flag: character→players, monster→monsters, npc/fellow→null; invalid override value falls back to actor.type; (2) collection helpers: with one character combatant, one monster combatant, one overridden player-side monster combatant and one defeated combatant → `characterCombatants` contains character + overridden summon (not defeated); `monsterCombatants` contains the plain monster only. (Need to export helpers or observe via an exported function — if the helpers stay module-private, test through the exported `sw25CombatantSide` plus a small exported pure `sw25SideCombatants(combat)`? Either export the via-side filter helper or make `characterCombatants`/`monsterCombatants` exported for tests; choose exporting `sw25SideCombatants(combat) -> { players, monsters }` and have the existing helpers call it — keep behavior identical.) (3) `sw25CreateSummonCombatant`: no combat → null; with fake combat: one create call with exact flags/payload and side from caster type (character → players, monster → monsters); returned combatant; create failure → null + no throw; (4) cleanup: effect with `linked.tokens` + fake `combats` holding one flagged combatant (`summonEffectId === effect.id`) and one unflagged → flagged combatant's combat gets `deleteEmbeddedDocuments("Combatant", [id])`, unflagged untouched; effect with no tokens/actors → no combat scan; combat delete rejection caught, return shape unchanged; (5) executor integration: fake env with combat → `sw25ExecuteSummonFairy` creates the combatant with `summonEffectId === effectId` and side of caster.
- [ ] **Step 2: Run test to verify it fails** — expected FAIL.
- [ ] **Step 3: Implement** the side resolver/helpers exports, the combatant service + executor call, and the cleanup extension.
- [ ] **Step 4: Run test to verify it passes** + `node scripts/side-turn-control.test.mjs && node scripts/tracker-initiative.test.mjs && node scripts/entities-linked-cleanup.test.mjs && node scripts/entities-summon-fairy-effects.test.mjs` still pass.
- [ ] **Step 5: Commit** — `git add module/combat/side-initiative.mjs module/entities/summon-fairy.mjs module/effects/effect-service.mjs scripts/entities-side-override.test.mjs package.json && git commit -m "feat: summoned Combatant joins the caster's side; combatant cleanup on effect removal"`

---

### Task 9: Summon Fairy cast wiring — pre-cost pick declaration + `createCastEffects` branch

**Files:**
- Modify: `module/rules/spell-cast.mjs` (`castSpellAsMajor` L2132-2271, `castSpellWithoutCheck` L2351-2393, `createCastEffects` L1594-1628)
- Test: `scripts/entities-summon-fairy-cast.test.mjs`
- Modify: `package.json` (append `node scripts/entities-summon-fairy-cast.test.mjs`)

**Interfaces:**
- `createCastEffects` gains optional `entityEnv = {}` (forwarded to entity dispatches; default `{}`). The two cast flows pass `dialogs.entityEnv ?? {}` and the declaration.
- Pre-cost declaration step (both `castSpellAsMajor` and `castSpellWithoutCheck`), after `declareSingleTarget` and BEFORE `deductCastMP`:
  ```js
  const summonDeclaration = await declareSummonFairyStep({ actor, spell, dialogs });
  if (summonDeclaration?.cancelled) return { cast: false, cancelled: true, mpSpent: 0 };
  ```
  where `declareSummonFairyStep` (module-local in spell-cast.mjs) returns `null` for non-Summon-Fairy spells, otherwise `sw25DeclareSummonFairy({ spell, dialogs: { selectFairy: dialogs?.selectFairy }, env: dialogs?.entityEnv ?? {} })`. Pass `summonDeclaration` into `createCastEffects`.
- Branch in `createCastEffects` **immediately after the barrier branch (L1627) and BEFORE `hasCastPersistentComponent` (L1628)** — Summon Fairy is a timed spell with no registry entry, so `hasCastPersistentComponent` would otherwise return early:
  ```js
  if (sw25SummonFairyCastForSpell(spell?.name)) {
    await sw25DispatchSummonFairy({
      actor: caster, spell, scene: casterToken?.scene ?? casterToken?.parent ?? null,
      casterToken, successValue, successValueSource,
      castId: newCastId(), summonDeclaration
    }, entityEnv);
    return undefined;
  }
  ```
  No immediate components (`undefined`, same as every non-Instant/X persistent spell); target results are not consumed (Touch caster-anchored summon). Every other spell keeps its exact current path.

- [ ] **Step 1: Write the failing test** — reuse the Foundry-stub harness style of `scripts/spell-cast.test.mjs` / `scripts/spell-cast-timed-riders.test.mjs`: (1) `createCastEffects` with a Summon Fairy spell stub (duration "30 seconds (3 rounds)", no Instant/X, no registry): calls `entityEnv.applySummon` exactly once with `casterUuid`, `casterTokenUuid`, `sourceUuid` (from the passed declaration), `successValue`, `spellUuid`, `castId`; returns `undefined`; a non-exemplar timed spell still returns `undefined` without calling `applySummon`; (2) `castSpellAsMajor` with `dialogs.selectFairy` resolving null (cancel): result `{ cast: false, cancelled: true, mpSpent: 0 }`, actor MP unchanged, no roll, no `applySummon`; (3) `dialogs.selectFairy` resolving a candidate UUID: cast proceeds — `applySummon` called after MP deduction and roll with the chosen source; (4) `dialogs.selectFairy` not called for a non-exemplar spell; (5) `castSpellWithoutCheck` (Minor/Prep path) obeys the same cancel/continue contract.
- [ ] **Step 2: Run test to verify it fails** — expected FAIL.
- [ ] **Step 3: Implement** the declaration step, `entityEnv` plumbing, and the branch; import `sw25SummonFairyCastForSpell`, `sw25DispatchSummonFairy`, `sw25DeclareSummonFairy` from `../entities/summon-fairy.mjs` (lazy/dynamic import if the module-load smoke test requires it — verify `module-import-integrity`).
- [ ] **Step 4: Run test to verify it passes** + `node scripts/spell-cast.test.mjs && node scripts/spell-cast-timed-riders.test.mjs && node scripts/restrictions-cast.test.mjs && node scripts/zones-barrier-cast.test.mjs` still pass.
- [ ] **Step 5: Commit** — `git add module/rules/spell-cast.mjs scripts/entities-summon-fairy-cast.test.mjs package.json && git commit -m "feat: Summon Fairy cast wiring — pre-cost fairy pick, createCastEffects branch"`

---

### Task 10: Escape teleport — pre-cast advisory, relocation dispatch, zone notice, narration

**Files:**
- Create: `module/entities/escape-teleport.mjs`
- Modify: `module/rules/spell-cast.mjs` (pre-cost advisory call in both flows; branch in `createCastEffects` after the barrier branch)
- Test: `scripts/entities-escape-teleport.test.mjs`
- Modify: `package.json` (append `node scripts/entities-escape-teleport.test.mjs`)

**Interfaces:**
- `sw25EscapeCastForSpell(name) -> boolean` — canonical `"escape"`.
- `sw25EscapePreCastAdvisory({ actor, spell, scene = null }, env = {}) -> Promise<{temple: object|null, notified: boolean}>` — only for Escape (else `{ temple: null, notified: false }`); resolve scene = argument or caster active token scene (`env.sceneOf`/lazy `actor.getActiveTokens?.(false, true)?.[0]?.scene`); `temple = (env.templeOf ?? sw25TempleOf)(scene)`; when `scene` is null or `temple` is null → one notice (default `ui.notifications.warn`): "Escape: no temple point is marked on this scene — the target will not be relocated. (GM: Set SW25 temple point from the scene directory.)"; **never returns blocked/cancelled**; returns `{ temple, notified }`.
- `sw25DispatchEscapeCast({ actor, spell, targetResults, scene = null, casterToken = null }, env = {}) -> Promise<{moved: Array<{targetId, targetName, tokenUuid, x, y}>, skipped: Array<{targetId, targetName, reason}>, narrated: boolean}>`:
  - `templeOf = env.templeOf ?? sw25TempleOf`; `notice = env.notice ?? defaultNotice`; `postNarration = env.postNarration ?? defaultChatNarration` (`ChatMessage.create({ content, speaker })`), `updateToken = env.updateToken ?? ((token, data) => token.update(data, { animate: false }))`.
  - Dedupe targetResults by target key (`target.uuid ?? target.id ?? target`) — the `resolveCastImmediateComponents` / notice-loop convention; skip `result.resisted` or `result.excluded`.
  - Resolve target token: `target.getActiveTokens?.(false, true)?.[0] ?? null`; scene = argument or token.parent. No token → `skipped` with `reason: "no-token"` + notice naming the target ("…has no token on this scene; Escape does not relocate it.").
  - No temple → one `skipped` entry per eligible target with `reason: "no-temple"`, one notice + one chat narration ("Escape — no temple point is marked on this scene; no relocation occurs."), `moved: []`.
  - Destination math: the temple flag `{x, y}` is the token's CENTER in scene px; `grid = scene?.grid?.size ?? token.parent?.grid?.size ?? 100`; `halfW = (Number(token.width) || 1) * grid / 2`, `halfH = (Number(token.height) || 1) * grid / 2`; `data = { x: temple.x - halfW, y: temple.y - halfH }`; `await updateToken(token, data)` — a DIRECT TokenDocument update (never pathfinding / `TokenDocument#move`), which is what "ignores any sort of walls, barriers" means (CR III p. 140); `animate: false` for determinism. Token already at the destination → same update (idempotent, no error).
  - Narration per moved target: `Escape — <target.name> teleports to <temple.name ? temple.name : "the marked temple point">.`; return the moved/skipped arrays; never throws for data conditions.
- `spell-cast.mjs`:
  - In `castSpellAsMajor` and `castSpellWithoutCheck`, after the summon declaration and BEFORE `deductCastMP`: `await sw25EscapePreCastAdvisory({ actor, spell }, dialogs.entityEnv ?? {});` (advisory only — ignores return, never blocks).
  - In `createCastEffects` right after the barrier branch (before the summon branch / `hasCastPersistentComponent`): for Escape, run the existing zone cast notice (`sw25ZoneCastNotice({ spell, casterToken, targetToken })`) once per DISTINCT resolved target (same dedupe loop as L1642-1654; reach 2 advisory only — Escape is not Shot/Line so only the range advisory can fire; self-target caster-on-caster is naturally silent), then `await sw25DispatchEscapeCast({ actor: caster, spell, targetResults, scene: casterToken?.scene ?? casterToken?.parent ?? null, casterToken }, entityEnv); return undefined;`.

- [ ] **Step 1: Write the failing test** — fakes only: (1) `sw25EscapeCastForSpell` name variants; (2) pre-cast advisory: Escape with temple marked → no notice; unmarked → one notice mentioning temple, no block; non-Escape → nothing; (3) dispatch relocation: target with token on a scene with temple `{x: 500, y: 300}` (grid 100, token 1×1) → `updateToken` called with `{ x: 450, y: 250 }` and the default `updateToken` wrapper passes `{ animate: false }` (assert via fake token capturing `update(data, options)`); token 2×2 → `{ x: 400, y: 200 }`; resisted result → no update, not in `moved`; excluded result skipped; two distinct targets → both moved, narration posted per target; duplicate target result → one move; (4) no temple → no update, one notice + one narration, `skipped` reason `no-temple`; (5) target without token → skipped `no-token` + notice, other targets still moved; (6) same-position update idempotent (no throw, `moved` includes it); (7) `createCastEffects` Escape wiring: fake spell stub + targetResults → zone notice invoked once per distinct target with casterToken/targetToken, dispatch receives targetResults/scene, returns `undefined`; (8) cast-flow integration with stub harness: Escape with `dialogs.askOptional` rejecting → token not moved and cast returns `{ cast: true, … }`; accepting → token moved; pre-cost advisory notice fires before MP deduction and does not stop the cast.
- [ ] **Step 2: Run test to verify it fails** — expected FAIL.
- [ ] **Step 3: Implement** `escape-teleport.mjs` + the `spell-cast.mjs` wiring.
- [ ] **Step 4: Run test to verify it passes** + `node scripts/spell-cast.test.mjs && node scripts/zones-notices.test.mjs && node scripts/restrictions-cast.test.mjs` still pass.
- [ ] **Step 5: Commit** — `git add module/entities/escape-teleport.mjs module/rules/spell-cast.mjs scripts/entities-escape-teleport.test.mjs package.json && git commit -m "feat: Escape teleport — pre-cast advisory, wall-ignoring relocation to temple point, narration"`

---

### Task 11: Inverse lifecycle hooks — external linked-document deletion unlinks or voids

**Files:**
- Create: `module/entities/entity-lifecycle-hooks.mjs`
- Modify: `sw25.mjs` (init: `sw25RegisterEntityLifecycleHooks()`; comment: registers per-type `preDelete*` listeners; the Phase 5 `preMoveToken` gate is a separate hook and has no ordering interaction; handlers never return `false`)
- Test: `scripts/entities-lifecycle-hooks.test.mjs`
- Modify: `package.json` (append `node scripts/entities-lifecycle-hooks.test.mjs`)

**Interfaces:**
- `SW25_LINKED_DOCUMENT_TYPES = ["Actor", "Token", "Wall", "Region"]`.
- `sw25LinkedOwnersOf(documentUuid, env = {}) -> Array<{actor, effect, key}>` — pure scan of `env.actors ?? game?.actors` (iterable of Actors, each with `.effects` tolerated as Map/Array/Collection-with-`contents`): for each enabled `sw25Effect` with `system.linked`, for each key of Task 1's four keys containing `documentUuid`: push `{ actor, effect, key }`. Absent/missing linked lists ignored.
- `sw25HandleLinkedDocumentPreDelete(document, env = {}) -> Promise<void>` — never throws (internal try/catch with `console.warn`), never returns `false`:
  1. `uuid = document?.uuid`; absent → return. `owners = sw25LinkedOwnersOf(uuid, env)`; empty → return (this is the forward-cleanup safe path: when `removeSw25Effect` → `sw25DeleteLinkedDocuments` deletes linked docs, the effect document is already gone, so the hook finds no owner — no recursion, no double notice).
  2. For each owner, once per `(actor.id, effect.id, uuid)` (dedupe map; a second trigger for the same tuple is ignored):
     - **Summon ownership (`key === "tokens"` or `key === "actors"`):** void the effect. `isGM = env.isGM ?? game?.user?.isGM === true`. GM: `await (env.removeEffect ?? removeSw25Effect)(actor, effect.id)` (its `sw25DeleteLinkedDocuments` tolerantly deletes the remaining linked docs; the currently-dying document may land in `missing` — harmless). Non-GM (e.g. a player deleting their OWNER summon Actor): `await (env.requestRemove ?? requestSw25EffectOperation)("remove", { actorUuid: actor.uuid, effectId: effect.id }, { notify: false })`; a `no-gm`/transport rejection is caught and ignored (accepted limitation: GM-offline dangling link — no local fallback, no throw). Then post one notice through `env.postNotice ?? sw25PostLifecycleNotice`: "Summon ended — its <Token|Actor> was deleted; <effect name / family> on <actor name> was removed." Throttled/deduped by the tuple above.
     - **Scene-structure ownership (`key === "walls"` or `key === "regions"`):** unlink only (the effect survives; e.g. the GM deleted a barrier wall by hand). GM only (`isGM` true): `await (env.writeLinked ?? sw25WriteSw25EffectLinked)(effect, current => ({ ...(current ?? {}), [key]: (Array.isArray(current?.[key]) ? current[key] : []).filter(id => id !== uuid) }))` (returns `undefined` → no write when the uuid is already absent); non-GM → skip silently (scene documents are GM-deleted in Foundry). Notice: "Linked <Wall|Region> was deleted; its link was removed from <effect name>."
- `sw25PostLifecycleNotice({ actor, effect, message }, env = {}) -> Promise<void>` — chat whisper (`ChatMessage.create` default; `env.postChat` seam) whose recipients are the actor's owning players (user ids present in `actor.ownership` with level ≥ OWNER? — use `actor.ownership` keys that match `game.users` entries that are not GM, plus every active GM user id) with plain-text `<strong>` escaped via `foundry.utils.escapeHTML`-equivalent local escape; headless/no `game` → no-op.
- `sw25RegisterEntityLifecycleHooks(env = {})` — registers on `Hooks.on("preDeleteActor" | "preDeleteToken" | "preDeleteWall" | "preDeleteRegion", document => { void sw25HandleLinkedDocumentPreDelete(document, env).catch(() => {}); })`; idempotent guard (module-level `hooksRegistered`); exported for tests with a fake `Hooks` global/registration seam (accept `env.hooks ?? globalThis.Hooks`). Note: v14 `preDeleteDocument` is universal and per-type forms exist (`foundry-api-docs/official-v14/functions/hookEvents.preDeleteDocument.html`); per-type registrations are used so the hook only receives the four linked document types.

- [ ] **Step 1: Write the failing test** — (1) `sw25LinkedOwnersOf`: actor with two effects (one linked token+actor, one unlinked) and a second actor with a wall link → deleting token uuid finds exactly the first owner with key `"tokens"`; no match → `[]`; disabled effect ignored; (2) summon token deleted on GM: `env.removeEffect` called once with `(actor, effect.id)`; `env.postNotice`/`postChat` called once with a message naming the summon/token; `writeLinked` NOT called; (3) summon actor deleted on GM after token already voided (effect removed from actors collection): no owner found → no calls, no notice; (4) second trigger for same tuple → deduped (one notice, one remove); (5) wall deleted on GM → `writeLinked` mutator removes only that uuid from `walls`, keeps other walls/regions, `removeEffect` NOT called, notice posted; region same; (6) non-GM `isGM: false` on summon actor delete → `requestRemove` called with `("remove", { actorUuid, effectId }, { notify: false })`, `removeEffect`/`writeLinked` NOT called; `requestRemove` rejecting `{ ok:false, code:"no-gm" }` or throwing → handler resolves, no throw; (7) non-GM wall delete → no write, no throw; (8) `env.removeEffect` throwing → handler resolves (console.warn), hook registration test: fake Hooks records four `"preDelete*"` listeners, each invokes handler whose thrown env does not propagate; registering twice adds no duplicates; (9) notice recipients include GM user ids and the owning player id, not unrelated players.
- [ ] **Step 2: Run test to verify it fails** — expected FAIL.
- [ ] **Step 3: Implement** `entity-lifecycle-hooks.mjs` + `sw25.mjs` init registration.
- [ ] **Step 4: Run test to verify it passes** + `node scripts/module-import-integrity.test.mjs && node scripts/module-load-smoke.test.mjs && node scripts/effects-relay.test.mjs` still pass.
- [ ] **Step 5: Commit** — `git add module/entities/entity-lifecycle-hooks.mjs sw25.mjs scripts/entities-lifecycle-hooks.test.mjs package.json && git commit -m "feat: inverse entity lifecycle hooks — unlink or void on external linked-document deletion"`

---

### Task 12: Check-chain integration + master plan update

**Files:**
- Modify: `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md` (Phase 7 rows: add "Done 2026-12-19" notes pointing at this plan and the shipped report `reports/sw25-taka/2026-12-19-phase7-summon-teleport.md`; record the exemplar-first scope: Summon Fairy + Escape shipped, remaining M08/M09/M10 bindings deferred, no data-layer edit, accepted limitations)
- Test: none new (integration task)

- [ ] **Step 1: Run the full chain** — `npm run check`; expected EXIT 0 with every new suite explicitly registered (if any `scripts/entities-*.test.mjs` is missing from `check`, append it now).
- [ ] **Step 2: Update the master plan** Phase 7 section (L151-170) — mark the exemplar rows shipped with the exact semantics; note the additive `linked` fields, `spellTag`, relay, side override; note the deferred bindings/data pass explicitly (as Non-goals in the spec).
- [ ] **Step 3: Commit** — `git add package.json docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md && git commit -m "docs: Phase 7 master-plan update; check chain finalized"`

---

### Task 13: CDP live verification (world kkk) + report

**Files:**
- Create: `temp/sw25-cdp/p7-1-temple-escape-live.js`, `p7-2-summon-fairy-live.js`, `p7-3-lifecycle-side-live.js` (helper scripts, outside the repo)
- Create: `D:\Foundry Assets\reports\sw25-taka\2026-12-19-phase7-summon-teleport.md` (report — workspace reports dir, never inside the module)

- [ ] **Step 1: Verify the deployed system matches the repo** — stop/relaunch Foundry per `AGENTS.md` (world `kkk`), login via `temp/sw25-cdp/login.js`, and confirm the deployed files at `D:\Foundry Assets\FoundryPortable\Data\systems\sw25-taka\` match the repo (`module/entities/`, `spell-cast.mjs`, `restrictions.mjs`, `effect-service.mjs`, `side-initiative.mjs`, `sw25.mjs`) before drawing any conclusion (deployment-skew lesson). Deploy by copy (`robocopy /MIR /XD .git`) if needed — no junctions/symlinks inside FoundryPortable.
- [ ] **Step 2: Live temple + Escape** — `p7-1-temple-escape-live.js` (world scene Coliseum `f47Nmljj5QniN1tK`, Lola actor `whiSSPNozcfCcxJP`): verify Escape and its temple-point flow require **no** content pack (any local Actor compendium is optional context; test both with the preferred optional package accessible and with the resolver given a pack list without it). Mark a temple point via `sw25WriteTemplePoint`; cast Escape on a second token (Lola as caster against a target token, or GM cast) with the Optional resistance dialog answered Accept → whole page click on `"Accept (affected)"` through CDP, assert token position moved to the temple center math with walls present between (no pathfinding) and a narration chat message exists; repeat answering Reject → token unmoved; unmarked scratch scene → pre-cast notice + no move + narration. Check `game.sw25.entities.templeOf(scene)` returns the flag.
- [ ] **Step 3: Live Summon Fairy** — `p7-2-summon-fairy-live.js` on the character actor owning a Fairy Tamer class: first exercise the resolver with the preferred optional package present and verify candidates are level-3 fairy `monster` Actors discovered through `module/content/local-compendia.mjs` (arbitrary collection/package accepted; expected count 7 in the audited world); then exercise it with a restricted/filtered pack view that excludes the preferred package (and with no matching packs) to prove absence yields the informative notice + `{ cancelled: true }` before MP and never an error; finally cast Summon Fairy via the sheet cast button (class tab visible), answer the fairy pick dialog, assert: new world Actor created with statblock name and `ownership[casterUserId] === 3`, Token on the scene at the caster's position with `actorLink: true`, caster's `sw25Effect` named "Summon Fairy" with `system.restriction = { facet: "spellcast", spellTag: "fairy-magic", note: … }` (no `mode`), `system.linked.tokens` / `.actors` hold the token and actor UUIDs, durationScale `rounds` with counters 3+anchor in combat (start a combat via `combat.startCombat()`, verify Combatant with `flags["sw25-taka"].summonSide` side of caster and `characterCombatants`/`monsterCombatants` placement); attempt to cast a Fairy Magic spell from the sheet → blocked notice + GM override prompt (answer no) and MP unchanged; cast a non-Fairy spell → proceeds; `game.sw25.entities.summonersFor(caster)` lists the effect.
- [ ] **Step 4: Live lifecycle + side** — `p7-3-lifecycle-side-live.js`: end the summon via `removeSw25Effect(caster, effectId)` → Token + world Actor deleted, Combatant removed; recreate a summon, delete the Token via `token.document.delete()` (as GM) → effect voided, actor cleaned, single notice; delete the summon Actor first → same; delete a linked barrier Wall (Phase 6 wall linked to its effect) → `linked.walls` no longer lists it, effect survives; recast Summon Fairy twice → previous fairy cleaned, exactly one remains; verify countdown expiry: with an active combat advance 3 rounds through the duration engine (or set remainingDuration 1 and run the turn/round event) → expiry removes effect, token+actor.
- [ ] **Step 5: Write the report** — scenario table (PASS/FAIL), exact observed values (resolved candidate provenance/package labels with no fixed-pack assumption, dialog candidate count, ownership map, linked arrays, side membership), deviations/fixes made, known limitations accepted (caster-actor deletion orphan, GM-offline dangling link). Commit only if repo files changed (report + helper scripts live outside the repo by design).

---

### Task 14: Release 0.26.0 (GATED — requires explicit user authorization)

**Files:**
- Modify: `package.json`, `system.json` (version → 0.26.0), `README.md` (changelog section + badge `System-sw25--taka 0.26.0+`)

- [ ] **Step 1: Ask the user for release authorization** (AGENTS.md rule; do NOT proceed without an explicit yes).
- [ ] **Step 2: Bump versions + README changelog; `npm run check` EXIT 0.**
- [ ] **Step 3: Commit + push** `origin main` (only after authorization), create the GitHub release `v0.26.0`, build `sw25-taka.zip` excluding `.git` (e.g. `git archive`), upload the asset with `curl.exe` (per `sw25-taka-release-deploy` skill), deploy to `FoundryPortable\Data\systems\sw25-taka\` (real files, no junctions), relaunch Foundry, verify `/game` HTTP 200 and deployed version 0.26.0.
- [ ] **Step 4: Stop Foundry when verification is done** (unless the user asks to keep it running).
