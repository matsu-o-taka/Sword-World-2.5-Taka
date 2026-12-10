// Sword World 2.5 - natural 2d6 result detection tests
//
// The three mechanics that read natural dice results must stay distinct and
// must never be derived from a modified total:
//   1. Attack rolls: natural double 1 = fumble (automatic miss); natural
//      double 6 = automatic critical that beats Evasion regardless of totals.
//   2. Spellcasting: natural double 1 = automatic spell failure; natural
//      double 6 = +5 to the Spellcasting Value.
//   3. Power Table damage (weapons AND spells): the item's own critical
//      threshold against the natural roll grants an additional damage roll;
//      this comparison belongs to damage resolution only.
//
// These tests exist so the attack double 6, the Spellcasting double 6 and the
// Power Table critical can never be confused again.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  isCriticalFailure,
  isNaturalDouble,
  isPowerTableCritical,
  naturalDiceTotal,
  registerAutomaticFailure,
  rollDiceResults
} from "../module/rules/critical-failure.mjs";
import { attackCardHtml, resolveAttackHit } from "../module/combat/attack-resolution.mjs";
import { rollNaturalPower, rollSpellPowerTableDamage, spellDamageMagicPower } from "../module/rules/spell-damage.mjs";

// ---------------------------------------------------------------------------
// Foundry mocks
// ---------------------------------------------------------------------------

let rollQueue = [];
const chatCreations = [];

class MockRoll {
  constructor(formula) {
    this.formula = formula;
    this.dice = [];
  }

  async evaluate() {
    const script = rollQueue.shift();
    assert.ok(script, `No scripted roll for "${this.formula}"`);
    this.dice = [{ results: script.map(value => ({ result: value, active: true })) }];
    this._total = script.reduce((sum, value) => sum + value, 0);
    return this;
  }

  get total() { return this._total; }

  async toMessage(message) { MockRoll.messages.push(message); }
}
MockRoll.messages = [];

globalThis.Roll = MockRoll;
globalThis.ChatMessage = {
  getSpeaker({ actor } = {}) { return { actor }; },
  async create(data) {
    chatCreations.push(data);
    return { id: `create-${chatCreations.length}` };
  }
};
globalThis.foundry = {
  utils: {
    escapeHTML(value) {
      return String(value ?? "")
        .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
    },
    randomID() { return `r${Math.random().toString(36).slice(2, 12)}`; }
  }
};
globalThis.game = { combat:null };

// A plain roll object for the pure detection utilities. `total` may differ
// from the natural dice sum to prove detection ignores modified totals.
const mockRoll = (dice, total = dice.reduce((sum, value) => sum + value, 0)) => ({
  dice: [{ results: dice.map(value => ({ result: value, active: true })) }],
  total
});

const characterActor = (extraSystem = {}) => ({
  id: "hero",
  name: "Hero",
  type: "character",
  uuid: "Actor.hero",
  system: { abilityBases: { mind: 6 }, abilityAdjustments: {}, ...extraSystem },
  updates: [],
  async update(data) { this.updates.push(data); },
  sheet: { render() {} },
  getFlag() { return undefined; },
  isToken: false
});

const spellItem = {
  id: "spl-1",
  name: "Storm Lance",
  type: "spell",
  uuid: "Item.spl-1",
  system: { powerTable: { 7: 9, 12: 20 }, critical: 10 }
};
const castingClass = { id: "cls-1", name: "Sorcerer", system: { level: 3 } };

// ---------------------------------------------------------------------------
// 1. Natural extraction: dice only, never the modified total
// ---------------------------------------------------------------------------

console.log("=== Natural extraction ===");
assert.equal(naturalDiceTotal(mockRoll([3, 4])), 7);
assert.equal(naturalDiceTotal(mockRoll([3, 4], 12)), 7, "Modified total 12 does not change the natural sum");
assert.equal(rollDiceResults(mockRoll([6, 6])).length, 2);
// Inactive (dropped/discarded) dice never count toward natural detection.
assert.deepEqual(
  rollDiceResults({ dice: [{ results: [{ result: 6, active: true }, { result: 6, active: true }, { result: 1, active: false }] }] }),
  [6, 6],
  "Inactive dice are excluded from natural detection"
);

// ---------------------------------------------------------------------------
// 2. Fumble (double 1): detected from naturals even with a high total
// ---------------------------------------------------------------------------

console.log("=== Fumble detection ===");
assert.equal(isCriticalFailure(mockRoll([1, 1])), true);
assert.equal(isCriticalFailure(mockRoll([1, 1], 13)), true, "Double 1 is a fumble even with modified total 13");
assert.equal(isCriticalFailure(mockRoll([2, 2])), false, "A low modified total is not a fumble");
assert.equal(isCriticalFailure(mockRoll([1, 2])), false);
assert.equal(isNaturalDouble(mockRoll([1, 1]), 1), true, "isCriticalFailure and isNaturalDouble(roll, 1) agree");

// ---------------------------------------------------------------------------
// 3. Attack double 6: automatic critical, distinct from Power Table threshold
// ---------------------------------------------------------------------------

console.log("=== Attack automatic critical (double 6) ===");
// Card level: natural 12 beats Evasion regardless of the totals.
const autoCritCard = attackCardHtml({
  attackerTitle: "Longsword", attackerName: "Hero", attackStatLabel: "Accuracy",
  attackOrigin: "2d6", attackNatural: 12, attackParts: [],
  attackTotal: 12, attackCriticalFailure: false,
  defenderName: "Monster", defenseStatLabel: "Evasion", defenseOrigin: "fixed (22)",
  defenseNatural: null, defenseParts: [], defenseTotal: 22,
  defenseCriticalFailure: false, attackerCritFailNote: ""
});
assert.ok(autoCritCard.includes("sw25-attack-critical"), "Natural double 6 shows the CRITICAL badge despite total 12 vs 22");

// Natural 11 (not a double 6) is never an attack critical — the weapon's
// Power Table threshold (10) must not leak into the attack roll.
const natural11Card = attackCardHtml({
  attackerTitle: "Keen Sword", attackerName: "Hero", attackStatLabel: "Accuracy",
  attackOrigin: "2d6 + 20", attackNatural: 11, attackParts: [],
  attackTotal: 31, attackCriticalFailure: false,
  defenderName: "Monster", defenseStatLabel: "Evasion", defenseOrigin: "fixed (22)",
  defenseNatural: null, defenseParts: [], defenseTotal: 22,
  defenseCriticalFailure: false, attackerCritFailNote: ""
});
assert.ok(natural11Card.includes("sw25-attack-hit"), "Natural 11 that exceeds Evasion is a normal HIT");
assert.ok(!natural11Card.includes("sw25-attack-critical"), "Weapon critical threshold 10 does not create an attack critical");
assert.equal(isNaturalDouble(mockRoll([6, 5], 11), 6), false);
assert.equal(isNaturalDouble(mockRoll([6, 6]), 6), true);

// ---------------------------------------------------------------------------
// 4. Spellcasting double 6: +5 SV from naturals, never from the total
// ---------------------------------------------------------------------------

console.log("=== Spellcasting double 6 (+5 SV) ===");
// A +2 modifier reaching total 12 WITHOUT double 6 grants no +5.
assert.equal(isNaturalDouble(mockRoll([5, 5], 12), 6), false, "Modified total 12 is not a Spellcasting double 6");
assert.equal(isNaturalDouble(mockRoll([6, 6], 12), 6), true, "Natural double 6 grants the +5 SV");
// The Spellcasting double 6 and the attack double 6 are the same natural
// detection (isNaturalDouble) with DIFFERENT consequences: +5 SV on the
// Spellcasting Value versus an automatic critical on attack rolls.

// ---------------------------------------------------------------------------
// 5. Power Table critical: item threshold vs natural roll (damage only)
// ---------------------------------------------------------------------------

console.log("=== Power Table critical threshold ===");
assert.equal(isPowerTableCritical(mockRoll([5, 5], 10), 10), true, "Natural 10 meets threshold 10");
assert.equal(isPowerTableCritical(mockRoll([6, 6], 12), 12), true, "Natural 12 meets threshold 12");
assert.equal(isPowerTableCritical(mockRoll([4, 5], 11), 10), false, "Modified total 11 with natural 9 does NOT crit");
assert.equal(isPowerTableCritical(mockRoll([4, 5]), 10), false, "Natural 9 below threshold 10 does not crit");
assert.equal(isPowerTableCritical(mockRoll([6, 6]), 13), false, "Threshold 13 can never trigger");
assert.equal(isPowerTableCritical(mockRoll([5, 5]), 0), false, "Threshold 0 means no critical");
assert.equal(isPowerTableCritical(mockRoll([5, 5]), undefined), false, "Missing threshold means no critical");

// ---------------------------------------------------------------------------
// 6. Effective Magic Power: one shared source for cards and rolls
// ---------------------------------------------------------------------------

console.log("=== Effective Magic Power ===");
assert.equal(spellDamageMagicPower(characterActor(), castingClass), 4, "Class level 3 + Intelligence bonus 1 (mind 6) + ledger 0");
assert.equal(spellDamageMagicPower(null, null), 0, "Missing actor and class yield 0");

// ---------------------------------------------------------------------------
// 7. Spell Power Table roll: fumble, crit loop and SV preservation
// ---------------------------------------------------------------------------

console.log("=== Spell Power Table roll (shared weapon mechanism) ===");

// 7a. Power Table critical (damage rule) from naturals. Without a casting
//     Success Value supplied by the caller, NO SV is derived from the damage
//     roll: the provisional derivation is gone (DEC-6 — the SV is the result
//     of the casting roll, transported by the cast flow only).
rollQueue = [[6, 6], [4, 5]];
const critResult = await rollSpellPowerTableDamage({ actor: characterActor(), spell: spellItem, castingClass });
assert.equal(critResult.criticalFailure, false);
assert.equal(critResult.diceTotal, 12);
assert.equal(critResult.tableValue, 20);
assert.equal(critResult.magicPower, 4, "Magic Power = class 3 + Int 1 + ledger 0");
assert.equal(critResult.total, 24, "Total = table 20 + Magic Power 4");
assert.equal(critResult.spellSuccessValue, null, "No casting SV supplied → no SV is derived or fabricated");
assert.equal(critResult.critical, true, "Spell critical 10 triggered by natural 12");
const critCard = chatCreations[chatCreations.length - 1].content;
assert.ok(critCard.includes("Critical continuation"), "Card explains each critical continuation");
assert.ok(critCard.includes("Accumulated table damage"), "expanded breakdown distinguishes accumulated table damage");
assert.ok(critCard.includes("sw25-damage-result-value"), "card gives the final Damage value visual priority");
assert.ok(critCard.includes("Power Table"), "card shows each pure roll and its Power Table result");
assert.ok(critCard.includes("CRITICAL DAMAGE"), "critical damage is clearly badged");
assert.ok(!critCard.includes("Roll Damage Again"), "Critical continuation is automatic");
assert.ok(critCard.includes("Apply Magical Damage"), "targetless spell damage still provides application controls");
assert.ok(!critCard.includes('data-actor-id="'), "targetless spell damage carries no arbitrary target");
assert.ok(!critCard.includes("data-success-value"), "No SV attribute without an authentic casting SV");

// 7b. Additional roll: accumulated table damage grows, the AUTHENTIC SV is
//     preserved (it belongs to the casting roll, supplied by the cast flow
//     through data-success-value, never re-derived from the damage roll).
rollQueue = [[6, 6], [6, 6], [4, 5]];
const extraResult = await rollSpellPowerTableDamage({
  actor: characterActor(), spell: spellItem, castingClass, successValue: 21
});
assert.equal(extraResult.tableValue, 20);
assert.equal(extraResult.chain.length, 3, "Two consecutive criticals automatically continue until a noncritical result");
assert.equal(extraResult.total, 44, "Total = two critical table results + final table result + Magic Power");
assert.equal(extraResult.spellSuccessValue, 21, "The caller-supplied casting SV is preserved across the additional roll");
assert.equal(extraResult.critical, true, "Natural 12 meets the critical threshold 10 again");
const extraCard = chatCreations[chatCreations.length - 1].content;
assert.ok(extraCard.includes("Magic Power"), "expanded spell breakdown includes Magic Power");
assert.ok(!extraCard.includes("<p><strong>Magic Power:"), "Magic Power is not duplicated as a standalone line");
assert.ok(!extraCard.includes("Roll Damage Again"), "The full chain needs no further button clicks");

// 7b2. Chat-card attribution (spec 2026-11-27): an active sw25Effect feeding
//      combat.magicPower splits the card's Magic Power row into the base
//      (class level + Intelligence bonus) and an attributed "Effects" row;
//      the Final damage still counts the effect exactly once.
rollQueue = [[3, 4]]; // natural 7 -> table 9
const boostedActor = characterActor({
  sw25EffectMods: {
    abilities: {}, resistances: {}, resources: {}, skills: {},
    combat: { accuracy: 0, evasion: 0, defense: 0, magicalDefense: 0, initiative: 0, magicPower: 2, additionalDamage: 0 }
  }
});
boostedActor.effects = [{
  id: "e9", type: "sw25Effect", name: "Channel", disabled: false,
  system: { changes: [{ key: "combat.magicPower", type: "add", value: 2 }] }
}];
const boostedResult = await rollSpellPowerTableDamage({ actor: boostedActor, spell: spellItem, castingClass });
assert.equal(boostedResult.magicPower, 6, "effective Magic Power = base 4 (class 3 + Int 1) + effect 2");
assert.equal(boostedResult.total, 15, "total = table 9 + effective Magic Power 6");
const boostedCard = chatCreations[chatCreations.length - 1].content;
assert.ok(boostedCard.includes("Magic Power:</strong> +4"), `the Magic Power row shows the base only:\n${boostedCard.match(/sw25-roll-breakdown[\s\S]*?<\/ul>/)?.[0]}`);
assert.ok(boostedCard.includes("Effects:</strong> +2 (Channel)"), "the ledger part appears as an attributed Effects row");
assert.ok(boostedCard.includes("Final damage:</strong> 15"), "Final damage counts the effect exactly once");
// Control: without an active effect there is no Effects row (no noise).
rollQueue = [[3, 4]];
await rollSpellPowerTableDamage({ actor: characterActor(), spell: spellItem, castingClass });
const plainCard = chatCreations[chatCreations.length - 1].content;
assert.ok(plainCard.includes("Magic Power:</strong> +4"), "base Magic Power row unchanged without effects");
assert.ok(!plainCard.includes("Effects:"), "no Effects row when no effect contributes");

// Missing local table entries still resolve to zero for spell damage; a
// custom table remains valid without a system.power field.
rollQueue = [[4, 5]];
const customSpell = { ...spellItem, system: { powerTable: { "7": 9 }, critical: 10 } };
assert.equal(Object.hasOwn(customSpell.system, "power"), false);
const missingSpellRow = await rollSpellPowerTableDamage({ actor: characterActor(), spell: customSpell, castingClass });
assert.equal(missingSpellRow.diceTotal, 9);
assert.equal(missingSpellRow.tableValue, 0);
assert.equal(missingSpellRow.total, 4, "missing Power Table result does not change the existing Magic Power formula");

// Natural Power uses the same local-table resolver and keeps its nonnegative
// MP clamp, independently of system.power.
rollQueue = [[3, 4]];
const naturalPowerSpell = { name: "Natural Power", system: { powerTable: { "7": 5 } } };
assert.equal(Object.hasOwn(naturalPowerSpell.system, "power"), false);
assert.equal(await rollNaturalPower({ actor: characterActor(), spell: naturalPowerSpell }), 5);
assert.ok(MockRoll.messages.at(-1).flavor.includes("7 → 5 MP"));

// 7c. Fumble on the Power Table roll: no damage; the counter is NOT written
//     automatically — the card offers the registration button and the
//     player confirms via registerAutomaticFailure.
rollQueue = [[1, 1]];
const fumbleActor = characterActor();
const fumbleResult = await rollSpellPowerTableDamage({ actor: fumbleActor, spell: spellItem, castingClass });
assert.equal(fumbleResult.criticalFailure, true, "Natural double 1 on the Power Table roll is a fumble");
assert.equal(fumbleResult.total, 0, "A fumbled Power Table roll deals no damage");
assert.equal(fumbleActor.updates.length, 0, "Detection never writes the Automatic Failure counter by itself");
const fumbleFlavor = MockRoll.messages[MockRoll.messages.length - 1].flavor;
assert.ok(fumbleFlavor.includes("CRITICAL FAILURE"));
assert.ok(fumbleFlavor.includes("register-automatic-failure"), "Card offers the player the Automatic Failure registration button");
assert.ok(fumbleFlavor.includes(`data-actor-id="${fumbleActor.id}"`), "Registration button targets the rolling character");
const registered = await registerAutomaticFailure(fumbleActor);
assert.equal(registered, true, "registerAutomaticFailure persists the counter on a character");
assert.equal(fumbleActor.updates.length, 1, "Only the player-confirmed registration writes the counter");
assert.equal(fumbleActor.updates[0]["system.automaticFailureCount"], 1);

// 7d. Monster fumble: no Automatic Failure counter, no experience, and the
//     card offers NO registration button.
rollQueue = [[1, 1]];
const monsterFumbleActor = { id: "m1", name: "Cursed Artist", type: "monster", updates: [], async update() { this.updates.push(1); }, sheet: null, getFlag() { return undefined; }, isToken: false };
const monsterFumble = await rollSpellPowerTableDamage({ actor: monsterFumbleActor, spell: spellItem, castingClass });
assert.equal(monsterFumble.criticalFailure, true);
assert.equal(monsterFumbleActor.updates.length, 0, "Monster fumbles never write the Automatic Failure counter");
const monsterFumbleFlavor = MockRoll.messages[MockRoll.messages.length - 1].flavor;
assert.ok(monsterFumbleFlavor.includes("CRITICAL FAILURE"));
assert.ok(!monsterFumbleFlavor.includes("register-automatic-failure"), "Monster fumble cards never offer the registration button");
assert.equal(await registerAutomaticFailure(monsterFumbleActor), false, "registerAutomaticFailure ignores monsters");

// ---------------------------------------------------------------------------
// 8. Defense automatic success on the attack card
// ---------------------------------------------------------------------------

console.log("=== Attack card: defense automatic success precedence ===");
// Attacker natural 12 versus a defender natural double 6: the passive side
// wins, so the card shows MISS — never a CRITICAL badge.
const bothAutoCard = attackCardHtml({
  attackerTitle: "Longsword", attackerName: "Hero", attackStatLabel: "Accuracy",
  attackOrigin: "2d6", attackNatural: 12, attackParts: [],
  attackTotal: 30, attackCriticalFailure: false,
  defenderName: "Monster", defenseStatLabel: "Evasion", defenseOrigin: "active roll (2d6 + 7)",
  defenseNatural: 12, defenseParts: [], defenseTotal: 9,
  defenseCriticalFailure: false, defenseAutomaticSuccess: true, attackerCritFailNote: ""
});
assert.ok(bothAutoCard.includes("sw25-attack-miss"), "Both automatic success => card shows MISS (passive side wins)");
assert.ok(!bothAutoCard.includes("sw25-attack-critical"), "CRITICAL badge only when the attack really hits");
assert.ok(bothAutoCard.includes("AUTOMATIC SUCCESS"), "Card marks the defense's automatic success");

// A defender automatic success also beats a plainly higher attacker total.
const defAutoHighTotalCard = attackCardHtml({
  attackerTitle: "Longsword", attackerName: "Hero", attackStatLabel: "Accuracy",
  attackOrigin: "2d6 + 20", attackNatural: 9, attackParts: [],
  attackTotal: 29, attackCriticalFailure: false,
  defenderName: "Monster", defenseStatLabel: "Evasion", defenseOrigin: "active roll (2d6 + 7)",
  defenseNatural: 12, defenseParts: [], defenseTotal: 9,
  defenseCriticalFailure: false, defenseAutomaticSuccess: true, attackerCritFailNote: ""
});
assert.ok(defAutoHighTotalCard.includes("sw25-attack-miss"), "Defense automatic success wins over a higher attacker total");

// A resolvedAttackHit helper contract check: precedence order.
assert.equal(resolveAttackHit({ attackCriticalFailure: true, attackNatural: 12 }), false, "Attacker fumble always misses");
assert.equal(resolveAttackHit({ attackNatural: 12, defenseAutomaticSuccess: true }), false, "Defense auto success beats attack auto success");
assert.equal(resolveAttackHit({ attackNatural: 12 }), true, "Attack auto success hits a normal defense");
assert.equal(resolveAttackHit({ attackNatural: 3, attackTotal: 5, defenseTotal: 4, defenseCriticalFailure: true }), true, "Defense fumble lets the attack through");
assert.equal(resolveAttackHit({ attackNatural: 3, attackTotal: 4, defenseTotal: 4 }), false, "Tie goes to the defense (strict >)");

// ---------------------------------------------------------------------------
// 9. Initiative purity: no automatic success/failure machinery
// ---------------------------------------------------------------------------

console.log("=== Initiative stays purely numeric ===");
const sideInitiativeSource = readFileSync(new URL("../module/combat/side-initiative.mjs", import.meta.url), "utf8");
assert.ok(sideInitiativeSource.includes("recordPlayerInitiative"), "Source scan target is the initiative module");
assert.ok(sideInitiativeSource.includes("rollCharacterTrackerInitiative"), "Source scan covers the tracker initiative");
assert.ok(sideInitiativeSource.includes("beginMonsterInitiative"), "Source scan covers the monster initiative");
for (const marker of [
  "isCriticalFailure", "isNaturalDouble", "markCriticalFailure",
  "criticalFailureHTML", "automaticFailureButton", "automaticFailureCount",
  "Automatic Success", "Automatic Failure", "CRITICAL FAILURE"
]) {
  assert.ok(!sideInitiativeSource.includes(marker), `Initiative never references "${marker}"`);
}

// ---------------------------------------------------------------------------
// 10. Damage-card nature: the application buttons follow the spell's stored
//     damageType.nature (DEC-9). Earth Hammer and Shoot Arrow are PHYSICAL
//     Power Table spells: their cards must offer Physical application (which
//     also drives Defense selection and vulnerability matching), while
//     magical and nature-less spells keep the historical Magical default.
// ---------------------------------------------------------------------------

console.log("=== Spell damage card nature ===");

const earthHammerSpell = {
  id: "spl-eh",
  name: "Earth Hammer",
  type: "spell",
  uuid: "Item.spl-eh",
  system: {
    powerTable: { 3: 1, 4: 1, 5: 2, 6: 3, 7: 3, 8: 4, 9: 5, 10: 5, 11: 6, 12: 7 },
    critical: 12,
    damageType: { nature: "physical", attribute: "Earth" }
  }
};
rollQueue = [[4, 5]];
const earthHammerDamage = await rollSpellPowerTableDamage({ actor: characterActor(), spell: earthHammerSpell, castingClass });
assert.equal(earthHammerDamage.tableValue, 5, "Power 10 row: table result 9 → 5");
const earthHammerCard = chatCreations[chatCreations.length - 1].content;
assert.equal(earthHammerCard.split('data-damage-type="physical"').length - 1, 2, "both full and half application buttons are Physical");
assert.ok(earthHammerCard.includes("Apply Physical Damage"), "the full-damage button is labeled Physical");
assert.ok(earthHammerCard.includes("Apply Half Damage"), "the half-damage button keeps its factor control");
assert.ok(!earthHammerCard.includes("Apply Magical Damage"), "no Magical button for a physical-nature spell");
assert.ok(!earthHammerCard.includes('data-damage-type="magical"'), "no magical category anywhere on the card");
assert.ok(earthHammerCard.includes('data-damage-element="Earth"'), "the damage element still travels for vulnerability matching");

const shootArrowSpell = {
  id: "spl-sa",
  name: "Shoot Arrow",
  type: "spell",
  uuid: "Item.spl-sa",
  system: {
    powerTable: { 3: 1, 4: 2, 5: 3, 6: 4, 7: 5, 8: 6, 9: 7, 10: 8, 11: 9, 12: 10 },
    critical: 10,
    damageType: { nature: "physical", attribute: "Wind" }
  }
};
rollQueue = [[4, 5]];
await rollSpellPowerTableDamage({ actor: characterActor(), spell: shootArrowSpell, castingClass });
const shootArrowCard = chatCreations[chatCreations.length - 1].content;
assert.ok(shootArrowCard.includes('data-damage-type="physical"'), "Shoot Arrow (nature physical) applies as Physical");
assert.ok(shootArrowCard.includes("Apply Physical Damage"));
assert.ok(!shootArrowCard.includes("Apply Magical Damage"));
assert.ok(shootArrowCard.includes('data-damage-element="Wind"'));

// The stored nature is the only authority: an explicit "magical" nature and
// a missing damageType both keep the historical Magical default (the shared
// Power Table rule), so every other Power Table spell is unchanged.
const magicalSpell = {
  id: "spl-m", name: "Energy Bolt", type: "spell", uuid: "Item.spl-m",
  system: {
    powerTable: { 9: 2 }, critical: 10,
    damageType: { nature: "magical", attribute: "Fire" }
  }
};
rollQueue = [[4, 5]];
await rollSpellPowerTableDamage({ actor: characterActor(), spell: magicalSpell, castingClass });
const magicalCard = chatCreations[chatCreations.length - 1].content;
assert.ok(magicalCard.includes("Apply Magical Damage"), "an explicit magical nature keeps the Magical button");
assert.ok(!magicalCard.includes("Apply Physical Damage"));

rollQueue = [[4, 5]];
await rollSpellPowerTableDamage({ actor: characterActor(), spell: spellItem, castingClass });
const naturelessCard = chatCreations[chatCreations.length - 1].content;
assert.ok(naturelessCard.includes("Apply Magical Damage"), "a nature-less spell keeps the Magical default");

console.log("All natural-results assertions passed.");
