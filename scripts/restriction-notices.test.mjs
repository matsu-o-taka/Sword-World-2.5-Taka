// Sword World 2.5 - restriction notice layer suite (Phase 5 enforcement,
// Task 3).
//
// Exercises module/effects/restriction-notices.mjs in a headless process with
// INJECTED environment fakes. Every exported function accepts an optional
// `env` bag ({ notify, createChatMessage, isGM, dialogConfirm, now, userId,
// users }) and defaults lazily to the real Foundry objects; this suite always
// injects env and NEVER stubs globalThis.ui / globalThis.ChatMessage /
// globalThis.game / globalThis.foundry (section 8 pins that guard).
//
// Scope: the block notice pair (warn toast + whispered chat card naming
// actor, action and reason), the 5000 ms identical-notice throttle (first
// always emits; the block itself is the enforcement hook's concern), and the
// GM one-click override helper (non-GM never asks; confirmed GM posts one
// PUBLIC note; rejected GM posts nothing). The default (real Foundry) env
// path needs a live client and is deliberately NOT exercised here — the
// enforcement tasks (4-6) exercise it in-world.
//
// Throttle note: the throttle log is module state, so every section uses its
// own actor id to start from a clean key.

import assert from "node:assert/strict";

const notices = await import("../module/effects/restriction-notices.mjs");
const { sw25ReportRestrictionBlock, sw25MaybeOverrideForGM } = notices;

// ── Mock helpers ─────────────────────────────────────────────────────────────

// Injectable env fake: records every notice call. The injected clock starts
// at `start` and moves with travel(ms). User ids are plain strings carried by
// the `userId` / `users` env fields (the contract documented in the module
// JSDoc) — nothing here touches Foundry globals.
function makeEnv({ start = 1000, isGM = false, confirmResult = false, userId = "user-player" } = {}) {
  const calls = { notify: [], chat: [], confirm: [] };
  let clock = start;
  const gmUsers = [{ id: "user-gm", isGM: true }, { id: "user-second-gm", isGM: true }];
  const env = {
    notify: message => calls.notify.push(message),
    createChatMessage: async data => {
      calls.chat.push(data);
      return { id: `msg-${calls.chat.length}` };
    },
    isGM: () => isGM,
    dialogConfirm: async options => {
      calls.confirm.push(options);
      return confirmResult;
    },
    now: () => clock,
    userId,
    users: gmUsers.some(user => user.id === userId) ? gmUsers : [...gmUsers, { id: userId, isGM: false }]
  };
  return {
    env,
    calls,
    travel: ms => { clock += ms; }
  };
}

const actorBalor = { id: "actor-1", name: "Balor" };
const blockEntry = { actor: actorBalor, facet: "spellcast", reason: "Asleep (condition)", action: "cast Sleep Cloud" };

// ── 1. First block: one toast + one whispered chat card naming everything ───

{
  const { env, calls } = makeEnv({ start: 1000 });
  const snapshot = structuredClone(blockEntry);
  const result = await sw25ReportRestrictionBlock(blockEntry, env);

  assert.deepEqual(result, { posted: true, throttled: false });
  assert.equal(calls.notify.length, 1, "exactly one toast");
  assert.equal(calls.notify[0], "Asleep (condition)", "the toast carries the forbidding reason");
  assert.equal(calls.chat.length, 1, "exactly one chat message");

  const message = calls.chat[0];
  assert.ok(message.content.includes("Balor"), "content names the actor");
  assert.ok(message.content.includes("cast Sleep Cloud"), "content names the attempted action");
  assert.ok(message.content.includes("Asleep (condition)"), "content names the forbidding condition/effect");
  assert.deepEqual(
    message.whisper,
    ["user-player", "user-gm", "user-second-gm"],
    "whisper = acting user id first, then every GM user id"
  );
  assert.equal(message.user, "user-player", "the acting user authors the message");
  assert.deepEqual(blockEntry, snapshot, "the entry object is never mutated");
}

// ── 2. Identical repeat within 5000 ms: throttled, nothing emitted ──────────

{
  const { env, calls, travel } = makeEnv({ start: 1000 });
  const entry = { ...blockEntry, actor: { id: "actor-2", name: "Balor" } };
  const first = await sw25ReportRestrictionBlock(entry, env);
  assert.deepEqual(first, { posted: true, throttled: false });

  travel(4000); // t = 5000, 4000 ms after the first emit
  const repeat = await sw25ReportRestrictionBlock(entry, env);
  assert.deepEqual(repeat, { posted: false, throttled: true });
  assert.equal(calls.notify.length, 1, "no second toast within the window");
  assert.equal(calls.chat.length, 1, "no second chat message within the window");
}

// ── 3. Window edges: +4999 throttled, +5001 re-emits (brief case 3) ─────────

{
  const { env, calls, travel } = makeEnv({ start: 1000 });
  const entry = { ...blockEntry, actor: { id: "actor-3", name: "Balor" } };
  await sw25ReportRestrictionBlock(entry, env); // first emit at t = 1000

  travel(4999); // t = 5999, elapsed 4999 from the first emit
  const withinWindow = await sw25ReportRestrictionBlock(entry, env);
  assert.deepEqual(withinWindow, { posted: false, throttled: true });

  travel(2); // t = 6001, elapsed 5001 from the first emit (suppressed calls never re-arm the window)
  const after = await sw25ReportRestrictionBlock(entry, env);
  assert.deepEqual(after, { posted: true, throttled: false }, "5001 ms after the first emit the notice emits again");

  const immediateRepeat = await sw25ReportRestrictionBlock(entry, env); // t = 6001 again
  assert.deepEqual(immediateRepeat, { posted: false, throttled: true }, "the window re-arms from the new emit");

  travel(5000); // t = 11001, elapsed exactly 5000 from the t = 6001 emit
  const boundary = await sw25ReportRestrictionBlock(entry, env);
  assert.deepEqual(
    boundary,
    { posted: true, throttled: false },
    "the window is half-open: only elapsed < 5000 ms suppresses, exactly 5000 ms has expired"
  );

  assert.equal(calls.notify.length, 3, "three emits in total");
  assert.equal(calls.chat.length, 3, "three chat cards in total");
}

// ── 4. Different reason or action: a different notice, never throttled ──────

{
  const { env, calls } = makeEnv({ start: 1000 });
  const actor = { id: "actor-4", name: "Balor" };
  await sw25ReportRestrictionBlock({ actor, facet: "spellcast", reason: "Asleep (condition)", action: "cast Sleep Cloud" }, env);

  const otherReason = await sw25ReportRestrictionBlock({ actor, facet: "spellcast", reason: "Bind Operation", action: "cast Sleep Cloud" }, env);
  assert.deepEqual(otherReason, { posted: true, throttled: false }, "a different reason is a different notice");

  const otherAction = await sw25ReportRestrictionBlock({ actor, facet: "spellcast", reason: "Asleep (condition)", action: "attack with Longsword" }, env);
  assert.deepEqual(otherAction, { posted: true, throttled: false }, "a different action is a different notice");

  assert.equal(calls.notify.length, 3);
  assert.equal(calls.chat.length, 3);
}

// ── 5. Non-GM override: resolves false, never asks, never notes ─────────────

{
  const { env, calls } = makeEnv({ isGM: false, confirmResult: true });
  const result = await sw25MaybeOverrideForGM(blockEntry, env);
  assert.equal(result, false);
  assert.equal(calls.confirm.length, 0, "a non-GM is never shown the override dialog");
  assert.equal(calls.chat.length, 0, "no chat note without a confirmed override");
  assert.equal(calls.notify.length, 0, "the override helper itself posts no toast (the block report owns that)");
}

// ── 6. GM override confirmed: one PUBLIC note naming actor/action/reason ────

{
  const { env, calls } = makeEnv({ isGM: true, confirmResult: true, userId: "user-gm" });
  const result = await sw25MaybeOverrideForGM(blockEntry, env);
  assert.equal(result, true);
  assert.equal(calls.confirm.length, 1, "the GM is asked exactly once");
  const question = calls.confirm[0];
  assert.ok(typeof question.window?.title === "string" && question.window.title !== "", "DialogV2.confirm shape: window title");
  assert.equal(question.rejectClose, false, "DialogV2.confirm shape: closing the dialog is a rejection, not an error");
  assert.equal(question.modal, true, "DialogV2.confirm shape: modal, like the project's other confirms");
  assert.ok(
    question.content.includes("Balor") && question.content.includes("cast Sleep Cloud") && question.content.includes("Asleep (condition)"),
    "the question names the actor, the action and the reason"
  );

  assert.equal(calls.chat.length, 1, "exactly one public note");
  const note = calls.chat[0];
  assert.equal(note.whisper, undefined, "the override note is PUBLIC — no whisper, ever");
  assert.ok(/override/i.test(note.content), "the note carries the override wording");
  assert.ok(
    note.content.includes("Balor") && note.content.includes("cast Sleep Cloud") && note.content.includes("Asleep (condition)"),
    "the note names the actor, the action and the reason"
  );
  assert.equal(note.user, "user-gm", "the confirming GM authors the note");
}

// ── 7. GM override rejected: resolves false, no note ────────────────────────

{
  const { env, calls } = makeEnv({ isGM: true, confirmResult: false });
  const result = await sw25MaybeOverrideForGM(blockEntry, env);
  assert.equal(result, false);
  assert.equal(calls.confirm.length, 1, "the GM was asked");
  assert.equal(calls.chat.length, 0, "a rejected override posts no note");
}

// ── 8. Injection contract: the default Foundry env path is NOT exercised ────
//
// Documented (not exercisable headless): with no env argument the functions
// fall back lazily to the real Foundry objects — ui.notifications.warn,
// ChatMessage.create, game.user.isGM, foundry.applications.api.DialogV2.confirm
// and Date.now — a path only a live client can execute. The enforcement tasks
// (4-6) exercise it in-world; this suite ALWAYS injects env. The guard below
// pins that nothing here stubbed the Foundry globals the defaults would read.

{
  assert.equal(typeof globalThis.ui, "undefined", "globalThis.ui is never stubbed");
  assert.equal(typeof globalThis.ChatMessage, "undefined", "globalThis.ChatMessage is never stubbed");
  assert.equal(typeof globalThis.game, "undefined", "globalThis.game is never stubbed");
  assert.equal(typeof globalThis.foundry, "undefined", "globalThis.foundry is never stubbed");
}

// ── 9. Derived edges (same helpers, untested corners) ────────────────────────

{
  // 9a. The acting user being a GM themself must not receive the whisper
  //     twice: the acting user id comes first, GM ids are deduplicated.
  const calls = { notify: [], chat: [] };
  const env = {
    notify: message => calls.notify.push(message),
    createChatMessage: async data => { calls.chat.push(data); return { id: "x" }; },
    now: () => 1000,
    userId: "user-gm",
    users: [{ id: "user-gm", isGM: true }, { id: "user-player", isGM: false }]
  };
  await sw25ReportRestrictionBlock(
    { actor: { id: "actor-9a", name: "Balor" }, facet: "act", reason: "Unconscious (condition)", action: "act" },
    env
  );
  assert.deepEqual(calls.chat[0].whisper, ["user-gm"], "a GM actor is whispered once, not twice");

  // 9b. No known user ids (no acting user, no GMs): the toast still fires but
  //     the chat post is SKIPPED — a "whispered" notice must never fall back
  //     to public visibility. The block itself stays the caller's concern.
  const lonely = { notify: [], chat: [] };
  const lonelyEnv = {
    notify: message => lonely.notify.push(message),
    createChatMessage: async data => { lonely.chat.push(data); return { id: "x" }; },
    now: () => 1000,
    users: []
  };
  const lonelyResult = await sw25ReportRestrictionBlock(
    { actor: { id: "actor-9b", name: "Balor" }, facet: "move", reason: "Bind Operation", action: "move" },
    lonelyEnv
  );
  assert.deepEqual(lonelyResult, { posted: false, throttled: false });
  assert.equal(lonely.notify.length, 1, "the toast never depends on whisper resolution");
  assert.equal(lonely.chat.length, 0, "no recipients, no public fallback");
}

// ── 10. A failed chat leg never arms the throttle (final-review M3) ──────────
//
// The timestamp must not stay armed when the chat creation throws: otherwise
// every retry within 5000 ms is suppressed and the whispered card is lost for
// the window (the toast still fires). A FAILED leg leaves the key unarmed so
// the next attempt re-emits; a successful emit arms it exactly as before.

{
  const calls = { notify: [], attempts: 0, chat: [] };
  let failNextChat = true;
  const env = {
    notify: message => calls.notify.push(message),
    createChatMessage: async data => {
      calls.attempts += 1;
      if (failNextChat) throw new Error("chat service down");
      calls.chat.push(data);
      return { id: `msg-${calls.chat.length}` };
    },
    now: () => 1000,
    userId: "user-player",
    users: [{ id: "user-gm", isGM: true }, { id: "user-player", isGM: false }]
  };
  const entry = { ...blockEntry, actor: { id: "actor-10", name: "Balor" } };

  // First attempt: the chat leg throws — the notice did not post.
  const failed = await sw25ReportRestrictionBlock(entry, env);
  assert.deepEqual(failed, { posted: false, throttled: false }, "a failed chat leg resolves posted: false, throttled: false");
  assert.equal(calls.notify.length, 1, "the toast fired anyway");
  assert.equal(calls.attempts, 1, "the chat leg was attempted once");

  // The immediate retry must NOT be suppressed by the failed attempt.
  failNextChat = false;
  const retry = await sw25ReportRestrictionBlock(entry, env);
  assert.deepEqual(retry, { posted: true, throttled: false }, "the retry after a failed chat leg re-emits (the throttle never armed)");
  assert.equal(calls.chat.length, 1, "the retry posted the whispered card");

  // Semantics otherwise identical: the SUCCESSFUL emit arms the window.
  const third = await sw25ReportRestrictionBlock(entry, env);
  assert.deepEqual(third, { posted: false, throttled: true }, "an immediate repeat after a successful emit is throttled");
  assert.equal(calls.attempts, 2, "the throttled call never reaches the chat leg");
}

console.log("restriction-notices.test.mjs: OK — restriction notice pair, 5000 ms throttle edges and GM override helper assertions passed.");
