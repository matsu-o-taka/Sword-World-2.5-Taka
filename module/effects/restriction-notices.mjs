// Sword World 2.5 - restriction notice layer (Phase 5 enforcement, Task 3).
//
// The shared notice surface every enforcement path consumes (cast — Task 4,
// attack/feat — Task 5, movement — Task 6): each block posts a warn toast to
// the acting user AND a chat card whispered to the acting user + the GMs,
// naming the actor, the attempted action and the forbidding condition/effect
// (docs/superpowers/specs/2026-12-12-phase5-restrictions-enforcement-design.md
// §5-§6). No block may ever be silent, and a GM always gets a one-click
// override whose confirmation is logged as a PUBLIC chat note.
//
// Decoupling contract: this module does NOT import the restriction query
// service (module/effects/restrictions.mjs). The service's entries
// ({ facet, reason, sourceId, mode?, moveLimitMeters? }) are plain data; the
// enforcement hooks read the service and pass { actor, facet, reason, action }
// here — this layer only knows how to announce and how to ask.
//
// UI-framework independence (project rule): Foundry globals are accessed
// lazily through an injectable `env` bag — every exported function accepts an
// optional last argument and defaults each field to the real Foundry object.
// Node tests inject fakes and never stub globalThis.ui / ChatMessage / game /
// foundry; the default-env path needs a live client and is exercised in-world
// by the enforcement tasks.
//
// env contract (all fields optional):
//   - notify(message)         → warn toast;      default ui.notifications.warn
//   - createChatMessage(data) → chat post;       default ChatMessage.create(data)
//   - isGM()                  → boolean;         default game.user.isGM === true
//   - dialogConfirm(options)  → Promise<boolean> default
//                               foundry.applications.api.DialogV2.confirm(options)
//                               (options is the DialogV2.confirm payload —
//                               window title + content, rejectClose, modal —
//                               the project's established confirm shape)
//   - now()                   → epoch ms number; default Date.now
//   - userId                  → acting user id;  default game.user.id
//   - users                   → iterable of user stubs { id, isGM, active };
//                               default game.users (Collection-agnostic read,
//                               the module/knowledge/mk-relay.mjs convention).
//                               Only `isGM === true` users become whisper
//                               recipients — every GM user, active or not (an
//                               offline GM reads the whisper on return).
//
// Throttle: identical notices (same actor id + facet + action + reason) are
// emitted at most once per 5000 ms; the first always emits. Throttling only
// suppresses notice duplication — the BLOCK itself always applies and is the
// enforcement hook's decision, never this module's. The window is half-open:
// a repeat at exactly +5000 ms is already outside it. A FAILED chat leg
// clears the arm it set, so the next attempt re-emits (a transient chat
// failure never loses the whisper for the window).

const SW25_SYSTEM_ID = "sw25-taka";

const SW25_RESTRICTION_NOTICE_THROTTLE_MS = 5000;

// Module-local throttle log: notice key → last emit timestamp (epoch ms).
// Pruned lazily (only once it grows past the cap) so a long session cannot
// grow it without bound.
const sw25NoticeThrottleLog = new Map();

// ── Shared defaults and helpers ──────────────────────────────────────────────

// Warn toast, default env field. Headless-safe: without the Foundry `ui`
// global this is a no-op (the Node suite always injects notify instead).
function defaultNotify(message) {
  if (typeof ui === "undefined") return;
  ui?.notifications?.warn?.(message);
}

// Chat post, default env field. Returns the created Message document, or null
// when ChatMessage is unavailable (headless).
function defaultCreateChatMessage(data) {
  if (typeof ChatMessage === "undefined" || typeof ChatMessage?.create !== "function") return null;
  return ChatMessage.create(data);
}

// GM check, default env field. Fail-safe: without a live `game.user` this
// reports NOT a GM, so an override can never be granted by accident.
function defaultIsGM() {
  if (typeof game === "undefined") return false;
  return game?.user?.isGM === true;
}

// DialogV2.confirm wrapper, default env field — mirrors the project's
// established confirm usage (module/apps/effect-inspector.mjs). Without
// DialogV2 (headless) the question resolves as rejected.
async function defaultDialogConfirm(options) {
  const DialogV2 = typeof foundry === "undefined" ? null : foundry?.applications?.api?.DialogV2;
  if (typeof DialogV2?.confirm !== "function") return false;
  return (await DialogV2.confirm(options)) === true;
}

function defaultNow() {
  return Date.now();
}

function defaultUserId() {
  if (typeof game === "undefined") return null;
  return game?.user?.id ?? null;
}

// Collection-agnostic game.users read (the mk-relay convention): v14
// UserCollection iterates via values(); test/mocked environments may only
// expose filter()-style access.
function defaultUsers() {
  if (typeof game === "undefined") return [];
  const users = game?.users;
  if (typeof users?.values === "function") return [...users.values()];
  if (typeof users?.filter === "function") return users.filter(() => true) ?? [];
  return [];
}

// HTML-escape interpolated text for chat card content, mirroring the
// mk-relay/side-initiative convention (foundry.utils.escapeHTML when live,
// the same replacement map otherwise).
function escapeHtml(value) {
  const text = String(value ?? "");
  if (typeof foundry !== "undefined" && typeof foundry?.utils?.escapeHTML === "function") {
    return foundry.utils.escapeHTML(text);
  }
  return text.replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

// Display name for the blocked actor: its name, falling back to its id (and
// finally a fixed text) so the notice stays meaningful for unnamed stubs.
function actorDisplayName(actor) {
  const name = typeof actor?.name === "string" ? actor.name.trim() : "";
  if (name !== "") return name;
  return actor?.id != null ? `Actor ${actor.id}` : "Unknown actor";
}

// Whisper recipients for a block notice: the acting user id FIRST, then every
// GM user id, deduplicated in order (a GM acting themself appears once).
// An empty list (no known user ids) means "post nothing": a notice that must
// be whispered never falls back to public visibility.
function resolveWhisperRecipients(env, userId) {
  const whisper = [];
  if (typeof userId === "string" && userId !== "") whisper.push(userId);

  const users = env.users !== undefined ? [...(env.users ?? [])] : defaultUsers();
  const gmIds = users
    .filter(user => user?.isGM === true)
    .map(user => user.id)
    .filter(id => typeof id === "string" && id !== "");
  for (const id of gmIds) {
    if (!whisper.includes(id)) whisper.push(id);
  }
  return whisper;
}

// Lazy prune: once the log outgrows the cap, drop entries whose window has
// expired (they would re-emit anyway; fresh entries stay).
function pruneThrottleLog(now) {
  if (sw25NoticeThrottleLog.size <= 64) return;
  for (const [key, ts] of sw25NoticeThrottleLog) {
    if (now - ts >= SW25_RESTRICTION_NOTICE_THROTTLE_MS) sw25NoticeThrottleLog.delete(key);
  }
}

// ── Exports ──────────────────────────────────────────────────────────────────

/**
 * Report one enforcement block to the people who must know: a warn toast for
 * the acting user and a chat card whispered to the acting user + every GM
 * user, in the established system chat-card style (`sw25-chat-card`, as in
 * module/combat/side-initiative.mjs and module/knowledge/mk-relay.mjs). The
 * toast carries the forbidding reason; the card content names the actor, the
 * attempted action and the reason, with all interpolated text HTML-escaped.
 *
 * Identical notices (same actor id + facet + action + reason) are throttled
 * to once per 5000 ms (the first always emits). A thrown chat creation clears
 * the throttle arm so the next identical attempt re-emits. The BLOCK itself
 * always applies and stays the caller's decision — this function only
 * announces.
 *
 * @param {object} [entry] - The blocked attempt, plain data.
 * @param {object} [entry.actor] - Actor document or stub (`id`, `name`).
 * @param {string} [entry.facet] - Restricted facet (throttle key part).
 * @param {string} [entry.reason] - Human reason: the condition label +
 *   " (condition)" or the forbidding effect's name.
 * @param {string} [entry.action] - Attempted action as a verb phrase
 *   ("cast Sleep Cloud", "attack with Longsword", "move").
 * @param {object} [env] - Injectable environment (module header for the full
 *   contract): notify, createChatMessage, now, userId, users.
 * @returns {Promise<{posted: boolean, throttled: boolean}>} `posted` — the
 *   whispered chat card was created; `throttled` — an identical notice was
 *   emitted within the window, so nothing was emitted now. With no known
 *   whisper recipient the toast still fires but the chat post is skipped
 *   (`posted: false`): a whispered notice never falls back to public.
 */
export async function sw25ReportRestrictionBlock({ actor, facet, reason, action } = {}, env = {}) {
  const now = env.now?.() ?? Date.now();

  const actorId = actor?.id != null ? String(actor.id) : String(actor?.name ?? "?");
  const key = JSON.stringify([actorId, facet ?? "", action ?? "", reason ?? ""]);
  const last = sw25NoticeThrottleLog.get(key);
  if (last !== undefined && now - last < SW25_RESTRICTION_NOTICE_THROTTLE_MS) {
    return { posted: false, throttled: true };
  }
  sw25NoticeThrottleLog.set(key, now);
  pruneThrottleLog(now);

  // The toast carries the forbidding reason; the whispered card below names
  // actor, action and reason in full.
  (env.notify ?? defaultNotify)?.(reason);

  const userId = env.userId ?? defaultUserId();
  const whisper = resolveWhisperRecipients(env, userId);
  if (!whisper.length) return { posted: false, throttled: false };

  const actorName = escapeHtml(actorDisplayName(actor));
  const actionText = escapeHtml(action ?? "the action");
  const reasonText = escapeHtml(reason ?? "an active restriction");
  const content =
    `<div class="sw25-chat-card sw25-restriction-block">` +
    `<h3>Action Restricted</h3>` +
    `<p><strong>${actorName}</strong> cannot ${actionText} — blocked by <strong>${reasonText}</strong>.</p>` +
    `</div>`;

  let created = null;
  try {
    created = await (env.createChatMessage ?? defaultCreateChatMessage)({
      content,
      whisper,
      user: userId ?? undefined,
      flags: { [SW25_SYSTEM_ID]: { restrictionBlock: true } }
    });
  } catch (error) {
    // The chat leg failed: clear the arm this call set so the NEXT identical
    // attempt re-emits instead of being suppressed for the window — a thrown
    // chat creation must never lose the whisper for 5000 ms (the toast still
    // fired; only the arm is rolled back).
    sw25NoticeThrottleLog.delete(key);
    console.error("[SW25 Restriction Notices] could not post the block notice chat message", error);
  }
  return { posted: created != null, throttled: false };
}

/**
 * Offer the acting GM the one-click override for a block that has already
 * been reported through sw25ReportRestrictionBlock. Non-GM users resolve
 * `false` without ever being asked. A GM is shown a DialogV2.confirm question
 * naming the actor, the action and the reason (project confirm shape:
 * window title + content, rejectClose false, modal); confirming posts ONE
 * PUBLIC chat note — `GM override: <actor> <action> despite <reason>`, never
 * whispered, because overrides are table knowledge — and resolves `true`.
 * Rejecting (or closing) the dialog resolves `false` and posts nothing.
 *
 * @param {object} [entry] - The blocked attempt (same shape as
 *   sw25ReportRestrictionBlock).
 * @param {object} [env] - Injectable environment (module header for the full
 *   contract): isGM, dialogConfirm, createChatMessage, userId.
 * @returns {Promise<boolean>} Whether the action may proceed (GM confirmed).
 */
export async function sw25MaybeOverrideForGM({ actor, reason, action } = {}, env = {}) {
  const isGM = env.isGM ?? defaultIsGM;
  if (isGM?.() !== true) return false;

  const actorName = escapeHtml(actorDisplayName(actor));
  const actionText = escapeHtml(action ?? "the action");
  const reasonText = escapeHtml(reason ?? "an active restriction");
  const confirmed = (await (env.dialogConfirm ?? defaultDialogConfirm)({
    window: { title: "GM Override — Action Restriction" },
    content:
      `<p><strong>${actorName}</strong> cannot ${actionText} — blocked by <strong>${reasonText}</strong>.</p>` +
      `<p>Proceed anyway (GM)?</p>`,
    rejectClose: false,
    modal: true
  })) === true;
  if (!confirmed) return false;

  const content =
    `<div class="sw25-chat-card sw25-restriction-override">` +
    `<p>GM override: <strong>${actorName}</strong> ${actionText} despite <strong>${reasonText}</strong>.</p>` +
    `</div>`;
  try {
    await (env.createChatMessage ?? defaultCreateChatMessage)({
      content,
      user: (env.userId ?? defaultUserId()) ?? undefined,
      flags: { [SW25_SYSTEM_ID]: { restrictionOverride: true } }
    });
  } catch (error) {
    // The override itself stands (the GM confirmed); only the public note
    // failed — surface it, never swallow it silently.
    console.error("[SW25 Restriction Notices] could not post the GM override chat note", error);
  }
  return true;
}
