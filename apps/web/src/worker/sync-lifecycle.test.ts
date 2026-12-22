// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Sync-Lebenszyklus im Store-Worker: Nach einem Serverwechsel (`setSync`) oder dem Abschalten des Syncs ändert eine
// verspätete Antwort der alten Sitzung weder den Store noch den Status der neuen.
import { connectSync, decideServerChange, serverLabel } from "../shell/serverChange.js";
import { syncConfig } from "../shell/storage.js";
import { SecretStore, memoryKV } from "../shell/secrets.js";
import { openWorkspace, PULLED_KEY, SERVER_KEY, type SqlitePersistence } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it } from "vitest";
import type { WorkspaceStore } from "@based/core";
import { StoreClient } from "./client.js";
import { StoreHost } from "./host.js";
import type { Endpoint, Event, RequestMessage, StatusInfo } from "./protocol.js";

type Fn<T> = (e: { data: T }) => void;
let hosts: StoreHost[] = [];
afterEach(() => {
  hosts.forEach((h) => h.stop());
  hosts = [];
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const lateRecord = { kind: "block", data: { id: "from-old-server", type: "page", parent: "w", sk: "a0", text: "late", createdAt: 0, updatedAt: 0, stamp: { millis: 5, counter: 0, node: "old" } } };

/** Zwei Server an einem `fetch`: der alte hält seine Pull-Antwort zurück, bis `release()` gerufen wird. */
function twoServers(oldReply: () => Response) {
  let release!: () => void, arrived!: () => void;
  const held = new Promise<void>((r) => (release = r));
  const reached = new Promise<void>((r) => (arrived = r));
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const old = url.host === "old.example";
    switch (url.pathname) {
      case "/sync/v2/info": return json({ protocol: 2, seq: old ? 9 : 0, oldestSeq: 0 });
      case "/sync/v2/push": return json({ newer: [], seq: 0, deleted: [] });
      case "/sync/v2/wait": return new Promise((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))));
      case "/sync/v2/pull":
        if (!old) return json({ records: [], deletions: [], next: 0, more: false });
        arrived();
        await held; // die Antwort ist „unterwegs“, auch wenn die Anfrage inzwischen abgebrochen wurde
        return oldReply();
      default: return json({ error: "not found" }, 404);
    }
  };
  return { fetcher, release, reached };
}

function device(fetcher: typeof fetch) {
  const toHost = new Set<Fn<RequestMessage>>();
  const toClient = new Set<Fn<Event>>();
  const statuses: StatusInfo[] = [];
  let ws!: { store: WorkspaceStore; persistence: SqlitePersistence };
  const endpoint: Endpoint<Event, RequestMessage> = {
    postMessage: (m) => setTimeout(() => toHost.forEach((f) => f({ data: structuredClone(m) }))),
    addEventListener: (_t, f) => toClient.add(f),
    removeEventListener: (_t, f) => toClient.delete(f),
  };
  const host = new StoreHost({
    post: (e) => {
      if (e.type === "status") statuses.push(e.status);
      const copy = structuredClone(e);
      setTimeout(() => toClient.forEach((f) => f({ data: copy })));
    },
    open: async ({ device: d }) => ({ ...(ws = openWorkspace(openNodeDatabase(), { device: d })), persistent: true }),
    fetch: fetcher,
    syncTiming: { intervalMs: 60_000, waitTimeoutSeconds: 1, pushDelayMs: 5 },
    migrateDelayMs: 60_000,
  });
  hosts.push(host);
  let queue = Promise.resolve();
  toHost.add((e) => {
    queue = queue.then(() => host.handle(e.data));
  });
  return { host, client: new StoreClient(endpoint), statuses, ws: () => ws };
}

const settle = () => new Promise((r) => setTimeout(r, 60));

describe("Sync-Lebenszyklus im Worker", () => {
  it("Serverwechsel: die verspätete Antwort des alten Servers ändert weder Store noch Cursor noch Status", async () => {
    const servers = twoServers(() => json({ records: [lateRecord], deletions: [], next: 9, more: false }));
    const d = device(servers.fetcher);
    await d.client.init({ sync: { url: "https://old.example", token: "t" } });
    await servers.reached;
    // Mit dem alten Server ist noch nichts ausgetauscht (seine erste Antwort hängt): kein Stand, der ihm gehört, also
    // auch keine Rückfrage.
    await d.client.setSync({ url: "https://new.example", token: "t" });
    await expect.poll(() => d.host.status().state).toBe("synced");
    const before = d.statuses.length;
    servers.release();
    await settle();
    expect(d.ws().store.blocks.get("from-old-server")).toBeUndefined();
    expect(d.ws().persistence.metaInt(PULLED_KEY)).toBe(0);
    expect(d.ws().persistence.meta(SERVER_KEY)).toBe("https://new.example");
    expect(d.host.status().state).toBe("synced");
    expect(d.statuses.slice(before)).toEqual([]);
  });

  it("Serverwechsel: ein verspäteter Fehler des alten Servers macht aus „synced“ kein „error“", async () => {
    const servers = twoServers(() => json({ error: "boom" }, 500));
    const d = device(servers.fetcher);
    await d.client.init({ sync: { url: "https://old.example", token: "t" } });
    await servers.reached;
    // Mit dem alten Server ist noch nichts ausgetauscht (seine erste Antwort hängt): kein Stand, der ihm gehört, also
    // auch keine Rückfrage.
    await d.client.setSync({ url: "https://new.example", token: "t" });
    await expect.poll(() => d.host.status().state).toBe("synced");
    servers.release();
    await settle();
    expect(d.host.status().state).toBe("synced");
    expect(d.statuses.some((s) => s.state === "error")).toBe(false);
  });

  it("Serverwechsel wartet auf Zustimmung: nichts erreicht den neuen Server, eine Zustimmung für eine andere Adresse gilt nicht", async () => {
    const servers = twoServers(() => json({ records: [], deletions: [], next: 9, more: false }));
    const seen: string[] = [];
    const fetcher: typeof fetch = (input, init) => {
      const url = new URL(String(input));
      if (url.host === "new.example") seen.push(`${init?.method ?? "GET"} ${url.pathname}`);
      return servers.fetcher(input, init);
    };
    const d = device(fetcher);
    await d.client.init({ sync: { url: "https://old.example", token: "t" } });
    await servers.reached;
    servers.release();
    await expect.poll(() => d.host.status().state).toBe("synced");
    const cursor = d.ws().persistence.metaInt(PULLED_KEY);
    expect(cursor).toBe(9);

    await d.client.setSync({ url: "https://new.example/", token: "t" });
    await expect.poll(() => d.host.status().serverChange).toEqual({ from: "https://old.example", to: "https://new.example", reason: "address" });
    expect(d.host.status().state).toBe("error");
    await d.client.syncNow();
    await settle();
    expect(seen).toEqual([]);
    expect(d.ws().persistence.metaInt(PULLED_KEY)).toBe(cursor);
    expect(d.ws().persistence.meta(SERVER_KEY)).toBe("https://old.example");
    // Eine Zustimmung für eine andere Adresse (veralteter Dialog) bewirkt nichts.
    expect(await d.client.confirmServerChange("https://elsewhere.example")).toBe(false);
    await settle();
    expect(seen).toEqual([]);

    expect(await d.client.confirmServerChange("https://new.example")).toBe(true);
    await expect.poll(() => d.host.status().state).toBe("synced");
    expect(d.host.status().serverChange).toBeUndefined();
    expect(seen).toContain("GET /sync/v2/pull");
    expect(d.ws().persistence.meta(SERVER_KEY)).toBe("https://new.example");
    // Nichts mehr zu bestätigen.
    expect(await d.client.confirmServerChange("https://new.example")).toBe(false);
  });

  it("Ablehnen heißt zurück zum alten Server: dort läuft der Sync weiter, die Cursor sind unverändert", async () => {
    const servers = twoServers(() => json({ records: [], deletions: [], next: 9, more: false }));
    const d = device(servers.fetcher);
    await d.client.init({ sync: { url: "https://old.example", token: "t" } });
    await servers.reached;
    servers.release();
    await expect.poll(() => d.host.status().state).toBe("synced");
    await d.client.setSync({ url: "https://new.example", token: "t" });
    await expect.poll(() => d.host.status().serverChange?.reason).toBe("address");
    await d.client.setSync({ url: "https://old.example", token: "t" });
    await expect.poll(() => d.host.status().state).toBe("synced");
    expect(d.host.status().serverChange).toBeUndefined();
    expect(d.ws().persistence.metaInt(PULLED_KEY)).toBe(9);
  });

  it("Sync abgeschaltet: die verspätete Antwort wird nicht mehr eingespielt, der Status bleibt „local“", async () => {
    const servers = twoServers(() => json({ records: [lateRecord], deletions: [], next: 9, more: false }));
    const d = device(servers.fetcher);
    await d.client.init({ sync: { url: "https://old.example", token: "t" } });
    await servers.reached;
    await d.client.setSync(undefined);
    expect(d.host.status().state).toBe("local");
    servers.release();
    await settle();
    expect(d.ws().store.blocks.get("from-old-server")).toBeUndefined();
    expect(d.ws().persistence.metaInt(PULLED_KEY)).toBe(0);
    expect(d.host.status().state).toBe("local");
  });
});

describe("Sync settings and worker consent", () => {
  it.each([true, false])("only publishes a changed address after confirmation (approve=%s)", async (approve) => {
    const kv = memoryKV();
    syncConfig._use(new SecretStore(kv));
    const servers = twoServers(() => json({ records: [], deletions: [], next: 9, more: false }));
    const d = device(servers.fetcher);
    await d.client.init({ sync: { url: "https://old.example", token: "old" } });
    await servers.reached;
    servers.release();
    await expect.poll(() => d.client.getState().status.state).toBe("synced");
    await d.client.setSync(undefined);
    const target = { url: "https://new.example", token: "candidate" };
    expect(await connectSync(d.client, target)).toBe(false);
    const change = d.client.getState().status.serverChange!;
    expect(change.reason).toBe("address");
    expect(syncConfig.get()).toBeUndefined();
    expect(await new SecretStore(kv).getSync()).toBeUndefined();
    expect(await d.client.declineServerChange("https://unrelated.example")).toBe(false);
    expect(await decideServerChange(d.client, change, approve)).toBe(true);
    await expect.poll(() => d.client.getState().status.state).toBe(approve ? "synced" : "local");
    expect(await new SecretStore(kv).getSync()).toEqual(approve ? target : undefined);
    expect(await decideServerChange(d.client, change, !approve)).toBe(false);
    expect(d.ws().persistence.meta(SERVER_KEY)).toBe(approve ? target.url : "https://old.example");
  });

  it("omits credentials, queries and fragments from the displayed address", () => {
    expect(serverLabel("https://user:pass@example.com:8000/base/?token=secret#code")).toBe("https://example.com:8000/base");
    expect(serverLabel("not a url")).toBe("Unknown server");
  });
});

describe("Startseite beim ersten Verbinden", () => {
  /** Server mit dem Stand eines anderen Geräts: dessen „Welcome to Based“ von `createdAt`. */
  const withWelcome = (createdAt: number, text = "Welcome to Based") => {
    const pushed: { deletions: { id: string }[] }[] = [];
    const record = { kind: "block", data: { id: "THEIRS", type: "page", parent: "w", sk: "a0", text, createdAt, updatedAt: createdAt, stamp: { millis: 5, counter: 0, node: "old" } } };
    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      switch (url.pathname) {
        case "/sync/v2/info": return json({ protocol: 2, seq: 1, oldestSeq: 0 });
        case "/sync/v2/push": pushed.push(JSON.parse(String(init?.body)) as never); return json({ newer: [], seq: 1, deleted: [] });
        case "/sync/v2/wait": return new Promise((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))));
        case "/sync/v2/pull": return json(Number(url.searchParams.get("since") ?? url.searchParams.get("after") ?? 0) >= 1 ? { records: [], deletions: [], next: 1, more: false } : { records: [record], deletions: [], next: 1, more: false });
        default: return json({ error: "not found" }, 404);
      }
    };
    return { fetcher, pushed };
  };
  const connect = async (server: ReturnType<typeof withWelcome>, before?: (d: ReturnType<typeof device>, own: string) => Promise<unknown>) => {
    const d = device(server.fetcher);
    const own = (await d.client.init()).homePageID!;
    await before?.(d, own);
    await d.client.setSync({ url: "https://new.example", token: "t" });
    await expect.poll(() => d.host.status().state).toBe("synced");
    const pages = () => [...d.ws().store.blocks.values()].filter((b) => b.type === "page" && b.parent === "w").map((b) => b.id).sort();
    return { d, own, pages };
  };

  it("die eigene unveränderte Startseite weicht der älteren vom Server, auch dort", async () => {
    const server = withWelcome(1);
    const { d, own, pages } = await connect(server);
    expect(pages()).toEqual(["THEIRS"]);
    expect([...d.ws().store.blocks.values()].some((b) => b.parent === "b:" + own)).toBe(false);
    await expect.poll(() => server.pushed.some((p) => p.deletions.some((x) => x.id === own))).toBe(true);
  });

  it("auch mit den Anleitungen darunter", async () => {
    const { pages } = await connect(withWelcome(1), (d, own) => d.client.command({ op: "addWelcomeGuides", parent: own }));
    expect(pages()).toEqual(["THEIRS"]);
  });

  it("bleibt, wenn etwas daran geändert ist, wenn sie älter ist oder der Server keine hat", async () => {
    const both = async (server: ReturnType<typeof withWelcome>, before?: Parameters<typeof connect>[1]) => {
      const { own, pages } = await connect(server, before);
      expect(pages()).toEqual([own, "THEIRS"].sort());
    };
    await both(withWelcome(1), (d, own) => d.client.command({ op: "createPage", parent: own, title: "My notes" }));
    await both(withWelcome(1), async (d, own) => {
      const { store } = d.ws();
      const todo = store.children("b:" + own).find((id) => store.blocks.get(id)?.type === "todo")!;
      store.transact("x", (tx) => tx.update(todo, (b) => { b.props = { ...(b.props ?? {}), checked: true }; }));
    });
    await both(withWelcome(1), async (d, own) => {
      const { store } = d.ws();
      store.transact("x", (tx) => tx.update(store.children("b:" + own)[0]!, (b) => { b.text = "Mine"; }));
    });
    await both(withWelcome(1), (d, own) => d.client.openPage(own));
    await both(withWelcome(9e9));
    await both(withWelcome(1, "Home"));
  });

  it("ein Gerät, das schon verbunden war, räumt nichts auf", async () => {
    const { d } = await connect(withWelcome(1, "Home"));
    const { store } = d.ws();
    const old = store.children("w").find((id) => id !== "THEIRS")!;
    store.transact("x", (tx) => tx.update("THEIRS", (b) => { b.text = "Welcome to Based"; }));
    await d.client.setSync({ url: "https://new.example", token: "t2" });
    await settle();
    expect(d.host.status().state).toBe("synced");
    expect(store.blocks.has(old)).toBe(true);
  });
});
