// Static guard: no rigid dependency on an external content package.
//
// What it enforces (per the 2026-12-19 correction plan):
//   - Runtime code, tests, fixtures and manifests must not hardcode a fixed
//     address into an external package: no `Compendium.<external>.*` document
//     UUIDs, no `<external>.<pack>` collection ids, no fixed pack names, and
//     no `game.packs.get("literal id")` lookups.
//   - A bare package identifier is allowed ONLY in the optional-integration
//     allowlist (the generic local resolver's preference policy and its test),
//     where priority is evaluated at runtime and absence degrades cleanly.
//   - Local compendium UUIDs in general are NOT forbidden: the resolver builds
//     them dynamically via `pack.getUuid(id)` and tests may exercise neutral
//     local-compendium/world UUIDs.
//   - Runtime `game.packs` access lives in the reusable resolver
//     (`module/content/local-compendia.mjs`), not scattered through spell code.
//
// Scope: module/, scripts/ (active code/fixtures), system.json, package.json,
// sw25.mjs. Historical reports under reports/sw25-taka/ are outside the repo
// and are intentionally not scanned; docs are reviewed separately.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SELF = "scripts/no-external-compendium-dependency.test.mjs";
const EXTERNAL_PACKAGE = "sw25-library";
const PACK_IDS = ["monsters-fairies"];

// Legitimate optional integrations: the resolver may name the preferred
// package (checked dynamically, never required), and its test exercises the
// preference/no-package scenarios with the real package name.
const OPTIONAL_PACKAGE_ALLOWLIST = new Set([
  "module/content/local-compendia.mjs",
  "scripts/content-local-compendia.test.mjs"
]);
// The single module allowed to read game.packs directly.
const COMPENDIUM_ACCESS_ALLOWLIST = new Set(["module/content/local-compendia.mjs"]);

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function scanText(relPath, text) {
  const violations = [];
  const normalized = relPath.replaceAll("\\", "/");
  const packageRe = new RegExp(escapeRegex(EXTERNAL_PACKAGE), "i");

  if (packageRe.test(text) && !OPTIONAL_PACKAGE_ALLOWLIST.has(normalized)) {
    violations.push(`${normalized}: references external content package "${EXTERNAL_PACKAGE}" outside the optional-integration allowlist`);
  }
  // Even allowlisted files must never hardcode a document UUID or pack collection.
  if (new RegExp(`Compendium\\.${escapeRegex(EXTERNAL_PACKAGE)}\\.`, "i").test(text)) {
    violations.push(`${normalized}: hardcodes an external compendium document UUID (Compendium.${EXTERNAL_PACKAGE}.*)`);
  }
  if (new RegExp(`["'\`]${escapeRegex(EXTERNAL_PACKAGE)}\\.[A-Za-z0-9_-]+`, "i").test(text)) {
    violations.push(`${normalized}: hardcodes an external compendium collection id (${EXTERNAL_PACKAGE}.<pack>)`);
  }
  for (const packId of PACK_IDS) {
    if (new RegExp(escapeRegex(packId), "i").test(text)) {
      violations.push(`${normalized}: hardcodes fixed pack id "${packId}"`);
    }
  }
  if (/\bgame\.packs\s*\.\s*get\s*\(\s*["'`]/.test(text)) {
    violations.push(`${normalized}: hardcodes a game.packs.get("...") collection id`);
  }
  if (normalized.startsWith("module/") && !COMPENDIUM_ACCESS_ALLOWLIST.has(normalized) && /\bgame\.packs\b/.test(text)) {
    violations.push(`${normalized}: accesses game.packs directly outside the shared local-compendia resolver`);
  }
  return violations;
}

const TEXT_EXTENSIONS = new Set([".mjs", ".js", ".cjs", ".json", ".hbs", ".css", ".md", ".txt"]);

function walkFiles(relDir) {
  const out = [];
  const absDir = path.join(ROOT, relDir);
  if (!fs.existsSync(absDir)) return out;
  const stack = [relDir];
  while (stack.length > 0) {
    const rel = stack.pop();
    const abs = path.join(ROOT, rel);
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const childRel = `${rel}/${entry.name}`.replaceAll("\\", "/");
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".git") continue;
        stack.push(childRel);
      } else if (entry.isFile() && TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        out.push(childRel);
      }
    }
  }
  return out;
}

// ── 1. Scanner self-tests (prove forbidden shapes are caught / allowed) ─────
{
  assert.deepEqual(scanText("module/x.mjs", 'const id = "Compendium.sw25-library.spells.Item.abc123";'), [
    'module/x.mjs: references external content package "sw25-library" outside the optional-integration allowlist',
    "module/x.mjs: hardcodes an external compendium document UUID (Compendium.sw25-library.*)"
  ], "hardcoded external compendium UUID is rejected");
  assert.ok(scanText("module/x.mjs", 'const packId = "sw25-library.spells";').some(v => v.includes("collection id")),
    "hardcoded external collection id is rejected");
  assert.ok(scanText("scripts/dev-tool.mjs", "const p = 'D:/Foundry Assets/sw25-library/packs/x';").some(v => v.includes("outside the optional-integration allowlist")),
    "external package dev path in tests/scripts is rejected");
  assert.ok(scanText("scripts/x.test.mjs", 'const pack = "monsters-fairies";').some(v => v.includes("fixed pack id")),
    "hardcoded pack id is rejected");
  assert.ok(scanText("module/entities/x.mjs", 'game.packs.get("custom.monsters")').some(v => v.includes('game.packs.get("...")')),
    "hardcoded pack lookup is rejected");
  assert.ok(scanText("module/rules/x.mjs", "for (const pack of game.packs) {}").some(v => v.includes("outside the shared local-compendia resolver")),
    "scattered runtime game.packs access is rejected");
  assert.deepEqual(scanText("module/content/local-compendia.mjs", `export const PREFERRED_PACKAGE = "${EXTERNAL_PACKAGE}";`), [],
    "bare package identifier in the resolver's optional priority policy is allowed");
  assert.deepEqual(scanText("scripts/actor-identity.test.mjs", 'const local = "Compendium.world.spells.Item.local1";'), [],
    "neutral/local compendium UUIDs are allowed");
  assert.deepEqual(scanText("scripts/content-local-compendia.test.mjs", `const preferred = "${EXTERNAL_PACKAGE}";`), [],
    "resolver priority test may exercise the real optional package name");
}

// ── 2. Repository scan ──────────────────────────────────────────────────────
const files = [
  ...walkFiles("module"),
  ...walkFiles("scripts"),
  ...["system.json", "package.json", "sw25.mjs"].filter(rel => fs.existsSync(path.join(ROOT, rel)))
].filter(rel => rel !== SELF);

const violations = [];
for (const rel of files) {
  const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
  violations.push(...scanText(rel, text));
}
assert.deepEqual(violations, [], `static guard found rigid external-package dependencies:\n${violations.join("\n")}`);

// ── 3. Data/manifest invariants ─────────────────────────────────────────────
const bindings = JSON.parse(fs.readFileSync(path.join(ROOT, "module/data/spell-mechanics-bindings.json"), "utf8"));
assert.equal(bindings.version, 2, "bindings schema v2");
for (const spell of bindings.spells) {
  assert.equal(Object.hasOwn(spell, "uuid"), false, `${spell.key}: spell-mechanics bindings carry no document UUID`);
}
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "module/data/spell-mechanics-catalog.json"), "utf8"));
assert.equal(catalog.version, 2, "catalogue schema v2");
assert.ok(!Object.hasOwn(catalog, "uuid"), "catalogue metadata carries no uuid");
const system = JSON.parse(fs.readFileSync(path.join(ROOT, "system.json"), "utf8"));
assert.equal(Object.hasOwn(system, "packs"), false, "sw25-taka ships no compendium packs of its own (and none from external modules)");
assert.equal(fs.existsSync(path.join(ROOT, "packs")), false, "no packs/ directory in the system repo");

console.log(`PASS: no rigid external compendium dependency (${files.length} files scanned; optional-integration allowlist: ${[...OPTIONAL_PACKAGE_ALLOWLIST].join(", ")})`);
