// Sword World 2.5 - temporary grant registry + compendium resolution (Phase 11a, M26).
//
// Covers module/rules/temporary-grants.mjs and module/data/temporary-grant-registry.json:
//   1. Registry integrity: 17 provenance rows (Weapon Mastery 10 + Magician 6 +
//      Sharp Attacker 1), every row cited, wildcards carry choices, identifiers only.
//   2. Resolution through the shared local-compendium resolver (fake packs via
//      the env contract — never touches LevelDB):
//      slug match wins; normalized-name fallback; wrong type never matches;
//      no packs -> not-found naming the feat; unknown-grant; missing-choice;
//      bad-choice.
//   3. Possession (permanent renamed feat, temporary flagged Item, wildcard choice).
//   4. sw25AvailableGrantOptions: possessed/unresolvable removed, wildcard
//      expansion, everything possessed -> [].
//   5. Grace helpers: race mapping (Dwarf alias both ways), active-effect
//      exclusion, no race Item -> all four offered.
//
// Evidence: temp/p11a-grant-dump.json (27 feats from the feats pack) and
// temp/p11a-grant-choices.json (Wizard-type classes + wildcard feat texts).

import assert from "node:assert/strict";

const grantsModule = await import("../module/rules/temporary-grants.mjs");
const {
  sw25TemporaryGrantRegistry,
  sw25TemporaryGrantById,
  sw25SpellGrantBinding,
  sw25NormalizeGrantName,
  sw25GrantInstanceName,
  sw25ResolveTemporaryGrant,
  sw25TargetPossessesGrant,
  sw25AvailableGrantOptions,
  sw25ValidateGrantDeclaration,
  sw25M26PrerequisiteNote,
  SW25_GRACE_RACE_MAP,
  sw25GraceOptionsForTarget
} = grantsModule;

// ── 1. Registry integrity ──────────────────────────────────────────────────

console.log("=== 1. Registry integrity ===");
{
  const registry = sw25TemporaryGrantRegistry();
  assert.equal(registry.version, 1, "registry version");
  const grants = registry.grants;
  assert.equal(Array.isArray(grants), true);
  assert.equal(grants.length, 17, "17 grant rows (10 Weapon Mastery + 6 Magician + 1 Sharp Attacker)");

  for (const row of grants) {
    assert.equal(row.itemType, "feat", `${row.grantId}: itemType is feat`);
    for (const field of ["grantId", "printedName", "sourceSlug", "citation"]) {
      assert.ok(
        typeof row[field] === "string" && row[field].trim().length > 0,
        `${row.grantId ?? "?"}: ${field} is a non-empty string`
      );
    }
    assert.ok(
      ["none", "weaponCategory", "wizardClass"].includes(row.specialization),
      `${row.grantId}: specialization is one of the closed set`
    );
    if (row.specialization !== "none") {
      assert.ok(Array.isArray(row.choices) && row.choices.length > 0, `${row.grantId}: wildcard carries choices`);
      assert.ok(row.choices.every(choice => typeof choice === "string" && choice.trim().length > 0));
    }
  }

  // The validated M26 bindings (ledger rows, 2026-12-27) define the lists.
  const weaponMasteryIds = [
    "dodge", "targeting", "weapon-proficiency-a", "dual-wielding", "repeated-strike-i",
    "aimed-attack-i", "power-strike-i", "taunting-strike-i", "lethal-strike-i", "armor-piercer-i"
  ];
  const magicianIds = ["targeting", "magic-convergence", "magic-control", "hawk-eye", "violentcast-i", "mp-save"];

  // Per-list uniqueness: every id of both lists is present, and the printed
  // names inside each list are distinct.
  for (const id of weaponMasteryIds) {
    assert.ok(sw25TemporaryGrantById(id), `Weapon Mastery grant ${id} is in the registry`);
  }
  for (const id of magicianIds) {
    assert.ok(sw25TemporaryGrantById(id), `Magician grant ${id} is in the registry`);
  }
  assert.equal(new Set(weaponMasteryIds.map(id => sw25TemporaryGrantById(id).printedName)).size, 10);
  assert.equal(new Set(magicianIds.map(id => sw25TemporaryGrantById(id).printedName)).size, 6);

  // Provenance rows: Targeting is shared by Weapon Mastery and Magician;
  // Aimed Attack I is shared by Weapon Mastery and Sharp Attacker.
  const byId = new Map();
  for (const row of grants) {
    byId.set(row.grantId, [...(byId.get(row.grantId) ?? []), row]);
  }
  assert.equal(byId.size, 15, "15 unique grantIds across 17 provenance rows");
  assert.equal(byId.get("targeting").length, 2, "Targeting appears in both lists");
  assert.equal(byId.get("aimed-attack-i").length, 2, "Aimed Attack I appears in Weapon Mastery and Sharp Attacker");
  for (const [id, rows] of byId) {
    assert.equal(new Set(rows.map(r => r.printedName)).size, 1, `${id}: rows name the same feat`);
    assert.equal(new Set(rows.map(r => r.sourceSlug)).size, 1, `${id}: rows carry the same slug`);
  }
  assert.ok(
    byId.get("targeting").some(r => /CR I p\. 223/.test(r.citation)) &&
      byId.get("targeting").some(r => /CR II p\. 131/.test(r.citation)),
    "Targeting rows carry both printed citations"
  );
  assert.ok(
    byId.get("aimed-attack-i").some(r => /ML p\. 21/.test(r.citation)),
    "Aimed Attack I carries the Sharp Attacker citation"
  );

  // aimed-attack-i is a plain (non-wildcard) grant.
  const aimed = grants.find(row => row.grantId === "aimed-attack-i");
  assert.equal(aimed.specialization, "none");
  assert.equal(aimed.printedName, "Aimed Attack I");
  assert.equal(aimed.sourceSlug, "aimed-attack-i");

  // Wildcard rows.
  const weaponProficiency = grants.find(row => row.grantId === "weapon-proficiency-a");
  assert.equal(weaponProficiency.specialization, "weaponCategory");
  assert.ok(weaponProficiency.choices.includes("Swords") && weaponProficiency.choices.includes("Axes"));
  const mpSave = grants.find(row => row.grantId === "mp-save");
  assert.equal(mpSave.specialization, "wizardClass");
  assert.ok(mpSave.choices.includes("Sorcerer") && mpSave.choices.includes("Priest"));

  // Identifiers only: no compendium UUIDs and no pack/package/collection keys.
  const serialized = JSON.stringify(registry);
  assert.ok(!/Compendium\./i.test(serialized), "registry carries no compendium UUIDs");
  for (const row of grants) {
    for (const key of ["pack", "packId", "package", "packageName", "collection", "uuid"]) {
      assert.equal(Object.hasOwn(row, key), false, `${row.grantId}: carries no ${key} identifier`);
    }
  }

  // Normalization + instance naming.
  assert.equal(sw25NormalizeGrantName("  Weapon   Proficiency  A "), "weapon proficiency a");
  assert.equal(sw25NormalizeGrantName(null), "");
  assert.equal(sw25GrantInstanceName(aimed), "Aimed Attack I", "plain grant instance keeps the printed name");
  assert.equal(sw25GrantInstanceName(weaponProficiency, "Swords"), "Weapon Proficiency A/Swords");
  assert.equal(sw25GrantInstanceName(weaponProficiency, "swords"), "Weapon Proficiency A/Swords", "choice normalized to the printed spelling");
  assert.equal(sw25GrantInstanceName(mpSave, "Sorcerer"), "MP Save/Sorcerer");
}

// ── Shared fake-pack helpers ───────────────────────────────────────────────

function makeEnv(entries, { label = "Fake Feats" } = {}) {
  const docs = new Map();
  const pack = {
    collection: "arbitrary.feats",
    documentName: "Item",
    metadata: { id: "arbitrary.feats", packageName: "arbitrary", label },
    visible: true,
    testUserPermission: () => true,
    async getIndex() { return entries; },
    async getDocuments() { return entries; },
    getUuid(id) { return `Compendium.arbitrary.feats.Item.${id}`; }
  };
  for (const entry of entries) {
    docs.set(pack.getUuid(entry._id), {
      documentName: "Item",
      type: entry.type,
      name: entry.name,
      system: { ...(entry.system ?? {}) },
      toObject() { return { name: entry.name, type: entry.type, system: { ...(entry.system ?? {}) } }; }
    });
  }
  return { packs: [pack], fromUuid: async uuid => docs.get(uuid) ?? null };
}

const featEntry = (id, name, sourceUrl) => ({ _id: id, name, type: "feat", system: { sourceUrl } });

// ── 2. Resolution ──────────────────────────────────────────────────────────

console.log("=== 2. Resolution through the local compendium resolver ===");
{
  // Slug match wins.
  const slugEnv = makeEnv([featEntry("f1", "Dodge", "https://example.test/feat:dodge")]);
  const slugResult = await sw25ResolveTemporaryGrant({ grantId: "dodge", env: slugEnv });
  assert.equal(slugResult.ok, true, "slug match resolves");
  assert.equal(slugResult.itemData.name, "Dodge");
  assert.equal(slugResult.packLabel, "Fake Feats", "pack label reported");

  // Normalized-name fallback when the slug differs (case/spaces collapsed).
  const nameEnv = makeEnv([featEntry("f2", "  Power   Strike   I ", "https://example.test/feat:other-slug")]);
  const nameResult = await sw25ResolveTemporaryGrant({ grantId: "power-strike-i", env: nameEnv });
  assert.equal(nameResult.ok, true, "normalized-name fallback resolves");
  assert.equal(nameResult.itemData.name, "  Power   Strike   I ");

  // Wrong type (a spell Item named like the feat) never matches.
  const wrongTypeEnv = makeEnv([
    { _id: "s1", name: "Dodge", type: "spell", system: { sourceUrl: "https://example.test/feat:dodge" } }
  ]);
  const wrongType = await sw25ResolveTemporaryGrant({ grantId: "dodge", env: wrongTypeEnv });
  assert.equal(wrongType.ok, false);
  assert.equal(wrongType.code, "not-found");
  assert.match(wrongType.error, /Dodge/, "the error names the feat");

  // No packs -> not-found naming the feat.
  const noPacks = await sw25ResolveTemporaryGrant({ grantId: "dodge", env: { packs: [], fromUuid: async () => null } });
  assert.equal(noPacks.ok, false);
  assert.equal(noPacks.code, "not-found");
  assert.match(noPacks.error, /Dodge/, "the error names the feat when no pack is available");

  // Unknown grantId.
  const unknown = await sw25ResolveTemporaryGrant({ grantId: "no-such-grant", env: slugEnv });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, "unknown-grant");

  // Wildcard without choice -> missing-choice.
  const wildcardEnv = makeEnv([
    featEntry("w1", "Weapon Proficiency A/**", "https://example.test/feat:weapon-proficiency-a"),
    featEntry("m1", "MP Save/**", "https://example.test/feat:mp-save")
  ]);
  const missingChoice = await sw25ResolveTemporaryGrant({ grantId: "weapon-proficiency-a", env: wildcardEnv });
  assert.equal(missingChoice.ok, false);
  assert.equal(missingChoice.code, "missing-choice");
  const blankChoice = await sw25ResolveTemporaryGrant({ grantId: "weapon-proficiency-a", choice: "   ", env: wildcardEnv });
  assert.equal(blankChoice.code, "missing-choice", "blank choice is missing");

  // Bad choice -> bad-choice.
  const badChoice = await sw25ResolveTemporaryGrant({ grantId: "weapon-proficiency-a", choice: "Laser Cannon", env: wildcardEnv });
  assert.equal(badChoice.ok, false);
  assert.equal(badChoice.code, "bad-choice");

  // Wildcard valid choice resolves (the compendium names wildcard feats with /**).
  const swordResult = await sw25ResolveTemporaryGrant({ grantId: "weapon-proficiency-a", choice: "Swords", env: wildcardEnv });
  assert.equal(swordResult.ok, true, "wildcard choice resolves via slug");
  assert.equal(swordResult.itemData.name, "Weapon Proficiency A/**");
  const mpSaveResult = await sw25ResolveTemporaryGrant({ grantId: "mp-save", choice: "Sorcerer", env: wildcardEnv });
  assert.equal(mpSaveResult.ok, true, "MP Save class choice resolves");
  const badClass = await sw25ResolveTemporaryGrant({ grantId: "mp-save", choice: "Fighter", env: wildcardEnv });
  assert.equal(badClass.code, "bad-choice", "a non-wizard class is rejected");
}

// ── 3. Possession ──────────────────────────────────────────────────────────

console.log("=== 3. Possession ===");
{
  const dodge = sw25TemporaryGrantById("dodge");
  const weaponProficiency = sw25TemporaryGrantById("weapon-proficiency-a");

  // Permanent feat matching slug + renamed name.
  const renamed = {
    items: [{ type: "feat", name: "Dodge (Improved)", system: { sourceUrl: "https://example.test/feat:dodge" } }]
  };
  assert.equal(sw25TargetPossessesGrant(renamed, dodge), true, "permanent renamed feat matches by slug");

  // Temporary flagged Item matching (flag grantId; no sourceUrl needed).
  const temporary = {
    items: [{
      type: "feat",
      name: "Dodge",
      system: {},
      flags: {
        "sw25-taka": {
          temporaryGrant: {
            effectId: "ef-1",
            spellName: "Weapon Mastery",
            castId: "cast-1",
            grantId: "dodge"
          }
        }
      }
    }]
  };
  assert.equal(sw25TargetPossessesGrant(temporary, dodge), true, "temporary flagged feat matches");

  // A flagged item of a DIFFERENT grant does not match.
  const temporaryOther = {
    items: [{
      type: "feat",
      name: "Dodge",
      system: {},
      flags: { "sw25-taka": { temporaryGrant: { effectId: "ef-1", spellName: "Weapon Mastery", castId: "cast-1", grantId: "targeting" } } }
    }]
  };
  assert.equal(sw25TargetPossessesGrant(temporaryOther, dodge), false, "foreign grantId flag does not match");

  // Wildcard: instance name carries the choice.
  const swords = {
    items: [{ type: "feat", name: "Weapon Proficiency A/Swords", system: { sourceUrl: "https://example.test/feat:weapon-proficiency-a" } }]
  };
  assert.equal(sw25TargetPossessesGrant(swords, weaponProficiency, "Swords"), true, "wildcard instance matches its choice");
  assert.equal(sw25TargetPossessesGrant(swords, weaponProficiency, "Axes"), false, "different choice is not possessed");
  const lowerChoice = {
    items: [{ type: "feat", name: "  WEAPON   PROFICIENCY A/SWORDS ", system: { sourceUrl: "https://example.test/feat:weapon-proficiency-a" } }]
  };
  assert.equal(sw25TargetPossessesGrant(lowerChoice, weaponProficiency, "Swords"), true, "name compare is normalized");

  // No match.
  const other = { items: [{ type: "feat", name: "Hawk Eye", system: { sourceUrl: "https://example.test/feat:hawk-eye" } }] };
  assert.equal(sw25TargetPossessesGrant(other, dodge), false, "unrelated feat does not match");

  // Non-feat Items never count.
  const spellItem = { items: [{ type: "spell", name: "Dodge", system: { sourceUrl: "https://example.test/feat:dodge" } }] };
  assert.equal(sw25TargetPossessesGrant(spellItem, dodge), false, "only feat Items count");
  assert.equal(sw25TargetPossessesGrant({}, dodge), false, "target without items possesses nothing");
  assert.equal(sw25TargetPossessesGrant(null, dodge), false, "null target possesses nothing");
}

// ── 4. sw25AvailableGrantOptions ───────────────────────────────────────────

console.log("=== 4. Available grant options ===");
{
  // Binding reader (rule-validated M26 rows of the real catalogue).
  const weaponMastery = { name: "Weapon Mastery" };
  const binding = sw25SpellGrantBinding(weaponMastery);
  assert.ok(binding, "Weapon Mastery carries an M26 binding");
  assert.equal(binding.mode, "choice-dialog");
  assert.equal(binding.grantIds.length, 10);
  assert.equal(sw25SpellGrantBinding({ name: "Fireball" }), null, "spell without M26 -> null");
  const sharpBinding = sw25SpellGrantBinding({ name: "Sharp Attacker" });
  assert.deepEqual(sharpBinding.grantIds, ["aimed-attack-i"]);
  const magicianBinding = sw25SpellGrantBinding({ name: "Magician" });
  assert.equal(magicianBinding.grantIds.length, 6);
  assert.equal(magicianBinding.prerequisiteNote, true);

  // Only the resolvable feats are offered; the rest are dropped.
  const partialEnv = makeEnv([
    featEntry("a", "Dodge", "https://example.test/feat:dodge"),
    featEntry("b", "Targeting", "https://example.test/feat:targeting")
  ]);
  const options = await sw25AvailableGrantOptions({ target: { items: [] }, spell: weaponMastery, env: partialEnv });
  assert.deepEqual(
    options.map(o => o.grant.grantId).sort(),
    ["dodge", "targeting"],
    "unresolvable feats are removed; resolvable ones offered"
  );
  assert.ok(options.every(o => o.resolvable === true));

  // Possessed options are removed.
  const targetWithDodge = {
    items: [{ type: "feat", name: "Dodge", system: { sourceUrl: "https://example.test/feat:dodge" } }]
  };
  const withoutDodge = await sw25AvailableGrantOptions({ target: targetWithDodge, spell: weaponMastery, env: partialEnv });
  assert.deepEqual(withoutDodge.map(o => o.grant.grantId), ["targeting"], "possessed options are removed");

  // Wildcard expansion: one option per weapon category.
  const wildcardEnv = makeEnv([featEntry("w", "Weapon Proficiency A/**", "https://example.test/feat:weapon-proficiency-a")]);
  const wildcardOptions = await sw25AvailableGrantOptions({ target: { items: [] }, spell: weaponMastery, env: wildcardEnv });
  assert.equal(wildcardOptions.length, 12, "wildcard expands per weapon category");
  assert.ok(wildcardOptions.every(o => o.grant.grantId === "weapon-proficiency-a" && typeof o.choice === "string"));
  assert.equal(new Set(wildcardOptions.map(o => o.choice)).size, 12, "every weapon category offered once");

  // Everything possessed -> empty array (Sharp Attacker's single grant).
  const aimedEnv = makeEnv([featEntry("c", "Aimed Attack I", "https://example.test/feat:aimed-attack-i")]);
  const aimingTarget = {
    items: [{ type: "feat", name: "Aimed Attack I", system: { sourceUrl: "https://example.test/feat:aimed-attack-i" } }]
  };
  const noneLeft = await sw25AvailableGrantOptions({ target: aimingTarget, spell: { name: "Sharp Attacker" }, env: aimedEnv });
  assert.deepEqual(noneLeft, [], "everything possessed -> empty array");

  // No M26 binding -> empty array.
  assert.deepEqual(
    await sw25AvailableGrantOptions({ target: { items: [] }, spell: { name: "Fireball" }, env: partialEnv }),
    []
  );
}

// ── 5. Grace helpers ───────────────────────────────────────────────────────

console.log("=== 5. Grace helpers (Grace of Lumiere) ===");
{
  assert.deepEqual(SW25_GRACE_RACE_MAP, {
    human: "Change Fate",
    elf: "Gentle Water",
    dwarf: ["Flame Body", "Body Of Flame"],
    lildraken: "Wings of the Wind"
  });

  const allFour = ["Change Fate", "Gentle Water", "Body Of Flame", "Wings Of The Wind"];
  // No race Item -> all four offered.
  assert.deepEqual(sw25GraceOptionsForTarget({ items: [], effects: [] }), allFour);
  assert.deepEqual(sw25GraceOptionsForTarget({}), allFour, "missing items/effects -> all four");
  // Unmapped race -> all four offered.
  assert.deepEqual(sw25GraceOptionsForTarget({ items: [{ type: "race", name: "Runefolk" }], effects: [] }), allFour);

  const withRace = name => ({ items: [{ type: "race", name }], effects: [] });
  assert.deepEqual(sw25GraceOptionsForTarget(withRace("Human")), ["Gentle Water", "Body Of Flame", "Wings Of The Wind"]);
  assert.deepEqual(sw25GraceOptionsForTarget(withRace("Elf")), ["Change Fate", "Body Of Flame", "Wings Of The Wind"]);
  assert.deepEqual(sw25GraceOptionsForTarget(withRace("Lildraken")), ["Change Fate", "Gentle Water", "Body Of Flame"]);
  assert.deepEqual(sw25GraceOptionsForTarget(withRace("  dwarf ")), ["Change Fate", "Gentle Water", "Wings Of The Wind"], "normalized race name");

  // Dwarf alias both ways: the race prints "Flame Body", the spell prints "Body Of Flame".
  assert.ok(
    !sw25GraceOptionsForTarget(withRace("Dwarf")).includes("Body Of Flame"),
    "the Dwarf race owns the spell's Body Of Flame choice"
  );
  assert.ok(
    !sw25GraceOptionsForTarget(withRace("Dwarf")).includes("Flame Body"),
    "the race spelling is never offered either"
  );

  // Active effect carrying a grace choice excludes it.
  const withEffect = ({ race = null, choice, kind = "grace-of-lumiere" } = {}) => ({
    items: race ? [{ type: "race", name: race }] : [],
    effects: [{
      flags: { "sw25-taka": { grantedAbility: { kind, choice, spellName: "Grace of Lumiere" } } }
    }]
  });
  assert.deepEqual(
    sw25GraceOptionsForTarget(withEffect({ choice: "Gentle Water" })),
    ["Change Fate", "Body Of Flame", "Wings Of The Wind"],
    "active grace effect excludes its choice"
  );
  assert.deepEqual(
    sw25GraceOptionsForTarget(withEffect({ choice: "Change Fate" })),
    ["Gentle Water", "Body Of Flame", "Wings Of The Wind"]
  );
  // Alias: an effect carrying the race spelling also excludes the spell spelling.
  assert.ok(
    !sw25GraceOptionsForTarget(withEffect({ choice: "Flame Body" })).includes("Body Of Flame"),
    "alias effect choice Flame Body excludes Body Of Flame"
  );
  // A different ability kind never excludes a grace.
  assert.deepEqual(
    sw25GraceOptionsForTarget(withEffect({ choice: "Gentle Water", kind: "pack-leader-aimed-attack" })),
    allFour,
    "non-grace grantedAbility does not exclude"
  );
  // Race + effect combined: only the remaining ones offered.
  assert.deepEqual(
    sw25GraceOptionsForTarget({ items: [{ type: "race", name: "Human" }], effects: withEffect({ choice: "Gentle Water" }).effects }),
    ["Body Of Flame", "Wings Of The Wind"]
  );
}

// ── 6. M26 binding reader (Task 8 dialog-assembly input) ───────────────────

console.log("=== 6. M26 binding reader: the five dialog-assembly inputs ===");
{
  const spellOf = name => ({ name });

  const mastery = sw25SpellGrantBinding(spellOf("Weapon Mastery"));
  assert.deepEqual(mastery.grantIds, [
    "dodge", "targeting", "weapon-proficiency-a", "dual-wielding", "repeated-strike-i",
    "aimed-attack-i", "power-strike-i", "taunting-strike-i", "lethal-strike-i", "armor-piercer-i"
  ], "Weapon Mastery carries the ten printed grants");
  assert.equal(mastery.mode, "choice-dialog");

  const magician = sw25SpellGrantBinding(spellOf("Magician"));
  assert.deepEqual(magician.grantIds, ["targeting", "magic-convergence", "magic-control", "hawk-eye", "violentcast-i", "mp-save"]);
  assert.equal(magician.prerequisiteNote, true, "Magician demands the printed prerequisite confirmation");

  const sharp = sw25SpellGrantBinding(spellOf("⏩Sharp Attacker"));
  assert.deepEqual(sharp.grantIds, ["aimed-attack-i"]);
  assert.equal(sharp.ability, "pack-leader-aimed-attack");

  const grace = sw25SpellGrantBinding(spellOf("Grace of Lumiere"));
  assert.equal(grace.ability, "grace-of-lumiere");
  assert.deepEqual(grace.choices, ["Change Fate", "Gentle Water", "Body Of Flame", "Wings Of The Wind"]);
  assert.equal(grace.grantIds, undefined, "graces are not registry grants");

  const lockOn = sw25SpellGrantBinding(spellOf("⏩Lock On"));
  assert.equal(lockOn.ability, "lock-on-targeting");
  assert.equal(lockOn.representation, "effect-info");
  assert.equal(lockOn.grantIds, undefined, "Lock On grants no feat");

  assert.equal(sw25SpellGrantBinding(spellOf("Troops of Ignis")), null, "an auto M26 row is inert");
  assert.equal(sw25SpellGrantBinding(spellOf("⏩Piercer")), null, "an auto M26 row is inert");
  assert.equal(sw25SpellGrantBinding(spellOf("Phase Veil")), null, "a non-M26 spell has no grant binding");
}

// ── 7. Declaration validation + printed prerequisite note ──────────────────

console.log("=== 7. Grant declaration validation + printed prerequisite note ===");
{
  assert.equal(sw25ValidateGrantDeclaration({ grantId: "dodge" }).ok, true, "a plain grant declares cleanly");
  const wpa = sw25ValidateGrantDeclaration({ grantId: "weapon-proficiency-a", choice: "swords" });
  assert.equal(wpa.ok, true, "a wildcard choice declares cleanly");
  assert.equal(wpa.choice, "Swords", "the choice is canonicalized to the printed spelling");
  assert.equal(sw25ValidateGrantDeclaration({ grantId: "mp-save", choice: "Sorcerer" }).ok, true);

  assert.equal(sw25ValidateGrantDeclaration({ grantId: "weapon-proficiency-a" }).code, "missing-choice");
  assert.equal(sw25ValidateGrantDeclaration({ grantId: "weapon-proficiency-a", choice: "   " }).code, "missing-choice");
  assert.equal(sw25ValidateGrantDeclaration({ grantId: "weapon-proficiency-a", choice: "Laser Cannon" }).code, "bad-choice");
  assert.equal(sw25ValidateGrantDeclaration({ grantId: "no-such-grant" }).code, "unknown-grant");
  assert.equal(sw25ValidateGrantDeclaration({}).code, "unknown-grant", "an absent grantId is unknown");

  assert.equal(
    sw25M26PrerequisiteNote({ name: "Magician" }),
    "The target must satisfy the prerequisites for learning the feat.",
    "the printed prerequisite sentence (CR II p. 131), never parsed"
  );
  assert.equal(sw25M26PrerequisiteNote({ name: "Weapon Mastery" }), null, "no note without the binding flag");
  assert.equal(sw25M26PrerequisiteNote({ name: "Grace of Lumiere" }), null);
  assert.equal(sw25M26PrerequisiteNote(null), null);
}

console.log("temporary-grants.test.mjs: OK - registry, resolution, possession, options and grace assertions passed");
