// Sword World 2.5 - Game Rules settings submenu.
//
// A GM-only ApplicationV1 window that groups game-rule toggles under a
// dedicated "Game Rules" entry in Configure Settings → Sword World 2.5.
//
// Foundry V14 does NOT provide a native settings "group": there is no
// `game.settings.registerGroup` API and the SettingConfig `group` property
// is ignored. The supported way to surface game-rule settings under their
// own heading is a dedicated submenu (registerMenu), which is what this
// class implements.
//
// Currently contains two settings: enforceStrictCombatPreparationRules and
// enforceActionRestrictions (Phase 5 enforcement, read by
// module/effects/restrictions.mjs). Future game-rule toggles can be added
// here as additional form fields.

const APP_ID = "sw25-game-rules";
const TITLE = "Game Rules";

export class GameRulesApp extends foundry.appv1.api.FormApplication {
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      id: APP_ID,
      title: TITLE,
      template: "systems/sw25-taka/templates/apps/game-rules.hbs",
      width: 480,
      // "auto" sizes the window to the template's real content height (two
      // fieldsets + footer ≈ 350 px): the second fieldset would clip under a
      // fixed 240 px, and future game-rule toggles (the header's stated
      // extension point) must never clip either. Verified v14 behavior: the
      // legacy Application.setPosition unsets the fixed height for
      // options.height === "auto" (shipped client source foundry.mjs
      // ~L43683), letting the window size to its content.
      height: "auto",
      resizable: true,
      closeOnSubmit: false
    });
  }

  getData() {
    return {
      strictCombatPreparation: Boolean(
        game.settings.get("sw25-taka", "enforceStrictCombatPreparationRules")
      ),
      enforceActionRestrictions: Boolean(
        game.settings.get("sw25-taka", "enforceActionRestrictions")
      )
    };
  }

  activateListeners(html) {
    super.activateListeners(html);

    // Toggle: Enforce Strict Combat Preparation Rules
    html.find("[data-action='toggle-strict-prep']").on("change", async event => {
      const checked = event.currentTarget.checked;
      await game.settings.set(
        "sw25-taka",
        "enforceStrictCombatPreparationRules",
        checked
      );
      ui.notifications.info(
        `Strict Combat Preparation ${checked ? "enabled" : "disabled"}.`
      );
    });

    // Toggle: Enforce Action Restrictions (Phase 5 enforcement)
    html.find("[data-action='toggle-action-restrictions']").on("change", async event => {
      const checked = event.currentTarget.checked;
      await game.settings.set(
        "sw25-taka",
        "enforceActionRestrictions",
        checked
      );
      ui.notifications.info(
        `Action restriction enforcement ${checked ? "enabled" : "disabled"}.`
      );
    });

    // Close button
    html.find("[data-action='close']").on("click", () => this.close(true));
  }
}
