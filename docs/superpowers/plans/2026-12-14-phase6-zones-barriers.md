# Phase 6 — 3-area zones & barrier walls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the drawn 3-area delimitations on the system's three default battle maps into native v14 Regions with a membership/range API, and implement the wall-spell family (Stone/Ice/Fire Wall + Blast the Wall) plus Light as rules-faithful scene machinery.

**Architecture:** Pure zone-math service (templates keyed by background basename, total-partition rectangles, adjacency/range graph) + Foundry document layer (Region/Wall/AmbientLight via `scene.createEmbeddedDocuments`, flags under `sw25-taka`) + one new cleanup step inside `removeSw25Effect` (the DEC-36-authorized delete choke point) that deletes `system.linked` documents. Cast wiring follows the Phase 5 name-keyed table pattern consumed from `createCastEffects`. Fire Wall crossing rides `preMoveToken` registered **before** the Phase 5 movement gate; it never blocks.

**Tech Stack:** Foundry VTT v14.370 core document APIs (Region/Wall/AmbientLight), plain ES modules, `node:assert/strict` test scripts registered in the `package.json` check chain, DialogV2 for prompts.

**Spec:** `docs/superpowers/specs/2026-12-14-phase6-regions-design.md` (rev. 2 — read it first; it carries the rules citations and the verified API schemas this plan argues from).

## Global Constraints

- Foundry v14.370 APIs only; consult `foundry-api-docs/official-v14/` before implementing each document type.
- Region rectangle payload: `{ type: "rectangle", x, y, width, height }` — x/y = top-left corner, **scene pixels**, `gridBased` false (default).
- Wall payload: `c: [x0, y0, x1, y1]` (scene px); `move` uses `CONST.WALL_MOVEMENT_TYPES` (`NONE: 0`, `NORMAL: 20`); `sight`/`sound`/`light` use `CONST.EDGE_SENSE_TYPES` (`NONE: 0`, `LIMITED: 10`, `NORMAL: 20`, …). There is no `WALL_SENSE_TYPES` in v14.
- Ambient light: `scene.createEmbeddedDocuments("AmbientLight", …)`.
- All system data in `flags["sw25-taka"]`; the only model change is the additive optional `sw25Effect` field `system.linked = { walls: [uuid, …], regions: [uuid, …] }` (schema stays v1 per DEC-41; store full document UUIDs, not bare ids).
- Zone templates (boundaries stored as **exact ratio expressions** of image px — no rounding; boundaries = drawn line centerlines):
  - `coliseum-map.webp` — axis `y`, zones `["enemy-rearguard", "frontline", "allied-rearguard"]`, boundaries `[267/1123, 848/1123]`.
  - `combat-a-map.webp` — axis `y`, zones `["enemy-rearguard", "frontline", "allied-rearguard"]`, boundaries `[315/1200, 884/1200]`.
  - `combat-b-map.webp` — axis `x`, zones `["allied-rearguard", "frontline", "enemy-rearguard"]`, boundaries `[341/1200, 856/1200]`.
- Boundary senses per spell (move/sight/sound/light): Stone Wall `20/20/20/20` (CR II p. 166), Ice Wall `20/0/0/0` (CR II p. 169), Fire Wall `0/20/20/20` (CR II p. 172). Barrier flags carry `defense: 15, hp: 90` (CR III p. 125).
- Durations: 18 rounds (walls, ticks only in combat); Light 3 hours = manual scale, GM removes the effect.
- Fire Wall crossing: Willpower check; failure = `factor: 1` damage + notice "remains in previous area"; success = `factor: 0.5`; forced movement never blocks, damage still halved on success (CR II p. 172).
- No movement-type/skirmish/stray-shot/Hawk-Eye automation. Range and line-of-fire checks produce **notices only**, gated by the `enforceZoneNotices` setting (default ON).
- Membership intervals are half-open: a point exactly on a boundary belongs to the zone **below/right** of it (the later zone in the template's `zones` order).
- TDD: RED before implementation; every new test file is appended to the `package.json` `check` chain in the same task; `npm run check` must end EXIT 0.
- Messages/strings in English; system-branded notices reuse the Phase 5 helpers (`sw25ReportRestrictionBlock`, `sw25MaybeOverrideForGM`).
- New module files need no `system.json` change (single entry `sw25.mjs` imports them); registration joins `sw25.mjs` init/ready hooks.
- No commits, pushes or releases without explicit user authorization (the release task is a gate, not a step to run silently). Reports go to `D:\Foundry Assets\reports\sw25-taka\` — never inside the module.

## Review Focus

- **Token exactly on a boundary line** (e.g. y = the enemy/frontline boundary on Coliseum): the lookup must return the zone below/right deterministically, never `null` — pinned by the half-open partition test in Task 1.
- **Multi-waypoint drag across a Fire Wall**: exactly one prompt per barrier per movement even when two legs both cross — pinned by the de-dupe test in Task 7; the de-dupe key must tolerate the Phase 5 clamp re-issue (same geometry re-entering the hook).
- **Background swapped after zones were applied**: `sw25ZoneTemplateFor` returns null for the stale basename → lookups return `null` + one throttled notice, never wrong-map membership — pinned in Task 1/Task 2.
- **Wall already deleted by the GM before effect removal**: cleanup skips stale UUIDs without throwing and without resurrecting anything — pinned in Task 4.
- **Zone APIs on a scene with no zones / unknown background**: every query returns `null`/empty and the apply tool falls back to equal thirds with a notice — pinned in Task 1/Task 2.

---

### Task 1: Zone math core — templates + service

**Files:**
- Create: `module/zones/zone-templates.mjs`
- Create: `module/zones/zone-service.mjs`
- Test: `scripts/zones-zone-service.test.mjs`
- Modify: `package.json` (append `node scripts/zones-zone-service.test.mjs` to `check`)

**Interfaces:**
- Consumes: nothing (pure module, no Foundry globals at import time).
- Produces (used by Tasks 2, 5, 7, 9):
  - `SW25_ZONE_IDS` (`["enemy-rearguard","frontline","allied-rearguard"]`), `SW25_ZONE_LABELS` (id → "Enemy Rearguard"/"Frontline"/"Allied Rearguard").
  - `SW25_ZONE_TEMPLATES` (the three templates above, keyed by image basename), `sw25ZoneTemplateFor(src) -> template|null` (basename match, case-insensitive).
  - `sw25ZoneBoundariesPx(template, scene) -> number[]` (per-axis conversion: axis `y` → fraction × `scene.height`; axis `x` → fraction × `scene.width`).
  - `sw25ZoneRects(templateOrNull, scene) -> { zones: [{ id, x, y, width, height }], fallback: boolean }` — total partition in scene px; unknown template → fallback = three equal bands along the scene's long axis, `fallback: true`.
  - `sw25ZoneOfPoint(rects, x, y) -> id|null` (half-open boundaries).
  - `sw25ZonesAdjacent(a, b) -> boolean` (frontline ↔ each rearguard; rearguards never adjacent), `sw25ZoneRange(a, b) -> 0|1|2|null` (null if either id is unknown).
  - `sw25BoundarySegment(template, zoneA, zoneB, scene) -> [x0, y0, x1, y1]|null` — scene-px segment along the shared boundary centerline, spanning the full perpendicular extent; null when the zones are not adjacent.

- [ ] **Step 1: Write the failing test** — `scripts/zones-zone-service.test.mjs` in the existing suite style (`import assert from "node:assert/strict"`, dynamic `await import(...)` of the two new modules). Cases:
  1. `sw25ZoneTemplateFor("systems/sw25-taka/assets/maps/coliseum-map.webp")` returns the coliseum template; unknown src → null; stale basename (any other file) → null.
  2. Boundary conversion per axis: coliseum with `{width: 794, height: 1123}` → `[267, 848]`; combat-a with `{width: 1200, height: 1688}` → `[443.1, 1243.5]`; combat-b with `{width: 1709, height: 1200}` → `[485.6, 1219.1]` (assert with a 0.5 tolerance — exact ratios × per-axis scene size).
  3. `sw25ZoneRects` total partition: for the coliseum scene, the three rects tile `[0,794]×[0,1123]` with no gaps/overlaps; `sw25ZoneOfPoint` on the rect set returns `enemy-rearguard` at (400, 100), `frontline` at (400, 500), `allied-rearguard` at (400, 1000).
  4. Half-open boundaries: on the coliseum rect set, `sw25ZoneOfPoint` at exactly y = 267 → `frontline`; at exactly y = 848 → `allied-rearguard`; on combat-b assert at the **computed** boundary value (`sw25ZoneBoundariesPx(template, scene)[0]`, not a rounded literal) with any in-scene y → `frontline` — robust to float precision.
  5. Adjacency/range: `sw25ZoneRange("enemy-rearguard","enemy-rearguard")` = 0; `("enemy-rearguard","frontline")` = 1; `("enemy-rearguard","allied-rearguard")` = 2; `("allied-rearguard","allied-rearguard")` = 0; unknown id → null.
  6. Fallback: `sw25ZoneRects(null, {width: 1709, height: 1200})` → 3 vertical bands of equal width, `fallback: true`; portrait scene `{width: 794, height: 1123}` → 3 horizontal bands.
  7. `sw25BoundarySegment` coliseum enemy↔frontline → `[0, 267, 794, 267]`; rearguard↔rearguard → null.
- [ ] **Step 2: Run test to verify it fails** — `node scripts/zones-zone-service.test.mjs` → FAIL (module not found).
- [ ] **Step 3: Implement** both modules. `zone-templates.mjs` is data + `sw25ZoneTemplateFor` (compare `src.split("/").pop()` lowercased against template keys). `zone-service.mjs` holds the pure math; no Foundry imports.
- [ ] **Step 4: Run test to verify it passes** — expected PASS.
- [ ] **Step 5: Commit** — `git add module/zones scripts/zones-zone-service.test.mjs package.json && git commit -m "feat: zone math core — templates, partition, adjacency/range graph"`

### Task 2: Region application — `sw25ApplyZoneTemplate`

**Files:**
- Create: `module/zones/zone-apply.mjs`
- Test: `scripts/zones-apply.test.mjs`
- Modify: `package.json` (append `node scripts/zones-apply.test.mjs`)

**Interfaces:**
- Consumes: Task 1 (`sw25ZoneTemplateFor`, `sw25ZoneRects`, `SW25_ZONE_LABELS`).
- Produces (used by Task 3):
  - `sw25ApplyZoneTemplate(scene, env = {}) -> Promise<{ created: string[], removed: string[], fallback: boolean }>` — `env` = `{ isGM, notice(msg), throttleKey }` with synchronous-injectable defaults; rejects (with notice) when `isGM` is false.
  - Region payload shape: `{ name: SW25_ZONE_LABELS[id], shape: { type: "rectangle", x, y, width, height }, flags: { "sw25-taka": { zone: { id, template } } } }`.
  - Replace semantics: existing regions on the scene whose `flags["sw25-taka"].zone` is set are deleted first (`scene.deleteEmbeddedDocuments("Region", ids)`), then the three new ones are created (`scene.createEmbeddedDocuments("Region", payloads)`).

- [ ] **Step 1: Write the failing test** — mock scene object with recorded `createEmbeddedDocuments`/`deleteEmbeddedDocuments` calls plus a `regions` collection of fake flagged/unflagged region docs. Cases: (1) three create calls with the exact Task-1 coliseum rect numbers and flag/name payloads; (2) two pre-existing flagged regions (one unflagged drawing-style region) → only the flagged ids passed to delete; (3) unknown background → fallback rects created + `notice` called mentioning the fallback; (4) `isGM: false` → no document calls, rejection, notice; (5) stale background (template basename ≠ scene.background basename) → treated as unknown (fallback path), never resolves against the wrong map.
- [ ] **Step 2: Run test to verify it fails** — expected FAIL (module not found).
- [ ] **Step 3: Implement** `zone-apply.mjs` — thin orchestration over Task 1 + `scene.createEmbeddedDocuments`/`deleteEmbeddedDocuments`; notices through the injected env (default no-op).
- [ ] **Step 4: Run test to verify it passes** — expected PASS.
- [ ] **Step 5: Commit** — `git add module/zones/zone-apply.mjs scripts/zones-apply.test.mjs package.json && git commit -m "feat: apply SW25 zone template to a scene (regions with flags)"`

### Task 3: GM tool — DialogV2 apply + `game.sw25.zones` namespace

**Files:**
- Create: `module/zones/zone-ui.mjs`
- Modify: `sw25.mjs` (init: `game.sw25.zones = { applyTemplate, queries… }`; ready: scene-directory context-menu entry "Apply SW25 zones" restricted to GM)
- Test: `scripts/zones-ui.test.mjs`
- Modify: `package.json` (append `node scripts/zones-ui.test.mjs`)

**Interfaces:**
- Consumes: Task 2 (`sw25ApplyZoneTemplate`), Task 1 query surface.
- Produces: `game.sw25.zones = { applyTemplate: sw25ApplyZoneTemplate, zoneOfPoint, zoneOfToken, tokensInZone, zoneRange }` — `zoneOfToken(token)` reads the token's scene, resolves template from `scene.background.src`, uses `sw25ZoneRects` + token center; `tokensInZone(scene, zoneId)` filters `scene.tokens` through `zoneOfPoint`.
- UI: a small `DialogV2` (ApplicationV2 policy per AGENTS.md) that previews the three rects (template or fallback) and applies on confirm; context-menu entry on `scene-directory` rendered only for GMs (`game.user.isGM`).

- [ ] **Step 1: Write the failing test** — assert the module exports `sw25ZoneContextMenuEntry(scene)` and `sw25RenderApplyDialog(scene, env)` (env-injectable dialog class), and that a fake `game.sw25.zones` built by the module's `sw25RegisterZoneApi()` exposes exactly the six functions above. No DOM assertions.
- [ ] **Step 2: Run test to verify it fails** — expected FAIL.
- [ ] **Step 3: Implement** `zone-ui.mjs` (dialog + context entry + `sw25RegisterZoneApi`) and wire into `sw25.mjs` (add the import; call `sw25RegisterZoneApi()` in the existing `Hooks.on("init")` block beside `registerSw25MovementRestrictions()`; add the context-menu hook next to the existing UI hooks).
- [ ] **Step 4: Run test to verify it passes** + `node scripts/module-import-integrity.test.mjs && node scripts/module-load-smoke.test.mjs` still pass.
- [ ] **Step 5: Commit** — `git add module/zones/zone-ui.mjs sw25.mjs scripts/zones-ui.test.mjs package.json && git commit -m "feat: GM zone tool — Apply SW25 zones dialog + game.sw25.zones API"`

### Task 4: `system.linked` on sw25Effect + removal cleanup

**Files:**
- Modify: `module/effects/effect-model.mjs` (additive optional schema field)
- Modify: `module/effects/effect-service.mjs` (`removeSw25Effect`, ~L1266-1289)
- Test: `scripts/zones-linked-cleanup.test.mjs`
- Modify: `package.json` (append `node scripts/zones-linked-cleanup.test.mjs`)

**Interfaces:**
- Consumes: existing effect-model additive-field pattern (`durationScale`/`durationAnchor`, schema v1 per DEC-41) and the `removeSw25Effect` service.
- Produces (used by Tasks 5, 8, 9):
  - Model field: `system.linked` — nullable SchemaField `{ walls: ArrayField<StringField>, regions: ArrayField<StringField> }`, `required: false, initial: null`; schema version stays 1.
  - `sw25DeleteLinkedDocuments(effect, env = {}) -> Promise<{ deleted: string[], missing: string[] }>` — resolves each UUID with the env-injectable `fromUuid` (default `fromUuidSync`), calls `.delete()` on each hit, collects misses; exported for tests and called from inside `removeSw25Effect` **after** the effect document deletion succeeds.

- [ ] **Step 1: Write the failing test** — (1) model: an effect data payload with `system.linked = { walls: ["Scene.x.Wall.abc"], regions: [] }` validates and normalizes; omitted `linked` → null (mirror the assertion style of `scripts/effects-effect-model.test.mjs`). (2) cleanup: fake `fromUuid` env resolving two of three UUIDs (one missing) → exactly the two fake docs got `.delete()`, result `{ deleted: [2 uuids], missing: [1 uuid] }`; no linked field → no-op `{ deleted: [], missing: [] }`; `removeSw25Effect` integration: with the existing service test env (mirror `scripts/wordbreak-effect-service.test.mjs` wiring), removing an effect with linked walls triggers the cleanup (assert the fake delete calls).
- [ ] **Step 2: Run test to verify it fails** — expected FAIL.
- [ ] **Step 3: Implement** the model field and the cleanup function; call it inside `removeSw25Effect` (single authorized choke point — the DEC-36 `preDeleteActiveEffect` write guard routes manual removal, combat purge and duration expiry all through here).
- [ ] **Step 4: Run test to verify it passes** + `node scripts/effects-effect-model.test.mjs && node scripts/effects-schema.test.mjs && node scripts/wordbreak-effect-service.test.mjs` still pass (existing effect suites must not regress).
- [ ] **Step 5: Commit** — `git add module/effects/effect-model.mjs module/effects/effect-service.mjs scripts/zones-linked-cleanup.test.mjs package.json && git commit -m "feat: sw25Effect system.linked field + linked-document cleanup on removal"`

### Task 5: Barrier wall service

**Files:**
- Create: `module/effects/barrier-walls.mjs`
- Test: `scripts/zones-barrier-walls.test.mjs`
- Modify: `package.json` (append `node scripts/zones-barrier-walls.test.mjs`)

**Interfaces:**
- Consumes: Task 1 (`sw25BoundarySegment`, `SW25_ZONE_LABELS`), Task 4 (`system.linked`).
- Produces (used by Tasks 6, 7, 8):
  - `SW25_BARRIER_SPELLS = { "stone-wall": { move: 20, sight: 20, sound: 20, light: 20 }, "ice-wall": { move: 20, sight: 0, sound: 0, light: 0 }, "fire-wall": { move: 0, sight: 20, sound: 20, light: 20 } }`.
  - `sw25CreateBarrierWall(scene, { spell, boundary, effectId, effect }) -> Promise<WallDoc|null>` — computes the segment via `sw25BoundarySegment`, creates the wall with `flags: { "sw25-taka": { barrier: { spell, effectId, boundary, defense: 15, hp: 90 } } }`, pushes the wall UUID into `effect.system.linked.walls` (via `effect.update`), returns the wall; null when the zones are not adjacent (with a notice through `env.notice`).
  - `sw25BarrierWallsInScene(scene) -> WallDoc[]` — walls carrying `flags["sw25-taka"].barrier`.

- [ ] **Step 1: Write the failing test** — mock scene + fake effect with recorded `update` calls. Cases: (1) ice wall on coliseum enemy↔frontline → one create call with `c: [0, 267, 794, 267]`, `move: 20, sight: 0, sound: 0, light: 0`, flag payload `{ spell: "ice-wall", effectId, boundary: ["enemy-rearguard","frontline"], defense: 15, hp: 90 }`, and the effect's `system.linked.walls` now contains the wall UUID; (2) stone wall → all senses 20; fire wall → `move: 0, sight: 20`; (3) non-adjacent boundary (`enemy-rearguard` ↔ `allied-rearguard`) → null, no create call, notice emitted; (4) `sw25BarrierWallsInScene` filters a mixed wall collection to the flagged ones.
- [ ] **Step 2: Run test to verify it fails** — expected FAIL.
- [ ] **Step 3: Implement** `barrier-walls.mjs` (pure data + scene calls; no UI).
- [ ] **Step 4: Run test to verify it passes** — expected PASS.
- [ ] **Step 5: Commit** — `git add module/effects/barrier-walls.mjs scripts/zones-barrier-walls.test.mjs package.json && git commit -m "feat: barrier wall service — Stone/Ice/Fire Wall senses, flags, effect link"`

### Task 6: Cast wiring — name-keyed table + `createCastEffects` branch

**Files:**
- Create: `module/zones/barrier-cast-applications.mjs`
- Modify: `module/rules/spell-cast.mjs` — the `createCastEffects` caster-anchored branch (function at ~L1592; called from `castSpellAsMajor` ~L2195 and the shared no-check body ~L2329), mirroring how Phase 5 consumes `module/rules/restriction-applications.mjs` (see `hasCastPersistentComponent`, ~L1512-1537)
- Test: `scripts/zones-barrier-cast.test.mjs`
- Modify: `package.json` (append `node scripts/zones-barrier-cast.test.mjs`)

**Interfaces:**
- Consumes: Task 5 (`sw25CreateBarrierWall`), Task 9 (Light branch, wired later — the table anticipates it).
- Produces:
  - `SW25_BARRIER_CAST = { "Ice Wall": { kind: "barrier", spell: "ice-wall", durationRounds: 18 }, "Stone Wall": { kind: "barrier", spell: "stone-wall", durationRounds: 18 }, "Fire Wall": { kind: "barrier", spell: "fire-wall", durationRounds: 18, crossing: true }, "Blast the Wall": { kind: "blast" }, "Light": { kind: "light", durationHours: 3 } }` and `sw25BarrierCastForSpell(name) -> entry|null` (case-insensitive trim).
  - `sw25DispatchBarrierCast(entry, context, env) -> Promise<result>` — `context` = `{ actor, scene, casterToken }`; for `kind: "barrier"` it asks **which boundary** via the env-injectable dialog (default suggestion = between the caster's zone and the opposite adjacent zone), then creates the owning `sw25Effect` (subtype `sw25Effect`, duration `rounds: 18`, `system.linked = { walls: [], regions: [] }`) and calls `sw25CreateBarrierWall`; the completion notice surfaces the wall's durability ("Defense 15 / HP 90" — spec goal). Target caveat from the spec: the branch does **not** consume `castSpellTargetList` results (wall spells target a point/area).

- [ ] **Step 1: Write the failing test** — (1) table lookups: exact names (case/trim variants) resolve; "Blade Barrier" → null; unknown → null. (2) `sw25DispatchBarrierCast` for Ice Wall with a mock env: dialog called with the two adjacent-zone options defaulting to the caster's zone pairing; effect created with duration `{ rounds: 18 }`, `system.linked.walls` array present; `sw25CreateBarrierWall` called once with the chosen boundary; (3) dialog cancelled → no effect, no wall, one notice.
- [ ] **Step 2: Run test to verify it fails** — expected FAIL.
- [ ] **Step 3: Implement** the table + dispatch; hook the branch into `createCastEffects` exactly where Phase 5's application tables are consumed (caster-anchored, after cast resolution; keep the existing behavior for every other spell byte-identical).
- [ ] **Step 4: Run test to verify it passes** + `node scripts/spell-cast.test.mjs && node scripts/restrictions-cast.test.mjs` still pass.
- [ ] **Step 5: Commit** — `git add module/zones/barrier-cast-applications.mjs module/rules/spell-cast.mjs scripts/zones-barrier-cast.test.mjs package.json && git commit -m "feat: barrier cast wiring — createCastEffects branch + name-keyed table"`

### Task 7: Fire Wall crossing detector + damage

**Files:**
- Create: `module/zones/barrier-crossing.mjs`
- Modify: `sw25.mjs` (init: call `sw25RegisterBarrierCrossing()` **immediately before** `registerSw25MovementRestrictions()`)
- Test: `scripts/zones-barrier-crossing.test.mjs`
- Modify: `package.json` (append `node scripts/zones-barrier-crossing.test.mjs`)

**Interfaces:**
- Consumes: Task 5 (`sw25BarrierWallsInScene` — fire walls only), Phase 5 movement hook facts (`preMoveToken` synchronous, `movement.origin` + `passed.waypoints` excluding origin, handler returning `false` stops later listeners), damage pipeline `applyDamage({ actor, total, damageType: "magical", element: "fire", factor })` (`module/combat/damage-application.mjs`) with the Power-table total from `spellDamageMagicPower` (`module/combat/spell-damage.mjs`) — Fire Wall binding M01 `{ power: 20, powerTable: true, attribute: "Fire" }`.
- Produces:
  - `sw25RegisterBarrierCrossing()` — registers the `preMoveToken` listener; the handler is **synchronous and always returns `undefined`** (never blocks).
  - `sw25BarrierCrossingLegs(origin, waypoints) -> [[x0,y0],[x1,y1]][]` — the movement legs.
  - `sw25SegmentsCross([a,b],[c,d]) -> boolean` — leg vs wall-segment intersection test.
  - `sw25HandleBarrierCrossing(token, movement, env) -> undefined` — for each fire wall whose segment any leg crosses: de-dupe key `sceneId:tokenId:x0,y0->x1,y1:wallId` (TTL via injected clock, survives re-issued clamped updates with identical geometry); then detached async: DialogV2 to the controlling user → Willpower check via the actor's existing roll flow → `applyDamage` with `factor: 0.5` (success) or `factor: 1` (failure + notice "…remains in the previous area"); forced movement (env-forced flag or indistinguishable): no block, damage per the same check.

- [ ] **Step 1: Write the failing test** — geometry: straight-on crossing, diagonal leg crossing, parallel leg not crossing, multi-waypoint path crossing twice (same wall) → exactly one prompt; re-entry with identical geometry (simulated re-issue) → still one prompt; different destination → second prompt. Handler: returns `undefined` synchronously for every case; damage call asserted with `damageType: "magical"`, `element: "fire"`, factor per outcome; cancelled dialog → damage `factor: 1` and the "remains in the previous area" notice text.
- [ ] **Step 2: Run test to verify it fails** — expected FAIL.
- [ ] **Step 3: Implement** `barrier-crossing.mjs` and the registration line in `sw25.mjs` (before `registerSw25MovementRestrictions()`; add a comment stating the ordering requirement).
- [ ] **Step 4: Run test to verify it passes** + `node scripts/restrictions-movement.test.mjs` still passes (Phase 5 gate unchanged).
- [ ] **Step 5: Commit** — `git add module/zones/barrier-crossing.mjs sw25.mjs scripts/zones-barrier-crossing.test.mjs package.json && git commit -m "feat: Fire Wall crossing — leg detection, de-dupe, Willpower prompt, damage"`

### Task 8: Blast the Wall — barrier destruction

**Files:**
- Modify: `module/effects/barrier-walls.mjs` (add the destruction function)
- Modify: `module/zones/barrier-cast-applications.mjs` (consume `kind: "blast"` in the dispatch — the table row already exists from Task 6)
- Test: `scripts/zones-blast.test.mjs`
- Modify: `package.json` (append `node scripts/zones-blast.test.mjs`)

**Interfaces:**
- Consumes: Task 5 (`sw25BarrierWallsInScene`, flags), Task 4 (UUID cleanup helpers).
- Produces: `sw25BlastBarriers(scene, { point, env }) -> Promise<{ destroyed: string[], noticeSent }>` — selects flagged barrier walls whose segment is within the spell's reach of `point` (use the boundary distance: a wall qualifies when the blast point lies in either adjacent zone of its `boundary` flag — magic walls are all ≤ 50 cm thick, CR II p. 156); deletes each wall, and for each wall's `effectId` re-reads the effect and removes the UUID from `system.linked.walls` (skip missing effects — stale link tolerated); notice lists the destroyed walls.

- [ ] **Step 1: Write the failing test** — (1) blast point in the frontline zone destroys a flagged wall bounded to frontline↔enemy but NOT a rearguard↔frontline wall… (both are adjacent — use the wall's own boundary flag and distance instead: assert only walls whose boundary zones contain the point's zone are destroyed); (2) unflagged walls are never touched; (3) effect link cleaned: the surviving effect's `system.linked.walls` no longer lists the destroyed UUID; missing effect → tolerated, no throw; (4) notice enumerates destroyed walls.
- [ ] **Step 2: Run test to verify it fails** — expected FAIL.
- [ ] **Step 3: Implement** the function + dispatch consumption (`kind: "blast"` calls it with the caster's point/zone).
- [ ] **Step 4: Run test to verify it passes** — expected PASS.
- [ ] **Step 5: Commit** — `git add module/effects/barrier-walls.mjs module/zones/barrier-cast-applications.mjs scripts/zones-blast.test.mjs package.json && git commit -m "feat: Blast the Wall — destroy barrier walls, clean effect links"`

### Task 9: Light as area environment (M11 exemplar)

**Files:**
- Create: `module/zones/environment-light.mjs`
- Modify: `module/zones/barrier-cast-applications.mjs` (consume `kind: "light"`)
- Test: `scripts/zones-light.test.mjs`
- Modify: `package.json` (append `node scripts/zones-light.test.mjs`)

**Interfaces:**
- Consumes: Task 1 (`sw25ZoneOfPoint`, `sw25ZonesAdjacent`, `sw25ZoneRects`), Task 4 (`system.linked.regions`), Task 6 dispatch.
- Produces: `sw25ApplyLightEnvironment(scene, { point, effectId, withLight = true, env }) -> Promise<{ region, light, areas: string[] }>` — target zone = `sw25ZoneOfPoint`; `areas = [target, …adjacent zones]` (3 areas from the frontline, 2 from a rearguard — CR I p. 219 "two to three areas"); creates one region covering the union rect of those zones with `flags["sw25-taka"].environment = { kind: "light", areas, effectId }`; when `withLight`, also creates an AmbientLight at `point` (40 ft-equivalent per the map's `gridDistance` — pick a dim-bright config consistent with the scene's units and cite CR I p. 219's 10 m radius in the payload's `config` comment); pushes both UUIDs into `effect.system.linked.regions`.

- [ ] **Step 1: Write the failing test** — (1) point in frontline → `areas = ["enemy-rearguard","frontline","allied-rearguard"]`; point in enemy-rearguard → `["enemy-rearguard","frontline"]`; (2) region payload flags + name ("Light (SW25)"); (3) `withLight: false` → no AmbientLight create call; (4) both UUIDs pushed to `system.linked.regions`; (5) expiry note: the effect uses the manual `hours` scale — assert the effect payload's duration uses `{ hours: 3 }` and no round counters (documenting the GM-removal expiry path from the spec).
- [ ] **Step 2: Run test to verify it fails** — expected FAIL.
- [ ] **Step 3: Implement** + dispatch consumption (`kind: "light"` with `durationHours: 3`).
- [ ] **Step 4: Run test to verify it passes** — expected PASS.
- [ ] **Step 5: Commit** — `git add module/zones/environment-light.mjs module/zones/barrier-cast-applications.mjs scripts/zones-light.test.mjs package.json && git commit -m "feat: Light area environment — 2-3 lit zones + optional ambient light"`

### Task 10: Zone cast notices (soft, setting-gated)

**Files:**
- Create: `module/zones/zone-notices.mjs`
- Modify: `sw25.mjs` (register the `enforceZoneNotices` world setting beside `enforceActionRestrictions`)
- Test: `scripts/zones-notices.test.mjs`
- Modify: `package.json` (append `node scripts/zones-notices.test.mjs`)

**Interfaces:**
- Consumes: Task 1 (`sw25ZoneRange`, template lookups), Task 5 (`sw25BarrierWallsInScene`), Phase 5 notice helper `sw25ReportRestrictionBlock` (`module/effects/restriction-notices.mjs`).
- Produces: `sw25ZoneCastNotice({ spell, casterToken, targetToken, env }) -> { rangeOk, lineOfFireBlocked }` — pure decision, rulebook-faithful: `rangeOk = sw25ZoneRange(casterZone, targetZone) <= reach` (CR I p. 128: spells with Range 1+ may target characters in ADJACENT areas — a reach-1 cast across an adjacent boundary is legal; only rearguard→rearguard across, range 2, exceeds reach 1); exemplar reach: walls + Light = 2; Shot/Line spells blocked when a standing barrier's boundary separates caster zone from target zone; emission through the env-injected notice helper, **never** returning a block.

- [ ] **Step 1: Write the failing test** — (1) caster allied-rearguard / target enemy-rearguard (across the frontline, zone range 2) with a spell of reach 1 → `rangeOk: false` + notice mentioning "Range"; (2) reach 2 across the board → `rangeOk: true`; (3) standing ice wall between zones + `Area: Shot` spell → `lineOfFireBlocked: true` + notice naming the wall spell; (4) `enforceZoneNotices` off → no notice, decisions still returned; (5) unzoned scene → decisions `{ rangeOk: true, lineOfFireBlocked: false }`, no notice.
- [ ] **Step 2: Run test to verify it fails** — expected FAIL.
- [ ] **Step 3: Implement** + register the setting + call the decision at exemplar cast resolution (from the Task 6 branch — same integration point, notices only).
- [ ] **Step 4: Run test to verify it passes** + `node scripts/restriction-notices.test.mjs` still passes.
- [ ] **Step 5: Commit** — `git add module/zones/zone-notices.mjs sw25.mjs scripts/zones-notices.test.mjs package.json && git commit -m "feat: zone cast notices — range + line-of-fire, setting-gated, never blocking"`

### Task 11: Check-chain integration + master plan update

**Files:**
- Modify: `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md` (Phase 6 rows: Done notes pointing at this plan + the shipped report; fix the stale header "M11 28" → "M11 27")
- Test: none new (integration task)

- [ ] **Step 1: Run the full chain** — `npm run check`; expected EXIT 0 with every new suite green (if a suite was forgotten in Tasks 1-10, append it now).
- [ ] **Step 2: Update the master plan** Phase 6 section: mark the zone-model row reshaped (3 areas, not radius circles — spec header note), the barrier row shipped (walls + linked cleanup), Blade Barrier reassigned to the M15/anchor family; add "Done 2026-12-XX" notes in the established style with the spec + report paths.
- [ ] **Step 3: Commit** — `git add package.json docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md && git commit -m "docs: Phase 6 master-plan update; check chain finalized"`

### Task 12: CDP live verification (world kkk)

**Files:**
- Create: `temp/sw25-cdp/p6-2-zones-live.js`, `p6-3-barriers-live.js`, `p6-4-crossing-live.js` (helper scripts, outside the repo)
- Create: `D:\Foundry Assets\reports\sw25-taka\2026-12-14-phase6-zones.md` (report — workspace reports dir, never inside the module)

- [ ] **Step 1: Live zone test** — launch Foundry (AGENTS.md standard command, world `kkk`), login via `login.js`, run `p6-2-zones-live.js`: call `game.sw25.zones.applyTemplate` on the Coliseum scene → assert 3 regions with correct flags/geometry; move Lola's token (`whiSSPNozcfCcxJP`) to each band → `zoneOfToken` returns the right zone each time; swap background to an unknown image on a scratch scene → fallback thirds + null lookups.
- [ ] **Step 2: Live barrier test** — `p6-3-barriers-live.js`: create an Ice Wall barrier via the service on the frontline↔enemy boundary → wall present with `move: 20, sight: 0`; remove the owning effect via `removeSw25Effect` → wall gone; Fire Wall → crossing region present; Blast the Wall removes it.
- [ ] **Step 3: Live crossing test** — `p6-4-crossing-live.js`: place a token, drag it across a Fire Wall boundary via `token.document.update` with a crossing path → prompt appears (resolve via CDP), damage applied to the actor with the expected factor; second identical drag → still one prompt.
- [ ] **Step 4: Write the report** — scenario table (PASS/FAIL), deviations, the measured scene dims re-verification (spec's "Left to the builder" item).
- [ ] **Step 5: Commit (only if repo files changed)** — otherwise the report + helper scripts live outside the repo by design.

### Task 13: Release 0.25.0 (GATED — requires explicit user authorization)

**Files:**
- Modify: `package.json`, `system.json` (version → 0.25.0), `README.md` (changelog section + badge)

- [ ] **Step 1: Ask the user for release authorization** (AGENTS.md rule; do not proceed without an explicit yes).
- [ ] **Step 2: Bump versions + README changelog; `npm run check` EXIT 0.**
- [ ] **Step 3: Commit + push + GitHub release + zip upload + FoundryPortable deploy + restart** — exactly the release flow in `modules/sw25-taka/AGENTS.md` §"Gestión de Releases".
