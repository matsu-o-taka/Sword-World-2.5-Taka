# Immortal Image — Manual Healing Flow — Implementation Plan

**Date:** 2026-11-25
**Source of truth:** `docs/superpowers/specs/2026-11-25-immortal-image-healing-design.md` (approved), derived from `reports/instant-x-immediate-effect-coverage-audit.md` §5 P1 and *Abyss Breaker* p. 24.
**Scope:** Immortal Image only. No compendium data changes, no other spells, **no commits, pushes or deploys** (explicit user instruction; it overrides the skill's frequent-commit guidance).
**Working tree:** `modules/sw25-taka` clean at `7129bfd` before starting. Preserve every unrelated change.

---

## Verified facts this plan rests on

Verbatim printed entry (`temp/sw25-pdf-text/Sword_World_2_5_Abyss_Breaker.txt`, printed p. 24):

> **Immortal Image** — Cost MP14 · Tar. 1 Character · Range/Area 1(10m)/Target · Dur. Instant/10 seconds (1 r) · Res. N/A
> **Sum.** Heals Power 40 + Magic Power, +4 to Resistance checks.
> **Eff.** Gives the target an indomitable fighting spirit that will never break and heals the target. Heals the targets for Power 40 + Magic Power HP. In addition, the target gains +4 to Fortitude and Willpower Checks and Death Checks for the next 10 seconds (1 round). This spell also affects Undead, Construct, or Magitech.
> **Power** ③ ④ ⑤ ⑥ ⑦ ⑧ ⑨ ⑩ ⑪ ⑫ · **Crit Value**
> 40 · 4 5 6 7 9 10 11 11 12 13 · None
> 70 · 5 9 10 12 14 16 17 18 19 19 · None
>
> **Enhanc. 1** — Increase the healing effect to "Power 70 + Magic Power". **Enhanc. 2** — Change the Spell to "Cost: MP7" and "Range/Area: 2 (50m)/Target".

Consequences:

- "Power 40" is the **table row label**; the stored pack `powerTable` (`3:4 … 12:13`) is exactly that row. Healing total = rolled table value + Magic Power. "Power 70" is the Enhancement 1 branch and stays manual.
- Crit Value is **None** → no critical chain; a natural 2d6 double 1 follows the system's established Power Table fumble convention (`recovery-items.mjs`): **no HP recovered**.
- Resistance N/A → every target is affected; a no-target cast falls back to the caster (`spell-cast.mjs` L1746), so immediate components always exist.
- Pack data (read-only scan): `hasPowerTable: true`, `critical: 0`, `resistance: null`, `powerTable` matches p. 24. No data changes needed.
- `postCastCard` (L1475) renders the damage block because `hasPowerTable` is true → the healing block must replace it.
- Precedents: `recovery-items.mjs` (healing card, fumble wording, clamp to `sw25EffectiveResourceMaximum`), `damage-application.mjs` (button transport, target-selection dialog, GM socket relay, monster section HP + section dialog).

---

## Test-first rhythm (every task)

For each task: **write/extend the test → run it and see it fail → implement → run it and see it pass.** Do not batch implementation ahead of a failing test.

Commands (from `modules/sw25-taka`):

```powershell
node scripts/instant-x-immediate.test.mjs
node scripts/spell-cast.test.mjs
node scripts/spell-healing.test.mjs
node scripts/spell-cast-connection.test.mjs
npm run check
```

---

## Task 1 — Register the Immortal Image immediate handler

**Files:** `scripts/instant-x-immediate.test.mjs`, `module/rules/spell-cast.mjs`

**1a. Test (add before the final `console.log`):**

```js
// Immortal Image: the immediate component is a manual healing action. Casting
// never rolls or applies healing, and the component is never effect data.
{
  const components = await resolveCastImmediateComponents({
    spell: spell("Immortal Image", { hasPowerTable: true, resistance: null }),
    targetResults: [{ target, resisted: false }]
  });
  assert.equal(components.length, 1);
  assert.deepEqual(
    Object.fromEntries(Object.entries(components[0]).filter(([key]) => key !== "target")),
    { kind: "manual-healing", targetUuid: target.uuid, targetName: target.name }
  );
  assert.equal("changes" in components[0], false, "immediate data is not an ActiveEffect change");
}
```

**1b. Run** → fails (no handler → `[]`).

**1c. Implement** in `module/rules/spell-cast.mjs`: extend the map (L1090-1101) and its header comment (L1080-1089):

```js
  ["immortal image", ({ target }) => ({
    kind: "manual-healing",
    targetUuid: target.uuid,
    targetName: target.name
  })]
```

The canonical key is the lowercased name; `Abyss Breaker` p. 24 is cited in the comment block. Do not touch the resolver or the persistent-effect path.

**1d. Run** → passes.

---

## Task 2 — Cast card: healing buttons replace the damage block

**Files:** `module/rules/spell-cast.mjs`, `scripts/spell-cast.test.mjs`

**2a. Test.** Add the fixture next to `chillingBreath` (≈L315). The harness's `SPELL()` defaults `className` to "Sorcerer" so `resolveCastingClass` resolves; the handler keys on the spell *name* and the card on the class's Magic Power — the class name is irrelevant to this behaviour test:

```js
const immortalImage = SPELL("immortal-image", "Immortal Image", {
  mpCost: 14,
  hasPowerTable: true,
  critical: 0,
  powerTable: { 3: 4, 4: 5, 5: 6, 6: 7, 7: 9, 8: 10, 9: 11, 10: 11, 11: 12, 12: 13 },
  target: "character",
  duration: "Instant / 10 seconds (1 round)",
  resistance: null
});
```

Add to section 19 (after the Healing Water case, ≈L1384):

```js
// Immortal Image: the healing action replaces the generic damage roll. The
// rider remains manual and casting rolls nothing.
{
  setCombat();
  combatState.started = true;
  caster.system.mp.value = 30;
  const healee = monsterOf("instant-x-immortal", "Wounded Ally", "1 (1)");
  gameTargets = [{ actor: healee }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: immortalImage, dialogs });
  assert.equal(result.cast, true);
  const card = lastCastCard();
  assert.ok(card.includes("Roll Healing"), "Immortal Image exposes a manual healing roll");
  assert.ok(card.includes(`data-target-id="${healee.uuid}"`), "the healing action targets the cast target");
  assert.ok(!card.includes("Roll Damage"), "the healing spell never offers a damage roll");
  assert.ok(!card.includes('data-sw25-chat-action="roll-spell-damage"'), "no damage button is rendered");
  assert.ok(card.includes("The +4 to Fortitude, Willpower, and Death Checks for 1 round is tracked manually."), "the rider is disclosed as manual");
  assert.equal(healee.effects.length, 1, "the persistent Instant/X component is still created");
  assert.equal(rollQueue.length, 0, "casting never rolls the healing automatically");

  caster.system.mp.value = 30;
  gameTargets = [];
  rollQueue = [[3, 5]];
  chatCreations.length = 0;
  const selfResult = await castSpellAsMajor({ actor: caster, spell: immortalImage, dialogs });
  assert.equal(selfResult.cast, true);
  assert.ok(lastCastCard().includes(`data-target-id="${caster.uuid}"`), "a no-target N/A cast resolves the healing on the caster");
}
```

**2b. Run** → fails (damage button still rendered).

**2c. Implement** in `module/rules/spell-cast.mjs`.

Add beside `rollDamageButton` (≈L1390):

```js
function rollHealingButton(actor, spell, castingClass, successValue, targetUuid) {
  return `<button type="button" data-sw25-chat-action="roll-spell-healing" data-actor-id="${escape(actor.id)}" data-item-id="${escape(spell.id)}" data-class-id="${escape(castingClass.id)}" data-target-id="${escape(targetUuid)}" data-success-value="${Number(successValue)}"><i class="fas fa-heart"></i> Roll Healing</button>`;
}
```

Replace the damage-only block (L1474-1480) with:

```js
  const healingComponents = immediateComponents.filter(component => component.kind === "manual-healing");
  const damageComponents = immediateComponents.filter(component => component.kind === "manual-damage");
  let actionBlock = "";
  if (healingComponents.length) {
    actionBlock = `<p class="sw25-spell-healing-action">${healingComponents.map(component => `${escape(component.targetName)}: ${rollHealingButton(actor, spell, castingClass, successValue, component.targetUuid)}`).join("<br>")}</p><p class="sw25-spell-healing-note"><em>The +4 to Fortitude, Willpower, and Death Checks for 1 round is tracked manually.</em></p>`;
  } else if (spell.system.hasPowerTable && !isNaturalPower(spell)) {
    actionBlock = `<p class="sw25-spell-damage-action">${damageComponents.length
      ? damageComponents.map(component => `${escape(component.targetName)}: ${rollDamageButton(actor, spell, castingClass, successValue, component.targetUuid)}`).join("<br>")
      : rollDamageButton(actor, spell, castingClass, successValue, targetResults.length === 1 ? targetResults[0].target?.uuid ?? "" : "")}</p>`;
  }
  lines.push(actionBlock);
```

Healing components take precedence; the damage path is byte-identical for every other spell.

**2d. Run** → passes. Also run `node scripts/instant-x-immediate.test.mjs` to confirm Task 1 still passes.

---

## Task 3 — New module `module/rules/spell-healing.mjs` and its unit tests

**Files:** `module/rules/spell-healing.mjs` (new), `scripts/spell-healing.test.mjs` (new)

### 3a. Test first — `scripts/spell-healing.test.mjs`

Mocks follow `scripts/attack-resolution.test.mjs` L32-104 (the project's established headless harness).

```js
// Immortal Image (Abyss Breaker p. 24) — manual healing flow unit tests.
// Covers the Power Table healing roll (table + Magic Power, fumble = no HP),
// the Apply button transport contract and the application rules (character
// clamped to the effective maximum, monster combat-section HP).
import assert from "node:assert/strict";

let rollQueue = [];
const chatCreations = [];
const chatFlavors = [];

class MockRoll {
  constructor(formula) { this.formula = formula; this.dice = []; this._total = 0; }
  async evaluate() {
    const script = rollQueue.shift();
    assert.ok(script, `No scripted roll for "${this.formula}"`);
    this.dice = script.map(results => ({ results: results.map(value => ({ result: value, active: true })) }));
    this._total = script.flat().reduce((a, b) => a + b, 0);
    return this;
  }
  get total() { return this._total; }
  async toMessage({ speaker, flavor } = {}) {
    chatFlavors.push({ via: "roll", speaker, flavor });
    return { id: `msg-${chatFlavors.length}` };
  }
}

globalThis.Roll = MockRoll;
globalThis.ChatMessage = {
  getSpeaker({ actor } = {}) { return { actor }; },
  async create(data) { chatCreations.push(data); return { id: `create-${chatCreations.length}` }; }
};
globalThis.foundry = {
  utils: {
    escapeHTML: value => String(value ?? ""),
    deepClone: value => structuredClone(value)
  }
};
const notifications = [];
globalThis.ui = {
  notifications: {
    warn: message => notifications.push(["warn", message]),
    info: message => notifications.push(["info", message]),
    error: message => notifications.push(["error", message])
  }
};
const settings = new Map();
globalThis.game = {
  settings: {
    get(scope, key) { return settings.get(`${scope}.${key}`); },
    set(scope, key, value) { settings.set(`${scope}.${key}`, structuredClone(value)); }
  },
  user: { isGM: true, id: "gm" },
  users: { get activeGM() { return { id: "gm" }; } },
  actors: [],
  socket: { emit() {}, on() {} }
};
const actors = [];
globalThis.game.actors = actors;
globalThis.fromUuid = async uuid => actors.find(actor => actor.uuid === uuid) ?? null;

const {
  applySpellHealing,
  healingApplicationButton,
  rollSpellPowerTableHealing
} = await import("../module/rules/spell-healing.mjs");

// ── Fixtures ──────────────────────────────────────────────────────────────
const spell = {
  id: "immortal-image",
  name: "Immortal Image",
  uuid: "Item.immortal-image",
  system: {
    hasPowerTable: true,
    critical: 0,
    powerTable: { 3: 4, 4: 5, 5: 6, 6: 7, 7: 9, 8: 10, 9: 11, 10: 11, 11: 12, 12: 13 }
  }
};
const castingClass = { id: "cls-abyssal", name: "Abyssal Magic", system: { level: 5 } };
const caster = {
  id: "caster-1",
  name: "Caster",
  system: {
    abilityBases: { mind: 12 },
    abilityAdjustments: {},
    sw25EffectMods: {}
  }
};
// Magic Power = class level 5 + Intelligence bonus floor(12 / 6) = 7.

// ── 1. Success: table value + Magic Power, transport contract, no fake SV ──
rollQueue = [[4, 5]];
const healed = await rollSpellPowerTableHealing({
  actor: caster,
  spell,
  castingClass,
  targetActorUuid: "Actor.ally-1"
});
assert.equal(healed.total, 18, "Power Table 9 → 11 plus Magic Power 7");
const card = chatFlavors.at(-1)?.flavor ?? "";
assert.ok(card.includes("Power Table:</strong> 9 → 11"), "the natural total and table value are shown separately");
assert.ok(card.includes("Magic Power:</strong> +7"), "the Magic Power is added once");
assert.ok(card.includes("Total: 18 HP"), "the healing total is the table value plus Magic Power");
assert.ok(card.includes('data-healing="18"'), "the Apply button carries the healing total");
assert.ok(card.includes('data-actor-id="Actor.ally-1"'), "the Apply button carries the cast target");
assert.ok(!card.includes("Casting SV"), "a roll outside a cast never fabricates a casting SV");

// ── 2. Fumble: no HP is recovered and no Apply button exists ───────────────
chatFlavors.length = 0;
rollQueue = [[1, 1]];
const fumbled = await rollSpellPowerTableHealing({ actor: caster, spell, castingClass });
assert.equal(fumbled, null);
const fumbleCard = chatFlavors.at(-1)?.flavor ?? "";
assert.ok(fumbleCard.includes("No HP is recovered"), "a natural 2d6 double 1 recovers nothing");
assert.ok(!fumbleCard.includes("apply-spell-healing"), "no healing can be applied after a fumble");

// ── 3. The authentic cast SV travels as a record only ──────────────────────
chatFlavors.length = 0;
rollQueue = [[6, 6]];
await rollSpellPowerTableHealing({ actor: caster, spell, castingClass, successValue: 15 });
assert.ok((chatFlavors.at(-1)?.flavor ?? "").includes("Casting SV:</strong> 15"), "the cast SV is preserved as a record");

// ── 4. Character: clamped to the effective maximum ─────────────────────────
{
  const updates = [];
  const ally = {
    id: "ally-1",
    name: "Ally",
    type: "character",
    uuid: "Actor.ally-1",
    isOwner: true,
    items: [],
    system: { hp: { value: 10, max: 20 }, sw25EffectMods: {} },
    async update(patch) { updates.push(patch); }
  };
  actors.push(ally);
  const result = await applySpellHealing({ actor: ally, amount: 12 });
  assert.equal(result.recovered, 10, "healing stops at the effective maximum");
  assert.deepEqual(updates.at(-1), { "system.hp.value": 20 });
  assert.ok(chatCreations.at(-1).content.includes("<strong>10 HP</strong> recovered"), "the result card reports the real recovery");
}

// ── 5. Monster: section HP receives the full amount ────────────────────────
{
  const updates = [];
  const monster = {
    id: "monster-1",
    name: "Troll",
    type: "monster",
    uuid: "Actor.monster-1",
    isOwner: true,
    system: { combatStyles: [{ id: "main", style: "Main", hp: { value: 5 } }, { id: "rear", style: "Rear", hp: { value: 9 } }] },
    async update(patch) {
      updates.push(patch);
      if (patch["system.combatStyles"]) this.system.combatStyles = patch["system.combatStyles"];
    }
  };
  actors.push(monster);
  const result = await applySpellHealing({ actor: monster, amount: 4, combatStyleId: "rear" });
  assert.equal(result.recovered, 4);
  assert.equal(monster.system.combatStyles[1].hp.value, 13, "the selected section is healed");
  assert.equal(monster.system.combatStyles[0].hp.value, 5, "other sections are untouched");
}

// ── 6. Actors without HP data are rejected ────────────────────────────────
await assert.rejects(
  () => applySpellHealing({ actor: { name: "Fellow", type: "fellow", system: {} }, amount: 5 }),
  /has no HP to recover/
);

// ── 7. Button transport ────────────────────────────────────────────────────
const button = healingApplicationButton(18, "Actor.ally-1");
assert.ok(button.includes('data-sw25-chat-action="apply-spell-healing"'));
assert.ok(button.includes('data-healing="18"'));
assert.ok(button.includes('data-actor-id="Actor.ally-1"'));
assert.ok(!healingApplicationButton(18).includes("data-actor-id"), "a target-less roll relies on the selection dialog");

console.log("Immortal Image healing tests passed.");
```

**3b. Run** → fails (module missing).

### 3c. Implement `module/rules/spell-healing.mjs`

```js
// Immortal Image (Abyss Breaker p. 24) — manual healing.
//
// The spell heals "Power 40 + Magic Power" HP: roll 2d6 on the spell's own
// Power Table (the printed Power 40 row), add the caster's Magic Power and
// apply the result to the cast target. The +4 to Fortitude, Willpower and
// Death Checks for 1 round, the Power 70 enhancement and the MP7 / 2 (50m)
// enhancement are NOT automated (tracked manually; see the resolution
// report).
//
// Rolling and applying healing remain explicit player actions: the immediate
// layer never applies anything at cast time. The application transport mirrors
// the damage flow (button-carried target, selection fallback, GM relay) so the
// two actions behave identically at the table.
import { numericCombatValue } from "../combat/damage-application.mjs";
import { resolvePowerTableResult } from "./power-table.mjs";
import { resolveCriticalDamageChain } from "./critical-damage.mjs";
import { characterResourceValue, updateCharacterResourceValue } from "./resources.mjs";
import { sw25EffectiveResourceMaximum } from "../effects/effective-values.mjs";
import { automaticFailureButton, criticalFailureHTML, isCriticalFailure, isPowerTableCritical, naturalDiceTotal } from "./critical-failure.mjs";
import { spellDamageMagicPower } from "./spell-damage.mjs";

const SOCKET = "system.sw25-taka";
const escape = value => foundry.utils.escapeHTML(String(value ?? ""));

function sectionLabel(style, index = 0) {
  return style?.sectionLabel || style?.style || `Section ${index + 1}`;
}

/**
 * Apply button for an already-rolled healing total. The target UUID travels
 * on the button (the cast card knows the cast target); without one,
 * `requestHealing` asks the user to select a recipient.
 * @param {number} total - Healing total in HP.
 * @param {string|null} [actorUuid] - Target Actor UUID.
 * @returns {string} Button HTML.
 */
export function healingApplicationButton(total, actorUuid = null) {
  const actorUuidAttr = actorUuid ? ` data-actor-id="${escape(actorUuid)}"` : "";
  return `<button type="button" class="sw25-apply-healing" data-sw25-chat-action="apply-spell-healing" data-healing="${Number(total) || 0}"${actorUuidAttr}><i class="fas fa-heart"></i> Apply Healing</button>`;
}

/**
 * Roll the spell's Power Table healing and post the result card. Shares the
 * damage machinery: natural 2d6 → fumble check → table lookup → Magic Power.
 * A natural double 1 recovers nothing (the established Power Table fumble
 * convention, recovery-items.mjs). Crit Value 0 never continues the chain.
 * @param {object} input
 * @param {Actor} input.actor - Caster.
 * @param {Item} input.spell - Spell with `system.powerTable`.
 * @param {Item} input.castingClass - Casting class (Magic Power).
 * @param {number|null} [input.successValue] - Authentic cast SV, record only.
 * @param {string|null} [input.targetActorUuid] - Cast target.
 * @returns {Promise<{total:number}|null>} The applied total, or null on fumble.
 */
export async function rollSpellPowerTableHealing({ actor, spell, castingClass, successValue = null, targetActorUuid = null }) {
  const magicPower = spellDamageMagicPower(actor, castingClass);
  const chain = await resolveCriticalDamageChain({
    rollDamage: () => new Roll("2d6").evaluate(),
    resolveRoll: roll => {
      const diceTotal = naturalDiceTotal(roll);
      if (isCriticalFailure(roll)) return { automaticFailure:true, diceTotal };
      const { result:tableValue } = resolvePowerTableResult(spell, diceTotal);
      return { diceTotal, tableValue, critical:isPowerTableCritical(roll, spell.system.critical) };
    }
  });
  const speaker = ChatMessage.getSpeaker({ actor });
  if (chain.automaticFailure) {
    const roll = chain.rolls.at(-1).roll;
    await roll.toMessage({
      speaker,
      flavor: `<div class="sw25-chat-card sw25-spell-healing"><h3>${escape(spell.name)} Healing</h3>${criticalFailureHTML()}<p>No HP is recovered.</p>${automaticFailureButton(actor)}</div>`
    });
    return null;
  }
  const total = Math.max(0, chain.accumulated + magicPower);
  const steps = chain.rolls.map(entry => `${entry.diceTotal} → ${entry.tableValue}`).join(" + ");
  const svLine = successValue === null ? "" : `<p><strong>Casting SV:</strong> ${Number(successValue)}</p>`;
  const targetActor = targetActorUuid ? await fromUuid(targetActorUuid).catch(() => null) : null;
  const targetLine = targetActor ? `<p class="sw25-spell-healing-target"><strong>Target:</strong> ${escape(targetActor.name)}</p>` : "";
  await chain.rolls.at(-1).roll.toMessage({
    speaker,
    flavor: `<div class="sw25-chat-card sw25-spell-healing"><h3>${escape(spell.name)} Healing</h3><p><strong>Power Table:</strong> ${steps}</p><p><strong>Magic Power:</strong> +${magicPower}</p>${svLine}<p class="sw25-weapon-total"><strong>Total: ${total} HP</strong></p>${targetLine}${healingApplicationButton(total, targetActorUuid)}</div>`
  });
  return { total };
}

/**
 * Apply a healing total to an Actor. Characters are clamped to the effective
 * HP maximum (recovery-items precedent); monster combat-style sections receive
 * the full amount, mirroring damage's no-bound section handling.
 * @param {object} input
 * @param {Actor} input.actor
 * @param {number} input.amount
 * @param {string|null} [input.combatStyleId]
 * @returns {Promise<{recovered:number, next?:number, maximum?:number}>}
 */
export async function applySpellHealing({ actor, amount, combatStyleId = null }) {
  const healing = Math.max(0, Math.ceil(Number(amount) || 0));
  if (actor.type === "character") {
    const current = characterResourceValue(actor, "hp");
    const maximum = Math.max(0, sw25EffectiveResourceMaximum(actor, "hp"));
    const next = maximum > 0 ? Math.min(maximum, current + healing) : current + healing;
    const recovered = next - current;
    await updateCharacterResourceValue(actor, "hp", next);
    await ChatMessage.create({
      content: `<div class="sw25-chat-card"><h3>${escape(actor.name)} Recovers</h3><p><strong>${recovered} HP</strong> recovered. (${next}${maximum > 0 ? `/${maximum}` : ""})</p></div>`
    });
    return { recovered, next, maximum };
  }
  if (actor.type === "monster") {
    const styles = foundry.utils.deepClone(Array.isArray(actor.system.combatStyles) ? actor.system.combatStyles : []);
    const index = combatStyleId ? styles.findIndex(style => style.id === combatStyleId) : 0;
    if (index === -1 || !styles[index]) throw new Error(`${actor.name} has no combat-statistics row to receive healing.`);
    const current = numericCombatValue(styles[index].hp?.value);
    if (current === null) throw new Error(`${actor.name} — ${sectionLabel(styles[index], index)} has non-numeric HP "${styles[index].hp?.value ?? ""}"; healing was not applied.`);
    styles[index].hp.value = current + healing;
    await actor.update({ "system.combatStyles": styles });
    await ChatMessage.create({
      content: `<div class="sw25-chat-card"><h3>${escape(actor.name)} Recovers</h3><p><strong>${healing} HP</strong> recovered — ${escape(sectionLabel(styles[index], index))}.</p></div>`
    });
    return { recovered:healing };
  }
  throw new Error(`${actor.name} has no HP to recover.`);
}

async function requestHealing(button) {
  let actor = null;
  const targetUuid = button.dataset.actorId ?? null;
  if (targetUuid) {
    actor = game.actors.get(targetUuid) ?? (await fromUuid(targetUuid)) ?? null;
  }
  if (!actor) {
    const candidates = [...(canvas?.tokens?.placeables ?? [])].filter(token => token.actor);
    if (!candidates.length) return ui.notifications.warn("No valid healing targets are available.");
    const options = candidates.map(token =>
      `<label class="checkbox"><input type="checkbox" name="target" value="${escape(token.actor.uuid)}"> ${escape(token.name)}</label>`
    ).join("");
    const selectedUuids = await new Promise(resolve => new Dialog({
      title:"Select Healing Target",
      content:`<form><div class="form-group"><label>Select one or more targets</label><div class="form-fields">${options}</div></div></form>`,
      buttons:{
        apply:{ label:"Apply Healing", callback:html => resolve(html.find('[name="target"]:checked').map((_, input) => input.value).get()) },
        cancel:{ label:"Cancel", callback:() => resolve([]) }
      },
      default:"apply",
      close:() => resolve([])
    }).render(true));
    if (!selectedUuids?.length) return;
    const payloadBase = { action:"apply-spell-healing", amount:Number(button.dataset.healing ?? 0) };
    for (const uuid of selectedUuids) {
      const selectedActor = await fromUuid(uuid);
      if (selectedActor) await applyHealingToSelectedActor(selectedActor, payloadBase);
    }
    return;
  }
  if (!actor) return ui.notifications.warn("The selected healing target could not be found.");
  await applyHealingToSelectedActor(actor, {
    action:"apply-spell-healing",
    actorUuid:actor.uuid,
    amount:Number(button.dataset.healing ?? 0)
  });
}

async function applyHealingToSelectedActor(actor, payload) {
  if (actor.type !== "character" && actor.type !== "monster") {
    ui.notifications.info(`${actor.name} has no HP to recover.`);
    return;
  }
  if (actor.type === "monster" && !payload.combatStyleId && (actor.system.combatStyles?.length ?? 0) > 1) {
    const styles = actor.system.combatStyles;
    const options = styles.map((style, index) =>
      `<option value="${escape(style.id)}">${escape(sectionLabel(style, index))}</option>`
    ).join("");
    const styleId = await new Promise(resolve => new Dialog({
      title:`Select Healing Section — ${escape(actor.name)}`,
      content:`<form><div class="form-group"><label>Section</label><select name="combatStyle">${options}</select></div></form>`,
      buttons:{
        apply:{ label:"Continue", callback:html => resolve(html.find('[name="combatStyle"]').val()) },
        cancel:{ label:"Cancel", callback:() => resolve(null) }
      },
      default:"apply",
      close:() => resolve(null)
    }).render(true));
    if (!styleId) return;
    payload.combatStyleId = styleId;
  }
  payload.actorUuid = actor.uuid;
  if (actor.isOwner) {
    try {
      await applySpellHealing({ actor, amount:payload.amount, combatStyleId:payload.combatStyleId ?? null });
    } catch (error) { return ui.notifications.error(error.message || "Could not apply healing."); }
    return;
  }
  if (!game.users.activeGM) return ui.notifications.error("An active GM is required to apply healing to that target.");
  game.socket.emit(SOCKET, payload);
  ui.notifications.info(`Healing sent to the GM for ${actor.name}.`);
}

/**
 * Wire the Apply Healing chat action and the GM relay. The roll action itself
 * is wired by the entry point, beside `roll-spell-damage`.
 */
export function initializeSpellHealing() {
  Hooks.on("renderChatMessageHTML", (_message, html) => {
    html.querySelectorAll("[data-sw25-chat-action='apply-spell-healing']").forEach(button => {
      button.addEventListener("click", event => {
        event.preventDefault();
        return requestHealing(event.currentTarget);
      });
    });
  });
  game.socket.on(SOCKET, async payload => {
    if (payload?.action !== "apply-spell-healing" || !game.user.isGM) return;
    const actor = await fromUuid(payload.actorUuid);
    if (!actor) return ui.notifications.warn("The healing target could not be found.");
    try {
      await applySpellHealing({ actor, amount:payload.amount, combatStyleId:payload.combatStyleId ?? null });
    } catch (error) { ui.notifications.error(error.message || "Could not apply healing."); }
  });
}
```

**3d. Run** → passes. If module evaluation needs an extra global (the import chain reaches `damage-application.mjs`), add the same stub `attack-resolution.test.mjs` uses; do not weaken the assertions.

---

## Task 4 — Entry point wiring (`sw25.mjs`) and connection test

**Files:** `sw25.mjs`, `scripts/spell-cast-connection.test.mjs`

**4a. Test.** Add at the end of `spell-cast-connection.test.mjs`:

```js
// ── 5. The entry point wires the Immortal Image healing actions ────────────
const entry = await read("sw25.mjs");
assert.ok(entry.includes("initializeSpellHealing"), "the entry point imports and initializes the healing actions");
assert.ok(entry.includes("[data-sw25-chat-action='roll-spell-healing']"), "the entry point wires the healing Roll button");
assert.ok(entry.includes('Hooks.once("ready", initializeSpellHealing)'), "the healing actions register at ready");
console.log("5. the entry point wires the Immortal Image healing actions");
```

**4b. Run** → fails.

**4c. Implement** in `sw25.mjs`:

- Import beside the `recovery-items` import (L18): `import { initializeSpellHealing, rollSpellPowerTableHealing } from "./module/rules/spell-healing.mjs";`
- After the damage-application ready hook (L197-200): `Hooks.once("ready", initializeSpellHealing);`
- After the `roll-spell-damage` block (L312-336), a `roll-spell-healing` block that resolves actor/spell/class from the button, rejects when any is missing, disables the button, and calls `rollSpellPowerTableHealing({ actor, spell, castingClass, targetActorUuid: button.dataset.targetId || null, successValue: rawSuccessValue !== undefined && rawSuccessValue !== "" ? Number(rawSuccessValue) : null })`.

**4d. Run** → passes.

---

## Task 5 — Register the test in `npm run check`

**File:** `package.json`

Append to `scripts.check`: `&& node scripts/spell-healing.test.mjs` (after `spell-normalization.test.mjs`).

Run `npm run check` → exit 0. Do not "fix" unrelated failures; if one appears, report it as pre-existing before proceeding.

---

## Task 6 — Live Foundry v14 validation (practical)

Follow `AGENTS.md` (Foundry Portable, world `kkk`, CDP 9222). Scripts go in `temp/sw25-cdp/` or `C:\Users\bayus\AppData\Local\Temp\opencode`, never in the repo.

1. Launch, wait ≈28 s, confirm `http://127.0.0.1:30000/game` returns 200; log in as Gamemaster via `temp/sw25-cdp/cdp-run.mjs`.
2. Prepare the caster: pick an owned character, set `system.mp.value = 30`, add a class item `{ name:"Abyssal Magic", type:"class", system:{ level:10 } }` and the spell item using the pack's Immortal Image `system` (MP14, `hasPowerTable:true`, `critical:0`, the p. 24 table, `resistance:null`, `duration:"Instant / 10 seconds (1 round)"`, `className:"Abyssal Magic"`). Record `hp.value` first.
3. Cast with no target (resistance N/A falls back to the caster). Open the class tab, click the visible `[data-action="cast-spell"]` row.
4. Assert on the posted card: `.sw25-spell-healing-action` exists, `roll-spell-healing` button exists, no `roll-spell-damage` button, the manual-rider note is present.
5. Click Roll Healing; click Apply Healing. Verify `actor.system.hp.value` increased by the card total, clamped to max; verify the recovery chat card.
6. Repeat with a targeted token to confirm `data-target-id` targets it.
7. Clean up: delete the temporary items, restore HP/MP, close the sheet. Stop Foundry (unless the user asks to keep it).

If the environment makes a step impractical (no CDP, crash), record exactly which steps ran and what was observed; never claim unrun validation.

---

## Task 7 — Resolution report

Write `D:\Foundry Assets\reports\instant-x-immortal-image-resolution-report.md` with:

- Summary and the p. 24 verification (quote, table row, "Power 40" = table row, "Power 70" = Enhancement 1 manual).
- Behaviour before/after (damage card → healing flow).
- Files changed, each with purpose.
- Tests: exact commands and observed output (`npm run check` exit 0).
- Live validation: steps and observed values, or the precise reason it was not practical.
- Edge decisions: character clamp vs monster no-bound; fumble convention; SV record-only; the +4 rider and both enhancements manual; no creature-type gate (N/A affects all).
- Non-changes: compendium untouched, no other spells, no commits, unrelated working-tree changes preserved.

---

## Definition of done

- [ ] `node scripts/instant-x-immediate.test.mjs` passes.
- [ ] `node scripts/spell-cast.test.mjs` passes (including the new Immortal Image cases).
- [ ] `node scripts/spell-healing.test.mjs` passes.
- [ ] `node scripts/spell-cast-connection.test.mjs` passes.
- [ ] `npm run check` exits 0.
- [ ] Live validation performed (or precisely documented as impractical).
- [ ] `reports/instant-x-immortal-image-resolution-report.md` written.
- [ ] No compendium edits, no other spells, no commit/push/deploy; `git status` shows only the intended files.
