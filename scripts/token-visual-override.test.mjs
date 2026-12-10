// Sword World 2.5 - token visual override (Pigeon Form) tests.
//
// 2026-11-30 implementation: a PURELY VISUAL swap of the character's active
// token image, driven by the sw25Effect lifecycle (reports/sw25-taka/2026-11-30-token-
// swap-feasibility-report.md):
//   - cast stamps `flags["sw25-taka"].tokenVisualOverride = { src, originalSrc }`
//     ONCE on the freshly created persistent component (changes stay []);
//   - `createActiveEffect` applies the override image to the active token;
//   - `deleteActiveEffect` restores the original texture (covers BOTH expiry
//     and manual early removal — every sw25Effect deletion is effect.delete());
//   - `canvasReady` / `createToken` re-apply while the effect is active,
//     WITHOUT touching the stored originalSrc;
//   - restore never overwrites a manual (GM) image change made meanwhile.
// Scope: only the active token of the character on the viewed canvas. No
// attribute/class/HP/MP/actor.img/prototypeToken writes; Pigeon Form keeps
// `mechanics: []` in the bindings.

import assert from "node:assert/strict";

// ── Global Foundry environment mock (before any module import) ─────────────

class MockRoll {
  constructor(formula) { this.formula = formula; this.dice = []; }
  async evaluate() { this._total = 0; this._diceTotal = 0; this.dice = [{ results: [] }]; return this; }
  get total() { return this._total; }
  get diceTotal() { return this._diceTotal; }
  async toMessage() {}
}
globalThis.Roll = MockRoll;
globalThis.ChatMessage = {
  getSpeaker: ({ actor } = {}) => ({ actor }),
  async create(data) { return { id: `msg-${Math.random()}`, ...data }; }
};
const spellCollection = new Map();
const actorsCollection = [];
globalThis.fromUuid = async uuid => spellCollection.get(uuid)
  ?? actorsCollection.find(a => a.uuid === uuid) ?? null;

// Hooks mock that CAPTURES the registered handlers so the test can fire them
// exactly like Foundry core does on document lifecycle events.
const hookHandlers = new Map();
globalThis.Hooks = {
  on(name, fn) {
    const list = hookHandlers.get(name) ?? [];
    list.push(fn);
    hookHandlers.set(name, list);
  },
  once() {}
};
const fireHook = async (name, ...args) => {
  for (const fn of hookHandlers.get(name) ?? []) await fn(...args);
};

const uiMessages = [];
globalThis.ui = {
  notifications: {
    warn(message) { uiMessages.push({ kind: "warn", message: String(message) }); },
    info() {},
    error(message) { uiMessages.push({ kind: "error", message: String(message) }); }
  }
};
globalThis.foundry = {
  applications: { api: { DialogV2: class MockDialogV2 { static async wait() { return null; } } } },
  data: { ActiveEffectTypeDataModel: class ActiveEffectTypeDataModelStub {} },
  utils: {
    escapeHTML: value => String(value ?? ""),
    randomID: () => `r${Math.random().toString(36).slice(2, 12)}`
  }
};
let combatState = null;
globalThis.game = {
  get user() { return { isGM: true, id: "gm-user", get targets() { return []; } }; },
  actors: actorsCollection,
  items: { get: uuid => spellCollection.get(uuid) ?? null },
  users: { get activeGM() { return { id: "gm-user" }; } },
  socket: { async emit() {}, on() {} },
  get combat() { return combatState; },
  combats: { get: () => null }
};

// Canvas mock: only the viewed scene's tokens exist here (per scope).
globalThis.canvas = { ready: true, tokens: { placeables: [] } };

// ── Fixtures ───────────────────────────────────────────────────────────────

const PIGEON_SRC = "systems/sw25-taka/assets/tokens/pigeon.png";
const PORTRAIT_SRC = "systems/sw25-taka/assets/portraits/caster.png";

class MockEffect {
  constructor(data, parent) {
    Object.assign(this, data);
    this.system = data.system ?? {};
    this.flags = data.flags ?? {};
    this.parent = parent;
  }
  async delete() {
    // Foundry core fires deleteActiveEffect on every client before removal.
    await fireHook("deleteActiveEffect", this, {}, "gm-user");
    if (this.parent) this.parent.effects = this.parent.effects.filter(e => e !== this);
    return this;
  }
}

function applyFlattened(target, changes) {
  for (const [key, value] of Object.entries(changes)) {
    const path = key.split(".");
    let node = target;
    for (const part of path.slice(0, -1)) node = node[part] ?? (node[part] = {});
    node[path.at(-1)] = value;
  }
}

class MockActor {
  constructor(id, name, system = {}) {
    this.id = id;
    this.uuid = `Actor.${id}`;
    this.name = name;
    this.type = system.type ?? "character";
    this.isOwner = true;
    this.effects = [];
    this.flags = {};
    this.system = system;
    this.prototypeToken = { actorLink: true, texture: { src: PORTRAIT_SRC } };
  }
  getFlag(scope, key) { return this.flags[`${scope}:${key}`]; }
  async setFlag(scope, key, value) { this.flags[`${scope}:${key}`] = value; return this; }
  async unsetFlag(scope, key) { delete this.flags[`${scope}:${key}`]; return this; }
  async createEmbeddedDocuments(type, dataArray) {
    const created = [];
    for (const data of dataArray) {
      const effect = new MockEffect({ ...data, id: `ef-${created.length}-${this.id}` }, this);
      this.effects.push(effect);
      created.push(effect);
      // Foundry core fires createActiveEffect on every client after creation.
      await fireHook("createActiveEffect", effect, {}, "gm-user");
    }
    return created;
  }
  async deleteEmbeddedDocuments(type, ids) {
    const removed = this.effects.filter(e => ids.includes(e.id));
    for (const effect of removed) await effect.delete();
    this.effects = this.effects.filter(e => !removed.includes(e));
    return removed;
  }
  async update(changes) { applyFlattened(this, changes); return this; }
}

class MockToken {
  constructor(actor, src) {
    this.actor = actor;
    // Foundry v14 (verified live 2026-12-01):
    //   - the placeable Token object has NO update(): writes go through the
    //     TokenDocument ("token.update is not a function");
    //   - after document.update({ "texture.src": ... }) the PREPARED
    //     `document.texture` model stays stale; only `document._source`
    //     reflects the new image until the document is re-initialized.
    // The mock mirrors both behaviors so the override comparisons are
    // exercised against the persisted source, exactly like production.
    this.updateCalls = [];
    const updateCalls = this.updateCalls;
    const sourceTexture = { src };
    this.document = {
      actorId: actor.id,
      actorLink: true,
      texture: { src },       // prepared model: deliberately never refreshed
      _source: { texture: sourceTexture },
      async update(changes) {
        updateCalls.push(changes);
        if (changes["texture.src"] !== undefined) sourceTexture.src = changes["texture.src"];
        return this;
      }
    };
  }
}

/** The texture the token PERSISTS (v14: prepared `texture` can be stale). */
const tokenSrc = token => token.document._source.texture.src;

const SPELL = (id, name, system) => {
  const spell = { type: "spell", id, name, system: { className: "Sorcerer", ...system } };
  spell.uuid = `Actor.caster.Item.${id}`;
  spellCollection.set(spell.uuid, spell);
  return spell;
};

const caster = new MockActor("caster", "Caster", { type: "character", mp: { value: 20, max: 20 } });
actorsCollection.push(caster);
const token = new MockToken(caster, PORTRAIT_SRC);
canvas.tokens.placeables.push(token);

import {
  initializeTokenVisualOverride,
  getTokenVisualOverrideFlag,
  tokenVisualOverrideFor,
  tokenVisualOverrideFlagsFor,
  reapplyTokenVisualOverridesOnCanvas,
  TOKEN_VISUAL_OVERRIDE_SCOPE,
  TOKEN_VISUAL_OVERRIDE_KEY
} from "../module/effects/token-visual-override.mjs";
import {
  createCastEffects,
  hasCastPersistentComponent,
  spellEffectChangesFor
} from "../module/rules/spell-cast.mjs";
import { bindingsForSpell } from "../module/rules/spell-mechanics-catalog.mjs";

let count = 0;
const record = label => { count += 1; console.log(`ok ${count} - ${label}`); };

// Register the production hooks (captured by the Hooks mock).
initializeTokenVisualOverride();
assert.ok((hookHandlers.get("createActiveEffect") ?? []).length > 0, "createActiveEffect hook registered");
assert.ok((hookHandlers.get("deleteActiveEffect") ?? []).length > 0, "deleteActiveEffect hook registered");
assert.ok((hookHandlers.get("canvasReady") ?? []).length > 0, "canvasReady hook registered");
assert.ok((hookHandlers.get("createToken") ?? []).length > 0, "createToken hook registered");

// ── 1. Registry lookups + no mechanic association ──────────────────────────

assert.equal(tokenVisualOverrideFor("Pigeon Form"), PIGEON_SRC);
assert.equal(tokenVisualOverrideFor("⏩Pigeon Form"), PIGEON_SRC, "canonical key: marker prefix stripped");
assert.equal(tokenVisualOverrideFor("Hard Lock"), null, "unregistered spells have no override");
assert.deepEqual(spellEffectChangesFor("Pigeon Form"), [], "the anchor is duration-only: no mechanical changes");
{
  // Phase 2 ruling (ledger): the 2026-11-29 decision stands — Pigeon Form's
  // ONLY system artifact is the duration-only reminder marker with NO
  // attribute changes and no automation. Phase 2 moved that marker's storage
  // from the (now-empty) SPELL_EFFECT_CHANGES registry to the spell's M04
  // binding carrying `changes: []` — same marker, same behavior.
  const m04 = (bindingsForSpell("Pigeon Form")?.mechanics ?? []).filter(m => m.id === "M04");
  assert.equal(m04.length, 1, "Pigeon Form carries exactly one M04 binding (the duration-only anchor)");
  assert.equal(m04[0].reviewState, "rule-validated", "the anchor binding is the reviewed transition");
  assert.deepEqual(m04[0].params.changes, [], "the anchor binding carries NO attribute changes (visual only)");
}
record("registry lookup (canonical keys) + Pigeon Form keeps its duration-only changes: [] anchor (now binding-stored)");

// ── 2. Cast: component created with the flag, image applied on create ──────

const pigeonForm = SPELL("pigeon-form", "Pigeon Form", { duration: "3 Hours" });
assert.equal(hasCastPersistentComponent(pigeonForm), true,
  "the duration-only registry entry gates the persistent route for Pigeon Form (3 Hours)");

await createCastEffects({
  spell: pigeonForm, caster,
  targetResults: [{ target: caster, resisted: false }],
  successValue: 12,
  successValueSource: "check"
});
assert.equal(caster.effects.length, 1, "the persistent component is created");
const effect = caster.effects[0];
assert.equal(effect.type, "sw25Effect");
assert.deepEqual(effect.system.changes, [], "duration-only anchor: no attribute is modified");
assert.equal(effect.system.durationScale, "hours", "3 Hours maps to the hours scale (no combat anchor needed)");

const flag = getTokenVisualOverrideFlag(effect);
assert.ok(flag, "the effect carries the token override flag");
assert.equal(flag.src, PIGEON_SRC);
assert.equal(flag.originalSrc, PORTRAIT_SRC, "the ORIGINAL texture is captured once, at cast time");
assert.equal(effect.flags[TOKEN_VISUAL_OVERRIDE_SCOPE][TOKEN_VISUAL_OVERRIDE_KEY].originalSrc, PORTRAIT_SRC,
  "the flag is persisted on the document flags");

// createActiveEffect fired during creation (mock core) → the active token shows the pigeon.
assert.equal(tokenSrc(token), PIGEON_SRC, "apply on create: active token image = pigeon");
assert.equal(token.document.texture.src, PORTRAIT_SRC,
  "v14 leaves the prepared texture model stale after the update; the override reads _source");
assert.ok(token.updateCalls.some(c => c["texture.src"] === PIGEON_SRC), "the write went through the TokenDocument (texture.src)");
assert.equal(caster.prototypeToken.texture.src, PORTRAIT_SRC, "prototypeToken untouched");
assert.equal(caster.system.mp.value, 20, "no resource/attribute data was touched");
record("cast creates the flagged component and applies the pigeon image to the active token (visual only)");

// ── 3. Re-apply while the effect is active (override lost, e.g. scene change) ─

const flagSnapshot = JSON.parse(JSON.stringify(effect.flags));
token.document._source.texture.src = PORTRAIT_SRC; // simulate the lost override (persisted)
await fireHook("canvasReady");
assert.equal(tokenSrc(token), PIGEON_SRC, "canvasReady re-applies the override while the effect is active");
assert.deepEqual(effect.flags, flagSnapshot, "re-application never modifies the stored flag (originalSrc preserved)");
assert.equal(getTokenVisualOverrideFlag(effect).originalSrc, PORTRAIT_SRC);

// repeated re-applies keep conserving the original texture
token.document._source.texture.src = PORTRAIT_SRC;
await fireHook("canvasReady");
await reapplyTokenVisualOverridesOnCanvas();
assert.equal(tokenSrc(token), PIGEON_SRC);
assert.deepEqual(effect.flags, flagSnapshot, "original texture still conserved after repeated re-applications");
record("re-apply on canvasReady restores the pigeon image and conserves the stored original texture");

// ── 4. Re-apply on createToken (token re-created on a scene change) ────────

const token2 = new MockToken(caster, PORTRAIT_SRC); // fresh token from prototypeToken
canvas.tokens.placeables.push(token2);
await fireHook("createToken", token2);
assert.equal(tokenSrc(token2), PIGEON_SRC, "createToken re-applies the override to the new token");
assert.deepEqual(effect.flags, flagSnapshot, "createToken re-application also leaves the flag untouched");
canvas.tokens.placeables.splice(canvas.tokens.placeables.indexOf(token2), 1); // back to the single active token
record("re-apply on createToken covers a re-created token without touching originalSrc");

// ── 5. Restore on effect deletion (expiry AND manual early removal) ────────

// 5a. expiry path: the duration engine removes the effect through
// removeSw25Effect → effect.delete() → deleteActiveEffect hook. The restore
// compares against the PERSISTED source, so the stale prepared model must not
// prevent it (the exact v14 behavior verified live).
await effect.delete();
assert.equal(caster.effects.length, 0, "effect removed");
assert.equal(tokenSrc(token), PORTRAIT_SRC, "expiry restores the original token image");

// 5b. manual early removal: same lifecycle hook (every sw25Effect deletion is effect.delete()).
await createCastEffects({
  spell: pigeonForm, caster,
  targetResults: [{ target: caster, resisted: false }],
  successValue: 10,
  successValueSource: "check"
});
const effect2 = caster.effects[0];
assert.equal(tokenSrc(token), PIGEON_SRC, "second cast re-applies the pigeon image");
await effect2.delete(); // manual early removal before the 3 hours elapsed
assert.equal(tokenSrc(token), PORTRAIT_SRC, "manual early removal also restores the original image");
record("deleteActiveEffect restores the original image on expiry and on manual early removal");

// ── 6. A manual (GM) image change during the transformation is never clobbered ──

await createCastEffects({
  spell: pigeonForm, caster,
  targetResults: [{ target: caster, resisted: false }],
  successValue: 9,
  successValueSource: "check"
});
const effect3 = caster.effects[0];
assert.equal(tokenSrc(token), PIGEON_SRC);
const gmCustom = "systems/sw25-taka/assets/maps/combat-a-map.webp";
token.document._source.texture.src = gmCustom; // GM changes the image by hand mid-transformation
await effect3.delete();
assert.equal(tokenSrc(token), gmCustom,
  "restore is skipped when the token no longer shows the override image (GM change preserved)");
record("a manual GM image change during the transformation is not overwritten on restore");

// ── 7. A registered spell WITHOUT a token override gets no flag ───────────

token.document._source.texture.src = PORTRAIT_SRC;
const abyss = SPELL("abyss-corridor", "Abyss Corridor", { duration: "10 minutes (60 rounds)" });
await createCastEffects({
  spell: abyss, caster,
  targetResults: [{ target: caster, resisted: false }],
  successValue: 12
});
const abyssEffect = caster.effects.find(e => e !== effect3);
assert.ok(abyssEffect, "Abyss Corridor component created");
assert.equal(getTokenVisualOverrideFlag(abyssEffect), null, "no token override flag on non-visual spells");
assert.equal(tokenSrc(token), PORTRAIT_SRC, "token image untouched by Abyss Corridor");
await abyssEffect.delete();
record("spells without a registered override carry no flag and never touch the token");

console.log(`\n${count} checks passed — token visual override (Pigeon Form)`);
