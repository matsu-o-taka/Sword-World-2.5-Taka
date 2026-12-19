# Phase 6 — 3-area zones & barrier walls (M11/M12 engine) on the default maps

Date: 2026-12-14 (rev. 2 after builder check — all fixes applied)
Status: draft for approval
Roadmap: `docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md` (Phase 6 items — the scene-level zone model row is reshaped by this spec: zones are the three Simplified-Combat areas, not per-cast radius circles; radius stays out because Simplified Combat ignores it, CR I p. 162)

## Intent and why

SW2.5 Simplified Combat divides the battlefield into exactly three areas —
Frontline, Allied Rearguard, Enemy Rearguard — and "no other positioning
exists" (CR I p. 118). Spell range, area spells, illumination and walls are all
defined against those areas (CR I pp. 128, 160-162, 219; CR II p. 182). The
system already ships the three default battle maps, and their art draws the
zone delimitations; the GM should not have to re-draw them or track membership
by eye. Phase 6 turns those drawn zones into native v14 **Regions** on the
default maps, adds a membership/range API the spell machinery can query, and
implements the wall-spell family as **real Foundry walls** with their
rules-faithful differences (Stone/Ice/Fire Wall) plus the Fire Wall crossing
check. This is the engine the 43 M11/M12 bindings will consume — wired first
for the rule-verified exemplars, with the remaining spells' citation pass being
a separate data task.

Deliberately GM-first: the system provides zones, membership and barriers; it
never tells players how they may move.

## Goals

- One-click "Apply SW25 zones" to any scene whose background is one of the
  three default maps; rectangles calibrated to the drawn delimitations
  (verified by pixel analysis, a vision model and the user's own measurements).
- **Total partition**: every point of the scene belongs to exactly one zone —
  margins outside the drawn overlays still resolve (drawn line centerlines are
  the boundaries; region rectangles cover the full scene).
- Membership + range API: which zone is a token in; who is in a zone; are two
  zones adjacent; zone distance 0/1/2 (same area / adjacent / across) for
  range checks per CR I p. 128.
- Soft cast-time notices (non-blocking, setting-gated): target out of the
  spell's zone range; `Area: Shot`/`Line` blocked by a standing barrier between
  caster and target zones (CR I p. 160).
- Barrier walls for the three exemplar wall spells, created along the boundary
  between two chosen zones, linked to the originating effect and **deleted on
  expiry** (CR II p. 182; duration 18 rounds each):
  - **Stone Wall** (CR II p. 166): blocks sight completely and prevents
    passage → wall blocks move + sight.
  - **Ice Wall** (CR II p. 169): does *not* block sight, prevents passage and
    Shot/Line spells → wall blocks move only.
  - **Fire Wall** (CR II p. 172): blocks sight completely but does *not*
    prevent passage → wall blocks sight only; crossing = Willpower check,
    failure = full "Power 20 + Magic Power" fire damage and the character ends
    in the previous area, success = half damage and pass; forced movement
    always passes through (damage still halved on success).
- **Blast the Wall** (CR II p. 156) destroys standing barrier walls (all magic
  walls are ≤ 50 cm) and cleans up their effect link.
- Wall durability stored and surfaced in notices: Defense 15, HP 90
  (Ice Wall, CR III p. 125) — attacks against walls remain GM-adjudicated.
- **Light** (CR I p. 219) as the M11 exemplar: cast at a point (an area, CR I
  p. 161) illuminates the target area plus adjacent areas ("two to three
  areas", 3 hours) → region flagged as a light environment + optional native
  Foundry light at the point.
- Everything visible: template application, barrier creation, crossing prompts
  and expiries produce system-branded notices reusing the Phase 5 patterns.

## Non-goals (over-regulation guard)

- **No movement enforcement**: Full/Normal/Limited move types, skirmish
  tracking, retreat rules and wall-crossing Full-Move costs stay with the GM
  (CR I pp. 125-126; CR II p. 182 gives the cost — the system does not police
  it). Ice/Stone Wall movement blocking is native Foundry wall behaviour, not
  system logic.
- No stray-shot automation (CR I p. 128 stays manual).
- No hard range blocks: range problems produce notices only.
- No Hawk Eye automation.
- No auto-apply on scene creation; the GM clicks.
- No radius engine: Simplified Combat ignores `(YY radius)` (CR I p. 162);
  `system.zone.radius` payload fields stay declared for future Standard Combat.
- **No Blade Barrier work**: it is a target-anchored damage aura ("act or take
  damage each turn", CR II p. 132) — that is the M15 over-time/anchor family
  (Phase 4/5 machinery), not a zone barrier. This corrects the master plan
  sketch, which listed it under Phase 6 barriers.
- No wall spells beyond the three exemplars (Wind Wall p. 175, Great Wall etc.)
  and no wall-actor targeting (walls are not attackable documents this phase).
- No scene pack shipping: zones live on scenes the GM applies them to.

## Anti-goals (failure modes to avoid)

- A token whose zone lookup returns nothing (partition gaps).
- Walls that outlive their effect, or an effect that deletes walls it no longer
  owns (id list must be authoritative).
- A barrier or template action that silently does nothing: every action gets a
  notice (toast + chat), including the fallback path (unknown background).
- Crossing prompts that fire twice for one crossing, or not at all on multi-
  waypoint drags (segment-crossing must check every waypoint leg).
- Notices that read like Foundry errors; missing strings.
- Breaking scenes that have no zones: all APIs return `null`/empty gracefully.

## Constraints

- Foundry v14.370 APIs only; consult `foundry-api-docs/official-v14/` before
  implementing. Verified schemas (builder check 2026-12-14):
  - Region rectangle: `{ type: "rectangle", x, y, width, height }` with the
    default anchors 0/0 → x/y is the **top-left corner**, in **scene pixels**;
    create with `gridBased` false (the default) on the gridless default maps
    (`foundry.data.RectangleShapeData`; regions are scene-embedded docs,
    `scene.createEmbeddedDocuments("Region", …)`, collection `scene.regions`).
  - Walls: `WallData` `c: [x0, y0, x1, y1]` (scene px); movement uses
    `CONST.WALL_MOVEMENT_TYPES` (`NONE: 0`, `NORMAL: 20`); sight/sound/light
    use `CONST.EDGE_SENSE_TYPES` (`NONE: 0`, `LIMITED: 10`, `NORMAL: 20`,
    `PROXIMITY: 30`, `DISTANCE: 40`) — there is **no `WALL_SENSE_TYPES` in
    v14** and `CONST.WALL_RESTRICTION_TYPES` only lists the four field names.
  - Ambient light: `scene.createEmbeddedDocuments("AmbientLight", …)` (the
    document type is AmbientLight, not "Light").
- Regions, walls and ambient lights are core scene embedded documents;
  everything system-specific lives in `flags["sw25-taka"]` — plus **one
  additive, optional field on the `sw25Effect` model**:
  `system.linked = { walls: [], regions: [] }` (the additive optional-field
  pattern already used by the effect model, versioned per DEC-41; the same
  shape master-plan Phase 7 expects).
- Map facts (verified live in world kkk, padding 0, gridless; per-axis
  scales — they are not uniform):
  | Map | Image px | Scene px | Scale (w × h) |
  |---|---|---|---|
  | coliseum-map.webp | 794×1123 | 794×1123 | 1.0 × 1.0 |
  | combat-a-map.webp | 850×1200 | 1200×1688 | 1.41176 × 1.40667 |
  | combat-b-map.webp | 1200×845 | 1709×1200 | 1.42417 × 1.42012 |
- Calibration (image pixels; boundaries at the drawn lines' centerlines;
  confirmed by pixel analysis + vision model + the user):
  | Map | Zones (image coords) | Boundaries |
  |---|---|---|
  | coliseum (bands) | Enemy top / Frontline mid / Allied bottom, x full width | y≈267 (red line), y≈848 (green line) |
  | combat-a (bands) | Enemy top / Frontline mid / Allied bottom, x full width | y≈315, y≈884 (red lines) |
  | combat-b (columns) | Allied left / Frontline mid / Enemy right, y full height | x≈341, x≈856 (red lines) |
  Templates store image-relative fractions and convert **per axis** with
  scene width/height (re-verify scene dims during RED). Unknown background →
  fallback: three equal bands along the long axis + a GM notice saying so.
- Existing machinery to reuse: the `preMoveToken` movement path
  (`movement-restrictions.mjs` — Phase 5 immobile block / limited clamp / GM
  override; the only movement hook — there is no `preUpdateToken` listener),
  duration engine round anchors and expiry (`duration-engine.mjs` →
  `removeSw25Effect`), restriction notice helpers (`sw25ReportRestrictionBlock`,
  `sw25MaybeOverrideForGM`), damage pipeline (`applyDamage`,
  `module/combat/damage-application.mjs`).
- New machinery this phase (not reuse): the linked-document cleanup lives
  **inside `removeSw25Effect`** — the single authorized delete choke point
  (DEC-36 write guard), so manual GM removal, the combat-end purge and
  duration expiry all flow through it; it deletes every wall/region id in
  `system.linked`, skipping stale ids. Cast wiring is a caster-anchored branch
  in `createCastEffects` (spell-cast.mjs) — **not** `prepareSpellCast`, which
  is the pre-cost validation gate only.
- Duration truth: `rounds` effects tick only in combat (side-initiative
  turn/round transitions drive the engine); on combat end, ≥ 6 remaining
  rounds convert to manual minutes and **survive**; `hours` is a manual scale
  — Light's 3-hour expiry is **GM removal** (the linked-region cleanup still
  applies), and out-of-combat wall casts have no ticking clock (the GM removes
  them manually; the combat-entry window asks about them on next combat).
- TDD: RED before implementation; `npm run check` EXIT 0; live CDP verification
  in world `kkk`; messages in English (existing strings convention).

## Approaches considered

1. **Native v14 Regions + real Walls; rules stay in system code (chosen).**
   Regions are the event/visualization bus and the GM's native editing surface;
   walls give barriers real canvas behaviour (movement collision, vision
   blocking) for free; the system module owns rules semantics via flags and
   services.
2. Flag-only zones (scene drawings/flags, no region documents) — rejected: no
   native membership events or GM visualization; duplicate of what core already
   provides.
3. MeasuredTemplate per cast as the zone carrier — rejected for areas:
   templates are transient visuals without membership semantics; they remain
   available for spell visuals elsewhere.

## Design (chosen approach, detail)

### 1. Zone data + service (`module/zones/zone-templates.mjs`, `module/zones/zone-service.mjs`)

- Template table keyed by background basename; per map: zone id list
  (`enemy-rearguard` / `frontline` / `allied-rearguard`), orientation
  (horizontal bands / vertical columns), boundary fractions, zone ids in
  order. Zone ids are fixed vocabulary; adjacency is a constant graph:
  frontline adjacent to both rearguards; rearguards never adjacent;
  `zoneRange(a,b)` = 0 same, 1 adjacent, 2 across (null outside a zoned
  scene).
- `applyZoneTemplate(scene)` (GM-only): removes existing regions flagged
  `sw25-taka.zone` on that scene, creates one rectangle `RegionDocument` per
  zone (full-width/height bands between boundary centerlines, converted from
  image fractions to scene coords), named "Enemy Rearguard"/"Frontline"/
  "Allied Rearguard", flag `flags["sw25-taka"].zone = { id, template }`;
  notices created/replaced. No region behaviors — membership is computed
  geometrically from the region shapes and cached per scene, refreshed on
  token update via the existing movement path.
- Query API (pure, UI-framework-free): `zoneOfPoint(scene, x, y)`,
  `zoneOfToken(token)`, `tokensInZone(scene, zoneId)`, `zonesAdjacent`,
  `zoneRange`, `zoneBoundaries(scene)` (for the barrier dialog + tests).
  Lookups re-validate the template basename against `scene.background.src` —
  a stale match returns `null` and posts one throttled notice (no silent
  resolution against the wrong map). Membership intervals are half-open:
  a point exactly on a boundary centerline belongs to the zone below/right of
  it (the second zone of the ordered pair) — pinned by the partition tests.

### 2. Barrier walls (`module/effects/barrier-walls.mjs`)

- Cast wiring (exemplars): a caster-anchored branch in `createCastEffects`
  (spell-cast.mjs — the post-resolution point both the major-action cast and
  the shared no-check body flow through), keyed by spell name in a data table
  (the Phase 5 name-keyed pattern). It is **not** the `prepareSpellCast` gate
  (pre-cost validation only). Target caveat: `castSpellTargetList` routes
  unresistable no-selection casts to the caster — wall spells target a point/
  area (CR II), so this branch must not consume the target loop. After a
  successful cast, a DialogV2 asks the caster's controller **which boundary**
  (which two adjacent zones; default = between the caster's zone and the
  opposite adjacent zone). On confirm: create the wall as a straight segment
  along that boundary's centerline in scene coords via
  `scene.createEmbeddedDocuments("Wall", …)` with per-spell sense settings
  (verified constants; rules-minimal — only what the rules state is enforced,
  the GM can flip wall senses natively):
  | Spell | move | sight | sound/light | Cite |
  |---|---|---|---|---|
  | Stone Wall | 20 | 20 | 20 | CR II p. 166 |
  | Ice Wall | 20 | 0 | 0 | CR II p. 169 |
  | Fire Wall | 0 | 20 | 20 | CR II p. 172 |
- Wall flags: `flags["sw25-taka"].barrier = { spell, effectId, boundary:
  [zoneA, zoneB], defense, hp }` (defense/hp: 15/90, CR III p. 125).
- Effect link: the originating `sw25Effect` stores `system.linked.walls =
  [ids]` (+ `regions` for Fire Wall's crossing region). **New** cleanup code
  inside `removeSw25Effect` (the single authorized delete choke point per the
  DEC-36 write guard) deletes every linked wall/region — manual GM removal,
  the combat-end purge and duration expiry all flow through it; stale ids are
  skipped, so deleting a wall by hand first leaves the effect intact.
- Fire Wall crossing region: a thin rectangle region on the boundary flagged
  `sw25-taka.barrier-crossing = { effectId, spell }`. The movement path
  (Phase 5 hook) detects a leg of the movement crossing that segment:
  - Voluntary move: DialogV2 to the controlling user → Willpower check via the
    existing roll flow → failure: full Power 20 + Magic Power fire damage +
    notice that the character remains in the previous area (GM moves the token
    back or accepts); success: half damage, token stays where it ended.
  - Forced movement: no block, damage halved on a successful check (CR II
    p. 172); if the hook cannot distinguish forced from voluntary, the prompt
    states the forced-movement rule and resolves damage accordingly.
  - Registration order: the crossing detector registers **before**
    `registerSw25MovementRestrictions` (`Hooks.call` stops at the first
    listener returning `false` — a Phase 5 rejection must not swallow the
    crossing), always returns `undefined` (Fire Wall never blocks movement),
    and its de-dupe key tolerates re-issued clamped updates (re-entry with a
    truncated path after the Phase 5 override/clamp).
  - One prompt per barrier per movement; multiple Fire Walls crossed in one
    movement prompt sequentially, each resolving its own damage.
  - Damage call: `applyDamage({ actor, total, damageType: "magical",
    element: "fire", factor })` (`module/combat/damage-application.mjs`) with
    the Power-table total + `spellDamageMagicPower`; `factor: 0.5` on a
    successful check.
- **Blast the Wall** (CR II p. 156): cast → selects standing barrier walls
  (flagged, magic ≤ 50 cm) within its area/target → deletes them + cleans the
  originating effects' links; notice lists what was destroyed.

### 3. Light as area environment (`module/zones/environment-light.mjs`)

- Cast at a point → target zone + adjacent zones (per CR I p. 219 "two to
  three areas"; adjacency per the zone graph) → region flagged
  `flags["sw25-taka"].environment = { kind: "light", areas: [zoneIds],
  effectId }`, linked into `system.linked.regions`; optional ambient light at
  the cast point via `scene.createEmbeddedDocuments("AmbientLight", …)`
  (checkbox in the cast dialog, default on). Duration 3 hours is a manual
  scale — the engine never ticks it; expiry = **GM removes the effect**, and
  the linked cleanup then deletes the region (+ light if created).

### 4. Cast-time soft notices (`module/zones/zone-notices.mjs`)

- Setting `enforceZoneNotices` (default ON), mirroring Phase 5's
  `enforceActionRestrictions`.
- On cast resolution for spells with `Area: Shot`/`Area: Line`: if a standing
  barrier wall's boundary separates caster zone from target zone → chat notice
  "line of fire blocked by <spell>" (non-blocking; the GM adjudicates casting
  elsewhere or dropping the attempt). Exemplar wiring only (walls + Light);
  general spell coverage arrives with the data pass.

### 5. GM tool

- DialogV2 "Apply SW25 zones" from the scene directory context menu + exposed
  API `game.sw25.zones.applyTemplate(scene)` / query surface
  `game.sw25.zones`. Preview of the three zone rects (from the template or the
  fallback), confirm, replace. New ApplicationV2 dialog (per AGENTS.md:
  evaluate V2 first; small, self-contained, no V1 mixing).

## Tests

- Unit suites (registered in `package.json` `check`): partition math (every
  point resolves, boundaries exact at centerlines), adjacency/range graph
  (0/1/2/null), fraction→scene conversion for all three scales, fallback
  thirds, barrier flag schema validation, effect-link cleanup id lists (stale
  ids skipped), Fire Wall leg-crossing geometry (multi-waypoint, de-dupe),
  Blast the Wall selection (only flagged walls), Light areas (target +
  adjacents).
- CDP live (world kkk): apply template on Coliseum → 3 regions flagged;
  move Lola's token across bands → zone lookups correct; create Ice Wall
  barrier (direct service call) → wall present with move blocked/sight none;
  effect expiry deletes it; Fire Wall → crossing prompt fires, damage applies
  (success/failure paths); Blast the Wall removes a standing barrier; cast-time
  notice fires for a Shot spell across a barrier.

## Left to the builder

- Re-verify live scene dims for combat-a/combat-b during RED (per-axis scale
  table above must hold; otherwise recalibrate the fractions).
- Fire Wall cosmetic light at the wall (the rules state LOS blocking, not
  light emission) — optional visual, builder's call, cosmetic only.
- Whether the movement hook payload distinguishes forced from voluntary
  movement; if not, follow the forced-movement clause of CR II p. 172 in the
  prompt text.
- Dialog copy and user-facing strings (English), reusing Phase 5 notice
  components.
- Whether Fire Wall's crossing region can be merged with the wall's own
  geometry (single document) if the docs allow region+wall co-location
  cleanly; otherwise keep the two documents linked by effectId.

## Sizing

~13 commits, comparable to Phase 5: zone templates + service (2), apply tool +
notices setting (2), barrier walls service + cast wiring (3), crossing +
expiry + Blast the Wall (2), Light environment (1), soft range/line-of-fire
notices (1), unit + CDP tests and docs (1), release 0.25.0 (1).
