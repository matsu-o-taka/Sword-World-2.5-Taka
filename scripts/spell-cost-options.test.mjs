// Sword World 2.5 - pre-cost options engine tests (Phase 11a, M25).
//
// Covers module/rules/spell-cost-options.mjs:
//   - the M25 binding reader (rule-validated rows only),
//   - the Summon Fairy family matcher (name table),
//   - the option-gating predicate (what triggers the pre-cost dialog),
//   - per-kind cost resolution and affordability blocks,
//   - the settlement (stone spend + caster MP deduction).
//
// The cast-flow wiring itself lives in spell-cast-costs.test.mjs (Task 5).

import assert from "node:assert/strict";

// ── Global Foundry environment mock (before any module import) ─────────────
// Minimal: the settle path imports deductCastMP from rules/spell-cast.mjs,
// whose module graph touches the same globals the spell-cast harness mocks.

const uiMessages = [];
globalThis.Roll = class MockRoll {
  constructor(formula) { this.formula = formula; }
  async evaluate() { this.total = 0; this.diceTotal = 0; return this; }
  async toMessage() {}
};
globalThis.ChatMessage = {
  getSpeaker({ actor } = {}) { return { actor }; },
  async create() { return { id: "mock" }; }
};
globalThis.fromUuid = async () => null;
globalThis.Hooks = { on() {}, callAll() {} };
globalThis.ui = {
  notifications: {
    warn(message) { uiMessages.push({ kind: "warn", message }); },
    info() {}, error() {}
  }
};
globalThis.foundry = {
  applications: { api: { DialogV2: class {} } },
  data: { ActiveEffectTypeDataModel: class {} },
  utils: {
    escapeHTML: value => String(value ?? ""),
    randomID() { return `r${Math.random().toString(36).slice(2, 12)}`; }
  }
};
globalThis.game = {
  user: { isGM: true, id: "gm-user", targets: [] },
  actors: [],
  items: { get: () => null },
  users: { get activeGM() { return { id: "gm-user" }; } },
  socket: { async emit() {}, on() {} },
  get combat() { return null; },
  combats: { get: () => null }
};
globalThis.canvas = { tokens: { placeables: [] } };

// ── Fixtures ───────────────────────────────────────────────────────────────

function makeStone(id, name, stored) {
  return {
    type: "makoStone",
    id,
    name,
    system: { mp: { value: stored, max: stored } },
    updates: [],
    deleted: false,
    async update(data) {
      this.updates.push(data);
      this.system.mp.value = data["system.mp.value"];
    },
    async delete() { this.deleted = true; }
  };
}

function makeActor(name, mp, items = []) {
  return {
    name,
    type: "character",
    items,
    flags: {},
    system: { mp: { value: mp, max: mp }, hp: { value: 20, max: 20 } },
    getFlag(scope, key) { return this.flags[`${scope}:${key}`]; },
    async setFlag(scope, key, value) { this.flags[`${scope}:${key}`] = value; return this; },
    async unsetFlag(scope, key) { delete this.flags[`${scope}:${key}`]; return this; },
    async update(data) {
      if (data["system.mp.value"] !== undefined) this.system.mp.value = data["system.mp.value"];
      return this;
    }
  };
}

const spell = (name, mpCost, extraSystem = {}) => ({ type: "spell", name, system: { mpCost, ...extraSystem } });

// ── Module under test ──────────────────────────────────────────────────────

const engine = await import("../module/rules/spell-cost-options.mjs");
const mako = await import("../module/rules/mako-stones.mjs");

console.log("=== 1. M25 binding reader ===");

// Real catalog: Fist of God carries the promoted mode-dialog row.
const fistBinding = engine.sw25SpellCostBinding(spell("Fist of God", 6));
assert.ok(fistBinding, "Fist of God has an M25 cost binding");
assert.equal(fistBinding.kind, "mode-dialog", "Fist of God binding is the mode dialog");
assert.deepEqual(fistBinding.modes.map(mode => mode.cost), [8, 10, 12],
  "Fist of God modes are Minor 8 / Major 10 / Ancient 12");

// A test-only override mirrors the removal reader's injection hook.
const autoEntry = {
  name: "Hooked Spell",
  mechanics: [{ id: "M25", reviewState: "auto", provisional: true, params: { kind: "extra" } }]
};
const noM25Entry = {
  name: "Hooked Spell",
  mechanics: [{ id: "M01", reviewState: "rule-validated", provisional: false, params: {} }]
};
engine.__setSw25CostBindingSourceForTests(item => {
  if (item?.name === "Hooked Spell") return autoEntry;
  if (item?.name === "Plain Hooked") return noM25Entry;
  if (item?.name === "Hooked Fist") {
    return {
      name: "Hooked Fist",
      mechanics: [{ id: "M25", reviewState: "rule-validated", provisional: false, params: { kind: "fixed" } }]
    };
  }
  return null;
});
assert.equal(engine.sw25SpellCostBinding(spell("Hooked Spell", 3)), null,
  "an auto M25 row is inert (binding reader returns null)");
assert.equal(engine.sw25SpellCostBinding(spell("Plain Hooked", 3)), null,
  "a spell without an M25 row has no cost binding");
assert.deepEqual(engine.sw25SpellCostBinding(spell("Hooked Fist", 3)), { kind: "fixed" },
  "a rule-validated M25 row's params come through");
engine.__resetSw25CostBindingSourceForTests();

console.log("=== 2. Summon Fairy family matcher ===");

const familyNames = [
  ["Summon Fairy", 5], ["Summon Fairy II", 5], ["Summon Fairy III", 5],
  ["Summon Fairy IV", 5], ["Summon Fairy V", 5], ["Summon Fairy VI", 5],
  ["Summon Fairy VII", 5], ["Fairy Lord", 10]
];
for (const [name, requirement] of familyNames) {
  const family = engine.sw25SummonFairyFamilyForSpell(spell(name, 6));
  assert.ok(family, `${name} matches the Summon Fairy family`);
  assert.equal(family.requirement, requirement, `${name} requires ${requirement} MP of sacrifice`);
}
assert.equal(engine.sw25SummonFairyFamilyForSpell(spell("Summon Fairies", 6)), null,
  "'Summon Fairies' is not the family");
assert.equal(engine.sw25SummonFairyFamilyForSpell(spell("Fairy Wish", 6)), null,
  "'Fairy Wish' is not the family");

console.log("=== 3. Option gating (sw25SpellHasCostOptions) ===");

// Binding-driven: every in-scope option spell offers options.
for (const name of ["Fist of God", "Transfer Mana", "Nature's Reprisal", "Avoid Fairy",
  "Mitigate Fairy", "Multiple Actor/Crash Bear", "Summon Fairy IV", "Fairy Lord"]) {
  assert.equal(engine.sw25SpellHasCostOptions(spell(name, 6), makeActor("C", 0)), true,
    `${name} offers pre-cost options from its binding`);
}

// Stones-only trigger: a plain costed spell with a usable stone.
const plainSpell = spell("Made-Up Spell", 6);
assert.equal(engine.sw25SpellHasCostOptions(plainSpell, makeActor("C", 0, [makeStone("s1", "Stone", 5)])), true,
  "a plain costed spell with a usable stone offers options");
assert.equal(engine.sw25SpellHasCostOptions(plainSpell, makeActor("C", 0)), false,
  "a plain costed spell with no stones offers nothing");
assert.equal(engine.sw25SpellHasCostOptions(spell("Free Spell", 0), makeActor("C", 0)), false,
  "a 0-cost spell without bindings offers nothing");

// Fixed-kind bindings behave like plain: no binding-driven trigger...
const slashSpell = spell("Slash Image", 9);
assert.equal(engine.sw25SpellHasCostOptions(slashSpell, makeActor("C", 0)), false,
  "a fixed-kind spell without a stone offers nothing");
// ...but the mako selector still applies when a usable stone exists.
assert.equal(engine.sw25SpellHasCostOptions(slashSpell, makeActor("C", 0, [makeStone("s1", "Stone", 2)])), true,
  "a fixed-kind spell with a usable stone offers the mako selector");
let fixedBindingDialog = null;
const fixedStone = makeStone("fixed-stone", "Fixed Spell Stone", 9);
const fixedCaster = makeActor("Fixed Caster", 0, [fixedStone]);
const fixedDeclaration = await engine.sw25BuildCastOptionDialog({
  actor: fixedCaster,
  spell: slashSpell,
  targets: [],
  env: {
    DialogV2: {
      async wait(options) {
        fixedBindingDialog = options;
        return {
          form: {
            querySelector(name) {
              if (!fixedBindingDialog.content.includes(name.slice(1, -1))) return null;
              const values = {
                '[name="sw25-general-stone"]': { value: "fixed-stone" },
                '[name="sw25-general-amount"]': { value: "9" }
              };
              return values[name] ?? null;
            }
          }
        };
      }
    }
  }
});
assert.ok(fixedBindingDialog?.content.includes('name="sw25-general-stone"'),
  "a fixed-binding spell with a usable stone renders the general mako selector");
assert.deepEqual(fixedDeclaration.castOptions.mako, { stoneId: "fixed-stone", amount: 9 },
  "the fixed-binding declaration transports its chosen mako draw");
const fixedSettlement = engine.sw25ValidateCastCost({
  actor: fixedCaster,
  spell: slashSpell,
  targets: [],
  castOptions: fixedDeclaration.castOptions
});
assert.equal(fixedSettlement.ok, true,
  "a fixed-cost spell with insufficient caster MP can pay from the general mako selector");
assert.deepEqual(
  { cost: fixedSettlement.cost, mako: fixedSettlement.mako, casterMp: fixedSettlement.casterMp },
  { cost: 9, mako: 9, casterMp: 0 }
);

// Promise Circle exclusion (CR III p. 149: mako stones cannot pay it).
const promiseCircle = spell("Promise Circle", 5);
assert.equal(
  engine.sw25SpellHasCostOptions(promiseCircle, makeActor("C", 0, [makeStone("s1", "Stone", 9)])),
  false,
  "Promise Circle never offers the mako selector");

console.log("=== 4. Per-kind cost resolution and blocks ===");

// Hook synthetic bindings for the per-kind table.
engine.__setSw25CostBindingSourceForTests(item => {
  const table = {
    "Hook Modes": { kind: "mode-dialog", modes: [
      { id: "minor", cost: 8 }, { id: "major", cost: 10 }, { id: "ancient", cost: 12 }
    ] },
    "Hook Extra": { kind: "extra", base: 1, extraMax: 20 },
    "Hook Variant": { kind: "variant", variants: [
      { id: "neg", cost: 14, default: true }, { id: "temporary", cost: 21 }
    ] },
    "Hook Target Level": { kind: "target-level" },
    "Hook Target Sum": { kind: "target-level", sumWithTargetsMetamagic: true },
    "Hook Base Plus": { kind: "base-plus-target-level", base: 10, mpSaveOnComputedBase: true }
  };
  const params = table[item?.name];
  return params
    ? { name: item.name, mechanics: [
        { id: "M25", reviewState: "rule-validated", provisional: false, params }
      ] }
    : null;
});

const lvl = level => ({ name: `T${level}`, system: { level } });

// mode dialog
assert.equal(engine.sw25ValidateCastCost({
  actor: makeActor("C", 20), spell: spell("Hook Modes", 6),
  targets: [], castOptions: { mode: "ancient" }
}).cost, 12, "mode ancient costs 12");
assert.equal(engine.sw25ValidateCastCost({
  actor: makeActor("C", 20), spell: spell("Hook Modes", 6),
  targets: [], castOptions: { mode: "minor" }
}).cost, 8, "mode minor costs 8");
assert.equal(engine.sw25ValidateCastCost({
  actor: makeActor("C", 20), spell: spell("Hook Modes", 6),
  targets: [], castOptions: { mode: "major" }
}).cost, 10, "mode major costs 10");
assert.equal(engine.sw25ValidateCastCost({
  actor: makeActor("C", 20), spell: spell("Hook Modes", 6),
  targets: [], castOptions: {}
}).ok, false, "a mode spell without a chosen mode blocks");

// extra
for (const [extra, want] of [[0, 1], [5, 6], [20, 21], [25, 21], [-5, 1]]) {
  assert.equal(engine.sw25ValidateCastCost({
    actor: makeActor("C", 30), spell: spell("Hook Extra", 1),
    targets: [], castOptions: { extra }
  }).cost, want, `extra ${extra} costs ${want}`);
}

// variant
assert.equal(engine.sw25ValidateCastCost({
  actor: makeActor("C", 30), spell: spell("Hook Variant", 14),
  targets: [], castOptions: { variant: "neg" }
}).cost, 14, "variant neg costs 14");
assert.equal(engine.sw25ValidateCastCost({
  actor: makeActor("C", 30), spell: spell("Hook Variant", 14),
  targets: [], castOptions: { variant: "temporary" }
}).cost, 21, "variant temporary costs 21");
assert.equal(engine.sw25ValidateCastCost({
  actor: makeActor("C", 30), spell: spell("Hook Variant", 14),
  targets: [], castOptions: {}
}).ok, false, "a variant spell without a choice blocks");

// target-level
assert.equal(engine.sw25ValidateCastCost({
  actor: makeActor("C", 30), spell: spell("Hook Target Level", 0),
  targets: [lvl(3)], castOptions: {}
}).cost, 3, "target-level with level 3 costs 3");
assert.equal(engine.sw25ValidateCastCost({
  actor: makeActor("C", 30), spell: spell("Hook Target Sum", 0),
  targets: [lvl(3), lvl(2)], castOptions: {}
}).cost, 5, "target-level with Targets sum 3+2 costs 5");
assert.equal(engine.sw25ValidateCastCost({
  actor: makeActor("C", 30), spell: spell("Hook Target Level", 0),
  targets: [{ name: "NoLevel", system: {} }], castOptions: {}
}).ok, false, "a target without a usable level blocks");

// base-plus-target-level with the MP Save adjustment
const basePlus = (adjustment, level = 3) => engine.sw25ValidateCastCost({
  actor: makeActor("C", 40), spell: spell("Hook Base Plus", 0),
  targets: [lvl(level)], castOptions: { mpSaveAdjustment: adjustment }
});
assert.equal(basePlus(0).cost, 13, "base 10 + level 3, no adjustment → 13");
assert.equal(basePlus(3).cost, 10, "adjustment 3 → 10");
assert.equal(basePlus(-2).cost, 15, "adjustment -2 (an increase) → 15");
assert.equal(basePlus(99).cost, 0, "adjustment 99 clamps the cost at 0");

// fixed / plain read the spell's own mpCost
engine.__resetSw25CostBindingSourceForTests();
assert.equal(engine.sw25ValidateCastCost({
  actor: makeActor("C", 30), spell: spell("Fast Pain", 2), targets: [], castOptions: {}
}).cost, 2, "Fast Pain's fixed cost is 2");
assert.equal(engine.sw25ValidateCastCost({
  actor: makeActor("C", 30), spell: spell("Slash Image", 9), targets: [], castOptions: {}
}).cost, 9, "Slash Image's fixed cost is 9");
assert.equal(engine.sw25ValidateCastCost({
  actor: makeActor("C", 30), spell: spell("Made-Up", 6), targets: [], castOptions: {}
}).cost, 6, "a plain spell costs its own mpCost");

// affordability: plain, 0 MP, no stone, cost 6 → block
const blocked = engine.sw25ValidateCastCost({
  actor: makeActor("C", 0), spell: spell("Made-Up", 6), targets: [], castOptions: {}
});
assert.equal(blocked.ok, false, "0 MP with no stone blocks");
assert.match(blocked.reason, /does not have enough MP/, "the block names the MP shortfall");

// affordability: family (R 5, cost 6)
const familySpell = spell("Summon Fairy", 6);
const familyCase = (mp, stored) => engine.sw25ValidateCastCost({
  actor: makeActor("C", mp, [makeStone("st", "Stone", stored)]),
  spell: familySpell, targets: [], castOptions: { stoneId: "st" }
});
assert.equal(familyCase(4, 5).ok, false, "stone 5: contribution 0, caster 6 > 4 → block");
assert.equal(familyCase(4, 6).ok, false, "stone 6: caster 5 > 4 → block");
const okFamily = familyCase(0, 11);
assert.equal(okFamily.ok, true, "stone 11 with caster 0: contribution 6, caster 0 → ok");
assert.deepEqual({ cost: okFamily.cost, mako: okFamily.mako, casterMp: okFamily.casterMp },
  { cost: 6, mako: 6, casterMp: 0 }, "the family settlement numbers travel");

// family without a qualifying stone
const noStone = engine.sw25ValidateCastCost({
  actor: makeActor("C", 30, [makeStone("st", "Stone", 3)]),
  spell: familySpell, targets: [], castOptions: { stoneId: "st" }
});
assert.equal(noStone.ok, false, "a stone below the requirement blocks");
assert.match(noStone.reason, /requires a mako stone holding at least 5 MP/,
  "the family block names the requirement");

// family with no stone at all
const zeroStone = engine.sw25ValidateCastCost({
  actor: makeActor("C", 30), spell: familySpell, targets: [], castOptions: {}
});
assert.equal(zeroStone.ok, false, "the family without a stone blocks");

// general mako: the declared amount covers the shortfall
const withStone = engine.sw25ValidateCastCost({
  actor: makeActor("C", 4, [makeStone("st", "Stone", 5)]),
  spell: spell("Made-Up", 6), targets: [],
  castOptions: { mako: { stoneId: "st", amount: 2 } }
});
assert.equal(withStone.ok, true, "4 MP + 2 drawn from the stone covers 6");
assert.deepEqual({ cost: withStone.cost, mako: withStone.mako, casterMp: withStone.casterMp },
  { cost: 6, mako: 2, casterMp: 4 }, "the general settlement numbers travel");

// general mako: overdraw is clamped to the stored amount
const clampedDraw = engine.sw25ValidateCastCost({
  actor: makeActor("C", 5, [makeStone("st", "Stone", 1)]),
  spell: spell("Made-Up", 6), targets: [],
  castOptions: { mako: { stoneId: "st", amount: 99 } }
});
assert.equal(clampedDraw.ok, true, "the clamped draw still covers the cost");
assert.equal(clampedDraw.mako, 1, "the draw clamps to the stone's store");

console.log("=== 5. Settlement ===");

// Family: the stone is ALWAYS consumed (sacrifice + contribution drawn).
{
  const actor = makeActor("C", 20, [makeStone("st", "Stone", 8)]);
  const settlement = engine.sw25ValidateCastCost({
    actor, spell: familySpell, targets: [], castOptions: { stoneId: "st" }
  });
  const result = await engine.sw25SettleCastCost({ actor, spell: familySpell, castOptions: {}, settlement });
  assert.deepEqual(result, { total: 6, mako: 3, casterMp: 3, stoneName: "Stone" },
    "the family settlement reports the split");
  assert.equal(actor.items[0].deleted, true, "the family always consumes the stone");
  assert.deepEqual(actor.items[0].updates, [{ "system.mp.value": 0 }],
    "the sacrifice + contribution are drawn from the stone");
  assert.equal(actor.system.mp.value, 17, "the caster pays only casterMp");
}

// General: a partial draw keeps the stone.
{
  const actor = makeActor("C", 20, [makeStone("st", "Stone", 5)]);
  const settlement = engine.sw25ValidateCastCost({
    actor, spell: spell("Made-Up", 6), targets: [],
    castOptions: { mako: { stoneId: "st", amount: 3 } }
  });
  const result = await engine.sw25SettleCastCost({ actor, spell: spell("Made-Up", 6), castOptions: {}, settlement });
  assert.deepEqual(result, { total: 6, mako: 3, casterMp: 3, stoneName: "Stone" },
    "the general settlement reports the split");
  assert.equal(actor.items[0].deleted, false, "a partial draw keeps the stone");
  assert.deepEqual(actor.items[0].updates, [{ "system.mp.value": 2 }], "only the drawn MP leave the stone");
  assert.equal(actor.system.mp.value, 17, "the caster pays the remainder");
}

// applyCost false: nothing is paid — no stone spend, no MP write.
{
  const actor = makeActor("C", 20, [makeStone("st", "Stone", 8)]);
  const settlement = engine.sw25ValidateCastCost({
    actor, spell: familySpell, targets: [], castOptions: { stoneId: "st" }
  });
  await engine.sw25SettleCastCost({ actor, spell: familySpell, castOptions: {}, settlement, applyCost: false });
  assert.equal(actor.system.mp.value, 20, "applyCost false performs no MP write");
  assert.deepEqual(actor.items[0].updates, [], "applyCost false never touches the stone");
  assert.equal(actor.items[0].deleted, false, "applyCost false never deletes the stone");
}

console.log("spell-cost-options.test.mjs: OK - cost options engine assertions passed");
