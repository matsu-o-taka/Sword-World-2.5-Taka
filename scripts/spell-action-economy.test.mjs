// Phase 11a (M23): informational extra-action lines + persistent info effects.
import assert from "node:assert/strict";

const actors = [];
const spells = new Map();
const cards = [];
const hooks = new Map();
let combat = null;
let nextEffectId = 1;

const clone = value => structuredClone(value);
const applyFlattened = (target, changes) => {
  for (const [path, value] of Object.entries(changes)) {
    const parts = path.split(".");
    let node = target;
    for (const part of parts.slice(0, -1)) node = node[part] ??= {};
    node[parts.at(-1)] = value;
  }
};

class MockEffect {
  constructor(data, owner) {
    Object.assign(this, clone(data));
    this.id = data._id ?? `m23-effect-${nextEffectId++}`;
    this.owner = owner;
    this.uuid = `${owner.uuid}.ActiveEffect.${this.id}`;
    this.system = clone(data.system ?? {});
    this.flags = clone(data.flags ?? {});
  }
  async update(changes) { applyFlattened(this, changes); return this; }
  async delete() {
    this.owner.effects = this.owner.effects.filter(effect => effect !== this);
    return this;
  }
}

class MockActor {
  constructor(id, name) {
    this.id = id;
    this.uuid = `Actor.${id}`;
    this.name = name;
    this.type = "character";
    this.isOwner = true;
    this.system = {
      abilityBases: { mind: 12 },
      abilityAdjustments: {},
      mp: { value: 20, max: 20 },
      hp: { value: 20, max: 20 }
    };
    this.items = [];
    this.effects = [];
  }
  getActiveTokens() { return []; }
  getFlag() { return undefined; }
  async createEmbeddedDocuments(type, rows) {
    assert.equal(type, "ActiveEffect");
    const created = rows.map(row => new MockEffect(row, this));
    this.effects.push(...created);
    return created;
  }
  async deleteEmbeddedDocuments(type, ids) {
    assert.equal(type, "ActiveEffect");
    const removed = this.effects.filter(effect => ids.includes(effect.id));
    this.effects = this.effects.filter(effect => !ids.includes(effect.id));
    return removed;
  }
}

globalThis.ChatMessage = {
  getSpeaker({ actor } = {}) { return { actor }; },
  async create(data) { cards.push(data); return { id: `m23-card-${cards.length}` }; }
};
globalThis.Hooks = {
  on(name, fn) {
    const list = hooks.get(name) ?? [];
    list.push(fn);
    hooks.set(name, list);
  }
};
globalThis.ui = { notifications: { warn() {}, info() {}, error() {} } };
globalThis.foundry = {
  data: { ActiveEffectTypeDataModel: class ActiveEffectTypeDataModelStub {} },
  utils: {
    escapeHTML(value) {
      return String(value ?? "")
        .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
    },
    randomID() { return `m23-${Math.random().toString(36).slice(2, 10)}`; },
    deepClone: clone,
    fromUuidSync(uuid) { return actors.find(actor => actor.uuid === uuid) ?? null; },
    async fromUuid(uuid) { return actors.find(actor => actor.uuid === uuid) ?? spells.get(uuid) ?? null; }
  }
};
globalThis.fromUuid = async uuid => actors.find(actor => actor.uuid === uuid) ?? spells.get(uuid) ?? null;
globalThis.game = {
  get user() { return { id: "gm", isGM: true }; },
  actors: { get: id => actors.find(actor => actor.id === id || actor.uuid === id) ?? null },
  items: { get: uuid => spells.get(uuid) ?? null },
  users: { get activeGM() { return { id: "gm" }; } },
  socket: { on() {}, async emit() {} },
  get combat() { return combat; },
  combats: { get: () => combat }
};

const service = await import("../module/effects/effect-service.mjs");
const spellCast = await import("../module/rules/spell-cast.mjs");
const economy = await import("../module/rules/spell-action-economy.mjs");
const {
  registerSw25StackingResolver,
  initializeEffectService
} = service;
const { createCastEffects, hasCastPersistentComponent, postCastCard } = spellCast;
const {
  sw25SpellActionEconomyBinding,
  sw25ActionEconomyLines,
  __setSw25ActionEconomyBindingSourceForTests
} = economy;

registerSw25StackingResolver(() => ({ outcome: "accumulate" }));
initializeEffectService();

const expectedLines = new Map([
  ["Multiple Actor/Crash Bear", [
    "The target can make one additional Major Action in its turn; the effect ends when the target's turn ends."
  ]],
  ["Reboot", [
    "One additional Major Action on the first turn within the duration; the effect is lost once it occurs."
  ]],
  ["Haste", [
    "Roll 1d at the end of the target's turn: on 5-6, one additional Major Action that turn (once per turn)."
  ]],
  ["‡Instant Soulscar", [
    "Humanoid: roll 1d at the beginning of your next turn; on 3 or less, no movement or Major Actions that turn.",
    "Barbarous: roll 1d at the end of each turn; on 4 or greater, one additional Major Action that turn (once per turn)."
  ]],
  ["⏩Hybrid", [
    "The caster can cast two different [...Bomb] spells at the same time with one Major Action; both must share the same target."
  ]]
]);

console.log("=== M23 rule-validated bindings and exact card lines ===");
for (const [name, lines] of expectedLines) {
  const binding = sw25SpellActionEconomyBinding({ name });
  assert.ok(binding, `${name} has a rule-validated M23 binding`);
  assert.equal(binding.action, "major");
  assert.deepEqual(binding.cardLines, lines, `${name} preserves the printed informational line(s)`);
  assert.deepEqual(sw25ActionEconomyLines({ name }), lines);
}
assert.equal(sw25SpellActionEconomyBinding({ name: "Invisible Storage" }), null,
  "Invisible Storage has no M23 binding");
assert.deepEqual(sw25ActionEconomyLines({ name: "Invisible Storage" }), []);
assert.equal(sw25SpellActionEconomyBinding({ name: "Phase Veil" }), null,
  "a non-M23 spell has no action-economy behavior");
assert.deepEqual(sw25ActionEconomyLines({ name: "Phase Veil" }), []);

console.log("=== M23 card lines are escaped before HTML rendering ===");
__setSw25ActionEconomyBindingSourceForTests(spell => spell?.name === "Injected M23"
  ? {
      name: spell.name,
      mechanics: [{
        id: "M23",
        reviewState: "rule-validated",
        provisional: false,
        params: { action: "major", cardLines: ['<img src=x onerror="alert(1)">'] },
        ruleCitation: "test"
      }]
    }
  : null);
const cardActor = new MockActor("card-actor", "Card Actor");
const cardSpell = { name: "Injected M23", system: { mpCost: 1, duration: "Instant", resistance: "cant" } };
await postCastCard({
  actor: cardActor,
  spell: cardSpell,
  castingClass: { id: "sorcerer", name: "Sorcerer", system: { level: 1 } },
  cost: 1,
  modality: "minor",
  targetResults: []
});
assert.ok(cards.at(-1).content.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"));
assert.ok(!cards.at(-1).content.includes('<img src=x onerror="alert(1)">'),
  "untrusted line text cannot create a live HTML element");
__setSw25ActionEconomyBindingSourceForTests(null);

console.log("=== M23 owns persistent effects with binding duration and info flags ===");
const caster = new MockActor("m23-caster", "Caster");
const target = new MockActor("m23-target", "Haste Target");
actors.push(caster, target);
const sorcerer = { id: "m23-sorcerer", name: "Sorcerer", system: { level: 5 } };
const haste = {
  id: "m23-haste",
  name: "Haste",
  type: "spell",
  uuid: "Actor.m23-caster.Item.m23-haste",
  system: {
    className: "Sorcerer",
    duration: "2 minutes (12 rounds)",
    target: "character",
    resistance: "cant",
    hasPowerTable: false,
    specialDamageBands: []
  }
};
spells.set(haste.uuid, haste);
assert.equal(hasCastPersistentComponent(haste), true, "the M23 binding opens the persistent-effect gate");
combat = {
  id: "m23-combat",
  round: 1,
  combatants: [{ id: "m23-combatant", actorUuid: caster.uuid, tokenId: "m23-token" }]
};
await createCastEffects({
  spell: haste,
  caster,
  castingClass: sorcerer,
  targetResults: [{ target, resisted: false, excluded: false }],
  successValue: 14,
  successValueSource: "check"
});
assert.equal(target.effects.length, 1, "one persistent effect is created for the affected target");
const effect = target.effects[0];
assert.equal(effect.system.family, "Haste");
assert.equal(effect.system.durationScale, "rounds");
assert.equal(effect.system.initialDuration, 6, "binding duration sets the printed six rounds");
assert.equal(effect.system.remainingDuration, 6);
assert.deepEqual(effect.system.durationAnchor, {
  regime: "casterTurn", edge: "begin", state: "resolved", combatantId: "m23-combatant", tokenId: "m23-token"
});
assert.deepEqual(effect.flags["sw25-taka"].grantedAbility, {
  kind: "action-economy",
  spellName: "Haste",
  citation: "CR III p. 139 (spell entry); CR I p. 139"
});
assert.equal(effect.system.trigger, null, "the informational effect has no automated action trigger");
assert.equal(effect.system.restriction, null, "the informational effect has no action tracker/restriction");

console.log("spell-action-economy.test.mjs: all M23 binding, card and effect assertions passed.");
