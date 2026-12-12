// Module-load smoke: import every module file in Node with absorbing Foundry
// stubs. Catches import-time crashes (bad extends, top-level ReferenceErrors,
// circular imports that explode) across the whole graph, which the per-module
// unit tests cannot see because they never import the UI modules.

import assert from "node:assert/strict";
import { readdirSync, existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const moduleDir = path.join(root, "module");

// Absorbing stub: any property access returns the same callable/constructable
// proxy, `await` resolves to it, numeric coercion yields 0, and it is NOT
// iterable (so code that spreads a stubbed global fails loudly instead of
// silently). Property sets are stored, so `context.x = ...; context.x` works.
const makeAbsorb = () => {
  const store = new Map();
  const fn = function () {};
  const proxy = new Proxy(fn, {
    get(t, k) {
      if (k === "then") return undefined;
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === Symbol.iterator) return undefined;
      if (store.has(k)) return store.get(k);
      return proxy;
    },
    set(t, k, v) { store.set(k, v); return true; },
    construct() { return makeAbsorb(); },
    apply() { return makeAbsorb(); },
    has() { return true; },
  });
  return proxy;
};

const GLOBALS = [
  "foundry", "Hooks", "CONFIG", "game", "ui", "canvas", "document", "window",
  "navigator", "location", "localStorage", "sessionStorage",
];
for (const g of GLOBALS) {
  if (!(g in globalThis)) globalThis[g] = makeAbsorb();
}

const files = readdirSync(moduleDir, { recursive: true })
  .map(f => f.replace(/\\/g, "/"))
  .filter(f => f.endsWith(".mjs"))
  .map(f => path.join(moduleDir, f));
if (existsSync(path.join(root, "sw25.mjs"))) files.push(path.join(root, "sw25.mjs"));

const errors = [];
for (const f of files) {
  try {
    await import(pathToFileURL(f).href + "?smoke=" + encodeURIComponent(f));
  } catch (e) {
    errors.push(`${path.relative(root, f)}: ${e.message}`);
  }
}
assert.deepEqual(errors, [], "every module must import cleanly under Foundry stubs:\n" + errors.join("\n"));

const sheet = await import(pathToFileURL(path.join(moduleDir, "actor", "actor-sheet.mjs")).href);
assert.equal(typeof sheet.SW25ActorSheet, "function", "actor-sheet.mjs exports SW25ActorSheet");

console.log(`module-load-smoke.test.mjs: OK (${files.length} modules imported)`);
