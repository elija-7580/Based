// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Vertrieb über Tagesgrenzen, Projektübergabe auf zwei Geräten und Kundenzuordnung beim Deal-Import (#732, #734, #735).
import { MemoryPersistence, WORKSPACE_TASKS_DATABASE_ID, WorkspaceStore, dbops } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore } from "../src/agents/store.js";
import {
  P, createCompany, createPipeline, customersRequest, deals, fromMs, linkedItems, salesSummary, saveDeal, transferDeals, type DealFilter, type TransferDeal,
} from "../src/crm/index.js";
import { objectLinks } from "../src/domain/links.js";

const DAY = 86_400_000;
const fresh = (node = "t") => new WorkspaceStore({ node, persistence: new MemoryPersistence() });
const copy = (from: WorkspaceStore, to: WorkspaceStore) => to.applyRemote(from.allRecords());

function pipeline(store: WorkspaceStore) {
  const customerID = createCompany(store, { name: "Acme", domain: "acme.com" }).id;
  const pipelineID = createPipeline(store, "Sales", "company", ["Lead", "Demo"]).id;
  const add = (patch: Parameters<typeof saveDeal>[2]) => {
    const deal = saveDeal(store, { pipelineID, recordID: customerID }, patch);
    if ("error" in deal) throw new Error(deal.error);
    return deal.rowID;
  };
  return { customerID, pipelineID, add };
}

describe("Kalendertage im Vertrieb", () => {
  const noon = new Date(2027, 2, 10, 12).getTime();
  const attention = (store: WorkspaceStore, rowID: string, now = noon) => deals(store, now).find((d) => d.rowID === rowID)?.attention;

  it("ein Schritt von heute ist erst morgen überfällig", () => {
    const store = fresh();
    const { add } = pipeline(store);
    const today = add({ next: "Call", nextMs: new Date(2027, 2, 10).getTime() });
    const yesterday = add({ next: "Call", nextMs: new Date(2027, 2, 9).getTime() });
    expect(attention(store, today)).toBeUndefined();
    expect(attention(store, yesterday)).toBe("overdue");
    expect(attention(store, today, noon + DAY)).toBe("overdue");
    expect(salesSummary(store, noon).pipelines[0]!.overdue).toBe(1);
  });

  it("ein Abschluss heute braucht noch keine Aufmerksamkeit, einer von gestern schon", () => {
    const store = fresh();
    const { add } = pipeline(store);
    const today = add({ next: "Sign", closeMs: new Date(2027, 2, 10).getTime() });
    const yesterday = add({ next: "Sign", closeMs: new Date(2027, 2, 9).getTime() });
    expect(attention(store, today)).toBeUndefined();
    expect(attention(store, yesterday)).toBe("close");
  });

  it("ein Datum ohne Uhrzeit zählt als sein Kalendertag, auch wenn es in einer anderen Zeitzone entstand", () => {
    const store = fresh();
    const { pipelineID, add } = pipeline(store);
    const rowID = add({ amount: 100 });
    // Mitternacht in Auckland: als Zeitpunkt noch der 28. Februar, gemeint ist der 1. März.
    const start = fromMs(Date.UTC(2027, 1, 28, 11));
    dbops.setValue(store, rowID, P.close, dbops.pv("date", { start, includeTime: false, day: "2027-03-01" }));
    const march = { fromMs: new Date(2027, 2, 1).getTime(), untilMs: new Date(2027, 3, 1).getTime() };
    const february = { fromMs: new Date(2027, 1, 1).getTime(), untilMs: march.fromMs };
    const open = (scope: typeof march) => salesSummary(store, noon, undefined, scope).pipelines[0]?.open.count ?? 0;
    expect([open(february), open(march)]).toEqual([0, 1]);
  });

  it("der Anfang des Zeitraums zählt mit, das Ende nicht", () => {
    const store = fresh();
    const { add } = pipeline(store);
    const scope = { fromMs: new Date(2027, 2, 1).getTime(), untilMs: new Date(2027, 3, 1).getTime() };
    add({ amount: 10, closeMs: scope.fromMs });
    add({ amount: 200, closeMs: scope.untilMs - 1 });
    add({ amount: 4000, closeMs: scope.untilMs });
    add({ amount: 8000, closeMs: scope.fromMs - 1 });
    expect(salesSummary(store, noon, undefined, scope).pipelines[0]!.open).toMatchObject({ count: 2, amount: 210 });
  });
});

describe("Projekt aus einem gewonnenen Deal", () => {
  const won = (pipelineID: string): DealFilter => ({ pipelineID, state: "won", limit: 50 });
  const row = (store: WorkspaceStore, pipelineID: string) => salesSummary(store, Date.now(), won(pipelineID)).detail!.rows[0]!;

  it("nennt das Projekt am Deal, solange es nicht im Papierkorb liegt", async () => {
    const store = fresh();
    const { pipelineID, add } = pipeline(store);
    const rowID = add({ title: "Website", outcome: "Won" });
    expect(row(store, pipelineID).projectID).toBeUndefined();
    const id = await customersRequest(store, { op: "handoffDeal", rowID, name: "Website" });
    expect(row(store, pipelineID)).toMatchObject({ rowID, projectID: id });
    new AgentStore(store).trashProject(id as string);
    expect(row(store, pipelineID).projectID).toBeUndefined();
  });

  it("zwei Geräte ohne Verbindung ergeben ein Projekt, eine Folgeaufgabe und keine doppelten Verbindungen", async () => {
    const a = fresh("a"), b = fresh("b");
    const { customerID, add } = pipeline(a);
    const rowID = add({ title: "Website", outcome: "Won" });
    copy(a, b);
    const handoff = (store: WorkspaceStore, name: string) =>
      customersRequest(store, { op: "handoffDeal", rowID, name, kickoffDay: "2027-03-15" }) as Promise<string>;
    const id = await handoff(a, "Website");
    expect(await handoff(b, "Website relaunch")).toBe(id);
    const links = objectLinks(a).map((l) => l.id).sort();
    const taskCount = a.children("d:" + WORKSPACE_TASKS_DATABASE_ID).length;

    copy(a, b);
    copy(b, a);

    for (const store of [a, b]) {
      expect(new AgentStore(store).projects().filter((p) => p.id === id)).toHaveLength(1);
      expect(store.children("d:" + WORKSPACE_TASKS_DATABASE_ID)).toHaveLength(taskCount);
      expect(objectLinks(store).map((l) => l.id).sort()).toEqual(links);
      const linked = linkedItems(store, customerID).map((x) => x.type);
      expect(linked.filter((type) => type === "task")).toHaveLength(1);
      expect(linked.filter((type) => type === "project")).toHaveLength(1);
    }
    const nameOn = (store: WorkspaceStore) => new AgentStore(store).projects().find((p) => p.id === id)!.name;
    expect(nameOn(a)).toBe(nameOn(b));
    // Ein später Versuch nach dem Abgleich legt nichts Neues an.
    expect(await handoff(a, "Third try")).toBe(id);
    expect(a.children("d:" + WORKSPACE_TASKS_DATABASE_ID)).toHaveLength(taskCount);
  });
});

describe("Kunde beim Deal-Import", () => {
  const deal = (over: Partial<TransferDeal>): TransferDeal =>
    ({ externalID: "1", title: "Renewal", customer: "Acme", stage: "Demo", amount: "", owner: "", currency: "", ...over });
  const customerOf = (store: WorkspaceStore, title: string) => deals(store, 0).find((d) => d.title === title)?.recordID;

  it("findet ihn am Namen, wenn es ihn genau einmal gibt", () => {
    const store = fresh();
    const { customerID, pipelineID } = pipeline(store);
    const rows = [deal({ customer: " ACME " })];
    const preview = transferDeals(store, pipelineID, rows);
    expect(preview).toMatchObject({ added: 1, conflicts: [] });
    transferDeals(store, pipelineID, rows, preview.revision);
    expect(customerOf(store, "Renewal")).toBe(customerID);
  });

  it("rät nicht, wenn der Name doppelt ist; die Domain entscheidet weiterhin", () => {
    const store = fresh();
    const { customerID, pipelineID } = pipeline(store);
    createCompany(store, { name: "acme", domain: "acme.io" });
    const rows = [deal({}), deal({ externalID: "2", title: "By domain", customer: "acme.com" })];
    const preview = transferDeals(store, pipelineID, rows);
    expect(preview).toMatchObject({ added: 1, conflicts: ["Record 1: missing or ambiguous customer"] });
    transferDeals(store, pipelineID, rows, preview.revision);
    expect(customerOf(store, "By domain")).toBe(customerID);
    expect(customerOf(store, "Renewal")).toBeUndefined();
  });

  it("die Domain geht vor, wenn eine andere Firma genauso heißt", () => {
    const store = fresh();
    const { customerID, pipelineID } = pipeline(store);
    createCompany(store, { name: "acme.com", domain: "reseller.org" });
    const rows = [deal({ customer: "acme.com" })];
    const preview = transferDeals(store, pipelineID, rows);
    transferDeals(store, pipelineID, rows, preview.revision);
    expect(customerOf(store, "Renewal")).toBe(customerID);
  });
});
