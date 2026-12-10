// Phase 0 integrity suite for the spell-mechanics catalogue (plan:
// docs/superpowers/plans/2026-11-28-spell-mechanics-catalogue-implementation.md).
//
// INTEGRITY/CONSISTENCY ONLY — by design this suite must NEVER report an
// "auto" binding as mechanically verified. It asserts structure and
// consistency between the three generated artifacts and the source map:
//   module/data/spell-mechanics-catalog.json
//   module/data/spell-mechanics-bindings.json
//   reports/sw25-taka/2026-11-28-spell-mechanics-review-ledger.json
// and the lookup helpers in module/rules/spell-mechanics-catalog.mjs.
//
// The run PRINTS the counts per reviewState so a green run can never be
// misread as rule validation (e.g. "auto: N / reviewed: 0 / rule-validated: 0").

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import catalogJson from "../module/data/spell-mechanics-catalog.json" with { type: "json" };
import bindingsJson from "../module/data/spell-mechanics-bindings.json" with { type: "json" };
import { canonicalSpellName } from "../module/rules/spell-data.mjs";
import {
  SPELL_MECHANICS_CATALOG,
  MECHANIC_BY_ID,
  REVIEW_STATES,
  PROVISIONAL_MECHANICS,
  SW25_SPELL_EFFECT_TYPES,
  SPELL_MECHANIC_BINDINGS,
  mechanicById,
  bindingsForSpell,
  bindingsForSourceUrl,
  isProvisionalMechanic,
  bindingCounts
} from "../module/rules/spell-mechanics-catalog.mjs";

const map = JSON.parse(await readFile(new URL("../../../reports/sw25-taka/2026-11-28-spell-mechanics-map.json", import.meta.url), "utf8"));
const ledger = JSON.parse(await readFile(new URL("../../../reports/sw25-taka/2026-11-28-spell-mechanics-review-ledger.json", import.meta.url), "utf8"));

// Same canonicalization as spell-cast.mjs's canonicalSpellKey.
const canonicalKey = name => canonicalSpellName(name ?? "").name.trim().toLocaleLowerCase();

// ── 1. Catalogue integrity ──────────────────────────────────────────────────
assert.equal(SPELL_MECHANICS_CATALOG.length, 29, "catalogue holds exactly the 29 mechanics");
assert.deepEqual(
  SPELL_MECHANICS_CATALOG.map(m => m.id),
  Array.from({ length: 29 }, (_, i) => `M${String(i + 1).padStart(2, "0")}`),
  "mechanic ids are exactly M01..M29 in order"
);
assert.equal(new Set(SPELL_MECHANICS_CATALOG.map(m => m.id)).size, 29, "mechanic ids unique");
for (const mech of SPELL_MECHANICS_CATALOG) {
  assert.ok(typeof mech.name === "string" && mech.name.length > 0, `${mech.id} has a name`);
  assert.ok(Array.isArray(mech.params) && mech.params.length > 0, `${mech.id} declares human-readable params`);
  assert.ok(Array.isArray(mech.paramKeys), `${mech.id} declares structured paramKeys (may be empty until review fills them)`);
  assert.ok(Array.isArray(mech.ruleRefs) && mech.ruleRefs.length > 0, `${mech.id} carries rule references`);
  assert.ok(mech.ruleRefs.every(ref => typeof ref === "string" && ref.length > 0), `${mech.id} rule refs non-empty`);
  const mapEntry = map.catalogue[mech.id];
  assert.ok(mapEntry, `${mech.id} exists in the source map catalogue`);
  assert.equal(mech.spellCount, mapEntry.spellCount, `${mech.id} spellCount matches the map`);
  assert.deepEqual(mech.params, mapEntry.params, `${mech.id} params text matches the map`);
}
assert.equal(MECHANIC_BY_ID.size, 29);
assert.equal(mechanicById("M01")?.id, "M01");
assert.equal(mechanicById("M99"), null);
assert.equal(mechanicById(undefined), null);

// ── 2. Binding integrity vs the map ─────────────────────────────────────────
const bindings = bindingsJson.spells;
assert.equal(bindings.length, 656, "all 656 compendium spells are bound");
assert.equal(new Set(bindings.map(s => s.key)).size, 656, "canonical keys unique across all 656 spells (marker stripping injective)");

const mapByKey = new Map(map.spells.map(s => [canonicalKey(s.name), s]));
assert.equal(mapByKey.size, 656, "map canonical keys unique");

let totalBindings = 0;
const observedParamKeys = new Map(SPELL_MECHANICS_CATALOG.map(m => [m.id, new Set()]));
for (const spell of bindings) {
  assert.equal(spell.key, canonicalKey(spell.name), `${spell.name}: stored key is the canonical key`);
  const mapSpell = mapByKey.get(spell.key);
  assert.ok(mapSpell, `${spell.key}: resolves to a map entry`);
  assert.equal(spell.uuid, mapSpell.uuid);
  assert.equal(spell.sourceUrl, mapSpell.sourceUrl);
  assert.equal(spell.mechanics.length, mapSpell.mechanics.length, `${spell.key}: same number of mechanics as the map`);
  for (let i = 0; i < spell.mechanics.length; i++) {
    const binding = spell.mechanics[i];
    const mapMech = mapSpell.mechanics[i];
    totalBindings += 1;
    assert.equal(binding.id, mapMech.id, `${spell.key}: mechanic id matches map order`);
    // Review may ADD param keys/notes, never silently alter the heuristic values:
    for (const [paramKey, value] of Object.entries(mapMech.params ?? {})) {
      assert.deepEqual(binding.params?.[paramKey], value, `${spell.key}/${binding.id}: map param "${paramKey}" preserved verbatim`);
    }
    const mech = MECHANIC_BY_ID.get(binding.id);
    assert.ok(mech, `${spell.key}: mechanic id ${binding.id} exists in the catalogue`);
    for (const paramKey of Object.keys(binding.params ?? {})) {
      assert.ok(mech.paramKeys.includes(paramKey), `${spell.key}/${binding.id}: binding param "${paramKey}" is declared in the catalogue`);
      observedParamKeys.get(binding.id).add(paramKey);
    }
    assert.ok(REVIEW_STATES.includes(binding.reviewState), `${spell.key}/${binding.id}: reviewState is a known value`);
    if (binding.ruleCitation) assert.notEqual(binding.reviewState, "auto", "a ruleCitation requires a promoted reviewState");
    if (binding.reviewState === "rule-validated") {
      assert.ok(binding.ruleCitation && binding.ruleCitation.length > 0, "rule-validated requires a non-empty rule citation");
      assert.equal(binding.provisional, false, "a rule-validated binding is no longer provisional");
    }
    if (binding.provisional) {
      assert.notEqual(binding.reviewState, "rule-validated", "provisional bindings are never rule-validated");
      assert.ok(PROVISIONAL_MECHANICS.includes(binding.id), `provisional binding ${binding.id} is a provisional family`);
    }
  }
}
for (const mech of SPELL_MECHANICS_CATALOG) {
  const observed = observedParamKeys.get(mech.id);
  assert.deepEqual([...mech.paramKeys].sort(), [...observed].sort(), `${mech.id}: paramKeys are exactly the observed binding keys (no dead, no undeclared)`);
}

// Provisional families: M10 (107) and M29 (70), nothing else.
assert.deepEqual([...PROVISIONAL_MECHANICS].sort(), ["M10", "M29"]);
assert.equal(isProvisionalMechanic("M10"), true);
assert.equal(isProvisionalMechanic("M29"), true);
assert.equal(isProvisionalMechanic("M01"), false);
for (const mechId of PROVISIONAL_MECHANICS) {
  const count = bindings.reduce((n, s) => n + s.mechanics.filter(m => m.id === mechId && m.provisional).length, 0);
  const expected = mechId === "M10" ? 107 : 70;
  assert.ok(count <= expected, `${mechId} provisional count ${count} never exceeds the heuristic total ${expected} (review only promotes)`);
}

// ── 3. Lookup helpers (same canonicalization as the cast flow) ──────────────
assert.equal(SPELL_MECHANIC_BINDINGS.size, 656);
const minorSpell = map.spells.find(s => s.name.startsWith("⏩"));
assert.ok(minorSpell, "the map has at least one ⏩ minor-action spell");
assert.equal(bindingsForSpell(minorSpell.name), bindingsForSpell(canonicalSpellName(minorSpell.name).name), "⏩-prefixed and stripped names resolve to the same entry");
assert.equal(bindingsForSpell("no such spell at all"), null);
const sample = bindings[0];
assert.equal(bindingsForSpell(sample.name)?.key, sample.key);
assert.equal(bindingsForSourceUrl(sample.sourceUrl)?.key, sample.key);
assert.equal(bindingsForSourceUrl("https://example.invalid/nope"), null);
assert.equal(bindingsForSourceUrl(null), null);

// ── 4. Effect-type vocabulary (closed) ──────────────────────────────────────
assert.deepEqual([...SW25_SPELL_EFFECT_TYPES], ["poison", "disease", "curse", "psychic", "petrification", "magical", "physical"]);
assert.equal(new Set(SW25_SPELL_EFFECT_TYPES).size, SW25_SPELL_EFFECT_TYPES.length, "effect-type vocabulary has no duplicates");
assert.ok(SW25_SPELL_EFFECT_TYPES.includes("curse"), "curse matches the existing SW25_CURSE_EFFECT_TYPE value (effect-cancellation.mjs)");
assert.ok(SW25_SPELL_EFFECT_TYPES.every(t => /^[a-z]+$/.test(t)), "effect types are lowercase closed ids");
assert.deepEqual([...REVIEW_STATES], ["auto", "reviewed", "rule-validated"]);

// ── 5. Review ledger integrity ──────────────────────────────────────────────
assert.ok(Array.isArray(ledger.rows) && ledger.rows.length === totalBindings, `ledger has one row per binding (${totalBindings})`);
for (const row of ledger.rows) {
  assert.ok(REVIEW_STATES.includes(row.reviewState), "ledger reviewState valid");
  if (row.provisional) assert.notEqual(row.reviewState, "rule-validated", "provisional rows are never rule-validated");
  if (row.reviewState !== "auto") assert.ok(typeof row.reviewer === "string" && row.reviewer.length > 0, "a promoted row records its reviewer");
  if (row.ruleCitation) assert.notEqual(row.reviewState, "auto", "a ruleCitation requires a promoted reviewState");
  if (row.reviewState === "rule-validated") {
    assert.ok(row.ruleCitation && row.ruleCitation.length > 0, "rule-validated requires a non-empty rule citation");
    assert.equal(row.provisional, false, "a rule-validated row is no longer provisional");
  }
  assert.ok(MECHANIC_BY_ID.has(row.mechanicId), `ledger mechanic ${row.mechanicId} exists`);
}

// Ledger and bindings must agree per spell (same multiset of mechanic states).
const ledgerBySpell = new Map();
for (const row of ledger.rows) {
  if (!ledgerBySpell.has(row.spellKey)) ledgerBySpell.set(row.spellKey, []);
  ledgerBySpell.get(row.spellKey).push(`${row.mechanicId}::${row.reviewState}::${row.provisional}::${row.ruleCitation ?? ""}`);
}
for (const spell of bindings) {
  const bindingStates = spell.mechanics.map(m => `${m.id}::${m.reviewState}::${m.provisional}::${m.ruleCitation ?? ""}`).sort();
  assert.deepEqual(bindingStates, [...(ledgerBySpell.get(spell.key) ?? [])].sort(), `${spell.key}: bindings and ledger rows agree`);
}
assert.ok(Array.isArray(ledger.metamagicFeats) && ledger.metamagicFeats.length >= 13, "ledger carries the metamagic-feat inventory (all feats, no exclusions)");
for (const feat of ledger.metamagicFeats) {
  assert.ok(feat.name && feat.document && feat.printedPage, `feat ${feat.name} has document + printed page`);
  assert.ok(["pending-review", "reviewed", "rule-validated", "referenced-only"].includes(feat.status), `feat ${feat.name} status is a known value`);
  if (feat.status === "rule-validated") assert.ok(feat.mechanicalEffect && feat.mechanicalEffect.length > 0, `rule-validated feat ${feat.name} records its mechanical effect`);
}
const timeFeat = ledger.metamagicFeats.find(f => f.name === "Metamagic/Time");
assert.ok(timeFeat && /Core Rulebook I/.test(timeFeat.document) && timeFeat.printedPage === "261", "Metamagic/Time cited to CR I p. 261");
assert.ok(ledger.metamagicFeats.some(f => f.name === "Metamagic/Number" && /Core Rulebook III/.test(f.document)), "supplement feat Metamagic/Number included (CR III p. 392)");

// ── 6. Counts printed — a green run must never read as rule validation ──────
const counts = bindingCounts();
const provisionalByMechanic = {};
for (const spell of bindings) for (const m of spell.mechanics) if (m.provisional) provisionalByMechanic[m.id] = (provisionalByMechanic[m.id] ?? 0) + 1;
console.log(`spell-mechanics bindings: ${counts.total} across ${counts.spells} spells (auto: ${counts.auto}, reviewed: ${counts.reviewed}, rule-validated: ${counts.ruleValidated}); provisional: ${counts.provisional} ${JSON.stringify(provisionalByMechanic)}`);
assert.equal(counts.total, totalBindings);
assert.equal(counts.spells, 656);
assert.equal(counts.auto + counts.reviewed + counts.ruleValidated, counts.total, "every binding has exactly one reviewState");
assert.ok(counts.provisional <= 177, "provisional count only shrinks as reviews promote bindings");
assert.equal(counts.provisional, bindings.reduce((n, s) => n + s.mechanics.filter(m => m.provisional).length, 0), "counts match the bindings");
