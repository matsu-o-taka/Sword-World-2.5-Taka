// Sword World 2.5 - class-tab header descriptor tests
// Verifies module/actor/class-tab-header.mjs: the pure builder that gives every
// dedicated class tab the same header skeleton as the wizard (Conjurer)
// reference — resource panel(s) with formula footer + class-art placeholder —
// while each resource keeps its own rule-driven widget kind.
//
// Spec: docs/superpowers/specs/2026-12-12-class-tab-resource-headers-design.md
// Rule citations (doc + printed page) live in the spec's "Rule grounding".

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildClassTabHeader, adjustClassResourceValue } from "../module/actor/class-tab-header.mjs";

const root = new URL("..", import.meta.url).href;
const characterSheet = await readFile(new URL("templates/actor/character-sheet.hbs", root), "utf8");
const headerModule = await readFile(new URL("module/actor/class-tab-header.mjs", root), "utf8");
const actorSheetSource = await readFile(new URL("module/actor/actor-sheet.mjs", root), "utf8");
const cssSource = await readFile(new URL("styles/sw25.css", root), "utf8");

const bonuses = { intelligence: 4, spirit: 3 };
const classResources = {
  geomancer: { heavenly: 1, earthly: 2, spirit: 3 },
  alchemist: { cards: { red: { b: 1, a: 0, s: 0, ss: 0 }, green: { b: 0, a: 2, s: 0, ss: 0 }, blue: { b: 0, a: 0, s: 1, ss: 0 }, white: { b: 0, a: 0, s: 0, ss: 1 }, gold: { b: 3, a: 3, s: 3, ss: 3 } } },
  bard: { uplifting: 2, calming: 0, enchanting: 5 },
  tactician: { edge: 4 }
};

console.log("=== wizard classes keep the reference header (casting + mp + art) ===");
{
  const header = buildClassTabHeader({ nameKey: "conjurer", classType: "wizard", classLevel: 3, bonuses, classResources, classId: "abc123" });
  assert.equal(header.layout, "two-panels");
  assert.equal(header.art, true);
  assert.deepEqual(header.panels.map(p => p.kind), ["casting", "mp"]);
  const casting = header.panels[0];
  assert.equal(casting.title, "Spellcasting");
  assert.equal(casting.classId, "abc123");
  assert.equal(casting.rollValue, 3 + 4, "Magic Power = class level + Intelligence modifier");
  assert.match(casting.formula, /Class Level 3 \+ Intelligence Modifier/);
  assert.equal(header.panels[1].title, "Mana Points");
}

console.log("=== casting/value panels expose the true base and the effective display ===");
{
  const wizardWithEffects = buildClassTabHeader({
    nameKey: "conjurer", classType: "wizard", classLevel: 3,
    bonuses: { intelligence: 3, spirit: 1 },
    baseBonuses: { intelligence: 2, spirit: 1 },
    classResources, classId: "abc123"
  });
  assert.equal(wizardWithEffects.panels[0].rollValue, 6, "casting value uses the effective bonus");
  assert.equal(wizardWithEffects.panels[0].rollValueBase, 5, "casting base uses the true base bonus");
  assert.equal(wizardWithEffects.panels[0].rollDisplay.value, 6);
  assert.equal(wizardWithEffects.panels[0].rollDisplay.cls, "sw25-effective sw25-effective--up");

  const dhWithEffects = buildClassTabHeader({
    nameKey: "dark hunter", classType: "other", classLevel: 4,
    bonuses: { intelligence: 0, spirit: 4 },
    baseBonuses: { intelligence: 0, spirit: 3 },
    classResources, classId: "dh1"
  });
  assert.equal(dhWithEffects.panels[0].value, 8, "Mental Power uses the effective Spirit bonus");
  assert.equal(dhWithEffects.panels[0].valueBase, 7, "Mental Power base uses the true base bonus");
  assert.equal(dhWithEffects.panels[0].valueDisplay.value, 8);
  assert.equal(dhWithEffects.panels[0].valueDisplay.cls, "sw25-effective sw25-effective--up");
}

console.log("=== enhancer shows the shared MP panel only (techniques cost 3 MP from the shared pool, CR II p. 98 / MA p. 159) ===");
{
  const header = buildClassTabHeader({ nameKey: "enhancer", classType: "other", classLevel: 2, bonuses, classResources, classId: "enh1" });
  assert.equal(header.layout, "one-panel");
  assert.deepEqual(header.panels.map(p => p.kind), ["mp"], "Enhancer gets the byte-identical MP panel, no casting panel");
  assert.equal(header.art, true);
}

console.log("=== dark hunter: Mental Power is a computed static value (Abyss Breaker p. 28), no handles ===");
{
  const header = buildClassTabHeader({ nameKey: "dark hunter", classType: "other", classLevel: 5, bonuses, classResources, classId: "dh1" });
  assert.equal(header.layout, "one-panel");
  assert.equal(header.panels.length, 1);
  const panel = header.panels[0];
  assert.equal(panel.kind, "value");
  assert.equal(panel.title, "Mental Power");
  assert.equal(panel.value, 5 + 3, "Mental Power = Dark Hunter level + Spirit modifier");
  assert.match(panel.formula, /Dark Hunter Level 5 \+ Spirit Modifier/);
  assert.equal(panel.min, undefined, "computed check value: no +/- handles");
}

console.log("=== tactician: Edge is a dynamic up/down stepper clamped at 0 (Magus Arts pp. 29-32) ===");
{
  const header = buildClassTabHeader({ nameKey: "tactician", classType: "other", classLevel: 2, bonuses, classResources, classId: "tac1" });
  assert.equal(header.layout, "one-panel");
  const panel = header.panels[0];
  assert.equal(panel.kind, "stepper");
  assert.equal(panel.title, "Edge");
  assert.equal(panel.path, "system.classResources.tactician.edge");
  assert.equal(panel.value, 4);
  assert.equal(panel.min, 0, "Edge minimum is 0 (combat-only pool, resets to 0)");
}

console.log("=== bard: three rhythm steppers, min 0, no max (CR II p. 106 / MA pp. 164-165) ===");
{
  const header = buildClassTabHeader({ nameKey: "bard", classType: "other", classLevel: 3, bonuses, classResources, classId: "bar1" });
  assert.equal(header.layout, "one-panel");
  const panel = header.panels[0];
  assert.equal(panel.kind, "three-steppers");
  assert.equal(panel.title, "Rhythm");
  assert.deepEqual(panel.items.map(i => i.path), [
    "system.classResources.bard.uplifting",
    "system.classResources.bard.calming",
    "system.classResources.bard.enchanting"
  ]);
  assert.deepEqual(panel.items.map(i => i.value), [2, 0, 5]);
  assert.ok(panel.items.every(i => i.min === 0), "rhythm minimum 0, never negative");
  assert.equal(panel.bulk, undefined, "no bulk buttons for bard");
}

console.log("=== geomancer: three Qi steppers + All/Reset bulk (Magus Arts pp. 18-20) ===");
{
  const header = buildClassTabHeader({ nameKey: "geomancer", classType: "other", classLevel: 4, bonuses, classResources, classId: "geo1" });
  assert.equal(header.layout, "one-panel");
  const panel = header.panels[0];
  assert.equal(panel.kind, "three-steppers");
  assert.equal(panel.title, "Qi");
  assert.deepEqual(panel.items.map(i => i.path), [
    "system.classResources.geomancer.heavenly",
    "system.classResources.geomancer.earthly",
    "system.classResources.geomancer.spirit"
  ]);
  assert.deepEqual(panel.items.map(i => i.value), [1, 2, 3]);
  assert.deepEqual(panel.bulk.map(b => b.action), ["increase-all-qi", "reset-qi"]);
}

console.log("=== alchemist: material card grid, wide layout (CR III pp. 107-113) ===");
{
  const header = buildClassTabHeader({ nameKey: "alchemist", classType: "other", classLevel: 2, bonuses, classResources, classId: "alc1" });
  assert.equal(header.layout, "wide");
  const panel = header.panels[0];
  assert.equal(panel.kind, "cards");
  assert.equal(panel.title, "Material Cards");
  assert.deepEqual(panel.rows.map(r => r.label), ["Red", "Green", "Blue", "White", "Gold"]);
  assert.equal(panel.rows.length, 5);
  assert.ok(panel.rows.every(r => r.cells.length === 4), "four ranks B/A/S/SS per colour");
  const redB = panel.rows[0].cells[0];
  assert.equal(redB.path, "system.classResources.alchemist.cards.red.b");
  assert.equal(redB.value, 1);
  assert.equal(redB.rankLabel, "B");
  const goldSS = panel.rows[4].cells[3];
  assert.equal(goldSS.path, "system.classResources.alchemist.cards.gold.ss");
  assert.equal(goldSS.value, 3);
}

console.log("=== resource-less other classes (heritor, rider, unknown): art-only header ===");
for (const nameKey of ["heritor", "rider", "some future class"]) {
  const header = buildClassTabHeader({ nameKey, classType: "other", classLevel: 1, bonuses, classResources, classId: "x" });
  assert.equal(header.layout, "art-only");
  assert.deepEqual(header.panels, []);
  assert.equal(header.art, true, `${nameKey} still gets the art placeholder for visual uniformity`);
}

console.log("=== legacy actors with missing classResources sub-objects default to 0, no throw ===");
{
  const empty = {};
  const tac = buildClassTabHeader({ nameKey: "tactician", classType: "other", classLevel: 1, bonuses, classResources: empty, classId: "t" });
  assert.equal(tac.panels[0].value, 0);
  const bard = buildClassTabHeader({ nameKey: "bard", classType: "other", classLevel: 1, bonuses, classResources: empty, classId: "b" });
  assert.deepEqual(bard.panels[0].items.map(i => i.value), [0, 0, 0]);
  const alc = buildClassTabHeader({ nameKey: "alchemist", classType: "other", classLevel: 1, bonuses, classResources: empty, classId: "a" });
  assert.ok(alc.panels[0].rows.every(r => r.cells.every(c => c.value === 0)));
  const geo = buildClassTabHeader({ nameKey: "geomancer", classType: "other", classLevel: 1, bonuses, classResources: undefined, classId: "g" });
  assert.deepEqual(geo.panels[0].items.map(i => i.value), [0, 0, 0]);
}

console.log("=== adjustClassResourceValue: signed delta clamped at 0 (Edge/Rhythm/Qi minimum 0) ===");
{
  assert.equal(adjustClassResourceValue(5, -1), 4);
  assert.equal(adjustClassResourceValue(0, -1), 0, "never below 0");
  assert.equal(adjustClassResourceValue(0, 1), 1);
  assert.equal(adjustClassResourceValue(2, 1), 3);
  assert.equal(adjustClassResourceValue(3, 0), 3, "zero delta is a no-op value");
  assert.equal(adjustClassResourceValue(undefined, 1), 1, "missing legacy value treated as 0");
}

console.log("=== template: unified class-page-header block renders every panel kind + art ===");
{
  assert.ok(characterSheet.includes('class-page-header class-page-header--{{classTab.header.layout}}'),
    "header grid uses the layout modifier from the descriptor");
  assert.ok(characterSheet.includes("{{#each classTab.header.panels as |panel|}}"),
    "one header block iterates the descriptor panels instead of per-class flags");
  for (const kind of ["casting", "mp", "value", "stepper", "three-steppers", "cards"]) {
    assert.ok(characterSheet.includes(`(eq panel.kind "${kind}")`), `template dispatches panel kind "${kind}"`);
  }
  assert.ok(characterSheet.includes('<div class="class-art-placeholder"><span>Class art</span></div>'),
    "class-art placeholder is rendered inside the header for every class tab");
}

console.log("=== template: wizard casting/mp panels keep their reference markup ===");
{
  assert.ok(characterSheet.includes('data-action="roll-class-magic-power"'), "Magic Power roll button kept");
  assert.ok(characterSheet.includes('class="magic-power-roll"'), "magic-power-roll styling kept");
  assert.ok(characterSheet.includes('class="casting-formula"'), "formula footer styling kept");
  assert.ok(characterSheet.includes('class="paper-panel class-casting-summary"'), "casting panel classes kept");
  assert.ok(characterSheet.includes('class="paper-panel resource-panel panel-mp"'), "MP panel classes kept");
}

console.log("=== template: Enhancer/wizard MP panel stays bound to the shared MP resource ===");
{
  assert.ok(characterSheet.includes('data-resource-value="mp"'),
    "MP input keeps data-resource-value=\"mp\" so it syncs with the MP crystal / Combat Data");
  assert.ok(characterSheet.includes("{{../../calculated.mpCurrent}}"), "MP current reads the sheet-calculated value");
  assert.ok(characterSheet.includes("{{../../effectDisplay.mpMax.value}}"), "MP max reads the effective display value");
  assert.ok(characterSheet.includes("panel.rollDisplay.cls"), "casting panel uses the effective display");
  assert.ok(!characterSheet.includes("sw25-mod-badge"), "old effect badges are gone from the sheet");
  assert.ok(characterSheet.includes("row.changesSummary"), "Effects rows show the mechanical summary");
}

console.log("=== template: up/down resources use plain +/- handles with signed delta, min 0 ===");
{
  assert.ok(characterSheet.includes('data-action="adjust-class-resource"'), "generalized signed-delta handler");
  assert.ok(characterSheet.includes('data-delta="-1"'), "minus handle");
  assert.ok(characterSheet.includes('data-delta="1"'), "plus handle");
  // User feedback: minus sits immediately LEFT of plus, both RIGHT of the number input: [input] − +
  assert.ok(
    /<input type="number" name="\{\{(?:panel|item)\.path\}\}"[^>]*><button type="button" class="resource-step" data-action="adjust-class-resource" data-path="\{\{(?:panel|item)\.path\}\}" data-delta="-1"[^>]*>−<\/button><button type="button" class="resource-step" data-action="adjust-class-resource" data-path="\{\{(?:panel|item)\.path\}\}" data-delta="1"[^>]*>\+<\/button>/.test(characterSheet),
    "stepper rows render [input] − + (minus left of plus, both right of the input)"
  );
  assert.ok(characterSheet.includes('class="resource-step"'), "circular step handle styling hook");
  assert.ok(characterSheet.includes('data-path="{{panel.path}}"') || characterSheet.includes('data-path="{{item.path}}"'),
    "handle carries the resource path");
  assert.ok(characterSheet.includes('min="{{panel.min}}"') || characterSheet.includes('min="{{item.min}}"'),
    "input keeps min from the panel (0)");
  assert.ok(!characterSheet.includes("+ Edge"), "no labeled '+ Edge' button anymore");
}

console.log("=== template: geomancer bulk actions and alchemist card grid survive ===");
{
  assert.ok(characterSheet.includes('data-action="{{btn.action}}"'), "bulk buttons rendered from panel.bulk");
  assert.ok(headerModule.includes("increase-all-qi"), "All Qi action kept in the descriptor");
  assert.ok(headerModule.includes("reset-qi"), "Reset Qi action kept in the descriptor");
  assert.ok(characterSheet.includes("material-card-row") && characterSheet.includes("{{cell.path}}"),
    "material card grid rendered from panel.rows");
}

console.log("=== template: old per-class conditional blocks are gone ===");
{
  for (const gone of [
    "classTab.isWizard", "classTab.isGeomancer", "classTab.isAlchemist", "classTab.isBard",
    "classTab.isDarkHunter", "classTab.isTactician", "class-resource-summary", "alchemist-card-summary",
    "class-wizard-header", "increase-edge", "increase-rhythm", "{{../system.classResources"
  ]) {
    assert.ok(!characterSheet.includes(gone), `template no longer contains "${gone}"`);
  }
}

console.log("=== actor-sheet.mjs wires the header descriptor and the signed-delta handler ===");
{
  assert.ok(actorSheetSource.includes('from "./class-tab-header.mjs"'), "imports buildClassTabHeader");
  assert.ok(actorSheetSource.includes("tab.header = buildClassTabHeader("), "classTabs loop sets tab.header");
  assert.ok(actorSheetSource.includes('data-action=\'adjust-class-resource\''), "adjust-class-resource handler bound");
  assert.ok(actorSheetSource.includes("adjustClassResourceValue"), "handler uses the shared clamp helper");
  assert.ok(actorSheetSource.includes("foundry.utils.getProperty(this.actor, path)"),
    "handler reads the dotted path from the ACTOR (path already includes the 'system.' prefix) — live bug 2026-12-12: reading from this.actor.system made every value read as 0");
  assert.ok(actorSheetSource.includes("dataset.delta"), "handler reads the signed delta");
  assert.ok(actorSheetSource.includes("dataset.path"), "handler reads the resource path");
  assert.ok(actorSheetSource.includes("increase-all-qi") && actorSheetSource.includes("reset-qi"),
    "geomancer bulk All/Reset actions kept");
  for (const gone of [
    "tab.isGeomancer =", "tab.isAlchemist =", "tab.isBard =", "tab.isDarkHunter =", "tab.isTactician =",
    "materialCardRows", "increase-edge", "increase-rhythm"
  ]) {
    assert.ok(!actorSheetSource.includes(gone), `actor-sheet.mjs no longer contains "${gone}"`);
  }
  assert.ok(actorSheetSource.includes("tab.isWizard ="), "isWizard kept for the Combat Data magic-power list");
  assert.ok(actorSheetSource.includes("tab.magicPower ="), "magicPower kept for casting panel / magic-power list");
}

console.log("=== css: class-page-header grid with layout modifiers replaces class-wizard-header ===");
{
  assert.ok(cssSource.includes(".class-page-header {"), "base header grid rule exists");
  assert.ok(cssSource.includes(".class-page-header--two-panels { grid-template-columns:197px 197px 1fr; }"),
    "wizard layout keeps the reference proportions 197px + 197px + art");
  assert.ok(cssSource.includes(".class-page-header--one-panel"), "one-panel layout (Enhancer/Dark Hunter/Tactician/Bard/Geomancer)");
  assert.ok(cssSource.includes(".class-page-header--wide"), "wide layout (Alchemist cards)");
  assert.ok(cssSource.includes(".class-page-header--art-only"), "art-only layout (Heritor/Rider)");
}

console.log("=== css: resource panels mirror the casting panel; +/- handles are circular ===");
{
  assert.ok(cssSource.includes(".class-resource-panel {"), "resource panel base rule");
  assert.ok(cssSource.includes(".class-resource-panel > h2"), "panel title bar styled like the casting panel");
  assert.ok(cssSource.includes(".resource-step"), "circular +/- step handle rule");
  assert.ok(cssSource.includes("border-radius:50%"), "handles are circular");
  assert.ok(cssSource.includes(".stepper-row"), "stepper row layout");
  assert.ok(cssSource.includes(".panel-formula-inline"), "formula footer for value panels");
  assert.ok(cssSource.includes(".bulk-actions"), "geomancer bulk All/Reset row");
}

console.log("=== css: wizard reference pieces and card grid survive; old full-width rows are gone ===");
{
  for (const kept of [".class-casting-summary", ".casting-formula", ".class-art-placeholder", ".material-card-row", ".class-resource-value", ".panel-mp"]) {
    assert.ok(cssSource.includes(kept), `css keeps "${kept}" (wizard tab stays pixel-identical)`);
  }
  for (const gone of [".class-wizard-header", ".class-resource-summary", ".alchemist-card-summary", ".resource-increment"]) {
    assert.ok(!cssSource.includes(gone), `css no longer contains "${gone}"`);
  }
}

console.log("=== bard rhythms: stepper rows align inputs and +/- buttons across rows (user feedback 2026-12-12) ===");
{
  // Variable label lengths ("Uplifting ⮭" / "Calming ⮯" / "Enchanting ♡") must not shift the
  // input or the handles: the label text becomes its own grid track, separate from the input.
  assert.ok(
    /<div class="stepper-row"><span class="stepper-label">\{\{(?:panel|item)\.label\}\}<\/span><input type="number"/.test(characterSheet),
    "stepper row = [label-span][input] − + as separate grid items"
  );
  assert.ok(!/<div class="stepper-row"><label>/.test(characterSheet), "no <label> wraps text+input inside stepper-row anymore");
  assert.ok(
    /\.stepper-row \{ display:grid; grid-template-columns:1fr 58px 24px 24px;/.test(cssSource),
    ".stepper-row uses a fixed-track grid: label 1fr, input 58px, handles 24px+24px → same x in every row"
  );
  assert.ok(cssSource.includes(".stepper-label {"), ".stepper-label styled (bold, right-aligned next to the input)");
  assert.ok(!/\.stepper-row label \{/.test(cssSource), "old .stepper-row label flex rule removed");
}

console.log("class-tab-headers.test.mjs: all assertions passed");
