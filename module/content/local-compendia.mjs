// Shared local compendium resolver for Sword World 2.5 (sw25-taka).
//
// Architecture (2026-12-19 correction plan): content may live in ANY compatible
// local Foundry compendium. The `sw25-library` module is PREFERRED when it is
// installed, enabled and its pack is available, but it is NEVER required and
// never modified. No code should hardcode a compendium UUID, collection id or
// pack name; everything goes through this helper using verified Foundry v14
// APIs:
//   - game.packs (CompendiumPacks Collection of CompendiumCollection)
//   - pack.metadata (label / packageName / id / type), pack.collection,
//     pack.documentName
//   - pack.visible and pack.testUserPermission(user, "OBSERVER")
//   - pack.getIndex({ fields }) with fallback to pack.getDocuments()
//   - pack.getUuid(id) (preferred over manual "Compendium..." concatenation)
//   - foundry.utils.fromUuid(uuid) for document resolution
//
// Priority is evaluated PER DOCUMENT: search scans every usable local compendium
// for compatible documents (optionally filtered by a predicate) and never stops
// at the first matching pack, so content may be split across packages. Returned
// candidates are ordered deterministically:
//   1. preferred package (default: sw25-library) first,
//   2. package ownership (packageName),
//   3. collection id,
//   4. document name (case-folded),
//   5. document uuid (final unique tie-break).
// Results therefore never depend on pack/entry iteration order. Missing or
// inaccessible content is reported through optional diagnostics and degrades
// cleanly: no resolver call requires a specific package to be installed.
//
// Pure module with no top-level side effects. All Foundry globals are optional
// and injected via `env` in tests: { packs, user, modules, fromUuid, diagnostics }.

export const SW25_PREFERRED_LOCAL_COMPENDIUM_PACKAGE = "sw25-library";
export const SW25_ACTOR_SEARCH_INDEX_FIELDS = Object.freeze(["type", "system.level", "system.monsterType"]);

const OBSERVER_PERMISSION = "OBSERVER";

function diagnostic(env, code, message, details = {}) {
  const sink = env?.diagnostics;
  if (Array.isArray(sink)) sink.push({ code, message, ...details });
}

function compareStrings(a, b) {
  const x = String(a ?? "").toLowerCase();
  const y = String(b ?? "").toLowerCase();
  if (x < y) return -1;
  if (x > y) return 1;
  return 0;
}

// Accepts Arrays, iterables (Foundry Collection) and collection-like objects
// with .contents/.values(). Never throws on malformed input.
function toArray(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  try {
    if (Array.isArray(value.contents)) return value.contents;
  } catch {
    // fall through
  }
  try {
    if (typeof value.values === "function") return [...value.values()];
  } catch {
    // fall through
  }
  try {
    if (typeof value[Symbol.iterator] === "function") return [...value];
  } catch {
    // fall through
  }
  return [];
}

function resolvePackSource(env) {
  const scope = env ?? {};
  if (Object.prototype.hasOwnProperty.call(scope, "packs")) return toArray(scope.packs);
  const gameObj = globalThis.game;
  if (gameObj && gameObj.packs) return toArray(gameObj.packs);
  return [];
}

function packCollectionId(pack) {
  try {
    if (typeof pack.collection === "string" && pack.collection.length > 0) return pack.collection;
  } catch {
    // fall through to metadata
  }
  try {
    const meta = pack.metadata;
    if (meta) {
      if (typeof meta.id === "string" && meta.id.length > 0) return meta.id;
      if (typeof meta.packageName === "string" && typeof meta.name === "string") return `${meta.packageName}.${meta.name}`;
    }
  } catch {
    // malformed pack metadata
  }
  return null;
}

function packDocumentName(pack) {
  try {
    if (typeof pack.documentName === "string" && pack.documentName.length > 0) return pack.documentName;
  } catch {
    // fall through to metadata
  }
  try {
    const meta = pack.metadata;
    if (meta && typeof meta.type === "string" && meta.type.length > 0) return meta.type;
  } catch {
    // malformed pack metadata
  }
  return null;
}

function packPackageName(pack, collection) {
  try {
    const meta = pack.metadata;
    if (meta && typeof meta.packageName === "string" && meta.packageName.length > 0) return meta.packageName;
  } catch {
    // fall through to collection prefix
  }
  if (collection) {
    const dot = collection.indexOf(".");
    if (dot > 0) return collection.slice(0, dot);
  }
  return null;
}

function packLabel(pack, collection) {
  try {
    const meta = pack.metadata;
    if (meta && typeof meta.label === "string" && meta.label.length > 0) return meta.label;
  } catch {
    // fall through
  }
  return collection ?? "";
}

// Normalizes a CompendiumCollection-like object. Malformed entries are ignored;
// packs without getUuid cannot produce stable document identities and are
// skipped safely.
function safePackInfo(pack) {
  if (!pack || typeof pack !== "object") return null;
  try {
    if (typeof pack.getUuid !== "function") return null;
  } catch {
    return null;
  }
  const collection = packCollectionId(pack);
  if (!collection) return null;
  return {
    pack,
    collection,
    documentName: packDocumentName(pack),
    packageName: packPackageName(pack, collection),
    label: packLabel(pack, collection)
  };
}

function packageModuleEntry(env, packageName) {
  const modules = env?.modules;
  if (!modules || !packageName) return undefined;
  if (typeof modules.get === "function") {
    try {
      if (typeof modules.has === "function" && !modules.has(packageName)) return undefined;
      return modules.get(packageName);
    } catch {
      return undefined;
    }
  }
  if (typeof modules === "object") return modules[packageName];
  return undefined;
}

function checkPackAccess(info, env) {
  const pack = info.pack;
  let visible;
  try {
    visible = pack.visible;
  } catch {
    return { ok: false, code: "pack-not-visible" };
  }
  if (visible === false) return { ok: false, code: "pack-not-visible" };

  let permissionFn = null;
  try {
    if (typeof pack.testUserPermission === "function") permissionFn = pack.testUserPermission;
  } catch {
    permissionFn = null;
  }
  if (permissionFn) {
    let allowed = false;
    try {
      const user = env?.user ?? globalThis.game?.user ?? null;
      allowed = permissionFn.call(pack, user, OBSERVER_PERMISSION) === true;
    } catch {
      allowed = false;
    }
    if (!allowed) return { ok: false, code: "permission-denied" };
    return { ok: true };
  }
  if (visible !== true) return { ok: false, code: "pack-not-visible" };
  return { ok: true };
}

function entryId(entry) {
  if (!entry || typeof entry !== "object") return null;
  let id;
  try {
    id = entry._id ?? entry.id;
  } catch {
    return null;
  }
  return typeof id === "string" && id.length > 0 ? id : null;
}

function fieldValue(obj, path) {
  let current = obj;
  for (const key of path.split(".")) {
    if (current == null || typeof current !== "object") return undefined;
    current = current[key];
  }
  return current;
}

function indexMissingFields(entries, fields) {
  if (!Array.isArray(fields) || fields.length === 0) return false;
  const objects = entries.filter(entry => entry && typeof entry === "object");
  if (objects.length === 0) return false;
  return fields.some(field => objects.every(entry => fieldValue(entry, field) === undefined));
}

async function loadPackEntries(info, indexFields, env) {
  const pack = info.pack;
  const fields = Array.isArray(indexFields) ? indexFields : [];
  let entries = null;
  let source = "index";

  if (typeof pack.getIndex === "function") {
    try {
      const index = await pack.getIndex(fields.length > 0 ? { fields: [...fields] } : {});
      entries = toArray(index);
      if (indexMissingFields(entries, fields)) {
        diagnostic(
          env,
          "index-missing-fields",
          `Compendium ${info.collection} index lacks requested fields (${fields.join(", ")}); falling back to getDocuments()`,
          { collection: info.collection, fields: [...fields] }
        );
        entries = null;
      }
    } catch (error) {
      diagnostic(
        env,
        "index-failed",
        `Compendium ${info.collection} getIndex() failed (${error?.message ?? error}); falling back to getDocuments()`,
        { collection: info.collection }
      );
      entries = null;
    }
  }

  if (entries === null) {
    if (typeof pack.getDocuments !== "function") return { entries: [], source: "document" };
    try {
      entries = toArray(await pack.getDocuments());
      source = "document";
    } catch (error) {
      diagnostic(
        env,
        "documents-failed",
        `Compendium ${info.collection} getDocuments() failed (${error?.message ?? error}); pack skipped`,
        { collection: info.collection }
      );
      return { entries: [], source: "document" };
    }
  }

  return { entries, source };
}

// Discovery only: structural list of usable local compendium packs, optionally
// filtered by document type. Returned in deterministic collection order. Does
// not check visibility/permissions (use search for accessible documents).
export function sw25LocalCompendia(options = {}) {
  const { documentName, env = {} } = options ?? {};
  const infos = [];
  for (const pack of resolvePackSource(env)) {
    const info = safePackInfo(pack);
    if (!info) continue;
    if (documentName && info.documentName !== documentName) continue;
    infos.push(info);
  }
  infos.sort((a, b) => compareStrings(a.collection, b.collection) || compareStrings(a.packageName, b.packageName));
  return infos.map(info => info.pack);
}

// Searches every accessible compatible local compendium pack and returns
// deterministic candidate descriptors:
//   { uuid, name, documentType, collection, label, packageName, entry, source, isPreferred }
// `accept(entry, pack)` filters by real document properties. `env` supports
// { packs, user, modules, diagnostics }; when `packs` is omitted game.packs is
// used. Never throws for malformed packs; failures are reported in diagnostics.
export async function sw25SearchLocalCompendia(options = {}) {
  const {
    documentName,
    indexFields = [],
    accept = () => true,
    env = {},
    preferredPackage = SW25_PREFERRED_LOCAL_COMPENDIUM_PACKAGE
  } = options ?? {};

  const rawPacks = resolvePackSource(env);
  if (rawPacks.length === 0) {
    diagnostic(
      env,
      "no-compendium-packs",
      "No local compendium packs are available (game.packs is empty or unavailable)",
      {}
    );
  }

  const preferred = typeof preferredPackage === "string" && preferredPackage.length > 0 ? preferredPackage : null;
  const infos = [];
  for (const pack of rawPacks) {
    const info = safePackInfo(pack);
    if (!info) continue;
    if (documentName && info.documentName !== documentName) continue;
    infos.push(info);
  }

  const results = [];
  const seen = new Set();

  for (const info of infos) {
    const moduleEntry = packageModuleEntry(env, info.packageName);
    if (moduleEntry !== undefined && moduleEntry !== null && moduleEntry.active !== true) {
      diagnostic(
        env,
        "package-inactive",
        `Compendium ${info.collection} belongs to inactive package "${info.packageName}"; skipped`,
        { collection: info.collection, packageName: info.packageName }
      );
      continue;
    }

    const access = checkPackAccess(info, env);
    if (!access.ok) {
      diagnostic(
        env,
        access.code,
        `Compendium ${info.collection} is not accessible (${access.code}); skipped`,
        { collection: info.collection, packageName: info.packageName }
      );
      continue;
    }

    const { entries, source } = await loadPackEntries(info, indexFields, env);
    for (const entry of entries) {
      const id = entryId(entry);
      if (!id) continue;
      let name;
      try {
        name = entry.name;
      } catch {
        name = null;
      }
      if (typeof name !== "string" || name.length === 0) continue;

      let accepted = false;
      try {
        accepted = accept(entry, info.pack) === true;
      } catch {
        accepted = false;
      }
      if (!accepted) continue;

      let uuid = null;
      try {
        uuid = info.pack.getUuid(id);
      } catch {
        uuid = null;
      }
      if (typeof uuid !== "string" || uuid.length === 0) continue;
      if (seen.has(uuid)) continue;
      seen.add(uuid);

      results.push({
        uuid,
        name,
        documentType: info.documentName ?? documentName ?? null,
        collection: info.collection,
        label: info.label,
        packageName: info.packageName,
        entry,
        source,
        isPreferred: preferred !== null && info.packageName === preferred
      });
    }
  }

  results.sort(
    (a, b) =>
      Number(!a.isPreferred) - Number(!b.isPreferred) ||
      compareStrings(a.packageName, b.packageName) ||
      compareStrings(a.collection, b.collection) ||
      compareStrings(a.name, b.name) ||
      compareStrings(a.uuid, b.uuid)
  );

  if (results.length === 0) {
    diagnostic(
      env,
      "no-matching-documents",
      `No compatible local compendium documents found for ${documentName ?? "any document type"}; install or import compatible content`,
      { documentName: documentName ?? null }
    );
  }

  return results;
}

// Convenience helper for NPC/monster Actor packs. Filters are supplied by the
// caller (e.g. real `type`, `system.level`, `system.monsterType` properties).
export async function sw25FindLocalActorCandidates(options = {}) {
  const {
    accept,
    env = {},
    preferredPackage,
    indexFields = SW25_ACTOR_SEARCH_INDEX_FIELDS
  } = options ?? {};
  return sw25SearchLocalCompendia({
    documentName: "Actor",
    indexFields,
    accept,
    env,
    preferredPackage
  });
}

// Resolves a candidate UUID to a live Foundry Document via env.fromUuid or the
// verified Foundry v14 global `foundry.utils.fromUuid`. Validates the requested
// document type. Returns null (and records a diagnostic) when unavailable.
export async function sw25ResolveLocalDocument(options = {}) {
  const { uuid, documentName, env = {} } = options ?? {};
  if (typeof uuid !== "string" || uuid.trim().length === 0) {
    diagnostic(env, "invalid-uuid", "Cannot resolve an empty or non-string document uuid", { uuid: uuid ?? null });
    return null;
  }

  const injected = typeof env?.fromUuid === "function" ? env.fromUuid : null;
  let globalResolver = null;
  if (!injected) {
    const utils = globalThis.foundry?.utils;
    if (typeof utils?.fromUuid === "function") globalResolver = utils.fromUuid;
  }
  if (!injected && !globalResolver) {
    diagnostic(env, "resolve-unavailable", `No fromUuid resolver is available to resolve ${uuid}`, { uuid });
    return null;
  }

  let doc;
  try {
    doc = injected ? await injected(uuid) : await globalResolver(uuid);
  } catch (error) {
    diagnostic(env, "resolve-failed", `fromUuid failed for ${uuid} (${error?.message ?? error})`, { uuid });
    return null;
  }
  if (!doc) {
    diagnostic(env, "not-found", `Document ${uuid} was not found in the world or local compendia`, { uuid });
    return null;
  }
  if (documentName && doc.documentName && doc.documentName !== documentName) {
    diagnostic(
      env,
      "document-type-mismatch",
      `Document ${uuid} is ${doc.documentName}, expected ${documentName}`,
      { uuid, documentName, actualDocumentName: doc.documentName }
    );
    return null;
  }
  return doc;
}
