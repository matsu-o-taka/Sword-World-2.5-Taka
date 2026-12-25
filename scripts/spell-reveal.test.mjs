// Sword World 2.5 - M18 per-binding reveal publication (Phase 9, Task 9).
//
// A reviewed M18 binding's `reveal` params state WHAT its text says the spell
// reveals. The cast card publishes that subject as labelled game
// information: an effects-revealing spell (Analyze Enchantment — CR II p. 129)
// lists the target's ACTIVE persistent effects exactly as the Effects tab
// lists them for the viewing user (gmOnly hidden from players); every other
// reviewed subject publishes its own reviewed text; zero findings produce
// the one explicit line; non-M18 spells render no section at all.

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
// The viewing user decides the gmOnly visibility exactly like the Effects
// tab does; the tests flip this flag.
let viewerIsGM = true;
globalThis.game = {
  get user() { return { isGM: viewerIsGM, id: "gm-user", get targets() { return []; } }; },
  actors: actorsCollection,
  items: { get: uuid => spellCollection.get(uuid) ?? null },
  users: { get activeGM() { return { id: "gm-user" }; } },
  socket: { async emit() {}, on() {} },
  get combat() { return null; },
  combats: { get: () => null }
};

// ── Fixtures ───────────────────────────────────────────────────────────────

const CLASS_STUB = { type: "class", id: "cls-reveal", name: "Sorcerer", system: { level: 5, category: "B", classType: "Wizard" } };

const SPELL = (id, name, system) => {
  const spell = { type: "spell", id, name, system: { className: "Sorcerer", ...system } };
  spell.uuid = `Actor.caster.Item.${id}`;
  spellCollection.set(spell.uuid, spell);
  return spell;
};

const caster = { id: "caster", uuid: "Actor.caster", name: "Caster", type: "character", items: [], effects: [], system: {} };

// A sw25Effect stub exactly as prepareSw25EffectRows lists them: only ACTIVE
// persistent effects carry `active: true`; suppressed ones read false.
const effectStub = (id, name, { successValue = null, gmOnly = false, active = true, duration = {} } = {}) => ({
  id,
  type: "sw25Effect",
  name,
  active,
  disabled: active === false,
  system: {
    family: name, rank: 0, schemaVersion: 1,
    successValue,
    changes: [], rules: [], condition: null, durationAnchor: null,
    ...(gmOnly ? { gmOnly: true } : {}),
    ...duration
  }
});

const targetOf = (name, effects = []) => ({ id: `t-${name}`, uuid: `Actor.t-${name}`, name, type: "monster", effects });

import { buildSw25RevealLines, sw25SpellReveal } from "../module/rules/spell-reveal.mjs";
import { postCastCard } from "../module/rules/spell-cast.mjs";

let count = 0;
const record = label => { count += 1; console.log(`ok ${count} - ${label}`); };

// ── 1. The binding-layer accessor reads the reviewed M18 rows ──────────────

const analyzeReveal = sw25SpellReveal("Analyze Enchantment");
assert.ok(analyzeReveal, "the reviewed effects-revealing binding drives");
assert.equal(analyzeReveal.subject, "effects",
  "Analyze Enchantment's text reveals the spells affecting the target (CR II p. 129)");
assert.ok(analyzeReveal.text.includes("name, remaining duration and Magic Power"),
  "the reviewed text is carried verbatim");
assert.equal(sw25SpellReveal("Detect Enemy")?.subject, "text",
  "a different-subject exemplar publishes its own reviewed text");
assert.equal(sw25SpellReveal("Detect Enemy")?.text.includes("direction of any hostile characters"), true);
assert.equal(sw25SpellReveal("Timed Plain"), null, "a spell without an M18 binding drives nothing");
assert.equal(sw25SpellReveal("Chaff Grenade"), null, "an unreviewed M18 row never drives");
record("sw25SpellReveal reads the reviewed M18 bindings (rule-validated only)");

// ── 2. buildSw25RevealLines: the effects subject lists ACTIVE effects ──────

const listed = effectStub("e1", "Protection", {
  successValue: 10,
  duration: { durationScale: "minutes", initialDuration: 3, remainingDuration: 2 }
});
const listedNoSv = effectStub("e2", "Ward", { duration: { durationScale: "permanent" } });
const suppressed = effectStub("e3", "Dormant", { active: false });
const gmHidden = effectStub("e4", "GM Secret", { gmOnly: true, duration: { durationScale: "permanent" } });
const foreignType = { id: "e5", type: "base", name: "Not Ours", system: {} };
const richTarget = targetOf("Rich", [listed, listedNoSv, suppressed, gmHidden, foreignType]);

// Player view: gmOnly hidden exactly as the Effects tab hides it.
viewerIsGM = false;
const playerLines = buildSw25RevealLines(richTarget, analyzeReveal);
assert.deepEqual(playerLines, [
  "Protection — Remaining 2 minutes of 3 minutes, Success Value 10",
  "Ward — Permanent"
], "only ACTIVE persistent effects, with their game labels");
record("buildSw25RevealLines lists active effects with game labels (gmOnly hidden from players)");

// GM view: the same machinery, the tab's GM visibility.
viewerIsGM = true;
const gmLines = buildSw25RevealLines(richTarget, analyzeReveal);
assert.deepEqual(gmLines, [
  "Protection — Remaining 2 minutes of 3 minutes, Success Value 10",
  "Ward — Permanent",
  "GM Secret — Permanent"
], "the GM view keeps the tab's includeGmOnly behavior");
record("the GM viewer sees gmOnly effects exactly as the Effects tab shows them");

// Zero findings: the one explicit line.
viewerIsGM = false;
const emptyTarget = targetOf("Empty", []);
assert.deepEqual(buildSw25RevealLines(emptyTarget, analyzeReveal),
  ["Nothing to reveal."], "zero findings produce the explicit line");
// A real Actor's `effects` is a Foundry Collection — iterable but NOT an
// array (live finding 2026-12-25: a real actor carrying an active effect
// published "Nothing to reveal." because prepareSw25EffectRows only accepts
// arrays). The reveal must convert any iterable effects holder.
{
  const collectionTarget = {
    name: "Collection Holder",
    effects: { *[Symbol.iterator]() { yield listed; } }
  };
  assert.deepEqual(buildSw25RevealLines(collectionTarget, analyzeReveal),
    ["Protection — Remaining 2 minutes of 3 minutes, Success Value 10"],
    "an iterable (non-array) effects holder lists its active effects");
}
// A non-array effects holder degrades to the explicit line, never a throw.
assert.deepEqual(buildSw25RevealLines({ name: "Broken", effects: null }, analyzeReveal),
  ["Nothing to reveal."]);
// A missing target is zero findings (the explicit line), never a throw.
assert.deepEqual(buildSw25RevealLines(null, analyzeReveal), ["Nothing to reveal."]);
record("zero findings → the explicit line; invalid inputs degrade safely");

// ── 3. The text subject publishes its own reviewed text ────────────────────

const textReveal = sw25SpellReveal("Detect Enemy");
const textLines = buildSw25RevealLines(emptyTarget, textReveal);
assert.deepEqual(textLines, [textReveal.text],
  "a text-subject spell publishes its reviewed text (no fabricated findings)");
assert.equal(textLines.some(line => line.includes("Nothing to reveal")), false,
  "the explicit zero-findings line belongs to the effects subject only");
record("a different-subject spell publishes its reviewed text");

// ── 4. The cast card renders the labelled reveal section ───────────────────

const analyzeSpell = SPELL("analyze-enchantment", "Analyze Enchantment", { duration: "1 minute" });
const detectSpell = SPELL("detect-enemy", "Detect Enemy", { duration: "2 minutes (12 rounds)" });
const plainSpell = SPELL("reveal-plain", "Reveal Plain", { duration: "3 rounds" });
const cardTarget = targetOf("Card Target", [listed]);

// The reviewed effects-revealing exemplar: the section carries the lines.
chatCreations.length = 0;
await postCastCard({
  actor: caster, spell: analyzeSpell, castingClass: CLASS_STUB, cost: 5, modality: "minor",
  targetResults: [{ target: cardTarget, resisted: false, summary: "Card Target is affected" }]
});
let card = chatCreations.at(-1)?.content ?? "";
assert.ok(card.includes("sw25-spell-reveal-section"), "the card carries the labelled reveal section");
assert.ok(card.includes("Card Target"), "the section names the revealed target");
assert.ok(card.includes("Protection — Remaining 2 minutes of 3 minutes, Success Value 10"),
  "the section publishes the effect's game labels");
record("a reviewed M18 spell's card renders the labelled reveal section");

// A resisted target receives no reveal (the spell took no hold on it).
chatCreations.length = 0;
await postCastCard({
  actor: caster, spell: analyzeSpell, castingClass: CLASS_STUB, cost: 5, modality: "minor",
  targetResults: [{ target: cardTarget, resisted: true, summary: "Card Target resisted" }]
});
card = chatCreations.at(-1)?.content ?? "";
assert.ok(!card.includes("sw25-spell-reveal-section"),
  "a resisted target is never listed as revealed");
record("a resisted target publishes no reveal section");

// The zero-findings case still informs, with the explicit line.
chatCreations.length = 0;
await postCastCard({
  actor: caster, spell: analyzeSpell, castingClass: CLASS_STUB, cost: 5, modality: "minor",
  targetResults: [{ target: emptyTarget, resisted: false, summary: "Empty is affected" }]
});
card = chatCreations.at(-1)?.content ?? "";
assert.ok(card.includes("Nothing to reveal."), "the card publishes the explicit zero-findings line");
record("the card's zero-findings case shows the explicit line");

// A different-subject exemplar publishes its reviewed text.
chatCreations.length = 0;
await postCastCard({
  actor: caster, spell: detectSpell, castingClass: CLASS_STUB, cost: 5, modality: "minor",
  targetResults: []
});
card = chatCreations.at(-1)?.content ?? "";
assert.ok(card.includes("sw25-spell-reveal-section"), "the text-subject section renders");
assert.ok(card.includes("direction of any hostile characters"),
  "the text-subject card publishes the reviewed prose");
record("a different-subject spell publishes its subject on the card");

// Non-M18 spells render no section at all.
chatCreations.length = 0;
await postCastCard({
  actor: caster, spell: plainSpell, castingClass: CLASS_STUB, cost: 5, modality: "minor",
  targetResults: [{ target: cardTarget, resisted: false, summary: "Card Target is affected" }]
});
card = chatCreations.at(-1)?.content ?? "";
assert.ok(!card.includes("sw25-spell-reveal-section"), "a non-M18 spell renders no reveal section");
record("non-M18 spells show nothing");

console.log(`\n${count} checks passed — spell reveal publication route`);
