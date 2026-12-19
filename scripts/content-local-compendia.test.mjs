// Local compendium resolver suite (module/content/local-compendia.mjs).
//
// Pure Node tests with injected fake packs; no Foundry client, no real
// compendium packs, and no dependency on any content package being installed.
// Covers discovery, package ownership, per-document priority, document types,
// real property filters, index/documents fallback, permissions, malformed
// packs, multiple packs/duplicates, deterministic ordering, missing content,
// UUID resolution and Scenarios A-E from the 2026-12-19 correction plan.

import assert from "node:assert/strict";
import {
  SW25_PREFERRED_LOCAL_COMPENDIUM_PACKAGE,
  sw25LocalCompendia,
  sw25SearchLocalCompendia,
  sw25FindLocalActorCandidates,
  sw25ResolveLocalDocument
} from "../module/content/local-compendia.mjs";

let passed = 0;
const record = label => {
  passed++;
  console.log(`  PASS: ${label}`);
};

// ── Fakes ────────────────────────────────────────────────────────────────────
function makePack({
  collection,
  documentName = "Actor",
  metadata = {},
  entries = [],
  documents = null,
  visible = true,
  getIndexImpl = null,
  getDocumentsImpl = null,
  getUuidImpl = null,
  testUserPermission = undefined,
  exposeDocumentName = true
}) {
  const calls = { getIndex: [], getDocuments: [], getUuid: [], testUserPermission: [] };
  const metadataObj = {
    label: metadata.label ?? collection,
    ...metadata
  };
  if (!("packageName" in metadataObj)) {
    const prefix = collection.includes(".") ? collection.split(".")[0] : null;
    if (prefix) metadataObj.packageName = prefix;
  }
  const pack = {
    collection,
    metadata: metadataObj,
    get visible() {
      if (typeof visible === "function") return visible();
      return visible;
    },
    async getIndex(options = {}) {
      calls.getIndex.push({ ...options });
      if (getIndexImpl) return getIndexImpl(options);
      return entries;
    },
    async getDocuments(query = {}) {
      calls.getDocuments.push({ ...query });
      if (getDocumentsImpl) return getDocumentsImpl(query);
      return documents ?? entries;
    },
    getUuid(id) {
      calls.getUuid.push(id);
      if (getUuidImpl) return getUuidImpl(id);
      return `Compendium.${collection}.${documentName}.${id}`;
    },
    calls
  };
  if (exposeDocumentName) pack.documentName = documentName;
  if (typeof testUserPermission === "function") {
    pack.testUserPermission = (user, permission, options) => {
      calls.testUserPermission.push({ user, permission, options });
      return testUserPermission(user, permission, options);
    };
  }
  return pack;
}

function actorEntry(id, name, { type = "monster", level = 3, monsterType = "Fairy", extraSystem = {} } = {}) {
  return { _id: id, id, name, type, system: { level, monsterType, ...extraSystem } };
}

function actorDoc(entry) {
  return {
    ...entry,
    _id: entry._id ?? entry.id,
    id: entry._id ?? entry.id,
    documentName: "Actor"
  };
}

const isLevel3Fairy = (entry, pack) =>
  pack?.documentName !== "Item" &&
  entry?.type === "monster" &&
  entry?.system?.level === 3 &&
  ["fairy", "fairies"].includes(String(entry?.system?.monsterType ?? "").trim().toLowerCase());

const isLevel5Fairy = entry =>
  entry?.type === "monster" &&
  entry?.system?.level === 5 &&
  ["fairy", "fairies"].includes(String(entry?.system?.monsterType ?? "").trim().toLowerCase());

const FIELDS = ["type", "system.level", "system.monsterType"];

// ── 1. Missing / empty pack sources ─────────────────────────────────────────
{
  assert.deepEqual(sw25LocalCompendia({ env: {} }), [], "missing game.packs is tolerated");
  assert.deepEqual(sw25LocalCompendia({ env: { packs: null } }), [], "null packs is tolerated");
  assert.deepEqual(sw25LocalCompendia({ env: { packs: [] } }), [], "empty packs is tolerated");

  const diagnostics = [];
  const results = await sw25SearchLocalCompendia({
    documentName: "Actor",
    accept: isLevel3Fairy,
    env: { packs: null, diagnostics }
  });
  assert.deepEqual(results, [], "empty local compendia returns no candidates");
  assert.ok(diagnostics.some(d => d.code === "no-compendium-packs"), "missing packs yields an informative diagnostic");
  const noMatchesDiagnostics = [];
  const emptyPack = makePack({ collection: "world.empty", entries: [] });
  assert.deepEqual(await sw25SearchLocalCompendia({
    documentName: "Actor", accept: isLevel3Fairy, env: { packs: [emptyPack], diagnostics: noMatchesDiagnostics }
  }), [], "pack with no matching documents returns []");
  assert.ok(noMatchesDiagnostics.some(d => d.code === "no-matching-documents" && /Actor/.test(d.message)),
    "no-match diagnostic is informative");
  record("absent/null/empty packs and empty pack tolerate missing content with diagnostics");
}

// ── 2. Discovery, document types, package ownership ────────────────────────
{
  const actorPack = makePack({ collection: "world.actors", documentName: "Actor", entries: [] });
  const itemPack = makePack({ collection: "world.items", documentName: "Item", entries: [] });
  const metaOnlyPack = {
    collection: "alpha.meta-only",
    metadata: { type: "Actor", label: "Meta Only", packageName: "alpha" },
    visible: true,
    async getIndex() { return []; },
    getUuid: id => `Compendium.alpha.meta-only.Actor.${id}`
  };
  const malformed = [null, 42, { get documentName() { throw new Error("broken getter"); } }, "nope"];
  const packs = [...malformed, itemPack, actorPack, metaOnlyPack];

  const discovered = sw25LocalCompendia({ documentName: "Actor", env: { packs } });
  assert.deepEqual(discovered.map(p => p.collection), ["alpha.meta-only", "world.actors"],
    "discovers Actor packs (documentName or metadata.type), ignores Item/malformed packs");
  assert.ok(sw25LocalCompendia({ env: { packs } }).length >= 3, "no documentName returns all usable packs");
  assert.equal(sw25LocalCompendia({ documentName: "Actor", env: { packs: [] } }).length, 0);
  record("discovery filters by document type and tolerates malformed packs");

  // Package ownership comes from collection prefix, overridable by metadata.packageName.
  const overridden = makePack({
    collection: "world.ambiguous",
    metadata: { packageName: "alpha" },
    entries: [actorEntry("a1", "Aria")]
  });
  const results = await sw25SearchLocalCompendia({
    documentName: "Actor", indexFields: FIELDS, accept: isLevel3Fairy, preferredPackage: "alpha", env: { packs: [overridden] }
  });
  assert.equal(results.length, 1);
  assert.equal(results[0].packageName, "alpha", "metadata.packageName records package ownership");
  assert.equal(results[0].isPreferred, true, "preferred package match is per result/package");
  record("package ownership is reported and drives the optional preference");
}

// ── 3. Index search uses pack.getUuid and real document-property filters ───
{
  const pack = makePack({
    collection: "custom.bestiary",
    documentName: "Actor",
    metadata: { label: "Custom Bestiary", packageName: "custom" },
    entries: [
      { ...actorEntry("l3-fairy", "Aria"), duplicates: [1, 2] },
      actorEntry("l5-fairy", "Elder", { level: 5 }),
      actorEntry("l3-goblin", "Goblin", { monsterType: "Barbarous" }),
      actorEntry("l3-character", "Hero", { type: "character" })
    ],
    getUuidImpl: id => `GETUUID::${id}`
  });
  const results = await sw25SearchLocalCompendia({
    documentName: "Actor", indexFields: FIELDS, accept: isLevel3Fairy, env: { packs: [pack] }
  });
  assert.equal(results.length, 1, "accept filters by real monster/level/type properties");
  assert.equal(results[0].uuid, "GETUUID::l3-fairy", "uuid comes from pack.getUuid, not manual concatenation");
  assert.deepEqual(pack.calls.getUuid, ["l3-fairy"], "pack.getUuid called with the document id");
  assert.deepEqual(pack.calls.getIndex[0].fields, FIELDS, "requested index fields are passed to pack.getIndex");
  assert.equal(results[0].name, "Aria");
  assert.equal(results[0].documentType, "Actor");
  assert.equal(results[0].collection, "custom.bestiary");
  assert.equal(results[0].label, "Custom Bestiary");
  assert.equal(results[0].packageName, "custom");
  assert.equal(results[0].entry.name, "Aria");
  assert.equal(results[0].source, "index");
  record("search uses getIndex fields, getUuid, and real document property predicates");

  // Document-type filter is independent of package/pack name; Item pack retrieval works too.
  const itemPack = makePack({
    collection: "whatever.spells",
    documentName: "Item",
    entries: [
      { _id: "s1", name: "Fireball", type: "spell", system: { level: 5 } },
      { _id: "s2", name: "Dagger", type: "weapon", system: { level: 1 } }
    ]
  });
  const spells = await sw25SearchLocalCompendia({
    documentName: "Item",
    indexFields: ["type", "system.level"],
    accept: entry => entry?.type === "spell",
    env: { packs: [pack, itemPack] }
  });
  assert.deepEqual(spells.map(s => s.name), ["Fireball"], "Item/spell retrieval filters by documentName and type");
  record("document types are honored generically (Actor and Item)");
}

// ── 4. Fallback to getDocuments, malformed packs/entries ───────────────────
{
  const diagnostics = [];
  const indexRejects = makePack({
    collection: "fallback.index-rejects",
    entries: [],
    documents: [actorDoc(actorEntry("a1", "Index Rejects Fairy"))],
    getIndexImpl: () => { throw new Error("permission denied"); }
  });
  const missingFields = makePack({
    collection: "fallback.index-missing-fields",
    // Index only carries default fields; requested system fields are absent.
    entries: [{ _id: "b1", name: "Missing Fields Fairy", type: "monster" }],
    documents: [actorDoc(actorEntry("b1", "Missing Fields Fairy"))]
  });
  const bothFail = makePack({
    collection: "fallback.both-fail",
    getIndexImpl: () => { throw new Error("index fail"); },
    getDocumentsImpl: () => { throw new Error("documents fail"); }
  });
  const malformedEntries = makePack({
    collection: "fallback.malformed",
    entries: [
      null,
      "bad",
      { name: "No id" },
      { _id: "no-name" },
      { _id: "bad-name", name: "" },
      { _id: "no-uuid", name: "No UUID Fairy", type: "monster", system: { level: 3, monsterType: "Fairy" } },
      actorEntry("good1", "Good Fairy"),
      actorEntry("good1", "Good Fairy") // exact duplicate entry
    ],
    getUuidImpl: id => {
      if (id === "no-uuid") throw new Error("uuid failed");
      return `Compendium.fallback.malformed.Actor.${id}`;
    }
  });
  const healthy = makePack({
    collection: "fallback.healthy",
    entries: [actorEntry("h1", "Healthy Fairy")]
  });

  const results = await sw25SearchLocalCompendia({
    documentName: "Actor",
    indexFields: FIELDS,
    accept: isLevel3Fairy,
    env: { packs: [indexRejects, missingFields, bothFail, malformedEntries, healthy], diagnostics }
  });
  assert.deepEqual(
    results.map(r => r.name).sort(),
    ["Good Fairy", "Healthy Fairy", "Index Rejects Fairy", "Missing Fields Fairy"],
    "index failure/missing fields use getDocuments; the other packs still work"
  );
  assert.equal(indexRejects.calls.getDocuments.length, 1, "getIndex rejection triggers getDocuments fallback");
  assert.equal(missingFields.calls.getDocuments.length, 1, "index missing requested fields triggers getDocuments fallback");
  assert.deepEqual(results.filter(r => r.source === "document").map(r => r.name).sort(),
    ["Index Rejects Fairy", "Missing Fields Fairy"]);
  assert.equal(results.filter(r => r.name === "Good Fairy").length, 1, "duplicate uuid entries are deduplicated");
  assert.equal(bothFail.calls.getDocuments.length, 1, "failed fallback is attempted once and then omitted");
  assert.ok(diagnostics.some(d => d.code === "index-failed"), "index failure recorded");
  assert.ok(diagnostics.some(d => d.code === "index-missing-fields"), "missing index fields recorded");
  assert.ok(diagnostics.some(d => d.code === "documents-failed"), "fallback failure recorded");
  record("index failures/missing fields fall back per pack; malformed entries/packs never throw");

  // getUuid is required; a pack without it is skipped safely.
  const noGetUuid = {
    collection: "fallback.no-get-uuid",
    metadata: { type: "Actor", label: "No GetUuid", packageName: "fallback" },
    documentName: "Actor",
    visible: true,
    async getIndex() { return [actorEntry("n1", "No GetUuid Fairy")]; }
  };
  const safe = await sw25SearchLocalCompendia({
    documentName: "Actor", indexFields: FIELDS, accept: isLevel3Fairy, env: { packs: [noGetUuid, healthy] }
  });
  assert.deepEqual(safe.map(r => r.name), ["Healthy Fairy"], "pack without getUuid is skipped, others continue");
  record("malformed pack without getUuid is omitted without breaking other packs");
}

// ── 5. Permissions / unavailable packs ─────────────────────────────────────
{
  const diagnostics = [];
  const hidden = makePack({ collection: "world.hidden", entries: [actorEntry("h", "Hidden Fairy")], visible: false });
  const throwingVisible = makePack({
    collection: "world.throwing", entries: [actorEntry("t", "Throwing Fairy")],
    visible: () => { throw new Error("visibility failed"); }
  });
  const restricted = makePack({
    collection: "world.restricted",
    entries: [actorEntry("r", "Restricted Fairy")],
    visible: undefined,
    testUserPermission: (user, permission) => user?.isGM === true && permission === "OBSERVER"
  });
  const open = makePack({ collection: "world.open", entries: [actorEntry("o", "Open Fairy")] });
  const libraryPack = makePack({
    collection: "world.library-fairies",
    metadata: { packageName: "sw25-library", label: "Library Fairies" },
    entries: [actorEntry("lib", "Library Fairy")]
  });

  const playerResults = await sw25SearchLocalCompendia({
    documentName: "Actor",
    indexFields: FIELDS,
    accept: isLevel3Fairy,
    env: {
      packs: [hidden, throwingVisible, restricted, open, libraryPack],
      user: { id: "player", isGM: false },
      modules: new Map([["sw25-library", { active: true }]]),
      diagnostics
    }
  });
  assert.deepEqual(playerResults.map(r => r.name), ["Library Fairy", "Open Fairy"],
    "player sees visible/unrestricted packs only; invisible/throwing/restricted excluded");
  assert.ok(diagnostics.some(d => d.code === "pack-not-visible"), "invisible pack diagnostic recorded");
  assert.ok(diagnostics.some(d => d.code === "permission-denied"), "permission-denied diagnostic recorded");

  const gmResults = await sw25SearchLocalCompendia({
    documentName: "Actor",
    indexFields: FIELDS,
    accept: isLevel3Fairy,
    env: {
      packs: [restricted, open, libraryPack],
      user: { id: "gm", isGM: true },
      modules: new Map([["sw25-library", { active: true }]]),
      diagnostics: []
    }
  });
  assert.deepEqual(gmResults.map(r => r.name), ["Library Fairy", "Open Fairy", "Restricted Fairy"],
    "GM with permission sees the restricted pack too");

  // Disabled preferred package is not preferred/available; absence degrades cleanly.
  const inactiveResults = await sw25SearchLocalCompendia({
    documentName: "Actor",
    indexFields: FIELDS,
    accept: isLevel3Fairy,
    env: {
      packs: [libraryPack, open],
      user: { id: "gm", isGM: true },
      modules: new Map([["sw25-library", { active: false }]]),
      diagnostics: []
    }
  });
  assert.deepEqual(inactiveResults.map(r => r.name), ["Open Fairy"], "inactive module pack is skipped; other local pack still works");
  record("permissions and disabled/unavailable packs are omitted gracefully (GM/player paths)");
}

// ── 6. Scenarios A-E: priority, absence, split, duplicates, missing ────────
const libraryPack = makePack({
  collection: "world.library-fairies",
  documentName: "Actor",
  metadata: { packageName: "sw25-library", label: "Library Fairies" },
  entries: [
    actorEntry("lib-zephyr", "Zephyr"),
    actorEntry("lib-aria", "Aria"),
    actorEntry("lib-goblin", "Goblin", { monsterType: "Barbarous" }),
    actorEntry("lib-zephyr", "Zephyr") // duplicate entry in same pack
  ]
});
const alphaPack = makePack({
  collection: "alpha.bestiary",
  documentName: "Actor",
  metadata: { packageName: "alpha", label: "Alpha Bestiary" },
  entries: [
    actorEntry("alpha-aria", "Aria"),
    actorEntry("alpha-briar", "Briar"),
    actorEntry("alpha-elder", "Alpha Elder", { level: 5 })
  ]
});
const betaPack = makePack({
  collection: "beta.fae",
  documentName: "Actor",
  metadata: { packageName: "beta", label: "Beta Fae" },
  entries: [
    actorEntry("beta-aria", "Aria"),
    actorEntry("beta-goblin", "Goblin", { monsterType: "Barbarous" })
  ]
});
const unrelatedItems = makePack({
  collection: "gamma.items",
  documentName: "Item",
  entries: [{ _id: "s1", name: "Summon Fairy", type: "spell", system: { level: 3 } }]
});

{
  // Scenario A: preferred package installed/enabled/pack available -> preferred first,
  // still returns all matches so the UI can show every option.
  const envA = { packs: [betaPack, unrelatedItems, libraryPack, alphaPack], diagnostics: [], modules: new Map([["sw25-library", { active: true }]]) };
  const resultsA = await sw25SearchLocalCompendia({ documentName: "Actor", indexFields: FIELDS, accept: isLevel3Fairy, env: envA });
  const expectedOrder = [
    "Compendium.world.library-fairies.Actor.lib-aria",
    "Compendium.world.library-fairies.Actor.lib-zephyr",
    "Compendium.alpha.bestiary.Actor.alpha-aria",
    "Compendium.alpha.bestiary.Actor.alpha-briar",
    "Compendium.beta.fae.Actor.beta-aria"
  ];
  assert.deepEqual(resultsA.map(r => r.uuid), expectedOrder,
    "A: library documents first, then other local compendia in deterministic package/collection/name order");
  assert.equal(resultsA[0].isPreferred, true);
  assert.equal(resultsA[0].packageName, "sw25-library");
  assert.ok(resultsA.slice(2).every(r => r.isPreferred === false && r.packageName !== "sw25-library"));
  assert.equal(resultsA.filter(r => r.name === "Zephyr").length, 1, "duplicate entry uuid deduped, distinct packs with same name retained");
  assert.equal(resultsA.filter(r => r.name === "Aria").length, 3, "same creature name across three packs returns all distinct UUIDs");
  assert.ok(resultsA.every(r => r.documentType === "Actor" && r.entry.system.monsterType !== "Barbarous"));
  record("Scenario A: library preferred first, all local matches returned, non-compatible excluded");

  // Resolution of a preferred candidate through env.fromUuid.
  const docA = actorDoc(actorEntry("lib-zephyr", "Zephyr"));
  const resolvedA = await sw25ResolveLocalDocument({
    uuid: resultsA[1].uuid, documentName: "Actor",
    env: { fromUuid: async uuid => (uuid === resultsA[1].uuid ? docA : null) }
  });
  assert.equal(resolvedA, docA, "A: selected compendium uuid resolves via injected fromUuid");
  record("Scenario A: resolved candidate document via fromUuid");
}

{
  // Scenario B: library absent -> other local compendia still resolve; no error.
  const envB = { packs: [betaPack, alphaPack, unrelatedItems], diagnostics: [] };
  const resultsB = await sw25SearchLocalCompendia({ documentName: "Actor", indexFields: FIELDS, accept: isLevel3Fairy, env: envB });
  // Deterministic order: package ownership, then collection, then name.
  assert.deepEqual(resultsB.map(r => r.name), ["Aria", "Briar", "Aria"], "B: works without library, deterministic ordering");
  assert.ok(resultsB.every(r => r.isPreferred === false));
  const docB = actorDoc(actorEntry("alpha-briar", "Briar"));
  const resolvedB = await sw25ResolveLocalDocument({
    uuid: "Compendium.alpha.bestiary.Actor.alpha-briar", documentName: "Actor",
    env: { fromUuid: async () => docB }
  });
  assert.equal(resolvedB, docB, "B: content from another package resolves normally");
  assert.equal(envB.diagnostics.filter(d => /required|missing module|sw25-library/i.test(d.message ?? "")).length, 0,
    "B: no 'required module' style diagnostic");
  const noneB = await sw25SearchLocalCompendia({ documentName: "Actor", indexFields: FIELDS, accept: isLevel3Fairy, env: { packs: [], diagnostics: [] } });
  assert.deepEqual(noneB, [], "B: no local compendia returns [] without throwing");
  record("Scenario B: library absent still discovers/resolves compatible local content");
}

{
  // Scenario C: content split across library + others. Library supplies the
  // level-3 fairies (preferred), alpha supplies the level-5 fairy that the
  // library lacks; beta contributes another level-3 alternative.
  const envC = { packs: [alphaPack, libraryPack, betaPack], diagnostics: [] };
  const lvl3 = await sw25SearchLocalCompendia({ documentName: "Actor", indexFields: FIELDS, accept: isLevel3Fairy, env: envC });
  assert.deepEqual(lvl3.map(r => r.packageName), ["sw25-library", "sw25-library", "alpha", "alpha", "beta"],
    "C: per-document priority puts library matches first");
  const lvl5 = await sw25SearchLocalCompendia({ documentName: "Actor", indexFields: FIELDS, accept: isLevel5Fairy, env: envC });
  assert.deepEqual(lvl5.map(r => r.name), ["Alpha Elder"],
    "C: document absent from the preferred package resolves from another local compendium");
  assert.equal(lvl5[0].packageName, "alpha");
  assert.equal(lvl5[0].isPreferred, false);
  assert.ok(lvl5.some(r => r.packageName === "alpha" && r.name === "Alpha Elder"));
  const lvl5Collision = await sw25SearchLocalCompendia({
    documentName: "Actor", indexFields: FIELDS,
    accept: entry => entry?.system?.level === 5 && entry?.system?.monsterType === "Fairy" && entry?.name === "Laboratory Elder",
    env: { packs: [makePack({ collection: "world.lab", entries: [actorEntry("l", "Laboratory Elder", { level: 5 })] }), alphaPack], diagnostics: [] }
  });
  assert.equal(lvl5Collision.length, 1, "C: unrelated non-matching documents in preferred pack are ignored, others found");
  record("Scenario C: content split across library and other local compendia resolves per document");
}

{
  // Scenario D: multiple alternatives/duplicates -> deterministic across pack
  // order and entry order; exact duplicates by uuid deduped; same name in
  // distinct packs both retained.
  const forward = await sw25SearchLocalCompendia({
    documentName: "Actor", indexFields: FIELDS, accept: isLevel3Fairy,
    env: { packs: [libraryPack, alphaPack, betaPack], diagnostics: [] }
  });
  const reversedLibrary = makePack({
    collection: libraryPack.collection,
    metadata: libraryPack.metadata,
    entries: [
      actorEntry("lib-zephyr", "Zephyr"),
      actorEntry("lib-goblin", "Goblin", { monsterType: "Barbarous" }),
      actorEntry("lib-aria", "Aria"),
      actorEntry("lib-zephyr", "Zephyr")
    ]
  });
  reversedLibrary.metadata.packageName = "sw25-library";
  reversedLibrary.metadata.label = "Library Fairies";
  const reversed = await sw25SearchLocalCompendia({
    documentName: "Actor", indexFields: FIELDS, accept: isLevel3Fairy,
    env: { packs: [betaPack, alphaPack, reversedLibrary], diagnostics: [] }
  });
  assert.deepEqual(reversed.map(r => r.uuid), forward.map(r => r.uuid),
    "D: result order is independent of pack/entry iteration order");
  assert.equal(new Set(forward.map(r => r.uuid)).size, forward.length, "D: distinct result uuids");
  record("Scenario D: multiple alternatives/duplicates are deterministic and deduped by uuid");
}

{
  // Scenario E: missing content informs and does not break unrelated features.
  const diagnostics = [];
  const none = await sw25SearchLocalCompendia({
    documentName: "Actor", indexFields: FIELDS,
    accept: entry => entry?.system?.monsterType === "Dragon",
    env: { packs: [alphaPack, libraryPack], diagnostics }
  });
  assert.deepEqual(none, [], "E: missing content returns []");
  assert.ok(diagnostics.some(d => d.code === "no-matching-documents"), "E: missing content yields informative diagnostic");
  assert.ok(diagnostics.every(d => typeof d.message === "string" && d.message.length > 0));

  // Unrelated spell-mechanics resolution never needs packs.
  const { bindingsForSpell, bindingsForSourceUrl } = await import("../module/rules/spell-mechanics-catalog.mjs");
  assert.equal(bindingsForSpell("Summon Fairy")?.key, "summon fairy");
  assert.ok(bindingsForSpell("Field Protection II"));
  assert.ok(bindingsForSourceUrl("https://sw25.wikidot.com/fspell:summon-fairy"));
  record("Scenario E: missing content informs; unrelated spell mechanics still resolve without compendia");
}

// ── 7. Actor helper, default game.packs lookup, global v14 fromUuid ────────
{
  const actorPack = makePack({
    collection: "world.actors",
    documentName: "Actor",
    entries: [actorEntry("f1", "Helper Fairy")],
    getIndexImpl: ({ fields }) => {
      // Simulate Foundry returning only available index fields.
      return [actorEntry("f1", "Helper Fairy")];
    }
  });
  const itemPack = makePack({ collection: "world.items", documentName: "Item", entries: [] });
  const results = await sw25FindLocalActorCandidates({
    accept: isLevel3Fairy,
    env: { packs: [itemPack, actorPack], diagnostics: [] }
  });
  assert.deepEqual(results.map(r => r.name), ["Helper Fairy"], "Actor helper searches Actor packs only");
  assert.ok(actorPack.calls.getIndex[0].fields.includes("system.level"), "Actor helper requests level field by default");
  assert.ok(actorPack.calls.getIndex[0].fields.includes("system.monsterType"), "Actor helper requests monsterType by default");

  // Default game.packs lookup when env.packs is omitted.
  const savedGame = globalThis.game;
  try {
    globalThis.game = { packs: [actorPack] };
    const viaGame = sw25LocalCompendia({ documentName: "Actor" });
    assert.deepEqual(viaGame.map(p => p.collection), ["world.actors"], "falls back to game.packs when env.packs omitted");
    assert.deepEqual(sw25LocalCompendia({ documentName: "Actor", env: { packs: null } }), [], "explicit env.packs null does not read game.packs");
  } finally {
    if (savedGame === undefined) delete globalThis.game;
    else globalThis.game = savedGame;
  }

  // Official Foundry v14 global path: foundry.utils.fromUuid.
  const savedFoundry = globalThis.foundry;
  try {
    const doc = actorDoc(actorEntry("g1", "Global Fairy"));
    globalThis.foundry = { utils: { fromUuid: async uuid => (uuid === "Compendium.world.actors.Actor.g1" ? doc : null) } };
    const resolved = await sw25ResolveLocalDocument({ uuid: "Compendium.world.actors.Actor.g1", documentName: "Actor", env: {} });
    assert.equal(resolved, doc, "resolution falls back to foundry.utils.fromUuid (v14 API)");
  } finally {
    if (savedFoundry === undefined) delete globalThis.foundry;
    else globalThis.foundry = savedFoundry;
  }
  record("Actor helper defaults, game.packs fallback, and foundry.utils.fromUuid resolution");
}

// ── 8. UUID resolution safety ──────────────────────────────────────────────
{
  const diagnostics = [];
  const env = { fromUuid: async uuid => {
    if (uuid === "Compendium.world.x.Actor.missing") return null;
    if (uuid === "Compendium.world.x.Item.spell") return { documentName: "Item" };
    if (uuid === "Compendium.world.x.Actor.throw") throw new Error("boom");
    if (uuid === "Compendium.world.x.Actor.ok") return { documentName: "Actor", id: "ok", name: "OK" };
    return null;
  }, diagnostics };
  assert.equal(await sw25ResolveLocalDocument({ uuid: "", env }), null, "empty uuid returns null");
  assert.ok(diagnostics.some(d => d.code === "invalid-uuid"));
  assert.equal(await sw25ResolveLocalDocument({ uuid: "Compendium.world.x.Actor.missing", env }), null, "missing document returns null");
  assert.ok(diagnostics.some(d => d.code === "not-found"));
  assert.equal(await sw25ResolveLocalDocument({ uuid: "Compendium.world.x.Actor.throw", env }), null, "throwing resolver returns null");
  assert.ok(diagnostics.some(d => d.code === "resolve-failed"));
  assert.equal(await sw25ResolveLocalDocument({ uuid: "Compendium.world.x.Item.spell", documentName: "Actor", env }), null,
    "wrong document type returns null");
  assert.ok(diagnostics.some(d => d.code === "document-type-mismatch"));
  const doc = await sw25ResolveLocalDocument({ uuid: "Compendium.world.x.Actor.ok", documentName: "Actor", env });
  assert.equal(doc?.id, "ok");
  assert.equal(await sw25ResolveLocalDocument({ uuid: "x", env: { } }), null, "no resolver available returns null safely");
  record("UUID resolution is type-validated, tolerant, and diagnostic");
}

console.log(`PASS: content-local-compendia (${passed} groups, preferred package constant "${SW25_PREFERRED_LOCAL_COMPENDIUM_PACKAGE}")`);
