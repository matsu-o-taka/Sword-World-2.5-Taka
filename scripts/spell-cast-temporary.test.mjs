// Phase 3b — Resistance: Temporary (CR II p. 128).
//
// A spell with Resistance: Temporary is EFFECTIVE on the target for
// 10 seconds (1 round) WHEN THE RESISTANCE SUCCEEDS; Metamagic/Time cannot
// extend that resisted duration. Routing: temporary resolves through the
// SAME SV-comparison machinery as Neg (CR I pp. 100/168; recorded
// interpretation — CR II p. 128 does not restate the check). A SUCCESSFUL
// resistance never negates the spell: the outcome carries the distinct
// `temporaryResisted` flag (resisted stays false, exactly like the Half
// flags travel on the outcome, CR I p. 170 precedent) and the application is
// clamped to exactly 1 round for that target only. The flag also carries the
// Metamagic/Time guard (`timeExtensionImmune`) stored on the effect; no
// metamagic engine exists yet, so enforcement is Phase 11's (M29).

import assert from "node:assert/strict";

// ── Global Foundry environment mock (before any module import) ─────────────
// Same shape as spell-cast-timed-riders.test.mjs; the Roll mock is SCRIPTABLE
// so resistance flow tests are deterministic.

const scriptedRolls = [];
const scriptRoll = (a, b, total) => scriptedRolls.push({ a, b, total });

class MockRoll {
  constructor(formula) { this.formula = formula; this.dice = [{ results: [] }]; this._total = 0; }
  async evaluate() {
    const script = scriptedRolls.shift();
    this.dice = script
      ? [{ results: [{ result: script.a, active: true }, { result: script.b, active: true }] }]
      : [{ results: [] }];
    this._total = script ? script.total : 0;
    return this;
  }
  get total() { return this._total; }
  async toMessage() {}
}
globalThis.Roll = MockRoll;
const chatCreations = [];
globalThis.ChatMessage = {
  getSpeaker: ({ actor } = {}) => ({ actor }),
  async create(data) { chatCreations.push(data); return { id: `msg-${chatCreations.length}`, ...data }; }
};
const spellCollection = new Map();
const actorsCollection = [];
globalThis.fromUuid = async uuid => spellCollection.get(uuid)
  ?? actorsCollection.find(a => a.uuid === uuid) ?? null;
globalThis.Hooks = { on() {} };
globalThis.ui = {
  notifications: {
    warn() {},
    info() {},
    error() {}
  }
};
globalThis.foundry = {
  applications: { api: { DialogV2: class MockDialogV2 {
    static async wait() { return null; }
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

// ── Fixtures ────────────────────────────────────────────────────────────────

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
    this.items = system.items ?? [];
  }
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

const monsterOf = (id, name, extra = {}) => {
  const target = new MockActor(id, name, { type: "monster", hp: { value: 20 }, ...extra });
  actorsCollection.push(target);
  return target;
};

import {
  applyInstantXPersistentEffect,
  createCastEffects,
  postCastCard,
  registerSw25SpellEffectChanges,
  resolveCastTargets,
  resolveTargetResistance
} from "../module/rules/spell-cast.mjs";

let count = 0;
const record = label => { count += 1; console.log(`ok ${count} - ${label}`); };

// ── 1. Pure resolver outcomes (CR II p. 128 + CR I pp. 100/168) ─────────────

{
  const R = (a, b, total) => ({ dice: [{ results: [{ result: a, active: true }, { result: b, active: true }] }], total });

  // Failed resistance: the spell takes FULL effect (plain outcome).
  const full = resolveTargetResistance({ type: "temporary", successValue: 15, roll: R(3, 5, 8) });
  assert.equal(full.resisted, false, "a failed Temporary resistance never negates the spell");
  assert.equal(full.temporaryResisted, false, "a failed Temporary resistance keeps the FULL duration");
  assert.equal(full.resistedReason.includes("1 round"), false, "the full-duration outcome carries no clamp note");

  // Ties resist (CR I p. 168): the resistance SUCCEEDS → 1-round clamp.
  const tie = resolveTargetResistance({ type: "temporary", successValue: 12, roll: R(4, 8, 12) });
  assert.equal(tie.resisted, false, "a tied Temporary resistance never negates the spell");
  assert.equal(tie.temporaryResisted, true, "a tie resists (CR I p. 168): the effect applies for 1 round");

  // Strictly higher resistance total: the resistance succeeds → clamp.
  const won = resolveTargetResistance({ type: "temporary", successValue: 12, roll: R(4, 6, 15) });
  assert.equal(won.resisted, false);
  assert.equal(won.temporaryResisted, true, "a won resistance still leaves the spell effective for 1 round");

  // Automatic results (CR I p. 168): double 6 = automatic resistance success,
  // double 1 = automatic resistance failure.
  const auto6 = resolveTargetResistance({ type: "temporary", successValue: 0, roll: R(6, 6, 12) });
  assert.equal(auto6.automaticSuccess, true);
  assert.equal(auto6.resisted, false, "double 6 never negates a Temporary spell");
  assert.equal(auto6.temporaryResisted, true, "double 6 → resistance succeeds → 1-round clamp");
  const auto1 = resolveTargetResistance({ type: "temporary", successValue: 40, roll: R(1, 1, 2) });
  assert.equal(auto1.automaticFailure, true);
  assert.equal(auto1.resisted, false);
  assert.equal(auto1.temporaryResisted, false, "double 1 is an automatic resistance FAILURE: full duration");

  // Monster passive difficulty: same strict comparison (ties resist).
  const passiveHold = resolveTargetResistance({ type: "temporary", successValue: 10, passiveDifficulty: 10 });
  assert.equal(passiveHold.resisted, false);
  assert.equal(passiveHold.temporaryResisted, true, "SV 10 does not exceed passive 10 → 1-round clamp");
  const passiveFail = resolveTargetResistance({ type: "temporary", successValue: 11, passiveDifficulty: 10 });
  assert.equal(passiveFail.resisted, false);
  assert.equal(passiveFail.temporaryResisted, false, "SV 11 exceeds passive 10 → full duration");

  // The conservative no-roll default ("the target resists") converts to the
  // clamp for temporary: the resistance succeeded.
  const noRoll = resolveTargetResistance({ type: "temporary", successValue: 5 });
  assert.equal(noRoll.resisted, false);
  assert.equal(noRoll.temporaryResisted, true, "no roll → resistance succeeds → 1-round clamp");

  // Invariants across EVERY temporary outcome: never resisted, never Half
  // flags, and the pending gate is reconciled away (Phase 3b).
  for (const outcome of [full, tie, won, auto6, auto1, passiveHold, passiveFail, noRoll]) {
    assert.equal(outcome.resisted, false, "Temporary NEVER sets resisted (the effect always applies)");
    assert.equal(outcome.halfDamage, false, "Temporary is not Half: no damage halving");
    assert.equal(outcome.effectsNullified, false, "Temporary is not Half: no effect nullification");
    assert.equal("pending" in outcome, false, "the pending gate is gone (resolved by Phase 3b)");
  }
  record("pure Temporary outcomes: full/clamped/automatics/passive, never resisted, pending gone");
}

// ── 2. resolveCastTargets flow: monster passive + character active + card ──

{
  const tempSpell = SPELL("tmp-flow", "Temp Flow", { duration: "3 minutes (18 rounds)" });

  // Monster passive path: willpower "2 (10)" → passive difficulty 10; SV 10
  // ties → the resistance succeeds → clamp.
  const goblin = monsterOf("mon-tmp", "Goblin", { willpower: "2 (10)" });
  const mResults = await resolveCastTargets({
    caster, spell: tempSpell, resistanceType: "temporary", successValue: 10, targets: [goblin]
  });
  assert.equal(mResults.length, 1);
  assert.equal(mResults[0].resisted, false);
  assert.equal(mResults[0].temporaryResisted, true, "passive monster: tie resists → clamp");
  assert.equal("pending" in mResults[0], false, "cast results carry no pending gate");
  assert.ok(mResults[0].summary.includes("resisted (Temporary)"), "the card names the Temporary clamp");
  assert.ok(mResults[0].summary.includes("10 seconds (1 round)"), "the card states the 1-round effect");
  assert.ok(!mResults[0].summary.includes("no effect"), "never presented as 'the spell has no effect'");

  // Character active path: scripted rolls — double 1 (automatic failure,
  // full effect) then a tie (clamp).
  const charA = new MockActor("char-a", "Adventurer A", { type: "character" });
  const charB = new MockActor("char-b", "Adventurer B", { type: "character" });
  actorsCollection.push(charA, charB);
  scriptRoll(1, 1, 2);   // charA: natural double 1 → automatic resistance failure
  scriptRoll(4, 2, 12);  // charB: total 12 vs SV 12 → tie resists
  const cResults = await resolveCastTargets({
    caster, spell: tempSpell, resistanceType: "temporary", successValue: 12, targets: [charA, charB]
  });
  assert.equal(cResults.length, 2);
  assert.equal(cResults[0].resisted, false);
  assert.equal(cResults[0].temporaryResisted, false, "double 1: the spell takes FULL effect");
  assert.ok(cResults[0].summary.includes("affected"), "the full-effect card reads 'affected'");
  assert.equal(cResults[1].resisted, false);
  assert.equal(cResults[1].temporaryResisted, true, "tie: the resistance succeeds → clamp");
  assert.ok(cResults[1].summary.includes("resisted (Temporary)"));
  assert.ok(cResults[1].summary.includes("10 seconds (1 round)"));
  assert.ok(!cResults[1].summary.includes("no effect"));

  // The RENDERED card (not just the summary string): a clamped line uses the
  // affected class — the effect DOES apply, clamped to 1 round — and never the
  // resisted or pending classes; the three-way text lives in the HTML.
  await postCastCard({
    actor: caster, spell: tempSpell, castingClass: { name: "Sorcerer" }, cost: 5,
    modality: "major",
    check: { natural: 3, magicPower: 7, successValue: 10, automaticSuccess: false, automaticFailure: false },
    targetResults: mResults
  });
  const card = chatCreations.at(-1)?.content ?? "";
  assert.ok(card.includes("sw25-resistance-line sw25-resistance-affected"), "a clamped line renders with the affected class");
  assert.ok(card.includes("resisted (Temporary)"), "the card HTML carries the three-way distinction");
  assert.ok(card.includes("10 seconds (1 round)"));
  assert.equal(card.includes("sw25-resistance-pending"), false, "no pending class survives in the card");
  assert.equal(card.includes("sw25-resistance-resisted"), false, "a clamped line is never rendered as fully resisted");
  record("cast flow: monster passive + character active Temporary outcomes and card text");
}

// ── 3. The 1-round clamp in combat (per-target override, base untouched) ───

{
  setCombat();
  const clampSpell = SPELL("tmp-clamp", "Temp Clamp", { duration: "3 minutes (18 rounds)" });
  const unregister = registerSw25SpellEffectChanges("Temp Clamp", [{ key: "combat.evasion", type: "add", value: -2 }]);
  const affected = monsterOf("t-aff", "Affected");
  const clamped = monsterOf("t-clamp", "Clamped");
  const excluded = monsterOf("t-excl", "Excluded");
  const resisted = monsterOf("t-res", "Resisted");
  await createCastEffects({
    spell: clampSpell, caster,
    targetResults: [
      { target: affected, resisted: false, temporaryResisted: false },
      { target: clamped, resisted: false, temporaryResisted: true },
      { target: excluded, excluded: true, resisted: false, temporaryResisted: false },
      { target: resisted, resisted: true, temporaryResisted: false }
    ],
    successValue: 12,
    successValueSource: "check"
  });

  // The affected target keeps the spell's BASE duration.
  assert.equal(affected.effects.length, 1, "the affected target receives the persistent component");
  const sysA = affected.effects[0].system;
  assert.equal(sysA.durationScale, "rounds");
  assert.equal(sysA.initialDuration, 18, "base duration untouched for the affected target");
  assert.equal(sysA.remainingDuration, 18);
  assert.equal(sysA.timeExtensionImmune, false, "no Metamagic/Time guard without a Temporary clamp");

  // The temporary-resisted target receives the effect clamped to 1 round.
  assert.equal(clamped.effects.length, 1, "a temporary-resisted target STILL receives the effect (CR II p. 128)");
  const sysB = clamped.effects[0].system;
  assert.equal(sysB.durationScale, "rounds");
  assert.equal(sysB.initialDuration, 1, "the clamp sets exactly 1 round");
  assert.equal(sysB.remainingDuration, 1);
  assert.ok(sysB.durationAnchor && sysB.durationAnchor.combatantId === "cmbt-caster", "the clamp rides the caster anchor in combat");
  assert.equal(sysB.timeExtensionImmune, true, "the Metamagic/Time guard is stored and readable");
  assert.equal(sysB.successValue, 12, "the authentic SV is transmitted with the clamp");
  assert.equal(sysB.castId, sysA.castId, "one castId is shared by the whole cast (clamp included)");

  // Excluded and truly resisted targets receive nothing.
  assert.equal(excluded.effects.length, 0, "an excluded target receives nothing");
  assert.equal(resisted.effects.length, 0, "a resisted (neg-semantics) target receives nothing");
  unregister();
  record("combat clamp: affected 18 rounds / temporary-resisted 1 round + guard, same castId");
}

// ── 4. The clamp out of combat: authored 10-second identity, manual scale ──

{
  clearCombat();
  const clampSpell = SPELL("tmp-oc", "Temp OOC", { duration: "3 minutes (18 rounds)" });
  const unregister = registerSw25SpellEffectChanges("Temp OOC", [{ key: "combat.evasion", type: "add", value: -2 }]);
  const affected = monsterOf("o-aff", "OOC Affected");
  const clamped = monsterOf("o-clamp", "OOC Clamped");
  await applyInstantXPersistentEffect(clamped, {
    spellUuid: clampSpell.uuid,
    casterUuid: caster.uuid,
    successValue: 10,
    castId: "cast-ooc-1",
    durationOverride: { durationScale: "rounds", initialDuration: 1, remainingDuration: 1 },
    timeExtensionImmune: true
  });
  const sysB = clamped.effects[0].system;
  assert.equal(sysB.durationScale, "other", "out of combat the clamp is a manual scale");
  assert.equal(sysB.initialDuration, null, "no counters are invented out of combat");
  assert.equal(sysB.remainingDuration, null);
  assert.deepEqual(sysB.sourceDuration, { unit: "seconds", amount: 10 }, "the authored 10-second identity travels for the combat-entry flow");
  assert.equal(sysB.durationAnchor, null, "no anchor is fabricated out of combat");
  assert.equal(sysB.timeExtensionImmune, true);

  // The same cast's affected target keeps the base out-of-combat fallback.
  await createCastEffects({
    spell: clampSpell, caster,
    targetResults: [{ target: affected, resisted: false, temporaryResisted: false }],
    successValue: 10
  });
  const sysA = affected.effects[0].system;
  assert.equal(sysA.durationScale, "minutes", "the base out-of-combat fallback is untouched");
  assert.equal(sysA.initialDuration, 3, "authored minutes survive for the affected target");
  assert.equal(sysA.timeExtensionImmune, false);
  unregister();
  record("out-of-combat clamp: manual seconds identity + guard; base fallback untouched");
}

// ── 5. Instant/X temporary spell: same clamp, return contract unchanged ────

{
  setCombat();
  const ixSpell = SPELL("ix-tmp", "IX Temp", { duration: "Instant/3 minutes (18 rounds)" });
  const affected = monsterOf("i-aff", "IX Affected");
  const clamped = monsterOf("i-clamp", "IX Clamped");
  const result = await createCastEffects({
    spell: ixSpell, caster,
    targetResults: [
      { target: affected, resisted: false, temporaryResisted: false },
      { target: clamped, resisted: false, temporaryResisted: true }
    ],
    successValue: 14
  });
  assert.equal(Array.isArray(result), true, "the Instant/X return contract is unchanged");
  assert.equal(affected.effects.length, 1);
  assert.equal(affected.effects[0].system.initialDuration, 18, "base rounds for the affected target");
  assert.equal(clamped.effects.length, 1);
  const sysB = clamped.effects[0].system;
  assert.equal(sysB.initialDuration, 1, "the Instant/X persistent part clamps to 1 round too");
  assert.equal(sysB.remainingDuration, 1);
  assert.equal(sysB.timeExtensionImmune, true);
  record("Instant/X temporary spell: clamp + guard, immediate-components contract unchanged");
}

console.log(`spell-cast-temporary: ${count} checks passed`);
