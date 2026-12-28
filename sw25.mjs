import { SW25ActorSheet } from "./module/actor/actor-sheet.mjs";
import { SW25MonsterSheet, initializeMonsterSheetKnowledgeSync } from "./module/actor/monster-sheet.mjs";
import { SW25NPCSheet } from "./module/actor/npc-sheet.mjs";
import { SW25FellowSheet } from "./module/actor/fellow-sheet.mjs";
import { SW25ItemSheet } from "./module/item/item-sheet.mjs";
import { SW25Importer } from "./module/importer/sw25-importer.mjs";
import { resolveAttackingClass, rollWeaponDamage } from "./module/rules/weapon-roll.mjs";
import { rollMonsterKnowledge, findMonsterKnowledgeRoller } from "./module/combat/monster-knowledge.mjs";
import { initializeConcealedMainSection } from "./module/combat/concealed-main-section.mjs";
import { RollModifiersDialog } from "./module/apps/roll-modifiers-dialog.mjs";
import { TargetSelectionDialog } from "./module/apps/target-selection-dialog.mjs";
import { initializeSideInitiative } from "./module/combat/side-initiative.mjs";
import { initializeDamageApplication } from "./module/combat/damage-application.mjs";
import { addNaturalPowerMP, rollSpellPowerTableDamage } from "./module/rules/spell-damage.mjs";
import { registerAutomaticFailure } from "./module/rules/critical-failure.mjs";
import { initializeSpellEffects } from "./module/rules/spell-effects.mjs";
import { initializeEvasionChallenges } from "./module/combat/evasion-challenge.mjs";
import { initializeRecoveryItems } from "./module/rules/recovery-items.mjs";
import { initializeSpellHealing, rollSpellPowerTableHealing } from "./module/rules/spell-healing.mjs";
import { initializeSpellCostFlows } from "./module/rules/spell-cost-options.mjs";
import { initializeClassGrants } from "./module/rules/class-grants.mjs";
import { initializeStandardScenes } from "./module/scenes/standard-scenes.mjs";
import { initializeMonsterKnowledgeRegistry, getOrCreateMkRegistryFolder, getOrCreateSessionFolder, getOrCreateCampaignFolder } from "./module/knowledge/monster-knowledge-registry.mjs";
import { initializeMonsterKnowledgeRelay } from "./module/knowledge/mk-relay.mjs";
import { MKRegistryManagerApp } from "./module/ui/mk-registry-manager.mjs";
import { GameRulesApp } from "./module/ui/game-rules.mjs";
import { EffectsApp } from "./module/ui/effects.mjs";
import { SW25EffectModel } from "./module/effects/effect-model.mjs";
import { initializeEffectService, registerSw25StackingResolver } from "./module/effects/effect-service.mjs";
import { handleSw25CombatStart } from "./module/effects/combat-duration-prompt.mjs";
import { initializeEffectRelay } from "./module/effects/effect-relay.mjs";
import { initializeEntityRelay } from "./module/entities/entity-relay.mjs";
import { initializeSw25ConfiguredEffects } from "./module/effects/configured-effect.mjs";
import { resolveSw25Stacking } from "./module/effects/stacking-resolver.mjs";
import { installSw25EffectiveValues } from "./module/effects/effective-values.mjs";
import { initializeDefeatedStatusSync } from "./module/actor/defeated-status.mjs";
import { initializePortraitGauges } from "./module/actor/portrait-gauges.mjs";
import { initializeResourceMaxima } from "./module/actor/resource-maxima.mjs";
import { initializePowerTableCatalog } from "./module/rules/power-table-catalog.mjs";
import { initializeTokenVisualOverride } from "./module/effects/token-visual-override.mjs";
import { registerSw25MovementRestrictions } from "./module/effects/movement-restrictions.mjs";
import { registerSw25TokenConcealmentStates } from "./module/ui/token-states.mjs";
import { sw25RegisterBarrierCrossing } from "./module/zones/barrier-crossing.mjs";
import { sw25ZoneContextMenuEntry, sw25RegisterZoneApi } from "./module/zones/zone-ui.mjs";
import { sw25RegisterEntityApi, sw25TempleContextMenuEntry } from "./module/entities/entity-ui.mjs";
import { sw25RegisterEntityLifecycleHooks } from "./module/entities/entity-lifecycle-hooks.mjs";


Hooks.once("init", () => {
  game.sw25 = { importer: SW25Importer, mkRegistry: MKRegistryManagerApp };
  console.log("Sword World 2.5 | Initializing");
  initializePowerTableCatalog();

  // Register the system's ActiveEffect subtype data model (T1.2). The subtype
  // "sw25Effect" is declared in system.json documentTypes; this registration
  // must happen at init, before any effect of the subtype can be created.
  Object.assign(CONFIG.ActiveEffect.dataModels, {
    sw25Effect: SW25EffectModel
  });

  // Effective values pipeline (T3.2): the single processing point for the
  // system's persistent effects inside the Actor preparation flow (DEC-28).
  installSw25EffectiveValues();

  // HP → DEFEATED status sync: one GM-side `updateActor` listener keeps the
  // native Foundry DEFEATED status aligned with HP (≤ 0 applied, > 0
  // removed) across every HP write path. Native status only — it never
  // creates `sw25Effect` documents and never enters the duration engine,
  // which keeps consuming `Combatant#isDefeated` untouched.
  initializeDefeatedStatusSync();

  // Unified HP/MP maximum persistence (DEC-28 extension): both maxima are
  // derived by module/rules/resources.mjs, persisted on the actor by
  // lifecycle hooks (never a render side effect) so the native token bar
  // attributes can use both resources, and the GM-side initial migration
  // repairs existing actors (missing/zero `system.mp.max`).
  initializeResourceMaxima();

  // Central stacking resolver (Bloque 4/T4.4): the production registration of
  // the versioned policy resolver (DEC-44). With it, EffectService.apply
  // consults the approved stacking policies before any write; suites that
  // never register a resolver keep the documented "accumulate" default.
  registerSw25StackingResolver(resolveSw25Stacking);

  // Keep the system stylesheet after Foundry's core theme styles. Foundry V14
  // otherwise allows core form/button rules to win depending on load order.
  const stylesheetPath = "systems/sw25-taka/styles/sw25.css";
  const existingStylesheet = document.querySelector(`link[data-sw25-stylesheet]`);
  if (!existingStylesheet) {
    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = stylesheetPath;
    stylesheet.dataset.sw25Stylesheet = "true";
    document.head.appendChild(stylesheet);
  }

  CONFIG.Actor.trackableAttributes = {
    character: {
      bar: ["hp", "mp"],
      value: ["xp.total", "currency.gamels"]
    },
    monster: { bar: [], value: ["level", "initiative"] },
    npc: { bar: [], value: [] },
    fellow: { bar: [], value: [] }
  };

  foundry.documents.collections.Actors.unregisterSheet("core", foundry.appv1.sheets.ActorSheet);
  foundry.documents.collections.Actors.registerSheet("sw25-taka", SW25ActorSheet, {
    types: ["character"],
    makeDefault: true
  });
  foundry.documents.collections.Actors.registerSheet("sw25-taka", SW25MonsterSheet, {
    types: ["monster"],
    makeDefault: true
  });
  foundry.documents.collections.Actors.registerSheet("sw25-taka", SW25NPCSheet, {
    types: ["npc"],
    makeDefault: true
  });
  foundry.documents.collections.Actors.registerSheet("sw25-taka", SW25FellowSheet, {
    types: ["fellow"],
    makeDefault: true
  });

  foundry.documents.collections.Items.unregisterSheet("core", foundry.appv1.sheets.ItemSheet);
  foundry.documents.collections.Items.registerSheet("sw25-taka", SW25ItemSheet, {
    types: ["race", "class", "feat", "ability", "weapon", "armour", "skill", "spell", "equipment"],
    makeDefault: true
  });

  game.settings.register("sw25-taka", "standardScenesCreated", {
    scope:"world",
    config:false,
    type:Boolean,
    default:false
  });
  // Monster Knowledge Registry (module/knowledge/): schema v2 store. Only the
  // registry service writes this setting.
  game.settings.register("sw25-taka", "mkRegistry", {
    scope:"world",
    config:false,
    type:Object,
    default:{}
  });

  // Game Rules: Enforce Strict Combat Preparation Rules
  //
  // `config: false` keeps the setting registered (so the Game Rules submenu
  // can read/write it) without listing it as a loose entry in the general
  // settings list outside the three menus. It only lives inside Game Rules.
  game.settings.register("sw25-taka", "enforceStrictCombatPreparationRules", {
    name: "Enforce Strict Combat Preparation Rules",
    hint: "When enabled, during Combat Preparation only spells marked △ can be cast via the special Combat Preparation modality, and Major Action is blocked.",
    scope: "world",
    config: false,
    type: Boolean,
    default: false,
    restricted: true
  });

  // Game Rules: Enforce Action Restrictions (Phase 5 enforcement)
  //
  // Read by module/effects/restrictions.mjs (sw25ActionRestrictionsEnabled):
  // when enabled, conditions and effect `system.restriction` payloads block
  // casting, attacks, actions and movement, with notices and a GM override.
  // Same submenu-only pattern as the strict Combat Preparation toggle above.
  game.settings.register("sw25-taka", "enforceActionRestrictions", {
    name: "Enforce Action Restrictions",
    hint: "When enabled, conditions and effect restrictions block casting, attacks, actions and movement (with notices and a GM override).",
    scope: "world",
    config: false,
    type: Boolean,
    default: true,
    restricted: true
  });

  // Game Rules: Enforce Zone Notices (Phase 6 zones, Task 10)
  //
  // Read by module/zones/zone-notices.mjs (sw25ZoneNoticesSettingEnabled):
  // when enabled, cast resolution posts soft zone advisories — spell range
  // and line of fire against the scene's three areas. Advisories only,
  // NEVER a block. Same submenu-only pattern as the Phase 5 toggle above.
  game.settings.register("sw25-taka", "enforceZoneNotices", {
    name: "Enforce Zone Notices",
    hint: "When enabled, cast resolution posts soft zone advisories — spell range and line of fire against the scene's areas (advisories only; nothing is ever blocked).",
    scope: "world",
    config: false,
    type: Boolean,
    default: true,
    restricted: true
  });

  // Game Rules submenu: dedicated section in Configure Settings →
  // Sword World 2.5 → "Game Rules". Foundry V14 does not group settings
  // under arbitrary headings, so a registerMenu submenu is the supported way
  // to give game-rule toggles their own heading.
  game.settings.registerMenu("sw25-taka", "gameRules", {
    name: "Game Rules",
    label: "Game Rules",
    hint: "Configure global game rules such as strict Combat Preparation enforcement.",
    icon: "fa-solid fa-gavel",
    type: GameRulesApp,
    restricted: true
  });

  // Effects configurator: independent GM-only top-level menu for configured
  // effect tools. This does not alter the Game Rules menu or its behaviour.
  game.settings.registerMenu("sw25-taka", "effects", {
    name: "Effects",
    label: "Effects",
    hint: "Create, preview and test configured effects.",
    icon: "fa-solid fa-hand-sparkles",
    type: EffectsApp,
    restricted: true
  });

  // Monster Knowledge Manager menu (F3): opens the GM-only registry
  // management window from Configure Settings → Sword World 2.5.
  game.settings.registerMenu("sw25-taka", "mkRegistryManager", {
    name: "Monster Knowledge Manager",
    label: "MKM",
    hint: "Manage Monster Knowledge discoveries by session and campaign.",
    icon: "fa-solid fa-book-open",
    type: MKRegistryManagerApp,
    restricted: true
  });

  // Phase 6 zones (T7): the Fire Wall crossing detector. It MUST register
  // immediately BEFORE registerSw25MovementRestrictions() below: Hooks.call
  // stops at the first listener returning `false`, so if the Phase 5 gate ran
  // first, its rejection (immobile block, clamp) would swallow the crossing
  // detector for the very movements that cross a wall. The detector itself
  // never blocks (CR II p. 172: Fire Wall never prevents passage) - the
  // handler is synchronous and always returns undefined.
  sw25RegisterBarrierCrossing();

  // Phase 5 enforcement (T6): movement restrictions. The preMoveToken gate
  // (immobile hard block, limited clamp, GM override, re-issue guard option)
  // is registered exactly once, here at init — before any scene interaction.
  // The gate reads the enforceActionRestrictions setting (registered above)
  // lazily inside the query service, so registration carries no dependency.
  registerSw25MovementRestrictions();

  // Phase 6 zones (T3): the game.sw25.zones namespace - the GM apply tool's
  // sw25ApplyZoneTemplate plus the scene-level query surface for macros and
  // the spell machinery (membership is template-gated; see zone-ui.mjs).
  sw25RegisterZoneApi();

  // Phase 7 entities (T4): the game.sw25.entities namespace - the scene
  // temple-point reader (Escape's destination) and the summon-owners query.
  // The write tool is the GM scene-directory entry registered on ready below.
  sw25RegisterEntityApi();
  sw25RegisterEntityLifecycleHooks();
});

Hooks.on("preCreateActor", actor => {
  if (actor.type === "character") actor.updateSource({ "prototypeToken.actorLink":true });
});

Hooks.on("preCreateToken", token => {
  const actor = token.actor ?? game.actors.get(token.actorId);
  if (actor?.type === "character") token.updateSource({ actorLink:true });
});

Hooks.once("ready", initializeSideInitiative);
Hooks.once("ready", initializeDamageApplication);
Hooks.once("ready", initializeSpellEffects);
Hooks.once("ready", initializeEvasionChallenges);
Hooks.once("ready", initializeRecoveryItems);
Hooks.once("ready", initializeSpellHealing);
Hooks.once("ready", initializeSpellCostFlows);
Hooks.once("ready", initializeClassGrants);
Hooks.once("ready", initializeStandardScenes);
Hooks.once("ready", initializeConcealedMainSection);
Hooks.once("ready", initializeTokenVisualOverride);
// Phase 9 (M16): canonical concealment states on the token HUD palette —
// CONFIG.statusEffects registration + Actor#toggleStatusEffect interception
// routing through the EffectService state operations (module header comment).
Hooks.once("ready", registerSw25TokenConcealmentStates);
Hooks.once("ready", initializeMonsterKnowledgeRegistry);
Hooks.once("ready", initializeMonsterKnowledgeRelay);
// EffectService (T2.1): write guards for the system's sw25Effect subtype.
// Effect relay (T2.2): player -> GM transport for persistent effect writes.
// Both are wired separately from the Monster Knowledge relay (functional
// separation required by DEC-36); they register on the same shared socket
// channel but dispatch by their own `effect-*` actions.
Hooks.once("ready", initializeEffectService);
Hooks.once("ready", () => {
  initializeEffectRelay();
  // Phase 7 entities (T6): player->GM transport for entity operations
  // (summon creation) over the same shared system socket.
  initializeEntityRelay();
});
// Phase 3: combat entry brings the participants' unified NON-COMBAT time
// counters (minutes/hours/days) into combat tracking. The window asks whether
// each pre-existing effect is still active (never a silent assumption) and
// EffectService performs the conversion/removal with GM authority. Registered
// in this composition root so the service stays UI-free; GM-gated inside the
// handler. combatStart fires on the initiating client before the database
// update, and an async listener does not block that update.
Hooks.once("ready", () => {
  Hooks.on("combatStart", combat => {
    handleSw25CombatStart(combat).catch(error => {
      console.warn("[SW25 Combat Duration] Combat-entry duration handling failed.", error);
    });
  });
});
// Configured effect entries: document-level drag transport for the draggable
// entries embedded in content descriptions (drop targets are bound per sheet).
Hooks.once("ready", initializeSw25ConfiguredEffects);
// F2-T2 consumer integration: open monster sheets repaint their Weak Point
// indicator when the Monster Knowledge Registry setting changes on this client.
Hooks.once("ready", initializeMonsterSheetKnowledgeSync);
// Portrait resource gauges (Light character sheet): draws the HP/MP arcs
// around the portrait frame and wires the discrete logo toggle that switches
// between the rectangular frame and the circular medallion variants.
Hooks.once("ready", initializePortraitGauges);

Hooks.on("renderItemDirectory", (_application, html) => {
  if (!game.user.can("ITEM_CREATE")) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root || root.querySelector("[data-sw25-directory-import]")) return;
  const actions = root.querySelector(".header-actions") || root.querySelector(".directory-header");
  if (!actions) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "sw25-directory-import";
  button.dataset.sw25DirectoryImport = "true";
  button.innerHTML = '<i class="fas fa-file-import"></i> Import SW2.5 Item';
  button.title = "Import an item from the Sword World 2.5 Reference Wiki";
  button.addEventListener("click", event => {
    event.preventDefault();
    SW25Importer.open(null);
  });
  actions.append(button);
});

// GM-only "Import Monster" entry point on the Actors directory. Opens the
// existing monster import selection interface and creates a new Actor from the
// imported data, which then appears in the Actors directory automatically.
Hooks.on("renderActorDirectory", (_application, html) => {
  if (!game.user.isGM) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root || root.querySelector("[data-sw25-directory-import-monster]")) return;
  const actions = root.querySelector(".header-actions") || root.querySelector(".directory-header");
  if (!actions) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "sw25-directory-import-monster";
  button.dataset.sw25DirectoryImportMonster = "true";
  button.innerHTML = '<i class="fas fa-file-import"></i> Import Monster';
  button.title = "Import a monster from the Sword World 2.5 Reference Wiki as a new Actor";
  button.addEventListener("click", event => {
    event.preventDefault();
    SW25Importer.openMonsterImport();
  });
  actions.append(button);
});

// Phase 6 zones (T3): GM-only "Apply SW25 zones" entry in the scene
// directory's context menu. v14 (ApplicationV2 directories): the hook is
// getSceneContextOptions, fired as (sceneDirectory, menuItems) when a Scene
// entry menu is built (DocumentDirectory._createContextMenus); the entry
// resolves the clicked scene from the directory element at click time.
// Registered on ready per the plan; the entry itself is GM-gated through its
// visible condition.
Hooks.once("ready", () => {
  Hooks.on("getSceneContextOptions", (_sceneDirectory, menuItems) => {
    menuItems.push(sw25ZoneContextMenuEntry());
    // Phase 7 entities (T4): GM-only "Set SW25 temple point" - Escape's
    // per-scene destination flag (CR III p. 140).
    menuItems.push(sw25TempleContextMenuEntry());
  });
});

Hooks.on("renderChatMessageHTML", (message, html) => {
  if (message.getFlag("sw25-taka", "naturalPowerAdded")) {
    const button = html.querySelector("[data-sw25-chat-action='add-natural-power']");
    if (button) {
      button.disabled = true;
      button.innerHTML = '<i class="fas fa-check"></i> MP Added';
    }
  }

  html.querySelectorAll("[data-sw25-chat-action='add-natural-power']").forEach(button => {
    button.addEventListener("click", async event => {
      event.preventDefault();
      const actor = game.actors.get(button.dataset.actorId);
      if (!actor?.isOwner) return ui.notifications.warn("You do not own the character receiving this MP.");
      if (message.getFlag("sw25-taka", "naturalPowerAdded")) return ui.notifications.warn("This Natural Power result has already been added.");
      button.disabled = true;
      await addNaturalPowerMP(actor, Number(button.dataset.mp || 0));
      await message.setFlag("sw25-taka", "naturalPowerAdded", true);
      button.innerHTML = '<i class="fas fa-check"></i> MP Added';
    });
  });

  html.querySelectorAll("[data-sw25-chat-action='register-automatic-failure']").forEach(button => {
    button.addEventListener("click", async event => {
      event.preventDefault();
      const actor = game.actors.get(button.dataset.actorId);
      if (!actor?.isOwner) return ui.notifications.warn("You do not own the character that rolled this Automatic Failure.");
      button.disabled = true;
      const registered = await registerAutomaticFailure(actor);
      button.innerHTML = registered ? '<i class="fas fa-check"></i> Registered' : '<i class="fas fa-times"></i> Not registered';
    });
  });

  html.querySelectorAll("[data-sw25-chat-action='roll-spell-damage']").forEach(button => {
    button.addEventListener("click", async event => {
      event.preventDefault();
      const actor = game.actors.get(button.dataset.actorId);
      const spell = actor?.items.get(button.dataset.itemId);
      const castingClass = actor?.items.get(button.dataset.classId);
      if (!actor || !spell || !castingClass) return ui.notifications.warn("The actor, spell, or casting class could not be found.");
      button.disabled = true;
      // Generic Power Table spell roll: shared with the weapon mechanism
      // (rules/spell-damage.rollSpellPowerTableDamage), including the Power
      // Table critical's additional roll through `roll-critical-damage`.
      // DEC-6: the cast card stamps the AUTHENTIC Spellcasting Value of the
      // cast on this button; it is transported as-is and never re-derived
      // from the damage roll. An absent attribute means no cast SV (a
      // damage roll posted outside a cast) and no value is fabricated.
      const rawSuccessValue = button.dataset.successValue;
      const rawPowerOverride = button.dataset.powerOverride;
      const rawCriticalOverride = button.dataset.criticalOverride;
      await rollSpellPowerTableDamage({
        actor,
        spell,
        castingClass,
        targetActorUuid: button.dataset.targetId || null,
        successValue: rawSuccessValue !== undefined && rawSuccessValue !== "" ? Number(rawSuccessValue) : null,
        powerOverride: rawPowerOverride !== undefined && rawPowerOverride !== "" ? Number(rawPowerOverride) : null,
        criticalOverride: rawCriticalOverride !== undefined && rawCriticalOverride !== "" ? Number(rawCriticalOverride) : null,
        mode: button.dataset.mode || null
      });
    });
  });

  html.querySelectorAll("[data-sw25-chat-action='roll-spell-healing']").forEach(button => {
    button.addEventListener("click", async event => {
      event.preventDefault();
      const actor = game.actors.get(button.dataset.actorId);
      const spell = actor?.items.get(button.dataset.itemId);
      const castingClass = actor?.items.get(button.dataset.classId);
      if (!actor || !spell || !castingClass) return ui.notifications.warn("The actor, spell, or casting class could not be found.");
      button.disabled = true;
      // Immortal Image (Abyss Breaker p. 24): the healing total is the Power
      // Table result plus Magic Power. The cast card stamps the authentic
      // Spellcasting Value; it travels as a record only and is never used in
      // the healing formula (DEC-6: the SV is never re-derived here).
      const rawSuccessValue = button.dataset.successValue;
      await rollSpellPowerTableHealing({
        actor,
        spell,
        castingClass,
        targetActorUuid: button.dataset.targetId || null,
        successValue: rawSuccessValue !== undefined && rawSuccessValue !== "" ? Number(rawSuccessValue) : null
      });
    });
  });

  html.querySelectorAll("[data-sw25-chat-action='roll-critical-damage']").forEach(button => {
    button.addEventListener("click", async event => {
      event.preventDefault();
      const actor = game.actors.get(button.dataset.actorId);
      const item = actor?.items.get(button.dataset.itemId);
      if (!actor || !item) return ui.notifications.warn("The actor or item could not be found.");
      // Spells reuse the SAME accumulated-power mechanism as weapons: a
      // Power Table critical grants another full table roll through this
      // shared chat action. No parallel spell implementation exists.
      if (item.type === "spell") {
        button.disabled = true;
        const rawSuccessValue = button.dataset.successValue;
        await rollSpellPowerTableDamage({
          actor,
          spell: item,
          castingClass: actor.items.get(button.dataset.classId),
          accumulatedPower: Number(button.dataset.accumulatedPower ?? 0),
          targetActorUuid: button.dataset.targetId || null,
          successValue: rawSuccessValue !== undefined && rawSuccessValue !== "" ? Number(rawSuccessValue) : null
        });
        return;
      }
      const weapon = item;
      const attackingClass = resolveAttackingClass(actor, weapon, button.dataset.classId);
      if (!attackingClass) {
        ui.notifications.warn("The actor, weapon, or attacking class could not be found.");
        return;
      }
      if (weapon.system?.artificerPowered) return ui.notifications.info("Gun damage is rolled through its bullet spell.");
      button.disabled = true;
      await rollWeaponDamage({
        actor,
        weapon,
        attackingClass,
        accumulatedPower: Number(button.dataset.accumulatedPower ?? 0),
        combatStyleId: button.dataset.combatStyleId ?? null,
        targetActorUuid: button.dataset.targetId ?? null
      });
    });
  });

  html.querySelectorAll("[data-sw25-chat-action='roll-weapon-damage']").forEach(button => {
    button.addEventListener("click", async event => {
      event.preventDefault();
      const card = event.currentTarget.closest(".sw25-chat-card");
      const actor = game.actors.get(card?.dataset.actorId);
      const weapon = actor?.items.get(card?.dataset.itemId);
      if (!actor || !weapon) {
        ui.notifications.warn("The weapon or actor could not be found.");
        return;
      }
      if (weapon.system?.artificerPowered) return ui.notifications.info("Gun damage is rolled through its bullet spell.");

      const formula = weapon.system.damageFormula || "2d6";
      try {
        const roll = await new Roll(formula).evaluate();
        await roll.toMessage({
          speaker: ChatMessage.getSpeaker({ actor }),
          flavor: `${weapon.name} Damage — Power ${Number(weapon.system.power ?? 0)}, Critical ${Number(weapon.system.critical ?? 10)}`
        });
      } catch (error) {
        console.error("Sword World 2.5 | Invalid weapon damage formula", error);
        ui.notifications.error(`Invalid damage formula: ${formula}`);
      }
    });
  });

  html.querySelectorAll("[data-sw25-chat-action='roll-monster-knowledge-request']").forEach(button => {
    button.addEventListener("click", async event => {
      event.preventDefault();
      const monsterUuid = button.dataset.mkMonsterUuid;
      let monster = null;
      if (typeof fromUuid === "function") {
        monster = await fromUuid(monsterUuid);
      } else {
        monster = game.actors.get(monsterUuid);
      }
      if (!monster || monster.type !== "monster") {
        ui.notifications.warn("The target monster could not be found.");
        return;
      }
      const roller = findMonsterKnowledgeRoller();
      if (!roller.actor) {
        ui.notifications.warn(roller.status === "ambiguous"
          ? "Select exactly one character token to make this Monster Knowledge roll."
          : "No active character assigned. Assign a character or select one character token first.");
        return;
      }
      await rollMonsterKnowledge({
        actor: roller.actor,
        targetMonster: monster,
        shiftKey: Boolean(event.shiftKey)
      });
    });
  });

  html.querySelectorAll("[data-target]").forEach(button => {
    button.addEventListener("click", event => {
      const target = event.currentTarget.dataset.target;
      const detail = document.getElementById(target);
      if (detail) {
        const hidden = detail.style.display === "none";
        detail.style.display = hidden ? "block" : "none";
      }
    });
  });
});
