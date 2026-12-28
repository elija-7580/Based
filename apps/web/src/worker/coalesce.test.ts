// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// 25.12.2026, Nachrichten des Store-Workers: Ein Pull mit vielen Runden schickt die Gliederung höchstens einmal je
// PULL_VIEW_MS, eigene Änderungen sofort, der letzte Stand kommt immer. Der Agenten-Stand geht nur raus, wenn sich an
// ihm etwas geändert hat.
import { createPage, sectionKey, type WireRecord } from "@based/core";
import { AgentStore } from "@based/brain";
import { openWorkspace, SYNC_RECEIVING, SYNC_WAITING } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it } from "vitest";
import { StoreHost } from "./host.js";
import { PULL_VIEW_MS } from "./pullLane.js";
import type { Event, RequestMessage } from "./protocol.js";

let hosts: StoreHost[] = [];
afterEach(() => {
  hosts.forEach((h) => h.stop());
  hosts = [];
});

async function setup() {
  const events: Event[] = [];
  const db = openNodeDatabase(":memory:");
  const host = new StoreHost({
    post: (e) => events.push(e),
    open: async ({ device }) => ({ ...openWorkspace(db, { device }), persistent: true }),
    defer: (fn) => fn(),
    migrateDelayMs: 1e9,
  });
  hosts.push(host);
  let seq = 1;
  const call = (m: Omit<RequestMessage, "id">) => host.handle({ ...m, id: seq++ } as RequestMessage);
  await call({ type: "init" } as never);
  await wait(PULL_VIEW_MS + 20);
  events.length = 0;
  const of = <T extends Event["type"]>(type: T) => events.filter((e): e is Extract<Event, { type: T }> => e.type === type);
  return { host, events, call, of, store: host.ws!.store };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const page = (i: number, more: object = {}): WireRecord => ({ kind: "block", data: { id: `R${i}`, type: "page", parent: "w", sk: `z${i}5`, text: `Remote ${i}`, createdAt: 0, updatedAt: 0, stamp: { millis: Date.now() + i, counter: 0, node: "srv" }, ...more } } as WireRecord);
const pages = (e: Extract<Event, { type: "outline" }> | undefined) => e?.outline.children[sectionKey("private")] ?? [];

describe("Store-Worker: Nachrichten während eines Pulls", () => {
  it("viele Runden schicken wenige Gliederungen, die letzte ist vollständig, die Titel kommen sofort", async () => {
    const { store, of } = await setup();
    for (let i = 0; i < 10; i++) {
      store.applyRemote([page(i)]);
      await wait(0);
    }
    expect(of("outline").length).toBe(1);
    expect(pages(of("outline")[0])).toContain("R0");
    expect(Object.assign({}, ...of("titles").map((t) => t.titles))).toMatchObject({ R0: "Remote 0", R9: "Remote 9" });
    await wait(PULL_VIEW_MS + 50);
    expect(of("outline").length).toBe(2);
    expect(pages(of("outline")[1])).toEqual(expect.arrayContaining(["R0", "R5", "R9"]));
  });

  it("eine eigene Änderung mitten im Pull steht sofort in der Gliederung, samt dem, was noch wartete", async () => {
    const { store, host, call, of } = await setup();
    store.applyRemote([page(1)]);
    await wait(0);
    store.applyRemote([page(2)]);
    await wait(0);
    expect(of("outline").length).toBe(1);
    // Tippen & Co. ziehen die wartende Gliederung nicht vor
    await call({ type: "command", command: { op: "rename", id: "R1", title: "Mine" } } as never);
    expect(of("titles").at(-1)!.titles).toEqual({ R1: "Mine" });
    const id = createPage(store, { title: "Own" });
    host.flush();
    expect(pages(of("outline").at(-1))).toEqual(expect.arrayContaining(["R1", "R2", id]));
    const sent = of("outline").length;
    await wait(PULL_VIEW_MS + 50);
    expect(of("outline").length).toBe(sent);
  });

  it("eine gelöschte Seite verliert ihren Titel erst mit der Gliederung ohne sie", async () => {
    const { store, events, of } = await setup();
    store.applyRemote([page(1), page(2)]);
    await wait(0);
    store.applyRemote([], ["block:R2"]);
    await wait(0);
    expect(store.blocks.has("R2")).toBe(false);
    expect(of("titles").some((t) => t.titles.R2 === "")).toBe(false);
    await wait(PULL_VIEW_MS + 50);
    const gone = events.findIndex((e) => e.type === "titles" && e.titles.R2 === "");
    const outline = events.findIndex((e) => e.type === "outline" && !pages(e).includes("R2"));
    expect(outline).toBeGreaterThanOrEqual(0);
    expect(gone).toBeGreaterThan(outline);
  });

  it("„Offline“ endet, sobald wieder etwas ankommt, nicht erst am Ende der Runde", async () => {
    const { host } = await setup();
    const status = (s: string) => { (host as unknown as { onSyncStatus(s: string): void }).onSyncStatus(s); return host.status().sync ?? host.status().state; };
    expect(status("Sync error: fetch failed")).toBe("offline");
    expect(status(SYNC_WAITING)).toBe("offline");
    expect(status(SYNC_RECEIVING)).toBe("syncing");
    expect(status("Sync error: The server can't save changes. Check its free disk space.")).toBe("error");
    expect(status(SYNC_RECEIVING)).toBe("error");
  });

  it("„Synced“ kommt nie vor der Gliederung der Runde", async () => {
    const { store, host, events } = await setup();
    store.applyRemote([page(1)]);
    await wait(0);
    store.applyRemote([page(2)]);
    (host as unknown as { onSyncStatus(s: string): void }).onSyncStatus("Synced 10:00");
    const outline = events.findIndex((e) => e.type === "outline" && pages(e).includes("R2"));
    const synced = events.findIndex((e) => e.type === "status" && e.status.detail?.includes("Synced 10:00"));
    expect(outline).toBeGreaterThanOrEqual(0);
    expect(synced).toBeGreaterThan(outline);
  });
});

describe("Store-Worker: Agenten-Stand", () => {
  it("ein gelöschter Textblock schickt keinen, ein gelöschter Lauf, Termin oder Kommentar schon", async () => {
    const { store, host, call, of } = await setup();
    const home = createPage(store, { title: "Home" });
    const agents = new AgentStore(store);
    const run = agents.createRun({ kind: "chat", agentID: "main", title: "Run", status: "done" } as never);
    const root = (id: string, type: string): WireRecord => ({ kind: "block", data: { id, type, parent: "w", sk: "zz", createdAt: 0, updatedAt: 0 } } as WireRecord);
    const text = (id: string): WireRecord => ({ kind: "block", data: { id, type: "text", parent: "b:" + home, sk: "a1", text: "x", createdAt: 0, updatedAt: 0 } } as WireRecord);
    const others = ["calendarEvent", "pageComment", "mcpConnection", "notification", "suggestion", "taskComment"];
    store.transact("Seed", (tx) => { tx.put(text("T1")); tx.put(text("T2")); for (const t of others) tx.put(root("X-" + t, t)); });
    await call({ type: "agents", action: { op: "snapshot" } } as never);
    host.flush();
    const remove = (id: string) => {
      const before = of("agents").length;
      store.transact("Delete", (tx) => tx.remove(`block:${id}`));
      host.flush();
      return of("agents").length - before;
    };
    expect(remove("T1")).toBe(0);
    for (const t of others) expect([t, remove("X-" + t)]).toEqual([t, 1]);
    expect(remove(run.id)).toBe(1);
    expect(of("agents").at(-1)!.snapshot.runs.map((r) => r.id)).not.toContain(run.id);
    expect(remove("T2")).toBe(0);
    // angelegt und vor dem nächsten Stand wieder gelöscht: der Stand ist ohnehin neu
    const again = agents.createRun({ kind: "chat", agentID: "main", title: "Short", status: "done" } as never);
    expect(remove(again.id)).toBe(1);
    expect(of("agents").at(-1)!.snapshot.runs.map((r) => r.id)).not.toContain(again.id);
  });
});
