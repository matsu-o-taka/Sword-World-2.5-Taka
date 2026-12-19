// Escape relocation service (CR III p. 140).
// The spell ignores walls/barriers: it updates the TokenDocument directly at
// the GM-marked temple point, with no pathfinding or movement restrictions.

import { canonicalSpellName } from "../rules/spell-data.mjs";
import { sw25TempleOf } from "./temple-point.mjs";

function noticeDefault(message) {
  try {
    globalThis.ui?.notifications?.warn?.(message);
  } catch {
    // Headless clients have no notification service.
  }
}

function escapeName(target) {
  return String(target?.name ?? target?.id ?? "Target");
}

function targetKey(target) {
  return target?.uuid ?? target?.id ?? target;
}

function tokenFor(target) {
  try {
    return target?.getActiveTokens?.(false, true)?.[0] ?? null;
  } catch {
    return null;
  }
}

async function postNarrationDefault(content, actor = null) {
  const create = globalThis.ChatMessage?.create;
  if (typeof create !== "function") return false;
  await create({
    content,
    speaker: typeof globalThis.ChatMessage?.getSpeaker === "function"
      ? globalThis.ChatMessage.getSpeaker({ actor })
      : undefined
  });
  return true;
}

export function sw25EscapeCastForSpell(name) {
  return canonicalSpellName(name).name.trim().toLowerCase() === "escape";
}

export async function sw25EscapePreCastAdvisory({ actor, spell, scene = null } = {}, env = {}) {
  if (!sw25EscapeCastForSpell(spell?.name)) return { temple: null, notified: false };
  let resolvedScene = scene;
  if (!resolvedScene) {
    try {
      resolvedScene = await env?.sceneOf?.(actor)
        ?? actor?.getActiveTokens?.(false, true)?.[0]?.scene
        ?? actor?.getActiveTokens?.(false, true)?.[0]?.parent
        ?? null;
    } catch {
      resolvedScene = null;
    }
  }
  const temple = (env?.templeOf ?? sw25TempleOf)(resolvedScene);
  if (temple) return { temple, notified: false };
  const notify = env?.notice ?? noticeDefault;
  notify("Escape: no temple point is marked on this scene — the target will not be relocated. (GM: Set SW25 temple point from the scene directory.)");
  return { temple: null, notified: true };
}

export async function sw25DispatchEscapeCast({
  actor,
  spell,
  targetResults = [],
  scene = null,
  casterToken = null
} = {}, env = {}) {
  const templeOf = env?.templeOf ?? sw25TempleOf;
  const notify = env?.notice ?? noticeDefault;
  const postNarration = env?.postNarration
    ?? (message => postNarrationDefault(message, actor));
  const updateToken = env?.updateToken
    ?? ((token, data) => token.update(data, { animate: false }));
  const moved = [];
  const skipped = [];
  const seen = new Set();
  const eligible = [];
  for (const result of targetResults ?? []) {
    const target = result?.target;
    if (!target || result.resisted || result.excluded) continue;
    const key = targetKey(target);
    if (seen.has(key)) continue;
    seen.add(key);
    eligible.push(target);
  }

  const firstToken = eligible.map(tokenFor).find(Boolean) ?? null;
  const resolvedScene = scene ?? casterToken?.scene ?? casterToken?.parent ?? firstToken?.parent ?? null;
  const temple = templeOf(resolvedScene);
  if (!temple) {
    for (const target of eligible) {
      skipped.push({ targetId: target.id ?? null, targetName: escapeName(target), reason: "no-temple" });
    }
    notify("Escape: no temple point is marked on this scene — no relocation occurs.");
    await postNarration("Escape — no temple point is marked on this scene; no relocation occurs.");
    return { moved, skipped, narrated: true };
  }

  for (const target of eligible) {
    const token = tokenFor(target);
    if (!token) {
      skipped.push({ targetId: target.id ?? null, targetName: escapeName(target), reason: "no-token" });
      notify(`Escape: ${escapeName(target)} has no token on this scene; Escape does not relocate it.`);
      continue;
    }
    const tokenDocument = token.document ?? token;
    const tokenScene = tokenDocument.parent ?? token.parent ?? resolvedScene;
    const grid = Number(tokenScene?.grid?.size ?? resolvedScene?.grid?.size ?? 100);
    const size = Number.isFinite(grid) && grid > 0 ? grid : 100;
    const halfW = (Number(tokenDocument.width) || 1) * size / 2;
    const halfH = (Number(tokenDocument.height) || 1) * size / 2;
    const data = { x: Number(temple.x) - halfW, y: Number(temple.y) - halfH };
    try {
      await updateToken(tokenDocument, data);
    } catch {
      skipped.push({ targetId: target.id ?? null, targetName: escapeName(target), reason: "update-failed" });
      notify(`Escape: ${escapeName(target)} could not be relocated.`);
      continue;
    }
    const targetId = target.id ?? target.uuid ?? null;
    const targetName = escapeName(target);
    moved.push({ targetId, targetName, tokenUuid: tokenDocument.uuid ?? token.uuid ?? null, x: data.x, y: data.y });
    try {
      await postNarration(`Escape — ${targetName} teleports to ${temple.name || "the marked temple point"}.`);
    } catch (error) {
      console.warn("[SW25 Escape] narration failed after relocation", error);
    }
  }
  return { moved, skipped, narrated: moved.length > 0 };
}
