import assert from "node:assert/strict";
import { abilityBonus, isGunWeapon, isWarriorClass, weaponDamageParts } from "../module/rules/weapon-damage.mjs";
import * as equipmentEnchantments from "../module/rules/equipment-enchantments.mjs";
import { rollMonsterWeaponDamage, rollWeaponDamage } from "../module/rules/weapon-roll.mjs";

const classItem = (name, classType, level = 1) => ({ type: "class", name, system: { classType, level } });
assert.equal(isWarriorClass(classItem("Fighter", "Warrior")), true);
assert.equal(isWarriorClass(classItem("FIGHTER", "warrior")), true);
assert.equal(isWarriorClass(classItem("Artificer", "Wizard")), false);

assert.equal(isGunWeapon({ name: "Long Gun", system: {} }), true);
assert.equal(isGunWeapon({ name: "Sidearm", system: { category: "GUNS" } }), true);
assert.equal(isGunWeapon({ name: "Sword", system: { category: "Blade" } }), false);

const actorSystem = {
  abilityBases: { body: 12, mind: 15 },
  abilityAdjustments: {
    c: { growth: 2, correction: 4 },
    e: { growth: 1, correction: 2 }
  }
};
assert.equal(abilityBonus(actorSystem, "strength"), 3);
assert.equal(abilityBonus(actorSystem, "intelligence"), 3);

const sword = { name: "Sword", system: { category: "Sword", powerTable: { "7": 5 }, additionalDamage: 1 } };
assert.deepEqual(
  weaponDamageParts({ weapon: sword, actorSystem, attackingClass: classItem("Fighter", "Warrior", 2), diceTotal: 7 }),
  { gun: false, lookup: 7, tableValue: 5, classLevel: 2, ability: "strength", bonus: 3, additionalDamage: 1, total: 11 }
);

const gun = { name: "PISTOL", system: { category: "gUn", powerTable: { "8": 6 }, additionalDamage: 0 } };
assert.equal(
  weaponDamageParts({ weapon: gun, actorSystem, attackingClass: classItem("ARTIFICER", "Wizard", 4), diceTotal: 8 }).total,
  13
);

const customWeapon = { name: "Custom Blade", system: { powerTable: { "3": 2, "12": 9 }, additionalDamage: 0 } };
assert.equal(Object.hasOwn(customWeapon.system, "power"), false, "a custom table does not need a Power value");
assert.equal(weaponDamageParts({ weapon: customWeapon, actorSystem, attackingClass: classItem("Fighter", "Warrior", 1), diceTotal: 2 }).lookup, 3);
assert.equal(weaponDamageParts({ weapon: customWeapon, actorSystem, attackingClass: classItem("Fighter", "Warrior", 1), diceTotal: 2 }).tableValue, 2);
assert.equal(weaponDamageParts({ weapon: customWeapon, actorSystem, attackingClass: classItem("Fighter", "Warrior", 1), diceTotal: 13 }).tableValue, 9);
assert.equal(
  weaponDamageParts({ weapon: { system: { powerTable: {} } }, actorSystem, attackingClass: classItem("Fighter", "Warrior"), diceTotal: 7 }).tableValue,
  0,
  "a missing local table row retains the zero fallback"
);

{
  const messages = [];
  globalThis.foundry = { utils: { escapeHTML: String, randomID: () => "m20" } };
  globalThis.ChatMessage = { getSpeaker: () => ({}) };
  let rolls = [];
  globalThis.Roll = class {
    async evaluate() {
      this.total = rolls.shift();
      this.dice = [{ results: [{ result: 3 }, { result: this.total - 3 }] }];
      return this;
    }
    async toMessage(message) { messages.push(message.flavor); }
  };
  const actor = { uuid: "Actor.vampiric-attacker", system: { ...actorSystem, combat: {} }, effects: [] };
  const targetsByUuid = new Map();
  globalThis.fromUuid = async uuid => targetsByUuid.get(uuid) ?? null;
  globalThis.game = { user: { targets: [] } };
  {
    const vampiric = {
      id: "vampiric-effect",
      type: "sw25Effect",
      name: "Vampiric Weapon",
      system: {
        equipmentEnchantment: {
          scope: "melee", magicalWeapon: true, element: "curse",
          physicalDamageBonus: 0, physicalDamageNature: "physical",
          recoverHpFromDamageDealt: true
        }
      }
    };
    actor.effects = [vampiric];
    const melee = equipmentEnchantments.resolveSw25EquipmentEnchantment({ actor, attackKind: "melee" });
    assert.equal(melee.recoverHpFromDamageDealt, true,
      "Vampiric Weapon's recovery capability is captured in the rolled melee context");
    assert.deepEqual(melee.recoveryEffectIds, [vampiric.id],
      "the damage card identifies the exact effect whose recovery state must be deduplicated");
    const ranged = equipmentEnchantments.resolveSw25EquipmentEnchantment({ actor, attackKind: "ranged" });
    assert.equal(ranged.recoverHpFromDamageDealt, false, "Vampiric Weapon does not apply to ranged attacks");
  }
  {
    messages.length = 0;
    rolls = [8];
    const monster = { uuid: "Actor.sacred-source", name: "Barbarous Beast", system: actorSystem, effects: [] };
    await rollMonsterWeaponDamage({
      actor: monster,
      style: { id: "bite-1", style: "Bite", damage: "8" },
      attackKind: "melee",
      targetActorUuid: "Actor.shield-target"
    });
    assert.ok(messages[0].includes('data-damage-source-uuid="Actor.sacred-source"'),
      "monster damage card transports the attacking Actor UUID for Sacred Shield source-type matching");
    assert.ok(messages[0].includes('data-actor-id="Actor.shield-target"'),
      "monster damage card retains the separately selected damage target");
  }
  const weapon = { ...sword, type: "weapon", system: { ...sword.system, critical: 8, powerTable: { "7": 5, "8": 6 } } };
  {
    messages.length = 0;
    rolls = [8];
    const result = await rollWeaponDamage({
      actor, weapon, attackingClass: classItem("Fighter", "Warrior", 2),
      attackKind: "melee"
    });
    assert.equal(result.criticalFailure, false);
    assert.match(messages[0], /data-attacker-actor-uuid="Actor\.vampiric-attacker"/,
      "a melee damage card freezes the attacking Actor UUID");
    assert.match(messages[0], /data-recover-hp-from-damage-dealt="true"/,
      "a melee damage card freezes Vampiric Weapon recovery capability");
    assert.match(messages[0], /data-recovery-effect-ids="vampiric-effect"/,
      "a melee damage card freezes the exact recovery-effect identity");
  }
  const cast = (family, scope, element, physicalDamageBonus, extra = {}) => ({
    type: "sw25Effect", name: family,
    system: { equipmentEnchantment: { scope, magicalWeapon: true, ...(element ? { element } : {}), physicalDamageBonus, ...extra } }
  });
  {
    actor.effects = [cast("†Sacred Weapon", "weapon", null, 0, {
      magicalWeapon: false,
      conditionalMagicalWeaponTypes: ["barbarous", "undead"],
      conditionalBonus: { types: ["barbarous", "undead"], accuracy: 1, physicalDamage: 2 }
    })];
    for (const attackKind of ["melee", "ranged"]) {
      const matched = equipmentEnchantments.resolveSw25EquipmentEnchantment({
        actor, attackKind, targetActor: { system: { monsterType: "Barbarous" } }
      });
      assert.deepEqual(
        { magicalWeapon: matched.magicalWeapon, accuracyBonus: matched.accuracyBonus, physicalDamageBonus: matched.physicalDamageBonus },
        { magicalWeapon: true, accuracyBonus: 1, physicalDamageBonus: 2 },
        `Sacred Weapon applies all riders to a matching ${attackKind} target`
      );
      const unrelated = equipmentEnchantments.resolveSw25EquipmentEnchantment({
        actor, attackKind, targetActor: { system: { monsterType: "Construct" } }
      });
      assert.deepEqual(
        { magicalWeapon: unrelated.magicalWeapon, accuracyBonus: unrelated.accuracyBonus, physicalDamageBonus: unrelated.physicalDamageBonus },
        { magicalWeapon: false, accuracyBonus: 0, physicalDamageBonus: 0 },
        `Sacred Weapon does not apply its riders to a nonmatching ${attackKind} target`
      );
    }
    const unknownTarget = equipmentEnchantments.resolveSw25EquipmentEnchantment({
      actor, attackKind: "melee", targetActor: { system: { monsterType: "" } }
    });
    assert.equal(unknownTarget.accuracyBonus, 0, "blank target type receives no conditional Accuracy");
    const unsupported = equipmentEnchantments.resolveSw25EquipmentEnchantment({
      actor, attackKind: null, targetActor: { system: { monsterType: "Undead" } }
    });
    assert.equal(unsupported.accuracyBonus, 0, "unknown attack kind receives no conditional Accuracy");

    actor.effects = [cast("‡Vice Weapon", "weapon", null, 0, {
      conditionalBonus: { types: ["undead", "humanoid"], accuracy: 1, physicalDamage: 2 }
    })];
    const noTarget = equipmentEnchantments.resolveSw25EquipmentEnchantment({ actor, attackKind: "melee" });
    assert.deepEqual(
      { magicalWeapon: noTarget.magicalWeapon, accuracyBonus: noTarget.accuracyBonus, physicalDamageBonus: noTarget.physicalDamageBonus },
      { magicalWeapon: true, accuracyBonus: 0, physicalDamageBonus: 0 },
      "Vice Weapon keeps unconditional magical treatment without a target but has no conditional bonuses"
    );
    const undead = equipmentEnchantments.resolveSw25EquipmentEnchantment({
      actor, attackKind: "ranged", targetActor: { system: { monsterType: "Undead" } }
    });
    assert.deepEqual(
      { magicalWeapon: undead.magicalWeapon, accuracyBonus: undead.accuracyBonus, physicalDamageBonus: undead.physicalDamageBonus },
      { magicalWeapon: true, accuracyBonus: 1, physicalDamageBonus: 2 },
      "Vice Weapon applies its conditional bonuses to a matching ranged target"
    );
  }
  const roll = async (attackKind = "melee", item = weapon, dice = [7], targetActorUuid = null) => {
    rolls = [...dice];
    return rollWeaponDamage({
      actor, weapon: item, attackingClass: classItem("Fighter", "Warrior", 2), attackKind, targetActorUuid
    });
  };
  const originalTarget = { uuid: "Actor.original-target", system: { monsterType: "Undead" } };
  const laterSelectedTarget = { uuid: "Actor.later-selected", system: { monsterType: "Construct" } };
  targetsByUuid.set(originalTarget.uuid, originalTarget);
  actor.effects = [cast("†Sacred Weapon", "weapon", null, 0, {
    magicalWeapon: false,
    conditionalMagicalWeaponTypes: ["barbarous", "undead"],
    conditionalBonus: { types: ["barbarous", "undead"], accuracy: 1, physicalDamage: 2 }
  })];
  globalThis.game.user.targets = [laterSelectedTarget];
  assert.equal((await roll("melee", weapon, [7], originalTarget.uuid)).total, 13,
    "Roll Damage resolves conditional damage against the original UUID, not the later ambient selection");
  assert.match(messages.at(-1), /data-damage-type="physical"[^>]+data-actor-id="Actor\.original-target"[^>]+data-magical-weapon="true"/,
    "the original target and its resolved magical treatment travel with the physical damage card");
  globalThis.game.user.targets = [originalTarget];
  assert.equal((await roll("melee")).total, 11,
    "an attack without targetActorUuid does not borrow a matching ambient selection for conditional damage");
  assert.doesNotMatch(messages.at(-1), /data-magical-weapon="true"/,
    "targetless Sacred Weapon does not get conditional magical treatment");
  actor.effects = [cast("‡Vice Weapon", "weapon", null, 0, {
    conditionalBonus: { types: ["undead", "humanoid"], accuracy: 1, physicalDamage: 2 }
  })];
  assert.equal((await roll("ranged")).total, 11,
    "targetless Vice Weapon preserves no-target manual damage without the conditional +2");
  assert.match(messages.at(-1), /data-damage-type="physical"[^>]+data-magical-weapon="true"/,
    "targetless Vice Weapon retains unconditional magical treatment");
  assert.equal((await roll("ranged", weapon, [7], originalTarget.uuid)).total, 13,
    "Vice Weapon's conditional damage also applies when its original target UUID matches");
  actor.effects = [cast("Fire Weapon", "weapon", "fire", 2)];
  assert.equal((await roll()).total, 13);
  assert.match(messages.at(-1), /data-damage-type="physical"[^>]+data-damage-element="fire"[^>]+data-magical-weapon="true"/);
  assert.match(messages.at(-1), /Fire Weapon/);
  actor.effects = [cast("Heat Weapon", "melee", "fire", 2)];
  assert.equal((await roll("ranged")).total, 11);
  assert.equal((await roll("melee")).total, 13);
  actor.effects = [cast("Icicle Weapon", "weapon", "water-ice", 3)];
  const fireWeapon = { ...weapon, system: { ...weapon.system, damageType: { attribute: "Fire" } } };
  const before = structuredClone(fireWeapon);
  assert.equal((await roll("melee", fireWeapon)).total, 11);
  assert.deepEqual(fireWeapon, before);
  assert.equal((await roll()).total, 14);
  actor.effects = [cast("Sonic Weapon", "weapon", "wind", 2, { criticalReduction: 1, fixedPhysicalDamageBonus: 4 })];
  assert.equal((await roll()).critical, false, "threshold 8 cannot be reduced to 7");
  assert.equal((await roll("melee", weapon, [8, 7])).total, 19, "bonus applies once across the critical chain");
  actor.effects = [cast("Effect Weapon", "weapon", "earth", 1)];
  assert.equal((await roll()).total, 12, "Effect Weapon adds the selected typed +1 exactly once");
  assert.match(messages.at(-1), /data-damage-element="earth"/);
  actor.effects = [cast("Poisonous Attacker", "weapon", "poison", 5)];
  assert.equal((await roll()).total, 16, "Poisonous Attacker adds +5 once as a poison-treated weapon");
  assert.match(messages.at(-1), /data-damage-element="poison"/);
  actor.effects = [cast("Dull Weapon", "weapon", null, -4, { magicalWeapon: false })];
  assert.equal((await roll()).total, 7, "Dull Weapon subtracts four from physical damage");
  assert.match(messages.at(-1), /data-damage-type="physical"/);
  assert.doesNotMatch(messages.at(-1), /data-damage-element=|data-magical-weapon=/,
    "Dull Weapon does not add an element or magical-weapon treatment");
  assert.doesNotMatch(messages.at(-1), /magical weapon/,
    "Dull Weapon's card does not claim that its weapon became magical");

  actor.effects = [cast("Daemon's Arm", "weapon", "energy", 2, { defenseBonus: 2, combatStyleId: "body-a" })];
  const scopedAttack = equipmentEnchantments.resolveSw25EquipmentEnchantment({ actor, attackKind: "melee", combatStyleId: "body-a" });
  assert.deepEqual(
    { element: scopedAttack.element, magicalWeapon: scopedAttack.magicalWeapon, physicalDamageBonus: scopedAttack.physicalDamageBonus },
    { element: "energy", magicalWeapon: true, physicalDamageBonus: 2 }
  );
  assert.equal(scopedAttack.defenseBonus, 2);
  assert.equal(equipmentEnchantments.sw25EquipmentDefenseBonus(actor, "body-a"), 2);
  assert.equal(equipmentEnchantments.sw25EquipmentDefenseBonus(actor, "body-b"), 0, "section Defense does not leak to another row");
}

console.log("Weapon damage rules passed.");
