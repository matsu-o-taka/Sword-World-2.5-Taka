// Inverse lifecycle for documents linked from sw25Effect.

import { removeSw25Effect, sw25WriteSw25EffectLinked } from "../effects/effect-service.mjs";
import { requestSw25EffectOperation } from "../effects/effect-relay.mjs";

export const SW25_LINKED_DOCUMENT_TYPES = Object.freeze(["Actor", "Token", "Wall", "Region"]);
const LINKED_KEYS = ["walls", "regions", "tokens", "actors"];
const handledTuples = new Set();
let hooksRegistered = false;

function toArray(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (Array.isArray(value.contents)) return value.contents;
  try {
    if (typeof value.values === "function") return [...value.values()];
    if (typeof value[Symbol.iterator] === "function") return [...value];
  } catch {
    // malformed collection
  }
  return [];
}

function enabledSw25Effect(effect) {
  return effect?.type === "sw25Effect" && effect.disabled !== true && effect?.system?.disabled !== true;
}

function actorsOf(env) {
  return toArray(env?.actors ?? globalThis.game?.actors);
}

export function sw25LinkedOwnersOf(documentUuid, env = {}) {
  if (!documentUuid) return [];
  const owners = [];
  for (const actor of actorsOf(env)) {
    for (const effect of toArray(actor?.effects)) {
      if (!enabledSw25Effect(effect)) continue;
      const linked = effect?.system?.linked;
      if (!linked || typeof linked !== "object") continue;
      for (const key of LINKED_KEYS) {
        if (Array.isArray(linked[key]) && linked[key].includes(documentUuid)) {
          owners.push({ actor, effect, key });
        }
      }
    }
  }
  return owners;
}

function escapeHTML(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export async function sw25PostLifecycleNotice({ actor, effect, message }, env = {}) {
  if (typeof env?.postChat === "function") {
    await env.postChat({ actor, effect, message });
    return;
  }
  const create = globalThis.ChatMessage?.create;
  if (typeof create !== "function") return;
  const users = toArray(globalThis.game?.users);
  const recipients = [];
  for (const [userId, level] of Object.entries(actor?.ownership ?? {})) {
    if (Number(level) < 3) continue;
    const user = users.find(candidate => candidate?.id === userId);
    if (user && user.isGM !== true) recipients.push(userId);
  }
  for (const user of users) {
    if (user?.isGM === true && !recipients.includes(user.id)) recipients.push(user.id);
  }
  await create({
    content: `<strong>SW25 lifecycle</strong>: ${escapeHTML(message)}`,
    whisper: recipients
  });
}

function defaultNoticePayload(actor, effect, document, key) {
  const kind = key === "tokens" ? "Token" : key === "actors" ? "Actor" : key === "walls" ? "Wall" : "Region";
  if (key === "tokens" || key === "actors") {
    return `Summon ended — its ${kind} was deleted; ${effect?.name ?? effect?.system?.family ?? "summon"} on ${actor?.name ?? "actor"} was removed.`;
  }
  return `Linked ${kind} was deleted; its link was removed from ${effect?.name ?? effect?.system?.family ?? "effect"}.`;
}

export async function sw25HandleLinkedDocumentPreDelete(document, env = {}) {
  try {
    const uuid = document?.uuid;
    if (!uuid) return;
    const owners = sw25LinkedOwnersOf(uuid, env);
    for (const { actor, effect, key } of owners) {
      const tuple = `${actor?.id ?? actor?.uuid ?? ""}:${effect?.id ?? ""}:${uuid}`;
      if (handledTuples.has(tuple)) continue;
      handledTuples.add(tuple);
      const isGM = env?.isGM ?? (globalThis.game?.user?.isGM === true);
      if (key === "tokens" || key === "actors") {
        try {
          if (isGM) {
            await (env?.removeEffect ?? removeSw25Effect)(actor, effect.id);
          } else {
            await (env?.requestRemove ?? requestSw25EffectOperation)(
              "remove",
              { actorUuid: actor.uuid, effectId: effect.id },
              { notify: false }
            );
          }
        } catch (error) {
          console.warn("[SW25 EntityLifecycle] summon removal failed", error);
        }
        const message = defaultNoticePayload(actor, effect, document, key);
        try {
          if (typeof env?.postNotice === "function") await env.postNotice({ actor, effect, document, key, message });
          else await sw25PostLifecycleNotice({ actor, effect, message }, env);
        } catch (error) {
          console.warn("[SW25 EntityLifecycle] lifecycle notice failed", error);
        }
        continue;
      }
      if (!isGM) continue;
      try {
        await (env?.writeLinked ?? sw25WriteSw25EffectLinked)(effect, current => {
          const next = { ...(current ?? {}) };
          const list = Array.isArray(next[key]) ? next[key] : [];
          const filtered = list.filter(id => id !== uuid);
          if (filtered.length === list.length) return undefined;
          next[key] = filtered;
          return next;
        });
        const message = defaultNoticePayload(actor, effect, document, key);
        if (typeof env?.postNotice === "function") await env.postNotice({ actor, effect, document, key, message });
        else await sw25PostLifecycleNotice({ actor, effect, message }, env);
      } catch (error) {
        console.warn("[SW25 EntityLifecycle] linked-document unlink failed", error);
      }
    }
  } catch (error) {
    console.warn("[SW25 EntityLifecycle] pre-delete handler failed", error);
  }
}

export function sw25RegisterEntityLifecycleHooks(env = {}) {
  if (hooksRegistered) return;
  const hooks = env?.hooks ?? globalThis.Hooks;
  if (!hooks || typeof hooks.on !== "function") return;
  hooksRegistered = true;
  for (const type of SW25_LINKED_DOCUMENT_TYPES) {
    hooks.on(`preDelete${type}`, document => {
      void sw25HandleLinkedDocumentPreDelete(document, env).catch(() => {});
    });
  }
}
