// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import { beginRead, connect, disconnect, focusMessage, receive, removeThread } from "./session.js";
import { threadKey } from "./model.js";

const scope = vi.hoisted(() => ({ guest: false, change: () => {} }));
vi.mock("../shell/guest.js", () => ({ isGuest: () => scope.guest }));
vi.mock("../shell/storage.js", () => ({ syncConfig: { get: () => undefined, subscribe: (fn: () => void) => {
  scope.change = fn;
  return () => {};
} } }));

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
