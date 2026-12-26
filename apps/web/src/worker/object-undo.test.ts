// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Löschen und Zusammenführen in People und Meetings: genau dieser Schritt lässt sich zurücknehmen, und Listen darüber
// erfahren davon, auch wenn sich im Seitenbaum nichts ändert.
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, describe, expect, it } from "vitest";
import { lastStep, redoStep, runUndoable, takeStep, tookBack } from "../shell/pageUndo.js";
import { StoreClient } from "./client.js";
import type { CustomersOverview } from "./customers.js";
import { StoreHost } from "./host.js";
import "./features.js"; // schon übersetzt, bevor die Uhr eines Tests läuft (der Host lädt ihn sonst erst im Test)
import type { Endpoint, Event, RequestMessage } from "./protocol.js";

type Fn<T> = (e: { data: T }) => void;
const hosts: StoreHost[] = [];
afterEach(() => { hosts.splice(0).forEach((h) => h.stop()); while (takeStep()); });

async function setup() {
  const toHost = new Set<Fn<RequestMessage>>(), toClient = new Set<Fn<Event>>();
  const end: Endpoint<Event, RequestMessage> = {
    postMessage: (m) => setTimeout(() => toHost.forEach((f) => f({ data: structuredClone(m) }))),
    addEventListener: (_t, f) => toClient.add(f),
    removeEventListener: (_t, f) => toClient.delete(f),
  };
  const db = openNodeDatabase(":memory:");
  const host = new StoreHost({
    post: (e) => { const c = structuredClone(e); setTimeout(() => toClient.forEach((f) => f({ data: c }))); },
    open: async ({ device }) => ({ ...openWorkspace(db, { device }), persistent: true }),
    defer: (fn) => setTimeout(fn, 0),
  });
  hosts.push(host);
  let queue = Promise.resolve();
  toHost.add((e) => { queue = queue.then(() => host.handle(e.data)); });
  const client = new StoreClient(end);
  await client.init({ device: "a" });
  return client;
}

const names = async (c: StoreClient) => (await c.customers<CustomersOverview>({ op: "overview" })).people.map((p) => p.name).sort();
const undoLast = async (c: StoreClient) => {
  const step = takeStep()!;
  if (typeof step.undo === "function") throw new Error("unexpected");
  return c.command(step.undo);
};
const settled = () => new Promise((r) => setTimeout(r, 60));

describe("People und Meetings: zurücknehmen", () => {
  it("Person löschen und zusammenführen: nur dieser Schritt kommt zurück, Listen erfahren es", async () => {
    const client = await setup();
    const a = await client.customers<{ id: string }>({ op: "createContact", name: "Max Muster", email: "max@muster.at" });
    const b = await client.customers<{ id: string }>({ op: "createContact", name: "Max M.", email: "max@gmail.com" });
    await settled();
    let told = 0;
    const off = client.subscribeObjects(() => { told += 1; });

    await runUndoable(client, { op: "crm", q: { op: "merge", keepID: a.id, dropID: b.id } }, "Merged");
    expect(await names(client)).toEqual(["Max Muster"]);
    // Danach Unbeteiligtes: „Undo“ meint trotzdem das Zusammenführen
    await client.command({ op: "createPage", title: "Later" });
    await undoLast(client);
    expect(await names(client)).toEqual(["Max M.", "Max Muster"]);
    await settled();
    expect(told).toBeGreaterThanOrEqual(2);
    expect(client.objectRevision).toBeGreaterThanOrEqual(told);
    off();

    await runUndoable(client, { op: "crm", q: { op: "remove", id: b.id } }, "Deleted");
    expect(await names(client)).toEqual(["Max Muster"]);
    await undoLast(client);
    expect(await names(client)).toEqual(["Max M.", "Max Muster"]);
  });

  it("Aufnahme löschen lässt sich zurücknehmen", async () => {
    const client = await setup();
    const { id } = await client.calls<{ id: string }>({ op: "create" });
    const ids = async () => (await client.calls<{ id: string }[]>({ op: "list" })).map((c) => c.id);
    expect(await ids()).toEqual([id]);
    await runUndoable(client, { op: "call", q: { op: "delete", id } }, "Deleted");
    expect(await ids()).toEqual([]);
    await undoLast(client);
    expect(await ids()).toEqual([id]);
  });

  it("@-Menü und Suche: ein Pipeline-Eintrag nennt seine Pipeline", async () => {
    const client = await setup();
    const company = await client.customers<{ id: string }>({ op: "createCompany", name: "Berger", domain: "berger.at" });
    const pipeline = await client.customers<{ id: string }>({ op: "createPipeline", name: "Sales", tracks: "company" });
    await client.customers({ op: "addEntry", pipelineID: pipeline.id, recordID: company.id });
    const found = (await client.findPages("Berger")).find((p) => p.kind === "row" && p.path);
    expect(found?.path).toBe("Sales");
    // Eine Beziehung („Max knows Ben“) ist eine Zeile ohne Titel und kein Suchtreffer
    const a = await client.customers<{ id: string }>({ op: "createContact", name: "Max", email: "max@gmail.com" });
    const b = await client.customers<{ id: string }>({ op: "createContact", name: "Ben", email: "ben@gmail.com" });
    await client.customers({ op: "link", fromID: a.id, toID: b.id, type: "Knows" });
    expect((await client.search("Knows"))?.hits.map((h) => h.title)).not.toContain("Untitled");
  });
});

describe("Agents: löschen lässt sich zurücknehmen und wiederholen (⌘Z, ⇧⌘Z)", () => {
  it("Agent löschen", async () => {
    const client = await setup();
    const { id } = await client.agents<{ id: string }>({ op: "createAgent", input: { name: "Writer", instructions: "Write." } });
    const has = async () => (await client.agents<{ agents: { id: string }[] }>({ op: "snapshot" })).agents.some((a) => a.id === id);
    expect(await has()).toBe(true);
    await runUndoable(client, { op: "agents", q: { op: "deleteAgent", id } }, "Agent deleted");
    expect(await has()).toBe(false);
    tookBack(lastStep()!);
    await undoLast(client);
    expect(await has()).toBe(true);
    await redoStep();
    expect(await has()).toBe(false);
    await undoLast(client);
    expect(await has()).toBe(true);
  });
});
