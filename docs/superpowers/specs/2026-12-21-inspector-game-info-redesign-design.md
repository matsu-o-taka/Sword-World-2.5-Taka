# Effect Inspector: game-info-only view — short design (approved 2026-12-21)

## Why

The effect inspector (opened from the Effects tab of any actor sheet) currently renders one identical view for GM and player, full of system internals: Identity labels (Family, Rank, Canonical Name, Effect Type, Document Name), a Changes table (Key/Target/Type/Value/Phase/Priority), Provenance & State (Temporary, Transfer, Origin, Caster with raw UUIDs), an Anchor section, maintenance banners ("gmOnly", "needs review") and Review Findings. The GM is not a Foundry technician: the system must show game information and nothing else. Data anomalies are not surfaced as UI maintenance work.

## Decision (user-approved)

Single simplified view for EVERYONE (option A, strict form): internal data leaves the UI entirely; it stays in the document and remains console-inspectable. No GM-only technical toggle.

## What the redesigned inspector shows

1. Header: the canonical name (family + rank, e.g. "Sleep 2 (III)" shape) with a **state pill** at its right (the `stateLabel`: Active/Suspended…).
2. Effect summary: the signed game-phrase line ("Defense +2 · All Skill Checks −1") plus the action consequence when present.
3. Applied condition (when present).
4. Duration: the human duration line (`durationLabel`), the remaining counter when one exists (`remainingDurationLabel`), and the anchor phrase (`anchorLabel`) when the effect is anchored — no regime/edge/ID fields.
5. Non-combat time counter editor (existing form and permission gating unchanged).
6. Footer: Remove (GM only) · Close (unchanged).

## What leaves the UI (data stays in the document)

- Identity section as labeled fields (Family, Rank, Canonical Name, Effect Type, Document Name).
- The Changes table (summary already says it in game language).
- Provenance & State except State (which becomes the pill): Temporary, Transfer, Origin (document/resolved), Caster (document/resolved).
- The technical Anchor section (regime/edge/combatantId/tokenId/availability).
- Banners: "gmOnly" explanation and "needs review"/future-version; the Review Findings list.
- Success Value, Initial Duration, Duration Mode/Scale as labeled fields.

## Failure/anomaly policy (my call, accepted)

If an effect carries review findings, the inspector logs ONE `console.warn` with the details and renders the effect as stored. The data policy does not change (never silently corrected — intact, never repaired in place); only the surface changes: the console, not the game window. The Effects tab keeps its existing GM-side "N effect(s) need review — run Repair Data" notice and repair flow, so the repair entry point survives.

## Non-goals / anti-goals

- No UUIDs, phases, priorities, internal field names or maintenance banners in this UI.
- No new write paths: removal and duration editing keep delegating to EffectService (DEC-36).
- No changes to `describeSw25Effect`/`buildSw25EffectInspection` data shape: the template simply stops rendering the internal fields; the Effects tab rows keep consuming the same description.
- No changes to the Effects tab list (already game-info oriented from the E51 work).
