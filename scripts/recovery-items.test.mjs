import assert from "node:assert/strict";

globalThis.foundry = {
  utils: {
    escapeHTML: value => String(value ?? ""),
    randomID: () => `id${Math.random().toString(36).slice(2, 12)}`
  }
};

// ── Harness: chat action wiring + resource application (applyRecovery) ─────
const chatCreations = [];
const chatFlavors = [];
const notifications = [];
const hookHandlers = {};
let chatActionHandlers = {};
globalThis.ChatMessage = {
  getSpeaker({ actor } = {}) { return { actor }; },
  async create(data) { chatCreations.push(data); return { id: `create-${chatCreations.length}` }; }
};
globalThis.ui = {
  notifications: {
    warn: message => notifications.push(["warn", message]),
    info: message => notifications.push(["info", message]),
    error: message => notifications.push(["error", message])
  }
};
globalThis.Hooks = { on: (name, fn) => { (hookHandlers[name] ??= []).push(fn); } };
globalThis.$ = html => ({ find: selector => ({ on: (_event, fn) => { chatActionHandlers[selector] = fn; } }) });
const actors = [];
actors.get = id => actors.find(actor => actor.id === id); // game.actors.get, kept iterable for the GM sweep
globalThis.canvas = { tokens: { controlled: [] } };
globalThis.game = {
  user: { isGM: true, id: "gm", character: null },
  actors
};
// Roll mock for rollRecoveryItem: scripted 2d6 (spell-healing.test.mjs pattern).
let rollQueue = [];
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
const withItemGet = items => Object.assign(items, { get: id => items.find(item => item.id === id) });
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

// Simulate a chat message render: the module wires its buttons inside the
// renderChatMessageHTML hook, so the handlers exist only after a render.
function renderChatMessage() {
  chatActionHandlers = {};
  for (const fn of hookHandlers["renderChatMessageHTML"] ?? []) fn({}, {});
}
async function clickChatAction(selector, button) {
  renderChatMessage();
  const handler = chatActionHandlers[selector];
  assert.ok(handler, `chat action handler registered for ${selector}`);
  await handler({ currentTarget: button, preventDefault() {} });
}

const item = {
  id: "custom-recovery",
  type: "equipment",
  name: "Custom Recovery Herb",
  system: {
    hasPowerTable: true,
    additionalDamage: 2,
    powerTable: { "3":1, "4":2, "5":3, "6":4, "7":5, "8":6, "9":7, "10":8, "11":9, "12":10 }
  }
};

assert.equal(Object.hasOwn(item.system, "power"), false, "a custom recovery table does not require system.power");
assert.deepEqual(recoveryPowerResult(item, 7), { lookup:7, tableResult:5, additional:2, total:7 });
assert.deepEqual(recoveryPowerResult(item, 2), { lookup:3, tableResult:1, additional:2, total:3 }, "the legacy lower clamp and additional recovery remain");
assert.deepEqual(
  recoveryPowerResult({ system: { powerTable:{ "3":1 }, additionalDamage:2 } }, 8),
  { lookup:8, tableResult:0, additional:2, total:2 },
  "a missing table row retains the zero fallback and additional recovery"
);
assert.deepEqual(
  recoveryPowerResult({ system: { powerTable:{ "7":-5 }, additionalDamage:1 } }, 7),
  { lookup:7, tableResult:-5, additional:1, total:0 },
  "the recovery-specific nonnegative clamp remains outside the shared lookup"
);
const html = recoveryPowerTableHTML(item, { id:"actor-1" });
for (let total = 3; total <= 12; total++) {
  assert.ok(html.includes(`<strong>${total}</strong><br>${total - 2}`), `recovery table display resolves row ${total}`);
}

// ── Apply recovery: normal clamp to the effective maximum ──────────────────
{
  chatCreations.length = 0;
  const ally = characterOf("ally-1", "Ally", 10, 20);
  actors.push(ally);
  game.user.character = ally;
  await clickChatAction("[data-sw25-chat-action='apply-recovery']", { dataset: { resource: "hp", amount: "12" } });
  assert.equal(ally.system.hp.value, 20, "recovery stops at the effective maximum");
  const applyCard = chatCreations.at(-1).content;
  assert.ok(applyCard.includes("sw25-damage-card"), "the recovery result card uses the shared damage-card vocabulary");
  assert.ok(applyCard.includes('<span class="sw25-damage-result-value">10 HP</span>'), "the card reports the real recovery in the value slot");
  assert.ok(applyCard.includes("HP after:</strong> 20/20"), "the breakdown shows the resulting HP");
}

// ── Roll Recovery: the result card uses the damage-card vocabulary ─────────
{
  chatFlavors.length = 0;
  const herb = {
    id: "herb-1", type: "equipment", name: "Recovery Herb",
    system: { hasPowerTable: true, additionalDamage: 0, powerTable: { "3":1, "4":2, "5":3, "6":4, "7":5, "8":6, "9":7, "10":8, "11":9, "12":10 } }
  };
  const herbalist = characterOf("herbalist-1", "Herbalist", 10, 20);
  herbalist.items = withItemGet([herb]);
  actors.push(herbalist);
  rollQueue = [[[2], [3]]]; // natural 5 → table row 5 → 3 HP
  await clickChatAction("[data-sw25-chat-action='roll-recovery-item']", { dataset: { actorId: "herbalist-1", itemId: "herb-1" } });
  const flavor = chatFlavors.at(-1)?.flavor ?? "";
  assert.ok(flavor.includes("sw25-damage-card"), "the recovery roll card uses the shared damage-card vocabulary");
  assert.ok(flavor.includes("Power roll:</strong> 5 → 3"), "the natural total and table value are shown in the breakdown");
  assert.ok(flavor.includes('<span class="sw25-damage-result-value">3 HP</span>'), "the summary carries the total");
  assert.ok(flavor.includes('<div class="sw25-damage-actions">'), "the Add button sits in the shared actions wrapper");
  assert.ok(flavor.includes('data-resource="hp"'), "the Add button keeps its resource transport");
  assert.ok(flavor.includes('data-amount="3"'), "the Add button carries the rolled total");
}

// ── Roll Recovery fumble: shared vocabulary, nothing recoverable ───────────
{
  chatFlavors.length = 0;
  rollQueue = [[[1], [1]]];
  await clickChatAction("[data-sw25-chat-action='roll-recovery-item']", { dataset: { actorId: "herbalist-1", itemId: "herb-1" } });
  const flavor = chatFlavors.at(-1)?.flavor ?? "";
  assert.ok(flavor.includes("sw25-damage-card"), "the fumble card shares the damage-card vocabulary");
  assert.ok(flavor.includes("No HP or MP is recovered"), "a natural 2d6 double 1 recovers nothing");
  assert.ok(!flavor.includes("apply-recovery"), "nothing can be applied after a fumble");
}

// ── Overhealing: HP above the effective maximum is never reduced ───────────
{
  chatCreations.length = 0;
  const overMax = characterOf("over-max-1", "Over Max", 55, 44);
  actors.push(overMax);
  game.user.character = overMax;
  await clickChatAction("[data-sw25-chat-action='apply-recovery']", { dataset: { resource: "hp", amount: "12" } });
  assert.equal(overMax.system.hp.value, 55, "current HP above the effective maximum is never reduced");
  const overhealCard = chatCreations.at(-1).content;
  assert.ok(overhealCard.includes('<span class="sw25-damage-result-value">0 HP</span>'), "the card reports the real (zero) recovery in the value slot");
  assert.ok(overhealCard.includes("HP after:</strong> 55/44"), "the breakdown shows the unchanged HP over the effective maximum");
}

console.log("Recovery Power Table tests passed.");
