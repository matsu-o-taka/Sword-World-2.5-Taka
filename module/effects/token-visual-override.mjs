// Token visual override (2026-11-30): a PURELY VISUAL token image swap driven
// by the sw25Effect lifecycle. Feasibility report:
// reports/sw25-taka/2026-11-30-token-swap-feasibility-report.md (pattern: state original
// in the document flags + symmetric apply/revert, like dnd5e's transform).
//
// Scope (user decision 2026-11-30):
//   - ONLY the active token of the character on the viewed canvas. Tokens of
//     the same actor on other scenes are NOT managed.
//   - Visual only: no attribute/class/HP/MP change, no `actor.img`, no
//     `prototypeToken` write, no mechanic-catalog association (the spell keeps
//     `mechanics: []` in the bindings; the registry entry in
//     SPELL_EFFECT_CHANGES is a duration-only anchor with `changes: []`).
//
// Lifecycle wiring (Foundry v14 document hooks):
//   - `createActiveEffect`: an sw25Effect carrying the flag applies the
//     override image to the actor's active token. The flag (with the ORIGINAL
//     texture) is stamped ONCE by the cast flow, at creation time.
//   - `deleteActiveEffect`: restores the original texture — this single hook
//     covers BOTH expiry (the duration engine removes the effect through
//     removeSw25Effect, DEC-36) and manual early deletion, because every
//     sw25Effect deletion goes through effect.delete().
//   - `canvasReady` / `createToken`: while the effect is still active, re-apply
//     the override if the token no longer shows it (e.g. the token was
//     re-created on a scene change). The stored originalSrc is NEVER touched
//     by a re-application.
//
// Safety rules:
//   - Restore only when the token still shows the override image: a manual
//     (GM) image change made during the transformation is never overwritten.
//   - Apply/re-apply only when the current texture differs from the override.
//   - Token writes need ownership: the hook fires on every client, so the
//     token owner applies it and the GM is the fallback; failures are warned,
//     never thrown into the document lifecycle.

import { canonicalSpellName } from "../rules/spell-data.mjs";
import { SW25_EFFECT_SUBTYPE } from "./effect-model.mjs";

export const TOKEN_VISUAL_OVERRIDE_SCOPE = "sw25-taka";
export const TOKEN_VISUAL_OVERRIDE_KEY = "tokenVisualOverride";

/**
 * Spells whose persistent component also swaps the caster's active token
 * image. Keys are canonical spell keys (⏩/△ stripped, case-folded).
 * Values are system-relative asset paths served by Foundry's web server to
 * every connected client (systems/sw25-taka/assets/...).
 */
export const SPELL_TOKEN_VISUAL_OVERRIDES = new Map([
  // Magus Arts p. 117: the caster takes the form of a pigeon for 3 Hours.
  // The form change itself stays GM-managed; this is the visual token only.
  ["pigeon form", "systems/sw25-taka/assets/tokens/pigeon.png"]
]);

/**
 * The override image registered for a spell, or null.
 * @param {string} spellName - Authored spell name.
 * @returns {string|null}
 */
export function tokenVisualOverrideFor(spellName) {
  const key = canonicalSpellName(spellName ?? "").name.trim().toLocaleLowerCase();
  return SPELL_TOKEN_VISUAL_OVERRIDES.get(key) ?? null;
}

/**
 * The override flag stored on an sw25Effect, or null when absent/invalid.
 * @param {object} effect - ActiveEffect document.
 * @returns {{src: string, originalSrc: string|null}|null}
 */
export function getTokenVisualOverrideFlag(effect) {
  const flag = effect?.flags?.[TOKEN_VISUAL_OVERRIDE_SCOPE]?.[TOKEN_VISUAL_OVERRIDE_KEY];
  if (!flag || typeof flag !== "object" || Array.isArray(flag)) return null;
  if (typeof flag.src !== "string" || flag.src.trim() === "") return null;
  return {
    src: flag.src,
    originalSrc: typeof flag.originalSrc === "string" && flag.originalSrc !== "" ? flag.originalSrc : null
  };
}

/**
 * The active canvas token (placeable) of an actor on the viewed scene.
 * @param {object} actor
 * @returns {object|null}
 */
function findActiveToken(actor) {
  if (!actor) return null;
  const placeables = globalThis.canvas?.tokens?.placeables ?? [];
  return placeables.find(token => {
    const tokenActor = token?.actor;
    return tokenActor && (tokenActor === actor || tokenActor.id === actor.id || tokenActor.uuid === actor.uuid);
  }) ?? null;
}

function tokenDocumentOf(token) {
  return token?.document ?? token ?? null;
}

/**
 * Write the token texture through the TokenDocument. Foundry v14 removed the
 * `update` proxy from the placeable Token object: the document is the only
 * writable handle (verified live; the placeable throws "token.update is not a
 * function"). The placeable fallback is kept for plain test doubles.
 * @param {object} token - Token placeable or TokenDocument.
 * @param {string} src - New texture path.
 * @returns {Promise<void>}
 */
async function writeTokenTexture(token, src) {
  const doc = tokenDocumentOf(token);
  if (typeof doc?.update === "function") {
    await doc.update({ "texture.src": src });
    return;
  }
  if (typeof token?.update === "function") {
    await token.update({ "texture.src": src });
    return;
  }
  throw new Error("The token does not support texture updates.");
}

/**
 * The texture path a token currently PERSISTS. Foundry v14 keeps the prepared
 * `document.texture` model stale after `document.update({ "texture.src": ... })`:
 * only `_source` (and `toObject()`) reflect the new image until the document is
 * re-initialized (verified live 2026-12-01). Comparisons MUST use the source,
 * otherwise a restore would see the old image and be skipped.
 * @param {object} token - Token placeable or TokenDocument.
 * @returns {string|null}
 */
function tokenTextureSrc(token) {
  const doc = tokenDocumentOf(token);
  const source = doc?._source?.texture?.src;
  if (typeof source === "string" && source !== "") return source;
  const prepared = doc?.texture?.src;
  return typeof prepared === "string" && prepared !== "" ? prepared : null;
}

/**
 * The texture the token would show without the override: the token's own
 * `texture.src` when set (not a wildcard/random image), else the actor's
 * `prototypeToken.texture.src`.
 * @param {object} actor
 * @param {object|null} token
 * @returns {string|null}
 */
function originalTextureSrc(actor, token) {
  const own = tokenTextureSrc(token);
  if (own) return own;
  const proto = actor?.prototypeToken?.texture?.src;
  return typeof proto === "string" && proto !== "" ? proto : null;
}

/**
 * Build the flags object to stamp on the freshly created persistent component.
 * Called ONCE per cast, at creation time: the original texture is captured
 * from the actor's active token (or its prototypeToken) and stored in the
 * flag; re-applications later never overwrite it.
 * @param {object} actor - The actor receiving the effect.
 * @param {string} spellName - Authored spell name.
 * @returns {object|null} `{ "sw25-taka": { tokenVisualOverride: {...} } }` or null.
 */
export function tokenVisualOverrideFlagsFor(actor, spellName) {
  const src = tokenVisualOverrideFor(spellName);
  if (!src) return null;
  const token = findActiveToken(actor);
  return {
    [TOKEN_VISUAL_OVERRIDE_SCOPE]: {
      [TOKEN_VISUAL_OVERRIDE_KEY]: { src, originalSrc: originalTextureSrc(actor, token) }
    }
  };
}

/**
 * Set the override image on the actor's active token (only when it differs).
 * @param {object} actor
 * @param {string} src
 * @returns {Promise<boolean>} true when the token shows `src` afterwards.
 */
async function setActiveTokenTexture(actor, src) {
  const token = findActiveToken(actor);
  if (!token) return false;
  if (tokenTextureSrc(token) === src) return true;
  try {
    await writeTokenTexture(token, src);
    return true;
  } catch (error) {
    console.warn(`Sword World 2.5 | Could not set the token image of ${actor?.name ?? "the actor"} to "${src}": ${String(error?.message ?? error)}`);
    return false;
  }
}

/**
 * Apply the override image to the actor's active token.
 * @param {object} actor
 * @param {{src: string, originalSrc: string|null}} flag
 * @returns {Promise<boolean>}
 */
export async function applyTokenVisualOverride(actor, flag) {
  if (!actor || !flag) return false;
  return setActiveTokenTexture(actor, flag.src);
}

/**
 * Restore the original texture on the actor's active token. The restore is
 * SKIPPED when the token no longer shows the override image: a manual (GM)
 * change made during the transformation is never overwritten.
 * @param {object} actor
 * @param {{src: string, originalSrc: string|null}} flag
 * @returns {Promise<boolean>}
 */
export async function restoreTokenVisualOverride(actor, flag) {
  if (!actor || !flag) return false;
  if (!flag.originalSrc) return false;
  const token = findActiveToken(actor);
  if (!token) return false;
  if (tokenTextureSrc(token) !== flag.src) return false;
  try {
    await writeTokenTexture(token, flag.originalSrc);
    return true;
  } catch (error) {
    console.warn(`Sword World 2.5 | Could not restore the original token image of ${actor?.name ?? "the actor"}: ${String(error?.message ?? error)}`);
    return false;
  }
}

/**
 * Re-apply the override on ONE token when its actor still has an active
 * sw25Effect carrying the flag and the token no longer shows the override
 * image. The stored originalSrc is never modified.
 * @param {object} token - Token placeable.
 * @returns {Promise<boolean>}
 */
export async function reapplyTokenVisualOverrideForToken(token) {
  const actor = token?.actor;
  if (!actor?.effects || !token) return false;
  let applied = false;
  for (const effect of actor.effects) {
    if (effect?.type !== SW25_EFFECT_SUBTYPE || effect?.disabled) continue;
    const flag = getTokenVisualOverrideFlag(effect);
    if (!flag || tokenTextureSrc(token) === flag.src) continue;
    try {
      await writeTokenTexture(token, flag.src);
      applied = true;
    } catch (error) {
      console.warn(`Sword World 2.5 | Could not re-apply the token image override to a token of ${actor?.name ?? "the actor"}: ${String(error?.message ?? error)}`);
    }
  }
  return applied;
}

/**
 * Re-apply the overrides of every token on the viewed canvas whose actor has
 * an active flagged sw25Effect (scene change / re-created token coverage).
 * @returns {Promise<void>}
 */
export async function reapplyTokenVisualOverridesOnCanvas() {
  const placeables = globalThis.canvas?.tokens?.placeables ?? [];
  for (const token of placeables) {
    await reapplyTokenVisualOverrideForToken(token);
  }
}

/**
 * Wire the sw25Effect lifecycle hooks (v14 document hooks). Registered from
 * sw25.mjs on `ready`.
 */
export function initializeTokenVisualOverride() {
  // Apply on creation (cast flow or GM-created effect carrying the flag).
  // The handlers RETURN the promise so tests (and any caller) can await the
  // visual write; Hooks.callAll itself ignores return values in production.
  Hooks.on("createActiveEffect", effect => {
    if (effect?.type !== SW25_EFFECT_SUBTYPE) return;
    const flag = getTokenVisualOverrideFlag(effect);
    if (!flag) return;
    const actor = effect.parent;
    if (!actor) return;
    return applyTokenVisualOverride(actor, flag);
  });
  // Restore on deletion — covers expiry AND manual early removal, because
  // every sw25Effect deletion goes through effect.delete() (DEC-36 guard).
  Hooks.on("deleteActiveEffect", effect => {
    if (effect?.type !== SW25_EFFECT_SUBTYPE) return;
    const flag = getTokenVisualOverrideFlag(effect);
    if (!flag) return;
    const actor = effect.parent;
    if (!actor) return;
    return restoreTokenVisualOverride(actor, flag);
  });
  // Re-apply while the effect is active: canvas (re)build and new tokens.
  Hooks.on("canvasReady", () => reapplyTokenVisualOverridesOnCanvas());
  Hooks.on("createToken", token => reapplyTokenVisualOverrideForToken(token));
  console.log("[SW25 Token Visual Override] lifecycle hooks registered");
}
