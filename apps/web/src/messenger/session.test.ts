// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { adopt, beginRead, connect, disconnect, dropKept, focusMessage, pauseThread, receive, refreshAccounts, refreshWindow, removeThread, snapshot } from "./session.js";
import { importPage, threadKey, type Chat, type Thread } from "./model.js";

const scope = vi.hoisted(() => ({ guest: false, change: () => {} }));
vi.mock("../shell/guest.js", () => ({ isGuest: () => scope.guest }));
vi.mock("../shell/storage.js", () => ({ syncConfig: { get: () => undefined, subscribe: (fn: () => void) => {
  scope.change = fn;
  return () => {};
} } }));

afterEach(() => disconnect());

const work = { accountID: "work", user: { id: "me" } };
const chatIn = (id: string, accountID = "work"): Chat => ({ id, title: "Sam", accountID, type: "single" });
const pageOf = (chat: Chat, at = 1) => ({ at, cursor: null, messages: [{ id: chat.id + "1", accountID: chat.accountID, chatID: chat.id,
  senderID: "sam", timestamp: "2026-12-30T12:00:00Z", text: "From " + chat.id, isSender: false }] });
/** A chat as the host hands it out. */
const kept = (chat: Chat, at = 1): Thread => ({ ...importPage(chat, pageOf(chat, at)), kept: true });
const shown = () => snapshot()!.threads.map(t => t.chat.id).sort();

test("access is scoped to the current owner, selected account and live message object", () => {
  const controller = new AbortController();
  const request = beginRead(controller);
  const server = { url: "https://based.test", token: "fixture" };
  const chat = { id: "c", title: "Sam", accountID: "work", type: "single" };
  const message = { id: "m", accountID: "work", senderID: "sam", chatID: "c", timestamp: "2026-12-30T12:00Z", isSender: false };
  const page = { at: 1, cursor: null, messages: [message] };
  try {
    expect(request.accepts(server)).toBe(true);
    expect(request.accepts({ ...server, token: "another" })).toBe(false);
    connect("Test Mac", [{ accountID: "work", user: { id: "me" } }]);
    const privateMessage = { ...message, accountID: "private" };
    receive({ ...chat, accountID: "private" }, { ...page, messages: [privateMessage] }, false);
    expect(focusMessage(privateMessage)).toBe(false);
    receive(chat, page, false);
    expect(focusMessage(message)).toBe(true);
    scope.guest = true;
    expect(focusMessage(message)).toBe(false);
    expect(request.accepts(server)).toBe(false);
    scope.guest = false;
    removeThread(threadKey(chat));
    expect(focusMessage(message)).toBe(false);
    receive(chat, page, false);
    scope.change();
    expect(controller.signal.aborted).toBe(true);
    expect(request.accepts(server)).toBe(false);
    expect(focusMessage(message)).toBe(false);
  } finally { scope.guest = false; request.finish(); disconnect(); }
});

test("a new person at the host's newest chat ends what the earlier person read in that account", () => {
  const [earlier, here, later] = [chatIn("a"), chatIn("b"), chatIn("c")];
  adopt({ device: "Test Mac", threads: [{ thread: kept(earlier), userID: "me" }], gaps: [] });
  receive(here, pageOf(here), false);
  expect(shown()).toEqual(["a", "b"]);

  adopt({ device: "Test Mac", threads: [{ thread: kept(later, 2), userID: "other" }], gaps: [{ chat: earlier, at: 1, kept: true, userID: "me" }] });

  expect(shown()).toEqual(["c"]);
  expect(snapshot()!.gaps).toEqual([]);
  expect(snapshot()!.accounts.map(a => a.user.id)).toEqual(["other"]);
});

test("an account this tab read itself outweighs a copy the host holds for someone else", () => {
  connect("Test Mac", [work]);
  receive(chatIn("b"), pageOf(chatIn("b")), false);
  adopt({ device: "Test Mac", threads: [{ thread: kept(chatIn("a"), 9), userID: "other" }], gaps: [] });
  expect(shown()).toEqual(["b"]);
  expect(snapshot()!.accounts).toEqual([work]);
});

test("an opened message stays open after a refresh and closes once its chat is paused", () => {
  const chat = chatIn("a");
  adopt({ device: "Test Mac", threads: [{ thread: kept(chat), userID: "me" }], gaps: [] });
  const message = snapshot()!.threads[0]!.messages[0]!;
  expect(focusMessage(message)).toBe(true);

  adopt({ device: "Test Mac", threads: [{ thread: kept(chat, 2), userID: "me" }], gaps: [] });
  expect(snapshot()!.threads[0]!.messages[0]).toBe(message);
  expect(snapshot()!.target).toBe(message);

  adopt({ device: "Test Mac", threads: [], gaps: [{ chat, at: 2, kept: true, userID: "me" }] });
  expect(snapshot()!.threads).toEqual([]);
  expect(snapshot()!.target).toBeUndefined();
  expect(snapshot()!.gaps).toEqual([{ chat, at: 2, kept: true, userID: "me" }]);
});

test("dropping the host's chats leaves what this tab read by itself", () => {
  connect("Test Mac", [work]);
  receive(chatIn("b"), pageOf(chatIn("b")), false);
  adopt({ device: "Test Mac", gaps: [{ chat: chatIn("p"), at: 1, kept: true, userID: "me" }],
    threads: [{ thread: kept(chatIn("a")), userID: "me" }, { thread: kept(chatIn("h", "home")), userID: "me" }] });
  expect(shown()).toEqual(["a", "b", "h"]);

  dropKept();

  expect(shown()).toEqual(["b"]);
  expect(snapshot()!.gaps).toEqual([]);
  expect(snapshot()!.accounts).toEqual([work]);
});

test("nothing remains when every chat on screen came from the host", () => {
  adopt({ device: "Test Mac", threads: [{ thread: kept(chatIn("a")), userID: "me" }], gaps: [] });
  dropKept();
  expect(snapshot()).toMatchObject({ device: "", accounts: [], threads: [] });
});

test("a new look at the accounts drops chats, gaps and held history of a changed or missing person", () => {
  const home = { accountID: "home", user: { id: "me" } }, paused = chatIn("h", "home");
  connect("Test Mac", [work, home]);
  receive(chatIn("b"), pageOf(chatIn("b")), false);
  receive(paused, pageOf(paused), false);
  pauseThread(paused);

  refreshAccounts([{ ...work, user: { id: "other" } }, home]);
  expect(shown()).toEqual([]);
  expect(snapshot()!.gaps).toMatchObject([{ chat: paused }]);
  expect(refreshWindow(paused)).toBeDefined();

  refreshAccounts([{ ...work, user: { id: "other" } }]);
  expect(snapshot()!.gaps).toEqual([]);
  expect(refreshWindow(paused)).toBeUndefined();
});
