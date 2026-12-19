// Summon Fairy exemplar service suite (module/entities/summon-fairy.mjs).
//
// Self-contained headless tests over fake local compendia; no Foundry client,
// no real compendium packs, and no fixed external package/pack ids. Candidate
// discovery goes through the shared local-compendium resolver
// (module/content/local-compendia.mjs), whose priority/absence behavior is
// covered by scripts/content-local-compendia.test.mjs.
//
// Rule anchors: Core Rulebook II p. 161 Summon Fairy (MP6 + 5-point mako stone,
// 30 seconds / 3 rounds, calls and uses a level-3 fairy of the selected type);
// restriction payload facet spellcast + tag fairy-magic (Phase 7 corrected
// contract; no compendium school taxonomy).

import assert from "node:assert/strict";
import {
  SW25_SUMMON_FAIRY,
  SW25_SUMMON_FAIRY_CLASSIFICATIONS,
  sw25SummonFairyCastForSpell,
  sw25IsSummonFairyCreature,
  sw25SummonFairyCandidates,
  sw25SelectFairyDialog,
  sw25DeclareSummonFairy,
  sw25CreateSummonedFairy,
  sw25SummonFairyApplication
} from "../module/entities/summon-fairy.mjs";
import { SW25_PREFERRED_LOCAL_COMPENDIUM_PACKAGE } from "../module/content/local-compendia.mjs";

let passed = 0;
const record = label => {
  passed++;
  console.log(`  PASS: ${label}`);
};

function actorEntry(id, name, { type = "monster", level = 3, monsterType = "Fairy", extraSystem = {} } = {}) {
  return { _id: id, name, type, system: { level, monsterType, ...extraSystem } };
}

function makePack({ collection, documentName = "Actor", packageName = null, label = collection, entries = [] }) {
  const calls = { getIndex: [], getDocuments: [], getUuid: [] };
  const pack = {
    collection,
    documentName,
    metadata: {
      label,
      packageName: packageName ?? (collection.includes(".") ? collection.split(".")[0] : collection)
    },
    visible: true,
    async getIndex(options = {}) {
      calls.getIndex.push({ ...options });
      return entries;
    },
    async getDocuments() {
      calls.getDocuments.push(true);
      return entries;
    },
    getUuid(id) {
      calls.getUuid.push(id);
      return `Compendium.${collection}.${documentName}.${id}`;
    },
    calls
  };
  return pack;
}

// ── 1. Constants, spell identity, creature predicate ───────────────────────
{
  assert.equal(Object.isFrozen(SW25_SUMMON_FAIRY), true, "exemplar constants are frozen");
  assert.equal(SW25_SUMMON_FAIRY.spellName, "Summon Fairy");
  assert.equal(SW25_SUMMON_FAIRY.creatureLevel, 3, "CR II p. 161: level-3 fairy");
  assert.equal(SW25_SUMMON_FAIRY.durationRounds, 3, "CR II p. 161: 30 seconds / 3 rounds");
  assert.equal(SW25_SUMMON_FAIRY.forbiddenSpellTag, "fairy-magic");
  assert.equal(SW25_SUMMON_FAIRY.restrictionNote,
    "Summon Fairy — the caster may not cast any Fairy Magic (CR II p. 161)");
  assert.equal(Object.hasOwn(SW25_SUMMON_FAIRY, "packId"), false, "no fixed pack id in the exemplar constants");
  assert.deepEqual([...SW25_SUMMON_FAIRY_CLASSIFICATIONS].sort(), ["fairies", "fairy"]);

  assert.equal(sw25SummonFairyCastForSpell("Summon Fairy"), true);
  assert.equal(sw25SummonFairyCastForSpell(" summon fairy "), true);
  assert.equal(sw25SummonFairyCastForSpell("⏩Summon Fairy"), true, "canonical spell markers are stripped");
  assert.equal(sw25SummonFairyCastForSpell("Summon Fairy II"), false);
  assert.equal(sw25SummonFairyCastForSpell("Escape"), false);
  assert.equal(sw25SummonFairyCastForSpell(""), false);
  assert.equal(sw25SummonFairyCastForSpell(null), false);

  const valid = { _id: "a", name: "Aria", type: "monster", system: { level: 3, monsterType: "Fairy" } };
  assert.equal(sw25IsSummonFairyCreature(valid), true);
  assert.equal(sw25IsSummonFairyCreature({ ...valid, system: { level: 3, monsterType: "  fAiRy  " } }), true, "case/whitespace tolerant");
  assert.equal(sw25IsSummonFairyCreature({ ...valid, system: { level: 3, monsterType: "Fairies" } }), true, "plural classification accepted");
  assert.equal(sw25IsSummonFairyCreature({ ...valid, system: { level: "3", monsterType: "Fairy" } }), true, "numeric string level normalized strictly");
  assert.equal(sw25IsSummonFairyCreature({ ...valid, system: { level: 2, monsterType: "Fairy" } }), false, "level 2 excluded");
  assert.equal(sw25IsSummonFairyCreature({ ...valid, system: { level: 4, monsterType: "Fairy" } }), false, "level 4 excluded");
  assert.equal(sw25IsSummonFairyCreature({ ...valid, system: { level: 3.5, monsterType: "Fairy" } }), false, "non-integer level excluded");
  assert.equal(sw25IsSummonFairyCreature({ ...valid, system: { level: 3, monsterType: "Humanoid" } }), false, "non-fairy classification excluded");
  assert.equal(sw25IsSummonFairyCreature({ ...valid, system: { level: 3, monsterType: "Fairy Swordsman" } }), false, "substring/name-like classifications are not fairy");
  assert.equal(sw25IsSummonFairyCreature({ ...valid, system: { level: 3, monsterType: "" } }), false, "blank classification never matches");
  assert.equal(sw25IsSummonFairyCreature({ ...valid, system: { level: 3 } }), false, "missing classification never matches");
  assert.equal(sw25IsSummonFairyCreature({ ...valid, system: { level: 3, monsterType: 42 } }), false, "malformed classification never matches");
  assert.equal(sw25IsSummonFairyCreature({ ...valid, type: "character" }), false, "non-monster Actor excluded");
  assert.equal(sw25IsSummonFairyCreature({ ...valid, type: "npc" }), false);
  assert.equal(sw25IsSummonFairyCreature({ name: "No system", type: "monster" }), false);
  assert.equal(sw25IsSummonFairyCreature(null), false);
  assert.equal(sw25IsSummonFairyCreature(undefined), false);
  record("constants, canonical spell identity, and strict monster/level/classification predicate");
}

// ── 2. Candidate discovery over the shared local resolver ──────────────────
{
  const libPack = makePack({
    collection: "world.lib-fey",
    packageName: SW25_PREFERRED_LOCAL_COMPENDIUM_PACKAGE,
    label: "Preferred Fey",
    entries: [
      actorEntry("lib-b", "Library Briar"),
      actorEntry("lib-a", "Library Aria"),
      actorEntry("lib-l5", "Library Elder", { level: 5 })
    ]
  });
  const homePack = makePack({
    collection: "homebrew.bestiary",
    label: "Homebrew Bestiary",
    entries: [
      actorEntry("hb-1", "Homebrew Titania"),
      actorEntry("hb-2", "Homebrew Plural", { monsterType: "Fairies" }),
      actorEntry("hb-3", "Homebrew Humanoid", { monsterType: "Humanoid" }),
      actorEntry("hb-4", "Homebrew Sprite", { monsterType: "Fairy", level: 2 }),
      actorEntry("hb-5", "Homebrew Character", { monsterType: "Fairy", type: "character" }),
      { _id: "hb-6", name: "Missing Level", type: "monster", system: { monsterType: "Fairy" } },
      null
    ]
  });
  const misleadingPack = makePack({
    collection: "custom.fairies-pack",
    label: "Fairies Pack (not a classification)",
    entries: [
      actorEntry("mis-1", "Fairy Swordsman", { monsterType: "Humanoid" }),
      actorEntry("mis-2", "Not Really Fey", { monsterType: "Barbarous" })
    ]
  });
  const itemPack = makePack({
    collection: "custom.items",
    documentName: "Item",
    entries: [{ _id: "s1", name: "Summon Fairy", type: "spell", system: { level: 2 } }]
  });

  const results = await sw25SummonFairyCandidates({
    packs: [misleadingPack, itemPack, homePack, libPack],
    diagnostics: []
  });

  assert.deepEqual(
    results.map(r => r.name),
    ["Library Aria", "Library Briar", "Homebrew Plural", "Homebrew Titania"],
    "library package preferred first; other local compendia sorted deterministically; incompatible excluded"
  );
  assert.equal(results[0].packageName, SW25_PREFERRED_LOCAL_COMPENDIUM_PACKAGE);
  assert.equal(results[0].isPreferred, true);
  assert.ok(results.slice(2).every(r => r.isPreferred === false));
  assert.ok(results.every(r => r.documentType === "Actor" && typeof r.uuid === "string" && r.uuid.length > 0));
  assert.equal(results[0].uuid, "Compendium.world.lib-fey.Actor.lib-a");
  assert.ok(libPack.calls.getIndex[0].fields.includes("system.level"), "resolver requests level field in index");
  assert.ok(libPack.calls.getIndex[0].fields.includes("system.monsterType"), "resolver requests monsterType field in index");
  assert.equal(itemPack.calls.getIndex.length, 0, "Item packs are not queried for Actor candidates");

  // No packs / empty packs / no compatible content -> [] without throwing.
  assert.deepEqual(await sw25SummonFairyCandidates({ packs: [], diagnostics: [] }), []);
  const noContentDiagnostics = [];
  assert.deepEqual(await sw25SummonFairyCandidates({
    packs: [makePack({ collection: "world.empty", entries: [] })],
    diagnostics: noContentDiagnostics
  }), []);
  assert.ok(noContentDiagnostics.some(d => d.code === "no-matching-documents"), "missing content is diagnosed");

  // Read-only-list absence: no fixed package required; other pack alone works.
  const solo = await sw25SummonFairyCandidates({ packs: [homePack], diagnostics: [] });
  assert.deepEqual(solo.map(r => r.name), ["Homebrew Plural", "Homebrew Titania"], "works with the preferred package absent");
  record("candidates resolve through shared local-compendium resolver, prefer library per document, exclude incompatible content");
}

// ── 3. Pick dialog (DialogV2.wait seam) ─────────────────────────────────────
{
  const candidates = [
    { uuid: "Compendium.world.a.Actor.1", name: "Aria" },
    { uuid: "Compendium.world.a.Actor.2", name: "Briar <script>" }
  ];
  const spell = { name: "Summon Fairy" };
  let capturedOptions = null;
  const selected = await sw25SelectFairyDialog({ spell, candidates }, {
    dialog: {
      wait: async options => {
        capturedOptions = options;
        return "1";
      }
    }
  });
  assert.equal(selected, "Compendium.world.a.Actor.2", "returns the selected candidate uuid");
  assert.ok(capturedOptions?.content?.includes("Aria"), "dialog lists candidate names");
  assert.ok(capturedOptions.content.includes("Briar &lt;script&gt;"), "dialog escapes candidate names");
  assert.ok(/<input type="radio"[^>]*value="0"[^>]*checked/.test(capturedOptions.content), "first candidate checked by default");
  assert.ok(Array.isArray(capturedOptions.buttons) && capturedOptions.buttons.some(b => b.action === "cancel"), "cancel button present");
  assert.ok(capturedOptions.buttons.some(b => b.action === "summon" && b.default === true), "default summon button present");
  const summonButton = capturedOptions.buttons.find(b => b.action === "summon");
  assert.equal(summonButton.callback(null, { form: { elements: { fairy: { value: "1" } } } }), "1", "callback reads selected radio");

  for (const [label, answer] of [["cancel", "cancel"], ["null", null], ["blank", ""], ["out-of-range", "9"]]) {
    const out = await sw25SelectFairyDialog({ spell, candidates }, { dialog: { wait: async () => answer } });
    assert.equal(out, null, `${label} selection resolves null`);
  }
  assert.equal(await sw25SelectFairyDialog({ spell, candidates }, { dialog: { wait: async () => { throw new Error("dismissed"); } } }), null,
    "rejected/dismissed dialog resolves null");
  const notices = [];
  assert.equal(await sw25SelectFairyDialog({ spell, candidates }, { notice: m => notices.push(m) }), null,
    "no dialog available resolves null");
  assert.equal(notices.length, 1, "no dialog available reports a notice");
  assert.equal(notices[0].includes("Compendium."), false, "notice does not invent a compendium path");
  record("pick dialog lists candidates (escaped), honors selection, cancellation, and missing DialogV2");
}

// ── 4. Declaration (pre-cost; no MP handling here) ─────────────────────────
{
  const fairies = [
    { _id: "f1", name: "Aria", type: "monster", system: { level: 3, monsterType: "Fairy" } },
    { _id: "f2", name: "Briar", type: "monster", system: { level: 3, monsterType: "Fairies" } }
  ];
  const pack = makePack({ collection: "world.fey", entries: fairies });
  const spell = { name: "Summon Fairy" };

  // Non-Summon-Fairy spell: no declaration, no dialog, no notice.
  let selected = false;
  const other = await sw25DeclareSummonFairy({
    spell: { name: "Escape" },
    dialogs: { selectFairy: () => { selected = true; return "x"; } },
    env: { packs: [pack] }
  });
  assert.deepEqual(other, {}, "non-Summon-Fairy spell returns no declaration");
  assert.equal(selected, false, "non-Summon-Fairy spell never opens the fairy picker");

  // No candidates: informative notice + cancelled, picker never opens.
  const emptyNotices = [];
  let pickerOpened = false;
  const empty = await sw25DeclareSummonFairy({
    spell,
    dialogs: { selectFairy: () => { pickerOpened = true; return null; } },
    env: { packs: [], notice: m => emptyNotices.push(m), diagnostics: [] }
  });
  assert.deepEqual(empty, { cancelled: true });
  assert.equal(pickerOpened, false, "no picker without candidates");
  assert.equal(emptyNotices.length, 1, "empty candidates inform once");
  assert.ok(/level-3 fairy/i.test(emptyNotices[0]), "notice explains the missing level-3 fairy");
  assert.ok(/local compend/i.test(emptyNotices[0]), "notice points to local compendia, not a required package");
  assert.equal(new RegExp(`${SW25_PREFERRED_LOCAL_COMPENDIUM_PACKAGE}|Compendium\\.`, "i").test(emptyNotices[0]), false,
    "notice never names the optional preferred package or a compendium UUID");

  // Cancelled pick: cancelled with no extra notice.
  const cancelNotices = [];
  const cancelled = await sw25DeclareSummonFairy({
    spell,
    dialogs: { selectFairy: async request => {
      assert.ok(Array.isArray(request.candidates) && request.candidates.length === 2);
      return null;
    } },
    env: { packs: [pack], notice: m => cancelNotices.push(m), diagnostics: [] }
  });
  assert.deepEqual(cancelled, { cancelled: true });
  assert.equal(cancelNotices.length, 0, "a user-cancelled pick adds no duplicate notice");

  // Chosen candidate: transient sourceUuid + display name.
  let capturedRequest = null;
  const declared = await sw25DeclareSummonFairy({
    spell,
    dialogs: { selectFairy: async request => {
      capturedRequest = request;
      return request.candidates[1].uuid;
    } },
    env: { packs: [pack], diagnostics: [] }
  });
  assert.equal(declared.sourceUuid, "Compendium.world.fey.Actor.f2");
  assert.equal(declared.name, "Briar");
  assert.equal(Object.hasOwn(declared, "packId"), false);
  assert.equal(capturedRequest.spell, spell);
  assert.equal(capturedRequest.candidates.length, 2);

  // Unknown/stale chosen uuid is never accepted silently.
  const staleNotices = [];
  const stale = await sw25DeclareSummonFairy({
    spell,
    dialogs: { selectFairy: async () => "Compendium.world.fey.Actor.gone" },
    env: { packs: [pack], notice: m => staleNotices.push(m), diagnostics: [] }
  });
  assert.deepEqual(stale, { cancelled: true });
  assert.equal(staleNotices.length, 1, "stale selection informs and cancels");
  record("declare aborts non-matching spells, missing content, cancelled/stale picks; returns transient sourceUuid");
}

// ── 5. World Actor + Token creation, ownership, provenance, rollback ────────
function fakeSourceActor() {
  return {
    id: "source-actor",
    documentName: "Actor",
    toObject() {
      return {
        _id: "source-actor",
        folder: "source-folder",
        name: "Aria",
        type: "monster",
        system: { level: 3, monsterType: "Fairy", sourceUrl: "https://example.test/monster:aria" },
        ownership: { default: 0, existingUser: 2 },
        flags: { existing: { keep: true }, core: { sourceId: "old-source" } }
      };
    }
  };
}

function makeCreateEnv(overrides = {}) {
  const calls = { fromUuid: [], createActor: [], actorUpdate: [], actorDelete: 0, tokenCreate: [], notices: [] };
  const createdActor = {
    id: "world-actor-1",
    name: "Aria",
    uuid: "Actor.world-actor-1",
    ownership: { default: 0, existingUser: 2 },
    async update(patch) {
      calls.actorUpdate.push(patch);
      this.ownership = patch.ownership ?? this.ownership;
    },
    async delete() {
      calls.actorDelete++;
    }
  };
  const createdToken = { id: "token-1", uuid: "Scene.scene-1.Token.token-1", name: "Aria" };
  const scene = {
    id: "scene-1",
    grid: { size: 100 },
    async createEmbeddedDocuments(type, payload) {
      calls.tokenCreate.push({ type, payload });
      return [createdToken];
    }
  };
  const casterToken = { x: 100, y: 200, width: 1, height: 1 };
  const env = {
    async fromUuid(uuid) {
      calls.fromUuid.push(uuid);
      return uuid === "Compendium.world.fey.Actor.f1" ? fakeSourceActor() : null;
    },
    async createActor(data) {
      calls.createActor.push(data);
      return { ...createdActor, name: data.name, ownership: data.ownership ?? createdActor.ownership,
        update: createdActor.update.bind(createdActor),
        delete: createdActor.delete.bind(createdActor) };
    },
    notice: message => calls.notices.push(message),
    ...overrides
  };
  return { env, scene, casterToken, calls, createdActor, createdToken };
}

{
  const { env, scene, casterToken, calls, createdToken } = makeCreateEnv();
  const created = await sw25CreateSummonedFairy({
    sourceUuid: "Compendium.world.fey.Actor.f1",
    casterUserId: "player-1",
    scene,
    casterToken
  }, env);

  assert.ok(created?.actor && created?.token === createdToken, "returns created actor + token");
  assert.deepEqual(calls.fromUuid, ["Compendium.world.fey.Actor.f1"], "resolves source UUID via shared resolver seam");
  assert.equal(calls.createActor.length, 1);
  const data = calls.createActor[0];
  assert.equal(Object.hasOwn(data, "_id"), false, "source _id removed");
  assert.equal(Object.hasOwn(data, "folder"), false, "source folder removed");
  assert.equal(data.name, "Aria", "statblock name preserved");
  assert.equal(data.system.sourceUrl, "https://example.test/monster:aria", "sourceUrl provenance preserved");
  assert.equal(data.flags.core.sourceId, "Compendium.world.fey.Actor.f1", "import provenance records transient source UUID");
  assert.equal(data.flags.existing.keep, true, "unrelated flags preserved");
  assert.equal(Object.hasOwn(data.flags.core, "packId"), false, "no pack id recorded");
  assert.deepEqual(calls.actorUpdate, [{ ownership: { default: 0, existingUser: 2, "player-1": 3 } }],
    "OWNER (3) granted to caster user while preserving existing ownership entries");
  assert.equal(calls.tokenCreate.length, 1);
  assert.deepEqual(calls.tokenCreate[0], {
    type: "Token",
    payload: [{ actorId: "world-actor-1", name: "Aria", x: 150, y: 250, actorLink: true }]
  }, "token placed at caster center (x + width*grid/2, y + height*grid/2), linked to the independent actor");
  assert.equal(calls.notices.length, 0);

  // Source pack disappears after import: created world documents are independent.
  env.fromUuid = async () => null;
  const again = await sw25CreateSummonedFairy({
    sourceUuid: "Compendium.world.fey.Actor.f1",
    casterUserId: null,
    scene,
    casterToken
  }, { ...env, notice: () => {} });
  assert.equal(again, null, "a missing source compendium document informs and yields null");
  assert.equal(created.actor.name, "Aria", "world actor copy remains usable without the source pack");
  assert.equal(created.token.uuid, "Scene.scene-1.Token.token-1", "world token remains independent of the source pack");
  record("import creates independent world Actor + linked Token, grants OWNER, preserves provenance/name/sourceUrl");
}

{
  // casterToken.center takes precedence when present (scene pixels).
  const { env, scene, calls } = makeCreateEnv();
  const token = { x: 1, y: 2, width: 2, height: 2, center: { x: 333, y: 444 } };
  const created = await sw25CreateSummonedFairy({
    sourceUuid: "Compendium.world.fey.Actor.f1",
    casterUserId: null,
    scene,
    casterToken: token
  }, env);
  assert.ok(created);
  assert.equal(calls.tokenCreate[0].payload[0].x, 333);
  assert.equal(calls.tokenCreate[0].payload[0].y, 444);
  assert.equal(calls.actorUpdate.length, 0, "no ownership update when casterUserId is falsy");
  record("token center uses casterToken.center; missing casterUserId skips ownership update");
}

{
  // Missing scene or casterToken rolls back the just-created actor.
  for (const [label, scene, casterToken] of [
    ["missing scene", null, { x: 100, y: 200, width: 1, height: 1 }],
    ["missing caster token", { grid: { size: 100 }, async createEmbeddedDocuments() { return []; } }, null]
  ]) {
    const { env, calls, scene: defaultScene, casterToken: defaultToken } = makeCreateEnv();
    const result = await sw25CreateSummonedFairy({
      sourceUuid: "Compendium.world.fey.Actor.f1",
      casterUserId: "player-1",
      scene: scene ?? null,
      casterToken: casterToken ?? null
    }, { ...env, ...(scene ? { createToken: async () => [] } : {}) });
    assert.equal(result, null, `${label}: returns null`);
    assert.equal(calls.actorDelete, 1, `${label}: created actor is rolled back`);
    assert.equal(calls.tokenCreate.length, 0, `${label}: no token creation attempted`);
    assert.equal(calls.notices.length, 1, `${label}: notice reported`);
  }
  record("missing scene/casterToken rolls back the created world Actor and informs");
}

{
  // Token creation failure rolls back the actor.
  const { env, scene, casterToken, calls } = makeCreateEnv();
  const failingEnv = {
    ...env,
    createToken: async (sceneArg, payload) => {
      calls.tokenCreate.push({ sceneArg, payload });
      throw new Error("canvas locked");
    }
  };
  const result = await sw25CreateSummonedFairy({
    sourceUuid: "Compendium.world.fey.Actor.f1",
    casterUserId: "player-1",
    scene,
    casterToken
  }, failingEnv);
  assert.equal(result, null);
  assert.equal(calls.actorDelete, 1, "actor rolled back when token creation throws");
  assert.equal(calls.notices.length, 1, "token failure informs");

  // Token creation returning empty array also rolls back.
  const emptyTokenEnv = { ...env, createToken: async () => [] };
  const result2 = await sw25CreateSummonedFairy({
    sourceUuid: "Compendium.world.fey.Actor.f1",
    casterUserId: "player-1",
    scene,
    casterToken
  }, emptyTokenEnv);
  assert.equal(result2, null);
  assert.equal(calls.actorDelete, 2, "actor rolled back when token creation yields no token");
  record("token creation failure or empty result rolls back the Actor and informs");
}

{
  // Missing source / missing Actor.create seam.
  const { env, scene, casterToken, calls } = makeCreateEnv();
  const missing = await sw25CreateSummonedFairy({
    sourceUuid: "Compendium.world.fey.Actor.gone",
    casterUserId: "player-1",
    scene,
    casterToken
  }, env);
  assert.equal(missing, null);
  assert.equal(calls.createActor.length, 0, "missing source creates nothing");
  assert.equal(calls.notices.length, 1, "missing source informs");

  const noCreator = await sw25CreateSummonedFairy({
    sourceUuid: "Compendium.world.fey.Actor.f1",
    casterUserId: "player-1",
    scene,
    casterToken
  }, { fromUuid: env.fromUuid, notice: message => calls.notices.push(message) });
  assert.equal(noCreator, null, "missing Actor.create (headless) returns null safely");
  assert.equal(calls.notices.length, 2, "missing creator informs");
  record("missing source or unavailable Actor.create returns null with informative notice");
}

// ── 6. Effect application payload (restriction + duration encoding) ────────
{
  const spell = { uuid: "Actor.world-actor-1.Item.spell-1", name: "Summon Fairy" };
  const caster = { uuid: "Actor.world-actor-1", name: "Lola" };
  const anchor = { round: 4, tokenId: "token-1" };
  const inCombat = sw25SummonFairyApplication({
    spell,
    caster,
    successValue: 13,
    successValueSource: "sheet",
    anchor,
    castId: "cast-1"
  });
  assert.equal(inCombat.family, "Summon Fairy");
  assert.equal(inCombat.rank, 0);
  assert.deepEqual(inCombat.cast, { successValue: 13 });
  assert.equal(inCombat.successValueSource, "sheet");
  assert.equal(inCombat.castId, "cast-1");
  assert.equal(inCombat.casterUUID, "Actor.world-actor-1");
  assert.equal(inCombat.isMagical, true);
  assert.equal(inCombat.origin, "Actor.world-actor-1.Item.spell-1");
  assert.deepEqual(inCombat.restriction, {
    facet: "spellcast",
    spellTag: "fairy-magic",
    note: "Summon Fairy — the caster may not cast any Fairy Magic (CR II p. 161)"
  }, "restriction is exact (facet spellcast + tag fairy-magic + note), with no mode field");
  assert.equal(Object.hasOwn(inCombat.restriction, "mode"), false, "no mode field in spellcast restriction payload");
  assert.equal(inCombat.durationScale, "rounds");
  assert.equal(inCombat.initialDuration, 3);
  assert.equal(inCombat.remainingDuration, 3);
  assert.equal(inCombat.durationAnchor, anchor, "durationAnchor passed verbatim");

  const outOfCombat = sw25SummonFairyApplication({
    spell: null,
    caster: null,
    successValue: 9,
    successValueSource: null,
    anchor: null,
    castId: null
  });
  assert.equal(outOfCombat.origin, null);
  assert.equal(outOfCombat.casterUUID, null);
  assert.equal(outOfCombat.durationScale, "other");
  assert.equal(outOfCombat.initialDuration, null);
  assert.equal(outOfCombat.remainingDuration, null);
  assert.deepEqual(outOfCombat.sourceDuration, { unit: "seconds", amount: 30 }, "3 rounds x 10 seconds");
  assert.equal(Object.hasOwn(outOfCombat, "durationAnchor"), false, "no invented anchor out of combat");
  assert.equal(Object.hasOwn(outOfCombat.restriction, "mode"), false);
  record("application payload preserves restriction contract and combat/out-of-combat duration encoding");
}

console.log(`PASS: entities-summon-fairy-service (${passed} groups)`);
