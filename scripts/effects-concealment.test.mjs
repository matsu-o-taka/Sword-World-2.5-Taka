// Phase 9 Task 2 — concealment vocabulary, canonical states catalog and
// describe/inspection integration.
//
// The closed blocked-perception vocabulary is EXACTLY fiveSenses | magical |
// mechanical ("sight" is part of the five senses, never a fourth type — user
// ruling 2026-12-22). The canonical states are the rules-defined states
// derived from the Task 1 review (M16 rule-validated bindings); every surface
// (quick-assign, configurator) reads this single catalog.

import assert from "node:assert/strict";
import fs from "node:fs";
import {
  SW25_CONCEALMENT_TYPES,
  SW25_CONCEALMENT_TYPE_LABELS,
  SW25_CONCEALMENT_STATES,
  normalizeSw25ConcealmentValue,
  describeSw25Concealment
} from "../module/effects/concealment.mjs";
import { describeSw25Mechanics, buildSw25EffectInspection } from "../module/effects/effects-tab.mjs";

// ── 1. Closed vocabulary ─────────────────────────────────────────────────────
assert.deepEqual([...SW25_CONCEALMENT_TYPES], ["fiveSenses", "magical", "mechanical"]);
assert.equal(Object.isFrozen(SW25_CONCEALMENT_TYPES), true, "the vocabulary is frozen");
assert.equal(SW25_CONCEALMENT_TYPES.includes("sight"), false, "sight is never a fourth type");
assert.deepEqual({ ...SW25_CONCEALMENT_TYPE_LABELS }, {
  fiveSenses: "Five Senses",
  magical: "Magical",
  mechanical: "Mechanical"
});
assert.equal(Object.isFrozen(SW25_CONCEALMENT_TYPE_LABELS), true, "the label map is frozen");

// ── 2. Canonical states catalog mirrors the Task 1 reviewed M16 bindings ────
{
  const bindingsData = JSON.parse(fs.readFileSync(new URL("../module/data/spell-mechanics-bindings.json", import.meta.url), "utf8"));
  const reviewedStates = new Map();
  for (const spell of bindingsData.spells ?? []) {
    for (const binding of spell.mechanics ?? []) {
      if (binding.id !== "M16" || binding.reviewState !== "rule-validated") continue;
      const concealment = binding.params?.concealment;
      if (!concealment?.stateId) continue;
      assert.equal(reviewedStates.has(concealment.stateId), false, `${spell.key}: stateId "${concealment.stateId}" is unique in the review`);
      reviewedStates.set(concealment.stateId, { blocks: concealment.blocks, sourceUrl: spell.sourceUrl });
    }
  }
  assert.deepEqual([...reviewedStates.keys()].sort(), ["conceal-self", "invisibility", "masking", "prism-effect", "sneak"],
    "the Task 1 review yields exactly the 5 rules-defined concealment states");
  assert.equal(SW25_CONCEALMENT_STATES.length, reviewedStates.size, "catalog mirrors every reviewed state");
  assert.equal(Object.isFrozen(SW25_CONCEALMENT_STATES), true, "the states catalog is frozen");
  const seen = new Set();
  for (const state of SW25_CONCEALMENT_STATES) {
    assert.equal(Object.isFrozen(state), true, `${state.id}: catalog entry is frozen`);
    assert.equal(seen.has(state.id), false, `${state.id}: catalog ids are unique`);
    seen.add(state.id);
    assert.ok(typeof state.label === "string" && state.label.trim() !== "", `${state.id}: carries a game label`);
    assert.ok(Array.isArray(state.blocks) && state.blocks.length > 0, `${state.id}: carries blocked perception types`);
    assert.ok(state.blocks.every(type => SW25_CONCEALMENT_TYPES.includes(type)), `${state.id}: blocks stay in the closed vocabulary`);
    assert.equal(new Set(state.blocks).size, state.blocks.length, `${state.id}: no duplicate blocked types`);
    const review = reviewedStates.get(state.id);
    assert.ok(review, `${state.id}: exists in the Task 1 review`);
    assert.deepEqual(state.blocks, review.blocks, `${state.id}: blocks equal the reviewed binding params`);
    assert.equal(state.sourceUrl, review.sourceUrl, `${state.id}: sourceUrl equals the reviewed spell's sourceUrl`);
    assert.ok(typeof state.sourceUrl === "string" && state.sourceUrl.length > 0, `${state.id}: sourceUrl present`);
  }
  assert.deepEqual([...seen].sort(), [...reviewedStates.keys()].sort(), "catalog ids equal the reviewed stateIds");
  const labels = Object.fromEntries(SW25_CONCEALMENT_STATES.map(state => [state.id, state.label]));
  assert.deepEqual(labels, {
    "conceal-self": "Conceal Self",
    "prism-effect": "Prism Effect",
    "sneak": "Sneak",
    "invisibility": "Invisibility",
    "masking": "Masking"
  });
}

// ── 3. Normalizer: closed vocabulary, order-stable, deduped ──────────────────
assert.equal(normalizeSw25ConcealmentValue(null), null);
assert.equal(normalizeSw25ConcealmentValue(undefined), null);
assert.equal(normalizeSw25ConcealmentValue({}), null);
assert.equal(normalizeSw25ConcealmentValue({ blocks: [] }), null, "empty blocks normalize to null (absent)");
assert.deepEqual(normalizeSw25ConcealmentValue({ blocks: ["mechanical", "fiveSenses", "mechanical"] }), {
  blocks: ["fiveSenses", "mechanical"]
}, "deduped and order-stable in the closed vocabulary order");
assert.deepEqual(normalizeSw25ConcealmentValue({ blocks: ["mechanical", "magical", "fiveSenses"] }), {
  blocks: ["fiveSenses", "magical", "mechanical"]
});
assert.deepEqual(normalizeSw25ConcealmentValue({ blocks: ["x-ray", "magical"] }), {
  blocks: ["magical"],
  unknown: ["x-ray"]
}, "unknown entries are flagged (never silently accepted) while known entries stay normalized");

// Unknown entry → flagged shape for repair (never null = absent, never valid).
const sightOnly = normalizeSw25ConcealmentValue({ blocks: ["sight"] });
assert.ok(sightOnly && typeof sightOnly === "object", "'sight' is not accepted as a type");
assert.deepEqual(sightOnly.blocks, [], "no known blocked type survives");
assert.deepEqual(sightOnly.unknown, ["sight"], "the offending raw entry is reported for repair");
assert.deepEqual(normalizeSw25ConcealmentValue({ blocks: ["magical", "Sight", 42] }), {
  blocks: ["magical"],
  unknown: ["Sight", 42]
}, "non-canonical spellings and non-strings are flagged verbatim");

// Malformed shapes → flagged for repair.
for (const raw of [{ blocks: "magical" }, { blocks: 7 }, ["magical"], "magical"]) {
  const flagged = normalizeSw25ConcealmentValue(raw);
  assert.ok(flagged && flagged.invalid === true, `malformed value ${JSON.stringify(raw)} is flagged`);
  assert.deepEqual(flagged.blocks, [], "malformed values never produce normalized blocks");
}

// ── 4. Game-language phrases ─────────────────────────────────────────────────
assert.equal(describeSw25Concealment(["mechanical"]), "blocks mechanical perception");
assert.equal(describeSw25Concealment(["magical"]), "blocks magical perception");
assert.equal(describeSw25Concealment(["fiveSenses"]), "blocks five senses perception");
assert.equal(describeSw25Concealment(["magical", "mechanical"]), "blocks magical and mechanical perception");
assert.equal(describeSw25Concealment(["fiveSenses", "mechanical"]), "blocks five senses and mechanical perception");
assert.equal(describeSw25Concealment(["fiveSenses", "magical", "mechanical"]),
  "blocks five senses, magical and mechanical perception");
assert.equal(describeSw25Concealment(["mechanical", "fiveSenses"]), "blocks five senses and mechanical perception",
  "phrase is order-stable");
assert.equal(describeSw25Concealment([]), null);
assert.equal(describeSw25Concealment(null), null);
assert.equal(describeSw25Concealment(["sight"]), null, "unknown types never reach a game phrase");

// ── 5. Mechanics summary + inspection integration ────────────────────────────
const mech = describeSw25Mechanics({
  changes: [{ key: "combat.defense", type: "add", value: 2 }],
  concealment: { blocks: ["magical"] }
});
assert.equal(mech.summary, "Defense +2 · Concealment: blocks magical perception");

const plainMech = describeSw25Mechanics({ changes: [], concealment: null });
assert.equal(plainMech.summary, "No mechanical changes");

const concealStub = {
  id: "e-c",
  name: "Prism Effect",
  system: {
    family: "Prism Effect", rank: 0, successValue: 0, schemaVersion: 1,
    changes: [], rules: [], condition: null,
    concealment: { blocks: ["mechanical", "fiveSenses"] }
  }
};
const inspected = buildSw25EffectInspection(concealStub);
assert.equal(inspected.concealmentLabel, "blocks five senses and mechanical perception",
  "inspection exposes the game phrase");
assert.equal(inspected.changesSummary, "Concealment: blocks five senses and mechanical perception",
  "the mechanics summary shows the same phrase (zero template changes)");

const plainStub = {
  id: "e-p",
  name: "Plain",
  system: { family: "Plain", rank: 0, successValue: 0, schemaVersion: 1, changes: [], rules: [], condition: null }
};
const plainInspected = buildSw25EffectInspection(plainStub);
assert.equal(plainInspected.concealmentLabel, null);
assert.equal(plainInspected.changesSummary, "No mechanical changes");

const forgedStub = {
  id: "e-f",
  name: "Forged",
  system: {
    family: "Forged", rank: 0, successValue: 0, schemaVersion: 1,
    changes: [], rules: [], condition: null, concealment: { blocks: ["sight"] }
  }
};
const forgedInspected = buildSw25EffectInspection(forgedStub);
assert.equal(forgedInspected.concealmentLabel, null, "forged types never produce a game phrase");
assert.equal(forgedInspected.changesSummary, "No mechanical changes");

// ── Phase 9 Task 6: canonical-state service operations ──────────────────────
// `applySw25ConcealmentState` / `removeSw25ConcealmentState` are the ONLY
// write path for the canonical states (GM-authoritative, idempotent per
// actor+state, catalog-closed). The token quick-assign affordance routes
// through them — never through direct document writes (DEC-36).

{
  // Foundry environment mock (mirrors effects-concealment-service.test.mjs).
  globalThis.foundry = {
    data: {
      ActiveEffectTypeDataModel: class ActiveEffectTypeDataModelStub {},
      fields: {
        NumberField: class { constructor(options = {}) { this.options = options; } },
        StringField: class { constructor(options = {}) { this.options = options; } },
        BooleanField: class { constructor(options = {}) { this.options = options; } },
        DocumentUUIDField: class { constructor(options = {}) { this.options = options; } },
        SchemaField: class {
          constructor(fields, options = {}) { this.fields = fields; this.options = options; }
        },
        ArrayField: class {
          constructor(element, options = {}) { this.element = element; this.options = options; }
        },
        ObjectField: class { constructor(options = {}) { this.options = options; } },
        AnyField: class { constructor(options = {}) { this.options = options; } }
      }
    },
    utils: { escapeHTML: value => String(value), randomID: () => "state-test-id", deepClone: value => structuredClone(value) }
  };
  globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
  globalThis.CONST = { DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 } };
  globalThis.game = {
    user: { id: "gm", isGM: true, isOwner: true },
    items: { get: () => null },
    combat: null,
    users: { activeGM: null },
    socket: { async emit() {} }
  };

  let nextEffectId = 0;
  const makeStateActor = (uuid = "Actor.state-target") => {
    const actor = {
      uuid, name: "State Target", effects: [],
      async createEmbeddedDocuments(type, documents) {
        assert.equal(type, "ActiveEffect");
        const created = [];
        for (const document of documents) {
          const id = `state-effect-${++nextEffectId}`;
          const effect = {
            id, type: document.type, system: document.system, name: document.name,
            img: document.img ?? null, statuses: document.statuses ?? [], flags: document.flags ?? {},
            uuid: `${uuid}.ActiveEffect.${id}`,
            getFlag(scope, key) { return this.flags?.[scope]?.[key]; },
            async delete() {
              const index = actor.effects.indexOf(effect);
              if (index !== -1) actor.effects.splice(index, 1);
              return effect;
            }
          };
          actor.effects.push(effect);
          created.push(effect);
        }
        return created;
      }
    };
    return actor;
  };

  const {
    applySw25ConcealmentState,
    removeSw25ConcealmentState
  } = await import("../module/effects/effect-service.mjs");
  const { sw25ConcealmentStateApplication, SW25_CONCEALMENT_STATE_ICONS } = await import("../module/effects/concealment.mjs");

  // Every catalog state has a verified core icon path.
  for (const state of SW25_CONCEALMENT_STATES) {
    assert.ok(typeof SW25_CONCEALMENT_STATE_ICONS[state.id] === "string"
      && SW25_CONCEALMENT_STATE_ICONS[state.id].startsWith("icons/svg/"),
      `${state.id}: the quick-assign palette entry carries a core icon path`);
  }

  // The application builder mirrors the catalog exactly (no surface composes
  // blocks by hand) and is the single payload shape both call paths use.
  const prepared = sw25ConcealmentStateApplication("masking");
  assert.equal(prepared.ok, true);
  assert.equal(prepared.application.family, "Masking");
  assert.equal(prepared.application.rank, 0);
  assert.equal(prepared.application.img, "icons/svg/eye.svg");
  assert.deepEqual(prepared.application.concealment, { blocks: ["fiveSenses", "magical", "mechanical"] });
  assert.equal(prepared.application.flags["sw25-taka"].concealmentState, "masking");
  assert.deepEqual(prepared.application.statuses, ["masking"]);
  assert.equal(prepared.application.cast.successValue, 0, "no check: the no-cast SV 0 precedent (DEC-6/DEC-50)");
  assert.equal(prepared.application.successValueSource, "none");
  assert.equal(sw25ConcealmentStateApplication("sight").code, "unknown-state",
    "a stateId outside the catalog is rejected by the builder too");

  // A1: apply creates the state effect with the catalog blocks + stateId flag.
  const actor = makeStateActor();
  const applied = await applySw25ConcealmentState(actor, "sneak");
  assert.equal(applied.ok, true, "the canonical state applies");
  assert.equal(actor.effects.length, 1);
  const stateEffect = actor.effects[0];
  assert.deepEqual(stateEffect.system.concealment, { blocks: ["magical", "mechanical"] });
  assert.equal(stateEffect.getFlag("sw25-taka", "concealmentState"), "sneak");
  assert.deepEqual([...stateEffect.statuses], ["sneak"], "the native statuses set drives the HUD palette active state");
  assert.equal(stateEffect.system.family, "Sneak", "family/stateId naming: the family is the catalog label");
  assert.equal(stateEffect.name, "Sneak", "the document name derives from family + rank");
  assert.equal(stateEffect.system.rank, 0);
  assert.equal(stateEffect.img, "icons/svg/pawprint.svg");
  assert.equal(stateEffect.system.successValue, 0, "states carry the no-cast SV 0 precedent");
  assert.equal(stateEffect.system.successValueSource, "none");
  assert.equal(stateEffect.system.isMagical, false, "GM quick-assign states are not Dispel targets by default");

  // A2: unknown stateId → unknown-state, nothing written.
  const unknown = await applySw25ConcealmentState(actor, "sight");
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, "unknown-state");
  assert.equal(actor.effects.length, 1, "no effect was created for a foreign stateId");

  // A3: non-GM → not-gm.
  game.user.isGM = false;
  const playerApply = await applySw25ConcealmentState(actor, "sneak");
  assert.equal(playerApply.ok, false);
  assert.equal(playerApply.code, "not-gm");
  game.user.isGM = true;

  // A4: idempotent re-apply → already-present, count unchanged.
  const again = await applySw25ConcealmentState(actor, "sneak");
  assert.equal(again.ok, true);
  assert.equal(again.code, "already-present");
  assert.equal(again.effectId, stateEffect.id);
  assert.equal(actor.effects.length, 1, "re-apply updates nothing");

  // A5: remove deletes exactly that effect; unknown/absent are explicit.
  const removed = await removeSw25ConcealmentState(actor, "sneak");
  assert.equal(removed.ok, true);
  assert.equal(actor.effects.length, 0);
  const missing = await removeSw25ConcealmentState(actor, "sneak");
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "not-present");
  const removeUnknown = await removeSw25ConcealmentState(actor, "sight");
  assert.equal(removeUnknown.ok, false);
  assert.equal(removeUnknown.code, "unknown-state");

  // A6: chosen duration or permanent. rounds = counted (DEC-23) with the
  // AFFECTED actor's combatant anchor (targetTurn); other scales are NOT
  // offered by this surface (set-duration exists post-hoc).
  const combatActor = makeStateActor();
  game.combat = { combatants: [{ id: "cmbt-1", actorUuid: "Actor.state-target", tokenId: "tkn-1" }] };
  const timed = await applySw25ConcealmentState(combatActor, "invisibility", { durationScale: "rounds", durationValue: 3 });
  assert.equal(timed.ok, true);
  assert.equal(combatActor.effects[0].system.durationScale, "rounds");
  assert.equal(combatActor.effects[0].system.initialDuration, 3);
  assert.equal(combatActor.effects[0].system.remainingDuration, 3);
  assert.deepEqual(combatActor.effects[0].system.durationAnchor,
    { regime: "targetTurn", edge: "begin", state: "resolved", combatantId: "cmbt-1", tokenId: "tkn-1" });
  game.combat = null;
  // A fresh holder: the idempotency short-circuit must not mask the D4 gate.
  const anchorlessActor = makeStateActor("Actor.anchorless-target");
  const noAnchor = await applySw25ConcealmentState(anchorlessActor, "invisibility", { durationScale: "rounds", durationValue: 3 });
  assert.equal(noAnchor.ok, false);
  assert.equal(noAnchor.code, "no-anchor", "a rounds state outside combat is never fabricated (D4)");
  assert.equal(anchorlessActor.effects.length, 0);
  const manualScale = await applySw25ConcealmentState(combatActor, "invisibility", { durationScale: "minutes", durationValue: 10 });
  assert.equal(manualScale.ok, false);
  assert.equal(manualScale.code, "invalid-duration", "the quick-assign surface offers permanent or counted rounds only");
  const bareValue = await applySw25ConcealmentState(combatActor, "invisibility", { durationValue: 3 });
  assert.equal(bareValue.ok, false);
  assert.equal(bareValue.code, "invalid-duration");

  console.log("  task 6: canonical-state service operations OK");
}

// ── Phase 9 Task 6: token quick-assign affordance (module/ui/token-states.mjs)
// The affordance registers the catalog as TokenHUD palette entries
// (CONFIG.statusEffects) and intercepts Actor#toggleStatusEffect for the
// catalog ids — routing apply/remove through the two service operations
// (relay-backed when the caller is not the GM). It NEVER writes documents
// directly (DEC-36).

{
  const source = await (await import("node:fs")).promises
    .readFile(new URL("../module/ui/token-states.mjs", import.meta.url), "utf8");
  assert.ok(!source.includes("createEmbeddedDocuments"), "the affordance never creates documents directly (DEC-36)");
  assert.ok(!source.includes("deleteEmbeddedDocuments"), "the affordance never deletes documents directly (DEC-36)");
  assert.ok(!/\.delete\(/.test(source), "the affordance never calls .delete() (DEC-36)");
  assert.ok(source.includes("applySw25ConcealmentState"), "the affordance routes application through the service operation");
  assert.ok(source.includes("removeSw25ConcealmentState"), "the affordance routes removal through the service operation");
  assert.ok(source.includes("requestSw25EffectOperation"), "the non-GM caller goes through the relay");
  console.log("  task 6: affordance source-scan OK (DEC-36)");
}

{
  // Registration: the palette exposes exactly the catalog ids, idempotently.
  const { registerSw25TokenConcealmentStates } = await import("../module/ui/token-states.mjs");
  const coreEntry = { id: "dead", name: "EFFECT.StatusDead", img: "icons/svg/skull.svg" };
  globalThis.CONFIG = { statusEffects: { dead: coreEntry } };
  const toggleCalls = [];
  globalThis.foundry.documents = {
    Actor: class ActorStub {
      async toggleStatusEffect(statusId, options = {}) { toggleCalls.push([statusId, options]); return "native"; }
    }
  };
  registerSw25TokenConcealmentStates();
  registerSw25TokenConcealmentStates(); // idempotent
  const added = Object.keys(CONFIG.statusEffects).filter(key => key !== "dead");
  assert.deepEqual(added.sort(), ["conceal-self", "invisibility", "masking", "prism-effect", "sneak"],
    "the palette gains exactly the 5 canonical states");
  for (const key of added) {
    const entry = CONFIG.statusEffects[key];
    assert.equal(entry.hud, true, `${key}: the entry is HUD-enabled`);
    assert.ok(typeof entry.img === "string" && entry.img.startsWith("icons/svg/"), `${key}: carries its core icon`);
    assert.ok(typeof entry.name === "string" && entry.name.trim() !== "", `${key}: carries a label`);
  }
  assert.equal(CONFIG.statusEffects.dead, coreEntry, "core palette entries are untouched");

  // The toggle interception routes the catalog ids through the service
  // (native contract: true = active, false = removed, undefined = unchanged)
  // and leaves every other id to the original method.
  const { applySw25ConcealmentState, removeSw25ConcealmentState } = await import("../module/effects/effect-service.mjs");
  assert.equal(typeof applySw25ConcealmentState, "function");
  assert.equal(typeof removeSw25ConcealmentState, "function");

  let nextId = 0;
  const makeToggleActor = () => {
    const actor = {
      uuid: "Actor.toggle-target", name: "Toggle Target", effects: [],
      async createEmbeddedDocuments(type, documents) {
        const created = [];
        for (const document of documents) {
          const id = `toggle-effect-${++nextId}`;
          const effect = {
            id, type: document.type, system: document.system, name: document.name,
            img: document.img ?? null, statuses: document.statuses ?? [], flags: document.flags ?? {},
            uuid: `Actor.toggle-target.ActiveEffect.${id}`,
            getFlag(scope, key) { return this.flags?.[scope]?.[key]; },
            async delete() {
              const index = actor.effects.indexOf(effect);
              if (index !== -1) actor.effects.splice(index, 1);
              return effect;
            }
          };
          actor.effects.push(effect);
          created.push(effect);
        }
        return created;
      }
    };
    return actor;
  };

  const target = makeToggleActor();
  Object.setPrototypeOf(target, foundry.documents.Actor.prototype);

  // Absent + toggle → applied (true), the effect carries the state identity.
  const applied = await target.toggleStatusEffect("sneak");
  assert.equal(applied, true, "toggling an absent state applies it");
  assert.equal(target.effects.length, 1);
  assert.equal(target.effects[0].getFlag("sw25-taka", "concealmentState"), "sneak");
  assert.deepEqual([...target.effects[0].statuses], ["sneak"]);

  // Present + toggle → removed (false).
  const removed = await target.toggleStatusEffect("sneak");
  assert.equal(removed, false, "toggling a present state removes it");
  assert.equal(target.effects.length, 0);

  // Present + explicit active:true → true, no new effect (native no-change).
  await target.toggleStatusEffect("sneak", { active: true });
  const noChange = await target.toggleStatusEffect("sneak", { active: true });
  assert.equal(noChange, true, "an already-present state toggled active stays unchanged");
  assert.equal(target.effects.length, 1);

  // Absent + explicit active:false → undefined, no write (native contract).
  const removed2 = await target.toggleStatusEffect("sneak", { active: false });
  assert.equal(removed2, false, "explicit removal goes through the service too");
  const absentInactive = await target.toggleStatusEffect("sneak", { active: false });
  assert.equal(absentInactive, undefined, "removing an absent state changes nothing");
  assert.equal(target.effects.length, 0);

  // Non-catalog ids reach the original method untouched.
  const native = await target.toggleStatusEffect("dead", { active: true });
  assert.equal(native, "native", "non-concealment ids fall through to the original toggle");
  assert.equal(toggleCalls.length, 1, "exactly the native call happened");
  assert.equal(target.effects.length, 0, "no system effect was written for a core status");

  // Non-GM callers route through the relay (captured emission; the service
  // would have returned not-gm, so an emission proves the routing).
  game.user.isGM = false;
  game.users.activeGM = { id: "gm-user", active: true };
  const emissions = [];
  game.socket = { async emit(action, payload) { emissions.push({ action, payload }); } };
  const relayed = target.toggleStatusEffect("masking");
  for (let flush = 0; flush < 12; flush++) await Promise.resolve();
  assert.equal(emissions.length, 1, "the player's toggle became exactly one relay request");
  assert.equal(emissions[0].payload.operation, "apply");
  assert.equal(emissions[0].payload.request.actorUuid, "Actor.toggle-target");
  assert.equal(emissions[0].payload.request.family, "Masking");
  assert.deepEqual(emissions[0].payload.request.statuses, ["masking"]);
  assert.ok(emissions[0].payload.request.concealment, "the concealment payload rides the relayed application");
  assert.equal(target.effects.length, 0, "nothing was written locally by the requester");
  relayed.catch(() => {}); // settles only on a real GM ack; the test ends before
  game.user.isGM = true;

  console.log("  task 6: token quick-assign affordance OK (palette + interception + relay)");
}

console.log("effects-concealment.test.mjs: OK (closed vocabulary, 5-state catalog, normalizer, describe)");
