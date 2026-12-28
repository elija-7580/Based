// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Anfrage bleibt nach Ruhezustand oder Netzwechsel ohne Antwort und ohne Fehler offen, auch nach einem Abbruch.
// Der Abgleich muss von selbst weiterlaufen.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceStore, WireRecord } from "@based/core";
import { AssetSync, MemoryAssetBlobStore, openWorkspace, RequestTimeoutError, NOT_FROM_SERVER, SYNC_RECEIVING, SYNC_WAITING, SyncClient } from "../src/index.js";
import { RequestLimits, withDeadline } from "../src/deadline.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "./fake-server.js";

const page = (id: string): WireRecord => ({
  kind: "block",
  data: { id, type: "page", parent: "w", sk: "a0", text: id, createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "x" } },
});
const add = (s: WorkspaceStore, id: string) => s.transact("New page", (tx) => tx.put(page(id)));
const never = () => new Promise<never>(() => {});

const running: SyncClient[] = [];
afterEach(() => { running.splice(0).forEach((c) => c.stop()); });

function device(server: FakeServer, hangs: (path: string) => boolean, body = false) {
  const d = openWorkspace(openNodeDatabase());
  const states: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (!hangs(new URL(String(input)).pathname)) return server.fetch(input, init);
    // Wie eine tote Leitung: kein Fehler, keine Antwort, und das Abbruchsignal bewirkt nichts.
    return body ? new Response(new ReadableStream({ pull: never }), { status: 200 }) : never();
  };
  const client = new SyncClient(d.store, d.persistence, { baseURL: "https://based.test", token: server.token, fetch, requestLimitMs: 60, onStatus: (s) => states.push(s) });
  running.push(client);
  return { ...d, client, states };
}

describe("Hängende Anfragen", () => {
  for (const [name, path, body] of [
    ["die Frage nach dem Server", "/sync/v2/info", false],
    ["das Holen", "/sync/v2/pull", false],
    ["die Antwort beim Holen", "/sync/v2/pull", true],
    ["das Senden", "/sync/v2/push", false],
  ] as const) {
    it(`${name} bleibt ohne Antwort: Der Abgleich meldet es und läuft von selbst weiter`, async () => {
      const server = new FakeServer();
      let dead = false;
      const d = device(server, (p) => dead && p === path, body);
      d.client.start({ intervalMs: 20, waitTimeoutSeconds: 0.05, pushDelayMs: 5 });
      await vi.waitFor(() => expect(d.client.lastSync).toBeDefined());
      dead = true;
      add(d.store, "hier");
      // Ohne Auskunft des Servers geht die Runde weiter (`serverInfo`), alles andere meldet sich.
      if (path === "/sync/v2/info") await new Promise((r) => setTimeout(r, 200));
      else await vi.waitFor(() => expect(d.states.at(-1)).toContain("timed out"), 3000);
      dead = false;
      add(server.store, "dort");
      await vi.waitFor(() => {
        expect(d.store.blocks.has("dort")).toBe(true);
        expect(server.store.blocks.has("hier")).toBe(true);
      }, 3000);
    });
  }

  it("die Warteanfrage bleibt ohne Antwort: Danach wartet das Gerät wieder", async () => {
    const server = new FakeServer();
    let dead = true;
    const d = device(server, (p) => dead && p === "/sync/v2/wait");
    d.client.start({ intervalMs: 60_000, waitTimeoutSeconds: 0.05 });
    await vi.waitFor(() => expect(d.client.lastSync).toBeDefined());
    dead = false;
    add(server.store, "dort");
    await vi.waitFor(() => expect(d.store.blocks.has("dort")).toBe(true), 5000);
  }, 8000);

  it("stop() beendet eine hängende Runde sofort, die nächste Sitzung läuft", async () => {
    const server = new FakeServer();
    let dead = true;
    const d = device(server, (p) => dead && p === "/sync/v2/info");
    const round = d.client.syncNow();
    d.client.stop();
    await round;
    dead = false;
    await d.client.syncNow();
    expect(d.client.lastSync).toBeDefined();
  });

  it("eine hängende Datei hält den Abgleich nicht auf", async () => {
    const d = openWorkspace(openNodeDatabase());
    const assets = new AssetSync(new MemoryAssetBlobStore(), d.persistence, { server: { baseURL: "https://based.test", token: "t" }, fetch: never, requestLimitMs: 30 });
    await assets.add(new Uint8Array([1, 2, 3]), "a.txt");
    await assets.flush();
    expect(assets.status().pending).toBe(1);
    assets.stop();
  });

  it("wer mehr Zeit braucht, bekommt beim nächsten Versuch mehr", async () => {
    const limits = new RequestLimits(40);
    const slow = () => limits.run("push", undefined, () => new Promise<string>((done) => setTimeout(() => done("da"), 60)));
    await expect(slow()).rejects.toBeInstanceOf(RequestTimeoutError);
    await expect(slow()).resolves.toBe("da");
    await expect(slow()).resolves.toBe("da"); // langsam geblieben: Die Grenze bleibt oben
  });

  it("ein Fehler der Anfrage kommt unverändert an", async () => {
    await expect(withDeadline(1000, undefined, () => Promise.reject(new TypeError("fetch failed")))).rejects.toThrow("fetch failed");
  });
});

describe("Was der Zustand sagt, während nichts ankommt", () => {
  it("antwortet der Server lange nicht, heißt es warten, bis die Runde fertig ist", async () => {
    const server = new FakeServer(), d = openWorkspace(openNodeDatabase()), states: string[] = [];
    let go!: () => void;
    const line: { hold?: Promise<void> } = {};
    const client = new SyncClient(d.store, d.persistence, {
      baseURL: "https://based.test", token: server.token, waitingAfterMs: 20, onStatus: (s) => states.push(s),
      fetch: async (input, init) => { if (new URL(String(input)).pathname === "/sync/v2/push") await line.hold; return server.fetch(input, init); },
    });
    running.push(client);
    client.start({ intervalMs: 60_000, waitTimeoutSeconds: 0.05, pushDelayMs: 5 });
    await vi.waitFor(() => expect(client.lastSync).toBeDefined());
    expect(states).not.toContain(SYNC_WAITING);
    line.hold = new Promise((r) => { go = r; });
    add(d.store, "hier");
    await vi.waitFor(() => expect(states.at(-1)).toBe(SYNC_WAITING));
    go();
    await vi.waitFor(() => expect(states.at(-1)).toMatch(/^Synced/));
    expect(server.store.blocks.has("hier")).toBe(true);
  });

  it("reißt der erste Abgleich ab und geht weiter, heißt es das, sobald wieder etwas ankommt", async () => {
    const server = new FakeServer(), d = openWorkspace(openNodeDatabase()), states: string[] = [];
    for (let i = 0; i < 6; i++) add(server.store, "p" + i);
    let pulls = 0;
    const client = new SyncClient(d.store, d.persistence, {
      baseURL: "https://based.test", token: server.token, pageSize: 2, onStatus: (s) => states.push(s),
      fetch: async (input, init) => { if (new URL(String(input)).pathname === "/sync/v2/pull" && ++pulls === 2) throw new TypeError("fetch failed"); return server.fetch(input, init); },
    });
    running.push(client);
    await client.syncNow();
    expect(states).toEqual(["Sync error: fetch failed"]);
    await client.syncNow();
    expect(states[1]).toBe(SYNC_RECEIVING);
    expect(states.at(-1)).toMatch(/^Synced/);
    states.length = 0;
    add(server.store, "danach");
    await client.syncNow();
    expect(states).toEqual([expect.stringMatching(/^Synced/)]);
  });

  it("eine Anmeldeseite statt einer Antwort wird benannt, nicht als kaputtes JSON gemeldet", async () => {
    const server = new FakeServer(), d = openWorkspace(openNodeDatabase()), states: string[] = [];
    const client = new SyncClient(d.store, d.persistence, { baseURL: "https://based.test", token: server.token, onStatus: (s) => states.push(s), fetch: async () => new Response("<html>Sign in</html>", { headers: { "Content-Type": "text/html" } }) });
    running.push(client);
    client.start({ intervalMs: 60_000, waitTimeoutSeconds: 0.05, pushDelayMs: 5 });
    await vi.waitFor(() => expect(states.at(-1)).toContain(NOT_FROM_SERVER));
  });
});
