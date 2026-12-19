// Sword World 2.5 - entity UI & API surface (Phase 7 Task 4).
//
// The user-facing slice of the entity layer:
//   - `sw25SummonersFor(actor)` answers "which active effects on this actor
//     own summoned documents?" (enabled sw25Effects whose `system.linked`
//     carries tokens or actors) for macros, sheets and the GM tools;
//   - `sw25RegisterEntityApi` exposes `{ templeOf, summonersFor }` under
//     `game.sw25.entities`, preserving every existing `game.sw25` key;
//   - `sw25RenderTempleDialog` is the GM's Set/Clear temple-point dialog
//     (DialogV2, ApplicationV2 - the established boundary-dialog pattern);
//   - `sw25TempleContextMenuEntry` is the scene-directory context entry that
//     opens it (mirrors the Phase 6 zone entry).
//
// The temple-point rule service lives in temple-point.mjs; this module only
// wires UI around it. All Foundry globals are read lazily and are injectable
// through env for headless tests.

import {
  sw25ClearTemplePoint,
  sw25TempleOf,
  sw25WriteTemplePoint
} from "./temple-point.mjs";

/** Local HTML escaper (headless-safe; never trusts flag/doc strings). */
function htmlEscape(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * The actor's effects in iteration order, tolerating every container shape
 * Foundry uses - Map, Array, or Collection with `contents` (the same
 * convention as module/effects/restrictions.mjs `actorEffectList`).
 * @param {object} actor
 * @returns {Array<object>}
 */
function actorEffectList(actor) {
  const effects = actor?.effects;
  if (effects instanceof Map) return [...effects.values()];
  if (Array.isArray(effects)) return effects;
  if (Array.isArray(effects?.contents)) return effects.contents;
  return [];
}

/**
 * List the actor's enabled effects that own summoned documents (Phase 7
 * summon lifecycle): every enabled `sw25Effect` whose `system.linked.actors`
 * or `.tokens` is non-empty. Scene structures only (walls/regions without
 * tokens/actors) are Phase 6 concerns and are not summoners. Pure: the
 * returned arrays are clones; each call returns fresh objects.
 * @param {object|null} actor
 * @returns {Array<{effectId: string, effectUuid: string|null, name: string,
 *   family: string|null, actors: string[], tokens: string[]}>}
 */
export function sw25SummonersFor(actor) {
  const summoners = [];
  for (const effect of actorEffectList(actor)) {
    if (!effect || effect.disabled === true) continue;
    const linked = effect?.system?.linked;
    if (!linked || typeof linked !== "object") continue;
    const tokens = Array.isArray(linked.tokens) ? [...linked.tokens] : [];
    const actors = Array.isArray(linked.actors) ? [...linked.actors] : [];
    if (tokens.length === 0 && actors.length === 0) continue;
    summoners.push({
      effectId: effect.id ?? null,
      effectUuid: typeof effect.uuid === "string" ? effect.uuid : null,
      name: typeof effect.name === "string" ? effect.name : "Unnamed effect",
      family: typeof effect.system?.family === "string" ? effect.system.family : null,
      actors,
      tokens
    });
  }
  return summoners;
}

/**
 * Register `game.sw25.entities = { templeOf, summonersFor }`, preserving
 * `game.sw25.zones` and every other existing key. Idempotent by assignment.
 * @param {object} [game] Defaults to the Foundry global; null is a no-op.
 */
export function sw25RegisterEntityApi(game = globalThis.game) {
  if (!game) return;
  game.sw25 = game.sw25 ?? {};
  game.sw25.entities = {
    templeOf: sw25TempleOf,
    summonersFor: sw25SummonersFor
  };
}

/**
 * Read the x/y/name fields from the dialog form (the DialogV2 callback's
 * `button.form.elements` contract, with a querySelector fallback for
 * headless/malformed DOM - the same tolerance the Summon Fairy pick uses).
 * @param {Event|null} _event
 * @param {{form?: object}|undefined} button
 * @returns {{x: number, y: number, name?: string}|null} The raw (unvalidated)
 *   point candidate, or null when no usable form is present.
 */
function readTempleForm(_event, button) {
  const form = button?.form ?? null;
  if (!form) return null;
  let elements = null;
  try {
    elements = form.elements ?? null;
  } catch {
    elements = null;
  }
  const read = name => {
    let raw;
    try {
      raw = elements?.[name]?.value;
    } catch {
      raw = undefined;
    }
    if (typeof raw !== "string" && typeof form.querySelector === "function") {
      try {
        raw = form.querySelector(`input[name="${name}"]`)?.value;
      } catch {
        raw = undefined;
      }
    }
    return typeof raw === "string" ? raw : undefined;
  };
  const rawX = read("x");
  const rawY = read("y");
  if (rawX === undefined || rawY === undefined) return null;
  const x = Number(rawX);
  const y = Number(rawY);
  const rawName = read("name");
  const name = typeof rawName === "string" && rawName.trim() !== "" ? rawName.trim() : undefined;
  return name !== undefined ? { x, y, name } : { x, y };
}

/**
 * The prefill coordinates for the dialog: the existing flag wins, else the
 * controlled token's center, else the scene center.
 * @param {object|null} scene
 * @returns {{x: number, y: number}}
 */
function prefillPoint(scene) {
  const flag = sw25TempleOf(scene);
  if (flag) return { x: flag.x, y: flag.y };
  const center = globalThis.canvas?.tokens?.controlled?.[0]?.center;
  if (center && Number.isFinite(Number(center.x)) && Number.isFinite(Number(center.y))) {
    return { x: Number(center.x), y: Number(center.y) };
  }
  const width = Number(scene?.width);
  const height = Number(scene?.height);
  return {
    x: Number.isFinite(width) ? width / 2 : 0,
    y: Number.isFinite(height) ? height / 2 : 0
  };
}

/**
 * Render the GM temple-point dialog (DialogV2.wait): numeric x/y fields and
 * an optional name, prefilled from the existing flag or the controlled token
 * center (scene center fallback); Save writes through the GM-gated service,
 * Clear unsets, Cancel dismisses. No dialog class available -> null.
 * @param {object|null} scene
 * @param {object} [env] { dialog?, isGM?, notice? }
 * @returns {Promise<unknown|null>}
 */
export async function sw25RenderTempleDialog(scene, env = {}) {
  const Dialog = env?.dialog ?? globalThis.foundry?.applications?.api?.DialogV2 ?? null;
  if (typeof Dialog?.wait !== "function") return null;
  const prefill = prefillPoint(scene);
  const flag = sw25TempleOf(scene);
  const content = `
<form class="sw25-temple-dialog">
  <p>Mark the scene's temple point (the destination Escape teleports to). Coordinates are the point's CENTER in scene pixels.</p>
  <label>X <input type="number" name="x" value="${prefill.x}" step="1"></label>
  <label>Y <input type="number" name="y" value="${prefill.y}" step="1"></label>
  <label>Name <input type="text" name="name" value="${htmlEscape(flag?.name ?? "")}" placeholder="optional"></label>
</form>`;
  return Dialog.wait({
    window: { title: `Set SW25 temple point - ${scene?.name ?? "Scene"}` },
    modal: true,
    rejectClose: false,
    content,
    buttons: [
      {
        action: "save",
        label: "Save",
        icon: "fa-solid fa-floppy-disk",
        default: true,
        callback: (event, button) => sw25WriteTemplePoint(scene, readTempleForm(event, button), env)
      },
      {
        action: "clear",
        label: "Clear",
        icon: "fa-solid fa-eraser",
        callback: () => sw25ClearTemplePoint(scene, env)
      },
      {
        action: "cancel",
        label: "Cancel",
        icon: "fa-solid fa-xmark",
        callback: () => null
      }
    ]
  });
}

/**
 * The v14 ContextMenuEntry adding "Set SW25 temple point" to the scene
 * directory. GM-gated through `visible`; the clicked scene is resolved from
 * the directory element (`li.dataset.entryId`) at click time - the same
 * convention as the Phase 6 zone entry.
 * @param {{id?: string}|null} [scene] The scene the entry applies to.
 * @returns {{label: string, icon: string, visible: () => boolean,
 *   onClick: (event: unknown, target: HTMLElement) => Promise<unknown>|undefined}}
 */
export function sw25TempleContextMenuEntry(scene = null) {
  return {
    label: "Set SW25 temple point",
    icon: "fa-solid fa-place-of-worship",
    visible: () => globalThis.game?.user?.isGM === true,
    onClick: (event, target) => {
      const targetScene = scene ?? globalThis.game?.scenes?.get(target?.dataset?.entryId);
      if (!targetScene) return;
      return sw25RenderTempleDialog(targetScene).catch((error) => {
        console.warn("Sword World 2.5 | The temple point dialog failed.", error);
      });
    }
  };
}
