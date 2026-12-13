// Sword World 2.5 - attack & feat restriction enforcement suite (Phase 5
// enforcement, Task 5).
//
// Wires the ATTACK/FEAT path of module/effects/restrictions.mjs (Task 2 query
// service) + module/effects/restriction-notices.mjs (Task 3 notices) into
// module/combat/attack-resolution.mjs (characterWeaponAttackFlow /
// monsterWeaponAttackFlow) and module/rules/feat-actions.mjs
// (executeFeatAction):
//   - `sw25CombatActionBlock(actor, kind)` — the pure decision helper: the
//     blocking service entry for kind "attack"/"feat", or null. Facet
//     `attack` blocks both kinds and the broad `act` (cannotAct) blocks both;
//     berserk (spellcast-only) blocks neither and prone blocks nothing. The
//     enforceActionRestrictions gate lives inside the service: with it OFF
//     every facet is null and nothing is ever blocked.
//   - Each guarded body checks FIRST (before any dialog, roll or damage):
//     report the block (toast + whisper), offer the GM-only override, and on
//     a confirmed override continue the flow normally (the override helper
//     posts its own public note). No bypass flag exists here — the guard
//     sits once at flow entry and nothing downstream re-checks.
//
// Scope: sw25CombatActionBlock with fake actors (the restrictions-cast.test.mjs
// fake-actor style, conditions as sw25Effect stubs with `system.condition`),
// the executeFeatAction guard's actor canonicalization (final-review M1:
// behavioral, with an injected executor map — the notice flow itself needs a
// live client and is exercised in-world), plus source scans of the three
// guarded bodies (the ui-integration.test.mjs convention). Cast enforcement is
// restrictions-cast.test.mjs (Task 4); movement is Task 6. handleAction
// (side-initiative) is turn control only and is pinned UNTOUCHED.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const { sw25CombatActionBlock } = await import("../module/effects/restrictions.mjs");
const { executeFeatAction } = await import("../module/rules/feat-actions.mjs");

// ── Fixtures (the restrictions-cast.test.mjs fake-actor style) ───────────────

let nextEffectId = 1;

// A fake actor exposing only the surface the query service reads: `effects`
// (conditions arrive as sw25Effect stubs with `system.condition`, the same
// shape restrictions-service.test.mjs uses) and no `statuses` (native token
// statuses are absent on plain stubs).
function makeActor({ id, name, conditions = [] } = {}) {
  return {
    id,
    name: name ?? id,
    type: "character",
    effects: conditions.map(([condition, effectName]) => ({
      id: `ef-${nextEffectId++}`,
      name: effectName ?? condition,
      system: { condition }
    }))
  };
}

// ── 1-4. Condition-restricted actors: the attack/feat mapping ────────────────

{
  delete globalThis.game;

  // 1. Asleep: cannotAct fills the attack facet — blocked for BOTH kinds.
  const sleeper = makeActor({ id: "sleeper", name: "Sleeper", conditions: [["asleep", "Sleep Cloud"]] });
  const attackBlock = sw25CombatActionBlock(sleeper, "attack");
  assert.ok(attackBlock, "an asleep actor's attack is blocked");
  assert.ok(attackBlock.reason.includes("Asleep (condition)"), "the blocked attack names the service reason");
  assert.equal(attackBlock.facet, "attack", "the blocking entry is the attack-facet entry");
  assert.ok("sourceId" in attackBlock, "the entry names its source effect (or null)");
  const featBlock = sw25CombatActionBlock(sleeper, "feat");
  assert.ok(featBlock, "an asleep actor's feat is blocked");
  assert.ok(featBlock.reason.includes("Asleep (condition)"), "the blocked feat names the service reason");

  // 2. Prone blocks NOTHING (no SW25_CONDITION_RESTRICTIONS entry).
  const prone = makeActor({ id: "prone", name: "Prone", conditions: [["prone", "Prone"]] });
  assert.equal(sw25CombatActionBlock(prone, "attack"), null, "prone never blocks an attack");
  assert.equal(sw25CombatActionBlock(prone, "feat"), null, "prone never blocks a feat");

  // 3. Berserk fights fine (cannotCastSpells fills spellcast ONLY).
  const berserker = makeActor({ id: "berserker", name: "Berserker", conditions: [["berserk", "Berserk"]] });
  assert.equal(sw25CombatActionBlock(berserker, "attack"), null, "berserk never blocks an attack");
  assert.equal(sw25CombatActionBlock(berserker, "feat"), null, "berserk never blocks a feat");

  // 4. Paralyzed: cannotAct ⇒ both kinds blocked.
  const paralyzed = makeActor({ id: "paralyzed", name: "Paralyzed", conditions: [["paralyzed", "Paralysis"]] });
  assert.ok(sw25CombatActionBlock(paralyzed, "attack"), "a paralyzed actor's attack is blocked");
  assert.ok(sw25CombatActionBlock(paralyzed, "feat"), "a paralyzed actor's feat is blocked");

  console.log("1-4. asleep/paralyzed block both kinds; prone and berserk block neither");
}

// ── 4b. Stored {facet:"feat"} payload: blocks the FEAT dispatch only ─────────
//
// Spec §1/§3 (fix r1): the `feat` facet is a real enforcement facet — the
// feat action dispatch validates it. An authored "cannot perform feats"
// payload must never be silently unenforced.

{
  delete globalThis.game;
  const bound = {
    id: "feat-bound",
    name: "Feat Bound",
    type: "character",
    effects: [{
      id: "ef-feat-payload",
      name: "Grip of the Trickster",
      system: { restriction: { facet: "feat" } }
    }]
  };
  const featBlock = sw25CombatActionBlock(bound, "feat");
  assert.ok(featBlock, "a stored feat-facet payload blocks the feat dispatch");
  assert.equal(featBlock.facet, "feat", "the blocking entry is the feat-facet entry");
  assert.equal(featBlock.reason, "Grip of the Trickster", "the reason is the forbidding effect's name");
  assert.equal(featBlock.sourceId, "ef-feat-payload", "the sourceId is the carrying effect");
  assert.equal(sw25CombatActionBlock(bound, "attack"), null, "the feat facet never blocks an attack");
  console.log("4b. a stored {facet:\"feat\"} payload blocks feats (reason/sourceId from the effect) but never attacks");
}

// ── 4c. The feat guard consults the BASE actor (final-review M1) ─────────────
//
// The attack flows canonicalize with resolveSw25BaseActor ONCE at the top
// (attack-resolution.mjs — "an unlinked token's synthetic view never owns
// ledger/effect reads"); executeFeatAction must match: guard, report and
// executor context all act on the BASE Actor the effect system owns, never
// the raw sheet actor.

{
  delete globalThis.game;
  // The BASE world Actor owns the restriction payload (the sw25Effect system
  // keeps every system effect on the persistent base Actor).
  const base = {
    id: "feat-base",
    name: "Feat Base",
    type: "character",
    effects: [{
      id: "ef-feat-base",
      name: "Grip of the Trickster",
      system: { restriction: { facet: "feat" } }
    }]
  };
  // A synthetic token view of `base` (isToken: true, no effects of its own).
  const synthetic = {
    isToken: true,
    id: "feat-base",
    name: "Feat Synthetic",
    type: "character",
    token: { actorId: "feat-base" },
    effects: []
  };
  globalThis.game = {
    actors: { get: id => (id === "feat-base" ? base : null) },
    settings: { get: () => true }
  };
  let executorCalls = 0;

  // Guard: the restriction lives ONLY on the base actor, so the dispatch from
  // the synthetic view must still be blocked.
  const blocked = await executeFeatAction(
    { item: { name: "Wordbreak" }, actionId: "wordbreak", actor: synthetic },
    { executors: { wordbreak: async () => { executorCalls += 1; return { ok: true }; } } }
  );
  assert.equal(blocked.code, "action-restricted", "the feat guard blocks on the BASE actor's payload");
  assert.equal(blocked.restriction.sourceId, "ef-feat-base", "the blocking entry comes from the base actor's effect");
  assert.equal(executorCalls, 0, "a blocked dispatch never reaches the executor");

  // Executor context: with the base actor unrestricted, the dispatch reaches
  // the executor carrying the BASE actor — never the synthetic view.
  const unrestrictedBase = {
    id: "feat-base-free",
    name: "Feat Base Free",
    type: "character",
    effects: []
  };
  const syntheticFree = {
    isToken: true,
    id: "feat-base-free",
    name: "Feat Synthetic Free",
    type: "character",
    token: { actorId: "feat-base-free" },
    effects: []
  };
  globalThis.game = {
    actors: { get: id => (id === "feat-base-free" ? unrestrictedBase : null) },
    settings: { get: () => true }
  };
  let receivedContext = null;
  const dispatched = await executeFeatAction(
    { item: { name: "Wordbreak" }, actionId: "wordbreak", actor: syntheticFree },
    { executors: { wordbreak: async context => { receivedContext = context; return { ok: true }; } } }
  );
  assert.equal(dispatched.ok, true, "an unrestricted base actor dispatches normally");
  assert.strictEqual(receivedContext.actor, unrestrictedBase, "the executor acts on the BASE actor, not the synthetic view");

  delete globalThis.game;
  console.log("4c. the feat guard and the executor consult the BASE actor (resolveSw25BaseActor), never the raw sheet actor");
}

// ── 5. Awake actor, no effects: nothing is ever blocked ──────────────────────

{
  delete globalThis.game;
  const awake = makeActor({ id: "awake", name: "Awake" });
  assert.equal(sw25CombatActionBlock(awake, "attack"), null, "an unrestricted actor may attack");
  assert.equal(sw25CombatActionBlock(awake, "feat"), null, "an unrestricted actor may perform feats");
  console.log("5. an actor without effects is blocked for neither kind");
}

// ── 6. Setting OFF: the asleep actor acts normally (bound settings read) ─────

{
  // T2/T4 regression convention: `game.settings.get` is invoked as a BOUND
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
  const sleeper = makeActor({ id: "sleeper-off", name: "Sleeper Off", conditions: [["asleep", "Sleep Cloud"]] });
  assert.equal(sw25CombatActionBlock(sleeper, "attack"), null, "with enforcement OFF the asleep attack passes");
  assert.equal(sw25CombatActionBlock(sleeper, "feat"), null, "with enforcement OFF the asleep feat passes");
  assert.equal(reads.length, 2, "the setting is read once per call");
  assert.strictEqual(reads[0].thisArg, globalThis.game.settings,
    "game.settings.get must be called as a method of game.settings, never detached");
  assert.deepEqual(
    { namespace: reads[0].namespace, key: reads[0].key },
    { namespace: "sw25-taka", key: "enforceActionRestrictions" }
  );
  delete globalThis.game;
  console.log("6. with enforceActionRestrictions OFF the asleep actor is blocked for neither kind (bound settings read)");
}

// ── 7. Purity: no actor mutation; repeated calls are stable ──────────────────

{
  delete globalThis.game;
  const paralyzed = makeActor({ id: "purity", name: "Purity", conditions: [["paralyzed", "Paralysis"]] });
  const snapshot = structuredClone(paralyzed);
  const first = sw25CombatActionBlock(paralyzed, "attack");
  const second = sw25CombatActionBlock(paralyzed, "attack");
  assert.deepEqual(paralyzed, snapshot, "the actor is never mutated");
  assert.deepEqual(first, second, "repeated calls return equal entries");
  assert.notEqual(first, second, "each call returns fresh objects");
  console.log("7. sw25CombatActionBlock is pure: no mutation, stable repeated results");
}

// ── 8. Wiring scan (the ui-integration convention) ───────────────────────────
//
// Both attack-flow bodies AND executeFeatAction reference the decision helper,
// the report helper and the override helper — with the guard placed FIRST
// (before any dialog / dispatch) and the action text uniform
// ("attack with <name>" / "perform feat <name>").

{
  const root = new URL("..", import.meta.url).href;
  const read = rel => readFile(new URL(rel, root), "utf8");
  const attackResolution = await read("module/combat/attack-resolution.mjs");
  const featActions = await read("module/rules/feat-actions.mjs");

  const bodyOf = (source, startMarker, endMarker) => {
    const start = source.indexOf(startMarker);
    assert.ok(start >= 0, `${startMarker} exists`);
    const end = endMarker === null ? source.length : source.indexOf(endMarker, start);
    assert.ok(end > start, `${startMarker} body is delimited`);
    return source.slice(start, end);
  };

  const cases = [
    {
      label: "characterWeaponAttackFlow",
      body: bodyOf(attackResolution, "export async function characterWeaponAttackFlow", "const isGunLikeWeapon"),
      firstDialog: "openTargetSelectionDialog(",
      actionText: "attack with ${weapon?.name",
      blockedShape: 'status: "restricted"'
    },
    {
      label: "monsterWeaponAttackFlow",
      body: bodyOf(attackResolution, "export async function monsterWeaponAttackFlow", null),
      firstDialog: "await promptModifiers",
      actionText: "attack with ${style?.style",
      blockedShape: 'status: "restricted"'
    },
    {
      label: "executeFeatAction",
      body: bodyOf(featActions, "export async function executeFeatAction", null),
      firstDialog: "return executor(context)",
      actionText: "perform feat ${item?.name",
      blockedShape: 'code: "action-restricted"'
    }
  ];

  for (const { label, body, firstDialog, actionText, blockedShape } of cases) {
    assert.ok(body.includes("sw25CombatActionBlock("), `${label} queries the decision helper`);
    assert.ok(body.includes("sw25ReportRestrictionBlock("), `${label} reports the restriction block`);
    assert.ok(body.includes("sw25MaybeOverrideForGM("), `${label} offers the GM-only override`);
    const guardAt = body.indexOf("sw25CombatActionBlock(");
    const dialogAt = body.indexOf(firstDialog);
    assert.ok(dialogAt > guardAt, `${label} guards BEFORE its first dialog/dispatch`);
    assert.ok(body.includes(actionText), `${label} names the action "${actionText.replace(/\$\{.*$/, "<name>")}"`);
    assert.ok(body.includes(blockedShape), `${label} returns the blocked shape (${blockedShape})`);
  }

  // Final-review M1: the feat guard canonicalizes like the attack flows —
  // resolveSw25BaseActor once at the top, never the raw sheet actor.
  const featBody = cases[2].body;
  assert.ok(featBody.includes("resolveSw25BaseActor("), "executeFeatAction canonicalizes the actor before the guard");
  assert.ok(!/sw25CombatActionBlock\(\s*context\.actor/.test(featBody), "the feat guard never reads the raw sheet actor");

  // The service exports the helper and maps BOTH blocking facets.
  const restrictionsSource = await read("module/effects/restrictions.mjs");
  const helperStart = restrictionsSource.indexOf("export function sw25CombatActionBlock");
  assert.ok(helperStart >= 0, "sw25CombatActionBlock is exported from the service");
  const helperBody = restrictionsSource.slice(helperStart);
  assert.ok(helperBody.includes("restrictions.attack"), "the attack facet blocks both kinds");
  assert.ok(helperBody.includes("restrictions.act"), "the broad act facet blocks both kinds");
  assert.ok(helperBody.includes("restrictions.feat"), "the feat facet blocks the feat dispatch (fix r1)");

  // Turn control is NEVER blocked (user-amended spec): handleAction
  // (side-initiative) carries no action-restriction guard.
  const sideInitiative = await read("module/combat/side-initiative.mjs");
  assert.ok(!sideInitiative.includes("sw25CombatActionBlock"), "handleAction (turn control) is never restriction-guarded");

  console.log("8. wiring scan: helper + report + override in all three bodies, guards first, side-initiative untouched");
}

console.log("restrictions-actions.test.mjs: OK — attack & feat restriction enforcement (sw25CombatActionBlock mapping, prone/berserk exemptions, setting OFF, purity, flow + feat wiring) assertions passed.");
