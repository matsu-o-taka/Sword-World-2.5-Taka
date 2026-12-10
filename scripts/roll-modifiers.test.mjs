// Sword World 2.5 - roll-modifiers helpers + locked (active-effect) rows tests.
//
// Exercises module/rules/roll-modifiers.mjs (normalizeModifier, totals, the
// effectModifierParts helper) and module/apps/roll-modifiers-dialog.mjs (the
// locked row: mapped through the constructor, immune to toggling/removal,
// always submitted enabled) plus the template's locked branch (source check).
//
// Locked rows carry the prepared effect ledger of the roller (DEC-28): an
// active effect on the roller always applies and can never be removed,
// edited, enabled or disabled by the player in the dialog.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// ── Global Foundry mock (before any module import) ──────────────────────────

globalThis.foundry = {
  data: {
    ActiveEffectTypeDataModel: class ActiveEffectTypeDataModelStub {}
  },
  utils: {
    escapeHTML: value => String(value),
    mergeObject: (original, other) => Object.assign({}, original, other)
  },
  appv1: {
    api: {
      Application: class MockApplication {
        constructor(options = {}) { this.options = options; }
        static get defaultOptions() { return {}; }
        render() { return this; }
        async close() { return this; }
        activateListeners() {}
      }
    }
  }
};
globalThis.ui = { notifications: { warn: () => {} } };

const helpers = await import("../module/rules/roll-modifiers.mjs");
const dialogModule = await import("../module/apps/roll-modifiers-dialog.mjs");

const { normalizeModifier, enabledModifiersTotal, effectModifierParts, assembleRollFormula, formatSw25EffectSources, sw25EffectSourcesSuffix, visibleBreakdownParts, breakdownRowsHtml } = helpers;
const { RollModifiersDialog } = dialogModule;

const record = label => console.log(`  ${label}`);

// ── normalizeModifier carries the locked flag ───────────────────────────────

{
  const locked = normalizeModifier({ label: "Effects", value: -4, enabled: true, temporary: false, locked: true });
  assert.equal(locked.locked, true, "locked: true is preserved");
  const plain = normalizeModifier({ label: "Class level", value: 5 });
  assert.equal(plain.locked, false, "rows without the flag default to locked: false");
  assert.equal(plain.temporary, false);
  assert.equal(plain.enabled, true);
  record("normalizeModifier preserves locked (default false)");
}

// ── effectModifierParts: one locked Effects row summed from the ledger ──────

{
  const actor = {
    system: {
      sw25EffectMods: {
        abilities: {}, resistances: {}, resources: {},
        combat: { accuracy: 2, magicPower: 0 },
        skills: { all: -4, "climb-agility": 2 }
      }
    }
  };
  const attackParts = effectModifierParts(actor, ["skill.all", "combat.accuracy"]);
  assert.equal(attackParts.length, 1, "a single Effects row per flow");
  assert.deepEqual(attackParts[0], { label: "Effects", value: -2, enabled: true, temporary: false, locked: true, sources: [] });
  const skillParts = effectModifierParts(actor, ["skill.all", "skill.climb-agility"]);
  assert.deepEqual(skillParts[0], { label: "Effects", value: -2, enabled: true, temporary: false, locked: true, sources: [] });
  // Unprepared/stub actor: zero ledger, but the row still exists and is locked.
  const empty = effectModifierParts({ system: {} }, ["skill.all", "combat.evasion"]);
  assert.deepEqual(empty[0], { label: "Effects", value: 0, enabled: true, temporary: false, locked: true, sources: [] });
  // Locked rows join the total even at a non-zero value; a zero locked row is
  // total-neutral but still present (visibility, not arithmetic).
  assert.equal(enabledModifiersTotal([...attackParts, { label: "Class level", value: 5, enabled: true, temporary: false, locked: false }]), 3);
  assert.equal(enabledModifiersTotal(empty), 0);
  record("effectModifierParts sums the requested catalog keys into one locked row");
}

// ── Dialog: locked rows are mapped, immune and always submitted ─────────────

{
  const dialog = new RollModifiersDialog({
    title: "Test",
    diceFormula: "2d6",
    parts: [
      { label: "Class level", value: 5, enabled: true, temporary: false },
      { label: "Effects", value: -4, enabled: true, temporary: false, locked: true },
      { label: "Effects", value: -9, enabled: false, temporary: false, locked: true }, // locked wins over enabled:false
      { label: "Custom", value: 2, enabled: true, temporary: true }
    ]
  });
  assert.equal(dialog._parts.length, 4);
  assert.equal(dialog._parts[1].locked, true, "the constructor preserves locked");
  assert.equal(dialog._parts[0].locked, false);
  assert.equal(dialog._parts[2].locked, true);

  // Toggling a locked row is refused (stays enabled).
  dialog._setRowEnabled(dialog._parts[1], false);
  assert.equal(dialog._parts[1].enabled, true, "a locked row cannot be disabled");
  dialog._setRowEnabled(dialog._parts[0], false);
  assert.equal(dialog._parts[0].enabled, false, "a normal row still toggles");
  dialog._setRowEnabled(dialog._parts[0], true);

  // Removal of a locked row is refused.
  const before = dialog._parts.length;
  dialog._removeRow(dialog._parts[1].id);
  assert.equal(dialog._parts.length, before, "a locked row cannot be removed");
  dialog._removeRow(dialog._parts[3].id);
  assert.equal(dialog._parts.length, before - 1, "a temporary row can still be removed");

  // Submit: locked rows are always returned enabled and carry the flag.
  const submitted = dialog._enabledParts();
  const lockedRow = submitted.find(part => part.locked === true && part.label === "Effects" && part.value === -9);
  assert.ok(lockedRow, "the locked row is submitted even with enabled:false in the seed");
  assert.equal(lockedRow.enabled, true, "locked rows are force-enabled on submit");
  const normalLocked = submitted.find(part => part.locked === true && part.value === -4);
  assert.equal(normalLocked.enabled, true);
  assert.ok(!submitted.some(part => part.label === "Custom"), "removed rows are gone");
  // The total counts locked rows.
  assert.equal(dialog.enabledTotal(), 5 + -4 + -9, "locked rows join the visible total");
  record("dialog: locked rows mapped, untoggleable, unremovable, force-enabled on submit");
}

// ── Template: the locked branch renders disabled-checked, static, no remove ──

{
  const template = readFileSync(new URL("../templates/apps/roll-modifiers-dialog.hbs", import.meta.url), "utf8");
  assert.ok(template.includes("{{#if part.locked}}"), "the template has a locked branch");
  const lockedBranch = template.split("{{#if part.locked}}")[1].split("{{else}}")[0];
  assert.ok(lockedBranch.includes("disabled"), "the locked checkbox is disabled");
  assert.ok(lockedBranch.includes("checked"), "the locked checkbox is checked");
  assert.ok(!lockedBranch.includes("data-modifier-remove"), "the locked row has no remove button");
  assert.ok(!lockedBranch.includes("data-modifier-value"), "the locked value is static (no editor)");
  assert.ok(!lockedBranch.includes("data-modifier-toggle"), "the locked row has no toggle");
  assert.ok(lockedBranch.includes("sw25-modifier-locked"), "a styling hook class exists");
  record("template: locked branch = disabled+checked checkbox, static value, no controls");
}

// ── Attribution: the locked row names its active-effect sources ─────────────

{
  const actor = {
    system: { sw25EffectMods: { skills: { all: -2 }, combat: { accuracy: 0 } } },
    effects: [
      { id: "e1", type: "sw25Effect", name: "Freeze", disabled: false, system: { changes: [{ key: "skill.all", type: "add", value: -4 }] } },
      { id: "e2", type: "sw25Effect", name: "Bless", disabled: false, system: { changes: [{ key: "skill.all", type: "add", value: 2 }] } }
    ]
  };
  const parts = effectModifierParts(actor, ["skill.all", "combat.accuracy"]);
  assert.equal(parts[0].value, -2, "row value is still the ledger sum");
  assert.deepEqual(parts[0].sources, [
    { effectId: "e1", name: "Freeze", value: -4 },
    { effectId: "e2", name: "Bless", value: 2 }
  ], "sources attribute each active effect by name");

  // normalizeModifier passes sources through (the dialog round-trip keeps them).
  const normalized = normalizeModifier({ label: "Effects", value: -2, locked: true, sources: parts[0].sources });
  assert.deepEqual(normalized.sources, parts[0].sources, "normalizeModifier preserves sources");
  assert.deepEqual(normalizeModifier({ label: "X", value: 1 }).sources, [], "missing sources default to []");

  // Formatter: signed names, cap at 3 with a remaining count.
  assert.equal(formatSw25EffectSources(parts[0].sources), "Freeze -4, Bless +2");
  assert.equal(formatSw25EffectSources([]), "");
  const many = [
    { name: "A", value: -1 }, { name: "B", value: 2 }, { name: "C", value: -3 }, { name: "D", value: 4 }
  ];
  assert.equal(formatSw25EffectSources(many), "A -1, B +2, C -3, +1 más", "beyond the cap the rest collapse into a count");
  assert.equal(formatSw25EffectSources(many, 4), "A -1, B +2, C -3, D +4");

  // Suffix for card rows: one source -> name only (its value is the row value,
  // repeating it would be redundant); several -> name + signed value; none -> "".
  const esc = v => String(v);
  assert.equal(sw25EffectSourcesSuffix(parts[0].sources, esc), " (Freeze -4, Bless +2)");
  assert.equal(sw25EffectSourcesSuffix([{ name: "Freeze", value: -4 }], esc), " (Freeze)");
  assert.equal(sw25EffectSourcesSuffix([], esc), "");

  // Card detail rendering: attributed row + zero-source locked rows omitted.
  const rows = breakdownRowsHtml([
    { label: "Skill modifier", value: 5, enabled: true, temporary: false, locked: false, sources: [] },
    { ...parts[0] },
    { label: "Effects", value: 0, enabled: true, temporary: false, locked: true, sources: [] }
  ], esc);
  assert.ok(rows.includes("<li>Skill modifier: +5</li>"), "plain rows keep the signed format");
  assert.ok(rows.includes("<li>Effects: -2 (Freeze -4, Bless +2)</li>"), "the locked row carries its sources inline");
  const single = breakdownRowsHtml([{ label: "Effects", value: -4, locked: true, sources: [{ name: "Freeze", value: -4 }] }], esc);
  assert.ok(single.includes("<li>Effects: -4 (Freeze)</li>"), "a single source is named without repeating its value");
  assert.ok(!rows.includes("Effects: 0"), "a zero locked row with no sources is omitted from the card detail");
  assert.equal(visibleBreakdownParts([
    { label: "Effects", value: 0, locked: true, sources: [] },
    { label: "Effects", value: -2, locked: true, sources: parts[0].sources },
    { label: "Base", value: 0, locked: false, sources: [] }
  ]).length, 2, "only zero locked rows without sources are dropped; other zero rows stay");
  record("locked row sources: attributed, formatted, capped, and zero-noise rows omitted");
}

// ── Dialog: locked row exposes sourcesText and submits sources ───────────────

{
  const sources = [{ effectId: "e1", name: "Freeze", value: -4 }];
  const dialog = new RollModifiersDialog({
    title: "Test",
    parts: [{ label: "Effects", value: -4, enabled: true, temporary: false, locked: true, sources }]
  });
  assert.equal(dialog._parts[0].sourcesText, "Freeze -4", "getData exposes a ready-to-render sourcesText");
  const submitted = dialog._enabledParts();
  assert.deepEqual(submitted[0].sources, sources, "the submitted locked row keeps its sources for the chat card");
  record("dialog: locked row renders sourcesText and propagates sources on submit");
}

console.log("roll-modifiers.test.mjs: all locked-row/helper assertions passed.");
