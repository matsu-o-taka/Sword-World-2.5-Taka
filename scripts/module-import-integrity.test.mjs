// Import-integrity guard. Regression from 0.23.2: actor-sheet.mjs called
// characterResourceMaximum without importing it -> ReferenceError during sheet
// render ("characterResourceMaximum is not defined"), character sheets did not
// open. Text-based suites (ui-integration) and per-module unit tests never
// execute the consumers, so the missing import reached the release.
//
// This suite enumerates the exported names of every module file and fails when
// another file references such a name as a value without importing it.
// Known limitations (documented, not silent): object-literal shorthand
// `{ name }` counts as a local binding, and template-literal ${} contents are
// stripped with the rest of the string.

import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const moduleDir = path.join(root, "module");
const files = readdirSync(moduleDir, { recursive: true })
  .map(f => f.replace(/\\/g, "/"))
  .filter(f => f.endsWith(".mjs"))
  .map(f => path.join(moduleDir, f));
if (existsSync(path.join(root, "sw25.mjs"))) files.push(path.join(root, "sw25.mjs"));
const rel = f => path.relative(root, f).replace(/\\/g, "/");

const stripBlockComments = s => s.replace(/\/\*[\s\S]*?\*\//g, " ");
const stripLineComments = s => s.replace(/([^:"'`\\w])\/\/[^\n]*/g, "$1");
// `export { a } from "..."` creates no local binding; drop it from usage scans.
const stripReexports = s => s.replace(/export\s*\{[^}]*\}\s*from\s*["'][^"']*["'];?/g, " ");
const stripStrings = s =>
  s
    .replace(/`(?:[^`\\]|\\[\s\S])*`/g, "``")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''");
const stripImports = s =>
  s.replace(/import\s*\{[^}]*\}\s*from\s*["'][^"']*["'];?/g, " ").replace(/import\s*["'][^"']*["'];?/g, " ");

const parseBindingPieces = list => {
  const names = [];
  for (const piece of list.split(",")) {
    let p = piece.trim();
    if (!p) continue;
    if (p.includes(":")) p = p.split(":").slice(1).join(":").trim(); // { key: binding }
    p = p.split("=")[0].trim(); // default value
    if (/^[A-Za-z_$][\w$]*$/.test(p)) names.push(p);
  }
  return names;
};

const importNamesOf = raw => {
  const names = new Set();
  for (const m of raw.matchAll(/import\s*\{([^}]*)\}\s*from/g)) {
    for (const piece of m[1].split(",")) {
      const name = piece.split(" as ")[0].trim();
      if (name) names.add(name);
    }
  }
  // dynamic imports: const { X } = await import("...")
  for (const m of raw.matchAll(/\{([^}]*)\}\s*=\s*(?:await\s+)?import\s*\(/g))
    for (const n of parseBindingPieces(m[1])) names.add(n);
  return names;
};

const exportNamesOf = raw => {
  const names = new Set();
  for (const m of raw.matchAll(/export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g))
    names.add(m[1]);
  for (const m of raw.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const piece of m[1].split(",")) {
      const p = piece.trim();
      if (!p) continue;
      const as = p.split(/\s+as\s+/);
      names.add((as[1] ?? as[0]).trim());
    }
  }
  return names;
};

const localNamesOf = stripped => {
  const names = new Set();
  for (const m of stripped.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  for (const m of stripped.matchAll(/(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  for (const m of stripped.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  // destructuring bindings and function parameters: { a, b: c } / (a, { b }, c = 1) =>
  for (const m of stripped.matchAll(/\{([^{}]*)\}/g)) for (const n of parseBindingPieces(m[1])) names.add(n);
  for (const m of stripped.matchAll(/\(([^()]*)\)\s*(?:=>|\{)/g))
    for (const n of parseBindingPieces(m[1])) names.add(n);
  return names;
};

const exporters = new Map(); // name -> Set(files)
const sources = new Map(); // file -> { stripped, imported, locals }
for (const f of files) {
  const raw = readFileSync(f, "utf8");
  const stripped = stripStrings(stripReexports(stripLineComments(stripBlockComments(stripImports(raw)))));
  sources.set(f, {
    stripped,
    imported: importNamesOf(raw),
    locals: localNamesOf(stripped),
  });
  for (const n of exportNamesOf(raw)) {
    if (!exporters.has(n)) exporters.set(n, new Set());
    exporters.get(n).add(f);
  }
}

const failures = [];
for (const [file, { stripped, imported, locals }] of sources) {
  for (const [name, defFiles] of exporters) {
    if (defFiles.has(file) || locals.has(name)) continue; // defined/re-exported/bound here
    // value reference: not property access (.name), not an object key (name:)
    const re = new RegExp(`(?<![\\w$.])${name}(?![\\w$])(?!\\s*:)`, "g");
    if (!re.test(stripped)) continue;
    if (!imported.has(name)) {
      failures.push(
        `${rel(file)} references ${name} (exported by ${[...defFiles].map(rel).join(", ")}) but never imports it`
      );
    }
  }
}

assert.deepEqual(
  failures,
  [],
  "every exported name referenced by another module must be imported:\n" + failures.join("\n")
);

// Explicit regression from 0.23.2, kept self-documenting:
const actorSheet = sources.get(path.join(moduleDir, "actor", "actor-sheet.mjs"));
assert.ok(
  actorSheet.imported.has("characterResourceMaximum"),
  "actor-sheet.mjs must import characterResourceMaximum from ../rules/resources.mjs (0.23.2 regression: missing import -> ReferenceError during render, sheets did not open)"
);

console.log(
  `module-import-integrity.test.mjs: OK (${files.length} files, ${exporters.size} exported names)`
);
