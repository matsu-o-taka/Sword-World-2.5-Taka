// Sword World 2.5 - cast restriction enforcement suite (Phase 5 enforcement,
// Task 4).
//
// Wires the CAST path of module/effects/restrictions.mjs (Task 2 query
// service) + module/effects/restriction-notices.mjs (Task 3 notices) into
// module/rules/spell-cast.mjs:
//   - `prepareSpellCast` gains the LAST validation step: an active `spellcast`
//     facet (Asleep/Unconscious/Paralyzed through cannotAct, Berserk through
//     cannotCastSpells, or a stored effect payload) blocks the cast AFTER the
//     ordinary class/target/MP checks and BEFORE any cost, roll or dialog,
//     carrying the service entry as `restriction` on the blocked result.
//     Prone never restricts casting, and `bypassRestriction: true` skips ONLY
//     the restriction check (the re-entry path after a confirmed GM override).
//   - The three async entry points (castSpellAsMajor / castSpellAsMinor /
//     castSpellInCombatPreparation) guard their prepared result: report the
//     block (toast + whisper), offer the GM-only override, and on a confirmed
//     override continue as if not blocked — the notice is posted exactly once
//     per enforcement event, before the dialog.
//
// Scope: prepareSpellCast behavior with fake actors (the existing
// spell-cast.test.mjs fake-actor style) plus source scans of the entry-point
// wiring (the ui-integration.test.mjs convention — the notice flow needs a
// live client and is exercised in-world). No attack/feat/movement enforcement
// belongs to this suite (Tasks 5-6).

import assert from "node:assert/strict";

// ── Global Foundry environment mock (before any module import; mirrors
//    scripts/spell-cast.test.mjs — the import graph must evaluate headless) ──

let nextMockId = 1;

class MockRoll {
  constructor(formula) {
    this.formula = formula;
    this.dice = [];
  }
  async evaluate() {
    assert.fail(`restrictions-cast.test.mjs never rolls — unexpected Roll "${this.formula}"`);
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

// A minimal live `game` (settings without a `get` fall back to ENFORCED —
// the T2 read convention). Individual cases delete/reinstall `globalThis.game`
// to drive the setting gate exactly like restrictions-service.test.mjs does.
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

const { readFile } = await import("node:fs/promises");
const spellCastModule = await import("../module/rules/spell-cast.mjs");
const { prepareSpellCast } = spellCastModule;

// ── Fixtures (the spell-cast.test.mjs fake-actor style) ─────────────────────

class MockItemCollection extends Array {
  get(id) { return this.find(item => item.id === id) ?? null; }
}

const CLASS = (id, name, level) => ({ type: "class", id, name, system: { level, category: "B", classType: "Wizard" } });

let nextEffectId = 1;

// A caster stub with the exact surface prepareSpellCast reads: items (class
// resolution), system.mp (cost check) and effects (the restriction query).
// Conditions arrive as sw25Effect stubs with `system.condition`, the same
// shape restrictions-service.test.mjs uses.
function makeCaster({ id, name, conditions = [], items } = {}) {
  return {
    id,
    uuid: `Actor.${id}`,
    name: name ?? id,
    type: "character",
    isOwner: true,
    items: MockItemCollection.from(items ?? [CLASS("cls-sorcerer", "Sorcerer", 5)]),
    effects: conditions.map(([condition, effectName]) => ({
      id: `ef-${nextEffectId++}`,
      name: effectName ?? condition,
      system: { condition }
    })),
    flags: {},
    system: { mp: { value: 20, max: 20 }, combat: {} },
    getFlag(scope, key) { return this.flags[`${scope}:${key}`]; }
  };
}

// Minimal valid spell: assigned to the Sorcerer class, cheap, no special
// damage (so no prerequisite Magic Power roll) and no target prerequisites.
const spell = {
  type: "spell",
  id: "test-spark",
  name: "Test Spark",
  system: {
    className: "Sorcerer",
    specialDamageBands: [],
    mpCost: 3,
    target: "caster",
    duration: "Instant",
    resistance: "cant"
  }
};

const castable = result => {
  assert.equal(result.blocked, false);
  assert.ok(!("restriction" in result), "a non-restriction result carries no restriction entry");
  return result;
};

// ── 1-5. Condition-restricted actors block at prepareSpellCast ──────────────

function assertSpellcastBlock(result, expectedReason) {
  assert.equal(result.blocked, true, "the restricted cast is blocked");
  assert.ok(result.reason.includes(expectedReason), `the blocked reason names the service reason (${expectedReason})`);
  assert.ok(result.restriction, "the blocked result carries the service entry as restriction");
  assert.equal(result.restriction.facet, "spellcast");
  assert.equal(result.restriction.reason, expectedReason);
  assert.ok("sourceId" in result.restriction, "the entry names its source effect (or null)");
  return result.restriction;
}

{
  delete globalThis.game;

  // 1. Asleep: the full cannot-act bundle includes the spellcast facet.
  const sleeper = makeCaster({ id: "sleeper", name: "Sleeper", conditions: [["asleep", "Sleep Cloud"]] });
  const blocked = prepareSpellCast({ actor: sleeper, spell });
  const entry = assertSpellcastBlock(blocked, "Asleep (condition)");
  assert.equal(entry.sourceId, sleeper.effects[0].id, "the sourceId is the effect carrying the condition");
  assert.ok(blocked.reason.includes("Test Spark"), "the reason names the attempted spell");
  assert.equal(prepareSpellCast({ actor: sleeper, spell }).mpSpent, undefined, "no cost field travels on a blocked result");

  // 2. Berserk: cannotCastSpells blocks casting (and ONLY casting — the
  //    attack facet stays Task 5's concern).
  const berserker = makeCaster({ id: "berserker", name: "Berserker", conditions: [["berserk", "Berserk"]] });
  assertSpellcastBlock(prepareSpellCast({ actor: berserker, spell }), "Berserk (condition)");

  // 3. Paralyzed: cannotAct ⇒ spellcast.
  const paralyzed = makeCaster({ id: "paralyzed", name: "Paralyzed", conditions: [["paralyzed", "Paralysis"]] });
  assertSpellcastBlock(prepareSpellCast({ actor: paralyzed, spell }), "Paralyzed (condition)");

  // 5. Unconscious: cannotAct ⇒ spellcast.
  const unconscious = makeCaster({ id: "unconscious", name: "Unconscious", conditions: [["unconscious", "Knockout"]] });
  assertSpellcastBlock(prepareSpellCast({ actor: unconscious, spell }), "Unconscious (condition)");

  console.log("1-5. asleep/berserk/paralyzed/unconscious block the cast with the spellcast entry attached");
}

// ── 4. Prone NEVER blocks casting ────────────────────────────────────────────

{
  delete globalThis.game;
  const prone = makeCaster({ id: "prone-caster", name: "Prone Caster", conditions: [["prone", "Prone"]] });
  const result = castable(prepareSpellCast({ actor: prone, spell }));
  assert.equal(result.cost, 3, "the valid-cast shape is unchanged (cost computed)");
  assert.equal(result.castingClass.id, "cls-sorcerer");
  console.log("4. a prone actor casts normally (no restriction entry, valid-cast shape unchanged)");
}

// ── 6. Non-restriction blocks carry NO restriction entry ────────────────────

{
  delete globalThis.game;
  const unassigned = makeCaster({ id: "unassigned", name: "Unassigned", items: [] });
  const result = prepareSpellCast({ actor: unassigned, spell });
  assert.equal(result.blocked, true, "the ordinary block still blocks");
  assert.ok(result.reason.includes("not assigned to a casting class"), "the ordinary reason is preserved");
  assert.ok(!("restriction" in result), "restriction only attaches on restriction blocks");
  console.log("6. an ordinary block (no casting class) has no restriction field");
}

// ── 7. Setting OFF: no cast is ever restriction-blocked ─────────────────────

{
  // T2 regression convention: `game.settings.get` is invoked as a BOUND
  // method (Foundry's ClientSettings.get asserts `this`).
  const reads = [];
  globalThis.game = {
    settings: {
      get: function (namespace, key) {
        reads.push({ thisArg: this, namespace, key });
        return key === "enforceActionRestrictions" ? false : true;
      }
    }
  };
  const sleeper = makeCaster({ id: "sleeper-off", name: "Sleeper Off", conditions: [["asleep", "Sleep Cloud"]] });
  const result = castable(prepareSpellCast({ actor: sleeper, spell }));
  assert.equal(result.cost, 3, "with enforcement OFF the asleep actor's cast validates normally");
  assert.equal(reads.length, 1, "the setting is read once per prepare");
  assert.strictEqual(reads[0].thisArg, globalThis.game.settings,
    "game.settings.get must be called as a method of game.settings, never detached");
  assert.deepEqual(
    { namespace: reads[0].namespace, key: reads[0].key },
    { namespace: "sw25-taka", key: "enforceActionRestrictions" }
  );
  delete globalThis.game;
  console.log("7. with enforceActionRestrictions OFF the asleep cast passes (bound settings read)");
}

// ── 8. bypassRestriction: the GM-override re-entry skips ONLY the gate ──────

{
  delete globalThis.game;
  const sleeper = makeCaster({ id: "sleeper-bypass", name: "Sleeper Bypass", conditions: [["asleep", "Sleep Cloud"]] });
  assertSpellcastBlock(prepareSpellCast({ actor: sleeper, spell }), "Asleep (condition)");
  const bypassed = castable(prepareSpellCast({ actor: sleeper, spell, bypassRestriction: true }));
  assert.equal(bypassed.cost, 3, "the bypassed cast still validates everything else (MP, class)");
  console.log("8. bypassRestriction: true on an asleep actor returns the normal valid-cast result");
}

// ── 9. Entry-point wiring (source scan, the ui-integration convention) ──────
//
// Item-sheet cast path (verified finding): the item sheet's Cast Spell button
// is bound in activateListeners (module/item/item-sheet.mjs L42,
// [data-action='cast-spell-from-item']) and its handler `_onCastSpell`
// (module/item/item-sheet.mjs L45-61) DELEGATES to the centralized Major
// flow — `await castSpellAsMajor({ actor, spell, ... })` at
// module/item/item-sheet.mjs L60. It funnels through one of the three guarded
// entry points, so it is covered by the Major wiring; `prepareSpellCast` is
// called nowhere outside spell-cast.mjs (grep-verified: only spell-cast.mjs
// L2023/L2197).

{
  const root = new URL("..", import.meta.url).href;
  const read = rel => readFile(new URL(rel, root), "utf8");
  const spellCast = await read("module/rules/spell-cast.mjs");

  // prepareSpellCast queries the service, attaches the entry and honors the
  // bypass flag.
  const prepareStart = spellCast.indexOf("export function prepareSpellCast");
  const prepareEnd = spellCast.indexOf("export async function deductCastMP");
  assert.ok(prepareStart >= 0 && prepareEnd > prepareStart, "prepareSpellCast exists");
  const prepareBlock = spellCast.slice(prepareStart, prepareEnd);
  assert.ok(prepareBlock.includes("sw25ActorRestrictions"), "prepareSpellCast queries the restriction service");
  assert.ok(prepareBlock.includes("bypassRestriction"), "prepareSpellCast accepts the bypass flag");
  assert.ok(prepareBlock.includes(".spellcast"), "prepareSpellCast enforces the spellcast facet");

  // Each of the three entry-point bodies references the report helper, the
  // override helper and the bypass flag, and reports the action as
  // "cast <spell name>".
  const entryPoints = [
    ["export async function castSpellAsMajor", "export async function castSpellAsMinor", "castSpellAsMajor"],
    ["export async function castSpellAsMinor", "export async function castSpellInCombatPreparation", "castSpellAsMinor"],
    ["export async function castSpellInCombatPreparation", "async function castSpellWithoutCheck", "castSpellInCombatPreparation"]
  ];
  for (const [startMarker, endMarker, label] of entryPoints) {
    const start = spellCast.indexOf(startMarker);
    const end = spellCast.indexOf(endMarker);
    assert.ok(start >= 0 && end > start, `${label} exists`);
    const block = spellCast.slice(start, end);
    assert.ok(block.includes("sw25ReportRestrictionBlock"), `${label} reports the restriction block`);
    assert.ok(block.includes("sw25MaybeOverrideForGM"), `${label} offers the GM-only override`);
    assert.ok(block.includes("bypassRestriction"), `${label} continues through the bypass flag after an override`);
    assert.ok(block.includes("`cast ${spell.name}`"), `${label} names the action "cast <spell name>"`);
  }

  // The shared no-check body (Minor ⏩ / Preparation △) honors the flag on
  // its own prepareSpellCast call: the override re-entry never re-blocks.
  const sharedStart = spellCast.indexOf("async function castSpellWithoutCheck");
  const sharedEnd = spellCast.indexOf("function castSpellTargetList");
  assert.ok(sharedStart >= 0 && sharedEnd > sharedStart, "castSpellWithoutCheck exists");
  const sharedBlock = spellCast.slice(sharedStart, sharedEnd);
  assert.ok(sharedBlock.includes("bypassRestriction"), "castSpellWithoutCheck forwards the bypass flag");

  // The item sheet routes its Cast button into the guarded Major flow.
  const itemSheet = await read("module/item/item-sheet.mjs");
  const itemCastStart = itemSheet.indexOf("async _onCastSpell");
  const itemCastEnd = itemSheet.indexOf("}", itemSheet.indexOf("await castSpellAsMajor", itemCastStart));
  assert.ok(itemCastStart >= 0 && itemCastEnd > itemCastStart, "the item sheet has a cast handler");
  const itemBlock = itemSheet.slice(itemCastStart, itemCastEnd);
  assert.ok(itemBlock.includes("castSpellAsMajor"), "the item sheet Cast delegates to the guarded Major entry point");
  assert.ok(!itemSheet.includes("prepareSpellCast"), "the item sheet never calls prepareSpellCast directly");

  console.log("9. entry-point wiring scan: report + override + bypass flag in all three bodies, item sheet funnels through castSpellAsMajor");
}

console.log("restrictions-cast.test.mjs: OK — cast restriction enforcement (prepareSpellCast gate, prone exemption, setting OFF, bypass re-entry, entry-point wiring) assertions passed.");
