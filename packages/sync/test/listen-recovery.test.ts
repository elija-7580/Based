// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Nach einem Ausfall wartet das Gerät sofort wieder auf Änderungen anderer, statt die Pause der Warte-Schleife
// (bis zu einer Minute) abzusitzen. Ohne vorherigen Fehler ändert eine Runde an der Pause nichts.
import { afterEach, expect, it, vi } from "vitest";
import { openWorkspace, SyncClient } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "./fake-server.js";

let client: SyncClient | undefined;
afterEach(() => client?.stop());

function device(down: (path: string) => boolean) {
  const server = new FakeServer(), d = openWorkspace(openNodeDatabase());
  const waits: number[] = [];
  client = new SyncClient(d.store, d.persistence, {
    baseURL: "https://based.test",
    token: server.token,
    fetch: async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/wait")) waits.push(Date.now());
      if (down(path)) throw new TypeError("fetch failed");
      return server.fetch(input, init);
    },
  });
  return { client, waits };
}

it("die Verbindung ist zurück: Die Warte-Anfrage geht gleich wieder hinaus", async () => {
  let down = true;
  const d = device(() => down);
  d.client.start({ intervalMs: 60_000, waitTimeoutSeconds: 1 });
  await vi.waitFor(() => expect(d.client.lastError).toBeDefined());
  expect(d.waits).toHaveLength(1);
  down = false;
  await d.client.syncNow();
  await vi.waitFor(() => expect(d.waits.length).toBeGreaterThan(1), 500); // ohne das: nach 2 s, später bis zu 60 s
});

it("lehnt nur die Warte-Anfrage ab, bleibt die Pause bestehen", async () => {
  const d = device((path) => path.endsWith("/wait"));
  d.client.start({ intervalMs: 60_000, waitTimeoutSeconds: 1 });
  await vi.waitFor(() => expect(d.waits).toHaveLength(1));
  for (let i = 0; i < 3; i++) await d.client.syncNow();
  await new Promise((r) => setTimeout(r, 300));
  expect(d.waits).toHaveLength(1);
});
