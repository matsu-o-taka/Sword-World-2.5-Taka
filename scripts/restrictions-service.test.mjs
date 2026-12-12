// Sword World 2.5 - restriction query service suite (Phase 5 enforcement,
// Task 2).
//
// Exercises the query layer of module/effects/restrictions.mjs in a headless
// process: `sw25ActorRestrictions(actor)` answers "what may this actor not do
// right now, and why" by merging (a) active conditions evaluated through
// sw25ConditionState + SW25_CONDITION_RESTRICTIONS and (b) each enabled
// effect's stored `system.restriction` payload validated with the Task 1
// validator (docs/superpowers/specs/2026-12-12-phase5-restrictions-enforcement-design.md).
// The berserk row of the condition table (cannotCastSpells, fights normally)
// and the read-path tolerance contract (a malformed stored payload never
// throws; it is skipped and surfaced through sw25RestrictionRepairReport)
// are pinned here too.
//
// Scope: per-facet entries (facet/reason/sourceId/mode/moveLimitMeters), the
// most-restrictive-wins merge, condition vs payload reasons, the
// enforceActionRestrictions setting gate (with the `typeof game` fallback
// that keeps Node runs ON), and purity of the query. No enforcement hook,
// notice or movement math belongs to this suite.

import assert from "node:assert/strict";

const restrictions = await import("../module/effects/restrictions.mjs");
const { SW25_RESTRICTION_FACETS, sw25ActorRestrictions, sw25RestrictionRepairReport } = restrictions;
const { SW25_CONDITION_LABELS } = await import("../module/effects/conditions.mjs");

// ── Mock helpers ─────────────────────────────────────────────────────────────

// The service reads the setting through `game.settings.get` guarded by
// `typeof game !== "undefined"`; removing the global exercises the fallback
// (restrictions ON), installing a stub exercises the read path itself.
function useGameSettings(get) {
  globalThis.game = { settings: { get } };
}
function clearGame() {
  delete globalThis.game;
}

let nextEffectId = 1;
function effect(data = {}) {
  const stub = {
    id: data.id ?? `ef-${nextEffectId++}`,
    name: data.name ?? "Test Effect",
    system: data.system ?? {}
  };
  if (data.disabled !== undefined) stub.disabled = data.disabled;
  return stub;
}

// ── 1. Asleep condition: the full cannot-act bundle ──────────────────────────

{
  clearGame();
  const actor = {
    id: "actor-asleep",
    effects: [effect({ id: "ef-sleep", name: "Sleep Cloud", system: { condition: "asleep" } })]
  };
  const r = sw25ActorRestrictions(actor);

  assert.deepEqual(r.spellcast, { facet: "spellcast", reason: "Asleep (condition)", sourceId: "ef-sleep" });
  assert.deepEqual(r.act, { facet: "act", reason: "Asleep (condition)", sourceId: "ef-sleep" });
  assert.deepEqual(r.attack, { facet: "attack", reason: "Asleep (condition)", sourceId: "ef-sleep" });
  assert.deepEqual(r.move, { facet: "move", mode: "immobile", reason: "Asleep (condition)", sourceId: "ef-sleep" });

  // Condition-derived reasons carry the catalog label and the "(condition)"
  // suffix; the sourceId is the effect carrying the condition.
  assert.equal(SW25_CONDITION_LABELS.asleep, "Asleep");
  for (const facet of ["spellcast", "act", "attack", "move"]) {
    assert.ok(r[facet].reason.endsWith("(condition)"), `${facet} reason is condition-derived`);
  }

  // Untouched facets stay null.
  assert.equal(r.longCheck, null);
  assert.equal(r.feat, null);
}

// ── 2. Payload-derived limited move (awake actor) ────────────────────────────

{
  clearGame();
  const actor = {
    id: "actor-bound",
    effects: [effect({
      id: "ef-bind",
      name: "Bind Operation",
      system: { restriction: { facet: "move", mode: "limited", moveLimitMeters: 4 } }
    })]
  };
  const r = sw25ActorRestrictions(actor);

  assert.deepEqual(r.move, {
    facet: "move", mode: "limited", moveLimitMeters: 4,
    reason: "Bind Operation", sourceId: "ef-bind"
  });
  assert.equal(r.spellcast, null);
  assert.equal(r.attack, null);
  assert.equal(r.act, null);
  assert.equal(r.longCheck, null);
  assert.equal(r.feat, null);
  assert.deepEqual(sw25RestrictionRepairReport(actor), []);
}

// ── 3. Berserk: cannot cast, still fights ────────────────────────────────────

{
  clearGame();
  const actor = {
    id: "actor-berserk",
    effects: [effect({ id: "ef-berserk", name: "Berserk", system: { condition: "berserk" } })]
  };
  const r = sw25ActorRestrictions(actor);

  assert.deepEqual(r.spellcast, { facet: "spellcast", reason: "Berserk (condition)", sourceId: "ef-berserk" });
  assert.equal(r.attack, null, "berserk does not block attacks");
  assert.equal(r.act, null, "berserk does not block actions");
  assert.equal(r.move, null);
}

// ── 4. Malformed stored payload: skipped + repair report, never throws ──────

{
  clearGame();
  const actor = {
    id: "actor-broken",
    effects: [effect({ id: "ef-bad", name: "Broken Binding", system: { restriction: { facet: "teleport" } } })]
  };
  const r = sw25ActorRestrictions(actor);
  for (const facet of SW25_RESTRICTION_FACETS) {
    assert.equal(r[facet], null, `a malformed payload must not restrict ${facet}`);
  }

  const report = sw25RestrictionRepairReport(actor);
  assert.equal(report.length, 1);
  assert.equal(report[0].sourceId, "ef-bad");
  assert.deepEqual(report, [{ sourceId: "ef-bad", problem: "Malformed restriction payload (unknown-facet)" }]);
}

// ── 5. Setting forced OFF: everything null, report empty ─────────────────────

{
  useGameSettings((namespace, key) => (key === "enforceActionRestrictions" ? false : undefined));
  const actor = {
    id: "actor-off",
    effects: [
      effect({ id: "ef-bind", name: "Bind Operation", system: { restriction: { facet: "move", mode: "limited", moveLimitMeters: 4 } } }),
      effect({ id: "ef-sleep", name: "Sleep Cloud", system: { condition: "asleep" } }),
      effect({ id: "ef-bad", name: "Broken Binding", system: { restriction: { facet: "teleport" } } })
    ]
  };
  const r = sw25ActorRestrictions(actor);
  for (const facet of SW25_RESTRICTION_FACETS) {
    assert.equal(r[facet], null, `with the setting off, ${facet} is never restricted`);
  }
  assert.deepEqual(sw25RestrictionRepairReport(actor), []);
  clearGame();
}

// ── 6. Most restrictive wins: unconscious beats a limited-move payload ──────

{
  clearGame();
  const actor = {
    id: "actor-both",
    effects: [
      effect({ id: "ef-unc", name: "Knockout", system: { condition: "unconscious" } }),
      effect({ id: "ef-bind", name: "Bind Operation", system: { restriction: { facet: "move", mode: "limited", moveLimitMeters: 4 } } })
    ]
  };
  const r = sw25ActorRestrictions(actor);
  assert.deepEqual(r.move, { facet: "move", mode: "immobile", reason: "Unconscious (condition)", sourceId: "ef-unc" });
}

// ── 7. No effects, no conditions: all six facets null ────────────────────────

{
  clearGame();
  for (const actor of [{ id: "actor-clean", effects: [] }, { id: "actor-bare" }]) {
    const r = sw25ActorRestrictions(actor);
    for (const facet of SW25_RESTRICTION_FACETS) {
      assert.equal(r[facet], null, `a clean actor keeps ${facet} null`);
    }
    assert.deepEqual(Object.keys(r), ["spellcast", "attack", "act", "move", "longCheck", "feat"]);
    assert.deepEqual(sw25RestrictionRepairReport(actor), []);
  }
}

// ── 8. Purity: equal results, no actor mutation, fresh entries ───────────────

{
  clearGame();
  const actor = {
    id: "actor-pure",
    effects: [
      effect({ id: "ef-asleep", name: "Sleep Cloud", system: { condition: "asleep" } }),
      effect({ id: "ef-bind", name: "Bind Operation", system: { restriction: { facet: "move", mode: "limited", moveLimitMeters: 4 } } })
    ]
  };
  const snapshot = structuredClone(actor);
  const first = sw25ActorRestrictions(actor);
  const second = sw25ActorRestrictions(actor);

  assert.deepEqual(first, second, "the same actor queries equal");
  assert.notStrictEqual(first, second, "each query returns a fresh result object");
  assert.deepEqual(actor, snapshot, "the actor is never mutated");

  // Mutating a returned entry cannot leak into the next query.
  first.move.mode = "limited";
  assert.equal(sw25ActorRestrictions(actor).move.mode, "immobile");
  assert.deepEqual(actor, snapshot);
}

// ── 9. Derived rules (same service, untested edges) ──────────────────────────

{
  clearGame();

  // 9a. The settings read path: the service asks the exact namespace/key and
  //     honors an explicit true.
  const calls = [];
  useGameSettings((namespace, key) => { calls.push({ namespace, key }); return true; });
  const onActor = {
    effects: [effect({ id: "ef-weak", name: "Curse of Weakness", system: { restriction: { facet: "attack" } } })]
  };
  const on = sw25ActorRestrictions(onActor);
  assert.deepEqual(calls, [{ namespace: "sw25-taka", key: "enforceActionRestrictions" }]);
  assert.deepEqual(on.attack, { facet: "attack", reason: "Curse of Weakness", sourceId: "ef-weak" });
  clearGame();

  // 9b. Effect container tolerance (raw ES Map + Collection `contents`),
  //     mirroring prepareSw25EffectiveValues; disabled effects contribute
  //     nothing. (A raw ES Map is exercised through the payload walker; the
  //     condition reader's own iteration is conditions.mjs' concern — real
  //     Foundry Collections override the Map iterator to yield values, so
  //     both paths agree on live documents.)
  const mapActor = {
    id: "actor-map",
    effects: new Map([
      ["ef-1", effect({ id: "ef-1", name: "Web", system: { restriction: { facet: "attack" } } })],
      ["ef-2", effect({ id: "ef-2", name: "Disabled Bind", disabled: true, system: { restriction: { facet: "move", mode: "limited", moveLimitMeters: 4 } } })],
      ["ef-3", effect({ id: "ef-3", name: "Broken Binding", system: { restriction: { facet: "nope" } } })]
    ])
  };
  const fromMap = sw25ActorRestrictions(mapActor);
  assert.deepEqual(fromMap.attack, { facet: "attack", reason: "Web", sourceId: "ef-1" });
  assert.equal(fromMap.move, null, "a disabled effect never restricts");
  assert.deepEqual(sw25RestrictionRepairReport(mapActor), [
    { sourceId: "ef-3", problem: "Malformed restriction payload (unknown-facet)" }
  ]);

  const contentsActor = {
    id: "actor-contents",
    effects: { contents: [effect({ id: "ef-silence", name: "Silence", system: { restriction: { facet: "spellcast" } } })] }
  };
  assert.equal(sw25ActorRestrictions(contentsActor).spellcast.sourceId, "ef-silence");

  // 9c. Equal severity, first source wins; conditions are evaluated in
  //     catalog order regardless of effect order.
  const orderActor = {
    effects: [
      effect({ id: "ef-paralyzed", name: "Paralysis", system: { condition: "paralyzed" } }),
      effect({ id: "ef-unc", name: "Knockout", system: { condition: "unconscious" } })
    ]
  };
  const ordered = sw25ActorRestrictions(orderActor);
  assert.equal(ordered.act.sourceId, "ef-unc", "unconscious precedes paralyzed in the catalog");
  assert.equal(ordered.act.reason, "Unconscious (condition)");

  // 9d. A condition known only through a native token status has no effect
  //     id: the entry stays usable with a null sourceId.
  const nativeActor = { effects: [], statuses: { unconscious: true } };
  const native = sw25ActorRestrictions(nativeActor);
  assert.equal(native.act.reason, "Unconscious (condition)");
  assert.equal(native.act.sourceId, null);

  // 9e. Payload entries never invent data: a note stays out of the query
  //     result, and the reserved facets pass through with the effect name.
  const noteActor = {
    effects: [effect({ id: "ef-note", name: "Cable Bound", system: { restriction: { facet: "move", mode: "immobile", note: "bound by cables" } } })]
  };
  assert.deepEqual(sw25ActorRestrictions(noteActor).move, {
    facet: "move", mode: "immobile", reason: "Cable Bound", sourceId: "ef-note"
  });
  const featActor = {
    effects: [effect({ id: "ef-feat", name: "Mind Blank", system: { restriction: { facet: "feat" } } })]
  };
  assert.deepEqual(sw25ActorRestrictions(featActor).feat, { facet: "feat", reason: "Mind Blank", sourceId: "ef-feat" });

  // 9f. Settings read contract: `game.settings.get` is invoked as a BOUND
  //     method. Foundry v14's ClientSettings.get asserts `this` through a
  //     private method, so a detached call (`const get = …; get(…)`) throws
  //     TypeError on every live read. The stub here is a plain function that
  //     fails unless `this` is the settings object it lives on.
  const boundReads = [];
  globalThis.game = {
    settings: {
      get: function (namespace, key) {
        boundReads.push({ thisArg: this, namespace, key });
        return true;
      }
    }
  };
  const boundActor = {
    effects: [effect({ id: "ef-attack-ban", name: "Curse of Weakness", system: { restriction: { facet: "attack" } } })]
  };
  const bound = sw25ActorRestrictions(boundActor);
  assert.deepEqual(bound.attack, { facet: "attack", reason: "Curse of Weakness", sourceId: "ef-attack-ban" });
  assert.equal(boundReads.length, 1);
  assert.strictEqual(boundReads[0].thisArg, globalThis.game.settings,
    "game.settings.get must be called as a method of game.settings, never detached");
  assert.deepEqual(
    { namespace: boundReads[0].namespace, key: boundReads[0].key },
    { namespace: "sw25-taka", key: "enforceActionRestrictions" }
  );
  clearGame();

  // 9g. Degenerate settings surfaces never throw: `game` present but
  //     `settings.get` missing or not a function falls back to ENABLED.
  globalThis.game = { settings: {} };
  assert.equal(sw25ActorRestrictions({ effects: [] }).attack, null);
  globalThis.game = { settings: { get: "not a function" } };
  assert.equal(sw25ActorRestrictions({ effects: [] }).attack, null);
  assert.deepEqual(sw25RestrictionRepairReport({ effects: [] }), []);
  clearGame();
}

console.log("restrictions-service.test.mjs: OK — restriction query service, berserk row, setting gate and read tolerance assertions passed.");
