// Sword World 2.5 - class-tab header descriptor builder.
//
// Pure function (no Foundry imports) that gives every dedicated class tab the
// same header skeleton as the wizard (Conjurer) reference: a fixed grid row of
// styled resource panel(s) + the class-art placeholder. Each class keeps its
// own rule-driven widget kind — presentation only, no rule dynamics change.
//
// Spec: docs/superpowers/specs/2026-12-12-class-tab-resource-headers-design.md
// Rule grounding (doc + printed page): Enhancer techniques cost 3 MP from the
// shared pool (CR II p. 98; Magus Arts p. 159) and Enhancer does not raise MP
// max (CR II pp. 97/99; CR I p. 81); Dark Hunter Mental Power = level + Spirit
// modifier, a computed check value, abilities cost HP (Abyss Breaker pp. 28-29);
// Tactician Edge is a combat-only pool, min 0, no numeric cap, gained via
// "Edge Accumulation +X" and spent as "Edge Cost" (Magus Arts pp. 29-32);
// Bard rhythms: three types, min 0, no max, attrition -1, Finale cost
// (CR II pp. 100-102/106; Magus Arts pp. 164-165); Geomancer Qi: three types,
// min 0, cap = deployed Geograph, lost on retraction (Magus Arts pp. 18-20);
// Alchemist Material Cards: consumable grid 5 colours x 4 ranks
// (CR III pp. 107-113).

import { sw25EffectiveDisplay } from "./effective-display.mjs";

const RHYTHMS = [
  ["uplifting", "Uplifting ⮭"],
  ["calming", "Calming ⮯"],
  ["enchanting", "Enchanting ♡"]
];

const QI_TYPES = [
  ["heavenly", "Heavenly Qi"],
  ["earthly", "Earthly Qi"],
  ["spirit", "Spirit Qi"]
];

// The in-code colour set (red/green/blue/white/gold). The books list black
// instead of blue (CR III pp. 111-112); that mismatch is flagged in the spec
// for a separate decision and is NOT changed here.
const CARD_COLORS = ["red", "green", "blue", "white", "gold"];
const CARD_RANKS = [["b", "B"], ["a", "A"], ["s", "S"], ["ss", "SS"]];

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Apply a signed stepper delta to a class-resource value, clamped at 0
 * (Edge/Rhythm/Qi minimums are 0 by rule: Magus Arts pp. 19, 29-31; CR II p. 106).
 *
 * @param {*} current - current stored value (missing/legacy reads as 0)
 * @param {number} delta - signed delta from the +/- handle ("1" / "-1")
 * @returns {number} the new value, never below 0
 */
export function adjustClassResourceValue(current, delta) {
  const d = Number(delta);
  if (!Number.isFinite(d) || d === 0) return num(current);
  return Math.max(0, num(current) + d);
}

function stepperItem(label, path, value) {
  return { label, path, value: num(value), min: 0 };
}

/**
 * Build the header descriptor for one class tab.
 *
 * @param {object} args
 * @param {string} args.nameKey - lowercased, trimmed display class name ("dark hunter", "bard", ...)
 * @param {string} args.classType - normalized class type ("wizard" | "warrior" | "other")
 * @param {number} args.classLevel - the class item's level
 * @param {object} args.bonuses - ability bonuses, at least { intelligence, spirit }
 * @param {object} [args.baseBonuses] - ability bonuses without effect contributions (defaults to `bonuses`)
 * @param {object} [args.classResources] - actor's system.classResources (may be missing on legacy actors)
 * @param {string} [args.classId] - the class item id (used by the casting panel's roll button)
 * @returns {{ layout: "two-panels"|"one-panel"|"wide"|"art-only", art: boolean, panels: object[] }}
 */
export function buildClassTabHeader({ nameKey, classType, classLevel, bonuses, baseBonuses, classResources, classId }) {
  const level = num(classLevel);
  const resources = classResources ?? {};
  const effectiveBonuses = bonuses ?? {};
  const trueBaseBonuses = baseBonuses ?? effectiveBonuses;

  if (String(classType).trim().toLowerCase() === "wizard") {
    const rollValue = level + num(effectiveBonuses.intelligence);
    const rollValueBase = level + num(trueBaseBonuses.intelligence);
    return {
      layout: "two-panels",
      art: true,
      panels: [
        {
          kind: "casting",
          title: "Spellcasting",
          classId: classId ?? "",
          rollValue,
          rollValueBase,
          rollDisplay: sw25EffectiveDisplay(rollValueBase, rollValue),
          formula: `Class Level ${level} + Intelligence Modifier`
        },
        { kind: "mp", title: "Mana Points" }
      ]
    };
  }

  switch (nameKey) {
    case "enhancer":
      // Techniques spend the shared MP pool (CR II p. 98); Enhancer level does
      // not raise MP max, so the MP panel is the shared one, formula unchanged.
      return { layout: "one-panel", art: true, panels: [{ kind: "mp", title: "Mana Points" }] };
    case "dark hunter": {
      const value = level + num(effectiveBonuses.spirit);
      const valueBase = level + num(trueBaseBonuses.spirit);
      return {
        layout: "one-panel",
        art: true,
        panels: [{
          kind: "value",
          title: "Mental Power",
          value,
          valueBase,
          valueDisplay: sw25EffectiveDisplay(valueBase, value),
          formula: `Dark Hunter Level ${level} + Spirit Modifier`
        }]
      };
    }
    case "tactician":
      return {
        layout: "one-panel",
        art: true,
        panels: [{
          kind: "stepper",
          title: "Edge",
          label: "Current Edge",
          path: "system.classResources.tactician.edge",
          value: num(resources.tactician?.edge),
          min: 0
        }]
      };
    case "bard":
      return {
        layout: "one-panel",
        art: true,
        panels: [{
          kind: "three-steppers",
          title: "Rhythm",
          items: RHYTHMS.map(([key, label]) =>
            stepperItem(label, `system.classResources.bard.${key}`, resources.bard?.[key]))
        }]
      };
    case "geomancer":
      return {
        layout: "one-panel",
        art: true,
        panels: [{
          kind: "three-steppers",
          title: "Qi",
          items: QI_TYPES.map(([key, label]) =>
            stepperItem(label, `system.classResources.geomancer.${key}`, resources.geomancer?.[key])),
          bulk: [
            { action: "increase-all-qi", icon: "fa-plus", label: "All" },
            { action: "reset-qi", icon: "fa-rotate-left", label: "Reset" }
          ]
        }]
      };
    case "alchemist":
      return {
        layout: "wide",
        art: true,
        panels: [{
          kind: "cards",
          title: "Material Cards",
          rows: CARD_COLORS.map(color => ({
            label: color[0].toUpperCase() + color.slice(1),
            cells: CARD_RANKS.map(([rankKey, rankLabel]) => ({
              rankLabel,
              path: `system.classResources.alchemist.cards.${color}.${rankKey}`,
              value: num(resources.alchemist?.cards?.[color]?.[rankKey])
            }))
          }))
        }]
      };
    default:
      // Resource-less Other classes (Heritor, Rider, ...) get the art-only
      // header for visual uniformity across class tabs.
      return { layout: "art-only", art: true, panels: [] };
  }
}
