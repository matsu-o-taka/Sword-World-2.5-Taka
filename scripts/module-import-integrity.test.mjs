// Regression guard for 0.23.2: actor-sheet.mjs called characterResourceMaximum
// without importing it -> ReferenceError during render ("characterResourceMaximum
// is not defined"), character sheets would not open. The suites that test
// resources.mjs directly and the static text assertions in ui-integration.test.mjs
// never execute actor-sheet.mjs, so the missing import reached the release.
// This suite scans every consumer of the shared, dependency-free rules module
// and fails when it references an export it does not import.

import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// resources.mjs has no imports of its own, so its exports can be enumerated in Node.
const resourceExports = Object.keys(
  await import(new URL("../module/rules/resources.mjs", import.meta.url).href)
);
assert.ok(
  resourceExports.includes("characterResourceMaximum"),
  "resources.mjs exports enumerated in Node"
);

const moduleDir = path.join(root, "module");
const files = readdirSync(moduleDir, { recursive: true })
  .map(f => f.replace(/\\/g, "/"))
  .filter(f => f.endsWith(".mjs"))
  .map(f => path.join(moduleDir, f));
if (existsSync(path.join(root, "sw25.mjs"))) files.push(path.join(root, "sw25.mjs"));

const importNames = source => {
  const names = new Set();
  for (const m of source.matchAll(/import\s*\{([^}]*)\}\s*from/g)) {
    for (const piece of m[1].split(",")) {
      const name = piece.split(" as ")[0].trim();
      if (name) names.add(name);
    }
  }
  return names;
};

// Comments may legitimately mention function names; they are not references.
const stripComments = source =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/([^:"'`\w])\/\/[^\n]*/g, "$1");

const failures = [];
for (const file of files) {
  if (file.replace(/\\/g, "/").endsWith("rules/resources.mjs")) continue;
  const source = stripComments(readFileSync(file, "utf8"));
  const imported = importNames(source);
  for (const name of resourceExports) {
    if (new RegExp(`\\b${name}\\b`).test(source) && !imported.has(name)) {
      failures.push(
        `${path.relative(root, file)} references ${name} but does not import it from module/rules/resources.mjs`
      );
    }
  }
}

// Explicit regression from 0.23.2, kept self-documenting:
const actorSheet = readFileSync(path.join(root, "module", "actor", "actor-sheet.mjs"), "utf8");
assert.ok(
  importNames(actorSheet).has("characterResourceMaximum"),
  "actor-sheet.mjs must import characterResourceMaximum (0.23.2 regression: missing import -> ReferenceError during render, sheets did not open)"
);

assert.deepEqual(
  failures,
  [],
  "every resources.mjs export referenced by a module must be imported:\n" + failures.join("\n")
);
console.log(
  `module-import-integrity.test.mjs: OK (${files.length} module files, ${resourceExports.length} resources.mjs exports)`
);
