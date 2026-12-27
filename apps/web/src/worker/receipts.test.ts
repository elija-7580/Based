// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import type { Event } from "./protocol.js";
import { StoreClient } from "./client.js";

it("never acknowledges a capture or appointment to an outdated leader tab", async () => {
  let dispatch!: (msg: {data: Event}) => void;
  let result: unknown;
  const client = new StoreClient({
    addEventListener: (_, fn) => { dispatch = fn; },
    removeEventListener: () => {},
    postMessage: ({ id }) => queueMicrotask(() => dispatch({data: { type: "reply", ok: true, id, result }})),
  });
  const pending = client.agents({ op: "saveCapture", item: { id: "watch-note", at: Date.now(), source: "watch", text: "Call" } });
  expect(client.unsavedWrites).toBe(1);
  await expect(pending).rejects.toThrow("older Based");
  expect(client.unsavedWrites).toBe(0);
  await expect(client.agents({ op: "calendarTasks" })).rejects.toThrow("older Based");
  await expect(client.agents({ op: "calendarChange", change: { kind: "delete", ref: "previous" } })).rejects.toThrow("older Based");
  result = [];
  await expect(client.agents({ op: "calendarTasks" })).resolves.toEqual([]);
  result = 0;
  await expect(client.agents({ op: "calendarImport", fields: [] })).resolves.toBe(0);
  client.dispose();
});

it("C18-7: jede Änderung zählt, bis der Worker sie hat; Lesen nicht", () => {
  const client = new StoreClient({ addEventListener: () => {}, removeEventListener: () => {}, postMessage: () => {} });
  const counts = (run: () => unknown) => { const before = client.unsavedWrites; void run(); return client.unsavedWrites - before; };
  const ask = (req: unknown) => counts(() => (client as unknown as { request(r: unknown): Promise<unknown> }).request(req));
  for (const req of [{ type: "completeDue", rowID: "r" }, { type: "completeTodo", blockID: "b" }, { type: "todoToTask", blockID: "b" }, { type: "history", action: { op: "restore", pageID: "p", versionID: 1 } },
    { type: "agents", action: { op: "taskComment", rowID: "r", body: "Hi" } }, { type: "agents", action: { op: "createTask", input: "x" } }, { type: "agents", action: { op: "pageDiscussion", pageID: "p", message: { body: "Hi" } } },
    { type: "drive", action: { op: "rename", id: "f", name: "n" } }, { type: "chat", action: { op: "rename", id: "c", title: "t" } }, { type: "brain", action: { op: "saveStyle", body: "b" } }]) expect(ask(req), JSON.stringify(req)).toBe(1);
  for (const req of [{ type: "history", action: { op: "list", pageID: "p" } }, { type: "agents", action: { op: "snapshot" } }, { type: "agents", action: { op: "inboxSync" } }, { type: "agents", action: { op: "pageDiscussion", pageID: "p" } },
    { type: "drive", action: { op: "snapshot" } }, { type: "chat", action: { op: "load", id: "c" } }, { type: "brain", action: { op: "memories" } }, { type: "openPage", pageID: "p" }]) expect(ask(req), JSON.stringify(req)).toBe(0);
});
