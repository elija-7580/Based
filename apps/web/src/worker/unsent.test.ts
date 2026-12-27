// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gast: Seine Seiten liegen nur im Speicher. Was der Server noch nicht hat, sagt der Status, und der Text lässt sich holen.
import { createPage, plainText, type WorkspaceStore } from "@based/core";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it, vi } from "vitest";
import { FakeServer } from "../../../../packages/sync/test/fake-server.js";
import { StoreClient } from "./client.js";
import { StoreHost } from "./host.js";
import "./features.js";
import type { Endpoint, Event, RequestMessage } from "./protocol.js";

let host: StoreHost | undefined;
afterEach(() => { host?.stop(); host = undefined; });

async function guest(server: FakeServer, answers: () => Response | undefined) {
  const toHost = new Set<(e: { data: RequestMessage }) => void>(), toClient = new Set<(e: { data: Event }) => void>();
  const endpoint: Endpoint<Event, RequestMessage> = {
    postMessage: (m) => { const copy = structuredClone(m); setTimeout(() => toHost.forEach((f) => f({ data: copy }))); },
    addEventListener: (_t, f) => toClient.add(f), removeEventListener: (_t, f) => toClient.delete(f),
  };
  let store!: WorkspaceStore;
  host = new StoreHost({
    post: (e) => { const copy = structuredClone(e); setTimeout(() => toClient.forEach((f) => f({ data: copy }))); },
    open: async () => { const ws = openWorkspace(openNodeDatabase()); store = ws.store; return { ...ws, persistent: false, note: "In memory only" }; },
    fetch: async (input, init) => (new URL(String(input)).pathname === "/sync/v2/push" ? answers() : undefined) ?? server.fetch(input, init),
    syncTiming: { intervalMs: 60_000, waitTimeoutSeconds: 0.05, pushDelayMs: 5 }, migrateDelayMs: 600_000,
  });
  let queue = Promise.resolve();
  toHost.add((e) => { queue = queue.then(() => host!.handle(e.data)); });
  const client = new StoreClient(endpoint);
  await client.init({ sync: { url: "https://based.test", token: server.token } });
  return { client, store: () => store };
}

it("solange der Server etwas nicht hat, ist es „unsent“, und danach nicht mehr", async () => {
  const server = new FakeServer(), id = createPage(server.store, { title: "Shared" });
  let full = false;
  const g = await guest(server, () => (full ? Response.json({ error: "read-only" }, { status: 507 }) : undefined));
  await vi.waitFor(() => expect(plainText(g.store().blocks.get(id)?.text)).toBe("Shared"));
  await vi.waitFor(() => expect(g.client.getState().status.sync).toBe("synced"));
  expect(g.client.getState().status.unsent).toBeUndefined();
  expect(await g.client.command<string>({ op: "unsentText" })).toBe("");
  full = true;
  // Was der neue Speicher selbst mitbringt (Vorlagen), hat niemand getippt
  g.store().transact("Seed", () => createPage(g.store(), { title: "Template" }));
  await g.client.syncNow();
  await vi.waitFor(() => expect(g.client.getState().status.state).toBe("error"));
  expect(g.client.getState().status.unsent).toBeUndefined();
  expect(await g.client.command<string>({ op: "unsentText" })).toBe("");
  g.store().transact("Typing", (tx) => tx.update(id, (b) => { b.text = "Shared, and mine"; }));
  await vi.waitFor(() => expect(g.client.getState().status).toMatchObject({ state: "error", unsent: true }));
  expect(await g.client.command<string>({ op: "unsentText" })).toBe("Shared, and mine");
  createPage(g.store(), { title: "Below", parent: id });
  expect(await g.client.command<string>({ op: "unsentText" })).toBe("Shared, and mine\nBelow");
  full = false;
  await g.client.syncNow();
  await vi.waitFor(() => expect(g.client.getState().status.sync).toBe("synced"));
  expect(g.client.getState().status.unsent).toBeUndefined();
  expect(await g.client.command<string>({ op: "unsentText" })).toBe("");
});

it("„pageDeleted“ nur, wenn dieses Gerät die Löschung kennt", async () => {
  const server = new FakeServer(), id = createPage(server.store, { title: "Shared" });
  const g = await guest(server, () => undefined);
  await vi.waitFor(() => expect(g.store().blocks.has(id)).toBe(true));
  expect(await g.client.command({ op: "pageDeleted", id })).toBe(false);
  expect(await g.client.command({ op: "pageDeleted", id: "never-seen" })).toBe(false);
  server.store.transact("Delete", (tx) => tx.remove(`block:${id}`));
  await g.client.syncNow();
  await vi.waitFor(async () => expect(await g.client.command({ op: "pageDeleted", id })).toBe(true));
});
