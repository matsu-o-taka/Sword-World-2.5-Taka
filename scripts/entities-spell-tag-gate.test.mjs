// Sword World 2.5 - spell school tag helpers + school-filtered cast gate
// suite (Phase 7 Task 3, corrected contract).
//
// `schoolTagForClassName` / `spellSchoolTag` derive the kebab-case school slug
// from the centralized CLASS_SCHOOLS mapping in module/rules/spell-data.mjs
// (no persisted `system.school`, no compendium taxonomy). The cast gate in
// `prepareSpellCast` passes the attempted spell's class-derived tag to
// `sw25ActorRestrictions(actor, { spellTag })`, so a tagged spellcast payload
// blocks only matching-school casts while an untagged payload keeps blocking
// all spellcasting.
//
// Mirrors the stub style of scripts/restrictions-cast.test.mjs.

import assert from "node:assert/strict";

let nextMockId = 1;

class MockRoll {
  constructor(formula) {
    this.formula = formula;
    this.dice = [];
  }
  async evaluate() {
    assert.fail(`entities-spell-tag-gate.test.mjs never rolls - unexpected Roll "${this.formula}"`);
  }
  get total() { return 0; }
  async toMessage() {}
}

globalThis.Roll = MockRoll;
globalThis.ChatMessage = {
  getSpeaker({ actor } = {}) { return { actor }; },
  async create(data) { return { id: `msg-${nextMockId++}`, ...data }; }
};
globalThis.fromUuid = async () => null;
globalThis.Hooks = { on() {}, once() {}, call() {} };
globalThis.ui = { notifications: { warn() {}, info() {}, error() {} } };
globalThis.foundry = {
  applications: { api: {} },
  data: { ActiveEffectTypeDataModel: class ActiveEffectTypeDataModelStub {} },
  utils: {
    escapeHTML: value => String(value ?? ""),
    randomID() { return `r${Math.random().toString(36).slice(2, 12)}`; }
  }
};
globalThis.canvas = { tokens: { placeables: [] } };
globalThis.game = {
  user: { isGM: true, id: "gm-user" },
  actors: [],
  items: { get: () => null },
  users: {},
  socket: { on() {}, async emit() {} },
  combat: null,
  combats: { get: () => null },
  settings: {}
};

const { schoolTagForClassName, spellSchoolTag } = await import("../module/rules/spell-data.mjs");
const { prepareSpellCast } = await import("../module/rules/spell-cast.mjs");

// �� 1. School slug helpers �������������������������������������������������

{
  const expected = {
    "Fairy Tamer": "fairy-magic",
    Priest: "divine-magic",
    Sorcerer: "truespeech-magic",
    Conjurer: "spiritualism-magic",
    Artificer: "magitech",
    Druid: "nature-magic",
    Daemonologist: "daemonology",
    Bard: "spellsongs",
    Alchemist: "alchemy",
    Geomancer: "geomancy"
  };
  for (const [className, tag] of Object.entries(expected)) {
    assert.equal(schoolTagForClassName(className), tag, `${className} -> ${tag}`);
  }
  assert.equal(schoolTagForClassName("  fAiRy   TaMeR  "), "fairy-magic", "case/whitespace tolerant");
  assert.equal(schoolTagForClassName("Fighter"), null, "non-magical class has no school tag");
  assert.equal(schoolTagForClassName(""), null);
  assert.equal(schoolTagForClassName(null), null);
  assert.equal(schoolTagForClassName(undefined), null);

  const fairySpell = { system: { className: "Fairy Tamer" } };
  const priestSpell = { system: { className: "Priest" } };
  assert.equal(spellSchoolTag(fairySpell), "fairy-magic", "uses spell.system.className when no casting class item is given");
  assert.equal(spellSchoolTag(fairySpell, { name: "Priest" }), "divine-magic", "casting class name takes precedence");
  assert.equal(spellSchoolTag(fairySpell, { name: "Fighter" }), "fairy-magic", "unknown casting class falls back to spell class");
  assert.equal(spellSchoolTag({}, null), null);
  assert.equal(spellSchoolTag(null, null), null);
}

// �� 2. Cast gate fixtures ��������������������������������������������������

class MockItemCollection extends Array {
  get(id) { return this.find(item => item.id === id) ?? null; }
}

const CLASS_ITEM = (id, name) => ({ type: "class", id, name, system: { level: 5, category: "B", classType: "Wizard" } });

function makeCaster({ id, name, className, effects = [] } = {}) {
  return {
    id,
    uuid: `Actor.${id}`,
    name: name ?? id,
    type: "character",
    isOwner: true,
    items: MockItemCollection.from([CLASS_ITEM(`cls-${id}`, className)]),
    effects,
    flags: {},
    system: { mp: { value: 20, max: 20 }, combat: {} },
    getFlag(scope, key) { return this.flags[`${scope}:${key}`]; }
  };
}

const makeSpell = className => ({
  type: "spell",
  id: `spell-${className}`,
  name: "Sample Spell",
  system: {
    className,
    specialDamageBands: [],
    mpCost: 3,
    target: "caster",
    duration: "Instant",
    resistance: "cant"
  }
});

function taggedRestrictionEffect(spellTag = "fairy-magic") {
  return {
    id: "ef-summon-fairy",
    name: "Summon Fairy",
    system: { restriction: { facet: "spellcast", spellTag, note: "no fairy magic" } }
  };
}

function assertBlockedBy(result, reason = "Summon Fairy") {
  assert.equal(result.blocked, true);
  assert.ok(result.reason.includes(reason));
  assert.equal(result.restriction?.facet, "spellcast");
  assert.equal(result.restriction?.reason, reason);
  assert.equal(result.restriction?.sourceId, "ef-summon-fairy");
}

// �� 3. Tagged restriction blocks only matching-school casts ����������������

{
  delete globalThis.game;
  const fairyCaster = makeCaster({
    id: "fairy-tamer", name: "Fairy Tamer Caster", className: "Fairy Tamer",
    effects: [taggedRestrictionEffect("fairy-magic")]
  });
  // Same class resolves both the spell's class and the gate tag.
  assertBlockedBy(prepareSpellCast({ actor: fairyCaster, spell: makeSpell("Fairy Tamer") }));

  // A non-matching school is not blocked by the fairy-magic tag.
  const priestCaster = makeCaster({
    id: "priest", name: "Priest Caster", className: "Priest",
    effects: [taggedRestrictionEffect("fairy-magic")]
  });
  const priestResult = prepareSpellCast({ actor: priestCaster, spell: makeSpell("Priest") });
  assert.equal(priestResult.blocked, false, "a Priest cast is not blocked by a fairy-magic-only payload");
  assert.equal(priestResult.cost, 3);
  assert.ok(!("restriction" in priestResult));
}

// �� 4. Untagged restriction still blocks every school ����������������������

{
  delete globalThis.game;
  const unmatched = { facet: "spellcast" };
  const fairyCaster = makeCaster({
    id: "fairy-untagged", name: "Fairy Tamer Caster", className: "Fairy Tamer",
    effects: [{ id: "ef-summon-fairy", name: "Summon Fairy", system: { restriction: unmatched } }]
  });
  const priestCaster = makeCaster({
    id: "priest-untagged", name: "Priest Caster", className: "Priest",
    effects: [{ id: "ef-summon-fairy", name: "Silence", system: { restriction: unmatched } }]
  });
  assertBlockedBy(prepareSpellCast({ actor: fairyCaster, spell: makeSpell("Fairy Tamer") }), "Summon Fairy");
  assertBlockedBy(prepareSpellCast({ actor: priestCaster, spell: makeSpell("Priest") }), "Silence");
}

// �� 5. bypassRestriction still skips the tag-filtered gate �����������������

{
  delete globalThis.game;
  const fairyCaster = makeCaster({
    id: "fairy-bypass", name: "Fairy Tamer Caster", className: "Fairy Tamer",
    effects: [taggedRestrictionEffect("fairy-magic")]
  });
  const bypassed = prepareSpellCast({ actor: fairyCaster, spell: makeSpell("Fairy Tamer"), bypassRestriction: true });
  assert.equal(bypassed.blocked, false);
  assert.equal(bypassed.cost, 3);
}

// �� 6. Setting OFF: every school passes �����������������������������������

{
  globalThis.game = {
    settings: {
      get: function (namespace, key) {
        return key === "enforceActionRestrictions" ? false : true;
      }
    }
  };
  const priestCaster = makeCaster({
    id: "priest-off", name: "Priest Caster", className: "Priest",
    effects: [taggedRestrictionEffect("fairy-magic")]
  });
  const result = prepareSpellCast({ actor: priestCaster, spell: makeSpell("Priest") });
  assert.equal(result.blocked, false);
  delete globalThis.game;
}

console.log("entities-spell-tag-gate.test.mjs: OK - school tag helpers and school-filtered cast gate assertions passed.");
