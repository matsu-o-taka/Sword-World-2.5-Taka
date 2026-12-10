# Healing UI and Targeting Corrections — Implementation Plan

**Date:** 2026-11-25
**Spec:** `docs/superpowers/specs/2026-11-25-healing-ui-and-targeting-design.md` (approved by the user).
**Source:** follow-ups from the T5.7 P1 final review (`reports/instant-x-immortal-image-resolution-report.md`).

## Rulings (ledger)

- **No worktree, no commits, no pushes, no deploys.** User constraint; overrides the plan-skill's commit cadence. Progress is tracked in the ledger only.
- **Ledger:** `D:\Foundry Assets\temp\sw25-sdd\2026-11-25-healing-ui-targeting\progress.md` — create in Task 0, update after every task.
- **Parallel session files are untouchable:** `module/importer/sw25-importer.mjs`, `scripts/class-feature-import.test.mjs`. Their suite may be transiently RED mid-TDD; document, do not fix.
- **Test commands** (PowerShell, from `modules/sw25-taka`): `node scripts/<suite>.test.mjs`; check `$LASTEXITCODE`.
- TDD: every task is RED → GREEN. Never proceed on a failing suite you own.

## Verification commands

```
node scripts/spell-healing.test.mjs
node scripts/recovery-items.test.mjs
node scripts/spell-cast.test.mjs
npm run check
```

---

## Task 0 — Ledger

Create `D:\Foundry Assets\temp\sw25-sdd\2026-11-25-healing-ui-targeting\progress.md` with: the four rulings above, the task checklist (Tasks 1–9), and a "Files changed" section to fill as tasks land.

---

## Task 1 — Overhealing clamp in `applySpellHealing` (character branch)

**File:** `module/rules/spell-healing.mjs` (L102) — current:
```js
const next = maximum > 0 ? Math.min(maximum, current + healing) : current + healing;
```

**RED** — append to `scripts/spell-healing.test.mjs` after section 4 (reuses its harness: `actors`, `chatCreations`):
```js
// ── 4b. Overhealing: HP above the effective maximum is never reduced ───────
{
  const updates = [];
  const overMax = {
    id: "over-max-1", name: "Over Max", type: "character", uuid: "Actor.over-max-1",
    isOwner: true, items: [],
    system: { hp: { value: 55, max: 44 }, sw25EffectMods: {} },
    async update(patch) { updates.push(patch); }
  };
  actors.push(overMax);
  const result = await applySpellHealing({ actor: overMax, amount: 12 });
  assert.equal(result.recovered, 0, "healing at or above the effective maximum recovers nothing");
  assert.deepEqual(updates.at(-1), { "system.hp.value": 55 }, "current HP above the effective maximum is never reduced");
}
```
Run suite → new asserts fail (old code writes 44 / reports −11).

**GREEN** — spell-healing.mjs L102:
```js
const next = maximum > 0 ? Math.max(current, Math.min(maximum, current + healing)) : current + healing;
```
Suite exits 0 (§4 clamp 10/20 +12 → 20 still passes). Monster branch untouched.

---

## Task 2 — Recovery harness + overhealing clamp in `applyRecovery`

**Files:** `scripts/recovery-items.test.mjs`, `module/rules/recovery-items.mjs` (L63).

**2a (harness, GREEN immediately).** The suite currently imports only `recoveryPowerResult`/`recoveryPowerTableHTML` and mocks `foundry.utils.escapeHTML`. Extend the top of the file with:

```js
const chatCreations = [];
const notifications = [];
const hookHandlers = {};
let chatActionHandlers = {};
globalThis.ChatMessage = {
  getSpeaker({ actor } = {}) { return { actor }; },
  async create(data) { chatCreations.push(data); return { id: `create-${chatCreations.length}` }; }
};
globalThis.ui = { notifications: { warn: m => notifications.push(["warn", m]), info: m => notifications.push(["info", m]) } };
globalThis.Hooks = { on: (name, fn) => { (hookHandlers[name] ??= []).push(fn); } };
globalThis.$ = html => ({ find: selector => ({ on: (_event, fn) => { chatActionHandlers[selector] = fn; } }) });
const actors = [];
globalThis.canvas = { tokens: { controlled: [] } };
globalThis.game = {
  user: { isGM: true, id: "gm", character: null },
  actors // iterable for initializeRecoveryItems' magic-herb sweep
};
function characterOf(id, name, hpValue, hpMax) {
  return {
    id, name, type: "character", isOwner: true, items: [],
    system: { hp: { value: hpValue, max: hpMax }, mp: { value: 0, max: 0 }, sw25EffectMods: {} },
    updates: [],
    async update(patch) {
      this.updates.push(patch);
      if (patch["system.hp.value"] !== undefined) this.system.hp.value = patch["system.hp.value"];
      if (patch["system.mp.value"] !== undefined) this.system.mp.value = patch["system.mp.value"];
    }
  };
}
const { recoveryPowerResult, recoveryPowerTableHTML, initializeRecoveryItems } =
  await import("../module/rules/recovery-items.mjs");
initializeRecoveryItems();
async function clickChatAction(selector, button) {
  const handler = chatActionHandlers[selector];
  assert.ok(handler, `chat action handler registered for ${selector}`);
  await handler({ currentTarget: button, preventDefault() {} });
}
```
Keep the existing assertions untouched below. Add the baseline (passes against current code):
```js
// ── Apply recovery: normal clamp to the effective maximum ──────────────────
{
  chatCreations.length = 0;
  const ally = characterOf("ally-1", "Ally", 10, 20);
  actors.push(ally);
  game.user.character = ally;
  await clickChatAction("[data-sw25-chat-action='apply-recovery']", { dataset: { resource: "hp", amount: "12" } });
  assert.equal(ally.system.hp.value, 20, "recovery stops at the effective maximum");
  assert.ok(chatCreations.at(-1).content.includes("10 HP"), "the card reports the real recovery");
}
```
Note: `initializeRecoveryItems` runs its GM magic-herb sweep over `game.actors` (empty) and registers `createItem`/`renderChatMessageHTML` hooks on the mock — harmless. The apply-recovery handler is captured via the `$` stub from `Hooks.on("renderChatMessageHTML", ...)`.

**2b (RED).** Append:
```js
// ── Overhealing: HP above the effective maximum is never reduced ───────────
{
  chatCreations.length = 0;
  const overMax = characterOf("over-max-1", "Over Max", 55, 44);
  actors.push(overMax);
  game.user.character = overMax;
  await clickChatAction("[data-sw25-chat-action='apply-recovery']", { dataset: { resource: "hp", amount: "12" } });
  assert.equal(overMax.system.hp.value, 55, "current HP above the effective maximum is never reduced");
  assert.ok(chatCreations.at(-1).content.includes("0 HP"), "the card reports the real (zero) recovery");
}
```
Run → fails (old code writes 44). **GREEN** — recovery-items.mjs L63:
```js
const next = maximum > 0 ? Math.max(current, Math.min(maximum, current + amount)) : current + amount;
```
Run → exit 0.

---

## Task 3 — Healing card markup (`spell-healing.mjs`) adopts the damage-card vocabulary

**Reference structure** (`module/rules/spell-damage.mjs` L190/L207–217, CSS `styles/sw25.css` L2581–2683):
`.sw25-chat-card sw25-damage-card sw25-spell-damage` → `h3` → `.sw25-damage-roll-sequence` of `.sw25-damage-roll-step` (`sw25-damage-roll-kind` / `-roll` / `sw25-damage-arrow` / `sw25-damage-table-value`) → `.sw25-damage-stat sw25-damage-result` with `data-target` → `.sw25-damage-stat-summary sw25-damage-result-summary` (`sw25-damage-result-label/value/hint`) → `.sw25-damage-stat-detail` (`id`, `display:none`) with `ul.sw25-roll-breakdown` → `.sw25-damage-actions` wrapper for the apply button. Ids: spell-damage uses `` const spellDamageCardId = () => `spell-damage-card-${foundry.utils.randomID()}` `` (L176) — copy the pattern.

**Prerequisite:** add `randomID` to the test mocks' `foundry.utils` (spell-healing.test.mjs; check spell-cast.test.mjs and add if missing):
```js
randomID: () => `id${Math.random().toString(36).slice(2, 12)}`
```

**RED** — in `scripts/spell-healing.test.mjs`:
1. Update §1's card asserts to the new structure (roll card):
   - `card.includes("sw25-damage-card")`, `card.includes("sw25-damage-roll-step")`,
   - `card.includes('data-target="')` + matching `id="` detail with `display:none`,
   - `card.includes("Final healing:</strong> 18 HP")`,
   - `card.includes('<div class="sw25-damage-actions">')` wrapping the button,
   - keep `data-healing="18"` and `data-actor-id="Actor.ally-1"` asserts (transport unchanged).
2. Update §4's content assert: `chatCreations.at(-1).content.includes('<span class="sw25-damage-result-value">10 HP</span>')`.
3. New section: overheal result card reports `0 HP` in `.sw25-damage-result-value` and "HP after" row `55/44`.
4. Check §5 (monster card) and any Casting-SV asserts (§6/§7) and update them onto the new markup without weakening them.

**GREEN** — rewrite in `module/rules/spell-healing.mjs`:
- Add helper: `const spellHealingCardId = () => `spell-healing-card-${foundry.utils.randomID()}`;`
- **Roll card** (`rollSpellPowerTableHealing`, L80–83): build `rollSteps`/`chainRows` exactly like spell-damage L207–212 (kinds "Power Table" / "Critical roll N"; breakdown label "Accumulated table recovery"), then:
```js
const detailId = spellHealingCardId();
const totalId = `${detailId}-total`;
const svRow = successValue === null ? "" : `<li><strong>Casting SV:</strong> ${Number(successValue)}</li>`;
const targetRow = targetActor ? `<li class="sw25-spell-healing-target"><strong>Target:</strong> ${escape(targetActor.name)}</li>` : "";
// flavor:
`<div class="sw25-chat-card sw25-damage-card sw25-spell-healing"><h3>${escape(spell.name)} Healing</h3><div class="sw25-damage-roll-sequence">${rollSteps}</div><div class="sw25-damage-stat sw25-damage-result" data-target="${totalId}"><div class="sw25-damage-stat-summary sw25-damage-result-summary" role="button" tabindex="0"><span class="sw25-damage-result-label">Healing</span><span class="sw25-damage-result-value">${total}</span><span class="sw25-damage-result-hint">breakdown</span></div><div class="sw25-damage-stat-detail" id="${totalId}" style="display:none;"><ul class="sw25-roll-breakdown">${chainRows}<li><strong>Magic Power:</strong> +${magicPower}</li>${svRow}${targetRow}<li class="sw25-damage-breakdown-final"><strong>Final healing:</strong> ${total} HP</li></ul></div></div><div class="sw25-damage-actions">${healingApplicationButton(total, targetActorUuid)}</div></div>`
```
- **Character result card** (`applySpellHealing` L105–107): `.sw25-chat-card sw25-damage-card sw25-spell-healing-result`, summary label "Recovered", value `${recovered} HP`, detail rows: Applied healing `${healing}`, Effective maximum (`maximum` or "—"), HP after `${next}${maximum > 0 ? `/${maximum}` : ""}`, final `Recovered: ${recovered} HP`, with `data-target`/`id` pair from `spellHealingCardId()`.
- **Monster result card** (L118–120): same vocabulary; label "Recovered", value `${healing} HP`, rows: Applied healing, Section `${sectionLabel(...)}`, final Recovered.
- **Fumble card** (L69–72): add `sw25-damage-card` to the div and `class="sw25-damage-failure-note"` on the `<p>No HP is recovered.</p>` (mirrors spell-damage L190; `criticalFailureHTML()` stays).

**Class sweep (record in ledger):** every `sw25-*` class now emitted must have a CSS rule or be an established marker (`sw25-spell-healing`, `sw25-spell-healing-result`, `sw25-spell-healing-target` — grep `styles/sw25.css`; if `sw25-spell-healing-target` had a rule for the old `<p>`, keep the class on the `<li>` so the rule still applies or remove the rule if it p-specifically breaks).

---

## Task 4 — Recovery cards markup (`recovery-items.mjs`)

**RED** — `scripts/recovery-items.test.mjs`: drive `rollRecoveryItem` (handler under `"[data-sw25-chat-action='roll-recovery-item']"`; needs `game.actors.get` → extend the `game` mock with `actors: { get: id => actors.find(a => a.id === id) }` AND keep iterability — use an array-like with a `get` method, or set `game.actors = Object.assign(actors.slice(), { get: id => actors.find(a => a.id === id) })`). Script a 2d6 roll via a `Roll` mock (copy the `MockRoll` + `rollQueue` pattern from spell-healing.test.mjs; recovery roll is `new Roll("2d6").evaluate()` then `roll.toMessage({ flavor })` — capture flavors). Assert on the roll card: `sw25-damage-card`, `sw25-damage-result-value` containing the total, breakdown rows "Power roll" / "Additional recovery" / final, and the Add button inside `.sw25-damage-actions` with its `data-resource`/`data-amount` preserved. Assert on the apply card (extend Task 2's baseline): `sw25-damage-card`, result-value `${recovered} HP`.

**GREEN** — `module/rules/recovery-items.mjs`:
- Helper: `const recoveryCardId = () => `recovery-card-${foundry.utils.randomID()}`;`
- **Roll result card** (`rollRecoveryItem` L87–90): `.sw25-chat-card sw25-damage-card sw25-recovery-result` → h3 item name → `.sw25-damage-stat` summary (label "Total", value `${resolved.total} ${resource.toUpperCase()}`, hint breakdown) → detail `ul.sw25-roll-breakdown`: `Power roll: ${Number(roll.total)} → ${resolved.tableResult}`, `${resolved.additional ? `<li><strong>Additional recovery:</strong> +${resolved.additional}</li>` : ""}`, final `<li class="sw25-damage-breakdown-final"><strong>Total: ${resolved.total} ${resource.toUpperCase()}</strong></li>` → `<div class="sw25-damage-actions">` wrapping the existing Add button (attrs unchanged).
- **Apply card** (`applyRecovery` L66–69): `.sw25-chat-card sw25-damage-card sw25-recovery-result` → h3 `${escape(actor.name)} Recovers` → `.sw25-damage-stat` (label "Recovered", value `${recovered} ${resource.toUpperCase()}`) → detail rows: Applied `${amount}`, Effective maximum (`maximum > 0 ? maximum : "—"`), After `${next}${maximum > 0 ? `/${maximum}` : ""}`, final Recovered.
- Keep the fumble card (L79–83) as-is except adding `sw25-damage-card` to its div and `sw25-damage-failure-note` on its `<p>No HP or MP is recovered.</p>`.
- `.sw25-recovery-power-table` (item-sheet tooltip, CSS L2340) is untouched.

---

## Task 5 — CSS completion (`styles/sw25.css`)

Insert beside `.sw25-spell-card .sw25-spell-damage-action` (L2800):
```css
.sw25-spell-card .sw25-spell-healing-action { margin: 8px 0 0; }
.sw25-spell-card .sw25-spell-healing-note {
  margin: 8px 0 0;
  text-align: center;
  font-size: 0.9em;
}
```
(The cast card's healing action/note at `spell-cast.mjs` L1493 currently have no rules; these mirror the damage action and mp note.) Then run the class sweep from Task 3 over BOTH modules and record the verdict in the ledger. No unit test — validated live in Task 8 and by `npm run check`.

---

## Task 6 — Single-target spell targeting (`spell-cast.mjs`)

**Behavior:** `spell.system.target` decides. Single-creature labels (`"character"`, `"character-x"`, `"entire-character"`, `"object"`, `"touch"`) with **2+** selected tokens open a pick dialog; **cancel aborts before the MP cost** (`{ cast:false, cancelled:true, mpSpent:0 }`); without a usable dialog UI the fallback is first-selected + warning (the exactly-one invariant never depends on the UI). `target: "caster"` always resolves `[actor]`. Untouched: `"spell"` (Dispel), area objects, Double Stomp, Regeneration, the resistance engine, `target: null` spells (legacy all-tokens behavior).

**Implementation** (`module/rules/spell-cast.mjs`):

1. After `defaultAskOptional` (L451), before `DEFAULT_DIALOGS` (L453), add:
```js
// Target labels that name exactly ONE creature/object (spell-data.mjs
// parseSpellTarget). A selection of several tokens is never silently widened
// to all of them: the caster declares which one is meant.
const SINGLE_CREATURE_TARGETS = new Set(["character", "character-x", "entire-character", "object", "touch"]);

// Default single-target pick (DialogV2.wait per the official v14 docs:
// resolves to the button's callback return value, or null when dismissed —
// foundry-api-docs official-v14 DialogV2, `wait`; callback reads
// `button.form.elements.<name>.value`, per the documented example).
async function defaultSelectSingleTarget({ spell, candidates }) {
  const DialogV2 = foundry?.applications?.api?.DialogV2;
  if (typeof DialogV2?.wait !== "function") {
    ui.notifications.warn(`${spell.name} targets one character; the first selected token is used.`);
    return candidates[0];
  }
  const options = candidates.map((actor, index) =>
    `<label class="checkbox"><input type="radio" name="target" value="${index}"${index === 0 ? " checked" : ""}> ${escape(actor.name)}</label>`
  ).join("");
  const chosen = await DialogV2.wait({
    window: { title: `${spell.name} — Choose one target` },
    modal: true,
    content: `<p><strong>${escape(spell.name)}</strong> affects one character, but several tokens are selected. Choose which one it targets.</p><form><div class="form-group form-fields">${options}</div></form>`,
    buttons: [
      { action: "choose", label: "Cast", default: true, callback: (_event, button) => button.form.elements.target.value },
      { action: "cancel", label: "Cancel" }
    ]
  });
  if (typeof chosen !== "string") return null; // dismissed (null) or "cancel"
  return candidates[Number(chosen)] ?? null;
}

// Pre-cost target declaration for the flows: null targets means "no opinion,
// use the existing resolution"; cancelled aborts the cast with no side effects.
async function declareSingleTarget({ actor, spell, dialogs }) {
  if (isDoubleStomp(spell) || regenerationSpellData(spell)) return { targets: null };
  const target = spell?.system?.target;
  if (target === "caster") return { targets: [actor] };
  if (typeof target !== "string" || !SINGLE_CREATURE_TARGETS.has(target)) return { targets: null };
  const selected = castTargetsFromTokens();
  if (selected.length <= 1) return { targets: null };
  const selectSingleTarget = dialogs.selectSingleTarget || DEFAULT_DIALOGS.selectSingleTarget;
  const chosen = await selectSingleTarget({ spell, candidates: selected });
  if (!chosen) return { cancelled: true };
  return { targets: [chosen] };
}
```
2. `DEFAULT_DIALOGS` (L453): `selectSingleTarget: defaultSelectSingleTarget`.
3. `castSpellTargetList` (L1759): add `declaredTargets = null` param; return it right after the Double Stomp / Regeneration branches:
```js
function castSpellTargetList({ actor, spell, prepared, declaredTargets = null }) {
  if (isDoubleStomp(spell)) return prepared.doubleStompTargets;
  if (regenerationSpellData(spell)) return [prepared.regenerationTarget];
  if (Array.isArray(declaredTargets)) return declaredTargets;
  const targets = castTargetsFromTokens();
  if (targets.length) return targets;
  const resistanceType = getSpellResistance(spell);
  return resistanceType === "cant" || resistanceType === null ? [actor] : [];
}
```
4. **Major flow** (`castSpellAsMajor`): after the Dispel block (L1609), before `(3) MP deduction` (L1613), insert:
```js
// (2c) A single-creature Target declares its ONE target BEFORE the MP cost
// (the Dispel Magic declaration-before-cost convention): cancelling the
// pick aborts the cast with no side effects. Self-targeted spells always
// resolve onto the caster, ignoring any token selection.
const declaration = await declareSingleTarget({ actor, spell, dialogs });
if (declaration.cancelled) return { cast: false, cancelled: true, mpSpent: 0 };
```
and change L1631 to `targets = targets ?? castSpellTargetList({ actor, spell, prepared, declaredTargets: declaration.targets });`
5. **No-check flows** (`castSpellWithoutCheck`): between the `prepared.blocked` check (L1720) and `deductCastMP` (L1721) insert the same declaration (comment: declaration precedes the cost, so a cancel returns `mpSpent: 0` — unlike the Dispel declaration later in this flow, which postdates the historical cost order), and pass `declaredTargets: declaration.targets` at L1724.

**Tests** (`scripts/spell-cast.test.mjs`):

- **Fixture conversions (behavior-preserving):** cases that cast a single-creature-target spell at 2+ targets (8, 9, 10b, 10c, 11 — spells `frostWave`, `fortitudeWave` (spreads `frostWave.system`), `venomMark`, and whichever the failing cases use) become legitimate multi-target spells: `target: { type: "area", areaCount: 1, radius: 3, selection: "all", maxTargets: null }` + metadata target line `Target: 1 area (3m radius)/All`. Run the suite and convert exactly the failing cases; do not weaken any resistance-coverage assert. `target: null` fixtures stay as-is.
- **New section "Single-target declaration"** (after case 19 or at file end, following its conventions; `gameTargets`, `dialogV2Answers`, `dialogV2Calls`, `uiMessages` are harness globals):
  a. *Pick dialog:* single-creature spell, `gameTargets = [{ actor: tA }, { actor: tB }]`, `dialogs: { ...dialogs, selectSingleTarget: async ({ candidates }) => candidates[1] }` → `result.cast === true`, `result.targetResults` length 1, the resolved target is `tB`, `dialogV2Calls` count unchanged (stub short-circuits the default).
  b. *Cancel:* stub returns `null` → `{ cast:false, cancelled:true, mpSpent:0 }`; `caster.system.mp.value` unchanged; no new cast card.
  c. *Default radio dialog:* no stub, `dialogV2Answers` empty (mock wait resolves `"passive"`) → cancelled; `dialogV2Calls` gained one entry whose `content` includes `type="radio"` and `name="target"`.
  d. *No-UI fallback:* `const backup = foundry.applications.api.DialogV2; foundry.applications.api.DialogV2 = undefined;` in `try { … } finally { foundry.applications.api.DialogV2 = backup; }` → cast proceeds with `gameTargets[0]`'s actor only + a `uiMessages` warn.
  e. *Self override:* new fixture `SPELL("self-probe", "Self Probe", { metadata: "Target: Self\nDuration: Instant/X\nResistance: Can't", target: "caster", duration: "Instant/X", resistance: "cant" })` with `gameTargets = [{ actor: enemy }]` → effect lands on `caster`, none on `enemy`, `targetResults[0].target` is the caster.
  f. *Exactly one selected:* no dialog, no stub call (count via a stub wrapper) → flows normally.

**RED first:** write conversions + new section, run (new section fails; converted cases stay green). **GREEN:** implement 1–5, run to exit 0.

---

## Task 7 — Full validation

1. `node scripts/spell-healing.test.mjs`, `node scripts/recovery-items.test.mjs`, `node scripts/spell-cast.test.mjs`, plus the other four task suites (`instant-x-immediate`, `spell-cast-connection`, `spell-drag-drop`, `spell-data` if touched) — all exit 0.
2. `npm run check` — exit 0. The parallel session's suite (`class-feature-import.test.mjs`) is reported separately if RED (documented, not ours).
3. Ledger update: files changed, tests, results.

## Task 8 — Live Foundry v14 validation (world `kkk`)

Protocol per AGENTS.md / T5.7 precedent:
1. Backup `D:\Foundry Assets\FoundryPortable\Data\systems\sw25-taka` → `temp/sw25-live-backup-2026-11-25-healing/`; copy the changed files in (temporary sync).
2. Launch Foundry (`--remote-debugging-port=9222 --world=kkk`), wait, verify `/game` 200, login as Gamemaster via `temp/sw25-cdp/login.js`.
3. CDP scenarios (`temp/sw25-cdp/cdp-run.mjs`, world `kkk`; clean fixtures in `finally` for BOTH actors; effects removed via `removeSw25Effect`):
   - Target two tokens, cast Immortal Image → pick dialog opens → pick one → exactly one target; healing roll card shows the new damage-card structure; breakdown toggles; Apply → new result card; HP changes correctly.
   - Cancel path: dialog Cancel → MP unchanged, no cards.
   - Overheal: set a character's HP above its effective max (`actor.update`), Apply healing → HP unchanged, card reports 0.
   - Self spell with an enemy token targeted → effect on the caster only.
   - Recovery card: if a recovery item exists in `kkk`, Roll Recovery → Add → new card markup; else record as a limitation.
4. Restore the deployment byte-for-byte (`git hash-object` comparison against the backup), stop Foundry, remove stale lock if needed.
5. Ledger: record every scenario result + screenshots if useful.

## Task 9 — Report + final review

1. Write `reports/healing-ui-and-targeting-corrections-report.md`: scope echo (the three corrections verbatim), changes per file, test matrix + results, live-validation evidence, limitations (no-UI fallback semantics; `target: null` spells keep legacy behavior; DialogV2 callback verified against official docs; parallel-session suite status), and the deferred-minor boundaries that were respected (no fellow/NPC pre-filtering, no Roll-Damage fallback work).
2. Fresh-context review subagent over the whole working tree diff; fix pass on its findings; record verdict in the report.
3. Ledger closed. No commits.
