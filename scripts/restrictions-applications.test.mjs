// Sword World 2.5 - curated spell restriction applications suite (Phase 5
// enforcement, Task 7).
//
// Wires the CURATED table module/rules/restriction-applications.mjs into the
// cast flow, mirroring how Phase 1 wired the condition applications:
//   - every table row passes validateSw25RestrictionPayload and carries a
//     non-empty citation (the workspace rule: rules from sources, not
//     memory — every citation below was verified against the printed page);
//   - Bind Operation (CR II p. 137) restricts the target's movement; the
//     verified mapping is the move facet's hard block (mode "immobile"):
//     the book prints NO meter budget — "Limited Move" is the movement type
//     defined (CR I p. 125) as "Do not change the area you occupy, and stay
//     where you are", and CR I p. 125 itself equates "cannot move" with
//     Limited Move for action purposes. A `limited` payload would need an
//     invented meter value (none is printed; the validator requires > 0).
//   - Distraction (CR II p. 178) forbids the TARGET from casting for the
//     duration ("the target cannot cast spells for the duration (but may
//     take any other action freely)") — the payload rides the effect created
//     on the target;
//   - the cast flow attaches the validated payload to the created effect's
//     `system.restriction` (EffectService write validation + echo storage);
//   - the query service reads stored payloads tolerating the schema
//     -materialized `null` subfields (Foundry v14.370 SchemaField fills
//     every missing subfield with its declared initial on create), while
//     genuinely malformed payloads stay skipped + reported.
//
// Scope: table shape + EffectService persistence + read tolerance + cast
// integration (the effects-condition-consumers.test.mjs style). The cast /
// attack / movement ENFORCEMENT of the payload is pinned by the Task 4-6
// suites and does not belong here.

import assert from "node:assert/strict";

// ── Global Foundry environment mock (before any module import; mirrors
//    scripts/effects-condition-consumers.test.mjs — the import graph must
//    evaluate headless) ─────────────────────────────────────────────────────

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
  utils: { escapeHTML: value => String(value), randomID: () => "restriction-test-id", deepClone: value => structuredClone(value) }
};

globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
globalThis.game = {
  user: { id: "gm", isGM: true, isOwner: true },
  items: { get: () => null }
};
globalThis.Hooks = { on() {} };
globalThis.CONST = { DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 } };

const {
  SW25_SPELL_RESTRICTION_APPLICATIONS,
  sw25SpellRestrictionFor
} = await import("../module/rules/restriction-applications.mjs");

const {
  validateSw25RestrictionPayload,
  sw25ActorRestrictions,
  sw25RestrictionRepairReport
} = await import("../module/effects/restrictions.mjs");

const { applySw25Effect } = await import("../module/effects/effect-service.mjs");

const {
  hasCastPersistentComponent,
  applyInstantXPersistentEffect
} = await import("../module/rules/spell-cast.mjs");

const { canonicalSpellName } = await import("../module/rules/spell-data.mjs");

console.log("=== Restriction applications: curated table shape, validation, citations ===");

{
  assert.ok(Object.keys(SW25_SPELL_RESTRICTION_APPLICATIONS).length >= 2,
    "the curated table carries at least the two verified M06/M07 spells");
  for (const [name, row] of Object.entries(SW25_SPELL_RESTRICTION_APPLICATIONS)) {
    const validation = validateSw25RestrictionPayload(row);
    assert.equal(validation.ok, true, `row "${name}" must pass the payload validator (got ${validation.code})`);
    assert.equal(typeof row.citation, "string", `row "${name}" carries a citation string`);
    assert.ok(row.citation.trim() !== "", `row "${name}" citation is non-empty`);
    // Same keying convention as the condition applications table: the key IS
    // the canonical lowercase spell name (⏩/△ stripped).
    assert.equal(name, canonicalSpellName(name).name.trim().toLocaleLowerCase(),
      `row key "${name}" is the canonical lowercase spell name`);
  }

  // Bind Operation (CR II p. 137, verified): movement restricted, NO meter
  // budget printed — the hard-block mapping is documented in the module
  // header and the task report.
  const bindRow = SW25_SPELL_RESTRICTION_APPLICATIONS["bind operation"];
  assert.ok(bindRow, "the table has a Bind Operation row");
  assert.equal(bindRow.facet, "move");
  assert.equal(bindRow.mode, "immobile");
  assert.equal(bindRow.moveLimitMeters, undefined,
    "no meter budget is invented: the printed rule states none (CR II p. 137 + CR I p. 125)");
  assert.ok(bindRow.citation.includes("Core Rulebook II p. 137"));

  // Distraction (CR II p. 178, verified): the TARGET cannot cast spells.
  const distractionRow = SW25_SPELL_RESTRICTION_APPLICATIONS.distraction;
  assert.ok(distractionRow, "the table has a Distraction row");
  assert.equal(distractionRow.facet, "spellcast");
  assert.equal(distractionRow.mode, undefined,
    "mode exists only inside move payloads");
  assert.ok(distractionRow.citation.includes("Core Rulebook II p. 178"));
}

console.log("=== Restriction applications: frozen table, fresh accessor copies ===");

{
  assert.ok(Object.isFrozen(SW25_SPELL_RESTRICTION_APPLICATIONS), "the table is frozen");
  for (const name of Object.keys(SW25_SPELL_RESTRICTION_APPLICATIONS)) {
    assert.ok(Object.isFrozen(SW25_SPELL_RESTRICTION_APPLICATIONS[name]), `row "${name}" is frozen`);
  }
  assert.throws(() => {
    SW25_SPELL_RESTRICTION_APPLICATIONS.distraction = { facet: "attack", citation: "x" };
  }, TypeError, "mutating the table throws in strict mode");

  // The accessor returns a fresh validated payload each call; mutating the
  // copy never corrupts the curated source data.
  const payload = sw25SpellRestrictionFor("Bind Operation");
  assert.deepEqual(payload, { facet: "move", mode: "immobile" });
  payload.mode = "limited";
  assert.equal(sw25SpellRestrictionFor("Bind Operation").mode, "immobile",
    "the accessor never hands out the stored row");

  // Canonicalization matches the condition table's: action markers and case
  // are stripped; unknown/empty names resolve to null.
  assert.deepEqual(sw25SpellRestrictionFor("⏩Distraction"), { facet: "spellcast" },
    "the leading ⏩ marker is canonicalized away");
  assert.deepEqual(sw25SpellRestrictionFor("BIND OPERATION"), { facet: "move", mode: "immobile" });
  assert.equal(sw25SpellRestrictionFor("Sleep Cloud"), null,
    "condition-covered spells are not restriction rows");
  assert.equal(sw25SpellRestrictionFor(""), null);
  assert.equal(sw25SpellRestrictionFor(null), null);
}

console.log("=== Restriction applications: cast-flow + EffectService wiring (source scan) ===");

{
  const { readFile } = await import("node:fs/promises");
  const spellCast = await readFile(new URL("../module/rules/spell-cast.mjs", import.meta.url), "utf8");

  // The persistent-component gate opens for curated restriction spells.
  const gateStart = spellCast.indexOf("export function hasCastPersistentComponent");
  const gateEnd = spellCast.indexOf("export async function resolveCastImmediateComponents");
  assert.ok(gateStart >= 0 && gateEnd > gateStart, "hasCastPersistentComponent exists");
  const gateBlock = spellCast.slice(gateStart, gateEnd);
  assert.match(gateBlock, /sw25SpellRestrictionFor\s*\(/,
    "hasCastPersistentComponent consults the curated restriction table");

  // The application payload (the same block that attaches `conditions`)
  // attaches the restriction payload for the created effect.
  const applyStart = spellCast.indexOf("export async function applyInstantXPersistentEffect");
  const applyEnd = spellCast.indexOf("const INSTANT_X_IMMEDIATE_HANDLERS");
  assert.ok(applyStart >= 0 && applyEnd > applyStart, "applyInstantXPersistentEffect exists");
  const applyBlock = spellCast.slice(applyStart, applyEnd);
  assert.match(applyBlock, /sw25SpellRestrictionFor\s*\(/,
    "the cast-flow consumption point reads the curated restriction table (via its accessor)");
  assert.match(applyBlock, /restriction:\s*spellRestriction/,
    "the application payload carries the restriction field onto the created effect");

  // The EffectService validates the authored payload on write and stamps the
  // echo into the created effect's system (system.restriction).
  const service = await readFile(new URL("../module/effects/effect-service.mjs", import.meta.url), "utf8");
  const svcStart = service.indexOf("export async function applySw25Effect");
  const svcEnd = service.indexOf("function findSw25Effect");
  assert.ok(svcStart >= 0 && svcEnd > svcStart, "applySw25Effect exists");
  const svcBlock = service.slice(svcStart, svcEnd);
  assert.match(svcBlock, /validateSw25RestrictionPayload\s*\(/,
    "the EffectService write path validates the restriction payload");
  const systemStart = svcBlock.indexOf("const rawSystem = {");
  const systemEnd = svcBlock.indexOf("};", systemStart);
  assert.ok(systemStart >= 0 && systemEnd > systemStart, "the rawSystem block exists");
  const rawSystemBlock = svcBlock.slice(systemStart, systemEnd);
  assert.match(rawSystemBlock, /^\s*restriction,\s*$/m,
    "the created system carries the restriction field (system.restriction)");

  const tableModule = await readFile(new URL("../module/rules/restriction-applications.mjs", import.meta.url), "utf8");
  assert.match(tableModule, /export const SW25_SPELL_RESTRICTION_APPLICATIONS = Object\.freeze\(/,
    "the curated table module exports the frozen table");
}

console.log("=== Restriction applications: EffectService write validation + echo storage ===");

const created = [];
let nextEffectNumber = 0;
const makeTarget = () => {
  const actor = {
    uuid: "Actor.target",
    name: "Target",
    effects: [],
    created: [],
    deleted: [],
    async createEmbeddedDocuments(type, documents) {
      assert.equal(type, "ActiveEffect");
      const createdDocuments = documents.map(document => {
        const id = `created-${++nextEffectNumber}`;
        return { ...document, id, uuid: `Actor.target.ActiveEffect.${id}` };
      });
      actor.created.push(...createdDocuments);
      created.push(...createdDocuments);
      actor.effects.push(...createdDocuments.map(document => ({
        id: document.id,
        type: "sw25Effect",
        system: document.system
      })));
      return createdDocuments;
    },
    async deleteEmbeddedDocuments(type, ids) {
      assert.equal(type, "ActiveEffect");
      actor.deleted.push(...ids);
      actor.effects = actor.effects.filter(effect => !ids.includes(effect.id));
      return ids;
    }
  };
  return actor;
};

{
  // A valid hand-authored payload persists as the validator's echo.
  const authored = await applySw25Effect(makeTarget(), {
    family: "Custom Restraint",
    rank: 0,
    cast: { successValue: 0 },
    successValueSource: "none",
    restriction: { facet: "move", mode: "limited", moveLimitMeters: 4 }
  });
  assert.equal(authored.ok, true, JSON.stringify(authored));
  assert.deepEqual(created.at(-1).system.restriction, { facet: "move", mode: "limited", moveLimitMeters: 4 },
    "the stored system.restriction is the validated echo");

  // An application without a restriction stamps the schema initial (null).
  const plain = await applySw25Effect(makeTarget(), {
    family: "Plain Effect",
    rank: 0,
    cast: { successValue: 0 },
    successValueSource: "none"
  });
  assert.equal(plain.ok, true, JSON.stringify(plain));
  assert.equal(created.at(-1).system.restriction, null,
    "an application without a restriction stores no payload");

  // An invalid authored payload rejects the application (nothing written):
  // the write path keeps the Task 1 strictness, including authored nulls.
  const countBefore = created.length;
  const rejected = await applySw25Effect(makeTarget(), {
    family: "Bad Restraint",
    rank: 0,
    cast: { successValue: 0 },
    successValueSource: "none",
    restriction: { facet: "teleport" }
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, "unknown-facet");
  const nullLimit = await applySw25Effect(makeTarget(), {
    family: "Bad Restraint",
    rank: 0,
    cast: { successValue: 0 },
    successValueSource: "none",
    restriction: { facet: "move", mode: "limited", moveLimitMeters: null }
  });
  assert.equal(nullLimit.ok, false, "an authored null limit stays a write-path violation");
  assert.equal(nullLimit.code, "invalid-limit");
  assert.equal(created.length, countBefore, "a rejected restriction writes nothing");
}

console.log("=== Restriction applications: read tolerance for schema-materialized nulls ===");

let nextRestrictionEffectId = 1;
const makeRestrictedActor = (effectName, restriction) => ({
  name: effectName,
  effects: [{
    id: `ef-${nextRestrictionEffectId++}`,
    name: effectName,
    system: { restriction }
  }]
});

{
  // Foundry v14.370 materializes every missing SchemaField subfield with its
  // declared initial (null) when the document is created; a payload stored as
  // the validator's two-key echo therefore reads back with explicit nulls.
  const materialized = makeRestrictedActor("Bind Operation", {
    facet: "move", mode: "immobile", moveLimitMeters: null, note: null
  });
  const move = sw25ActorRestrictions(materialized).move;
  assert.ok(move, "a schema-materialized immobile payload still restricts movement");
  assert.equal(move.facet, "move");
  assert.equal(move.mode, "immobile");
  assert.equal(move.sourceId, materialized.effects[0].id);
  assert.deepEqual(sw25RestrictionRepairReport(materialized), [],
    "materialized nulls are absent data, never a repair-report problem");

  const spellcastMaterialized = makeRestrictedActor("Distraction", {
    facet: "spellcast", mode: null, moveLimitMeters: null, note: null
  });
  const spellcast = sw25ActorRestrictions(spellcastMaterialized).spellcast;
  assert.ok(spellcast, "a schema-materialized spellcast payload still restricts casting");
  assert.equal(spellcast.facet, "spellcast");

  const limitedMaterialized = makeRestrictedActor("Custom Restraint", {
    facet: "move", mode: "limited", moveLimitMeters: 4, note: null
  });
  const limited = sw25ActorRestrictions(limitedMaterialized).move;
  assert.ok(limited, "a schema-materialized limited payload still clamps movement");
  assert.equal(limited.mode, "limited");
  assert.equal(limited.moveLimitMeters, 4);

  // The tolerance never accepts genuine violations: real values still reject.
  const numericLimit = makeRestrictedActor("Confused Restraint", {
    facet: "move", mode: "immobile", moveLimitMeters: 5, note: null
  });
  assert.equal(sw25ActorRestrictions(numericLimit).move, null,
    "a numeric limit on the immobile mode stays malformed (skipped)");
  assert.equal(sw25RestrictionRepairReport(numericLimit).length, 1,
    "the malformed payload is reported for GM review");

  const unknownFacet = makeRestrictedActor("Foreign Restraint", {
    facet: "teleport", note: null
  });
  assert.equal(sw25ActorRestrictions(unknownFacet).move, null);
  assert.equal(sw25RestrictionRepairReport(unknownFacet).length, 1);
}

console.log("=== Restriction applications: cast integration (curated spells only) ===");

{
  const spells = new Map([
    ["Item.bind-operation", { uuid: "Item.bind-operation", name: "Bind Operation", system: { duration: "3 minutes (18 r)", resistance: "Temporary" } }],
    ["Item.distraction", { uuid: "Item.distraction", name: "Distraction", system: { duration: "10 seconds (1 r)", resistance: "Neg" } }],
    ["Item.plain-buff", { uuid: "Item.plain-buff", name: "Plain Buff", system: { duration: "3 minutes (18 r)", resistance: "" } }]
  ]);
  globalThis.game = {
    ...globalThis.game,
    items: { get: uuid => spells.get(uuid) ?? null }
  };
  const actors = new Map();
  globalThis.fromUuid = async uuid => actors.get(uuid) ?? spells.get(uuid) ?? null;

  assert.equal(hasCastPersistentComponent(spells.get("Item.bind-operation")), true,
    "Bind Operation keeps its persistent component (M04 riders + curated restriction)");
  assert.equal(hasCastPersistentComponent(spells.get("Item.distraction")), true,
    "the curated restriction row opens the persistent-component gate for Distraction");
  assert.equal(hasCastPersistentComponent(spells.get("Item.plain-buff")), false,
    "an unregistered timed spell keeps creating nothing");

  const bindTarget = makeTarget();
  bindTarget.uuid = "Actor.bind";
  actors.set("Actor.bind", bindTarget);
  await applyInstantXPersistentEffect(bindTarget, {
    spellUuid: "Item.bind-operation",
    casterUuid: "Actor.caster",
    successValue: 0,
    successValueSource: "none"
  });
  assert.equal(bindTarget.created.length, 1, "Bind Operation creates one effect");
  assert.deepEqual(bindTarget.created[0].system.restriction, { facet: "move", mode: "immobile" },
    "the created effect carries the verified move restriction payload");
  assert.ok(Array.isArray(bindTarget.created[0].system.changes) && bindTarget.created[0].system.changes.length > 0,
    "the restriction joins (never replaces) the spell's M04 riders on the same effect");

  const distractionTarget = makeTarget();
  distractionTarget.uuid = "Actor.distraction";
  actors.set("Actor.distraction", distractionTarget);
  await applyInstantXPersistentEffect(distractionTarget, {
    spellUuid: "Item.distraction",
    casterUuid: "Actor.caster",
    successValue: 0,
    successValueSource: "none"
  });
  assert.equal(distractionTarget.created.length, 1, "Distraction creates one effect");
  assert.deepEqual(distractionTarget.created[0].system.restriction, { facet: "spellcast" },
    "the created effect carries the verified spellcast restriction payload");

  const buffTarget = makeTarget();
  buffTarget.uuid = "Actor.buff";
  actors.set("Actor.buff", buffTarget);
  await applyInstantXPersistentEffect(buffTarget, {
    spellUuid: "Item.plain-buff",
    casterUuid: "Actor.caster",
    successValue: 0,
    successValueSource: "none"
  });
  assert.equal(buffTarget.created.length, 0, "an unregistered timed spell creates nothing");
}

console.log("restrictions-applications.test.mjs: OK — curated restriction applications (Bind Operation move/immobile [verified CR II p. 137], Distraction spellcast [verified CR II p. 178], frozen cited table, cast wiring, EffectService write validation, read-path null tolerance) assertions passed.");
