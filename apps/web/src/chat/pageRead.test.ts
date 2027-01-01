// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it, vi } from "vitest";
import { syncChatPages, withPageReads } from "./pageRead.js";

const signal = new AbortController().signal;
const connection = () => ({
  getState: () => ({ status: { state: "synced" as const } }),
  pendingLocal: vi.fn(async (_id: string) => false),
  syncNow: vi.fn(async () => true),
});

it("checks each exact ID twice and does not proceed when the push left changes", async () => {
  const client = connection();
  client.pendingLocal.mockImplementation(async id => id === "a");
  await expect(syncChatPages(client, "text:a/block", "[same](based://page/b) based://page/a", signal)).rejects.toThrow("synced");
  expect(client.pendingLocal.mock.calls.flat()).toEqual(["a", "b", "a", "b"]);
  expect(client.syncNow).toHaveBeenCalledOnce();
});

it("skips unrelated requests and clean pages", async () => {
  const client = connection();
  await syncChatPages(client, "project:x", "hello", signal);
  expect(client.pendingLocal).not.toHaveBeenCalled();
  await syncChatPages(client, "page:x", "", signal);
  expect(client.syncNow).not.toHaveBeenCalled();
});

it("stops a waiting turn on cancellation", async () => {
  const client = connection();
  client.pendingLocal.mockImplementation(() => new Promise(() => {}));
  const stop = new AbortController();
  const waiting = syncChatPages(client, "page:x", "", stop.signal);
  stop.abort();
  await expect(waiting).rejects.toThrow();
  expect(client.syncNow).not.toHaveBeenCalled();
});

it.each(["deny", "ask"] as const)("applies read_page %s even if open_link is allowed", async effect => {
  const rules = withPageReads(call => call.name === "read_page" && (call.arguments as { id: string }).id === "a b" ? effect : "allow", async () => []);
  expect(await rules({ id: "c", name: "open_link", arguments: { link: "based://page/a%20b#block" } })).toBe(effect);
});
