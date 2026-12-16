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
