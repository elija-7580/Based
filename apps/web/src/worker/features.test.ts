// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Nachgeladene Bereiche des Store-Workers (features.ts): Das Öffnen wartet nicht auf sie, Befehle schon, und die
// Reihenfolge der Schlange bleibt. Scheitert das Laden, geht keine Eingabe verloren.
import { createPage, type Block, type WireRecord } from "@based/core";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it, vi } from "vitest";
// Schon übersetzt, bevor die Uhr eines Tests läuft (features.ts selbst hält der Test zurück).
import "./agents.js";
import "./brain.js";
import "./calls.js";
import "./customers.js";
import { StoreHost } from "./host.js";
import type { Event, RequestMessage } from "./protocol.js";

const gate = vi.hoisted(() => { let open!: () => void; const opened = new Promise<void>((r) => (open = r)); return { opened, open: () => open() }; });
vi.mock("./features.js", async (original) => { await gate.opened; return original(); });

const hosts: StoreHost[] = [];
afterEach(() => { hosts.splice(0).forEach((h) => h.stop()); });

function setup(fetch?: typeof globalThis.fetch, seeded = true, lazy = false) {
  const db = openNodeDatabase(":memory:");
  const pageID = seeded ? createPage(openWorkspace(db, { device: { get: () => "dev", set: () => undefined } }).store, { title: "Home" }) : "";
  const events: Event[] = [];
  const host = new StoreHost({
    post: (e) => events.push(structuredClone(e)),
    open: async ({ device }) => ({ ...openWorkspace(db, { device, lazy }), persistent: true }),
    ...(fetch ? { fetch } : {}),
  });
  hosts.push(host);
  let queue = Promise.resolve();
  let id = 0;
  // Dieselbe Schlange wie in store.worker.ts.
  const send = (m: object) => { const msg = { ...m, id: ++id } as RequestMessage; return (queue = queue.then(() => host.handle(msg))); };
  const replies = () => events.flatMap((e) => (e.type === "reply" ? [e.id] : []));
  const block = (blockID: string, text: string): WireRecord => {
    const store = host.ws!.store;
    return { kind: "block", data: { id: blockID, type: "text", parent: "b:" + pageID, sk: "a0", text, createdAt: store.now(), updatedAt: store.now(), stamp: store.clock.now() } as Block };
  };
  return { host, events, send, replies, pageID, block };
}

const replyIDs = (events: Event[]) => events.flatMap((e) => (e.type === "reply" ? [e.id] : []));
const tick = () => new Promise((r) => setTimeout(r, 20));

// Die Tests laufen nacheinander: der erste hält features.ts zurück und gibt es am Ende frei.
describe("Store-Worker: nachgeladene Bereiche", () => {
  it("Öffnen und Seiten antworten ohne sie; ein Befehl wartet und alles dahinter mit ihm, der Abgleich auch", async () => {
    const fetch = vi.fn(async () => new Response("{}", { status: 503 }));
    const { host, events, send, replies, pageID } = setup(fetch as unknown as typeof globalThis.fetch);
    void send({ type: "init", sync: { url: "https://sync.example", token: "t" } });
    void send({ type: "openPage", pageID });
    void send({ type: "command", command: { op: "rename", id: pageID, title: "Renamed" } });
    const last = send({ type: "pageInfo", ids: [pageID] });
    await vi.waitFor(() => expect(replies()).toHaveLength(2));
    await tick();
    expect(replies()).toEqual([1, 2]);
    expect(host.ws!.store.blocks.get(pageID)?.text).toBe("Home");
    expect(fetch).not.toHaveBeenCalled();
    gate.open();
    await last;
    expect(replies()).toEqual([1, 2, 3, 4]);
    expect(JSON.stringify(events.find((e) => e.type === "reply" && e.id === 4))).toContain("Renamed");
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
  });

  it("allererster Start, und der Teil lädt nicht: der Workspace öffnet mit seiner Willkommensseite", async () => {
    const { host, events, send } = setup(undefined, false);
    vi.spyOn(host, "loadFeatures").mockRejectedValue(new Error("offline"));
    await send({ type: "init" });
    const store = host.ws!.store;
    expect(events.find((e) => e.type === "reply" && e.id === 1)).toMatchObject({ ok: true, result: { created: true, homePageID: store.children("w")[0] } });
    expect(store.children("w").map((id) => store.blocks.get(id)?.text)).toEqual(["Welcome to Based"]);
  });

  it("lädt der Teil nicht: Getipptes wird gespeichert, Löschen abgelehnt, und danach geht es weiter", async () => {
    const { host, events, send, pageID, block } = setup();
    const load = vi.spyOn(host, "loadFeatures").mockRejectedValue(new Error("offline"));
    await send({ type: "init" });
    await send({ type: "applyLocal", pageID, upserts: [block("B1", "typed")], deletions: [] });
    await send({ type: "command", command: { op: "trash", ids: [pageID] } });
    const answer = (id: number) => events.find((e) => e.type === "reply" && e.id === id);
    expect(answer(2)).toMatchObject({ ok: true });
    expect(host.ws!.store.blocks.get("B1")?.text).toBe("typed");
    expect(answer(3)).toMatchObject({ ok: false, error: expect.stringContaining("couldn't load") });
    expect(host.ws!.store.blocks.get(pageID)?.trashedAt).toBeUndefined();
    load.mockRestore();
    await send({ type: "command", command: { op: "trash", ids: [pageID] } });
    expect(answer(4)).toMatchObject({ ok: true });
    expect(host.ws!.store.blocks.get(pageID)?.trashedAt).toBeDefined();
  });

  it("lädt der Teil nicht: Eine Suche meldet den Fehler statt zu hängen, und die nächste findet auch Änderungen von vorher", async () => {
    const { host, events, send, pageID, block } = setup();
    const load = vi.spyOn(host, "loadFeatures").mockRejectedValue(new Error("offline"));
    await send({ type: "init" });
    await send({ type: "warmSearch" });
    await send({ type: "search", query: "zeppelin" });
    await send({ type: "findPages", query: "Home" });
    const answer = (id: number) => events.find((e) => e.type === "reply" && e.id === id);
    await vi.waitFor(() => expect(replyIDs(events)).toEqual(expect.arrayContaining([2, 3, 4])));
    for (const id of [3, 4]) expect(answer(id)).toMatchObject({ ok: false, error: expect.stringContaining("couldn't load") });
    await send({ type: "applyLocal", pageID, upserts: [block("B1", "zeppelin")], deletions: [] });
    load.mockRestore();
    await send({ type: "search", query: "zeppelin" });
    await vi.waitFor(() => expect(answer(6)).toMatchObject({ ok: true, result: { hits: [{ pageID }] } }));
  });

  it("„Fast start“, und der Teil lädt nicht: Titel, Volltext und Erwähnungen melden den Fehler, danach gehen sie wieder", async () => {
    const { host, events, send, pageID, block } = setup(undefined, true, true);
    const load = vi.spyOn(host, "loadFeatures").mockRejectedValue(new Error("offline"));
    await send({ type: "init" });
    await send({ type: "applyLocal", pageID, upserts: [block("B1", "zeppelin")], deletions: [] });
    expect(host.ws!.store.isPartial).toBe(true);
    await send({ type: "search", query: "" });
    await send({ type: "search", query: "Home", early: true, tab: "a" });
    await send({ type: "search", query: "zeppelin", tab: "b" });
    await send({ type: "unlinkedMentions", pageID });
    const answer = (id: number) => events.find((e) => e.type === "reply" && e.id === id);
    await vi.waitFor(() => expect(replyIDs(events)).toEqual(expect.arrayContaining([3, 4, 5, 6])));
    expect(answer(3)).toMatchObject({ ok: true, result: { hits: [] } });
    for (const id of [4, 5, 6]) expect(answer(id)).toMatchObject({ ok: false, error: expect.stringContaining("couldn't load") });
    load.mockRestore();
    await send({ type: "search", query: "zeppelin" });
    await send({ type: "unlinkedMentions", pageID });
    await vi.waitFor(() => expect(replyIDs(events)).toEqual(expect.arrayContaining([7, 8])));
    expect(answer(7)).toMatchObject({ ok: true, result: { hits: [{ pageID }] } });
    expect(answer(8)).toMatchObject({ ok: true });
  });

  it("Quick Find vor dem Ende des Ladens: Öffnen antwortet weiter, die Antwort kommt mit dem Index", async () => {
    const { host, events, send, pageID } = setup();
    const load = host.loadFeatures.bind(host);
    let open!: () => void;
    const held = new Promise<void>((r) => (open = r));
    vi.spyOn(host, "loadFeatures").mockImplementation(() => held.then(load));
    await send({ type: "init" });
    await send({ type: "warmSearch" });
    await send({ type: "openPage", pageID });
    await tick();
    expect(replyIDs(events)).toEqual([1, 3]);
    open();
    await vi.waitFor(() => expect(replyIDs(events)).toEqual([1, 3, 2]));
  });
});
