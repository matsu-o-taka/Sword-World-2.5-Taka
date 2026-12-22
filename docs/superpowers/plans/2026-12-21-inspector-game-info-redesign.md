# Effect Inspector: game-info-only view — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The effect inspector shows only game information (name + state pill, summary, condition, duration, time counter, actions) for GM and player alike; all internal/provenance/maintenance UI disappears (console warn replaces banners).

**Architecture:** Pure presentation change inside `Sw25EffectInspector` + its template and styles. `describeSw25Effect` keeps producing the full description (the Effects tab still consumes it); the inspector template stops rendering internal fields. Removal and duration editing keep delegating to EffectService.

**Tech Stack:** Foundry v14 ApplicationV2 + Handlebars mixin; plain CSS in `styles/sw25.css`; node:test suites under `scripts/` (source-scan + DOM-stub harness pattern).

**Spec:** `docs/superpowers/specs/2026-12-21-inspector-game-info-redesign-design.md`

## Global Constraints

- Execution is INLINE (no subagents) per the standing 2026-12-20 directive; TDD: watch each new test fail before implementing.
- No commits/push/release/deploy without explicit authorization; PowerShell-only commands; `git -C "D:\Foundry Assets\modules\sw25-taka" …`.
- Do not modify `describeSw25Effect`/`buildSw25EffectInspection` signatures or the Effects tab list behavior; do not touch `scripts/check.mjs`, compendium data, or manifest compatibility fields.
- Inspector write paths stay EffectService-only (`removeSw25Effect`, `setSw25EffectTimeDuration` / relay `set-duration`); DEC-36 respected.
- The inspector renders the same view for GM and player; the only per-user differences that survive are the existing Remove button gating (`canRemove`) and the time-counter edit gating (`canEditDuration`).
- Test effects live through `applySw25Effect`/`removeSw25Effect` only; stop Foundry at the end of live validation.

## Review Focus

1. **Player window parity** — a player opening their own effect must see the same game-info view (no residual internal sections); test: the Task 1 negative source-scans (the template carries no `isGM` branch other than `canRemove`/`canEditDuration`).
2. **Needs-review effects stay usable** — an anomalous effect renders as stored with a console warn, never a broken window or hidden data; test: console-warn source-scan + render with `needsReview` context in the suite.
3. **Anchored effects keep a game-phrased expiry** — duration line shows `durationLabel` + remaining counter + `anchorLabel`, no regime/edge/ID fields; test: template source-scan for `durationLabel`/`anchorLabel` and absence of `durationAnchor.regime` rendering.
4. **Actions survive the redesign** — Remove (GM, DialogV2 confirm) and the duration form still bind (`data-inspector-remove`, `data-inspector-duration-save`, `data-inspector-close`); test: existing assertions kept green + source-scan.
5. **No internal vocabulary leaks** — template contains none of: "Canonical Name", "Provenance", "Phase", "Priority", "Origin (document)", "Caster", "Transfer"; test: negative source-scans.

---

### Task 1: Game-info-only template + state pill styles

**Files:**
- Modify: `templates/apps/effect-inspector.hbs`
- Modify: `styles/sw25.css` (inspector block)
- Test: `scripts/effects-configurator.test.mjs` (the suite that already source-scans the inspector — variables `inspector` and `inspectorTemplate`)

**Interfaces:**
- Consumes: existing `buildSw25EffectInspection` context fields — `canonicalName`, `name`, `stateLabel`, `changesSummary`, `consequence`, `condition`, `durationLabel`, `remainingDurationLabel`, `anchorLabel`, `timeCounter`-related `canEditDuration`, `canRemove` (all already produced; NO context-shape changes).
- Produces: the template contract later tasks rely on — header element carries `data-inspector-name` + `data-inspector-state`; sections keep `sw25-effect-inspector-section` class; footer buttons unchanged.

- [x] **Step 1: Write the failing tests (source-scan, effects-visibility suite)**

Extend the existing inspector block (where `inspectorTemplate` assertions live today) with:

```js
// Game-info-only view (2026-12-21 redesign): the inspector renders the
// canonical name + state pill, summary, condition, duration and actions —
// and NOTHING internal.
for (const banned of ["Canonical Name", "Provenance", "Priority", "Origin (document)", "Caster", "Transfer", "Phase", "needs review", "visible only to the GM"]) {
  assert.ok(!inspectorTemplate.includes(banned), `the template never shows ${banned}`);
}
for (const kept of ["data-inspector-name", "data-inspector-state", "changesSummary", "remainingDurationLabel", "durationLabel", "anchorLabel", "data-inspector-duration-save", "data-inspector-remove", "data-inspector-close"]) {
  assert.ok(inspectorTemplate.includes(kept), `the template keeps ${kept}`);
}
assert.ok(inspectorTemplate.includes("{{effect.canonicalName}}"), "the header shows the canonical name");
```

Also update any existing assertion that pinned the OLD structure (e.g. `{{#if canRemove}}` stays, but any `Provenance`/banner expectations must be inverted).

- [x] **Step 2: Run the suite to verify it fails**

Run: `node scripts/effects-configurator.test.mjs`
Expected: FAIL — the template still contains the banned sections.

- [x] **Step 3: Rewrite `templates/apps/effect-inspector.hbs`**

Body order: header (h-element with `{{effect.canonicalName}}` falling back to `{{effect.name}}`, wrapped in `data-inspector-name`; `<span class="sw25-effect-inspector-state" data-inspector-state>{{effect.stateLabel}}</span>` beside it) → summary section (`{{effect.changesSummary}}` + `{{#if effect.consequence}}`) → condition section (existing `{{#if effect.condition}}` block, kept) → duration section (one `<dl>`: Duration `{{effect.durationLabel}}`; `{{#if effect.remainingDuration}}` Remaining `{{effect.remainingDurationLabel}}`; `{{#if effect.anchorLabel}}` Expires `{{effect.anchorLabel}}`) → the UNCHANGED Non-Combat Time Counter block (`{{#if timeCounter}}` … existing form markup) → footer (existing Remove/Close markup). Delete: both banner paragraphs, Identity section, Values & Duration dl, Changes table (and its empty-state heading), Provenance & State, Anchor, Review Findings.

- [x] **Step 4: Add the pill styles to the inspector block in `styles/sw25.css`**

`.sw25-effect-inspector-state`: inline-flex pill right of the name (border-radius, small caps, muted background; a `disabled`/inactive variant via `[data-state="suspended"]`-style hook is NOT required — label text only). Adjust the header to flex so the pill sits at the name's right; touch nothing else in the stylesheet.

- [x] **Step 5: Run the suite to verify it passes**

Run: `node scripts/effects-configurator.test.mjs` then `node scripts/production-dialog-registration.test.mjs`
Expected: both PASS.

- [x] **Step 6: Commit**

```powershell
git -C "D:\Foundry Assets\modules\sw25-taka" add templates/apps/effect-inspector.hbs styles/sw25.css scripts/effects-configurator.test.mjs
git -C "D:\Foundry Assets\modules\sw25-taka" commit -m "refactor: effect inspector shows game information only"
```

### Task 2: Console warn replaces maintenance banners

**Files:**
- Modify: `module/apps/effect-inspector.mjs`
- Test: `scripts/effects-configurator.test.mjs` (same `inspector` source-scan variable)

**Interfaces:**
- Consumes: context fields `effect.needsReview`, `effect.reviewDetails`, `effect.futureVersion` (already produced by `buildSw25EffectInspection`).
- Produces: `console.warn` in `_prepareContext` (single call, prefix `Sword World 2.5 | Effect inspector:`, includes the effect name, the future-version flag, and `reviewDetails` joined); no template/UI output.

- [x] **Step 1: Write the failing test (source-scan)**

```js
assert.match(inspector, /needsReview/, "the application detects review findings");
assert.match(inspector, /console\.warn\(/, "review findings surface through the console, not the window");
assert.match(inspector, /reviewDetails/, "the warn carries the stored findings");
```

- [x] **Step 2: Run the suite to verify it fails**

Run: `node scripts/effects-configurator.test.mjs`
Expected: FAIL with "the application detects review findings" (no `needsReview` reference exists in the app yet).

- [x] **Step 3: Implement in `_prepareContext` (effect-inspector.mjs)**

After `buildSw25EffectInspection(...)` returns, capture it once into a local `description`; if `description.needsReview === true`, `console.warn("Sword World 2.5 | Effect inspector: this effect needs GM review", { name: description.name, futureVersion: description.futureVersion, details: description.reviewDetails })` and pass the SAME description through as `effect` (no second build).

- [x] **Step 4: Run the suite to verify it passes**

Run: `node scripts/effects-configurator.test.mjs`
Expected: PASS.

- [x] **Step 5: Commit**

```powershell
git -C "D:\Foundry Assets\modules\sw25-taka" add module/apps/effect-inspector.mjs scripts/effects-configurator.test.mjs
git -C "D:\Foundry Assets\modules\sw25-taka" commit -m "refactor: inspector reports review findings through the console"
```

### Task 3: Full check + integration

**Files:**
- Test: none new (full chain only)

**Interfaces:**
- Consumes: Tasks 1–2 commits.
- Produces: a green branch ready for live validation.

- [x] **Step 1: Run the full validation chain**

Run: `npm --prefix "D:\Foundry Assets\modules\sw25-taka" run check`
Expected: EXIT CODE 0 (no new suite file was added, so `package.json` stays untouched).

- [x] **Step 2: Commit (only if anything is unstaged) / report state**

Nothing to commit when Tasks 1–2 captured everything; verify `git status --short` is clean and report readiness for live validation.

### Task 4: Live CDP validation + report

**Files:**
- Create: `D:\Foundry Assets\temp\sw25-cdp\insv-*.js` (scenarios) and `D:\Foundry Assets\reports\sw25-taka\2026-12-21-inspector-game-info-live.md`

**Interfaces:**
- Consumes: the deployed working tree (copy excluding `.git` to `Data\systems\sw25-taka\`), world `kkk`, helpers `temp/sw25-cdp/cdp-run.mjs`, `login.js`.

- [x] **Step 1: Deploy + launch + login** (standard AGENTS.md procedure; verify `/game` → 200).

- [x] **Step 2: GM scenario** — open a test actor's effect inspector: header shows canonical name + state pill; summary/condition/duration present; NO Provenance/Changes-table/banners; Remove + confirm still removes; duration edit still saves. Record PASS/FAIL.

- [x] **Step 3: Player scenario** — same inspector opened by a player session (or as owner): identical game-info view; Remove button absent for non-GM; duration gating per ownership. Record PASS/FAIL.

- [x] **Step 4: Anchored + anomalous checks** — an anchored effect shows the anchor phrase in the duration line; an effect with review findings logs the console warn and still renders. Record PASS/FAIL.

- [x] **Step 5: Cleanup + report** — restore the actor to baseline via `removeSw25Effect`, close windows, stop Foundry, write the report to `reports/sw25-taka/`.
