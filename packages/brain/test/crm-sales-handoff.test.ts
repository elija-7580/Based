// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Vertrieb über Tagesgrenzen, Projektübergabe auf zwei Geräten und Kundenzuordnung beim Deal-Import (#732, #734, #735).
import { MemoryPersistence, WORKSPACE_TASKS_DATABASE_ID, WorkspaceStore, addOption, dbops, derivedID, ensureWorkspaceTasks, updateOption } from "@based/core";
import { describe, expect, it } from "vitest";
import { PROJECT_TYPE, updateRecord, type ProjectData } from "../src/agents/records.js";
import { AgentStore } from "../src/agents/store.js";
import { createTask, projectOptionID } from "../src/agents/taskCreate.js";
import {
  P, createCompany, createPipeline, customersRequest, deals, fromMs, linkedItems, salesSummary, saveDeal, transferDeals, type DealFilter, type TransferDeal,
} from "../src/crm/index.js";
import { objectLinks } from "../src/domain/links.js";
import { projectTasks, unlinkProjectOption } from "../src/domain/projects.js";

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
    const { add } = pipeline(store);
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

// Zwei Geräte am echten Abgleich: apps/server/test/deal-member-handoff.test.ts
describe("Option „Project“ der Folgeaufgabe", () => {
  const TRACKER = WORKSPACE_TASKS_DATABASE_ID;
  const property = (store: WorkspaceStore) => store.databases.get(TRACKER)!.properties.find((p) => p.type === "select" && p.name === "Project")!;
  const options = (store: WorkspaceStore) => (property(store).options ?? []).map(({ id, name }) => ({ id, name }));
  const rename = (store: WorkspaceStore, optionID: string, name: string) => updateOption(store, TRACKER, property(store).id, optionID, (o) => { o.name = name; });
  const give = (store: WorkspaceStore, rowID: string, name: string) =>
    customersRequest(store, { op: "handoffDeal", rowID, name, kickoffDay: "2027-03-15" }) as Promise<string>;
  const handoff = (store: WorkspaceStore, name: string) => give(store, pipeline(store).add({ title: "Website", outcome: "Won" }), name);
  const twoDeals = (store: WorkspaceStore) => {
    const { add } = pipeline(store);
    return { first: add({ title: "Website", outcome: "Won" }), second: add({ title: "Website", outcome: "Won" }) };
  };
  /** Optionen, die niemandem gehören, auch mehrere gleichen Namens (`addOption` gäbe die vorhandene zurück). */
  const addFree = (store: WorkspaceStore, names: string[]) => dbops.updateProperty(store, TRACKER, property(store).id, (p) => {
    p.options = [...(p.options ?? []), ...names.map((name) => ({ id: crypto.randomUUID(), name, color: "default" }))];
  });
  const taskIDs = (store: WorkspaceStore, projectID: string) => projectTasks(store, projectID)!.tasks.map((t) => t.id);
  const kickoffID = (rowID: string) => derivedID("crm-kickoff-v1", rowID);
  const records = (store: WorkspaceStore) => structuredClone(store.allRecords());

  it("bekommt eine Kennung aus Tracker und Projekt", async () => {
    const store = fresh();
    const id = await handoff(store, "Launch");
    expect(options(store)).toEqual([{ id: projectOptionID(TRACKER, id), name: "Launch" }]);
    expect(projectTasks(store, id)).toMatchObject({ linked: [{ optionID: projectOptionID(TRACKER, id), via: "explicit" }], open: 1 });
  });

  it("eine vorhandene gleichnamige Option behält ihre Kennung und wird benutzt", async () => {
    const store = fresh();
    ensureWorkspaceTasks(store);
    const existing = addOption(store, TRACKER, property(store).id, "Launch")!;
    const id = await handoff(store, "launch");
    expect(options(store)).toEqual([{ id: existing, name: "Launch" }]);
    expect(projectTasks(store, id)).toMatchObject({ linked: [{ optionID: existing }], open: 1 });
  });

  it("eine umbenannte Option bleibt die des Projekts", async () => {
    const store = fresh();
    const id = await handoff(store, "Launch");
    const optionID = projectOptionID(TRACKER, id);
    rename(store, optionID, "Launch 2027");
    expect(createTask(store, { title: "Kickoff", projectID: id }).ok).toBe(true);
    expect(options(store)).toEqual([{ id: optionID, name: "Launch 2027" }]);
    expect(projectTasks(store, id)!.open).toBe(2);
  });

  it("eine umbenannte und gelöste Option wird nicht wieder übernommen", async () => {
    const store = fresh();
    const id = await handoff(store, "Launch");
    const first = projectOptionID(TRACKER, id);
    rename(store, first, "Something else");
    unlinkProjectOption(store, id, { databaseID: TRACKER, optionID: first });
    createTask(store, { title: "Kickoff", projectID: id });
    expect(options(store)).toEqual([{ id: first, name: "Something else" }, { id: expect.any(String), name: "Launch" }]);
    expect(new Set(options(store).map((o) => o.id)).size).toBe(2);
    expect(projectTasks(store, id)!.tasks.map((t) => t.title)).toEqual(["Kickoff"]);
  });

  it.each([
    { name: "Website", other: "Website", own: "Website 2" },
    { name: "Website", other: "WEBSITE", own: "WEBSITE 2" },
    { name: "website", other: "  Website ", own: "Website 2" },
  ])("zwei Deals mit den Projektnamen „$name“ und „$other“ behalten je eine eigene Option und Aufgabe", async ({ name, other, own }) => {
    const store = fresh();
    const deal = twoDeals(store);
    const first = await give(store, deal.first, name);
    const second = await give(store, deal.second, other);

    expect(second).not.toBe(first);
    expect(options(store)).toEqual([{ id: projectOptionID(TRACKER, first), name }, { id: projectOptionID(TRACKER, second), name: own }]);
    for (const [id, rowID] of [[first, deal.first], [second, deal.second]] as const) {
      expect(projectTasks(store, id)!.linked).toMatchObject([{ databaseID: TRACKER, optionID: projectOptionID(TRACKER, id), via: "explicit" }]);
      expect(taskIDs(store, id)).toEqual([kickoffID(rowID)]);
    }

    // Noch einmal übergeben ändert keinen Record, und die nächste Aufgabe findet die eigene Option wieder.
    const before = records(store);
    expect([await give(store, deal.first, name), await give(store, deal.second, other)]).toEqual([first, second]);
    expect(records(store)).toEqual(before);
    expect(createTask(store, { title: "Kickoff", projectID: second }).ok).toBe(true);
    expect(options(store)).toHaveLength(2);
    expect([taskIDs(store, first).length, taskIDs(store, second).length]).toEqual([1, 2]);
  });

  it("zwei freie Optionen gleichen Namens bleiben frei", async () => {
    const store = fresh();
    ensureWorkspaceTasks(store);
    addFree(store, ["Website", "website"]);
    const free = options(store);
    const id = await handoff(store, "Website");
    expect(options(store)).toEqual([...free, { id: projectOptionID(TRACKER, id), name: "Website 2" }]);
    expect(projectTasks(store, id)).toMatchObject({ linked: [{ optionID: projectOptionID(TRACKER, id), via: "explicit" }], open: 1 });
  });

  it("eine freie Option bleibt frei, wenn sie auch zu einem anderen Projekt passt", async () => {
    const store = fresh();
    ensureWorkspaceTasks(store);
    addFree(store, ["Website"]);
    const free = options(store);
    const other = new AgentStore(store).createProject("website");
    const id = await handoff(store, "Website");
    expect(options(store)).toEqual([...free, { id: projectOptionID(TRACKER, id), name: "Website 2" }]);
    expect(projectTasks(store, id)!.open).toBe(1);
    expect(projectTasks(store, other.id)).toMatchObject({ linked: [], tasks: [] });
  });

  // So sieht es aus, wenn zwei Geräte ohne Verbindung dieselbe freie Option verbunden haben.
  it("eine Option, die schon zwei Projekte tragen, bekommt keine neue Aufgabe", () => {
    const store = fresh();
    ensureWorkspaceTasks(store);
    addFree(store, ["Website"]);
    const shared = options(store)[0]!;
    const agents = new AgentStore(store);
    const first = agents.createProject("Website").id, second = agents.createProject("Relaunch").id;
    store.transact("Link", (tx) => {
      for (const id of [first, second]) updateRecord<ProjectData>(tx, PROJECT_TYPE, id, (d) => { d.trackerOptions = [{ databaseID: TRACKER, optionID: shared.id }]; });
    });
    for (const title of ["Kickoff", "Review"]) expect(createTask(store, { title, projectID: first }).ok).toBe(true);
    expect(options(store)).toEqual([shared, { id: projectOptionID(TRACKER, first), name: "Website 2" }]);
    expect(projectTasks(store, first)!.tasks.map((t) => t.title).sort()).toEqual(["Kickoff", "Review"]);
    expect(projectTasks(store, second)!.tasks).toEqual([]);
  });

  it("die Option eines Projekts im Papierkorb gehört ihm nach dem Zurückholen noch", async () => {
    const store = fresh();
    const deal = twoDeals(store), agents = new AgentStore(store);
    const first = await give(store, deal.first, "Website");
    agents.trashProject(first);
    const second = await give(store, deal.second, "Website");
    agents.restoreProject(first);
    expect(options(store)).toEqual([{ id: projectOptionID(TRACKER, first), name: "Website" }, { id: projectOptionID(TRACKER, second), name: "Website 2" }]);
    expect(taskIDs(store, first)).toEqual([kickoffID(deal.first)]);
    expect(taskIDs(store, second)).toEqual([kickoffID(deal.second)]);
  });

  it("ohne sichere Option bricht die Übergabe ganz ab; mit anderem Namen gelingt sie", async () => {
    const store = fresh();
    const deal = twoDeals(store);
    const first = await give(store, deal.first, "Website");
    addFree(store, Array.from({ length: 98 }, (_, i) => `Website ${i + 2}`));
    const before = records(store);
    await expect(give(store, deal.second, "Website")).rejects.toThrow("Choose a different project name and try again.");
    expect(records(store)).toEqual(before);

    const second = await give(store, deal.second, "Website relaunch");
    expect(taskIDs(store, first)).toEqual([kickoffID(deal.first)]);
    expect(taskIDs(store, second)).toEqual([kickoffID(deal.second)]);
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
