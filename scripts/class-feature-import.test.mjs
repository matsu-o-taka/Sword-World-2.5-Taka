import assert from "node:assert/strict";
import { SW25Importer } from "../module/importer/sw25-importer.mjs";

const featWithWikiHeading = SW25Importer.parseFeatMarkdown(`
Title: Sword World 2.5 Reference Wiki
Markdown Content:
# [**Sword World 2.5 Reference Wiki**](http://sw25.wikidot.com/)**
# Site Navigation
# Create a Page
Targeting
Prerequisite: None
Summary: Removes the ranged-attack penalty.
`, "https://sw25.wikidot.com/feat:targeting");
assert.equal(featWithWikiHeading.name, "Targeting");

const spell = SW25Importer.parseClassFeature(`
Title: Dull Weapon - Sword World 2.5 Reference Wiki
Markdown Content:
# Sword World 2.5 Reference Wiki
# Dull Weapon
Truespeech Spell, Level 1 Sorcerer Required
MP: 2
Target: 1 character
Range/Area: 2 (30m) / Target
Duration: 3 minutes (18 rounds)
Resistance: Negates
Reduces the damage caused by the target's weapon.
`, "https://sw25.wikidot.com/spell:dull-weapon", {
  classId: "sorcerer-id", className: "Sorcerer", featureType: "spell"
});

assert.equal(spell.name, "Dull Weapon");
assert.equal(spell.type, "spell");
assert.equal(spell.classId, "sorcerer-id");
assert.equal(spell.requirement, "Truespeech Spell, Level 1 Sorcerer Required");
assert.equal(spell.mpCost, 2);
assert.match(spell.metadata, /Range\/Area: 2 \(30m\)/);
assert.match(spell.description, /Reduces the damage/);

const damagingSpell = SW25Importer.parseClassFeature(`
# Energy Bolt
Truespeech, Level 1
Cost: MP5
Summary: Deals Power 10 damage
Creates an arrow of mana.
Power ③ ④ ⑤ ⑥ ⑦ ⑧ ⑨ ⑩ ⑪ ⑫ Crit
10 1 1 2 3 3 4 5 5 6 7 ⑩
`, "https://sw25.wikidot.com/spell:energy-bolt", {
  classId: "sorcerer-id", className: "Sorcerer", featureType: "spell"
});
assert.equal(damagingSpell.mpCost, 5);
assert.equal(damagingSpell.hasPowerTable, true);
assert.equal(damagingSpell.powerTable["3"], 1);
assert.equal(damagingSpell.powerTable["12"], 7);
assert.equal(damagingSpell.critical, 10);
assert.equal(damagingSpell.power, 10, "Spell Items retain Power so their local table can be synchronized from the catalog");
assert.equal(damagingSpell.cost, undefined, "Spell Items no longer carry the redundant `cost` field");
assert.equal(damagingSpell.featureType, undefined, "Spell Items no longer carry `featureType`");
assert.equal(damagingSpell.resourceData, undefined, "Spell Items no longer carry `resourceData`");
assert.equal(damagingSpell.rank, 0, "Base spell: rank 0 (shared identity parser)");
assert.equal(damagingSpell.minorAction, false);
assert.equal(damagingSpell.combatPreparation, false);

// Structured target/range/area/duration/resistance derivation (spell-data.mjs).
assert.equal(spell.target, "character");
assert.deepEqual(spell.range, { areas: 2, distance: 30 });
assert.equal(spell.area, "target");
assert.equal(spell.duration, "3 minutes (18 rounds)");
assert.equal(spell.resistance, "neg");
assert.equal(spell.usesFortitude, false);

const bulletSpell = SW25Importer.parseClassFeature(`
# Solid Bullet
Magitech, Level 1
Cost: MP1
Summary: Infuses a bullet with Power 20
Power ③ ④ ⑤ ⑥ ⑦ ⑧ ⑨ ⑩ ⑪ ⑫ Crit
20 1 2 3 4 5 6 7 8 9 10±0
`, "https://sw25.wikidot.com/spell:solid-bullet", {
  classId: "artificer-id", className: "Artificer", featureType: "spell"
});
assert.equal(bulletSpell.hasPowerTable, true);
assert.equal(bulletSpell.powerTable["3"], 1);
assert.equal(bulletSpell.powerTable["12"], 10);
assert.equal(bulletSpell.criticalModifier, 0);

const criticalBullet = SW25Importer.parseClassFeature(`
Title: ⏩Critical Bullet - Sword World 2.5 Reference Wiki
Markdown Content:
# ⏩Critical Bullet
Magitech, Level 2
Power ③ ④ ⑤ ⑥ ⑦ ⑧ ⑨ ⑩ ⑪ ⑫ Crit
20 1 2 3 4 5 6 7 8 9 10-1
`, "https://sw25.wikidot.com/spell:critical-bullet", {
  classId: "artificer-id", className: "Artificer", featureType: "spell"
});
assert.equal(criticalBullet.name, "Critical Bullet", "Phase 2: stored spell name is canonical — the leading ⏩ is authoring metadata");
assert.equal(criticalBullet.hasPowerTable, true);
assert.equal(criticalBullet.criticalModifier, -1);
assert.equal(criticalBullet.critical, 0, "A signed modifier is not an absolute threshold");
// ⏩Critical Bullet carries the Minor Action marker (persisted as the boolean).
assert.equal(criticalBullet.minorAction, true);
assert.equal(criticalBullet.rank, 0);

// ── Pipe-delimited Power Tables (Fairy Magic source format) ─────────────────
// The wiki renders these tables with ` | ` separators and circled result
// columns; the header line is followed by a blank line. The detector must
// normalize the separators, scan past the blank line, and still read the row.

const pipeTableSpell = SW25Importer.parseClassFeature(`
# Chaos Bomb
Fairy Magic, Level 3
Cost: MP11
Target: 1 character
Range/Area: 2 (30m) / Target
Duration: Instant
Resistance: Half
Type: Energy
Summary: Deals Power 30 damage
Condensed fairy energy explodes.

Power | ③ | ④ | ⑤ | ⑥ | ⑦ | ⑧ | ⑨ | ⑩ | ⑪ | ⑫ | Crit

30 | 2 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 10 | 10 | ⑩
`, "https://sw25.wikidot.com/fspell:chaos-bomb", {
  classId: "fairy-id", className: "Fairy Magic", featureType: "spell"
});
assert.equal(pipeTableSpell.hasPowerTable, true, "pipe-delimited header + row are recognized");
assert.equal(pipeTableSpell.power, 30);
assert.equal(pipeTableSpell.powerTable["3"], 2);
assert.equal(pipeTableSpell.powerTable["5"], 5);
assert.equal(pipeTableSpell.powerTable["12"], 10);
assert.equal(pipeTableSpell.critical, 10);
assert.equal(pipeTableSpell.criticalModifier, 0);
assert.deepEqual(pipeTableSpell.damageType, { nature: "magical", attribute: "Energy" });

// `Crit: None` is a valid table whose spell cannot crit (Flame Geyser).
const noCritPipeTableSpell = SW25Importer.parseClassFeature(`
# Flame Geyser
Fairy Magic, Level 13
Cost: MP23
Target: 1 area (6m radius)/All
Range/Area: 2 (30m) / Target
Duration: 3 minutes (18 rounds)
Resistance: Half
Type: Fire
Summary: Deals Power 20 damage
A gush of flame erupts.

Power | ③ | ④ | ⑤ | ⑥ | ⑦ | ⑧ | ⑨ | ⑩ | ⑪ | ⑫ | Crit

20 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | None
`, "https://sw25.wikidot.com/fspell:flame-geyser", {
  classId: "fairy-id", className: "Fairy Magic", featureType: "spell"
});
assert.equal(noCritPipeTableSpell.hasPowerTable, true, "a pipe table with Crit None is still a Power Table");
assert.equal(noCritPipeTableSpell.power, 20);
assert.equal(noCritPipeTableSpell.powerTable["3"], 1);
assert.equal(noCritPipeTableSpell.powerTable["12"], 10);
assert.equal(noCritPipeTableSpell.critical, 0, "Crit None resolves to no critical threshold");
assert.equal(noCritPipeTableSpell.criticalModifier, 0);
assert.deepEqual(noCritPipeTableSpell.damageType, { nature: "magical", attribute: "Fire" });

// A Markdown separator row between the header and the data row must be skipped.
const separatorPipeTableSpell = SW25Importer.parseClassFeature(`
# Freeze
Fairy Magic, Level 14
Cost: MP12
Type: Water/Ice
Summary: Deals Power 40 damage

Power | ③ | ④ | ⑤ | ⑥ | ⑦ | ⑧ | ⑨ | ⑩ | ⑪ | ⑫ | Crit
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
40 | 4 | 5 | 6 | 7 | 9 | 10 | 11 | 11 | 12 | 13 | ⑩
`, "https://sw25.wikidot.com/fspell:freeze", {
  classId: "fairy-id", className: "Fairy Magic", featureType: "spell"
});
assert.equal(separatorPipeTableSpell.hasPowerTable, true, "a separator row is skipped, not parsed as data");
assert.equal(separatorPipeTableSpell.power, 40);
assert.equal(separatorPipeTableSpell.powerTable["7"], 9);
assert.equal(separatorPipeTableSpell.critical, 10);

// ── Phase 2: canonical spell names, durationData persistence and the
// canonical duplicate/refresh lookup at the creation points. ────────────────

const quickShieldSpell = SW25Importer.parseClassFeature(`
Title: ⏩Quick Shield - Sword World 2.5 Reference Wiki
Markdown Content:
# ⏩Quick Shield
Sorcerer, Level 1
MP: 4
Target: Caster
Range/Area: Caster
Duration: 3 rounds
Resistance: None
Creates a barrier around the caster.
`, "https://sw25.wikidot.com/spell:quick-shield", {
  classId: "sorcerer-id", className: "Sorcerer", featureType: "spell"
});
assert.equal(quickShieldSpell.name, "Quick Shield", "Phase 2: spell imports store the canonical name");
assert.equal(quickShieldSpell.minorAction, true, "The ⏩ metadata is persisted as the boolean");
assert.equal(quickShieldSpell.combatPreparation, false);
assert.equal(quickShieldSpell.duration, "3 rounds");
assert.deepEqual(quickShieldSpell.durationData, {
  raw: "3 rounds",
  immediate: false,
  persistent: { scale: "rounds", amount: 3, unit: "rounds", sourceUnit: "rounds", sourceAmount: 3, nonIntegerRounds: false }
}, "spell imports persist the structured durationData");

{
  // The duplicate/refresh lookup compares CANONICAL names on BOTH sides:
  // an existing markered item is found by a now-canonical parse, and the
  // created spell carries the canonical name + durationData.
  globalThis.Item = globalThis.Item || {};
  globalThis.Item.create = async data => ({ ...data, id: "item-created" });
  const existingMarkered = {
    name: "⏩Quick Shield", type: "spell",
    system: { classId: "sorcerer-id" },
    update: async () => {}
  };
  const refreshActor = { items: [existingMarkered] };
  const refreshed = await SW25Importer.createClassFeature(quickShieldSpell, refreshActor);
  assert.equal(refreshed, existingMarkered, "the markered existing spell is found by canonical comparison (refresh path)");

  const createdActor = {
    items: [],
    createEmbeddedDocuments: async (type, docs) => [{ ...docs[0], id: "item-created-2" }]
  };
  const created = await SW25Importer.createClassFeature(quickShieldSpell, createdActor);
  assert.equal(created.name, "Quick Shield", "the created spell carries the canonical name");
  assert.equal(created.system.minorAction, true, "the created spell keeps the marker boolean");
  assert.deepEqual(created.system.durationData, quickShieldSpell.durationData, "the created spell persists durationData");
  console.log("  PASS: importer creation points are canonical (name, durationData, lookup)");
}

const evocation = SW25Importer.parseClassFeature(`
# Barkmail
Evocation, 1st Level Alchemist Required
Cards: Green x 1
Target: 1 character
Duration: 3 minutes (18 rounds)
The target's Defense is increased.
`, "https://sw25.wikidot.com/evocation:barkmail", {
  classId: "alchemist-id", className: "Alchemist", featureType: "evocation"
});

assert.equal(evocation.type, "ability");
assert.equal(evocation.cost, "Green x 1");
assert.equal(evocation.featureType, "evocation");
assert.equal(evocation.resourceData.suggestedCardColor, "green");
assert.equal(evocation.resourceData.cardCount, 1);

const aspect = SW25Importer.parseClassFeature(`
# Earthly Domain: Healing Earth
Aspect, 1st Level Geomancer Required
Cost: Earthly Qi 1 - 4
`, "https://sw25.wikidot.com/aspect:earthly-domain-healing-earth", { featureType: "aspect" });
assert.deepEqual(
  { type: aspect.resourceData.qiType, min: aspect.resourceData.qiMin, max: aspect.resourceData.qiMax },
  { type: "earthly", min: 1, max: 4 }
);

const spellsong = SW25Importer.parseClassFeature(`
# Ballad
Spellsong, Level 1 Bard Required
Base Rhythm: ⮯1
Extra Rhythm: ⮯1
`, "https://sw25.wikidot.com/spellsong:ballad", { featureType: "spellsong" });
assert.equal(spellsong.resourceData.baseRhythm.calming, 1);

const finale = SW25Importer.parseClassFeature(`
# Spring Breeze
Finale, Level 1 Bard Required
Rhythm Cost: ⮭2
`, "https://sw25.wikidot.com/finale:spring-breeze", { featureType: "finale" });
assert.equal(finale.resourceData.rhythmCost.uplifting, 2);

const weaving = SW25Importer.parseClassFeature(`
# Mind Binding Technique I
Essence Weaving, Level 1 Dark Hunter Required
Cost: 1dHP
`, "https://sw25.wikidot.com/weaving:mind-binding-technique-i", { featureType: "weaving" });
assert.equal(weaving.resourceData.hpCost, "1d");

const stratagem = SW25Importer.parseClassFeature(`
# Defiant Stand I
Stratagem, Level 1 Tactician Required
Edge Cost: None
Edge Accumulation: +1
`, "https://sw25.wikidot.com/stratagem:defiant-stand-i", { featureType: "stratagem" });
assert.equal(stratagem.resourceData.edgeAccumulation, 1);
assert.equal(stratagem.cost, "None");

const maneuver = SW25Importer.parseClassFeature(`
# Careful Guard I
Maneuver, Level 1 Tactician Required
Edge Cost: 3 Edge
`, "https://sw25.wikidot.com/maneuver:careful-guard-i", { featureType: "maneuver" });
assert.equal(maneuver.resourceData.edgeCost, 3);
assert.equal(maneuver.cost, "3 Edge");

// ── Migrated Power Table format (marker + labeled block) ────────────────────
// The 96 valid migrated compendium records store the table without a source
// header: positional row(s), then a `Power Table (Power N, Critical M)`
// marker, then an explicit `3: x | 4: y | … | 12: z` block. Descriptions can
// carry several positional rows (base plus Enhancement/variant rows), so the
// labeled block is the authoritative row; the marker supplies Power and the
// critical token, refined by the rows' trailing critical column when every
// row agrees (weapon-critical spells keep a bare `-1` there while the marker
// renders `—`). The fixtures below are the real stored descriptions; the
// expected values are the records' existing stored fields.

const migratedEnergyBolt = SW25Importer.parseClassFeature(`
Title: Energy Bolt - Sword World 2.5 Reference Wiki
Markdown Content:
# Sword World 2.5 Reference Wiki
# Energy Bolt
Truespeech, Level 1

Preparation Time: None

Casting Time: 1 Major Action

Summary: Deals Power 10 damage

Creates and shoots an arrow of pure mana, dealing Power 10 + Magic Power magical damage to the target.

10 1 1 2 3 3 4 5 5 6 7 ⑩

Power Table (Power 10, Critical 10)
3: 1  |  4: 1  |  5: 2  |  6: 3  |  7: 3  |  8: 4  |  9: 5  |  10: 5  |  11: 6  |  12: 7
`, "https://sw25.wikidot.com/spell:energy-bolt", {
  classId: "truespeech-id", className: "Truespeech", featureType: "spell"
});
assert.equal(migratedEnergyBolt.name, "Energy Bolt");
assert.equal(migratedEnergyBolt.hasPowerTable, true, "a marker + labeled block is recognized as a Power Table");
assert.equal(migratedEnergyBolt.power, 10);
assert.equal(migratedEnergyBolt.critical, 10);
assert.equal(migratedEnergyBolt.criticalModifier, 0);
assert.deepEqual(migratedEnergyBolt.powerTable, { "3": 1, "4": 1, "5": 2, "6": 3, "7": 3, "8": 4, "9": 5, "10": 5, "11": 6, "12": 7 });

// Two positional rows (base + Undead bonus row): the labeled block, not the
// row nearest the marker, must win.
const migratedDaybreak = SW25Importer.parseClassFeature(`
Title: Daybreak - Sword World 2.5 Reference Wiki
Markdown Content:
# Sword World 2.5 Reference Wiki
# Daybreak
Divine (Tidan, God of the Sun), Level 10

Preparation Time: None

Casting Time: 1 Major Action

Summary: Creates a light ball and illuminates surroundings in a 30-meter radius

This spell produces a fist-sized ball of light. All areas (30m radius) are treated as if they were under natural sunlight.

The ball of light floats around the caster and follows them automatically. It can be controlled to some extent by the caster's will, without the need for speech or action (either Major Action or Minor Action), but it never leaves the caster's location beyond 1 meter.

The caster can use a Major Action to throw the light ball, which will explode at the target location, dealing Power 20 + Magic Power energy magic damage to the target. If the target is Undead, the damage will be Power 40 + Magic Power instead. Even if multiple light balls are prepared, only one light ball can be thrown per Major Action.

Throwing a light ball is handled in the same way as casting spells. The caster should make a new Spellcasting check to determine the success value and compares that value with the target's Willpower. Once a light ball explodes, the spell that created it ends.

Thrown Light Ball

20 1 2 3 4 5 6 7 8 9 10 ⑩

40 4 5 6 7 9 10 11 11 12 13 ⑩

Power Table (Power 20, Critical 10)
3: 1  |  4: 2  |  5: 3  |  6: 4  |  7: 5  |  8: 6  |  9: 7  |  10: 8  |  11: 9  |  12: 10
`, "https://sw25.wikidot.com/spell:daybreak", {
  classId: "divine-id", className: "Divine", featureType: "spell"
});
assert.equal(migratedDaybreak.hasPowerTable, true, "multiple positional rows do not block reconstruction");
assert.equal(migratedDaybreak.power, 20, "Power comes from the marker");
assert.equal(migratedDaybreak.critical, 10);
assert.deepEqual(migratedDaybreak.powerTable, { "3": 1, "4": 2, "5": 3, "6": 4, "7": 5, "8": 6, "9": 7, "10": 8, "11": 9, "12": 10 },
  "the labeled block wins over the variant row");

// Enhancement prose between the positional rows and the marker.
const migratedMiasmaGrenade = SW25Importer.parseClassFeature(`
Title: Miasma Grenade - Sword World 2.5 Reference Wiki
Markdown Content:
# Sword World 2.5 Reference Wiki
# Miasma Grenade
Abyssal Magic, Level 9

Preparation Time: None

Casting Time: 1 Major Action

Summary: Power 20 Damage

Materializes the image of an explosion.

Deals Power 20 + Magic Power Poison magic damage to the targets.

20 1 2 3 4 5 6 7 8 9 10 ⑩

40 4 5 6 7 9 10 11 11 12 13 ⑩

Enhancement:

Enhancement Material: 1 x Crystallized Daemon's Blood

Enhancement Duration: One Time

Change the spell to " Cost: MP12," the Type becomes "Fire and Poison," and the damage dealt is "Power 40 + Magic Power."

Power Table (Power 20, Critical 10)
3: 1  |  4: 2  |  5: 3  |  6: 4  |  7: 5  |  8: 6  |  9: 7  |  10: 8  |  11: 9  |  12: 10
`, "https://sw25.wikidot.com/spell:miasma-grenade", {
  classId: "abyssal-id", className: "Abyssal Magic", featureType: "spell"
});
assert.equal(migratedMiasmaGrenade.hasPowerTable, true);
assert.equal(migratedMiasmaGrenade.power, 20);
assert.equal(migratedMiasmaGrenade.critical, 10);
assert.deepEqual(migratedMiasmaGrenade.powerTable, { "3": 1, "4": 2, "5": 3, "6": 4, "7": 5, "8": 6, "9": 7, "10": 8, "11": 9, "12": 10 });

// `Critical —` marks a table with no critical threshold; the positional rows
// carry `None` in their trailing column.
const migratedImmortalImage = SW25Importer.parseClassFeature(`
Title: Immortal Image - Sword World 2.5 Reference Wiki
Markdown Content:
# Sword World 2.5 Reference Wiki
# Immortal Image
Abyssal Magic, Level 10

Preparation Time: None

Casting Time: 1 Major Action

Summary: Heals Power 40 + Magic Power, +4 to Resistance checks

Gives the target an indomitable fighting spirit that will never break and heals the target.

Heals the targets for Power 40 + Magic Power HP. In addition, the target gains +4 to Fortitude, Willpower, and Death Checks for the next 10 seconds (1 round).

Undead, Constructs, and Magitech characters may be healed as well.

40 4 5 6 7 9 10 11 11 12 13 None

70 5 9 10 12 14 16 17 18 19 19 None

Enhancement 1:

Enhancement Material: 1 x Crystallized Great Daemon's Blood

Enhancement Duration: One Time

Increase the healing effect to "Power 70 + Magic Power."

Enhancement 2:

Enhancement Material: 1 x Abyss Shard

Enhancement Duration: One Time

Change the Spell to " Cost: MP7" and "Range/Area: 2 (50m) / Target ."

Power Table (Power 40, Critical —)
3: 4  |  4: 5  |  5: 6  |  6: 7  |  7: 9  |  8: 10  |  9: 11  |  10: 11  |  11: 12  |  12: 13
`, "https://sw25.wikidot.com/spell:immortal-image", {
  classId: "abyssal-id", className: "Abyssal Magic", featureType: "spell"
});
assert.equal(migratedImmortalImage.hasPowerTable, true, "a Critical — marker is still a Power Table");
assert.equal(migratedImmortalImage.power, 40);
assert.equal(migratedImmortalImage.critical, 0, "Critical — resolves to no critical threshold");
assert.equal(migratedImmortalImage.criticalModifier, 0);
assert.deepEqual(migratedImmortalImage.powerTable, { "3": 4, "4": 5, "5": 6, "6": 7, "7": 9, "8": 10, "9": 11, "10": 11, "11": 12, "12": 13 });

// Power 0 spell: the marker and the labeled block carry the zero row.
const migratedSpiritKnife = SW25Importer.parseClassFeature(`
Title: Spirit Knife - Sword World 2.5 Reference Wiki
Markdown Content:
# Sword World 2.5 Reference Wiki
# Spirit Knife
Abyssal Magic, Level 1

Preparation Time: None

Casting Time: 1 Major Action

Summary: Power 0 Damage

Deal Power 0 + Magic Power Psychic magic damage to the target.

0 0 0 0 1 2 2 3 3 4 4 ⑩

20 1 2 3 4 5 6 7 8 9 10 ⑩

Enhancement 1:

Enhancement Material: 1 x Daemon's Blood

Enhancement Duration: One Time

The type becomes "Psychic + Curse," and the damage dealt becomes "Power 20 + Magic Power."

Enhancement 2:

Enhancement Material: 1 x Abyss Shard

Enhancement Duration: One Time

The spell changes to " Target: 1 area (radius 3m) / 5".

Power Table (Power 0, Critical 10)
3: 0  |  4: 0  |  5: 0  |  6: 1  |  7: 2  |  8: 2  |  9: 3  |  10: 3  |  11: 4  |  12: 4
`, "https://sw25.wikidot.com/spell:spirit-knife", {
  classId: "abyssal-id", className: "Abyssal Magic", featureType: "spell"
});
assert.equal(migratedSpiritKnife.hasPowerTable, true);
assert.equal(migratedSpiritKnife.power, 0);
assert.equal(migratedSpiritKnife.critical, 10);
assert.deepEqual(migratedSpiritKnife.powerTable, { "3": 0, "4": 0, "5": 0, "6": 1, "7": 2, "8": 2, "9": 3, "10": 3, "11": 4, "12": 4 });

// Weapon-critical spell: it has no critical of its own (the applied weapon's
// threshold applies) and improves it by -1. The marker renders that as
// `Critical —`, but the positional row keeps the bare `-1` column, so the
// reconstruction recovers the modifier.
const migratedCriticalBullet = SW25Importer.parseClassFeature(`
Title: ⏩Critical Bullet - Sword World 2.5 Reference Wiki
Markdown Content:
# Sword World 2.5 Reference Wiki
# ⏩Critical Bullet
Magitech, Level 2

Magisphere: Small

Preparation Time: None

Casting Time: 1 Minor Action

Summary: Makes a critical bullet with Power 20 and -1 Critical Threshold

This spell creates a bullet that deals high damage. The bullet causes Power 20 + Magic Power magic damage if it hits. In addition, the bullet's critical threshold is reduced by -1 (minimum 8).

20 1 2 3 4 5 6 7 8 9 10 -1

Power Table (Power 20, Critical —)
3: 1  |  4: 2  |  5: 3  |  6: 4  |  7: 5  |  8: 6  |  9: 7  |  10: 8  |  11: 9  |  12: 10
`, "https://sw25.wikidot.com/spell:critical-bullet", {
  classId: "artificer-id", className: "Artificer", featureType: "spell"
});
assert.equal(migratedCriticalBullet.hasPowerTable, true);
assert.equal(migratedCriticalBullet.minorAction, true, "the ⏩ marker is still persisted as the boolean");
assert.equal(migratedCriticalBullet.power, 20);
assert.equal(migratedCriticalBullet.critical, 0, "the spell has no absolute critical of its own");
assert.equal(migratedCriticalBullet.criticalModifier, -1, "the rows' agreed -1 column refines the marker's —");
assert.deepEqual(migratedCriticalBullet.powerTable, { "3": 1, "4": 2, "5": 3, "6": 4, "7": 5, "8": 6, "9": 7, "10": 8, "11": 9, "12": 10 });

console.log("Class feature importer tests passed.");
