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
    deepClone: value => structuredClone(value),
    randomID: () => `id${Math.random().toString(36).slice(2, 12)}`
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
const actors = [];
const socketPayloads = [];
const socketHandlers = {};
const hookHandlers = {};
const dialogs = [];
let activeGMUser = { id: "gm" };
class MockDialog {
  constructor(config) { dialogs.push(config); }
  render() { return this; }
}
globalThis.Dialog = MockDialog;
globalThis.Hooks = { on: (name, fn) => { (hookHandlers[name] ??= []).push(fn); } };
globalThis.canvas = { tokens: { placeables: [] } };
globalThis.game = {
  settings: {
    get(scope, key) { return settings.get(`${scope}.${key}`); },
    set(scope, key, value) { settings.set(`${scope}.${key}`, structuredClone(value)); }
  },
  user: { isGM: true, id: "gm" },
  users: { get activeGM() { return activeGMUser; } },
  actors: { get: id => actors.find(actor => actor.id === id || actor.uuid === id) },
  socket: {
    emit: (event, payload) => socketPayloads.push([event, payload]),
    on: (event, handler) => { (socketHandlers[event] ??= []).push(handler); }
  }
};
globalThis.fromUuid = async uuid => actors.find(actor => actor.uuid === uuid) ?? null;

const {
  applySpellHealing,
  applyTransferHealing,
  healingApplicationButton,
  initializeSpellHealing,
  rollSpellPowerTableHealing,
  transferHpButton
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
rollQueue = [[[4], [5]]];
const healed = await rollSpellPowerTableHealing({
  actor: caster,
  spell,
  castingClass,
  targetActorUuid: "Actor.ally-1"
});
assert.equal(healed.total, 18, "Power Table 9 → 11 plus Magic Power 7");
const card = chatFlavors.at(-1)?.flavor ?? "";
assert.ok(card.includes("sw25-damage-card"), "the roll card uses the shared damage-card vocabulary");
assert.ok(card.includes("sw25-damage-roll-step"), "the natural total and table value are shown as a roll step");
assert.ok(card.includes('<span class="sw25-damage-roll">9</span>'), "the natural 2d6 total is shown");
assert.ok(card.includes('data-target="spell-healing-card-'), "the summary toggles an expandable breakdown");
assert.ok(card.includes("sw25-damage-stat-detail"), "the breakdown detail is present and collapsible");
assert.ok(card.includes("Magic Power:</strong> +7"), "the Magic Power is added once");
assert.ok(card.includes("Final healing:</strong> 18 HP"), "the healing total is the table value plus Magic Power");
assert.ok(card.includes('<div class="sw25-damage-actions">'), "the Apply button sits in the shared actions wrapper");
assert.ok(card.includes('data-healing="18"'), "the Apply button carries the healing total");
assert.ok(card.includes('data-actor-id="Actor.ally-1"'), "the Apply button carries the cast target");
assert.ok(!card.includes("Casting SV"), "a roll outside a cast never fabricates a casting SV");

// ── 2. Fumble: no HP is recovered and no Apply button exists ───────────────
chatFlavors.length = 0;
rollQueue = [[[1], [1]]];
const fumbled = await rollSpellPowerTableHealing({ actor: caster, spell, castingClass });
assert.equal(fumbled, null);
const fumbleCard = chatFlavors.at(-1)?.flavor ?? "";
assert.ok(fumbleCard.includes("sw25-damage-card"), "the fumble card shares the damage-card vocabulary");
assert.ok(fumbleCard.includes("No HP is recovered"), "a natural 2d6 double 1 recovers nothing");
assert.ok(!fumbleCard.includes("apply-spell-healing"), "no healing can be applied after a fumble");

// ── 3. The authentic cast SV travels as a record only ──────────────────────
chatFlavors.length = 0;
rollQueue = [[[6], [6]]];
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
  assert.ok(chatCreations.at(-1).content.includes('<span class="sw25-damage-result-value">10 HP</span>'), "the result card reports the real recovery");
  assert.ok(chatCreations.at(-1).content.includes("HP after:</strong> 20/20"), "the result card breakdown shows the resulting HP");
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

// ── 8. Transport: the wired actions drive requestHealing and the GM relay ──
// Covers the surfaces the unit sections above bypass: button-carried targets,
// the selection-dialog fallback, the monster section dialog and the GM relay
// (final-review Important finding: this layer previously had no coverage).
{
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const makeButton = dataset => ({ dataset: { sw25ChatAction: "apply-spell-healing", ...dataset }, addEventListener() {} });
  const characterActor = (id, hp, overrides = {}) => ({
    id, name: id, type: "character", uuid: `Actor.${id}`, isOwner: true, items: [],
    system: { hp: { value: hp, max: 20 }, sw25EffectMods: {} },
    async update(patch) { this.system.hp.value = patch["system.hp.value"]; },
    ...overrides
  });
  const clickAction = button => {
    const handlers = [];
    button.addEventListener = (ev, fn) => handlers.push(fn);
    const html = { querySelectorAll: selector => selector.includes("apply-spell-healing") ? [button] : [] };
    for (const fn of hookHandlers.renderChatMessageHTML ?? []) fn({ id: "msg-x" }, html);
    return Promise.all(handlers.map(fn => fn({ preventDefault() {}, currentTarget: button })));
  };
  const pickFrom = values => ({ find: () => ({ map: () => ({ get: () => values }), val: () => values[0] }) });

  initializeSpellHealing();

  // 8a. Button-carried owned character target.
  const ally2 = characterActor("ally-2", 8);
  actors.push(ally2);
  await clickAction(makeButton({ healing: "6", actorId: "Actor.ally-2" }));
  assert.equal(ally2.system.hp.value, 14, "the button-carried target receives the healing");
  assert.ok(chatCreations.at(-1).content.includes('<span class="sw25-damage-result-value">6 HP</span>'), "the relayed result card reports the real recovery");

  // 8b. Selection dialog fallback: multi-select applies to every pick; cancel to none.
  const ally3 = characterActor("ally-3", 10);
  const ally4 = characterActor("ally-4", 9);
  actors.push(ally3, ally4);
  canvas.tokens.placeables = [
    { actor: ally3, name: "Token A" },
    { actor: ally4, name: "Token B" }
  ];
  const targetless = makeButton({ healing: "5" });
  let pending = clickAction(targetless);
  await tick();
  assert.ok(dialogs.at(-1)?.title.includes("Select Healing Target"), "a target-less roll opens the selection dialog");
  dialogs.at(-1).buttons.apply.callback(pickFrom(["Actor.ally-3", "Actor.ally-4"]));
  await pending;
  assert.equal(ally3.system.hp.value, 15);
  assert.equal(ally4.system.hp.value, 14);
  dialogs.length = 0;
  pending = clickAction(targetless);
  await tick();
  dialogs.at(-1).close();
  await pending;
  assert.equal(ally3.system.hp.value, 15, "cancelling the dialog heals nobody");

  // 8c. Multi-section monster: the section dialog drives the choice.
  const ogre = {
    id: "monster-2", name: "Ogre", type: "monster", uuid: "Actor.monster-2", isOwner: true,
    system: { combatStyles: [{ id: "main", style: "Main", hp: { value: 4 } }, { id: "rear", style: "Rear", hp: { value: 6 } }] },
    async update(patch) { this.system.combatStyles = patch["system.combatStyles"]; }
  };
  actors.push(ogre);
  pending = clickAction(makeButton({ healing: "5", actorId: "Actor.monster-2" }));
  await tick();
  assert.ok(dialogs.at(-1)?.title.includes("Select Healing Section"), "a multi-section monster picks a section first");
  dialogs.at(-1).buttons.apply.callback(pickFrom(["rear"]));
  await pending;
  assert.equal(ogre.system.combatStyles[1].hp.value, 11, "the chosen section receives the healing");
  assert.equal(ogre.system.combatStyles[0].hp.value, 4, "other sections are untouched");

  // 8c2. Single-section monster heals section 0 with no dialog.
  const wraith = {
    id: "monster-3", name: "Wraith", type: "monster", uuid: "Actor.monster-3", isOwner: true,
    system: { combatStyles: [{ id: "only", style: "Only", hp: { value: 2 } }] },
    async update(patch) { this.system.combatStyles = patch["system.combatStyles"]; }
  };
  actors.push(wraith);
  const dialogsBefore = dialogs.length;
  await clickAction(makeButton({ healing: "5", actorId: "Actor.monster-3" }));
  assert.equal(dialogs.length, dialogsBefore, "a single-section monster needs no dialog");
  assert.equal(wraith.system.combatStyles[0].hp.value, 7);

  // 8d. Unowned target: relay to the GM, then the GM applies it.
  const remote = characterActor("ally-5", 12, { isOwner: false });
  actors.push(remote);
  const payloadsBefore = socketPayloads.length;
  await clickAction(makeButton({ healing: "7", actorId: "Actor.ally-5" }));
  assert.equal(socketPayloads.length, payloadsBefore + 1, "an unowned target is relayed to the GM");
  const [relayEvent, relayPayload] = socketPayloads.at(-1);
  assert.equal(relayEvent, "system.sw25-taka");
  assert.equal(relayPayload.action, "apply-spell-healing");
  assert.equal(relayPayload.actorUuid, "Actor.ally-5");
  assert.equal(relayPayload.amount, 7);
  assert.ok(notifications.some(([kind, message]) => kind === "info" && message.includes("sent to the GM")));
  await socketHandlers["system.sw25-taka"].at(-1)(relayPayload);
  assert.equal(remote.system.hp.value, 19, "the GM relay applies the healing");

  // 8e. No active GM: error, no relay.
  activeGMUser = null;
  const stranded = characterActor("ally-6", 5, { isOwner: false });
  actors.push(stranded);
  const payloadsBeforeE = socketPayloads.length;
  await clickAction(makeButton({ healing: "3", actorId: "Actor.ally-6" }));
  assert.equal(socketPayloads.length, payloadsBeforeE, "no relay without an active GM");
  assert.ok(notifications.some(([kind, message]) => kind === "error" && message.includes("active GM is required")));
  activeGMUser = { id: "gm" };
  canvas.tokens.placeables = [];
}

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
  assert.ok(chatCreations.at(-1).content.includes('<span class="sw25-damage-result-value">0 HP</span>'), "the result card reports zero recovery in the value slot");
  assert.ok(chatCreations.at(-1).content.includes("HP after:</strong> 55/44"), "the breakdown shows the unchanged HP over the effective maximum");
}

console.log("=== undead inversion: a reviewed undeadInversion binding deals damage instead (Phase 3, M02) ===");
{
  // Cure Mortality (CR III p. 146): heals Power 70; vs Undead it DEALS
  // Power 70 + Magic Power damage and "This damage cannot be critical".
  const cureMortality = {
    id: "cure-mortality", name: "Cure Mortality", uuid: "Item.cure-mortality",
    system: {
      hasPowerTable: true, critical: 10,
      powerTable: { 3: 40, 4: 50, 5: 60, 6: 70, 7: 70, 8: 80, 9: 90, 10: 90, 11: 100, 12: 110 }
    }
  };
  const undead = { id: "zombie-1", name: "Zombie", uuid: "Actor.zombie-1", type: "monster", system: { monsterType: "Undead" } };
  const livingAlly = { id: "ally-9", name: "Living Ally", uuid: "Actor.ally-9", type: "character", system: {} };
  actors.push(undead, livingAlly);

  // vs Undead: the same Power+Magic Power total becomes DAMAGE.
  rollQueue = [[[4], [5]]]; // natural 9 → table 90 + Magic Power 7 = 97
  const inverted = await rollSpellPowerTableHealing({
    actor: caster, spell: cureMortality, castingClass, targetActorUuid: "Actor.zombie-1"
  });
  assert.equal(inverted.total, 97, "the inversion keeps the Power + Magic Power total");
  assert.equal(inverted.inverted, true, "the roll reports the inversion");
  const invertedCard = chatFlavors.at(-1)?.flavor ?? "";
  assert.ok(invertedCard.includes("undead inversion"), "the card names the undead inversion");
  assert.ok(invertedCard.includes('data-sw25-chat-action="apply-damage"'), "the card carries a damage application button");
  assert.ok(invertedCard.includes('data-damage="97"'), "the damage button carries the total");
  assert.ok(invertedCard.includes('data-actor-id="Actor.zombie-1"'), "the damage button carries the target");
  assert.ok(invertedCard.includes("cannot be critical"), "the card states the no-critical rule");
  assert.ok(!invertedCard.includes("apply-spell-healing"), "no healing button is offered for the inverted roll");
  console.log("ok - Cure Mortality vs Undead: the healing roll posts a damage card (same total, no crit)");

  // No critical continuation even on a natural double: exactly one roll is
  // consumed (a second script would trip the MockRoll assertion), and the
  // card carries no critical marker.
  rollQueue = [[[6], [6]]]; // natural 12 ≥ Crit Value 10 — would crit-continue when healing
  const noCrit = await rollSpellPowerTableHealing({
    actor: caster, spell: cureMortality, castingClass, targetActorUuid: "Actor.zombie-1"
  });
  assert.equal(noCrit.total, 110 + 7, "table 110 + Magic Power 7, without critical continuation");
  assert.ok(!(chatFlavors.at(-1)?.flavor ?? "").includes("critical → continued"),
    "no critical continuation marker on the inverted roll");
  console.log("ok - the inverted roll never continues the critical chain (CR III p. 146)");

  // vs a living target: the normal healing flow is untouched.
  rollQueue = [[[4], [5]]];
  const normal = await rollSpellPowerTableHealing({
    actor: caster, spell: cureMortality, castingClass, targetActorUuid: "Actor.ally-9"
  });
  assert.equal(normal.inverted, undefined, "a non-undead target is not inverted");
  assert.ok((chatFlavors.at(-1)?.flavor ?? "").includes('data-sw25-chat-action="apply-spell-healing"'),
    "a living target still receives the healing card");
  console.log("ok - non-undead targets keep the normal healing flow");
}

console.log("=== Transfer HP: the caster pays HP, targets receive twice as much (Phase 3, M02) ===");
{
  const transferActor = (id, hp, max) => ({
    id, name: id, type: "character", uuid: `Actor.${id}`, isOwner: true, items: [],
    system: { hp: { value: hp, max }, sw25EffectMods: {} },
    async update(patch) { if (patch["system.hp.value"] !== undefined) this.system.hp.value = patch["system.hp.value"]; }
  });
  const payer = transferActor("transfer-payer", 15, 30);
  const allyA = transferActor("tr-ally-a", 10, 40);
  const allyB = transferActor("tr-ally-b", 12, 40);
  actors.push(payer, allyA, allyB);

  const result = await applyTransferHealing({ actor: payer, spellName: "Transfer HP", amount: 10, targets: [allyA, allyB] });
  assert.deepEqual(result, { paid: 10, total: 20, perTarget: [10, 10] }, "the transfer reports the breakdown");
  assert.equal(payer.system.hp.value, 5, "the caster pays the HP directly (not damage: no Defense, no vulnerability)");
  assert.equal(allyA.system.hp.value, 20, "the first target receives its equal-down share");
  assert.equal(allyB.system.hp.value, 22, "the second target receives its equal-down share");
  assert.ok(chatCreations.at(-1).content.includes("Transfer HP"), "the summary card names the spell");
  assert.ok(chatCreations.at(-1).content.includes("pays:</strong> 10 HP"), "the card reports the caster's payment");

  // Split remainder: 5 HP paid → 10 total across 3 targets → 3/3/3 (1 lost).
  const shard = transferActor("tr-shard", 0, 40);
  const shardB = transferActor("tr-shard-b", 0, 40);
  const shardC = transferActor("tr-shard-c", 0, 40);
  const smallPayer = transferActor("tr-small-payer", 20, 40);
  actors.push(shard, shardB, shardC, smallPayer);
  const split = await applyTransferHealing({ actor: smallPayer, spellName: "Transfer HP", amount: 5, targets: [shard, shardB, shardC] });
  assert.deepEqual(split.perTarget, [3, 3, 3], "the split rounds down and the remainder is lost");
  assert.equal(shard.system.hp.value, 3);
  console.log("ok - transfer pays the caster and splits the doubled total equal-down");
}

console.log("=== Transfer HP: rejections (binding range, available HP, non-transfer spells) ===");
{
  const payer = { id: "tr-poor", name: "Poor Caster", type: "character", uuid: "Actor.tr-poor", system: { hp: { value: 3, max: 30 } } };
  const ally = { id: "tr-any", name: "Any", type: "character", uuid: "Actor.tr-any", system: { hp: { value: 0, max: 10 } } };
  await assert.rejects(
    () => applyTransferHealing({ actor: payer, spellName: "Transfer HP", amount: 10, targets: [ally] }),
    /cannot transfer 10 HP.*only has 3|only 3 HP/,
    "the caster cannot pay more HP than it has"
  );
  await assert.rejects(
    () => applyTransferHealing({ actor: payer, spellName: "Transfer HP", amount: 0, targets: [ally] }),
    /between 1 and 30/,
    "an amount below the binding minimum is rejected"
  );
  await assert.rejects(
    () => applyTransferHealing({ actor: payer, spellName: "Transfer HP", amount: 31, targets: [ally] }),
    /between 1 and 30/,
    "an amount above the binding maximum is rejected"
  );
  await assert.rejects(
    () => applyTransferHealing({ actor: payer, spellName: "Basic Healing", amount: 5, targets: [ally] }),
    /does not drive a transfer/,
    "a spell whose M02 binding does not drive a transfer is rejected"
  );
  console.log("ok - transfer rejections honor the binding range, the caster's HP and the driving-binding rule");
}

console.log("=== Transfer HP: cast-card button + wired chat action ===");
{
  const btn = transferHpButton({ uuid: "Actor.transfer-payer", name: "Transfer Caster" }, ["Actor.trA", "Actor.trB"], 1, 30);
  assert.ok(btn.includes('data-sw25-chat-action="transfer-hp"'), "the button uses the transfer chat action");
  assert.ok(btn.includes('data-caster-id="Actor.transfer-payer"'), "the button carries the caster");
  assert.ok(btn.includes('data-target-ids="Actor.trA,Actor.trB"'), "the button carries every target");
  assert.ok(btn.includes('data-min="1"'), "the button carries the binding minimum");
  assert.ok(btn.includes('data-max="30"'), "the button carries the binding maximum");
  console.log("ok - transferHpButton transports caster, targets and the binding range");

  // Wired action: click → amount dialog → apply.
  const payer = { id: "tr-wired-payer", name: "Wired Payer", type: "character", uuid: "Actor.tr-wired-payer", isOwner: true, system: { hp: { value: 15, max: 30 }, sw25EffectMods: {} }, async update(patch) { if (patch["system.hp.value"] !== undefined) this.system.hp.value = patch["system.hp.value"]; } };
  const wired = { id: "tr-wired", name: "Wired Ally", type: "character", uuid: "Actor.tr-wired", isOwner: true, system: { hp: { value: 4, max: 40 }, sw25EffectMods: {} }, async update(patch) { if (patch["system.hp.value"] !== undefined) this.system.hp.value = patch["system.hp.value"]; } };
  actors.push(payer, wired);
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const button = { dataset: { sw25ChatAction: "transfer-hp", casterId: "Actor.tr-wired-payer", targetIds: "Actor.tr-wired", min: "1", max: "30" }, addEventListener() {} };
  const handlers = [];
  button.addEventListener = (ev, fn) => handlers.push(fn);
  const html = { querySelectorAll: selector => selector.includes("transfer-hp") ? [button] : [] };
  for (const fn of hookHandlers.renderChatMessageHTML ?? []) fn({ id: "msg-t" }, html);
  const clicked = handlers[0]({ preventDefault() {}, currentTarget: button });
  await tick();
  const dialogConfig = dialogs.at(-1);
  assert.ok(String(dialogConfig.content).includes('name="amount"'), "the dialog asks for the transfer amount");
  dialogConfig.buttons.transfer.callback({ find: () => ({ val: () => "10" }) });
  await clicked;
  assert.equal(payer.system.hp.value, 5, "the wired action pays the caster");
  assert.equal(wired.system.hp.value, 24, "the wired action heals the target twice the paid amount (4 + 20)");
  console.log("ok - the wired transfer-hp chat action drives the dialog and the application");
}

console.log("Immortal Image healing tests passed.");
