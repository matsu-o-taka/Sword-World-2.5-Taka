# Sword World 2.5: Taka Edition

> **Disclaimer:** Sword World 2.5: Taka Edition is an unofficial, independently maintained community fork of Daedalus's Sword World 2.5 Foundry system. It is not an official product of Group SNE or KADOKAWA, nor is it affiliated with or endorsed by either organization.

This fork adds Sword World 2.5 rules, character-sheet improvements, combat tools and quality-of-life features to Foundry VTT.

![Foundry VTT version](https://img.shields.io/badge/Foundry-V14%2B-orange) ![System](https://img.shields.io/badge/System-sw25--taka%200.32.0%2B-blue)

## Features

- Character, monster, NPC and Fellow actors with dedicated sheets.
- Spell, class, feat, equipment, weapon and armour management.
- Weapon attacks, opposed rolls, Power Table damage, critical hits and damage application.
- Side Initiative combat with character rolls, fixed monster Initiative and turn tracking.
- Multi-section monster targeting and section-aware combat resolution.
- Monster Knowledge, shared discoveries and Bestiary copies.
- Structured spellcasting with Major Action, Minor Action and Combat Preparation support.
- Persistent spell effects with durations, conditions, modifiers, triggers and cancellation.
- Zone-based combat maps with range notices, barrier walls, Light and Fire Wall crossing.
- Summoning, teleportation, linked-entity cleanup and GM-authoritative document operations.
- Import tools for Sword World 2.5 content and compatibility with local Foundry compendia.

## Content compatibility

The system does not require a separate content package. It discovers compatible Actors and Items from the compendia available in the world. Install any content modules you want to use alongside this system.

## Installation

In Foundry VTT, open **Game Systems → Install System** and paste this Manifest URL:

```text
https://raw.githubusercontent.com/matsu-o-taka/Sword-World-2.5-Taka/main/system.json
```

The system requires Foundry VTT v14 or newer.

## Recent releases

### v0.32.0 - M20 equipment-enchantment family

- Completed the reviewed M20 enchantment family, including Clean Clothes, Vampiric Weapon, Resistant Clothes, Sacred Weapon/Vice Weapon, and Balance Weapon.
- Added paired Dull Weapon/Enchant Weapon targeting with linked resistance and per-target effect payloads for Balance Weapon.
- Added repeatable Vampiric Weapon recovery on eligible physical damage and Resistant Clothes' armour-aware Defense and spell-damage handling.
- Added metallic-armour import and existing-item backfill, plus exact-garment association and conditional poison/disease resistance for Clean Clothes.
- Preserved the existing Sacred Shield M14 damage reduction and added source identity for monster attacks.

### v0.31.0 - Weapon enchantments

- Added weapon enchantments as persistent system effects: Enchant Weapon, Fire Weapon, Icicle Weapon, Heat Weapon (melee only) and Sonic Weapon.
- Enchanted weapon attacks remain physical damage while carrying their element and magical-weapon treatment through damage cards and damage application.
- Sonic Weapon lowers the Power Table critical threshold by 1 (minimum 8) and adds a fixed physical bonus for fixed-value attacks.
- Added a stacking-choice prompt when incompatible enchantments target the same character, with validation, repair and GM relay support.
- Added equipment-enchantment authoring to the Generic Effect creator and read-only enchantment details to the effect inspector.

### v0.30.0 - Spell costs, temporary grants and action reminders

- Added pre-cast options for variable MP costs, including Fist of God modes and Transfer Mana amounts.
- Added mako stone payments for eligible spells and stone sacrifice for Summon Fairy. Automated tests cover the payment rules; live validation was blocked because the test runtime did not register the `makoStone` item type.
- Added temporary feat and ability grants, linked feat cleanup, and grant details in the effect inspector and character sheet.
- Added action-economy reminders to cast cards and persistent effects for selected spells.

### v0.29.0 - Generic 2d table effects

- Added a generic 2d-table spell mechanic: stored `system.table` branch definitions, legacy damage bands migrated onto it and canonical tables resolved by spell name.
- Added branch-dependent rider tables rolled at cast time (Insanity, Banish, Fear) with per-target effect application and the printed table texts on the cards.
- Added the rolled table branch to the effect inspector summary.
- Added the `combat.spellcasting` modifier destination for the Spellcasting check.
- Fixed rider tables being treated as damage bands, same-cast effects stacking against each other, and Double Stomp damage cards missing their target names.

### v0.28.0 - Perception, mind and form

- Added concealment states (Conceal Self, Prism Effect, Sneak, Invisibility, Masking) with perception-block flags, token quick-assign and GM configurator support.
- Added rules-stated spell activation checks from reviewed spell bindings.
- Added detect and identify spell revelations on the cast card.
- Added mind and communication markers (Mind Link) and code-free Mindread casting.
- Added transformation numeric deltas (Auto Guard, Wire Anchor, Explorer Aid).

### v0.27.1 — Documentation

- Simplified the public README to focus on user-facing features, content compatibility and installation.

### v0.27.0 — Summoning, Escape and entity lifecycle

- Added Summon Fairy with local content discovery, ownership and summon cleanup.
- Added Escape with target declaration, resistance and temple-point teleportation.
- Added lifecycle handling for linked summon Actors and Tokens.
- Added GM-authoritative entity operations and initiative-side inheritance.

### v0.26.0 — Local content compatibility

- Removed the requirement for a particular external content package.
- Added discovery of compatible Actors and Items from local compendia.
- Added the first Summon Fairy content and service foundation.
- Added school-specific spell restrictions.

### v0.25.0 — Zones and barrier walls

- Added three-area combat positioning and zone tools.
- Added Stone Wall, Ice Wall, Fire Wall, Blast the Wall and Light support.
- Added range and line-of-fire notices for zone-based combat.

### v0.24.0 — Action and movement restrictions

- Added enforcement for restricting conditions and curated spell restrictions.
- Added GM override options and visible restriction notices.
- Added movement limits and monster Accuracy penalties from conditions.

For older versions, see the [GitHub releases](https://github.com/matsu-o-taka/Sword-World-2.5-Taka/releases).

## License and attribution

This project is maintained as a community fork of [Sword-World-2.5-Foundry](https://github.com/DaedaIus/Sword-World-2.5-Foundry) by Daedalus.

---

O-Taka
