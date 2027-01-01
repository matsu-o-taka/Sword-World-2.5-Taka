// Sword World 2.5 - centralized Spellcasting flow tests.
//
// Exercises the COMPLETE cast operation of rules/spell-cast.mjs end to end
// (Core Rulebook I pp. 159-175), with the real effect service underneath:
//   - Ordinary Major Action cast with effective Magic Power; the SV is
//     computed ONCE from the natural 2d6 + Magic Power and never re-derived.
//   - Natural double 1: automatic failure — MP stay spent, no effects, no
//     damage, the card offers the voluntary Automatic Failure registration.
//   - Natural double 6: automatic success and +5 SV.
//   - A modified total of 12 built WITHOUT a natural double 6 never adds
//     the +5.
//   - Minor Action (⏩) and Combat Preparation (△): no check, SV 0, separate
//     flows; the preparation is once per name.
//   - Resistances: Neg/Half per target with different outcomes (characters
//     roll Willpower or Fortitude; monsters resolve the selected X(Y) stat
//     passively or actively, with automatic results); Optional decisions and
//     strict ties remain independent per target.
//   - Instant/X persistent components are created at CAST time (SV 0 for
//     the no-check modalities), never for a resisted target, and never by
//     the damage path; a Power Table fumble never cancels them.
//   - The Power Table damage transports the AUTHENTIC cast SV and never
//     derives one; a fumble of the table is only a damage fumble.
//   - Automatic Failure registration is voluntary (button, no auto counter,
//     no auto experience).

import assert from "node:assert/strict";
import { sw25SpellEquipmentEnchantment, sw25SpellEquipmentEnchantmentPair } from "../module/rules/equipment-enchantments.mjs";
import { sw25SpellTrigger } from "../module/rules/spell-riders.mjs";
import { resolveSw25Stacking } from "../module/effects/stacking-resolver.mjs";

// ── Global Foundry environment mock (before any module import) ─────────────

let rollQueue = [];
const chatCreations = [];
const rollMessages = [];
const dialogV2Calls = [];
const dialogV2Answers = [];
const dialogV2DeclarationAnswers = [];
const socketEmissions = [];
const registeredHooks = new Map();

class MockRoll {
  constructor(formula) {
    this.formula = formula;
    this.dice = [];
  }

  async evaluate() {
    const script = rollQueue.shift();
    assert.ok(script, `No scripted roll for "${this.formula}" (queue empty)`);
    this.dice = [{ results: script.map(value => ({ result: value, active: true })) }];
    // Foundry's Roll.total is the FULL formula total: the natural dice plus
    // every constant modifier in the formula (e.g. "2d6 + 6"). The natural
    // dice alone stay available on this.dice for the automatic-result
    // detection, exactly like the real Roll.
    const diceSum = script.reduce((sum, value) => sum + value, 0);
    const constants = String(this.formula)
      .replace(/\d*d\d+/gi, " ")
      .match(/[+-]?\d+/g) ?? [];
    this._total = diceSum + constants.reduce((sum, term) => sum + Number(term), 0);
    this._diceTotal = diceSum;
    return this;
  }

  get total() { return this._total; }
  get diceTotal() { return this._diceTotal; }

  async toMessage(message) { rollMessages.push({ formula: this.formula, total: this.total, message }); }
}

MockRoll.messages = rollMessages;

let nextMockId = 1;

class MockEffect {
  constructor(data) {
    Object.assign(this, data);
    this.id = data.id ?? `ef-${nextMockId++}`;
    this.system = data.system ?? {};
  }
  async delete() {
    const owner = actorsCollection.find(actor => actor.effects.includes(this));
    if (owner) owner.effects = owner.effects.filter(effect => effect !== this);
    return this;
  }
}

class MockItemCollection extends Array {
  get(id) { return this.find(item => item.id === id) ?? null; }
}

class MockActor {
  constructor(id, name, system = {}) {
    this.id = id;
    this.uuid = `Actor.${id}`;
    this.name = name;
    this.type = system.type ?? "character";
    this.isOwner = true;
    this.items = MockItemCollection.from(system.items ?? []);
    this.effects = [];
    this.flags = {};
    this.system = system;
  }
  getFlag(scope, key) { return this.flags[`${scope}:${key}`]; }
  async setFlag(scope, key, value) { this.flags[`${scope}:${key}`] = value; return this; }
  async unsetFlag(scope, key) { delete this.flags[`${scope}:${key}`]; return this; }
  async createEmbeddedDocuments(type, dataArray) {
    const created = [];
    for (const data of dataArray) {
      const effect = new MockEffect({ ...data, id: `ef-${nextMockId++}` });
      this.effects.push(effect);
      created.push(effect);
    }
    return created;
  }
  async deleteEmbeddedDocuments(type, ids) {
    const removed = [];
    for (const id of ids) {
      const effect = this.effects.find(candidate => candidate.id === id);
      if (effect) removed.push(effect);
    }
    this.effects = this.effects.filter(effect => !removed.includes(effect));
    return removed;
  }
  async update(changes) { applyFlattened(this, changes); return this; }
}

function applyFlattened(target, changes) {
  for (const [key, value] of Object.entries(changes)) {
    const path = key.split(".");
    let node = target;
    for (const part of path.slice(0, -1)) node = node[part] ?? (node[part] = {});
    node[path.at(-1)] = value;
  }
}

const actorsCollection = [];
const spellCollection = new Map();
let gameTargets = [];
let combatState = null;

globalThis.Roll = MockRoll;
globalThis.ChatMessage = {
  getSpeaker({ actor } = {}) { return { actor }; },
  async create(data) {
    chatCreations.push(data);
    return { id: `create-${chatCreations.length}` };
  }
};
globalThis.fromUuid = async uuid => spellCollection.get(uuid)
  ?? actorsCollection.find(a => a.uuid === uuid) ?? null;
globalThis.Hooks = {
  on(name, fn) {
    const list = registeredHooks.get(name) ?? [];
    list.push(fn);
    registeredHooks.set(name, list);
  }
};
globalThis.ui = {
  notifications: {
    warn(message) { uiMessages.push({ kind: "warn", message }); },
    info() {},
    error() {}
  }
};
const uiMessages = [];
globalThis.foundry = {
  applications: {
    api: {
      DialogV2: class MockDialogV2 {
        static async wait(config) {
          dialogV2Calls.push(config);
          if (config.window?.title?.includes("Choose garment")) {
            const answer = dialogV2DeclarationAnswers.shift() ?? {};
            const defaultUuid = String(config.content ?? "")
              .match(/name="itemUuid" value="([^"]+)"[^>]*checked/)?.[1] ?? "";
            const form = {
              elements: {
                itemUuid: { value: answer.itemUuid ?? defaultUuid }
              }
            };
            const buttonConfig = config.buttons.find(button => button.action === "choose");
            const button = {
              closest: selector => selector === "dialog"
                ? { querySelector: query => query === "form" ? form : null }
                : null
            };
            return buttonConfig.callback(null, button);
          }
          if (config.window?.title?.includes("Declare enchantment")) {
            const answer = dialogV2DeclarationAnswers.shift() ?? {};
            const defaultDullTarget = String(config.content ?? "")
              .match(/name="dullTargetUuid" value="([^"]+)"[^>]*checked/)?.[1] ?? "";
            const form = {
              elements: {
                element: { value: answer.element ?? "" },
                combatStyleId: { value: answer.combatStyleId ?? "" },
                dullTargetUuid: { value: answer.dullTargetUuid ?? defaultDullTarget }
              }
            };
            const buttonConfig = config.buttons.find(button => button.action === "declare");
            const button = {
              form: null,
              closest: selector => selector === "dialog"
                ? { querySelector: query => query === "form" ? form : null }
                : null
            };
            return buttonConfig.callback(null, button);
          }
          if (dialogV2Answers.length) return dialogV2Answers.shift();
          return "passive";
        }
      }
    }
  },
  data: { ActiveEffectTypeDataModel: class ActiveEffectTypeDataModelStub {} },
  utils: {
    escapeHTML: value => String(value ?? ""),
    randomID() { return `r${Math.random().toString(36).slice(2, 12)}`; }
  }
};

// The effect service and relay enforce GM authority, so the tests need to
// switch client role on demand (default: GM, the normal headless case).
let mockUserIsGM = true;
let mockActiveGm = { id: "gm-user" };

globalThis.game = {
  get user() {
    return { get isGM() { return mockUserIsGM; }, id: "gm-user", get targets() { return gameTargets; } };
  },
  actors: actorsCollection,
  items: { get: uuid => spellCollection.get(uuid) ?? null },
  get targets() { return gameTargets; },
  users: { get activeGM() { return mockActiveGm; } },
  socket: {
    async emit(_channel, payload) { socketEmissions.push(payload); },
    on() {}
  },
  get combat() { return combatState; },
  combats: { get: () => null }
};

// The cancellation SERVICE (reached through the relay's local GM execution)
// enumerates token placeables for /Space removal groups.
globalThis.canvas = { tokens: { placeables: [] } };

// ── Fixtures ───────────────────────────────────────────────────────────────

const CLASS = (id, name, level) => ({ type: "class", id, name, system: { level, category: "B", classType: "Wizard" } });
const SPELL = (id, name, system) => {
  const spell = { type: "spell", id, name, system: { className: "Sorcerer", specialDamageBands: [], ...system } };
  spell.uuid = `Actor.caster.Item.${id}`;
  spellCollection.set(spell.uuid, spell);
  return spell;
};

// Caster: Sorcerer 5, Intelligence 12 (bonus 2) → Magic Power 7 (no ledger).
const caster = new MockActor("caster", "Caster", {
  type: "character",
  abilityBases: { mind: 12 },
  abilityAdjustments: {},
  mp: { value: 20, max: 20 },
  hp: { value: 20, max: 20 },
  combat: {},
  items: [CLASS("cls-sorcerer", "Sorcerer", 5)]
});
actorsCollection.push(caster);

const setCombat = () => {
  combatState = {
    id: "combat-1",
    round: 1,
    combatants: [{ id: "cmbt-caster", actorUuid: caster.uuid, tokenId: "tkn-caster", actor: caster }]
  };
};
const clearCombat = () => { combatState = null; };

// Generic Power Table spell, Resistance: Half, Instant/X (2 rounds). The
// area/All shape is deliberate: cases 8 and 10c exercise per-target
// resistance independence against SEVERAL targets, which only a multi-target
// spell may legally do (single-creature Targets declare exactly one target).
const frostWave = SPELL("frost-wave", "Frost Wave", {
  mpCost: 6,
  hasPowerTable: true,
  critical: 10,
  powerTable: { 3: 4, 4: 5, 5: 6, 6: 7, 7: 8, 8: 9, 9: 10, 10: 12, 11: 14, 12: 16 },
  metadata: "Target: 1 area (3m radius)/All\nDuration: Instant/2 rounds\nResistance: Half",
  target: { type: "area", areaCount: 1, radius: 3, selection: "all", maxTargets: null },
  duration: "Instant/2 rounds",
  resistance: "half"
});

// Same Half/Damage route, with the structured defensive characteristic set
// to Fortitude. This must change only the target defense, not the outcome rules.
const fortitudeWave = SPELL("fortitude-wave", "Fortitude Wave", {
  ...frostWave.system,
  metadata: "Target: 1 area (3m radius)/All\nDuration: Instant/2 rounds\nResistance: Fortitude/Half",
  resistance: "half",
  usesFortitude: true
});

// Unresistable self-buff, Instant/X (3 rounds), ⏩ Minor Action.
const quickShield = SPELL("quick-shield", "⏩Quick Shield", {
  mpCost: 4,
  hasPowerTable: false,
  metadata: "Target: Self\nDuration: Instant/3 rounds\nResistance: Can't",
  target: "caster",
  duration: "Instant/3 rounds",
  resistance: "cant",
  minorAction: true
});

// Same spell without the ⏩ marker (to prove the marker is required).
const quickShieldCopy = SPELL("quick-shield-copy", "Quick Shield", {
  mpCost: 4,
  metadata: "Target: Self\nDuration: Instant/3 rounds\nResistance: Can't",
  target: "caster",
  duration: "Instant/3 rounds",
  resistance: "cant"
});

// △ Combat Preparation spell, Instant/X (2 turns).
const wardSigil = SPELL("ward-sigil", "△Ward Sigil", {
  mpCost: 5,
  metadata: "Target: Self\nDuration: Instant/2 turns\nResistance: Can't",
  target: "caster",
  duration: "Instant/2 turns",
  resistance: "cant",
  combatPreparation: true
});

// Neg spell with a persistent part, for resisted/created-per-target checks.
const venomMark = SPELL("venom-mark", "Venom Mark", {
  mpCost: 8,
  hasPowerTable: false,
  metadata: "Target: 1 area (3m radius)/All\nDuration: Instant/3 rounds\nResistance: Negates\nType: Poison",
  target: { type: "area", areaCount: 1, radius: 3, selection: "all", maxTargets: null },
  duration: "Instant/3 rounds",
  resistance: "neg",
  damageType: { nature: null, attribute: "Poison" }
});

// Simple non-persistent damage spell, Resistance: Half.
const fireBolt = SPELL("fire-bolt", "Fire Bolt", {
  mpCost: 6,
  hasPowerTable: true,
  critical: 10,
  powerTable: { 3: 4, 4: 5, 5: 6, 6: 7, 7: 8, 8: 9, 9: 10, 10: 12, 11: 14, 12: 16 },
  metadata: "Target: 1 enemy\nDuration: Instant\nResistance: Half",
  target: "character",
  duration: "Instant",
  resistance: "half"
});

// Blade Barrier (CR II p. 132): the promoted rolled-damage trigger binding —
// 30 seconds (3 rounds), Can't. Its trigger rides the persistent component
// and the resolved casting class feeds the per-turn rolled damage.
const bladeBarrier = SPELL("blade-barrier", "Blade Barrier", {
  mpCost: 8,
  hasPowerTable: false,
  metadata: "Target: 1 enemy\nDuration: 30 seconds (3 rounds)\nResistance: Can't",
  target: "character",
  duration: "30 seconds (3 rounds)",
  resistance: "cant"
});

// ⏩Blade Barrier: the same binding through the Minor Action flow (no check,
// SV 0) — the second production createCastEffects call site.
const minorBladeBarrier = SPELL("minor-blade-barrier", "⏩Blade Barrier", {
  mpCost: 8,
  hasPowerTable: false,
  metadata: "Target: 1 enemy\nDuration: 30 seconds (3 rounds)\nResistance: Can't",
  target: "character",
  duration: "30 seconds (3 rounds)",
  resistance: "cant",
  minorAction: true
});

const healingWater = SPELL("healing-water", "Healing Water", {
  mpCost: 3,
  hasPowerTable: false,
  target: "character",
  duration: "Instant/3 minutes (18 rounds)",
  resistance: "none"
});
const chillingBreath = SPELL("chilling-breath", "Chilling Breath", {
  mpCost: 11,
  hasPowerTable: true,
  critical: 10,
  powerTable: { 3: 1, 4: 2, 5: 3, 6: 4, 7: 5, 8: 6, 9: 7, 10: 8, 11: 9, 12: 10 },
  target: "character",
  duration: "Instant/10 seconds (1 round)",
  resistance: "half",
  damageType: { nature: "magical", attribute: "Water/Ice" }
});

const immortalImage = SPELL("immortal-image", "Immortal Image", {
  mpCost: 14,
  hasPowerTable: true,
  critical: 0,
  powerTable: { 3: 4, 4: 5, 5: 6, 6: 7, 7: 9, 8: 10, 9: 11, 10: 11, 11: 12, 12: 13 },
  target: "character",
  duration: "Instant / 10 seconds (1 round)",
  resistance: null
});

// Freeze — Fairy Magic L14, CR III p. 166: Power 40 + Magic Power Water/Ice,
// Half; -4 on ALL Skill Checks for 10 seconds (1 round). The rider rides the
// same persistent Instant/X component as real `changes` (registry entry).
const freezeSystem = {
  mpCost: 12,
  hasPowerTable: true,
  critical: 10,
  powerTable: { 3: 4, 4: 5, 5: 6, 6: 7, 7: 9, 8: 10, 9: 11, 10: 11, 11: 12, 12: 13 },
  target: "character",
  duration: "Instant/10 seconds (1 round)",
  resistance: "half",
  damageType: { nature: "magical", attribute: "Water/Ice" }
};
const freeze = SPELL("freeze", "Freeze", freezeSystem);
const freezeMarkered = SPELL("freeze-markered", "⏩Freeze", freezeSystem);

const monsterOf = (id, name, willpower, activeCombatRolls) => {
  const monster = new MockActor(id, name, {
    type: "monster",
    willpower,
    combatStyles: [{ id: "s1", style: "Weapon", hp: { value: 20 } }],
    mp: { value: 0 },
    hp: { value: 20 },
    // Omitted by default to exercise combat's established legacy default.
    ...(activeCombatRolls === undefined ? {} : { activeCombatRolls })
  });
  actorsCollection.push(monster);
  return monster;
};

const record = label => console.log(`  ${label}`);

const lastCard = () => chatCreations.at(-1)?.content ?? "";
const cardCount = () => chatCreations.length;
const castCards = () => chatCreations.filter(c => String(c.content ?? "").includes("spell-card"));
const lastCastCard = () => castCards().at(-1)?.content ?? "";
const assertOutcomeBadge = (card, label, className) => {
  assert.ok(
    card.includes(`sw25-spell-outcome-badge ${className}">${label}</span>`),
    `the prominent outcome badge is ${label} (${className})`
  );
};
const assertSingleSv = (card, value) => {
  assert.equal((card.match(new RegExp(`SV ${value}`, "g")) ?? []).length, 1, `SV ${value} appears only in the check explanation`);
};

// Dialog override so each scenario controls Optional decisions without UI.
// Monster defense is configuration-driven and has no dialog override.
const dialogs = {
  askOptional: async (_target, _spell) => dialogs.optionalAnswer ?? false,
  declareEquipmentEnchantment: async ({ elementOptions, sections, pair, targets }) => {
    dialogs.equipmentChoiceCalls = (dialogs.equipmentChoiceCalls ?? 0) + 1;
    if (pair) {
      dialogs.pairCalls = (dialogs.pairCalls ?? 0) + 1;
      dialogs.lastPairTargets = [...(targets ?? [])];
      if (dialogs.equipmentChoiceAnswer === null) return null;
      return { dullTargetUuid: dialogs.equipmentChoiceAnswer ?? targets?.[0]?.uuid };
    }
    if (dialogs.equipmentChoiceAnswer === null) return null;
    return {
      ...(elementOptions ? { element: dialogs.equipmentChoiceAnswer ?? elementOptions[0] } : {}),
      ...(sections?.length > 1 ? { combatStyleId: dialogs.equipmentChoiceAnswer ?? sections[0].id } : {})
    };
  },
  declareCleanClothesGarment: async ({ target, items }) => {
    dialogs.cleanClothesChoiceCalls = (dialogs.cleanClothesChoiceCalls ?? 0) + 1;
    dialogs.cleanClothesCandidates = [...items];
    if (dialogs.cleanClothesChoiceAnswer === null) return null;
    return dialogs.cleanClothesChoiceAnswer ?? items[0]?.uuid ?? null;
  },
  // Dispel Magic declares its target effect BEFORE the roll (T6.1). The
  // default test declaration picks the first eligible candidate; scenarios
  // that need another choice override it.
  declareEffect: async ({ candidates }) => {
    const candidate = candidates[0] ?? null;
    return { selection: candidate ? { actorUuid: candidate.target.uuid, effectId: candidate.effect.id } : null };
  }
};
function resetDialogs() {
  dialogs.optionalAnswer = null;
  dialogs.equipmentChoiceAnswer = undefined;
  dialogs.equipmentChoiceCalls = 0;
  dialogs.pairCalls = 0;
  dialogs.lastPairTargets = undefined;
  dialogs.cleanClothesChoiceAnswer = undefined;
  dialogs.cleanClothesChoiceCalls = 0;
  dialogs.cleanClothesCandidates = undefined;
}

// ── Module imports (after the environment mock) ────────────────────────────

const service = await import("../module/effects/effect-service.mjs");
const spellCastModule = await import("../module/rules/spell-cast.mjs");
const spellDamageModule = await import("../module/rules/spell-damage.mjs");
const criticalModule = await import("../module/rules/critical-failure.mjs");
const deathModule = await import("../module/rules/death-check.mjs");

const { registerSw25StackingResolver, initializeEffectService } = service;
const {
  castSpellAsMajor,
  castSpellAsMinor,
  castSpellInCombatPreparation,
  computeSpellcastingValue,
  deductCastMP,
  getSpellResistance,
  isMinorActionSpell,
  isCombatPreparationSpell,
  parseMonsterResistance,
  prepareSpellCast,
  characterWillpower,
  characterFortitude,
  resolveCastTargets,
  resolveTargetResistance,
  resolveCastingClass,
  spellAlreadyCastInCombatPreparation,
  registerSw25InstantXImmediateHandler,
  registerSw25SpellEffectChanges,
  spellcastingMagicPowerParts
} = spellCastModule;
const { addNaturalPowerMP, expireNaturalPower, rollSpellPowerTableDamage, spellDamageMagicPower } = spellDamageModule;
const { registerAutomaticFailure } = criticalModule;
const { deathCheckModifier } = deathModule;

registerSw25StackingResolver(() => ({ outcome: "accumulate" }));
initializeEffectService();

// ── Pure helpers ───────────────────────────────────────────────────────────

// Resistance reads the structured field (vocabulary + parsing in
// rules/spell-data.mjs, covered by spell-data.test.mjs).
assert.equal(getSpellResistance(frostWave), "half");
assert.equal(getSpellResistance({ system: { resistance: "neg" } }), "neg");
assert.equal(getSpellResistance({ system: { resistance: "cant" } }), "cant");
assert.equal(getSpellResistance({ system: { resistance: "optional" } }), "optional");
assert.equal(getSpellResistance({ system: { resistance: "none" } }), "none");
assert.equal(getSpellResistance({ system: { resistance: "temporary" } }), "temporary");
assert.equal(getSpellResistance({ system: {} }), null);
assert.equal(getSpellResistance({ system: { resistance: "bogus" } }), null);
record("resistance structured field (approved ids, null for absent/bogus)");

// Modality comes from the structured boolean fields (importer-populated).
assert.ok(isMinorActionSpell(quickShield));
assert.ok(!isMinorActionSpell(quickShieldCopy));
assert.ok(isCombatPreparationSpell(wardSigil));
assert.ok(!isCombatPreparationSpell(quickShield));
record("structured minorAction/combatPreparation booleans");

// Pure SV computation: the +5 is a declared automatic-success input, never
// derived from a modified total.
assert.deepEqual(computeSpellcastingValue({ natural: 8, magicPower: 4 }), { natural: 8, magicPower: 4, automaticSuccess: false, successValue: 12 });
assert.deepEqual(computeSpellcastingValue({ natural: 12, magicPower: 4, automaticSuccess: true }), { natural: 12, magicPower: 4, automaticSuccess: true, successValue: 21 });
record("SV computation keeps natural, Magic Power and SV separate");

// Monster X(Y) parsing.
assert.deepEqual(parseMonsterResistance("3 (10)"), { active: 3, passive: 10 });
assert.deepEqual(parseMonsterResistance("-1 (6)"), { active: -1, passive: 6 });
assert.deepEqual(parseMonsterResistance("2"), { active: 2, passive: null });
assert.equal(parseMonsterResistance("garbled"), null);
record("monster X(Y) resistance notation parsed (active/passive)");

// Character resistances: highest class level + ability + their own ledger.
{
  const actor = new MockActor("w1", "Resistance One", {
    items: [CLASS("c1", "Sorcerer", 5)],
    abilityBases: { mind: 13, body: 13 },
    abilityAdjustments: {}
  });
  assert.equal(characterWillpower(actor), 5 + 2, "Willpower = level 5 + Spirit 2");
  assert.equal(characterFortitude(actor), 5 + 2, "Fortitude = level 5 + Vitality 2");
  actor.system.sw25EffectMods = { resistances: { willpower: 1, fortitude: 2 } };
  assert.equal(characterWillpower(actor), 8, "the Willpower ledger adds only to Willpower");
  assert.equal(characterFortitude(actor), 9, "the Fortitude ledger adds only to Fortitude");
  record("character Willpower/Fortitude = highest class level + ability + corresponding ledger");
}

// Clean Clothes must bind the +1 to poison/disease checks and the exact
// actor-owned Item selected at cast time, not to all checks or any garment.
{
  const garment = { type: "equipment", id: "garment-clean", uuid: "Actor.clean-target.Item.garment-clean", name: "Travel Coat", system: {} };
  const actor = new MockActor("clean-target", "Clean Target", {
    items: [CLASS("clean-class", "Fighter", 4), garment],
    abilityBases: { body: 12, mind: 12 },
    abilityAdjustments: {}
  });
  actor.effects.push({
    id: "clean-effect", type: "sw25Effect", name: "Clean Clothes",
    system: { family: "Clean Clothes", cleanClothesItemUuid: garment.uuid }
  });
  assert.equal(characterFortitude(actor, { effectType: "poison" }), 7,
    "the selected garment adds +1 to a poison Fortitude check");
  assert.equal(characterWillpower(actor, { effectType: "disease" }), 7,
    "the selected garment adds +1 to a disease Willpower check");
  assert.equal(characterFortitude(actor, { effectType: "curse" }), 6,
    "unrelated Fortitude checks receive no Clean Clothes bonus");
  assert.equal(characterWillpower(actor, { effectType: null }), 6,
    "checks without a poison/disease effect type receive no Clean Clothes bonus");
  const checkSpell = SPELL("clean-clothes-check", "Poison Ward Probe", {
    resistance: "neg", effectType: "poison", usesFortitude: true
  });
  rollQueue = [[2, 3]];
  const poisonCheck = await resolveCastTargets({
    caster, spell: checkSpell, resistanceType: "neg", successValue: 20, targets: [actor]
  });
  assert.equal(poisonCheck[0].targetTotal, 12,
    "the actual Fortitude resistance roll includes the +1 against poison");
  checkSpell.system.effectType = "curse";
  rollQueue = [[2, 3]];
  const unrelatedCheck = await resolveCastTargets({
    caster, spell: checkSpell, resistanceType: "neg", successValue: 20, targets: [actor]
  });
  assert.equal(unrelatedCheck[0].targetTotal, 11,
    "the actual Fortitude resistance roll excludes unrelated spell effect types");
  actor.items = actor.items.filter(item => item.uuid !== garment.uuid);
  assert.equal(characterFortitude(actor, { effectType: "poison" }), 6,
    "a removed or different garment cannot inherit the selected Item's benefit");
  checkSpell.system.effectType = "poison";
  rollQueue = [[2, 3]];
  const removedGarmentCheck = await resolveCastTargets({
    caster, spell: checkSpell, resistanceType: "neg", successValue: 20, targets: [actor]
  });
  assert.equal(removedGarmentCheck[0].targetTotal, 11,
    "actual resistance checks stop receiving the bonus when the exact Item is no longer owned");
  rollQueue = [];
  rollMessages.length = 0;
  record("Clean Clothes resistance bonus is exact-Item and poison/disease scoped");
}

// skill.all = "all Skill Checks" (CR I pp. 100/114/116-118): every check
// consumer adds it alongside its specific key. Resistance checks
// (Fortitude/Willpower) and the Death Check are Skill Checks too.
{
  const actor = new MockActor("w2", "Frozen One", {
    items: [CLASS("c2", "Fighter", 5)],
    abilityBases: { mind: 12, body: 12 },
    abilityAdjustments: {}
  });
  assert.equal(characterWillpower(actor), 7, "no ledger: 5 + Spirit 2");
  assert.equal(deathCheckModifier(actor), 7, "no ledger: 5 + Vitality 2");
  actor.system.sw25EffectMods = { resistances: { willpower: 1 }, skills: { all: -4 } };
  assert.equal(characterWillpower(actor), 4, "skill.all -4 joins the Willpower check (5+2+1-4)");
  assert.equal(characterFortitude(actor), 3, "skill.all -4 joins the Fortitude check (5+2-4)");
  assert.equal(deathCheckModifier(actor), 3, "skill.all -4 joins the Death Check modifier (5+2-4)");
  record("skill.all rider joins Willpower/Fortitude resistance checks and the Death Check");
}

// spellcastingMagicPowerParts: the Effects row is LOCKED and sums
// skill.all + combat.magicPower — the Spellcasting check is a Skill Check
// (CR I pp. 106/116), so the rider enters the SV through the Magic Power.
{
  const actor = new MockActor("mp1", "Ledger Caster", {
    items: [CLASS("c-mp", "Sorcerer", 5)],
    abilityBases: { mind: 12 },
    abilityAdjustments: {}
  });
  const cls = CLASS("c-mp", "Sorcerer", 5);
  let parts = spellcastingMagicPowerParts(actor, cls);
  assert.equal(parts.length, 3);
  assert.equal(parts[0].label, "Sorcerer level");
  assert.equal(parts[1].label, "Intelligence bonus");
  let row = parts.find(p => p.label === "Effects");
  assert.ok(row, "an Effects row exists");
  assert.equal(row.locked, true, "the Effects row is locked (cannot be toggled/removed)");
  assert.equal(row.enabled, true, "the Effects row is always enabled");
  assert.equal(row.temporary, false);
  assert.equal(row.value, 0, "no ledger: Effects is 0 (total-neutral but visible)");
  actor.system.sw25EffectMods = { combat: { magicPower: 2 }, skills: { all: -4 } };
  parts = spellcastingMagicPowerParts(actor, cls);
  row = parts.find(p => p.label === "Effects");
  assert.equal(row.value, -2, "Effects = skill.all (-4) + combat.magicPower (2)");
  assert.equal(row.locked, true);
  record("spellcastingMagicPowerParts: locked Effects row = skill.all + combat.magicPower");
}

// Phase 10 (M21): the Effects row of the Spellcasting check ALSO carries the
// combat.spellcasting ledger entry (the Banish/Fear 5–9 penalty), while the
// DAMAGE Magic Power composition never reads it (Review Focus 4: no leakage).
{
  const actor = new MockActor("mp2", "Spellcasting Ledger Caster", {
    items: [CLASS("c-mp2", "Sorcerer", 5)],
    abilityBases: { mind: 12 },
    abilityAdjustments: {}
  });
  const cls = CLASS("c-mp2", "Sorcerer", 5);
  actor.system.sw25EffectMods = { combat: { magicPower: 2, spellcasting: -1 }, skills: { all: -4 } };
  const parts = spellcastingMagicPowerParts(actor, cls);
  const row = parts.find(p => p.label === "Effects");
  assert.equal(row.value, -3, "Effects = skill.all (-4) + combat.magicPower (2) + combat.spellcasting (-1)");
  assert.equal(row.locked, true);
  assert.equal(spellDamageMagicPower(actor, cls), 9, "damage Magic Power = class 5 + INT +2 + combat.magicPower 2; combat.spellcasting (-1) NEVER enters");
  record("spellcastingMagicPowerParts: combat.spellcasting joins the SV row; damage Magic Power ignores it");
}

// Pure resistance resolution: ordinary comparison is STRICT (ties resist).
{
  const affected = resolveTargetResistance({ type: "neg", successValue: 15, roll: { dice: [{ results: [{ result: 5, active: true }, { result: 5, active: true }] }], total: 10 } });
  assert.equal(affected.resisted, false, "SV 15 beats total 10");
  const tie = resolveTargetResistance({ type: "neg", successValue: 15, roll: { dice: [{ results: [{ result: 7, active: true }, { result: 8, active: true }] }], total: 15 } });
  assert.equal(tie.resisted, true, "a tie resists (SV must strictly exceed)");
  const autoFail = resolveTargetResistance({ type: "neg", successValue: 5, roll: { dice: [{ results: [{ result: 1, active: true }, { result: 1, active: true }] }], total: 2 } });
  assert.equal(autoFail.resisted, false, "resistance double 1 is an automatic resistance failure");
  assert.equal(autoFail.automaticFailure, true);
  const autoSuccess = resolveTargetResistance({ type: "neg", successValue: 30, roll: { dice: [{ results: [{ result: 6, active: true }, { result: 6, active: true }] }], total: 12 } });
  assert.equal(autoSuccess.resisted, true, "resistance double 6 is an automatic resistance success");
  const passive = resolveTargetResistance({ type: "half", successValue: 10, passiveDifficulty: 10 });
  assert.equal(passive.resisted, true, "SV 10 does not strictly exceed passive 10");
  assert.equal(passive.halfDamage, true, "a resisted Half outcome halves the damage");
  assert.equal(passive.effectsNullified, true, "a resisted Half outcome nullifies extra effects");
  const passiveHit = resolveTargetResistance({ type: "half", successValue: 11, passiveDifficulty: 10 });
  assert.equal(passiveHit.resisted, false);
  assert.equal(passiveHit.halfDamage, false, "a non-resisted Half outcome keeps full damage");
  const temporaryFull = resolveTargetResistance({ type: "temporary", successValue: 15, roll: { dice: [{ results: [{ result: 3, active: true }, { result: 5, active: true }] }], total: 8 } });
  assert.equal(temporaryFull.resisted, false, "a failed Temporary resistance never negates the spell");
  assert.equal(temporaryFull.temporaryResisted, false, "a failed Temporary resistance keeps the full duration");
  const temporaryHeld = resolveTargetResistance({ type: "temporary", successValue: 10, roll: { dice: [{ results: [{ result: 4, active: true }, { result: 6, active: true }] }], total: 10 } });
  assert.equal(temporaryHeld.resisted, false, "a successful Temporary resistance never negates the spell");
  assert.equal(temporaryHeld.temporaryResisted, true, "a successful Temporary resistance clamps the effect to 1 round (CR II p. 128)");
  const optionalReject = resolveTargetResistance({ type: "optional", decision: true });
  assert.equal(optionalReject.resisted, true, "an Optional target that wants to resist automatically succeeds");
  const optionalAccept = resolveTargetResistance({ type: "optional", decision: false });
  assert.equal(optionalAccept.resisted, false);
  record("pure resistance outcomes (strict comparison, automatics, Half, Temporary, Optional)");
}

// Casting class resolution.
assert.equal(resolveCastingClass(caster, fireBolt)?.id, "cls-sorcerer");
record("casting class resolved from the spell assignment");

// Legacy duplicate sheet inputs could persist MP as an array. All casting
// arithmetic and Natural Power writes must use the shared scalar boundary.
{
  const legacyCaster = new MockActor("legacy-array-caster", "Legacy Array Caster", {
    abilityBases: { mind: 12 },
    abilityAdjustments: {},
    mp: { value: [20, 20], max: 20 },
    combat: {},
    items: [CLASS("cls-sorcerer", "Sorcerer", 5)]
  });
  const prepared = prepareSpellCast({ actor: legacyCaster, spell: fireBolt });
  assert.equal(prepared.blocked, false, "an array-valued 20 MP pool still validates against a cost of 6");
  await deductCastMP(legacyCaster, 6, fireBolt);
  assert.equal(legacyCaster.system.mp.value, 14, "casting deducts from normalized MP and repairs the persisted scalar");
  legacyCaster.system.mp.value = [2, 2];
  assert.equal(prepareSpellCast({ actor: legacyCaster, spell: fireBolt }).blocked, true, "normalized insufficient MP blocks the cast");

  legacyCaster.system.mp.value = [20, 20];
  await addNaturalPowerMP(legacyCaster, 5);
  assert.equal(legacyCaster.system.mp.value, 25, "Natural Power adds to normalized MP without NaN");
  assert.equal(await expireNaturalPower(legacyCaster), 5, "the unused Natural Power remainder is expired");
  assert.equal(legacyCaster.system.mp.value, 20, "Natural Power expiry persists a finite scalar");
  record("legacy array MP is normalized for casting and Natural Power");
}

// ── 1. Ordinary Major Action cast: effective Magic Power, SV computed once ──

{
  resetDialogs();
  clearCombat();
  gameTargets = [{ actor: monsterOf("m1", "Goblin", "3 (10)") }];
  rollQueue = [[4, 4]]; // natural 8 → SV 8 + 7 = 15 > passive 10 → affected
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: fireBolt, dialogs });
  assert.equal(result.cast, true);
  assert.equal(result.check.natural, 8);
  assert.equal(result.check.magicPower, 7);
  assert.equal(result.check.automaticFailure, false);
  assert.equal(result.check.automaticSuccess, false);
  assert.equal(result.check.successValue, 15);
  assert.equal(caster.system.mp.value, 14, "MP deducted before the roll (20 - 6)");
  assert.equal(result.targetResults[0].resisted, false, "SV 15 beats the passive difficulty 10");
  assert.equal(result.targetResults[0].mode, "passive", "a missing activeCombatRolls property uses combat's passive default");
  assert.ok(!("activeCombatRolls" in gameTargets[0].actor.system), "the legacy fixture really has no mode property");
  const card = lastCastCard();
  assertOutcomeBadge(card, "SUCCESS", "sw25-spell-outcome-success");
  assert.ok(card.includes("natural 8"), "the natural result is preserved separately");
  assert.ok(card.includes("Magic Power 7"), "the effective Magic Power is preserved separately");
  assert.ok(card.includes("SV 15"), "the SV is computed once from natural + Magic Power");
  assertSingleSv(card, 15);
  assert.ok(card.includes("<strong>Goblin (Willpower 10) affected!</strong> The target takes full damage."), "the passive target shows its actual defense and full damage");
  assert.ok(!card.includes("Passive difficulty"), "the target line omits the internal numerical comparison");
  assert.ok(card.indexOf("sw25-resistance-results") < card.indexOf("sw25-spell-cast-meta"), "target results precede the metadata");
  assert.ok(!card.includes("+5"), "an ordinary cast never adds the automatic +5");
  assert.ok(card.includes("data-success-value=\"15\""), "the Roll Damage button carries the AUTHENTIC cast SV");
  assert.equal(result.mpSpent, 6);
  record("case 1: ordinary Major cast — SV 15 = natural 8 + Magic Power 7, MP spent before the roll");
}

{
  resetDialogs();
  setCombat();
  // The file default stubs the stacking resolver (all other cases predate the
  // engine); the M20 recast contract needs the REAL weaponEnchant policy.
  registerSw25StackingResolver(resolveSw25Stacking);
  caster.system.mp.value = 20;
  const fireWeapon = SPELL("m20-fire", "Fire Weapon", {
    mpCost: 4, target: "character", resistance: "optional", duration: "3 minutes (18 rounds)"
  });
  const target = monsterOf("m20-target", "Enchanted Target", "2 (9)");
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]];
  assert.equal((await castSpellAsMajor({ actor: caster, spell: fireWeapon, dialogs })).cast, true);
  assert.deepEqual(target.effects[0]?.system.equipmentEnchantment,
    { scope: "weapon", magicalWeapon: true, element: "fire", physicalDamageBonus: 2 },
    "the reviewed binding rides the persistent effect as a structured payload");
  assert.equal(target.effects[0].system.durationScale, "rounds", "the printed duration keeps its canonical parse");
  assert.deepEqual(target.effects[0].system.changes, [], "the scoped bonus is not also written to the numeric ledger");
  const original = target.effects[0].id;
  const freshDuration = target.effects[0].system.remainingDuration;
  rollQueue = [[4, 4]];
  await castSpellAsMajor({ actor: caster, spell: fireWeapon, dialogs });
  assert.equal(target.effects.length, 1, "the same-family recast substitutes instead of stacking");
  assert.notEqual(target.effects[0].id, original);
  assert.equal(target.effects[0].system.remainingDuration, freshDuration, "the recast restores the printed duration");
  const sacredWeapon = SPELL("m20-sacred", "†Sacred Weapon", {
    mpCost: 2, target: "character", resistance: "optional", duration: "3 minutes (18 rounds)"
  });
  const sacredTarget = monsterOf("m20-sacred-target", "Sacred Target", "2 (9)");
  gameTargets = [{ actor: sacredTarget }];
  dialogs.optionalAnswer = false;
  rollQueue = [[4, 4]];
  assert.equal((await castSpellAsMajor({ actor: caster, spell: sacredWeapon, dialogs })).cast, true);
  assert.deepEqual(sacredTarget.effects[0]?.system.equipmentEnchantment, {
    scope: "weapon", magicalWeapon: false, physicalDamageBonus: 0,
    conditionalMagicalWeaponTypes: ["barbarous", "undead"],
    conditionalBonus: { types: ["barbarous", "undead"], accuracy: 1, physicalDamage: 2 }
  }, "Sacred Weapon stores its reviewed conditional payload unchanged");
  const viceWeapon = SPELL("m20-vice", "‡Vice Weapon", {
    mpCost: 2, target: "character", resistance: "optional", duration: "3 minutes (18 rounds)"
  });
  const viceTarget = monsterOf("m20-vice-target", "Vice Target", "2 (9)");
  gameTargets = [{ actor: viceTarget }];
  dialogs.optionalAnswer = false;
  rollQueue = [[4, 4]];
  assert.equal((await castSpellAsMajor({ actor: caster, spell: viceWeapon, dialogs })).cast, true);
  assert.deepEqual(viceTarget.effects[0]?.system.equipmentEnchantment, {
    scope: "weapon", magicalWeapon: true, physicalDamageBonus: 0,
    conditionalBonus: { types: ["undead", "humanoid"], accuracy: 1, physicalDamage: 2 }
  }, "Vice Weapon stores unconditional magical treatment and its separate conditional rider");
  const refusing = monsterOf("m20-refuser", "Refusing Target", "2 (9)");
  dialogs.optionalAnswer = true;
  gameTargets = [{ actor: refusing }];
  rollQueue = [[4, 4]];
  await castSpellAsMajor({ actor: caster, spell: fireWeapon, dialogs });
  assert.equal(refusing.effects.length, 0, "an optional rejection never carries the payload");
  resetDialogs();
  gameTargets = [];
  rollQueue = [[4, 4]];
  const targetless = await castSpellAsMajor({ actor: caster, spell: fireWeapon, dialogs });
  assert.equal(targetless.cast, true);
  assert.equal(targetless.mpSpent, 4);
  assert.match(lastCastCard(), /Fire Weapon/);
  assert.equal(target.effects.length, 1, "a targetless cast creates no effect");
  const effectWeapon = SPELL("m20-effect", "Effect Weapon", {
    mpCost: 2, target: "caster", resistance: "cant", duration: "18 rounds"
  });
  caster.system.mp.value = 20;
  dialogs.equipmentChoiceAnswer = "lightning";
  rollQueue = [[4, 4]];
  await castSpellAsMajor({ actor: caster, spell: effectWeapon, dialogs });
  assert.deepEqual(caster.effects.find(effect => effect.system.family === "Effect Weapon")?.system.equipmentEnchantment,
    { scope: "weapon", magicalWeapon: true, physicalDamageBonus: 1, element: "lightning" },
    "Effect Weapon persists exactly the one selected element");
  caster.effects = caster.effects.filter(effect => effect.system.family !== "Effect Weapon");
  const mpBeforeCanceledChoice = caster.system.mp.value;
  dialogs.equipmentChoiceAnswer = null;
  rollQueue = [];
  const canceledElement = await castSpellAsMajor({ actor: caster, spell: effectWeapon, dialogs });
  assert.equal(canceledElement.cast, false);
  assert.equal(canceledElement.cancelled, true);
  assert.equal(caster.system.mp.value, mpBeforeCanceledChoice, "canceling the mandatory element choice costs no MP");
  assert.equal(rollQueue.length, 0, "canceling the choice performs no check");
  dialogs.equipmentChoiceAnswer = "plasma";
  const mpBeforeInvalidChoice = caster.system.mp.value;
  const invalidElement = await castSpellAsMajor({ actor: caster, spell: effectWeapon, dialogs });
  assert.equal(invalidElement.cast, false, "an element outside the binding's closed set is rejected");
  assert.equal(invalidElement.cancelled, true);
  assert.equal(caster.system.mp.value, mpBeforeInvalidChoice, "an invalid element cannot spend MP");

  caster.system.combatStyles = [
    { id: "section-left", section: "Left Head", style: "Bite" },
    { id: "section-right", section: "Right Head", style: "Bite" }
  ];
  caster.system.mp.value = 20;
  const daemonArm = SPELL("m20-daemon", "Daemon's Arm", {
    mpCost: 4, target: "caster", resistance: "optional", duration: "18 rounds"
  });
  dialogs.equipmentChoiceAnswer = null;
  const daemonMpBefore = caster.system.mp.value;
  const daemonCardsBefore = cardCount();
  const canceledDaemon = await castSpellAsMajor({ actor: caster, spell: daemonArm, dialogs });
  assert.equal(canceledDaemon.cast, false);
  assert.equal(canceledDaemon.cancelled, true, `${JSON.stringify(canceledDaemon)} warnings=${JSON.stringify(uiMessages.slice(-3))}`);
  assert.equal(caster.system.mp.value, daemonMpBefore, "canceling section declaration costs no MP");
  assert.equal(cardCount(), daemonCardsBefore, "canceling section declaration posts no cast card");
  dialogs.equipmentChoiceAnswer = "section-left";
  rollQueue = [[4, 4]];
  await castSpellAsMajor({ actor: caster, spell: daemonArm, dialogs });
  assert.deepEqual(caster.effects.find(effect => effect.system.family === "Daemon's Arm")?.system.equipmentEnchantment, {
    scope: "weapon", magicalWeapon: true, element: "energy", physicalDamageBonus: 2,
    defenseBonus: 2, combatStyleId: "section-left"
  }, "Daemon's Arm persists the chosen section identity");
  dialogs.equipmentChoiceAnswer = "section-right";
  rollQueue = [[4, 4]];
  await castSpellAsMajor({ actor: caster, spell: daemonArm, dialogs });
  assert.equal(caster.effects.find(effect => effect.system.family === "Daemon's Arm")?.system.equipmentEnchantment.combatStyleId, "section-right",
    "Daemon's Arm recast carries the new selected section");
  caster.effects = caster.effects.filter(effect => effect.system.family !== "Daemon's Arm");
  caster.system.combatStyles = [{ id: "single-section", section: "Body", style: "Bite" }];
  const daemonChoiceCallsBeforeSingle = dialogs.equipmentChoiceCalls;
  rollQueue = [[4, 4]];
  await castSpellAsMajor({ actor: caster, spell: daemonArm, dialogs });
  const singleSectionPayload = caster.effects.find(effect => effect.system.family === "Daemon's Arm")?.system.equipmentEnchantment;
  assert.equal(singleSectionPayload?.combatStyleId, undefined, "a single-section caster needs no arbitrary section ID");
  assert.equal(dialogs.equipmentChoiceCalls, daemonChoiceCallsBeforeSingle, "a single section does not open a section chooser");
  caster.effects = caster.effects.filter(effect => effect.system.family !== "Daemon's Arm");
  dialogs.equipmentChoiceAnswer = undefined;
  delete caster.system.combatStyles;
  const heatWeapon = SPELL("m20-heat", "Heat Weapon", {
    mpCost: 1, target: "caster", resistance: "cant", duration: "18 rounds"
  });
  rollQueue = [[4, 4]];
  await castSpellAsMajor({ actor: caster, spell: heatWeapon, dialogs });
  const heatEffect = caster.effects.find(effect => effect.system.family === "Heat Weapon");
  assert.deepEqual(heatEffect?.system.equipmentEnchantment,
    { scope: "melee", magicalWeapon: true, element: "fire", physicalDamageBonus: 2 },
    "the melee-scoped enchantment resolves onto the caster only");
  assert.deepEqual(target.effects.map(effect => effect.system.family), ["Fire Weapon"]);
  record("case 1b: M20 — structured payload, recast substitution, optional reject, targetless payment, caster-only scope");
  caster.effects = caster.effects.filter(effect => effect !== heatEffect);
  caster.system.mp.value = 14;
  registerSw25StackingResolver(() => ({ outcome: "accumulate" }));
}

assert.equal(sw25SpellEquipmentEnchantment("Magic Bolt"), null, "unrelated spells carry no enchantment payload");
assert.deepEqual(sw25SpellEquipmentEnchantment("Effect Weapon"),
  { scope: "weapon", magicalWeapon: true, physicalDamageBonus: 1 }, "Effect Weapon exposes its reviewed base payload");
assert.deepEqual(sw25SpellEquipmentEnchantment("Vampiric Weapon"), {
  scope: "melee",
  magicalWeapon: true,
  element: "curse",
  physicalDamageBonus: 0,
  physicalDamageNature: "physical",
  recoverHpFromDamageDealt: true
}, "Vampiric Weapon exposes the reviewed melee/curse/physical recovery payload");
assert.deepEqual(sw25SpellEquipmentEnchantment("Resistant Clothes"), {
  scope: "armour", requiresEquipped: true, metallic: false,
  defenseBonus: 1, eligibleSpellDamageReduction: 1
}, "Resistant Clothes exposes its reviewed armor-aware payload");
assert.deepEqual(sw25SpellTrigger("Resistant Clothes"), {
  event: "damageTaken", kind: "reduce", amount: 1, damageTypes: ["magical"],
  sourceTypes: null, excludedEffectTypes: ["poison", "disease", "curse", "psychic"],
  uses: null, skipIfNoActions: null, castingClassId: null
}, "Resistant Clothes exposes the reviewed M14 filter without a uses limit");
{
  const previousMp = caster.system.mp.value;
  const spell = SPELL("m20-vampiric", "Vampiric Weapon", {
    mpCost: 4, target: "caster", resistance: "optional", duration: "3 minutes (18 rounds)"
  });
  caster.system.mp.value = 20;
  dialogs.optionalAnswer = false;
  rollQueue = [[4, 4]];
  const result = await castSpellAsMajor({ actor: caster, spell, dialogs });
  const effect = caster.effects.find(candidate => candidate.system.family === "Vampiric Weapon");
  assert.equal(result.cast, true);
  assert.equal(result.mpSpent, 4, "Vampiric Weapon pays the printed MP 4 cost");
  assert.equal(effect?.system.durationScale, "rounds");
  assert.equal(effect?.system.remainingDuration, 18, "Vampiric Weapon persists for the printed 18 rounds");
  assert.equal(effect?.system.equipmentEnchantment?.element, "curse");
  assert.equal(effect?.system.equipmentEnchantment?.recoverHpFromDamageDealt, true);
  caster.effects = caster.effects.filter(candidate => candidate !== effect);
  caster.system.mp.value = previousMp;
}
{
  const previousMp = caster.system.mp.value;
  const spell = SPELL("m20-resistant", "Resistant Clothes", {
    mpCost: 2, target: "character", resistance: "optional", duration: "3 minutes (18 rounds)"
  });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: caster }];
  dialogs.optionalAnswer = false;
  rollQueue = [[4, 4]];
  const result = await castSpellAsMajor({ actor: caster, spell, dialogs });
  const effect = caster.effects.find(candidate => candidate.system.family === "Resistant Clothes");
  assert.equal(result.cast, true);
  assert.equal(result.mpSpent, 2, "Resistant Clothes pays its printed MP 2 cost");
  assert.equal(effect?.system.durationScale, "rounds");
  assert.equal(effect?.system.remainingDuration, 18);
  assert.deepEqual(effect?.system.trigger?.excludedEffectTypes, ["poison", "disease", "curse", "psychic"]);
  caster.effects = caster.effects.filter(candidate => candidate !== effect);
  gameTargets = [];
  caster.system.mp.value = previousMp;
}
assert.equal(sw25SpellEquipmentEnchantment("Balance Weapon"), null,
  "a paired binding exposes no single payload");
assert.deepEqual(sw25SpellEquipmentEnchantmentPair("Balance Weapon"), {
  dull: { scope: "weapon", magicalWeapon: false, physicalDamageBonus: -4 },
  enchant: { scope: "weapon", magicalWeapon: true, physicalDamageBonus: 1 }
}, "Balance Weapon exposes its two reviewed payloads");
assert.equal(sw25SpellEquipmentEnchantmentPair("Effect Weapon"), null,
  "a single-payload binding exposes no pair");
assert.equal(sw25SpellEquipmentEnchantmentPair("Magic Bolt"), null,
  "an unrelated spell exposes no pair");

{
  const originalMp = caster.system.mp.value;
  caster.system.mp.value = 20;
  const defaultDialogSpell = SPELL("m20-default-dialog", "Effect Weapon", {
    mpCost: 2, target: "caster", resistance: "cant", duration: "18 rounds"
  });
  dialogV2DeclarationAnswers.push({ element: "lightning" });
  rollQueue = [[4, 4]];
  const result = await castSpellAsMajor({ actor: caster, spell: defaultDialogSpell });
  assert.equal(result.cast, true);
  assert.equal(caster.effects.find(effect => effect.system.family === "Effect Weapon")
    ?.system.equipmentEnchantment.element, "lightning",
  "the default DialogV2 callback reads its choice form and persists the selected element");
  caster.effects = caster.effects.filter(effect => effect.system.family !== "Effect Weapon");
  caster.system.mp.value = originalMp;
}

// ── M20 Clean Clothes: exact Item selection before cost ─────────────────────
{
  resetDialogs();
  clearCombat();
  const originalCasterMp = caster.system.mp.value;
  const cleanSpell = SPELL("m20-clean-clothes", "Clean Clothes", {
    mpCost: 2,
    target: { type: "character" },
    duration: "Instant/1 day",
    resistance: "none"
  });
  const coat = { type: "equipment", id: "coat", uuid: "Actor.clean-clothes-target.Item.coat", name: "Travel Coat", system: {} };
  const cuirass = { type: "armour", id: "cuirass", uuid: "Actor.clean-clothes-target.Item.cuirass", name: "Leather Cuirass", system: {} };
  const target = new MockActor("clean-clothes-target", "Garment Bearer", {
    type: "character",
    items: [CLASS("clean-clothes-class", "Fighter", 2), coat, cuirass],
    abilityBases: { body: 12, mind: 12 },
    abilityAdjustments: {},
    hp: { value: 10 }
  });
  actorsCollection.push(target);
  gameTargets = [{ actor: target }];
  dialogs.cleanClothesChoiceAnswer = cuirass.uuid;
  caster.system.mp.value = 20;
  rollQueue = [[4, 4]];
  const cast = await castSpellAsMajor({ actor: caster, spell: cleanSpell, dialogs });
  assert.equal(cast.cast, true);
  assert.equal(caster.system.mp.value, 18, "Clean Clothes pays MP only after selecting the exact Item");
  assert.deepEqual(dialogs.cleanClothesCandidates.map(item => item.uuid), [coat.uuid, cuirass.uuid],
    "the picker offers only this target's owned equipment and armour Items");
  assert.equal(target.effects.length, 1, "the selected garment receives one persistent spell effect");
  assert.equal(target.effects[0].system.cleanClothesItemUuid, cuirass.uuid,
    "the exact selected Item UUID is persisted on the target's effect");
  assert.equal(target.effects[0].system.condition, null, "Clean Clothes applies no poisoned/diseased condition");
  assert.deepEqual(target.effects[0].system.changes, [], "cleaning and repair remain manual");

  const cleanPicker = dialogs.declareCleanClothesGarment;
  dialogs.declareCleanClothesGarment = undefined;
  dialogV2DeclarationAnswers.push({ itemUuid: coat.uuid });
  caster.system.mp.value = 20;
  rollQueue = [[4, 4]];
  const defaultPickerCast = await castSpellAsMajor({ actor: caster, spell: cleanSpell, dialogs });
  dialogs.declareCleanClothesGarment = cleanPicker;
  assert.equal(defaultPickerCast.cast, true, "the default DialogV2 picker can cast Clean Clothes");
  assert.ok(dialogV2Calls.at(-1)?.content?.includes(coat.uuid)
    && dialogV2Calls.at(-1)?.content?.includes(cuirass.uuid),
  "the default modal explicitly lists the target's eligible Item UUID choices");
  assert.equal(target.effects.at(-1).system.cleanClothesItemUuid, coat.uuid,
    "the default modal persists the chosen exact Item");

  resetDialogs();
  target.effects.length = 0;
  caster.system.mp.value = 20;
  dialogs.cleanClothesChoiceAnswer = null;
  rollQueue = [];
  const cardsBefore = cardCount();
  const cancelled = await castSpellAsMajor({ actor: caster, spell: cleanSpell, dialogs });
  assert.equal(cancelled.cast, false);
  assert.equal(cancelled.cancelled, true);
  assert.equal(caster.system.mp.value, 20, "canceling the garment picker spends no MP");
  assert.equal(rollQueue.length, 0, "canceling the garment picker rolls no check");
  assert.equal(target.effects.length, 0, "canceling the garment picker creates no effect");
  assert.equal(cardCount(), cardsBefore, "canceling the garment picker posts no chat card");

  resetDialogs();
  target.items = [CLASS("clean-clothes-class", "Fighter", 2)];
  caster.system.mp.value = 20;
  rollQueue = [];
  const unavailable = await castSpellAsMajor({ actor: caster, spell: cleanSpell, dialogs });
  assert.equal(unavailable.cast, false);
  assert.equal(unavailable.notApplied, true, "no eligible Item returns an explicit non-application result");
  assert.equal(caster.system.mp.value, 20, "no eligible Item spends no MP");
  gameTargets = [];
  rollQueue = [];
  caster.system.mp.value = originalCasterMp;
  record("M20 Clean Clothes — exact Item selection, cancellation, and manual cleaning/repair boundary");
}

// ── M20c Balance Weapon: two-target declaration before cost ─────────────────

const balanceWeapon = SPELL("m20-balance", "Balance Weapon", {
  mpCost: 2,
  target: null,
  resistance: "neg",
  duration: "3 minutes (18 rounds)"
});

{
  resetDialogs();
  clearCombat();
  const originalMp = caster.system.mp.value;
  const dullActor = monsterOf("m20-bal-dull", "Dull Target", "2 (9)");
  const enchantActor = monsterOf("m20-bal-enchant", "Enchant Target", "2 (9)");
  const thirdActor = monsterOf("m20-bal-third", "Third Target", "2 (9)");

  const assertBlocked = async (actors, label) => {
    resetDialogs();
    caster.system.mp.value = 20;
    gameTargets = actors.map(actor => ({ actor }));
    rollQueue = [];
    const cardsBefore = cardCount();
    const result = await castSpellAsMajor({ actor: caster, spell: balanceWeapon, dialogs });
    assert.equal(result.cast, false, `${label}: cast is blocked`);
    assert.equal(caster.system.mp.value, 20, `${label}: no MP is spent`);
    assert.equal(dialogs.equipmentChoiceCalls, 0, `${label}: no declaration dialog opens`);
    assert.equal(cardCount(), cardsBefore, `${label}: no cast card is posted`);
    assert.equal(rollQueue.length, 0, `${label}: no check roll is performed`);
  };
  await assertBlocked([], "no targets");
  await assertBlocked([dullActor], "single target");
  await assertBlocked([dullActor, dullActor], "duplicate actor");
  await assertBlocked([dullActor, enchantActor, thirdActor], "extra target");

  // Cancelling the role declaration aborts before MP, check, effects or card.
  resetDialogs();
  caster.system.mp.value = 20;
  gameTargets = [{ actor: dullActor }, { actor: enchantActor }];
  dialogs.equipmentChoiceAnswer = null;
  rollQueue = [];
  const cardsBeforeCancel = cardCount();
  const cancelled = await castSpellAsMajor({ actor: caster, spell: balanceWeapon, dialogs });
  assert.equal(cancelled.cast, false);
  assert.equal(cancelled.cancelled, true, "cancelling the pair declaration cancels the cast");
  assert.equal(caster.system.mp.value, 20, "cancelling the declaration costs no MP");
  assert.equal(rollQueue.length, 0, "cancelling the declaration performs no check");
  assert.equal(cardCount(), cardsBeforeCancel, "cancelling the declaration posts no cast card");
  assert.equal(dialogs.pairCalls, 1, "the pair declaration dialog opens once");
  assert.deepEqual(dialogs.lastPairTargets, [dullActor, enchantActor],
    "both selected targets are offered for the Dull/Enchant assignment");

  // A selection outside the two candidate targets is rejected.
  resetDialogs();
  dialogs.equipmentChoiceAnswer = "Actor.not-a-target";
  rollQueue = [];
  const invalid = await castSpellAsMajor({ actor: caster, spell: balanceWeapon, dialogs });
  assert.equal(invalid.cast, false);
  assert.equal(invalid.cancelled, true, "an invalid Dull target cancels the cast");
  assert.equal(caster.system.mp.value, 20, "an invalid role changes nothing");
  assert.equal(rollQueue.length, 0, "an invalid role performs no check");

  // Deliberate assignment: the second selected target receives Dull Weapon,
  // so the resolved declaration order is [dullTarget, enchantTarget].
  resetDialogs();
  dialogs.equipmentChoiceAnswer = enchantActor.uuid;
  rollQueue = [[4, 4]];
  const assigned = await castSpellAsMajor({ actor: caster, spell: balanceWeapon, dialogs });
  assert.equal(assigned.cast, true, "a valid two-target declaration casts");
  assert.equal(caster.system.mp.value, 18, "the printed 2 MP cost is paid once");
  assert.deepEqual(assigned.targetResults.map(result => result.target), [enchantActor, dullActor],
    "declaration preserves [dullTarget, enchantTarget] order through target resolution");
  record("case 1c: M20c Balance Weapon — two-target role declaration before cost");

  // Default DialogV2: lists both targets, defaults to the first selected
  // target for Dull Weapon, and honours an explicit radio choice.
  resetDialogs();
  caster.system.mp.value = 20;
  const defaultDull = monsterOf("m20-bal-default-dull", "Default Dull", "2 (9)");
  const defaultEnchant = monsterOf("m20-bal-default-enchant", "Default Enchant", "2 (9)");
  gameTargets = [{ actor: defaultDull }, { actor: defaultEnchant }];
  dialogV2DeclarationAnswers.push({});
  rollQueue = [[4, 4]];
  const defaultCast = await castSpellAsMajor({ actor: caster, spell: balanceWeapon });
  assert.equal(defaultCast.cast, true, "the default DialogV2 declaration casts");
  assert.ok(dialogV2Calls.at(-1)?.content?.includes("Default Dull")
    && dialogV2Calls.at(-1)?.content?.includes("Default Enchant"),
  "the default dialog lists both target names");
  assert.ok(/<input[^>]*name="dullTargetUuid"[^>]*checked/.test(dialogV2Calls.at(-1)?.content ?? ""),
    "the default dialog pre-selects the first target for Dull Weapon");
  assert.deepEqual(defaultCast.targetResults.map(result => result.target), [defaultDull, defaultEnchant],
    "the default Dull choice is the first selected target");
  caster.system.mp.value = 20;
  dialogV2DeclarationAnswers.push({ dullTargetUuid: defaultDull.uuid });
  rollQueue = [[4, 4]];
  const explicitCast = await castSpellAsMajor({ actor: caster, spell: balanceWeapon });
  assert.equal(explicitCast.cast, true);
  assert.ok(dialogV2Calls.at(-1)?.content?.includes("Dull Weapon")
    && dialogV2Calls.at(-1)?.content?.includes("Enchant Weapon"),
  "the default dialog explains the two weapon treatments");
  resetDialogs();
  gameTargets = [];
  rollQueue = [];
  caster.system.mp.value = originalMp;
}

// ── M20c Balance Weapon: linked resistance and per-target payloads ──────────

{
  resetDialogs();
  setCombat();
  registerSw25StackingResolver(resolveSw25Stacking);
  const originalMp = caster.system.mp.value;
  const dullPayload = { scope: "weapon", magicalWeapon: false, physicalDamageBonus: -4 };
  const enchantPayload = { scope: "weapon", magicalWeapon: true, physicalDamageBonus: 1 };

  // 1) Dull target resists → linked ineffectiveness; the Enchant target gets
  // outright no resistance roll and no payload.
  {
    resetDialogs();
    caster.system.mp.value = 20;
    const dullResistant = monsterOf("m20-t4-dull-resist", "Dull Resistant", "2 (20)");
    const enchantGated = monsterOf("m20-t4-enchant-gated", "Enchant Gated", "2 (9)", true);
    dialogs.equipmentChoiceAnswer = dullResistant.uuid;
    gameTargets = [{ actor: dullResistant }, { actor: enchantGated }];
    rollQueue = [[4, 4]];
    const result = await castSpellAsMajor({ actor: caster, spell: balanceWeapon, dialogs });
    assert.equal(result.cast, true);
    assert.equal(rollQueue.length, 0,
      "only the spellcasting check rolled; the gated Enchant target consumed no resistance roll");
    assert.equal(result.targetResults[0].target, dullResistant);
    assert.equal(result.targetResults[0].resisted, true, "the Dull target resisted Neg");
    assert.equal(result.targetResults[1].target, enchantGated);
    assert.equal(result.targetResults[1].resisted, true,
      "Enchant Weapon is ineffective when Dull Weapon was resisted");
    assert.equal(result.targetResults[1].linkedToDullWeapon, true, "the linked failure is marked");
    assert.equal(result.targetResults[1].targetTotal, null, "the linked failure involved no Enchant resistance roll");
    assert.equal(dullResistant.effects.length, 0);
    assert.equal(enchantGated.effects.length, 0, "neither target receives a payload");
    const card = lastCastCard();
    assert.ok(card.includes("Enchant Gated"), "the card names the linked Enchant target");
    assert.ok(/\[Dull Weapon\] was ineffective/.test(card) && /\[Enchant Weapon\] is also ineffective/.test(card),
      "the card reports the linked ineffectiveness");
  }

  // 2) Dull affected + Enchant resists → only the Dull target carries Dull.
  {
    resetDialogs();
    caster.system.mp.value = 20;
    const dullAffected = monsterOf("m20-t4-dull-affected", "Dull Affected", "2 (9)");
    const enchantResistant = monsterOf("m20-t4-enchant-resist", "Enchant Resistant", "2 (20)");
    dialogs.equipmentChoiceAnswer = dullAffected.uuid;
    gameTargets = [{ actor: dullAffected }, { actor: enchantResistant }];
    rollQueue = [[4, 4]];
    const result = await castSpellAsMajor({ actor: caster, spell: balanceWeapon, dialogs });
    assert.equal(result.cast, true);
    assert.equal(result.targetResults[0].resisted, false);
    assert.equal(result.targetResults[1].resisted, true, "the Enchant target resolves its own Neg resistance");
    assert.equal(dullAffected.effects.length, 1, "the Dull effect is not cancelled by the Enchant resistance");
    assert.equal(enchantResistant.effects.length, 0);
    assert.deepEqual(dullAffected.effects[0].system.equipmentEnchantment, dullPayload,
      "the Dull target persists only the reviewed Dull payload");
    assert.deepEqual(dullAffected.effects[0].system.changes, [],
      "the scoped payload is not duplicated into the numeric ledger");
    assert.equal(dullAffected.effects[0].system.family, "Balance Weapon");
  }

  // 3) Both affected → each target persists its own payload; recast replaces
  // the same-family effect instead of stacking; EffectService removes it.
  {
    resetDialogs();
    caster.system.mp.value = 20;
    const dullTarget = monsterOf("m20-t4-dull", "Dull Target", "2 (9)");
    const enchantTarget = monsterOf("m20-t4-enchant", "Enchant Target", "2 (9)");
    dialogs.equipmentChoiceAnswer = dullTarget.uuid;
    gameTargets = [{ actor: dullTarget }, { actor: enchantTarget }];
    rollQueue = [[4, 4]];
    const first = await castSpellAsMajor({ actor: caster, spell: balanceWeapon, dialogs });
    assert.equal(first.cast, true);
    assert.equal(dullTarget.effects.length, 1);
    assert.equal(enchantTarget.effects.length, 1);
    assert.deepEqual(dullTarget.effects[0].system.equipmentEnchantment, dullPayload,
      "the Dull target persists only the reviewed Dull payload");
    assert.deepEqual(enchantTarget.effects[0].system.equipmentEnchantment, enchantPayload,
      "the Enchant target persists only the reviewed Enchant payload");
    assert.ok(!("pair" in dullTarget.effects[0].system.equipmentEnchantment)
      && !("pair" in enchantTarget.effects[0].system.equipmentEnchantment),
    "binding-only pair metadata never leaks into a persisted payload");
    assert.equal(dullTarget.effects[0].system.durationScale, "rounds");
    assert.equal(dullTarget.effects[0].system.remainingDuration, 18);
    assert.equal(enchantTarget.effects[0].system.remainingDuration, 18);
    assert.deepEqual(enchantTarget.effects[0].system.changes, []);
    const dullOriginal = dullTarget.effects[0].id;
    const enchantOriginal = enchantTarget.effects[0].id;
    const freshDuration = dullTarget.effects[0].system.remainingDuration;

    caster.system.mp.value = 20;
    rollQueue = [[4, 4]];
    const second = await castSpellAsMajor({ actor: caster, spell: balanceWeapon, dialogs });
    assert.equal(second.cast, true);
    assert.equal(dullTarget.effects.length, 1, "same-family Dull recast substitutes");
    assert.equal(enchantTarget.effects.length, 1, "same-family Enchant recast substitutes");
    assert.notEqual(dullTarget.effects[0].id, dullOriginal);
    assert.notEqual(enchantTarget.effects[0].id, enchantOriginal);
    assert.equal(dullTarget.effects[0].system.remainingDuration, freshDuration);
    assert.deepEqual(dullTarget.effects[0].system.equipmentEnchantment, dullPayload);
    assert.deepEqual(enchantTarget.effects[0].system.equipmentEnchantment, enchantPayload);

    const removal = await service.removeSw25Effect(enchantTarget, enchantTarget.effects[0].id);
    assert.equal(removal.ok, true, "EffectService removes the persisted Enchant effect");
    assert.equal(enchantTarget.effects.length, 0);
    assert.equal(dullTarget.effects.length, 1, "removing one target's effect leaves the other intact");
  }

  resetDialogs();
  registerSw25StackingResolver(() => ({ outcome: "accumulate" }));
  gameTargets = [];
  rollQueue = [];
  clearCombat();
  caster.system.mp.value = originalMp;
  record("case 1d: M20c Balance Weapon — linked resistance, per-target payloads, recast and removal");
}

// ── 2. Natural double 1: automatic failure, MP spent, nothing else ─────────

{
  resetDialogs();
  setCombat(); // anchor would be available, but a failure creates nothing
  gameTargets = [{ actor: monsterOf("m2", "Orc", "2 (9)") }];
  rollQueue = [[1, 1]];
  chatCreations.length = 0;
  const before = cardCount();
  const result = await castSpellAsMajor({ actor: caster, spell: venomMark, dialogs });
  assert.equal(result.cast, false);
  assert.equal(result.automaticFailure, true);
  assert.equal(caster.system.mp.value, 6, "the MP cost is still paid (14 - 8)");
  assert.equal(rollQueue.length, 0, "no resistance rolls and no damage rolls after a failed cast");
  const card = lastCastCard();
  assertOutcomeBadge(card, "FAILED", "sw25-spell-outcome-failure");
  assert.ok(card.includes("CRITICAL FAILURE"), "the card retains the critical-failure notice");
  assert.ok(card.includes("natural 2 + Magic Power 7"), "the failed cast keeps its compact check explanation");
  assertSingleSv(card, 0);
  assert.ok(card.includes("The spell fizzles; its effects are not produced."));
  assert.ok(card.includes("register-automatic-failure"), "the card offers the voluntary Automatic Failure registration");
  const target = gameTargets[0].actor;
  assert.equal(target.effects.length, 0, "a failed cast creates NO persistent effect");
  assert.ok(!card.includes("Roll Damage"), "a failed cast offers no damage roll");
  assert.equal(chatCreations.length - before, 1, "exactly the failure card was posted");
  record("case 2: natural double 1 — automatic failure, MP spent, no effects, registration offered");
}

// ── 3. Natural double 6: automatic success and +5 SV ───────────────────────

{
  resetDialogs();
  clearCombat();
  gameTargets = [{ actor: monsterOf("m3", "Hydra", "1 (12)") }];
  rollQueue = [[6, 6]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: fireBolt, dialogs });
  assert.equal(result.cast, true);
  assert.equal(result.check.automaticSuccess, true);
  assert.equal(result.check.successValue, 12 + 5 + 7, "SV = natural 12 + 5 (automatic success) + Magic Power 7");
  const card = lastCastCard();
  assertOutcomeBadge(card, "AUTOMATIC SUCCESS", "sw25-spell-outcome-automatic");
  assert.ok(card.includes("+5 (automatic success)"), "the card shows the automatic-success bonus");
  assert.ok(card.includes(`SV ${12 + 5 + 7}`));
  assertSingleSv(card, 24);
  assert.ok(card.includes("<strong>Hydra (Willpower 12) affected!</strong> The target takes full damage."));
  assert.ok(card.includes('data-success-value="' + (12 + 5 + 7) + '"'), "the +5 SV is the transported cast SV");
  assert.equal(result.targetResults[0].resisted, false, "SV 24 beats the passive difficulty 12");
  record("case 3: natural double 6 — automatic success, +5 SV");
}

// ── 4. A modified total of 12 WITHOUT a natural double 6 adds no +5 ────────

{
  resetDialogs();
  clearCombat();
  // Level 3 Sorcerer + Intelligence 6 (bonus 1) → Magic Power 4; natural
  // 8 + 4 = 12.
  const lowCaster = new MockActor("low", "Low Caster", {
    type: "character",
    abilityBases: { mind: 6 },
    abilityAdjustments: {},
    mp: { value: 20, max: 20 },
    combat: {},
    items: [CLASS("cls-low", "Sorcerer", 3)]
  });
  actorsCollection.push(lowCaster);
  gameTargets = [{ actor: monsterOf("m4", "Kobold", "0 (20)") }];
  rollQueue = [[5, 3]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: lowCaster, spell: fireBolt, dialogs });
  assert.equal(result.cast, true);
  assert.equal(result.check.automaticSuccess, false, "8 is not a natural double 6");
  assert.equal(result.check.successValue, 12, "the SV 12 is ordinary: natural 8 + Magic Power 4, no +5");
  const card = lastCastCard();
  assertOutcomeBadge(card, "RESISTED", "sw25-spell-outcome-resisted");
  assert.ok(card.includes("SV 12"));
  assertSingleSv(card, 12);
  assert.ok(card.includes("<strong>Kobold (Willpower 20) resisted!</strong> The target takes half damage. Additional effects are nullified."));
  assert.ok(!card.includes("automatic success"), "no automatic-success text without natural double 6");
  record("case 4: modified total 12 without a natural double 6 — no +5");
}

// ── 5. Minor Action (⏩): no check, SV 0, persistent component with SV 0 ────

{
  resetDialogs();
  setCombat(); // rounds scale needs the caster anchor
  caster.system.mp.value = 20; // fresh resource for this scenario
  gameTargets = []; // self-cast: a Can't spell resolves onto the caster
  rollQueue = []; // NO roll may be consumed
  chatCreations.length = 0;
  const result = await castSpellAsMinor({ actor: caster, spell: quickShield, dialogs });
  assert.equal(result.cast, true);
  assert.equal(result.successValue, 0, "the Minor Action SV is 0");
  assert.equal(rollQueue.length, 0, "no dice are rolled (no Spellcasting check, no resistance roll for Can't)");
  assert.equal(caster.system.mp.value, 16, "MP per cast (20 - 4)");
  const card = lastCastCard();
  assert.ok(card.includes("Minor Action"), "the card states the modality");
  assert.ok(card.includes("SV 0"));
  assert.equal(caster.effects.length, 1, "the persistent component IS created at cast time");
  assert.equal(caster.effects[0].system.successValue, 0, "the persistent component carries SV 0");
  assert.equal(caster.effects[0].system.family, "Quick Shield", "Phase 2: the leading ⏩ is authoring metadata, never identity");
  assert.equal(caster.effects[0].system.durationScale, "rounds");
  assert.equal(caster.effects[0].system.remainingDuration, 3);
  record("case 5: Minor Action — no check, SV 0, MP spent, persistent component with SV 0");
}

// ── 6. A spell without the ⏩ marker cannot use the Minor Action flow ───────

{
  resetDialogs();
  clearCombat();
  gameTargets = [];
  chatCreations.length = 0;
  const mpBefore = caster.system.mp.value;
  const result = await castSpellAsMinor({ actor: caster, spell: quickShieldCopy, dialogs });
  assert.equal(result.cast, false, "the copy without ⏩ is rejected");
  assert.equal(caster.system.mp.value, mpBefore, "no MP is spent on a rejected modality");
  assert.ok(uiMessages.some(m => m.kind === "warn" && m.message.includes("Minor Action")));
  record("case 6: the ⏩ marker is mandatory for the Minor Action flow");
}

// ── 7. Combat Preparation (△): SV 0, once per name per preparation ─────────

{
  resetDialogs();
  setCombat();
  gameTargets = [];
  chatCreations.length = 0;
  caster.flags["sw25-taka:combatPreparationCasts"] = undefined;
  rollQueue = [];
  const first = await castSpellInCombatPreparation({ actor: caster, spell: wardSigil, dialogs });
  assert.equal(first.cast, true);
  assert.equal(first.successValue, 0, "the Combat Preparation SV is 0");
  assert.equal(rollQueue.length, 0, "no Spellcasting check during Combat Preparation");
  assert.equal(caster.effects.length, 2, "the second persistent component (2 turns) was created");
  assert.equal(caster.effects[1].system.durationScale, "turns");
  const mpAfterFirst = caster.system.mp.value;

  chatCreations.length = 0;
  const second = await castSpellInCombatPreparation({ actor: caster, spell: wardSigil, dialogs });
  assert.equal(second.cast, false, "the same name cannot be cast twice in one Combat Preparation");
  assert.equal(caster.system.mp.value, mpAfterFirst, "the blocked cast spends no MP");
  assert.ok(uiMessages.some(m => m.kind === "warn" && m.message.includes("already been cast")));

  // A different name is still allowed in the same preparation.
  const other = SPELL("other-ward", "△Other Ward", { mpCost: 1, metadata: "Duration: Instant\nResistance: Can't", duration: "Instant", resistance: "cant", combatPreparation: true });
  const third = await castSpellInCombatPreparation({ actor: caster, spell: other, dialogs });
  assert.equal(third.cast, true, "a different spell may still be cast during the same preparation");

  assert.equal(spellAlreadyCastInCombatPreparation(caster, wardSigil), true);
  record("case 7: Combat Preparation — no check, SV 0, once per name, different names allowed");
}

// ── 8. Neg resistance: per-target Willpower with independent results ───────

{
  resetDialogs();
  clearCombat();
  const targetA = new MockActor("neg-a", "Target A", {
    type: "character",
    items: [CLASS("c-a", "Fighter", 4)],
    abilityBases: { mind: 12 },
    abilityAdjustments: {},
    hp: { value: 10 }
  });
  const targetB = new MockActor("neg-b", "Target B", {
    type: "character",
    items: [CLASS("c-b", "Fighter", 3)],
    abilityBases: { mind: 6 },
    abilityAdjustments: {},
    hp: { value: 10 }
  });
  actorsCollection.push(targetA, targetB);
  gameTargets = [{ actor: targetA }, { actor: targetB }];
  // Cast check: natural 10 + Magic Power 5 = 15. Target A (Willpower
  // 4 + 2 = 6): 2d6+6 → 14 (affected); target B (Willpower 3 + 1 = 4):
  // 2d6+4 → 15 (tie → resists).
  const negCaster = new MockActor("negcaster", "Neg Caster", {
    type: "character",
    abilityBases: { mind: 5 },
    abilityAdjustments: {},
    mp: { value: 20 },
    combat: {},
    items: [CLASS("cls-neg", "Sorcerer", 5)]
  });
  actorsCollection.push(negCaster);
  rollQueue = [[5, 5], [3, 5], [5, 6]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: negCaster, spell: venomMark, dialogs });
  assert.equal(result.cast, true);
  assert.equal(result.check.successValue, 15, "SV 15 = natural 10 + Magic Power 5");
  assert.equal(result.targetResults[0].resisted, false, "SV 15 beats A's total 10");
  assert.equal(result.targetResults[1].resisted, true, "A tie resists: B's total 15 equals SV 15");
  assert.equal(result.targetResults[0].mode, "active", "non-monster target A keeps its active Willpower roll");
  assert.equal(result.targetResults[1].mode, "active", "non-monster target B keeps its active Willpower roll");
  const card = lastCastCard();
  assertOutcomeBadge(card, "SUCCESS", "sw25-spell-outcome-success");
  assert.ok(card.includes("<strong>Target A (Willpower 14) affected!</strong>"), "A shows the actual active defense total");
  assert.ok(card.includes("<strong>Target B (Willpower 15) resisted!</strong> The spell has no effect."), "B shows its independent negated outcome");
  assert.ok(!card.includes("Resistance total"), "active target lines omit the internal comparison");
  assert.equal(rollMessages.length, 2, "each target rolled its own Willpower check (the cast check posts no roll message)");
  assert.ok(rollMessages.at(-2).message.flavor.includes("Target A"), "A's Willpower roll message");
  assert.ok(rollMessages.at(-1).message.flavor.includes("Target B"), "B's Willpower roll message");
  record("case 8: Neg — one shared cast check, independent per-target Willpower, ties resist");
}

// ── 9. Half resistance with different per-target outcomes and effects ──────

{
  resetDialogs();
  setCombat();
  const monsterA = monsterOf("half-a", "Griffin A", "0 (8)");  // SV 16 > 8 → affected
  const monsterB = monsterOf("half-b", "Griffin B", "0 (16)"); // SV 16 ≤ 16 (tie) → resisted
  gameTargets = [{ actor: monsterA }, { actor: monsterB }];
  rollQueue = [[6, 3]]; // cast natural 9 + Magic Power 7 = SV 16
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: frostWave, dialogs });
  // natural 9 + Magic Power 7 = SV 16; vs A passive 8 → affected; vs B
  // passive 16 → tie → resisted.  assert.equal(result.cast, true);
  assert.equal(result.check.successValue, 16);
  assert.equal(result.targetResults[0].resisted, false, "SV 16 exceeds A's passive 8");
  assert.equal(result.targetResults[1].resisted, true, "SV 16 does not STRICTLY exceed B's passive 16");
  assert.equal(monsterA.effects.length, 1, "the non-resisted target received the persistent component");
  assert.equal(monsterB.effects.length, 0, "the resisted target received NOTHING");
  const card = lastCastCard();
  assertOutcomeBadge(card, "SUCCESS", "sw25-spell-outcome-success");
  assert.ok(card.includes("<strong>Griffin A (Willpower 8) affected!</strong> The target takes full damage."), "A keeps full damage");
  assert.ok(card.includes("<strong>Griffin B (Willpower 16) resisted!</strong> The target takes half damage. Additional effects are nullified."), "B's Half outcome nullifies the extras");
  assert.ok(!card.includes("Passive difficulty"), "neither target line exposes the internal comparison");
  assert.ok(card.includes('data-success-value="16"'), "the damage button carries the authentic SV 16");
  record("case 9: Half — strict per-target comparison, persistent effect only for the non-resisted target");
}

// ── 10. Monster active resistance: automatic success and failure ───────────

{
  resetDialogs();
  clearCombat();
  caster.system.mp.value = 20;
  const lucky = monsterOf("act-a", "Lucky Beast", "2 (8)", true);
  const doomed = monsterOf("act-b", "Doomed Beast", "2 (8)", true);
  gameTargets = [{ actor: lucky }];
  rollQueue = [[3, 4], [6, 6]]; // cast natural 7 + 7 = 14; resistance 2d6+2 → 14 double 6 → auto success → resisted
  chatCreations.length = 0;
  let result = await castSpellAsMajor({ actor: caster, spell: venomMark, dialogs });
  assert.equal(result.targetResults[0].mode, "active", "activeCombatRolls=true selects active defense without a mode override");
  assert.equal(result.targetResults[0].resisted, true, "double 6 on the active resistance is an automatic resistance success");
  assert.equal(result.targetResults[0].automaticSuccess, true);
  const resistedCard = lastCastCard();
  assertOutcomeBadge(resistedCard, "FAILED", "sw25-spell-outcome-failure");
  assert.ok(resistedCard.includes("<strong>Lucky Beast (Willpower 14) resisted!</strong> The spell has no effect."), "the active target shows the actual defense total and absent effect");
  assert.ok(resistedCard.includes("automatic success (natural double 6)"), "the card retains the resistance automatic-success note");
  assert.ok(!resistedCard.includes("Resistance total"), "the automatic target line omits the internal comparison");

  gameTargets = [{ actor: doomed }];
  rollQueue = [[3, 4], [1, 1]]; // cast SV 14; resistance double 1 → automatic resistance failure → affected
  chatCreations.length = 0;
  result = await castSpellAsMajor({ actor: caster, spell: venomMark, dialogs });
  assert.equal(result.targetResults[0].mode, "active", "the second active monster also uses its own configuration");
  assert.equal(result.targetResults[0].resisted, false, "double 1 on the active resistance is an automatic resistance failure");
  assert.equal(result.targetResults[0].automaticFailure, true);
  const affectedCard = lastCastCard();
  assertOutcomeBadge(affectedCard, "SUCCESS", "sw25-spell-outcome-success");
  assert.ok(affectedCard.includes("<strong>Doomed Beast (Willpower 4) affected!</strong>"), "the active target shows the actual defense total after its automatic failure");
  assert.ok(affectedCard.includes("automatic failure (natural double 1)"), "the card retains the resistance automatic-failure note");
  record("case 10: monster active resistance 2d6+X with automatic results");
}

// ── 10c. skill.all rider (Freeze) joins character and monster resistance rolls ──

{
  resetDialogs();
  clearCombat();
  caster.system.mp.value = 20;
  const frozenChar = new MockActor("frozen-char", "Frozen Knight", {
    type: "character",
    items: [CLASS("c-frozen", "Fighter", 4)],
    abilityBases: { mind: 12 },
    abilityAdjustments: {},
    hp: { value: 10 }
  });
  frozenChar.system.sw25EffectMods = { skills: { all: -4 } };
  actorsCollection.push(frozenChar);
  const frozenMonster = monsterOf("frozen-m", "Frozen Beast", "6 (8)", true);
  frozenMonster.system.sw25EffectMods = { skills: { all: -4 } };
  gameTargets = [{ actor: frozenChar }, { actor: frozenMonster }];
  rollQueue = [[5, 5], [4, 4], [3, 4]]; // cast SV 17; char 2d6+2 → 10; monster 2d6+2 → 9
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: venomMark, dialogs });
  assert.equal(result.cast, true);
  const charMsg = rollMessages.find(m => String(m.message.flavor).includes("Frozen Knight"));
  assert.ok(charMsg, "character resistance roll posted");
  assert.equal(charMsg.formula, "2d6 + 2", "character Willpower 6 with skill.all -4 rolls 2d6 + 2");
  const monMsg = rollMessages.find(m => String(m.message.flavor).includes("Frozen Beast"));
  assert.ok(monMsg, "monster active resistance roll posted");
  assert.equal(monMsg.formula, "2d6 + 2", "monster active 6 with skill.all -4 rolls 2d6 + 2");
  record("case 10c: skill.all rider subtracts from character and monster active resistance rolls");
}

// ── 10b. Mixed monsters: independent configuration, no defense dialog ─────

{
  resetDialogs();
  clearCombat();
  caster.system.mp.value = 20;
  const active = monsterOf("mixed-active", "Active Beast", "2 (8)", true);
  const passive = monsterOf("mixed-passive", "Passive Beast", "4 (20)", false);
  gameTargets = [{ actor: active }, { actor: passive }];
  // Cast SV 14; only the active monster rolls: 2d6(9) + 2 = 11 (affected).
  // The passive monster uses its fixed 20 with no roll (14 does not exceed it).
  rollQueue = [[3, 4], [4, 5]];
  chatCreations.length = 0;
  const dialogsBefore = dialogV2Calls.length;
  const resistanceMessagesBefore = rollMessages.length;
  const result = await castSpellAsMajor({ actor: caster, spell: venomMark });
  assert.equal(result.cast, true);
  assert.equal(result.check.successValue, 14);
  assert.deepEqual(result.targetResults.map(entry => entry.mode), ["active", "passive"], "each target uses its own activeCombatRolls value");
  assert.equal(result.targetResults[0].targetTotal, 11, "the active target rolled its own 2d6 + X resistance");
  assert.equal(result.targetResults[0].resisted, false, "SV 14 exceeds the active target's 11");
  assert.equal(result.targetResults[1].passiveDifficulty, 20, "the passive target uses its own fixed Y");
  assert.equal(result.targetResults[1].resisted, true, "SV 14 does not exceed the passive target's 20");
  assert.equal(result.targetResults[1].targetTotal, null, "the passive target rolled no resistance dice");
  assert.equal(rollMessages.length - resistanceMessagesBefore, 1, "only the active monster posted a resistance roll");
  assert.ok(rollMessages.at(-1).message.flavor.includes("Active Beast"), "the sole resistance roll belongs to the active monster");
  assert.equal(dialogV2Calls.length, dialogsBefore, "no active/passive defense dialog opens for either monster");
  assert.equal(rollQueue.length, 0, "exactly the cast check and one active resistance roll were consumed");
  const card = lastCastCard();
  assertOutcomeBadge(card, "SUCCESS", "sw25-spell-outcome-success");
  assert.ok(card.includes("<strong>Active Beast (Willpower 11) affected!</strong>"), "the active monster displays its roll total");
  assert.ok(card.includes("<strong>Passive Beast (Willpower 20) resisted!</strong> The spell has no effect."), "the passive monster displays its fixed difficulty");
  assertSingleSv(card, 14);
  record("case 10b: mixed active/passive monsters resolve independently with no defense dialog");
}

// ── 10c. Fortitude: character + active/passive monsters, same Half rules ───

{
  resetDialogs();
  setCombat();
  caster.system.mp.value = 20;
  const character = new MockActor("fort-character", "Fortitude Hero", {
    type: "character",
    items: [CLASS("fort-class", "Fighter", 4)],
    abilityBases: { body: 6, mind: 24 }, // Fortitude 5; Willpower 8 (deliberately different)
    abilityAdjustments: {},
    hp: { value: 10 }
  });
  actorsCollection.push(character);
  const active = monsterOf("fort-active", "Active Fortitude", "9 (30)", true);
  active.system.fortitude = "2 (8)";
  const passive = monsterOf("fort-passive", "Passive Fortitude", "0 (8)", false);
  passive.system.fortitude = "4 (20)";
  gameTargets = [{ actor: character }, { actor: active }, { actor: passive }];

  // SV 14. Character: natural 7 + Fortitude 5 = 12 (affected); using its
  // Willpower 8 instead would tie at 15 and resist. Active monster: natural
  // 9 + Fortitude 2 = 11 (affected); Willpower would total 18 and resist.
  // Passive monster: fixed Fortitude 20 resists; Willpower 8 would be affected.
  rollQueue = [[3, 4], [3, 4], [4, 5]];
  chatCreations.length = 0;
  const dialogsBefore = dialogV2Calls.length;
  const resistanceMessagesBefore = rollMessages.length;
  const result = await castSpellAsMajor({ actor: caster, spell: fortitudeWave, dialogs });
  assert.equal(result.cast, true);
  assert.equal(result.check.successValue, 14);
  assert.deepEqual(result.targetResults.map(entry => entry.mode), ["active", "active", "passive"]);
  assert.deepEqual(result.targetResults.map(entry => entry.targetTotal), [12, 11, null]);
  assert.deepEqual(result.targetResults.map(entry => entry.passiveDifficulty), [null, null, 20]);
  assert.deepEqual(result.targetResults.map(entry => entry.resisted), [false, false, true], "each target uses Fortitude, not its deliberately different Willpower");
  assert.equal(result.targetResults[2].halfDamage, true, "Fortitude resistance preserves Half damage");
  assert.equal(result.targetResults[2].effectsNullified, true, "Fortitude resistance preserves additional-effect nullification");
  assert.equal(character.effects.length, 1, "the affected character receives the persistent component");
  assert.equal(active.effects.length, 1, "the affected active monster receives the persistent component");
  assert.equal(passive.effects.length, 0, "the resisted passive monster receives no persistent component");
  assert.equal(rollQueue.length, 0, "only the cast, character, and active monster roll dice");
  const defenseRolls = rollMessages.slice(resistanceMessagesBefore);
  assert.deepEqual(defenseRolls.map(entry => entry.formula), ["2d6 + 5", "2d6 + 2"]);
  assert.ok(defenseRolls.every(entry => entry.message.flavor.includes("Fortitude")), "both roll messages identify Fortitude");
  assert.ok(defenseRolls.every(entry => !entry.message.flavor.includes("Willpower")), "no Fortitude roll is mislabeled Willpower");
  assert.equal(dialogV2Calls.length, dialogsBefore, "Fortitude adds no defense dialog");
  const card = lastCastCard();
  assert.ok(card.includes("<strong>Fortitude Hero (Fortitude 12) affected!</strong> The target takes full damage."));
  assert.ok(card.includes("<strong>Active Fortitude (Fortitude 11) affected!</strong> The target takes full damage."));
  assert.ok(card.includes("<strong>Passive Fortitude (Fortitude 20) resisted!</strong> The target takes half damage. Additional effects are nullified."));
  assert.ok(!card.includes("(Willpower"), "the card never displays the unused defensive characteristic");
  assert.ok(card.includes('data-success-value="14"'), "Fortitude leaves the damage interaction and SV transport unchanged");
  record("case 10c: Fortitude — character, active/passive monsters, Half outcomes, effects and chat labels");
}

// ── 11. Optional: independent accept/reject decisions per target ───────────

{
  resetDialogs();
  setCombat();
  caster.system.mp.value = 20;
  const accepting = new MockActor("opt-a", "Accepting", {
    type: "character", items: [], hp: { value: 10 }, abilityBases: {}, abilityAdjustments: {}
  });
  const rejecting = new MockActor("opt-b", "Rejecting", {
    type: "character", items: [], hp: { value: 10 }, abilityBases: {}, abilityAdjustments: {}
  });
  actorsCollection.push(accepting, rejecting);
  gameTargets = [{ actor: accepting }, { actor: rejecting }];
  const optionalSpell = SPELL("charm", "△Charm Person", {
    mpCost: 5,
    metadata: "Target: 1 area (3m radius)/All\nDuration: Instant/1 hour\nResistance: Optional",
    target: { type: "area", areaCount: 1, radius: 3, selection: "all", maxTargets: null },
    duration: "Instant/1 hour",
    resistance: "optional",
    combatPreparation: true
  });
  const decisions = [true, false]; // first target rejects, second accepts
  rollQueue = [[4, 3]]; // cast natural 7 + Magic Power 7 = SV 14
  chatCreations.length = 0;
  const asked = [];
  const result = await castSpellAsMajor({
    actor: caster,
    spell: optionalSpell,
    dialogs: {
      askOptional: async target => { asked.push(target.name); return decisions.shift(); }
    }
  });
  assert.equal(result.cast, true);
  assert.deepEqual(asked, ["Accepting", "Rejecting"], "each target decided independently");
  assert.equal(result.targetResults[0].resisted, true, "the rejecting target automatically succeeds at resisting");
  assert.equal(result.targetResults[1].resisted, false, "the accepting target is affected");
  assert.equal(accepting.effects.length, 0, "no persistent component for the resisted target");
  assert.equal(rejecting.effects.length, 1, "the accepting target received the persistent component");
  assert.equal(rejecting.effects[0].system.successValue, 14, "the effect carries the authentic cast SV");
  record("case 11: Optional — independent decisions, effect only for the accepting target");
}

// ── 12. SV is computed ONCE and never re-derived from the damage roll ──────

{
  resetDialogs();
  clearCombat();
  caster.system.mp.value = 20;
  gameTargets = [{ actor: monsterOf("sv-m", "Target Beast", "0 (20)") }];
  rollQueue = [[5, 4]]; // natural 9 + Magic Power 7 = SV 16
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: frostWave, dialogs });
  const castSv = result.check.successValue;
  assert.equal(castSv, 16);
  const targetUuid = result.targetResults[0]?.target?.uuid;
  assert.equal(targetUuid, "Actor.sv-m", "the single-target spell retains its original target context");
  assert.ok(lastCastCard().includes(`data-target-id="${targetUuid}"`), "the spell damage action carries that target explicitly");

  // The damage roll is independent: its dice never enter the SV. A Power
  // Table critical (natural 11 ≥ crit 10) automatically continues.
  rollQueue = [[6, 5], [4, 5]];
  chatCreations.length = 0;
  const damage = await rollSpellPowerTableDamage({
    actor: caster, spell: frostWave, castingClass: result.castingClass ?? resolveCastingClass(caster, frostWave),
    successValue: castSv, targetActorUuid: targetUuid
  });
  assert.equal(damage.critical, true, "the damage roll triggered a Power Table critical");
  assert.equal(damage.spellSuccessValue, 16, "the transported SV is the CAST SV, untouched by the damage roll");
  assert.ok(lastCard().includes("Critical continuation"), "the chain is shown without a follow-up button");
  assert.ok(lastCard().includes(`data-actor-id="${targetUuid}"`), "damage application retains the originating spell target");
  record("case 12: the damage roll preserves the cast SV and automatically resolves its critical continuation");
}

// ── 12b. Targetless spell attack still offers a manual damage roll ──────────

{
  resetDialogs();
  clearCombat();
  caster.system.mp.value = 20;
  gameTargets = [];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor:caster, spell:frostWave, dialogs });
  assert.equal(result.cast, true);
  const castCard = chatCreations.at(-1)?.content ?? "";
  assert.ok(castCard.includes("Roll Damage"), "a spell card without targets still offers damage initiation");
  assert.ok(!castCard.includes('data-target-id="Actor.'), "no arbitrary target is attached to a targetless spell card");
  rollQueue = [[5, 4]];
  const damage = await rollSpellPowerTableDamage({
    actor:caster, spell:frostWave, castingClass:resolveCastingClass(caster, frostWave),
    successValue:result.check.successValue
  });
  assert.equal(damage.criticalFailure, false);
  assert.ok(lastCard().includes("Apply Magical Damage"), "targetless spell damage still offers explicit application");
  assert.ok(!lastCard().includes('data-actor-id="Actor.'), "targetless damage application does not capture an arbitrary actor");
  record("case 12b: targetless spell card retains Roll Damage without target association");
}

// ── 13. Power Table fumble: only the damage fumbles, the cast survives ─────

{
  resetDialogs();
  setCombat();
  caster.system.mp.value = 20;
  const target = monsterOf("pt-f", "Fumble Beast", "0 (5)");
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]]; // cast SV 15 > passive 5 → affected → persistent component created
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: frostWave, dialogs });
  assert.equal(result.targetResults[0].resisted, false);
  assert.equal(target.effects.length, 1, "the cast created the persistent component");

  // Power Table double 1: no damage — but the cast's effects REMAIN.
  rollQueue = [[1, 1]];
  chatCreations.length = 0;
  const damage = await rollSpellPowerTableDamage({ actor: caster, spell: frostWave, castingClass: resolveCastingClass(caster, frostWave), successValue: result.check.successValue });
  assert.equal(damage.criticalFailure, true);
  assert.equal(damage.total, 0, "the Power Table fumble deals no damage");
  const fumbleCard = rollMessages.at(-1).message.flavor;
  assert.ok(fumbleCard.includes("CRITICAL FAILURE"), "the damage fumble is reported as a table fumble");
  assert.ok(fumbleCard.includes("register-automatic-failure"), "the player may voluntarily register the table Automatic Failure");
  assert.equal(target.effects.length, 1, "the Power Table fumble NEVER cancels the cast's valid effects");
  record("case 13: Power Table fumble — damage zero, cast effects intact");
}

// ── 14. The damage roll carries no SV when posted outside a cast ───────────

{
  resetDialogs();
  clearCombat();
  rollQueue = [[3, 2]];
  chatCreations.length = 0;
  const damage = await rollSpellPowerTableDamage({ actor: caster, spell: fireBolt, castingClass: resolveCastingClass(caster, fireBolt) });
  assert.equal(damage.spellSuccessValue, null, "no SV is fabricated outside a cast");
  assert.ok(!lastCard().includes("data-success-value"), "no SV attribute is written without an authentic cast SV");
  record("case 14: no provisional SV derivation — the T5.7-C workaround is gone");
}

// ── 15. Voluntary Automatic Failure registration (flow level) ──────────────

{
  const before = Number(caster.system.automaticFailureCount ?? 0);
  const registered = await registerAutomaticFailure(caster);
  assert.equal(registered, true);
  assert.equal(Number(caster.system.automaticFailureCount), before + 1, "registration is explicit and increments once");
  assert.ok(caster.system.automaticFailures.length === 0, "the legacy list stays empty");
  record("case 15: Automatic Failure registration is voluntary and explicit");
}

// ── 16. Combat Preparation strict mode validation ────────────────────────

{
  // Mutable strict-mode setting. game.settings does not exist in the mock
  // environment, so we add it here to drive isStrictCombatPreparationEnabled().
  let strict = false;
  Object.defineProperty(game, "settings", {
    configurable: true,
    get() {
      return {
        get: (_ns, key) =>
          key === "enforceStrictCombatPreparationRules" ? strict : undefined,
        set: () => {}
      };
    }
  });

  const setupPrep = () => {
    setCombat();
    caster.flags["sw25-taka:combatPreparationCasts"] = undefined;
    caster.system.mp.value = 20;
    rollQueue = [];
    chatCreations.length = 0;
    uiMessages.length = 0;
  };

  const expectRejected = async (label, fn, modality) => {
    const mpBefore = caster.system.mp.value;
    const result = await fn();
    assert.equal(result.cast, false, `${label}: ${modality} should be rejected`);
    assert.equal(
      caster.system.mp.value,
      mpBefore,
      `${label}: no MP spent on rejected ${modality}`
    );
    return result;
  };

  const expectPermitted = async (label, fn, modality) => {
    const mpBefore = caster.system.mp.value;
    const result = await fn();
    assert.equal(result.cast, true, `${label}: ${modality} should be permitted`);
    assert.equal(
      caster.system.mp.value,
      mpBefore - (result.mpSpent ?? 0),
      `${label}: MP spent on permitted ${modality}`
    );
    return result;
  };

  // ── Strict mode ON, during Combat Preparation ──────────────────────────

  {
    strict = true;
    setupPrep();

    // Conjuro sin △ mediante Major Action → Rechazado
    await expectRejected("strict: no-△ Major", () =>
      castSpellAsMajor({ actor: caster, spell: fireBolt }), "Major");

    // Conjuro con △ mediante Major Action → Rechazado
    await expectRejected("strict: △ Major", () =>
      castSpellAsMajor({ actor: caster, spell: wardSigil }), "Major");

    // Conjuro con △ mediante Combat Preparation → Permitido (SV 0)
    {
      gameTargets = [];
      const result = await expectPermitted("strict: △ Combat Prep", () =>
        castSpellInCombatPreparation({ actor: caster, spell: wardSigil }), "Combat Preparation");
      assert.equal(result.successValue, 0, "strict: Combat Preparation SV is 0");
    }

    // Conjuro sin △ mediante Combat Preparation → Rechazado
    await expectRejected("strict: no-△ Combat Prep", () =>
      castSpellInCombatPreparation({ actor: caster, spell: quickShieldCopy }), "Combat Preparation");

    // Conjuro con ⏩ mediante Minor Action → Permitido (reglas normales)
    {
      gameTargets = [];
      const result = await expectPermitted("strict: ⏩ Minor", () =>
        castSpellAsMinor({ actor: caster, spell: quickShield }), "Minor");
      assert.equal(result.successValue, 0, "strict: Minor SV is 0");
    }

    // Conjuro sin ⏩ mediante Minor Action → Rechazado
    await expectRejected("strict: no-⏩ Minor", () =>
      castSpellAsMinor({ actor: caster, spell: quickShieldCopy }), "Minor");

    strict = false;
    record("case 16a: strict mode ON during Combat Preparation — all routes validated");
  }

  // ── Strict mode OFF, during Combat Preparation ─────────────────────────

  {
    strict = false;
    setupPrep();

    // Conjuro sin △ mediante Major Action → Permitido
    {
      gameTargets = [{ actor: monsterOf("m-prep-a", "Prep Target A", "0 (10)") }];
      rollQueue = [[4, 4]]; // natural 8 + MP 7 = SV 15 > passive 10 → affected
      await expectPermitted("flexible: no-△ Major", () =>
        castSpellAsMajor({ actor: caster, spell: fireBolt }), "Major");
    }

    // Conjuro con △ mediante Major Action → Permitido
    {
      gameTargets = [];
      rollQueue = [[4, 4]]; // natural 8 + MP 7 = SV 15
      await expectPermitted("flexible: △ Major", () =>
        castSpellAsMajor({ actor: caster, spell: wardSigil }), "Major");
    }

    // Conjuro con △ mediante Combat Preparation → Permitido
    {
      gameTargets = [];
      const result = await expectPermitted("flexible: △ Combat Prep", () =>
        castSpellInCombatPreparation({ actor: caster, spell: wardSigil }), "Combat Preparation");
      assert.equal(result.successValue, 0, "flexible: Combat Preparation SV is 0");
    }

    // Conjuro sin △ mediante Combat Preparation → Rechazado
    await expectRejected("flexible: no-△ Combat Prep", () =>
      castSpellInCombatPreparation({ actor: caster, spell: quickShieldCopy }), "Combat Preparation");

    // Minor Action sin cambios respecto a sus reglas normales
    {
      gameTargets = [];
      const result = await expectPermitted("flexible: ⏩ Minor", () =>
        castSpellAsMinor({ actor: caster, spell: quickShield }), "Minor");
      assert.equal(result.successValue, 0);
    }

    record("case 16b: strict mode OFF during Combat Preparation — flexible behavior validated");
  }

  // ── After initiative started ───────────────────────────────────────────

  {
    strict = true;
    setCombat();
    combatState.started = true; // initiative rolled, preparation over
    caster.flags["sw25-taka:combatPreparationCasts"] = undefined;
    caster.system.mp.value = 20;
    rollQueue = [];
    chatCreations.length = 0;
    uiMessages.length = 0;

    // Major Action permitida para todos los conjuros
    {
      gameTargets = [{ actor: monsterOf("m-post", "Post Target", "0 (10)") }];
      rollQueue = [[4, 4]]; // natural 8 + MP 7 = SV 15 > passive 10 → affected
      await expectPermitted("post-initiative: Major", () =>
        castSpellAsMajor({ actor: caster, spell: fireBolt }), "Major");
    }

    // Modalidad especial Combat Preparation rechazada después de la iniciativa
    await expectRejected("post-initiative: Combat Prep", () =>
      castSpellInCombatPreparation({ actor: caster, spell: wardSigil }), "Combat Preparation");

    // Minor Action conserva sus reglas normales
    {
      gameTargets = [];
      const result = await expectPermitted("post-initiative: Minor", () =>
        castSpellAsMinor({ actor: caster, spell: quickShield }), "Minor");
      assert.equal(result.successValue, 0);
    }

    record("case 16c: after initiative — normal modalities restored, preparation rejected");
  }

  // ── Out of combat ──────────────────────────────────────────────────────

  {
    clearCombat();
    caster.system.mp.value = 20;
    rollQueue = [];
    chatCreations.length = 0;
    uiMessages.length = 0;

    // Todos los conjuros con modalidades normales, sin △ restricción
    {
      gameTargets = [{ actor: monsterOf("m-oc-a", "OC Target A", "0 (10)") }];
      rollQueue = [[4, 4]]; // natural 8 + MP 7 = SV 15 > passive 10 → affected
      await expectPermitted("out-of-combat: Major (no △)", () =>
        castSpellAsMajor({ actor: caster, spell: fireBolt }), "Major");
    }

    {
      gameTargets = [];
      rollQueue = [[4, 4]]; // natural 8 + MP 7 = SV 15
      await expectPermitted("out-of-combat: Major (△)", () =>
        castSpellAsMajor({ actor: caster, spell: wardSigil }), "Major");
    }

    // Combat Preparation modalidad rechazada fuera de combate (no hay preparación)
    await expectRejected("out-of-combat: Combat Prep", () =>
      castSpellInCombatPreparation({ actor: caster, spell: wardSigil }), "Combat Preparation");

    record("case 16d: out of combat — normal modalities for all, preparation unavailable");
  }
}

// ── 17. Temporary modifiers: the SHARED dialog seeds the Magic Power parts ─

{
  // The prompt is the SHARED dialog of rules/roll-modifiers.mjs: the sheets
  // inject openRollModifiersDialog on Shift+click; tests inject a mock. The
  // roll stays a plain 2d6 — the enabled modifiers join the EFFECTIVE Magic
  // Power of the SV, never the dice.
  clearCombat();
  caster.system.mp.value = 20;
  gameTargets = [];
  rollQueue = [[4, 4]]; // natural 8
  chatCreations.length = 0;
  uiMessages.length = 0;

  const prompted = [];
  const promptModifiers = async config => {
    prompted.push(config);
    // The player keeps the permanent parts and adds a temporary +2 blessing.
    return [
      ...config.parts.map(part => ({ ...part })),
      { label: "Blessing", value: 2, enabled: true, temporary: true }
    ];
  };

  const result = await castSpellAsMajor({ actor: caster, spell: fireBolt, promptModifiers });
  assert.equal(result.cast, true);
  assert.equal(result.check.magicPower, 9, "the temporary modifier joins the effective Magic Power (7 + 2)");
  assert.equal(result.check.successValue, 17, "SV = natural 8 + effective Magic Power 9");
  assert.equal(caster.system.mp.value, 14, "the MP cost is paid only after the dialog confirmed");
  // The dialog was seeded with the PERMANENT Magic Power composition.
  assert.equal(prompted.length, 1, "the shared dialog was opened once, seeded with permanent parts");
  const seededLabels = prompted[0].parts.map(part => part.label);
  assert.ok(seededLabels.includes("Sorcerer level"), "the casting class level is a seeded permanent part");
  assert.ok(seededLabels.includes("Intelligence bonus"), "the Intelligence bonus is a seeded permanent part");
  assert.ok(seededLabels.includes("Effects"), "the effect ledger's combat.magicPower is a seeded permanent part");
  assert.equal(prompted[0].diceFormula, "2d6", "the dialog shows the plain 2d6 roll");
  const card = lastCastCard();
  assert.ok(card.includes("SV 17"), "the card shows the SV with the temporary modifier applied");
  assert.ok(card.includes("Blessing"), "the card breakdown shows the temporary modifier");
  assert.ok(card.includes('data-success-value="17"'), "the damage button carries the SV WITH the temporary modifier");
  record("case 17a: temporary modifiers join the effective Magic Power of the SV");
}

{
  // Closing/cancelling the shared dialog aborts the cast BEFORE the MP cost:
  // no MP is spent and no card is posted (mirrors the attack flow contract).
  clearCombat();
  caster.system.mp.value = 20;
  gameTargets = [];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const before = caster.system.mp.value;
  const result = await castSpellAsMajor({ actor: caster, spell: fireBolt, promptModifiers: async () => null });
  assert.equal(result.cast, false, "cancelling the shared dialog aborts the cast");
  assert.equal(result.cancelled, true, "the abort is a clean cancellation");
  assert.equal(caster.system.mp.value, before, "a cancelled cast spends NO MP");
  assert.equal(chatCreations.length, 0, "a cancelled cast posts no card");
  record("case 17b: cancelling the shared dialog aborts the cast before the MP cost");
}

{
  // Without a prompt (the default), the cast behaves exactly as before: the
  // permanent Magic Power composition feeds the SV and no dialog opens.
  clearCombat();
  caster.system.mp.value = 20;
  gameTargets = [];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: fireBolt });
  assert.equal(result.cast, true);
  assert.equal(result.check.magicPower, 7, "no prompt: the permanent Magic Power 7 is used unchanged");
  assert.equal(result.check.successValue, 15);
  assert.equal(caster.system.mp.value, 14);
  record("case 17c: no prompt injected — the permanent Magic Power is used unchanged");
}

// ── 18. Damage-card detail anchors stay unique across module reloads ───────

{
  clearCombat();
  chatCreations.length = 0;
  rollQueue = [[3, 2]];
  await rollSpellPowerTableDamage({ actor: caster, spell: fireBolt, castingClass: resolveCastingClass(caster, fireBolt) });

  // A Foundry reload keeps old chat messages but evaluates this module again.
  // A module-local counter would restart at zero and reuse their detail ids.
  const reloadedDamageModule = await import(`../module/rules/spell-damage.mjs?reload=${Date.now()}`);
  rollQueue = [[4, 3]];
  await reloadedDamageModule.rollSpellPowerTableDamage({ actor: caster, spell: fireBolt, castingClass: resolveCastingClass(caster, fireBolt) });

  const detailIds = chatCreations.flatMap(message =>
    Array.from(String(message.content).matchAll(/id="(spell-damage-card-[^"]+)"/g), match => match[1])
  );
  assert.equal(detailIds.length, 2, "each damage card has one expandable final-damage breakdown");
  assert.equal(new Set(detailIds).size, detailIds.length, "old and new damage cards never reuse detail ids");
  record("case 18: spell-damage detail anchors remain unique across module reloads");
}

// ── 19. Explicit Instant/X immediate components stay transient ─────────────

{
  setCombat();
  combatState.started = true;
  caster.system.mp.value = 20;
  const target = monsterOf("instant-x-chilling", "Ice Troll", "1 (1)");
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: chillingBreath, dialogs });
  assert.equal(result.cast, true);
  const card = lastCastCard();
  assert.ok(card.includes("Roll Damage"), "Chilling Breath keeps its manual damage action");
  assert.ok(card.includes(`data-target-id="${target.uuid}"`), "the immediate damage component enables a target-specific manual roll");
  assert.equal(target.effects.length, 1, "the persistent Instant/X component is still created");
  assert.deepEqual(target.effects[0].system.changes,
    [{ key: "combat.accuracy", type: "add", value: -2 }, { key: "combat.evasion", type: "add", value: -2 }],
    "Chilling Breath's registered rider (Monstrous Lore p. 24) rides the persistent effect; immediate data is not stored");
  assert.ok(!("instantX" in target.effects[0].system), "DEC-49 schema remains unchanged");
  assert.equal(rollQueue.length, 0, "casting consumed only its spellcasting check; damage was not rolled automatically");

  caster.system.mp.value = 20;
  const waterRecipient = monsterOf("instant-x-water", "Thirsty Ally", "1 (1)");
  gameTargets = [{ actor: waterRecipient }];
  rollQueue = [[3, 4]];
  chatCreations.length = 0;
  const waterResult = await castSpellAsMajor({ actor: caster, spell: healingWater, dialogs });
  assert.equal(waterResult.cast, true);
  assert.ok(lastCastCard().includes("The Healing Water is created now."), "the non-damage immediate component is resolved during casting");
  assert.ok(lastCastCard().includes("not automatic"), "drinking and healing remain a later manual action");
  assert.equal(waterRecipient.effects.length, 1, "the persistent water duration queue remains intact");
  assert.equal(waterRecipient.effects[0].system.changes.length, 0);
  assert.equal(rollQueue.length, 0);
  record("case 19: damage and non-damage immediate components resolve at cast; only persistent data is stored");
}

// Immortal Image (Abyss Breaker p. 24): the healing action replaces the
// generic damage roll. The rider remains manual and casting rolls nothing.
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
  record("case 19b: Immortal Image exposes manual healing instead of a damage roll");
}

{
  const failingSpell = SPELL("instant-x-failure", "Immediate Failure Probe", {
    target: "character",
    duration: "Instant/3 minutes (18 rounds)",
    resistance: "none"
  });
  let attempts = 0;
  const unregister = registerSw25InstantXImmediateHandler(failingSpell.name, async () => {
    attempts += 1;
    throw new Error("simulated immediate failure");
  });
  const originalError = console.error;
  console.error = () => {};
  try {
    caster.system.mp.value = 20;
    const target = monsterOf("instant-x-failure-target", "Failure Probe Target", "1 (1)");
    gameTargets = [{ actor: target }];
    rollQueue = [[3, 4]];
    const result = await castSpellAsMajor({ actor: caster, spell: failingSpell, dialogs });
    assert.equal(result.cast, true, "an immediate-component failure does not abort the cast");
    assert.equal(attempts, 1, "the failed immediate action is not retried");
    assert.equal(target.effects.length, 1, "persistent creation continues after an immediate failure");
  } finally {
    unregister();
    console.error = originalError;
  }
  record("case 20: immediate failure is not replayed and does not prevent the persistent component");
}

// ── Freeze rider: the spell-effect-changes registry fills the persistent
// component's `changes` (CR III p. 166: -4 on all Skill Checks, 1 round) ────

{
  setCombat();
  combatState.started = true;
  caster.system.mp.value = 30;
  const target = monsterOf("freeze-target", "Frozen Troll", "1 (10)");
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]]; // SV 15 > passive 10 → affected
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: freeze, dialogs });
  assert.equal(result.cast, true);
  assert.equal(target.effects.length, 1, "the persistent Instant/X component is created");
  assert.deepEqual(
    target.effects[0].system.changes,
    [{ key: "skill.all", type: "add", value: -4 }],
    "Freeze's rider is stored as a real change on the same effect (same castId/duration)"
  );
  record("case 20b: Freeze persistent effect carries the skill.all -4 change");
}

{
  // Resisted (Half) target: no marker, hence no rider.
  setCombat();
  combatState.started = true;
  caster.system.mp.value = 30;
  const resisted = monsterOf("freeze-resisted", "Iron Troll", "1 (30)");
  gameTargets = [{ actor: resisted }];
  rollQueue = [[4, 4]]; // SV 15 does not exceed passive 30 → resisted
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: freeze, dialogs });
  assert.equal(result.cast, true);
  assert.equal(result.targetResults[0].resisted, true);
  assert.equal(resisted.effects.length, 0, "a resisted target gets no effect and no rider");
  record("case 20c: resisted Half target receives no persistent effect (no rider)");
}

{
  // The registry key is canonical: a markered spelling resolves the same entry.
  setCombat();
  combatState.started = true;
  caster.system.mp.value = 30;
  const target = monsterOf("freeze-marked-target", "Marked Troll", "1 (10)");
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: freezeMarkered, dialogs });
  assert.equal(result.cast, true);
  assert.equal(target.effects.length, 1);
  assert.deepEqual(target.effects[0].system.changes, [{ key: "skill.all", type: "add", value: -4 }],
    "⏩Freeze resolves the canonical \"freeze\" registry entry");
  record("case 20d: markered spell name resolves the canonical registry key");
}

{
  // Unregistered spells keep changes: [] (Chilling Breath behavior preserved).
  setCombat();
  combatState.started = true;
  caster.system.mp.value = 30;
  const target = monsterOf("chilling-target", "Chilled Troll", "1 (10)");
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: chillingBreath, dialogs });
  assert.equal(result.cast, true);
  assert.equal(target.effects.length, 1);
  assert.deepEqual(target.effects[0].system.changes,
    [{ key: "combat.accuracy", type: "add", value: -2 }, { key: "combat.evasion", type: "add", value: -2 }],
    "Chilling Breath (registered, Monstrous Lore p. 24) carries its rider changes");
  record("case 20e: registered spells carry their rider changes on the persistent effect");
}

{
  // The registry is exportable: future spells register their own changes.
  const riderSpell = SPELL("cold-rain-probe", "Cold Rain Probe", {
    mpCost: 5,
    hasPowerTable: false,
    target: "character",
    duration: "Instant/10 seconds (1 round)",
    resistance: "half"
  });
  assert.throws(() => registerSw25SpellEffectChanges("", []), TypeError);
  assert.throws(() => registerSw25SpellEffectChanges("x", "not-an-array"), TypeError);
  const unregister = registerSw25SpellEffectChanges("Cold Rain Probe", [{ key: "combat.evasion", type: "add", value: -1 }]);
  setCombat();
  combatState.started = true;
  caster.system.mp.value = 30;
  const target = monsterOf("cold-rain-target", "Rained Troll", "1 (10)");
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: riderSpell, dialogs });
  assert.equal(result.cast, true);
  assert.deepEqual(target.effects[0].system.changes, [{ key: "combat.evasion", type: "add", value: -1 }],
    "a registered spell's changes land on its persistent effect");
  unregister();
  const target2 = monsterOf("cold-rain-target-2", "Rained Troll 2", "1 (10)");
  gameTargets = [{ actor: target2 }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  await castSpellAsMajor({ actor: caster, spell: riderSpell, dialogs });
  assert.deepEqual(target2.effects[0].system.changes, [], "after unregister the changes are gone again");
  record("case 20f: registerSw25SpellEffectChanges is exportable and reversible");
}

// ── 21. Dispel Magic: eligibility, strict SV comparison, EffectService ─────

const dispelMagic = SPELL("dispel-magic", "Dispel Magic", {
  mpCost: 3,
  hasPowerTable: false,
  metadata: "Target: 1 Spell\nDuration: Instant\nResistance: Neg",
  target: "spell",
  duration: "Instant",
  resistance: "neg"
});

const addProbeEffect = (actor, id, overrides = {}) => {
  const effect = new MockEffect({
    type: "sw25Effect",
    id,
    name: overrides.name ?? id,
    system: {
      family: overrides.family ?? id,
      rank: 0,
      successValue: 10,
      durationScale: "rounds",
      initialDuration: 3,
      remainingDuration: 3,
      isMagical: true,
      resistance: "neg",
      effectType: null,
      successValueSource: "check",
      castId: null,
      effectScope: null,
      gmOnly: false,
      ...overrides.system
    }
  });
  actor.effects.push(effect);
  return effect;
};

{
  clearCombat();
  const target = monsterOf("dispel-target-a", "Dispel Target", "1 (1)");
  const effect = addProbeEffect(target, "probe-shield", { name: "Shield Probe" });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]]; // natural 8 + Magic Power 7 = SV 15
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: dispelMagic, dialogs });
  assert.equal(result.cast, true);
  assert.equal(result.check.successValue, 15);
  assert.equal(target.effects.length, 0, "the eligible effect was removed through the effect service");
  assert.equal(effect.system.successValue, 10, "the stored effect SV was read, never rewritten");
  const card = lastCastCard();
  assert.ok(card.includes("Neg (target effect SV comparison)"), "the card states that Dispel Magic compares the effect SV, not a creature resistance");
  assert.ok(card.includes("Shield Probe"), "the targeted effect is named");
  assert.ok(card.includes("SV 15 exceeds the effect's SV 10"), "the strict comparison result is explained");
  assertOutcomeBadge(card, "SUCCESS", "sw25-spell-outcome-success");
  assert.equal(rollQueue.length, 0, "no resistance roll was made");
  record("case 21a: Dispel Magic — eligible magical effect removed by a higher SV");
}

{
  const target = monsterOf("dispel-target-b", "Dispel Target B", "1 (1)");
  addProbeEffect(target, "probe-equal", { name: "Equal Probe", system: { successValue: 15 } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]]; // SV 15 — exactly equal
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: dispelMagic, dialogs });
  assert.equal(result.cast, true);
  assert.equal(target.effects.length, 1, "an equal SV does NOT remove the effect");
  const card = lastCastCard();
  assert.ok(card.includes("does not exceed the effect's SV 15 (ties do not cancel)"));
  assertOutcomeBadge(card, "FAILED", "sw25-spell-outcome-failure");
  record("case 21b: Dispel Magic — equality resists; the effect remains untouched");
}

{
  const target = monsterOf("dispel-target-c", "Dispel Target C", "1 (1)");
  addProbeEffect(target, "probe-magical", { name: "Magical Probe", system: { successValue: 2 } });
  addProbeEffect(target, "probe-nonmagical", { name: "Technique Probe", system: { isMagical: false, successValue: 2 } });
  addProbeEffect(target, "probe-curse", { name: "Curse Probe", system: { effectType: "Curse", successValue: 2 } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[5, 5]]; // SV 17
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: dispelMagic, dialogs });
  assert.equal(result.cast, true);
  assert.equal(target.effects.length, 2, "only the eligible magical effect was removed");
  assert.ok(target.effects.some(effect => effect.id === "probe-nonmagical"), "non-magical effects are never targeted");
  assert.ok(target.effects.some(effect => effect.id === "probe-curse"), "Curse effects are never targeted");
  const card = lastCastCard();
  assert.ok(card.includes("Technique Probe"), "the ineligible non-magical effect is reported");
  assert.ok(card.includes("Curse Probe"), "the ineligible Curse effect is reported");
  assert.ok(card.includes("cannot be removed"));
  assertOutcomeBadge(card, "SUCCESS", "sw25-spell-outcome-success");
  record("case 21c: Dispel Magic — non-magical and Curse effects stay untouched regardless of SV");
}

{
  const target = monsterOf("dispel-target-d", "Dispel Target D", "1 (1)");
  addProbeEffect(target, "probe-low", { name: "Low Probe", system: { successValue: 5 } });
  addProbeEffect(target, "probe-high", { name: "High Probe", system: { successValue: 29 } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]]; // SV 15
  chatCreations.length = 0;
  const chooserCalls = [];
  const result = await castSpellAsMajor({
    actor: caster,
    spell: dispelMagic,
    dialogs: {
      ...dialogs,
      declareEffect: async ({ candidates }) => {
        chooserCalls.push({ owners: candidates.map(candidate => candidate.target.name), names: candidates.map(candidate => candidate.effect.name) });
        const chosen = candidates.find(candidate => candidate.effect.id === "probe-low");
        return { selection: { actorUuid: chosen.target.uuid, effectId: chosen.effect.id } };
      }
    }
  });
  assert.equal(result.cast, true);
  assert.equal(chooserCalls.length, 1, "multiple eligible effects require an explicit single target");
  assert.deepEqual(chooserCalls[0].names, ["Low Probe", "High Probe"]);
  assert.equal(target.effects.length, 1);
  assert.equal(target.effects[0].id, "probe-high", "only the chosen effect is compared and removed");
  const card = lastCastCard();
  assert.ok(card.includes("High Probe"), "the unchosen eligible effect is reported");
  assert.ok(card.includes("was not targeted and remains in place"));
  record("case 21d: Dispel Magic — the chooser selects the single spell targeted ('Target: 1 spell')");
}

{
  const target = monsterOf("dispel-target-e", "Dispel Target E", "1 (1)");
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: dispelMagic, dialogs });
  assert.equal(result.cast, true);
  assert.equal(target.effects.length, 0);
  const card = lastCastCard();
  assert.ok(card.includes("there is no system effect to target"));
  assertOutcomeBadge(card, "NO VALID TARGET", "sw25-spell-outcome-failure");
  record("case 21e: Dispel Magic — a target with no system effects produces NO VALID TARGET");
}

{
  // Always-cast principle (2026-12-07): a targetless Dispel is NEVER blocked —
  // the cast resolves, the MP cost is paid and the card reports the cast and
  // the roll with NO success/failure verdict and NO cancellation context; the
  // GM manages the outcome.
  caster.system.mp.value = 20;
  gameTargets = [];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: dispelMagic, dialogs });
  assert.equal(result.cast, true, "no target does not abort the cast after the MP cost");
  assert.equal(caster.system.mp.value, 17, "the MP cost is deducted without a target");
  assert.equal(result.check.successValue, 15, "the Spellcasting check is rolled without a target");
  const card = lastCastCard();
  assert.ok(card.includes("natural 8"), "the card reports the roll itself");
  assert.ok(!card.includes("no effect owner was targeted"), "a targetless Dispel reports no cancellation context");
  assert.ok(!card.includes("sw25-spell-outcome-badge"), "a targetless Dispel carries NO success/failure verdict");
  record("case 21e-bis: Dispel Magic — targetless cast: cost paid, roll reported, no verdict");
}

{
  const target = monsterOf("dispel-target-f", "Dispel Target F", "1 (1)");
  addProbeEffect(target, "probe-unrecorded", { name: "Unrecorded Probe", system: { isMagical: null, successValue: 1 } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: dispelMagic, dialogs });
  assert.equal(result.cast, true);
  assert.equal(target.effects.length, 1, "an unrecorded magical status is not guessed as magical");
  assert.ok(lastCastCard().includes("explicitly classified as magical"));
  record("case 21f: Dispel Magic — legacy/unrecorded magical status is never inferred");
}

{
  const target = monsterOf("dispel-target-g", "Dispel Target G", "1 (1)");
  addProbeEffect(target, "probe-very-high", { name: "Very High Probe", system: { successValue: 30 } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[6, 6]]; // natural double 6: automatic success, SV 12+7+5 = 24
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: dispelMagic, dialogs });
  assert.equal(result.cast, true);
  assert.equal(target.effects.length, 0, "automatic success cancels even below the stored SV (CR I p. 166)");
  const card = lastCastCard();
  assert.ok(card.includes("Automatic success (natural double 6)"));
  assertOutcomeBadge(card, "AUTOMATIC SUCCESS", "sw25-spell-outcome-automatic");
  record("case 21g: Dispel Magic — natural double 6 is an automatic cancellation success");
}

{
  // The removal is GM-authoritative: a rejected write is reported, the effect
  // survives, and the outcome is never presented as a successful cancellation.
  const target = monsterOf("dispel-target-h", "Dispel Target H", "1 (1)");
  const effect = addProbeEffect(target, "probe-locked", { name: "Locked Probe", system: { successValue: 2 } });
  const realDelete = effect.delete.bind(effect);
  effect.delete = async () => { throw new Error("Database locked"); };
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]]; // SV 15 > 2
  chatCreations.length = 0;
  try {
    const result = await castSpellAsMajor({ actor: caster, spell: dispelMagic, dialogs });
    assert.equal(result.cast, true);
    assert.equal(target.effects.length, 1, "a failed authoritative removal leaves the effect untouched");
    const card = lastCastCard();
    assert.ok(card.includes("The removal failed (write-failed)"), "the card reports the rejected write");
    assertOutcomeBadge(card, "FAILED", "sw25-spell-outcome-failure");
  } finally {
    effect.delete = realDelete;
  }
  record("case 21h: Dispel Magic — a rejected removal is reported and the effect survives");
}

{
  // A player client must not write effects locally. With no connected GM the
  // relay refuses up front (`no-gm`); nothing is deleted and nothing hangs.
  const target = monsterOf("dispel-target-i", "Dispel Target I", "1 (1)");
  addProbeEffect(target, "probe-player", { name: "Player Probe", system: { successValue: 2 } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  mockUserIsGM = false;
  mockActiveGm = null;
  try {
    const result = await castSpellAsMajor({ actor: caster, spell: dispelMagic, dialogs });
    assert.equal(result.cast, true);
    assert.equal(target.effects.length, 1, "a player client never deletes the effect directly");
    assert.ok(lastCastCard().includes("The removal failed (no-gm)"), "the missing GM is reported as the removal failure");
    assert.ok(socketEmissions.length === 0, "without a connected GM no relay request is emitted");
  } finally {
    mockUserIsGM = true;
    mockActiveGm = { id: "gm-user" };
  }
  record("case 21i: Dispel Magic — a player client delegates to the relay and never writes locally");
}

{
  // CR I p. 167: "only one magic or effect can be removed" — even when the
  // caster has several effect owners selected, a single cast removes ONE.
  const first = monsterOf("dispel-owner-1", "Owner One", "1 (1)");
  const second = monsterOf("dispel-owner-2", "Owner Two", "1 (1)");
  addProbeEffect(first, "probe-owner-1", { name: "Owner One Probe", system: { successValue: 2 } });
  addProbeEffect(second, "probe-owner-2", { name: "Owner Two Probe", system: { successValue: 2 } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: first }, { actor: second }];
  rollQueue = [[5, 5]]; // SV 17 beats both
  chatCreations.length = 0;
  const seen = [];
  const result = await castSpellAsMajor({
    actor: caster,
    spell: dispelMagic,
    dialogs: {
      ...dialogs,
      declareEffect: async ({ candidates }) => {
        seen.push(candidates.map(candidate => `${candidate.target.name}/${candidate.effect.name}`));
        const chosen = candidates.find(candidate => candidate.effect.id === "probe-owner-2");
        return { selection: { actorUuid: chosen.target.uuid, effectId: chosen.effect.id } };
      }
    }
  });
  assert.equal(result.cast, true);
  assert.deepEqual(seen, [["Owner One/Owner One Probe", "Owner Two/Owner Two Probe"]],
    "one chooser sees every eligible effect across the selected owners");
  assert.equal(first.effects.length, 1, "the effects on the unselected owner survive");
  assert.equal(second.effects.length, 0, "the chosen effect is removed once");
  assert.ok(lastCastCard().includes("Owner One Probe"), "the untouched eligible effect is still reported");
  record("case 21j: Dispel Magic — one cast removes exactly one effect across all selected owners");
}

// ── 21k. Declaration timing and information hiding ─────────────────────────

{
  // CR I p. 167: the effect is declared IN ADVANCE, so the declaration runs
  // before the Spellcasting roll and never shows the passive Success Values.
  const target = monsterOf("dispel-target-k", "Dispel Target K", "1 (1)");
  addProbeEffect(target, "probe-declare", { name: "Declared Probe", system: { successValue: 30 } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const rollMessagesBefore = rollMessages.length;
  let rollsAtDeclaration = null;
  const result = await castSpellAsMajor({
    actor: caster,
    spell: dispelMagic,
    dialogs: {
      ...dialogs,
      declareEffect: async ({ candidates }) => {
        rollsAtDeclaration = rollMessages.length - rollMessagesBefore;
        const chosen = candidates[0];
        return { selection: { actorUuid: chosen.target.uuid, effectId: chosen.effect.id } };
      }
    }
  });
  assert.equal(result.cast, true);
  assert.equal(rollsAtDeclaration, 0, "the effect is declared BEFORE the Spellcasting roll");
  assert.equal(target.effects.length, 1, "SV 15 does not beat the declared SV 30");
  record("case 21k: Dispel Magic — the target effect is declared before the roll");
}

{
  // The DEFAULT declaration dialog lists owners and effect names only: no
  // passive Success Value is displayed before the attempt.
  const target = monsterOf("dispel-target-k2", "Dispel Target K2", "1 (1)");
  addProbeEffect(target, "probe-secret-sv", { name: "Hidden SV Probe", system: { successValue: 30 } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const dialogsBefore = dialogV2Calls.length;
  dialogV2Answers.push("effect-0");
  const result = await castSpellAsMajor({ actor: caster, spell: dispelMagic, dialogs: { askOptional: dialogs.askOptional } });
  assert.equal(result.cast, true);
  const declaration = dialogV2Calls[dialogsBefore];
  assert.ok(declaration, "the default declaration dialog was used");
  assert.ok(declaration.content.includes("BEFORE the Spellcasting check"));
  for (const button of declaration.buttons) {
    assert.ok(!/SV\s*\d/.test(button.label), `the declaration hides passive Success Values ("${button.label}")`);
    assert.ok(!button.label.includes("30"), "the stored SV never appears in a declaration label");
  }
  assert.equal(target.effects.length, 1, "SV 15 does not beat SV 30");
  record("case 21k-bis: Dispel Magic — the declaration never reveals passive Success Values");
}

// ── 21l. gmOnly effects are never exposed ──────────────────────────────────

{
  const target = monsterOf("dispel-target-l", "Dispel Target L", "1 (1)");
  addProbeEffect(target, "probe-visible", { name: "Visible Probe", system: { successValue: 30 } });
  addProbeEffect(target, "probe-concealed", { name: "Concealed Main Section", system: { successValue: 2, gmOnly: true } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  let offered = null;
  mockUserIsGM = false;
  try {
    const result = await castSpellAsMajor({
      actor: caster,
      spell: dispelMagic,
      dialogs: {
        ...dialogs,
        declareEffect: async ({ candidates }) => {
          offered = candidates.map(candidate => candidate.effect.id);
          return { selection: null }; // no removal: no GM relay is needed
        }
      }
    });
    assert.equal(result.cast, true);
    assert.deepEqual(offered, ["probe-visible"], "a player is never offered gmOnly effects");
    const card = lastCastCard();
    assert.ok(!card.includes("Concealed Main Section"), "the public card never names the hidden effect");
    assert.ok(card.includes("Visible Probe"), "the visible effect is still reported");
    assert.equal(target.effects.length, 2, "nothing was removed without a declaration");
  } finally {
    mockUserIsGM = true;
  }
  record("case 21l: Dispel Magic — gmOnly effects are hidden from the player selection and the card");
}

{
  // The GM view keeps gmOnly effects: they can be declared and removed
  // through the same GM-authoritative path.
  const target = monsterOf("dispel-target-l2", "Dispel Target L2", "1 (1)");
  addProbeEffect(target, "probe-gm-concealed", { name: "Concealed Main Section", system: { successValue: 2, gmOnly: true } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: dispelMagic, dialogs });
  assert.equal(result.cast, true);
  assert.equal(target.effects.length, 0, "the GM can declare and remove a gmOnly effect");
  record("case 21l-bis: Dispel Magic — the GM view can still declare gmOnly effects");
}

// ── 21m. Stale or forged declarations are rejected ─────────────────────────

{
  const target = monsterOf("dispel-target-m", "Dispel Target M", "1 (1)");
  const declared = addProbeEffect(target, "probe-stale", { name: "Stale Probe", system: { successValue: 2 } });
  addProbeEffect(target, "probe-survivor", { name: "Survivor Probe", system: { successValue: 2 } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[5, 5]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({
    actor: caster,
    spell: dispelMagic,
    dialogs: {
      ...dialogs,
      declareEffect: async () => {
        const selection = { actorUuid: target.uuid, effectId: declared.id };
        await declared.delete(); // the effect disappears between declare and result
        return { selection };
      }
    }
  });
  assert.equal(result.cast, true);
  assert.ok(lastCastCard().includes("no longer a valid target"), "a stale declaration is rejected, not trusted");
  assert.deepEqual(target.effects.map(effect => effect.id), ["probe-survivor"], "no other effect is removed by a stale declaration");
  record("case 21m: Dispel Magic — a stale declaration removes nothing");
}

{
  const target = monsterOf("dispel-target-m2", "Dispel Target M2", "1 (1)");
  addProbeEffect(target, "probe-real", { name: "Real Probe", system: { successValue: 2 } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[5, 5]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({
    actor: caster,
    spell: dispelMagic,
    dialogs: {
      ...dialogs,
      declareEffect: async () => ({ selection: { actorUuid: target.uuid, effectId: "forged-effect-id" } })
    }
  });
  assert.equal(result.cast, true);
  assert.ok(lastCastCard().includes("no longer a valid target"), "a forged effect id is rejected");
  assert.equal(target.effects.length, 1, "a forged id never removes an effect");
  record("case 21m-bis: Dispel Magic — a forged client selection is rejected");
}

// ── 21n/21o. Area scope: /Space vs /All and /Z ─────────────────────────────

{
  const first = monsterOf("dispel-space-a", "Space Owner A", "1 (1)");
  const second = monsterOf("dispel-space-b", "Space Owner B", "1 (1)");
  const third = monsterOf("dispel-space-c", "Space Owner C", "1 (1)");
  addProbeEffect(first, "probe-space-a", { name: "Area Spell", system: { successValue: 2, castId: "cast-space-1", effectScope: "space" } });
  addProbeEffect(second, "probe-space-b", { name: "Area Spell", system: { successValue: 2, castId: "cast-space-1", effectScope: "space" } });
  addProbeEffect(third, "probe-space-c", { name: "Area Spell", system: { successValue: 2, castId: "cast-space-2", effectScope: "space" } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: first }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: dispelMagic, dialogs });
  assert.equal(result.cast, true);
  assert.equal(first.effects.length, 0, "the declared representation is removed");
  assert.equal(second.effects.length, 0, "the SAME casting's other Actor representation is removed too (CR I p. 167)");
  assert.equal(third.effects.length, 1, "a different casting of the same spell is untouched");
  assert.ok(lastCastCard().includes("one effect for the whole area"), "the card explains the shared /Space removal");
  record("case 21n: Dispel Magic — /Space removes every representation of the declared casting");
}

{
  const first = monsterOf("dispel-all-a", "All Owner A", "1 (1)");
  const second = monsterOf("dispel-all-b", "All Owner B", "1 (1)");
  addProbeEffect(first, "probe-all-a", { name: "Area Spell", system: { successValue: 2, castId: "cast-all-1", effectScope: "all" } });
  addProbeEffect(second, "probe-all-b", { name: "Area Spell", system: { successValue: 2, castId: "cast-all-1", effectScope: "all" } });
  addProbeEffect(second, "probe-limited-b", { name: "Limited Spell", system: { successValue: 2, castId: "cast-all-1", effectScope: "limited" } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: first }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: dispelMagic, dialogs });
  assert.equal(result.cast, true);
  assert.equal(first.effects.length, 0, "the declared character's effect is removed");
  assert.equal(second.effects.length, 2, "/All and /Z effects on other characters are NEVER removed together");
  record("case 21o: Dispel Magic — /All and /Z stay individual per character");
}

// ── 21p/21q. Unrecorded Success Value vs legitimate zero ───────────────────

{
  const target = monsterOf("dispel-target-p", "Dispel Target P", "1 (1)");
  addProbeEffect(target, "probe-unknown-sv", { name: "Unknown SV Probe", system: { successValue: 0, successValueSource: null } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const dialogsBefore = dialogV2Calls.length;
  dialogV2Answers.push(20); // the GM determines the unrecorded SV in the recovery dialog
  const result = await castSpellAsMajor({ actor: caster, spell: dispelMagic, dialogs });
  assert.equal(result.cast, true);
  assert.ok(dialogV2Calls.length > dialogsBefore, "the GM-side recovery dialog opens for the unrecorded SV (CR I p. 167)");
  assert.equal(target.effects.length, 1, "the GM-determined SV 20 resists SV 15 — no silent zero was used");
  assert.ok(lastCastCard().includes("does not exceed the effect's SV 20"));
  record("case 21p: Dispel Magic — an unrecorded SV is determined by the GM, never treated as 0");
}

{
  const target = monsterOf("dispel-target-p2", "Dispel Target P2", "1 (1)");
  addProbeEffect(target, "probe-no-recovery", { name: "No Recovery Probe", system: { successValue: 0, successValueSource: null } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  dialogV2Answers.push(null); // the GM declines to determine a value
  const result = await castSpellAsMajor({ actor: caster, spell: dispelMagic, dialogs });
  assert.equal(result.cast, true);
  assert.equal(target.effects.length, 1, "without a GM-determined value nothing is removed");
  assert.ok(lastCastCard().includes("not recorded"), "the card explains the missing Success Value");
  record("case 21p-bis: Dispel Magic — an SV the GM declines to determine removes nothing");
}

{
  const target = monsterOf("dispel-target-q", "Dispel Target Q", "1 (1)");
  addProbeEffect(target, "probe-zero", { name: "Zero SV Probe", system: { successValue: 0, successValueSource: "none" } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const dialogsBefore = dialogV2Calls.length;
  const result = await castSpellAsMajor({ actor: caster, spell: dispelMagic, dialogs });
  assert.equal(result.cast, true);
  assert.equal(dialogV2Calls.length, dialogsBefore, "a recorded SV 0 is authoritative: no recovery dialog opens");
  assert.equal(target.effects.length, 0, "SV 15 beats the legitimate SV 0");
  record("case 21q: Dispel Magic — a legitimate SV 0 is not confused with a missing value");
}

// ── 21r. Passive-side automatic success (+5 already stored) ────────────────

{
  const target = monsterOf("dispel-target-r", "Dispel Target R", "1 (1)");
  addProbeEffect(target, "probe-auto-origin", { name: "Automatic Origin Probe", system: { successValue: 21, successValueSource: "automatic" } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[7, 7]]; // natural 14 + Magic Power 7 = SV 21, exactly the +5 value
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: dispelMagic, dialogs });
  assert.equal(result.cast, true);
  assert.equal(target.effects.length, 1, "equality with the automatic-success SV does not cancel");
  assert.ok(lastCastCard().includes("does not exceed the effect's SV 21"));
  record("case 21r: Dispel Magic — a passive automatic success keeps its +5 SV and resists equality");
}

{
  const target = monsterOf("dispel-target-r2", "Dispel Target R2", "1 (1)");
  addProbeEffect(target, "probe-auto-origin-2", { name: "Automatic Origin Probe", system: { successValue: 21, successValueSource: "automatic" } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[7, 8]]; // SV 22 > 21
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: dispelMagic, dialogs });
  assert.equal(result.cast, true);
  assert.equal(target.effects.length, 0, "an automatic-success effect is NOT immune: exceeding its +5 SV cancels it");
  record("case 21r-bis: Dispel Magic — exceeding the +5 SV cancels an automatic-success effect");
}

// ── 21s. Separate castings of the same spell stay identifiable ─────────────

{
  const target = monsterOf("dispel-target-s", "Dispel Target S", "1 (1)");
  addProbeEffect(target, "probe-cast-1", { name: "Repeated Spell", family: "Repeated Spell", system: { successValue: 2, castId: "cast-repeat-1" } });
  addProbeEffect(target, "probe-cast-2", { name: "Repeated Spell", family: "Repeated Spell", system: { successValue: 2, castId: "cast-repeat-2" } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  let offered = null;
  const result = await castSpellAsMajor({
    actor: caster,
    spell: dispelMagic,
    dialogs: {
      ...dialogs,
      declareEffect: async ({ candidates }) => {
        offered = candidates.map(candidate => candidate.effect.system.castId);
        const chosen = candidates.find(candidate => candidate.effect.system.castId === "cast-repeat-2");
        return { selection: { actorUuid: chosen.target.uuid, effectId: chosen.effect.id } };
      }
    }
  });
  assert.equal(result.cast, true);
  assert.deepEqual(offered, ["cast-repeat-1", "cast-repeat-2"], "two castings of one spell are separate declarations");
  assert.deepEqual(target.effects.map(effect => effect.id), ["probe-cast-1"], "only the declared casting is removed");
  record("case 21s: Dispel Magic — separate castings of the same spell remain independently identifiable");
}

{
  // 21t — Combat Preparation (△) parity: the no-check modalities resolve the
  // declaration through the same relay-based path with SV 0 (provenance
  // "none"), and a recorded SV 0 is still authoritative (no recovery dialog).
  setCombat();
  resetDialogs();
  const prepDispel = SPELL("dispel-magic", "Dispel Magic", {
    mpCost: 3,
    hasPowerTable: false,
    metadata: "Target: 1 Spell\nDuration: Instant\nResistance: Neg",
    target: "spell",
    duration: "Instant",
    resistance: "neg",
    combatPreparation: true
  });
  const target = monsterOf("dispel-target-t", "Dispel Target T", "1 (1)");
  addProbeEffect(target, "probe-prep", { name: "Prep Probe", system: { successValue: 0, successValueSource: "check" } });
  caster.flags["sw25-taka:combatPreparationCasts"] = undefined;
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  chatCreations.length = 0;
  const dialogsBefore = dialogV2Calls.length;
  const result = await castSpellInCombatPreparation({ actor: caster, spell: prepDispel, dialogs });
  assert.equal(result.cast, true);
  assert.equal(result.successValue, 0, "the Combat Preparation SV is 0");
  assert.equal(target.effects.length, 1, "SV 0 vs SV 0 is a tie: the declared effect survives");
  assert.ok(lastCastCard().includes("does not exceed the effect's SV 0"));
  assert.equal(dialogV2Calls.length, dialogsBefore, "no recovery dialog opens for a recorded SV");
  record("case 21t: Dispel Magic — the Combat Preparation path resolves through the same cancellation rules");
}

// ── 22. Cancellation eligibility data is recorded when effects are created ─

{
  setCombat();
  combatState.started = true;
  caster.effects = [];
  caster.system.mp.value = 20;
  gameTargets = [];
  rollQueue = [];
  chatCreations.length = 0;
  const result = await castSpellAsMinor({ actor: caster, spell: quickShield, applyCost: true });
  assert.equal(result.cast, true);
  assert.equal(caster.effects.length, 1);
  assert.equal(caster.effects[0].system.isMagical, true, "spell effects record their magical status");
  assert.equal(caster.effects[0].system.resistance, "cant", "the emitting resistance notation is stored as provenance (not as an eligibility condition)");
  assert.equal(caster.effects[0].system.successValueSource, "none", "a no-check cast records its SV provenance");
  assert.equal(caster.effects[0].system.successValue, 0, "SV 0 with a recorded source is authoritative");
  assert.equal(typeof caster.effects[0].system.castId, "string", "every cast records its casting identity");
  assert.ok(caster.effects[0].system.castId.length > 0);
  assert.equal(caster.effects[0].system.effectScope, null, "a non-area spell has no area scope");
  record("case 22: created effects record isMagical, resistance provenance, SV provenance and castId");
}

// ── 23. Success Value provenance and casting identity at creation ─────────

{
  setCombat();
  combatState.started = true;
  caster.effects = [];
  caster.system.mp.value = 20;
  gameTargets = [];
  rollQueue = [[6, 6]]; // natural double 6: SV 12 + 5 + Magic Power 7 = 24
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: quickShield, dialogs });
  assert.equal(result.cast, true);
  assert.equal(caster.effects.length, 1);
  assert.equal(caster.effects[0].system.successValue, 24, "the +5 automatic-success bonus is stored inside the SV (DEC-6)");
  assert.equal(caster.effects[0].system.successValueSource, "automatic", "the automatic origin is recorded explicitly");
  record("case 23a: an automatic-success cast stores SV+5 and the automatic provenance");
}

{
  caster.effects = [];
  caster.system.mp.value = 20;
  gameTargets = [];
  rollQueue = [[4, 4]]; // SV 15, ordinary check
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: quickShield, dialogs });
  assert.equal(result.cast, true);
  assert.equal(caster.effects[0].system.successValue, 15);
  assert.equal(caster.effects[0].system.successValueSource, "check", "an ordinary check records its own provenance");
  const firstCastId = caster.effects[0].system.castId;
  caster.system.mp.value = 20;
  rollQueue = [[4, 4]];
  await castSpellAsMajor({ actor: caster, spell: quickShield, dialogs });
  const newEffects = caster.effects.filter(effect => effect.system.castId !== firstCastId);
  assert.ok(newEffects.length >= 1, "the second casting created its own effect representation");
  assert.ok(newEffects.every(effect => typeof effect.system.castId === "string" && effect.system.castId === newEffects[0].system.castId),
    "one casting shares one castId, and it is never the previous casting's id");
  record("case 23b: ordinary casts record check provenance and distinct casting identities");
}

{
  // The area selection mode of the spell is copied onto every representation
  // of the cast, and one cast shares ONE castId across all its targets.
  const areaSpell = SPELL("area-space-probe", "Area Space Probe", {
    mpCost: 4,
    hasPowerTable: false,
    metadata: "Target: 1 area (3m radius)/Space\nDuration: Instant/3 rounds\nResistance: Can't",
    target: { type: "area", areaCount: 1, radius: 3, selection: "space", maxTargets: null },
    duration: "Instant/3 rounds",
    resistance: "cant"
  });
  const first = monsterOf("area-space-target-1", "Area Target One", "1 (1)");
  const second = monsterOf("area-space-target-2", "Area Target Two", "1 (1)");
  caster.system.mp.value = 20;
  gameTargets = [{ actor: first }, { actor: second }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: areaSpell, dialogs });
  assert.equal(result.cast, true);
  assert.equal(first.effects.length, 1);
  assert.equal(second.effects.length, 1);
  assert.equal(first.effects[0].system.effectScope, "space", "the /Space selection mode is recorded");
  assert.equal(first.effects[0].system.castId, second.effects[0].system.castId,
    "one area cast shares one castId across all its Actor representations");
  record("case 23c: area casts record their scope and share one castId across targets");
}

// ── 24. Single-target declaration: spell.system.target governs ─────────────
// Design 2026-11-25 (healing UI and targeting corrections, scope 3): a
// single-creature Target with several tokens selected declares its ONE target
// before the MP cost; Self spells ignore any token selection; the
// exactly-one invariant never depends on the dialog UI being available.

{
  resetDialogs();
  setCombat();
  combatState.started = true; // initiative rolled: Major Action casting is allowed again (strict mode persists from case 16)
  const singleProbe = SPELL("single-probe", "Single Probe", {
    mpCost: 4,
    hasPowerTable: false,
    metadata: "Target: 1 enemy\nDuration: Instant/3 rounds\nResistance: Can't",
    target: "character",
    duration: "Instant/3 rounds",
    resistance: "cant"
  });

  // 24a. Two tokens selected: the pick dialog resolves exactly one target.
  {
    const first = monsterOf("single-target-1", "Single One", "1 (1)");
    const second = monsterOf("single-target-2", "Single Two", "1 (1)");
    caster.system.mp.value = 20;
    gameTargets = [{ actor: first }, { actor: second }];
    rollQueue = [[4, 4]];
    let stubCalls = 0;
    const resultA = await castSpellAsMajor({
      actor: caster, spell: singleProbe,
      dialogs: { ...dialogs, selectSingleTarget: async ({ candidates }) => { stubCalls += 1; return candidates[1]; } }
    });
    assert.equal(resultA.cast, true);
    assert.equal(stubCalls, 1, "the pick dialog is consulted once");
    assert.equal(resultA.targetResults.length, 1, "exactly one target flows on");
    assert.equal(resultA.targetResults[0].target, second, "the dialog's choice is the cast's target");
    assert.equal(first.effects.length, 0, "the unpicked token receives nothing");
    assert.equal(second.effects.length, 1, "the picked target receives the effect");
    assert.equal(caster.system.mp.value, 16, "MP is spent once for the one declared target");
    record("case 24a: a single-target spell cast at several tokens picks exactly one via the dialog");
  }

  // 24b. Cancelling the pick aborts the cast BEFORE the MP cost.
  {
    const first = monsterOf("single-cancel-1", "Cancel One", "1 (1)");
    const second = monsterOf("single-cancel-2", "Cancel Two", "1 (1)");
    caster.system.mp.value = 20;
    gameTargets = [{ actor: first }, { actor: second }];
    rollQueue = [[4, 4]];
    const resultB = await castSpellAsMajor({
      actor: caster, spell: singleProbe,
      dialogs: { ...dialogs, selectSingleTarget: async () => null }
    });
    assert.deepEqual(resultB, { cast: false, cancelled: true, mpSpent: 0 });
    assert.equal(caster.system.mp.value, 20, "a cancelled pick spends no MP");
    assert.equal(second.effects.length, 0, "a cancelled cast creates nothing");
    record("case 24b: cancelling the single-target pick aborts before the MP cost");
  }

  // 24c. Without an injected pick, the default DialogV2 radio form opens;
  // dismissing it (the mock resolves a non-choice) cancels the cast.
  {
    const first = monsterOf("single-default-1", "Default One", "1 (1)");
    const second = monsterOf("single-default-2", "Default Two", "1 (1)");
    caster.system.mp.value = 20;
    gameTargets = [{ actor: first }, { actor: second }];
    rollQueue = [[4, 4]];
    const dialogsBeforeC = dialogV2Calls.length;
    const resultC = await castSpellAsMajor({ actor: caster, spell: singleProbe, dialogs });
    assert.deepEqual(resultC, { cast: false, cancelled: true, mpSpent: 0 });
    assert.equal(dialogV2Calls.length, dialogsBeforeC + 1, "the default pick dialog opened");
    assert.ok(dialogV2Calls.at(-1).content.includes('type="radio"'), "the pick dialog offers the selected tokens as radios");
    assert.ok(dialogV2Calls.at(-1).content.includes('name="target"'), "the pick dialog transports the choice as a radio group");
    record("case 24c: the default pick is a DialogV2 radio form; dismissing it cancels");
  }

  // 24d. Without any dialog UI, the first selected token is used with a
  // warning: exactly-one never depends on the UI being available.
  {
    const first = monsterOf("single-fallback-1", "Fallback One", "1 (1)");
    const second = monsterOf("single-fallback-2", "Fallback Two", "1 (1)");
    caster.system.mp.value = 20;
    gameTargets = [{ actor: first }, { actor: second }];
    rollQueue = [[4, 4]];
    const uiBefore = uiMessages.length;
    const backupDialogV2 = foundry.applications.api.DialogV2;
    foundry.applications.api.DialogV2 = undefined;
    try {
      const resultD = await castSpellAsMajor({ actor: caster, spell: singleProbe, dialogs });
      assert.equal(resultD.cast, true);
      assert.equal(resultD.targetResults.length, 1, "the fallback keeps the exactly-one invariant");
      assert.equal(resultD.targetResults[0].target, first, "the fallback resolves the first selected token");
      assert.equal(first.effects.length, 1, "the fallback target receives the effect");
      assert.ok(uiMessages.slice(uiBefore).some(m => m.kind === "warn" && m.message.includes("one character")),
        "the fallback warns that the selection was collapsed to one token");
    } finally {
      foundry.applications.api.DialogV2 = backupDialogV2;
    }
    record("case 24d: without dialog UI the first selected token is used with a warning");
  }

  // 24e. A Self-targeted spell resolves onto the caster even with an enemy
  // token selected: the selection never hijacks a self-cast.
  {
    const selfProbe = SPELL("self-probe", "Self Probe", {
      mpCost: 2,
      hasPowerTable: false,
      metadata: "Target: Self\nDuration: Instant/3 rounds\nResistance: Can't",
      target: "caster",
      duration: "Instant/3 rounds",
      resistance: "cant"
    });
    const enemy = monsterOf("self-enemy-1", "Self Enemy", "1 (1)");
    caster.system.mp.value = 20;
    gameTargets = [{ actor: enemy }];
    rollQueue = [[4, 4]];
    const casterEffectsBefore = caster.effects.length;
    const resultE = await castSpellAsMajor({ actor: caster, spell: selfProbe, dialogs });
    assert.equal(resultE.cast, true);
    assert.equal(resultE.targetResults.length, 1, "a Self spell has exactly one receiver");
    assert.equal(resultE.targetResults[0].target, caster, "a Self spell targets the caster");
    assert.equal(caster.effects.length, casterEffectsBefore + 1, "the effect lands on the caster");
    assert.equal(enemy.effects.length, 0, "the selected enemy receives nothing");
    record("case 24e: a Self spell ignores token selection and resolves onto the caster");
  }

  // 24f. Exactly one token selected: no pick is needed, the cast flows on.
  {
    const only = monsterOf("single-only-1", "Only One", "1 (1)");
    caster.system.mp.value = 20;
    gameTargets = [{ actor: only }];
    rollQueue = [[4, 4]];
    let stubCallsF = 0;
    const resultF = await castSpellAsMajor({
      actor: caster, spell: singleProbe,
      dialogs: { ...dialogs, selectSingleTarget: async () => { stubCallsF += 1; return null; } }
    });
    assert.equal(resultF.cast, true);
    assert.equal(stubCallsF, 0, "a single selected token never consults the pick dialog");
    assert.equal(only.effects.length, 1, "the lone selected token is the target");
    record("case 24f: exactly one selected token flows on without a pick");
  }

  // 24g. The default dialog's Cancel button has no callback, so DialogV2.wait
  // resolves to its action id "cancel" (and a dismissed dialog to null); any
  // value that is not a radio index must abort the cast, never fall through
  // to candidates[0] (e.g. Number("") === 0).
  {
    const first = monsterOf("single-cancelid-1", "CancelId One", "1 (1)");
    const second = monsterOf("single-cancelid-2", "CancelId Two", "1 (1)");
    caster.system.mp.value = 20;
    gameTargets = [{ actor: first }, { actor: second }];
    rollQueue = [[4, 4]];
    const dialogsBeforeG = dialogV2Calls.length;
    dialogV2Answers.push("cancel"); // the Cancel button's action identifier
    const resultG = await castSpellAsMajor({ actor: caster, spell: singleProbe, dialogs });
    assert.deepEqual(resultG, { cast: false, cancelled: true, mpSpent: 0 },
      "the Cancel button's action id aborts the cast");
    assert.equal(dialogV2Calls.length, dialogsBeforeG + 1, "the default pick dialog opened");
    assert.equal(caster.system.mp.value, 20, "no MP is spent on cancel");
    dialogV2Answers.push(""); // an empty (unchecked) radio group must not select candidates[0]
    const resultG2 = await castSpellAsMajor({ actor: caster, spell: singleProbe, dialogs });
    assert.deepEqual(resultG2, { cast: false, cancelled: true, mpSpent: 0 },
      "a non-index dialog value aborts instead of defaulting to the first token");
    record("case 24g: any non-index dialog answer (\"cancel\", null, \"\") cancels the cast");
  }

  // 24h. Two tokens of the SAME actor are one candidate: no pick dialog, the
  // cast flows on with exactly that actor.
  {
    const twin = monsterOf("single-twin-1", "Twin One", "1 (1)");
    caster.system.mp.value = 20;
    gameTargets = [{ actor: twin }, { actor: twin }];
    rollQueue = [[4, 4]];
    let stubCallsH = 0;
    const resultH = await castSpellAsMajor({
      actor: caster, spell: singleProbe,
      dialogs: { ...dialogs, selectSingleTarget: async () => { stubCallsH += 1; return null; } }
    });
    assert.equal(resultH.cast, true);
    assert.equal(stubCallsH, 0, "duplicate tokens of one actor never consult the pick dialog");
    assert.equal(resultH.targetResults.length, 1, "exactly one target flows on");
    assert.equal(resultH.targetResults[0].target, twin, "the shared actor is the target");
    assert.equal(twin.effects.length, 1, "the effect lands once on the actor");
    record("case 24h: several tokens of the same actor collapse to one candidate without a pick");
  }
  clearCombat();
}

// ── Completion ─────────────────────────────────────────────────────────────

// ── 25. skill.all flows into the cast's effective Magic Power via the locked row ──

{
  clearCombat();
  const fzCaster = new MockActor("fzcaster", "Frozen Caster", {
    type: "character",
    abilityBases: { mind: 12 },
    abilityAdjustments: {},
    mp: { value: 20 },
    combat: {},
    items: [CLASS("cls-fz", "Sorcerer", 5)],
    sw25EffectMods: { skills: { all: -4 } }
  });
  actorsCollection.push(fzCaster);
  gameTargets = [];
  rollQueue = [[4, 4]]; // natural 8
  chatCreations.length = 0;
  let seed = null;
  const result = await castSpellAsMajor({
    actor: fzCaster, spell: fireBolt, dialogs,
    promptModifiers: cfg => { seed = cfg.parts; return cfg.parts; }
  });
  assert.equal(result.cast, true);
  const row = seed?.find(p => p.label === "Effects");
  assert.ok(row && row.locked === true && row.value === -4, "the cast dialog seeds the locked skill.all row");
  assert.equal(result.check.magicPower, 3, "effective Magic Power = 5 + 2 - 4 = 3 (skill.all via the locked row)");
  assert.equal(result.check.successValue, 11, "SV = natural 8 + effective Magic Power 3");
  record("case 25: skill.all enters the Spellcasting check SV through the locked Effects row");
}

// ── Unlinked tokens: every token->actor boundary canonicalizes to the base
// world Actor, so sw25Effects never land on a synthetic token actor (spec
// 2026-11-27-unlinked-token-effects-design.md) ──────────────────────────────

{
  // case 26a: a targeted UNLINKED token (synthetic actor view) receives the
  // persistent effect on its BASE world actor, never on the synthetic view.
  setCombat();
  combatState.started = true;
  caster.system.mp.value = 30;
  const baseGoblin = monsterOf("ut-goblin", "Unlinked Goblin", "1 (10)");
  const syntheticGoblin = new MockActor("ut-goblin", "Unlinked Goblin", {
    type: "monster", willpower: "1 (10)",
    combatStyles: [{ id: "s1", style: "Weapon", hp: { value: 20 } }],
    mp: { value: 0 }, hp: { value: 20 }
  });
  syntheticGoblin.isToken = true;
  syntheticGoblin.uuid = "Scene.s1.Token.tok-ut.Actor.ut-goblin";
  syntheticGoblin.token = { id: "tok-ut", actorId: "ut-goblin", actorLink: false };
  gameTargets = [{ actor: syntheticGoblin, name: "Unlinked Goblin" }];
  rollQueue = [[4, 4]]; // SV 15 > passive 10 → affected
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: freeze, dialogs });
  assert.equal(result.cast, true);
  assert.equal(result.targetResults[0].target, baseGoblin,
    "the cast target resolves to the base world actor, not the synthetic view");
  assert.equal(baseGoblin.effects.length, 1, "the persistent effect is created on the BASE actor");
  assert.deepEqual(baseGoblin.effects[0].system.changes, [{ key: "skill.all", type: "add", value: -4 }]);
  assert.equal(syntheticGoblin.effects.length, 0, "the synthetic token actor never receives sw25Effects");
  assert.equal(baseGoblin.effects[0].system.casterUUID, "Actor.caster");
  record("case 26a: unlinked target token → effect + ledger on the base actor, synthetic untouched");
}

{
  // case 26b: casting FROM a synthetic (unlinked) caster view uses the base
  // actor: casterUUID is Actor.<id> and the rounds-scale anchor resolves
  // against the caster's combatant.
  setCombat();
  combatState.started = true;
  caster.system.mp.value = 30;
  const syntheticCaster = new MockActor("caster", "Caster", {
    type: "character",
    abilityBases: { mind: 12 },
    abilityAdjustments: {},
    mp: { value: 30, max: 30 },
    hp: { value: 20, max: 20 },
    combat: {},
    items: [CLASS("cls-sorcerer", "Sorcerer", 5)]
  });
  syntheticCaster.isToken = true;
  syntheticCaster.uuid = "Scene.s1.Token.tok-caster.Actor.caster";
  syntheticCaster.token = { id: "tok-caster", actorId: "caster", actorLink: false };
  const target = monsterOf("ut-target2", "Target Troll", "1 (10)");
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: syntheticCaster, spell: freeze, dialogs });
  assert.equal(result.cast, true);
  assert.equal(target.effects.length, 1, "the effect is created");
  assert.equal(target.effects[0].system.casterUUID, "Actor.caster",
    "casterUUID is the base Actor uuid (relay contract Actor.<id>), not the synthetic one");
  assert.equal(target.effects[0].system.durationScale, "rounds");
  assert.equal(target.effects[0].system.durationAnchor?.combatantId, "cmbt-caster",
    "the rounds-scale anchor resolves through the base actor's combatant");
  assert.equal(caster.system.mp.value, 30 - freeze.system.mpCost,
    "the MP cost is deducted from the base actor");
  record("case 26b: synthetic caster view → base-actor casterUUID, anchor and MP");
}

// ── 27. Cast card attributes the locked Effects row by effect name ─────────
// (spec 2026-11-27-chat-card-effect-attribution): the Magic Power detail shows
// "Effects: -4 (Freeze)" when an active sw25Effect feeds the roll, and omits the
// row entirely when no effect is active.

{
  resetDialogs();
  clearCombat();
  const frozenCaster = new MockActor("frozen-caster", "Frozen Caster", {
    type: "character",
    abilityBases: { mind: 12 },
    abilityAdjustments: {},
    mp: { value: 20, max: 20 },
    hp: { value: 20, max: 20 },
    combat: {},
    items: [CLASS("cls-sorcerer-frozen", "Sorcerer", 5)]
  });
  frozenCaster.system.sw25EffectMods = {
    abilities: {}, resistances: {}, resources: {},
    combat: { accuracy: 0, evasion: 0, defense: 0, magicalDefense: 0, initiative: 0, magicPower: 0, additionalDamage: 0 },
    skills: { all: -4 }
  };
  frozenCaster.effects.push(new MockEffect({
    type: "sw25Effect",
    name: "Freeze",
    system: { changes: [{ key: "skill.all", type: "add", value: -4 }] }
  }));
  actorsCollection.push(frozenCaster);
  gameTargets = [{ actor: monsterOf("m27", "Goblin", "3 (10)") }];
  rollQueue = [[4, 4]]; // natural 8 → SV 8 + (5 + 2 - 4) = 11 > passive 10 → affected
  chatCreations.length = 0;
  const promptModifiers = cfg => cfg.parts; // seed applied directly, like the sheet's normal click
  const result = await castSpellAsMajor({ actor: frozenCaster, spell: fireBolt, dialogs, promptModifiers });
  assert.equal(result.cast, true);
  assert.equal(result.check.magicPower, 3, "the locked Effects row joins the effective Magic Power (5 + 2 - 4)");
  assert.equal(result.check.successValue, 11);
  const card = lastCastCard();
  assert.ok(card.includes("Effects: -4 (Freeze)"), `the Magic Power detail attributes the locked row by name — card detail:\n${card.match(/sw25-roll-breakdown[\s\S]*?<\/ul>/)?.[0] ?? card}`);
  assert.ok(!card.includes("Effects: 0"), "no empty Effects row");

  // Control: a caster with NO active effect shows no Effects row at all.
  chatCreations.length = 0;
  rollQueue = [[4, 4]];
  gameTargets = [{ actor: monsterOf("m27b", "Goblin", "3 (10)") }];
  const cleanCaster = new MockActor("clean-caster", "Clean Caster", {
    type: "character",
    abilityBases: { mind: 12 },
    abilityAdjustments: {},
    mp: { value: 20, max: 20 },
    hp: { value: 20, max: 20 },
    combat: {},
    items: [CLASS("cls-sorcerer-clean", "Sorcerer", 5)]
  });
  actorsCollection.push(cleanCaster);
  const cleanResult = await castSpellAsMajor({ actor: cleanCaster, spell: fireBolt, dialogs, promptModifiers });
  assert.equal(cleanResult.cast, true);
  const cleanCard = lastCastCard();
  assert.ok(!cleanCard.includes("Effects"), "with no active effects the card carries no Effects row (no noise)");
  record("case 27: cast card shows 'Effects: -4 (Freeze)' only when an effect is active");
}

// ── Phase 3 review I-2: cast-card routing for M02-driven spells ────────────

console.log("=== cast card routing: M02 healing behavior owns the action block (review I-2) ===");
{
  const cureMortality = SPELL("cure-mortality", "Cure Mortality", {
    mpCost: 10,
    hasPowerTable: true,
    critical: 10,
    powerTable: { 3: 40, 4: 50, 5: 60, 6: 70, 7: 70, 8: 80, 9: 90, 10: 90, 11: 100, 12: 110 },
    target: "character",
    duration: "Instant",
    resistance: "neg"
  });
  const zombie = { id: "zombie-1", name: "Zombie", uuid: "Actor.zombie-1", type: "monster", system: { monsterType: "Undead" } };
  const golem = { id: "golem-1", name: "Golem", uuid: "Actor.golem-1", type: "monster", system: { monsterType: "Constructs/Magitech" } };
  const sorcerer = CLASS("cls-sorcerer", "Sorcerer", 5);

  // Cure Mortality: undead inversion + Constructs/Magitech exclusion (CR III
  // p. 146). The card must offer Roll HEALING (the roll routes the inversion
  // from the target uuid), never the generic Roll Damage fallback, and the
  // excluded construct receives no action button at all.
  chatCreations.length = 0;
  await spellCastModule.postCastCard({
    actor: caster, spell: cureMortality, castingClass: sorcerer,
    cost: 10, modality: "major", check: { successValue: 12 },
    targetResults: [
      { target: zombie, resisted: false },
      { target: golem, resisted: false, excluded: true, summary: "Golem is unaffected — excluded creature type" }
    ]
  });
  const inversionCard = chatCreations.at(-1).content;
  assert.ok(inversionCard.includes('data-sw25-chat-action="roll-spell-healing"'), "the M02-driven healing route offers Roll Healing");
  assert.ok(inversionCard.includes('data-target-id="Actor.zombie-1"'), "the healing button carries the undead target");
  assert.ok(!inversionCard.includes("Actor.golem-1"), "the excluded construct receives no action button");
  assert.ok(!inversionCard.includes('data-sw25-chat-action="roll-spell-damage"'), "no damage roll is offered for an M02 healing-route spell");
  assert.ok(inversionCard.includes("unaffected — excluded creature type"), "the exclusion line is reported");
  record("case 28a: Cure Mortality routes to Roll Healing and skips the excluded target");

  // A plain damage spell (no M02 behavior) with a single EXCLUDED target:
  // the generic fallback offers NO damage roll for a cast with no affected
  // target ("no effect on" — nothing to roll against).
  chatCreations.length = 0;
  await spellCastModule.postCastCard({
    actor: caster, spell: fireBolt, castingClass: sorcerer,
    cost: 6, modality: "major", check: { successValue: 12 },
    targetResults: [{ target: golem, resisted: false, excluded: true, summary: "Golem is unaffected — excluded creature type" }]
  });
  assert.ok(!chatCreations.at(-1).content.includes('data-sw25-chat-action="roll-spell-damage"'),
    "an all-excluded cast offers no damage roll button");
  record("case 28b: the damage fallback is gated on !excluded");

  // The fallback keeps its button + carried uuid for a non-excluded target.
  chatCreations.length = 0;
  await spellCastModule.postCastCard({
    actor: caster, spell: fireBolt, castingClass: sorcerer,
    cost: 6, modality: "major", check: { successValue: 12 },
    targetResults: [{ target: zombie, resisted: false }]
  });
  assert.ok(chatCreations.at(-1).content.includes('data-sw25-chat-action="roll-spell-damage"'), "the fallback still offers Roll Damage");
  assert.ok(chatCreations.at(-1).content.includes('data-target-id="Actor.zombie-1"'), "the button carries the non-excluded target");
  record("case 28c: non-excluded targets keep the generic damage fallback");
}

// ── T4 (Phase 4): the turn's Major/Minor Actions mark the acted flag ────────
// Ruling 7: the acted marker is what Blade Barrier's skipIfNoActions reads at
// the turn-end edge. A cast IS a Major/Minor Action (CR1 pp. 172-174) — a
// failed cast still performed it; a cast cancelled before execution did not.
// Combat Preparation (△) happens before the rounds, so it never marks it.

{
  resetDialogs();
  clearCombat();
  gameTargets = [{ actor: monsterOf("m-acted-1", "Goblin", "3 (10)") }];
  rollQueue = [[4, 4]]; // SV 15 > passive 10 → affected
  chatCreations.length = 0;
  caster.system.mp.value = 20; // fresh resource for this scenario
  const result = await castSpellAsMajor({ actor: caster, spell: fireBolt, dialogs });
  assert.equal(result.cast, true);
  assert.equal(caster.getFlag("sw25-taka", "sw25ActedThisTurn"), true, "a Major Action cast marks the acted flag");
}

{
  // Automatic failure: the action was still performed (the MP are spent).
  resetDialogs();
  clearCombat();
  gameTargets = [{ actor: monsterOf("m-acted-2", "Orc", "2 (9)") }];
  rollQueue = [[1, 1]];
  chatCreations.length = 0;
  caster.system.mp.value = 20;
  const result = await castSpellAsMajor({ actor: caster, spell: venomMark, dialogs });
  assert.equal(result.cast, false);
  assert.equal(result.automaticFailure, true);
  assert.equal(caster.getFlag("sw25-taka", "sw25ActedThisTurn"), true, "a failed cast still performed the Major Action");
}

{
  // Cancelled before execution (the modifier prompt declined): no action,
  // no marker, no MP.
  resetDialogs();
  clearCombat();
  gameTargets = [{ actor: monsterOf("m-acted-3", "Goblin", "3 (10)") }];
  rollQueue = [];
  chatCreations.length = 0;
  caster.system.mp.value = 20;
  caster.flags["sw25-taka:sw25ActedThisTurn"] = undefined; // fresh marker state
  const result = await castSpellAsMajor({ actor: caster, spell: fireBolt, dialogs, promptModifiers: async () => null });
  assert.equal(result.cast, false);
  assert.equal(result.cancelled, true);
  assert.equal(caster.system.mp.value, 20, "a cancelled cast spends no MP");
  assert.notEqual(caster.getFlag("sw25-taka", "sw25ActedThisTurn"), true, "a cancelled cast performed no action");
}

{
  // Minor Action (⏩): also a turn action — the marker is set too.
  resetDialogs();
  setCombat(); // rounds scale needs the caster anchor
  gameTargets = []; // self-cast: a Can't spell resolves onto the caster
  rollQueue = [];
  chatCreations.length = 0;
  caster.system.mp.value = 20;
  const result = await castSpellAsMinor({ actor: caster, spell: quickShield, dialogs });
  assert.equal(result.cast, true);
  assert.equal(caster.getFlag("sw25-taka", "sw25ActedThisTurn"), true, "a Minor Action cast marks the acted flag too");
}

{
  // Combat Preparation (△): happens before the rounds — NOT a turn action.
  resetDialogs();
  setCombat();
  gameTargets = [];
  chatCreations.length = 0;
  caster.flags["sw25-taka:combatPreparationCasts"] = undefined;
  caster.flags["sw25-taka:sw25ActedThisTurn"] = undefined;
  rollQueue = [];
  const result = await castSpellInCombatPreparation({ actor: caster, spell: wardSigil, dialogs });
  assert.equal(result.cast, true);
  assert.notEqual(caster.getFlag("sw25-taka", "sw25ActedThisTurn"), true, "Combat Preparation is not a turn action (ruling 7)");
}

{
  // Review fix R1 (ruling 6): the cast flow threads the RESOLVED casting
  // class into the trigger payload — Blade Barrier's rolled per-turn damage
  // needs the caster's Magic Power FOR THE CASTING CLASS at fire time
  // (resolveTriggerDamageAmount looks the class item up by this id).
  resetDialogs();
  setCombat();
  combatState.started = true; // a STARTED combat: normal modalities (case 16c semantics)
  gameTargets = [{ actor: monsterOf("m-barrier-1", "Goblin", "3 (10)") }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  caster.system.mp.value = 20;
  const result = await castSpellAsMajor({ actor: caster, spell: bladeBarrier, dialogs });
  assert.equal(result.cast, true, JSON.stringify(result));
  const carrier = gameTargets[0].actor.effects[0];
  assert.ok(carrier, "the persistent trigger carrier is created");
  assert.equal(carrier.system.trigger?.event, "turnEnd", "the rule-validated binding rides the persistent component");
  assert.equal(carrier.system.trigger.kind, "damage");
  assert.equal(carrier.system.trigger.castingClassId, "cls-sorcerer", "the resolved casting class id reaches the payload (review fix R1)");
}

{
  // The Minor Action flow threads the casting class too (the second
  // production createCastEffects call site).
  resetDialogs();
  setCombat();
  combatState.started = true;
  gameTargets = [{ actor: monsterOf("m-barrier-2", "Goblin", "3 (10)") }];
  rollQueue = [];
  chatCreations.length = 0;
  caster.system.mp.value = 20;
  const result = await castSpellAsMinor({ actor: caster, spell: minorBladeBarrier, dialogs });
  assert.equal(result.cast, true, JSON.stringify(result));
  const carrier = gameTargets[0].actor.effects[0];
  assert.ok(carrier, "the minor flow creates the trigger carrier");
  assert.equal(carrier.system.trigger?.castingClassId, "cls-sorcerer", "the minor flow threads the casting class as well");
}

// ── 22. Cure Poison: type-removal exemplar (Phase 8, M13) ──────────────────
//
// The promoted binding (poison, contested, scope one — CR I p. 233) drives a
// Major-Action cast: the poison effect is declared BEFORE the MP cost, one
// Spellcasting check is made, and the per-effect contested comparison runs
// through the authoritative relay. Curse/psychic effects are never offered.

const curePoison = SPELL("cure-poison", "Cure Poison", {
  mpCost: 3,
  hasPowerTable: false,
  metadata: "Target: 1 Character\nDuration: Instant\nResistance: Optional",
  target: "character",
  duration: "Instant",
  resistance: "optional"
});

{
  clearCombat();
  const target = monsterOf("cure-poison-a", "Poisoned Target", "1 (1)");
  addProbeEffect(target, "probe-venom", { name: "Venom Probe", system: { effectType: "poison", successValue: 10 } });
  addProbeEffect(target, "probe-terror", { name: "Terror Probe", system: { effectType: "psychic", successValue: 2 } });
  addProbeEffect(target, "probe-hex", { name: "Hex Probe", system: { effectType: "Curse", successValue: 2 } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]]; // natural 8 + Magic Power 7 = SV 15
  chatCreations.length = 0;
  const result = await castSpellAsMajor({ actor: caster, spell: curePoison, dialogs });
  assert.equal(result.cast, true);
  assert.equal(result.check.successValue, 15);
  assert.equal(caster.system.mp.value, 17, "the MP cost is deducted (declaration happened before it)");
  assert.equal(target.effects.length, 2, "only the poison effect was removed");
  assert.ok(target.effects.some(effect => effect.id === "probe-terror"), "psychic effects are never removal candidates");
  assert.ok(target.effects.some(effect => effect.id === "probe-hex"), "Curse effects are never removal candidates (CR I p. 174)");
  const card = lastCastCard();
  assert.ok(card.includes("Venom Probe"), "the removed effect is named");
  assert.ok(card.includes("SV 15 exceeds the effect's SV 10"), "the contested comparison is explained");
  assert.equal(rollQueue.length, 0, "no creature resistance roll was made");
  record("case 22a: Cure Poison — the poison effect is declared, contested and removed by type");
}

{
  // A cancelled declaration aborts BEFORE the MP cost (declaration-before-cost
  // convention, same as Dispel Magic's).
  clearCombat();
  const target = monsterOf("cure-poison-b", "Poisoned Target B", "1 (1)");
  addProbeEffect(target, "probe-venom", { name: "Venom Probe", system: { effectType: "poison", successValue: 10 } });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  rollQueue = [[4, 4]];
  chatCreations.length = 0;
  const result = await castSpellAsMajor({
    actor: caster,
    spell: curePoison,
    dialogs: { ...dialogs, declareEffect: async () => ({ cancelled: true }) }
  });
  assert.equal(result.cast, false);
  assert.equal(result.cancelled, true);
  assert.equal(result.mpSpent, 0);
  assert.equal(caster.system.mp.value, 20, "a cancelled declaration never reaches the MP cost");
  assert.equal(rollQueue.length, 1, "the check was never rolled");
  record("case 22b: Cure Poison — a cancelled declaration aborts before any cost");
}

{
  // Defense in depth: a removal spell can never resolve through the no-check
  // modalities (⏩/△), even if a fixture marks it minor-action.
  clearCombat();
  const target = monsterOf("cure-poison-c", "Poisoned Target C", "1 (1)");
  addProbeEffect(target, "probe-venom", { name: "Venom Probe", system: { effectType: "poison", successValue: 10 } });
  const marked = SPELL("cure-poison-fast", "⏩Cure Poison", {
    mpCost: 3,
    hasPowerTable: false,
    minorAction: true,
    metadata: "Target: 1 Character\nDuration: Instant\nResistance: Optional",
    target: "character",
    duration: "Instant",
    resistance: "optional"
  });
  caster.system.mp.value = 20;
  gameTargets = [{ actor: target }];
  chatCreations.length = 0;
  const result = await castSpellAsMinor({ actor: caster, spell: marked, dialogs });
  assert.equal(result.cast, false, "a removal spell is refused in the no-check flow");
  assert.equal(result.mpSpent, 0);
  assert.equal(caster.system.mp.value, 20, "no MP is spent");
  assert.equal(target.effects.length, 1, "nothing is removed");
  record("case 22c: Cure Poison — the no-check modalities refuse a removal spell");
}

console.log("Spellcasting flow: all cases passed.");
process.exit(0);
