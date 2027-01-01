import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

globalThis.foundry = { utils:{ escapeHTML:value => String(value ?? "") } };
const { applyDamage, damageApplicationButton, incomingDamageContext, initializeDamageApplication } = await import("../module/combat/damage-application.mjs");
const targetless = damageApplicationButton(23, "physical", true);
assert.equal((targetless.match(/data-sw25-chat-action="apply-damage"/g) ?? []).length, 2);
assert.ok(!targetless.includes("data-actor-id="), "targetless result does not capture ambient target state");
assert.ok(targetless.includes('data-damage="23"'), "each application control carries this card's calculated result");

const targeted = damageApplicationButton(41, "magical", false, "section-a", "Scene.s.Token.t.Actor.a");
assert.ok(targeted.includes('data-damage="41"'));
assert.ok(targeted.includes('data-actor-id="Scene.s.Token.t.Actor.a"'), "original target is explicit on its own result card");
assert.ok(targeted.includes('data-combat-style-id="section-a"'), "monster section context remains explicit");

const source = await readFile(new URL("../module/combat/damage-application.mjs", import.meta.url), "utf8");
assert.ok(source.includes("Select one or more targets"), "target selection happens on the application controls, not the damage roll");
assert.ok(source.includes("for (const uuid of selectedUuids)"), "targetless cards can apply their result to multiple explicit targets");
assert.ok(!source.includes("game?.user?.targets"), "application never substitutes globally selected targets");

{
  const card = damageApplicationButton(13, "physical", true, null, "Actor.target", {
    element: "fire", magicalWeapon: true,
    spellEffectType: "magical",
    attackerActorUuid: "Actor.attacker",
    recoverHpFromDamageDealt: true,
    recoveryEffectIds: ["vampiric-effect"]
  });
  assert.match(card, /data-magical-weapon="true"/, "the rendered damage instance records its weapon treatment");
  assert.match(card, /data-spell-effect-type="magical"/,
    "the damage card freezes the originating spell effect type");
  assert.equal(incomingDamageContext({
    type: "spell", uuid: "Item.fire", system: { effectType: "fire", sourceUrl: "https://example.test/fire" }
  }).spellEffectType, "fire", "spell item context includes its actual effect type");
  assert.equal(incomingDamageContext({
    type: "weapon", uuid: "Item.sword", system: { effectType: "fire" }
  }).spellEffectType, null, "non-spell items cannot claim a spell effect type");
  assert.match(card, /data-attacker-actor-uuid="Actor\.attacker"/,
    "the frozen damage card carries the attacking Actor identity");
  assert.match(card, /data-recover-hp-from-damage-dealt="true"/,
    "the frozen damage card carries Vampiric Weapon recovery capability");
  assert.match(card, /data-recovery-effect-ids="vampiric-effect"/,
    "the frozen damage card carries the exact effect identity for idempotency");
  const applicationIds = [...card.matchAll(/data-damage-application-id="([^"]+)"/g)].map(([, id]) => id);
  assert.equal(applicationIds.length, 2, "full and half buttons share one rendered damage-card identity");
  assert.equal(applicationIds[0], applicationIds[1], "the two choices cannot recover twice as different applications");
  const dataset = Object.fromEntries([...card.matchAll(/data-([\w-]+)="([^"]*)"/g)]
    .map(([, key, value]) => [key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()), value]));
  const target = { uuid: "Actor.target", type: "character", isOwner: false };
  let render;
  let click;
  let emitted;
  globalThis.Hooks = { on: (_name, listener) => { render = listener; } };
  globalThis.game = {
    actors: new Map([[target.uuid, target]]), users: { activeGM: {} },
    socket: { on() {}, emit: (_channel, payload) => { emitted = payload; } }
  };
  globalThis.ui = { notifications: { info() {} } };
  initializeDamageApplication();
  render(null, { querySelectorAll: () => [{ addEventListener: (_name, listener) => { click = listener; } }] });
  await click({ preventDefault() {}, currentTarget: { dataset } });
  assert.deepEqual(
    {
      type: emitted.damageType, element: emitted.element, magicalWeapon: emitted.magicalWeapon,
      spellEffectType: emitted.spellEffectType,
      attackerActorUuid: emitted.attackerActorUuid,
      recoverHpFromDamageDealt: emitted.recoverHpFromDamageDealt,
      recoveryEffectIds: emitted.recoveryEffectIds,
      damageApplicationId: emitted.damageApplicationId
    },
    {
      type: "physical", element: "fire", magicalWeapon: true,
      spellEffectType: "magical",
      attackerActorUuid: "Actor.attacker",
      recoverHpFromDamageDealt: true,
      recoveryEffectIds: ["vampiric-effect"],
      damageApplicationId: applicationIds[0]
    },
    "applying an existing card transports its frozen attacker and recovery context without re-reading enchantments"
  );
}

{
  globalThis.foundry = {
    utils: {
      escapeHTML: value => String(value ?? ""),
      deepClone: value => structuredClone(value)
    }
  };
  globalThis.ChatMessage = { create: async () => ({}) };
  const makeCharacter = (id, hp) => ({
    id, uuid: `Actor.${id}`, name: id, type: "character", items: [], effects: [],
    system: { hp: { value: hp, max: 20 }, mp: { value: 0, max: 0 }, combat: {} },
    async update(changes) {
      if (Object.hasOwn(changes, "system.hp.value")) this.system.hp.value = changes["system.hp.value"];
    }
  });
  const attacker = makeCharacter("vampiric-attacker", 5);
  const target = makeCharacter("vampiric-target", 30);
  target.items = [{ type: "armour", system: { equipped: true, defence: 2 } }];
  const recoveryEffect = {
    id: "vampiric-effect", type: "sw25Effect", name: "Vampiric Weapon",
    system: {
      family: "Vampiric Weapon", recoveryApplications: [],
      equipmentEnchantment: {
        scope: "melee", magicalWeapon: true, element: "curse",
        physicalDamageBonus: 0, physicalDamageNature: "physical",
        recoverHpFromDamageDealt: true
      }
    },
    async update(changes) {
      const next = changes["system.recoveryApplications"];
      this.system.recoveryApplications = next;
    }
  };
  attacker.effects = [recoveryEffect];
  const byUuid = new Map([[attacker.uuid, attacker], [target.uuid, target]]);
  globalThis.fromUuid = async uuid => byUuid.get(uuid) ?? null;
  globalThis.game = { user: { isGM: true }, actors: new Map([[attacker.uuid, attacker]]) };
  const application = {
    actor: target,
    total: 8,
    damageType: "physical",
    element: "curse",
    magicalWeapon: true,
    attackerActorUuid: attacker.uuid,
    damageApplicationId: "damage-card-1",
    recoverHpFromDamageDealt: true,
    recoveryEffectIds: [recoveryEffect.id]
  };
  const first = await applyDamage(application);
  assert.equal(first.applied, 6, "recovery uses final damage after target Defense");
  assert.equal(attacker.system.hp.value, 11, "the attacker recovers the six damage actually dealt");
  assert.deepEqual(recoveryEffect.system.recoveryApplications, ["damage-card-1"],
    "the first recovery identity is recorded through the effect state");
  await applyDamage(application);
  assert.equal(attacker.system.hp.value, 11, "reapplying one damage-card identity cannot recover twice");
  assert.deepEqual(recoveryEffect.system.recoveryApplications, ["damage-card-1"],
    "duplicate application does not append another recovery identity");
  await applyDamage({ ...application, damageApplicationId: "damage-card-2" });
  assert.equal(attacker.system.hp.value, 17, "a distinct eligible damage card can recover again");
  assert.equal(target.system.hp.value, 12, "damage application itself remains independent of recovery deduplication");

  const magicalTarget = makeCharacter("vampiric-magical-target", 30);
  byUuid.set(magicalTarget.uuid, magicalTarget);
  await applyDamage({ ...application, actor: magicalTarget, damageType: "magical", damageApplicationId: "damage-magical" });
  assert.equal(attacker.system.hp.value, 17, "magical damage never recovers HP");
  const zeroTarget = makeCharacter("vampiric-zero-target", 30);
  zeroTarget.items = [{ type: "armour", system: { equipped: true, defence: 8 } }];
  byUuid.set(zeroTarget.uuid, zeroTarget);
  const zero = await applyDamage({ ...application, actor: zeroTarget, total: 4, damageApplicationId: "damage-zero" });
  assert.equal(zero.applied, 0);
  assert.equal(attacker.system.hp.value, 17, "zero final damage never recovers HP");
  const npcTarget = { ...makeCharacter("vampiric-npc-target", 30), type: "npc" };
  byUuid.set(npcTarget.uuid, npcTarget);
  await applyDamage({ ...application, actor: npcTarget, damageApplicationId: "damage-npc" });
  assert.equal(attacker.system.hp.value, 17, "damage to a non-character never recovers HP");
  const unmarkedTarget = makeCharacter("vampiric-unmarked-target", 30);
  byUuid.set(unmarkedTarget.uuid, unmarkedTarget);
  await applyDamage({
    actor: unmarkedTarget, total: 8, damageType: "physical",
    damageApplicationId: "damage-without-context"
  });
  assert.equal(attacker.system.hp.value, 17, "ordinary damage without frozen Vampiric Weapon context does not recover");
  attacker.system.hp.value = 5;
  const reducedTarget = makeCharacter("vampiric-reduced-target", 30);
  reducedTarget.items = [{ type: "armour", system: { equipped: true, defence: 2 } }];
  reducedTarget.effects = [{
    id: "reduce-two", type: "sw25Effect", name: "Damage Ward",
    system: {
      trigger: {
        event: "damageTaken", kind: "reduce", amount: 2, damageTypes: ["physical"],
        sourceTypes: [], uses: null, skipIfNoActions: null, castingClassId: null
      }
    }
  }];
  const afterReduction = await applyDamage({
    ...application, actor: reducedTarget, damageApplicationId: "damage-after-trigger"
  });
  assert.equal(afterReduction.applied, 4, "recovery basis includes target Defense and existing damage-time reduction");
  assert.equal(attacker.system.hp.value, 9, "Vampiric Weapon recovers only final post-reduction damage");

  const resistant = {
    id: "resistant-clothes", type: "sw25Effect", name: "Resistant Clothes",
    system: {
      trigger: {
        event: "damageTaken", kind: "reduce", amount: 1, damageTypes: ["magical"],
        sourceTypes: [], excludedEffectTypes: ["poison", "disease", "curse", "psychic"],
        uses: null, skipIfNoActions: null, castingClassId: null
      }
    }
  };
  for (const [effectType, expected] of [
    ["magical", 4], ["poison", 5], ["disease", 5], ["curse", 5], ["psychic", 5],
    [null, 5], ["not-a-spell-type", 5]
  ]) {
    const victim = makeCharacter(`resistant-${effectType ?? "missing"}`, 30);
    victim.effects = [resistant];
    const damage = await applyDamage({
      actor: victim, total: 5, damageType: "magical", spellEffectType: effectType
    });
    assert.equal(damage.applied, expected,
      `Resistant Clothes M14 reduction for spell effect type ${String(effectType)}`);
  }
  const physicalVictim = makeCharacter("resistant-physical", 30);
  physicalVictim.effects = [resistant];
  assert.equal((await applyDamage({
    actor: physicalVictim, total: 5, damageType: "physical", spellEffectType: "magical"
  })).applied, 5, "Resistant Clothes does not reduce physical damage");
  console.log("Vampiric Weapon recovery tests passed.");
}

console.log("Damage application context tests passed.");
