// Sword World 2.5 - GM Effects configurator tests (no DOM or Foundry server).
//
// Exercises the real form adapter, configured-effect renderer/application
// payload, controlled-Actor resolution and EffectService write path. The only
// Foundry UI surface stubbed is the ApplicationV2 base needed to import the
// application and probe its GM gates without rendering a window.

import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

class ApplicationV2Stub {
  _canRender() { return true; }
}

const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
})[character]);

globalThis.foundry = {
  utils: {
    deepClone: value => structuredClone(value),
    randomID: () => "configurator-generated-id",
    escapeHTML
  },
  applications: {
    api: {
      ApplicationV2: ApplicationV2Stub,
      HandlebarsApplicationMixin: Base => class HandlebarsApplication extends Base {}
    }
  }
};

const notifications = [];
globalThis.ui = {
  notifications: {
    info: message => notifications.push({ type: "info", message }),
    warn: message => notifications.push({ type: "warn", message }),
    error: message => notifications.push({ type: "error", message })
  }
};
globalThis.game = { user: { isGM: true } };

const {
  buildSw25DamageVulnerabilityConfiguration,
  buildSw25GenericEffectConfiguration,
  resolveSw25ControlledActor,
  sw25CollectModifierRows,
  sw25GenericConcealmentStateOptions,
  sw25GenericModifierTargetOptions,
  SW25_DAMAGE_VULNERABILITY_DEFAULTS,
  SW25_GENERIC_EFFECT_DEFAULTS
} = await import("../module/effects/effect-configurator.mjs");
const { SW25_CONCEALMENT_STATES } = await import("../module/effects/concealment.mjs");
const {
  applySw25ConfiguredEffect,
  buildSw25ConfiguredEffect,
  configuredEffectApplication,
  readSw25ConfiguredEffectDragData,
  renderSw25ConfiguredEffectEntry,
  SW25_CONFIGURED_EFFECT_ATTRIBUTE
} = await import("../module/effects/configured-effect.mjs");
const { EffectsApp } = await import("../module/ui/effects.mjs");
const { Sw25EffectInspector } = await import("../module/apps/effect-inspector.mjs");

const values = (overrides = {}) => ({
  id: "editing-session-id",
  ...SW25_DAMAGE_VULNERABILITY_DEFAULTS,
  ...overrides
});

console.log("=== Effects configurator: form adaptation and validation ===");

{
  const built = buildSw25DamageVulnerabilityConfiguration(values({
    name: "  Fire Vulnerability  ",
    description: "  Additional fire damage.  ",
    additionalDamage: "+3",
    category: "magical",
    element: "Fire",
    source: " Actor.source.Item.firebolt "
  }));
  assert.equal(built.ok, true, JSON.stringify(built));
  assert.equal(built.configured.id, "editing-session-id");
  assert.equal(built.configured.name, "Fire Vulnerability");
  assert.equal(built.configured.description, "Additional fire damage.");
  assert.equal(built.configured.origin, null, "manual entries have no borrowed origin");
  assert.deepEqual(built.configured.rules, [{
    key: "damageVulnerability",
    label: "Damage Vulnerability",
    value: 3,
    category: "magical",
    element: "fire",
    source: "Actor.source.Item.firebolt"
  }]);

  const negative = buildSw25DamageVulnerabilityConfiguration(values({ additionalDamage: "-4" }));
  assert.equal(negative.ok, true);
  assert.equal(negative.configured.rules[0].value, -4);
  const padded = buildSw25DamageVulnerabilityConfiguration(values({ additionalDamage: " 5 " }));
  assert.equal(padded.ok, true);
  assert.equal(padded.configured.rules[0].value, 5);

  // Malformed values are passed to the existing validator, not guessed or
  // numerically coerced into a different valid configuration.
  for (const additionalDamage of ["", " ", "2.5", "1e2", "two", "2x"]) {
    const rejected = buildSw25DamageVulnerabilityConfiguration(values({ additionalDamage }));
    assert.equal(rejected.ok, false, `should reject ${JSON.stringify(additionalDamage)}`);
    assert.equal(rejected.code, "invalid-rule");
    assert.match(rejected.error, /must be an integer/);
  }

  const blankName = buildSw25DamageVulnerabilityConfiguration(values({ name: "   " }));
  assert.equal(blankName.ok, false);
  assert.match(blankName.error, /non-blank name/);
  const badCategory = buildSw25DamageVulnerabilityConfiguration(values({ category: "other" }));
  assert.equal(badCategory.ok, false);
  assert.match(badCategory.error, /category/);
  const badElement = buildSw25DamageVulnerabilityConfiguration(values({ element: "Varies" }));
  assert.equal(badElement.ok, false);
  assert.equal(badElement.code, "unknown-element");

  for (const source of ["", undefined, null]) {
    const anySource = buildSw25DamageVulnerabilityConfiguration(values({ source }));
    assert.equal(anySource.ok, true);
    assert.equal(anySource.configured.rules[0].source, null);
  }
  const whitespaceSource = buildSw25DamageVulnerabilityConfiguration(values({ source: "   " }));
  assert.equal(whitespaceSource.ok, false, "whitespace is not silently converted to Any Source");
  assert.match(whitespaceSource.error, /source/);

  // The caller-owned editing-session id survives parameter changes.
  const changed = buildSw25DamageVulnerabilityConfiguration(values({ additionalDamage: "-7", element: "water-ice" }));
  assert.equal(changed.ok, true);
  assert.equal(changed.configured.id, built.configured.id);
}

console.log("=== Effects configurator: preview HTML and application payload ===");

const configured = buildSw25DamageVulnerabilityConfiguration(values({
  name: "Fire Vulnerability",
  description: "Takes additional damage from fire.",
  additionalDamage: "+3",
  category: "magical",
  element: "fire",
  source: "Actor.source.Item.firebolt"
})).configured;

{
  const html = renderSw25ConfiguredEffectEntry(configured);
  assert.match(html, /draggable="true"/);
  assert.ok(html.includes(SW25_CONFIGURED_EFFECT_ATTRIBUTE));
  assert.ok(html.includes("Fire Vulnerability"));
  assert.ok(html.includes("Magical"));
  assert.ok(html.includes("Fire"));
  assert.ok(html.includes("+3"));
  assert.ok(html.includes("Takes additional damage from fire."));

  const payload = configuredEffectApplication(configured);
  assert.equal(payload.origin, null);
  assert.equal(payload.family, configured.name);
  assert.deepEqual(payload.rules, configured.rules);
  assert.equal(payload.flags["sw25-taka"].configuredEffectId, "editing-session-id");
  assert.equal(payload.flags["sw25-taka"].configuredEffectDescription, configured.description);
}

console.log("=== Generic Effect: temporary-grant validation and payload round-trip ===");
{
  const grant = { grantId: "weapon-proficiency-a", choice: "Swords" };
  const built = buildSw25GenericEffectConfiguration({
    ...SW25_GENERIC_EFFECT_DEFAULTS,
    name: "Configured grant",
    temporaryGrants: [grant]
  });
  assert.equal(built.ok, true, JSON.stringify(built));
  assert.deepEqual(built.configured.temporaryGrants, [grant],
    "valid wildcard grants survive the Generic Effect form adapter");
  assert.deepEqual(
    configuredEffectApplication(built.configured).temporaryGrants,
    [grant],
    "the application payload carries authored temporary grants"
  );
  assert.deepEqual(
    (await import("../module/effects/configured-effect.mjs")).normalizeSw25ConfiguredEffect(
      structuredClone(built.configured)
    ).temporaryGrants,
    [grant],
    "configured effect normalization round-trips the grant declaration"
  );

  const plain = buildSw25GenericEffectConfiguration({
    ...SW25_GENERIC_EFFECT_DEFAULTS,
    name: "No grants"
  });
  assert.equal(plain.ok, true);
  assert.equal("temporaryGrants" in plain.configured, false,
    "the no-grant payload keeps its legacy shape");
  assert.equal("temporaryGrants" in configuredEffectApplication(plain.configured), false);

  for (const [temporaryGrants, message] of [
    [[{ grantId: "not-in-registry" }], /unknown temporary grant/i],
    [[{ grantId: "weapon-proficiency-a" }], /requires a specialization choice/i],
    [[{ grantId: "weapon-proficiency-a", choice: "Not a weapon" }], /not a valid choice/i]
  ]) {
    const rejected = buildSw25GenericEffectConfiguration({
      ...SW25_GENERIC_EFFECT_DEFAULTS,
      name: "Invalid grant",
      temporaryGrants
    });
    assert.equal(rejected.ok, false, JSON.stringify(temporaryGrants));
    assert.equal(rejected.code, "invalid-configured-effect");
    assert.match(rejected.error, message);
  }
}

console.log("=== Effects configurator: applied condition editor (Phase 1) ===");

{
  const generic = (overrides = {}) => buildSw25GenericEffectConfiguration({
    ...SW25_GENERIC_EFFECT_DEFAULTS,
    name: "Deafness",
    ...overrides
  });

  const configured = generic({ conditionId: " Asleep " });
  assert.equal(configured.ok, true, JSON.stringify(configured));
  assert.equal(configured.configured.condition, "asleep");
  assert.equal(
    configuredEffectApplication(configured.configured).condition,
    "asleep",
    "the configured condition travels in the EffectService payload"
  );
  assert.match(
    renderSw25ConfiguredEffectEntry(configured.configured),
    /Condition: Asleep/,
    "the copied entry describes the applied condition"
  );

  const withoutCondition = generic();
  assert.equal(withoutCondition.ok, true);
  assert.equal(withoutCondition.configured.condition, null);
  assert.equal(configuredEffectApplication(withoutCondition.configured).condition, null);

  const unknown = generic({ conditionId: "petrified" });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, "unknown-condition");

  // One configured effect carries ONE condition. A multi-condition spell is
  // configured as one entry per condition, so the old "Also applied"
  // multi-select must be gone for good.
  const template = await readFile(new URL("../templates/apps/effects.hbs", import.meta.url), "utf8");
  assert.match(template, /name="genericConditionId"/);
  assert.doesNotMatch(template, /genericConditionAlso/);
}

console.log("=== Effects configurator: exactly one controlled Actor ===");

{
  const actor = { uuid: "Actor.one", name: "One" };
  const other = { uuid: "Actor.two", name: "Two" };
  assert.equal(resolveSw25ControlledActor(null).code, "no-selection");
  assert.equal(resolveSw25ControlledActor([]).code, "no-selection");
  assert.equal(resolveSw25ControlledActor([{}, { actor: null }]).code, "no-selection");
  assert.deepEqual(resolveSw25ControlledActor([{ actor }]), { ok: true, actor });
  assert.deepEqual(
    resolveSw25ControlledActor([{ actor }, { actor }]),
    { ok: true, actor },
    "two tokens for the same Actor are one Actor selection"
  );
  assert.equal(resolveSw25ControlledActor([{ actor }, { actor: other }]).code, "ambiguous-selection");
}

// Unlinked controlled token: the synthetic view resolves to the base Actor.
{
  const savedActors = globalThis.game?.actors;
  const base = { id: "unlinked-cfg", uuid: "Actor.unlinked-cfg", name: "Unlinked Cfg" };
  globalThis.game = { ...globalThis.game, actors: [base] };
  const synthetic = {
    id: "unlinked-cfg", uuid: "Scene.s.Token.t.Actor.unlinked-cfg", isToken: true,
    token: { id: "t", actorId: "unlinked-cfg", actorLink: false }
  };
  assert.deepEqual(
    resolveSw25ControlledActor([{ actor: synthetic }]),
    { ok: true, actor: base },
    "an unlinked controlled token selects its base Actor (Actor.<id>)"
  );
  globalThis.game = { ...globalThis.game, actors: savedActors };
}

console.log("=== Effects configurator: direct application through EffectService ===");

{
  const created = [];
  const actor = {
    id: "target",
    uuid: "Actor.target",
    name: "Target",
    effects: [],
    async createEmbeddedDocuments(type, documents) {
      assert.equal(type, "ActiveEffect");
      created.push(...documents);
      return documents.map((document, index) => ({
        ...document,
        id: `created-${index}`,
        uuid: `Actor.target.ActiveEffect.created-${index}`
      }));
    }
  };

  const result = await applySw25ConfiguredEffect(actor, configured, { notify: false });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(created.length, 1);
  assert.equal(Object.hasOwn(created[0], "origin"), false, "null origin stays absent in native creation data");
  assert.equal(created[0].system.rules[0].source, "Actor.source.Item.firebolt");
  assert.equal(created[0].system.rules[0].value, 3);
  assert.equal(created[0].flags["sw25-taka"].configuredEffectId, configured.id);
  assert.equal(created[0].name, "Fire Vulnerability");
  assert.equal(created[0].system.isMagical, false, "configured effects persist a boolean default");
}

console.log("=== Effects configurator: existing inspector removal workflow ===");

{
  let confirmations = 0;
  let confirmRemoval = false;
  foundry.applications.api.DialogV2 = {
    confirm: async () => {
      confirmations++;
      return confirmRemoval;
    }
  };

  const actor = { name: "Inspector Target", effects: [] };
  const effect = {
    id: "inspect-me",
    name: "Fire Vulnerability",
    type: "sw25Effect",
    parent: actor,
    deleteCalls: 0,
    async delete() {
      this.deleteCalls++;
      actor.effects = actor.effects.filter(candidate => candidate !== this);
    }
  };
  actor.effects.push(effect);
  const inspector = Object.create(Sw25EffectInspector.prototype);
  inspector._effect = effect;
  inspector.closeCalls = 0;
  inspector.close = async () => { inspector.closeCalls++; };

  const cancelled = await inspector._removeEffect();
  assert.equal(cancelled.code, "cancelled");
  assert.equal(effect.deleteCalls, 0);
  assert.equal(inspector.closeCalls, 0);

  confirmRemoval = true;
  const removed = await inspector._removeEffect();
  assert.equal(removed.ok, true, JSON.stringify(removed));
  assert.equal(removed.code, "removed");
  assert.equal(effect.deleteCalls, 1, "EffectService performs the sole authorized deletion");
  assert.equal(actor.effects.length, 0);
  assert.equal(inspector.closeCalls, 1);
  assert.equal(confirmations, 2);
}

console.log("=== Effects configurator: registration and GM gates ===");

{
  game.user.isGM = false;
  assert.equal(EffectsApp.prototype._canRender.call({}, {}), false);
  assert.equal(notifications.at(-1).type, "warn");

  const statuses = [];
  const denied = await EffectsApp.prototype._applyToSelectedActor.call({
    _setActionStatus: (message, state) => statuses.push({ message, state })
  });
  assert.equal(denied.code, "not-gm");
  assert.equal(statuses.at(-1).state, "error");

  game.user.isGM = true;
  assert.equal(EffectsApp.prototype._canRender.call({}, {}), true, "GM render delegates to ApplicationV2");

  const [entryPoint, inspector, inspectorTemplate] = await Promise.all([
    readFile(new URL("../sw25.mjs", import.meta.url), "utf8"),
    readFile(new URL("../module/apps/effect-inspector.mjs", import.meta.url), "utf8"),
    readFile(new URL("../templates/apps/effect-inspector.hbs", import.meta.url), "utf8")
  ]);
  const menu = entryPoint.match(/game\.settings\.registerMenu\("sw25-taka", "effects", \{([\s\S]*?)\n  \}\);/);
  assert.ok(menu, "independent Effects settings menu is registered");
  assert.match(menu[1], /type: EffectsApp/);
  assert.match(menu[1], /restricted: true/);
  assert.ok(entryPoint.includes('registerMenu("sw25-taka", "gameRules"'), "Rules menu remains independent");

  assert.match(inspector, /removeSw25Effect\(this\._effect\?\.parent, this\._effect\?\.id/);
  assert.doesNotMatch(inspector, /createEmbeddedDocuments|\.delete\s*\(/, "inspector never writes ActiveEffects directly");
  // 2026-12-21 redesign: anomalies never render as window banners — the
  // application reports review findings through the console (the GM is not a
  // Foundry technician; the Effects tab keeps the repair-flow notice).
  assert.match(inspector, /needsReview/, "the application detects review findings");
  assert.match(inspector, /console\.warn\(/, "review findings surface through the console, not the window");
  assert.match(inspector, /reviewDetails/, "the warn carries the stored findings");
  assert.match(inspectorTemplate, /\{\{#if canRemove\}\}/);
  assert.match(inspectorTemplate, /data-inspector-remove/);

  // Game-info-only view (2026-12-21 redesign): the inspector renders the
  // canonical name + state pill, summary, condition, duration and actions —
  // and NOTHING internal. Internal data stays in the document (console-
  // inspectable); maintenance surfaces through console.warn, never here.
  for (const banned of ["Canonical Name", "Provenance", "Priority", "Origin (document)",
    "Caster", "Transfer", "Phase", "needs review", "visible only to the GM"]) {
    assert.ok(!inspectorTemplate.includes(banned), `the template never shows ${banned}`);
  }
  for (const kept of ["data-inspector-name", "data-inspector-state", "changesSummary",
    "durationLabel", "anchorLabel", "data-inspector-duration-save",
    "data-inspector-remove", "data-inspector-close"]) {
    assert.ok(inspectorTemplate.includes(kept), `the template keeps ${kept}`);
  }
  // No separate "Remaining" row: durationLabel already embeds the natural
  // counter for every scale that has one (rounds: "Remaining 3 of 3 rounds";
  // time scales: "Remaining 1 hour and 30 minutes") — the row only ever
  // duplicated game information.
  assert.ok(inspectorTemplate.includes("{{effect.canonicalName}}"), "the header shows the canonical name");

  // E3-R/D2: Handlebars only understands helpers and subexpressions, never
  // JavaScript operators. The inspector previously used `!==` inside
  // `{{#if}}`, which is a hard parse error at render time. Guard every
  // template against that class of construct so it cannot regress.
  const templateRoot = fileURLToPath(new URL("../templates", import.meta.url));
  const templateFiles = (await readdir(templateRoot, { recursive: true }))
    .filter(name => name.endsWith(".hbs"));
  for (const relative of templateFiles) {
    const path = join(templateRoot, relative);
    const source = await readFile(path, "utf8");
    for (const match of source.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
      assert.doesNotMatch(
        match[1],
        /!==|===|!=|==|&&|\|\|/,
        `JavaScript operators are not valid in Handlebars expressions: ${path}`
      );
    }
  }
  // The anchor's game phrase (`anchorLabel`) renders in the duration line;
  // the technical regime/edge/ID fields and the availability precomputed
  // boolean left the UI with the 2026-12-21 redesign (banned list above).
}

console.log("=== Effects configurator: generic effect wiring ===");

{
  // The application must route the selected type to the matching adapter and
  // keep both type sections in the template; the generic path may not depend
  // on Damage Vulnerability fields.
  const [application, template] = await Promise.all([
    readFile(new URL("../module/ui/effects.mjs", import.meta.url), "utf8"),
    readFile(new URL("../templates/apps/effects.hbs", import.meta.url), "utf8")
  ]);
  assert.match(application, /buildSw25GenericEffectConfiguration/);
  assert.match(application, /buildSw25DamageVulnerabilityConfiguration/);
  assert.match(application, /data-effect-section/);
  assert.ok(application.includes('{ id: "generic", label: "Generic Effect" }'));
  assert.ok(application.includes('{ id: "damageVulnerability", label: "Damage Vulnerability" }'));

  assert.match(template, /data-effect-configurator-form/);
  assert.match(template, /data-effect-section="generic"/);
  assert.match(template, /data-effect-section="damageVulnerability"/);
  assert.match(template, /name="genericName"/);
  assert.match(template, /name="genericDescription"/);
  assert.match(template, /name="genericMagical"/);
  assert.doesNotMatch(template, /Unspecified|unspecified/, "the configurator offers only Magical and Non-magical");
  assert.match(template, /name="genericSuccessValue"/);
  assert.match(template, /name="genericEffectType"/);
  assert.match(template, /name="genericDurationScale"/);
  assert.match(template, /name="genericDurationValue"/);
  assert.match(template, /data-generic-rounds/);
  assert.match(application, /genericRounds: this\._genericState\.durationScale === "rounds"/);
  assert.match(application, /field\.hidden = this\._genericState\.durationScale !== "rounds"/);
  assert.match(template, /name="effectType"/);
  assert.match(template, /data-effect-preview/);
  assert.match(template, /data-effect-html/);
  assert.match(template, /Instant and Instant\/X immediate resolution is action-specific and is not offered here/);

  const sections = [
    { dataset: { effectSection: "generic" }, hidden: true },
    { dataset: { effectSection: "damageVulnerability" }, hidden: false }
  ];
  const rounds = [{ hidden: true }];
  const root = {
    querySelectorAll(selector) {
      if (selector === "[data-effect-section]") return sections;
      if (selector === "[data-generic-rounds]") return rounds;
      return [];
    }
  };
  const state = { element: root, _effectType: "generic", _genericState: { durationScale: "rounds" } };
  EffectsApp.prototype._syncEffectTypeSections.call(state);
  assert.deepEqual(sections.map(section => section.hidden), [false, true]);
  assert.equal(rounds[0].hidden, false);
  state._genericState.durationScale = "minutes";
  EffectsApp.prototype._syncEffectTypeSections.call(state);
  assert.equal(rounds[0].hidden, true, "the numeric counter is visible only for counted rounds");
}

// ── T5 (Phase 4): the Trigger block. The configurator produces the SAME
// system.trigger shape the service writes; invalid vocabulary is rejected,
// never coerced (Phase 12 rule, ledger ruling 8). ────────────────────────────

console.log("=== Effects configurator: Trigger editor (Phase 4, M14/M15) ===");

const genericValues = (overrides = {}) => ({
  id: "editing-session-id",
  ...SW25_GENERIC_EFFECT_DEFAULTS,
  ...overrides
});

{
  // A configured reactive-defense trigger (†Sacred Shield shape, CR I p. 234):
  // the form's raw values adapt to the canonical nine-key payload.
  const built = buildSw25GenericEffectConfiguration(genericValues({
    name: "Sacred Shield (manual)",
    magical: "magical",
    triggerEvent: "damageTaken",
    triggerKind: "reduce",
    triggerAmount: "3",
    triggerDamageTypes: "physical",
    triggerSourceTypes: "barbarous, undead"
  }));
  assert.equal(built.ok, true, JSON.stringify(built));
  assert.deepEqual(built.configured.trigger, {
    event: "damageTaken", kind: "reduce", amount: 3,
    damageTypes: ["physical"], sourceTypes: ["barbarous", "undead"],
    uses: null, skipIfNoActions: null, castingClassId: null
  }, "the same canonical shape the service persists");
}

{
  // A configured timed trigger (Raging Earth shape, CR I p. 227); an empty
  // event produces NO trigger at all.
  const timed = buildSw25GenericEffectConfiguration(genericValues({
    name: "Raging Earth (manual)",
    triggerEvent: "turnEnd",
    triggerKind: "heal",
    triggerAmount: "3"
  }));
  assert.equal(timed.ok, true, JSON.stringify(timed));
  assert.deepEqual(timed.configured.trigger, {
    event: "turnEnd", kind: "heal", amount: 3,
    damageTypes: null, sourceTypes: null,
    uses: null, skipIfNoActions: null, castingClassId: null
  });

  const plain = buildSw25GenericEffectConfiguration(genericValues({ name: "Plain marker" }));
  assert.equal(plain.ok, true);
  assert.equal(plain.configured.trigger ?? null, null, "no trigger fields: no trigger payload");
}

{
  // A rolled timed damage trigger (Blade Barrier shape, CR II p. 132): amount
  // blank = null (resolved at fire time) and the acted guard rides along.
  const rolled = buildSw25GenericEffectConfiguration(genericValues({
    name: "Blade Barrier (manual)",
    magical: "magical",
    triggerEvent: "turnEnd",
    triggerKind: "damage",
    triggerAmount: "",
    triggerDamageTypes: "Slashing",
    triggerSkipIfNoActions: true
  }));
  assert.equal(rolled.ok, true, JSON.stringify(rolled));
  assert.deepEqual(rolled.configured.trigger, {
    event: "turnEnd", kind: "damage", amount: null,
    damageTypes: ["slashing"], sourceTypes: null,
    uses: null, skipIfNoActions: true, castingClassId: null
  }, "the authored spelling canonicalizes to the stable element id");
}

{
  // Invalid vocabulary is REJECTED, never coerced (ruling 8): unknown event,
  // missing kind, unknown kind, non-integer amount, zero uses, unknown damage
  // element, blank matcher token, non-boolean guard.
  const cases = [
    [{ triggerEvent: "turnBegin", triggerKind: "reduce" }, /approved trigger event/],
    [{ triggerEvent: "damageTaken" }, /kind/],
    [{ triggerEvent: "damageTaken", triggerKind: "dodge" }, /approved trigger kind/],
    [{ triggerEvent: "damageTaken", triggerKind: "reduce", triggerAmount: "2.5" }, /amount/],
    [{ triggerEvent: "damageTaken", triggerKind: "reduce", triggerUses: "0" }, /uses/],
    [{ triggerEvent: "damageTaken", triggerKind: "reduce", triggerDamageTypes: "Varies" }, /damage/],
    [{ triggerEvent: "damageTaken", triggerKind: "reduce", triggerSourceTypes: "barbarous, , undead" }, /non-blank/],
    [{ triggerEvent: "damageTaken", triggerKind: "reduce", triggerSkipIfNoActions: "sometimes" }, /skipIfNoActions|boolean/],
    // Review fix R5: an event×kind pair no consumer executes is rejected
    // (damage-time kinds answer damageTaken; heal/damage run on the
    // round/turn anchors; attackTargeted has no implemented consumer yet).
    [{ triggerEvent: "turnEnd", triggerKind: "reduce" }, /consumer/],
    [{ triggerEvent: "attackTargeted", triggerKind: "heal" }, /consumer/]
  ];
  for (const [overrides, pattern] of cases) {
    const rejected = buildSw25GenericEffectConfiguration(genericValues({ name: "Bad trigger", ...overrides }));
    assert.equal(rejected.ok, false, `should reject ${JSON.stringify(overrides)}`);
    assert.match(rejected.error, pattern);
  }
}

{
  // Round-trip: the configured trigger payload reaches the REAL EffectService
  // apply and persists as the same system.trigger the cast flow writes.
  const created = [];
  const actor = {
    id: "trigger-target",
    uuid: "Actor.trigger-target",
    name: "Trigger Target",
    effects: [],
    async createEmbeddedDocuments(type, documents) {
      assert.equal(type, "ActiveEffect");
      created.push(...documents);
      return documents.map((document, index) => ({
        ...document,
        id: `created-${index}`,
        uuid: `Actor.trigger-target.ActiveEffect.created-${index}`
      }));
    }
  };
  const configured = buildSw25GenericEffectConfiguration(genericValues({
    name: "Manual Barrier",
    magical: "magical",
    triggerEvent: "turnEnd",
    triggerKind: "damage",
    triggerAmount: "4",
    triggerSkipIfNoActions: true
  })).configured;
  const payload = configuredEffectApplication(configured);
  assert.deepEqual(payload.trigger, configured.trigger, "the application payload transports the trigger");
  const result = await applySw25ConfiguredEffect(actor, configured, { notify: false });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(created.length, 1);
  assert.deepEqual(created[0].system.trigger, {
    ...configured.trigger,
    excludedEffectTypes: null
  }, "the persisted trigger uses the canonical shape and preserves the configured payload");
}

{
  // The editor is wired into the Generic form: every control the adapter
  // reads exists in the template, and the application supplies the options.
  const [application, template] = await Promise.all([
    readFile(new URL("../module/ui/effects.mjs", import.meta.url), "utf8"),
    readFile(new URL("../templates/apps/effects.hbs", import.meta.url), "utf8")
  ]);
  for (const name of ["genericTriggerEvent", "genericTriggerKind", "genericTriggerAmount",
    "genericTriggerDamageTypes", "genericTriggerSourceTypes", "genericTriggerUses",
    "genericTriggerSkipIfNoActions"]) {
    assert.match(template, new RegExp(`name="${name}"`), `the template carries ${name}`);
    assert.match(application, new RegExp(name), `the application reads ${name}`);
  }
  assert.match(application, /SW25_GENERIC_TRIGGER_EVENT_OPTIONS/);
  assert.match(application, /sw25GenericTriggerKindOptionsFor/, "the kind choices are filtered by the selected event (review fix R5)");
}

// ── Phase 12 catch-up: the GM numeric-modifier editor (M04 shape) ──────────
//
// The Generic Effect creator can author `system.changes` numeric modifiers.
// Destination authority is ONLY the targets catalog (arithmetic entries +
// the skill family); reserved destinations (special.*/condition.*) are never
// offered and a forged row is rejected by the descriptor (the UI is not
// trusted). Empty-shape preservation: a no-rows effect builds exactly the
// historical payload (no `changes` key anywhere).

{
  const options = sw25GenericModifierTargetOptions();
  const flat = options.flatMap(group => group.options.map(option => option.id));
  assert.ok(flat.includes("combat.defense"), "the combat group carries Defense");
  assert.ok(flat.includes("combat.spellcasting"), "the combat group carries Spellcasting (Phase 10 M21)");
  assert.ok(flat.includes("skill.all"), "the skills group carries the all-wildcard");
  assert.ok(flat.some(id => id.startsWith("skill.") && id !== "skill.all"), "parameterized skill checks are offered");
  assert.equal(flat.includes("special.damageMatrix"), false, "reserved destinations are never offered");
  assert.equal(flat.some(id => id.startsWith("condition.")), false, "condition destinations are never offered");
  const defenseGroup = options.find(group => group.options.some(option => option.id === "combat.defense"));
  assert.equal(defenseGroup.options.find(option => option.id === "combat.defense").label, "Defense");
  console.log("  modifier options: grouped arithmetic + skill family, reserved never offered");
}

{
  const built = buildSw25GenericEffectConfiguration({
    ...SW25_GENERIC_EFFECT_DEFAULTS,
    id: "m04-session",
    name: "Blessing of Defense",
    magical: "nonmagical",
    modifierRows: [
      { key: "combat.defense", value: "2" },
      { key: "skill.all", value: "-1" }
    ]
  });
  assert.equal(built.ok, true, JSON.stringify(built));
  assert.deepEqual(built.configured.changes, [
    { key: "combat.defense", type: "add", value: 2 },
    { key: "skill.all", type: "add", value: -1 }
  ]);
  const application = configuredEffectApplication(built.configured);
  assert.deepEqual(application.changes, built.configured.changes, "the application transports the changes");

  // Round-trip: the drag payload re-normalizes with the changes intact.
  const read = readSw25ConfiguredEffectDragData({
    dataTransfer: { getData: () => JSON.stringify(built.configured) }
  });
  assert.ok(read, "the drag payload normalizes");
  assert.deepEqual(read.changes, built.configured.changes, "changes survive the descriptor round-trip");
}

{
  // A no-rows effect preserves the historical shape: no `changes` anywhere.
  const plain = buildSw25GenericEffectConfiguration({
    ...SW25_GENERIC_EFFECT_DEFAULTS,
    id: "m04-plain",
    name: "Plain Generic"
  });
  assert.equal(plain.ok, true, JSON.stringify(plain));
  assert.equal("changes" in plain.configured, false, "the descriptor carries no changes field without rows");
  assert.equal("changes" in configuredEffectApplication(plain.configured), false, "the application carries no changes field without rows");
}

for (const [label, rows] of [
  ["reserved special destination", [{ key: "special.damageMatrix", value: "1" }]],
  ["reserved condition destination", [{ key: "condition.petrified", value: "1" }]],
  ["unknown destination", [{ key: "combat.nonexistent", value: "1" }]],
  ["non-integer value", [{ key: "combat.defense", value: "2.5" }]],
  ["blank value", [{ key: "combat.defense", value: "" }]],
  ["missing key", [{ key: "", value: "1" }]]
]) {
  const rejected = buildSw25GenericEffectConfiguration({
    ...SW25_GENERIC_EFFECT_DEFAULTS,
    id: "m04-invalid",
    name: "Invalid Rows",
    modifierRows: rows
  });
  assert.equal(rejected.ok, false, `${label}: the builder must reject the row`);
  assert.equal(rejected.code, "invalid-changes", `${label}: the rejection code`);
}

{
  // Defense in depth (descriptor level): a forged non-add type never
  // normalizes, even when it slips past the rows adapter (the UI never
  // offers a type choice; the descriptor is the last line before the
  // service's own write validation).
  const rejected = buildSw25ConfiguredEffect({
    name: "Forged Type",
    changes: [{ key: "combat.defense", type: "multiply", value: 2 }]
  });
  assert.equal(rejected.ok, false, "a forged non-add type is rejected by the descriptor");
  assert.equal(rejected.code, "invalid-changes");
}

// ── Phase 12 catch-up (2): the Numeric modifiers UI contract ───────────────
//
// Rows are uncontrolled DOM read at submit: the app maps FormData.getAll
// pairs into `sw25CollectModifierRows`, which skips rows where BOTH the
// target and the value are blank and keeps every other row verbatim (the
// builder rejects invalid values loudly — never silently dropped). The
// template carries the rows container and the add/remove actions.

{
  const template = await readFile(fileURLToPath(new URL("../templates/apps/effects.hbs", import.meta.url)), "utf8");
  const application = await readFile(fileURLToPath(new URL("../module/ui/effects.mjs", import.meta.url)), "utf8");
  for (const name of ["data-sw25-modifier-rows", "data-action=\"add-modifier-row\""]) {
    assert.ok(template.includes(name), `the template carries ${name}`);
  }
  // The rows themselves are JS-built (uncontrolled DOM): the field names and
  // the remove action live in the application source.
  for (const name of ["select.name = \"modifierTarget\"", "input.name = \"modifierValue\"",
    "remove-modifier-row", "data-sw25-modifier-row"]) {
    assert.ok(application.includes(name), `the application carries ${name}`);
  }
  assert.match(application, /add-modifier-row/, "the application binds the add action");
  assert.match(application, /sw25CollectModifierRows/, "the submit path collects rows through the shared helper");
  assert.match(application, /sw25GenericModifierTargetOptions/, "the application renders the grouped destination options");
}

{
  // Collection: both-blank rows are skipped; a target-only row is kept with
  // its raw value (validation rejects it — never a silent drop); parallel
  // arrays of unequal length are tolerated (missing value reads as blank).
  const rows = sw25CollectModifierRows(
    ["combat.defense", "", "skill.all", "combat.accuracy"],
    ["2", "", "", "-1"]
  );
  assert.deepEqual(rows, [
    { key: "combat.defense", value: "2" },
    { key: "skill.all", value: "" },
    { key: "combat.accuracy", value: "-1" }
  ]);
  assert.deepEqual(sw25CollectModifierRows([], []), []);
  assert.deepEqual(sw25CollectModifierRows(["", ""], ["", ""]), [], "a both-blank row is skipped");
  assert.deepEqual(sw25CollectModifierRows(["combat.defense"], []), [{ key: "combat.defense", value: "" }]);

  // End-to-end: the collected rows drive the builder exactly like literal rows.
  const built = buildSw25GenericEffectConfiguration({
    ...SW25_GENERIC_EFFECT_DEFAULTS,
    id: "m04-collected",
    name: "Collected Rows",
    modifierRows: sw25CollectModifierRows(["combat.defense"], ["+3"])
  });
  assert.equal(built.ok, true, JSON.stringify(built));
  assert.deepEqual(built.configured.changes, [{ key: "combat.defense", type: "add", value: 3 }]);
}

// ── Phase 9 (Task 8): the configurator Concealment section ──────────────────
//
// The Generic Effect creator authors a canonical concealment state through a
// CLOSED select: exactly the SW25_CONCEALMENT_STATES catalog, no free-form
// type composition (the same closed catalog as the quick-assign flow). The
// collection resolves the blocks FROM the chosen state's catalog entry (the
// UI is never trusted with a blocks payload), the descriptor re-validates
// against the catalog (defense in depth — blocks diverging from any catalog
// entry are rejected loudly, never silently dropped), and the application
// transports the exact EffectService shape `concealment: { blocks }`.

{
  // Options: exactly the catalog states, nothing else.
  const options = sw25GenericConcealmentStateOptions();
  assert.deepEqual(options, SW25_CONCEALMENT_STATES.map(state => ({ id: state.id, label: state.label })),
    "the select offers exactly the canonical catalog states");
  assert.equal(options.length, 5, "the closed catalog is five states");
  console.log("  concealment options: exactly the 5 canonical catalog states");
}

{
  // Build + transport: the chosen state resolves to its catalog blocks.
  const built = buildSw25GenericEffectConfiguration({
    ...SW25_GENERIC_EFFECT_DEFAULTS,
    id: "m16-session",
    name: "Authored Masking",
    concealmentStateId: "masking"
  });
  assert.equal(built.ok, true, JSON.stringify(built));
  assert.deepEqual(built.configured.concealment,
    { stateId: "masking", blocks: ["fiveSenses", "magical", "mechanical"] },
    "the descriptor carries the chosen state's catalog entry");
  const application = configuredEffectApplication(built.configured);
  assert.deepEqual(application.concealment, { blocks: ["fiveSenses", "magical", "mechanical"] },
    "the application transports the exact EffectService shape");

  // Round-trip: the drag payload re-normalizes with the concealment intact.
  const read = readSw25ConfiguredEffectDragData({
    dataTransfer: { getData: () => JSON.stringify(built.configured) }
  });
  assert.ok(read, "the drag payload normalizes");
  assert.deepEqual(read.concealment, built.configured.concealment,
    "concealment survives the descriptor round-trip");
  console.log("  concealment build + application transport + drag round-trip OK");
}

{
  // No selection keeps the historical shape: no `concealment` anywhere.
  const plain = buildSw25GenericEffectConfiguration({
    ...SW25_GENERIC_EFFECT_DEFAULTS,
    id: "m16-plain",
    name: "Plain Generic"
  });
  assert.equal(plain.ok, true, JSON.stringify(plain));
  assert.equal("concealment" in plain.configured, false, "no concealment field without a selection");
  assert.equal("concealment" in configuredEffectApplication(plain.configured), false,
    "the application carries no concealment field without a selection");
  console.log("  no-selection shape preserved (no concealment key anywhere)");
}

for (const [label, payload] of [
  ["blocks diverging from the catalog entry", { stateId: "masking", blocks: ["fiveSenses"] }],
  ["unknown state id", { stateId: "not-a-state", blocks: ["fiveSenses"] }],
  ["array shape", ["masking"]],
  ["string shape", "masking"],
  ["missing blocks", { stateId: "masking" }],
  ["reordered blocks", { stateId: "masking", blocks: ["mechanical", "fiveSenses", "magical"] }]
]) {
  const rejected = buildSw25ConfiguredEffect({ name: "Forged Concealment", concealment: payload });
  assert.equal(rejected.ok, false, `${label}: the descriptor must reject it`);
  assert.equal(rejected.code, "invalid-concealment", `${label}: the rejection code`);
}
{
  // The adapter feeds the same gate: an unknown select value (never offered
  // by the UI, but forged anyway) is rejected loudly by the builder.
  const rejected = buildSw25GenericEffectConfiguration({
    ...SW25_GENERIC_EFFECT_DEFAULTS,
    id: "m16-forged",
    name: "Forged Select",
    concealmentStateId: "not-a-state"
  });
  assert.equal(rejected.ok, false, "an unknown select value is rejected loudly (no silent drop)");
  assert.equal(rejected.code, "invalid-concealment");
  console.log("  forged/divergent concealment payloads rejected loudly at the descriptor");
}

{
  // UI contract: the template carries the closed select; the application
  // reads the form field and renders the catalog options.
  const template = await readFile(fileURLToPath(new URL("../templates/apps/effects.hbs", import.meta.url)), "utf8");
  const application = await readFile(fileURLToPath(new URL("../module/ui/effects.mjs", import.meta.url)), "utf8");
  assert.ok(template.includes("genericConcealmentState"), "the template carries the select");
  assert.match(template, /genericConcealmentStateOptions/, "the template renders the catalog options");
  assert.ok(application.includes("genericConcealmentStateOptions"), "the application supplies the options");
  assert.match(application, /genericConcealmentState/, "the application reads the form field");
  const adapter = await readFile(fileURLToPath(new URL("../module/effects/effect-configurator.mjs", import.meta.url)), "utf8");
  assert.match(adapter, /SW25_CONCEALMENT_STATES/, "the collection resolves blocks from the catalog (defense in depth)");
  console.log("  UI contract: closed select + catalog-resolved collection OK");
}

// ── M20 (2026-12-28): equipment-enchantment fields ──────────────────────────

console.log("=== Effects configurator: equipment enchantment (M20) ===");

{
  // Build + transport: a Fire Weapon-equivalent payload from valid form data.
  const built = buildSw25GenericEffectConfiguration({
    ...SW25_GENERIC_EFFECT_DEFAULTS,
    id: "m20-session",
    name: "Authored Fire Weapon",
    enchantmentScope: "weapon",
    enchantmentElement: "fire",
    enchantmentBonus: "2"
  });
  assert.equal(built.ok, true, JSON.stringify(built));
  assert.deepEqual(built.configured.equipmentEnchantment,
    { scope: "weapon", magicalWeapon: true, element: "fire", physicalDamageBonus: 2 },
    "the descriptor carries the normalized structured payload");
  const application = configuredEffectApplication(built.configured);
  assert.deepEqual(application.equipmentEnchantment, built.configured.equipmentEnchantment,
    "the application transports the exact EffectService shape");

  // Round-trip: the drag payload re-normalizes with the enchantment intact.
  const read = readSw25ConfiguredEffectDragData({
    dataTransfer: { getData: () => JSON.stringify(built.configured) }
  });
  assert.ok(read, "the drag payload normalizes");
  assert.deepEqual(read.equipmentEnchantment, built.configured.equipmentEnchantment,
    "the enchantment survives the descriptor round-trip");
  console.log("  enchantment build + application transport + drag round-trip OK");
}

{
  // The Sonic shape: the critical/fixed pair rides the payload only together
  // and only when the GM enables the special-damage gate.
  const sonic = buildSw25GenericEffectConfiguration({
    ...SW25_GENERIC_EFFECT_DEFAULTS,
    id: "m20-sonic",
    name: "Authored Sonic Weapon",
    enchantmentScope: "weapon",
    enchantmentElement: "wind",
    enchantmentBonus: "2",
    enchantmentSpecial: true,
    enchantmentCritical: "1",
    enchantmentFixed: "4"
  });
  assert.equal(sonic.ok, true, JSON.stringify(sonic));
  assert.deepEqual(sonic.configured.equipmentEnchantment,
    { scope: "weapon", magicalWeapon: true, element: "wind", physicalDamageBonus: 2,
      criticalReduction: 1, fixedPhysicalDamageBonus: 4 });
  console.log("  critical/fixed pair round-trips");
}

{
  const dull = buildSw25GenericEffectConfiguration({
    ...SW25_GENERIC_EFFECT_DEFAULTS,
    id: "m20-dull",
    name: "Dull Weapon",
    enchantmentScope: "weapon",
    enchantmentMagicalWeapon: false,
    enchantmentBonus: "-4"
  });
  assert.equal(dull.ok, true, JSON.stringify(dull));
  assert.deepEqual(dull.configured.equipmentEnchantment,
    { scope: "weapon", magicalWeapon: false, physicalDamageBonus: -4 },
    "Dull Weapon can be authored without magical treatment or an element");

  const daemon = buildSw25GenericEffectConfiguration({
    ...SW25_GENERIC_EFFECT_DEFAULTS,
    id: "m20-daemon",
    name: "Daemon's Arm",
    enchantmentScope: "weapon",
    enchantmentMagicalWeapon: true,
    enchantmentElement: "energy",
    enchantmentBonus: "2",
    enchantmentDefenseBonus: "2"
  });
  assert.equal(daemon.ok, true, JSON.stringify(daemon));
  assert.deepEqual(daemon.configured.equipmentEnchantment, {
    scope: "weapon", magicalWeapon: true, element: "energy", physicalDamageBonus: 2,
    defenseBonus: 2
  }, "Daemon's Arm authoring carries the actor-wide Defense rider without a guessed monster section");
}

{
  // The gate is off (or absent): pair text left in the hidden inputs never
  // leaks into the payload — the supported base shape simply omits the pair.
  const gatedOff = buildSw25GenericEffectConfiguration({
    ...SW25_GENERIC_EFFECT_DEFAULTS,
    id: "m20-gate-off",
    name: "Authored Fire Weapon (pair text left behind)",
    enchantmentScope: "weapon",
    enchantmentElement: "fire",
    enchantmentBonus: "2",
    enchantmentCritical: "1",
    enchantmentFixed: "4"
  });
  assert.equal(gatedOff.ok, true, JSON.stringify(gatedOff));
  assert.deepEqual(gatedOff.configured.equipmentEnchantment,
    { scope: "weapon", magicalWeapon: true, element: "fire", physicalDamageBonus: 2 },
    "pair text without the enabled gate is ignored, never stored");
  console.log("  disabled special-damage gate omits stray pair text");
}

{
  // Empty form: the historical shape — no `equipmentEnchantment` anywhere.
  const plain = buildSw25GenericEffectConfiguration({
    ...SW25_GENERIC_EFFECT_DEFAULTS,
    id: "m20-plain",
    name: "Plain Generic"
  });
  assert.equal(plain.ok, true, JSON.stringify(plain));
  assert.equal("equipmentEnchantment" in plain.configured, false, "no enchantment field without a selection");
  assert.equal("equipmentEnchantment" in configuredEffectApplication(plain.configured), false,
    "the application carries no enchantment field without a selection");
  console.log("  empty-form shape preserved (no equipmentEnchantment key anywhere)");
}

for (const [label, values] of [
  ["forged scope", { enchantmentScope: "area", enchantmentElement: "fire", enchantmentBonus: "2" }],
  ["forged element", { enchantmentScope: "weapon", enchantmentElement: "banana", enchantmentBonus: "2" }],
  ["any sentinel element", { enchantmentScope: "weapon", enchantmentElement: "any", enchantmentBonus: "2" }],
  ["non-integer bonus", { enchantmentScope: "weapon", enchantmentElement: "fire", enchantmentBonus: "two" }],
  ["critical without fixed", { enchantmentScope: "weapon", enchantmentElement: "fire", enchantmentBonus: "2", enchantmentSpecial: true, enchantmentCritical: "1" }],
  ["fixed without critical", { enchantmentScope: "weapon", enchantmentElement: "fire", enchantmentBonus: "2", enchantmentSpecial: true, enchantmentFixed: "4" }]
]) {
  const rejected = buildSw25GenericEffectConfiguration({
    ...SW25_GENERIC_EFFECT_DEFAULTS,
    id: `m20-forged-${label.replace(/[^a-z]+/g, "-")}`,
    name: "Forged Enchantment",
    ...values
  });
  assert.equal(rejected.ok, false, `${label}: the descriptor must reject it`);
  assert.equal(rejected.code, "invalid-equipment-enchantment", `${label}: the rejection code`);
}
console.log("  forged scope/element/keys and half-pairs rejected loudly at the descriptor");

{
  // UI contract: the template carries the supported selects; the application
  // reads every field and renders the closed options.
  const template = await readFile(fileURLToPath(new URL("../templates/apps/effects.hbs", import.meta.url)), "utf8");
  const application = await readFile(fileURLToPath(new URL("../module/ui/effects.mjs", import.meta.url)), "utf8");
  assert.ok(template.includes("genericEnchantmentScope"), "the template carries the scope select");
  assert.match(template, /genericEnchantmentScopeOptions/, "the template renders the scope options");
  assert.ok(application.includes("genericEnchantmentScopeOptions"), "the application supplies the scope options");
  assert.match(application, /genericEnchantmentScope/, "the application reads the scope field");
  assert.match(application, /genericEnchantmentElement/, "the application reads the element field");
  assert.match(application, /genericEnchantmentBonus/, "the application reads the bonus field");
  assert.match(application, /genericEnchantmentMagical/, "the application reads the magical-weapon treatment");
  assert.match(application, /genericEnchantmentDefenseBonus/, "the application reads the Defense rider");
  assert.match(template, /genericEnchantmentMagicalOptions/, "the template renders the closed treatment options");
  assert.match(template, /genericEnchantmentDefenseBonus/, "the template carries the Defense rider");
  assert.match(application, /genericEnchantmentSpecial/, "the application reads the enabling checkbox");
  assert.match(template, /genericEnchantmentSpecial/, "the template carries the enabling checkbox");
  assert.match(application, /genericEnchantmentCritical/, "the application reads the critical field");
  assert.match(application, /genericEnchantmentFixed/, "the application reads the fixed field");
  console.log("  UI contract: scope/element/treatment/physical+Defense/special fields OK");
}

console.log("effects-configurator: all checks passed");
