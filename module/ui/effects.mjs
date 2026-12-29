// Sword World 2.5 - GM-only Effects menu and Damage Vulnerability configurator.
//
// ApplicationV2 with the official Foundry v14 Handlebars mixin, following the
// system's other new applications. The window is only a configurator: preview,
// HTML generation and application all delegate to the configured-effect and
// EffectService implementation. No documents or settings back the editor.

import {
  applySw25ConfiguredEffect,
  renderSw25ConfiguredEffectEntry
} from "../effects/configured-effect.mjs";
import {
  DAMAGE_VULNERABILITY_CATEGORIES
} from "../effects/damage-vulnerability.mjs";
import {
  buildSw25DamageVulnerabilityConfiguration,
  buildSw25GenericEffectConfiguration,
  resolveSw25ControlledActor,
  sw25CollectModifierRows,
  sw25GenericConcealmentStateOptions,
  sw25GenericModifierTargetOptions,
  sw25GenericTriggerKindOptionsFor,
  SW25_DAMAGE_VULNERABILITY_DEFAULTS,
  SW25_GENERIC_DURATION_OPTIONS,
  SW25_GENERIC_EFFECT_DEFAULTS,
  SW25_GENERIC_EFFECT_TYPE_OPTIONS,
  SW25_GENERIC_MAGICAL_OPTIONS,
  SW25_GENERIC_TRIGGER_EVENT_OPTIONS
} from "../effects/effect-configurator.mjs";
import {
  listSw25DamageElementOptions
} from "../rules/damage-elements.mjs";
import { listSw25ConditionOptions } from "../effects/conditions.mjs";
import { sw25TemporaryGrantOptions } from "../rules/temporary-grants.mjs";

const HandlebarsApplicationV2 =
  foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2);

const CATEGORY_LABELS = Object.freeze({
  physical: "Physical",
  magical: "Magical",
  any: "Any"
});

/** Effect types offered by the creator. */
const EFFECT_TYPES = Object.freeze([
  { id: "generic", label: "Generic Effect" },
  { id: "damageVulnerability", label: "Damage Vulnerability" }
]);

export class EffectsApp extends HandlebarsApplicationV2 {
  static PARTS = {
    main: { template: "systems/sw25-taka/templates/apps/effects.hbs" }
  };

  static get DEFAULT_OPTIONS() {
    return foundry.utils.mergeObject(super.DEFAULT_OPTIONS, {
      id: "sw25-effects-menu",
      classes: ["sw25", "sw25-effects-menu"],
      position: { width: 760, height: 720 },
      window: {
        title: "Effects",
        icon: "fa-solid fa-hand-sparkles",
        resizable: true
      }
    });
  }

  constructor(options = {}) {
    super(options);
    // Each effect type keeps its own form state so switching types never
    // mixes unrelated controls or loses the values typed in the other form.
    this._effectType = "damageVulnerability";
    this._dvState = { ...SW25_DAMAGE_VULNERABILITY_DEFAULTS };
    this._genericState = { ...SW25_GENERIC_EFFECT_DEFAULTS };
    // One editing session keeps one configured-effect identity while its
    // parameters change. This id is serialized into preview/copied HTML and
    // carried into the configuredEffectId flag on direct application.
    this._effectId = foundry.utils.randomID();
    this._configured = null;
    this._html = "";
    this._applying = false;
  }

  /** The settings menu is restricted; this is the programmatic-access gate. */
  _canRender(options) {
    if (game?.user?.isGM !== true) {
      ui.notifications.warn("Only the Game Master can open the Effects configurator.");
      return false;
    }
    return super._canRender(options);
  }

  async _prepareContext(options = {}) {
    const context = await super._prepareContext(options);
    const isDamageVulnerability = this._effectType === "damageVulnerability";
    return {
      ...context,
      effectType: this._effectType,
      isGeneric: !isDamageVulnerability,
      isDamageVulnerability,
      effectTypes: EFFECT_TYPES.map(type => ({
        ...type,
        selected: this._effectType === type.id
      })),
      // Damage Vulnerability form values.
      values: this._dvState,
      categories: DAMAGE_VULNERABILITY_CATEGORIES.map(id => ({
        id,
        label: CATEGORY_LABELS[id] ?? id,
        selected: this._dvState.category === id
      })),
      elements: listSw25DamageElementOptions().map(option => ({
        ...option,
        selected: this._dvState.element === option.id
      })),
      // Generic Effect form values.
      genericValues: this._genericState,
      genericRounds: this._genericState.durationScale === "rounds",
      magicalOptions: SW25_GENERIC_MAGICAL_OPTIONS.map(option => ({
        ...option,
        selected: this._genericState.magical === option.id
      })),
      effectTypeOptions: SW25_GENERIC_EFFECT_TYPE_OPTIONS.map(option => ({
        ...option,
        selected: this._genericState.effectType === option.id
      })),
      durationOptions: SW25_GENERIC_DURATION_OPTIONS.map(option => ({
        ...option,
        selected: this._genericState.durationScale === option.id
      })),
      conditionOptions: [
        { id: "", label: "None" },
        ...listSw25ConditionOptions()
      ].map(option => ({
        ...option,
        selected: this._genericState.conditionId === option.id
      })),
      triggerEventOptions: SW25_GENERIC_TRIGGER_EVENT_OPTIONS.map(option => ({
        ...option,
        selected: this._genericState.triggerEvent === option.id
      })),
      triggerKindOptions: sw25GenericTriggerKindOptionsFor(this._genericState.triggerEvent).map(option => ({
        ...option,
        selected: this._genericState.triggerKind === option.id
      })),
      // Phase 12 catch-up (M04): the grouped arithmetic destinations for the
      // numeric-modifier rows.
      modifierTargetOptions: sw25GenericModifierTargetOptions(),
      // Phase 9 (Task 8): the closed canonical concealment-state select.
      genericConcealmentStateOptions: [
        { id: "", label: "None" },
        ...sw25GenericConcealmentStateOptions()
      ].map(option => ({
        ...option,
        selected: this._genericState.concealmentStateId === option.id
      })),
      // M20 (2026-12-28): the supported equipment-enchantment selects. The
      // scope select offers only the two supported attack scopes; the element
      // select offers the closed selectable damage elements WITHOUT the
      // "any" sentinel (an enchantment is always a concrete element or none).
      genericEnchantmentScopeOptions: [
        { id: "", label: "None" },
        { id: "weapon", label: "All weapon attacks" },
        { id: "melee", label: "Melee attacks only" }
      ].map(option => ({
        ...option,
        selected: this._genericState.enchantmentScope === option.id
      })),
      genericEnchantmentElementOptions: [
        { id: "", label: "None" },
        ...listSw25DamageElementOptions({ includeAny: false })
      ].map(option => ({
        ...option,
        selected: this._genericState.enchantmentElement === option.id
      })),
      genericEnchantmentMagicalOptions: [
        { id: "true", label: "Magical weapon" },
        { id: "false", label: "Physical weapon only" }
      ].map(option => ({
        ...option,
        selected: String(this._genericState.enchantmentMagicalWeapon) === option.id
      })),
      temporaryGrantOptions: sw25TemporaryGrantOptions().map(grant => {
        const selected = this._genericState.temporaryGrants?.find(entry => entry.grantId === grant.grantId);
        return {
          ...grant,
          selected: Boolean(selected),
          selectedChoice: selected?.choice ?? "",
          choices: grant.choices.map(choice => ({
            id: choice,
            selected: selected?.choice === choice
          }))
        };
      })
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    this._activateListeners(this.element);
    this._refreshPreview();
  }

  _activateListeners(root) {
    const form = root.querySelector("[data-effect-configurator-form]");
    if (!form) return;
    form.addEventListener("submit", event => event.preventDefault());
    const refresh = () => {
      this._refreshPreview();
      this._setActionStatus("");
    };
    form.addEventListener("input", refresh);
    form.addEventListener("change", refresh);

    root.querySelector("[data-effect-copy]")?.addEventListener("click", event => {
      event.preventDefault();
      void this._copyHtml();
    });
    root.querySelector("[data-effect-apply]")?.addEventListener("click", event => {
      event.preventDefault();
      void this._applyToSelectedActor();
    });
    // Phase 12 catch-up (M04): the uncontrolled modifier rows. Add appends a
    // DOM row (bounded at 8); remove deletes the row's own element. Submit
    // collects the rows through sw25CollectModifierRows.
    root.querySelector("[data-action=\"add-modifier-row\"]")?.addEventListener("click", event => {
      event.preventDefault();
      this._addModifierRow(root);
    });
    root.querySelectorAll("[data-sw25-modifier-rows]").forEach(container => {
      container.addEventListener("click", event => {
        const remove = event.target?.closest?.("[data-action=\"remove-modifier-row\"]");
        if (!remove) return;
        event.preventDefault();
        remove.closest("[data-sw25-modifier-row]")?.remove();
        refresh();
      });
    });
    // M20: the optional critical/fixed pair is revealed only while the gate
    // checkbox is enabled (uncontrolled DOM toggle, same pattern as above).
    root.querySelector("[data-sw25-enchantment-special-toggle]")?.addEventListener("change", event => {
      const block = root.querySelector("[data-sw25-enchantment-special]");
      if (block) block.hidden = !event.target.checked;
    });
  }

  /** Maximum authored modifier rows per effect (presentation bound). */
  static MODIFIER_ROW_LIMIT = 8;

  _addModifierRow(root) {
    const container = root.querySelector("[data-sw25-modifier-rows]");
    if (!container) return;
    if (container.querySelectorAll("[data-sw25-modifier-row]").length >= EffectsApp.MODIFIER_ROW_LIMIT) {
      this._setActionStatus(`At most ${EffectsApp.MODIFIER_ROW_LIMIT} modifier rows per effect.`, "error");
      return;
    }
    const row = document.createElement("div");
    row.className = "form-group sw25-effects-modifier-row";
    row.dataset.sw25ModifierRow = "true";
    const select = document.createElement("select");
    select.name = "modifierTarget";
    for (const group of sw25GenericModifierTargetOptions()) {
      const optgroup = document.createElement("optgroup");
      optgroup.label = group.group;
      for (const option of group.options) {
        const element = document.createElement("option");
        element.value = option.id;
        element.textContent = option.label;
        optgroup.appendChild(element);
      }
      select.appendChild(optgroup);
    }
    const input = document.createElement("input");
    input.type = "text";
    input.name = "modifierValue";
    input.placeholder = "+2 / -1";
    input.autocomplete = "off";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.dataset.action = "remove-modifier-row";
    remove.textContent = "✕";
    row.append(select, input, remove);
    container.appendChild(row);
  }

  _readForm() {
    const form = this.element.querySelector("[data-effect-configurator-form]");
    if (!form) return;
    const data = new FormData(form);
    const effectType = String(data.get("effectType") ?? "");
    this._effectType = EFFECT_TYPES.some(type => type.id === effectType)
      ? effectType : "damageVulnerability";
    // Both sections stay in the DOM while one is hidden, so each type's raw
    // values are preserved when the GM switches between them.
    this._dvState = {
      name: String(data.get("name") ?? ""),
      description: String(data.get("description") ?? ""),
      additionalDamage: String(data.get("additionalDamage") ?? ""),
      category: String(data.get("category") ?? ""),
      element: String(data.get("element") ?? ""),
      source: String(data.get("source") ?? "")
    };
    this._genericState = {
      name: String(data.get("genericName") ?? ""),
      description: String(data.get("genericDescription") ?? ""),
      magical: String(data.get("genericMagical") ?? "nonmagical"),
      successValue: String(data.get("genericSuccessValue") ?? "0"),
      effectType: String(data.get("genericEffectType") ?? ""),
      durationScale: String(data.get("genericDurationScale") ?? ""),
      durationValue: String(data.get("genericDurationValue") ?? "1"),
      conditionId: String(data.get("genericConditionId") ?? ""),
      triggerEvent: String(data.get("genericTriggerEvent") ?? ""),
      triggerKind: String(data.get("genericTriggerKind") ?? ""),
      triggerAmount: String(data.get("genericTriggerAmount") ?? ""),
      triggerDamageTypes: String(data.get("genericTriggerDamageTypes") ?? ""),
      triggerSourceTypes: String(data.get("genericTriggerSourceTypes") ?? ""),
      triggerUses: String(data.get("genericTriggerUses") ?? ""),
      triggerSkipIfNoActions: data.get("genericTriggerSkipIfNoActions") !== null,
      // Phase 9 (Task 8): the closed concealment-state select (blank = none;
      // the blocks are resolved from the catalog at collection, never trusted
      // from the form).
      concealmentStateId: String(data.get("genericConcealmentState") ?? ""),
      // M20 (2026-12-28): the equipment-enchantment fields (blank = none; the
      // supported vocabulary is enforced again at the descriptor validation).
      enchantmentScope: String(data.get("genericEnchantmentScope") ?? ""),
      enchantmentElement: String(data.get("genericEnchantmentElement") ?? ""),
      enchantmentBonus: String(data.get("genericEnchantmentBonus") ?? ""),
      enchantmentMagicalWeapon: String(data.get("genericEnchantmentMagical") ?? "true"),
      enchantmentDefenseBonus: String(data.get("genericEnchantmentDefenseBonus") ?? ""),
      enchantmentSpecial: data.get("genericEnchantmentSpecial") !== null,
      enchantmentCritical: String(data.get("genericEnchantmentCritical") ?? ""),
      enchantmentFixed: String(data.get("genericEnchantmentFixed") ?? ""),
      temporaryGrants: data.getAll("genericTemporaryGrantIds").map(value => {
        const grantId = String(value);
        const grant = sw25TemporaryGrantOptions().find(option => option.grantId === grantId);
        const entry = { grantId };
        if (grant?.wildcard) {
          entry.choice = String(data.get(`genericGrantChoice_${grantId}`) ?? "");
        }
        return entry;
      }),
      // Phase 12 catch-up (M04): the uncontrolled rows are read from the form
      // (parallel getAll arrays) and collected through the shared helper.
      modifierRows: sw25CollectModifierRows(
        data.getAll("modifierTarget").map(value => String(value)),
        data.getAll("modifierValue").map(value => String(value))
      )
    };
  }

  /** Show exactly the section of the selected effect type. */
  _syncEffectTypeSections() {
    const root = this.element;
    if (!root?.querySelectorAll) return;
    root.querySelectorAll("[data-effect-section]").forEach(section => {
      section.hidden = section.dataset.effectSection !== this._effectType;
    });
    root.querySelectorAll("[data-generic-rounds]").forEach(field => {
      field.hidden = this._genericState.durationScale !== "rounds";
    });
  }

  /** Refresh only the preview, leaving every raw form value untouched. */
  _refreshPreview() {
    this._readForm();
    this._syncEffectTypeSections();
    const built = this._effectType === "damageVulnerability"
      ? buildSw25DamageVulnerabilityConfiguration({ ...this._dvState, id: this._effectId })
      : buildSw25GenericEffectConfiguration({ ...this._genericState, id: this._effectId });
    const preview = this.element.querySelector("[data-effect-preview]");
    const output = this.element.querySelector("[data-effect-html]");
    const validation = this.element.querySelector("[data-effect-validation]");

    if (built.ok) {
      this._configured = built.configured;
      this._html = renderSw25ConfiguredEffectEntry(this._configured);
      if (preview) preview.innerHTML = this._html;
      if (output) output.value = this._html;
      if (validation) {
        validation.textContent = "";
        validation.hidden = true;
      }
    } else {
      this._configured = null;
      this._html = "";
      if (preview) preview.textContent = "The preview will appear when the configuration is valid.";
      if (output) output.value = "";
      if (validation) {
        validation.textContent = built.error;
        validation.hidden = false;
      }
    }
    this._updateActionButtons();
  }

  _updateActionButtons() {
    const copy = this.element.querySelector("[data-effect-copy]");
    const apply = this.element.querySelector("[data-effect-apply]");
    if (copy) copy.disabled = !this._configured;
    if (apply) apply.disabled = !this._configured || this._applying;
  }

  _setActionStatus(message, state = "") {
    const status = this.element.querySelector("[data-effect-action-status]");
    if (!status) return;
    status.textContent = message;
    status.dataset.state = state;
    status.hidden = !message;
  }

  async _copyHtml() {
    if (!this._configured || !this._html) {
      ui.notifications.warn("Correct the configuration before copying its HTML.");
      return false;
    }
    const html = this._html;
    const output = this.element.querySelector("[data-effect-html]");
    try {
      if (!globalThis.navigator?.clipboard?.writeText) {
        throw new Error("Clipboard API unavailable");
      }
      await globalThis.navigator.clipboard.writeText(html);
      ui.notifications.info("Configured-effect HTML copied to the clipboard.");
      this._setActionStatus("HTML copied. Paste it into a content document's description.", "success");
      return true;
    } catch (error) {
      // Clipboard permissions are browser-controlled. The read-only output is
      // always available as a manual copy path, selected here for convenience.
      if (output) {
        output.focus();
        output.select();
      }
      ui.notifications.warn("Automatic clipboard access failed. The generated HTML is selected; press Ctrl+C to copy it.");
      this._setActionStatus("Automatic copy failed. Press Ctrl+C while the generated HTML is selected.", "error");
      return false;
    }
  }

  async _applyToSelectedActor() {
    if (game?.user?.isGM !== true) {
      const result = { ok: false, code: "not-gm", error: "Only the Game Master can apply effects from this configurator." };
      ui.notifications.warn(result.error);
      this._setActionStatus(result.error, "error");
      return result;
    }
    if (!this._configured) {
      const result = { ok: false, code: "invalid-configuration", error: "Correct the configuration before applying the effect." };
      ui.notifications.warn(result.error);
      this._setActionStatus(result.error, "error");
      return result;
    }

    const selection = resolveSw25ControlledActor(globalThis.canvas?.tokens?.controlled ?? []);
    if (!selection.ok) {
      ui.notifications.warn(selection.error);
      this._setActionStatus(selection.error, "error");
      return selection;
    }

    const configured = this._configured;
    const actor = selection.actor;
    this._applying = true;
    this._updateActionButtons();
    try {
      // This is the same entry point used by configured-effect drag-and-drop.
      // A GM therefore writes through EffectService with the normal stacking,
      // validation, provenance, duration and removal lifecycle.
      const result = await applySw25ConfiguredEffect(actor, configured, { notify: false });
      if (result.ok) {
        ui.notifications.info(`${configured.name} applied to ${actor.name}.`);
        this._setActionStatus(`${configured.name} applied to ${actor.name}. Open the Actor's Effects tab to inspect or remove it.`, "success");
      } else {
        const message = result.error ?? "The configured effect could not be applied.";
        ui.notifications.error(message);
        this._setActionStatus(message, "error");
      }
      return result;
    } catch (error) {
      const message = `The configured effect could not be applied: ${String(error?.message ?? error)}`;
      console.error("Sword World 2.5 | Effects configurator application failed", error);
      ui.notifications.error(message);
      this._setActionStatus(message, "error");
      return { ok: false, code: "application-failed", error: message };
    } finally {
      this._applying = false;
      this._updateActionButtons();
    }
  }
}
