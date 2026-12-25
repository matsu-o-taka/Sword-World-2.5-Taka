// Sword World 2.5 - timed (non-Instant/X) spell riders: route extension tests.
//
// Plan 2026-11-28-spell-roll-penalty-riders, Task 2: the persistent-effect
// route extends to timed spells WITHOUT an Instant/ part, but ONLY when the
// spell has a registry entry (changes or choices) — unregistered timed buffs
// keep creating no marker. Same D4 anchor rules and out-of-combat fallbacks
// as the Instant/X route; the return contract of createCastEffects is
// unchanged (undefined for non-Instant/X).

import assert from "node:assert/strict";

// ── Global Foundry environment mock (before any module import) ─────────────

class MockRoll {
  constructor(formula) { this.formula = formula; this.dice = []; }
  async evaluate() { this._total = 0; this._diceTotal = 0; this.dice = [{ results: [] }]; return this; }
  get total() { return this._total; }
  get diceTotal() { return this._diceTotal; }
  async toMessage() {}
}
globalThis.Roll = MockRoll;
const chatCreations = [];
globalThis.ChatMessage = {
  getSpeaker: ({ actor } = {}) => ({ actor }),
  async create(data) {
    chatCreations.push(data);
    return { id: `msg-${Math.random()}`, ...data };
  }
};
const spellCollection = new Map();
const actorsCollection = [];
globalThis.fromUuid = async uuid => spellCollection.get(uuid)
  ?? actorsCollection.find(a => a.uuid === uuid) ?? null;
globalThis.Hooks = { on() {} };
const uiMessages = [];
globalThis.ui = {
  notifications: {
    warn(message) { uiMessages.push({ kind: "warn", message: String(message) }); },
    info() {},
    error(message) { uiMessages.push({ kind: "error", message: String(message) }); }
  }
};
const dialogV2Calls = [];
const dialogV2Answers = [];
globalThis.foundry = {
  applications: { api: { DialogV2: class MockDialogV2 {
    static async wait(config) {
      dialogV2Calls.push(config);
      if (dialogV2Answers.length) return dialogV2Answers.shift();
      return null;
    }
  } } },
  data: { ActiveEffectTypeDataModel: class ActiveEffectTypeDataModelStub {} },
  utils: {
    escapeHTML: value => String(value ?? ""),
    randomID: () => `r${Math.random().toString(36).slice(2, 12)}`
  }
};
let combatState = null;
globalThis.game = {
  get user() { return { isGM: true, id: "gm-user", get targets() { return []; } }; },
  actors: actorsCollection,
  items: { get: uuid => spellCollection.get(uuid) ?? null },
  users: { get activeGM() { return { id: "gm-user" }; } },
  socket: { async emit() {}, on() {} },
  get combat() { return combatState; },
  combats: { get: () => null }
};

// ── Fixtures ───────────────────────────────────────────────────────────────

class MockEffect {
  constructor(data) {
    Object.assign(this, data);
    this.system = data.system ?? {};
  }
  async delete() {
    const owner = actorsCollection.find(actor => actor.effects.includes(this));
    if (owner) owner.effects = owner.effects.filter(effect => effect !== this);
    return this;
  }
}

function applyFlattened(target, changes) {
  for (const [key, value] of Object.entries(changes)) {
    const path = key.split(".");
    let node = target;
    for (const part of path.slice(0, -1)) node = node[part] ?? (node[part] = {});
    node[path.at(-1)] = value;
  }
}

class MockActor {
  constructor(id, name, system = {}) {
    this.id = id;
    this.uuid = `Actor.${id}`;
    this.name = name;
    this.type = system.type ?? "character";
    this.isOwner = true;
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
      const effect = new MockEffect({ ...data, id: `ef-${created.length}-${this.id}` });
      this.effects.push(effect);
      created.push(effect);
    }
    return created;
  }
  async deleteEmbeddedDocuments(type, ids) {
    const removed = this.effects.filter(e => ids.includes(e.id));
    this.effects = this.effects.filter(e => !removed.includes(e));
    return removed;
  }
  async update(changes) { applyFlattened(this, changes); return this; }
}

const CLASS_STUB = { type: "class", id: "cls-probe", name: "Sorcerer", system: { level: 5, category: "B", classType: "Wizard" } };

const SPELL = (id, name, system) => {
  const spell = { type: "spell", id, name, system: { className: "Sorcerer", ...system } };
  spell.uuid = `Actor.caster.Item.${id}`;
  spellCollection.set(spell.uuid, spell);
  return spell;
};

const caster = new MockActor("caster", "Caster", { type: "character", mp: { value: 20, max: 20 } });
actorsCollection.push(caster);

const setCombat = () => {
  combatState = {
    id: "combat-1",
    round: 1,
    combatants: [{ id: "cmbt-caster", actorUuid: caster.uuid, tokenId: "tkn-caster", actor: caster }]
  };
};
const clearCombat = () => { combatState = null; };

const targetOf = (id, name) => {
  const target = new MockActor(id, name, { type: "monster", hp: { value: 20 } });
  actorsCollection.push(target);
  return target;
};

import { getInstantXSpellData, getPersistentSpellData } from "../module/rules/spell-effects.mjs";
import {
  applyInstantXPersistentEffect,
  createCastEffects,
  hasCastPersistentComponent,
  postCastCard,
  registerSw25SpellActivationCheck,
  registerSw25SpellEffectChanges,
  resolveCastImmediateComponents,
  spellActivationCheckFor,
  spellEffectChangesFor
} from "../module/rules/spell-cast.mjs";
import { bindingsForSpell } from "../module/rules/spell-mechanics-catalog.mjs";
import { sw25SpellConcealment, sw25SpellMindMarker } from "../module/rules/spell-riders.mjs";

let count = 0;
const record = label => { count += 1; console.log(`ok ${count} - ${label}`); };

// ── 1. getPersistentSpellData: the same mapping, keyed on persistent only ───

const dur = text => ({ system: { duration: text } });
const SECONDS_FALLBACK = { durationScale: "other", initialDuration: null, remainingDuration: null, sourceDuration: { unit: "seconds", amount: 10 } };

assert.deepEqual(getPersistentSpellData(dur("Instant/10 seconds (1 round)")),
  { durationScale: "rounds", initialDuration: 1, remainingDuration: 1, outOfCombat: SECONDS_FALLBACK },
  "Instant/X input maps as before");
assert.deepEqual(getPersistentSpellData(dur("10 seconds (1 round)")),
  { durationScale: "rounds", initialDuration: 1, remainingDuration: 1, outOfCombat: SECONDS_FALLBACK },
  "a non-Instant/X seconds duration maps to counted rounds with the seconds fallback");
assert.deepEqual(getPersistentSpellData(dur("3 minutes (18 rounds)")),
  { durationScale: "rounds", initialDuration: 18, remainingDuration: 18,
    outOfCombat: { durationScale: "minutes", initialDuration: 3, remainingDuration: 3 } },
  "minute-derived durations count rounds in combat and keep authored minutes out of combat");
assert.deepEqual(getPersistentSpellData(dur("3 rounds")),
  { durationScale: "rounds", initialDuration: 3, remainingDuration: 3, outOfCombat: null },
  "authored rounds keep the D4 anchor-required skip (no fallback)");
assert.deepEqual(getPersistentSpellData(dur("1 Hour")),
  { durationScale: "hours", initialDuration: null, remainingDuration: null, outOfCombat: null });
assert.deepEqual(getPersistentSpellData(dur("Permanent")),
  { durationScale: "permanent", initialDuration: null, remainingDuration: null, outOfCombat: null });
assert.deepEqual(getPersistentSpellData(dur("Various")),
  { durationScale: "other", initialDuration: null, remainingDuration: null, outOfCombat: null });
assert.equal(getPersistentSpellData(dur("Instant")), null, "bare Instant has no persistent part");
assert.equal(getPersistentSpellData(dur("")), null, "absent duration has no persistent part");
record("getPersistentSpellData maps every duration shape (persistent-only gate)");

// The Instant/X reader keeps its exact behavior (delegates to the same mapping).
assert.deepEqual(getInstantXSpellData(dur("Instant/3 rounds")),
  { durationScale: "rounds", initialDuration: 3, remainingDuration: 3, outOfCombat: null });
assert.equal(getInstantXSpellData(dur("3 rounds")), null, "non-Instant/X is still rejected by the Instant/X reader");
assert.equal(getInstantXSpellData(dur("Instant")), null);
record("getInstantXSpellData behavior is unchanged (delegates to getPersistentSpellData)");

// ── 2. hasCastPersistentComponent: registry-gated route ─────────────────────

const ixSpell = SPELL("ix-probe", "IX Probe", { duration: "Instant/3 rounds" });
const timedRegistered = SPELL("timed-probe", "Timed Probe", { duration: "10 seconds (1 round)" });
const timedUnregistered = SPELL("timed-plain", "Timed Plain", { duration: "10 seconds (1 round)" });
const bareInstant = SPELL("bare-instant", "Bare Instant", { duration: "Instant" });
const paralyzeSpell = SPELL("paralyze", "Paralyze", { duration: "3 minutes (18 rounds)" });
const unregisterProbe = registerSw25SpellEffectChanges("Timed Probe", [{ key: "combat.evasion", type: "add", value: -2 }]);

assert.equal(hasCastPersistentComponent(ixSpell), true, "Instant/X always has a persistent component");
assert.equal(hasCastPersistentComponent(timedRegistered), true, "a registered timed spell gets the route");
assert.equal(hasCastPersistentComponent(paralyzeSpell), true, "a choices entry (Paralyze) gates the route too");
assert.equal(hasCastPersistentComponent(timedUnregistered), false, "an unregistered timed spell keeps creating nothing");
assert.equal(hasCastPersistentComponent(bareInstant), false, "bare Instant has no persistent part");
record("hasCastPersistentComponent = Instant/X OR (persistent duration AND registry entry)");

// ── 3. createCastEffects: registered timed spell, in combat ─────────────────

{
  setCombat();
  const targetA = targetOf("t-a", "Target A");
  const targetB = targetOf("t-b", "Target B");
  const result = await createCastEffects({
    spell: timedRegistered,
    caster,
    targetResults: [{ target: targetA, resisted: false }, { target: targetB, resisted: false }],
    successValue: 12,
    successValueSource: "check"
  });
  assert.equal(result, undefined, "a non-Instant/X cast returns undefined (no immediate components)");
  assert.equal(targetA.effects.length, 1, "the persistent component is created for the timed spell");
  assert.equal(targetB.effects.length, 1);
  const sysA = targetA.effects[0].system;
  assert.deepEqual(sysA.changes, [{ key: "combat.evasion", type: "add", value: -2 }], "the registered rider rides the effect");
  assert.equal(sysA.durationScale, "rounds");
  assert.equal(sysA.initialDuration, 1);
  assert.equal(sysA.remainingDuration, 1);
  assert.equal(sysA.family, "Timed Probe");
  assert.ok(sysA.durationAnchor && sysA.durationAnchor.combatantId === "cmbt-caster", "the D4 caster anchor resolves in combat");
  assert.ok(typeof sysA.castId === "string" && sysA.castId !== "");
  assert.equal(targetB.effects[0].system.castId, sysA.castId, "one castId is shared by every target of the cast");
  assert.equal(sysA.successValue, 12, "the authentic cast SV is transmitted");
  record("registered timed spell creates its persistent component in combat (rider + anchor + shared castId)");
}

// ── 4. Unregistered timed spell: nothing is created (behavior preserved) ────

{
  setCombat();
  const target = targetOf("t-plain", "Plain Target");
  const result = await createCastEffects({
    spell: timedUnregistered,
    caster,
    targetResults: [{ target, resisted: false }],
    successValue: 12
  });
  assert.equal(result, undefined);
  assert.equal(target.effects.length, 0, "unregistered timed spells still create no marker");
  record("unregistered timed spell → no persistent component");
}

// ── 5. Out-of-combat fallback: minute-derived timed spell, no anchor ───────

{
  const minutesSpell = SPELL("minutes-probe", "Minutes Probe", { duration: "3 minutes (18 rounds)" });
  const unregisterMinutes = registerSw25SpellEffectChanges("Minutes Probe", [{ key: "combat.evasion", type: "add", value: -2 }]);
  clearCombat();
  const target = targetOf("t-min", "Minutes Target");
  await createCastEffects({
    spell: minutesSpell, caster,
    targetResults: [{ target, resisted: false }],
    successValue: 10
  });
  assert.equal(target.effects.length, 1, "the out-of-combat fallback still creates the component");
  assert.equal(target.effects[0].system.durationScale, "minutes");
  assert.equal(target.effects[0].system.initialDuration, 3, "authored minutes survive on the manual scale");
  assert.equal(target.effects[0].system.remainingDuration, 3);
  assert.equal(target.effects[0].system.durationAnchor, null);
  unregisterMinutes();
  record("minute-derived timed spell out of combat → manual minutes scale (same fallback as Instant/X)");
}

// ── 6. Hours scale needs no anchor ──────────────────────────────────────────

{
  const hourSpell = SPELL("hour-probe", "Hour Probe", { duration: "1 Hour" });
  const unregisterHour = registerSw25SpellEffectChanges("Hour Probe", [{ key: "combat.evasion", type: "add", value: -2 }]);
  clearCombat();
  const target = targetOf("t-hour", "Hour Target");
  await createCastEffects({
    spell: hourSpell, caster,
    targetResults: [{ target, resisted: false }],
    successValue: 10
  });
  assert.equal(target.effects.length, 1);
  assert.equal(target.effects[0].system.durationScale, "hours");
  assert.equal(target.effects[0].system.initialDuration, null, "manual scales never invent counters (DEC-23)");
  assert.equal(target.effects[0].system.durationAnchor, null);
  unregisterHour();
  record("hours-scale timed spell creates its component without any anchor");
}

// ── 7. Authored rounds without an anchor: the D4 skip stands ────────────────

{
  const roundsSpell = SPELL("rounds-probe", "Rounds Probe", { duration: "3 rounds" });
  const unregisterRounds = registerSw25SpellEffectChanges("Rounds Probe", [{ key: "combat.evasion", type: "add", value: -2 }]);
  clearCombat();
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.map(String).join(" "));
  try {
    const target = targetOf("t-rounds", "Rounds Target");
    await createCastEffects({
      spell: roundsSpell, caster,
      targetResults: [{ target, resisted: false }],
      successValue: 10
    });
    assert.equal(target.effects.length, 0, "authored-rounds duration without anchor is not created (D4)");
    assert.ok(warnings.some(line => line.includes("anchor")), "the D4 skip is reported");
  } finally {
    console.warn = originalWarn;
    unregisterRounds();
  }
  record("authored rounds out of combat → D4 skip preserved (no fabricated anchor)");
}

// ── 8. A resisted target never receives the rider ───────────────────────────

{
  setCombat();
  const target = targetOf("t-resisted", "Resisted Target");
  const result = await createCastEffects({
    spell: timedRegistered, caster,
    targetResults: [{ target, resisted: true }],
    successValue: 12
  });
  assert.equal(result, undefined);
  assert.equal(target.effects.length, 0, "a resisted target gets no effect and no rider");
  record("resisted-only cast creates nothing");
}

// ── 9. Return contract: Instant/X still returns the immediate components ────

{
  setCombat();
  const target = targetOf("t-ix", "IX Target");
  const result = await createCastEffects({
    spell: ixSpell, caster,
    targetResults: [{ target, resisted: false }],
    successValue: 12
  });
  assert.ok(Array.isArray(result), "Instant/X casts still return the immediate-component array");
  assert.equal(target.effects.length, 1);
  assert.deepEqual(target.effects[0].system.changes, [], "an unregistered Instant/X spell keeps changes: []");
  record("Instant/X return contract unchanged (array; unregistered → changes [])");
}

// ── 10. context.changes overrides the registry (fresh copy) ────────────────

{
  setCombat();
  const target = targetOf("t-override", "Override Target");
  const override = [{ key: "combat.evasion", type: "add", value: -5 }];
  await applyInstantXPersistentEffect(target, {
    spellUuid: ixSpell.uuid,
    casterUuid: caster.uuid,
    successValue: 10,
    changes: override
  });
  assert.equal(target.effects.length, 1);
  assert.deepEqual(target.effects[0].system.changes, [{ key: "combat.evasion", type: "add", value: -5 }],
    "an explicit context.changes array wins over the registry");
  override[0].value = 99;
  assert.equal(target.effects[0].system.changes[0].value, -5, "the stored changes are a copy of the input");

  const target2 = targetOf("t-registry", "Registry Target");
  await applyInstantXPersistentEffect(target2, {
    spellUuid: timedRegistered.uuid,
    casterUuid: caster.uuid,
    successValue: 10
  });
  assert.deepEqual(target2.effects[0].system.changes, [{ key: "combat.evasion", type: "add", value: -2 }],
    "without context.changes the registry entry applies (timed spell via the extended route)");
  unregisterProbe();
  record("applyInstantXPersistentEffect accepts context.changes (copied) and works for timed spells");
}

// ── 11. Cast-time choice: injected resolver, asked once per cast ────────────

{
  const probeSpell = SPELL("petrovenom-probe", "Petrovenom Probe", { duration: "Instant/3 minutes (18 rounds)" });
  const unregister = registerSw25SpellEffectChanges("Petrovenom Probe", {
    choices: [
      [{ key: "ability.dexterity", type: "add", value: -6 }],
      [{ key: "ability.agility", type: "add", value: -6 }]
    ]
  });
  setCombat();
  const targets = [targetOf("c-a", "Choice A"), targetOf("c-b", "Choice B"), targetOf("c-c", "Choice C")];
  const calls = [];
  const dialogs = {
    selectEffectChoice: async ({ spell, alternatives }) => {
      calls.push({ spell: spell.name, alternatives });
      return alternatives[1];
    }
  };
  const result = await createCastEffects({
    spell: probeSpell,
    caster,
    targetResults: [
      { target: targets[0], resisted: false },
      { target: targets[1], resisted: true },
      { target: targets[2], resisted: false }
    ],
    successValue: 12,
    dialogs
  });
  assert.ok(Array.isArray(result), "Instant/X keeps the array return contract");
  assert.equal(calls.length, 1, "the choice is asked exactly once per cast, not per target");
  assert.equal(calls[0].spell, "Petrovenom Probe");
  assert.equal(calls[0].alternatives.length, 2);
  assert.deepEqual(targets[0].effects[0].system.changes, [{ key: "ability.agility", type: "add", value: -6 }],
    "the chosen alternative rides the first non-resisted target");
  assert.deepEqual(targets[2].effects[0].system.changes, [{ key: "ability.agility", type: "add", value: -6 }],
    "...and the other non-resisted target");
  assert.equal(targets[1].effects.length, 0, "the resisted target gets nothing");
  unregister();
  record("injected choice resolver: asked once per cast; the chosen alternative rides every non-resisted target");
}

// ── 12. Cancelled choice: no persistent component, clearly reported ─────────

{
  const probeSpell = SPELL("petrovenom-probe-2", "Petrovenom Probe", { duration: "Instant/3 minutes (18 rounds)" });
  const unregister = registerSw25SpellEffectChanges("Petrovenom Probe", {
    choices: [[{ key: "ability.dexterity", type: "add", value: -6 }]]
  });
  setCombat();
  const target = targetOf("c-cancel", "Cancel Target");
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.map(String).join(" "));
  try {
    const dialogs = { selectEffectChoice: async () => null };
    const result = await createCastEffects({
      spell: probeSpell, caster,
      targetResults: [{ target, resisted: false }],
      successValue: 12,
      dialogs
    });
    assert.ok(Array.isArray(result), "Instant/X still returns its immediate components on a cancelled choice");
    assert.equal(target.effects.length, 0, "a cancelled choice creates no persistent component");
    assert.ok(warnings.some(line => line.includes("Petrovenom Probe")), "the skipped component is reported");
  } finally {
    console.warn = originalWarn;
    unregister();
  }
  record("cancelled choice → no persistent component + warning (no silent default pick)");
}

// ── 13. Default DialogV2 radio form when nothing is injected ────────────────

{
  const probeSpell = SPELL("petrovenom-probe-3", "Petrovenom Probe", { duration: "Instant/3 minutes (18 rounds)" });
  const unregister = registerSw25SpellEffectChanges("Petrovenom Probe", {
    choices: [
      [{ key: "ability.dexterity", type: "add", value: -6 }],
      [{ key: "ability.agility", type: "add", value: -6 }]
    ]
  });
  setCombat();
  const target = targetOf("c-dialog", "Dialog Target");
  dialogV2Answers.push("1");
  const before = dialogV2Calls.length;
  await createCastEffects({
    spell: probeSpell, caster,
    targetResults: [{ target, resisted: false }],
    successValue: 12
  });
  assert.equal(dialogV2Calls.length, before + 1, "the default choice dialog opened");
  const config = dialogV2Calls.at(-1);
  assert.equal(config.modal, true);
  assert.ok(config.content.includes('type="radio"') && config.content.includes('name="choice"'),
    "one radio per alternative, named choice");
  assert.ok(config.content.includes("Dexterity -6"), "alternative 0 is labeled with the target label + signed value");
  assert.ok(config.content.includes("Agility -6"), "alternative 1 likewise");
  assert.deepEqual(target.effects[0].system.changes, [{ key: "ability.agility", type: "add", value: -6 }],
    "answer \"1\" picks the second alternative");

  // Dismissed dialog (null): nothing is applied.
  const target2 = targetOf("c-dismiss", "Dismiss Target");
  dialogV2Answers.push(null);
  await createCastEffects({
    spell: probeSpell, caster,
    targetResults: [{ target: target2, resisted: false }],
    successValue: 12
  });
  assert.equal(target2.effects.length, 0, "a dismissed dialog applies nothing");
  unregister();
  record("default DialogV2 radio form: labels, answer parsing, dismissal = no component");
}

// ── 14. No DialogV2 available: warn + nothing, never a silent pick ──────────

{
  const probeSpell = SPELL("petrovenom-probe-4", "Petrovenom Probe", { duration: "Instant/3 minutes (18 rounds)" });
  const unregister = registerSw25SpellEffectChanges("Petrovenom Probe", {
    choices: [[{ key: "ability.dexterity", type: "add", value: -6 }]]
  });
  setCombat();
  const savedDialogV2 = foundry.applications.api.DialogV2;
  foundry.applications.api.DialogV2 = undefined;
  const target = targetOf("c-nodlg", "No Dialog Target");
  const warningsBefore = uiMessages.length;
  try {
    await createCastEffects({
      spell: probeSpell, caster,
      targetResults: [{ target, resisted: false }],
      successValue: 12
    });
    assert.equal(target.effects.length, 0, "without a dialog no component is created");
    assert.ok(uiMessages.length > warningsBefore && uiMessages.at(-1).kind === "warn", "a warning is shown");
  } finally {
    foundry.applications.api.DialogV2 = savedDialogV2;
    unregister();
  }
  record("missing DialogV2 → warning + no component (never an invented choice)");
}

// ── 15. All targets resisted: the choice dialog is not even opened ──────────

{
  const probeSpell = SPELL("petrovenom-probe-5", "Petrovenom Probe", { duration: "Instant/3 minutes (18 rounds)" });
  const unregister = registerSw25SpellEffectChanges("Petrovenom Probe", {
    choices: [[{ key: "ability.dexterity", type: "add", value: -6 }]]
  });
  setCombat();
  const target = targetOf("c-allres", "All Resisted");
  const before = dialogV2Calls.length;
  await createCastEffects({
    spell: probeSpell, caster,
    targetResults: [{ target, resisted: true }],
    successValue: 12
  });
  assert.equal(dialogV2Calls.length, before, "no eligible target → no choice dialog");
  assert.equal(target.effects.length, 0);
  unregister();
  record("all-resisted cast never opens the choice dialog");
}

// ── 16. Real registry entry on a timed (non-Instant/X) spell: Paralyze ──────

{
  const paralyze = SPELL("paralyze-real", "Paralyze", { duration: "3 minutes (18 rounds)" });
  clearCombat();
  const target = targetOf("c-paralyze", "Paralyzed Target");
  const dialogs = { selectEffectChoice: async ({ alternatives }) => alternatives[0] };
  const result = await createCastEffects({
    spell: paralyze, caster,
    targetResults: [{ target, resisted: false }],
    successValue: 9,
    dialogs
  });
  assert.equal(result, undefined, "non-Instant/X keeps the undefined return");
  assert.equal(target.effects.length, 1);
  assert.deepEqual(target.effects[0].system.changes, [{ key: "combat.accuracy", type: "add", value: -2 }],
    "Paralyze's first choice (Accuracy -2, CR I p. 221) is applied");
  assert.equal(target.effects[0].system.durationScale, "minutes",
    "out-of-combat minute-derived fallback still applies with a choice");
  assert.equal(target.effects[0].system.initialDuration, 3);
  record("Paralyze (timed, registry choices) works end to end with the minutes fallback");
}

// ── 17. Duration-only reminder (Abyss Corridor) + no-automation spell (Hard Lock) ──
// 2026-11-29 reclassification (user decision): Abyss Corridor gets NO mechanical
// automation — corridor creation, movement and the Shallow-to-Shallow connection
// stay GM-managed (bindings keep M10 class C only) — and exactly ONE system
// artifact: a duration-only reminder marker via the spell's M04 binding with
// empty changes (Abyss Breaker p. 25; duration 10 minutes = 60 rounds). Hard
// Lock gets none.

{
  const abyssCorridor = SPELL("abyss-corridor", "Abyss Corridor", { duration: "10 minutes (60 rounds)" });
  const hardLock = SPELL("hard-lock", "Hard Lock", { duration: "Permanent" });

  assert.equal(hasCastPersistentComponent(abyssCorridor), true,
    "a duration-only registry entry (empty changes) gates the persistent route");
  assert.deepEqual(spellEffectChangesFor("Abyss Corridor"), [],
    "the reminder entry carries no changes (no attribute is modified)");
  assert.equal(hasCastPersistentComponent(hardLock), false,
    "Hard Lock (Permanent, no registry entry) creates no marker at all");

  setCombat();
  const target = targetOf("t-corridor", "Corridor Target");
  const result = await createCastEffects({
    spell: abyssCorridor, caster,
    targetResults: [{ target, resisted: false }],
    successValue: 12,
    successValueSource: "check"
  });
  assert.equal(result, undefined, "non-Instant/X keeps the undefined return");
  assert.equal(target.effects.length, 1, "the reminder marker is created");
  const effect = target.effects[0];
  assert.deepEqual(effect.system.changes, [], "duration-only marker: changes stay empty");
  assert.equal(effect.system.family, "Abyss Corridor", "the marker identifies the spell (family)");
  assert.equal(effect.origin, abyssCorridor.uuid, "the marker carries the spell uuid (origin)");
  assert.equal(effect.system.durationScale, "rounds");
  assert.equal(effect.system.initialDuration, 60, "10 minutes = 60 rounds in combat");
  assert.equal(effect.system.remainingDuration, 60, "the corridor expiry is driven by the duration engine");
  assert.equal(effect.system.successValue, 12, "the cast SV is transmitted as usual");
  assert.ok(effect.system.durationAnchor && effect.system.durationAnchor.combatantId === "cmbt-caster",
    "the D4 caster anchor resolves in combat");

  clearCombat();
  const targetOoc = targetOf("t-corridor-ooc", "Corridor Target OOC");
  await createCastEffects({
    spell: abyssCorridor, caster,
    targetResults: [{ target: targetOoc, resisted: false }],
    successValue: 12
  });
  assert.equal(targetOoc.effects.length, 1, "out of combat the reminder is still created (manual fallback)");
  assert.equal(targetOoc.effects[0].system.durationScale, "minutes",
    "out of combat the authored 10 minutes survive on the manual scale");
  assert.equal(targetOoc.effects[0].system.initialDuration, 10);
  assert.deepEqual(targetOoc.effects[0].system.changes, []);

  setCombat();
  const lockTarget = targetOf("t-lock", "Lock Target");
  const lockResult = await createCastEffects({
    spell: hardLock, caster,
    targetResults: [{ target: lockTarget, resisted: false }],
    successValue: 12
  });
  assert.equal(lockResult, undefined);
  assert.equal(lockTarget.effects.length, 0, "Hard Lock creates no effect and no marker (no automation)");

  // Data side: bindings reclassified 2026-11-29 (M11/M13 removed; identity +
  // compendium link preserved). Phase 2 (2026-12-08) moved the duration-only
  // reminder marker from the (now-empty) SPELL_EFFECT_CHANGES registry to this
  // M04 binding with changes: [] — behavior unchanged.
  const abyssBindings = bindingsForSpell("Abyss Corridor");
  assert.deepEqual(abyssBindings.mechanics.map(m => m.id), ["M10", "M29", "M04"],
    "M10 (class C, GM-managed) + M29 (metamagic) + the Phase 2 duration-only M04 anchor — M11/M13 stay removed");
  {
    const anchor = abyssBindings.mechanics.find(m => m.id === "M04");
    assert.equal(anchor.reviewState, "rule-validated", "the anchor is the reviewed Phase 2 transition");
    assert.deepEqual(anchor.params.changes, [], "the anchor is duration-only: no attribute changes");
  }
  // Identity is key/name/sourceUrl; no compendium UUID is stored on bindings.
  assert.equal(Object.hasOwn(abyssBindings, "uuid"), false, "Abyss Corridor binding carries no compendium UUID");
  assert.equal(abyssBindings.sourceUrl, "https://sw25.wikidot.com/spell:abyss-corridor");
  const hardLockBindings = bindingsForSpell("Hard Lock");
  assert.deepEqual(hardLockBindings.mechanics, [],
    "Hard Lock bindings: empty mechanics = no mechanical automation (M13 dispel / M27 lock removed)");
  assert.equal(Object.hasOwn(hardLockBindings, "uuid"), false, "Hard Lock binding carries no compendium UUID");
  assert.equal(hardLockBindings.sourceUrl, "https://sw25.wikidot.com/spell:hard-lock",
    "stable sourceUrl identity preserved (spell description/params untouched)");
  assert.ok(typeof hardLockBindings.note === "string" && hardLockBindings.note.includes("no mechanical automation"),
    "the reclassification is recorded as a spell-level note");
  record("Abyss Corridor = duration-only reminder (60 rounds in combat / 10 min manual, changes []); Hard Lock = no automation (empty bindings, no marker)");
}

// ── Phase 3 (M02): the creature gate removes excluded targets from the cast ─

{
  // Healing Water (rule-validated M02: excludedTypes construct/magitech/undead,
  // CR II p. 176) is Instant/X, so each eligible target receives the persistent
  // marker — but an excluded target receives NOTHING from the cast.
  const healingWater = SPELL("healing-water", "Healing Water", { duration: "Instant/3 minutes (18 r)" });
  const adventurer = targetOf("t-water-ok", "Water Target");
  const skeleton = targetOf("t-water-undead", "Skeleton Target");
  skeleton.system.monsterType = "Undead";

  await createCastEffects({
    spell: healingWater, caster,
    targetResults: [
      { target: adventurer, resisted: false },
      { target: skeleton, resisted: false, excluded: true }
    ],
    successValue: 8
  });
  assert.equal(adventurer.effects.length, 1, "the non-excluded target receives the cast's persistent component");
  assert.equal(skeleton.effects.length, 0, "the excluded (Undead) target receives NO effect from this cast");

  // Review M-4 pin: the immediate-components resolution skips excluded
  // targets too — Healing Water's created-water instruction is produced only
  // for the non-excluded target.
  const healingWaterSpell2 = SPELL("healing-water", "Healing Water", { duration: "Instant/3 minutes (18 r)" });
  const immediate = await resolveCastImmediateComponents({
    spell: healingWaterSpell2,
    targetResults: [
      { target: adventurer, resisted: false },
      { target: skeleton, resisted: false, excluded: true }
    ]
  });
  assert.equal(immediate.length, 1, "only the non-excluded target produces an immediate component");
  assert.equal(immediate[0].kind, "created-water", "the surviving component is the created-water instruction");
  assert.equal(immediate[0].target, adventurer, "the surviving component belongs to the non-excluded target");

  record("createCastEffects skips excluded targets (eligibility filter gains !result.excluded)");
}

// ── Phase 9 (M16): concealment rides the cast's persistent effect ────────────

{
  // Prism Effect carries ONLY the reviewed M16 binding (no M04 riders, no
  // choices, no trigger/restriction): the concealment clause alone must open
  // the persistent-component gate.
  const prismSpell = SPELL("prism-effect", "Prism Effect", { duration: "3 minutes (18 rounds)" });
  assert.equal(hasCastPersistentComponent(prismSpell), true,
    "a reviewed M16 concealment binding opens the persistent-component gate");

  // The binding-layer accessor exposes the reviewed state identity + blocks.
  assert.deepEqual(sw25SpellConcealment("Prism Effect"),
    { stateId: "prism-effect", blocks: ["mechanical"] });
  assert.deepEqual(sw25SpellConcealment("Sneak"),
    { stateId: "sneak", blocks: ["magical", "mechanical"] });
  assert.equal(sw25SpellConcealment("Timed Plain"), null,
    "a spell without an M16 binding drives no concealment");
  assert.equal(sw25SpellConcealment("Chaff Grenade"), null,
    "an unstructured/auto M16 row never drives concealment");
  record("sw25SpellConcealment reads the reviewed M16 binding (rule-validated only)");

  // The cast creates the effect with the stored blocks for an affected target;
  // excluded and resisted targets receive nothing (the existing filters).
  setCombat();
  const affected = targetOf("t-prism-ok", "Prism Target");
  const excluded = targetOf("t-prism-excluded", "Prism Excluded");
  const resisted = targetOf("t-prism-resisted", "Prism Resisted");
  await createCastEffects({
    spell: prismSpell, caster,
    targetResults: [
      { target: affected, resisted: false },
      { target: excluded, resisted: false, excluded: true },
      { target: resisted, resisted: true }
    ],
    successValue: 10,
    successValueSource: "check"
  });
  assert.equal(affected.effects.length, 1, "the affected target receives the cast's persistent component");
  assert.deepEqual(affected.effects[0].system.concealment, { blocks: ["mechanical"] },
    "the created effect carries system.concealment with the reviewed blocks");
  assert.equal(excluded.effects.length, 0, "the excluded target receives NO effect");
  assert.equal(resisted.effects.length, 0, "the resisted target receives NO effect");
  record("createCastEffects stamps the reviewed concealment onto the created effect (excluded/resisted skipped)");

  // A spell without a concealment binding creates an effect with none (a fresh
  // registered rider spell: the section-3 probe was unregistered at line ~384).
  const plainRiderSpell = SPELL("plain-rider-probe", "Plain Rider Probe", { duration: "3 rounds" });
  const unregisterPlainRider = registerSw25SpellEffectChanges("Plain Rider Probe",
    [{ key: "combat.defense", type: "add", value: 1 }]);
  const plainTarget = targetOf("t-plain-conceal", "Plain Concealment Target");
  await createCastEffects({
    spell: plainRiderSpell, caster,
    targetResults: [{ target: plainTarget, resisted: false }],
    successValue: 10
  });
  unregisterPlainRider();
  assert.equal(plainTarget.effects.length, 1, "the rider effect is created");
  assert.equal(plainTarget.effects.at(-1).system.concealment, null,
    "an effect from a spell without concealment carries null");
  record("non-concealment spells stamp concealment: null");

  // The cast card announces the spell's concealment requirements when the
  // created effect carries it — and stays silent otherwise.
  chatCreations.length = 0;
  await postCastCard({
    actor: caster, spell: prismSpell, castingClass: CLASS_STUB, cost: 5, modality: "minor",
    targetResults: [{ target: affected, resisted: false, summary: "Prism Target is affected" }]
  });
  let card = chatCreations.at(-1)?.content ?? "";
  assert.ok(card.includes("Concealment: blocks mechanical perception"),
    "the card renders the game-info concealment line");
  record("postCastCard announces the concealment requirement line");

  // All-resisted cast: nothing was created, the card shows no line.
  chatCreations.length = 0;
  await postCastCard({
    actor: caster, spell: prismSpell, castingClass: CLASS_STUB, cost: 5, modality: "minor",
    targetResults: [{ target: resisted, resisted: true, summary: "Prism Resisted resisted (Temporary)" }]
  });
  card = chatCreations.at(-1)?.content ?? "";
  assert.ok(!card.includes("Concealment:"), "an all-resisted cast shows no concealment line");

  // A spell without concealment never shows the line.
  chatCreations.length = 0;
  await postCastCard({
    actor: caster, spell: plainRiderSpell, castingClass: CLASS_STUB, cost: 2, modality: "minor",
    targetResults: [{ target: plainTarget, resisted: false, summary: "Plain Concealment Target is affected" }]
  });
  card = chatCreations.at(-1)?.content ?? "";
  assert.ok(!card.includes("Concealment:"), "a spell without concealment shows no line");
  record("postCastCard concealment line appears only when the effect carries it");
}

// ── Phase 9 (Task 7): rules-stated skill checks gate the application ─────────

{
  // No real binding carries `requiredCheck` (Task 1 review: no spell text
  // demands one today) — the runtime registration is the compatibility
  // override path, exactly like the M04 changes registry. It rides on Prism
  // Effect (a real reviewed M16 binding): the future reviewed shape is ONE
  // binding carrying both the concealment payload and the required check.
  const prismCheckSpell = SPELL("prism-effect", "Prism Effect", { duration: "3 minutes (18 rounds)" });
  const unregisterPrismCheck = registerSw25SpellActivationCheck("Prism Effect",
    { skill: "concealment-dexterity", difficulty: 10 });

  // The accessor: the registry override wins; spells whose binding states no
  // check resolve to null (a check is never fabricated).
  assert.deepEqual(spellActivationCheckFor("Prism Effect"),
    { skill: "concealment-dexterity", difficulty: 10 });
  assert.equal(spellActivationCheckFor("Sneak"), null,
    "a spell whose binding states no check never rolls one");
  assert.equal(spellActivationCheckFor("Timed Plain"), null);
  assert.throws(() => registerSw25SpellActivationCheck("Prism Effect", { skill: "not-a-skill", difficulty: 10 }),
    TypeError, "an unknown skill key is rejected at registration");
  assert.throws(() => registerSw25SpellActivationCheck("Prism Effect", { skill: "concealment-dexterity" }),
    TypeError, "a check without a stated difficulty is rejected (no invented thresholds)");
  record("spellActivationCheckFor resolves the registry override over the bindings");

  // A deterministic stub roll: natural dice (rollDiceResults semantics:
  // { result } entries) + a claimed total. The machinery reads the roll's own
  // data — automatics from the dice, success from the total.
  const stubRoll = (results, total) => ({
    formula: `2d6 (${results.join(", ")})`,
    dice: [{ results: results.map(result => ({ result })) }],
    total
  });

  setCombat();
  // (a) Ordinary success: 11 >= 10 → the effect applies WITH the reviewed
  // concealment, and the target summary carries the outcome.
  const okTarget = targetOf("t-check-ok", "Check OK");
  const okResults = [{ target: okTarget, resisted: false }];
  await createCastEffects({
    spell: prismCheckSpell, caster,
    targetResults: okResults,
    successValue: 10, successValueSource: "check",
    dialogs: { rollActivationCheck: async () => stubRoll([5, 6], 11) }
  });
  assert.equal(okTarget.effects.length, 1, "a successful stated check applies the effect");
  assert.deepEqual(okTarget.effects[0].system.concealment, { blocks: ["mechanical"] },
    "the applied effect still carries the reviewed concealment");
  assert.deepEqual(okResults[0].activationCheck,
    { skillName: "Concealment", difficulty: 10, natural: 11, total: 11, automaticFailure: false, automaticSuccess: false, success: true },
    "the target result carries the check outcome for the card");
  record("createCastEffects applies the effect when the stated check succeeds");

  // (b) Ordinary failure: 5 < 10 → NO effect for anyone.
  const failTarget = targetOf("t-check-fail", "Check Fail");
  const failResults = [{ target: failTarget, resisted: false }];
  await createCastEffects({
    spell: prismCheckSpell, caster,
    targetResults: failResults,
    successValue: 10, successValueSource: "check",
    dialogs: { rollActivationCheck: async () => stubRoll([2, 3], 5) }
  });
  assert.equal(failTarget.effects.length, 0, "a failed stated check applies no effect");
  assert.equal(failResults[0].activationCheck.success, false);
  record("createCastEffects applies nothing when the stated check fails");

  // (c) Automatic failure (double 1) beats the total: 25 >= 10 still fails.
  const autoFailTarget = targetOf("t-check-autofail", "Check Auto Fail");
  await createCastEffects({
    spell: prismCheckSpell, caster,
    targetResults: [{ target: autoFailTarget, resisted: false }],
    successValue: 10, successValueSource: "check",
    dialogs: { rollActivationCheck: async () => stubRoll([1, 1], 25) }
  });
  assert.equal(autoFailTarget.effects.length, 0,
    "a natural double 1 never applies the effect, whatever the total");
  record("the automatic failure detection overrides the total (CR I pp. 116-118)");

  // (d) Automatic success (double 6) beats the difficulty: 12 < 20 succeeds.
  const probeSpell = SPELL("check-probe", "Check Probe", { duration: "3 rounds" });
  const unregisterProbeGate = registerSw25SpellEffectChanges("Check Probe",
    [{ key: "combat.defense", type: "add", value: 1 }]);
  const unregisterProbeCheck = registerSw25SpellActivationCheck("Check Probe",
    { skill: "concealment-dexterity", difficulty: 20 });
  const autoOkTarget = targetOf("t-check-autook", "Check Auto OK");
  await createCastEffects({
    spell: probeSpell, caster,
    targetResults: [{ target: autoOkTarget, resisted: false }],
    successValue: 10, successValueSource: "check",
    dialogs: { rollActivationCheck: async () => stubRoll([6, 6], 12) }
  });
  assert.equal(autoOkTarget.effects.length, 1,
    "a natural double 6 always applies the effect");
  assert.equal(autoOkTarget.effects[0].system.concealment, null,
    "a spell without an M16 binding still applies a plain effect");
  unregisterProbeGate();
  unregisterProbeCheck();
  record("the automatic success detection overrides the difficulty");

  // (e) The card renders the outcome in the target summary — success and
  // failure (with the not-applied consequence), as labelled game information.
  chatCreations.length = 0;
  await postCastCard({
    actor: caster, spell: prismCheckSpell, castingClass: CLASS_STUB, cost: 5, modality: "minor",
    targetResults: okResults
  });
  let card = chatCreations.at(-1)?.content ?? "";
  assert.ok(card.includes("sw25-spell-activation-check"),
    "the summary renders the labelled check line");
  assert.ok(card.includes("Concealment check: success (11 vs 10)"),
    "the success line carries the skill, total and difficulty");
  chatCreations.length = 0;
  await postCastCard({
    actor: caster, spell: prismCheckSpell, castingClass: CLASS_STUB, cost: 5, modality: "minor",
    targetResults: failResults
  });
  card = chatCreations.at(-1)?.content ?? "";
  assert.ok(card.includes("Concealment check: failure (5 vs 10) — the effect was not applied"),
    "the failure line states the consequence");
  record("postCastCard renders the stated-check outcome in the target summary");

  // (f) The default roller composes the sheet modifier (ability bonus + class
  // level + the skill.all/skill.<key> effect ledger) and rolls 2d6 + modifier.
  const dexCaster = new MockActor("dex-caster", "Dex Caster", {
    type: "character",
    abilityBases: { skill: 8 } // dexterity bonus = floor(8 / 6) = 1
  });
  actorsCollection.push(dexCaster);
  const rollFormulas = [];
  const RealRoll = globalThis.Roll;
  globalThis.Roll = class extends RealRoll {
    constructor(formula) { super(formula); rollFormulas.push(formula); }
  };
  const defaultTarget = targetOf("t-check-default", "Check Default");
  const defaultResults = [{ target: defaultTarget, resisted: false }];
  await createCastEffects({
    spell: prismCheckSpell, caster: dexCaster,
    targetResults: defaultResults,
    successValue: 10, successValueSource: "check"
  });
  globalThis.Roll = RealRoll;
  assert.equal(rollFormulas.at(-1), "2d6 + 1",
    "the default roll is 2d6 + the composed skill modifier");
  assert.equal(defaultTarget.effects.length, 0,
    "the mock roll (total 0) fails the stated difficulty");
  assert.equal(defaultResults[0].activationCheck.total, 0);
  record("the default roller composes the sheet skill modifier (ability + class + effects)");

  // (g) A spell without a stated check NEVER rolls — even when the roller
  // would explode if called.
  const sneakSpell = SPELL("sneak-probe", "Sneak", { duration: "3 rounds" });
  await createCastEffects({
    spell: sneakSpell, caster,
    targetResults: [{ target: okTarget, resisted: false }],
    successValue: 10, successValueSource: "check",
    dialogs: { rollActivationCheck: async () => { throw new Error("must never roll"); } }
  });
  assert.equal(okTarget.effects.length, 2,
    "the no-check spell applied its effect (the earlier one plus this)");
  assert.deepEqual(okTarget.effects.at(-1).system.concealment, { blocks: ["magical", "mechanical"] },
    "Sneak's reviewed concealment is untouched by the check machinery");
  record("a spell whose binding states no check never rolls one");

  // (h) Nothing eligible → no roll (an all-resisted cast never consults the
  // check), and the registration unregisters cleanly.
  await createCastEffects({
    spell: prismCheckSpell, caster,
    targetResults: [{ target: failTarget, resisted: true }],
    successValue: 10, successValueSource: "check",
    dialogs: { rollActivationCheck: async () => { throw new Error("must never roll"); } }
  });
  assert.equal(failTarget.effects.length, 0);
  unregisterPrismCheck();
  assert.equal(spellActivationCheckFor("Prism Effect"), null,
    "unregistering restores the binding-only resolution (null)");
  record("no eligible target → no roll; unregistering restores the bindings");
}

// ── Phase 9 (Task 10): M19 markers ride the existing flow ────────────────────

{
  // The binding-layer accessor: the reviewed M19 rows carry the structured
  // marker params (kind + persistentMarker + markerAnchor); a row without a
  // marker (Mindread) drives nothing.
  assert.deepEqual(sw25SpellMindMarker("Mind Link"),
    { kind: "communication", markerAnchor: "target" },
    "Mind Link's reviewed marker (1 hour, shared senses + two-way messages)");
  assert.equal(sw25SpellMindMarker("Mindread"), null,
    "Mindread (one question immediately after casting) creates no marker");
  assert.equal(sw25SpellMindMarker("Timed Plain"), null);
  record("sw25SpellMindMarker reads the reviewed M19 bindings");

  // Mind Link: the marker rides the cast's sw25Effect — exactly one, family
  // "Mind Link", the spell's own 1-hour (manual, GM-managed) duration. No
  // interactive step is ever awaited (no question dialog, no prompt).
  const mindLinkSpell = SPELL("mind-link", "Mind Link", { duration: "1 Hour" });
  assert.equal(hasCastPersistentComponent(mindLinkSpell), true,
    "a reviewed M19 marker binding opens the persistent-component gate");
  const linkTarget = targetOf("t-mindlink", "Mind Link Target");
  dialogV2Calls.length = 0;
  await createCastEffects({
    spell: mindLinkSpell, caster,
    targetResults: [{ target: linkTarget, resisted: false }],
    successValue: 10, successValueSource: "check"
  });
  assert.equal(linkTarget.effects.length, 1, "exactly one marker effect");
  assert.equal(linkTarget.effects[0].system.family, "Mind Link",
    "the marker's family is the reviewed spell identity");
  assert.equal(linkTarget.effects[0].system.durationScale, "hours",
    "the marker's duration is the reviewed 1 hour (manual scale)");
  assert.equal(dialogV2Calls.length, 0, "no dialog, no prompt awaited");
  record("Mind Link creates exactly one marker through the existing flow");

  // The card reports the outcome through the ordinary machinery.
  chatCreations.length = 0;
  await postCastCard({
    actor: caster, spell: mindLinkSpell, castingClass: CLASS_STUB, cost: 5, modality: "minor",
    targetResults: [{ target: linkTarget, resisted: false, summary: "Mind Link Target is affected" }]
  });
  let card = chatCreations.at(-1)?.content ?? "";
  assert.ok(card.includes("Mind Link Target is affected"), "the card reports the outcome");
  assert.equal(dialogV2Calls.length, 0, "the card renders no interactive step");
  record("the Mind Link card reports through the ordinary machinery");

  // A resisted target receives no marker (the SV machinery decides).
  const linkResisted = targetOf("t-mindlink-resisted", "Mind Link Resisted");
  await createCastEffects({
    spell: mindLinkSpell, caster,
    targetResults: [{ target: linkResisted, resisted: true }],
    successValue: 10, successValueSource: "check"
  });
  assert.equal(linkResisted.effects.length, 0, "a resisted target receives no marker");
  record("a resisted Mind Link target receives no marker");

  // Mindread: instantaneous — NO effect document at all, whatever the
  // outcome; the cast just completes and the card reports it. Code-free.
  const mindreadSpell = SPELL("mindread", "Mindread", { duration: "Instant" });
  assert.equal(hasCastPersistentComponent(mindreadSpell), false,
    "an instantaneous M19 spell has no persistent component");
  const readTarget = targetOf("t-mindread", "Mindread Target");
  dialogV2Calls.length = 0;
  await createCastEffects({
    spell: mindreadSpell, caster,
    targetResults: [{ target: readTarget, resisted: false }],
    successValue: 10, successValueSource: "check"
  });
  assert.equal(readTarget.effects.length, 0, "NO effect document is created");
  const readResisted = targetOf("t-mindread-resisted", "Mindread Resisted");
  await createCastEffects({
    spell: mindreadSpell, caster,
    targetResults: [{ target: readResisted, resisted: true }],
    successValue: 10, successValueSource: "check"
  });
  assert.equal(readResisted.effects.length, 0, "resisted creates nothing either");
  chatCreations.length = 0;
  await postCastCard({
    actor: caster, spell: mindreadSpell, castingClass: CLASS_STUB, cost: 5, modality: "minor",
    targetResults: [{ target: readTarget, resisted: false, summary: "Mindread Target is affected" }]
  });
  card = chatCreations.at(-1)?.content ?? "";
  assert.ok(card.includes("Mindread Target is affected"), "the card reports the cast outcome");
  assert.equal(dialogV2Calls.length, 0, "no question dialog, no answer transport, no chat Q&A");
  record("Mindread stays code-free: no marker, no dialog, the card reports");
}

console.log(`\n${count} checks passed — timed spell riders route`);
